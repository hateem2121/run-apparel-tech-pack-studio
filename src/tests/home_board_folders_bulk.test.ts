import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTechPackExpressApp } from '../../server';
import { EphemeralFilesystemR2Driver } from '../server/cloudStorageAbstraction';
import { AccountSessionService } from '../server/securityService';
import { SqliteTechPackStore } from '../server/sqliteRepository';
import { SubmissionWorkflowService } from '../server/submissionWorkflowService';
import { DEV_FIXTURE_IDENTITIES } from '../services/authService';
import type { BatchUpdateProjectsResponse, ManagedFolderSummary, ProjectListEntry } from '../services/contracts';
import { boardColumnId, canEditStage } from '../ui/home/packStatus';

test('boardColumnId and canEditStage follow submission precedence and protect review columns', () => {
  assert.equal(boardColumnId({ lifecycleState: 'draft' }), 'draft');
  assert.equal(boardColumnId({ lifecycleState: 'in_progress' }), 'in_progress');
  assert.equal(
    boardColumnId({
      lifecycleState: 'in_progress',
      latestSubmission: { state: 'submitted_awaiting_review', submittedAt: '2026-12-01T00:00:00Z' },
    }),
    'submitted',
  );
  assert.equal(
    boardColumnId({
      lifecycleState: 'in_progress',
      latestSubmission: { state: 'in_technical_review', submittedAt: '2026-12-01T00:00:00Z' },
    }),
    'submitted',
  );
  assert.equal(
    boardColumnId({
      lifecycleState: 'in_progress',
      latestSubmission: { state: 'revision_requested', submittedAt: '2026-12-01T00:00:00Z' },
    }),
    'changes_requested',
  );
  assert.equal(
    boardColumnId({
      lifecycleState: 'reviewed',
      latestSubmission: { state: 'staff_accepted', submittedAt: '2026-12-01T00:00:00Z' },
    }),
    'reviewed',
  );
  assert.equal(
    boardColumnId({
      lifecycleState: 'archived',
      latestSubmission: { state: 'revision_requested', submittedAt: '2026-12-01T00:00:00Z' },
    }),
    'archived',
  );

  // Editable only for draft and in_progress when authorized
  assert.equal(canEditStage({ lifecycleState: 'draft' }, true), true);
  assert.equal(canEditStage({ lifecycleState: 'in_progress' }, true), true);
  assert.equal(canEditStage({ lifecycleState: 'draft' }, false), false);
  assert.equal(
    canEditStage(
      {
        lifecycleState: 'in_progress',
        latestSubmission: { state: 'submitted_awaiting_review', submittedAt: '' },
      },
      true,
    ),
    false,
  );
  assert.equal(
    canEditStage(
      {
        lifecycleState: 'in_progress',
        latestSubmission: { state: 'revision_requested', submittedAt: '' },
      },
      true,
    ),
    false,
  );
  assert.equal(canEditStage({ lifecycleState: 'archived' }, true), false);
});

test('season/tag filters, season/status sorts, managed folders, and transactional batch updates work end-to-end', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-home-board-'));
  const store = new SqliteTechPackStore(path.join(tmpDir, 'studio.sqlite'));
  const r2Driver = new EphemeralFilesystemR2Driver(path.join(tmpDir, 'r2'));
  const env: NodeJS.ProcessEnv = { NODE_ENV: 'development', ALLOW_DEV_AUTH_FIXTURES: 'true' };
  const workflow = new SubmissionWorkflowService(store, r2Driver, new AccountSessionService(store.driver, { env }));
  const alpha = DEV_FIXTURE_IDENTITIES.customer_alpha;
  const beta = DEV_FIXTURE_IDENTITIES.customer_beta;

  const app = createTechPackExpressApp({ projectStore: store, r2Driver, env });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  const api = async <T>(
    urlPath: string,
    options: { method?: string; fixture?: 'customer_alpha' | 'customer_beta'; body?: unknown } = {},
  ) => {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method: options.method ?? 'GET',
      headers: {
        connection: 'close',
        'x-dev-actor-fixture': options.fixture ?? 'customer_alpha',
        ...(options.body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    });
    const text = await res.text();
    return { status: res.status, json: JSON.parse(text) as T };
  };

  try {
    const p1 = await store.createProject(alpha, {
      styleCode: 'TRL-01',
      styleName: 'Trail hoodie',
      categoryId: 'hoodies_sweatshirts',
      seasonOrCollection: 'AW26',
    });
    const p2 = await store.createProject(alpha, {
      styleCode: 'ALP-02',
      styleName: 'Alpine shell',
      categoryId: 'jackets_outerwear',
      seasonOrCollection: 'SS27',
    });
    const pSubmitted = await store.createProject(alpha, {
      styleCode: 'SUB-03',
      styleName: 'Submitted parka',
      categoryId: 'jackets_outerwear',
      seasonOrCollection: 'AW26',
    });
    await workflow.createSubmission(alpha, pSubmitted.id, {
      includeSubmissionPdf: false,
      expectedRevision: pSubmitted.revisionNumber,
      confirmedByUser: true,
      idempotencyKey: 'board-test-sub-1',
    });

    const betaProject = await store.createProject(beta, {
      styleCode: 'BETA-01',
      styleName: 'Beta tee',
      categoryId: 'tshirts_polos',
      seasonOrCollection: 'AW26',
    });

    // 1. Managed folders: create, list, rename, tenant isolation
    const created = await api<{ folder: ManagedFolderSummary }>('/api/v1/folders', {
      method: 'POST',
      body: { name: 'AW26 Drop 1' },
    });
    assert.equal(created.status, 201);
    assert.equal(created.json.folder.name, 'AW26 Drop 1');

    const dup = await api<{ error: string }>('/api/v1/folders', {
      method: 'POST',
      body: { name: 'aw26 drop 1' },
    });
    assert.equal(dup.status, 400);

    const betaFolders = await api<{ folders: ManagedFolderSummary[] }>('/api/v1/folders', {
      fixture: 'customer_beta',
    });
    assert.ok(!betaFolders.json.folders.some((f) => f.name === 'AW26 Drop 1'), 'folders are tenant-isolated');

    // 2. Batch update: move p1 & p2 to folder, add tags, set stage to in_progress
    const batchMove = await api<BatchUpdateProjectsResponse>('/api/v1/projects/batch/update', {
      method: 'POST',
      body: {
        projectIds: [p1.id, p2.id],
        folder: 'AW26 Drop 1',
        lifecycleState: 'in_progress',
        addTags: ['Core fleece', 'Outerwear'],
      },
    });
    assert.equal(batchMove.status, 200);
    assert.equal(batchMove.json.updatedCount, 2);
    assert.equal(batchMove.json.failedCount, 0);

    // 3. Rename folder across styles
    const renamed = await api<{ fromName: string; toName: string; updatedCount: number }>('/api/v1/folders/rename', {
      method: 'POST',
      body: { fromName: 'AW26 Drop 1', toName: 'AW26 Capsule' },
    });
    assert.equal(renamed.status, 200);
    assert.equal(renamed.json.updatedCount, 2);

    // 4. Filter by season, tag, folder and sort by season_asc / status_asc
    const bySeasonAndTag = await api<{ projects: ProjectListEntry[] }>(
      '/api/v1/projects?view=summary&season=AW26&tag=Core%20fleece&folder=AW26%20Capsule',
    );
    assert.equal(bySeasonAndTag.status, 200);
    assert.deepEqual(
      bySeasonAndTag.json.projects.map((p) => p.id),
      [p1.id],
    );

    const sortedSeason = await api<{ projects: ProjectListEntry[] }>('/api/v1/projects?view=summary&sort=season_asc');
    assert.equal(sortedSeason.status, 200);
    assert.equal(sortedSeason.json.projects[0].style.seasonOrCollection, 'AW26');
    assert.equal(sortedSeason.json.projects[sortedSeason.json.projects.length - 1].style.seasonOrCollection, 'SS27');

    // 5. Partial failure: stage update rejects submitted style and cross-tenant style while updating draft/in_progress
    const partial = await api<BatchUpdateProjectsResponse>('/api/v1/projects/batch/update', {
      method: 'POST',
      body: {
        projectIds: [p1.id, pSubmitted.id, betaProject.id],
        lifecycleState: 'draft',
      },
    });
    assert.equal(partial.status, 200);
    assert.equal(partial.json.updatedCount, 1);
    assert.equal(partial.json.failedCount, 2);
    assert.equal(partial.json.results.find((r) => r.projectId === p1.id)?.ok, true);
    assert.equal(partial.json.results.find((r) => r.projectId === pSubmitted.id)?.ok, false);
    assert.equal(partial.json.results.find((r) => r.projectId === betaProject.id)?.ok, false);

    // 6. Bulk removeTags + update season + bulk archive & restore
    const tagSeasonPatch = await api<BatchUpdateProjectsResponse>('/api/v1/projects/batch/update', {
      method: 'POST',
      body: {
        projectIds: [p1.id],
        seasonOrCollection: 'FW26',
        removeTags: ['outerwear'],
        addTags: ['Carryover'],
      },
    });
    assert.equal(tagSeasonPatch.status, 200);
    assert.deepEqual(tagSeasonPatch.json.results[0].project?.tags, ['Core fleece', 'Carryover']);
    assert.equal(tagSeasonPatch.json.results[0].project?.seasonOrCollection, 'FW26');

    const bulkArchive = await api<BatchUpdateProjectsResponse>('/api/v1/projects/batch/update', {
      method: 'POST',
      body: { projectIds: [p1.id, p2.id], archiveAction: 'archive' },
    });
    assert.equal(bulkArchive.status, 200);
    assert.equal(bulkArchive.json.updatedCount, 2);
    assert.equal(bulkArchive.json.results[0].project?.lifecycleState, 'archived');

    const bulkRestore = await api<BatchUpdateProjectsResponse>('/api/v1/projects/batch/update', {
      method: 'POST',
      body: { projectIds: [p1.id], archiveAction: 'restore' },
    });
    assert.equal(bulkRestore.status, 200);
    assert.equal(bulkRestore.json.results[0].project?.lifecycleState, 'draft');

    // 7. Batch cap enforcement (> 25 styles rejected)
    const tooManyIds = Array.from({ length: 26 }, (_, i) => `prj_fake_${i}`);
    const overLimit = await api<{ error: string }>('/api/v1/projects/batch/update', {
      method: 'POST',
      body: { projectIds: tooManyIds, folder: 'AW26 Capsule' },
    });
    assert.equal(overLimit.status, 400);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    store.driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('API rate limiter enforces per-IP limit across /api/v1 routes', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'techpack-ratelimit-test-'));
  const dbPath = path.join(tmpDir, 'studio.sqlite');
  const r2Dir = path.join(tmpDir, 'r2');
  const store = new SqliteTechPackStore(dbPath);
  const r2 = new EphemeralFilesystemR2Driver(r2Dir);
  const env = {
    ...process.env,
    NODE_ENV: 'test',
    ALLOW_DEV_AUTH_FIXTURES: 'true',
    TECHPACK_API_RATE_LIMIT_MAX: '2',
  };
  const app = createTechPackExpressApp({ projectStore: store, r2Driver: r2, autoBackup: null, env });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const r1 = await fetch(`${baseUrl}/api/v1/folders`, { headers: { 'x-dev-actor-fixture': 'customer_alpha' } });
    assert.equal(r1.status, 200);
    const r2 = await fetch(`${baseUrl}/api/v1/folders`, { headers: { 'x-dev-actor-fixture': 'customer_alpha' } });
    assert.equal(r2.status, 200);
    const r3 = await fetch(`${baseUrl}/api/v1/folders`, { headers: { 'x-dev-actor-fixture': 'customer_alpha' } });
    assert.equal(r3.status, 429);
    assert.equal(r3.headers.get('retry-after'), '60');
    const body = (await r3.json()) as { code?: string };
    assert.equal(body.code, 'RATE_LIMITED');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    store.driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
