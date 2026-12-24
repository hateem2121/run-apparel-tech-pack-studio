import type { ColorwayVariant } from './schemas';

export type PantoneSystem = 'pantone_tcx' | 'pantone_tpx' | 'pantone_c';
export type ColorStandardSystem = NonNullable<ColorwayVariant['colorStandardSystem']>;

export type PantoneSwatch = {
  code: string;
  name: string;
  system: PantoneSystem;
  /** Approximate sRGB screen preview only — never an approved physical lab-dip. */
  hex: string;
};

export const COLOR_STANDARD_SYSTEM_LABELS: Record<ColorStandardSystem, string> = {
  pantone_tcx: 'Pantone TCX (Cotton)',
  pantone_tpx: 'Pantone TPX (Paper)',
  pantone_c: 'Pantone C (Solid Coated)',
  ral: 'RAL Classic / Design',
  archroma: 'Archroma (Color Atlas)',
  csi: 'CSI (ColorWall)',
  customer_physical_swatch: 'Customer physical swatch',
  screen_preview_only: 'Screen preview only',
};

export const PHYSICAL_LAB_DIP_DISCLAIMER =
  'Digital screen previews are for layout reference only and are not approved physical lab-dips.';

let cachedCatalogPromise: Promise<readonly PantoneSwatch[]> | null = null;

/**
 * Lazily loads the offline Pantone TCX / TPX / C catalog in an async chunk
 * so editor startup and the main production bundle stay lightweight.
 */
export function loadPantoneCatalog(): Promise<readonly PantoneSwatch[]> {
  if (!cachedCatalogPromise) {
    cachedCatalogPromise = import('./pantoneCatalogData').then((mod) => mod.PANTONE_CATALOG_DATA);
  }
  return cachedCatalogPromise;
}

export function formatSwatchLabel(swatch: Pick<PantoneSwatch, 'code' | 'name'>): string {
  return `${swatch.code} ${swatch.name}`;
}

export function searchPantoneSwatches(
  swatches: readonly PantoneSwatch[],
  query: string,
  options?: { system?: PantoneSystem; limit?: number },
): PantoneSwatch[] {
  const limit = options?.limit ?? 12;
  const trimmed = query.trim().toLowerCase();
  const pool = options?.system ? swatches.filter((s) => s.system === options.system) : swatches;

  if (!trimmed) {
    return pool.slice(0, limit);
  }

  const tokens = trimmed.split(/\s+/).filter(Boolean);
  const compactQuery = trimmed.replace(/[\s-]/g, '');

  const scored: Array<{ swatch: PantoneSwatch; score: number }> = [];
  for (const swatch of pool) {
    const codeLower = swatch.code.toLowerCase();
    const nameLower = swatch.name.toLowerCase();
    const full = `${codeLower} ${nameLower}`;
    const compactCode = codeLower.replace(/[\s-]/g, '');

    if (codeLower === trimmed || full === trimmed) {
      scored.push({ swatch, score: 100 });
      continue;
    }
    if (codeLower.startsWith(trimmed) || compactCode.startsWith(compactQuery)) {
      scored.push({ swatch, score: 85 });
      continue;
    }
    if (nameLower.startsWith(trimmed)) {
      scored.push({ swatch, score: 75 });
      continue;
    }
    if (tokens.every((t) => full.includes(t)) || compactCode.includes(compactQuery)) {
      scored.push({ swatch, score: 60 });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.swatch.code.localeCompare(b.swatch.code));
  return scored.slice(0, limit).map((item) => item.swatch);
}

/**
 * Matches a Pantone swatch from a stored reference string such as:
 * - "19-4006 TCX"
 * - "19-4006 TCX Caviar"
 * - "Pantone 19-4006 TCX"
 * - "DTM — 19-4006 TCX"
 * - "289 C" / "Cool Gray 11 C"
 */
export function findPantoneSwatchByRef(swatches: readonly PantoneSwatch[], rawRef: string): PantoneSwatch | null {
  const cleaned = rawRef.trim();
  if (!cleaned) return null;
  const lower = cleaned.toLowerCase();

  for (const swatch of swatches) {
    const codeLower = swatch.code.toLowerCase();
    const fullLower = `${codeLower} ${swatch.name.toLowerCase()}`;
    if (lower === codeLower || lower === fullLower) {
      return swatch;
    }
  }

  // Extract embedded TCX/TPX code e.g. "DTM — 19-4006 TCX" or "Obsidian (19-4006 TCX)"
  const tcxTpxMatch = cleaned.match(/\b(\d{2}-\d{4})\s*(TCX|TPX)\b/i);
  if (tcxTpxMatch) {
    const normalized = `${tcxTpxMatch[1]} ${tcxTpxMatch[2].toUpperCase()}`.toLowerCase();
    const found = swatches.find((s) => s.code.toLowerCase() === normalized);
    if (found) return found;
  }

  // Extract embedded Pantone C code e.g. "289 C", "Black 6 C", "Cool Gray 11 C"
  for (const swatch of swatches) {
    if (swatch.system !== 'pantone_c') continue;
    const escaped = swatch.code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(?:^|[\\s—–(-])${escaped}(?:$|[\\s)—–-])`, 'i').test(cleaned)) {
      return swatch;
    }
  }

  return null;
}

const VALID_TCX_RE = /^(?:PANTONE\s+)?\d{2}-\d{4}\s+TCX(?:\s+.+)?$/i;
const VALID_TPX_RE = /^(?:PANTONE\s+)?\d{2}-\d{4}\s+TPX(?:\s+.+)?$/i;
const VALID_PANTONE_C_RE =
  /^(?:PANTONE\s+)?(?:\d{3,4}|Black(?:\s+\d)?|White|Cool\s+Gray\s+\d{1,2}|Warm\s+Gray\s+\d{1,2}|Process\s+[A-Za-z]+)\s+C(?:\s+.+)?$/i;
const VALID_RAL_RE = /^RAL\s+\d{4}(?:\s+.+)?$/i;

export function inferColorStandardSystem(rawRef: string): ColorStandardSystem | undefined {
  const value = rawRef.trim();
  if (!value) return undefined;
  if (/\bTCX\b/i.test(value)) return 'pantone_tcx';
  if (/\bTPX\b/i.test(value)) return 'pantone_tpx';
  if (VALID_PANTONE_C_RE.test(value)) return 'pantone_c';
  if (/^RAL\s+\d/i.test(value)) return 'ral';
  if (/\bArchroma\b/i.test(value)) return 'archroma';
  if (/\bCSI\b/i.test(value)) return 'csi';
  return undefined;
}

export type ColorReferenceValidation = {
  valid: boolean;
  hint?: string;
};

/**
 * Non-blocking syntax validator for Pantone TCX/TPX/C and RAL references.
 * Custom lab-dip codes, Archroma, CSI, and free-text supplier references remain valid.
 */
export function validateColorReferenceSyntax(
  rawRef: string,
  selectedSystem?: ColorStandardSystem,
): ColorReferenceValidation {
  const value = rawRef.trim();
  if (!value) return { valid: true };

  // If user explicitly chose a non-Pantone/non-RAL custom standard, never nag with Pantone syntax
  if (
    selectedSystem === 'archroma' ||
    selectedSystem === 'csi' ||
    selectedSystem === 'customer_physical_swatch' ||
    selectedSystem === 'screen_preview_only'
  ) {
    return { valid: true };
  }

  if (
    VALID_TCX_RE.test(value) ||
    VALID_TPX_RE.test(value) ||
    VALID_PANTONE_C_RE.test(value) ||
    VALID_RAL_RE.test(value)
  ) {
    return { valid: true };
  }

  if (selectedSystem === 'pantone_tcx' || /\bTCX\b/i.test(value)) {
    return {
      valid: false,
      hint: 'Expected Pantone TCX format such as 19-4006 TCX (two digits, hyphen, four digits, then TCX).',
    };
  }

  if (selectedSystem === 'pantone_tpx' || /\bTPX\b/i.test(value)) {
    return {
      valid: false,
      hint: 'Expected Pantone TPX format such as 19-4006 TPX (two digits, hyphen, four digits, then TPX).',
    };
  }

  if (selectedSystem === 'pantone_c') {
    return {
      valid: false,
      hint: 'Expected Pantone Solid Coated format such as 289 C, Cool Gray 11 C, or Black C.',
    };
  }

  if (selectedSystem === 'ral' || /^RAL\b/i.test(value)) {
    return {
      valid: false,
      hint: 'Expected RAL format such as RAL 9005 (RAL followed by 4 digits).',
    };
  }

  // Catch likely typos of Pantone codes even when no system is explicitly selected
  if (/^(?:PANTONE\s+)?\d{1,3}-\d{1,5}(?:\s+[A-Z]{1,4})?$/i.test(value) || /^PANTONE\b/i.test(value)) {
    return {
      valid: false,
      hint: 'Expected Pantone format such as 19-4006 TCX, 19-4006 TPX, or 289 C.',
    };
  }

  return { valid: true };
}

export function hexToRgbLabel(hex: string | null | undefined): string | null {
  if (!hex || !/^#[0-9A-Fa-f]{6}$/.test(hex)) return null;
  const upper = hex.toUpperCase();
  const r = Number.parseInt(upper.slice(1, 3), 16);
  const g = Number.parseInt(upper.slice(3, 5), 16);
  const b = Number.parseInt(upper.slice(5, 7), 16);
  return `${upper} · RGB(${r},${g},${b})`;
}
