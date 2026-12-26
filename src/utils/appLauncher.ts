import { sanitizeExternalUrl } from './urlSafety.ts';

export type ExternalAppAction =
  | 'open'
  | 'search'
  | 'open_channel'
  | 'open_profile'
  | 'play_video'
  | 'open_url'
  | 'send_message'
  | 'navigate'
  | 'compose';

export interface ExternalAppTarget {
  id: string;
  label: string;
  androidPackage: string;
  androidScheme?: string;
  webFallbackUrl: string;
  aliases: string[];
}

export interface ExternalAppLaunchRequest {
  appName?: string;
  action?: ExternalAppAction;
  query?: string;
  target?: string;
  url?: string;
  messageText?: string;
  note?: string;
}

export interface ResolvedExternalAppLaunch {
  appId: string;
  appLabel: string;
  packageName: string;
  action: ExternalAppAction;
  launchUrl: string;
  webFallbackUrl: string;
  intentUrl: string;
  query?: string;
  target?: string;
  resolvedExact: boolean;
}

export interface ExternalAppSessionStep {
  timestamp: number;
  action: ExternalAppAction;
  url: string;
  summary: string;
}

export interface ExternalAppSession {
  appId: string;
  appLabel: string;
  packageName: string;
  lastUrl: string;
  lastAction: ExternalAppAction;
  lastQuery?: string;
  lastTarget?: string;
  openedAt: number;
  updatedAt: number;
  history: ExternalAppSessionStep[];
}

export interface OutsideAppContextSnapshot {
  source: 'share_target' | 'clipboard' | 'webhook' | 'manual';
  appLabel?: string;
  url?: string;
  title?: string;
  text?: string;
  timestamp: number;
}

const SESSION_STORAGE_KEY = 'nawa-external-app-session-v1';
const OUTSIDE_CTX_STORAGE_KEY = 'nawa-outside-app-context-v1';
const MAX_HISTORY_STEPS = 10;

export const EXTERNAL_APPS_CATALOG: ExternalAppTarget[] = [
  { id: 'whatsapp', label: 'واتساب', androidPackage: 'com.whatsapp', webFallbackUrl: 'https://web.whatsapp.com', aliases: ['whatsapp', 'واتساب', 'واتس', 'الواتس', 'الواتساب'] },
  { id: 'telegram', label: 'تيليجرام', androidPackage: 'org.telegram.messenger', webFallbackUrl: 'https://web.telegram.org', aliases: ['telegram', 'تيليجرام', 'تليجرام', 'تلجرام', 'تلي'] },
  { id: 'instagram', label: 'إنستغرام', androidPackage: 'com.instagram.android', webFallbackUrl: 'https://www.instagram.com', aliases: ['instagram', 'انستغرام', 'إنستغرام', 'انستقرام', 'انستا'] },
  { id: 'tiktok', label: 'تيك توك', androidPackage: 'com.zhiliaoapp.musically', webFallbackUrl: 'https://www.tiktok.com', aliases: ['tiktok', 'تيك توك', 'تيكتوك', 'التيك توك'] },
  { id: 'youtube', label: 'يوتيوب', androidPackage: 'com.google.android.youtube', webFallbackUrl: 'https://www.youtube.com', aliases: ['youtube', 'يوتيوب', 'اليوتيوب'] },
  { id: 'snapchat', label: 'سناب شات', androidPackage: 'com.snapchat.android', webFallbackUrl: 'https://www.snapchat.com', aliases: ['snapchat', 'سناب', 'سناب شات', 'السناب'] },
  { id: 'x', label: 'إكس (تويتر)', androidPackage: 'com.twitter.android', webFallbackUrl: 'https://x.com', aliases: ['twitter', 'تويتر', 'اكس', 'إكس', 'x app', 'x'] },
  { id: 'facebook', label: 'فيسبوك', androidPackage: 'com.facebook.katana', webFallbackUrl: 'https://www.facebook.com', aliases: ['facebook', 'فيسبوك', 'فيس بوك', 'الفيس'] },
  { id: 'messenger', label: 'ماسنجر', androidPackage: 'com.facebook.orca', webFallbackUrl: 'https://www.messenger.com', aliases: ['messenger', 'ماسنجر', 'مسنجر'] },
  { id: 'discord', label: 'ديسكورد', androidPackage: 'com.discord', webFallbackUrl: 'https://discord.com/app', aliases: ['discord', 'ديسكورد', 'الديسكورد'] },
  { id: 'spotify', label: 'سبوتيفاي', androidPackage: 'com.spotify.music', webFallbackUrl: 'https://open.spotify.com', aliases: ['spotify', 'سبوتيفاي', 'سبوتيفي'] },
  { id: 'netflix', label: 'نتفليكس', androidPackage: 'com.netflix.mediaclient', webFallbackUrl: 'https://www.netflix.com', aliases: ['netflix', 'نتفليكس', 'نتفلكس'] },
  { id: 'capcut', label: 'CapCut', androidPackage: 'com.lemon.lvoverseas', webFallbackUrl: 'https://www.capcut.com', aliases: ['capcut', 'كاب كات', 'كابكات'] },
  { id: 'gmail', label: 'جيميل', androidPackage: 'com.google.android.gm', webFallbackUrl: 'https://mail.google.com', aliases: ['gmail', 'جيميل', 'البريد', 'الايميل', 'الإيميل'] },
  { id: 'maps', label: 'خرائط جوجل', androidPackage: 'com.google.android.apps.maps', webFallbackUrl: 'https://maps.google.com', aliases: ['maps', 'خرائط', 'الخرائط', 'خرائط جوجل', 'قوقل ماب'] },
  { id: 'drive', label: 'جوجل درايف', androidPackage: 'com.google.android.apps.docs', webFallbackUrl: 'https://drive.google.com', aliases: ['drive', 'درايف', 'جوجل درايف'] },
  { id: 'calendar', label: 'التقويم', androidPackage: 'com.google.android.calendar', webFallbackUrl: 'https://calendar.google.com', aliases: ['calendar', 'التقويم', 'تقويم'] },
  { id: 'photos', label: 'صور جوجل', androidPackage: 'com.google.android.apps.photos', webFallbackUrl: 'https://photos.google.com', aliases: ['photos', 'الصور', 'صور جوجل', 'الاستوديو', 'المعرض'] },
  { id: 'chrome', label: 'كروم', androidPackage: 'com.android.chrome', webFallbackUrl: 'https://www.google.com', aliases: ['chrome', 'كروم', 'المتصفح', 'google', 'جوجل', 'قوقل'] },
  { id: 'settings', label: 'الإعدادات', androidPackage: 'com.android.settings', androidScheme: 'android.settings.SETTINGS', webFallbackUrl: 'https://support.google.com/android', aliases: ['settings', 'الاعدادات', 'الإعدادات', 'الضبط', 'ضبط'] },
  { id: 'playstore', label: 'متجر جوجل', androidPackage: 'com.android.vending', webFallbackUrl: 'https://play.google.com/store', aliases: ['play store', 'playstore', 'play_store', 'google play', 'google_play', 'متجر بلاي', 'متجر قوقل', 'بلاي ستور', 'بلاي سطور', 'بلايستور', 'بلايسطور', 'المتجر', 'جوجل بلاي', 'قوقل بلاي', 'متجر التطبيقات'] },
  { id: 'pinterest', label: 'بينتريست', androidPackage: 'com.pinterest', webFallbackUrl: 'https://www.pinterest.com', aliases: ['pinterest', 'بينتريست', 'بنتريست'] },
  { id: 'linkedin', label: 'لينكدإن', androidPackage: 'com.linkedin.android', webFallbackUrl: 'https://www.linkedin.com', aliases: ['linkedin', 'لينكدإن', 'لينكدان'] },
  { id: 'twitch', label: 'تويتش', androidPackage: 'tv.twitch.android.app', webFallbackUrl: 'https://www.twitch.tv', aliases: ['twitch', 'تويتش', 'توتش'] },
  { id: 'reddit', label: 'ريديت', androidPackage: 'com.reddit.frontpage', webFallbackUrl: 'https://www.reddit.com', aliases: ['reddit', 'ريديت'] },
  { id: 'notion', label: 'نوشن', androidPackage: 'notion.id', webFallbackUrl: 'https://www.notion.so', aliases: ['notion', 'نوشن'] },
  { id: 'github', label: 'GitHub', androidPackage: 'com.github.android', webFallbackUrl: 'https://github.com', aliases: ['github', 'جيت هاب', 'غيت هاب', 'جيتهاب'] },
  { id: 'chatgpt', label: 'ChatGPT', androidPackage: 'com.openai.chatgpt', webFallbackUrl: 'https://chatgpt.com', aliases: ['chatgpt', 'شات جي بي تي'] },
  { id: 'translate', label: 'ترجمة جوجل', androidPackage: 'com.google.android.apps.translate', webFallbackUrl: 'https://translate.google.com', aliases: ['translate', 'الترجمة', 'ترجمة جوجل'] },
  { id: 'calculator', label: 'الآلة الحاسبة', androidPackage: 'com.google.android.calculator', webFallbackUrl: 'https://www.google.com/search?q=calculator', aliases: ['calculator', 'الحاسبة', 'الآلة الحاسبة', 'حاسبة'] },
];

function normalizeAppQuery(raw: string): string {
  return (raw || '')
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[\u064B-\u0652]/g, '')
    .replace(/(?:تطبيق|برنامج|ابلكيشن|app|افتحي|افتح)\s*/gi, '')
    .trim();
}

function cleanHandle(raw: string): string {
  return (raw || '')
    .trim()
    .replace(/^@+/, '')
    .replace(/[^a-zA-Z0-9._-]/g, '');
}

function buildAndroidIntentFromHttpsUrl(httpsUrl: string, packageName?: string): string {
  const safe = sanitizeExternalUrl(httpsUrl);
  if (!safe) return '';
  try {
    const u = new URL(safe);
    const scheme = u.protocol.replace(':', '');
    const pathAndQuery = `${u.host}${u.pathname}${u.search}${u.hash}`;
    const pkgPart = packageName ? `package=${packageName};` : '';
    return `intent://${pathAndQuery}#Intent;scheme=${scheme};action=android.intent.action.VIEW;${pkgPart}S.browser_fallback_url=${encodeURIComponent(safe)};end`;
  } catch {
    return safe;
  }
}

export function detectAppFromUrl(rawUrl: string): ExternalAppTarget | null {
  const safe = sanitizeExternalUrl(rawUrl);
  if (!safe) return null;
  try {
    const host = new URL(safe).hostname.toLowerCase().replace(/^www\./, '');
    if (host.includes('youtube.com') || host === 'youtu.be') return EXTERNAL_APPS_CATALOG.find((a) => a.id === 'youtube') ?? null;
    if (host.includes('tiktok.com')) return EXTERNAL_APPS_CATALOG.find((a) => a.id === 'tiktok') ?? null;
    if (host.includes('instagram.com')) return EXTERNAL_APPS_CATALOG.find((a) => a.id === 'instagram') ?? null;
    if (host.includes('whatsapp.com') || host === 'wa.me') return EXTERNAL_APPS_CATALOG.find((a) => a.id === 'whatsapp') ?? null;
    if (host.includes('t.me') || host.includes('telegram.org')) return EXTERNAL_APPS_CATALOG.find((a) => a.id === 'telegram') ?? null;
    if (host === 'x.com' || host.includes('twitter.com')) return EXTERNAL_APPS_CATALOG.find((a) => a.id === 'x') ?? null;
    if (host.includes('spotify.com')) return EXTERNAL_APPS_CATALOG.find((a) => a.id === 'spotify') ?? null;
    if (host.includes('maps.google.') || host.includes('goo.gl/maps')) return EXTERNAL_APPS_CATALOG.find((a) => a.id === 'maps') ?? null;
    if (host.includes('github.com')) return EXTERNAL_APPS_CATALOG.find((a) => a.id === 'github') ?? null;
    if (host.includes('reddit.com')) return EXTERNAL_APPS_CATALOG.find((a) => a.id === 'reddit') ?? null;
    if (host.includes('twitch.tv')) return EXTERNAL_APPS_CATALOG.find((a) => a.id === 'twitch') ?? null;
    if (host.includes('facebook.com')) return EXTERNAL_APPS_CATALOG.find((a) => a.id === 'facebook') ?? null;
    if (host.includes('pinterest.com')) return EXTERNAL_APPS_CATALOG.find((a) => a.id === 'pinterest') ?? null;
    if (host.includes('linkedin.com')) return EXTERNAL_APPS_CATALOG.find((a) => a.id === 'linkedin') ?? null;
    if (host.includes('discord.com')) return EXTERNAL_APPS_CATALOG.find((a) => a.id === 'discord') ?? null;
    return EXTERNAL_APPS_CATALOG.find((a) => a.id === 'chrome') ?? null;
  } catch {
    return null;
  }
}

export function findExternalAppTarget(rawName: string): ExternalAppTarget | null {
  const q = normalizeAppQuery(rawName);
  if (!q) return null;
  for (const app of EXTERNAL_APPS_CATALOG) {
    if (
      normalizeAppQuery(app.id) === q ||
      normalizeAppQuery(app.label) === q ||
      app.androidPackage.toLowerCase() === q
    ) {
      return app;
    }
  }
  for (const app of EXTERNAL_APPS_CATALOG) {
    for (const alias of app.aliases) {
      const normAlias = normalizeAppQuery(alias);
      if (normAlias.length < 2) continue;
      if (q === normAlias || q.includes(normAlias)) {
        return app;
      }
    }
  }
  return null;
}

/**
 * Builds a precise deep-link URL inside the target app so follow-ups open the
 * requested video, channel, profile, search, chat, or map destination instead
 * of resetting back to the app home screen.
 */
export function resolveExternalAppAction(
  req: ExternalAppLaunchRequest,
  options?: {
    isAndroidDevice?: boolean;
    activeSession?: ExternalAppSession | null;
  }
): ResolvedExternalAppLaunch | null {
  const isAndroid = Boolean(options?.isAndroidDevice);
  const activeSession = options?.activeSession ?? null;
  const rawUrl = (req.url || '').trim();
  const safeDirectUrl = rawUrl ? sanitizeExternalUrl(rawUrl) : null;

  if (rawUrl && /^(?:javascript|vbscript|file|data):/i.test(rawUrl)) return null;
  if (req.appName && /^(?:javascript|vbscript|file|data):/i.test(req.appName.trim())) return null;

  // Determine the target app (explicit appName -> detect from URL -> inherit active session!)
  let catalogHit: ExternalAppTarget | null = null;
  if (req.appName?.trim()) {
    catalogHit = findExternalAppTarget(req.appName.trim());
  }
  if (!catalogHit && safeDirectUrl) {
    catalogHit = detectAppFromUrl(safeDirectUrl);
  }
  if (!catalogHit && !req.appName?.trim() && activeSession) {
    catalogHit =
      EXTERNAL_APPS_CATALOG.find((a) => a.id === activeSession.appId) ?? {
        id: activeSession.appId,
        label: activeSession.appLabel,
        androidPackage: activeSession.packageName,
        webFallbackUrl: activeSession.lastUrl,
        aliases: [],
      };
  }

  const rawPkg = (req.appName || '').trim();
  if (!catalogHit && /^[a-z][a-z0-9_]*(\.[a-z0-9_]+){2,}$/i.test(rawPkg)) {
    const safeFallback = safeDirectUrl || `https://play.google.com/store/apps/details?id=${encodeURIComponent(rawPkg)}`;
    const intentUrl = safeDirectUrl
      ? buildAndroidIntentFromHttpsUrl(safeFallback, rawPkg)
      : `intent://#Intent;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;package=${rawPkg};S.browser_fallback_url=${encodeURIComponent(safeFallback)};end`;
    return {
      appId: rawPkg,
      appLabel: rawPkg,
      packageName: rawPkg,
      action: req.action || (safeDirectUrl ? 'open_url' : 'open'),
      launchUrl: isAndroid ? intentUrl : safeFallback,
      webFallbackUrl: safeFallback,
      intentUrl,
      query: req.query?.trim() || undefined,
      target: req.target?.trim() || undefined,
      resolvedExact: Boolean(safeDirectUrl),
    };
  }

  if (!catalogHit && safeDirectUrl) {
    const fallbackApp = detectAppFromUrl(safeDirectUrl) ?? EXTERNAL_APPS_CATALOG.find((a) => a.id === 'chrome')!;
    const intentUrl = buildAndroidIntentFromHttpsUrl(safeDirectUrl, fallbackApp.androidPackage);
    return {
      appId: fallbackApp.id,
      appLabel: fallbackApp.label,
      packageName: fallbackApp.androidPackage,
      action: 'open_url',
      launchUrl: isAndroid ? intentUrl : safeDirectUrl,
      webFallbackUrl: safeDirectUrl,
      intentUrl,
      query: req.query?.trim() || undefined,
      target: req.target?.trim() || undefined,
      resolvedExact: true,
    };
  }

  if (!catalogHit) return null;

  const action: ExternalAppAction = req.action || (safeDirectUrl ? 'open_url' : 'open');
  const query = (req.query || '').trim();
  const target = (req.target || '').trim();
  const msgText = (req.messageText || '').trim();
  const handle = cleanHandle(target || (query.startsWith('@') ? query : ''));

  let finalUrl = safeDirectUrl || sanitizeExternalUrl(catalogHit.webFallbackUrl) || 'https://www.google.com';
  let resolvedExact = Boolean(safeDirectUrl);

  if (!safeDirectUrl) {
    const term = query || target;
    switch (catalogHit.id) {
      case 'youtube':
        if (action === 'open_channel' && target.startsWith('@') && handle) {
          finalUrl = `https://www.youtube.com/@${handle}`;
          resolvedExact = true;
        } else if (action === 'open_channel' && term) {
          finalUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(term)}&sp=EgIQAg%3D%3D`;
          resolvedExact = false;
        } else if ((action === 'search' || action === 'play_video') && term) {
          finalUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(term)}`;
          resolvedExact = false;
        } else if (action === 'open' && activeSession?.appId === 'youtube' && activeSession.lastUrl) {
          finalUrl = activeSession.lastUrl;
          resolvedExact = true;
        }
        break;
      case 'tiktok':
        if ((action === 'open_profile' || action === 'open_channel') && handle) {
          finalUrl = `https://www.tiktok.com/@${handle}`;
          resolvedExact = true;
        } else if ((action === 'search' || action === 'play_video' || action === 'open_channel') && term) {
          finalUrl = `https://www.tiktok.com/search?q=${encodeURIComponent(term)}`;
          resolvedExact = false;
        }
        break;
      case 'instagram':
        if ((action === 'open_profile' || action === 'open_channel') && handle) {
          finalUrl = `https://www.instagram.com/${handle}/`;
          resolvedExact = true;
        } else if (action === 'search' && term) {
          finalUrl = `https://www.instagram.com/explore/search/keyword/?q=${encodeURIComponent(term)}`;
          resolvedExact = false;
        }
        break;
      case 'x':
        if ((action === 'open_profile' || action === 'open_channel') && handle) {
          finalUrl = `https://x.com/${handle}`;
          resolvedExact = true;
        } else if (action === 'compose' && (msgText || term)) {
          finalUrl = `https://x.com/intent/tweet?text=${encodeURIComponent(msgText || term)}`;
          resolvedExact = true;
        } else if (action === 'search' && term) {
          finalUrl = `https://x.com/search?q=${encodeURIComponent(term)}`;
          resolvedExact = true;
        }
        break;
      case 'telegram':
        if ((action === 'open_profile' || action === 'open_channel') && handle) {
          finalUrl = `https://t.me/${handle}`;
          resolvedExact = true;
        } else if (action === 'send_message' && (msgText || term)) {
          finalUrl = `https://t.me/share/url?url=${encodeURIComponent('https://t.me')}&text=${encodeURIComponent(msgText || term)}`;
          resolvedExact = true;
        }
        break;
      case 'whatsapp': {
        const digits = (target || '').replace(/[^0-9]/g, '');
        if (action === 'send_message' && digits.length >= 7) {
          finalUrl = `https://wa.me/${digits}${msgText ? `?text=${encodeURIComponent(msgText)}` : ''}`;
          resolvedExact = true;
        } else if (action === 'send_message' && msgText) {
          finalUrl = `https://api.whatsapp.com/send?text=${encodeURIComponent(msgText)}`;
          resolvedExact = true;
        }
        break;
      }
      case 'spotify':
        if ((action === 'search' || action === 'play_video') && term) {
          finalUrl = `https://open.spotify.com/search/${encodeURIComponent(term)}`;
          resolvedExact = true;
        }
        break;
      case 'maps':
        if ((action === 'navigate' || action === 'search') && term) {
          finalUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(term)}`;
          resolvedExact = true;
        }
        break;
      case 'github':
        if ((action === 'open_profile' || action === 'open_channel') && handle) {
          finalUrl = `https://github.com/${handle}`;
          resolvedExact = true;
        } else if (action === 'search' && term) {
          finalUrl = `https://github.com/search?q=${encodeURIComponent(term)}`;
          resolvedExact = true;
        }
        break;
      case 'reddit':
        if (action === 'search' && term) {
          finalUrl = `https://www.reddit.com/search/?q=${encodeURIComponent(term)}`;
          resolvedExact = true;
        }
        break;
      case 'twitch':
        if ((action === 'open_channel' || action === 'open_profile') && handle) {
          finalUrl = `https://www.twitch.tv/${handle}`;
          resolvedExact = true;
        } else if (action === 'search' && term) {
          finalUrl = `https://www.twitch.tv/search?term=${encodeURIComponent(term)}`;
          resolvedExact = true;
        }
        break;
      case 'chrome':
        if (action === 'search' && term) {
          finalUrl = `https://www.google.com/search?q=${encodeURIComponent(term)}`;
          resolvedExact = true;
        }
        break;
      case 'playstore': {
        const isPkg = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+){1,}$/i.test(target);
        if (isPkg) {
          finalUrl = `https://play.google.com/store/apps/details?id=${encodeURIComponent(target)}`;
          resolvedExact = true;
        } else if (term) {
          finalUrl = `https://play.google.com/store/search?q=${encodeURIComponent(term)}&c=apps`;
          resolvedExact = true;
        }
        break;
      }
      default:
        if (action === 'search' && term) {
          finalUrl = `https://www.google.com/search?q=${encodeURIComponent(`${catalogHit.label} ${term}`)}`;
          resolvedExact = false;
        }
        break;
    }
  }

  const safeFinal = sanitizeExternalUrl(finalUrl) || 'https://www.google.com';
  const useViewIntent =
    action !== 'open' ||
    Boolean(safeDirectUrl) ||
    safeFinal !== catalogHit.webFallbackUrl;
  const intentUrl = catalogHit.androidScheme && !useViewIntent
    ? `intent:#Intent;action=${catalogHit.androidScheme};package=${catalogHit.androidPackage};S.browser_fallback_url=${encodeURIComponent(safeFinal)};end`
    : useViewIntent
    ? buildAndroidIntentFromHttpsUrl(safeFinal, catalogHit.androidPackage)
    : `intent://#Intent;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;package=${catalogHit.androidPackage};S.browser_fallback_url=${encodeURIComponent(safeFinal)};end`;

  return {
    appId: catalogHit.id,
    appLabel: catalogHit.label,
    packageName: catalogHit.androidPackage,
    action,
    launchUrl: isAndroid ? intentUrl : safeFinal,
    webFallbackUrl: safeFinal,
    intentUrl,
    query: query || undefined,
    target: target || undefined,
    resolvedExact,
  };
}

/** Backwards-compatible wrapper used by simple callers & tests. */
export function resolveExternalAppLaunch(
  rawAppOrPackage: string,
  isAndroidDevice = false
): { appLabel: string; launchUrl: string; webFallbackUrl: string; intentUrl: string } | null {
  const res = resolveExternalAppAction(
    { appName: rawAppOrPackage, action: 'open' },
    { isAndroidDevice }
  );
  if (!res) return null;
  return {
    appLabel: res.appLabel,
    launchUrl: res.launchUrl,
    webFallbackUrl: res.webFallbackUrl,
    intentUrl: res.intentUrl,
  };
}

export function applyLaunchToExternalSession(
  prev: ExternalAppSession | null,
  launch: ResolvedExternalAppLaunch,
  summaryText?: string,
  now = Date.now()
): ExternalAppSession {
  const sameApp = prev && prev.appId === launch.appId;
  const actionSummary =
    summaryText ||
    (launch.query || launch.target
      ? `${launch.action}: ${launch.query || launch.target}`
      : launch.action);
  const newStep: ExternalAppSessionStep = {
    timestamp: now,
    action: launch.action,
    url: launch.webFallbackUrl,
    summary: actionSummary.slice(0, 120),
  };
  return {
    appId: launch.appId,
    appLabel: launch.appLabel,
    packageName: launch.packageName,
    lastUrl: launch.webFallbackUrl,
    lastAction: launch.action,
    lastQuery: launch.query || (sameApp ? prev.lastQuery : undefined),
    lastTarget: launch.target || (sameApp ? prev.lastTarget : undefined),
    openedAt: sameApp ? prev.openedAt : now,
    updatedAt: now,
    history: [newStep, ...(sameApp ? prev.history : [])].slice(0, MAX_HISTORY_STEPS),
  };
}

export function formatExternalAppSessionForModel(
  session: ExternalAppSession | null,
  outsideContext?: OutsideAppContextSnapshot | null,
  awayDurationText?: string
): string {
  const lines: string[] = [];
  if (session) {
    lines.push(
      `### الجلسة الخارجية النشطة (يجب المتابعة عليها دون إعادة الفتح من الصفحة الرئيسية إلا إذا طلب المستخدم تطبيقاً آخر):`,
      `- التطبيق/الموقع النشط: ${session.appLabel} (${session.packageName})`,
      `- آخر رابط دقيق: ${session.lastUrl}`,
      `- آخر إجراء: ${session.lastAction}`
    );
    if (session.lastQuery) lines.push(`- آخر بحث/فيديو: ${session.lastQuery}`);
    if (session.lastTarget) lines.push(`- آخر قناة/حساب: ${session.lastTarget}`);
    if (awayDurationText) lines.push(`- كان المستخدم خارج التطبيق لمدة: ${awayDurationText}`);
    if (session.history.length > 0) {
      lines.push(
        `- خطوات الجلسة الأخيرة:`,
        ...session.history.slice(0, 5).map((s) => `  • ${s.summary} (${s.url})`)
      );
    }
    lines.push(
      `- قاعدة حاسمة: عند طلب المستخدم «شغّل هذا الفيديو» أو «ادخل هذه القناة» أو «ابحث عن...» أو «ارجع»، استدعي open_external_app مع تحديد action و query/target/url بدقة لمتابعة نفس التطبيق (${session.appLabel}) وعدم فتح الصفحة الرئيسية من الصفر.`
    );
  }
  if (outsideContext && (outsideContext.url || outsideContext.text || outsideContext.title)) {
    const srcLabel =
      outsideContext.source === 'share_target'
        ? 'مشاركة مباشرة من تطبيق آخر'
        : outsideContext.source === 'webhook'
        ? 'جسر مزامنة خارجي'
        : outsideContext.source === 'clipboard'
        ? 'الحافظة'
        : 'تحديث يدوي';
    lines.push(`### آخر سياق وصل من خارج التطبيق (${srcLabel}):`);
    if (outsideContext.appLabel) lines.push(`- التطبيق: ${outsideContext.appLabel}`);
    if (outsideContext.title) lines.push(`- العنوان: ${outsideContext.title}`);
    if (outsideContext.url) lines.push(`- الرابط الدقيق: ${outsideContext.url}`);
    if (outsideContext.text) lines.push(`- النص المرفق: ${outsideContext.text.slice(0, 260)}`);
  }
  return lines.join('\n');
}

export function loadExternalAppSession(): ExternalAppSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ExternalAppSession;
    if (!parsed || typeof parsed.appId !== 'string' || typeof parsed.lastUrl !== 'string') return null;
    const safeUrl = sanitizeExternalUrl(parsed.lastUrl);
    if (!safeUrl) return null;
    return { ...parsed, lastUrl: safeUrl, history: Array.isArray(parsed.history) ? parsed.history : [] };
  } catch {
    return null;
  }
}

export function saveExternalAppSession(session: ExternalAppSession | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!session) {
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
    } else {
      window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
    }
  } catch {
    // ignore quota errors
  }
}

export function loadOutsideAppContext(): OutsideAppContextSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(OUTSIDE_CTX_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as OutsideAppContextSnapshot;
    if (!parsed || typeof parsed.timestamp !== 'number') return null;
    return {
      ...parsed,
      url: parsed.url ? sanitizeExternalUrl(parsed.url) || undefined : undefined,
    };
  } catch {
    return null;
  }
}

export function saveOutsideAppContext(ctx: OutsideAppContextSnapshot | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!ctx) {
      window.localStorage.removeItem(OUTSIDE_CTX_STORAGE_KEY);
    } else {
      window.localStorage.setItem(OUTSIDE_CTX_STORAGE_KEY, JSON.stringify(ctx));
    }
  } catch {
    // ignore
  }
}
