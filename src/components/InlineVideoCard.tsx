import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Film,
  Loader2,
  Music,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  formatSecondsToTimecode,
  type ChatVideoResult,
  type VideoRenderJob,
} from '../utils/videoEditor';

interface InlineVideoCardProps {
  videoResult: ChatVideoResult;
  onOpenEditor?: (projectId: string) => void;
}

export function InlineVideoCard({ videoResult, onOpenEditor }: InlineVideoCardProps) {
  const [job, setJob] = useState<VideoRenderJob | undefined>(
    videoResult.renderJob
  );
  const [isCancelling, setIsCancelling] = useState(false);

  useEffect(() => {
    setJob(videoResult.renderJob);
  }, [videoResult.renderJob?.id, videoResult.renderJob?.status, videoResult.renderJob?.progress]);

  useEffect(() => {
    if (!job || (job.status !== 'running' && job.status !== 'queued')) {
      return;
    }
    let active = true;
    let consecutiveErrors = 0;
    let timer = 0;
    const stopPolling = () => {
      active = false;
      if (timer) window.clearInterval(timer);
    };
    const poll = async () => {
      try {
        const res = await fetch(`/api/video/jobs/${encodeURIComponent(job.id)}`);
        if (res.status === 404 || res.status === 410) {
          stopPolling();
          setJob((prev) =>
            prev ? { ...prev, status: 'failed', error: 'انتهت صلاحية مهمة التصدير أو حُذفت.' } : prev
          );
          return;
        }
        if (!res.ok) {
          consecutiveErrors += 1;
          if (consecutiveErrors >= 3) stopPolling();
          return;
        }
        consecutiveErrors = 0;
        const data = (await res.json()) as { job?: VideoRenderJob };
        if (active && data.job) {
          setJob(data.job);
          if (data.job.status !== 'running' && data.job.status !== 'queued') {
            stopPolling();
          }
        }
      } catch {
        consecutiveErrors += 1;
        if (consecutiveErrors >= 3) stopPolling();
      }
    };
    timer = window.setInterval(() => void poll(), 1200);
    void poll();
    return stopPolling;
  }, [job?.id, job?.status]);

  const handleCancelJob = async () => {
    if (!job || isCancelling) return;
    setIsCancelling(true);
    try {
      const res = await fetch(
        `/api/video/jobs/${encodeURIComponent(job.id)}/cancel`,
        { method: 'POST' }
      );
      if (res.ok) {
        const data = (await res.json()) as { job?: VideoRenderJob };
        if (data.job) setJob(data.job);
      }
    } finally {
      setIsCancelling(false);
    }
  };

  const durationChanged =
    Math.abs(videoResult.editedDuration - videoResult.originalDuration) >= 0.4;
  const isRendering = job?.status === 'running' || job?.status === 'queued';
  const isCompleted = job?.status === 'completed';
  const isFailed = job?.status === 'failed';
  const isAudioOutput = isCompleted && job?.format === 'mp3';
  const mediaStreamUrl = isCompleted
    ? `/api/video/jobs/${encodeURIComponent(job.id)}/stream`
    : videoResult.streamUrl;
  const downloadHref = isCompleted
    ? job.downloadUrl || `/api/video/jobs/${encodeURIComponent(job.id)}/download`
    : undefined;

  const sizeLabel =
    isCompleted && job?.outputSizeBytes
      ? job.outputSizeBytes >= 1024 * 1024
        ? `${(job.outputSizeBytes / (1024 * 1024)).toFixed(1)} MB`
        : `${Math.max(1, Math.round(job.outputSizeBytes / 1024))} KB`
      : null;

  return (
    <div
      data-testid="inline-video-card"
      className="mt-3 overflow-hidden rounded-xl border border-slate-200 bg-slate-50/80 dark:border-slate-700 dark:bg-slate-900"
    >
      {/* Compact header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-800">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-teal-50 text-teal-700 dark:bg-teal-950/60 dark:text-teal-300">
            {isAudioOutput ? (
              <Music className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Film className="h-4 w-4" aria-hidden="true" />
            )}
          </div>
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
              {videoResult.title}
            </p>
            <p className="text-[11px] text-slate-500 font-mono-tabular dark:text-slate-400">
              {durationChanged
                ? `${formatSecondsToTimecode(videoResult.originalDuration)} → ${formatSecondsToTimecode(videoResult.editedDuration)}`
                : formatSecondsToTimecode(videoResult.originalDuration)}
              {` · ${videoResult.width}×${videoResult.height}`}
              {videoResult.versionLabel && videoResult.versionNumber && videoResult.versionNumber > 0
                ? ` · ${videoResult.versionLabel}`
                : ''}
              {typeof videoResult.editCount === 'number' && videoResult.editCount > 0
                ? ` · ${videoResult.editCount} تعديل`
                : ''}
              {typeof videoResult.sceneCount === 'number' && videoResult.sceneCount > 0
                ? ` · ${videoResult.sceneCount} مشاهد`
                : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onOpenEditor && (
            <button
              type="button"
              onClick={() => onOpenEditor(videoResult.projectId)}
              data-testid="open-video-editor-btn"
              className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1.5 text-xs font-semibold text-teal-800 transition-colors hover:bg-teal-100 whitespace-nowrap shrink-0 dark:border-teal-800 dark:bg-teal-950/60 dark:text-teal-200 dark:hover:bg-teal-900/60"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              <span>فتح المحرر</span>
            </button>
          )}
          {isCompleted && downloadHref && (
            <a
              href={downloadHref}
              download={`nawa-${job.id}.${job.format}`}
              data-testid="download-exported-video-btn"
              className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-teal-800 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                تحميل {job.format.toUpperCase()}
                {sizeLabel ? ` (${sizeLabel})` : ''}
              </span>
            </a>
          )}
        </div>
      </div>

      {/* Live render progress bar */}
      {isRendering && job && (
        <div
          data-testid="video-render-progress"
          className="border-b border-teal-100 bg-teal-50/70 px-3 py-2.5"
        >
          <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 font-medium text-teal-900">
              <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" aria-hidden="true" />
              <span>
                جاري معالجة وتصدير الفيديو ({job.format.toUpperCase()})...
              </span>
            </span>
            <div className="flex items-center gap-2">
              <span className="font-mono-tabular font-semibold text-teal-800">
                {job.progress}%
              </span>
              <button
                type="button"
                onClick={() => void handleCancelJob()}
                disabled={isCancelling}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
              >
                <X className="h-3 w-3" aria-hidden="true" />
                <span>إلغاء</span>
              </button>
            </div>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-teal-100">
            <div
              className="h-full rounded-full bg-teal-700 transition-all duration-300"
              style={{ width: `${Math.max(4, job.progress)}%` }}
            />
          </div>
        </div>
      )}

      {/* Completed badge */}
      {isCompleted && job && (
        <div className="flex items-center gap-1.5 border-b border-emerald-100 bg-emerald-50/70 px-3 py-1.5 text-[11px] font-medium text-emerald-800">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            تم التصدير بنجاح ({job.format.toUpperCase()})
            {job.usedFastCopy ? ' · قص سريع بدون فقدان جودة' : ''}
          </span>
        </div>
      )}

      {/* Failure notice */}
      {isFailed && job && (
        <div className="flex items-start gap-2 border-b border-red-100 bg-red-50 px-3 py-2 text-xs text-red-800">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{job.error || 'تعذر إتمام تصدير الفيديو.'}</span>
        </div>
      )}

      {/* Inline playable preview (rendered output when completed, else source stream) */}
      <div className="bg-slate-950">
        {isAudioOutput ? (
          <div className="p-3">
            <audio
              controls
              preload="metadata"
              src={mediaStreamUrl}
              className="w-full"
              data-testid="inline-audio-player"
            />
          </div>
        ) : (
          <video
            key={mediaStreamUrl}
            controls
            playsInline
            preload="metadata"
            src={mediaStreamUrl}
            data-testid="inline-video-player"
            className="max-h-[340px] w-full bg-black object-contain"
          />
        )}
      </div>

      {/* Concise applied edits & status note */}
      {(() => {
        const visibleSummaries = (videoResult.appliedSummaries ?? []).filter(
          (s) => !(isCompleted && s.startsWith('بدأ تصدير الفيديو'))
        );
        const showFallbackNote =
          videoResult.analysisSource === 'fallback_frames' &&
          Boolean(videoResult.analysisError);
        if (visibleSummaries.length === 0 && !showFallbackNote) return null;
        return (
          <div className="space-y-1.5 border-t border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-600">
            {visibleSummaries.length > 0 && (
              <ul className="space-y-0.5 text-slate-700">
                {visibleSummaries.slice(0, 6).map((s, idx) => (
                  <li key={idx} className="flex items-start gap-1.5">
                    <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-teal-600" />
                    <span>{s}</span>
                  </li>
                ))}
              </ul>
            )}
            {showFallbackNote && (
              <p className="text-amber-700">
                ملاحظة: تم استخراج البيانات الفنية واللقطات المرجعية، وتعذر التحليل العميق ({videoResult.analysisError}).
              </p>
            )}
          </div>
        );
      })()}
    </div>
  );
}
