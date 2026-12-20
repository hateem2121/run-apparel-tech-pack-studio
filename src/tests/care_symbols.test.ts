import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTechPackExpressApp } from '../../server';
import {
  CARE_SYMBOL_DOMAINS,
  CARE_SYMBOL_SOURCE_BADGES,
  type CareSymbolDomain,
  extractSafeCareGlyphFromSvg,
  mapCareInstructionsToSymbols,
} from '../domain/careSymbols';
import { CareInstructionsSchema, ComplianceProfileSchema } from '../domain/complianceSchemas';
import { buildMarketLabelSheet } from '../domain/labelSheetEngine';
import { createFictionalDemoProjectFixture } from '../domain/manufacturingEngine';
import {
  buildTypedDocumentLayoutModel,
  captureConsistentExportSource,
  renderTechPackPdfDocument,
  verifyGeneratedPdfBuffer,
} from '../domain/pdfPublishingEngine';
import { createDefaultPdfConfigurationForPreset } from '../domain/pdfPublishingSchemas';
import { sanitizeCareSymbolSvg, sanitizeLicensedCareSymbolPackGlyphs } from '../server/careSymbolPackSanitizer';
import { SqliteTechPackStore } from '../server/sqliteRepository';
import type { ActorIdentity } from '../services/contracts';

const NOW = '2026-12-20T10:00:00.000Z';

const CLEAN_SVG_BY_DOMAIN: Record<CareSymbolDomain, string> = {
  washing:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><path d="M 5 12 L 9 28 L 31 28 L 35 12" fill="none" stroke="#000"/></svg>',
  bleaching:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><polygon points="20,8 33,30 7,30" fill="none" stroke="#000"/></svg>',
  drying:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect x="8" y="8" width="24" height="24" fill="none" stroke="#000"/><circle cx="20" cy="20" r="8" fill="none" stroke="#000"/></svg>',
  ironing:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><path d="M 8 28 L 32 28 L 28 16 L 14 16" fill="none" stroke="#000"/></svg>',
  professional_care:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><circle cx="20" cy="20" r="11" fill="none" stroke="#000"/><text x="20" y="24" font-size="10">P</text></svg>',
};

test('deterministic 5-domain mapping covers every CareInstructionsSchema enum combination', () => {
  const washes = CareInstructionsSchema.shape.wash.unwrap().options;
  const temps = CareInstructionsSchema.shape.waterTemperature.unwrap().options;
  const cycles = CareInstructionsSchema.shape.cycle.unwrap().options;
  const bleaches = CareInstructionsSchema.shape.bleach.unwrap().options;
  const dryings = CareInstructionsSchema.shape.drying.unwrap().options;
  const ironings = CareInstructionsSchema.shape.ironing.unwrap().options;
  const dryCleanings = CareInstructionsSchema.shape.dryCleaning.unwrap().options;

  // Exhaustive check across washing combinations (wash x waterTemperature x cycle)
  const washCodes = new Set<string>();
  for (const wash of washes) {
    for (const waterTemperature of temps) {
      for (const cycle of cycles) {
        const care = CareInstructionsSchema.parse({ wash, waterTemperature, cycle });
        const stripA = mapCareInstructionsToSymbols(care);
        const stripB = mapCareInstructionsToSymbols(care);
        assert.deepEqual(stripA, stripB, 'mapping must be deterministic');
        assert.equal(stripA.source, 'neutral_astm');
        assert.equal(stripA.sourceBadge, CARE_SYMBOL_SOURCE_BADGES.neutral_astm);
        assert.deepEqual(
          stripA.symbols.map((s) => s.domain),
          [...CARE_SYMBOL_DOMAINS],
        );
        for (const sym of stripA.symbols) {
          assert.ok(sym.code.length > 0);
          assert.ok(sym.shortLabel.length > 0);
          assert.ok(sym.accessibleLabel.length > 0);
          assert.ok(sym.glyph.primitives.length > 0, `expected vector primitives for ${sym.code}`);
        }
        washCodes.add(stripA.symbols[0].code);
      }
    }
  }
  // 12 machine (4 temps x 3 cycles) + 4 hand (4 temps) + 1 do_not_wash = 17 distinct wash codes
  assert.equal(washCodes.size, 17);

  // Exhaustive check across bleach, drying, ironing, dryCleaning
  const bleachCodes = new Set(
    bleaches.map((bleach) => mapCareInstructionsToSymbols(CareInstructionsSchema.parse({ bleach })).symbols[1].code),
  );
  assert.equal(bleachCodes.size, bleaches.length);

  const dryingCodes = new Set(
    dryings.map((drying) => mapCareInstructionsToSymbols(CareInstructionsSchema.parse({ drying })).symbols[2].code),
  );
  assert.equal(dryingCodes.size, dryings.length);

  const ironingCodes = new Set(
    ironings.map((ironing) => mapCareInstructionsToSymbols(CareInstructionsSchema.parse({ ironing })).symbols[3].code),
  );
  assert.equal(ironingCodes.size, ironings.length);

  const dryCleanCodes = new Set(
    dryCleanings.map(
      (dryCleaning) => mapCareInstructionsToSymbols(CareInstructionsSchema.parse({ dryCleaning })).symbols[4].code,
    ),
  );
  assert.equal(dryCleanCodes.size, dryCleanings.length);
});

test('SVG sanitizer accepts clean monochrome vector SVGs and rejects unsafe markup', () => {
  const cleanPack = sanitizeLicensedCareSymbolPackGlyphs(CLEAN_SVG_BY_DOMAIN);
  for (const domain of CARE_SYMBOL_DOMAINS) {
    assert.ok(cleanPack[domain].startsWith('<svg'));
    const extracted = extractSafeCareGlyphFromSvg(cleanPack[domain]);
    assert.ok(extracted && extracted.primitives.length > 0);
  }

  const unsafePayloads: Array<[string, string]> = [
    [
      'script tag',
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><script>alert(1)</script><circle cx="20" cy="20" r="10"/></svg>',
    ],
    [
      'inline event handler',
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><circle cx="20" cy="20" r="10" onload="alert(1)"/></svg>',
    ],
    [
      'embedded raster image',
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><image href="data:image/png;base64,iVBORw0KGgo=" width="40" height="40"/></svg>',
    ],
    [
      'external link',
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><a href="https://evil.example"><circle cx="20" cy="20" r="10"/></a></svg>',
    ],
    [
      'foreignObject',
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><foreignObject width="40" height="40"><div>hi</div></foreignObject></svg>',
    ],
    [
      'XXE DOCTYPE',
      '<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg xmlns="http://www.w3.org/2000/svg"><text>&xxe;</text></svg>',
    ],
    ['empty svg without shapes', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"></svg>'],
  ];

  for (const [label, payload] of unsafePayloads) {
    assert.throws(
      () => sanitizeCareSymbolSvg(payload, 'washing'),
      /rejection/i,
      `expected unsafe SVG (${label}) to be rejected`,
    );
  }
});

test('market label sheets include visual careSymbolStrip and switch cleanly to licensed pack', () => {
  const project = createFictionalDemoProjectFixture(
    'technical_outerwear_jacket',
    'usr_staff_01',
    'org_customer_alpha',
    NOW,
  );
  project.compliance = ComplianceProfileSchema.parse({
    targetMarkets: ['US'],
    careInstructions: CareInstructionsSchema.parse({
      wash: 'machine',
      waterTemperature: 'cold',
      cycle: 'delicate',
      bleach: 'none',
      drying: 'tumble_low',
      ironing: 'cool',
      dryCleaning: 'do_not',
      iso3758SymbolNote: 'Wash 30 gentle, no bleach, tumble low',
    }),
  });

  const neutralSheet = buildMarketLabelSheet(project, 'US');
  const careSec = neutralSheet.sections.find((s) => s.heading === 'Care');
  assert.ok(careSec?.careSymbolStrip);
  assert.equal(careSec.careSymbolStrip.source, 'neutral_astm');
  assert.equal(careSec.careSymbolStrip.symbols.length, 5);
  assert.equal(careSec.careSymbolStrip.symbols[0].code, 'wash_machine_cold_delicate');
  assert.ok(careSec.lines.some((l) => /Machine wash cold, delicate cycle/.test(l.text)));
  assert.ok(careSec.lines.some((l) => l.label === 'Symbols (ISO 3758)'));

  const licensedSheet = buildMarketLabelSheet(project, 'US', {
    organizationId: 'org_customer_alpha',
    packName: 'Acme GINETEX 2026',
    licenseHolder: 'Acme Ltd',
    licenseReference: 'GIN-2026-01',
    licenseConfirmed: true,
    activeSource: 'licensed_iso3758',
    glyphs: sanitizeLicensedCareSymbolPackGlyphs(CLEAN_SVG_BY_DOMAIN),
    uploadedByUserId: 'usr_owner_1',
    updatedAt: NOW,
  });
  const licensedCareSec = licensedSheet.sections.find((s) => s.heading === 'Care');
  assert.equal(licensedCareSec?.careSymbolStrip?.source, 'licensed_iso3758');
  assert.equal(licensedCareSec?.careSymbolStrip?.sourceBadge, CARE_SYMBOL_SOURCE_BADGES.licensed_iso3758);
});

test('workspace care symbol pack CRUD, RBAC, and factory PDF vector strip rendering', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'care-symbol-pack-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const store = new SqliteTechPackStore(dbPath);
  try {
    const ownerActor: ActorIdentity = {
      userId: 'usr_brand_owner',
      email: 'owner@brand.test',
      displayName: 'Brand Owner',
      role: 'customer',
      organizationId: 'org_brand_care',
      organizationName: 'Brand Care Co',
      brandRole: 'owner',
      isOrgOwner: true,
      accountStatus: 'active',
      isDevelopmentFixture: false,
    };
    const editorActor: ActorIdentity = {
      ...ownerActor,
      userId: 'usr_brand_editor',
      email: 'editor@brand.test',
      displayName: 'Brand Editor',
      brandRole: 'editor',
      isOrgOwner: false,
    };

    // Initially no pack configured
    assert.equal(await store.getWorkspaceCareSymbolPack(ownerActor), null);

    // Non-owner customer editor cannot upload
    await assert.rejects(
      () =>
        store.upsertWorkspaceCareSymbolPack(editorActor, {
          packName: 'Unauthorized Pack',
          licenseConfirmed: true,
          glyphs: CLEAN_SVG_BY_DOMAIN,
        }),
      /Only workspace owners or administrators/,
    );

    // Must confirm licence
    await assert.rejects(
      () =>
        store.upsertWorkspaceCareSymbolPack(ownerActor, {
          packName: 'Unconfirmed Pack',
          licenseConfirmed: false,
          glyphs: CLEAN_SVG_BY_DOMAIN,
        }),
      /GINETEX ISO 3758 licence/,
    );

    // Save valid licensed pack
    const saved = await store.upsertWorkspaceCareSymbolPack(ownerActor, {
      packName: 'Brand Official ISO 3758',
      licenseHolder: 'Brand Care Co',
      licenseReference: 'GINETEX-991',
      licenseConfirmed: true,
      activeSource: 'licensed_iso3758',
      glyphs: CLEAN_SVG_BY_DOMAIN,
    });
    assert.equal(saved.activeSource, 'licensed_iso3758');
    assert.equal(saved.packName, 'Brand Official ISO 3758');

    // Editor can read the workspace pack
    const readByEditor = await store.getWorkspaceCareSymbolPack(editorActor);
    assert.equal(readByEditor?.packName, 'Brand Official ISO 3758');

    // Toggle back to neutral without deleting
    const toggled = await store.setWorkspaceCareSymbolSource(ownerActor, 'neutral_astm');
    assert.equal(toggled?.activeSource, 'neutral_astm');

    // Toggle back to licensed
    const toggledBack = await store.setWorkspaceCareSymbolSource(ownerActor, 'licensed_iso3758');
    assert.equal(toggledBack?.activeSource, 'licensed_iso3758');

    // Factory PDF export with structured care instructions and NO labelPackagingSpecs / NO uploaded artwork
    const project = createFictionalDemoProjectFixture(
      'technical_outerwear_jacket',
      ownerActor.userId,
      ownerActor.organizationId,
      NOW,
    );
    project.labelPackagingSpecs = [];
    project.compliance = ComplianceProfileSchema.parse({
      targetMarkets: ['US'],
      careInstructions: CareInstructionsSchema.parse({
        wash: 'machine',
        waterTemperature: 'cold',
        cycle: 'delicate',
        bleach: 'none',
        drying: 'tumble_low',
        ironing: 'cool',
        dryCleaning: 'do_not',
      }),
    });

    const snapshot = captureConsistentExportSource({
      project,
      revisions: [],
      submissions: [],
      sourceType: 'live_draft',
    });
    const config = createDefaultPdfConfigurationForPreset('comprehensive_factory_tech_pack');

    // Neutral PDF layout & render
    const neutralLayout = buildTypedDocumentLayoutModel(snapshot, config, ownerActor.displayName, null);
    const neutralLabelsSec = neutralLayout.sections.find((s) => s.sectionId === 'labels_care');
    assert.ok(neutralLabelsSec, 'labels_care section should be included when careInstructions exist');
    const neutralBlock = neutralLabelsSec.blocks.find((b) => b.kind === 'care_symbol_strip');
    assert.ok(neutralBlock && neutralBlock.kind === 'care_symbol_strip');
    assert.equal(neutralBlock.strip.source, 'neutral_astm');

    const renderedNeutral = await renderTechPackPdfDocument(snapshot, config, ownerActor.displayName, {
      careSymbolPack: null,
    });
    const neutralReport = await verifyGeneratedPdfBuffer(renderedNeutral.pdfBytes);
    assert.ok(neutralReport.pageCount >= 1);
    assert.ok(renderedNeutral.pdfBytes.byteLength > 0);

    // Licensed PDF layout & render
    const renderedLicensed = await renderTechPackPdfDocument(snapshot, config, ownerActor.displayName, {
      careSymbolPack: toggledBack,
    });
    const licensedLabelsSec = renderedLicensed.layoutModel.sections.find((s) => s.sectionId === 'labels_care');
    const licensedBlock = licensedLabelsSec?.blocks.find((b) => b.kind === 'care_symbol_strip');
    assert.ok(licensedBlock && licensedBlock.kind === 'care_symbol_strip');
    assert.equal(licensedBlock.strip.source, 'licensed_iso3758');
    assert.equal(licensedBlock.strip.packName, 'Brand Official ISO 3758');
    const licensedReport = await verifyGeneratedPdfBuffer(renderedLicensed.pdfBytes);
    assert.ok(licensedReport.pageCount >= 1);
    assert.ok(renderedLicensed.pdfBytes.byteLength > 0);

    // Delete licensed pack -> falls back cleanly to null
    const deleted = await store.deleteWorkspaceCareSymbolPack(ownerActor);
    assert.equal(deleted.deleted, true);
    assert.equal(await store.getWorkspaceCareSymbolPack(ownerActor), null);
  } finally {
    store.driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('extractSafeCareGlyphFromSvg strips nested tag payloads without leaving angle brackets', () => {
  const payloads: Array<[string, string]> = [
    [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><text x="20" y="24"><<script>script>30</text></svg>',
      '30',
    ],
    [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><text x="20" y="24"><scr<script>ipt>40</text></svg>',
      '40',
    ],
    [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><text x="20" y="24"><tspan>60</tspan></text></svg>',
      '60',
    ],
  ];

  for (const [svg, expected] of payloads) {
    const glyph = extractSafeCareGlyphFromSvg(svg);
    assert.ok(glyph);
    const textPrimitive = glyph.primitives.find((p) => p.kind === 'text');
    assert.ok(textPrimitive && textPrimitive.kind === 'text');
    assert.equal(textPrimitive.text, expected);
    assert.ok(!textPrimitive.text.includes('<') && !textPrimitive.text.includes('>'));
  }
});

test('workspace care-symbol-pack routes enforce express rate limiting (HTTP 429)', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'care-symbol-rl-'));
  const store = new SqliteTechPackStore(path.join(tmpDir, 'test.sqlite'));
  const app = createTechPackExpressApp({
    projectStore: store,
    autoBackup: null,
    env: { ...process.env, NODE_ENV: 'test' },
  });
  const server = app.listen(0);
  try {
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    let rateLimitedCount = 0;
    for (let i = 0; i < 125; i++) {
      const res = await fetch(`http://127.0.0.1:${address.port}/api/v1/workspace/care-symbol-pack`);
      if (res.status === 429) {
        rateLimitedCount += 1;
        const body = (await res.json()) as { code?: string };
        assert.equal(body.code, 'RATE_LIMITED');
      }
    }
    assert.equal(rateLimitedCount, 5, 'requests beyond 120/min must be rejected with HTTP 429');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    store.driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
