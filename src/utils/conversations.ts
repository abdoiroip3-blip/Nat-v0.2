import type { ChatMessage } from './storage';

export const MAX_VISIBLE_CONVERSATION_MESSAGES = 30;
const MAX_ARCHIVED_DIGEST_CHARS = 7500;

export interface Conversation {
  id: string;
  title: string;
  messages: ChatMessage[];
  createdAt: number;
  updatedAt: number;
  isPinned?: boolean;
  pinnedAt?: number;
  isHidden?: boolean;
  isCustomTitle?: boolean;
  isLocked?: boolean;
  lockHash?: string;
  archivedMemoryDigest?: string;
  archivedCount?: number;
}

export const DEFAULT_CONVERSATION_TITLE = 'محادثة جديدة';

export function makeConversationId(): string {
  return `conv-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

// Compact pure-JS SHA-256 fallback for environments without crypto.subtle (e.g., plain HTTP LAN testing)
function sha256FallbackHex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const W = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      W[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
      const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0;
    H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0;
    H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0;
    H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0;
    H[7] = (H[7] + h) >>> 0;
  }

  return Array.from(H)
    .map((n) => n.toString(16).padStart(8, '0'))
    .join('');
}

async function digestSha256Hex(input: string): Promise<string> {
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.subtle) {
    const encoded = new TextEncoder().encode(input);
    const hashBuffer = await globalThis.crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(hashBuffer))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return sha256FallbackHex(input);
}

function randomSaltHex(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    const arr = new Uint8Array(12);
    globalThis.crypto.getRandomValues(arr);
    return Array.from(arr)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return `${Date.now().toString(16)}${Math.random().toString(16).slice(2, 10)}`;
}

/**
 * Hashes a user-chosen lock code with a random salt (never storing plaintext lock codes).
 */
export async function hashLockCode(
  rawCode: string,
  salt = randomSaltHex()
): Promise<string> {
  const normalized = rawCode.trim();
  if (!normalized) {
    throw new Error('EMPTY_LOCK_CODE');
  }
  const digest = await digestSha256Hex(`nawa-lock:${salt}:${normalized}`);
  return `v1$${salt}$${digest}`;
}

export async function verifyLockCode(
  rawCode: string,
  storedHash?: string
): Promise<boolean> {
  const normalized = rawCode.trim();
  if (!normalized || !storedHash) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'v1') return false;
  const [, salt, expectedDigest] = parts;
  if (!salt || !expectedDigest) return false;
  const actualDigest = await digestSha256Hex(`nawa-lock:${salt}:${normalized}`);
  if (actualDigest.length !== expectedDigest.length) return false;
  let diff = 0;
  for (let i = 0; i < actualDigest.length; i++) {
    diff |= actualDigest.charCodeAt(i) ^ expectedDigest.charCodeAt(i);
  }
  return diff === 0;
}

export function lockConversationWithHash(
  conversations: Conversation[],
  targetId: string,
  lockHash: string
): Conversation[] {
  return conversations.map((c) =>
    c.id === targetId
      ? {
          ...c,
          isLocked: true,
          lockHash,
        }
      : c
  );
}

export function removeConversationLock(
  conversations: Conversation[],
  targetId: string
): Conversation[] {
  return conversations.map((c) => {
    if (c.id !== targetId) return c;
    const { isLocked: _dropLock, lockHash: _dropHash, ...rest } = c;
    return rest;
  });
}

/**
 * Clears ephemeral unlocked conversation IDs whenever the user exits/backgrounds
 * the app or switches away from the active conversation so locked chats always
 * require re-entering the passcode until the lock is explicitly removed.
 */
export function relockUnlockedConversationsOnExit(
  _unlockedIds: string[]
): string[] {
  return [];
}

export function deriveConversationTitle(
  messages: ChatMessage[],
  fallback = DEFAULT_CONVERSATION_TITLE
): string {
  const firstUser = messages.find(
    (m) => m.role === 'user' && m.text.trim().length > 0
  );
  if (!firstUser) return fallback;
  const cleaned = firstUser.text.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= 42) return cleaned;
  return `${cleaned.slice(0, 42).trim()}…`;
}

export function createConversation(
  initialMessages: ChatMessage[] = []
): Conversation {
  const now = Date.now();
  const base: Conversation = {
    id: makeConversationId(),
    title: deriveConversationTitle(initialMessages),
    messages: initialMessages,
    createdAt: now,
    updatedAt: now,
  };
  return enforceConversationMessageLimit(base).conversation;
}

export function formatEvictedMessagesForDigest(
  evicted: ChatMessage[]
): string {
  return evicted
    .map((m) => {
      const speaker = m.role === 'user' ? 'المستخدم' : 'نواة';
      const clean = (m.text || '').replace(/\s+/g, ' ').trim().slice(0, 260);
      return clean ? `${speaker}: ${clean}` : '';
    })
    .filter(Boolean)
    .join('\n');
}

/**
 * Caps visible UI messages in a conversation to `maxVisible` (default 30) so rendering never lags,
 * while retaining evicted older dialogue in `archivedMemoryDigest` so Nawa remembers everything.
 */
export function enforceConversationMessageLimit(
  conv: Conversation,
  maxVisible = MAX_VISIBLE_CONVERSATION_MESSAGES
): { conversation: Conversation; evictedMessages: ChatMessage[] } {
  if (conv.messages.length <= maxVisible) {
    return { conversation: conv, evictedMessages: [] };
  }
  const splitIdx = conv.messages.length - maxVisible;
  const evicted = conv.messages.slice(0, splitIdx);
  const kept = conv.messages.slice(splitIdx);
  const evictedText = formatEvictedMessagesForDigest(evicted);
  const combinedDigest = [conv.archivedMemoryDigest?.trim(), evictedText]
    .filter(Boolean)
    .join('\n')
    .slice(-MAX_ARCHIVED_DIGEST_CHARS);

  return {
    conversation: {
      ...conv,
      messages: kept,
      archivedMemoryDigest: combinedDigest || conv.archivedMemoryDigest,
      archivedCount: (conv.archivedCount ?? 0) + evicted.length,
    },
    evictedMessages: evicted,
  };
}

export function sortConversationsWithPinned(
  conversations: Conversation[]
): Conversation[] {
  return [...conversations].sort((a, b) => {
    const aPinned = Boolean(a.isPinned);
    const bPinned = Boolean(b.isPinned);
    if (aPinned !== bPinned) {
      return aPinned ? -1 : 1;
    }
    if (aPinned && bPinned) {
      const pDiff = (b.pinnedAt ?? 0) - (a.pinnedAt ?? 0);
      if (pDiff !== 0) return pDiff;
    }
    return (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
  });
}

export function appendMessageToConversation(
  conversations: Conversation[],
  activeId: string,
  message: ChatMessage,
  maxVisible = MAX_VISIBLE_CONVERSATION_MESSAGES
): Conversation[] {
  const idx = conversations.findIndex((c) => c.id === activeId);
  if (idx === -1) {
    const created = createConversation([message]);
    return sortConversationsWithPinned([{ ...created, id: activeId }, ...conversations]);
  }

  const target = conversations[idx];
  const nextMessages = [...target.messages, message];
  const nextTitle =
    !target.isCustomTitle && target.title === DEFAULT_CONVERSATION_TITLE
      ? deriveConversationTitle(nextMessages, target.title)
      : target.title;

  const { conversation: capped } = enforceConversationMessageLimit(
    {
      ...target,
      title: nextTitle,
      messages: nextMessages,
      updatedAt: message.timestamp || Date.now(),
    },
    maxVisible
  );

  const remaining = conversations.filter((c) => c.id !== activeId);
  return sortConversationsWithPinned([capped, ...remaining]);
}

export function updateMessagesInConversation(
  conversations: Conversation[],
  activeId: string,
  updater: (messages: ChatMessage[]) => ChatMessage[]
): Conversation[] {
  return conversations.map((c) => {
    if (c.id !== activeId) return c;
    const nextMessages = updater(c.messages);
    return enforceConversationMessageLimit({
      ...c,
      messages: nextMessages,
      title:
        !c.isCustomTitle && c.title === DEFAULT_CONVERSATION_TITLE
          ? deriveConversationTitle(nextMessages, c.title)
          : c.title,
    }).conversation;
  });
}

export function togglePinConversation(
  conversations: Conversation[],
  targetId: string
): Conversation[] {
  const now = Date.now();
  const updated = conversations.map((c) => {
    if (c.id !== targetId) return c;
    const nextPinned = !c.isPinned;
    return {
      ...c,
      isPinned: nextPinned,
      pinnedAt: nextPinned ? now : undefined,
      updatedAt: c.updatedAt,
    };
  });
  return sortConversationsWithPinned(updated);
}

export function renameConversation(
  conversations: Conversation[],
  targetId: string,
  newTitle: string
): Conversation[] {
  const cleaned = newTitle.replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!cleaned) return conversations;
  return conversations.map((c) =>
    c.id === targetId
      ? {
          ...c,
          title: cleaned,
          isCustomTitle: true,
        }
      : c
  );
}

export function toggleHideConversation(
  conversations: Conversation[],
  targetId: string,
  forceHidden?: boolean
): Conversation[] {
  return conversations.map((c) =>
    c.id === targetId
      ? {
          ...c,
          isHidden: typeof forceHidden === 'boolean' ? forceHidden : !c.isHidden,
        }
      : c
  );
}

export function deleteConversationWithGuard(
  conversations: Conversation[],
  targetId: string,
  lockVerified = false
): {
  ok: boolean;
  reason?: 'pinned' | 'locked' | 'not_found';
  conversations: Conversation[];
} {
  const target = conversations.find((c) => c.id === targetId);
  if (!target) {
    return { ok: false, reason: 'not_found', conversations };
  }
  if (target.isPinned) {
    return { ok: false, reason: 'pinned', conversations };
  }
  if (target.isLocked && !lockVerified) {
    return { ok: false, reason: 'locked', conversations };
  }
  const next = conversations.filter((c) => c.id !== targetId);
  return { ok: true, conversations: next };
}

export function buildCrossConversationContext(
  conversations: Conversation[],
  activeId: string,
  maxMessages = 40
): string {
  const activeConv = conversations.find((c) => c.id === activeId);
  const sections: string[] = [];

  if (activeConv?.archivedMemoryDigest?.trim()) {
    sections.push(
      `[أرشيف الرسائل الأقدم في هذه المحادثة (${activeConv.archivedCount ?? 'السابقة'} رسالة محفوظة في ذاكرة نواة)]:\n${activeConv.archivedMemoryDigest.trim().slice(-2400)}`
    );
  }

  const others = conversations
    .filter(
      (c) =>
        c.id !== activeId &&
        !c.isLocked &&
        ((Array.isArray(c.messages) && c.messages.some((m) => m.role === 'user')) ||
          Boolean(c.archivedMemoryDigest?.trim()))
    )
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));

  let remaining = maxMessages;

  for (const conv of others) {
    if (remaining <= 0) break;
    const convLines: string[] = [`[محادثة: ${conv.title}]`];
    if (conv.archivedMemoryDigest?.trim()) {
      convLines.push(conv.archivedMemoryDigest.trim().slice(-900));
    }
    const take = Math.min(remaining, Math.max(4, Math.min(conv.messages.length, 10)));
    const slice = conv.messages.slice(-take);
    remaining -= slice.length;

    for (const msg of slice) {
      const speaker = msg.role === 'user' ? 'المستخدم' : 'نواة';
      const compact = msg.text.replace(/\s+/g, ' ').trim().slice(0, 320);
      if (compact) {
        convLines.push(`${speaker}: ${compact}`);
      }
    }
    sections.push(convLines.join('\n'));
  }

  return sections.join('\n\n');
}

export function mergeConversations(
  localConvs: Conversation[],
  remoteConvs: Conversation[],
  deletedIds: string[] = []
): Conversation[] {
  const deletedSet = new Set(deletedIds);
  const map = new Map<string, Conversation>();

  const ingest = (conv: Conversation) => {
    if (
      !conv ||
      typeof conv.id !== 'string' ||
      deletedSet.has(conv.id) ||
      !Array.isArray(conv.messages)
    ) {
      return;
    }
    const existing = map.get(conv.id);
    if (!existing) {
      map.set(
        conv.id,
        enforceConversationMessageLimit({
          ...conv,
          messages: [...conv.messages],
        }).conversation
      );
      return;
    }

    const msgMap = new Map<string, ChatMessage>();
    for (const m of existing.messages) {
      if (m && typeof m.id === 'string') msgMap.set(m.id, m);
    }
    for (const m of conv.messages) {
      if (!m || typeof m.id !== 'string') continue;
      const prevMsg = msgMap.get(m.id);
      if (!prevMsg || (conv.updatedAt ?? 0) >= (existing.updatedAt ?? 0)) {
        msgMap.set(m.id, m);
      }
    }

    const mergedMessages = Array.from(msgMap.values()).sort(
      (a, b) => (a.timestamp ?? 0) - (b.timestamp ?? 0)
    );
    const updatedAt = Math.max(existing.updatedAt ?? 0, conv.updatedAt ?? 0);
    const createdAt = Math.min(
      existing.createdAt || updatedAt,
      conv.createdAt || updatedAt
    );

    const isCustomTitle = Boolean(existing.isCustomTitle || conv.isCustomTitle);
    const title = existing.isCustomTitle
      ? existing.title
      : conv.isCustomTitle
      ? conv.title
      : existing.title !== DEFAULT_CONVERSATION_TITLE
      ? existing.title
      : conv.title !== DEFAULT_CONVERSATION_TITLE
      ? conv.title
      : deriveConversationTitle(mergedMessages);

    const combinedDigest = [
      existing.archivedMemoryDigest?.trim(),
      conv.archivedMemoryDigest?.trim(),
    ]
      .filter(Boolean)
      .join('\n')
      .slice(-MAX_ARCHIVED_DIGEST_CHARS);

    const mergedRaw: Conversation = {
      id: conv.id,
      title,
      messages: mergedMessages,
      createdAt,
      updatedAt,
      isPinned: existing.isPinned ?? conv.isPinned,
      pinnedAt: existing.pinnedAt ?? conv.pinnedAt,
      isHidden: existing.isHidden ?? conv.isHidden,
      isCustomTitle: isCustomTitle || undefined,
      isLocked: existing.isLocked ?? conv.isLocked,
      lockHash: existing.lockHash ?? conv.lockHash,
      archivedMemoryDigest: combinedDigest || undefined,
      archivedCount: Math.max(existing.archivedCount ?? 0, conv.archivedCount ?? 0) || undefined,
    };

    map.set(conv.id, enforceConversationMessageLimit(mergedRaw).conversation);
  };

  for (const c of localConvs) ingest(c);
  for (const c of remoteConvs) ingest(c);

  const all = sortConversationsWithPinned(Array.from(map.values()));

  // Drop extra empty placeholder conversations when real conversations exist
  const nonEmpty = all.filter((c) => c.messages.length > 0 || Boolean(c.archivedMemoryDigest));
  if (nonEmpty.length > 0) {
    const newestEmpty = all.find(
      (c) => c.messages.length === 0 && !c.archivedMemoryDigest
    );
    if (newestEmpty && (newestEmpty.isPinned || all[0]?.id === newestEmpty.id)) {
      return sortConversationsWithPinned([newestEmpty, ...nonEmpty]);
    }
    return nonEmpty;
  }

  return all.length > 0 ? all : [createConversation([])];
}

export function hasMeaningfulMessages(conv: Conversation): boolean {
  return (
    Boolean(conv.archivedMemoryDigest) ||
    conv.messages.some(
      (m) => m.role === 'user' || (m.origin !== undefined && m.origin !== 'proactive')
    )
  );
}

export function pickPreferredActiveConversationId(
  conversations: Conversation[],
  currentActiveId: string
): string {
  const visible = conversations.filter((c) => !c.isHidden);
  const pool = visible.length > 0 ? visible : conversations;
  const current = pool.find((c) => c.id === currentActiveId);
  const firstMeaningful =
    pool.find((c) => !c.isLocked && hasMeaningfulMessages(c)) ??
    pool.find((c) => hasMeaningfulMessages(c)) ??
    pool.find((c) => c.messages.length > 0);
  if (current) {
    if (hasMeaningfulMessages(current) || !firstMeaningful) {
      return current.id;
    }
    return firstMeaningful.id;
  }
  return firstMeaningful?.id ?? pool[0]?.id ?? currentActiveId;
}
