import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAndroidActionSignature,
  buildSkydiveSmartSystemRules,
  buildStopReasonSummaryAr,
  evaluateAutonomousStop,
  isSingleStepAndroidGoal,
  recordExecutedAndroidAction,
} from '../../server/skydiveSmartStop.ts';

test('buildAndroidActionSignature normalizes jittered coordinates and casing', () => {
  const sig1 = buildAndroidActionSignature({ action: 'tap', x: 101, y: 204 });
  const sig2 = buildAndroidActionSignature({ action: 'TAP', x: 105, y: 199 });
  assert.equal(sig1, sig2);

  const textSig1 = buildAndroidActionSignature({ action: 'tap_text', text: ' Update ' });
  const textSig2 = buildAndroidActionSignature({ action: 'tap_text', text: 'update' });
  assert.equal(textSig1, textSig2);
});

test('isSingleStepAndroidGoal distinguishes single actions from multi-step workflows', () => {
  assert.equal(isSingleStepAndroidGoal('افتح يوتيوب'), true);
  assert.equal(isSingleStepAndroidGoal('ارجع للخلف'), true);
  assert.equal(isSingleStepAndroidGoal('انزل تحت'), true);
  assert.equal(isSingleStepAndroidGoal('اضغط موافق'), true);

  assert.equal(isSingleStepAndroidGoal('افتح يوتيوب وابحث عن قران'), false);
  assert.equal(isSingleStepAndroidGoal('حدّث تطبيق واتساب في بلاي ستور'), false);
  assert.equal(isSingleStepAndroidGoal('ثبت لعبة ماينكرافت'), false);
  assert.equal(isSingleStepAndroidGoal('افتح واتساب ثم أرسل مرحبا'), false);
});

test('evaluateAutonomousStop stops immediately when single-step goal succeeds', () => {
  const history = [
    recordExecutedAndroidAction({ action: 'launch', packageName: 'com.google.android.youtube' }, { ok: true }),
  ];
  const decision = evaluateAutonomousStop({
    prompt: 'افتح يوتيوب',
    isSkydive: true,
    history,
    nextCalls: [{ name: 'android_autoclick', args: { action: 'scroll_down' } }],
    round: 0,
    maxRounds: 7,
  });
  assert.equal(decision.stop, true);
  assert.equal(decision.reason, 'single_shot_completed');
  assert.ok(buildStopReasonSummaryAr(decision.reason).includes('توقفت فوراً'));
});

test('evaluateAutonomousStop allows read-only screen check after single-step success', () => {
  const history = [
    recordExecutedAndroidAction({ action: 'tap_text', text: 'تحديث' }, { ok: true }),
  ];
  const decision = evaluateAutonomousStop({
    prompt: 'اضغط تحديث',
    isSkydive: true,
    history,
    nextCalls: [{ name: 'android_autoclick', args: { action: 'read_screen' } }],
    round: 0,
    maxRounds: 7,
  });
  assert.equal(decision.stop, false);
});

test('evaluateAutonomousStop stops duplicate succeeded action even on multi-step goal', () => {
  const history = [
    recordExecutedAndroidAction({ action: 'open_url', url: 'market://details?id=com.whatsapp' }, { ok: true }),
    recordExecutedAndroidAction({ action: 'tap_text', text: 'تحديث' }, { ok: true }),
  ];
  const decision = evaluateAutonomousStop({
    prompt: 'حدّث واتساب في بلاي ستور',
    isSkydive: true,
    history,
    nextCalls: [{ name: 'android_autoclick', args: { action: 'tap_text', text: 'تحديث' } }],
    round: 1,
    maxRounds: 7,
  });
  assert.equal(decision.stop, true);
  assert.equal(decision.reason, 'duplicate_succeeded_action');
});

test('evaluateAutonomousStop stops after two consecutive failures', () => {
  const history = [
    recordExecutedAndroidAction({ action: 'tap', x: 50, y: 50 }, { ok: false }),
    recordExecutedAndroidAction({ action: 'tap', x: 100, y: 100 }, { ok: false }),
  ];
  const decision = evaluateAutonomousStop({
    prompt: 'حدّث واتساب في بلاي ستور',
    isSkydive: true,
    history,
    nextCalls: [{ name: 'android_autoclick', args: { action: 'tap', x: 200, y: 200 } }],
    round: 2,
    maxRounds: 7,
  });
  assert.equal(decision.stop, true);
  assert.equal(decision.reason, 'consecutive_failures');
});

test('evaluateAutonomousStop blocks stray navigation after interaction succeeded in Skydive', () => {
  const history = [
    recordExecutedAndroidAction({ action: 'launch', packageName: 'com.whatsapp' }, { ok: true }),
    recordExecutedAndroidAction({ action: 'tap_text', text: 'إرسال' }, { ok: true }),
  ];
  const decision = evaluateAutonomousStop({
    prompt: 'افتح واتساب وأرسل مرحبا',
    isSkydive: true,
    history,
    nextCalls: [{ name: 'android_autoclick', args: { action: 'launch', packageName: 'com.instagram.android' } }],
    round: 2,
    maxRounds: 7,
  });
  assert.equal(decision.stop, true);
  assert.equal(decision.reason, 'skydive_extra_navigation_blocked');
});

test('buildSkydiveSmartSystemRules includes Skydive stop-immediately guidance', () => {
  const rules = buildSkydiveSmartSystemRules(true);
  assert.ok(rules.includes('توقفي فوراً'));
  assert.ok(rules.includes('سكاي دايف'));
});

test('detectSingleSkydiveIntent isolates exact single actions without breaking multi-step or search commands', async () => {
  const mod = await import('../../server/skydiveSmartStop.ts');
  assert.equal(mod.detectSingleSkydiveIntent('اضغطي على هذا الزر'), 'tap');
  assert.equal(mod.detectSingleSkydiveIntent('اضغط على زر داكن'), 'tap');
  assert.equal(mod.detectSingleSkydiveIntent('افتحي يوتيوب'), 'open');
  assert.equal(mod.detectSingleSkydiveIntent('شغلي الكاميرا'), 'tap_or_open');
  assert.equal(mod.detectSingleSkydiveIntent('انزلي تحت'), 'scroll');
  assert.equal(mod.detectSingleSkydiveIntent('ارجعي للخلف'), 'nav');
  assert.equal(mod.detectSingleSkydiveIntent('اكتبي مرحبا'), 'type');
  assert.equal(mod.detectSingleSkydiveIntent('اضغطي على زر البحث'), 'tap');

  // Multi-step and search requests must stay unrestricted (null)
  assert.equal(mod.detectSingleSkydiveIntent('ابحثي عن قطة'), null);
  assert.equal(mod.detectSingleSkydiveIntent('افتحي يوتيوب ابحثي عن قطة'), null);
  assert.equal(mod.detectSingleSkydiveIntent('افتحي الإعدادات اضغطي على الواي فاي'), null);
  assert.equal(mod.detectSingleSkydiveIntent('اضغطي على هذا الزر ثم انزلي'), null);
  assert.equal(mod.detectSingleSkydiveIntent('حدثي تطبيق واتساب'), null);

  // Matching rules
  assert.equal(mod.doesActionFulfillSingleIntent('tap', 'tap'), true);
  assert.equal(mod.doesActionFulfillSingleIntent('tap', 'scroll_down'), false);
  assert.equal(mod.doesActionFulfillSingleIntent('tap', 'launch'), false);
  assert.equal(mod.doesActionFulfillSingleIntent('open', 'launch'), true);
  assert.equal(mod.doesActionFulfillSingleIntent('scroll', 'scroll_down'), true);
  assert.equal(mod.doesActionFulfillSingleIntent('tap_or_open', 'launch'), true);
  assert.equal(mod.doesActionFulfillSingleIntent('tap_or_open', 'tap'), true);
});
