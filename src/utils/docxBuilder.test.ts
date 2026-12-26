import assert from 'node:assert/strict';
import test from 'node:test';
import JSZip from 'jszip';
import { buildDocxArchiveBlob } from './docxBuilder.ts';

test('buildDocxArchiveBlob generates valid OOXML docx package with RTL Arabic paragraphs', async () => {
  const blob = await buildDocxArchiveBlob('تقرير نواة', 'مرحباً بكم في <نواة>\nسطر ثانٍ');
  assert.ok(blob.size > 0);
  const buf = await blob.arrayBuffer();
  const loaded = await JSZip.loadAsync(buf);

  assert.ok(loaded.file('[Content_Types].xml'));
  assert.ok(loaded.file('_rels/.rels'));
  const docFile = loaded.file('word/document.xml');
  assert.ok(docFile);

  const xml = await docFile!.async('string');
  assert.ok(xml.includes('<w:bidi/>'));
  assert.ok(xml.includes('&lt;نواة&gt;'));
  assert.ok(xml.includes('تقرير نواة'));
});
