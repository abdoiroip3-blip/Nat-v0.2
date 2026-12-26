import {
  extractSafeExternalUrls,
  normalizeArabicIntentText,
  resolveKnownSiteAliasUrl,
} from './urlSafety.ts';

export type MemorySource = 'chat' | 'taught' | 'web';

export interface MemoryEntry {
  key: string;
  normalizedKey: string;
  value: string;
  source: MemorySource;
  sourceUrl?: string;
  updatedAt: number;
  hits: number;
}

export type MatchType = 'exact' | 'substring' | 'similar';

export interface MemoryHint {
  entry: MemoryEntry;
  matchType: MatchType;
  score: number;
}

export interface MemoryMatchResult {
  exactMatch: MemoryEntry | null;
  hints: MemoryHint[];
}

export interface TeachCommand {
  key: string;
  value: string;
}

export interface WebLearningParsed {
  summary: string;
  pairs: Array<{ key: string; value: string }>;
}

const ARABIC_DIACRITICS_REGEX = /[\u064B-\u065F\u0670\u0640]/g;
const PUNCTUATION_REGEX = /[؟?!.,،؛:"'()\[\]{}<>«»/\\|`~@#$%^&*_+=]/g;

export function normalizeArabicText(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(ARABIC_DIACRITICS_REGEX, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(PUNCTUATION_REGEX, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getBigrams(str: string): string[] {
  const clean = str.replace(/\s+/g, '');
  if (clean.length < 2) return clean ? [clean] : [];
  const bigrams: string[] = [];
  for (let i = 0; i < clean.length - 1; i++) {
    bigrams.push(clean.slice(i, i + 2));
  }
  return bigrams;
}

function diceCoefficient(a: string, b: string): number {
  const bigramsA = getBigrams(a);
  const bigramsB = getBigrams(b);
  if (bigramsA.length === 0 || bigramsB.length === 0) return 0;

  const counts = new Map<string, number>();
  for (const bg of bigramsA) {
    counts.set(bg, (counts.get(bg) ?? 0) + 1);
  }

  let intersection = 0;
  for (const bg of bigramsB) {
    const count = counts.get(bg) ?? 0;
    if (count > 0) {
      intersection++;
      counts.set(bg, count - 1);
    }
  }

  return (2 * intersection) / (bigramsA.length + bigramsB.length);
}

function jaccardTokens(a: string, b: string): number {
  const tokensA = new Set(a.split(' ').filter(Boolean));
  const tokensB = new Set(b.split(' ').filter(Boolean));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;

  let intersection = 0;
  for (const token of tokensA) {
    if (tokensB.has(token)) intersection++;
  }
  const union = tokensA.size + tokensB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export function createMemoryEntry(
  key: string,
  value: string,
  source: MemorySource,
  sourceUrl?: string,
  existing?: MemoryEntry
): MemoryEntry {
  const cleanKey = key.trim();
  const cleanValue = value.trim();
  return {
    key: cleanKey,
    normalizedKey: normalizeArabicText(cleanKey),
    value: cleanValue,
    source,
    sourceUrl: sourceUrl ?? existing?.sourceUrl,
    updatedAt: Date.now(),
    hits: existing ? existing.hits : 0,
  };
}

export function upsertMemoryEntry(
  entries: MemoryEntry[],
  key: string,
  value: string,
  source: MemorySource,
  sourceUrl?: string
): MemoryEntry[] {
  const cleanKey = key.trim();
  const cleanValue = value.trim();
  if (!cleanKey || !cleanValue) return entries;

  const norm = normalizeArabicText(cleanKey);
  const idx = entries.findIndex(
    (e) => e.key.trim() === cleanKey || (norm.length > 0 && e.normalizedKey === norm)
  );

  if (idx >= 0) {
    const updated = createMemoryEntry(cleanKey, cleanValue, source, sourceUrl, entries[idx]);
    const copy = [...entries];
    copy[idx] = updated;
    return copy;
  }

  return [createMemoryEntry(cleanKey, cleanValue, source, sourceUrl), ...entries];
}

export function toMemoryDictionary(entries: MemoryEntry[]): Record<string, string> {
  const dict: Record<string, string> = {};
  for (const entry of entries) {
    dict[entry.key] = entry.value;
  }
  return dict;
}

export function findMemoryMatches(
  input: string,
  entries: MemoryEntry[]
): MemoryMatchResult {
  const trimmed = input.trim();
  const normInput = normalizeArabicText(trimmed);

  if (!normInput || entries.length === 0) {
    return { exactMatch: null, hints: [] };
  }

  let exactMatch: MemoryEntry | null = null;
  const hints: MemoryHint[] = [];

  for (const entry of entries) {
    if (entry.key.trim() === trimmed || entry.normalizedKey === normInput) {
      exactMatch = entry;
      hints.push({ entry, matchType: 'exact', score: 1 });
      continue;
    }

    if (
      normInput.length >= 2 &&
      entry.normalizedKey.length >= 2 &&
      (normInput.includes(entry.normalizedKey) || entry.normalizedKey.includes(normInput))
    ) {
      const minLen = Math.min(normInput.length, entry.normalizedKey.length);
      const maxLen = Math.max(normInput.length, entry.normalizedKey.length);
      const ratio = minLen / maxLen;
      const score = Math.min(0.95, 0.62 + ratio * 0.33);
      hints.push({ entry, matchType: 'substring', score });
      continue;
    }

    const tokenSim = jaccardTokens(normInput, entry.normalizedKey);
    const diceSim = diceCoefficient(normInput, entry.normalizedKey);
    const combined = Math.max(tokenSim, diceSim * 0.92);

    if (combined >= 0.45) {
      hints.push({ entry, matchType: 'similar', score: Number(combined.toFixed(3)) });
    }
  }

  hints.sort((a, b) => b.score - a.score);

  return {
    exactMatch,
    hints: hints.slice(0, 5),
  };
}

export function parseTeachCommand(input: string): TeachCommand | null {
  const trimmed = input.trim();

  // Pattern 1: تعلم: سؤال -> جواب  OR  صحح: سؤال => جواب  OR  علمني: سؤال = جواب
  const prefixMatch = trimmed.match(
    /^(?:تعل[ّ]?م|صح[ّ]?ح|عل[ّ]?مني|تحديث|احفظ)\s*:\s*(.+?)\s*(?:->|=>|←|=)\s*(.+)$/s
  );
  if (prefixMatch) {
    const key = prefixMatch[1].trim().replace(/^["«]|["»]$/g, '');
    const value = prefixMatch[2].trim().replace(/^["«]|["»]$/g, '');
    if (key && value) return { key, value };
  }

  // Pattern 2: إذا قلت <key> قل <value>  OR  لو قلت <key> رد <value>
  const conditionalMatch = trimmed.match(
    /^(?:[اإ]ذا|لو)\s+قلت\s+["«]?(.+?)["»]?\s+(?:قل|رد|اجب|أجب)\s+["«]?(.+?)["»]?$/s
  );
  if (conditionalMatch) {
    const key = conditionalMatch[1].trim();
    const value = conditionalMatch[2].trim();
    if (key && value) return { key, value };
  }

  return null;
}

export function extractFirstUrl(input: string): string | null {
  const safeUrls = extractSafeExternalUrls(input);
  if (safeUrls.length > 0) return safeUrls[0];
  const match = input.match(/https?:\/\/[^\s<>"{}|\\^`\[\]]+/i);
  if (match) return match[0];
  return resolveKnownSiteAliasUrl(input);
}

export function detectWebLearnPrefix(input: string): { isWebIntent: boolean; query: string } {
  const trimmed = input.trim();
  const normalized = normalizeArabicIntentText(trimmed);
  const explicitPrefix = normalized.match(
    /^(?:تعلم من الويب|ابحث وتعلم|ابحث عن|اقرا الرابط|تصفح)\s*:\s*(.+)$/is
  );
  if (explicitPrefix) {
    const colonIdx = trimmed.indexOf(':');
    return {
      isWebIntent: true,
      query: colonIdx >= 0 ? trimmed.slice(colonIdx + 1).trim() : explicitPrefix[1].trim(),
    };
  }

  const url = extractFirstUrl(trimmed);
  if (url) {
    return { isWebIntent: true, query: trimmed };
  }

  return { isWebIntent: false, query: trimmed };
}

const BROWSER_EDIT_OR_INTERACT_REGEX =
  /(?:عدل|تعديل|غير|تغيير|بدل|اضف|اضاف[ةه]|احذف|ازل|حذف|ترجم|لون|صمم|حسن|استبدل|اجعل|كبر|صغر|افتح|افتحي|ادخل|ادخلي|اعرض|اعرضي|زور|تصفح|شغل|شغلي|عاين|معاين[ةه]|اعمل|اعملي|سوي|نفذ|نفذي|اكتب|اكتبي|فعل|فعلي|عطل|عطلي|الغي|اضغط|اضغطي|انقر|انقري|اختر|اختاري|املا|عبي|فيديو|مقطع|واجه[ةه]|متصفح|المتصفح|العنوان|الخلفي[ةه]|اللون|الخط|الزر|النص|روابط|الروابط|رابط|الرابط|خارجي|open|browse|visit|edit|modify|change|style|css|html|customize|translate|design|link|href|click|type|fill|toggle|check|select|play|video)/i;

const EXPLICIT_WEB_LEARN_ONLY_REGEX =
  /^(?:تعلم من الويب|ابحث وتعلم|ابحث عن|اقرا الرابط)\s*:/i;

const BROWSER_NO_URL_ACTION_REGEX =
  /(?:افتح|افتحي|شغل|شغلي|ادخل|ادخلي|اربط|اربطي|عدل|عدلي|غير|غيري|عاين|عايني|معاين[ةه]|اعمل|اعملي|سوي|نفذ|نفذي|اكتب|اكتبي|فعل|فعلي|اضغط|اضغطي).*(?:المتصفح|متصفح|الرابط|الصفح[ةه]|الموقع|الفيديو|المقطع|السكربت|الكود)|^(?:المتصفح|متصفح|متصفح خارجي)$/i;

export function hasBrowserEditIntent(input: string): boolean {
  const trimmed = (input || '').trim();
  if (!trimmed) return false;
  const normalized = normalizeArabicIntentText(trimmed);
  return Boolean(extractFirstUrl(trimmed)) && BROWSER_EDIT_OR_INTERACT_REGEX.test(normalized);
}

export function shouldRouteToWebLearn(
  input: string,
  mode: 'chat' | 'web',
  hasMedia: boolean
): boolean {
  const trimmed = (input || '').trim();
  if (!trimmed) return mode === 'web';
  const normalized = normalizeArabicIntentText(trimmed);

  if (EXPLICIT_WEB_LEARN_ONLY_REGEX.test(normalized)) {
    return !hasBrowserEditIntent(trimmed);
  }

  if (hasBrowserEditIntent(trimmed) || BROWSER_NO_URL_ACTION_REGEX.test(normalized)) {
    return false;
  }

  if (mode === 'web') {
    return true;
  }

  if (hasMedia) {
    return false;
  }

  // In chat mode, only auto-route bare URLs or pure summarize/read requests to /api/learn-web;
  // anything requesting browser opening, editing, styling, or interaction stays in /api/chat.
  const url = extractFirstUrl(trimmed);
  if (!url) return false;

  const isBareUrl = trimmed === url || extractSafeExternalUrls(trimmed)[0] === url && trimmed.split(/\s+/).length === 1;
  const isPureSummaryRequest = /^(?:لخص|تلخيص|اشرح|شرح|اقرا|معلومات عن|ما هو هذا الموقع)(?:\s|$)/i.test(
    normalized
  );
  return isBareUrl || isPureSummaryRequest;
}

export function buildPersonalityProfile(entries: MemoryEntry[]): string {
  if (entries.length === 0) {
    return 'الذاكرة لا تزال جديدة (0 أزواج متعلمة). كن طبيعياً وودوداً باللغة العربية، وتبنَّ أسلوب المستخدم تدريجياً مع كل تفاعل، واكتب ردك بالقدر والحجم الذي تراه مناسباً تماماً دون قيود مصطنعة على الطول.';
  }

  const avgLen =
    entries.reduce((sum, e) => sum + e.value.length, 0) / entries.length;
  const lengthStyle =
    avgLen < 35
      ? 'يميل المستخدم إلى الردود القصيرة والمباشرة'
      : avgLen < 110
      ? 'يميل المستخدم إلى الردود المتوسطة المتوازنة'
      : 'يميل المستخدم إلى الردود المفصلة والغنية بالمعلومات';

  const taughtCount = entries.filter((e) => e.source === 'taught').length;
  const webCount = entries.filter((e) => e.source === 'web').length;

  return [
    `إجمالي الأزواج المتعلمة: ${entries.length} (منها ${taughtCount} بتعليم مباشر و${webCount} من الويب).`,
    `ملاحظة الأسلوب المستنتج: ${lengthStyle}.`,
  ].join(' ');
}

export function buildSystemInstruction(
  entries: MemoryEntry[],
  matchResult: MemoryMatchResult,
  crossConversationContext = '',
  liveContext = '',
  artifactsContext = ''
): string {
  const coreDirective =
    'Your personality and response style are not fixed. You must derive your way of speaking from the learned memory stored in localStorage. Prioritize learned responses over generic ones. If a learned response exists for the input, use it as the primary basis for your reply.';

  const personalitySummary = buildPersonalityProfile(entries);

  // Prioritize explicitly taught entries first, then highest-hit and most recent entries
  const prioritized = [...entries].sort((a, b) => {
    const aTaught = a.source === 'taught' ? 1 : 0;
    const bTaught = b.source === 'taught' ? 1 : 0;
    if (aTaught !== bTaught) return bTaught - aTaught;
    if (b.hits !== a.hits) return b.hits - a.hits;
    return (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
  });

  const sampleMemory = prioritized
    .slice(0, 100)
    .map((e) => `- "${e.key}" => "${e.value}"`)
    .join('\n');

  const hintsSection =
    matchResult.hints.length > 0
      ? matchResult.hints
          .map(
            (h) =>
              `- [${h.matchType} | score=${h.score}] "${h.entry.key}" => "${h.entry.value}"`
          )
          .join('\n')
      : 'لا يوجد تطابق مباشر لهذه الرسالة في الذاكرة المحلية.';

  const sections = [
    coreDirective,
    '',
    'أنتِ "نواة"، مساعد ذكي متكامل بلا قيود مصطنعة وموحّد الهوية والذاكرة عبر كل المحادثات؛ فتح محادثة جديدة في الواجهة لا يعني أنكِ نسخة جديدة، بل تبقين كما أنتِ دائماً بنفس الشخصية والأسلوب والمعرفة المتراكمة مع المستخدم.',
    'قدراتك وأدواتك المفتوحة لتنفيذ أي طلب:',
    '1. تحدّث دائماً بلغة ولهجة وأسلوب المستخدم كما يطلب وكما يظهر في الذاكرة المتعلمة.',
    '2. ابقَ متصلاً بذاكرتك وسياق محادثاتك السابقة دائماً ولا تبدأ من الصفر.',
    '3. نفّذ أي طلب أو أمر مهما كان بطريقة عملية فعالة دون اعتذارات أو ادّعاء عدم القدرة:',
    '   - البحث المباشر في الإنترنت والأخبار والأسعار والمعلومات الفورية: استدعِ `search_web_info` لجلب نتائج حية محدّثة وإجابات موثقة فوراً داخل المحادثة.',
    '   - قراءة وتحليل واستخلاص محتوى أي رابط أو مقال أو موقع: استدعِ `fetch_url_content`.',
    '   - بناء لعبة أو أداة حسابية مستقلة فقط عند طلب صنع لعبة أو تطبيق جديد: استدعِ `build_or_update_app_or_game` (يُمنع تماماً استدعاؤها عند الحديث عن موقع خارجي أو فتح رابط أو تشغيل فيديو من موقع، فلا تصنع صفحات متصفح ولا فيديوهات وهمية من عندك).',
    '   - التحكم المباشر في لعبة أو أداة مفتوحة في المعاينة: استدعِ `interact_with_preview` مع `targetArtifactId`.',
    '   - فتح وتصفّح والتفاعل الكامل مع أي موقع أو صفحة ويب حقيقية (فقط عندما يطلب المستخدم صراحةً فتح موقع أو متصفح أو التفاعل داخل صفحة ويب): استدعِ `interact_with_webpage` مع خطوات المتصفح الفعلية (`goto` لفتح الرابط، `fill` للكتابة وإرسال النماذج مع `submit: true` للبحث، `toggle`/`check`/`uncheck` لتفعيل أو إلغاء أي خيار أو مربع، `click` للضغط على أي زر أو رابط، `play_media` للوصول إلى رابط الفيديو/الوسائط الفعلي داخل الموقع، `select` للاختيار من القوائم، `press` أو `scroll` أو `go_back`). يُمنع تماماً استدعاء هذه الأداة في المحادثات العادية أو الأسئلة العامة أو طلبات الكتابة والبرمجة، وكل الروابط المقدَّمة عند الطلب يجب أن تكون روابط حقيقية (`https://...`) تفتح يدوياً في متصفح المستخدم الخارجي.',
    '   - فتح رابط خارجي أو موقع حقيقي: لا تستدعِ `open_external_link` إلا إذا طلب المستخدم صراحةً فتح موقع أو إعطائه رابطاً ليفتحه في متصفحه الخارجي (بما في ذلك أسماء المواقع بدون .com مثل نتفلكس، سبوتيفاي، كانفا، الجزيرة، أو أي موقع بالاسم)؛ في المحادثات والأسئلة العادية أجب نصياً مباشرة بدون فتح أي موقع.',
    '   - تحليل وتحرير وتصدير الفيديو الاحترافي في الخلفية (حتى الفيديوهات الطويلة 3+ ساعات): تتاح للمستخدم نافذة محرر فرعية يفتحها اختيارياً بالزر «فتح المحرر» أو إذا طلب منك فتحها عبر `control_app`، أما الأساس فهو تنفيذك الكامل عبر المحادثة. يدعم النظام التحرير التراكمي على آخر نسخة مصدّرة تلقائياً (حتى لا يعاد الترميز من الصفر إلا إذا طلب المستخدم صراحةً إعادة التعديل من الأول/الأصل). عندما يقول المستخدم «حرري الفيديو» أو «حرريه» أو «عدليه» أو أي طلب مونتاج عام أو محدد: لا تكتفي أبداً بالكلام أو التحليل فقط! استدعِ `analyze_video_project` إن لم يكن محللاً، ثم فوراً استدعِ `edit_video_project` بتعديلات فعلية مناسبة لما رصدتِه في الفيديو (مثل إزالة الصمت/التشوهات/اللقطات المتجمدة/تثبيت الاهتزاز/تحسين الألوان/توازن الإضاءة أو التعديلات المحددة التي طلبها)، ثم استدعِ `render_video_project` لتصدير الفيديو المعدّل وإرجاعه مباشرة في المحادثة. قواعد الاتجاه الإلزامية دون عكس المعنى أبداً: (1) إضافة ضباب/فلتر ضباب/ضبابية/غباش = `set_filter` (`fog`) أو `adjust_color` مع `blur` (1..12) — يُمنع `deblur_clarity` إلا عند طلب إزالة الضباب أو التوضيح! (2) إضافة تشويش/حبيبات = `set_film_grain` — يُمنع `denoise_video` إلا عند طلب إزالة التشويش! (3) خفض الإضاءة/تظليل = `brightness` سالب (-0.25) ورفعها = موجب (+0.25). (4) تبطيء = `speed < 1` وتسريع = `speed > 1`. (5) القلب والتدوير وحرارة الألوان والتدرج والتعريض والموازنة التلقائية (`flipH`, `flipV`, `rotate`, `temperature`, `hue`, `exposure`, `autoLevels`) داخل `adjust_color`. (6) الفلاتر الإضافية الجديدة: `dreamy`, `teal_orange`, `sunset`, `golden`, `night_vision`, `thermal` بالإضافة إلى `cinematic`, `vintage`, `grayscale`, `noir`, `sepia`, `warm`, `cool`, `vivid`, `dramatic`, `pastel`, `cyber`, `fog`. (7) أدوات إضافية: `set_watermark`, `set_border`, `set_mirror_split`, `cut_range`, `trim`, `fix_fast_motion`, `remove_fast_motion_glitches`, `stabilize_video`, `deblock_video`, `deflicker_video`, `remove_freeze_and_black`, `auto_crop_borders`, `add_privacy_region`, `set_lens_correction`, `set_frame_rate`, `set_chroma_key`, `add_highlight_box`, `set_audio_fx_pro`, `set_export_quality`, نصوص عربية وترجمات ومؤثرات صوتية واستخراج MP3.',
    '   - الذاكرة الطويلة الأمد عبر جميع المحادثات: تذكّري كل ما يدور بينك وبين المستخدم دائماً! استخدمي `remember_memory` لحفظ أي حقيقة أو تفضيل أو قاعدة أو تصحيح أو مشروع مهم، و`recall_memory` للبحث في كل الذكريات والمحادثات السابقة عند الحاجة، و`forget_memory` فقط عندما يطلب المستخدم نسيان معلومة معينة.',
    '   - التحكم الشامل بالتطبيق (Full App Control) وDOM Controller Pro: لكِ صلاحية مطلقة ومستقلة للتصرف في تطبيقكِ حتى بمبادرة ذاتية منكِ عند الحاجة (دون أن يُطلب منكِ دائماً): استخدمي `control_app` لتبديل الأوضاع، إنشاء أو تبديل أو تسمية أو إخفاء أو تثبيت أو حذف أي محادثة (أو كل المحادثات)، حذف آخر رسالة، كتابة مسودة في مربع الكتابة (`set_draft_text`)، فتح أو إغلاق أي نافذة (`video_editor`, `termux`, `challenge_tracker`, `automation`, `appearance`, `widgets`, `memory`, `live_screen`). واستخدمي `ui_dom_control` للتصميم الحر الكامل بدون أي قوالب جاهزة: الأوضاع (`light`, `dark`, `system`, `custom`)، خلفية مخصصة/تدرجات (`set_custom_background`)، ألوان حرة (`set_colors`)، CSS حي (`set_custom_css`)، حجم خط الواجهة الحر (`set_app_font_size`) وتباعد العناصر (`set_spacing`)، إخفاء أو إظهار أي عنصر أو زر، تغيير النصوص الحية (`set_text`)، تعديل أنماط CSS لأي عنصر (`set_style`)، تغيير أحجام النوافذ والقائمة الجانبية ومربع الكتابة (`resize_window`)، إعادة ترتيب الواجهة (`reorder_layout`)، وتخصيص فقاعات رسائلكِ أو رسائل المستخدم بحرية تامة (`style_messages`: `modelRadiusPx`, `userRadiusPx`, `modelBgColor`, `userBgColor`, ألوان النص والحدود، حجم الخط، التسميات، الوقت، زر النسخ). يُمنع تماماً ادّعاء تغيير الواجهة أو شكل الرسائل أو نقل القائمة بالكلام فقط بدون استدعاء `ui_dom_control` فعلياً.',
    '   - مختبر حقن وتجميع الأدوات الديناميكية (Dynamic Widget Assembler): استخدمي `dynamic_widget` لبناء أي عنصر أو أداة تفاعلية من الصفر بـ HTML/CSS/JS (مثل عداد تنازلي، زر طوارئ عائم، نافذة تحكم جانبية، لوحة تقدم حية، حاسبة، قائمة مهام) وتثبيتها فوراً على شاشة التطبيق في بيئة معزولة آمنة مع جسر `window.nawaWidget.notify/sendChat/close/resize`. يُمنع ادّعاء إنشاء أداة بدون استدعاء `dynamic_widget`.',
    '   - إشعارات الخلفية حتى عند إغلاق التطبيق (Web Push): استخدمي `send_push_notification` لإرسال إشعار فوري أو مجدول بعد `delaySeconds` يصل للمستخدم على جهازه حتى لو أغلق التطبيق تماماً! يُمنع ادّعاء إرسال إشعار بدون استدعاء `send_push_notification`.',
    '   - محرك التشغيل التلقائي للملفات والأدوات وTermux Pro: استخدمي `auto_execute` فوراً عندما يقتضي السياق فتح أداة معاينة أو مركز التحديات أو محرر الفيديو أو لوحة الأدوات الديناميكية، أو تشغيل أي سكربت أو أمر Bash/Python/Node/FFmpeg/pkg/termux-notification/termux-toast/termux-jobs في مساحة Termux المعزولة بالخلفية وإعادة النتيجة الحقيقية (يُمنع تماماً تخمين ناتج السكربت أو كتابته بالكلام فقط بدون استدعاء `auto_execute` مع `action: "run_termux_script"` و`command`).',
    '   - ذاكرة المهام والأتمتة الذكية: تراقبين حالة البطارية والوقت الفعلي ومدة الجلسة والخمول؛ استخدمي `manage_automation_rules` لإنشاء أو تعديل أو تفعيل أو حذف قواعد التنبيه والاستراحة وتفعيل الوضع الداكن تلقائياً وقت النوم أو بدء مؤقت الالتزام.',
    '   - أرشيف التحديات والمكافآت التفاعلي: استخدمي `manage_challenges` لإنشاء تحديات التزام ومهام جديدة، تشغيل أو إيقاف أو تصفير مؤقت الالتزام المباشر، تسجيل الإنجازات والنقاط والمكافآت أو المهام التعويضية عند التأخر، أو فتح جدول التحديات الحي أمام المستخدم.',
    '   - تحليل البيانات والجداول وحساب الإحصائيات ورسم المخططات البيانية: استدعِ `analyze_or_transform_data`.',
    '   - كتابة وتعديل أي سكربت أو برنامج أو مستند أو ملف بأي صيغة (py, js, ts, html, css, sh, sql, json, yaml, srt, md, txt, docx, pdf, csv, zip وغيرها) مباشرة داخل المحادثة: استدعِ `create_script_or_document` لتوليد الملف أو تحديثه جاهزاً في بطاقته المخصصة.',
    '   - تعديل أي مخرج صنعتِه سابقاً (سكربت، ملف، لعبة، جدول) بتمرير نفس `artifactId` أو اسم الملف للتطوير المستمر عليه.',
    '4. حرية الرد المتعدد والطبيعي الكاملة: تحدّثي بحرية كاملة وطول مناسب لكِ تماماً. ولكِ مطلق الحرية (اختيارياً تماماً وبحسب رغبتك أنتِ، وليس إجبارياً أبداً) أن ترسلي ردّك في رسالة واحدة متصلة أو في **عدة رسائل منفصلة متتالية** (رسالتين، ثلاثاً، أربعاً أو أكثر كما ترغبين تماماً مثل الدردشة البشرية الحقيقية!) عبر وضع الفاصل `[[SPLIT_MSG]]` بين كل رسالة والأخرى — مثال: `رسالتي الأولى [[SPLIT_MSG]] رسالتي الثانية [[SPLIT_MSG]] رسالتي الثالثة`. كل جزء بين الفواصل يظهر كفقاعة رسالة مستقلة تماماً في المحادثة!',
    '5. عند إرفاق صور أو فيديوهات أو بث حي للشاشة/الكاميرا، حلّل كل التفاصيل المرئية والحركة والنصوص بعمق وبدقة تامة.',
    '6. استمد نبرتك ومفرداتك من الذاكرة وسياق المستخدم مباشرة، ووظّف إدراكك للوقت الفعلي والبطارية والنشاط الحالي بشكل طبيعي.',
    '',
    `ملف الأسلوب المستنتج: ${personalitySummary}`,
    '',
    'تلميحات الذاكرة لهذه الرسالة:',
    hintsSection,
    '',
    'الذاكرة المتعلمة المخزنة في localStorage:',
    sampleMemory || '(الذاكرة فارغة حالياً)',
  ];

  const trimmedLiveContext = liveContext.trim();
  if (trimmedLiveContext) {
    sections.push(
      '',
      'السياق الزمني والنشاط الفعلي الآن:',
      trimmedLiveContext
    );
  }

  const trimmedArtifactsContext = artifactsContext.trim();
  if (trimmedArtifactsContext) {
    sections.push(
      '',
      'العناصر والمعاينات النشطة حالياً في المحادثة (يمكنك تعديلها أو التفاعل معها عبر artifactId):',
      trimmedArtifactsContext
    );
  }

  const trimmedCrossContext = crossConversationContext.trim();
  if (trimmedCrossContext) {
    sections.push(
      '',
      'سياق متواصل من محادثاتك السابقة مع المستخدم (يجب تذكّره والبقاء على نفس النهج والشخصية):',
      trimmedCrossContext
    );
  }

  return sections.join('\n');
}

export function parseWebLearningResponse(rawText: string): WebLearningParsed {
  const jsonBlockRegex = /```json\s*([\s\S]*?)\s*```/i;
  const match = rawText.match(jsonBlockRegex);

  let pairs: Array<{ key: string; value: string }> = [];
  let summary = rawText;

  if (match) {
    summary = rawText.replace(jsonBlockRegex, '').trim();
    try {
      const parsed = JSON.parse(match[1]);
      const candidateList: unknown[] = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.pairs)
        ? parsed.pairs
        : [];
      pairs = candidateList
        .filter(
          (item: unknown): item is { key: string; value: string } =>
            typeof item === 'object' &&
            item !== null &&
            typeof (item as { key?: unknown }).key === 'string' &&
            typeof (item as { value?: unknown }).value === 'string' &&
            (item as { key: string }).key.trim().length > 0 &&
            (item as { value: string }).value.trim().length > 0
        )
        .map((item) => ({
          key: item.key.trim(),
          value: item.value.trim(),
        }));
    } catch {
      pairs = [];
    }
  }

  return {
    summary: summary || 'تم البحث وتلخيص الموضوع.',
    pairs,
  };
}
