import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import {
  applyBatchImportPlanToProject,
  applyImportPlanToProject,
  buildBatchImportPreviewPlan,
  buildImportPreviewPlan,
  parseUploadedDocumentBuffer,
  proposeColumnMappings,
} from '../domain/importEngine';
import type { ImportPreviewPlan, ParsedImportDocument } from '../domain/importSchemas';
import type { BomEntry, LabelPackagingSpec, MaterialSpec, PointOfMeasure, TechPackProject } from '../domain/schemas';
import { SqliteTechPackStore } from '../server/sqliteRepository';
import { DEV_FIXTURE_IDENTITIES } from '../services/authService';

function cloneProject(project: TechPackProject): TechPackProject {
  return JSON.parse(JSON.stringify(project));
}

function makeMaterial(
  id: string,
  materialCode: string,
  materialName: string,
  nowIso: string,
  actorId: string,
): MaterialSpec {
  return {
    id,
    materialCode,
    materialName,
    materialType: 'knit_fabric',
    knitOrWoven: 'knit',
    structureDescription: '',
    compositionFibers: [],
    compositionSummary: {
      value: '100% Cotton',
      origin: 'user_supplied',
      verificationStatus: 'unverified',
      updatedAt: nowIso,
      updatedBy: actorId,
    },
    weightSpec: {
      value: 200,
      origin: 'user_supplied',
      verificationStatus: 'unverified',
      updatedAt: nowIso,
      updatedBy: actorId,
    },
    weightUnit: 'gsm',
    fullWidth: {
      value: null,
      origin: 'missing',
      verificationStatus: 'unverified',
      updatedAt: nowIso,
      updatedBy: actorId,
    },
    usableWidth: {
      value: 150,
      origin: 'user_supplied',
      verificationStatus: 'unverified',
      updatedAt: nowIso,
      updatedBy: actorId,
    },
    widthUnit: 'cm',
    colorOrShadeNote: '',
    finishTreatment: '',
    coatingOrLamination: '',
    stretchProperties: '',
    shrinkageRequirement: {
      value: null,
      origin: 'missing',
      verificationStatus: 'unverified',
      updatedAt: nowIso,
      updatedBy: actorId,
    },
    performanceProperties: '',
    placementUsage: '',
    supplierRef: '',
    supplierMaterialCode: '',
    approvedAlternatives: [],
    testingRequirements: '',
    supportingAssetIds: [],
    verificationStatus: 'unverified',
    notes: '',
  };
}

function makeLabel(
  id: string,
  type: LabelPackagingSpec['type'],
  placement: string,
  nowIso: string,
  actorId: string,
  customLabelTypeLabel?: string,
): LabelPackagingSpec {
  return {
    id,
    type,
    customLabelTypeLabel,
    placement,
    attachmentMethod: 'Sewn',
    careOrContentText: 'Wash cold',
    dimensionsSpec: {
      value: '40x20mm',
      origin: 'user_supplied',
      verificationStatus: 'unverified',
      updatedAt: nowIso,
      updatedBy: actorId,
    },
    verificationStatus: 'unverified',
    notes: '',
  };
}

test('Indexed preview and commit lookups preserve first-match precedence for duplicate keys and label placement matching', async () => {
  const store = new SqliteTechPackStore(':memory:');
  store.seedDevelopmentStarterIfEmpty();
  const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
  const baseProject = (await store.listProjects(actor))[0];
  const nowIso = new Date().toISOString();

  // 1. Labels & Packaging: duplicate types, optional placement, and custom label names
  const labelProject = cloneProject(baseProject);
  labelProject.labelPackagingSpecs = [
    makeLabel('lbl_main_first', 'main_brand_label', 'Center Back Neck', nowIso, actor.userId),
    makeLabel('lbl_main_second', 'main_brand_label', 'Left Hem', nowIso, actor.userId),
    makeLabel('lbl_main_dup_hem', 'main_brand_label', 'Left Hem', nowIso, actor.userId),
    makeLabel('lbl_custom_first', 'custom_label', 'Inside Pocket', nowIso, actor.userId, 'RFID Tag'),
    makeLabel('lbl_custom_second', 'custom_label', 'Inside Pocket', nowIso, actor.userId, 'rfid tag'),
  ];

  const labelCsv = [
    'Label Type,Material,Placement,Care Text',
    'Main Brand Label,Woven,,Wash cold 30C',
    'Main Brand Label,Woven,left hem,Wash cold 30C',
    'RFID Tag,Paper,inside pocket,Do not iron',
    'RFID Tag,Paper,Outer Sleeve,Do not iron',
  ].join('\n');

  const parsedLabels = await parseUploadedDocumentBuffer({
    importSessionId: 'sess_lbl_dup',
    projectId: labelProject.id,
    sourceAssetId: 'ast_lbl_dup',
    fileName: 'labels_dup.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(labelCsv, 'utf8'),
  });
  const labelMapping = proposeColumnMappings({
    sheet: parsedLabels.sheets[0],
    project: labelProject,
    targetDomain: 'labels_packaging',
  });
  const labelPlan = buildImportPreviewPlan({
    actor,
    project: labelProject,
    parsedDoc: parsedLabels,
    mappingConfig: labelMapping,
  });

  assert.equal(labelPlan.records.length, 4);
  // Empty placement matches first main_brand_label
  assert.equal(labelPlan.records[0].existingEntityId, 'lbl_main_first');
  // Explicit placement matches first main_brand_label with that placement (ignoring lbl_main_dup_hem)
  assert.equal(labelPlan.records[1].existingEntityId, 'lbl_main_second');
  // Custom label with duplicate entries matches first one
  assert.equal(labelPlan.records[2].existingEntityId, 'lbl_custom_first');
  // Custom label with non-matching placement does not match existing entity
  assert.equal(labelPlan.records[3].existingEntityId, null);

  // 2. Duplicate row.cells colIndex preserves first-match precedence in POM preview
  const pomProject = cloneProject(baseProject);
  const parsedPom = await parseUploadedDocumentBuffer({
    importSessionId: 'sess_pom_dupcell',
    projectId: pomProject.id,
    sourceAssetId: 'ast_pom_dupcell',
    fileName: 'pom_dupcell.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('POM Code,Point of Measure,Tol -,Tol +,M\nPOM-DUP1,First Name,0.5,0.5,52\n', 'utf8'),
  });
  // Inject duplicate cells with the same colIndex after the original cells
  const row0 = parsedPom.sheets[0].rows[0];
  row0.cells.push(
    { ...row0.cells[0], rawValue: 'POM-SECOND' },
    { ...row0.cells[1], rawValue: 'Second Name' },
    { ...row0.cells[4], rawValue: '99' },
  );
  const pomMapping = proposeColumnMappings({
    sheet: parsedPom.sheets[0],
    project: pomProject,
    targetDomain: 'measurements_pom',
  });
  pomMapping.sourceMeasurementUnit = 'cm';
  const pomPlan = buildImportPreviewPlan({
    actor,
    project: pomProject,
    parsedDoc: parsedPom,
    mappingConfig: pomMapping,
  });
  assert.equal(pomPlan.records[0].entityKeyCode, 'POM-DUP1');
  assert.equal(pomPlan.records[0].entityDisplayName, 'First Name');
  const mDiff = pomPlan.records[0].fieldDiffs.find((d) => d.fieldKey === 'size:M');
  assert.equal(mDiff?.incomingNormalizedValue, 52);

  // 3. BOM preview duplicate normalized material code error + commit first-match for duplicate materialCode and fieldDiffs
  const bomProject = cloneProject(baseProject);
  bomProject.materials = [
    makeMaterial('mat_unique', 'MAT-UNI', 'Unique Fabric', nowIso, actor.userId),
    makeMaterial('mat_dup_a', 'MAT-DUP', 'Dup A', nowIso, actor.userId),
    makeMaterial('mat_dup_b', ' mat-dup ', 'Dup B', nowIso, actor.userId),
  ];
  const bomCsv = [
    'Part Code,Component Name,Part Category,Material Code,Placement,Consumption,Unit',
    'BOM-OK-1,Shell Panel,Main Fabric,MAT-UNI,Body,1.5,m',
    'BOM-BAD-1,Bad Panel,Main Fabric,MAT-DUP,Body,1.0,m',
  ].join('\n');
  const parsedBom = await parseUploadedDocumentBuffer({
    importSessionId: 'sess_bom_dup',
    projectId: bomProject.id,
    sourceAssetId: 'ast_bom_dup',
    fileName: 'bom_dup.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(bomCsv, 'utf8'),
  });
  const bomMapping = proposeColumnMappings({
    sheet: parsedBom.sheets[0],
    project: bomProject,
    targetDomain: 'bom',
  });
  const bomPlan = buildImportPreviewPlan({
    actor,
    project: bomProject,
    parsedDoc: parsedBom,
    mappingConfig: bomMapping,
  });
  assert.equal(bomPlan.records[0].validationErrors.length, 0);
  assert.ok(bomPlan.records[1].validationErrors.some((e) => e.includes('More than one material uses this code.')));

  // Commit with duplicate materialCode in project.materials & duplicate fieldKey in record.fieldDiffs
  const commitBomProject = cloneProject(bomProject);
  commitBomProject.materials = [
    ...(commitBomProject.materials ?? []),
    makeMaterial('mat_unique_second', 'MAT-UNI', 'Second Unique', nowIso, actor.userId),
  ];
  const tweakedPlan: ImportPreviewPlan = JSON.parse(JSON.stringify(bomPlan));
  const placementDiff = tweakedPlan.records[0].fieldDiffs.find((d) => d.fieldKey === 'placement');
  assert.ok(placementDiff);
  tweakedPlan.records[0].fieldDiffs.push({
    ...placementDiff,
    incomingRawValue: 'Should Not Win',
    incomingNormalizedValue: 'Should Not Win',
  });

  const commitRes = applyImportPlanToProject({
    actor,
    project: commitBomProject,
    parsedDoc: parsedBom,
    previewPlan: tweakedPlan,
    commitRequest: {
      previewPlanId: tweakedPlan.previewPlanId,
      expectedProjectRevision: commitBomProject.revisionNumber,
      idempotencyKey: 'idem_bom_dup_precedence',
      userConfirmedCommit: true,
      userConfirmedVerificationInvalidation: true,
      rowActionOverrides: {},
    },
  });
  const addedBom = commitRes.updatedProject.bomEntries.find((b) => b.partCode === 'BOM-OK-1');
  assert.ok(addedBom);
  assert.equal(addedBom.materialId, 'mat_unique');
  assert.equal(addedBom.placement, 'Body');
});

test('applyBatchImportPlanToProject clones once, preserves caller immutability on success and failure, and adds new POM sizes', async () => {
  const store = new SqliteTechPackStore(':memory:');
  store.seedDevelopmentStarterIfEmpty();
  const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
  const project = cloneProject((await store.listProjects(actor))[0]);
  const originalSnapshot = JSON.stringify(project);

  // Build a synthetic two-sheet parsedDoc (POM with a new size XXL + Labels)
  const pomCsv = 'POM Code,Point of Measure,Tol -,Tol +,M,XXL\nPOM-BATCH-1,Batch Chest,0.5,0.5,54,64\n';
  const lblCsv = 'Label Type,Material,Placement,Care Text\nMain Brand Label,Woven,Center Back Neck,Wash cold\n';

  const parsedPom = await parseUploadedDocumentBuffer({
    importSessionId: 'sess_batch_1',
    projectId: project.id,
    sourceAssetId: 'ast_batch_1',
    fileName: 'batch_pom.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(pomCsv, 'utf8'),
  });
  const parsedLbl = await parseUploadedDocumentBuffer({
    importSessionId: 'sess_batch_1',
    projectId: project.id,
    sourceAssetId: 'ast_batch_1',
    fileName: 'batch_lbl.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(lblCsv, 'utf8'),
  });

  const pomSheet = { ...parsedPom.sheets[0], sheetId: 'sheet_pom', sheetName: 'Measurements' };
  const lblSheet = { ...parsedLbl.sheets[0], sheetId: 'sheet_lbl', sheetName: 'Labels' };
  const parsedDoc: ParsedImportDocument = {
    ...parsedPom,
    sheets: [pomSheet, lblSheet],
  };

  const pomMapping = proposeColumnMappings({ sheet: pomSheet, project, targetDomain: 'measurements_pom' });
  pomMapping.sourceMeasurementUnit = 'cm';
  const lblMapping = proposeColumnMappings({ sheet: lblSheet, project, targetDomain: 'labels_packaging' });

  const batchPreview = buildBatchImportPreviewPlan({
    actor,
    project,
    parsedDoc,
    sheetMappings: [pomMapping, lblMapping],
  });

  const batchResult = applyBatchImportPlanToProject({
    actor,
    project,
    parsedDoc,
    batchPreviewPlan: batchPreview,
    commitRequest: {
      batchPreviewPlanId: batchPreview.batchPreviewPlanId,
      expectedProjectRevision: project.revisionNumber,
      idempotencyKey: 'idem_batch_single_clone',
      userConfirmedCommit: true,
      userConfirmedVerificationInvalidation: true,
      rowActionOverridesBySheet: {},
    },
  });

  // Original project was never mutated
  assert.equal(JSON.stringify(project), originalSnapshot);
  assert.equal(batchResult.acceptedRecordsCount, 2);
  assert.ok(batchResult.updatedProject.sizeSystem.sizes.some((s) => s.code === 'XXL'));
  assert.ok(batchResult.updatedProject.pointsOfMeasure.some((p) => p.pomCode === 'POM-BATCH-1'));

  // Failure on second sheet leaves original project untouched
  const failingBatchPreview = JSON.parse(JSON.stringify(batchPreview));
  failingBatchPreview.sheetPlans[1].previewPlan.records[0].invalidatesVerifiedData = true;
  assert.throws(() => {
    applyBatchImportPlanToProject({
      actor,
      project,
      parsedDoc,
      batchPreviewPlan: failingBatchPreview,
      commitRequest: {
        batchPreviewPlanId: failingBatchPreview.batchPreviewPlanId,
        expectedProjectRevision: project.revisionNumber,
        idempotencyKey: 'idem_batch_fail_atomic',
        userConfirmedCommit: true,
        userConfirmedVerificationInvalidation: false,
        rowActionOverridesBySheet: {},
      },
    });
  }, /previously verified manufacturing data/);
  assert.equal(JSON.stringify(project), originalSnapshot);
});

test('buildImportPreviewPlan and applyImportPlanToProject stay free of quadratic linear scans and scale sub-quadratically', async () => {
  // 1. Structural regression guard: ensure quadratic linear scans do not return in importEngine.ts
  const engineSource = fs.readFileSync(path.resolve(process.cwd(), 'src/domain/importEngine.ts'), 'utf8');
  const previewStart = engineSource.indexOf('export function buildImportPreviewPlan(');
  const commitStart = engineSource.indexOf('export function applyImportPlanToProject(');
  const batchStart = engineSource.indexOf('export function buildBatchImportPreviewPlan(');
  assert.ok(previewStart > 0 && commitStart > previewStart && batchStart > commitStart);

  const previewBody = engineSource.slice(previewStart, commitStart);
  const commitBody = engineSource.slice(commitStart, batchStart);

  const forbiddenPreviewPatterns = [
    'row.cells.find(',
    '(project.materials ?? []).filter(',
    'project.materials?.find(',
    '(project.labelPackagingSpecs ?? []).find(',
  ];
  for (const pattern of forbiddenPreviewPatterns) {
    assert.equal(
      previewBody.includes(pattern),
      false,
      `Found quadratic scan "${pattern}" inside buildImportPreviewPlan`,
    );
  }

  const forbiddenCommitPatterns = [
    'record.fieldDiffs.find(',
    'cloned.pointsOfMeasure.find(',
    'cloned.materials.find(',
    'cloned.materials?.find(',
    'cloned.bomEntries.find(',
    'cloned.constructionSpecs.find(',
    'cloned.colorways.find(',
    'cloned.decorationSpecs.find(',
    'cloned.labelPackagingSpecs.find(',
    'cloned.qualityRequirements.find(',
    'cloned.sizeSystem.sizes.some(',
  ];
  for (const pattern of forbiddenCommitPatterns) {
    assert.equal(
      commitBody.includes(pattern),
      false,
      `Found quadratic scan "${pattern}" inside applyImportPlanToProject`,
    );
  }

  // 2. Empirical scaling check on 100 vs 1500 rows for BOM, POM, and Labels & Packaging
  const store = new SqliteTechPackStore(':memory:');
  store.seedDevelopmentStarterIfEmpty();
  const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
  const baseProject = (await store.listProjects(actor))[0];
  const nowIso = new Date().toISOString();

  async function measureDomain(domain: 'bom' | 'pom' | 'labels', n: number) {
    const project = cloneProject(baseProject);
    let csvText = '';
    if (domain === 'bom') {
      const bomTemplate = project.bomEntries[0];
      project.materials = [];
      project.bomEntries = [];
      for (let i = 1; i <= n; i++) {
        const mat = makeMaterial(`mat_s_${i}`, `MAT-${String(i).padStart(4, '0')}`, `Mat ${i}`, nowIso, actor.userId);
        project.materials.push(mat);
        const bom: BomEntry = {
          ...JSON.parse(JSON.stringify(bomTemplate)),
          id: `bom_s_${i}`,
          partCode: `BOM-${String(i).padStart(4, '0')}`,
          componentName: `Component ${i}`,
          materialId: mat.id,
          materialCode: mat.materialCode,
          verificationStatus: 'unverified',
        };
        project.bomEntries.push(bom);
      }
      const rows = [
        'Part Code,Component Name,Part Category,Material Code,Placement,Consumption,Unit,Wastage %,Supplier',
      ];
      for (let i = 1; i <= n; i++) {
        rows.push(
          `BOM-${String(i).padStart(4, '0')},Component ${i} Updated,Main Fabric,MAT-${String(i).padStart(4, '0')},Body,1.5,m,3,Mill`,
        );
      }
      csvText = rows.join('\n');
    } else if (domain === 'pom') {
      const pomTemplate = project.pointsOfMeasure[0];
      project.pointsOfMeasure = [];
      for (let i = 1; i <= n; i++) {
        const pom: PointOfMeasure = {
          ...JSON.parse(JSON.stringify(pomTemplate)),
          id: `pom_s_${i}`,
          pomCode: `POM-${String(i).padStart(4, '0')}`,
          name: `Point ${i}`,
          unit: 'cm',
          gradingMethod: 'manual',
          toleranceMinus: { ...pomTemplate.toleranceMinus, verificationStatus: 'unverified' },
          tolerancePlus: { ...pomTemplate.tolerancePlus, verificationStatus: 'unverified' },
          baseSizeValue: { ...pomTemplate.baseSizeValue, verificationStatus: 'unverified' },
          gradedValues: Object.fromEntries(
            Object.entries(pomTemplate.gradedValues).map(([k, v]) => [k, { ...v, verificationStatus: 'unverified' }]),
          ),
        };
        project.pointsOfMeasure.push(pom);
      }
      const rows = ['POM Code,Point of Measure,How to Measure,Tol -,Tol +,XS,S,M,L,XL'];
      for (let i = 1; i <= n; i++) {
        rows.push(`POM-${String(i).padStart(4, '0')},Point ${i} Updated,Measure flat,0.5,0.5,38,40,42,44,46`);
      }
      csvText = rows.join('\n');
    } else {
      project.labelPackagingSpecs = [];
      for (let i = 1; i <= n; i++) {
        project.labelPackagingSpecs.push(
          makeLabel(`lbl_s_${i}`, 'custom_label', `Placement ${i}`, nowIso, actor.userId, `Custom Label ${i}`),
        );
      }
      const rows = ['Label Type,Material,Placement,Attachment,Care Text,Origin,Dimensions,Notes'];
      for (let i = 1; i <= n; i++) {
        rows.push(`Custom Label ${i},Woven Satin,Placement ${i},Sewn,Wash cold 30C,Portugal,40x20mm,Updated ${i}`);
      }
      csvText = rows.join('\n');
    }

    const parsedDoc = await parseUploadedDocumentBuffer({
      importSessionId: `sess_scale_${domain}_${n}`,
      projectId: project.id,
      sourceAssetId: `ast_scale_${domain}_${n}`,
      fileName: `${domain}_${n}.csv`,
      mimeType: 'text/csv',
      buffer: Buffer.from(csvText, 'utf8'),
    });
    const mapping = proposeColumnMappings({
      sheet: parsedDoc.sheets[0],
      project,
      targetDomain: domain === 'bom' ? 'bom' : domain === 'pom' ? 'measurements_pom' : 'labels_packaging',
    });
    if (domain === 'pom') mapping.sourceMeasurementUnit = 'cm';

    const t0 = performance.now();
    const plan = buildImportPreviewPlan({ actor, project, parsedDoc, mappingConfig: mapping });
    const previewMs = performance.now() - t0;

    const t1 = performance.now();
    const res = applyImportPlanToProject({
      actor,
      project,
      parsedDoc,
      previewPlan: plan,
      commitRequest: {
        previewPlanId: plan.previewPlanId,
        expectedProjectRevision: project.revisionNumber,
        idempotencyKey: `idem_scale_${domain}_${n}`,
        userConfirmedCommit: true,
        userConfirmedVerificationInvalidation: true,
        rowActionOverrides: {},
      },
    });
    const commitMs = performance.now() - t1;
    assert.equal(res.acceptedRecordsCount, n);
    return { previewMs, commitMs };
  }

  for (const domain of ['bom', 'pom', 'labels'] as const) {
    // Warmup JIT
    await measureDomain(domain, 100);
    const small = await measureDomain(domain, 100);
    const large = await measureDomain(domain, 1500);

    // Quadratic scaling for 15x input size would be ~225x; linear is ~15x.
    // Guard against both quadratic blowups and absolute slowness while tolerating CI jitter.
    const previewRatio = large.previewMs / Math.max(small.previewMs, 1);
    const commitRatio = large.commitMs / Math.max(small.commitMs, 0.5);
    assert.ok(
      previewRatio < 45 && large.previewMs < 1500,
      `Expected sub-quadratic ${domain} preview scaling: 100=${small.previewMs.toFixed(1)}ms, 1500=${large.previewMs.toFixed(1)}ms (${previewRatio.toFixed(1)}x)`,
    );
    assert.ok(
      commitRatio < 45 && large.commitMs < 1000,
      `Expected sub-quadratic ${domain} commit scaling: 100=${small.commitMs.toFixed(1)}ms, 1500=${large.commitMs.toFixed(1)}ms (${commitRatio.toFixed(1)}x)`,
    );
  }
});
