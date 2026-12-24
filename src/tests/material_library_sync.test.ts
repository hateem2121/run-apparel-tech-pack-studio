import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTechPackExpressApp } from '../../server';
import type {
  LibraryColorwayRecord,
  LibraryMaterialRecord,
  PropagateLibraryItemResult,
} from '../domain/materialLibrarySchemas';
import { instantiateColorwayFromLibrary, instantiateMaterialFromLibrary } from '../domain/materialLibrarySync';
import {
  createMissingTraceableNumber,
  createMissingTraceableString,
  createUserTraceableNumber,
  createUserTraceableString,
  type TechPackProject,
} from '../domain/schemas';
import {
  EphemeralFilesystemR2Driver,
  type ID1CompatibleSqlDriver,
  type ID1PreparedStatement,
  NodeSqliteD1Driver,
} from '../server/cloudStorageAbstraction';
import { runSynchronousMigrations } from '../server/migrations';
import { AccountSessionService } from '../server/securityService';
import { SqliteTechPackStore } from '../server/sqliteRepository';
import { AuthorizationError, DEV_FIXTURE_IDENTITIES } from '../services/authService';
import type { ActorIdentity } from '../services/contracts';

function extractCookie(res: Response): string {
  const raw = res.headers.get('set-cookie') ?? '';
  const match = raw.match(/run_tp_session=[^;]+/);
  return match ? match[0] : '';
}

function makeFabricSpec(
  overrides: Partial<{
    materialCode: string;
    materialName: string;
    composition: string;
    weightGsm: number;
    supplierRef: string;
    supplierMaterialCode: string;
    finishTreatment: string;
    shrinkage: string;
  }> = {},
) {
  const ts = new Date().toISOString();
  return {
    materialCode: overrides.materialCode ?? 'LIB-FAB-01',
    materialName: overrides.materialName ?? 'Heavyweight Organic French Terry',
    materialClass: 'fabric' as const,
    garmentLayer: 'outer_shell' as const,
    materialType: 'knit_fabric' as const,
    knitOrWoven: 'knit' as const,
    structureDescription: '3-end loop-back terry',
    compositionFibers: [{ fiberName: 'Organic Cotton', percentage: 100 }],
    compositionSummary: createUserTraceableString(overrides.composition ?? '100% Organic Cotton', 'usr_test', ts),
    weightSpec: createUserTraceableNumber(overrides.weightGsm ?? 420, 'usr_test', ts),
    weightUnit: 'gsm' as const,
    fullWidth: createMissingTraceableNumber('usr_test', ts),
    usableWidth: createUserTraceableNumber(175, 'usr_test', ts),
    widthUnit: 'cm' as const,
    colorOrShadeNote: 'PFD ready for garment dye',
    finishTreatment: overrides.finishTreatment ?? 'Enzyme wash',
    coatingOrLamination: '',
    stretchProperties: '',
    shrinkageRequirement: createUserTraceableString(overrides.shrinkage ?? '±3% warp/weft', 'usr_test', ts),
    performanceProperties: '',
    placementUsage: 'Body & sleeves',
    supplierRef: overrides.supplierRef ?? 'Mill Alpha Textiles',
    supplierMaterialCode: overrides.supplierMaterialCode ?? 'MA-FT-420',
    approvedAlternatives: [],
    testingRequirements: '',
    supportingAssetIds: [],
    verificationStatus: 'unverified' as const,
    notes: 'Core seasonal hoodie shell',
  };
}

function makeTrimSpec(
  overrides: Partial<{
    materialCode: string;
    materialName: string;
    supplierRef: string;
    supplierMaterialCode: string;
    finishTreatment: string;
  }> = {},
) {
  const ts = new Date().toISOString();
  return {
    materialCode: overrides.materialCode ?? 'LIB-ZIP-01',
    materialName: overrides.materialName ?? 'YKK #5 AquaGuard Centre-Front Zipper',
    materialClass: 'trim' as const,
    trimSpecs: {
      subtype: 'zipper' as const,
      sizeOrGauge: '#5 coil',
      lengthSpec: '68 cm open-end',
      finishNote: 'Matte black PU',
    },
    materialType: 'hardware_metal_plastic' as const,
    knitOrWoven: 'not_applicable' as const,
    structureDescription: '',
    compositionFibers: [],
    compositionSummary: createUserTraceableString('Matte black alloy + recycled nylon tape', 'usr_test', ts),
    weightSpec: createMissingTraceableNumber('usr_test', ts),
    weightUnit: 'not_applicable' as const,
    fullWidth: createMissingTraceableNumber('usr_test', ts),
    usableWidth: createMissingTraceableNumber('usr_test', ts),
    widthUnit: 'not_applicable' as const,
    colorOrShadeNote: '',
    finishTreatment: overrides.finishTreatment ?? 'Matte black waterproof',
    coatingOrLamination: '',
    stretchProperties: '',
    shrinkageRequirement: createMissingTraceableString('usr_test', ts),
    performanceProperties: '',
    placementUsage: 'Centre front opening',
    supplierRef: overrides.supplierRef ?? 'YKK Japan',
    supplierMaterialCode: overrides.supplierMaterialCode ?? 'YKK-5AQ-BLK-01',
    approvedAlternatives: [],
    testingRequirements: '',
    supportingAssetIds: [],
    verificationStatus: 'unverified' as const,
    notes: '',
  };
}

function makeColorwaySpec(
  overrides: Partial<{
    code: string;
    name: string;
    pantone: string;
    hexPreview: string;
  }> = {},
) {
  const ts = new Date().toISOString();
  return {
    code: overrides.code ?? 'LIB-OBS',
    name: overrides.name ?? 'Obsidian Black',
    pantoneOrColorRef: createUserTraceableString(overrides.pantone ?? '19-4006 TCX', 'usr_test', ts),
    colorStandardSystem: 'pantone_tcx' as const,
    hexPreview: overrides.hexPreview ?? '#1D1F1A',
    status: 'active' as const,
    notes: 'Core brand black',
  };
}

test('Brand-scoped SQLite material library enforces org isolation, CSRF, where-used counts, draft propagation, BOM sync, detach, and immutable submissions', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-material-library-'));
  const dbPath = path.join(tmpDir, 'studio.sqlite');
  const driver = new NodeSqliteD1Driver(dbPath);
  const store = new SqliteTechPackStore(driver);
  // Seed legacy projects to verify migration 0013 preserves existing data cleanly
  store.seedDevelopmentStarterIfEmpty();

  const r2 = new EphemeralFilesystemR2Driver(path.join(tmpDir, 'r2'));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'test',
    ALLOW_DEV_AUTH_FIXTURES: 'false',
    ADMIN_BOOTSTRAP_TOKEN: 'bootstrap-library-secret-1234',
  };
  const accountSvc = new AccountSessionService(driver, { env });
  const app = createTechPackExpressApp({
    projectStore: store,
    r2Driver: r2,
    accountService: accountSvc,
    autoBackup: null,
    env,
  });

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;
    const originHeaders = { 'Content-Type': 'application/json', Origin: base };

    // 1. Bootstrap admin & create Brand A and Brand B accounts
    const bootRes = await fetch(`${base}/api/v1/auth/bootstrap-admin`, {
      method: 'POST',
      headers: originHeaders,
      body: JSON.stringify({
        bootstrapSecret: 'bootstrap-library-secret-1234',
        email: 'admin@wear-run.example',
        displayName: 'RUN Admin',
        password: 'AdminPassword123',
      }),
    });
    assert.equal(bootRes.status, 201);
    const adminCookie = extractCookie(bootRes);
    const { csrfToken: adminCsrf } = (await bootRes.json()) as { csrfToken: string };

    const createBrandSession = async (email: string, orgName: string, displayName: string) => {
      const invRes = await fetch(`${base}/api/v1/auth/invitations`, {
        method: 'POST',
        headers: { ...originHeaders, Cookie: adminCookie, 'x-csrf-token': adminCsrf },
        body: JSON.stringify({ email, role: 'customer', organizationName: orgName }),
      });
      assert.equal(invRes.status, 201);
      const { previewInvitationToken } = (await invRes.json()) as { previewInvitationToken: string };

      const accRes = await fetch(`${base}/api/v1/auth/invitations/accept`, {
        method: 'POST',
        headers: originHeaders,
        body: JSON.stringify({ token: previewInvitationToken, displayName, password: 'BrandPassword123' }),
      });
      assert.equal(accRes.status, 201);
      const cookie = extractCookie(accRes);
      const body = (await accRes.json()) as { csrfToken: string; user: { id: string; organizationId: string } };
      return {
        cookie,
        csrf: body.csrfToken,
        userId: body.user.id,
        orgId: body.user.organizationId,
        headers: { ...originHeaders, Cookie: cookie, 'x-csrf-token': body.csrfToken },
      };
    };

    const brandA = await createBrandSession('designer@alpha.example', 'Brand Alpha', 'Alpha Designer');
    const brandB = await createBrandSession('designer@beta.example', 'Brand Beta', 'Beta Designer');

    // 2. CSRF protection check: missing x-csrf-token must be rejected with 403
    const csrfFail = await fetch(`${base}/api/v1/library/materials`, {
      method: 'POST',
      headers: { ...originHeaders, Cookie: brandA.cookie },
      body: JSON.stringify({ spec: makeFabricSpec() }),
    });
    assert.equal(csrfFail.status, 403, 'POST /api/v1/library/materials must enforce CSRF token');

    // 3. Brand A creates a library fabric, trim, and colorway
    const createFabRes = await fetch(`${base}/api/v1/library/materials`, {
      method: 'POST',
      headers: brandA.headers,
      body: JSON.stringify({ spec: makeFabricSpec() }),
    });
    assert.equal(createFabRes.status, 201);
    const { material: libFabric } = (await createFabRes.json()) as { material: LibraryMaterialRecord };
    assert.equal(libFabric.version, 1);
    assert.equal(libFabric.materialClass, 'fabric');
    assert.equal(libFabric.organizationId, brandA.orgId);

    const createTrimRes = await fetch(`${base}/api/v1/library/materials`, {
      method: 'POST',
      headers: brandA.headers,
      body: JSON.stringify({ spec: makeTrimSpec() }),
    });
    assert.equal(createTrimRes.status, 201);
    const { material: libTrim } = (await createTrimRes.json()) as { material: LibraryMaterialRecord };
    assert.equal(libTrim.materialClass, 'trim');

    const createCwRes = await fetch(`${base}/api/v1/library/colorways`, {
      method: 'POST',
      headers: brandA.headers,
      body: JSON.stringify({ spec: makeColorwaySpec() }),
    });
    assert.equal(createCwRes.status, 201);
    const { colorway: libCw } = (await createCwRes.json()) as { colorway: LibraryColorwayRecord };
    assert.equal(libCw.version, 1);

    // 4. Brand isolation: Brand B sees 0 items and gets 404 when reading/updating/propagating Brand A's items
    const listBMat = await fetch(`${base}/api/v1/library/materials`, { headers: brandB.headers });
    assert.equal(listBMat.status, 200);
    assert.equal(((await listBMat.json()) as { materials: unknown[] }).materials.length, 0);

    const listBCw = await fetch(`${base}/api/v1/library/colorways`, { headers: brandB.headers });
    assert.equal(listBCw.status, 200);
    assert.equal(((await listBCw.json()) as { colorways: unknown[] }).colorways.length, 0);

    const readCross = await fetch(`${base}/api/v1/library/materials/${libFabric.id}`, { headers: brandB.headers });
    assert.equal(readCross.status, 404, 'Brand B must not read Brand A library material');

    const updateCross = await fetch(`${base}/api/v1/library/materials/${libFabric.id}`, {
      method: 'PUT',
      headers: brandB.headers,
      body: JSON.stringify({ spec: makeFabricSpec({ materialName: 'Hijacked' }) }),
    });
    assert.equal(updateCross.status, 404, 'Brand B must not update Brand A library material');

    const propCross = await fetch(`${base}/api/v1/library/items/${libFabric.id}/propagate`, {
      method: 'POST',
      headers: brandB.headers,
      body: JSON.stringify({ itemType: 'material' }),
    });
    assert.equal(propCross.status, 404, 'Brand B must not propagate Brand A library material');

    // Search & filter check for Brand A
    const searchFab = await fetch(`${base}/api/v1/library/materials?materialClass=fabric&search=French%20Terry`, {
      headers: brandA.headers,
    });
    assert.equal(searchFab.status, 200);
    assert.equal(((await searchFab.json()) as { materials: LibraryMaterialRecord[] }).materials.length, 1);

    // 5. Create 3 Brand A projects:
    //    - Style 1 (draft): linked fabric + linked trim + linked colorway, with custom BOM consumption
    //    - Style 2 (draft): detached fabric copy + linked trim (then detached later)
    //    - Style 3 (submitted): linked fabric + linked trim -> submitted snapshot MUST stay immutable!
    const createProject = async (styleCode: string, styleName: string): Promise<TechPackProject> => {
      const res = await fetch(`${base}/api/v1/projects`, {
        method: 'POST',
        headers: brandA.headers,
        body: JSON.stringify({ styleCode, styleName, categoryId: 'hoodies_sweatshirts' }),
      });
      assert.equal(res.status, 201);
      return ((await res.json()) as { project: TechPackProject }).project;
    };

    const saveProject = async (project: TechPackProject, expectedUpdatedAt: string): Promise<TechPackProject> => {
      const res = await fetch(`${base}/api/v1/projects/${project.id}`, {
        method: 'PUT',
        headers: brandA.headers,
        body: JSON.stringify({
          project,
          expectedRevision: project.revisionNumber,
          expectedUpdatedAt,
          saveRevisionSnapshot: false,
        }),
      });
      assert.equal(res.status, 200);
      return ((await res.json()) as { project: TechPackProject }).project;
    };

    let style1 = await createProject('HD-101', 'Core Pullover Hoodie');
    let style2 = await createProject('HD-102', 'Detached Override Hoodie');
    let style3 = await createProject('HD-103', 'Submitted Archive Hoodie');

    // Attach linked fabric, linked trim, and linked colorway to Style 1
    const res1 = instantiateMaterialFromLibrary(style1, libFabric, 'linked', brandA.userId);
    const style1FabId = res1.created.id;
    // Set custom factory BOM consumption on Style 1's synced BOM row to ensure propagation preserves it
    res1.project = {
      ...res1.project,
      bomEntries: res1.project.bomEntries.map((b) =>
        b.materialId === style1FabId
          ? { ...b, consumptionPerUnit: createUserTraceableNumber(1.65, brandA.userId, new Date().toISOString()) }
          : b,
      ),
    };
    const res1Trim = instantiateMaterialFromLibrary(res1.project, libTrim, 'linked', brandA.userId);
    const res1Cw = instantiateColorwayFromLibrary(res1Trim.project, libCw, 'linked');
    style1 = await saveProject(res1Cw.project, style1.updatedAt);

    // Attach detached fabric and linked trim to Style 2
    const res2Fab = instantiateMaterialFromLibrary(style2, libFabric, 'detached', brandA.userId);
    const res2Trim = instantiateMaterialFromLibrary(res2Fab.project, libTrim, 'linked', brandA.userId);
    const style2TrimId = res2Trim.created.id;
    style2 = await saveProject(res2Trim.project, style2.updatedAt);

    // Attach linked fabric and linked trim to Style 3, then submit Style 3
    const res3Fab = instantiateMaterialFromLibrary(style3, libFabric, 'linked', brandA.userId);
    const res3Trim = instantiateMaterialFromLibrary(res3Fab.project, libTrim, 'linked', brandA.userId);
    style3 = await saveProject(res3Trim.project, style3.updatedAt);

    const submitRes = await fetch(`${base}/api/v1/projects/${style3.id}/submissions`, {
      method: 'POST',
      headers: brandA.headers,
      body: JSON.stringify({
        customerNotes: 'Frozen production submission',
        confirmedByUser: true,
        includeSubmissionPdf: false,
      }),
    });
    assert.equal(submitRes.status, 201);
    const { submission: style3Submission } = (await submitRes.json()) as {
      submission: { id: string };
    };
    const subRowBefore = await driver
      .prepare('SELECT immutable_payload_json FROM submissions WHERE id = ?')
      .bind(style3Submission.id)
      .first<{ immutable_payload_json: string }>();
    assert.ok(subRowBefore?.immutable_payload_json);
    const originalSubmissionPayload = subRowBefore.immutable_payload_json;
    const revRowBefore = await driver
      .prepare('SELECT snapshot_json FROM project_revisions WHERE project_id = ? ORDER BY revision_number DESC LIMIT 1')
      .bind(style3.id)
      .first<{ snapshot_json: string }>();
    assert.ok(revRowBefore?.snapshot_json);

    // 6. Verify where-used counts before propagation
    //    libFabric is linked in Style 1 (draft) and Style 3 (submitted), detached in Style 2
    const fabDetailRes = await fetch(`${base}/api/v1/library/materials/${libFabric.id}`, {
      headers: brandA.headers,
    });
    assert.equal(fabDetailRes.status, 200);
    const { material: fabDetail } = (await fabDetailRes.json()) as { material: LibraryMaterialRecord };
    assert.equal(fabDetail.whereUsedCount, 2, 'Linked count excludes detached copy');
    assert.equal(fabDetail.linkedDraftCount, 1, 'Only Style 1 is a linked draft');

    // 7. Update library fabric to v2 (new weight 460 GSM, new supplier code) and propagate
    const updateFabRes = await fetch(`${base}/api/v1/library/materials/${libFabric.id}`, {
      method: 'PUT',
      headers: brandA.headers,
      body: JSON.stringify({
        spec: makeFabricSpec({
          materialName: 'Heavyweight Organic French Terry 460',
          weightGsm: 460,
          supplierRef: 'Mill Alpha Updated',
          supplierMaterialCode: 'MA-FT-460-V2',
          finishTreatment: 'Brushed + Enzyme Wash',
        }),
      }),
    });
    assert.equal(updateFabRes.status, 200);
    const { material: fabV2 } = (await updateFabRes.json()) as { material: LibraryMaterialRecord };
    assert.equal(fabV2.version, 2);

    const propFabRes = await fetch(`${base}/api/v1/library/items/${libFabric.id}/propagate`, {
      method: 'POST',
      headers: brandA.headers,
      body: JSON.stringify({ itemType: 'material' }),
    });
    assert.equal(propFabRes.status, 200);
    const { result: propFabResult } = (await propFabRes.json()) as { result: PropagateLibraryItemResult };

    assert.deepEqual(propFabResult.updatedProjectIds, [style1.id]);
    assert.equal(propFabResult.libraryVersion, 2);
    const skippedReasons = new Map(propFabResult.skippedProjects.map((s) => [s.projectId, s.reason]));
    assert.equal(skippedReasons.get(style2.id), 'detached', 'Detached copy on Style 2 must be skipped');
    assert.equal(skippedReasons.get(style3.id), 'not_draft', 'Submitted Style 3 must be skipped');

    // Verify Style 1 updated fabric AND synced BOM while preserving factory consumption
    const reloadStyle1 = (
      (await (await fetch(`${base}/api/v1/projects/${style1.id}`, { headers: brandA.headers })).json()) as {
        project: TechPackProject;
      }
    ).project;
    const updatedMat1 = reloadStyle1.materials?.find((m) => m.id === style1FabId);
    assert.ok(updatedMat1);
    assert.equal(updatedMat1.libraryVersion, 2);
    assert.equal(updatedMat1.weightSpec.value, 460);
    assert.equal(updatedMat1.supplierMaterialCode, 'MA-FT-460-V2');
    const syncedBom1 = reloadStyle1.bomEntries.find((b) => b.materialId === style1FabId);
    assert.ok(syncedBom1);
    assert.equal(syncedBom1.weightSpec.value, '460 gsm');
    assert.equal(syncedBom1.supplierRef, 'Mill Alpha Updated');
    assert.equal(syncedBom1.consumptionPerUnit.value, 1.65, 'BOM sync must preserve factory consumption');

    // Verify Style 2 detached fabric was untouched (still 420 GSM)
    const reloadStyle2 = (
      (await (await fetch(`${base}/api/v1/projects/${style2.id}`, { headers: brandA.headers })).json()) as {
        project: TechPackProject;
      }
    ).project;
    const detachedMat2 = reloadStyle2.materials?.find((m) => m.libraryItemId === libFabric.id);
    assert.ok(detachedMat2);
    assert.equal(detachedMat2.weightSpec.value, 420);
    assert.equal(detachedMat2.syncMode, 'detached');

    // Verify Style 3 submitted snapshot AND revision snapshot are byte-for-byte untouched
    const subRowAfter = await driver
      .prepare('SELECT immutable_payload_json FROM submissions WHERE id = ?')
      .bind(style3Submission.id)
      .first<{ immutable_payload_json: string }>();
    assert.equal(subRowAfter?.immutable_payload_json, originalSubmissionPayload);
    const revRowAfter = await driver
      .prepare('SELECT snapshot_json FROM project_revisions WHERE project_id = ? ORDER BY revision_number DESC LIMIT 1')
      .bind(style3.id)
      .first<{ snapshot_json: string }>();
    assert.equal(revRowAfter?.snapshot_json, revRowBefore.snapshot_json);

    // 8. Detach behavior: detach linked trim on Style 2, then update trim in library and propagate
    const style2WithDetachedTrim: TechPackProject = {
      ...reloadStyle2,
      materials: (reloadStyle2.materials ?? []).map((m) =>
        m.id === style2TrimId ? { ...m, syncMode: 'detached' as const } : m,
      ),
    };
    style2 = await saveProject(style2WithDetachedTrim, reloadStyle2.updatedAt);

    const updateTrimRes = await fetch(`${base}/api/v1/library/materials/${libTrim.id}`, {
      method: 'PUT',
      headers: brandA.headers,
      body: JSON.stringify({
        spec: makeTrimSpec({ supplierMaterialCode: 'YKK-5AQ-BLK-V2' }),
      }),
    });
    assert.equal(updateTrimRes.status, 200);

    const propTrimRes = await fetch(`${base}/api/v1/library/items/${libTrim.id}/propagate`, {
      method: 'POST',
      headers: brandA.headers,
      body: JSON.stringify({ itemType: 'material' }),
    });
    assert.equal(propTrimRes.status, 200);
    const { result: propTrimResult } = (await propTrimRes.json()) as { result: PropagateLibraryItemResult };
    assert.deepEqual(propTrimResult.updatedProjectIds, [style1.id]);

    const reloadStyle2AfterTrim = (
      (await (await fetch(`${base}/api/v1/projects/${style2.id}`, { headers: brandA.headers })).json()) as {
        project: TechPackProject;
      }
    ).project;
    const trimOnStyle2 = reloadStyle2AfterTrim.materials?.find((m) => m.id === style2TrimId);
    assert.equal(trimOnStyle2?.supplierMaterialCode, 'YKK-5AQ-BLK-01', 'Detached trim must skip propagation');

    // 9. Colorway propagation check
    const updateCwRes = await fetch(`${base}/api/v1/library/colorways/${libCw.id}`, {
      method: 'PUT',
      headers: brandA.headers,
      body: JSON.stringify({
        spec: makeColorwaySpec({ name: 'Obsidian Black Rev 2', pantone: '19-0303 TCX' }),
      }),
    });
    assert.equal(updateCwRes.status, 200);
    const propCwRes = await fetch(`${base}/api/v1/library/items/${libCw.id}/propagate`, {
      method: 'POST',
      headers: brandA.headers,
      body: JSON.stringify({ itemType: 'colorway' }),
    });
    assert.equal(propCwRes.status, 200);
    const reloadStyle1AfterCw = (
      (await (await fetch(`${base}/api/v1/projects/${style1.id}`, { headers: brandA.headers })).json()) as {
        project: TechPackProject;
      }
    ).project;
    const syncedCw1 = reloadStyle1AfterCw.colorways.find((c) => c.libraryItemId === libCw.id);
    assert.equal(syncedCw1?.name, 'Obsidian Black Rev 2');
    assert.equal(syncedCw1?.pantoneOrColorRef.value, '19-0303 TCX');
    assert.equal(syncedCw1?.libraryVersion, 2);

    // 10. Verify audit event was recorded for propagation
    const auditRows = await driver
      .prepare(
        "SELECT action, summary FROM audit_events WHERE organization_id = ? AND action = 'library.item_propagated'",
      )
      .bind(brandA.orgId)
      .all<{ action: string; summary: string }>();
    assert.equal(auditRows.length, 3, 'Expected 3 propagation audit events (fabric, trim, colorway)');

    // 11. Archive hides item from default list, includeArchived=true shows it
    const archRes = await fetch(`${base}/api/v1/library/materials/${libFabric.id}/archive`, {
      method: 'POST',
      headers: brandA.headers,
      body: JSON.stringify({ archived: true }),
    });
    assert.equal(archRes.status, 200);
    const activeAfterArch = (
      (await (
        await fetch(`${base}/api/v1/library/materials?materialClass=fabric`, { headers: brandA.headers })
      ).json()) as {
        materials: LibraryMaterialRecord[];
      }
    ).materials;
    assert.equal(activeAfterArch.length, 0);
    const allAfterArch = (
      (await (
        await fetch(`${base}/api/v1/library/materials?materialClass=fabric&includeArchived=true`, {
          headers: brandA.headers,
        })
      ).json()) as { materials: LibraryMaterialRecord[] }
    ).materials;
    assert.equal(allAfterArch.length, 1);
    assert.equal(allAfterArch[0].isArchived, true);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Migration 0013 runs cleanly on an existing pre-0013 SQLite database and preserves legacy projects', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-migration-0013-'));
  const dbPath = path.join(tmpDir, 'legacy.sqlite');
  const driver = new NodeSqliteD1Driver(dbPath);
  try {
    // Apply only migrations 0001..0012 manually to simulate an existing production DB
    driver.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        description TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `);
    const migDir = path.resolve(process.cwd(), 'migrations');
    const legacyFiles = fs
      .readdirSync(migDir)
      .filter((f) => /^\d{4}_.*\.sql$/.test(f) && f < '0013_')
      .sort();
    for (const file of legacyFiles) {
      driver.exec(fs.readFileSync(path.join(migDir, file), 'utf8'));
      const version = file.slice(0, -4);
      driver
        .prepare('INSERT INTO schema_migrations (version, description, applied_at) VALUES (?, ?, ?)')
        .bind(version, version.slice(5).replaceAll('_', ' '), new Date().toISOString())
        .runSync();
    }

    // Now open SqliteTechPackStore which runs migration 0013 non-destructively
    const store = new SqliteTechPackStore(driver);
    store.seedDevelopmentStarterIfEmpty();

    const tables = driver
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('library_materials', 'library_colorways', 'project_library_links') ORDER BY name ASC",
      )
      .allSync<{ name: string }>()
      .map((r) => r.name);
    assert.deepEqual(tables, ['library_colorways', 'library_materials', 'project_library_links']);

    // Verify existing seeded legacy projects load and save cleanly without linkage fields
    const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const projects = await store.listProjects(actor);
    assert.ok(projects.length > 0, 'Legacy seeded projects must load cleanly');
    const first = projects[0];
    const saved = await store.updateProject(actor, {
      project: { ...first, revisionNotes: 'Verified after 0013 migration' },
      expectedRevision: first.revisionNumber,
      expectedUpdatedAt: first.updatedAt,
      saveRevisionSnapshot: false,
    });
    assert.equal(saved.revisionNotes, 'Verified after 0013 migration');
  } finally {
    driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Brand Library mutation endpoints enforce HTTP 403 for brand viewers, factory accounts, and suspended accounts while keeping viewer reads and editor writes working', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-library-rbac-'));
  const dbPath = path.join(tmpDir, 'studio.sqlite');
  const driver = new NodeSqliteD1Driver(dbPath);
  const store = new SqliteTechPackStore(driver);
  const r2 = new EphemeralFilesystemR2Driver(path.join(tmpDir, 'r2'));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'test',
    ALLOW_DEV_AUTH_FIXTURES: 'false',
    ADMIN_BOOTSTRAP_TOKEN: 'bootstrap-library-rbac-secret-1234',
  };
  const accountSvc = new AccountSessionService(driver, { env });
  const app = createTechPackExpressApp({
    projectStore: store,
    r2Driver: r2,
    accountService: accountSvc,
    autoBackup: null,
    env,
  });

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;
    const originHeaders = { 'Content-Type': 'application/json', Origin: base };

    // 1. Bootstrap admin
    const bootRes = await fetch(`${base}/api/v1/auth/bootstrap-admin`, {
      method: 'POST',
      headers: originHeaders,
      body: JSON.stringify({
        bootstrapSecret: 'bootstrap-library-rbac-secret-1234',
        email: 'admin@wear-run.example',
        displayName: 'RUN Admin',
        password: 'AdminPassword123',
      }),
    });
    assert.equal(bootRes.status, 201);
    const adminCookie = extractCookie(bootRes);
    const { csrfToken: adminCsrf } = (await bootRes.json()) as { csrfToken: string };
    const adminHeaders = { ...originHeaders, Cookie: adminCookie, 'x-csrf-token': adminCsrf };

    // 2. Create Brand Owner via admin invitation
    const ownerInvRes = await fetch(`${base}/api/v1/auth/invitations`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ email: 'owner@atelier-rbac.example', role: 'customer', organizationName: 'Atelier RBAC' }),
    });
    assert.equal(ownerInvRes.status, 201);
    const { previewInvitationToken: ownerToken } = (await ownerInvRes.json()) as { previewInvitationToken: string };

    const ownerAccRes = await fetch(`${base}/api/v1/auth/invitations/accept`, {
      method: 'POST',
      headers: originHeaders,
      body: JSON.stringify({ token: ownerToken, displayName: 'Atelier Owner', password: 'OwnerPassword123' }),
    });
    assert.equal(ownerAccRes.status, 201);
    const ownerCookie = extractCookie(ownerAccRes);
    const ownerBody = (await ownerAccRes.json()) as {
      csrfToken: string;
      user: { id: string; organizationId: string; brandRole?: string };
    };
    assert.equal(ownerBody.user.brandRole, 'owner');
    const ownerHeaders = { ...originHeaders, Cookie: ownerCookie, 'x-csrf-token': ownerBody.csrfToken };

    // 3. Invite a Brand Viewer and a Brand Editor into the same organization
    const inviteTeamMember = async (email: string, brandRole: 'viewer' | 'editor', displayName: string) => {
      const invRes = await fetch(`${base}/api/v1/team/invitations`, {
        method: 'POST',
        headers: ownerHeaders,
        body: JSON.stringify({ email, brandRole }),
      });
      assert.equal(invRes.status, 201);
      const { previewInvitationToken } = (await invRes.json()) as { previewInvitationToken: string };

      const accRes = await fetch(`${base}/api/v1/auth/invitations/accept`, {
        method: 'POST',
        headers: originHeaders,
        body: JSON.stringify({ token: previewInvitationToken, displayName, password: 'MemberPassword123' }),
      });
      assert.equal(accRes.status, 201);
      const cookie = extractCookie(accRes);
      const body = (await accRes.json()) as {
        csrfToken: string;
        user: { id: string; organizationId: string; brandRole?: string };
      };
      assert.equal(body.user.brandRole, brandRole);
      assert.equal(body.user.organizationId, ownerBody.user.organizationId);
      return {
        userId: body.user.id,
        orgId: body.user.organizationId,
        headers: { ...originHeaders, Cookie: cookie, 'x-csrf-token': body.csrfToken },
      };
    };

    const viewer = await inviteTeamMember('viewer@atelier-rbac.example', 'viewer', 'Atelier Viewer');
    const editor = await inviteTeamMember('editor@atelier-rbac.example', 'editor', 'Atelier Editor');

    // 4. Create a Factory account via admin invitation
    const factoryInvRes = await fetch(`${base}/api/v1/auth/invitations`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ email: 'qa@factory-rbac.example', role: 'factory', organizationName: 'Factory RBAC' }),
    });
    assert.equal(factoryInvRes.status, 201);
    const { previewInvitationToken: factoryToken } = (await factoryInvRes.json()) as {
      previewInvitationToken: string;
    };
    const factoryAccRes = await fetch(`${base}/api/v1/auth/invitations/accept`, {
      method: 'POST',
      headers: originHeaders,
      body: JSON.stringify({ token: factoryToken, displayName: 'Factory QA', password: 'FactoryPassword123' }),
    });
    assert.equal(factoryAccRes.status, 201);
    const factoryCookie = extractCookie(factoryAccRes);
    const factoryBody = (await factoryAccRes.json()) as {
      csrfToken: string;
      user: { id: string; organizationId: string; role: string };
    };
    assert.equal(factoryBody.user.role, 'factory');
    const factory = {
      userId: factoryBody.user.id,
      orgId: factoryBody.user.organizationId,
      headers: { ...originHeaders, Cookie: factoryCookie, 'x-csrf-token': factoryBody.csrfToken },
    };

    // 5. Owner creates a library material, a library colorway, and a linked draft project
    const createMatRes = await fetch(`${base}/api/v1/library/materials`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ spec: makeFabricSpec({ materialName: 'Owner Core Terry' }) }),
    });
    assert.equal(createMatRes.status, 201);
    const { material: ownerMat } = (await createMatRes.json()) as { material: LibraryMaterialRecord };

    const createCwRes = await fetch(`${base}/api/v1/library/colorways`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({ spec: makeColorwaySpec({ name: 'Owner Core Black' }) }),
    });
    assert.equal(createCwRes.status, 201);
    const { colorway: ownerCw } = (await createCwRes.json()) as { colorway: LibraryColorwayRecord };

    const createProjRes = await fetch(`${base}/api/v1/projects`, {
      method: 'POST',
      headers: ownerHeaders,
      body: JSON.stringify({
        styleCode: 'RBAC-01',
        styleName: 'RBAC Linked Hoodie',
        categoryId: 'hoodies_sweatshirts',
      }),
    });
    assert.equal(createProjRes.status, 201);
    const { project: draftProject } = (await createProjRes.json()) as { project: TechPackProject };
    const linked = instantiateMaterialFromLibrary(draftProject, ownerMat, 'linked', ownerBody.user.id);
    const saveProjRes = await fetch(`${base}/api/v1/projects/${draftProject.id}`, {
      method: 'PUT',
      headers: ownerHeaders,
      body: JSON.stringify({
        project: linked.project,
        expectedRevision: draftProject.revisionNumber,
        expectedUpdatedAt: draftProject.updatedAt,
        saveRevisionSnapshot: false,
      }),
    });
    assert.equal(saveProjRes.status, 200);

    // 6. Verify all 7 mutation endpoints return HTTP 403 FORBIDDEN for both viewer and factory accounts
    const mutationProbes: Array<{ label: string; method: 'POST' | 'PUT'; path: string; body: unknown }> = [
      {
        label: 'POST /api/v1/library/materials',
        method: 'POST',
        path: '/api/v1/library/materials',
        body: { spec: makeFabricSpec({ materialCode: 'UNAUTH-FAB' }) },
      },
      {
        label: 'PUT /api/v1/library/materials/:id',
        method: 'PUT',
        path: `/api/v1/library/materials/${ownerMat.id}`,
        body: { spec: makeFabricSpec({ materialName: 'Unauthorized Overwrite' }) },
      },
      {
        label: 'POST /api/v1/library/materials/:id/archive',
        method: 'POST',
        path: `/api/v1/library/materials/${ownerMat.id}/archive`,
        body: { archived: true },
      },
      {
        label: 'POST /api/v1/library/colorways',
        method: 'POST',
        path: '/api/v1/library/colorways',
        body: { spec: makeColorwaySpec({ code: 'UNAUTH-CW' }) },
      },
      {
        label: 'PUT /api/v1/library/colorways/:id',
        method: 'PUT',
        path: `/api/v1/library/colorways/${ownerCw.id}`,
        body: { spec: makeColorwaySpec({ name: 'Unauthorized Colorway' }) },
      },
      {
        label: 'POST /api/v1/library/colorways/:id/archive',
        method: 'POST',
        path: `/api/v1/library/colorways/${ownerCw.id}/archive`,
        body: { archived: true },
      },
      {
        label: 'POST /api/v1/library/items/:id/propagate',
        method: 'POST',
        path: `/api/v1/library/items/${ownerMat.id}/propagate`,
        body: { itemType: 'material' },
      },
    ];

    for (const [roleLabel, actorSession] of [
      ['viewer', viewer],
      ['factory', factory],
    ] as const) {
      for (const probe of mutationProbes) {
        const res = await fetch(`${base}${probe.path}`, {
          method: probe.method,
          headers: actorSession.headers,
          body: JSON.stringify(probe.body),
        });
        assert.equal(res.status, 403, `${roleLabel} must receive 403 on ${probe.label}`);
        const errBody = (await res.json()) as { code?: string; error?: string };
        assert.equal(errBody.code, 'FORBIDDEN', `${roleLabel} 403 on ${probe.label} must have FORBIDDEN code`);
      }
    }

    // 7. Verify no library.* audit events were recorded for viewer or factory actors and owner records remain intact
    const unauthAudits = await driver
      .prepare(
        "SELECT actor_user_id, action FROM audit_events WHERE actor_user_id IN (?, ?) AND action LIKE 'library.%'",
      )
      .bind(viewer.userId, factory.userId)
      .all<{ actor_user_id: string; action: string }>();
    assert.equal(unauthAudits.length, 0, 'Rejected viewer/factory mutations must not record library.* audit events');

    const checkMatRes = await fetch(`${base}/api/v1/library/materials/${ownerMat.id}`, { headers: ownerHeaders });
    assert.equal(checkMatRes.status, 200);
    const { material: intactMat } = (await checkMatRes.json()) as { material: LibraryMaterialRecord };
    assert.equal(intactMat.version, 1);
    assert.equal(intactMat.materialName, 'Owner Core Terry');
    assert.equal(intactMat.isArchived, false);

    const checkCwRes = await fetch(`${base}/api/v1/library/colorways/${ownerCw.id}`, { headers: ownerHeaders });
    assert.equal(checkCwRes.status, 200);
    const { colorway: intactCw } = (await checkCwRes.json()) as { colorway: LibraryColorwayRecord };
    assert.equal(intactCw.version, 1);
    assert.equal(intactCw.name, 'Owner Core Black');
    assert.equal(intactCw.isArchived, false);

    // 8. Verify brand viewer can still read all 5 library GET endpoints in their own organization
    for (const readPath of [
      '/api/v1/library/materials',
      `/api/v1/library/materials/${ownerMat.id}`,
      '/api/v1/library/colorways',
      `/api/v1/library/colorways/${ownerCw.id}`,
      `/api/v1/library/items/${ownerMat.id}/where-used?itemType=material`,
    ]) {
      const readRes = await fetch(`${base}${readPath}`, { headers: viewer.headers });
      assert.equal(readRes.status, 200, `Viewer must still be able to GET ${readPath}`);
    }

    // 9. Verify suspended/inactive accounts are rejected before any DB write or audit event across all 7 store methods
    const suspendedActor: ActorIdentity = {
      userId: 'usr_suspended_brand_owner',
      email: 'suspended@atelier-rbac.example',
      displayName: 'Suspended Owner',
      role: 'customer',
      brandRole: 'owner',
      organizationId: ownerBody.user.organizationId,
      organizationName: 'Atelier RBAC',
      accountStatus: 'suspended',
      isDevelopmentFixture: false,
    };

    await assert.rejects(
      () => store.createLibraryMaterial(suspendedActor, { spec: makeFabricSpec({ materialCode: 'SUSP-FAB' }) }),
      AuthorizationError,
    );
    await assert.rejects(
      () =>
        store.updateLibraryMaterial(suspendedActor, ownerMat.id, {
          spec: makeFabricSpec({ materialName: 'Suspended Overwrite' }),
        }),
      AuthorizationError,
    );
    await assert.rejects(() => store.archiveLibraryMaterial(suspendedActor, ownerMat.id, true), AuthorizationError);
    await assert.rejects(
      () => store.createLibraryColorway(suspendedActor, { spec: makeColorwaySpec({ code: 'SUSP-CW' }) }),
      AuthorizationError,
    );
    await assert.rejects(
      () =>
        store.updateLibraryColorway(suspendedActor, ownerCw.id, {
          spec: makeColorwaySpec({ name: 'Suspended Colorway' }),
        }),
      AuthorizationError,
    );
    await assert.rejects(() => store.archiveLibraryColorway(suspendedActor, ownerCw.id, true), AuthorizationError);
    await assert.rejects(
      () => store.propagateLibraryItem(suspendedActor, ownerMat.id, { itemType: 'material' }),
      AuthorizationError,
    );

    const suspendedAudits = await driver
      .prepare("SELECT action FROM audit_events WHERE actor_user_id = ? AND action LIKE 'library.%'")
      .bind(suspendedActor.userId)
      .all<{ action: string }>();
    assert.equal(suspendedAudits.length, 0, 'Suspended account rejections must not record library.* audit events');

    // 10. Verify brand editor in the same organization can still mutate and propagate library items
    const editorUpdateRes = await fetch(`${base}/api/v1/library/materials/${ownerMat.id}`, {
      method: 'PUT',
      headers: editor.headers,
      body: JSON.stringify({ spec: makeFabricSpec({ materialName: 'Editor Updated Terry', weightGsm: 440 }) }),
    });
    assert.equal(editorUpdateRes.status, 200);
    const { material: editorMat } = (await editorUpdateRes.json()) as { material: LibraryMaterialRecord };
    assert.equal(editorMat.version, 2);

    const editorPropRes = await fetch(`${base}/api/v1/library/items/${ownerMat.id}/propagate`, {
      method: 'POST',
      headers: editor.headers,
      body: JSON.stringify({ itemType: 'material' }),
    });
    assert.equal(editorPropRes.status, 200);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Migration 0017 adds project_item_code to project_library_links and backfills existing material, colorway, and POM links', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-migration-0017-'));
  const dbPath = path.join(tmpDir, 'pre-0017.sqlite');
  const driver = new NodeSqliteD1Driver(dbPath);
  try {
    driver.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        description TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `);

    const migDir = path.resolve(process.cwd(), 'migrations');
    const upTo0016 = fs
      .readdirSync(migDir)
      .filter((f) => /^\d{4}_.*\.sql$/.test(f) && f < '0017_')
      .sort();
    for (const file of upTo0016) {
      driver.exec(fs.readFileSync(path.join(migDir, file), 'utf8'));
      const version = file.slice(0, -4);
      driver
        .prepare('INSERT INTO schema_migrations (version, description, applied_at) VALUES (?, ?, ?)')
        .bind(version, version.slice(5).replaceAll('_', ' '), new Date().toISOString())
        .runSync();
    }

    const now = new Date().toISOString();
    const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const payload = {
      id: 'proj_legacy_0017',
      organizationId: actor.organizationId,
      style: { styleCode: 'LEG-100', styleName: 'Legacy Backfill Hoodie', categoryId: 'hoodies_sweatshirts' },
      materials: [{ id: 'mat_leg_1', materialCode: 'FAB-LEG-01', libraryItemId: 'libmat_leg_1', syncMode: 'linked' }],
      colorways: [{ id: 'cw_leg_1', code: 'CW-LEG-01', libraryItemId: 'libcw_leg_1', syncMode: 'linked' }],
      pointsOfMeasure: [{ id: 'pom_leg_1', pomCode: 'POM-LEG-01', libraryItemId: 'libpom_leg_1', syncMode: 'linked' }],
    };

    driver
      .prepare(
        `INSERT INTO projects (
          id, organization_id, owner_user_id, style_code, style_name, category_id, lifecycle_state,
          revision_number, updated_at, created_at, payload_json
        ) VALUES (?, ?, ?, ?, ?, ?, 'draft', 1, ?, ?, ?)`,
      )
      .bind(
        'proj_legacy_0017',
        actor.organizationId,
        actor.userId,
        'LEG-100',
        'Legacy Backfill Hoodie',
        'hoodies_sweatshirts',
        now,
        now,
        JSON.stringify(payload),
      )
      .runSync();

    driver
      .prepare(
        `INSERT INTO project_library_links (
          id, organization_id, project_id, item_type, library_item_id,
          project_item_id, linked_version, sync_mode, updated_at
        ) VALUES (?, ?, ?, 'material', ?, ?, 1, 'linked', ?)`,
      )
      .bind('plink_leg_mat', actor.organizationId, 'proj_legacy_0017', 'libmat_leg_1', 'mat_leg_1', now)
      .runSync();

    driver
      .prepare(
        `INSERT INTO project_library_links (
          id, organization_id, project_id, item_type, library_item_id,
          project_item_id, linked_version, sync_mode, updated_at
        ) VALUES (?, ?, ?, 'colorway', ?, ?, 1, 'linked', ?)`,
      )
      .bind('plink_leg_cw', actor.organizationId, 'proj_legacy_0017', 'libcw_leg_1', 'cw_leg_1', now)
      .runSync();

    driver
      .prepare(
        `INSERT INTO project_library_links (
          id, organization_id, project_id, item_type, library_item_id,
          project_item_id, linked_version, sync_mode, updated_at
        ) VALUES (?, ?, ?, 'pom', ?, ?, 1, 'linked', ?)`,
      )
      .bind('plink_leg_pom', actor.organizationId, 'proj_legacy_0017', 'libpom_leg_1', 'pom_leg_1', now)
      .runSync();

    // Run migrations including 0017_project_library_links_item_code.sql
    const applied = runSynchronousMigrations(driver);
    assert.ok(applied.includes('0017_project_library_links_item_code'));

    const rows = driver
      .prepare('SELECT id, item_type, project_item_code FROM project_library_links ORDER BY id ASC')
      .allSync<{ id: string; item_type: string; project_item_code: string }>()
      .map((r) => ({ ...r }));
    assert.deepEqual(rows, [
      { id: 'plink_leg_cw', item_type: 'colorway', project_item_code: 'CW-LEG-01' },
      { id: 'plink_leg_mat', item_type: 'material', project_item_code: 'FAB-LEG-01' },
      { id: 'plink_leg_pom', item_type: 'pom', project_item_code: 'POM-LEG-01' },
    ]);

    const store = new SqliteTechPackStore(driver);
    const matWhereUsed = await store.getLibraryItemWhereUsed(actor, 'libmat_leg_1', 'material');
    assert.equal(matWhereUsed.length, 1);
    assert.equal(matWhereUsed[0].projectItemCode, 'FAB-LEG-01');
    const cwWhereUsed = await store.getLibraryItemWhereUsed(actor, 'libcw_leg_1', 'colorway');
    assert.equal(cwWhereUsed.length, 1);
    assert.equal(cwWhereUsed[0].projectItemCode, 'CW-LEG-01');
    const pomWhereUsed = await store.getLibraryItemWhereUsed(actor, 'libpom_leg_1', 'pom');
    assert.equal(pomWhereUsed.length, 1);
    assert.equal(pomWhereUsed[0].projectItemCode, 'POM-LEG-01');
  } finally {
    driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Library where-used, update, archive, and propagation avoid redundant queries and unnecessary payload_json reads', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-library-query-counts-'));
  const dbPath = path.join(tmpDir, 'studio.sqlite');
  const rawDriver = new NodeSqliteD1Driver(dbPath);

  interface RecordedQuery {
    sql: string;
    boundValues: unknown[];
  }
  let recordedQueries: RecordedQuery[] = [];

  const wrapStatement = (stmt: ID1PreparedStatement): ID1PreparedStatement => ({
    get sql() {
      return stmt.sql;
    },
    get boundValues() {
      return stmt.boundValues;
    },
    bind(...values) {
      return wrapStatement(stmt.bind(...values));
    },
    all<T>() {
      recordedQueries.push({ sql: stmt.sql, boundValues: [...stmt.boundValues] });
      return stmt.all<T>();
    },
    first<T>() {
      recordedQueries.push({ sql: stmt.sql, boundValues: [...stmt.boundValues] });
      return stmt.first<T>();
    },
    run() {
      recordedQueries.push({ sql: stmt.sql, boundValues: [...stmt.boundValues] });
      return stmt.run();
    },
    allSync<T>() {
      recordedQueries.push({ sql: stmt.sql, boundValues: [...stmt.boundValues] });
      return stmt.allSync<T>();
    },
    firstSync<T>() {
      recordedQueries.push({ sql: stmt.sql, boundValues: [...stmt.boundValues] });
      return stmt.firstSync<T>();
    },
    runSync() {
      recordedQueries.push({ sql: stmt.sql, boundValues: [...stmt.boundValues] });
      return stmt.runSync();
    },
  });

  const instrumentedDriver: ID1CompatibleSqlDriver = {
    get driverName() {
      return rawDriver.driverName;
    },
    get storageLocation() {
      return rawDriver.storageLocation;
    },
    get isProductionDurable() {
      return rawDriver.isProductionDurable;
    },
    get persistenceTier() {
      return rawDriver.persistenceTier;
    },
    get dataLossDisclaimer() {
      return rawDriver.dataLossDisclaimer;
    },
    exec(sql: string) {
      rawDriver.exec(sql);
    },
    prepare(sql: string) {
      return wrapStatement(rawDriver.prepare(sql));
    },
    batch(statements: ID1PreparedStatement[]) {
      return rawDriver.batch(statements);
    },
    close() {
      rawDriver.close();
    },
  };

  const countPayloadJsonReads = () => recordedQueries.filter((q) => /SELECT[\s\S]*payload_json/i.test(q.sql));
  const countWhereUsedLinkQueries = () =>
    recordedQueries.filter((q) => /SELECT[\s\S]*FROM\s+project_library_links/i.test(q.sql));

  try {
    const store = new SqliteTechPackStore(instrumentedDriver);
    const actor = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const viewerActor = { ...actor, userId: 'usr_viewer_alpha', brandRole: 'viewer' as const, isOrgOwner: false };

    const libFabric = await store.createLibraryMaterial(actor, { spec: makeFabricSpec() });
    const libCw = await store.createLibraryColorway(actor, { spec: makeColorwaySpec() });

    // Create 3 projects: draft linked, draft detached, submitted linked, plus a duplicate of the draft linked project
    let draftLinked = await store.createProject(actor, {
      styleCode: 'OPT-01',
      styleName: 'Eligible Linked Draft',
      categoryId: 'hoodies_sweatshirts',
    });
    const instMat1 = instantiateMaterialFromLibrary(draftLinked, libFabric, 'linked', actor.userId);
    const instCw1 = instantiateColorwayFromLibrary(instMat1.project, libCw, 'linked');
    draftLinked = await store.updateProject(actor, {
      project: instCw1.project,
      expectedRevision: draftLinked.revisionNumber,
      expectedUpdatedAt: draftLinked.updatedAt,
      saveRevisionSnapshot: false,
    });

    const duplicatedDraft = await store.duplicateProject(actor, draftLinked.id, 'OPT-01-COPY');

    let draftDetached = await store.createProject(actor, {
      styleCode: 'OPT-02',
      styleName: 'Detached Draft',
      categoryId: 'hoodies_sweatshirts',
    });
    const instMat2 = instantiateMaterialFromLibrary(draftDetached, libFabric, 'detached', actor.userId);
    draftDetached = await store.updateProject(actor, {
      project: instMat2.project,
      expectedRevision: draftDetached.revisionNumber,
      expectedUpdatedAt: draftDetached.updatedAt,
      saveRevisionSnapshot: false,
    });

    let submittedLinked = await store.createProject(actor, {
      styleCode: 'OPT-03',
      styleName: 'Submitted Linked Style',
      categoryId: 'hoodies_sweatshirts',
    });
    const instMat3 = instantiateMaterialFromLibrary(submittedLinked, libFabric, 'linked', actor.userId);
    submittedLinked = await store.updateProject(actor, {
      project: { ...instMat3.project, lifecycleState: 'submitted' },
      expectedRevision: submittedLinked.revisionNumber,
      expectedUpdatedAt: submittedLinked.updatedAt,
      saveRevisionSnapshot: false,
    });

    // 1. getLibraryItemWhereUsed: 0 payload_json reads and exact projectItemCode values (including duplicated project)
    recordedQueries = [];
    const whereUsed = await store.getLibraryItemWhereUsed(actor, libFabric.id, 'material');
    assert.equal(whereUsed.length, 4);
    assert.equal(countPayloadJsonReads().length, 0, 'getLibraryItemWhereUsed must read 0 payload_json rows');
    assert.equal(countWhereUsedLinkQueries().length, 1);
    for (const entry of whereUsed) {
      assert.equal(entry.projectItemCode, 'LIB-FAB-01');
    }
    assert.ok(
      whereUsed.some((w) => w.projectId === duplicatedDraft.id && w.projectItemCode === 'LIB-FAB-01'),
      'Duplicated project must persist project_item_code',
    );

    // 2. updateLibraryMaterial: 0 payload_json reads and at most 1 where-used query
    recordedQueries = [];
    const updatedMat = await store.updateLibraryMaterial(actor, libFabric.id, {
      spec: makeFabricSpec({ materialName: 'Updated French Terry 450', weightGsm: 450 }),
    });
    assert.equal(updatedMat.version, 2);
    assert.equal(countPayloadJsonReads().length, 0, 'updateLibraryMaterial must read 0 payload_json rows');
    assert.equal(countWhereUsedLinkQueries().length, 1, 'updateLibraryMaterial must run at most 1 where-used query');

    // 3. archiveLibraryMaterial: 0 payload_json reads and at most 1 where-used query
    recordedQueries = [];
    await store.archiveLibraryMaterial(actor, libFabric.id, true);
    assert.equal(countPayloadJsonReads().length, 0, 'archiveLibraryMaterial must read 0 payload_json rows');
    assert.equal(countWhereUsedLinkQueries().length, 1, 'archiveLibraryMaterial must run at most 1 where-used query');
    await store.archiveLibraryMaterial(actor, libFabric.id, false);

    // 4. updateLibraryColorway & archiveLibraryColorway: 0 payload_json reads and 1 where-used query each
    recordedQueries = [];
    const updatedCw = await store.updateLibraryColorway(actor, libCw.id, {
      spec: makeColorwaySpec({ name: 'Obsidian Black v2' }),
    });
    assert.equal(updatedCw.version, 2);
    assert.equal(countPayloadJsonReads().length, 0, 'updateLibraryColorway must read 0 payload_json rows');
    assert.equal(countWhereUsedLinkQueries().length, 1, 'updateLibraryColorway must run at most 1 where-used query');

    recordedQueries = [];
    await store.archiveLibraryColorway(actor, libCw.id, true);
    assert.equal(countPayloadJsonReads().length, 0, 'archiveLibraryColorway must read 0 payload_json rows');
    assert.equal(countWhereUsedLinkQueries().length, 1, 'archiveLibraryColorway must run at most 1 where-used query');
    await store.archiveLibraryColorway(actor, libCw.id, false);

    // 5. propagateLibraryItem: 1 link metadata query, 0 payload_json reads for skipped projects (detached + not_draft)
    recordedQueries = [];
    const propRes = await store.propagateLibraryItem(actor, libFabric.id, { itemType: 'material' });
    assert.equal(propRes.updatedProjectIds.length, 2);
    assert.ok(propRes.updatedProjectIds.includes(draftLinked.id));
    assert.ok(propRes.updatedProjectIds.includes(duplicatedDraft.id));
    const skippedById = new Map(propRes.skippedProjects.map((s) => [s.projectId, s.reason]));
    assert.equal(skippedById.get(draftDetached.id), 'detached');
    assert.equal(skippedById.get(submittedLinked.id), 'not_draft');

    assert.equal(countWhereUsedLinkQueries().length, 1, 'propagateLibraryItem must query project_library_links once');
    const payloadReads = countPayloadJsonReads();
    const skippedIds = new Set([draftDetached.id, submittedLinked.id]);
    for (const q of payloadReads) {
      for (const skippedId of skippedIds) {
        assert.ok(
          !q.boundValues.includes(skippedId),
          `propagateLibraryItem must not read payload_json for skipped project ${skippedId}`,
        );
      }
    }

    // 6. Unauthorized actor (brand viewer): skips all projects with reason 'unauthorized' and 0 payload_json reads
    recordedQueries = [];
    const viewerProp = await store.propagateLibraryItem(viewerActor, libFabric.id, { itemType: 'material' });
    assert.equal(viewerProp.updatedProjectIds.length, 0);
    assert.equal(viewerProp.skippedProjects.length, 4);
    for (const skipped of viewerProp.skippedProjects) {
      assert.equal(skipped.reason, 'unauthorized');
    }
    assert.equal(countPayloadJsonReads().length, 0, 'Unauthorized propagation must read 0 payload_json rows');
  } finally {
    rawDriver.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
