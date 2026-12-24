import {
  mapCareInstructionsToSymbols,
  type ResolvedCareSymbolStrip,
  type WorkspaceCareSymbolPack,
} from './careSymbols';
import type { CareInstructions, ComplianceProfile, EconomicOperator, TargetMarket } from './complianceSchemas';
import { ComplianceProfileSchema, TARGET_MARKET_LABELS } from './complianceSchemas';
import { EU_LABEL_LANGUAGES, EU_LANGUAGE_NAMES, type EuLabelLanguage } from './euFibreNames';
import {
  EU_MEMBER_STATE_LANGUAGES,
  euFibreName,
  type FibreDefinition,
  resolveFibre,
  sasoArabicName,
} from './fibreNames';
import { type LabelComponent, labelComponents } from './labelComponents';
import { sizeLabelLines, trackingLabelLines } from './productSafetyEngine';
import type { MaterialSpec, TechPackProject } from './schemas';
import { sharedStepName } from './stepNames';

export { labelComponents };

/**
 * Label sheets per market (gap list item 2). Each sheet lists what the label must say and what is
 * still missing. Rules read 29 November 2026:
 * - EU: Regulation 1007/2011 Arts 5, 9, 16(3) (names, percentages, the official language of each country
 *   sold in); GPSR 2023/988 Arts 9(5), 9(6), 11(3), 16(1) (type or batch, name, registered trade name,
 *   postal and electronic address of the manufacturer, and an EU-established responsible person).
 * - US: 16 CFR 303.3, 303.4, 303.16, 303.20 (generic names by weight, "other fiber" under 5% unless
 *   functional, English, RN or name, country of origin) and 16 CFR 423.6 (care instructions).
 * - Canada: Competition Bureau guide to the textile labelling regulations (bilingual fibre names;
 *   dealer name and full postal address, or CA number; origin only when an import claim is made).
 * - Saudi Arabia: SASO textile regulation, 2nd edition (12 Jan 2024), Article 4 (Arabic, other languages
 *   allowed; fibre names and percentages; size; supplier name and commercial registration on the outer
 *   packaging; country of origin; treatment; care and disposal instructions). Batch and importer come from
 *   the 2026 draft, seen only in secondary sources.
 * - UK and UAE: not read at the source; the sheets follow the EU (UK) and Saudi (UAE) pattern and say so.
 */

type LabelLineStatus = 'ok' | 'missing' | 'draft';

export interface LabelLine {
  label?: string;
  text: string;
  lang?: string;
  dir?: 'ltr' | 'rtl';
  status: LabelLineStatus;
}

interface LabelSheetSection {
  heading: string;
  lines: LabelLine[];
  careSymbolStrip?: ResolvedCareSymbolStrip;
}

export interface MarketLabelSheet {
  market: TargetMarket;
  title: string;
  sections: LabelSheetSection[];
  missing: string[];
  notes: string[];
}

/** Two-letter codes mapped to English names for the countries most often seen on labels. */
export const COUNTRY_NAMES: Record<string, string> = {
  PK: 'Pakistan',
  CN: 'China',
  BD: 'Bangladesh',
  IN: 'India',
  TR: 'Türkiye',
  VN: 'Vietnam',
  LK: 'Sri Lanka',
  ID: 'Indonesia',
  KH: 'Cambodia',
  MM: 'Myanmar',
  EG: 'Egypt',
  MA: 'Morocco',
  TN: 'Tunisia',
  JO: 'Jordan',
  PT: 'Portugal',
  IT: 'Italy',
  ES: 'Spain',
  RO: 'Romania',
  BG: 'Bulgaria',
  PL: 'Poland',
  DE: 'Germany',
  FR: 'France',
  GB: 'United Kingdom',
  US: 'United States',
  CA: 'Canada',
  MX: 'Mexico',
  GT: 'Guatemala',
  HN: 'Honduras',
  SV: 'El Salvador',
  SA: 'Saudi Arabia',
  AE: 'United Arab Emirates',
  TH: 'Thailand',
  MY: 'Malaysia',
  PH: 'Philippines',
  JP: 'Japan',
  KR: 'South Korea',
  TW: 'Taiwan',
  ET: 'Ethiopia',
  KE: 'Kenya',
  MG: 'Madagascar',
};

/** Drafted Arabic country names, shown as drafts until someone checks them. */
const ARABIC_COUNTRY_NAMES_DRAFT: Record<string, string> = {
  PK: 'باكستان',
  CN: 'الصين',
  BD: 'بنغلاديش',
  IN: 'الهند',
  TR: 'تركيا',
  VN: 'فيتنام',
  LK: 'سريلانكا',
  ID: 'إندونيسيا',
  KH: 'كمبوديا',
  EG: 'مصر',
  MA: 'المغرب',
  JO: 'الأردن',
  PT: 'البرتغال',
  IT: 'إيطاليا',
  SA: 'المملكة العربية السعودية',
  AE: 'الإمارات العربية المتحدة',
};

export function countryName(code: string): string {
  return COUNTRY_NAMES[code] ?? code;
}

function profileOf(project: TechPackProject): ComplianceProfile {
  return project.compliance ?? ComplianceProfileSchema.parse({});
}

interface ResolvedFibre {
  raw: string;
  percentage: number;
  fibre?: FibreDefinition;
}

function resolvedFibres(material: MaterialSpec): ResolvedFibre[] {
  return [...material.compositionFibers]
    .sort((a, b) => b.percentage - a.percentage)
    .map((fiber) => ({ raw: fiber.fiberName, percentage: fiber.percentage, fibre: resolveFibre(fiber.fiberName) }));
}

function pct(value: number): string {
  return `${Number.isInteger(value) ? value : value.toFixed(1)}%`;
}

function formatOperator(operator: EconomicOperator | undefined): string | null {
  if (!operator?.name.trim() || !operator.postalAddress.trim()) return null;
  const contact = [operator.email, operator.website]
    .map((item) => item.trim())
    .filter(Boolean)
    .join(', ');
  return [
    operator.tradeName.trim() && operator.tradeName.trim() !== operator.name.trim()
      ? `${operator.name.trim()} (${operator.tradeName.trim()})`
      : operator.name.trim(),
    operator.postalAddress.trim().replace(/\s*\n\s*/g, ', '),
    operator.countryCode ? countryName(operator.countryCode) : '',
    contact,
  ]
    .filter(Boolean)
    .join(', ');
}

function hasElectronicAddress(operator: EconomicOperator | undefined): boolean {
  return Boolean(operator && (operator.email.trim() || operator.website.trim()));
}

export function careToFtcWords(care: CareInstructions): string[] {
  const lines: string[] = [];
  if (care.wash === 'do_not_wash') {
    lines.push('Do not wash');
  } else {
    const temperature = care.waterTemperature === 'any' ? '' : ` ${care.waterTemperature}`;
    const cycle =
      care.wash === 'machine' && care.cycle === 'delicate'
        ? ', delicate cycle'
        : care.wash === 'machine' && care.cycle === 'permanent_press'
          ? ', permanent press cycle'
          : '';
    lines.push(`${care.wash === 'machine' ? 'Machine wash' : 'Hand wash'}${temperature}${cycle}`);
  }
  if (care.bleach === 'non_chlorine') lines.push('Only non-chlorine bleach, when needed');
  if (care.bleach === 'none') lines.push('Do not bleach');
  const drying: Record<CareInstructions['drying'], string> = {
    tumble_any: 'Tumble dry',
    tumble_medium: 'Tumble dry medium',
    tumble_low: 'Tumble dry low',
    tumble_no_heat: 'Tumble dry no heat',
    line_dry: 'Line dry',
    line_dry_shade: 'Line dry in shade',
    drip_dry: 'Drip dry',
    dry_flat: 'Dry flat',
  };
  if (care.wash !== 'do_not_wash') lines.push(drying[care.drying]);
  if (care.ironing === 'any') lines.push('Iron');
  if (care.ironing === 'warm') lines.push('Warm iron');
  if (care.ironing === 'cool') lines.push('Cool iron');
  if (care.ironing === 'do_not_iron') lines.push('Do not iron');
  if (care.dryCleaning === 'any_solvent') lines.push('Dryclean');
  if (care.dryCleaning === 'petroleum_only') lines.push('Professionally dryclean, petroleum solvent only');
  if (care.dryCleaning === 'do_not') lines.push('Do not dryclean');
  for (const extra of care.extraInstructions) if (extra.trim()) lines.push(extra.trim());
  return lines;
}

function careSection(
  care: CareInstructions | undefined,
  required: boolean,
  careSymbolPack?: WorkspaceCareSymbolPack | null,
): LabelSheetSection {
  if (!care) {
    return {
      heading: 'Care',
      lines: [
        {
          text: required ? 'Care instructions not entered' : 'No care instructions entered (optional for this market)',
          status: required ? 'missing' : 'ok',
        },
      ],
    };
  }
  const lines: LabelLine[] = careToFtcWords(care).map((text) => ({ text, lang: 'en', status: 'ok' as const }));
  if (care.iso3758SymbolNote.trim())
    lines.push({ label: 'Symbols (ISO 3758)', text: care.iso3758SymbolNote.trim(), status: 'ok' });
  return {
    heading: 'Care',
    lines,
    careSymbolStrip: mapCareInstructionsToSymbols(care, careSymbolPack),
  };
}

function euLanguages(profile: ComplianceProfile): EuLabelLanguage[] {
  if (profile.euMemberStates.length === 0) return [...EU_LABEL_LANGUAGES];
  const languages = new Set<EuLabelLanguage>();
  for (const state of profile.euMemberStates)
    for (const language of EU_MEMBER_STATE_LANGUAGES[state] ?? []) languages.add(language);
  return EU_LABEL_LANGUAGES.filter((language) => languages.has(language));
}

function batchNumbers(profile: ComplianceProfile): string[] {
  return profile.productionOrders.map((order) => order.batchOrLotNumber.trim()).filter(Boolean);
}

/** The origin chosen for labels, or the country typed on the style when it matches a known name or code. */
export function originCode(project: TechPackProject, profile: ComplianceProfile): string {
  if (profile.countryOfOriginCode) return profile.countryOfOriginCode;
  const typed = project.style.countryOfOriginTarget
    .trim()
    .replace(/^made in\s+/i, '')
    .toLowerCase();
  if (!typed) return '';
  if (/^[a-z]{2}$/.test(typed) && COUNTRY_NAMES[typed.toUpperCase()]) return typed.toUpperCase();
  return Object.entries(COUNTRY_NAMES).find(([, name]) => name.toLowerCase() === typed)?.[0] ?? '';
}

function compositionLines(
  components: LabelComponent[],
  render: (fibre: ResolvedFibre) => { text: string | null; status: LabelLineStatus },
  options: { lang?: string; dir?: 'ltr' | 'rtl'; joiner?: string; arabicOrder?: boolean; usOtherFibers?: boolean } = {},
): { lines: LabelLine[]; unresolved: string[] } {
  const unresolved: string[] = [];
  const lines = components.map((component): LabelLine => {
    let fibres = resolvedFibres(component.material);
    let otherShare = 0;
    let otherCount = 0;
    if (options.usOtherFibers) {
      const kept: ResolvedFibre[] = [];
      for (const fibre of fibres) {
        if (fibre.percentage < 5 && !fibre.fibre?.usFunctionalBelow5) {
          otherShare += fibre.percentage;
          otherCount++;
        } else kept.push(fibre);
      }
      fibres = kept;
    }
    let status: LabelLineStatus = 'ok';
    const parts = fibres.map((fibre) => {
      const rendered = render(fibre);
      if (rendered.status !== 'ok')
        status = rendered.status === 'missing' ? 'missing' : status === 'missing' ? 'missing' : 'draft';
      if (rendered.text === null) {
        unresolved.push(fibre.raw);
        return options.arabicOrder
          ? `[${fibre.raw}] ${pct(fibre.percentage)}`
          : `${pct(fibre.percentage)} [${fibre.raw}]`;
      }
      return options.arabicOrder
        ? `${rendered.text} ${pct(fibre.percentage)}`
        : `${pct(fibre.percentage)} ${rendered.text}`;
    });
    if (otherShare > 0) parts.push(`${pct(otherShare)} other fiber${otherCount > 1 ? 's' : ''}`);
    return {
      label: components.length > 1 ? component.name : undefined,
      text: parts.join(options.joiner ?? ', '),
      lang: options.lang,
      dir: options.dir,
      status,
    };
  });
  return { lines, unresolved };
}

function title(value: string): string {
  return value ? value[0].toUpperCase() + value.slice(1) : value;
}

export function buildMarketLabelSheet(
  project: TechPackProject,
  market: TargetMarket,
  careSymbolPack?: WorkspaceCareSymbolPack | null,
): MarketLabelSheet {
  const profile = profileOf(project);
  const components = labelComponents(project);
  const missing: string[] = [];
  const notes: string[] = [];
  const sections: LabelSheetSection[] = [];
  const origin = originCode(project, profile);
  const batches = batchNumbers(profile);
  if (components.length === 0)
    missing.push(
      'Fibre composition: link the shell, lining or rib materials in the parts list and enter their fibre mix',
    );
  const productLine = `${project.style.styleCode}${batches.length ? `, batch ${batches.join(', ')}` : ''}`;

  if (market === 'EU' || market === 'UK') {
    const languages = market === 'UK' ? (['en'] as EuLabelLanguage[]) : euLanguages(profile);
    const allUnresolved = new Set<string>();
    const lines: LabelLine[] = [];
    for (const language of languages) {
      const { lines: languageLines, unresolved } = compositionLines(
        components,
        (fibre) => {
          const name = fibre.fibre ? euFibreName(fibre.fibre, language) : null;
          return { text: name, status: name ? 'ok' : 'missing' };
        },
        { lang: language },
      );
      for (const name of unresolved) allUnresolved.add(name);
      for (const line of languageLines)
        lines.push({ ...line, label: `${EU_LANGUAGE_NAMES[language]}${line.label ? `, ${line.label}` : ''}` });
    }
    sections.push({
      heading:
        market === 'UK'
          ? 'Fibre composition (English)'
          : `Fibre composition (${languages.length} language${languages.length === 1 ? '' : 's'})`,
      lines,
    });
    for (const name of allUnresolved)
      missing.push(`No legal fibre name found for "${name}": rename it to an Annex I name`);
    if (components.length > 1)
      notes.push('Part names (Shell, Lining) are in English; translate them where a country requires it.');
    if (market === 'EU' && profile.euMemberStates.length === 0)
      notes.push(
        'No EU countries chosen, so all 24 official languages are listed. Choose the countries sold in to shorten the label.',
      );
    if (market === 'EU')
      notes.push(
        'Each country may set its own language rule (Article 16(3) of 1007/2011): check national rules for countries with several languages.',
      );

    const manufacturerText = formatOperator(profile.manufacturer);
    const responsible = market === 'EU' ? profile.euResponsiblePerson : profile.ukResponsiblePerson;
    const insideMarket =
      market === 'EU'
        ? Boolean(profile.manufacturer?.countryCode && EU_MEMBER_STATE_LANGUAGES[profile.manufacturer.countryCode])
        : profile.manufacturer?.countryCode === 'GB';
    const identity: LabelLine[] = [
      { label: 'Product (type, batch)', text: productLine, status: batches.length ? 'ok' : 'draft' },
      {
        label: 'Manufacturer',
        text: manufacturerText ?? 'Name and postal address not entered',
        status: manufacturerText ? 'ok' : 'missing',
      },
    ];
    if (!manufacturerText) missing.push('Manufacturer name and postal address');
    else if (!hasElectronicAddress(profile.manufacturer))
      missing.push('Manufacturer email or website (electronic address)');
    if (!insideMarket) {
      const responsibleText = formatOperator(responsible);
      identity.push({
        label: market === 'EU' ? 'EU responsible person' : 'UK responsible person',
        text: responsibleText ?? 'Not entered',
        status: responsibleText ? 'ok' : 'missing',
      });
      if (!responsibleText)
        missing.push(
          market === 'EU'
            ? 'EU responsible person (needed when the maker is outside the EU, GPSR Article 16)'
            : 'UK importer or responsible person',
        );
    }
    if (!batches.length)
      notes.push(
        'No batch number yet: the style code alone identifies the type; a batch number makes recalls precise.',
      );
    sections.push({ heading: 'Product safety identity', lines: identity });
    if (origin)
      sections.push({
        heading: 'Origin (optional)',
        lines: [{ text: `Made in ${countryName(origin)}`, lang: 'en', status: 'ok' }],
      });
    sections.push(careSection(profile.careInstructions, false, careSymbolPack));
    if (market === 'UK')
      notes.push(
        'UK rules were not read at the source for this sheet; it follows the retained EU fibre names in English.',
      );
  }

  if (market === 'US') {
    const { lines, unresolved } = compositionLines(
      components,
      (fibre) => ({ text: fibre.fibre?.us ? title(fibre.fibre.us) : null, status: fibre.fibre?.us ? 'ok' : 'missing' }),
      { lang: 'en', joiner: ' ', usOtherFibers: true },
    );
    sections.push({ heading: 'Fiber content (English)', lines });
    for (const name of unresolved) missing.push(`No US generic name found for "${name}"`);
    const rn = profile.usRnNumber.trim();
    const company = profile.usCompanyName.trim();
    sections.push({
      heading: 'Identity and origin',
      lines: [
        {
          label: 'RN or company name',
          text: rn ? `RN ${rn.replace(/^RN\s*/i, '')}` : company || 'Not entered',
          status: rn || company ? 'ok' : 'missing',
        },
        {
          label: 'Country of origin',
          text: origin ? `Made in ${countryName(origin)}` : 'Not entered',
          status: origin ? 'ok' : 'missing',
        },
      ],
    });
    if (!rn && !company) missing.push('RN number or company name (16 CFR 303.16)');
    if (!origin) missing.push('Country of origin (16 CFR 303.16)');
    if (profile.childSafety?.isChildrensProduct) {
      const tracking = trackingLabelLines(profile);
      sections.push({
        heading: "Tracking label (children's product, CPSIA section 103)",
        lines: tracking.map((line) => ({
          label: line.label,
          text: line.text,
          lang: 'en',
          status: line.ok ? ('ok' as const) : ('missing' as const),
        })),
      });
      for (const line of tracking) if (!line.ok) missing.push(`Tracking label: ${line.label.toLowerCase()}`);
    }
    sections.push(careSection(profile.careInstructions, true, careSymbolPack));
    if (!profile.careInstructions) missing.push('Care instructions (16 CFR 423)');
    notes.push(
      'Fibres under 5% are shown as "other fiber(s)" unless they have a clear function, such as spandex (16 CFR 303.3).',
    );
  }

  if (market === 'CA') {
    // One English and one French line per part, each tagged with its language (the PDF and reading
    // copy then read the French in a French voice).
    const english = compositionLines(
      components,
      (fibre) => (fibre.fibre?.caEn ? { text: fibre.fibre.caEn, status: 'ok' } : { text: null, status: 'missing' }),
      { lang: 'en' },
    );
    const french = compositionLines(
      components,
      (fibre) => (fibre.fibre?.caFr ? { text: fibre.fibre.caFr, status: 'ok' } : { text: null, status: 'missing' }),
      { lang: 'fr' },
    );
    const lines = english.lines.flatMap((line, index) => [
      { ...line, label: line.label ? `English, ${line.label}` : 'English' },
      { ...french.lines[index], label: french.lines[index].label ? `French, ${french.lines[index].label}` : 'French' },
    ]);
    sections.push({ heading: 'Fibre content (English and French)', lines });
    for (const name of new Set([...english.unresolved, ...french.unresolved]))
      missing.push(`No Canadian generic name found for "${name}"`);
    const ca = profile.canadaCaNumber.trim();
    const dealer = formatOperator(profile.canadaDealer);
    sections.push({
      heading: 'Dealer identity',
      lines: [
        {
          label: ca ? 'CA number' : 'Dealer name and postal address',
          text: ca ? `CA ${ca.replace(/^CA\s*/i, '')}` : (dealer ?? 'Not entered'),
          status: ca || dealer ? 'ok' : 'missing',
        },
      ],
    });
    if (!ca && !dealer) missing.push('CA number or the dealer name and full postal address');
    if (origin)
      sections.push({
        heading: 'Origin (only needed with an import claim)',
        lines: [{ text: `Made in ${countryName(origin)}`, lang: 'en', status: 'ok' }],
      });
    sections.push(careSection(profile.careInstructions, false, careSymbolPack));
  }

  if (market === 'SA' || market === 'AE') {
    const { lines, unresolved } = compositionLines(
      components,
      (fibre) => {
        const name = fibre.fibre ? sasoArabicName(fibre.fibre) : null;
        return { text: name, status: name ? 'ok' : 'missing' };
      },
      { lang: 'ar', dir: 'rtl', joiner: '، ', arabicOrder: true },
    );
    sections.push({ heading: 'Fibre composition (Arabic)', lines });
    for (const name of unresolved) missing.push(`No Arabic fibre name in the SASO list for "${name}"`);
    const englishComposition = compositionLines(
      components,
      (fibre) => {
        const name = fibre.fibre ? euFibreName(fibre.fibre, 'en') : null;
        return { text: name, status: name ? 'ok' : 'missing' };
      },
      { lang: 'en' },
    );
    sections.push({ heading: 'Fibre composition (English, optional)', lines: englishComposition.lines });
    const arabicReviewed = Boolean(profile.arabicReviewedBy.trim());
    const originArabic = origin ? ARABIC_COUNTRY_NAMES_DRAFT[origin] : undefined;
    const originLines: LabelLine[] = [
      {
        label: 'Country of origin',
        text: origin ? `Made in ${countryName(origin)}` : 'Not entered',
        lang: 'en',
        status: origin ? 'ok' : 'missing',
      },
    ];
    if (origin) {
      originLines.push({
        label: 'بلد المنشأ',
        text: originArabic ? `صنع في ${originArabic}` : `Arabic name for ${countryName(origin)} not in the list`,
        lang: originArabic ? 'ar' : 'en',
        dir: originArabic ? 'rtl' : 'ltr',
        status: originArabic ? (arabicReviewed ? 'ok' : 'draft') : 'missing',
      });
    }
    if (!origin) missing.push('Country of origin');
    sections.push({ heading: 'Origin', lines: originLines });
    if (market === 'SA') {
      const supplier = formatOperator(profile.saudiSupplier);
      const cr = profile.saudiCommercialRegistration.trim();
      const importer = formatOperator(profile.saudiImporter);
      sections.push({
        heading: 'Supplier and importer',
        lines: [
          { label: 'Supplier (outer packaging)', text: supplier ?? 'Not entered', status: supplier ? 'ok' : 'missing' },
          { label: 'Commercial registration', text: cr || 'Not entered', status: cr ? 'ok' : 'missing' },
          { label: 'Importer (2026 draft)', text: importer ?? 'Not entered', status: importer ? 'ok' : 'draft' },
          {
            label: 'Batch (2026 draft)',
            text: batches.join(', ') || 'Not entered',
            status: batches.length ? 'ok' : 'draft',
          },
        ],
      });
      if (!supplier) missing.push('Saudi supplier name and address');
      if (!cr) missing.push('Saudi supplier commercial registration number');
      if (profile.treatmentDescription.trim()) {
        sections.push({
          heading: 'Treatment',
          lines: [{ text: profile.treatmentDescription.trim(), lang: 'en', status: 'ok' }],
        });
      }
      notes.push(
        'Arabic fibre names are the official ones from the SASO textile regulation (2nd edition, 2024), Annex 2. Batch and importer lines follow the 2026 draft, seen only in secondary sources.',
      );
    } else {
      const importer = formatOperator(profile.uaeImporter);
      sections.push({
        heading: 'Importer',
        lines: [{ label: 'Importer', text: importer ?? 'Not entered', status: importer ? 'ok' : 'missing' }],
      });
      if (!importer) missing.push('UAE importer name and address');
      notes.push('UAE rules were not read at the source; this sheet uses the Saudi (SASO) Arabic fibre names.');
    }
    sections.push(careSection(profile.careInstructions, true, careSymbolPack));
    if (!profile.careInstructions) missing.push('Care instructions (words or symbols)');
    notes.push(
      arabicReviewed
        ? `Arabic headings and country names checked by ${profile.arabicReviewedBy.trim()}${profile.arabicReviewedOn ? ` on ${profile.arabicReviewedOn}` : ''}.`
        : 'Care text is in English and the Arabic country name is a draft: have the Arabic checked before printing, or use care symbols.',
    );
  }

  const sizes = sizeLabelLines(project, profile);
  if (sizes.length > 0) {
    sections.splice(1, 0, {
      heading: 'Size designation (body measurements, cm)',
      lines: sizes.map((line) => ({ text: line.text, status: line.complete ? ('ok' as const) : ('missing' as const) })),
    });
    notes.push(
      `Size designations use the body measurements chosen in ${sharedStepName('sewing')} (Labels & care); the ISO 8559-2:2025 text was not read for this sheet.`,
    );
  }

  return { market, title: `${TARGET_MARKET_LABELS[market]} label`, sections, missing, notes };
}

export function buildLabelSheets(
  project: TechPackProject,
  careSymbolPack?: WorkspaceCareSymbolPack | null,
): MarketLabelSheet[] {
  return profileOf(project).targetMarkets.map((market) => buildMarketLabelSheet(project, market, careSymbolPack));
}

export function labelSheetFindings(project: TechPackProject): Array<{
  id: string;
  ruleId: string;
  severity: 'warning';
  category: 'compliance_gap';
  section: 'compliance';
  title: string;
  detail: string;
  remediationHint: string;
}> {
  return buildLabelSheets(project).flatMap((sheet) =>
    sheet.missing.map((item, index) => ({
      id: `lbl_${sheet.market}_${index}`,
      ruleId: 'LBL-001',
      severity: 'warning' as const,
      category: 'compliance_gap' as const,
      section: 'compliance' as const,
      title: `${sheet.title}: ${item}`,
      detail: `The ${TARGET_MARKET_LABELS[sheet.market]} label sheet cannot be completed without it.`,
      remediationHint: `Open ${sharedStepName('markets')}, then ${sharedStepName('sewing')} (Labels & care).`,
    })),
  );
}
