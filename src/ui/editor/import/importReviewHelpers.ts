import { splitSupplierHeadingUnit, splitSupplierValueUnit } from '../../../domain/importMeasurementUnits';
import {
  canApplyImportRow,
  type ExtractedTableSheet,
  type ImportMappingConfiguration,
  type ImportRowActionDecision,
  type ImportTargetDomain,
  type ReconciledImportRecord,
  type SavedMappingProfile,
} from '../../../domain/importSchemas';

export type ReviewFilterKey = 'all' | 'needs_fixing' | 'warnings' | 'updates_existing' | 'new_rows';

export type ReviewBulkAction = 'accept_all_valid' | 'skip_all_updates' | 'skip_all_warnings' | 'reset_to_defaults';

export type ReviewSheetGroup = {
  sheetId: string;
  sheetName: string;
  targetDomain: ImportTargetDomain;
  records: ReconciledImportRecord[];
  isMultiSheet: boolean;
};

export type CommittedSheetSummary = {
  sheetId: string;
  sheetName: string;
  targetDomain: ImportTargetDomain;
  acceptedRowCount: number;
  extrasOnly: boolean;
};

export const REVIEW_FILTER_OPTIONS: ReadonlyArray<{ key: ReviewFilterKey; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'needs_fixing', label: 'Needs fixing' },
  { key: 'warnings', label: 'Warnings' },
  { key: 'updates_existing', label: 'Updates existing' },
  { key: 'new_rows', label: 'New rows' },
];

export function matchesReviewFilter(record: ReconciledImportRecord, filter: ReviewFilterKey): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'needs_fixing':
      return record.validationErrors.length > 0;
    case 'warnings':
      return record.validationWarnings.length > 0;
    case 'updates_existing':
      return record.validationErrors.length === 0 && Boolean(record.existingEntityId);
    case 'new_rows':
      return record.validationErrors.length === 0 && !record.existingEntityId;
  }
}

export function computeReviewFilterCounts(sheets: ReadonlyArray<ReviewSheetGroup>): Record<ReviewFilterKey, number> {
  const counts: Record<ReviewFilterKey, number> = {
    all: 0,
    needs_fixing: 0,
    warnings: 0,
    updates_existing: 0,
    new_rows: 0,
  };
  for (const sheet of sheets) {
    for (const rec of sheet.records) {
      counts.all += 1;
      if (rec.validationErrors.length > 0) {
        counts.needs_fixing += 1;
      } else if (rec.existingEntityId) {
        counts.updates_existing += 1;
      } else {
        counts.new_rows += 1;
      }
      if (rec.validationWarnings.length > 0) {
        counts.warnings += 1;
      }
    }
  }
  return counts;
}

function resolveValidApplyAction(record: ReconciledImportRecord): ImportRowActionDecision | null {
  if (record.validationErrors.length > 0) return null;
  if (!record.extraFieldsOnly && !record.existingEntityId && canApplyImportRow(record, 'add_new')) {
    return 'add_new';
  }
  if (!record.extraFieldsOnly && record.existingEntityId && canApplyImportRow(record, 'update_existing')) {
    return 'update_existing';
  }
  if (canApplyImportRow(record, 'create_custom_field')) {
    return 'create_custom_field';
  }
  return null;
}

export function applyBulkActionToSheetOverrides(
  records: ReadonlyArray<ReconciledImportRecord>,
  currentOverrides: Record<string, ImportRowActionDecision>,
  action: ReviewBulkAction,
): Record<string, ImportRowActionDecision> {
  if (action === 'reset_to_defaults') {
    return {};
  }

  const next: Record<string, ImportRowActionDecision> = { ...currentOverrides };
  for (const rec of records) {
    // Guardrail: never allow bulk actions to touch rows with blocking validationErrors.
    if (rec.validationErrors.length > 0) continue;
    const key = String(rec.recordIndex);

    if (action === 'accept_all_valid') {
      const target = resolveValidApplyAction(rec);
      if (target) next[key] = target;
    } else if (action === 'skip_all_updates') {
      if (rec.existingEntityId) {
        next[key] = 'keep_existing_skip';
      }
    } else if (action === 'skip_all_warnings') {
      if (rec.validationWarnings.length > 0) {
        next[key] = 'keep_existing_skip';
      }
    }
  }
  return next;
}

export function countBulkActionChanges(
  records: ReadonlyArray<ReconciledImportRecord>,
  currentOverrides: Record<string, ImportRowActionDecision>,
  action: ReviewBulkAction,
): number {
  if (action === 'reset_to_defaults') {
    return records.filter((rec) => {
      const override = currentOverrides[String(rec.recordIndex)];
      return override !== undefined && override !== rec.userSelectedAction;
    }).length;
  }

  let count = 0;
  for (const rec of records) {
    if (rec.validationErrors.length > 0) continue;
    const effective = currentOverrides[String(rec.recordIndex)] ?? rec.userSelectedAction;

    if (action === 'accept_all_valid') {
      const target = resolveValidApplyAction(rec);
      if (target && effective !== target) count += 1;
    } else if (action === 'skip_all_updates') {
      if (rec.existingEntityId && effective !== 'keep_existing_skip') count += 1;
    } else if (action === 'skip_all_warnings') {
      if (rec.validationWarnings.length > 0 && effective !== 'keep_existing_skip') count += 1;
    }
  }
  return count;
}

export function applySavedProfileToMapping(
  mappingConfig: ImportMappingConfiguration,
  profile: SavedMappingProfile,
): ImportMappingConfiguration {
  const byHeader = new Map(profile.config.columnRules.map((rule) => [rule.sourceHeader, rule]));
  return {
    ...mappingConfig,
    sourceMeasurementUnit: profile.config.sourceMeasurementUnit ?? mappingConfig.sourceMeasurementUnit,
    selectedRowIndices: undefined,
    columnRules: mappingConfig.columnRules.map((rule) => {
      const saved = byHeader.get(rule.sourceHeader);
      return saved ? { ...saved, sourceColIndex: rule.sourceColIndex } : rule;
    }),
  };
}

export function buildCommittedSheetSummaries(
  sheets: ReadonlyArray<ReviewSheetGroup>,
  getEffectiveAction: (sheetId: string, record: ReconciledImportRecord) => ImportRowActionDecision,
): CommittedSheetSummary[] {
  const summaries: CommittedSheetSummary[] = [];
  for (const sheet of sheets) {
    const ready = sheet.records
      .map((record) => ({ record, action: getEffectiveAction(sheet.sheetId, record) }))
      .filter(({ record, action }) => canApplyImportRow(record, action));
    if (ready.length === 0) continue;
    const extrasOnly =
      ready.every(({ action }) => action === 'create_custom_field') &&
      ready.some(({ record }) => canApplyImportRow(record, 'create_custom_field'));
    summaries.push({
      sheetId: sheet.sheetId,
      sheetName: sheet.sheetName,
      targetDomain: sheet.targetDomain,
      acceptedRowCount: ready.length,
      extrasOnly,
    });
  }
  return summaries;
}

/**
 * Returns true when a measurements_pom sheet lacks an explicit or detected unit
 * (no chosen sourceMeasurementUnit, no pom_unit column, no heading units, and
 * no inline cell units) and will trigger a unit confirmation blocker in Step 4.
 */
export function sheetNeedsUnitConfirmation(
  sheet: ExtractedTableSheet | undefined,
  mapping: ImportMappingConfiguration,
): boolean {
  if (mapping.targetDomain !== 'measurements_pom') return false;
  if (mapping.sourceMeasurementUnit !== null) return false;
  if (mapping.columnRules.some((rule) => rule.targetField === 'pom_unit')) return false;

  const hasStructuredFields = mapping.columnRules.some(
    (rule) =>
      rule.targetField !== 'unmapped_ignore' &&
      rule.targetField !== 'needs_review_hold' &&
      rule.targetField !== 'custom_field' &&
      rule.targetField !== 'pom_code',
  );
  const hasExtraFields = mapping.columnRules.some((rule) => rule.targetField === 'custom_field');
  if (hasExtraFields && !hasStructuredFields) return false;

  const measurementColumns = new Set<number>();
  for (const rule of mapping.columnRules) {
    if (
      rule.targetField === 'pom_size_column' ||
      rule.targetField === 'pom_base_size_value' ||
      rule.targetField === 'pom_step_increment' ||
      rule.targetField.startsWith('pom_tolerance_')
    ) {
      measurementColumns.add(rule.sourceColIndex);
      const originalHeader = sheet?.originalHeaders?.[rule.sourceColIndex] ?? rule.sourceHeader;
      if (splitSupplierHeadingUnit(originalHeader).unit) {
        return false;
      }
    }
  }

  if (sheet && measurementColumns.size > 0) {
    for (const row of sheet.rows) {
      for (const cell of row.cells) {
        if (!measurementColumns.has(cell.colIndex)) continue;
        const cleaned = cell.rawValue.trim().replace(/^±\s*/, '');
        if (cleaned && splitSupplierValueUnit(cleaned).unit) {
          return false;
        }
      }
    }
  }

  return true;
}
