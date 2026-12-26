import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_AUTOMATION_RULES,
  evaluateAutomationRules,
  formatTelemetryContextForModel,
  isTimeInWindow,
  type AutomationRule,
  type DeviceTelemetrySnapshot,
} from './smartAutomator.ts';

const TEST_RULES: AutomationRule[] = [
  {
    id: 'rule-bedtime-dark',
    name: 'الوضع الداكن ليلاً',
    enabled: true,
    triggerType: 'time_window',
    timeStart: '22:30',
    timeEnd: '06:00',
    action: 'set_theme_dark',
    message: 'تم تفعيل الوضع الداكن تلقائياً.',
    cooldownMinutes: 120,
  },
  {
    id: 'rule-rest-reminder',
    name: 'تذكير استراحة',
    enabled: true,
    triggerType: 'session_minutes',
    minutes: 45,
    action: 'notify',
    message: 'خذ استراحة قصيرة.',
    cooldownMinutes: 60,
    lastTriggeredAt: undefined,
  },
  {
    id: 'rule-low-battery',
    name: 'تنبيه البطارية',
    enabled: true,
    triggerType: 'battery_below',
    batteryThreshold: 20,
    action: 'notify',
    message: 'البطارية منخفضة.',
    cooldownMinutes: 45,
    lastTriggeredAt: undefined,
  },
];

test('DEFAULT_AUTOMATION_RULES starts empty with zero canned templates', () => {
  assert.equal(Array.isArray(DEFAULT_AUTOMATION_RULES), true);
  assert.equal(DEFAULT_AUTOMATION_RULES.length, 0);
});

test('isTimeInWindow handles daytime and overnight windows accurately', () => {
  assert.equal(isTimeInWindow(14, 0, '09:00', '17:00'), true);
  assert.equal(isTimeInWindow(18, 0, '09:00', '17:00'), false);
  // Overnight window: 22:30 -> 06:00
  assert.equal(isTimeInWindow(23, 15, '22:30', '06:00'), true);
  assert.equal(isTimeInWindow(3, 0, '22:30', '06:00'), true);
  assert.equal(isTimeInWindow(6, 0, '22:30', '06:00'), false);
  assert.equal(isTimeInWindow(12, 0, '22:30', '06:00'), false);
});

test('evaluateAutomationRules respects charging state, cooldown, and enabled flag', () => {
  const now = 1_700_000_000_000;
  const lowBatterySnapshot: DeviceTelemetrySnapshot = {
    hour: 23,
    minute: 0,
    timeLabel: '23:00',
    batteryLevel: 15,
    batteryCharging: false,
    batterySupported: true,
    sessionMinutes: 50,
    idleMinutes: 2,
    isOnline: true,
  };

  const fired = evaluateAutomationRules(TEST_RULES, lowBatterySnapshot, now);
  assert.deepEqual(
    fired.map((r) => r.id),
    ['rule-bedtime-dark', 'rule-rest-reminder', 'rule-low-battery']
  );

  // Charging prevents low-battery alert
  const chargingSnapshot = { ...lowBatterySnapshot, batteryCharging: true };
  const firedWhileCharging = evaluateAutomationRules(TEST_RULES, chargingSnapshot, now);
  assert.equal(
    firedWhileCharging.some((r) => r.id === 'rule-low-battery'),
    false
  );

  // Cooldown suppresses repeated triggers
  const cooledDown: AutomationRule[] = TEST_RULES.map((r) => ({
    ...r,
    lastTriggeredAt: now - 60_000,
  }));
  assert.equal(evaluateAutomationRules(cooledDown, lowBatterySnapshot, now).length, 0);

  const ctx = formatTelemetryContextForModel(lowBatterySnapshot, TEST_RULES);
  assert.ok(ctx.includes('15%'));
  assert.ok(ctx.includes('23:00'));
});
