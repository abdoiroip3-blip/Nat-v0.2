import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildPdfBytesFromJpegPages,
  buildPlainTextFallbackPdfBytes,
  dataUrlToBytes,
} from './pdfBuilder.ts';

test('buildPlainTextFallbackPdfBytes emits valid PDF-1.4 header, xref, and EOF', () => {
  const bytes = buildPlainTextFallbackPdfBytes('Hello Nawa\nLine 2');
  const text = Buffer.from(bytes).toString('latin1');
  assert.ok(text.startsWith('%PDF-1.4'));
  assert.ok(text.includes('/Type /Catalog'));
  assert.ok(text.includes('xref'));
  assert.ok(text.trimEnd().endsWith('%%EOF'));
});

test('buildPdfBytesFromJpegPages embeds multi-page JPEG streams into valid PDF-1.4', () => {
  const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);
  const bytes = buildPdfBytesFromJpegPages([
    { jpegBytes: fakeJpeg, pixelWidth: 1190, pixelHeight: 1684 },
    { jpegBytes: fakeJpeg, pixelWidth: 1190, pixelHeight: 1684 },
  ]);
  const text = Buffer.from(bytes).toString('latin1');
  assert.ok(text.startsWith('%PDF-1.4'));
  assert.ok(text.includes('/Count 2'));
  assert.ok(text.includes('/Filter /DCTDecode'));
  assert.ok(text.includes('/Width 1190 /Height 1684'));
  assert.ok(text.trimEnd().endsWith('%%EOF'));
});

test('dataUrlToBytes decodes base64 data URLs cleanly', () => {
  const raw = dataUrlToBytes('data:image/jpeg;base64,AQIDBA==');
  assert.deepEqual(Array.from(raw), [1, 2, 3, 4]);
});
