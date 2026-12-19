import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ComplianceProfileSchema, MaterialComplianceSchema } from '../domain/complianceSchemas';
import { createFictionalDemoProjectFixture } from '../domain/manufacturingEngine';
import { buildPassportData } from '../domain/passportEngine';
import type { TechPackProject } from '../domain/schemas';
import { SqliteTechPackStore } from '../server/sqliteRepository';
import { DEV_FIXTURE_IDENTITIES } from '../services/authService';
import type { ActorIdentity } from '../services/contracts';
import { buildPdfReadingCopy } from '../services/pdfReadingCopy';
import { must } from './testHelpers.ts';

/** Hateem, 29 Nov 2026: one switch for supplier, factory and certificate-holder names; off on RUN packs. */
const SECRET = 'Secret Mill Co';

function withSuppliers(created: TechPackProject, name: string): TechPackProject {
  const demo = createFictionalDemoProjectFixture('technical_outerwear_jacket');
  const material = {
    ...must(demo.materials)[0],
    supplierRef: name,
    compliance: MaterialComplianceSchema.parse({
      certificates: [{ id: 'c1', scheme: 'grs', certificateNumber: 'CU-1', holder: name }],
      supplyChain: [{ id: 's1', tier: 'fabric_mill', name, countryCode: 'PK', region: 'Punjab' }],
    }),
  };
  return {
    ...created,
    materials: [material, ...must(demo.materials).slice(1)],
    bomEntries: demo.bomEntries.map((entry, index) =>
      index === 0 ? { ...entry, materialId: material.id, supplierRef: name } : entry,
    ),
    compliance: ComplianceProfileSchema.parse({
      productionOrders: [
        { id: 'o1', orderReference: 'PO-1', batchOrLotNumber: 'B-1', factoryName: name, factoryCountryCode: 'PK' },
      ],
    }),
  };
}

async function exportText(
  store: SqliteTechPackStore,
  actor: ActorIdentity,
  projectId: string,
  showSupplierNames?: boolean,
) {
  const configuration = await store.getProjectPdfConfiguration(actor, projectId);
  configuration.sections = configuration.sections.map((section) => ({ ...section, included: true }));
  if (showSupplierNames !== undefined) configuration.showSupplierNames = showSupplierNames;
  const { rendered } = await store.publishProjectTechPackPdf(actor, projectId, {
    sourceType: 'live_draft',
    configuration,
    recordAuditEvent: false,
  });
  return JSON.stringify(rendered.layoutModel) + buildPdfReadingCopy(rendered.layoutModel, true);
}

test('supplier names are withheld on RUN APPAREL packs unless the export asks, and shown on customer packs', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-suppliers-'));
  const store = new SqliteTechPackStore(path.join(tmpDir, 'studio.sqlite'));
  store.seedDevelopmentStarterIfEmpty();
  const staff = DEV_FIXTURE_IDENTITIES.run_staff;
  const customer = DEV_FIXTURE_IDENTITIES.customer_alpha;
  try {
    assert.equal(await store.supplierNamesShownByDefault(staff.organizationId), false);
    assert.equal(await store.supplierNamesShownByDefault(customer.organizationId), true);

    const own = await store.createProject(staff, {
      styleCode: 'RUN-SUP-1',
      styleName: 'Internal jacket',
      categoryId: 'jackets_outerwear',
    });
    await store.updateProject(staff, { project: withSuppliers(own, SECRET) });
    const hidden = await exportText(store, staff, own.id);
    assert.ok(!hidden.includes(SECRET), 'no supplier, factory or holder name in the PDF layout or reading copy');
    assert.match(hidden, /Supplier: withheld/);
    assert.match(hidden, /Ref: withheld/);
    const shown = await exportText(store, staff, own.id, true);
    assert.ok(shown.includes(SECRET), 'staff can tick the switch for a factory copy');

    const brand = await store.createProject(customer, {
      styleCode: 'BRAND-SUP-1',
      styleName: 'Brand jacket',
      categoryId: 'jackets_outerwear',
    });
    await store.updateProject(customer, { project: withSuppliers(brand, 'Brand Own Mill') });
    assert.ok(
      (await exportText(store, customer, brand.id)).includes('Brand Own Mill'),
      "a customer pack shows the customer's own names by default",
    );
    assert.ok(
      !(await exportText(store, customer, brand.id, false)).includes('Brand Own Mill'),
      'and hides them when asked',
    );
  } finally {
    store.driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('the passport file withholds supplier, factory and holder names unless asked', () => {
  const project = withSuppliers(createFictionalDemoProjectFixture('technical_outerwear_jacket'), SECRET);
  const withheld = JSON.stringify(buildPassportData(project, '2026-11-29T10:00:00.000Z'));
  assert.ok(!withheld.includes(SECRET));
  assert.match(withheld, /"name":"withheld"/);
  assert.match(withheld, /"issuer":"withheld"/);
  assert.ok(
    JSON.stringify(buildPassportData(project, '2026-11-29T10:00:00.000Z', { showSupplierNames: true })).includes(
      SECRET,
    ),
  );
});
