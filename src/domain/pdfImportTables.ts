import type { OPS } from 'pdfjs-dist';
import type { PDFOperatorList, StructTreeContent, StructTreeNode, TextItem } from 'pdfjs-dist/types/src/display/api';
import { normalizePdfCjkGlyphs } from './pdfMarkedText';

type Region = { left: number; right: number; bottom: number; top: number };
type TextRun = { value: string; left: number; right: number; y: number; height: number };
type Edge = { at: number; from: number; to: number };
type Matrix = [number, number, number, number, number, number];
type Table = { rows: string[][]; area: Region };
export type PdfImportTable = { rows: string[][]; title?: string };

const tolerance = 1;

type HeaderLinks = {
  label: string[];
  columns: Map<string, number>;
  rowsByHeader: Map<string, string[]>;
};
export type PdfTableReadContext = Map<string, HeaderLinks>;

export function readTaggedPdfTables(
  tree: StructTreeNode | null,
  markedText: ReadonlyMap<string, string>,
  previousHeaders: PdfTableReadContext = new Map(),
) {
  const tables: PdfImportTable[] = [];
  let ambiguousRows = 0;
  let hasTaggedTables = false;
  let handledTaggedRows = false;
  const text = (node: StructTreeNode | StructTreeContent): string =>
    'role' in node ? node.children.map(text).filter(Boolean).join(' ') : (markedText.get(node.id) ?? '');
  const rowNodes = (node: StructTreeNode | StructTreeContent): StructTreeNode[] => {
    if (!('role' in node)) return [];
    if (node.role === 'TR') return [node];
    return ['Table', 'THead', 'TBody', 'TFoot'].includes(node.role) ? node.children.flatMap(rowNodes) : [];
  };
  const visit = (node: StructTreeNode | StructTreeContent) => {
    if (!('role' in node)) return;
    if (node.role !== 'Table') {
      node.children.forEach(visit);
      return;
    }
    hasTaggedTables = true;
    const cells = rowNodes(node).map((row) =>
      row.children.filter(
        (child): child is StructTreeNode => 'role' in child && (child.role === 'TH' || child.role === 'TD'),
      ),
    );
    const spansCells = (row: StructTreeNode[]) =>
      row.some((cell) => (cell.rowSpan ?? 1) > 1 || (cell.colSpan ?? 1) > 1);
    const headings = cells[0];
    const hasColumnHeadings =
      headings?.length &&
      !headings.some((cell) => cell.scope === 'Row') &&
      headings.some((cell) => cell.role === 'TH') &&
      !spansCells(headings);
    const columnLabels = hasColumnHeadings ? headings.map(text) : [];
    const headerIds = hasColumnHeadings ? headings.flatMap((cell) => cell.structId ?? []) : [];
    let links: HeaderLinks | undefined;
    let data = cells;
    if (hasColumnHeadings && columnLabels.filter(Boolean).length >= 2) {
      data = cells.slice(1);
      const namedColumns = new Set(headerIds);
      const hasExplicitLinks = data.some((row) => row.some((cell) => cell.headers?.some((id) => namedColumns.has(id))));
      if (namedColumns.size === headings.length && (hasExplicitLinks || data.length === 0)) {
        const columns = new Map(headerIds.map((id, index) => [id, index]));
        links = { label: columnLabels, columns, rowsByHeader: new Map() };
        for (const id of columns.keys()) previousHeaders.set(id, links);
      }
    } else {
      const candidates = new Set(
        cells.flat().flatMap((cell) => (cell.headers ?? []).flatMap((id) => previousHeaders.get(id) ?? [])),
      );
      if (candidates.size === 1) [links] = candidates;
    }

    if (links) {
      const rows = [links.label];
      for (const row of data) {
        if (spansCells(row)) {
          ambiguousRows++;
          continue;
        }
        const placed = new Map<number, string>();
        const matchingRows = new Set<string[]>();
        const ownHeaders = row.flatMap((cell) => (cell.scope === 'Row' && cell.structId ? [cell.structId] : []));
        for (const cell of row) {
          const columnIds = (cell.headers ?? []).filter((id) => links.columns.has(id));
          if (columnIds.length !== 1) continue;
          const index = links.columns.get(columnIds[0]);
          if (index === undefined || placed.has(index)) continue;
          placed.set(index, text(cell));
          for (const id of cell.headers ?? []) {
            const savedRow = links.rowsByHeader.get(id);
            if (savedRow) matchingRows.add(savedRow);
          }
        }
        if (
          matchingRows.size === 0 &&
          hasColumnHeadings &&
          placed.size !== row.length &&
          row.length === links.label.length
        ) {
          for (const [index, cell] of row.entries()) {
            placed.set(index, text(cell));
          }
        }
        if (!placed.size || placed.size !== row.length || matchingRows.size > 1) {
          ambiguousRows++;
          continue;
        }
        const [prior] = matchingRows;
        if (prior) {
          for (const [index, value] of placed) {
            if (value) prior[index] = [prior[index], value].filter(Boolean).join(' ');
          }
        } else {
          if (placed.size !== links.label.length && ownHeaders.length === 0) {
            ambiguousRows++;
            continue;
          }
          const values = links.label.map((_, index) => placed.get(index) ?? '');
          if (values.some(Boolean)) {
            rows.push(values);
            for (const id of ownHeaders) links.rowsByHeader.set(id, values);
          }
        }
        handledTaggedRows = true;
      }
      if (rows.length > 1) tables.push({ rows, title: node.summary?.trim() || undefined });
      return;
    }

    if (!hasColumnHeadings || columnLabels.filter(Boolean).length < 2) {
      ambiguousRows += Math.max(1, cells.length);
      return;
    }
    const rows = [columnLabels];
    for (const row of data) {
      if (row.length !== columnLabels.length || spansCells(row)) {
        ambiguousRows++;
        continue;
      }
      const values = row.map(text);
      if (values.some(Boolean)) rows.push(values);
    }
    if (rows.length > 1) tables.push({ rows, title: node.summary?.trim() || undefined });
  };
  if (tree) visit(tree);
  return { tables, hasTaggedTables, ambiguousRows, handledTaggedRows };
}

function multiply([a, b, c, d, e, f]: Matrix, [g, h, i, j, k, l]: Matrix): Matrix {
  return [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];
}

function continuousEdges(edges: Edge[]) {
  const merged: Edge[] = [];
  for (const edge of edges.sort((a, b) => a.at - b.at || a.from - b.from)) {
    const last = merged.at(-1);
    if (last && Math.abs(last.at - edge.at) <= tolerance && edge.from <= last.to + tolerance) {
      last.to = Math.max(last.to, edge.to);
    } else {
      merged.push({ ...edge });
    }
  }
  return merged;
}

function readRuling(operators: PDFOperatorList, ops: typeof OPS) {
  let matrix: Matrix = [1, 0, 0, 1, 0, 0];
  const stack: Matrix[] = [];
  const vertical: Edge[] = [];
  const horizontal: Edge[] = [];
  for (const [index, operator] of operators.fnArray.entries()) {
    const args = operators.argsArray[index];
    if (operator === ops.save || operator === ops.paintFormXObjectBegin) {
      stack.push(matrix);
      if (operator === ops.paintFormXObjectBegin && args?.[0]?.length === 6) matrix = multiply(matrix, args[0]);
    } else if (operator === ops.restore || operator === ops.paintFormXObjectEnd) {
      matrix = stack.pop() ?? matrix;
    } else if (operator === ops.transform && args?.length === 6) {
      matrix = multiply(matrix, args);
    } else if (operator === ops.constructPath && args?.[2]?.length === 4) {
      const [paint, , bounds] = args;
      if (paint !== ops.stroke && paint !== ops.closeStroke && paint !== ops.fill && paint !== ops.eoFill) continue;
      const [a, b, c, d, e, f] = matrix;
      if (Math.abs(b) > 0.001 || Math.abs(c) > 0.001) continue;
      const [x, y, X, Y] = bounds as [number, number, number, number];
      const [left, right] = [a * x + e, a * X + e].sort((p, q) => p - q);
      const [bottom, top] = [d * y + f, d * Y + f].sort((p, q) => p - q);
      if (right - left <= 1.2 && top - bottom >= 8) vertical.push({ at: (left + right) / 2, from: bottom, to: top });
      if (top - bottom <= 1.2 && right - left >= 8) horizontal.push({ at: (bottom + top) / 2, from: left, to: right });
    }
  }
  return { vertical: continuousEdges(vertical), horizontal: continuousEdges(horizontal) };
}

function visualRows(runs: TextRun[]): TextRun[][] {
  const rows: TextRun[][] = [];
  for (const run of [...runs].sort((a, b) => b.y - a.y || a.left - b.left)) {
    const last = rows.at(-1);
    if (last && Math.abs(last[0].y - run.y) <= Math.min(2.5, Math.max(1, run.height / 5))) last.push(run);
    else rows.push([run]);
  }
  return rows.map((row) => row.sort((a, b) => a.left - b.left));
}

function cellText(runs: TextRun[]) {
  return visualRows(runs)
    .map((line) => {
      let text = '';
      for (const [index, run] of line.entries()) {
        const previous = line[index - 1];
        if (previous && run.left - previous.right > Math.max(0.7, run.height * 0.08)) text += ' ';
        text += run.value;
      }
      return text;
    })
    .join(' ');
}

function readCells(runs: TextRun[], boundaries: Region[]) {
  const text: TextRun[][] = boundaries.map(() => []);
  for (const run of runs) {
    const fitting = boundaries.flatMap((area, index) =>
      run.left >= area.left - tolerance &&
      run.right <= area.right + tolerance &&
      run.y > area.bottom &&
      run.y <= area.top
        ? [index]
        : [],
    );
    if (fitting.length !== 1) return null;
    text[fitting[0]].push(run);
  }
  return text.map(cellText);
}

function contains(run: TextRun, region: Region) {
  return (
    run.left >= region.left - tolerance &&
    run.right <= region.right + tolerance &&
    run.y > region.bottom &&
    run.y <= region.top
  );
}

function hasColumnNames(cells: string[]) {
  return cells.filter((cell) => /\p{L}/u.test(cell)).length >= 2;
}

export function readPositionedPdfTables(
  items: TextItem[],
  operators: PDFOperatorList,
  ops: typeof OPS,
  isKnownHeader: (cells: string[]) => boolean,
): { tables: Table[]; ambiguousRows: number } {
  const runs = items.flatMap((item) => {
    const [size, tilt, , , x, y] = item.transform as Matrix;
    return item.str.trim() && size > 0 && Math.abs(tilt) < size * 0.02 && item.width > 0
      ? [
          {
            value: normalizePdfCjkGlyphs(item.str.trim()),
            left: x,
            right: x + item.width,
            y,
            height: item.height || size,
          },
        ]
      : [];
  });
  const ruling = readRuling(operators, ops);
  const tables: Table[] = [];
  const covered: Region[] = [];
  let ambiguousRows = 0;

  for (const top of [...ruling.horizontal].sort((a, b) => b.at - a.at)) {
    if (
      top.to - top.from < 45 ||
      covered.some(
        (region) =>
          Math.abs(region.left - top.from) <= tolerance &&
          Math.abs(region.right - top.to) <= tolerance &&
          top.at > region.bottom &&
          top.at <= region.top,
      )
    )
      continue;
    const vertical = ruling.vertical.filter(
      (edge) =>
        edge.at >= top.from - tolerance &&
        edge.at <= top.to + tolerance &&
        edge.to >= top.at - tolerance &&
        edge.from < top.at - 8,
    );
    if (
      vertical.length < 3 ||
      Math.abs(vertical[0].at - top.from) > tolerance ||
      Math.abs(vertical[vertical.length - 1].at - top.to) > tolerance
    )
      continue;
    const lowestBoundary = Math.max(...vertical.map((edge) => edge.from));
    const levels = [
      top.at,
      ...ruling.horizontal
        .filter(
          (edge) =>
            edge.at < top.at - tolerance &&
            edge.at >= lowestBoundary - tolerance &&
            Math.abs(edge.from - top.from) <= tolerance &&
            Math.abs(edge.to - top.to) <= tolerance,
        )
        .map((edge) => edge.at)
        .sort((a, b) => b - a),
    ];
    if (levels.length < 3) continue;
    const area = { left: top.from, right: top.to, bottom: levels[levels.length - 1], top: top.at };
    const rows: string[][] = [];
    const tableRuns = runs.filter(
      (run) => run.y > area.bottom && run.y <= area.top && run.right > area.left && run.left < area.right,
    );
    let held = 0;
    for (let row = 0; row < levels.length - 1; row++) {
      const top = levels[row],
        bottom = levels[row + 1];
      const rowRuns = tableRuns.filter((run) => run.y > bottom && run.y <= top);
      const cells = readCells(
        rowRuns,
        vertical.slice(0, -1).map((edge, index) => ({
          left: edge.at,
          right: vertical[index + 1].at,
          bottom,
          top,
        })),
      );
      if (!cells) held++;
      if (row === 0 && (!cells || !hasColumnNames(cells))) break;
      if (cells?.some(Boolean)) rows.push(cells);
    }
    if (rows.length < 2 && (held === 0 || !isKnownHeader(rows[0] ?? []))) continue;
    covered.push(area);
    ambiguousRows += held;
    if (rows.length > 1) tables.push({ rows, area });
  }

  // Unruled charts can only use a blank when a run fits one column's horizontal space.
  // The gaps beside a header can belong to either adjacent column.
  const unruled = visualRows(runs.filter((run) => !covered.some((area) => contains(run, area))));
  const separated = unruled.map((row) => {
    const groups: TextRun[][] = [];
    for (const run of row) {
      const lastGroup = groups.at(-1);
      if (lastGroup && run.left - lastGroup[lastGroup.length - 1].right < Math.max(7, run.height * 0.75))
        lastGroup.push(run);
      else groups.push([run]);
    }
    return groups.map((group) => ({
      left: group[0].left,
      right: group[group.length - 1].right,
      value: cellText(group),
    }));
  });
  for (let index = 0; index < unruled.length; index++) {
    const headings = separated[index];
    const header = headings.map((heading) => heading.value);
    if (headings.length < 2 || !isKnownHeader(header)) continue;
    const rows = [header];
    const headerY = unruled[index][0].y;
    const area = { left: -Infinity, right: Infinity, bottom: -Infinity, top: headerY };
    const boundaries = headings.map((_, column) => ({
      ...area,
      left: headings[column - 1]?.right ?? -Infinity,
      right: headings[column + 1]?.left ?? Infinity,
    }));
    let previousY = headerY;
    for (let next = index + 1; next < unruled.length; next++) {
      const line = unruled[next];
      const nextY = line[0].y;
      if (
        previousY - nextY > Math.max(46, line[0].height * 3.5) ||
        isKnownHeader(separated[next].map((cell) => cell.value))
      )
        break;
      if (separated[next].length < 2) break;
      const cells = readCells(line, boundaries);
      if (!cells || cells.filter(Boolean).length < 2) ambiguousRows++;
      else rows.push(cells);
      previousY = nextY;
      index = next;
    }
    if (rows.length > 1) tables.push({ rows, area });
  }
  return { tables: tables.sort((a, b) => b.area.top - a.area.top || a.area.left - b.area.left), ambiguousRows };
}
