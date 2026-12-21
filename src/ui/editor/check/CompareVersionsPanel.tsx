import { ArrowLeftRight } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ProjectRevisionSummary } from '../../../domain/schemas';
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
  projectId?: string;
  workingDraft?: {
    revisionNumber: number;
    revisionLabel: string;
  };
  revisions?: ProjectRevisionSummary[];
  initialBaseId?: string;
  initialTargetId?: string;
  initialBaseRef?: string;
  initialTargetRef?: string;
  panelId?: string;
  onClose?: () => void;
}

interface ComparableVersionOption {
  ref: string;
  label: string;
  shortLabel: string;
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
 * Compare any two versions side by side (working draft, saved revisions, or formal submissions).
 * Built on Paper & Ink building blocks: zero nested borders, 44px controls,
 * and changes grouped under the shared seven step names.
 */
export function CompareVersionsPanel({
  submissions,
  projectId,
  workingDraft,
  revisions = [],
  initialBaseId,
  initialTargetId,
  initialBaseRef,
  initialTargetRef,
  panelId,
  onClose,
}: CompareVersionsPanelProps) {
  const isUnifiedMode = Boolean(projectId);
  const sortedSubmissions = useMemo(
    () => submissions.toSorted((a, b) => a.submissionSequence - b.submissionSequence),
    [submissions],
  );
  const sortedRevisions = useMemo(() => revisions.toSorted((a, b) => b.revisionNumber - a.revisionNumber), [revisions]);

  const versionOptions = useMemo<ComparableVersionOption[]>(() => {
    if (!isUnifiedMode) {
      return sortedSubmissions.map((sub) => ({
        ref: sub.id,
        label: `Submission #${sub.submissionSequence} · Rev ${sub.submittedRevision}`,
        shortLabel: `Submission #${sub.submissionSequence}`,
      }));
    }

    const opts: ComparableVersionOption[] = [];
    if (workingDraft) {
      opts.push({
        ref: 'draft',
        label: `${COMPARE_VIEW.workingDraft} (Rev #${workingDraft.revisionNumber})`,
        shortLabel: COMPARE_VIEW.workingDraft,
      });
    }
    for (const rev of sortedRevisions) {
      const noteSuffix = rev.revisionNotes?.trim() ? ` · ${rev.revisionNotes.trim()}` : '';
      opts.push({
        ref: `revision:${rev.id}`,
        label: `${rev.revisionLabel} (Rev #${rev.revisionNumber})${noteSuffix}`,
        shortLabel: `${rev.revisionLabel} (Rev #${rev.revisionNumber})`,
      });
    }
    for (const sub of sortedSubmissions.toReversed()) {
      opts.push({
        ref: `submission:${sub.id}`,
        label: `Submission #${sub.submissionSequence} · Rev ${sub.submittedRevision}`,
        shortLabel: `Submission #${sub.submissionSequence}`,
      });
    }
    return opts;
  }, [isUnifiedMode, sortedRevisions, sortedSubmissions, workingDraft]);

  const defaultPair = useMemo(() => {
    if (!isUnifiedMode) {
      const tId = initialTargetId || sortedSubmissions.at(-1)?.id || '';
      const tIdx = sortedSubmissions.findIndex((s) => s.id === tId);
      const bId = initialBaseId ?? (sortedSubmissions[tIdx - 1] ?? sortedSubmissions[tIdx + 1])?.id ?? '';
      return { base: bId, target: tId };
    }

    if (initialBaseRef && initialTargetRef) {
      return { base: initialBaseRef, target: initialTargetRef };
    }

    // Preserve submission-to-submission default when two or more submissions exist
    if (sortedSubmissions.length >= 2) {
      const prevSub = sortedSubmissions.at(-2);
      const latestSub = sortedSubmissions.at(-1);
      return {
        base: initialBaseRef ?? (prevSub ? `submission:${prevSub.id}` : (versionOptions[1]?.ref ?? '')),
        target: initialTargetRef ?? (latestSub ? `submission:${latestSub.id}` : (versionOptions[0]?.ref ?? '')),
      };
    }

    // Otherwise compare the most recent saved revision (or single submission) against the working draft
    const fallbackTarget = workingDraft ? 'draft' : (versionOptions[0]?.ref ?? '');
    const fallbackBase = versionOptions.find((opt) => opt.ref !== fallbackTarget)?.ref ?? '';
    return {
      base: initialBaseRef ?? fallbackBase,
      target: initialTargetRef ?? fallbackTarget,
    };
  }, [
    initialBaseId,
    initialBaseRef,
    initialTargetId,
    initialTargetRef,
    isUnifiedMode,
    sortedSubmissions,
    versionOptions,
    workingDraft,
  ]);

  const [baseRef, setBaseRef] = useState(defaultPair.base);
  const [targetRef, setTargetRef] = useState(defaultPair.target);
  const [activeSection, setActiveSection] = useState<FieldChangeEntry['section'] | 'all'>('all');
  const [result, setResult] = useState<{
    requestKey: string;
    report: SubmissionComparisonReport | null;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (initialBaseRef && initialTargetRef) {
      setBaseRef(initialBaseRef);
      setTargetRef(initialTargetRef);
      setAttempt((n) => n + 1);
    }
  }, [initialBaseRef, initialTargetRef]);

  useEffect(() => {
    if (!baseRef && defaultPair.base) setBaseRef(defaultPair.base);
    if (!targetRef && defaultPair.target) setTargetRef(defaultPair.target);
  }, [baseRef, defaultPair.base, defaultPair.target, targetRef]);

  useEffect(() => {
    if (panelId) headingRef.current?.focus({ preventScroll: true });
  }, [panelId]);

  const sameVersion = Boolean(baseRef && baseRef === targetRef);
  const canCompare = Boolean(baseRef && targetRef && !sameVersion);
  const requestKey = JSON.stringify([projectId ?? 'submissions', baseRef, targetRef, attempt]);

  useEffect(() => {
    if (!canCompare) return;
    let current = true;
    const request = projectId
      ? techPackApiClient.compareProjectVersions(projectId, baseRef, targetRef)
      : techPackApiClient.compareSubmissions(baseRef, targetRef);

    request.then(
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
  }, [baseRef, canCompare, projectId, requestKey, targetRef]);

  const currentResult = canCompare && result?.requestKey === requestKey ? result : null;
  const report = currentResult?.report;
  const isLoading = canCompare && !currentResult;
  const filteredEntries =
    report?.changes.filter((entry) => activeSection === 'all' || entry.section === activeSection) ?? [];
  const drawings =
    report?.drawingComparisons.filter(
      (drawing) => activeSection === 'drawings' || (activeSection === 'all' && drawing.changeKind !== 'unchanged'),
    ) ?? [];

  const optionByRef = useMemo(() => new Map(versionOptions.map((opt) => [opt.ref, opt])), [versionOptions]);
  const fromShort =
    optionByRef.get(baseRef)?.shortLabel ??
    (report && report.baseSubmissionSequence > 0 ? `Submission #${report.baseSubmissionSequence}` : '');
  const toShort =
    optionByRef.get(targetRef)?.shortLabel ??
    (report && report.targetSubmissionSequence > 0 ? `Submission #${report.targetSubmissionSequence}` : '');
  const fromLabel = fromShort ? `${COMPARE_VIEW.beforeLabel} (${fromShort})` : COMPARE_VIEW.beforeLabel;
  const toLabel = toShort ? `${COMPARE_VIEW.afterLabel} (${toShort})` : COMPARE_VIEW.afterLabel;

  const changePair = (nextBase: string, nextTarget: string) => {
    setBaseRef(nextBase);
    setTargetRef(nextTarget);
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

      {/* Version pickers + swap */}
      <div className="grid min-w-0 grid-cols-1 items-end gap-4 rounded-card bg-wash p-4 @[46rem]:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
        <div className="min-w-0">
          <Select
            label={COMPARE_VIEW.compareFrom}
            value={baseRef || null}
            onChange={(key) => key && changePair(String(key), targetRef)}
          >
            {versionOptions.map((opt) => (
              <SelectItem key={opt.ref} id={opt.ref}>
                {opt.label}
              </SelectItem>
            ))}
          </Select>
        </div>
        <div className="flex @[46rem]:justify-center">
          <Button size="small" isDisabled={!canCompare} onPress={() => changePair(targetRef, baseRef)}>
            <ArrowLeftRight aria-hidden className="size-4" />
            {COMPARE_VIEW.swap}
          </Button>
        </div>
        <div className="min-w-0">
          <Select
            label={COMPARE_VIEW.compareTo}
            value={targetRef || null}
            onChange={(key) => key && changePair(baseRef, String(key))}
          >
            {versionOptions.map((opt) => (
              <SelectItem key={opt.ref} id={opt.ref}>
                {opt.label}
              </SelectItem>
            ))}
          </Select>
        </div>
      </div>

      <p className="text-label text-muted tabular-nums" role="status" aria-live="polite">
        {sameVersion && COMPARE_VIEW.chooseTwo}
        {isLoading && COMPARE_VIEW.loading}
        {report && (
          <>
            <span className="font-semibold text-text">
              {report.summaryCounts.totalChanges === 1 ? '1 change' : `${report.summaryCounts.totalChanges} changes`}
            </span>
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
                          <dd
                            className={`mt-1 whitespace-pre-line font-mono text-label tabular-nums ${
                              entry.changeKind === 'modified' || entry.changeKind === 'removed'
                                ? 'text-muted line-through'
                                : 'text-text'
                            }`}
                          >
                            {formatCompareValue(entry.fieldPath, entry.previousValue, entry.previousUnit)}
                          </dd>
                        </div>
                        <div className="min-w-0 rounded-card bg-wash p-3">
                          <dt className="text-meta text-muted">{toLabel}</dt>
                          <dd className="mt-1 whitespace-pre-line font-mono text-label font-semibold text-text tabular-nums">
                            {entry.changeKind === 'removed'
                              ? 'Removed'
                              : formatCompareValue(entry.fieldPath, entry.currentValue, entry.currentUnit)}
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
