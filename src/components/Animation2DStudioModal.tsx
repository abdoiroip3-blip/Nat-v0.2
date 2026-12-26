import { useCallback, useEffect, useState } from 'react';
import { Film, Loader2, Trash2, Wand2, X } from 'lucide-react';
import type { Animation2DScene } from '../utils/animation2d';
import { InlineAnimation2DCard } from './InlineAnimation2DCard';

interface Animation2DStudioModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialScene?: Animation2DScene | null;
  onSceneCreated?: (scene: Animation2DScene) => void;
}

export function Animation2DStudioModal({
  isOpen,
  onClose,
  initialScene,
  onSceneCreated,
}: Animation2DStudioModalProps) {
  const [prompt, setPrompt] = useState('');
  const [aspectRatio, setAspectRatio] = useState<'16:9' | '9:16' | '1:1'>('16:9');
  const [durationSec, setDurationSec] = useState(8);
  const [activeScene, setActiveScene] = useState<Animation2DScene | null>(initialScene ?? null);
  const [savedList, setSavedList] = useState<Animation2DScene[]>([]);
  const [isGenerating, setIsGenerating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [editPrompt, setEditPrompt] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    if (initialScene) {
      setActiveScene(initialScene);
      setAspectRatio(initialScene.aspectRatio);
      setDurationSec(initialScene.durationSec);
    }
    void fetch('/api/animation', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { ok?: boolean; animations?: Animation2DScene[] } | null) => {
        if (data?.ok && Array.isArray(data.animations)) {
          setSavedList(data.animations);
        }
      })
      .catch(() => {
        /* ignore offline list fetch */
      });
  }, [isOpen, initialScene]);

  const handleGenerate = useCallback(
    async (mode: 'new' | 'edit') => {
      const text = (mode === 'edit' ? editPrompt : prompt).trim();
      if (!text) {
        setErrorMsg('اكتب وصف الرسوم المتحركة أولاً.');
        return;
      }
      setIsGenerating(true);
      setErrorMsg(null);
      try {
        const res = await fetch('/api/animation/generate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt: text,
            aspectRatio,
            durationSec,
            currentScene: mode === 'edit' ? activeScene : null,
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          scene?: Animation2DScene;
          error?: string;
        };
        if (!res.ok || !data.ok || !data.scene) {
          setErrorMsg(data.error || 'تعذر إنشاء الرسوم المتحركة الآن.');
          return;
        }
        setActiveScene(data.scene);
        setSavedList((prev) => [
          data.scene!,
          ...prev.filter((s) => s.id !== data.scene!.id),
        ]);
        if (mode === 'edit') setEditPrompt('');
        onSceneCreated?.(data.scene);
      } catch {
        setErrorMsg('تعذر الاتصال بالخادم لتوليد الرسوم المتحركة.');
      } finally {
        setIsGenerating(false);
      }
    },
    [activeScene, aspectRatio, durationSec, editPrompt, onSceneCreated, prompt]
  );

  const handleDelete = useCallback(
    async (id: string) => {
      try {
        await fetch(`/api/animation/${encodeURIComponent(id)}`, { method: 'DELETE' });
        setSavedList((prev) => prev.filter((s) => s.id !== id));
        if (activeScene?.id === id) setActiveScene(null);
      } catch {
        /* ignore */
      }
    },
    [activeScene?.id]
  );

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="استوديو الرسوم المتحركة ثنائية الأبعاد"
      data-testid="animation-2d-studio-modal"
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 backdrop-blur-xs sm:items-center sm:p-4"
    >
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-t-3xl border border-slate-200 bg-white shadow-2xl sm:rounded-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
          <div className="flex items-center gap-2">
            <Film className="h-5 w-5 text-teal-700" aria-hidden="true" />
            <h2 className="text-base font-semibold text-slate-900">
              استوديو الرسوم المتحركة ثنائية الأبعاد
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق استوديو الرسوم المتحركة"
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="grid flex-1 grid-cols-1 gap-4 overflow-y-auto p-4 lg:grid-cols-12">
          <div className="space-y-3 lg:col-span-5">
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">
                صف المشهد المتحرك الذي تريد أن تصنعه نواة:
              </span>
              <textarea
                rows={4}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="مثال: طفل يركض سعيداً في حديقة ملونة وقت الشروق، فراشات تطير وطيور في السماء وقوس قزح..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-700 focus:bg-white focus:outline-none"
              />
            </label>

            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="text-[11px] font-medium text-slate-600">الأبعاد</span>
                <select
                  value={aspectRatio}
                  onChange={(e) =>
                    setAspectRatio(e.target.value as '16:9' | '9:16' | '1:1')
                  }
                  className="h-10 w-full rounded-xl border border-slate-200 bg-white px-2.5 text-xs text-slate-800"
                >
                  <option value="16:9">عريض (16:9)</option>
                  <option value="9:16">طولي للهاتف (9:16)</option>
                  <option value="1:1">مربع (1:1)</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-[11px] font-medium text-slate-600">
                  المدة ({durationSec} ثانية)
                </span>
                <input
                  type="range"
                  min={4}
                  max={20}
                  step={1}
                  value={durationSec}
                  onChange={(e) => setDurationSec(Number(e.target.value))}
                  className="mt-2.5 h-2 w-full accent-teal-700"
                />
              </label>
            </div>

            <button
              type="button"
              data-testid="generate-animation-btn"
              disabled={isGenerating}
              onClick={() => void handleGenerate('new')}
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 text-sm font-semibold text-white transition-colors hover:bg-teal-800 disabled:opacity-60"
            >
              {isGenerating ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>نواة ترسم وتحرك المشهد...</span>
                </>
              ) : (
                <>
                  <Wand2 className="h-4 w-4" aria-hidden="true" />
                  <span>اصنع الرسوم المتحركة</span>
                </>
              )}
            </button>

            {errorMsg && (
              <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {errorMsg}
              </p>
            )}

            {activeScene && (
              <div className="space-y-2 border-t border-slate-200 pt-3">
                <span className="block text-xs font-semibold text-slate-700">
                  عدّل هذا المشهد مع نواة:
                </span>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={editPrompt}
                    onChange={(e) => setEditPrompt(e.target.value)}
                    placeholder="مثال: أضف مطراً أو غيّر الألوان لليل..."
                    className="h-10 min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900 focus:border-teal-700 focus:bg-white focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={isGenerating}
                    onClick={() => void handleGenerate('edit')}
                    className="h-10 rounded-xl bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap shrink-0"
                  >
                    تعديل
                  </button>
                </div>
              </div>
            )}

            {savedList.length > 0 && (
              <div className="space-y-1.5 border-t border-slate-200 pt-3">
                <p className="text-xs font-semibold text-slate-700">
                  الرسوم المحفوظة ({savedList.length})
                </p>
                <div className="max-h-36 space-y-1.5 overflow-y-auto">
                  {savedList.map((item) => (
                    <div
                      key={item.id}
                      className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-xs ${
                        activeScene?.id === item.id
                          ? 'border-teal-700/50 bg-teal-50'
                          : 'border-slate-200 bg-slate-50/70'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setActiveScene(item)}
                        className="min-w-0 flex-1 truncate text-right font-medium text-slate-800"
                      >
                        {item.title}
                      </button>
                      <span className="text-[10px] text-slate-500 tabular-nums shrink-0">
                        {item.durationSec}ث
                      </span>
                      <button
                        type="button"
                        aria-label={`حذف ${item.title}`}
                        onClick={() => void handleDelete(item.id)}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600 shrink-0"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-col justify-center lg:col-span-7">
            {activeScene ? (
              <InlineAnimation2DCard scene={activeScene} compact={false} autoPlay />
            ) : (
              <div className="flex min-h-[280px] flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center">
                <Film className="mb-3 h-10 w-10 text-teal-700/70" aria-hidden="true" />
                <p className="text-sm font-semibold text-slate-800">
                  اكتب أي فكرة وتصنعها نواة فوراً بالألوان والحركة
                </p>
                <p className="mt-1 max-w-sm text-xs text-slate-500">
                  شخصيات تتحرك وتمشي وتلوّح، طيور وفراشات وصواريخ وسيارات، مؤثرات مطر ونجوم وفقاعات، مع تنزيل كفيديو أو ملف HTML متحرك.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
