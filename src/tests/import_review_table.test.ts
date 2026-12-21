import assert from 'node:assert/strict';
import test from 'node:test';
import type {
  ExtractedTableSheet,
  ImportMappingConfiguration,
  ReconciledImportRecord,
  SavedMappingProfile,
} from '../domain/importSchemas';
import {
  applyBulkActionToSheetOverrides,
  applySavedProfileToMapping,
  buildCommittedSheetSummaries,
  computeReviewFilterCounts,
  countBulkActionChanges,
  matchesReviewFilter,
  type ReviewSheetGroup,
  sheetNeedsUnitConfirmation,
} from '../ui/editor/import/importReviewHelpers';

function makeProvenance(sheet: string, cell: string, value: string | number) {
  return {
    sourceAssetId: 'asset_1',
    fileName: 'workbook.xlsx',
    mimeFormat: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    fileSha256Hex: 'abcdef0123456789',
    importedBy: 'user_1',
    importedAt: '2026-12-20T00:00:00Z',
    importOperationId: 'op_1',
    sourceWorksheet: sheet,
    sourceCellOrRange: cell,
    originalExtractedValue: value,
    normalizedValue: value,
    userVerificationDecision: 'user_confirmed_mapping' as const,
  };
}

function makeRecord(overrides: Partial<ReconciledImportRecord> & { recordIndex: number }): ReconciledImportRecord {
  const { recordIndex, ...rest } = overrides;
  return {
    recordIndex,
    sourceRowIndex: recordIndex + 1,
    sourceLocationLabel: `Sheet 'Measurements' · Row ${recordIndex + 2}`,
    entityKeyCode: `POM-0${recordIndex + 1}`,
    entityDisplayName: `Measurement ${recordIndex + 1}`,
    targetDomain: 'measurements_pom',
    existingEntityId: null,
    recommendedAction: 'add_new',
    userSelectedAction: 'add_new',
    hasConflict: false,
    invalidatesVerifiedData: false,
    affectedDrawingAnnotationIds: [],
    affectedFormulaPomCodes: [],
    fieldDiffs: [
      {
        fieldKey: 'baseSizeValue',
        fieldLabel: 'Base size value',
        existingValue: null,
        incomingRawValue: '55',
        incomingNormalizedValue: 55,
        hasConflictWithExisting: false,
        invalidatesPriorVerification: false,
        provenance: makeProvenance('Measurements', `F${recordIndex + 2}`, 55),
      },
    ],
    unmappedCells: [],
    validationErrors: [],
    validationWarnings: [],
    ...rest,
  };
}

test('computeReviewFilterCounts and matchesReviewFilter accurately classify single and multi-sheet rows', () => {
  const newClean = makeRecord({ recordIndex: 0 });
  const updateWithWarning = makeRecord({
    recordIndex: 1,
    existingEntityId: 'pom_existing_1',
    recommendedAction: 'update_existing',
    userSelectedAction: 'update_existing',
    validationWarnings: ['Converted 22 in to 55.88 cm'],
  });
  const invalidRow = makeRecord({
    recordIndex: 2,
    recommendedAction: 'reject_invalid',
    userSelectedAction: 'reject_invalid',
    validationErrors: ['Missing base size measurement'],
    validationWarnings: ['Unusual tolerance value'],
  });
  const bomNewWithWarning = makeRecord({
    recordIndex: 0,
    targetDomain: 'bom',
    entityKeyCode: 'BOM-01',
    validationWarnings: ['Supplier not found in library'],
  });

  const sheets: ReviewSheetGroup[] = [
    {
      sheetId: 'sheet_pom',
      sheetName: 'Measurements',
      targetDomain: 'measurements_pom',
      records: [newClean, updateWithWarning, invalidRow],
      isMultiSheet: true,
    },
    {
      sheetId: 'sheet_bom',
      sheetName: 'BOM',
      targetDomain: 'bom',
      records: [bomNewWithWarning],
      isMultiSheet: true,
    },
  ];

  const counts = computeReviewFilterCounts(sheets);
  assert.deepEqual(counts, {
    all: 4,
    needs_fixing: 1,
    warnings: 3,
    updates_existing: 1,
    new_rows: 2,
  });

  assert.equal(matchesReviewFilter(newClean, 'new_rows'), true);
  assert.equal(matchesReviewFilter(newClean, 'warnings'), false);
  assert.equal(matchesReviewFilter(updateWithWarning, 'updates_existing'), true);
  assert.equal(matchesReviewFilter(updateWithWarning, 'warnings'), true);
  assert.equal(matchesReviewFilter(invalidRow, 'needs_fixing'), true);
  assert.equal(matchesReviewFilter(invalidRow, 'new_rows'), false);
  assert.equal(matchesReviewFilter(invalidRow, 'warnings'), true);
});

test('bulk actions update only eligible rows and never touch rows with blocking validationErrors', () => {
  const newRow = makeRecord({ recordIndex: 0, userSelectedAction: 'keep_existing_skip' });
  const updateRow = makeRecord({
    recordIndex: 1,
    existingEntityId: 'pom_1',
    recommendedAction: 'update_existing',
    userSelectedAction: 'update_existing',
  });
  const warningRow = makeRecord({
    recordIndex: 2,
    validationWarnings: ['Unit inferred from header'],
    userSelectedAction: 'add_new',
  });
  const errorRow = makeRecord({
    recordIndex: 3,
    recommendedAction: 'reject_invalid',
    userSelectedAction: 'reject_invalid',
    validationErrors: ['Invalid numeric value'],
    validationWarnings: ['Also has warning'],
  });
  const records = [newRow, updateRow, warningRow, errorRow];

  // Skip all updates: only affects valid existing row (index 1)
  assert.equal(countBulkActionChanges(records, {}, 'skip_all_updates'), 1);
  const afterSkipUpdates = applyBulkActionToSheetOverrides(records, {}, 'skip_all_updates');
  assert.equal(afterSkipUpdates['1'], 'keep_existing_skip');
  assert.equal(afterSkipUpdates['0'], undefined);
  assert.equal(afterSkipUpdates['3'], undefined);

  // Skip all warnings: only affects valid warning row (index 2), never errorRow (index 3)
  assert.equal(countBulkActionChanges(records, afterSkipUpdates, 'skip_all_warnings'), 1);
  const afterSkipWarnings = applyBulkActionToSheetOverrides(records, afterSkipUpdates, 'skip_all_warnings');
  assert.equal(afterSkipWarnings['2'], 'keep_existing_skip');
  assert.equal(afterSkipWarnings['3'], undefined);

  // Accept all valid: restores index 0 -> add_new, index 1 -> update_existing, index 2 -> add_new; leaves index 3 untouched
  assert.equal(countBulkActionChanges(records, afterSkipWarnings, 'accept_all_valid'), 3);
  const afterAcceptValid = applyBulkActionToSheetOverrides(records, afterSkipWarnings, 'accept_all_valid');
  assert.equal(afterAcceptValid['0'], 'add_new');
  assert.equal(afterAcceptValid['1'], 'update_existing');
  assert.equal(afterAcceptValid['2'], 'add_new');
  assert.equal(afterAcceptValid['3'], undefined);

  // Reset to defaults: clears all overrides
  assert.equal(countBulkActionChanges(records, afterAcceptValid, 'reset_to_defaults'), 1); // index 0 differs from default keep_existing_skip
  const afterReset = applyBulkActionToSheetOverrides(records, afterAcceptValid, 'reset_to_defaults');
  assert.deepEqual(afterReset, {});
});

test('applySavedProfileToMapping preserves user-selected sourceMeasurementUnit when profile unit is null', () => {
  const currentMapping: ImportMappingConfiguration = {
    targetDomain: 'measurements_pom',
    sheetId: 'sheet_0',
    headerRowIndex: 0,
    sourceMeasurementUnit: 'cm',
    convertToProjectBaseUnit: true,
    defaultDimensionType: 'finished_garment',
    preserveImportedGradedValuesAsManual: true,
    columnRules: [
      { sourceColIndex: 0, sourceHeader: 'POM Code', targetField: 'unmapped_ignore', matchedByRule: 'unmatched' },
      {
        sourceColIndex: 1,
        sourceHeader: 'Point of Measure',
        targetField: 'unmapped_ignore',
        matchedByRule: 'unmatched',
      },
    ],
  };

  const profileWithoutUnit: SavedMappingProfile = {
    id: 'prof_1',
    organizationId: 'org_1',
    createdByUserId: 'user_1',
    name: 'Factory POM Sheet',
    description: '',
    targetDomain: 'measurements_pom',
    version: 1,
    createdAt: '2026-12-20T00:00:00Z',
    updatedAt: '2026-12-20T00:00:00Z',
    config: {
      ...currentMapping,
      sourceMeasurementUnit: null,
      columnRules: [
        { sourceColIndex: 4, sourceHeader: 'POM Code', targetField: 'pom_code', matchedByRule: 'user_manual' },
      ],
    },
  };

  const applied = applySavedProfileToMapping(currentMapping, profileWithoutUnit);
  assert.equal(applied.sourceMeasurementUnit, 'cm');
  assert.equal(applied.columnRules[0].targetField, 'pom_code');
  assert.equal(applied.columnRules[0].sourceColIndex, 0);
  assert.equal(applied.columnRules[1].targetField, 'unmapped_ignore');

  const profileWithInches: SavedMappingProfile = {
    ...profileWithoutUnit,
    config: {
      ...profileWithoutUnit.config,
      sourceMeasurementUnit: 'in',
    },
  };
  const appliedWithOverride = applySavedProfileToMapping(currentMapping, profileWithInches);
  assert.equal(appliedWithOverride.sourceMeasurementUnit, 'in');
});

test('buildCommittedSheetSummaries captures per-sheet accepted row counts and extrasOnly flags', () => {
  const customOnlyRecord = makeRecord({
    recordIndex: 0,
    extraFieldsOnly: true,
    userSelectedAction: 'create_custom_field',
    fieldDiffs: [
      {
        fieldKey: 'custom:season_note',
        fieldLabel: 'Season Note',
        existingValue: null,
        incomingRawValue: 'AW26',
        incomingNormalizedValue: 'AW26',
        hasConflictWithExisting: false,
        invalidatesPriorVerification: false,
        customField: { id: 'cf_1', label: 'Season Note' },
        provenance: makeProvenance('Notes', 'A2', 'AW26'),
      },
    ],
  });

  const sheets: ReviewSheetGroup[] = [
    {
      sheetId: 'sheet_pom',
      sheetName: 'Measurements',
      targetDomain: 'measurements_pom',
      records: [makeRecord({ recordIndex: 0 }), makeRecord({ recordIndex: 1 })],
      isMultiSheet: true,
    },
    {
      sheetId: 'sheet_bom',
      sheetName: 'BOM',
      targetDomain: 'bom',
      records: [makeRecord({ recordIndex: 0, targetDomain: 'bom', userSelectedAction: 'keep_existing_skip' })],
      isMultiSheet: true,
    },
    {
      sheetId: 'sheet_notes',
      sheetName: 'Extra Notes',
      targetDomain: 'project_metadata',
      records: [customOnlyRecord],
      isMultiSheet: true,
    },
  ];

  const summaries = buildCommittedSheetSummaries(sheets, (_sheetId, record) => record.userSelectedAction);
  assert.deepEqual(summaries, [
    {
      sheetId: 'sheet_pom',
      sheetName: 'Measurements',
      targetDomain: 'measurements_pom',
      acceptedRowCount: 2,
      extrasOnly: false,
    },
    {
      sheetId: 'sheet_notes',
      sheetName: 'Extra Notes',
      targetDomain: 'project_metadata',
      acceptedRowCount: 1,
      extrasOnly: true,
    },
  ]);
});

test('sheetNeedsUnitConfirmation flags only measurement sheets lacking chosen, column, heading, and inline units', () => {
  const baseSheet: ExtractedTableSheet = {
    sheetId: 'sheet_pom',
    sheetName: 'Measurements',
    isHiddenSheet: false,
    detectedHeaderRowIndex: 0,
    headers: ['POM Code', 'Point of Measure', 'S', 'M'],
    originalHeaders: ['POM Code', 'Point of Measure', 'S', 'M'],
    totalRowCount: 1,
    mergedCellRanges: [],
    formulaCellCount: 0,
    candidateTableType: 'pom_wide_matrix',
    candidateConfidenceReason: 'matched pom headers',
    rows: [
      {
        rowIndex: 1,
        isHiddenRow: false,
        cells: [
          {
            colIndex: 0,
            cellAddress: 'A2',
            colHeader: 'POM Code',
            rawValue: 'POM-1',
            dataType: 'string',
            hasFormulaDangerPrefix: false,
            isMergedCell: false,
          },
          {
            colIndex: 1,
            cellAddress: 'B2',
            colHeader: 'Point of Measure',
            rawValue: 'Chest',
            dataType: 'string',
            hasFormulaDangerPrefix: false,
            isMergedCell: false,
          },
          {
            colIndex: 2,
            cellAddress: 'C2',
            colHeader: 'S',
            rawValue: '52',
            dataType: 'number',
            hasFormulaDangerPrefix: false,
            isMergedCell: false,
          },
          {
            colIndex: 3,
            cellAddress: 'D2',
            colHeader: 'M',
            rawValue: '55',
            dataType: 'number',
            hasFormulaDangerPrefix: false,
            isMergedCell: false,
          },
        ],
      },
    ],
  };

  const baseMapping: ImportMappingConfiguration = {
    targetDomain: 'measurements_pom',
    sheetId: 'sheet_pom',
    headerRowIndex: 0,
    sourceMeasurementUnit: null,
    convertToProjectBaseUnit: true,
    defaultDimensionType: 'finished_garment',
    preserveImportedGradedValuesAsManual: true,
    columnRules: [
      { sourceColIndex: 0, sourceHeader: 'POM Code', targetField: 'pom_code', matchedByRule: 'exact_header' },
      { sourceColIndex: 1, sourceHeader: 'Point of Measure', targetField: 'pom_name', matchedByRule: 'exact_header' },
      {
        sourceColIndex: 2,
        sourceHeader: 'S',
        targetField: 'pom_size_column',
        targetSizeCode: 'S',
        matchedByRule: 'exact_header',
      },
      {
        sourceColIndex: 3,
        sourceHeader: 'M',
        targetField: 'pom_size_column',
        targetSizeCode: 'M',
        matchedByRule: 'exact_header',
      },
    ],
  };

  // Missing all unit sources -> needs confirmation
  assert.equal(sheetNeedsUnitConfirmation(baseSheet, baseMapping), true);

  // Explicit sourceMeasurementUnit -> confirmed
  assert.equal(sheetNeedsUnitConfirmation(baseSheet, { ...baseMapping, sourceMeasurementUnit: 'cm' }), false);

  // Mapped pom_unit column -> confirmed
  assert.equal(
    sheetNeedsUnitConfirmation(baseSheet, {
      ...baseMapping,
      columnRules: [
        ...baseMapping.columnRules,
        { sourceColIndex: 4, sourceHeader: 'Unit', targetField: 'pom_unit', matchedByRule: 'exact_header' },
      ],
    }),
    false,
  );

  // Heading unit present -> confirmed
  const headingUnitSheet: ExtractedTableSheet = {
    ...baseSheet,
    originalHeaders: ['POM Code', 'Point of Measure', 'S (in)', 'M (in)'],
  };
  assert.equal(sheetNeedsUnitConfirmation(headingUnitSheet, baseMapping), false);

  // Inline cell unit present -> confirmed
  const inlineUnitSheet: ExtractedTableSheet = {
    ...baseSheet,
    rows: [
      {
        ...baseSheet.rows[0],
        cells: baseSheet.rows[0].cells.map((c) => (c.colIndex === 2 ? { ...c, rawValue: '52 cm' } : c)),
      },
    ],
  };
  assert.equal(sheetNeedsUnitConfirmation(inlineUnitSheet, baseMapping), false);

  // Non-measurement domain -> does not need measurement unit confirmation
  assert.equal(sheetNeedsUnitConfirmation(baseSheet, { ...baseMapping, targetDomain: 'bom' }), false);

  // Extra-fields-only mapping -> does not need measurement unit confirmation
  assert.equal(
    sheetNeedsUnitConfirmation(baseSheet, {
      ...baseMapping,
      columnRules: [
        { sourceColIndex: 0, sourceHeader: 'POM Code', targetField: 'pom_code', matchedByRule: 'exact_header' },
        {
          sourceColIndex: 1,
          sourceHeader: 'Note',
          targetField: 'custom_field',
          customFieldLabel: 'Note',
          matchedByRule: 'user_manual',
        },
      ],
    }),
    false,
  );
});
