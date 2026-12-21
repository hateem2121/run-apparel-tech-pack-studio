import { AlertTriangle, ChevronDown, ChevronRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  canApplyImportRow,
  type ImportRowActionDecision,
  type ReconciledImportRecord,
} from '../../../domain/importSchemas';
import { Button, ToggleButton } from '../../components/Button';
import { Menu, MenuItem } from '../../components/Menu';
import { Select, SelectItem } from '../../components/Select';
import { StatusChip } from '../../components/StatusChip';
import { importValueLabel, TARGET_DOMAIN_LABELS } from './importHelpers';
import {
  computeReviewFilterCounts,
  countBulkActionChanges,
  matchesReviewFilter,
  REVIEW_FILTER_OPTIONS,
  type ReviewBulkAction,
  type ReviewFilterKey,
  type ReviewSheetGroup,
} from './importReviewHelpers';

export type ImportReviewTableProps = {
  sheets: ReadonlyArray<ReviewSheetGroup>;
  baseSizeCode?: string;
  loading: boolean;
  getSheetOverrides(sheetId: string): Record<string, ImportRowActionDecision>;
  onRowActionChange(sheetId: string, recordIndex: number, action: ImportRowActionDecision): void;
  onBulkAction(action: ReviewBulkAction, sheetId?: string): void;
};

const BULK_ACTION_LABELS: ReadonlyArray<{ action: ReviewBulkAction; label: string }> = [
  { action: 'accept_all_valid', label: 'Accept all valid' },
  { action: 'skip_all_updates', label: 'Skip all updates' },
  { action: 'skip_all_warnings', label: 'Skip all warnings' },
  { action: 'reset_to_defaults', label: 'Reset to defaults' },
];

function rowKey(sheetId: string, recordIndex: number): string {
  return `${sheetId}:${recordIndex}`;
}

export function ImportReviewTable({
  sheets,
  baseSizeCode,
  loading,
  getSheetOverrides,
  onRowActionChange,
  onBulkAction,
}: ImportReviewTableProps) {
  const [activeFilter, setActiveFilter] = useState<ReviewFilterKey>('all');
  const [expandedRows, setExpandedRows] = useState<Record<string, boolean>>({});

  const isMultiSheet = sheets.length > 1 || Boolean(sheets[0]?.isMultiSheet);
  const filterCounts = useMemo(() => computeReviewFilterCounts(sheets), [sheets]);

  const handleSelectFilter = (nextFilter: ReviewFilterKey) => {
    setActiveFilter(nextFilter);
    if (nextFilter === 'needs_fixing' || nextFilter === 'warnings') {
      setExpandedRows((prev) => {
        const next = { ...prev };
        for (const sheet of sheets) {
          for (const rec of sheet.records) {
            if (
              (nextFilter === 'needs_fixing' && rec.validationErrors.length > 0) ||
              (nextFilter === 'warnings' && rec.validationWarnings.length > 0)
            ) {
              next[rowKey(sheet.sheetId, rec.recordIndex)] = true;
            }
          }
        }
        return next;
      });
    }
  };

  const toggleRowExpanded = (sheetId: string, recordIndex: number) => {
    const key = rowKey(sheetId, recordIndex);
    setExpandedRows((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const workbookBulkCounts = useMemo(() => {
    const totals: Record<ReviewBulkAction, number> = {
      accept_all_valid: 0,
      skip_all_updates: 0,
      skip_all_warnings: 0,
      reset_to_defaults: 0,
    };
    for (const sheet of sheets) {
      const overrides = getSheetOverrides(sheet.sheetId);
      for (const { action } of BULK_ACTION_LABELS) {
        totals[action] += countBulkActionChanges(sheet.records, overrides, action);
      }
    }
    return totals;
  }, [sheets, getSheetOverrides]);

  const filteredSheets = useMemo(
    () =>
      sheets.map((sheet) => ({
        ...sheet,
        filteredRecords: sheet.records.filter((rec) => matchesReviewFilter(rec, activeFilter)),
      })),
    [sheets, activeFilter],
  );

  const totalMatchingRows = filteredSheets.reduce((sum, s) => sum + s.filteredRecords.length, 0);
  const disabledWorkbookBulkKeys = BULK_ACTION_LABELS.filter(
    ({ action }) => loading || workbookBulkCounts[action] === 0,
  ).map(({ action }) => action);
  const allWorkbookBulkDisabled = disabledWorkbookBulkKeys.length === BULK_ACTION_LABELS.length;

  return (
    <div className="flex flex-col gap-3" data-testid="import-review-table">
      {/* Compact single-row filter and bulk-actions toolbar */}
      <div className="flex items-center justify-between gap-2" data-testid="review-toolbar">
        <fieldset
          aria-label="Filter rows"
          className="m-0 flex min-w-0 flex-1 flex-nowrap items-center gap-1 overflow-x-auto border-0 p-0"
          data-testid="review-filter-bar"
        >
          {REVIEW_FILTER_OPTIONS.map(({ key, label }) => {
            const count = filterCounts[key];
            const isSelected = activeFilter === key;
            return (
              <ToggleButton
                key={key}
                size="small"
                variant={isSelected ? 'quiet' : 'secondary'}
                isSelected={isSelected}
                onChange={() => handleSelectFilter(key)}
                className="shrink-0 px-2 data-selected:bg-btn-bg data-selected:text-btn-text data-selected:data-hovered:opacity-90"
                data-testid={`review-filter-${key}`}
              >
                {`${label} (${count})`}
              </ToggleButton>
            );
          })}
        </fieldset>

        <div className="shrink-0" data-testid="workbook-bulk-actions">
          <Menu
            label={isMultiSheet ? 'Bulk actions for all sheets' : 'Bulk actions'}
            disabledKeys={disabledWorkbookBulkKeys}
            onAction={(key) => onBulkAction(String(key) as ReviewBulkAction)}
            trigger={
              <Button
                size="small"
                variant="secondary"
                isDisabled={allWorkbookBulkDisabled}
                data-testid="workbook-bulk-actions-trigger"
              >
                Bulk actions
                <ChevronDown className="size-4" aria-hidden />
              </Button>
            }
          >
            {BULK_ACTION_LABELS.map(({ action, label }) => (
              <MenuItem key={action} id={action} data-testid={`bulk-action-all-${action}`}>
                {label}
              </MenuItem>
            ))}
          </Menu>
        </div>
      </div>

      {totalMatchingRows === 0 ? (
        <div className="flex flex-col items-start gap-3 rounded-card bg-surface p-5" data-testid="review-empty-filter">
          <p className="text-label text-muted">No rows match this filter.</p>
          <Button size="small" variant="secondary" onPress={() => handleSelectFilter('all')}>
            Show all rows
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {filteredSheets.map((sheet) => {
            if (activeFilter !== 'all' && sheet.filteredRecords.length === 0) {
              return null;
            }
            const sheetOverrides = getSheetOverrides(sheet.sheetId);
            const sheetWarningCount = sheet.records.filter((r) => r.validationWarnings.length > 0).length;
            const sheetErrorCount = sheet.records.filter((r) => r.validationErrors.length > 0).length;
            const disabledSheetBulkKeys = BULK_ACTION_LABELS.filter(
              ({ action }) => loading || countBulkActionChanges(sheet.records, sheetOverrides, action) === 0,
            ).map(({ action }) => action);
            const allSheetBulkDisabled = disabledSheetBulkKeys.length === BULK_ACTION_LABELS.length;

            const content = (
              <div className="overflow-hidden rounded-card bg-surface">
                {sheet.isMultiSheet && (
                  <div className="flex items-center justify-between gap-2 border-b border-line bg-wash/40 px-3 py-1">
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                      <h4 className="text-compact font-bold text-text [overflow-wrap:anywhere]">
                        {sheet.sheetName} · {TARGET_DOMAIN_LABELS[sheet.targetDomain]}
                      </h4>
                      <span className="font-mono text-meta text-muted">
                        {activeFilter === 'all'
                          ? `${sheet.records.length} ${sheet.records.length === 1 ? 'row' : 'rows'}`
                          : `${sheet.filteredRecords.length} of ${sheet.records.length} ${
                              sheet.records.length === 1 ? 'row' : 'rows'
                            }`}
                      </span>
                      {sheetErrorCount > 0 && (
                        <StatusChip tone="error">
                          {`${sheetErrorCount} ${sheetErrorCount === 1 ? 'error' : 'errors'}`}
                        </StatusChip>
                      )}
                      {sheetWarningCount > 0 && (
                        <StatusChip tone="warning">
                          {`${sheetWarningCount} ${sheetWarningCount === 1 ? 'warning' : 'warnings'}`}
                        </StatusChip>
                      )}
                    </div>
                    <div className="shrink-0" data-testid={`sheet-bulk-actions-${sheet.sheetId}`}>
                      <Menu
                        label={`Bulk actions for ${sheet.sheetName}`}
                        disabledKeys={disabledSheetBulkKeys}
                        onAction={(key) => onBulkAction(String(key) as ReviewBulkAction, sheet.sheetId)}
                        trigger={
                          <Button
                            size="small"
                            variant="quiet"
                            isDisabled={allSheetBulkDisabled}
                            aria-label={`Actions for ${sheet.sheetName}`}
                            data-testid={`sheet-bulk-actions-trigger-${sheet.sheetId}`}
                          >
                            Actions
                            <ChevronDown className="size-4" aria-hidden />
                          </Button>
                        }
                      >
                        {BULK_ACTION_LABELS.map(({ action, label }) => (
                          <MenuItem
                            key={action}
                            id={action}
                            data-testid={`bulk-action-sheet-${sheet.sheetId}-${action}`}
                          >
                            {label}
                          </MenuItem>
                        ))}
                      </Menu>
                    </div>
                  </div>
                )}

                {/* Column header on medium+ viewports */}
                <div
                  aria-hidden="true"
                  className="hidden border-b border-line bg-wash/60 px-3 py-2 text-meta font-semibold text-muted md:grid md:grid-cols-[minmax(0,1fr)_11.5rem_14rem] md:items-center md:gap-3"
                >
                  <span>Row</span>
                  <span>Status</span>
                  <span>Action</span>
                </div>

                <ul className="divide-y divide-line">
                  {sheet.filteredRecords.map((rec) => {
                    const effectiveAction = sheetOverrides[String(rec.recordIndex)] ?? rec.userSelectedAction;
                    const isExpanded = Boolean(expandedRows[rowKey(sheet.sheetId, rec.recordIndex)]);
                    return (
                      <ReviewTableRow
                        key={`${sheet.sheetId}-${rec.recordIndex}`}
                        sheetId={sheet.sheetId}
                        isMultiSheet={sheet.isMultiSheet}
                        rec={rec}
                        baseSizeCode={baseSizeCode}
                        effectiveAction={effectiveAction}
                        isExpanded={isExpanded}
                        loading={loading}
                        onToggleExpand={() => toggleRowExpanded(sheet.sheetId, rec.recordIndex)}
                        onActionChange={(action) => onRowActionChange(sheet.sheetId, rec.recordIndex, action)}
                      />
                    );
                  })}
                </ul>
              </div>
            );

            if (sheet.isMultiSheet) {
              return (
                <section
                  key={sheet.sheetId}
                  data-testid={`batch-sheet-preview-${sheet.sheetId}`}
                  className="flex flex-col gap-2"
                >
                  {content}
                </section>
              );
            }

            return <div key={sheet.sheetId}>{content}</div>;
          })}
        </div>
      )}
    </div>
  );
}

type ReviewTableRowProps = {
  sheetId: string;
  isMultiSheet: boolean;
  rec: ReconciledImportRecord;
  baseSizeCode?: string;
  effectiveAction: ImportRowActionDecision;
  isExpanded: boolean;
  loading: boolean;
  onToggleExpand(): void;
  onActionChange(action: ImportRowActionDecision): void;
};

function ReviewTableRow({
  sheetId,
  isMultiSheet,
  rec,
  baseSizeCode,
  effectiveAction,
  isExpanded,
  loading,
  onToggleExpand,
  onActionChange,
}: ReviewTableRowProps) {
  const baseDiff = rec.fieldDiffs.find((f) => f.fieldKey === 'baseSizeValue');
  const visibleFields = rec.fieldDiffs.filter(
    (field) =>
      (effectiveAction !== 'create_custom_field' || field.customField) &&
      (field.fieldKey !== `size:${baseSizeCode}` ||
        !baseDiff ||
        field.provenance.sourceCellOrRange !== baseDiff.provenance.sourceCellOrRange ||
        field.incomingNormalizedValue !== baseDiff.incomingNormalizedValue),
  );

  const rowTestId = isMultiSheet
    ? `reconciled-record-${sheetId}-${rec.recordIndex}`
    : `reconciled-record-${rec.recordIndex}`;
  const detailId = `review-detail-${sheetId}-${rec.recordIndex}`;

  const statusTone = rec.validationErrors.length > 0 ? 'error' : rec.existingEntityId ? 'warning' : 'done';
  const statusLabel =
    rec.validationErrors.length > 0 ? 'Needs fixing' : rec.existingEntityId ? 'Updates existing' : 'New row';

  return (
    <li data-testid={rowTestId} className="flex flex-col bg-surface">
      <div className="flex flex-col gap-2 p-3 md:grid md:grid-cols-[minmax(0,1fr)_11.5rem_14rem] md:items-center md:gap-3">
        {/* Identity + expand trigger */}
        <div className="flex min-w-0 items-start gap-2">
          <Button
            variant="quiet"
            size="small"
            isExpanded={isExpanded}
            aria-controls={detailId}
            aria-label={`${isExpanded ? 'Hide' : 'Show'} details for ${rec.entityKeyCode}`}
            onPress={onToggleExpand}
            className="shrink-0 px-2"
            data-testid={`toggle-details-${isMultiSheet ? `${sheetId}-` : ''}${rec.recordIndex}`}
          >
            {isExpanded ? (
              <ChevronDown className="size-4" aria-hidden />
            ) : (
              <ChevronRight className="size-4" aria-hidden />
            )}
          </Button>
          <div className="min-w-0 flex-1">
            <p className="text-label font-semibold text-text [overflow-wrap:anywhere]">
              <span className="font-mono">{rec.entityKeyCode}</span>{' '}
              <span className="font-normal">{rec.entityDisplayName}</span>
            </p>
            <p className="font-mono text-meta text-muted [overflow-wrap:anywhere]">{rec.sourceLocationLabel}</p>
          </div>
        </div>

        {/* Status chip & warning badge */}
        <div className="flex flex-wrap items-center gap-1.5 pl-11 md:pl-0">
          <StatusChip tone={statusTone}>{statusLabel}</StatusChip>
          {rec.validationWarnings.length > 0 && (
            <StatusChip tone="warning">
              {`${rec.validationWarnings.length} ${rec.validationWarnings.length === 1 ? 'warning' : 'warnings'}`}
            </StatusChip>
          )}
        </div>

        {/* Action selector */}
        <div className="min-w-0 pl-11 md:pl-0">
          <Select
            hideLabel
            compact
            label={`What should happen for ${rec.entityKeyCode}?`}
            value={effectiveAction}
            isDisabled={loading || rec.validationErrors.length > 0}
            onChange={(key) => {
              if (key === null) return;
              onActionChange(String(key) as ImportRowActionDecision);
            }}
          >
            {!rec.extraFieldsOnly && !rec.existingEntityId && <SelectItem id="add_new">Add as a new row</SelectItem>}
            {!rec.extraFieldsOnly && rec.existingEntityId && (
              <SelectItem id="update_existing">Update this row</SelectItem>
            )}
            <SelectItem id="keep_existing_skip">Skip this row</SelectItem>
            {canApplyImportRow(rec, 'create_custom_field') && (
              <SelectItem id="create_custom_field">Only save extra fields</SelectItem>
            )}
            <SelectItem id="reject_invalid">Leave out</SelectItem>
          </Select>
        </div>
      </div>

      {/* Inline expandable detail panel */}
      {isExpanded && (
        <div
          id={detailId}
          data-testid={`record-details-${isMultiSheet ? `${sheetId}-` : ''}${rec.recordIndex}`}
          className="flex flex-col gap-3 bg-raised/60 px-4 py-3"
        >
          {rec.validationErrors.length > 0 && (
            <div className="flex flex-col gap-1 rounded-button bg-wash p-3 text-danger">
              <p className="text-compact font-semibold">Needs fixing</p>
              <ul className="list-disc space-y-1 pl-5 text-label">
                {(() => {
                  const seen = new Map<string, number>();
                  return rec.validationErrors.map((msg) => {
                    const n = seen.get(msg) ?? 0;
                    seen.set(msg, n + 1);
                    return <li key={n === 0 ? msg : `${msg}-${n}`}>{msg}</li>;
                  });
                })()}
              </ul>
            </div>
          )}

          {rec.validationWarnings.length > 0 && (
            <div
              className="flex flex-col gap-1 rounded-button bg-wash p-3 text-text"
              data-testid={`record-warnings-${isMultiSheet ? `${sheetId}-` : ''}${rec.recordIndex}`}
            >
              <p className="flex items-center gap-1.5 text-compact font-semibold text-warning">
                <AlertTriangle className="size-4 shrink-0" aria-hidden />
                Warnings
              </p>
              <ul className="list-disc space-y-1 pl-5 text-label text-text">
                {(() => {
                  const seen = new Map<string, number>();
                  return rec.validationWarnings.map((msg) => {
                    const n = seen.get(msg) ?? 0;
                    seen.set(msg, n + 1);
                    return <li key={n === 0 ? msg : `${msg}-${n}`}>{msg}</li>;
                  });
                })()}
              </ul>
            </div>
          )}

          {visibleFields.length > 0 ? (
            <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {(() => {
                const seen = new Map<string, number>();
                return visibleFields.map((fd) => {
                  const base = `${fd.fieldKey}-${fd.provenance.sourceCellOrRange}`;
                  const n = seen.get(base) ?? 0;
                  seen.set(base, n + 1);
                  return (
                    <div key={n === 0 ? base : `${base}-${n}`} className="rounded-button bg-raised p-3 text-label">
                      <dt className="font-semibold text-text [overflow-wrap:anywhere]">{fd.fieldLabel}</dt>
                      <dd className="text-muted [overflow-wrap:anywhere]">
                        {String(importValueLabel(fd.fieldKey, fd.existingValue))} →{' '}
                        <strong className="text-text">
                          {String(importValueLabel(fd.fieldKey, fd.incomingNormalizedValue))}
                        </strong>
                        {fd.invalidatesPriorVerification && (
                          <span className="block text-meta text-danger">Needs a new check</span>
                        )}
                      </dd>
                    </div>
                  );
                });
              })()}
            </dl>
          ) : (
            rec.validationErrors.length === 0 &&
            rec.validationWarnings.length === 0 && <p className="text-label text-muted">No field changes to show.</p>
          )}
        </div>
      )}
    </li>
  );
}
