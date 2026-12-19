import test from 'node:test';
import assert from 'node:assert/strict';
import { blobToBase64, resolveUploadMimeType } from '../services/browserUpload';

test('blobToBase64 encodes empty blobs', async () => {
  const encoded = await blobToBase64(new Blob([]));
  assert.equal(encoded, '');
});

test('blobToBase64 encodes small binary and text buffers accurately', async () => {
  const textBytes = new TextEncoder().encode('Tech Pack Studio');
  assert.equal(
    await blobToBase64(new Blob([textBytes])),
    Buffer.from(textBytes).toString('base64'),
  );

  const binaryBytes = new Uint8Array([0x00, 0x01, 0x7f, 0x80, 0xfe, 0xff]);
  assert.equal(
    await blobToBase64(new Blob([binaryBytes])),
    Buffer.from(binaryBytes).toString('base64'),
  );
});

test('blobToBase64 encodes multi-chunk payloads above 0x8000 bytes without stack overflow', async () => {
  const exactChunk = new Uint8Array(0x8000);
  for (let i = 0; i < exactChunk.length; i++) {
    exactChunk[i] = i & 0xff;
  }
  assert.equal(
    await blobToBase64(new Blob([exactChunk])),
    Buffer.from(exactChunk).toString('base64'),
  );

  const multiChunk = new Uint8Array(0x8000 * 3 + 137);
  for (let i = 0; i < multiChunk.length; i++) {
    multiChunk[i] = (i * 31) & 0xff;
  }
  assert.equal(
    await blobToBase64(new Blob([multiChunk])),
    Buffer.from(multiChunk).toString('base64'),
  );
});

test('resolveUploadMimeType prefers explicit file.type over extension', () => {
  assert.equal(
    resolveUploadMimeType({ name: 'sketch.png', type: 'image/webp' }),
    'image/webp',
  );
  assert.equal(
    resolveUploadMimeType({ name: 'unknown.bin', type: 'text/plain' }),
    'text/plain',
  );
});

test('resolveUploadMimeType maps all eight supported format groups case-insensitively', () => {
  const cases: Array<[string, string]> = [
    ['front.png', 'image/png'],
    ['FRONT.PNG', 'image/png'],
    ['photo.jpg', 'image/jpeg'],
    ['photo.JPEG', 'image/jpeg'],
    ['render.webp', 'image/webp'],
    ['RENDER.WEBP', 'image/webp'],
    ['flat.svg', 'image/svg+xml'],
    ['FLAT.SVG', 'image/svg+xml'],
    ['spec.pdf', 'application/pdf'],
    ['SPEC.PDF', 'application/pdf'],
    ['pattern.ai', 'application/postscript'],
    ['PATTERN.EPS', 'application/postscript'],
    ['mockup.psd', 'image/vnd.adobe.photoshop'],
    ['MOCKUP.PSD', 'image/vnd.adobe.photoshop'],
    ['scan.tif', 'image/tiff'],
    ['SCAN.TIFF', 'image/tiff'],
  ];

  for (const [name, expected] of cases) {
    assert.equal(resolveUploadMimeType({ name, type: '' }), expected, `expected ${name} -> ${expected}`);
  }
});

test('resolveUploadMimeType falls back to application/octet-stream for unknown extensions', () => {
  assert.equal(resolveUploadMimeType({ name: 'embroidery.dst', type: '' }), 'application/octet-stream');
  assert.equal(resolveUploadMimeType({ name: 'README', type: '' }), 'application/octet-stream');
});
