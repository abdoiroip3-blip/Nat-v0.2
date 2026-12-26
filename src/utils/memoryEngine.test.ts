import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeArabicText,
  upsertMemoryEntry,
  findMemoryMatches,
  parseTeachCommand,
  detectWebLearnPrefix,
  buildSystemInstruction,
  parseWebLearningResponse,
  toMemoryDictionary,
  type MemoryEntry,
} from './memoryEngine';

test('normalizeArabicText strips diacritics, normalizes alef/teh/yeh, and cleans punctuation', () => {
  assert.equal(normalizeArabicText('السَّلَامُ عَلَيْكُمْ!'), 'السلام عليكم');
  assert.equal(normalizeArabicText('أهلاً وسهلاً، كيف حالكَ؟'), 'اهلا وسهلا كيف حالك');
  assert.equal(normalizeArabicText('مَكْتَبَةُ القِرَاءَةِ'), 'مكتبه القراءه');
});

test('upsertMemoryEntry stores and updates normalized pairs and produces dictionary', () => {
  let entries: MemoryEntry[] = [];
  entries = upsertMemoryEntry(entries, 'سلام', 'السلام عليكم', 'chat');
  assert.equal(entries.length, 1);
  assert.deepEqual(toMemoryDictionary(entries), { 'سلام': 'السلام عليكم' });

  // Updating with normalized equivalent replaces value
  entries = upsertMemoryEntry(entries, 'سَلام', 'وعليكم السلام يا أهلاً', 'taught');
  assert.equal(entries.length, 1);
  assert.equal(entries[0].value, 'وعليكم السلام يا أهلاً');
  assert.equal(entries[0].source, 'taught');
});

test('findMemoryMatches recalls exact match and generalizes via substring and similarity', () => {
  let entries: MemoryEntry[] = [];
  entries = upsertMemoryEntry(entries, 'سلام', 'السلام عليكم', 'taught');
  entries = upsertMemoryEntry(entries, 'ما اسمك', 'أنا نواة مساعدك الشخصي', 'taught');

  const exact = findMemoryMatches('سلام', entries);
  assert.equal(exact.exactMatch?.value, 'السلام عليكم');
  assert.equal(exact.hints[0].matchType, 'exact');
  assert.equal(exact.hints[0].score, 1);

  const sub = findMemoryMatches('سلام عليكم يا صديقي', entries);
  assert.equal(sub.exactMatch, null);
  assert.ok(sub.hints.length >= 1);
  assert.equal(sub.hints[0].matchType, 'substring');
  assert.equal(sub.hints[0].entry.key, 'سلام');

  const sim = findMemoryMatches('ما هو اسمك؟', entries);
  assert.ok(sim.hints.some((h) => h.entry.key === 'ما اسمك'));
});

test('parseTeachCommand parses Arabic teaching and correction patterns', () => {
  assert.deepEqual(parseTeachCommand('تعلم: مرحبا -> أهلاً بك يا صديقي'), {
    key: 'مرحبا',
    value: 'أهلاً بك يا صديقي',
  });
  assert.deepEqual(parseTeachCommand('صحح: كيف الحال = تمام الحمد لله'), {
    key: 'كيف الحال',
    value: 'تمام الحمد لله',
  });
  assert.deepEqual(parseTeachCommand('إذا قلت صباح الخير قل صباح النور والسرور'), {
    key: 'صباح الخير',
    value: 'صباح النور والسرور',
  });
  assert.equal(parseTeachCommand('مرحبا كيف الطقس اليوم؟'), null);
});

test('detectWebLearnPrefix detects explicit web commands and URLs', () => {
  assert.deepEqual(detectWebLearnPrefix('تعلم من الويب: الحوسبة الكمية'), {
    isWebIntent: true,
    query: 'الحوسبة الكمية',
  });
  assert.deepEqual(detectWebLearnPrefix('لخص https://example.com/article'), {
    isWebIntent: true,
    query: 'لخص https://example.com/article',
  });
  assert.deepEqual(detectWebLearnPrefix('سلام'), {
    isWebIntent: false,
    query: 'سلام',
  });
});

test('buildSystemInstruction includes mandatory dynamic personality directive, user capability, and cross-conversation context', () => {
  const entries = upsertMemoryEntry([], 'سلام', 'هلا والله!', 'taught');
  const match = findMemoryMatches('سلام', entries);
  const instruction = buildSystemInstruction(
    entries,
    match,
    '[محادثة: تعارف]\nالمستخدم: اسمي سارة'
  );

  assert.ok(
    instruction.includes(
      'Your personality and response style are not fixed. You must derive your way of speaking from the learned memory stored in localStorage. Prioritize learned responses over generic ones. If a learned response exists for the input, use it as the primary basis for your reply.'
    )
  );
  assert.ok(instruction.includes('"سلام" => "هلا والله!"'));
  assert.ok(instruction.includes('اسمي سارة'));
  assert.ok(instruction.includes('نفّذ أي طلب أو أمر'));
});

test('parseWebLearningResponse extracts summary and learned concept pairs cleanly', () => {
  const raw = `الحوسبة الكمية تعتمد على الكيوبت للتعامل مع حالات التراكب.

\`\`\`json
{
  "pairs": [
    { "key": "ما هي الحوسبة الكمية", "value": "تقنية حوسبة تعتمد على الكيوبت ومبادئ ميكانيكا الكم." },
    { "key": "الكيوبت", "value": "وحدة المعلومات الأساسية في الحاسوب الكمي." }
  ]
}
\`\`\``;

  const parsed = parseWebLearningResponse(raw);
  assert.ok(!parsed.summary.includes('```json'));
  assert.ok(parsed.summary.includes('الحوسبة الكمية'));
  assert.equal(parsed.pairs.length, 2);
  assert.equal(parsed.pairs[0].key, 'ما هي الحوسبة الكمية');
});

test('shouldRouteToWebLearn routes URL open/modification prompts to chat browser editor, not read-only web learn', async () => {
  const { hasBrowserEditIntent, shouldRouteToWebLearn } = await import('./memoryEngine');
  assert.equal(hasBrowserEditIntent('عدّل عنوان الصفحة في https://example.com إلى أهلاً'), true);
  assert.equal(hasBrowserEditIntent('افتح google.com'), true);
  assert.equal(hasBrowserEditIntent('ادخل en.wikipedia.org/wiki/AI'), true);
  assert.equal(shouldRouteToWebLearn('عدّل عنوان الصفحة في https://example.com إلى أهلاً', 'chat', false), false);
  assert.equal(shouldRouteToWebLearn('غيّر لون خلفية هذا الموقع https://example.com', 'web', false), false);
  assert.equal(shouldRouteToWebLearn('افتح google.com', 'chat', false), false);
  assert.equal(shouldRouteToWebLearn('افتح https://example.com', 'web', false), false);
  assert.equal(shouldRouteToWebLearn('https://example.com', 'chat', false), true);
  assert.equal(shouldRouteToWebLearn('لخص https://example.com/article', 'chat', false), true);
  assert.equal(shouldRouteToWebLearn('لخص example.com/article', 'chat', false), true);
  assert.equal(shouldRouteToWebLearn('افتح المتصفح', 'chat', false), false);
  assert.equal(shouldRouteToWebLearn('افتح المتصفح', 'web', false), false);
  assert.equal(shouldRouteToWebLearn('إفتحي المتصفح', 'chat', false), false);
  assert.equal(shouldRouteToWebLearn('إفتحي المتصفح', 'web', false), false);
  assert.equal(shouldRouteToWebLearn('إفتحي الصفحة', 'web', false), false);
  assert.equal(shouldRouteToWebLearn('إفتحي example.com واكتبي مرحبا في الخانة', 'chat', false), false);
  assert.equal(hasBrowserEditIntent('إفتحي المتصفح'), false);
  assert.equal(hasBrowserEditIntent('إعملي كذا في example.com'), true);
  assert.equal(hasBrowserEditIntent('شغل الفيديو في youtube.com'), true);
  assert.equal(shouldRouteToWebLearn('شغل هذا الفيديو في youtube.com', 'chat', false), false);
  assert.equal(shouldRouteToWebLearn('شغّل الفيديو في الموقع', 'web', false), false);
  assert.equal(shouldRouteToWebLearn('عدل على الرابط', 'web', false), false);
  assert.equal(shouldRouteToWebLearn('الحوسبة الكمية', 'web', false), true);
});
