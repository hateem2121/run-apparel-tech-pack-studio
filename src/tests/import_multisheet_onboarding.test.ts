import assert from 'node:assert/strict';
import test from 'node:test';
import ExcelJS from 'exceljs';
import {
  inspectOnboardingImportDocument,
  parseUploadedDocumentBuffer,
  proposeWorkbookSheetMappings,
} from '../domain/importEngine';
import { OptimisticConcurrencyError, SqliteTechPackStore } from '../server/sqliteRepository';
import { DEV_FIXTURE_IDENTITIES } from '../services/authService';
import { must } from './testHelpers';

async function buildMultiSheetWorkbookBuffer(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();

  const meta = wb.addWorksheet('Style Info');
  meta.addRows([
    ['Style Code', 'Style Name', 'Season', 'Target Gender', 'Country of Origin', 'Summary'],
    ['ALPS-HD-09', 'Alpine Merino Hoodie', 'AW26', 'Unisex', 'Portugal', 'Midweight merino fleece pullover'],
  ]);

  const pom = wb.addWorksheet('Measurements');
  pom.addRows([
    ['POM Code', 'Point of Measure', 'How to Measure', 'Tol -', 'Tol +', 'S', 'M', 'L'],
    ['POM-X01', 'Chest Half Width', 'Measure 2.5cm below armhole', 0.5, 0.5, 52, 55, 58],
    ['POM-X02', 'Body Length HPS', 'Measure from HPS to hem', 0.8, 0.8, 68, 70, 72],
  ]);

  const bom = wb.addWorksheet('BOM');
  bom.addRows([
    ['Part Code', 'Component Name', 'Placement', 'Consumption', 'Unit', 'Wastage %', 'Supplier'],
    ['BOM-MER-01', 'Merino Loopback Fleece 320gsm', 'Main Body', 1.45, 'm', 4, 'Reda Active'],
  ]);

  const artwork = wb.addWorksheet('Artwork');
  artwork.addRows([
    ['Artwork Code', 'Artwork Name', 'Method', 'Placement', 'Dimensions', 'Colors', 'Production Notes'],
    [
      'ART-01',
      'Chest Mountain Crest',
      'Embroidery',
      'Left Chest',
      '4.5cm x 3.0cm',
      'Ivory, Slate',
      'High-density satin stitch',
    ],
  ]);

  const labels = wb.addWorksheet('Labels & Packaging');
  labels.addRows([
    ['Label Type', 'Material', 'Placement', 'Attachment', 'Care Text', 'Origin', 'Dimensions'],
    [
      'Main Brand Label',
      'Woven Damask',
      'Center Back Neck',
      'Sewn all 4 sides',
      'Machine wash cold 30C',
      'Made in Portugal',
      '50mm x 20mm',
    ],
  ]);

  const quality = wb.addWorksheet('Quality Checks');
  quality.addRows([
    ['QC Code', 'Category', 'Required Specification', 'Planned Test', 'Test Method', 'Acceptance Criteria', 'Notes'],
    [
      'QC-SHR-01',
      'Shrinkage',
      'Dimensional stability after 3 washes',
      'Home laundry test',
      'ISO 6330',
      '<= 3% length and width',
      'Test before bulk cut',
    ],
  ]);

  const scratch = wb.addWorksheet('Scratchpad');
  scratch.addRows([
    ['Random Col A', 'Random Col B'],
    ['hello', 'world'],
  ]);

  return Buffer.from(await wb.xlsx.writeBuffer());
}

test('Onboarding inspection prefills style identity from project_metadata sheet and falls back to filename', async () => {
  const wbBuf = await buildMultiSheetWorkbookBuffer();
  const parsed = await parseUploadedDocumentBuffer({
    importSessionId: 'onboard_1',
    projectId: 'onboarding_draft',
    sourceAssetId: 'onboarding_draft',
    fileName: 'Alpine_Merino_Hoodie_TechPack.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: wbBuf,
  });

  const inspection = inspectOnboardingImportDocument(parsed);
  assert.equal(inspection.suggestedStyleCode, 'ALPS-HD-09');
  assert.equal(inspection.suggestedStyleName, 'Alpine Merino Hoodie');
  assert.equal(inspection.suggestedSeason, 'AW26');
  assert.equal(inspection.sheetCount, 7);
  assert.ok(inspection.sheets.some((s) => s.sheetName === 'Artwork' && s.suggestedDomain === 'artwork_decoration'));
  assert.ok(inspection.sheets.some((s) => s.sheetName === 'Quality Checks' && s.suggestedDomain === 'quality'));
  assert.ok(inspection.sheets.some((s) => s.sheetName === 'Scratchpad' && !s.recognized));

  // Fallback to filename when no project_metadata sheet exists
  const csvDoc = await parseUploadedDocumentBuffer({
    importSessionId: 'onboard_2',
    projectId: 'onboarding_draft',
    sourceAssetId: 'onboarding_draft',
    fileName: 'Trail-Runner-Short-V2.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('POM Code,Point of Measure,S,M,L\nA1,Waist,38,40,42\n'),
  });
  const csvInspection = inspectOnboardingImportDocument(csvDoc);
  assert.equal(csvInspection.suggestedStyleName, 'Trail Runner Short V2');
  assert.ok(csvInspection.suggestedStyleCode.includes('TRAIL'));
});

test('Multi-sheet workbook batch preview, unit gate, atomic single-revision commit, idempotency, concurrency, and undo', async () => {
  const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
  const store = new SqliteTechPackStore(':memory:');
  store.seedDevelopmentStarterIfEmpty();
  const initialProject = await store.getProjectById(actor, 'prj_dev_starter_01');
  const initialRev = initialProject.revisionNumber;
  const initialPomCount = initialProject.pointsOfMeasure.length;
  const initialBomCount = initialProject.bomEntries.length;
  const initialArtCount = initialProject.decorationSpecs.length;
  const initialLabelCount = initialProject.labelPackagingSpecs.length;
  const initialQcCount = (initialProject.qualityRequirements ?? []).length;

  const wbBuf = await buildMultiSheetWorkbookBuffer();
  const parsedDoc = await parseUploadedDocumentBuffer({
    importSessionId: 'sess_batch_01',
    projectId: initialProject.id,
    sourceAssetId: 'asset_batch_01',
    fileName: 'Alpine_Merino_Hoodie_Full.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: wbBuf,
  });

  const saved = await store.saveImportSession(actor, initialProject.id, parsedDoc);
  assert.equal(saved.suggestedBatchMappings.length, 7);

  // Unrecognised Scratchpad sheet is skipped by default; 6 recognised sheets are included
  const scratchSuggestion = saved.suggestedBatchMappings.find((s) => s.sheetName === 'Scratchpad');
  assert.ok(scratchSuggestion);
  assert.equal(scratchSuggestion.included, false);

  const includedSuggestions = saved.suggestedBatchMappings.filter((s) => s.included);
  assert.equal(includedSuggestions.length, 6);

  // 1. Unit confirmation gate: measurements_pom without unit blocks commit
  const mappingsWithoutUnit = includedSuggestions.map((s) =>
    s.mappingConfig.targetDomain === 'measurements_pom'
      ? { ...s.mappingConfig, sourceMeasurementUnit: null }
      : s.mappingConfig,
  );
  const blockedPreview = await store.generateAndSaveBatchImportPreview(
    actor,
    initialProject.id,
    parsedDoc.importSessionId,
    mappingsWithoutUnit,
  );
  assert.ok(blockedPreview.blockingErrors.length > 0, 'Expected blocking error when measurement unit is unconfirmed');
  await assert.rejects(
    () =>
      store.commitBatchImportPlanTransactionally(actor, initialProject.id, parsedDoc.importSessionId, {
        batchPreviewPlanId: blockedPreview.batchPreviewPlanId,
        expectedProjectRevision: initialRev,
        idempotencyKey: 'idem_blocked_test',
        userConfirmedCommit: true,
        userConfirmedVerificationInvalidation: true,
        rowActionOverridesBySheet: {},
      }),
    /blocking errors|unit/i,
  );

  // 2. Confirm cm unit on Measurements sheet and generate valid batch preview
  const validMappings = includedSuggestions.map((s) =>
    s.mappingConfig.targetDomain === 'measurements_pom'
      ? { ...s.mappingConfig, sourceMeasurementUnit: 'cm' as const }
      : s.mappingConfig,
  );
  const validPreview = await store.generateAndSaveBatchImportPreview(
    actor,
    initialProject.id,
    parsedDoc.importSessionId,
    validMappings,
  );
  assert.equal(validPreview.blockingErrors.length, 0);
  assert.equal(validPreview.sheetPlans.length, 6);

  // 3. Stale expectedProjectRevision throws OptimisticConcurrencyError (no partial writes)
  await assert.rejects(
    () =>
      store.commitBatchImportPlanTransactionally(actor, initialProject.id, parsedDoc.importSessionId, {
        batchPreviewPlanId: validPreview.batchPreviewPlanId,
        expectedProjectRevision: initialRev + 99,
        idempotencyKey: 'idem_stale_rev',
        userConfirmedCommit: true,
        userConfirmedVerificationInvalidation: true,
        rowActionOverridesBySheet: {},
      }),
    OptimisticConcurrencyError,
  );

  // 4. Commit all 6 sheets atomically in ONE revision
  const commitRes = await store.commitBatchImportPlanTransactionally(
    actor,
    initialProject.id,
    parsedDoc.importSessionId,
    {
      batchPreviewPlanId: validPreview.batchPreviewPlanId,
      expectedProjectRevision: initialRev,
      idempotencyKey: 'idem_batch_commit_01',
      userConfirmedCommit: true,
      userConfirmedVerificationInvalidation: true,
      rowActionOverridesBySheet: {},
    },
  );

  assert.equal(commitRes.wasIdempotentReplay, false);
  assert.equal(commitRes.project.revisionNumber, initialRev + 1);
  assert.equal(commitRes.importJob.sheetNames.length, 6);

  // Verify all domains were updated and marked unverified
  assert.equal(commitRes.project.style.styleCode, 'ALPS-HD-09');
  assert.equal(commitRes.project.style.styleName, 'Alpine Merino Hoodie');
  assert.equal(commitRes.project.pointsOfMeasure.length, initialPomCount + 2);
  assert.equal(commitRes.project.bomEntries.length, initialBomCount + 1);
  assert.equal(commitRes.project.decorationSpecs.length, initialArtCount + 1);
  assert.equal(commitRes.project.labelPackagingSpecs.length, initialLabelCount + 1);
  assert.equal((commitRes.project.qualityRequirements ?? []).length, initialQcCount + 1);

  const addedArt = commitRes.project.decorationSpecs.find((d) => d.code === 'ART-01');
  assert.ok(addedArt);
  assert.equal(addedArt.method, 'embroidery');
  assert.equal(addedArt.verificationStatus, 'unverified');
  assert.equal(addedArt.dimensionsSpec.verificationStatus, 'unverified');

  const addedLabel = commitRes.project.labelPackagingSpecs.find((l) => l.labelMaterial === 'Woven Damask');
  assert.ok(addedLabel);
  assert.equal(addedLabel.type, 'main_brand_label');
  assert.equal(addedLabel.verificationStatus, 'unverified');

  const addedQc = (commitRes.project.qualityRequirements ?? []).find((q) => q.code === 'QC-SHR-01');
  assert.ok(addedQc);
  assert.equal(addedQc.category, 'shrinkage');
  assert.equal(addedQc.reviewDecision, 'pending');
  assert.equal(addedQc.acceptanceCriteria.verificationStatus, 'unverified');

  // 5. Idempotent replay returns exact same job without creating another revision
  const replayRes = await store.commitBatchImportPlanTransactionally(
    actor,
    initialProject.id,
    parsedDoc.importSessionId,
    {
      batchPreviewPlanId: validPreview.batchPreviewPlanId,
      expectedProjectRevision: initialRev,
      idempotencyKey: 'idem_batch_commit_01',
      userConfirmedCommit: true,
      userConfirmedVerificationInvalidation: true,
      rowActionOverridesBySheet: {},
    },
  );
  assert.equal(replayRes.wasIdempotentReplay, true);
  assert.equal(replayRes.importJob.id, commitRes.importJob.id);
  assert.equal(replayRes.project.revisionNumber, initialRev + 1);

  // 6. Clean undo via restoreRevision reverts all 6 sheets in one step
  const revisions = await store.listRevisions(actor, initialProject.id);
  const priorRev = revisions.find((r) => r.revisionNumber === initialRev);
  assert.ok(priorRev, 'Expected prior revision snapshot to exist for undo');
  const restored = await store.restoreRevision(actor, initialProject.id, priorRev.id);
  assert.equal(restored.pointsOfMeasure.length, initialPomCount);
  assert.equal(restored.bomEntries.length, initialBomCount);
  assert.equal(restored.decorationSpecs.length, initialArtCount);
  assert.equal(restored.labelPackagingSpecs.length, initialLabelCount);
  assert.equal((restored.qualityRequirements ?? []).length, initialQcCount);
});

test('Per-sheet duplicate tracking avoids false warnings when importing different sheets from the same workbook', async () => {
  const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
  const store = new SqliteTechPackStore(':memory:');
  store.seedDevelopmentStarterIfEmpty();
  const project = await store.getProjectById(actor, 'prj_dev_starter_01');
  const wbBuf = await buildMultiSheetWorkbookBuffer();

  const doc1 = await parseUploadedDocumentBuffer({
    importSessionId: 'sess_dup_1',
    projectId: project.id,
    sourceAssetId: 'asset_dup_1',
    fileName: 'SharedWorkbook.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: wbBuf,
  });
  await store.saveImportSession(actor, project.id, doc1);
  const suggestions = proposeWorkbookSheetMappings({ parsedDoc: doc1, project });
  const artMapping = must(
    suggestions.find((s) => s.sheetName === 'Artwork'),
    'Artwork sheet suggestion',
  ).mappingConfig;
  const qcMapping = must(
    suggestions.find((s) => s.sheetName === 'Quality Checks'),
    'Quality Checks sheet suggestion',
  ).mappingConfig;

  // Import ONLY Artwork sheet first
  const artPreview = await store.generateAndSaveImportPreview(actor, project.id, doc1.importSessionId, artMapping);
  assert.equal(artPreview.previouslyImportedSameFileCount, 0);
  await store.commitImportPlanTransactionally(actor, project.id, doc1.importSessionId, {
    previewPlanId: artPreview.previewPlanId,
    expectedProjectRevision: project.revisionNumber,
    idempotencyKey: 'idem_dup_art_1',
    userConfirmedCommit: true,
    userConfirmedVerificationInvalidation: true,
    rowActionOverrides: {},
  });

  // Re-upload the SAME workbook and preview Quality Checks (a different sheet)
  const doc2 = await parseUploadedDocumentBuffer({
    importSessionId: 'sess_dup_2',
    projectId: project.id,
    sourceAssetId: 'asset_dup_2',
    fileName: 'SharedWorkbook.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: wbBuf,
  });
  const saved2 = await store.saveImportSession(actor, project.id, doc2);
  assert.deepEqual(saved2.previouslyImportedSheetNames, ['Artwork']);

  const qcPreview = await store.generateAndSaveImportPreview(actor, project.id, doc2.importSessionId, qcMapping);
  assert.equal(
    qcPreview.previouslyImportedSameFileCount,
    0,
    'Importing a different sheet from the same workbook should not trigger a false duplicate warning',
  );

  const artRePreview = await store.generateAndSaveImportPreview(actor, project.id, doc2.importSessionId, artMapping);
  assert.equal(
    artRePreview.previouslyImportedSameFileCount,
    1,
    'Re-importing the same sheet from the same workbook should flag duplicate warning',
  );
});

test('Onboarding defaultMeasurementUnit populates measurements_pom mappings without overriding explicit file units', async () => {
  const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
  const store = new SqliteTechPackStore(':memory:');
  store.seedDevelopmentStarterIfEmpty();
  const project = await store.getProjectById(actor, 'prj_dev_starter_01');
  const wbBuf = await buildMultiSheetWorkbookBuffer();

  const parsedDoc = await parseUploadedDocumentBuffer({
    importSessionId: 'sess_unit_default_1',
    projectId: project.id,
    sourceAssetId: 'asset_unit_default_1',
    fileName: 'Alpine_Merino_Hoodie_Units.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: wbBuf,
  });

  // Without defaultMeasurementUnit, measurements_pom keeps sourceMeasurementUnit: null
  const withoutDefault = proposeWorkbookSheetMappings({ parsedDoc, project });
  const pomWithoutDefault = must(
    withoutDefault.find((s) => s.sheetName === 'Measurements'),
    'Measurements sheet',
  );
  assert.equal(pomWithoutDefault.mappingConfig.sourceMeasurementUnit, null);

  // With defaultMeasurementUnit: 'cm' (onboarding pack unit), measurements_pom receives 'cm' and preview has 0 blockers
  const savedWithUnit = await store.saveImportSession(actor, project.id, parsedDoc, {
    defaultMeasurementUnit: 'cm',
  });
  const pomWithDefault = must(
    savedWithUnit.suggestedBatchMappings.find((s) => s.sheetName === 'Measurements'),
    'Measurements sheet with default unit',
  );
  const bomWithDefault = must(
    savedWithUnit.suggestedBatchMappings.find((s) => s.sheetName === 'BOM'),
    'BOM sheet with default unit',
  );
  assert.equal(pomWithDefault.mappingConfig.sourceMeasurementUnit, 'cm');
  assert.equal(bomWithDefault.mappingConfig.sourceMeasurementUnit, null);

  const preview = await store.generateAndSaveBatchImportPreview(
    actor,
    project.id,
    parsedDoc.importSessionId,
    savedWithUnit.suggestedBatchMappings.filter((s) => s.included).map((s) => s.mappingConfig),
  );
  assert.equal(preview.blockingErrors.length, 0);

  // Explicit heading unit in file ('in') must still take precedence over defaultMeasurementUnit ('cm')
  const explicitWb = new ExcelJS.Workbook();
  const explicitPom = explicitWb.addWorksheet('Measurements');
  explicitPom.addRows([
    ['POM Code', 'Point of Measure', 'M (in)'],
    ['POM-EX1', 'Chest Width', 20],
  ]);
  const explicitDoc = await parseUploadedDocumentBuffer({
    importSessionId: 'sess_unit_explicit_1',
    projectId: project.id,
    sourceAssetId: 'asset_unit_explicit_1',
    fileName: 'Explicit_Inches.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(await explicitWb.xlsx.writeBuffer()),
  });
  const savedExplicit = await store.saveImportSession(actor, project.id, explicitDoc, {
    defaultMeasurementUnit: 'cm',
  });
  const explicitPreview = await store.generateAndSaveImportPreview(
    actor,
    project.id,
    explicitDoc.importSessionId,
    savedExplicit.suggestedMapping,
  );
  assert.equal(explicitPreview.blockingErrors.length, 0);
  const baseDiff = explicitPreview.records[0]?.fieldDiffs.find((d) => d.fieldKey === 'baseSizeValue');
  // 20 in converted to project base unit cm = 50.8 cm (NOT 20 cm)
  assert.equal(baseDiff?.incomingNormalizedValue, 50.8);
});
