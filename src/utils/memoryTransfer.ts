import type { Conversation } from './conversations';
import type { MemoryEntry } from './memoryEngine';

export interface ArchivedConversationDigest {
  conversationId: string;
  title: string;
  archivedMemoryDigest: string;
  updatedAt: number;
}

export interface MemoryExportPayload {
  version: 1;
  exportedAt: number;
  sourceAgentId?: string;
  entries: MemoryEntry[];
  conversationDigests: ArchivedConversationDigest[];
}

export const MEMORY_LINK_TOKEN_PATTERN = /^[a-zA-Z0-9_-]{12,64}$/;

export function buildMemoryExportPayload(params: {
  agentId?: string;
  entries: MemoryEntry[];
  conversations: Conversation[];
}): MemoryExportPayload {
  const cleanEntries = (Array.isArray(params.entries) ? params.entries : [])
    .filter(
      (e): e is MemoryEntry =>
        Boolean(e) &&
        typeof e.key === 'string' &&
        typeof e.value === 'string' &&
        e.key.trim().length > 0 &&
        e.value.trim().length > 0
    )
    .slice(0, 2000);

  const conversationDigests: ArchivedConversationDigest[] = [];
  for (const conv of params.conversations) {
    if (!conv || conv.isLocked) continue;
    const msgLines = (conv.messages ?? [])
      .slice(-15)
      .filter((m) => m && typeof m.text === 'string' && m.text.trim().length > 0)
      .map((m) => `${m.role === 'user' ? 'المستخدم' : 'نواة'}: ${m.text.replace(/\s+/g, ' ').trim().slice(0, 220)}`);
    const combinedDigest = [conv.archivedMemoryDigest?.trim(), msgLines.join('\n')]
      .filter(Boolean)
      .join('\n')
      .trim()
      .slice(-4000);

    if (combinedDigest) {
      conversationDigests.push({
        conversationId: conv.id,
        title: conv.title || 'محادثة سابقة',
        archivedMemoryDigest: combinedDigest,
        updatedAt: conv.updatedAt || Date.now(),
      });
    }
  }

  return {
    version: 1,
    exportedAt: Date.now(),
    sourceAgentId: params.agentId,
    entries: cleanEntries,
    conversationDigests: conversationDigests.slice(0, 120),
  };
}

export function extractMemoryLinkToken(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  const pathMatch = trimmed.match(/\/memory-link\/([a-zA-Z0-9_-]{12,64})/);
  if (pathMatch) return pathMatch[1];

  try {
    if (trimmed.includes('?') || trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      const parsed = new URL(trimmed, 'http://localhost');
      const qp = parsed.searchParams.get('memoryLink')?.trim() ?? '';
      if (MEMORY_LINK_TOKEN_PATTERN.test(qp)) {
        return qp;
      }
    }
  } catch {
    // Ignore URL parse error
  }

  if (MEMORY_LINK_TOKEN_PATTERN.test(trimmed)) {
    return trimmed;
  }

  return null;
}

export function formatImportedDigestsAsMemory(
  digests: ArchivedConversationDigest[]
): Array<{ key: string; value: string }> {
  const out: Array<{ key: string; value: string }> = [];
  for (const d of digests) {
    if (!d || typeof d.archivedMemoryDigest !== 'string' || !d.archivedMemoryDigest.trim()) {
      continue;
    }
    const title = (d.title || 'محادثة مستوردة').trim().slice(0, 60);
    out.push({
      key: `ملخص محادثة: ${title}`,
      value: d.archivedMemoryDigest.trim().slice(0, 1800),
    });
  }
  return out;
}
