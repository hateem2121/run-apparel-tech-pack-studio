import { CARE_SYMBOL_DOMAINS, type CareSymbolDomain, extractSafeCareGlyphFromSvg } from '../domain/careSymbols';
import { sanitizeSvgWithXmlAllowlist } from './svgSanitizer';

const CARE_SYMBOL_SVG_OPTIONS = {
  maxBytes: 64 * 1024,
  maxNodes: 400,
  maxPathLength: 20_000,
} as const;

export interface SanitizedCareGlyphResult {
  sanitizedSvg: string;
  nodeCount: number;
}

/**
 * Strictly validates and sanitizes a user-uploaded licensed ISO 3758 care symbol SVG.
 * Rejects scripts, inline event handlers, external links, embedded raster images,
 * foreignObject/SMIL/HTML elements, and SVGs with no valid vector primitives.
 */
export function sanitizeCareSymbolSvg(rawSvg: string, domainLabel = 'care symbol'): SanitizedCareGlyphResult {
  if (typeof rawSvg !== 'string' || !rawSvg.trim()) {
    throw new Error(`Care symbol SVG rejection (${domainLabel}): empty SVG file.`);
  }

  // Reject embedded raster <image> elements explicitly before allowlist sanitization
  if (/<image\b/i.test(rawSvg)) {
    throw new Error(`Care symbol SVG rejection (${domainLabel}): embedded raster <image> payloads are not allowed.`);
  }

  // Reject <a> links explicitly so care glyphs cannot carry external or interactive links
  if (/<a\b/i.test(rawSvg)) {
    throw new Error(
      `Care symbol SVG rejection (${domainLabel}): hyperlink <a> elements are not allowed in care glyphs.`,
    );
  }

  const result = sanitizeSvgWithXmlAllowlist(rawSvg, CARE_SYMBOL_SVG_OPTIONS);

  if (result.strippedThreats.length > 0) {
    throw new Error(
      `Care symbol SVG rejection (${domainLabel}): unsafe markup detected (${result.strippedThreats.join(', ')}).`,
    );
  }

  const extracted = extractSafeCareGlyphFromSvg(result.sanitizedSvg);
  if (!extracted || extracted.primitives.length === 0) {
    throw new Error(
      `Care symbol SVG rejection (${domainLabel}): SVG must contain at least one visible vector shape (path, line, rect, circle, ellipse, polygon, polyline, or text).`,
    );
  }

  return {
    sanitizedSvg: result.sanitizedSvg,
    nodeCount: result.nodeCount,
  };
}

/**
 * Sanitizes a record of domain -> raw SVG strings for a licensed ISO 3758 care symbol pack.
 * Requires all five care domains to be present and valid.
 */
export function sanitizeLicensedCareSymbolPackGlyphs(
  glyphs: Partial<Record<CareSymbolDomain, string>>,
): Record<CareSymbolDomain, string> {
  const sanitized = {} as Record<CareSymbolDomain, string>;
  for (const domain of CARE_SYMBOL_DOMAINS) {
    const raw = glyphs[domain];
    if (!raw?.trim()) {
      throw new Error(`Licensed ISO 3758 pack requires an SVG glyph for all five care domains (missing "${domain}").`);
    }
    sanitized[domain] = sanitizeCareSymbolSvg(raw, domain).sanitizedSvg;
  }
  return sanitized;
}
