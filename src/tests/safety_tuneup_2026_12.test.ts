import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';
import ExcelJS from 'exceljs';
import {
  attachProductionStaticRoutes,
  buildStudioHtmlCsp,
  computeInlineScriptCspHashes,
  createTechPackExpressApp,
} from '../../server';
import { inspectXlsxXmlBounds, parseXlsxBuffer } from '../domain/importEngine';
import { EphemeralFilesystemR2Driver } from '../server/cloudStorageAbstraction';
import { SqliteTechPackStore } from '../server/sqliteRepository';

/** Builds a minimal valid ZIP buffer (stored or deflated + streaming descriptor) for security tests. */
function makeTestZip(entries: Record<string, string>, options: { streamingDeflate?: boolean } = {}): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const [name, content] of Object.entries(entries)) {
    const nameBuf = Buffer.from(name, 'utf8');
    const rawBuf = Buffer.from(content, 'utf8');
    const compressedBuf = options.streamingDeflate ? zlib.deflateRawSync(rawBuf) : rawBuf;
    const method = options.streamingDeflate ? 8 : 0;
    const flags = options.streamingDeflate ? 0x0008 : 0x0000;
    const localCompressed = options.streamingDeflate ? 0 : compressedBuf.byteLength;
    const localUncompressed = options.streamingDeflate ? 0 : rawBuf.byteLength;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(flags, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt32LE(0, 14); // CRC (not checked by parser)
    localHeader.writeUInt32LE(localCompressed, 18);
    localHeader.writeUInt32LE(localUncompressed, 22);
    localHeader.writeUInt16LE(nameBuf.byteLength, 26);
    localHeader.writeUInt16LE(0, 28);

    const descriptor = options.streamingDeflate
      ? (() => {
          const d = Buffer.alloc(16);
          d.writeUInt32LE(0x08074b50, 0);
          d.writeUInt32LE(0, 4);
          d.writeUInt32LE(compressedBuf.byteLength, 8);
          d.writeUInt32LE(rawBuf.byteLength, 12);
          return d;
        })()
      : Buffer.alloc(0);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(flags, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt32LE(0, 16);
    centralHeader.writeUInt32LE(compressedBuf.byteLength, 20);
    centralHeader.writeUInt32LE(rawBuf.byteLength, 24);
    centralHeader.writeUInt16LE(nameBuf.byteLength, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    localParts.push(localHeader, nameBuf, compressedBuf, descriptor);
    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.byteLength + nameBuf.byteLength + compressedBuf.byteLength + descriptor.byteLength;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(Object.keys(entries).length, 8);
  eocd.writeUInt16LE(Object.keys(entries).length, 10);
  eocd.writeUInt32LE(centralDir.byteLength, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

test('xlsx XML bouncer accepts a normal ExcelJS workbook', async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Specs');
  ws.addRows([
    ['Code', 'Point of Measure', 'M'],
    ['A1', 'Chest width', 56],
  ]);
  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  assert.doesNotThrow(() => inspectXlsxXmlBounds(buffer));
  const parsed = await parseXlsxBuffer(buffer);
  assert.equal(parsed.sheets.length, 1);
  assert.equal(parsed.sheets[0].headers.length, 3);
  assert.equal(parsed.sheets[0].rows.length, 1);
});

test('xlsx XML bouncer rejects oversized sheetId (CVE-2026-128342)', async () => {
  const evil = makeTestZip({
    'xl/workbook.xml':
      '<?xml version="1.0"?><workbook><sheets><sheet name="S1" sheetId="9999999" r:id="rId1"/></sheets></workbook>',
  });
  assert.throws(() => inspectXlsxXmlBounds(evil), /Security rejection:.*sheetId/i);
  await assert.rejects(() => parseXlsxBuffer(evil), /Security rejection:.*sheetId/i);
});

test('xlsx XML bouncer rejects oversized row number in standard and streaming ZIPs (CVE-2026-128343)', async () => {
  const xml =
    '<?xml version="1.0"?><worksheet><sheetData><row r="9999999"><c r="A9999999"><v>1</v></c></row></sheetData></worksheet>';
  const stored = makeTestZip({ 'xl/worksheets/sheet1.xml': xml });
  const streaming = makeTestZip({ 'xl/worksheets/sheet1.xml': xml }, { streamingDeflate: true });
  assert.throws(() => inspectXlsxXmlBounds(stored), /Security rejection:.*row number/i);
  assert.throws(() => inspectXlsxXmlBounds(streaming), /Security rejection:.*row number/i);
  await assert.rejects(() => parseXlsxBuffer(streaming), /Security rejection:.*row number/i);
});

test('xlsx XML bouncer rejects oversized drawing anchor column (CVE-2026-128344)', async () => {
  const evil = makeTestZip({
    'xl/drawings/drawing1.xml':
      '<?xml version="1.0"?><xdr:wsDr><xdr:twoCellAnchor><xdr:from><xdr:col>999999</xdr:col><xdr:row>1</xdr:row></xdr:from></xdr:twoCellAnchor></xdr:wsDr>',
  });
  assert.throws(() => inspectXlsxXmlBounds(evil), /Security rejection:.*drawing/i);
  await assert.rejects(() => parseXlsxBuffer(evil), /Security rejection:.*drawing/i);
});

test('xlsx XML bouncer rejects oversized worksheet formula (CVE-2026-128345)', async () => {
  const longFormula = `${'A1+'.repeat(2000)}1`;
  const evil = makeTestZip({
    'xl/worksheets/sheet1.xml': `<?xml version="1.0"?><worksheet><sheetData><row r="1"><c r="A1"><f>${longFormula}</f></c></row></sheetData></worksheet>`,
  });
  assert.throws(() => inspectXlsxXmlBounds(evil), /Security rejection:.*formula/i);
  await assert.rejects(() => parseXlsxBuffer(evil), /Security rejection:.*formula/i);
});

test('xlsx XML bouncer rejects prototype-pollution keys in comments XML (CVE-2026-78207)', async () => {
  const evil = makeTestZip({
    'xl/comments1.xml':
      '<?xml version="1.0"?><comments><commentList><comment ref="A1"><text><t>{"__proto__":{"polluted":true}}</t></text></comment></commentList></comments>',
  });
  assert.throws(() => inspectXlsxXmlBounds(evil), /Security rejection:.*comment/i);
  await assert.rejects(() => parseXlsxBuffer(evil), /Security rejection:.*comment/i);
});

test('CSP helper hashes inline startup scripts and builds strict studio CSP', () => {
  const html = fs.readFileSync(path.resolve('index.html'), 'utf8');
  const hashes = computeInlineScriptCspHashes(html);
  assert.equal(hashes.length, 1, 'index.html should contain one inline startup script');
  assert.match(hashes[0], /^'sha256-[A-Za-z0-9+/=]+'$/);

  const csp = buildStudioHtmlCsp(hashes);
  assert.ok(csp.includes(hashes[0]), 'CSP includes the inline script hash');
  assert.ok(!csp.includes("'unsafe-eval'"), 'CSP must not allow unsafe-eval');
  assert.ok(csp.includes("'wasm-unsafe-eval'"), 'CSP allows wasm-unsafe-eval for VectorCraft/PDF.js');
  assert.ok(csp.includes("worker-src 'self' blob:"), 'CSP allows blob worker for PDF.js');
  assert.ok(csp.includes("object-src 'none'"), 'CSP blocks legacy plugins');
  assert.ok(csp.includes("frame-ancestors 'self'"), 'CSP blocks clickjacking');
});

test('Express 5 server hides X-Powered-By, handles bodyless POST, and sets HTML CSP on / and client routes', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-safety-tuneup-'));
  const distDir = path.join(tmpDir, 'dist');
  fs.mkdirSync(path.join(distDir, 'assets'), { recursive: true });
  const fakeHtml = '<!doctype html><html><head><script>window.__test=1;</script></head><body>ok</body></html>';
  fs.writeFileSync(path.join(distDir, 'index.html'), fakeHtml, 'utf8');

  const store = new SqliteTechPackStore(path.join(tmpDir, 'studio.sqlite'));
  const app = createTechPackExpressApp({
    projectStore: store,
    r2Driver: new EphemeralFilesystemR2Driver(path.join(tmpDir, 'r2')),
    env: { NODE_ENV: 'production', ALLOW_DEV_AUTH_FIXTURES: 'false' },
  });
  attachProductionStaticRoutes(app, distDir);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  try {
    const statusRes = await fetch(`${baseUrl}/api/v1/system/status`, { headers: { connection: 'close' } });
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.headers.get('x-powered-by'), null);
    assert.equal(statusRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(statusRes.headers.get('x-frame-options'), 'SAMEORIGIN');

    // Express 5 leaves req.body undefined when no body is sent; middleware must normalize so it never 500s
    const bodylessPost = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { connection: 'close' },
    });
    assert.notEqual(bodylessPost.status, 500);

    // Both root '/' and nested SPA path must serve index.html with dynamic CSP header
    const expectedHash = computeInlineScriptCspHashes(fakeHtml)[0];
    for (const spaPath of ['/', '/packs/abc']) {
      const htmlRes = await fetch(`${baseUrl}${spaPath}`, { headers: { connection: 'close' } });
      assert.equal(htmlRes.status, 200, spaPath);
      assert.equal(htmlRes.headers.get('x-powered-by'), null, spaPath);
      assert.equal(htmlRes.headers.get('x-content-type-options'), 'nosniff', spaPath);
      assert.equal(htmlRes.headers.get('x-frame-options'), 'SAMEORIGIN', spaPath);
      const csp = htmlRes.headers.get('content-security-policy') ?? '';
      assert.ok(csp.includes(expectedHash), `${spaPath} CSP includes script hash`);
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    store.driver.close?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('index.html uses Paper & Ink body tokens, PDF.js disables scripting, and rebuilt inputs guard IME Enter', () => {
  const indexHtml = fs.readFileSync(path.resolve('index.html'), 'utf8');
  assert.ok(!indexHtml.includes('#FAF9F6'), 'index.html must not hardcode #FAF9F6');
  assert.ok(!indexHtml.includes('stone-900'), 'index.html must not use old Tailwind stone-900');
  assert.ok(indexHtml.includes('bg-bg text-text'), 'index.html uses Paper & Ink bg-bg text-text tokens');
  assert.ok(
    indexHtml.includes('selection:bg-btn-bg selection:text-btn-text'),
    'index.html selection keeps 15:1 contrast in both light and dark themes',
  );

  const pdfStudio = fs.readFileSync(path.resolve('src/ui/editor/check/FactoryPdfStudio.tsx'), 'utf8');
  assert.match(pdfStudio, /enableXfa:\s*false/, 'FactoryPdfStudio explicitly disables XFA form rendering');
  assert.ok(!pdfStudio.includes('pdf.sandbox'), 'FactoryPdfStudio never loads the PDF.js JavaScript sandbox');

  const measureField = fs.readFileSync(path.resolve('src/ui/components/MeasureField.tsx'), 'utf8');
  assert.match(measureField, /isComposing/, 'MeasureField checks IME isComposing on Enter');
  assert.match(measureField, /keyCode\s*===\s*229/, 'MeasureField checks Safari keyCode 229 fallback');

  const measureTable = fs.readFileSync(path.resolve('src/ui/editor/measurements/MeasurementTable.tsx'), 'utf8');
  assert.match(measureTable, /isComposing/, 'MeasurementTable checks IME isComposing on Enter');
  assert.match(measureTable, /keyCode\s*===\s*229/, 'MeasurementTable checks Safari keyCode 229 fallback');
  assert.match(measureTable, /\.toSorted\(/, 'MeasurementTable uses modern .toSorted()');

  const measureStep = fs.readFileSync(path.resolve('src/ui/editor/measurements/MeasurementStep.tsx'), 'utf8');
  assert.match(measureStep, /\.toSorted\(/, 'MeasurementStep uses modern .toSorted()');
});
