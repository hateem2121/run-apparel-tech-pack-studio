import assert from 'node:assert/strict';
import test from 'node:test';
import { complianceFindings } from '../domain/complianceEngine';
import { CareInstructionsSchema, type ComplianceProfile, ComplianceProfileSchema } from '../domain/complianceSchemas';
import { EU_ANNEX_I_NAMES, EU_LABEL_LANGUAGES } from '../domain/euFibreNames';
import { euFibreName, FIBRE_CATALOG, resolveFibre, SASO_ARABIC_NAMES, sasoArabicName } from '../domain/fibreNames';
import { greenClaimFindings } from '../domain/greenClaimsEngine';
import { buildMarketLabelSheet, careToFtcWords, labelComponents } from '../domain/labelSheetEngine';
import { createFictionalDemoProjectFixture } from '../domain/manufacturingEngine';
import type { TechPackProject } from '../domain/schemas';
import { must } from './testHelpers.ts';

const NOW = '2026-11-29T10:00:00.000Z';

function garment(
  fibres: Array<{ fiberName: string; percentage: number }>,
  profile: Partial<ComplianceProfile> = {},
): TechPackProject {
  const base = createFictionalDemoProjectFixture(
    'technical_outerwear_jacket',
    'usr_staff_01',
    'org_customer_alpha',
    NOW,
  );
  const material = { ...must(base.materials)[0], compositionFibers: fibres, materialType: 'woven_fabric' as const };
  return {
    ...base,
    materials: [material, ...must(base.materials).slice(1)],
    bomEntries: base.bomEntries.map((entry, index) =>
      index === 0
        ? { ...entry, componentCategory: 'shell_fabric' as const, materialId: material.id }
        : { ...entry, componentCategory: 'zipper_fastener' as const },
    ),
    compliance: ComplianceProfileSchema.parse(profile),
  };
}

const lineTexts = (sheet: ReturnType<typeof buildMarketLabelSheet>, heading: RegExp) =>
  sheet.sections.find((section) => heading.test(section.heading))?.lines.map((line) => line.text) ?? [];

test('the fibre tables hold 50 EU names in all 24 languages and 49 Saudi names, and common fibres resolve', () => {
  assert.equal(EU_LABEL_LANGUAGES.length, 24);
  for (const language of EU_LABEL_LANGUAGES) assert.equal(EU_ANNEX_I_NAMES[language].length, 50, language);
  assert.equal(SASO_ARABIC_NAMES.length, 49);
  const cases: Array<[string, string]> = [
    ['Organic Cotton', 'cotton'],
    ['Recycled Polyester', 'polyester'],
    ['Spandex', 'elastane'],
    ['LYCRA', 'elastane'],
    ['Nylon 6.6', 'polyamide'],
    ['Merino Wool', 'wool'],
    ['Cashmere wool', 'cashmere'],
    ['TENCEL Lyocell', 'lyocell'],
    ['Bamboo viscose', 'viscose'],
    ['Linen', 'linen'],
  ];
  for (const [typed, id] of cases) assert.equal(resolveFibre(typed)?.id, id, typed);
  assert.equal(resolveFibre('Seacell'), undefined);
  const cotton = must(FIBRE_CATALOG.find((fibre) => fibre.id === 'cotton'));
  assert.deepEqual(
    ['fr', 'de', 'es', 'it', 'nl', 'pl'].map((l) => euFibreName(cotton, l as never)),
    ['coton', 'Baumwolle', 'algodón', 'cotone', 'katoen', 'bawełna'],
  );
  assert.equal(euFibreName(must(FIBRE_CATALOG.find((f) => f.id === 'polyamide')), 'de'), 'Polyamid');
  assert.equal(euFibreName(must(FIBRE_CATALOG.find((f) => f.id === 'cashmere')), 'fr'), 'cachemire');
  assert.equal(sasoArabicName(cotton), 'القطن');
  assert.equal(sasoArabicName(must(FIBRE_CATALOG.find((f) => f.id === 'elastane'))), 'إلاستان');
  assert.equal(sasoArabicName(must(FIBRE_CATALOG.find((f) => f.id === 'polyamide'))), 'البولي أميد');
});

test('the EU sheet prints the languages of the countries sold in and asks for the GPSR identity', () => {
  let project = garment(
    [
      { fiberName: 'Cotton', percentage: 95 },
      { fiberName: 'Elastane', percentage: 5 },
    ],
    { targetMarkets: ['EU'], euMemberStates: ['FR', 'DE'] },
  );
  let sheet = buildMarketLabelSheet(project, 'EU');
  assert.deepEqual(lineTexts(sheet, /Fibre composition/), ['95% Baumwolle, 5% Elasthan', '95% coton, 5% élasthanne']);
  assert.ok(sheet.missing.some((item) => /Manufacturer name and postal address/.test(item)));

  project = garment(
    [
      { fiberName: 'Cotton', percentage: 95 },
      { fiberName: 'Elastane', percentage: 5 },
    ],
    {
      targetMarkets: ['EU'],
      euMemberStates: ['BE'],
      manufacturer: {
        name: 'RUN Apparel (Pvt) Ltd',
        tradeName: 'RUN APPAREL',
        postalAddress: '1 Mill Road\nSialkot',
        countryCode: 'PK',
        email: 'info@example.com',
        website: '',
        phone: '',
      },
    },
  );
  sheet = buildMarketLabelSheet(project, 'EU');
  assert.equal(lineTexts(sheet, /Fibre composition/).length, 3, 'Belgium: Dutch, French and German');
  assert.ok(
    sheet.missing.some((item) => /EU responsible person/.test(item)),
    'a maker outside the EU needs an EU responsible person',
  );
  assert.ok(!sheet.missing.some((item) => /Manufacturer/.test(item)));
  assert.match(
    lineTexts(sheet, /Product safety/).join(' | '),
    /RUN Apparel \(Pvt\) Ltd \(RUN APPAREL\), 1 Mill Road, Sialkot, Pakistan, info@example.com/,
  );

  const all = buildMarketLabelSheet(
    garment([{ fiberName: 'Polyester', percentage: 100 }], { targetMarkets: ['EU'] }),
    'EU',
  );
  assert.equal(lineTexts(all, /Fibre composition/).length, 24, 'no countries chosen lists all 24 languages');

  const unknown = buildMarketLabelSheet(
    garment([{ fiberName: 'Seacell', percentage: 100 }], { targetMarkets: ['EU'], euMemberStates: ['IE'] }),
    'EU',
  );
  assert.ok(unknown.missing.some((item) => /No legal fibre name found for "Seacell"/.test(item)));
});

test('the US sheet uses FTC names, "other fiber" under 5%, RN, origin and FTC care words', () => {
  const care = CareInstructionsSchema.parse({
    wash: 'machine',
    waterTemperature: 'cold',
    cycle: 'delicate',
    bleach: 'non_chlorine',
    drying: 'tumble_low',
    ironing: 'cool',
  });
  assert.deepEqual(careToFtcWords(care), [
    'Machine wash cold, delicate cycle',
    'Only non-chlorine bleach, when needed',
    'Tumble dry low',
    'Cool iron',
  ]);
  let sheet = buildMarketLabelSheet(
    garment(
      [
        { fiberName: 'Cotton', percentage: 97 },
        { fiberName: 'Spandex', percentage: 3 },
      ],
      { targetMarkets: ['US'] },
    ),
    'US',
  );
  assert.deepEqual(lineTexts(sheet, /Fiber content/), ['97% Cotton 3% Spandex']);
  assert.deepEqual(sheet.missing.sort(), [
    'Care instructions (16 CFR 423)',
    'Country of origin (16 CFR 303.16)',
    'RN number or company name (16 CFR 303.16)',
  ]);
  sheet = buildMarketLabelSheet(
    garment(
      [
        { fiberName: 'Cotton', percentage: 96 },
        { fiberName: 'Polyester', percentage: 4 },
      ],
      {
        targetMarkets: ['US'],
        usRnNumber: '123456',
        countryOfOriginCode: 'PK',
        careInstructions: care,
      },
    ),
    'US',
  );
  assert.deepEqual(lineTexts(sheet, /Fiber content/), ['96% Cotton 4% other fiber']);
  assert.deepEqual(lineTexts(sheet, /Identity/), ['RN 123456', 'Made in Pakistan']);
  assert.deepEqual(sheet.missing, []);
});

test('the Canada sheet is bilingual and takes a CA number or the dealer address', () => {
  const sheet = buildMarketLabelSheet(
    garment(
      [
        { fiberName: 'Cotton', percentage: 60 },
        { fiberName: 'Polyester', percentage: 40 },
      ],
      { targetMarkets: ['CA'] },
    ),
    'CA',
  );
  assert.deepEqual(lineTexts(sheet, /Fibre content/), ['60% cotton, 40% polyester', '60% coton, 40% polyester']);
  assert.deepEqual(
    must(sheet.sections.find((section) => /Fibre content/.test(section.heading))).lines.map((line) => [
      line.label,
      line.lang,
    ]),
    [
      ['English', 'en'],
      ['French', 'fr'],
    ],
  );
  assert.ok(sheet.missing.some((item) => /CA number or the dealer/.test(item)));
  const withCa = buildMarketLabelSheet(
    garment([{ fiberName: 'Wool', percentage: 100 }], { targetMarkets: ['CA'], canadaCaNumber: 'CA 12345' }),
    'CA',
  );
  assert.deepEqual(lineTexts(withCa, /Dealer/), ['CA 12345']);
  assert.deepEqual(withCa.missing, []);
});

test('the Saudi sheet prints the official Arabic names, marks drafted Arabic, and asks for supplier and registration', () => {
  const project = garment(
    [
      { fiberName: 'Cotton', percentage: 60 },
      { fiberName: 'Polyester', percentage: 40 },
    ],
    { targetMarkets: ['SA'], countryOfOriginCode: 'PK' },
  );
  const sheet = buildMarketLabelSheet(project, 'SA');
  const arabic = must(sheet.sections.find((section) => /Arabic/.test(section.heading))).lines[0];
  assert.equal(arabic.text, 'القطن 60%، البوليستر 40%');
  assert.equal(arabic.dir, 'rtl');
  assert.equal(arabic.status, 'ok');
  const origin = must(sheet.sections.find((section) => section.heading === 'Origin')).lines;
  assert.equal(origin[1].text, 'صنع في باكستان');
  assert.equal(origin[1].status, 'draft', 'drafted Arabic stays marked until someone checks it');
  assert.ok(sheet.missing.includes('Saudi supplier commercial registration number'));
  const reviewed = buildMarketLabelSheet(
    { ...project, compliance: { ...must(project.compliance), arabicReviewedBy: 'A. Translator' } },
    'SA',
  );
  assert.equal(must(reviewed.sections.find((section) => section.heading === 'Origin')).lines[1].status, 'ok');
});

test('label gaps reach the checks only for chosen markets, and the shell material drives the composition', () => {
  const project = garment([{ fiberName: 'Cotton', percentage: 100 }], { targetMarkets: ['US'] });
  assert.deepEqual(
    labelComponents(project).map((component) => component.name),
    ['Shell'],
  );
  assert.equal(labelComponents(project)[0].material.id, must(project.materials)[0].id);
  const ids = complianceFindings(project, NOW)
    .filter((f) => f.ruleId === 'LBL-001')
    .map((f) => f.title);
  assert.ok(ids.some((title) => /United States label: RN number/.test(title)));
  const none = garment([{ fiberName: 'Cotton', percentage: 100 }]);
  assert.equal(complianceFindings(none, NOW).filter((f) => f.ruleId === 'LBL-001').length, 0);
});

test('the green-claim check flags generic, broad and offsetting claims and scheme names without certificates', () => {
  const base = garment([{ fiberName: 'Polyester', percentage: 100 }]);
  const project: TechPackProject = {
    ...base,
    style: { ...base.style, productSummary: 'Forest green hoodie made from 60% recycled polyester.' },
    packagingConfig: {
      ...must(base.packagingConfig),
      hangtagAndStickerSpec:
        'Eco-friendly and sustainable. Carbon neutral shipping. OEKO-TEX certified. Responsible Wool Standard.',
    },
  };
  const findings = greenClaimFindings(project);
  const summary = findings.map((f) => `${f.ruleId}:${f.title.split(' in ')[0]}`);
  assert.ok(summary.includes('GRN-001:Generic environmental claim "eco-friendly"'));
  assert.ok(summary.includes('GRN-001:Broad claim "sustainable"'));
  assert.ok(summary.includes('GRN-002:Offsetting claim "carbon neutral"'));
  assert.ok(summary.some((item) => item.startsWith('GRN-003:OEKO-TEX')));
  assert.ok(summary.some((item) => item.startsWith('GRN-003:RWS')));
  assert.ok(
    !summary.some((item) => /"responsible"|"green"|"eco"$/.test(item)),
    `no false positives: ${summary.join('; ')}`,
  );
  assert.ok(
    findings.filter((f) => f.ruleId !== 'GRN-003').every((f) => f.severity === 'info'),
    'notes only, until the EU market is chosen',
  );

  const eu = {
    ...project,
    compliance: ComplianceProfileSchema.parse({
      targetMarkets: ['EU'],
      productCertificates: [{ id: 'e', scheme: 'eu_ecolabel', certificateNumber: 'EL-1' }],
    }),
  };
  const euFindings = greenClaimFindings(eu);
  assert.ok(!euFindings.some((f) => /"eco-friendly"/.test(f.title)), 'the EU Ecolabel backs a generic claim');
  assert.ok(
    euFindings.some((f) => /"sustainable"/.test(f.title) && f.severity === 'warning'),
    'but not "sustainable"',
  );
});

test('the factory PDF prints each market label sheet, with Arabic set in the Arabic font', async () => {
  const { createDefaultPdfConfigurationForPreset } = await import('../domain/pdfPublishingSchemas');
  const { captureConsistentExportSource, renderTechPackPdfDocument, verifyGeneratedPdfBuffer } = await import(
    '../domain/pdfPublishingEngine'
  );
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const { PDFDocument, PDFDict, PDFName } = await import('pdf-lib');
  const project = garment(
    [
      { fiberName: 'Cotton', percentage: 60 },
      { fiberName: 'Polyester', percentage: 40 },
    ],
    {
      targetMarkets: ['EU', 'SA'],
      euMemberStates: ['FR'],
      countryOfOriginCode: 'PK',
    },
  );
  const result = await renderTechPackPdfDocument(
    captureConsistentExportSource({ project, revisions: [], submissions: [] }),
    createDefaultPdfConfigurationForPreset('compact_sample_room'),
  );
  assert.equal((await verifyGeneratedPdfBuffer(result.pdfBytes)).isValidPdf, true);
  const job = getDocument({ data: Uint8Array.from(result.pdfBytes) });
  const document = await job.promise;
  const pages: string[] = [];
  for (let index = 1; index <= document.numPages; index++) {
    const { items } = await (await document.getPage(index)).getTextContent();
    pages.push(items.map((item) => ('str' in item ? item.str : '')).join(' '));
  }
  await job.destroy();
  const text = pages.join(' ').replace(/\s+/g, ' ');
  for (const expected of [
    'Label Sheets per Market',
    'European Union label',
    'Saudi Arabia label',
    '60% coton, 40% polyester',
    'MISSING',
    'still needed',
  ]) {
    assert.ok(text.includes(expected), `PDF should include "${expected}"`);
  }
  const fonts = (await PDFDocument.load(result.pdfBytes)).context
    .enumerateIndirectObjects()
    .flatMap(([, object]) =>
      object instanceof PDFDict && object.get(PDFName.of('BaseFont'))
        ? [String(object.get(PDFName.of('BaseFont')))]
        : [],
    );
  assert.ok(
    fonts.some((font) => /NotoSansArabic/.test(font)),
    `Arabic font embedded: ${fonts.join(', ')}`,
  );
});

test('the account that recorded the Arabic check, and when, are stamped by the server', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { SqliteTechPackStore } = await import('../server/sqliteRepository');
  const { DEV_FIXTURE_IDENTITIES } = await import('../services/authService');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-arabic-'));
  const store = new SqliteTechPackStore(path.join(tmpDir, 'studio.sqlite'));
  const customer = DEV_FIXTURE_IDENTITIES.customer_alpha;
  try {
    const created = await store.createProject(customer, {
      styleCode: 'RUN-AR-1',
      styleName: 'Gulf jacket',
      categoryId: 'jackets_outerwear',
    });
    const forged = ComplianceProfileSchema.parse({
      targetMarkets: ['SA'],
      arabicReviewedBy: 'Translator, Riyadh',
      arabicReviewedOn: '2026-11-28',
      arabicReviewRecordedByUserId: 'usr_forged',
      arabicReviewRecordedAt: '2020-01-01T00:00:00.000Z',
    });
    const saved = await store.updateProject(customer, { project: { ...created, compliance: forged } });
    assert.equal(must(saved.compliance).arabicReviewedBy, 'Translator, Riyadh', 'the checker is typed in');
    assert.equal(must(saved.compliance).arabicReviewRecordedByUserId, customer.userId);
    assert.notEqual(must(saved.compliance).arabicReviewRecordedAt, '2020-01-01T00:00:00.000Z');
    const again = await store.updateProject(customer, {
      project: { ...saved, compliance: { ...must(saved.compliance), arabicReviewRecordedByUserId: 'usr_other' } },
    });
    assert.equal(
      must(again.compliance).arabicReviewRecordedByUserId,
      customer.userId,
      'an unchanged check keeps its stamp',
    );
    assert.equal(must(again.compliance).arabicReviewRecordedAt, must(saved.compliance).arabicReviewRecordedAt);
  } finally {
    store.driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
