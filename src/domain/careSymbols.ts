import { z } from 'zod';
import type { CareInstructions } from './complianceSchemas';

/**
 * Five standard care symbol domains in canonical order:
 * 1. Washing, 2. Bleaching, 3. Drying, 4. Ironing, 5. Professional care (dry cleaning).
 *
 * Default vector glyphs are clean-room, neutral ASTM D5489-aligned monochrome geometric
 * icons authored specifically for this studio. No copyrighted or trademarked GINETEX
 * ISO 3758 artwork is bundled. Brands holding a GINETEX licence may upload their own
 * sanitized SVG pack into the workspace licensed ISO 3758 slot.
 */

export const CARE_SYMBOL_DOMAINS = ['washing', 'bleaching', 'drying', 'ironing', 'professional_care'] as const;
export type CareSymbolDomain = (typeof CARE_SYMBOL_DOMAINS)[number];

export const CARE_SYMBOL_DOMAIN_LABELS: Record<CareSymbolDomain, string> = {
  washing: 'Washing',
  bleaching: 'Bleaching',
  drying: 'Drying',
  ironing: 'Ironing',
  professional_care: 'Dry cleaning',
};

export const CareSymbolSourceSchema = z.enum(['neutral_astm', 'licensed_iso3758']);
export type CareSymbolSource = z.infer<typeof CareSymbolSourceSchema>;

export const CARE_SYMBOL_SOURCE_BADGES: Record<CareSymbolSource, string> = {
  neutral_astm: 'Neutral ASTM D5489-aligned symbols',
  licensed_iso3758: 'Licensed ISO 3758 pack',
};

export const CARE_SYMBOL_LEGAL_NOTICE = 'For factory guidance only. Check local label laws before printing.';

export const WorkspaceCareSymbolPackSchema = z.object({
  organizationId: z.string().min(1),
  packName: z.string().min(1).max(120),
  licenseHolder: z.string().max(160).default(''),
  licenseReference: z.string().max(120).default(''),
  licenseConfirmed: z.boolean().default(false),
  activeSource: CareSymbolSourceSchema.default('neutral_astm'),
  glyphs: z.partialRecord(z.enum(CARE_SYMBOL_DOMAINS), z.string().min(1)).default({}),
  uploadedByUserId: z.string().min(1),
  updatedAt: z.string().min(1),
});
export type WorkspaceCareSymbolPack = z.infer<typeof WorkspaceCareSymbolPackSchema>;

export type CareGlyphPrimitive =
  | {
      kind: 'path';
      d: string;
      filled?: boolean;
      stroked?: boolean;
      dashed?: boolean;
    }
  | {
      kind: 'line';
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      dashed?: boolean;
    }
  | {
      kind: 'rect';
      x: number;
      y: number;
      width: number;
      height: number;
      rx?: number;
      filled?: boolean;
      stroked?: boolean;
      dashed?: boolean;
    }
  | {
      kind: 'circle';
      cx: number;
      cy: number;
      r: number;
      filled?: boolean;
      stroked?: boolean;
      dashed?: boolean;
    }
  | {
      kind: 'ellipse';
      cx: number;
      cy: number;
      rx: number;
      ry: number;
      filled?: boolean;
      stroked?: boolean;
      dashed?: boolean;
    }
  | {
      kind: 'polygon';
      points: Array<{ x: number; y: number }>;
      filled?: boolean;
      stroked?: boolean;
    }
  | {
      kind: 'polyline';
      points: Array<{ x: number; y: number }>;
      stroked?: boolean;
    }
  | {
      kind: 'text';
      x: number;
      y: number;
      text: string;
      fontSize: number;
    };

export interface CareSymbolGlyph {
  viewBox: { x: number; y: number; width: number; height: number };
  primitives: CareGlyphPrimitive[];
}

interface ResolvedCareSymbol {
  domain: CareSymbolDomain;
  code: string;
  shortLabel: string;
  accessibleLabel: string;
  source: CareSymbolSource;
  glyph: CareSymbolGlyph;
}

export interface ResolvedCareSymbolStrip {
  source: CareSymbolSource;
  sourceBadge: string;
  legalNotice: string;
  packName?: string;
  licenseReference?: string;
  symbols: [ResolvedCareSymbol, ResolvedCareSymbol, ResolvedCareSymbol, ResolvedCareSymbol, ResolvedCareSymbol];
}

const DEFAULT_VIEWBOX = { x: 0, y: 0, width: 40, height: 40 } as const;

// ---------------------------------------------------------------------------
// Clean-room neutral ASTM D5489-aligned vector glyph builders (40x40 grid)
// ---------------------------------------------------------------------------

function buildWashGlyph(
  wash: CareInstructions['wash'],
  temp: CareInstructions['waterTemperature'],
  cycle: CareInstructions['cycle'],
): CareSymbolGlyph {
  const primitives: CareGlyphPrimitive[] = [
    // Open wash tub silhouette
    { kind: 'path', d: 'M 6 12 L 9.5 27 L 30.5 27 L 34 12', stroked: true },
    // Water surface wave (cubic Beziers for clean pdf-lib & browser parity)
    {
      kind: 'path',
      d: 'M 7.5 16.5 C 10.5 14.5 13.5 14.5 16.5 16.5 C 19.5 18.5 22.5 18.5 25.5 16.5 C 28.5 14.5 30.5 15 32.5 16.5',
      stroked: true,
    },
  ];

  if (wash === 'do_not_wash') {
    primitives.push({ kind: 'line', x1: 8, y1: 10, x2: 32, y2: 30 }, { kind: 'line', x1: 32, y1: 10, x2: 8, y2: 30 });
    return { viewBox: { ...DEFAULT_VIEWBOX }, primitives };
  }

  if (wash === 'hand') {
    // Simple hand silhouette dipping into the basin
    primitives.push(
      { kind: 'path', d: 'M 17 8 L 17 21', stroked: true },
      { kind: 'path', d: 'M 20 7 L 20 22', stroked: true },
      { kind: 'path', d: 'M 23 8 L 23 21', stroked: true },
      {
        kind: 'path',
        d: 'M 15.5 14 L 15.5 21 C 15.5 23.5 17.5 24.5 20 24.5 C 22.5 24.5 24.5 23.5 24.5 21 L 24.5 14',
        stroked: true,
      },
    );
    if (temp !== 'any') {
      const tempNum = temp === 'cold' ? '30' : temp === 'warm' ? '40' : '60';
      primitives.push({ kind: 'text', x: 20, y: 34.5, text: tempNum, fontSize: 7.5 });
    }
    return { viewBox: { ...DEFAULT_VIEWBOX }, primitives };
  }

  // Machine wash: optional temperature text inside basin + cycle underlines below
  if (temp !== 'any') {
    const tempNum = temp === 'cold' ? '30' : temp === 'warm' ? '40' : '60';
    primitives.push({ kind: 'text', x: 20, y: 24.5, text: tempNum, fontSize: 8.5 });
  }
  if (cycle === 'permanent_press') {
    primitives.push({ kind: 'line', x1: 11, y1: 31.5, x2: 29, y2: 31.5 });
  } else if (cycle === 'delicate') {
    primitives.push(
      { kind: 'line', x1: 11, y1: 31, x2: 29, y2: 31 },
      { kind: 'line', x1: 11, y1: 34.5, x2: 29, y2: 34.5 },
    );
  }
  return { viewBox: { ...DEFAULT_VIEWBOX }, primitives };
}

function buildBleachGlyph(bleach: CareInstructions['bleach']): CareSymbolGlyph {
  const primitives: CareGlyphPrimitive[] = [
    {
      kind: 'polygon',
      points: [
        { x: 20, y: 9 },
        { x: 32, y: 29 },
        { x: 8, y: 29 },
      ],
      stroked: true,
    },
  ];
  if (bleach === 'non_chlorine') {
    primitives.push(
      { kind: 'line', x1: 18, y1: 29, x2: 25, y2: 17.5 },
      { kind: 'line', x1: 23.5, y1: 29, x2: 28, y2: 21.5 },
    );
  } else if (bleach === 'none') {
    primitives.push({ kind: 'line', x1: 9, y1: 12, x2: 31, y2: 30 }, { kind: 'line', x1: 31, y1: 12, x2: 9, y2: 30 });
  }
  return { viewBox: { ...DEFAULT_VIEWBOX }, primitives };
}

function buildDryingGlyph(drying: CareInstructions['drying']): CareSymbolGlyph {
  const primitives: CareGlyphPrimitive[] = [{ kind: 'rect', x: 9, y: 9, width: 22, height: 22, rx: 1, stroked: true }];

  switch (drying) {
    case 'tumble_any':
      primitives.push({ kind: 'circle', cx: 20, cy: 20, r: 8.5, stroked: true });
      break;
    case 'tumble_medium':
      primitives.push(
        { kind: 'circle', cx: 20, cy: 20, r: 8.5, stroked: true },
        { kind: 'circle', cx: 17, cy: 20, r: 1.75, filled: true },
        { kind: 'circle', cx: 23, cy: 20, r: 1.75, filled: true },
      );
      break;
    case 'tumble_low':
      primitives.push(
        { kind: 'circle', cx: 20, cy: 20, r: 8.5, stroked: true },
        { kind: 'circle', cx: 20, cy: 20, r: 1.75, filled: true },
      );
      break;
    case 'tumble_no_heat':
      primitives.push({ kind: 'circle', cx: 20, cy: 20, r: 7.5, filled: true });
      break;
    case 'line_dry':
      primitives.push({ kind: 'path', d: 'M 10.5 11.5 C 15 17 25 17 29.5 11.5', stroked: true });
      break;
    case 'line_dry_shade':
      primitives.push(
        { kind: 'path', d: 'M 10.5 11.5 C 15 17 25 17 29.5 11.5', stroked: true },
        { kind: 'line', x1: 9, y1: 16, x2: 16, y2: 9 },
        { kind: 'line', x1: 9, y1: 21, x2: 21, y2: 9 },
      );
      break;
    case 'drip_dry':
      primitives.push(
        { kind: 'line', x1: 15, y1: 13.5, x2: 15, y2: 26.5 },
        { kind: 'line', x1: 20, y1: 13.5, x2: 20, y2: 26.5 },
        { kind: 'line', x1: 25, y1: 13.5, x2: 25, y2: 26.5 },
      );
      break;
    case 'dry_flat':
      primitives.push({ kind: 'line', x1: 13.5, y1: 20, x2: 26.5, y2: 20 });
      break;
  }
  return { viewBox: { ...DEFAULT_VIEWBOX }, primitives };
}

function buildIroningGlyph(ironing: CareInstructions['ironing']): CareSymbolGlyph {
  const isDashed = ironing === 'not_needed';
  const primitives: CareGlyphPrimitive[] = [
    { kind: 'path', d: 'M 9 27 L 31 27 L 28 17 L 14 17 L 12 13 L 22 13', stroked: true, dashed: isDashed },
  ];
  switch (ironing) {
    case 'cool':
      primitives.push({ kind: 'circle', cx: 20, cy: 22.5, r: 1.75, filled: true });
      break;
    case 'warm':
      primitives.push(
        { kind: 'circle', cx: 17, cy: 22.5, r: 1.75, filled: true },
        { kind: 'circle', cx: 23, cy: 22.5, r: 1.75, filled: true },
      );
      break;
    case 'any':
      primitives.push(
        { kind: 'circle', cx: 15.5, cy: 22.5, r: 1.5, filled: true },
        { kind: 'circle', cx: 20, cy: 22.5, r: 1.5, filled: true },
        { kind: 'circle', cx: 24.5, cy: 22.5, r: 1.5, filled: true },
      );
      break;
    case 'do_not_iron':
      primitives.push({ kind: 'line', x1: 9, y1: 12, x2: 31, y2: 30 }, { kind: 'line', x1: 31, y1: 12, x2: 9, y2: 30 });
      break;
    case 'not_needed':
      primitives.push({ kind: 'line', x1: 16, y1: 22.5, x2: 24, y2: 22.5, dashed: true });
      break;
  }
  return { viewBox: { ...DEFAULT_VIEWBOX }, primitives };
}

function buildDryCleaningGlyph(dryCleaning: CareInstructions['dryCleaning']): CareSymbolGlyph {
  const isDashed = dryCleaning === 'not_stated';
  const primitives: CareGlyphPrimitive[] = [
    { kind: 'circle', cx: 20, cy: 20, r: 10.5, stroked: true, dashed: isDashed },
  ];
  switch (dryCleaning) {
    case 'any_solvent':
      primitives.push({ kind: 'text', x: 20, y: 23.5, text: 'A', fontSize: 10 });
      break;
    case 'petroleum_only':
      primitives.push({ kind: 'text', x: 20, y: 23.5, text: 'F', fontSize: 10 });
      break;
    case 'do_not':
      primitives.push({ kind: 'line', x1: 9, y1: 10, x2: 31, y2: 30 }, { kind: 'line', x1: 31, y1: 10, x2: 9, y2: 30 });
      break;
    case 'not_stated':
      primitives.push({ kind: 'line', x1: 15, y1: 20, x2: 25, y2: 20 });
      break;
  }
  return { viewBox: { ...DEFAULT_VIEWBOX }, primitives };
}

// ---------------------------------------------------------------------------
// Safe SVG-to-primitives extractor for sanitized licensed ISO 3758 SVGs
// ---------------------------------------------------------------------------

function parseNumericAttr(attrs: string, name: string): number | undefined {
  const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(attrs);
  const raw = match?.[1] ?? match?.[2];
  if (raw === undefined) return undefined;
  const num = Number.parseFloat(raw.trim());
  return Number.isFinite(num) ? num : undefined;
}

function parseStringAttr(attrs: string, name: string): string | undefined {
  const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(attrs);
  return match?.[1] ?? match?.[2];
}

function parsePointsAttr(raw: string | undefined): Array<{ x: number; y: number }> {
  if (!raw) return [];
  const nums = raw
    .trim()
    .split(/[\s,]+/)
    .map((s) => Number.parseFloat(s))
    .filter((n) => Number.isFinite(n));
  const points: Array<{ x: number; y: number }> = [];
  for (let i = 0; i + 1 < nums.length; i += 2) {
    points.push({ x: nums[i], y: nums[i + 1] });
  }
  return points;
}

function paintFlags(attrs: string): { filled: boolean; stroked: boolean } {
  const fill = parseStringAttr(attrs, 'fill')?.trim().toLowerCase();
  const stroke = parseStringAttr(attrs, 'stroke')?.trim().toLowerCase();
  const filled = Boolean(fill && fill !== 'none' && fill !== 'transparent');
  const stroked = stroke ? stroke !== 'none' && stroke !== 'transparent' : !filled;
  return { filled, stroked };
}

function extractPlainSvgText(raw: string): string {
  let out = '';
  let depth = 0;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '<') {
      depth += 1;
      continue;
    }
    if (ch === '>') {
      if (depth > 0) depth -= 1;
      continue;
    }
    if (depth === 0) {
      out += ch;
    }
  }
  return out.trim();
}

/**
 * Extracts declarative geometric vector primitives from a pre-sanitized SVG string.
 * Enables safe React <svg> rendering (no innerHTML) and crisp pdf-lib vector rendering.
 */
export function extractSafeCareGlyphFromSvg(sanitizedSvg: string): CareSymbolGlyph | null {
  if (typeof sanitizedSvg !== 'string' || !sanitizedSvg.trim()) return null;

  const svgTagMatch = /<svg\b([^>]*)>/i.exec(sanitizedSvg);
  if (!svgTagMatch) return null;
  const svgAttrs = svgTagMatch[1] ?? '';

  let viewBox = { x: 0, y: 0, width: 40, height: 40 };
  const vbRaw = parseStringAttr(svgAttrs, 'viewBox');
  if (vbRaw) {
    const parts = vbRaw
      .trim()
      .split(/[\s,]+/)
      .map((s) => Number.parseFloat(s));
    if (parts.length === 4 && parts.every((n) => Number.isFinite(n)) && parts[2] > 0 && parts[3] > 0) {
      viewBox = { x: parts[0], y: parts[1], width: parts[2], height: parts[3] };
    }
  } else {
    const w = parseNumericAttr(svgAttrs, 'width');
    const h = parseNumericAttr(svgAttrs, 'height');
    if (w && h && w > 0 && h > 0) {
      viewBox = { x: 0, y: 0, width: w, height: h };
    }
  }

  const primitives: CareGlyphPrimitive[] = [];
  const tagRe = /<(path|line|rect|circle|ellipse|polygon|polyline|text)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/gi;
  let match: RegExpExecArray | null = tagRe.exec(sanitizedSvg);
  while (match !== null) {
    const tag = match[1].toLowerCase();
    const attrs = match[2] ?? '';
    const innerText = extractPlainSvgText(match[3] ?? '');
    const { filled, stroked } = paintFlags(attrs);
    const dashed = Boolean(parseStringAttr(attrs, 'stroke-dasharray'));

    if (tag === 'path') {
      const d = parseStringAttr(attrs, 'd')?.trim();
      if (d) {
        primitives.push({ kind: 'path', d, filled, stroked, dashed });
      }
    } else if (tag === 'line') {
      const x1 = parseNumericAttr(attrs, 'x1');
      const y1 = parseNumericAttr(attrs, 'y1');
      const x2 = parseNumericAttr(attrs, 'x2');
      const y2 = parseNumericAttr(attrs, 'y2');
      if (x1 !== undefined && y1 !== undefined && x2 !== undefined && y2 !== undefined) {
        primitives.push({ kind: 'line', x1, y1, x2, y2, dashed });
      }
    } else if (tag === 'rect') {
      const x = parseNumericAttr(attrs, 'x') ?? 0;
      const y = parseNumericAttr(attrs, 'y') ?? 0;
      const width = parseNumericAttr(attrs, 'width');
      const height = parseNumericAttr(attrs, 'height');
      const rx = parseNumericAttr(attrs, 'rx');
      if (width !== undefined && height !== undefined && width > 0 && height > 0) {
        primitives.push({ kind: 'rect', x, y, width, height, rx, filled, stroked, dashed });
      }
    } else if (tag === 'circle') {
      const cx = parseNumericAttr(attrs, 'cx') ?? 0;
      const cy = parseNumericAttr(attrs, 'cy') ?? 0;
      const r = parseNumericAttr(attrs, 'r');
      if (r !== undefined && r > 0) {
        primitives.push({ kind: 'circle', cx, cy, r, filled, stroked, dashed });
      }
    } else if (tag === 'ellipse') {
      const cx = parseNumericAttr(attrs, 'cx') ?? 0;
      const cy = parseNumericAttr(attrs, 'cy') ?? 0;
      const rx = parseNumericAttr(attrs, 'rx');
      const ry = parseNumericAttr(attrs, 'ry');
      if (rx !== undefined && ry !== undefined && rx > 0 && ry > 0) {
        primitives.push({ kind: 'ellipse', cx, cy, rx, ry, filled, stroked, dashed });
      }
    } else if (tag === 'polygon') {
      const points = parsePointsAttr(parseStringAttr(attrs, 'points'));
      if (points.length >= 2) {
        primitives.push({ kind: 'polygon', points, filled, stroked });
      }
    } else if (tag === 'polyline') {
      const points = parsePointsAttr(parseStringAttr(attrs, 'points'));
      if (points.length >= 2) {
        primitives.push({ kind: 'polyline', points, stroked: true });
      }
    } else if (tag === 'text' && innerText) {
      const x = parseNumericAttr(attrs, 'x') ?? viewBox.x + viewBox.width / 2;
      const y = parseNumericAttr(attrs, 'y') ?? viewBox.y + viewBox.height / 2;
      const fontSize = parseNumericAttr(attrs, 'font-size') ?? Math.max(6, viewBox.height * 0.22);
      primitives.push({ kind: 'text', x, y, text: innerText.slice(0, 12), fontSize });
    }

    match = tagRe.exec(sanitizedSvg);
  }

  if (primitives.length === 0) return null;
  return { viewBox, primitives };
}

// ---------------------------------------------------------------------------
// Deterministic 5-domain mapping
// ---------------------------------------------------------------------------

function resolveWashing(care: CareInstructions): Omit<ResolvedCareSymbol, 'source' | 'glyph'> & {
  defaultGlyph: CareSymbolGlyph;
} {
  const tempShort: Record<CareInstructions['waterTemperature'], string> = {
    cold: 'cold 30°C',
    warm: 'warm 40°C',
    hot: 'hot 60°C',
    any: '',
  };
  const cycleLong: Record<CareInstructions['cycle'], string> = {
    normal: 'normal cycle',
    permanent_press: 'permanent press cycle',
    delicate: 'delicate cycle',
  };

  if (care.wash === 'do_not_wash') {
    return {
      domain: 'washing',
      code: 'wash_do_not',
      shortLabel: 'Do not wash',
      accessibleLabel: 'Washing: Do not wash',
      defaultGlyph: buildWashGlyph('do_not_wash', care.waterTemperature, care.cycle),
    };
  }
  if (care.wash === 'hand') {
    const tempSuffix = tempShort[care.waterTemperature] ? ` ${tempShort[care.waterTemperature]}` : '';
    return {
      domain: 'washing',
      code: `wash_hand_${care.waterTemperature}`,
      shortLabel: `Hand wash${tempSuffix}`,
      accessibleLabel: `Washing: Hand wash${tempSuffix}`,
      defaultGlyph: buildWashGlyph('hand', care.waterTemperature, care.cycle),
    };
  }
  const tempSuffix = tempShort[care.waterTemperature] ? ` ${tempShort[care.waterTemperature]}` : '';
  return {
    domain: 'washing',
    code: `wash_machine_${care.waterTemperature}_${care.cycle}`,
    shortLabel: `Wash${tempSuffix || ' any temp'}`,
    accessibleLabel: `Washing: Machine wash${tempSuffix}, ${cycleLong[care.cycle]}`,
    defaultGlyph: buildWashGlyph('machine', care.waterTemperature, care.cycle),
  };
}

function resolveBleaching(care: CareInstructions): Omit<ResolvedCareSymbol, 'source' | 'glyph'> & {
  defaultGlyph: CareSymbolGlyph;
} {
  const labels: Record<CareInstructions['bleach'], { code: string; short: string; long: string }> = {
    any: { code: 'bleach_any', short: 'Any bleach', long: 'Bleaching: Any bleach when needed' },
    non_chlorine: {
      code: 'bleach_non_chlorine',
      short: 'Non-chlorine bleach',
      long: 'Bleaching: Non-chlorine bleach only',
    },
    none: { code: 'bleach_none', short: 'Do not bleach', long: 'Bleaching: Do not bleach' },
  };
  const info = labels[care.bleach];
  return {
    domain: 'bleaching',
    code: info.code,
    shortLabel: info.short,
    accessibleLabel: info.long,
    defaultGlyph: buildBleachGlyph(care.bleach),
  };
}

function resolveDrying(care: CareInstructions): Omit<ResolvedCareSymbol, 'source' | 'glyph'> & {
  defaultGlyph: CareSymbolGlyph;
} {
  const labels: Record<CareInstructions['drying'], { code: string; short: string; long: string }> = {
    tumble_any: { code: 'dry_tumble_any', short: 'Tumble dry', long: 'Drying: Tumble dry' },
    tumble_medium: { code: 'dry_tumble_medium', short: 'Tumble dry medium', long: 'Drying: Tumble dry medium heat' },
    tumble_low: { code: 'dry_tumble_low', short: 'Tumble dry low', long: 'Drying: Tumble dry low heat' },
    tumble_no_heat: { code: 'dry_tumble_no_heat', short: 'Tumble no heat', long: 'Drying: Tumble dry no heat' },
    line_dry: { code: 'dry_line', short: 'Line dry', long: 'Drying: Line dry' },
    line_dry_shade: { code: 'dry_line_shade', short: 'Line dry in shade', long: 'Drying: Line dry in shade' },
    drip_dry: { code: 'dry_drip', short: 'Drip dry', long: 'Drying: Drip dry' },
    dry_flat: { code: 'dry_flat', short: 'Dry flat', long: 'Drying: Dry flat' },
  };
  const info = labels[care.drying];
  return {
    domain: 'drying',
    code: info.code,
    shortLabel: info.short,
    accessibleLabel: info.long,
    defaultGlyph: buildDryingGlyph(care.drying),
  };
}

function resolveIroning(care: CareInstructions): Omit<ResolvedCareSymbol, 'source' | 'glyph'> & {
  defaultGlyph: CareSymbolGlyph;
} {
  const labels: Record<CareInstructions['ironing'], { code: string; short: string; long: string }> = {
    not_needed: { code: 'iron_not_needed', short: 'Iron not needed', long: 'Ironing: Ironing not needed' },
    any: { code: 'iron_any', short: 'Iron any heat', long: 'Ironing: Iron at any setting' },
    warm: { code: 'iron_warm', short: 'Warm iron', long: 'Ironing: Warm iron' },
    cool: { code: 'iron_cool', short: 'Cool iron', long: 'Ironing: Cool iron' },
    do_not_iron: { code: 'iron_do_not', short: 'Do not iron', long: 'Ironing: Do not iron' },
  };
  const info = labels[care.ironing];
  return {
    domain: 'ironing',
    code: info.code,
    shortLabel: info.short,
    accessibleLabel: info.long,
    defaultGlyph: buildIroningGlyph(care.ironing),
  };
}

function resolveDryCleaning(care: CareInstructions): Omit<ResolvedCareSymbol, 'source' | 'glyph'> & {
  defaultGlyph: CareSymbolGlyph;
} {
  const labels: Record<CareInstructions['dryCleaning'], { code: string; short: string; long: string }> = {
    not_stated: {
      code: 'dryclean_not_stated',
      short: 'Dryclean not set',
      long: 'Professional care: Dry cleaning not stated',
    },
    any_solvent: {
      code: 'dryclean_any',
      short: 'Dryclean',
      long: 'Professional care: Dryclean any solvent',
    },
    petroleum_only: {
      code: 'dryclean_petroleum',
      short: 'Petroleum only',
      long: 'Professional care: Dryclean petroleum solvent only',
    },
    do_not: {
      code: 'dryclean_do_not',
      short: 'Do not dryclean',
      long: 'Professional care: Do not dryclean',
    },
  };
  const info = labels[care.dryCleaning];
  return {
    domain: 'professional_care',
    code: info.code,
    shortLabel: info.short,
    accessibleLabel: info.long,
    defaultGlyph: buildDryCleaningGlyph(care.dryCleaning),
  };
}

/**
 * Deterministically maps any valid CareInstructions object to a 5-domain care symbol strip.
 * If an active licensed ISO 3758 pack is provided and has a valid sanitized SVG for a domain,
 * that glyph overrides the neutral ASTM D5489-aligned default.
 */
export function mapCareInstructionsToSymbols(
  care: CareInstructions,
  pack?: WorkspaceCareSymbolPack | null,
): ResolvedCareSymbolStrip {
  const useLicensed = Boolean(pack && pack.activeSource === 'licensed_iso3758' && pack.licenseConfirmed);
  const rawDomains = [
    resolveWashing(care),
    resolveBleaching(care),
    resolveDrying(care),
    resolveIroning(care),
    resolveDryCleaning(care),
  ] as const;

  let anyLicensedGlyphUsed = false;
  const resolved = rawDomains.map((item): ResolvedCareSymbol => {
    if (useLicensed && pack) {
      const customSvg = pack.glyphs[item.domain];
      const parsed = customSvg ? extractSafeCareGlyphFromSvg(customSvg) : null;
      if (parsed) {
        anyLicensedGlyphUsed = true;
        return {
          domain: item.domain,
          code: item.code,
          shortLabel: item.shortLabel,
          accessibleLabel: `${item.accessibleLabel} (Licensed ISO 3758)`,
          source: 'licensed_iso3758',
          glyph: parsed,
        };
      }
    }
    return {
      domain: item.domain,
      code: item.code,
      shortLabel: item.shortLabel,
      accessibleLabel: item.accessibleLabel,
      source: 'neutral_astm',
      glyph: item.defaultGlyph,
    };
  }) as [ResolvedCareSymbol, ResolvedCareSymbol, ResolvedCareSymbol, ResolvedCareSymbol, ResolvedCareSymbol];

  const effectiveSource: CareSymbolSource = useLicensed && anyLicensedGlyphUsed ? 'licensed_iso3758' : 'neutral_astm';

  return {
    source: effectiveSource,
    sourceBadge: CARE_SYMBOL_SOURCE_BADGES[effectiveSource],
    legalNotice: CARE_SYMBOL_LEGAL_NOTICE,
    packName: effectiveSource === 'licensed_iso3758' ? pack?.packName : undefined,
    licenseReference: effectiveSource === 'licensed_iso3758' ? pack?.licenseReference : undefined,
    symbols: resolved,
  };
}
