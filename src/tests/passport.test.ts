import assert from 'node:assert/strict';
import test from 'node:test';
import { ComplianceProfileSchema, MaterialComplianceSchema } from '../domain/complianceSchemas';
import { createFictionalDemoProjectFixture } from '../domain/manufacturingEngine';
import { buildPassportData, PASSPORT_FORMAT } from '../domain/passportEngine';
import type { TechPackProject } from '../domain/schemas';
import { must } from './testHelpers.ts';

function garment(): TechPackProject {
  const base = createFictionalDemoProjectFixture('technical_outerwear_jacket');
  const material = {
    ...must(base.materials)[0],
    compositionFibers: [{ fiberName: 'Recycled Polyester', percentage: 100 }],
    compliance: MaterialComplianceSchema.parse({
      pfasStatus: 'tested_below_limits',
      rslStatus: 'conforms',
      fiberSourcing: [{ fiberName: 'Recycled Polyester', recycledPct: 60, recycledSource: 'post_consumer' }],
      certificates: [{ id: 'c', scheme: 'grs', certificateNumber: 'CU-1', holder: 'Mill', validUntil: '2027-06-30' }],
      supplyChain: [{ id: 's', tier: 'fabric_mill', name: 'Faisalabad Mill', countryCode: 'PK', region: 'Punjab' }],
    }),
  };
  return {
    ...base,
    materials: [material, ...must(base.materials).slice(1)],
    bomEntries: base.bomEntries.map((entry, index) =>
      index === 0 ? { ...entry, componentCategory: 'shell_fabric' as const, materialId: material.id } : entry,
    ),
  };
}

test('the passport file maps the pack to the Annex III elements and lists what is missing', () => {
  let project = garment();
  let data = buildPassportData(project, '2026-11-29T10:00:00.000Z', { showSupplierNames: true });
  assert.equal(data.format, PASSPORT_FORMAT);
  assert.equal(data.annexIII.b_uniqueProductIdentifier, project.style.styleCode);
  assert.deepEqual(data.product.composition[0].fibres, [
    { name: 'polyester', percentage: 100, recycledPct: 60, organicPct: 0 },
  ]);
  assert.equal(data.annexIII.e_complianceDocumentation[0].kind, 'GRS (Global Recycled Standard)');
  assert.deepEqual(
    data.annexIII.i_facilities.map((f) => f.name),
    ['Faisalabad Mill'],
  );
  assert.ok(data.missing.includes('GTIN (Annex III (c))'));
  assert.ok(data.missing.includes('Manufacturer (Annex III (g))'));

  project = {
    ...project,
    compliance: ComplianceProfileSchema.parse({
      countryOfOriginCode: 'PK',
      garmentWeightsGrams: { M: 410 },
      manufacturer: {
        name: 'RUN Apparel (Pvt) Ltd',
        postalAddress: 'Sialkot',
        countryCode: 'PK',
        email: 'info@example.test',
      },
      euResponsiblePerson: {
        name: 'EU Rep GmbH',
        postalAddress: 'Berlin',
        countryCode: 'DE',
        email: 'rep@example.test',
      },
      productionOrders: [
        { id: 'o', orderReference: 'PO-1', batchOrLotNumber: 'B-1', factoryName: 'Line 2', factoryCountryCode: 'PK' },
      ],
      passportIdentifiers: {
        gtin: '04012345678901',
        commodityCode: '620193',
        manufacturerOperatorId: 'PK1234567',
        importerName: 'EU Rep GmbH',
        importerEori: 'DE123456789012345',
      },
    }),
  };
  data = buildPassportData(project);
  assert.deepEqual(data.missing, []);
  assert.equal(data.annexIII.c_gtin, '04012345678901');
  assert.equal(data.annexIII.j_importer?.eori, 'DE123456789012345');
  assert.equal(data.product.countryOfOrigin, 'Pakistan');
  assert.deepEqual(data.product.batches, ['B-1']);
  assert.deepEqual(JSON.parse(JSON.stringify(data)), data, 'the file is plain JSON');
});

test('passport identifiers are checked: GTIN length and HS code digits', () => {
  assert.equal(ComplianceProfileSchema.safeParse({ passportIdentifiers: { gtin: '123' } }).success, false);
  assert.equal(ComplianceProfileSchema.safeParse({ passportIdentifiers: { commodityCode: '62AB' } }).success, false);
  assert.equal(
    ComplianceProfileSchema.safeParse({ passportIdentifiers: { gtin: '12345670', commodityCode: '6201' } }).success,
    false,
    'HS needs at least 6 digits',
  );
  assert.equal(
    ComplianceProfileSchema.safeParse({ passportIdentifiers: { gtin: '12345670', commodityCode: '620193' } }).success,
    true,
  );
});
