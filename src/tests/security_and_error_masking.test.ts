import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTechPackExpressApp, handleApiError } from '../../server';
import { buildInitialCategoryStructures } from '../domain/categories';
import { createManualFactoryComment } from '../domain/factoryCommentEngine';
import { CURRENT_SCHEMA_VERSION, TechPackProjectSchema } from '../domain/schemas';
import { EphemeralFilesystemR2Driver, NodeSqliteD1Driver } from '../server/cloudStorageAbstraction';
import { SqliteTechPackStore } from '../server/sqliteRepository';

const NOW = '2026-12-17T00:00:00.000Z';

function makeMockResponse() {
  let statusCode = 200;
  let jsonBody: unknown = null;
  const headers: Record<string, string> = {};
  const res = {
    setHeader(k: string, v: string) {
      headers[k.toLowerCase()] = v;
    },
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(body: unknown) {
      jsonBody = body;
      return res;
    },
  };
  return {
    res,
    getStatus: () => statusCode,
    getBody: () => jsonBody as Record<string, unknown>,
  };
}

test('handleApiError masks unexpected SQLite / internal errors as HTTP 500 INTERNAL_ERROR without leaking internals', () => {
  const originalErr = console.error;
  console.error = () => {};
  try {
    const mock1 = makeMockResponse();
    handleApiError(
      mock1.res as never,
      new Error('SQLITE_ERROR: no such table: secret_internal_table at /Users/admin/prod.db'),
    );
    assert.equal(mock1.getStatus(), 500);
    assert.equal(mock1.getBody().code, 'INTERNAL_ERROR');
    assert.doesNotMatch(String(mock1.getBody().error), /SQLITE|secret_internal_table|\/Users\//i);

    const mock2 = makeMockResponse();
    handleApiError(mock2.res as never, new TypeError("Cannot read properties of undefined (reading 'orgId')"));
    assert.equal(mock2.getStatus(), 500);
    assert.equal(mock2.getBody().code, 'INTERNAL_ERROR');
    assert.doesNotMatch(String(mock2.getBody().error), /Cannot read properties|orgId/i);

    // Explicit client/domain validation errors still return HTTP 400
    const mock3 = makeMockResponse();
    handleApiError(mock3.res as never, new Error('Style code is required.'));
    assert.equal(mock3.getStatus(), 400);
    assert.equal(mock3.getBody().code, 'BAD_REQUEST');
    assert.equal(mock3.getBody().error, 'Style code is required.');
  } finally {
    console.error = originalErr;
  }
});

test('GET /api/v1/templates requires authentication when ALLOW_DEV_AUTH_FIXTURES=false', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-sec-t16-'));
  const driver = new NodeSqliteD1Driver(path.join(tmpDir, 'test.sqlite'));
  const store = new SqliteTechPackStore(driver);
  const r2 = new EphemeralFilesystemR2Driver(path.join(tmpDir, 'r2'));
  const app = createTechPackExpressApp({
    projectStore: store,
    r2Driver: r2,
    autoBackup: null,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      ALLOW_DEV_AUTH_FIXTURES: 'false',
    },
  });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    const listRes = await fetch(`${base}/api/v1/templates`);
    assert.equal(listRes.status, 401, 'Unauthenticated /api/v1/templates must return 401 in production');

    const detailRes = await fetch(`${base}/api/v1/templates/tpl_classic_crew_tshirt`);
    assert.equal(detailRes.status, 401, 'Unauthenticated /api/v1/templates/:id must return 401 in production');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    driver.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('createManualFactoryComment creates a persisted comment without a JSON upload and links matching POM code', () => {
  const s = buildInitialCategoryStructures('jackets_outerwear', 'usr_1', NOW, 'in');
  const project = TechPackProjectSchema.parse({
    id: 'prj_comment_16',
    schemaVersion: CURRENT_SCHEMA_VERSION,
    organizationId: 'org_1',
    ownerUserId: 'usr_1',
    lifecycleState: 'draft',
    revisionNumber: 1,
    revisionLabel: 'Rev 1.0',
    style: {
      styleCode: 'RUN-CMT-16',
      styleName: 'Test Jacket',
      categoryId: 'jackets_outerwear',
    },
    organization: { folder: 'Outerwear' },
    baseMeasurementUnit: 'in',
    sizeSystem: s.sizeSystem,
    colorways: [],
    materials: s.materials,
    pointsOfMeasure: s.pointsOfMeasure,
    bomEntries: s.bomEntries,
    constructionSpecs: s.constructionSpecs,
    decorationSpecs: [],
    labelPackagingSpecs: [],
    drawings: s.drawings,
    customSections: [],
    createdAt: NOW,
    updatedAt: NOW,
    lastSavedByUserId: 'usr_1',
  });

  const firstPom = project.pointsOfMeasure[0];
  const comment = createManualFactoryComment(
    project,
    {
      author: 'Factory Pattern Master',
      factory: 'RUN Unit 2',
      about: `${firstPom.pomCode} ${firstPom.name}`,
      text: 'Can we relax chest tolerance by +1/4 in for heavy fleece?',
    },
    'usr_1',
    NOW,
  );

  assert.equal(comment.author, 'Factory Pattern Master');
  assert.equal(comment.factory, 'RUN Unit 2');
  assert.equal(comment.status, 'open');
  assert.equal(comment.pomId, firstPom.id);
  assert.match(comment.text, /relax chest tolerance/);
});
