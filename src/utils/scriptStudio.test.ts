import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildLocalScriptFromTemplate,
  convertContentToFormatBlob,
  ensureFilenameWithExtension,
  escapeRtfText,
  normalizeFileExtension,
  SCRIPT_FORMAT_CATALOG,
} from './scriptStudio.ts';

test('normalizeFileExtension maps aliases and strips dots cleanly', () => {
  assert.equal(normalizeFileExtension('.Python'), 'py');
  assert.equal(normalizeFileExtension('javascript'), 'js');
  assert.equal(normalizeFileExtension('word'), 'docx');
  assert.equal(normalizeFileExtension('.srt'), 'srt');
});

test('ensureFilenameWithExtension produces clean filenames with target extension', () => {
  assert.equal(ensureFilenameWithExtension('تقرير المشروع.txt', 'docx'), 'تقرير_المشروع.docx');
  assert.equal(ensureFilenameWithExtension('bad/name*?.py', 'json'), 'bad-name.json');
});

test('escapeRtfText encodes Arabic characters using Unicode RTF escapes', () => {
  const rtf = escapeRtfText('مرحبا');
  assert.ok(rtf.startsWith('{\\rtf1'));
  assert.ok(rtf.includes('\\u1605?'));
});

test('SCRIPT_FORMAT_CATALOG covers scripts, data, subtitles, docx, pdf, and zip', () => {
  const exts = new Set(SCRIPT_FORMAT_CATALOG.map((f) => f.ext));
  for (const required of ['py', 'js', 'ts', 'sh', 'sql', 'html', 'json', 'csv', 'srt', 'md', 'txt', 'rtf', 'docx', 'pdf', 'zip']) {
    assert.ok(exts.has(required), `Missing format: ${required}`);
  }
});

test('convertContentToFormatBlob produces real blobs for docx, pdf, zip, html, rtf, and py', async () => {
  const sample = 'مرحباً من نواة\nprint("hello")';
  const formats = ['py', 'html', 'rtf', 'csv', 'docx', 'pdf', 'zip'];
  for (const fmt of formats) {
    const res = await convertContentToFormatBlob(sample, 'sample_file', fmt);
    assert.equal(res.filename, `sample_file.${fmt}`);
    assert.ok(res.blob.size > 0, `Expected non-empty blob for ${fmt}`);
  }
});

test('buildLocalScriptFromTemplate generates valid code for requested format', () => {
  const py = buildLocalScriptFromTemplate('حاسبة بسيطة', 'py');
  assert.equal(py.format, 'py');
  assert.ok(py.filename.endsWith('.py'));
  assert.ok(py.content.includes('def main()'));

  const srt = buildLocalScriptFromTemplate('مقدمة الدرس', 'srt');
  assert.equal(srt.format, 'srt');
  assert.ok(srt.content.includes('00:00:00,000 -->'));
});
