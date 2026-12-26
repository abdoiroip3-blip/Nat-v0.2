import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeDatasetSummary,
  parseTabularDataInput,
  serializeDatasetToCsv,
  wrapHtmlWithNawaBridge,
} from './commandEngine';

test('wrapHtmlWithNawaBridge wraps partial fragment and injects window.nawaBridge', () => {
  const html = wrapHtmlWithNawaBridge('<div><h1>لعبة سريعة</h1><button id="go">ابدأ</button></div>', 'app-123');
  assert.match(html, /<!doctype html>/i);
  assert.match(html, /window\.nawaBridge/);
  assert.match(html, /"app-123"/);
  assert.match(html, /<button id="go">ابدأ<\/button>/);
});

test('wrapHtmlWithNawaBridge injects bridge before closing body of full HTML document', () => {
  const doc = '<!doctype html><html><body><canvas id="c"></canvas></body></html>';
  const wrapped = wrapHtmlWithNawaBridge(doc, 'game-7');
  assert.ok(wrapped.indexOf('data-nawa-bridge="true"') < wrapped.indexOf('</body>'));
  assert.match(wrapped, /"game-7"/);
});

test('parseTabularDataInput parses CSV and JSON datasets with numeric coercion', () => {
  const csvResult = parseTabularDataInput('المنتج,السعر,الكمية\nهاتف,2400,3\nحاسوب,5200,2');
  assert.deepEqual(csvResult.columns, ['المنتج', 'السعر', 'الكمية']);
  assert.equal(csvResult.rows.length, 2);
  assert.equal(csvResult.rows[0]['السعر'], 2400);
  assert.equal(csvResult.rows[1]['الكمية'], 2);

  const jsonResult = parseTabularDataInput('[{"city":"الرياض","sales":120},{"city":"جدة","sales":95}]');
  assert.deepEqual(jsonResult.columns, ['city', 'sales']);
  assert.equal(jsonResult.rows[1].city, 'جدة');
  assert.equal(jsonResult.rows[1].sales, 95);
});

test('computeDatasetSummary computes sum, avg, min, max and suggests chart keys', () => {
  const columns = ['الشهر', 'المبيعات'];
  const rows = [
    { الشهر: 'يناير', المبيعات: 100 },
    { الشهر: 'فبراير', المبيعات: 200 },
    { الشهر: 'مارس', المبيعات: 150 },
  ];
  const summary = computeDatasetSummary(columns, rows);
  assert.equal(summary.rowCount, 3);
  assert.equal(summary.columnCount, 2);
  assert.equal(summary.numericStats.length, 1);
  assert.equal(summary.numericStats[0].sum, 450);
  assert.equal(summary.numericStats[0].avg, 150);
  assert.equal(summary.numericStats[0].min, 100);
  assert.equal(summary.numericStats[0].max, 200);
  assert.deepEqual(summary.suggestedChart, { labelKey: 'الشهر', valueKey: 'المبيعات' });
});

test('serializeDatasetToCsv outputs UTF-8 BOM CSV with proper quoting', () => {
  const csv = serializeDatasetToCsv(['الاسم', 'ملاحظة'], [
    { الاسم: 'أحمد', ملاحظة: 'جيد, وممتاز' },
  ]);
  assert.ok(csv.startsWith('\uFEFFالاسم,ملاحظة\n'));
  assert.match(csv, /أحمد,"جيد, وممتاز"/);
});

test('wrapHtmlWithNawaBridge includes live DOM inspector and element patching actions', () => {
  const wrapped = wrapHtmlWithNawaBridge('<!doctype html><html><body><h1>صفحة</h1></body></html>', 'web-test');
  assert.match(wrapped, /toggle_inspector/);
  assert.match(wrapped, /patch_element/);
  assert.match(wrapped, /get_snapshot_html/);
});

