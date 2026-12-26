import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MULTI_REPLY_DELIMITER,
  computeReplyTypingDelayMs,
  parseOptionalMultiReplies,
} from './multiReply.ts';

test('parseOptionalMultiReplies never forces splitting single replies', () => {
  assert.deepEqual(parseOptionalMultiReplies(''), []);
  assert.deepEqual(parseOptionalMultiReplies('   '), []);
  assert.deepEqual(
    parseOptionalMultiReplies('رد واحد طبيعي تماماً'),
    ['رد واحد طبيعي تماماً']
  );
});

test('parseOptionalMultiReplies splits on delimiter and caps bubbles without dropping text', () => {
  const input = `الأول ${MULTI_REPLY_DELIMITER} الثاني ${MULTI_REPLY_DELIMITER} ${MULTI_REPLY_DELIMITER} الثالث`;
  assert.deepEqual(parseOptionalMultiReplies(input), ['الأول', 'الثاني', 'الثالث']);

  const many = Array.from({ length: 8 }, (_, i) => `رسالة ${i + 1}`).join(MULTI_REPLY_DELIMITER);
  const capped = parseOptionalMultiReplies(many, 6);
  assert.equal(capped.length, 6);
  assert.equal(capped[0], 'رسالة 1');
  assert.ok(capped[5].includes('رسالة 6'));
  assert.ok(capped[5].includes('رسالة 7'));
  assert.ok(capped[5].includes('رسالة 8'));
});

test('computeReplyTypingDelayMs returns 0 for first bubble and bounded pause afterwards', () => {
  assert.equal(computeReplyTypingDelayMs('مرحباً', 0), 0);
  const shortDelay = computeReplyTypingDelayMs('أهلاً', 1);
  const longDelay = computeReplyTypingDelayMs('أ'.repeat(500), 2);
  assert.ok(shortDelay >= 350 && shortDelay <= 1100);
  assert.equal(longDelay, 1100);
});
