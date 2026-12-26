import type { Express, Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {
  normalizeMemoryText,
  retrieveRelevantLongTermMemories,
  upsertLongTermMemory,
  type ConversationDigest,
  type LongTermMemoryEntry,
  type LongTermMemoryKind,
  type MemoryVaultSnapshot,
} from '../src/utils/longTermMemory.ts';

const VAULT_DIR = path.resolve(process.cwd(), 'data');
const VAULT_PATH = path.join(VAULT_DIR, 'memory-vault.json');

function ensureVaultDir(): void {
  fs.mkdirSync(VAULT_DIR, { recursive: true });
}

export function loadMemoryVault(): MemoryVaultSnapshot {
  ensureVaultDir();
  if (!fs.existsSync(VAULT_PATH)) {
    return { entries: [], digests: [], updatedAt: Date.now() };
  }
  try {
    const raw = fs.readFileSync(VAULT_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<MemoryVaultSnapshot>;
    return {
      entries: Array.isArray(parsed.entries) ? parsed.entries : [],
      digests: Array.isArray(parsed.digests) ? parsed.digests : [],
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
    };
  } catch {
    return { entries: [], digests: [], updatedAt: Date.now() };
  }
}

export function saveMemoryVault(snapshot: MemoryVaultSnapshot): void {
  ensureVaultDir();
  snapshot.updatedAt = Date.now();
  const tmpPath = `${VAULT_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(snapshot, null, 2), 'utf8');
  fs.renameSync(tmpPath, VAULT_PATH);
}

export function saveMemoryVaultEntry(candidate: {
  id?: string;
  kind?: LongTermMemoryKind;
  content: string;
  tags?: string[];
  importance?: number;
  conversationId?: string;
  conversationTitle?: string;
}): LongTermMemoryEntry | null {
  const content = (candidate.content || '').trim();
  if (!content) return null;
  const vault = loadMemoryVault();
  vault.entries = upsertLongTermMemory(vault.entries, {
    id: candidate.id,
    kind: candidate.kind || 'fact',
    content,
    tags: Array.isArray(candidate.tags) ? candidate.tags : [],
    importance: typeof candidate.importance === 'number' ? candidate.importance : 3,
    conversationId: candidate.conversationId,
    conversationTitle: candidate.conversationTitle,
  });
  saveMemoryVault(vault);
  return vault.entries[0] ?? null;
}

export function deleteMemoryVaultEntry(idOrQuery: string): { deletedCount: number } {
  const needle = (idOrQuery || '').trim();
  if (!needle) return { deletedCount: 0 };
  const vault = loadMemoryVault();
  const before = vault.entries.length;
  const normNeedle = normalizeMemoryText(needle);
  vault.entries = vault.entries.filter((entry) => {
    if (entry.id === needle) return false;
    if (normNeedle && normNeedle.length >= 4 && normalizeMemoryText(entry.content).includes(normNeedle)) {
      return false;
    }
    return true;
  });
  const deletedCount = before - vault.entries.length;
  if (deletedCount > 0) saveMemoryVault(vault);
  return { deletedCount };
}

export function queryMemoryVault(query: string, limit = 14): {
  memories: LongTermMemoryEntry[];
  digests: ConversationDigest[];
} {
  const vault = loadMemoryVault();
  return retrieveRelevantLongTermMemories(query, vault.entries, vault.digests, limit);
}

export function registerMemoryVaultRoutes(app: Express): void {
  ensureVaultDir();

  app.get('/api/memory/vault', (req: Request, res: Response) => {
    const vault = loadMemoryVault();
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (q) {
      const results = retrieveRelevantLongTermMemories(q, vault.entries, vault.digests, 20);
      return res.json({ ...results, totalEntries: vault.entries.length, updatedAt: vault.updatedAt });
    }
    res.json(vault);
  });

  app.post('/api/memory/vault/save', (req: Request, res: Response) => {
    const body = req.body as Partial<LongTermMemoryEntry>;
    if (!body.content || typeof body.content !== 'string' || !body.content.trim()) {
      return res.status(400).json({ error: 'محتوى الذاكرة مطلوب' });
    }
    const saved = saveMemoryVaultEntry({
      id: typeof body.id === 'string' ? body.id : undefined,
      kind: body.kind,
      content: body.content,
      tags: Array.isArray(body.tags) ? body.tags : [],
      importance: typeof body.importance === 'number' ? body.importance : 3,
      conversationId: typeof body.conversationId === 'string' ? body.conversationId : undefined,
      conversationTitle: typeof body.conversationTitle === 'string' ? body.conversationTitle : undefined,
    });
    res.json({ ok: true, entry: saved, vault: loadMemoryVault() });
  });

  app.post('/api/memory/vault/self-note', (req: Request, res: Response) => {
    const body = req.body as { content?: string; tags?: string[]; importance?: number };
    const content = typeof body.content === 'string' ? body.content.trim() : '';
    if (!content) {
      return res.status(400).json({ error: 'نص الملاحظة الخاصة بنواة مطلوب' });
    }
    const saved = saveMemoryVaultEntry({
      kind: 'self',
      content: content.slice(0, 800),
      tags: Array.isArray(body.tags) ? body.tags.map(String).slice(0, 8) : ['nawa_self'],
      importance: typeof body.importance === 'number' ? Math.min(5, Math.max(1, body.importance)) : 4,
    });
    res.json({ ok: true, entry: saved, vault: loadMemoryVault() });
  });

  app.delete('/api/memory/vault/:id', (req: Request, res: Response) => {
    const result = deleteMemoryVaultEntry(req.params.id);
    res.json({ ok: true, ...result, vault: loadMemoryVault() });
  });

  app.post('/api/memory/vault/sync', (req: Request, res: Response) => {
    const body = req.body as {
      entries?: LongTermMemoryEntry[];
      digests?: ConversationDigest[];
    };
    const vault = loadMemoryVault();

    if (Array.isArray(body.entries)) {
      for (const item of body.entries.slice(0, 200)) {
        if (item && typeof item.content === 'string' && item.content.trim()) {
          vault.entries = upsertLongTermMemory(vault.entries, {
            id: item.id,
            kind: item.kind || 'fact',
            content: item.content,
            tags: Array.isArray(item.tags) ? item.tags : [],
            importance: typeof item.importance === 'number' ? item.importance : 3,
            conversationId: item.conversationId,
            conversationTitle: item.conversationTitle,
          });
        }
      }
    }

    if (Array.isArray(body.digests)) {
      const digestMap = new Map<string, ConversationDigest>();
      for (const d of vault.digests) {
        if (d?.conversationId) digestMap.set(d.conversationId, d);
      }
      for (const d of body.digests.slice(0, 120)) {
        if (d?.conversationId && typeof d.summary === 'string' && d.summary.trim()) {
          const prev = digestMap.get(d.conversationId);
          if (!prev || (d.updatedAt || 0) >= (prev.updatedAt || 0)) {
            digestMap.set(d.conversationId, d);
          }
        }
      }
      vault.digests = Array.from(digestMap.values())
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
        .slice(0, 120);
    }

    saveMemoryVault(vault);
    res.json({ ok: true, vault });
  });
}
