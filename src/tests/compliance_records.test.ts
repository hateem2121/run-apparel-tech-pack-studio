import assert from 'node:assert/strict';
import test from 'node:test';
import {
  certificateState,
  complianceFindings,
  isTextileMaterial,
  missingGarmentWeights,
} from '../domain/complianceEngine';
import type { CertificateRecord, MaterialCompliance } from '../domain/complianceSchemas';
import { type ComplianceProfile, ComplianceProfileSchema, MaterialComplianceSchema } from '../domain/complianceSchemas';
import { greenClaimFindings } from '../domain/greenClaimsEngine';
import { createFictionalDemoProjectFixture } from '../domain/manufacturingEngine';
import { type MaterialSpec, migrateProjectSchema, type TechPackProject } from '../domain/schemas';
import { validateTechPackProject } from '../domain/validationEngine';
import { must } from './testHelpers.ts';

const NOW = '2026-11-29T10:00:00.000Z';

function jacket(): TechPackProject {
  return createFictionalDemoProjectFixture('technical_outerwear_jacket', 'usr_staff_01', 'org_customer_alpha', NOW);
}

function profile(partial: Partial<ComplianceProfile>): ComplianceProfile {
  return ComplianceProfileSchema.parse(partial);
}

function record(partial: Partial<MaterialCompliance> = {}): MaterialCompliance {
  return MaterialComplianceSchema.parse(partial);
}

function withMaterial(
  project: TechPackProject,
  index: number,
  change: (material: MaterialSpec) => MaterialSpec,
): TechPackProject {
  return {
    ...project,
    materials: (project.materials ?? []).map((material, i) => (i === index ? change(material) : material)),
  };
}

const ruleIds = (project: TechPackProject) => complianceFindings(project, NOW).map((f) => f.ruleId);

test('packs without market data gain no new findings and the section shows as not applicable', () => {
  const project = jacket();
  assert.ok((project.materials ?? []).length > 0, 'the fixture has materials');
  assert.deepEqual(complianceFindings(project, NOW), []);
  const report = validateTechPackProject(project, NOW);
  assert.equal(report.sectionReadiness.compliance.status, 'not_applicable');
});

test('certificates are valid, expiring within 60 days, expired, or open-ended', () => {
  const base: CertificateRecord = {
    id: 'c',
    scheme: 'grs',
    schemeName: '',
    certificateNumber: 'GRS-1',
    holder: '',
    scope: '',
  };
  assert.equal(certificateState({ ...base, validUntil: '2027-01-28' }, '2026-11-29'), 'expiring', '60 days left');
  assert.equal(certificateState({ ...base, validUntil: '2027-01-29' }, '2026-11-29'), 'valid', '61 days left');
  assert.equal(certificateState({ ...base, validUntil: '2026-11-29' }, '2026-11-29'), 'expiring', 'last valid day');
  assert.equal(certificateState({ ...base, validUntil: '2026-11-28' }, '2026-11-29'), 'expired');
  assert.equal(certificateState(base, '2026-11-29'), 'no_expiry');
  assert.equal(
    isTextileMaterial({ ...must(jacket().materials)[0], materialType: 'other' }),
    true,
    'an unspecified type may be textile',
  );
  assert.equal(isTextileMaterial({ ...must(jacket().materials)[0], materialType: 'hardware_metal_plastic' }), false);

  const project = withMaterial(jacket(), 0, (material) => ({
    ...material,
    compliance: record({
      certificates: [
        { ...base, validUntil: '2026-11-01' },
        { ...base, id: 'd', validUntil: '2026-12-10' },
      ],
    }),
  }));
  assert.deepEqual(ruleIds(project).sort(), ['CMP-001', 'CMP-002']);
});

test('choosing EU and US markets asks for PFAS status, cotton origin, weights, batches and material links', () => {
  let project = jacket();
  project = withMaterial(project, 0, (material) => ({
    ...material,
    materialType: 'woven_fabric',
    compositionFibers: [
      { fiberName: 'Cotton', percentage: 98 },
      { fiberName: 'Elastane', percentage: 2 },
    ],
  }));
  project = {
    ...project,
    bomEntries: project.bomEntries.map((entry, index) => (index === 0 ? { ...entry, materialId: undefined } : entry)),
    compliance: profile({
      targetMarkets: ['EU', 'US'],
      garmentWeightsGrams: { M: 410 },
      productionOrders: [
        {
          id: 'po1',
          orderReference: 'PO-77',
          batchOrLotNumber: '',
          quantity: 500,
          factoryName: '',
          factoryCountryCode: '',
          notes: '',
        },
      ],
    }),
  };
  const findings = complianceFindings(project, NOW);
  const ids = findings.map((f) => f.ruleId);
  assert.ok(ids.includes('CMP-010'), 'PFAS status is needed for EU and US');
  assert.ok(ids.includes('CMP-012'), 'restricted substances not assessed');
  assert.ok(ids.includes('CMP-013'), 'cotton origin is needed for US imports');
  assert.ok(ids.includes('CMP-014'), 'EU supply chain reminder');
  assert.ok(ids.includes('CMP-017'), 'a part without a material cannot be checked');
  assert.ok(ids.includes('CMP-016'), 'production order without a batch');
  const weight = findings.find((f) => f.ruleId === 'CMP-015');
  assert.match(weight?.title ?? '', /size S, L, XL/);
  assert.deepEqual(missingGarmentWeights(project), ['S', 'L', 'XL']);
  assert.ok(
    findings.every((f) => f.severity !== 'error'),
    'gaps are warnings or notes, not errors',
  );

  // Recording the origin, a PFAS declaration, the batch and the weights clears those findings.
  project = withMaterial(project, 0, (material) => ({
    ...material,
    compliance: record({
      pfasStatus: 'no_intentionally_added_pfas',
      rslStatus: 'conforms',
      supplyChain: [
        {
          id: 's1',
          tier: 'raw_fibre_origin',
          name: 'Ginning co-op',
          countryCode: 'PK',
          region: 'Punjab',
          notes: '',
          evidenceAssetIds: [],
        },
      ],
    }),
  }));
  project = {
    ...project,
    compliance: {
      ...must(project.compliance),
      garmentWeightsGrams: { S: 395, M: 410, L: 428, XL: 445 },
      productionOrders: [{ ...must(project.compliance).productionOrders[0], batchOrLotNumber: 'B-2026-11' }],
    },
  };
  const after = ruleIds(project);
  for (const cleared of ['CMP-013', 'CMP-015', 'CMP-016']) assert.ok(!after.includes(cleared), `${cleared} cleared`);
  assert.ok(
    !complianceFindings(project, NOW).some(
      (f) => f.ruleId === 'CMP-010' && f.entityId === must(project.materials)[0].id,
    ),
  );
});

test('a material that contains PFAS or fails the restricted list blocks the markets it is sold in', () => {
  const base = withMaterial(jacket(), 0, (material) => ({
    ...material,
    compliance: record({ pfasStatus: 'contains_pfas', rslStatus: 'does_not_conform' }),
  }));
  const noMarket = complianceFindings(base, NOW);
  assert.deepEqual(noMarket.map((f) => [f.ruleId, f.severity]).sort(), [
    ['CMP-007', 'warning'],
    ['CMP-011', 'warning'],
  ]);
  const eu = complianceFindings({ ...base, compliance: profile({ targetMarkets: ['EU'] }) }, NOW);
  assert.equal(eu.find((f) => f.ruleId === 'CMP-011')?.severity, 'error');
  assert.equal(eu.find((f) => f.ruleId === 'CMP-007')?.severity, 'error');
  const report = validateTechPackProject({ ...base, compliance: profile({ targetMarkets: ['EU'] }) }, NOW);
  assert.equal(report.sectionReadiness.compliance.status, 'critical_incomplete');
});

test('supply chain in the Xinjiang region is flagged, as an error when selling in the US', () => {
  const project = withMaterial(jacket(), 0, (material) => ({
    ...material,
    compliance: record({
      supplyChain: [
        {
          id: 's',
          tier: 'yarn_spinning',
          name: 'Spinner',
          countryCode: 'CN',
          region: 'Xinjiang',
          notes: '',
          evidenceAssetIds: [],
        },
      ],
    }),
  }));
  assert.equal(complianceFindings(project, NOW).find((f) => f.ruleId === 'CMP-006')?.severity, 'warning');
  const us = { ...project, compliance: profile({ targetMarkets: ['US'] }) };
  assert.equal(complianceFindings(us, NOW).find((f) => f.ruleId === 'CMP-006')?.severity, 'error');
});

test('recycled and organic shares must match a fibre in the mix and point to a certificate', () => {
  const project = withMaterial(jacket(), 0, (material) => ({
    ...material,
    compositionFibers: [{ fiberName: 'Polyester', percentage: 100 }],
    compliance: record({
      certificates: [
        {
          id: 'grs1',
          scheme: 'grs',
          schemeName: '',
          certificateNumber: 'CU-1',
          holder: 'Mill',
          scope: '',
          validUntil: '2027-06-30',
        },
      ],
      fiberSourcing: [
        {
          fiberName: 'polyester ',
          recycledPct: 60,
          recycledSource: 'post_consumer',
          organicPct: 0,
          certificateId: 'grs1',
        },
        { fiberName: 'Nylon', recycledPct: 20, recycledSource: 'pre_consumer', organicPct: 0 },
      ],
    }),
  }));
  assert.deepEqual(ruleIds(project).sort(), ['CMP-004', 'CMP-005']);

  // The records survive a save and load.
  const reloaded = migrateProjectSchema(JSON.parse(JSON.stringify(project)));
  assert.deepEqual(must(reloaded.materials)[0].compliance, must(project.materials)[0].compliance);
});

test('the factory PDF prints markets, batches, chemical status, certificates, recycled content and suppliers', async () => {
  const { createDefaultPdfConfigurationForPreset } = await import('../domain/pdfPublishingSchemas');
  const { captureConsistentExportSource, renderTechPackPdfDocument, verifyGeneratedPdfBuffer } = await import(
    '../domain/pdfPublishingEngine'
  );
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const soonDate = new Date(Date.now() + 15 * 86_400_000).toISOString().slice(0, 10);
  let project = withMaterial(jacket(), 0, (material) => ({
    ...material,
    compositionFibers: [{ fiberName: 'Polyester', percentage: 100 }],
    compliance: record({
      pfasStatus: 'tested_below_limits',
      rslStatus: 'conforms',
      certificates: [
        {
          id: 'g',
          scheme: 'grs',
          schemeName: '',
          certificateNumber: 'CU-123',
          holder: 'Mill',
          scope: '',
          validUntil: soonDate,
        },
      ],
      testReports: [
        {
          id: 't',
          scope: 'pfhxa',
          laboratory: 'Test Lab',
          reportNumber: 'R-9',
          issuedOn: '2026-10-20',
          method: '',
          result: 'pass',
          measuredValue: 5,
          unit: 'ppb',
          limitText: '25 ppb',
        },
      ],
      fiberSourcing: [
        { fiberName: 'Polyester', recycledPct: 60, recycledSource: 'post_consumer', organicPct: 0, certificateId: 'g' },
      ],
      supplyChain: [
        {
          id: 's',
          tier: 'fabric_mill',
          name: 'Faisalabad Mill',
          countryCode: 'PK',
          region: 'Punjab',
          notes: '',
          evidenceAssetIds: [],
        },
      ],
    }),
  }));
  project = {
    ...project,
    compliance: profile({
      targetMarkets: ['EU', 'CA'],
      garmentWeightsGrams: { M: 410 },
      productionOrders: [
        {
          id: 'o',
          orderReference: 'PO-77',
          batchOrLotNumber: 'B-2026-11',
          quantity: 500,
          factoryName: 'RUN line 2',
          factoryCountryCode: 'PK',
          notes: '',
        },
      ],
    }),
  };
  const snapshot = captureConsistentExportSource({ project, revisions: [], submissions: [] });
  for (const presetId of ['compact_sample_room', 'materials_bom_schedule'] as const) {
    // A factory copy: staff tick "Show supplier names" (withheld by default, see supplier_names.test.ts).
    const result = await renderTechPackPdfDocument(snapshot, {
      ...createDefaultPdfConfigurationForPreset(presetId),
      showSupplierNames: true,
    });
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
      'Compliance & Traceability',
      'European Union, Canada',
      'B-2026-11',
      'Tested below the limits',
      'CU-123',
      'expires soon',
      'PFHxA and related substances: PASS 5 ppb',
      '60% (post-consumer)',
      'Faisalabad Mill',
      'Punjab, PK',
    ]) {
      assert.ok(text.includes(expected), `${presetId} should print "${expected}"`);
    }
  }
});

test('Dec 2026 compliance hints include France PFAS numeric caps and UK CMA Green Claims Code without adding errors to old packs', () => {
  const base = jacket();
  // Older pack with no target markets still produces zero compliance findings.
  assert.deepEqual(complianceFindings(base, NOW), []);

  // EU pack with missing PFAS status shows France Decree 2025-1376 quantitative reference limits.
  const euPack = { ...base, compliance: profile({ targetMarkets: ['EU'] }) };
  const pfasFinding = complianceFindings(euPack, NOW).find((f) => f.ruleId === 'CMP-010');
  assert.ok(pfasFinding, 'CMP-010 finding exists for EU pack');
  assert.match(pfasFinding.detail, /25 ppb/i);
  assert.match(pfasFinding.detail, /250 ppb/i);
  assert.match(pfasFinding.detail, /50 ppm/i);

  // UK pack with a generic claim mentions UK CMA Green Claims Code without changing non-EU/non-UK packs to errors.
  const ukPack: TechPackProject = {
    ...base,
    style: { ...base.style, productSummary: 'Eco-friendly training hoodie.' },
    compliance: profile({ targetMarkets: ['UK'] }),
  };
  const ukClaims = greenClaimFindings(ukPack);
  const ecoFinding = ukClaims.find((f) => f.ruleId === 'GRN-001');
  assert.ok(ecoFinding, 'GRN-001 finding exists for generic eco-friendly claim');
  assert.match(ecoFinding.detail, /UK CMA Green Claims Code/i);
  assert.equal(ecoFinding.severity, 'warning');
});
