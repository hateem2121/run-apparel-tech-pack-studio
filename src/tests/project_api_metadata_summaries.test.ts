import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTechPackExpressApp } from '../../server';
import {
  ProjectRevisionRecordSchema,
  ProjectRevisionSummarySchema,
  SubmissionSnapshotSummarySchema,
} from '../domain/schemas';
import { validateTechPackProject } from '../domain/validationEngine';
import { EphemeralFilesystemR2Driver } from '../server/cloudStorageAbstraction';
import { AccountSessionService } from '../server/securityService';
import { SqliteTechPackStore } from '../server/sqliteRepository';
import { SubmissionWorkflowService } from '../server/submissionWorkflowService';
import { DEV_FIXTURE_IDENTITIES } from '../services/authService';
import type { ActorIdentity } from '../services/contracts';

function assertNoSnapshotBlobs(value: unknown, context: string, keyPath = '$'): void {
  if (value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      assertNoSnapshotBlobs(item, context, `${keyPath}[${index}]`);
    });
    return;
  }
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    assert.notEqual(key, 'snapshotJson', `${context}: unexpected snapshotJson field at ${keyPath}.${key}`);
    assert.notEqual(
      key,
      'immutablePayloadJson',
      `${context}: unexpected immutablePayloadJson field at ${keyPath}.${key}`,
    );
    assertNoSnapshotBlobs(nested, context, `${keyPath}.${key}`);
  }
}

async function apiJson(
  baseUrl: string,
  method: string,
  urlPath: string,
  options?: { devFixture?: string; body?: unknown },
) {
  const headers: Record<string, string> = { connection: 'close' };
  if (options?.devFixture) {
    headers['x-dev-actor-fixture'] = options.devFixture;
  }
  if (options?.body !== undefined) {
    headers['content-type'] = 'application/json';
  }
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const rawText = await res.text();
  return {
    status: res.status,
    rawText,
    body: rawText ? JSON.parse(rawText) : null,
  };
}

test('Project detail, update, restore, submit, template migration, and import commit endpoints return metadata-only summaries', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-meta-summaries-'));
  const store = new SqliteTechPackStore(path.join(tmpDir, 'test.sqlite'));
  const r2 = new EphemeralFilesystemR2Driver(path.join(tmpDir, 'r2'));
  const app = createTechPackExpressApp({
    projectStore: store,
    r2Driver: r2,
    autoBackup: null,
    env: {
      ...process.env,
      NODE_ENV: 'development',
      ALLOW_DEV_AUTH_FIXTURES: 'true',
    },
  });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;
    const alpha = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const admin = DEV_FIXTURE_IDENTITIES.run_admin;

    // 1. Create a staff master template v1, instantiate a project from it, then publish v2 for migration testing.
    const staffTpl = await store.createTemplateDraft(admin, {
      sourceTemplateId: 'tpl_a01_crewneck_tshirt',
      name: 'Summary Test Tee Template',
      familyId: 'tshirts_polos_knit_tops',
      canonicalCategoryId: 'tshirts_polos',
      productType: 'T-Shirt',
      productSubtype: 'Crewneck',
      description: 'Template for verifying metadata-only summary responses on migration.',
    });
    await store.publishTemplate(admin, staffTpl.id, 'Publish v1.0.0');

    const created = await store.instantiateProjectFromTemplate(alpha, {
      templateId: staffTpl.id,
      styleCode: 'RUN-SUM-001',
      styleName: 'Metadata Summary Tee',
      editingMode: 'professional',
    });

    const latestTpl = (await store.getTemplateById(admin, staffTpl.id)).template;
    await store.updateTemplateDraft(admin, staffTpl.id, {
      pomDefinitionIds: [...latestTpl.pomDefinitionIds, 'pom_top_bicep_width'],
      changeSummary: 'Add Bicep Width POM in v2.0.0',
      branchNewDraftVersion: true,
    });
    await store.publishTemplate(admin, staffTpl.id, 'Publish v2.0.0');

    // 2. PUT /api/v1/projects/:id (explicit revision snapshot)
    const putRes = await apiJson(baseUrl, 'PUT', `/api/v1/projects/${created.id}`, {
      devFixture: 'customer_alpha',
      body: {
        project: {
          ...created,
          style: { ...created.style, styleName: 'Metadata Summary Tee Rev 2' },
        },
        expectedRevision: created.revisionNumber,
        expectedUpdatedAt: created.updatedAt,
        saveRevisionSnapshot: true,
        revisionNotes: 'Saved Rev 2 for summary check',
      },
    });
    assert.equal(putRes.status, 200);
    assertNoSnapshotBlobs(putRes.body, 'PUT /api/v1/projects/:id');
    assert.ok(Array.isArray(putRes.body.revisions) && putRes.body.revisions.length >= 2);
    for (const rev of putRes.body.revisions) {
      ProjectRevisionSummarySchema.parse(rev);
      assert.equal('snapshotJson' in rev, false);
    }

    // 3. POST /api/v1/projects/:id/submissions (Milestone 9 submission workflow)
    const submitRes = await apiJson(baseUrl, 'POST', `/api/v1/projects/${created.id}/submissions`, {
      devFixture: 'customer_alpha',
      body: {
        customerNotes: 'Submitting Rev 2 for review',
        confirmedByUser: true,
        includeSubmissionPdf: false,
      },
    });
    assert.equal(submitRes.status, 201);
    assertNoSnapshotBlobs(submitRes.body, 'POST /api/v1/projects/:id/submissions');
    assert.ok(Array.isArray(submitRes.body.submissions) && submitRes.body.submissions.length === 1);

    // 4. GET /api/v1/projects/:id
    const getRes = await apiJson(baseUrl, 'GET', `/api/v1/projects/${created.id}`, {
      devFixture: 'customer_alpha',
    });
    assert.equal(getRes.status, 200);
    assertNoSnapshotBlobs(getRes.body, 'GET /api/v1/projects/:id');
    assert.ok(getRes.body.revisions.length >= 2);
    assert.equal(getRes.body.submissions.length, 1);
    for (const rev of getRes.body.revisions) {
      ProjectRevisionSummarySchema.parse(rev);
      assert.equal('snapshotJson' in rev, false);
    }
    for (const sub of getRes.body.submissions) {
      SubmissionSnapshotSummarySchema.parse(sub);
      assert.equal('immutablePayloadJson' in sub, false);
    }

    // 5. POST /api/v1/projects/:id/revisions/:revisionId/restore
    const rev1 = getRes.body.revisions.find((r: { revisionNumber: number }) => r.revisionNumber === 1);
    assert.ok(rev1, 'Expected revision 1 summary to exist');
    const restoreRes = await apiJson(baseUrl, 'POST', `/api/v1/projects/${created.id}/revisions/${rev1.id}/restore`, {
      devFixture: 'customer_alpha',
    });
    assert.equal(restoreRes.status, 200);
    assertNoSnapshotBlobs(restoreRes.body, 'POST /api/v1/projects/:id/revisions/:revisionId/restore');
    assert.equal(restoreRes.body.project.style.styleName, 'Metadata Summary Tee');
    for (const rev of restoreRes.body.revisions) {
      ProjectRevisionSummarySchema.parse(rev);
      assert.equal('snapshotJson' in rev, false);
    }

    // 6. POST /api/v1/projects/:id/template-migration
    const migrateRes = await apiJson(baseUrl, 'POST', `/api/v1/projects/${created.id}/template-migration`, {
      devFixture: 'customer_alpha',
      body: {
        targetTemplateId: staffTpl.id,
        userConfirmedMigration: true,
      },
    });
    assert.equal(migrateRes.status, 200);
    assertNoSnapshotBlobs(migrateRes.body, 'POST /api/v1/projects/:id/template-migration');
    assert.equal(migrateRes.body.project.sourceTemplate.templateVersion, 2);
    for (const rev of migrateRes.body.revisions) {
      ProjectRevisionSummarySchema.parse(rev);
      assert.equal('snapshotJson' in rev, false);
    }

    // 7. POST /api/v1/projects/:id/imports/:sessionId/commit
    const csvPayload = ['POM Code,Description,Base (M),Tolerance (+/-)', 'POM-IMP-99,Sleeve Opening,18.5,0.5'].join(
      '\n',
    );
    const uploadRes = await apiJson(baseUrl, 'POST', `/api/v1/projects/${created.id}/imports/upload-and-parse`, {
      devFixture: 'customer_alpha',
      body: {
        fileName: 'pom-update.csv',
        mimeType: 'text/csv',
        contentBase64OrUtf8: csvPayload,
        encoding: 'utf8',
      },
    });
    assert.equal(uploadRes.status, 201);
    const sessionId = uploadRes.body.parsedDoc.importSessionId;
    const suggestedMapping = uploadRes.body.suggestedMapping;

    const previewRes = await apiJson(baseUrl, 'POST', `/api/v1/projects/${created.id}/imports/${sessionId}/preview`, {
      devFixture: 'customer_alpha',
      body: {
        mappingConfig: {
          ...suggestedMapping,
          sourceMeasurementUnit: 'cm',
          convertToProjectBaseUnit: true,
        },
      },
    });
    assert.equal(previewRes.status, 200);
    const previewPlanId = previewRes.body.previewPlan.previewPlanId;
    const latestProject = (
      await apiJson(baseUrl, 'GET', `/api/v1/projects/${created.id}`, {
        devFixture: 'customer_alpha',
      })
    ).body.project;

    const commitRes = await apiJson(baseUrl, 'POST', `/api/v1/projects/${created.id}/imports/${sessionId}/commit`, {
      devFixture: 'customer_alpha',
      body: {
        previewPlanId,
        expectedProjectRevision: latestProject.revisionNumber,
        idempotencyKey: 'idem_summary_commit_1',
        userConfirmedCommit: true,
        userConfirmedVerificationInvalidation: true,
      },
    });
    assert.equal(commitRes.status, 200);
    assertNoSnapshotBlobs(commitRes.body, 'POST /api/v1/projects/:id/imports/:sessionId/commit');
    assert.ok(Array.isArray(commitRes.body.revisions) && commitRes.body.revisions.length >= 4);
    for (const rev of commitRes.body.revisions) {
      ProjectRevisionSummarySchema.parse(rev);
      assert.equal('snapshotJson' in rev, false);
    }

    // 8. Verify GET /api/v1/projects/:id/backup still includes full revision snapshots
    const backupRes = await apiJson(baseUrl, 'GET', `/api/v1/projects/${created.id}/backup`, {
      devFixture: 'customer_alpha',
    });
    assert.equal(backupRes.status, 200);
    const archive = backupRes.body.archive ?? backupRes.body;
    assert.ok(Array.isArray(archive.revisionHistory) && archive.revisionHistory.length >= 4);
    for (const rev of archive.revisionHistory) {
      ProjectRevisionRecordSchema.parse(rev);
      assert.ok(rev.snapshotJson.length > 100);
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    store.driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('GET /api/v1/projects/:id/revisions/:revisionId and summary queries enforce authorization rules', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-rev-auth-'));
  const store = new SqliteTechPackStore(path.join(tmpDir, 'test.sqlite'));
  const r2 = new EphemeralFilesystemR2Driver(path.join(tmpDir, 'r2'));
  const app = createTechPackExpressApp({
    projectStore: store,
    r2Driver: r2,
    autoBackup: null,
    env: {
      ...process.env,
      NODE_ENV: 'development',
      ALLOW_DEV_AUTH_FIXTURES: 'true',
    },
  });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;
    const alpha = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const staff = DEV_FIXTURE_IDENTITIES.run_staff;
    const now = new Date().toISOString();
    store.driver.exec(
      `INSERT INTO organizations (id, name, slug, organization_type, status, created_at, updated_at)
       VALUES ('org_factory_mill_1', 'Mill One', 'org-factory-mill-1', 'factory', 'active', '${now}', '${now}')`,
    );
    const factory: ActorIdentity = {
      userId: 'usr_factory_summary_test',
      displayName: 'Factory Reader',
      email: 'factory@mill.example',
      role: 'factory',
      organizationId: 'org_factory_mill_1',
      organizationName: 'Mill One',
      isDevelopmentFixture: true,
      accountStatus: 'active',
    };

    const created = await store.createProject(alpha, {
      styleCode: 'RUN-AUTH-REV',
      styleName: 'Revision Auth Hoodie',
      categoryId: 'hoodies_sweatshirts',
    });

    // Submit Rev 1 via Milestone 9 submission workflow
    const workflowService = new SubmissionWorkflowService(store, r2, new AccountSessionService(store.driver));
    await workflowService.createSubmission(alpha, created.id, {
      customerNotes: 'Submitted Rev 1',
      confirmedByUser: true,
      includeSubmissionPdf: false,
    });
    const submittedProject = await store.getProjectById(alpha, created.id);

    // Save unsubmitted Rev 2 draft
    await store.updateProject(alpha, {
      project: {
        ...submittedProject,
        style: { ...submittedProject.style, styleName: 'Secret Unsubmitted Rev 2' },
      },
      expectedRevision: submittedProject.revisionNumber,
      expectedUpdatedAt: submittedProject.updatedAt,
      saveRevisionSnapshot: true,
      revisionNotes: 'Private draft Rev 2',
    });
    // Share submitted project with factory as staff
    await store.setFactorySharing(staff, created.id, [factory.organizationId]);

    const ownerSummaries = await store.listRevisionSummaries(alpha, created.id);
    const rev1Summary = ownerSummaries.find((r) => r.revisionNumber === 1);
    const rev2Summary = ownerSummaries.find((r) => r.revisionNumber === 2);
    assert.ok(rev1Summary && rev2Summary);

    // Owner can read both Rev 1 and Rev 2 via on-demand HTTP endpoint
    const ownerRev2Res = await apiJson(baseUrl, 'GET', `/api/v1/projects/${created.id}/revisions/${rev2Summary.id}`, {
      devFixture: 'customer_alpha',
    });
    assert.equal(ownerRev2Res.status, 200);
    const parsedOwnerRev2 = ProjectRevisionRecordSchema.parse(ownerRev2Res.body.revision);
    assert.equal(parsedOwnerRev2.revisionNumber, 2);
    assert.match(parsedOwnerRev2.snapshotJson, /Secret Unsubmitted Rev 2/);

    // Staff can read submitted Rev 1 via on-demand HTTP endpoint
    const staffRev1Res = await apiJson(baseUrl, 'GET', `/api/v1/projects/${created.id}/revisions/${rev1Summary.id}`, {
      devFixture: 'run_staff',
    });
    assert.equal(staffRev1Res.status, 200);
    const parsedStaffRev1 = ProjectRevisionRecordSchema.parse(staffRev1Res.body.revision);
    assert.equal(parsedStaffRev1.revisionNumber, 1);
    assert.ok(parsedStaffRev1.snapshotJson.length > 100);

    // Staff is rejected (403) on unsubmitted draft Rev 2
    const staffRev2Res = await apiJson(baseUrl, 'GET', `/api/v1/projects/${created.id}/revisions/${rev2Summary.id}`, {
      devFixture: 'run_staff',
    });
    assert.equal(staffRev2Res.status, 403);

    // Staff summary list only returns submitted revisions (never unsubmitted Rev 2)
    const staffGetRes = await apiJson(baseUrl, 'GET', `/api/v1/projects/${created.id}`, {
      devFixture: 'run_staff',
    });
    assert.equal(staffGetRes.status, 200);
    assertNoSnapshotBlobs(staffGetRes.body, 'Staff GET /api/v1/projects/:id');
    assert.ok(staffGetRes.body.revisions.length >= 1);
    assert.ok(
      staffGetRes.body.revisions.every((r: { revisionNumber: number }) => r.revisionNumber === 1),
      'Staff should only receive submitted revision 1 summaries, never unsubmitted Rev 2',
    );

    // Cross-tenant Customer Beta is rejected (403)
    const betaRev1Res = await apiJson(baseUrl, 'GET', `/api/v1/projects/${created.id}/revisions/${rev1Summary.id}`, {
      devFixture: 'customer_beta',
    });
    assert.equal(betaRev1Res.status, 403);

    // Missing revision ID returns 404
    const missingRevRes = await apiJson(baseUrl, 'GET', `/api/v1/projects/${created.id}/revisions/rev_does_not_exist`, {
      devFixture: 'customer_alpha',
    });
    assert.equal(missingRevRes.status, 404);

    // Factory account gets [] for summaries and AuthorizationError on getRevisionById
    assert.deepEqual(await store.listRevisionSummaries(factory, created.id), []);
    assert.deepEqual(await store.listSubmissionSummariesForProject(factory, created.id), []);
    await assert.rejects(
      () => store.getRevisionById(factory, created.id, rev1Summary.id),
      /factory accounts cannot view project revision snapshots/i,
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    store.driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Benchmark: 22-revision and 3-submission hoodies_sweatshirts project reduces GET and PUT payload by >90%', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-bench-meta-'));
  const store = new SqliteTechPackStore(':memory:');
  const workflowService = new SubmissionWorkflowService(
    store,
    new EphemeralFilesystemR2Driver(path.join(tmpDir, 'r2')),
    new AccountSessionService(store.driver),
  );
  try {
    const alpha = DEV_FIXTURE_IDENTITIES.customer_alpha;
    let project = await store.createProject(alpha, {
      styleCode: 'RUN-BENCH-HDY',
      styleName: 'Heavyweight Benchmark Hoodie',
      categoryId: 'hoodies_sweatshirts',
      baseMeasurementUnit: 'cm',
    });

    // Build 22 revisions total (initial Rev 1 + 21 saved revision snapshots) and 3 submissions
    for (let rev = 2; rev <= 22; rev += 1) {
      project = await store.updateProject(alpha, {
        project: {
          ...project,
          style: {
            ...project.style,
            fitDescription: `Heavyweight fleece hoodie iteration ${rev} with updated seam allowances and grading.`,
          },
        },
        expectedRevision: project.revisionNumber,
        expectedUpdatedAt: project.updatedAt,
        saveRevisionSnapshot: true,
        revisionNotes: `Revision ${rev} spec update`,
      });
      if (rev === 7 || rev === 14 || rev === 21) {
        await workflowService.createSubmission(alpha, project.id, {
          customerNotes: `Submission at revision ${rev}`,
          confirmedByUser: true,
          includeSubmissionPdf: false,
        });
        project = await store.getProjectById(alpha, project.id);
      }
    }

    const validationReport = validateTechPackProject(project);

    // Measure BEFORE (full snapshot queries)
    const t0BeforeGet = performance.now();
    const fullRevisions = await store.listRevisions(alpha, project.id);
    const fullSubmissions = await store.listSubmissionsForProject(alpha, project.id);
    const beforeGetMs = performance.now() - t0BeforeGet;
    const beforeGetBytes = Buffer.byteLength(
      JSON.stringify({ project, revisions: fullRevisions, submissions: fullSubmissions, validationReport }),
      'utf8',
    );

    const t0BeforePut = performance.now();
    const fullRevisionsForPut = await store.listRevisions(alpha, project.id);
    const beforePutMs = performance.now() - t0BeforePut;
    const beforePutBytes = Buffer.byteLength(
      JSON.stringify({ project, revisions: fullRevisionsForPut, validationReport }),
      'utf8',
    );

    // Measure AFTER (metadata-only summary queries)
    const t0AfterGet = performance.now();
    const summaryRevisions = await store.listRevisionSummaries(alpha, project.id);
    const summarySubmissions = await store.listSubmissionSummariesForProject(alpha, project.id);
    const afterGetMs = performance.now() - t0AfterGet;
    const afterGetBytes = Buffer.byteLength(
      JSON.stringify({ project, revisions: summaryRevisions, submissions: summarySubmissions, validationReport }),
      'utf8',
    );

    const t0AfterPut = performance.now();
    const summaryRevisionsForPut = await store.listRevisionSummaries(alpha, project.id);
    const afterPutMs = performance.now() - t0AfterPut;
    const afterPutBytes = Buffer.byteLength(
      JSON.stringify({ project, revisions: summaryRevisionsForPut, validationReport }),
      'utf8',
    );

    const getReductionPct = ((beforeGetBytes - afterGetBytes) / beforeGetBytes) * 100;
    const putReductionPct = ((beforePutBytes - afterPutBytes) / beforePutBytes) * 100;

    console.log(
      [
        `[Benchmark 22-rev / 3-sub hoodies_sweatshirts]`,
        `GET: ${(beforeGetBytes / 1024).toFixed(1)} KiB (${beforeGetMs.toFixed(2)} ms) -> ${(afterGetBytes / 1024).toFixed(1)} KiB (${afterGetMs.toFixed(2)} ms) [${getReductionPct.toFixed(1)}% reduction]`,
        `PUT: ${(beforePutBytes / 1024).toFixed(1)} KiB (${beforePutMs.toFixed(2)} ms) -> ${(afterPutBytes / 1024).toFixed(1)} KiB (${afterPutMs.toFixed(2)} ms) [${putReductionPct.toFixed(1)}% reduction]`,
      ].join('\n'),
    );

    assert.equal(summaryRevisions.length, fullRevisions.length);
    assert.equal(summarySubmissions.length, 3);
    assert.ok(getReductionPct > 90, `Expected >90% GET payload reduction, got ${getReductionPct.toFixed(1)}%`);
    assert.ok(putReductionPct > 90, `Expected >90% PUT payload reduction, got ${putReductionPct.toFixed(1)}%`);
    assert.ok(
      afterGetBytes < 35 * 1024,
      `Expected GET summary payload < 35 KiB, got ${(afterGetBytes / 1024).toFixed(1)} KiB`,
    );
    assert.ok(
      afterPutBytes < 35 * 1024,
      `Expected PUT summary payload < 35 KiB, got ${(afterPutBytes / 1024).toFixed(1)} KiB`,
    );
  } finally {
    store.driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('getProjectDetail preserves submissionSummaryColumns optimization for owners and factory fast path without extra queries', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-detail-query-opt-'));
  const store = new SqliteTechPackStore(path.join(tmpDir, 'test.sqlite'));
  const r2 = new EphemeralFilesystemR2Driver(path.join(tmpDir, 'r2'));
  const workflowService = new SubmissionWorkflowService(store, r2, new AccountSessionService(store.driver));

  try {
    const alpha = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const staff = DEV_FIXTURE_IDENTITIES.run_staff;
    const now = new Date().toISOString();
    store.driver.exec(
      `INSERT INTO organizations (id, name, slug, organization_type, status, created_at, updated_at)
       VALUES ('org_factory_opt', 'Opt Factory', 'org-factory-opt', 'factory', 'active', '${now}', '${now}')`,
    );
    const factory: ActorIdentity = {
      userId: 'usr_factory_opt',
      displayName: 'Factory Opt',
      email: 'factory-opt@example.test',
      role: 'factory',
      organizationId: 'org_factory_opt',
      organizationName: 'Opt Factory',
      isDevelopmentFixture: true,
      accountStatus: 'active',
    };

    const created = await store.createProject(alpha, {
      styleCode: 'RUN-OPT-1',
      styleName: 'Query Opt Jacket',
      categoryId: 'jackets_outerwear',
    });
    await workflowService.createSubmission(alpha, created.id, {
      customerNotes: 'Submitted for query check',
      confirmedByUser: true,
      includeSubmissionPdf: false,
    });
    await store.setFactorySharing(staff, created.id, ['org_factory_opt']);

    const executedSql: string[] = [];
    const originalPrepare = store.driver.prepare.bind(store.driver);
    store.driver.prepare = ((sql: string) => {
      executedSql.push(sql);
      return originalPrepare(sql);
    }) as typeof store.driver.prepare;

    try {
      // 1. Owner uses submissionSummaryColumns (no immutable_payload_json)
      executedSql.length = 0;
      const ownerDetail = await store.getProjectDetail(alpha, created.id);
      assert.equal(ownerDetail.submissions.length, 1);
      const ownerSubQueries = executedSql.filter((sql) => sql.includes('FROM submissions'));
      assert.equal(ownerSubQueries.length, 1);
      assert.equal(
        ownerSubQueries[0].includes('immutable_payload_json'),
        false,
        'Owner getProjectDetail must select submissionSummaryColumns without immutable_payload_json',
      );

      // 2. Staff on external submitted project selects submissionColumns (with immutable_payload_json)
      executedSql.length = 0;
      const staffDetail = await store.getProjectDetail(staff, created.id);
      assert.equal(staffDetail.submissions.length, 1);
      const staffSubQueries = executedSql.filter((sql) => sql.includes('FROM submissions'));
      assert.ok(
        staffSubQueries.some((sql) => sql.includes('immutable_payload_json')),
        'External staff getProjectDetail must select immutable_payload_json for snapshot hydration',
      );

      // 3. Factory fast path returns empty revisions/submissions with zero project_revisions queries
      executedSql.length = 0;
      const factoryDetail = await store.getProjectDetail(factory, created.id);
      assert.deepEqual(factoryDetail.revisions, []);
      assert.deepEqual(factoryDetail.submissions, []);
      const factoryRevQueries = executedSql.filter((sql) => sql.includes('FROM project_revisions'));
      assert.equal(factoryRevQueries.length, 0, 'Factory getProjectDetail fast path must not query project_revisions');
    } finally {
      store.driver.prepare = originalPrepare;
    }
  } finally {
    store.driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
