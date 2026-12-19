import { CERTIFICATE_SCHEME_LABELS, type CertificateScheme } from './complianceSchemas';
import type { TechPackProject } from './schemas';

/**
 * Green-claim check (gap list item 4), from Directive (EU) 2024/825, read 29 November 2026 on the EU
 * Publications Office. From 27 September 2026 the following are banned in the EU:
 * - a generic environmental claim (examples in recital 9: "environmentally friendly", "eco-friendly",
 *   "green", "nature's friend", "ecological", "environmentally correct", "climate friendly", "gentle on the
 *   environment", "carbon friendly", "energy efficient", "biodegradable", "biobased") unless the trader can
 *   show recognised excellent environmental performance (EU Ecolabel or an official EN ISO 14024 type I
 *   ecolabel); "conscious", "sustainable" and "responsible" cannot rest on that alone (recital 10);
 * - a claim, based on offsetting, that a product has a neutral, reduced or positive greenhouse-gas impact;
 * - a sustainability label that is not based on a certification scheme or set by a public authority.
 * A specific claim stated on the same medium ("60% recycled polyester") is not generic.
 */

export interface ClaimText {
  field: string;
  text: string;
  entityId?: string;
}

export interface GreenClaimFinding {
  id: string;
  ruleId: 'GRN-001' | 'GRN-002' | 'GRN-003' | 'GRN-004';
  severity: 'warning' | 'info';
  category: 'compliance_gap';
  section: 'compliance';
  entityId?: string;
  title: string;
  detail: string;
  remediationHint: string;
}

/** Claims that can be backed by the EU Ecolabel or an EN ISO 14024 type I ecolabel. */
const GENERIC_ENVIRONMENTAL_CLAIMS: Array<{ term: string; pattern: RegExp }> = [
  { term: 'environmentally friendly', pattern: /\benvironment(al(ly)?)?[\s-]*friendly\b/i },
  { term: 'eco-friendly', pattern: /\beco[\s-]*friendly\b/i },
  { term: 'eco', pattern: /\beco\b(?![\s-]*(passport|tex|friendly))/i },
  {
    term: 'green',
    pattern:
      /\b(go|be|truly|100\s*%|more|choose)\s+green\b|\bgreen\s+(product|choice|fashion|clothing|garment|alternative|packaging|materials?|collection|future)\b/i,
  },
  { term: "nature's friend", pattern: /\bnature'?s\s+friend\b/i },
  { term: 'ecological', pattern: /\becological(ly)?\b/i },
  { term: 'environmentally correct', pattern: /\benvironmentally\s+correct\b/i },
  { term: 'climate friendly', pattern: /\bclimate[\s-]*friendly\b/i },
  { term: 'gentle on the environment', pattern: /\bgentle\s+on\s+the\s+(environment|planet)\b/i },
  { term: 'carbon friendly', pattern: /\bcarbon[\s-]*friendly\b/i },
  { term: 'energy efficient', pattern: /\benergy[\s-]*efficient\b/i },
  { term: 'biodegradable', pattern: /\bbiodegradable\b/i },
  { term: 'biobased', pattern: /\bbio[\s-]*based\b/i },
  { term: 'planet friendly', pattern: /\b(planet|earth)[\s-]*friendly\b/i },
  { term: 'environmentally conscious', pattern: /\benvironmentally\s+conscious\b/i },
];

/** Claims that cover more than environmental performance, so an ecolabel alone cannot back them. */
const BROAD_CLAIMS: Array<{ term: string; pattern: RegExp }> = [
  { term: 'sustainable', pattern: /\bsustainabl[ey]\b/i },
  { term: 'conscious', pattern: /\bconscious\b/i },
  { term: 'responsible', pattern: /\bresponsibl[ey]\b(?!\s+(wool|down)\s+standard)/i },
];

const OFFSET_CLAIMS: Array<{ term: string; pattern: RegExp }> = [
  { term: 'carbon neutral', pattern: /\b(carbon|co2|co₂|climate)[\s-]*neutral\b/i },
  { term: 'net zero', pattern: /\bnet[\s-]*zero\b/i },
  { term: 'climate positive', pattern: /\b(climate|carbon)[\s-]*positive\b/i },
  { term: 'carbon compensated', pattern: /\b(carbon|co2|emissions?)[\s-]*(compensated|offset)\b/i },
];

/** Label names that refer to a certification scheme; a mention needs a matching certificate on the pack. */
const SCHEME_MENTIONS: Array<{ schemes: CertificateScheme[]; pattern: RegExp }> = [
  { schemes: ['oeko_tex_standard_100', 'oeko_tex_made_in_green', 'oeko_tex_eco_passport'], pattern: /oeko[\s-]*tex/i },
  { schemes: ['bluesign_product'], pattern: /bluesign/i },
  { schemes: ['ocs'], pattern: /\bOCS\b|organic content standard/i },
  { schemes: ['grs'], pattern: /\bGRS\b|global recycled standard/i },
  { schemes: ['rcs'], pattern: /\bRCS\b|recycled claim standard/i },
  { schemes: ['rws'], pattern: /\bRWS\b|responsible wool standard/i },
  { schemes: ['rds'], pattern: /\bRDS\b|responsible down standard/i },
  { schemes: ['fsc'], pattern: /\bFSC\b/i },
  { schemes: ['better_cotton'], pattern: /better\s+cotton/i },
  { schemes: ['cradle_to_cradle'], pattern: /cradle\s+to\s+cradle/i },
  { schemes: ['eu_ecolabel'], pattern: /eu\s+ecolabel/i },
];

/** The texts that end up on labels, hang tags, packaging, prints or product copy. */
export function collectClaimTexts(project: TechPackProject): ClaimText[] {
  const texts: ClaimText[] = [];
  const add = (field: string, text: string | undefined | null, entityId?: string) => {
    if (text?.trim()) texts.push({ field, text, entityId });
  };
  add('Product summary', project.style.productSummary);
  add('Intended use', project.style.intendedUse);
  add('Technical notes', project.style.technicalNotes);
  for (const label of project.labelPackagingSpecs) {
    add(`Label ${label.type.replace(/_/g, ' ')}: text`, label.careOrContentText, label.id);
    add(`Label ${label.type.replace(/_/g, ' ')}: notes`, label.notes, label.id);
  }
  const packaging = project.packagingConfig;
  if (packaging) {
    add('Hang tag and stickers', packaging.hangtagAndStickerSpec);
    add('Inserts and tissue', packaging.insertsAndTissueSpec);
    add('Packing notes', packaging.packingNotes);
    add('Individual packaging', packaging.individualPackagingMaterial.value);
  }
  for (const decoration of project.decorationSpecs) {
    add(`Artwork ${decoration.code}: name`, decoration.name, decoration.id);
    add(`Artwork ${decoration.code}: description`, decoration.description, decoration.id);
    add(`Artwork ${decoration.code}: production notes`, decoration.productionNotes, decoration.id);
  }
  for (const section of project.customSections) {
    for (const field of section.fields) add(`${section.title}: ${field.label}`, field.value.value, field.id);
  }
  return texts;
}

function snippet(text: string, index: number, length: number): string {
  const start = Math.max(0, index - 30);
  const end = Math.min(text.length, index + length + 30);
  return `${start > 0 ? '…' : ''}${text.slice(start, end).replace(/\s+/g, ' ').trim()}${end < text.length ? '…' : ''}`;
}

function heldSchemes(project: TechPackProject): Set<CertificateScheme> {
  const schemes = new Set<CertificateScheme>();
  for (const certificate of project.compliance?.productCertificates ?? []) schemes.add(certificate.scheme);
  for (const material of project.materials ?? [])
    for (const certificate of material.compliance?.certificates ?? []) schemes.add(certificate.scheme);
  return schemes;
}

export function greenClaimFindings(project: TechPackProject): GreenClaimFinding[] {
  const markets = project.compliance?.targetMarkets ?? [];
  const sellsInEu = markets.includes('EU');
  const sellsInUk = markets.includes('UK');
  const severity = sellsInEu || sellsInUk ? 'warning' : 'info';
  const schemes = heldSchemes(project);
  const hasEcolabel = schemes.has('eu_ecolabel');
  const findings: GreenClaimFinding[] = [];
  const marketNote =
    sellsInEu && sellsInUk
      ? 'Banned in the EU since 27 Sep 2026 and enforced in the UK under the UK CMA Green Claims Code (DMCCA)'
      : sellsInUk
        ? 'Restricted in the UK under the UK CMA Green Claims Code (DMCCA), and banned in the EU since 27 Sep 2026 if sold there'
        : sellsInEu
          ? 'Banned in the EU since 27 Sep 2026'
          : 'Banned in the EU since 27 Sep 2026, if this style is sold there';

  for (const item of collectClaimTexts(project)) {
    for (const claim of GENERIC_ENVIRONMENTAL_CLAIMS) {
      const match = claim.pattern.exec(item.text);
      if (!match || hasEcolabel) continue;
      findings.push({
        id: `grn1_${findings.length}`,
        ruleId: 'GRN-001',
        severity,
        category: 'compliance_gap',
        section: 'compliance',
        entityId: item.entityId,
        title: `Generic environmental claim "${claim.term}" in ${item.field}`,
        detail: `"${snippet(item.text, match.index, match[0].length)}". ${marketNote} unless recognised excellent environmental performance (EU Ecolabel or an EN ISO 14024 type I ecolabel) backs it.`,
        remediationHint:
          'Replace it with a specific, provable statement, such as "60% recycled polyester (GRS certified)".',
      });
    }
    for (const claim of BROAD_CLAIMS) {
      const match = claim.pattern.exec(item.text);
      if (!match) continue;
      findings.push({
        id: `grn1b_${findings.length}`,
        ruleId: 'GRN-001',
        severity,
        category: 'compliance_gap',
        section: 'compliance',
        entityId: item.entityId,
        title: `Broad claim "${claim.term}" in ${item.field}`,
        detail: `"${snippet(item.text, match.index, match[0].length)}". ${marketNote}; an ecolabel alone cannot back it, because it also covers social qualities.`,
        remediationHint: 'Say exactly what is better and how it is proven, or remove the word.',
      });
    }
    for (const claim of OFFSET_CLAIMS) {
      const match = claim.pattern.exec(item.text);
      if (!match) continue;
      findings.push({
        id: `grn2_${findings.length}`,
        ruleId: 'GRN-002',
        severity,
        category: 'compliance_gap',
        section: 'compliance',
        entityId: item.entityId,
        title: `Offsetting claim "${claim.term}" in ${item.field}`,
        detail: `"${snippet(item.text, match.index, match[0].length)}". ${marketNote}: a product may not be called neutral, reduced or positive on the basis of offsetting.`,
        remediationHint: 'Remove the claim from the product, label and packaging.',
      });
    }
    for (const mention of SCHEME_MENTIONS) {
      const match = mention.pattern.exec(item.text);
      if (!match || mention.schemes.some((scheme) => schemes.has(scheme))) continue;
      findings.push({
        id: `grn3_${findings.length}`,
        ruleId: 'GRN-003',
        severity: 'warning',
        category: 'compliance_gap',
        section: 'compliance',
        entityId: item.entityId,
        title: `${CERTIFICATE_SCHEME_LABELS[mention.schemes[0]]} named in ${item.field} without a recorded certificate`,
        detail: `"${snippet(item.text, match.index, match[0].length)}". A scheme's name or logo may only be used with a valid certificate.`,
        remediationHint: 'Record the certificate on the material or the product, or remove the mention.',
      });
    }
  }
  return findings;
}
