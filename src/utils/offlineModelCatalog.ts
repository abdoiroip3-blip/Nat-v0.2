export type OfflineModelDtype = 'q4f16' | 'q4' | 'int8';

export interface OfflineModelOption {
  id: string;
  name: string;
  subtitle: string;
  sizeLabel: string;
  approxBytes: number;
  dtype: OfflineModelDtype;
  requiresWebGPU: boolean;
  recommended?: boolean;
}

export interface FileProgressRecord {
  loaded: number;
  total: number;
}

export interface AggregateDownloadProgress {
  loadedBytes: number;
  totalBytes: number;
  percent: number;
  activeFile: string;
}

export const OFFLINE_MODEL_STORAGE_KEY = 'nawa_downloaded_offline_model_v1';
export const FORCE_LOCAL_AI_STORAGE_KEY = 'nawa_force_local_ai_v1';

/**
 * Verified public ONNX quantized models hosted on Hugging Face `onnx-community`.
 * Weights are 4-bit quantized/compressed and streamed persistently into Browser Cache Storage.
 */
export const OFFLINE_MODEL_CATALOG: OfflineModelOption[] = [
  {
    id: 'onnx-community/Qwen3-4B-ONNX',
    name: 'نواة الكاملة الفائقة (4B)',
    subtitle: 'أعلى ذكاء وفهم للغة العربية والمهام المعقدة (يتطلب WebGPU)',
    sizeLabel: '2.7 جيجابايت مضغوطة',
    approxBytes: 2_702 * 1024 * 1024,
    dtype: 'q4f16',
    requiresWebGPU: true,
  },
  {
    id: 'onnx-community/Qwen3-1.7B-ONNX',
    name: 'نواة الكاملة المتقدمة (1.7B)',
    subtitle: 'توازن ممتاز بين الذكاء والسرعة بالعربية (WebGPU أو المعالج)',
    sizeLabel: '1.36 جيجابايت مضغوطة',
    approxBytes: 1_360 * 1024 * 1024,
    dtype: 'q4f16',
    requiresWebGPU: false,
  },
  {
    id: 'onnx-community/Qwen2.5-1.5B-Instruct',
    name: 'نواة المتوازنة السريعة (1.5B)',
    subtitle: 'ردود عربية مباشرة وسلسة مع دعم كامل لجميع الأجهزة',
    sizeLabel: '1.16 جيجابايت مضغوطة',
    approxBytes: 1_165 * 1024 * 1024,
    dtype: 'q4f16',
    requiresWebGPU: false,
    recommended: true,
  },
  {
    id: 'onnx-community/Qwen2.5-0.5B-Instruct',
    name: 'نواة الخفيفة الشاملة (0.5B)',
    subtitle: 'تحميل سريع ويعمل بسلاسة على الهواتف والأجهزة بدون بطاقة رسوميات',
    sizeLabel: '461 ميجابايت مضغوطة',
    approxBytes: 461 * 1024 * 1024,
    dtype: 'q4f16',
    requiresWebGPU: false,
  },
];

export function findOfflineModelOption(
  modelId: string
): OfflineModelOption | undefined {
  return OFFLINE_MODEL_CATALOG.find((m) => m.id === modelId);
}

export function getRecommendedModelId(hasWebGPU: boolean): string {
  return hasWebGPU
    ? 'onnx-community/Qwen2.5-1.5B-Instruct'
    : 'onnx-community/Qwen2.5-0.5B-Instruct';
}

export function resolveModelDtype(
  option: OfflineModelOption,
  hasWebGPU: boolean
): OfflineModelDtype {
  if (!hasWebGPU && option.id === 'onnx-community/Qwen2.5-0.5B-Instruct') {
    return 'int8';
  }
  if (!hasWebGPU && option.dtype === 'q4f16') {
    return 'q4';
  }
  return option.dtype;
}

export function buildHuggingFaceFileUrl(
  modelId: string,
  filePath: string,
  revision = 'main'
): string {
  const cleanFile = filePath.replace(/^\/+/, '');
  return `https://huggingface.co/${modelId}/resolve/${encodeURIComponent(revision)}/${cleanFile}`;
}

export function formatBytesArabic(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 ك.ب';
  if (bytes < 100 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} ك.ب`;
  }
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) {
    return `${(mb / 1024).toFixed(2)} ج.ب`;
  }
  if (mb >= 10) {
    return `${Math.round(mb)} م.ب`;
  }
  return `${mb.toFixed(1)} م.ب`;
}

export function aggregateDownloadProgress(
  fileMap: Record<string, FileProgressRecord>,
  fallbackTotalBytes: number,
  activeFile = ''
): AggregateDownloadProgress {
  let loadedBytes = 0;
  let knownTotalBytes = 0;

  for (const rec of Object.values(fileMap)) {
    loadedBytes += Math.max(0, rec.loaded || 0);
    knownTotalBytes += Math.max(0, rec.total || 0);
  }

  const totalBytes = Math.max(knownTotalBytes, fallbackTotalBytes, loadedBytes, 1);
  const rawPercent = (loadedBytes / totalBytes) * 100;
  const percent = Math.max(0, Math.min(100, Math.round(rawPercent)));

  return {
    loadedBytes,
    totalBytes,
    percent,
    activeFile,
  };
}

export function stripThinkTags(text: string): string {
  return text
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<\/?think>/gi, '')
    .trim();
}

export function getStoredDownloadedModelId(): string | null {
  try {
    const val = localStorage.getItem(OFFLINE_MODEL_STORAGE_KEY);
    return val && findOfflineModelOption(val) ? val : null;
  } catch {
    return null;
  }
}

export function setStoredDownloadedModelId(modelId: string | null): void {
  try {
    if (modelId) {
      localStorage.setItem(OFFLINE_MODEL_STORAGE_KEY, modelId);
    } else {
      localStorage.removeItem(OFFLINE_MODEL_STORAGE_KEY);
    }
  } catch {
    // Ignore storage restriction
  }
}

export function getStoredForceLocalAi(): boolean {
  try {
    return localStorage.getItem(FORCE_LOCAL_AI_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setStoredForceLocalAi(enabled: boolean): void {
  try {
    localStorage.setItem(FORCE_LOCAL_AI_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage restriction
  }
}

export async function detectWebGPUSupport(): Promise<boolean> {
  if (typeof navigator === 'undefined') return false;
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter?: () => Promise<unknown> } }).gpu;
  if (!gpu || typeof gpu.requestAdapter !== 'function') return false;
  try {
    const adapter = await gpu.requestAdapter();
    return Boolean(adapter);
  } catch {
    return false;
  }
}

export async function isModelCachedInBrowser(modelId: string): Promise<boolean> {
  if (typeof caches === 'undefined') return false;
  try {
    const cache = await caches.open('transformers-cache');
    const keys = await cache.keys();
    return keys.some(
      (req) =>
        req.url.includes(modelId) &&
        (req.url.includes('.onnx') || req.url.includes('tokenizer.json'))
    );
  } catch {
    return false;
  }
}

export async function requestPersistentBrowserStorage(): Promise<boolean> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.storage ||
    typeof navigator.storage.persist !== 'function'
  ) {
    return false;
  }
  try {
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

export async function getStorageQuotaSummary(): Promise<{
  quotaBytes: number;
  usageBytes: number;
  persisted: boolean;
}> {
  let quotaBytes = 0;
  let usageBytes = 0;
  let persisted = false;

  if (typeof navigator !== 'undefined' && navigator.storage) {
    try {
      if (typeof navigator.storage.estimate === 'function') {
        const est = await navigator.storage.estimate();
        quotaBytes = est.quota ?? 0;
        usageBytes = est.usage ?? 0;
      }
      if (typeof navigator.storage.persisted === 'function') {
        persisted = await navigator.storage.persisted();
      }
    } catch {
      // Ignore estimate failures
    }
  }

  return { quotaBytes, usageBytes, persisted };
}

/**
 * Compresses arbitrary UTF-8 text into a GZIP Blob using native Web Streams CompressionStream,
 * falling back to an uncompressed Blob if CompressionStream is unavailable.
 */
export async function compressTextToGzipBlob(
  content: string,
  fallbackMimeType = 'application/json;charset=utf-8'
): Promise<{ blob: Blob; isGzipped: boolean }> {
  const bytes = new TextEncoder().encode(content);

  if (typeof CompressionStream === 'function') {
    const stream = new Blob([bytes])
      .stream()
      .pipeThrough(new CompressionStream('gzip'));
    const compressedBuffer = await new Response(stream).arrayBuffer();
    return {
      blob: new Blob([compressedBuffer], { type: 'application/gzip' }),
      isGzipped: true,
    };
  }

  return {
    blob: new Blob([bytes], { type: fallbackMimeType }),
    isGzipped: false,
  };
}
