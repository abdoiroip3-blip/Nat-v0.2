import type { VideoAnalysisReport, VideoProject } from './videoEditor';

const VIDEO_EXT_REGEX = /\.(mp4|mov|mkv|webm|avi|m4v|ts|flv|wmv|3gp)$/i;

export function isVideoFile(file: Pick<File, 'type' | 'name'>): boolean {
  if (file.type && file.type.toLowerCase().startsWith('video/')) return true;
  if (file.name && VIDEO_EXT_REGEX.test(file.name)) return true;
  return false;
}

export interface UploadProgressDetails {
  uploadedBytes: number;
  totalBytes: number;
  speedBps: number;
  retries: number;
  completedChunks: number;
  totalChunks: number;
}

export interface UploadVideoOptions {
  mode?: 'new_project' | 'merge_clip' | 'audio_track';
  projectId?: string;
  onProgress?: (
    percent: number,
    phase: 'init' | 'uploading' | 'processing',
    details?: UploadProgressDetails
  ) => void;
  signal?: AbortSignal;
}

const DEFAULT_CHUNK_BYTES = 512 * 1024; // 512 KB (mobile carrier proxy safe for 2+ min videos)
const MAX_CHUNK_RETRIES = 4;
const CHUNK_TIMEOUT_MS = 45_000;

function pickConcurrency(): number {
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { connection?: { effectiveType?: string; saveData?: boolean } }) : undefined;
  const conn = nav?.connection;
  if (conn?.saveData || conn?.effectiveType === '2g' || conn?.effectiveType === 'slow-2g') {
    return 1;
  }
  return 2;
}

function combineSignals(outer: AbortSignal | undefined, timeoutMs: number): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new DOMException('Chunk request timed out', 'TimeoutError'));
  }, timeoutMs);

  const onOuterAbort = () => {
    controller.abort(outer?.reason ?? new DOMException('Upload aborted', 'AbortError'));
  };

  if (outer) {
    if (outer.aborted) {
      onOuterAbort();
    } else {
      outer.addEventListener('abort', onOuterAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (outer) outer.removeEventListener('abort', onOuterAbort);
    },
  };
}

function sleepMs(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Upload aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Upload aborted', 'AbortError'));
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

async function fetchJsonWithRetry(
  url: string,
  init: RequestInit,
  outerSignal?: AbortSignal,
  maxRetries = 3,
  timeoutMs = 60_000
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (outerSignal?.aborted) {
      throw new DOMException('Upload aborted', 'AbortError');
    }
    const { signal, cleanup } = combineSignals(outerSignal, timeoutMs);
    try {
      const resp = await fetch(url, { ...init, signal });
      const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
      cleanup();
      if (resp.ok || (resp.status >= 400 && resp.status < 500 && resp.status !== 408 && resp.status !== 429)) {
        return { ok: resp.ok, status: resp.status, data };
      }
      lastError = new Error(typeof data.error === 'string' ? data.error : `HTTP ${resp.status}`);
    } catch (err) {
      cleanup();
      if (outerSignal?.aborted) throw new DOMException('Upload aborted', 'AbortError');
      lastError = err;
    }
    if (attempt < maxRetries) {
      await sleepMs(600 * Math.pow(2, attempt), outerSignal);
    }
  }
  throw lastError instanceof Error ? lastError : new Error('تعذر الاتصال بالخادم أثناء تجهيز الفيديو.');
}

/**
 * Streams any video file (including 3+ hour multi-GB videos) in parallel indexed
 * 1.5MB binary chunks with idempotent offset writes, automatic retries, timeouts,
 * and mobile-safe fallback handling.
 */
export async function uploadVideoFileToNawa(
  file: File,
  options: UploadVideoOptions = {}
): Promise<VideoProject> {
  const { mode = 'new_project', projectId, onProgress, signal } = options;

  if (!file || file.size <= 0) {
    throw new Error('الملف المحدد فارغ أو غير قابل للقراءة.');
  }

  onProgress?.(1, 'init', {
    uploadedBytes: 0,
    totalBytes: file.size,
    speedBps: 0,
    retries: 0,
    completedChunks: 0,
    totalChunks: 1,
  });

  const initRes = await fetchJsonWithRetry(
    '/api/video/upload/init',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: file.name || 'video.mp4',
        mimeType: file.type || 'video/mp4',
        sizeBytes: file.size,
        mode,
        projectId,
      }),
    },
    signal,
    3,
    30_000
  );

  const initData = initRes.data as {
    uploadId?: string;
    chunkSizeBytes?: number;
    error?: string;
  };
  if (!initRes.ok || !initData.uploadId) {
    throw new Error(initData.error || 'تعذر بدء رفع الفيديو إلى نواة.');
  }

  const uploadId = initData.uploadId;
  const chunkSize = Math.max(
    512 * 1024,
    Math.min(initData.chunkSizeBytes || DEFAULT_CHUNK_BYTES, 2 * 1024 * 1024)
  );
  const totalChunks = Math.max(1, Math.ceil(file.size / chunkSize));
  const chunkBytesDone = new Array<number>(totalChunks).fill(0);
  const concurrency = Math.min(totalChunks, pickConcurrency());
  const startedAt = Date.now();
  let completedChunks = 0;
  let totalRetries = 0;
  let nextIndex = 0;
  let fatalError: Error | null = null;

  const emitProgress = (phase: 'uploading' | 'processing') => {
    const uploadedBytes = chunkBytesDone.reduce((sum, n) => sum + n, 0);
    const elapsedSec = Math.max(0.25, (Date.now() - startedAt) / 1000);
    const speedBps = uploadedBytes / elapsedSec;
    const rawPct = Math.round((uploadedBytes / file.size) * 97) + 1;
    const pct = phase === 'processing' ? 99 : Math.min(98, Math.max(1, rawPct));
    onProgress?.(pct, phase, {
      uploadedBytes,
      totalBytes: file.size,
      speedBps,
      retries: totalRetries,
      completedChunks,
      totalChunks,
    });
  };

  const bytesToBase64Chunked = (bytes: Uint8Array): string => {
    const CHUNK = 0x8000;
    let binary = '';
    for (let i = 0; i < bytes.length; i += CHUNK) {
      const sub = bytes.subarray(i, i + CHUNK);
      binary += String.fromCharCode(...sub);
    }
    return btoa(binary);
  };

  const uploadOneChunk = async (chunkIndex: number): Promise<void> => {
    const offset = chunkIndex * chunkSize;
    const end = Math.min(file.size, offset + chunkSize);
    const expectedLen = end - offset;

    // Read chunk into memory once so WebViews/mobile proxies can retry or base64-fallback reliably
    let chunkBytes: Uint8Array | null = null;
    try {
      const buf = await file.slice(offset, end).arrayBuffer();
      chunkBytes = new Uint8Array(buf);
    } catch {
      chunkBytes = null;
    }

    let preferJsonFallback = false;
    for (let attempt = 0; attempt <= MAX_CHUNK_RETRIES; attempt++) {
      if (signal?.aborted) {
        throw new DOMException('Upload aborted', 'AbortError');
      }
      if (fatalError) return;

      const { signal: reqSignal, cleanup } = combineSignals(signal, CHUNK_TIMEOUT_MS);
      try {
        let resp: Response;
        if (preferJsonFallback && chunkBytes) {
          resp = await fetch('/api/video/upload/chunk-json', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: reqSignal,
            body: JSON.stringify({
              uploadId,
              chunkIndex,
              offset,
              data: bytesToBase64Chunked(chunkBytes),
            }),
          });
        } else {
          resp = await fetch(
            `/api/video/upload/chunk?uploadId=${encodeURIComponent(uploadId)}&chunkIndex=${chunkIndex}&offset=${offset}`,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/octet-stream',
                'x-upload-id': uploadId,
                'x-chunk-index': String(chunkIndex),
                'x-chunk-offset': String(offset),
              },
              signal: reqSignal,
              body: chunkBytes ? chunkBytes.slice() : file.slice(offset, end),
            }
          );
        }
        cleanup();
        if (resp.ok) {
          chunkBytesDone[chunkIndex] = expectedLen;
          completedChunks += 1;
          emitProgress('uploading');
          return;
        }
        const errData = (await resp.json().catch(() => ({}))) as { error?: string };
        // If a mobile proxy stripped the raw binary body (400/415) or failed, switch to JSON base64 fallback
        if (!preferJsonFallback && chunkBytes && (resp.status === 400 || resp.status === 415 || resp.status >= 500)) {
          preferJsonFallback = true;
          totalRetries += 1;
          continue;
        }
        // Non-retryable client errors (except 408/429)
        if (resp.status >= 400 && resp.status < 500 && resp.status !== 408 && resp.status !== 429) {
          throw new Error(errData.error || `تعذر إرسال جزء من الفيديو (${resp.status}).`);
        }
        if (attempt === MAX_CHUNK_RETRIES) {
          throw new Error(errData.error || `فشل رفع الجزء ${chunkIndex + 1} بعد عدة محاولات.`);
        }
      } catch (err) {
        cleanup();
        if (signal?.aborted) {
          throw new DOMException('Upload aborted', 'AbortError');
        }
        if (err instanceof Error && err.message.startsWith('تعذر إرسال جزء من الفيديو (')) {
          throw err;
        }
        if (!preferJsonFallback && chunkBytes) {
          preferJsonFallback = true;
        }
        if (attempt === MAX_CHUNK_RETRIES) {
          throw err instanceof Error
            ? new Error(`انقطع الاتصال أثناء رفع الفيديو: ${err.message}`)
            : new Error('انقطع الاتصال أثناء رفع الفيديو، حاول مجدداً.');
        }
      }

      totalRetries += 1;
      emitProgress('uploading');
      const backoffMs = Math.min(8000, 500 * Math.pow(2, attempt)) + Math.floor(Math.random() * 250);
      await sleepMs(backoffMs, signal);
    }
  };

  const workers = Array.from({ length: concurrency }, async () => {
    while (!fatalError) {
      const idx = nextIndex++;
      if (idx >= totalChunks) return;
      try {
        await uploadOneChunk(idx);
      } catch (err) {
        fatalError = err instanceof Error ? err : new Error('فشل رفع الفيديو.');
        return;
      }
    }
  });

  await Promise.all(workers);

  if (fatalError) {
    // Best-effort abort cleanup on server
    fetch('/api/video/upload/abort', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uploadId }),
    }).catch(() => {});
    throw fatalError;
  }

  emitProgress('processing');
  let completeRes = await fetchJsonWithRetry(
    '/api/video/upload/complete',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uploadId, totalChunks }),
    },
    signal,
    4,
    90_000
  );

  // Automatic missing-chunk recovery (up to 2 rounds) if a mobile proxy dropped any chunk silently
  for (let round = 0; round < 2 && completeRes.status === 409; round++) {
    const missingRaw = (completeRes.data as { missingChunks?: unknown }).missingChunks;
    const missing = Array.isArray(missingRaw)
      ? missingRaw.filter((idx): idx is number => typeof idx === 'number' && idx >= 0 && idx < totalChunks)
      : [];
    if (missing.length === 0) break;
    for (const mIdx of missing) {
      await uploadOneChunk(mIdx);
    }
    emitProgress('processing');
    completeRes = await fetchJsonWithRetry(
      '/api/video/upload/complete',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uploadId, totalChunks }),
      },
      signal,
      3,
      90_000
    );
  }

  const completeData = completeRes.data as {
    project?: VideoProject;
    error?: string;
  };
  if (!completeRes.ok || !completeData.project) {
    throw new Error(completeData.error || 'تعذر إنهاء تجهيز الفيديو على الخادم.');
  }

  onProgress?.(100, 'processing', {
    uploadedBytes: file.size,
    totalBytes: file.size,
    speedBps: file.size / Math.max(0.25, (Date.now() - startedAt) / 1000),
    retries: totalRetries,
    completedChunks: totalChunks,
    totalChunks,
  });
  return completeData.project;
}

export async function analyzeVideoProjectOnServerClient(
  projectId: string,
  signal?: AbortSignal
): Promise<{ analysis: VideoAnalysisReport; project: VideoProject }> {
  const resp = await fetch(`/api/video/${encodeURIComponent(projectId)}/analyze`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
  });
  const data = (await resp.json().catch(() => ({}))) as {
    analysis?: VideoAnalysisReport;
    project?: VideoProject;
    error?: string;
  };
  if (!resp.ok || !data.analysis || !data.project) {
    throw new Error(data.error || 'تعذر تحليل الفيديو.');
  }
  return { analysis: data.analysis, project: data.project };
}
