/**
 * Strict XML 1.0 Parser and Allowlist-Based SVG Sanitizer.
 *
 * Replaces regex blocklist stripping with a real XML parser and allowlist
 * re-serializer so active content, nested tag reconstruction, slash-delimited
 * attributes, entity-encoded URIs, and SMIL animation payloads cannot survive.
 */

export interface SvgSanitizerOptions {
  maxNodes: number;
  maxBytes: number;
  maxPathLength: number;
}

export interface SvgSanitizerResult {
  sanitizedSvg: string;
  modified: boolean;
  nodeCount: number;
  strippedThreats: string[];
}

interface XmlAttribute {
  name: string;
  value: string;
}

interface XmlElementNode {
  kind: 'element';
  name: string;
  attributes: XmlAttribute[];
  children: XmlChildNode[];
}

interface XmlTextNode {
  kind: 'text';
  text: string;
}

type XmlChildNode = XmlElementNode | XmlTextNode;

const MAX_SVG_NESTING_DEPTH = 128;

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const XLINK_NAMESPACE = 'http://www.w3.org/1999/xlink';

const ALLOWED_SVG_ELEMENTS = new Set<string>([
  'svg',
  'g',
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'text',
  'tspan',
  'textPath',
  'defs',
  'symbol',
  'linearGradient',
  'radialGradient',
  'stop',
  'clipPath',
  'mask',
  'pattern',
  'marker',
  'filter',
  'feGaussianBlur',
  'feOffset',
  'feBlend',
  'feColorMatrix',
  'feComposite',
  'feFlood',
  'feMerge',
  'feMergeNode',
  'feDropShadow',
  'title',
  'desc',
  'style',
  'a',
  'use',
]);

const FORBIDDEN_EMBEDDED_ELEMENTS = new Set<string>([
  'foreignobject',
  'iframe',
  'object',
  'embed',
  'applet',
  'meta',
  'link',
  'base',
  'animate',
  'animatetransform',
  'animatemotion',
  'animatecolor',
  'set',
  'handler',
  'listener',
  'discard',
  'audio',
  'video',
  'canvas',
  'form',
  'input',
  'button',
  'textarea',
  'select',
  'feimage',
]);

const ALLOWED_ATTRIBUTES = new Set<string>([
  // Core & accessibility
  'id',
  'class',
  'role',
  'aria-label',
  'aria-labelledby',
  'aria-hidden',
  'focusable',
  'lang',
  'xml:lang',
  'xml:space',
  'version',
  'baseProfile',
  // Geometry & layout
  'viewBox',
  'preserveAspectRatio',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'width',
  'height',
  'd',
  'points',
  'pathLength',
  'dx',
  'dy',
  'rotate',
  'textLength',
  'lengthAdjust',
  'startOffset',
  'method',
  'spacing',
  'transform',
  'transform-origin',
  // Gradients, patterns, clipPath, mask, marker, filter
  'gradientUnits',
  'gradientTransform',
  'spreadMethod',
  'fx',
  'fy',
  'fr',
  'offset',
  'stop-color',
  'stop-opacity',
  'patternUnits',
  'patternContentUnits',
  'patternTransform',
  'clipPathUnits',
  'maskUnits',
  'maskContentUnits',
  'markerWidth',
  'markerHeight',
  'markerUnits',
  'refX',
  'refY',
  'orient',
  'filterUnits',
  'primitiveUnits',
  'stdDeviation',
  'in',
  'in2',
  'result',
  'mode',
  'type',
  'operator',
  'k1',
  'k2',
  'k3',
  'k4',
  'flood-color',
  'flood-opacity',
  'edgeMode',
  // Presentation
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-miterlimit',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-opacity',
  'opacity',
  'color',
  'visibility',
  'display',
  'overflow',
  'clip-path',
  'clip-rule',
  'mask',
  'filter',
  'marker-start',
  'marker-mid',
  'marker-end',
  'paint-order',
  'vector-effect',
  'shape-rendering',
  'image-rendering',
  'text-rendering',
  'color-interpolation',
  'color-interpolation-filters',
  'mix-blend-mode',
  'isolation',
  'font-family',
  'font-size',
  'font-style',
  'font-weight',
  'font-variant',
  'font-stretch',
  'letter-spacing',
  'word-spacing',
  'text-anchor',
  'text-decoration',
  'dominant-baseline',
  'alignment-baseline',
  'baseline-shift',
  'direction',
  'unicode-bidi',
  'writing-mode',
  'white-space',
  'cursor',
]);

const URL_BEARING_PRESENTATION_ATTRS = new Set<string>([
  'fill',
  'stroke',
  'clip-path',
  'mask',
  'filter',
  'marker-start',
  'marker-mid',
  'marker-end',
]);

const HREF_ALLOWED_ELEMENTS = new Set<string>(['a', 'use', 'linearGradient', 'radialGradient', 'pattern', 'textPath']);

const SAFE_FRAGMENT_REF_RE = /^#[A-Za-z_][A-Za-z0-9_.:-]*$/;
const SAFE_PATH_D_RE = /^[MmLlHhVvCcSsQqTtAaZz0-9.,+\-\sEe]+$/;
const SAFE_FE_COLOR_MATRIX_VALUES_RE = /^[0-9.,+\-\sEe]+$/;
const XML_QNAME_RE = /^[A-Za-z_][A-Za-z0-9._-]*(?::[A-Za-z_][A-Za-z0-9._-]*)?$/;

function isXmlWhitespace(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d;
}

function isNameStartChar(ch: string): boolean {
  return /[A-Za-z_:]/.test(ch);
}

function isNameChar(ch: string): boolean {
  return /[A-Za-z0-9._:-]/.test(ch);
}

function isValidXmlCodePoint(cp: number): boolean {
  return (
    cp === 0x09 ||
    cp === 0x0a ||
    cp === 0x0d ||
    (cp >= 0x20 && cp <= 0xd7ff) ||
    (cp >= 0xe000 && cp <= 0xfffd) ||
    (cp >= 0x10000 && cp <= 0x10ffff)
  );
}

function decodeXmlEntities(raw: string): string {
  if (!raw.includes('&')) return raw;
  return raw.replace(/&([^;&\s]+);|&/g, (match, entity: string | undefined) => {
    if (!entity) {
      throw new Error('SVG security rejection: malformed XML (unescaped "&" character).');
    }
    switch (entity) {
      case 'lt':
        return '<';
      case 'gt':
        return '>';
      case 'amp':
        return '&';
      case 'quot':
        return '"';
      case 'apos':
        return "'";
      default:
        break;
    }
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const hex = entity.slice(2);
      if (!/^[0-9a-fA-F]{1,6}$/.test(hex)) {
        throw new Error(`SVG security rejection: malformed XML character reference "${match}".`);
      }
      const cp = parseInt(hex, 16);
      if (!isValidXmlCodePoint(cp)) {
        throw new Error(`SVG security rejection: invalid XML code point in "${match}".`);
      }
      return String.fromCodePoint(cp);
    }
    if (entity.startsWith('#')) {
      const dec = entity.slice(1);
      if (!/^[0-9]{1,7}$/.test(dec)) {
        throw new Error(`SVG security rejection: malformed XML character reference "${match}".`);
      }
      const cp = parseInt(dec, 10);
      if (!isValidXmlCodePoint(cp)) {
        throw new Error(`SVG security rejection: invalid XML code point in "${match}".`);
      }
      return String.fromCodePoint(cp);
    }
    throw new Error(`SVG security rejection: unknown or prohibited XML entity reference "${match}".`);
  });
}

function escapeXmlText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeXmlAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

class StrictXmlParser {
  private pos = 0;
  private readonly len: number;
  public nodeCount = 0;

  constructor(
    private readonly src: string,
    private readonly maxNodes: number,
  ) {
    this.len = src.length;
    if (this.len > 0 && src.charCodeAt(0) === 0xfeff) {
      this.pos = 1;
    }
  }

  public parseDocument(): XmlElementNode {
    this.skipProlog(true);
    if (this.pos >= this.len || this.src[this.pos] !== '<') {
      throw new Error('SVG security rejection: malformed XML (missing root <svg> element).');
    }
    const root = this.parseElement(0);
    this.skipProlog(false);
    if (this.pos !== this.len) {
      throw new Error('SVG security rejection: malformed XML (unexpected trailing content after root element).');
    }
    return root;
  }

  private skipWhitespace(): boolean {
    const start = this.pos;
    while (this.pos < this.len && isXmlWhitespace(this.src.charCodeAt(this.pos))) {
      this.pos += 1;
    }
    return this.pos > start;
  }

  private skipProlog(allowXmlDecl: boolean): void {
    let xmlDeclAllowed = allowXmlDecl;
    while (this.pos < this.len) {
      const skippedWs = this.skipWhitespace();
      if (skippedWs) {
        xmlDeclAllowed = false;
      }
      if (this.pos >= this.len) return;
      if (this.src.startsWith('<!--', this.pos)) {
        xmlDeclAllowed = false;
        this.skipComment();
        continue;
      }
      if (this.src.startsWith('<?', this.pos)) {
        this.skipProcessingInstruction(xmlDeclAllowed);
        xmlDeclAllowed = false;
        continue;
      }
      if (this.src.startsWith('<!', this.pos)) {
        if (/^<!(?:DOCTYPE|ENTITY|ELEMENT|ATTLIST)\b/i.test(this.src.slice(this.pos, this.pos + 16))) {
          throw new Error(
            'SVG security rejection: XML DOCTYPE/ENTITY declarations (XXE / Billion Laughs) are prohibited.',
          );
        }
        throw new Error('SVG security rejection: malformed XML declaration in document prolog.');
      }
      return;
    }
  }

  private skipComment(): void {
    const end = this.src.indexOf('-->', this.pos + 4);
    if (end === -1) {
      throw new Error('SVG security rejection: malformed XML (unterminated comment).');
    }
    const body = this.src.slice(this.pos + 4, end);
    if (body.includes('--') || body.endsWith('-')) {
      throw new Error('SVG security rejection: malformed XML ("--" is prohibited inside XML comments).');
    }
    this.pos = end + 3;
  }

  private skipProcessingInstruction(allowXmlDecl: boolean): void {
    const end = this.src.indexOf('?>', this.pos + 2);
    if (end === -1) {
      throw new Error('SVG security rejection: malformed XML (unterminated processing instruction).');
    }
    const content = this.src.slice(this.pos + 2, end);
    const targetMatch = /^([A-Za-z_][A-Za-z0-9._-]*)(?:[\s]|$)/.exec(content);
    if (!targetMatch) {
      throw new Error('SVG security rejection: malformed XML processing instruction.');
    }
    const target = targetMatch[1];
    if (target.toLowerCase() === 'xml' && (!allowXmlDecl || target !== 'xml')) {
      throw new Error('SVG security rejection: malformed XML declaration position.');
    }
    this.pos = end + 2;
  }

  private readQName(): string {
    const start = this.pos;
    if (this.pos >= this.len || !isNameStartChar(this.src[this.pos])) {
      throw new Error('SVG security rejection: malformed XML (expected tag or attribute name).');
    }
    this.pos += 1;
    while (this.pos < this.len && isNameChar(this.src[this.pos])) {
      this.pos += 1;
    }
    const name = this.src.slice(start, this.pos);
    if (!XML_QNAME_RE.test(name)) {
      throw new Error(`SVG security rejection: malformed XML name "${name}".`);
    }
    return name;
  }

  private parseElement(depth: number): XmlElementNode {
    if (depth > MAX_SVG_NESTING_DEPTH) {
      throw new Error('SVG security rejection: malformed XML (excessive element nesting depth).');
    }
    if (this.src[this.pos] !== '<') {
      throw new Error('SVG security rejection: malformed XML (expected "<").');
    }
    this.pos += 1;

    this.nodeCount += 1;
    if (this.nodeCount > this.maxNodes) {
      throw new Error(
        `SVG security rejection: element node count (${this.nodeCount}) exceeds maximum allowed (${this.maxNodes}).`,
      );
    }

    const tagName = this.readQName();
    const attributes: XmlAttribute[] = [];
    const seenAttrNames = new Set<string>();

    while (this.pos < this.len) {
      const hadWhitespace = this.skipWhitespace();
      if (this.pos >= this.len) {
        throw new Error(`SVG security rejection: malformed XML (unterminated <${tagName}> start tag).`);
      }

      if (this.src[this.pos] === '>') {
        this.pos += 1;
        break;
      }
      if (this.src.startsWith('/>', this.pos)) {
        this.pos += 2;
        return { kind: 'element', name: tagName, attributes, children: [] };
      }

      // In XML 1.0, whitespace is strictly required before every attribute.
      // This rejects bypasses like <g/onload="..."> and <scr<script/>ipt>.
      if (!hadWhitespace) {
        throw new Error(
          `SVG security rejection: malformed XML (unexpected character "${this.src[this.pos]}" in <${tagName}> tag).`,
        );
      }

      const attrName = this.readQName();
      if (seenAttrNames.has(attrName)) {
        throw new Error(`SVG security rejection: malformed XML (duplicate attribute "${attrName}" on <${tagName}>).`);
      }
      seenAttrNames.add(attrName);

      this.skipWhitespace();
      if (this.pos >= this.len || this.src[this.pos] !== '=') {
        throw new Error(`SVG security rejection: malformed XML (missing "=" after attribute "${attrName}").`);
      }
      this.pos += 1;
      this.skipWhitespace();

      if (this.pos >= this.len || (this.src[this.pos] !== '"' && this.src[this.pos] !== "'")) {
        throw new Error(`SVG security rejection: malformed XML (unquoted attribute value for "${attrName}").`);
      }
      const quote = this.src[this.pos];
      this.pos += 1;
      const valStart = this.pos;
      while (this.pos < this.len && this.src[this.pos] !== quote) {
        if (this.src[this.pos] === '<') {
          throw new Error(`SVG security rejection: malformed XML ("<" is prohibited inside attribute "${attrName}").`);
        }
        this.pos += 1;
      }
      if (this.pos >= this.len) {
        throw new Error(`SVG security rejection: malformed XML (unterminated attribute value for "${attrName}").`);
      }
      const rawVal = this.src.slice(valStart, this.pos);
      this.pos += 1; // closing quote
      attributes.push({
        name: attrName,
        value: decodeXmlEntities(rawVal),
      });
    }

    const children: XmlChildNode[] = [];
    while (this.pos < this.len) {
      if (this.src.startsWith('</', this.pos)) {
        this.pos += 2;
        const closeName = this.readQName();
        this.skipWhitespace();
        if (this.pos >= this.len || this.src[this.pos] !== '>') {
          throw new Error(`SVG security rejection: malformed XML (unterminated </${closeName}> closing tag).`);
        }
        this.pos += 1;
        if (closeName !== tagName) {
          throw new Error(
            `SVG security rejection: malformed XML (mismatched closing tag </${closeName}> for <${tagName}>).`,
          );
        }
        return { kind: 'element', name: tagName, attributes, children };
      }
      if (this.src.startsWith('<!--', this.pos)) {
        this.skipComment();
        continue;
      }
      if (this.src.startsWith('<![CDATA[', this.pos)) {
        const end = this.src.indexOf(']]>', this.pos + 9);
        if (end === -1) {
          throw new Error('SVG security rejection: malformed XML (unterminated CDATA section).');
        }
        const cdataText = this.src.slice(this.pos + 9, end);
        this.pos = end + 3;
        children.push({ kind: 'text', text: cdataText });
        continue;
      }
      if (this.src.startsWith('<?', this.pos)) {
        this.skipProcessingInstruction(false);
        continue;
      }
      if (this.src.startsWith('<!', this.pos)) {
        if (/^<!(?:DOCTYPE|ENTITY|ELEMENT|ATTLIST)\b/i.test(this.src.slice(this.pos, this.pos + 16))) {
          throw new Error(
            'SVG security rejection: XML DOCTYPE/ENTITY declarations (XXE / Billion Laughs) are prohibited.',
          );
        }
        throw new Error('SVG security rejection: malformed XML markup declaration inside element.');
      }
      if (this.src[this.pos] === '<') {
        children.push(this.parseElement(depth + 1));
        continue;
      }

      const textStart = this.pos;
      while (this.pos < this.len && this.src[this.pos] !== '<') {
        this.pos += 1;
      }
      const rawText = this.src.slice(textStart, this.pos);
      if (rawText.includes(']]>')) {
        throw new Error('SVG security rejection: malformed XML ("]]>" is prohibited in text content).');
      }
      children.push({ kind: 'text', text: decodeXmlEntities(rawText) });
    }

    throw new Error(`SVG security rejection: malformed XML (unclosed <${tagName}> element).`);
  }
}

function splitQName(name: string): { prefix: string; local: string } {
  const idx = name.indexOf(':');
  if (idx === -1) return { prefix: '', local: name };
  return { prefix: name.slice(0, idx), local: name.slice(idx + 1) };
}

function stripAsciiControlAndSpace(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; i++) {
    if (value.charCodeAt(i) > 0x20) out += value[i];
  }
  return out;
}

function classifyRejectedUri(rawValue: string): 'unsafe_uri_scheme' | 'external_resource_reference' {
  // Strip ASCII control characters and whitespace before scheme inspection
  const normalized = stripAsciiControlAndSpace(rawValue).toLowerCase();
  if (
    normalized.startsWith('javascript:') ||
    normalized.startsWith('vbscript:') ||
    normalized.startsWith('data:') ||
    normalized.startsWith('file:') ||
    normalized.startsWith('blob:')
  ) {
    return 'unsafe_uri_scheme';
  }
  return 'external_resource_reference';
}

function decodeCssEscapes(css: string): string {
  // Strip CSS comments first so obfuscated tokens like @/*x*/import cannot hide
  const noComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  // Decode CSS hex escapes (\6a -> j) and single-char escapes (\u -> u)
  return noComments.replace(
    /\\([0-9a-fA-F]{1,6})\s?|\\([^\r\n\f0-9a-fA-F])/g,
    (_m, hex: string | undefined, ch: string | undefined) => {
      if (hex) {
        const cp = parseInt(hex, 16);
        if (cp > 0 && cp <= 0x10ffff) {
          return String.fromCodePoint(cp);
        }
        return '';
      }
      return ch ?? '';
    },
  );
}

function sanitizeCssUrlReferences(css: string, threats: Set<string>): string {
  return css.replace(/url\s*\(([^)]*)\)/gi, (_match, rawInner: string) => {
    const trimmed = rawInner
      .trim()
      .replace(/^['"]|['"]$/g, '')
      .trim();
    if (SAFE_FRAGMENT_REF_RE.test(trimmed)) {
      return `url(${trimmed})`;
    }
    threats.add(classifyRejectedUri(trimmed));
    return 'none';
  });
}

function sanitizeCssText(rawCss: string, threats: Set<string>): string {
  let css = decodeCssEscapes(rawCss);

  // Strip @import, @charset, @namespace rules
  const beforeImport = css;
  css = css.replace(/@(?:import|namespace|charset)\b[^;]*(?:;|$)/gi, '');
  if (css !== beforeImport) {
    threats.add('external_resource_reference');
  }

  // Strip IE expression(), -moz-binding, behavior:
  const beforeExpr = css;
  css = css.replace(/expression\s*\([^)]*\)/gi, 'none');
  css = css.replace(/(?:-moz-binding|behavior)\s*:[^;]*(?:;|$)/gi, '');
  if (css !== beforeExpr) {
    threats.add('unsafe_uri_scheme');
  }

  // Sanitize url(...) values to allow only internal #fragment references
  css = sanitizeCssUrlReferences(css, threats);

  // Prevent tag breakout inside <style> text
  css = css.replace(/[<>]/g, '');

  return css.trim();
}

function validatePathData(dValue: string, maxPathLength: number): void {
  const trimmed = dValue.trim();
  if (trimmed.length > maxPathLength) {
    throw new Error(
      `SVG security rejection: <path d="..."> length (${trimmed.length}) exceeds maximum (${maxPathLength}).`,
    );
  }
  if (trimmed.length > 0 && !SAFE_PATH_D_RE.test(trimmed)) {
    throw new Error('SVG security rejection: malformed <path d="..."> geometry contains illegal non-SVG path syntax.');
  }
}

function sanitizeElement(
  node: XmlElementNode,
  threats: Set<string>,
  maxPathLength: number,
  svgPrefixes: Set<string>,
): XmlElementNode | null {
  // Track any xmlns prefixes declared on this element
  const nextSvgPrefixes = new Set(svgPrefixes);
  for (const attr of node.attributes) {
    if (attr.name.startsWith('xmlns:') && attr.value.trim() === SVG_NAMESPACE) {
      nextSvgPrefixes.add(attr.name.slice(6));
    }
  }

  const { prefix, local } = splitQName(node.name);
  const lowerLocal = local.toLowerCase();

  // Reject elements from non-SVG namespaces
  if (prefix && !nextSvgPrefixes.has(prefix)) {
    if (lowerLocal === 'script') {
      threats.add('script_element');
    } else if (FORBIDDEN_EMBEDDED_ELEMENTS.has(lowerLocal)) {
      threats.add('forbidden_embedded_element');
    }
    return null;
  }

  // Explicitly record known dangerous elements
  if (lowerLocal === 'script') {
    threats.add('script_element');
    return null;
  }
  if (FORBIDDEN_EMBEDDED_ELEMENTS.has(lowerLocal)) {
    threats.add('forbidden_embedded_element');
    // Also inspect attributes for embedded unsafe/external URIs on dropped elements
    for (const attr of node.attributes) {
      const attrLower = splitQName(attr.name).local.toLowerCase();
      if (
        attrLower === 'href' ||
        attrLower === 'src' ||
        attrLower === 'values' ||
        attrLower === 'to' ||
        attrLower === 'from'
      ) {
        if (/(?:javascript|vbscript|data|file):/i.test(stripAsciiControlAndSpace(attr.value))) {
          threats.add('unsafe_uri_scheme');
        }
      }
    }
    return null;
  }

  // Inspect <image> before dropping so external/unsafe URI threats are recorded
  if (lowerLocal === 'image') {
    for (const attr of node.attributes) {
      const attrLower = splitQName(attr.name).local.toLowerCase();
      if (attrLower.startsWith('on')) {
        threats.add('inline_event_handler');
      } else if (attrLower === 'href' || attrLower === 'src') {
        const trimmed = attr.value.trim();
        if (trimmed) {
          threats.add(classifyRejectedUri(trimmed));
        }
      }
    }
    return null;
  }

  // Drop any element not in the static SVG allowlist
  if (!ALLOWED_SVG_ELEMENTS.has(local)) {
    return null;
  }

  const cleanAttrs: XmlAttribute[] = [];
  let dropElementDueToUnsafeTarget = false;

  for (const attr of node.attributes) {
    const { prefix: attrPrefix, local: attrLocal } = splitQName(attr.name);
    const attrLower = attrLocal.toLowerCase();

    // 1. Always strip on* event handlers regardless of case or prefix
    if (attrLower.startsWith('on')) {
      threats.add('inline_event_handler');
      continue;
    }

    // 2. Namespace declarations
    if (attr.name === 'xmlns') {
      if (attr.value.trim() === SVG_NAMESPACE) {
        cleanAttrs.push({ name: 'xmlns', value: SVG_NAMESPACE });
      }
      continue;
    }
    if (attr.name === 'xmlns:xlink') {
      if (attr.value.trim() === XLINK_NAMESPACE) {
        cleanAttrs.push({ name: 'xmlns:xlink', value: XLINK_NAMESPACE });
      }
      continue;
    }
    if (attrPrefix === 'xmlns') {
      continue;
    }

    // 3. href and xlink:href — strictly restricted to internal #fragment references
    if (attr.name === 'href' || attr.name === 'xlink:href') {
      const trimmed = attr.value.trim();
      if (HREF_ALLOWED_ELEMENTS.has(local) && SAFE_FRAGMENT_REF_RE.test(trimmed)) {
        cleanAttrs.push({ name: attr.name, value: trimmed });
      } else {
        if (trimmed) {
          threats.add(classifyRejectedUri(trimmed));
        }
        if (local === 'use') {
          dropElementDueToUnsafeTarget = true;
        }
      }
      continue;
    }

    // 4. Reject non-allowlisted URI-bearing attributes (src, action, etc.)
    if (attrLower === 'src' || attrLower === 'action' || attrLower === 'formaction') {
      if (attr.value.trim()) {
        threats.add(classifyRejectedUri(attr.value.trim()));
      }
      continue;
    }

    // 5. Inline style attribute
    if (attr.name === 'style') {
      const sanitizedStyle = sanitizeCssText(attr.value, threats);
      if (sanitizedStyle) {
        cleanAttrs.push({ name: 'style', value: sanitizedStyle });
      }
      continue;
    }

    // 6. Special-case `values` ONLY on <feColorMatrix> with numeric syntax
    if (attr.name === 'values') {
      if (local === 'feColorMatrix' && SAFE_FE_COLOR_MATRIX_VALUES_RE.test(attr.value.trim())) {
        cleanAttrs.push({ name: 'values', value: attr.value.trim() });
      }
      continue;
    }

    // 7. Reject any attribute outside the allowlist
    if (!ALLOWED_ATTRIBUTES.has(attr.name)) {
      continue;
    }

    // 8. Validate <path d="..."> after entity decoding
    if (local === 'path' && attr.name === 'd') {
      validatePathData(attr.value, maxPathLength);
      cleanAttrs.push({ name: 'd', value: attr.value });
      continue;
    }

    // 9. Sanitize url(...) in presentation attributes (fill, stroke, clip-path, mask, filter, marker-*)
    if (URL_BEARING_PRESENTATION_ATTRS.has(attr.name)) {
      const decoded = decodeCssEscapes(attr.value);
      const sanitizedVal = sanitizeCssUrlReferences(decoded, threats);
      cleanAttrs.push({ name: attr.name, value: sanitizedVal });
      continue;
    }

    cleanAttrs.push({ name: attr.name, value: attr.value });
  }

  if (dropElementDueToUnsafeTarget) {
    return null;
  }

  // Handle <style> element text sanitization
  if (local === 'style') {
    const rawCss = node.children
      .filter((c): c is XmlTextNode => c.kind === 'text')
      .map((c) => c.text)
      .join('');
    const sanitizedCss = sanitizeCssText(rawCss, threats);
    if (!sanitizedCss) {
      return null;
    }
    return {
      kind: 'element',
      name: 'style',
      attributes: cleanAttrs,
      children: [{ kind: 'text', text: sanitizedCss }],
    };
  }

  const cleanChildren: XmlChildNode[] = [];
  for (const child of node.children) {
    if (child.kind === 'text') {
      cleanChildren.push(child);
    } else {
      const sanitizedChild = sanitizeElement(child, threats, maxPathLength, nextSvgPrefixes);
      if (sanitizedChild) {
        cleanChildren.push(sanitizedChild);
      }
    }
  }

  return {
    kind: 'element',
    name: local,
    attributes: cleanAttrs,
    children: cleanChildren,
  };
}

function serializeNode(node: XmlChildNode): string {
  if (node.kind === 'text') {
    return escapeXmlText(node.text);
  }
  const attrsStr = node.attributes.map((a) => ` ${a.name}="${escapeXmlAttr(a.value)}"`).join('');

  if (node.children.length === 0) {
    if (node.name === 'svg') {
      return `<svg${attrsStr}></svg>`;
    }
    return `<${node.name}${attrsStr}/>`;
  }

  const childrenStr =
    node.name === 'style'
      ? node.children
          .filter((c): c is XmlTextNode => c.kind === 'text')
          .map((c) => c.text)
          .join('')
      : node.children.map(serializeNode).join('');

  return `<${node.name}${attrsStr}>${childrenStr}</${node.name}>`;
}

export function sanitizeSvgWithXmlAllowlist(rawSvg: string, options: SvgSanitizerOptions): SvgSanitizerResult {
  if (typeof rawSvg !== 'string' || !rawSvg.trim()) {
    throw new Error('SVG security rejection: empty SVG payload.');
  }
  const byteLen = Buffer.byteLength(rawSvg, 'utf8');
  if (byteLen > options.maxBytes) {
    throw new Error(
      `SVG security rejection: payload size (${byteLen} bytes) exceeds limit of ${options.maxBytes} bytes.`,
    );
  }

  // 1. Reject XML DOCTYPE / ENTITY declarations outright (XXE / Billion Laughs)
  if (/<!ENTITY\b/i.test(rawSvg) || /<!DOCTYPE\b/i.test(rawSvg)) {
    throw new Error('SVG security rejection: XML DOCTYPE/ENTITY declarations (XXE / Billion Laughs) are prohibited.');
  }

  // 2. Pre-validate <path d="..."> syntax before strict XML parsing so embedded
  //    tags like `<path d="M 10 10 <script>evil()</script>"/>` report path syntax error.
  const pathDMatches = rawSvg.matchAll(/\bd\s*=\s*(?:"([^"]*)"|'([^']*)')/gi);
  for (const m of pathDMatches) {
    const dVal = m[1] ?? m[2] ?? '';
    validatePathData(dVal, options.maxPathLength);
  }

  // 3. Parse with strict XML 1.0 parser (rejects malformed XML, nested tag
  //    reconstruction, slash-delimited attributes, unknown entities, excessive nodes)
  const parser = new StrictXmlParser(rawSvg, options.maxNodes);
  const root = parser.parseDocument();
  const rootQName = splitQName(root.name);
  if (rootQName.local !== 'svg') {
    throw new Error(`SVG security rejection: root element must be <svg>, found <${root.name}>.`);
  }

  // 4. Walk parsed AST with element/attribute/URI/CSS allowlist
  const threats = new Set<string>();
  const sanitizedRoot = sanitizeElement(root, threats, options.maxPathLength, new Set<string>());
  if (!sanitizedRoot) {
    throw new Error('SVG security rejection: root <svg> element is not in the SVG namespace.');
  }

  // 5. Re-serialize cleaned AST to UTF-8 SVG
  const sanitizedSvg = serializeNode(sanitizedRoot);
  const strippedThreats = Array.from(threats);

  return {
    sanitizedSvg,
    modified: sanitizedSvg !== rawSvg || strippedThreats.length > 0,
    nodeCount: parser.nodeCount,
    strippedThreats,
  };
}
