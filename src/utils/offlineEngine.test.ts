import test from 'node:test';
import assert from 'node:assert/strict';
import {
  findStrictTaughtOfflineReply,
  tryEvaluateMath,
} from './offlineEngine';
import { upsertMemoryEntry } from './memoryEngine';

test('tryEvaluateMath calculates arithmetic expressions safely', () => {
  assert.equal(tryEvaluateMath('25 * 4'), 100);
  assert.equal(tryEvaluateMath('احسب 100 + 250 / 2'), 225);
  assert.equal(tryEvaluateMath('كم ١٢ × ٣؟'), 36);
  assert.equal(tryEvaluateMath('مرحبا كيف حالك'), null);
});

test('findStrictTaughtOfflineReply returns only explicit user-taught entries or exact math (no canned replies)', () => {
  let entries = upsertMemoryEntry([], 'سلام', 'يا هلا والله ومسهلا!', 'taught');
  entries = upsertMemoryEntry(entries, 'أهلاً', 'مرحباً بك', 'chat');

  const taughtMatch = findStrictTaughtOfflineReply('سلام', entries);
  assert.equal(taughtMatch?.text, 'يا هلا والله ومسهلا!');
  assert.equal(taughtMatch?.matchedKey, 'سلام');

  // Non-taught (source: 'chat') entries must NOT generate robotic canned echoes
  const nonTaught = findStrictTaughtOfflineReply('أهلاً', entries);
  assert.equal(nonTaught, null);

  // Unknown prompts must return null instead of canned fallback replies
  const unknown = findStrictTaughtOfflineReply('كيف الطقس اليوم؟', entries);
  assert.equal(unknown, null);

  // Exact arithmetic returns deterministic result
  const mathReply = findStrictTaughtOfflineReply('كم 15 + 30', entries);
  assert.equal(mathReply?.text, '45');
});
