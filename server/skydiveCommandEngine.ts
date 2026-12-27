/**
 * New Skydive Architecture (v2):
 *  System 1: Structured Screen-Map Index (semantic UI element table, zero screenshots/vision)
 *  System 2: Literal Command Plan Compiler & Validator (zero coordinate tapping, zero improvisation)
 *
 * Guarantees Nawa in Skydive executes ONLY what the user explicitly commanded,
 * targeting verified element IDs (E1, E2, ...) via native Android Accessibility actions.
 */

export type ScreenElementKind =
  | 'button'
  | 'input'
  | 'switch'
  | 'tab'
  | 'link'
  | 'item'
  | 'text';

export interface ScreenMapElement {
  id: string;
  kind: ScreenElementKind;
  label: string;
  text?: string;
  desc?: string;
  hint?: string;
  resourceId?: string;
  className?: string;
  clickable?: boolean;
  longClickable?: boolean;
  editable?: boolean;
  scrollable?: boolean;
  checked?: boolean;
  focused?: boolean;
  enabled?: boolean;
}

export interface ScreenMap {
  appPackage: string;
  appLabel: string;
  screenHash?: string;
  elementCount: number;
  elements: ScreenMapElement[];
  hasEditableField?: boolean;
  focusedElementId?: string | null;
}

export interface InstalledAppEntry {
  label: string;
  packageName: string;
}

export type SystemActionName =
  | 'back'
  | 'home'
  | 'recents'
  | 'lock'
  | 'settings'
  | 'quick_settings'
  | 'app_drawer';

export type SkydivePlanStep =
  | { op: 'PRESS_NODE'; targetId: string; label: string }
  | { op: 'LONG_PRESS_NODE'; targetId: string; label: string }
  | { op: 'SET_TEXT'; targetId: string; text: string }
  | { op: 'SCROLL_DIR'; direction: 'down' | 'up' | 'left' | 'right' }
  | { op: 'OPEN_APP'; packageName: string; label: string }
  | { op: 'SYSTEM_ACTION'; name: SystemActionName }
  | { op: 'NO_OP'; reason: string };

export type SkydiveCompileStatus =
  | 'ready'
  | 'no_op'
  | 'ambiguous'
  | 'not_found'
  | 'needs_ai_plan';

export interface SkydivePlanResult {
  status: SkydiveCompileStatus;
  reply: string;
  plan: SkydivePlanStep[];
  remainingClauses: string[];
  candidates?: string[];
  blockedReason?: string;
}

export function normalizeSkydiveText(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF\u00A0]/g, ' ')
    .replace(/["'«»“”‘’]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[\u064B-\u0652]/g, '')
    .replace(/[^\p{L}\p{N}\s._:-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripLeadingDefinite(raw: string): string {
  return raw
    .replace(/^(?:زر|ايقونه|خيار|قائمه|تبويب|عنصر|كلمه|رابط|تطبيق|برنامج|لعبه|الزر|الايقونه|الخيار|التطبيق|البرنامج|اللعبه)\s+/i, '')
    .replace(/^ال(?=\S{2,})/, '')
    .trim();
}

export function sanitizeScreenMap(raw: unknown): ScreenMap {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawElements = Array.isArray(src.elements) ? src.elements : [];
  const elements: ScreenMapElement[] = [];
  const seenIds = new Set<string>();

  for (let i = 0; i < rawElements.length && elements.length < 120; i += 1) {
    const item = rawElements[i];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const rawId = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim().toUpperCase() : `E${elements.length + 1}`;
    if (!/^E\d{1,4}$/.test(rawId) || seenIds.has(rawId)) continue;
    seenIds.add(rawId);

    const text = typeof obj.text === 'string' ? obj.text.trim().slice(0, 100) : '';
    const desc = typeof obj.desc === 'string' ? obj.desc.trim().slice(0, 100) : '';
    const hint = typeof obj.hint === 'string' ? obj.hint.trim().slice(0, 60) : '';
    const resourceId = typeof obj.resourceId === 'string' ? obj.resourceId.trim().slice(0, 60) : '';
    const className = typeof obj.className === 'string' ? obj.className.trim().slice(0, 40) : '';
    const label = (typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim() : text || desc || hint || resourceId || className).slice(0, 100);

    const rawKind = typeof obj.kind === 'string' ? obj.kind.trim().toLowerCase() : '';
    const kind: ScreenElementKind =
      rawKind === 'button' ||
      rawKind === 'input' ||
      rawKind === 'switch' ||
      rawKind === 'tab' ||
      rawKind === 'link' ||
      rawKind === 'item' ||
      rawKind === 'text'
        ? rawKind
        : obj.editable === true
        ? 'input'
        : obj.clickable === true
        ? 'button'
        : 'text';

    elements.push({
      id: rawId,
      kind,
      label,
      ...(text ? { text } : {}),
      ...(desc ? { desc } : {}),
      ...(hint ? { hint } : {}),
      ...(resourceId ? { resourceId } : {}),
      ...(className ? { className } : {}),
      ...(obj.clickable === true ? { clickable: true } : {}),
      ...(obj.longClickable === true ? { longClickable: true } : {}),
      ...(obj.editable === true ? { editable: true } : {}),
      ...(obj.scrollable === true ? { scrollable: true } : {}),
      ...(obj.checked === true ? { checked: true } : {}),
      ...(obj.focused === true ? { focused: true } : {}),
      enabled: obj.enabled !== false,
    });
  }

  const focusedEl = elements.find((e) => e.focused && e.editable) || elements.find((e) => e.focused) || null;
  return {
    appPackage: typeof src.appPackage === 'string' ? src.appPackage.trim().slice(0, 120) : '',
    appLabel: typeof src.appLabel === 'string' ? src.appLabel.trim().slice(0, 80) : '',
    screenHash: typeof src.screenHash === 'string' ? src.screenHash.trim().slice(0, 80) : undefined,
    elementCount: elements.length,
    elements,
    hasEditableField: elements.some((e) => e.editable === true),
    focusedElementId:
      typeof src.focusedElementId === 'string' && seenIds.has(src.focusedElementId)
        ? src.focusedElementId
        : focusedEl?.id || null,
  };
}

export function sanitizeInstalledApps(raw: unknown): InstalledAppEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: InstalledAppEntry[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const pkg = typeof obj.packageName === 'string' ? obj.packageName.trim().slice(0, 140) : '';
    const label = typeof obj.label === 'string' ? obj.label.trim().slice(0, 60) : pkg;
    if (!pkg || seen.has(pkg)) continue;
    seen.add(pkg);
    out.push({ label, packageName: pkg });
    if (out.length >= 120) break;
  }
  return out;
}

export function isNonActionOrNegatedCommand(rawPrompt: string): boolean {
  const trimmed = String(rawPrompt || '').trim();
  const p = normalizeSkydiveText(trimmed);
  if (!p) return true;

  if (/^(?:توقف|توقفي|قف|قفي|اقف|وقف|وقفي|خلاص|بس|الغاء|الغي|لا\s+تعمل\s+شيء|لا\s+تسوي\s+شي|stop|cancel|halt)$/i.test(p)) {
    return true;
  }

  if (
    /^(?:لا|مش|مو|ما|بدون|ممنوع)\s+(?:تضغط|تضغطي|تدوس|تدوسي|تنقر|تنقري|تكبس|تكبسي|تفتح|تفتحي|تشغل|تشغلي|تبحث|تبحثي|تدور|تدوري|تنزل|تنزلي|تطلع|تطلعي|تمرر|تمرري|تسحب|تسحبي|تكتب|تكتبي|ترسل|ترسلي|تحذف|تحذفي|تثبت|تثبتي|تحدث|تحدثي|تقفل|تقفلي|ترجع|ترجعي|تسوي|تعمل|تروح|تروحي)/i.test(
      p
    ) ||
    /^(?:do\s+not|don't|dont|never)\s+(?:tap|click|press|open|launch|search|scroll|swipe|type|send|delete|install|update|lock)/i.test(
      trimmed
    )
  ) {
    return true;
  }

  const hasQuestionCue =
    /[؟?]/.test(trimmed) ||
    /^(?:ما\s+هو|ما\s+هي|ماذا|وش\b|ايش|ليش|لماذا|كيف|هل\s+|اشرح|وضح|what\s+is|why\s+|how\s+|explain\s+)/i.test(p);
  const hasImperative =
    /(?:^|\s)(?:اضغط|اضغطي|دوس|دوسي|انقر|انقري|اكبس|اكبسي|افتح|افتحي|شغل|شغلي|انزل|انزلي|اطلع|اطلعي|مرر|مرري|اسحب|اسحبي|اكتب|اكتبي|ارجع|ارجعي|اقفل|اقفلي|tap|click|press|open|launch|scroll|swipe|type)(?:\s|$)/i.test(
      p
    );
  if (hasQuestionCue && !hasImperative) {
    return true;
  }

  return false;
}

/**
 * Splits a multi-clause command strictly on explicit user sequence connectors.
 * Never invents hidden clauses.
 */
export function splitExplicitLiteralClauses(rawPrompt: string): string[] {
  const clean = String(rawPrompt || '').trim();
  if (!clean) return [];
  const parts = clean
    .split(/\s+(?:ثم|وبعدين|وبعدها|بعد\s+ذلك|بعدين|بعدها|then|and\s+then|after\s+that)\s+/i)
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length > 1) return parts;

  // Handle Arabic attached "و" only right before an explicit imperative verb
  const waParts = clean
    .split(
      /\s+و(?=(?:اضغط|اضغطي|دوس|دوسي|انقر|انقري|اكبس|اكبسي|اكتب|اكتبي|افتح|افتحي|شغل|شغلي|انزل|انزلي|اطلع|اطلعي|مرر|مرري|اسحب|اسحبي|ارجع|ارجعي|اقفل|اقفلي)\b)/i
    )
    .map((s) => s.trim())
    .filter(Boolean);
  return waParts.length > 1 ? waParts : [clean];
}

const APP_ALIAS_KEYWORDS: Record<string, string[]> = {
  youtube: ['يوتيوب', 'اليوتيوب', 'youtube', 'yt'],
  whatsapp: ['واتساب', 'الواتساب', 'واتس', 'whatsapp'],
  telegram: ['تيليجرام', 'تليجرام', 'تلجرام', 'التليجرام', 'telegram'],
  instagram: ['انستقرام', 'انستغرام', 'انستا', 'instagram'],
  tiktok: ['تيك توك', 'تيكتوك', 'tiktok'],
  facebook: ['فيسبوك', 'فيس بوك', 'facebook'],
  snapchat: ['سناب', 'سناب شات', 'snapchat'],
  twitter: ['تويتر', 'اكس', 'twitter', 'x'],
  discord: ['ديسكورد', 'discord'],
  spotify: ['سبوتيفاي', 'spotify'],
  netflix: ['نتفلكس', 'netflix'],
  playstore: ['متجر بلاي', 'بلاي ستور', 'بلاي سطور', 'جوجل بلاي', 'play store'],
  chrome: ['كروم', 'جوجل كروم', 'chrome'],
  maps: ['خرائط', 'خرائط جوجل', 'maps'],
  gmail: ['جيميل', 'gmail'],
  capcut: ['كاب كات', 'كابكات', 'capcut'],
  github: ['جيت هب', 'جيتهب', 'github'],
  pubg: ['ببجي', 'pubg'],
  roblox: ['روبلوكس', 'roblox'],
  minecraft: ['ماين كرافت', 'ماينكرافت', 'minecraft'],
};

function findMatchingInstalledApp(
  targetRaw: string,
  installedApps: InstalledAppEntry[]
): { kind: 'exact'; app: InstalledAppEntry } | { kind: 'ambiguous'; apps: InstalledAppEntry[] } | { kind: 'none' } {
  const q = normalizeSkydiveText(stripLeadingDefinite(targetRaw));
  const qFull = normalizeSkydiveText(targetRaw);
  if (!q && !qFull) return { kind: 'none' };

  const exactMatches = installedApps.filter((a) => {
    const ln = normalizeSkydiveText(a.label);
    const lnBare = normalizeSkydiveText(stripLeadingDefinite(a.label));
    return ln === qFull || ln === q || lnBare === q || a.packageName.toLowerCase() === qFull;
  });
  if (exactMatches.length === 1) return { kind: 'exact', app: exactMatches[0] };
  if (exactMatches.length > 1) return { kind: 'ambiguous', apps: exactMatches.slice(0, 4) };

  // Known Arabic/English alias matched strictly to an actually installed package
  for (const [pkgKey, aliases] of Object.entries(APP_ALIAS_KEYWORDS)) {
    if (aliases.some((alias) => alias === qFull || alias === q)) {
      const aliasHits = installedApps.filter((a) => a.packageName.toLowerCase().includes(pkgKey));
      if (aliasHits.length === 1) return { kind: 'exact', app: aliasHits[0] };
      if (aliasHits.length > 1) return { kind: 'ambiguous', apps: aliasHits.slice(0, 4) };
    }
  }

  // Substring match only if unambiguous
  if (q.length >= 3) {
    const partial = installedApps.filter((a) => {
      const ln = normalizeSkydiveText(a.label);
      return ln.includes(q) || a.packageName.toLowerCase().includes(q);
    });
    if (partial.length === 1) return { kind: 'exact', app: partial[0] };
    if (partial.length > 1) return { kind: 'ambiguous', apps: partial.slice(0, 4) };
  }

  return { kind: 'none' };
}

function findMatchingScreenElements(
  targetRaw: string,
  screenMap: ScreenMap,
  requireLongClickable = false
): ScreenMapElement[] {
  const cleanTarget = normalizeSkydiveText(targetRaw);
  const bareTarget = normalizeSkydiveText(stripLeadingDefinite(targetRaw));
  if (!cleanTarget && !bareTarget) return [];

  // Allow direct element ID reference (e.g. "اضغط E3" or "#3")
  const idMatch = String(targetRaw || '').trim().match(/^#?E?(\d{1,4})$/i);
  if (idMatch) {
    const wantedId = `E${idMatch[1]}`;
    const hit = screenMap.elements.find((e) => e.id.toUpperCase() === wantedId);
    return hit ? [hit] : [];
  }

  const pool = requireLongClickable
    ? screenMap.elements.filter((e) => e.enabled !== false)
    : screenMap.elements.filter((e) => e.enabled !== false);

  const labelCandidates = (e: ScreenMapElement): string[] =>
    [e.label, e.text, e.desc, e.hint]
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .map((v) => normalizeSkydiveText(v));

  const exact = pool.filter((e) => {
    const labels = labelCandidates(e);
    return labels.some(
      (l) =>
        l === cleanTarget ||
        l === bareTarget ||
        normalizeSkydiveText(stripLeadingDefinite(l)) === bareTarget
    );
  });
  if (exact.length > 0) {
    // Prefer clickable items when an exact text matches both a label and its clickable button
    const clickableExact = exact.filter((e) => e.clickable || e.editable || e.kind === 'button' || e.kind === 'tab' || e.kind === 'switch');
    return clickableExact.length > 0 ? clickableExact : exact;
  }

  // Fallback substring ONLY when target is descriptive enough (>= 2 chars)
  if (bareTarget.length >= 2) {
    const contains = pool.filter((e) =>
      labelCandidates(e).some((l) => l.includes(bareTarget))
    );
    if (contains.length > 0) {
      const clickableContains = contains.filter((e) => e.clickable || e.editable || e.kind === 'button' || e.kind === 'tab' || e.kind === 'switch');
      return clickableContains.length > 0 ? clickableContains : contains;
    }
  }

  return [];
}

function compileSingleClause(
  clause: string,
  screenMap: ScreenMap,
  installedApps: InstalledAppEntry[]
): SkydivePlanResult {
  const trimmed = clause.trim();
  const p = normalizeSkydiveText(trimmed);

  if (isNonActionOrNegatedCommand(trimmed)) {
    return {
      status: 'no_op',
      reply: 'حاضر، لم أنفّذ أي إجراء.',
      plan: [{ op: 'NO_OP', reason: 'negated_or_non_action' }],
      remainingClauses: [],
      blockedReason: 'negated_or_non_action',
    };
  }

  // 1. Exact system actions
  if (/^(?:رجوع|ارجع|ارجعي|للخلف|back|go\s+back)$/i.test(p)) {
    return {
      status: 'ready',
      reply: 'أنفّذ الرجوع للخلف.',
      plan: [{ op: 'SYSTEM_ACTION', name: 'back' }],
      remainingClauses: [],
    };
  }
  if (/^(?:الرئيسيه|الشاشه\s+الرئيسيه|الهوم|home|go\s+home)$/i.test(p)) {
    return {
      status: 'ready',
      reply: 'أنتقل إلى الشاشة الرئيسية.',
      plan: [{ op: 'SYSTEM_ACTION', name: 'home' }],
      remainingClauses: [],
    };
  }
  if (/^(?:التطبيقات\s+المفتوحه|الحديثه|المهام|recents)$/i.test(p)) {
    return {
      status: 'ready',
      reply: 'أفتح التطبيقات المفتوحة.',
      plan: [{ op: 'SYSTEM_ACTION', name: 'recents' }],
      remainingClauses: [],
    };
  }
  if (/^(?:اقفل|اقفلي|قفل)\s+(?:ال)?شاشه$|^lock\s+screen$/i.test(p)) {
    return {
      status: 'ready',
      reply: 'أقفل الشاشة الآن.',
      plan: [{ op: 'SYSTEM_ACTION', name: 'lock' }],
      remainingClauses: [],
    };
  }
  if (/^(?:(?:افتح|افتحي|open)\s+)?(?:ال)?(?:اعدادات|ضبط|settings)$/i.test(p)) {
    return {
      status: 'ready',
      reply: 'أفتح الإعدادات.',
      plan: [{ op: 'SYSTEM_ACTION', name: 'settings' }],
      remainingClauses: [],
    };
  }
  if (/^(?:(?:افتح|افتحي|open)\s+)?(?:الضبط\s+السريع|الاختصارات|quick\s+settings)$/i.test(p)) {
    return {
      status: 'ready',
      reply: 'أفتح الضبط السريع.',
      plan: [{ op: 'SYSTEM_ACTION', name: 'quick_settings' }],
      remainingClauses: [],
    };
  }
  if (/^(?:(?:افتح|افتحي|open)\s+)?(?:درج\s+التطبيقات|قائمه\s+التطبيقات|كل\s+التطبيقات|app\s+drawer|all\s+apps)$/i.test(p)) {
    return {
      status: 'ready',
      reply: 'أفتح قائمة التطبيقات.',
      plan: [{ op: 'SYSTEM_ACTION', name: 'app_drawer' }],
      remainingClauses: [],
    };
  }

  // 2. Exact single scroll commands
  if (/^(?:(?:انزل|انزلي|مرر|مرري|اسحب|اسحبي)\s*(?:لي\s*)?(?:للاسفل|الاسفل|اسفل|لتحت|تحت)|scroll\s*down|تحت|للاسفل)$/i.test(p)) {
    return {
      status: 'ready',
      reply: 'أمرر للأسفل مرة واحدة.',
      plan: [{ op: 'SCROLL_DIR', direction: 'down' }],
      remainingClauses: [],
    };
  }
  if (/^(?:(?:اطلع|اطلعي|مرر|مرري|اسحب|اسحبي)\s*(?:لي\s*)?(?:للاعلى|الاعلى|اعلى|لفوق|فوق)|scroll\s*up|فوق|للاعلى)$/i.test(p)) {
    return {
      status: 'ready',
      reply: 'أمرر للأعلى مرة واحدة.',
      plan: [{ op: 'SCROLL_DIR', direction: 'up' }],
      remainingClauses: [],
    };
  }
  if (/^(?:(?:مرر|مرري|اسحب|اسحبي|روح|روحي)\s*(?:لي\s*)?(?:لليمين|اليمين|يمين)|scroll\s*right|لليمين|يمين)$/i.test(p)) {
    return {
      status: 'ready',
      reply: 'أمرر لليمين مرة واحدة.',
      plan: [{ op: 'SCROLL_DIR', direction: 'right' }],
      remainingClauses: [],
    };
  }
  if (/^(?:(?:مرر|مرري|اسحب|اسحبي|روح|روحي)\s*(?:لي\s*)?(?:لليسار|اليسار|يسار)|scroll\s*left|لليسار|يسار)$/i.test(p)) {
    return {
      status: 'ready',
      reply: 'أمرر لليسار مرة واحدة.',
      plan: [{ op: 'SCROLL_DIR', direction: 'left' }],
      remainingClauses: [],
    };
  }

  // 3. Explicit text input command: "اكتب <text>" (preserves exact original casing/punctuation!)
  const typeMatch = trimmed.match(/^(?:اكتب|اكتبي|type)\s+(.+)$/i);
  if (typeMatch && typeMatch[1]) {
    const exactText = typeMatch[1].trim();
    const editables = screenMap.elements.filter((e) => e.editable === true && e.enabled !== false);
    if (editables.length === 0) {
      return {
        status: 'not_found',
        reply: 'لا يوجد حقل كتابة ظاهر في خريطة الشاشة الحالية — لم أنفّذ شيئاً.',
        plan: [],
        remainingClauses: [],
      };
    }
    const focusedEditable = editables.find((e) => e.focused === true);
    if (focusedEditable || editables.length === 1) {
      const target = focusedEditable || editables[0];
      return {
        status: 'ready',
        reply: `أكتب «${exactText.slice(0, 40)}» في ${target.id}.`,
        plan: [{ op: 'SET_TEXT', targetId: target.id, text: exactText }],
        remainingClauses: [],
      };
    }
    return {
      status: 'ambiguous',
      reply: `يوجد أكثر من حقل كتابة (${editables.map((e) => `${e.id}: ${e.label}`).slice(0, 4).join('، ')}) — حدد رقم الحقل المطلوب.`,
      plan: [],
      remainingClauses: [],
      candidates: editables.slice(0, 4).map((e) => `${e.id}: ${e.label}`),
    };
  }

  // 4. Explicit long press command: "اضغط مطول على <label>"
  const longPressMatch = trimmed.match(
    /^(?:اضغط|اضغطي|دوس|دوسي|انقر|انقري)\s+(?:ضغطا?\s+)?(?:مطولا?|طويلا?|مطوّلا?)\s+(?:على|علي)?\s*(.+)$|^long\s+press\s+(?:on\s+)?(.+)$/i
  );
  if (longPressMatch) {
    const targetLabel = (longPressMatch[1] || longPressMatch[2] || '').trim();
    const hits = findMatchingScreenElements(targetLabel, screenMap, true);
    if (hits.length === 1) {
      return {
        status: 'ready',
        reply: `أضغط مطولاً على «${hits[0].label}» (${hits[0].id}).`,
        plan: [{ op: 'LONG_PRESS_NODE', targetId: hits[0].id, label: hits[0].label }],
        remainingClauses: [],
      };
    }
    if (hits.length > 1) {
      return {
        status: 'ambiguous',
        reply: `وجدت أكثر من عنصر مطابق لـ «${targetLabel}» (${hits.slice(0, 4).map((h) => `${h.id}: ${h.label}`).join('، ')}) — حدد أياً منها تريد.`,
        plan: [],
        remainingClauses: [],
        candidates: hits.slice(0, 4).map((h) => `${h.id}: ${h.label}`),
      };
    }
    return {
      status: 'not_found',
      reply: `لم أجد «${targetLabel}» في خريطة الشاشة الحالية — لم أضغط شيئاً.`,
      plan: [],
      remainingClauses: [],
    };
  }

  // 5. Explicit press command: "اضغط على <label>" / "دوس <label>" / "tap <label>"
  const pressMatch = trimmed.match(
    /^(?:اضغط|اضغطي|دوس|دوسي|انقر|انقري|اكبس|اكبسي|كليك|tap|click|press)(?:\s+(?:على|علي|on))?\s+(.+)$/i
  );
  if (pressMatch && pressMatch[1]) {
    const targetLabel = pressMatch[1].trim();
    const hits = findMatchingScreenElements(targetLabel, screenMap, false);
    if (hits.length === 1) {
      return {
        status: 'ready',
        reply: `أضغط على «${hits[0].label}» (${hits[0].id}).`,
        plan: [{ op: 'PRESS_NODE', targetId: hits[0].id, label: hits[0].label }],
        remainingClauses: [],
      };
    }
    if (hits.length > 1) {
      return {
        status: 'ambiguous',
        reply: `وجدت أكثر من عنصر مطابق لـ «${targetLabel}» (${hits.slice(0, 4).map((h) => `${h.id}: ${h.label}`).join('، ')}) — حدد أياً منها تريد.`,
        plan: [],
        remainingClauses: [],
        candidates: hits.slice(0, 4).map((h) => `${h.id}: ${h.label}`),
      };
    }
    return {
      status: 'not_found',
      reply: `لم أجد «${targetLabel}» في خريطة الشاشة الحالية — لم أضغط شيئاً.`,
      plan: [],
      remainingClauses: [],
    };
  }

  // 6. Explicit app launch: "افتح <app>" (matches installed apps OR exact element label on screen!)
  const openMatch = trimmed.match(/^(?:افتح|افتحي|شغل|شغلي|open|launch)(?:\s+(?:لي|تطبيق|برنامج|لعبه))?\s+(.+)$/i);
  if (openMatch && openMatch[1]) {
    const targetName = openMatch[1].trim();
    const appHit = findMatchingInstalledApp(targetName, installedApps);
    if (appHit.kind === 'exact') {
      return {
        status: 'ready',
        reply: `أفتح تطبيق «${appHit.app.label}».`,
        plan: [{ op: 'OPEN_APP', packageName: appHit.app.packageName, label: appHit.app.label }],
        remainingClauses: [],
      };
    }
    if (appHit.kind === 'ambiguous') {
      return {
        status: 'ambiguous',
        reply: `وجدت أكثر من تطبيق مطابق (${appHit.apps.map((a) => a.label).join('، ')}) — حدد الاسم الدقيق.`,
        plan: [],
        remainingClauses: [],
        candidates: appHit.apps.map((a) => a.label),
      };
    }
    // Check if the user meant an on-screen element like "افتح القائمة" / "افتح الإعداد"
    const nodeHits = findMatchingScreenElements(targetName, screenMap, false);
    if (nodeHits.length === 1) {
      return {
        status: 'ready',
        reply: `أضغط على «${nodeHits[0].label}» (${nodeHits[0].id}).`,
        plan: [{ op: 'PRESS_NODE', targetId: nodeHits[0].id, label: nodeHits[0].label }],
        remainingClauses: [],
      };
    }
    if (nodeHits.length > 1) {
      return {
        status: 'ambiguous',
        reply: `وجدت أكثر من عنصر مطابق لـ «${targetName}» (${nodeHits.slice(0, 4).map((h) => `${h.id}: ${h.label}`).join('، ')}) — حدد أياً منها تريد.`,
        plan: [],
        remainingClauses: [],
        candidates: nodeHits.slice(0, 4).map((h) => `${h.id}: ${h.label}`),
      };
    }
    return {
      status: 'not_found',
      reply: `لم أجد تطبيقاً أو عنصراً باسم «${targetName}» — لم أنفّذ أي إجراء بديل.`,
      plan: [],
      remainingClauses: [],
    };
  }

  // Otherwise let the text-only structured AI planner map natural phrasing onto valid Screen-Map IDs
  return {
    status: 'needs_ai_plan',
    reply: '',
    plan: [],
    remainingClauses: [],
  };
}

/**
 * Primary literal compiler: handles single and explicit multi-clause commands.
 * If clause 1 is ready and more explicit clauses follow, returns ONLY clause 1's step
 * plus `remainingClauses` so the phone refreshes its Screen-Map before executing clause 2.
 */
export function compileLiteralSkydivePlan(params: {
  message: string;
  screenMap: ScreenMap;
  installedApps: InstalledAppEntry[];
}): SkydivePlanResult {
  const { message, screenMap, installedApps } = params;
  if (isNonActionOrNegatedCommand(message)) {
    return {
      status: 'no_op',
      reply: 'حاضر، لم أنفّذ أي إجراء على الشاشة.',
      plan: [{ op: 'NO_OP', reason: 'negated_or_non_action' }],
      remainingClauses: [],
      blockedReason: 'negated_or_non_action',
    };
  }

  const clauses = splitExplicitLiteralClauses(message);
  if (clauses.length === 0) {
    return {
      status: 'no_op',
      reply: 'أرسل أمراً واضحاً لتنفيذه.',
      plan: [{ op: 'NO_OP', reason: 'empty_prompt' }],
      remainingClauses: [],
    };
  }

  const first = compileSingleClause(clauses[0], screenMap, installedApps);
  if (first.status === 'ready') {
    return {
      ...first,
      remainingClauses: clauses.slice(1),
    };
  }
  return first;
}

/**
 * Hard contract validator for any AI-proposed plan.
 * Rejects coordinates, unknown opcodes, non-existent element IDs, uninstalled apps,
 * unrequested action types, and extra chained steps.
 */
export function validateSkydivePlan(params: {
  message: string;
  screenMap: ScreenMap;
  installedApps: InstalledAppEntry[];
  proposedSteps: unknown;
}): SkydivePlanResult {
  const { message, screenMap, installedApps, proposedSteps } = params;
  if (isNonActionOrNegatedCommand(message)) {
    return {
      status: 'no_op',
      reply: 'حاضر، لم أنفّذ أي إجراء.',
      plan: [{ op: 'NO_OP', reason: 'negated_or_non_action' }],
      remainingClauses: [],
      blockedReason: 'negated_or_non_action',
    };
  }

  if (!Array.isArray(proposedSteps) || proposedSteps.length === 0) {
    return {
      status: 'not_found',
      reply: 'لم أجد إجراءً مطابقاً لما طلبته بالضبط في خريطة الشاشة.',
      plan: [],
      remainingClauses: [],
    };
  }

  const p = normalizeSkydiveText(message);
  const allowsScroll = /(?:انزل|انزلي|اطلع|اطلعي|مرر|مرري|اسحب|اسحبي|تحت|فوق|يمين|يسار|scroll|swipe)/i.test(p);
  const allowsOpenApp = /(?:افتح|افتحي|شغل|شغلي|open|launch)/i.test(p);
  const allowsType = /(?:اكتب|اكتبي|ادخل|type|write)/i.test(p);
  const allowsSystem = /(?:رجوع|ارجع|الرئيسيه|الهوم|المهام|الحديثه|اقفل|قفل|اعدادات|ضبط|درج|قائمه\s+التطبيقات|back|home|recents|lock|settings)/i.test(p);
  const allowsLongPress = /(?:مطول|طويل|مطوّل|long\s+press)/i.test(p);

  const elementById = new Map(screenMap.elements.map((e) => [e.id.toUpperCase(), e]));
  const appByPkg = new Map(installedApps.map((a) => [a.packageName, a]));
  const clauses = splitExplicitLiteralClauses(message);
  const validSteps: SkydivePlanStep[] = [];

  for (const rawStep of proposedSteps) {
    if (!rawStep || typeof rawStep !== 'object') continue;
    const s = rawStep as Record<string, unknown>;
    const op = typeof s.op === 'string' ? s.op.trim().toUpperCase() : '';

    // Never allow synthetic coordinate fields in the new architecture
    if ('x' in s || 'y' in s || 'xNorm' in s || 'yNorm' in s) {
      continue;
    }

    if (op === 'NO_OP') {
      return {
        status: 'no_op',
        reply: typeof s.reason === 'string' && s.reason.trim() ? s.reason.trim().slice(0, 140) : 'لم أنفّذ أي إجراء.',
        plan: [{ op: 'NO_OP', reason: 'model_no_op' }],
        remainingClauses: [],
      };
    }

    if (op === 'PRESS_NODE') {
      const targetId = typeof s.targetId === 'string' ? s.targetId.trim().toUpperCase() : '';
      const node = elementById.get(targetId);
      if (!node || node.enabled === false) continue;
      validSteps.push({ op: 'PRESS_NODE', targetId: node.id, label: node.label });
    } else if (op === 'LONG_PRESS_NODE' && allowsLongPress) {
      const targetId = typeof s.targetId === 'string' ? s.targetId.trim().toUpperCase() : '';
      const node = elementById.get(targetId);
      if (!node || node.enabled === false) continue;
      validSteps.push({ op: 'LONG_PRESS_NODE', targetId: node.id, label: node.label });
    } else if (op === 'SET_TEXT' && allowsType) {
      const targetId = typeof s.targetId === 'string' ? s.targetId.trim().toUpperCase() : '';
      const text = typeof s.text === 'string' ? s.text.slice(0, 500) : '';
      const node = elementById.get(targetId);
      if (!node || !node.editable || !text) continue;
      validSteps.push({ op: 'SET_TEXT', targetId: node.id, text });
    } else if (op === 'SCROLL_DIR' && allowsScroll) {
      const dir = typeof s.direction === 'string' ? s.direction.trim().toLowerCase() : '';
      if (dir === 'down' || dir === 'up' || dir === 'left' || dir === 'right') {
        validSteps.push({ op: 'SCROLL_DIR', direction: dir });
      }
    } else if (op === 'OPEN_APP' && allowsOpenApp) {
      const pkg = typeof s.packageName === 'string' ? s.packageName.trim() : '';
      const app = appByPkg.get(pkg);
      if (!app) continue;
      validSteps.push({ op: 'OPEN_APP', packageName: app.packageName, label: app.label });
    } else if (op === 'SYSTEM_ACTION' && allowsSystem) {
      const name = typeof s.name === 'string' ? s.name.trim().toLowerCase() : '';
      if (
        name === 'back' ||
        name === 'home' ||
        name === 'recents' ||
        name === 'lock' ||
        name === 'settings' ||
        name === 'quick_settings' ||
        name === 'app_drawer'
      ) {
        validSteps.push({ op: 'SYSTEM_ACTION', name });
      }
    }

    // Strict single-step cap per server response (remaining clauses execute after fresh Screen-Map capture)
    if (validSteps.length >= 1) break;
  }

  if (validSteps.length === 0) {
    return {
      status: 'not_found',
      reply: 'لم أنفّذ أي إجراء لأن العنصر أو الأمر غير مطابق تماماً لما طلبته.',
      plan: [],
      remainingClauses: [],
      blockedReason: 'validation_rejected_all',
    };
  }

  const chosen = validSteps[0];
  const stepReply =
    chosen.op === 'PRESS_NODE'
      ? `أضغط على «${chosen.label}» (${chosen.targetId}).`
      : chosen.op === 'LONG_PRESS_NODE'
      ? `أضغط مطولاً على «${chosen.label}» (${chosen.targetId}).`
      : chosen.op === 'SET_TEXT'
      ? `أكتب «${chosen.text.slice(0, 40)}» في ${chosen.targetId}.`
      : chosen.op === 'SCROLL_DIR'
      ? `أمرر الشاشة مرة واحدة.`
      : chosen.op === 'OPEN_APP'
      ? `أفتح «${chosen.label}».`
      : chosen.op === 'SYSTEM_ACTION'
      ? 'أنفّذ أمر النظام المطلوب.'
      : 'تم.';

  return {
    status: 'ready',
    reply: stepReply,
    plan: [chosen],
    remainingClauses: clauses.slice(1),
  };
}

export function formatScreenMapForPlanner(screenMap: ScreenMap): string {
  const header = `التطبيق المفتوح: ${screenMap.appLabel || screenMap.appPackage || 'غير معروف'} (${screenMap.appPackage || 'unknown'}) | عدد العناصر: ${screenMap.elements.length}`;
  if (screenMap.elements.length === 0) {
    return `${header}\n(لا توجد عناصر مقروءة في خريطة الشاشة الحالية)`;
  }
  const rows = screenMap.elements.slice(0, 90).map((e) => {
    const flags = [
      e.clickable ? 'clickable' : '',
      e.longClickable ? 'long' : '',
      e.editable ? 'editable' : '',
      e.scrollable ? 'scrollable' : '',
      e.focused ? 'focused' : '',
      e.checked ? 'checked' : '',
    ]
      .filter(Boolean)
      .join(',');
    return `${e.id} [${e.kind}${flags ? '|' + flags : ''}] ${e.label}`;
  });
  return `${header}\n${rows.join('\n')}`;
}
