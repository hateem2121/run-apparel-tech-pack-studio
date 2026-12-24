import {
  createColumnHelper,
  createPaginatedRowModel,
  rowPaginationFeature,
  tableFeatures,
  useTable,
} from '@tanstack/react-table';
import { Link2, LockOpen, MoreHorizontal, Plus, RotateCcw, Shirt, SlidersHorizontal } from 'lucide-react';
import {
  type ClipboardEvent,
  type KeyboardEvent,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { MeasurementCodeDialog } from '../../../components/MeasurementCodeDialog';
import { MeasurementRemovalDialog } from '../../../components/MeasurementRemovalDialog';
import { extractLibraryPomSpec } from '../../../domain/materialLibrarySync';
import { formatDimensionDisplay, isSizeMeasurementOverride } from '../../../domain/measurementEngine';
import { filterMeasurements } from '../../../domain/measurementList';
import { planMeasurementRemoval, removeMeasurementFromDraft } from '../../../domain/measurementRemoval';
import type {
  GradingMethod,
  MeasurementUnit,
  PointOfMeasure,
  TechPackProject,
  VerificationMethod,
  WorkspaceRole,
} from '../../../domain/schemas';
import type { ValidationFinding } from '../../../domain/validationEngine';
import { techPackApiClient } from '../../../services/apiClient';
import { Button } from '../../components/Button';
import { DeferredMenu } from '../../components/DeferredMenu';
import { SearchField } from '../../components/SearchField';
import { Sheet } from '../../components/Sheet';
import { TERMS } from '../../copy/terms';
import { isMacPlatform } from '../../shell/helpContent';
import {
  type ConsumeFocusTarget,
  type MeasurementSettingsFocusField,
  type PendingFocusTarget,
  resolveMeasurementTableAction,
  VALIDATION_HIGHLIGHT_MS,
} from '../focusTarget';
import { applyPomUpdate } from './applyPomUpdate';
import { BulkCheckSheet } from './BulkCheckSheet';
import {
  applyCellEdits,
  type CellEdit,
  cellValue,
  columnKey,
  lockedReason,
  type MeasurementColumn,
  parseClipboardTable,
  planFillDown,
  planPaste,
} from './gridClipboard';
import { MeasurementDiagramPanel } from './MeasurementDiagramPanel';
import { MeasurementSettingsSheet } from './MeasurementSettingsSheet';
import {
  addMeasurementRow,
  applyBulkMeasurementUpdate,
  applyMeasurementCodeChange,
  duplicateMeasurementRow,
  GRADING_METHOD_SHORT_LABELS,
  recalculateProjectMeasurements,
  reorderMeasurementRow,
} from './measurementTableHelpers';
import { PomLibraryDrawer } from './PomLibraryDrawer';

export type MeasurementTableProps = {
  project: TechPackProject;
  isReadOnly: boolean;
  actorId: string;
  actor?: { userId: string; displayName: string; role: WorkspaceRole };
  validationFindings?: ValidationFinding[];
  focusedPomId?: string | null;
  onFocusedPomHandled?: () => void;
  onChangeProjectDraft(next: TechPackProject): void;
  onReloadProject?: () => void;
  onConvertProjectUnit?: (unit: MeasurementUnit) => void;
  onOpenDrawings?: () => void;
  onOpenShortcuts?: () => void;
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
 * Isolated inline editor for the active cell so typing keystrokes only re-render
 * this single input rather than all 50 rows on the page.
 */
function ActiveCellEditor({
  initialText,
  ariaLabel,
  onCommit,
  onCancel,
}: {
  initialText: string;
  ariaLabel: string;
  onCommit: (text: string, move: 0 | 1) => string | null;
  onCancel: () => void;
}) {
  const [text, setText] = useState(initialText);
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();
  const doneRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const submit = (move: 0 | 1) => {
    if (doneRef.current) return;
    const err = onCommit(text, move);
    if (err) {
      setError(err);
      return;
    }
    doneRef.current = true;
  };

  return (
    <div className="flex flex-col items-end gap-1">
      <input
        ref={inputRef}
        data-own-undo
        inputMode="decimal"
        aria-label={ariaLabel}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          if (error) setError(null);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            submit(1);
          } else if (event.key === 'Escape') {
            event.preventDefault();
            doneRef.current = true;
            onCancel();
          } else if (event.key === 'Tab') {
            submit(0);
          }
        }}
        onBlur={() => submit(0)}
        className="h-11 w-full min-w-[56px] rounded-button border border-line-control bg-raised px-2 text-right font-mono text-body outline-hidden focus:outline-3 focus:outline-solid focus:outline-focus"
      />
      {error && (
        <span
          id={errorId}
          role="alert"
          className="max-w-56 whitespace-normal text-left font-display text-meta text-danger"
        >
          {error}
        </span>
      )}
    </div>
  );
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
  onReloadProject,
  onConvertProjectUnit,
  onOpenDrawings,
  onOpenShortcuts,
  focusTarget,
  onConsumeFocusTarget,
}: MeasurementTableProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [settingsPomId, setSettingsPomId] = useState<string | null>(null);
  const [focusFormula, setFocusFormula] = useState(false);
  const [settingsFocusField, setSettingsFocusField] = useState<MeasurementSettingsFocusField | null>(null);
  const [highlightedCell, setHighlightedCell] = useState<{ pomId: string; columnIndex: number } | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkInitialIds, setBulkInitialIds] = useState<string[] | undefined>(undefined);
  const [codePomId, setCodePomId] = useState<string | null>(null);
  const [removePomId, setRemovePomId] = useState<string | null>(null);
  const [libraryDrawerOpen, setLibraryDrawerOpen] = useState(false);
  const [savingToLibrary, setSavingToLibrary] = useState(false);
  const [diagramOpen, setDiagramOpen] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(min-width: 1536px)').matches,
  );
  const [isWideDiagramViewport, setIsWideDiagramViewport] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(min-width: 1536px)').matches,
  );
  const [scrollShadows, setScrollShadows] = useState({ left: false, right: false });
  const scrollRegionRef = useRef<HTMLDivElement | null>(null);
  const diagramButtonRef = useRef<HTMLButtonElement | null>(null);
  const lastConsumedNonceRef = useRef<number | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia('(min-width: 1536px)');
    const sync = () => setIsWideDiagramViewport(media.matches);
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);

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
    () =>
      project.sizeSystem.sizes
        .filter((size) => size.applicable !== false)
        .toSorted((a, b) => a.sortOrder - b.sortOrder),
    [project.sizeSystem.sizes],
  );
  const base = sizes.find((size) => size.isBaseSize);
  const columns = useMemo<MeasurementColumn[]>(
    () => [
      'stepIncrement',
      'toleranceMinus',
      'tolerancePlus',
      'base',
      ...sizes.filter((size) => !size.isBaseSize).map((size) => ({ size: size.code })),
    ],
    [sizes],
  );
  const headings = useMemo(
    () => [
      { label: 'Step', ariaLabel: 'Step (+/-)' },
      { label: 'Tol −', ariaLabel: 'Smaller by (−)' },
      { label: 'Tol +', ariaLabel: 'Larger by (+)' },
      { label: `Base (${base?.code ?? '—'})`, ariaLabel: `${TERMS.startingSize.plain} (${base?.code ?? '—'})` },
      ...sizes.filter((size) => !size.isBaseSize).map((size) => ({ label: size.code, ariaLabel: size.code })),
    ],
    [sizes, base],
  );

  const tableColumns = useMemo(() => [helper.display({ id: 'measurement', header: 'Measurement' })], []);
  const table = useTable(
    {
      features,
      columns: tableColumns,
      data: rows,
      initialState: { pagination: { pageIndex: 0, pageSize: PAGE_SIZE } },
    },
    (state) => ({ pagination: state.pagination }),
  );
  const pageRows = table.getRowModel().rows.map((row) => row.original);
  const pageStart = table.state.pagination.pageIndex * PAGE_SIZE;
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));

  const [active, setActive] = useState({ row: 0, column: 0 });
  const [editing, setEditing] = useState<{ text: string; error?: string } | null>(null);

  useEffect(() => {
    if (!focusedPomId) return;
    setSearchQuery('');
    const idx = sortedRows.findIndex((r) => r.id === focusedPomId);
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
  const key = useCallback((row: number, column: number) => `${row}:${column}`, []);

  const lastProjectIdRef = useRef(project.id);
  useEffect(() => {
    if (lastProjectIdRef.current === project.id) return;
    lastProjectIdRef.current = project.id;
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

  const nonBaseSizeCodes = useMemo(() => sizes.filter((size) => !size.isBaseSize).map((size) => size.code), [sizes]);

  useEffect(() => {
    if (!focusTarget) return;
    if (focusTarget.section !== 'measurements' && focusTarget.section !== 'grading') return;
    if (lastConsumedNonceRef.current === focusTarget.nonce) return;

    if (!focusTarget.entityId) {
      lastConsumedNonceRef.current = focusTarget.nonce;
      onConsumeFocusTarget?.(focusTarget.nonce, true);
      return;
    }

    const sortedIdx = sortedRows.findIndex((r) => r.id === focusTarget.entityId);
    if (sortedIdx < 0) {
      lastConsumedNonceRef.current = focusTarget.nonce;
      onConsumeFocusTarget?.(focusTarget.nonce, true);
      return;
    }

    const visibleIdx = rows.findIndex((r) => r.id === focusTarget.entityId);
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
    key,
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
  }, [activeRow, active.column, editing, key]);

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
    setScrollShadows((prev) =>
      prev.left === nextLeft && prev.right === nextRight ? prev : { left: nextLeft, right: nextRight },
    );
  }, []);

  const layoutKey = `${columns.length}:${pageRows.length}:${diagramOpen}`;
  const lastLayoutKeyRef = useRef(layoutKey);
  useEffect(() => {
    if (lastLayoutKeyRef.current !== layoutKey) {
      lastLayoutKeyRef.current = layoutKey;
    }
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
  }, [updateScrollShadows, layoutKey]);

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

  const finishEditing = (text: string, move: 0 | 1): string | null => {
    const column = columnAt(active.column);
    const pom = pageRows[activeRow];
    if (!editing || !editOpen.current || !column || !pom) return null;
    const plan = planPaste({ row: 0, column: 0 }, [[text]], [pom], [column]);
    if (plan.rejected.length > 0) {
      return plan.rejected[0].reason;
    }
    editOpen.current = false;
    setEditing(null);
    focusWanted.current = true;
    commit(plan.edits, `${pom.name}, ${headings[active.column - 1].ariaLabel}: saved in the draft.`);
    if (move) setActive({ row: Math.min(activeRow + 1, pageRows.length - 1), column: active.column });
    return null;
  };

  const onGridKeyDown = (event: KeyboardEvent) => {
    if (editing) return;
    if (event.target instanceof HTMLButtonElement && (event.key === 'Enter' || event.key === ' ')) return;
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

  const handleSavePomToLibrary = async (pomId: string) => {
    if (isReadOnly) return;
    const target = project.pointsOfMeasure.find((p) => p.id === pomId);
    if (!target) return;
    setSavingToLibrary(true);
    try {
      const { pom: created } = await techPackApiClient.createLibraryPom(extractLibraryPomSpec(target));
      const next = applyPomUpdate(
        project,
        pomId,
        (cur) => ({
          ...cur,
          libraryItemId: created.id,
          libraryVersion: created.version,
          syncMode: 'linked',
          htmLibraryAssetId: created.htmLibraryAssetId ?? cur.htmLibraryAssetId,
        }),
        actorId,
        new Date().toISOString(),
      );
      change(next, `Saved ${created.pomCode} (${created.name}) to Brand POM Library and linked this row.`);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not save measurement to Brand POM Library.');
    } finally {
      setSavingToLibrary(false);
    }
  };

  const handleDetachPomFromLibrary = (pomId: string) => {
    if (isReadOnly) return;
    const target = project.pointsOfMeasure.find((p) => p.id === pomId);
    if (!target?.libraryItemId) return;
    const next = applyPomUpdate(
      project,
      pomId,
      (cur) => ({ ...cur, syncMode: 'detached' }),
      actorId,
      new Date().toISOString(),
    );
    change(next, `Detached ${target.pomCode} from Brand POM Library.`);
  };

  const handleUnlockSizeOverride = (pom: PointOfMeasure, sizeCode: string) => {
    if (isReadOnly) return;
    const nowIso = new Date().toISOString();
    const next = applyPomUpdate(
      project,
      pom.id,
      (cur) => ({
        ...cur,
        manualSizeOverrides: { ...(cur.manualSizeOverrides ?? {}), [sizeCode]: true },
      }),
      actorId,
      nowIso,
    );
    change(next, `Unlocked ${pom.pomCode} (${sizeCode}) for manual override.`);
    editOpen.current = true;
    setEditing({ text: shown(pom, { size: sizeCode }) });
  };

  const handleRevertSizeOverride = (pom: PointOfMeasure, sizeCode: string) => {
    if (isReadOnly) return;
    const nowIso = new Date().toISOString();
    const next = applyPomUpdate(
      project,
      pom.id,
      (cur) => {
        const nextOverrides = { ...(cur.manualSizeOverrides ?? {}) };
        const cell = cur.gradedValues[sizeCode];
        if (cell?.origin === 'reference_derived' && cell.importProvenance) {
          nextOverrides[sizeCode] = false;
        } else {
          delete nextOverrides[sizeCode];
        }
        return { ...cur, manualSizeOverrides: nextOverrides };
      },
      actorId,
      nowIso,
    );
    focusWanted.current = true;
    change(next, `Reverted ${pom.pomCode} (${sizeCode}) to grading rule.`);
  };

  const isSearchFiltered = Boolean(searchQuery.trim());
  const activeGlobalIndex = useMemo(
    () => (activePom ? sortedRows.findIndex((r) => r.id === activePom.id) : -1),
    [sortedRows, activePom],
  );
  const hasMixedUnits = useMemo(
    () => project.pointsOfMeasure.some((p) => p.unit !== project.baseMeasurementUnit),
    [project.pointsOfMeasure, project.baseMeasurementUnit],
  );

  const handleMoveRow = (direction: 'up' | 'down') => {
    if (isReadOnly || !activePom || isSearchFiltered || activeGlobalIndex === -1) return;
    const nextGlobalIndex = direction === 'up' ? activeGlobalIndex - 1 : activeGlobalIndex + 1;
    if (nextGlobalIndex < 0 || nextGlobalIndex >= sortedRows.length) return;
    const next = reorderMeasurementRow(project, activePom.id, direction, new Date().toISOString());
    if (next === project) return;
    table.setPageIndex(Math.floor(nextGlobalIndex / PAGE_SIZE));
    setActive((prev) => ({ ...prev, row: nextGlobalIndex % PAGE_SIZE }));
    change(next, `Moved ${activePom.pomCode} ${direction}.`);
  };

  const handleDuplicateRow = () => {
    if (isReadOnly || !activePom) return;
    const { project: next, created } = duplicateMeasurementRow(
      project,
      activePom.id,
      actorId,
      new Date().toISOString(),
    );
    if (!created || next === project) return;
    setSearchQuery('');
    const nextGlobalIndex = Math.max(0, activeGlobalIndex + 1);
    table.setPageIndex(Math.floor(nextGlobalIndex / PAGE_SIZE));
    setActive((prev) => ({ ...prev, row: nextGlobalIndex % PAGE_SIZE }));
    change(next, `Duplicated ${activePom.pomCode} as ${created.pomCode}.`);
  };

  const handleRecalculateAll = () => {
    if (isReadOnly) return;
    change(
      recalculateProjectMeasurements(project, actorId, new Date().toISOString()),
      'Recalculated sizes from rules.',
    );
  };

  const handleBulkTolerances = (
    pomIds: string[],
    patch: { toleranceMinus?: number | null; tolerancePlus?: number | null },
  ) => {
    const res = applyBulkMeasurementUpdate(project, pomIds, resolvedActor, patch, new Date().toISOString());
    change(res.project, `Updated tolerances on ${res.updatedCount} rows.`);
  };

  const handleBulkGrading = (
    pomIds: string[],
    patch: { gradingMethod?: GradingMethod; stepIncrement?: number | null },
  ) => {
    const res = applyBulkMeasurementUpdate(project, pomIds, resolvedActor, patch, new Date().toISOString());
    change(res.project, `Updated grading on ${res.updatedCount} rows.`);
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

  const settingsPom = settingsPomId ? (project.pointsOfMeasure.find((p) => p.id === settingsPomId) ?? null) : null;
  const codeSource =
    !isReadOnly && codePomId ? (project.pointsOfMeasure.find((p) => p.id === codePomId) ?? null) : null;
  const removalPlan = !isReadOnly && removePomId ? planMeasurementRemoval(project, removePomId) : null;
  const settingsGradingIssue = settingsPom
    ? validationFindings.find(
        (f) => f.entityId === settingsPom.id && ['VAL-GRD-002', 'VAL-GRD-004', 'VAL-GRD-005'].includes(f.ruleId),
      )?.detail
    : undefined;
  const hasOutOfSyncGrading = validationFindings.some((f) => f.ruleId === 'VAL-GRD-006');

  const openRowSettings = () => {
    if (!activePom) return;
    setFocusFormula(false);
    setSettingsPomId(activePom.id);
  };

  const openBulkCheck = () => {
    setBulkInitialIds([]);
    setBulkOpen(true);
  };

  const desktopActionItems = !isReadOnly
    ? [
        { id: 'pom-library', textValue: 'Insert from POM library', content: 'Insert from POM library' },
        { id: 'move-up', textValue: 'Move up', content: 'Move up' },
        { id: 'move-down', textValue: 'Move down', content: 'Move down' },
        { id: 'duplicate-row', textValue: 'Duplicate row', content: 'Duplicate row' },
        { id: 'bulk-check', textValue: 'Bulk check', content: 'Bulk check' },
        { id: 'recalculate', textValue: 'Recalculate sizes', content: 'Recalculate sizes' },
      ]
    : [];
  const desktopDisabledKeys = [
    ...(!activePom ? ['duplicate-row'] : []),
    ...(!activePom || isSearchFiltered || activeGlobalIndex <= 0 ? ['move-up'] : []),
    ...(!activePom || isSearchFiltered || activeGlobalIndex < 0 || activeGlobalIndex >= sortedRows.length - 1
      ? ['move-down']
      : []),
    ...(!isReadOnly && rows.length === 0 ? ['bulk-check'] : []),
  ];

  const mobileMenuItems = [
    {
      id: 'row-settings',
      textValue: activePom ? `Row settings (${activePom.pomCode})` : 'Row settings',
      content: activePom ? `Row settings (${activePom.pomCode})` : 'Row settings',
    },
    ...desktopActionItems,
    {
      id: 'toggle-diagram',
      textValue: diagramOpen ? 'Hide diagram' : 'Show diagram',
      content: diagramOpen ? 'Hide diagram' : 'Show diagram',
    },
  ];
  const mobileDisabledKeys = [...(!activePom ? ['row-settings'] : []), ...desktopDisabledKeys];

  const handleToolbarAction = (actionKey: string) => {
    if (actionKey === 'row-settings') openRowSettings();
    else if (actionKey === 'pom-library') setLibraryDrawerOpen(true);
    else if (actionKey === 'move-up') handleMoveRow('up');
    else if (actionKey === 'move-down') handleMoveRow('down');
    else if (actionKey === 'duplicate-row') handleDuplicateRow();
    else if (actionKey === 'bulk-check') openBulkCheck();
    else if (actionKey === 'recalculate') handleRecalculateAll();
    else if (actionKey === 'toggle-diagram') setDiagramOpen((open) => !open);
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
          // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: WAI-ARIA 1.2 APG interactive grid table
          role="grid"
          aria-label="Measurements"
          aria-rowcount={rows.length + 1}
          aria-colcount={columns.length + 1}
          className="w-max min-w-full border-collapse text-left"
          onKeyDown={onGridKeyDown}
          onPaste={onPaste}
        >
          <thead>
            <tr aria-rowindex={1}>
              <th
                scope="col"
                className={`sticky left-0 z-10 w-[min(40vw,8.5rem)] min-w-[7.5rem] max-w-[8.5rem] border-r border-line bg-wash px-2.5 py-3 text-label font-semibold sm:w-auto sm:min-w-44 sm:max-w-72 sm:px-4 ${
                  scrollShadows.left ? 'shadow-[4px_0_8px_-4px_var(--color-line-control)]' : ''
                }`}
              >
                <table.FlexRender header={table.getHeaderGroups()[0].headers[0]} />
              </th>
              {(() => {
                const seen = new Map<string, number>();
                return headings.map((heading, index) => {
                  const base = `${heading.label}:${heading.ariaLabel}`;
                  const n = seen.get(base) ?? 0;
                  seen.set(base, n + 1);
                  return (
                    <th
                      key={n === 0 ? base : `${base}:${n}`}
                      scope="col"
                      aria-label={heading.ariaLabel !== heading.label ? heading.ariaLabel : undefined}
                      title={heading.ariaLabel !== heading.label ? heading.ariaLabel : undefined}
                      className={`whitespace-nowrap bg-wash px-2.5 py-3 text-right text-label font-semibold ${
                        index === 3 ? 'min-w-[84px]' : 'min-w-[68px]'
                      }`}
                    >
                      {heading.label}
                    </th>
                  );
                });
              })()}
            </tr>
          </thead>
          <tbody>
            {pageRows.map((pom, rowIndex) => (
              <tr key={pom.id} aria-rowindex={pageStart + rowIndex + 2} className="border-t border-line">
                {[null, ...columns].map((column, columnIndex) => {
                  const isActive = rowIndex === activeRow && columnIndex === active.column;
                  const isEditing = isActive && editing !== null;
                  const locked = column ? lockedReason(pom, column) : null;
                  const common = {
                    ref: (el: HTMLTableCellElement | null) => {
                      if (el) cellRefs.current.set(key(rowIndex, columnIndex), el);
                      else cellRefs.current.delete(key(rowIndex, columnIndex));
                    },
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
                        tabIndex={isActive ? 0 : -1}
                        title={pom.name}
                        {...common}
                        className={`sticky left-0 z-10 w-[min(40vw,8.5rem)] min-w-[7.5rem] max-w-[8.5rem] border-r border-line bg-surface px-2.5 py-1 font-normal outline-hidden focus:outline-3 focus:outline-solid focus:-outline-offset-3 focus:outline-focus sm:w-auto sm:min-w-44 sm:max-w-72 sm:px-4 sm:py-2 ${
                          scrollShadows.left ? 'shadow-[4px_0_8px_-4px_var(--color-line-control)]' : ''
                        }`}
                      >
                        <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 sm:gap-2">
                          <span className="font-mono text-meta leading-tight text-muted">{pom.pomCode}</span>
                          {pom.linkedDrawingAnnotationIds.length > 0 && (
                            <span className="inline-flex items-center gap-1 font-mono text-meta leading-tight text-accent">
                              <Link2 className="size-3 shrink-0 sm:size-3.5" aria-hidden />
                              Pin ({pom.linkedDrawingAnnotationIds.length})
                            </span>
                          )}
                        </span>
                        <span
                          className="line-clamp-2 [overflow-wrap:anywhere] max-sm:text-label max-sm:leading-tight sm:line-clamp-none"
                          dir="auto"
                        >
                          {pom.name}
                        </span>
                      </th>
                    );
                  }
                  const isSizeCol = typeof column !== 'string';
                  const isOverridden =
                    isSizeCol &&
                    pom.gradingMethod !== 'manual' &&
                    pom.gradingMethod !== 'not_applicable' &&
                    isSizeMeasurementOverride(pom, column.size);
                  const isReadOnlyStep = column === 'stepIncrement' && pom.gradingMethod !== 'incremental';

                  return (
                    <td
                      key={columnKey(column)}
                      // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: WAI-ARIA 1.2 APG gridcell inside table[role="grid"]
                      role="gridcell"
                      tabIndex={isActive ? 0 : -1}
                      {...common}
                      aria-readonly={isReadOnly || locked !== null || undefined}
                      data-cell={`${pom.pomCode}:${columnKey(column)}`}
                      data-overridden={isOverridden ? 'true' : undefined}
                      className={`h-14 whitespace-nowrap px-2 text-right font-mono tabular-nums outline-hidden focus:outline-3 focus:outline-solid focus:-outline-offset-3 focus:outline-focus ${
                        locked ? 'text-muted' : ''
                      } ${column === 'base' ? 'min-w-[84px]' : 'min-w-[68px]'}`}
                      title={locked ?? (isOverridden ? 'Manual override for this size' : undefined)}
                    >
                      {isEditing ? (
                        <ActiveCellEditor
                          key={`${pom.id}:${columnKey(column)}`}
                          initialText={editing.text}
                          ariaLabel={`${pom.name}, ${headings[columnIndex - 1].ariaLabel}`}
                          onCommit={finishEditing}
                          onCancel={() => {
                            editOpen.current = false;
                            setEditing(null);
                            focusWanted.current = true;
                          }}
                        />
                      ) : isReadOnlyStep ? (
                        <span className="font-display text-meta text-muted">
                          {GRADING_METHOD_SHORT_LABELS[pom.gradingMethod]}
                        </span>
                      ) : isOverridden || (isActive && !isReadOnly && isSizeCol && locked !== null) ? (
                        <div className="flex flex-col items-end justify-center gap-0.5">
                          <span className="inline-flex items-center gap-1">
                            {isOverridden && (
                              <span
                                role="img"
                                aria-label="Overridden"
                                className="inline-block size-2 rounded-full bg-accent"
                              />
                            )}
                            <span>{shown(pom, column)}</span>
                          </span>
                          {isActive && !isReadOnly && isSizeCol && locked !== null && (
                            <button
                              type="button"
                              aria-label={`Unlock ${pom.name} ${column.size} override`}
                              onClick={(event) => {
                                event.stopPropagation();
                                handleUnlockSizeOverride(pom, column.size);
                              }}
                              className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 font-display text-micro font-semibold text-text bg-wash hover:bg-raised focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-focus"
                            >
                              <LockOpen className="size-3" aria-hidden />
                              Unlock
                            </button>
                          )}
                          {isActive && !isReadOnly && isSizeCol && isOverridden && (
                            <button
                              type="button"
                              aria-label={`Revert ${pom.name} ${column.size} to grading rule`}
                              onClick={(event) => {
                                event.stopPropagation();
                                handleRevertSizeOverride(pom, column.size);
                              }}
                              className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 font-display text-micro font-semibold text-text bg-wash hover:bg-raised focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-focus"
                            >
                              <RotateCcw className="size-3" aria-hidden />
                              Revert
                            </button>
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
      <div
        className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-1.5"
        data-testid="measurement-table-toolbar"
      >
        <div className="w-full sm:min-w-56 sm:flex-1 sm:max-w-72">
          <SearchField
            label="Search measurements"
            hideLabel
            placeholder="Search measurements"
            value={searchQuery}
            onChange={(value) => {
              setSearchQuery(value);
              table.setPageIndex(0);
              setActive((prev) => ({ ...prev, row: 0 }));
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
            onAction={(actionKey) => handleToolbarAction(String(actionKey))}
          />
        </div>
        {/* Desktop & tablet single-row actions (>= sm) */}
        <div className="hidden sm:contents">
          {!isReadOnly && (
            <Button size="compact" onPress={handleAddRow}>
              <Plus className="size-4" aria-hidden />
              Add measurement
            </Button>
          )}
          <Button size="compact" isDisabled={!activePom} onPress={openRowSettings}>
            <SlidersHorizontal className="size-4" aria-hidden />
            {activePom ? `Row settings (${activePom.pomCode})` : 'Row settings'}
          </Button>
          {!isReadOnly && (
            <DeferredMenu
              label="Table actions"
              trigger={
                <Button size="compact">
                  <MoreHorizontal className="size-4" aria-hidden />
                  Actions
                </Button>
              }
              items={desktopActionItems}
              disabledKeys={desktopDisabledKeys}
              onAction={(actionKey) => handleToolbarAction(String(actionKey))}
            />
          )}
          <Button
            ref={diagramButtonRef}
            size="compact"
            aria-pressed={diagramOpen}
            onPress={() => setDiagramOpen((open) => !open)}
            className="sm:ml-auto"
          >
            <Shirt className="size-4" aria-hidden />
            {diagramOpen ? 'Hide diagram' : 'Show diagram'}
          </Button>
        </div>
      </div>

      {hasOutOfSyncGrading && (
        <p className="rounded-card bg-wash p-3 text-label text-text">
          Some saved sizes no longer match their grading rules. Click Recalculate sizes, check the numbers, then save.
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-label text-muted">
        <div className="hidden flex-wrap items-center gap-x-2 gap-y-1 md:flex">
          <p className="m-0">
            Arrows move · Enter or F2 to type · Esc to cancel · paste from a spreadsheet · Cmd/Ctrl+Z to undo
          </p>
          {onOpenShortcuts && (
            <Button
              variant="link"
              size="small"
              onPress={onOpenShortcuts}
              data-testid="btn-measurement-shortcuts"
              className="text-muted"
            >
              Shortcuts ({isMacPlatform() ? 'Cmd+/' : 'Ctrl+/'})
            </Button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 md:ml-auto">
          <fieldset
            aria-label="Measurement unit"
            data-testid="measurement-table-unit"
            className="m-0 flex min-w-0 items-center rounded-button border-0 bg-wash p-0.5"
          >
            {(['cm', 'mm', 'in'] as const).map((unit) => {
              const isCurrent = project.baseMeasurementUnit === unit;
              return (
                <Button
                  key={unit}
                  size="small"
                  variant={isCurrent ? 'secondary' : 'quiet'}
                  aria-pressed={isCurrent}
                  isDisabled={isReadOnly || !onConvertProjectUnit || (isCurrent && !hasMixedUnits)}
                  onPress={() => onConvertProjectUnit?.(unit)}
                  className="font-mono"
                >
                  {unit}
                </Button>
              );
            })}
          </fieldset>
          {hasMixedUnits && <span className="font-mono text-meta text-muted">mixed rows</span>}
        </div>
      </div>

      {rows.length === 0 ? (
        <p className="rounded-card bg-raised p-4 text-label text-muted">
          {searchQuery.trim() ? 'No measurements match your search.' : 'No measurements added yet.'}
        </p>
      ) : diagramOpen && isWideDiagramViewport ? (
        <div className="grid gap-6 2xl:grid-cols-[minmax(0,1fr)_20rem] 2xl:items-start">
          {tableContainer}
          <div className="order-first 2xl:order-last">
            <MeasurementDiagramPanel
              project={project}
              rows={rows}
              activePom={activePom ?? rows[0]}
              isReadOnly={isReadOnly}
              onSelectPom={(pomId) => {
                const idx = pageRows.findIndex((r) => r.id === pomId);
                if (idx >= 0) setActive((prev) => ({ ...prev, row: idx }));
              }}
              onChangeProjectDraft={onChangeProjectDraft}
            />
          </div>
        </div>
      ) : (
        tableContainer
      )}

      {/* Slide-over diagram sheet below 2xl so all size columns remain visible */}
      {diagramOpen && !isWideDiagramViewport && rows.length > 0 && (
        <Sheet
          isOpen
          onOpenChange={(open) => {
            if (!open) {
              setDiagramOpen(false);
              window.requestAnimationFrame(() => {
                const btn = diagramButtonRef.current;
                if (btn && btn.offsetParent !== null) {
                  btn.focus();
                }
              });
            }
          }}
          title="Where to measure"
          width="narrow"
        >
          <MeasurementDiagramPanel
            project={project}
            rows={rows}
            activePom={activePom ?? rows[0]}
            isReadOnly={isReadOnly}
            inSheet
            onSelectPom={(pomId) => {
              focusWanted.current = false;
              const idx = pageRows.findIndex((r) => r.id === pomId);
              if (idx >= 0) setActive((prev) => ({ ...prev, row: idx }));
            }}
            onChangeProjectDraft={onChangeProjectDraft}
          />
        </Sheet>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p role="status" aria-live="polite" className="text-label text-muted">
          {message}
        </p>
        {pageCount > 1 && (
          <div className="flex items-center gap-2">
            <Button size="small" isDisabled={!table.getCanPreviousPage()} onPress={() => table.previousPage()}>
              ← Previous 50
            </Button>
            <span className="text-label text-muted">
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
          onOpenChange={(open) => {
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
          onOpenCodeDialog={(id) => {
            setSettingsPomId(null);
            setCodePomId(id);
          }}
          onOpenRemoveDialog={(id) => {
            setSettingsPomId(null);
            setRemovePomId(id);
          }}
          onOpenBulkCheck={(id) => {
            setSettingsPomId(null);
            setBulkInitialIds([id]);
            setBulkOpen(true);
          }}
          onResetCheck={(id) => handleBulkResetChecks([id])}
          onOpenDrawings={onOpenDrawings}
          onSaveToLibrary={(id) => void handleSavePomToLibrary(id)}
          onDetachFromLibrary={handleDetachPomFromLibrary}
          savingToLibrary={savingToLibrary}
        />
      )}

      {/* Bulk check drawer */}
      {bulkOpen && (
        <BulkCheckSheet
          isOpen
          onOpenChange={setBulkOpen}
          rows={rows}
          unit={project.baseMeasurementUnit}
          initialSelectedIds={bulkInitialIds}
          actorRole={resolvedActor.role}
          onRecordCheck={handleBulkRecordCheck}
          onSetFinishedGarment={handleBulkFinishedGarment}
          onResetChecks={handleBulkResetChecks}
          onApplyTolerances={handleBulkTolerances}
          onApplyGrading={handleBulkGrading}
        />
      )}

      {/* Existing measurement code change dialog */}
      {codeSource && (
        <MeasurementCodeDialog
          rows={project.pointsOfMeasure}
          source={codeSource}
          onApply={(nextCode, changedFormulas) => {
            change(
              applyMeasurementCodeChange(project, codeSource.id, nextCode, changedFormulas, new Date().toISOString()),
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
          onEditFormula={(id) => {
            setRemovePomId(null);
            setFocusFormula(true);
            setSettingsPomId(id);
          }}
        />
      )}

      {/* Brand POM Library drawer */}
      <PomLibraryDrawer
        isOpen={libraryDrawerOpen}
        project={project}
        isReadOnly={isReadOnly}
        actorId={actorId}
        onChange={(next, insertedPomId) => {
          setSearchQuery('');
          if (insertedPomId) {
            const sortedNext = next.pointsOfMeasure.toSorted((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
            const nextIndex = sortedNext.findIndex((p) => p.id === insertedPomId);
            if (nextIndex >= 0) {
              table.setPageIndex(Math.floor(nextIndex / PAGE_SIZE));
              setActive({ row: nextIndex % PAGE_SIZE, column: 0 });
            }
          }
          onChangeProjectDraft(next);
        }}
        onReloadProject={onReloadProject}
        onAnnouncement={setMessage}
        onClose={() => setLibraryDrawerOpen(false)}
      />
    </div>
  );
}
