import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import fontkit from '@pdf-lib/fontkit';
import bidiFactory from 'bidi-js';
import { type PDFDocument, type PDFFont, type PDFPage, type PDFPageDrawTextOptions, toRadians } from 'pdf-lib';
import { japaneseKana, koreanHangul, pdfLanguageParts } from './pdfEastAsianText';
import type { PdfEastAsianLocale } from './pdfPublishingSchemas';
import { markPdfText, type PdfArtifactKind, type PdfStructureElement } from './pdfStructure';

type LanguageFont = 'NotoSans' | 'NotoSansArabic' | 'NotoSansSC' | 'NotoSansJP' | 'NotoSansKR';
type EastAsianFont = Extract<LanguageFont, 'NotoSansSC' | 'NotoSansJP' | 'NotoSansKR'>;
const fontsByBaseFont = new WeakMap<PDFFont, { extras: Map<LanguageFont, PDFFont>; locale: PdfEastAsianLocale }>();
const coverage = new WeakMap<PDFFont, Set<number>>();
const fontBytes = new Map<string, Promise<Buffer>>();
const hanOrWidePunctuation = /[\p{Script=Han}\u3000-\u303F\uFF01-\uFF60]/u;
const arabicScript = /\p{Script=Arabic}/u;
const arabicJoiningText = /[\p{L}\p{M}\u200C\u200D]/u;
const directionControl = /\p{Bidi_Control}/u;
const bidi = bidiFactory();
type FontRun = { font: PDFFont; text: string };

function sharedEastAsianFont(text: string, locale: PdfEastAsianLocale): EastAsianFont {
  if (locale === 'ja') return 'NotoSansJP';
  if (locale === 'ko') return 'NotoSansKR';
  if (locale === 'zh-Hans') return 'NotoSansSC';
  const hasKana = japaneseKana.test(text);
  const hasHangul = koreanHangul.test(text);
  if (hasKana && !hasHangul) return 'NotoSansJP';
  if (hasHangul && !hasKana) return 'NotoSansKR';
  return 'NotoSansSC';
}

function languageFont(character: string, eastAsianFont: EastAsianFont): LanguageFont {
  if (japaneseKana.test(character)) return 'NotoSansJP';
  if (koreanHangul.test(character)) return 'NotoSansKR';
  if (hanOrWidePunctuation.test(character)) return eastAsianFont;
  if (/\p{Script_Extensions=Arabic}/u.test(character)) return 'NotoSansArabic';
  return 'NotoSans';
}

function glyphs(font: PDFFont) {
  let values = coverage.get(font);
  if (!values) {
    values = new Set(font.getCharacterSet());
    coverage.set(font, values);
  }
  return values;
}

const bundledFontDirectory = new URL('./assets/pdf-fonts/', import.meta.url);
const fontDirectory = existsSync(bundledFontDirectory)
  ? bundledFontDirectory
  : new URL('../../assets/pdf-fonts/', import.meta.url);

function loadFont(name: string): Promise<Buffer> {
  let data = fontBytes.get(name);
  if (!data) {
    data = readFile(new URL(`${name}.ttf`, fontDirectory));
    fontBytes.set(name, data);
    data.catch(() => fontBytes.delete(name));
  }
  return data;
}

export async function embedPdfBodyFont(pdf: PDFDocument, name: string): Promise<PDFFont> {
  pdf.registerFontkit(fontkit);
  return pdf.embedFont(await loadFont(name), { subset: true });
}

export async function installPdfLanguageFonts(
  pdf: PDFDocument,
  baseFonts: PDFFont[],
  source: unknown,
  locale: PdfEastAsianLocale = 'auto',
) {
  // Check glyph coverage across EVERY base font (e.g. Archivo + Instrument Serif + IBM Plex Mono)
  // so glyphs missing from Instrument Serif (like ½, ¼, ¾, ²) still install NotoSans fallback.
  const baseGlyphSets = baseFonts.map(glyphs);
  const types = new Set<LanguageFont>();
  function collect(value: unknown) {
    if (typeof value === 'string') {
      const text = preparePdfText(value);
      const eastAsianFont = sharedEastAsianFont(text, locale);
      for (const character of text) {
        if (directionControl.test(character)) continue;
        const cp = character.codePointAt(0);
        if (cp === undefined) continue;
        if (!baseGlyphSets.every((set) => set.has(cp))) {
          types.add(languageFont(character, eastAsianFont));
        }
      }
    } else if (value && typeof value === 'object') {
      Object.values(value).forEach(collect);
    }
  }
  collect(source);
  if (!types.size) return;
  pdf.registerFontkit(fontkit);
  const extras = new Map(
    await Promise.all(
      [...types].map(async (name) => [name, await pdf.embedFont(await loadFont(name), { subset: true })] as const),
    ),
  );
  for (const font of baseFonts) {
    fontsByBaseFont.set(font, { extras, locale });
  }
}

export function preparePdfText(input: string | number | null | undefined): string {
  const cleaned = String(input ?? '')
    .normalize('NFC')
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
    .replace(/[\u2013\u2014\u2212]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2022|\u00B7/g, '·')
    .replace(/\u00B1/g, '+/-')
    .replace(/\u00D7/g, 'x')
    .replace(/\u2192|\u2794|\u279C/g, '->')
    .replace(/\u2190/g, '<-')
    .replace(/\u2194/g, '<->')
    .replace(/\u2264/g, '<=')
    .replace(/\u2265/g, '>=')
    .replace(/\u2260/g, '!=')
    .replace(/[\r\n\t]+/g, ' ');
  let out = '';
  for (let i = 0; i < cleaned.length; i++) {
    const code = cleaned.charCodeAt(i);
    if ((code >= 0x00 && code <= 0x1f) || (code >= 0x7f && code <= 0x9f)) continue;
    out += cleaned[i];
  }
  return out.trim();
}

function fontRuns(base: PDFFont, text: string, shared?: EastAsianFont): FontRun[] {
  const settings = fontsByBaseFont.get(base);
  const sharedFont = shared ?? sharedEastAsianFont(text, settings?.locale ?? 'auto');
  const fallbacks = Array.from(settings?.extras.values() ?? []);
  const runs: FontRun[] = [];
  for (const character of text) {
    const cp = character.codePointAt(0);
    if (cp === undefined) continue;
    const preferred = settings?.extras.get(languageFont(character, sharedFont));
    const font = glyphs(base).has(cp)
      ? base
      : preferred && glyphs(preferred).has(cp)
        ? preferred
        : fallbacks.find((candidate) => glyphs(candidate).has(cp));
    if (!font) {
      throw new Error(`The PDF font cannot print “${character}”. Check the text before exporting the pack.`);
    }
    const last = runs.at(-1);
    if (last?.font === font) last.text += character;
    else runs.push({ font, text: character });
  }
  return runs;
}

function positionedRuns(base: PDFFont, text: string, shared?: EastAsianFont): FontRun[] {
  if (!arabicScript.test(text)) return fontRuns(base, text.replace(/\p{Bidi_Control}/gu, ''), shared);
  const levels = bidi.getEmbeddingLevels(text);
  const positions: number[] = [];
  bidi.getReorderedIndices(text, levels).forEach((index, position) => {
    positions[index] = position;
  });
  const arabicFont = fontsByBaseFont.get(base)?.extras.get('NotoSansArabic');
  const runs: Array<FontRun & { level: number; joining: boolean; position: number }> = [];
  let index = 0;
  for (const character of text) {
    const offset = index;
    index += character.length;
    if (directionControl.test(character)) continue;
    const level = levels.levels[offset];
    const isRightToLeft = level % 2 === 1;
    const printed = isRightToLeft ? (bidi.getMirroredCharacter(character) ?? character) : character;
    const [run] = fontRuns(base, printed, shared);
    const joining = run.font === arabicFont && isRightToLeft && arabicJoiningText.test(character);
    const position = positions[offset];
    const previous = runs.at(-1);
    // Fontkit shapes Arabic letters in logical order, then reverses their glyph order.
    // Keep those letters together and position the other characters using their resolved order.
    const combine = joining || (!isRightToLeft && run.font !== arabicFont);
    if (combine && previous?.font === run.font && previous.level === level && previous.joining === joining) {
      previous.text += run.text;
      previous.position = Math.min(previous.position, position);
    } else {
      runs.push({ ...run, level, joining, position });
    }
  }
  return runs.sort((first, second) => first.position - second.position);
}

export function measurePdfText(font: PDFFont, text: string, size: number): number {
  const clean = preparePdfText(text);
  return positionedRuns(font, clean, sharedEastAsianFont(clean, fontsByBaseFont.get(font)?.locale ?? 'auto')).reduce(
    (width, run) => width + run.font.widthOfTextAtSize(run.text, size),
    0,
  );
}

export function drawPdfText(
  page: PDFPage,
  text: string,
  options: PDFPageDrawTextOptions & {
    font: PDFFont;
    role?: 'H1' | 'H2' | 'H3' | 'P' | 'Artifact';
    parentTag?: PdfStructureElement;
    actualText?: string;
    /** BCP 47 language of the whole text when it is not the document's (for example a French label line). */
    language?: string;
    artifact?: PdfArtifactKind;
  },
): void {
  const clean = preparePdfText(text);
  if (!clean) return;
  const locale = fontsByBaseFont.get(options.font)?.locale ?? 'auto';
  const sharedFont = sharedEastAsianFont(clean, locale);
  const positioned = arabicScript.test(clean) || directionControl.test(clean);
  const parts: Array<{ text: string; language?: string }> =
    options.role === 'Artifact'
      ? [{ text: clean, language: undefined }]
      : options.language
        ? [{ text: clean, language: options.language }]
        : positioned || options.actualText
          ? [{ text: clean, language: undefined }]
          : pdfLanguageParts(clean, locale);
  let x = options.x ?? 0;
  let y = options.y ?? 0;
  const angle = options.rotate ? toRadians(options.rotate) : 0;
  markPdfText(
    page,
    options.role,
    options.parentTag,
    parts.map((part) => {
      const runs = positionedRuns(options.font, part.text, sharedFont);
      const customFonts = runs.some((run) => run.font !== options.font);
      return {
        language: part.language,
        actualText: options.actualText ?? (positioned || customFonts ? part.text : undefined),
        write: () => {
          if (parts.length === 1 && !customFonts && !positioned) {
            page.drawText(part.text, options);
            return;
          }
          for (const run of runs) {
            page.drawText(run.text, { ...options, x, y, font: run.font });
            const width = run.font.widthOfTextAtSize(run.text, options.size ?? 24);
            x += Math.cos(angle) * width;
            y += Math.sin(angle) * width;
          }
        },
      };
    }),
    options.artifact,
  );
}
