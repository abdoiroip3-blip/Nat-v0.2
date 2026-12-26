import { useEffect, useState } from 'react';
import { FileCode2, Loader2, Sparkles, X } from 'lucide-react';
import {
  buildLocalScriptFromTemplate,
  ensureFilenameWithExtension,
  normalizeFileExtension,
  SCRIPT_FORMAT_CATALOG,
  type GeneratedFileItem,
} from '../utils/scriptStudio';

interface CreativeToolsModalProps {
  isOpen: boolean;
  onClose: () => void;
  isOnline: boolean;
  onInsertGeneratedResult: (payload: {
    userPromptText: string;
    replyText: string;
    generatedFiles?: GeneratedFileItem[];
  }) => void;
}

function makeAssetId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

async function fetchStudioWithTimeout(
  body: Record<string, unknown>,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch('/api/studio/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } finally {
    window.clearTimeout(timer);
  }
}

export function CreativeToolsModal({
  isOpen,
  onClose,
  isOnline,
  onInsertGeneratedResult,
}: CreativeToolsModalProps) {
  const [prompt, setPrompt] = useState('');
  const [scriptFormat, setScriptFormat] = useState('py');
  const [customFilename, setCustomFilename] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [progressNote, setProgressNote] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setLocalError(null);
  }, [isOpen]);

  if (!isOpen) return null;

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanPrompt = prompt.trim();
    if (!cleanPrompt || isGenerating) return;

    setLocalError(null);
    setIsGenerating(true);

    try {
      setProgressNote('جاري كتابة السكربت وتجهيز الصيغة...');
      const ext = normalizeFileExtension(scriptFormat);
      let scriptResult = buildLocalScriptFromTemplate(cleanPrompt, ext);

      if (isOnline) {
        const res = await fetchStudioWithTimeout(
          {
            kind: 'script',
            prompt: cleanPrompt,
            format: ext,
          },
          35_000
        );
        const data = (await res.json()) as {
          title?: string;
          filename?: string;
          content?: string;
          error?: string;
        };
        if (!res.ok) {
          throw new Error(data.error || 'تعذر إنشاء السكربت حالياً.');
        }
        if (typeof data.content === 'string' && data.content.trim()) {
          scriptResult = {
            title: data.title || scriptResult.title,
            filename: ensureFilenameWithExtension(
              customFilename.trim() || data.filename || scriptResult.filename,
              ext
            ),
            format: ext,
            content: data.content,
          };
        }
      }

      if (customFilename.trim()) {
        scriptResult.filename = ensureFilenameWithExtension(
          customFilename.trim(),
          ext
        );
      }

      const fileItem: GeneratedFileItem = {
        id: makeAssetId('file'),
        title: scriptResult.title,
        filename: scriptResult.filename,
        format: scriptResult.format,
        content: scriptResult.content,
      };

      onInsertGeneratedResult({
        userPromptText: `إنشاء ملف (.${ext}): ${cleanPrompt}`,
        replyText: `أعددت لك الملف «${scriptResult.filename}» داخل البطاقة المخصصة أدناه للنسخ والتحميل المباشر بأي صيغة.`,
        generatedFiles: [fileItem],
      });
      setPrompt('');
      setCustomFilename('');
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (err instanceof Error && err.name === 'AbortError') {
        setLocalError('استغرق الإنشاء وقتاً أطول من المتوقع. يرجى المحاولة مرة أخرى.');
      } else {
        setLocalError(msg || 'تعذر إتمام الإنشاء حالياً. حاول مجدداً.');
      }
    } finally {
      setIsGenerating(false);
      setProgressNote('');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="creative-tools-title"
      data-testid="creative-tools-modal"
    >
      <div className="flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-4 py-3.5 sm:px-5 sm:py-4">
          <div className="flex items-center gap-2">
            <FileCode2 className="h-5 w-5 text-teal-700" aria-hidden="true" />
            <h2
              id="creative-tools-title"
              className="text-base font-bold text-slate-900"
            >
              إنشاء السكربتات والملفات لنواة
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق نافذة الأدوات"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable Content Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5">
          <form onSubmit={(e) => void handleGenerate(e)} className="space-y-4">
            <div>
              <label
                htmlFor="studio-prompt-textarea"
                className="mb-1.5 block text-xs font-semibold text-slate-700"
              >
                صف السكربت أو النص أو المستند المطلوب:
              </label>
              <textarea
                id="studio-prompt-textarea"
                data-testid="studio-prompt-input"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                rows={4}
                required
                placeholder="مثال: سكربت بايثون لتنظيم الملفات أو خطاب رسمي أو ملف ترجمة"
                className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-700 focus:bg-white focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="studio-script-format-select"
                  className="mb-1 block text-xs font-medium text-slate-600"
                >
                  الصيغة المطلوبة
                </label>
                <select
                  id="studio-script-format-select"
                  data-testid="studio-script-format-select"
                  value={scriptFormat}
                  onChange={(e) => setScriptFormat(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800 focus:border-teal-700 focus:outline-none"
                >
                  {SCRIPT_FORMAT_CATALOG.map((fmt) => (
                    <option key={fmt.id} value={fmt.ext}>
                      {fmt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="studio-custom-filename"
                  className="mb-1 block text-xs font-medium text-slate-600"
                >
                  اسم الملف (اختياري)
                </label>
                <input
                  id="studio-custom-filename"
                  type="text"
                  value={customFilename}
                  onChange={(e) => setCustomFilename(e.target.value)}
                  placeholder="مثال: my_script"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800 focus:border-teal-700 focus:outline-none"
                />
              </div>
            </div>

            {localError && (
              <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">
                {localError}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
              <span className="text-xs text-slate-500">
                {progressNote ||
                  (isOnline
                    ? 'إنشاء سكربتات ومستندات للتصدير بأكثر من 20 صيغة'
                    : 'يعمل مباشرة محلياً بدون إنترنت')}
              </span>

              <button
                type="submit"
                data-testid="studio-generate-submit"
                disabled={!prompt.trim() || isGenerating}
                className="inline-flex min-h-[42px] shrink-0 items-center gap-2 whitespace-nowrap rounded-xl bg-teal-700 px-5 py-2 text-xs font-semibold text-white transition-colors hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-45"
              >
                {isGenerating ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                )}
                <span>{isGenerating ? 'جاري الإنشاء...' : 'إنشاء الملف'}</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
