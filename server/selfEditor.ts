import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Express, Request, Response } from 'express';

const DEFAULT_ROOT = process.cwd();
const MAX_FILE_BYTES = 256 * 1024; // 256 KB safety cap per read/write
const MAX_LIST_RESULTS = 200;
const MAX_BACKUPS = 40;

const BLOCKED_DIRS = new Set([
  'node_modules',
  '.git',
  '.aistudio',
  'dist',
  'build',
  'coverage',
  '.data',
  'data',
]);

const BLOCKED_FILE_PATTERNS = [
  /^\.env(?:\.|$)/i,
  /\.pem$/i,
  /\.key$/i,
  /\.p12$/i,
  /\.pfx$/i,
  /^push-vapid\.json$/i,
  /credentials.*\.json$/i,
  /service-?account.*\.json$/i,
];

const CRITICAL_DELETE_PROTECTED = new Set([
  'package.json',
  'index.html',
  'server.ts',
  'tsconfig.json',
  'vite.config.ts',
  'src/main.tsx',
  'src/App.tsx',
]);

export interface SelfEditBackupRecord {
  id: string;
  relPath: string;
  action: 'write' | 'patch' | 'delete';
  reason?: string;
  existed: boolean;
  backupFilename: string | null;
  createdAt: number;
  sizeBytes: number;
}

export interface SelfEditorOptions {
  rootDir?: string;
  backupsDir?: string;
}

export interface SelfFileListItem {
  path: string;
  sizeBytes: number;
  updatedAt: number;
}

export interface SelfFileReadResult {
  path: string;
  totalLines: number;
  startLine: number;
  endLine: number;
  content: string;
  truncated: boolean;
}

export interface SelfFileMutateResult {
  ok: boolean;
  path: string;
  action: 'write' | 'patch' | 'delete' | 'revert';
  backupId?: string;
  summary: string;
  replacements?: number;
}

function getPaths(opts?: SelfEditorOptions) {
  const rootDir = path.resolve(opts?.rootDir || DEFAULT_ROOT);
  const backupsDir = path.resolve(
    opts?.backupsDir || path.join(rootDir, '.data', 'self-edit-backups')
  );
  const indexFile = path.join(backupsDir, 'index.json');
  return { rootDir, backupsDir, indexFile };
}

function ensureBackupsDir(opts?: SelfEditorOptions) {
  const { backupsDir, indexFile } = getPaths(opts);
  fs.mkdirSync(backupsDir, { recursive: true });
  if (!fs.existsSync(indexFile)) {
    fs.writeFileSync(indexFile, '[]', 'utf8');
  }
}

function isBlockedRelativePath(relPath: string): string | null {
  const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.includes('\0')) {
    return 'مسار الملف غير صالح.';
  }
  const parts = normalized.split('/');
  for (const part of parts) {
    if (!part || part === '.' || part === '..') {
      return 'لا يُسمح بالتنقل خارج مجلد التطبيق.';
    }
    if (BLOCKED_DIRS.has(part)) {
      return `المجلد "${part}" محمي أو مولّد تلقائياً.`;
    }
  }
  const baseName = parts[parts.length - 1];
  for (const pat of BLOCKED_FILE_PATTERNS) {
    if (pat.test(baseName) && baseName !== '.env.example') {
      return `الملف "${baseName}" يحتوي أسراراً أو مفاتيح ولا يمكن الوصول إليه.`;
    }
  }
  return null;
}

function resolveSafeAppPath(rawRelPath: string, opts?: SelfEditorOptions): { fullPath: string; relPath: string } {
  const { rootDir } = getPaths(opts);
  const cleaned = String(rawRelPath || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '')
    .replace(/^\/+/, '');

  const blockReason = isBlockedRelativePath(cleaned);
  if (blockReason) {
    throw new Error(blockReason);
  }

  const resolved = path.resolve(rootDir, cleaned);
  if (resolved !== rootDir && !resolved.startsWith(rootDir + path.sep)) {
    throw new Error('المسار خارج حدود ملفات التطبيق.');
  }

  // Symlink escape guard for existing paths or closest existing parent
  let checkPath = resolved;
  while (!fs.existsSync(checkPath)) {
    const parent = path.dirname(checkPath);
    if (parent === checkPath) break;
    checkPath = parent;
  }
  if (fs.existsSync(checkPath)) {
    const realRoot = fs.realpathSync(rootDir);
    const realTarget = fs.realpathSync(checkPath);
    if (realTarget !== realRoot && !realTarget.startsWith(realRoot + path.sep)) {
      throw new Error('تم حظر رابط رمزي يشير خارج مجلد التطبيق.');
    }
  }

  return {
    fullPath: resolved,
    relPath: path.relative(rootDir, resolved).replace(/\\/g, '/'),
  };
}

function loadBackupRecords(opts?: SelfEditorOptions): SelfEditBackupRecord[] {
  ensureBackupsDir(opts);
  const { indexFile } = getPaths(opts);
  try {
    const raw = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
    return Array.isArray(raw) ? (raw as SelfEditBackupRecord[]) : [];
  } catch {
    return [];
  }
}

function saveBackupRecords(records: SelfEditBackupRecord[], opts?: SelfEditorOptions) {
  ensureBackupsDir(opts);
  const { backupsDir, indexFile } = getPaths(opts);
  const trimmed = records.slice(0, MAX_BACKUPS);
  const dropped = records.slice(MAX_BACKUPS);
  for (const old of dropped) {
    if (old.backupFilename) {
      const bp = path.join(backupsDir, path.basename(old.backupFilename));
      if (fs.existsSync(bp)) {
        try {
          fs.unlinkSync(bp);
        } catch {
          // ignore
        }
      }
    }
  }
  fs.writeFileSync(indexFile, JSON.stringify(trimmed, null, 2), 'utf8');
}

function createBackup(
  relPath: string,
  fullPath: string,
  action: 'write' | 'patch' | 'delete',
  reason?: string,
  opts?: SelfEditorOptions
): SelfEditBackupRecord {
  ensureBackupsDir(opts);
  const { backupsDir } = getPaths(opts);
  const id = `bak_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const existed = fs.existsSync(fullPath) && fs.statSync(fullPath).isFile();
  let backupFilename: string | null = null;
  let sizeBytes = 0;
  if (existed) {
    const buf = fs.readFileSync(fullPath);
    sizeBytes = buf.byteLength;
    backupFilename = `${id}.bak`;
    fs.writeFileSync(path.join(backupsDir, backupFilename), buf);
  }
  const record: SelfEditBackupRecord = {
    id,
    relPath,
    action,
    reason: reason ? reason.slice(0, 180) : undefined,
    existed,
    backupFilename,
    createdAt: Date.now(),
    sizeBytes,
  };
  const prev = loadBackupRecords(opts);
  saveBackupRecords([record, ...prev], opts);
  return record;
}

function validateBeforeWrite(relPath: string, content: string): void {
  if (Buffer.byteLength(content, 'utf8') > MAX_FILE_BYTES) {
    throw new Error(`حجم الملف يتجاوز الحد المسموح (${Math.round(MAX_FILE_BYTES / 1024)} KB).`);
  }
  if (relPath.toLowerCase().endsWith('.json')) {
    try {
      JSON.parse(content);
    } catch (err) {
      throw new Error(
        `محتوى JSON غير صالح في ${relPath}: ${err instanceof Error ? err.message : 'خطأ صياغة'}`
      );
    }
  }
}

export function listAppFiles(
  params?: { dir?: string; query?: string; limit?: number },
  opts?: SelfEditorOptions
): SelfFileListItem[] {
  const { rootDir } = getPaths(opts);
  const limit = Math.max(1, Math.min(MAX_LIST_RESULTS, Math.round(params?.limit || 120)));
  const q = (params?.query || '').trim().toLowerCase();

  let startDir = rootDir;
  if (params?.dir && params.dir.trim() && params.dir.trim() !== '.' && params.dir.trim() !== '/') {
    const safe = resolveSafeAppPath(params.dir.trim(), opts);
    startDir = safe.fullPath;
  }
  if (!fs.existsSync(startDir) || !fs.statSync(startDir).isDirectory()) {
    return [];
  }

  const results: SelfFileListItem[] = [];
  const walk = (dirPath: string) => {
    if (results.length >= limit) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dirPath, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of entries) {
      if (results.length >= limit) return;
      if (BLOCKED_DIRS.has(ent.name)) continue;
      const full = path.join(dirPath, ent.name);
      const rel = path.relative(rootDir, full).replace(/\\/g, '/');
      if (ent.isDirectory()) {
        walk(full);
      } else if (ent.isFile()) {
        if (isBlockedRelativePath(rel)) continue;
        if (q && !rel.toLowerCase().includes(q)) continue;
        try {
          const st = fs.statSync(full);
          results.push({
            path: rel,
            sizeBytes: st.size,
            updatedAt: st.mtimeMs,
          });
        } catch {
          // ignore unreadable files
        }
      }
    }
  };
  walk(startDir);
  return results;
}

export function readAppFile(
  rawRelPath: string,
  startLine?: number,
  endLine?: number,
  opts?: SelfEditorOptions
): SelfFileReadResult {
  const { fullPath, relPath } = resolveSafeAppPath(rawRelPath, opts);
  if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
    throw new Error(`الملف غير موجود: ${relPath}`);
  }
  const st = fs.statSync(fullPath);
  if (st.size > MAX_FILE_BYTES * 2) {
    throw new Error(`الملف "${relPath}" كبير جداً للقراءة دفعة واحدة (${Math.round(st.size / 1024)} KB).`);
  }
  const raw = fs.readFileSync(fullPath, 'utf8');
  const lines = raw.split(/\r?\n/);
  const totalLines = lines.length;
  const s = Math.max(1, Math.min(totalLines, Math.round(startLine || 1)));
  const e = Math.max(s, Math.min(totalLines, Math.round(endLine || Math.min(totalLines, s + 399))));
  const slice = lines.slice(s - 1, e);
  const formatted = slice.map((line, i) => `${s + i}: ${line}`).join('\n');
  const truncated = formatted.length > MAX_FILE_BYTES;
  return {
    path: relPath,
    totalLines,
    startLine: s,
    endLine: e,
    content: truncated ? formatted.slice(0, MAX_FILE_BYTES) : formatted,
    truncated,
  };
}

export function writeAppFile(
  rawRelPath: string,
  content: string,
  reason?: string,
  opts?: SelfEditorOptions
): SelfFileMutateResult {
  const { fullPath, relPath } = resolveSafeAppPath(rawRelPath, opts);
  if (typeof content !== 'string') {
    throw new Error('محتوى الملف يجب أن يكون نصاً.');
  }
  validateBeforeWrite(relPath, content);
  const backup = createBackup(relPath, fullPath, 'write', reason, opts);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content, 'utf8');
  return {
    ok: true,
    path: relPath,
    action: 'write',
    backupId: backup.id,
    summary: backup.existed
      ? `تم تحديث الملف ${relPath} (نسخة احتياطية: ${backup.id}).`
      : `تم إنشاء الملف ${relPath} (${Buffer.byteLength(content, 'utf8')} بايت).`,
  };
}

export function patchAppFile(
  rawRelPath: string,
  target: string,
  replacement: string,
  allowMultiple = false,
  reason?: string,
  opts?: SelfEditorOptions
): SelfFileMutateResult {
  const { fullPath, relPath } = resolveSafeAppPath(rawRelPath, opts);
  if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
    throw new Error(`الملف غير موجود: ${relPath}`);
  }
  if (!target) {
    throw new Error('النص المستهدف للاستبدال فارغ.');
  }
  const current = fs.readFileSync(fullPath, 'utf8');
  const firstIdx = current.indexOf(target);
  if (firstIdx === -1) {
    throw new Error(`تعذر العثور على النص المستهدف داخل ${relPath}. اقرئي الملف أولاً وتأكدي من تطابق المسافات والأسطر.`);
  }
  const parts = current.split(target);
  const count = parts.length - 1;
  if (!allowMultiple && count > 1) {
    throw new Error(`النص المستهدف مكرر ${count} مرات في ${relPath}. حددي سياقاً أدق أو مرري allowMultiple=true.`);
  }
  const updated = allowMultiple
    ? parts.join(replacement)
    : current.slice(0, firstIdx) + replacement + current.slice(firstIdx + target.length);

  validateBeforeWrite(relPath, updated);
  const backup = createBackup(relPath, fullPath, 'patch', reason, opts);
  fs.writeFileSync(fullPath, updated, 'utf8');
  return {
    ok: true,
    path: relPath,
    action: 'patch',
    backupId: backup.id,
    replacements: allowMultiple ? count : 1,
    summary: `تم تعديل ${relPath} (${allowMultiple ? count : 1} استبدال، نسخة احتياطية: ${backup.id}).`,
  };
}

export function deleteAppFile(
  rawRelPath: string,
  reason?: string,
  opts?: SelfEditorOptions
): SelfFileMutateResult {
  const { fullPath, relPath } = resolveSafeAppPath(rawRelPath, opts);
  if (CRITICAL_DELETE_PROTECTED.has(relPath)) {
    throw new Error(`لا يمكن حذف الملف الأساسي "${relPath}" لحماية التطبيق من التوقف. يمكنكِ تعديله عبر app_patch_file.`);
  }
  if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
    throw new Error(`الملف غير موجود: ${relPath}`);
  }
  const backup = createBackup(relPath, fullPath, 'delete', reason, opts);
  fs.unlinkSync(fullPath);
  return {
    ok: true,
    path: relPath,
    action: 'delete',
    backupId: backup.id,
    summary: `تم حذف الملف ${relPath} (قابل للاسترجاع عبر النسخة الاحتياطية: ${backup.id}).`,
  };
}

export function listAppBackups(limit = 25, opts?: SelfEditorOptions): SelfEditBackupRecord[] {
  return loadBackupRecords(opts).slice(0, Math.max(1, Math.min(MAX_BACKUPS, limit)));
}

export function revertAppFile(
  backupIdOrPath: string,
  opts?: SelfEditorOptions
): SelfFileMutateResult {
  const key = String(backupIdOrPath || '').trim();
  if (!key) throw new Error('حددي معرّف النسخة الاحتياطية أو مسار الملف.');
  const records = loadBackupRecords(opts);
  const target =
    records.find((r) => r.id === key) ||
    records.find((r) => r.relPath === key.replace(/^\/+/, ''));
  if (!target) {
    throw new Error(`لم يُعثر على نسخة احتياطية مطابقة لـ "${key}".`);
  }
  const { backupsDir } = getPaths(opts);
  const { fullPath, relPath } = resolveSafeAppPath(target.relPath, opts);
  if (!target.existed) {
    if (fs.existsSync(fullPath)) {
      fs.unlinkSync(fullPath);
    }
    saveBackupRecords(
      records.filter((r) => r.id !== target.id),
      opts
    );
    return {
      ok: true,
      path: relPath,
      action: 'revert',
      backupId: target.id,
      summary: `تم التراجع عن إنشاء الملف ${relPath} وحذفه.`,
    };
  }
  if (!target.backupFilename) {
    throw new Error(`ملف النسخة الاحتياطية غير متوفر لـ ${relPath}.`);
  }
  const bp = path.join(backupsDir, path.basename(target.backupFilename));
  if (!fs.existsSync(bp)) {
    throw new Error(`ملف النسخة الاحتياطية مفقود لـ ${relPath}.`);
  }
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.copyFileSync(bp, fullPath);
  saveBackupRecords(
    records.filter((r) => r.id !== target.id),
    opts
  );
  return {
    ok: true,
    path: relPath,
    action: 'revert',
    backupId: target.id,
    summary: `تم استرجاع النسخة السابقة من ${relPath} بنجاح.`,
  };
}

export function registerSelfEditorRoutes(app: Express): void {
  app.get('/api/self/files', (req: Request, res: Response) => {
    try {
      const dir = typeof req.query.dir === 'string' ? req.query.dir : undefined;
      const query = typeof req.query.query === 'string' ? req.query.query : undefined;
      const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined;
      const files = listAppFiles({ dir, query, limit });
      res.json({ ok: true, files });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر عرض الملفات' });
    }
  });

  app.get('/api/self/file', (req: Request, res: Response) => {
    try {
      const relPath = typeof req.query.path === 'string' ? req.query.path : '';
      const startLine = typeof req.query.startLine === 'string' ? Number(req.query.startLine) : undefined;
      const endLine = typeof req.query.endLine === 'string' ? Number(req.query.endLine) : undefined;
      const file = readAppFile(relPath, startLine, endLine);
      res.json({ ok: true, file });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر قراءة الملف' });
    }
  });

  app.post('/api/self/file', (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as { path?: string; content?: string; reason?: string };
      const result = writeAppFile(String(body.path || ''), String(body.content ?? ''), body.reason);
      res.json(result);
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر حفظ الملف' });
    }
  });

  app.post('/api/self/patch', (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as {
        path?: string;
        target?: string;
        replacement?: string;
        allowMultiple?: boolean;
        reason?: string;
      };
      const result = patchAppFile(
        String(body.path || ''),
        String(body.target ?? ''),
        String(body.replacement ?? ''),
        Boolean(body.allowMultiple),
        body.reason
      );
      res.json(result);
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر تعديل الملف' });
    }
  });

  app.delete('/api/self/file', (req: Request, res: Response) => {
    try {
      const relPath = typeof req.query.path === 'string' ? req.query.path : '';
      const reason = typeof req.query.reason === 'string' ? req.query.reason : undefined;
      const result = deleteAppFile(relPath, reason);
      res.json(result);
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر حذف الملف' });
    }
  });

  app.get('/api/self/backups', (_req: Request, res: Response) => {
    try {
      res.json({ ok: true, backups: listAppBackups(40) });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر جلب النسخ الاحتياطية' });
    }
  });

  app.post('/api/self/revert', (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as { backupId?: string; path?: string };
      const result = revertAppFile(String(body.backupId || body.path || ''));
      res.json(result);
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر التراجع عن التعديل' });
    }
  });
}
