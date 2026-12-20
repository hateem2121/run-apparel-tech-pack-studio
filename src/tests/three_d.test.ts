import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { createFictionalDemoProjectFixture } from '../domain/manufacturingEngine';
import { type MaterialSpec, TechPackProjectSchema } from '../domain/schemas';
import { MAX_U3M_BYTES, parseU3mJson, readU3mFromPackage, threeDFindings } from '../domain/threeDEngine';
import { SqliteTechPackStore } from '../server/sqliteRepository';
import { DEV_FIXTURE_IDENTITIES } from '../services/authService';
import { backupRestoreService } from '../services/backupService';
import { must } from './testHelpers.ts';

/** A U3M 1.1 description shaped like Browzwear's published u3m_schema_1_1.json. */
const u3m11 = (
  physics: Record<string, unknown> | null = {
    thickness: 0.42,
    weight: 180,
    composition: {
      parts: [
        { ratio: 0.92, type: 'Polyester' },
        { ratio: 0.08, type: 'Elastane' },
      ],
    },
  },
) =>
  JSON.stringify({
    schema: '1.1',
    material: {
      id: '5b1d1a2e-9c39-4f0e-8a51-2f0c3a1b7e10',
      name: 'Stretch shell 180',
      description: '',
      created: '2026-01-01T00:00:00Z',
      modified: '2026-01-01T00:00:00Z',
      front: { basecolor: { color: [0.1, 0.1, 0.1] } },
      back: { basecolor: { color: [0.1, 0.1, 0.1] } },
      side: null,
      physics,
      metadata: [],
    },
    custom: {},
  });

function zip(entries: Array<{ name: string; data: Buffer; method: 0 | 8; claimedSize?: number }>): Uint8Array {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name);
    const body = entry.method === 8 ? deflateRawSync(entry.data) : entry.data;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(entry.method, 8);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(entry.claimedSize ?? entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(entry.method, 10);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(entry.claimedSize ?? entry.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, body);
    centrals.push(central, name);
    offset += 30 + name.length + body.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, directory, end]));
}

test('U3M 1.0 and 1.1 descriptions are read; other files are refused', () => {
  const read = parseU3mJson(u3m11());
  assert.equal(read.ok, true);
  const material = (read as Extract<typeof read, { ok: true }>).material;
  assert.equal(material.name, 'Stretch shell 180');
  assert.equal(material.schemaVersion, '1.1');
  assert.equal(material.weightGsm, 180);
  assert.equal(material.thicknessMm, 0.42);
  assert.deepEqual(material.composition, [
    { fibre: 'Polyester', percentage: 92 },
    { fibre: 'Elastane', percentage: 8 },
  ]);

  const old = parseU3mJson(
    JSON.stringify({ schema: '1.0', material: { id: 'x', name: 'Old scan', front: {}, back: {} } }),
  );
  assert.equal(old.ok, true);
  assert.equal((old as Extract<typeof old, { ok: true }>).material.weightGsm, null, '1.0 has no physics block');

  assert.equal(parseU3mJson('not json').ok, false);
  assert.equal(parseU3mJson(JSON.stringify({ schema: '2.0', material: { name: 'x' } })).ok, false);
  assert.equal(parseU3mJson(JSON.stringify({ schema: '1.1', material: { name: '  ' } })).ok, false);
  const odd = parseU3mJson(
    u3m11({ weight: -5, thickness: 'thick', composition: { parts: [{ ratio: 'half', type: 'Cotton' }, 7] } }),
  );
  assert.equal((odd as Extract<typeof odd, { ok: true }>).material.weightGsm, null, 'a negative weight is ignored');
  assert.deepEqual((odd as Extract<typeof odd, { ok: true }>).material.composition, [], 'unreadable parts are dropped');
});

test('U3M packages are opened without a new library, with a size cap while unpacking', async () => {
  const description = Buffer.from(u3m11());
  const texture = Buffer.alloc(2048, 7);
  assert.equal(
    await readU3mFromPackage(
      zip([
        { name: 'textures/base.png', data: texture, method: 0 },
        { name: 'shell.u3m', data: description, method: 8 },
      ]),
    ),
    u3m11(),
  );
  assert.equal(await readU3mFromPackage(zip([{ name: 'shell.U3M', data: description, method: 0 }])), u3m11());
  await assert.rejects(readU3mFromPackage(zip([{ name: 'notes.txt', data: Buffer.from('x'), method: 0 }])), /no \.u3m/);
  await assert.rejects(readU3mFromPackage(new Uint8Array(Buffer.from('plain text, not a zip'))), /not a readable zip/);
  const damaged = zip([{ name: 'shell.u3m', data: description, method: 8 }]);
  await assert.rejects(readU3mFromPackage(damaged.subarray(0, damaged.length - 30)), /damaged|not a readable zip/);
  await assert.rejects(
    readU3mFromPackage(zip([{ name: 'big.u3m', data: Buffer.from('{}'), method: 0, claimedSize: MAX_U3M_BYTES + 1 }])),
    /too large/,
  );
  // A package that understates its size is stopped while it is unpacked.
  await assert.rejects(
    readU3mFromPackage(
      zip([{ name: 'bomb.u3m', data: Buffer.alloc(MAX_U3M_BYTES + 1024), method: 8, claimedSize: 10 }]),
    ),
    /too large/,
  );
});

function withLinkedFabric(
  patch: Partial<NonNullable<MaterialSpec['threeDMaterial']>>,
  materialPatch: Partial<MaterialSpec> = {},
) {
  const project = createFictionalDemoProjectFixture('technical_outerwear_jacket');
  const materials = must(project.materials);
  const fabric: MaterialSpec = {
    ...materials[0],
    weightUnit: 'gsm',
    weightSpec: { ...materials[0].weightSpec, value: 180 },
    compositionFibers: [
      { fiberName: 'Polyester', percentage: 92 },
      { fiberName: 'Elastane', percentage: 8 },
    ],
    ...materialPatch,
    threeDMaterial: {
      name: 'Stretch shell 180',
      u3mId: 'u',
      schemaVersion: '1.1',
      weightGsm: 180,
      thicknessMm: 0.4,
      composition: [
        { fibre: 'Polyester', percentage: 92 },
        { fibre: 'Elastane', percentage: 8 },
      ],
      fileName: 'shell.u3ma',
      importedAt: '2026-11-29T10:00:00.000Z',
      importedByUserId: 'usr_x',
      ...patch,
    },
  };
  return { ...project, materials: [fabric, ...materials.slice(1)] };
}

test('a linked 3D fabric is checked against the spec: weight within 5 percent and the same fibres', () => {
  assert.deepEqual(threeDFindings(withLinkedFabric({})), []);
  assert.deepEqual(threeDFindings(withLinkedFabric({ weightGsm: 188 })), [], '4.4 percent heavier is within tolerance');
  assert.deepEqual(
    threeDFindings(withLinkedFabric({ weightGsm: 200 })).map((finding) => finding.ruleId),
    ['3DM-001'],
  );
  assert.deepEqual(
    threeDFindings(withLinkedFabric({ weightGsm: 200 }, { weightUnit: 'oz_yd2' })),
    [],
    'no weight comparison across units',
  );
  const fibres = threeDFindings(withLinkedFabric({ composition: [{ fibre: 'Cotton', percentage: 100 }] }));
  assert.deepEqual(
    fibres.map((finding) => finding.ruleId),
    ['3DM-002'],
  );
  assert.equal(fibres[0].section, 'materials');
  assert.deepEqual(
    threeDFindings(
      withLinkedFabric({
        composition: [
          { fibre: 'Spandex', percentage: 8 },
          { fibre: 'Polyester', percentage: 92 },
        ],
      }),
    ),
    [],
    'spandex and elastane are the same fibre',
  );
});

test('who linked a 3D fabric is stamped by the server; style 3D files are kept in the pack', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-3d-'));
  const store = new SqliteTechPackStore(path.join(tmpDir, 'studio.sqlite'));
  store.seedDevelopmentStarterIfEmpty();
  const customer = DEV_FIXTURE_IDENTITIES.customer_alpha;
  try {
    const created = await store.createProject(customer, {
      styleCode: 'RUN-3D-1',
      styleName: '3D jacket',
      categoryId: 'jackets_outerwear',
    });
    const demo = withLinkedFabric({ importedAt: '2020-01-01T00:00:00.000Z', importedByUserId: 'usr_someone_else' });
    const saved = await store.updateProject(customer, {
      project: {
        ...created,
        materials: [must(demo.materials[0])],
        threeDLinks: [
          {
            id: '3dl_1',
            software: 'clo',
            purpose: 'virtual_sample',
            fileName: 'JKT_v3.zprj',
            location: 'javascript:alert(1)',
            version: 'v3',
            notes: '',
          },
        ],
      },
    });
    const linked = must(must(saved.materials)[0].threeDMaterial);
    assert.equal(linked.importedByUserId, customer.userId);
    assert.notEqual(linked.importedAt, '2020-01-01T00:00:00.000Z');
    assert.equal(
      must(saved.threeDLinks)[0].location,
      'javascript:alert(1)',
      'kept as text; the screen never makes it a link',
    );

    const again = await store.updateProject(customer, {
      project: {
        ...saved,
        materials: [{ ...must(saved.materials)[0], threeDMaterial: { ...linked, importedByUserId: 'usr_forged' } }],
      },
    });
    assert.equal(
      must(must(again.materials)[0].threeDMaterial).importedByUserId,
      customer.userId,
      'an unchanged file keeps its stamp',
    );
    assert.equal(must(must(again.materials)[0].threeDMaterial).importedAt, linked.importedAt);

    // A backup file opened as a new pack: the 3D link is re-stamped as the importer's.
    const forgedArchive = backupRestoreService.createPortableArchive(
      customer,
      {
        ...again,
        materials: [
          {
            ...must(again.materials)[0],
            threeDMaterial: {
              ...must(must(again.materials)[0].threeDMaterial),
              importedByUserId: 'usr_forged',
              importedAt: '2020-01-01T00:00:00.000Z',
            },
          },
        ],
      },
      [],
    );
    const staff = DEV_FIXTURE_IDENTITIES.run_staff;
    const clone = await store.importPortableArchiveAsNewProject(staff, {
      rawArchiveJson: JSON.stringify(forgedArchive),
      customStyleCode: 'RUN-3D-CLONE',
    });
    const clonedLink = must(
      must(must(clone.project.materials).find((material) => material.threeDMaterial)).threeDMaterial,
    );
    assert.equal(clonedLink.importedByUserId, staff.userId);
    assert.notEqual(clonedLink.importedAt, '2020-01-01T00:00:00.000Z');

    assert.equal(
      TechPackProjectSchema.safeParse({
        ...again,
        threeDLinks: Array.from({ length: 41 }, (_, index) => ({ ...must(again.threeDLinks)[0], id: `l${index}` })),
      }).success,
      false,
      'at most 40 style files',
    );
  } finally {
    store.driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
