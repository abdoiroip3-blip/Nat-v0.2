import { analyzeChatWebIntent, type ChatWebIntentResult } from './chatIntent.ts';
import {
  EXTERNAL_APPS_CATALOG,
  type ExternalAppAction,
  type ExternalAppSession,
  type ExternalAppTarget,
} from './appLauncher.ts';
import { normalizeArabicIntentText } from './urlSafety.ts';

export type SmartIntentRoute =
  | 'switch_to_external_app'
  | 'continue_external_app'
  | 'switch_to_browser'
  | 'continue_browser'
  | 'video_studio'
  | 'termux_build'
  | 'ui_control'
  | 'delete_message'
  | 'chat';

export interface SmartIntentInput {
  prompt: string;
  activeBrowserUrl?: string | null;
  activeExternalApp?: ExternalAppSession | null;
  seedHistoryLength?: number;
}

export interface DetectedExternalAppIntent {
  appId: string;
  appLabel: string;
  action: ExternalAppAction;
  query?: string;
  target?: string;
  isGame: boolean;
  isPlayStoreSearch: boolean;
}

export interface SmartIntentDecision {
  route: SmartIntentRoute;
  webIntent: ChatWebIntentResult;
  shouldClearBrowserContext: boolean;
  shouldClearExternalAppContext: boolean;
  detectedExternalApp: DetectedExternalAppIntent | null;
  wantsPlayStoreSearch: boolean;
  wantsHideScriptsFromReply: boolean;
  userAskedForCode: boolean;
  reason: string;
}

const KNOWN_GAME_TARGETS: Array<{
  id: string;
  label: string;
  packageName: string;
  aliases: string[];
}> = [
  { id: 'pubg', label: 'PUBG Mobile', packageName: 'com.tencent.ig', aliases: ['pubg', 'ببجي', 'بابجي'] },
  { id: 'freefire', label: 'Free Fire', packageName: 'com.dts.freefireth', aliases: ['free fire', 'فري فاير', 'فريفاير'] },
  { id: 'roblox', label: 'Roblox', packageName: 'com.roblox.client', aliases: ['roblox', 'روبلوكس', 'روبلكس'] },
  { id: 'minecraft', label: 'Minecraft', packageName: 'com.mojang.minecraftpe', aliases: ['minecraft', 'ماين كرافت', 'ماينكرافت'] },
  { id: 'codm', label: 'Call of Duty Mobile', packageName: 'com.activision.callofduty.shooter', aliases: ['call of duty', 'كول اوف ديوتي', 'كود موبايل'] },
  { id: 'brawlstars', label: 'Brawl Stars', packageName: 'com.supercell.brawlstars', aliases: ['brawl stars', 'براول ستارز', 'براول'] },
  { id: 'clashroyale', label: 'Clash Royale', packageName: 'com.supercell.clashroyale', aliases: ['clash royale', 'كلاش رويال'] },
  { id: 'clashofclans', label: 'Clash of Clans', packageName: 'com.supercell.clashofclans', aliases: ['clash of clans', 'كلاش اوف كلانس'] },
  { id: 'genshin', label: 'Genshin Impact', packageName: 'com.miHoYo.GenshinImpact', aliases: ['genshin', 'قنشن', 'جنشن'] },
  { id: 'efootball', label: 'eFootball', packageName: 'jp.konami.pesam', aliases: ['efootball', 'بيس', 'اي فوتبول'] },
  { id: 'fifa', label: 'EA Sports FC Mobile', packageName: 'com.ea.gp.fifamobile', aliases: ['fifa', 'فيفا', 'fc mobile'] },
  { id: 'subwaysurfers', label: 'Subway Surfers', packageName: 'com.kiloo.subwaysurfers', aliases: ['subway', 'صب واي', 'ساب واي'] },
];

const OPEN_VERB_REGEX =
  /(?:^|\s)(?:افتح|افتحي|افتحه|افتحها|شغل|شغلي|ادخل|ادخلي|روح|روحي|انتقل|انتقلي|حمل|حملي|نزل|نزلي|ثبت|ثبتي|ابغى\s+افتح|ابغا\s+افتح|اريد\s+فتح|ممكن\s+تفتح|ممكن\s+تفتحي|تقدر\s+تفتح|تقدري\s+تفتحي|open|launch|install|download|play)(?:\s|$)/i;

const EXPLICIT_APP_OR_GAME_NOUN_REGEX =
  /(?:^|\s)(?:تطبيق|برنامج|ابلكيشن|لعبه|لعبة|اللعبه|اللعبة|التطبيق|البرنامج|app|game)(?:\s|$)/i;

const EXPLICIT_BROWSER_SWITCH_REGEX =
  /(?:^|\s)(?:افتح|افتحي|شغل|شغلي|ادخل|ادخلي|ارجع|ارجعي|روح|روحي|اعرض|اعرضي|تصفح|تصفحي|حول|حولي|انتقل|انتقلي)\s+(?:ال|لي\s+|ل\s+|الى\s+|على\s+)*(?:متصفح|كروم|ويب|موقع|صفح[ةه]|browser|chrome|website)(?:\s|$|[.!؟?،,])/i;

const PLAYSTORE_REGEX =
  /(?:بلاي\s*ستور|بلاي\s*سطور|بلايستور|بلايسطور|جوجل\s*بلاي|قوقل\s*بلاي|متجر\s*(?:بلاي|جوجل|قوقل|التطبيقات)|google\s*play|play\s*store|playstore)/i;

const INSTALL_OR_SEARCH_STORE_REGEX =
  /(?:حمل|حملي|نزل|نزلي|ثبت|ثبتي|حدث|حدثي|تحديث|تحميل|تنزيل|تثبيت|الغاء\s*تثبيت|الغاء\s*التثبيت|الغي\s*تثبيت|الغي\s*التثبيت|احذف\s*تطبيق|امسح\s*تطبيق|ابحث|ابحثي|دور|دوري|search|install|download|update|uninstall|remove\s+app)/i;

const USER_ASKED_FOR_CODE_REGEX =
  /(?:اعطني|اعطيني|اكتب|اكتبي|وريني|اريني|هات|اعرض|اعرضي|اشرح|اشرحي|انسخ|شاركن[ي]?)\s+(?:لي\s+)?(?:ال)?(?:كود|سكربت|سكريبت|برمج[ةه]|امر|اوامر|shell|bash|javascript|html|css|python|typescript|json|code|script)|(?:show\s+(?:me\s+)?(?:the\s+)?code|give\s+me\s+(?:the\s+)?script|write\s+(?:a\s+)?code|source\s+code)/i;

const DELETE_MESSAGE_REGEX =
  /(?:احذف|احذفي|امسح|امسحي|ازل|ازيلي|شيل|شيلي)\s+(?:(?:اخر|آخر|هذه|هذا|كل|جميع|تلك)\s+)?(?:ال)?(?:رساله|رسالة|رسالتي|رسالتك|المحادثه|المحادثة|الشات|الدردشه|الدردشة|الرسائل)/i;

const VIDEO_STUDIO_REGEX =
  /(?:حرر|حرري|حرريه|عدل|عدلي|عدليه|منتج|منتجي|منتجيه|قص|قصي|قصيه|اقطع|اقطعي|احذف\s+(?:ال)?(?:لحظه|لحظة|لحضه|لحضة|جزء|مقطع|ثانيه|ثانية)|خلي\s+(?:بس|فقط|ال)?(?:لحظه|لحظة|لحضه|لحضة|جزء|مقطع)|ادمج|ادمجي|ركب|ركبي|سرع|سرعي|بطئ|بطئي|رتب|رتبي|زبط|زبطي|ظبط|ظبطي|اضف\s+(?:موسيقى|صوت|نص|ترجمه|ترجمة|فلتر|انتقال)|محرر\s+(?:ال)?فيديو|مونتاج|capcut|كاب\s*كات|صدر|صدري)\s*(?:ال)?(?:فيديو|مقطع|كليب|تصميم)?/i;

const TERMUX_BUILD_REGEX =
  /(?:termux|تيرمكس|تيرموكس|ابن[ي]?|انشئ|انشئي|صمم|صممي|برمج|برمجي|اعمل|اعملي|سوي)\s+(?:لي\s+)?(?:موقع|تطبيق\s+ويب|لعبه|لعبة|صفحه\s+ويب|صفحة\s+ويب|لوحه\s+تحكم|متجر\s+الكتروني|مشروع\s+كامل|اداه\s+ويب|تطبيق\s+كامل)/i;

const UI_CONTROL_REGEX =
  /(?:غير|غيري|عدل|عدلي|حول|حولي|اخف|اخفي|اظهر|اظهري|ثبت|ثبتي|اصنع|اصنعي|اضف|اضيفي|ركب|ركبي|ازل|ازيلي|لون|لوني)\s+(?:ال)?(?:ثيم|خلفيه|خلفية|الوان|ألوان|لون|واجهة|واجهه|مظهر|شكل\s+الرسائل|فقاع|خط|زر|شريط|قائمة|اداة|أداة|ودجت|ويدجت|widget|dom|css|مؤقت|عداد)/i;

const CONTINUE_EXTERNAL_APP_REGEX =
  /(?:^|\s)(?:شغل|شغلي|ادخل|ادخلي|افتح|افتحي|ابحث|ابحثي|دور|دوري|فتش|فتشي|هات|هاتي|شاهد|شاهدي|تابع|تابعي|اعرض|اعرضي|ارسل|ارسلي|اكتب|اكتبي)\s+(?:(?:على|علي|عن|في|لي|ل|بـ?|على\s+هذا|على\s+هذه|عن\s+هذا|عن\s+هذه)\s+)?(?:(?:هذا|هذه|ال|ذاك|تلك)\s+)?(?:فيديو|مقطع|قناه|قناة|حساب|بروفايل|ملف|رساله|رسالة|بوست|منشور|ريل|ريلز|شورت|اغنيه|أغنية|موسيقى|بودكاست|مكان|موقع|عنوان|محادثه|محادثة|جروب|قروب|مجموعه|مجموعة|playlist|channel|video|profile)/i;

const PURE_BROWSER_FOLLOWUP_REGEX =
  /(?:^|\s)(?:اضغط|اضغطي|انقر|انقري|دوس|دوسي|مرر|مرري|اسحب|اسحبي|انزل|انزلي|اصعد|اصعدي|املأ|املا|عبي|ارجع|ارجعي|تقدم|تقدمي|اعد\s+تحميل|ريفرش|reload|refresh|scroll|click)(?:\s|$|[.!؟?،,])/i;

function normalizeForMatch(raw: string): string {
  return normalizeArabicIntentText(raw)
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[\u064B-\u0652]/g, '')
    .trim();
}

export function didUserAskForCode(prompt: string): boolean {
  const norm = normalizeForMatch(prompt);
  if (!norm) return false;
  return USER_ASKED_FOR_CODE_REGEX.test(norm);
}

function findMentionedCatalogApp(normPrompt: string, excludeId?: string): ExternalAppTarget | null {
  // Prefer non-chrome apps first so "افتحي كروم" doesn't collide with others
  const ordered = [...EXTERNAL_APPS_CATALOG].sort((a, b) => {
    if (a.id === 'chrome') return 1;
    if (b.id === 'chrome') return -1;
    return 0;
  });

  let best: { app: ExternalAppTarget; len: number } | null = null;
  for (const app of ordered) {
    if (app.id === 'chrome') continue; // handled explicitly as browser switching
    if (excludeId && app.id === excludeId) continue;
    for (const alias of app.aliases) {
      const nAlias = normalizeForMatch(alias);
      if (nAlias.length < 2) continue;
      // Avoid matching single-letter 'x' inside unrelated words
      if (nAlias.length === 1) continue;
      const escaped = nAlias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(`(?:^|\\s|ال|ب|ل|و|ف)${escaped}(?:$|\\s|[.!؟?،,:؛])`, 'i');
      if (re.test(normPrompt)) {
        if (!best || nAlias.length > best.len) {
          best = { app, len: nAlias.length };
        }
      }
    }
  }
  return best?.app ?? null;
}

function findMentionedGame(normPrompt: string): (typeof KNOWN_GAME_TARGETS)[number] | null {
  for (const game of KNOWN_GAME_TARGETS) {
    for (const alias of game.aliases) {
      const nAlias = normalizeForMatch(alias);
      const escaped = nAlias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(`(?:^|\\s|ال|ب|ل|و|ف)${escaped}(?:$|\\s|[.!؟?،,:؛])`, 'i');
      if (re.test(normPrompt)) return game;
    }
  }
  return null;
}

function extractPlayStoreSearchQuery(rawPrompt: string): string {
  let cleaned = rawPrompt
    .replace(/[\u064B-\u0652]/g, '')
    .replace(/(?:افتح|افتحي|ادخل|ادخلي|روح|روحي|شغل|شغلي|حمل|حملي|نزل|نزلي|ثبت|ثبتي|حدث|حدثي|تحديث|الغاء|إلغاء|الغي|ألغي|التثبيت|تثبيت|اعملي|اعمل|سوي|ابحث|ابحثي|دور|دوري|في|على|داخل|من|عن|لي|متجر|بلاي\s*ستور|بلاي\s*سطور|بلايستور|بلايسطور|جوجل\s*بلاي|قوقل\s*بلاي|بلاي|سطور|ستور|المتجر|play\s*store|playstore|google\s*play|لتطبيق|للعبه|للعبة|تطبيق|برنامج|لعبه|لعبة|ثم|وبعدها|ابغا|ابغى|اريد)/gi, ' ')
    .replace(/(?:^|\s)و(?:\s|$)/g, ' ')
    .replace(/[؟?!.,،:؛]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length > 80) cleaned = cleaned.slice(0, 80).trim();
  return cleaned;
}

function extractUnknownAppNameAfterNoun(rawPrompt: string): string | null {
  const m = rawPrompt.match(
    /(?:افتح|افتحي|شغل|شغلي|حمل|حملي|نزل|نزلي|ثبت|ثبتي|open|launch|install)\s+(?:تطبيق|برنامج|لعبه|لعبة|اللعبه|اللعبة|التطبيق|app|game)\s+([a-zA-Z0-9\u0600-\u06FF._ -]{2,40})/i
  );
  if (!m?.[1]) return null;
  const candidate = m[1]
    .replace(/(?:في|من|على|بلاي\s*ستور|المتجر|لو\s*سمحت|من\s*فضلك|الان|الآن).*$/i, '')
    .trim();
  return candidate.length >= 2 ? candidate : null;
}

/**
 * Pure intent arbiter that prevents Browser <-> External App <-> Game <-> Chat hijacking.
 * Guarantees that switching explicitly clears the stale competing context.
 */
export function routeSmartIntent(input: SmartIntentInput): SmartIntentDecision {
  const rawPrompt = typeof input.prompt === 'string' ? input.prompt.trim() : '';
  const norm = normalizeForMatch(rawPrompt);
  const userAskedForCode = didUserAskForCode(rawPrompt);

  const webIntent = analyzeChatWebIntent({
    prompt: rawPrompt,
    activeSessionUrl: input.activeBrowserUrl || null,
    fallbackActiveUrl: input.activeBrowserUrl || null,
    seedHistoryLength: input.seedHistoryLength || 0,
  });

  const hasBrowser = Boolean(input.activeBrowserUrl);
  const hasExternalApp = Boolean(input.activeExternalApp);

  const baseDecision = (
    route: SmartIntentRoute,
    reason: string,
    extra?: Partial<SmartIntentDecision>
  ): SmartIntentDecision => ({
    route,
    webIntent,
    shouldClearBrowserContext: false,
    shouldClearExternalAppContext: false,
    detectedExternalApp: null,
    wantsPlayStoreSearch: false,
    wantsHideScriptsFromReply: !userAskedForCode,
    userAskedForCode,
    reason,
    ...extra,
  });

  if (!norm) {
    return baseDecision('chat', 'empty_prompt');
  }

  // 1. Explicit delete message/conversation command
  if (DELETE_MESSAGE_REGEX.test(norm) && !webIntent.extractedPromptUrls.length) {
    return baseDecision('delete_message', 'explicit_delete_request');
  }

  // 2. Explicit Play Store search / app install request
  const mentionsPlayStore = PLAYSTORE_REGEX.test(norm);
  const hasInstallVerb = /(?:^|\s)(?:حمل|حملي|نزل|نزلي|ثبت|ثبتي|حدث|حدثي|تحديث|الغاء\s*(?:ال)?تثبيت|الغي\s*(?:ال)?تثبيت|install|download|update|uninstall)(?:\s|$)/i.test(norm);
  if (mentionsPlayStore || (hasInstallVerb && (EXPLICIT_APP_OR_GAME_NOUN_REGEX.test(norm) || Boolean(findMentionedGame(norm)) || Boolean(findMentionedCatalogApp(norm))))) {
    const mentionedGame = findMentionedGame(norm);
    const mentionedApp = findMentionedCatalogApp(norm, 'playstore');
    const storeQuery =
      mentionedGame?.label ||
      (mentionedApp && mentionedApp.id !== 'playstore' ? mentionedApp.label : '') ||
      extractPlayStoreSearchQuery(rawPrompt);
    const wantsSearch = Boolean(storeQuery) && (INSTALL_OR_SEARCH_STORE_REGEX.test(norm) || storeQuery.length > 0);
    return baseDecision('switch_to_external_app', 'play_store_or_install', {
      shouldClearBrowserContext: hasBrowser,
      wantsPlayStoreSearch: wantsSearch,
      detectedExternalApp: {
        appId: 'playstore',
        appLabel: 'متجر جوجل',
        action: wantsSearch ? 'search' : 'open',
        query: storeQuery || undefined,
        target: mentionedGame?.packageName || (mentionedApp && mentionedApp.id !== 'playstore' ? mentionedApp.androidPackage : undefined),
        isGame: Boolean(mentionedGame),
        isPlayStoreSearch: wantsSearch,
      },
    });
  }

  // 3. Explicit external URL or explicit switch to browser/website
  const hasExplicitHttpUrl = webIntent.extractedPromptUrls.length > 0;
  const explicitlyWantsBrowser =
    EXPLICIT_BROWSER_SWITCH_REGEX.test(norm) ||
    webIntent.wantsOpenBrowserOnly ||
    (Boolean(webIntent.aliasFallbackUrl) && !findMentionedCatalogApp(norm)) ||
    (Boolean(webIntent.bareSiteNameCandidate) && !findMentionedGame(norm) && !findMentionedCatalogApp(norm) && !EXPLICIT_APP_OR_GAME_NOUN_REGEX.test(norm));

  const mentionedGame = findMentionedGame(norm);
  const mentionedApp = findMentionedCatalogApp(norm);
  const hasOpenVerb = OPEN_VERB_REGEX.test(norm);
  const hasAppOrGameNoun = EXPLICIT_APP_OR_GAME_NOUN_REGEX.test(norm);

  // If user pasted an explicit website URL (not just asking to open an app with a video link unless external app mentioned)
  const urlLooksLikeKnownSocialApp =
    hasExplicitHttpUrl &&
    /(?:youtube\.com|youtu\.be|tiktok\.com|instagram\.com|wa\.me|t\.me|play\.google\.com)/i.test(
      webIntent.extractedPromptUrls[0]
    );

  // Check if user wants a website specifically ("افتحي موقع ...", "افتحي المتصفح", "افتحي example.com")
  const explicitWebsiteWord = /(?:^|\s)(?:موقع|صفح[ةه]|متصفح|browser|website|chrome|كروم)(?:\s|$)/i.test(norm);

  if (
    (explicitWebsiteWord && (hasOpenVerb || hasExplicitHttpUrl || Boolean(webIntent.bareSiteNameCandidate) || Boolean(webIntent.aliasFallbackUrl))) ||
    (hasExplicitHttpUrl && !urlLooksLikeKnownSocialApp && !hasAppOrGameNoun) ||
    (webIntent.wantsOpenBrowserOnly && !mentionedGame && !mentionedApp)
  ) {
    return baseDecision('switch_to_browser', 'explicit_browser_or_website', {
      shouldClearExternalAppContext: hasExternalApp,
    });
  }

  // 4. Explicit switch to a Game or External App (MUST override stale browser context!)
  if (hasOpenVerb && (mentionedGame || (mentionedApp && !explicitWebsiteWord))) {
    const isSameAsActiveApp =
      hasExternalApp &&
      mentionedApp &&
      input.activeExternalApp?.appId === mentionedApp.id;
    const isChannelOrVideoFollowup = CONTINUE_EXTERNAL_APP_REGEX.test(norm);

    if (mentionedGame) {
      return baseDecision('switch_to_external_app', `open_game:${mentionedGame.id}`, {
        shouldClearBrowserContext: hasBrowser,
        detectedExternalApp: {
          appId: mentionedGame.id,
          appLabel: mentionedGame.label,
          action: 'open',
          target: mentionedGame.packageName,
          isGame: true,
          isPlayStoreSearch: false,
        },
      });
    }

    if (mentionedApp) {
      return baseDecision(
        isSameAsActiveApp && isChannelOrVideoFollowup ? 'continue_external_app' : 'switch_to_external_app',
        `open_app:${mentionedApp.id}`,
        {
          shouldClearBrowserContext: hasBrowser,
          detectedExternalApp: {
            appId: mentionedApp.id,
            appLabel: mentionedApp.label,
            action: isChannelOrVideoFollowup
              ? /(?:قناه|قناة|حساب|بروفايل|channel|profile)/i.test(norm)
                ? 'open_channel'
                : /(?:فيديو|مقطع|اغنيه|أغنية|video)/i.test(norm)
                ? 'play_video'
                : 'search'
              : 'open',
            isGame: false,
            isPlayStoreSearch: false,
          },
        }
      );
    }
  }

  // Unknown app/game named explicitly ("افتحي لعبة ...", "افتحي تطبيق ...")
  if (hasOpenVerb && hasAppOrGameNoun) {
    const unknownName = extractUnknownAppNameAfterNoun(rawPrompt);
    const isGame = /(?:لعبه|لعبة|اللعبه|اللعبة|game)/i.test(norm);
    return baseDecision('switch_to_external_app', 'open_named_app_or_game', {
      shouldClearBrowserContext: hasBrowser,
      wantsPlayStoreSearch: Boolean(unknownName),
      detectedExternalApp: {
        appId: 'custom_app',
        appLabel: unknownName || (isGame ? 'لعبة' : 'تطبيق خارجي'),
        action: 'search',
        query: unknownName || undefined,
        isGame,
        isPlayStoreSearch: Boolean(unknownName),
      },
    });
  }

  // 5. Explicit switch to a website alias or bare domain (e.g. "افتحي ويكيبيديا", "افتحي github.com")
  if (explicitlyWantsBrowser && !hasAppOrGameNoun) {
    return baseDecision('switch_to_browser', 'explicit_site_alias_or_domain', {
      shouldClearExternalAppContext: hasExternalApp,
    });
  }

  // 6. Video studio editing request
  if (VIDEO_STUDIO_REGEX.test(norm) && !hasExplicitHttpUrl && !/(?:فيديو\s+على\s+يوتيوب|مقطع\s+في\s+تيك\s*توك)/i.test(norm)) {
    // Exclude "شغلي فيديو" on YouTube
    if (!(hasExternalApp && /^(?:شغل|شغلي)\s/i.test(norm))) {
      return baseDecision('video_studio', 'video_edit_request');
    }
  }

  // 7. Full website/app/game build request -> Termux builder with live preview
  if (TERMUX_BUILD_REGEX.test(norm)) {
    return baseDecision('termux_build', 'termux_project_build');
  }

  // 8. Theme / DOM / Dynamic widget customization request
  if (UI_CONTROL_REGEX.test(norm)) {
    return baseDecision('ui_control', 'ui_dom_widget_control');
  }

  // 9. Follow-up inside currently active external app (e.g., "شغلي فيديو ...", "ادخلي قناة ...")
  if (hasExternalApp && (CONTINUE_EXTERNAL_APP_REGEX.test(norm) || (urlLooksLikeKnownSocialApp && hasExplicitHttpUrl))) {
    const isChannel = /(?:قناه|قناة|حساب|بروفايل|channel|profile)/i.test(norm);
    const isVideo = /(?:فيديو|مقطع|اغنيه|أغنية|video|watch)/i.test(norm);
    const isMsg = /(?:ارسل|ارسلي|اكتب|اكتبي)\s+(?:رساله|رسالة|واتس|ل)/i.test(norm);
    return baseDecision('continue_external_app', 'followup_external_app', {
      shouldClearBrowserContext: hasBrowser,
      detectedExternalApp: {
        appId: input.activeExternalApp!.appId,
        appLabel: input.activeExternalApp!.appLabel,
        action: isChannel ? 'open_channel' : isVideo ? 'play_video' : isMsg ? 'send_message' : 'search',
        isGame: false,
        isPlayStoreSearch: false,
      },
    });
  }

  // 10. Follow-up inside currently active browser session
  if (
    hasBrowser &&
    (webIntent.hasWebActionIntent || webIntent.hasWebEditIntent || PURE_BROWSER_FOLLOWUP_REGEX.test(norm)) &&
    !mentionedApp &&
    !mentionedGame
  ) {
    return baseDecision('continue_browser', 'followup_browser_action', {
      shouldClearExternalAppContext: false,
    });
  }

  // 11. Explicit link to known social app even without active session
  if (urlLooksLikeKnownSocialApp && hasExplicitHttpUrl) {
    return baseDecision('switch_to_external_app', 'known_social_url', {
      shouldClearBrowserContext: hasBrowser,
    });
  }

  return baseDecision('chat', 'normal_conversation');
}
