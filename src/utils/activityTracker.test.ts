import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createEmptyActivitySnapshot,
  formatActivityContextForModel,
  pushInteractionEvent,
  updateTypingActivity,
} from './activityTracker.ts';

test('activityTracker records events, typing state, and formats Arabic context cleanly', () => {
  let snap = createEmptyActivitySnapshot();
  snap = pushInteractionEvent(snap, 'click', 'ضغط زر إرسال فيديو', 1000);
  snap = updateTypingActivity(snap, 'مرحبا نواة', 2000);
  const ctx = formatActivityContextForModel(snap, 3000);
  assert.ok(ctx.includes('يكتب رسالة (10 حرفاً)'));
  assert.ok(ctx.includes('ضغط زر إرسال فيديو'));
});
