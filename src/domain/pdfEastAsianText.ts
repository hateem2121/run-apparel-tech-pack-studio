import type { PdfEastAsianLocale } from './pdfPublishingSchemas';

export const japaneseKana = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
export const koreanHangul = /\p{Script=Hangul}/u;
const han = /\p{Script=Han}/u;
const phrasePattern =
  /[\p{Script=Han}\p{Script_Extensions=Hiragana}\p{Script_Extensions=Katakana}\p{Script=Hangul} ()（）]+/gu;

type EastAsianLanguage = Exclude<PdfEastAsianLocale, 'auto'>;
type LanguagePart = { text: string; language?: EastAsianLanguage };

function trimTrailingSpacesAndOpenParens(value: string): string {
  let end = value.length;
  while (end > 0) {
    const ch = value[end - 1];
    if (ch !== ' ' && ch !== '(') break;
    end -= 1;
  }
  return end === value.length ? value : value.slice(0, end);
}

export function pdfLanguageParts(text: string, locale: PdfEastAsianLocale): LanguagePart[] {
  if (!japaneseKana.test(text) && !koreanHangul.test(text) && !han.test(text)) return [{ text }];

  const parts: LanguagePart[] = [];
  let previousEnd = 0;
  for (const match of text.matchAll(phrasePattern)) {
    const trimmedStart = match[0].trimStart();
    const phrase = trimTrailingSpacesAndOpenParens(trimmedStart);
    const start = match.index + (match[0].length - trimmedStart.length);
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
