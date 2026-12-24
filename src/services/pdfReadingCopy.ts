import { pdfLanguageParts } from '../domain/pdfEastAsianText';
import type { PdfDocumentLayoutModel, PdfSectionContentBlock, PdfTableBlockModel } from '../domain/pdfPublishingEngine';
import type { PdfEastAsianLocale } from '../domain/pdfPublishingSchemas';

const tableKeyboardScript = `document.addEventListener('keydown', event => {
  const region = event.target;
  if (!region.classList?.contains('table-scroll') || region.scrollWidth <= region.clientWidth) return;
  if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
  event.preventDefault();
  region.scrollLeft += event.key === 'ArrowRight' ? 100 : -100;
});`;
// The reader works offline. Its content policy permits only the fixed keyboard handler.
const tableKeyboardScriptHash = 'gMZtmzV2HmFxozchUiHRytkBEvwm1MMZ9EY1RU5q9e0=';

/**
 * Factory comment form (gap list item 9): the factory types comments and saves them as a small JSON
 * file to send back; the studio imports it. The script is fixed text, allowed by its hash, and reads
 * the pack identity from a JSON data block. A test checks the hash against this text.
 */
export const commentFormScript = `(() => {
  const data = JSON.parse(document.getElementById('comment-data').textContent);
  const comments = [];
  const field = id => document.getElementById(id);
  const status = text => { field('comment-status').textContent = text; };
  field('comment-add').addEventListener('click', () => {
    const text = field('comment-text').value.trim();
    if (!text) { status('Write a comment first.'); return; }
    const about = field('comment-about').value;
    comments.push({ about, text });
    const item = document.createElement('li');
    item.textContent = about + ': ' + text;
    field('comment-list').appendChild(item);
    field('comment-text').value = '';
    status(comments.length + (comments.length === 1 ? ' comment' : ' comments') + ' ready. Save the file before you close this page.');
  });
  field('comment-save').addEventListener('click', () => {
    const author = field('comment-author').value.trim();
    if (!author) { status('Enter your name first.'); return; }
    if (!comments.length) { status('Add at least one comment.'); return; }
    const file = { format: 'run-apparel-factory-comments-v1', styleCode: data.styleCode, revisionLabel: data.revisionLabel,
      readingCopyGeneratedAt: data.generatedAt, author, factory: field('comment-factory').value.trim(),
      savedAt: new Date().toISOString(), comments };
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' }));
    link.download = data.styleCode + '-factory-comments.json';
    document.body.appendChild(link);
    link.click();
    link.remove();
    status('Saved. Send the file to the pack owner.');
  });
})();`;
export const commentFormScriptHash = 'QCOz/aQKergcpUbomkHgLrWQhlhafUx37qrAxMSMV14=';

function escapeHtml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

type RenderText = (value: string) => string;

function renderTable(table: PdfTableBlockModel, id: string, renderText: RenderText) {
  const { columns, rows, tableTitle, tableSubtitle } = table;
  if (!columns.length) return '';
  const tableWidth = columns.reduce((total, column) => total + column.widthPt, 0);
  const columnSizes = columns
    .map((column) => `<col style="width:${((column.widthPt / tableWidth) * 100).toFixed(3)}%">`)
    .join('');
  const heading = columns.map((column) => `<th scope="col" dir="auto">${renderText(column.header)}</th>`).join('');
  const body = rows
    .map((row, rowIndex) => {
      const cells = columns
        .map((column) => {
          const value = row[column.key] ?? '—';
          const language = table.rowLanguages?.[rowIndex]?.[column.key];
          const content = language ? escapeHtml(value) : renderText(value);
          const style = `${column.isMonospace ? ' class="technical-value"' : ''}${language ? ` lang="${escapeHtml(language)}"` : ''}`;
          return column.isRowHeader && value.trim() && value !== '—'
            ? `<th scope="row"${style} dir="auto">${content}</th>`
            : `<td${style} dir="auto">${content}</td>`;
        })
        .join('');
      return `<tr>${cells}</tr>`;
    })
    .join('\n');
  return `
    <h3 id="${id}" dir="auto">${renderText(tableTitle)}</h3>
    ${tableSubtitle ? `<p id="${id}-note" class="detail" dir="auto">${renderText(tableSubtitle)}</p>` : ''}
    <div class="table-scroll" role="region" aria-labelledby="${id}" tabindex="0">
      <table class="${columns[0].isRowHeader ? 'row-identifiers' : ''}" style="--table-width:${columns.length * 8}rem"${tableSubtitle ? ` aria-describedby="${id}-note"` : ''}>
        <caption class="visually-hidden" dir="auto">${renderText(tableTitle)}</caption>
        <colgroup>${columnSizes}</colgroup>
        <thead><tr>${heading}</tr></thead>
        <tbody>${body}</tbody>
      </table>
    </div>`;
}

function renderBlock(
  block: PdfSectionContentBlock,
  id: string,
  drawingSectionAnchor: string | null,
  renderText: RenderText,
): string {
  switch (block.kind) {
    case 'table':
      return renderTable(block, id, renderText);
    case 'key_value_grid':
      return `
        ${block.title ? `<h3 dir="auto">${renderText(block.title)}</h3>` : ''}
        <dl class="values">${block.items
          .map(
            (item) => `
          <div><dt dir="auto">${renderText(item.label)}</dt><dd dir="auto">${renderText(item.value)}</dd></div>`,
          )
          .join('')}
        </dl>`;
    case 'warning_box':
      return `
        <h3 dir="auto">${renderText(block.title)}</h3>
        <ul class="notices">${block.items.map((item) => `<li dir="auto">${renderText(item)}</li>`).join('')}</ul>`;
    case 'drawing_panel': {
      const drawing = block.drawing;
      const title = `<h3 dir="auto">${renderText(drawing.title)} · ${renderText(drawing.viewType)} view</h3>`;
      if (block.notesInDrawingsSection && drawingSectionAnchor) {
        return `${title}<p><a href="#${drawingSectionAnchor}" tabindex="0">Read the drawing notes</a></p>`;
      }
      const labels = drawing.vectorPrimitives.flatMap((primitive) =>
        primitive.kind === 'text' && primitive.textValue?.trim() ? [primitive.textValue] : [],
      );
      return `
        ${title}
        <p dir="auto">${renderText(drawing.illustrativeDisclaimer)}</p>
        ${
          labels.length
            ? `<h4>Labels on the drawing</h4>
          <ul>${labels.map((label) => `<li dir="auto">${renderText(label)}</li>`).join('')}</ul>`
            : ''
        }
        ${drawing.unsupportedRasterOrFilterConstructs.length ? `<p>Drawing elements that may display differently: ${renderText(drawing.unsupportedRasterOrFilterConstructs.join(', '))}</p>` : ''}`;
    }
    case 'image_gallery':
      return `
        <h3 dir="auto">${renderText(block.title)}</h3>
        <ul>${block.items.map((item) => `<li dir="auto">${renderText(item.caption)}${item.subcaption ? ` — ${renderText(item.subcaption)}` : ''}</li>`).join('')}</ul>`;
    case 'care_symbol_strip':
      return `
        <h3 dir="auto">${renderText(block.title)}</h3>
        <p class="detail" dir="auto">${renderText(block.strip.sourceBadge)}</p>
        <ul>${block.strip.symbols.map((sym) => `<li dir="auto">${renderText(sym.accessibleLabel)}</li>`).join('')}</ul>
        <p dir="auto">${renderText(block.ftcText)}</p>
        ${block.iso3758SymbolNote ? `<p class="detail" dir="auto">ISO 3758 note: ${renderText(block.iso3758SymbolNote)}</p>` : ''}
        <p class="detail" dir="auto">${renderText(block.strip.legalNotice)}</p>`;
  }
}

function commentTopics(model: PdfDocumentLayoutModel): string[] {
  const topics = ['General', ...model.sections.map((section) => section.sectionTitle)];
  for (const section of model.sections) {
    if (section.sectionId !== 'measurements') continue;
    for (const block of section.blocks) {
      if (block.kind !== 'table') continue;
      for (const row of block.rows) {
        if (!row.code || row.code === '—') continue;
        const name = (row.name ?? '').split(' - ')[0].trim().slice(0, 60);
        topics.push(`${row.code}${name ? ` ${name}` : ''}`);
      }
    }
  }
  return [...new Set(topics)].map((topic) => topic.slice(0, 160));
}

function renderCommentForm(model: PdfDocumentLayoutModel, renderText: RenderText): string {
  const data = JSON.stringify({
    styleCode: model.styleCode,
    revisionLabel: model.revisionLabel,
    generatedAt: model.generatedAt,
  }).replaceAll('<', '\\u003c');
  return `
<section id="comments" aria-labelledby="comments-heading">
  <h2 id="comments-heading">Send comments back</h2>
  <p>Write your questions or corrections here, then save the comment file and send it to the pack owner. Nothing is sent from this page.</p>
  <script type="application/json" id="comment-data">${data}</script>
  <div class="comment-form">
    <p><label for="comment-author">Your name</label><br><input id="comment-author" maxlength="120" autocomplete="name"></p>
    <p><label for="comment-factory">Factory</label><br><input id="comment-factory" maxlength="140" autocomplete="organization"></p>
    <p><label for="comment-about">About</label><br><select id="comment-about">${commentTopics(model)
      .map((topic) => `<option>${renderText(topic)}</option>`)
      .join('')}</select></p>
    <p><label for="comment-text">Comment</label><br><textarea id="comment-text" rows="4" maxlength="2000"></textarea></p>
    <p><button type="button" id="comment-add">Add comment</button> <button type="button" id="comment-save">Save comment file</button></p>
    <p id="comment-status" role="status" aria-live="polite"></p>
    <ol id="comment-list" aria-label="Comments added"></ol>
  </div>
</section>`;
}

export function buildPdfReadingCopy(
  model: PdfDocumentLayoutModel,
  includeContents: boolean,
  locale: PdfEastAsianLocale = 'auto',
  rebuiltFromSubmission = false,
  includeCommentForm = true,
): string {
  const renderText = (value: string) =>
    pdfLanguageParts(value, locale)
      .map((part) =>
        part.language ? `<span lang="${part.language}">${escapeHtml(part.text)}</span>` : escapeHtml(part.text),
      )
      .join('');
  const title = `${model.styleCode} · ${model.styleName}`;
  const drawingsIndex = model.sections.findIndex((section) => section.sectionId === 'drawings');
  const drawingSectionAnchor = drawingsIndex < 0 ? null : `section-${drawingsIndex + 1}`;
  const sections = model.sections.map(
    (section, index) => `
    <section id="section-${index + 1}" aria-labelledby="heading-${index + 1}">
      <h2 id="heading-${index + 1}" dir="auto">${renderText(section.sectionTitle)}</h2>
      ${section.blocks
        .map((block, blockIndex) =>
          block.kind === 'key_value_grid' && block.showsPackIdentity
            ? ''
            : renderBlock(block, `table-${index + 1}-${blockIndex + 1}`, drawingSectionAnchor, renderText),
        )
        .join('\n')}
    </section>`,
  );
  const showScrollHint = model.sections.some((section) => section.blocks.some((block) => block.kind === 'table'));
  const hasDrawingNotes = model.sections.some((section) =>
    section.blocks.some((block) => block.kind === 'drawing_panel'),
  );
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${tableKeyboardScriptHash}'${includeCommentForm ? ` 'sha256-${commentFormScriptHash}'` : ''}; base-uri 'none'; form-action 'none'">
<title>${escapeHtml(title)} · Reading copy</title>
<style>
  :root { color-scheme: light; font-family: system-ui, sans-serif; line-height: 1.6; color: #141413; background: #FAF9F5; }
  * { box-sizing: border-box; }
  html { max-width: 100%; overflow-x: clip; }
  body { width: min(calc(100% - 2rem), 68rem); max-width: calc(100% - 2rem); margin: 0 auto; overflow-x: clip; }
  main, section { min-width: 0; max-width: 100%; }
  h1, h2, h3, h4, dt, th, caption { line-height: 1.3; }
  h1, h2, h3, h4, p, li, dt, dd, th, td, caption { overflow-wrap: anywhere; }
  header, section { padding: 1.25rem 0; border-bottom: 1px solid #A8A29E; }
  h1 { font-size: clamp(1.55rem, 4vw, 2.4rem); margin: 0 0 .75rem; }
  h2 { font-size: 1.35rem; margin: 0 0 1rem; }
  h3, h4 { font-size: 1.05rem; margin: 1rem 0 .5rem; }
  p, ul, ol { margin: .5rem 0 1rem; }
  a { color: #783017; }
  :focus-visible { outline: 3px solid #783017; outline-offset: 3px; }
  .skip { position: absolute; transform: translateY(-150%); background: #fff; padding: .5rem; z-index: 1; }
  .skip:focus { transform: none; }
  .status { border-left: .25rem solid #783017; padding: .25rem .75rem; background: #F4EBE3; }
  .meta { display: flex; flex-wrap: wrap; gap: .35rem 1.25rem; }
  .detail, footer { color: #44403C; }
  nav { margin: 1.25rem 0 .5rem; }
  nav ol { columns: 2 18rem; }
  nav li { break-inside: avoid; padding-block: .2rem; }
  .values { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr)); gap: .5rem; }
  .values div { border: 1px solid #C9C2B9; background: #fff; padding: .65rem; }
  dt { font-weight: 650; }
  dd { margin: .25rem 0 0; white-space: pre-wrap; }
  .notices { background: #F4EBE3; padding: .75rem .85rem .75rem 2.1rem; }
  .table-scroll { width: 100%; max-width: 100%; overflow-x: auto; overflow-y: visible; -webkit-overflow-scrolling: touch; margin: .5rem 0 1.5rem; }
  table { border-collapse: separate; border-spacing: 0; width: 100%; min-width: var(--table-width); table-layout: fixed; }
  .visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  th, td { border: solid #A8A29E; border-width: 0 1px 1px 0; text-align: start; vertical-align: top;
    padding: .5rem .55rem; background: #fff; white-space: pre-wrap; }
  tr > :first-child { border-inline-start-width: 1px; }
  thead th { border-top-width: 1px; }
  .row-identifiers tr > :first-child { position: sticky; inset-inline-start: 0; }
  .technical-value { font-family: ui-monospace, monospace; font-size: .8125rem; }
  thead th { background: #EAE7DF; }
  tbody th { background: #F3F1EC; }
  footer { padding: .75rem 0 2rem; }
  .comment-form input, .comment-form select, .comment-form textarea { width: 100%; max-width: 40rem; font: inherit; padding: .4rem; border: 1px solid #78716C; background: #fff; }
  .comment-form button { font: inherit; padding: .45rem .9rem; border: 1px solid #141413; background: #141413; color: #fff; cursor: pointer; }
  .comment-form button + button { background: #fff; color: #141413; }
</style>
</head>
<body>
<a class="skip" href="#specifications" tabindex="0">Skip to specifications</a>
<header>
  <p class="detail" dir="auto">${renderText(model.brandingHeaderTitle)} · Reading copy</p>
  <h1 dir="auto">${renderText(title)}</h1>
  <div class="status"><strong dir="auto">${renderText(model.effectiveWatermarkText ?? model.documentStatusLabel)}</strong>
  <p dir="auto">${renderText(model.statusJustification)}</p></div>
  <p class="meta"><span dir="auto">${renderText(model.revisionLabel)}${model.submissionSequence != null ? ` · Submission #${model.submissionSequence}` : ''}</span>
    <span>${model.sourceType === 'submitted_snapshot' ? 'Submitted' : 'Exported'} ${escapeHtml(model.generatedAt.replace('T', ' ').slice(0, 19))} UTC</span></p>
  ${model.sourceType === 'submitted_snapshot' ? '<p>This copy shows the pack as it was submitted. Open the studio to see the current review status.</p>' : ''}
  ${rebuiltFromSubmission ? '<p>This reading copy was rebuilt from the saved submission. It shows the submitted specifications and may omit older change notes.</p>' : ''}
  ${hasDrawingNotes ? '<p>Use this copy for written specifications and drawing notes. Use the factory PDF to view the artwork.</p>' : ''}
  ${showScrollHint ? '<p class="detail">On narrow screens, scroll wide tables sideways. Use Tab and the arrow keys to scroll with a keyboard.</p>' : ''}
  ${
    includeContents && sections.length
      ? `<nav aria-label="Pack sections"><ol>${model.sections
          .map(
            (section, index) =>
              `<li><a href="#section-${index + 1}" dir="auto" tabindex="0">${renderText(section.sectionTitle)}</a> <span class="detail">(${renderText(section.stepName)})</span></li>`,
          )
          .join('')}</ol></nav>`
      : ''
  }
</header>
<main id="specifications" tabindex="-1">${sections.join('\n')}${includeCommentForm ? renderCommentForm(model, renderText) : ''}</main>
<footer><p dir="auto">${renderText(model.confidentialityLabel)}</p></footer>
${showScrollHint ? `<script>${tableKeyboardScript}</script>` : ''}
${includeCommentForm ? `<script>${commentFormScript}</script>` : ''}
</body>
</html>`;
}
