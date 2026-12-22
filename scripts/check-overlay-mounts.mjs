import fs from 'node:fs';
import path from 'node:path';

const SRC_ROOT = path.resolve('src');
const SOURCE_EXTENSIONS = new Set(['.tsx', '.jsx']);

/**
 * Four measurement overlays tracked in separate insights (e5965178, c03bc7c6)
 * are temporarily excluded to avoid merge conflicts.
 */
const EXCLUDED_FILES = new Set([
  'src/ui/editor/measurements/PomLibraryDrawer.tsx',
  'src/ui/editor/measurements/MeasurementSettingsSheet.tsx',
  'src/components/MeasurementCodeDialog.tsx',
  'src/components/MeasurementRemovalDialog.tsx',
]);

const EXCLUDED_TAGS = new Set([
  'PomLibraryDrawer',
  'MeasurementSettingsSheet',
  'MeasurementCodeDialog',
  'MeasurementRemovalDialog',
]);

function isTestPath(filePath) {
  const rel = path.relative(SRC_ROOT, filePath).replaceAll(path.sep, '/');
  return rel.startsWith('tests/') || rel.includes('/__tests__/') || /\.(test|spec)\.[jt]sx?$/.test(rel);
}

function walk(dir, results = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(fullPath, results);
    } else if (SOURCE_EXTENSIONS.has(path.extname(entry.name)) && !isTestPath(fullPath)) {
      results.push(fullPath);
    }
  }
  return results;
}

/**
 * Strip single-line and block comments while preserving newlines so line numbers
 * remain exact.
 */
function stripComments(source) {
  let out = '';
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') {
        out += ' ';
        i += 1;
      }
      continue;
    }
    if (ch === '/' && next === '*') {
      out += '  ';
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) {
        out += source[i] === '\n' ? '\n' : ' ';
        i += 1;
      }
      if (i < source.length) {
        out += '  ';
        i += 2;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      out += ch;
      i += 1;
      while (i < source.length && source[i] !== quote) {
        if (source[i] === '\\' && i + 1 < source.length) {
          out += source[i] + source[i + 1];
          i += 2;
          continue;
        }
        out += source[i];
        i += 1;
      }
      if (i < source.length) {
        out += source[i];
        i += 1;
      }
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function lineNumberAt(text, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) {
    if (text[i] === '\n') line += 1;
  }
  return line;
}

/**
 * Find the end index of a JSX opening tag `<Tag ...>` starting at `tagStart`,
 * tracking balanced `{...}` expressions and quoted strings.
 */
function findOpeningTagEnd(text, tagStart) {
  let i = tagStart;
  let braceDepth = 0;
  let quote = null;
  while (i < text.length) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      i += 1;
      continue;
    }
    if (ch === '{') {
      braceDepth += 1;
    } else if (ch === '}') {
      braceDepth = Math.max(0, braceDepth - 1);
    } else if (ch === '>' && braceDepth === 0) {
      return i;
    }
    i += 1;
  }
  return -1;
}

/**
 * Find the matching closing brace `}` for the `{` at `openBraceIndex`.
 */
function findMatchingBrace(text, openBraceIndex) {
  let depth = 0;
  let quote = null;
  for (let i = openBraceIndex; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Find all React component function bodies (`function Foo(...) { ... }` and
 * `const Foo... = (...) => { ... }`).
 */
function findComponentBodies(content) {
  const bodies = [];
  const fnRe = /\bfunction\s+[A-Z][A-Za-z0-9_]*\s*\(/g;
  for (let match = fnRe.exec(content); match !== null; match = fnRe.exec(content)) {
    const parenStart = content.indexOf('(', match.index);
    if (parenStart === -1) continue;
    let parenDepth = 0;
    let i = parenStart;
    for (; i < content.length; i += 1) {
      if (content[i] === '(') parenDepth += 1;
      else if (content[i] === ')') {
        parenDepth -= 1;
        if (parenDepth === 0) break;
      }
    }
    const bodyStart = content.indexOf('{', i);
    if (bodyStart === -1) continue;
    const bodyEnd = findMatchingBrace(content, bodyStart);
    if (bodyEnd !== -1) bodies.push({ bodyStart, bodyEnd });
  }

  const arrowRe = /\bconst\s+[A-Z][A-Za-z0-9_]*\b[^=]*=\s*\(/g;
  for (let match = arrowRe.exec(content); match !== null; match = arrowRe.exec(content)) {
    const parenStart = content.lastIndexOf('(', match.index + match[0].length);
    if (parenStart === -1) continue;
    let parenDepth = 0;
    let i = parenStart;
    for (; i < content.length; i += 1) {
      if (content[i] === '(') parenDepth += 1;
      else if (content[i] === ')') {
        parenDepth -= 1;
        if (parenDepth === 0) break;
      }
    }
    const arrowIdx = content.indexOf('=>', i);
    if (arrowIdx === -1 || arrowIdx - i > 80) continue;
    const bodyStart = content.indexOf('{', arrowIdx);
    if (bodyStart === -1 || bodyStart - arrowIdx > 10) continue;
    const bodyEnd = findMatchingBrace(content, bodyStart);
    if (bodyEnd !== -1) bodies.push({ bodyStart, bodyEnd });
  }

  return bodies;
}

const OVERLAY_OR_WRAPPER_TAG_RE = /<([A-Za-z0-9_]*(?:Sheet|Dialog))\b/g;
const DIRECT_OVERLAY_TAGS = new Set(['Sheet', 'Dialog']);
const IS_OPEN_EXPR_RE = /\bisOpen\s*=\s*\{([^}]+)\}/;
const EARLY_RETURN_NULL_RE = /\bif\s*\([^)]*\)\s*(?:\{\s*)?return\s+null\s*;(?:\s*\})?/g;

/**
 * If `preceding` ends with `{<expr> && (<Wrapper ...>*`, return `<expr>` (trimmed),
 * otherwise return `null`. Uses a linear-time backward scan to avoid regex backtracking.
 */
function extractConditionalWrapExpr(preceding) {
  let end = preceding.length;
  const skipWsBack = () => {
    while (end > 0 && /\s/.test(preceding[end - 1])) {
      end -= 1;
    }
  };

  skipWsBack();

  // Strip zero or more trailing JSX opening wrapper tags like `<Suspense fallback={null}>`.
  while (end > 0 && preceding[end - 1] === '>') {
    let ltIdx = end - 2;
    while (ltIdx >= 0 && preceding[ltIdx] !== '<' && preceding[ltIdx] !== '>') {
      ltIdx -= 1;
    }
    if (ltIdx < 0 || preceding[ltIdx] !== '<') return null;
    if (ltIdx + 1 >= end - 1 || !/[A-Za-z0-9_.]/.test(preceding[ltIdx + 1])) return null;
    end = ltIdx;
    skipWsBack();
  }

  if (end === 0 || preceding[end - 1] !== '(') return null;
  end -= 1;
  skipWsBack();

  if (end < 2 || preceding[end - 2] !== '&' || preceding[end - 1] !== '&') return null;
  end -= 2;
  skipWsBack();

  const exprEnd = end;
  let openBraceIdx = exprEnd - 1;
  while (openBraceIdx >= 0 && preceding[openBraceIdx] !== '{' && preceding[openBraceIdx] !== '}') {
    openBraceIdx -= 1;
  }
  if (openBraceIdx < 0 || preceding[openBraceIdx] !== '{') return null;

  const expr = preceding.slice(openBraceIdx + 1, exprEnd).trim();
  return expr.length > 0 ? expr : null;
}

/**
 * Returns true if the JSX opening tag has a shorthand boolean `isOpen` or
 * `isOpen={true}` attribute at top-level attribute depth (braceDepth === 0).
 */
function hasHardcodedTruthyIsOpen(openingTag) {
  let i = openingTag.indexOf(' ');
  if (i === -1) i = openingTag.indexOf('\n');
  if (i === -1) return false;
  let braceDepth = 0;
  let quote = null;
  while (i < openingTag.length) {
    const ch = openingTag[i];
    if (quote) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      i += 1;
      continue;
    }
    if (ch === '{') {
      braceDepth += 1;
      i += 1;
      continue;
    }
    if (ch === '}') {
      braceDepth = Math.max(0, braceDepth - 1);
      i += 1;
      continue;
    }
    if (braceDepth === 0 && openingTag.startsWith('isOpen', i)) {
      const prev = openingTag[i - 1];
      const afterIdx = i + 'isOpen'.length;
      const next = openingTag[afterIdx];
      const validPrev = !prev || /\s/.test(prev);
      if (validPrev && (!next || /[\s=/>]/.test(next))) {
        let j = afterIdx;
        while (j < openingTag.length && /\s/.test(openingTag[j])) j += 1;
        if (openingTag[j] !== '=') {
          // Shorthand `isOpen`
          return true;
        }
        // Check `isOpen={true}`
        j += 1;
        while (j < openingTag.length && /\s/.test(openingTag[j])) j += 1;
        if (openingTag[j] === '{') {
          const closeBrace = findMatchingBrace(openingTag, j);
          if (closeBrace !== -1 && openingTag.slice(j + 1, closeBrace).trim() === 'true') {
            return true;
          }
        }
      }
    }
    i += 1;
  }
  return false;
}

const violations = [];
const files = walk(SRC_ROOT);

for (const filePath of files) {
  const relPath = path.relative(process.cwd(), filePath).replaceAll(path.sep, '/');
  if (EXCLUDED_FILES.has(relPath)) continue;

  const raw = fs.readFileSync(filePath, 'utf8');
  const content = stripComments(raw);

  // 1. Check `<Sheet>`, `<Dialog>`, and `*Sheet`/`*Dialog` JSX elements.
  OVERLAY_OR_WRAPPER_TAG_RE.lastIndex = 0;
  for (
    let match = OVERLAY_OR_WRAPPER_TAG_RE.exec(content);
    match !== null;
    match = OVERLAY_OR_WRAPPER_TAG_RE.exec(content)
  ) {
    const tag = match[1];
    if (EXCLUDED_TAGS.has(tag)) continue;
    const isDirect = DIRECT_OVERLAY_TAGS.has(tag);
    const tagStart = match.index;
    const tagEnd = findOpeningTagEnd(content, tagStart);
    if (tagEnd === -1) continue;
    const openingTag = content.slice(tagStart, tagEnd + 1);
    const line = lineNumberAt(content, tagStart);

    // Flag hardcoded truthy `isOpen` or `isOpen={true}` on <Sheet> or <Dialog>,
    // or on any `*Sheet`/`*Dialog` wrapper inside a conditional JSX block.
    const preceding = content.slice(Math.max(0, tagStart - 240), tagStart);
    const condExpr = extractConditionalWrapExpr(preceding);
    const isConditionalNonSticky = Boolean(condExpr && !/\bopenedDialogs\./.test(condExpr));

    if (hasHardcodedTruthyIsOpen(openingTag) && (isDirect || isConditionalNonSticky)) {
      violations.push(
        `${relPath}:${line}: hardcoded truthy "isOpen" on <${tag}> (keep mounted and pass a controlled boolean isOpen prop so 160ms exit animations run)`,
      );
    }

    // Flag `{flag && (<Sheet isOpen={flag} ...>)}` where the same open-state expression
    // conditionally unmounts `<Sheet>` or `<Dialog>` instead of keeping it mounted.
    if (isDirect && isConditionalNonSticky && condExpr) {
      const isOpenMatch = IS_OPEN_EXPR_RE.exec(openingTag);
      const isOpenExpr = isOpenMatch ? isOpenMatch[1].trim() : null;
      if (isOpenExpr && isOpenExpr === condExpr) {
        violations.push(
          `${relPath}:${line}: <${tag}> is conditionally mounted on "${condExpr}" (remove the conditional wrapper so 160ms exit animations run)`,
        );
      }
    }
  }

  // 2. Check component functions that render `<Sheet>` or `<Dialog>` for early `if (...) return null;`.
  for (const { bodyStart, bodyEnd } of findComponentBodies(content)) {
    const body = content.slice(bodyStart + 1, bodyEnd);
    const overlayInBody = /return\s*\(\s*<(Sheet|Dialog)\b/.exec(body);
    if (!overlayInBody) continue;
    const tag = overlayInBody[1];
    const beforeReturn = body.slice(0, overlayInBody.index);

    EARLY_RETURN_NULL_RE.lastIndex = 0;
    for (
      let early = EARLY_RETURN_NULL_RE.exec(beforeReturn);
      early !== null;
      early = EARLY_RETURN_NULL_RE.exec(beforeReturn)
    ) {
      let depth = 0;
      for (let k = 0; k < early.index; k += 1) {
        if (beforeReturn[k] === '{') depth += 1;
        else if (beforeReturn[k] === '}') depth -= 1;
      }
      if (depth === 0) {
        const line = lineNumberAt(content, bodyStart + 1 + early.index);
        violations.push(
          `${relPath}:${line}: early "return null" before rendering <${tag}> (keep mounted with controlled isOpen and useLastNonNull so 160ms exit animations run)`,
        );
      }
    }
  }
}

if (violations.length > 0) {
  console.error(`Overlay mount audit failed (${violations.length} violation${violations.length === 1 ? '' : 's'}):`);
  for (const violation of violations) {
    console.error(`  ${violation}`);
  }
  process.exit(1);
}

console.log(
  `Overlay mount audit passed (${files.length} non-test files checked, 0 unmounted Sheet/Dialog call sites).`,
);
