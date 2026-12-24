import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import ExcelJS from 'exceljs';
import { createTechPackExpressApp } from '../../server';
import { computeCosting, roundMoney } from '../domain/costingEngine';
import {
  BrandCostingSheetSchema,
  CostingSheetSchema,
  PurchaseOrderDraftSchema,
  toBrandCostingSheet,
} from '../domain/costingSchemas';
import { buildCostSheetExcelWorkbook, buildRfqPacketExcelWorkbook } from '../domain/excelExportEngine';
import { createFictionalDemoProjectFixture } from '../domain/manufacturingEngine';
import { setOrderQuantityCell, summarizeOrderQuantities } from '../domain/orderQuantities';
import { pdfLanguageParts } from '../domain/pdfEastAsianText';
import {
  renderCostSheetPdf,
  renderPurchaseOrderPdf,
  renderRfqPacketPdf,
  verifyGeneratedPdfBuffer,
} from '../domain/pdfPublishingEngine';
import { preparePdfText } from '../domain/pdfText';
import { EphemeralFilesystemR2Driver } from '../server/cloudStorageAbstraction';
import { SqliteTechPackStore } from '../server/sqliteRepository';
import { DEV_FIXTURE_IDENTITIES } from '../services/authService';

function buildFixtureProjectWithOrderQuantities() {
  let project = createFictionalDemoProjectFixture('technical_outerwear_jacket');
  const firstCw = project.colorways[0];
  const secondCw = project.colorways[1] ?? firstCw;
  const activeSizes = project.sizeSystem.sizes.filter((s) => s.applicable !== false);
  const nowIso = '2026-06-01T10:00:00.000Z';

  for (const [idx, sz] of activeSizes.entries()) {
    project = setOrderQuantityCell(project, firstCw.id, sz.code, 100 + idx * 20, nowIso);
    if (secondCw.id !== firstCw.id) {
      project = setOrderQuantityCell(project, secondCw.id, sz.code, 50 + idx * 10, nowIso);
    }
  }
  project = {
    ...project,
    orderQuantities: {
      byColorwaySize: project.orderQuantities?.byColorwaySize ?? {},
      notes: 'Deliver folded in recycled polybags, split shipment allowed.',
    },
  };
  return project;
}

function buildStaffSheetWithSecrets() {
  return CostingSheetSchema.parse({
    costCurrency: 'USD',
    quoteCurrency: 'USD',
    exchangeRate: 1,
    exchangeRateDate: '2026-06-01',
    orderQuantity: 1200,
    materialLines: [
      {
        id: 'mat_1',
        description: '420gsm Loopback Fleece',
        consumption: 1.5,
        unit: 'm',
        wastePct: 5,
        unitPrice: 6.4,
        supplierQuoteRef: 'MILL-77',
      },
      {
        id: 'mat_2',
        description: 'YKK #5 Metal Zip',
        consumption: 1,
        unit: 'pcs',
        wastePct: 0,
        unitPrice: 1.8,
        supplierQuoteRef: 'YKK-01',
      },
    ],
    labourCmt: 7.77,
    washingFinishing: 1.2,
    embellishment: 0.9,
    packaging: 0.65,
    testing: 0.35,
    otherDirect: 0.2,
    overheadPct: 14,
    marginPct: 22,
    landedCosts: {
      freightPerUnit: 1.15,
      dutyPct: 12,
      insurancePerUnit: 0.25,
    },
    moqTiers: [
      { id: 'tier_1', minQuantity: 300, targetUnitFob: 20.5, unitCostAdjustment: null, label: 'Pilot run' },
      { id: 'tier_2', minQuantity: 1000, targetUnitFob: 18.2, unitCostAdjustment: null, label: 'Core bulk' },
    ],
    quotes: [
      {
        id: 'q_1',
        party: 'Apex Knitwear',
        price: 18.2,
        incoterm: 'FOB',
        moq: 500,
        leadTimeDays: 42,
        validUntil: '2026-07-15',
        notes: 'Includes standard polybag',
      },
    ],
    purchaseOrderDraft: {
      poNumber: 'PO-2026-0142',
      vendorName: 'Apex Knitwear',
      vendorAddress: 'Plot 14, Korangi Industrial Area, Karachi',
      paymentTerms: '30% deposit / 70% before ship',
      incoterm: 'FOB Karachi',
      exFactoryDate: '2026-08-15',
      destinationPort: 'Rotterdam',
      selectedQuoteId: 'q_1',
      unitPrice: 18.2,
    },
    notes: 'CONFIDENTIAL_STAFF_NOTE_999',
  });
}

test('PurchaseOrderDraftSchema persists in both CostingSheetSchema and BrandCostingSheetSchema', () => {
  const staffSheet = buildStaffSheetWithSecrets();
  assert.equal(staffSheet.purchaseOrderDraft?.poNumber, 'PO-2026-0142');
  assert.equal(staffSheet.purchaseOrderDraft?.vendorName, 'Apex Knitwear');
  assert.equal(staffSheet.purchaseOrderDraft?.unitPrice, 18.2);

  const brandSheet = toBrandCostingSheet(staffSheet);
  assert.equal(brandSheet.purchaseOrderDraft?.poNumber, 'PO-2026-0142');
  assert.equal(brandSheet.purchaseOrderDraft?.destinationPort, 'Rotterdam');
  assert.equal('labourCmt' in brandSheet, false);
  assert.equal('overheadPct' in brandSheet, false);
  assert.equal('marginPct' in brandSheet, false);
  assert.equal('notes' in brandSheet, false);

  const parsedBrand = BrandCostingSheetSchema.parse(brandSheet);
  assert.equal(parsedBrand.purchaseOrderDraft?.selectedQuoteId, 'q_1');
});

test('brand-mode Cost Sheet PDF and RFQ Packet PDF strictly omit labourCmt, overheadPct, marginPct, and staff notes', async () => {
  const project = buildFixtureProjectWithOrderQuantities();
  const staffSheet = buildStaffSheetWithSecrets();
  const poSummary = summarizeOrderQuantities(project);

  // Brand-mode Cost Sheet PDF (passed full staff sheet to prove enforcement)
  const brandCostPdf = await renderCostSheetPdf({ project, sheet: staffSheet, audience: 'brand' });
  const brandReport = await verifyGeneratedPdfBuffer(brandCostPdf);
  assert.equal(brandReport.isValidPdf, true, `Brand Cost Sheet PDF errors: ${brandReport.errors.join('; ')}`);
  assert.ok(brandReport.fullExtractedText.includes(project.style.styleCode));
  assert.ok(brandReport.fullExtractedText.includes('420gsm Loopback Fleece'));
  assert.ok(!brandReport.fullExtractedText.includes('CONFIDENTIAL_STAFF_NOTE_999'));
  assert.ok(!brandReport.fullExtractedText.includes('Cut, make and trim'));
  assert.ok(!brandReport.fullExtractedText.includes('Overhead'));
  assert.ok(!brandReport.fullExtractedText.includes('Margin'));
  assert.ok(!brandReport.fullExtractedText.includes('7.77'));

  // Staff-mode Cost Sheet PDF includes staff fields
  const staffCostPdf = await renderCostSheetPdf({ project, sheet: staffSheet, audience: 'staff' });
  const staffReport = await verifyGeneratedPdfBuffer(staffCostPdf);
  assert.equal(staffReport.isValidPdf, true, `Staff Cost Sheet PDF errors: ${staffReport.errors.join('; ')}`);
  assert.ok(staffReport.fullExtractedText.includes('CONFIDENTIAL_STAFF_NOTE_999'));
  assert.ok(staffReport.fullExtractedText.includes('Cut, make and trim'));
  assert.ok(staffReport.fullExtractedText.includes('Overhead'));

  // RFQ Packet PDF includes size-run totals, BOM, MOQ, delivery notes, quote block, and omits staff fields
  const rfqPdf = await renderRfqPacketPdf({
    project,
    sheet: staffSheet,
    quoteDeadline: '2026-07-01',
    targetIncoterm: 'FOB Karachi',
    notes: 'Include fabric test certificate pricing.',
  });
  const rfqReport = await verifyGeneratedPdfBuffer(rfqPdf);
  assert.equal(rfqReport.isValidPdf, true, `RFQ PDF errors: ${rfqReport.errors.join('; ')}`);
  assert.ok(rfqReport.fullExtractedText.includes('REQUEST FOR QUOTATION'));
  assert.ok(rfqReport.fullExtractedText.includes('FOB Karachi'));
  assert.ok(rfqReport.fullExtractedText.includes('2026-07-01'));
  assert.ok(rfqReport.fullExtractedText.includes(`${poSummary.grandTotal.toLocaleString()} pcs`));
  assert.ok(rfqReport.fullExtractedText.includes('420gsm Loopback Fleece'));
  assert.ok(rfqReport.fullExtractedText.includes('SUPPLIER QUOTE RESPONSE'));
  assert.ok(!rfqReport.fullExtractedText.includes('CONFIDENTIAL_STAFF_NOTE_999'));
  assert.ok(!rfqReport.fullExtractedText.includes('Cut, make and trim'));
  assert.ok(!rfqReport.fullExtractedText.includes('Overhead'));
  assert.ok(!rfqReport.fullExtractedText.includes('Margin'));
});

test('Purchase Order PDF renders PO metadata, size-run breakdown, extended total, and approval signature lines', async () => {
  const project = buildFixtureProjectWithOrderQuantities();
  const staffSheet = buildStaffSheetWithSecrets();
  const poSummary = summarizeOrderQuantities(project);
  const draft = PurchaseOrderDraftSchema.parse(staffSheet.purchaseOrderDraft);
  const expectedExtended = roundMoney(poSummary.grandTotal * (draft.unitPrice ?? 0)).toFixed(2);

  const poPdf = await renderPurchaseOrderPdf({
    project,
    sheet: staffSheet,
    draft,
    buyerName: 'Atelier Studio Ltd.',
  });
  const poReport = await verifyGeneratedPdfBuffer(poPdf);
  assert.equal(poReport.isValidPdf, true, `PO PDF errors: ${poReport.errors.join('; ')}`);
  assert.ok(poReport.fullExtractedText.includes('PURCHASE ORDER'));
  assert.ok(poReport.fullExtractedText.includes('PO-2026-0142'));
  assert.ok(poReport.fullExtractedText.includes('Apex Knitwear'));
  assert.ok(poReport.fullExtractedText.includes('Atelier Studio Ltd.'));
  assert.ok(poReport.fullExtractedText.includes('30% deposit / 70% before ship'));
  assert.ok(poReport.fullExtractedText.includes('2026-08-15'));
  assert.ok(poReport.fullExtractedText.includes('Rotterdam'));
  assert.ok(poReport.fullExtractedText.includes(`${expectedExtended} USD`));
  assert.ok(poReport.fullExtractedText.includes('Buyer Authorized Approval'));
  assert.ok(poReport.fullExtractedText.includes('Vendor Order Acceptance'));
});

test('Cost Sheet and RFQ Excel workbooks contain valid SUM/PRODUCT formulas and enforce brand stripping', async () => {
  const project = buildFixtureProjectWithOrderQuantities();
  const staffSheet = buildStaffSheetWithSecrets();
  const brandResult = computeCosting(toBrandCostingSheet(staffSheet));
  const poSummary = summarizeOrderQuantities(project);

  // Brand-mode Cost Sheet XLSX
  const costBytes = await buildCostSheetExcelWorkbook(project, staffSheet, 'brand');
  const costWb = new ExcelJS.Workbook();
  await costWb.xlsx.load(Buffer.from(costBytes) as unknown as ExcelJS.Buffer);
  const costWs = costWb.getWorksheet('Cost Sheet');
  assert.ok(costWs, 'Cost Sheet worksheet must exist');

  const costFormulas: Array<{ formula: string; result: unknown }> = [];
  const costTextCells: string[] = [];
  costWs.eachRow((row) => {
    row.eachCell((cell) => {
      const val = cell.value;
      if (val && typeof val === 'object' && 'formula' in val) {
        costFormulas.push({
          formula: (val as ExcelJS.CellFormulaValue).formula,
          result: (val as ExcelJS.CellFormulaValue).result,
        });
      } else if (typeof val === 'string') {
        costTextCells.push(val);
      }
    });
  });

  const allCostText = costTextCells.join('\n');
  assert.ok(!allCostText.includes('CONFIDENTIAL_STAFF_NOTE_999'), 'brand Excel must omit staff notes');
  assert.ok(!allCostText.includes('Cut, make and trim'), 'brand Excel must omit labourCmt');
  assert.ok(!allCostText.includes('Overhead'), 'brand Excel must omit overheadPct');
  assert.ok(!allCostText.includes('Margin'), 'brand Excel must omit marginPct');

  assert.ok(
    costFormulas.some((f) => f.formula.startsWith('PRODUCT(')),
    'Cost Sheet workbook should use live PRODUCT formulas',
  );
  assert.ok(
    costFormulas.some((f) => f.formula.startsWith('SUM(') && f.result === roundMoney(brandResult.materials)),
    'Cost Sheet workbook should have SUM formula matching computeCosting.materials',
  );
  assert.ok(
    costFormulas.some((f) => f.formula.startsWith('SUM(') && f.result === roundMoney(brandResult.baseLandedCost)),
    'Cost Sheet workbook should have SUM formula matching computeCosting.baseLandedCost',
  );

  // RFQ Packet XLSX
  const rfqBytes = await buildRfqPacketExcelWorkbook(project, staffSheet, {
    quoteDeadline: '2026-07-01',
    targetIncoterm: 'FOB Karachi',
  });
  const rfqWb = new ExcelJS.Workbook();
  await rfqWb.xlsx.load(Buffer.from(rfqBytes) as unknown as ExcelJS.Buffer);
  const rfqWs = rfqWb.getWorksheet('RFQ Packet');
  assert.ok(rfqWs, 'RFQ Packet worksheet must exist');

  const rfqFormulas: Array<{ formula: string; result: unknown }> = [];
  const rfqTextCells: string[] = [];
  rfqWs.eachRow((row) => {
    row.eachCell((cell) => {
      const val = cell.value;
      if (val && typeof val === 'object' && 'formula' in val) {
        rfqFormulas.push({
          formula: (val as ExcelJS.CellFormulaValue).formula,
          result: (val as ExcelJS.CellFormulaValue).result,
        });
      } else if (typeof val === 'string') {
        rfqTextCells.push(val);
      }
    });
  });

  const allRfqText = rfqTextCells.join('\n');
  assert.ok(!allRfqText.includes('CONFIDENTIAL_STAFF_NOTE_999'));
  assert.ok(!allRfqText.includes('Cut, make and trim'));
  assert.ok(allRfqText.includes('Supplier Quote Response'));
  assert.ok(
    rfqFormulas.some((f) => f.formula.startsWith('SUM(') && f.result === poSummary.grandTotal),
    'RFQ Packet workbook should have SUM formula matching summarizeOrderQuantities.grandTotal',
  );
  assert.ok(
    rfqFormulas.some((f) => f.formula.startsWith('PRODUCT(')),
    'RFQ Packet workbook should have PRODUCT formula for effective BOM consumption',
  );
});

test('commercial export HTTP routes serve PDF/XLSX and enforce brand stripping for customers', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-commercial-export-'));
  const store = new SqliteTechPackStore(path.join(tmpDir, 'studio.sqlite'));
  store.seedDevelopmentStarterIfEmpty();
  const customer = DEV_FIXTURE_IDENTITIES.customer_alpha;

  try {
    const project = await store.createProject(customer, {
      styleCode: 'COMM-01',
      styleName: 'Commercial Hoodie',
      categoryId: 'hoodies_sweatshirts',
    });
    const secretSheet = buildStaffSheetWithSecrets();
    // Seed a costing row containing staff-only secrets directly in SQLite to prove customer HTTP exports strip them
    await store.saveProjectCosting(customer, project.id, toBrandCostingSheet(secretSheet), 0);
    await store.driver
      .prepare('UPDATE project_costings SET costing_json = ? WHERE project_id = ?')
      .bind(JSON.stringify(secretSheet), project.id)
      .run();

    const app = createTechPackExpressApp({
      projectStore: store,
      r2Driver: new EphemeralFilesystemR2Driver(path.join(tmpDir, 'r2')),
      env: { NODE_ENV: 'development', ALLOW_DEV_AUTH_FIXTURES: 'true' },
    });
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

    try {
      const costPdfRes = await fetch(`${base}/api/v1/projects/${project.id}/costing/export/cost-sheet.pdf`, {
        method: 'POST',
        headers: {
          connection: 'close',
          'content-type': 'application/json',
          'x-dev-actor-fixture': 'customer_alpha',
        },
        body: '{}',
      });
      assert.equal(costPdfRes.status, 200);
      assert.equal(costPdfRes.headers.get('content-type'), 'application/pdf');
      const costPdfReport = await verifyGeneratedPdfBuffer(new Uint8Array(await costPdfRes.arrayBuffer()));
      assert.equal(costPdfReport.isValidPdf, true);
      assert.ok(!costPdfReport.fullExtractedText.includes('CONFIDENTIAL_STAFF_NOTE_999'));

      const poPdfRes = await fetch(`${base}/api/v1/projects/${project.id}/costing/export/purchase-order.pdf`, {
        method: 'POST',
        headers: {
          connection: 'close',
          'content-type': 'application/json',
          'x-dev-actor-fixture': 'customer_alpha',
        },
        body: JSON.stringify({ draft: secretSheet.purchaseOrderDraft }),
      });
      assert.equal(poPdfRes.status, 200);
      const poPdfReport = await verifyGeneratedPdfBuffer(new Uint8Array(await poPdfRes.arrayBuffer()));
      assert.equal(poPdfReport.isValidPdf, true);
      assert.ok(poPdfReport.fullExtractedText.includes('PO-2026-0142'));

      const rfqXlsxRes = await fetch(`${base}/api/v1/projects/${project.id}/costing/export/rfq-packet.xlsx`, {
        method: 'POST',
        headers: {
          connection: 'close',
          'content-type': 'application/json',
          'x-dev-actor-fixture': 'customer_alpha',
        },
        body: JSON.stringify({ targetIncoterm: 'FOB', quoteDeadline: '2026-07-01' }),
      });
      assert.equal(rfqXlsxRes.status, 200);
      assert.ok(
        rfqXlsxRes.headers.get('content-type')?.includes('spreadsheetml.sheet'),
        'RFQ XLSX should return Excel content type',
      );
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    store.driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('commercial export HTTP routes enforce rate limiting and return 429 RATE_LIMITED after 20 requests/min', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-commercial-ratelimit-'));
  const store = new SqliteTechPackStore(path.join(tmpDir, 'studio.sqlite'));
  store.seedDevelopmentStarterIfEmpty();
  const customer = DEV_FIXTURE_IDENTITIES.customer_alpha;

  try {
    const project = await store.createProject(customer, {
      styleCode: 'RATE-01',
      styleName: 'Rate Limit Hoodie',
      categoryId: 'hoodies_sweatshirts',
    });

    const app = createTechPackExpressApp({
      projectStore: store,
      r2Driver: new EphemeralFilesystemR2Driver(path.join(tmpDir, 'r2')),
      env: { NODE_ENV: 'development', ALLOW_DEV_AUTH_FIXTURES: 'true' },
    });
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

    try {
      for (let i = 0; i < 20; i++) {
        const res = await fetch(`${base}/api/v1/projects/${project.id}/costing/export/cost-sheet.xlsx`, {
          method: 'POST',
          headers: {
            connection: 'close',
            'content-type': 'application/json',
            'x-dev-actor-fixture': 'customer_alpha',
          },
          body: '{}',
        });
        assert.equal(res.status, 200, `Request ${i + 1} should succeed within 20/min window`);
        await res.arrayBuffer();
      }

      const blocked = await fetch(`${base}/api/v1/projects/${project.id}/costing/export/cost-sheet.xlsx`, {
        method: 'POST',
        headers: {
          connection: 'close',
          'content-type': 'application/json',
          'x-dev-actor-fixture': 'customer_alpha',
        },
        body: '{}',
      });
      assert.equal(blocked.status, 429);
      const payload = (await blocked.json()) as { code?: string };
      assert.equal(payload.code, 'RATE_LIMITED');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    store.driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('pdfLanguageParts trims trailing spaces/open-parens in linear time without ReDoS and preparePdfText strips control chars', () => {
  const repeated = `テスト${' '.repeat(50_000)}( (${' '.repeat(1_000)}abc`;
  const started = performance.now();
  const parts = pdfLanguageParts(repeated, 'ja');
  const elapsedMs = performance.now() - started;
  assert.ok(elapsedMs < 250, `Expected linear-time execution (<250ms), got ${elapsedMs.toFixed(2)}ms`);
  assert.deepEqual(parts[0], { text: 'テスト', language: 'ja' });

  const withControls = 'Alpha\u0000\u0007\u001F Beta\u007F\u0085\u009F\nGamma\tDelta';
  assert.equal(preparePdfText(withControls), 'Alpha Beta Gamma Delta');
});
