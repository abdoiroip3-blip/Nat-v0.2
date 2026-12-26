import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLiveContextBlock,
  formatAwayDurationArabic,
  getDayPartArabic,
  getRealTimeSnapshot,
  type ActivityEvent,
} from './contextAwareness';
import { createConversation } from './conversations';

test('getDayPartArabic and getRealTimeSnapshot accurately classify real local clock', () => {
  assert.equal(getDayPartArabic(5), 'فجراً');
  assert.equal(getDayPartArabic(9), 'صباحاً');
  assert.equal(getDayPartArabic(13), 'ظهراً');
  assert.equal(getDayPartArabic(16), 'عصراً');
  assert.equal(getDayPartArabic(20), 'مساءً');
  assert.equal(getDayPartArabic(23), 'ليلاً');

  const date = new Date(2026, 11, 11, 14, 25, 0);
  const snap = getRealTimeSnapshot(date);
  assert.equal(snap.hour, 14);
  assert.equal(snap.minute, 25);
  assert.equal(snap.dayPart, 'ظهراً');
  assert.ok(snap.formattedTime.length > 0);
  assert.ok(snap.formattedDate.length > 0);
});

test('formatAwayDurationArabic renders Arabic durations readably', () => {
  assert.equal(formatAwayDurationArabic(300), '');
  assert.equal(formatAwayDurationArabic(4_000), '4 ثوانٍ');
  assert.equal(formatAwayDurationArabic(25_000), '25 ثانية');
  assert.equal(formatAwayDurationArabic(65_000), 'دقيقة واحدة');
  assert.equal(formatAwayDurationArabic(185_000), '3 دقائق');
  assert.equal(formatAwayDurationArabic(2 * 3600_000), 'ساعتين');
});

test('buildLiveContextBlock includes live clock, pinned/hidden/locked conversation status, and activity events', () => {
  const snap = getRealTimeSnapshot(new Date(2026, 11, 11, 10, 15, 0));
  const pinnedConv = {
    ...createConversation([]),
    title: 'المثبتة المهمة',
    isPinned: true,
  };
  const hiddenConv = {
    ...createConversation([]),
    title: 'السرية',
    isHidden: true,
  };
  const lockedConv = {
    ...createConversation([]),
    title: 'المقفلة',
    isLocked: true,
    lockHash: 'v1$salt$hash',
  };
  const events: ActivityEvent[] = [
    {
      id: '1',
      type: 'app_backgrounded',
      timestamp: snap.timestamp - 120_000,
      label: 'وضعت التطبيق في الخلفية',
    },
    {
      id: '2',
      type: 'locked_conversation',
      timestamp: snap.timestamp,
      label: 'قفلت محادثة «المقفلة» برمز سري',
    },
  ];
  const block = buildLiveContextBlock(snap, events, {
    mode: 'chat',
    conversationTitle: 'مشروع نواة',
    isForeground: true,
    conversations: [pinnedConv, hiddenConv, lockedConv],
  });
  assert.ok(block.includes('الوقت الفعلي الحالي لدى المستخدم'));
  assert.ok(block.includes('مشروع نواة'));
  assert.ok(block.includes('المثبتة المهمة'));
  assert.ok(block.includes('السرية'));
  assert.ok(block.includes('المحادثات المقفلة برمز حماية'));
});
