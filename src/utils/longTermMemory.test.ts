import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildConversationDigest,
  extractMemoryTokens,
  formatLongTermMemoryBlock,
  normalizeMemoryText,
  retrieveRelevantLongTermMemories,
  upsertLongTermMemory,
  type LongTermMemoryEntry,
} from './longTermMemory.ts';

test('normalizeMemoryText normalizes Arabic variants and punctuation', () => {
  assert.equal(
    normalizeMemoryText('أحبّ البرمجة بلُغة تايب سكريبت، وإدارة الخوادم!'),
    normalizeMemoryText('احب البرمجة بلغة تايب سكريبت وادارة الخوادم')
  );
});

test('extractMemoryTokens drops short noise words and deduplicates', () => {
  const tokens = extractMemoryTokens('في من على الفيديو العربي الرائع الفيديو');
  assert.ok(tokens.includes('الفيديو'));
  assert.ok(tokens.includes('العربي'));
  assert.ok(!tokens.includes('في'));
  assert.equal(tokens.filter((t) => t === 'الفيديو').length, 1);
});

test('upsertLongTermMemory deduplicates matching content and keeps max importance', () => {
  const first = upsertLongTermMemory([], {
    kind: 'preference',
    content: 'المستخدم يفضل الردود المفصلة باللغة العربية مع أمثلة عملية',
    importance: 3,
    tags: ['style'],
  });
  assert.equal(first.length, 1);

  const second = upsertLongTermMemory(first, {
    kind: 'preference',
    content: 'المستخدم يفضل الردود المفصلة باللغة العربية مع أمثلة عملية',
    importance: 5,
    tags: ['arabic'],
  });
  assert.equal(second.length, 1);
  assert.equal(second[0].importance, 5);
  assert.ok(second[0].tags.includes('style'));
  assert.ok(second[0].tags.includes('arabic'));
});

test('upsertLongTermMemory caps total entries at 400 keeping high importance items', () => {
  let list: LongTermMemoryEntry[] = [];
  list = upsertLongTermMemory(list, {
    kind: 'instruction',
    content: 'قاعدة ذهبية دائمة رقم صفر مهمة جداً جداً لحفظ التفضيلات الأساسية',
    importance: 5,
    tags: [],
  });
  for (let i = 1; i <= 420; i++) {
    list = upsertLongTermMemory(list, {
      kind: 'fact',
      content: `معلومة اختبار رقم ${i} للتأكد من عدم تجاوز الحد الأقصى للذاكرة`,
      importance: 1,
      tags: [],
    });
  }
  assert.equal(list.length, 400);
  assert.ok(list.some((m) => m.importance === 5));
});

test('retrieveRelevantLongTermMemories ranks matching preference higher than unrelated fact', () => {
  let entries: LongTermMemoryEntry[] = [];
  entries = upsertLongTermMemory(entries, {
    kind: 'fact',
    content: 'الطقس اليوم مشمس في القاهرة',
    importance: 2,
    tags: [],
  });
  entries = upsertLongTermMemory(entries, {
    kind: 'preference',
    content: 'المستخدم يحب مونتاج الفيديو بفلتر سينمائي دافئ مع ترجمة عربية',
    importance: 4,
    tags: [],
  });

  const digest = buildConversationDigest({
    id: 'conv-1',
    title: 'مشروع الفيديو السينمائي',
    updatedAt: Date.now(),
    messages: [
      { role: 'user', text: 'عدل الفيديو بفلتر سينمائي دافئ' },
      { role: 'model', text: 'تم تطبيق الفلتر السينمائي الدافئ' },
    ],
  });
  assert.ok(digest);

  const result = retrieveRelevantLongTermMemories(
    'أريد تعديل فيديو جديد بنفس الفلتر السينمائي',
    entries,
    [digest!],
    2
  );
  assert.ok(result.memories[0].content.includes('سينمائي'));
  assert.equal(result.digests[0].conversationId, 'conv-1');

  const formatted = formatLongTermMemoryBlock(result.memories, result.digests);
  assert.ok(formatted.includes('ذاكرة نواة الطويلة الأمد'));
  assert.ok(formatted.includes('مشروع الفيديو السينمائي'));
});
