import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compileLiteralSkydivePlan,
  sanitizeInstalledApps,
  sanitizeScreenMap,
  splitExplicitLiteralClauses,
  validateSkydivePlan,
} from '../../server/skydiveCommandEngine.ts';

const sampleMap = sanitizeScreenMap({
  appPackage: 'com.example.settings',
  appLabel: 'الإعدادات',
  elements: [
    { id: 'E1', kind: 'button', label: 'بحث', clickable: true },
    { id: 'E2', kind: 'input', label: 'مربع البحث', hint: 'ابحث هنا', editable: true, focused: true },
    { id: 'E3', kind: 'button', label: 'حفظ', clickable: true },
    { id: 'E4', kind: 'button', label: 'مزيد من الخيارات', clickable: true },
    { id: 'E5', kind: 'button', label: 'مزيد من الخيارات', clickable: true },
  ],
});

const sampleApps = sanitizeInstalledApps([
  { label: 'يوتيوب', packageName: 'com.google.android.youtube' },
  { label: 'واتساب', packageName: 'com.whatsapp' },
]);

test('compileLiteralSkydivePlan resolves exact single element press deterministically without coordinates', () => {
  const res = compileLiteralSkydivePlan({
    message: 'اضغط على حفظ',
    screenMap: sampleMap,
    installedApps: sampleApps,
  });
  assert.equal(res.status, 'ready');
  assert.deepEqual(res.plan, [{ op: 'PRESS_NODE', targetId: 'E3', label: 'حفظ' }]);
  assert.deepEqual(res.remainingClauses, []);
});

test('compileLiteralSkydivePlan refuses to guess when multiple elements share the same label', () => {
  const res = compileLiteralSkydivePlan({
    message: 'اضغط على مزيد من الخيارات',
    screenMap: sampleMap,
    installedApps: sampleApps,
  });
  assert.equal(res.status, 'ambiguous');
  assert.equal(res.plan.length, 0);
  assert.equal(res.candidates?.length, 2);
});

test('compileLiteralSkydivePlan stops honestly when target element is absent from Screen-Map', () => {
  const res = compileLiteralSkydivePlan({
    message: 'اضغط على حذف الكل',
    screenMap: sampleMap,
    installedApps: sampleApps,
  });
  assert.equal(res.status, 'not_found');
  assert.equal(res.plan.length, 0);
});

test('compileLiteralSkydivePlan blocks negated commands, stop words, and questions', () => {
  for (const prompt of ['لا تضغط على حفظ', 'لا تفتح يوتيوب', 'توقف', 'وش هذا؟']) {
    const res = compileLiteralSkydivePlan({
      message: prompt,
      screenMap: sampleMap,
      installedApps: sampleApps,
    });
    assert.equal(res.status, 'no_op');
    assert.equal(res.plan[0]?.op, 'NO_OP');
  }
});

test('compileLiteralSkydivePlan splits explicit multi-clause commands and executes ONLY the first clause now', () => {
  assert.deepEqual(splitExplicitLiteralClauses('افتح يوتيوب ثم انزل تحت'), ['افتح يوتيوب', 'انزل تحت']);
  const res = compileLiteralSkydivePlan({
    message: 'افتح يوتيوب ثم انزل تحت',
    screenMap: sampleMap,
    installedApps: sampleApps,
  });
  assert.equal(res.status, 'ready');
  assert.deepEqual(res.plan, [{ op: 'OPEN_APP', packageName: 'com.google.android.youtube', label: 'يوتيوب' }]);
  assert.deepEqual(res.remainingClauses, ['انزل تحت']);
});

test('compileLiteralSkydivePlan types exact text into focused editable node only', () => {
  const res = compileLiteralSkydivePlan({
    message: 'اكتب مرحبا بك!',
    screenMap: sampleMap,
    installedApps: sampleApps,
  });
  assert.equal(res.status, 'ready');
  assert.deepEqual(res.plan, [{ op: 'SET_TEXT', targetId: 'E2', text: 'مرحبا بك!' }]);
});

test('compileLiteralSkydivePlan supports explicit system and scroll commands', () => {
  assert.deepEqual(
    compileLiteralSkydivePlan({ message: 'رجوع', screenMap: sampleMap, installedApps: sampleApps }).plan,
    [{ op: 'SYSTEM_ACTION', name: 'back' }]
  );
  assert.deepEqual(
    compileLiteralSkydivePlan({ message: 'انزل تحت', screenMap: sampleMap, installedApps: sampleApps }).plan,
    [{ op: 'SCROLL_DIR', direction: 'down' }]
  );
});

test('validateSkydivePlan rejects coordinates, fabricated element IDs, uninstalled apps, and unrequested ops', () => {
  const bad = validateSkydivePlan({
    message: 'اضغط على زر الحفظ',
    screenMap: sampleMap,
    installedApps: sampleApps,
    proposedSteps: [
      { op: 'PRESS_NODE', targetId: 'E3', xNorm: 500, yNorm: 500 },
      { op: 'PRESS_NODE', targetId: 'E999' },
      { op: 'SCROLL_DIR', direction: 'down' },
      { op: 'OPEN_APP', packageName: 'com.fake.app' },
      { op: 'SET_TEXT', targetId: 'E2', text: 'unasked' },
    ],
  });
  assert.equal(bad.status, 'not_found');
  assert.equal(bad.plan.length, 0);

  const good = validateSkydivePlan({
    message: 'اضغط على زر الحفظ',
    screenMap: sampleMap,
    installedApps: sampleApps,
    proposedSteps: [
      { op: 'SCROLL_DIR', direction: 'down' },
      { op: 'PRESS_NODE', targetId: 'E3' },
      { op: 'SYSTEM_ACTION', name: 'home' },
    ],
  });
  assert.equal(good.status, 'ready');
  assert.deepEqual(good.plan, [{ op: 'PRESS_NODE', targetId: 'E3', label: 'حفظ' }]);
});
