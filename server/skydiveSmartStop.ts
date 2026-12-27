/**
 * Pure smart-stopping and precision rules for Nawa Skydive & autonomous Android control.
 * Ensures Nawa executes the minimum exact steps required and stops immediately once
 * the user's goal succeeds — never wandering into extra actions or repeating taps.
 */

export interface AndroidAutoClickCall {
  id?: string;
  name?: string;
  args?: Record<string, unknown>;
}

export interface ExecutedAndroidAction {
  action: string;
  args: Record<string, unknown>;
  signature: string;
  ok: boolean;
  isMutating: boolean;
}

export type AutonomousStopReason =
  | 'continue'
  | 'max_rounds_reached'
  | 'duplicate_succeeded_action'
  | 'stuck_repeat_limit'
  | 'consecutive_failures'
  | 'single_shot_completed'
  | 'skydive_extra_navigation_blocked';

export interface AutonomousStopDecision {
  stop: boolean;
  reason: AutonomousStopReason;
}

const READ_ONLY_ACTIONS = new Set(['status', 'read_screen', 'screenshot', 'wait']);
const NAVIGATION_ACTIONS = new Set(['launch', 'open_url', 'uninstall', 'app_info']);

export function isMutatingAndroidAction(action: string): boolean {
  const normalized = (action || '').trim().toLowerCase();
  if (!normalized) return false;
  return !READ_ONLY_ACTIONS.has(normalized);
}

function roundCoord(value: unknown, bucket = 20): string {
  const num = Number(value);
  if (!Number.isFinite(num)) return '';
  return String(Math.round(num / bucket) * bucket);
}

function normToken(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .slice(0, 120);
}

export function buildAndroidActionSignature(args: Record<string, unknown> = {}): string {
  const action = normToken(args.action);
  if (!action) return 'unknown';

  const parts = [action];
  if (args.text !== undefined && String(args.text).trim() !== '') {
    parts.push(`t:${normToken(args.text)}`);
  }
  if (args.packageName !== undefined && String(args.packageName).trim() !== '') {
    parts.push(`p:${normToken(args.packageName)}`);
  }
  if (args.url !== undefined && String(args.url).trim() !== '') {
    parts.push(`u:${normToken(args.url)}`);
  }
  if (args.keyCode !== undefined && String(args.keyCode).trim() !== '') {
    parts.push(`k:${normToken(args.keyCode)}`);
  }
  if (args.x !== undefined || args.y !== undefined) {
    parts.push(`xy:${roundCoord(args.x)},${roundCoord(args.y)}`);
  }
  if (args.x2 !== undefined || args.y2 !== undefined) {
    parts.push(`xy2:${roundCoord(args.x2)},${roundCoord(args.y2)}`);
  }
  return parts.join('|');
}

export function recordExecutedAndroidAction(
  args: Record<string, unknown> = {},
  response: Record<string, unknown> = {}
): ExecutedAndroidAction {
  const action = normToken(args.action) || 'unknown';
  return {
    action,
    args,
    signature: buildAndroidActionSignature(args),
    ok: response.ok === true,
    isMutating: isMutatingAndroidAction(action),
  };
}

/**
 * Detects whether a user command asks for a single discrete action (e.g. open an app,
 * go back/home, scroll once, tap one button) rather than a chained multi-step workflow.
 */
export function isSingleStepAndroidGoal(rawPrompt: string): boolean {
  const text = (rawPrompt || '').trim().toLowerCase();
  if (!text) return false;

  // Chained connectors or inherently multi-step verbs => allow multiple steps until completed
  const multiStepIndicators = [
    /(?:^|\s)(?:ثم|وبعدين|وبعدها|بعد ذلك|بعدين|وابحث|وشغل|واضغط|واكتب|وارسل|وأرسل|واختر|وافتح|وحمل|ونزل)(?:\s|$)/i,
    /(?:^|\s)(?:then|and then|after that|search for|play|send message|update|install|uninstall)(?:\s|$)/i,
    /(?:^|\s)(?:حدث|حدّث|تحديث|ثبت|ثبّت|تثبيت|الغ|إلغاء|العب|ابحث|أرسل|ارسل|اكتب|شغل|شغّل|حمل|حمّل|نزل|نزّل|اطلب|اشتر)(?:\s|$)/i,
  ];
  if (multiStepIndicators.some((re) => re.test(text))) {
    return false;
  }

  // Clear single-shot commands
  const singleStepPatterns = [
    /^(?:افتح|افتحي|شغل|شغلي|روح\s+ل|اذهب\s+إلى|اذهب\s+الى|open|launch)\s+\S+/i,
    /^(?:اضغط|اضغطي|انقر|انقري|دوس|دوسي|tap|click)\s+/i,
    /^(?:ارجع|ارجعي|رجوع|للخلف|back|go back|الرئيسية|الصفحة الرئيسية|home|go home)(?:\s|$)/i,
    /^(?:انزل|انزلي|مرر|مرري|اسحب|اسحبي|اطلع|اطلعي|فوق|تحت|scroll\s+(?:up|down)|swipe)(?:\s|$)/i,
    /^(?:خذ|التقط|صور)\s*(?:لقطة\s*شاشة|سكرين|شاشة)/i,
  ];
  return singleStepPatterns.some((re) => re.test(text));
}

export type SingleSkydiveIntent = 'tap' | 'open' | 'tap_or_open' | 'scroll' | 'nav' | 'type';

function normalizeArabicShort(raw: string): string {
  return (raw || '')
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[\u064B-\u0652]/g, '')
    .trim();
}

/**
 * Identifies commands asking for ONE exact discrete action (e.g. "اضغطي على هذا الزر",
 * "افتحي يوتيوب", "انزلي تحت") so Skydive executes ONLY that matching action and stops immediately.
 * Returns null for searches, updates/installs, or multi-action requests (even without "ثم"/"و").
 */
export function detectSingleSkydiveIntent(rawPrompt: string): SingleSkydiveIntent | null {
  const p = normalizeArabicShort(rawPrompt);
  if (!p) return null;

  // Explicit multi-step connectors => never restrict to a single action
  if (
    /(?:\s(?:ثم|بعدين|بعدها|وبعدين|وبعدها|بعد ذلك)\s|\sو(?:اضغط|اضغطي|اكتب|اكتبي|ابحث|ابحثي|دوس|دوسي|شغل|شغلي|افتح|افتحي|مرر|مرري|اسحب|اسحبي|انزل|انزلي|اطلع|اطلعي|اختار|اختاري|ادخل|ادخلي|ارسل|ارسلي|فعل|فعلي|بدل|بدلي)|\b(?:then|and then|and tap|and click|and type|and search|and press|and open|and scroll|after that)\b)/i.test(
      p
    )
  ) {
    return null;
  }

  // Inherently multi-step goals
  if (
    /(?:^|\s)(?:حدث|تحديث|ثبت|تثبيت|الغاء\s*تثبيت|حمل|العب|ارسل|اطلب|اشتر|install|update|uninstall|send\s+message)(?:\s|$)/i.test(
      p
    )
  ) {
    return null;
  }

  // Search for a query can require tapping search icon + typing + submitting
  const hasSearchVerb = /(?:^|\s)(?:ابحث|ابحثي|دور|دوري|دورلي|فتش|فتشي|search)(?:\s|$)/i.test(p);
  const justTapSearchIcon = /(?:اضغط|اضغطي|افتح|افتحي|دوس|دوسي|انقر|انقري|اكبس|اكبسي)\s+(?:على\s+|علي\s+)?(?:زر\s+|ايقونه\s+|علامه\s+)?(?:ال)?بحث/.test(
    p
  );
  if (hasSearchVerb && !justTapSearchIcon) {
    return null;
  }

  // Distinguish "نزل لتحت" (scroll) from "نزل تطبيق" (download)
  if (/(?:^|\s)نزل\s+(?:تطبيق|لعبه|البرنامج|برنامج|ملف)/.test(p)) {
    return null;
  }

  const matched: SingleSkydiveIntent[] = [];
  if (
    /(?:^|\s)(?:اضغط|اضغطي|دوس|دوسي|انقر|انقري|اكبس|اكبسي|كليك|اختار|اختاري|فعل|فعلي|بدل|بدلي|حول|حولي|عطل|عطلي|طق|طقي|tap|click|press)(?:\s|$)/i.test(
      p
    )
  ) {
    matched.push('tap');
  }
  if (/(?:^|\s)(?:افتح|افتحي|وديني|روح|روحي|ادخل|ادخلي|open|launch)(?:\s|$)/i.test(p)) {
    matched.push('open');
  }
  if (/(?:^|\s)(?:شغل|شغلي|play)(?:\s|$)/i.test(p)) {
    matched.push('tap_or_open');
  }
  if (/(?:^|\s)(?:انزل|انزلي|اطلع|اطلعي|مرر|مرري|اسحب|اسحبي|scroll|swipe)(?:\s|$)/i.test(p)) {
    matched.push('scroll');
  }
  if (/(?:^|\s)(?:ارجع|ارجعي|رجوع|للخلف|الرئيسيه|الهوم|اقفل|back|home|lock)(?:\s|$)/i.test(p)) {
    matched.push('nav');
  }
  if (/(?:^|\s)(?:اكتب|اكتبي|type)(?:\s|$)/i.test(p)) {
    matched.push('type');
  }

  // If 2+ different action intents appear (even without "ثم"/"و"), treat as multi-step
  if (matched.length !== 1) return null;
  return matched[0];
}

export function doesActionFulfillSingleIntent(intent: SingleSkydiveIntent, actionName: string): boolean {
  const act = (actionName || '').trim().toLowerCase();
  if (!act) return false;
  switch (intent) {
    case 'tap':
      return ['tap', 'tap_text', 'double_tap', 'long_press'].includes(act);
    case 'open':
    case 'tap_or_open':
      return [
        'launch',
        'launch_app',
        'open_browser',
        'open_url',
        'open_settings',
        'quick_settings',
        'open_app_drawer',
        'tap',
        'tap_text',
        'double_tap',
        'long_press',
      ].includes(act);
    case 'scroll':
      return ['scroll_down', 'scroll_up', 'scroll_left', 'scroll_right', 'swipe'].includes(act);
    case 'nav':
      return ['key', 'lock_screen'].includes(act);
    case 'type':
      return ['text', 'search'].includes(act);
    default:
      return false;
  }
}

export function evaluateAutonomousStop(params: {
  prompt: string;
  isSkydive: boolean;
  history: ExecutedAndroidAction[];
  nextCalls: AndroidAutoClickCall[];
  round: number;
  maxRounds: number;
}): AutonomousStopDecision {
  const { prompt, isSkydive, history, nextCalls, round, maxRounds } = params;

  if (round >= maxRounds) {
    return { stop: true, reason: 'max_rounds_reached' };
  }

  const autoCalls = nextCalls.filter((c) => c.name === 'android_autoclick');
  if (autoCalls.length === 0) {
    return { stop: false, reason: 'continue' };
  }

  const mutatingHistory = history.filter((h) => h.isMutating);
  const proposedMutating = autoCalls
    .map((c) => ({
      action: normToken((c.args || {}).action),
      signature: buildAndroidActionSignature(c.args || {}),
    }))
    .filter((c) => isMutatingAndroidAction(c.action));

  // If the model only wants to read/inspect the screen, let it do so within bounds
  if (proposedMutating.length === 0) {
    return { stop: false, reason: 'continue' };
  }

  // Stop after 2 consecutive mutating failures so Nawa doesn't randomly mash the screen
  if (mutatingHistory.length >= 2) {
    const lastTwo = mutatingHistory.slice(-2);
    if (!lastTwo[0].ok && !lastTwo[1].ok) {
      return { stop: true, reason: 'consecutive_failures' };
    }
  }

  // Stop if proposing an identical mutating action that already succeeded earlier in this turn
  const succeededSignatures = new Set(mutatingHistory.filter((h) => h.ok).map((h) => h.signature));
  for (const prop of proposedMutating) {
    if (succeededSignatures.has(prop.signature)) {
      return { stop: true, reason: 'duplicate_succeeded_action' };
    }
  }

  // Stop if any action signature has already been attempted 2+ times (avoid stuck loops)
  const signatureCounts = new Map<string, number>();
  for (const h of history) {
    signatureCounts.set(h.signature, (signatureCounts.get(h.signature) ?? 0) + 1);
  }
  for (const prop of proposedMutating) {
    if ((signatureCounts.get(prop.signature) ?? 0) >= 2) {
      return { stop: true, reason: 'stuck_repeat_limit' };
    }
  }

  // Single-step command already succeeded => block any further mutating actions immediately
  const hasAnySucceededMutation = mutatingHistory.some((h) => h.ok);
  if (hasAnySucceededMutation && isSingleStepAndroidGoal(prompt)) {
    return { stop: true, reason: 'single_shot_completed' };
  }

  // In Skydive, block jumping to a new app/URL after an interaction already succeeded unless chained
  if (isSkydive && hasAnySucceededMutation && isSingleStepAndroidGoal(prompt) === false) {
    const alreadyInteracted = mutatingHistory.some(
      (h) => h.ok && !NAVIGATION_ACTIONS.has(h.action)
    );
    const wantsNewNavigation = proposedMutating.some((p) => NAVIGATION_ACTIONS.has(p.action));
    if (alreadyInteracted && wantsNewNavigation) {
      return { stop: true, reason: 'skydive_extra_navigation_blocked' };
    }
  }

  return { stop: false, reason: 'continue' };
}

export function isNegatedOrNonActionPrompt(rawPrompt: string): boolean {
  const p = normalizeArabicShort(rawPrompt);
  if (!p) return true;

  // Stop/cancel commands must never trigger screen actions
  if (/^(?:توقف|توقفي|قف|قفي|اقف|وقف|وقفي|خلاص|بس|الغاء|الغي|لا\s+تعمل\s+شيء|لا\s+تسوي\s+شي|stop|cancel|halt)$/i.test(p)) {
    return true;
  }

  // Direct negation before an action verb (e.g. "لا تضغط", "لا تفتح يوتيوب", "don't tap")
  if (
    /^(?:لا|مش|مو|ما|بدون|ممنوع)\s+(?:تضغط|تضغطي|تدوس|تدوسي|تنقر|تنقري|تكبس|تكبسي|تفتح|تفتحي|تشغل|تشغلي|تبحث|تبحثي|تدور|تدوري|تنزل|تنزلي|تطلع|تطلعي|تمرر|تمرري|تسحب|تسحبي|تكتب|تكتبي|ترسل|ترسلي|تحذف|تحذفي|تثبت|تثبتي|تحدث|تحدثي|تقفل|تقفلي|ترجع|ترجعي|تسوي|تعمل|تروح|تروحي)/i.test(
      p
    ) ||
    /^(?:do\s+not|don't|dont|never)\s+(?:tap|click|press|open|launch|search|scroll|swipe|type|send|delete|install|update|lock)/i.test(
      p
    )
  ) {
    return true;
  }

  // Pure informational questions without an explicit command
  const hasQuestionCue =
    /[؟?]/.test(rawPrompt.trim()) ||
    /^(?:ما\s+هو|ما\s+هي|ماذا|وش\b|ايش|ليش|لماذا|كيف|هل\s+تستطيع|هل\s+تقدر|اشرح|وضح|what\s+is|why\s+|how\s+to|explain\s+)/i.test(
      p
    );
  const hasDirectImperative =
    /(?:^|\s)(?:اضغط|اضغطي|دوس|دوسي|انقر|انقري|اكبس|اكبسي|افتح|افتحي|شغل|شغلي|ابحث|ابحثي|انزل|انزلي|اطلع|اطلعي|مرر|مرري|اسحب|اسحبي|اكتب|اكتبي|ارجع|ارجعي|اقفل|اقفلي|ارسل|ارسلي|tap|click|press|open|launch|search|scroll|swipe|type)(?:\s|$)/i.test(
      p
    );
  if (hasQuestionCue && !hasDirectImperative) {
    return true;
  }

  return false;
}

export function hasExplicitMultiStepConnector(rawPrompt: string): boolean {
  const p = normalizeArabicShort(rawPrompt);
  if (!p) return false;
  return /(?:\s(?:ثم|بعدين|بعدها|وبعدين|وبعدها|بعد\s+ذلك)\s|\sو(?:اضغط|اضغطي|اكتب|اكتبي|ابحث|ابحثي|دوس|دوسي|شغل|شغلي|افتح|افتحي|مرر|مرري|اسحب|اسحبي|انزل|انزلي|اطلع|اطلعي|اختار|اختاري|ادخل|ادخلي|ارسل|ارسلي|فعل|فعلي|بدل|بدلي|احفظ|احفظي|انسخ|انسخي|اقفل|اقفلي|ارجع|ارجعي)|\b(?:then|and\s+then|and\s+tap|and\s+click|and\s+type|and\s+search|and\s+press|and\s+open|and\s+scroll|after\s+that)\b)/i.test(
    p
  );
}

const READ_ONLY_SET = new Set(['status', 'read_screen', 'screenshot', 'wait']);
const TAP_ACTIONS = new Set(['tap', 'tap_text', 'double_tap', 'long_press']);
const SCROLL_ACTIONS = new Set(['scroll_down', 'scroll_up', 'scroll_left', 'scroll_right', 'swipe']);
const APP_OPEN_ACTIONS = new Set(['launch', 'launch_app']);
const URL_BROWSER_ACTIONS = new Set(['open_browser', 'open_url']);
const SYSTEM_NAV_ACTIONS = new Set(['key', 'lock_screen', 'open_settings', 'quick_settings', 'open_app_drawer']);
const DESTRUCTIVE_PKG_ACTIONS = new Set(['uninstall', 'app_info']);
const SUBMIT_ACTIONS = new Set(['submit', 'enter', 'search_key']);

export interface LiteralFilterResult {
  allowed: Array<Record<string, unknown>>;
  blocked: Array<{ action: string; reason: string }>;
}

/**
 * Hard literal-obedience gate for Skydive:
 * Drops ANY action the user did not explicitly request (e.g. unasked scrolling,
 * unasked app/browser launches, unasked search/submit, unasked typing, unasked
 * system navigation, or extra chained actions on a single-step request).
 */
export function filterLiteralSkydiveActions(
  rawPrompt: string,
  actions: Array<Record<string, unknown>>
): LiteralFilterResult {
  const allowed: Array<Record<string, unknown>> = [];
  const blocked: Array<{ action: string; reason: string }> = [];

  if (!Array.isArray(actions) || actions.length === 0) {
    return { allowed, blocked };
  }

  if (isNegatedOrNonActionPrompt(rawPrompt)) {
    for (const act of actions) {
      const name = normToken(act.action) || 'unknown';
      blocked.push({ action: name, reason: 'negated_or_non_action_prompt' });
    }
    return { allowed, blocked };
  }

  const p = normalizeArabicShort(rawPrompt);

  const explicitSearch = /(?:^|\s)(?:ابحث|ابحثي|دور|دوري|دورلي|فتش|فتشي|search|find)(?:\s|$)/i.test(p);
  const justTapSearchIcon =
    /(?:اضغط|اضغطي|افتح|افتحي|دوس|دوسي|انقر|انقري|اكبس|اكبسي)\s+(?:على\s+|علي\s+)?(?:زر\s+|ايقونه\s+|علامه\s+)?(?:ال)?بحث/.test(
      p
    ) && !/(?:عن|for)\s+\S+/.test(p);
  const wantsSearch = explicitSearch && !justTapSearchIcon;

  const wantsScroll =
    /(?:^|\s)(?:انزل|انزلي|اطلع|اطلعي|مرر|مرري|اسحب|اسحبي|scroll|swipe|تحت|فوق|للاسفل|للاعلى|لليمين|لليسار|يمين|يسار)(?:\s|$)/i.test(
      p
    );
  const wantsMultiStepPackageWorkflow =
    /(?:^|\s)(?:حدث|تحديث|ثبت|تثبيت|الغاء\s*تثبيت|حمل|نزل\s+(?:تطبيق|لعبه|البرنامج|برنامج|ملف)|install|update|uninstall)(?:\s|$)/i.test(
      p
    );
  const wantsType =
    wantsSearch ||
    /(?:^|\s)(?:اكتب|اكتبي|ادخل|ادخلي\s+نص|ارسل|ارسلي|رد|ردي|type|write|send)(?:\s|$)/i.test(p);
  const wantsSubmit =
    wantsSearch ||
    /(?:^|\s)(?:ارسل|ارسلي|اضغط\s+(?:انتر|بحث|ارسال|تم|موافق)|انتر|send|submit|enter)(?:\s|$)/i.test(p);

  const hasLaunchVerb =
    /(?:^|\s)(?:افتح|افتحي|شغل|شغلي|ادخل|ادخلي|وديني|روح|روحي|انتقل|انتقلي|حولني|open|launch|switch)(?:\s|$)/i.test(
      p
    );
  const isInAppOpenTarget =
    /(?:افتح|افتحي|شغل|شغلي)\s+(?:ال)?(?:ملف|فيديو|مقطع|صوره|قائمه|خيار|زر|تبويب|اعداد|التعليقات|الوصف|اول|ثاني|ثالث|هذا|هذه|عدسه|ايقونه|بحث|شات|محادثه|رساله)/.test(
      p
    ) && !/(?:اعدادات|ضبط|كاميرا|معرض|استوديو|متجر|بلاي|متصفح|كروم|يوتيوب|واتس|انستا|تيك|تليجرام|تلجرام|تويتر|فيس|سناب|ديسكورد|سبوتيفاي|نتفليكس|خرائط|جيميل|ملفات|حاسبه|ساعه|منبه|هاتف|رسائل)/.test(p);

  const mentionsBrowserOrUrl =
    /(?:المتصفح|متصفح|كروم|فايرفوكس|بريف|اوبرا|ايدج|الويب|https?:\/\/|\b[a-z0-9-]+\.(?:com|net|org|io|app|dev|me|ai|co)\b|\b(?:browser|chrome|firefox|brave|safari|website)\b)/i.test(
      rawPrompt
    ) ||
    (/(?:موقع|صفحه)\s+(?!هذا|هذه|هنا)/i.test(p) && hasLaunchVerb);

  const wantsOpenApp = (hasLaunchVerb && !isInAppOpenTarget) || wantsMultiStepPackageWorkflow;
  const wantsOpenUrl = mentionsBrowserOrUrl || wantsMultiStepPackageWorkflow;
  const wantsSettings = /(?:^|\s)(?:الاعدادات|اعدادات|الضبط|settings)(?:\s|$)/i.test(p);
  const wantsQuickSettings = /(?:الضبط\s*السريع|الاختصارات|ستاره\s*الاشعارات|quick\s*settings)/i.test(p);
  const wantsAppDrawer = /(?:درج\s*التطبيقات|قائمه\s*التطبيقات|كل\s*التطبيقات|جميع\s*التطبيقات|app\s*drawer|all\s*apps)/i.test(p);
  const wantsLockScreen = /(?:اقفل|اقفلي|قفل)\s+(?:ال)?شاشه|lock\s*screen/i.test(p);
  const wantsSystemKey =
    /(?:^|\s)(?:ارجع|ارجعي|رجوع|للخلف|الشاشه\s*الرئيسيه|الرئيسيه|الهوم|التطبيقات\s*المفتوحه|الحديثه|المهام|back|home|recents)(?:\s|$)/i.test(
      p
    );
  const wantsUninstall = /(?:الغاء\s*تثبيت|الغي\s*تثبيت|احذف\s+(?:تطبيق|برنامج|لعبه)|امسح\s+(?:تطبيق|برنامج|لعبه)|uninstall)/i.test(p);
  const wantsAppInfo = /(?:معلومات\s+(?:ال)?تطبيق|تفاصيل\s+(?:ال)?تطبيق|app\s*info)/i.test(p);

  for (const rawAct of actions) {
    const act = normToken(rawAct.action);
    if (!act) continue;

    if (READ_ONLY_SET.has(act)) {
      allowed.push(rawAct);
      continue;
    }

    if (SCROLL_ACTIONS.has(act) && !wantsScroll && !wantsMultiStepPackageWorkflow) {
      blocked.push({ action: act, reason: 'unrequested_scroll' });
      continue;
    }

    if (APP_OPEN_ACTIONS.has(act) && !wantsOpenApp) {
      blocked.push({ action: act, reason: 'unrequested_app_launch' });
      continue;
    }

    if (URL_BROWSER_ACTIONS.has(act) && !wantsOpenUrl) {
      blocked.push({ action: act, reason: 'unrequested_browser_or_url' });
      continue;
    }

    if (act === 'search' && !wantsSearch) {
      blocked.push({ action: act, reason: 'unrequested_search' });
      continue;
    }

    if (act === 'text' && !wantsType) {
      blocked.push({ action: act, reason: 'unrequested_typing' });
      continue;
    }

    if (SUBMIT_ACTIONS.has(act) && !wantsSubmit) {
      blocked.push({ action: act, reason: 'unrequested_submit' });
      continue;
    }

    if (act === 'open_settings' && !wantsSettings) {
      blocked.push({ action: act, reason: 'unrequested_settings' });
      continue;
    }

    if (act === 'quick_settings' && !wantsQuickSettings) {
      blocked.push({ action: act, reason: 'unrequested_quick_settings' });
      continue;
    }

    if (act === 'open_app_drawer' && !wantsAppDrawer) {
      blocked.push({ action: act, reason: 'unrequested_app_drawer' });
      continue;
    }

    if (act === 'lock_screen' && !wantsLockScreen) {
      blocked.push({ action: act, reason: 'unrequested_lock_screen' });
      continue;
    }

    if (act === 'key' && !wantsSystemKey) {
      blocked.push({ action: act, reason: 'unrequested_system_key' });
      continue;
    }

    if (act === 'uninstall' && !wantsUninstall) {
      blocked.push({ action: act, reason: 'unrequested_uninstall' });
      continue;
    }

    if (act === 'app_info' && !wantsAppInfo) {
      blocked.push({ action: act, reason: 'unrequested_app_info' });
      continue;
    }

    if (SYSTEM_NAV_ACTIONS.has(act) && act !== 'open_settings' && act !== 'quick_settings' && act !== 'open_app_drawer' && act !== 'lock_screen' && act !== 'key') {
      blocked.push({ action: act, reason: 'unrequested_system_nav' });
      continue;
    }

    if (DESTRUCTIVE_PKG_ACTIONS.has(act) && act !== 'uninstall' && act !== 'app_info') {
      blocked.push({ action: act, reason: 'unrequested_pkg_action' });
      continue;
    }

    // Check tap actions: never allow random tap if user explicitly only asked for a scroll/lock/back/home/open_settings
    const exactSingle = detectSingleSkydiveIntent(rawPrompt);
    if (TAP_ACTIONS.has(act) && (exactSingle === 'scroll' || exactSingle === 'nav')) {
      blocked.push({ action: act, reason: 'unrequested_tap_for_non_tap_prompt' });
      continue;
    }

    allowed.push(rawAct);
  }

  // Enforce strict single-action cap when prompt has no multi-step connector and isn't a search/package workflow
  const multiAllowed = hasExplicitMultiStepConnector(rawPrompt) || wantsSearch || wantsMultiStepPackageWorkflow;
  const exactIntent = detectSingleSkydiveIntent(rawPrompt);
  if (allowed.length > 1 && (!multiAllowed || exactIntent !== null)) {
    const matchIdx = exactIntent
      ? allowed.findIndex((a) => doesActionFulfillSingleIntent(exactIntent, String(a.action || '')))
      : allowed.findIndex((a) => !READ_ONLY_SET.has(normToken(a.action)));
    const keepIdx = matchIdx >= 0 ? matchIdx : 0;
    const kept = allowed[keepIdx];
    for (let i = 0; i < allowed.length; i += 1) {
      if (i !== keepIdx) {
        blocked.push({ action: normToken(allowed[i].action) || 'unknown', reason: 'extra_unchained_action' });
      }
    }
    return { allowed: [kept], blocked };
  }

  return { allowed, blocked };
}

export function buildStopReasonSummaryAr(reason: AutonomousStopReason): string {
  switch (reason) {
    case 'single_shot_completed':
    case 'duplicate_succeeded_action':
    case 'skydive_extra_navigation_blocked':
      return 'تم تنفيذ الطلب بنجاح وتوقفت فوراً بدون خطوات إضافية.';
    case 'consecutive_failures':
      return 'توقفت بعد فشل محاولتين متتاليتين حتى لا أضغط عشوائياً — أخبرني بما تريد أن أفعله تالياً.';
    case 'stuck_repeat_limit':
      return 'توقفت لأن الخطوة نفسها تكررت دون تقدم جديد — أخبرني إذا تريد طريقة أخرى.';
    case 'max_rounds_reached':
      return 'أوقفت التنفيذ عند الحد الأقصى للخطوات للحفاظ على سلامة الشاشة.';
    default:
      return 'تم التنفيذ.';
  }
}

export function buildSkydiveSmartSystemRules(isSkydive: boolean): string {
  const baseRules = [
    '### قاعدة التنفيذ الحرفي والتوقف الفوري (ملزمة 100%):',
    '- **نفّذي كلام المستخدم بالحرف الواحد فقط — ولا تفعلي أي شيء لم يطلبه صراحةً!**',
    '- يُمنع منعاً باتاً الاجتهاد أو التخمين أو تنفيذ خطوات "مفيدة" من تلقاء نفسك: لا تمرير غير مطلوب، لا فتح تطبيق أو متصفح أو رابط لم يُطلب، لا بحث غير مطلوب، لا كتابة غير مطلوبة، لا ضغط إضافي بعد تنفيذ الطلب، ولا اقتراح مهام تالية.',
    '- **توقفي فوراً بمجرد نجاح ما طلبه المستخدم بالضبط**: إذا كان الطلب من خطوة واحدة ونفّذته الأداة بنجاح (`ok: true`)، توقفي عن استدعاء الأدوات مباشرة وأكدي ذلك في جملة واحدة قصيرة.',
    '- إذا لم يكن العنصر المطلوب واضحاً على الشاشة، أو كان الأمر غامضاً أو منفياً (مثل «لا تضغط»)، **لا تنفّذي أي نقرة أو إجراء بديل** — توقفي وأخبري المستخدم بصدق.',
  ];
  if (isSkydive) {
    baseRules.push(
      '- **أنتِ الآن داخل وضع سكاي دايف (القائمة العائمة فوق تطبيقات المستخدم)**: نفّذي الأمر المطلوب حرفياً بدقة جراحية دون أي فعل قبله أو بعده، وتوقفي فوراً في اللحظة التي يتحقق فيها، واجعلي ردكِ جملة عربية واحدة مختصرة.'
    );
  }
  return baseRules.join('\n');
}
