import type { TextItem, TextMarkedContent } from 'pdfjs-dist/types/src/display/api';

export function normalizePdfCjkGlyphs(text: string) {
  return text.replace(/[\u2E80-\u2EFF\u2F00-\u2FD5\uF900-\uFAFF]/gu, (character) => character.normalize('NFKC'));
}

export function collectPdfMarkedText(items: Array<TextItem | TextMarkedContent>) {
  const markedText = new Map<string, string>();
  const marks: Array<string | undefined> = [];
  for (const item of items) {
    if ('str' in item) {
      const mark = marks.at(-1);
      if (mark) {
        markedText.set(mark, (markedText.get(mark) ?? '') + item.str + (item.hasEOL ? ' ' : ''));
      }
    } else if (item.type === 'endMarkedContent') {
      marks.pop();
    } else {
      // An unnumbered span can carry replacement text inside its enclosing cell.
      marks.push(item.id ?? ('tag' in item && item.tag === 'Artifact' ? undefined : marks.at(-1)));
    }
  }
  for (const [id, text] of markedText) markedText.set(id, normalizePdfCjkGlyphs(text.trim()));
  return markedText;
}
