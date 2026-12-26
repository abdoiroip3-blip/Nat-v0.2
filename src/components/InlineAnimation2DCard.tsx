import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Download,
  FileCode2,
  Maximize2,
  Pause,
  Play,
  Repeat,
  RotateCcw,
} from 'lucide-react';
import {
  exportAnimation2DToHtml,
  getCanvasDimensionsForAspect,
  renderAnimation2DFrame,
  type Animation2DScene,
} from '../utils/animation2d';

interface InlineAnimation2DCardProps {
  scene: Animation2DScene;
  onOpenStudio?: (scene: Animation2DScene) => void;
  compact?: boolean;
  autoPlay?: boolean;
}

export function InlineAnimation2DCard({
  scene,
  onOpenStudio,
  compact = true,
  autoPlay = true,
}: InlineAnimation2DCardProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(autoPlay);
  const [isLooping, setIsLooping] = useState(scene.loop);
  const [speed, setSpeed] = useState<number>(1);
  const [currentTime, setCurrentTime] = useState(0);
  const [isExporting, setIsExporting] = useState(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);

  const timeRef = useRef(0);
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;
  const isLoopingRef = useRef(isLooping);
  isLoopingRef.current = isLooping;
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const sceneRef = useRef(scene);
  sceneRef.current = scene;

  const dims = getCanvasDimensionsForAspect(scene.aspectRatio);

  // Reset time when a new scene loads
  useEffect(() => {
    timeRef.current = 0;
    setCurrentTime(0);
    setIsLooping(scene.loop);
    setIsPlaying(autoPlay);
  }, [scene.id, scene.loop, autoPlay]);

  // Smooth 60fps canvas animation loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let lastTs = performance.now();
    let lastUiUpdate = 0;

    const drawCurrent = (t: number) => {
      renderAnimation2DFrame(
        ctx,
        { ...sceneRef.current, loop: isLoopingRef.current },
        t,
        canvas.width,
        canvas.height
      );
    };

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;
      if (isPlayingRef.current) {
        const dur = Math.max(0.5, sceneRef.current.durationSec);
        let next = timeRef.current + dt * speedRef.current;
        if (next >= dur) {
          if (isLoopingRef.current) {
            next = next % dur;
          } else {
            next = dur;
            isPlayingRef.current = false;
            setIsPlaying(false);
          }
        }
        timeRef.current = next;
        if (now - lastUiUpdate > 90) {
          lastUiUpdate = now;
          setCurrentTime(next);
        }
      }
      drawCurrent(timeRef.current);
      rafId = window.requestAnimationFrame(tick);
    };

    drawCurrent(timeRef.current);
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [scene.id, dims.width, dims.height]);

  const handleTogglePlay = useCallback(() => {
    setIsPlaying((prev) => {
      if (!prev && timeRef.current >= scene.durationSec - 0.05) {
        timeRef.current = 0;
        setCurrentTime(0);
      }
      return !prev;
    });
  }, [scene.durationSec]);

  const handleReplay = useCallback(() => {
    timeRef.current = 0;
    setCurrentTime(0);
    setIsPlaying(true);
  }, []);

  const handleScrub = useCallback((nextVal: number) => {
    timeRef.current = nextVal;
    setCurrentTime(nextVal);
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (canvas && ctx) {
      renderAnimation2DFrame(
        ctx,
        { ...sceneRef.current, loop: isLoopingRef.current },
        nextVal,
        canvas.width,
        canvas.height
      );
    }
  }, []);

  const handleDownloadHtml = useCallback(() => {
    const html = exportAnimation2DToHtml({ ...scene, loop: isLooping });
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(scene.title || 'nawa-animation').replace(/[^\w\u0600-\u06FF-]+/g, '_')}.html`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setExportStatus('تم حفظ ملف الرسوم المتحركة (.html)');
    window.setTimeout(() => setExportStatus(null), 2600);
  }, [scene, isLooping]);

  const handleExportVideo = useCallback(async () => {
    const canvas = canvasRef.current;
    if (!canvas || typeof MediaRecorder === 'undefined' || !('captureStream' in canvas)) {
      handleDownloadHtml();
      return;
    }
    setIsExporting(true);
    setExportStatus('جاري تسجيل الفيديو الملون...');
    const wasPlaying = isPlayingRef.current;
    const prevSpeed = speedRef.current;
    try {
      const stream = canvas.captureStream(30);
      const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
        ? 'video/webm;codecs=vp9'
        : 'video/webm';
      const recorder = new MediaRecorder(stream, { mimeType });
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };

      const done = new Promise<void>((resolve) => {
        recorder.onstop = () => resolve();
      });

      timeRef.current = 0;
      speedRef.current = 1;
      isPlayingRef.current = true;
      setIsPlaying(true);
      recorder.start();

      const durationMs = Math.min(20000, Math.max(1500, scene.durationSec * 1000));
      await new Promise((r) => window.setTimeout(r, durationMs));
      recorder.stop();
      await done;

      const blob = new Blob(chunks, { type: mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(scene.title || 'nawa-animation').replace(/[^\w\u0600-\u06FF-]+/g, '_')}.webm`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      setExportStatus('تم تصدير الفيديو (.webm) بنجاح');
    } catch {
      setExportStatus('تعذر تصدير الفيديو؛ يمكنك تنزيل ملف HTML المتحرك.');
    } finally {
      speedRef.current = prevSpeed;
      isPlayingRef.current = wasPlaying;
      setIsPlaying(wasPlaying);
      setIsExporting(false);
      window.setTimeout(() => setExportStatus(null), 3000);
    }
  }, [scene.durationSec, scene.title, handleDownloadHtml]);

  const cycleSpeed = useCallback(() => {
    setSpeed((prev) => (prev === 0.5 ? 1 : prev === 1 ? 1.5 : prev === 1.5 ? 2 : 0.5));
  }, []);

  return (
    <div
      data-testid="animation-2d-card"
      data-nawa-el="animation-2d-card"
      className={`overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm ${
        compact ? 'mt-3 max-w-full' : 'w-full'
      }`}
    >
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-3 py-2">
        <div className="min-w-0">
          <p className="truncate text-xs font-semibold text-slate-900">
            {scene.title}
          </p>
          <p className="text-[11px] text-slate-500 tabular-nums">
            رسوم متحركة ثنائية الأبعاد · {scene.durationSec} ثانية · {scene.layers.length} عنصر
          </p>
        </div>
        {onOpenStudio && compact && (
          <button
            type="button"
            onClick={() => onOpenStudio(scene)}
            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:border-teal-700/40 hover:bg-teal-50 hover:text-teal-800 whitespace-nowrap shrink-0"
          >
            <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>فتح بالاستوديو</span>
          </button>
        )}
      </div>

      <div className="bg-slate-900 p-2">
        <canvas
          ref={canvasRef}
          width={dims.width}
          height={dims.height}
          data-testid="animation-2d-canvas"
          className={`mx-auto block rounded-xl bg-slate-900 ${
            scene.aspectRatio === '9:16'
              ? 'max-h-[360px] w-auto'
              : 'h-auto max-h-[380px] w-full object-contain'
          }`}
        />
      </div>

      <div className="space-y-2 border-t border-slate-100 px-3 py-2.5">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleTogglePlay}
            aria-label={isPlaying ? 'إيقاف مؤقت' : 'تشغيل'}
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-teal-700 text-white transition-colors hover:bg-teal-800 shrink-0"
          >
            {isPlaying ? (
              <Pause className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Play className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            onClick={handleReplay}
            aria-label="إعادة التشغيل"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-50 shrink-0"
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
          </button>
          <input
            type="range"
            min={0}
            max={scene.durationSec}
            step={0.05}
            value={Math.min(scene.durationSec, currentTime)}
            onChange={(e) => handleScrub(Number(e.target.value))}
            aria-label="شريط وقت الرسوم المتحركة"
            className="h-1.5 min-w-0 flex-1 accent-teal-700"
          />
          <span className="min-w-[42px] text-left text-[11px] font-medium text-slate-600 tabular-nums shrink-0">
            {currentTime.toFixed(1)}ث
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={cycleSpeed}
              className="inline-flex min-h-[34px] items-center rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 tabular-nums whitespace-nowrap shrink-0"
            >
              السرعة {speed}x
            </button>
            <button
              type="button"
              onClick={() => setIsLooping((p) => !p)}
              aria-pressed={isLooping}
              className={`inline-flex min-h-[34px] items-center gap-1 rounded-lg border px-2.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                isLooping
                  ? 'border-teal-700/40 bg-teal-50 text-teal-800'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              <Repeat className="h-3.5 w-3.5" aria-hidden="true" />
              <span>تكرار</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleDownloadHtml}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <FileCode2 className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
              <span>حفظ HTML</span>
            </button>
            <button
              type="button"
              disabled={isExporting}
              onClick={() => void handleExportVideo()}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-slate-900 px-2.5 text-[11px] font-medium text-white hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{isExporting ? 'جاري التصدير...' : 'تنزيل فيديو'}</span>
            </button>
          </div>
        </div>

        {exportStatus && (
          <p className="text-[11px] font-medium text-teal-800">{exportStatus}</p>
        )}
      </div>
    </div>
  );
}
