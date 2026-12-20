import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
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
      { fileName: 'chest-logo.ai', mimeType: 'application/postscript' },
      { fileName: 'back-crest.eps', mimeType: 'application/eps' },
      { fileName: 'embroidered-badge.dst', mimeType: 'application/octet-stream' },
      { fileName: 'print-layers.psd', mimeType: 'image/vnd.adobe.photoshop' },
      { fileName: 'fabric-scan.tiff', mimeType: 'image/tiff' },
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
