import type { PDFPageProxy } from 'pdfjs-dist';
import type { StructTreeContent, StructTreeNode } from 'pdfjs-dist/types/src/display/api';
import React, { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { collectPdfMarkedText } from '../../../domain/pdfMarkedText';

export interface PdfPageReadingContent {
  tree: StructTreeNode | null;
  markedText: Map<string, string>;
  text: string;
}

export async function readPdfPage(
  page: Pick<PDFPageProxy, 'getTextContent' | 'getStructTree'>,
): Promise<PdfPageReadingContent> {
  const [{ items }, tree] = await Promise.all([
    page.getTextContent({ includeMarkedContent: true }),
    page.getStructTree().catch(() => null),
  ]);
  const lines = items.flatMap((item) => ('str' in item ? [item.str + (item.hasEOL ? '\n' : ' ')] : []));
  return {
    tree,
    markedText: collectPdfMarkedText(items),
    text: lines
      .join('')
      .split('\n')
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .join('\n'),
  };
}

function hasPageText(node: StructTreeNode | StructTreeContent, markedText: Map<string, string>): boolean {
  return 'role' in node
    ? node.children.some((child) => hasPageText(child, markedText))
    : Boolean(markedText.get(node.id));
}

function tableRows(node: StructTreeNode | StructTreeContent): StructTreeNode[] {
  if (!('role' in node)) return [];
  if (node.role === 'TR') return [node];
  return ['Table', 'THead', 'TBody', 'TFoot'].includes(node.role) ? node.children.flatMap(tableRows) : [];
}

function isColumnHeaderRow(row: StructTreeNode) {
  return row.children.some((child) => 'role' in child && child.role === 'TH' && child.scope === 'Column');
}

function ReadingTable({
  name,
  page,
  headings,
  rows,
}: {
  name?: string;
  page: number;
  headings: ReactNode[];
  rows: ReactNode[];
}) {
  const viewport = useRef<HTMLElement>(null);
  const table = useRef<HTMLTableElement>(null);
  const hintId = useId();
  const [hasSideScroll, setHasSideScroll] = useState(false);

  useEffect(() => {
    const region = viewport.current;
    if (!region || !table.current) return;
    const measure = () => setHasSideScroll(region.scrollWidth > region.clientWidth);
    const observer = new ResizeObserver(measure);
    observer.observe(region);
    observer.observe(table.current);
    measure();
    return () => observer.disconnect();
  }, []);

  return (
    <div className="my-3 flex flex-col gap-2">
      {hasSideScroll && (
        <p id={hintId} className="text-label text-muted">
          Scroll sideways or use arrow keys to see every column.
        </p>
      )}
      <section
        ref={viewport}
        data-scroll-region
        aria-label={name || `Table on PDF page ${page}`}
        tabIndex={hasSideScroll ? 0 : undefined}
        aria-describedby={hasSideScroll ? hintId : undefined}
        className="overflow-x-auto rounded-card bg-raised outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
        onKeyDown={(event) => {
          if (!hasSideScroll || event.target !== event.currentTarget) return;
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
          event.preventDefault();
          const region = event.currentTarget;
          const distance = Math.max(40, Math.round(region.clientWidth / 4));
          region.scrollLeft += event.key === 'ArrowLeft' ? -distance : distance;
        }}
      >
        <table ref={table} aria-label={name} className="w-full border-collapse text-left text-label">
          {headings.length > 0 && <thead>{headings}</thead>}
          <tbody>{rows}</tbody>
        </table>
      </section>
    </div>
  );
}

function renderNode(
  node: StructTreeNode | StructTreeContent,
  markedText: Map<string, string>,
  page: number,
  tableHeaderLabels: Record<string, string>,
): ReactNode {
  if (!('role' in node)) {
    const text = markedText.get(node.id);
    return text ? `${text} ` : null;
  }
  const renderChildren = (nodes: (StructTreeNode | StructTreeContent)[]) => {
    const seenCounts = new Map<string, number>();
    return nodes.map((child) => {
      const baseKey = 'role' in child ? (child.structId ?? child.role) : `content:${child.id}`;
      const occurrence = seenCounts.get(baseKey) ?? 0;
      seenCounts.set(baseKey, occurrence + 1);
      const childKey = occurrence === 0 ? baseKey : `${baseKey}:${occurrence}`;
      return <React.Fragment key={childKey}>{renderNode(child, markedText, page, tableHeaderLabels)}</React.Fragment>;
    });
  };

  if (node.role === 'Table') {
    const rows = tableRows(node);
    const body = rows.filter((row) => !isColumnHeaderRow(row) && hasPageText(row, markedText));
    const headings = rows.filter(isColumnHeaderRow);
    if (body.length === 0 && !headings.some((row) => hasPageText(row, markedText))) return null;
    return (
      <ReadingTable name={node.summary} page={page} headings={renderChildren(headings)} rows={renderChildren(body)} />
    );
  }

  const children = renderChildren(node.children);
  const headerId = (id: string) => `pdf-reading-${page}-${id}`;
  const associatedHeaders = node.headers?.map(headerId).join(' ');

  switch (node.role) {
    case 'Span': {
      const language = (node as StructTreeNode & { lang?: string }).lang;
      return language && hasPageText(node, markedText) ? <span lang={language}>{children}</span> : children;
    }
    case 'H1':
      return hasPageText(node, markedText) ? (
        <h3 className="mt-4 mb-2 text-subhead font-bold text-text">{children}</h3>
      ) : null;
    case 'H2':
      return hasPageText(node, markedText) ? (
        <h4 className="mt-3 mb-1.5 text-body font-semibold text-text">{children}</h4>
      ) : null;
    case 'H3':
      return hasPageText(node, markedText) ? (
        <h5 className="mt-3 mb-1 text-label font-semibold text-text">{children}</h5>
      ) : null;
    case 'Caption':
    case 'P':
      return hasPageText(node, markedText) ? <p className="my-2 text-label text-text">{children}</p> : null;
    case 'TR':
      return <tr>{children}</tr>;
    case 'TH':
      return (
        <th
          id={node.structId ? headerId(node.structId) : undefined}
          headers={associatedHeaders}
          scope={node.scope === 'Row' ? 'row' : 'col'}
          rowSpan={node.rowSpan}
          colSpan={node.colSpan}
          dir="auto"
          className="border-b border-line bg-wash p-2.5 font-semibold text-text"
        >
          {hasPageText(node, markedText) ? children : (node.structId && tableHeaderLabels[node.structId]) || node.short}
        </th>
      );
    case 'TD':
      return (
        <td
          headers={associatedHeaders}
          rowSpan={node.rowSpan}
          colSpan={node.colSpan}
          dir="auto"
          className="border-b border-line p-2.5 text-text"
        >
          {children}
        </td>
      );
    case 'Figure': {
      const description = (node as StructTreeNode & { alt?: string }).alt;
      return description ? (
        <figure className="my-3 rounded-card bg-wash p-3">
          <figcaption className="text-label text-muted">{description}</figcaption>
        </figure>
      ) : (
        children
      );
    }
    default:
      return children;
  }
}

export function PdfPageReadingView({
  content,
  page,
  tableHeaderLabels = {},
}: {
  content: PdfPageReadingContent;
  page: number;
  tableHeaderLabels?: Record<string, string>;
}) {
  return (
    <div dir="auto" className="break-words text-text" data-testid="pdf-page-text">
      {content.tree?.children.length ? (
        renderNode(content.tree, content.markedText, page, tableHeaderLabels)
      ) : (
        <p className="whitespace-pre-line text-label">{content.text || 'This page has no selectable text.'}</p>
      )}
    </div>
  );
}
