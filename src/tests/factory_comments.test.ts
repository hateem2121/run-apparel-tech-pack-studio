import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { commentsFromFile, isDuplicateComment, parseFactoryCommentFile } from '../domain/factoryCommentEngine';
import { createFictionalDemoProjectFixture } from '../domain/manufacturingEngine';
import { NotFoundError, SqliteTechPackStore } from '../server/sqliteRepository';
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
    const stored = must(saved.factoryComments, 'saved factoryComments')[0];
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
    const repliedComments = must(replied.factoryComments, 'replied factoryComments');
    assert.equal(repliedComments[0].text, 'Check the zip');
    assert.equal(repliedComments[0].respondedByUserId, customer.userId);
    const emptied = await store.updateProject(customer, { project: { ...replied, factoryComments: [] } });
    assert.equal(must(emptied.factoryComments, 'emptied factoryComments').length, 1);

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
    assert.equal(must(working.factoryComments, 'working factoryComments').length, 2);
    assert.deepEqual(
      must((await store.getProjectById(factory, created.id)).factoryComments, 'factory factoryComments').map(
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
