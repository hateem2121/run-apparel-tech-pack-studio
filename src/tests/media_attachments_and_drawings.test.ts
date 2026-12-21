import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTechPackExpressApp } from '../../server';
import { scrubDeletedAssetReferences } from '../domain/assetReferences';
import { ProjectAssetStorageService } from '../server/assetStorageService';
import { EphemeralFilesystemR2Driver } from '../server/cloudStorageAbstraction';
import { SqliteTechPackStore } from '../server/sqliteRepository';
import { DEV_FIXTURE_IDENTITIES } from '../services/authService';
import { addPin } from '../ui/editor/drawings/drawingChanges';
import { must } from './testHelpers.ts';

const NOW = '2026-12-17T00:00:00.000Z';

function createTempHarness() {
  const dir = mkdtempSync(path.join(tmpdir(), 'run-media-t13-'));
  const store = new SqliteTechPackStore(path.join(dir, 'studio.sqlite'));
  const r2 = new EphemeralFilesystemR2Driver(path.join(dir, 'r2'));
  const assetSvc = new ProjectAssetStorageService(store.driver, r2, store);
  return {
    store,
    assetSvc,
    cleanup() {
      store.driver.close?.();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('Apparel design formats (.ai, .eps, .dst, .psd, .tiff) upload cleanly with attachment headers while scripts stay blocked', async () => {
  const { store, assetSvc, cleanup } = createTempHarness();
  try {
    const customer = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const project = await store.createProject(customer, {
      styleCode: 'RUN-MED-01',
      styleName: 'Media Upload Jacket',
      categoryId: 'jackets_outerwear',
    });

    const uploads = [
      { fileName: 'chest-logo.ai', mimeType: 'application/postscript', expectedMime: 'application/postscript' },
      { fileName: 'back-crest.eps', mimeType: 'application/eps', expectedMime: 'application/eps' },
      {
        fileName: 'embroidered-badge.dst',
        mimeType: 'application/octet-stream',
        expectedMime: 'application/octet-stream',
      },
      {
        fileName: 'print-layers.psd',
        mimeType: 'image/vnd.adobe.photoshop',
        expectedMime: 'image/vnd.adobe.photoshop',
      },
      { fileName: 'fabric-scan.tiff', mimeType: 'image/tiff', expectedMime: 'image/tiff' },
      { fileName: 'block-pattern.dxf', mimeType: 'application/octet-stream', expectedMime: 'application/dxf' },
      { fileName: 'grading-rules.rul', mimeType: 'application/octet-stream', expectedMime: 'application/octet-stream' },
    ];

    for (const item of uploads) {
      const uploaded = await assetSvc.uploadProjectAsset(customer, {
        projectId: project.id,
        fileName: item.fileName,
        mimeType: item.mimeType,
        contentBase64OrUtf8: Buffer.from(`TEST_PAYLOAD_${item.fileName}`).toString('base64'),
        encoding: 'base64',
        assetCategory: 'artwork_graphic',
      });
      assert.equal(uploaded.fileName, item.fileName);
      assert.equal(uploaded.mimeType, item.expectedMime);
      const dl = await assetSvc.downloadProjectAsset(customer, uploaded.id);
      assert.match(dl.safeHeaders['Content-Disposition'], /^attachment;/);
    }

    // Executable/script payloads must remain strictly blocked
    await assert.rejects(() =>
      assetSvc.uploadProjectAsset(customer, {
        projectId: project.id,
        fileName: 'evil.html',
        mimeType: 'text/html',
        contentBase64OrUtf8: Buffer.from('<script>alert(1)</script>').toString('base64'),
        encoding: 'base64',
      }),
    );
  } finally {
    cleanup();
  }
});

test('scrubDeletedAssetReferences removes deleted asset ID across every entity and Drawings Note creates text_note', async () => {
  const { store, cleanup } = createTempHarness();
  try {
    const customer = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const base = await store.createProject(customer, {
      styleCode: 'RUN-SCRUB-01',
      styleName: 'Scrub Refs Tee',
      categoryId: 'tshirts_polos',
    });

    const targetId = 'ast_gone_123';
    const keepId = 'ast_keep_999';

    const loaded = {
      ...base,
      materials: (base.materials ?? []).map((m, idx) =>
        idx === 0 ? { ...m, supportingAssetIds: [targetId, keepId] } : m,
      ),
      drawings: base.drawings.map((d, idx) => (idx === 0 ? { ...d, backgroundAssetId: targetId } : d)),
      decorationSpecs: [
        {
          id: 'dec_1',
          code: 'ART-01',
          name: 'Front Chest Logo',
          method: 'screen_print' as const,
          placement: 'Center chest',
          dimensionsSpec: {
            value: '10 x 5 cm',
            origin: 'user_supplied' as const,
            verificationStatus: 'unverified' as const,
            updatedBy: customer.userId,
            updatedAt: NOW,
          },
          colorwayNote: 'White plastisol',
          artworkAssetId: targetId,
          supportingAssetIds: [targetId, keepId],
          productionNotes: '',
        },
      ],
    };

    const scrubbed = scrubDeletedAssetReferences(loaded, targetId, NOW);
    assert.deepEqual(must(scrubbed.materials)[0].supportingAssetIds, [keepId]);
    assert.equal(scrubbed.drawings[0].backgroundAssetId, undefined);
    assert.equal(scrubbed.decorationSpecs[0].artworkAssetId, undefined);
    assert.deepEqual(scrubbed.decorationSpecs[0].supportingAssetIds, [keepId]);

    // Drawings Note vs Pin distinction
    const noteRes = addPin(
      scrubbed,
      scrubbed.drawings[0].id,
      { label: 'Double topstitch on hem', kind: 'text_note', anchorX: 400, anchorY: 500 },
      NOW,
    );
    assert.equal(noteRes.created.annotationKind, 'text_note');
  } finally {
    cleanup();
  }
});

test('Raw binary upload endpoints accept 6 MB files, decode non-ASCII filenames, enforce 25 MB cap (413), and keep 5 MB SVG bound', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'run-raw-upload-'));
  const store = new SqliteTechPackStore(path.join(dir, 'studio.sqlite'));
  const r2 = new EphemeralFilesystemR2Driver(path.join(dir, 'r2'));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'test',
    ALLOW_DEV_AUTH_FIXTURES: 'true',
  };
  const assetSvc = new ProjectAssetStorageService(store.driver, r2, store);
  const app = createTechPackExpressApp({
    projectStore: store,
    r2Driver: r2,
    assetService: assetSvc,
    env,
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  const origin = `http://127.0.0.1:${port}`;
  const baseHeaders = {
    Origin: origin,
    'x-dev-actor-fixture': 'customer_alpha',
  };

  try {
    const customer = DEV_FIXTURE_IDENTITIES.customer_alpha;
    const project = await store.createProject(customer, {
      styleCode: 'RUN-RAW-25M',
      styleName: 'Raw Binary Upload Parka',
      categoryId: 'jackets_outerwear',
    });

    // 1. 6 MB binary upload with non-ASCII filename succeeds over raw binary endpoint
    const sixMbPayload = Buffer.alloc(6 * 1024 * 1024, 0x42);
    const nonAsciiName = 'patron-été-café.dxf';
    const uploadRes = await fetch(`${origin}/api/v1/projects/${encodeURIComponent(project.id)}/assets`, {
      method: 'POST',
      headers: {
        ...baseHeaders,
        'Content-Type': 'application/octet-stream',
        'x-file-name': encodeURIComponent(nonAsciiName),
        'x-file-mime-type': encodeURIComponent('application/dxf'),
        'x-asset-category': encodeURIComponent('pattern_cad'),
        'x-submission-shared': 'true',
      },
      body: sixMbPayload,
    });
    assert.equal(uploadRes.status, 201);
    const uploadJson = (await uploadRes.json()) as {
      asset: { id: string; fileName: string; sizeBytes: number; mimeType: string };
    };
    assert.equal(uploadJson.asset.fileName, nonAsciiName);
    assert.equal(uploadJson.asset.sizeBytes, sixMbPayload.byteLength);
    assert.equal(uploadJson.asset.mimeType, 'application/dxf');

    const dl = await assetSvc.downloadProjectAsset(customer, uploadJson.asset.id);
    assert.equal(dl.body.byteLength, sixMbPayload.byteLength);
    assert.match(dl.safeHeaders['Content-Disposition'], /^attachment;/);

    // 2. Payload above 25 MB fails cleanly with 413 naming the 25 MB cap
    const over25MbPayload = Buffer.alloc(25 * 1024 * 1024 + 1024, 0x41);
    const tooLargeRes = await fetch(`${origin}/api/v1/projects/${encodeURIComponent(project.id)}/assets`, {
      method: 'POST',
      headers: {
        ...baseHeaders,
        'Content-Type': 'application/octet-stream',
        'x-file-name': encodeURIComponent('huge-artwork.psd'),
        'x-file-mime-type': encodeURIComponent('image/vnd.adobe.photoshop'),
      },
      body: over25MbPayload,
    });
    assert.equal(tooLargeRes.status, 413);
    const tooLargeJson = (await tooLargeRes.json()) as { error: string; code: string };
    assert.match(tooLargeJson.error, /25 MB/i);
    assert.equal(tooLargeJson.code, 'PAYLOAD_TOO_LARGE');

    // 3. Oversized SVG (> 5 MB) still fails before XML parsing
    const oversizedSvg = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg">${'a'.repeat(5 * 1024 * 1024 + 512)}</svg>`,
      'utf8',
    );
    const oversizedSvgRes = await fetch(`${origin}/api/v1/projects/${encodeURIComponent(project.id)}/assets`, {
      method: 'POST',
      headers: {
        ...baseHeaders,
        'Content-Type': 'application/octet-stream',
        'x-file-name': encodeURIComponent('huge-flat.svg'),
        'x-file-mime-type': encodeURIComponent('image/svg+xml'),
      },
      body: oversizedSvg,
    });
    assert.equal(oversizedSvgRes.status, 400);
    const oversizedSvgJson = (await oversizedSvgRes.json()) as { error: string };
    assert.match(oversizedSvgJson.error, /5 MB|exceeds limit/i);

    // 4. Raw binary upload works on inspect-onboarding, upload-and-parse, and library HTM endpoints
    const csvPayload = Buffer.from('POM Code,Description,M,Tolerance\nA,Chest Width,54,1.0\n', 'utf8');
    const inspectRes = await fetch(`${origin}/api/v1/imports/inspect-onboarding`, {
      method: 'POST',
      headers: {
        ...baseHeaders,
        'Content-Type': 'application/octet-stream',
        'x-file-name': encodeURIComponent('spec-sheet.csv'),
        'x-file-mime-type': encodeURIComponent('text/csv'),
      },
      body: csvPayload,
    });
    assert.equal(inspectRes.status, 200);
    const inspectJson = (await inspectRes.json()) as { inspection: { detectedFormat: string } };
    assert.equal(inspectJson.inspection.detectedFormat, 'csv');

    const parseRes = await fetch(
      `${origin}/api/v1/projects/${encodeURIComponent(project.id)}/imports/upload-and-parse`,
      {
        method: 'POST',
        headers: {
          ...baseHeaders,
          'Content-Type': 'application/octet-stream',
          'x-file-name': encodeURIComponent('spec-sheet.csv'),
          'x-file-mime-type': encodeURIComponent('text/csv'),
        },
        body: csvPayload,
      },
    );
    assert.equal(parseRes.status, 201);
    const parseJson = (await parseRes.json()) as { asset: { fileName: string }; parsedDoc: { detectedFormat: string } };
    assert.equal(parseJson.asset.fileName, 'spec-sheet.csv');
    assert.equal(parseJson.parsedDoc.detectedFormat, 'csv');

    const tinyPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    );
    const htmRes = await fetch(`${origin}/api/v1/library/poms/htm-assets`, {
      method: 'POST',
      headers: {
        ...baseHeaders,
        'Content-Type': 'application/octet-stream',
        'x-file-name': encodeURIComponent('chest-htm.png'),
        'x-file-mime-type': encodeURIComponent('image/png'),
      },
      body: tinyPng,
    });
    assert.equal(htmRes.status, 201);
    const htmJson = (await htmRes.json()) as { asset: { fileName: string; sizeBytes: number } };
    assert.equal(htmJson.asset.fileName, 'chest-htm.png');
    assert.equal(htmJson.asset.sizeBytes, tinyPng.byteLength);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    store.driver.close?.();
    rmSync(dir, { recursive: true, force: true });
  }
});
