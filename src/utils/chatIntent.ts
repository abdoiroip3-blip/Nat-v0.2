import {
  extractBareSiteNameCandidate,
  extractSafeExternalUrls,
  normalizeArabicIntentText,
  resolveKnownSiteAliasUrl,
} from './urlSafety.ts';

export interface ChatWebIntentInput {
  prompt: string;
  activeSessionUrl?: string | null;
  fallbackActiveUrl?: string | null;
  seedHistoryLength?: number;
}

export interface ChatWebIntentResult {
  normalizedPrompt: string;
  extractedPromptUrls: string[];
  aliasFallbackUrl: string | null;
  bareSiteNameCandidate: string | null;
  promptUrls: string[];
  wantsOpenOrExternal: boolean;
  wantsOpenUrl: boolean;
  wantsOpenBrowserOnly: boolean;
  wantsGoBackInPrompt: boolean;
  wantsGoForwardInPrompt: boolean;
  wantsReloadInPrompt: boolean;
  wantsPlayVideoInPrompt: boolean;
  hasWebActionIntent: boolean;
  hasWebEditIntent: boolean;
  isWebsiteInteractionTurn: boolean;
}

const EXPLICIT_PAGE_ANCHOR_REGEX =
  /(?:في\s+(?:ال)?(?:موقع|صفح[ةه]|متصفح|تبويب|نافذ[ةه]|ويب)|داخل\s+(?:ال)?(?:موقع|صفح[ةه]|متصفح)|على\s+(?:ال)?(?:موقع|صفح[ةه]|رابط)|(?:ب|ل)(?:ال)?(?:موقع|صفح[ةه]|متصفح)|(?:هذا|هذه)\s+(?:ال)?(?:موقع|صفح[ةه]|رابط)|(?:ال)?(?:موقع|صفح[ةه]|رابط)\s+(?:ال)?(?:حالي[ةه]?|مفتوح[ةه]?|سابق[ةه]?)|(?:لون|خلفي[ةه]|عنوان|شكل|تصميم|نص|روابط|رابط)\s+(?:ال)?(?:موقع|صفح[ةه]))/i;

const EXPLICIT_CONTROL_NOUN_REGEX =
  /(?:ال)?(?:خان[ةه]|حقل|مربع|زر|قائم[ةه]|خيار|مفتاح|تبويب|نموذج|checkbox|toggle|switch|input|button|select)/i;

const EXPLICIT_OPEN_SITE_COMMAND_REGEX =
  /(?:^|\s)(?:افتح|افتحي|افتحه|افتحها|ادخل|ادخلي|ادخله|زور|زوري|تصفح|تصفحي|شغل|شغلي|انتقل|انتقلي|اذهب|اذهبي|عاين|عايني|اعرض|اعرضي|هات\s+رابط|اعطني\s+رابط|ابغى\s+رابط|ابغا\s+رابط|اريد\s+فتح|ابغى\s+افتح|ابغا\s+افتح|تقدر\s+تفتح|تقدري\s+تفتحي|تقدرين\s+تفتحين|ممكن\s+تفتح|ممكن\s+تفتحي|open|browse|visit|go\s+to)(?:\s|$)/i;

const WB = '(?:\\s|$|[.!؟?،,:؛])';

const NON_OPEN_CONVERSATIONAL_SITE_MENTION_REGEX = new RegExp(
  `^(?:كيف|لماذا|ليش|وش|ايش|ما\\s+هو|ما\\s+هي|ما\\s+معنى|ما\\s+فائدة|ما\\s+رايك|هل\\s+(?!يمكن|تقدر|تقدري|تقدرين|تستطيع|تستطيعين)|متى|اين|وين|كم|احكي|حدثني|اشرح|اشرحي|وضح|وضحي|لخص|لخصي|اكتب|اكتبي|سوي|اعملي|اعمل|صمم|صممي|اعرض\\s+لي|اعرضي\\s+لي)${WB}`,
  'i'
);

const NON_WEBSITE_ALIAS_CONTEXT_REGEX =
  /(?:قناة\s+يوتيوب|حساب\s+(?:يوتيوب|جوجل|فيسبوك|انستغرام|انستقرام|تيك\s*توك|تويتر|ريديت|امازون)|طريق[ةه]\s+(?:فتح|عمل|انشاء)|(?:طرق|تعلم|اسباب|فوائد|مميزات|عيوب|موضوع|معلومات|قص[ةه]|حديث|كلام)\s+(?:عن|حول|استخدام|تعلم)?|تاريخ\s+(?:يوتيوب|جوجل|فيسبوك|ويكيبيديا|اما?زون))/i;

const CONVERSATIONAL_CREATIVE_OR_CHAT_REGEX =
  /^(?:اكتب|اكتبي|الف|الفي|صمم|صممي|اصنع|اصنعي|انشئ|انشئي|برمج|برمجي|اعمل|اعملي|سوي|جهز|جهزي|رتب|رتبي|اقترح|اقترحي|لخص|لخصي|ترجم|ترجمي|حلل|حللي|احسب|احسبي|فسر|فسري)\s+(?:لي\s+)?(?:قصة|قصيدة|شعر|مقال|مقالة|رسالة|بريد|كود|برنامج|سكربت|تطبيق|لعبة|جدول|خطة|ملخص|ترجمة|تقرير|ملف|موضوع|فكرة|نص|حوار|سيناريو|نكتة|معادلة|درس|كلمات)/i;

const PURE_QUESTION_OR_CHAT_START_REGEX = new RegExp(
  `^(?:كيف|لماذا|ليش|ما\\s+هو|ما\\s+هي|ما\\s+معنى|ما\\s+الفرق|ما\\s+رايك|وش|ايش|متى|اين|وين|هل|من\\s+هو|من\\s+هي|كم|اشرح|اشرحي|وضح|وضحي|اخبرني|اخبريني|احكي|احكيلي|حدثني|حدثيني|قارن|قارني|عطني|اعطني|فعلا|شكرا|مرحبا|اهلا|السلام\\s+عليكم|صباح\\s+الخير|مساء\\s+الخير|كيف\\s+حالك)${WB}`,
  'i'
);

export function analyzeChatWebIntent(input: ChatWebIntentInput): ChatWebIntentResult {
  const effectivePrompt = typeof input.prompt === 'string' ? input.prompt.trim() : '';
  const normalizedPrompt = normalizeArabicIntentText(effectivePrompt);
  const extractedPromptUrls = extractSafeExternalUrls(effectivePrompt);

  const hasExplicitPageAnchor = EXPLICIT_PAGE_ANCHOR_REGEX.test(normalizedPrompt);
  const hasExplicitControlNoun = EXPLICIT_CONTROL_NOUN_REGEX.test(normalizedPrompt);

  const wantsGoBackInPrompt =
    /(?:^|\s)و?(?:ارجع|ارجعي|رجع|رجعي|عود|عودي|تراجع|تراجعي|الرجوع)\s*(?:خطو[ةهو]?\s*(?:ل|لي|إلى|الى)?\s*)?(?:ل?لخلف|لورا|لوراء|للصفح[ةه]\s*السابق[ةه])(?:\s|$|[.!؟?])|(?:^|\s)و?(?:ارجع|ارجعي|تراجع|تراجعي)(?:\s+في\s+(?:ال)?(?:متصفح|موقع|صفح[ةه]))(?:\s|$|[.!؟?])|(?:^|\s)(?:خطو[ةهو]?\s*(?:ل|لي|إلى|الى)?\s*(?:ال)?خلف|الصفح[ةه]\s*السابق[ةه]|go\s*back|previous\s*page)(?:\s|$|[.!؟?])|^(?:ارجع|ارجعي|تراجع|تراجعي|رجوع|للخلف|لورا|لوراء)$/i.test(
      normalizedPrompt
    );

  const wantsGoForwardInPrompt =
    /(?:^|\s)و?(?:تقدم|تقدمي)\s*(?:خطو[ةهو]?\s*(?:ل|لي|إلى|الى)?\s*)?(?:ل?لامام|للصفح[ةه]\s*التالي[ةه])(?:\s|$|[.!؟?])|(?:^|\s)(?:خطو[ةهو]?\s*(?:ل|لي|إلى|الى)?\s*(?:ال)?امام|الصفح[ةه]\s*التالي[ةه]|go\s*forward|next\s*page)(?:\s|$|[.!؟?])|^(?:تقدم|تقدمي|للامام|forward)$/i.test(
      normalizedPrompt
    );

  const wantsReloadInPrompt =
    /(?:^|\s)و?(?:اعيدي?\s*تحميل|اعيد\s*تحميل|اعد\s*تحميل|اعادة\s*تحميل|ريفرش|reload|refresh)(?:\s|$|[.!؟?])|(?:^|\s)و?(?:حدث|حدثي)\s+(?:ال)?(?:صفح[ةه]|موقع|متصفح)(?:\s|$|[.!؟?])/i.test(
      normalizedPrompt
    );

  const wantsOpenOrExternal = EXPLICIT_OPEN_SITE_COMMAND_REGEX.test(normalizedPrompt);

  const isBlockedAliasQuestion =
    extractedPromptUrls.length === 0 &&
    !hasExplicitPageAnchor &&
    (NON_OPEN_CONVERSATIONAL_SITE_MENTION_REGEX.test(normalizedPrompt) ||
      NON_WEBSITE_ALIAS_CONTEXT_REGEX.test(normalizedPrompt));

  const rawAliasFallbackUrl =
    extractedPromptUrls.length === 0 && wantsOpenOrExternal && !isBlockedAliasQuestion
      ? resolveKnownSiteAliasUrl(effectivePrompt)
      : null;

  const bareSiteNameCandidate =
    extractedPromptUrls.length === 0 &&
    !rawAliasFallbackUrl &&
    wantsOpenOrExternal &&
    !isBlockedAliasQuestion
      ? extractBareSiteNameCandidate(effectivePrompt)
      : null;

  let aliasFallbackUrl = rawAliasFallbackUrl;
  if (rawAliasFallbackUrl && input.activeSessionUrl) {
    try {
      const activeHost = new URL(input.activeSessionUrl)
        .hostname.replace(/^www\./i, '')
        .toLowerCase();
      const aliasHost = new URL(rawAliasFallbackUrl)
        .hostname.replace(/^www\./i, '')
        .toLowerCase();
      if (activeHost === aliasHost) {
        aliasFallbackUrl = null;
      }
    } catch {
      // Keep aliasFallbackUrl
    }
  }

  const promptUrls =
    extractedPromptUrls.length > 0
      ? extractedPromptUrls
      : aliasFallbackUrl
      ? [aliasFallbackUrl]
      : [];

  const wantsOpenUrl =
    (promptUrls.length > 0 &&
      (wantsOpenOrExternal ||
        normalizedPrompt === normalizeArabicIntentText(promptUrls[0]))) ||
    Boolean(bareSiteNameCandidate && wantsOpenOrExternal);

  const wantsOpenBrowserOnly =
    promptUrls.length === 0 &&
    !bareSiteNameCandidate &&
    /(?:افتح|افتحي|شغل|شغلي|اعرض|اعرضي|ادخل|ادخلي|تصفح|تصفحي|اربط|اربطي|جهز|جهزي|عاين|عايني|معاين[ةه]).*(?:المتصفح|متصفح)|^(?:المتصفح|متصفح|متصفح خارجي)$/i.test(
      normalizedPrompt
    ) &&
    !NON_OPEN_CONVERSATIONAL_SITE_MENTION_REGEX.test(normalizedPrompt);

  const hasTargetContext = Boolean(
    input.activeSessionUrl ||
      input.fallbackActiveUrl ||
      (input.seedHistoryLength ?? 0) > 0 ||
      promptUrls.length > 0 ||
      bareSiteNameCandidate
  );

  // Prevent creative prompts ("اكتب لي قصة", "سوي لي لعبة", "ابحث لي عن الطقس") or questions ("كيف...", "فعلاً...")
  // from hijacking an older opened website in the conversation unless they explicitly reference the page/URL/control.
  const isClearlyNormalConversation =
    extractedPromptUrls.length === 0 &&
    !aliasFallbackUrl &&
    !bareSiteNameCandidate &&
    !wantsOpenBrowserOnly &&
    !wantsGoBackInPrompt &&
    !wantsGoForwardInPrompt &&
    !wantsReloadInPrompt &&
    !hasExplicitPageAnchor &&
    !hasExplicitControlNoun &&
    (CONVERSATIONAL_CREATIVE_OR_CHAT_REGEX.test(normalizedPrompt) ||
      (PURE_QUESTION_OR_CHAT_START_REGEX.test(normalizedPrompt) &&
        !/(?:^|\s)و?(?:اضغط|اضغطي|انقر|انقري|دوس|دوسي|مرر|مرري|اسحب|اسحبي|شغل|شغلي\s+(?:ال)?(?:فيديو|مقطع))(?:\s|$|[.!؟?])/i.test(
          normalizedPrompt
        )));

  const hasSpecificDomActionVerb =
    /(?:^|\s)و?(?:اضغط|اضغطي|انقر|انقري|دوس|دوسي|click|tap|press)(?:\s|$|[.!؟?])/i.test(
      normalizedPrompt
    ) ||
    /(?:^|\s)و?(?:مرر|مرري|اسحب|اسحبي|انزل|انزلي|اصعد|اصعدي|scroll)(?:\s+(?:للاسفل|للاعلى|لتحت|لفوق|اسفل|اعلى|تحت|فوق|down|up|top|bottom))?(?:\s|$|[.!؟?])/i.test(
      normalizedPrompt
    ) ||
    /(?:^|\s)و?(?:شغل|شغلي|play)\s+(?:ال)?(?:فيديو|مقطع|صوت|مشغل|اول|ثاني|ثالث|هذا|هذه)(?:\s|$|[.!؟?])/i.test(
      normalizedPrompt
    ) ||
    /(?:^|\s)(?:check|uncheck|toggle|submit)(?:\s|$|[.!؟?])/i.test(normalizedPrompt) ||
    (/(?:^|\s)و?(?:فعل|فعلي|عطل|عطلي|الغي|اختر|اختاري|حدد|حددي|املأ|املا|عبي|اكتب|اكتبي|سجل|سجلي)(?:\s|$|[.!؟?])/i.test(
      normalizedPrompt
    ) &&
      (hasExplicitControlNoun || hasExplicitPageAnchor || promptUrls.length > 0)) ||
    (/(?:^|\s)و?(?:ابحث|ابحثي|دور|دوري|search|find)(?:\s|$|[.!؟?])/i.test(normalizedPrompt) &&
      (hasExplicitPageAnchor || promptUrls.length > 0)) ||
    (hasExplicitPageAnchor &&
      /(?:^|\s)و?(?:اعمل|اعملي|سوي|نفذ|نفذي|انتقل|انتقلي|اذهب|اذهبي|احفظ|تخطي|موافق|قبول|رفض|ادخل|ادخلي)(?:\s|$|[.!؟?])/i.test(
        normalizedPrompt
      ));

  const hasWebActionIntent =
    hasTargetContext &&
    !isClearlyNormalConversation &&
    (wantsGoBackInPrompt ||
      wantsGoForwardInPrompt ||
      wantsReloadInPrompt ||
      hasSpecificDomActionVerb);

  const hasWebEditIntent =
    !hasWebActionIntent &&
    !isClearlyNormalConversation &&
    Boolean(input.activeSessionUrl || input.fallbackActiveUrl || promptUrls.length > 0) &&
    (hasExplicitPageAnchor || promptUrls.length > 0) &&
    /(?:^|\s)و?(?:عدل|عدلي|غير|غيري|اضف|احذف|ازل|لون|خلفي[ةه]|خط|ترجم|ترجمي|حجم|صمم|صممي|حسن|حسني|روابط|الروابط|style|color|css|translate|design)(?:\s|$|[.!؟?])/i.test(
      normalizedPrompt
    );

  const referencesActiveBrowserSession =
    Boolean(input.activeSessionUrl || input.fallbackActiveUrl) &&
    !isClearlyNormalConversation &&
    (hasExplicitPageAnchor ||
      /(?:^|\s)و?(?:اضغط|اضغطي|انقر|انقري|ارجع|ارجعي|تقدم|تقدمي|شغل|شغلي)(?:\s|$|[.!؟?]).*(?:رابط|فيديو|مقطع|صفح[ةه]|موقع|متصفح|زر|خلف|امام)/i.test(
        normalizedPrompt
      ));

  const isWebsiteInteractionTurn = Boolean(
    promptUrls.length > 0 ||
      bareSiteNameCandidate ||
      hasWebActionIntent ||
      hasWebEditIntent ||
      wantsOpenUrl ||
      wantsOpenBrowserOnly ||
      referencesActiveBrowserSession
  );

  const wantsPlayVideoInPrompt =
    isWebsiteInteractionTurn &&
    /(?:^|\s)و?(?:شغل|شغلي|فيديو|مقطع|play|watch)(?:\s|$|[.!؟?])/i.test(normalizedPrompt) &&
    !/(?:^|\s)(?:لعبة|تطبيق|كود|برنامج|قصة)(?:\s|$|[.!؟?])/i.test(normalizedPrompt);

  return {
    normalizedPrompt,
    extractedPromptUrls,
    aliasFallbackUrl,
    bareSiteNameCandidate,
    promptUrls,
    wantsOpenOrExternal,
    wantsOpenUrl,
    wantsOpenBrowserOnly,
    wantsGoBackInPrompt,
    wantsGoForwardInPrompt,
    wantsReloadInPrompt,
    wantsPlayVideoInPrompt,
    hasWebActionIntent,
    hasWebEditIntent,
    isWebsiteInteractionTurn,
  };
}
