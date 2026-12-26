import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  FileArchive,
  HardDriveDownload,
  Loader2,
  ShieldCheck,
  WifiOff,
  X,
} from 'lucide-react';
import {
  cancelActiveModelDownload,
  downloadLocalAiModel,
  exportCompressedNawaBundle,
} from '../utils/localAiClient';
import {
  detectWebGPUSupport,
  formatBytesArabic,
  getRecommendedModelId,
  getStorageQuotaSummary,
  isModelCachedInBrowser,
  OFFLINE_MODEL_CATALOG,
  requestPersistentBrowserStorage,
  type AggregateDownloadProgress,
} from '../utils/offlineModelCatalog';
import type { Conversation } from '../utils/conversations';
import type { MemoryEntry } from '../utils/memoryEngine';

interface OfflineDownloadModalProps {
  isOpen: boolean;
  onClose: () => void;
  downloadedModelId: string | null;
  onModelDownloaded: (modelId: string) => void;
  forceLocalAi: boolean;
  onToggleForceLocalAi: (enabled: boolean) => void;
  agentId: string;
  entries: MemoryEntry[];
  conversations: Conversation[];
}

export function OfflineDownloadModal({
  isOpen,
  onClose,
  downloadedModelId,
  onModelDownloaded,
  forceLocalAi,
  onToggleForceLocalAi,
  agentId,
  entries,
  conversations,
}: OfflineDownloadModalProps) {
  const [hasWebGPU, setHasWebGPU] = useState<boolean | null>(null);
  const [selectedModelId, setSelectedModelId] = useState<string>(
    downloadedModelId || 'onnx-community/Qwen2.5-1.5B-Instruct'
  );
  const [storageInfo, setStorageInfo] = useState<{
    quotaBytes: number;
    usageBytes: number;
    persisted: boolean;
  } | null>(null);
  const [isDownloading, setIsDownloading] = useState(false);
  const [progress, setProgress] = useState<AggregateDownloadProgress | null>(
    null
  );
  const [statusMessage, setStatusMessage] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);
  const [cachedMap, setCachedMap] = useState<Record<string, boolean>>({});
  const [isExportingGz, setIsExportingGz] = useState(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;

    void (async () => {
      const gpu = await detectWebGPUSupport();
      const quota = await getStorageQuotaSummary();
      const cacheStatuses: Record<string, boolean> = {};
      for (const opt of OFFLINE_MODEL_CATALOG) {
        cacheStatuses[opt.id] = await isModelCachedInBrowser(opt.id);
      }

      if (cancelled) return;
      setHasWebGPU(gpu);
      setStorageInfo(quota);
      setCachedMap(cacheStatuses);
      if (!downloadedModelId) {
        setSelectedModelId(getRecommendedModelId(gpu));
      } else {
        setSelectedModelId(downloadedModelId);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isOpen, downloadedModelId]);

  if (!isOpen) return null;

  const selectedOption =
    OFFLINE_MODEL_CATALOG.find((m) => m.id === selectedModelId) ??
    OFFLINE_MODEL_CATALOG[0];

  const isSelectedReady =
    downloadedModelId === selectedModelId || Boolean(cachedMap[selectedModelId]);

  const handleStartDownload = async () => {
    if (isDownloading) return;
    setStatusMessage(null);
    setIsDownloading(true);
    setProgress({
      loadedBytes: 0,
      totalBytes: selectedOption.approxBytes,
      percent: 0,
      activeFile: '',
    });

    try {
      const persisted = await requestPersistentBrowserStorage();
      const updatedQuota = await getStorageQuotaSummary();
      setStorageInfo({ ...updatedQuota, persisted });

      const result = await downloadLocalAiModel(selectedModelId, (prog) => {
        setProgress(prog);
      });

      setCachedMap((prev) => ({ ...prev, [result.modelId]: true }));
      onModelDownloaded(result.modelId);
      setStatusMessage({
        kind: 'success',
        text: 'تم تحميل النسخة المضغوطة وحفظ نواة بالكامل داخل المتصفح. يمكنك التحدث معها الآن حتى بدون إنترنت.',
      });
    } catch (err) {
      setStatusMessage({
        kind: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'تعذر إكمال التحميل حالياً. يرجى المحاولة مجدداً.',
      });
    } finally {
      setIsDownloading(false);
    }
  };

  const handleCancelDownload = () => {
    cancelActiveModelDownload();
    setIsDownloading(false);
    setProgress(null);
    setStatusMessage({
      kind: 'error',
      text: 'تم إيقاف التحميل.',
    });
  };

  const handleExportGzipBundle = async () => {
    if (isExportingGz) return;
    setIsExportingGz(true);
    setExportStatus(null);
    try {
      const res = await exportCompressedNawaBundle({
        agentId,
        entries,
        conversations,
        downloadedModelId,
      });
      setExportStatus(
        `تم ضغط وتنزيل الملف (${formatBytesArabic(res.compressedBytes)}) بنجاح.`
      );
    } catch {
      setExportStatus('تعذر إنشاء الحزمة المضغوطة حالياً.');
    } finally {
      setIsExportingGz(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[1px]"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isDownloading) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="offline-download-title"
        className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <HardDriveDownload
              className="h-5 w-5 text-teal-700 shrink-0"
              aria-hidden="true"
            />
            <h2
              id="offline-download-title"
              className="text-base font-bold text-slate-900"
            >
              تحميل نواة بالكامل للعمل بدون إنترنت
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isDownloading}
            aria-label="إغلاق نافذة التحميل بدون نت"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <p className="mt-3 text-sm leading-relaxed text-slate-600">
          اضغط لتحميل محرك الذكاء الاصطناعي الكامل مضغوطاً وحفظه داخل متصفحك
          (يدعم الأحجام الكبيرة حتى 4 جيجابايت عبر التخزين الدائم)، لتتحدث مع
          نواة بذكاء كامل وبنفس شخصيتها حتى عند انقطاع الإنترنت.
        </p>

        {/* Device & storage readiness summary */}
        <div className="mt-4 grid grid-cols-1 gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs sm:grid-cols-2">
          <div className="flex items-center gap-2 text-slate-700">
            <Cpu className="h-4 w-4 text-teal-700 shrink-0" aria-hidden="true" />
            <span>
              المعالج الرسومي:{' '}
              <strong className="font-semibold text-slate-900">
                {hasWebGPU === null
                  ? 'جاري الفحص...'
                  : hasWebGPU
                  ? 'WebGPU متاح (تسريع كامل)'
                  : 'وضع المعالج (WASM)'}
              </strong>
            </span>
          </div>
          <div className="flex items-center gap-2 text-slate-700">
            <ShieldCheck
              className="h-4 w-4 text-teal-700 shrink-0"
              aria-hidden="true"
            />
            <span>
              المساحة المتاحة:{' '}
              <strong className="font-semibold text-slate-900 font-mono-tabular">
                {storageInfo && storageInfo.quotaBytes > 0
                  ? formatBytesArabic(
                      Math.max(0, storageInfo.quotaBytes - storageInfo.usageBytes)
                    )
                  : 'تخزين دائم نشط'}
              </strong>
            </span>
          </div>
        </div>

        {/* Compressed model tiers */}
        <div
          className="mt-4 space-y-2"
          role="radiogroup"
          aria-label="اختيار حجم النسخة المضغوطة"
        >
          {OFFLINE_MODEL_CATALOG.map((option) => {
            const isSelected = selectedModelId === option.id;
            const isCached =
              downloadedModelId === option.id || Boolean(cachedMap[option.id]);
            const incompatibleWebGPU = option.requiresWebGPU && hasWebGPU === false;

            return (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={isSelected}
                disabled={isDownloading}
                onClick={() => {
                  setSelectedModelId(option.id);
                  setStatusMessage(null);
                }}
                className={`flex w-full items-start justify-between gap-3 rounded-xl border p-3.5 text-right transition-colors disabled:opacity-60 ${
                  isSelected
                    ? 'border-teal-700 bg-teal-50/50'
                    : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/70'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900">
                      {option.name}
                    </span>
                    {isCached && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-teal-100 px-2 py-0.5 text-[11px] font-medium text-teal-800">
                        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                        <span>محمّلة</span>
                      </span>
                    )}
                    {option.recommended && !isCached && (
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                        موصى به
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600">
                    {option.subtitle}
                  </p>
                  {incompatibleWebGPU && (
                    <p className="mt-1 text-[11px] font-medium text-amber-700">
                      يتطلب متصفحاً يدعم WebGPU؛ يُفضّل اختيار النسخة المتوازنة أو
                      الخفيفة على هذا الجهاز.
                    </p>
                  )}
                </div>

                <span className="shrink-0 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 tabular-nums">
                  {option.sizeLabel}
                </span>
              </button>
            );
          })}
        </div>

        {/* Live download progress */}
        {isDownloading && progress && (
          <div
            data-testid="offline-download-progress"
            className="mt-4 rounded-xl border border-teal-200 bg-teal-50/40 p-3.5"
          >
            <div className="flex items-center justify-between text-xs font-medium text-teal-900">
              <span className="inline-flex items-center gap-1.5">
                <Loader2
                  className="h-3.5 w-3.5 animate-spin shrink-0"
                  aria-hidden="true"
                />
                <span>جاري التحميل والضغط والحفظ محلياً...</span>
              </span>
              <span className="font-mono-tabular font-bold">
                {progress.percent}%
              </span>
            </div>

            <div className="mt-2 h-2.5 w-full overflow-hidden rounded-md bg-teal-100">
              <div
                className="h-full bg-teal-700 transition-all duration-300"
                style={{ width: `${Math.max(3, progress.percent)}%` }}
              />
            </div>

            <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-slate-600">
              <span dir="ltr" className="truncate font-mono-tabular">
                {progress.activeFile || selectedOption.id}
              </span>
              <span className="shrink-0 font-mono-tabular">
                {formatBytesArabic(progress.loadedBytes)} /{' '}
                {formatBytesArabic(progress.totalBytes)}
              </span>
            </div>
          </div>
        )}

        {statusMessage && (
          <p
            role="status"
            className={`mt-3 rounded-xl border px-3.5 py-2.5 text-xs font-medium leading-relaxed ${
              statusMessage.kind === 'success'
                ? 'border-teal-200 bg-teal-50 text-teal-800'
                : 'border-red-200 bg-red-50 text-red-700'
            }`}
          >
            {statusMessage.text}
          </p>
        )}

        {/* Primary download / cancel buttons */}
        <div className="mt-4 flex flex-wrap items-center gap-2.5">
          {isDownloading ? (
            <button
              type="button"
              onClick={handleCancelDownload}
              className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-xl border border-red-300 bg-red-50 px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-100"
            >
              <X className="h-4 w-4" aria-hidden="true" />
              <span>إلغاء التحميل</span>
            </button>
          ) : (
            <button
              type="button"
              data-testid="start-offline-model-download-btn"
              onClick={() => void handleStartDownload()}
              className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-teal-800"
            >
              {isSelectedReady ? (
                <>
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>إعادة التحقق / تحديث النسخة المحمّلة</span>
                </>
              ) : (
                <>
                  <HardDriveDownload
                    className="h-4 w-4 shrink-0"
                    aria-hidden="true"
                  />
                  <span>بدء التحميل المضغوط وحفظ نواة بدون نت</span>
                </>
              )}
            </button>
          )}
        </div>

        {/* Instant local offline-engine switch once a model is downloaded */}
        {downloadedModelId && (
          <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-3">
            <div className="flex items-start gap-2.5">
              <WifiOff
                className="mt-0.5 h-4 w-4 text-teal-700 shrink-0"
                aria-hidden="true"
              />
              <div>
                <p className="text-xs font-semibold text-slate-900">
                  التحدث عبر النسخة المحمّلة دائماً
                </p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500">
                  تعمل تلقائياً عند انقطاع الإنترنت، ويمكنك تفعيلها الآن للاعتماد
                  على جهازك فقط.
                </p>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={forceLocalAi}
              data-testid="toggle-force-local-ai-btn"
              onClick={() => onToggleForceLocalAi(!forceLocalAi)}
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-md transition-colors ${
                forceLocalAi ? 'bg-teal-700' : 'bg-slate-300'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded bg-white transition-transform ${
                  forceLocalAi ? '-translate-x-6' : '-translate-x-1'
                }`}
              />
            </button>
          </div>
        )}

        {/* Portable gzip archive export */}
        <div className="mt-4 border-t border-slate-200 pt-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-slate-800">
                تنزيل نسخة مضغوطة كملف (.gz)
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500">
                حزمة مضغوطة لحفظ محادثاتك وإعدادات نواة على جهازك.
              </p>
            </div>
            <button
              type="button"
              data-testid="export-gzip-bundle-btn"
              disabled={isExportingGz}
              onClick={() => void handleExportGzipBundle()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-45 whitespace-nowrap shrink-0"
            >
              {isExportingGz ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <FileArchive
                  className="h-3.5 w-3.5 text-teal-700"
                  aria-hidden="true"
                />
              )}
              <span>تنزيل ملف مضغوط</span>
            </button>
          </div>
          {exportStatus && (
            <p
              data-testid="gzip-export-status"
              className="mt-2 text-[11px] font-medium text-teal-700"
            >
              {exportStatus}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
