export type LongTermMemoryKind =
  | 'self'
  | 'fact'
  | 'preference'
  | 'correction'
  | 'project'
  | 'video'
  | 'conversation_digest'
  | 'instruction';

export interface LongTermMemoryEntry {
  id: string;
  kind: LongTermMemoryKind;
  content: string;
  tags: string[];
  importance: number; // 1 to 5
  conversationId?: string;
  conversationTitle?: string;
  createdAt: number;
  updatedAt: number;
  lastAccessedAt?: number;
}

export interface ConversationDigest {
  conversationId: string;
  title: string;
  summary: string;
  updatedAt: number;
  messageCount: number;
  keywords: string[];
}

export interface MemoryVaultSnapshot {
  entries: LongTermMemoryEntry[];
  digests: ConversationDigest[];
  updatedAt: number;
}

export function normalizeMemoryText(input: string): string {
  return (input || '')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const ARABIC_STOPWORDS = new Set([
  'في', 'من', 'على', 'الي', 'عن', 'مع', 'هذا', 'هذه', 'ذلك', 'تلك', 'كان', 'كانت',
  'هو', 'هي', 'انا', 'انت', 'انتم', 'نحن', 'هم', 'التي', 'الذي', 'اللي', 'ما', 'لا',
  'نعم', 'او', 'ثم', 'كل', 'بعض', 'قد', 'لقد', 'ان', 'أن', 'يا', 'لي', 'لك', 'له',
  'لنا', 'لهم', 'فيه', 'فيها', 'علي', 'عليه', 'منه', 'بين', 'حتى', 'بس', 'لو', 'ولا',
  'the', 'and', 'for', 'with', 'that', 'this', 'you', 'your', 'are', 'was', 'have', 'from',
]);

export function extractMemoryTokens(input: string): string[] {
  const norm = normalizeMemoryText(input);
  if (!norm) return [];
  const raw = norm.split(' ').filter((w) => w.length >= 2 && !ARABIC_STOPWORDS.has(w));
  return Array.from(new Set(raw)).slice(0, 48);
}

export function buildMemoryId(prefix = 'mem'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Computes semantic-lite lexical + bigram + importance + recency score
 * so Nawa recalls relevant facts and past conversations reliably across sessions.
 */
export function retrieveRelevantLongTermMemories(
  query: string,
  entries: LongTermMemoryEntry[],
  digests: ConversationDigest[] = [],
  limit = 14
): { memories: LongTermMemoryEntry[]; digests: ConversationDigest[] } {
  const queryNorm = normalizeMemoryText(query);
  const queryTokens = extractMemoryTokens(query);
  const now = Date.now();

  const scoreText = (
    text: string,
    tags: string[],
    importance: number,
    updatedAt: number,
    kindBoost = 0
  ): number => {
    const tNorm = normalizeMemoryText(text);
    const tTokens = extractMemoryTokens(text + ' ' + tags.join(' '));
    const tSet = new Set(tTokens);

    let overlap = 0;
    for (const qt of queryTokens) {
      if (tSet.has(qt)) {
        overlap += 2.6;
      } else if (qt.length >= 3 && tNorm.includes(qt)) {
        overlap += 1.4;
      }
    }

    // Phrase boost
    if (queryNorm.length >= 5 && tNorm.includes(queryNorm)) {
      overlap += 4.5;
    }

    // Recency (decays gently over 30 days)
    const ageDays = Math.max(0, (now - (updatedAt || 0)) / (1000 * 60 * 60 * 24));
    const recency = Math.max(0, 1.8 - ageDays / 30);

    // High-importance preferences/corrections always remain lightly eligible
    const impScore = Math.max(1, Math.min(5, importance || 3)) * 0.55;
    return overlap + recency + impScore + kindBoost;
  };

  const scoredMemories = entries
    .map((entry) => {
      const kindBoost =
        entry.kind === 'preference' || entry.kind === 'correction' || entry.kind === 'instruction'
          ? 1.5
          : entry.kind === 'project' || entry.kind === 'video'
          ? 0.9
          : 0.4;
      return {
        entry,
        score: scoreText(entry.content, entry.tags ?? [], entry.importance, entry.updatedAt, kindBoost),
      };
    })
    .sort((a, b) => b.score - a.score);

  const memories = scoredMemories.slice(0, limit).map((s) => s.entry);

  const scoredDigests = digests
    .map((d) => ({
      digest: d,
      score: scoreText(`${d.title} ${d.summary}`, d.keywords ?? [], 3, d.updatedAt, 0.3),
    }))
    .sort((a, b) => b.score - a.score);

  const topDigests = scoredDigests.slice(0, 6).map((s) => s.digest);

  return { memories, digests: topDigests };
}

/**
 * Deduplicates / merges a new memory entry into an existing list.
 */
export function upsertLongTermMemory(
  existing: LongTermMemoryEntry[],
  candidate: Omit<LongTermMemoryEntry, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }
): LongTermMemoryEntry[] {
  const cleanedContent = (candidate.content || '').trim().slice(0, 1200);
  if (!cleanedContent) return existing;
  const candNorm = normalizeMemoryText(cleanedContent);
  const now = Date.now();
  const next = [...existing];

  const dupIdx = next.findIndex((item) => {
    if (candidate.id && item.id === candidate.id) return true;
    const itemNorm = normalizeMemoryText(item.content);
    return itemNorm === candNorm || (candNorm.length >= 24 && itemNorm.includes(candNorm));
  });

  if (dupIdx >= 0) {
    const prev = next[dupIdx];
    next[dupIdx] = {
      ...prev,
      content: cleanedContent,
      kind: candidate.kind || prev.kind,
      tags: Array.from(new Set([...(prev.tags ?? []), ...(candidate.tags ?? [])])).slice(0, 16),
      importance: Math.max(prev.importance || 1, Math.min(5, candidate.importance || 3)),
      conversationId: candidate.conversationId || prev.conversationId,
      conversationTitle: candidate.conversationTitle || prev.conversationTitle,
      updatedAt: now,
    };
  } else {
    next.unshift({
      id: candidate.id || buildMemoryId('mem'),
      kind: candidate.kind || 'fact',
      content: cleanedContent,
      tags: Array.from(new Set([...(candidate.tags ?? []), ...extractMemoryTokens(cleanedContent).slice(0, 8)])).slice(0, 16),
      importance: Math.max(1, Math.min(5, candidate.importance || 3)),
      conversationId: candidate.conversationId,
      conversationTitle: candidate.conversationTitle,
      createdAt: now,
      updatedAt: now,
    });
  }

  // Cap at 400 highest-value memories (keep high importance + most recent)
  if (next.length > 400) {
    next.sort((a, b) => {
      const scoreA = a.importance * 100000000000 + a.updatedAt;
      const scoreB = b.importance * 100000000000 + b.updatedAt;
      return scoreB - scoreA;
    });
    return next.slice(0, 400);
  }
  return next;
}

export function buildConversationDigest(conversation: {
  id: string;
  title: string;
  updatedAt?: number;
  messages: Array<{ role: string; text: string }>;
}): ConversationDigest | null {
  const valid = conversation.messages.filter((m) => (m.text || '').trim().length > 0);
  if (valid.length === 0) return null;
  const userTexts = valid
    .filter((m) => m.role === 'user')
    .slice(-5)
    .map((m) => m.text.trim().slice(0, 140));
  const modelSnippet =
    valid
      .filter((m) => m.role === 'model')
      .slice(-1)[0]
      ?.text.trim()
      .slice(0, 160) || '';
  const summaryParts = [
    ...userTexts.map((t) => `المستخدم: ${t}`),
    modelSnippet ? `نواة: ${modelSnippet}` : '',
  ].filter(Boolean);
  const summary = summaryParts.join(' | ').slice(0, 600);
  const keywords = extractMemoryTokens(`${conversation.title} ${summary}`).slice(0, 18);
  return {
    conversationId: conversation.id,
    title: conversation.title || 'محادثة',
    summary,
    updatedAt: conversation.updatedAt || Date.now(),
    messageCount: valid.length,
    keywords,
  };
}

export function formatLongTermMemoryBlock(
  memories: LongTermMemoryEntry[],
  digests: ConversationDigest[]
): string {
  if (memories.length === 0 && digests.length === 0) return '';
  const kindLabels: Record<LongTermMemoryKind, string> = {
    self: 'ملاحظة خاصة بنواة',
    fact: 'حقيقة',
    preference: 'تفضيل',
    correction: 'تصحيح/قاعدة',
    project: 'مشروع',
    video: 'فيديو',
    conversation_digest: 'ملخص محادثة',
    instruction: 'توجيه دائم',
  };
  const lines: string[] = ['### ذاكرة نواة الطويلة الأمد عبر جميع المحادثات:'];
  if (memories.length > 0) {
    lines.push('حقائق وتفضيلات محفوظة:');
    for (const m of memories) {
      lines.push(`- [${m.id}] (${kindLabels[m.kind] || m.kind}): ${m.content}`);
    }
  }
  if (digests.length > 0) {
    lines.push('ملخصات محادثات سابقة ذات صلة:');
    for (const d of digests) {
      lines.push(`- "${d.title}": ${d.summary}`);
    }
  }
  return lines.join('\n');
}
