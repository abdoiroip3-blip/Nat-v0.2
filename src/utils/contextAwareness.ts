import type { Conversation } from './conversations';

export type ActivityEventType =
  | 'app_opened'
  | 'app_backgrounded'
  | 'app_foregrounded'
  | 'app_exited'
  | 'entered_conversation'
  | 'opened_new_conversation'
  | 'switched_mode'
  | 'opened_creative_tools'
  | 'attached_media'
  | 'pinned_conversation'
  | 'unpinned_conversation'
  | 'renamed_conversation'
  | 'deleted_conversation'
  | 'hidden_conversation'
  | 'unhidden_conversation'
  | 'locked_conversation'
  | 'unlocked_conversation'
  | 'exported_memory_link'
  | 'imported_memory_link';

export interface ActivityEvent {
  id: string;
  type: ActivityEventType;
  timestamp: number;
  label: string;
  conversationId?: string;
  conversationTitle?: string;
  awayDurationMs?: number;
}

export interface RealTimeSnapshot {
  timestamp: number;
  iso: string;
  timeZone: string;
  formattedTime: string;
  formattedTime24: string;
  formattedDate: string;
  weekday: string;
  dayPart: 'فجراً' | 'صباحاً' | 'ظهراً' | 'عصراً' | 'مساءً' | 'ليلاً';
  hour: number;
  minute: number;
}

export type ProactiveTriggerReason =
  | 'new_conversation'
  | 'entered_conversation'
  | 'returned_from_background'
  | 'reopened_app'
  | 'idle_check_in'
  | 'scheduled_follow_up';

const ACTIVITY_LOG_KEY = 'nawa_activity_log';
const LAST_ACTIVE_AT_KEY = 'nawa_last_active_at';
const MAX_ACTIVITY_EVENTS = 30;

export function getDayPartArabic(
  hour: number
): 'فجراً' | 'صباحاً' | 'ظهراً' | 'عصراً' | 'مساءً' | 'ليلاً' {
  if (hour >= 4 && hour < 6) return 'فجراً';
  if (hour >= 6 && hour < 12) return 'صباحاً';
  if (hour >= 12 && hour < 15) return 'ظهراً';
  if (hour >= 15 && hour < 18) return 'عصراً';
  if (hour >= 18 && hour < 22) return 'مساءً';
  return 'ليلاً';
}

export function getRealTimeSnapshot(now: Date = new Date()): RealTimeSnapshot {
  let timeZone = 'Local';
  try {
    timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local';
  } catch {
    timeZone = 'Local';
  }

  let formattedTime = '';
  let formattedTime24 = '';
  let formattedDate = '';
  let weekday = '';

  try {
    formattedTime = new Intl.DateTimeFormat('ar-EG', {
      hour: '2-digit',
      minute: '2-digit',
    }).format(now);
    formattedTime24 = new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(now);
    weekday = new Intl.DateTimeFormat('ar-EG', {
      weekday: 'long',
    }).format(now);
    formattedDate = new Intl.DateTimeFormat('ar-EG', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    }).format(now);
  } catch {
    const h = String(now.getHours()).padStart(2, '0');
    const m = String(now.getMinutes()).padStart(2, '0');
    formattedTime = `${h}:${m}`;
    formattedTime24 = `${h}:${m}`;
    formattedDate = now.toDateString();
  }

  const hour = now.getHours();
  const minute = now.getMinutes();

  return {
    timestamp: now.getTime(),
    iso: now.toISOString(),
    timeZone,
    formattedTime,
    formattedTime24,
    formattedDate,
    weekday,
    dayPart: getDayPartArabic(hour),
    hour,
    minute,
  };
}

export function formatAwayDurationArabic(durationMs?: number): string {
  if (!durationMs || durationMs < 1000) return '';
  const totalSec = Math.floor(durationMs / 1000);
  if (totalSec < 60) {
    if (totalSec === 1) return 'ثانية واحدة';
    if (totalSec === 2) return 'ثانيتين';
    if (totalSec <= 10) return `${totalSec} ثوانٍ`;
    return `${totalSec} ثانية`;
  }
  const totalMin = Math.floor(totalSec / 60);
  if (totalMin < 60) {
    if (totalMin === 1) return 'دقيقة واحدة';
    if (totalMin === 2) return 'دقيقتين';
    if (totalMin <= 10) return `${totalMin} دقائق`;
    return `${totalMin} دقيقة`;
  }
  const totalHours = Math.floor(totalMin / 60);
  if (totalHours < 24) {
    if (totalHours === 1) return 'ساعة واحدة';
    if (totalHours === 2) return 'ساعتين';
    if (totalHours <= 10) return `${totalHours} ساعات`;
    return `${totalHours} ساعة`;
  }
  const days = Math.floor(totalHours / 24);
  if (days === 1) return 'يوم واحد';
  if (days === 2) return 'يومين';
  return `${days} أيام`;
}

export function loadActivityLog(): ActivityEvent[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(ACTIVITY_LOG_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (e): e is ActivityEvent =>
          Boolean(e) &&
          typeof e.id === 'string' &&
          typeof e.type === 'string' &&
          typeof e.timestamp === 'number' &&
          typeof e.label === 'string'
      )
      .slice(0, MAX_ACTIVITY_EVENTS);
  } catch {
    return [];
  }
}

export function saveActivityLog(events: ActivityEvent[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(
      ACTIVITY_LOG_KEY,
      JSON.stringify(events.slice(0, MAX_ACTIVITY_EVENTS))
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function appendActivityEvent(
  existing: ActivityEvent[],
  event: Omit<ActivityEvent, 'id'>
): ActivityEvent[] {
  const next: ActivityEvent = {
    ...event,
    id: `act-${event.timestamp}-${Math.random().toString(36).slice(2, 6)}`,
  };
  const updated = [next, ...existing].slice(0, MAX_ACTIVITY_EVENTS);
  saveActivityLog(updated);
  return updated;
}

export function readLastActiveTimestamp(): number | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(LAST_ACTIVE_AT_KEY);
    if (!raw) return null;
    const num = Number(raw);
    return Number.isFinite(num) && num > 0 ? num : null;
  } catch {
    return null;
  }
}

export function writeLastActiveTimestamp(ts: number = Date.now()): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(LAST_ACTIVE_AT_KEY, String(ts));
  } catch {
    // Ignore storage quota errors
  }
}

export function buildLiveContextBlock(
  snapshot: RealTimeSnapshot,
  events: ActivityEvent[],
  currentState: {
    mode: 'chat' | 'web';
    conversationTitle: string;
    isForeground: boolean;
    conversations?: Conversation[];
  }
): string {
  const recentLines = events
    .slice(0, 10)
    .map((ev) => {
      const t = getRealTimeSnapshot(new Date(ev.timestamp)).formattedTime;
      return `- ${t}: ${ev.label}`;
    })
    .join('\n');

  const viewText =
    currentState.mode === 'web'
      ? 'وضع التعلّم والبحث من الويب'
      : 'وضع المحادثة المباشرة';

  const allConvs = currentState.conversations ?? [];
  const pinnedTitles = allConvs.filter((c) => c.isPinned).map((c) => c.title);
  const hiddenTitles = allConvs.filter((c) => c.isHidden).map((c) => c.title);
  const lockedCount = allConvs.filter((c) => c.isLocked).length;

  const convStateLines: string[] = [];
  if (allConvs.length > 0) {
    convStateLines.push(`إجمالي المحادثات الحالية: ${allConvs.length}.`);
  }
  if (pinnedTitles.length > 0) {
    convStateLines.push(`المحادثات المثبّتة في الأعلى: ${pinnedTitles.join('، ')}.`);
  }
  if (hiddenTitles.length > 0) {
    convStateLines.push(`المحادثات المخفية حالياً: ${hiddenTitles.join('، ')}.`);
  }
  if (lockedCount > 0) {
    convStateLines.push(`عدد المحادثات المقفلة برمز حماية: ${lockedCount}.`);
  }

  return [
    `الوقت الفعلي الحالي لدى المستخدم: ${snapshot.formattedTime} (${snapshot.dayPart}) — ${snapshot.formattedDate} (المنطقة الزمنية: ${snapshot.timeZone}).`,
    `حالة المستخدم الآن: ${currentState.isForeground ? 'نشط داخل التطبيق الآن' : 'التطبيق في الخلفية'}، داخل محادثة "${currentState.conversationTitle}" (${viewText}).`,
    convStateLines.join(' '),
    recentLines ? `آخر نشاطات المستخدم:\n${recentLines}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
