export interface UserInteractionEvent {
  id: string;
  timestamp: number;
  kind: 'click' | 'tab' | 'modal' | 'typing' | 'video' | 'navigation';
  label: string;
}

export interface LiveAppActivitySnapshot {
  isTyping: boolean;
  draftLength: number;
  activeView: 'chat' | 'web_learning' | 'video_editor' | 'overlord_hud';
  videoEditorOpen: boolean;
  videoEditorSheet?: string | null;
  lastInteractionAt: number;
  recentEvents: UserInteractionEvent[];
}

const MAX_EVENTS = 15;

export function createEmptyActivitySnapshot(): LiveAppActivitySnapshot {
  return {
    isTyping: false,
    draftLength: 0,
    activeView: 'chat',
    videoEditorOpen: false,
    videoEditorSheet: null,
    lastInteractionAt: Date.now(),
    recentEvents: [],
  };
}

export function pushInteractionEvent(
  prev: LiveAppActivitySnapshot,
  kind: UserInteractionEvent['kind'],
  label: string,
  now = Date.now()
): LiveAppActivitySnapshot {
  const safeLabel = label.trim().slice(0, 80);
  if (!safeLabel) return prev;
  const event: UserInteractionEvent = {
    id: `act_${now.toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
    timestamp: now,
    kind,
    label: safeLabel,
  };
  return {
    ...prev,
    lastInteractionAt: now,
    recentEvents: [event, ...prev.recentEvents].slice(0, MAX_EVENTS),
  };
}

export function updateTypingActivity(
  prev: LiveAppActivitySnapshot,
  draftText: string,
  now = Date.now()
): LiveAppActivitySnapshot {
  const len = draftText.trim().length;
  return {
    ...prev,
    isTyping: len > 0,
    draftLength: len,
    lastInteractionAt: len > 0 ? now : prev.lastInteractionAt,
  };
}

export function formatActivityContextForModel(
  snapshot: LiveAppActivitySnapshot,
  now = Date.now()
): string {
  const viewLabel =
    snapshot.activeView === 'video_editor'
      ? 'محرر الفيديو'
      : snapshot.activeView === 'web_learning'
      ? 'وضع التعلّم من الويب'
      : snapshot.activeView === 'overlord_hud'
      ? 'لوحة التطوير الذاتي'
      : 'المحادثة';
  const lines: string[] = [
    `نشاط المستخدم الحي الآن داخل التطبيق:`,
    `- الشاشة النشطة: ${viewLabel}`,
    `- الكتابة الآن: ${snapshot.isTyping ? `يكتب رسالة (${snapshot.draftLength} حرفاً)` : 'لا يكتب حالياً'}`,
  ];
  if (snapshot.videoEditorOpen) {
    lines.push(
      `- محرر الفيديو مفتوح${snapshot.videoEditorSheet ? ` على أداة: ${snapshot.videoEditorSheet}` : ''}`
    );
  }
  const idleSec = Math.max(0, Math.round((now - snapshot.lastInteractionAt) / 1000));
  if (idleSec >= 10) {
    lines.push(`- آخر تفاعل منذ: ${idleSec} ثانية`);
  }
  if (snapshot.recentEvents.length > 0) {
    lines.push(
      `- آخر ما فعله المستخدم:`,
      ...snapshot.recentEvents.slice(0, 6).map((e) => `  • ${e.label}`)
    );
  }
  return lines.join('\n');
}
