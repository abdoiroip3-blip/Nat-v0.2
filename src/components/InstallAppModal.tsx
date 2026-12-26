import { useState } from 'react';
import {
  Check,
  Copy,
  Download,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  X,
} from 'lucide-react';

interface InstallAppModalProps {
  isOpen: boolean;
  onClose: () => void;
  isIOS: boolean;
  agentId: string;
  onRestoreFromAgentId: (
    rawAgentIdOrUrl: string
  ) => Promise<{ ok: boolean; message: string }>;
}

export function InstallAppModal({
  isOpen,
  onClose,
  isIOS,
  agentId,
  onRestoreFromAgentId,
}: InstallAppModalProps) {
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedId, setCopiedId] = useState(false);
  const [restoreInput, setRestoreInput] = useState('');
  const [isRestoring, setIsRestoring] = useState(false);
  const [restoreStatus, setRestoreStatus] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  if (!isOpen) return null;

  const appUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/?agent=${encodeURIComponent(agentId)}`
      : '';

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(appUrl);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleCopyAgentId = async () => {
    try {
      await navigator.clipboard.writeText(agentId);
      setCopiedId(true);
      window.setTimeout(() => setCopiedId(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleRestoreSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restoreInput.trim() || isRestoring) return;
    setIsRestoring(true);
    setRestoreStatus(null);
    const result = await onRestoreFromAgentId(restoreInput.trim());
    setRestoreStatus(result);
    if (result.ok) {
      setRestoreInput('');
    }
    setIsRestoring(false);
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
        aria-labelledby="install-modal-title"
        className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Download className="h-5 w-5 text-teal-700 shrink-0" aria-hidden="true" />
            <h2
              id="install-modal-title"
              className="text-base font-bold text-slate-900"
            >
              تثبيت نواة كتطبيق
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق نافذة التثبيت"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <p className="mt-3 text-sm leading-relaxed text-slate-600">
          التطبيق جاهز للعمل كتطبيق مستقل (PWA). تُحفظ جميع محادثاتك وتجاربك
          مع نواة تلقائياً عند التثبيت أو التحديث للنسخة الجديدة.
        </p>

        {isIOS ? (
          <ol className="mt-4 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700 list-decimal list-inside">
            <li>افتح الموقع في متصفح Safari.</li>
            <li>اضغط على أيقونة المشاركة في أسفل الشاشة.</li>
            <li>اختر «إضافة إلى الشاشة الرئيسية» (Add to Home Screen).</li>
          </ol>
        ) : (
          <ol className="mt-4 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700 list-decimal list-inside">
            <li>افتح رابط التطبيق مباشرة في نافذة المتصفح (Chrome أو Edge).</li>
            <li>
              اضغط على أيقونة التثبيت في شريط العنوان أو من قائمة المتصفح اختر
              «تثبيت التطبيق».
            </li>
          </ol>
        )}

        <div className="mt-4 flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2.5">
          <Smartphone className="h-4 w-4 text-slate-400 shrink-0" aria-hidden="true" />
          <span
            dir="ltr"
            className="min-w-0 flex-1 truncate text-left text-xs text-slate-600 font-mono-tabular"
          >
            {appUrl}
          </span>
          <button
            type="button"
            onClick={handleCopyUrl}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-teal-700 px-3 text-xs font-medium text-white hover:bg-teal-800 whitespace-nowrap shrink-0"
          >
            {copiedUrl ? (
              <>
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                <span>تم النسخ</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span>نسخ الرابط</span>
              </>
            )}
          </button>
        </div>

        {/* Cross-install / device continuity */}
        <div className="mt-5 border-t border-slate-200 pt-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
            <ShieldCheck className="h-4 w-4 text-teal-700 shrink-0" aria-hidden="true" />
            <span>استمرار محادثاتك على جهاز أو نسخة أخرى</span>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-slate-500">
            إذا فتحت التطبيق على جهاز جديد أو نسخة منفصلة، انسخ رمز نسختك
            الحالي أو أدخل رمز نسختك السابقة لاستعادة كل المحادثات.
          </p>

          <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
            <span className="text-xs text-slate-600">
              رمزك الحالي:{' '}
              <span dir="ltr" className="font-mono-tabular font-semibold text-slate-900">
                {agentId}
              </span>
            </span>
            <button
              type="button"
              onClick={handleCopyAgentId}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
            >
              {copiedId ? (
                <>
                  <Check className="h-3 w-3 text-teal-700" aria-hidden="true" />
                  <span>تم النسخ</span>
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" aria-hidden="true" />
                  <span>نسخ الرمز</span>
                </>
              )}
            </button>
          </div>

          <form onSubmit={handleRestoreSubmit} className="mt-2.5 flex items-center gap-2">
            <input
              type="text"
              dir="ltr"
              value={restoreInput}
              onChange={(e) => setRestoreInput(e.target.value)}
              placeholder="nawa-... أو رابط التدريب السابق"
              aria-label="أدخل رمز النسخة السابقة لاستعادتها"
              className="h-9 min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 text-left text-xs text-slate-800 placeholder:text-right placeholder:text-slate-400 focus:border-teal-700 focus:outline-none"
            />
            <button
              type="submit"
              disabled={!restoreInput.trim() || isRestoring}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-teal-700 bg-teal-50 px-3 text-xs font-medium text-teal-800 hover:bg-teal-100 disabled:opacity-45 whitespace-nowrap shrink-0"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isRestoring ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>استعادة</span>
            </button>
          </form>

          {restoreStatus && (
            <p
              className={`mt-2 text-xs font-medium ${
                restoreStatus.ok ? 'text-teal-700' : 'text-red-600'
              }`}
            >
              {restoreStatus.message}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
