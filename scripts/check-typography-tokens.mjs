import fs from 'node:fs';
import path from 'node:path';

const SRC_ROOT = path.resolve('src');
const TOKENS_FILE = path.resolve('src/ui/tokens.css');
const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.css']);
const ARBITRARY_PX_TEXT_RE = /\btext-\[\d+(?:\.\d+)?px\]/g;
const PX_TEXT_TOKEN_RE = /--text-[a-z0-9-]+\s*:\s*[^;]*\b\d+(?:\.\d+)?px\b/g;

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

const violations = [];
const files = walk(SRC_ROOT);

for (const filePath of files) {
  const content = fs.readFileSync(filePath, 'utf8');
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const matches = lines[i].match(ARBITRARY_PX_TEXT_RE);
    if (matches) {
      for (const match of matches) {
        violations.push(
          `${path.relative(process.cwd(), filePath)}:${i + 1}: disallowed arbitrary pixel font utility "${match}" (use a semantic rem token such as text-label, text-meta, text-body)`,
        );
      }
    }
  }
}

if (fs.existsSync(TOKENS_FILE)) {
  const content = fs.readFileSync(TOKENS_FILE, 'utf8');
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const matches = lines[i].match(PX_TEXT_TOKEN_RE);
    if (matches) {
      for (const match of matches) {
        violations.push(
          `${path.relative(process.cwd(), TOKENS_FILE)}:${i + 1}: disallowed px typography token "${match.trim()}" (use rem units)`,
        );
      }
    }
  }
}

if (violations.length > 0) {
  console.error(`Typography token audit failed (${violations.length} violation${violations.length === 1 ? '' : 's'}):`);
  for (const violation of violations) {
    console.error(`  ${violation}`);
  }
  process.exit(1);
}

console.log(`Typography token audit passed (${files.length} non-test files checked, 0 px font utilities).`);
