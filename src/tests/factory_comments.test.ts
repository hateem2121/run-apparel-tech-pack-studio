import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  commentsFromFile,
  guardFactoryCommentsOnSave,
  isDuplicateComment,
  parseFactoryCommentFile,
} from '../domain/factoryCommentEngine';
import { FactoryCommentSchema } from '../domain/factoryCommentSchemas';
import { translateFactoryStatus, translateFactoryText, translatePlaceHeading } from '../domain/factoryTranslation';
import { createFictionalDemoProjectFixture } from '../domain/manufacturingEngine';
import { NotFoundError, OptimisticConcurrencyError, SqliteTechPackStore } from '../server/sqliteRepository';
import { AuthorizationError, DEV_FIXTURE_IDENTITIES } from '../services/authService';
import type { ActorIdentity } from '../services/contracts';
import { commentFormScript, commentFormScriptHash } from '../services/pdfReadingCopy';
import { must } from './testHelpers';

const fileText = (comments: Array<{ about: string; text: string }>, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    format: 'run-apparel-factory-comments-v1',
    styleCode: 'DEMO-JKT-404',
    revisionLabel: 'Rev 1.0',
    author: 'Line 2 QA',
    factory: 'Sialkot unit',
    comments,
    ...extra,
  });

test('the reading copy comment form is allowed by the hash in its content policy', () => {
  assert.equal(createHash('sha256').update(commentFormScript).digest('base64'), commentFormScriptHash);
});

test('comment files are checked as untrusted input and pinned to measurements by code', () => {
  const ok = parseFactoryCommentFile(
    fileText([
      { about: 'POM-O01 Chest Width', text: 'Chest 1 cm wide' },
      { about: 'General', text: '<script>alert(1)</script>' },
    ]),
  );
  assert.equal(ok.ok, true);
  assert.equal(parseFactoryCommentFile('not json').ok, false);
  assert.equal(
    parseFactoryCommentFile(fileText([{ about: 'General', text: 'x' }], { format: 'something-else' })).ok,
    false,
  );
  assert.equal(parseFactoryCommentFile(fileText([])).ok, false, 'a file needs at least one comment');
  assert.equal(parseFactoryCommentFile(fileText([{ about: 'General', text: 'x'.repeat(2001) }])).ok, false);
  assert.equal(parseFactoryCommentFile(' '.repeat(600 * 1024)).ok, false, 'files over 512 KB are refused');

  const project = createFictionalDemoProjectFixture('technical_outerwear_jacket');
  let n = 0;
  const comments = commentsFromFile(
    project,
    (ok as { ok: true; file: never }).file,
    'usr_x',
    '2026-11-29T10:00:00.000Z',
    (prefix) => `${prefix}_${++n}`,
  );
  assert.equal(
    comments[0].pomId,
    must(
      project.pointsOfMeasure.find((pom) => pom.pomCode === 'POM-O01'),
      'POM-O01',
    ).id,
  );
  assert.equal(comments[1].pomId, undefined);
  assert.equal(comments[1].text, '<script>alert(1)</script>', 'stored as plain text; the screen shows it as text');
  assert.equal(isDuplicateComment(comments, { ...comments[0], id: 'other' }), true);
});

function factoryActor(organizationId: string): ActorIdentity {
  return {
    userId: `usr_factory_${organizationId}`,
    displayName: 'Factory QA',
    email: 'qa@example.test',
    role: 'factory',
    organizationId,
    organizationName: `Factory ${organizationId}`,
    isDevelopmentFixture: true,
    accountStatus: 'active',
  };
}

test('factory accounts read only shared, submitted packs, never edit them, and add comments the server stamps', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-factory-'));
  const store = new SqliteTechPackStore(path.join(tmpDir, 'studio.sqlite'));
  store.seedDevelopmentStarterIfEmpty();
  const customer = DEV_FIXTURE_IDENTITIES.customer_alpha;
  const staff = DEV_FIXTURE_IDENTITIES.run_staff;
  const now = new Date().toISOString();
  store.driver.exec(
    `INSERT INTO organizations (id, name, slug, organization_type, status, created_at, updated_at) VALUES ('org_factory_1', 'Factory One', 'org-factory-1', 'factory', 'active', '${now}', '${now}')`,
  );
  const factory = factoryActor('org_factory_1');
  try {
    const created = await store.createProject(customer, {
      styleCode: 'RUN-FAC-1',
      styleName: 'Shared jacket',
      categoryId: 'jackets_outerwear',
    });

    // Comments imported from a file are stamped by the server; a forged account comment becomes a file comment.
    const forged = {
      id: 'fcm_forged',
      source: 'factory_account' as const,
      author: 'Someone',
      factory: 'X',
      factoryOrganizationId: 'org_factory_1',
      about: 'General',
      text: 'Check the zip',
      revisionLabel: 'Rev 1.0',
      receivedAt: '2020-01-01T00:00:00.000Z',
      receivedByUserId: 'usr_other',
      status: 'open' as const,
      response: '',
    };
    const saved = await store.updateProject(customer, { project: { ...created, factoryComments: [forged] } });
    const stored = must(saved.factoryComments?.[0], 'stored factory comment');
    assert.equal(stored.source, 'reading_copy_file');
    assert.equal(stored.factoryOrganizationId, undefined);
    assert.equal(stored.receivedByUserId, customer.userId);
    assert.notEqual(stored.receivedAt, '2020-01-01T00:00:00.000Z');

    // What the factory wrote cannot be changed or deleted; a reply is stamped.
    const replied = await store.updateProject(customer, {
      project: {
        ...saved,
        factoryComments: [{ ...stored, text: 'rewritten', response: 'Zip changed to #5', status: 'answered' }],
      },
    });
    const repliedComment = must(replied.factoryComments?.[0], 'replied factory comment');
    assert.equal(repliedComment.text, 'Check the zip');
    assert.equal(repliedComment.respondedByUserId, customer.userId);
    const emptied = await store.updateProject(customer, { project: { ...replied, factoryComments: [] } });
    assert.equal(must(emptied.factoryComments, 'emptied factory comments').length, 1);

    // Not shared and not submitted: no access.
    await assert.rejects(store.getProjectById(factory, created.id), AuthorizationError);
    const { SubmissionWorkflowService } = await import('../server/submissionWorkflowService');
    const { EphemeralFilesystemR2Driver } = await import('../server/cloudStorageAbstraction');
    const { AccountSessionService } = await import('../server/securityService');
    const workflow = new SubmissionWorkflowService(
      store,
      new EphemeralFilesystemR2Driver(path.join(tmpDir, 'r2')),
      new AccountSessionService(store.driver),
    );
    await workflow.createSubmission(customer, created.id, {
      customerNotes: 'Please review',
      confirmedByUser: true,
      includeSubmissionPdf: false,
    });
    await assert.rejects(store.getProjectById(factory, created.id), AuthorizationError, 'submitted but not shared');

    await assert.rejects(store.setFactorySharing(customer, created.id, ['org_factory_1']), AuthorizationError);
    await assert.rejects(
      store.setFactorySharing(staff, created.id, ['org_customer_alpha']),
      NotFoundError,
      'only factory workspaces can be shared with',
    );
    assert.deepEqual(await store.setFactorySharing(staff, created.id, ['org_factory_1', 'org_factory_1']), [
      'org_factory_1',
    ]);

    const seen = await store.getProjectById(factory, created.id);
    assert.equal(
      seen.sharedWithFactoryOrganizationIds,
      undefined,
      'a factory does not see who else the pack is shared with',
    );
    assert.deepEqual(seen.factoryComments, [], "a factory does not see other people's comments");
    assert.deepEqual(await store.listSubmissionsForProject(factory, created.id), []);
    assert.ok((await store.listProjects(factory)).some((project) => project.id === created.id));
    await assert.rejects(store.updateProject(factory, { project: seen }), AuthorizationError);

    const comment = await store.addFactoryAccountComment(factory, created.id, {
      about: 'General',
      text: 'Lining colour?',
    });
    assert.equal(comment.source, 'factory_account');
    assert.equal(comment.factoryOrganizationId, 'org_factory_1');
    const working = await store.getProjectById(customer, created.id);
    assert.equal(must(working.factoryComments, 'working factory comments').length, 2);
    assert.deepEqual(
      must((await store.getProjectById(factory, created.id)).factoryComments, 'factory comments for factory').map(
        (entry) => entry.id,
      ),
      [comment.id],
    );

    // A customer save keeps the staff-set sharing list.
    const afterSave = await store.updateProject(customer, {
      project: { ...working, sharedWithFactoryOrganizationIds: [] },
    });
    assert.deepEqual(afterSave.sharedWithFactoryOrganizationIds, ['org_factory_1']);

    // Factories never write configurations, never see revisions or submission summaries, and never create or import packs.
    const { createDefaultPdfConfigurationForPreset } = await import('../domain/pdfPublishingSchemas');
    await assert.rejects(
      store.saveProjectPdfConfiguration(
        factory,
        created.id,
        createDefaultPdfConfigurationForPreset('compact_sample_room'),
      ),
      AuthorizationError,
    );
    assert.deepEqual(await store.listRevisions(factory, created.id), []);
    await assert.rejects(
      store.createProject(factory, { styleCode: 'F-1', styleName: 'Factory pack', categoryId: 'jackets_outerwear' }),
      AuthorizationError,
    );
    await assert.rejects(store.importPortableProject(factory, working), AuthorizationError);
    assert.deepEqual(await workflow.listProjectSubmissions(factory, created.id), []);

    const other = factoryActor('org_factory_2');
    await assert.rejects(
      store.addFactoryAccountComment(other, created.id, { about: 'General', text: 'hi' }),
      AuthorizationError,
    );
  } finally {
    store.driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('POST /api/v1/projects/:id/pdf-publish enforces snapshot-only revisions for external staff and full isolation for factory accounts', async () => {
  const http = await import('node:http');
  const { createTechPackExpressApp } = await import('../../server');
  const { EphemeralFilesystemR2Driver } = await import('../server/cloudStorageAbstraction');
  const { AccountSessionService, SESSION_COOKIE_NAME } = await import('../server/securityService');
  const { SubmissionWorkflowService } = await import('../server/submissionWorkflowService');
  const { ComplianceProfileSchema, MaterialComplianceSchema } = await import('../domain/complianceSchemas');
  const { createDefaultPdfConfigurationForPreset } = await import('../domain/pdfPublishingSchemas');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-pdf-authz-'));
  const store = new SqliteTechPackStore(path.join(tmpDir, 'studio.sqlite'));
  store.seedDevelopmentStarterIfEmpty();
  const r2Driver = new EphemeralFilesystemR2Driver(path.join(tmpDir, 'r2'));
  const accountSvc = new AccountSessionService(store.driver);
  const workflowService = new SubmissionWorkflowService(store, r2Driver, accountSvc);
  const app = createTechPackExpressApp({
    projectStore: store,
    r2Driver,
    accountService: accountSvc,
    env: {
      NODE_ENV: 'development',
      ALLOW_DEV_AUTH_FIXTURES: 'true',
      ADMIN_BOOTSTRAP_TOKEN: 'pdf-authz-bootstrap-2026',
    },
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  const UNSUBMITTED_CANARY = 'UNSUBMITTED_DRAFT_CANARY_991';
  const UNSUBMITTED_INTERMEDIATE_CANARY = 'UNSUBMITTED_REV4_CANARY_992';
  const CUSTOMER_SUB_CANARY = 'CUSTOMER_SUBMISSION_NOTE_CANARY_993';
  const STAFF_REVIEW_CANARY = 'STAFF_REVIEW_FEEDBACK_CANARY_994';
  const SUPPLIER_CANARY = 'WITHHELD_SUPPLIER_MILL_CANARY_995';
  const REV3_SUBMITTED_CANARY = 'SUBMITTED_REV3_NOTE_CANARY_996';
  const REV5_SUBMITTED_CANARY = 'SUBMITTED_REV5_NOTE_CANARY_997';

  try {
    const customer = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const staff = DEV_FIXTURE_IDENTITIES.run_staff;
    const admin = DEV_FIXTURE_IDENTITIES.run_admin;

    // Create a real factory organization and authenticated factory session
    const invite = await accountSvc.createInvitation(admin, {
      email: 'factory-pdf-qa@example.test',
      role: 'factory',
      organizationName: 'Factory PDF Unit',
    });
    const accepted = await accountSvc.acceptInvitation({
      rawToken: invite.rawToken,
      displayName: 'Factory PDF QA',
      password: 'FactoryStrongPassword!2026',
    });
    const factoryOrgId = accepted.user.organizationId;
    const factoryHeaders = {
      cookie: `${SESSION_COOKIE_NAME}=${accepted.rawSessionToken}`,
      'x-csrf-token': accepted.csrfToken,
    };

    const reqJson = async (method: string, urlPath: string, body: unknown, headers: Record<string, string>) => {
      const res = await fetch(`${baseUrl}${urlPath}`, {
        method,
        headers: { connection: 'close', 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
      });
      return { status: res.status, json: await res.json() };
    };

    const reqBinary = async (urlPath: string, body: unknown, headers: Record<string, string>) => {
      const res = await fetch(`${baseUrl}${urlPath}`, {
        method: 'POST',
        headers: { connection: 'close', 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
      });
      const buf = Buffer.from(await res.arrayBuffer());
      return { status: res.status, contentType: res.headers.get('content-type'), bytes: buf };
    };

    // Customer creates Rev 1
    const created = await store.createProject(customer, {
      styleCode: 'PDF-AUTHZ-1',
      styleName: 'Authz Filter Jacket',
      categoryId: 'jackets_outerwear',
    });

    // Save unsubmitted Rev 2 with UNSUBMITTED_CANARY
    const rev2 = await store.updateProject(customer, {
      project: created,
      saveRevisionSnapshot: true,
      revisionNotes: UNSUBMITTED_CANARY,
    });

    // Save Rev 3 with SUPPLIER_CANARY and REV3_SUBMITTED_CANARY
    const demo = createFictionalDemoProjectFixture('technical_outerwear_jacket');
    const demoMaterials = must(demo.materials, 'demo materials');
    const firstDemoMaterial = must(demoMaterials[0], 'first demo material');
    const supplierMat = {
      ...firstDemoMaterial,
      supplierRef: SUPPLIER_CANARY,
      compliance: MaterialComplianceSchema.parse({
        certificates: [{ id: 'c_authz', scheme: 'grs', certificateNumber: 'CU-995', holder: SUPPLIER_CANARY }],
        supplyChain: [
          { id: 's_authz', tier: 'fabric_mill', name: SUPPLIER_CANARY, countryCode: 'PK', region: 'Punjab' },
        ],
      }),
    };
    const rev3 = await store.updateProject(customer, {
      project: {
        ...rev2,
        materials: [supplierMat, ...demoMaterials.slice(1)],
        bomEntries: demo.bomEntries.map((entry, idx) =>
          idx === 0 ? { ...entry, materialId: supplierMat.id, supplierRef: SUPPLIER_CANARY } : entry,
        ),
        compliance: ComplianceProfileSchema.parse({
          productionOrders: [
            {
              id: 'o_authz',
              orderReference: 'PO-995',
              batchOrLotNumber: 'B-995',
              factoryName: SUPPLIER_CANARY,
              factoryCountryCode: 'PK',
            },
          ],
        }),
      },
      saveRevisionSnapshot: true,
      revisionNotes: REV3_SUBMITTED_CANARY,
    });

    // Customer saves PDF config with showSupplierNames: false and all sections enabled (including revisions)
    const baseConfig = createDefaultPdfConfigurationForPreset('comprehensive_factory_tech_pack');
    const savedConfig = await store.saveProjectPdfConfiguration(customer, created.id, {
      ...baseConfig,
      showSupplierNames: false,
      sections: baseConfig.sections.map((section) => ({ ...section, included: true })),
    });

    // Customer submits Rev 3 with CUSTOMER_SUB_CANARY
    const sub1 = await workflowService.createSubmission(customer, created.id, {
      customerNotes: CUSTOMER_SUB_CANARY,
      confirmedByUser: true,
      includeSubmissionPdf: false,
    });

    // Staff adds STAFF_REVIEW_CANARY review feedback and shares project with factoryOrgId
    await workflowService.recordReviewDecision(staff, sub1.submission.id, {
      decision: 'revision_requested',
      rationale: STAFF_REVIEW_CANARY,
      associatedFeedbackIds: [],
    });
    await store.setFactorySharing(staff, created.id, [factoryOrgId]);

    // External staff publishes PDF: must NOT see UNSUBMITTED_CANARY, MUST see submitted Rev 3
    const staffHeaders = { 'x-dev-actor-fixture': 'run_staff' };
    const staffPdf = await reqJson(
      'POST',
      `/api/v1/projects/${created.id}/pdf-publish`,
      { sourceType: 'submitted_snapshot', configuration: savedConfig, recordAuditEvent: false },
      staffHeaders,
    );
    assert.equal(staffPdf.status, 200);
    const staffLayout = JSON.stringify(staffPdf.json.layoutModel);
    assert.ok(
      !staffLayout.includes(UNSUBMITTED_CANARY),
      'external staff must not see unsubmitted intermediate revision notes',
    );
    assert.ok(staffLayout.includes(REV3_SUBMITTED_CANARY), 'external staff should still see submitted revision notes');

    const staffBin = await reqBinary(
      `/api/v1/projects/${created.id}/pdf-publish?format=binary`,
      { sourceType: 'submitted_snapshot', configuration: savedConfig, recordAuditEvent: false },
      staffHeaders,
    );
    assert.equal(staffBin.status, 200);
    assert.match(staffBin.contentType ?? '', /application\/pdf/);
    assert.ok(!staffBin.bytes.toString('latin1').includes(UNSUBMITTED_CANARY));

    // Shared factory publishes PDF attempting to override showSupplierNames: true and revisions: included: true
    const factoryPdf = await reqJson(
      'POST',
      `/api/v1/projects/${created.id}/pdf-publish`,
      {
        sourceType: 'submitted_snapshot',
        configuration: {
          ...savedConfig,
          showSupplierNames: true,
          sections: savedConfig.sections.map((section) => ({ ...section, included: true, forceIncludeIfEmpty: true })),
        },
        recordAuditEvent: false,
      },
      factoryHeaders,
    );
    assert.equal(factoryPdf.status, 200);
    assert.equal(factoryPdf.json.exportAudit.actorRole, 'factory');
    const factoryLayout = JSON.stringify(factoryPdf.json.layoutModel);
    assert.ok(!factoryLayout.includes(UNSUBMITTED_CANARY), 'factory must not see unsubmitted revision notes');
    assert.ok(
      !factoryLayout.includes(REV3_SUBMITTED_CANARY),
      'factory must not see submitted revision notes or fallback project.revisionNotes',
    );
    assert.ok(!factoryLayout.includes(CUSTOMER_SUB_CANARY), 'factory must not see customer submission notes');
    assert.ok(!factoryLayout.includes(STAFF_REVIEW_CANARY), 'factory must not see staff review feedback');
    assert.ok(!factoryLayout.includes(SUPPLIER_CANARY), 'factory must not override showSupplierNames: false');
    assert.ok(
      !factoryPdf.json.layoutModel.sections.some((s: { sectionId: string }) => s.sectionId === 'revisions'),
      'factory PDF must omit revisions section',
    );

    // Factory calling with sourceType: 'live_draft' and omitted configuration must succeed cleanly without leaking
    const factoryDefaultPdf = await reqJson(
      'POST',
      `/api/v1/projects/${created.id}/pdf-publish`,
      { sourceType: 'live_draft', recordAuditEvent: false },
      factoryHeaders,
    );
    assert.equal(factoryDefaultPdf.status, 200);
    const factoryDefaultLayout = JSON.stringify(factoryDefaultPdf.json.layoutModel);
    assert.ok(!factoryDefaultLayout.includes(UNSUBMITTED_CANARY));
    assert.ok(!factoryDefaultLayout.includes(REV3_SUBMITTED_CANARY));
    assert.ok(!factoryDefaultLayout.includes(CUSTOMER_SUB_CANARY));
    assert.ok(!factoryDefaultLayout.includes(STAFF_REVIEW_CANARY));
    assert.ok(!factoryDefaultLayout.includes(SUPPLIER_CANARY));

    // Multi-submission edge case: Rev 4 unsubmitted, Rev 5 submitted; external staff selecting sub1 (Rev 3)
    const rev4 = await store.updateProject(customer, {
      project: { ...rev3, style: { ...rev3.style, styleName: 'Draft Rev 4 Name' } },
      saveRevisionSnapshot: true,
      revisionNotes: UNSUBMITTED_INTERMEDIATE_CANARY,
    });
    await store.updateProject(customer, {
      project: { ...rev4, style: { ...rev4.style, styleName: 'Submitted Rev 5 Name' } },
      saveRevisionSnapshot: true,
      revisionNotes: REV5_SUBMITTED_CANARY,
    });
    await workflowService.createSubmission(customer, created.id, {
      customerNotes: 'Second submission notes',
      confirmedByUser: true,
      includeSubmissionPdf: false,
    });

    const staffSub1Pdf = await reqJson(
      'POST',
      `/api/v1/projects/${created.id}/pdf-publish`,
      {
        sourceType: 'submitted_snapshot',
        sourceReferenceId: sub1.submission.id,
        configuration: savedConfig,
        recordAuditEvent: false,
      },
      staffHeaders,
    );
    assert.equal(staffSub1Pdf.status, 200);
    const staffSub1Layout = JSON.stringify(staffSub1Pdf.json.layoutModel);
    assert.equal(staffSub1Pdf.json.exportAudit.projectRevision, rev3.revisionNumber);
    assert.ok(!staffSub1Layout.includes(UNSUBMITTED_CANARY));
    assert.ok(!staffSub1Layout.includes(UNSUBMITTED_INTERMEDIATE_CANARY));
    assert.ok(staffSub1Layout.includes(REV3_SUBMITTED_CANARY));
    assert.ok(staffSub1Layout.includes(REV5_SUBMITTED_CANARY));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    store.driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('threaded replies, @mentions, role-based status updates, staff reload overlay, and legacy compatibility', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-factory-threads-'));
  const store = new SqliteTechPackStore(path.join(tmpDir, 'studio.sqlite'));
  store.seedDevelopmentStarterIfEmpty();
  const customer = DEV_FIXTURE_IDENTITIES.customer_alpha;
  const staff = DEV_FIXTURE_IDENTITIES.run_staff;
  const now = new Date().toISOString();
  store.driver.exec(`
    INSERT INTO organizations (id, name, slug, organization_type, status, created_at, updated_at)
    VALUES
      ('org_factory_1', 'Factory One', 'org-factory-1', 'factory', 'active', '${now}', '${now}'),
      ('org_factory_2', 'Factory Two', 'org-factory-2', 'factory', 'active', '${now}', '${now}');
    INSERT INTO users (id, email, display_name, password_hash, password_salt, role, organization_id, organization_name, status, is_org_owner, created_at, updated_at)
    VALUES
      ('usr_staff_real', 'sora@wear-run.example', 'Sora Takahashi', 'h', 's', 'staff', 'org_run_apparel_internal', 'RUN APPAREL', 'active', 0, '${now}', '${now}'),
      ('usr_fac_1', 'qa@factory1.example', 'Amina QA', 'h', 's', 'factory', 'org_factory_1', 'Factory One', 'active', 0, '${now}', '${now}'),
      ('usr_fac_2', 'qa@factory2.example', 'Tariq QA', 'h', 's', 'factory', 'org_factory_2', 'Factory Two', 'active', 0, '${now}', '${now}');
  `);
  const factory1 = factoryActor('org_factory_1');
  const factory2 = factoryActor('org_factory_2');

  try {
    const created = await store.createProject(customer, {
      styleCode: 'RUN-THR-1',
      styleName: 'Threaded Jacket',
      categoryId: 'jackets_outerwear',
    });
    const firstPom = created.pointsOfMeasure[0];
    assert.ok(firstPom, 'project has at least one POM');

    const { SubmissionWorkflowService } = await import('../server/submissionWorkflowService');
    const { EphemeralFilesystemR2Driver } = await import('../server/cloudStorageAbstraction');
    const { AccountSessionService } = await import('../server/securityService');
    const workflow = new SubmissionWorkflowService(
      store,
      new EphemeralFilesystemR2Driver(path.join(tmpDir, 'r2')),
      new AccountSessionService(store.driver),
    );
    await workflow.createSubmission(customer, created.id, {
      customerNotes: 'Ready for factory review',
      confirmedByUser: true,
      includeSubmissionPdf: false,
    });
    await store.setFactorySharing(staff, created.id, ['org_factory_1']);

    // Staff reloading the submitted customer project sees saved factory sharing state!
    const staffReloaded = await store.getProjectById(staff, created.id);
    assert.deepEqual(staffReloaded.sharedWithFactoryOrganizationIds, ['org_factory_1']);

    // Factory posts a live comment linked to a POM with an @mention
    const comment = await store.addFactoryAccountComment(factory1, created.id, {
      about: `${firstPom.pomCode} ${firstPom.name}`,
      text: 'Please confirm chest width tolerance @sora.takahashi',
      mentions: [{ userId: 'usr_staff_real', displayName: 'Sora Takahashi', handle: 'sora.takahashi' }],
    });
    assert.equal(comment.pomId, firstPom.id);
    assert.equal(comment.mentions?.length, 1);
    assert.deepEqual(comment.replies, []);

    // Staff sees the live factory comment on reload of the submitted snapshot
    const staffAfterComment = await store.getProjectById(staff, created.id);
    assert.equal(staffAfterComment.factoryComments?.length, 1);
    assert.equal(staffAfterComment.factoryComments?.[0].id, comment.id);

    // Staff replies with an @mention; status moves from open -> answered automatically
    const afterStaffReply = await store.addFactoryCommentReply(staff, created.id, comment.id, {
      text: '@amina.qa confirmed +/- 1.0 cm tolerance is approved.',
      mentions: [{ userId: 'usr_fac_1', displayName: 'Amina QA', handle: 'amina.qa' }],
    });
    assert.equal(afterStaffReply.status, 'answered');
    assert.equal(afterStaffReply.replies?.length, 1);
    assert.equal(afterStaffReply.replies?.[0].authorRole, 'staff');
    assert.equal(afterStaffReply.replies?.[0].mentions.length, 1);

    // Factory adds a follow-up reply in the same thread
    const afterFactoryReply = await store.addFactoryCommentReply(factory1, created.id, comment.id, {
      text: 'Thank you, proceeding with sample cut.',
    });
    assert.equal(afterFactoryReply.replies?.length, 2);
    assert.equal(afterFactoryReply.replies?.[1].authorRole, 'factory');

    // Factory cannot mark a thread as 'answered' (role rule)
    await assert.rejects(
      store.updateFactoryCommentStatus(factory1, created.id, comment.id, 'answered'),
      AuthorizationError,
    );

    // Factory can mark its own thread resolved
    const resolvedByFactory = await store.updateFactoryCommentStatus(factory1, created.id, comment.id, 'resolved');
    assert.equal(resolvedByFactory.status, 'resolved');

    // Staff can reopen or resolve
    const reopenedByStaff = await store.updateFactoryCommentStatus(staff, created.id, comment.id, 'open');
    assert.equal(reopenedByStaff.status, 'open');
    const resolvedByStaff = await store.updateFactoryCommentStatus(staff, created.id, comment.id, 'resolved');
    assert.equal(resolvedByStaff.status, 'resolved');

    // Second factory workspace (even if also shared) cannot reply to or update factory1's comment
    await store.setFactorySharing(staff, created.id, ['org_factory_1', 'org_factory_2']);
    await assert.rejects(
      store.addFactoryCommentReply(factory2, created.id, comment.id, { text: 'Sneaky reply' }),
      AuthorizationError,
    );
    await assert.rejects(
      store.updateFactoryCommentStatus(factory2, created.id, comment.id, 'open'),
      AuthorizationError,
    );

    // Mentionable members isolation: factory1 sees RUN staff and own org, never factory2
    const factory1Mentionables = await store.listMentionableMembersForProject(factory1, created.id);
    assert.ok(factory1Mentionables.some((m) => m.userId === 'usr_staff_real'));
    assert.ok(factory1Mentionables.some((m) => m.userId === 'usr_fac_1'));
    assert.ok(!factory1Mentionables.some((m) => m.userId === 'usr_fac_2'));

    // Legacy compatibility: flat response parses cleanly without replies, and guardFactoryCommentsOnSave preserves replies
    const legacyParsed = FactoryCommentSchema.parse({
      id: 'fcm_legacy_1',
      source: 'reading_copy_file',
      author: 'Old QA',
      factory: 'Legacy Unit',
      about: 'General',
      text: 'Old question',
      revisionLabel: 'Rev 1.0',
      receivedAt: now,
      receivedByUserId: customer.userId,
      status: 'answered',
      response: 'Legacy flat reply text',
      respondedByName: 'Elena Vance',
      respondedAt: now,
    });
    assert.equal(legacyParsed.response, 'Legacy flat reply text');
    assert.equal(legacyParsed.replies, undefined);

    const preserved = guardFactoryCommentsOnSave(
      [resolvedByStaff],
      [{ ...resolvedByStaff, replies: [] }],
      { userId: customer.userId, displayName: customer.displayName },
      now,
    );
    assert.equal(preserved?.[0].replies?.length, 2, 'project save must preserve server-stamped replies');
  } finally {
    store.driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('HTTP endpoints enforce auth for factory-workspaces and live threaded factory comments', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-factory-http-'));
  const dbPath = path.join(tmpDir, 'studio.sqlite');
  const store = new SqliteTechPackStore(dbPath);
  store.seedDevelopmentStarterIfEmpty();
  const now = new Date().toISOString();
  store.driver.exec(`
    INSERT INTO organizations (id, name, slug, organization_type, status, created_at, updated_at)
    VALUES
      ('org_factory_active', 'Active Stitch Factory', 'active-stitch', 'factory', 'active', '${now}', '${now}'),
      ('org_factory_inactive', 'Inactive Factory', 'inactive-fac', 'factory', 'suspended', '${now}', '${now}');
  `);
  store.driver.close?.();

  const { createTechPackExpressApp } = await import('../../server');
  const srvStore = new SqliteTechPackStore(dbPath);
  const app = createTechPackExpressApp({
    projectStore: srvStore,
    autoBackup: null,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      ALLOW_DEV_AUTH_FIXTURES: 'true',
    },
  });
  const server = app.listen(0);
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Staff can list active factory workspaces (and only active ones are returned)
    const staffRes = await fetch(`${baseUrl}/api/v1/auth/factory-workspaces`, {
      headers: { 'x-dev-actor-fixture': 'run_staff' },
    });
    assert.equal(staffRes.status, 200);
    const staffData = (await staffRes.json()) as { workspaces: Array<{ id: string; name: string }> };
    assert.deepEqual(staffData.workspaces, [{ id: 'org_factory_active', name: 'Active Stitch Factory' }]);

    // Admin can also list active factory workspaces
    const adminRes = await fetch(`${baseUrl}/api/v1/auth/factory-workspaces`, {
      headers: { 'x-dev-actor-fixture': 'run_admin' },
    });
    assert.equal(adminRes.status, 200);

    // Customer receives 200 with only linked factories (empty when none are linked to customer_alpha)
    const customerRes = await fetch(`${baseUrl}/api/v1/auth/factory-workspaces`, {
      headers: { 'x-dev-actor-fixture': 'customer_alpha' },
    });
    assert.equal(customerRes.status, 200);
    const customerData = (await customerRes.json()) as { workspaces: Array<{ id: string; name: string }> };
    assert.deepEqual(customerData.workspaces, []);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    srvStore.driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('brand-scoped factory sharing, partner invites, guest links, RBAC guardrails, and audit events', async () => {
  const { createTechPackExpressApp } = await import('../../server');
  const { EphemeralFilesystemR2Driver } = await import('../server/cloudStorageAbstraction');
  const { AccountSessionService, SESSION_COOKIE_NAME } = await import('../server/securityService');
  const { SubmissionWorkflowService } = await import('../server/submissionWorkflowService');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-brand-factory-sharing-'));
  const dbPath = path.join(tmpDir, 'studio.sqlite');
  const store = new SqliteTechPackStore(dbPath);
  store.seedDevelopmentStarterIfEmpty();
  const r2Driver = new EphemeralFilesystemR2Driver(path.join(tmpDir, 'r2'));
  const accountSvc = new AccountSessionService(store.driver, {
    env: {
      NODE_ENV: 'test',
      ALLOW_DEV_AUTH_FIXTURES: 'false',
      ADMIN_BOOTSTRAP_TOKEN: 'brand-factory-bootstrap-2026',
    },
  });
  const workflowSvc = new SubmissionWorkflowService(store, r2Driver, accountSvc);
  const app = createTechPackExpressApp({
    projectStore: store,
    r2Driver,
    accountService: accountSvc,
    workflowService: workflowSvc,
    autoBackup: null,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      ALLOW_DEV_AUTH_FIXTURES: 'false',
      ADMIN_BOOTSTRAP_TOKEN: 'brand-factory-bootstrap-2026',
    },
  });
  const server = app.listen(0);
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  const authHeaders = (sessionToken: string, csrfToken: string) => ({
    cookie: `${SESSION_COOKIE_NAME}=${sessionToken}`,
    'x-csrf-token': csrfToken,
    'content-type': 'application/json',
  });

  try {
    // 1. Bootstrap admin + Brand A (owner, editor, viewer) + Brand B (owner) + an unrelated factory
    const adminBoot = await accountSvc.bootstrapFirstAdmin(
      {
        bootstrapSecret: 'brand-factory-bootstrap-2026',
        email: 'admin@brand-share.test',
        displayName: 'Platform Admin',
        password: 'AdminStrongPassword!2026',
      },
      { ADMIN_BOOTSTRAP_TOKEN: 'brand-factory-bootstrap-2026' },
    );
    const adminActor: ActorIdentity = {
      userId: adminBoot.user.id,
      displayName: adminBoot.user.displayName,
      email: adminBoot.user.email,
      role: 'admin',
      organizationId: adminBoot.user.organizationId,
      organizationName: adminBoot.user.organizationName,
      isDevelopmentFixture: false,
      accountStatus: 'active',
    };

    const brandAInv = await accountSvc.createInvitation(adminActor, {
      email: 'owner-a@brand.test',
      role: 'customer',
      organizationName: 'Brand Alpha Studio',
    });
    const brandAOwner = await accountSvc.acceptInvitation({
      rawToken: brandAInv.rawToken,
      displayName: 'Alpha Owner',
      password: 'BrandOwnerPassword!2026',
    });
    const brandAOwnerHeaders = authHeaders(brandAOwner.rawSessionToken, brandAOwner.csrfToken);

    // Brand A invites an editor and a viewer
    const editorInvRes = await fetch(`${baseUrl}/api/v1/team/invitations`, {
      method: 'POST',
      headers: brandAOwnerHeaders,
      body: JSON.stringify({ email: 'editor-a@brand.test', brandRole: 'editor' }),
    });
    assert.equal(editorInvRes.status, 201);
    const editorInv = (await editorInvRes.json()) as { previewInvitationToken: string };
    const brandAEditor = await accountSvc.acceptInvitation({
      rawToken: editorInv.previewInvitationToken,
      displayName: 'Alpha Editor',
      password: 'BrandEditorPassword!2026',
    });
    const brandAEditorHeaders = authHeaders(brandAEditor.rawSessionToken, brandAEditor.csrfToken);

    const viewerInvRes = await fetch(`${baseUrl}/api/v1/team/invitations`, {
      method: 'POST',
      headers: brandAOwnerHeaders,
      body: JSON.stringify({ email: 'viewer-a@brand.test', brandRole: 'viewer' }),
    });
    assert.equal(viewerInvRes.status, 201);
    const viewerInv = (await viewerInvRes.json()) as { previewInvitationToken: string };
    const brandAViewer = await accountSvc.acceptInvitation({
      rawToken: viewerInv.previewInvitationToken,
      displayName: 'Alpha Viewer',
      password: 'BrandViewerPassword!2026',
    });
    const brandAViewerHeaders = authHeaders(brandAViewer.rawSessionToken, brandAViewer.csrfToken);

    // Brand B owner + unrelated factory workspace provisioned by admin
    const brandBInv = await accountSvc.createInvitation(adminActor, {
      email: 'owner-b@brand.test',
      role: 'customer',
      organizationName: 'Brand Beta Studio',
    });
    const brandBOwner = await accountSvc.acceptInvitation({
      rawToken: brandBInv.rawToken,
      displayName: 'Beta Owner',
      password: 'BrandBetaPassword!2026',
    });
    const brandBOwnerHeaders = authHeaders(brandBOwner.rawSessionToken, brandBOwner.csrfToken);

    const unrelatedFacInv = await accountSvc.createInvitation(adminActor, {
      email: 'qa@unrelated-factory.test',
      role: 'factory',
      organizationName: 'Unrelated Staff Factory',
    });
    const unrelatedFac = await accountSvc.acceptInvitation({
      rawToken: unrelatedFacInv.rawToken,
      displayName: 'Unrelated QA',
      password: 'FactoryStrongPassword!2026',
    });
    const unrelatedFactoryOrgId = unrelatedFac.user.organizationId;

    // Create and submit a project owned by Brand A, then edit working draft with a private canary
    const brandAOwnerActor: ActorIdentity = {
      userId: brandAOwner.user.id,
      displayName: brandAOwner.user.displayName,
      email: brandAOwner.user.email,
      role: 'customer',
      brandRole: 'owner',
      isOrgOwner: true,
      organizationId: brandAOwner.user.organizationId,
      organizationName: brandAOwner.user.organizationName,
      isDevelopmentFixture: false,
      accountStatus: 'active',
    };
    const project = await store.createProject(brandAOwnerActor, {
      styleCode: 'TRAIL-01',
      styleName: 'Trail Hoodie',
      categoryId: 'jackets_outerwear',
    });
    await workflowSvc.createSubmission(brandAOwnerActor, project.id, {
      customerNotes: 'Submitted snapshot for factory handoff',
      confirmedByUser: true,
      includeSubmissionPdf: false,
    });
    const PRIVATE_DRAFT_CANARY = 'SECRET_UNSUBMITTED_DRAFT_NOTE_42';
    await store.updateProject(brandAOwnerActor, {
      project: {
        ...project,
        revisionNotes: PRIVATE_DRAFT_CANARY,
      },
    });

    // 2. Unlinked factory is NOT visible to Brand A and returns 403 on PUT factory-sharing
    const initialWorkspacesRes = await fetch(`${baseUrl}/api/v1/auth/factory-workspaces`, {
      headers: brandAOwnerHeaders,
    });
    assert.equal(initialWorkspacesRes.status, 200);
    assert.deepEqual(((await initialWorkspacesRes.json()) as { workspaces: unknown[] }).workspaces, []);

    const shareUnlinkedRes = await fetch(`${baseUrl}/api/v1/projects/${project.id}/factory-sharing`, {
      method: 'PUT',
      headers: brandAOwnerHeaders,
      body: JSON.stringify({ organizationIds: [unrelatedFactoryOrgId] }),
    });
    assert.equal(shareUnlinkedRes.status, 403);

    // 3. Role escalation & non-owner guards on POST /api/v1/team/factory-invitations
    for (const badRole of ['staff', 'admin', 'customer']) {
      const escRes = await fetch(`${baseUrl}/api/v1/team/factory-invitations`, {
        method: 'POST',
        headers: brandAOwnerHeaders,
        body: JSON.stringify({
          email: `esc-${badRole}@factory.test`,
          factoryName: 'Escalation Factory',
          role: badRole,
        }),
      });
      assert.equal(escRes.status, 403, `must reject role=${badRole}`);
    }

    const editorTryInvite = await fetch(`${baseUrl}/api/v1/team/factory-invitations`, {
      method: 'POST',
      headers: brandAEditorHeaders,
      body: JSON.stringify({ email: 'new@factory.test', factoryName: 'Editor Factory' }),
    });
    assert.equal(editorTryInvite.status, 403, 'only brand owners can invite factory partners');

    const viewerTryInvite = await fetch(`${baseUrl}/api/v1/team/factory-invitations`, {
      method: 'POST',
      headers: brandAViewerHeaders,
      body: JSON.stringify({ email: 'new@factory.test', factoryName: 'Viewer Factory' }),
    });
    assert.equal(viewerTryInvite.status, 403);

    const inviteUnlinkedOrg = await fetch(`${baseUrl}/api/v1/team/factory-invitations`, {
      method: 'POST',
      headers: brandAOwnerHeaders,
      body: JSON.stringify({
        email: 'hijack@unrelated-factory.test',
        factoryOrganizationId: unrelatedFactoryOrgId,
      }),
    });
    assert.equal(inviteUnlinkedOrg.status, 403, 'cannot invite into unlinked factory org');

    // 4. Brand A owner invites a new factory partner with pre-sharing
    const facInviteRes = await fetch(`${baseUrl}/api/v1/team/factory-invitations`, {
      method: 'POST',
      headers: brandAOwnerHeaders,
      body: JSON.stringify({
        email: 'ops@northstar-knitwear.test',
        factoryName: 'Northstar Knitwear Ltd',
        projectId: project.id,
      }),
    });
    assert.equal(facInviteRes.status, 201);
    const facInviteBody = (await facInviteRes.json()) as {
      invitation: { role: string; organizationId: string };
      factoryWorkspace: { id: string; name: string; linkStatus: string };
      sharedWithFactoryOrganizationIds: string[];
      previewInvitationToken: string;
    };
    assert.equal(facInviteBody.invitation.role, 'factory');
    assert.equal(facInviteBody.factoryWorkspace.name, 'Northstar Knitwear Ltd');
    assert.equal(facInviteBody.factoryWorkspace.linkStatus, 'invited');
    assert.deepEqual(facInviteBody.sharedWithFactoryOrganizationIds, [facInviteBody.factoryWorkspace.id]);

    // Brand B still sees zero factory workspaces (strict tenant isolation)
    const brandBWorkspacesRes = await fetch(`${baseUrl}/api/v1/auth/factory-workspaces`, {
      headers: brandBOwnerHeaders,
    });
    assert.equal(brandBWorkspacesRes.status, 200);
    assert.deepEqual(((await brandBWorkspacesRes.json()) as { workspaces: unknown[] }).workspaces, []);

    // Brand B cannot change sharing on Brand A's project
    const brandBShareA = await fetch(`${baseUrl}/api/v1/projects/${project.id}/factory-sharing`, {
      method: 'PUT',
      headers: brandBOwnerHeaders,
      body: JSON.stringify({ organizationIds: [] }),
    });
    assert.equal(brandBShareA.status, 403);

    // 5. Recipient activates factory account -> link becomes active -> factory reads snapshot and posts comment
    const acceptedFactory = await accountSvc.acceptInvitation({
      rawToken: facInviteBody.previewInvitationToken,
      displayName: 'Northstar QA',
      password: 'NorthstarPassword!2026',
    });
    const factoryHeaders = authHeaders(acceptedFactory.rawSessionToken, acceptedFactory.csrfToken);

    const linkedAfterAcceptRes = await fetch(`${baseUrl}/api/v1/auth/factory-workspaces`, {
      headers: brandAViewerHeaders, // Viewer can inspect linked workspaces read-only
    });
    assert.equal(linkedAfterAcceptRes.status, 200);
    const linkedAfterAccept = (await linkedAfterAcceptRes.json()) as {
      workspaces: Array<{ id: string; name: string; linkStatus: string }>;
    };
    assert.deepEqual(linkedAfterAccept.workspaces, [
      { id: facInviteBody.factoryWorkspace.id, name: 'Northstar Knitwear Ltd', linkStatus: 'active' },
    ]);

    // Factory cannot browse factory workspaces
    const factoryBrowseRes = await fetch(`${baseUrl}/api/v1/auth/factory-workspaces`, {
      headers: factoryHeaders,
    });
    assert.equal(factoryBrowseRes.status, 403);

    // Factory reads submitted snapshot (no private draft canary!) and posts a comment
    const factoryProjectRes = await fetch(`${baseUrl}/api/v1/projects/${project.id}`, {
      headers: factoryHeaders,
    });
    assert.equal(factoryProjectRes.status, 200);
    const factoryProjectBody = (await factoryProjectRes.json()) as {
      project: { revisionNotes: string; sharedWithFactoryOrganizationIds?: string[] };
    };
    assert.ok(!factoryProjectBody.project.revisionNotes.includes(PRIVATE_DRAFT_CANARY));
    assert.equal(factoryProjectBody.project.sharedWithFactoryOrganizationIds, undefined);

    const factoryCommentRes = await fetch(`${baseUrl}/api/v1/projects/${project.id}/factory-comments`, {
      method: 'POST',
      headers: factoryHeaders,
      body: JSON.stringify({ about: 'General', text: 'Can we confirm drawcord aglet finish?' }),
    });
    assert.equal(factoryCommentRes.status, 201);

    // Brand editor can update factory sharing; brand viewer gets 403
    const viewerShareRes = await fetch(`${baseUrl}/api/v1/projects/${project.id}/factory-sharing`, {
      method: 'PUT',
      headers: brandAViewerHeaders,
      body: JSON.stringify({ organizationIds: [] }),
    });
    assert.equal(viewerShareRes.status, 403);

    const editorShareRes = await fetch(`${baseUrl}/api/v1/projects/${project.id}/factory-sharing`, {
      method: 'PUT',
      headers: brandAEditorHeaders,
      body: JSON.stringify({ organizationIds: [facInviteBody.factoryWorkspace.id] }),
    });
    assert.equal(editorShareRes.status, 200);

    // 6. Expiring passcode-protected guest share links (create, inspect, comment, revoke)
    const viewerCreateGuestRes = await fetch(`${baseUrl}/api/v1/projects/${project.id}/guest-links`, {
      method: 'POST',
      headers: brandAViewerHeaders,
      body: JSON.stringify({ label: 'Viewer Attempt', expiresInDays: 14 }),
    });
    assert.equal(viewerCreateGuestRes.status, 403);

    const createGuestRes = await fetch(`${baseUrl}/api/v1/projects/${project.id}/guest-links`, {
      method: 'POST',
      headers: brandAEditorHeaders,
      body: JSON.stringify({
        label: 'Sample Quote — Apex Textiles',
        expiresInDays: 14,
        passcode: 'APEX2026',
        allowComments: true,
      }),
    });
    assert.equal(createGuestRes.status, 201);
    const createdGuest = (await createGuestRes.json()) as {
      link: { id: string; label: string; hasPasscode: boolean; isActive: boolean };
      rawToken: string;
      shareUrl: string;
    };
    assert.equal(createdGuest.link.label, 'Sample Quote — Apex Textiles');
    assert.equal(createdGuest.link.hasPasscode, true);
    assert.equal(createdGuest.link.isActive, true);

    // Viewer can list guest links read-only
    const viewerListGuestsRes = await fetch(`${baseUrl}/api/v1/projects/${project.id}/guest-links`, {
      headers: brandAViewerHeaders,
    });
    assert.equal(viewerListGuestsRes.status, 200);
    assert.equal(((await viewerListGuestsRes.json()) as { links: unknown[] }).links.length, 1);

    // Without passcode: requiresPasscode=true and project=null (no leak)
    const noPassRes = await fetch(`${baseUrl}/api/v1/guest-links/${encodeURIComponent(createdGuest.rawToken)}`);
    assert.equal(noPassRes.status, 200);
    const noPassBody = (await noPassRes.json()) as { requiresPasscode: boolean; project: unknown };
    assert.equal(noPassBody.requiresPasscode, true);
    assert.equal(noPassBody.project, null);

    // Wrong passcode: 403 INVALID_PASSCODE
    const wrongPassRes = await fetch(`${baseUrl}/api/v1/guest-links/${encodeURIComponent(createdGuest.rawToken)}`, {
      headers: { 'x-guest-passcode': 'WRONGPASS' },
    });
    assert.equal(wrongPassRes.status, 403);
    assert.equal(((await wrongPassRes.json()) as { code: string }).code, 'INVALID_PASSCODE');

    // Correct passcode: returns locked submitted snapshot without private draft or Northstar factory comment
    const unlockedRes = await fetch(`${baseUrl}/api/v1/guest-links/${encodeURIComponent(createdGuest.rawToken)}`, {
      headers: { 'x-guest-passcode': 'APEX2026' },
    });
    assert.equal(unlockedRes.status, 200);
    const unlockedBody = (await unlockedRes.json()) as {
      requiresPasscode: boolean;
      hasSubmittedSnapshot: boolean;
      project: { revisionNotes: string; sharedWithFactoryOrganizationIds?: string[] };
      comments: Array<{ text: string }>;
    };
    assert.equal(unlockedBody.requiresPasscode, false);
    assert.equal(unlockedBody.hasSubmittedSnapshot, true);
    assert.ok(!unlockedBody.project.revisionNotes.includes(PRIVATE_DRAFT_CANARY));
    assert.equal(unlockedBody.project.sharedWithFactoryOrganizationIds, undefined);
    assert.deepEqual(unlockedBody.comments, [], 'guest does not see factory account comments');

    // Guest posts an attributed comment
    const guestCommentRes = await fetch(
      `${baseUrl}/api/v1/guest-links/${encodeURIComponent(createdGuest.rawToken)}/comments`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-guest-passcode': 'APEX2026' },
        body: JSON.stringify({
          authorName: 'Tariq (Apex)',
          companyName: 'Apex Textiles',
          about: 'General',
          text: 'MOQ is 300 pcs per colorway for 420gsm fleece.',
        }),
      },
    );
    assert.equal(guestCommentRes.status, 201);
    const guestCommentBody = (await guestCommentRes.json()) as { comment: { source: string; author: string } };
    assert.equal(guestCommentBody.comment.source, 'guest_link');
    assert.equal(guestCommentBody.comment.author, 'Tariq (Apex)');

    // Northstar factory does NOT see the guest comment
    const factoryAfterGuestRes = await fetch(`${baseUrl}/api/v1/projects/${project.id}`, {
      headers: factoryHeaders,
    });
    const factoryAfterGuest = (await factoryAfterGuestRes.json()) as {
      project: { factoryComments?: Array<{ source: string }> };
    };
    assert.ok(
      (factoryAfterGuest.project.factoryComments ?? []).every((c) => c.source === 'factory_account'),
      'factory accounts must never see guest link comments',
    );

    // Viewer cannot revoke; editor revokes and access is blocked immediately
    const viewerRevokeRes = await fetch(
      `${baseUrl}/api/v1/projects/${project.id}/guest-links/${encodeURIComponent(createdGuest.link.id)}`,
      { method: 'DELETE', headers: brandAViewerHeaders },
    );
    assert.equal(viewerRevokeRes.status, 403);

    const revokeRes = await fetch(
      `${baseUrl}/api/v1/projects/${project.id}/guest-links/${encodeURIComponent(createdGuest.link.id)}`,
      { method: 'DELETE', headers: brandAEditorHeaders },
    );
    assert.equal(revokeRes.status, 200);

    const afterRevokeRead = await fetch(`${baseUrl}/api/v1/guest-links/${encodeURIComponent(createdGuest.rawToken)}`, {
      headers: { 'x-guest-passcode': 'APEX2026' },
    });
    assert.equal(afterRevokeRead.status, 403);
    assert.equal(((await afterRevokeRead.json()) as { code: string }).code, 'GUEST_LINK_REVOKED');

    const afterRevokeComment = await fetch(
      `${baseUrl}/api/v1/guest-links/${encodeURIComponent(createdGuest.rawToken)}/comments`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-guest-passcode': 'APEX2026' },
        body: JSON.stringify({ authorName: 'Tariq', text: 'Should be blocked' }),
      },
    );
    assert.equal(afterRevokeComment.status, 403);

    // 7. Verify audit events were recorded for all 4 operations
    const auditRows = await store.driver
      .prepare('SELECT action FROM audit_events WHERE organization_id = ?')
      .bind(brandAOwner.user.organizationId)
      .all<{ action: string }>();
    const actions = new Set(auditRows.map((r) => r.action));
    assert.ok(actions.has('factory.sharing_updated'), 'audit event for factory sharing update');
    assert.ok(actions.has('factory.invitation_created'), 'audit event for factory invitation');
    assert.ok(actions.has('guest_link.created'), 'audit event for guest link creation');
    assert.ok(actions.has('guest_link.revoked'), 'audit event for guest link revocation');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    store.driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('factory translation translates headings and comments without mutating source text or tokens', () => {
  assert.equal(translatePlaceHeading('measurements', 'Measurements', 'en'), 'Measurements');
  assert.equal(translatePlaceHeading('measurements', 'Measurements', 'zh'), '尺寸规格表');
  assert.equal(translateFactoryStatus('open', 'vi'), 'Đang chờ trả lời');

  const source = 'Please confirm POM-O01 chest width tolerance @sora.takahashi';
  const zh = translateFactoryText(source, 'zh');
  assert.ok(zh.includes('POM-O01'), 'preserves POM code');
  assert.ok(zh.includes('@sora.takahashi'), 'preserves @mention');
  assert.ok(zh.includes('胸宽'), 'translates garment term');
  assert.equal(translateFactoryText(source, 'en'), source, 'switching back to en returns exact original');
});

test('factory comment validation, missing comment lookup, and optimistic concurrency retries', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-factory-helpers-'));
  const store = new SqliteTechPackStore(path.join(tmpDir, 'studio.sqlite'));
  store.seedDevelopmentStarterIfEmpty();
  const customer = DEV_FIXTURE_IDENTITIES.customer_alpha;
  const staff = DEV_FIXTURE_IDENTITIES.run_staff;
  const now = new Date().toISOString();
  store.driver.exec(`
    INSERT INTO organizations (id, name, slug, organization_type, status, created_at, updated_at)
    VALUES
      ('org_factory_1', 'Factory One', 'org-factory-1', 'factory', 'active', '${now}', '${now}'),
      ('org_factory_2', 'Factory Two', 'org-factory-2', 'factory', 'active', '${now}', '${now}');
  `);
  const factory1 = factoryActor('org_factory_1');
  const factory2 = factoryActor('org_factory_2');

  try {
    const created = await store.createProject(customer, {
      styleCode: 'RUN-CAS-1',
      styleName: 'Retry Jacket',
      categoryId: 'jackets_outerwear',
    });

    const { SubmissionWorkflowService } = await import('../server/submissionWorkflowService');
    const { EphemeralFilesystemR2Driver } = await import('../server/cloudStorageAbstraction');
    const { AccountSessionService } = await import('../server/securityService');
    const workflow = new SubmissionWorkflowService(
      store,
      new EphemeralFilesystemR2Driver(path.join(tmpDir, 'r2')),
      new AccountSessionService(store.driver),
    );
    await workflow.createSubmission(customer, created.id, {
      customerNotes: 'Submit for retry tests',
      confirmedByUser: true,
      includeSubmissionPdf: false,
    });
    await store.setFactorySharing(staff, created.id, ['org_factory_1', 'org_factory_2']);

    const comment = await store.addFactoryAccountComment(factory1, created.id, {
      about: 'General',
      text: 'Initial thread comment',
    });

    // Invalid status rejected before retry loop
    await assert.rejects(
      store.addFactoryCommentReply(staff, created.id, comment.id, {
        text: 'Invalid status reply',
        status: 'invalid_status' as never,
      }),
      { message: 'Invalid comment status.' },
    );
    await assert.rejects(store.updateFactoryCommentStatus(staff, created.id, comment.id, 'invalid_status' as never), {
      message: 'Invalid comment status.',
    });

    // Factory cannot set 'answered' via reply either
    await assert.rejects(
      store.addFactoryCommentReply(factory1, created.id, comment.id, {
        text: 'Trying to mark answered',
        status: 'answered',
      }),
      (err: unknown) =>
        err instanceof AuthorizationError && err.message === 'Factory accounts cannot mark a comment as answered.',
    );

    // Missing commentId throws NotFoundError in both reply and status update
    await assert.rejects(
      store.addFactoryCommentReply(staff, created.id, 'fcm_missing', { text: 'No such thread' }),
      (err: unknown) => err instanceof NotFoundError && err.message === 'Factory comment "fcm_missing" was not found.',
    );
    await assert.rejects(
      store.updateFactoryCommentStatus(staff, created.id, 'fcm_missing', 'resolved'),
      (err: unknown) => err instanceof NotFoundError && err.message === 'Factory comment "fcm_missing" was not found.',
    );

    // Cross-factory isolation preserves exact per-method AuthorizationError messages
    await assert.rejects(
      store.addFactoryCommentReply(factory2, created.id, comment.id, { text: 'Cross-tenant reply' }),
      (err: unknown) =>
        err instanceof AuthorizationError &&
        err.message === 'Factory accounts can only reply to comments from their own workspace.',
    );
    await assert.rejects(
      store.updateFactoryCommentStatus(factory2, created.id, comment.id, 'resolved'),
      (err: unknown) =>
        err instanceof AuthorizationError &&
        err.message === 'Factory accounts can only update comments from their own workspace.',
    );

    // Simulate CAS contention by intercepting UPDATE projects SET payload_json
    const originalPrepare = store.driver.prepare.bind(store.driver);
    let failNextUpdates = 0;
    let updateAttempts = 0;
    store.driver.prepare = ((sql: string) => {
      const stmt = originalPrepare(sql);
      if (sql === 'UPDATE projects SET payload_json = ? WHERE id = ? AND payload_json = ?') {
        const originalBind = stmt.bind.bind(stmt);
        return {
          ...stmt,
          bind: (...params: Parameters<typeof stmt.bind>) => {
            const bound = originalBind(...params);
            const originalRun = bound.run.bind(bound);
            return {
              ...bound,
              run: async () => {
                updateAttempts += 1;
                if (failNextUpdates > 0) {
                  failNextUpdates -= 1;
                  return { changes: 0 };
                }
                return originalRun();
              },
            };
          },
        };
      }
      return stmt;
    }) as typeof store.driver.prepare;

    try {
      // Single CAS conflict retries and succeeds on the second attempt
      failNextUpdates = 1;
      updateAttempts = 0;
      const retriedReply = await store.addFactoryCommentReply(staff, created.id, comment.id, {
        text: 'Reply succeeding after one retry',
      });
      assert.equal(updateAttempts, 2);
      assert.equal(retriedReply.status, 'answered');
      assert.equal(retriedReply.replies?.length, 1);

      // Two consecutive CAS conflicts throw OptimisticConcurrencyError with exact per-method messages
      failNextUpdates = 2;
      updateAttempts = 0;
      await assert.rejects(
        store.addFactoryAccountComment(factory1, created.id, { about: 'General', text: 'Conflict comment' }),
        (err: unknown) =>
          err instanceof OptimisticConcurrencyError &&
          err.message === 'The pack changed while the comment was saved. Try again.',
      );
      assert.equal(updateAttempts, 2);

      failNextUpdates = 2;
      updateAttempts = 0;
      await assert.rejects(
        store.addFactoryCommentReply(staff, created.id, comment.id, { text: 'Conflict reply' }),
        (err: unknown) =>
          err instanceof OptimisticConcurrencyError &&
          err.message === 'The pack changed while the reply was saved. Try again.',
      );
      assert.equal(updateAttempts, 2);

      failNextUpdates = 2;
      updateAttempts = 0;
      await assert.rejects(
        store.updateFactoryCommentStatus(staff, created.id, comment.id, 'resolved'),
        (err: unknown) =>
          err instanceof OptimisticConcurrencyError &&
          err.message === 'The pack changed while updating comment status. Try again.',
      );
      assert.equal(updateAttempts, 2);
    } finally {
      store.driver.prepare = originalPrepare;
    }
  } finally {
    store.driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
