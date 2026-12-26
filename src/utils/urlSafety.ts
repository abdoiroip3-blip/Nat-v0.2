export interface ExternalLinkItem {
  id: string;
  url: string;
  title: string;
  description?: string;
  externalBrowserUrl?: string;
  editedPageUrl?: string;
}

const URL_EXTRACT_REGEX = /https?:\/\/[^\s<>"{}|\\^`\[\]()«»]+/gi;
const BARE_DOMAIN_EXTRACT_REGEX =
  /(?:^|[\s(>«"'،:])((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,14}(?::\d{2,5})?(?:\/[^\s<>"{}|\\^`\[\]()«»]*)?)/gi;
const DISALLOWED_FILE_SUFFIX_REGEX =
  /\.(?:py|js|mjs|cjs|ts|tsx|jsx|css|scss|less|html|htm|json|yaml|yml|xml|csv|tsv|md|txt|rtf|pdf|docx?|xlsx?|pptx?|png|jpe?g|webp|gif|svg|bmp|heic|heif|mp4|mov|webm|mp3|wav|ogg|m4a|zip|rar|7z|tar|gz|sh|ps1|sql|php|cpp|hpp|c|h|java|kt|rs|go|rb|lua|srt|vtt|exe|apk|dmg|iso|log|env|lock|config|ini|toml)$/i;

const KNOWN_SITE_ALIASES: Array<{ pattern: RegExp; url: string }> = [
  { pattern: /(?:^|\s)(?:جوجل|غوغل|قوقل|google)(?:\s|$)/i, url: 'https://www.google.com/' },
  { pattern: /(?:^|\s)(?:يوتيوب|youtube)(?:\s|$)/i, url: 'https://www.youtube.com/' },
  { pattern: /(?:^|\s)(?:ويكيبيديا|wikipedia)(?:\s|$)/i, url: 'https://ar.wikipedia.org/' },
  { pattern: /(?:^|\s)(?:فيسبوك|فيس بوك|facebook)(?:\s|$)/i, url: 'https://www.facebook.com/' },
  { pattern: /(?:^|\s)(?:انستغرام|إنستغرام|انستقرام|انستا|instagram)(?:\s|$)/i, url: 'https://www.instagram.com/' },
  { pattern: /(?:^|\s)(?:تيك توك|تيكتوك|tiktok)(?:\s|$)/i, url: 'https://www.tiktok.com/' },
  { pattern: /(?:^|\s)(?:تويتر|منصة إكس|منصة اكس|twitter)(?:\s|$)/i, url: 'https://x.com/' },
  { pattern: /(?:^|\s)(?:جيت هاب|جيتهاب|غيت هاب|github)(?:\s|$)/i, url: 'https://github.com/' },
  { pattern: /(?:^|\s)(?:ريديت|reddit)(?:\s|$)/i, url: 'https://www.reddit.com/' },
  { pattern: /(?:^|\s)(?:امازون|أمازون|amazon)(?:\s|$)/i, url: 'https://www.amazon.com/' },
  { pattern: /(?:^|\s)(?:نتفلكس|نتفليكس|netflix)(?:\s|$)/i, url: 'https://www.netflix.com/' },
  { pattern: /(?:^|\s)(?:سبوتيفاي|spotify)(?:\s|$)/i, url: 'https://open.spotify.com/' },
  { pattern: /(?:^|\s)(?:بنترست|بنتريست|بينترست|pinterest)(?:\s|$)/i, url: 'https://www.pinterest.com/' },
  { pattern: /(?:^|\s)(?:كانفا|canva)(?:\s|$)/i, url: 'https://www.canva.com/' },
  { pattern: /(?:^|\s)(?:ديسكورد|discord)(?:\s|$)/i, url: 'https://discord.com/' },
  { pattern: /(?:^|\s)(?:لينكد ان|لينكدإن|لينكدان|linkedin)(?:\s|$)/i, url: 'https://www.linkedin.com/' },
  { pattern: /(?:^|\s)(?:تليجرام|تيليجرام|تلغرام|تلقرام|telegram)(?:\s|$)/i, url: 'https://web.telegram.org/' },
  { pattern: /(?:^|\s)(?:واتساب|واتس اب|whatsapp)(?:\s|$)/i, url: 'https://web.whatsapp.com/' },
  { pattern: /(?:^|\s)(?:سناب شات|سنابشات|سناب|snapchat)(?:\s|$)/i, url: 'https://www.snapchat.com/' },
  { pattern: /(?:^|\s)(?:تويتش|twitch)(?:\s|$)/i, url: 'https://www.twitch.tv/' },
  { pattern: /(?:^|\s)(?:ساوند كلاود|ساوندكلاود|soundcloud)(?:\s|$)/i, url: 'https://soundcloud.com/' },
  { pattern: /(?:^|\s)(?:نون|noon)(?:\s|$)/i, url: 'https://www.noon.com/' },
  { pattern: /(?:^|\s)(?:شي ان|شي إن|شيان|shein)(?:\s|$)/i, url: 'https://www.shein.com/' },
  { pattern: /(?:^|\s)(?:علي اكسبريس|علي إكسبريس|aliexpress)(?:\s|$)/i, url: 'https://www.aliexpress.com/' },
  { pattern: /(?:^|\s)(?:حراج|haraj)(?:\s|$)/i, url: 'https://haraj.com.sa/' },
  { pattern: /(?:^|\s)(?:ايباي|إيباي|ebay)(?:\s|$)/i, url: 'https://www.ebay.com/' },
  { pattern: /(?:^|\s)(?:تشات جي بي تي|شات جي بي تي|chatgpt|openai)(?:\s|$)/i, url: 'https://chatgpt.com/' },
  { pattern: /(?:^|\s)(?:بينج|بينغ|bing)(?:\s|$)/i, url: 'https://www.bing.com/' },
  { pattern: /(?:^|\s)(?:داك داك جو|duckduckgo)(?:\s|$)/i, url: 'https://duckduckgo.com/' },
  { pattern: /(?:^|\s)(?:كورا|quora)(?:\s|$)/i, url: 'https://www.quora.com/' },
  { pattern: /(?:^|\s)(?:ميديم|medium)(?:\s|$)/i, url: 'https://medium.com/' },
  { pattern: /(?:^|\s)(?:فيجما|فيغما|figma)(?:\s|$)/i, url: 'https://www.figma.com/' },
  { pattern: /(?:^|\s)(?:نوشن|notion)(?:\s|$)/i, url: 'https://www.notion.so/' },
  { pattern: /(?:^|\s)(?:تريلو|trello)(?:\s|$)/i, url: 'https://trello.com/' },
  { pattern: /(?:^|\s)(?:سلاك|slack)(?:\s|$)/i, url: 'https://slack.com/' },
  { pattern: /(?:^|\s)(?:زوم|zoom)(?:\s|$)/i, url: 'https://zoom.us/' },
  { pattern: /(?:^|\s)(?:يوديمي|udemy)(?:\s|$)/i, url: 'https://www.udemy.com/' },
  { pattern: /(?:^|\s)(?:كورسيرا|coursera)(?:\s|$)/i, url: 'https://www.coursera.org/' },
  { pattern: /(?:^|\s)(?:خان اكاديمي|أكاديمية خان|khan academy)(?:\s|$)/i, url: 'https://www.khanacademy.org/' },
  { pattern: /(?:^|\s)(?:الجزيرة|aljazeera)(?:\s|$)/i, url: 'https://www.aljazeera.net/' },
  { pattern: /(?:^|\s)(?:العربية|alarabiya)(?:\s|$)/i, url: 'https://www.alarabiya.net/' },
  { pattern: /(?:^|\s)(?:سكاي نيوز|sky news)(?:\s|$)/i, url: 'https://www.skynewsarabia.com/' },
  { pattern: /(?:^|\s)(?:بي بي سي|bbc)(?:\s|$)/i, url: 'https://www.bbc.com/arabic' },
  { pattern: /(?:^|\s)(?:كورة|كوره|kooora)(?:\s|$)/i, url: 'https://www.kooora.com/' },
  { pattern: /(?:^|\s)(?:جيميل|جميل|gmail)(?:\s|$)/i, url: 'https://mail.google.com/' },
  { pattern: /(?:^|\s)(?:خرائط جوجل|google maps)(?:\s|$)/i, url: 'https://maps.google.com/' },
  { pattern: /(?:^|\s)(?:ترجمة جوجل|google translate)(?:\s|$)/i, url: 'https://translate.google.com/' },
  { pattern: /(?:^|\s)(?:ابل|آبل|apple)(?:\s|$)/i, url: 'https://www.apple.com/' },
  { pattern: /(?:^|\s)(?:مايكروسوفت|microsoft)(?:\s|$)/i, url: 'https://www.microsoft.com/' },
  { pattern: /(?:^|\s)(?:ياهو|yahoo)(?:\s|$)/i, url: 'https://www.yahoo.com/' },
  { pattern: /(?:^|\s)(?:ستاك اوفر فلو|stackoverflow|stack overflow)(?:\s|$)/i, url: 'https://stackoverflow.com/' },
  { pattern: /(?:^|\s)(?:خمسات|khamsat)(?:\s|$)/i, url: 'https://khamsat.com/' },
  { pattern: /(?:^|\s)(?:مستقل|mostaql)(?:\s|$)/i, url: 'https://mostaql.com/' },
  { pattern: /(?:^|\s)(?:فريلانسر|freelancer)(?:\s|$)/i, url: 'https://www.freelancer.com/' },
  { pattern: /(?:^|\s)(?:فايفر|fiverr)(?:\s|$)/i, url: 'https://www.fiverr.com/' },
  { pattern: /(?:^|\s)(?:ابورك|أبورك|upwork)(?:\s|$)/i, url: 'https://www.upwork.com/' },
  { pattern: /(?:^|\s)(?:باي بال|بايبال|paypal)(?:\s|$)/i, url: 'https://www.paypal.com/' },
  { pattern: /(?:^|\s)(?:ادوبي|أدوبي|adobe)(?:\s|$)/i, url: 'https://www.adobe.com/' },
  { pattern: /(?:^|\s)(?:دروب بوكس|دروببوكس|dropbox)(?:\s|$)/i, url: 'https://www.dropbox.com/' },
  { pattern: /(?:^|\s)(?:ديلي موشن|dailymotion)(?:\s|$)/i, url: 'https://www.dailymotion.com/' },
  { pattern: /(?:^|\s)(?:فيميو|vimeo)(?:\s|$)/i, url: 'https://vimeo.com/' },
  { pattern: /(?:^|\s)(?:اي ام دي بي|imdb)(?:\s|$)/i, url: 'https://www.imdb.com/' },
];

const BARE_SITE_STOP_WORDS = new Set([
  'المتصفح', 'متصفح', 'خارجي', 'موقع', 'الموقع', 'صفحة', 'الصفحة', 'منصة', 'المنصة',
  'تطبيق', 'التطبيق', 'برنامج', 'البرنامج', 'كاميرا', 'الكاميرا', 'شاشة', 'الشاشة',
  'محرر', 'الفيديو', 'فيديو', 'ملف', 'الملف', 'حساب', 'رسالة', 'موضوع', 'الباب',
  'نقاش', 'النقاش', 'نافذة', 'تبويب', 'رابط', 'الرابط', 'الان', 'الآن', 'هذا', 'هذه',
  'لي', 'لنا', 'لك', 'علي', 'على', 'في', 'من', 'عن', 'مع', 'هنا', 'هناك', 'الويب',
  'انترنت', 'الانترنت', 'نت', 'النت', 'القديم', 'الجديد', 'السابق', 'التالي',
  'browser', 'tab', 'page', 'site', 'website', 'app', 'camera', 'screen', 'video',
  'editor', 'file', 'link', 'url', 'this', 'that', 'the', 'a', 'an', 'me', 'my',
  'settings', 'menu', 'modal', 'chat', 'new', 'window', 'home', 'back', 'forward',
]);

export function normalizeArabicIntentText(text: string): string {
  if (typeof text !== 'string') return '';
  return text
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim();
}

export function resolveKnownSiteAliasUrl(text: string): string | null {
  if (typeof text !== 'string' || !text.trim()) return null;
  const normalized = normalizeArabicIntentText(text);
  for (const entry of KNOWN_SITE_ALIASES) {
    if (entry.pattern.test(text) || entry.pattern.test(normalized)) {
      return entry.url;
    }
  }
  return null;
}

/**
 * Extracts a bare website name (without .com) when the user explicitly commands
 * opening a site, e.g. "افتحي موقع spotify", "افتحي موقع الجزيرة", "افتحي airbnb", "open vercel".
 * Returns null for ordinary conversation, browser-only commands, and already-URL prompts.
 */
export function extractBareSiteNameCandidate(promptText: string): string | null {
  if (typeof promptText !== 'string' || !promptText.trim()) return null;
  if (extractSafeExternalUrls(promptText).length > 0) return null;

  const normalized = normalizeArabicIntentText(promptText);
  if (!normalized) return null;

  // Reject questions and conversational starts
  if (/^(?:كيف|لماذا|ليش|وش|ايش|ما\s+هو|ما\s+هي|هل|متى|اين|وين|كم|اشرح|احكي|اكتب)\s/i.test(normalized)) {
    return null;
  }

  // Case 1: Explicit keyword "موقع/منصة/صفحة/site/website" after an open verb
  const explicitKeywordMatch = normalized.match(
    /(?:^|\s)(?:افتح|افتحي|افتحه|ادخل|ادخلي|زور|زوري|تصفح|تصفحي|اذهب|اذهبي|انتقل|انتقلي|اعرض|اعرضي|ابغى\s+افتح|ابغا\s+افتح|اريد\s+فتح|ممكن\s+تفتح|ممكن\s+تفتحي|تقدر\s+تفتح|تقدري\s+تفتحي|open|visit|browse|go\s+to)\s+(?:لي\s+)?(?:موقع|منص[ةه]|صفح[ةه]|site|website)\s+([^\n.!؟?،,:؛]+?)(?=\s+(?:و(?:ابحث|ابحثي|شغل|شغلي|اضغط|اضغطي|ادخل|ادخلي|اكتب|اكتبي|سوي|اعمل|اعملي|عدل|عدلي|غير|غيري|ترجم|لخص)|في\s+المتصفح|بالمتصفح|على\s+المتصفح|خارجي|خارجيا|الان|الآن|من\s+فضلك|لو\s+سمحت|please|and\s+)|[.!؟?،,:؛]|$)/i
  );

  if (explicitKeywordMatch?.[1]) {
    const rawName = explicitKeywordMatch[1]
      .replace(/^(?:اسم|اسمه|الاسم|الي|اللي|هو|اسمو)\s+/i, '')
      .replace(/\s+(?:بدون|بلا)\s*(?:دوت\s*)?(?:كوم|com).*$/i, '')
      .trim();
    const tokens = rawName.split(/\s+/).filter(Boolean);
    if (
      tokens.length >= 1 &&
      tokens.length <= 3 &&
      rawName.length >= 2 &&
      rawName.length <= 40 &&
      !BARE_SITE_STOP_WORDS.has(rawName.toLowerCase()) &&
      !BARE_SITE_STOP_WORDS.has(tokens[0].toLowerCase())
    ) {
      return rawName;
    }
  }

  // Case 2: Direct ASCII brand slug right after an open verb (no .com needed), e.g. "افتحي airbnb", "open vercel"
  const directAsciiMatch = normalized.match(
    /(?:^|\s)(?:افتح|افتحي|ادخل|ادخلي|زور|زوري|تصفح|تصفحي|open|visit|browse|go\s+to)\s+(?:لي\s+)?([a-z][a-z0-9-]{1,30})(?=\s|$|[.!؟?،,:؛])/i
  );
  if (directAsciiMatch?.[1]) {
    const slug = directAsciiMatch[1].toLowerCase();
    if (!BARE_SITE_STOP_WORDS.has(slug) && !/^(?:the|my|this|that|new|url|web|it)$/.test(slug)) {
      return slug;
    }
  }

  return null;
}

/**
 * Validates that a URL uses http: or https: and is free from XSS/script/data schemes.
 */
export function sanitizeExternalUrl(rawUrl: string): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl
    .replace(/[\u200e\u200f\u202a-\u202e\ufeff]/g, '')
    .trim()
    .replace(/[.,،؛:!?؟]+$/, '');
  if (!trimmed || trimmed.length > 2048) return null;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    if (!parsed.hostname || parsed.hostname.length > 253) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Unwraps Google interstitial CAPTCHA redirect URLs (/sorry/index?continue=...) back
 * to the validated direct destination URL so the user's phone browser opens the real page.
 */
export function unwrapSearchInterstitialUrl(rawUrl: string): string | null {
  const safe = sanitizeExternalUrl(rawUrl);
  if (!safe) return null;
  try {
    const parsed = new URL(safe);
    if (
      /(?:^|\.)google\./i.test(parsed.hostname) &&
      parsed.pathname === '/sorry/index'
    ) {
      const target = parsed.searchParams.get('continue');
      if (target) {
        const unwrapped = sanitizeExternalUrl(target);
        if (unwrapped) return unwrapped;
      }
    }
    return safe;
  } catch {
    return safe;
  }
}

/**
 * Builds an Android VIEW intent URI so mobile PWA/WebView users can open a URL
 * in any installed external browser (Browser, Chrome, Samsung Internet, etc.)
 * with an automatic HTTPS fallback.
 */
export function buildAndroidBrowserIntentUrl(rawUrl: string): string | null {
  const safe = sanitizeExternalUrl(rawUrl);
  if (!safe) return null;
  try {
    const parsed = new URL(safe);
    const scheme = parsed.protocol.replace(/:$/, '');
    const hostAndPath = `${parsed.host}${parsed.pathname}${parsed.search}${parsed.hash}`;
    return `intent://${hostAndPath}#Intent;scheme=${scheme};action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;S.browser_fallback_url=${encodeURIComponent(safe)};end`;
  } catch {
    return null;
  }
}

/**
 * Normalizes user-entered URLs (e.g. prepending https:// for bare domains) before validation.
 */
export function normalizeWebUrlInput(rawUrl: string): string | null {
  if (typeof rawUrl !== 'string') return null;
  const cleaned = rawUrl
    .replace(/[\u200e\u200f\u202a-\u202e\ufeff]/g, '')
    .trim()
    .replace(/[.,،؛:!?؟]+$/, '');
  if (!cleaned) return null;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(cleaned)) {
    return sanitizeExternalUrl(cleaned);
  }
  if (/^[^\s/]+\.[^\s]{2,}/.test(cleaned)) {
    return sanitizeExternalUrl(`https://${cleaned}`);
  }
  return null;
}

/**
 * Extracts all validated http/https URLs (including bare domains like google.com or example.org/path) from a text message.
 */
export function extractSafeExternalUrls(text: string): string[] {
  if (typeof text !== 'string' || !text.trim()) return [];
  const seen = new Set<string>();
  const out: string[] = [];

  const fullMatches = text.match(URL_EXTRACT_REGEX) ?? [];
  for (const raw of fullMatches) {
    const safe = sanitizeExternalUrl(raw);
    if (safe && !seen.has(safe)) {
      seen.add(safe);
      out.push(safe);
    }
  }

  let m: RegExpExecArray | null;
  BARE_DOMAIN_EXTRACT_REGEX.lastIndex = 0;
  while ((m = BARE_DOMAIN_EXTRACT_REGEX.exec(text)) !== null) {
    const rawCandidate = (m[1] || '').trim().replace(/[.,،؛:!?؟)'"»]+$/, '');
    if (!rawCandidate) continue;
    const startIdx = m.index + (m[0].length - m[1].length);
    const charBefore = startIdx > 0 ? text[startIdx - 1] : '';
    if (charBefore === '@' || charBefore === '/' || charBefore === ':') {
      continue;
    }
    const hostOnly = rawCandidate.split('/')[0].split(':')[0].toLowerCase();
    if (DISALLOWED_FILE_SUFFIX_REGEX.test(hostOnly)) {
      continue;
    }
    if (DISALLOWED_FILE_SUFFIX_REGEX.test(rawCandidate) && !rawCandidate.includes('/')) {
      continue;
    }
    const safe = normalizeWebUrlInput(rawCandidate);
    if (safe && !seen.has(safe)) {
      seen.add(safe);
      out.push(safe);
    }
  }

  return out;
}

/**
 * Checks whether an IPv4/IPv6 hostname points to loopback, link-local, metadata, or private ranges (SSRF guard).
 */
export function isRestrictedNetworkHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;

  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '::' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }

  // Block IPv6 ULA / link-local / mapped IPv4
  if (host.includes(':')) {
    const normalized = host.split('%')[0];
    if (
      normalized === '::1' ||
      normalized === '::' ||
      normalized.startsWith('fe80:') ||
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') ||
      normalized.startsWith('::ffff:')
    ) {
      return true;
    }
    return false;
  }

  // Block integer/hex IPv4 obfuscation (e.g. 2130706433 or 0x7f000001)
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) {
    return true;
  }

  // Strict IPv4 check
  const ipv4Parts = host.split('.');
  if (ipv4Parts.length === 4 && ipv4Parts.every((p) => /^\d+$/.test(p))) {
    const octets = ipv4Parts.map((p) => Number(p));
    if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = octets;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }

  return false;
}

export function isAndroidStandaloneOrWebView(
  userAgent?: string,
  displayModeStandalone?: boolean,
  referrer?: string,
  isEmbeddedFrame?: boolean
): boolean {
  const ua =
    userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  if (!/Android/i.test(ua)) return false;

  const isStandalone =
    displayModeStandalone ??
    (typeof window !== 'undefined' &&
      (Boolean((navigator as { standalone?: boolean }).standalone) ||
        (typeof window.matchMedia === 'function' &&
          (window.matchMedia('(display-mode: standalone)').matches ||
            window.matchMedia('(display-mode: minimal-ui)').matches ||
            window.matchMedia('(display-mode: fullscreen)').matches ||
            window.matchMedia('(display-mode: window-controls-overlay)').matches))));

  const embedded =
    isEmbeddedFrame ??
    (typeof window !== 'undefined' &&
      (() => {
        try {
          return window.self !== window.top;
        } catch {
          return true;
        }
      })());

  const ref =
    referrer ?? (typeof document !== 'undefined' ? document.referrer : '');
  const isAndroidReferrer = /^android-app:\/\//i.test(ref);
  const isWebViewUa = /;\s*wv\)/i.test(ua);

  return Boolean(isStandalone || embedded || isAndroidReferrer || isWebViewUa);
}

/**
 * Synchronously resolves an external URL when the user gives a direct "open browser"
 * or "open <site/url>" command with no intermediate search/click/play/fill steps needed.
 */
export function resolveImmediateExternalLaunchUrl(
  promptText: string,
  activeExternalUrl?: string
): string | null {
  if (typeof promptText !== 'string' || !promptText.trim()) return null;
  const normalized = normalizeArabicIntentText(promptText);
  if (!normalized) return null;

  const hasWebActionOrQuery =
    /(?:فعل|فعلي|عطل|عطلي|الغي|الغ|اكتب|اكتبي|املا|عبي|خان[ةه]|حقل|خيار|مربع|زر|اضغط|اضغطي|انقر|انقري|اختر|اختاري|سجل|ابحث|ابحثي|دور|شغل|شغلي|فيديو|مقطع|صوت|عدل|عدلي|غير|غيري|حول|ترجم|احذف|اضف|لخص|اشرح|اقرا|معلومات|ما هو|لماذا|كيف|هل|؟|\?|ارجع|ارجعي|رجع|رجعي|رجوع|عودي|خلف|تقدم|تقدمي|امام|حدث|حدثي|reload|refresh|back|forward|click|type|fill|toggle|check|uncheck|select|submit|press|play|video|watch|search|find|edit|translate)/i.test(
      normalized
    );
  if (hasWebActionOrQuery) return null;

  const urls = extractSafeExternalUrls(promptText);
  const wantsOpen =
    /(?:^|\s)(?:افتح|افتحي|ادخل|ادخلي|اعرض|اعرضي|زور|تصفح|تصفحي|المتصفح|متصفح|خارجي|open|browse|visit)(?:\s|$)/i.test(
      normalized
    );

  if (urls.length > 0 && (wantsOpen || normalized === normalizeArabicIntentText(urls[0]))) {
    return unwrapSearchInterstitialUrl(urls[0]) || urls[0];
  }

  if (urls.length === 0 && wantsOpen) {
    const aliasUrl = resolveKnownSiteAliasUrl(promptText);
    if (aliasUrl) {
      return aliasUrl;
    }
    if (/(?:المتصفح|متصفح)/i.test(normalized)) {
      const safeActive = activeExternalUrl
        ? unwrapSearchInterstitialUrl(activeExternalUrl) || sanitizeExternalUrl(activeExternalUrl)
        : null;
      return safeActive || 'https://www.google.com/';
    }
  }

  return null;
}

/**
 * Launches a validated external http/https URL in the user's real external browser
 * using a standard anchor click (or Android VIEW intent in standalone PWA/WebView).
 */
export function launchExternalBrowserUrl(rawUrl: string): boolean {
  if (typeof document === 'undefined' || !document.body) return false;
  const safe = unwrapSearchInterstitialUrl(rawUrl) || sanitizeExternalUrl(rawUrl);
  if (!safe) return false;

  const useAndroidIntent = isAndroidStandaloneOrWebView();
  const intentUrl = useAndroidIntent ? buildAndroidBrowserIntentUrl(safe) : null;

  if (useAndroidIntent && intentUrl && typeof window !== 'undefined') {
    try {
      window.location.assign(intentUrl);
      return true;
    } catch {
      // Fall through to anchor launch
    }
  }

  const anchor = document.createElement('a');
  anchor.href = safe;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  try {
    anchor.click();
    return true;
  } catch {
    return false;
  } finally {
    anchor.remove();
  }
}

