import type { Conversation } from './conversations.ts';
import type { MemoryEntry } from './memoryEngine.ts';
import {
  aggregateDownloadProgress,
  compressTextToGzipBlob,
  detectWebGPUSupport,
  findOfflineModelOption,
  resolveModelDtype,
  setStoredDownloadedModelId,
  type AggregateDownloadProgress,
  type FileProgressRecord,
} from './offlineModelCatalog.ts';

interface WorkerMessageEventData {
  type: 'progress' | 'ready' | 'result' | 'error';
  requestId: string;
  file?: string;
  loaded?: number;
  total?: number;
  status?: string;
  modelId?: string;
  deviceUsed?: 'webgpu' | 'wasm';
  text?: string;
  error?: string;
  aborted?: boolean;
}

let sharedWorker: Worker | null = null;
let currentDownloadAbort: (() => void) | null = null;

function createOrGetWorker(): Worker {
  if (!sharedWorker) {
    sharedWorker = new Worker(
      new URL('../workers/localAiWorker.ts', import.meta.url),
      { type: 'module' }
    );
  }
  return sharedWorker;
}

export function cancelActiveModelDownload(): void {
  if (sharedWorker) {
    sharedWorker.postMessage({ type: 'cancel' });
  }
  if (currentDownloadAbort) {
    currentDownloadAbort();
    currentDownloadAbort = null;
  }
}

export async function downloadLocalAiModel(
  modelId: string,
  onProgress: (progress: AggregateDownloadProgress) => void
): Promise<{ modelId: string; deviceUsed: 'webgpu' | 'wasm' }> {
  const option = findOfflineModelOption(modelId);
  if (!option) {
    throw new Error('النموذج المحدد غير متوفر.');
  }

  const hasWebGPU = await detectWebGPUSupport();
  if (option.requiresWebGPU && !hasWebGPU) {
    throw new Error(
      'هذا الحجم يتطلب دعم WebGPU في المتصفح. يرجى اختيار «نواة المتوازنة السريعة» أو «نواة الخفيفة الشاملة» التي تعمل على جميع الأجهزة.'
    );
  }

  const device: 'webgpu' | 'wasm' = hasWebGPU ? 'webgpu' : 'wasm';
  const dtype = resolveModelDtype(option, hasWebGPU);

  // Pre-cache runtime Transformers.js module into browser cache for offline inference
  if (typeof caches !== 'undefined') {
    void caches
      .open('nawa-cdn-runtime-v1')
      .then((cache) =>
        cache
          .add(
            'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.web.min.js'
          )
          .catch(() => {})
      )
      .catch(() => {});
  }

  const worker = createOrGetWorker();
  const requestId = `dl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const fileMap: Record<string, FileProgressRecord> = {};

  return new Promise((resolve, reject) => {
    let settled = false;

    const cleanup = () => {
      worker.removeEventListener('message', handleMessage);
      worker.removeEventListener('error', handleError);
      currentDownloadAbort = null;
    };

    currentDownloadAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('تم إلغاء التحميل.'));
    };

    const handleError = (err: ErrorEvent) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(err.message || 'تعذر تشغيل محرك التحميل المحلي.'));
    };

    const handleMessage = (ev: MessageEvent<WorkerMessageEventData>) => {
      const data = ev.data;
      if (!data || data.requestId !== requestId) return;

      if (data.type === 'progress') {
        const fileName = data.file || 'model';
        const loaded = data.loaded ?? 0;
        const total = data.total ?? 0;
        if (total > 0 || loaded > 0) {
          fileMap[fileName] = {
            loaded,
            total: Math.max(total, loaded),
          };
        }
        onProgress(
          aggregateDownloadProgress(fileMap, option.approxBytes, fileName)
        );
        return;
      }

      if (data.type === 'ready') {
        if (settled) return;
        settled = true;
        cleanup();
        setStoredDownloadedModelId(modelId);
        onProgress({
          loadedBytes: option.approxBytes,
          totalBytes: option.approxBytes,
          percent: 100,
          activeFile: '',
        });
        resolve({
          modelId,
          deviceUsed: data.deviceUsed ?? device,
        });
        return;
      }

      if (data.type === 'error') {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error(data.error || 'فشل تحميل النسخة المضغوطة.'));
      }
    };

    worker.addEventListener('message', handleMessage);
    worker.addEventListener('error', handleError);

    worker.postMessage({
      type: 'download',
      requestId,
      modelId,
      dtype,
      device,
    });
  });
}

export async function generateLocalAiReply(params: {
  modelId: string;
  systemInstruction: string;
  history: Array<{ role: 'user' | 'model'; text: string }>;
  userMessage: string;
  offlineOnly: boolean;
}): Promise<string> {
  const option = findOfflineModelOption(params.modelId);
  if (!option) {
    throw new Error('لم يتم العثور على النموذج المحلي.');
  }

  const hasWebGPU = await detectWebGPUSupport();
  const device: 'webgpu' | 'wasm' = hasWebGPU ? 'webgpu' : 'wasm';
  const dtype = resolveModelDtype(option, hasWebGPU);

  const worker = createOrGetWorker();
  const requestId = `gen-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  const formattedMessages: Array<{
    role: 'system' | 'user' | 'assistant';
    content: string;
  }> = [
    { role: 'system', content: params.systemInstruction.slice(0, 3200) },
    ...params.history.slice(-8).map((m) => ({
      role: (m.role === 'model' ? 'assistant' : 'user') as 'user' | 'assistant',
      content: m.text,
    })),
    { role: 'user', content: params.userMessage },
  ];

  return new Promise((resolve, reject) => {
    let settled = false;
    const timeoutId = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('استغرق التوليد المحلي وقتاً طويلاً.'));
    }, 90_000);

    const cleanup = () => {
      window.clearTimeout(timeoutId);
      worker.removeEventListener('message', handleMessage);
      worker.removeEventListener('error', handleError);
    };

    const handleError = (err: ErrorEvent) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(err.message || 'خطأ في محرك الذكاء المحلي.'));
    };

    const handleMessage = (ev: MessageEvent<WorkerMessageEventData>) => {
      const data = ev.data;
      if (!data || data.requestId !== requestId) return;

      if (data.type === 'result' && typeof data.text === 'string') {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(data.text);
        return;
      }

      if (data.type === 'error') {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error(data.error || 'تعذر التوليد المحلي.'));
      }
    };

    worker.addEventListener('message', handleMessage);
    worker.addEventListener('error', handleError);

    worker.postMessage({
      type: 'generate',
      requestId,
      modelId: params.modelId,
      dtype,
      device,
      offlineOnly: params.offlineOnly,
      messages: formattedMessages,
      maxNewTokens: 320,
    });
  });
}

export async function exportCompressedNawaBundle(payload: {
  agentId: string;
  entries: MemoryEntry[];
  conversations: Conversation[];
  downloadedModelId: string | null;
}): Promise<{ fileName: string; compressedBytes: number; originalBytes: number }> {
  const serialized = JSON.stringify({
    app: 'نواة',
    version: 1,
    exportedAt: new Date().toISOString(),
    agentId: payload.agentId,
    downloadedModelId: payload.downloadedModelId,
    entries: payload.entries,
    conversations: payload.conversations,
  });

  const originalBytes = new TextEncoder().encode(serialized).length;
  const { blob, isGzipped } = await compressTextToGzipBlob(serialized);
  const fileName = isGzipped
    ? `nawa-offline-package-${payload.agentId}.json.gz`
    : `nawa-offline-package-${payload.agentId}.json`;

  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);

  return {
    fileName,
    compressedBytes: blob.size,
    originalBytes,
  };
}
