export type AutomationTriggerType =
  | 'time_window'
  | 'battery_below'
  | 'idle_minutes'
  | 'session_minutes';

export type AutomationActionType =
  | 'notify'
  | 'set_theme_dark'
  | 'set_theme_light'
  | 'start_commitment_timer'
  | 'open_challenge_tracker';

export interface AutomationRule {
  id: string;
  name: string;
  enabled: boolean;
  triggerType: AutomationTriggerType;
  timeStart?: string; // "HH:MM"
  timeEnd?: string; // "HH:MM"
  batteryThreshold?: number; // 5..95
  minutes?: number; // 1..480
  action: AutomationActionType;
  message: string;
  cooldownMinutes: number;
  lastTriggeredAt?: number;
}

export interface DeviceTelemetrySnapshot {
  hour: number;
  minute: number;
  timeLabel: string;
  batteryLevel: number | null; // 0..100
  batteryCharging: boolean | null;
  batterySupported: boolean;
  sessionMinutes: number;
  idleMinutes: number;
  isOnline: boolean;
}

export const AUTOMATION_TRIGGER_LABELS: Record<AutomationTriggerType, string> = {
  time_window: 'وقت محدد',
  battery_below: 'انخفاض البطارية',
  idle_minutes: 'مدة خمول',
  session_minutes: 'مدة الجلسة',
};

export const AUTOMATION_ACTION_LABELS: Record<AutomationActionType, string> = {
  notify: 'إشعار وتذكير مخصص',
  set_theme_dark: 'تفعيل الوضع الداكن',
  set_theme_light: 'تفعيل الوضع الفاتح',
  start_commitment_timer: 'بدء مؤقت الالتزام تلقائياً',
  open_challenge_tracker: 'فتح سجل التحديات والمكافآت',
};

export const DEFAULT_AUTOMATION_RULES: AutomationRule[] = [];

export function parseHourMinute(raw?: string): number | null {
  if (!raw || typeof raw !== 'string') return null;
  const m = raw.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

export function isTimeInWindow(
  hour: number,
  minute: number,
  startRaw?: string,
  endRaw?: string
): boolean {
  const start = parseHourMinute(startRaw);
  const end = parseHourMinute(endRaw);
  if (start === null || end === null) return false;
  const nowMin = hour * 60 + minute;
  if (start === end) return nowMin === start;
  if (start < end) {
    return nowMin >= start && nowMin < end;
  }
  // Overnight window (e.g., 22:30 -> 06:00)
  return nowMin >= start || nowMin < end;
}

export function evaluateAutomationRules(
  rules: AutomationRule[],
  snapshot: DeviceTelemetrySnapshot,
  nowMs: number
): AutomationRule[] {
  const triggered: AutomationRule[] = [];
  for (const rule of rules) {
    if (!rule.enabled) continue;
    const cooldownMs = Math.max(1, rule.cooldownMinutes || 30) * 60_000;
    if (rule.lastTriggeredAt && nowMs - rule.lastTriggeredAt < cooldownMs) {
      continue;
    }

    let matches = false;
    switch (rule.triggerType) {
      case 'time_window':
        matches = isTimeInWindow(snapshot.hour, snapshot.minute, rule.timeStart, rule.timeEnd);
        break;
      case 'battery_below':
        matches =
          snapshot.batterySupported &&
          snapshot.batteryLevel !== null &&
          snapshot.batteryCharging !== true &&
          snapshot.batteryLevel <= (rule.batteryThreshold ?? 20);
        break;
      case 'idle_minutes':
        matches = snapshot.idleMinutes >= (rule.minutes ?? 15);
        break;
      case 'session_minutes':
        matches = snapshot.sessionMinutes >= (rule.minutes ?? 45);
        break;
    }

    if (matches) {
      triggered.push(rule);
    }
  }
  return triggered;
}

export function formatTelemetryContextForModel(
  snapshot: DeviceTelemetrySnapshot,
  rules: AutomationRule[]
): string {
  const lines = [
    '### حالة الجهاز والأتمتة الذكية الآن:',
    `- الوقت الحالي: ${snapshot.timeLabel}`,
    `- البطارية: ${
      snapshot.batterySupported && snapshot.batteryLevel !== null
        ? `${snapshot.batteryLevel}%${snapshot.batteryCharging ? ' (يشحن)' : ' (غير متصل بالشاحن)'}`
        : 'غير متاحة من المتصفح'
    }`,
    `- مدة الجلسة الحالية: ${snapshot.sessionMinutes} دقيقة · مدة الخمول: ${snapshot.idleMinutes} دقيقة · الاتصال: ${snapshot.isOnline ? 'متصل' : 'بدون إنترنت'}`,
  ];
  const active = rules.filter((r) => r.enabled);
  if (active.length > 0) {
    lines.push('القواعد المفعّلة:');
    for (const r of active.slice(0, 8)) {
      const cond =
        r.triggerType === 'time_window'
          ? `${r.timeStart}–${r.timeEnd}`
          : r.triggerType === 'battery_below'
          ? `بطارية <= ${r.batteryThreshold}%`
          : r.triggerType === 'idle_minutes'
          ? `خمول >= ${r.minutes}د`
          : `جلسة >= ${r.minutes}د`;
      lines.push(`- [${r.id}] ${r.name} (${cond} → ${AUTOMATION_ACTION_LABELS[r.action]})`);
    }
  }
  return lines.join('\n');
}

export function loadAutomationRules(): AutomationRule[] {
  if (typeof window === 'undefined') return [...DEFAULT_AUTOMATION_RULES];
  try {
    const raw = window.localStorage.getItem('nawa-automation-rules-v1');
    if (!raw) return [...DEFAULT_AUTOMATION_RULES];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return [...DEFAULT_AUTOMATION_RULES];
    return parsed as AutomationRule[];
  } catch {
    return [...DEFAULT_AUTOMATION_RULES];
  }
}

export function saveAutomationRules(rules: AutomationRule[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem('nawa-automation-rules-v1', JSON.stringify(rules));
  } catch {
    /* ignore */
  }
}
