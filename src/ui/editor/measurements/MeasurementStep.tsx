import { BookMarked, Plus } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { MeasurementRemovalDialog } from '../../../components/MeasurementRemovalDialog';
import { extractLibraryPomSpec } from '../../../domain/materialLibrarySync';
import { planMeasurementRemoval, removeMeasurementFromDraft } from '../../../domain/measurementRemoval';
import type { TechPackProject } from '../../../domain/schemas';
import { techPackApiClient } from '../../../services/apiClient';
import { Button } from '../../components/Button';
import {
  type ConsumeFocusTarget,
  type MeasurementCardFocusField,
  type PendingFocusTarget,
  resolveMeasurementCardField,
} from '../focusTarget';
import { applyPomUpdate } from './applyPomUpdate';
import { isMeasurementFilled, MeasurementCard } from './MeasurementCard';
import { MeasurementDiagramPanel } from './MeasurementDiagramPanel';
import { addMeasurementRow } from './measurementTableHelpers';
import { PomLibraryDrawer } from './PomLibraryDrawer';

export type MeasurementStepProps = {
  project: TechPackProject;
  isReadOnly: boolean;
  actorId: string;
  focusedPomId?: string | null;
  onFocusedPomHandled?: () => void;
  onChangeProjectDraft(next: TechPackProject): void;
  onReloadProject?: () => void;
  /** Switch to spreadsheet Table view for grading formulas or bulk checks. */
  onOpenExpert?: () => void;
  focusTarget?: PendingFocusTarget | null;
  onConsumeFocusTarget?: ConsumeFocusTarget;
};

/**
 * The Card view of the Measurements step: one measurement at a time alongside
 * the interactive garment measurement diagram, with Back/Next and quick jump list.
 */
export function MeasurementStep({
  project,
  isReadOnly,
  actorId,
  focusedPomId,
  onFocusedPomHandled,
  onChangeProjectDraft,
  onReloadProject,
  onOpenExpert,
  focusTarget,
  onConsumeFocusTarget,
}: MeasurementStepProps) {
  const rows = useMemo(
    () => project.pointsOfMeasure.toSorted((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)),
    [project.pointsOfMeasure],
  );
  const [index, setIndex] = useState(0);
  const [moved, setMoved] = useState(false);
  const [libraryDrawerOpen, setLibraryDrawerOpen] = useState(false);
  const [allListOpen, setAllListOpen] = useState(false);
  const [savingToLibrary, setSavingToLibrary] = useState(false);
  const [libraryStatus, setLibraryStatus] = useState<string | null>(null);
  const [removePomId, setRemovePomId] = useState<string | null>(null);
  const [cardFocusRequest, setCardFocusRequest] = useState<{
    pomId: string;
    field: MeasurementCardFocusField;
    nonce: number;
  } | null>(null);
  const lastConsumedNonceRef = useRef<number | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const clampedIndex = rows.length === 0 ? 0 : Math.max(0, Math.min(index, rows.length - 1));
  const current = rows[clampedIndex];
  const ready = useMemo(() => rows.filter(isMeasurementFilled).length, [rows]);
  const removalPlan = useMemo(
    () => (removePomId ? planMeasurementRemoval(project, removePomId) : null),
    [project, removePomId],
  );

  useEffect(() => {
    if (index !== clampedIndex) setIndex(clampedIndex);
  }, [index, clampedIndex]);

  useEffect(() => {
    if (!focusedPomId) return;
    const targetIdx = rows.findIndex((r) => r.id === focusedPomId);
    if (targetIdx >= 0) {
      setIndex(targetIdx);
      setMoved(true);
    }
    onFocusedPomHandled?.();
  }, [focusedPomId, rows, onFocusedPomHandled]);

  const lastFocusedIndexRef = useRef(index);
  useEffect(() => {
    lastFocusedIndexRef.current = index;
    if (moved) headingRef.current?.focus();
  }, [index, moved]);

  useEffect(() => {
    if (!focusTarget) return;
    if (focusTarget.section !== 'measurements' && focusTarget.section !== 'grading') return;
    if (lastConsumedNonceRef.current === focusTarget.nonce) return;
    lastConsumedNonceRef.current = focusTarget.nonce;

    if (!focusTarget.entityId) {
      onConsumeFocusTarget?.(focusTarget.nonce, true);
      return;
    }

    const targetIdx = rows.findIndex((r) => r.id === focusTarget.entityId);
    if (targetIdx < 0) {
      onConsumeFocusTarget?.(focusTarget.nonce, true);
      return;
    }

    setMoved(false);
    setIndex(targetIdx);
    setCardFocusRequest({
      pomId: focusTarget.entityId,
      field: resolveMeasurementCardField(focusTarget),
      nonce: focusTarget.nonce,
    });
    onConsumeFocusTarget?.(focusTarget.nonce, false);
  }, [focusTarget, onConsumeFocusTarget, rows]);

  const handleAddMeasurement = () => {
    if (isReadOnly) return;
    const { project: next } = addMeasurementRow(project, actorId, new Date().toISOString());
    onChangeProjectDraft(next);
    setIndex(next.pointsOfMeasure.length - 1);
    setMoved(true);
  };

  const handleRequestDeleteCurrent = () => {
    if (isReadOnly || !current) return;
    setRemovePomId(current.id);
  };

  const handleConfirmDelete = () => {
    if (isReadOnly || !removalPlan) return;
    const next = removeMeasurementFromDraft(project, removalPlan.measurement.id, new Date().toISOString());
    setRemovePomId(null);
    if (!next) return;
    onChangeProjectDraft(next);
    setIndex((prev) => Math.max(0, Math.min(prev, next.pointsOfMeasure.length - 1)));
  };

  const handleSaveCurrentToLibrary = async () => {
    if (isReadOnly || !current) return;
    setSavingToLibrary(true);
    setLibraryStatus(null);
    try {
      const { pom: created } = await techPackApiClient.createLibraryPom(extractLibraryPomSpec(current));
      const nowIso = new Date().toISOString();
      const updated = applyPomUpdate(
        project,
        current.id,
        (row) => ({
          ...row,
          libraryItemId: created.id,
          libraryVersion: created.version,
          syncMode: 'linked',
          htmLibraryAssetId: created.htmLibraryAssetId ?? row.htmLibraryAssetId,
        }),
        actorId,
        nowIso,
      );
      if (updated !== project) onChangeProjectDraft(updated);
      setLibraryStatus(`Saved ${created.pomCode} (${created.name}) to Brand POM Library and linked this row.`);
    } catch (err) {
      setLibraryStatus(err instanceof Error ? err.message : 'Could not save measurement to Brand POM Library.');
    } finally {
      setSavingToLibrary(false);
    }
  };

  const handleDetachCurrentFromLibrary = () => {
    if (isReadOnly || !current?.libraryItemId) return;
    const updated = applyPomUpdate(
      project,
      current.id,
      (row) => ({ ...row, syncMode: 'detached' }),
      actorId,
      new Date().toISOString(),
    );
    if (updated !== project) onChangeProjectDraft(updated);
    setLibraryStatus(`Detached ${current.pomCode} from Brand POM Library. Future library updates will skip this row.`);
  };

  if (!current) {
    return (
      <div className="flex flex-col items-start gap-4 rounded-panel bg-surface p-6">
        <p className="text-muted">This pack has no measurements yet.</p>
        {!isReadOnly && (
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" onPress={handleAddMeasurement}>
              <Plus className="size-4" aria-hidden />
              Add first measurement
            </Button>
            <Button
              variant="secondary"
              data-testid="btn-open-pom-library-empty"
              onPress={() => setLibraryDrawerOpen(true)}
            >
              <BookMarked className="size-4" aria-hidden />
              Insert from POM library
            </Button>
          </div>
        )}
        {libraryDrawerOpen && (
          <PomLibraryDrawer
            isOpen={libraryDrawerOpen}
            project={project}
            isReadOnly={isReadOnly}
            actorId={actorId}
            onChange={(next, insertedPomId) => {
              onChangeProjectDraft(next);
              if (insertedPomId) {
                const targetIdx = next.pointsOfMeasure.findIndex((p) => p.id === insertedPomId);
                if (targetIdx >= 0) setIndex(targetIdx);
              }
            }}
            onReloadProject={onReloadProject}
            onAnnouncement={setLibraryStatus}
            onClose={() => setLibraryDrawerOpen(false)}
          />
        )}
      </div>
    );
  }

  const go = (next: number) => {
    setIndex(Math.max(0, Math.min(rows.length - 1, next)));
    setMoved(true);
  };

  return (
    <div
      className="flex flex-col gap-4 rounded-panel bg-surface p-4 font-display text-body text-text sm:gap-8 sm:p-8"
      data-testid="measurement-step"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="m-0 font-mono text-meta text-muted" aria-live="polite">
          Measurement {clampedIndex + 1} of {rows.length} · {ready} filled in
        </p>
        {!isReadOnly && (
          <div className="hidden flex-wrap items-center gap-2 sm:flex">
            <Button size="small" data-testid="btn-open-pom-library-step" onPress={() => setLibraryDrawerOpen(true)}>
              <BookMarked className="size-4" aria-hidden />
              Insert from POM library
            </Button>
            <Button size="small" onPress={handleAddMeasurement}>
              <Plus className="size-4" aria-hidden />
              Add measurement
            </Button>
          </div>
        )}
      </div>

      {libraryStatus && (
        <p role="status" className="m-0 rounded-card bg-wash px-4 py-2.5 text-compact text-text">
          {libraryStatus}
        </p>
      )}

      <div className="grid gap-6 sm:gap-8 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
        <MeasurementCard
          key={current.id}
          ref={headingRef}
          pom={current}
          sizes={project.sizeSystem.sizes}
          isReadOnly={isReadOnly}
          actorId={actorId}
          focusRequest={cardFocusRequest?.pomId === current.id ? cardFocusRequest : null}
          onDelete={rows.length > 1 ? handleRequestDeleteCurrent : undefined}
          onSaveToLibrary={() => void handleSaveCurrentToLibrary()}
          onDetachFromLibrary={handleDetachCurrentFromLibrary}
          savingToLibrary={savingToLibrary}
          onChange={(next) => {
            const updated = applyPomUpdate(project, current.id, () => next, actorId, new Date().toISOString());
            if (updated !== project) onChangeProjectDraft(updated);
          }}
        />
        <MeasurementDiagramPanel
          project={project}
          rows={rows}
          activePom={current}
          isReadOnly={isReadOnly}
          onSelectPom={(pomId) => {
            const targetIdx = rows.findIndex((r) => r.id === pomId);
            if (targetIdx >= 0) go(targetIdx);
          }}
          onChangeProjectDraft={onChangeProjectDraft}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        {clampedIndex > 0 ? <Button onPress={() => go(clampedIndex - 1)}>← Back</Button> : <span />}
        <div className="flex flex-wrap items-center gap-2">
          {!isReadOnly && (
            <div className="flex flex-wrap items-center gap-2 sm:hidden">
              <Button
                size="small"
                data-testid="btn-open-pom-library-step-mobile"
                onPress={() => setLibraryDrawerOpen(true)}
              >
                <BookMarked className="size-4" aria-hidden />
                Insert from POM library
              </Button>
              <Button size="small" onPress={handleAddMeasurement}>
                <Plus className="size-4" aria-hidden />
                Add measurement
              </Button>
            </div>
          )}
          {clampedIndex < rows.length - 1 ? (
            <Button onPress={() => go(clampedIndex + 1)}>Next measurement →</Button>
          ) : (
            <p className="m-0 text-label font-semibold text-accent" data-testid="measurements-last-done">
              {ready === rows.length ? 'All measurements filled in' : 'Last measurement'}
            </p>
          )}
        </div>
      </div>

      <details className="group rounded-card bg-wash" onToggle={(event) => setAllListOpen(event.currentTarget.open)}>
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between rounded-card px-4 font-semibold outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus [&::-webkit-details-marker]:hidden">
          All measurements ({rows.length})
          <span aria-hidden className="transition-transform duration-(--ui) ease-ui group-open:rotate-180">
            ▾
          </span>
        </summary>
        {allListOpen && (
          <ol className="flex flex-col gap-1 px-2 pb-2">
            {rows.map((row, rowIndex) => (
              <li key={row.id}>
                <button
                  type="button"
                  aria-current={rowIndex === clampedIndex ? 'step' : undefined}
                  onClick={() => go(rowIndex)}
                  className="flex min-h-11 w-full items-center justify-between gap-3 rounded-button px-3 text-left outline-hidden hover:bg-raised focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus aria-[current=step]:bg-raised aria-[current=step]:font-semibold"
                >
                  <span className="[overflow-wrap:anywhere]" dir="auto">
                    {row.name}
                  </span>
                  <span className="shrink-0 text-label text-muted">
                    {isMeasurementFilled(row) ? 'Filled in' : 'To fill in'}
                  </span>
                </button>
              </li>
            ))}
          </ol>
        )}
      </details>

      {onOpenExpert && (
        <p className="text-label text-muted">
          Prefer a spreadsheet grid for grading formulas or bulk checks?{' '}
          <button
            type="button"
            onClick={onOpenExpert}
            className="min-h-11 font-semibold text-text underline underline-offset-4 outline-hidden focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-focus"
          >
            Switch to Table view
          </button>
          .
        </p>
      )}

      {removalPlan && (
        <MeasurementRemovalDialog
          plan={removalPlan}
          onClose={() => setRemovePomId(null)}
          onRemove={handleConfirmDelete}
          onEditFormula={() => {
            setRemovePomId(null);
            onOpenExpert?.();
          }}
        />
      )}

      {libraryDrawerOpen && (
        <PomLibraryDrawer
          isOpen={libraryDrawerOpen}
          project={project}
          isReadOnly={isReadOnly}
          actorId={actorId}
          onChange={(next, insertedPomId) => {
            onChangeProjectDraft(next);
            if (insertedPomId) {
              const sortedNext = next.pointsOfMeasure.toSorted((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
              const targetIdx = sortedNext.findIndex((p) => p.id === insertedPomId);
              if (targetIdx >= 0) {
                setIndex(targetIdx);
                setMoved(true);
              }
            }
          }}
          onReloadProject={onReloadProject}
          onAnnouncement={setLibraryStatus}
          onClose={() => setLibraryDrawerOpen(false)}
        />
      )}
    </div>
  );
}
