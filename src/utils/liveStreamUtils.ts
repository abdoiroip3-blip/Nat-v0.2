export type LiveVideoSource = 'screen' | 'camera';
export type CameraFacingMode = 'environment' | 'user';
export type LiveConnectionTransport = 'ws' | 'http_fallback';

export interface LiveCapabilities {
  canDisplayMedia: boolean;
  canUserMedia: boolean;
  canWebSocket: boolean;
  canAudioContext: boolean;
  canSpeechRecognition: boolean;
  canPictureInPicture: boolean;
  canDocumentPictureInPicture: boolean;
  canWakeLock: boolean;
  canMediaSession: boolean;
  canNotifications: boolean;
  isSecureContext: boolean;
  isMobileViewportOrAgent: boolean;
}

export function detectLiveCapabilities(
  nav: {
    mediaDevices?: {
      getDisplayMedia?: unknown;
      getUserMedia?: unknown;
    };
    wakeLock?: unknown;
    mediaSession?: unknown;
    userAgent?: string;
  } | undefined = typeof navigator !== 'undefined' ? navigator : undefined,
  win: {
    WebSocket?: unknown;
    AudioContext?: unknown;
    webkitAudioContext?: unknown;
    SpeechRecognition?: unknown;
    webkitSpeechRecognition?: unknown;
    documentPictureInPicture?: { requestWindow?: unknown };
    Notification?: unknown;
    isSecureContext?: boolean;
  } | undefined = typeof window !== 'undefined' ? (window as unknown as Record<string, unknown>) : undefined,
  doc: {
    pictureInPictureEnabled?: boolean;
  } | undefined = typeof document !== 'undefined' ? document : undefined
): LiveCapabilities {
  const ua = typeof nav?.userAgent === 'string' ? nav.userAgent : '';
  const isMobileViewportOrAgent =
    /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua);

  const canDocumentPictureInPicture =
    typeof win?.documentPictureInPicture?.requestWindow === 'function';
  const hasVideoPipApi =
    doc?.pictureInPictureEnabled !== false &&
    typeof HTMLVideoElement !== 'undefined' &&
    (typeof HTMLVideoElement.prototype.requestPictureInPicture === 'function' ||
      typeof (
        HTMLVideoElement.prototype as unknown as {
          webkitSetPresentationMode?: unknown;
        }
      ).webkitSetPresentationMode === 'function');

  return {
    canDisplayMedia: typeof nav?.mediaDevices?.getDisplayMedia === 'function',
    canUserMedia: typeof nav?.mediaDevices?.getUserMedia === 'function',
    canWebSocket: typeof win?.WebSocket === 'function',
    canAudioContext:
      typeof win?.AudioContext === 'function' ||
      typeof win?.webkitAudioContext === 'function',
    canSpeechRecognition:
      typeof win?.SpeechRecognition === 'function' ||
      typeof win?.webkitSpeechRecognition === 'function',
    canPictureInPicture: canDocumentPictureInPicture || hasVideoPipApi,
    canDocumentPictureInPicture,
    canWakeLock: typeof (nav?.wakeLock as { request?: unknown } | undefined)?.request === 'function',
    canMediaSession: typeof nav?.mediaSession === 'object' && nav.mediaSession !== null,
    canNotifications: typeof win?.Notification === 'function',
    isSecureContext: win?.isSecureContext !== false,
    isMobileViewportOrAgent,
  };
}

export function buildCameraConstraintsAttempts(
  facingMode: CameraFacingMode = 'environment'
): MediaStreamConstraints[] {
  return [
    {
      video: {
        facingMode: { ideal: facingMode },
        width: { ideal: 1280 },
        height: { ideal: 720 },
        frameRate: { ideal: 24, max: 30 },
      },
      audio: false,
    },
    {
      video: {
        facingMode,
        frameRate: { ideal: 20 },
      },
      audio: false,
    },
    {
      video: true,
      audio: false,
    },
  ];
}

export function shouldRetryCameraConstraintError(error: unknown): boolean {
  if (!error) return false;
  const name =
    typeof error === 'object' && 'name' in error
      ? String((error as { name?: unknown }).name)
      : '';
  const msg = error instanceof Error ? error.message : String(error);
  return (
    name === 'OverconstrainedError' ||
    name === 'ConstraintNotSatisfiedError' ||
    name === 'NotFoundError' ||
    name === 'TypeError' ||
    msg.includes('Overconstrained') ||
    msg.includes('constraint')
  );
}

/**
 * Downsamples Float32 PCM audio from any browser/OS sample rate (e.g. 44100/48000 Hz on iOS/Android)
 * to exact 16000 Hz signed 16-bit PCM expected by Gemini Live API.
 */
export function downsampleFloat32ToInt16(
  input: Float32Array,
  inputSampleRate: number,
  targetSampleRate = 16000
): Int16Array {
  if (input.length === 0) return new Int16Array(0);
  const safeInputRate =
    Number.isFinite(inputSampleRate) && inputSampleRate > 0
      ? inputSampleRate
      : targetSampleRate;
  const safeTargetRate =
    Number.isFinite(targetSampleRate) && targetSampleRate > 0
      ? targetSampleRate
      : 16000;

  if (Math.abs(safeInputRate - safeTargetRate) < 1) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const clamped = Math.max(-1, Math.min(1, input[i]));
      out[i] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    }
    return out;
  }

  const ratio = safeInputRate / safeTargetRate;
  const outputLength = Math.max(1, Math.floor(input.length / ratio));
  const result = new Int16Array(outputLength);

  for (let i = 0; i < outputLength; i++) {
    const srcIndex = i * ratio;
    const low = Math.floor(srcIndex);
    const high = Math.min(input.length - 1, low + 1);
    const frac = srcIndex - low;
    const sample = input[low] * (1 - frac) + input[high] * frac;
    const clamped = Math.max(-1, Math.min(1, sample));
    result[i] =
      clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
  }
  return result;
}

export function computeFrameDimensions(
  srcWidth: number,
  srcHeight: number,
  maxWidth = 960
): { width: number; height: number } {
  if (
    !Number.isFinite(srcWidth) ||
    !Number.isFinite(srcHeight) ||
    srcWidth <= 0 ||
    srcHeight <= 0
  ) {
    return { width: 640, height: 360 };
  }
  const scale = Math.min(1, maxWidth / srcWidth);
  return {
    width: Math.max(160, Math.round(srcWidth * scale)),
    height: Math.max(120, Math.round(srcHeight * scale)),
  };
}

export function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToInt16Array(b64: string): Int16Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Int16Array(bytes.buffer);
}

export interface InAppScreenSnapshotMeta {
  conversationTitle: string;
  modeLabel: string;
  recentLines: Array<{ speaker: string; text: string }>;
  activePreviewTitle?: string;
}

/**
 * Pure Canvas fallback renderer for mobile browsers where getDisplayMedia is unsupported (iOS Safari, Android Chrome, WebViews).
 * Draws a crisp live representation of the current Nawa workspace, messages, and any visible preview canvas.
 */
export function renderAppScreenFallbackToCanvas(
  canvas: HTMLCanvasElement,
  meta: InAppScreenSnapshotMeta
): boolean {
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;

  const w = 960;
  const h = 540;
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;

  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, w, h);

  // Header bar
  ctx.fillStyle = '#0f766e';
  ctx.fillRect(0, 0, w, 58);

  ctx.direction = 'rtl';
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 20px system-ui, Tahoma, Arial, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(`نواة — ${meta.conversationTitle || 'محادثة نشطة'}`, w - 24, 36);

  ctx.font = '14px system-ui, Tahoma, Arial, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ccfbf1';
  ctx.fillText(
    `${meta.modeLabel} | ${new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`,
    24,
    36
  );

  // Recent conversation snippet card
  let y = 86;
  const lines = meta.recentLines.slice(-5);
  if (lines.length === 0) {
    ctx.fillStyle = '#64748b';
    ctx.textAlign = 'center';
    ctx.font = '18px system-ui, Tahoma, Arial, sans-serif';
    ctx.fillText('شاشة المحادثة الحالية مع نواة مفتوحة ومستعدة للتفاعل', w / 2, h / 2);
  } else {
    for (const item of lines) {
      const isUser = item.speaker === 'أنت';
      ctx.fillStyle = isUser ? '#0f766e' : '#ffffff';
      ctx.strokeStyle = isUser ? '#0f766e' : '#cbd5e1';
      ctx.lineWidth = 1.5;

      const boxW = Math.min(w - 80, 740);
      const boxX = isUser ? w - 32 - boxW : 32;
      ctx.beginPath();
      ctx.roundRect(boxX, y, boxW, 64, 12);
      ctx.fill();
      if (!isUser) ctx.stroke();

      ctx.fillStyle = isUser ? '#ccfbf1' : '#0f766e';
      ctx.textAlign = 'right';
      ctx.font = 'bold 13px system-ui, Tahoma, Arial, sans-serif';
      ctx.fillText(item.speaker, boxX + boxW - 14, y + 22);

      ctx.fillStyle = isUser ? '#ffffff' : '#1e293b';
      ctx.font = '15px system-ui, Tahoma, Arial, sans-serif';
      const clipped = item.text.replace(/\s+/g, ' ').slice(0, 78);
      ctx.fillText(clipped, boxX + boxW - 14, y + 46);

      y += 76;
      if (y > h - 90) break;
    }
  }

  if (meta.activePreviewTitle) {
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.roundRect(32, h - 54, w - 64, 38, 10);
    ctx.fill();
    ctx.fillStyle = '#5eead4';
    ctx.textAlign = 'right';
    ctx.font = '14px system-ui, Tahoma, Arial, sans-serif';
    ctx.fillText(`معاينة تفاعلية نشطة: ${meta.activePreviewTitle}`, w - 48, h - 30);
  }

  return true;
}

export interface ExtendedDisplayMediaConstraints extends DisplayMediaStreamOptions {
  preferCurrentTab?: boolean;
  surfaceSwitching?: 'include' | 'exclude';
  selfBrowserSurface?: 'include' | 'exclude';
  systemAudio?: 'include' | 'exclude';
}

/**
 * Configures getDisplayMedia to allow sharing the entire screen or any external app window
 * (e.g. TikTok, games, desktop apps) outside Nawa rather than restricting to the current tab.
 */
export function buildDisplayMediaConstraints(): ExtendedDisplayMediaConstraints {
  return {
    video: {
      displaySurface: 'monitor',
      frameRate: { ideal: 24, max: 30 },
      width: { ideal: 1280 },
      height: { ideal: 720 },
    } as MediaTrackConstraints & { displaySurface?: string },
    audio: false,
    preferCurrentTab: false,
    surfaceSwitching: 'include',
    selfBrowserSurface: 'include',
  };
}

/**
 * Progressive getDisplayMedia constraint ladder so Safari, Firefox, and diverse Android browsers
 * do not fail when extended Chromium-only displayMedia properties throw TypeError/OverconstrainedError.
 */
export function buildDisplayMediaConstraintsAttempts(): ExtendedDisplayMediaConstraints[] {
  return [
    buildDisplayMediaConstraints(),
    {
      video: {
        frameRate: { ideal: 24, max: 30 },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
      audio: false,
    },
    {
      video: true,
      audio: false,
    },
  ];
}

export function shouldRetryDisplayConstraintError(error: unknown): boolean {
  if (!error) return false;
  const name =
    typeof error === 'object' && 'name' in error
      ? String((error as { name?: unknown }).name)
      : '';
  const msg = error instanceof Error ? error.message : String(error);
  if (name === 'NotAllowedError' || name === 'AbortError' || name === 'SecurityError') {
    return false;
  }
  return (
    name === 'OverconstrainedError' ||
    name === 'ConstraintNotSatisfiedError' ||
    name === 'TypeError' ||
    name === 'NotReadableError' ||
    msg.includes('Overconstrained') ||
    msg.includes('constraint') ||
    msg.includes('preferCurrentTab') ||
    msg.includes('displaySurface')
  );
}

export function pickSupportedVideoRecorderMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  const candidates = [
    'video/webm;codecs=vp8',
    'video/webm;codecs=vp9',
    'video/webm',
    'video/mp4;codecs=avc1',
    'video/mp4',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return '';
}

/**
 * Captures a single live frame using ImageCapture.grabFrame() first (critical for background tabs
 * when the browser stops compositing <video> pixels) with seamless fallback to <video> drawImage.
 */
export async function grabLiveTrackFrameBase64(
  videoTrack: MediaStreamTrack | null | undefined,
  videoEl: HTMLVideoElement | null,
  canvas: HTMLCanvasElement | null,
  maxWidth = 960
): Promise<{ data: string; mimeType: string } | null> {
  if (!canvas) return null;

  const ImageCaptureCtor = (
    globalThis as unknown as {
      ImageCapture?: new (track: MediaStreamTrack) => {
        grabFrame: () => Promise<ImageBitmap>;
      };
    }
  ).ImageCapture;

  if (videoTrack && videoTrack.readyState === 'live' && typeof ImageCaptureCtor === 'function') {
    try {
      const cap = new ImageCaptureCtor(videoTrack);
      const bitmap = await cap.grabFrame();
      try {
        const dims = computeFrameDimensions(bitmap.width, bitmap.height, maxWidth);
        if (canvas.width !== dims.width) canvas.width = dims.width;
        if (canvas.height !== dims.height) canvas.height = dims.height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(bitmap, 0, 0, dims.width, dims.height);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
          const b64 = dataUrl.split(',')[1] || '';
          if (b64) {
            return { data: b64, mimeType: 'image/jpeg' };
          }
        }
      } finally {
        if (typeof bitmap.close === 'function') bitmap.close();
      }
    } catch {
      // Fall through cleanly to HTMLVideoElement drawImage
    }
  }

  if (
    !videoEl ||
    videoEl.readyState < 2 ||
    videoEl.videoWidth === 0 ||
    videoEl.videoHeight === 0
  ) {
    return null;
  }

  const dims = computeFrameDimensions(videoEl.videoWidth, videoEl.videoHeight, maxWidth);
  if (canvas.width !== dims.width) canvas.width = dims.width;
  if (canvas.height !== dims.height) canvas.height = dims.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(videoEl, 0, 0, dims.width, dims.height);
  const dataUrl = canvas.toDataURL('image/jpeg', 0.7);
  const b64 = dataUrl.split(',')[1] || '';
  return b64 ? { data: b64, mimeType: 'image/jpeg' } : null;
}

/**
 * Keeps mobile & desktop browsers (Android Chrome, iOS Safari, Edge) from throttling or suspending
 * a live session when the user switches away from Nawa to TikTok or another external app.
 */
export function createSilentKeepaliveController(): { stop: () => void } {
  let ctx: AudioContext | null = null;
  let audioEl: HTMLAudioElement | null = null;
  let osc: OscillatorNode | null = null;

  try {
    const WinAudioCtx =
      typeof window !== 'undefined'
        ? window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        : undefined;
    if (WinAudioCtx && typeof document !== 'undefined') {
      ctx = new WinAudioCtx();
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      const gain = ctx.createGain();
      gain.gain.value = 0.00015;
      osc = ctx.createOscillator();
      osc.frequency.value = 1;
      const dest = ctx.createMediaStreamDestination();
      osc.connect(gain);
      gain.connect(dest);
      osc.start();

      audioEl = document.createElement('audio');
      audioEl.srcObject = dest.stream;
      audioEl.loop = true;
      audioEl.volume = 0.01;
      audioEl.setAttribute('playsinline', 'true');
      void audioEl.play().catch(() => {});
    }
  } catch {
    // Ignore unsupported audio keepalive environments
  }

  return {
    stop: () => {
      try {
        osc?.stop();
      } catch {
        // Ignore
      }
      try {
        if (audioEl) {
          audioEl.pause();
          audioEl.srcObject = null;
        }
      } catch {
        // Ignore
      }
      if (ctx) {
        void ctx.close().catch(() => {});
      }
    },
  };
}

/**
 * Captures a continuous short live video clip (WebM/MP4) from a live MediaStream
 * so HTTP Live mode analyzes actual continuous motion rather than static snapshots.
 */
export async function recordLiveVideoSegmentBase64(
  stream: MediaStream,
  durationMs = 2400
): Promise<{ data: string; mimeType: string } | null> {
  if (typeof MediaRecorder === 'undefined') return null;
  const videoTracks = stream.getVideoTracks().filter((t) => t.readyState === 'live');
  if (videoTracks.length === 0) return null;

  const mimeType = pickSupportedVideoRecorderMimeType();
  return new Promise((resolve) => {
    let settled = false;
    const chunks: BlobPart[] = [];
    let recorder: MediaRecorder;
    try {
      recorder = mimeType
        ? new MediaRecorder(stream, {
            mimeType,
            videoBitsPerSecond: 480_000,
          })
        : new MediaRecorder(stream);
    } catch {
      resolve(null);
      return;
    }

    const safeDuration = Math.max(900, Math.min(4500, durationMs));
    let stopTimer: ReturnType<typeof setTimeout> | null = null;
    let safetyTimer: ReturnType<typeof setTimeout> | null = null;

    const finish = (out: { data: string; mimeType: string } | null) => {
      if (settled) return;
      settled = true;
      if (stopTimer !== null) globalThis.clearTimeout(stopTimer);
      if (safetyTimer !== null) globalThis.clearTimeout(safetyTimer);
      resolve(out);
    };

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        chunks.push(ev.data);
      }
    };

    recorder.onerror = () => finish(null);

    recorder.onstop = async () => {
      if (chunks.length === 0) {
        finish(null);
        return;
      }
      try {
        const blob = new Blob(chunks, {
          type: recorder.mimeType || mimeType || 'video/webm',
        });
        if (blob.size < 256 || blob.size > 7_500_000) {
          finish(null);
          return;
        }
        const buf = await blob.arrayBuffer();
        const b64 = uint8ToBase64(new Uint8Array(buf));
        finish({
          data: b64,
          mimeType: (blob.type || 'video/webm').split(';')[0],
        });
      } catch {
        finish(null);
      }
    };

    try {
      recorder.start(400);
      stopTimer = globalThis.setTimeout(() => {
        if (recorder.state === 'recording') {
          try {
            recorder.stop();
          } catch {
            finish(null);
          }
        } else {
          finish(null);
        }
      }, safeDuration);
      safetyTimer = globalThis.setTimeout(() => {
        try {
          if (recorder.state === 'recording') recorder.stop();
        } catch {
          // Ignore
        }
        finish(null);
      }, safeDuration + 1800);
    } catch {
      finish(null);
    }
  });
}

export function shouldFallbackOnWsClose(
  status: 'idle' | 'connecting' | 'live' | 'error',
  hasActiveSource: boolean
): boolean {
  return (status === 'connecting' || status === 'live') && hasActiveSource;
}

/**
 * Creates a background-resilient interval backed by a Blob Web Worker when available
 * so frame capture & HTTP Live checks do not get throttled when the user switches to external apps.
 */
export function createBackgroundInterval(
  callback: () => void,
  intervalMs: number
): () => void {
  const safeMs = Math.max(100, Math.round(intervalMs));

  if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined') {
    try {
      const workerCode = `
        const id = setInterval(() => self.postMessage('tick'), ${safeMs});
        self.onmessage = (e) => {
          if (e.data === 'stop') {
            clearInterval(id);
            self.close();
          }
        };
      `;
      const blob = new Blob([workerCode], { type: 'application/javascript' });
      const blobUrl = URL.createObjectURL(blob);
      const worker = new Worker(blobUrl);
      worker.onmessage = () => callback();
      return () => {
        try {
          worker.postMessage('stop');
          worker.terminate();
        } catch {
          // Ignore
        }
        try {
          URL.revokeObjectURL(blobUrl);
        } catch {
          // Ignore
        }
      };
    } catch {
      // Fall through to window.setInterval
    }
  }

  const timerId = globalThis.setInterval(callback, safeMs);
  return () => {
    globalThis.clearInterval(timerId);
  };
}

export function wrapArabicLines(
  text: string,
  maxCharsPerLine = 30,
  maxLines = 4
): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return [];

  const words = normalized.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxCharsPerLine) {
      current = candidate;
    } else {
      if (current) {
        lines.push(current);
        if (lines.length >= maxLines) {
          lines[maxLines - 1] = `${lines[maxLines - 1].slice(0, Math.max(0, maxCharsPerLine - 1))}…`;
          return lines;
        }
        current = word.slice(0, maxCharsPerLine);
      } else {
        lines.push(word.slice(0, maxCharsPerLine));
        if (lines.length >= maxLines) {
          lines[maxLines - 1] = `${lines[maxLines - 1].slice(0, Math.max(0, maxCharsPerLine - 1))}…`;
          return lines;
        }
        current = '';
      }
    }
  }

  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines.slice(0, maxLines);
}

export function formatLiveDurationArabic(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export interface FloatingPipHudState {
  sourceLabel: string;
  elapsedSeconds: number;
  latestReply: string;
  isMicOn: boolean;
  isExternalScreen: boolean;
  previewSource?: HTMLVideoElement | HTMLCanvasElement | null;
}

/**
 * Renders the TikTok-Live-style compact floating HUD frame onto a PiP canvas
 * so OS Picture-in-Picture displays live preview + Nawa replies above all external apps.
 */
export function renderFloatingPipHudToCanvas(
  canvas: HTMLCanvasElement,
  state: FloatingPipHudState
): boolean {
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;

  const w = 520;
  const h = 300;
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;

  // Deep slate card
  ctx.fillStyle = '#090d16';
  ctx.fillRect(0, 0, w, h);

  // Top live header bar
  ctx.fillStyle = '#111827';
  ctx.fillRect(0, 0, w, 46);

  ctx.direction = 'rtl';
  // Live badge dot
  ctx.fillStyle = '#10b981';
  ctx.beginPath();
  ctx.arc(w - 22, 23, 6, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 16px system-ui, Tahoma, Arial, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(
    state.isExternalScreen
      ? 'نواة مباشر • عرض الشاشة خارج التطبيق'
      : `نواة مباشر • ${state.sourceLabel}`,
    w - 36,
    29
  );

  // Elapsed timer badge
  ctx.fillStyle = '#0f766e';
  ctx.beginPath();
  ctx.roundRect(14, 10, 74, 26, 8);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 13px monospace';
  ctx.textAlign = 'center';
  ctx.fillText(formatLiveDurationArabic(state.elapsedSeconds), 51, 28);

  // Live preview thumbnail on left half
  const thumbX = 14;
  const thumbY = 60;
  const thumbW = 216;
  const thumbH = 186;
  ctx.fillStyle = '#1e293b';
  ctx.beginPath();
  ctx.roundRect(thumbX, thumbY, thumbW, thumbH, 12);
  ctx.fill();

  if (state.previewSource) {
    try {
      const isVideoReady =
        'videoWidth' in state.previewSource
          ? state.previewSource.readyState >= 2 && state.previewSource.videoWidth > 0
          : state.previewSource.width > 0 && state.previewSource.height > 0;
      if (isVideoReady) {
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(thumbX, thumbY, thumbW, thumbH, 12);
        ctx.clip();
        ctx.drawImage(state.previewSource, thumbX, thumbY, thumbW, thumbH);
        ctx.restore();
      }
    } catch {
      // Ignore transient draw error
    }
  }

  ctx.strokeStyle = '#14b8a6';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(thumbX, thumbY, thumbW, thumbH, 12);
  ctx.stroke();

  // Nawa live commentary card on right half
  const cardX = 244;
  const cardY = 60;
  const cardW = w - cardX - 14;
  const cardH = 186;
  ctx.fillStyle = '#131c2e';
  ctx.beginPath();
  ctx.roundRect(cardX, cardY, cardW, cardH, 12);
  ctx.fill();
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = '#5eead4';
  ctx.textAlign = 'right';
  ctx.font = 'bold 14px system-ui, Tahoma, Arial, sans-serif';
  ctx.fillText('تعليق نواة اللحظي:', cardX + cardW - 14, cardY + 28);

  const lines = wrapArabicLines(
    state.latestReply || 'البث يعمل الآن فوق التطبيقات — تنقّل بحرية ونواة تتابع معك.',
    27,
    5
  );
  ctx.fillStyle = '#f1f5f9';
  ctx.font = '15px system-ui, Tahoma, Arial, sans-serif';
  let lineY = cardY + 58;
  for (const line of lines) {
    ctx.fillText(line, cardX + cardW - 14, lineY);
    lineY += 26;
  }

  // Footer strip
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, h - 40, w, 40);
  ctx.fillStyle = state.isMicOn ? '#34d399' : '#94a3b8';
  ctx.font = '13px system-ui, Tahoma, Arial, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(
    state.isMicOn ? 'الميكروفون مفتوح — تحدّث مباشرة' : 'الوضع الصوتي نشط مع البث المستمر',
    w - 16,
    h - 15
  );

  return true;
}

export function speakArabicBackground(text: string, enabled: boolean): void {
  if (!enabled || !text.trim()) return;
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text.trim().slice(0, 320));
    utter.lang = 'ar-SA';
    utter.rate = 1.04;
    window.speechSynthesis.speak(utter);
  } catch {
    // Ignore unsupported SpeechSynthesis
  }
}

