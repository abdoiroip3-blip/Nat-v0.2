import type { Express, Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { PushSubscription } from 'web-push';

const require = createRequire(import.meta.url);
const webpush = require('web-push') as typeof import('web-push');

const DATA_DIR = path.resolve(process.cwd(), 'data');
const VAPID_FILE = path.resolve(DATA_DIR, 'push-vapid.json');
const SUBS_FILE = path.resolve(DATA_DIR, 'push-subscriptions.json');
const SCHEDULED_FILE = path.resolve(DATA_DIR, 'push-scheduled.json');
const HISTORY_FILE = path.resolve(DATA_DIR, 'push-history.json');

interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

export interface PushNotificationPayload {
  title: string;
  body: string;
  tag?: string;
  url?: string;
  icon?: string;
  silent?: boolean;
}

export interface ScheduledPushJob {
  id: string;
  fireAt: number;
  delaySeconds: number;
  repeatEveryMinutes?: number;
  payload: PushNotificationPayload;
  createdAt: number;
}

export interface PushHistoryEntry {
  id: string;
  sentAt: number;
  title: string;
  body: string;
  silent: boolean;
  sent: number;
  failed: number;
  total: number;
  source: 'immediate' | 'scheduled' | 'test';
}

let vapidConfig: VapidConfig | null = null;
const scheduledTimers = new Map<string, ReturnType<typeof setTimeout>>();
let scheduledJobs: ScheduledPushJob[] = [];
let didRestoreSchedules = false;

function ensureDataDir(): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function getOrInitVapidConfig(): VapidConfig {
  if (vapidConfig) return vapidConfig;
  const envPub = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const envPriv = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const envSub = (process.env.VAPID_SUBJECT || 'mailto:nawa@example.com').trim();
  if (envPub && envPriv) {
    vapidConfig = { publicKey: envPub, privateKey: envPriv, subject: envSub };
  } else {
    ensureDataDir();
    if (fs.existsSync(VAPID_FILE)) {
      try {
        const saved = JSON.parse(fs.readFileSync(VAPID_FILE, 'utf8')) as Partial<VapidConfig>;
        if (saved.publicKey && saved.privateKey) {
          vapidConfig = {
            publicKey: saved.publicKey,
            privateKey: saved.privateKey,
            subject: saved.subject || envSub,
          };
        }
      } catch {
        // regenerate below
      }
    }
    if (!vapidConfig) {
      const keys = webpush.generateVAPIDKeys();
      vapidConfig = {
        publicKey: keys.publicKey,
        privateKey: keys.privateKey,
        subject: envSub,
      };
      try {
        fs.writeFileSync(VAPID_FILE, JSON.stringify(vapidConfig, null, 2), { mode: 0o600 });
      } catch {
        // in-memory fallback
      }
    }
  }
  webpush.setVapidDetails(vapidConfig.subject, vapidConfig.publicKey, vapidConfig.privateKey);
  return vapidConfig;
}

function loadSubscriptions(): PushSubscription[] {
  ensureDataDir();
  if (!fs.existsSync(SUBS_FILE)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(SUBS_FILE, 'utf8'));
    if (!Array.isArray(parsed)) return [];
    return parsed as PushSubscription[];
  } catch {
    return [];
  }
}

function saveSubscriptions(subs: PushSubscription[]): void {
  ensureDataDir();
  try {
    fs.writeFileSync(SUBS_FILE, JSON.stringify(subs.slice(-100), null, 2), { mode: 0o600 });
  } catch {
    // ignore write failures
  }
}

function loadScheduledJobsFromDisk(): ScheduledPushJob[] {
  ensureDataDir();
  if (!fs.existsSync(SCHEDULED_FILE)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(SCHEDULED_FILE, 'utf8'));
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is ScheduledPushJob =>
        Boolean(item && typeof item.id === 'string' && typeof item.fireAt === 'number' && item.payload?.body)
    );
  } catch {
    return [];
  }
}

function saveScheduledJobsToDisk(): void {
  ensureDataDir();
  try {
    const tmp = `${SCHEDULED_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(scheduledJobs.slice(-100), null, 2), 'utf8');
    fs.renameSync(tmp, SCHEDULED_FILE);
  } catch {
    // ignore write errors
  }
}

function loadHistory(): PushHistoryEntry[] {
  ensureDataDir();
  if (!fs.existsSync(HISTORY_FILE)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8'));
    if (!Array.isArray(parsed)) return [];
    return parsed as PushHistoryEntry[];
  } catch {
    return [];
  }
}

function appendHistory(entry: PushHistoryEntry): void {
  ensureDataDir();
  const next = [entry, ...loadHistory()].slice(0, 100);
  try {
    const tmp = `${HISTORY_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8');
    fs.renameSync(tmp, HISTORY_FILE);
  } catch {
    // ignore
  }
}

function isValidPushSubscription(raw: unknown): raw is PushSubscription {
  if (!raw || typeof raw !== 'object') return false;
  const sub = raw as Partial<PushSubscription>;
  if (typeof sub.endpoint !== 'string') return false;
  try {
    const u = new URL(sub.endpoint);
    if (u.protocol !== 'https:') return false;
  } catch {
    return false;
  }
  return Boolean(sub.keys && typeof sub.keys.p256dh === 'string' && typeof sub.keys.auth === 'string');
}

export async function sendWebPushToAll(
  payload: PushNotificationPayload,
  source: PushHistoryEntry['source'] = 'immediate'
): Promise<{ sent: number; failed: number; total: number }> {
  getOrInitVapidConfig();
  const subs = loadSubscriptions();
  const title = (payload.title || 'نواة').slice(0, 120);
  const body = (payload.body || '').slice(0, 400);
  const silent = Boolean(payload.silent);

  if (subs.length === 0) {
    appendHistory({
      id: `ph_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      sentAt: Date.now(),
      title,
      body,
      silent,
      sent: 0,
      failed: 0,
      total: 0,
      source,
    });
    return { sent: 0, failed: 0, total: 0 };
  }

  const jsonPayload = JSON.stringify({
    title,
    body,
    tag: (payload.tag || `nawa-${Date.now()}`).slice(0, 80),
    url: typeof payload.url === 'string' && payload.url.startsWith('/') ? payload.url : '/',
    icon: payload.icon || '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    silent,
  });

  const alive: PushSubscription[] = [];
  let sent = 0;
  let failed = 0;
  for (const sub of subs) {
    try {
      await webpush.sendNotification(sub, jsonPayload, { TTL: 86_400 });
      sent++;
      alive.push(sub);
    } catch (err: unknown) {
      failed++;
      const statusCode = (err as { statusCode?: number })?.statusCode;
      if (statusCode !== 404 && statusCode !== 410) {
        alive.push(sub);
      }
    }
  }
  if (alive.length !== subs.length) {
    saveSubscriptions(alive);
  }
  appendHistory({
    id: `ph_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    sentAt: Date.now(),
    title,
    body,
    silent,
    sent,
    failed,
    total: subs.length,
    source,
  });
  return { sent, failed, total: subs.length };
}

function armTimerForJob(job: ScheduledPushJob): void {
  const existing = scheduledTimers.get(job.id);
  if (existing) clearTimeout(existing);

  const MAX_TIMEOUT_MS = 2_147_000_000;
  const remaining = Math.max(0, job.fireAt - Date.now());
  const waitMs = Math.min(remaining, MAX_TIMEOUT_MS);

  const timer = setTimeout(() => {
    if (job.fireAt - Date.now() > 1000) {
      armTimerForJob(job);
      return;
    }
    void sendWebPushToAll(job.payload, 'scheduled').catch(() => {});

    if (job.repeatEveryMinutes && job.repeatEveryMinutes >= 1) {
      job.fireAt = Date.now() + job.repeatEveryMinutes * 60_000;
      job.delaySeconds = job.repeatEveryMinutes * 60;
      saveScheduledJobsToDisk();
      armTimerForJob(job);
    } else {
      scheduledTimers.delete(job.id);
      scheduledJobs = scheduledJobs.filter((j) => j.id !== job.id);
      saveScheduledJobsToDisk();
    }
  }, waitMs);

  timer.unref?.();
  scheduledTimers.set(job.id, timer);
}

function restoreScheduledJobs(): void {
  if (didRestoreSchedules) return;
  didRestoreSchedules = true;
  const saved = loadScheduledJobsFromDisk();
  const now = Date.now();
  const kept: ScheduledPushJob[] = [];
  for (const job of saved) {
    if (job.fireAt <= now) {
      if (job.repeatEveryMinutes && job.repeatEveryMinutes >= 1) {
        while (job.fireAt <= now) {
          job.fireAt += job.repeatEveryMinutes * 60_000;
        }
        kept.push(job);
      } else if (now - job.fireAt < 60_000) {
        // Missed by <1 min during restart: deliver right away
        job.fireAt = now + 1500;
        kept.push(job);
      }
      continue;
    }
    kept.push(job);
  }
  scheduledJobs = kept;
  saveScheduledJobsToDisk();
  for (const job of scheduledJobs) {
    armTimerForJob(job);
  }
}

export function scheduleWebPush(
  payload: PushNotificationPayload,
  delaySeconds = 0,
  repeatEveryMinutes?: number
): { id: string; fireAt: number; delaySeconds: number; repeatEveryMinutes?: number; silent: boolean } {
  restoreScheduledJobs();
  const safeDelay = Math.max(0, Math.min(604_800, Math.round(Number(delaySeconds) || 0)));
  const safeRepeat =
    typeof repeatEveryMinutes === 'number' && Number.isFinite(repeatEveryMinutes) && repeatEveryMinutes >= 1
      ? Math.min(10_080, Math.round(repeatEveryMinutes))
      : undefined;
  const id = `push_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const fireAt = Date.now() + safeDelay * 1000;
  const job: ScheduledPushJob = {
    id,
    fireAt,
    delaySeconds: safeDelay,
    repeatEveryMinutes: safeRepeat,
    payload: {
      title: (payload.title || 'نواة').slice(0, 120),
      body: (payload.body || '').slice(0, 400),
      tag: payload.tag,
      url: payload.url,
      icon: payload.icon,
      silent: Boolean(payload.silent),
    },
    createdAt: Date.now(),
  };
  scheduledJobs.push(job);
  saveScheduledJobsToDisk();
  armTimerForJob(job);
  return {
    id,
    fireAt,
    delaySeconds: safeDelay,
    repeatEveryMinutes: safeRepeat,
    silent: Boolean(job.payload.silent),
  };
}

export function listScheduledWebPushes(): ScheduledPushJob[] {
  restoreScheduledJobs();
  return [...scheduledJobs].sort((a, b) => a.fireAt - b.fireAt);
}

export function cancelScheduledWebPush(id: string): boolean {
  restoreScheduledJobs();
  const timer = scheduledTimers.get(id);
  if (timer) {
    clearTimeout(timer);
    scheduledTimers.delete(id);
  }
  const before = scheduledJobs.length;
  scheduledJobs = scheduledJobs.filter((j) => j.id !== id);
  const removed = scheduledJobs.length < before;
  if (removed) saveScheduledJobsToDisk();
  return removed;
}

export function getPushSubscriptionCount(): number {
  return loadSubscriptions().length;
}

export function registerPushRoutes(app: Express): void {
  getOrInitVapidConfig();
  restoreScheduledJobs();

  app.get('/api/push/vapid-public-key', (_req: Request, res: Response) => {
    const cfg = getOrInitVapidConfig();
    res.json({
      publicKey: cfg.publicKey,
      subscriptionCount: loadSubscriptions().length,
      scheduledCount: scheduledJobs.length,
    });
  });

  app.get('/api/push/scheduled', (_req: Request, res: Response) => {
    res.json({
      scheduled: listScheduledWebPushes(),
      subscriptionCount: loadSubscriptions().length,
    });
  });

  app.delete('/api/push/scheduled/:id', (req: Request, res: Response) => {
    const id = String(req.params.id || '').trim();
    const removed = cancelScheduledWebPush(id);
    if (!removed) {
      return res.status(404).json({ error: 'الإشعار المجدول غير موجود.' });
    }
    res.json({ ok: true, scheduled: listScheduledWebPushes() });
  });

  app.get('/api/push/history', (_req: Request, res: Response) => {
    res.json({ history: loadHistory() });
  });

  app.post('/api/push/subscribe', (req: Request, res: Response) => {
    const sub = req.body?.subscription;
    if (!isValidPushSubscription(sub)) {
      return res.status(400).json({ error: 'بيانات الاشتراك في الإشعارات غير صالحة.' });
    }
    const existing = loadSubscriptions().filter((s) => s.endpoint !== sub.endpoint);
    existing.push(sub);
    saveSubscriptions(existing);
    res.json({ ok: true, subscriptionCount: existing.length });
  });

  app.post('/api/push/unsubscribe', (req: Request, res: Response) => {
    const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint : '';
    const next = loadSubscriptions().filter((s) => s.endpoint !== endpoint);
    saveSubscriptions(next);
    res.json({ ok: true, subscriptionCount: next.length });
  });

  app.post('/api/push/test', async (_req: Request, res: Response) => {
    const result = await sendWebPushToAll(
      {
        title: 'نواة — اختبار إشعارات الخلفية',
        body: 'ممتاز! إشعارات نواة تعمل الآن حتى لو أغلقت التطبيق.',
        tag: 'nawa-push-test',
        url: '/',
      },
      'test'
    );
    res.json({ ok: result.sent > 0, ...result });
  });

  app.post('/api/push/send', async (req: Request, res: Response) => {
    const body = req.body as {
      title?: string;
      body?: string;
      tag?: string;
      url?: string;
      delaySeconds?: number;
      repeatEveryMinutes?: number;
      silent?: boolean;
    };
    const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim() : 'نواة';
    const messageBody = typeof body.body === 'string' ? body.body.trim() : '';
    if (!messageBody) return res.status(400).json({ error: 'نص الإشعار مطلوب.' });

    const delaySeconds = Number(body.delaySeconds || 0);
    const repeatEveryMinutes = Number(body.repeatEveryMinutes || 0);
    const silent = Boolean(body.silent);
    if (delaySeconds > 0 || repeatEveryMinutes >= 1) {
      const scheduled = scheduleWebPush(
        { title, body: messageBody, tag: body.tag, url: body.url, silent },
        delaySeconds > 0 ? delaySeconds : repeatEveryMinutes * 60,
        repeatEveryMinutes >= 1 ? repeatEveryMinutes : undefined
      );
      return res.json({ ok: true, scheduled });
    }
    const result = await sendWebPushToAll(
      { title, body: messageBody, tag: body.tag, url: body.url, silent },
      'immediate'
    );
    res.json({ ok: true, ...result });
  });
}
