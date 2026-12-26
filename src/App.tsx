import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Cpu,
  Clapperboard,
  Download,
  ExternalLink,
  Film,
  Globe,
  HardDriveDownload,
  Image as ImageIcon,
  ImagePlus,
  KeyRound,
  Layers,
  Link2,
  Loader2,
  Lock,
  MessageSquare,
  MonitorPlay,
  RotateCcw,
  Send,
  Share2,
  SlidersHorizontal,
  Square,
  WifiOff,
  X,
} from 'lucide-react';
import { ConversationsSidebar } from './components/ConversationsSidebar';
import { Header, type WorkspaceMode } from './components/Header';
import { InstallAppModal } from './components/InstallAppModal';
import {
  LiveScreenPanel,
  type LiveScreenPanelHandle,
} from './components/LiveScreenPanel';
import { MemoryTransferModal } from './components/MemoryTransferModal';
import { MessageItem } from './components/MessageItem';
import { OfflineDownloadModal } from './components/OfflineDownloadModal';
import { ShareTrainModal } from './components/ShareTrainModal';
import {
  SmartControlCenterModal,
  type SmartCenterTab,
} from './components/SmartControlCenterModal';
import { DynamicWidgetLayer } from './components/DynamicWidgetLayer';
import { OverlordHudModal } from './components/OverlordHudModal';
import { TermuxTerminalModal } from './components/TermuxTerminalModal';
import { VideoEditorDrawer } from './components/VideoEditorDrawer';
import { SkydiveOverlay } from './components/SkydiveOverlay';
import { Animation2DStudioModal } from './components/Animation2DStudioModal';
import type { Animation2DScene } from './utils/animation2d';
import { usePWAInstall } from './hooks/usePWAInstall';
import { useSmartAutomator } from './hooks/useSmartAutomator';
import { useWebPush } from './hooks/useWebPush';
import {
  applyDynamicWidgetCommand,
  formatWidgetsContextForModel,
  loadDynamicWidgets,
  saveDynamicWidgets,
  type DynamicWidget,
  type DynamicWidgetCommand,
} from './utils/dynamicWidgets';
import {
  applyOverlordCommand,
  buildCombinedOverlordCss,
  formatOverlordContextForModel,
  loadOverlordState,
  saveOverlordState,
  type OverlordCommandInput,
  type OverlordHudState,
} from './utils/overlordHud';
import {
  createEmptyActivitySnapshot,
  formatActivityContextForModel,
  pushInteractionEvent,
  updateTypingActivity,
  type LiveAppActivitySnapshot,
} from './utils/activityTracker';
import {
  applyLaunchToExternalSession,
  detectAppFromUrl,
  formatExternalAppSessionForModel,
  loadExternalAppSession,
  loadOutsideAppContext,
  resolveExternalAppAction,
  saveExternalAppSession,
  saveOutsideAppContext,
  type ExternalAppAction,
  type ExternalAppSession,
  type OutsideAppContextSnapshot,
} from './utils/appLauncher';
import {
  addChallenge,
  completeChallenge,
  deleteChallenge,
  formatChallengeContextForModel,
  loadChallengeTrackerState,
  markChallengeMissed,
  pauseCommitmentTimer,
  recordMediaShare,
  recordNawaInteraction,
  resetCommitmentTimer,
  saveChallengeTrackerState,
  startCommitmentTimer,
  type ChallengeCategory,
  type ChallengeTrackerState,
} from './utils/challengeTracker';
import {
  computeReplyTypingDelayMs,
  parseOptionalMultiReplies,
} from './utils/multiReply';
import {
  formatTelemetryContextForModel,
  loadAutomationRules,
  saveAutomationRules,
  type AutomationActionType,
  type AutomationRule,
  type AutomationTriggerType,
} from './utils/smartAutomator';
import {
  applyUiControlCommand,
  buildUiCssVariables,
  formatDomContextForModel,
  generateUiOverridesCss,
  hasCustomUiColors,
  isDarkThemePreset,
  loadUiControlState,
  normalizeUiControlState,
  sanitizeCssSelector,
  saveUiControlState,
  shouldKeepCurrentConversationOnDeleteAll,
  type UiControlState,
  type UiDomCommand,
} from './utils/uiControl';
import { attachElementInteractions } from './utils/uiInteractions';
import {
  formatSecondsToTimecode,
  type ChatVideoResult,
  type VideoOutputFormat,
  type VideoProject,
  type VideoRenderJob,
} from './utils/videoEditor';
import {
  analyzeVideoProjectOnServerClient,
  isVideoFile,
  uploadVideoFileToNawa,
  type UploadProgressDetails,
} from './utils/videoUpload';
import { mergeMemoryEntries } from './utils/agentSync';
import { buildConversationDigest } from './utils/longTermMemory';
import {
  buildArtifactsContextText,
  type ArtifactContextSummary,
  type GeneratedAppItem,
  type GeneratedDataItem,
  type PreviewCommand,
} from './utils/commandEngine';
import {
  appendActivityEvent,
  buildLiveContextBlock,
  formatAwayDurationArabic,
  getRealTimeSnapshot,
  loadActivityLog,
  readLastActiveTimestamp,
  writeLastActiveTimestamp,
  type ActivityEvent,
  type ProactiveTriggerReason,
} from './utils/contextAwareness';
import {
  appendMessageToConversation,
  buildCrossConversationContext,
  createConversation,
  deleteConversationWithGuard,
  hasMeaningfulMessages,
  hashLockCode,
  lockConversationWithHash,
  mergeConversations,
  pickPreferredActiveConversationId,
  relockUnlockedConversationsOnExit,
  removeConversationLock,
  renameConversation,
  toggleHideConversation,
  togglePinConversation,
  updateMessagesInConversation,
  verifyLockCode,
  type Conversation,
} from './utils/conversations';
import type { LiveVideoSource } from './utils/liveStreamUtils';
import {
  loadBackupFromIndexedDB,
  saveBackupToIndexedDB,
} from './utils/indexedDbBackup';
import { generateLocalAiReply } from './utils/localAiClient';
import {
  buildSystemInstruction,
  detectWebLearnPrefix,
  findMemoryMatches,
  parseTeachCommand,
  shouldRouteToWebLearn,
  upsertMemoryEntry,
  type MemoryEntry,
} from './utils/memoryEngine';
import {
  buildMemoryExportPayload,
  extractMemoryLinkToken,
  formatImportedDigestsAsMemory,
  type MemoryExportPayload,
} from './utils/memoryTransfer';
import {
  prepareMediaFiles,
  safeParseJson,
  serializeMediaPayloadsForRequest,
  type PreparedMediaPayload,
} from './utils/mediaUtils';
import {
  ensureFilenameWithExtension,
  normalizeFileExtension,
  type GeneratedFileItem,
} from './utils/scriptStudio';
import { findStrictTaughtOfflineReply } from './utils/offlineEngine';
import {
  getStoredDownloadedModelId,
  getStoredForceLocalAi,
  isModelCachedInBrowser,
  setStoredDownloadedModelId,
  setStoredForceLocalAi,
} from './utils/offlineModelCatalog';
import {
  extractAgentIdFromInput,
  getOrCreateAgentId,
  loadConversations,
  loadDeletedConversationIds,
  loadMemoryEntries,
  saveConversations,
  saveDeletedConversationIds,
  saveMemoryEntries,
  setStoredAgentId,
  type ChatMessage,
  type MessageOrigin,
} from './utils/storage';
import { type ExternalLinkItem } from './utils/urlSafety';
import {
  buildExternalSessionIdForConv,
  clearConvMapKey,
  isRequestTimeoutAbort,
  isUserStopAbort,
  REQUEST_TIMEOUT_REASON,
  resolveClientTimeoutMs,
  setConvMapValue,
  USER_STOP_REASON,
  type ChatLoadingKind,
} from './utils/chatRequestState';

interface FailedPromptEntry {
  text: string;
  mode: WorkspaceMode;
  conversationId: string;
  media?: PreparedMediaPayload[];
}

function makeId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export default function App() {
  const [mode, setMode] = useState<WorkspaceMode>('chat');
  const [agentId, setAgentId] = useState<string>(() => getOrCreateAgentId());
  const [entries, setEntries] = useState<MemoryEntry[]>(() => loadMemoryEntries());
  const [initialChatState] = useState(() => loadConversations());
  const [conversations, setConversations] = useState<Conversation[]>(
    initialChatState.conversations
  );
  const [activeConversationId, setActiveConversationId] = useState<string>(
    initialChatState.activeId
  );
  const [deletedIds, setDeletedIds] = useState<string[]>(() =>
    loadDeletedConversationIds()
  );
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);

  const [input, setInput] = useState('');
  const [pendingMedia, setPendingMedia] = useState<PreparedMediaPayload[]>([]);
  const [loadingKindByConv, setLoadingKindByConv] = useState<
    Record<string, ChatLoadingKind>
  >({});
  const [proactiveByConv, setProactiveByConv] = useState<
    Record<string, boolean>
  >({});
  const [errorByConv, setErrorByConv] = useState<Record<string, string>>({});
  const [failedPromptByConv, setFailedPromptByConv] = useState<
    Record<string, FailedPromptEntry>
  >({});

  const loadingKindByConvRef = useRef(loadingKindByConv);
  loadingKindByConvRef.current = loadingKindByConv;
  const abortControllersByConvRef = useRef<Map<string, AbortController>>(
    new Map()
  );
  const proactiveAbortByConvRef = useRef<Map<string, AbortController>>(
    new Map()
  );
  const scheduledChatTimersRef = useRef<number[]>([]);

  const setLoadingForConv = useCallback(
    (convId: string, kind: ChatLoadingKind | null) => {
      if (!convId) return;
      loadingKindByConvRef.current = kind
        ? setConvMapValue(loadingKindByConvRef.current, convId, kind)
        : clearConvMapKey(loadingKindByConvRef.current, convId);
      setLoadingKindByConv((prev) =>
        kind ? setConvMapValue(prev, convId, kind) : clearConvMapKey(prev, convId)
      );
    },
    []
  );

  const setProactiveForConv = useCallback((convId: string, active: boolean) => {
    if (!convId) return;
    setProactiveByConv((prev) =>
      active
        ? setConvMapValue(prev, convId, true)
        : clearConvMapKey(prev, convId)
    );
  }, []);

  const setErrorForConv = useCallback((convId: string, msg: string | null) => {
    if (!convId) return;
    setErrorByConv((prev) =>
      msg ? setConvMapValue(prev, convId, msg) : clearConvMapKey(prev, convId)
    );
  }, []);

  const setFailedPromptForConv = useCallback(
    (convId: string, failed: FailedPromptEntry | null) => {
      if (!convId) return;
      setFailedPromptByConv((prev) =>
        failed
          ? setConvMapValue(prev, convId, failed)
          : clearConvMapKey(prev, convId)
      );
    },
    []
  );

  const [isShareOpen, setIsShareOpen] = useState(false);
  const [isMemoryTransferOpen, setIsMemoryTransferOpen] = useState(false);
  const [memoryTransferBanner, setMemoryTransferBanner] = useState<string | null>(
    null
  );
  const [isInstallGuideOpen, setIsInstallGuideOpen] = useState(false);
  const [isOfflineModalOpen, setIsOfflineModalOpen] = useState(false);
  const [isLiveScreenOpen, setIsLiveScreenOpen] = useState(false);
  const [isLiveStreaming, setIsLiveStreaming] = useState(false);
  const [isVideoEditorOpen, setIsVideoEditorOpen] = useState(false);
  const [videoEditorProjectId, setVideoEditorProjectId] = useState<string | null>(null);
  const [isSkydiveOpen, setIsSkydiveOpen] = useState(false);
  const [isAnimationStudioOpen, setIsAnimationStudioOpen] = useState(false);
  const [studioInitialScene, setStudioInitialScene] = useState<Animation2DScene | null>(null);
  const [isTermuxOpen, setIsTermuxOpen] = useState(false);
  const [termuxInitialCommand, setTermuxInitialCommand] = useState<string | null>(null);
  const [themeMode, setThemeMode] = useState<'light' | 'dark' | 'system'>('light');
  const [fontScale, setFontScale] = useState<'small' | 'normal' | 'large'>('normal');
  const [uiControlState, setUiControlState] = useState<UiControlState>(() =>
    loadUiControlState()
  );
  const [automationRules, setAutomationRules] = useState<AutomationRule[]>(() =>
    loadAutomationRules()
  );
  const [challengeState, setChallengeState] = useState<ChallengeTrackerState>(() =>
    loadChallengeTrackerState()
  );
  const challengeStateRef = useRef(challengeState);
  challengeStateRef.current = challengeState;
  const [dynamicWidgets, setDynamicWidgets] = useState<DynamicWidget[]>(() =>
    loadDynamicWidgets()
  );
  const dynamicWidgetsRef = useRef(dynamicWidgets);
  dynamicWidgetsRef.current = dynamicWidgets;
  const domOriginalTextRef = useRef<Map<Element, string>>(new Map());
  const domOriginalPlaceholderRef = useRef<Map<Element, string>>(new Map());
  const serverUiHydratedRef = useRef(false);
  const lastSyncedUiRevRef = useRef(0);
  const skipNextUiPushRef = useRef(false);
  const skipNextWidgetsPushRef = useRef(false);
  const uiPushTimerRef = useRef<number | null>(null);
  const widgetsPushTimerRef = useRef<number | null>(null);
  const uiControlStateRef = useRef(uiControlState);
  uiControlStateRef.current = uiControlState;
  const webPush = useWebPush();
  const [isSmartCenterOpen, setIsSmartCenterOpen] = useState(false);
  const [smartCenterTab, setSmartCenterTab] = useState<SmartCenterTab>('challenges');
  const [activeVideoProject, setActiveVideoProject] = useState<VideoProject | null>(null);
  const conversationVideoIdsRef = useRef<Record<string, string>>(
    (() => {
      if (typeof window === 'undefined') return {};
      try {
        const raw = window.localStorage.getItem('nawa-conv-video-ids');
        const parsed = raw ? JSON.parse(raw) : {};
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
          ? (parsed as Record<string, string>)
          : {};
      } catch {
        return {};
      }
    })()
  );
  const [overlordState, setOverlordState] = useState<OverlordHudState>(() =>
    loadOverlordState()
  );
  const overlordStateRef = useRef(overlordState);
  overlordStateRef.current = overlordState;
  const [isOverlordHudOpen, setIsOverlordHudOpen] = useState(false);
  const [liveActivity, setLiveActivity] = useState<LiveAppActivitySnapshot>(() =>
    createEmptyActivitySnapshot()
  );
  const liveActivityRef = useRef(liveActivity);
  liveActivityRef.current = liveActivity;
  const [externalAppSession, setExternalAppSession] = useState<ExternalAppSession | null>(() =>
    loadExternalAppSession()
  );
  const externalAppSessionRef = useRef<ExternalAppSession | null>(externalAppSession);
  externalAppSessionRef.current = externalAppSession;
  const [outsideAppContext, setOutsideAppContext] = useState<OutsideAppContextSnapshot | null>(() =>
    loadOutsideAppContext()
  );
  const outsideAppContextRef = useRef<OutsideAppContextSnapshot | null>(outsideAppContext);
  outsideAppContextRef.current = outsideAppContext;
  const [pendingExternalAppLaunch, setPendingExternalAppLaunch] = useState<{
    label: string;
    url: string;
    exact?: boolean;
  } | null>(null);
  const nawaSelfActionsRef = useRef<Array<{ at: number; summary: string }>>([]);
  const recordNawaSelfAction = useCallback((summary: string) => {
    const clean = summary.trim().slice(0, 140);
    if (!clean) return;
    nawaSelfActionsRef.current = [{ at: Date.now(), summary: clean }, ...nawaSelfActionsRef.current].slice(0, 12);
  }, []);
  const [videoUploadProgress, setVideoUploadProgress] = useState<{
    filename: string;
    percent: number;
    phase: 'init' | 'uploading' | 'processing' | 'analyzing';
    details?: UploadProgressDetails;
  } | null>(null);
  const videoUploadInputRef = useRef<HTMLInputElement | null>(null);
  const isLiveStreamingRef = useRef(false);
  isLiveStreamingRef.current = isLiveStreaming;
  const [activeLiveSource, setActiveLiveSource] =
    useState<LiveVideoSource>('screen');
  const livePanelRef = useRef<LiveScreenPanelHandle | null>(null);
  const [liveArtifactStates, setLiveArtifactStates] = useState<
    Record<string, Record<string, unknown>>
  >({});
  const liveArtifactStatesRef = useRef(liveArtifactStates);
  liveArtifactStatesRef.current = liveArtifactStates;
  const [activePreviewCommands, setActivePreviewCommands] = useState<
    PreviewCommand[]
  >([]);
  const lastArtifactNotifyAtRef = useRef<number>(0);
  const [downloadedModelId, setDownloadedModelId] = useState<string | null>(() =>
    getStoredDownloadedModelId()
  );
  const [forceLocalAi, setForceLocalAi] = useState<boolean>(() =>
    getStoredForceLocalAi()
  );
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSyncedCount, setLastSyncedCount] = useState<number | null>(null);
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [activityEvents, setActivityEvents] = useState<ActivityEvent[]>(() =>
    loadActivityLog()
  );
  const [isForeground, setIsForeground] = useState<boolean>(() =>
    typeof document === 'undefined' ? true : !document.hidden
  );
  const [isPreparingMedia, setIsPreparingMedia] = useState(false);

  // Ephemeral session-unlocked conversation IDs (never persisted)
  const [unlockedIds, setUnlockedIds] = useState<string[]>([]);
  const unlockedIdsRef = useRef(unlockedIds);
  unlockedIdsRef.current = unlockedIds;
  const [unlockCodeInput, setUnlockCodeInput] = useState('');
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [isUnlocking, setIsUnlocking] = useState(false);

  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  const conversationsRef = useRef(conversations);
  conversationsRef.current = conversations;
  const activeConversationIdRef = useRef(activeConversationId);
  activeConversationIdRef.current = activeConversationId;
  const deletedIdsRef = useRef(deletedIds);
  deletedIdsRef.current = deletedIds;
  const activityEventsRef = useRef(activityEvents);
  activityEventsRef.current = activityEvents;
  const isForegroundRef = useRef(isForeground);
  isForegroundRef.current = isForeground;
  const forceLocalAiRef = useRef(forceLocalAi);
  forceLocalAiRef.current = forceLocalAi;
  const backgroundedAtRef = useRef<number | null>(null);
  const lastProactiveAtRef = useRef<number>(0);

  const activeConversation = useMemo(
    () =>
      conversations.find((c) => c.id === activeConversationId) ??
      conversations[0],
    [conversations, activeConversationId]
  );

  const currentConvId = activeConversation?.id ?? activeConversationId;
  const loadingKind: ChatLoadingKind =
    loadingKindByConv[currentConvId] ?? 'thinking';
  const isLoading = Boolean(loadingKindByConv[currentConvId]);
  const isProactiveThinking = Boolean(proactiveByConv[currentConvId]);
  const errorMsg = errorByConv[currentConvId] ?? null;
  const lastFailedPrompt = failedPromptByConv[currentConvId] ?? null;

  const externalSessionId = useMemo(
    () => buildExternalSessionIdForConv(activeConversation?.id, agentId),
    [activeConversation?.id, agentId]
  );
  const externalSessionIdRef = useRef(externalSessionId);
  externalSessionIdRef.current = externalSessionId;

  const isActiveConversationLocked = Boolean(
    activeConversation?.isLocked &&
      !unlockedIds.includes(activeConversation.id)
  );

  const messages = isActiveConversationLocked
    ? []
    : activeConversation?.messages ?? [];

  const collectArtifactsContextText = useCallback(
    (
      convMessages: ChatMessage[],
      statesMap: Record<string, Record<string, unknown>>
    ): string => {
      const byId = new Map<string, ArtifactContextSummary>();
      for (const msg of convMessages) {
        for (const app of msg.generatedApps ?? []) {
          if (app.kind === 'browser') continue;
          byId.set(app.artifactId, {
            artifactId: app.artifactId,
            kind: app.kind,
            title: app.title,
            sourceUrl: app.sourceUrl,
            snippet: app.htmlCode.slice(0, 2600),
            liveState: statesMap[app.artifactId],
          });
        }
        for (const ds of msg.generatedDatasets ?? []) {
          byId.set(ds.artifactId, {
            artifactId: ds.artifactId,
            kind: 'data',
            title: ds.title,
            snippet: JSON.stringify({
              columns: ds.columns,
              rows: ds.rows.slice(0, 15),
            }).slice(0, 2400),
          });
        }
        for (const file of msg.generatedFiles ?? []) {
          byId.set(file.id, {
            artifactId: file.id,
            kind: 'script',
            title: file.filename || file.title,
            format: file.format,
            snippet: file.content.slice(0, 2200),
          });
        }
      }
      return buildArtifactsContextText(Array.from(byId.values()));
    },
    []
  );

  const currentArtifactsContextText = useMemo(
    () => collectArtifactsContextText(messages, liveArtifactStates),
    [collectArtifactsContextText, messages, liveArtifactStates]
  );

  const currentLiveContextSnapshot = useMemo(
    () =>
      buildLiveContextBlock(getRealTimeSnapshot(), activityEvents, {
        mode,
        conversationTitle: activeConversation?.title || 'محادثة جديدة',
        isForeground,
        conversations,
      }),
    [
      activityEvents,
      mode,
      activeConversation?.title,
      isForeground,
      conversations,
    ]
  );

  const currentLiveHistory = useMemo(
    () =>
      messages.slice(-14).map((m) => ({
        role: m.role,
        text: m.text,
      })),
    [messages]
  );

  const currentLiveCrossContext = useMemo(
    () => buildCrossConversationContext(conversations, activeConversation?.id),
    [conversations, activeConversation?.id]
  );

  const latestActivePreviewTitle = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const app = messages[i]?.generatedApps?.[0];
      if (app?.title) return app.title;
    }
    return undefined;
  }, [messages]);

  const recordActivity = useCallback(
    (event: Omit<ActivityEvent, 'id' | 'timestamp'>) => {
      const ts = Date.now();
      writeLastActiveTimestamp(ts);
      setActivityEvents((prev) =>
        appendActivityEvent(prev, { ...event, timestamp: ts })
      );
    },
    []
  );

  const triggerProactiveGreeting = useCallback(
    async (
      targetConvId: string,
      reason: ProactiveTriggerReason,
      awayDurationMs?: number,
      options?: { topic?: string }
    ) => {
      const now = Date.now();
      if (
        reason !== 'new_conversation' &&
        reason !== 'scheduled_follow_up' &&
        now - lastProactiveAtRef.current < 2500
      ) {
        return;
      }

      const convList = conversationsRef.current;
      const targetConv =
        convList.find((c) => c.id === targetConvId) ?? convList[0];
      if (
        !targetConv ||
        targetConv.isHidden ||
        (targetConv.isLocked && !unlockedIdsRef.current.includes(targetConv.id))
      ) {
        return;
      }

      const lastMsg = targetConv.messages[targetConv.messages.length - 1];
      if (
        reason === 'entered_conversation' &&
        lastMsg?.origin === 'proactive' &&
        now - lastMsg.timestamp < 30_000
      ) {
        return;
      }
      if (reason === 'new_conversation' && targetConv.messages.length > 0) {
        return;
      }

      const effectiveReason: ProactiveTriggerReason =
        reason === 'entered_conversation' && targetConv.messages.length === 0
          ? 'new_conversation'
          : reason;

      lastProactiveAtRef.current = now;
      const snapshot = getRealTimeSnapshot(new Date(now));
      const initialMsgCount = targetConv.messages.length;

      let greetingBubbles: string[] = [];

      if (loadingKindByConvRef.current[targetConv.id]) {
        return;
      }

      if (
        typeof navigator !== 'undefined' &&
        navigator.onLine &&
        !forceLocalAiRef.current
      ) {
        proactiveAbortByConvRef.current.get(targetConv.id)?.abort(USER_STOP_REASON);
        const controller = new AbortController();
        proactiveAbortByConvRef.current.set(targetConv.id, controller);
        const timeoutId = window.setTimeout(
          () => controller.abort(REQUEST_TIMEOUT_REASON),
          8000
        );
        setProactiveForConv(targetConv.id, true);
        try {
          const liveContext = buildLiveContextBlock(
            snapshot,
            activityEventsRef.current,
            {
              mode: 'chat',
              conversationTitle: targetConv.title,
              isForeground: isForegroundRef.current,
              conversations: convList,
            }
          );
          const recentAssistantReplies = [
            ...convList
              .filter((c) => c.id !== targetConv.id)
              .flatMap((c) => c.messages.filter((m) => m.role === 'model' && m.text.trim().length > 0))
              .slice(-4),
            ...targetConv.messages
              .filter((m) => m.role === 'model' && m.text.trim().length > 0)
              .slice(-4),
          ]
            .slice(-8)
            .map((m) => m.text.trim().slice(0, 260));
          const res = await fetch('/api/proactive', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({
              reason: effectiveReason,
              conversationTitle: targetConv.title,
              recentMessages: targetConv.messages.slice(-10).map((m) => ({
                role: m.role,
                text: m.text,
              })),
              memoryEntries: entriesRef.current,
              crossConversationContext: buildCrossConversationContext(
                convList,
                targetConv.id
              ),
              liveContext,
              activityContext: formatActivityContextForModel(liveActivityRef.current),
              overlordContext: formatOverlordContextForModel(overlordStateRef.current),
              externalAppSessionContext: formatExternalAppSessionForModel(
                externalAppSessionRef.current,
                outsideAppContextRef.current,
                formatAwayDurationArabic(awayDurationMs)
              ),
              recentAssistantReplies,
              awayDurationText: formatAwayDurationArabic(awayDurationMs),
              topic: options?.topic,
            }),
          });
          if (res.ok) {
            const data = await safeParseJson(res);
            if (Array.isArray(data.replies) && data.replies.length > 0) {
              greetingBubbles = data.replies
                .filter((r: unknown): r is string => typeof r === 'string' && r.trim().length > 0)
                .map((r: string) => r.trim());
            } else if (typeof data.reply === 'string' && data.reply.trim().length > 0) {
              greetingBubbles = parseOptionalMultiReplies(data.reply.trim());
            }
          }
        } catch {
          // Only show real AI responses; never inject canned template text
        } finally {
          window.clearTimeout(timeoutId);
          if (proactiveAbortByConvRef.current.get(targetConv.id) === controller) {
            proactiveAbortByConvRef.current.delete(targetConv.id);
          }
          setProactiveForConv(targetConv.id, false);
        }

        if (controller.signal.aborted) {
          return;
        }
      }

      if (greetingBubbles.length === 0) return;

      for (let bi = 0; bi < greetingBubbles.length; bi++) {
        if (bi > 0) {
          const delayMs = computeReplyTypingDelayMs(greetingBubbles[bi], bi);
          await new Promise((resolve) => window.setTimeout(resolve, delayMs));
        }
        if (liveActivityRef.current.isTyping && effectiveReason === 'idle_check_in') {
          return;
        }

        const msgTs = Date.now();
        const proactiveMsg: ChatMessage = {
          id: makeId(),
          role: 'model',
          text: greetingBubbles[bi],
          timestamp: msgTs,
          origin: 'proactive',
        };

        let shouldStop = false;
        setConversations((prev) => {
          const currentTarget = prev.find((c) => c.id === targetConv.id);
          if (!currentTarget) {
            shouldStop = true;
            return prev;
          }
          if (
            bi === 0 &&
            effectiveReason === 'new_conversation' &&
            currentTarget.messages.length > 0
          ) {
            shouldStop = true;
            return prev;
          }
          const hasNewUserMsgSinceTrigger = currentTarget.messages
            .slice(initialMsgCount)
            .some((m) => m.role === 'user');
          if (hasNewUserMsgSinceTrigger) {
            shouldStop = true;
            return prev;
          }

          if (bi === 0) {
            const latest = currentTarget.messages[currentTarget.messages.length - 1];
            if (
              latest?.origin === 'proactive' &&
              (effectiveReason === 'returned_from_background' ||
                effectiveReason === 'reopened_app')
            ) {
              return prev.map((c) =>
                c.id === targetConv.id
                  ? {
                      ...c,
                      messages: [...c.messages.slice(0, -1), proactiveMsg],
                      updatedAt: msgTs,
                    }
                  : c
              );
            }
          }
          return appendMessageToConversation(prev, targetConv.id, proactiveMsg);
        });
        if (shouldStop) break;
      }
    },
    [setProactiveForConv]
  );

  // Recover & merge any older backup stored in IndexedDB on startup
  useEffect(() => {
    let cancelled = false;
    void loadBackupFromIndexedDB().then((backup) => {
      if (cancelled || !backup) return;
      if (backup.agentId && backup.agentId !== agentId) return;
      if (Array.isArray(backup.entries) && backup.entries.length > 0) {
        const { merged, addedCount } = mergeMemoryEntries(
          entriesRef.current,
          backup.entries
        );
        if (addedCount > 0) {
          setEntries(merged);
        }
      }
      if (Array.isArray(backup.conversations) && backup.conversations.length > 0) {
        const hadLocalMessages = conversationsRef.current.some(
          (c) => c.messages.length > 0
        );
        const backupHasMessages = backup.conversations.some(
          (c) => c.messages.length > 0
        );
        const localBase =
          !hadLocalMessages && backupHasMessages
            ? []
            : conversationsRef.current;
        const mergedConvs = mergeConversations(
          localBase,
          backup.conversations,
          deletedIdsRef.current
        );
        if (
          !hadLocalMessages ||
          mergedConvs.length !== conversationsRef.current.length ||
          mergedConvs.some(
            (c, i) =>
              c.messages.length !==
              (conversationsRef.current[i]?.messages.length ?? 0)
          )
        ) {
          setConversations(mergedConvs);
          if (
            !hadLocalMessages ||
            !mergedConvs.some((c) => c.id === activeConversationIdRef.current)
          ) {
            setActiveConversationId(
              pickPreferredActiveConversationId(
                mergedConvs,
                activeConversationIdRef.current
              )
            );
          }
        }
      }
    });
    return () => {
      cancelled = true;
    };
  }, [agentId]);

  useEffect(() => {
    saveMemoryEntries(entries);
  }, [entries]);

  useEffect(() => {
    saveDeletedConversationIds(deletedIds);
  }, [deletedIds]);

  useEffect(() => {
    if (conversations.length > 0 && activeConversationId) {
      saveConversations(conversations, activeConversationId);
    }
  }, [conversations, activeConversationId]);

  // Mirror state to IndexedDB for resilience across updates and PWA installs
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void saveBackupToIndexedDB({
        agentId,
        entries,
        conversations,
        activeConversationId,
        updatedAt: Date.now(),
      });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [agentId, entries, conversations, activeConversationId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, activeConversationId, isLoading]);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Track app open, background/foreground switches, exit & proactive greetings
  useEffect(() => {
    const prevActiveAt = readLastActiveTimestamp();
    const awayOnOpenMs = prevActiveAt ? Math.max(0, Date.now() - prevActiveAt) : 0;
    const awayOnOpenLabel = formatAwayDurationArabic(awayOnOpenMs);
    recordActivity({
      type: 'app_opened',
      label:
        awayOnOpenMs >= 15_000 && awayOnOpenLabel
          ? `فتحت التطبيق من جديد بعد غياب ${awayOnOpenLabel}`
          : 'فتحت التطبيق الآن',
      awayDurationMs: awayOnOpenMs > 0 ? awayOnOpenMs : undefined,
      conversationId: activeConversationIdRef.current,
    });

    const initialGreetingTimer = window.setTimeout(() => {
      const currId = activeConversationIdRef.current;
      const currConv = conversationsRef.current.find((c) => c.id === currId);
      if (!currConv) return;
      if (currConv.messages.length === 0) {
        triggerProactiveGreeting(
          currId,
          awayOnOpenMs >= 15_000 ? 'reopened_app' : 'new_conversation',
          awayOnOpenMs >= 15_000 ? awayOnOpenMs : undefined
        );
      } else if (awayOnOpenMs >= 15_000) {
        triggerProactiveGreeting(currId, 'reopened_app', awayOnOpenMs);
      }
    }, 750);

    const relockAllNow = () => {
      if (unlockedIdsRef.current.length === 0) return;
      const relocked = relockUnlockedConversationsOnExit(unlockedIdsRef.current);
      unlockedIdsRef.current = relocked;
      setUnlockedIds(relocked);
      setUnlockCodeInput('');
      setUnlockError(null);
    };

    // Ingest PWA Share Target query parameters when user shares from YouTube/TikTok/etc.
    try {
      const params = new URLSearchParams(window.location.search);
      const sharedTitle = (params.get('shared_title') || '').trim().slice(0, 200);
      const sharedText = (params.get('shared_text') || '').trim().slice(0, 600);
      const rawSharedUrl = (params.get('shared_url') || '').trim();
      const embeddedUrl =
        rawSharedUrl ||
        (sharedText.match(/https?:\/\/[^\s<>'"]+/i)?.[0] ?? '');
      if (sharedTitle || sharedText || embeddedUrl) {
        const isSafeScheme = embeddedUrl && !/^(?:javascript|vbscript|file|data):/i.test(embeddedUrl);
        const safeUrl = isSafeScheme ? embeddedUrl : undefined;
        const detectedApp = safeUrl ? detectAppFromUrl(safeUrl) : null;
        const snap: OutsideAppContextSnapshot = {
          source: 'share_target',
          appLabel: detectedApp?.label,
          url: safeUrl,
          title: sharedTitle || undefined,
          text: sharedText || undefined,
          timestamp: Date.now(),
        };
        outsideAppContextRef.current = snap;
        setOutsideAppContext(snap);
        saveOutsideAppContext(snap);
        if (safeUrl) {
          const resolved = resolveExternalAppAction(
            { url: safeUrl, action: 'open_url', query: sharedTitle || undefined },
            { activeSession: externalAppSessionRef.current }
          );
          if (resolved) {
            const nextSession = applyLaunchToExternalSession(
              externalAppSessionRef.current,
              resolved,
              sharedTitle || resolved.appLabel
            );
            externalAppSessionRef.current = nextSession;
            setExternalAppSession(nextSession);
            saveExternalAppSession(nextSession);
          }
        }
        setMemoryTransferBanner(
          `تم استلام سياق من ${detectedApp?.label || 'تطبيق خارجي'}${sharedTitle ? `: ${sharedTitle}` : ''}`
        );
        params.delete('shared_title');
        params.delete('shared_text');
        params.delete('shared_url');
        const cleanQuery = params.toString();
        window.history.replaceState(
          null,
          '',
          `${window.location.pathname}${cleanQuery ? `?${cleanQuery}` : ''}${window.location.hash}`
        );
      }
    } catch {
      // ignore malformed URL params
    }

    const syncOutsideContextFromServer = async () => {
      try {
        const r = await fetch('/api/outside-context');
        if (!r.ok) return;
        const d = (await r.json()) as { ok?: boolean; context?: OutsideAppContextSnapshot | null };
        const incoming = d?.context;
        if (!incoming || typeof incoming.timestamp !== 'number') return;
        const prevTs = outsideAppContextRef.current?.timestamp ?? 0;
        if (incoming.timestamp > prevTs) {
          outsideAppContextRef.current = incoming;
          setOutsideAppContext(incoming);
          saveOutsideAppContext(incoming);
        }
      } catch {
        // ignore offline
      }
    };
    void syncOutsideContextFromServer();

    const onVisibilityChange = () => {
      if (document.hidden) {
        setIsForeground(false);
        relockAllNow();
        const now = Date.now();
        backgroundedAtRef.current = now;
        writeLastActiveTimestamp(now);
        recordActivity({
          type: 'app_backgrounded',
          label: 'وضعت التطبيق في الخلفية أو انتقلت لتطبيق آخر',
          conversationId: activeConversationIdRef.current,
        });
      } else {
        setIsForeground(true);
        const now = Date.now();
        const awayMs = backgroundedAtRef.current
          ? Math.max(0, now - backgroundedAtRef.current)
          : 0;
        backgroundedAtRef.current = null;
        const awayLabel = formatAwayDurationArabic(awayMs);
        recordActivity({
          type: 'app_foregrounded',
          label:
            awayMs >= 2000 && awayLabel
              ? `عدت إلى التطبيق بعد ${awayLabel}`
              : 'عدت إلى واجهة التطبيق',
          awayDurationMs: awayMs > 0 ? awayMs : undefined,
          conversationId: activeConversationIdRef.current,
        });
        const activeConv = conversationsRef.current.find(
          (c) => c.id === activeConversationIdRef.current
        );
        const isLockedNow = Boolean(
          activeConv?.isLocked &&
            !unlockedIdsRef.current.includes(activeConv.id)
        );
        void syncOutsideContextFromServer().finally(() => {
          if (awayMs >= 4000 && !isLiveStreamingRef.current && !isLockedNow) {
            triggerProactiveGreeting(
              activeConversationIdRef.current,
              'returned_from_background',
              awayMs
            );
          }
        });
      }
    };

    const onExit = () => {
      relockAllNow();
      const now = Date.now();
      writeLastActiveTimestamp(now);
      setActivityEvents((prev) =>
        appendActivityEvent(prev, {
          type: 'app_exited',
          timestamp: now,
          label: 'خرجت من التطبيق أو أغلقت الصفحة',
          conversationId: activeConversationIdRef.current,
        })
      );
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onExit);
    window.addEventListener('beforeunload', onExit);

    return () => {
      window.clearTimeout(initialGreetingTimer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onExit);
      window.removeEventListener('beforeunload', onExit);
    };
  }, [recordActivity, triggerProactiveGreeting]);

  useEffect(() => {
    if (typeof document === 'undefined' || !agentId) return;
    let link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    if (!link) {
      link = document.createElement('link');
      link.rel = 'manifest';
      document.head.appendChild(link);
    }
    link.href = `/manifest.webmanifest?agent=${encodeURIComponent(agentId)}`;
  }, [agentId]);

  useEffect(() => {
    if (!downloadedModelId || typeof caches === 'undefined') return;
    let cancelled = false;
    void isModelCachedInBrowser(downloadedModelId).then((exists) => {
      if (!cancelled && !exists) {
        setStoredDownloadedModelId(null);
        setDownloadedModelId(null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [downloadedModelId]);

  const syncWithPublicEndpoint = useCallback(
    async (targetAgentId = agentId): Promise<number> => {
      if (!navigator.onLine) return 0;
      setIsSyncing(true);
      try {
        const res = await fetch(
          `/api/agent/${encodeURIComponent(targetAgentId)}/sync`
        );
        if (!res.ok) return 0;
        const data = await safeParseJson(res);
        const remoteEntries = Array.isArray(data.entries)
          ? (data.entries as MemoryEntry[])
          : [];
        const remoteConversations = Array.isArray(data.conversations)
          ? (data.conversations as Conversation[])
          : [];
        const remoteDeletedIds = Array.isArray(data.deletedConversationIds)
          ? data.deletedConversationIds.filter(
              (x): x is string => typeof x === 'string'
            )
          : [];
        const combinedDeletedIds = Array.from(
          new Set([...deletedIdsRef.current, ...remoteDeletedIds])
        );
        if (combinedDeletedIds.length > deletedIdsRef.current.length) {
          setDeletedIds(combinedDeletedIds);
        }

        let changes = 0;

        if (remoteEntries.length > 0) {
          const { merged, addedCount } = mergeMemoryEntries(
            entriesRef.current,
            remoteEntries
          );
          if (addedCount > 0) {
            setEntries(merged);
            setLastSyncedCount(addedCount);
            changes += addedCount;
          }
        }

        if (
          remoteConversations.length > 0 ||
          combinedDeletedIds.length > 0
        ) {
          const hadLocalMessages = conversationsRef.current.some(
            (c) => c.messages.length > 0
          );
          const remoteHasMessages = remoteConversations.some(
            (c) => c.messages.length > 0
          );
          const localBase =
            !hadLocalMessages && remoteHasMessages
              ? []
              : conversationsRef.current;
          const mergedConvs = mergeConversations(
            localBase,
            remoteConversations,
            combinedDeletedIds
          );
          const beforeCount = conversationsRef.current.reduce(
            (sum, c) => sum + c.messages.length,
            0
          );
          const afterCount = mergedConvs.reduce(
            (sum, c) => sum + c.messages.length,
            0
          );
          const deletedLocallyRemoved =
            conversationsRef.current.some((c) =>
              combinedDeletedIds.includes(c.id)
            );
          if (
            (!hadLocalMessages && remoteHasMessages) ||
            afterCount > beforeCount ||
            mergedConvs.length > conversationsRef.current.length ||
            deletedLocallyRemoved
          ) {
            setConversations(mergedConvs);
            if (
              !hadLocalMessages ||
              !mergedConvs.some(
                (c) => c.id === activeConversationIdRef.current
              )
            ) {
              setActiveConversationId(
                pickPreferredActiveConversationId(
                  mergedConvs,
                  activeConversationIdRef.current
                )
              );
            }
            changes += Math.max(1, Math.abs(afterCount - beforeCount));
          }
        }

        return changes;
      } catch {
        return 0;
      } finally {
        setIsSyncing(false);
      }
    },
    [agentId]
  );

  // Push local entries + user-started conversations + deletedIds to server sync backup
  useEffect(() => {
    const meaningfulConversations = conversations.filter((c) =>
      hasMeaningfulMessages(c)
    );
    const hasMeaningfulState =
      entries.length > 0 ||
      meaningfulConversations.length > 0 ||
      deletedIds.length > 0;
    if (!isOnline || !hasMeaningfulState) return;
    const timer = window.setTimeout(() => {
      void fetch(`/api/agent/${encodeURIComponent(agentId)}/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entries,
          conversations: meaningfulConversations,
          deletedConversationIds: deletedIds,
        }),
      }).catch(() => {});
    }, 600);
    return () => window.clearTimeout(timer);
  }, [agentId, entries, conversations, deletedIds, isOnline]);

  useEffect(() => {
    void syncWithPublicEndpoint(agentId);
    const onFocus = () => {
      void syncWithPublicEndpoint(agentId);
    };
    window.addEventListener('focus', onFocus);
    const interval = window.setInterval(() => {
      void syncWithPublicEndpoint(agentId);
    }, 10000);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.clearInterval(interval);
    };
  }, [agentId, syncWithPublicEndpoint]);

  const handleRestoreFromAgentId = async (
    rawInput: string
  ): Promise<{ ok: boolean; message: string }> => {
    const parsedId = extractAgentIdFromInput(rawInput);
    if (!parsedId) {
      return {
        ok: false,
        message: 'الرمز أو الرابط غير صالح. يرجى التأكد من الرمز وإعادة المحاولة.',
      };
    }

    try {
      setStoredAgentId(parsedId);
      setAgentId(parsedId);
      const nonEmptyLocalConvs = conversationsRef.current.filter(
        (c) => c.messages.length > 0
      );
      const res = await fetch(`/api/agent/${encodeURIComponent(parsedId)}/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entries: entriesRef.current,
          conversations: nonEmptyLocalConvs,
          deletedConversationIds: deletedIdsRef.current,
        }),
      });
      if (!res.ok) {
        return {
          ok: false,
          message: 'تعذر الاتصال بالخادم لاستعادة النسخة حالياً.',
        };
      }
      const data = await safeParseJson(res);
      const remoteEntries = Array.isArray(data.entries)
        ? (data.entries as MemoryEntry[])
        : [];
      const remoteConvs = Array.isArray(data.conversations)
        ? (data.conversations as Conversation[])
        : [];
      const remoteDeletedIds = Array.isArray(data.deletedConversationIds)
        ? data.deletedConversationIds.filter(
            (x): x is string => typeof x === 'string'
          )
        : [];
      const combinedDeletedIds = Array.from(
        new Set([...deletedIdsRef.current, ...remoteDeletedIds])
      );
      setDeletedIds(combinedDeletedIds);

      const { merged } = mergeMemoryEntries(entriesRef.current, remoteEntries);
      const localBaseForMerge =
        nonEmptyLocalConvs.length === 0 &&
        remoteConvs.some((c) => c.messages.length > 0)
          ? []
          : conversationsRef.current;
      const mergedConvs = mergeConversations(
        localBaseForMerge,
        remoteConvs,
        combinedDeletedIds
      );
      setEntries(merged);
      setConversations(mergedConvs);
      if (mergedConvs.length > 0) {
        setActiveConversationId(
          pickPreferredActiveConversationId(
            mergedConvs,
            activeConversationIdRef.current
          )
        );
      }

      return {
        ok: true,
        message: 'تم ربط النسخة واستعادة محادثاتك وذاكرتك بنجاح.',
      };
    } catch {
      return {
        ok: false,
        message: 'حدث خطأ أثناء الاتصال لاستعادة النسخة.',
      };
    }
  };

  const handleExportMemoryLink = useCallback(async (): Promise<{
    ok: boolean;
    url?: string;
    message: string;
  }> => {
    const payload = buildMemoryExportPayload({
      agentId,
      entries: entriesRef.current,
      conversations: conversationsRef.current,
    });
    if (payload.entries.length === 0 && payload.conversationDigests.length === 0) {
      return {
        ok: false,
        message: 'لا توجد ذاكرة محفوظة لتصديرها بعد؛ تحدّث مع نواة أو علّمها أولاً.',
      };
    }
    try {
      const res = await fetch('/api/memory-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agentId,
          entries: payload.entries,
          conversationDigests: payload.conversationDigests,
        }),
      });
      const data = await safeParseJson(res);
      if (!res.ok || typeof data.sharePath !== 'string') {
        return {
          ok: false,
          message:
            typeof data.error === 'string' && data.error
              ? data.error
              : 'تعذر إنشاء رابط تصدير الذاكرة.',
        };
      }
      const url = `${window.location.origin}${data.sharePath}`;
      recordActivity({
        type: 'exported_memory_link',
        label: 'أنشأت رابطاً لنسخ وتصدير ذاكرة نواة بالكامل',
        conversationId: activeConversationIdRef.current,
      });
      return {
        ok: true,
        url,
        message: `تم إنشاء رابط الذاكرة (${Number(data.entryCount ?? payload.entries.length)} معلومة و${Number(data.digestCount ?? payload.conversationDigests.length)} ملخص محادثة).`,
      };
    } catch {
      return {
        ok: false,
        message: 'تعذر الاتصال بالخادم لإنشاء رابط الذاكرة.',
      };
    }
  }, [agentId, recordActivity]);

  const handleImportMemoryLink = useCallback(
    async (
      rawLinkOrToken: string
    ): Promise<{ ok: boolean; message: string }> => {
      const token = extractMemoryLinkToken(rawLinkOrToken);
      if (!token) {
        return {
          ok: false,
          message: 'الرابط أو الرمز غير صالح. الصق رابط الذاكرة الكامل أو رمزه.',
        };
      }
      try {
        const res = await fetch(
          `/api/memory-link/${encodeURIComponent(token)}`
        );
        const data = await safeParseJson(res);
        if (!res.ok || !data.payload) {
          return {
            ok: false,
            message:
              typeof data.error === 'string' && data.error
                ? data.error
                : 'رابط الذاكرة غير موجود أو تعذر تحميله.',
          };
        }
        const payload = data.payload as MemoryExportPayload;
        const incomingEntries = Array.isArray(payload.entries)
          ? payload.entries
          : [];
        const incomingDigests = Array.isArray(payload.conversationDigests)
          ? payload.conversationDigests
          : [];

        const { merged, addedCount } = mergeMemoryEntries(
          entriesRef.current,
          incomingEntries
        );
        let finalEntries = merged;
        const digestPairs = formatImportedDigestsAsMemory(incomingDigests);
        for (const pair of digestPairs) {
          finalEntries = upsertMemoryEntry(
            finalEntries,
            pair.key,
            pair.value,
            'chat'
          );
        }
        setEntries(finalEntries);
        recordActivity({
          type: 'imported_memory_link',
          label: `استوردت ذاكرة نواة عبر رابط (${incomingEntries.length} معلومة و${digestPairs.length} ملخص محادثة)`,
          conversationId: activeConversationIdRef.current,
        });
        return {
          ok: true,
          message: `تم استيراد ودمج الذاكرة بنجاح (${addedCount > 0 ? addedCount : incomingEntries.length} معلومة و${digestPairs.length} ملخص محادثة).`,
        };
      } catch {
        return {
          ok: false,
          message: 'حدث خطأ أثناء الاتصال لاستيراد رابط الذاكرة.',
        };
      }
    },
    [recordActivity]
  );

  // Auto-import shared memory link when opened directly via ?memoryLink=...
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const linkToken = params.get('memoryLink')?.trim();
    if (!linkToken) return;
    params.delete('memoryLink');
    const cleanQuery = params.toString();
    const cleanUrl = `${window.location.pathname}${cleanQuery ? `?${cleanQuery}` : ''}${window.location.hash}`;
    window.history.replaceState({}, '', cleanUrl);
    void handleImportMemoryLink(linkToken).then((result) => {
      setMemoryTransferBanner(result.message);
    });
  }, [handleImportMemoryLink]);

  const handleInstallClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (accepted) return;
    }
    setIsInstallGuideOpen(true);
  };

  const handleNewConversation = () => {
    const relocked = relockUnlockedConversationsOnExit(unlockedIdsRef.current);
    unlockedIdsRef.current = relocked;
    setUnlockedIds(relocked);
    const unusedExisting = conversations.find(
      (c) => !c.isHidden && !c.isLocked && !hasMeaningfulMessages(c)
    );
    let targetId = '';
    if (unusedExisting) {
      targetId = unusedExisting.id;
      setActiveConversationId(unusedExisting.id);
    } else {
      const created = createConversation([]);
      targetId = created.id;
      setConversations((prev) => [created, ...prev]);
      setActiveConversationId(created.id);
    }
    setUnlockCodeInput('');
    setUnlockError(null);
    // Strict per-conversation video isolation: new chat starts clean without previous video or editor mode
    setActiveVideoProject(null);
    setVideoEditorProjectId(null);
    setIsVideoEditorOpen(false);
    setLiveActivity((prev) =>
      pushInteractionEvent(prev, 'click', 'محادثة جديدة')
    );
    recordActivity({
      type: 'opened_new_conversation',
      label: 'فتحت محادثة جديدة',
      conversationId: targetId,
    });
    window.setTimeout(() => {
      void triggerProactiveGreeting(targetId, 'new_conversation');
    }, 0);
    inputRef.current?.focus();
  };

  const handleSelectConversation = (id: string) => {
    const switching = id !== activeConversationIdRef.current;
    if (switching && unlockedIdsRef.current.length > 0) {
      const relocked = relockUnlockedConversationsOnExit(unlockedIdsRef.current);
      unlockedIdsRef.current = relocked;
      setUnlockedIds(relocked);
    }
    setActiveConversationId(id);
    setUnlockCodeInput('');
    setUnlockError(null);
    if (switching) {
      setIsVideoEditorOpen(false);
      setVideoEditorProjectId(null);
      const targetConvVideoId = resolveConversationVideoProjectId(id);
      if (targetConvVideoId) {
        void fetch(`/api/video/${encodeURIComponent(targetConvVideoId)}`)
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => {
            if (activeConversationIdRef.current === id && d?.project) {
              setActiveVideoProject(d.project as VideoProject);
            } else if (activeConversationIdRef.current === id) {
              setActiveVideoProject(null);
            }
          })
          .catch(() => {
            if (activeConversationIdRef.current === id) setActiveVideoProject(null);
          });
      } else {
        setActiveVideoProject(null);
      }
    }
    const target = conversationsRef.current.find((c) => c.id === id);
    if (switching) {
      recordActivity({
        type: 'entered_conversation',
        label: `دخلت محادثة "${target?.title || 'محادثة'}"`,
        conversationId: id,
        conversationTitle: target?.title,
      });
      if (!target?.isLocked || unlockedIdsRef.current.includes(id)) {
        window.setTimeout(() => {
          void triggerProactiveGreeting(id, 'entered_conversation');
        }, 0);
      }
    }
  };

  const handleTogglePinConversation = (id: string) => {
    const target = conversationsRef.current.find((c) => c.id === id);
    if (!target) return;
    const willPin = !target.isPinned;
    setConversations((prev) => togglePinConversation(prev, id));
    recordActivity({
      type: willPin ? 'pinned_conversation' : 'unpinned_conversation',
      label: willPin
        ? `ثبّتّ محادثة «${target.title}» في الأعلى`
        : `ألغيت تثبيت محادثة «${target.title}»`,
      conversationId: id,
      conversationTitle: target.title,
    });
  };

  const handleRenameConversation = (id: string, newTitle: string) => {
    const target = conversationsRef.current.find((c) => c.id === id);
    const cleaned = newTitle.replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!target || !cleaned) return;
    setConversations((prev) => renameConversation(prev, id, cleaned));
    recordActivity({
      type: 'renamed_conversation',
      label: `غيّرت اسم محادثة «${target.title}» إلى «${cleaned}»`,
      conversationId: id,
      conversationTitle: cleaned,
    });
  };

  const handleToggleHideConversation = (id: string) => {
    const target = conversationsRef.current.find((c) => c.id === id);
    if (!target) return;
    const willHide = !target.isHidden;
    const nextList = toggleHideConversation(conversationsRef.current, id);
    setConversations(nextList);

    recordActivity({
      type: willHide ? 'hidden_conversation' : 'unhidden_conversation',
      label: willHide
        ? `أخفيت محادثة «${target.title}»`
        : `أرجعت محادثة «${target.title}» من الإخفاء`,
      conversationId: id,
      conversationTitle: target.title,
    });

    if (willHide && activeConversationIdRef.current === id) {
      const relocked = relockUnlockedConversationsOnExit(unlockedIdsRef.current);
      unlockedIdsRef.current = relocked;
      setUnlockedIds(relocked);
      setUnlockCodeInput('');
      setUnlockError(null);
      const nextVisible = nextList.find((c) => !c.isHidden);
      if (nextVisible) {
        setActiveConversationId(nextVisible.id);
      } else {
        const fresh = createConversation([]);
        setConversations((prev) => [fresh, ...prev]);
        setActiveConversationId(fresh.id);
      }
    } else if (!willHide) {
      if (activeConversationIdRef.current !== id && unlockedIdsRef.current.length > 0) {
        const relocked = relockUnlockedConversationsOnExit(unlockedIdsRef.current);
        unlockedIdsRef.current = relocked;
        setUnlockedIds(relocked);
      }
      setActiveConversationId(id);
    }
  };

  const handleLockConversation = async (id: string, rawCode: string) => {
    const target = conversationsRef.current.find((c) => c.id === id);
    if (!target) return;
    const lockHash = await hashLockCode(rawCode);
    setConversations((prev) => lockConversationWithHash(prev, id, lockHash));
    setUnlockedIds((prev) => prev.filter((x) => x !== id));
    setUnlockCodeInput('');
    setUnlockError(null);
    recordActivity({
      type: 'locked_conversation',
      label: `قفلت محادثة «${target.title}» برمز سري`,
      conversationId: id,
      conversationTitle: target.title,
    });
  };

  const handleRemoveConversationLock = async (
    id: string,
    rawCode: string
  ): Promise<boolean> => {
    const target = conversationsRef.current.find((c) => c.id === id);
    if (!target || !target.isLocked) return false;
    const valid = await verifyLockCode(rawCode, target.lockHash);
    if (!valid) return false;
    setConversations((prev) => removeConversationLock(prev, id));
    setUnlockedIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
    setUnlockCodeInput('');
    setUnlockError(null);
    recordActivity({
      type: 'unlocked_conversation',
      label: `ألغيت قفل محادثة «${target.title}»`,
      conversationId: id,
      conversationTitle: target.title,
    });
    return true;
  };

  const handleVerifyLockForDelete = async (
    id: string,
    rawCode: string
  ): Promise<boolean> => {
    const target = conversationsRef.current.find((c) => c.id === id);
    if (!target) return false;
    if (!target.isLocked) return true;
    return verifyLockCode(rawCode, target.lockHash);
  };

  const handleUnlockActiveConversation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConversation || !activeConversation.isLocked || isUnlocking) {
      return;
    }
    const candidate = unlockCodeInput.trim();
    if (!candidate) {
      setUnlockError('أدخل الرمز الذي قفلت به المحادثة أولاً.');
      return;
    }
    setIsUnlocking(true);
    setUnlockError(null);
    try {
      const valid = await verifyLockCode(candidate, activeConversation.lockHash);
      if (!valid) {
        setUnlockError('الرمز غير صحيح. أدخل الرمز الصحيح لفتح المحادثة.');
        return;
      }
      setUnlockedIds((prev) =>
        prev.includes(activeConversation.id)
          ? prev
          : [...prev, activeConversation.id]
      );
      setUnlockCodeInput('');
      setUnlockError(null);
      recordActivity({
        type: 'unlocked_conversation',
        label: `فتحت محادثة «${activeConversation.title}» بالرمز`,
        conversationId: activeConversation.id,
        conversationTitle: activeConversation.title,
      });
    } finally {
      setIsUnlocking(false);
    }
  };

  const handleDeleteConversation = (id: string, lockVerified = false) => {
    const target = conversationsRef.current.find((c) => c.id === id);
    if (!target) return;

    const result = deleteConversationWithGuard(
      conversationsRef.current,
      id,
      lockVerified
    );
    if (!result.ok) {
      if (result.reason === 'pinned') {
        setErrorForConv(
          activeConversationIdRef.current,
          'لا يمكن حذف محادثة مثبّتة. ألغِ التثبيت أولاً.'
        );
      } else if (result.reason === 'locked') {
        setErrorForConv(
          activeConversationIdRef.current,
          'هذه المحادثة مقفلة برمز. أدخل الرمز الصحيح لحذفها.'
        );
      }
      return;
    }

    abortControllersByConvRef.current.get(id)?.abort(USER_STOP_REASON);
    abortControllersByConvRef.current.delete(id);
    proactiveAbortByConvRef.current.get(id)?.abort(USER_STOP_REASON);
    proactiveAbortByConvRef.current.delete(id);
    setLoadingForConv(id, null);
    setProactiveForConv(id, false);
    setErrorForConv(id, null);
    setFailedPromptForConv(id, null);

    let nextConvs = result.conversations;
    if (nextConvs.length === 0) {
      nextConvs = [createConversation([])];
    }

    setConversations(nextConvs);
    setUnlockedIds((prev) => prev.filter((x) => x !== id));
    setDeletedIds((prev) => (prev.includes(id) ? prev : [...prev, id]));

    // NOTE: Learned entries (`entries`) are intentionally preserved intact!
    recordActivity({
      type: 'deleted_conversation',
      label: `حذفت محادثة «${target.title}» مع بقاء ذاكرتها محفوظة بالكامل`,
      conversationId: id,
      conversationTitle: target.title,
    });

    if (activeConversationIdRef.current === id) {
      const nextActive = pickPreferredActiveConversationId(nextConvs, '');
      setActiveConversationId(nextActive);
    }
  };

  const handleTeachCorrection = (key: string, newValue: string) => {
    setEntries((prev) => upsertMemoryEntry(prev, key, newValue, 'taught'));
    setConversations((prev) =>
      updateMessagesInConversation(prev, activeConversationId, (msgs) =>
        msgs.map((m) =>
          m.role === 'model' &&
          (m.promptForReply === key || m.matchedKey === key)
            ? {
                ...m,
                text: newValue,
                origin: 'taught',
                matchedKey: key,
              }
            : m
        )
      )
    );
  };

  const saveConversationVideoLink = useCallback((convId: string, projectId: string | null) => {
    if (!convId) return;
    if (projectId) {
      conversationVideoIdsRef.current[convId] = projectId;
    } else {
      delete conversationVideoIdsRef.current[convId];
    }
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(
          'nawa-conv-video-ids',
          JSON.stringify(conversationVideoIdsRef.current)
        );
      } catch {
        // ignore quota errors
      }
    }
  }, []);

  const resolveConversationVideoProjectId = useCallback(
    (convId: string): string => {
      const mapped = conversationVideoIdsRef.current[convId];
      if (mapped) return mapped;
      const conv = conversationsRef.current.find((c) => c.id === convId);
      if (conv) {
        for (let i = conv.messages.length - 1; i >= 0; i -= 1) {
          const vidId = conv.messages[i].videoResult?.projectId;
          if (vidId) {
            conversationVideoIdsRef.current[convId] = vidId;
            return vidId;
          }
        }
      }
      return '';
    },
    []
  );

  // Sync Overlord HUD state & inject sanitized live CSS stylesheet
  useEffect(() => {
    saveOverlordState(overlordState);
    if (typeof document === 'undefined') return;
    const styleId = 'nawa-overlord-css';
    let styleEl = document.getElementById(styleId) as HTMLStyleElement | null;
    const css = buildCombinedOverlordCss(overlordState);
    if (!css) {
      if (styleEl) styleEl.textContent = '';
      return;
    }
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = styleId;
      document.head.appendChild(styleEl);
    }
    styleEl.textContent = css;
  }, [overlordState]);

  // Track typing activity for Nawa's live awareness (no secrets or draft content leaked)
  useEffect(() => {
    setLiveActivity((prev) => updateTypingActivity(prev, input));
  }, [input]);

  // Track active view & video editor open state
  useEffect(() => {
    const viewName: LiveAppActivitySnapshot['activeView'] = isOverlordHudOpen
      ? 'overlord_hud'
      : isVideoEditorOpen
      ? 'video_editor'
      : 'chat';
    setLiveActivity((prev) =>
      prev.activeView === viewName && prev.videoEditorOpen === isVideoEditorOpen
        ? prev
        : { ...prev, activeView: viewName, videoEditorOpen: isVideoEditorOpen, lastInteractionAt: Date.now() }
    );
  }, [isOverlordHudOpen, isVideoEditorOpen]);

  // Track safe button clicks across the app as concise interaction breadcrumbs
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onGlobalClick = (e: MouseEvent) => {
      const target = e.target as Element | null;
      const btn = target?.closest('button, a');
      if (!btn) return;
      const rawLabel = (
        btn.getAttribute('aria-label') ||
        btn.getAttribute('data-testid') ||
        btn.textContent ||
        ''
      )
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 60);
      if (!rawLabel) return;
      setLiveActivity((prev) => pushInteractionEvent(prev, 'click', rawLabel));
    };
    document.addEventListener('click', onGlobalClick, { capture: true });
    return () => document.removeEventListener('click', onGlobalClick, { capture: true });
  }, []);

  // Gentle non-interrupting proactive idle check-in (only when visible and user is not typing)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const timer = window.setInterval(() => {
      if (!isForegroundRef.current) return;
      if (liveActivityRef.current.isTyping) return;
      if (Date.now() - liveActivityRef.current.lastInteractionAt < 120_000) return;
      if (Date.now() - lastProactiveAtRef.current < 180_000) return;
      const convId = activeConversationIdRef.current;
      if (!convId || loadingKindByConvRef.current[convId]) return;
      void triggerProactiveGreeting(convId, 'idle_check_in');
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [triggerProactiveGreeting]);

  // Clean up any autonomous scheduled chat timers on unmount
  useEffect(() => {
    return () => {
      for (const id of scheduledChatTimersRef.current) {
        window.clearTimeout(id);
        window.clearInterval(id);
      }
      scheduledChatTimersRef.current = [];
    };
  }, []);

  // Execute Overlord HUD command (CSS patches, sandboxed JS/HTML/CSS widgets, rollbacks)
  const handleOverlordCommand = useCallback((cmd: OverlordCommandInput) => {
    if (cmd.action === 'open_hud') {
      setIsOverlordHudOpen(true);
      return;
    }
    setOverlordState((prev) => applyOverlordCommand(prev, cmd).state);
    if (cmd.action === 'create_or_update' && cmd.kind === 'widget_script') {
      const widgetId = cmd.id || `ovl_${Date.now().toString(36)}`;
      setDynamicWidgets((prev) =>
        applyDynamicWidgetCommand(prev, {
          action: 'create_or_update',
          id: widgetId,
          title: cmd.title || 'أداة من نواة',
          html: cmd.html || '<div style="padding:10px;font-family:sans-serif;text-align:center;">أداة تفاعلية من نواة</div>',
          css: cmd.css || '',
          js: cmd.code || '',
          position: (cmd.position as DynamicWidget['position']) || 'bottom-left',
        })
      );
    } else if (cmd.action === 'delete_patch' && cmd.id) {
      setDynamicWidgets((prev) =>
        applyDynamicWidgetCommand(prev, { action: 'remove', id: cmd.id })
      );
    }
  }, []);

  // Refresh canonical global UI state from actual server app files so all phones stay 100% identical
  useEffect(() => {
    let cancelled = false;
    const syncLinkCacheBust = (rev: number) => {
      if (typeof document === 'undefined') return;
      const linkEl = document.getElementById('nawa-saved-overrides-link') as HTMLLinkElement | null;
      if (linkEl) {
        linkEl.href = `/api/app-ui-state/overrides.css?v=${rev}`;
      }
    };
    const fetchServerUiState = async () => {
      try {
        const res = await fetch('/api/app-ui-state', { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as {
          ok?: boolean;
          state?: UiControlState;
          widgets?: DynamicWidget[];
          revision?: number;
        };
        if (cancelled || !data?.ok) return;
        const rev = typeof data.revision === 'number' ? data.revision : 0;
        const isFirstHydration = !serverUiHydratedRef.current;
        if (isFirstHydration || rev !== lastSyncedUiRevRef.current) {
          lastSyncedUiRevRef.current = rev;
          syncLinkCacheBust(rev);
          try {
            window.localStorage.removeItem('nawa-theme');
            window.localStorage.removeItem('nawa-font-scale');
          } catch {
            /* ignore storage errors */
          }
          if (data.state) {
            const normalized = normalizeUiControlState(data.state);
            skipNextUiPushRef.current = true;
            setUiControlState(normalized);
            setThemeMode(
              normalized.themePreset === 'dark' || normalized.themePreset === 'system'
                ? normalized.themePreset
                : 'light'
            );
            setFontScale(normalized.fontScale);
          }
          if (Array.isArray(data.widgets)) {
            skipNextWidgetsPushRef.current = true;
            setDynamicWidgets(data.widgets);
          }
        }
      } catch {
        /* ignore offline/transient errors; local cache stays active */
      } finally {
        if (!cancelled) serverUiHydratedRef.current = true;
      }
    };

    void fetchServerUiState();
    const onFocus = () => {
      void fetchServerUiState();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void fetchServerUiState();
      }
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  // Persist & apply DOM Controller Pro state (global server files + local cache + safe CSS vars, style patches, hidden selectors, live text & placeholder overrides)
  useEffect(() => {
    saveUiControlState(uiControlState);
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    const vars = buildUiCssVariables(uiControlState);
    const hasCustom = hasCustomUiColors(uiControlState);
    const allVarKeys = [
      '--nawa-bg',
      '--nawa-surface',
      '--nawa-text',
      '--nawa-accent',
      '--nawa-border',
      '--nawa-bubble-model',
      '--nawa-bubble-user',
      '--nawa-sidebar-w',
      '--nawa-chat-max-w',
      '--nawa-app-font-size',
      '--nawa-spacing',
      '--nawa-msg-font-size',
      '--nawa-model-radius',
      '--nawa-user-radius',
      '--nawa-model-bg',
      '--nawa-user-bg',
      '--nawa-model-text',
      '--nawa-user-text',
      '--nawa-model-border',
      '--nawa-user-border',
    ];
    for (const k of allVarKeys) {
      if (vars[k]) root.style.setProperty(k, vars[k]);
      else root.style.removeProperty(k);
    }
    if (hasCustom) root.setAttribute('data-nawa-custom-colors', '1');
    else root.removeAttribute('data-nawa-custom-colors');

    const prefersDark =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches;
    const shouldBeDark =
      isDarkThemePreset(uiControlState.themePreset) ||
      (uiControlState.themePreset === 'system' && prefersDark);
    root.classList.toggle('dark', shouldBeDark);
    root.style.fontSize = `${
      uiControlState.appFontSizePx ??
      (uiControlState.fontScale === 'small'
        ? 14
        : uiControlState.fontScale === 'large'
        ? 18
        : 16)
    }px`;

    // Clear legacy inline body background so stylesheet rules take canonical effect
    if (document.body.style.background) {
      document.body.style.background = '';
      document.body.style.backgroundAttachment = '';
    }

    // Inject canonical sanitized dynamic stylesheet identical to public/nawa-saved-overrides.css
    const styleElId = 'nawa-dom-pro-styles';
    let styleEl = document.getElementById(styleElId) as HTMLStyleElement | null;
    const compiledCss = generateUiOverridesCss(uiControlState);
    if (compiledCss.trim()) {
      if (!styleEl) {
        styleEl = document.createElement('style');
        styleEl.id = styleElId;
        document.head.appendChild(styleEl);
      }
      styleEl.textContent = compiledCss;
    } else if (styleEl) {
      styleEl.remove();
    }

    // Apply live textOverrides (and placeholder overrides for INPUT/TEXTAREA) safely without innerHTML
    const origMap = domOriginalTextRef.current;
    const origPhMap = domOriginalPlaceholderRef.current;
    const touchedNow = new Set<Element>();
    const touchedPhNow = new Set<Element>();
    for (const override of uiControlState.textOverrides) {
      const sel = sanitizeCssSelector(override.selector);
      if (!sel) continue;
      try {
        document.querySelectorAll(sel).forEach((el) => {
          if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
            if (!origPhMap.has(el)) origPhMap.set(el, el.placeholder);
            if (el.placeholder !== override.text) el.placeholder = override.text;
            touchedPhNow.add(el);
            return;
          }
          if (el.children.length > 0) return;
          if (!origMap.has(el)) origMap.set(el, el.textContent ?? '');
          if (el.textContent !== override.text) el.textContent = override.text;
          touchedNow.add(el);
        });
      } catch {
        /* ignore invalid selector */
      }
    }
    for (const [el, origText] of Array.from(origMap.entries())) {
      if (!touchedNow.has(el)) {
        if (el.isConnected) el.textContent = origText;
        origMap.delete(el);
      }
    }
    for (const [el, origPh] of Array.from(origPhMap.entries())) {
      if (!touchedPhNow.has(el)) {
        if (el.isConnected && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) {
          el.placeholder = origPh;
        }
        origPhMap.delete(el);
      }
    }

    // Auto-save local edits back to server app files ONLY after initial server hydration
    if (!serverUiHydratedRef.current) return;
    if (skipNextUiPushRef.current) {
      skipNextUiPushRef.current = false;
      return;
    }
    if (uiPushTimerRef.current) {
      window.clearTimeout(uiPushTimerRef.current);
    }
    uiPushTimerRef.current = window.setTimeout(() => {
      void fetch('/api/app-ui-state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state: uiControlState, widgets: dynamicWidgetsRef.current }),
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((data: { revision?: number } | null) => {
          if (data && typeof data.revision === 'number') {
            lastSyncedUiRevRef.current = data.revision;
            const linkEl = document.getElementById('nawa-saved-overrides-link') as HTMLLinkElement | null;
            if (linkEl) linkEl.href = `/api/app-ui-state/overrides.css?v=${data.revision}`;
          }
        })
        .catch(() => {
          /* ignore transient save failure; local cache persists */
        });
    }, 250);
  }, [uiControlState]);

  // Attach touch-safe & mouse-safe pointer drag/resize handlers for Nawa-configured elementBehaviors
  useEffect(() => {
    if (!uiControlState.elementBehaviors || uiControlState.elementBehaviors.length === 0) return;
    return attachElementInteractions(uiControlState.elementBehaviors, {
      onCommitBehavior: (patch) => {
        setUiControlState((prev) =>
          applyUiControlCommand(prev, {
            action: 'set_behavior',
            selector: patch.selector,
            behavior: patch,
          })
        );
      },
    });
  }, [uiControlState.elementBehaviors, mode, messages.length, isMobileSidebarOpen]);

  useEffect(() => {
    saveDynamicWidgets(dynamicWidgets);
    if (!serverUiHydratedRef.current) return;
    if (skipNextWidgetsPushRef.current) {
      skipNextWidgetsPushRef.current = false;
      return;
    }
    if (widgetsPushTimerRef.current) {
      window.clearTimeout(widgetsPushTimerRef.current);
    }
    widgetsPushTimerRef.current = window.setTimeout(() => {
      void fetch('/api/app-ui-state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state: uiControlStateRef.current, widgets: dynamicWidgets }),
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((data: { revision?: number } | null) => {
          if (data && typeof data.revision === 'number') {
            lastSyncedUiRevRef.current = data.revision;
          }
        })
        .catch(() => {
          /* ignore transient save failure */
        });
    }, 250);
  }, [dynamicWidgets]);

  useEffect(() => {
    saveAutomationRules(automationRules);
  }, [automationRules]);

  useEffect(() => {
    saveChallengeTrackerState(challengeState);
  }, [challengeState]);

  const applyUiCommand = useCallback((cmd: UiDomCommand) => {
    setUiControlState((prev) => applyUiControlCommand(prev, cmd));
    if (cmd.action === 'show_notice' && cmd.notice) {
      setMemoryTransferBanner(cmd.notice);
    }
  }, []);

  const applyWidgetCommand = useCallback((cmd: DynamicWidgetCommand) => {
    setDynamicWidgets((prev) => applyDynamicWidgetCommand(prev, cmd));
  }, []);

  const liveTelemetry = useSmartAutomator({
    rules: automationRules,
    isOnline,
    onRulesUpdated: setAutomationRules,
    onRuleTriggered: (rule) => {
      if (rule.message) setMemoryTransferBanner(rule.message);
      if (rule.action === 'set_theme_dark') {
        applyUiCommand({ action: 'set_theme_preset', themePreset: 'dark' });
      } else if (rule.action === 'set_theme_light') {
        applyUiCommand({ action: 'set_theme_preset', themePreset: 'light' });
      } else if (rule.action === 'start_commitment_timer') {
        setChallengeState((prev) => startCommitmentTimer(prev));
      } else if (rule.action === 'open_challenge_tracker') {
        setSmartCenterTab('challenges');
        setIsSmartCenterOpen(true);
      }
    },
  });
  const liveTelemetryRef = useRef(liveTelemetry);
  liveTelemetryRef.current = liveTelemetry;
  const automationRulesRef = useRef(automationRules);
  automationRulesRef.current = automationRules;

  // Legacy themeMode/fontScale are kept purely as mirrors of global server-synced uiControlState
  void themeMode;
  void fontScale;

  // Sync conversation digests to persistent server-side long-term memory vault
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const timer = window.setTimeout(() => {
      const digests = conversations
        .filter((c) => !c.isLocked && c.messages.length > 0)
        .slice(0, 40)
        .map((c) =>
          buildConversationDigest({
            id: c.id,
            title: c.title,
            updatedAt: c.updatedAt,
            messages: c.messages.map((m) => ({ role: m.role, text: m.text })),
          })
        )
        .filter((d): d is NonNullable<typeof d> => Boolean(d));
      if (digests.length === 0) return;
      void fetch('/api/memory/vault/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ digests }),
      }).catch(() => {
        /* ignore offline sync error */
      });
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [conversations]);

  const handleOpenVideoEditor = useCallback(
    (projectId?: string | null) => {
      const resolvedId = projectId || activeVideoProject?.id || null;
      if (!resolvedId) return;
      setVideoEditorProjectId(resolvedId);
      setIsVideoEditorOpen(true);
    },
    [activeVideoProject?.id]
  );

  const handleVideoProjectUpdatedFromEditor = useCallback(
    (updatedProject: VideoProject, videoResult?: ChatVideoResult) => {
      setActiveVideoProject(updatedProject);
      if (!videoResult) return;
      const targetConvId = activeConversationIdRef.current;
      setConversations((prev) =>
        prev.map((conv) => {
          if (conv.id !== targetConvId) return conv;
          let updatedExisting = false;
          const nextMsgs = conv.messages.map((m, idx) => {
            const isLastMatch =
              m.videoResult?.projectId === updatedProject.id &&
              idx ===
                conv.messages.reduce(
                  (last, item, j) =>
                    item.videoResult?.projectId === updatedProject.id ? j : last,
                  -1
                );
            if (isLastMatch) {
              updatedExisting = true;
              return { ...m, videoResult };
            }
            return m;
          });
          if (!updatedExisting) return conv;
          return { ...conv, messages: nextMsgs, updatedAt: Date.now() };
        })
      );
    },
    []
  );

  const executeAppControlCommands = useCallback(
    (
      commands: Array<{
        action: string;
        mode?: 'chat' | 'web';
        modal?: string;
        theme?: 'light' | 'dark' | 'system';
        fontScale?: 'small' | 'normal' | 'large';
        sidebarOpen?: boolean;
        conversationId?: string;
        keepCurrent?: boolean;
        title?: string;
        command?: string;
        url?: string;
        memoryKey?: string;
        memoryValue?: string;
        format?: VideoOutputFormat;
        enabled?: boolean;
      }>,
      contextProjectId?: string | null,
      triggeringUserText?: string
    ) => {
      for (const cmd of commands) {
        switch (cmd.action) {
          case 'switch_mode':
            if (cmd.mode === 'chat' || cmd.mode === 'web') setMode(cmd.mode);
            break;
          case 'new_conversation':
            handleNewConversation();
            break;
          case 'switch_conversation':
            if (cmd.conversationId) handleSelectConversation(cmd.conversationId);
            break;
          case 'delete_conversation':
            if (cmd.conversationId) handleDeleteConversation(cmd.conversationId);
            else if (activeConversationIdRef.current) handleDeleteConversation(activeConversationIdRef.current);
            break;
          case 'delete_other_conversations':
          case 'delete_all_conversations': {
            const keepCurrent =
              cmd.action === 'delete_other_conversations' ||
              cmd.keepCurrent === true ||
              shouldKeepCurrentConversationOnDeleteAll(triggeringUserText || '');
            if (keepCurrent && activeConversationIdRef.current) {
              const currentId = activeConversationIdRef.current;
              const others = conversationsRef.current.filter((c) => c.id !== currentId);
              if (others.length > 0) {
                const idsToDelete = others.map((c) => c.id);
                setDeletedIds((prev) => Array.from(new Set([...prev, ...idsToDelete])));
                setConversations((prev) => {
                  const kept = prev.filter((c) => c.id === currentId);
                  return kept.length > 0 ? kept : prev;
                });
                setUnlockedIds((prev) => prev.filter((id) => id === currentId));
              }
            } else {
              const idsToDelete = conversationsRef.current.map((c) => c.id);
              setDeletedIds((prev) => Array.from(new Set([...prev, ...idsToDelete])));
              const fresh = createConversation([]);
              setConversations([fresh]);
              setActiveConversationId(fresh.id);
              setUnlockedIds([]);
            }
            break;
          }
          case 'hide_conversation': {
            const targetId = cmd.conversationId || activeConversationIdRef.current;
            if (targetId) handleToggleHideConversation(targetId);
            break;
          }
          case 'pin_conversation': {
            const targetId = cmd.conversationId || activeConversationIdRef.current;
            if (targetId) handleTogglePinConversation(targetId);
            break;
          }
          case 'set_draft_text': {
            const nextDraft = cmd.command || cmd.title || '';
            setInput(nextDraft);
            inputRef.current?.focus();
            break;
          }
          case 'delete_last_message': {
            const cid = cmd.conversationId || activeConversationIdRef.current;
            setConversations((prev) =>
              updateMessagesInConversation(prev, cid, (msgs) => msgs.slice(0, -1))
            );
            break;
          }
          case 'send_notification': {
            const text = cmd.title || cmd.command || 'تنبيه من نواة';
            setMemoryTransferBanner(text);
            if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
              try {
                new Notification('نواة', { body: text });
              } catch {
                /* ignore notification constructor error */
              }
            }
            break;
          }
          case 'rename_conversation':
            if (cmd.conversationId && cmd.title) {
              handleRenameConversation(cmd.conversationId, cmd.title);
            } else if (cmd.title) {
              handleRenameConversation(activeConversationIdRef.current, cmd.title);
            }
            break;
          case 'open_modal':
            if (cmd.modal === 'video_editor') {
              handleOpenVideoEditor(contextProjectId);
            } else if (cmd.modal === 'termux') {
              setIsTermuxOpen(true);
            } else if (cmd.modal === 'memory') {
              setIsMemoryTransferOpen(true);
            } else if (cmd.modal === 'share_train') {
              setIsShareOpen(true);
            } else if (cmd.modal === 'offline_download') {
              setIsOfflineModalOpen(true);
            } else if (cmd.modal === 'install_app') {
              setIsInstallGuideOpen(true);
            } else if (cmd.modal === 'live_screen') {
              setIsLiveScreenOpen(true);
            } else if (cmd.modal === 'challenge_tracker') {
              setSmartCenterTab('challenges');
              setIsSmartCenterOpen(true);
            } else if (cmd.modal === 'automation') {
              setSmartCenterTab('automation');
              setIsSmartCenterOpen(true);
            } else if (cmd.modal === 'appearance') {
              setSmartCenterTab('appearance');
              setIsSmartCenterOpen(true);
            } else if (cmd.modal === 'widgets') {
              setSmartCenterTab('widgets');
              setIsSmartCenterOpen(true);
            }
            break;
          case 'close_modal':
            if (!cmd.modal || cmd.modal === 'all' || cmd.modal === 'none') {
              setIsVideoEditorOpen(false);
              setIsTermuxOpen(false);
              setIsMemoryTransferOpen(false);
              setIsShareOpen(false);
              setIsOfflineModalOpen(false);
              setIsInstallGuideOpen(false);
              setIsLiveScreenOpen(false);
              setIsSmartCenterOpen(false);
            } else if (cmd.modal === 'video_editor') {
              setIsVideoEditorOpen(false);
            } else if (cmd.modal === 'termux') {
              setIsTermuxOpen(false);
            } else if (cmd.modal === 'memory') {
              setIsMemoryTransferOpen(false);
            } else if (cmd.modal === 'share_train') {
              setIsShareOpen(false);
            } else if (cmd.modal === 'offline_download') {
              setIsOfflineModalOpen(false);
            } else if (cmd.modal === 'install_app') {
              setIsInstallGuideOpen(false);
            } else if (cmd.modal === 'live_screen') {
              setIsLiveScreenOpen(false);
            } else if (
              cmd.modal === 'challenge_tracker' ||
              cmd.modal === 'automation' ||
              cmd.modal === 'appearance' ||
              cmd.modal === 'widgets'
            ) {
              setIsSmartCenterOpen(false);
            }
            break;
          case 'toggle_sidebar':
            if (typeof cmd.sidebarOpen === 'boolean') {
              setIsMobileSidebarOpen(cmd.sidebarOpen);
            } else {
              setIsMobileSidebarOpen((prev) => !prev);
            }
            break;
          case 'set_theme':
            if (cmd.theme === 'light' || cmd.theme === 'dark' || cmd.theme === 'system') {
              setThemeMode(cmd.theme);
              applyUiCommand({ action: 'set_theme_preset', themePreset: cmd.theme });
            }
            break;
          case 'set_font_scale':
            if (
              cmd.fontScale === 'small' ||
              cmd.fontScale === 'normal' ||
              cmd.fontScale === 'large'
            ) {
              setFontScale(cmd.fontScale);
              applyUiCommand({ action: 'set_font_scale', fontScale: cmd.fontScale });
            }
            break;
          case 'toggle_voice_input':
            setMemoryTransferBanner('اضغط على زر الميكروفون أو شارك الشاشة لتفعيل الصوت المباشر.');
            break;
          case 'clear_current_chat': {
            const cid = activeConversationIdRef.current;
            setConversations((prev) => updateMessagesInConversation(prev, cid, () => []));
            break;
          }
          case 'save_memory':
            if (cmd.memoryKey && cmd.memoryValue) {
              setEntries((prev) =>
                upsertMemoryEntry(prev, cmd.memoryKey!, cmd.memoryValue!, 'taught')
              );
              void fetch('/api/memory/vault/save', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  content: `${cmd.memoryKey}: ${cmd.memoryValue}`,
                  kind: 'fact',
                  importance: 4,
                  conversationId: activeConversationIdRef.current,
                }),
              }).catch(() => {
                /* ignore */
              });
            }
            break;
          case 'clear_memory':
            setEntries([]);
            break;
          case 'export_memory':
            setIsMemoryTransferOpen(true);
            break;
          case 'open_video_editor':
            handleOpenVideoEditor(contextProjectId);
            break;
          case 'export_active_video': {
            const pid = contextProjectId || activeVideoProject?.id;
            if (pid) {
              void fetch(`/api/video/${encodeURIComponent(pid)}/render`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ format: cmd.format || 'mp4' }),
              })
                .then(() => {
                  handleOpenVideoEditor(pid);
                })
                .catch(() => {
                  /* ignore */
                });
            }
            break;
          }
          case 'open_termux_and_run':
            if (cmd.command) setTermuxInitialCommand(cmd.command);
            setIsTermuxOpen(true);
            break;
          case 'open_external_url':
            if (cmd.url) {
              setMemoryTransferBanner(`رابط جاهز للفتح الخارجي: ${cmd.url}`);
            }
            break;
          default:
            break;
        }
      }
    },
    [
      activeVideoProject?.id,
      handleDeleteConversation,
      handleNewConversation,
      handleOpenVideoEditor,
      handleRenameConversation,
      handleSelectConversation,
      handleToggleHideConversation,
      handleTogglePinConversation,
    ]
  );

  const handleUploadVideoToNawaChat = async (
    file: File,
    opts?: { autoPostChatSummary?: boolean; mergeIntoActive?: boolean }
  ) => {
    const targetConvId = activeConversationIdRef.current;
    const autoPost = opts?.autoPostChatSummary ?? true;
    const uploadMode =
      opts?.mergeIntoActive && activeVideoProject?.id
        ? 'merge_clip'
        : 'new_project';
    setErrorForConv(targetConvId, null);
    setVideoUploadProgress({
      filename: file.name || 'video.mp4',
      percent: 1,
      phase: 'init',
    });

    try {
      const uploadedProject = await uploadVideoFileToNawa(file, {
        mode: uploadMode,
        projectId: uploadMode === 'merge_clip' ? activeVideoProject?.id : undefined,
        onProgress: (percent, phase, details) => {
          setVideoUploadProgress({
            filename: file.name || 'video.mp4',
            percent,
            phase,
            details,
          });
        },
      });
      setActiveVideoProject(uploadedProject);
      saveConversationVideoLink(targetConvId, uploadedProject.id);
      recordActivity({
        type: 'attached_media',
        label: `أرسلت فيديو إلى نواة: ${file.name}`,
        conversationId: targetConvId,
      });

      if (autoPost) {
        const userVideoMsg: ChatMessage = {
          id: makeId(),
          role: 'user',
          text:
            uploadMode === 'merge_clip'
              ? `أضفت مقطع فيديو للدمج مع المشروع الحالي: ${file.name}`
              : `أرسلت فيديو: ${file.name}`,
          timestamp: Date.now(),
          attachments: [
            {
              id: makeId(),
              kind: 'video',
              name: file.name || 'video.mp4',
              mimeType: file.type || 'video/mp4',
            },
          ],
        };
        setConversations((prev) =>
          appendMessageToConversation(prev, targetConvId, userVideoMsg)
        );
      }

      setVideoUploadProgress({
        filename: file.name || 'video.mp4',
        percent: 100,
        phase: 'analyzing',
      });

      let analyzedProject = uploadedProject;
      try {
        const { project } = await analyzeVideoProjectOnServerClient(
          uploadedProject.id
        );
        analyzedProject = project;
        setActiveVideoProject(project);
      } catch {
        // Keep uploadedProject if analysis fails; Nawa will still receive the video metadata honestly.
      }

      if (autoPost) {
        const primary = analyzedProject.sources[0];
        const videoResult: ChatVideoResult = {
          projectId: analyzedProject.id,
          title: analyzedProject.title,
          originalDuration: primary?.duration ?? 0,
          editedDuration: primary?.duration ?? 0,
          streamUrl: `/api/video/${analyzedProject.id}/stream?v=${encodeURIComponent(analyzedProject.activeVersionId ?? 'original')}&t=${analyzedProject.updatedAt || Date.now()}`,
          width: primary?.width ?? 1280,
          height: primary?.height ?? 720,
          hasAudio: Boolean(primary?.hasAudio),
          filterPreset: analyzedProject.edit.filterPreset,
          analysisSummary: analyzedProject.analysis?.summary,
          transcript: analyzedProject.analysis?.transcript,
          sceneCount: analyzedProject.analysis?.scenes.length,
          silenceCount: analyzedProject.analysis?.silences.length,
          analysisSource: analyzedProject.analysis?.analysisSource,
          analysisError: analyzedProject.analysis?.analysisError,
          versionCount: analyzedProject.versions?.length ?? 0,
          updatedAt: Date.now(),
        };

        // Ask the real Gemini model for Nawa's authentic reply (zero canned prose)
        let nawaReplyText = '';
        let nawaCommands: Array<{
          action: string;
          mode?: 'chat' | 'web';
          modal?: string;
          theme?: 'light' | 'dark' | 'system';
          fontScale?: 'small' | 'normal' | 'large';
          sidebarOpen?: boolean;
          conversationId?: string;
          title?: string;
          command?: string;
          url?: string;
          memoryKey?: string;
          memoryValue?: string;
          format?: VideoOutputFormat;
          enabled?: boolean;
        }> = [];
        try {
          const chatRes = await fetch('/api/chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              message:
                uploadMode === 'merge_clip'
                  ? `أضفت الآن مقطع فيديو جديد للدمج مع المشروع «${analyzedProject.title}». ردّ عليّ بطبيعتك وأخبرني ما الذي رصدته في المقطع وما الذي يمكننا فعله.`
                  : `أرسلت لك الآن فيديو «${analyzedProject.title}». ردّ عليّ بطبيعتك بعد الاطلاع على تحليل الفيديو وأخبرني ما فهمته منه وما الذي تستطيع فعله به.`,
              history: (
                conversationsRef.current.find((c) => c.id === targetConvId)
                  ?.messages ?? []
              )
                .slice(-8)
                .map((m) => ({ role: m.role, text: m.text })),
              memoryEntries: entriesRef.current,
              activeVideoProjectId: analyzedProject.id,
              liveContext: buildLiveContextBlock(
                getRealTimeSnapshot(),
                activityEventsRef.current,
                {
                  mode,
                  conversationTitle:
                    conversationsRef.current.find((c) => c.id === targetConvId)
                      ?.title || 'محادثة',
                  isForeground: true,
                  conversations: conversationsRef.current,
                }
              ),
            }),
          });
          const chatData = await safeParseJson(chatRes);
          if (chatRes.ok && typeof chatData.reply === 'string') {
            nawaReplyText = chatData.reply.trim();
            const cTools = chatData.toolOutputs as
              | { appControlCommands?: typeof nawaCommands }
              | undefined;
            if (Array.isArray(cTools?.appControlCommands)) {
              nawaCommands = cTools.appControlCommands;
            }
          } else if (typeof chatData.error === 'string' && chatData.error) {
            setErrorForConv(targetConvId, chatData.error);
          }
        } catch (replyErr) {
          setErrorForConv(
            targetConvId,
            replyErr instanceof Error
              ? replyErr.message
              : 'تعذر توليد رد نواة بعد رفع الفيديو.'
          );
        }

        const modelMsg: ChatMessage = {
          id: makeId(),
          role: 'model',
          text: nawaReplyText,
          timestamp: Date.now(),
          origin: 'ai_new',
          videoResult,
        };
        setConversations((prev) =>
          appendMessageToConversation(prev, targetConvId, modelMsg)
        );
        if (nawaCommands.length > 0) {
          executeAppControlCommands(nawaCommands, analyzedProject.id);
        }
      }
    } catch (err) {
      setErrorForConv(
        targetConvId,
        err instanceof Error ? err.message : 'تعذر رفع الفيديو إلى نواة.'
      );
    } finally {
      setVideoUploadProgress(null);
    }
  };

  const handleVideoButtonFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await handleUploadVideoToNawaChat(file, { autoPostChatSummary: true });
  };

  const handleIncomingMediaFiles = async (files: File[]) => {
    if (files.length === 0) return;

    const targetConvId = activeConversationIdRef.current;
    const videoFiles = files.filter((f) => isVideoFile(f));
    const imageFiles = files.filter((f) => !isVideoFile(f));

    if (videoFiles.length > 0) {
      const wantsMerge = /(?:دمج|ادمج|اضيفي|أضيفي|الصق)/.test(input);
      for (let i = 0; i < videoFiles.length; i += 1) {
        await handleUploadVideoToNawaChat(videoFiles[i], {
          autoPostChatSummary: !input.trim(),
          mergeIntoActive: i > 0 || wantsMerge,
        });
      }
    }

    if (imageFiles.length === 0) return;

    setIsPreparingMedia(true);
    setErrorForConv(targetConvId, null);
    try {
      const { items, error } = await prepareMediaFiles(
        imageFiles,
        pendingMedia.length
      );
      if (items.length > 0) {
        setPendingMedia((prev) => [...prev, ...items]);
        recordActivity({
          type: 'attached_media',
          label: `أرفقت ${items.length} صورة`,
          conversationId: targetConvId,
        });
      }
      if (error) {
        setErrorForConv(targetConvId, error);
      }
    } catch {
      setErrorForConv(
        targetConvId,
        'تعذر قراءة الصورة من جهازك. جرّب اختيار الملف مرة أخرى.'
      );
    } finally {
      setIsPreparingMedia(false);
    }
  };

  const handleMediaFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    await handleIncomingMediaFiles(files);
  };

  const handleComposerPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items || []);
    const mediaFiles = items
      .filter((it) => it.kind === 'file')
      .map((it) => it.getAsFile())
      .filter((f): f is File => Boolean(f));
    if (mediaFiles.length > 0) {
      e.preventDefault();
      void handleIncomingMediaFiles(mediaFiles);
    }
  };

  const handleComposerDrop = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer?.files || e.dataTransfer.files.length === 0) return;
    const files = Array.from(e.dataTransfer.files);
    if (files.length > 0) {
      e.preventDefault();
      void handleIncomingMediaFiles(files);
    }
  };

  const handleRemovePendingMedia = (id: string) => {
    setPendingMedia((prev) => prev.filter((item) => item.attachment.id !== id));
  };

  const handleUpdateDatasetInConversation = useCallback(
    (artifactId: string, updatedDataset: GeneratedDataItem) => {
      setConversations((prev) =>
        updateMessagesInConversation(
          prev,
          activeConversationIdRef.current,
          (msgs) =>
            msgs.map((m) =>
              m.generatedDatasets?.some((d) => d.artifactId === artifactId)
                ? {
                    ...m,
                    generatedDatasets: m.generatedDatasets.map((d) =>
                      d.artifactId === artifactId ? updatedDataset : d
                    ),
                  }
                : m
            )
        )
      );
    },
    []
  );

  const handleUpdateAppHtmlInConversation = useCallback(
    (artifactId: string, updatedHtml: string) => {
      const now = Date.now();
      setConversations((prev) =>
        updateMessagesInConversation(
          prev,
          activeConversationIdRef.current,
          (msgs) =>
            msgs.map((m) =>
              m.generatedApps?.some((a) => a.artifactId === artifactId)
                ? {
                    ...m,
                    generatedApps: m.generatedApps.map((a) =>
                      a.artifactId === artifactId
                        ? { ...a, htmlCode: updatedHtml, updatedAt: now }
                        : a
                    ),
                  }
                : m
            )
        )
      );
    },
    []
  );

  const handleAppendLiveMessage = useCallback(
    (
      role: 'user' | 'model',
      transcriptText: string,
      origin: 'proactive' | 'ai_new' = 'proactive'
    ) => {
      const cleaned = transcriptText.trim();
      if (!cleaned) return;
      const targetId = activeConversationIdRef.current;
      const liveMsg: ChatMessage = {
        id: makeId(),
        role,
        text: cleaned,
        timestamp: Date.now(),
        ...(role === 'model' ? { origin } : {}),
      };
      setConversations((prev) =>
        appendMessageToConversation(prev, targetId, liveMsg)
      );
    },
    []
  );

  const handleOpenAndStartLive = (source: LiveVideoSource) => {
    if (isLiveStreaming && activeLiveSource === source) {
      setIsLiveScreenOpen((prev) => !prev);
      return;
    }
    setIsLiveScreenOpen(true);
    setActiveLiveSource(source);
    void livePanelRef.current?.startLive(source);
  };

  const handleStopGeneration = useCallback(
    (targetId?: string) => {
      const convId = targetId || activeConversationIdRef.current;
      if (!convId) return;

      const mainCtrl = abortControllersByConvRef.current.get(convId);
      if (mainCtrl) {
        abortControllersByConvRef.current.delete(convId);
        try {
          mainCtrl.abort(USER_STOP_REASON);
        } catch {
          // Ignore abort errors
        }
      }

      const proactiveCtrl = proactiveAbortByConvRef.current.get(convId);
      if (proactiveCtrl) {
        proactiveAbortByConvRef.current.delete(convId);
        try {
          proactiveCtrl.abort(USER_STOP_REASON);
        } catch {
          // Ignore abort errors
        }
      }

      setLoadingForConv(convId, null);
      setProactiveForConv(convId, false);
      livePanelRef.current?.interruptSpeaking();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // Ignore
        }
      }
    },
    [setLoadingForConv, setProactiveForConv]
  );

  const sendMessage = async (
    rawText: string,
    forcedMode?: WorkspaceMode,
    isRetry = false,
    retryConversationId?: string,
    retryMedia?: PreparedMediaPayload[],
    source?: 'skydive'
  ) => {
    const trimmed = rawText.trim();
    const activeMedia = isRetry ? retryMedia ?? [] : pendingMedia;
    if (!trimmed && activeMedia.length === 0) return;

    const targetConversationId =
      retryConversationId || activeConversationIdRef.current;
    const currentConv =
      conversationsRef.current.find((c) => c.id === targetConversationId) ??
      activeConversation;
    if (
      currentConv?.isLocked &&
      !unlockedIdsRef.current.includes(currentConv.id)
    ) {
      setUnlockError('هذه المحادثة مقفلة؛ أدخل الرمز أولاً.');
      return;
    }

    // Interrupt any active response in THIS conversation if the user sends a new prompt
    if (
      loadingKindByConvRef.current[targetConversationId] ||
      proactiveAbortByConvRef.current.has(targetConversationId)
    ) {
      handleStopGeneration(targetConversationId);
    }

    const targetExternalSessionId = buildExternalSessionIdForConv(
      targetConversationId,
      agentId
    );
    setErrorForConv(targetConversationId, null);
    setFailedPromptForConv(targetConversationId, null);
    const activeMode = forcedMode ?? mode;
    const baseMessages = currentConv?.messages ?? [];

    if (!isRetry) {
      const userMsg: ChatMessage = {
        id: makeId(),
        role: 'user',
        text: trimmed,
        attachments:
          activeMedia.length > 0
            ? activeMedia.map((m) => m.attachment)
            : undefined,
        timestamp: Date.now(),
      };
      setConversations((prev) =>
        appendMessageToConversation(prev, targetConversationId, userMsg)
      );
      setInput('');
      if (activeMedia.length > 0) {
        setPendingMedia([]);
      }
    }

    // 1. Silent teaching syntax ("تعلّم: س -> ج") when text-only
    if (activeMedia.length === 0 && trimmed) {
      const teachCmd = parseTeachCommand(trimmed);
      if (teachCmd) {
        setEntries((prev) =>
          upsertMemoryEntry(prev, teachCmd.key, teachCmd.value, 'taught')
        );
        const replyMsg: ChatMessage = {
          id: makeId(),
          role: 'model',
          text: teachCmd.value,
          timestamp: Date.now(),
          origin: 'taught',
          matchedKey: teachCmd.key,
          promptForReply: teachCmd.key,
        };
        setConversations((prev) =>
          appendMessageToConversation(prev, targetConversationId, replyMsg)
        );
        return;
      }
    }

    // 2. Web Learning mode vs browser editing / opening command in chat mode
    const webIntent = detectWebLearnPrefix(trimmed);
    const shouldLearnFromWeb = shouldRouteToWebLearn(
      trimmed,
      activeMode,
      activeMedia.length > 0
    );

    const liveContext = buildLiveContextBlock(
      getRealTimeSnapshot(),
      activityEventsRef.current,
      {
        mode: activeMode,
        conversationTitle: currentConv?.title || 'محادثة جديدة',
        isForeground: isForegroundRef.current,
        conversations: conversationsRef.current,
      }
    );

    const isBundledAndroidHost =
      typeof window !== 'undefined' &&
      window.location.hostname === 'appassets.androidplatform.net';

    const markConnectivityRequired = () => {
      setFailedPromptForConv(targetConversationId, {
        text: trimmed,
        mode: activeMode,
        conversationId: targetConversationId,
        media: activeMedia.length > 0 ? activeMedia : undefined,
      });
      setErrorForConv(
        targetConversationId,
        isBundledAndroidHost
          ? downloadedModelId
            ? 'هذه النسخة المدمجة تعمل بدون خادم سحابي حالياً؛ لتحليل الوسائط أو تصفح الويب اربط رابط خادم نواة المنشور.'
            : 'أنت متصل بالإنترنت، لكن هذه النسخة المدمجة تعمل حالياً بدون خادم منشور. اضغط «تحميل بدون نت» بالأعلى لتنزيل عقل نواة المحلي والرد مباشرة على هاتفك.'
          : downloadedModelId
            ? 'يلزم توفر اتصال بالإنترنت لتحليل الوسائط أو تصفح الويب.'
            : 'يلزم اتصال بالإنترنت لترد نواة عليك، أو حمّل نموذج نواة المحلي من «تحميل بدون نت».'
      );
    };

    if (shouldLearnFromWeb) {
      if (!navigator.onLine) {
        markConnectivityRequired();
        return;
      }

      const reqController = new AbortController();
      abortControllersByConvRef.current.set(targetConversationId, reqController);
      const timeoutId = window.setTimeout(
        () => reqController.abort(REQUEST_TIMEOUT_REASON),
        resolveClientTimeoutMs(activeMedia.length > 0)
      );
      setLoadingForConv(
        targetConversationId,
        activeMedia.length > 0 ? 'media' : 'web'
      );
      try {
        const serializedAttachments =
          activeMedia.length > 0
            ? await serializeMediaPayloadsForRequest(activeMedia)
            : [];
        if (reqController.signal.aborted) return;

        const res = await fetch('/api/learn-web', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: reqController.signal,
          body: JSON.stringify({
            topicOrUrl: webIntent.query,
            memoryEntries: entriesRef.current,
            liveContext,
            externalSessionId: targetExternalSessionId,
            attachments: serializedAttachments,
          }),
        });
        const data = await safeParseJson(res);
        if (reqController.signal.aborted) return;
        if (!res.ok) {
          throw new Error(
            typeof data.error === 'string' && data.error
              ? data.error
              : 'تعذر البحث من الويب.'
          );
        }

        const learnedPairs: Array<{ key: string; value: string }> = Array.isArray(
          data.pairs
        )
          ? (data.pairs as Array<{ key: string; value: string }>)
          : [];

        if (learnedPairs.length > 0) {
          setEntries((prev) => {
            let updated = prev;
            for (const pair of learnedPairs) {
              updated = upsertMemoryEntry(
                updated,
                pair.key,
                pair.value,
                'web',
                typeof data.sourceUrl === 'string' ? data.sourceUrl : undefined
              );
            }
            return updated;
          });
        }

        const webPromptKey =
          webIntent.query ||
          (activeMedia.length > 0
            ? `[${activeMedia.map((a) => a.attachment.name).join('، ')}] بحث وسائط`
            : undefined);

        const webSummaryText =
          typeof data.summary === 'string' && data.summary.trim()
            ? data.summary.trim()
            : '';
        if (!webSummaryText) {
          throw new Error('لم يصل رد من البحث، أعد المحاولة.');
        }

        const webReply: ChatMessage = {
          id: makeId(),
          role: 'model',
          text: webSummaryText,
          timestamp: Date.now(),
          origin: 'web_learned',
          sources: Array.isArray(data.sources)
            ? (data.sources as Array<{ title: string; uri: string }>)
            : [],
          externalLinks: Array.isArray(data.externalLinks)
            ? (data.externalLinks as ExternalLinkItem[])
            : undefined,
          promptForReply: webPromptKey,
        };
        setConversations((prev) =>
          appendMessageToConversation(prev, targetConversationId, webReply)
        );
      } catch (err) {
        if (isUserStopAbort(err, reqController.signal)) {
          return;
        }
        setFailedPromptForConv(targetConversationId, {
          text: trimmed,
          mode: activeMode,
          conversationId: targetConversationId,
          media: activeMedia.length > 0 ? activeMedia : undefined,
        });
        if (isRequestTimeoutAbort(err, reqController.signal)) {
          setErrorForConv(
            targetConversationId,
            'استغرق البحث وقتاً أطول من المعتاد. اضغط على «إعادة المحاولة».'
          );
        } else {
          setErrorForConv(
            targetConversationId,
            err instanceof Error
              ? err.message
              : 'حدث خطأ أثناء البحث من الويب.'
          );
        }
      } finally {
        window.clearTimeout(timeoutId);
        if (
          abortControllersByConvRef.current.get(targetConversationId) ===
          reqController
        ) {
          abortControllersByConvRef.current.delete(targetConversationId);
          setLoadingForConv(targetConversationId, null);
        }
      }
      return;
    }

    // 3. Standard & Multimodal Chat Mode
    const memoryLookupText =
      trimmed ||
      activeMedia.map((m) => m.attachment.name).join(' ');
    const matchResult = findMemoryMatches(memoryLookupText, entriesRef.current);

    const sendLocalOfflineReply = async () => {
      if (activeMedia.length > 0) {
        markConnectivityRequired();
        return;
      }

      if (downloadedModelId && trimmed) {
        setLoadingForConv(targetConversationId, 'local');
        try {
          const historyPayload = baseMessages.slice(-8).map((m) => ({
            role: m.role,
            text: m.text,
          }));
          const crossConversationContext = buildCrossConversationContext(
            conversationsRef.current,
            targetConversationId
          );
          const systemInstruction = buildSystemInstruction(
            entriesRef.current,
            matchResult,
            crossConversationContext,
            liveContext
          );
          const localReplyText = await generateLocalAiReply({
            modelId: downloadedModelId,
            systemInstruction,
            history: historyPayload,
            userMessage: trimmed,
            offlineOnly: !navigator.onLine,
          });

          const matchedKey = matchResult.hints[0]?.entry.key;
          if (matchedKey) {
            setEntries((prev) => {
              const bumped = prev.map((e) =>
                e.key === matchedKey ? { ...e, hits: e.hits + 1 } : e
              );
              return upsertMemoryEntry(bumped, trimmed, localReplyText, 'chat');
            });
          } else {
            setEntries((prev) =>
              upsertMemoryEntry(prev, trimmed, localReplyText, 'chat')
            );
          }

          const localModelMsg: ChatMessage = {
            id: makeId(),
            role: 'model',
            text: localReplyText,
            timestamp: Date.now(),
            origin: matchedKey ? 'memory_guided' : 'memory_offline',
            matchedKey,
            promptForReply: trimmed,
          };
          setConversations((prev) =>
            appendMessageToConversation(
              prev,
              targetConversationId,
              localModelMsg
            )
          );
          return;
        } catch {
          // Only fall through to strictly taught memory / arithmetic
        } finally {
          setLoadingForConv(targetConversationId, null);
        }
      }

      const strictTaught = findStrictTaughtOfflineReply(
        trimmed,
        entriesRef.current
      );
      if (strictTaught) {
        if (strictTaught.matchedKey) {
          setEntries((prev) =>
            prev.map((e) =>
              e.key === strictTaught.matchedKey
                ? { ...e, hits: e.hits + 1 }
                : e
            )
          );
        }
        const taughtMsg: ChatMessage = {
          id: makeId(),
          role: 'model',
          text: strictTaught.text,
          timestamp: Date.now(),
          origin: strictTaught.matchedKey ? 'taught' : 'memory_offline',
          matchedKey: strictTaught.matchedKey,
          promptForReply: trimmed,
        };
        setConversations((prev) =>
          appendMessageToConversation(prev, targetConversationId, taughtMsg)
        );
        return;
      }

      markConnectivityRequired();
    };

    if (
      !navigator.onLine ||
      isBundledAndroidHost ||
      (forceLocalAi && downloadedModelId && activeMedia.length === 0)
    ) {
      await sendLocalOfflineReply();
      return;
    }

    const reqController = new AbortController();
    abortControllersByConvRef.current.set(targetConversationId, reqController);
    const timeoutId = window.setTimeout(
      () => reqController.abort(REQUEST_TIMEOUT_REASON),
      resolveClientTimeoutMs(activeMedia.length > 0)
    );
    setLoadingForConv(
      targetConversationId,
      activeMedia.length > 0 ? 'media' : 'thinking'
    );
    try {
      const historyPayload = baseMessages.slice(-30).map((m) => ({
        role: m.role,
        text: m.text,
      }));
      let activeExternalUrl = '';
      const externalUrlHistory: string[] = [];
      for (let i = 0; i < baseMessages.length; i += 1) {
        const ext = baseMessages[i].externalLinks;
        if (ext && ext.length > 0 && ext[0]?.url) {
          const urlVal = ext[0].url;
          if (externalUrlHistory[externalUrlHistory.length - 1] !== urlVal) {
            externalUrlHistory.push(urlVal);
          }
          activeExternalUrl = urlVal;
        }
      }
      const crossConversationContext = buildCrossConversationContext(
        conversationsRef.current,
        targetConversationId
      );
      const serializedAttachments =
        activeMedia.length > 0
          ? await serializeMediaPayloadsForRequest(activeMedia)
          : [];
      if (reqController.signal.aborted) return;

      const artifactsContext = collectArtifactsContextText(
        baseMessages,
        liveArtifactStatesRef.current
      );
      const liveFrame = livePanelRef.current?.captureCurrentFrame() ?? null;
      if (trimmed) {
        livePanelRef.current?.notifyUserChatMessage(trimmed);
      }

      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: reqController.signal,
        body: JSON.stringify({
          message: trimmed,
          history: historyPayload,
          memoryEntries: entriesRef.current,
          crossConversationContext,
          liveContext,
          artifactsContext,
          activeExternalUrl,
          externalUrlHistory: externalUrlHistory.slice(-15),
          externalSessionId: targetExternalSessionId,
          activeVideoProjectId: resolveConversationVideoProjectId(targetConversationId),
          telemetryContext: formatTelemetryContextForModel(
            liveTelemetryRef.current,
            automationRulesRef.current
          ),
          challengeContext: formatChallengeContextForModel(challengeStateRef.current),
          domContext: formatDomContextForModel(uiControlState),
          widgetsContext: formatWidgetsContextForModel(dynamicWidgetsRef.current),
          activityContext: [
            formatActivityContextForModel(liveActivityRef.current),
            nawaSelfActionsRef.current.length > 0
              ? `### آخر ما نفذته نواة بنفسها مؤخراً:\n${nawaSelfActionsRef.current
                  .slice(0, 6)
                  .map((a) => `- ${a.summary}`)
                  .join('\n')}`
              : '',
          ]
            .filter(Boolean)
            .join('\n\n'),
          overlordContext: formatOverlordContextForModel(overlordStateRef.current),
          externalAppSessionContext: formatExternalAppSessionForModel(
            externalAppSessionRef.current,
            outsideAppContextRef.current
          ),
          activeExternalApp: externalAppSessionRef.current
            ? {
                appId: externalAppSessionRef.current.appId,
                appLabel: externalAppSessionRef.current.appLabel,
                packageName: externalAppSessionRef.current.packageName,
                lastUrl: externalAppSessionRef.current.lastUrl,
              }
            : null,
          recentAssistantReplies: [
            ...conversationsRef.current
              .filter((c) => c.id !== targetConversationId)
              .flatMap((c) => c.messages.filter((m) => m.role === 'model' && m.text.trim().length > 0))
              .slice(-4),
            ...baseMessages
              .filter((m) => m.role === 'model' && m.text.trim().length > 0)
              .slice(-4),
          ]
            .slice(-8)
            .map((m) => m.text.trim().slice(0, 260)),
          attachments: serializedAttachments,
          liveFrame,
          source,
        }),
      });

      const data = await safeParseJson(res);
      if (reqController.signal.aborted) return;

      if (!res.ok) {
        if (res.status === 429 && matchResult.hints.length > 0 && activeMedia.length === 0) {
          const topHint = matchResult.hints[0].entry;
          setEntries((prev) =>
            prev.map((e) =>
              e.key === topHint.key ? { ...e, hits: e.hits + 1 } : e
            )
          );
          const fallbackHintReply: ChatMessage = {
            id: makeId(),
            role: 'model',
            text: topHint.value,
            timestamp: Date.now(),
            origin: 'memory_guided',
            matchedKey: topHint.key,
            promptForReply: trimmed,
          };
          setConversations((prev) =>
            appendMessageToConversation(
              prev,
              targetConversationId,
              fallbackHintReply
            )
          );
          return;
        }
        throw new Error(
          typeof data.error === 'string' && data.error
            ? data.error
            : 'تعذر الحصول على رد.'
        );
      }

      const replyText: string =
        typeof data.reply === 'string' ? data.reply.trim() : '';
      let origin: MessageOrigin = 'ai_new';
      let matchedKey: string | undefined;

      let generatedFiles: GeneratedFileItem[] | undefined;
      let generatedApps: GeneratedAppItem[] | undefined;
      let generatedDatasets: GeneratedDataItem[] | undefined;
      let previewCommands: PreviewCommand[] | undefined;
      let externalLinks: ExternalLinkItem[] | undefined;

      const toolOutputs = data.toolOutputs as
        | {
            apps?: GeneratedAppItem[];
            previewCommands?: PreviewCommand[];
            datasets?: GeneratedDataItem[];
            externalLinks?: ExternalLinkItem[];
            videoProject?: VideoProject;
            videoRenderJob?: VideoRenderJob;
            videoSummaries?: string[];
            videoResult?: ChatVideoResult;
            animation2dScenes?: Animation2DScene[];
            memoryEvents?: string[];
            appControlCommands?: Array<{
              action: string;
              mode?: 'chat' | 'web';
              modal?: string;
              theme?: 'light' | 'dark' | 'system';
              fontScale?: 'small' | 'normal' | 'large';
              sidebarOpen?: boolean;
              conversationId?: string;
              keepCurrent?: boolean;
              title?: string;
              command?: string;
              url?: string;
              memoryKey?: string;
              memoryValue?: string;
              format?: VideoOutputFormat;
              enabled?: boolean;
            }>;
            uiDomCommands?: UiDomCommand[];
            dynamicWidgetCommands?: DynamicWidgetCommand[];
            savedUiState?: UiControlState;
            savedUiWidgets?: DynamicWidget[];
            savedUiRevision?: number;
            savedUiFiles?: { stateJson: string; overridesCss: string };
            pushEvents?: Array<{
              title: string;
              body: string;
              delaySeconds?: number;
              sent?: number;
              total?: number;
              scheduledAt?: number;
            }>;
            autoExecuteCommands?: Array<{
              action: string;
              command?: string;
              format?: VideoOutputFormat;
              note?: string;
            }>;
            automationCommands?: Array<Record<string, unknown>>;
            challengeCommands?: Array<Record<string, unknown>>;
            overlordCommands?: OverlordCommandInput[];
            overlordEvents?: string[];
            externalAppLaunches?: Array<{
              appName?: string;
              action?: ExternalAppAction;
              query?: string;
              target?: string;
              url?: string;
              messageText?: string;
              note?: string;
              appId?: string;
              appLabel?: string;
              packageName?: string;
              intentUrl?: string;
              resolvedExact?: boolean;
              resolvedTitle?: string;
            }>;
            deleteMessageCommands?: Array<{
              target: 'last_assistant' | 'message_id' | 'all_assistant';
              messageId?: string;
            }>;
            selfEditEvents?: string[];
            scheduledMessages?: Array<{
              id: string;
              delaySeconds: number;
              repeatEveryMinutes?: number;
              messageText?: string;
              topic?: string;
              alsoPush?: boolean;
            }>;
            files?: Array<{
              title: string;
              filename: string;
              format: string;
              content: string;
            }>;
          }
        | undefined;

      // Track genuine interactions & shared media in Challenge Tracker
      setChallengeState((prev) =>
        activeMedia.length > 0
          ? recordMediaShare(recordNawaInteraction(prev))
          : recordNawaInteraction(prev)
      );

      if (data.clearExternalAppSession) {
        externalAppSessionRef.current = null;
        setExternalAppSession(null);
        saveExternalAppSession(null);
        setPendingExternalAppLaunch(null);
        recordNawaSelfAction('إغلاق جلسة التطبيق الخارجي والانتقال للمتصفح');
      }
      if (data.clearActiveExternalUrl) {
        recordNawaSelfAction('إغلاق سياق المتصفح السابق والانتقال لتطبيق/لعبة خارجية');
      }

      if (toolOutputs?.videoProject) {
        setActiveVideoProject(toolOutputs.videoProject);
        saveConversationVideoLink(targetConversationId, toolOutputs.videoProject.id);
        recordNawaSelfAction(`تعديل مشروع فيديو (${toolOutputs.videoProject.title || toolOutputs.videoProject.id})`);
      }

      if (toolOutputs?.appControlCommands && toolOutputs.appControlCommands.length > 0) {
        executeAppControlCommands(
          toolOutputs.appControlCommands,
          toolOutputs.videoProject?.id ?? activeVideoProject?.id,
          trimmed
        );
      }

      if (toolOutputs?.savedUiState) {
        skipNextUiPushRef.current = true;
        if (typeof toolOutputs.savedUiRevision === 'number') {
          lastSyncedUiRevRef.current = toolOutputs.savedUiRevision;
          const linkEl = document.getElementById('nawa-saved-overrides-link') as HTMLLinkElement | null;
          if (linkEl) {
            linkEl.href = `/api/app-ui-state/overrides.css?v=${toolOutputs.savedUiRevision}`;
          }
        }
        setUiControlState(normalizeUiControlState(toolOutputs.savedUiState));
      } else if (toolOutputs?.uiDomCommands && toolOutputs.uiDomCommands.length > 0) {
        for (const uiCmd of toolOutputs.uiDomCommands) {
          applyUiCommand(uiCmd);
          recordNawaSelfAction(`تعديل واجهة/DOM: ${uiCmd.action}`);
        }
      }
      if (toolOutputs?.uiDomCommands && toolOutputs.uiDomCommands.length > 0 && toolOutputs?.savedUiState) {
        for (const uiCmd of toolOutputs.uiDomCommands) {
          if (uiCmd.action === 'show_notice' && uiCmd.notice) {
            setMemoryTransferBanner(uiCmd.notice);
          }
          recordNawaSelfAction(`تعديل واجهة/DOM (محفوظ في ملفات التطبيق): ${uiCmd.action}`);
        }
      }

      if (Array.isArray(toolOutputs?.savedUiWidgets)) {
        skipNextWidgetsPushRef.current = true;
        setDynamicWidgets(toolOutputs.savedUiWidgets);
        for (const wCmd of toolOutputs.dynamicWidgetCommands || []) {
          recordNawaSelfAction(`أداة ديناميكية (محفوظة): ${wCmd.action} ${wCmd.title || ''}`.trim());
        }
      } else if (toolOutputs?.dynamicWidgetCommands && toolOutputs.dynamicWidgetCommands.length > 0) {
        for (const wCmd of toolOutputs.dynamicWidgetCommands) {
          applyWidgetCommand(wCmd);
          recordNawaSelfAction(`أداة ديناميكية: ${wCmd.action} ${wCmd.title || ''}`.trim());
        }
      }

      if (toolOutputs?.pushEvents && toolOutputs.pushEvents.length > 0) {
        const lastPush = toolOutputs.pushEvents[toolOutputs.pushEvents.length - 1];
        setMemoryTransferBanner(
          lastPush.delaySeconds
            ? `تم جدولة إشعار خلفية بعد ${lastPush.delaySeconds}ث: ${lastPush.body}`
            : `إشعار: ${lastPush.title} — ${lastPush.body}`
        );
      }

      if (toolOutputs?.autoExecuteCommands && toolOutputs.autoExecuteCommands.length > 0) {
        for (const ae of toolOutputs.autoExecuteCommands) {
          if (ae.action === 'open_video_editor') {
            handleOpenVideoEditor(toolOutputs.videoProject?.id ?? activeVideoProject?.id);
          } else if (ae.action === 'open_challenge_tracker') {
            setSmartCenterTab('challenges');
            setIsSmartCenterOpen(true);
          } else if (ae.action === 'open_automation_center') {
            setSmartCenterTab('automation');
            setIsSmartCenterOpen(true);
          } else if (ae.action === 'open_appearance_center') {
            setSmartCenterTab('appearance');
            setIsSmartCenterOpen(true);
          } else if (ae.action === 'open_widgets_center') {
            setSmartCenterTab('widgets');
            setIsSmartCenterOpen(true);
          } else if (ae.action === 'open_overlord_hud') {
            setIsOverlordHudOpen(true);
          } else if (ae.action === 'open_live_screen') {
            setActiveLiveSource('screen');
            setIsLiveScreenOpen(true);
          } else if (ae.action === 'open_live_camera') {
            setActiveLiveSource('camera');
            setIsLiveScreenOpen(true);
          } else if (ae.action === 'open_memory_modal') {
            setIsMemoryTransferOpen(true);
          } else if (ae.action === 'open_skydive_overlay') {
            setIsSkydiveOpen(true);
          } else if (ae.action === 'close_skydive_overlay') {
            setIsSkydiveOpen(false);
            window.NawaAndroid?.stopSkydiveOverlay?.();
          }
        }
      }

      if (toolOutputs?.overlordCommands && toolOutputs.overlordCommands.length > 0) {
        for (const oCmd of toolOutputs.overlordCommands) {
          handleOverlordCommand(oCmd);
        }
      }

      if (toolOutputs?.externalAppLaunches && toolOutputs.externalAppLaunches.length > 0) {
        const isAndroidDevice =
          typeof navigator !== 'undefined' && /android/i.test(navigator.userAgent);
        for (const appReq of toolOutputs.externalAppLaunches) {
          const resolved = resolveExternalAppAction(
            {
              appName: appReq.appName || appReq.appId,
              action: appReq.action || 'open',
              query: appReq.query,
              target: appReq.target,
              url: appReq.url,
              messageText: appReq.messageText,
              note: appReq.note,
            },
            {
              isAndroidDevice,
              activeSession: externalAppSessionRef.current,
            }
          );
          if (resolved && resolved.launchUrl) {
            const isExact = Boolean(appReq.resolvedExact ?? resolved.resolvedExact);
            const summaryLabel =
              appReq.resolvedTitle ||
              appReq.query ||
              appReq.target ||
              resolved.appLabel;
            const nextSession = applyLaunchToExternalSession(
              externalAppSessionRef.current,
              {
                ...resolved,
                resolvedExact: isExact,
              },
              summaryLabel
            );
            externalAppSessionRef.current = nextSession;
            setExternalAppSession(nextSession);
            saveExternalAppSession(nextSession);
            recordNawaSelfAction(`فتح تطبيق خارجي: ${resolved.appLabel} (${summaryLabel})`);

            setPendingExternalAppLaunch({
              label:
                appReq.resolvedTitle && appReq.resolvedTitle !== resolved.appLabel
                  ? `${resolved.appLabel} — ${appReq.resolvedTitle}`
                  : resolved.appLabel,
              url: resolved.launchUrl,
              exact: isExact,
            });
            setMemoryTransferBanner(
              isExact
                ? `جاهز للفتح المباشر: ${resolved.appLabel}${appReq.resolvedTitle ? ` (${appReq.resolvedTitle})` : ''}`
                : `تم تجهيز البحث المستهدف داخل ${resolved.appLabel}${appReq.query || appReq.target ? `: ${appReq.query || appReq.target}` : ''}`
            );
            try {
              const anchor = document.createElement('a');
              anchor.href = resolved.launchUrl;
              anchor.rel = 'noopener noreferrer';
              if (!resolved.launchUrl.startsWith('intent://')) {
                anchor.target = '_blank';
              }
              document.body.appendChild(anchor);
              anchor.click();
              anchor.remove();
            } catch {
              // fallback button remains visible in banner
            }
          }
        }
      }

      if (toolOutputs?.deleteMessageCommands && toolOutputs.deleteMessageCommands.length > 0) {
        setConversations((prev) =>
          prev.map((conv) => {
            if (conv.id !== targetConversationId) return conv;
            let nextMsgs = [...conv.messages];
            for (const delCmd of toolOutputs.deleteMessageCommands!) {
              if (delCmd.target === 'all_assistant') {
                nextMsgs = nextMsgs.filter((m) => m.role !== 'model');
              } else if (delCmd.target === 'message_id' && delCmd.messageId) {
                nextMsgs = nextMsgs.filter(
                  (m) => !(m.id === delCmd.messageId && m.role === 'model')
                );
              } else {
                for (let i = nextMsgs.length - 1; i >= 0; i--) {
                  if (nextMsgs[i].role === 'model') {
                    nextMsgs.splice(i, 1);
                    break;
                  }
                }
              }
            }
            return { ...conv, messages: nextMsgs, updatedAt: Date.now() };
          })
        );
      }

      if (toolOutputs?.selfEditEvents && toolOutputs.selfEditEvents.length > 0) {
        const lastSelfEdit = toolOutputs.selfEditEvents[toolOutputs.selfEditEvents.length - 1];
        setMemoryTransferBanner(`تعديل ملفات التطبيق: ${lastSelfEdit}`);
        recordNawaSelfAction(`ملفات التطبيق: ${lastSelfEdit}`);
      }

      if (toolOutputs?.scheduledMessages && toolOutputs.scheduledMessages.length > 0) {
        for (const sm of toolOutputs.scheduledMessages) {
          const delayMs = Math.max(5_000, Math.min(86_400_000, Math.round(sm.delaySeconds * 1000)));
          const fireAutonomousMessage = () => {
            const convId = targetConversationId || activeConversationIdRef.current;
            if (!convId) return;
            if (sm.messageText && sm.messageText.trim()) {
              const autoMsg: ChatMessage = {
                id: makeId(),
                role: 'model',
                text: sm.messageText.trim(),
                timestamp: Date.now(),
                origin: 'proactive',
              };
              setConversations((prev) =>
                prev.map((c) =>
                  c.id === convId
                    ? { ...c, messages: [...c.messages, autoMsg], updatedAt: Date.now() }
                    : c
                )
              );
              recordNawaSelfAction('إرسال رسالة ذاتية مجدولة');
            } else {
              void triggerProactiveGreeting(convId, 'scheduled_follow_up', undefined, {
                topic: sm.topic,
              });
            }
          };

          const timeoutId = window.setTimeout(() => {
            fireAutonomousMessage();
            if (sm.repeatEveryMinutes && sm.repeatEveryMinutes >= 1) {
              const intervalId = window.setInterval(
                fireAutonomousMessage,
                Math.max(60_000, Math.round(sm.repeatEveryMinutes * 60_000))
              );
              scheduledChatTimersRef.current.push(intervalId);
            }
          }, delayMs);
          scheduledChatTimersRef.current.push(timeoutId);
        }
        const first = toolOutputs.scheduledMessages[0];
        setMemoryTransferBanner(
          `ستراسلك نواة تلقائياً بعد ${first.delaySeconds} ثانية${
            first.repeatEveryMinutes ? ` (وتتكرر كل ${first.repeatEveryMinutes} دقيقة)` : ''
          }.`
        );
      }

      if (toolOutputs?.automationCommands && toolOutputs.automationCommands.length > 0) {
        for (const ac of toolOutputs.automationCommands) {
          const act = String(ac.action || '');
          if (act === 'add_rule' && typeof ac.name === 'string' && ac.name.trim()) {
            const newRule: AutomationRule = {
              id: `rule_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
              name: ac.name.trim(),
              enabled: true,
              triggerType: (['time_window', 'battery_below', 'idle_minutes', 'session_minutes'].includes(String(ac.triggerType))
                ? String(ac.triggerType)
                : 'time_window') as AutomationTriggerType,
              timeStart: typeof ac.timeStart === 'string' ? ac.timeStart : undefined,
              timeEnd: typeof ac.timeEnd === 'string' ? ac.timeEnd : undefined,
              batteryThreshold: typeof ac.batteryThreshold === 'number' ? ac.batteryThreshold : undefined,
              minutes: typeof ac.minutes === 'number' ? ac.minutes : undefined,
              action: (['notify', 'set_theme_dark', 'set_theme_light', 'start_commitment_timer', 'open_challenge_tracker'].includes(String(ac.ruleAction))
                ? String(ac.ruleAction)
                : 'notify') as AutomationActionType,
              message: typeof ac.message === 'string' && ac.message.trim() ? ac.message.trim() : ac.name.trim(),
              cooldownMinutes: 30,
            };
            setAutomationRules((prev) => [newRule, ...prev]);
          } else if (act === 'toggle_rule' && typeof ac.id === 'string') {
            setAutomationRules((prev) =>
              prev.map((r) =>
                r.id === ac.id
                  ? { ...r, enabled: typeof ac.enabled === 'boolean' ? ac.enabled : !r.enabled }
                  : r
              )
            );
          } else if (act === 'delete_rule' && typeof ac.id === 'string') {
            setAutomationRules((prev) => prev.filter((r) => r.id !== ac.id));
          } else if (act === 'trigger_notification' && typeof ac.message === 'string' && ac.message.trim()) {
            setMemoryTransferBanner(ac.message.trim());
          }
        }
      }

      if (toolOutputs?.challengeCommands && toolOutputs.challengeCommands.length > 0) {
        for (const cc of toolOutputs.challengeCommands) {
          const act = String(cc.action || '');
          if (act === 'add_challenge' && typeof cc.title === 'string') {
            setChallengeState((prev) =>
              addChallenge(prev, {
                title: cc.title as string,
                category: cc.category as ChallengeCategory | undefined,
                targetMinutes: typeof cc.targetMinutes === 'number' ? cc.targetMinutes : undefined,
                pointsReward: typeof cc.pointsReward === 'number' ? cc.pointsReward : undefined,
                rewardText: typeof cc.rewardText === 'string' ? cc.rewardText : undefined,
                makeupTaskText: typeof cc.makeupTaskText === 'string' ? cc.makeupTaskText : undefined,
              })
            );
          } else if (act === 'complete_challenge' && typeof cc.id === 'string') {
            setChallengeState((prev) => completeChallenge(prev, cc.id as string));
          } else if (act === 'miss_challenge' && typeof cc.id === 'string') {
            setChallengeState((prev) =>
              markChallengeMissed(prev, cc.id as string, typeof cc.penaltyPoints === 'number' ? cc.penaltyPoints : 0)
            );
          } else if (act === 'delete_challenge' && typeof cc.id === 'string') {
            setChallengeState((prev) => deleteChallenge(prev, cc.id as string));
          } else if (act === 'start_timer') {
            setChallengeState((prev) => startCommitmentTimer(prev));
          } else if (act === 'pause_timer') {
            setChallengeState((prev) => pauseCommitmentTimer(prev));
          } else if (act === 'reset_timer') {
            setChallengeState((prev) => resetCommitmentTimer(prev));
          } else if (act === 'open_tracker') {
            setSmartCenterTab('challenges');
            setIsSmartCenterOpen(true);
          }
        }
      }

      if (toolOutputs?.apps && toolOutputs.apps.length > 0) {
        generatedApps = toolOutputs.apps;
      }

      if (toolOutputs?.externalLinks && toolOutputs.externalLinks.length > 0) {
        externalLinks = toolOutputs.externalLinks;
      }

      if (toolOutputs?.previewCommands && toolOutputs.previewCommands.length > 0) {
        previewCommands = toolOutputs.previewCommands;
        setActivePreviewCommands((prev) => [
          ...prev.slice(-24),
          ...toolOutputs.previewCommands!,
        ]);
      }

      if (toolOutputs?.datasets && toolOutputs.datasets.length > 0) {
        generatedDatasets = toolOutputs.datasets;
      }

      if (toolOutputs?.files && toolOutputs.files.length > 0) {
        generatedFiles = toolOutputs.files.map((f) => {
          const ext = normalizeFileExtension(f.format || 'txt');
          return {
            id: makeId(),
            title: f.title || f.filename,
            filename: ensureFilenameWithExtension(f.filename || f.title, ext),
            format: ext,
            content: f.content,
          };
        });
      }

      const entryKey =
        activeMedia.length > 0
          ? `[${activeMedia.map((a) => a.attachment.name).join('، ')}] ${trimmed || 'تحليل وسائط'}`.trim()
          : trimmed;

      if (matchResult.hints.length > 0) {
        origin = 'memory_guided';
        matchedKey = matchResult.hints[0].entry.key;
        setEntries((prev) => {
          const bumped = prev.map((e) =>
            e.key === matchedKey ? { ...e, hits: e.hits + 1 } : e
          );
          return upsertMemoryEntry(bumped, entryKey, replyText, 'chat');
        });
      } else {
        origin = 'ai_new';
        setEntries((prev) =>
          upsertMemoryEntry(prev, entryKey, replyText, 'chat')
        );
      }

      const replyBubbles: string[] = Array.isArray(data.replies) && data.replies.length > 0
        ? (data.replies as string[]).map((s) => String(s || '').trim()).filter(Boolean)
        : parseOptionalMultiReplies(replyText);
      const effectiveBubbles = replyBubbles.length > 0 ? replyBubbles : [replyText];

      for (let bi = 0; bi < effectiveBubbles.length; bi += 1) {
        if (bi > 0) {
          const delayMs = computeReplyTypingDelayMs(effectiveBubbles[bi], bi);
          await new Promise((resolve) => window.setTimeout(resolve, delayMs));
          if (reqController.signal.aborted) return;
        }
        const isLastBubble = bi === effectiveBubbles.length - 1;
        const modelMsg: ChatMessage = {
          id: makeId(),
          role: 'model',
          text: effectiveBubbles[bi],
          timestamp: Date.now(),
          origin,
          matchedKey: bi === 0 ? matchedKey : undefined,
          sources:
            isLastBubble && Array.isArray(data.sources)
              ? (data.sources as Array<{ title: string; uri: string }>)
              : undefined,
          generatedFiles: isLastBubble ? generatedFiles : undefined,
          generatedApps: isLastBubble ? generatedApps : undefined,
          generatedDatasets: isLastBubble ? generatedDatasets : undefined,
          previewCommands: isLastBubble ? previewCommands : undefined,
          externalLinks: isLastBubble ? externalLinks : undefined,
          videoResult: isLastBubble ? toolOutputs?.videoResult : undefined,
          animation2dScenes: isLastBubble ? toolOutputs?.animation2dScenes : undefined,
          promptForReply: entryKey,
        };
        setConversations((prev) =>
          appendMessageToConversation(prev, targetConversationId, modelMsg)
        );
      }
    } catch (err) {
      if (isUserStopAbort(err, reqController.signal)) {
        return;
      }
      const msg = err instanceof Error ? err.message : '';
      const isOfflineNow = typeof navigator !== 'undefined' && !navigator.onLine;
      const isTimedOut = isRequestTimeoutAbort(err, reqController.signal);
      const isNetworkFailure =
        !isTimedOut &&
        (isOfflineNow ||
          (activeMedia.length === 0 &&
            (err instanceof TypeError ||
              msg.includes('Failed to fetch') ||
              msg.includes('NetworkError'))));
      if (isNetworkFailure) {
        await sendLocalOfflineReply();
        return;
      }
      setFailedPromptForConv(targetConversationId, {
        text: trimmed,
        mode: activeMode,
        conversationId: targetConversationId,
        media: activeMedia.length > 0 ? activeMedia : undefined,
      });
      if (isTimedOut) {
        setErrorForConv(
          targetConversationId,
          activeMedia.length > 0
            ? 'استغرق تحليل الوسائط وقتاً أطول من المعتاد. اضغط على «إعادة المحاولة».'
            : 'استغرق الرد وقتاً أطول من المعتاد. اضغط على «إعادة المحاولة».'
        );
      } else if (
        err instanceof Error &&
        (err.name === 'AbortError' ||
          msg.includes('Failed to fetch') ||
          msg.includes('NetworkError'))
      ) {
        setErrorForConv(
          targetConversationId,
          activeMedia.length > 0
            ? 'تعذر رفع الصورة أو الفيديو بسبب بطء أو انقطاع مؤقت في الشبكة. اضغط على «إعادة المحاولة».'
            : 'تعذر الوصول للخادم مؤقتاً. اضغط على «إعادة المحاولة».'
        );
      } else {
        setErrorForConv(
          targetConversationId,
          err instanceof Error && err.message
            ? err.message
            : 'حدث خطأ غير متوقع أثناء المحادثة.'
        );
      }
    } finally {
      window.clearTimeout(timeoutId);
      if (
        abortControllersByConvRef.current.get(targetConversationId) ===
        reqController
      ) {
        abortControllersByConvRef.current.delete(targetConversationId);
        setLoadingForConv(targetConversationId, null);
      }
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendMessage(input);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape' && (isLoading || isProactiveThinking)) {
      e.preventDefault();
      handleStopGeneration();
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void sendMessage(input);
    }
  };

  return (
    <div data-nawa-el="app-shell" className="flex h-dvh flex-col overflow-hidden bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <Header
        mode={mode}
        onModeChange={(nextMode) => {
          setMode(nextMode);
          recordActivity({
            type: 'switched_mode',
            label:
              nextMode === 'web'
                ? 'انتقلت إلى وضع التعلّم من الويب'
                : 'انتقلت إلى وضع المحادثة',
            conversationId: activeConversationIdRef.current,
          });
        }}
        onNewConversation={handleNewConversation}
        hiddenTargets={uiControlState.hiddenTargets}
      />

      <div
        className={`mx-auto flex min-h-0 w-full max-w-6xl flex-1 overflow-hidden ${
          uiControlState.layoutOrder.sidebarSide === 'left' ? 'lg:flex-row-reverse' : ''
        }`}
      >
        {/* Conversations List Sidebar */}
        {!uiControlState.hiddenTargets.includes('sidebar') && (
          <ConversationsSidebar
            conversations={conversations}
            activeId={activeConversation?.id ?? activeConversationId}
            unlockedIds={unlockedIds}
            onSelect={handleSelectConversation}
            onNewConversation={handleNewConversation}
            onTogglePin={handleTogglePinConversation}
            onRename={handleRenameConversation}
            onToggleHide={handleToggleHideConversation}
            onLockConversation={handleLockConversation}
            onRemoveLock={handleRemoveConversationLock}
            onVerifyLockForDelete={handleVerifyLockForDelete}
            onDelete={handleDeleteConversation}
            isMobileOpen={isMobileSidebarOpen}
            onCloseMobile={() => setIsMobileSidebarOpen(false)}
          />
        )}

        {/* Active Chat Workspace */}
        <main
          data-nawa-main="1"
          className="mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col px-4 sm:px-6"
        >
          {/* Workspace Action Toolbar */}
          {!uiControlState.hiddenTargets.includes('toolbar') && (
            <div
              data-nawa-el="workspace-toolbar"
              className={`flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs dark:border-slate-800 ${
                uiControlState.layoutOrder.toolbarPosition === 'bottom'
                  ? 'order-last border-t border-slate-200/80'
                  : 'border-b border-slate-200/80'
              }`}
            >
              <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                data-testid="mobile-conversations-btn"
                data-nawa-el="toolbar-conversations-btn"
                onClick={() => setIsMobileSidebarOpen(true)}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-medium text-slate-700 transition-colors hover:bg-slate-100 lg:hidden whitespace-nowrap shrink-0"
              >
                <MessageSquare
                  className="h-3.5 w-3.5 text-teal-700 shrink-0"
                  aria-hidden="true"
                />
                <span>المحادثات</span>
                <span className="font-mono-tabular text-teal-700">
                  ({conversations.filter((c) => !c.isHidden).length})
                </span>
              </button>

              {!isInstalled && (
                <button
                  type="button"
                  data-testid="install-app-btn"
                  data-nawa-el="toolbar-install-btn"
                  onClick={() => void handleInstallClick()}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-medium text-slate-700 transition-colors hover:border-teal-700/40 hover:bg-teal-50/40 hover:text-teal-800 whitespace-nowrap shrink-0"
                >
                  <Download
                    className="h-3.5 w-3.5 text-teal-700 shrink-0"
                    aria-hidden="true"
                  />
                  <span>تثبيت التطبيق</span>
                </button>
              )}

              <button
                type="button"
                data-testid="share-train-btn"
                data-nawa-el="toolbar-share-btn"
                onClick={() => setIsShareOpen(true)}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-medium text-slate-700 transition-colors hover:border-teal-700/40 hover:bg-teal-50/40 hover:text-teal-800 whitespace-nowrap shrink-0"
              >
                <Link2
                  className="h-3.5 w-3.5 text-teal-700 shrink-0"
                  aria-hidden="true"
                />
                <span>رابط التدريب</span>
              </button>

              <button
                type="button"
                data-testid="memory-transfer-btn"
                data-nawa-el="toolbar-memory-btn"
                onClick={() => setIsMemoryTransferOpen(true)}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-medium text-slate-700 transition-colors hover:border-teal-700/40 hover:bg-teal-50/40 hover:text-teal-800 whitespace-nowrap shrink-0"
              >
                <Share2
                  className="h-3.5 w-3.5 text-teal-700 shrink-0"
                  aria-hidden="true"
                />
                <span>نقل الذاكرة</span>
              </button>

              <button
                type="button"
                data-testid="download-offline-brain-btn"
                data-nawa-el="toolbar-offline-btn"
                onClick={() => setIsOfflineModalOpen(true)}
                className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-medium transition-colors whitespace-nowrap shrink-0 ${
                  downloadedModelId
                    ? 'border-teal-700/40 bg-teal-50/60 text-teal-800 hover:bg-teal-100/70'
                    : 'border-slate-200 bg-white text-slate-700 hover:border-teal-700/40 hover:bg-teal-50/40 hover:text-teal-800'
                }`}
              >
                {downloadedModelId ? (
                  <CheckCircle2
                    className="h-3.5 w-3.5 text-teal-700 shrink-0"
                    aria-hidden="true"
                  />
                ) : (
                  <HardDriveDownload
                    className="h-3.5 w-3.5 text-teal-700 shrink-0"
                    aria-hidden="true"
                  />
                )}
                <span>
                  {downloadedModelId ? 'نواة بدون نت' : 'تحميل بدون نت'}
                </span>
              </button>

              <button
                type="button"
                data-testid="live-screen-btn"
                data-nawa-el="toolbar-live-screen-btn"
                onClick={() => {
                  if (isLiveScreenOpen && activeLiveSource === 'screen') {
                    setIsLiveScreenOpen(false);
                  } else {
                    setIsLiveScreenOpen(true);
                    setActiveLiveSource('screen');
                  }
                }}
                className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-medium transition-colors whitespace-nowrap shrink-0 ${
                  (isLiveScreenOpen || isLiveStreaming) && activeLiveSource === 'screen'
                    ? 'border-teal-700 bg-teal-700 text-white'
                    : 'border-slate-200 bg-white text-slate-700 hover:border-teal-700/40 hover:bg-teal-50/40 hover:text-teal-800'
                }`}
              >
                <MonitorPlay
                  className={`h-3.5 w-3.5 shrink-0 ${
                    (isLiveScreenOpen || isLiveStreaming) && activeLiveSource === 'screen'
                      ? 'text-white'
                      : 'text-teal-700'
                  }`}
                  aria-hidden="true"
                />
                <span>شاشة مباشر</span>
              </button>

              <button
                type="button"
                data-testid="live-camera-btn"
                data-nawa-el="toolbar-live-camera-btn"
                onClick={() => handleOpenAndStartLive('camera')}
                className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-medium transition-colors whitespace-nowrap shrink-0 ${
                  (isLiveScreenOpen || isLiveStreaming) && activeLiveSource === 'camera'
                    ? 'border-teal-700 bg-teal-700 text-white'
                    : 'border-slate-200 bg-white text-slate-700 hover:border-teal-700/40 hover:bg-teal-50/40 hover:text-teal-800'
                }`}
              >
                <Camera
                  className={`h-3.5 w-3.5 shrink-0 ${
                    (isLiveScreenOpen || isLiveStreaming) && activeLiveSource === 'camera'
                      ? 'text-white'
                      : 'text-teal-700'
                  }`}
                  aria-hidden="true"
                />
                <span>كاميرا مباشر</span>
              </button>

              <button
                type="button"
                data-testid="send-video-btn"
                data-nawa-el="toolbar-send-video-btn"
                disabled={Boolean(videoUploadProgress)}
                onClick={() => videoUploadInputRef.current?.click()}
                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 font-medium text-slate-700 transition-colors hover:border-teal-700/40 hover:bg-teal-50/40 hover:text-teal-800 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Film className="h-3.5 w-3.5 shrink-0 text-teal-700" aria-hidden="true" />
                <span>إرسال فيديو</span>
              </button>

              <button
                type="button"
                data-testid="skydive-mode-btn"
                data-nawa-el="toolbar-skydive-btn"
                onClick={() => setIsSkydiveOpen((prev) => !prev)}
                className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-medium transition-colors whitespace-nowrap shrink-0 ${
                  isSkydiveOpen
                    ? 'border-teal-700 bg-teal-700 text-white'
                    : 'border-slate-200 bg-white text-slate-700 hover:border-teal-700/40 hover:bg-teal-50/40 hover:text-teal-800'
                }`}
              >
                <Layers
                  className={`h-3.5 w-3.5 shrink-0 ${isSkydiveOpen ? 'text-white' : 'text-teal-700'}`}
                  aria-hidden="true"
                />
                <span>سكاي دايف</span>
              </button>

              <button
                type="button"
                data-testid="animation-studio-btn"
                data-nawa-el="toolbar-animation-btn"
                onClick={() => {
                  setStudioInitialScene(null);
                  setIsAnimationStudioOpen(true);
                }}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-medium text-slate-700 transition-colors hover:border-teal-700/40 hover:bg-teal-50/40 hover:text-teal-800 whitespace-nowrap shrink-0"
              >
                <Clapperboard className="h-3.5 w-3.5 shrink-0 text-teal-700" aria-hidden="true" />
                <span>رسوم متحركة</span>
              </button>
              <input
                ref={videoUploadInputRef}
                type="file"
                accept="video/*,.mp4,.mov,.mkv,.webm,.avi,.m4v,.ts,.flv,.wmv,.3gp"
                data-testid="direct-video-file-input"
                aria-label="إرسال فيديو إلى نواة"
                className="sr-only"
                onClick={(e) => {
                  e.currentTarget.value = '';
                }}
                onChange={(e) => void handleVideoButtonFileChange(e)}
              />

            </div>

            <div className="flex items-center gap-2 text-slate-500 whitespace-nowrap shrink-0">
              {(!isOnline || (forceLocalAi && downloadedModelId)) && (
                <span className="inline-flex items-center gap-1 text-teal-700 font-medium whitespace-nowrap shrink-0">
                  <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>وضع محلي (بدون إنترنت)</span>
                </span>
              )}
              {!isActiveConversationLocked && messages.length > 0 && (
                <span className="whitespace-nowrap">
                  <span className="font-mono-tabular font-medium text-slate-700 dark:text-slate-300">
                    {messages.length}
                  </span>{' '}
                  رسالة
                </span>
              )}
            </div>
            </div>
          )}

          {memoryTransferBanner && (
            <div
              data-testid="memory-transfer-banner"
              className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-teal-200 bg-teal-50 px-3.5 py-2 text-xs font-medium text-teal-900"
            >
              <div className="flex min-w-0 items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-teal-700 shrink-0" aria-hidden="true" />
                <span className="inline-flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="break-words">{memoryTransferBanner}</span>
                  {pendingExternalAppLaunch && (
                    <a
                      href={pendingExternalAppLaunch.url}
                      target={pendingExternalAppLaunch.url.startsWith('intent://') ? undefined : '_blank'}
                      rel="noopener noreferrer"
                      data-testid="external-app-launch-link"
                      className="rounded-lg bg-teal-700 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-teal-800 whitespace-nowrap"
                    >
                      اضغط لفتح {pendingExternalAppLaunch.label}
                    </a>
                  )}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setMemoryTransferBanner(null);
                  setPendingExternalAppLaunch(null);
                }}
                aria-label="إغلاق التنبيه"
                className="rounded p-1 text-teal-700 hover:bg-teal-100"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          )}

          <LiveScreenPanel
            ref={livePanelRef}
            isOpen={isLiveScreenOpen}
            onOpenPanel={() => setIsLiveScreenOpen(true)}
            onClose={() => setIsLiveScreenOpen(false)}
            isOnline={isOnline}
            conversationTitle={
              isActiveConversationLocked
                ? 'محادثة مقفلة'
                : activeConversation?.title || 'محادثة جديدة'
            }
            modeLabel={mode === 'web' ? 'التعلّم من الويب' : 'محادثة مباشرة'}
            recentHistory={isActiveConversationLocked ? [] : currentLiveHistory}
            memoryEntries={entries}
            crossConversationContext={
              isActiveConversationLocked ? '' : currentLiveCrossContext
            }
            liveContext={currentLiveContextSnapshot}
            artifactsContext={
              isActiveConversationLocked ? '' : currentArtifactsContextText
            }
            activePreviewTitle={
              isActiveConversationLocked ? '' : latestActivePreviewTitle
            }
            onAppendLiveMessage={handleAppendLiveMessage}
            onSendQuickPrompt={(text) => {
              void sendMessage(text);
            }}
            onStreamingStateChange={(streaming, src) => {
              setIsLiveStreaming(streaming);
              setActiveLiveSource(src);
            }}
          />

          {isActiveConversationLocked ? (
            <div
              data-testid="locked-conversation-gate"
              className="flex flex-1 flex-col items-center justify-center py-10"
            >
              <form
                onSubmit={(e) => void handleUnlockActiveConversation(e)}
                className="w-full max-w-sm rounded-2xl border border-amber-200 bg-white p-6 text-center shadow-sm space-y-4"
              >
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-50 text-amber-600 border border-amber-200">
                  <Lock className="h-6 w-6" aria-hidden="true" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    محادثة «{activeConversation?.title}» مقفلة
                  </h2>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600">
                    أدخل الرمز الذي قمت بكتابته عند القفل لعرض الرسائل أو متابعة التحدث مع نواة.
                  </p>
                </div>

                <label className="block text-right text-xs font-medium text-slate-700">
                  الرمز السري:
                  <input
                    type="text"
                    autoFocus
                    data-testid="unlock-conversation-input"
                    value={unlockCodeInput}
                    onChange={(e) => {
                      setUnlockCodeInput(e.target.value);
                      setUnlockError(null);
                    }}
                    placeholder="اكتب الرمز هنا..."
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 focus:border-amber-600 focus:bg-white focus:outline-none"
                    required
                  />
                </label>

                {unlockError && (
                  <p
                    data-testid="unlock-conversation-error"
                    className="text-xs font-medium text-red-600"
                  >
                    {unlockError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={isUnlocking}
                  data-testid="unlock-conversation-submit-btn"
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-amber-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-amber-700 disabled:opacity-50"
                >
                  {isUnlocking ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <KeyRound className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>فتح المحادثة</span>
                </button>
              </form>
            </div>
          ) : (
            <>
              {/* Scrollable chat stream */}
              <div data-nawa-el="messages-area" className="flex-1 overflow-y-auto py-6" aria-live="polite">
                {messages.length === 0 ? (
                  <div data-nawa-el="welcome-block" className="flex h-full flex-col items-center justify-center py-8 text-center">
                    <h1 data-nawa-el="welcome-title" className="max-w-xl text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 text-balance">
                      مرحباً بك في نواة، مساعدك الذكي الشخصي
                    </h1>
                    <p data-nawa-el="welcome-subtitle" className="mt-3 max-w-lg text-sm sm:text-[15px] leading-relaxed text-slate-600">
                      ابدأ محادثة جديدة أو انتقل بين محادثاتك السابقة من القائمة؛
                      نواة تبقى كما هي في كل محادثة وتنفذ ما تطلبه منها باستمرار.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {activeConversation?.archivedCount ? (
                      <div
                        data-testid="archived-memory-notice"
                        className="rounded-xl border border-slate-200 bg-white/80 px-3.5 py-2 text-center text-[11px] text-slate-500"
                      >
                        يتم عرض آخر 30 رسالة فقط للحفاظ على سرعة التطبيق — ونواة محتفظة في ذاكرتها بـ{' '}
                        <span className="font-mono-tabular font-semibold text-teal-700">
                          {activeConversation.archivedCount}
                        </span>{' '}
                        رسالة أقدم من هذه المحادثة.
                      </div>
                    ) : null}

                    {messages.map((msg) => (
                      <MessageItem
                        key={msg.id}
                        message={msg}
                        onTeachCorrection={handleTeachCorrection}
                        liveArtifactStates={liveArtifactStates}
                        activePreviewCommands={activePreviewCommands}
                        onArtifactStateUpdate={(artifactId, state, eventNotice) => {
                          setLiveArtifactStates((prev) => ({
                            ...prev,
                            [artifactId]: state,
                          }));
                          if (eventNotice?.notifyNawa) {
                            const now = Date.now();
                            if (now - lastArtifactNotifyAtRef.current > 4500) {
                              lastArtifactNotifyAtRef.current = now;
                              void sendMessage(
                                `حدث تفاعل في المعاينة (${artifactId}) [${eventNotice.eventName}]: ${JSON.stringify(
                                  eventNotice.payload
                                )}`
                              );
                            }
                          }
                        }}
                        onUpdateDataset={handleUpdateDatasetInConversation}
                        onUpdateAppHtml={handleUpdateAppHtmlInConversation}
                        externalSessionId={externalSessionId}
                        onOpenEditor={(pid) => handleOpenVideoEditor(pid)}
                        onOpenAnimationStudio={(scene) => {
                          setStudioInitialScene(scene);
                          setIsAnimationStudioOpen(true);
                        }}
                        messageStyle={uiControlState.messageStyle}
                      />
                    ))}

                    {(isLoading || isProactiveThinking) && (
                      <div className="flex justify-end">
                        <div
                          role="status"
                          className={`inline-flex items-center gap-2.5 rounded-2xl border px-4 py-3 text-sm font-medium ${
                            loadingKind === 'web'
                              ? 'border-blue-200 bg-blue-50/60 text-blue-800'
                              : 'border-slate-200 bg-white text-slate-700'
                          }`}
                        >
                          <Loader2
                            className="h-4 w-4 animate-spin motion-reduce:animate-none shrink-0"
                            aria-hidden="true"
                          />
                          {isProactiveThinking && !isLoading ? (
                            <span>نواة تكتب لك...</span>
                          ) : loadingKind === 'web' ? (
                            <span className="inline-flex items-center gap-1.5">
                              <Globe className="h-4 w-4 shrink-0" aria-hidden="true" />
                              <span>جاري البحث في الويب...</span>
                            </span>
                          ) : loadingKind === 'media' ? (
                            <span>جاري تحليل الصور والفيديو...</span>
                          ) : loadingKind === 'local' ? (
                            <span className="inline-flex items-center gap-1.5">
                              <Cpu className="h-4 w-4 shrink-0" aria-hidden="true" />
                              <span>جاري التفكير محلياً بدون إنترنت...</span>
                            </span>
                          ) : (
                            <span>جاري التفكير...</span>
                          )}
                        </div>
                      </div>
                    )}

                    {errorMsg && (
                      <div
                        role="alert"
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
                      >
                        <div className="flex items-start gap-2.5">
                          <AlertCircle
                            className="mt-0.5 h-4 w-4 shrink-0"
                            aria-hidden="true"
                          />
                          <span>{errorMsg}</span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {lastFailedPrompt && (
                            <button
                              type="button"
                              onClick={() =>
                                void sendMessage(
                                  lastFailedPrompt.text,
                                  lastFailedPrompt.mode,
                                  true,
                                  lastFailedPrompt.conversationId,
                                  lastFailedPrompt.media
                                )
                              }
                              className="inline-flex h-8 items-center gap-1 rounded-lg border border-red-300 bg-white px-3 text-xs font-medium text-red-700 hover:bg-red-100 whitespace-nowrap shrink-0"
                            >
                              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>إعادة المحاولة</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setErrorForConv(currentConvId, null);
                              setFailedPromptForConv(currentConvId, null);
                            }}
                            aria-label="إغلاق رسالة الخطأ"
                            className="rounded p-1 text-red-600 hover:bg-red-100"
                          >
                            <X className="h-4 w-4" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    )}

                    <div ref={messagesEndRef} />
                  </div>
                )}
              </div>

              {/* Composer footer */}
              <div
                data-nawa-el="composer-bar"
                onDragOver={(e) => {
                  if (e.dataTransfer?.types?.includes('Files')) {
                    e.preventDefault();
                  }
                }}
                onDrop={handleComposerDrop}
                className="border-t border-slate-200 bg-slate-50 pt-3 pb-4"
              >
                {!uiControlState.hiddenTargets.includes('composer_hint') && (
                  <div
                    data-nawa-el="composer-hint"
                    className="mb-2 flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400"
                  >
                    <span>
                      {mode === 'web'
                        ? 'أدخل موضوعاً أو رابطاً (URL) أو أرفق صوراً وفيديوهات للبحث وتحليلها عبر الويب'
                        : 'أرسل رسالتك أو رابطاً لفتحه أو أرفق صوراً وفيديوهات لتحليلها'}
                    </span>
                  </div>
                )}

                {pendingMedia.length > 0 && (
                  <div
                    data-testid="pending-media-list"
                    className="mb-2.5 flex flex-wrap gap-2"
                  >
                    {pendingMedia.map((item) => (
                      <div
                        key={item.attachment.id}
                        className="relative flex items-center gap-2 rounded-xl border border-slate-200 bg-white p-1.5 pr-2"
                      >
                        {item.attachment.previewUrl ? (
                          <img
                            src={item.attachment.previewUrl}
                            alt={item.attachment.name}
                            className="h-11 w-11 rounded-lg object-cover shrink-0"
                          />
                        ) : (
                          <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-slate-100 text-teal-700 shrink-0">
                            {item.attachment.kind === 'video' ? (
                              <Film className="h-5 w-5" aria-hidden="true" />
                            ) : (
                              <ImageIcon className="h-5 w-5" aria-hidden="true" />
                            )}
                          </div>
                        )}
                        <div className="min-w-0 max-w-[130px] pl-1 text-right">
                          <p className="truncate text-xs font-medium text-slate-800">
                            {item.attachment.name}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {item.attachment.kind === 'video' ? 'فيديو' : 'صورة'}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemovePendingMedia(item.attachment.id)}
                          aria-label={`إزالة ${item.attachment.name}`}
                          className="inline-flex h-6 w-6 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700 shrink-0"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {isPreparingMedia && (
                  <div className="mb-2 inline-flex items-center gap-2 rounded-lg border border-teal-200 bg-teal-50/70 px-3 py-1.5 text-xs font-medium text-teal-800">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    <span>جاري تجهيز الصور للإرسال...</span>
                  </div>
                )}

                {videoUploadProgress && (
                  <div
                    data-testid="video-upload-progress"
                    className="mb-2 rounded-xl border border-teal-200 bg-teal-50/80 px-3 py-2 text-xs text-teal-900 dark:border-teal-800 dark:bg-teal-950/40 dark:text-teal-100"
                  >
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <span className="inline-flex min-w-0 items-center gap-1.5 font-medium">
                        <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" aria-hidden="true" />
                        <span className="truncate">
                          {videoUploadProgress.phase === 'analyzing'
                            ? `نواة تحلّل الفيديو «${videoUploadProgress.filename}» وتفهم مشاهده...`
                            : videoUploadProgress.phase === 'processing'
                            ? `جاري تجهيز «${videoUploadProgress.filename}»...`
                            : `جاري إرسال «${videoUploadProgress.filename}» إلى نواة...`}
                        </span>
                      </span>
                      <span className="font-mono-tabular font-semibold shrink-0">
                        {videoUploadProgress.phase === 'analyzing'
                          ? 'تحليل'
                          : `${videoUploadProgress.percent}%`}
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-teal-100 dark:bg-teal-900">
                      <div
                        className="h-full rounded-full bg-teal-700 transition-all duration-200"
                        style={{
                          width: `${
                            videoUploadProgress.phase === 'analyzing'
                              ? 100
                              : Math.max(4, videoUploadProgress.percent)
                          }%`,
                        }}
                      />
                    </div>
                    {videoUploadProgress.details && videoUploadProgress.phase === 'uploading' && (
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[11px] text-teal-800/80 dark:text-teal-200/80 font-mono-tabular">
                        <span>
                          {(videoUploadProgress.details.uploadedBytes / (1024 * 1024)).toFixed(1)} /{' '}
                          {(videoUploadProgress.details.totalBytes / (1024 * 1024)).toFixed(1)} MB
                        </span>
                        {videoUploadProgress.details.speedBps > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>
                              {(videoUploadProgress.details.speedBps / (1024 * 1024)).toFixed(2)} MB/s
                            </span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span>
                          {videoUploadProgress.details.completedChunks}/{videoUploadProgress.details.totalChunks} جزء
                        </span>
                        {videoUploadProgress.details.retries > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>إعادة محاولة: {videoUploadProgress.details.retries}</span>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {activeVideoProject && !videoUploadProgress && (
                  <div
                    data-testid="active-video-chip"
                    className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
                  >
                    <span className="inline-flex min-w-0 items-center gap-1.5">
                      <Film className="h-3.5 w-3.5 shrink-0 text-teal-700 dark:text-teal-400" aria-hidden="true" />
                      <span className="truncate font-medium">
                        فيديو نشط: {activeVideoProject.title}
                      </span>
                      <span className="shrink-0 text-slate-400 font-mono-tabular">
                        ({formatSecondsToTimecode(activeVideoProject.sources[0]?.duration ?? 0)})
                      </span>
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        data-testid="open-active-video-editor-btn"
                        onClick={() => handleOpenVideoEditor(activeVideoProject.id)}
                        className="inline-flex min-h-[28px] items-center gap-1 rounded-lg border border-teal-700/30 bg-teal-50 px-2.5 py-1 text-[11px] font-medium text-teal-800 hover:bg-teal-100 dark:border-teal-700 dark:bg-teal-950/60 dark:text-teal-200 whitespace-nowrap"
                      >
                        <SlidersHorizontal className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>فتح المحرر</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveVideoProject(null);
                          saveConversationVideoLink(activeConversationIdRef.current, null);
                        }}
                        aria-label="فصل الفيديو النشط عن المحادثة"
                        className="rounded-md p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-slate-800 shrink-0"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                )}

                {externalAppSession && (
                  <div
                    data-testid="active-external-session-chip"
                    className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-teal-200/80 bg-teal-50/80 px-3 py-1.5 text-xs text-teal-950 dark:border-teal-800/70 dark:bg-teal-950/40 dark:text-teal-100"
                  >
                    <span className="inline-flex min-w-0 items-center gap-1.5">
                      <ExternalLink className="h-3.5 w-3.5 shrink-0 text-teal-700 dark:text-teal-300" aria-hidden="true" />
                      <span className="truncate font-medium">
                        جلسة خارجية: {externalAppSession.appLabel}
                        {externalAppSession.history[0]?.summary &&
                        externalAppSession.history[0].summary !== externalAppSession.appLabel &&
                        externalAppSession.history[0].summary !== 'open'
                          ? ` • ${externalAppSession.history[0].summary}`
                          : ''}
                      </span>
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <a
                        href={externalAppSession.lastUrl}
                        target={externalAppSession.lastUrl.startsWith('intent://') ? undefined : '_blank'}
                        rel="noopener noreferrer"
                        data-testid="reopen-external-session-link"
                        className="inline-flex min-h-[26px] items-center gap-1 rounded-lg bg-teal-700 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-teal-800 whitespace-nowrap"
                      >
                        فتح
                      </a>
                      <button
                        type="button"
                        data-testid="clear-external-session-btn"
                        onClick={() => {
                          externalAppSessionRef.current = null;
                          setExternalAppSession(null);
                          saveExternalAppSession(null);
                        }}
                        aria-label="إنهاء الجلسة الخارجية النشطة"
                        className="rounded-md p-1 text-teal-700 hover:bg-teal-100 dark:text-teal-300 dark:hover:bg-teal-900/60 shrink-0"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                )}

                {!externalAppSession && outsideAppContext && (outsideAppContext.title || outsideAppContext.url || outsideAppContext.text) && (
                  <div
                    data-testid="outside-context-chip"
                    className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
                  >
                    <span className="inline-flex min-w-0 items-center gap-1.5">
                      <Globe className="h-3.5 w-3.5 shrink-0 text-teal-700 dark:text-teal-400" aria-hidden="true" />
                      <span className="truncate font-medium">
                        سياق خارجي{outsideAppContext.appLabel ? ` (${outsideAppContext.appLabel})` : ''}:{' '}
                        {outsideAppContext.title || outsideAppContext.text || outsideAppContext.url}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        outsideAppContextRef.current = null;
                        setOutsideAppContext(null);
                        saveOutsideAppContext(null);
                      }}
                      aria-label="مسح السياق الخارجي"
                      className="rounded-md p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-slate-800 shrink-0"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                )}

                <input
                  id="nawa-media-input"
                  ref={fileInputRef}
                  type="file"
                  accept="image/*,video/*,.jpg,.jpeg,.png,.webp,.gif,.heic,.heif,.bmp,.mp4,.mov,.m4v,.webm,.3gp,.mkv,.avi"
                  multiple
                  disabled={isPreparingMedia}
                  aria-label="إرفاق صور أو فيديو"
                  data-testid="media-file-input"
                  onClick={(e) => {
                    e.currentTarget.value = '';
                  }}
                  onChange={(e) => void handleMediaFileChange(e)}
                  className="sr-only"
                />

                <form
                  data-nawa-el="composer-form"
                  onSubmit={handleSubmit}
                  className={`flex items-end gap-1.5 sm:gap-2 ${
                    uiControlState.layoutOrder.reverseComposerControls ? 'flex-row-reverse' : ''
                  }`}
                >
                  {!uiControlState.hiddenTargets.includes('attachments_bar') && (
                    <>
                      <label
                        htmlFor="nawa-media-input"
                        data-testid="attach-media-btn"
                        data-nawa-el="composer-attach-btn"
                        title="إرفاق صور أو فيديو"
                        aria-label="إرفاق صور أو فيديو"
                        aria-disabled={isPreparingMedia}
                        className={`inline-flex h-[46px] w-10 sm:w-auto sm:min-h-[46px] cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white sm:px-3 py-2.5 text-xs font-medium text-slate-700 transition-colors hover:border-teal-700 hover:bg-teal-50/40 hover:text-teal-800 whitespace-nowrap shrink-0 ${
                          isPreparingMedia ? 'pointer-events-none opacity-45' : ''
                        }`}
                      >
                        <ImagePlus className="h-4 w-4 text-teal-700 shrink-0" aria-hidden="true" />
                        <span className="hidden sm:inline">صور / فيديو</span>
                      </label>

                      <button
                        type="button"
                        data-testid="composer-live-camera-btn"
                        data-nawa-el="composer-camera-btn"
                        onClick={() => handleOpenAndStartLive('camera')}
                        title="فتح بث الكاميرا المباشرة داخل المحادثة"
                        aria-label="فتح بث الكاميرا المباشرة داخل المحادثة"
                        className={`inline-flex h-[46px] w-10 sm:w-auto sm:min-h-[46px] items-center justify-center rounded-xl border sm:px-3 py-2.5 text-xs font-medium transition-colors shrink-0 ${
                          isLiveStreaming && activeLiveSource === 'camera'
                            ? 'border-teal-700 bg-teal-700 text-white'
                            : 'border-slate-300 bg-white text-slate-700 hover:border-teal-700 hover:bg-teal-50/40 hover:text-teal-800'
                        }`}
                      >
                        <Camera className="h-4 w-4 shrink-0" aria-hidden="true" />
                      </button>

                      <button
                        type="button"
                        data-testid="composer-live-screen-btn"
                        data-nawa-el="composer-screen-btn"
                        onClick={() => handleOpenAndStartLive('screen')}
                        title="مشاركة الشاشة مباشرة داخل وخارج التطبيق"
                        aria-label="مشاركة الشاشة مباشرة داخل وخارج التطبيق"
                        className={`inline-flex h-[46px] w-10 sm:w-auto sm:min-h-[46px] items-center justify-center rounded-xl border sm:px-3 py-2.5 text-xs font-medium transition-colors shrink-0 ${
                          isLiveStreaming && activeLiveSource === 'screen'
                            ? 'border-teal-700 bg-teal-700 text-white'
                            : 'border-slate-300 bg-white text-slate-700 hover:border-teal-700 hover:bg-teal-50/40 hover:text-teal-800'
                        }`}
                      >
                        <MonitorPlay className="h-4 w-4 shrink-0" aria-hidden="true" />
                      </button>
                    </>
                  )}

                  <textarea
                    ref={inputRef}
                    data-nawa-el="composer-input"
                    data-testid="chat-composer-input"
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={handleKeyDown}
                    onPaste={handleComposerPaste}
                    rows={1}
                    style={
                      uiControlState.windowSizes.composerMinHeightPx
                        ? { minHeight: `${uiControlState.windowSizes.composerMinHeightPx}px` }
                        : undefined
                    }
                    placeholder={
                      isLiveStreaming
                        ? 'اسأل عن البث...'
                        : mode === 'web'
                        ? 'موضوع أو رابط...'
                        : isLoading
                        ? 'اكتب لمقاطعة نواة أو أرسل رسالة جديدة...'
                        : 'اكتب رسالتك...'
                    }
                    aria-label="اكتب رسالتك هنا"
                    className="min-w-0 min-h-[46px] max-h-36 flex-1 resize-none overflow-hidden rounded-xl border border-slate-300 bg-white px-2.5 sm:px-4 py-2.5 text-sm leading-6 text-slate-900 placeholder:truncate placeholder:text-slate-400 focus:border-teal-700 focus:outline-none"
                  />

                  {(isLoading || isProactiveThinking) && (
                    <button
                      type="button"
                      data-testid="stop-generation-btn"
                      data-nawa-el="composer-stop-btn"
                      onClick={() => handleStopGeneration(currentConvId)}
                      title="إيقاف رد نواة الآن"
                      aria-label="إيقاف رد نواة"
                      className="inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-3 sm:px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-rose-700 whitespace-nowrap shrink-0"
                    >
                      <Square className="h-3.5 w-3.5 fill-current shrink-0" aria-hidden="true" />
                      <span>إيقاف</span>
                    </button>
                  )}

                  <button
                    type="submit"
                    data-testid="send-message-btn"
                    data-nawa-el="composer-send-btn"
                    disabled={!input.trim() && pendingMedia.length === 0}
                    className={`inline-flex min-h-[46px] items-center justify-center gap-1 sm:gap-2 rounded-xl px-3 sm:px-5 py-2.5 text-sm font-medium text-white transition-colors disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap shrink-0 ${
                      mode === 'web'
                        ? 'bg-blue-700 hover:bg-blue-800'
                        : 'bg-teal-700 hover:bg-teal-800'
                    }`}
                  >
                    {mode === 'web' ? (
                      <>
                        <Globe className="h-4 w-4" aria-hidden="true" />
                        <span>بحث وتعلّم</span>
                      </>
                    ) : (
                      <>
                        <Send className="h-4 w-4 -scale-x-100" aria-hidden="true" />
                        <span>إرسال</span>
                      </>
                    )}
                  </button>
                </form>
              </div>
            </>
          )}
        </main>
      </div>

      <ShareTrainModal
        isOpen={isShareOpen}
        onClose={() => setIsShareOpen(false)}
        agentId={agentId}
        onSyncNow={() => syncWithPublicEndpoint(agentId)}
        isSyncing={isSyncing}
        lastSyncedCount={lastSyncedCount}
      />

      <MemoryTransferModal
        isOpen={isMemoryTransferOpen}
        onClose={() => setIsMemoryTransferOpen(false)}
        totalEntriesCount={entries.length}
        archivedConversationsCount={conversations.filter((c) => !c.isLocked && (c.messages.length > 0 || Boolean(c.archivedMemoryDigest))).length}
        onExportMemoryLink={handleExportMemoryLink}
        onImportMemoryLink={handleImportMemoryLink}
      />

      <InstallAppModal
        isOpen={isInstallGuideOpen}
        onClose={() => setIsInstallGuideOpen(false)}
        isIOS={isIOS}
        agentId={agentId}
        onRestoreFromAgentId={handleRestoreFromAgentId}
      />

      <OfflineDownloadModal
        isOpen={isOfflineModalOpen}
        onClose={() => setIsOfflineModalOpen(false)}
        downloadedModelId={downloadedModelId}
        onModelDownloaded={(modelId) => {
          setStoredDownloadedModelId(modelId);
          setDownloadedModelId(modelId);
        }}
        forceLocalAi={forceLocalAi}
        onToggleForceLocalAi={(enabled) => {
          setStoredForceLocalAi(enabled);
          setForceLocalAi(enabled);
        }}
        agentId={agentId}
        entries={entries}
        conversations={conversations}
      />

      <VideoEditorDrawer
        isOpen={isVideoEditorOpen}
        projectId={videoEditorProjectId ?? activeVideoProject?.id ?? null}
        onClose={() => setIsVideoEditorOpen(false)}
        onProjectUpdated={handleVideoProjectUpdatedFromEditor}
        onActiveSheetChange={(sheet) =>
          setLiveActivity((prev) =>
            prev.videoEditorSheet === sheet
              ? prev
              : { ...prev, videoEditorSheet: sheet, lastInteractionAt: Date.now() }
          )
        }
      />

      <TermuxTerminalModal
        isOpen={isTermuxOpen}
        onClose={() => setIsTermuxOpen(false)}
        initialCommand={termuxInitialCommand}
        onInitialCommandConsumed={() => setTermuxInitialCommand(null)}
      />

      <SmartControlCenterModal
        isOpen={isSmartCenterOpen}
        initialTab={smartCenterTab}
        onClose={() => setIsSmartCenterOpen(false)}
        challengeState={challengeState}
        onStartTimer={() => setChallengeState((prev) => startCommitmentTimer(prev))}
        onPauseTimer={() => setChallengeState((prev) => pauseCommitmentTimer(prev))}
        onResetTimer={() => setChallengeState((prev) => resetCommitmentTimer(prev))}
        onAddChallenge={(input) => setChallengeState((prev) => addChallenge(prev, input))}
        onCompleteChallenge={(id) => setChallengeState((prev) => completeChallenge(prev, id))}
        onMissChallenge={(id) => setChallengeState((prev) => markChallengeMissed(prev, id))}
        onDeleteChallenge={(id) => setChallengeState((prev) => deleteChallenge(prev, id))}
        rules={automationRules}
        telemetry={liveTelemetry}
        onToggleRule={(id) =>
          setAutomationRules((prev) =>
            prev.map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r))
          )
        }
        onDeleteRule={(id) =>
          setAutomationRules((prev) => prev.filter((r) => r.id !== id))
        }
        onAddRule={(rule) =>
          setAutomationRules((prev) => [
            {
              ...rule,
              id: `rule_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
            },
            ...prev,
          ])
        }
        uiState={uiControlState}
        onApplyUiCommand={applyUiCommand}
        widgets={dynamicWidgets}
        onApplyWidgetCommand={applyWidgetCommand}
        webPushStatus={webPush.status}
        onSubscribePush={webPush.subscribe}
        onUnsubscribePush={webPush.unsubscribe}
        onSendTestPush={webPush.sendTestPush}
      />

      <DynamicWidgetLayer
        widgets={dynamicWidgets}
        isDark={
          isDarkThemePreset(uiControlState.themePreset) ||
          (uiControlState.themePreset === 'system' &&
            typeof window !== 'undefined' &&
            typeof window.matchMedia === 'function' &&
            window.matchMedia('(prefers-color-scheme: dark)').matches)
        }
        onMinimize={(id, minimized) =>
          applyWidgetCommand({ action: minimized ? 'minimize' : 'restore', id })
        }
        onRemove={(id) => applyWidgetCommand({ action: 'remove', id })}
        onResizeHeight={(id, heightPx) =>
          setDynamicWidgets((prev) =>
            prev.map((w) => (w.id === id ? { ...w, heightPx } : w))
          )
        }
        onWidgetNotify={(title, message) => {
          setMemoryTransferBanner(`${title}: ${message}`);
          if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
            try {
              new Notification(title, { body: message });
            } catch {
              /* ignore */
            }
          }
        }}
        onWidgetSendChat={(text) => {
          void sendMessage(text);
        }}
      />

      <OverlordHudModal
        isOpen={isOverlordHudOpen}
        onClose={() => setIsOverlordHudOpen(false)}
        state={overlordState}
        activity={liveActivity}
        onExecuteCommand={handleOverlordCommand}
        onCreateQuickWidget={(w) => {
          const widgetId = w.id || `ovl_${Date.now().toString(36)}`;
          handleOverlordCommand({
            action: 'create_or_update',
            id: widgetId,
            title: w.title,
            kind: 'widget_script',
            html: w.html,
            css: w.css,
            code: w.js,
            position: w.position,
          });
        }}
      />

      <SkydiveOverlay
        isOpen={isSkydiveOpen}
        onClose={() => {
          setIsSkydiveOpen(false);
          window.NawaAndroid?.stopSkydiveOverlay?.();
        }}
        onSendCommand={(cmd) => void sendMessage(cmd, undefined, false, undefined, undefined, 'skydive')}
        onStopThinking={() => handleStopGeneration()}
        onStartLiveScreen={() => handleOpenAndStartLive('screen')}
        isBusy={isLoading || isProactiveThinking}
        latestReply={
          [...messages].reverse().find((m) => m.role === 'model')?.text ?? ''
        }
        latestUserText={
          [...messages].reverse().find((m) => m.role === 'user')?.text ?? ''
        }
      />

      <Animation2DStudioModal
        isOpen={isAnimationStudioOpen}
        initialScene={studioInitialScene}
        onClose={() => setIsAnimationStudioOpen(false)}
        onSceneCreated={(scene) => {
          const targetId = activeConversationIdRef.current;
          const newMsg: ChatMessage = {
            id: makeId(),
            role: 'model',
            text: `تم إنشاء الرسوم المتحركة «${scene.title}» بالألوان والحركة!`,
            timestamp: Date.now(),
            origin: 'ai_new',
            animation2dScenes: [scene],
          };
          setConversations((prev) =>
            appendMessageToConversation(prev, targetId, newMsg)
          );
        }}
      />
    </div>
  );
}
