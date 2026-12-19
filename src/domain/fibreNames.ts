import { EU_ANIMAL_HAIR_NAMES, EU_ANNEX_I_NAMES, EU_FIRST_LISTED_NAMES, type EuLabelLanguage } from './euFibreNames';

/**
 * Legal fibre names per market (gap list item 2).
 *
 * Sources, all read 29 November 2026:
 * - EU: Regulation (EU) No 1007/2011, Annex I, consolidated 15 Feb 2018 (see euFibreNames.ts).
 * - Saudi Arabia: SASO technical regulation for textile products, 2nd edition (02-05-18-164, 12 Jan 2024),
 *   Annex 2, Arabic text. Names were read from the rendered PDF pages, because text extraction swaps
 *   letters inside ligatures. The list has 49 entries; it has no polyacrylate.
 * - United States: 16 CFR 303.7 (FTC generic names, or ISO 2076:2013 names) via the eCFR API.
 * - Canada: Textile Labelling and Advertising Regulations, C.R.C., c. 1551, s. 26, English and French
 *   versions. Plant fibres use "the name by which it is commonly known in Canada" (s. 26(1)(e)).
 */

/** Arabic names from SASO Annex 2, index 0 is entry 1. Entries 3 and 48 are descriptions, not names. */
export const SASO_ARABIC_NAMES: readonly (string | null)[] = [
  'الصوف',
  null, // entry 2: see SASO_ARABIC_ANIMAL_HAIR_NAMES
  null, // entry 3: description of other animal hair
  'الحرير',
  'القطن',
  'الكابوك',
  'الكتان',
  'القنب النقي',
  'الجوت',
  'أباكا (مانيلا القنب)',
  'ألفا',
  'جوز الهند',
  'مكنسة',
  'الرامي قنب سيام',
  'السيزال',
  'السونة',
  'القنب',
  'ماكويي',
  'خلات',
  'الجينات',
  'كوبرونيكل',
  'المودال',
  'البروتين',
  'ثلاثي الأسيتات',
  'فسكوزي',
  'أكريليك',
  'كلوروفايبر',
  'فليوروفايبر',
  'موداكريليك',
  'البولي أميد', // entry 30 reads "البولي أميد أو النايلون"; the first-listed name is used
  'أراميد',
  'بولي أميد', // entry 32 (polyimide) is spelled this way in the regulation
  'الليوسيل',
  'البولي أكتيل',
  'البوليستر',
  'بولي إيثيلين',
  'البولي بروبلين',
  'البولي كارباميد',
  'البولي يوريثين',
  'الفينيلال',
  'الفينيل الثلاثي',
  'إيلاستو ديان',
  'إلاستان',
  'ليف زجاج',
  'إلاستو متعدد الأستير',
  'إلاستو لفين',
  'الميلامين',
  null, // entry 48: name of the material, e.g. metal
  'البولي بروبيلين / البولي أميد (مكون مزدوج)',
];

/** SASO entry 2 split in the same order as the EU list (alpaca … otter). */
export const SASO_ARABIC_ANIMAL_HAIR_NAMES: readonly string[] = [
  'الألبكة',
  'اللاما',
  'الجمل',
  'الكشمير',
  'الموهير',
  'الأنجورا',
  'فيكونا',
  'الياق',
  'غواناكو',
  'كاشغورا',
  'سمور',
  'ثعالب',
];

export interface FibreDefinition {
  id: string;
  /** English working name shown in the studio. */
  label: string;
  /** EU Annex I entry number, 1–50. */
  euEntry: number;
  /** For entry 2, the position of the animal in the list. */
  euAnimalIndex?: number;
  /** Patterns matched against the fibre name typed on a material, most specific first. */
  patterns: RegExp[];
  /** FTC generic name, or an ISO 2076 name allowed by 16 CFR 303.7. */
  us: string | null;
  /** Fibres that keep their name below 5% because of a clear function (16 CFR 303.3). */
  usFunctionalBelow5?: boolean;
  caEn: string | null;
  caFr: string | null;
}

/** Ordered: more specific fibres come before the general ones they could be mistaken for. */
export const FIBRE_CATALOG: readonly FibreDefinition[] = [
  {
    id: 'cashmere',
    label: 'Cashmere',
    euEntry: 2,
    euAnimalIndex: 3,
    patterns: [/cashmere|kashmir/i],
    us: 'cashmere',
    caEn: 'cashmere',
    caFr: 'cachemire',
  },
  {
    id: 'mohair',
    label: 'Mohair',
    euEntry: 2,
    euAnimalIndex: 4,
    patterns: [/mohair/i],
    us: 'mohair',
    caEn: 'mohair',
    caFr: 'mohair',
  },
  {
    id: 'alpaca',
    label: 'Alpaca',
    euEntry: 2,
    euAnimalIndex: 0,
    patterns: [/alpaca/i],
    us: 'alpaca',
    caEn: 'alpaca',
    caFr: 'alpaga',
  },
  {
    id: 'llama',
    label: 'Llama',
    euEntry: 2,
    euAnimalIndex: 1,
    patterns: [/\bllama\b/i],
    us: 'llama',
    caEn: 'llama',
    caFr: 'lama',
  },
  {
    id: 'camel',
    label: 'Camel',
    euEntry: 2,
    euAnimalIndex: 2,
    patterns: [/\bcamel/i],
    us: 'camel hair',
    caEn: 'camel',
    caFr: 'chameau',
  },
  {
    id: 'angora',
    label: 'Angora (rabbit)',
    euEntry: 2,
    euAnimalIndex: 5,
    patterns: [/angora/i],
    us: 'angora rabbit hair',
    caEn: 'angora rabbit hair',
    caFr: 'poil de lapin angora',
  },
  {
    id: 'vicuna',
    label: 'Vicuna',
    euEntry: 2,
    euAnimalIndex: 6,
    patterns: [/vicu(n|ñ)a/i],
    us: 'vicuna',
    caEn: 'vicuna',
    caFr: 'vigogne',
  },
  {
    id: 'yak',
    label: 'Yak',
    euEntry: 2,
    euAnimalIndex: 7,
    patterns: [/\byak\b/i],
    us: 'yak hair',
    caEn: 'yak hair',
    caFr: 'poil de yak',
  },
  {
    id: 'wool',
    label: 'Wool',
    euEntry: 1,
    patterns: [/\bwool\b|merino|lambswool/i],
    us: 'wool',
    caEn: 'wool',
    caFr: 'laine',
  },
  { id: 'silk', label: 'Silk', euEntry: 4, patterns: [/\bsilk\b/i], us: 'silk', caEn: 'silk', caFr: 'soie' },
  {
    id: 'cotton',
    label: 'Cotton',
    euEntry: 5,
    patterns: [/cotton|\bpima\b|supima/i],
    us: 'cotton',
    caEn: 'cotton',
    caFr: 'coton',
  },
  {
    id: 'linen',
    label: 'Linen (flax)',
    euEntry: 7,
    patterns: [/\blinen\b|\bflax\b/i],
    us: 'linen',
    caEn: 'linen',
    caFr: 'lin',
  },
  { id: 'hemp', label: 'Hemp', euEntry: 8, patterns: [/\bhemp\b/i], us: 'hemp', caEn: 'hemp', caFr: 'chanvre' },
  { id: 'jute', label: 'Jute', euEntry: 9, patterns: [/\bjute\b/i], us: 'jute', caEn: 'jute', caFr: 'jute' },
  { id: 'ramie', label: 'Ramie', euEntry: 14, patterns: [/\bramie\b/i], us: 'ramie', caEn: 'ramie', caFr: 'ramie' },
  {
    id: 'lyocell',
    label: 'Lyocell',
    euEntry: 33,
    patterns: [/lyocell|tencel/i],
    us: 'lyocell',
    caEn: 'lyocell',
    caFr: 'lyocell',
  },
  { id: 'modal', label: 'Modal', euEntry: 22, patterns: [/\bmodal\b/i], us: 'modal', caEn: 'modal', caFr: 'modal' },
  {
    id: 'cupro',
    label: 'Cupro',
    euEntry: 21,
    patterns: [/cupro|cuprammonium/i],
    us: 'cupro',
    caEn: 'cupro',
    caFr: 'cupro',
  },
  {
    id: 'triacetate',
    label: 'Triacetate',
    euEntry: 24,
    patterns: [/triacetate/i],
    us: 'triacetate',
    caEn: 'triacetate',
    caFr: 'triacétate',
  },
  {
    id: 'acetate',
    label: 'Acetate',
    euEntry: 19,
    patterns: [/acetate/i],
    us: 'acetate',
    caEn: 'acetate',
    caFr: 'acétate',
  },
  {
    id: 'viscose',
    label: 'Viscose (rayon)',
    euEntry: 25,
    patterns: [/viscose|rayon|bamboo/i],
    us: 'rayon',
    caEn: 'viscose',
    caFr: 'viscose',
  },
  {
    id: 'modacrylic',
    label: 'Modacrylic',
    euEntry: 29,
    patterns: [/modacrylic/i],
    us: 'modacrylic',
    caEn: 'modacrylic',
    caFr: 'modacrylique',
  },
  {
    id: 'acrylic',
    label: 'Acrylic',
    euEntry: 26,
    patterns: [/acrylic/i],
    us: 'acrylic',
    caEn: 'acrylic',
    caFr: 'acrylique',
  },
  {
    id: 'aramid',
    label: 'Aramid',
    euEntry: 31,
    patterns: [/aramid|kevlar|nomex/i],
    us: 'aramid',
    caEn: 'aramid',
    caFr: 'aramid',
  },
  {
    id: 'polyamide',
    label: 'Polyamide (nylon)',
    euEntry: 30,
    patterns: [/polyamide|nylon|\bPA ?6/i],
    us: 'nylon',
    caEn: 'nylon',
    caFr: 'nylon',
  },
  {
    id: 'elastomultiester',
    label: 'Elastomultiester',
    euEntry: 45,
    patterns: [/elastomultiester|\bT400\b/i],
    us: 'elastomultiester',
    caEn: null,
    caFr: null,
  },
  {
    id: 'polylactide',
    label: 'Polylactide (PLA)',
    euEntry: 34,
    patterns: [/polylactide|\bPLA\b/i],
    us: 'PLA',
    caEn: 'PLA',
    caFr: 'PLA',
  },
  {
    id: 'polyester',
    label: 'Polyester',
    euEntry: 35,
    patterns: [/polyester|\bPET\b|\brPET\b/i],
    us: 'polyester',
    caEn: 'polyester',
    caFr: 'polyester',
  },
  {
    id: 'elastolefin',
    label: 'Elastolefin',
    euEntry: 46,
    patterns: [/elastolefin|lastol/i],
    us: 'lastol',
    caEn: 'lastol',
    caFr: 'lastol',
  },
  {
    id: 'polyethylene',
    label: 'Polyethylene',
    euEntry: 36,
    patterns: [/polyethylene|uhmwpe|dyneema/i],
    us: 'olefin',
    caEn: 'polyethylene',
    caFr: 'polyéthylène',
  },
  {
    id: 'polypropylene',
    label: 'Polypropylene',
    euEntry: 37,
    patterns: [/polypropylene|\bolefin\b/i],
    us: 'olefin',
    caEn: 'polypropylene',
    caFr: 'polypropylène',
  },
  {
    id: 'elastane',
    label: 'Elastane (spandex)',
    euEntry: 43,
    patterns: [/elastane|elasthan|spandex|lycra/i],
    us: 'spandex',
    usFunctionalBelow5: true,
    caEn: 'elastane',
    caFr: 'élasthanne',
  },
  {
    id: 'elastodiene',
    label: 'Elastodiene (rubber)',
    euEntry: 42,
    patterns: [/elastodiene|rubber|latex/i],
    us: 'rubber',
    usFunctionalBelow5: true,
    caEn: 'rubber',
    caFr: 'caoutchouc',
  },
  {
    id: 'polyurethane',
    label: 'Polyurethane',
    euEntry: 39,
    patterns: [/polyurethane/i],
    us: null,
    caEn: 'polyurethane',
    caFr: 'polyuréthane',
  },
  { id: 'glass', label: 'Glass fibre', euEntry: 44, patterns: [/glass/i], us: 'glass', caEn: 'glass', caFr: 'verre' },
  { id: 'melamine', label: 'Melamine', euEntry: 47, patterns: [/melamine/i], us: 'melamine', caEn: null, caFr: null },
  {
    id: 'metal',
    label: 'Metal fibre',
    euEntry: 48,
    patterns: [/metal|silver|copper/i],
    us: 'metallic',
    caEn: 'metallic',
    caFr: 'fibre métallique',
  },
];

export function resolveFibre(fiberName: string): FibreDefinition | undefined {
  const text = fiberName.trim();
  if (!text) return undefined;
  return FIBRE_CATALOG.find((fibre) => fibre.patterns.some((pattern) => pattern.test(text)));
}

export interface StudioFibreOption {
  id: string;
  label: string;
}

const PRIORITY_FIBRE_IDS = [
  'cotton',
  'polyester',
  'polyamide',
  'elastane',
  'wool',
  'viscose',
  'lyocell',
  'modal',
  'linen',
  'silk',
  'acrylic',
  'cashmere',
  'hemp',
  'polypropylene',
  'polyurethane',
];

const EXTRA_APPAREL_FIBRE_OPTIONS: readonly StudioFibreOption[] = [
  { id: 'down', label: 'Down' },
  { id: 'feather', label: 'Feather' },
  { id: 'genuine_leather', label: 'Genuine leather' },
  { id: 'faux_pu_leather', label: 'Faux / PU leather' },
  { id: 'neoprene', label: 'Neoprene' },
  { id: 'tpu', label: 'TPU' },
  { id: 'ptfe_membrane', label: 'PTFE membrane' },
  { id: 'polyester_fleece', label: 'Polyester fleece' },
  { id: 'mesh', label: 'Mesh' },
];

/**
 * Curated apparel fibre dropdown options: common garments first, followed by all 37 legal
 * EU/US/CA/SASO fibres and outerwear/specialty materials (used by FibreMixEditor + SelectWithCustom).
 */
export const STUDIO_FIBRE_OPTIONS: readonly StudioFibreOption[] = [
  ...PRIORITY_FIBRE_IDS.map((id) => FIBRE_CATALOG.find((f) => f.id === id))
    .filter((f): f is FibreDefinition => Boolean(f))
    .map((f) => ({ id: f.label, label: f.label })),
  ...EXTRA_APPAREL_FIBRE_OPTIONS.map((o) => ({ id: o.label, label: o.label })),
  ...FIBRE_CATALOG.filter((f) => !PRIORITY_FIBRE_IDS.includes(f.id)).map((f) => ({
    id: f.label,
    label: f.label,
  })),
];

/** The EU label name in one language, or null when Annex I gives a description instead of a name. */
export function euFibreName(fibre: FibreDefinition, language: EuLabelLanguage): string | null {
  if (fibre.euEntry === 2 && fibre.euAnimalIndex !== undefined)
    return EU_ANIMAL_HAIR_NAMES[language][fibre.euAnimalIndex] ?? null;
  if (fibre.euEntry === 3 || fibre.euEntry === 48) return null;
  if (fibre.euEntry === 7) return EU_FIRST_LISTED_NAMES[language].flax;
  if (fibre.euEntry === 30) return EU_FIRST_LISTED_NAMES[language].polyamide;
  return EU_ANNEX_I_NAMES[language][fibre.euEntry - 1] ?? null;
}

/** The official Saudi Arabic name, or null when SASO gives none (entries 3, 48 and 50). */
export function sasoArabicName(fibre: FibreDefinition): string | null {
  if (fibre.euEntry === 2 && fibre.euAnimalIndex !== undefined)
    return SASO_ARABIC_ANIMAL_HAIR_NAMES[fibre.euAnimalIndex] ?? null;
  return SASO_ARABIC_NAMES[fibre.euEntry - 1] ?? null;
}

/** Official languages of each EU member state that are EU languages (Article 16(3) of 1007/2011). */
export const EU_MEMBER_STATE_LANGUAGES: Record<string, readonly EuLabelLanguage[]> = {
  AT: ['de'],
  BE: ['nl', 'fr', 'de'],
  BG: ['bg'],
  HR: ['hr'],
  CY: ['el'],
  CZ: ['cs'],
  DK: ['da'],
  EE: ['et'],
  FI: ['fi', 'sv'],
  FR: ['fr'],
  DE: ['de'],
  GR: ['el'],
  HU: ['hu'],
  IE: ['en', 'ga'],
  IT: ['it'],
  LV: ['lv'],
  LT: ['lt'],
  LU: ['fr', 'de'],
  MT: ['mt', 'en'],
  NL: ['nl'],
  PL: ['pl'],
  PT: ['pt'],
  RO: ['ro'],
  SK: ['sk'],
  SI: ['sl'],
  ES: ['es'],
  SE: ['sv'],
};

export const EU_MEMBER_STATE_NAMES: Record<string, string> = {
  AT: 'Austria',
  BE: 'Belgium',
  BG: 'Bulgaria',
  HR: 'Croatia',
  CY: 'Cyprus',
  CZ: 'Czechia',
  DK: 'Denmark',
  EE: 'Estonia',
  FI: 'Finland',
  FR: 'France',
  DE: 'Germany',
  GR: 'Greece',
  HU: 'Hungary',
  IE: 'Ireland',
  IT: 'Italy',
  LV: 'Latvia',
  LT: 'Lithuania',
  LU: 'Luxembourg',
  MT: 'Malta',
  NL: 'Netherlands',
  PL: 'Poland',
  PT: 'Portugal',
  RO: 'Romania',
  SK: 'Slovakia',
  SI: 'Slovenia',
  ES: 'Spain',
  SE: 'Sweden',
};
