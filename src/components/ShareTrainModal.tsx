import { useState } from 'react';
import { Check, Copy, Link2, RefreshCw, X } from 'lucide-react';

interface ShareTrainModalProps {
  isOpen: boolean;
  onClose: () => void;
  agentId: string;
  onSyncNow: () => Promise<number>;
  isSyncing: boolean;
  lastSyncedCount: number | null;
}

export function ShareTrainModal({
  isOpen,
  onClose,
  agentId,
  onSyncNow,
  isSyncing,
  lastSyncedCount,
}: ShareTrainModalProps) {
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  if (!isOpen) return null;

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const publicTrainUrl = `${origin}/train/${encodeURIComponent(agentId)}`;
  const apiTrainUrl = `${origin}/api/agent/${encodeURIComponent(agentId)}/train`;

  const aiPromptText = [
    `أريدك أن تدرب الوكيل الذكي الخاص بي عبر هذا الرابط العام: ${publicTrainUrl}`,
    `أرسل POST JSON إلى ${apiTrainUrl} بالصيغة: {"pairs": [{"key": "السؤال أو المدخل", "value": "الرد المطلوب"}]}`,
    `أو افتح/أنشئ رابط التدريب المباشر: ${publicTrainUrl}?key=السؤال&value=الرد`,
  ].join('\n');

  const copyText = async (text: string, which: 'link' | 'prompt') => {
    try {
      await navigator.clipboard.writeText(text);
      if (which === 'link') {
        setCopiedLink(true);
        window.setTimeout(() => setCopiedLink(false), 2000);
      } else {
        setCopiedPrompt(true);
        window.setTimeout(() => setCopiedPrompt(false), 2000);
      }
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[1px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="share-train-title"
        className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Link2 className="h-5 w-5 text-teal-700 shrink-0" aria-hidden="true" />
            <h2
              id="share-train-title"
              className="text-base font-bold text-slate-900"
            >
              رابط التدريب العام للوكيل
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق نافذة رابط التدريب"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <p className="mt-2.5 text-sm leading-relaxed text-slate-600">
          انسخ هذا الرابط العام وأعطه لأي نموذج ذكاء اصطناعي (مثل ChatGPT أو
          Claude أو Gemini) أو لأي شخص ليقوم بتدريب وكيلك مباشرة في الخلفية.
        </p>

        {/* Public URL Copy Box */}
        <div className="mt-4 space-y-2">
          <label
            htmlFor="public-train-url-input"
            className="block text-xs font-semibold text-slate-700"
          >
            الرابط العام لبوابة التدريب:
          </label>
          <div className="flex items-center gap-2">
            <input
              id="public-train-url-input"
              type="text"
              readOnly
              dir="ltr"
              value={publicTrainUrl}
              onFocus={(e) => e.currentTarget.select()}
              className="h-10 min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 text-left text-xs text-slate-800 font-mono-tabular focus:border-teal-700 focus:outline-none"
            />
            <button
              type="button"
              data-testid="copy-public-link-btn"
              onClick={() => void copyText(publicTrainUrl, 'link')}
              className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-teal-700 px-4 text-xs font-medium text-white transition-colors hover:bg-teal-800 whitespace-nowrap shrink-0"
            >
              {copiedLink ? (
                <>
                  <Check className="h-4 w-4" aria-hidden="true" />
                  <span>تم النسخ</span>
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4" aria-hidden="true" />
                  <span>نسخ الرابط</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Ready prompt for any AI */}
        <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-700">
              رسالة جاهزة للصق في أي AI:
            </span>
            <button
              type="button"
              onClick={() => void copyText(aiPromptText, 'prompt')}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
            >
              {copiedPrompt ? (
                <>
                  <Check className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
                  <span>تم نسخ الأمر</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
                  <span>نسخ رسالة التدريب</span>
                </>
              )}
            </button>
          </div>
          <pre
            dir="rtl"
            className="overflow-x-auto whitespace-pre-wrap rounded-lg border border-slate-200/80 bg-white p-3 text-right font-sans text-xs leading-relaxed text-slate-700"
          >
            {aiPromptText}
          </pre>
        </div>

        {/* Sync footer */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
          <div className="text-xs text-slate-500">
            {lastSyncedCount !== null && lastSyncedCount > 0 ? (
              <span className="text-teal-700 font-medium">
                تمت مزامنة التدريبات الجديدة بنجاح
              </span>
            ) : (
              <span>
                معرّف الوكيل:{' '}
                <span className="font-mono-tabular text-slate-700">{agentId}</span>
              </span>
            )}
          </div>

          <button
            type="button"
            disabled={isSyncing}
            onClick={() => void onSyncNow()}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isSyncing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>مزامنة الآن</span>
          </button>
        </div>
      </div>
    </div>
  );
}
