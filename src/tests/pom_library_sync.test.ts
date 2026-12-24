import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTechPackExpressApp } from '../../server';
import {
  type LibraryAssetRecord,
  type LibraryPomRecord,
  LibraryPomSpecSchema,
  type PropagateLibraryItemResult,
} from '../domain/materialLibrarySchemas';
import { extractLibraryPomSpec, instantiatePomFromLibrary } from '../domain/materialLibrarySync';
import { recalculateAllProjectPoms } from '../domain/measurementEngine';
import { createUserTraceableNumber, type TechPackProject } from '../domain/schemas';
import { ProjectAssetStorageService } from '../server/assetStorageService';
import {
  EphemeralFilesystemR2Driver,
  type ID1CompatibleSqlDriver,
  type ID1PreparedStatement,
  NodeSqliteD1Driver,
} from '../server/cloudStorageAbstraction';
import { AccountSessionService } from '../server/securityService';
import { SqliteTechPackStore } from '../server/sqliteRepository';
import { AuthorizationError, identityAccessService } from '../services/authService';
import type { ActorIdentity } from '../services/contracts';

function extractCookie(res: Response): string {
  const raw = res.headers.get('set-cookie') ?? '';
  const match = raw.match(/run_tp_session=[^;]+/);
  return match ? match[0] : '';
}

function makePomSpec(
  overrides: Partial<{
    pomCode: string;
    name: string;
    measurementMethod: string;
    toleranceMinus: number;
    tolerancePlus: number;
    stepIncrement: number | null;
    htmLibraryAssetId: string | undefined;
    notes: string;
  }> = {},
) {
  const ts = new Date().toISOString();
  return LibraryPomSpecSchema.parse({
    pomCode: overrides.pomCode ?? 'POM-A01',
    name: overrides.name ?? 'Chest Width (1/2) at 2.5cm Below Armhole',
    measurementMethod:
      overrides.measurementMethod ??
      'Lay garment flat, measure straight across chest 2.5 cm below the armhole seam from edge to edge.',
    dimensionType: 'finished_garment',
    unit: 'cm',
    toleranceMinus: createUserTraceableNumber(-(overrides.toleranceMinus ?? 0.5), 'usr_test', ts),
    tolerancePlus: createUserTraceableNumber(overrides.tolerancePlus ?? 0.5, 'usr_test', ts),
    gradingMethod: 'incremental',
    stepIncrement: overrides.stepIncrement === undefined ? 1.5 : overrides.stepIncrement,
    htmLibraryAssetId: overrides.htmLibraryAssetId,
    notes: overrides.notes ?? 'Standard brand chest fit spec',
  });
}

test('Brand POM & HTM Library: org-scoped HTM assets, where-used counts, draft-only propagation with grading recalculation, and project-delete survival', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-pom-lib-test-'));
  const dbPath = path.join(tmpDir, 'pom-lib.sqlite');
  const r2Dir = path.join(tmpDir, 'r2');

  const driver = new NodeSqliteD1Driver(dbPath);
  const r2Driver = new EphemeralFilesystemR2Driver(r2Dir);
  const store = new SqliteTechPackStore(driver);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'test',
    ALLOW_DEV_AUTH_FIXTURES: 'false',
    ADMIN_BOOTSTRAP_TOKEN: 'bootstrap-pom-library-secret-1234',
  };
  const accountSvc = new AccountSessionService(driver, { env });
  const app = createTechPackExpressApp({
    projectStore: store,
    r2Driver,
    accountService: accountSvc,
    autoBackup: null,
    env,
  });

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;
  const originHeaders = { 'Content-Type': 'application/json', Origin: base };

  try {
    const bootRes = await fetch(`${base}/api/v1/auth/bootstrap-admin`, {
      method: 'POST',
      headers: originHeaders,
      body: JSON.stringify({
        bootstrapSecret: 'bootstrap-pom-library-secret-1234',
        email: 'admin@pom-lib.test',
        displayName: 'RUN Admin',
        password: 'AdminPassword123',
      }),
    });
    assert.equal(bootRes.status, 201);
    const adminCookie = extractCookie(bootRes);
    const { csrfToken: adminCsrf } = (await bootRes.json()) as { csrfToken: string };

    const signUpAndLogin = async (email: string, password: string, displayName: string, brandName: string) => {
      const invRes = await fetch(`${base}/api/v1/auth/invitations`, {
        method: 'POST',
        headers: { ...originHeaders, Cookie: adminCookie, 'x-csrf-token': adminCsrf },
        body: JSON.stringify({ email, role: 'customer', organizationName: brandName }),
      });
      if (invRes.status !== 201) {
        assert.fail(`invite ${email} failed (${invRes.status}): ${await invRes.text()}`);
      }
      const { previewInvitationToken } = (await invRes.json()) as { previewInvitationToken: string };

      const accRes = await fetch(`${base}/api/v1/auth/invitations/accept`, {
        method: 'POST',
        headers: originHeaders,
        body: JSON.stringify({ token: previewInvitationToken, displayName, password }),
      });
      if (accRes.status !== 201) {
        assert.fail(`accept ${email} failed (${accRes.status}): ${await accRes.text()}`);
      }
      const accJson = (await accRes.json()) as {
        csrfToken: string;
        user: { id: string; organizationId: string; role: string };
      };
      const cookie = extractCookie(accRes);
      assert.ok(cookie, 'session cookie must be issued on invitation acceptance');
      return {
        cookie,
        csrf: accJson.csrfToken,
        user: {
          userId: accJson.user.id,
          organizationId: accJson.user.organizationId,
          role: accJson.user.role,
        },
        headers: {
          ...originHeaders,
          Cookie: cookie,
          'x-csrf-token': accJson.csrfToken,
        },
      };
    };

    const brandA = await signUpAndLogin('pom-a@brand-a.test', 'PomLibPassA123!', 'Brand A Tech', 'Brand Alpha');
    const brandB = await signUpAndLogin('pom-b@brand-b.test', 'PomLibPassB123!', 'Brand B Tech', 'Brand Beta');

    // 1. CSRF enforcement on POST /api/v1/library/poms
    const csrfFail = await fetch(`${base}/api/v1/library/poms`, {
      method: 'POST',
      headers: { ...originHeaders, Cookie: brandA.cookie },
      body: JSON.stringify({ spec: makePomSpec() }),
    });
    assert.equal(csrfFail.status, 403, 'POST /api/v1/library/poms must enforce CSRF token');

    // 2. Upload brand-scoped HTM sketch (SVG with malicious <script> stripped)
    const dirtySvg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><script>alert(1)</script><rect x="10" y="10" width="80" height="80" fill="none" stroke="#111"/></svg>';
    const uploadHtmRes = await fetch(`${base}/api/v1/library/poms/htm-assets`, {
      method: 'POST',
      headers: brandA.headers,
      body: JSON.stringify({
        fileName: 'chest-width-htm.svg',
        mimeType: 'image/svg+xml',
        contentBase64OrUtf8: dirtySvg,
        encoding: 'utf8',
      }),
    });
    if (uploadHtmRes.status !== 201) {
      assert.fail(`HTM upload failed (${uploadHtmRes.status}): ${await uploadHtmRes.text()}`);
    }
    const { asset: htmAsset1 } = (await uploadHtmRes.json()) as { asset: LibraryAssetRecord };
    assert.equal(htmAsset1.organizationId, brandA.user.organizationId);
    assert.equal(htmAsset1.sanitizedSvgApplied, true, 'SVG sanitizer must strip <script> from HTM sketches');

    // Verify Brand A can download the sanitized HTM sketch
    const downloadA = await fetch(`${base}/api/v1/library/assets/${htmAsset1.id}/download`, {
      headers: { Cookie: brandA.cookie },
    });
    assert.equal(downloadA.status, 200);
    const downloadedSvgText = await downloadA.text();
    assert.ok(downloadedSvgText.includes('<svg'), 'Downloaded HTM sketch must contain SVG');
    assert.ok(!downloadedSvgText.includes('<script'), 'Downloaded HTM sketch must not contain <script>');

    // Verify Brand B CANNOT download Brand A's HTM sketch or attach it to a Brand B POM
    const downloadCross = await fetch(`${base}/api/v1/library/assets/${htmAsset1.id}/download`, {
      headers: { Cookie: brandB.cookie },
    });
    assert.equal(downloadCross.status, 404, 'Cross-org HTM asset download must be rejected');

    const attachCrossAsset = await fetch(`${base}/api/v1/library/poms`, {
      method: 'POST',
      headers: brandB.headers,
      body: JSON.stringify({ spec: makePomSpec({ htmLibraryAssetId: htmAsset1.id }) }),
    });
    assert.equal(attachCrossAsset.status, 404, 'Cross-org HTM asset reference on library POM must be rejected');

    // 3. Create brand POM with HTM sketch
    const createPomRes = await fetch(`${base}/api/v1/library/poms`, {
      method: 'POST',
      headers: brandA.headers,
      body: JSON.stringify({ spec: makePomSpec({ htmLibraryAssetId: htmAsset1.id }) }),
    });
    if (createPomRes.status !== 201) {
      assert.fail(`Create POM failed (${createPomRes.status}): ${await createPomRes.text()}`);
    }
    const { pom: libPom } = (await createPomRes.json()) as { pom: LibraryPomRecord };
    assert.equal(libPom.version, 1);
    assert.equal(libPom.pomCode, 'POM-A01');
    assert.equal(libPom.htmLibraryAssetId, htmAsset1.id);
    assert.equal(libPom.htmAsset?.id, htmAsset1.id);

    // Cross-org isolation on list, get, update, propagate
    const listBPoms = await fetch(`${base}/api/v1/library/poms`, { headers: brandB.headers });
    assert.equal(((await listBPoms.json()) as { poms: LibraryPomRecord[] }).poms.length, 0);
    const getCross = await fetch(`${base}/api/v1/library/poms/${libPom.id}`, { headers: brandB.headers });
    assert.equal(getCross.status, 404);
    const propCross = await fetch(`${base}/api/v1/library/items/${libPom.id}/propagate`, {
      method: 'POST',
      headers: brandB.headers,
      body: JSON.stringify({ itemType: 'pom' }),
    });
    assert.equal(propCross.status, 404);

    // 4. Create 4 projects for Brand A:
    //    - draftA (linked, has baseSizeValue=54, manual override on size S=50.0, and drawing pin)
    //    - draftB (detached copy)
    //    - submittedC (linked, then submitted so immutable snapshot must remain untouched)
    //    - tempD (linked, then deleted to verify HTM sketch survives project deletion)
    const createProject = async (styleCode: string, styleName: string): Promise<TechPackProject> => {
      const res = await fetch(`${base}/api/v1/projects`, {
        method: 'POST',
        headers: brandA.headers,
        body: JSON.stringify({
          styleName,
          styleCode,
          categoryId: 'hoodies_sweatshirts',
        }),
      });
      assert.equal(res.status, 201);
      return ((await res.json()) as { project: TechPackProject }).project;
    };

    const saveProject = async (proj: TechPackProject, expectedUpdatedAt: string): Promise<TechPackProject> => {
      const res = await fetch(`${base}/api/v1/projects/${proj.id}`, {
        method: 'PUT',
        headers: brandA.headers,
        body: JSON.stringify({
          project: proj,
          expectedRevision: proj.revisionNumber,
          expectedUpdatedAt,
          saveRevisionSnapshot: false,
        }),
      });
      if (res.status !== 200) {
        assert.fail(`Save project ${proj.id} failed (${res.status}): ${await res.text()}`);
      }
      return ((await res.json()) as { project: TechPackProject }).project;
    };

    let draftA = await createProject('HD-POM-01', 'Linked Draft Hoodie');
    let draftB = await createProject('HD-POM-02', 'Detached Draft Hoodie');
    let submittedC = await createProject('HD-POM-03', 'Submitted Hoodie');
    let tempD = await createProject('HD-POM-04', 'Temporary Hoodie');

    const ts = new Date().toISOString();

    // Link POM into draftA, set local baseSizeValue=54, manual override on S=50.0, and a drawing pin
    const linkedResA = instantiatePomFromLibrary(draftA, libPom, 'linked', brandA.user.userId, ts);
    const localPomIdA = linkedResA.created.id;
    const localPomCodeA = linkedResA.created.pomCode;
    const baseSizeCode = draftA.sizeSystem.sizes.find((s) => s.isBaseSize)?.code ?? 'M';
    const nonBaseSizes = draftA.sizeSystem.sizes
      .filter((s) => !s.isBaseSize && s.applicable !== false)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    const overrideSizeCode = nonBaseSizes[0].code; // e.g. XS or S
    const autoSizeCode = nonBaseSizes[nonBaseSizes.length - 1].code; // e.g. XL

    const customizedPomsA = linkedResA.project.pointsOfMeasure.map((p) => {
      if (p.id !== localPomIdA) return p;
      return {
        ...p,
        baseSizeValue: createUserTraceableNumber(54, brandA.user.userId, ts),
        gradedValues: {
          ...p.gradedValues,
          [overrideSizeCode]: createUserTraceableNumber(50, brandA.user.userId, ts),
        },
        manualSizeOverrides: { [overrideSizeCode]: true },
        linkedDrawingAnnotationIds: ['ann_keep_pin_1'],
      };
    });
    const { poms: initialRecalcA } = recalculateAllProjectPoms(
      customizedPomsA,
      draftA.sizeSystem.sizes,
      brandA.user.userId,
      draftA.revisionNumber,
      ts,
      false,
    );
    draftA = await saveProject({ ...linkedResA.project, pointsOfMeasure: initialRecalcA }, draftA.updatedAt);

    const initialPomA = draftA.pointsOfMeasure.find((p) => p.id === localPomIdA);
    assert.ok(initialPomA, 'Linked POM must exist in draftA');
    const initialAutoVal = initialPomA.gradedValues[autoSizeCode]?.value;
    assert.ok(initialAutoVal !== null && initialAutoVal !== undefined, 'Auto-graded size should be computed');
    assert.equal(initialPomA.gradedValues[overrideSizeCode]?.value, 50, 'Manual override size must stay 50');

    // Insert detached copy into draftB
    const detachedResB = instantiatePomFromLibrary(draftB, libPom, 'detached', brandA.user.userId, ts);
    const localPomIdB = detachedResB.created.id;
    draftB = await saveProject(detachedResB.project, draftB.updatedAt);

    // Insert linked POM into submittedC, then submit it
    const linkedResC = instantiatePomFromLibrary(submittedC, libPom, 'linked', brandA.user.userId, ts);
    const localPomIdC = linkedResC.created.id;
    submittedC = await saveProject(linkedResC.project, submittedC.updatedAt);
    const submitResC = await fetch(`${base}/api/v1/projects/${submittedC.id}/submissions`, {
      method: 'POST',
      headers: brandA.headers,
      body: JSON.stringify({
        customerNotes: 'Lock fit spec before library update',
        confirmedByUser: true,
        includeSubmissionPdf: false,
      }),
    });
    if (submitResC.status !== 201) {
      assert.fail(`Submit project C failed (${submitResC.status}): ${await submitResC.text()}`);
    }

    // Insert linked POM into tempD, then delete tempD and verify HTM asset still downloads cleanly
    const linkedResD = instantiatePomFromLibrary(tempD, libPom, 'linked', brandA.user.userId, ts);
    tempD = await saveProject(linkedResD.project, tempD.updatedAt);
    const delResD = await fetch(`${base}/api/v1/projects/${tempD.id}`, {
      method: 'DELETE',
      headers: brandA.headers,
    });
    assert.equal(delResD.status, 200);

    const downloadAfterDelete = await fetch(`${base}/api/v1/library/assets/${htmAsset1.id}/download`, {
      headers: { Cookie: brandA.cookie },
    });
    assert.equal(
      downloadAfterDelete.status,
      200,
      'Deleting a single project must NOT break brand-scoped HTM sketch assets',
    );

    // 5. Verify where-used counts before propagation
    const pomDetailRes = await fetch(`${base}/api/v1/library/poms/${libPom.id}`, { headers: brandA.headers });
    assert.equal(pomDetailRes.status, 200);
    const { pom: detailBefore } = (await pomDetailRes.json()) as { pom: LibraryPomRecord };
    assert.equal(detailBefore.whereUsedCount, 2, 'Two linked projects (draftA + submittedC)');
    assert.equal(detailBefore.linkedDraftCount, 1, 'Only draftA is an eligible linked draft');
    assert.equal(detailBefore.whereUsed?.length, 3, 'whereUsed lists draftA, draftB (detached), and submittedC');

    // 6. Upload a v2 HTM sketch and update library POM (tolerance 0.5 -> 0.75, stepIncrement 1.5 -> 2.0)
    const uploadHtmV2 = await fetch(`${base}/api/v1/library/poms/htm-assets`, {
      method: 'POST',
      headers: brandA.headers,
      body: JSON.stringify({
        fileName: 'chest-width-htm-v2.svg',
        mimeType: 'image/svg+xml',
        contentBase64OrUtf8:
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><line x1="10" y1="60" x2="110" y2="60" stroke="#334529"/></svg>',
        encoding: 'utf8',
      }),
    });
    assert.equal(uploadHtmV2.status, 201);
    const { asset: htmAsset2 } = (await uploadHtmV2.json()) as { asset: LibraryAssetRecord };

    const updatePomRes = await fetch(`${base}/api/v1/library/poms/${libPom.id}`, {
      method: 'PUT',
      headers: brandA.headers,
      body: JSON.stringify({
        spec: makePomSpec({
          name: 'Chest Width (1/2) — Standard v2',
          measurementMethod: 'Updated HTM: measure 2.5 cm below armhole seam across front panel.',
          toleranceMinus: 0.75,
          tolerancePlus: 0.75,
          stepIncrement: 2.0,
          htmLibraryAssetId: htmAsset2.id,
        }),
      }),
    });
    assert.equal(updatePomRes.status, 200);
    const { pom: updatedLibPom } = (await updatePomRes.json()) as { pom: LibraryPomRecord };
    assert.equal(updatedLibPom.version, 2);

    // 7. Explicitly propagate v2 to linked drafts
    const propRes = await fetch(`${base}/api/v1/library/items/${libPom.id}/propagate`, {
      method: 'POST',
      headers: brandA.headers,
      body: JSON.stringify({ itemType: 'pom' }),
    });
    if (propRes.status !== 200) {
      assert.fail(`Propagate failed (${propRes.status}): ${await propRes.text()}`);
    }
    const { result: propResult } = (await propRes.json()) as { result: PropagateLibraryItemResult };

    assert.equal(propResult.itemType, 'pom');
    assert.equal(propResult.libraryVersion, 2);
    assert.deepEqual(propResult.updatedProjectIds, [draftA.id]);
    const skipById = new Map(propResult.skippedProjects.map((s) => [s.projectId, s.reason]));
    assert.equal(skipById.get(draftB.id), 'detached');
    assert.equal(skipById.get(submittedC.id), 'not_draft');

    // Verify draftA updated standardized fields, recalculated auto-graded sizes, and preserved local fields
    const draftAAfter = (
      (await (await fetch(`${base}/api/v1/projects/${draftA.id}`, { headers: brandA.headers })).json()) as {
        project: TechPackProject;
      }
    ).project;
    const pomAAfter = draftAAfter.pointsOfMeasure.find((p) => p.id === localPomIdA);
    assert.ok(pomAAfter, 'Linked POM must exist in draftA after propagation');
    assert.equal(pomAAfter.id, localPomIdA, 'Project-local id must be preserved');
    assert.equal(pomAAfter.pomCode, localPomCodeA, 'Project-local pomCode must be preserved');
    assert.equal(pomAAfter.baseSizeValue.value, 54, 'Project-local baseSizeValue must be preserved');
    assert.deepEqual(
      pomAAfter.linkedDrawingAnnotationIds,
      ['ann_keep_pin_1'],
      'Project-local drawing pins must be preserved',
    );
    assert.equal(pomAAfter.manualSizeOverrides?.[overrideSizeCode], true, 'Manual override flag must be preserved');
    assert.equal(
      pomAAfter.gradedValues[overrideSizeCode]?.value,
      50,
      'Manual override size value must NOT be overwritten',
    );
    assert.equal(pomAAfter.name, 'Chest Width (1/2) — Standard v2');
    assert.equal(pomAAfter.tolerancePlus.value, 0.75);
    assert.equal(pomAAfter.toleranceMinus.value, -0.75);
    assert.equal(pomAAfter.stepIncrement, 2.0);
    assert.equal(pomAAfter.htmLibraryAssetId, htmAsset2.id);
    assert.equal(pomAAfter.libraryVersion, 2);
    assert.equal(pomAAfter.gradedValues[baseSizeCode]?.value, 54);
    assert.notEqual(
      pomAAfter.gradedValues[autoSizeCode]?.value,
      initialAutoVal,
      'Non-overridden graded size must be recalculated when stepIncrement changes',
    );

    // Verify draftB (detached) was NOT altered
    const draftBAfter = (
      (await (await fetch(`${base}/api/v1/projects/${draftB.id}`, { headers: brandA.headers })).json()) as {
        project: TechPackProject;
      }
    ).project;
    const pomBAfter = draftBAfter.pointsOfMeasure.find((p) => p.id === localPomIdB);
    assert.ok(pomBAfter, 'Detached POM must exist in draftB after propagation');
    assert.equal(pomBAfter.tolerancePlus.value, 0.5);
    assert.equal(pomBAfter.libraryVersion, 1);

    // Verify submittedC was NOT altered
    const submittedCAfter = (
      (await (await fetch(`${base}/api/v1/projects/${submittedC.id}`, { headers: brandA.headers })).json()) as {
        project: TechPackProject;
      }
    ).project;
    const pomCAfter = submittedCAfter.pointsOfMeasure.find((p) => p.id === localPomIdC);
    assert.ok(pomCAfter, 'Linked POM must exist in submittedC after propagation');
    assert.equal(pomCAfter.tolerancePlus.value, 0.5);
    assert.equal(pomCAfter.libraryVersion, 1);

    // 8. Save-to-library helper strips project-local fields cleanly
    const extracted = extractLibraryPomSpec(pomAAfter);
    assert.equal('baseSizeValue' in extracted, false);
    assert.equal('manualSizeOverrides' in extracted, false);
    assert.equal('linkedDrawingAnnotationIds' in extracted, false);
    assert.equal(extracted.htmLibraryAssetId, htmAsset2.id);

    // 9. Archive and restore library POM
    const archRes = await fetch(`${base}/api/v1/library/poms/${libPom.id}/archive`, {
      method: 'POST',
      headers: brandA.headers,
      body: JSON.stringify({ archived: true }),
    });
    assert.equal(archRes.status, 200);
    const activeList = (
      (await (await fetch(`${base}/api/v1/library/poms`, { headers: brandA.headers })).json()) as {
        poms: LibraryPomRecord[];
      }
    ).poms;
    assert.equal(activeList.length, 0);
    const archivedList = (
      (await (await fetch(`${base}/api/v1/library/poms?includeArchived=true`, { headers: brandA.headers })).json()) as {
        poms: LibraryPomRecord[];
      }
    ).poms;
    assert.equal(archivedList.length, 1);
    assert.equal(archivedList[0].isArchived, true);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Migration 0016 widens project_library_links to include pom while preserving existing material and colorway rows', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-migration-0016-'));
  const dbPath = path.join(tmpDir, 'pre-0016.sqlite');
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
    const pre0016Files = fs
      .readdirSync(migDir)
      .filter((f) => /^\d{4}_.*\.sql$/.test(f) && f < '0016_')
      .sort();
    for (const file of pre0016Files) {
      driver.exec(fs.readFileSync(path.join(migDir, file), 'utf8'));
      const version = file.slice(0, -4);
      driver
        .prepare('INSERT INTO schema_migrations (version, description, applied_at) VALUES (?, ?, ?)')
        .bind(version, version.slice(5).replaceAll('_', ' '), new Date().toISOString())
        .runSync();
    }

    const now = new Date().toISOString();
    // Seed a project and existing material + colorway links prior to migration 0016
    driver
      .prepare(
        `INSERT INTO projects (
          id, organization_id, owner_user_id, style_code, style_name, category_id,
          lifecycle_state, folder, is_favorite, revision_number, updated_at, created_at, payload_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        'prj_legacy_0016',
        'org_legacy',
        'usr_legacy',
        'LEG-01',
        'Legacy Style',
        'hoodies_sweatshirts',
        'draft',
        'General Development',
        0,
        1,
        now,
        now,
        '{}',
      )
      .runSync();

    driver
      .prepare(
        `INSERT INTO project_library_links (
          id, organization_id, project_id, item_type, library_item_id, project_item_id, linked_version, sync_mode, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind('lnk_mat_1', 'org_legacy', 'prj_legacy_0016', 'material', 'lmat_1', 'mat_1', 2, 'linked', now)
      .runSync();

    driver
      .prepare(
        `INSERT INTO project_library_links (
          id, organization_id, project_id, item_type, library_item_id, project_item_id, linked_version, sync_mode, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind('lnk_cw_1', 'org_legacy', 'prj_legacy_0016', 'colorway', 'lcw_1', 'cw_1', 1, 'detached', now)
      .runSync();

    // Open SqliteTechPackStore to apply migration 0016
    const store = new SqliteTechPackStore(driver);
    assert.ok(store);

    const rows = driver
      .prepare('SELECT id, item_type, library_item_id, sync_mode FROM project_library_links ORDER BY id ASC')
      .allSync<{ id: string; item_type: string; library_item_id: string; sync_mode: string }>()
      .map((r) => ({ ...r }));
    assert.deepEqual(rows, [
      { id: 'lnk_cw_1', item_type: 'colorway', library_item_id: 'lcw_1', sync_mode: 'detached' },
      { id: 'lnk_mat_1', item_type: 'material', library_item_id: 'lmat_1', sync_mode: 'linked' },
    ]);

    // Verify 'pom' item_type is now accepted by the rebuilt CHECK constraint
    driver
      .prepare(
        `INSERT INTO project_library_links (
          id, organization_id, project_id, item_type, library_item_id, project_item_id, linked_version, sync_mode, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind('lnk_pom_1', 'org_legacy', 'prj_legacy_0016', 'pom', 'lpom_1', 'pom_1', 1, 'linked', now)
      .runSync();

    const afterCount = driver.prepare('SELECT COUNT(*) as cnt FROM project_library_links').firstSync<{ cnt: number }>();
    assert.equal(afterCount?.cnt, 3);
  } finally {
    driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('API routes enforce rate limiting when API_RATE_LIMIT_MAX is exceeded', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-pom-ratelimit-test-'));
  const dbPath = path.join(tmpDir, 'ratelimit.sqlite');
  const r2Dir = path.join(tmpDir, 'r2');

  const driver = new NodeSqliteD1Driver(dbPath);
  const r2Driver = new EphemeralFilesystemR2Driver(r2Dir);
  const store = new SqliteTechPackStore(driver);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'test',
    ALLOW_DEV_AUTH_FIXTURES: 'true',
    API_RATE_LIMIT_MAX: '2',
  };
  const accountService = new AccountSessionService(driver, { env });
  const app = createTechPackExpressApp({
    projectStore: store,
    r2Driver,
    accountService,
    autoBackup: null,
    env,
  });

  const server = app.listen(0);
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const first = await fetch(`${baseUrl}/api/v1/library/poms`);
    assert.equal(first.status, 200);
    const second = await fetch(`${baseUrl}/api/v1/library/poms`);
    assert.equal(second.status, 200);
    const third = await fetch(`${baseUrl}/api/v1/library/poms`);
    assert.equal(third.status, 429);
    const body = (await third.json()) as { error?: string };
    assert.match(body.error ?? '', /too many requests/i);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

function instrumentSqlDriver(driver: ID1CompatibleSqlDriver) {
  const queries: Array<{ sql: string; boundValues: unknown[] }> = [];
  const originalPrepare = driver.prepare.bind(driver);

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
    async all<T = Record<string, unknown>>() {
      queries.push({ sql: stmt.sql, boundValues: [...stmt.boundValues] });
      return stmt.all<T>();
    },
    async first<T = Record<string, unknown>>() {
      queries.push({ sql: stmt.sql, boundValues: [...stmt.boundValues] });
      return stmt.first<T>();
    },
    async run() {
      queries.push({ sql: stmt.sql, boundValues: [...stmt.boundValues] });
      return stmt.run();
    },
    allSync<T = Record<string, unknown>>() {
      queries.push({ sql: stmt.sql, boundValues: [...stmt.boundValues] });
      return stmt.allSync<T>();
    },
    firstSync<T = Record<string, unknown>>() {
      queries.push({ sql: stmt.sql, boundValues: [...stmt.boundValues] });
      return stmt.firstSync<T>();
    },
    runSync() {
      queries.push({ sql: stmt.sql, boundValues: [...stmt.boundValues] });
      return stmt.runSync();
    },
  });

  driver.prepare = (sql: string) => wrapStatement(originalPrepare(sql));

  return {
    queries,
    reset() {
      queries.length = 0;
    },
  };
}

test('listLibraryPoms executes exactly 2 SQL queries via LEFT JOIN and preserves htmAsset null semantics and search filtering', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-pom-list-perf-test-'));
  const dbPath = path.join(tmpDir, 'pom-list.sqlite');
  const driver = new NodeSqliteD1Driver(dbPath);
  const store = new SqliteTechPackStore(driver);

  const actorA: ActorIdentity = {
    userId: 'usr_perf_a',
    displayName: 'Tech Designer A',
    email: 'a@brand-a.test',
    role: 'customer',
    organizationId: 'org_perf_a',
    organizationName: 'Brand Perf Alpha',
    isDevelopmentFixture: true,
  };
  const now = '2026-06-01T12:00:00.000Z';

  const insertAsset = (id: string, orgId: string, fileName: string, sanitizedSvgApplied: number) => {
    driver
      .prepare(
        `INSERT INTO library_assets (
          id, organization_id, uploaded_by_user_id, uploaded_by_name,
          file_name, sanitized_name, mime_type, size_bytes, sha256_hex,
          r2_object_key, asset_kind, sanitized_svg_applied, created_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'htm_sketch', ?, ?, NULL)`,
      )
      .bind(
        id,
        orgId,
        'usr_perf_a',
        'Tech Designer A',
        fileName,
        fileName,
        'image/svg+xml',
        128,
        'a'.repeat(64),
        `library/${orgId}/${id}/${fileName}`,
        sanitizedSvgApplied,
        now,
      )
      .runSync();
  };

  try {
    insertAsset('ast_a_1', actorA.organizationId, 'chest.svg', 0);
    insertAsset('ast_a_2', actorA.organizationId, 'length.svg', 1);
    insertAsset('ast_a_3', actorA.organizationId, 'sleeve.svg', 0);
    insertAsset('ast_a_deleted', actorA.organizationId, 'deleted.svg', 0);
    insertAsset('ast_b_cross', 'org_perf_b', 'cross-org.svg', 0);

    const pom1 = await store.createLibraryPom(actorA, {
      spec: {
        ...makePomSpec({
          pomCode: 'POM-01',
          name: 'Chest Width',
          measurementMethod: 'Measure straight across chest below armhole.',
          htmLibraryAssetId: 'ast_a_1',
          notes: 'Alpha fit note',
        }),
        definition: 'Horizontal half chest width',
        measurementLocation: '2.5cm below armhole',
      },
    });
    const pom2 = await store.createLibraryPom(actorA, {
      spec: makePomSpec({
        pomCode: 'POM-02',
        name: 'Body Length',
        measurementMethod: 'Measure from HPS straight down to bottom hem.',
        htmLibraryAssetId: 'ast_a_2',
        notes: 'HPS vertical spec',
      }),
    });
    const pom3 = await store.createLibraryPom(actorA, {
      spec: makePomSpec({
        pomCode: 'POM-03',
        name: 'Sleeve Length',
        measurementMethod: 'Measure from shoulder point to cuff edge.',
        htmLibraryAssetId: 'ast_a_3',
        notes: 'Set-in sleeve spec',
      }),
    });
    const pomNoAsset = await store.createLibraryPom(actorA, {
      spec: makePomSpec({
        pomCode: 'POM-04',
        name: 'Neck Opening',
        measurementMethod: 'Measure straight across neck seam to seam.',
        htmLibraryAssetId: undefined,
        notes: '',
      }),
    });
    // Strip optional fields from raw spec_json to verify pre-filter defaults missing fields to ''
    const rawNoAssetSpec = JSON.parse(
      driver
        .prepare('SELECT spec_json FROM library_poms WHERE id = ?')
        .bind(pomNoAsset.id)
        .firstSync<{ spec_json: string }>()?.spec_json ?? '{}',
    ) as Record<string, unknown>;
    delete rawNoAssetSpec.definition;
    delete rawNoAssetSpec.measurementLocation;
    delete rawNoAssetSpec.notes;
    driver
      .prepare('UPDATE library_poms SET spec_json = ? WHERE id = ?')
      .bind(JSON.stringify(rawNoAssetSpec), pomNoAsset.id)
      .runSync();

    const pomSoftDeleted = await store.createLibraryPom(actorA, {
      spec: makePomSpec({
        pomCode: 'POM-05',
        name: 'Hem Width',
        htmLibraryAssetId: 'ast_a_deleted',
      }),
    });
    driver
      .prepare('UPDATE library_assets SET deleted_at = ? WHERE id = ?')
      .bind('2026-06-02T00:00:00.000Z', 'ast_a_deleted')
      .runSync();

    const pomCrossOrg = await store.createLibraryPom(actorA, {
      spec: makePomSpec({
        pomCode: 'POM-06',
        name: 'Shoulder Drop',
        htmLibraryAssetId: undefined,
      }),
    });
    driver
      .prepare('UPDATE library_poms SET htm_library_asset_id = ? WHERE id = ?')
      .bind('ast_b_cross', pomCrossOrg.id)
      .runSync();

    const pomArchived = await store.createLibraryPom(actorA, {
      spec: makePomSpec({
        pomCode: 'POM-07',
        name: 'Archived Collar Height',
        htmLibraryAssetId: 'ast_a_1',
      }),
    });
    await store.archiveLibraryPom(actorA, pomArchived.id, true);

    const probe = instrumentSqlDriver(driver);

    // 1. Unfiltered list executes exactly 2 SQL queries (LEFT JOIN + usage counts)
    probe.reset();
    const listed = await store.listLibraryPoms(actorA);
    assert.equal(
      probe.queries.length,
      2,
      `Expected listLibraryPoms to execute exactly 2 queries, got ${probe.queries.length}`,
    );
    assert.equal(listed.length, 6, 'Archived POM should be excluded by default');

    const byId = new Map(listed.map((p) => [p.id, p]));
    assert.equal(byId.get(pom1.id)?.htmLibraryAssetId, 'ast_a_1');
    assert.equal(byId.get(pom1.id)?.htmAsset?.id, 'ast_a_1');
    assert.equal(byId.get(pom1.id)?.htmAsset?.sanitizedSvgApplied, false);

    assert.equal(byId.get(pom2.id)?.htmLibraryAssetId, 'ast_a_2');
    assert.equal(byId.get(pom2.id)?.htmAsset?.id, 'ast_a_2');
    assert.equal(byId.get(pom2.id)?.htmAsset?.sanitizedSvgApplied, true);

    assert.equal(byId.get(pom3.id)?.htmLibraryAssetId, 'ast_a_3');
    assert.equal(byId.get(pom3.id)?.htmAsset?.id, 'ast_a_3');

    assert.equal(byId.get(pomNoAsset.id)?.htmLibraryAssetId, null);
    assert.equal(byId.get(pomNoAsset.id)?.htmAsset, null);

    // Soft-deleted and cross-org assets must resolve htmAsset to null while preserving htmLibraryAssetId
    assert.equal(byId.get(pomSoftDeleted.id)?.htmLibraryAssetId, 'ast_a_deleted');
    assert.equal(byId.get(pomSoftDeleted.id)?.htmAsset, null);

    assert.equal(byId.get(pomCrossOrg.id)?.htmLibraryAssetId, 'ast_b_cross');
    assert.equal(byId.get(pomCrossOrg.id)?.htmAsset, null);

    // Output parity with getLibraryPomById for every returned row
    for (const item of listed) {
      const { whereUsed: _unused, ...singleWithoutWhereUsed } = await store.getLibraryPomById(actorA, item.id);
      assert.deepEqual(item, singleWithoutWhereUsed);
    }

    // 2. Filtered search queries also execute exactly 2 SQL queries and match across all searchable fields
    const searchCases: Array<{ query: string; expectedIds: string[] }> = [
      { query: 'POM-02', expectedIds: [pom2.id] },
      { query: 'horizontal half chest', expectedIds: [pom1.id] },
      { query: '2.5cm below armhole', expectedIds: [pom1.id] },
      { query: 'hps vertical spec', expectedIds: [pom2.id] },
      { query: 'shoulder point to cuff', expectedIds: [pom3.id] },
      { query: 'neck opening', expectedIds: [pomNoAsset.id] },
      { query: 'no-such-pom-match', expectedIds: [] },
    ];

    for (const { query, expectedIds } of searchCases) {
      probe.reset();
      const filtered = await store.listLibraryPoms(actorA, { search: query });
      assert.equal(
        probe.queries.length,
        2,
        `Expected filtered listLibraryPoms("${query}") to execute 2 queries, got ${probe.queries.length}`,
      );
      assert.deepEqual(
        filtered.map((p) => p.id),
        expectedIds,
      );
    }

    // 3. includeArchived returns archived POMs and still executes 2 queries
    probe.reset();
    const withArchived = await store.listLibraryPoms(actorA, {
      search: 'archived collar',
      includeArchived: true,
    });
    assert.equal(probe.queries.length, 2);
    assert.deepEqual(
      withArchived.map((p) => p.id),
      [pomArchived.id],
    );
    assert.equal(withArchived[0].htmAsset?.id, 'ast_a_1');
  } finally {
    driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Brand POM Library enforces write RBAC: blocks viewer, factory, and inactive actors with 403 while preserving owner/editor writes and viewer reads', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-pom-rbac-test-'));
  const dbPath = path.join(tmpDir, 'pom-rbac.sqlite');
  const r2Dir = path.join(tmpDir, 'r2');

  const driver = new NodeSqliteD1Driver(dbPath);
  const r2Driver = new EphemeralFilesystemR2Driver(r2Dir);
  const store = new SqliteTechPackStore(driver);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'production',
    ALLOW_DEV_AUTH_FIXTURES: 'false',
    ADMIN_BOOTSTRAP_TOKEN: 'bootstrap-pom-rbac-secret-1234',
    PUBLIC_APP_URL: 'https://studio.wear-run.example',
  };
  const accountSvc = new AccountSessionService(driver, { env });
  const app = createTechPackExpressApp({
    projectStore: store,
    r2Driver,
    accountService: accountSvc,
    autoBackup: null,
    env,
  });

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;
  const originHeaders = { 'Content-Type': 'application/json', Origin: base };

  try {
    // 1. Bootstrap admin in production mode
    const bootRes = await fetch(`${base}/api/v1/auth/bootstrap-admin`, {
      method: 'POST',
      headers: originHeaders,
      body: JSON.stringify({
        bootstrapSecret: 'bootstrap-pom-rbac-secret-1234',
        email: 'admin@pom-rbac.test',
        displayName: 'RUN Admin',
        password: 'AdminPassword123!',
      }),
    });
    assert.equal(bootRes.status, 201);
    const bootJson = (await bootRes.json()) as {
      user: { id: string; organizationId: string; email: string; displayName: string; organizationName: string };
    };
    const adminActor: ActorIdentity = {
      userId: bootJson.user.id,
      displayName: bootJson.user.displayName,
      email: bootJson.user.email,
      role: 'admin',
      organizationId: bootJson.user.organizationId,
      organizationName: bootJson.user.organizationName,
      isDevelopmentFixture: false,
      accountStatus: 'active',
    };

    const acceptInvite = async (token: string, displayName: string, password: string) => {
      const accRes = await fetch(`${base}/api/v1/auth/invitations/accept`, {
        method: 'POST',
        headers: originHeaders,
        body: JSON.stringify({ token, displayName, password }),
      });
      if (accRes.status !== 201) {
        assert.fail(`accept ${displayName} failed (${accRes.status}): ${await accRes.text()}`);
      }
      const cookie = extractCookie(accRes);
      assert.ok(cookie, 'session cookie must be issued on invitation acceptance');
      const accJson = (await accRes.json()) as {
        csrfToken: string;
        user: {
          id: string;
          organizationId: string;
          organizationName: string;
          email: string;
          displayName: string;
          role: 'customer' | 'factory' | 'staff' | 'admin';
          brandRole?: 'owner' | 'editor' | 'viewer';
        };
      };
      return {
        cookie,
        csrf: accJson.csrfToken,
        user: accJson.user,
        headers: {
          ...originHeaders,
          Cookie: cookie,
          'x-csrf-token': accJson.csrfToken,
        },
      };
    };

    // 2. Provision brand owner, brand editor, brand viewer (same org), and external factory account
    const ownerInvite = await accountSvc.createInvitation(adminActor, {
      email: 'owner@brand-rbac.test',
      role: 'customer',
      organizationName: 'Brand RBAC Studio',
    });
    const owner = await acceptInvite(ownerInvite.rawToken, 'Brand Owner', 'OwnerPass123!');
    assert.equal(owner.user.brandRole, 'owner');

    const ownerActor: ActorIdentity = {
      userId: owner.user.id,
      displayName: owner.user.displayName,
      email: owner.user.email,
      role: 'customer',
      brandRole: 'owner',
      organizationId: owner.user.organizationId,
      organizationName: owner.user.organizationName,
      isDevelopmentFixture: false,
      isOrgOwner: true,
      accountStatus: 'active',
    };

    const editorInvite = await accountSvc.createBrandTeamInvitation(ownerActor, {
      email: 'editor@brand-rbac.test',
      brandRole: 'editor',
    });
    const editor = await acceptInvite(editorInvite.rawToken, 'Brand Editor', 'EditorPass123!');
    assert.equal(editor.user.brandRole, 'editor');

    const viewerInvite = await accountSvc.createBrandTeamInvitation(ownerActor, {
      email: 'viewer@brand-rbac.test',
      brandRole: 'viewer',
    });
    const viewer = await acceptInvite(viewerInvite.rawToken, 'Brand Viewer', 'ViewerPass123!');
    assert.equal(viewer.user.brandRole, 'viewer');

    const factoryInvite = await accountSvc.createInvitation(adminActor, {
      email: 'factory@partner-rbac.test',
      role: 'factory',
      organizationName: 'Partner Factory Co',
    });
    const factory = await acceptInvite(factoryInvite.rawToken, 'Factory Collaborator', 'FactoryPass123!');
    assert.equal(factory.user.role, 'factory');

    // 3. Owner creates a baseline POM record (HTTP 201)
    const ownerCreateRes = await fetch(`${base}/api/v1/library/poms`, {
      method: 'POST',
      headers: owner.headers,
      body: JSON.stringify({ spec: makePomSpec({ pomCode: 'POM-RBAC-01', name: 'Owner Chest Spec' }) }),
    });
    assert.equal(ownerCreateRes.status, 201, 'Brand owner must be able to create library POM');
    const { pom: ownerPom } = (await ownerCreateRes.json()) as { pom: LibraryPomRecord };
    assert.equal(ownerPom.version, 1);
    assert.equal(ownerPom.isArchived, false);

    // 4. Viewer retains read-only access to GET /api/v1/library/poms and GET /api/v1/library/poms/:id
    const viewerListRes = await fetch(`${base}/api/v1/library/poms`, {
      headers: { Cookie: viewer.cookie },
    });
    assert.equal(viewerListRes.status, 200, 'Brand viewer must retain read access to POM list');
    const viewerListJson = (await viewerListRes.json()) as { poms: LibraryPomRecord[] };
    assert.equal(viewerListJson.poms.length, 1);
    assert.equal(viewerListJson.poms[0].id, ownerPom.id);

    const viewerGetRes = await fetch(`${base}/api/v1/library/poms/${ownerPom.id}`, {
      headers: { Cookie: viewer.cookie },
    });
    assert.equal(viewerGetRes.status, 200, 'Brand viewer must retain read access to POM detail');

    // 5. All 3 POM write endpoints + propagate return HTTP 403 for brand viewer
    const viewerCreateRes = await fetch(`${base}/api/v1/library/poms`, {
      method: 'POST',
      headers: viewer.headers,
      body: JSON.stringify({ spec: makePomSpec({ pomCode: 'POM-VIEWER-01', name: 'Viewer Illegal POM' }) }),
    });
    assert.equal(viewerCreateRes.status, 403, 'Viewer POST /api/v1/library/poms must return 403');

    const viewerUpdateRes = await fetch(`${base}/api/v1/library/poms/${ownerPom.id}`, {
      method: 'PUT',
      headers: viewer.headers,
      body: JSON.stringify({ spec: makePomSpec({ pomCode: 'POM-RBAC-01', name: 'Viewer Tampered Name' }) }),
    });
    assert.equal(viewerUpdateRes.status, 403, 'Viewer PUT /api/v1/library/poms/:id must return 403');

    const viewerArchiveRes = await fetch(`${base}/api/v1/library/poms/${ownerPom.id}/archive`, {
      method: 'POST',
      headers: viewer.headers,
      body: JSON.stringify({ archived: true }),
    });
    assert.equal(viewerArchiveRes.status, 403, 'Viewer POST /api/v1/library/poms/:id/archive must return 403');

    const viewerPropagateRes = await fetch(`${base}/api/v1/library/items/${ownerPom.id}/propagate`, {
      method: 'POST',
      headers: viewer.headers,
      body: JSON.stringify({ itemType: 'pom' }),
    });
    assert.equal(viewerPropagateRes.status, 403, 'Viewer POST /api/v1/library/items/:id/propagate must return 403');

    // 6. All 3 POM write endpoints + propagate return HTTP 403 for factory user
    const factoryCreateRes = await fetch(`${base}/api/v1/library/poms`, {
      method: 'POST',
      headers: factory.headers,
      body: JSON.stringify({ spec: makePomSpec({ pomCode: 'POM-FACTORY-01', name: 'Factory Illegal POM' }) }),
    });
    assert.equal(factoryCreateRes.status, 403, 'Factory POST /api/v1/library/poms must return 403');

    const factoryUpdateRes = await fetch(`${base}/api/v1/library/poms/${ownerPom.id}`, {
      method: 'PUT',
      headers: factory.headers,
      body: JSON.stringify({ spec: makePomSpec({ pomCode: 'POM-RBAC-01', name: 'Factory Tampered Name' }) }),
    });
    assert.equal(factoryUpdateRes.status, 403, 'Factory PUT /api/v1/library/poms/:id must return 403');

    const factoryArchiveRes = await fetch(`${base}/api/v1/library/poms/${ownerPom.id}/archive`, {
      method: 'POST',
      headers: factory.headers,
      body: JSON.stringify({ archived: true }),
    });
    assert.equal(factoryArchiveRes.status, 403, 'Factory POST /api/v1/library/poms/:id/archive must return 403');

    const factoryPropagateRes = await fetch(`${base}/api/v1/library/items/${ownerPom.id}/propagate`, {
      method: 'POST',
      headers: factory.headers,
      body: JSON.stringify({ itemType: 'pom' }),
    });
    assert.equal(factoryPropagateRes.status, 403, 'Factory POST /api/v1/library/items/:id/propagate must return 403');

    // 7. Anti-ID-probing: non-existent POM IDs still return 403 (not 404) for viewer and factory
    for (const [label, session] of [
      ['viewer', viewer],
      ['factory', factory],
    ] as const) {
      const probeUpdate = await fetch(`${base}/api/v1/library/poms/libpom_does_not_exist`, {
        method: 'PUT',
        headers: session.headers,
        body: JSON.stringify({ spec: makePomSpec({ pomCode: 'POM-PROBE' }) }),
      });
      assert.equal(probeUpdate.status, 403, `${label} PUT on nonexistent POM must return 403, not 404`);

      const probeArchive = await fetch(`${base}/api/v1/library/poms/libpom_does_not_exist/archive`, {
        method: 'POST',
        headers: session.headers,
        body: JSON.stringify({ archived: true }),
      });
      assert.equal(probeArchive.status, 403, `${label} archive on nonexistent POM must return 403, not 404`);

      const probePropagate = await fetch(`${base}/api/v1/library/items/libpom_does_not_exist/propagate`, {
        method: 'POST',
        headers: session.headers,
        body: JSON.stringify({ itemType: 'pom' }),
      });
      assert.equal(probePropagate.status, 403, `${label} propagate on nonexistent POM must return 403, not 404`);
    }

    // 8. Verify owner's POM was untouched by any unauthorized attempts
    const ownerCheckRes = await fetch(`${base}/api/v1/library/poms/${ownerPom.id}`, {
      headers: { Cookie: owner.cookie },
    });
    assert.equal(ownerCheckRes.status, 200);
    const { pom: ownerPomAfter } = (await ownerCheckRes.json()) as { pom: LibraryPomRecord };
    assert.equal(ownerPomAfter.version, 1);
    assert.equal(ownerPomAfter.name, 'Owner Chest Spec');
    assert.equal(ownerPomAfter.isArchived, false);

    // 9. Brand editor and brand owner can create, update, and archive POM records without regression
    const editorCreateRes = await fetch(`${base}/api/v1/library/poms`, {
      method: 'POST',
      headers: editor.headers,
      body: JSON.stringify({ spec: makePomSpec({ pomCode: 'POM-ED-01', name: 'Editor Sleeve Length' }) }),
    });
    assert.equal(editorCreateRes.status, 201, 'Brand editor must be able to create library POM');
    const { pom: editorPom } = (await editorCreateRes.json()) as { pom: LibraryPomRecord };

    const editorUpdateRes = await fetch(`${base}/api/v1/library/poms/${editorPom.id}`, {
      method: 'PUT',
      headers: editor.headers,
      body: JSON.stringify({ spec: makePomSpec({ pomCode: 'POM-ED-01', name: 'Editor Sleeve Length v2' }) }),
    });
    assert.equal(editorUpdateRes.status, 200, 'Brand editor must be able to update library POM');
    assert.equal(((await editorUpdateRes.json()) as { pom: LibraryPomRecord }).pom.version, 2);

    const editorArchiveRes = await fetch(`${base}/api/v1/library/poms/${editorPom.id}/archive`, {
      method: 'POST',
      headers: editor.headers,
      body: JSON.stringify({ archived: true }),
    });
    assert.equal(editorArchiveRes.status, 200, 'Brand editor must be able to archive library POM');
    assert.equal(((await editorArchiveRes.json()) as { pom: LibraryPomRecord }).pom.isArchived, true);

    const ownerUpdateRes = await fetch(`${base}/api/v1/library/poms/${ownerPom.id}`, {
      method: 'PUT',
      headers: owner.headers,
      body: JSON.stringify({ spec: makePomSpec({ pomCode: 'POM-RBAC-01', name: 'Owner Chest Spec v2' }) }),
    });
    assert.equal(ownerUpdateRes.status, 200, 'Brand owner must be able to update library POM');
    assert.equal(((await ownerUpdateRes.json()) as { pom: LibraryPomRecord }).pom.version, 2);

    const ownerArchiveRes = await fetch(`${base}/api/v1/library/poms/${ownerPom.id}/archive`, {
      method: 'POST',
      headers: owner.headers,
      body: JSON.stringify({ archived: true }),
    });
    assert.equal(ownerArchiveRes.status, 200, 'Brand owner must be able to archive library POM');
    assert.equal(((await ownerArchiveRes.json()) as { pom: LibraryPomRecord }).pom.isArchived, true);

    // 10. Inactive / suspended accounts are rejected with AuthorizationError at repository layer
    for (const status of ['suspended', 'pending_activation'] as const) {
      const inactiveOwner: ActorIdentity = { ...ownerActor, accountStatus: status };
      await assert.rejects(
        () => store.createLibraryPom(inactiveOwner, { spec: makePomSpec({ pomCode: 'POM-INACT' }) }),
        AuthorizationError,
      );
      await assert.rejects(
        () => store.updateLibraryPom(inactiveOwner, ownerPom.id, { spec: makePomSpec({ pomCode: 'POM-INACT' }) }),
        AuthorizationError,
      );
      await assert.rejects(() => store.archiveLibraryPom(inactiveOwner, ownerPom.id, false), AuthorizationError);
      await assert.rejects(
        () => store.propagateLibraryItem(inactiveOwner, ownerPom.id, { itemType: 'pom' }),
        AuthorizationError,
      );
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Library HTM asset upload RBAC: denies viewer, factory, and inactive actors before decoding or writing storage', async () => {
  const baseActor: ActorIdentity = {
    userId: 'usr_rbac_test',
    displayName: 'RBAC Test User',
    email: 'rbac@example.test',
    role: 'customer',
    brandRole: 'owner',
    organizationId: 'org_rbac_brand',
    organizationName: 'RBAC Brand',
    isDevelopmentFixture: false,
    accountStatus: 'active',
  };

  assert.equal(
    identityAccessService.canUploadLibraryAsset({ ...baseActor, role: 'customer', brandRole: 'owner' }),
    true,
  );
  assert.equal(
    identityAccessService.canUploadLibraryAsset({ ...baseActor, role: 'customer', brandRole: 'editor' }),
    true,
  );
  assert.equal(
    identityAccessService.canUploadLibraryAsset({ ...baseActor, role: 'staff', brandRole: undefined }),
    true,
  );
  assert.equal(
    identityAccessService.canUploadLibraryAsset({ ...baseActor, role: 'admin', brandRole: undefined }),
    true,
  );
  assert.equal(
    identityAccessService.canUploadLibraryAsset({ ...baseActor, role: 'customer', brandRole: 'viewer' }),
    false,
  );
  assert.equal(
    identityAccessService.canUploadLibraryAsset({ ...baseActor, role: 'factory', brandRole: undefined }),
    false,
  );
  assert.equal(
    identityAccessService.canUploadLibraryAsset({
      ...baseActor,
      role: 'customer',
      brandRole: 'owner',
      accountStatus: 'suspended',
    }),
    false,
  );
  assert.equal(
    identityAccessService.canUploadLibraryAsset({
      ...baseActor,
      role: 'admin',
      brandRole: undefined,
      accountStatus: 'pending_activation',
    }),
    false,
  );

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-pom-htm-rbac-test-'));
  const dbPath = path.join(tmpDir, 'htm-rbac.sqlite');
  const r2Dir = path.join(tmpDir, 'r2');
  const driver = new NodeSqliteD1Driver(dbPath);
  const r2Driver = new EphemeralFilesystemR2Driver(r2Dir);
  const store = new SqliteTechPackStore(driver);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'test',
    ALLOW_DEV_AUTH_FIXTURES: 'false',
    ADMIN_BOOTSTRAP_TOKEN: 'bootstrap-htm-rbac-secret-1234',
  };
  const accountSvc = new AccountSessionService(driver, { env });
  const assetSvc = new ProjectAssetStorageService(driver, r2Driver, store);
  const app = createTechPackExpressApp({
    projectStore: store,
    r2Driver,
    accountService: accountSvc,
    autoBackup: null,
    env,
  });

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;
  const originHeaders = { 'Content-Type': 'application/json', Origin: base };

  const countLibraryAssetRows = async () =>
    (await driver.prepare('SELECT COUNT(*) AS cnt FROM library_assets').first<{ cnt: number }>())?.cnt ?? -1;

  const listR2Objects = (): string[] => {
    const out: string[] = [];
    const walk = (dir: string) => {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (!entry.name.endsWith('.meta.json')) out.push(full);
      }
    };
    walk(r2Dir);
    return out;
  };

  try {
    // Direct service calls: rejected before filename/MIME/buffer validation even with invalid input
    for (const deniedActor of [
      { ...baseActor, userId: 'usr_direct_viewer', role: 'customer' as const, brandRole: 'viewer' as const },
      { ...baseActor, userId: 'usr_direct_factory', role: 'factory' as const, brandRole: undefined },
      {
        ...baseActor,
        userId: 'usr_direct_suspended',
        role: 'customer' as const,
        brandRole: 'owner' as const,
        accountStatus: 'suspended' as const,
      },
      {
        ...baseActor,
        userId: 'usr_direct_pending',
        role: 'admin' as const,
        brandRole: undefined,
        accountStatus: 'pending_activation' as const,
      },
    ]) {
      await assert.rejects(
        assetSvc.uploadLibraryAsset(deniedActor, {
          fileName: '../invalid.exe',
          mimeType: 'application/x-msdownload',
          contentBase64OrUtf8: '',
          encoding: 'utf8',
        }),
        AuthorizationError,
        `Direct uploadLibraryAsset must reject ${deniedActor.userId} before input validation`,
      );
    }
    assert.equal(await countLibraryAssetRows(), 0, 'Direct rejected uploads must not create library_assets rows');
    assert.equal(listR2Objects().length, 0, 'Direct rejected uploads must not write R2 objects');

    const rejectedAuditsBeforeHttp = await driver
      .prepare("SELECT actor_user_id FROM audit_events WHERE action = 'asset.access_rejected'")
      .all<{ actor_user_id: string }>();
    assert.equal(
      rejectedAuditsBeforeHttp.length,
      4,
      'Each direct rejection must record an asset.access_rejected audit',
    );

    // Bootstrap RUN Admin
    const bootRes = await fetch(`${base}/api/v1/auth/bootstrap-admin`, {
      method: 'POST',
      headers: originHeaders,
      body: JSON.stringify({
        bootstrapSecret: 'bootstrap-htm-rbac-secret-1234',
        email: 'admin@htm-rbac.test',
        displayName: 'RUN Admin',
        password: 'AdminPassword123',
      }),
    });
    assert.equal(bootRes.status, 201);
    const adminCookie = extractCookie(bootRes);
    const { csrfToken: adminCsrf } = (await bootRes.json()) as { csrfToken: string };
    const adminHeaders = { ...originHeaders, Cookie: adminCookie, 'x-csrf-token': adminCsrf };

    const inviteAndAccept = async (
      inviterHeaders: Record<string, string>,
      endpoint: '/api/v1/auth/invitations' | '/api/v1/team/invitations',
      inviteBody: Record<string, unknown>,
      displayName: string,
      password: string,
    ) => {
      const invRes = await fetch(`${base}${endpoint}`, {
        method: 'POST',
        headers: inviterHeaders,
        body: JSON.stringify(inviteBody),
      });
      if (invRes.status !== 201) {
        assert.fail(`invite failed (${invRes.status}): ${await invRes.text()}`);
      }
      const { previewInvitationToken } = (await invRes.json()) as { previewInvitationToken: string };
      const accRes = await fetch(`${base}/api/v1/auth/invitations/accept`, {
        method: 'POST',
        headers: originHeaders,
        body: JSON.stringify({ token: previewInvitationToken, displayName, password }),
      });
      if (accRes.status !== 201) {
        assert.fail(`accept failed (${accRes.status}): ${await accRes.text()}`);
      }
      const cookie = extractCookie(accRes);
      const data = (await accRes.json()) as {
        csrfToken: string;
        user: { id: string; role: string; brandRole?: string; organizationId: string };
      };
      return {
        cookie,
        csrf: data.csrfToken,
        user: data.user,
        headers: { ...originHeaders, Cookie: cookie, 'x-csrf-token': data.csrfToken },
      };
    };

    const owner = await inviteAndAccept(
      adminHeaders,
      '/api/v1/auth/invitations',
      { email: 'owner@htm-rbac.test', role: 'customer', organizationName: 'RBAC Atelier' },
      'Brand Owner',
      'OwnerPass123!',
    );
    const editor = await inviteAndAccept(
      owner.headers,
      '/api/v1/team/invitations',
      { email: 'editor@htm-rbac.test', brandRole: 'editor' },
      'Brand Editor',
      'EditorPass123!',
    );
    const viewer = await inviteAndAccept(
      owner.headers,
      '/api/v1/team/invitations',
      { email: 'viewer@htm-rbac.test', brandRole: 'viewer' },
      'Brand Viewer',
      'ViewerPass123!',
    );
    const staff = await inviteAndAccept(
      adminHeaders,
      '/api/v1/auth/invitations',
      { email: 'staff@htm-rbac.test', role: 'staff', organizationName: 'RUN APPAREL' },
      'RUN Staff',
      'StaffPass123!',
    );
    const factory = await inviteAndAccept(
      adminHeaders,
      '/api/v1/auth/invitations',
      { email: 'factory@htm-rbac.test', role: 'factory', organizationName: 'Partner Factory' },
      'Factory User',
      'FactoryPass123!',
    );

    const svgPayload = JSON.stringify({
      fileName: 'htm-rbac-check.svg',
      mimeType: 'image/svg+xml',
      encoding: 'utf8',
      contentBase64OrUtf8: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>',
    });

    // Denied HTTP actors: brand viewer and factory must receive 403 and persist nothing
    for (const [label, session] of [
      ['brand viewer', viewer],
      ['factory', factory],
    ] as const) {
      const res = await fetch(`${base}/api/v1/library/poms/htm-assets`, {
        method: 'POST',
        headers: session.headers,
        body: svgPayload,
      });
      assert.equal(res.status, 403, `POST /api/v1/library/poms/htm-assets must return 403 for ${label}`);
    }
    assert.equal(await countLibraryAssetRows(), 0, 'Rejected HTTP uploads must leave 0 rows in library_assets');
    assert.equal(listR2Objects().length, 0, 'Rejected HTTP uploads must leave 0 objects in R2');

    // Allowed HTTP actors: brand owner, brand editor, internal staff, and internal admin receive 201
    let ownerAssetId = '';
    for (const [label, headers] of [
      ['brand owner', owner.headers],
      ['brand editor', editor.headers],
      ['internal staff', staff.headers],
      ['internal admin', adminHeaders],
    ] as const) {
      const res = await fetch(`${base}/api/v1/library/poms/htm-assets`, {
        method: 'POST',
        headers,
        body: svgPayload,
      });
      assert.equal(res.status, 201, `POST /api/v1/library/poms/htm-assets must return 201 for ${label}`);
      const json = (await res.json()) as { asset: LibraryAssetRecord };
      if (label === 'brand owner') {
        ownerAssetId = json.asset.id;
      }
    }
    assert.equal(await countLibraryAssetRows(), 4, 'Allowed uploads must persist 4 library_assets rows');
    assert.equal(listR2Objects().length, 4, 'Allowed uploads must persist 4 R2 objects');

    // Read-only download for same-org viewer remains intact
    const viewerDownload = await fetch(`${base}/api/v1/library/assets/${ownerAssetId}/download`, {
      headers: { Cookie: viewer.cookie },
    });
    assert.equal(viewerDownload.status, 200, 'Brand viewer must still be able to download same-org library HTM assets');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
