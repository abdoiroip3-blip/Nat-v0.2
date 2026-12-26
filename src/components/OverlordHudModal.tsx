import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Code2,
  Cpu,
  FileCode2,
  History,
  Layers,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { LiveAppActivitySnapshot } from '../utils/activityTracker';
import type { EvolutionPatchKind, OverlordCommandInput, OverlordHudState } from '../utils/overlordHud';

interface SelfFileEntry {
  path: string;
  sizeBytes: number;
  updatedAt: number;
}

interface SelfBackupEntry {
  id: string;
  relPath: string;
  action: 'write' | 'patch' | 'delete';
  reason?: string;
  existed: boolean;
  createdAt: number;
  sizeBytes: number;
}

interface OverlordHudModalProps {
  isOpen: boolean;
  onClose: () => void;
  state: OverlordHudState;
  activity: LiveAppActivitySnapshot;
  onExecuteCommand: (cmd: OverlordCommandInput) => void;
  onCreateQuickWidget: (widget: {
    id?: string;
    title: string;
    html: string;
    css: string;
    js: string;
    position: 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left' | 'top-banner' | 'side-panel' | 'center-float';
  }) => void;
}

type HudTab = 'patches' | 'files' | 'css' | 'widget' | 'activity' | 'history';

export function OverlordHudModal({
  isOpen,
  onClose,
  state,
  activity,
  onExecuteCommand,
  onCreateQuickWidget: _onCreateQuickWidget,
}: OverlordHudModalProps) {
  const [tab, setTab] = useState<HudTab>('patches');
  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newCss, setNewCss] = useState('');
  const [widgetTitle, setWidgetTitle] = useState('');
  const [widgetHtml, setWidgetHtml] = useState('');
  const [widgetCss, setWidgetCss] = useState('');
  const [widgetJs, setWidgetJs] = useState('');

  // App source files & backup revert state
  const [files, setFiles] = useState<SelfFileEntry[]>([]);
  const [backups, setBackups] = useState<SelfBackupEntry[]>([]);
  const [fileQuery, setFileQuery] = useState('');
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);
  const [selectedFileContent, setSelectedFileContent] = useState('');
  const [filesLoading, setFilesLoading] = useState(false);
  const [filesNotice, setFilesNotice] = useState<string | null>(null);

  const loadFilesAndBackups = useCallback(async (query?: string) => {
    setFilesLoading(true);
    setFilesNotice(null);
    try {
      const qs = new URLSearchParams({ limit: '120' });
      if (query && query.trim()) qs.set('query', query.trim());
      const [filesRes, backupsRes] = await Promise.all([
        fetch(`/api/self/files?${qs.toString()}`),
        fetch('/api/self/backups'),
      ]);
      const filesJson = await filesRes.json();
      const backupsJson = await backupsRes.json();
      if (filesJson?.ok && Array.isArray(filesJson.files)) {
        setFiles(filesJson.files as SelfFileEntry[]);
      }
      if (backupsJson?.ok && Array.isArray(backupsJson.backups)) {
        setBackups(backupsJson.backups as SelfBackupEntry[]);
      }
    } catch {
      setFilesNotice('تعذر جلب قائمة ملفات التطبيق.');
    } finally {
      setFilesLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen && tab === 'files') {
      void loadFilesAndBackups(fileQuery);
    }
  }, [isOpen, tab, fileQuery, loadFilesAndBackups]);

  const handleOpenFile = async (relPath: string) => {
    setSelectedFilePath(relPath);
    setSelectedFileContent('جارٍ التحميل...');
    setFilesNotice(null);
    try {
      const res = await fetch(`/api/self/file?path=${encodeURIComponent(relPath)}&startLine=1&endLine=300`);
      const json = await res.json();
      if (json?.ok && json.file?.content !== undefined) {
        setSelectedFileContent(String(json.file.content));
      } else {
        setSelectedFileContent(json?.error || 'تعذر قراءة الملف.');
      }
    } catch {
      setSelectedFileContent('حدث خطأ أثناء قراءة الملف.');
    }
  };

  const handleRevertBackup = async (backupId: string) => {
    setFilesNotice(null);
    try {
      const res = await fetch('/api/self/revert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ backupId }),
      });
      const json = await res.json();
      if (json?.ok) {
        setFilesNotice(json.summary || 'تم استرجاع النسخة السابقة بنجاح.');
        await loadFilesAndBackups(fileQuery);
        if (selectedFilePath) {
          void handleOpenFile(selectedFilePath);
        }
      } else {
        setFilesNotice(json?.error || 'تعذر الاسترجاع.');
      }
    } catch {
      setFilesNotice('تعذر الاتصال بالخادم لاسترجاع النسخة.');
    }
  };

  if (!isOpen) return null;

  const handleAddCssPatch = () => {
    if (!newCss.trim()) return;
    onExecuteCommand({
      action: 'create_or_update',
      kind: 'css',
      title: newTitle.trim() || 'تعديل CSS حي',
      description: newDesc.trim() || 'نمط مباشر مضاف من لوحة التطوير الذاتي',
      code: newCss.trim(),
      author: 'user',
    });
    setNewTitle('');
    setNewDesc('');
    setNewCss('');
    setTab('patches');
  };

  const handleMountWidget = () => {
    const title = widgetTitle.trim() || 'أداة تفاعلية مخصصة';
    const id = `ovl_${Date.now().toString(36)}`;
    onExecuteCommand({
      action: 'create_or_update',
      id,
      kind: 'widget_script',
      title,
      description: 'أداة HTML/CSS/JS معزولة ومثبتة على الشاشة',
      code: widgetJs,
      html: widgetHtml,
      css: widgetCss,
      position: 'bottom-left',
      author: 'user',
    });
    setWidgetTitle('');
    setTab('patches');
  };

  const kindLabel = (k: EvolutionPatchKind) => {
    switch (k) {
      case 'css':
        return 'CSS حي';
      case 'widget_script':
        return 'أداة JS تفاعلية';
      case 'dom_rule':
        return 'قاعدة واجهة';
      case 'termux_script':
        return 'سكربت أوامر';
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-2 sm:p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="لوحة التحكم الشاملة بالتطوير الذاتي"
      data-testid="overlord-hud-modal"
      dir="rtl"
    >
      <div className="flex h-[88dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-cyan-500/35 bg-[#080c14] text-slate-100 shadow-2xl">
        {/* Top Bar */}
        <header className="flex items-center justify-between border-b border-cyan-500/20 bg-[#0c1220] px-4 py-3">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
              <Cpu className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-sm font-extrabold text-white">لوحة التطوير الذاتي (Overlord HUD)</h2>
              <p className="text-[11px] text-cyan-300/80 font-mono-tabular">
                {state.patches.filter((p) => p.enabled).length} تعديل حي مفعّل · التطوير التلقائي{' '}
                {state.autoEvolveEnabled ? 'مفعّل' : 'موقوف'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                onExecuteCommand({
                  action: 'set_auto_evolve',
                  autoEvolveEnabled: !state.autoEvolveEnabled,
                })
              }
              className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold transition-colors ${
                state.autoEvolveEnabled
                  ? 'border-cyan-400/60 bg-cyan-500/15 text-cyan-200'
                  : 'border-slate-700 bg-slate-900 text-slate-400'
              }`}
            >
              {state.autoEvolveEnabled ? 'تلقائي: يعمل' : 'تلقائي: متوقف'}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق لوحة التطوير"
              data-testid="close-overlord-hud-btn"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* Tabs */}
        <nav className="flex items-center gap-1 overflow-x-auto border-b border-slate-800 bg-[#0a0f1a] px-3 py-2 text-xs font-semibold">
          {[
            { id: 'patches' as HudTab, label: `التعديلات (${state.patches.length})`, Icon: Layers },
            { id: 'files' as HudTab, label: 'ملفات التطبيق', Icon: FileCode2 },
            { id: 'css' as HudTab, label: 'حقن CSS حي', Icon: Code2 },
            { id: 'widget' as HudTab, label: 'إنشاء أداة JS', Icon: Sparkles },
            { id: 'activity' as HudTab, label: 'النشاط الحي', Icon: Activity },
            { id: 'history' as HudTab, label: 'سجل التطور', Icon: History },
          ].map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 transition-colors ${
                tab === id
                  ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/40'
                  : 'text-slate-400 hover:bg-slate-800/70 hover:text-white'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{label}</span>
            </button>
          ))}
        </nav>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {tab === 'patches' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-xs text-slate-400">
                  كل تعديل تضيفه نواة أو تكتبه هنا يطبَّق فوراً مع إمكانية الإيقاف أو الاسترجاع.
                </p>
                {state.patches.length > 0 && (
                  <button
                    type="button"
                    onClick={() => onExecuteCommand({ action: 'clear_all' })}
                    className="rounded-lg border border-rose-700/60 bg-rose-950/60 px-2.5 py-1 text-[11px] font-bold text-rose-200 hover:bg-rose-900/60"
                  >
                    مسح الكل
                  </button>
                )}
              </div>

              {state.patches.length === 0 ? (
                <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-700 py-12 text-center text-slate-400">
                  <Sparkles className="h-8 w-8 text-cyan-400/70 mb-2" />
                  <p className="text-xs font-semibold text-slate-200">لا توجد تطويرات حية بعد</p>
                  <p className="mt-1 text-[11px]">اطلب من نواة مثلاً: «أبغا زر جديد للعقاب» أو «غيّري تصميم الواجهة بالكامل».</p>
                </div>
              ) : (
                state.patches.map((patch) => (
                  <div
                    key={patch.id}
                    className={`rounded-xl border p-3 space-y-2 ${
                      patch.enabled
                        ? 'border-cyan-500/35 bg-[#0f172a]'
                        : 'border-slate-800 bg-slate-900/50 opacity-75'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <h3 className="text-xs font-extrabold text-white truncate">{patch.title}</h3>
                          <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-mono text-cyan-200">
                            {kindLabel(patch.kind)} · v{patch.version}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[11px] text-slate-400">{patch.description}</p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onExecuteCommand({ action: 'toggle_patch', id: patch.id })}
                          className={`rounded-lg px-2.5 py-1 text-[11px] font-bold ${
                            patch.enabled ? 'bg-cyan-500 text-black' : 'bg-slate-800 text-slate-300'
                          }`}
                        >
                          {patch.enabled ? 'مفعّل' : 'تفعيل'}
                        </button>
                        {patch.previousCode !== undefined && (
                          <button
                            type="button"
                            onClick={() => onExecuteCommand({ action: 'rollback_patch', id: patch.id })}
                            title="استرجاع الإصدار السابق"
                            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onExecuteCommand({ action: 'delete_patch', id: patch.id })}
                          title="حذف"
                          className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-rose-800/60 bg-rose-950/60 text-rose-300 hover:bg-rose-900"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    {patch.code && (
                      <pre
                        dir="ltr"
                        className="max-h-28 overflow-auto rounded-lg bg-black/70 p-2 text-[10px] font-mono text-cyan-200"
                      >
                        {patch.code}
                      </pre>
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          {tab === 'files' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-slate-300">
                  ملفات تطبيق نواة نفسه على القرص — تستطيع نواة قراءتها وإنشاءها وتعديلها وحذف غير الأساسي منها مع نسخة احتياطية تلقائية لكل تغيير.
                </p>
                <button
                  type="button"
                  onClick={() => void loadFilesAndBackups(fileQuery)}
                  className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1 text-[11px] font-bold text-cyan-200 hover:bg-cyan-500/25"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${filesLoading ? 'animate-spin' : ''}`} />
                  تحديث
                </button>
              </div>

              {filesNotice && (
                <div className="rounded-xl border border-cyan-500/40 bg-cyan-950/50 px-3 py-2 text-xs text-cyan-100">
                  {filesNotice}
                </div>
              )}

              {backups.length > 0 && (
                <div className="space-y-1.5 rounded-xl border border-amber-500/30 bg-amber-950/20 p-3">
                  <p className="text-[11px] font-bold text-amber-200">
                    آخر التعديلات والنسخ الاحتياطية ({backups.length}) — اضغط استرجاع للتراجع فوراً
                  </p>
                  <div className="max-h-36 space-y-1.5 overflow-y-auto">
                    {backups.slice(0, 12).map((b) => (
                      <div
                        key={b.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/80 px-2.5 py-1.5 text-[11px]"
                      >
                        <div className="min-w-0">
                          <span dir="ltr" className="font-mono text-amber-200">
                            {b.relPath}
                          </span>
                          <span className="mr-2 text-slate-400">
                            ({b.action === 'write' ? (b.existed ? 'تحديث' : 'إنشاء') : b.action === 'patch' ? 'تعديل' : 'حذف'})
                          </span>
                          {b.reason && <p className="text-[10px] text-slate-400 truncate">{b.reason}</p>}
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleRevertBackup(b.id)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-amber-500/50 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-200 hover:bg-amber-500/30"
                        >
                          <RotateCcw className="h-3 w-3" />
                          استرجاع
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <input
                value={fileQuery}
                onChange={(e) => setFileQuery(e.target.value)}
                placeholder="ابحث داخل ملفات التطبيق (مثال: App.tsx أو server أو video)..."
                className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white"
              />

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-5">
                <div className="max-h-72 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/70 p-2 sm:col-span-2 space-y-1">
                  {files.length === 0 ? (
                    <p className="p-3 text-center text-[11px] text-slate-500">
                      {filesLoading ? 'جارٍ القراءة...' : 'لا توجد ملفات مطابقة.'}
                    </p>
                  ) : (
                    files.map((f) => (
                      <button
                        key={f.path}
                        type="button"
                        onClick={() => void handleOpenFile(f.path)}
                        dir="ltr"
                        className={`flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left font-mono text-[10px] transition-colors ${
                          selectedFilePath === f.path
                            ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/40'
                            : 'text-slate-300 hover:bg-slate-800'
                        }`}
                      >
                        <span className="truncate">{f.path}</span>
                        <span className="ml-2 shrink-0 text-[9px] text-slate-500">
                          {f.sizeBytes >= 1024 ? `${Math.round(f.sizeBytes / 1024)}KB` : `${f.sizeBytes}B`}
                        </span>
                      </button>
                    ))
                  )}
                </div>

                <div className="rounded-xl border border-slate-800 bg-black/85 p-2.5 sm:col-span-3 flex flex-col">
                  <div className="mb-1.5 flex items-center justify-between border-b border-slate-800 pb-1.5">
                    <span dir="ltr" className="truncate font-mono text-[11px] text-cyan-300">
                      {selectedFilePath || 'اختر ملفاً للمعاينة'}
                    </span>
                  </div>
                  <pre
                    dir="ltr"
                    className="max-h-60 flex-1 overflow-auto whitespace-pre font-mono text-[10px] leading-relaxed text-slate-200"
                  >
                    {selectedFilePath ? selectedFileContent : '// اضغط على أي ملف لعرض محتواه هنا'}
                  </pre>
                </div>
              </div>
            </div>
          )}

          {tab === 'css' && (
            <div className="space-y-3">
              <input
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="اسم التعديل (مثال: ثيم نيون ليلي)"
                className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white"
              />
              <input
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder="وصف مختصر..."
                className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white"
              />
              <textarea
                dir="ltr"
                rows={7}
                value={newCss}
                onChange={(e) => setNewCss(e.target.value)}
                placeholder={'/* CSS مباشر يطبَّق على التطبيق فوراً */\nheader { border-bottom-color: rgba(0, 209, 224, 0.45) !important; }'}
                className="w-full rounded-xl border border-slate-700 bg-black/80 p-3 font-mono text-xs text-cyan-200"
              />
              <button
                type="button"
                onClick={handleAddCssPatch}
                className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-400 px-4 py-2 text-xs font-extrabold text-black hover:bg-cyan-300"
              >
                <Plus className="h-4 w-4" />
                تطبيق وتثبيت النمط الآن
              </button>
            </div>
          )}

          {tab === 'widget' && (
            <div className="space-y-3">
              <input
                value={widgetTitle}
                onChange={(e) => setWidgetTitle(e.target.value)}
                placeholder="اسم الأداة أو الزر (مثال: زر العقاب السريع)"
                className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white"
              />
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-300">HTML</span>
                <textarea dir="ltr" rows={3} value={widgetHtml} onChange={(e) => setWidgetHtml(e.target.value)} placeholder="اكتب كود HTML للأداة من الصفر..." className="w-full rounded-xl border border-slate-700 bg-black/80 p-2.5 font-mono text-[11px] text-amber-200" />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-300">CSS</span>
                <textarea dir="ltr" rows={2} value={widgetCss} onChange={(e) => setWidgetCss(e.target.value)} placeholder="اكتب أنماط CSS حرة..." className="w-full rounded-xl border border-slate-700 bg-black/80 p-2.5 font-mono text-[11px] text-cyan-200" />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-300">JavaScript (يدعم window.nawaWidget.sendChat / notify)</span>
                <textarea dir="ltr" rows={3} value={widgetJs} onChange={(e) => setWidgetJs(e.target.value)} placeholder="اكتب منطق JavaScript للأداة..." className="w-full rounded-xl border border-slate-700 bg-black/80 p-2.5 font-mono text-[11px] text-emerald-300" />
              </label>
              <button
                type="button"
                onClick={handleMountWidget}
                className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-400 px-4 py-2 text-xs font-extrabold text-black hover:bg-cyan-300"
              >
                <Sparkles className="h-4 w-4" />
                برمجة وتثبيت الأداة على الشاشة الآن
              </button>
            </div>
          )}

          {tab === 'activity' && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                <div className="rounded-xl border border-slate-800 bg-slate-900 p-3">
                  <p className="text-[10px] text-slate-400">الشاشة النشطة</p>
                  <p className="mt-1 font-bold text-cyan-300">
                    {activity.activeView === 'video_editor'
                      ? 'محرر الفيديو'
                      : activity.activeView === 'overlord_hud'
                      ? 'لوحة التطوير الذاتي'
                      : activity.activeView === 'web_learning'
                      ? 'التعلّم من الويب'
                      : 'المحادثة'}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-900 p-3">
                  <p className="text-[10px] text-slate-400">حالة الكتابة</p>
                  <p className="mt-1 font-bold text-white">
                    {activity.isTyping ? `يكتب (${activity.draftLength} حرف)` : 'خامل'}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-800 bg-slate-900 p-3">
                  <p className="text-[10px] text-slate-400">محرر الفيديو</p>
                  <p className="mt-1 font-bold text-white">
                    {activity.videoEditorOpen
                      ? activity.videoEditorSheet
                        ? `مفتوح (${activity.videoEditorSheet})`
                        : 'مفتوح'
                      : 'مغلق'}
                  </p>
                </div>
              </div>

              <div className="space-y-1.5">
                <p className="text-[11px] font-bold text-slate-300">آخر التفاعلات الملتقطة لحظياً:</p>
                {activity.recentEvents.length === 0 ? (
                  <p className="text-xs text-slate-500">لا توجد تفاعلات مسجّلة بعد.</p>
                ) : (
                  activity.recentEvents.map((ev) => (
                    <div key={ev.id} className="flex items-center justify-between rounded-lg bg-slate-900/90 border border-slate-800 px-3 py-2 text-xs">
                      <span className="text-slate-100">{ev.label}</span>
                      <span className="text-[10px] font-mono-tabular text-slate-400">
                        {new Date(ev.timestamp).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {tab === 'history' && (
            <div className="space-y-1.5">
              {state.history.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-500">لا توجد تغييرات في السجل بعد.</p>
              ) : (
                state.history.map((h) => (
                  <div key={h.id} className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-900/80 px-3 py-2 text-xs">
                    <span className="text-slate-200">{h.summary}</span>
                    <span className="text-[10px] font-mono-tabular text-slate-500">
                      {new Date(h.timestamp).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
