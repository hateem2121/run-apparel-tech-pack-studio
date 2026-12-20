import { ArrowLeftRight } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type {
  DrawingSideBySideComparison,
  FieldChangeEntry,
  SubmissionComparisonReport,
} from '../../../domain/submissionComparisonEngine';
import type { EnrichedSubmissionSummary } from '../../../domain/submissionWorkflowSchemas';
import { techPackApiClient } from '../../../services/apiClient';
import { Button } from '../../components/Button';
import { DrawingPreviewSurface } from '../../components/DrawingPreviewSurface';
import { Select, SelectItem } from '../../components/Select';
import { StatusChip } from '../../components/StatusChip';
import { COMPARE_VIEW } from '../../copy/terms';
import {
  CHANGE_KIND_LABELS,
  COMPARISON_SECTION_GROUPS,
  COMPARISON_SECTION_LABELS,
  changeKindTone,
  formatCompareFieldLabel,
  formatCompareValue,
} from './compareHelpers';

export interface CompareVersionsPanelProps {
  submissions: EnrichedSubmissionSummary[];
  initialBaseId?: string;
  initialTargetId?: string;
  panelId?: string;
  onClose?: () => void;
}

function DrawingPreviewCard({
  drawing,
  label,
}: {
  drawing: DrawingSideBySideComparison['baseDrawing'];
  label: string;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <figure className="flex min-w-0 flex-col gap-2 rounded-card bg-raised p-4">
      <figcaption className="text-label font-semibold text-text">{label}</figcaption>
      {drawing?.svgPayload && !failed && (
        <DrawingPreviewSurface
          svg={drawing.svgPayload}
          alt={`${drawing.title}, ${label}`}
          decoding="async"
          loading="lazy"
          onError={() => setFailed(true)}
          data-testid="compare-svg-preview"
          className="aspect-5/3 w-full rounded-chip"
          imgClassName="h-full w-full object-contain"
        />
      )}
      {drawing ? (
        <>
          {(!drawing.svgPayload || failed) && (
            <p className="text-label text-muted">{COMPARE_VIEW.drawingUnavailable}</p>
          )}
          <p className="text-label text-muted">
            {drawing.vectorObjectsCount} {drawing.vectorObjectsCount === 1 ? 'object' : 'objects'}
            {' · '}
            {drawing.annotationsCount} {drawing.annotationsCount === 1 ? 'pin' : 'pins'}
          </p>
        </>
      ) : (
        <p className="text-label text-muted">{COMPARE_VIEW.noDrawing}</p>
      )}
    </figure>
  );
}

/**
 * Compare two submitted rounds side by side (Plan 4, Task 3).
 * Built on Paper & Ink building blocks: zero nested borders, 44px controls,
 * and changes grouped under the shared seven step names.
 */
export function CompareVersionsPanel({
  submissions,
  initialBaseId,
  initialTargetId,
  panelId,
  onClose,
}: CompareVersionsPanelProps) {
  const sorted = submissions.toSorted((a, b) => a.submissionSequence - b.submissionSequence);
  const [targetId, setTargetId] = useState(initialTargetId || sorted.at(-1)?.id || '');
  const targetIndex = sorted.findIndex((s) => s.id === targetId);
  const [baseId, setBaseId] = useState(initialBaseId ?? (sorted[targetIndex - 1] ?? sorted[targetIndex + 1])?.id ?? '');
  const [activeSection, setActiveSection] = useState<FieldChangeEntry['section'] | 'all'>('all');
  const [result, setResult] = useState<{
    requestKey: string;
    report: SubmissionComparisonReport | null;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (panelId) headingRef.current?.focus({ preventScroll: true });
  }, [panelId]);

  const sameSubmission = Boolean(baseId && baseId === targetId);
  const canCompare = Boolean(baseId && targetId && !sameSubmission);
  const requestKey = JSON.stringify([baseId, targetId, attempt]);

  useEffect(() => {
    if (!canCompare) return;
    let current = true;
    techPackApiClient.compareSubmissions(baseId, targetId).then(
      ({ comparison }) => {
        if (current) setResult({ requestKey, report: comparison });
      },
      () => {
        if (current) setResult({ requestKey, report: null });
      },
    );
    return () => {
      current = false;
    };
  }, [baseId, canCompare, requestKey, targetId]);

  const currentResult = canCompare && result?.requestKey === requestKey ? result : null;
  const report = currentResult?.report;
  const isLoading = canCompare && !currentResult;
  const filteredEntries =
    report?.changes.filter((entry) => activeSection === 'all' || entry.section === activeSection) ?? [];
  const drawings =
    report?.drawingComparisons.filter(
      (drawing) => activeSection === 'drawings' || (activeSection === 'all' && drawing.changeKind !== 'unchanged'),
    ) ?? [];

  const fromLabel = report ? `Submission #${report.baseSubmissionSequence}` : '';
  const toLabel = report ? `Submission #${report.targetSubmissionSequence}` : '';

  const changePair = (nextBase: string, nextTarget: string) => {
    setBaseId(nextBase);
    setTargetId(nextTarget);
    setAttempt((n) => n + 1);
  };

  return (
    <section
      id={panelId}
      aria-label={COMPARE_VIEW.title}
      data-testid="submission-comparison-view"
      className="@container flex min-w-0 flex-col gap-6 rounded-panel bg-surface p-5 font-display text-body text-text sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h3
            ref={headingRef}
            tabIndex={panelId ? -1 : undefined}
            className="scroll-mt-24 text-heading font-bold text-text outline-hidden"
          >
            {COMPARE_VIEW.title}
          </h3>
          <p className="text-label text-muted">{COMPARE_VIEW.help}</p>
        </div>
        {onClose && (
          <Button size="small" onPress={onClose}>
            {COMPARE_VIEW.close}
          </Button>
        )}
      </div>

      {/* Round pickers + swap */}
      <div className="grid min-w-0 grid-cols-1 items-end gap-4 rounded-card bg-wash p-4 @[46rem]:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
        <div className="min-w-0">
          <Select
            label={COMPARE_VIEW.compareFrom}
            value={baseId || null}
            onChange={(key) => key && changePair(String(key), targetId)}
          >
            {sorted.map((sub) => (
              <SelectItem key={sub.id} id={sub.id}>
                {`Submission #${sub.submissionSequence} · Rev ${sub.submittedRevision}`}
              </SelectItem>
            ))}
          </Select>
        </div>
        <div className="flex @[46rem]:justify-center">
          <Button size="small" isDisabled={!canCompare} onPress={() => changePair(targetId, baseId)}>
            <ArrowLeftRight aria-hidden className="size-4" />
            {COMPARE_VIEW.swap}
          </Button>
        </div>
        <div className="min-w-0">
          <Select
            label={COMPARE_VIEW.compareTo}
            value={targetId || null}
            onChange={(key) => key && changePair(baseId, String(key))}
          >
            {sorted.map((sub) => (
              <SelectItem key={sub.id} id={sub.id}>
                {`Submission #${sub.submissionSequence} · Rev ${sub.submittedRevision}`}
              </SelectItem>
            ))}
          </Select>
        </div>
      </div>

      <p className="text-label text-muted" role="status" aria-live="polite">
        {sameSubmission && COMPARE_VIEW.chooseTwo}
        {isLoading && COMPARE_VIEW.loading}
        {report && (
          <>
            {report.summaryCounts.totalChanges === 1 ? '1 change' : `${report.summaryCounts.totalChanges} changes`}
            {' · '}
            {report.summaryCounts.added} added, {report.summaryCounts.modified} changed, {report.summaryCounts.removed}{' '}
            removed
          </>
        )}
      </p>

      {currentResult && !report && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-card bg-wash p-4">
          <p className="text-label text-danger">{COMPARE_VIEW.loadFailed}</p>
          <Button size="small" onPress={() => setAttempt((n) => n + 1)}>
            {COMPARE_VIEW.tryAgain}
          </Button>
        </div>
      )}

      {report && (
        <div className="flex min-w-0 flex-col gap-5">
          {report.isIdenticalTechnicalContent && (
            <p data-testid="unchanged-resubmission-warning" className="rounded-card bg-wash p-4 text-label text-text">
              {COMPARE_VIEW.noChanges}
            </p>
          )}

          {report.changes.some((entry) => entry.unitMismatchWarning) && (
            <p data-testid="unit-mismatch-warning" className="rounded-card bg-wash p-4 text-label text-text">
              {COMPARE_VIEW.unitMismatch}
            </p>
          )}

          <div className="max-w-md">
            <Select
              label={COMPARE_VIEW.showChangesIn}
              value={activeSection}
              onChange={(key) => key && setActiveSection(String(key) as FieldChangeEntry['section'] | 'all')}
            >
              <SelectItem id="all">{`${COMPARE_VIEW.allSections} (${report.summaryCounts.totalChanges})`}</SelectItem>
              {COMPARISON_SECTION_GROUPS.flatMap((group) =>
                group.items.map(({ value: section, label }) => (
                  <SelectItem key={section} id={section}>
                    {`${group.name} — ${label} (${report.summaryCounts.bySection[section] ?? 0})`}
                  </SelectItem>
                )),
              )}
            </Select>
          </div>

          {filteredEntries.length > 0 ? (
            <ul aria-label="Changed details" className="flex flex-col gap-3">
              {(() => {
                const seenCounts = new Map<string, number>();
                return filteredEntries.map((entry) => {
                  const baseKey = `${entry.section}-${entry.entityId}-${entry.fieldPath}`;
                  const occurrence = seenCounts.get(baseKey) ?? 0;
                  seenCounts.set(baseKey, occurrence + 1);
                  const entryKey = occurrence === 0 ? baseKey : `${baseKey}-${occurrence}`;
                  return (
                    <li
                      key={entryKey}
                      className="grid min-w-0 grid-cols-1 gap-4 rounded-card bg-raised p-4 [overflow-wrap:anywhere] lg:grid-cols-3 lg:items-start"
                    >
                      <div className="flex min-w-0 flex-col gap-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusChip tone={changeKindTone(entry.changeKind)}>
                            {CHANGE_KIND_LABELS[entry.changeKind]}
                          </StatusChip>
                          {entry.unitMismatchWarning && (
                            <StatusChip tone="warning">{COMPARE_VIEW.unitChanged}</StatusChip>
                          )}
                        </div>
                        <p className="text-label text-muted">{COMPARISON_SECTION_LABELS[entry.section]}</p>
                        <p className="font-semibold text-text">
                          {entry.entityCode ? `${entry.entityCode} · ` : ''}
                          {entry.entityLabel}
                        </p>
                        <p className="text-label text-text">{formatCompareFieldLabel(entry.fieldPath)}</p>
                      </div>

                      <dl className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:col-span-2">
                        <div className="min-w-0 rounded-card bg-surface p-3">
                          <dt className="text-meta text-muted">{fromLabel}</dt>
                          <dd className="mt-1 whitespace-pre-line font-mono text-label text-text tabular-nums">
                            {formatCompareValue(entry.fieldPath, entry.previousValue, entry.previousUnit)}
                          </dd>
                        </div>
                        <div className="min-w-0 rounded-card bg-wash p-3">
                          <dt className="text-meta text-muted">{toLabel}</dt>
                          <dd className="mt-1 whitespace-pre-line font-mono text-label font-semibold text-text tabular-nums">
                            {formatCompareValue(entry.fieldPath, entry.currentValue, entry.currentUnit)}
                          </dd>
                        </div>
                      </dl>
                    </li>
                  );
                });
              })()}
            </ul>
          ) : (
            activeSection !== 'all' && <p className="text-label text-muted">{COMPARE_VIEW.noSectionChanges}</p>
          )}

          {drawings.length > 0 && (
            <div className="flex flex-col gap-4">
              <h4 className="text-subhead font-bold text-text">{COMPARE_VIEW.drawingsHeading}</h4>
              {drawings.map((drawing) => (
                <div
                  key={`${requestKey}-${drawing.drawingId}`}
                  className="flex min-w-0 flex-col gap-3 rounded-card bg-wash p-4 [overflow-wrap:anywhere]"
                >
                  <div className="flex flex-wrap items-center gap-3">
                    <h5 className="font-semibold text-text">{drawing.title}</h5>
                    <StatusChip tone={changeKindTone(drawing.changeKind)}>
                      {CHANGE_KIND_LABELS[drawing.changeKind]}
                    </StatusChip>
                  </div>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <DrawingPreviewCard drawing={drawing.baseDrawing} label={fromLabel} />
                    <DrawingPreviewCard drawing={drawing.targetDrawing} label={toLabel} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
