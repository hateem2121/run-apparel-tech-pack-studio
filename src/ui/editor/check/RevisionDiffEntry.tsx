import type { FieldChangeEntry } from '../../../domain/submissionComparisonEngine';
import { StatusChip } from '../../components/StatusChip';
import { COMPARE_VIEW } from '../../copy/terms';
import {
  CHANGE_KIND_LABELS,
  COMPARISON_SECTION_LABELS,
  changeKindTone,
  formatCompareFieldLabel,
  formatCompareValue,
} from './compareHelpers';

interface RevisionDiffEntryProps {
  entry: FieldChangeEntry;
  layout: 'detailed' | 'compact';
  fromLabel?: string;
  toLabel?: string;
}

/**
 * Shared semantic diff item used in CompareVersionsPanel ("detailed") and the
 * rollback preview dialog in CheckAndSendPage ("compact"). Pairs explicit <dl>
 * before/after labels with <del> and <ins> semantics for assistive technology.
 */
export function RevisionDiffEntry({
  entry,
  layout,
  fromLabel = COMPARE_VIEW.beforeLabel,
  toLabel = COMPARE_VIEW.afterLabel,
}: RevisionDiffEntryProps) {
  const previousText = formatCompareValue(entry.fieldPath, entry.previousValue, entry.previousUnit);
  const currentText =
    entry.changeKind === 'removed'
      ? 'Removed'
      : formatCompareValue(entry.fieldPath, entry.currentValue, entry.currentUnit);
  const isRemovedOrModified = entry.changeKind === 'modified' || entry.changeKind === 'removed';
  const isAddedOrModified = entry.changeKind === 'modified' || entry.changeKind === 'added';

  if (layout === 'compact') {
    return (
      <li className="flex flex-col gap-1.5 rounded-card bg-wash p-3 [overflow-wrap:anywhere]">
        <div className="flex flex-wrap items-center gap-2">
          <StatusChip tone={changeKindTone(entry.changeKind)}>{CHANGE_KIND_LABELS[entry.changeKind]}</StatusChip>
          {entry.unitMismatchWarning && <StatusChip tone="warning">{COMPARE_VIEW.unitChanged}</StatusChip>}
          <span className="text-label font-semibold text-text">
            {entry.entityCode ? `${entry.entityCode} · ` : ''}
            {entry.entityLabel}
          </span>
        </div>
        <span className="text-meta text-muted">{formatCompareFieldLabel(entry.fieldPath)}</span>
        <dl className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
          <div className="min-w-0">
            <dt className="text-meta text-muted">{fromLabel}</dt>
            <dd className="whitespace-pre-line font-mono text-meta text-text tabular-nums">
              {isRemovedOrModified ? <del className="text-muted line-through">{previousText}</del> : previousText}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-meta text-muted">{toLabel}</dt>
            <dd className="whitespace-pre-line font-mono text-meta font-semibold text-text tabular-nums">
              {isAddedOrModified ? <ins className="no-underline">{currentText}</ins> : currentText}
            </dd>
          </div>
        </dl>
      </li>
    );
  }

  return (
    <li className="grid min-w-0 grid-cols-1 gap-4 rounded-card bg-raised p-4 [overflow-wrap:anywhere] lg:grid-cols-3 lg:items-start">
      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <StatusChip tone={changeKindTone(entry.changeKind)}>{CHANGE_KIND_LABELS[entry.changeKind]}</StatusChip>
          {entry.unitMismatchWarning && <StatusChip tone="warning">{COMPARE_VIEW.unitChanged}</StatusChip>}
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
            {isRemovedOrModified ? <del className="text-muted line-through">{previousText}</del> : previousText}
          </dd>
        </div>
        <div className="min-w-0 rounded-card bg-wash p-3">
          <dt className="text-meta text-muted">{toLabel}</dt>
          <dd className="mt-1 whitespace-pre-line font-mono text-label font-semibold text-text tabular-nums">
            {isAddedOrModified ? <ins className="no-underline">{currentText}</ins> : currentText}
          </dd>
        </div>
      </dl>
    </li>
  );
}
