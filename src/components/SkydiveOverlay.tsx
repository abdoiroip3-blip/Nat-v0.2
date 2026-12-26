import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  ExternalLink,
  GripHorizontal,
  Loader2,
  Mic,
  MicOff,
  Minimize2,
  Send,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  buildSkydiveModeLabel,
  clampSkydivePosition,
  cleanSkydiveSpokenText,
  detectSkydiveCapabilities,
  getInitialSkydivePosition,
  isAndroidDevice,
  isNawaAndroidApp,
  type SkydivePosition,
} from '../utils/skydive';

interface SkydiveOverlayProps {
  isOpen: boolean;
  onClose: () => void;
  onSendCommand: (text: string) => void;
  onStopThinking: () => void;
  isBusy: boolean;
  latestReply: string;
  latestUserText?: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  [index: number]: { transcript: string };
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export function SkydiveOverlay({
  isOpen,
  onClose,
  onSendCommand,
  onStopThinking,
  isBusy,
  latestReply,
  latestUserText,
}: SkydiveOverlayProps) {
  const [caps] = useState(() => detectSkydiveCapabilities());
  const [minimized, setMinimized] = useState(false);
  const [inputText, setInputText] = useState('');
  const [isListening, setIsListening] = useState(false);
  const [voiceDraft, setVoiceDraft] = useState('');
  const [speakerOn, setSpeakerOn] = useState(true);
  const [isPipActive, setIsPipActive] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const [pos, setPos] = useState<SkydivePosition>(() =>
    typeof window !== 'undefined'
      ? getInitialSkydivePosition(window.innerWidth, window.innerHeight, false)
      : { x: 16, y: 120 }
  );

  const panelRef = useRef<HTMLDivElement | null>(null);
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const pipWinRef = useRef<Window | null>(null);
  const pipReplyRef = useRef<HTMLElement | null>(null);
  const lastSpokenRef = useRef<string>('');
  const dragStateRef = useRef<{
    id: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);
  const bubbleDraggedRef = useRef(false);

  // Stop voice mic and close PiP cleanly on unmount / close
  const stopListening = useCallback(() => {
    try {
      recRef.current?.stop();
    } catch {
      /* ignore */
    }
    recRef.current = null;
    setIsListening(false);
    setVoiceDraft('');
  }, []);

  const closePipWindow = useCallback(() => {
    try {
      pipWinRef.current?.close();
    } catch {
      /* ignore */
    }
    pipWinRef.current = null;
    pipReplyRef.current = null;
    setIsPipActive(false);
  }, []);

  useEffect(() => {
    if (!isOpen) {
      stopListening();
      closePipWindow();
      return;
    }
    // Reset position inside current viewport when opened
    if (typeof window !== 'undefined') {
      setPos(getInitialSkydivePosition(window.innerWidth, window.innerHeight, false));
      setMinimized(false);
      // Native Android APK: launch real system-level floating overlay over other apps & exit Nawa!
      if (window.NawaAndroid?.launchSkydiveOverlay) {
        const granted = window.NawaAndroid.isOverlayPermissionGranted?.() ?? true;
        if (!granted && window.NawaAndroid.openOverlayPermissionSettings) {
          setStatusNote('اسمح بصلاحية «الظهور فوق التطبيقات الأخرى» لتظهر القائمة خارج نواة.');
          window.NawaAndroid.openOverlayPermissionSettings();
        } else {
          window.NawaAndroid.launchSkydiveOverlay();
          setStatusNote('تم تشغيل القائمة العائمة خارج التطبيق — ستبقى فوق أي تطبيق تفتحه.');
        }
      } else if (isNawaAndroidApp()) {
        window.location.href = 'nawa://skydive/start';
        setStatusNote('تم تشغيل القائمة العائمة خارج التطبيق — ستبقى فوق أي تطبيق تفتحه.');
      } else {
        setStatusNote(null);
      }
    }
  }, [isOpen, closePipWindow, stopListening]);

  // Keep panel inside viewport on resize
  useEffect(() => {
    if (!isOpen) return;
    const onResize = () => {
      const rect = panelRef.current?.getBoundingClientRect();
      const w = rect?.width ?? (minimized ? 132 : 340);
      const h = rect?.height ?? (minimized ? 48 : 380);
      setPos((prev) => clampSkydivePosition(prev, window.innerWidth, window.innerHeight, w, h));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [isOpen, minimized]);

  // Speak latest Nawa reply out loud when speaker is enabled
  useEffect(() => {
    if (!isOpen || !speakerOn || !latestReply || typeof window === 'undefined') return;
    const clean = cleanSkydiveSpokenText(latestReply);
    if (!clean || clean === lastSpokenRef.current) return;
    lastSpokenRef.current = clean;
    if (pipReplyRef.current) {
      pipReplyRef.current.textContent = clean;
    }
    try {
      if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(clean);
        utter.lang = 'ar-SA';
        utter.rate = 1.05;
        window.speechSynthesis.speak(utter);
      }
    } catch {
      /* ignore speech synth failure */
    }
  }, [isOpen, latestReply, speakerOn]);

  // Update PiP reply text even if speaker is off
  useEffect(() => {
    if (pipReplyRef.current && latestReply) {
      pipReplyRef.current.textContent = cleanSkydiveSpokenText(latestReply);
    }
  }, [latestReply]);

  const handleToggleMic = useCallback(() => {
    if (isListening) {
      stopListening();
      return;
    }
    if (typeof window === 'undefined') return;
    const win = window as unknown as Record<string, new () => SpeechRecognitionLike>;
    const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Ctor) {
      setStatusNote('التعرّف الصوتي غير متاح في هذا المتصفح؛ يمكنك الكتابة هنا مباشرة.');
      return;
    }
    try {
      const rec = new Ctor();
      rec.lang = 'ar-SA';
      rec.continuous = false;
      rec.interimResults = true;
      let finalCaptured = '';
      rec.onresult = (ev) => {
        let interim = '';
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          const item = ev.results[i];
          const text = item?.[0]?.transcript ?? '';
          if (item.isFinal) {
            finalCaptured += `${text} `;
          } else {
            interim += text;
          }
        }
        setVoiceDraft((finalCaptured + interim).trim());
      };
      rec.onerror = () => {
        setIsListening(false);
        setStatusNote('تعذر سماع الصوت؛ تأكد من إذن الميكروفون أو اكتب أمرك.');
      };
      rec.onend = () => {
        setIsListening(false);
        const ready = finalCaptured.trim();
        setVoiceDraft('');
        if (ready) {
          onSendCommand(ready);
        }
      };
      recRef.current = rec;
      setStatusNote(null);
      setIsListening(true);
      rec.start();
    } catch {
      setIsListening(false);
      setStatusNote('تعذر تشغيل الميكروفون حالياً.');
    }
  }, [isListening, onSendCommand, stopListening]);

  const handleSubmit = useCallback(
    (e?: React.FormEvent) => {
      e?.preventDefault();
      const cmd = inputText.trim();
      if (!cmd) return;
      setInputText('');
      onSendCommand(cmd);
    },
    [inputText, onSendCommand]
  );

  // Real pop-out always-on-top window: native Android overlay first, then Document Picture-in-Picture
  const handlePopOutWindow = useCallback(async () => {
    if (window.NawaAndroid?.launchSkydiveOverlay) {
      const granted = window.NawaAndroid.isOverlayPermissionGranted?.() ?? true;
      if (!granted && window.NawaAndroid.openOverlayPermissionSettings) {
        setStatusNote(
          'اسمح بصلاحية «الظهور فوق التطبيقات الأخرى» لنواة، ثم اضغط هنا لتخرج القائمة فوق كل التطبيقات.'
        );
        window.NawaAndroid.openOverlayPermissionSettings();
        return;
      }
      const launched = window.NawaAndroid.launchSkydiveOverlay();
      if (launched === false) {
        setStatusNote(
          'اسمح بصلاحية «الظهور فوق التطبيقات الأخرى» أولاً ثم اضغط هنا مجدداً.'
        );
      } else {
        setStatusNote('تم تشغيل القائمة العائمة فوق كل التطبيقات.');
      }
      return;
    }
    if (isNawaAndroidApp()) {
      window.location.href = 'nawa://skydive/start';
      setStatusNote('تم تشغيل القائمة العائمة فوق كل التطبيقات.');
      return;
    }
    if (isPipActive) {
      closePipWindow();
      return;
    }
    if (!window.documentPictureInPicture?.requestWindow) {
      setStatusNote(
        isAndroidDevice()
          ? 'هذا المتصفح لا يسمح بالنوافذ العائمة خارج التطبيق؛ اضغط الزر أدناه لتشغيل القائمة فوق كل التطبيقات عبر تطبيق أندرويد نواة.'
          : 'متصفحك لا يدعم النوافذ العائمة خارج المتصفح؛ استخدم تطبيق أندرويد نواة لتخرج القائمة فوق كل التطبيقات.'
      );
      return;
    }
    try {
      const pipWin = await window.documentPictureInPicture.requestWindow({
        width: 340,
        height: 290,
      });
      pipWinRef.current = pipWin;
      pipWin.document.documentElement.dir = 'rtl';
      pipWin.document.documentElement.lang = 'ar';
      const body = pipWin.document.body;
      body.style.cssText =
        'margin:0;padding:12px;background:#0f172a;color:#f8fafc;font-family:system-ui,-apple-system,sans-serif;display:flex;flex-direction:column;gap:8px;height:100vh;box-sizing:border-box;';

      const header = pipWin.document.createElement('div');
      header.style.cssText = 'display:flex;align-items:center;justify-content:space-between;font-weight:700;font-size:14px;';
      header.textContent = 'نواة · سكاي دايف';

      const replyBox = pipWin.document.createElement('div');
      replyBox.style.cssText =
        'flex:1;overflow-y:auto;background:#1e293b;border-radius:12px;padding:10px;font-size:13px;line-height:1.5;color:#e2e8f0;';
      replyBox.textContent = latestReply
        ? cleanSkydiveSpokenText(latestReply)
        : 'أنا معك فوق شاشتك — اكتب أو اضغط الميكروفون وقل لي ماذا أفعل.';
      pipReplyRef.current = replyBox;

      const form = pipWin.document.createElement('form');
      form.style.cssText = 'display:flex;gap:6px;';
      const input = pipWin.document.createElement('input');
      input.type = 'text';
      input.placeholder = 'قل لنواة ماذا تفعل...';
      input.style.cssText =
        'flex:1;min-width:0;border-radius:10px;border:1px solid #334155;background:#0b1220;color:#fff;padding:8px 10px;font-size:12px;';
      const sendBtn = pipWin.document.createElement('button');
      sendBtn.type = 'submit';
      sendBtn.textContent = 'إرسال';
      sendBtn.style.cssText =
        'border:0;border-radius:10px;background:#0f766e;color:#fff;padding:8px 12px;font-size:12px;font-weight:600;cursor:pointer;';
      form.appendChild(input);
      form.appendChild(sendBtn);
      form.onsubmit = (ev: Event) => {
        ev.preventDefault();
        const val = input.value.trim();
        if (!val) return;
        input.value = '';
        onSendCommand(val);
      };

      const actions = pipWin.document.createElement('div');
      actions.style.cssText = 'display:flex;gap:6px;';
      const micBtn = pipWin.document.createElement('button');
      micBtn.type = 'button';
      micBtn.textContent = 'ميكروفون';
      micBtn.style.cssText =
        'flex:1;border:1px solid #334155;border-radius:10px;background:#1e293b;color:#fff;padding:7px;font-size:12px;cursor:pointer;';
      micBtn.onclick = () => handleToggleMic();
      const returnBtn = pipWin.document.createElement('button');
      returnBtn.type = 'button';
      returnBtn.textContent = 'العودة لنواة';
      returnBtn.style.cssText =
        'flex:1;border:1px solid #334155;border-radius:10px;background:#1e293b;color:#cbd5e1;padding:7px;font-size:12px;cursor:pointer;';
      returnBtn.onclick = () => {
        try {
          window.focus();
        } catch {
          /* ignore */
        }
      };
      actions.appendChild(micBtn);
      actions.appendChild(returnBtn);

      body.appendChild(header);
      body.appendChild(replyBox);
      body.appendChild(form);
      body.appendChild(actions);

      pipWin.addEventListener('pagehide', () => {
        pipWinRef.current = null;
        pipReplyRef.current = null;
        setIsPipActive(false);
      });
      setIsPipActive(true);
      setStatusNote('تم فتح نافذة عائمة مستقلة — يمكنك الآن التنقل بحرية.');
    } catch {
      setStatusNote('تعذر فتح النافذة العائمة الخارجية في هذا المتصفح.');
    }
  }, [closePipWindow, handleToggleMic, isPipActive, latestReply, onSendCommand]);

  const handleDragPointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (
      e.currentTarget.tagName !== 'BUTTON' &&
      e.target instanceof Element &&
      e.target.closest('button, input, textarea, select, a')
    ) {
      return;
    }
    bubbleDraggedRef.current = false;
    dragStateRef.current = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origX: pos.x,
      origY: pos.y,
      moved: false,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };

  const handleDragPointerMove = (e: ReactPointerEvent<HTMLElement>) => {
    const d = dragStateRef.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (!d.moved && Math.hypot(dx, dy) < 5) return;
    d.moved = true;
    bubbleDraggedRef.current = true;
    const rect = panelRef.current?.getBoundingClientRect();
    const w = rect?.width ?? (minimized ? 132 : 340);
    const h = rect?.height ?? (minimized ? 48 : 380);
    setPos(
      clampSkydivePosition(
        { x: d.origX + dx, y: d.origY + dy },
        window.innerWidth,
        window.innerHeight,
        w,
        h
      )
    );
  };

  const handleDragPointerUp = (e: ReactPointerEvent<HTMLElement>) => {
    const d = dragStateRef.current;
    if (!d || d.id !== e.pointerId) return;
    dragStateRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };

  if (!isOpen) return null;

  if (minimized) {
    return (
      <div
        ref={panelRef}
        data-testid="skydive-bubble"
        style={{ position: 'fixed', left: pos.x, top: pos.y, zIndex: 70 }}
        className="flex items-center gap-1 rounded-full border border-teal-500/40 bg-slate-900/95 p-1.5 text-white shadow-2xl backdrop-blur-md"
      >
        <button
          type="button"
          onPointerDown={handleDragPointerDown}
          onPointerMove={handleDragPointerMove}
          onPointerUp={handleDragPointerUp}
          onClick={() => {
            if (!bubbleDraggedRef.current) setMinimized(false);
            bubbleDraggedRef.current = false;
          }}
          className="inline-flex h-9 items-center gap-2 rounded-full bg-teal-700 px-3 text-xs font-semibold text-white touch-none"
          aria-label="فتح قائمة نواة العائمة"
        >
          <GripHorizontal className="h-3.5 w-3.5 opacity-80" aria-hidden="true" />
          <span>نواة</span>
        </button>
        <button
          type="button"
          onClick={handleToggleMic}
          aria-label={isListening ? 'إيقاف الميكروفون' : 'التحدث مع نواة'}
          className={`inline-flex h-9 w-9 items-center justify-center rounded-full ${
            isListening ? 'bg-rose-600 text-white' : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
          }`}
        >
          {isListening ? <MicOff className="h-4 w-4" aria-hidden="true" /> : <Mic className="h-4 w-4" aria-hidden="true" />}
        </button>
      </div>
    );
  }

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-label="قائمة نواة العائمة (سكاي دايف)"
      data-testid="skydive-overlay"
      style={{ position: 'fixed', left: pos.x, top: pos.y, zIndex: 70 }}
      className="flex w-[min(360px,calc(100vw-20px))] flex-col overflow-hidden rounded-2xl border border-slate-700/80 bg-slate-900/95 text-slate-100 shadow-2xl backdrop-blur-xl"
    >
      {/* Draggable Top Bar */}
      <div
        onPointerDown={handleDragPointerDown}
        onPointerMove={handleDragPointerMove}
        onPointerUp={handleDragPointerUp}
        className="flex cursor-grab items-center justify-between gap-2 border-b border-slate-800 px-3 py-2.5 touch-none active:cursor-grabbing"
      >
        <div className="flex min-w-0 items-center gap-2">
          <GripHorizontal className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
          <div className="min-w-0">
            <p className="truncate text-xs font-bold text-white">نواة · سكاي دايف</p>
            <p className="truncate text-[10px] text-slate-400">{buildSkydiveModeLabel(caps)}</p>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setSpeakerOn((p) => !p)}
            aria-label={speakerOn ? 'كتم الصوت' : 'تفعيل صوت نواة'}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-300 hover:bg-slate-800"
          >
            {speakerOn ? <Volume2 className="h-4 w-4" aria-hidden="true" /> : <VolumeX className="h-4 w-4" aria-hidden="true" />}
          </button>
          <button
            type="button"
            onClick={() => setMinimized(true)}
            aria-label="تصغير إلى فقاعة عائمة"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-300 hover:bg-slate-800"
          >
            <Minimize2 className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق سكاي دايف"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-300 hover:bg-rose-600/20 hover:text-rose-300"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Quick Action Row */}
      <div className="flex items-center gap-1.5 border-b border-slate-800/80 px-3 py-2">
        <button
          type="button"
          onClick={() => void handlePopOutWindow()}
          className="inline-flex min-h-[34px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 text-[11px] font-medium text-slate-100 hover:bg-slate-700 whitespace-nowrap"
        >
          <ExternalLink className="h-3.5 w-3.5 text-teal-400 shrink-0" aria-hidden="true" />
          <span>
            {caps.hasAndroidOverlayBridge
              ? 'إخراج فوق التطبيقات'
              : isPipActive
                ? 'إغلاق النافذة'
                : 'إخراج كنافذة'}
          </span>
        </button>
      </div>

      {/* Conversation Preview */}
      <div className="max-h-48 min-h-[96px] space-y-2 overflow-y-auto px-3 py-2.5 text-xs leading-relaxed">
        {statusNote && (
          <div className="space-y-2 rounded-lg bg-teal-900/50 px-2.5 py-2 text-[11px] text-teal-200">
            <p>{statusNote}</p>
            {isAndroidDevice() && !caps.hasAndroidOverlayBridge && (
              <a
                href="nawa://skydive/start"
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-teal-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-teal-500"
              >
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                <span>فتح القائمة العائمة في تطبيق نواة</span>
              </a>
            )}
          </div>
        )}
        {latestUserText && (
          <div className="rounded-xl bg-teal-700/30 px-2.5 py-1.5 text-teal-100">
            {latestUserText}
          </div>
        )}
        {isBusy ? (
          <div className="flex items-center gap-2 text-slate-300">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-teal-400" aria-hidden="true" />
            <span>نواة تفكّر وتنفذ طلبك...</span>
          </div>
        ) : latestReply ? (
          <div className="rounded-xl bg-slate-800/90 px-2.5 py-2 text-slate-100 whitespace-pre-wrap">
            {latestReply.replace(/\[\[SPLIT_MSG\]\]/g, '\n').slice(0, 420)}
          </div>
        ) : (
          <p className="text-slate-400">
            اسحب هذه القائمة لأي مكان في الشاشة، واضغط الميكروفون أو اكتب لتخبر نواة بما تريده فوراً.
          </p>
        )}
        {voiceDraft && (
          <p className="rounded-lg border border-rose-500/40 bg-rose-950/50 px-2.5 py-1.5 text-rose-100">
            أسمعك: {voiceDraft}
          </p>
        )}
      </div>

      {/* Voice + Text Command Composer */}
      <form
        onSubmit={handleSubmit}
        className="flex items-center gap-1.5 border-t border-slate-800 p-2.5"
      >
        <button
          type="button"
          onClick={handleToggleMic}
          aria-label={isListening ? 'إيقاف الاستماع' : 'التحدث بالصوت مع نواة'}
          className={`inline-flex h-10 w-10 items-center justify-center rounded-xl transition-colors shrink-0 ${
            isListening
              ? 'bg-rose-600 text-white'
              : 'bg-slate-800 text-teal-300 hover:bg-slate-700'
          }`}
        >
          {isListening ? (
            <MicOff className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Mic className="h-4 w-4" aria-hidden="true" />
          )}
        </button>

        <input
          type="text"
          value={inputText}
          onChange={(e) => setInputText(e.target.value)}
          placeholder="قل لنواة ماذا تفعل..."
          aria-label="أمر لنواة في وضع سكاي دايف"
          className="h-10 min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 text-xs text-white placeholder:text-slate-500 focus:border-teal-500 focus:outline-none"
        />

        {isBusy ? (
          <button
            type="button"
            onClick={onStopThinking}
            aria-label="إيقاف"
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-rose-600 text-white hover:bg-rose-700 shrink-0"
          >
            <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
          </button>
        ) : (
          <button
            type="submit"
            disabled={!inputText.trim()}
            aria-label="إرسال الأمر لنواة"
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-teal-700 text-white hover:bg-teal-600 disabled:opacity-40 shrink-0"
          >
            <Send className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </form>
    </div>
  );
}
