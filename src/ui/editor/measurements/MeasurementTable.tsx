import { createColumnHelper, createPaginatedRowModel, rowPaginationFeature, tableFeatures, useTable } from '@tanstack/react-table';
import { Calculator, CheckSquare, Link2, MoreHorizontal, Plus, Shirt, SlidersHorizontal } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import { MeasurementCodeDialog } from '../../../components/MeasurementCodeDialog';
import { MeasurementRemovalDialog } from '../../../components/MeasurementRemovalDialog';
import { filterMeasurements } from '../../../domain/measurementList';
import { formatDimensionDisplay } from '../../../domain/measurementEngine';
import { planMeasurementRemoval, removeMeasurementFromDraft } from '../../../domain/measurementRemoval';
import type { PointOfMeasure, TechPackProject, VerificationMethod, WorkspaceRole } from '../../../domain/schemas';
import type { ValidationFinding } from '../../../domain/validationEngine';
import { Button } from '../../components/Button';
import { DeferredMenu } from '../../components/DeferredMenu';
import { SearchField } from '../../components/SearchField';
import { TERMS } from '../../copy/terms';
import {
  resolveMeasurementTableAction,
  VALIDATION_HIGHLIGHT_MS,
  type ConsumeFocusTarget,
  type MeasurementSettingsFocusField,
  type PendingFocusTarget,
} from '../focusTarget';
import { applyPomUpdate } from './applyPomUpdate';
import { BulkCheckSheet } from './BulkCheckSheet';
import {
  applyCellEdits,
  cellValue,
  columnKey,
  lockedReason,
  parseClipboardTable,
  planFillDown,
  planPaste,
  type CellEdit,
  type MeasurementColumn,
} from './gridClipboard';
import { MeasurementDiagramPanel } from './MeasurementDiagramPanel';
import { MeasurementSettingsSheet } from './MeasurementSettingsSheet';
import {
  addMeasurementRow,
  applyBulkMeasurementUpdate,
  applyMeasurementCodeChange,
  recalculateProjectMeasurements,
} from './measurementTableHelpers';

export type MeasurementTableProps = {
  project: TechPackProject;
  isReadOnly: boolean;
  actorId: string;
  actor?: { userId: string; displayName: string; role: WorkspaceRole };
  validationFindings?: ValidationFinding[];
  focusedPomId?: string | null;
  onFocusedPomHandled?: () => void;
  onChangeProjectDraft(next: TechPackProject): void;
  onOpenDrawings?: () => void;
  focusTarget?: PendingFocusTarget | null;
  onConsumeFocusTarget?: ConsumeFocusTarget;
};

const PAGE_SIZE = 50;
const features = tableFeatures({ rowPaginationFeature, paginatedRowModel: createPaginatedRowModel() });
const helper = createColumnHelper<typeof features, PointOfMeasure>();

/** Shown in the cell: the lower allowed difference without its minus, the column says it. */
function shown(pom: PointOfMeasure, column: MeasurementColumn): string {
  const value = cellValue(pom, column);
  if (value === null) return '';
  return formatDimensionDisplay(column === 'toleranceMinus' ? Math.abs(value) : value, pom.precisionDecimals);
}

/**
 * The Expert view's measurement numbers: an HTML table with the W3C grid keys
 * (arrows move, Enter or F2 edits, Escape cancels, Tab leaves), paste from a
 * spreadsheet, Cmd/Ctrl+D to copy the cell above, undo/redo, plus search, add,
 * row settings (type, rule, step, formula, how to measure, code, remove, pins),
 * bulk check, and recalculate sizes. Fifty rows a page.
 */
export function MeasurementTable({
  project,
  isReadOnly,
  actorId,
  actor,
  validationFindings = [],
  focusedPomId,
  onFocusedPomHandled,
  onChangeProjectDraft,
  onOpenDrawings,
  focusTarget,
  onConsumeFocusTarget,
}: MeasurementTableProps) {
  const editErrorId = useId();
  const [searchQuery, setSearchQuery] = useState('');
  const [settingsPomId, setSettingsPomId] = useState<string | null>(null);
  const [focusFormula, setFocusFormula] = useState(false);
  const [settingsFocusField, setSettingsFocusField] = useState<MeasurementSettingsFocusField | null>(null);
  const [highlightedCell, setHighlightedCell] = useState<{ pomId: string; columnIndex: number } | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkInitialIds, setBulkInitialIds] = useState<string[] | undefined>(undefined);
  const [codePomId, setCodePomId] = useState<string | null>(null);
  const [removePomId, setRemovePomId] = useState<string | null>(null);
  const [diagramOpen, setDiagramOpen] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(min-width: 1536px)').matches,
  );
  const [scrollShadows, setScrollShadows] = useState({ left: false, right: false });
  const scrollRegionRef = useRef<HTMLDivElement | null>(null);
  const lastConsumedNonceRef = useRef<number | null>(null);

  const resolvedActor = actor ?? { userId: actorId, displayName: 'User', role: 'customer' as WorkspaceRole };

  const sortedRows = useMemo(
    () => project.pointsOfMeasure.toSorted((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)),
    [project.pointsOfMeasure],
  );
  const rows = useMemo(
    () => (searchQuery.trim() ? filterMeasurements(sortedRows, searchQuery) : sortedRows),
    [sortedRows, searchQuery],
  );
  const sizes = useMemo(
    () => project.sizeSystem.sizes.filter(size => size.applicable !== false).toSorted((a, b) => a.sortOrder - b.sortOrder),
    [project.sizeSystem.sizes],
  );
  const base = sizes.find(size => size.isBaseSize);
  const columns = useMemo<MeasurementColumn[]>(
    () => ['toleranceMinus', 'tolerancePlus', 'base', ...sizes.filter(size => !size.isBaseSize).map(size => ({ size: size.code }))],
    [sizes],
  );
  const headings = useMemo(
    () => [
      { label: 'Tol −', ariaLabel: 'Smaller by (−)' },
      { label: 'Tol +', ariaLabel: 'Larger by (+)' },
      { label: `Base (${base?.code ?? '—'})`, ariaLabel: `${TERMS.startingSize.plain} (${base?.code ?? '—'})` },
      ...sizes.filter(size => !size.isBaseSize).map(size => ({ label: size.code, ariaLabel: size.code })),
    ],
    [sizes, base],
  );

  const tableColumns = useMemo(() => [helper.display({ id: 'measurement', header: 'Measurement' })], []);
  const table = useTable(
    { features, columns: tableColumns, data: rows, initialState: { pagination: { pageIndex: 0, pageSize: PAGE_SIZE } } },
    state => ({ pagination: state.pagination }),
  );
  const pageRows = table.getRowModel().rows.map(row => row.original);
  const pageStart = table.state.pagination.pageIndex * PAGE_SIZE;
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));

  const [active, setActive] = useState({ row: 0, column: 0 });
  const [editing, setEditing] = useState<{ text: string; error?: string } | null>(null);

  useEffect(() => {
    if (!focusedPomId) return;
    setSearchQuery('');
    const idx = sortedRows.findIndex(r => r.id === focusedPomId);
    if (idx >= 0) {
      const targetPage = Math.floor(idx / PAGE_SIZE);
      table.setPageIndex(targetPage);
      setActive({ row: idx % PAGE_SIZE, column: 2 });
    }
    onFocusedPomHandled?.();
  }, [focusedPomId, sortedRows, table, onFocusedPomHandled]);
  const [message, setMessage] = useState('');
  const lastLocalPomsRef = useRef(project.pointsOfMeasure);
  const cellRefs = useRef(new Map<string, HTMLTableCellElement>());
  const focusWanted = useRef(false);
  // One edit ends once: Enter, Tab, Escape or leaving the box, whichever comes first.
  const editOpen = useRef(false);

  // Clear stale paste/edit banners if measurements changed externally (e.g. Undo/Redo or Import).
  useEffect(() => {
    if (project.pointsOfMeasure !== lastLocalPomsRef.current) {
      lastLocalPomsRef.current = project.pointsOfMeasure;
      setMessage('');
    }
  }, [project.pointsOfMeasure]);

  const activeRow = Math.min(active.row, Math.max(0, pageRows.length - 1));
  const activePom = pageRows[activeRow] ?? null;
  const key = (row: number, column: number) => `${row}:${column}`;

  useEffect(() => {
    setSearchQuery('');
    setSettingsPomId(null);
    setSettingsFocusField(null);
    setHighlightedCell(null);
    setBulkOpen(false);
    setCodePomId(null);
    setRemovePomId(null);
  }, [project.id]);

  useEffect(() => {
    if (!highlightedCell) return;
    const timer = window.setTimeout(() => setHighlightedCell(null), VALIDATION_HIGHLIGHT_MS);
    return () => window.clearTimeout(timer);
  }, [highlightedCell]);

  const nonBaseSizeCodes = useMemo(
    () => sizes.filter(size => !size.isBaseSize).map(size => size.code),
    [sizes],
  );

  useEffect(() => {
    if (!focusTarget) return;
    if (focusTarget.section !== 'measurements' && focusTarget.section !== 'grading') return;
    if (lastConsumedNonceRef.current === focusTarget.nonce) return;

    if (!focusTarget.entityId) {
      lastConsumedNonceRef.current = focusTarget.nonce;
      onConsumeFocusTarget?.(focusTarget.nonce, true);
      return;
    }

    const sortedIdx = sortedRows.findIndex(r => r.id === focusTarget.entityId);
    if (sortedIdx < 0) {
      lastConsumedNonceRef.current = focusTarget.nonce;
      onConsumeFocusTarget?.(focusTarget.nonce, true);
      return;
    }

    const visibleIdx = rows.findIndex(r => r.id === focusTarget.entityId);
    if (visibleIdx < 0) {
      if (searchQuery.trim()) {
        setSearchQuery('');
        return;
      }
      lastConsumedNonceRef.current = focusTarget.nonce;
      onConsumeFocusTarget?.(focusTarget.nonce, true);
      return;
    }

    const targetPage = Math.floor(visibleIdx / PAGE_SIZE);
    if (table.state.pagination.pageIndex !== targetPage) {
      table.setPageIndex(targetPage);
      return;
    }

    const rowOnPage = visibleIdx % PAGE_SIZE;
    const targetPom = pageRows[rowOnPage];
    if (!targetPom || targetPom.id !== focusTarget.entityId) return;

    lastConsumedNonceRef.current = focusTarget.nonce;
    const action = resolveMeasurementTableAction(focusTarget, nonBaseSizeCodes);

    if (action.type === 'settings') {
      setActive({ row: rowOnPage, column: 0 });
      setHighlightedCell({ pomId: targetPom.id, columnIndex: 0 });
      setFocusFormula(action.focusField === 'gradingFormula');
      setSettingsFocusField(action.focusField);
      setSettingsPomId(targetPom.id);
      requestAnimationFrame(() => {
        cellRefs.current.get(key(rowOnPage, 0))?.scrollIntoView({ block: 'center', inline: 'center' });
      });
    } else {
      const clampedCol = Math.max(0, Math.min(columns.length, action.columnIndex));
      setSettingsPomId(null);
      setSettingsFocusField(null);
      setFocusFormula(false);
      editOpen.current = false;
      setEditing(null);
      focusWanted.current = true;
      setActive({ row: rowOnPage, column: clampedCol });
      setHighlightedCell({ pomId: targetPom.id, columnIndex: clampedCol });
      requestAnimationFrame(() => {
        const cell = cellRefs.current.get(key(rowOnPage, clampedCol));
        cell?.scrollIntoView({ block: 'center', inline: 'center' });
        cell?.focus({ preventScroll: true });
      });
    }

    onConsumeFocusTarget?.(focusTarget.nonce, false);
  }, [
    columns.length,
    focusTarget,
    nonBaseSizeCodes,
    onConsumeFocusTarget,
    pageRows,
    rows,
    searchQuery,
    sortedRows,
    table,
    table.state.pagination.pageIndex,
  ]);

  useEffect(() => {
    if (focusWanted.current && !editing) {
      const cell = cellRefs.current.get(key(activeRow, active.column));
      cell?.focus({ preventScroll: true });
      cell?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }, [activeRow, active.column, editing]);

  const updateScrollShadows = useCallback(() => {
    const el = scrollRegionRef.current;
    if (!el) return;
    const visibleWidth =
      el.scrollHeight <= el.clientHeight
        ? Math.max(el.clientWidth, Math.round(el.getBoundingClientRect().width))
        : el.clientWidth;
    const maxScroll = el.scrollWidth - visibleWidth;
    const nextLeft = el.scrollLeft > 2;
    const nextRight = maxScroll > 2 && Math.ceil(el.scrollLeft) < maxScroll - 2;
    setScrollShadows(prev =>
      prev.left === nextLeft && prev.right === nextRight ? prev : { left: nextLeft, right: nextRight },
    );
  }, []);

  useEffect(() => {
    const el = scrollRegionRef.current;
    if (!el) {
      setScrollShadows({ left: false, right: false });
      return;
    }
    updateScrollShadows();
    const frame = window.requestAnimationFrame(updateScrollShadows);
    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver === 'function') {
      observer = new ResizeObserver(updateScrollShadows);
      observer.observe(el);
      const tableEl = el.querySelector('table');
      if (tableEl) observer.observe(tableEl);
    }
    window.addEventListener('resize', updateScrollShadows);
    return () => {
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener('resize', updateScrollShadows);
    };
  }, [updateScrollShadows, columns.length, pageRows.length, diagramOpen]);

  const change = (next: TechPackProject, note: string) => {
    if (next === project) return;
    lastLocalPomsRef.current = next.pointsOfMeasure;
    onChangeProjectDraft(next);
    setMessage(note);
  };

  const commit = (edits: CellEdit[], note: string) =>
    change(applyCellEdits(project, edits, actorId, new Date().toISOString()), note);

  // Column 0 is the measurement's name; number columns start at 1.
  const columnAt = (index: number) => (index === 0 ? null : columns[index - 1]);

  const startEditing = (text?: string) => {
    const column = columnAt(active.column);
    const pom = pageRows[activeRow];
    if (isReadOnly || !column || !pom) return;
    const locked = lockedReason(pom, column);
    if (locked) {
      setMessage(locked);
      return;
    }
    editOpen.current = true;
    setEditing({ text: text ?? shown(pom, column) });
  };

  const finishEditing = (move: 0 | 1) => {
    const column = columnAt(active.column);
    const pom = pageRows[activeRow];
    if (!editing || !editOpen.current || !column || !pom) return;
    const plan = planPaste({ row: 0, column: 0 }, [[editing.text]], [pom], [column]);
    if (plan.rejected.length > 0) {
      setEditing({ ...editing, error: plan.rejected[0].reason });
      return;
    }
    editOpen.current = false;
    setEditing(null);
    focusWanted.current = true;
    commit(plan.edits, `${pom.name}, ${headings[active.column - 1].ariaLabel}: saved in the draft.`);
    if (move) setActive({ row: Math.min(activeRow + 1, pageRows.length - 1), column: active.column });
  };

  const onGridKeyDown = (event: KeyboardEvent) => {
    if (editing) return;
    const mod = event.metaKey || event.ctrlKey;
    if (mod && event.key.toLowerCase() === 'd') {
      event.preventDefault();
      if (activeRow > 0 && columnAt(active.column)) {
        const edits = planFillDown({ row: activeRow - 1, column: active.column - 1 }, activeRow, pageRows, columns);
        commit(edits, edits.length ? 'Copied from the cell above.' : 'That cell is worked out from a rule.');
      }
      return;
    }
    const last = columns.length;
    const moves: Record<string, [number, number]> = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
    };
    if (moves[event.key]) {
      event.preventDefault();
      const [dr, dc] = moves[event.key];
      focusWanted.current = true;
      setActive({
        row: Math.max(0, Math.min(pageRows.length - 1, activeRow + dr)),
        column: Math.max(0, Math.min(last, active.column + dc)),
      });
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      focusWanted.current = true;
      setActive({ row: activeRow, column: event.key === 'Home' ? 0 : last });
    } else if (event.key === 'Enter' || event.key === 'F2') {
      event.preventDefault();
      startEditing();
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      const column = columnAt(active.column);
      if (column && !isReadOnly && pageRows[activeRow] && !lockedReason(pageRows[activeRow], column)) {
        event.preventDefault();
        commit([{ pomId: pageRows[activeRow].id, column, value: null }], 'Cleared.');
      }
    } else if (!mod && !event.altKey && /^[\d.,\-−]$/.test(event.key)) {
      event.preventDefault();
      startEditing(event.key);
    }
  };

  const onPaste = (event: ClipboardEvent) => {
    if (editing || isReadOnly) return;
    const cells = parseClipboardTable(event.clipboardData.getData('text/plain'));
    if (cells.length === 0) return;
    event.preventDefault();
    const startColumn = Math.max(0, active.column - 1);
    const plan = planPaste({ row: activeRow, column: startColumn }, cells, pageRows, columns);
    const written = plan.edits.length;
    const refused = plan.rejected.length;
    commit(
      plan.edits,
      `Pasted ${written} cell${written === 1 ? '' : 's'}.${refused ? ` ${refused} not pasted: ${plan.rejected[0].reason}` : ''}`,
    );
    if (written === 0) setMessage(`Nothing pasted. ${plan.rejected[0]?.reason ?? ''}`);
  };

  const handleAddRow = () => {
    if (isReadOnly) return;
    const { project: next, created } = addMeasurementRow(project, actorId, new Date().toISOString());
    setSearchQuery('');
    const nextIndex = next.pointsOfMeasure.length - 1;
    const nextPage = Math.floor(nextIndex / PAGE_SIZE);
    table.setPageIndex(nextPage);
    setActive({ row: nextIndex % PAGE_SIZE, column: 0 });
    change(next, `Added ${created.pomCode}.`);
  };

  const handleUpdatePom = (pomId: string, updater: (pom: PointOfMeasure) => PointOfMeasure) => {
    if (isReadOnly) return;
    const next = applyPomUpdate(project, pomId, updater, actorId, new Date().toISOString());
    if (next !== project) onChangeProjectDraft(next);
  };

  const handleRecalculateAll = () => {
    if (isReadOnly) return;
    change(recalculateProjectMeasurements(project, actorId, new Date().toISOString()), 'Recalculated sizes from rules.');
  };

  const handleBulkRecordCheck = (pomIds: string[], method: VerificationMethod, basis: string): string | null => {
    try {
      const res = applyBulkMeasurementUpdate(
        project,
        pomIds,
        resolvedActor,
        { applyVerification: { method, basis } },
        new Date().toISOString(),
      );
      change(
        res.project,
        res.skippedNullCount > 0
          ? `Checked ${res.updatedCount} rows (${res.skippedNullCount} blank rows skipped).`
          : `Checked ${res.updatedCount} rows.`,
      );
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : 'Check could not be recorded.';
    }
  };

  const handleBulkFinishedGarment = (pomIds: string[]) => {
    const res = applyBulkMeasurementUpdate(
      project,
      pomIds,
      resolvedActor,
      { dimensionType: 'finished_garment' },
      new Date().toISOString(),
    );
    change(res.project, `Set ${res.updatedCount} rows to finished garment.`);
  };

  const handleBulkResetChecks = (pomIds: string[]) => {
    const res = applyBulkMeasurementUpdate(
      project,
      pomIds,
      resolvedActor,
      { resetToUnverified: true },
      new Date().toISOString(),
    );
    change(res.project, `Reset check status on ${res.updatedCount} rows.`);
  };

  const settingsPom = settingsPomId ? project.pointsOfMeasure.find(p => p.id === settingsPomId) ?? null : null;
  const codeSource = !isReadOnly && codePomId ? project.pointsOfMeasure.find(p => p.id === codePomId) ?? null : null;
  const removalPlan = !isReadOnly && removePomId ? planMeasurementRemoval(project, removePomId) : null;
  const settingsGradingIssue = settingsPom
    ? validationFindings.find(
        f => f.entityId === settingsPom.id && ['VAL-GRD-002', 'VAL-GRD-004', 'VAL-GRD-005'].includes(f.ruleId),
      )?.detail
    : undefined;
  const hasOutOfSyncGrading = validationFindings.some(f => f.ruleId === 'VAL-GRD-006');

  const openRowSettings = () => {
    if (!activePom) return;
    setFocusFormula(false);
    setSettingsPomId(activePom.id);
  };

  const openBulkCheck = () => {
    setBulkInitialIds([]);
    setBulkOpen(true);
  };

  const mobileMenuItems = [
    {
      id: 'row-settings',
      textValue: activePom ? `Row settings (${activePom.pomCode})` : 'Row settings',
      content: activePom ? `Row settings (${activePom.pomCode})` : 'Row settings',
    },
    ...(!isReadOnly
      ? [
          { id: 'bulk-check', textValue: 'Bulk check', content: 'Bulk check' },
          { id: 'recalculate', textValue: 'Recalculate sizes', content: 'Recalculate sizes' },
        ]
      : []),
    {
      id: 'toggle-diagram',
      textValue: diagramOpen ? 'Hide diagram' : 'Show diagram',
      content: diagramOpen ? 'Hide diagram' : 'Show diagram',
    },
  ];
  const mobileDisabledKeys = [
    ...(!activePom ? ['row-settings'] : []),
    ...(!isReadOnly && rows.length === 0 ? ['bulk-check'] : []),
  ];

  const handleMobileAction = (actionKey: string) => {
    if (actionKey === 'row-settings') openRowSettings();
    else if (actionKey === 'bulk-check') openBulkCheck();
    else if (actionKey === 'recalculate') handleRecalculateAll();
    else if (actionKey === 'toggle-diagram') setDiagramOpen(open => !open);
  };

  const tableContainer = (
    <div className="relative min-w-0 rounded-card">
      <div
        ref={scrollRegionRef}
        onScroll={updateScrollShadows}
        className="max-w-full overflow-x-auto rounded-card bg-surface scroll-ps-[var(--sticky-table-col)]"
        data-scroll-region
      >
        <table
          role="grid"
          aria-label="Measurements"
          aria-rowcount={rows.length + 1}
          aria-colcount={columns.length + 1}
          className="w-max min-w-full border-collapse text-left"
          onKeyDown={onGridKeyDown}
          onPaste={onPaste}
        >
          <thead>
            <tr role="row" aria-rowindex={1}>
              <th
                scope="col"
                className={`sticky left-0 z-10 min-w-44 border-r border-line bg-wash px-4 py-3 text-[15px] font-semibold ${
                  scrollShadows.left ? 'shadow-[4px_0_8px_-4px_var(--color-line-control)]' : ''
                }`}
              >
                <table.FlexRender header={table.getHeaderGroups()[0].headers[0]} />
              </th>
              {headings.map((heading, index) => (
                <th
                  key={`${index}:${heading.label}`}
                  scope="col"
                  aria-label={heading.ariaLabel !== heading.label ? heading.ariaLabel : undefined}
                  title={heading.ariaLabel !== heading.label ? heading.ariaLabel : undefined}
                  className={`whitespace-nowrap bg-wash px-2.5 py-3 text-right text-[15px] font-semibold ${
                    index === 2 ? 'min-w-[84px]' : 'min-w-[68px]'
                  }`}
                >
                  {heading.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {pageRows.map((pom, rowIndex) => (
              <tr key={pom.id} role="row" aria-rowindex={pageStart + rowIndex + 2} className="border-t border-line">
                {[null, ...columns].map((column, columnIndex) => {
                  const isActive = rowIndex === activeRow && columnIndex === active.column;
                  const isEditing = isActive && editing !== null;
                  const locked = column ? lockedReason(pom, column) : null;
                  const common = {
                    ref: (el: HTMLTableCellElement | null) => {
                      if (el) cellRefs.current.set(key(rowIndex, columnIndex), el);
                      else cellRefs.current.delete(key(rowIndex, columnIndex));
                    },
                    tabIndex: isActive ? 0 : -1,
                    'aria-colindex': columnIndex + 1,
                    'aria-selected': isActive,
                    onClick: () => {
                      if (rowIndex !== activeRow || columnIndex !== active.column) {
                        editOpen.current = false;
                        setEditing(null);
                      }
                      focusWanted.current = true;
                      setActive({ row: rowIndex, column: columnIndex });
                    },
                    onDoubleClick: () => {
                      if (columnIndex > 0) startEditing();
                    },
                  };
                  if (column === null) {
                    return (
                      <th
                        key="name"
                        scope="row"
                        role="rowheader"
                        {...common}
                        className={`sticky left-0 z-10 min-w-44 max-w-72 border-r border-line bg-surface px-4 py-2 font-normal outline-hidden focus:outline-3 focus:outline-solid focus:-outline-offset-3 focus:outline-focus ${
                          scrollShadows.left ? 'shadow-[4px_0_8px_-4px_var(--color-line-control)]' : ''
                        }`}
                      >
                        <span className="flex items-center gap-2">
                          <span className="font-mono text-[13px] text-muted">{pom.pomCode}</span>
                          {pom.linkedDrawingAnnotationIds.length > 0 && (
                            <span className="inline-flex items-center gap-1 font-mono text-[13px] text-accent">
                              <Link2 className="size-3.5" aria-hidden />
                              Pin ({pom.linkedDrawingAnnotationIds.length})
                            </span>
                          )}
                        </span>
                        <span className="block [overflow-wrap:anywhere]" dir="auto">
                          {pom.name}
                        </span>
                      </th>
                    );
                  }
                  return (
                    <td
                      key={columnKey(column)}
                      role="gridcell"
                      {...common}
                      aria-readonly={isReadOnly || locked !== null || undefined}
                      data-cell={`${pom.pomCode}:${columnKey(column)}`}
                      className={`h-14 whitespace-nowrap px-2 text-right font-mono tabular-nums outline-hidden focus:outline-3 focus:outline-solid focus:-outline-offset-3 focus:outline-focus ${
                        locked ? 'text-muted' : ''
                      } ${columnIndex === 3 ? 'min-w-[84px]' : 'min-w-[68px]'}`}
                      title={locked ?? undefined}
                    >
                      {isEditing ? (
                        <div className="flex flex-col items-end gap-1">
                          <input
                            data-own-undo
                            autoFocus
                            inputMode="decimal"
                            aria-label={`${pom.name}, ${headings[columnIndex - 1].ariaLabel}`}
                            aria-invalid={editing.error ? true : undefined}
                            aria-describedby={editing.error ? editErrorId : undefined}
                            value={editing.text}
                            onChange={event => setEditing({ text: event.target.value })}
                            onKeyDown={event => {
                              if (event.key === 'Enter') {
                                event.preventDefault();
                                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                                finishEditing(1);
                              } else if (event.key === 'Escape') {
                                event.preventDefault();
                                editOpen.current = false;
                                setEditing(null);
                                focusWanted.current = true;
                              } else if (event.key === 'Tab') {
                                finishEditing(0);
                              }
                            }}
                            onBlur={() => finishEditing(0)}
                            className="h-11 w-full min-w-[56px] rounded-button border border-line-control bg-raised px-2 text-right font-mono text-body outline-hidden focus:outline-3 focus:outline-solid focus:outline-focus"
                          />
                          {editing.error && (
                            <span
                              id={editErrorId}
                              role="alert"
                              className="max-w-56 whitespace-normal text-left font-display text-[13px] text-danger"
                            >
                              {editing.error}
                            </span>
                          )}
                        </div>
                      ) : (
                        shown(pom, column)
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {scrollShadows.left && (
        <div
          aria-hidden
          data-testid="measurement-table-scroll-left"
          className="pointer-events-none absolute inset-y-0 left-0 z-20 w-6 rounded-l-card bg-gradient-to-r from-surface/90 to-transparent"
          style={{ boxShadow: 'inset 8px 0 10px -8px var(--color-line-control)' }}
        />
      )}
      {scrollShadows.right && (
        <div
          aria-hidden
          data-testid="measurement-table-scroll-right"
          className="pointer-events-none absolute inset-y-0 right-0 z-20 w-7 rounded-r-card bg-gradient-to-l from-surface via-surface/80 to-transparent"
          style={{ boxShadow: 'inset -8px 0 10px -8px var(--color-line-control)' }}
        />
      )}
    </div>
  );

  return (
    <div className="flex flex-col gap-3 sm:gap-4 font-display text-body text-text" data-testid="measurement-table">
      {/* Toolbar: search, add, row settings, bulk check, recalculate, diagram toggle */}
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-2" data-testid="measurement-table-toolbar">
        <div className="w-full sm:w-64 sm:shrink-0">
          <SearchField
            label="Search measurements"
            hideLabel
            placeholder="Search measurements"
            value={searchQuery}
            onChange={value => {
              setSearchQuery(value);
              table.setPageIndex(0);
              setActive(prev => ({ ...prev, row: 0 }));
            }}
          />
        </div>
        {/* Mobile compact actions (< sm): Add measurement + Actions menu */}
        <div className="flex items-center gap-2 sm:hidden">
          {!isReadOnly && (
            <Button size="small" onPress={handleAddRow}>
              <Plus className="size-4" aria-hidden />
              Add measurement
            </Button>
          )}
          <DeferredMenu
            label="Table actions"
            trigger={
              <Button size="small">
                <MoreHorizontal className="size-4" aria-hidden />
                Actions
              </Button>
            }
            items={mobileMenuItems}
            disabledKeys={mobileDisabledKeys}
            onAction={actionKey => handleMobileAction(String(actionKey))}
          />
        </div>
        {/* Desktop & tablet inline actions (>= sm) */}
        <div className="hidden sm:contents">
          <Button size="small" isDisabled={!activePom} onPress={openRowSettings}>
            <SlidersHorizontal className="size-4" aria-hidden />
            {activePom ? `Row settings (${activePom.pomCode})` : 'Row settings'}
          </Button>
          {!isReadOnly && (
            <>
              <Button size="small" onPress={handleAddRow}>
                <Plus className="size-4" aria-hidden />
                Add measurement
              </Button>
              <Button size="small" variant="quiet" isDisabled={rows.length === 0} onPress={openBulkCheck}>
                <CheckSquare className="size-4" aria-hidden />
                Bulk check
              </Button>
              <Button size="small" variant="quiet" onPress={handleRecalculateAll}>
                <Calculator className="size-4" aria-hidden />
                Recalculate sizes
              </Button>
            </>
          )}
          <Button
            size="small"
            aria-pressed={diagramOpen}
            onPress={() => setDiagramOpen(open => !open)}
            className="sm:ml-auto"
          >
            <Shirt className="size-4" aria-hidden />
            {diagramOpen ? 'Hide diagram' : 'Show diagram'}
          </Button>
        </div>
      </div>

      {hasOutOfSyncGrading && (
        <p className="rounded-card bg-wash p-3 text-[15px] text-text">
          Some saved sizes no longer match their grading rules. Click Recalculate sizes, check the numbers, then save.
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-[15px] text-muted">
        <p className="m-0 hidden md:block">
          Arrows move · Enter or F2 to type · Esc to cancel · paste from a spreadsheet · Cmd/Ctrl+Z to undo
        </p>
        <p className="m-0 font-mono text-[14px] font-semibold text-text md:ml-auto" data-testid="measurement-table-unit">
          Unit: {project.baseMeasurementUnit === 'in' ? 'Inches (in)' : project.baseMeasurementUnit === 'mm' ? 'Millimetres (mm)' : 'Centimetres (cm)'}
          {project.pointsOfMeasure.some(p => p.unit !== project.baseMeasurementUnit) ? ' · mixed rows' : ''}
        </p>
      </div>

      {rows.length === 0 ? (
        <p className="rounded-card bg-raised p-4 text-[15px] text-muted">
          {searchQuery.trim() ? 'No measurements match your search.' : 'No measurements added yet.'}
        </p>
      ) : diagramOpen ? (
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_20rem] xl:items-start">
          {tableContainer}
          <div className="order-first xl:order-last">
            <MeasurementDiagramPanel
              project={project}
              rows={rows}
              activePom={activePom ?? rows[0]}
              isReadOnly={isReadOnly}
              onSelectPom={pomId => {
                const idx = pageRows.findIndex(r => r.id === pomId);
                if (idx >= 0) setActive(prev => ({ ...prev, row: idx }));
              }}
              onChangeProjectDraft={onChangeProjectDraft}
            />
          </div>
        </div>
      ) : (
        tableContainer
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p role="status" aria-live="polite" className="text-[15px] text-muted">
          {message}
        </p>
        {pageCount > 1 && (
          <div className="flex items-center gap-2">
            <Button size="small" isDisabled={!table.getCanPreviousPage()} onPress={() => table.previousPage()}>
              ← Previous 50
            </Button>
            <span className="text-[15px] text-muted">
              Page {table.state.pagination.pageIndex + 1} of {pageCount}
            </span>
            <Button size="small" isDisabled={!table.getCanNextPage()} onPress={() => table.nextPage()}>
              Next 50 →
            </Button>
          </div>
        )}
      </div>

      {/* Row settings drawer (rendered only when open so 210-row typing stays fast) */}
      {settingsPom && (
        <MeasurementSettingsSheet
          isOpen
          onOpenChange={open => {
            if (!open) {
              setSettingsPomId(null);
              setFocusFormula(false);
              setSettingsFocusField(null);
            }
          }}
          pom={settingsPom}
          project={project}
          isReadOnly={isReadOnly}
          gradingIssue={settingsGradingIssue}
          focusFormula={focusFormula}
          focusField={settingsFocusField}
          onUpdatePom={handleUpdatePom}
          onOpenCodeDialog={id => {
            setSettingsPomId(null);
            setCodePomId(id);
          }}
          onOpenRemoveDialog={id => {
            setSettingsPomId(null);
            setRemovePomId(id);
          }}
          onOpenBulkCheck={id => {
            setSettingsPomId(null);
            setBulkInitialIds([id]);
            setBulkOpen(true);
          }}
          onResetCheck={id => handleBulkResetChecks([id])}
          onOpenDrawings={onOpenDrawings}
        />
      )}

      {/* Bulk check drawer */}
      {bulkOpen && (
        <BulkCheckSheet
          isOpen
          onOpenChange={setBulkOpen}
          rows={rows}
          initialSelectedIds={bulkInitialIds}
          actorRole={resolvedActor.role}
          onRecordCheck={handleBulkRecordCheck}
          onSetFinishedGarment={handleBulkFinishedGarment}
          onResetChecks={handleBulkResetChecks}
        />
      )}

      {/* Existing measurement code change dialog */}
      {codeSource && (
        <MeasurementCodeDialog
          rows={project.pointsOfMeasure}
          source={codeSource}
          onApply={(nextCode, changedFormulas) => {
            change(
              applyMeasurementCodeChange(
                project,
                codeSource.id,
                nextCode,
                changedFormulas,
                new Date().toISOString(),
              ),
              `Changed code to ${nextCode}.`,
            );
            const id = codeSource.id;
            setCodePomId(null);
            setSettingsPomId(id);
          }}
          onClose={() => {
            const id = codeSource.id;
            setCodePomId(null);
            setSettingsPomId(id);
          }}
        />
      )}

      {/* Existing measurement removal review dialog */}
      {removalPlan && (
        <MeasurementRemovalDialog
          plan={removalPlan}
          onClose={() => setRemovePomId(null)}
          onRemove={() => {
            const { id, pomCode } = removalPlan.measurement;
            const next = removeMeasurementFromDraft(project, id);
            setRemovePomId(null);
            setSettingsPomId(null);
            if (next) change(next, `Removed ${pomCode} from the draft.`);
          }}
          onEditFormula={id => {
            setRemovePomId(null);
            setFocusFormula(true);
            setSettingsPomId(id);
          }}
        />
      )}
    </div>
  );
}
