import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendMessageToConversation,
  buildCrossConversationContext,
  createConversation,
  DEFAULT_CONVERSATION_TITLE,
  deleteConversationWithGuard,
  deriveConversationTitle,
  mergeConversations,
  pickPreferredActiveConversationId,
  renameConversation,
  toggleHideConversation,
  togglePinConversation,
  updateMessagesInConversation,
} from './conversations';
import type { ChatMessage } from './storage';

function makeMsg(
  role: 'user' | 'model',
  text: string,
  ts = 1000,
  id?: string
): ChatMessage {
  return {
    id: id ?? `m-${ts}-${Math.random()}`,
    role,
    text,
    timestamp: ts,
  };
}

test('deriveConversationTitle uses first user message and truncates long text', () => {
  assert.equal(deriveConversationTitle([]), DEFAULT_CONVERSATION_TITLE);
  assert.equal(
    deriveConversationTitle([makeMsg('user', 'مرحباً كيف حالك؟')]),
    'مرحباً كيف حالك؟'
  );
  const longText =
    'هذا سؤال طويل جداً يتجاوز الحد الأقصى المسموح به لعنوان المحادثة في القائمة الجانبية';
  const title = deriveConversationTitle([makeMsg('user', longText)]);
  assert.ok(title.endsWith('…'));
  assert.ok(title.length <= 44);
});

test('appendMessageToConversation updates title, appends message, and moves conversation to top', () => {
  const c1 = { ...createConversation([]), id: 'c1', updatedAt: 100 };
  const c2 = {
    ...createConversation([makeMsg('user', 'محادثة ثانية', 200)]),
    id: 'c2',
    updatedAt: 200,
  };

  const next = appendMessageToConversation(
    [c2, c1],
    'c1',
    makeMsg('user', 'سؤال أول في الأولى', 500)
  );

  assert.equal(next[0].id, 'c1');
  assert.equal(next[0].title, 'سؤال أول في الأولى');
  assert.equal(next[0].messages.length, 1);
  assert.equal(next[1].id, 'c2');
});

test('updateMessagesInConversation modifies messages only in target conversation', () => {
  const c1 = {
    ...createConversation([makeMsg('user', 'س1', 100), makeMsg('model', 'ج1', 101)]),
    id: 'c1',
  };
  const c2 = {
    ...createConversation([makeMsg('user', 'س2', 200)]),
    id: 'c2',
  };

  const updated = updateMessagesInConversation([c1, c2], 'c1', (msgs) =>
    msgs.map((m) => (m.role === 'model' ? { ...m, text: 'ج1 معدّل' } : m))
  );

  assert.equal(updated[0].messages[1].text, 'ج1 معدّل');
  assert.equal(updated[1].messages.length, 1);
});

test('buildCrossConversationContext includes prior dialogue from other conversations only', () => {
  const c1 = {
    ...createConversation([
      makeMsg('user', 'اسمي طارق وأحب الشعر', 100),
      makeMsg('model', 'أهلاً طارق، سأتذكر ذلك دائماً', 101),
    ]),
    id: 'c1',
    updatedAt: 101,
  };
  const c2 = {
    ...createConversation([makeMsg('user', 'رسالة حالية', 200)]),
    id: 'c2',
    updatedAt: 200,
  };

  const ctx = buildCrossConversationContext([c2, c1], 'c2');
  assert.ok(ctx.includes('اسمي طارق وأحب الشعر'));
  assert.ok(ctx.includes('أهلاً طارق، سأتذكر ذلك دائماً'));
  assert.ok(!ctx.includes('رسالة حالية'));
});

test('mergeConversations combines local and remote conversations without duplicates', () => {
  const local = [
    {
      id: 'c1',
      title: 'محادثة قديمة',
      messages: [makeMsg('user', 'مرحبا', 100, 'm1')],
      createdAt: 100,
      updatedAt: 100,
    },
  ];
  const remote = [
    {
      id: 'c1',
      title: 'محادثة قديمة',
      messages: [
        makeMsg('user', 'مرحبا', 100, 'm1'),
        makeMsg('model', 'أهلاً بك', 105, 'm2'),
      ],
      createdAt: 100,
      updatedAt: 105,
    },
    {
      id: 'c2',
      title: 'محادثة من نسخة سابقة',
      messages: [makeMsg('user', 'سؤال قديم', 200, 'm3')],
      createdAt: 200,
      updatedAt: 200,
    },
  ];

  const merged = mergeConversations(local, remote);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, 'c2');
  assert.equal(merged[1].messages.length, 2);
});

test('pickPreferredActiveConversationId switches off empty placeholder onto restored conversation', () => {
  const emptyNew = { ...createConversation([]), id: 'empty-placeholder', updatedAt: 9999 };
  const restored = {
    ...createConversation([makeMsg('user', 'مرحبا نواة', 500, 'm1')]),
    id: 'restored-conv',
    updatedAt: 500,
  };

  assert.equal(
    pickPreferredActiveConversationId([emptyNew, restored], 'empty-placeholder'),
    'restored-conv'
  );
  assert.equal(
    pickPreferredActiveConversationId([emptyNew, restored], 'restored-conv'),
    'restored-conv'
  );
  assert.equal(
    pickPreferredActiveConversationId([emptyNew, restored], 'missing-id'),
    'restored-conv'
  );
  assert.equal(
    pickPreferredActiveConversationId([emptyNew], 'empty-placeholder'),
    'empty-placeholder'
  );
});

test('pinning keeps conversation at top and prevents deletion until unpinned', () => {
  const c1 = {
    ...createConversation([makeMsg('user', 'محادثة قديمة', 100)]),
    id: 'c1',
    updatedAt: 100,
  };
  const c2 = {
    ...createConversation([makeMsg('user', 'محادثة أحدث', 500)]),
    id: 'c2',
    updatedAt: 500,
  };

  const pinned = togglePinConversation([c2, c1], 'c1');
  assert.equal(pinned[0].id, 'c1');
  assert.equal(pinned[0].isPinned, true);

  // Blocked while pinned
  const blocked = deleteConversationWithGuard(pinned, 'c1');
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, 'pinned');
  assert.equal(blocked.conversations.length, 2);

  // Allowed once unpinned
  const unpinned = togglePinConversation(pinned, 'c1');
  assert.equal(unpinned[0].id, 'c2');
  const deleted = deleteConversationWithGuard(unpinned, 'c1');
  assert.equal(deleted.ok, true);
  assert.equal(deleted.conversations.length, 1);
  assert.equal(deleted.conversations[0].id, 'c2');
});

test('renameConversation preserves custom title and toggleHideConversation hides and restores', () => {
  const c1 = {
    ...createConversation([makeMsg('user', 'مرحبا', 100)]),
    id: 'c1',
    updatedAt: 100,
  };

  const renamed = renameConversation([c1], 'c1', 'مشروع التخرج');
  assert.equal(renamed[0].title, 'مشروع التخرج');
  assert.equal(renamed[0].isCustomTitle, true);

  const appended = appendMessageToConversation(
    renamed,
    'c1',
    makeMsg('user', 'سؤال جديد', 200)
  );
  assert.equal(appended[0].title, 'مشروع التخرج');

  const hidden = toggleHideConversation(appended, 'c1');
  assert.equal(hidden[0].isHidden, true);

  const unhidden = toggleHideConversation(hidden, 'c1');
  assert.equal(unhidden[0].isHidden, false);
});

test('mergeConversations excludes deleted conversation IDs from remote sync', () => {
  const remote = [
    {
      id: 'c-deleted',
      title: 'محادثة محذوفة',
      messages: [makeMsg('user', 'قديم', 100)],
      createdAt: 100,
      updatedAt: 100,
    },
    {
      id: 'c-kept',
      title: 'محادثة باقية',
      messages: [makeMsg('user', 'حاضر', 200)],
      createdAt: 200,
      updatedAt: 200,
    },
  ];
  const merged = mergeConversations([], remote, ['c-deleted']);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].id, 'c-kept');
});

test('conversation lock hashing verifies exact passcode and blocks unverified deletion', async () => {
  const {
    hashLockCode,
    lockConversationWithHash,
    removeConversationLock,
    verifyLockCode,
  } = await import('./conversations');

  const base = [
    {
      ...createConversation([makeMsg('user', 'سر مهم', 100)]),
      id: 'secret-conv',
      updatedAt: 100,
    },
  ];

  const lockHash = await hashLockCode('كلمة سري 123');
  assert.ok(lockHash.startsWith('v1$'));
  assert.ok(!lockHash.includes('كلمة سري 123'));

  const locked = lockConversationWithHash(base, 'secret-conv', lockHash);
  assert.equal(locked[0].isLocked, true);

  assert.equal(await verifyLockCode('خطأ', locked[0].lockHash), false);
  assert.equal(await verifyLockCode('كلمة سري 123', locked[0].lockHash), true);

  // Unverified deletion must fail
  const blockedDelete = deleteConversationWithGuard(locked, 'secret-conv', false);
  assert.equal(blockedDelete.ok, false);
  assert.equal(blockedDelete.reason, 'locked');

  // Verified deletion succeeds
  const verifiedDelete = deleteConversationWithGuard(locked, 'secret-conv', true);
  assert.equal(verifiedDelete.ok, true);
  assert.equal(verifiedDelete.conversations.length, 0);

  // Removing lock strips hash & lock flag cleanly
  const unlocked = removeConversationLock(locked, 'secret-conv');
  assert.equal(unlocked[0].isLocked, undefined);
  assert.equal(unlocked[0].lockHash, undefined);
});

test('conversations cap visible messages at 30 while preserving evicted messages in Nawa digest context', async () => {
  const { MAX_VISIBLE_CONVERSATION_MESSAGES } = await import('./conversations');
  assert.equal(MAX_VISIBLE_CONVERSATION_MESSAGES, 30);

  let list = [{ ...createConversation([]), id: 'long-conv', updatedAt: 1 }];
  for (let i = 1; i <= 35; i++) {
    list = appendMessageToConversation(
      list,
      'long-conv',
      makeMsg(i % 2 === 1 ? 'user' : 'model', `رسالة رقم ${i}`, i * 10, `m-${i}`)
    );
  }

  assert.equal(list[0].messages.length, 30);
  assert.equal(list[0].messages[0].text, 'رسالة رقم 6');
  assert.equal(list[0].messages[29].text, 'رسالة رقم 35');
  assert.equal(list[0].archivedCount, 5);
  assert.ok(list[0].archivedMemoryDigest?.includes('رسالة رقم 1'));
  assert.ok(list[0].archivedMemoryDigest?.includes('رسالة رقم 5'));

  const ctx = buildCrossConversationContext(list, 'long-conv');
  assert.ok(ctx.includes('رسالة رقم 1'));
  assert.ok(ctx.includes('رسالة رقم 5'));
});

test('relockUnlockedConversationsOnExit clears all unlocked conversation IDs immediately', async () => {
  const { relockUnlockedConversationsOnExit } = await import('./conversations');
  assert.deepEqual(relockUnlockedConversationsOnExit(['c1', 'c2']), []);
  assert.deepEqual(relockUnlockedConversationsOnExit([]), []);
});

