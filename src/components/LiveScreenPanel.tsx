import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  forwardRef,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  AlertCircle,
  Bell,
  Camera,
  ExternalLink,
  GripHorizontal,
  Loader2,
  Maximize2,
  Mic,
  MicOff,
  MonitorPlay,
  PictureInPicture2,
  RefreshCw,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  base64ToInt16Array,
  buildCameraConstraintsAttempts,
  buildDisplayMediaConstraintsAttempts,
  computeFrameDimensions,
  createBackgroundInterval,
  createSilentKeepaliveController,
  detectLiveCapabilities,
  downsampleFloat32ToInt16,
  formatLiveDurationArabic,
  grabLiveTrackFrameBase64,
  recordLiveVideoSegmentBase64,
  renderAppScreenFallbackToCanvas,
  renderFloatingPipHudToCanvas,
  shouldFallbackOnWsClose,
  shouldRetryCameraConstraintError,
  shouldRetryDisplayConstraintError,
  speakArabicBackground,
  uint8ToBase64,
  type CameraFacingMode,
  type LiveConnectionTransport,
  type LiveVideoSource,
} from '../utils/liveStreamUtils';
import type { MemoryEntry } from '../utils/memoryEngine';

export interface LiveFrameCapture {
  data: string;
  mimeType: string;
  sourceLabel: string;
}

export interface LiveScreenPanelHandle {
  startLive: (source?: LiveVideoSource) => Promise<void>;
  stopLive: () => void;
  interruptSpeaking: () => void;
  captureCurrentFrame: () => LiveFrameCapture | null;
  notifyUserChatMessage: (text: string) => void;
}

interface LiveScreenPanelProps {
  isOpen: boolean;
  onOpenPanel?: () => void;
  onClose: () => void;
  isOnline: boolean;
  conversationTitle: string;
  modeLabel: string;
  recentHistory: Array<{ role: 'user' | 'model'; text: string }>;
  memoryEntries: MemoryEntry[];
  crossConversationContext: string;
  liveContext: string;
  artifactsContext: string;
  activePreviewTitle?: string;
  onAppendLiveMessage: (
    role: 'user' | 'model',
    text: string,
    origin?: 'proactive' | 'ai_new'
  ) => void;
  onSendQuickPrompt?: (text: string) => void;
  onStreamingStateChange?: (streaming: boolean, source: LiveVideoSource) => void;
}

export const LiveScreenPanel = forwardRef<
  LiveScreenPanelHandle,
  LiveScreenPanelProps
>(function LiveScreenPanel(
  {
    isOpen,
    onOpenPanel,
    onClose,
    isOnline,
    conversationTitle,
    modeLabel,
    recentHistory,
    memoryEntries,
    crossConversationContext,
    liveContext,
    artifactsContext,
    activePreviewTitle,
    onAppendLiveMessage,
    onSendQuickPrompt,
    onStreamingStateChange,
  },
  ref
) {
  const [sourceKind, setSourceKind] = useState<LiveVideoSource>('screen');
  const [cameraFacing, setCameraFacing] =
    useState<CameraFacingMode>('environment');
  const [status, setStatus] = useState<'idle' | 'connecting' | 'live' | 'error'>(
    'idle'
  );
  const [transport, setTransport] = useState<LiveConnectionTransport>('ws');
  const [isInAppScreenMode, setIsInAppScreenMode] = useState(false);
  const [isExternalScreenCapture, setIsExternalScreenCapture] = useState(false);
  const [isPipOpen, setIsPipOpen] = useState(false);
  const [notifyPermission, setNotifyPermission] = useState<
    'default' | 'granted' | 'denied' | 'unsupported'
  >(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'unsupported'
  );
  const [liveElapsedSec, setLiveElapsedSec] = useState(0);
  const [latestLiveReply, setLatestLiveReply] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoNote, setInfoNote] = useState<string | null>(null);
  const [isMicOn, setIsMicOn] = useState(false);
  const [isSpeakerOn, setIsSpeakerOn] = useState(true);
  const [autoCommentInChat, setAutoCommentInChat] = useState(true);
  const [liveStatusSubtitle, setLiveStatusSubtitle] = useState<string>('');

  const clampFloatingBounds = useCallback(
    (next: { x: number; y: number; width: number; height: number }) => {
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
      const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
      const minW = 260;
      const minH = 210;
      const maxW = Math.max(minW, Math.min(760, vw - 16));
      const maxH = Math.max(minH, Math.min(640, vh - 16));
      const width = Math.max(minW, Math.min(maxW, Math.round(next.width)));
      const height = Math.max(minH, Math.min(maxH, Math.round(next.height)));
      const maxX = Math.max(8, vw - width - 8);
      const maxY = Math.max(8, vh - height - 8);
      const x = Math.max(8, Math.min(maxX, Math.round(next.x)));
      const y = Math.max(8, Math.min(maxY, Math.round(next.y)));
      return { x, y, width, height };
    },
    []
  );

  const clampMiniPos = useCallback((next: { x: number; y: number }) => {
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    const estW = Math.min(340, vw - 16);
    const estH = 52;
    return {
      x: Math.max(8, Math.min(Math.max(8, vw - estW - 8), Math.round(next.x))),
      y: Math.max(8, Math.min(Math.max(8, vh - estH - 8), Math.round(next.y))),
    };
  }, []);

  const [floatingBounds, setFloatingBounds] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  }>(() => {
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const isMobile = vw < 640;
    const initialW = isMobile ? Math.min(360, vw - 16) : 440;
    const initialH = isMobile ? 360 : 400;
    return {
      x: isMobile ? 8 : 20,
      y: isMobile ? 64 : 74,
      width: initialW,
      height: initialH,
    };
  });

  const [miniPos, setMiniPos] = useState<{ x: number; y: number }>(() => {
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    return {
      x: vw < 640 ? 8 : 20,
      y: vw < 640 ? 64 : 74,
    };
  });

  const floatingBoundsRef = useRef(floatingBounds);
  floatingBoundsRef.current = floatingBounds;
  const miniPosRef = useRef(miniPos);
  miniPosRef.current = miniPos;

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const appPreviewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pipCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pipVideoRef = useRef<HTMLVideoElement | null>(null);
  const docPipWindowRef = useRef<Window | null>(null);
  const docPipCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const docPipVideoRef = useRef<HTMLVideoElement | null>(null);
  const docPipReplyElRef = useRef<HTMLElement | null>(null);
  const docPipTimerElRef = useRef<HTMLElement | null>(null);
  const docPipMicBtnRef = useRef<HTMLButtonElement | null>(null);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const keepaliveCtrlRef = useRef<{ stop: () => void } | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const wsConnectTimeoutRef = useRef<number | null>(null);
  const stopHttpPollIntervalRef = useRef<(() => void) | null>(null);
  const httpLoopTokenRef = useRef<number>(0);
  const stopFrameIntervalRef = useRef<(() => void) | null>(null);
  const stopPipHudIntervalRef = useRef<(() => void) | null>(null);
  const liveStartedAtRef = useRef<number>(0);
  const videoStreamRef = useRef<MediaStream | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const micAudioCtxRef = useRef<AudioContext | null>(null);
  const micProcessorRef = useRef<ScriptProcessorNode | null>(null);
  const playbackCtxRef = useRef<AudioContext | null>(null);
  const nextPlayTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const speechRecRef = useRef<{ stop: () => void } | null>(null);

  const currentNawaBufferRef = useRef<string>('');
  const currentUserBufferRef = useRef<string>('');
  const lastFrameBase64Ref = useRef<string>('');
  const statusRef = useRef(status);
  statusRef.current = status;
  const transportRef = useRef(transport);
  transportRef.current = transport;
  const sourceKindRef = useRef(sourceKind);
  sourceKindRef.current = sourceKind;
  const cameraFacingRef = useRef(cameraFacing);
  cameraFacingRef.current = cameraFacing;
  const isInAppScreenRef = useRef(isInAppScreenMode);
  isInAppScreenRef.current = isInAppScreenMode;
  const isExternalScreenRef = useRef(isExternalScreenCapture);
  isExternalScreenRef.current = isExternalScreenCapture;
  const isMicOnRef = useRef(isMicOn);
  isMicOnRef.current = isMicOn;
  const isSpeakerOnRef = useRef(isSpeakerOn);
  isSpeakerOnRef.current = isSpeakerOn;
  const autoCommentRef = useRef(autoCommentInChat);
  autoCommentRef.current = autoCommentInChat;
  const latestLiveReplyRef = useRef(latestLiveReply);
  latestLiveReplyRef.current = latestLiveReply;
  const httpBusyRef = useRef(false);

  const propsLatestRef = useRef({
    conversationTitle,
    modeLabel,
    recentHistory,
    memoryEntries,
    crossConversationContext,
    liveContext,
    artifactsContext,
    activePreviewTitle,
  });
  propsLatestRef.current = {
    conversationTitle,
    modeLabel,
    recentHistory,
    memoryEntries,
    crossConversationContext,
    liveContext,
    artifactsContext,
    activePreviewTitle,
  };

  const propsCallbacksRef = useRef({
    onAppendLiveMessage,
    onSendQuickPrompt,
    onStreamingStateChange,
  });
  propsCallbacksRef.current = {
    onAppendLiveMessage,
    onSendQuickPrompt,
    onStreamingStateChange,
  };

  const getCurrentSourceLabel = useCallback(() => {
    if (sourceKindRef.current === 'camera') {
      return cameraFacingRef.current === 'user'
        ? 'الكاميرا الأمامية'
        : 'الكاميرا الخلفية';
    }
    if (isExternalScreenRef.current) {
      return 'شاشة الجهاز الخارجية';
    }
    return isInAppScreenRef.current ? 'شاشة التطبيق المباشرة' : 'شاشة الجهاز';
  }, []);

  const stopPlaybackQueue = useCallback(() => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // Ignore already stopped nodes
      }
    }
    activeSourcesRef.current = [];
    if (playbackCtxRef.current) {
      nextPlayTimeRef.current = playbackCtxRef.current.currentTime;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
    }
  }, []);

  const stopMic = useCallback(() => {
    try {
      speechRecRef.current?.stop();
    } catch {
      // Ignore
    }
    speechRecRef.current = null;
    try {
      micProcessorRef.current?.disconnect();
    } catch {
      // Ignore
    }
    micProcessorRef.current = null;
    if (micStreamRef.current) {
      for (const track of micStreamRef.current.getTracks()) {
        track.stop();
      }
      micStreamRef.current = null;
    }
    if (micAudioCtxRef.current) {
      void micAudioCtxRef.current.close().catch(() => {});
      micAudioCtxRef.current = null;
    }
    setIsMicOn(false);
    isMicOnRef.current = false;
  }, []);

  const releaseWakeLock = useCallback(() => {
    if (wakeLockRef.current) {
      void wakeLockRef.current.release().catch(() => {});
      wakeLockRef.current = null;
    }
  }, []);

  const acquireWakeLock = useCallback(() => {
    const wl = (navigator as unknown as {
      wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
    }).wakeLock;
    if (!wl || typeof wl.request !== 'function' || wakeLockRef.current) return;
    void wl
      .request('screen')
      .then((sentinel) => {
        wakeLockRef.current = sentinel;
      })
      .catch(() => {});
  }, []);

  const closeFloatingPip = useCallback(() => {
    if (docPipVideoRef.current) {
      try {
        docPipVideoRef.current.srcObject = null;
      } catch {
        // Ignore
      }
      docPipVideoRef.current = null;
    }
    if (docPipWindowRef.current) {
      try {
        docPipWindowRef.current.close();
      } catch {
        // Ignore
      }
      docPipWindowRef.current = null;
      docPipCanvasRef.current = null;
      docPipReplyElRef.current = null;
      docPipTimerElRef.current = null;
      docPipMicBtnRef.current = null;
    }
    if (
      typeof document !== 'undefined' &&
      document.pictureInPictureElement &&
      document.pictureInPictureElement === pipVideoRef.current
    ) {
      void document.exitPictureInPicture().catch(() => {});
    }
    const pv = pipVideoRef.current as
      | (HTMLVideoElement & {
          webkitPresentationMode?: string;
          webkitSetPresentationMode?: (mode: string) => void;
        })
      | null;
    if (pv && pv.webkitPresentationMode === 'picture-in-picture' && pv.webkitSetPresentationMode) {
      try {
        pv.webkitSetPresentationMode('inline');
      } catch {
        // Ignore
      }
    }
    setIsPipOpen(false);
  }, []);

  const notifyBackgroundLiveReply = useCallback((replyText: string) => {
    const clean = replyText.trim();
    if (!clean) return;
    setLatestLiveReply(clean);
    latestLiveReplyRef.current = clean;
    if (docPipReplyElRef.current) {
      docPipReplyElRef.current.textContent = clean;
    }
    if (
      typeof document !== 'undefined' &&
      document.hidden &&
      'Notification' in window &&
      Notification.permission === 'granted'
    ) {
      try {
        const note = new Notification('نواة مباشر', {
          body: clean.slice(0, 140),
          icon: '/pwa-192x192.png',
          tag: 'nawa-live-reply',
          silent: true,
        });
        note.onclick = () => {
          window.focus();
          note.close();
        };
      } catch {
        // Ignore unsupported Notification constructor (e.g. Android Chrome requiring SW)
      }
    }
  }, []);

  const syncFloatingPipHudFrame = useCallback(() => {
    const elapsed = liveStartedAtRef.current
      ? Math.max(0, Math.floor((Date.now() - liveStartedAtRef.current) / 1000))
      : 0;
    setLiveElapsedSec(elapsed);

    const previewSource = isInAppScreenRef.current
      ? appPreviewCanvasRef.current || captureCanvasRef.current
      : videoRef.current;

    if (pipCanvasRef.current) {
      renderFloatingPipHudToCanvas(pipCanvasRef.current, {
        sourceLabel: getCurrentSourceLabel(),
        elapsedSeconds: elapsed,
        latestReply: latestLiveReplyRef.current,
        isMicOn: isMicOnRef.current,
        isExternalScreen: isExternalScreenRef.current,
        previewSource,
      });
    }

    if (docPipCanvasRef.current && previewSource) {
      const ctx = docPipCanvasRef.current.getContext('2d');
      if (ctx) {
        try {
          const isReady =
            'videoWidth' in previewSource
              ? previewSource.readyState >= 2 && previewSource.videoWidth > 0
              : previewSource.width > 0 && previewSource.height > 0;
          if (isReady) {
            ctx.drawImage(
              previewSource,
              0,
              0,
              docPipCanvasRef.current.width,
              docPipCanvasRef.current.height
            );
          }
        } catch {
          // Ignore transient draw failure
        }
      }
    }

    if (docPipTimerElRef.current) {
      docPipTimerElRef.current.textContent = formatLiveDurationArabic(elapsed);
    }
    if (docPipReplyElRef.current && latestLiveReplyRef.current) {
      docPipReplyElRef.current.textContent = latestLiveReplyRef.current;
    }
    if (docPipMicBtnRef.current) {
      docPipMicBtnRef.current.textContent = isMicOnRef.current ? 'كتم المايك' : 'تحدث بالمايك';
    }
  }, [getCurrentSourceLabel]);

  const stopLiveSession = useCallback(() => {
    httpLoopTokenRef.current += 1;
    if (wsConnectTimeoutRef.current !== null) {
      window.clearTimeout(wsConnectTimeoutRef.current);
      wsConnectTimeoutRef.current = null;
    }
    if (stopFrameIntervalRef.current) {
      stopFrameIntervalRef.current();
      stopFrameIntervalRef.current = null;
    }
    if (stopHttpPollIntervalRef.current) {
      stopHttpPollIntervalRef.current();
      stopHttpPollIntervalRef.current = null;
    }
    if (stopPipHudIntervalRef.current) {
      stopPipHudIntervalRef.current();
      stopPipHudIntervalRef.current = null;
    }
    if (keepaliveCtrlRef.current) {
      keepaliveCtrlRef.current.stop();
      keepaliveCtrlRef.current = null;
    }

    closeFloatingPip();
    releaseWakeLock();
    stopMic();
    stopPlaybackQueue();

    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      try {
        navigator.mediaSession.playbackState = 'none';
        navigator.mediaSession.setActionHandler(
          'enterpictureinpicture' as MediaSessionAction,
          null
        );
        navigator.mediaSession.setActionHandler('stop', null);
      } catch {
        // Ignore
      }
    }

    if (videoStreamRef.current) {
      for (const track of videoStreamRef.current.getTracks()) {
        track.stop();
      }
      videoStreamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    if (wsRef.current) {
      try {
        wsRef.current.onclose = null;
        wsRef.current.onerror = null;
        wsRef.current.close();
      } catch {
        // Ignore
      }
      wsRef.current = null;
    }
    if (playbackCtxRef.current) {
      void playbackCtxRef.current.close().catch(() => {});
      playbackCtxRef.current = null;
    }
    liveStartedAtRef.current = 0;
    setLiveElapsedSec(0);
    setLatestLiveReply('');
    latestLiveReplyRef.current = '';
    currentNawaBufferRef.current = '';
    currentUserBufferRef.current = '';
    lastFrameBase64Ref.current = '';
    setIsInAppScreenMode(false);
    isInAppScreenRef.current = false;
    setIsExternalScreenCapture(false);
    isExternalScreenRef.current = false;
    setLiveStatusSubtitle('');
    setInfoNote(null);
    statusRef.current = 'idle';
    setStatus('idle');
    propsCallbacksRef.current.onStreamingStateChange?.(
      false,
      sourceKindRef.current
    );
  }, [closeFloatingPip, releaseWakeLock, stopMic, stopPlaybackQueue]);

  const stopLiveSessionRef = useRef(stopLiveSession);
  stopLiveSessionRef.current = stopLiveSession;

  useEffect(() => {
    const onVisibility = () => {
      if (statusRef.current === 'live') {
        if (!document.hidden) {
          acquireWakeLock();
        } else if (
          !docPipWindowRef.current &&
          !document.pictureInPictureElement &&
          pipVideoRef.current &&
          typeof pipVideoRef.current.requestPictureInPicture === 'function'
        ) {
          void pipVideoRef.current.requestPictureInPicture().catch(() => {});
        }
        if (playbackCtxRef.current?.state === 'suspended') {
          void playbackCtxRef.current.resume().catch(() => {});
        }
      }
    };
    const pv = pipVideoRef.current as
      | (HTMLVideoElement & { webkitPresentationMode?: string })
      | null;
    const onWebkitMode = () => {
      if (pv && pv.webkitPresentationMode !== 'picture-in-picture') {
        setIsPipOpen(false);
      }
    };
    const onLeavePip = () => {
      setIsPipOpen(false);
    };
    pv?.addEventListener('leavepictureinpicture', onLeavePip);
    pv?.addEventListener('webkitpresentationmodechanged', onWebkitMode);
    document.addEventListener('visibilitychange', onVisibility);
    const onWinResize = () => {
      setFloatingBounds((prev) => clampFloatingBounds(prev));
      setMiniPos((prev) => clampMiniPos(prev));
    };
    window.addEventListener('resize', onWinResize);
    return () => {
      pv?.removeEventListener('leavepictureinpicture', onLeavePip);
      pv?.removeEventListener('webkitpresentationmodechanged', onWebkitMode);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('resize', onWinResize);
      stopLiveSessionRef.current();
    };
    // Empty dependency array ensures Live session ONLY stops on true unmount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (status !== 'live') return;
    const lastModel = [...recentHistory]
      .reverse()
      .find((item) => item.role === 'model' && item.text.trim());
    if (lastModel && lastModel.text.trim() !== latestLiveReplyRef.current) {
      const clean = lastModel.text.trim();
      setLatestLiveReply(clean);
      latestLiveReplyRef.current = clean;
      if (docPipReplyElRef.current) {
        docPipReplyElRef.current.textContent = clean;
      }
    }
  }, [recentHistory, status]);

  const ensurePlaybackAudioContext = useCallback(() => {
    try {
      const WinAudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!WinAudioCtx) return null;
      if (!playbackCtxRef.current) {
        playbackCtxRef.current = new WinAudioCtx();
        nextPlayTimeRef.current = playbackCtxRef.current.currentTime;
      }
      if (playbackCtxRef.current.state === 'suspended') {
        void playbackCtxRef.current.resume().catch(() => {});
      }
      return playbackCtxRef.current;
    } catch {
      return null;
    }
  }, []);

  const enqueueAudioChunk = useCallback(
    (base64Pcm: string) => {
      if (!isSpeakerOnRef.current) return;
      try {
        const ctx = ensurePlaybackAudioContext();
        if (!ctx) return;
        const int16 = base64ToInt16Array(base64Pcm);
        if (int16.length === 0) return;

        const buffer = ctx.createBuffer(1, int16.length, 24000);
        const channel = buffer.getChannelData(0);
        for (let i = 0; i < int16.length; i++) {
          channel[i] = int16[i] / 32768;
        }

        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(ctx.destination);

        const startAt = Math.max(ctx.currentTime, nextPlayTimeRef.current);
        source.start(startAt);
        nextPlayTimeRef.current = startAt + buffer.duration;
        activeSourcesRef.current.push(source);
        source.onended = () => {
          activeSourcesRef.current = activeSourcesRef.current.filter(
            (s) => s !== source
          );
        };
      } catch {
        // Ignore transient decode errors
      }
    },
    [ensurePlaybackAudioContext]
  );

  const captureFrameBase64 = useCallback((): LiveFrameCapture | null => {
    const canvas = captureCanvasRef.current;
    if (!canvas) return null;

    if (isInAppScreenRef.current) {
      const latest = propsLatestRef.current;
      const lines = latest.recentHistory.slice(-5).map((h) => ({
        speaker: h.role === 'user' ? 'أنت' : 'نواة',
        text: h.text,
      }));
      const ok = renderAppScreenFallbackToCanvas(canvas, {
        conversationTitle: latest.conversationTitle,
        modeLabel: latest.modeLabel,
        recentLines: lines,
        activePreviewTitle: latest.activePreviewTitle,
      });
      if (!ok) return null;

      if (appPreviewCanvasRef.current) {
        const pCtx = appPreviewCanvasRef.current.getContext('2d');
        if (pCtx) {
          if (appPreviewCanvasRef.current.width !== canvas.width) {
            appPreviewCanvasRef.current.width = canvas.width;
          }
          if (appPreviewCanvasRef.current.height !== canvas.height) {
            appPreviewCanvasRef.current.height = canvas.height;
          }
          pCtx.drawImage(canvas, 0, 0);
        }
      }

      const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
      const b64 = dataUrl.split(',')[1] || '';
      if (!b64) return null;
      lastFrameBase64Ref.current = b64;
      return {
        data: b64,
        mimeType: 'image/jpeg',
        sourceLabel: getCurrentSourceLabel(),
      };
    }

    const video = videoRef.current;
    if (
      !video ||
      video.readyState < 2 ||
      video.videoWidth === 0 ||
      video.videoHeight === 0
    ) {
      if (lastFrameBase64Ref.current) {
        return {
          data: lastFrameBase64Ref.current,
          mimeType: 'image/jpeg',
          sourceLabel: getCurrentSourceLabel(),
        };
      }
      return null;
    }

    const dims = computeFrameDimensions(video.videoWidth, video.videoHeight, 960);
    if (canvas.width !== dims.width) canvas.width = dims.width;
    if (canvas.height !== dims.height) canvas.height = dims.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, dims.width, dims.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.68);
    const b64 = dataUrl.split(',')[1] || '';
    if (!b64) return null;
    lastFrameBase64Ref.current = b64;
    return {
      data: b64,
      mimeType: 'image/jpeg',
      sourceLabel: getCurrentSourceLabel(),
    };
  }, [getCurrentSourceLabel]);

  const captureFrameBase64Async = useCallback(async (): Promise<LiveFrameCapture | null> => {
    const canvas = captureCanvasRef.current;
    if (!canvas) return null;

    if (isInAppScreenRef.current) {
      return captureFrameBase64();
    }

    const track = videoStreamRef.current?.getVideoTracks?.()[0];
    const grabbed = await grabLiveTrackFrameBase64(track, videoRef.current, canvas, 960);
    if (grabbed) {
      lastFrameBase64Ref.current = grabbed.data;
      return {
        data: grabbed.data,
        mimeType: grabbed.mimeType,
        sourceLabel: getCurrentSourceLabel(),
      };
    }

    if (lastFrameBase64Ref.current) {
      return {
        data: lastFrameBase64Ref.current,
        mimeType: 'image/jpeg',
        sourceLabel: getCurrentSourceLabel(),
      };
    }
    return null;
  }, [captureFrameBase64, getCurrentSourceLabel]);

  const captureLiveVideoPayload = useCallback(async (): Promise<{
    videoBase64?: string;
    videoMimeType?: string;
    frameBase64?: string;
    mimeType?: string;
    sourceLabel: string;
  } | null> => {
    const sourceLabel = getCurrentSourceLabel();
    let streamToRecord: MediaStream | null = videoStreamRef.current;

    if (!streamToRecord && isInAppScreenRef.current && appPreviewCanvasRef.current) {
      captureFrameBase64();
      const canvasEl = appPreviewCanvasRef.current;
      if (typeof canvasEl.captureStream === 'function') {
        streamToRecord = canvasEl.captureStream(24);
      }
    }

    let fallbackFrame: LiveFrameCapture | null = null;
    try {
      fallbackFrame = await captureFrameBase64Async();
    } catch {
      fallbackFrame = null;
    }

    if (streamToRecord) {
      const clip = await recordLiveVideoSegmentBase64(streamToRecord, 2400);
      if (clip && clip.data) {
        return {
          videoBase64: clip.data,
          videoMimeType: clip.mimeType,
          ...(fallbackFrame
            ? { frameBase64: fallbackFrame.data, mimeType: fallbackFrame.mimeType }
            : {}),
          sourceLabel,
        };
      }
    }

    if (!fallbackFrame) return null;
    return {
      frameBase64: fallbackFrame.data,
      mimeType: fallbackFrame.mimeType,
      sourceLabel: fallbackFrame.sourceLabel,
    };
  }, [captureFrameBase64, captureFrameBase64Async, getCurrentSourceLabel]);

  const runHttpFallbackProactiveCheck = useCallback(async () => {
    if (
      statusRef.current !== 'live' ||
      transportRef.current !== 'http_fallback' ||
      !autoCommentRef.current ||
      httpBusyRef.current
    ) {
      return;
    }

    httpBusyRef.current = true;
    try {
      const mediaPayload = await captureLiveVideoPayload();
      if (!mediaPayload || statusRef.current !== 'live') return;

      const latest = propsLatestRef.current;
      const res = await fetch('/api/live-turn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...mediaPayload,
          history: latest.recentHistory.slice(-12),
          memoryEntries: latest.memoryEntries,
          crossConversationContext: latest.crossConversationContext,
          liveContext: latest.liveContext,
          artifactsContext: latest.artifactsContext,
          isProactiveCheck: true,
        }),
      });
      if (!res.ok) return;
      const data = (await res.json()) as { reply?: string; silent?: boolean };
      if (!data.silent && data.reply && data.reply.trim()) {
        const cleanReply = data.reply.trim();
        propsCallbacksRef.current.onAppendLiveMessage(
          'model',
          cleanReply,
          'proactive'
        );
        notifyBackgroundLiveReply(cleanReply);
        if (typeof document !== 'undefined' && document.hidden) {
          speakArabicBackground(cleanReply, isSpeakerOnRef.current);
        }
      }
    } catch {
      // Ignore transient HTTP live glitch
    } finally {
      httpBusyRef.current = false;
    }
  }, [captureLiveVideoPayload, notifyBackgroundLiveReply]);

  const registerMediaSessionAndKeepalive = useCallback(
    (onPipTrigger: () => void) => {
      acquireWakeLock();
      if (!keepaliveCtrlRef.current) {
        keepaliveCtrlRef.current = createSilentKeepaliveController();
      }
      if (pipVideoRef.current) {
        const pv = pipVideoRef.current as HTMLVideoElement & {
          autoPictureInPicture?: boolean;
        };
        try {
          if (videoStreamRef.current && !isInAppScreenRef.current) {
            pv.srcObject = videoStreamRef.current;
          } else if (
            pipCanvasRef.current &&
            typeof pipCanvasRef.current.captureStream === 'function'
          ) {
            pv.srcObject = pipCanvasRef.current.captureStream(15);
          }
          pv.autoPictureInPicture = true;
          void pv.play().catch(() => {});
        } catch {
          // Ignore unsupported autoPictureInPicture or captureStream
        }
      }
      if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
      try {
        const ms = navigator.mediaSession;
        const MediaMetaCtor = (
          window as unknown as {
            MediaMetadata?: new (init: {
              title?: string;
              artist?: string;
              album?: string;
              artwork?: Array<{ src: string; sizes?: string; type?: string }>;
            }) => MediaMetadata;
          }
        ).MediaMetadata;
        if (MediaMetaCtor) {
          ms.metadata = new MediaMetaCtor({
            title: 'نواة مباشر — بث فيديو حي متواصل',
            artist: getCurrentSourceLabel(),
            album: 'مساعد نواة الذكي',
            artwork: [{ src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
          });
        }
        ms.playbackState = 'playing';
        ms.setActionHandler('stop', () => stopLiveSessionRef.current());
        ms.setActionHandler('pause', () => stopLiveSessionRef.current());
        try {
          ms.setActionHandler(
            'enterpictureinpicture' as MediaSessionAction,
            () => {
              onPipTrigger();
            }
          );
        } catch {
          // Not all browsers support enterpictureinpicture action yet
        }
      } catch {
        // Ignore MediaSession errors
      }
    },
    [acquireWakeLock, getCurrentSourceLabel]
  );

  const activateHttpFallbackTransport = useCallback(
    (reasonNote?: string) => {
      if (wsConnectTimeoutRef.current !== null) {
        window.clearTimeout(wsConnectTimeoutRef.current);
        wsConnectTimeoutRef.current = null;
      }
      if (wsRef.current) {
        try {
          wsRef.current.onclose = null;
          wsRef.current.onerror = null;
          wsRef.current.close();
        } catch {
          // Ignore
        }
        wsRef.current = null;
      }
      transportRef.current = 'http_fallback';
      setTransport('http_fallback');
      statusRef.current = 'live';
      setStatus('live');
      if (!liveStartedAtRef.current) {
        liveStartedAtRef.current = Date.now();
      }
      setErrorMsg(null);
      setInfoNote(
        reasonNote ||
          'يعمل البث الفيديو الحي الآن بتدفق مستمر في الخلفية وفوق كل التطبيقات، ولن يتوقف عند تنقلك بين المحادثات أو التطبيقات.'
      );
      setLiveStatusSubtitle('بث فيديو حي متواصل • يعمل خارج التطبيق');
      propsCallbacksRef.current.onStreamingStateChange?.(
        true,
        sourceKindRef.current
      );

      window.setTimeout(() => {
        void captureFrameBase64Async();
        syncFloatingPipHudFrame();
      }, 200);

      if (stopFrameIntervalRef.current) {
        stopFrameIntervalRef.current();
      }
      stopFrameIntervalRef.current = createBackgroundInterval(() => {
        void captureFrameBase64Async();
      }, 900);

      if (stopHttpPollIntervalRef.current) {
        stopHttpPollIntervalRef.current();
      }

      const loopToken = ++httpLoopTokenRef.current;
      let cancelled = false;
      stopHttpPollIntervalRef.current = () => {
        cancelled = true;
      };

      void (async () => {
        while (
          !cancelled &&
          httpLoopTokenRef.current === loopToken &&
          statusRef.current === 'live' &&
          transportRef.current === 'http_fallback'
        ) {
          if (autoCommentRef.current) {
            await runHttpFallbackProactiveCheck();
          }
          await new Promise((r) => setTimeout(r, autoCommentRef.current ? 450 : 1200));
        }
      })();

      if (stopPipHudIntervalRef.current) {
        stopPipHudIntervalRef.current();
      }
      stopPipHudIntervalRef.current = createBackgroundInterval(() => {
        syncFloatingPipHudFrame();
      }, 33);
    },
    [captureFrameBase64Async, runHttpFallbackProactiveCheck, syncFloatingPipHudFrame]
  );

  const acquireCameraStream = useCallback(
    async (facing: CameraFacingMode): Promise<MediaStream> => {
      const caps = detectLiveCapabilities();
      if (!caps.canUserMedia) {
        throw new Error(
          'البث الفيديو المباشر للكاميرا غير متاح في هذا المتصفح أو السياق.'
        );
      }
      const attempts = buildCameraConstraintsAttempts(facing);
      let lastErr: unknown;
      for (let i = 0; i < attempts.length; i++) {
        try {
          return await navigator.mediaDevices.getUserMedia(attempts[i]);
        } catch (err) {
          lastErr = err;
          if (i < attempts.length - 1 && shouldRetryCameraConstraintError(err)) {
            continue;
          }
          throw err;
        }
      }
      throw lastErr;
    },
    []
  );

  const acquireDisplayStreamWithLadder = useCallback(async (): Promise<MediaStream | null> => {
    const attempts = buildDisplayMediaConstraintsAttempts();
    let lastErr: unknown;
    for (let i = 0; i < attempts.length; i++) {
      try {
        return await navigator.mediaDevices.getDisplayMedia(attempts[i]);
      } catch (err) {
        lastErr = err;
        if (i < attempts.length - 1 && shouldRetryDisplayConstraintError(err)) {
          continue;
        }
        throw err;
      }
    }
    throw lastErr;
  }, []);

  const openOrToggleFloatingPip = useCallback(async () => {
    if (isPipOpen) {
      closeFloatingPip();
      return;
    }

    syncFloatingPipHudFrame();

    const docPip = (window as unknown as {
      documentPictureInPicture?: {
        requestWindow: (opts?: { width?: number; height?: number }) => Promise<Window>;
      };
    }).documentPictureInPicture;

    if (docPip && typeof docPip.requestWindow === 'function') {
      try {
        const pipWin = await docPip.requestWindow({ width: 380, height: 360 });
        docPipWindowRef.current = pipWin;
        const d = pipWin.document;
        d.documentElement.lang = 'ar';
        d.documentElement.dir = 'rtl';
        d.title = 'نواة مباشر — بث حي فوق التطبيقات';
        d.body.style.cssText =
          'margin:0;background:#090d16;color:#f8fafc;font-family:system-ui,-apple-system,Tahoma,sans-serif;display:flex;flex-direction:column;height:100vh;padding:10px;box-sizing:border-box;gap:8px;';

        const header = d.createElement('div');
        header.style.cssText =
          'display:flex;align-items:center;justify-content:space-between;gap:8px;';
        const titleWrap = d.createElement('div');
        titleWrap.style.cssText = 'display:flex;align-items:center;gap:6px;font-size:12px;font-weight:700;';
        const dot = d.createElement('span');
        dot.style.cssText =
          'width:8px;height:8px;border-radius:999px;background:#ef4444;display:inline-block;';
        const titleTxt = d.createElement('span');
        titleTxt.textContent = 'نواة مباشر • بث فيديو حي';
        titleWrap.append(dot, titleTxt);

        const timerEl = d.createElement('span');
        timerEl.style.cssText =
          'background:#0f766e;color:#fff;font-size:11px;font-weight:700;padding:2px 8px;border-radius:6px;font-family:monospace;';
        timerEl.textContent = formatLiveDurationArabic(liveElapsedSec);
        docPipTimerElRef.current = timerEl;
        header.append(titleWrap, timerEl);

        let previewEl: HTMLElement;
        if (videoStreamRef.current && !isInAppScreenRef.current) {
          const pipVid = d.createElement('video');
          pipVid.muted = true;
          pipVid.playsInline = true;
          pipVid.autoplay = true;
          pipVid.srcObject = videoStreamRef.current;
          pipVid.style.cssText =
            'width:100%;height:158px;border-radius:10px;border:1px solid #1e293b;background:#000;object-fit:cover;';
          void pipVid.play().catch(() => {});
          docPipVideoRef.current = pipVid;
          previewEl = pipVid;
        } else {
          const previewCanvas = d.createElement('canvas');
          previewCanvas.width = 360;
          previewCanvas.height = 158;
          previewCanvas.style.cssText =
            'width:100%;height:158px;border-radius:10px;border:1px solid #1e293b;background:#111827;object-fit:contain;';
          docPipCanvasRef.current = previewCanvas;
          previewEl = previewCanvas;
        }

        const replyBox = d.createElement('div');
        replyBox.style.cssText =
          'flex:1;min-height:46px;overflow-y:auto;background:#111827;border:1px solid #1e293b;border-radius:10px;padding:8px;font-size:12px;line-height:1.5;color:#e2e8f0;';
        replyBox.textContent =
          latestLiveReplyRef.current ||
          'البث الفيديو الحي يعمل معك الآن حتى لو تنقلت بين المحادثات أو التطبيقات مثل تيك توك.';
        docPipReplyElRef.current = replyBox;

        const form = d.createElement('form');
        form.style.cssText = 'display:flex;gap:6px;';
        const input = d.createElement('input');
        input.type = 'text';
        input.placeholder = 'اسأل نواة من هنا...';
        input.style.cssText =
          'flex:1;border:1px solid #334155;background:#0f172a;color:#fff;border-radius:8px;padding:6px 8px;font-size:12px;outline:none;';
        const sendBtn = d.createElement('button');
        sendBtn.type = 'submit';
        sendBtn.textContent = 'إرسال';
        sendBtn.style.cssText =
          'background:#0f766e;color:#fff;border:none;border-radius:8px;padding:6px 10px;font-size:11px;font-weight:600;cursor:pointer;';
        form.onsubmit = (e) => {
          e.preventDefault();
          const val = input.value.trim();
          if (!val) return;
          input.value = '';
          propsCallbacksRef.current.onSendQuickPrompt?.(val);
        };
        form.append(input, sendBtn);

        const actions = d.createElement('div');
        actions.style.cssText = 'display:flex;gap:6px;';
        const micBtn = d.createElement('button');
        micBtn.type = 'button';
        micBtn.textContent = isMicOnRef.current ? 'كتم المايك' : 'تحدث بالمايك';
        micBtn.style.cssText =
          'flex:1;background:#1e293b;color:#f8fafc;border:1px solid #334155;border-radius:8px;padding:6px 8px;font-size:11px;font-weight:600;cursor:pointer;';
        micBtn.onclick = () => {
          void toggleMicRef.current();
        };
        docPipMicBtnRef.current = micBtn;

        const stopBtn = d.createElement('button');
        stopBtn.type = 'button';
        stopBtn.textContent = 'إيقاف البث';
        stopBtn.style.cssText =
          'background:#dc2626;color:#fff;border:none;border-radius:8px;padding:6px 12px;font-size:11px;font-weight:600;cursor:pointer;';
        stopBtn.onclick = () => stopLiveSessionRef.current();
        actions.append(micBtn, stopBtn);

        d.body.append(header, previewEl, replyBox, form, actions);

        pipWin.addEventListener('pagehide', () => {
          docPipWindowRef.current = null;
          docPipVideoRef.current = null;
          docPipCanvasRef.current = null;
          docPipReplyElRef.current = null;
          docPipTimerElRef.current = null;
          docPipMicBtnRef.current = null;
          setIsPipOpen(false);
        });

        setIsPipOpen(true);
        syncFloatingPipHudFrame();
        return;
      } catch {
        // Fall through to universal Video Picture-in-Picture
      }
    }

    const pv = pipVideoRef.current as
      | (HTMLVideoElement & {
          webkitSetPresentationMode?: (mode: string) => void;
        })
      | null;
    const pc = pipCanvasRef.current;
    if (!pv) {
      setInfoNote('المتصفح الحالي لا يدعم النافذة العائمة فوق التطبيقات.');
      return;
    }

    try {
      syncFloatingPipHudFrame();
      if (videoStreamRef.current && !isInAppScreenRef.current) {
        pv.srcObject = videoStreamRef.current;
      } else if (pc && typeof pc.captureStream === 'function') {
        pv.srcObject = pc.captureStream(30);
      } else if (videoStreamRef.current) {
        pv.srcObject = videoStreamRef.current;
      }

      await pv.play().catch(() => {});
      if (typeof pv.requestPictureInPicture === 'function') {
        await pv.requestPictureInPicture();
        setIsPipOpen(true);
      } else if (typeof pv.webkitSetPresentationMode === 'function') {
        pv.webkitSetPresentationMode('picture-in-picture');
        setIsPipOpen(true);
      } else {
        setInfoNote(
          'البث الفيديو مستمر في الخلفية الآن — فعّل «صورة داخل صورة» من المتصفح لإبقاء النافذة فوق تيك توك.'
        );
      }
    } catch {
      setInfoNote(
        'البث مستمر في الخلفية — يمكنك تصغير نواة أو التنقل بين التطبيقات وستظل نواة تتابع معك.'
      );
    }
  }, [closeFloatingPip, isPipOpen, liveElapsedSec, syncFloatingPipHudFrame]);

  const openFloatingPipRef = useRef(openOrToggleFloatingPip);
  openFloatingPipRef.current = openOrToggleFloatingPip;

  const startLiveSession = useCallback(
    async (
      chosenSource: LiveVideoSource = sourceKindRef.current,
      chosenFacing: CameraFacingMode = cameraFacingRef.current
    ) => {
      if (!isOnline) {
        setErrorMsg('الرؤية المباشرة تتطلب اتصالاً بالإنترنت.');
        return;
      }

      // Synchronously unlock AudioContext & background keepalive on user gesture (critical for iOS Safari / Android WebKit)
      ensurePlaybackAudioContext();

      stopLiveSession();
      keepaliveCtrlRef.current = createSilentKeepaliveController();
      setSourceKind(chosenSource);
      sourceKindRef.current = chosenSource;
      setCameraFacing(chosenFacing);
      cameraFacingRef.current = chosenFacing;
      setErrorMsg(null);
      setInfoNote(null);
      statusRef.current = 'connecting';
      setStatus('connecting');

      const caps = detectLiveCapabilities();

      try {
        let useInAppScreen = false;
        let stream: MediaStream | null = null;

        if (chosenSource === 'screen') {
          if (caps.canDisplayMedia) {
            try {
              stream = await acquireDisplayStreamWithLadder();
            } catch (err) {
              const name =
                err && typeof err === 'object' && 'name' in err
                  ? String((err as { name?: unknown }).name)
                  : '';
              if (name === 'NotAllowedError' || name === 'AbortError') {
                throw err;
              }
              useInAppScreen = true;
            }
          } else {
            useInAppScreen = true;
          }
        } else {
          stream = await acquireCameraStream(chosenFacing);
        }

        if (useInAppScreen) {
          setIsInAppScreenMode(true);
          isInAppScreenRef.current = true;
          setIsExternalScreenCapture(false);
          isExternalScreenRef.current = false;
          setInfoNote(
            caps.canDisplayMedia
              ? 'يعمل الآن البث الداخلي لصفحة نواة؛ اضغط «مشاركة الشاشة الكاملة خارج التطبيق» لاختيار شاشة أو تطبيق آخر، أو افتح «نافذة عائمة خارج التطبيق» لتظل نواة معك فوق كل التطبيقات.'
              : 'متصفح الهاتف لا يسمح لصفحات الويب بتصوير شاشة التطبيقات الأخرى لأسباب أمنية في نظام الهاتف؛ يعمل الآن البث الداخلي، ويمكنك التبديل إلى «كاميرا مباشر» أو فتح «نافذة عائمة خارج التطبيق» لتظل نواة معك فوق التطبيقات (أو فتح نواة من متصفح الكمبيوتر لمشاركة الشاشة الكاملة).'
          );
        } else if (stream) {
          setIsInAppScreenMode(false);
          isInAppScreenRef.current = false;
          videoStreamRef.current = stream;
          const [videoTrack] = stream.getVideoTracks();
          const settings = videoTrack?.getSettings?.() as
            | (MediaTrackSettings & { displaySurface?: string })
            | undefined;
          const externalCapture =
            chosenSource === 'screen' &&
            (settings?.displaySurface === 'monitor' ||
              settings?.displaySurface === 'window' ||
              !settings?.displaySurface);
          setIsExternalScreenCapture(externalCapture);
          isExternalScreenRef.current = externalCapture;
          if (externalCapture) {
            setInfoNote(
              'بث الفيديو الحي للشاشة يعمل الآن حتى عند انتقالك إلى تيك توك أو أي تطبيق آخر — ولن يتوقف إلا عند ضغطك على «إيقاف البث».'
            );
          }
          if (videoTrack) {
            videoTrack.onended = () => {
              stopLiveSession();
            };
          }
          if (videoRef.current) {
            const vid = videoRef.current as HTMLVideoElement & {
              autoPictureInPicture?: boolean;
            };
            vid.srcObject = stream;
            try {
              vid.autoPictureInPicture = true;
            } catch {
              // Ignore unsupported autoPictureInPicture
            }
            await vid.play().catch(() => {});
          }
        }

        registerMediaSessionAndKeepalive(() => {
          void openFloatingPipRef.current();
        });

        if (!caps.canWebSocket) {
          activateHttpFallbackTransport();
          return;
        }

        const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const ws = new WebSocket(
          `${wsProto}//${window.location.host}/ws/live-screen`
        );
        wsRef.current = ws;

        wsConnectTimeoutRef.current = window.setTimeout(() => {
          if (statusRef.current === 'connecting') {
            activateHttpFallbackTransport(
              'تم التبديل تلقائياً لوضع البث الفيديو المستمر مع استمرار العمل في الخلفية وخارج التطبيق.'
            );
          }
        }, 5000);

        ws.onopen = () => {
          if (wsConnectTimeoutRef.current !== null) {
            window.clearTimeout(wsConnectTimeoutRef.current);
            wsConnectTimeoutRef.current = null;
          }
          const latest = propsLatestRef.current;
          ws.send(
            JSON.stringify({
              type: 'init',
              memoryEntries: latest.memoryEntries,
              crossConversationContext: latest.crossConversationContext,
              liveContext: latest.liveContext,
              artifactsContext: latest.artifactsContext,
              history: latest.recentHistory.slice(-10),
              sourceLabel: getCurrentSourceLabel(),
            })
          );
        };

        ws.onmessage = (event) => {
          try {
            const msg = JSON.parse(String(event.data)) as {
              type?: string;
              status?: string;
              message?: string;
              text?: string;
              data?: string;
            };

            if (msg.type === 'status' && msg.status === 'connected') {
              transportRef.current = 'ws';
              setTransport('ws');
              statusRef.current = 'live';
              setStatus('live');
              liveStartedAtRef.current = Date.now();
              setLiveStatusSubtitle('بث فيديو حي فوري — يعمل في الخلفية وخارج التطبيق');
              propsCallbacksRef.current.onStreamingStateChange?.(
                true,
                chosenSource
              );

              const sendFrameNow = async () => {
                const cap = await captureFrameBase64Async();
                if (cap && wsRef.current?.readyState === WebSocket.OPEN) {
                  wsRef.current.send(
                    JSON.stringify({
                      type: 'frame',
                      mimeType: cap.mimeType,
                      data: cap.data,
                    })
                  );
                }
              };

              window.setTimeout(() => {
                void sendFrameNow();
                syncFloatingPipHudFrame();
              }, 300);

              if (stopFrameIntervalRef.current) {
                stopFrameIntervalRef.current();
              }
              stopFrameIntervalRef.current = createBackgroundInterval(() => {
                void sendFrameNow();
              }, 1050);

              if (stopPipHudIntervalRef.current) {
                stopPipHudIntervalRef.current();
              }
              stopPipHudIntervalRef.current = createBackgroundInterval(() => {
                syncFloatingPipHudFrame();
              }, 33);
            } else if (msg.type === 'outputTranscript' && msg.text) {
              currentNawaBufferRef.current =
                `${currentNawaBufferRef.current} ${msg.text}`.trim();
              setLiveStatusSubtitle(currentNawaBufferRef.current.slice(-90));
              setLatestLiveReply(currentNawaBufferRef.current);
              latestLiveReplyRef.current = currentNawaBufferRef.current;
            } else if (msg.type === 'inputTranscript' && msg.text) {
              currentUserBufferRef.current =
                `${currentUserBufferRef.current} ${msg.text}`.trim();
            } else if (msg.type === 'audio' && msg.data) {
              enqueueAudioChunk(msg.data);
            } else if (msg.type === 'interrupted') {
              stopPlaybackQueue();
              currentNawaBufferRef.current = '';
            } else if (msg.type === 'turnComplete') {
              const userSpoken = currentUserBufferRef.current.trim();
              const nawaSpoken = currentNawaBufferRef.current.trim();
              currentUserBufferRef.current = '';
              currentNawaBufferRef.current = '';
              if (userSpoken) {
                propsCallbacksRef.current.onAppendLiveMessage(
                  'user',
                  userSpoken
                );
              }
              if (nawaSpoken && autoCommentRef.current) {
                propsCallbacksRef.current.onAppendLiveMessage(
                  'model',
                  nawaSpoken,
                  'proactive'
                );
                notifyBackgroundLiveReply(nawaSpoken);
              }
              setLiveStatusSubtitle('نواة تتابع البث مباشرة حتى خارج التطبيق');
            } else if (msg.type === 'error') {
              if (videoStreamRef.current || isInAppScreenRef.current) {
                activateHttpFallbackTransport();
              } else {
                setErrorMsg(msg.message || 'تعذر بدء البث المباشر.');
                setStatus('error');
              }
            } else if (msg.type === 'status' && msg.status === 'closed') {
              if (statusRef.current === 'live' && (videoStreamRef.current || isInAppScreenRef.current)) {
                activateHttpFallbackTransport();
              }
            }
          } catch {
            // Ignore malformed message
          }
        };

        ws.onerror = () => {
          if (videoStreamRef.current || isInAppScreenRef.current) {
            activateHttpFallbackTransport();
          } else {
            setErrorMsg('تعذر الاتصال بالبث المباشر على الخادم.');
            setStatus('error');
          }
        };

        ws.onclose = () => {
          if (
            shouldFallbackOnWsClose(
              statusRef.current,
              Boolean(videoStreamRef.current || isInAppScreenRef.current)
            )
          ) {
            activateHttpFallbackTransport();
          }
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err || '');
        if (msg.includes('Permission') || msg.includes('NotAllowed')) {
          setErrorMsg(
            'تم رفض إذن الكاميرا أو مشاركة الشاشة. فعّل الإذن من إعدادات المتصفح ليعمل البث الفيديو المباشر.'
          );
        } else {
          setErrorMsg(
            msg || 'تعذر تشغيل بث الفيديو المباشر على هذا المتصفح.'
          );
        }
        stopLiveSession();
      }
    },
    [
      acquireCameraStream,
      acquireDisplayStreamWithLadder,
      activateHttpFallbackTransport,
      captureFrameBase64Async,
      enqueueAudioChunk,
      ensurePlaybackAudioContext,
      getCurrentSourceLabel,
      isOnline,
      notifyBackgroundLiveReply,
      registerMediaSessionAndKeepalive,
      stopLiveSession,
      stopPlaybackQueue,
      syncFloatingPipHudFrame,
    ]
  );

  const handleFlipCamera = useCallback(async () => {
    const nextFacing: CameraFacingMode =
      cameraFacingRef.current === 'environment' ? 'user' : 'environment';
    setCameraFacing(nextFacing);
    cameraFacingRef.current = nextFacing;

    if (statusRef.current !== 'live' || sourceKindRef.current !== 'camera') {
      return;
    }

    try {
      const nextStream = await acquireCameraStream(nextFacing);
      if (videoStreamRef.current) {
        for (const t of videoStreamRef.current.getTracks()) {
          t.stop();
        }
      }
      videoStreamRef.current = nextStream;
      const [track] = nextStream.getVideoTracks();
      if (track) {
        track.onended = () => stopLiveSession();
      }
      if (videoRef.current) {
        const vid = videoRef.current as HTMLVideoElement & {
          autoPictureInPicture?: boolean;
        };
        vid.srcObject = nextStream;
        try {
          vid.autoPictureInPicture = true;
        } catch {
          // Ignore unsupported autoPictureInPicture
        }
        await vid.play().catch(() => {});
      }
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        const latest = propsLatestRef.current;
        wsRef.current.send(
          JSON.stringify({
            type: 'context_update',
            memoryEntries: latest.memoryEntries,
            crossConversationContext: latest.crossConversationContext,
            liveContext: latest.liveContext,
            artifactsContext: latest.artifactsContext,
            history: latest.recentHistory.slice(-10),
            sourceLabel: getCurrentSourceLabel(),
          })
        );
      }
    } catch {
      setErrorMsg('تعذر تبديل الكاميرا على هذا الجهاز.');
    }
  }, [acquireCameraStream, getCurrentSourceLabel, stopLiveSession]);

  // Sync active conversation history updates into running WS Live session
  useEffect(() => {
    if (status !== 'live' || transport !== 'ws') return;
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    wsRef.current.send(
      JSON.stringify({
        type: 'context_update',
        memoryEntries,
        crossConversationContext,
        liveContext,
        artifactsContext,
        history: recentHistory.slice(-10),
        sourceLabel: getCurrentSourceLabel(),
      })
    );
  }, [
    artifactsContext,
    crossConversationContext,
    getCurrentSourceLabel,
    liveContext,
    memoryEntries,
    recentHistory,
    status,
    transport,
  ]);

  const toggleMic = async () => {
    if (isMicOn) {
      stopMic();
      return;
    }
    if (status !== 'live') return;

    // HTTP Fallback Mode -> browser SpeechRecognition if available
    if (transportRef.current === 'http_fallback') {
      const SpeechRec =
        (
          window as unknown as {
            SpeechRecognition?: new () => {
              lang: string;
              continuous: boolean;
              interimResults: boolean;
              onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
              onerror: (() => void) | null;
              onend: (() => void) | null;
              start: () => void;
              stop: () => void;
            };
            webkitSpeechRecognition?: new () => {
              lang: string;
              continuous: boolean;
              interimResults: boolean;
              onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
              onerror: (() => void) | null;
              onend: (() => void) | null;
              start: () => void;
              stop: () => void;
            };
          }
        ).SpeechRecognition ||
        (
          window as unknown as {
            webkitSpeechRecognition?: new () => {
              lang: string;
              continuous: boolean;
              interimResults: boolean;
              onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
              onerror: (() => void) | null;
              onend: (() => void) | null;
              start: () => void;
              stop: () => void;
            };
          }
        ).webkitSpeechRecognition;

      if (!SpeechRec) {
        setInfoNote(
          'المتصفح في وضع التوافق العام — يمكنك الكتابة في صندوق المحادثة أدناه ونواة ترى البث معك فوراً.'
        );
        return;
      }

      try {
        const rec = new SpeechRec();
        rec.lang = 'ar-SA';
        rec.continuous = true;
        rec.interimResults = false;
        rec.onresult = async (ev) => {
          const last = ev.results[ev.results.length - 1];
          const spoken = last?.[0]?.transcript?.trim();
          if (!spoken) return;
          onAppendLiveMessage('user', spoken);
          const mediaPayload = await captureLiveVideoPayload();
          try {
            const latest = propsLatestRef.current;
            const res = await fetch('/api/live-turn', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                ...(mediaPayload || { sourceLabel: getCurrentSourceLabel() }),
                prompt: spoken,
                history: latest.recentHistory.slice(-12),
                memoryEntries: latest.memoryEntries,
                crossConversationContext: latest.crossConversationContext,
                liveContext: latest.liveContext,
                artifactsContext: latest.artifactsContext,
                isProactiveCheck: false,
              }),
            });
            if (res.ok) {
              const data = (await res.json()) as { reply?: string };
              if (data.reply?.trim()) {
                const cleanReply = data.reply.trim();
                onAppendLiveMessage('model', cleanReply, 'ai_new');
                notifyBackgroundLiveReply(cleanReply);
                if (typeof document !== 'undefined' && document.hidden) {
                  speakArabicBackground(cleanReply, isSpeakerOnRef.current);
                }
              }
            }
          } catch {
            // Ignore transient error
          }
        };
        rec.onerror = () => {
          setIsMicOn(false);
          isMicOnRef.current = false;
        };
        rec.onend = () => {
          setIsMicOn(false);
          isMicOnRef.current = false;
        };
        rec.start();
        speechRecRef.current = rec;
        setIsMicOn(true);
        isMicOnRef.current = true;
      } catch {
        setErrorMsg('تعذر تشغيل التعرف الصوتي على هذا المتصفح.');
      }
      return;
    }

    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    if (typeof navigator.mediaDevices?.getUserMedia !== 'function') {
      setErrorMsg('الميكروفون غير متاح في هذا المتصفح.');
      return;
    }

    try {
      const micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      micStreamRef.current = micStream;

      const WinAudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      const ctx = new WinAudioCtx();
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }
      micAudioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(micStream);
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      micProcessorRef.current = processor;

      processor.onaudioprocess = (ev) => {
        const ws = wsRef.current;
        if (!ws || ws.readyState !== WebSocket.OPEN) return;
        const floatData = ev.inputBuffer.getChannelData(0);
        const int16 = downsampleFloat32ToInt16(floatData, ctx.sampleRate, 16000);
        if (int16.length === 0) return;
        const b64 = uint8ToBase64(new Uint8Array(int16.buffer));
        ws.send(JSON.stringify({ type: 'audio', data: b64 }));
      };

      source.connect(processor);
      processor.connect(ctx.destination);
      setIsMicOn(true);
      isMicOnRef.current = true;
    } catch {
      setErrorMsg('تعذر تشغيل الميكروفون أو رفض المتصفح الإذن.');
      stopMic();
    }
  };

  const toggleMicRef = useRef(toggleMic);
  toggleMicRef.current = toggleMic;

  const requestBackgroundNotifications = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    try {
      const perm = await Notification.requestPermission();
      setNotifyPermission(perm);
    } catch {
      // Ignore
    }
  };

  useImperativeHandle(
    ref,
    () => ({
      startLive: async (src?: LiveVideoSource) => {
        await startLiveSession(src || sourceKindRef.current, cameraFacingRef.current);
      },
      stopLive: () => {
        stopLiveSession();
      },
      interruptSpeaking: () => {
        stopPlaybackQueue();
      },
      captureCurrentFrame: () => {
        if (statusRef.current !== 'live') return null;
        return captureFrameBase64();
      },
      notifyUserChatMessage: (text: string) => {
        if (
          statusRef.current === 'live' &&
          transportRef.current === 'ws' &&
          wsRef.current?.readyState === WebSocket.OPEN &&
          text.trim()
        ) {
          wsRef.current.send(
            JSON.stringify({
              type: 'context_update',
              memoryEntries: propsLatestRef.current.memoryEntries,
              crossConversationContext:
                propsLatestRef.current.crossConversationContext,
              liveContext: propsLatestRef.current.liveContext,
              artifactsContext: propsLatestRef.current.artifactsContext,
              history: [
                ...propsLatestRef.current.recentHistory.slice(-9),
                { role: 'user', text: text.trim() },
              ],
              sourceLabel: getCurrentSourceLabel(),
            })
          );
        }
      },
    }),
    [
      captureFrameBase64,
      getCurrentSourceLabel,
      startLiveSession,
      stopLiveSession,
      stopPlaybackQueue,
    ]
  );

  const startFloatingDrag = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      e.preventDefault();
      const startX = e.clientX;
      const startY = e.clientY;
      const origin = { ...floatingBoundsRef.current };

      const onMove = (ev: PointerEvent) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        setFloatingBounds(
          clampFloatingBounds({
            ...origin,
            x: origin.x + dx,
            y: origin.y + dy,
          })
        );
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    },
    [clampFloatingBounds]
  );

  const startFloatingResize = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      e.preventDefault();
      e.stopPropagation();
      const startX = e.clientX;
      const startY = e.clientY;
      const origin = { ...floatingBoundsRef.current };

      const onMove = (ev: PointerEvent) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        setFloatingBounds(
          clampFloatingBounds({
            ...origin,
            width: origin.width + dx,
            height: origin.height + dy,
          })
        );
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    },
    [clampFloatingBounds]
  );

  const startMiniDrag = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      e.preventDefault();
      const startX = e.clientX;
      const startY = e.clientY;
      const origin = { ...miniPosRef.current };

      const onMove = (ev: PointerEvent) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        setMiniPos(clampMiniPos({ x: origin.x + dx, y: origin.y + dy }));
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    },
    [clampMiniPos]
  );

  const applyFloatingPreset = useCallback(
    (preset: 'sm' | 'md' | 'lg') => {
      const dims =
        preset === 'sm'
          ? { width: 290, height: 245 }
          : preset === 'lg'
          ? { width: 640, height: 480 }
          : { width: 440, height: 360 };
      setFloatingBounds((prev) =>
        clampFloatingBounds({
          ...prev,
          width: dims.width,
          height: dims.height,
        })
      );
    },
    [clampFloatingBounds]
  );

  const caps = detectLiveCapabilities();

  const hiddenPipElements = (
    <>
      <canvas ref={pipCanvasRef} className="hidden" />
      <video
        ref={pipVideoRef}
        muted
        playsInline
        autoPlay
        className="pointer-events-none fixed bottom-0 right-0 h-px w-px opacity-[0.01]"
      />
    </>
  );

  if (!isOpen && status !== 'live') {
    return (
      <>
        <video ref={videoRef} muted playsInline autoPlay className="hidden" />
        <canvas ref={captureCanvasRef} className="hidden" />
        <canvas ref={appPreviewCanvasRef} className="hidden" />
        {hiddenPipElements}
      </>
    );
  }

  if (!isOpen && status === 'live') {
    return (
      <div
        data-testid="live-active-minimized-bar"
        style={{
          left: `${miniPos.x}px`,
          top: `${miniPos.y}px`,
        }}
        className="fixed z-[45] flex max-w-[calc(100vw-16px)] flex-wrap items-center justify-between gap-2 rounded-xl border border-teal-700/80 bg-slate-950/95 px-3 py-2 text-white shadow-xl backdrop-blur-md"
      >
        <video
          ref={videoRef}
          muted
          playsInline
          autoPlay
          className="pointer-events-none fixed bottom-0 right-0 h-px w-px opacity-[0.01]"
        />
        <canvas ref={captureCanvasRef} className="hidden" />
        <canvas ref={appPreviewCanvasRef} className="hidden" />
        {hiddenPipElements}
        <div
          data-testid="live-minimized-drag-handle"
          onPointerDown={startMiniDrag}
          title="اسحب لتغيير مكان شريط البث العائم"
          className="flex min-w-0 cursor-grab items-center gap-2 touch-none select-none active:cursor-grabbing"
        >
          <GripHorizontal className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
          <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-red-500 animate-pulse" />
          <span className="truncate text-xs font-semibold">
            {getCurrentSourceLabel()} — بث فيديو حي مستمر (
            {formatLiveDurationArabic(liveElapsedSec)})
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {onOpenPanel && (
            <button
              type="button"
              data-testid="live-expand-btn"
              onClick={onOpenPanel}
              className="inline-flex min-h-[28px] items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-800"
            >
              <span>عرض البث</span>
            </button>
          )}
          {caps.canPictureInPicture && (
            <button
              type="button"
              onClick={() => void openOrToggleFloatingPip()}
              className="inline-flex min-h-[28px] items-center gap-1 rounded-lg border border-teal-700 bg-slate-900 px-2 py-1 text-[11px] font-medium text-teal-200 hover:bg-teal-950"
            >
              <PictureInPicture2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{isPipOpen ? 'إغلاق العائمة' : 'نافذة خارج التطبيق'}</span>
            </button>
          )}
          <button
            type="button"
            data-testid="live-stop-btn"
            onClick={stopLiveSession}
            className="inline-flex min-h-[28px] items-center gap-1 rounded-lg bg-red-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-red-700"
          >
            <Square className="h-3 w-3" aria-hidden="true" />
            <span>إيقاف البث</span>
          </button>
        </div>
      </div>
    );
  }

  const isCompactWidth = floatingBounds.width < 340;

  return (
    <div
      data-testid="live-screen-panel"
      style={{
        left: `${floatingBounds.x}px`,
        top: `${floatingBounds.y}px`,
        width: `${floatingBounds.width}px`,
        height: `${floatingBounds.height}px`,
      }}
      className="fixed z-[45] flex flex-col overflow-hidden rounded-2xl border border-slate-700/90 bg-slate-950/95 text-white shadow-2xl backdrop-blur-md"
    >
      {/* Floating Header & Drag Handle */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-800/90 bg-slate-900/90 px-3 py-2">
        <div
          data-testid="live-floating-drag-handle"
          onPointerDown={startFloatingDrag}
          title="اسحب لتحريك نافذة البث الحي في أي مكان"
          className="flex min-w-0 flex-1 cursor-grab items-center gap-1.5 touch-none select-none active:cursor-grabbing"
        >
          <GripHorizontal className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
          <span
            className={`h-2.5 w-2.5 shrink-0 rounded-full ${
              status === 'live'
                ? 'bg-emerald-400 animate-pulse'
                : status === 'connecting'
                ? 'bg-amber-400 animate-pulse'
                : 'bg-slate-500'
            }`}
          />
          <span className="truncate text-xs font-semibold">
            {status === 'live'
              ? `${getCurrentSourceLabel()} (${formatLiveDurationArabic(liveElapsedSec)})`
              : status === 'connecting'
              ? 'جاري تشغيل البث...'
              : 'نافذة البث الفيديو الحي'}
          </span>
          {liveStatusSubtitle && status === 'live' && floatingBounds.width >= 600 && (
            <span className="truncate max-w-[160px] rounded-md bg-slate-800 px-1.5 py-0.5 text-[10px] text-teal-300">
              {liveStatusSubtitle}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {floatingBounds.width >= 480 && (
            <div className="hidden sm:flex items-center gap-0.5 rounded-lg border border-slate-700/80 bg-slate-950/70 p-0.5">
              <button
                type="button"
                data-testid="live-size-preset-sm"
                onClick={() => applyFloatingPreset('sm')}
                title="حجم صغير"
                className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
                  floatingBounds.width <= 315
                    ? 'bg-teal-700 text-white'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                صغير
              </button>
              <button
                type="button"
                data-testid="live-size-preset-md"
                onClick={() => applyFloatingPreset('md')}
                title="حجم متوسط"
                className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
                  floatingBounds.width > 315 && floatingBounds.width <= 520
                    ? 'bg-teal-700 text-white'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                عادي
              </button>
              <button
                type="button"
                data-testid="live-size-preset-lg"
                onClick={() => applyFloatingPreset('lg')}
                title="حجم كبير"
                className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
                  floatingBounds.width > 520
                    ? 'bg-teal-700 text-white'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                كبير
              </button>
            </div>
          )}

          <button
            type="button"
            data-testid="live-source-screen-btn"
            onClick={() => {
              if (status === 'live') {
                void startLiveSession('screen', cameraFacing);
              } else {
                setSourceKind('screen');
                setErrorMsg(null);
                setInfoNote(null);
              }
            }}
            title="الشاشة"
            className={`inline-flex min-h-[26px] items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
              sourceKind === 'screen'
                ? 'bg-teal-700 text-white'
                : 'border border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <MonitorPlay className="h-3.5 w-3.5" aria-hidden="true" />
            {!isCompactWidth && <span>الشاشة</span>}
          </button>

          <button
            type="button"
            data-testid="live-source-camera-btn"
            onClick={() => {
              if (status === 'live') {
                void startLiveSession('camera', cameraFacing);
              } else {
                setSourceKind('camera');
                setErrorMsg(null);
                setInfoNote(null);
              }
            }}
            title="الكاميرا"
            className={`inline-flex min-h-[26px] items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors ${
              sourceKind === 'camera'
                ? 'bg-teal-700 text-white'
                : 'border border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <Camera className="h-3.5 w-3.5" aria-hidden="true" />
            {!isCompactWidth && <span>الكاميرا</span>}
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="تصغير نافذة البث المباشر دون إيقافه"
            title={status === 'live' ? 'تصغير اللوحة مع بقاء البث نشطاً' : 'إغلاق'}
            className="shrink-0 rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Resizable Floating Content */}
      <div className="flex min-h-0 flex-1 flex-col gap-2 px-2.5 pt-2.5 pb-8 overflow-y-auto">
        {/* Flexible Viewfinder fills available floating height */}
        <div className="relative flex min-h-[120px] flex-1 w-full items-center justify-center overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
          <video
            ref={videoRef}
            muted
            playsInline
            autoPlay
            className={`h-full w-full object-contain ${
              status === 'live' && !isInAppScreenMode ? 'block' : 'hidden'
            }`}
          />
          <canvas
            ref={appPreviewCanvasRef}
            className={`h-full w-full object-contain ${
              status === 'live' && isInAppScreenMode ? 'block' : 'hidden'
            }`}
          />
          <canvas ref={captureCanvasRef} className="hidden" />
          {hiddenPipElements}
          {status !== 'live' && (
            <div className="px-4 text-center">
              <p className="text-xs font-medium text-slate-300">
                {sourceKind === 'screen'
                  ? 'نافذة عائمة لبث الشاشة داخل نواة وخارج التطبيق'
                  : 'نافذة عائمة لبث الكاميرا الحية مع نواة'}
              </p>
              <p className="mt-1 text-[10px] text-slate-400">
                اسحب الشريط العلوي للتحريك أو الزاوية لتغيير الحجم بحرية
              </p>
            </div>
          )}
        </div>

        {/* Action Buttons */}
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {status === 'live' || status === 'connecting' ? (
            <button
              type="button"
              data-testid="live-stop-btn"
              onClick={stopLiveSession}
              className="inline-flex min-h-[30px] items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1 text-xs font-semibold text-white transition-colors hover:bg-red-700 whitespace-nowrap"
            >
              {status === 'connecting' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Square className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>إيقاف البث</span>
            </button>
          ) : (
            <button
              type="button"
              data-testid="live-start-btn"
              onClick={() => void startLiveSession(sourceKind, cameraFacing)}
              className="inline-flex min-h-[30px] items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1 text-xs font-semibold text-white transition-colors hover:bg-teal-600 whitespace-nowrap"
            >
              {sourceKind === 'camera' ? (
                <Camera className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <MonitorPlay className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>
                {sourceKind === 'camera' ? 'تشغيل الكاميرا الآن' : 'بدء بث الشاشة'}
              </span>
            </button>
          )}

          {caps.canPictureInPicture && (
            <button
              type="button"
              data-testid="live-pip-btn"
              disabled={status !== 'live'}
              onClick={() => void openOrToggleFloatingPip()}
              title="عرض نافذة عائمة فوق تيك توك وباقي التطبيقات"
              className={`inline-flex min-h-[30px] items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors disabled:opacity-40 whitespace-nowrap ${
                isPipOpen
                  ? 'border-teal-400 bg-teal-800/80 text-white'
                  : 'border-teal-700/70 bg-slate-900 text-teal-200 hover:bg-teal-950'
              }`}
            >
              {isPipOpen ? (
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <PictureInPicture2 className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{isPipOpen ? 'إغلاق العائمة' : 'نافذة عائمة خارج التطبيق'}</span>
            </button>
          )}

          {sourceKind === 'camera' && (
            <button
              type="button"
              data-testid="live-flip-camera-btn"
              onClick={() => void handleFlipCamera()}
              title="قلب بين الكاميرا الأمامية والخلفية"
              className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-800 whitespace-nowrap"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{cameraFacing === 'environment' ? 'خلفية' : 'أمامية'}</span>
            </button>
          )}

          <button
            type="button"
            disabled={status !== 'live'}
            onClick={() => void toggleMic()}
            title={isMicOn ? 'كتم الميكروفون' : 'تحدث بالصوت'}
            className={`inline-flex min-h-[30px] items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium disabled:opacity-40 ${
              isMicOn
                ? 'border-emerald-500 bg-emerald-900/50 text-emerald-200'
                : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            {isMicOn ? (
              <Mic className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <MicOff className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{isMicOn ? 'صوتك مفتوح' : 'مايك'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (isSpeakerOn) stopPlaybackQueue();
              setIsSpeakerOn((p) => !p);
            }}
            title={isSpeakerOn ? 'كتم صوت نواة' : 'تشغيل صوت نواة'}
            className={`inline-flex min-h-[30px] items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium ${
              isSpeakerOn
                ? 'border-teal-700 bg-slate-900 text-teal-300'
                : 'border-slate-700 bg-slate-900 text-slate-400'
            }`}
          >
            {isSpeakerOn ? (
              <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>

          {caps.canNotifications && notifyPermission === 'default' && (
            <button
              type="button"
              data-testid="live-notify-btn"
              onClick={() => void requestBackgroundNotifications()}
              title="استلام تنبيهات ردود نواة أثناء استخدام تطبيق آخر"
              className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:bg-slate-800 whitespace-nowrap"
            >
              <Bell className="h-3.5 w-3.5" aria-hidden="true" />
              <span>تنبيهات الخلفية</span>
            </button>
          )}

          {status === 'live' &&
            sourceKind === 'screen' &&
            isInAppScreenMode &&
            caps.canDisplayMedia && (
              <button
                type="button"
                data-testid="retry-external-screen-btn"
                onClick={() => void startLiveSession('screen', cameraFacing)}
                className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-amber-500/60 bg-amber-950/60 px-2.5 py-1 text-[11px] font-medium text-amber-200 hover:bg-amber-900/70 whitespace-nowrap"
              >
                <MonitorPlay className="h-3.5 w-3.5" aria-hidden="true" />
                <span>مشاركة الشاشة الكاملة خارج التطبيق</span>
              </button>
            )}

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/70 px-2 py-1 text-[11px] text-slate-300">
            <input
              type="checkbox"
              checked={autoCommentInChat}
              onChange={(e) => setAutoCommentInChat(e.target.checked)}
              className="rounded border-slate-600 accent-teal-600"
            />
            <span>مبادرة تلقائية</span>
          </label>
        </div>

        {infoNote && !errorMsg && (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-teal-800/60 bg-teal-950/60 px-2.5 py-2 text-[11px] leading-relaxed text-teal-200">
            <span>{infoNote}</span>
            {status === 'live' && sourceKind === 'screen' && isInAppScreenMode && (
              <button
                type="button"
                onClick={() => void startLiveSession('camera', cameraFacing)}
                className="ms-auto rounded-md bg-teal-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-teal-600 whitespace-nowrap shrink-0"
              >
                تشغيل بث الكاميرا بدلاً من ذلك
              </button>
            )}
          </div>
        )}

        {errorMsg && (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-red-700/60 bg-red-950/70 px-2.5 py-1.5 text-xs text-red-200">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
            <button
              type="button"
              onClick={() => void startLiveSession('camera', cameraFacing)}
              className="rounded-md bg-teal-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-teal-600 whitespace-nowrap shrink-0"
            >
              {sourceKind === 'screen'
                ? 'تشغيل بث الكاميرا بدلاً من ذلك'
                : 'إعادة محاولة البث'}
            </button>
          </div>
        )}
      </div>

      {/* Bottom-Right Resize Grip */}
      <button
        type="button"
        data-testid="live-floating-resize-handle"
        onPointerDown={startFloatingResize}
        aria-label="تغيير حجم نافذة البث"
        title="اسحب لتكبير أو تصغير نافذة البث"
        className="absolute bottom-1 right-1 z-10 flex h-5 w-5 cursor-nwse-resize items-center justify-center rounded text-slate-400 hover:bg-slate-800 hover:text-teal-300 touch-none select-none"
      >
        <Maximize2 className="h-3 w-3 rotate-90" aria-hidden="true" />
      </button>
    </div>
  );
});

