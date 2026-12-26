import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';

export type AndroidBridgeAction =
  | 'tap'
  | 'tap_text'
  | 'double_tap'
  | 'long_press'
  | 'swipe'
  | 'scroll_down'
  | 'scroll_up'
  | 'text'
  | 'key'
  | 'launch'
  | 'open_url'
  | 'uninstall'
  | 'app_info'
  | 'wait'
  | 'read_screen'
  | 'screenshot';

export interface AndroidBridgeCommand {
  id: string;
  action: AndroidBridgeAction;
  x?: number;
  y?: number;
  x2?: number;
  y2?: number;
  durationMs?: number;
  text?: string;
  keyCode?: number;
  packageName?: string;
  url?: string;
  note?: string;
  createdAt: number;
  status: 'pending' | 'dispatched' | 'done' | 'failed';
  result?: string;
  finishedAt?: number;
}

export interface AndroidScreenNode {
  text?: string;
  desc?: string;
  resourceId?: string;
  className?: string;
  clickable?: boolean;
  centerX?: number;
  centerY?: number;
  bounds?: string;
}

export interface AndroidScreenSnapshot {
  appPackage?: string;
  appLabel?: string;
  windowTitle?: string;
  rawText?: string;
  nodes: AndroidScreenNode[];
  screenshotBase64?: string;
  screenshotMimeType?: string;
  screenWidth?: number;
  screenHeight?: number;
  updatedAt: number;
}

const MAX_QUEUE = 40;
const MAX_HISTORY = 30;
const MAX_SCREENSHOT_B64 = 3_600_000; // ~2.7 MB image safety cap for modern Android displays
const MAX_NODES = 80;
const CONNECTED_WINDOW_MS = 20_000;

let lastHeartbeatAt = 0;
let deviceInfo: { model?: string; androidVersion?: string; backend?: string } = {};
let latestScreen: AndroidScreenSnapshot | null = null;
const pendingQueue: AndroidBridgeCommand[] = [];
const historyList: AndroidBridgeCommand[] = [];
const ackWaiters = new Map<string, Array<(cmd: AndroidBridgeCommand | null) => void>>();
const screenWaiters: Array<{ sinceTs: number; resolve: (snap: AndroidScreenSnapshot | null) => void }> = [];

const ALLOWED_ACTIONS = new Set<AndroidBridgeAction>([
  'tap',
  'tap_text',
  'double_tap',
  'long_press',
  'swipe',
  'scroll_down',
  'scroll_up',
  'text',
  'key',
  'launch',
  'open_url',
  'uninstall',
  'app_info',
  'wait',
  'read_screen',
  'screenshot',
]);

const KNOWN_ANDROID_PACKAGES: Array<{ pkg: string; aliases: string[] }> = [
  { pkg: 'com.android.vending', aliases: ['play store', 'playstore', 'google play', 'بلاي ستور', 'بلاي سطور', 'بلايستور', 'بلايسطور', 'متجر بلاي', 'متجر جوجل', 'جوجل بلاي', 'المتجر', 'متجر التطبيقات'] },
  { pkg: 'com.whatsapp', aliases: ['whatsapp', 'واتساب', 'واتس', 'الواتس', 'الواتساب'] },
  { pkg: 'org.telegram.messenger', aliases: ['telegram', 'تيليجرام', 'تليجرام', 'تلجرام', 'تلي'] },
  { pkg: 'com.instagram.android', aliases: ['instagram', 'انستغرام', 'انستقرام', 'انستا'] },
  { pkg: 'com.zhiliaoapp.musically', aliases: ['tiktok', 'تيك توك', 'تيكتوك'] },
  { pkg: 'com.google.android.youtube', aliases: ['youtube', 'يوتيوب', 'اليوتيوب'] },
  { pkg: 'com.snapchat.android', aliases: ['snapchat', 'سناب', 'سناب شات'] },
  { pkg: 'com.twitter.android', aliases: ['twitter', 'x', 'تويتر', 'اكس'] },
  { pkg: 'com.facebook.katana', aliases: ['facebook', 'فيسبوك', 'فيس بوك'] },
  { pkg: 'com.facebook.orca', aliases: ['messenger', 'ماسنجر', 'مسنجر'] },
  { pkg: 'com.discord', aliases: ['discord', 'ديسكورد'] },
  { pkg: 'com.spotify.music', aliases: ['spotify', 'سبوتيفاي', 'سبوتيفي'] },
  { pkg: 'com.netflix.mediaclient', aliases: ['netflix', 'نتفليكس', 'نتفلكس'] },
  { pkg: 'com.lemon.lvoverseas', aliases: ['capcut', 'كاب كات', 'كابكات'] },
  { pkg: 'com.android.chrome', aliases: ['chrome', 'كروم', 'المتصفح'] },
  { pkg: 'com.android.settings', aliases: ['settings', 'الاعدادات', 'الضبط'] },
  { pkg: 'com.google.android.gm', aliases: ['gmail', 'جيميل', 'البريد'] },
  { pkg: 'com.google.android.apps.maps', aliases: ['maps', 'خرائط جوجل', 'الخرائط', 'خرائط'] },
  { pkg: 'com.tencent.ig', aliases: ['pubg', 'pubg mobile', 'ببجي', 'بابجي'] },
  { pkg: 'com.dts.freefireth', aliases: ['free fire', 'freefire', 'فري فاير', 'فريفاير'] },
  { pkg: 'com.roblox.client', aliases: ['roblox', 'روبلوكس', 'روبلكس'] },
  { pkg: 'com.mojang.minecraftpe', aliases: ['minecraft', 'ماين كرافت', 'ماينكرافت'] },
  { pkg: 'com.activision.callofduty.shooter', aliases: ['call of duty', 'codm', 'كول اوف ديوتي', 'كود موبايل'] },
  { pkg: 'com.supercell.brawlstars', aliases: ['brawl stars', 'براول ستارز', 'براول'] },
  { pkg: 'com.supercell.clashroyale', aliases: ['clash royale', 'كلاش رويال'] },
  { pkg: 'com.supercell.clashofclans', aliases: ['clash of clans', 'كلاش اوف كلانس'] },
  { pkg: 'com.openai.chatgpt', aliases: ['chatgpt', 'شات جي بي تي'] },
  { pkg: 'com.github.android', aliases: ['github', 'جيت هاب', 'غيت هاب'] },
  { pkg: 'com.google.android.apps.translate', aliases: ['translate', 'الترجمة', 'ترجمة جوجل'] },
  { pkg: 'com.google.android.calculator', aliases: ['calculator', 'الحاسبة', 'حاسبة'] },
];

export function normalizeArabicForUiMatch(raw: string): string {
  return (raw || '')
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[\u064B-\u0652]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function resolveAndroidPackageName(raw: string | undefined): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z0-9_]+)+$/.test(trimmed)) {
    return trimmed;
  }
  const norm = normalizeArabicForUiMatch(trimmed).replace(/^(?:تطبيق|برنامج|لعبه|اللعبه|التطبيق|البرنامج)\s+/, '').trim();
  for (const entry of KNOWN_ANDROID_PACKAGES) {
    for (const alias of entry.aliases) {
      const aNorm = normalizeArabicForUiMatch(alias);
      if (norm === aNorm || (aNorm.length >= 3 && norm.includes(aNorm))) {
        return entry.pkg;
      }
    }
  }
  return undefined;
}

export function findNodeCenterByText(
  nodes: AndroidScreenNode[],
  targetText: string
): { x: number; y: number; label: string; node: AndroidScreenNode } | null {
  const query = normalizeArabicForUiMatch(targetText);
  if (!query || !Array.isArray(nodes) || nodes.length === 0) return null;

  let best: { score: number; x: number; y: number; label: string; node: AndroidScreenNode } | null = null;
  for (const node of nodes) {
    if (node.centerX === undefined || node.centerY === undefined) continue;
    const label = (node.text || node.desc || node.resourceId || '').trim();
    if (!label) continue;
    const textNorm = normalizeArabicForUiMatch(node.text || '');
    const descNorm = normalizeArabicForUiMatch(node.desc || '');
    const idNorm = normalizeArabicForUiMatch(node.resourceId || '');

    let score = 0;
    if (textNorm === query || descNorm === query) {
      score = 100;
    } else if (textNorm.startsWith(query) || descNorm.startsWith(query)) {
      score = 80;
    } else if (textNorm.includes(query) || descNorm.includes(query)) {
      score = 65;
    } else if (query.length >= 3 && (query.includes(textNorm) && textNorm.length >= 3)) {
      score = 45;
    } else if (idNorm && idNorm.includes(query)) {
      score = 35;
    }
    if (score === 0) continue;
    if (node.clickable) score += 15;
    if (!best || score > best.score) {
      best = { score, x: node.centerX, y: node.centerY, label, node };
    }
  }
  return best ? { x: best.x, y: best.y, label: best.label, node: best.node } : null;
}

function safeNum(v: unknown, min: number, max: number): number | undefined {
  const n = Number(v);
  if (!Number.isFinite(n)) return undefined;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function safeCleanText(v: unknown, maxLen: number): string | undefined {
  if (typeof v !== 'string') return undefined;
  const trimmed = v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim();
  return trimmed ? trimmed.slice(0, maxLen) : undefined;
}

/**
 * Parses Android `uiautomator dump` XML into compact clickable/text nodes with tap centers.
 */
export function parseUiAutomatorXml(xml: string): AndroidScreenNode[] {
  if (!xml || typeof xml !== 'string') return [];
  const nodes: AndroidScreenNode[] = [];
  const nodeRe = /<node\b([^>]+?)\/?>/g;
  let match: RegExpExecArray | null;
  while ((match = nodeRe.exec(xml)) !== null && nodes.length < MAX_NODES) {
    const attrs = match[1];
    const getAttr = (name: string): string | undefined => {
      const m = attrs.match(new RegExp(`${name}="([^"]*)"`));
      return m?.[1]?.trim() || undefined;
    };
    const text = getAttr('text');
    const desc = getAttr('content-desc');
    const resourceId = getAttr('resource-id');
    const clickable = getAttr('clickable') === 'true';
    const bounds = getAttr('bounds');
    if (!text && !desc && !(clickable && resourceId)) continue;

    let centerX: number | undefined;
    let centerY: number | undefined;
    if (bounds) {
      const bm = bounds.match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
      if (bm) {
        centerX = Math.round((Number(bm[1]) + Number(bm[3])) / 2);
        centerY = Math.round((Number(bm[2]) + Number(bm[4])) / 2);
      }
    }
    nodes.push({
      text: text?.slice(0, 100),
      desc: desc?.slice(0, 100),
      resourceId: resourceId?.split('/').pop()?.slice(0, 60),
      className: getAttr('class')?.split('.').pop()?.slice(0, 40),
      clickable,
      centerX,
      centerY,
      bounds,
    });
  }
  return nodes;
}

export function resetAndroidBridgeStateForTest(): void {
  lastHeartbeatAt = 0;
  deviceInfo = {};
  latestScreen = null;
  pendingQueue.length = 0;
  historyList.length = 0;
  ackWaiters.clear();
  screenWaiters.length = 0;
}

export function recordAndroidHeartbeat(info?: { model?: string; androidVersion?: string; backend?: string }): void {
  lastHeartbeatAt = Date.now();
  if (info) {
    deviceInfo = {
      model: safeCleanText(info.model, 80) ?? deviceInfo.model,
      androidVersion: safeCleanText(info.androidVersion, 32) ?? deviceInfo.androidVersion,
      backend: safeCleanText(info.backend, 40) ?? deviceInfo.backend,
    };
  }
}

export function updateAndroidScreenSnapshot(input: {
  appPackage?: string;
  appLabel?: string;
  windowTitle?: string;
  rawText?: string;
  uiXml?: string;
  nodes?: AndroidScreenNode[];
  screenshotBase64?: string;
  screenshotMimeType?: string;
  screenWidth?: number;
  screenHeight?: number;
}): AndroidScreenSnapshot {
  recordAndroidHeartbeat();
  const parsedNodes =
    Array.isArray(input.nodes) && input.nodes.length > 0
      ? input.nodes.slice(0, MAX_NODES)
      : input.uiXml
      ? parseUiAutomatorXml(input.uiXml)
      : [];

  let cleanB64 = latestScreen?.screenshotBase64;
  let cleanMime = latestScreen?.screenshotMimeType;
  if (typeof input.screenshotBase64 === 'string' && input.screenshotBase64.trim()) {
    const raw = input.screenshotBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '').replace(/\s+/g, '');
    if (raw.length <= MAX_SCREENSHOT_B64 && /^[A-Za-z0-9+/=]+$/.test(raw)) {
      cleanB64 = raw;
      cleanMime =
        input.screenshotMimeType === 'image/jpeg' || input.screenshotMimeType === 'image/webp'
          ? input.screenshotMimeType
          : 'image/png';
    }
  }

  latestScreen = {
    appPackage: safeCleanText(input.appPackage, 120) ?? latestScreen?.appPackage,
    appLabel: safeCleanText(input.appLabel, 120) ?? latestScreen?.appLabel,
    windowTitle: safeCleanText(input.windowTitle, 160) ?? latestScreen?.windowTitle,
    rawText: safeCleanText(input.rawText, 4000),
    nodes: parsedNodes,
    screenshotBase64: cleanB64,
    screenshotMimeType: cleanMime,
    screenWidth: safeNum(input.screenWidth, 100, 5000) ?? latestScreen?.screenWidth,
    screenHeight: safeNum(input.screenHeight, 100, 5000) ?? latestScreen?.screenHeight,
    updatedAt: Date.now(),
  };
  for (let i = screenWaiters.length - 1; i >= 0; i -= 1) {
    if (latestScreen.updatedAt > screenWaiters[i].sinceTs) {
      const w = screenWaiters.splice(i, 1)[0];
      w.resolve(latestScreen);
    }
  }
  return latestScreen;
}

export function queueAndroidCommand(input: {
  action: string;
  x?: number;
  y?: number;
  x2?: number;
  y2?: number;
  durationMs?: number;
  text?: string;
  keyCode?: number;
  packageName?: string;
  url?: string;
  note?: string;
}): AndroidBridgeCommand {
  const action = String(input.action || '').trim() as AndroidBridgeAction;
  if (!ALLOWED_ACTIONS.has(action)) {
    throw new Error(`إجراء أندرويد غير مدعوم: ${action}`);
  }
  const rawPkgInput = safeCleanText(input.packageName, 140);
  const resolvedPkg =
    rawPkgInput && !/^[a-zA-Z][a-zA-Z0-9_.]*$/.test(rawPkgInput)
      ? resolveAndroidPackageName(rawPkgInput)
      : rawPkgInput;
  const safePkg = resolvedPkg;
  if (safePkg && !/^[a-zA-Z][a-zA-Z0-9_.]*$/.test(safePkg)) {
    throw new Error('اسم حزمة التطبيق غير صالح.');
  }
  if (rawPkgInput && !resolvedPkg) {
    throw new Error(`اسم حزمة التطبيق غير صالح: ${rawPkgInput}`);
  }
  const safeUrl = safeCleanText(input.url, 1000);
  if (safeUrl && !/^https?:\/\//i.test(safeUrl) && !/^[a-z][a-z0-9+.-]*:/i.test(safeUrl)) {
    throw new Error('الرابط غير صالح.');
  }
  if (safeUrl && /^(?:javascript|vbscript|file|data):/i.test(safeUrl)) {
    throw new Error('رابط محظور لأسباب أمنية.');
  }

  const cmd: AndroidBridgeCommand = {
    id: `ac_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
    action,
    x: safeNum(input.x, 0, 5000),
    y: safeNum(input.y, 0, 5000),
    x2: safeNum(input.x2, 0, 5000),
    y2: safeNum(input.y2, 0, 5000),
    durationMs: safeNum(input.durationMs, 50, 6000),
    text: safeCleanText(input.text, 500),
    keyCode: safeNum(input.keyCode, 0, 400),
    packageName: safePkg,
    url: safeUrl,
    note: safeCleanText(input.note, 200),
    createdAt: Date.now(),
    status: 'pending',
  };

  if (action === 'tap' || action === 'double_tap' || action === 'long_press') {
    if (cmd.x === undefined || cmd.y === undefined) {
      throw new Error('إحداثيات الضغط (x, y) مطلوبة.');
    }
  }
  if (action === 'tap_text') {
    if (!cmd.text) {
      throw new Error('النص المطلوب الضغط عليه (text) مطلوب.');
    }
  }
  if (action === 'swipe') {
    if (cmd.x === undefined || cmd.y === undefined || cmd.x2 === undefined || cmd.y2 === undefined) {
      throw new Error('إحداثيات السحب (x, y, x2, y2) مطلوبة.');
    }
  }
  if (action === 'uninstall' || action === 'app_info') {
    if (!cmd.packageName) {
      throw new Error('اسم حزمة التطبيق (packageName) مطلوب.');
    }
  }

  pendingQueue.push(cmd);
  if (pendingQueue.length > MAX_QUEUE) {
    pendingQueue.shift();
  }
  return cmd;
}

export function pollPendingAndroidCommands(limit = 5): AndroidBridgeCommand[] {
  recordAndroidHeartbeat();
  const batch: AndroidBridgeCommand[] = [];
  for (const cmd of pendingQueue) {
    if (cmd.status === 'pending' && batch.length < Math.max(1, Math.min(10, limit))) {
      cmd.status = 'dispatched';
      batch.push(cmd);
    }
  }
  return batch;
}

export function ackAndroidCommand(id: string, ok: boolean, result?: string): AndroidBridgeCommand | null {
  recordAndroidHeartbeat();
  const idx = pendingQueue.findIndex((c) => c.id === id);
  if (idx === -1) return null;
  const [cmd] = pendingQueue.splice(idx, 1);
  cmd.status = ok ? 'done' : 'failed';
  cmd.result = safeCleanText(result, 600);
  cmd.finishedAt = Date.now();
  historyList.unshift(cmd);
  if (historyList.length > MAX_HISTORY) historyList.pop();
  const waiters = ackWaiters.get(cmd.id);
  if (waiters) {
    ackWaiters.delete(cmd.id);
    for (const resolve of waiters) resolve(cmd);
  }
  return cmd;
}

export function waitForAndroidCommandAck(
  id: string,
  timeoutMs = 5500
): Promise<AndroidBridgeCommand | null> {
  const existing = historyList.find((c) => c.id === id);
  if (existing) return Promise.resolve(existing);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      const list = ackWaiters.get(id);
      if (list) {
        const next = list.filter((fn) => fn !== onAck);
        if (next.length > 0) ackWaiters.set(id, next);
        else ackWaiters.delete(id);
      }
      resolve(null);
    }, Math.max(200, Math.min(timeoutMs, 15_000)));
    const onAck = (cmd: AndroidBridgeCommand | null) => {
      clearTimeout(timer);
      resolve(cmd);
    };
    const list = ackWaiters.get(id) || [];
    list.push(onAck);
    ackWaiters.set(id, list);
  });
}

export function waitForAndroidScreenUpdate(
  sinceTs: number,
  timeoutMs = 5500
): Promise<AndroidScreenSnapshot | null> {
  if (latestScreen && latestScreen.updatedAt > sinceTs) {
    return Promise.resolve(latestScreen);
  }
  return new Promise((resolve) => {
    const waiter = {
      sinceTs,
      resolve: (snap: AndroidScreenSnapshot | null) => {
        clearTimeout(timer);
        resolve(snap);
      },
    };
    const timer = setTimeout(() => {
      const idx = screenWaiters.indexOf(waiter);
      if (idx !== -1) screenWaiters.splice(idx, 1);
      resolve(null);
    }, Math.max(200, Math.min(timeoutMs, 15_000)));
    screenWaiters.push(waiter);
  });
}

/**
 * Autonomous closed-loop execution strictly for Nawa:
 * queues an outside-app action and, when the phone companion is connected,
 * waits for real execution confirmation (and fresh screen nodes/screenshot)
 * so Nawa can immediately inspect the result and perform the next step herself.
 */
export async function executeAndroidCommandForNawa(
  args: Record<string, unknown>,
  waitTimeoutMs = 7500
): Promise<{
  response: Record<string, unknown>;
  freshScreenshot?: { data: string; mimeType: string };
}> {
  const rawAct = String(args.action || 'status').trim();
  if (rawAct === 'status') {
    return { response: { ok: true, ...getAndroidBridgeStatus() } };
  }

  const rawText = typeof args.text === 'string' ? args.text : undefined;
  let effectiveAct = rawAct;
  let resolvedX = typeof args.x === 'number' ? args.x : undefined;
  let resolvedY = typeof args.y === 'number' ? args.y : undefined;
  let matchedTapLabel: string | undefined;

  // Resolve tap_text instantly against the current cached screen if available;
  // otherwise forward tap_text directly to the phone daemon to locate it on the live XML.
  if (rawAct === 'tap_text' && rawText && latestScreen?.nodes?.length) {
    const found = findNodeCenterByText(latestScreen.nodes, rawText);
    if (found) {
      effectiveAct = 'tap';
      resolvedX = found.x;
      resolvedY = found.y;
      matchedTapLabel = found.label;
    }
  }

  const rawPkg = typeof args.packageName === 'string' ? args.packageName : undefined;
  const resolvedPkg = rawPkg ? resolveAndroidPackageName(rawPkg) || rawPkg : undefined;

  const beforeScreenTs = latestScreen?.updatedAt ?? 0;
  const queued = queueAndroidCommand({
    action: effectiveAct,
    x: resolvedX,
    y: resolvedY,
    x2: typeof args.x2 === 'number' ? args.x2 : undefined,
    y2: typeof args.y2 === 'number' ? args.y2 : undefined,
    durationMs: typeof args.durationMs === 'number' ? args.durationMs : undefined,
    text: rawText,
    keyCode: typeof args.keyCode === 'number' ? args.keyCode : undefined,
    packageName: resolvedPkg,
    url: typeof args.url === 'string' ? args.url : undefined,
    note: typeof args.note === 'string' ? args.note : matchedTapLabel ? `tap_text:${matchedTapLabel}` : undefined,
  });

  const bridgeConnected = getAndroidBridgeStatus().connected;
  if (!bridgeConnected) {
    return {
      response: {
        ok: true,
        connected: false,
        commandId: queued.id,
        action: queued.action,
        packageName: queued.packageName,
        note: 'أُضيف الأمر للطابور لكن مرافق Termux غير متصل بالهاتف حالياً. لتحقيق التنفيذ الذاتي الخارجي شغّل: ./nawa-android-bridge.sh daemon (التنزيل: /api/termux/android-bridge.sh).',
      },
    };
  }

  const [acked, updatedSnap] = await Promise.all([
    waitForAndroidCommandAck(queued.id, waitTimeoutMs),
    waitForAndroidScreenUpdate(beforeScreenTs, Math.min(waitTimeoutMs, 6000)),
  ]);

  const snap = updatedSnap || latestScreen;
  const freshScreenshot =
    rawAct === 'screenshot' && snap?.screenshotBase64 && snap.updatedAt > beforeScreenTs
      ? { data: snap.screenshotBase64, mimeType: snap.screenshotMimeType || 'image/png' }
      : undefined;

  return {
    response: {
      ok: acked ? acked.status === 'done' : true,
      connected: true,
      executed: Boolean(acked),
      status: acked?.status ?? 'queued',
      commandId: queued.id,
      action: rawAct,
      ...(matchedTapLabel ? { matchedLabel: matchedTapLabel, tappedAt: { x: resolvedX, y: resolvedY } } : {}),
      ...(queued.packageName ? { packageName: queued.packageName } : {}),
      result: acked?.result,
      ...(snap
        ? {
            screen: {
              appLabel: snap.appLabel,
              appPackage: snap.appPackage,
              windowTitle: snap.windowTitle,
              screenWidth: snap.screenWidth,
              screenHeight: snap.screenHeight,
              nodeCount: snap.nodes.length,
              nodes: snap.nodes.slice(0, 45).map((n) => ({
                label: n.text || n.desc || n.resourceId || 'عنصر',
                clickable: n.clickable,
                x: n.centerX,
                y: n.centerY,
              })),
            },
          }
        : {}),
      hasFreshScreenshot: Boolean(freshScreenshot),
    },
    freshScreenshot,
  };
}

export function getAndroidBridgeStatus() {
  const connected = lastHeartbeatAt > 0 && Date.now() - lastHeartbeatAt <= CONNECTED_WINDOW_MS;
  return {
    connected,
    lastHeartbeatAt,
    deviceInfo,
    pendingCount: pendingQueue.length,
    recentCommands: historyList.slice(0, 12),
    screen: latestScreen
      ? {
          appPackage: latestScreen.appPackage,
          appLabel: latestScreen.appLabel,
          windowTitle: latestScreen.windowTitle,
          rawText: latestScreen.rawText?.slice(0, 800),
          nodeCount: latestScreen.nodes.length,
          nodes: latestScreen.nodes.slice(0, 30),
          hasScreenshot: Boolean(latestScreen.screenshotBase64),
          screenWidth: latestScreen.screenWidth,
          screenHeight: latestScreen.screenHeight,
          updatedAt: latestScreen.updatedAt,
        }
      : null,
  };
}

export function getLatestAndroidScreenshotForModel(maxAgeMs = 180_000): {
  data: string;
  mimeType: string;
} | null {
  if (!latestScreen?.screenshotBase64 || Date.now() - latestScreen.updatedAt > maxAgeMs) {
    return null;
  }
  return {
    data: latestScreen.screenshotBase64,
    mimeType: latestScreen.screenshotMimeType || 'image/png',
  };
}

export function formatAndroidScreenForModel(): string {
  const connected = lastHeartbeatAt > 0 && Date.now() - lastHeartbeatAt <= CONNECTED_WINDOW_MS;
  if (!connected && !latestScreen) {
    return '';
  }
  const lines: string[] = [
    `### جسر أندرويد والأوتو-كليك (Auto-Click Bridge): ${connected ? 'متصل ونشط الآن ✅' : 'غير متصل حالياً (آخر لقطة محفوظة)'}`,
  ];
  if (deviceInfo.model || deviceInfo.backend) {
    lines.push(
      `- الجهاز: ${[deviceInfo.model, deviceInfo.androidVersion ? `Android ${deviceInfo.androidVersion}` : '', deviceInfo.backend].filter(Boolean).join(' · ')}`
    );
  }
  if (latestScreen) {
    if (latestScreen.appLabel || latestScreen.appPackage) {
      lines.push(`- التطبيق النشط الآن: ${latestScreen.appLabel || latestScreen.appPackage}`);
    }
    if (latestScreen.windowTitle) {
      lines.push(`- عنوان الشاشة: ${latestScreen.windowTitle}`);
    }
    if (latestScreen.screenWidth && latestScreen.screenHeight) {
      lines.push(`- أبعاد الشاشة: ${latestScreen.screenWidth}x${latestScreen.screenHeight}`);
    }
    if (latestScreen.rawText) {
      lines.push(`- نص الشاشة: ${latestScreen.rawText.slice(0, 600)}`);
    }
    if (latestScreen.nodes.length > 0) {
      lines.push(
        `- عناصر قابلة للضغط مع إحداثياتها (استخدميها مع android_autoclick):\n${latestScreen.nodes
          .slice(0, 28)
          .map(
            (n) =>
              `  • "${n.text || n.desc || n.resourceId || 'عنصر'}"${
                n.centerX !== undefined && n.centerY !== undefined ? ` @ (${n.centerX}, ${n.centerY})` : ''
              }${n.clickable ? ' [clickable]' : ''}`
          )
          .join('\n')}`
      );
    }
  }
  if (pendingQueue.length > 0) {
    lines.push(`- أوامر قيد الانتظار في الطابور: ${pendingQueue.length}`);
  }
  return lines.join('\n');
}

export function registerAndroidBridgeRoutes(app: Express): void {
  app.get('/api/android-bridge/status', (_req: Request, res: Response) => {
    res.json({ ok: true, ...getAndroidBridgeStatus() });
  });

  app.post('/api/android-bridge/screen', (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const snap = updateAndroidScreenSnapshot({
        appPackage: typeof body.appPackage === 'string' ? body.appPackage : undefined,
        appLabel: typeof body.appLabel === 'string' ? body.appLabel : undefined,
        windowTitle: typeof body.windowTitle === 'string' ? body.windowTitle : undefined,
        rawText: typeof body.rawText === 'string' ? body.rawText : undefined,
        uiXml: typeof body.uiXml === 'string' ? body.uiXml : undefined,
        nodes: Array.isArray(body.nodes) ? (body.nodes as AndroidScreenNode[]) : undefined,
        screenshotBase64: typeof body.screenshotBase64 === 'string' ? body.screenshotBase64 : undefined,
        screenshotMimeType: typeof body.screenshotMimeType === 'string' ? body.screenshotMimeType : undefined,
        screenWidth: typeof body.screenWidth === 'number' ? body.screenWidth : undefined,
        screenHeight: typeof body.screenHeight === 'number' ? body.screenHeight : undefined,
      });
      res.json({
        ok: true,
        nodeCount: snap.nodes.length,
        hasScreenshot: Boolean(snap.screenshotBase64),
        updatedAt: snap.updatedAt,
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر حفظ لقطة الشاشة' });
    }
  });

  app.get('/api/android-bridge/poll', (req: Request, res: Response) => {
    const model = typeof req.query.model === 'string' ? req.query.model : undefined;
    const androidVersion = typeof req.query.android === 'string' ? req.query.android : undefined;
    const backend = typeof req.query.backend === 'string' ? req.query.backend : undefined;
    if (model || androidVersion || backend) {
      recordAndroidHeartbeat({ model, androidVersion, backend });
    }
    const commands = pollPendingAndroidCommands(5);
    res.json({ ok: true, commands });
  });

  app.post('/api/android-bridge/queue', (req: Request, res: Response) => {
    try {
      const cmd = queueAndroidCommand((req.body || {}) as Parameters<typeof queueAndroidCommand>[0]);
      res.json({ ok: true, command: cmd, connected: getAndroidBridgeStatus().connected });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر إضافة الأمر' });
    }
  });

  app.post('/api/android-bridge/ack', (req: Request, res: Response) => {
    const body = (req.body || {}) as { id?: string; ok?: boolean; result?: string };
    const id = String(body.id || '').trim();
    if (!id) {
      res.status(400).json({ ok: false, error: 'معرّف الأمر مطلوب.' });
      return;
    }
    const updated = ackAndroidCommand(id, Boolean(body.ok), body.result);
    res.json({ ok: Boolean(updated), command: updated });
  });

  app.get('/api/android-bridge/screenshot', (_req: Request, res: Response) => {
    const shot = getLatestAndroidScreenshotForModel(10 * 60_000);
    if (!shot) {
      res.status(404).json({ ok: false, error: 'لا توجد لقطة شاشة حديثة.' });
      return;
    }
    const buf = Buffer.from(shot.data, 'base64');
    res.setHeader('Content-Type', shot.mimeType);
    res.setHeader('Cache-Control', 'no-store');
    res.send(buf);
  });

  app.post('/api/android-bridge/clear', (_req: Request, res: Response) => {
    pendingQueue.length = 0;
    res.json({ ok: true });
  });
}
