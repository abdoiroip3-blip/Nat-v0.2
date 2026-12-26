import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMemoryExportPayload,
  extractMemoryLinkToken,
  formatImportedDigestsAsMemory,
} from './memoryTransfer';
import { upsertMemoryEntry } from './memoryEngine';
import { createConversation } from './conversations';

test('buildMemoryExportPayload exports entries and unlocked digests while excluding locked conversations', () => {
  const entries = upsertMemoryEntry([], 'اسمي', 'فيصل', 'taught');
  const openConv = {
    ...createConversation([
      { id: 'u1', role: 'user', text: 'أحب البرمجة بلغة بايثون', timestamp: 100 },
    ]),
    id: 'open-1',
    title: 'البرمجة',
  };
  const lockedConv = {
    ...createConversation([
      { id: 'u2', role: 'user', text: 'محتوى خاص جداً لا يُصدّر', timestamp: 200 },
    ]),
    id: 'locked-1',
    title: 'سرية',
    isLocked: true,
    lockHash: 'v1$salt$digest',
  };

  const payload = buildMemoryExportPayload({
    agentId: 'nawa_abc',
    entries,
    conversations: [openConv, lockedConv],
  });

  assert.equal(payload.entries.length, 1);
  assert.equal(payload.conversationDigests.length, 1);
  assert.equal(payload.conversationDigests[0].conversationId, 'open-1');
  assert.ok(payload.conversationDigests[0].archivedMemoryDigest.includes('بايثون'));

  const importedPairs = formatImportedDigestsAsMemory(payload.conversationDigests);
  assert.equal(importedPairs.length, 1);
  assert.ok(importedPairs[0].key.includes('البرمجة'));
});

test('extractMemoryLinkToken parses full URLs, query parameters, path links, and raw tokens', () => {
  assert.equal(
    extractMemoryLinkToken('https://nawa.example/?memoryLink=abcDEF123456_xyz'),
    'abcDEF123456_xyz'
  );
  assert.equal(
    extractMemoryLinkToken('/api/memory-link/abcDEF123456_xyz'),
    'abcDEF123456_xyz'
  );
  assert.equal(
    extractMemoryLinkToken('abcDEF123456_xyz'),
    'abcDEF123456_xyz'
  );
  assert.equal(extractMemoryLinkToken('short'), null);
  assert.equal(extractMemoryLinkToken('javascript:alert(1)'), null);
});
