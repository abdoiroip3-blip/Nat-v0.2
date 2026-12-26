import { useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  Link2,
  Loader2,
  Upload,
  X,
} from 'lucide-react';

interface MemoryTransferModalProps {
  isOpen: boolean;
  onClose: () => void;
  totalEntriesCount: number;
  archivedConversationsCount: number;
  onExportMemoryLink: () => Promise<{
    ok: boolean;
    url?: string;
    message: string;
  }>;
  onImportMemoryLink: (rawLinkOrToken: string) => Promise<{
    ok: boolean;
    message: string;
  }>;
}

export function MemoryTransferModal({
  isOpen,
  onClose,
  totalEntriesCount,
  archivedConversationsCount,
  onExportMemoryLink,
  onImportMemoryLink,
}: MemoryTransferModalProps) {
  const [exportedUrl, setExportedUrl] = useState<string>('');
  const [isExporting, setIsExporting] = useState(false);
  const [exportStatus, setExportStatus] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  const [importInput, setImportInput] = useState('');
  const [isImporting, setIsImporting] = useState(false);
  const [importStatus, setImportStatus] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  if (!isOpen) return null;

  const handleCreateLink = async () => {
    setIsExporting(true);
    setExportStatus(null);
    try {
      const res = await onExportMemoryLink();
      if (res.ok && res.url) {
        setExportedUrl(res.url);
      }
      setExportStatus({ ok: res.ok, message: res.message });
    } finally {
      setIsExporting(false);
    }
  };

  const handleCopyLink = async () => {
    if (!exportedUrl) return;
    try {
      await navigator.clipboard.writeText(exportedUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importInput.trim() || isImporting) return;
    setIsImporting(true);
    setImportStatus(null);
    try {
      const res = await onImportMemoryLink(importInput);
      setImportStatus(res);
      if (res.ok) {
        setImportInput('');
      }
    } finally {
      setIsImporting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[1px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        data-testid="memory-transfer-modal"
        aria-labelledby="memory-transfer-title"
        className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-2xl"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Link2 className="h-5 w-5 text-teal-700 shrink-0" aria-hidden="true" />
            <h2
              id="memory-transfer-title"
              className="text-base font-bold text-slate-900"
            >
              نقل ونسخ ذاكرة نواة بالكامل عبر رابط
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق نافذة نقل الذاكرة"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <p className="mt-2 text-xs leading-relaxed text-slate-600">
          انسخ كامل ذاكرة نواة ({totalEntriesCount} معلومة متعلّمة و{' '}
          {archivedConversationsCount} ملخص محادثة محفوظ) في رابط واحد لنقلها إلى أي
          هاتف آخر فوراً.
        </p>

        {/* Export section */}
        <section className="mt-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-bold text-slate-800">
              1. تصدير ونسخ الذاكرة الكاملة
            </h3>
            <button
              type="button"
              data-testid="export-memory-link-btn"
              disabled={isExporting}
              onClick={() => void handleCreateLink()}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-teal-800 disabled:opacity-50 whitespace-nowrap"
            >
              {isExporting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>إنشاء رابط تصدير الذاكرة</span>
            </button>
          </div>

          {exportedUrl && (
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                dir="ltr"
                data-testid="exported-memory-link-input"
                value={exportedUrl}
                onFocus={(e) => e.currentTarget.select()}
                aria-label="رابط تصدير الذاكرة"
                className="h-10 min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 text-left text-xs text-slate-800 font-mono-tabular focus:border-teal-700 focus:outline-none"
              />
              <button
                type="button"
                data-testid="copy-exported-memory-link-btn"
                onClick={() => void handleCopyLink()}
                className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-teal-700 bg-white px-3.5 text-xs font-semibold text-teal-800 hover:bg-teal-50 whitespace-nowrap shrink-0"
              >
                {copiedLink ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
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
          )}

          {exportStatus && (
            <p
              className={`text-xs font-medium ${
                exportStatus.ok ? 'text-teal-700' : 'text-red-700'
              }`}
            >
              {exportStatus.message}
            </p>
          )}
        </section>

        {/* Dedicated Import on another phone section */}
        <section className="mt-4 rounded-xl border border-teal-700/25 bg-teal-50/40 p-4">
          <h3 className="text-xs font-bold text-slate-900">
            2. استيراد الذاكرة في هاتف آخر (المكان المخصص للرابط)
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-slate-600">
            الصق رابط الذاكرة المنسوخ من جهازك الآخر هنا لاسترجاع ودمج ذاكرة نواة بالكامل فوراً:
          </p>

          <form onSubmit={(e) => void handleImportSubmit(e)} className="mt-3 space-y-2.5">
            <input
              type="text"
              dir="ltr"
              data-testid="import-memory-link-input"
              value={importInput}
              onChange={(e) => setImportInput(e.target.value)}
              placeholder="https://.../?memoryLink=... أو الرمز مباشرة"
              aria-label="أدخل رابط الذاكرة للاستيراد"
              className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-left text-xs text-slate-900 font-mono-tabular placeholder:text-right placeholder:font-sans placeholder:text-slate-400 focus:border-teal-700 focus:outline-none"
              required
            />
            <div className="flex items-center justify-between gap-2">
              <button
                type="submit"
                data-testid="import-memory-link-submit-btn"
                disabled={isImporting || !importInput.trim()}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-50"
              >
                {isImporting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>استيراد الذاكرة الآن</span>
              </button>

              {importStatus?.ok && (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-teal-800">
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{importStatus.message}</span>
                </span>
              )}
            </div>

            {importStatus && !importStatus.ok && (
              <p className="text-xs font-medium text-red-700">
                {importStatus.message}
              </p>
            )}
          </form>
        </section>
      </div>
    </div>
  );
}
