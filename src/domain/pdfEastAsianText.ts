import type { PdfEastAsianLocale } from './pdfPublishingSchemas';

export const japaneseKana = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
export const koreanHangul = /\p{Script=Hangul}/u;
const han = /\p{Script=Han}/u;
const phrasePattern =
  /[\p{Script=Han}\p{Script_Extensions=Hiragana}\p{Script_Extensions=Katakana}\p{Script=Hangul} ()（）]+/gu;

type EastAsianLanguage = Exclude<PdfEastAsianLocale, 'auto'>;
type LanguagePart = { text: string; language?: EastAsianLanguage };

export function pdfLanguageParts(text: string, locale: PdfEastAsianLocale): LanguagePart[] {
  if (!japaneseKana.test(text) && !koreanHangul.test(text) && !han.test(text)) return [{ text }];

  const parts: LanguagePart[] = [];
  let previousEnd = 0;
  for (const match of text.matchAll(phrasePattern)) {
    const phrase = match[0].trimStart().replace(/[ (]+$/u, '');
    const start = match.index + (match[0].length - match[0].trimStart().length);
    const hasKana = japaneseKana.test(phrase);
    const hasHangul = koreanHangul.test(phrase);
    let language: EastAsianLanguage | undefined;
    if (hasKana && !hasHangul) language = 'ja';
    if (hasHangul && !hasKana) language = 'ko';
    if (!hasKana && !hasHangul && locale !== 'auto' && han.test(phrase)) language = locale;
    if (!language) continue;

    if (start > previousEnd) parts.push({ text: text.slice(previousEnd, start) });
    parts.push({ text: phrase, language });
    previousEnd = start + phrase.length;
  }
  if (previousEnd < text.length) parts.push({ text: text.slice(previousEnd) });
  return parts;
}
