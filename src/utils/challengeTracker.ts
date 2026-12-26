export type ChallengeStatus = 'active' | 'completed' | 'missed';
export type ChallengeCategory = 'commitment' | 'focus' | 'habit' | 'interaction' | 'custom';

export interface ChallengeRecord {
  id: string;
  title: string;
  category: ChallengeCategory;
  targetMinutes: number;
  pointsReward: number;
  rewardText: string;
  makeupTaskText: string;
  status: ChallengeStatus;
  createdAt: number;
  completedAt?: number;
  notes?: string;
}

export interface ChallengeTrackerState {
  records: ChallengeRecord[];
  totalPoints: number;
  timerRunning: boolean;
  timerStartedAt: number | null;
  timerElapsedSec: number;
  interactionCount: number;
  mediaCount: number;
  lastUpdatedAt: number;
}

export const CHALLENGE_STATUS_LABELS: Record<ChallengeStatus, string> = {
  active: 'جارٍ',
  completed: 'مكتمل',
  missed: 'فات الوقت',
};

export const CHALLENGE_CATEGORY_LABELS: Record<ChallengeCategory, string> = {
  commitment: 'التزام',
  focus: 'تركيز',
  habit: 'عادة',
  interaction: 'تفاعل مع نواة',
  custom: 'مخصص',
};

function makeChallengeId(): string {
  return `ch_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export function buildDefaultChallengeState(): ChallengeTrackerState {
  return {
    records: [
      {
        id: 'ch_welcome_focus',
        title: 'جلسة التزام وتركيز أولى (25 دقيقة)',
        category: 'commitment',
        targetMinutes: 25,
        pointsReward: 50,
        rewardText: 'استراحة مريحة ومكافأة من نواة',
        makeupTaskText: 'إعادة جلسة تركيز 15 دقيقة بدون تشتت',
        status: 'active',
        createdAt: Date.now(),
      },
    ],
    totalPoints: 0,
    timerRunning: false,
    timerStartedAt: null,
    timerElapsedSec: 0,
    interactionCount: 0,
    mediaCount: 0,
    lastUpdatedAt: Date.now(),
  };
}

export function getCurrentTimerSeconds(state: ChallengeTrackerState, nowMs = Date.now()): number {
  if (!state.timerRunning || !state.timerStartedAt) {
    return Math.max(0, Math.floor(state.timerElapsedSec));
  }
  const deltaSec = Math.max(0, Math.floor((nowMs - state.timerStartedAt) / 1000));
  return Math.max(0, Math.floor(state.timerElapsedSec + deltaSec));
}

export function formatDurationHms(totalSeconds: number): string {
  const sec = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

export function startCommitmentTimer(
  state: ChallengeTrackerState,
  nowMs = Date.now()
): ChallengeTrackerState {
  if (state.timerRunning) return state;
  return {
    ...state,
    timerRunning: true,
    timerStartedAt: nowMs,
    lastUpdatedAt: nowMs,
  };
}

export function pauseCommitmentTimer(
  state: ChallengeTrackerState,
  nowMs = Date.now()
): ChallengeTrackerState {
  if (!state.timerRunning) return state;
  return {
    ...state,
    timerRunning: false,
    timerStartedAt: null,
    timerElapsedSec: getCurrentTimerSeconds(state, nowMs),
    lastUpdatedAt: nowMs,
  };
}

export function resetCommitmentTimer(
  state: ChallengeTrackerState,
  nowMs = Date.now()
): ChallengeTrackerState {
  return {
    ...state,
    timerRunning: false,
    timerStartedAt: null,
    timerElapsedSec: 0,
    lastUpdatedAt: nowMs,
  };
}

export function addChallenge(
  state: ChallengeTrackerState,
  input: {
    title: string;
    category?: ChallengeCategory;
    targetMinutes?: number;
    pointsReward?: number;
    rewardText?: string;
    makeupTaskText?: string;
    notes?: string;
  }
): ChallengeTrackerState {
  const title = (input.title || '').trim().slice(0, 140);
  if (!title) return state;
  const rec: ChallengeRecord = {
    id: makeChallengeId(),
    title,
    category: input.category || 'commitment',
    targetMinutes: Math.max(1, Math.min(720, Math.round(input.targetMinutes ?? 25))),
    pointsReward: Math.max(5, Math.min(1000, Math.round(input.pointsReward ?? 50))),
    rewardText: (input.rewardText || 'نقاط ومكافأة إنجاز').trim().slice(0, 160),
    makeupTaskText: (input.makeupTaskText || 'تعويض بجلسة تركيز قصيرة').trim().slice(0, 160),
    status: 'active',
    createdAt: Date.now(),
    notes: input.notes?.trim().slice(0, 200),
  };
  return {
    ...state,
    records: [rec, ...state.records].slice(0, 100),
    lastUpdatedAt: Date.now(),
  };
}

export function completeChallenge(
  state: ChallengeTrackerState,
  id: string
): ChallengeTrackerState {
  let deltaPoints = 0;
  const records = state.records.map((r) => {
    if (r.id !== id || r.status === 'completed') return r;
    deltaPoints += r.pointsReward;
    return { ...r, status: 'completed' as const, completedAt: Date.now() };
  });
  return {
    ...state,
    records,
    totalPoints: Math.max(0, state.totalPoints + deltaPoints),
    lastUpdatedAt: Date.now(),
  };
}

export function markChallengeMissed(
  state: ChallengeTrackerState,
  id: string,
  penaltyPoints = 0
): ChallengeTrackerState {
  let found = false;
  const records = state.records.map((r) => {
    if (r.id !== id || r.status === 'missed') return r;
    found = true;
    return { ...r, status: 'missed' as const, completedAt: Date.now() };
  });
  return {
    ...state,
    records,
    totalPoints: found ? Math.max(0, state.totalPoints - Math.max(0, penaltyPoints)) : state.totalPoints,
    lastUpdatedAt: Date.now(),
  };
}

export function deleteChallenge(
  state: ChallengeTrackerState,
  id: string
): ChallengeTrackerState {
  return {
    ...state,
    records: state.records.filter((r) => r.id !== id),
    lastUpdatedAt: Date.now(),
  };
}

export function recordNawaInteraction(
  state: ChallengeTrackerState,
  pointsPerMessage = 2
): ChallengeTrackerState {
  return {
    ...state,
    interactionCount: state.interactionCount + 1,
    totalPoints: state.totalPoints + Math.max(0, pointsPerMessage),
    lastUpdatedAt: Date.now(),
  };
}

export function recordMediaShare(
  state: ChallengeTrackerState,
  pointsPerMedia = 5
): ChallengeTrackerState {
  return {
    ...state,
    mediaCount: state.mediaCount + 1,
    totalPoints: state.totalPoints + Math.max(0, pointsPerMedia),
    lastUpdatedAt: Date.now(),
  };
}

export function formatChallengeContextForModel(state: ChallengeTrackerState): string {
  const timer = formatDurationHms(getCurrentTimerSeconds(state));
  const completed = state.records.filter((r) => r.status === 'completed').length;
  const active = state.records.filter((r) => r.status === 'active');
  const lines = [
    '### سجل التحديات والمكافآت والالتزام (مباشر):',
    `- إجمالي النقاط: ${state.totalPoints} · مكتمل: ${completed}/${state.records.length} · مؤقت الالتزام: ${timer} (${state.timerRunning ? 'يعمل' : 'متوقف'})`,
    `- التفاعلات مع نواة: ${state.interactionCount} · الوسائط/اللقطات المشاركة: ${state.mediaCount}`,
  ];
  if (active.length > 0) {
    lines.push('التحديات الجارية:');
    for (const r of active.slice(0, 6)) {
      lines.push(`- [${r.id}] ${r.title} (${r.targetMinutes}د · مكافأة: ${r.rewardText} · عند التأخر: ${r.makeupTaskText})`);
    }
  }
  return lines.join('\n');
}

export function loadChallengeTrackerState(): ChallengeTrackerState {
  if (typeof window === 'undefined') return buildDefaultChallengeState();
  try {
    const raw = window.localStorage.getItem('nawa-challenges-v1');
    if (!raw) return buildDefaultChallengeState();
    const parsed = JSON.parse(raw) as Partial<ChallengeTrackerState>;
    if (!Array.isArray(parsed.records)) return buildDefaultChallengeState();
    return {
      records: parsed.records,
      totalPoints: typeof parsed.totalPoints === 'number' ? parsed.totalPoints : 0,
      timerRunning: Boolean(parsed.timerRunning),
      timerStartedAt: typeof parsed.timerStartedAt === 'number' ? parsed.timerStartedAt : null,
      timerElapsedSec: typeof parsed.timerElapsedSec === 'number' ? parsed.timerElapsedSec : 0,
      interactionCount: typeof parsed.interactionCount === 'number' ? parsed.interactionCount : 0,
      mediaCount: typeof parsed.mediaCount === 'number' ? parsed.mediaCount : 0,
      lastUpdatedAt: typeof parsed.lastUpdatedAt === 'number' ? parsed.lastUpdatedAt : Date.now(),
    };
  } catch {
    return buildDefaultChallengeState();
  }
}

export function saveChallengeTrackerState(state: ChallengeTrackerState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem('nawa-challenges-v1', JSON.stringify(state));
  } catch {
    /* ignore */
  }
}
