import {
  buildHuggingFaceFileUrl,
  stripThinkTags,
  type OfflineModelDtype,
} from '../utils/offlineModelCatalog';

const TRANSFORMERS_CDN_URL =
  'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.web.min.js';

interface TransformersEnv {
  allowLocalModels: boolean;
  allowRemoteModels: boolean;
  useBrowserCache: boolean;
  useWasmCache: boolean;
}

interface TransformersModule {
  env: TransformersEnv;
  ModelRegistry: {
    get_pipeline_files: (
      task: string,
      modelId: string,
      options: { dtype: OfflineModelDtype; device: 'webgpu' | 'wasm' }
    ) => Promise<string[]>;
  };
  pipeline: (
    task: string,
    modelId: string,
    options: { dtype: OfflineModelDtype; device: 'webgpu' | 'wasm' }
  ) => Promise<unknown>;
}

let cachedTransformersModule: TransformersModule | null = null;

async function loadTransformers(): Promise<TransformersModule> {
  if (cachedTransformersModule) return cachedTransformersModule;

  // Warm browser cache with the runtime CDN bundle so offline runs keep working seamlessly
  if (typeof caches !== 'undefined') {
    void caches
      .open('nawa-cdn-runtime-v1')
      .then(async (cache) => {
        const hit = await cache.match(TRANSFORMERS_CDN_URL);
        if (!hit) {
          await cache.add(TRANSFORMERS_CDN_URL);
        }
      })
      .catch(() => {});
  }

  const mod = (await import(
    /* @vite-ignore */ TRANSFORMERS_CDN_URL
  )) as TransformersModule;
  cachedTransformersModule = mod;
  return mod;
}

export interface WorkerDownloadRequest {
  type: 'download';
  requestId: string;
  modelId: string;
  dtype: OfflineModelDtype;
  device: 'webgpu' | 'wasm';
}

export interface WorkerCancelRequest {
  type: 'cancel';
  requestId?: string;
}

export interface WorkerGenerateRequest {
  type: 'generate';
  requestId: string;
  modelId: string;
  dtype: OfflineModelDtype;
  device: 'webgpu' | 'wasm';
  offlineOnly: boolean;
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  maxNewTokens?: number;
}

type WorkerRequest =
  | WorkerDownloadRequest
  | WorkerCancelRequest
  | WorkerGenerateRequest;

interface TextGenMessage {
  role: string;
  content: string;
}

type TextGenCallable = (
  messages: Array<{ role: string; content: string }>,
  options?: {
    max_new_tokens?: number;
    temperature?: number;
    do_sample?: boolean;
  }
) => Promise<Array<{ generated_text: TextGenMessage[] | string }>>;

const workerScope = globalThis as unknown as {
  postMessage: (data: unknown) => void;
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
};

let activeModelKey: string | null = null;
let activePipeline: TextGenCallable | null = null;
let activeDownloadController: AbortController | null = null;

async function streamDownloadAndCacheModel(
  payload: WorkerDownloadRequest
): Promise<void> {
  if (activeDownloadController) {
    activeDownloadController.abort();
  }
  const controller = new AbortController();
  activeDownloadController = controller;

  const { env, ModelRegistry } = await loadTransformers();

  env.allowLocalModels = false;
  env.allowRemoteModels = true;
  env.useBrowserCache = true;
  env.useWasmCache = true;

  const files = await ModelRegistry.get_pipeline_files(
    'text-generation',
    payload.modelId,
    {
      dtype: payload.dtype,
      device: payload.device,
    }
  );

  if (!Array.isArray(files) || files.length === 0) {
    throw new Error('تعذر العثور على ملفات النموذج المطلوبة.');
  }

  const cache =
    typeof caches !== 'undefined' ? await caches.open('transformers-cache') : null;

  for (const filePath of files) {
    if (controller.signal.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const url = buildHuggingFaceFileUrl(payload.modelId, filePath);

    if (cache) {
      const existing = await cache.match(url);
      if (existing) {
        const len = Number(existing.headers.get('content-length') || 0);
        workerScope.postMessage({
          type: 'progress',
          requestId: payload.requestId,
          status: 'done',
          file: filePath,
          loaded: len,
          total: len,
        });
        continue;
      }
    }

    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`تعذر تنزيل الملف ${filePath} (${res.status}).`);
    }

    const total = Number(res.headers.get('content-length') || 0);
    let loaded = 0;

    if (res.body && typeof TransformStream === 'function') {
      let lastReportTime = 0;
      const tracker = new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, streamController) {
          loaded += chunk.byteLength;
          const now = Date.now();
          if (now - lastReportTime >= 120) {
            lastReportTime = now;
            workerScope.postMessage({
              type: 'progress',
              requestId: payload.requestId,
              status: 'progress',
              file: filePath,
              loaded,
              total: total || loaded,
            });
          }
          streamController.enqueue(chunk);
        },
      });

      const trackedBody = res.body.pipeThrough(tracker);
      const cacheHeaders = new Headers(res.headers);
      if (!cacheHeaders.has('content-length') && total > 0) {
        cacheHeaders.set('content-length', String(total));
      }
      const cacheResponse = new Response(trackedBody, {
        status: res.status,
        statusText: res.statusText,
        headers: cacheHeaders,
      });

      if (cache) {
        await cache.put(url, cacheResponse);
      } else {
        await cacheResponse.arrayBuffer();
      }
    } else {
      const buf = await res.arrayBuffer();
      loaded = buf.byteLength;
      if (cache) {
        await cache.put(
          url,
          new Response(buf, {
            status: res.status,
            statusText: res.statusText,
            headers: res.headers,
          })
        );
      }
    }

    workerScope.postMessage({
      type: 'progress',
      requestId: payload.requestId,
      status: 'done',
      file: filePath,
      loaded: loaded || total,
      total: total || loaded,
    });
  }
}

async function ensurePipeline(
  modelId: string,
  dtype: OfflineModelDtype,
  preferredDevice: 'webgpu' | 'wasm',
  offlineOnly: boolean
): Promise<{ pipe: TextGenCallable; deviceUsed: 'webgpu' | 'wasm' }> {
  const key = `${modelId}::${dtype}::${preferredDevice}`;
  if (activePipeline && activeModelKey === key) {
    return { pipe: activePipeline, deviceUsed: preferredDevice };
  }

  const { env, pipeline } = await loadTransformers();

  env.allowLocalModels = false;
  env.allowRemoteModels = !offlineOnly;
  env.useBrowserCache = true;
  env.useWasmCache = true;

  try {
    const pipe = (await pipeline('text-generation', modelId, {
      dtype,
      device: preferredDevice,
    })) as unknown as TextGenCallable;
    activePipeline = pipe;
    activeModelKey = key;
    return { pipe, deviceUsed: preferredDevice };
  } catch (err) {
    if (preferredDevice === 'webgpu') {
      const fallbackDtype: OfflineModelDtype =
        dtype === 'q4f16' ? 'q4' : dtype;
      const pipe = (await pipeline('text-generation', modelId, {
        dtype: fallbackDtype,
        device: 'wasm',
      })) as unknown as TextGenCallable;
      activePipeline = pipe;
      activeModelKey = `${modelId}::${fallbackDtype}::wasm`;
      return { pipe, deviceUsed: 'wasm' };
    }
    throw err;
  }
}

workerScope.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const payload = event.data;
  if (!payload) return;

  if (payload.type === 'cancel') {
    if (activeDownloadController) {
      activeDownloadController.abort();
      activeDownloadController = null;
    }
    return;
  }

  if (payload.type === 'download') {
    try {
      await streamDownloadAndCacheModel(payload);
      activeDownloadController = null;
      workerScope.postMessage({
        type: 'ready',
        requestId: payload.requestId,
        modelId: payload.modelId,
        deviceUsed: payload.device,
      });
    } catch (err) {
      activeDownloadController = null;
      const isAbort =
        err instanceof DOMException && err.name === 'AbortError';
      workerScope.postMessage({
        type: 'error',
        requestId: payload.requestId,
        aborted: isAbort,
        error: isAbort
          ? 'تم إلغاء التحميل.'
          : err instanceof Error
          ? err.message
          : 'تعذر تحميل النموذج المحلي المضغوط.',
      });
    }
    return;
  }

  if (payload.type === 'generate') {
    try {
      const { pipe } = await ensurePipeline(
        payload.modelId,
        payload.dtype,
        payload.device,
        payload.offlineOnly
      );

      const output = await pipe(payload.messages, {
        max_new_tokens: payload.maxNewTokens ?? 320,
        temperature: 0.7,
        do_sample: true,
      });

      const first = output?.[0]?.generated_text;
      let rawReply = '';
      if (Array.isArray(first)) {
        const lastMsg = first[first.length - 1];
        rawReply = typeof lastMsg?.content === 'string' ? lastMsg.content : '';
      } else if (typeof first === 'string') {
        rawReply = first;
      }

      const cleaned = stripThinkTags(rawReply);
      if (!cleaned) {
        throw new Error('لم يصدر النموذج المحلي نصاً واضحاً.');
      }

      workerScope.postMessage({
        type: 'result',
        requestId: payload.requestId,
        text: cleaned,
      });
    } catch (err) {
      workerScope.postMessage({
        type: 'error',
        requestId: payload.requestId,
        error:
          err instanceof Error
            ? err.message
            : 'تعذر توليد الرد عبر النموذج المحلي.',
      });
    }
  }
};
