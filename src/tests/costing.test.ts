import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTechPackExpressApp } from '../../server';
import { computeCosting, fillCostLinesFromBom, roundMoney } from '../domain/costingEngine';
import { CostingSheetSchema } from '../domain/costingSchemas';
import { createFictionalDemoProjectFixture } from '../domain/manufacturingEngine';
import { EphemeralFilesystemR2Driver } from '../server/cloudStorageAbstraction';
import { OptimisticConcurrencyError, SqliteTechPackStore } from '../server/sqliteRepository';
import { AuthorizationError, DEV_FIXTURE_IDENTITIES } from '../services/authService';
import { parseSignedNumber, validateCostingNumber } from '../ui/editor/costing/costingHelpers';
import { must } from './testHelpers.ts';

test('cost per garment adds waste, other costs and overhead, prices on margin and converts at the typed rate', () => {
  const sheet = CostingSheetSchema.parse({
    costCurrency: 'PKR',
    quoteCurrency: 'USD',
    exchangeRate: 280,
    materialLines: [
      { id: 'a', description: 'Shell fleece', consumption: 1.2, unit: 'm', wastePct: 5, unitPrice: 500 },
      { id: 'b', description: 'Zip', consumption: 1, unit: 'pcs', wastePct: 0, unitPrice: 120 },
      { id: 'c', description: 'Label', consumption: 1, unit: 'pcs' },
    ],
    labourCmt: 300,
    packaging: 30,
    overheadPct: 10,
    marginPct: 20,
    quotes: [{ id: 'q', party: 'Factory B', price: 5.1 }],
  });
  const result = computeCosting(sheet);
  assert.deepEqual(
    result.lines.map((line) => line.cost),
    [630, 120, null],
  );
  assert.deepEqual(result.lines[2].missing, ['price']);
  assert.equal(result.materials, 750);
  assert.equal(result.direct, 1080);
  assert.equal(result.overhead, 108);
  assert.equal(result.cost, 1188);
  assert.equal(result.price, 1485, 'margin is on the selling price: 1188 / 0.8');
  assert.equal(roundMoney(must(result.quotePrice)), 5.3);
  assert.equal(result.quotes[0].differencePct, -3.84);
  assert.deepEqual(result.missing, ['Line 3 (Label): price']);

  const noRate = computeCosting({ ...sheet, exchangeRate: null, labourCmt: null });
  assert.equal(noRate.quotePrice, null);
  assert.ok(noRate.missing.includes('Exchange rate') && noRate.missing.includes('Cut, make and trim (labour) cost'));
});

test('lines can be filled from the parts list once, without prices', () => {
  const project = createFictionalDemoProjectFixture('technical_outerwear_jacket');
  let n = 0;
  const filled = fillCostLinesFromBom(CostingSheetSchema.parse({}), project, (prefix) => `${prefix}_${++n}`);
  assert.equal(filled.materialLines.length, project.bomEntries.length);
  assert.ok(filled.materialLines.every((line) => line.unitPrice === null && line.bomEntryId));
  assert.equal(
    fillCostLinesFromBom(filled, project).materialLines.length,
    project.bomEntries.length,
    'a second fill adds nothing',
  );
});

test('only staff and admin can read or save costing, stale saves are refused, and the pack never carries it', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-costing-'));
  const store = new SqliteTechPackStore(path.join(tmpDir, 'studio.sqlite'));
  store.seedDevelopmentStarterIfEmpty();
  const staff = DEV_FIXTURE_IDENTITIES.run_staff;
  const customer = DEV_FIXTURE_IDENTITIES.customer_alpha;
  try {
    const own = await store.createProject(staff, {
      styleCode: 'RUN-COST-1',
      styleName: 'Costed hoodie',
      categoryId: 'hoodies_sweatshirts',
    });
    await assert.rejects(store.getProjectCosting(customer, own.id), AuthorizationError);

    const empty = await store.getProjectCosting(staff, own.id);
    assert.equal(empty.stateVersion, 0);
    const sheet = CostingSheetSchema.parse({
      costCurrency: 'PKR',
      quoteCurrency: 'USD',
      exchangeRate: 280,
      labourCmt: 300,
      notes: 'secret margin',
    });
    const saved = await store.saveProjectCosting(staff, own.id, sheet, 0);
    assert.equal(saved.stateVersion, 1);
    assert.equal(saved.sheet.labourCmt, 300);
    await assert.rejects(store.saveProjectCosting(staff, own.id, sheet, 0), OptimisticConcurrencyError);
    const second = await store.saveProjectCosting(staff, own.id, { ...sheet, labourCmt: 320 }, 1);
    assert.equal(second.stateVersion, 2);

    const projectJson = JSON.stringify(await store.getProjectById(staff, own.id));
    assert.ok(
      !projectJson.includes('secret margin') && !projectJson.includes('labourCmt'),
      'costing stays out of the project payload',
    );

    // The HTTP routes refuse a customer with 403 and serve staff.
    const app = createTechPackExpressApp({
      projectStore: store,
      r2Driver: new EphemeralFilesystemR2Driver(path.join(tmpDir, 'r2')),
      env: { NODE_ENV: 'development', ALLOW_DEV_AUTH_FIXTURES: 'true' },
    });
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    try {
      const asCustomer = await fetch(`${base}/api/v1/projects/${own.id}/costing`, {
        headers: { connection: 'close', 'x-dev-actor-fixture': 'customer_alpha' },
      });
      assert.equal(asCustomer.status, 403);
      const asStaff = await fetch(`${base}/api/v1/projects/${own.id}/costing`, {
        headers: { connection: 'close', 'x-dev-actor-fixture': 'run_staff' },
      });
      assert.equal(asStaff.status, 200);
      assert.equal((await asStaff.json()).costing.sheet.labourCmt, 320);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    store.driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('validateCostingNumber handles empty strings, decimal commas, negatives, integers, and bounds', () => {
  assert.deepEqual(validateCostingNumber(''), { value: null });
  assert.deepEqual(validateCostingNumber('   '), { value: null });
  assert.deepEqual(validateCostingNumber('', { required: true }), { error: 'Enter a number.' });
  assert.deepEqual(validateCostingNumber('', { required: true, min: 1 }), { error: 'Enter at least 1.' });

  assert.deepEqual(validateCostingNumber('12,5'), { value: 12.5 });
  assert.deepEqual(validateCostingNumber('0,75'), { value: 0.75 });
  assert.deepEqual(validateCostingNumber('12.'), { value: 12 });
  assert.deepEqual(validateCostingNumber('1,2,3'), { error: 'Enter a valid number.' });
  assert.deepEqual(validateCostingNumber('abc'), { error: 'Enter a valid number.' });
  assert.deepEqual(validateCostingNumber('1e5'), { error: 'Enter a valid number.' });

  assert.deepEqual(validateCostingNumber('-5'), { error: 'Enter 0 or more.' });
  assert.deepEqual(validateCostingNumber('-5,5', { allowNegative: true }), { value: -5.5 });
  assert.deepEqual(validateCostingNumber('-', { allowNegative: true }), { error: 'Enter a valid number.' });
  assert.equal(parseSignedNumber('-2,5'), -2.5);
  assert.equal(parseSignedNumber('-'), null);

  assert.deepEqual(validateCostingNumber('0'), { value: 0 });
  assert.deepEqual(validateCostingNumber('0', { allowZero: false }), { error: 'Enter a number above 0.' });

  assert.deepEqual(validateCostingNumber('300', { integer: true, min: 1 }), { value: 300 });
  assert.deepEqual(validateCostingNumber('12.5', { integer: true }), { error: 'Enter a whole number.' });
  assert.deepEqual(validateCostingNumber('0', { integer: true, min: 1 }), { error: 'Enter at least 1.' });

  assert.deepEqual(validateCostingNumber('100', { max: 100 }), { value: 100 });
  assert.deepEqual(validateCostingNumber('100.1', { max: 100 }), { error: 'Enter 100 or less.' });
  assert.deepEqual(validateCostingNumber('200', { max: 200 }), { value: 200 });
  assert.deepEqual(validateCostingNumber('201', { max: 200 }), { error: 'Enter 200 or less.' });
  assert.deepEqual(validateCostingNumber('95', { max: 95 }), { value: 95 });
  assert.deepEqual(validateCostingNumber('96', { max: 95 }), { error: 'Enter 95 or less.' });
});
