import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ChildSafetySchema,
  type ComplianceProfile,
  ComplianceProfileSchema,
  DrawstringSchema,
} from '../domain/complianceSchemas';
import { buildMarketLabelSheet } from '../domain/labelSheetEngine';
import { createFictionalDemoProjectFixture } from '../domain/manufacturingEngine';
import { endOfLifeSummary, productSafetyFindings, sizeLabelLines } from '../domain/productSafetyEngine';
import type { TechPackProject } from '../domain/schemas';
import { must } from './testHelpers.ts';

const NOW = '2026-11-29T10:00:00.000Z';

function hoodie(
  profile: Partial<ComplianceProfile>,
  fibres = [{ fiberName: 'Cotton', percentage: 100 }],
): TechPackProject {
  const base = createFictionalDemoProjectFixture(
    'technical_outerwear_jacket',
    'usr_staff_01',
    'org_customer_alpha',
    NOW,
  );
  const material = { ...must(base.materials)[0], compositionFibers: fibres, materialType: 'knit_fabric' as const };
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

const child = (partial: Record<string, unknown>) =>
  ChildSafetySchema.parse({ isChildrensProduct: true, isUpperOuterwear: true, ...partial });
const drawstring = (partial: Record<string, unknown>) =>
  DrawstringSchema.parse({ id: `d_${Math.random()}`, ...partial });
const rules = (project: TechPackProject) => productSafetyFindings(project).map((f) => `${f.ruleId}:${f.severity}`);

test('hood and neck drawstrings are flagged for the US band 2T to 12 and the Canadian band newborn to 12', () => {
  const hood = drawstring({ location: 'hood_neck' });
  assert.ok(
    rules(
      hoodie({
        targetMarkets: ['US'],
        childSafety: child({ youngestSize: '2T', oldestSize: '10', drawstrings: [hood] }),
      }),
    ).includes('KID-002:error'),
  );
  assert.ok(
    rules(
      hoodie({
        targetMarkets: ['CA'],
        childSafety: child({ youngestSize: 'NB', oldestSize: '18-24M', drawstrings: [hood] }),
      }),
    ).includes('KID-002:error'),
  );
  assert.ok(
    !rules(
      hoodie({
        targetMarkets: ['US'],
        childSafety: child({ youngestSize: 'NB', oldestSize: '18-24M', drawstrings: [hood] }),
      }),
    ).includes('KID-002:error'),
    'US band starts at 2T',
  );
  assert.ok(
    !rules(
      hoodie({
        targetMarkets: ['US'],
        childSafety: child({ youngestSize: '14', oldestSize: '16', drawstrings: [hood] }),
      }),
    ).includes('KID-002:error'),
    'sizes 14 to 16 are outside the hood band',
  );
  assert.ok(
    !rules(
      hoodie({
        targetMarkets: ['US'],
        childSafety: child({ isUpperOuterwear: false, youngestSize: '4', oldestSize: '8', drawstrings: [hood] }),
      }),
    ).includes('KID-002:error'),
    'the rule covers upper outerwear',
  );
});

test('waist and bottom drawstrings in 2T to 16 must stay within 76.2 mm, without end attachments, and continuous ones bar-tacked', () => {
  const bad = drawstring({
    location: 'waist',
    lengthOutsideChannelMm: 80,
    hasToggleOrKnot: true,
    isContinuous: true,
    bartacked: false,
  });
  const finding = productSafetyFindings(
    hoodie({ targetMarkets: ['US'], childSafety: child({ youngestSize: '8', oldestSize: '16', drawstrings: [bad] }) }),
  ).find((f) => f.ruleId === 'KID-003');
  assert.equal(finding?.severity, 'error');
  assert.match(finding?.title ?? '', /80 mm outside the channel.*toggle.*not bar-tacked/);
  const good = drawstring({
    location: 'bottom_hem',
    lengthOutsideChannelMm: 76.2,
    isContinuous: true,
    bartacked: true,
  });
  assert.ok(
    !rules(
      hoodie({
        targetMarkets: ['CA'],
        childSafety: child({ youngestSize: '2T', oldestSize: '6', drawstrings: [good] }),
      }),
    ).some((r) => r.startsWith('KID-003')),
    'exactly 76.2 mm is allowed',
  );
  const unknown = drawstring({ location: 'waist' });
  assert.ok(
    rules(
      hoodie({
        targetMarkets: ['US'],
        childSafety: child({ youngestSize: '4', oldestSize: '12', drawstrings: [unknown] }),
      }),
    ).includes('KID-003:warning'),
  );
});

test("US children's wear needs a tracking label, a certificate, and sleepwear flammability where it applies", () => {
  let project = hoodie({
    targetMarkets: ['US'],
    childSafety: child({ youngestSize: '4', oldestSize: '7', isSleepwear: true }),
  });
  const ids = rules(project);
  for (const expected of ['KID-005:warning', 'KID-006:warning', 'KID-007:warning'])
    assert.ok(ids.includes(expected), expected);
  let sheet = buildMarketLabelSheet(project, 'US');
  assert.ok(sheet.sections.some((section) => /Tracking label/.test(section.heading)));
  assert.ok(sheet.missing.includes('Tracking label: batch or run'));

  project = hoodie({
    targetMarkets: ['US'],
    manufacturer: {
      name: 'RUN Apparel (Pvt) Ltd',
      tradeName: '',
      postalAddress: 'Sialkot',
      countryCode: 'PK',
      email: '',
      website: '',
      phone: '',
    },
    productionOrders: [
      {
        id: 'o',
        orderReference: 'PO-1',
        batchOrLotNumber: 'B-77',
        quantity: 100,
        factoryName: 'Line 2',
        factoryCountryCode: 'PK',
        productionStartOn: '2026-12-01',
        notes: '',
      },
    ],
    childSafety: child({
      youngestSize: '4',
      oldestSize: '7',
      isSleepwear: true,
      isTightFitting: true,
      cpcReference: 'CPC-2026-14',
    }),
  });
  assert.deepEqual(
    rules(project).filter((r) => r.startsWith('KID')),
    [],
  );
  sheet = buildMarketLabelSheet(project, 'US');
  assert.deepEqual(
    must(sheet.sections.find((section) => /Tracking label/.test(section.heading))).lines.map((line) => line.text),
    ['RUN Apparel (Pvt) Ltd', 'Line 2, PK', '2026-12-01', 'B-77'],
  );
});

test("EU children's wear is pointed to EN 14682, and drawcord parts need a description", () => {
  const project = hoodie({ targetMarkets: ['EU'], childSafety: child({ youngestSize: '4', oldestSize: '7' }) });
  project.bomEntries = project.bomEntries.map((entry, index) =>
    index === 1 ? { ...entry, componentCategory: 'drawcord_cordlock' as const } : entry,
  );
  const ids = rules(project);
  assert.ok(ids.includes('KID-004:info'));
  assert.ok(ids.includes('KID-001:warning'));
});

test('Class 3 fabric blocks US sales, and EU packaging is checked for material, weight and recycled plastic', () => {
  assert.ok(rules(hoodie({ targetMarkets: ['US'], flammabilityClass: 'class_3' })).includes('FLM-001:error'));
  assert.ok(rules(hoodie({ targetMarkets: ['US'] })).includes('FLM-002:info'));
  const packaging = hoodie({
    targetMarkets: ['EU'],
    packagingComponents: [
      {
        id: 'p1',
        kind: 'polybag',
        material: 'ldpe',
        weightGrams: 9,
        postConsumerRecycledPct: 0,
        recyclable: 'yes',
        reusable: false,
        marking: '',
        supplier: '',
      },
      {
        id: 'p2',
        kind: 'hangtag',
        material: 'unknown',
        weightGrams: null,
        postConsumerRecycledPct: 0,
        recyclable: 'unknown',
        reusable: false,
        marking: '',
        supplier: '',
      },
      {
        id: 'p3',
        kind: 'polybag',
        material: 'ldpe',
        weightGrams: 9,
        postConsumerRecycledPct: 35,
        recyclable: 'yes',
        reusable: false,
        marking: '',
        supplier: '',
      },
    ],
  });
  const findings = productSafetyFindings(packaging);
  assert.deepEqual(
    findings.filter((f) => f.ruleId === 'PKG-002').map((f) => f.entityId),
    ['p1'],
    '35% meets the 2030 minimum',
  );
  assert.deepEqual(
    findings.filter((f) => f.ruleId === 'PKG-001').map((f) => f.entityId),
    ['p2'],
  );
  assert.equal(endOfLifeSummary(packaging, must(packaging.compliance)).plasticPackagingGrams, 18);
});

test('size labels print the chosen body measurements per size and flag missing values', () => {
  const project = hoodie({
    targetMarkets: ['EU'],
    euMemberStates: ['IE'],
    sizeLabel: {
      dimensions: ['chest_girth', 'height'],
      valuesBySize: { M: { chest_girth: { min: 96, max: 104 }, height: { min: 176, max: 176 } } },
    },
  });
  const lines = sizeLabelLines(project, must(project.compliance));
  assert.equal(lines.find((line) => line.sizeCode === 'M')?.text, 'M: Chest 96–104 cm · Height 176 cm');
  assert.ok(rules(project).includes('SZL-001:info'));
  const sheet = buildMarketLabelSheet(project, 'EU');
  assert.ok(sheet.sections.some((section) => /Size designation/.test(section.heading)));
});

test('the end-of-life summary reports the main fabric mix, mono-material and elastane', () => {
  const stretch = hoodie({}, [
    { fiberName: 'Cotton', percentage: 95 },
    { fiberName: 'Spandex', percentage: 5 },
  ]);
  const summary = endOfLifeSummary(stretch, must(stretch.compliance));
  assert.equal(summary.mainFabricMix, '95% Cotton, 5% Spandex');
  assert.equal(summary.monoMaterial, true);
  assert.equal(summary.containsElastane, true);
});

test("the factory PDF prints the children's product, drawstrings, size labels, packaging and end-of-life data", async () => {
  const { createDefaultPdfConfigurationForPreset } = await import('../domain/pdfPublishingSchemas');
  const { captureConsistentExportSource, renderTechPackPdfDocument, verifyGeneratedPdfBuffer } = await import(
    '../domain/pdfPublishingEngine'
  );
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const project = hoodie({
    targetMarkets: ['US', 'EU'],
    childSafety: child({
      youngestSize: '4',
      oldestSize: '8',
      drawstrings: [drawstring({ location: 'waist', lengthOutsideChannelMm: 60, isContinuous: true, bartacked: true })],
      cpcReference: 'CPC-9',
    }),
    sizeLabel: { dimensions: ['height'], valuesBySize: { M: { height: { min: 122, max: 128 } } } },
    packagingComponents: [
      {
        id: 'p1',
        kind: 'polybag',
        material: 'ldpe',
        weightGrams: 9,
        postConsumerRecycledPct: 40,
        recyclable: 'yes',
        reusable: false,
        marking: 'LDPE 4, batch B-77',
        supplier: '',
      },
    ],
    endOfLife: {
      designedForDisassembly: false,
      trimsRemovable: 'yes',
      durabilityNote: '30 washes without pilling',
      repairInformation: '',
      recyclabilityNote: '',
    },
  });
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
    "Children's product",
    'CPC-9',
    'Drawstrings (1)',
    '60 mm',
    'Height 122-128 cm',
    'Packaging parts (1)',
    'LDPE 4, batch B-77',
    '30 washes without pilling',
  ]) {
    assert.ok(text.includes(expected), `PDF should include "${expected}"`);
  }
});
