import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isValidAgentId,
  escapeHtml,
  parseIncomingTrainPairs,
  mergeMemoryEntries,
} from './agentSync';
import { createMemoryEntry } from './memoryEngine';
import {
  extractAgentIdFromInput,
  extractAgentIdFromSearch,
} from './storage';

test('isValidAgentId accepts safe alphanumeric ids and rejects traversal', () => {
  assert.equal(isValidAgentId('nawa-a1b2c3d4'), true);
  assert.equal(isValidAgentId('abc'), false);
  assert.equal(isValidAgentId('../etc/passwd'), false);
  assert.equal(isValidAgentId('bad id with spaces'), false);
});

test('parseIncomingTrainPairs handles single pair, aliases, and batch pairs array', () => {
  assert.deepEqual(
    parseIncomingTrainPairs({ key: 'سلام', value: 'أهلاً بك' }),
    [{ key: 'سلام', value: 'أهلاً بك' }]
  );
  assert.deepEqual(
    parseIncomingTrainPairs({ input: 'مرحبا', output: 'مراحب' }),
    [{ key: 'مرحبا', value: 'مراحب' }]
  );
  assert.deepEqual(
    parseIncomingTrainPairs({
      pairs: [
        { key: 'س1', value: 'ج1' },
        { question: 'س2', answer: 'ج2' },
        { key: '', value: 'ignored' },
      ],
    }),
    [
      { key: 'س1', value: 'ج1' },
      { key: 'س2', value: 'ج2' },
    ]
  );
});

test('mergeMemoryEntries adds new remote entries and updates newer remote values', () => {
  const local = [
    { ...createMemoryEntry('سلام', 'السلام عليكم', 'chat'), updatedAt: 100 },
  ];
  const remote = [
    { ...createMemoryEntry('سلام', 'وعليكم السلام يا غالي', 'taught'), updatedAt: 200 },
    { ...createMemoryEntry('كيف حالك', 'بخير والحمد لله', 'taught'), updatedAt: 150 },
  ];

  const { merged, addedCount } = mergeMemoryEntries(local, remote);
  assert.equal(addedCount, 2);
  assert.equal(merged.length, 2);
  assert.equal(merged.find((e) => e.key === 'سلام')?.value, 'وعليكم السلام يا غالي');
  assert.equal(merged.find((e) => e.key === 'كيف حالك')?.value, 'بخير والحمد لله');
});

test('escapeHtml neutralizes HTML special characters', () => {
  assert.equal(
    escapeHtml('<script>alert("x")</script>'),
    '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;'
  );
});

test('extractAgentIdFromSearch and extractAgentIdFromInput parse ?agent= URLs for PWA continuity', () => {
  assert.equal(extractAgentIdFromSearch('?agent=nawa-abc123'), 'nawa-abc123');
  assert.equal(extractAgentIdFromSearch('?agent=bad'), null);
  assert.equal(
    extractAgentIdFromInput('https://example.com/?agent=nawa-xyz999'),
    'nawa-xyz999'
  );
});
