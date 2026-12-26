import dns from 'dns/promises';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from 'playwright-core';
import {
  isRestrictedNetworkHost,
  normalizeWebUrlInput,
  resolveKnownSiteAliasUrl,
  sanitizeExternalUrl,
} from './urlSafety.ts';

export type LiveBrowserActionType =
  | 'goto'
  | 'click'
  | 'fill'
  | 'toggle'
  | 'check'
  | 'uncheck'
  | 'select'
  | 'press'
  | 'play_media'
  | 'scroll'
  | 'go_back'
  | 'go_forward'
  | 'reload'
  | 'wait'
  | 'run_js';

export interface LiveBrowserAction {
  type: LiveBrowserActionType;
  url?: string;
  selector?: string;
  targetText?: string;
  value?: string;
  key?: string;
  submit?: boolean;
  direction?: 'down' | 'up' | 'top' | 'bottom';
  ms?: number;
}

export interface LiveBrowserActionResult {
  type: LiveBrowserActionType;
  ok: boolean;
  detail: string;
}

export interface LiveBrowserSnapshot {
  sessionId: string;
  url: string;
  title: string;
  actionResults: LiveBrowserActionResult[];
  inputs: Array<{
    selector: string;
    label: string;
    placeholder: string;
    type: string;
    value: string;
  }>;
  toggles: Array<{
    selector: string;
    label: string;
    checked: boolean;
    kind: string;
  }>;
  selects: Array<{
    selector: string;
    label: string;
    value: string;
    options: string[];
  }>;
  buttons: Array<{
    selector: string;
    text: string;
    disabled: boolean;
  }>;
  links: Array<{
    text: string;
    href: string;
  }>;
  media?: Array<{
    selector: string;
    kind: 'video' | 'audio' | 'embed' | 'video_link';
    title: string;
    srcOrHref: string;
    paused?: boolean;
  }>;
  headings?: string[];
  scrollPercent?: number;
  canGoBack?: boolean;
  canGoForward?: boolean;
  previousUrl?: string;
  textExcerpt: string;
  screenshotBase64?: string;
  updatedAt: number;
}

const VALID_ACTION_TYPES: ReadonlySet<LiveBrowserActionType> = new Set([
  'goto',
  'click',
  'fill',
  'toggle',
  'check',
  'uncheck',
  'select',
  'press',
  'play_media',
  'scroll',
  'go_back',
  'go_forward',
  'reload',
  'wait',
  'run_js',
]);

const ACTION_TYPE_ALIASES: Record<string, LiveBrowserActionType> = {
  open: 'goto',
  navigate: 'goto',
  visit: 'goto',
  browse: 'goto',
  go: 'goto',
  type: 'fill',
  input: 'fill',
  write: 'fill',
  enter: 'fill',
  enter_text: 'fill',
  set_value: 'fill',
  tap: 'click',
  press_button: 'click',
  press_key: 'press',
  key: 'press',
  play: 'play_media',
  play_video: 'play_media',
  watch: 'play_media',
  switch: 'toggle',
  select_option: 'select',
  choose: 'select',
  back: 'go_back',
  previous: 'go_back',
  forward: 'go_forward',
  next_page: 'go_forward',
  refresh: 'reload',
};

export function normalizeBrowserActionList(rawActions: unknown): LiveBrowserAction[] {
  if (!Array.isArray(rawActions)) return [];
  const normalized: LiveBrowserAction[] = [];

  for (const item of rawActions.slice(0, 15)) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;
    const rawTypeRaw = typeof raw.type === 'string' ? raw.type.trim().toLowerCase() : '';
    const mappedType = ACTION_TYPE_ALIASES[rawTypeRaw] ?? rawTypeRaw;
    if (!VALID_ACTION_TYPES.has(mappedType as LiveBrowserActionType)) continue;
    const type = mappedType as LiveBrowserActionType;

    const action: LiveBrowserAction = { type };
    if (typeof raw.url === 'string' && raw.url.trim()) {
      action.url = raw.url.trim().slice(0, 2048);
    }
    if (typeof raw.selector === 'string' && raw.selector.trim()) {
      action.selector = raw.selector.trim().slice(0, 300);
    }
    if (typeof raw.targetText === 'string' && raw.targetText.trim()) {
      action.targetText = raw.targetText.trim().slice(0, 200);
    }
    if (typeof raw.value === 'string') {
      action.value = raw.value.slice(0, 2000);
    }
    if (typeof raw.key === 'string' && raw.key.trim()) {
      action.key = raw.key.trim().slice(0, 40);
    }
    if (typeof raw.submit === 'boolean') {
      action.submit = raw.submit;
    }
    if (
      raw.direction === 'down' ||
      raw.direction === 'up' ||
      raw.direction === 'top' ||
      raw.direction === 'bottom'
    ) {
      action.direction = raw.direction;
    }
    if (typeof raw.ms === 'number' && Number.isFinite(raw.ms)) {
      action.ms = Math.min(Math.max(0, Math.round(raw.ms)), 5000);
    }

    normalized.push(action);
  }

  return normalized;
}

export function resolveChromiumExecutablePath(): string | undefined {
  const explicit = [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    process.env.PUPPETEER_EXECUTABLE_PATH,
    process.env.CHROME_BIN,
    process.env.CHROME_PATH,
    '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
  ].filter((p): p is string => Boolean(p && p.trim()));

  for (const candidate of explicit) {
    try {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    } catch {
      // ignore fs access failure
    }
  }

  let homeDir = '';
  try {
    homeDir = os.homedir();
  } catch {
    homeDir = '';
  }

  const cacheRoots = Array.from(
    new Set(
      [
        process.env.PLAYWRIGHT_BROWSERS_PATH,
        '/ms-playwright',
        homeDir ? path.join(homeDir, '.cache', 'ms-playwright') : '',
        '/www-data-home/.cache/ms-playwright',
        '/root/.cache/ms-playwright',
        '/home/node/.cache/ms-playwright',
      ].filter((p): p is string => Boolean(p && p.trim() && p !== '0'))
    )
  );

  for (const root of cacheRoots) {
    try {
      if (!fs.existsSync(root)) continue;
      const entries = fs.readdirSync(root, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
        if (!/^(?:chromium|chrome)/i.test(entry.name)) continue;
        const sub = path.join(root, entry.name);
        const nestedCandidates = [
          path.join(sub, 'chrome-headless-shell'),
          path.join(sub, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
          path.join(sub, 'chrome-linux', 'chrome'),
          path.join(sub, 'chrome-linux64', 'chrome'),
        ];
        for (const nested of nestedCandidates) {
          if (fs.existsSync(nested)) {
            return nested;
          }
        }
      }
    } catch {
      // ignore unreadable cache dir
    }
  }

  return undefined;
}

export async function verifyPublicBrowserTargetUrl(
  rawUrl: string
): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const safeUrl =
    normalizeWebUrlInput(rawUrl) ||
    sanitizeExternalUrl(rawUrl) ||
    resolveKnownSiteAliasUrl(rawUrl);
  if (!safeUrl) {
    return { ok: false, error: 'الرابط غير صالح أو غير مدعوم.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(safeUrl);
  } catch {
    return { ok: false, error: 'صيغة الرابط غير صالحة.' };
  }

  if (isRestrictedNetworkHost(parsed.hostname)) {
    return { ok: false, error: 'العنوان محظور أمنياً (شبكة محلية أو خاصة).' };
  }

  try {
    const resolved = await dns.lookup(parsed.hostname, { all: true });
    if (resolved.some((addr) => isRestrictedNetworkHost(addr.address))) {
      return { ok: false, error: 'العنوان يشير إلى شبكة خاصة محظورة.' };
    }
  } catch {
    // Allow navigation attempt if DNS lookup is handled by browser/proxy
  }

  return { ok: true, url: safeUrl };
}

export function isSameBrowserPageUrl(a: string, b: string): boolean {
  try {
    const ua = new URL(a);
    const ub = new URL(b);
    const normA = `${ua.protocol}//${ua.hostname.toLowerCase()}${ua.port ? `:${ua.port}` : ''}${ua.pathname.replace(/\/+$/, '') || '/'}${ua.search}`;
    const normB = `${ub.protocol}//${ub.hostname.toLowerCase()}${ub.port ? `:${ub.port}` : ''}${ub.pathname.replace(/\/+$/, '') || '/'}${ub.search}`;
    return normA === normB;
  } catch {
    return a.replace(/\/+$/, '') === b.replace(/\/+$/, '');
  }
}

export function normalizeArabicWebText(input: string): string {
  if (typeof input !== 'string') return '';
  return input
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function stripArabicDefinitePrefix(token: string): string {
  if (token.length >= 5 && /^(?:وال|بال|كال|فال|لل)/.test(token)) {
    return token.slice(3);
  }
  if (token.length >= 4 && token.startsWith('ال')) {
    return token.slice(2);
  }
  if (token.length >= 4 && token.startsWith('و')) {
    return token.slice(1);
  }
  return token;
}

export function scoreArabicTextMatch(query: string, candidate: string): number {
  const q = normalizeArabicWebText(query)
    .replace(/^(?:زر|رابط|خيار|قائمة|قائمه|مفتاح|مربع|تبويب|خانة|خانه|حقل)\s+/g, '')
    .trim();
  const c = normalizeArabicWebText(candidate);
  if (!q || !c) return 0;
  if (c === q) return 100;
  if (c.startsWith(q)) return 86;
  if (c.includes(q)) return 76;

  const qTokens = q.split(' ').filter((w) => w.length > 0);
  const cTokens = c.split(' ').filter((w) => w.length > 0);
  if (qTokens.length === 0 || cTokens.length === 0) return 0;

  const cStems = cTokens.map(stripArabicDefinitePrefix);
  let matched = 0;
  for (const qt of qTokens) {
    const qStem = stripArabicDefinitePrefix(qt);
    const hasMatch =
      c.includes(qt) ||
      (qStem.length >= 2 &&
        cStems.some((cs) => cs === qStem || cs.includes(qStem) || qStem.includes(cs)));
    if (hasMatch) matched += 1;
  }
  if (matched === qTokens.length) return 68;
  if (matched > 0) return Math.round((matched / qTokens.length) * 52);
  return 0;
}

function pushUniqueHistoryUrl(history: string[], rawUrl: string): void {
  const safe = sanitizeExternalUrl(rawUrl);
  if (!safe) return;
  const top = history[history.length - 1];
  if (top && isSameBrowserPageUrl(top, safe)) return;
  history.push(safe);
  if (history.length > 30) {
    history.splice(0, history.length - 30);
  }
}

export function formatLiveSnapshotForModel(snapshot: LiveBrowserSnapshot): string {
  const lines: string[] = [
    `[حالة المتصفح الحقيقي المباشر — URL: "${snapshot.url}" | Title: "${snapshot.title}"${
      typeof snapshot.scrollPercent === 'number' ? ` | موضع التمرير: ${snapshot.scrollPercent}%` : ''
    }]`,
  ];

  if (snapshot.canGoBack || snapshot.canGoForward) {
    const navParts: string[] = [];
    if (snapshot.canGoBack) {
      navParts.push(
        snapshot.previousUrl
          ? `يمكن الرجوع للخلف إلى "${snapshot.previousUrl}"`
          : 'يمكن الرجوع خطوة للخلف (go_back)'
      );
    }
    if (snapshot.canGoForward) {
      navParts.push('يمكن التقدم للأمام (go_forward)');
    }
    lines.push(`سجل التصفح:\n- ${navParts.join(' | ')}`);
  }

  if (snapshot.actionResults.length > 0) {
    lines.push(
      `نتائج آخر خطوات منفذة:\n${snapshot.actionResults
        .map((r) => `- ${r.type}: ${r.ok ? 'نجح' : 'تعذر'} (${r.detail})`)
        .join('\n')}`
    );
  }

  if (snapshot.inputs.length > 0) {
    lines.push(
      `خانات الإدخال الموجودة:\n${snapshot.inputs
        .map(
          (inp) =>
            `- selector="${inp.selector}" | label="${inp.label || inp.placeholder || inp.type}" | value="${inp.value}"`
        )
        .join('\n')}`
    );
  }

  if (snapshot.toggles.length > 0) {
    lines.push(
      `الخيارات ومربعات التفعيل:\n${snapshot.toggles
        .map(
          (t) =>
            `- selector="${t.selector}" | label="${t.label}" | kind="${t.kind}" | checked=${t.checked}`
        )
        .join('\n')}`
    );
  }

  if (snapshot.selects.length > 0) {
    lines.push(
      `القوائم المنسدلة:\n${snapshot.selects
        .map(
          (s) =>
            `- selector="${s.selector}" | label="${s.label}" | value="${s.value}" | options=[${s.options.slice(0, 8).join(', ')}]`
        )
        .join('\n')}`
    );
  }

  if (snapshot.buttons.length > 0) {
    lines.push(
      `الأزرار الظاهرة:\n${snapshot.buttons
        .map((b) => `- selector="${b.selector}" | text="${b.text}"${b.disabled ? ' (معطل)' : ''}`)
        .join('\n')}`
    );
  }

  if (snapshot.media && snapshot.media.length > 0) {
    lines.push(
      `الفيديوهات والوسائط الموجودة في الصفحة:\n${snapshot.media
        .slice(0, 10)
        .map(
          (m) =>
            `- kind="${m.kind}" | title="${m.title || 'وسائط'}" | url="${m.srcOrHref}" | selector="${m.selector}"${
              typeof m.paused === 'boolean' ? ` | paused=${m.paused}` : ''
            }`
        )
        .join('\n')}`
    );
  }

  if (snapshot.links.length > 0) {
    lines.push(
      `روابط بارزة:\n${snapshot.links
        .slice(0, 10)
        .map((l) => `- [${l.text}](${l.href})`)
        .join('\n')}`
    );
  }

  if (snapshot.headings && snapshot.headings.length > 0) {
    lines.push(`العناوين البارزة في الصفحة:\n${snapshot.headings.slice(0, 10).map((h) => `- ${h}`).join('\n')}`);
  }

  if (snapshot.textExcerpt) {
    lines.push(`النص الظاهر حالياً:\n${snapshot.textExcerpt.slice(0, 1800)}`);
  }

  return lines.join('\n\n').slice(0, 5600);
}

interface ActiveSessionEntry {
  context: BrowserContext;
  page: Page;
  history: string[];
  forwardHistory: string[];
  lastUsedAt: number;
  lastSnapshot?: LiveBrowserSnapshot;
}

const MAX_BROWSER_SESSIONS = 10;
const SESSION_IDLE_MS = 20 * 60 * 1000;

let sharedBrowserPromise: Promise<Browser> | null = null;
const activeSessions = new Map<string, ActiveSessionEntry>();

async function getSharedBrowser(): Promise<Browser> {
  if (sharedBrowserPromise) {
    try {
      const existing = await sharedBrowserPromise;
      if (existing.isConnected()) return existing;
    } catch {
      sharedBrowserPromise = null;
    }
  }
  const executablePath = resolveChromiumExecutablePath();
  sharedBrowserPromise = chromium
    .launch({
      ...(executablePath ? { executablePath } : {}),
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
      ],
    })
    .catch((err) => {
      sharedBrowserPromise = null;
      throw err;
    });
  return sharedBrowserPromise;
}

async function cleanupIdleBrowserSessions() {
  const now = Date.now();
  for (const [sid, entry] of activeSessions.entries()) {
    if (now - entry.lastUsedAt > SESSION_IDLE_MS || entry.page.isClosed()) {
      activeSessions.delete(sid);
      await entry.context.close().catch(() => {});
    }
  }
  while (activeSessions.size >= MAX_BROWSER_SESSIONS) {
    const oldest = Array.from(activeSessions.entries()).sort(
      (a, b) => a[1].lastUsedAt - b[1].lastUsedAt
    )[0];
    if (!oldest) break;
    activeSessions.delete(oldest[0]);
    await oldest[1].context.close().catch(() => {});
  }
}

async function getOrCreateSession(sessionId: string): Promise<ActiveSessionEntry> {
  const existing = activeSessions.get(sessionId);
  if (existing && !existing.page.isClosed()) {
    existing.lastUsedAt = Date.now();
    return existing;
  }
  if (existing) {
    activeSessions.delete(sessionId);
    await existing.context.close().catch(() => {});
  }

  await cleanupIdleBrowserSessions();

  const browser = await getSharedBrowser();
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    locale: 'ar-SA',
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  });

  // Pre-seed Google/YouTube consent cookies so EU/cloud server IPs skip blocking consent walls when possible
  await context
    .addCookies([
      {
        name: 'SOCS',
        value: 'CAESEwgDEgk0ODE3Nzk3MjQaAmFyIAEaBgiA_LyaBg',
        domain: '.youtube.com',
        path: '/',
      },
      {
        name: 'CONSENT',
        value: 'YES+cb.20210328-17-p0.ar+FX+999',
        domain: '.youtube.com',
        path: '/',
      },
      {
        name: 'SOCS',
        value: 'CAESEwgDEgk0ODE3Nzk3MjQaAmFyIAEaBgiA_LyaBg',
        domain: '.google.com',
        path: '/',
      },
    ])
    .catch(() => {});

  // SSRF network guard on all browser requests & subresources
  await context.route('**/*', async (route) => {
    const reqUrl = route.request().url();
    if (
      reqUrl.startsWith('about:') ||
      reqUrl.startsWith('data:') ||
      reqUrl.startsWith('blob:')
    ) {
      await route.continue();
      return;
    }
    try {
      const parsed = new URL(reqUrl);
      if (
        (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
        isRestrictedNetworkHost(parsed.hostname)
      ) {
        await route.abort('blockedbyclient');
        return;
      }
      await route.continue();
    } catch {
      await route.abort('blockedbyclient');
    }
  });

  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  page.setDefaultNavigationTimeout(15_000);

  const entry: ActiveSessionEntry = {
    context,
    page,
    history: [],
    forwardHistory: [],
    lastUsedAt: Date.now(),
  };
  activeSessions.set(sessionId, entry);
  return entry;
}

async function resolveFirstExistingLocator(
  candidates: Array<() => Locator>
): Promise<Locator | null> {
  for (const getLoc of candidates) {
    try {
      const loc = getLoc().first();
      if ((await loc.count()) > 0) {
        return loc;
      }
    } catch {
      // skip invalid locator
    }
  }
  return null;
}

async function findAndTagFuzzyElementInPage(
  page: Page,
  targetText: string,
  kind: 'click' | 'toggle' | 'select' | 'input'
): Promise<Locator | null> {
  if (!targetText || !targetText.trim()) return null;
  const hitAttr = `data-nawa-${kind}-hit`;
  const contexts: Array<{ evalTarget: Page | import('playwright-core').Frame; locatorTarget: Page | import('playwright-core').Frame }> = [
    { evalTarget: page, locatorTarget: page },
    ...page
      .frames()
      .filter((f) => f !== page.mainFrame() && !f.isDetached())
      .slice(0, 4)
      .map((f) => ({ evalTarget: f, locatorTarget: f })),
  ];

  for (const ctx of contexts) {
    const found = await ctx.evalTarget
      .evaluate(
        ({ rawQuery, hitKind, attrName }) => {
          document.querySelectorAll(`[${attrName}]`).forEach((el) => el.removeAttribute(attrName));
          const normalizeText = (s: string): string =>
            s
              .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
              .replace(/[أإآٱ]/g, 'ا')
              .replace(/ى/g, 'ي')
              .replace(/ة/g, 'ه')
              .replace(/[^\p{L}\p{N}\s]/gu, ' ')
              .replace(/\s+/g, ' ')
              .trim()
              .toLowerCase();
          const stripArPrefix = (tok: string): string => {
            if (tok.length >= 5 && /^(?:وال|بال|كال|فال|لل)/.test(tok)) return tok.slice(3);
            if (tok.length >= 4 && tok.startsWith('ال')) return tok.slice(2);
            if (tok.length >= 4 && tok.startsWith('و')) return tok.slice(1);
            return tok;
          };

          const cleanedQuery = normalizeText(rawQuery)
            .replace(/^(?:زر|رابط|خيار|قائمة|قائمه|مفتاح|مربع|تبويب|خانة|خانه|حقل)\s+/g, '')
            .trim();
          if (!cleanedQuery) return false;
          const queryTokens = cleanedQuery.split(' ').filter((w) => w.length > 0);
          const queryStems = queryTokens.map(stripArPrefix);

          const selector =
            hitKind === 'toggle'
              ? 'input[type="checkbox"], input[type="radio"], [role="switch"], [role="checkbox"], [role="radio"], [aria-pressed], [aria-expanded], label, button'
              : hitKind === 'select'
              ? 'select, [role="combobox"], [aria-haspopup="listbox"], [aria-haspopup="menu"], button'
              : hitKind === 'input'
              ? 'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="submit"]):not([type="button"]), textarea, [contenteditable="true"], [role="textbox"]'
              : 'a[href], button, input[type="submit"], input[type="button"], [role="button"], [role="tab"], [role="menuitem"], [role="option"], [role="link"], summary, [onclick], [tabindex]:not([tabindex="-1"]), label';

          let bestEl: Element | null = null;
          let bestScore = 0;

          for (const el of Array.from(document.querySelectorAll(selector))) {
            const style = window.getComputedStyle(el);
            if (style.display === 'none' || style.visibility === 'hidden') continue;
            const rect = el.getBoundingClientRect();
            if (rect.width === 0 && rect.height === 0) {
              const parentLabel = el.closest('label');
              if (!parentLabel || parentLabel.getBoundingClientRect().width === 0) continue;
            }
            const htmlEl = el as HTMLElement;
            const parts: string[] = [
              hitKind === 'input' ? '' : (htmlEl.innerText || el.textContent || ''),
              el.getAttribute('placeholder') || '',
              el.getAttribute('aria-label') || '',
              el.getAttribute('title') || '',
              el.getAttribute('value') || '',
              el.getAttribute('name') || '',
            ];
            if (el.id && window.CSS && CSS.escape) {
              const lbl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
              if (lbl?.textContent) parts.push(lbl.textContent);
            }
            const parentLbl = el.closest('label');
            if (parentLbl?.textContent) parts.push(parentLbl.textContent);

            const candText = normalizeText(parts.join(' '));
            if (!candText) continue;
            const candTokens = candText.split(' ').filter((w) => w.length > 0);
            const candStems = candTokens.map(stripArPrefix);

            let score = 0;
            if (candText === cleanedQuery) score = 100;
            else if (candText.startsWith(cleanedQuery)) score = 86;
            else if (candText.includes(cleanedQuery)) score = 76;
            else if (queryTokens.length > 0) {
              let matchedCount = 0;
              for (let i = 0; i < queryTokens.length; i += 1) {
                const tk = queryTokens[i];
                const stem = queryStems[i];
                if (
                  candText.includes(tk) ||
                  (stem.length >= 2 && candStems.some((cs) => cs === stem || cs.includes(stem) || stem.includes(cs)))
                ) {
                  matchedCount += 1;
                }
              }
              if (matchedCount === queryTokens.length) score = 68;
              else if (matchedCount > 0) score = Math.round((matchedCount / queryTokens.length) * 52);
            }
            if (score < 42) continue;
            if (candText.length <= cleanedQuery.length + 22) score += 8;
            if (rect.bottom >= 0 && rect.top <= window.innerHeight * 1.4) score += 5;
            if (el.closest('main, article, [role="main"], #bodyContent, #content, #search')) score += 4;

            if (score > bestScore) {
              bestScore = score;
              bestEl = el;
            }
          }
          if (!bestEl) return false;
          bestEl.setAttribute(attrName, '1');
          return true;
        },
        { rawQuery: targetText, hitKind: kind, attrName: hitAttr }
      )
      .catch(() => false);
    if (found) {
      const loc = ctx.locatorTarget.locator(`[${hitAttr}="1"]`).first();
      if ((await loc.count().catch(() => 0)) > 0) return loc;
    }
  }
  return null;
}

async function findInputLocator(page: Page, action: LiveBrowserAction): Promise<Locator | null> {
  const candidates: Array<() => Locator> = [];
  if (action.selector) {
    candidates.push(() => page.locator(action.selector!));
  }
  if (action.targetText) {
    const t = action.targetText;
    candidates.push(
      () => page.getByLabel(t, { exact: false }),
      () => page.getByPlaceholder(t, { exact: false }),
      () => page.getByRole('searchbox', { name: t }),
      () => page.getByRole('textbox', { name: t }),
      () => page.locator(`input[name*="${t.replace(/"/g, '')}" i], textarea[name*="${t.replace(/"/g, '')}" i]`)
    );
  }
  const directNamed = await resolveFirstExistingLocator(candidates);
  if (directNamed) return directNamed;

  if (action.targetText) {
    const fuzzyInput = await findAndTagFuzzyElementInPage(page, action.targetText, 'input');
    if (fuzzyInput) return fuzzyInput;
  }

  return resolveFirstExistingLocator([
    () => page.locator('input[type="search"]:visible, input[name="q"]:visible'),
    () =>
      page.locator(
        'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="submit"]):not([type="button"]):visible, textarea:visible, [contenteditable="true"]:visible, [role="textbox"]:visible'
      ),
  ]);
}

async function findToggleLocator(page: Page, action: LiveBrowserAction): Promise<Locator | null> {
  const candidates: Array<() => Locator> = [];
  if (action.selector) {
    candidates.push(() => page.locator(action.selector!));
  }
  if (action.targetText) {
    const t = action.targetText;
    const escaped = t.replace(/"/g, '');
    candidates.push(
      () => page.getByRole('checkbox', { name: t }),
      () => page.getByRole('switch', { name: t }),
      () => page.getByRole('radio', { name: t }),
      () => page.getByLabel(t, { exact: false }),
      () => page.locator(`label:has-text("${escaped}") input[type="checkbox"], label:has-text("${escaped}") input[type="radio"]`),
      () => page.locator(`[role="switch"]:has-text("${escaped}"), [role="checkbox"]:has-text("${escaped}"), [aria-pressed]:has-text("${escaped}")`),
      () => page.getByText(t, { exact: false })
    );
  }
  const direct = await resolveFirstExistingLocator(candidates);
  if (direct) return direct;
  if (action.targetText) {
    const fuzzy = await findAndTagFuzzyElementInPage(page, action.targetText, 'toggle');
    if (fuzzy) return fuzzy;
  }
  return resolveFirstExistingLocator([
    () => page.locator('input[type="checkbox"], input[type="radio"], [role="switch"], [role="checkbox"], [role="radio"], [aria-pressed]'),
  ]);
}

function parseArabicOrdinalTarget(rawText?: string): { index: number; kind: 'link' | 'button' | 'any' } | null {
  if (!rawText) return null;
  const cleaned = rawText
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .trim();
  let index: number | null = null;
  if (/(?:اول|الاول|الاولي|\b1\b|first)/i.test(cleaned)) index = 0;
  else if (/(?:ثاني|الثاني|الثانية|\b2\b|second)/i.test(cleaned)) index = 1;
  else if (/(?:ثالث|الثالث|الثالثة|\b3\b|third)/i.test(cleaned)) index = 2;
  else if (/(?:رابع|الرابع|الرابعة|\b4\b|fourth)/i.test(cleaned)) index = 3;
  else if (/(?:خامس|الخامس|الخامسة|\b5\b|fifth)/i.test(cleaned)) index = 4;
  else if (/(?:اخير|الاخير|الاخيرة|last)/i.test(cleaned)) index = -1;
  if (index === null) return null;
  if (/(?:رابط|نتيج|مقال|صفح|عنصر|خيار|link|result)/i.test(cleaned)) {
    return { index, kind: 'link' };
  }
  if (/(?:زر|مفتاح|button)/i.test(cleaned)) {
    return { index, kind: 'button' };
  }
  return { index, kind: 'any' };
}

async function findClickLocator(page: Page, action: LiveBrowserAction): Promise<Locator | null> {
  const candidates: Array<() => Locator> = [];
  if (action.selector) {
    candidates.push(() => page.locator(action.selector!));
  }
  if (action.targetText) {
    const t = action.targetText;
    const escaped = t.replace(/"/g, '');
    candidates.push(
      () => page.getByRole('button', { name: t }),
      () => page.getByRole('link', { name: t }),
      () => page.getByRole('tab', { name: t }),
      () => page.getByRole('menuitem', { name: t }),
      () => page.getByRole('option', { name: t }),
      () => page.locator(`[aria-label*="${escaped}" i]:visible, a[title*="${escaped}" i]:visible, button:has-text("${escaped}"):visible, a:has-text("${escaped}"):visible`),
      () => page.getByText(t, { exact: false })
    );
  }
  const direct = await resolveFirstExistingLocator(candidates);
  if (direct) return direct;

  if (action.targetText) {
    const ordinal = parseArabicOrdinalTarget(action.targetText);
    if (ordinal) {
      const ordinalSelector =
        ordinal.kind === 'button'
          ? 'main button:visible, main [role="button"]:visible, button:visible'
          : 'main a[href]:visible, article a[href]:visible, .mw-search-result-heading a:visible, #search a[href]:visible, a[href]:visible';
      const allMatches = page.locator(ordinalSelector);
      const count = await allMatches.count().catch(() => 0);
      if (count > 0) {
        const picked = ordinal.index === -1 ? allMatches.last() : allMatches.nth(Math.min(ordinal.index, count - 1));
        if ((await picked.count().catch(() => 0)) > 0) {
          return picked;
        }
      }
    }
    const fuzzy = await findAndTagFuzzyElementInPage(page, action.targetText, 'click');
    if (fuzzy) return fuzzy;
  }
  return null;
}

async function findSelectLocator(page: Page, action: LiveBrowserAction): Promise<Locator | null> {
  const candidates: Array<() => Locator> = [];
  if (action.selector) {
    candidates.push(() => page.locator(action.selector!));
  }
  if (action.targetText) {
    const t = action.targetText;
    candidates.push(
      () => page.getByLabel(t, { exact: false }),
      () => page.getByRole('combobox', { name: t })
    );
  }
  const direct = await resolveFirstExistingLocator(candidates);
  if (direct) return direct;
  if (action.targetText) {
    const fuzzy = await findAndTagFuzzyElementInPage(page, action.targetText, 'select');
    if (fuzzy) return fuzzy;
  }
  return resolveFirstExistingLocator([() => page.locator('select:visible, [role="combobox"]:visible')]);
}

const DOM_CAPTURE_SCRIPT = `(() => {
  const isVisible = (el) => {
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    if (style.opacity === '0') {
      const tag = el.tagName.toLowerCase();
      const t = (el.getAttribute('type') || '').toLowerCase();
      if (tag === 'input' && (t === 'checkbox' || t === 'radio')) {
        const lbl = el.closest('label') || (el.id ? document.querySelector('label[for="' + el.id + '"]') : null);
        return Boolean(lbl && lbl.getClientRects().length > 0);
      }
      return false;
    }
    return el.getClientRects().length > 0;
  };
  const makeSelector = (el) => {
    if (el.id && /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(el.id)) {
      return '#' + el.id;
    }
    const nameAttr = el.getAttribute('name');
    const tag = el.tagName.toLowerCase();
    if (nameAttr && /^[a-zA-Z0-9_-]+$/.test(nameAttr)) {
      return tag + '[name="' + nameAttr + '"]';
    }
    const parts = [];
    let cur = el;
    while (cur && cur !== document.documentElement) {
      let part = cur.tagName.toLowerCase();
      if (cur.id && /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(cur.id)) {
        parts.unshift('#' + cur.id);
        break;
      }
      const parent = cur.parentElement;
      if (parent) {
        const sibs = Array.from(parent.children).filter((c) => c.tagName === cur.tagName);
        if (sibs.length > 1) {
          part += ':nth-of-type(' + (sibs.indexOf(cur) + 1) + ')';
        }
      }
      parts.unshift(part);
      cur = parent;
      if (parts.length >= 4) break;
    }
    return parts.join(' > ');
  };
  const getLabelText = (el) => {
    const aria = el.getAttribute('aria-label');
    if (aria && aria.trim()) return aria.trim().slice(0, 80);
    if (el.id && window.CSS && CSS.escape) {
      const lbl = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
      if (lbl && lbl.textContent) return lbl.textContent.replace(/\\s+/g, ' ').trim().slice(0, 80);
    }
    const parentLabel = el.closest('label');
    if (parentLabel && parentLabel.textContent) {
      return parentLabel.textContent.replace(/\\s+/g, ' ').trim().slice(0, 80);
    }
    return '';
  };

  const priorityScore = (el) => {
    const r = el.getBoundingClientRect();
    let s = 0;
    if (r.bottom >= -20 && r.top <= window.innerHeight * 1.35) s += 30;
    if (el.closest('main, article, [role="main"], #search, #content, #bodyContent, ytd-watch-flexy, ytd-two-column-search-results-renderer')) s += 20;
    if (el.closest('header, nav, footer, .vector-pinnable-element')) s -= 10;
    return s;
  };
  const byViewportAndMain = (a, b) => priorityScore(b) - priorityScore(a);

  const inputs = Array.from(
    document.querySelectorAll('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="submit"]):not([type="button"]), textarea, [contenteditable="true"], [role="textbox"]')
  )
    .filter(isVisible)
    .sort(byViewportAndMain)
    .slice(0, 20)
    .map((el) => ({
      selector: makeSelector(el),
      label: getLabelText(el),
      placeholder: (el.getAttribute('placeholder') || '').slice(0, 80),
      type: el.getAttribute('type') || el.tagName.toLowerCase(),
      value: (el.value || el.textContent || '').slice(0, 120),
    }));

  const toggles = Array.from(
    document.querySelectorAll('input[type="checkbox"], input[type="radio"], [role="switch"], [role="checkbox"], [role="radio"], [aria-pressed]')
  )
    .filter(isVisible)
    .sort(byViewportAndMain)
    .slice(0, 20)
    .map((el) => {
      const role = el.getAttribute('role') || '';
      const hasPressed = el.hasAttribute('aria-pressed');
      const isAriaToggle = role === 'switch' || role === 'checkbox' || role === 'radio' || hasPressed;
      const checked = hasPressed
        ? el.getAttribute('aria-pressed') === 'true'
        : isAriaToggle
        ? el.getAttribute('aria-checked') === 'true'
        : Boolean(el.checked);
      return {
        selector: makeSelector(el),
        label: getLabelText(el) || (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 80),
        checked,
        kind: hasPressed ? 'pressed_button' : isAriaToggle ? role : (el.type || 'checkbox'),
      };
    });

  const selects = Array.from(document.querySelectorAll('select, [role="combobox"], [aria-haspopup="listbox"]'))
    .filter(isVisible)
    .sort(byViewportAndMain)
    .slice(0, 10)
    .map((el) => ({
      selector: makeSelector(el),
      label: getLabelText(el) || (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 60),
      value: el.value || el.textContent || '',
      options: el.tagName.toLowerCase() === 'select'
        ? Array.from(el.options).slice(0, 10).map((o) => (o.textContent || o.value || '').trim()).filter(Boolean)
        : [],
    }));

  const buttons = Array.from(
    document.querySelectorAll('button, input[type="submit"], input[type="button"], [role="button"], [role="tab"], [role="menuitem"], summary')
  )
    .filter(isVisible)
    .sort(byViewportAndMain)
    .map((el) => {
      const text =
        (el.tagName === 'INPUT' ? el.value : (el.innerText || el.textContent)) ||
        el.getAttribute('aria-label') ||
        '';
      return {
        selector: makeSelector(el),
        text: text.replace(/\\s+/g, ' ').trim().slice(0, 80),
        disabled: Boolean(el.disabled || el.getAttribute('aria-disabled') === 'true'),
      };
    })
    .filter((b) => b.text.length > 0 && !b.text.startsWith('#') && !b.text.startsWith('.'))
    .slice(0, 25);

  const links = Array.from(document.querySelectorAll('a[href]'))
    .filter(isVisible)
    .sort(byViewportAndMain)
    .map((el) => ({
      text: (el.textContent || el.getAttribute('aria-label') || el.getAttribute('title') || '').replace(/\\s+/g, ' ').trim().slice(0, 80),
      href: el.href || '',
    }))
    .filter((l) => /^https?:\\/\\//i.test(l.href) && l.text.length > 0)
    .slice(0, 28);

  const media = [];
  Array.from(document.querySelectorAll('video, audio')).slice(0, 8).forEach((el) => {
    const srcEl = el.querySelector('source');
    const srcUrl = el.currentSrc || el.getAttribute('src') || (srcEl && srcEl.getAttribute('src')) || '';
    if (!srcUrl && el.readyState === 0) return;
    media.push({
      selector: makeSelector(el),
      kind: el.tagName.toLowerCase() === 'audio' ? 'audio' : 'video',
      title: (el.getAttribute('title') || el.getAttribute('aria-label') || document.title || 'فيديو').replace(/\\s+/g, ' ').trim().slice(0, 90),
      srcOrHref: srcUrl || window.location.href,
      paused: Boolean(el.paused),
    });
  });
  Array.from(document.querySelectorAll('iframe[src]')).slice(0, 8).forEach((el) => {
    const src = el.getAttribute('src') || '';
    if (/accounts\\.google\\.com|recaptcha|captcha|signin/i.test(src)) return;
    if (/(?:youtube(?:-nocookie)?\\.com\\/embed|youtu\\.be\\/|player\\.vimeo\\.com|dailymotion\\.com\\/embed|twitch\\.tv\\/embed|\\/(?:embed|player)\\/)/i.test(src)) {
      media.push({
        selector: makeSelector(el),
        kind: 'embed',
        title: (el.getAttribute('title') || 'مشغل فيديو مدمج').replace(/\\s+/g, ' ').trim().slice(0, 90),
        srcOrHref: src,
      });
    }
  });
  const seenVideoHrefs = new Set();
  Array.from(document.querySelectorAll('a[href]')).forEach((el) => {
    if (media.length >= 12) return;
    const href = el.href || '';
    if (seenVideoHrefs.has(href)) return;
    if (/(?:\\/watch\\b|\\/shorts\\/[a-zA-Z0-9_-]+|\\/video\\b|\\/videos\\/|vimeo\\.com\\/\\d+|\\.(?:mp4|webm|m3u8)(?:\\?|$))/i.test(href)) {
      seenVideoHrefs.add(href);
      const card = el.closest('ytd-rich-item-renderer, ytd-video-renderer, ytm-video-with-context-renderer, ytm-rich-item-renderer, article, li');
      const heading = card ? card.querySelector('h3, h4, #video-title, .media-item-headline') : null;
      const txt = (
        (heading && heading.textContent) ||
        el.getAttribute('title') ||
        el.getAttribute('aria-label') ||
        el.innerText ||
        el.textContent ||
        ''
      ).replace(/\\s+/g, ' ').trim().slice(0, 90);
      if (txt || media.length < 4) {
        media.push({
          selector: makeSelector(el),
          kind: 'video_link',
          title: txt || href,
          srcOrHref: href,
        });
      }
    }
  });

  const headings = Array.from(document.querySelectorAll('h1, h2, h3'))
    .filter(isVisible)
    .map((el) => (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 80))
    .filter(Boolean)
    .slice(0, 10);

  const mainRoot = document.querySelector('main, article, [role="main"], #bodyContent, #search') || document.body;
  const fullText = (mainRoot && mainRoot.innerText ? mainRoot.innerText : '').replace(/\\s+/g, ' ').trim();
  const maxScroll = Math.max(1, document.body.scrollHeight - window.innerHeight);
  const scrollPercent = document.body.scrollHeight > window.innerHeight
    ? Math.min(100, Math.max(0, Math.round((window.scrollY / maxScroll) * 100)))
    : 0;
  const scrollRatio = document.body.scrollHeight > window.innerHeight
    ? Math.min(0.75, window.scrollY / document.body.scrollHeight)
    : 0;
  const startOffset = scrollRatio > 0.08 ? Math.floor(fullText.length * scrollRatio) : 0;
  const textExcerpt = fullText.slice(startOffset, startOffset + 2200)
    .slice(0, 2200);

  return { inputs, toggles, selects, buttons, links, media, headings, scrollPercent, textExcerpt };
})()`;

async function capturePageSnapshot(
  sessionId: string,
  page: Page,
  actionResults: LiveBrowserActionResult[],
  captureScreenshot: boolean,
  navMeta?: { history: string[]; forwardHistory: string[] }
): Promise<LiveBrowserSnapshot> {
  const url = page.url();
  const title = await page.title().catch(() => url);

  const domData = (await page
    .evaluate(DOM_CAPTURE_SCRIPT)
    .catch(() => ({
      inputs: [],
      toggles: [],
      selects: [],
      buttons: [],
      links: [],
      media: [],
      headings: [],
      scrollPercent: 0,
      textExcerpt: '',
    }))) as {
    inputs: LiveBrowserSnapshot['inputs'];
    toggles: LiveBrowserSnapshot['toggles'];
    selects: LiveBrowserSnapshot['selects'];
    buttons: LiveBrowserSnapshot['buttons'];
    links: LiveBrowserSnapshot['links'];
    media: NonNullable<LiveBrowserSnapshot['media']>;
    headings?: string[];
    scrollPercent?: number;
    textExcerpt: string;
  };

  let screenshotBase64: string | undefined;
  if (captureScreenshot) {
    try {
      const buf = await page.screenshot({ type: 'jpeg', quality: 72 });
      screenshotBase64 = buf.toString('base64');
    } catch {
      screenshotBase64 = undefined;
    }
  }

  const prevHistory = navMeta?.history ?? [];
  const prevUrl = [...prevHistory].reverse().find((h) => !isSameBrowserPageUrl(h, url));

  return {
    sessionId,
    url: sanitizeExternalUrl(url) || url,
    title: title || url,
    actionResults,
    ...domData,
    canGoBack: Boolean(prevUrl),
    canGoForward: Boolean(navMeta?.forwardHistory?.length),
    previousUrl: prevUrl,
    screenshotBase64,
    updatedAt: Date.now(),
  };
}

interface HttpSessionEntry {
  url: string;
  html: string;
  history: string[];
  forwardHistory: string[];
  snapshot: LiveBrowserSnapshot;
  lastUsedAt: number;
}

const httpFallbackSessions = new Map<string, HttpSessionEntry>();
let browserLaunchUnavailable = false;

function decodeHtmlEntitiesQuick(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ');
}

function stripHtmlTagsQuick(input: string): string {
  return decodeHtmlEntitiesQuick(input.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function resolveRelativeSafeUrl(href: string, baseUrl: string): string | null {
  try {
    const resolved = new URL(href, baseUrl).toString();
    return sanitizeExternalUrl(resolved);
  } catch {
    return null;
  }
}

export function buildHttpFallbackSnapshotFromHtml(
  sessionId: string,
  pageUrl: string,
  html: string,
  actionResults: LiveBrowserActionResult[]
): LiveBrowserSnapshot {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? stripHtmlTagsQuick(titleMatch[1]).slice(0, 120) : pageUrl;

  const inputs: LiveBrowserSnapshot['inputs'] = [];
  const toggles: LiveBrowserSnapshot['toggles'] = [];
  const selects: LiveBrowserSnapshot['selects'] = [];
  const buttons: LiveBrowserSnapshot['buttons'] = [];
  const links: LiveBrowserSnapshot['links'] = [];
  const media: NonNullable<LiveBrowserSnapshot['media']> = [];

  const inputMatches = html.match(/<(?:input|textarea)\b[^>]*>/gi) ?? [];
  for (const tag of inputMatches) {
    const isTextarea = /^<textarea/i.test(tag);
    const type = isTextarea
      ? 'textarea'
      : (tag.match(/\btype\s*=\s*["']?([^"'\s>]+)/i)?.[1] || 'text').toLowerCase();
    if (type === 'hidden') continue;
    const name = tag.match(/\bname\s*=\s*["']([^"']+)/i)?.[1] || '';
    const id = tag.match(/\bid\s*=\s*["']([^"']+)/i)?.[1] || '';
    const aria = tag.match(/\baria-label\s*=\s*["']([^"']+)/i)?.[1] || '';
    const placeholder = tag.match(/\bplaceholder\s*=\s*["']([^"']+)/i)?.[1] || '';
    const value = tag.match(/\bvalue\s*=\s*["']([^"']*)/i)?.[1] || '';
    let label = aria || '';
    if (!label && id) {
      const lblRe = new RegExp(`<label[^>]+for\\s*=\\s*["']${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["'][^>]*>([\\s\\S]*?)<\\/label>`, 'i');
      const lblMatch = html.match(lblRe);
      if (lblMatch) label = stripHtmlTagsQuick(lblMatch[1]);
    }
    const selector = id
      ? `#${id}`
      : name
      ? `${isTextarea ? 'textarea' : 'input'}[name="${name}"]`
      : isTextarea
      ? 'textarea'
      : `input[type="${type}"]`;

    if (type === 'checkbox' || type === 'radio') {
      if (toggles.length < 15) {
        toggles.push({
          selector,
          label: label || value || name || type,
          checked: /\bchecked\b/i.test(tag),
          kind: type,
        });
      }
    } else if (type === 'submit' || type === 'button') {
      if (buttons.length < 15 && (value || aria)) {
        buttons.push({
          selector,
          text: decodeHtmlEntitiesQuick(value || aria).slice(0, 80),
          disabled: /\bdisabled\b/i.test(tag),
        });
      }
    } else if (inputs.length < 15) {
      inputs.push({
        selector,
        label: decodeHtmlEntitiesQuick(label || name).slice(0, 80),
        placeholder: decodeHtmlEntitiesQuick(placeholder).slice(0, 80),
        type,
        value: decodeHtmlEntitiesQuick(value).slice(0, 120),
      });
    }
  }

  const selectRegex = /<select\b([^>]*)>([\s\S]*?)<\/select>/gi;
  let sm: RegExpExecArray | null;
  while ((sm = selectRegex.exec(html)) !== null && selects.length < 8) {
    const attrs = sm[1] || '';
    const inner = sm[2] || '';
    const id = attrs.match(/\bid\s*=\s*["']([^"']+)/i)?.[1] || '';
    const name = attrs.match(/\bname\s*=\s*["']([^"']+)/i)?.[1] || '';
    const aria = attrs.match(/\baria-label\s*=\s*["']([^"']+)/i)?.[1] || '';
    const options: string[] = [];
    let selectedValue = '';
    const optRegex = /<option\b([^>]*)>([\s\S]*?)<\/option>/gi;
    let om: RegExpExecArray | null;
    while ((om = optRegex.exec(inner)) !== null && options.length < 15) {
      const oAttrs = om[1] || '';
      const oLabel = stripHtmlTagsQuick(om[2] || '');
      const oVal = decodeHtmlEntitiesQuick(oAttrs.match(/\bvalue\s*=\s*["']([^"']*)/i)?.[1] || oLabel);
      if (oLabel || oVal) {
        options.push(oLabel || oVal);
        if (!selectedValue || /\bselected\b/i.test(oAttrs)) {
          selectedValue = oLabel || oVal;
        }
      }
    }
    const selector = id ? `#${id}` : name ? `select[name="${name}"]` : 'select';
    selects.push({
      selector,
      label: decodeHtmlEntitiesQuick(aria || name || id).slice(0, 80),
      value: selectedValue,
      options,
    });
  }

  const buttonRegex = /<button\b([^>]*)>([\s\S]*?)<\/button>/gi;
  let bm: RegExpExecArray | null;
  while ((bm = buttonRegex.exec(html)) !== null && buttons.length < 15) {
    const attrs = bm[1] || '';
    const id = attrs.match(/\bid\s*=\s*["']([^"']+)/i)?.[1];
    const aria = attrs.match(/\baria-label\s*=\s*["']([^"']+)/i)?.[1] || '';
    const txt = stripHtmlTagsQuick(bm[2] || '') || decodeHtmlEntitiesQuick(aria);
    if (!txt) continue;
    buttons.push({
      selector: id ? `#${id}` : 'button',
      text: txt.slice(0, 80),
      disabled: /\bdisabled\b/i.test(attrs),
    });
  }

  const seenHrefs = new Set<string>();
  const seenVideoHrefs = new Set<string>();
  const anchorRegex = /<a\b([^>]*href\s*=\s*["']([^"']+)["'][^>]*)>([\s\S]*?)<\/a>/gi;
  let am: RegExpExecArray | null;
  while ((am = anchorRegex.exec(html)) !== null) {
    const resolved = resolveRelativeSafeUrl(decodeHtmlEntitiesQuick(am[2] || ''), pageUrl);
    if (!resolved) continue;
    const aria = (am[1] || '').match(/\b(?:aria-label|title)\s*=\s*["']([^"']+)/i)?.[1] || '';
    const txt = (stripHtmlTagsQuick(am[3] || '') || decodeHtmlEntitiesQuick(aria)).slice(0, 85);
    if (
      /(?:\/watch\b|\/shorts\/[a-zA-Z0-9_-]+|\/video\b|\/videos\/|vimeo\.com\/\d+|\.(?:mp4|webm|m3u8)(?:\?|$))/i.test(
        resolved
      )
    ) {
      if (!seenVideoHrefs.has(resolved) && media.length < 12) {
        seenVideoHrefs.add(resolved);
        media.push({
          selector: `a[href="${resolved}"]`,
          kind: 'video_link',
          title: txt || resolved,
          srcOrHref: resolved,
        });
      }
    }
    if (!seenHrefs.has(resolved) && links.length < 15 && txt) {
      seenHrefs.add(resolved);
      links.push({ text: txt, href: resolved });
    }
  }

  const videoTagRegex = /<(?:video|source)\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi;
  let vm: RegExpExecArray | null;
  while ((vm = videoTagRegex.exec(html)) !== null && media.length < 12) {
    const resolved = resolveRelativeSafeUrl(decodeHtmlEntitiesQuick(vm[1] || ''), pageUrl);
    if (resolved && !seenVideoHrefs.has(resolved)) {
      seenVideoHrefs.add(resolved);
      media.push({
        selector: 'video',
        kind: 'video',
        title,
        srcOrHref: resolved,
        paused: true,
      });
    }
  }

  // Extract initial YouTube video IDs and titles embedded inside ytInitialData JSON
  try {
    if (/(?:^|\.)youtube\.com$/i.test(new URL(pageUrl).hostname)) {
      const decodeYtText = (raw: string): string =>
        decodeHtmlEntitiesQuick(
          raw.replace(/\\u([0-9a-fA-F]{4})/g, (_m, hex) =>
            String.fromCharCode(parseInt(hex, 16))
          )
        );
      const ytVideoRendererRegex =
        /"videoRenderer":\{"videoId":"([a-zA-Z0-9_-]{11})"[\s\S]{0,1800}?"title":\{(?:"runs":\[\{"text":"([^"\\]{1,120})"|"simpleText":"([^"\\]{1,120})")/g;
      let yvrm: RegExpExecArray | null;
      while ((yvrm = ytVideoRendererRegex.exec(html)) !== null && media.length < 12) {
        const watchUrl = `https://www.youtube.com/watch?v=${yvrm[1]}`;
        if (!seenVideoHrefs.has(watchUrl)) {
          seenVideoHrefs.add(watchUrl);
          media.push({
            selector: `a[href*="${yvrm[1]}"]`,
            kind: 'video_link',
            title: decodeYtText(yvrm[2] || yvrm[3] || `YouTube Video (${yvrm[1]})`),
            srcOrHref: watchUrl,
          });
        }
      }
      const ytRendererRegex =
        /"videoId":"([a-zA-Z0-9_-]{11})"[\s\S]{0,1400}?"title":\{(?:"runs":\[\{"text":"([^"\\]{1,120})"|"simpleText":"([^"\\]{1,120})")/g;
      let yrm: RegExpExecArray | null;
      while ((yrm = ytRendererRegex.exec(html)) !== null && media.length < 12) {
        const watchUrl = `https://www.youtube.com/watch?v=${yrm[1]}`;
        if (!seenVideoHrefs.has(watchUrl)) {
          seenVideoHrefs.add(watchUrl);
          media.push({
            selector: `a[href*="${yrm[1]}"]`,
            kind: 'video_link',
            title: decodeYtText(yrm[2] || yrm[3] || `YouTube Video (${yrm[1]})`),
            srcOrHref: watchUrl,
          });
        }
      }
      const ytIdRegex = /"videoId":"([a-zA-Z0-9_-]{11})"/g;
      let ym: RegExpExecArray | null;
      while ((ym = ytIdRegex.exec(html)) !== null && media.length < 12) {
        const watchUrl = `https://www.youtube.com/watch?v=${ym[1]}`;
        if (!seenVideoHrefs.has(watchUrl)) {
          seenVideoHrefs.add(watchUrl);
          media.push({
            selector: `a[href*="${ym[1]}"]`,
            kind: 'video_link',
            title: `YouTube Video (${ym[1]})`,
            srcOrHref: watchUrl,
          });
        }
      }
    }
  } catch {
    // ignore URL parse error
  }

  const textExcerpt = stripHtmlTagsQuick(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
  ).slice(0, 2200);

  return {
    sessionId,
    url: pageUrl,
    title,
    actionResults,
    inputs,
    toggles,
    selects,
    buttons,
    links,
    media,
    textExcerpt,
    updatedAt: Date.now(),
  };
}

async function safeHttpFetchPage(rawUrl: string): Promise<{ ok: boolean; url: string; html: string; error?: string }> {
  let current = rawUrl;
  for (let hop = 0; hop < 4; hop += 1) {
    const checked = await verifyPublicBrowserTargetUrl(current);
    if (!checked.ok) {
      return { ok: false, url: current, html: '', error: checked.error };
    }
    current = checked.url;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    try {
      const resp = await fetch(current, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'ar,en-US;q=0.9,en;q=0.8',
          Cookie: 'CONSENT=YES+cb.20210328-17-p0.ar+FX+999; SOCS=CAESEwgDEgk0ODE3Nzk3MjQaAmFyIAEaBgiA_LyaBg',
        },
      });
      clearTimeout(timer);
      if (resp.status >= 300 && resp.status < 400) {
        const loc = resp.headers.get('location');
        if (!loc) break;
        const nextUrl = resolveRelativeSafeUrl(loc, current);
        if (!nextUrl) {
          return { ok: false, url: current, html: '', error: 'تم حظر إعادة توجيه غير صالحة.' };
        }
        current = nextUrl;
        continue;
      }
      const isYouTubeHost = /(?:^|\.)youtube\.com$/i.test(new URL(current).hostname);
      const maxChars = isYouTubeHost ? 2_400_000 : 600_000;
      const html = (await resp.text()).slice(0, maxChars);
      return { ok: true, url: current, html };
    } catch {
      clearTimeout(timer);
      return { ok: false, url: current, html: '', error: 'تعذر تحميل الصفحة حالياً عبر الشبكة.' };
    }
  }
  return { ok: true, url: current, html: '' };
}

async function findYouTubeVideoFallback(
  query?: string
): Promise<{ url: string; title: string } | null> {
  const searchTerms = (query || '').trim() || 'trending';
  const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(searchTerms)}`;
  const fetched = await safeHttpFetchPage(searchUrl);
  if (!fetched.ok || !fetched.html) return null;
  const snap = buildHttpFallbackSnapshotFromHtml('yt-lookup', fetched.url, fetched.html, []);
  const firstWatch =
    snap.media?.find((m) => /\/watch\?v=/i.test(m.srcOrHref)) ||
    snap.media?.[0];
  if (firstWatch?.srcOrHref) {
    return { url: firstWatch.srcOrHref, title: firstWatch.title || 'YouTube Video' };
  }
  return null;
}

function buildSearchSubmitUrl(
  currentUrl: string,
  html: string,
  query: string,
  targetText?: string,
  extraFields?: Record<string, string>
): string | null {
  try {
    const parsed = new URL(currentUrl);
    const host = parsed.hostname.toLowerCase();
    if (host.includes('youtube.com')) {
      return `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
    }
    if (host.includes('wikipedia.org')) {
      return `${parsed.origin}/wiki/Special:Search?search=${encodeURIComponent(query)}`;
    }
    if (host.includes('google.')) {
      return `https://www.google.com/search?q=${encodeURIComponent(query)}`;
    }
    if (host.includes('bing.com')) {
      return `https://www.bing.com/search?q=${encodeURIComponent(query)}`;
    }
    if (host.includes('duckduckgo.com')) {
      return `https://duckduckgo.com/?q=${encodeURIComponent(query)}`;
    }
    if (host.includes('github.com')) {
      return `https://github.com/search?q=${encodeURIComponent(query)}`;
    }
    if (host.includes('reddit.com')) {
      return `https://www.reddit.com/search/?q=${encodeURIComponent(query)}`;
    }
    if (host.includes('amazon.')) {
      return `${parsed.origin}/s?k=${encodeURIComponent(query)}`;
    }
    // Parse standard GET form in HTML and serialize filled fields
    const formMatch = html.match(/<form\b([^>]*)>([\s\S]*?)<\/form>/i);
    if (formMatch) {
      const attrs = formMatch[1] || '';
      const method = (attrs.match(/\bmethod\s*=\s*["']?([^"'\s>]+)/i)?.[1] || 'get').toLowerCase();
      if (method === 'get') {
        const actionAttr = attrs.match(/\baction\s*=\s*["']([^"']*)/i)?.[1] || currentUrl;
        const actionUrl = new URL(actionAttr || currentUrl, currentUrl);
        if (extraFields) {
          for (const [k, v] of Object.entries(extraFields)) {
            if (k && v) actionUrl.searchParams.set(k, v);
          }
        }
        const inputNameMatch = (formMatch[2] || '').match(/<input\b[^>]*\bname\s*=\s*["']([^"']+)["'][^>]*>/i);
        const fieldName =
          (targetText && /^[a-zA-Z0-9_-]{1,32}$/.test(targetText) ? targetText : '') ||
          inputNameMatch?.[1] ||
          'q';
        if (query) {
          actionUrl.searchParams.set(fieldName, query);
        }
        return sanitizeExternalUrl(actionUrl.toString());
      }
    }
  } catch {
    // ignore URL parse error
  }
  return null;
}

export async function executeHttpWebFallback(
  sessionId: string,
  actions: LiveBrowserAction[],
  seedHistory?: string[]
): Promise<LiveBrowserSnapshot> {
  const existing = httpFallbackSessions.get(sessionId);
  let currentUrl = existing?.url || '';
  let currentHtml = existing?.html || '';
  const history = existing?.history ? [...existing.history] : [];
  const forwardHistory = existing?.forwardHistory ? [...existing.forwardHistory] : [];
  if (!existing && Array.isArray(seedHistory) && seedHistory.length > 0) {
    const cleanSeed = seedHistory.map((u) => sanitizeExternalUrl(u)).filter((u): u is string => Boolean(u));
    if (cleanSeed.length > 0) {
      currentUrl = cleanSeed[cleanSeed.length - 1];
      for (const prev of cleanSeed.slice(0, -1)) {
        pushUniqueHistoryUrl(history, prev);
      }
      const initialFetch = await safeHttpFetchPage(currentUrl);
      if (initialFetch.ok) {
        currentUrl = initialFetch.url;
        currentHtml = initialFetch.html;
      }
    }
  }
  if (!currentUrl) currentUrl = 'https://www.google.com/';
  const formFields: Record<string, string> = {};
  let lastFilledValue = '';
  let lastFilledTarget = '';
  let snapshot: LiveBrowserSnapshot = existing?.snapshot || (
    currentHtml
      ? buildHttpFallbackSnapshotFromHtml(sessionId, currentUrl, currentHtml, [])
      : {
          sessionId,
          url: currentUrl,
          title: currentUrl,
          actionResults: [],
          inputs: [],
          toggles: [],
          selects: [],
          buttons: [],
          links: [],
          media: [],
          textExcerpt: '',
          updatedAt: Date.now(),
        }
  );
  const results: LiveBrowserActionResult[] = [];

  for (const action of actions) {
    try {
      if (action.type === 'goto') {
        if (!action.url) {
          results.push({ type: 'goto', ok: false, detail: 'لم يُمرّر رابط للانتقال إليه' });
          continue;
        }
        const checked = await verifyPublicBrowserTargetUrl(action.url);
        if (!checked.ok) {
          results.push({ type: 'goto', ok: false, detail: checked.error });
          continue;
        }
        if ((existing?.html || currentHtml) && isSameBrowserPageUrl(currentUrl, checked.url)) {
          results.push({ type: 'goto', ok: true, detail: `الصفحة مفتوحة بالفعل على ${currentUrl}` });
          continue;
        }
        const fetched = await safeHttpFetchPage(checked.url);
        if (!fetched.ok) {
          results.push({ type: 'goto', ok: false, detail: fetched.error || 'تعذر فتح الرابط' });
          continue;
        }
        if (currentHtml && currentUrl && !isSameBrowserPageUrl(currentUrl, fetched.url)) {
          pushUniqueHistoryUrl(history, currentUrl);
          forwardHistory.length = 0;
        }
        currentUrl = fetched.url;
        currentHtml = fetched.html;
        snapshot = buildHttpFallbackSnapshotFromHtml(sessionId, currentUrl, currentHtml, []);
        results.push({ type: 'goto', ok: true, detail: `تم فتح ${currentUrl}` });
      } else if (action.type === 'fill') {
        const textToFill = action.value ?? '';
        lastFilledValue = textToFill;
        lastFilledTarget = action.targetText || action.selector || '';
        const targetInp =
          snapshot.inputs
            .map((inp) => ({
              inp,
              score:
                (action.selector && inp.selector === action.selector ? 200 : 0) +
                Math.max(
                  scoreArabicTextMatch(lastFilledTarget, inp.label),
                  scoreArabicTextMatch(lastFilledTarget, inp.placeholder),
                  scoreArabicTextMatch(lastFilledTarget, inp.selector)
                ),
            }))
            .filter((x) => x.score >= 42)
            .sort((a, b) => b.score - a.score)[0]?.inp || snapshot.inputs[0];
        if (targetInp) {
          targetInp.value = textToFill;
          const fieldKey =
            targetInp.selector.match(/\[name="([^"]+)"\]/)?.[1] ||
            targetInp.selector.replace(/^#/, '') ||
            'q';
          formFields[fieldKey] = textToFill;
        } else if (lastFilledTarget) {
          formFields[lastFilledTarget] = textToFill;
        }
        if (action.submit) {
          const submittedUrl = buildSearchSubmitUrl(
            currentUrl,
            currentHtml,
            textToFill,
            action.targetText,
            formFields
          );
          if (submittedUrl) {
            const fetched = await safeHttpFetchPage(submittedUrl);
            if (fetched.ok) {
              pushUniqueHistoryUrl(history, currentUrl);
              forwardHistory.length = 0;
              currentUrl = fetched.url;
              currentHtml = fetched.html;
              snapshot = buildHttpFallbackSnapshotFromHtml(sessionId, currentUrl, currentHtml, []);
              results.push({
                type: 'fill',
                ok: true,
                detail: `تمت كتابة "${textToFill}" والانتقال إلى ${currentUrl}`,
              });
              continue;
            }
          }
        }
        if (targetInp || snapshot.inputs.length > 0) {
          results.push({
            type: 'fill',
            ok: true,
            detail: `تمت كتابة "${textToFill}"${action.submit ? ' وإرسال النموذج' : ''}`,
          });
        } else {
          results.push({
            type: 'fill',
            ok: false,
            detail: `لم أجد خانة الإدخال (${action.targetText || action.selector || 'المطلوبة'})`,
          });
        }
      } else if (action.type === 'press') {
        const key = action.key || 'Enter';
        if (/^enter$/i.test(key) && lastFilledValue) {
          const submittedUrl = buildSearchSubmitUrl(
            currentUrl,
            currentHtml,
            lastFilledValue,
            lastFilledTarget,
            formFields
          );
          if (submittedUrl) {
            const fetched = await safeHttpFetchPage(submittedUrl);
            if (fetched.ok) {
              pushUniqueHistoryUrl(history, currentUrl);
              forwardHistory.length = 0;
              currentUrl = fetched.url;
              currentHtml = fetched.html;
              snapshot = buildHttpFallbackSnapshotFromHtml(sessionId, currentUrl, currentHtml, []);
            } else {
              pushUniqueHistoryUrl(history, currentUrl);
              forwardHistory.length = 0;
              currentUrl = submittedUrl;
              snapshot.url = submittedUrl;
            }
            results.push({ type: 'press', ok: true, detail: `تم الإرسال إلى ${currentUrl}` });
            continue;
          }
        }
        results.push({ type: 'press', ok: true, detail: `تم الضغط على مفتاح ${key}` });
      } else if (action.type === 'select') {
        const target =
          snapshot.selects
            .map((s) => ({
              s,
              score:
                (action.selector && s.selector === action.selector ? 200 : 0) +
                scoreArabicTextMatch(action.targetText || '', s.label),
            }))
            .filter((x) => x.score >= 42)
            .sort((a, b) => b.score - a.score)[0]?.s || snapshot.selects[0];
        if (!target || !action.value) {
          results.push({
            type: 'select',
            ok: false,
            detail: `تعذر تحديد القائمة أو القيمة (${action.value || ''})`,
          });
        } else {
          const matchedOpt =
            target.options
              .map((o) => ({ o, score: scoreArabicTextMatch(action.value!, o) }))
              .filter((x) => x.score >= 42)
              .sort((a, b) => b.score - a.score)[0]?.o || action.value;
          target.value = matchedOpt;
          results.push({ type: 'select', ok: true, detail: `تم اختيار "${matchedOpt}"` });
        }
      } else if (action.type === 'play_media') {
        const kw = (action.targetText || '').trim();
        const isGeneric =
          !kw ||
          /^(?:شغ[ّل]?|افتح|تشغيل)?\s*(?:ال)?(?:اول|أول|هذا|هذه|ذات)?\s*(?:فيديو|مقطع|الفيديو|المقطع|الصوت|صوت|first\s*video|this\s*video|video|play)$/i.test(
            kw
          );
        const mediaList = snapshot.media ?? [];
        const matched = !isGeneric
          ? mediaList
              .map((m) => ({ m, score: scoreArabicTextMatch(kw, m.title) }))
              .filter((x) => x.score >= 42)
              .sort((a, b) => b.score - a.score)[0]?.m
          : undefined;
        let picked =
          matched ||
          mediaList.find((m) => m.kind === 'video' || /\/watch\b/i.test(m.srcOrHref)) ||
          mediaList.find((m) => !/\/shorts\/?$/i.test(m.srcOrHref));
        if (!picked && /(?:^|\.)youtube\.com$/i.test(new URL(currentUrl).hostname)) {
          const ytFound = await findYouTubeVideoFallback(isGeneric ? '' : kw);
          if (ytFound) {
            picked = {
              selector: 'a[href*="/watch"]',
              kind: 'video_link',
              title: ytFound.title,
              srcOrHref: ytFound.url,
            };
          }
        }
        if (picked?.srcOrHref) {
          const fetched = await safeHttpFetchPage(picked.srcOrHref);
          if (fetched.ok) {
            pushUniqueHistoryUrl(history, currentUrl);
            forwardHistory.length = 0;
            currentUrl = fetched.url;
            currentHtml = fetched.html;
            snapshot = buildHttpFallbackSnapshotFromHtml(sessionId, currentUrl, currentHtml, []);
          } else {
            pushUniqueHistoryUrl(history, currentUrl);
            forwardHistory.length = 0;
            currentUrl = picked.srcOrHref;
            snapshot.url = picked.srcOrHref;
          }
          results.push({
            type: 'play_media',
            ok: true,
            detail: `تم الوصول إلى الفيديو ("${picked.title}"): ${currentUrl}`,
          });
        } else {
          results.push({
            type: 'play_media',
            ok: false,
            detail: 'لم يُعثر على فيديو أو زر تشغيل مباشر في هذه الصفحة',
          });
        }
      } else if (action.type === 'click') {
        const kw = (action.targetText || '').trim();
        const isGenericVideo = /(?:اول|أول|هذا|هذه)?\s*(?:ال)?(?:فيديو|مقطع|video)/i.test(kw);
        if (isGenericVideo && (snapshot.media?.length || /youtube\.com/i.test(currentUrl))) {
          let firstVid: { srcOrHref: string; title: string } | undefined =
            snapshot.media?.find((m) => /\/watch\b/i.test(m.srcOrHref)) ||
            snapshot.media?.find((m) => !/\/shorts\/?$/i.test(m.srcOrHref));
          if (!firstVid && /youtube\.com/i.test(currentUrl)) {
            const ytFound = await findYouTubeVideoFallback();
            if (ytFound) {
              firstVid = { srcOrHref: ytFound.url, title: ytFound.title };
            }
          }
          if (firstVid?.srcOrHref) {
            const fetched = await safeHttpFetchPage(firstVid.srcOrHref);
            if (fetched.ok) {
              pushUniqueHistoryUrl(history, currentUrl);
              forwardHistory.length = 0;
              currentUrl = fetched.url;
              currentHtml = fetched.html;
              snapshot = buildHttpFallbackSnapshotFromHtml(sessionId, currentUrl, currentHtml, []);
            } else {
              pushUniqueHistoryUrl(history, currentUrl);
              forwardHistory.length = 0;
              currentUrl = firstVid.srcOrHref;
              snapshot.url = firstVid.srcOrHref;
            }
            results.push({ type: 'play_media', ok: true, detail: `تم فتح الفيديو: ${currentUrl}` });
            continue;
          }
        }
        const ordinal = parseArabicOrdinalTarget(kw);
        let matchedLink = snapshot.links
          .map((l) => ({ l, score: scoreArabicTextMatch(kw, l.text) }))
          .filter((x) => x.score >= 42)
          .sort((a, b) => b.score - a.score)[0]?.l;
        if (!matchedLink && ordinal && ordinal.kind !== 'button' && snapshot.links.length > 0) {
          matchedLink =
            ordinal.index === -1
              ? snapshot.links[snapshot.links.length - 1]
              : snapshot.links[Math.min(ordinal.index, snapshot.links.length - 1)];
        }
        if (matchedLink) {
          const fetched = await safeHttpFetchPage(matchedLink.href);
          if (fetched.ok) {
            pushUniqueHistoryUrl(history, currentUrl);
            forwardHistory.length = 0;
            currentUrl = fetched.url;
            currentHtml = fetched.html;
            snapshot = buildHttpFallbackSnapshotFromHtml(sessionId, currentUrl, currentHtml, []);
          } else {
            pushUniqueHistoryUrl(history, currentUrl);
            forwardHistory.length = 0;
            currentUrl = matchedLink.href;
            snapshot.url = matchedLink.href;
          }
          results.push({ type: 'click', ok: true, detail: `تم فتح "${matchedLink.text}"` });
          continue;
        }
        const matchedButton = snapshot.buttons
          .map((b) => ({
            b,
            score:
              (action.selector && b.selector === action.selector ? 200 : 0) +
              scoreArabicTextMatch(kw, b.text),
          }))
          .filter((x) => x.score >= 42)
          .sort((a, b) => b.score - a.score)[0]?.b;
        if (matchedButton) {
          if (lastFilledValue) {
            const submittedUrl = buildSearchSubmitUrl(
              currentUrl,
              currentHtml,
              lastFilledValue,
              lastFilledTarget,
              formFields
            );
            if (submittedUrl) {
              const fetched = await safeHttpFetchPage(submittedUrl);
              if (fetched.ok) {
                pushUniqueHistoryUrl(history, currentUrl);
                forwardHistory.length = 0;
                currentUrl = fetched.url;
                currentHtml = fetched.html;
                snapshot = buildHttpFallbackSnapshotFromHtml(sessionId, currentUrl, currentHtml, []);
              } else {
                pushUniqueHistoryUrl(history, currentUrl);
                forwardHistory.length = 0;
                currentUrl = submittedUrl;
                snapshot.url = submittedUrl;
              }
              results.push({
                type: 'click',
                ok: true,
                detail: `تم الضغط على "${matchedButton.text}" والانتقال إلى ${currentUrl}`,
              });
              continue;
            }
          }
          results.push({ type: 'click', ok: true, detail: `تم الضغط على زر "${matchedButton.text}"` });
        } else {
          results.push({
            type: 'click',
            ok: false,
            detail: `لم أجد العنصر (${action.targetText || action.selector || 'المطلوب'})`,
          });
        }
      } else if (action.type === 'toggle' || action.type === 'check' || action.type === 'uncheck') {
        const target =
          snapshot.toggles
            .map((t) => ({
              t,
              score:
                (action.selector && t.selector === action.selector ? 200 : 0) +
                scoreArabicTextMatch(action.targetText || '', t.label),
            }))
            .filter((x) => x.score >= 42)
            .sort((a, b) => b.score - a.score)[0]?.t || snapshot.toggles[0];
        if (!target) {
          results.push({
            type: action.type,
            ok: false,
            detail: `لم أجد خيار التفعيل (${action.targetText || action.selector || 'المطلوب'})`,
          });
        } else {
          target.checked = action.type === 'check' ? true : action.type === 'uncheck' ? false : !target.checked;
          results.push({
            type: action.type,
            ok: true,
            detail: `${target.label}: ${target.checked ? 'مفعّل' : 'ملغى التفعيل'}`,
          });
        }
      } else if (action.type === 'go_back') {
        let prev = history.pop();
        while (prev && isSameBrowserPageUrl(prev, currentUrl)) {
          prev = history.pop();
        }
        if (prev) {
          pushUniqueHistoryUrl(forwardHistory, currentUrl);
          const fetched = await safeHttpFetchPage(prev);
          currentUrl = fetched.ok ? fetched.url : prev;
          currentHtml = fetched.ok ? fetched.html : currentHtml;
          snapshot = buildHttpFallbackSnapshotFromHtml(sessionId, currentUrl, currentHtml, []);
          results.push({ type: 'go_back', ok: true, detail: `تم الرجوع خطوة للخلف إلى ${currentUrl}` });
        } else {
          results.push({
            type: 'go_back',
            ok: false,
            detail: 'هذه هي الصفحة الأولى المفتوحة ولا توجد صفحة سابقة للرجوع إليها',
          });
        }
      } else if (action.type === 'go_forward') {
        let next = forwardHistory.pop();
        while (next && isSameBrowserPageUrl(next, currentUrl)) {
          next = forwardHistory.pop();
        }
        if (next) {
          pushUniqueHistoryUrl(history, currentUrl);
          const fetched = await safeHttpFetchPage(next);
          currentUrl = fetched.ok ? fetched.url : next;
          currentHtml = fetched.ok ? fetched.html : currentHtml;
          snapshot = buildHttpFallbackSnapshotFromHtml(sessionId, currentUrl, currentHtml, []);
          results.push({ type: 'go_forward', ok: true, detail: `تم التقدم إلى ${currentUrl}` });
        } else {
          results.push({ type: 'go_forward', ok: false, detail: 'لا توجد صفحة تالية للتقدم إليها' });
        }
      } else if (action.type === 'reload') {
        const fetched = await safeHttpFetchPage(currentUrl);
        if (fetched.ok) {
          currentUrl = fetched.url;
          currentHtml = fetched.html;
          snapshot = buildHttpFallbackSnapshotFromHtml(sessionId, currentUrl, currentHtml, []);
          results.push({ type: 'reload', ok: true, detail: `تمت إعادة تحميل ${currentUrl}` });
        } else {
          results.push({ type: 'reload', ok: false, detail: fetched.error || 'تعذرت إعادة تحميل الصفحة' });
        }
      } else if (action.type === 'scroll' || action.type === 'wait') {
        results.push({ type: action.type, ok: true, detail: 'تم التمرير' });
      } else {
        results.push({
          type: action.type,
          ok: false,
          detail: 'تعذر تنفيذ هذا التفاعل البرمجي المباشر على هذا الموقع بدون بيئة الجافاسكربت الكاملة',
        });
      }
    } catch {
      results.push({
        type: action.type,
        ok: false,
        detail: 'تعذر تنفيذ الإجراء على الصفحة حالياً',
      });
    }
  }

  const prevUrl = [...history].reverse().find((h) => !isSameBrowserPageUrl(h, currentUrl));
  snapshot = {
    ...snapshot,
    url: currentUrl,
    actionResults: results,
    canGoBack: Boolean(prevUrl),
    canGoForward: forwardHistory.length > 0,
    previousUrl: prevUrl,
    updatedAt: Date.now(),
  };
  httpFallbackSessions.set(sessionId, {
    url: currentUrl,
    html: currentHtml,
    history,
    forwardHistory,
    snapshot,
    lastUsedAt: Date.now(),
  });
  return snapshot;
}

export function hasActiveLiveBrowserSession(sessionId: string): boolean {
  const entry = activeSessions.get(sessionId);
  if (entry && !entry.page.isClosed() && entry.page.url() !== 'about:blank') {
    return true;
  }
  return httpFallbackSessions.has(sessionId);
}

export async function getLiveBrowserSessionSummary(
  sessionId: string
): Promise<LiveBrowserSnapshot | null> {
  const entry = activeSessions.get(sessionId);
  if (entry && !entry.page.isClosed() && entry.page.url() !== 'about:blank') {
    if (entry.lastSnapshot) {
      return entry.lastSnapshot;
    }
    try {
      const snap = await capturePageSnapshot(sessionId, entry.page, [], false);
      entry.lastSnapshot = snap;
      return snap;
    } catch {
      return null;
    }
  }
  return httpFallbackSessions.get(sessionId)?.snapshot ?? null;
}

async function dismissCommonConsentOverlays(page: Page): Promise<boolean> {
  try {
    const isConsentPage =
      /consent\.(?:youtube|google)\.com/i.test(page.url()) ||
      (await page
        .locator('form[action*="consent"], ytd-consent-bump-v2-lightbox, tp-yt-paper-dialog:has-text("YouTube")')
        .count()
        .catch(() => 0)) > 0;
    const consentBtn = page
      .locator(
        'form[action*="consent"] button, ytd-consent-bump-v2-lightbox button:has-text("Accept all"), ytd-consent-bump-v2-lightbox button:has-text("قبول الكل"), button[aria-label*="Accept all" i], button[aria-label*="قبول الكل"], button:has-text("Accept all"), button:has-text("قبول الكل")'
      )
      .first();
    if (isConsentPage || (await consentBtn.count().catch(() => 0)) > 0) {
      if ((await consentBtn.count().catch(() => 0)) > 0) {
        await consentBtn.click({ timeout: 3500 }).catch(() => {});
        await page.waitForLoadState('domcontentloaded', { timeout: 6000 }).catch(() => {});
        await page.waitForTimeout(900);
        return true;
      }
    }
  } catch {
    // ignore consent helper failure
  }
  return false;
}

export async function executeLiveBrowserActions(
  sessionId: string,
  actions: LiveBrowserAction[],
  options?: { captureScreenshot?: boolean; forceHttpFallback?: boolean; seedHistory?: string[] }
): Promise<LiveBrowserSnapshot> {
  if (options?.forceHttpFallback || browserLaunchUnavailable) {
    return executeHttpWebFallback(sessionId, actions, options?.seedHistory);
  }
  let session: ActiveSessionEntry;
  try {
    session = await getOrCreateSession(sessionId);
  } catch {
    browserLaunchUnavailable = true;
    return executeHttpWebFallback(sessionId, actions, options?.seedHistory);
  }
  const { page } = session;
  if (options?.seedHistory && options.seedHistory.length > 0 && session.history.length === 0) {
    const cleanSeed = options.seedHistory
      .map((u) => sanitizeExternalUrl(u))
      .filter((u): u is string => Boolean(u));
    const pageNow = page.url();
    if (pageNow === 'about:blank' && cleanSeed.length > 0) {
      const currentFromSeed = cleanSeed[cleanSeed.length - 1];
      for (const prev of cleanSeed.slice(0, -1)) {
        pushUniqueHistoryUrl(session.history, prev);
      }
      const checkedSeed = await verifyPublicBrowserTargetUrl(currentFromSeed);
      if (checkedSeed.ok) {
        await page.goto(checkedSeed.url, { waitUntil: 'domcontentloaded', timeout: 12_000 }).catch(() => {});
      }
    } else {
      for (const prev of cleanSeed) {
        if (!isSameBrowserPageUrl(prev, pageNow)) {
          pushUniqueHistoryUrl(session.history, prev);
        }
      }
    }
  }
  const results: LiveBrowserActionResult[] = [];
  let preferredResolvedTitle = '';

  for (const action of actions) {
    const preActionUrl = page.url();
    try {
      if (action.type === 'goto') {
        if (!action.url) {
          results.push({ type: 'goto', ok: false, detail: 'لم يُمرّر رابط للانتقال إليه' });
          continue;
        }
        const checked = await verifyPublicBrowserTargetUrl(action.url);
        if (!checked.ok) {
          results.push({ type: 'goto', ok: false, detail: checked.error });
          continue;
        }
        const currentPageUrl = page.url();
        if (currentPageUrl && currentPageUrl !== 'about:blank' && isSameBrowserPageUrl(currentPageUrl, checked.url)) {
          results.push({ type: 'goto', ok: true, detail: `الصفحة مفتوحة بالفعل على ${currentPageUrl}` });
          continue;
        }
        await page.goto(checked.url, { waitUntil: 'domcontentloaded', timeout: 15_000 });
        await page.waitForLoadState('networkidle', { timeout: 2500 }).catch(() => {});
        await dismissCommonConsentOverlays(page);
        if (/youtube\.com|youtu\.be/i.test(page.url())) {
          await page
            .waitForSelector('a[href*="/watch"], a[href*="/shorts/"], video[src]', { timeout: 3500 })
            .catch(() => {});
        }
        await page
          .waitForFunction(() => !document.title.startsWith('Loading '), { timeout: 2500 })
          .catch(() => {});
        const landedUrl = page.url();
        try {
          if (landedUrl !== 'about:blank' && isRestrictedNetworkHost(new URL(landedUrl).hostname)) {
            await page.goto('about:blank');
            results.push({ type: 'goto', ok: false, detail: 'تم حظر إعادة توجيه إلى عنوان خاص' });
            continue;
          }
        } catch {
          // ignore url parse issue
        }
        if (preActionUrl && preActionUrl !== 'about:blank' && !isSameBrowserPageUrl(preActionUrl, landedUrl)) {
          pushUniqueHistoryUrl(session.history, preActionUrl);
          session.forwardHistory.length = 0;
        }
        results.push({ type: 'goto', ok: true, detail: `تم فتح ${landedUrl}` });
      } else if (action.type === 'fill') {
        let loc = await findInputLocator(page, action);
        if (!loc) {
          const searchToggle = page
            .locator('button[aria-label*="search" i]:visible, button[aria-label*="بحث"]:visible, [role="button"][aria-label*="search" i]:visible')
            .first();
          if ((await searchToggle.count().catch(() => 0)) > 0) {
            await searchToggle.click({ timeout: 2500 }).catch(() => {});
            await page.waitForTimeout(300);
            loc = await findInputLocator(page, action);
          }
        }
        if (!loc) {
          results.push({
            type: 'fill',
            ok: false,
            detail: `لم أجد خانة الإدخال (${action.targetText || action.selector || 'المطلوبة'})`,
          });
          continue;
        }
        const textToFill = action.value ?? '';
        await loc.click({ timeout: 5000 }).catch(() => {});
        await page.waitForTimeout(250);
        const overlayLoc = page
          .locator('.search-overlay input[type="search"]:visible, input[type="search"]:focus, textarea:focus, input:focus, [contenteditable="true"]:focus')
          .first();
        if ((await overlayLoc.count()) > 0) {
          loc = overlayLoc;
        }
        try {
          await loc.fill(textToFill, { timeout: 6000 });
        } catch {
          await loc.click({ force: true, timeout: 4000 }).catch(() => {});
          await page.keyboard.press('Control+A').catch(() => {});
          await page.keyboard.type(textToFill, { delay: 15 });
        }
        if (action.submit) {
          const urlBeforeSubmit = page.url();
          await Promise.all([
            page.waitForURL((u) => u.toString() !== urlBeforeSubmit && !u.toString().endsWith('#/search'), { timeout: 5000 }).catch(() => {}),
            loc.press('Enter').catch(() => {}),
          ]);
          if (page.url() === urlBeforeSubmit || page.url().endsWith('#/search')) {
            await Promise.all([
              page.waitForURL((u) => u.toString() !== urlBeforeSubmit && !u.toString().endsWith('#/search'), { timeout: 4000 }).catch(() => {}),
              loc
                .evaluate((el) => {
                  const inp = el as HTMLInputElement;
                  if (inp.form) {
                    if (typeof inp.form.requestSubmit === 'function') {
                      inp.form.requestSubmit();
                    } else {
                      inp.form.submit();
                    }
                  }
                })
                .catch(() => {}),
            ]);
          }
          if (page.url() === urlBeforeSubmit || page.url().endsWith('#/search')) {
            const firstSuggestionOrSubmit = page
              .locator('.search-overlay .results a:visible, button[type="submit"]:visible, input[type="submit"]:visible, button#search-icon-legacy:visible, button[aria-label*="Search" i]:visible, button[aria-label*="بحث"]:visible')
              .first();
            if ((await firstSuggestionOrSubmit.count()) > 0) {
              await Promise.all([
                page.waitForURL((u) => u.toString() !== urlBeforeSubmit && !u.toString().endsWith('#/search'), { timeout: 4000 }).catch(() => {}),
                firstSuggestionOrSubmit.click({ timeout: 3000 }).catch(() => {}),
              ]);
            }
          }
          await page.waitForLoadState('domcontentloaded', { timeout: 6000 }).catch(() => {});
          await page.waitForTimeout(550);
        }
        results.push({
          type: 'fill',
          ok: true,
          detail: `تمت كتابة "${textToFill}"${action.submit ? ' وإرسال النموذج' : ''}`,
        });
      } else if (action.type === 'click') {
        const isGenericVideoClick =
          !action.selector &&
          /(?:اول|أول|هذا|هذه)?\s*(?:ال)?(?:فيديو|مقطع|video)/i.test(action.targetText || '');
        const loc = isGenericVideoClick ? null : await findClickLocator(page, action);
        if (!loc && isGenericVideoClick) {
          let vStatus = await page
            .evaluate(() => {
              const links = Array.from(document.querySelectorAll('a[href]'))
                .map((a) => (a as HTMLAnchorElement).href || '')
                .filter((h) => /(?:\/watch\b|\/shorts\/[a-zA-Z0-9_-]+|\/video\b|\.(?:mp4|webm)(?:\?|$))/i.test(h));
              const picked =
                links.find((h) => /\/watch\b/i.test(h)) ||
                links.find((h) => !/\/shorts\/?$/i.test(h));
              return picked || '';
            })
            .catch(() => '');
          let vTitle = '';
          if (!vStatus && /(?:^|\.)youtube\.com$/i.test(new URL(page.url()).hostname)) {
            const ytFound = await findYouTubeVideoFallback();
            if (ytFound) {
              vStatus = ytFound.url;
              vTitle = ytFound.title;
            }
          }
          if (vStatus) {
            if (vTitle) preferredResolvedTitle = vTitle;
            await page.goto(vStatus, { waitUntil: 'domcontentloaded', timeout: 12_000 }).catch(() => {});
            await page
              .waitForFunction(
                () => Boolean(document.title && !/^(- )?YouTube$/i.test(document.title.trim())),
                { timeout: 1800 }
              )
              .catch(() => {});
            await page.waitForTimeout(500);
            results.push({ type: 'play_media', ok: true, detail: `تم الوصول إلى الفيديو${vTitle ? ` ("${vTitle}")` : ''}: ${page.url()}` });
            continue;
          }
        }
        if (!loc) {
          results.push({
            type: 'click',
            ok: false,
            detail: `لم أجد العنصر (${action.targetText || action.selector || 'المطلوب'})`,
          });
          continue;
        }
        await loc.scrollIntoViewIfNeeded().catch(() => {});
        // Prevent links with target="_blank" from stranding navigation off-session
        await loc
          .evaluate((el) => {
            const anchor = el.tagName === 'A' ? el : el.closest('a');
            if (anchor && anchor.getAttribute('target') === '_blank') {
              anchor.removeAttribute('target');
            }
          })
          .catch(() => {});
        const popupPromise = session.context
          .waitForEvent('page', { timeout: 1800 })
          .catch(() => null);
        try {
          await loc.click({ timeout: 5000 });
        } catch {
          await loc.click({ force: true, timeout: 4000 });
        }
        const popupPage = await popupPromise;
        if (popupPage) {
          const popupUrl = popupPage.url();
          await popupPage.close().catch(() => {});
          if (popupUrl && popupUrl !== 'about:blank') {
            const safePopup = await verifyPublicBrowserTargetUrl(popupUrl);
            if (safePopup.ok) {
              await page.goto(safePopup.url, { waitUntil: 'domcontentloaded', timeout: 10_000 }).catch(() => {});
            }
          }
        }
        await page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {});
        await page.waitForLoadState('networkidle', { timeout: 1400 }).catch(() => {});
        await page.waitForTimeout(450);
        results.push({
          type: 'click',
          ok: true,
          detail: `تم الضغط على "${action.targetText || action.selector}"`,
        });
      } else if (action.type === 'toggle' || action.type === 'check' || action.type === 'uncheck') {
        const loc = await findToggleLocator(page, action);
        if (!loc) {
          results.push({
            type: action.type,
            ok: false,
            detail: `لم أجد خيار التفعيل (${action.targetText || action.selector || 'المطلوب'})`,
          });
          continue;
        }
        let nextStateDesc = '';
        await loc.scrollIntoViewIfNeeded().catch(() => {});
        try {
          const isCheckable = await loc.evaluate((el) => {
            const tag = el.tagName.toLowerCase();
            const type = (el.getAttribute('type') || '').toLowerCase();
            return tag === 'input' && (type === 'checkbox' || type === 'radio');
          });
          if (isCheckable) {
            const current = await loc.isChecked();
            const wantChecked =
              action.type === 'check' ? true : action.type === 'uncheck' ? false : !current;
            try {
              await loc.setChecked(wantChecked, { timeout: 4000 });
            } catch {
              try {
                await loc.setChecked(wantChecked, { force: true, timeout: 4000 });
              } catch {
                await loc
                  .evaluate((el) => {
                    const lbl = el.closest('label') || (el.id ? document.querySelector(`label[for="${el.id}"]`) : null);
                    (lbl as HTMLElement | null)?.click?.() || (el as HTMLElement).click();
                  })
                  .catch(() => {});
              }
            }
            const afterChecked = await loc.isChecked().catch(() => wantChecked);
            nextStateDesc = afterChecked ? 'مفعّل' : 'ملغى التفعيل';
          } else {
            await loc.click({ force: true, timeout: 5000 });
            const postState = await loc
              .evaluate((el) => {
                const pressed = el.getAttribute('aria-pressed');
                const checked = el.getAttribute('aria-checked');
                if (pressed === 'true' || checked === 'true') return 'مفعّل';
                if (pressed === 'false' || checked === 'false') return 'ملغى التفعيل';
                return 'تم التبديل';
              })
              .catch(() => 'تم التبديل');
            nextStateDesc = postState;
          }
        } catch {
          await loc.click({ force: true, timeout: 5000 });
          nextStateDesc = 'تم التبديل';
        }
        await page.waitForTimeout(300);
        results.push({
          type: action.type,
          ok: true,
          detail: `${action.targetText || action.selector || 'الخيار'}: ${nextStateDesc}`,
        });
      } else if (action.type === 'select') {
        const loc = await findSelectLocator(page, action);
        if (!loc || !action.value) {
          const customTrigger = action.targetText
            ? await findAndTagFuzzyElementInPage(page, action.targetText, 'select')
            : null;
          if (customTrigger && action.value) {
            await customTrigger.scrollIntoViewIfNeeded().catch(() => {});
            await customTrigger.click({ timeout: 4000 }).catch(() => {});
            await page.waitForTimeout(350);
            const optLoc = await findAndTagFuzzyElementInPage(page, action.value, 'click');
            if (optLoc) {
              await optLoc.click({ timeout: 4000 }).catch(() => {});
              await page.waitForTimeout(350);
              results.push({ type: 'select', ok: true, detail: `تم اختيار "${action.value}"` });
              continue;
            }
          }
          results.push({
            type: 'select',
            ok: false,
            detail: `تعذر تحديد القائمة أو القيمة (${action.value || ''})`,
          });
          continue;
        }
        const tagName = await loc.evaluate((el) => el.tagName.toLowerCase()).catch(() => 'select');
        if (tagName === 'select') {
          let selectedOk = false;
          try {
            await loc.selectOption({ label: action.value }, { timeout: 4000 });
            selectedOk = true;
          } catch {
            try {
              await loc.selectOption(action.value, { timeout: 4000 });
              selectedOk = true;
            } catch {
              const matchedVal = await loc
                .evaluate((el, q) => {
                  const sel = el as HTMLSelectElement;
                  const norm = (s: string) =>
                    s.replace(/[\u064B-\u065F\u0670\u0640]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').trim().toLowerCase();
                  const qn = norm(q);
                  const opt = Array.from(sel.options).find(
                    (o) => norm(o.textContent || '').includes(qn) || norm(o.value || '').includes(qn)
                  );
                  return opt ? opt.value : null;
                }, action.value)
                .catch(() => null);
              if (matchedVal !== null) {
                await loc.selectOption(matchedVal, { timeout: 4000 });
                selectedOk = true;
              }
            }
          }
          if (!selectedOk) {
            results.push({ type: 'select', ok: false, detail: `لم أجد الخيار "${action.value}" في القائمة` });
            continue;
          }
        } else {
          await loc.click({ timeout: 4000 }).catch(() => {});
          await page.waitForTimeout(350);
          const optLoc = await findAndTagFuzzyElementInPage(page, action.value, 'click');
          if (!optLoc) {
            results.push({ type: 'select', ok: false, detail: `لم أجد الخيار "${action.value}" داخل القائمة` });
            continue;
          }
          await optLoc.click({ timeout: 4000 }).catch(() => {});
        }
        await page.waitForTimeout(300);
        results.push({ type: 'select', ok: true, detail: `تم اختيار "${action.value}"` });
      } else if (action.type === 'press') {
        const key = action.key || 'Enter';
        if (action.selector) {
          await page.locator(action.selector).first().press(key, { timeout: 5000 });
        } else {
          await page.keyboard.press(key);
        }
        await page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {});
        await page.waitForTimeout(350);
        results.push({ type: 'press', ok: true, detail: `تم الضغط على مفتاح ${key}` });
      } else if (action.type === 'play_media') {
        const beforeUrl = page.url();
        let handledDetail = '';
        await dismissCommonConsentOverlays(page);
        const rawTarget = (action.targetText || '').trim();
        const isGenericPlayRequest =
          !rawTarget ||
          /^(?:شغ[ّل]?|افتح|تشغيل)?\s*(?:ال)?(?:اول|أول|هذا|هذه|ذات)?\s*(?:فيديو|مقطع|الفيديو|المقطع|الصوت|صوت|first\s*video|this\s*video|video|play)$/i.test(
            rawTarget
          );

        if (action.selector) {
          const explicitLoc = page.locator(action.selector).first();
          if ((await explicitLoc.count()) > 0) {
            await explicitLoc.scrollIntoViewIfNeeded().catch(() => {});
            await explicitLoc.click({ force: true, timeout: 5000 }).catch(() => {});
            await page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {});
            await page.waitForTimeout(550);
          }
        } else if (rawTarget && !isGenericPlayRequest) {
          const matchedLoc = await findClickLocator(page, action);
          if (matchedLoc) {
            await matchedLoc.scrollIntoViewIfNeeded().catch(() => {});
            await matchedLoc.click({ force: true, timeout: 5000 }).catch(() => {});
            await page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {});
            await page.waitForTimeout(550);
          }
        }

        if (page.url() !== beforeUrl) {
          handledDetail = `تم فتح صفحة الفيديو: ${page.url()}`;
        } else {
          if (/youtube\.com|youtu\.be/i.test(page.url())) {
            await page
              .waitForSelector('a[href*="/watch"], a[href*="/shorts/"], video[src]', { timeout: 3000 })
              .catch(() => {});
          }
          const mediaStatus = await page
            .evaluate(async (kw) => {
              const vids = Array.from(document.querySelectorAll('video, audio')) as HTMLMediaElement[];
              for (const m of vids) {
                const hasSrc = Boolean(
                  m.currentSrc || m.getAttribute('src') || m.querySelector('source') || m.readyState >= 1
                );
                if (!hasSrc) continue;
                try {
                  m.muted = true;
                  await Promise.race([
                    m.play(),
                    new Promise((_, reject) => setTimeout(() => reject(new Error('play_timeout')), 1800)),
                  ]);
                  return { played: true, src: m.currentSrc || m.getAttribute('src') || '' };
                } catch {
                  // try next media element or video link
                }
              }

              const candidates = Array.from(document.querySelectorAll('a[href]'))
                .map((a) => {
                  const anchor = a as HTMLAnchorElement;
                  const href = anchor.href || '';
                  if (
                    !/(?:\/watch\b|\/shorts\/[a-zA-Z0-9_-]+|\/video\b|\/videos\/|vimeo\.com\/\d+|\.(?:mp4|webm|m3u8)(?:\?|$))/i.test(
                      href
                    )
                  ) {
                    return null;
                  }
                  const card = anchor.closest(
                    'ytd-rich-item-renderer, ytd-video-renderer, ytm-video-with-context-renderer, ytm-rich-item-renderer, article, li'
                  );
                  const heading = card?.querySelector('h3, h4, #video-title, .media-item-headline');
                  const title = (
                    heading?.textContent ||
                    anchor.getAttribute('title') ||
                    anchor.getAttribute('aria-label') ||
                    anchor.innerText ||
                    anchor.textContent ||
                    ''
                  )
                    .replace(/\s+/g, ' ')
                    .trim();
                  return { href, title };
                })
                .filter((x): x is { href: string; title: string } => Boolean(x));

              const matchedByKw = kw
                ? candidates.find((c) => c.title.toLowerCase().includes(kw.toLowerCase()))
                : undefined;
              const picked =
                matchedByKw ||
                candidates.find((c) => /\/watch\b/i.test(c.href)) ||
                candidates.find((c) => !/\/shorts\/?$/i.test(c.href));
              return {
                played: false,
                firstVideoHref: picked ? picked.href : '',
                firstVideoTitle: picked ? picked.title.slice(0, 90) : '',
              };
            }, isGenericPlayRequest ? '' : rawTarget)
            .catch(() => ({ played: false, src: '', firstVideoHref: '', firstVideoTitle: '' }));

          if ('played' in mediaStatus && mediaStatus.played) {
            handledDetail = `تم تشغيل عنصر الفيديو داخل الصفحة (${mediaStatus.src || page.url()})`;
          } else {
            let resolvedHref = 'firstVideoHref' in mediaStatus ? mediaStatus.firstVideoHref : '';
            let resolvedTitle = 'firstVideoTitle' in mediaStatus ? mediaStatus.firstVideoTitle : '';
            if (!resolvedHref && /(?:^|\.)youtube\.com$/i.test(new URL(page.url()).hostname)) {
              const ytFound = await findYouTubeVideoFallback(isGenericPlayRequest ? '' : rawTarget);
              if (ytFound) {
                resolvedHref = ytFound.url;
                resolvedTitle = ytFound.title;
              }
            }
            if (resolvedHref) {
              if (resolvedTitle) preferredResolvedTitle = resolvedTitle;
              await page
                .goto(resolvedHref, { waitUntil: 'domcontentloaded', timeout: 12_000 })
                .catch(() => {});
              await page
                .waitForFunction(
                  () => Boolean(document.title && !/^(- )?YouTube$/i.test(document.title.trim())),
                  { timeout: 1800 }
                )
                .catch(() => {});
              await page.waitForTimeout(500);
              await page
                .evaluate(async () => {
                  const v = document.querySelector('video') as HTMLVideoElement | null;
                  if (v) {
                    v.muted = true;
                    await Promise.race([
                      v.play(),
                      new Promise((_, reject) => setTimeout(() => reject(new Error('play_timeout')), 1200)),
                    ]).catch(() => {});
                  }
                })
                .catch(() => {});
              handledDetail = `تم الوصول إلى الفيديو${
                resolvedTitle ? ` ("${resolvedTitle}")` : ''
              }: ${page.url()}`;
            }
          }
        }
        if (handledDetail) {
          results.push({ type: 'play_media', ok: true, detail: handledDetail });
        } else {
          results.push({
            type: 'play_media',
            ok: false,
            detail: 'لم يُعثر على فيديو أو زر تشغيل مباشر في هذه الصفحة',
          });
        }
      } else if (action.type === 'scroll') {
        const dir = action.direction || 'down';
        await page.evaluate((d) => {
          if (d === 'top') window.scrollTo(0, 0);
          else if (d === 'bottom') window.scrollTo(0, document.body.scrollHeight);
          else if (d === 'up') window.scrollBy(0, -500);
          else window.scrollBy(0, 500);
        }, dir);
        await page.waitForTimeout(250);
        results.push({ type: 'scroll', ok: true, detail: `تم التمرير (${dir})` });
      } else if (action.type === 'wait') {
        await page.waitForTimeout(action.ms ?? 800);
        results.push({ type: 'wait', ok: true, detail: 'تم الانتظار' });
      } else if (action.type === 'go_back') {
        const beforeUrl = page.url();
        await page.goBack({ waitUntil: 'domcontentloaded', timeout: 8000 }).catch(() => null);
        await page.waitForLoadState('networkidle', { timeout: 1500 }).catch(() => {});
        await page.waitForTimeout(350);
        let afterUrl = page.url();
        if (afterUrl && afterUrl !== 'about:blank' && !isSameBrowserPageUrl(beforeUrl, afterUrl)) {
          if (beforeUrl && beforeUrl !== 'about:blank') {
            pushUniqueHistoryUrl(session.forwardHistory, beforeUrl);
          }
          if (session.history.length > 0 && isSameBrowserPageUrl(session.history[session.history.length - 1], afterUrl)) {
            session.history.pop();
          }
          results.push({ type: 'go_back', ok: true, detail: `تم الرجوع خطوة للخلف إلى ${afterUrl}` });
        } else {
          let prevUrl = session.history.pop();
          while (prevUrl && isSameBrowserPageUrl(prevUrl, beforeUrl)) {
            prevUrl = session.history.pop();
          }
          if (prevUrl) {
            const checkedPrev = await verifyPublicBrowserTargetUrl(prevUrl);
            if (checkedPrev.ok) {
              if (beforeUrl && beforeUrl !== 'about:blank') {
                pushUniqueHistoryUrl(session.forwardHistory, beforeUrl);
              }
              await page.goto(checkedPrev.url, { waitUntil: 'domcontentloaded', timeout: 15_000 });
              await page.waitForLoadState('networkidle', { timeout: 1800 }).catch(() => {});
              await page.waitForTimeout(400);
              afterUrl = page.url();
              results.push({ type: 'go_back', ok: true, detail: `تم الرجوع خطوة للخلف إلى ${afterUrl}` });
            } else {
              results.push({
                type: 'go_back',
                ok: false,
                detail: 'هذه هي الصفحة الأولى المفتوحة ولا توجد صفحة سابقة للرجوع إليها',
              });
            }
          } else {
            results.push({
              type: 'go_back',
              ok: false,
              detail: 'هذه هي الصفحة الأولى المفتوحة ولا توجد صفحة سابقة للرجوع إليها',
            });
          }
        }
      } else if (action.type === 'go_forward') {
        const beforeUrl = page.url();
        await page.goForward({ waitUntil: 'domcontentloaded', timeout: 8000 }).catch(() => null);
        await page.waitForLoadState('networkidle', { timeout: 1500 }).catch(() => {});
        await page.waitForTimeout(350);
        let afterUrl = page.url();
        if (afterUrl && afterUrl !== 'about:blank' && !isSameBrowserPageUrl(beforeUrl, afterUrl)) {
          if (beforeUrl && beforeUrl !== 'about:blank') {
            pushUniqueHistoryUrl(session.history, beforeUrl);
          }
          if (
            session.forwardHistory.length > 0 &&
            isSameBrowserPageUrl(session.forwardHistory[session.forwardHistory.length - 1], afterUrl)
          ) {
            session.forwardHistory.pop();
          }
          results.push({ type: 'go_forward', ok: true, detail: `تم التقدم إلى ${afterUrl}` });
        } else {
          let nextUrl = session.forwardHistory.pop();
          while (nextUrl && isSameBrowserPageUrl(nextUrl, beforeUrl)) {
            nextUrl = session.forwardHistory.pop();
          }
          if (nextUrl) {
            const checkedNext = await verifyPublicBrowserTargetUrl(nextUrl);
            if (checkedNext.ok) {
              if (beforeUrl && beforeUrl !== 'about:blank') {
                pushUniqueHistoryUrl(session.history, beforeUrl);
              }
              await page.goto(checkedNext.url, { waitUntil: 'domcontentloaded', timeout: 15_000 });
              await page.waitForLoadState('networkidle', { timeout: 1800 }).catch(() => {});
              await page.waitForTimeout(400);
              afterUrl = page.url();
              results.push({ type: 'go_forward', ok: true, detail: `تم التقدم إلى ${afterUrl}` });
            } else {
              results.push({ type: 'go_forward', ok: false, detail: 'لا توجد صفحة تالية للتقدم إليها' });
            }
          } else {
            results.push({ type: 'go_forward', ok: false, detail: 'لا توجد صفحة تالية للتقدم إليها' });
          }
        }
      } else if (action.type === 'reload') {
        const curUrl = page.url();
        if (!curUrl || curUrl === 'about:blank') {
          results.push({ type: 'reload', ok: false, detail: 'لا توجد صفحة مفتوحة لإعادة تحميلها' });
        } else {
          await page.reload({ waitUntil: 'domcontentloaded', timeout: 15_000 });
          await page.waitForLoadState('networkidle', { timeout: 1800 }).catch(() => {});
          await dismissCommonConsentOverlays(page);
          await page.waitForTimeout(400);
          results.push({ type: 'reload', ok: true, detail: `تمت إعادة تحميل ${page.url()}` });
        }
      } else if (action.type === 'run_js' && action.value) {
        const jsOut = await page.evaluate((code) => {
          const fn = new Function('document', 'window', code);
          const res = fn(document, window);
          return res === undefined ? 'done' : String(res).slice(0, 300);
        }, action.value);
        results.push({ type: 'run_js', ok: true, detail: String(jsOut) });
      }
      if (
        action.type !== 'goto' &&
        action.type !== 'go_back' &&
        action.type !== 'go_forward' &&
        action.type !== 'reload'
      ) {
        const postActionUrl = page.url();
        if (
          preActionUrl &&
          preActionUrl !== 'about:blank' &&
          postActionUrl &&
          postActionUrl !== 'about:blank' &&
          !isSameBrowserPageUrl(preActionUrl, postActionUrl)
        ) {
          pushUniqueHistoryUrl(session.history, preActionUrl);
          session.forwardHistory.length = 0;
        }
      }
    } catch (err) {
      results.push({
        type: action.type,
        ok: false,
        detail: err instanceof Error ? err.message.slice(0, 140) : 'فشل تنفيذ الإجراء',
      });
    }
  }

  session.lastUsedAt = Date.now();
  try {
    const snapshot = await capturePageSnapshot(
      sessionId,
      page,
      results,
      Boolean(options?.captureScreenshot),
      { history: session.history, forwardHistory: session.forwardHistory }
    );
    if (
      preferredResolvedTitle &&
      (!snapshot.title || /^(- )?YouTube$/i.test(snapshot.title.trim()) || snapshot.title === snapshot.url)
    ) {
      snapshot.title = preferredResolvedTitle;
    }
    session.lastSnapshot = snapshot;
    return snapshot;
  } catch {
    return executeHttpWebFallback(sessionId, actions, options?.seedHistory);
  }
}
