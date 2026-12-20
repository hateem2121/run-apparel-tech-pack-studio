import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ComplianceProfileSchema, MaterialComplianceSchema } from '../domain/complianceSchemas';
import { createFictionalDemoProjectFixture } from '../domain/manufacturingEngine';
import { buildPassportData } from '../domain/passportEngine';
import type { TechPackProject } from '../domain/schemas';
import { EphemeralFilesystemR2Driver } from '../server/cloudStorageAbstraction';
import { AccountSessionService } from '../server/securityService';
import { SqliteTechPackStore } from '../server/sqliteRepository';
import { SubmissionWorkflowService } from '../server/submissionWorkflowService';
import { DEV_FIXTURE_IDENTITIES } from '../services/authService';
import type { ActorIdentity } from '../services/contracts';
import { buildPdfReadingCopy } from '../services/pdfReadingCopy';

/** Hateem, 29 Nov 2026: one switch for supplier, factory and certificate-holder names; off on RUN packs. */
const SECRET = 'Secret Mill Co';

function withSuppliers(created: TechPackProject, name: string): TechPackProject {
  const demo = createFictionalDemoProjectFixture('technical_outerwear_jacket');
  const demoMaterials = demo.materials ?? [];
  const firstMaterial = demoMaterials[0];
  if (!firstMaterial) throw new Error('Expected demo project to include at least one material.');
  const material = {
    ...firstMaterial,
    supplierRef: name,
    compliance: MaterialComplianceSchema.parse({
      certificates: [{ id: 'c1', scheme: 'grs', certificateNumber: 'CU-1', holder: name }],
      supplyChain: [{ id: 's1', tier: 'fabric_mill', name, countryCode: 'PK', region: 'Punjab' }],
    }),
  };
  return {
    ...created,
    materials: [material, ...demoMaterials.slice(1)],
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

test('factory accounts cannot override withheld supplier names during PDF publish', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-suppliers-factory-'));
  const store = new SqliteTechPackStore(path.join(tmpDir, 'studio.sqlite'));
  store.seedDevelopmentStarterIfEmpty();
  const workflowService = new SubmissionWorkflowService(
    store,
    new EphemeralFilesystemR2Driver(path.join(tmpDir, 'r2')),
    new AccountSessionService(store.driver),
  );
  const staff = DEV_FIXTURE_IDENTITIES.run_staff;
  const customer = DEV_FIXTURE_IDENTITIES.customer_alpha;
  const now = new Date().toISOString();
  store.driver.exec(
    `INSERT INTO organizations (id, name, slug, organization_type, status, created_at, updated_at) VALUES ('org_factory_sup', 'Factory Sup', 'org-factory-sup', 'factory', 'active', '${now}', '${now}')`,
  );
  const factory: ActorIdentity = {
    userId: 'usr_factory_sup',
    displayName: 'Factory Sup QA',
    email: 'sup@factory.test',
    role: 'factory',
    organizationId: 'org_factory_sup',
    organizationName: 'Factory Sup',
    isDevelopmentFixture: true,
    accountStatus: 'active',
  };
  try {
    // 1. Customer pack with saved showSupplierNames: false -> factory cannot override to true
    const brand = await store.createProject(customer, {
      styleCode: 'BRAND-FAC-SUP',
      styleName: 'Brand withheld jacket',
      categoryId: 'jackets_outerwear',
    });
    await store.updateProject(customer, { project: withSuppliers(brand, SECRET) });
    const brandConfig = await store.getProjectPdfConfiguration(customer, brand.id);
    await store.saveProjectPdfConfiguration(customer, brand.id, { ...brandConfig, showSupplierNames: false });
    await workflowService.createSubmission(customer, brand.id, {
      customerNotes: 'Submit with withheld suppliers',
      confirmedByUser: true,
      includeSubmissionPdf: false,
    });
    await store.setFactorySharing(staff, brand.id, ['org_factory_sup']);

    const factoryAttempt = await exportText(store, factory, brand.id, true);
    assert.ok(!factoryAttempt.includes(SECRET), 'factory must not override saved showSupplierNames: false');
    assert.match(factoryAttempt, /Supplier: withheld/);

    // 2. Customer pack with saved showSupplierNames: true -> factory sees names per saved config
    await store.saveProjectPdfConfiguration(customer, brand.id, { ...brandConfig, showSupplierNames: true });
    const factoryAllowed = await exportText(store, factory, brand.id, false);
    assert.ok(factoryAllowed.includes(SECRET), 'factory follows saved showSupplierNames: true');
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
