import { createMemoryEntry, normalizeArabicText, type MemoryEntry } from './memoryEngine.ts';

const AGENT_ID_REGEX = /^[a-zA-Z0-9_-]{4,40}$/;

export function isValidAgentId(id: string): boolean {
  return AGENT_ID_REGEX.test(id);
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function parseIncomingTrainPairs(
  body: unknown
): Array<{ key: string; value: string }> {
  if (!body || typeof body !== 'object') return [];
  const obj = body as Record<string, unknown>;

  const rawList: unknown[] = [];
  if (Array.isArray(obj.pairs)) {
    rawList.push(...obj.pairs);
  } else if (
    (typeof obj.key === 'string' && typeof obj.value === 'string') ||
    (typeof obj.input === 'string' && typeof obj.output === 'string') ||
    (typeof obj.question === 'string' && typeof obj.answer === 'string')
  ) {
    rawList.push(obj);
  }

  const results: Array<{ key: string; value: string }> = [];
  for (const item of rawList.slice(0, 50)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const rawKey =
      typeof rec.key === 'string'
        ? rec.key
        : typeof rec.input === 'string'
        ? rec.input
        : typeof rec.question === 'string'
        ? rec.question
        : '';
    const rawValue =
      typeof rec.value === 'string'
        ? rec.value
        : typeof rec.output === 'string'
        ? rec.output
        : typeof rec.answer === 'string'
        ? rec.answer
        : '';

    const key = rawKey.trim().slice(0, 1000);
    const value = rawValue.trim().slice(0, 2000);
    if (key && value) {
      results.push({ key, value });
    }
  }
  return results;
}

export function mergeMemoryEntries(
  localEntries: MemoryEntry[],
  remoteEntries: MemoryEntry[]
): { merged: MemoryEntry[]; addedCount: number } {
  const byNorm = new Map<string, MemoryEntry>();
  for (const entry of localEntries) {
    const norm = entry.normalizedKey || normalizeArabicText(entry.key);
    if (norm) byNorm.set(norm, entry);
  }

  let addedCount = 0;
  for (const remote of remoteEntries) {
    if (!remote?.key || !remote?.value) continue;
    const norm = remote.normalizedKey || normalizeArabicText(remote.key);
    if (!norm) continue;
    const existing = byNorm.get(norm);
    if (!existing) {
      byNorm.set(
        norm,
        createMemoryEntry(remote.key, remote.value, remote.source || 'taught', remote.sourceUrl)
      );
      addedCount++;
    } else if ((remote.updatedAt ?? 0) > (existing.updatedAt ?? 0) && remote.value !== existing.value) {
      byNorm.set(norm, {
        ...existing,
        value: remote.value,
        source: remote.source || existing.source,
        updatedAt: remote.updatedAt,
      });
      addedCount++;
    }
  }

  const merged = Array.from(byNorm.values()).sort(
    (a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)
  );
  return { merged, addedCount };
}
