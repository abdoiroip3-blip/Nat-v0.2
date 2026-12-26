import { useEffect, useState } from 'react';
import {
  BatteryCharging,
  Bell,
  BellOff,
  Check,
  Clock,
  Eye,
  EyeOff,
  Layers,
  Maximize2,
  Minimize2,
  Palette,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Send,
  Trash2,
  Trophy,
  X,
  Zap,
} from 'lucide-react';
import {
  CHALLENGE_CATEGORY_LABELS,
  CHALLENGE_STATUS_LABELS,
  formatDurationHms,
  getCurrentTimerSeconds,
  type ChallengeCategory,
  type ChallengeTrackerState,
} from '../utils/challengeTracker';
import {
  WIDGET_POSITION_LABELS,
  type DynamicWidget,
  type DynamicWidgetCommand,
  type WidgetPosition,
} from '../utils/dynamicWidgets';
import type { WebPushStatus } from '../hooks/useWebPush';
import {
  AUTOMATION_ACTION_LABELS,
  AUTOMATION_TRIGGER_LABELS,
  type AutomationActionType,
  type AutomationRule,
  type AutomationTriggerType,
  type DeviceTelemetrySnapshot,
} from '../utils/smartAutomator';
import {
  UI_DOM_TARGET_LABELS,
  type UiDomCommand,
  type UiDomTarget,
  type UiControlState,
} from '../utils/uiControl';

export type SmartCenterTab = 'challenges' | 'automation' | 'appearance' | 'widgets';

interface SmartControlCenterModalProps {
  isOpen: boolean;
  initialTab?: SmartCenterTab;
  onClose: () => void;
  challengeState: ChallengeTrackerState;
  onStartTimer: () => void;
  onPauseTimer: () => void;
  onResetTimer: () => void;
  onAddChallenge: (input: {
    title: string;
    category: ChallengeCategory;
    targetMinutes: number;
    pointsReward: number;
    rewardText: string;
    makeupTaskText: string;
  }) => void;
  onCompleteChallenge: (id: string) => void;
  onMissChallenge: (id: string) => void;
  onDeleteChallenge: (id: string) => void;
  rules: AutomationRule[];
  telemetry: DeviceTelemetrySnapshot;
  onToggleRule: (id: string) => void;
  onDeleteRule: (id: string) => void;
  onAddRule: (rule: Omit<AutomationRule, 'id'>) => void;
  uiState: UiControlState;
  onApplyUiCommand: (cmd: UiDomCommand) => void;
  widgets: DynamicWidget[];
  onApplyWidgetCommand: (cmd: DynamicWidgetCommand) => void;
  webPushStatus: WebPushStatus;
  onSubscribePush: () => Promise<boolean>;
  onUnsubscribePush: () => Promise<void>;
  onSendTestPush: () => Promise<void>;
}

const ALL_TARGETS = Object.keys(UI_DOM_TARGET_LABELS) as UiDomTarget[];
const ALL_WIDGET_POSITIONS = Object.keys(WIDGET_POSITION_LABELS) as WidgetPosition[];

export function SmartControlCenterModal({
  isOpen,
  initialTab = 'challenges',
  onClose,
  challengeState,
  onStartTimer,
  onPauseTimer,
  onResetTimer,
  onAddChallenge,
  onCompleteChallenge,
  onMissChallenge,
  onDeleteChallenge,
  rules,
  telemetry,
  onToggleRule,
  onDeleteRule,
  onAddRule,
  uiState,
  onApplyUiCommand,
  widgets,
  onApplyWidgetCommand,
  webPushStatus,
  onSubscribePush,
  onUnsubscribePush,
  onSendTestPush,
}: SmartControlCenterModalProps) {
  const [tab, setTab] = useState<SmartCenterTab>(initialTab);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Add challenge form
  const [chTitle, setChTitle] = useState('');
  const [chMinutes, setChMinutes] = useState(25);
  const [chPoints, setChPoints] = useState(50);
  const [chReward, setChReward] = useState('');
  const [chMakeup, setChMakeup] = useState('');
  const [chCategory, setChCategory] = useState<ChallengeCategory>('commitment');

  // Add automation rule form
  const [rName, setRName] = useState('');
  const [rTrigger, setRTrigger] = useState<AutomationTriggerType>('time_window');
  const [rStart, setRStart] = useState('22:30');
  const [rEnd, setREnd] = useState('06:00');
  const [rBattery, setRBattery] = useState(20);
  const [rMinutes, setRMinutes] = useState(30);
  const [rAction, setRAction] = useState<AutomationActionType>('notify');
  const [rMessage, setRMessage] = useState('');
  const [notifPerm, setNotifPerm] = useState<string>(() =>
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'
  );

  // Add dynamic widget form
  const [wTitle, setWTitle] = useState('');
  const [wPos, setWPos] = useState<WidgetPosition>('bottom-left');
  const [wHtml, setWHtml] = useState('');
  const [wCss, setWCss] = useState('');
  const [wJs, setWJs] = useState('');

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab, isOpen]);

  useEffect(() => {
    if (!isOpen || !challengeState.timerRunning) return;
    const t = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [isOpen, challengeState.timerRunning]);

  if (!isOpen) return null;

  const timerSeconds = getCurrentTimerSeconds(challengeState, nowMs);
  const completedCount = challengeState.records.filter((r) => r.status === 'completed').length;

  const handleRequestNotifications = async () => {
    if (typeof Notification === 'undefined') return;
    try {
      const perm = await Notification.requestPermission();
      setNotifPerm(perm);
    } catch {
      /* ignore */
    }
  };

  const handleCreateChallenge = (e: React.FormEvent) => {
    e.preventDefault();
    if (!chTitle.trim()) return;
    onAddChallenge({
      title: chTitle.trim(),
      category: chCategory,
      targetMinutes: chMinutes,
      pointsReward: chPoints,
      rewardText: chReward.trim() || 'مكافأة إنجاز',
      makeupTaskText: chMakeup.trim() || 'تعويض بجلسة تركيز قصيرة',
    });
    setChTitle('');
    setChReward('');
    setChMakeup('');
  };

  const handleCreateRule = (e: React.FormEvent) => {
    e.preventDefault();
    if (!rName.trim()) return;
    onAddRule({
      name: rName.trim(),
      enabled: true,
      triggerType: rTrigger,
      timeStart: rTrigger === 'time_window' ? rStart : undefined,
      timeEnd: rTrigger === 'time_window' ? rEnd : undefined,
      batteryThreshold: rTrigger === 'battery_below' ? rBattery : undefined,
      minutes: rTrigger === 'idle_minutes' || rTrigger === 'session_minutes' ? rMinutes : undefined,
      action: rAction,
      message: rMessage.trim() || rName.trim(),
      cooldownMinutes: 30,
    });
    setRName('');
    setRMessage('');
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="مركز التحكم والتحديات والأتمتة"
      data-testid="smart-control-center-modal"
      dir="rtl"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-2 sm:p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92dvh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <div className="flex items-center gap-2 min-w-0">
            <Trophy className="h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            <h2 className="truncate text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100">
              مركز التحديات والأتمتة والمظهر
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            data-testid="close-smart-center-btn"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Clean underline tabs */}
        <div className="flex items-center gap-4 border-b border-slate-200 px-4 text-xs sm:text-sm font-medium overflow-x-auto dark:border-slate-800">
          {(
            [
              { id: 'challenges', label: 'التحديات والمكافآت', Icon: Trophy },
              { id: 'automation', label: 'الأتمتة والإشعارات', Icon: Zap },
              { id: 'appearance', label: 'DOM والمظهر', Icon: Palette },
              { id: 'widgets', label: 'الأدوات الديناميكية', Icon: Layers },
            ] as const
          ).map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              data-testid={`smart-tab-${id}`}
              onClick={() => setTab(id)}
              className={`relative inline-flex items-center gap-1.5 py-2.5 whitespace-nowrap shrink-0 transition-colors ${
                tab === id
                  ? 'text-teal-700 font-semibold dark:text-teal-300'
                  : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{label}</span>
              {tab === id && (
                <span className="absolute inset-x-0 bottom-0 h-0.5 bg-teal-700 dark:bg-teal-400" />
              )}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto p-4 space-y-4">
          {tab === 'challenges' && (
            <>
              {/* Live timer + unboxed stats */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-800/50">
                <div className="flex items-center gap-3">
                  <Clock className="h-5 w-5 text-teal-700 dark:text-teal-400 shrink-0" aria-hidden="true" />
                  <div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">مؤقت الالتزام المباشر</p>
                    <p
                      data-testid="commitment-timer-display"
                      className="text-xl font-bold tracking-wider text-slate-900 font-mono-tabular dark:text-slate-100"
                    >
                      {formatDurationHms(timerSeconds)}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  {challengeState.timerRunning ? (
                    <button
                      type="button"
                      onClick={onPauseTimer}
                      className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-700"
                    >
                      <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>إيقاف مؤقت</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      data-testid="start-commitment-timer-btn"
                      onClick={onStartTimer}
                      className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800"
                    >
                      <Play className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>بدء المؤقت</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onResetTimer}
                    aria-label="تصفير المؤقت"
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>تصفير</span>
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
                <span>النقاط: <strong className="font-mono-tabular text-slate-900 dark:text-white">{challengeState.totalPoints}</strong></span>
                <span aria-hidden="true">·</span>
                <span>المكتملة: <strong className="font-mono-tabular text-slate-900 dark:text-white">{completedCount}/{challengeState.records.length}</strong></span>
                <span aria-hidden="true">·</span>
                <span>التفاعلات: <strong className="font-mono-tabular text-slate-900 dark:text-white">{challengeState.interactionCount}</strong></span>
                <span aria-hidden="true">·</span>
                <span>الوسائط: <strong className="font-mono-tabular text-slate-900 dark:text-white">{challengeState.mediaCount}</strong></span>
              </div>

              {/* Interactive live table */}
              <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                <table className="w-full min-w-[540px] text-right text-xs">
                  <thead className="bg-slate-50 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                    <tr>
                      <th className="px-3 py-2 font-semibold">التحدي</th>
                      <th className="px-2 py-2 font-semibold">المدة / النقاط</th>
                      <th className="px-2 py-2 font-semibold">المكافأة</th>
                      <th className="px-2 py-2 font-semibold">عند التأخر</th>
                      <th className="px-2 py-2 font-semibold">الحالة</th>
                      <th className="px-2 py-2 font-semibold">إجراء</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {challengeState.records.map((rec) => (
                      <tr key={rec.id} className="bg-white dark:bg-slate-900">
                        <td className="px-3 py-2.5">
                          <div className="font-medium text-slate-900 dark:text-slate-100">{rec.title}</div>
                          <div className="text-[11px] text-slate-500">{CHALLENGE_CATEGORY_LABELS[rec.category]}</div>
                        </td>
                        <td className="px-2 py-2.5 font-mono-tabular whitespace-nowrap text-slate-700 dark:text-slate-300">
                          {rec.targetMinutes}د · +{rec.pointsReward}
                        </td>
                        <td className="px-2 py-2.5 text-emerald-700 dark:text-emerald-400">{rec.rewardText}</td>
                        <td className="px-2 py-2.5 text-slate-600 dark:text-slate-400">{rec.makeupTaskText}</td>
                        <td className="px-2 py-2.5 whitespace-nowrap font-medium">
                          <span
                            className={
                              rec.status === 'completed'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : rec.status === 'missed'
                                ? 'text-rose-700 dark:text-rose-400'
                                : 'text-amber-700 dark:text-amber-400'
                            }
                          >
                            {CHALLENGE_STATUS_LABELS[rec.status]}
                          </span>
                        </td>
                        <td className="px-2 py-2.5 whitespace-nowrap">
                          <div className="flex items-center gap-1">
                            {rec.status === 'active' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => onCompleteChallenge(rec.id)}
                                  title="إتمام"
                                  className="rounded-md bg-emerald-50 p-1.5 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-300"
                                >
                                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onMissChallenge(rec.id)}
                                  title="تسجيل عدم الإكمال"
                                  className="rounded-md bg-amber-50 p-1.5 text-amber-700 hover:bg-amber-100 dark:bg-amber-950/60 dark:text-amber-300"
                                >
                                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              onClick={() => onDeleteChallenge(rec.id)}
                              title="حذف"
                              className="rounded-md p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/50"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Add Challenge Form */}
              <form
                onSubmit={handleCreateChallenge}
                className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 sm:grid-cols-2 dark:border-slate-800 dark:bg-slate-800/40"
              >
                <input
                  value={chTitle}
                  onChange={(e) => setChTitle(e.target.value)}
                  placeholder="اسم التحدي أو المهمة..."
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 sm:col-span-2"
                  required
                />
                <select
                  value={chCategory}
                  onChange={(e) => setChCategory(e.target.value as ChallengeCategory)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                >
                  {(Object.keys(CHALLENGE_CATEGORY_LABELS) as ChallengeCategory[]).map((k) => (
                    <option key={k} value={k}>
                      {CHALLENGE_CATEGORY_LABELS[k]}
                    </option>
                  ))}
                </select>
                <div className="flex gap-2">
                  <input
                    type="number"
                    min={1}
                    max={720}
                    value={chMinutes}
                    onChange={(e) => setChMinutes(Number(e.target.value) || 25)}
                    placeholder="دقائق"
                    className="w-1/2 rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs font-mono-tabular text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                  <input
                    type="number"
                    min={5}
                    max={1000}
                    value={chPoints}
                    onChange={(e) => setChPoints(Number(e.target.value) || 50)}
                    placeholder="نقاط"
                    className="w-1/2 rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs font-mono-tabular text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                </div>
                <input
                  value={chReward}
                  onChange={(e) => setChReward(e.target.value)}
                  placeholder="المكافأة عند الإنجاز..."
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
                <input
                  value={chMakeup}
                  onChange={(e) => setChMakeup(e.target.value)}
                  placeholder="المهمة التعويضية عند التأخر..."
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
                <button
                  type="submit"
                  className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg bg-teal-700 px-3 py-2 text-xs font-medium text-white hover:bg-teal-800 sm:col-span-2"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>إضافة تحدٍ إلى الأرشيف</span>
                </button>
              </form>
            </>
          )}

          {tab === 'automation' && (
            <>
              {/* Live device telemetry bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-800/50">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-700 dark:text-slate-200 font-mono-tabular">
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" aria-hidden="true" />
                    {telemetry.timeLabel}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1">
                    <BatteryCharging className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                    {telemetry.batterySupported && telemetry.batteryLevel !== null
                      ? `${telemetry.batteryLevel}%${telemetry.batteryCharging ? ' يشحن' : ''}`
                      : 'البطارية غير متاحة بالمتصفح'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>الجلسة: {telemetry.sessionMinutes}د</span>
                  <span aria-hidden="true">·</span>
                  <span>الخمول: {telemetry.idleMinutes}د</span>
                </div>
                {notifPerm !== 'granted' && notifPerm !== 'unsupported' && (
                  <button
                    type="button"
                    onClick={() => void handleRequestNotifications()}
                    className="inline-flex items-center gap-1 rounded-lg border border-teal-700/30 bg-white px-2.5 py-1 text-[11px] font-medium text-teal-800 hover:bg-teal-50 dark:bg-slate-900 dark:text-teal-300"
                  >
                    <Bell className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>تفعيل إشعارات المتصفح</span>
                  </button>
                )}
              </div>

              {/* Background Web Push Notifications (works even when app is closed) */}
              <div
                data-testid="web-push-panel"
                className="rounded-xl border border-teal-700/25 bg-teal-50/50 p-3.5 text-xs space-y-2.5 dark:bg-slate-800/60"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                      <Bell className="h-4 w-4 text-teal-700 dark:text-teal-400 shrink-0" aria-hidden="true" />
                      <span>إشعارات الخلفية (حتى لو أغلقت التطبيق)</span>
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                      {webPushStatus.subscribed
                        ? 'مفعّلة — ستصلك إشعارات نواة وتذكيراتها على النظام حتى بعد إغلاق المتصفح.'
                        : webPushStatus.supported
                        ? 'فعّلها لتستلم رسائل وتنبيهات نواة الفورية والمجدولة في الخلفية.'
                        : 'متصفحك الحالي لا يدعم Web Push مباشرة في هذه النافذة.'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {!webPushStatus.subscribed ? (
                      <button
                        type="button"
                        data-testid="enable-web-push-btn"
                        disabled={webPushStatus.busy}
                        onClick={() => void onSubscribePush()}
                        className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-teal-700 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                      >
                        <Bell className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{webPushStatus.busy ? 'جاري التفعيل...' : 'تفعيل إشعارات الخلفية'}</span>
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          data-testid="test-web-push-btn"
                          disabled={webPushStatus.busy}
                          onClick={() => void onSendTestPush()}
                          className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-teal-700 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                        >
                          <Send className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>إشعار تجريبي</span>
                        </button>
                        <button
                          type="button"
                          disabled={webPushStatus.busy}
                          onClick={() => void onUnsubscribePush()}
                          className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                        >
                          <BellOff className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>إيقاف</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
                {webPushStatus.isIosNonStandalone && (
                  <p className="text-[11px] text-amber-800 dark:text-amber-300">
                    على آيفون/آيباد: أضف التطبيق إلى الشاشة الرئيسية أولاً عبر زر المشاركة حتى تعمل إشعارات الخلفية.
                  </p>
                )}
                {webPushStatus.error && (
                  <p className="text-[11px] font-medium text-rose-700 dark:text-rose-400">
                    {webPushStatus.error}
                  </p>
                )}
                {webPushStatus.lastSentMessage && !webPushStatus.error && (
                  <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                    {webPushStatus.lastSentMessage}
                  </p>
                )}
              </div>

              <div className="space-y-2">
                {rules.map((r) => (
                  <div
                    key={r.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-slate-900 dark:text-slate-100">{r.name}</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {AUTOMATION_TRIGGER_LABELS[r.triggerType]}
                        {r.triggerType === 'time_window' ? ` (${r.timeStart} → ${r.timeEnd})` : ''}
                        {r.triggerType === 'battery_below' ? ` (<= ${r.batteryThreshold}%)` : ''}
                        {r.triggerType === 'idle_minutes' || r.triggerType === 'session_minutes' ? ` (${r.minutes}د)` : ''}
                        {' · '}
                        {AUTOMATION_ACTION_LABELS[r.action]}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onToggleRule(r.id)}
                        className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium ${
                          r.enabled
                            ? 'border-emerald-700/30 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                            : 'border-slate-300 bg-slate-50 text-slate-500 dark:border-slate-700 dark:bg-slate-800'
                        }`}
                      >
                        {r.enabled ? 'مفعّلة' : 'متوقفة'}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteRule(r.id)}
                        aria-label="حذف القاعدة"
                        className="rounded-md p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <form
                onSubmit={handleCreateRule}
                className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 sm:grid-cols-2 dark:border-slate-800 dark:bg-slate-800/40"
              >
                <input
                  value={rName}
                  onChange={(e) => setRName(e.target.value)}
                  placeholder="اسم قاعدة الأتمتة..."
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 sm:col-span-2"
                  required
                />
                <select
                  value={rTrigger}
                  onChange={(e) => setRTrigger(e.target.value as AutomationTriggerType)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                >
                  {(Object.keys(AUTOMATION_TRIGGER_LABELS) as AutomationTriggerType[]).map((k) => (
                    <option key={k} value={k}>
                      {AUTOMATION_TRIGGER_LABELS[k]}
                    </option>
                  ))}
                </select>
                <select
                  value={rAction}
                  onChange={(e) => setRAction(e.target.value as AutomationActionType)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                >
                  {(Object.keys(AUTOMATION_ACTION_LABELS) as AutomationActionType[]).map((k) => (
                    <option key={k} value={k}>
                      {AUTOMATION_ACTION_LABELS[k]}
                    </option>
                  ))}
                </select>
                {rTrigger === 'time_window' ? (
                  <div className="flex gap-2 sm:col-span-2">
                    <input
                      type="time"
                      value={rStart}
                      onChange={(e) => setRStart(e.target.value)}
                      className="w-1/2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono-tabular dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                    <input
                      type="time"
                      value={rEnd}
                      onChange={(e) => setREnd(e.target.value)}
                      className="w-1/2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono-tabular dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>
                ) : rTrigger === 'battery_below' ? (
                  <input
                    type="number"
                    min={5}
                    max={95}
                    value={rBattery}
                    onChange={(e) => setRBattery(Number(e.target.value) || 20)}
                    placeholder="نسبة البطارية %"
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono-tabular dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 sm:col-span-2"
                  />
                ) : (
                  <input
                    type="number"
                    min={1}
                    max={480}
                    value={rMinutes}
                    onChange={(e) => setRMinutes(Number(e.target.value) || 30)}
                    placeholder="عدد الدقائق"
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono-tabular dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 sm:col-span-2"
                  />
                )}
                <input
                  value={rMessage}
                  onChange={(e) => setRMessage(e.target.value)}
                  placeholder="نص الإشعار المخصص..."
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 sm:col-span-2"
                />
                <button
                  type="submit"
                  className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg bg-teal-700 px-3 py-2 text-xs font-medium text-white hover:bg-teal-800 sm:col-span-2"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>إضافة قاعدة أتمتة</span>
                </button>
              </form>
            </>
          )}

          {tab === 'appearance' && (
            <div className="space-y-4">
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-900/60">
                <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  تصميم حر بالكامل (بدون قوالب جاهزة)
                </p>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                  اكتب لنواة في الدردشة أي مظهر أو ألوان أو تدرج خلفية أو CSS أو شكل رسائل تريده — وستصنعه وتطبّقه فوراً من الصفر بدون قوالب مقيدة.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block rounded-xl border border-slate-200 bg-white p-3 text-xs dark:border-slate-700 dark:bg-slate-900">
                  <span className="flex items-center justify-between font-semibold text-slate-700 dark:text-slate-200">
                    <span>حجم الخط الحر</span>
                    <span className="font-mono-tabular text-teal-700 dark:text-teal-300">
                      {uiState.appFontSizePx ?? 16}px
                    </span>
                  </span>
                  <input
                    type="range"
                    min={12}
                    max={24}
                    step={1}
                    value={uiState.appFontSizePx ?? 16}
                    onChange={(e) =>
                      onApplyUiCommand({ action: 'set_app_font_size', appFontSizePx: Number(e.target.value) })
                    }
                    className="mt-2 w-full accent-teal-700"
                  />
                </label>

                <label className="block rounded-xl border border-slate-200 bg-white p-3 text-xs dark:border-slate-700 dark:bg-slate-900">
                  <span className="flex items-center justify-between font-semibold text-slate-700 dark:text-slate-200">
                    <span>المسافات الداخلية الحرة</span>
                    <span className="font-mono-tabular text-teal-700 dark:text-teal-300">
                      {uiState.spacingPx ?? 12}px
                    </span>
                  </span>
                  <input
                    type="range"
                    min={4}
                    max={28}
                    step={1}
                    value={uiState.spacingPx ?? 12}
                    onChange={(e) =>
                      onApplyUiCommand({ action: 'set_spacing', spacingPx: Number(e.target.value) })
                    }
                    className="mt-2 w-full accent-teal-700"
                  />
                </label>
              </div>

              <div className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-700 dark:bg-slate-900">
                <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                  ألوان وخلفية حرة (أي لون أو تدرج CSS)
                </p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    dir="ltr"
                    type="text"
                    defaultValue={uiState.customBackground || uiState.colorOverrides.bg || ''}
                    key={`bg-${uiState.updatedAt}`}
                    onBlur={(e) =>
                      onApplyUiCommand({ action: 'set_custom_background', customBackground: e.target.value.trim() })
                    }
                    placeholder="linear-gradient(135deg, #0b1020, #1f2937)"
                    className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 font-mono text-[11px] text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 sm:col-span-2"
                  />
                  <label className="flex items-center justify-between rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11px] text-slate-700 dark:border-slate-700 dark:text-slate-200">
                    <span>لون التمييز</span>
                    <input
                      type="color"
                      value={/^#[0-9a-f]{6}$/i.test(uiState.colorOverrides.accent || '') ? uiState.colorOverrides.accent! : '#0f766e'}
                      onChange={(e) => onApplyUiCommand({ action: 'set_colors', colors: { accent: e.target.value } })}
                      className="h-6 w-10 cursor-pointer border-0 bg-transparent"
                    />
                  </label>
                  <label className="flex items-center justify-between rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11px] text-slate-700 dark:border-slate-700 dark:text-slate-200">
                    <span>لون النص العام</span>
                    <input
                      type="color"
                      value={/^#[0-9a-f]{6}$/i.test(uiState.colorOverrides.text || '') ? uiState.colorOverrides.text! : '#0f172a'}
                      onChange={(e) => onApplyUiCommand({ action: 'set_colors', colors: { text: e.target.value } })}
                      className="h-6 w-10 cursor-pointer border-0 bg-transparent"
                    />
                  </label>
                </div>
              </div>

              <div>
                <p className="mb-2 text-xs font-semibold text-slate-700 dark:text-slate-300">إظهار / إخفاء عناصر الواجهة</p>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {ALL_TARGETS.map((target) => {
                    const isHidden = uiState.hiddenTargets.includes(target);
                    return (
                      <button
                        key={target}
                        type="button"
                        onClick={() =>
                          onApplyUiCommand({
                            action: isHidden ? 'show_element' : 'hide_element',
                            target,
                          })
                        }
                        className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        <span>{UI_DOM_TARGET_LABELS[target]}</span>
                        {isHidden ? (
                          <EyeOff className="h-3.5 w-3.5 text-rose-500" aria-hidden="true" />
                        ) : (
                          <Eye className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" aria-hidden="true" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* DOM Controller Pro: Layout & Message Bubble Shapes */}
              <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-800/40">
                <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                  التحكم المتقدم بالواجهة والرسائل (DOM Controller Pro)
                </p>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <p className="mb-1 text-[11px] font-medium text-slate-600 dark:text-slate-400">موضع القائمة الجانبية</p>
                    <div className="flex gap-2">
                      {(['right', 'left'] as const).map((side) => (
                        <button
                          key={side}
                          type="button"
                          onClick={() => onApplyUiCommand({ action: 'reorder_layout', layoutOrder: { sidebarSide: side } })}
                          className={`flex-1 rounded-lg border py-1.5 text-xs font-medium ${
                            uiState.layoutOrder.sidebarSide === side
                              ? 'border-teal-700 bg-teal-50 text-teal-900 dark:bg-teal-950/50 dark:text-teal-200'
                              : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                          }`}
                        >
                          {side === 'right' ? 'يمين' : 'يسار'}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <p className="mb-1 text-[11px] font-medium text-slate-600 dark:text-slate-400">موضع شريط الأدوات</p>
                    <div className="flex gap-2">
                      {(['top', 'bottom'] as const).map((pos) => (
                        <button
                          key={pos}
                          type="button"
                          onClick={() => onApplyUiCommand({ action: 'reorder_layout', layoutOrder: { toolbarPosition: pos } })}
                          className={`flex-1 rounded-lg border py-1.5 text-xs font-medium ${
                            uiState.layoutOrder.toolbarPosition === pos
                              ? 'border-teal-700 bg-teal-50 text-teal-900 dark:bg-teal-950/50 dark:text-teal-200'
                              : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                          }`}
                        >
                          {pos === 'top' ? 'أعلى' : 'أسفل'}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-2 rounded-lg border border-slate-200 bg-white p-2.5 dark:border-slate-700 dark:bg-slate-900">
                    <div className="flex items-center justify-between text-[11px] font-medium text-slate-700 dark:text-slate-200">
                      <span>استدارة رسائل نواة</span>
                      <span className="font-mono-tabular">{uiState.messageStyle.modelRadiusPx ?? 16}px</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={40}
                      step={1}
                      value={uiState.messageStyle.modelRadiusPx ?? 16}
                      onChange={(e) =>
                        onApplyUiCommand({ action: 'style_messages', messageStyle: { modelRadiusPx: Number(e.target.value) } })
                      }
                      className="w-full accent-teal-700"
                    />
                    <div className="flex items-center justify-between gap-2 text-[10px] text-slate-600 dark:text-slate-300">
                      <label className="inline-flex items-center gap-1">
                        <span>خلفية</span>
                        <input
                          type="color"
                          value={/^#[0-9a-f]{6}$/i.test(uiState.messageStyle.modelBgColor || '') ? uiState.messageStyle.modelBgColor! : '#ffffff'}
                          onChange={(e) => onApplyUiCommand({ action: 'style_messages', messageStyle: { modelBgColor: e.target.value } })}
                          className="h-5 w-7 cursor-pointer border-0 bg-transparent"
                        />
                      </label>
                      <label className="inline-flex items-center gap-1">
                        <span>نص</span>
                        <input
                          type="color"
                          value={/^#[0-9a-f]{6}$/i.test(uiState.messageStyle.modelTextColor || '') ? uiState.messageStyle.modelTextColor! : '#1e293b'}
                          onChange={(e) => onApplyUiCommand({ action: 'style_messages', messageStyle: { modelTextColor: e.target.value } })}
                          className="h-5 w-7 cursor-pointer border-0 bg-transparent"
                        />
                      </label>
                      <label className="inline-flex items-center gap-1">
                        <span>إطار</span>
                        <input
                          type="color"
                          value={/^#[0-9a-f]{6}$/i.test(uiState.messageStyle.modelBorderColor || '') ? uiState.messageStyle.modelBorderColor! : '#e2e8f0'}
                          onChange={(e) => onApplyUiCommand({ action: 'style_messages', messageStyle: { modelBorderColor: e.target.value } })}
                          className="h-5 w-7 cursor-pointer border-0 bg-transparent"
                        />
                      </label>
                    </div>
                  </div>

                  <div className="space-y-2 rounded-lg border border-slate-200 bg-white p-2.5 dark:border-slate-700 dark:bg-slate-900">
                    <div className="flex items-center justify-between text-[11px] font-medium text-slate-700 dark:text-slate-200">
                      <span>استدارة رسائلك</span>
                      <span className="font-mono-tabular">{uiState.messageStyle.userRadiusPx ?? 16}px</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={40}
                      step={1}
                      value={uiState.messageStyle.userRadiusPx ?? 16}
                      onChange={(e) =>
                        onApplyUiCommand({ action: 'style_messages', messageStyle: { userRadiusPx: Number(e.target.value) } })
                      }
                      className="w-full accent-teal-700"
                    />
                    <div className="flex items-center justify-between gap-2 text-[10px] text-slate-600 dark:text-slate-300">
                      <label className="inline-flex items-center gap-1">
                        <span>خلفية</span>
                        <input
                          type="color"
                          value={/^#[0-9a-f]{6}$/i.test(uiState.messageStyle.userBgColor || '') ? uiState.messageStyle.userBgColor! : '#0f172a'}
                          onChange={(e) => onApplyUiCommand({ action: 'style_messages', messageStyle: { userBgColor: e.target.value } })}
                          className="h-5 w-7 cursor-pointer border-0 bg-transparent"
                        />
                      </label>
                      <label className="inline-flex items-center gap-1">
                        <span>نص</span>
                        <input
                          type="color"
                          value={/^#[0-9a-f]{6}$/i.test(uiState.messageStyle.userTextColor || '') ? uiState.messageStyle.userTextColor! : '#ffffff'}
                          onChange={(e) => onApplyUiCommand({ action: 'style_messages', messageStyle: { userTextColor: e.target.value } })}
                          className="h-5 w-7 cursor-pointer border-0 bg-transparent"
                        />
                      </label>
                      <label className="inline-flex items-center gap-1">
                        <span>إطار</span>
                        <input
                          type="color"
                          value={/^#[0-9a-f]{6}$/i.test(uiState.messageStyle.userBorderColor || '') ? uiState.messageStyle.userBorderColor! : '#0f172a'}
                          onChange={(e) => onApplyUiCommand({ action: 'style_messages', messageStyle: { userBorderColor: e.target.value } })}
                          className="h-5 w-7 cursor-pointer border-0 bg-transparent"
                        />
                      </label>
                    </div>
                  </div>
                </div>

                <label className="block space-y-1">
                  <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                    CSS حر مباشر (يطبَّق على أي عنصر في التطبيق)
                  </span>
                  <textarea
                    dir="ltr"
                    rows={3}
                    defaultValue={uiState.customCss || ''}
                    key={`css-${uiState.updatedAt}`}
                    onBlur={(e) => onApplyUiCommand({ action: 'set_custom_css', customCss: e.target.value })}
                    placeholder="/* اكتب أي CSS مخصص هنا... */"
                    className="w-full rounded-lg border border-slate-300 bg-white p-2 font-mono text-[11px] text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-teal-200"
                  />
                </label>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 items-center">
                  <label className="block text-[11px] text-slate-700 dark:text-slate-300">
                    عرض القائمة الجانبية: <span className="font-mono-tabular font-semibold">{uiState.windowSizes.sidebarWidthPx ?? 288}px</span>
                    <input
                      type="range"
                      min={200}
                      max={420}
                      step={8}
                      value={uiState.windowSizes.sidebarWidthPx ?? 288}
                      onChange={(e) =>
                        onApplyUiCommand({ action: 'resize_window', windowSizes: { sidebarWidthPx: Number(e.target.value) } })
                      }
                      className="mt-1 w-full accent-teal-700"
                    />
                  </label>
                  <div className="flex flex-wrap items-center gap-3 text-[11px]">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={uiState.messageStyle.hideTimestamps}
                        onChange={(e) =>
                          onApplyUiCommand({ action: 'style_messages', messageStyle: { hideTimestamps: e.target.checked } })
                        }
                        className="accent-teal-700"
                      />
                      <span>إخفاء الوقت</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={uiState.messageStyle.hideCopyButton}
                        onChange={(e) =>
                          onApplyUiCommand({ action: 'style_messages', messageStyle: { hideCopyButton: e.target.checked } })
                        }
                        className="accent-teal-700"
                      />
                      <span>إخفاء زر النسخ</span>
                    </label>
                  </div>
                </div>

                {(uiState.stylePatches.length > 0 || uiState.textOverrides.length > 0 || uiState.hiddenSelectors.length > 0) && (
                  <p className="text-[11px] text-teal-800 dark:text-teal-300 font-mono-tabular">
                    تعديلات DOM الحية: {uiState.stylePatches.length} CSS · {uiState.textOverrides.length} نصوص · {uiState.hiddenSelectors.length} محددات مخفية
                  </p>
                )}
              </div>

              <button
                type="button"
                onClick={() => onApplyUiCommand({ action: 'reset_ui' })}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>استعادة المظهر والترتيب الافتراضي</span>
              </button>
            </div>
          )}

          {tab === 'widgets' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-900/60">
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  الأدوات الديناميكية تُبنى من الصفر حسب طلبك فقط (لا توجد قوالب جاهزة مفروضة).
                </p>
                {widgets.length > 0 && (
                  <button
                    type="button"
                    onClick={() => onApplyWidgetCommand({ action: 'clear_all' })}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>إزالة الكل</span>
                  </button>
                )}
              </div>

              {widgets.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500 dark:border-slate-700">
                  لا توجد أدوات مثبتة على الشاشة حالياً. اطلب من نواة بناء أي أداة تفاعلية أو زر أو لوحة تريدها من الصفر.
                </div>
              ) : (
                <div className="space-y-2">
                  {widgets.map((w) => (
                    <div
                      key={w.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-900"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold text-slate-900 dark:text-slate-100 truncate">{w.title}</p>
                        <p className="text-[11px] text-slate-500 font-mono-tabular">
                          {WIDGET_POSITION_LABELS[w.position]} · {w.widthPx}×{w.heightPx}px · {w.minimized ? 'مصغّرة' : 'ظاهرة'}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => onApplyWidgetCommand({ action: w.minimized ? 'restore' : 'minimize', id: w.id })}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                        >
                          {w.minimized ? (
                            <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          <span>{w.minimized ? 'توسيع' : 'تصغير'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onApplyWidgetCommand({ action: 'remove', id: w.id })}
                          aria-label="حذف الأداة"
                          className="rounded-md p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!wTitle.trim() || !wHtml.trim()) return;
                  onApplyWidgetCommand({
                    action: 'create_or_update',
                    title: wTitle.trim(),
                    position: wPos,
                    html: wHtml,
                    css: wCss,
                    js: wJs,
                  });
                  setWTitle('');
                  setWHtml('');
                  setWCss('');
                  setWJs('');
                }}
                className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 sm:grid-cols-2 dark:border-slate-800 dark:bg-slate-800/40"
              >
                <p className="text-xs font-semibold text-slate-700 dark:text-slate-300 sm:col-span-2">
                  إنشاء أداة معزولة يدوياً (HTML / CSS / JS)
                </p>
                <input
                  value={wTitle}
                  onChange={(e) => setWTitle(e.target.value)}
                  placeholder="اسم الأداة..."
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  required
                />
                <select
                  value={wPos}
                  onChange={(e) => setWPos(e.target.value as WidgetPosition)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                >
                  {ALL_WIDGET_POSITIONS.map((p) => (
                    <option key={p} value={p}>
                      {WIDGET_POSITION_LABELS[p]}
                    </option>
                  ))}
                </select>
                <textarea
                  dir="ltr"
                  rows={2}
                  value={wHtml}
                  onChange={(e) => setWHtml(e.target.value)}
                  placeholder="<div>محتوى الأداة HTML</div>"
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-left sm:col-span-2 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  required
                />
                <textarea
                  dir="ltr"
                  rows={2}
                  value={wCss}
                  onChange={(e) => setWCss(e.target.value)}
                  placeholder="CSS اختياري..."
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-left dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
                <textarea
                  dir="ltr"
                  rows={2}
                  value={wJs}
                  onChange={(e) => setWJs(e.target.value)}
                  placeholder="JS اختياري (متاح: window.nawaWidget)"
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-left dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
                <button
                  type="submit"
                  className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg bg-teal-700 px-3 py-2 text-xs font-medium text-white hover:bg-teal-800 sm:col-span-2"
                >
                  <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>تثبيت الأداة على الشاشة الآن</span>
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
