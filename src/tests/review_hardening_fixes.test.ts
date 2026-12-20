import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import ExcelJS from 'exceljs';
import { unzipSync } from 'fflate';
import { createTechPackExpressApp } from '../../server';
import { collectReferencedAssetIds, scrubDeletedAssetReferences } from '../domain/assetReferences';
import { syncBomEntriesFromMaterials } from '../domain/bomSyncEngine';
import { buildInitialCategoryStructures } from '../domain/categories';
import { buildBomCsv, buildTechPackExcelWorkbook, escapeCsvFormulaCell } from '../domain/excelExportEngine';
import { ImportMappingConfigurationSchema } from '../domain/importSchemas';
import { captureConsistentExportSource, renderTechPackPdfDocument } from '../domain/pdfPublishingEngine';
import { createDefaultPdfConfigurationForPreset } from '../domain/pdfPublishingSchemas';
import {
  CURRENT_SCHEMA_VERSION,
  createMissingTraceableNumber,
  createUserTraceableString,
  TechPackProjectSchema,
} from '../domain/schemas';
import { buildProjectAssetsZip } from '../server/artworkBundleService';
import { ProjectAssetStorageService } from '../server/assetStorageService';
import { EphemeralFilesystemR2Driver, NodeSqliteD1Driver } from '../server/cloudStorageAbstraction';
import { AccountSessionService } from '../server/securityService';
import { SqliteTechPackStore } from '../server/sqliteRepository';
import { SubmissionWorkflowService } from '../server/submissionWorkflowService';
import { AuthorizationError, DEV_FIXTURE_IDENTITIES } from '../services/authService';
import { parseMeasureInput } from '../ui/components/measureInput';
import { updateMaterial, updateMaterialCode } from '../ui/editor/materials/materialChanges';
import { must } from './testHelpers.ts';

const NOW = '2026-12-18T10:00:00.000Z';
const TINY_PNG_B64 = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00,
  0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde, 0x00, 0x00, 0x00, 0x0c, 0x49,
  0x44, 0x41, 0x54, 0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00, 0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xdd, 0x8d, 0xb0,
  0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]).toString('base64');

function buildBaseProject() {
  const s = buildInitialCategoryStructures('jackets_outerwear', 'usr_1', NOW, 'in');
  return TechPackProjectSchema.parse({
    id: 'prj_hardening_1',
    schemaVersion: CURRENT_SCHEMA_VERSION,
    organizationId: 'org_alpha',
    ownerUserId: 'usr_1',
    lifecycleState: 'draft',
    revisionNumber: 1,
    revisionLabel: 'Rev 1.0',
    style: {
      styleCode: 'RUN-FRAC-01',
      styleName: '½-Zip ¼-Sleeve ¾-Length Fleece (8.5 oz/yd²)',
      categoryId: 'jackets_outerwear',
      productSummary: 'Heavyweight ½-zip jacket with 8.5 oz/yd² fleece lining',
    },
    organization: { folder: 'Outerwear' },
    baseMeasurementUnit: 'in',
    sizeSystem: s.sizeSystem,
    colorways: [
      {
        id: 'cw_1',
        code: 'CW-01',
        name: 'Charcoal',
        pantoneOrColorRef: createUserTraceableString('19-4006 TCX', 'usr_1', NOW),
        status: 'active',
        notes: '',
      },
    ],
    materials: s.materials,
    pointsOfMeasure: s.pointsOfMeasure,
    bomEntries: s.bomEntries,
    constructionSpecs: s.constructionSpecs,
    decorationSpecs: [],
    labelPackagingSpecs: [],
    drawings: s.drawings.map((d, idx) => (idx === 0 ? { ...d, title: '¼-Zip Front View — 8.5 oz/yd²' } : d)),
    customSections: [
      {
        id: 'cs_frac',
        title: '½-Zip Collar & ¾-Sleeve Notes (8.5 oz/yd²)',
        category: 'other',
        fields: [
          {
            id: 'cf_1',
            key: 'detail',
            label: 'Detail',
            fieldType: 'text',
            value: createUserTraceableString('½-inch topstitch', 'usr_1', NOW),
          },
        ],
        notes: 'Check ¼-inch tolerance.',
      },
    ],
    createdAt: NOW,
    updatedAt: NOW,
    lastSavedByUserId: 'usr_1',
  });
}

test('Finding #1: assets.zip blocks factory accounts and never leaks post-submission working-draft uploads to external staff', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-zip-sec-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const r2Dir = path.join(tmpDir, 'r2');
  const driver = new NodeSqliteD1Driver(dbPath);
  const store = new SqliteTechPackStore(driver);
  const r2 = new EphemeralFilesystemR2Driver(r2Dir);
  const assetSvc = new ProjectAssetStorageService(driver, r2, store);

  try {
    const owner = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const staff = DEV_FIXTURE_IDENTITIES.run_staff;
    const factory = {
      userId: 'usr_factory_partner',
      email: 'factory@partner.example',
      displayName: 'Factory Partner',
      role: 'factory' as const,
      organizationId: 'org_factory_partner',
      organizationName: 'Partner Stitch Factory',
      accountStatus: 'active' as const,
      isDevelopmentFixture: false,
    };

    const project = await store.createProject(owner, {
      styleCode: 'RUN-SEC-ZIP',
      styleName: 'Secure Bundle Parka',
      categoryId: 'jackets_outerwear',
      baseMeasurementUnit: 'in',
    });

    // Upload 1 asset BEFORE submission and reference it in style
    const submittedAsset = await assetSvc.uploadProjectAsset(owner, {
      projectId: project.id,
      fileName: 'submitted-swatch.png',
      mimeType: 'image/png',
      assetCategory: 'color_swatch',
      encoding: 'base64',
      contentBase64OrUtf8: TINY_PNG_B64,
      isSubmissionShared: true,
    });
    const updated = await store.updateProject(owner, {
      project: {
        ...project,
        style: { ...project.style, referenceImageAssetIds: [submittedAsset.id] },
      },
      expectedRevision: project.revisionNumber,
      expectedUpdatedAt: project.updatedAt,
      saveRevisionSnapshot: false,
    });

    // Seed active factory workspace so setFactorySharing succeeds
    await driver
      .prepare(
        `INSERT OR IGNORE INTO organizations (id, name, slug, organization_type, status, created_at, updated_at)
         VALUES ('org_factory_partner', 'Partner Stitch Factory', 'partner-stitch-factory', 'factory', 'active', ?, ?)`,
      )
      .bind(NOW, NOW)
      .run();
    await driver
      .prepare(
        `INSERT OR IGNORE INTO users (id, email, display_name, password_hash, password_salt, role, organization_id, organization_name, status, is_org_owner, created_at, updated_at)
         VALUES ('usr_factory_partner', 'factory@partner.example', 'Factory Partner', 'hash', 'salt', 'factory', 'org_factory_partner', 'Partner Stitch Factory', 'active', 0, ?, ?)`,
      )
      .bind(NOW, NOW)
      .run();

    // Submit the pack & share with factory partner
    const workflowService = new SubmissionWorkflowService(store, r2, new AccountSessionService(store.driver));
    await workflowService.createSubmission(owner, updated.id, {
      customerNotes: 'Initial submission',
      confirmedByUser: true,
      includeSubmissionPdf: false,
    });
    await store.setFactorySharing(staff, updated.id, [factory.organizationId]);

    // Upload a NEW unsubmitted working-draft asset AFTER submission (defaults isSubmissionShared: true)
    await assetSvc.uploadProjectAsset(owner, {
      projectId: updated.id,
      fileName: 'secret-unsubmitted-draft.png',
      mimeType: 'image/png',
      assetCategory: 'artwork_graphic',
      encoding: 'base64',
      contentBase64OrUtf8: TINY_PNG_B64,
      isSubmissionShared: true,
    });

    // Factory account must be rejected (matches canDownloadProjectAsset === false for factory)
    await assert.rejects(
      () => buildProjectAssetsZip(factory, updated.id, store, assetSvc, r2),
      AuthorizationError,
      'Factory accounts must not bypass asset download RBAC via assets.zip',
    );

    // External staff receives ONLY the submitted snapshot's asset, NEVER the unsubmitted post-submission upload
    const staffBundle = await buildProjectAssetsZip(staff, updated.id, store, assetSvc, r2);
    const staffEntries = Object.keys(unzipSync(staffBundle.zipBytes));
    assert.ok(
      staffEntries.some((p) => p.endsWith('submitted-swatch.png')),
      `Staff ZIP should include submitted asset, got: ${staffEntries.join(', ')}`,
    );
    assert.ok(
      !staffEntries.some((p) => p.includes('secret-unsubmitted-draft.png')),
      `Staff ZIP must NOT leak unsubmitted post-submission draft asset, got: ${staffEntries.join(', ')}`,
    );
  } finally {
    driver.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Finding #2 & #7: deleting an unreferenced asset leaves project.updatedAt untouched (no 409) and all sample/compliance asset fields are collected & scrubbed', async () => {
  const base = buildBaseProject();

  // Unreferenced deletion must return the exact same object reference (no updatedAt bump)
  const unchanged = scrubDeletedAssetReferences(base, 'ast_does_not_exist', '2026-12-18T12:00:00.000Z');
  assert.strictEqual(unchanged, base, 'Unreferenced asset deletion must not clone project or bump updatedAt');

  // Populate sample round photos, measurement photos, child safety CPC, product cert, and supply chain evidence
  const richProject = TechPackProjectSchema.parse({
    ...base,
    materials: (base.materials ?? []).map((m, idx) =>
      idx === 0
        ? {
            ...m,
            compliance: {
              pfasStatus: 'not_assessed',
              rslStatus: 'not_assessed',
              rslReference: 'AFIRM RSL 2026 (version 11)',
              fiberSourcing: [],
              certificates: [],
              testReports: [],
              supplyChain: [
                {
                  id: 'sc_1',
                  tier: 'fabric_mill',
                  name: 'Mill A',
                  countryCode: 'PK',
                  region: '',
                  notes: '',
                  evidenceAssetIds: ['ast_sc_1'],
                },
              ],
            },
          }
        : m,
    ),
    compliance: {
      targetMarkets: ['US'],
      childSafety: {
        isChildrensProduct: true,
        isUpperOuterwear: false,
        drawstrings: [],
        isSleepwear: false,
        isTightFitting: false,
        cpcReference: 'CPC-01',
        cpcLaboratory: 'Intertek',
        cpcAssetId: 'ast_cpc_1',
      },
      productCertificates: [
        {
          id: 'pcert_1',
          scheme: 'oeko_tex_standard_100',
          certificateNumber: 'OEKO-123',
          issuer: 'Hohenstein',
          assetId: 'ast_pcert_1',
        },
      ],
    },
    sampleRounds: [
      {
        id: 'sr_1',
        roundNumber: 1,
        stage: 'proto',
        sizeCode: 'M',
        cutFromRevisionNumber: 1,
        createdAt: NOW,
        createdByUserId: 'usr_1',
        photoAssetIds: ['ast_sr_photo'],
        measurements: [
          {
            pomId: base.pointsOfMeasure[0].id,
            pomCode: base.pointsOfMeasure[0].pomCode,
            pomName: base.pointsOfMeasure[0].name,
            unit: 'in',
            specValue: 20,
            toleranceMinus: 0.5,
            tolerancePlus: 0.5,
            photoAssetIds: ['ast_srm_photo'],
          },
        ],
        comments: [],
      },
    ],
  });

  const collected = new Set(collectReferencedAssetIds(richProject));
  for (const expectedId of ['ast_sr_photo', 'ast_srm_photo', 'ast_cpc_1', 'ast_pcert_1', 'ast_sc_1']) {
    assert.ok(collected.has(expectedId), `collectReferencedAssetIds must include ${expectedId}`);
    const scrubbed = scrubDeletedAssetReferences(richProject, expectedId, '2026-12-18T12:00:00.000Z');
    assert.notStrictEqual(scrubbed, richProject, `scrubbing ${expectedId} should produce a new project`);
    assert.ok(
      !collectReferencedAssetIds(scrubbed).includes(expectedId),
      `scrubbing ${expectedId} must remove it completely`,
    );
  }

  // Live store test: deleting unreferenced asset must not cause 409 on subsequent save
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-del-409-'));
  const driver = new NodeSqliteD1Driver(path.join(tmpDir, 'test.sqlite'));
  const store = new SqliteTechPackStore(driver);
  const r2 = new EphemeralFilesystemR2Driver(path.join(tmpDir, 'r2'));
  const assetSvc = new ProjectAssetStorageService(driver, r2, store);
  try {
    const owner = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const p = await store.createProject(owner, {
      styleCode: 'RUN-DEL-409',
      styleName: 'Delete Safety Tee',
      categoryId: 'tshirts_polos',
    });
    const uploaded = await assetSvc.uploadProjectAsset(owner, {
      projectId: p.id,
      fileName: 'unused.png',
      mimeType: 'image/png',
      assetCategory: 'reference_image',
      encoding: 'base64',
      contentBase64OrUtf8: TINY_PNG_B64,
    });
    await assetSvc.deleteProjectAsset(owner, p.id, uploaded.id);

    // Subsequent save with original expectedUpdatedAt must succeed without 409!
    const saved = await store.updateProject(owner, {
      project: { ...p, style: { ...p.style, styleName: 'Delete Safety Tee v2' } },
      expectedRevision: p.revisionNumber,
      expectedUpdatedAt: p.updatedAt,
      saveRevisionSnapshot: false,
    });
    assert.equal(saved.style.styleName, 'Delete Safety Tee v2');
  } finally {
    driver.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Finding #3: PDF export succeeds when serif headings contain ½, ¼, ¾, and ² (oz/yd²)', async () => {
  const project = buildBaseProject();
  const snapshot = captureConsistentExportSource({
    project,
    revisions: [],
    submissions: [],
    sourceType: 'live_draft',
  });
  const config = createDefaultPdfConfigurationForPreset('comprehensive_factory_tech_pack');
  const result = await renderTechPackPdfDocument(snapshot, config, 'Customer Alpha');

  assert.ok(result.pdfBytes.byteLength > 2000, 'PDF with ½, ¼, ¾, ² in serif titles must render cleanly');
  assert.ok(result.pageCount >= 1);
});

test('Finding #4: parseMeasureInput accepts standard 1/8-inch decimals (20.125, 1.375, 22.625) while keeping comma 1,250 ambiguous', () => {
  assert.deepEqual(parseMeasureInput('20.125'), { value: 20.125 });
  assert.deepEqual(parseMeasureInput('1.375'), { value: 1.375 });
  assert.deepEqual(parseMeasureInput('20.625'), { value: 20.625 });
  assert.deepEqual(parseMeasureInput('20.875'), { value: 20.875 });
  assert.deepEqual(parseMeasureInput('1.125'), { value: 1.125 });
  assert.deepEqual(parseMeasureInput('20 1/8'), { value: 20.125 });
  // Comma thousands ambiguity must remain guarded
  assert.ok('error' in parseMeasureInput('1,250'));
});

test('Finding #5 & #6: material edits & code renames stay synced with BOM, clearing fields clears BOM, and deleting last material prunes BOM', () => {
  const base = buildBaseProject();
  const firstMat = must(base.materials)[0];

  // Rename materialCode -> both materialCode & partCode on linked BOM must update
  const renamed = updateMaterialCode(base, firstMat.id, 'SHELL-99', NOW);
  const renamedBom = must(renamed.bomEntries.find((b) => b.materialId === firstMat.id));
  assert.equal(renamedBom.materialCode, 'SHELL-99');
  assert.equal(renamedBom.partCode, 'SHELL-99');

  // Set then clear supplierRef & weightSpec -> synced BOM must reflect cleared values
  const withSupplier = updateMaterial(
    renamed,
    firstMat.id,
    (m) => ({ ...m, supplierRef: 'Mill One', finishTreatment: 'DWR' }),
    NOW,
    'usr_1',
  );
  assert.equal(must(withSupplier.bomEntries.find((b) => b.materialId === firstMat.id)).supplierRef, 'Mill One');

  const cleared = updateMaterial(
    withSupplier,
    firstMat.id,
    (m) => ({
      ...m,
      supplierRef: '',
      finishTreatment: '',
      weightSpec: createMissingTraceableNumber('usr_1', NOW),
    }),
    NOW,
    'usr_1',
  );
  const clearedBom = must(cleared.bomEntries.find((b) => b.materialId === firstMat.id));
  assert.equal(clearedBom.supplierRef, '', 'Clearing material supplier must clear synced BOM supplier');
  assert.equal(clearedBom.finishAndPerformance, '', 'Clearing finishTreatment must clear synced BOM finish');
  assert.equal(clearedBom.weightSpec.value, null, 'Clearing weightSpec must clear synced BOM weight');

  // Deleting ALL materials + running syncBomEntriesFromMaterials must prune linked BOM rows
  const allRemoved = syncBomEntriesFromMaterials({ ...cleared, materials: [] }, 'usr_1', NOW);
  assert.equal(
    allRemoved.bomEntries.filter((b) => Boolean(b.materialId)).length,
    0,
    'Deleting the last material must prune all linked BOM entries',
  );
});

test('Finding #10: Excel banner, custom size codes, and untrimmed CSV formula strings are neutralized', async () => {
  assert.equal(escapeCsvFormulaCell(' =CMD|calc'), "' =CMD|calc");
  assert.equal(escapeCsvFormulaCell('\n=1+1'), "'\n=1+1");

  const base = buildBaseProject();
  const injected = TechPackProjectSchema.parse({
    ...base,
    style: {
      ...base.style,
      styleCode: '=HYPERLINK("http://evil")',
      styleName: 'Test Style',
    },
    sizeSystem: {
      ...base.sizeSystem,
      sizes: base.sizeSystem.sizes.map((s, idx) => (idx === 0 ? { ...s, code: '+M', label: '+M' } : s)),
    },
    materials: (base.materials ?? []).map((m, idx) => (idx === 0 ? { ...m, materialName: ' =1+1' } : m)),
  });

  const csv = buildBomCsv(injected);
  assert.match(csv, /' =1\+1/, 'Untrimmed leading-space formula must be escaped in BOM CSV');

  const xlsxBytes = await buildTechPackExcelWorkbook(injected);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(xlsxBytes) as never);
  const bannerVal = String(must(wb.getWorksheet('Overview')).getCell('A1').value ?? '');
  assert.ok(bannerVal.startsWith("'="), `Overview!A1 banner must neutralize leading formula char, got: ${bannerVal}`);
});

test('Finding #11: POST /api/v1/team/invitations rejects NaN expiresInHours with HTTP 400 (never 500)', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-team-nan-'));
  const driver = new NodeSqliteD1Driver(path.join(tmpDir, 'test.sqlite'));
  const store = new SqliteTechPackStore(driver);
  const r2 = new EphemeralFilesystemR2Driver(path.join(tmpDir, 'r2'));
  const assetSvc = new ProjectAssetStorageService(driver, r2, store);

  const app = createTechPackExpressApp({
    projectStore: store,
    r2Driver: r2,
    assetService: assetSvc,
    autoBackup: null,
    env: { ...process.env, NODE_ENV: 'test', ALLOW_DEV_AUTH_FIXTURES: 'true' },
  });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;
    // Seed org & org owner in users table so requireBrandOrgOwner succeeds
    await driver
      .prepare(
        `INSERT OR IGNORE INTO organizations (id, name, slug, organization_type, status, created_at, updated_at)
         VALUES ('org_alpha', 'Alpha Brand', 'alpha-brand', 'customer', 'active', ?, ?)`,
      )
      .bind(NOW, NOW)
      .run();
    await driver
      .prepare(
        `INSERT INTO users (id, email, display_name, password_hash, password_salt, role, organization_id, organization_name, status, is_org_owner, created_at, updated_at)
         VALUES (?, ?, 'Alpha Owner', 'hash', 'salt', 'customer', ?, 'Alpha Brand', 'active', 1, ?, ?)`,
      )
      .bind(
        DEV_FIXTURE_IDENTITIES.customer_alpha.userId,
        DEV_FIXTURE_IDENTITIES.customer_alpha.email,
        DEV_FIXTURE_IDENTITIES.customer_alpha.organizationId,
        NOW,
        NOW,
      )
      .run();

    const res = await fetch(`${base}/api/v1/team/invitations`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-dev-actor-fixture': 'customer_alpha',
      },
      body: JSON.stringify({
        email: 'teammate@alphaapparel.com',
        expiresInHours: 'not-a-number',
      }),
    });
    assert.equal(res.status, 400, `Expected 400 BAD_REQUEST for NaN expiresInHours, got ${res.status}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    driver.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Factory accounts are blocked from saving/deleting mapping profiles and deleting PDF presets (repository & HTTP 403)', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-factory-authz-'));
  const driver = new NodeSqliteD1Driver(path.join(tmpDir, 'test.sqlite'));
  const store = new SqliteTechPackStore(driver);
  const r2 = new EphemeralFilesystemR2Driver(path.join(tmpDir, 'r2'));
  const assetSvc = new ProjectAssetStorageService(driver, r2, store);

  const factoryInCustomerOrg = {
    userId: 'usr_factory_same_org',
    email: 'factory-same-org@partner.example',
    displayName: 'Factory Same Org',
    role: 'factory' as const,
    organizationId: DEV_FIXTURE_IDENTITIES.customer_alpha.organizationId,
    organizationName: DEV_FIXTURE_IDENTITIES.customer_alpha.organizationName,
    accountStatus: 'active' as const,
    isDevelopmentFixture: false,
  };

  const sampleMappingConfig = ImportMappingConfigurationSchema.parse({
    targetDomain: 'bom',
    headerRowIndex: 0,
    columnRules: [],
  });
  const samplePdfConfig = createDefaultPdfConfigurationForPreset('comprehensive_factory_tech_pack');

  try {
    // 1. Repository-level checks: customer, staff, and admin retain existing save/delete behavior
    for (const actor of [
      DEV_FIXTURE_IDENTITIES.customer_alpha,
      DEV_FIXTURE_IDENTITIES.run_staff,
      DEV_FIXTURE_IDENTITIES.run_admin,
    ]) {
      const savedProfile = await store.saveMappingProfile(actor, {
        name: `Profile by ${actor.role}`,
        targetDomain: 'bom',
        config: sampleMappingConfig,
      });
      assert.equal(savedProfile.organizationId, actor.organizationId);

      // Even if a factory actor shares the same organizationId, it cannot overwrite or delete the profile
      if (actor.role === 'customer') {
        await assert.rejects(
          () =>
            store.saveMappingProfile(factoryInCustomerOrg, {
              id: savedProfile.id,
              name: 'Factory Overwrite Attempt',
              targetDomain: 'bom',
              config: sampleMappingConfig,
            }),
          AuthorizationError,
        );
        await assert.rejects(
          () => store.deleteMappingProfile(factoryInCustomerOrg, savedProfile.id),
          AuthorizationError,
        );
      }

      await store.deleteMappingProfile(actor, savedProfile.id);

      const savedPreset = await store.savePdfLayoutPreset(actor, {
        name: `Preset by ${actor.role}`,
        scope: 'workspace',
        configuration: samplePdfConfig,
      });
      assert.equal(savedPreset.organizationId, actor.organizationId);

      if (actor.role === 'customer') {
        await assert.rejects(
          () => store.deletePdfLayoutPreset(factoryInCustomerOrg, savedPreset.id),
          AuthorizationError,
        );
      }

      await store.deletePdfLayoutPreset(actor, savedPreset.id);
    }

    // Factory actor must receive AuthorizationError even for nonexistent IDs (no 404 oracle)
    await assert.rejects(
      () =>
        store.saveMappingProfile(factoryInCustomerOrg, {
          name: 'CANARY_FACTORY_PROFILE',
          targetDomain: 'bom',
          config: sampleMappingConfig,
        }),
      AuthorizationError,
    );
    await assert.rejects(
      () => store.deleteMappingProfile(factoryInCustomerOrg, 'nonexistent-canary-profile'),
      AuthorizationError,
    );
    await assert.rejects(
      () => store.deletePdfLayoutPreset(factoryInCustomerOrg, 'nonexistent-canary-preset'),
      AuthorizationError,
    );

    // 2. HTTP-level verification with a real authenticated factory session (cookie + CSRF)
    const testEnv: NodeJS.ProcessEnv = {
      ...process.env,
      NODE_ENV: 'test',
      ALLOW_DEV_AUTH_FIXTURES: 'false',
      ADMIN_BOOTSTRAP_TOKEN: 'bootstrap-secret-factory-test-1234',
    };
    const app = createTechPackExpressApp({
      projectStore: store,
      r2Driver: r2,
      assetService: assetSvc,
      autoBackup: null,
      env: testEnv,
    });
    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const port = (server.address() as AddressInfo).port;
      const base = `http://127.0.0.1:${port}`;
      const extractCookie = (res: Response): string => {
        const raw = res.headers.get('set-cookie') ?? '';
        const match = raw.match(/run_tp_session=[^;]+/);
        return match ? match[0] : '';
      };

      const req = async (
        method: string,
        urlPath: string,
        opts?: { cookie?: string; csrfToken?: string; body?: unknown },
      ) => {
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          Origin: base,
        };
        if (opts?.cookie) headers.Cookie = opts.cookie;
        if (opts?.csrfToken) headers['x-csrf-token'] = opts.csrfToken;
        return fetch(`${base}${urlPath}`, {
          method,
          headers,
          body: opts?.body !== undefined ? JSON.stringify(opts.body) : undefined,
        });
      };

      // Bootstrap admin, invite a factory account, and accept to obtain a real factory session
      const bootRes = await req('POST', '/api/v1/auth/bootstrap-admin', {
        body: {
          bootstrapSecret: 'bootstrap-secret-factory-test-1234',
          email: 'admin@factory-test.example',
          displayName: 'RUN Admin',
          password: 'AdminPassword123',
        },
      });
      assert.equal(bootRes.status, 201);
      const adminCookie = extractCookie(bootRes);
      const adminData = (await bootRes.json()) as { csrfToken: string };

      const inviteRes = await req('POST', '/api/v1/auth/invitations', {
        cookie: adminCookie,
        csrfToken: adminData.csrfToken,
        body: {
          email: 'qa@factory-partner.example',
          role: 'factory',
          organizationName: 'Partner Stitch Factory',
        },
      });
      assert.equal(inviteRes.status, 201);
      const inviteData = (await inviteRes.json()) as { previewInvitationToken: string };

      const acceptRes = await req('POST', '/api/v1/auth/invitations/accept', {
        body: {
          token: inviteData.previewInvitationToken,
          displayName: 'Factory QA',
          password: 'FactoryPassword123',
        },
      });
      assert.equal(acceptRes.status, 201);
      const cookie = extractCookie(acceptRes);
      const factorySession = (await acceptRes.json()) as { csrfToken: string; user: { role: string } };
      assert.equal(factorySession.user.role, 'factory');
      const csrfToken = factorySession.csrfToken;

      // All three mutation endpoints must return HTTP 403 for an authenticated factory session
      const saveProfileRes = await req('POST', '/api/v1/imports/mapping-profiles', {
        cookie,
        csrfToken,
        body: {
          name: 'CANARY_FACTORY_PROFILE',
          targetDomain: 'bom',
          config: { targetDomain: 'bom', headerRowIndex: 0, columnRules: [] },
        },
      });
      assert.equal(saveProfileRes.status, 403, `Expected 403 on POST mapping-profiles, got ${saveProfileRes.status}`);

      const deleteProfileRes = await req('DELETE', '/api/v1/imports/mapping-profiles/nonexistent-canary-profile', {
        cookie,
        csrfToken,
      });
      assert.equal(
        deleteProfileRes.status,
        403,
        `Expected 403 on DELETE mapping-profiles, got ${deleteProfileRes.status}`,
      );

      const deletePresetRes = await req('DELETE', '/api/v1/pdf-presets/nonexistent-canary-preset', {
        cookie,
        csrfToken,
      });
      assert.equal(deletePresetRes.status, 403, `Expected 403 on DELETE pdf-presets, got ${deletePresetRes.status}`);

      // Read endpoints remain unaffected
      const listProfilesRes = await req('GET', '/api/v1/imports/mapping-profiles', { cookie });
      assert.equal(listProfilesRes.status, 200);
      const listPresetsRes = await req('GET', '/api/v1/pdf-presets', { cookie });
      assert.equal(listPresetsRes.status, 200);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    driver.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
