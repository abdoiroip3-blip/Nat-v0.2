import type { MediaAttachment } from './storage';

export interface PreparedMediaPayload {
  attachment: MediaAttachment;
  base64Data?: string;
  bufferedBytes?: Uint8Array;
  rawFile?: File;
}

export interface SerializedMediaAttachmentPayload {
  kind: 'image' | 'video';
  name: string;
  mimeType: string;
  data?: string;
  fileUri?: string;
  geminiFileName?: string;
}

const MAX_IMAGE_FILE_BYTES = 45 * 1024 * 1024; // 45 MB raw phone camera image
const MAX_VIDEO_FILE_BYTES = 180 * 1024 * 1024; // 180 MB phone video via chunked upload
const INLINE_THRESHOLD_BYTES = 1_200_000; // <= 1.2 MB inline base64 to avoid proxy/gateway body limits
const EAGER_BUFFER_MAX_BYTES = 20 * 1024 * 1024; // <= 20 MB eagerly buffered in RAM without crashing low-RAM phones
const CHUNK_SIZE_BYTES = 256_000; // 256 KB chunks pass all mobile carrier proxies & WebViews cleanly
const MAX_MEDIA_FILES = 4;

const GEMINI_SUPPORTED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

export function isGeminiNativeImageMime(mimeType: string): boolean {
  return GEMINI_SUPPORTED_IMAGE_MIMES.has(normalizeServerCompatibleMime(mimeType));
}

const EXTENSION_MIME_MAP: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  jfif: 'image/jpeg',
  pjpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  avif: 'image/avif',
  heic: 'image/heic',
  heif: 'image/heif',
  dng: 'image/x-adobe-dng',
  svg: 'image/svg+xml',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  qt: 'video/quicktime',
  '3gp': 'video/3gpp',
  '3gpp': 'video/3gpp',
  '3g2': 'video/3gpp2',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
  flv: 'video/x-flv',
  wmv: 'video/x-ms-wmv',
  mpeg: 'video/mpeg',
  mpg: 'video/mpeg',
  ts: 'video/mp2t',
  mts: 'video/mp2t',
  m2ts: 'video/mp2t',
  ogv: 'video/ogg',
};

const MIME_ALIASES: Record<string, string> = {
  'image/jpg': 'image/jpeg',
  'image/pjpeg': 'image/jpeg',
  'image/x-png': 'image/png',
  'image/x-ms-bmp': 'image/bmp',
  'video/x-m4v': 'video/mp4',
  'video/mp4v-es': 'video/mp4',
  'application/mp4': 'video/mp4',
  'video/x-quicktime': 'video/quicktime',
  'audio/3gpp': 'video/3gpp',
  'video/3gp': 'video/3gpp',
  'video/x-matroska;codecs=avc1': 'video/x-matroska',
};

export function normalizeServerCompatibleMime(mimeType: string): string {
  const lower = (mimeType || '').split(';')[0].trim().toLowerCase();
  return MIME_ALIASES[lower] ?? lower;
}

export function isSupportedMediaMime(mimeType: string): boolean {
  const lower = normalizeServerCompatibleMime(mimeType);
  return (
    (lower.startsWith('image/') && lower !== 'image/*') ||
    (lower.startsWith('video/') && lower !== 'video/*')
  );
}

export function getMediaKind(mimeType: string): 'image' | 'video' | null {
  const lower = normalizeServerCompatibleMime(mimeType);
  if (lower.startsWith('image/') && lower !== 'image/*') return 'image';
  if (lower.startsWith('video/') && lower !== 'video/*') return 'video';
  return null;
}

export function detectMimeFromMagicBytes(bytes: Uint8Array): string {
  if (!bytes || bytes.length < 4) return '';

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png';
  }
  // GIF: GIF8
  if (
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38
  ) {
    return 'image/gif';
  }
  // BMP: BM
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return 'image/bmp';
  }
  // TIFF: II*\0 or MM\0*
  if (
    (bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00) ||
    (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a)
  ) {
    return 'image/tiff';
  }
  // Ogg container
  if (
    bytes[0] === 0x4f &&
    bytes[1] === 0x67 &&
    bytes[2] === 0x67 &&
    bytes[3] === 0x53
  ) {
    return 'video/ogg';
  }
  // MPEG Program Stream (00 00 01 BA / B3)
  if (
    bytes[0] === 0x00 &&
    bytes[1] === 0x00 &&
    bytes[2] === 0x01 &&
    (bytes[3] === 0xba || bytes[3] === 0xb3)
  ) {
    return 'video/mpeg';
  }
  // FLV: FLV\x01
  if (
    bytes[0] === 0x46 &&
    bytes[1] === 0x4c &&
    bytes[2] === 0x56 &&
    bytes[3] === 0x01
  ) {
    return 'video/x-flv';
  }
  // WebM / Matroska: 1A 45 DF A3
  if (
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3
  ) {
    const ascii = String.fromCharCode(...bytes.slice(0, Math.min(128, bytes.length))).toLowerCase();
    if (ascii.includes('matroska')) {
      return 'video/x-matroska';
    }
    return 'video/webm';
  }
  // RIFF containers (WebP or AVI)
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46
  ) {
    const fourCC = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    if (fourCC === 'WEBP') return 'image/webp';
    if (fourCC === 'AVI ') return 'video/x-msvideo';
  }
  // ISO BMFF (MP4 / MOV / 3GP / HEIC / HEIF / AVIF): "ftyp" at offset 4 (or scan first 32 bytes)
  for (let offset = 4; offset <= Math.min(28, bytes.length - 8); offset += 4) {
    if (
      bytes[offset] === 0x66 &&
      bytes[offset + 1] === 0x74 &&
      bytes[offset + 2] === 0x79 &&
      bytes[offset + 3] === 0x70
    ) {
      const brand = String.fromCharCode(
        bytes[offset + 4],
        bytes[offset + 5],
        bytes[offset + 6],
        bytes[offset + 7]
      ).toLowerCase();
      if (
        brand === 'heic' ||
        brand === 'heix' ||
        brand === 'hevc' ||
        brand === 'hevx' ||
        brand === 'mif1' ||
        brand === 'msf1'
      ) {
        return 'image/heic';
      }
      if (brand === 'avif' || brand === 'avis') {
        return 'image/avif';
      }
      if (brand === 'qt  ' || brand === 'mqt ') {
        return 'video/quicktime';
      }
      if (brand.startsWith('3gp') || brand.startsWith('3g2')) {
        return 'video/3gpp';
      }
      return 'video/mp4';
    }
  }
  // SVG text check
  const headText = String.fromCharCode(...bytes.slice(0, Math.min(96, bytes.length)))
    .trim()
    .toLowerCase();
  if (headText.startsWith('<svg') || headText.includes('<svg')) {
    return 'image/svg+xml';
  }
  // MPEG-TS sync byte 0x47
  if (bytes.length >= 192 && bytes[0] === 0x47 && bytes[188] === 0x47) {
    return 'video/mp2t';
  }

  return '';
}

export function resolveMediaMimeType(
  file: { name: string; type: string },
  headerBytes?: Uint8Array
): string {
  const normalizedType = normalizeServerCompatibleMime(file.type || '');

  if (isSupportedMediaMime(normalizedType)) {
    return normalizedType;
  }

  const extMatch = (file.name || '').toLowerCase().match(/\.([a-z0-9]{2,6})$/);
  if (extMatch && EXTENSION_MIME_MAP[extMatch[1]]) {
    return EXTENSION_MIME_MAP[extMatch[1]];
  }

  if (headerBytes) {
    const fromMagic = detectMimeFromMagicBytes(headerBytes);
    if (fromMagic) return fromMagic;
  }

  if (normalizedType === 'image/*') return 'image/jpeg';
  if (normalizedType === 'video/*') return 'video/mp4';

  return '';
}

function uint8ToBase64Chunked(bytes: Uint8Array): string {
  let binary = '';
  const stride = 0x8000;
  for (let i = 0; i < bytes.length; i += stride) {
    binary += String.fromCharCode(...bytes.subarray(i, i + stride));
  }
  return btoa(binary);
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('تعذر قراءة الملف.'));
      }
    };
    reader.onerror = () => reject(new Error('تعذر قراءة الملف من الهاتف.'));
    reader.readAsDataURL(blob);
  });
}

async function readBlobAsBase64(blob: Blob): Promise<string> {
  const dataUrl = await readBlobAsDataUrl(blob);
  const commaIdx = dataUrl.indexOf(',');
  return commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : '';
}

/**
 * Cross-browser Blob/File binary reader with FileReader fallback for older Android WebViews & iOS Safari.
 */
async function readBlobAsArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === 'function') {
    try {
      return await blob.arrayBuffer();
    } catch {
      // Fall through to FileReader fallback
    }
  }
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(reader.result);
      } else {
        reject(new Error('تعذر قراءة بيانات الملف.'));
      }
    };
    reader.onerror = () => reject(new Error('تعذر قراءة الملف من الجهاز.'));
    reader.readAsArrayBuffer(blob);
  });
}

async function probeMediaViaDom(file: File): Promise<'image/jpeg' | 'video/mp4' | ''> {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return '';
  let url = '';
  try {
    url = URL.createObjectURL(file);
  } catch {
    return '';
  }
  try {
    const isImg = await new Promise<boolean>((resolve) => {
      const img = new Image();
      const timer = window.setTimeout(() => resolve(false), 1200);
      img.onload = () => {
        window.clearTimeout(timer);
        resolve(img.width > 0 && img.height > 0);
      };
      img.onerror = () => {
        window.clearTimeout(timer);
        resolve(false);
      };
      img.src = url;
    });
    if (isImg) return 'image/jpeg';

    const isVid = await new Promise<boolean>((resolve) => {
      const vid = document.createElement('video');
      const timer = window.setTimeout(() => resolve(false), 1600);
      vid.preload = 'metadata';
      vid.muted = true;
      vid.playsInline = true;
      vid.onloadedmetadata = () => {
        window.clearTimeout(timer);
        resolve(true);
      };
      vid.onerror = () => {
        window.clearTimeout(timer);
        resolve(false);
      };
      vid.src = url;
    });
    if (isVid) return 'video/mp4';
    return '';
  } finally {
    URL.revokeObjectURL(url);
  }
}

function loadImageElementFromSrc(src: string, timeoutMs = 5000): Promise<HTMLImageElement> {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    const timeoutId = window.setTimeout(() => {
      el.src = '';
      reject(new Error('IMAGE_DECODE_TIMEOUT'));
    }, timeoutMs);
    el.onload = () => {
      window.clearTimeout(timeoutId);
      resolve(el);
    };
    el.onerror = () => {
      window.clearTimeout(timeoutId);
      reject(new Error('IMAGE_DECODE_FAILED'));
    };
    el.src = src;
  });
}

async function optimizeImageWithCanvas(
  file: File,
  mimeType: string
): Promise<{
  base64Data: string;
  outputMimeType: string;
  previewUrl: string;
} | null> {
  if (typeof document === 'undefined') return null;

  let canvas: HTMLCanvasElement | null = null;
  let thumbCanvas: HTMLCanvasElement | null = null;
  let bitmap: ImageBitmap | null = null;
  let objectUrl: string | null = null;
  let imgEl: HTMLImageElement | null = null;

  try {
    let source: CanvasImageSource | null = null;
    let srcW = 0;
    let srcH = 0;

    // 1. Hardware-scaled createImageBitmap (prevents OOM on high-MP phone cameras)
    if (typeof createImageBitmap === 'function') {
      try {
        bitmap = await createImageBitmap(file, {
          resizeWidth: 1600,
          resizeQuality: 'high',
        } as ImageBitmapOptions);
        source = bitmap;
        srcW = bitmap.width;
        srcH = bitmap.height;
      } catch {
        try {
          bitmap = await createImageBitmap(file);
          source = bitmap;
          srcW = bitmap.width;
          srcH = bitmap.height;
        } catch {
          bitmap = null;
        }
      }
    }

    // 2. ObjectURL -> <img>
    if (!source && typeof Image !== 'undefined' && typeof URL !== 'undefined') {
      try {
        objectUrl = URL.createObjectURL(file);
        imgEl = await loadImageElementFromSrc(objectUrl, 4500);
        source = imgEl;
        srcW = imgEl.naturalWidth || imgEl.width;
        srcH = imgEl.naturalHeight || imgEl.height;
      } catch {
        imgEl = null;
      }
    }

    // 3. FileReader DataURL -> <img> fallback for strict Android WebViews / content:// URIs
    if (!source && typeof Image !== 'undefined' && file.size <= 25 * 1024 * 1024) {
      try {
        const dataUrl = await readBlobAsDataUrl(file);
        if (dataUrl) {
          imgEl = await loadImageElementFromSrc(dataUrl, 6000);
          source = imgEl;
          srcW = imgEl.naturalWidth || imgEl.width || (mimeType === 'image/svg+xml' ? 1024 : 0);
          srcH = imgEl.naturalHeight || imgEl.height || (mimeType === 'image/svg+xml' ? 1024 : 0);
        }
      } catch {
        imgEl = null;
      }
    }

    if (!source || srcW <= 0 || srcH <= 0) return null;

    canvas = document.createElement('canvas');
    const keepPng = mimeType === 'image/png' && file.size <= 900_000;
    const passes: Array<{ maxDim: number; quality: number; mime: string }> = keepPng
      ? [
          { maxDim: 1440, quality: 1, mime: 'image/png' },
          { maxDim: 1200, quality: 0.82, mime: 'image/jpeg' },
          { maxDim: 960, quality: 0.72, mime: 'image/jpeg' },
        ]
      : [
          { maxDim: 1440, quality: 0.84, mime: 'image/jpeg' },
          { maxDim: 1152, quality: 0.74, mime: 'image/jpeg' },
          { maxDim: 900, quality: 0.62, mime: 'image/jpeg' },
          { maxDim: 720, quality: 0.52, mime: 'image/jpeg' },
        ];

    let bestBase64 = '';
    let bestMime = 'image/jpeg';
    let finalW = 1;
    let finalH = 1;

    for (const pass of passes) {
      const uploadScale = Math.min(1, pass.maxDim / Math.max(srcW, srcH, 1));
      const uw = Math.max(1, Math.round(srcW * uploadScale));
      const uh = Math.max(1, Math.round(srcH * uploadScale));
      canvas.width = uw;
      canvas.height = uh;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;

      if (pass.mime !== 'image/png') {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, uw, uh);
      } else {
        ctx.clearRect(0, 0, uw, uh);
      }
      ctx.drawImage(source, 0, 0, uw, uh);

      const fullDataUrl = canvas.toDataURL(
        pass.mime,
        pass.mime === 'image/png' ? undefined : pass.quality
      );
      const commaIdx = fullDataUrl.indexOf(',');
      const b64 = commaIdx >= 0 ? fullDataUrl.slice(commaIdx + 1) : '';
      if (b64) {
        bestBase64 = b64;
        bestMime = pass.mime;
        finalW = uw;
        finalH = uh;
        if (b64.length <= 2_300_000) {
          break;
        }
      }
    }

    if (!bestBase64) return null;

    const thumbMax = 320;
    const thumbScale = Math.min(1, thumbMax / Math.max(finalW, finalH, 1));
    const tw = Math.max(1, Math.round(finalW * thumbScale));
    const th = Math.max(1, Math.round(finalH * thumbScale));
    thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = tw;
    thumbCanvas.height = th;
    const tctx = thumbCanvas.getContext('2d');
    let previewUrl = '';
    if (tctx && canvas) {
      tctx.drawImage(canvas, 0, 0, tw, th);
      previewUrl = thumbCanvas.toDataURL('image/jpeg', 0.72);
    }

    return { base64Data: bestBase64, outputMimeType: bestMime, previewUrl };
  } catch {
    return null;
  } finally {
    if (bitmap && typeof bitmap.close === 'function') {
      bitmap.close();
    }
    if (imgEl) {
      imgEl.onload = null;
      imgEl.onerror = null;
      imgEl.src = '';
    }
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
    if (thumbCanvas) {
      thumbCanvas.width = 0;
      thumbCanvas.height = 0;
    }
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
    }
  }
}

function createVideoThumbnail(file: File, maxDim = 320): Promise<string> {
  if (typeof document === 'undefined' || typeof URL === 'undefined') {
    return Promise.resolve('');
  }
  return new Promise((resolve) => {
    let url = '';
    try {
      url = URL.createObjectURL(file);
    } catch {
      resolve('');
      return;
    }
    const video = document.createElement('video');
    let settled = false;

    const finish = (thumb: string) => {
      if (settled) return;
      settled = true;
      video.onloadeddata = null;
      video.oncanplay = null;
      video.onseeked = null;
      video.onerror = null;
      try {
        video.removeAttribute('src');
        video.load();
      } catch {
        // Ignore cleanup failure
      }
      URL.revokeObjectURL(url);
      resolve(thumb);
    };

    const timer = window.setTimeout(() => finish(''), 1800);

    const captureFrame = () => {
      try {
        const vw = video.videoWidth || 320;
        const vh = video.videoHeight || 180;
        const scale = Math.min(1, maxDim / Math.max(vw, vh, 1));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(vw * scale));
        canvas.height = Math.max(1, Math.round(vh * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          finish('');
          return;
        }
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const thumb = canvas.toDataURL('image/jpeg', 0.68);
        canvas.width = 0;
        canvas.height = 0;
        finish(thumb);
      } catch {
        finish('');
      }
    };

    const trySeekOrCapture = () => {
      try {
        if (
          video.duration &&
          Number.isFinite(video.duration) &&
          video.duration > 0.25 &&
          video.currentTime < 0.1
        ) {
          video.currentTime = Math.min(0.4, video.duration / 3);
        } else {
          window.clearTimeout(timer);
          captureFrame();
        }
      } catch {
        window.clearTimeout(timer);
        captureFrame();
      }
    };

    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    video.onloadeddata = trySeekOrCapture;
    video.oncanplay = trySeekOrCapture;
    video.onseeked = () => {
      window.clearTimeout(timer);
      captureFrame();
    };
    video.onerror = () => {
      window.clearTimeout(timer);
      finish('');
    };
    video.src = url;
  });
}

async function readHeaderBytes(file: File): Promise<Uint8Array | undefined> {
  try {
    const slice = typeof file.slice === 'function' ? file.slice(0, 256) : file;
    const buf = await readBlobAsArrayBuffer(slice);
    return new Uint8Array(buf);
  } catch {
    return undefined;
  }
}

async function readSafeUint8Array(file: File): Promise<Uint8Array | undefined> {
  try {
    const ab = await readBlobAsArrayBuffer(file);
    return new Uint8Array(ab);
  } catch {
    return undefined;
  }
}

export async function prepareMediaFiles(
  files: File[],
  existingCount = 0
): Promise<{ items: PreparedMediaPayload[]; error?: string }> {
  const availableSlots = Math.max(0, MAX_MEDIA_FILES - existingCount);
  if (availableSlots === 0) {
    return {
      items: [],
      error: `يمكنك إرفاق ${MAX_MEDIA_FILES} ملفات كحد أقصى في الرسالة الواحدة.`,
    };
  }

  const selected = files.slice(0, availableSlots);
  const items: PreparedMediaPayload[] = [];

  for (const file of selected) {
    let resolvedMime = resolveMediaMimeType(file);
    if (!resolvedMime) {
      const header = await readHeaderBytes(file);
      resolvedMime = resolveMediaMimeType(file, header);
    }
    if (!resolvedMime) {
      resolvedMime = await probeMediaViaDom(file);
    }

    const kind = getMediaKind(resolvedMime);
    if (!kind) {
      return {
        items,
        error: `نوع الملف "${file.name || 'المختار'}" غير مدعوم. يرجى اختيار صور أو فيديوهات فقط.`,
      };
    }

    const maxAllowed =
      kind === 'image' ? MAX_IMAGE_FILE_BYTES : MAX_VIDEO_FILE_BYTES;
    if (file.size > maxAllowed) {
      return {
        items,
        error: `حجم الملف "${file.name}" يتجاوز الحد المسموح (${Math.round(
          maxAllowed / (1024 * 1024)
        )} ميجابايت).`,
      };
    }

    if (file.size === 0) {
      const probedBytes = await readSafeUint8Array(file);
      if (!probedBytes || probedBytes.byteLength === 0) {
        return {
          items,
          error: `الملف "${file.name || 'المختار'}" فارغ أو لم يكتمل تنزيله على جهازك بعد.`,
        };
      }
    }

    if (kind === 'image') {
      const optimized = await optimizeImageWithCanvas(file, resolvedMime);
      if (optimized && optimized.base64Data) {
        items.push({
          attachment: {
            id: `media-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            kind,
            name: file.name || 'image.jpg',
            mimeType: optimized.outputMimeType,
            previewUrl: optimized.previewUrl || undefined,
          },
          base64Data: optimized.base64Data,
        });
        continue;
      }

      if (!isGeminiNativeImageMime(resolvedMime)) {
        return {
          items,
          error: `تعذر تحويل الصورة "${file.name || 'المختارة'}" في هذا المتصفح. جرّب إرسال صورة بصيغة JPG أو PNG أو WebP.`,
        };
      }

      if (file.size > 0 && file.size <= INLINE_THRESHOLD_BYTES) {
        const base64Data = await readBlobAsBase64(file);
        if (!base64Data) {
          return { items, error: `تعذر تجهيز الصورة "${file.name}".` };
        }
        items.push({
          attachment: {
            id: `media-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            kind,
            name: file.name || 'image.jpg',
            mimeType: resolvedMime,
          },
          base64Data,
        });
        continue;
      }

      // Eagerly buffer non-decoded images (e.g. large HEIC) right on selection so Android content:// handles don't expire
      const bufferedBytes =
        file.size <= EAGER_BUFFER_MAX_BYTES ? await readSafeUint8Array(file) : undefined;
      items.push({
        attachment: {
          id: `media-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          kind,
          name: file.name || 'image.heic',
          mimeType: resolvedMime,
        },
        bufferedBytes,
        rawFile: file,
      });
      continue;
    }

    const previewUrl = await createVideoThumbnail(file);
    if (file.size > 0 && file.size <= INLINE_THRESHOLD_BYTES) {
      try {
        const base64Data = await readBlobAsBase64(file);
        if (base64Data) {
          items.push({
            attachment: {
              id: `media-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              kind,
              name: file.name || 'video.mp4',
              mimeType: resolvedMime,
              previewUrl: previewUrl || undefined,
            },
            base64Data,
          });
          continue;
        }
      } catch {
        // Fall through to bufferedBytes / rawFile
      }
    }

    // Eagerly read <= 20MB videos into RAM immediately so Android Chrome/Xiaomi/Samsung content:// permissions never fail later
    const bufferedBytes =
      file.size <= EAGER_BUFFER_MAX_BYTES ? await readSafeUint8Array(file) : undefined;
    items.push({
      attachment: {
        id: `media-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        kind,
        name: file.name || 'video.mp4',
        mimeType: resolvedMime,
        previewUrl: previewUrl || undefined,
      },
      bufferedBytes,
      rawFile: file,
    });
  }

  return { items };
}

export async function safeParseJson(res: Response): Promise<Record<string, unknown>> {
  const raw = await res.text();
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
}

async function uploadSingleChunkWithFallback(
  uploadId: string,
  index: number,
  chunkBytes: Uint8Array
): Promise<void> {
  const qs = `uploadId=${encodeURIComponent(uploadId)}&index=${index}`;
  const rawBlob = new Blob([new Uint8Array(chunkBytes)], {
    type: 'application/octet-stream',
  });

  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25_000);
    try {
      const res = await fetch(`/api/media/upload-chunk?${qs}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: rawBlob,
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (res.ok) return;
    } catch {
      clearTimeout(timer);
      // Retry or fall through to JSON base64 chunk endpoint
    }
    await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
  }

  // Fallback for strict mobile proxies / WebViews that strip binary octet-stream bodies
  const b64Chunk = uint8ToBase64Chunked(chunkBytes);
  for (let attempt = 0; attempt < 3; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25_000);
    try {
      const jsonRes = await fetch('/api/media/upload-chunk-json', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          uploadId,
          index,
          data: b64Chunk,
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (jsonRes.ok) return;
    } catch {
      clearTimeout(timer);
      // Retry JSON fallback with backoff
    }
    await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
  }

  throw new Error('تعذر رفع الملف إلى الخادم. تأكد من اتصالك بالشبكة.');
}

export async function pollUploadedMediaUntilActive(
  initial: {
    fileUri?: string;
    mimeType: string;
    geminiFileName?: string;
    state?: string;
  },
  fetchImpl: typeof fetch = fetch,
  pollIntervalMs = 1500,
  maxAttempts = 60
): Promise<{ fileUri: string; mimeType: string; geminiFileName?: string }> {
  if (
    initial.fileUri &&
    initial.state !== 'PROCESSING' &&
    initial.state !== 'FAILED'
  ) {
    return {
      fileUri: initial.fileUri,
      mimeType: initial.mimeType,
      geminiFileName: initial.geminiFileName,
    };
  }

  if (initial.state === 'FAILED') {
    throw new Error('فشلت معالجة الفيديو أو الصورة على الخادم.');
  }

  if (!initial.geminiFileName) {
    if (initial.fileUri) {
      return {
        fileUri: initial.fileUri,
        mimeType: initial.mimeType,
      };
    }
    throw new Error('تعذر تجهيز الفيديو أو الصورة للمعالجة.');
  }

  let latestUri = initial.fileUri || '';
  let latestMime = initial.mimeType;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (pollIntervalMs > 0) {
      await new Promise((r) => setTimeout(r, pollIntervalMs));
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const statusRes = await fetchImpl('/api/media/upload-status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({ geminiFileName: initial.geminiFileName }),
      });
      clearTimeout(timer);
      const data = await safeParseJson(statusRes);
      if (!statusRes.ok) {
        if (statusRes.status >= 400 && statusRes.status < 500) {
          throw new Error(
            typeof data.error === 'string'
              ? data.error
              : 'تعذر تجهيز الفيديو أو الصورة للمعالجة.'
          );
        }
        continue;
      }
      if (typeof data.fileUri === 'string' && data.fileUri) {
        latestUri = data.fileUri;
      }
      if (typeof data.mimeType === 'string' && data.mimeType) {
        latestMime = data.mimeType;
      }
      if (data.state === 'FAILED') {
        throw new Error(
          typeof data.error === 'string'
            ? data.error
            : 'تعذر معالجة صيغة هذا الفيديو أو الصورة.'
        );
      }
      if (data.state === 'ACTIVE' && latestUri) {
        return {
          fileUri: latestUri,
          mimeType: latestMime,
          geminiFileName: initial.geminiFileName,
        };
      }
    } catch (err) {
      clearTimeout(timer);
      if (err instanceof Error && err.message.includes('تعذر')) {
        throw err;
      }
      // Transient polling glitch — keep retrying
    }
  }

  if (latestUri) {
    return {
      fileUri: latestUri,
      mimeType: latestMime,
      geminiFileName: initial.geminiFileName,
    };
  }
  throw new Error('استغرقت معالجة الفيديو وقتاً طويلاً. جرّب مقطعاً أقصر قليلاً.');
}

export async function serializeMediaPayloadsForRequest(
  mediaItems: PreparedMediaPayload[]
): Promise<SerializedMediaAttachmentPayload[]> {
  const results: SerializedMediaAttachmentPayload[] = [];

  for (const item of mediaItems) {
    if (item.base64Data && item.base64Data.length > 0 && !item.rawFile && !item.bufferedBytes) {
      results.push({
        kind: item.attachment.kind,
        name: item.attachment.name,
        mimeType: normalizeServerCompatibleMime(item.attachment.mimeType),
        data: item.base64Data,
      });
      continue;
    }

    const totalSize = item.bufferedBytes?.byteLength ?? item.rawFile?.size ?? 0;
    if (totalSize > INLINE_THRESHOLD_BYTES && (item.bufferedBytes || item.rawFile)) {
      const uploadId = `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
      const totalChunks = Math.max(1, Math.ceil(totalSize / CHUNK_SIZE_BYTES));
      const CONCURRENCY = 2;

      for (let batchStart = 0; batchStart < totalChunks; batchStart += CONCURRENCY) {
        const batchIndices: number[] = [];
        for (let k = batchStart; k < Math.min(totalChunks, batchStart + CONCURRENCY); k++) {
          batchIndices.push(k);
        }
        await Promise.all(
          batchIndices.map(async (idx) => {
            const start = idx * CHUNK_SIZE_BYTES;
            const end = Math.min(totalSize, start + CHUNK_SIZE_BYTES);
            let chunkBytes: Uint8Array;
            if (item.bufferedBytes) {
              chunkBytes = item.bufferedBytes.subarray(start, end);
            } else {
              const slice = item.rawFile!.slice(start, end);
              const ab = await readBlobAsArrayBuffer(slice);
              chunkBytes = new Uint8Array(ab);
            }
            await uploadSingleChunkWithFallback(uploadId, idx, chunkBytes);
          })
        );
      }

      const completeController = new AbortController();
      const completeTimer = setTimeout(() => completeController.abort(), 90_000);
      const completeRes = await fetch('/api/media/upload-complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: completeController.signal,
        body: JSON.stringify({
          uploadId,
          totalChunks,
          mimeType: normalizeServerCompatibleMime(item.attachment.mimeType),
          name: item.attachment.name,
        }),
      }).finally(() => clearTimeout(completeTimer));
      const completeData = await safeParseJson(completeRes);
      if (!completeRes.ok || typeof completeData.fileUri !== 'string') {
        throw new Error(
          typeof completeData.error === 'string'
            ? completeData.error
            : 'تعذر تجهيز الفيديو أو الصورة للمعالجة.'
        );
      }

      const activeMedia = await pollUploadedMediaUntilActive({
        fileUri: completeData.fileUri,
        mimeType:
          typeof completeData.mimeType === 'string'
            ? completeData.mimeType
            : normalizeServerCompatibleMime(item.attachment.mimeType),
        geminiFileName:
          typeof completeData.geminiFileName === 'string'
            ? completeData.geminiFileName
            : undefined,
        state: typeof completeData.state === 'string' ? completeData.state : undefined,
      });

      results.push({
        kind: item.attachment.kind,
        name: item.attachment.name,
        mimeType: activeMedia.mimeType,
        fileUri: activeMedia.fileUri,
        geminiFileName: activeMedia.geminiFileName,
      });
      continue;
    }

    if (item.base64Data) {
      results.push({
        kind: item.attachment.kind,
        name: item.attachment.name,
        mimeType: normalizeServerCompatibleMime(item.attachment.mimeType),
        data: item.base64Data,
      });
    } else if (item.bufferedBytes) {
      results.push({
        kind: item.attachment.kind,
        name: item.attachment.name,
        mimeType: normalizeServerCompatibleMime(item.attachment.mimeType),
        data: uint8ToBase64Chunked(item.bufferedBytes),
      });
    } else if (item.rawFile) {
      const base64Data = await readBlobAsBase64(item.rawFile);
      results.push({
        kind: item.attachment.kind,
        name: item.attachment.name,
        mimeType: normalizeServerCompatibleMime(item.attachment.mimeType),
        data: base64Data,
      });
    }
  }

  return results;
}
