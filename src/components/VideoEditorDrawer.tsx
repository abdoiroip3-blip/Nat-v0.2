import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Crop,
  Download,
  Film,
  FolderOpen,
  History,
  Image as ImageIcon,
  Layers,
  Loader2,
  Maximize2,
  Music,
  Palette,
  Pause,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  Scissors,
  Search,
  SlidersHorizontal,
  Smile,
  Sparkles,
  Square,
  Subtitles,
  Trash2,
  Type,
  Undo2,
  Upload,
  Volume2,
  VolumeX,
  Wand2,
  X,
  ZoomIn,
} from 'lucide-react';
import {
  applyVideoEditOperations,
  buildActiveEditsList,
  buildCssFilterPreview,
  buildCssTransformPreview,
  formatSecondsToTimecode,
  getEditedDurationSeconds,
  VIDEO_FAST_MOTION_LABELS,
  VIDEO_FILTER_LABELS,
  VIDEO_SFX_LABELS,
  VIDEO_VOICE_PRESET_LABELS,
  type ChatVideoResult,
  type VideoAspectRatio,
  type VideoEditOperation,
  type VideoEditState,
  type VideoExportQuality,
  type VideoFastMotionFixMode,
  type VideoFilterPreset,
  type VideoOutputFormat,
  type VideoProject,
  type VideoRenderJob,
  type VideoSfxType,
  type VideoVoicePreset,
} from '../utils/videoEditor';
import { uploadVideoFileToNawa } from '../utils/videoUpload';

interface VideoEditorDrawerProps {
  isOpen: boolean;
  projectId: string | null;
  onClose: () => void;
  onProjectUpdated?: (project: VideoProject, videoResult?: ChatVideoResult) => void;
  onRenderStarted?: (project: VideoProject, job: VideoRenderJob) => void;
  onActiveSheetChange?: (sheet: string | null) => void;
}

type StudioView = 'home' | 'picker' | 'editor';
type PickerMode = 'new_project' | 'merge_clip' | 'audio_track';
type CapCutSheet =
  | null
  | 'edit'
  | 'audio'
  | 'text'
  | 'effects'
  | 'captions'
  | 'filters'
  | 'adjust'
  | 'stickers'
  | 'ratio'
  | 'background'
  | 'edits_versions'
  | 'export';

const ASPECT_OPTIONS: VideoAspectRatio[] = ['original', '9:16', '16:9', '1:1', '4:5', '4:3'];
const FPS_OPTIONS: Array<0 | 24 | 25 | 30 | 60> = [0, 24, 25, 30, 60];
const SFX_OPTIONS = Object.keys(VIDEO_SFX_LABELS) as VideoSfxType[];
const VOICE_OPTIONS = Object.keys(VIDEO_VOICE_PRESET_LABELS) as VideoVoicePreset[];

function parseSrtToCues(srtText: string): Array<{ startTime: number; endTime: number; text: string }> {
  const blocks = srtText.replace(/\r/g, '').trim().split(/\n{2,}/);
  const cues: Array<{ startTime: number; endTime: number; text: string }> = [];
  const toSec = (tc: string) => {
    const m = tc.trim().match(/(\d+):(\d+):(\d+)[,.](\d+)/);
    if (!m) return null;
    return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000;
  };
  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    const timeIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeIdx < 0) continue;
    const [rawS, rawE] = lines[timeIdx].split('-->');
    const s = toSec(rawS);
    const e = toSec(rawE);
    const text = lines.slice(timeIdx + 1).join(' ').trim();
    if (s !== null && e !== null && e > s && text) {
      cues.push({ startTime: s, endTime: e, text });
    }
  }
  return cues;
}

function buildSrtFromCues(cues: Array<{ startTime: number; endTime: number; text: string }>): string {
  const fmt = (sec: number) => {
    const ms = Math.max(0, Math.round(sec * 1000));
    const h = Math.floor(ms / 3_600_000);
    const m = Math.floor((ms % 3_600_000) / 60_000);
    const s = Math.floor((ms % 60_000) / 1000);
    const r = ms % 1000;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(r).padStart(3, '0')}`;
  };
  return cues
    .map((c, i) => `${i + 1}\n${fmt(c.startTime)} --> ${fmt(c.endTime)}\n${c.text}`)
    .join('\n\n');
}

function getPreviewAspectClass(ar: VideoAspectRatio): string {
  switch (ar) {
    case '9:16':
      return 'aspect-[9/16] max-h-full';
    case '16:9':
      return 'aspect-video max-w-full';
    case '1:1':
      return 'aspect-square max-h-full';
    case '4:5':
      return 'aspect-[4/5] max-h-full';
    case '4:3':
      return 'aspect-[4/3] max-w-full';
    default:
      return 'max-h-full max-w-full';
  }
}

export function VideoEditorDrawer({
  isOpen,
  projectId,
  onClose,
  onProjectUpdated,
  onRenderStarted,
  onActiveSheetChange,
}: VideoEditorDrawerProps) {
  const [view, setView] = useState<StudioView>(projectId ? 'editor' : 'home');
  const [pickerMode, setPickerMode] = useState<PickerMode>('new_project');
  const [pickerTab, setPickerTab] = useState<'videos' | 'images'>('videos');
  const [pickerHd, setPickerHd] = useState(true);
  const [selectedExistingId, setSelectedExistingId] = useState<string | null>(null);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [pendingFileUrl, setPendingFileUrl] = useState<string | null>(null);
  const [pendingSheetAfterOpen, setPendingSheetAfterOpen] = useState<CapCutSheet>(null);
  const [uploadProgress, setUploadProgress] = useState<{ percent: number; phase: string } | null>(null);

  const [projectsList, setProjectsList] = useState<VideoProject[]>([]);
  const [projectsLoading, setProjectsLoading] = useState(false);

  const [currentProjectId, setCurrentProjectId] = useState<string | null>(projectId);
  const [project, setProject] = useState<VideoProject | null>(null);
  const [draftEdit, setDraftEdit] = useState<VideoEditState | null>(null);
  const [undoStack, setUndoStack] = useState<VideoEditState[]>([]);
  const [redoStack, setRedoStack] = useState<VideoEditState[]>([]);
  const [activeSheet, setActiveSheet] = useState<CapCutSheet>(null);
  useEffect(() => {
    onActiveSheetChange?.(isOpen ? activeSheet : null);
  }, [activeSheet, isOpen, onActiveSheetChange]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [renderFormat, setRenderFormat] = useState<VideoOutputFormat>('mp4');
  const [renderJob, setRenderJob] = useState<VideoRenderJob | null>(null);
  const [mediaDuration, setMediaDuration] = useState<number>(0);

  // Form states for additive tools
  const [newText, setNewText] = useState('');
  const [newTextStart, setNewTextStart] = useState('0');
  const [newTextEnd, setNewTextEnd] = useState('5');
  const [newTextColor, setNewTextColor] = useState('#ffffff');
  const [newTextBg, setNewTextBg] = useState('#000000');
  const [newTextSize, setNewTextSize] = useState(34);
  const [newTextPosition, setNewTextPosition] = useState<'top' | 'center' | 'bottom'>('center');

  const [newSub, setNewSub] = useState('');
  const [newSubStart, setNewSubStart] = useState('0');
  const [newSubEnd, setNewSubEnd] = useState('4');
  const [srtPaste, setSrtPaste] = useState('');

  const [sfxType, setSfxType] = useState<VideoSfxType>('pop');
  const [sfxTime, setSfxTime] = useState('0');
  const [privacyMode, setPrivacyMode] = useState<'blur' | 'pixelate' | 'delogo' | 'blackout'>('blur');
  const [privacyLabel, setPrivacyLabel] = useState('');
  const [watermarkInput, setWatermarkInput] = useState('');
  const [chromaColor, setChromaColor] = useState('#00ff00');
  const [chromaBgColor, setChromaBgColor] = useState('#0f172a');
  const [hlLabel, setHlLabel] = useState('');
  const [hlColor, setHlColor] = useState('#00D1E0');
  const [extAudioUrl, setExtAudioUrl] = useState('');
  const [extImageUrl, setExtImageUrl] = useState('');
  const [extVideoUrl, setExtVideoUrl] = useState('');
  const [extImporting, setExtImporting] = useState(false);
  const [montageRunning, setMontageRunning] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const previewContainerRef = useRef<HTMLDivElement | null>(null);
  const rulerRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const scrubbingRef = useRef(false);

  const [playheadSec, setPlayheadSec] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [timelineZoom, setTimelineZoom] = useState(1);
  const [selectedSegmentId, setSelectedSegmentId] = useState<string | null>(null);

  const refreshProjectsList = useCallback(async () => {
    setProjectsLoading(true);
    try {
      const res = await fetch('/api/video/projects');
      if (!res.ok) return;
      const data = (await res.json()) as { projects?: VideoProject[] };
      setProjectsList(Array.isArray(data.projects) ? data.projects : []);
    } catch {
      // ignore transient error
    } finally {
      setProjectsLoading(false);
    }
  }, []);

  // Sync incoming projectId prop whenever drawer opens
  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setNotice(null);
    if (projectId) {
      setCurrentProjectId(projectId);
      setView('editor');
    } else {
      setCurrentProjectId(null);
      setView('home');
      void refreshProjectsList();
    }
  }, [isOpen, projectId, refreshProjectsList]);

  // Clean up object URL for pending local file preview
  useEffect(() => {
    return () => {
      if (pendingFileUrl) {
        URL.revokeObjectURL(pendingFileUrl);
      }
    };
  }, [pendingFileUrl]);

  // Load active project
  useEffect(() => {
    if (!isOpen || !currentProjectId) return;
    let active = true;
    setLoading(true);
    setError(null);
    fetch(`/api/video/${encodeURIComponent(currentProjectId)}`)
      .then(async (res) => {
        if (!res.ok) throw new Error('تعذر تحميل مشروع الفيديو.');
        return res.json() as Promise<{ project: VideoProject }>;
      })
      .then((data) => {
        if (!active) return;
        setProject(data.project);
        setDraftEdit(data.project.edit);
        setRenderJob(data.project.lastJob ?? null);
        setWatermarkInput(data.project.edit.effects.watermarkText ?? '');
        setMediaDuration(data.project.sources[0]?.duration ?? 0);
        setPlayheadSec(0);
        setSelectedSegmentId(data.project.edit.segments[0]?.id ?? null);
        setUndoStack([]);
        setRedoStack([]);
        if (pendingSheetAfterOpen) {
          setActiveSheet(pendingSheetAfterOpen);
          setPendingSheetAfterOpen(null);
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'تعذر فتح المحرر.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, currentProjectId, pendingSheetAfterOpen]);

  // Sync live audio/speed state to <video> preview element
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || !draftEdit) return;
    vid.muted = Boolean(draftEdit.audio.muted);
    vid.volume = Math.max(0, Math.min(1, Number.isFinite(draftEdit.audio.volume) ? draftEdit.audio.volume : 1));
    const rate = Math.max(0.25, Math.min(4, Number.isFinite(draftEdit.effects.speed) ? draftEdit.effects.speed : 1));
    vid.playbackRate = rate;
  }, [draftEdit?.audio.muted, draftEdit?.audio.volume, draftEdit?.effects.speed, draftEdit]);

  // Poll render job progress
  useEffect(() => {
    if (!isOpen || !renderJob || (renderJob.status !== 'running' && renderJob.status !== 'queued')) {
      return;
    }
    let active = true;
    let consecutiveErrors = 0;
    const timer = window.setInterval(async () => {
      try {
        const res = await fetch(`/api/video/jobs/${encodeURIComponent(renderJob.id)}`);
        if (res.status === 404 || res.status === 410) {
          window.clearInterval(timer);
          if (active) {
            setRenderJob((prev) =>
              prev ? { ...prev, status: 'failed', error: 'انتهت مهمة التصدير أو أُعيد تشغيل الخادم.' } : prev
            );
          }
          return;
        }
        if (!res.ok) {
          consecutiveErrors += 1;
          if (consecutiveErrors >= 20) window.clearInterval(timer);
          return;
        }
        consecutiveErrors = 0;
        const data = (await res.json()) as { job?: VideoRenderJob };
        if (active && data.job) {
          setRenderJob(data.job);
          if (data.job.status === 'completed' && currentProjectId) {
            window.clearInterval(timer);
            const pRes = await fetch(`/api/video/${encodeURIComponent(currentProjectId)}`);
            if (pRes.ok) {
              const pData = (await pRes.json()) as { project: VideoProject };
              if (active) {
                setProject(pData.project);
                setDraftEdit(pData.project.edit);
                onProjectUpdated?.(pData.project);
                setNotice('تم التصدير وحُفظت نسخة جديدة جاهزة للمتابعة!');
              }
            }
          } else if (data.job.status === 'failed' || data.job.status === 'cancelled') {
            window.clearInterval(timer);
            if (data.job.status === 'failed') {
              setError(data.job.error || 'فشل تصدير الفيديو.');
            }
          }
        }
      } catch {
        consecutiveErrors += 1;
        if (consecutiveErrors >= 20) window.clearInterval(timer);
      }
    }, 1200);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [isOpen, renderJob?.id, renderJob?.status, currentProjectId, onProjectUpdated]);

  // Auto-dismiss transient toast notice
  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 3200);
    return () => window.clearTimeout(t);
  }, [notice]);

  const activeEdits = useMemo(() => (draftEdit ? buildActiveEditsList(draftEdit) : []), [draftEdit]);
  const previewFilter = useMemo(() => (draftEdit ? buildCssFilterPreview(draftEdit) : 'none'), [draftEdit]);
  const previewTransform = useMemo(() => (draftEdit ? buildCssTransformPreview(draftEdit) : 'none'), [draftEdit]);
  const editedDuration = useMemo(() => (draftEdit ? getEditedDurationSeconds(draftEdit) : 0), [draftEdit]);

  const sourceDuration = Math.max(
    0.5,
    mediaDuration > 0 ? mediaDuration : project?.sources[0]?.duration || editedDuration || 10
  );

  const activeTextOverlaysAtPlayhead = useMemo(
    () =>
      (draftEdit?.textOverlays ?? []).filter(
        (t) => playheadSec >= t.startTime && playheadSec <= t.endTime
      ),
    [draftEdit?.textOverlays, playheadSec]
  );

  const activeSubtitlesAtPlayhead = useMemo(
    () =>
      (draftEdit?.subtitles ?? []).filter(
        (s) => playheadSec >= s.startTime && playheadSec <= s.endTime
      ),
    [draftEdit?.subtitles, playheadSec]
  );

  const rulerTicks = useMemo(() => {
    const count = Math.min(12, Math.max(4, Math.round(4 * timelineZoom)));
    const arr: number[] = [];
    for (let i = 0; i <= count; i++) {
      arr.push((i / count) * sourceDuration);
    }
    return arr;
  }, [sourceDuration, timelineZoom]);

  if (!isOpen) return null;

  const applyOp = (op: VideoEditOperation | VideoEditOperation[], silent = false) => {
    if (!draftEdit || !project) return;
    const ops = Array.isArray(op) ? op : [op];
    setUndoStack((prev) => [...prev.slice(-24), draftEdit]);
    setRedoStack([]);
    const { state, appliedSummaries } = applyVideoEditOperations(draftEdit, ops, project.analysis);
    setDraftEdit(state);
    if (!silent && appliedSummaries.length > 0) {
      setNotice(appliedSummaries[0]);
      setError(null);
    }
  };

  const handleUndo = () => {
    if (undoStack.length === 0 || !draftEdit) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((s) => [...s, draftEdit]);
    setDraftEdit(prev);
  };

  const handleRedo = () => {
    if (redoStack.length === 0 || !draftEdit) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((s) => s.slice(0, -1));
    setUndoStack((s) => [...s, draftEdit]);
    setDraftEdit(next);
  };

  const saveDraft = async (): Promise<VideoProject | null> => {
    if (!project || !draftEdit) return null;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/video/${encodeURIComponent(project.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ edit: draftEdit }),
      });
      const data = (await res.json()) as { project?: VideoProject; error?: string };
      if (!res.ok || !data.project) throw new Error(data.error || 'تعذر حفظ التعديلات.');
      setProject(data.project);
      setDraftEdit(data.project.edit);
      onProjectUpdated?.(data.project);
      setNotice('تم حفظ التعديلات على المشروع.');
      return data.project;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر الحفظ.');
      return null;
    } finally {
      setSaving(false);
    }
  };

  const handleRender = async () => {
    if (!project || !draftEdit) return;
    const saved = await saveDraft();
    if (!saved) return;
    setRendering(true);
    setError(null);
    try {
      const res = await fetch(`/api/video/${encodeURIComponent(saved.id)}/render`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ format: renderFormat }),
      });
      const data = (await res.json()) as { job?: VideoRenderJob; error?: string };
      if (!res.ok || !data.job) throw new Error(data.error || 'تعذر بدء التصدير.');
      setRenderJob(data.job);
      onRenderStarted?.(saved, data.job);
      setActiveSheet(null);
      setNotice(`جاري تصدير الفيديو (${renderFormat.toUpperCase()})...`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر التصدير.');
    } finally {
      setRendering(false);
    }
  };

  const handleSwitchVersion = async (versionId: string) => {
    if (!project) return;
    setSaving(true);
    setError(null);
    try {
      const endpoint =
        versionId === 'original'
          ? `/api/video/${encodeURIComponent(project.id)}/reset-to-original`
          : `/api/video/${encodeURIComponent(project.id)}/version`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ versionId }),
      });
      const data = (await res.json()) as {
        project?: VideoProject;
        videoResult?: ChatVideoResult;
        error?: string;
      };
      if (!res.ok || !data.project) throw new Error(data.error || 'تعذر تبديل النسخة.');
      setProject(data.project);
      setDraftEdit(data.project.edit);
      setUndoStack([]);
      setRedoStack([]);
      onProjectUpdated?.(data.project, data.videoResult);
      setNotice(versionId === 'original' ? 'تمت العودة للفيديو الأصلي.' : 'تم التبديل للنسخة المختارة.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تبديل النسخة.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteProject = async (id: string) => {
    try {
      const res = await fetch(`/api/video/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('تعذر حذف المشروع.');
      setProjectsList((prev) => prev.filter((p) => p.id !== id));
      if (currentProjectId === id) {
        setCurrentProjectId(null);
        setProject(null);
        setDraftEdit(null);
      }
      setNotice('تم حذف المشروع.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حذف المشروع.');
    }
  };

  const openMediaPicker = (mode: PickerMode, sheetAfter: CapCutSheet = null) => {
    setPickerMode(mode);
    setPendingSheetAfterOpen(sheetAfter);
    setPendingFile(null);
    if (pendingFileUrl) {
      URL.revokeObjectURL(pendingFileUrl);
      setPendingFileUrl(null);
    }
    setSelectedExistingId(null);
    setError(null);
    setView('picker');
    void refreshProjectsList();
  };

  const handlePickerConfirm = async () => {
    if (pendingFile) {
      setUploadProgress({ percent: 2, phase: 'جاري تجهيز الملف...' });
      setError(null);
      try {
        const uploaded = await uploadVideoFileToNawa(pendingFile, {
          mode: pickerMode,
          projectId: pickerMode !== 'new_project' ? currentProjectId ?? undefined : undefined,
          onProgress: (percent, phase) => {
            setUploadProgress({
              percent,
              phase: phase === 'init' ? 'تهيئة...' : phase === 'uploading' ? `جاري الرفع ${percent}%` : 'معالجة...',
            });
          },
        });
        if (pickerHd && pickerMode === 'new_project') {
          await fetch(`/api/video/${encodeURIComponent(uploaded.id)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ edit: { ...uploaded.edit, exportQuality: 'high' } }),
          }).catch(() => {});
        }
        setUploadProgress(null);
        setPendingFile(null);
        if (pendingFileUrl) {
          URL.revokeObjectURL(pendingFileUrl);
          setPendingFileUrl(null);
        }
        if (pickerMode === 'merge_clip' || pickerMode === 'audio_track') {
          setProject(uploaded);
          setDraftEdit(uploaded.edit);
          onProjectUpdated?.(uploaded);
          setView('editor');
          setNotice(pickerMode === 'merge_clip' ? 'تم دمج المقطع الجديد في الشريط الزمني!' : 'تمت إضافة مسار الصوت!');
        } else {
          setCurrentProjectId(uploaded.id);
          setView('editor');
          onProjectUpdated?.(uploaded);
          setNotice('تم إنشاء المشروع الجديد بنجاح!');
        }
      } catch (err) {
        setUploadProgress(null);
        setError(err instanceof Error ? err.message : 'فشل رفع الملف.');
      }
      return;
    }

    if (selectedExistingId && pickerMode === 'new_project') {
      setCurrentProjectId(selectedExistingId);
      setView('editor');
    }
  };

  const handleAudioTrackUpload = async (file: File) => {
    if (!currentProjectId) return;
    setUploadProgress({ percent: 5, phase: 'رفع الصوت...' });
    setError(null);
    try {
      const updated = await uploadVideoFileToNawa(file, {
        mode: 'audio_track',
        projectId: currentProjectId,
        onProgress: (percent) => setUploadProgress({ percent, phase: `رفع الصوت ${percent}%` }),
      });
      setProject(updated);
      setDraftEdit(updated.edit);
      onProjectUpdated?.(updated);
      setNotice('تمت إضافة الصوت الخلفي للمشروع!');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر رفع ملف الصوت.');
    } finally {
      setUploadProgress(null);
    }
  };

  const seekToTime = (sec: number) => {
    const clamped = Math.max(0, Math.min(sourceDuration, sec));
    setPlayheadSec(clamped);
    if (videoRef.current) {
      videoRef.current.currentTime = clamped;
    }
  };

  const scrubFromClientX = (clientX: number) => {
    const el = rulerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    seekToTime(pct * sourceDuration);
  };

  const togglePlayback = () => {
    const vid = videoRef.current;
    if (!vid) return;
    if (vid.paused) {
      void vid.play().catch(() => {});
    } else {
      vid.pause();
    }
  };

  const handleFullscreen = () => {
    const el = previewContainerRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    } else if (el.requestFullscreen) {
      void el.requestFullscreen().catch(() => {});
    }
  };

  const openQuickToolFromHome = (sheet: CapCutSheet) => {
    if (currentProjectId || project) {
      setView('editor');
      setActiveSheet(sheet);
    } else {
      openMediaPicker('new_project', sheet);
    }
  };

  const handleDownloadSrt = () => {
    if (!draftEdit || draftEdit.subtitles.length === 0) return;
    const srt = buildSrtFromCues(draftEdit.subtitles);
    const blob = new Blob([srt], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(project?.title || 'subtitles').replace(/\s+/g, '_')}.srt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setNotice('تم تنزيل ملف الترجمة SRT.');
  };

  const handleImportExternalUrl = async (kind: 'music' | 'image' | 'video', rawUrl: string) => {
    const url = rawUrl.trim();
    if (!project || !url) return;
    setExtImporting(true);
    setError(null);
    try {
      const res = await fetch(`/api/video/${encodeURIComponent(project.id)}/import-url`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url,
          kind,
          startTime: kind === 'image' ? playheadSec : undefined,
          endTime: kind === 'image' ? Math.min(sourceDuration || 10, playheadSec + 5) : undefined,
        }),
      });
      const data = (await res.json()) as { project?: VideoProject; summary?: string; error?: string };
      if (!res.ok || !data.project) {
        setError(data.error || 'تعذر استيراد الرابط الخارجي.');
        return;
      }
      setProject(data.project);
      setDraftEdit(structuredClone(data.project.edit));
      setNotice(data.summary || 'تم استيراد الوسائط الخارجية بنجاح.');
      if (kind === 'music') setExtAudioUrl('');
      if (kind === 'image') setExtImageUrl('');
      if (kind === 'video') setExtVideoUrl('');
      onProjectUpdated?.(data.project);
    } catch {
      setError('حدث خطأ أثناء الاتصال لاستيراد الوسائط الخارجية.');
    } finally {
      setExtImporting(false);
    }
  };

  const handleRunAutoMontage = async (style: 'cinematic' | 'reels' | 'clean_fix' | 'dynamic') => {
    if (!project) return;
    setMontageRunning(true);
    setError(null);
    try {
      const res = await fetch(`/api/video/${encodeURIComponent(project.id)}/auto-montage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ style, format: 'mp4' }),
      });
      const data = (await res.json()) as {
        project?: VideoProject;
        renderJob?: VideoRenderJob;
        appliedSummaries?: string[];
        error?: string;
      };
      if (!res.ok || !data.project) {
        setError(data.error || 'تعذر تشغيل المونتاج الاحترافي.');
        return;
      }
      setProject(data.project);
      setDraftEdit(structuredClone(data.project.edit));
      if (data.renderJob) setRenderJob(data.renderJob);
      setNotice((data.appliedSummaries || []).join(' • ') || 'بدأ المونتاج والتصدير الاحترافي.');
      onProjectUpdated?.(data.project);
    } catch {
      setError('حدث خطأ أثناء تشغيل المونتاج الاحترافي.');
    } finally {
      setMontageRunning(false);
    }
  };

  const versions = project?.versions ?? [];
  const activeVersionId = project?.activeVersionId || 'original';
  const streamUrl = project
    ? `/api/video/${encodeURIComponent(project.id)}/stream?v=${encodeURIComponent(activeVersionId)}&t=${project.updatedAt || 0}`
    : '';
  const isJobRunning = renderJob?.status === 'running' || renderJob?.status === 'queued';
  const keyframes = project?.analysis?.keyframes ?? [];

  const resolutionLabel =
    draftEdit?.exportQuality === 'high'
      ? '1080p'
      : draftEdit?.exportQuality === 'small'
      ? '480p'
      : '720p';

  const toolbarItems: Array<{
    id: string;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    action: () => void;
    active?: boolean;
  }> = [
    { id: 'edit', label: 'تعديل', icon: Scissors, action: () => setActiveSheet(activeSheet === 'edit' ? null : 'edit'), active: activeSheet === 'edit' },
    { id: 'audio', label: 'الصوت', icon: Music, action: () => setActiveSheet(activeSheet === 'audio' ? null : 'audio'), active: activeSheet === 'audio' },
    { id: 'text', label: 'النص', icon: Type, action: () => setActiveSheet(activeSheet === 'text' ? null : 'text'), active: activeSheet === 'text' },
    { id: 'effects', label: 'المؤثرات', icon: Sparkles, action: () => setActiveSheet(activeSheet === 'effects' ? null : 'effects'), active: activeSheet === 'effects' },
    { id: 'overlay', label: 'التراكب', icon: Layers, action: () => openMediaPicker('merge_clip') },
    { id: 'captions', label: 'الشروحات', icon: Subtitles, action: () => setActiveSheet(activeSheet === 'captions' ? null : 'captions'), active: activeSheet === 'captions' },
    { id: 'filters', label: 'الفلاتر', icon: Palette, action: () => setActiveSheet(activeSheet === 'filters' ? null : 'filters'), active: activeSheet === 'filters' },
    { id: 'adjust', label: 'ضبط', icon: SlidersHorizontal, action: () => setActiveSheet(activeSheet === 'adjust' ? null : 'adjust'), active: activeSheet === 'adjust' },
    { id: 'stickers', label: 'ملصقات', icon: Smile, action: () => setActiveSheet(activeSheet === 'stickers' ? null : 'stickers'), active: activeSheet === 'stickers' },
    { id: 'ratio', label: 'نسبة العرض', icon: Square, action: () => setActiveSheet(activeSheet === 'ratio' ? null : 'ratio'), active: activeSheet === 'ratio' },
    { id: 'background', label: 'الخلفية', icon: Crop, action: () => setActiveSheet(activeSheet === 'background' ? null : 'background'), active: activeSheet === 'background' },
  ];

  // Hidden real file inputs (shared across views)
  const hiddenInputs = (
    <>
      <input
        ref={fileInputRef}
        type="file"
        accept="video/*,.mp4,.mov,.mkv,.webm,.avi,.m4v,.ts,.flv,.wmv,.3gp"
        className="sr-only"
        onClick={(e) => {
          e.currentTarget.value = '';
        }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          if (pendingFileUrl) URL.revokeObjectURL(pendingFileUrl);
          setPendingFile(f);
          setPendingFileUrl(URL.createObjectURL(f));
          setSelectedExistingId(null);
        }}
      />
      <input
        ref={audioInputRef}
        type="file"
        accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg,.flac"
        className="sr-only"
        onClick={(e) => {
          e.currentTarget.value = '';
        }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleAudioTrackUpload(f);
        }}
      />
    </>
  );

  // =========================================================================
  // VIEW 1: CapCut Home / Projects Screen (matches Screenshot 1)
  // =========================================================================
  if (view === 'home') {
    const quickTools: Array<{ label: string; icon: React.ComponentType<{ className?: string }>; sheet: CapCutSheet }> = [
      { label: 'AutoCut', icon: Scissors, sheet: 'edit' },
      { label: 'التنميق', icon: Wand2, sheet: 'adjust' },
      { label: 'أداة الإنشاء', icon: Sparkles, sheet: 'effects' },
      { label: 'الشرح التلقائي', icon: Subtitles, sheet: 'captions' },
      { label: 'محرر الصور', icon: Palette, sheet: 'filters' },
      { label: 'أداة إنشاء الأغلفة', icon: ImageIcon, sheet: 'text' },
      { label: 'سطح المكتب', icon: Download, sheet: 'export' },
      { label: 'كل الأدوات', icon: Layers, sheet: 'edits_versions' },
    ];

    return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 sm:p-4"
        role="dialog"
        aria-modal="true"
        aria-label="محرر الفيديو"
        data-testid="video-editor-drawer"
        dir="rtl"
      >
        {hiddenInputs}
        <div className="flex h-dvh w-full flex-col overflow-hidden bg-white text-neutral-900 sm:h-[92dvh] sm:max-w-[520px] sm:rounded-3xl sm:shadow-2xl">
          {/* Home Header */}
          <div className="flex items-center justify-between px-4 pt-3.5 pb-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-neutral-100 px-3 py-1 text-xs font-bold text-neutral-800">
              <span className="h-2 w-2 rounded-full bg-[#00D1E0]" aria-hidden="true" />
              الخطة القياسية
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق المحرر"
              data-testid="close-video-editor-btn"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full text-neutral-700 hover:bg-neutral-100"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-4 pb-6 space-y-4">
            {/* Hero Cyan Gradient Cards */}
            <div className="grid grid-cols-3 gap-2.5">
              <button
                type="button"
                data-testid="capcut-new-video-btn"
                onClick={() => openMediaPicker('new_project')}
                className="col-span-2 flex h-28 flex-col items-center justify-center gap-2 rounded-2xl bg-gradient-to-br from-[#6fe7f2] via-[#8be3f6] to-[#5ec0f0] text-neutral-950 shadow-sm transition-transform active:scale-[0.98]"
              >
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-neutral-950 text-white">
                  <Plus className="h-5 w-5 stroke-[2.5]" />
                </span>
                <span className="text-sm font-extrabold">فيديو جديد</span>
              </button>

              <button
                type="button"
                onClick={() => openQuickToolFromHome('filters')}
                className="relative col-span-1 flex h-28 flex-col items-center justify-center gap-2 rounded-2xl bg-gradient-to-br from-[#9eeff5] to-[#7bd7f2] text-neutral-950 shadow-sm transition-transform active:scale-[0.98]"
              >
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-neutral-950 text-white">
                  <ImageIcon className="h-4 w-4" />
                </span>
                <span className="text-xs font-extrabold text-center px-1">تعديل حر</span>
              </button>
            </div>

            {/* 2x4 Quick Tools Grid */}
            <div className="grid grid-cols-4 gap-2">
              {quickTools.map((qt) => {
                const Icon = qt.icon;
                return (
                  <button
                    key={qt.label}
                    type="button"
                    onClick={() => openQuickToolFromHome(qt.sheet)}
                    className="flex flex-col items-center justify-center gap-1.5 rounded-2xl bg-[#f4f5f6] px-2 py-3 text-neutral-800 transition-colors hover:bg-[#e8eaed]"
                  >
                    <Icon className="h-5 w-5 text-neutral-900" />
                    <span className="text-[11px] font-semibold leading-tight text-center">{qt.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Projects Section */}
            <div className="pt-2">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-base font-extrabold text-neutral-900">المشاريع</h3>
                <button
                  type="button"
                  onClick={() => void refreshProjectsList()}
                  className="text-xs font-semibold text-[#008c99] hover:underline"
                >
                  تحديث
                </button>
              </div>

              {projectsLoading ? (
                <div className="flex items-center justify-center py-12 text-neutral-500">
                  <Loader2 className="h-5 w-5 animate-spin ml-2" />
                  <span className="text-xs">جاري تحميل المشاريع...</span>
                </div>
              ) : projectsList.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-14 text-center text-neutral-500">
                  <div className="relative mb-2.5 flex h-14 w-16 items-center justify-center rounded-xl border-2 border-neutral-300 text-neutral-400">
                    <Play className="h-5 w-5 fill-neutral-300 text-neutral-300" />
                    <span className="absolute -bottom-2 -left-2 flex h-6 w-6 items-center justify-center rounded-full bg-white text-neutral-700 shadow-sm">
                      <Scissors className="h-3.5 w-3.5" />
                    </span>
                  </div>
                  <p className="text-sm font-semibold text-neutral-700">ستظهر مشاريعك هنا.</p>
                  <p className="text-xs mt-1">ابدأ الإنشاء الآن.</p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {projectsList.map((p) => {
                    const thumb = p.analysis?.keyframes?.[0]?.filename;
                    return (
                      <div
                        key={p.id}
                        className="flex items-center gap-3 rounded-2xl border border-neutral-200 bg-neutral-50 p-2.5 transition-colors hover:bg-neutral-100"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setCurrentProjectId(p.id);
                            setView('editor');
                          }}
                          className="relative h-14 w-20 shrink-0 overflow-hidden rounded-xl bg-neutral-900"
                        >
                          {thumb ? (
                            <img
                              src={`/api/video/${encodeURIComponent(p.id)}/thumb/${encodeURIComponent(thumb)}`}
                              alt=""
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-neutral-400">
                              <Film className="h-5 w-5" />
                            </div>
                          )}
                          <span className="absolute bottom-1 left-1 rounded bg-black/75 px-1 text-[10px] font-mono-tabular text-white">
                            {formatSecondsToTimecode(p.sources[0]?.duration ?? 0)}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setCurrentProjectId(p.id);
                            setView('editor');
                          }}
                          className="min-w-0 flex-1 text-right"
                        >
                          <p className="truncate text-sm font-bold text-neutral-900">{p.title}</p>
                          <p className="mt-0.5 text-[11px] text-neutral-500 font-mono-tabular">
                            {p.sources[0]?.width ?? 0}×{p.sources[0]?.height ?? 0} · {(p.versions?.length ?? 0)} نسخ
                          </p>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteProject(p.id)}
                          aria-label="حذف المشروع"
                          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-neutral-500 hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Home Bottom Navigation */}
          <div className="flex items-center justify-around border-t border-neutral-200 bg-white px-2 py-2.5 text-[11px] font-semibold text-neutral-500">
            <button
              type="button"
              onClick={() => setView('home')}
              className="flex flex-col items-center gap-1 text-neutral-950"
            >
              <Scissors className="h-5 w-5" />
              <span>تعديل</span>
            </button>
            <button
              type="button"
              onClick={() => openQuickToolFromHome('filters')}
              className="flex flex-col items-center gap-1 hover:text-neutral-900"
            >
              <Palette className="h-5 w-5" />
              <span>الفلاتر</span>
            </button>
            <button
              type="button"
              onClick={() => openMediaPicker('new_project')}
              className="flex flex-col items-center gap-1 text-[#0099a8]"
            >
              <Plus className="h-5 w-5" />
              <span>إنشاء</span>
            </button>
            <button
              type="button"
              onClick={() => openQuickToolFromHome('edits_versions')}
              className="flex flex-col items-center gap-1 hover:text-neutral-900"
            >
              <History className="h-5 w-5" />
              <span>النسخ</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // VIEW 2: CapCut Dark Media Picker (matches Screenshot 2)
  // =========================================================================
  if (view === 'picker') {
    const canAdd = Boolean(pendingFile) || (pickerMode === 'new_project' && Boolean(selectedExistingId));
    return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/95 sm:p-4"
        role="dialog"
        aria-modal="true"
        aria-label="اختيار الوسائط"
        data-testid="video-editor-picker"
        dir="rtl"
      >
        {hiddenInputs}
        <div className="flex h-dvh w-full flex-col overflow-hidden bg-black text-white sm:h-[92dvh] sm:max-w-[540px] sm:rounded-2xl sm:border sm:border-neutral-800">
          {/* Top Bar */}
          <div className="flex items-center justify-between px-4 py-3">
            <button
              type="button"
              onClick={() => setView(currentProjectId ? 'editor' : 'home')}
              aria-label="رجوع"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full text-neutral-200 hover:bg-neutral-900"
            >
              <X className="h-5 w-5" />
            </button>
            <span className="text-sm font-bold text-white">
              {pickerMode === 'merge_clip' ? 'إضافة مقطع للدمج' : pickerMode === 'audio_track' ? 'إضافة مسار صوتي' : 'الأحدث'}
            </span>
            <div className="w-9" />
          </div>

          {/* Tabs */}
          <div className="grid grid-cols-2 border-b border-neutral-800 text-xs font-bold">
            <button
              type="button"
              onClick={() => setPickerTab('videos')}
              className={`py-2.5 border-b-2 transition-colors ${
                pickerTab === 'videos' ? 'border-white text-white' : 'border-transparent text-neutral-400'
              }`}
            >
              مقاطع الفيديو
            </button>
            <button
              type="button"
              onClick={() => setPickerTab('images')}
              className={`py-2.5 border-b-2 transition-colors ${
                pickerTab === 'images' ? 'border-white text-white' : 'border-transparent text-neutral-400'
              }`}
            >
              الصور والملفات
            </button>
          </div>

          {error && (
            <div className="mx-3 mt-2 rounded-lg border border-rose-700/60 bg-rose-950/60 px-3 py-2 text-xs text-rose-200">
              {error}
            </div>
          )}

          {/* Media Grid */}
          <div className="flex-1 overflow-y-auto p-2">
            <div className="grid grid-cols-3 gap-1.5">
              {/* Upload from device tile */}
              <button
                type="button"
                data-testid="picker-choose-file-btn"
                onClick={() => {
                  if (pickerMode === 'audio_track') audioInputRef.current?.click();
                  else fileInputRef.current?.click();
                }}
                className="flex aspect-square flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-neutral-700 bg-neutral-900 text-neutral-200 hover:border-[#00D1E0] hover:text-[#00D1E0]"
              >
                <Upload className="h-6 w-6" />
                <span className="text-[11px] font-bold text-center px-1">من الجهاز</span>
              </button>

              {/* Selected local file preview */}
              {pendingFile && (
                <div className="relative aspect-square overflow-hidden rounded-lg border-2 border-[#00D1E0] bg-neutral-900">
                  {pendingFileUrl && pendingFile.type.startsWith('video/') ? (
                    <video src={pendingFileUrl} className="h-full w-full object-cover" muted playsInline />
                  ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center p-2 text-center">
                      <Film className="h-6 w-6 text-[#00D1E0]" />
                      <span className="mt-1 line-clamp-2 text-[10px] text-neutral-200">{pendingFile.name}</span>
                    </div>
                  )}
                  <span className="absolute top-1.5 right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-[#00D1E0] text-black font-bold text-[10px]">
                    1
                  </span>
                </div>
              )}

              {/* Existing studio videos */}
              {pickerTab === 'videos' &&
                pickerMode === 'new_project' &&
                projectsList.map((p) => {
                  const thumb = p.analysis?.keyframes?.[0]?.filename;
                  const isSelected = selectedExistingId === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setSelectedExistingId(isSelected ? null : p.id);
                        setPendingFile(null);
                      }}
                      className={`relative aspect-square overflow-hidden rounded-lg bg-neutral-900 ${
                        isSelected ? 'ring-2 ring-[#00D1E0]' : ''
                      }`}
                    >
                      {thumb ? (
                        <img
                          src={`/api/video/${encodeURIComponent(p.id)}/thumb/${encodeURIComponent(thumb)}`}
                          alt=""
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-neutral-500">
                          <Film className="h-6 w-6" />
                        </div>
                      )}
                      <span
                        className={`absolute top-1.5 right-1.5 h-5 w-5 rounded-full border-2 flex items-center justify-center ${
                          isSelected ? 'border-[#00D1E0] bg-[#00D1E0] text-black' : 'border-white/90 bg-black/30'
                        }`}
                      >
                        {isSelected && <CheckCircle2 className="h-3.5 w-3.5" />}
                      </span>
                      <span className="absolute bottom-1 left-1 rounded bg-black/70 px-1 text-[10px] font-mono-tabular text-white">
                        {formatSecondsToTimecode(p.sources[0]?.duration ?? 0)}
                      </span>
                    </button>
                  );
                })}
            </div>

            {pickerTab === 'images' && (
              <div className="mt-6 flex flex-col items-center justify-center text-center text-neutral-400 px-4">
                <ImageIcon className="h-8 w-8 mb-2 text-neutral-600" />
                <p className="text-xs">يمكنك اختيار فيديو أو ملف وسائط من جهازك عبر زر «من الجهاز» بالأعلى.</p>
              </div>
            )}
          </div>

          {/* Bottom Bar (HD toggle + cyan Add CTA) */}
          <div className="flex items-center justify-between gap-3 border-t border-neutral-900 bg-[#0c0c0c] px-4 py-3">
            <button
              type="button"
              onClick={() => setPickerHd((v) => !v)}
              className="inline-flex items-center gap-2 text-xs font-semibold text-neutral-200"
            >
              <span
                className={`h-4 w-4 rounded-full border flex items-center justify-center ${
                  pickerHd ? 'border-[#00D1E0] bg-[#00D1E0]' : 'border-neutral-500'
                }`}
              >
                {pickerHd && <span className="h-1.5 w-1.5 rounded-full bg-black" />}
              </span>
              <span>دقة عالية</span>
            </button>

            <button
              type="button"
              data-testid="picker-add-btn"
              disabled={!canAdd || Boolean(uploadProgress)}
              onClick={() => void handlePickerConfirm()}
              className="inline-flex min-h-[38px] items-center justify-center gap-2 rounded-lg bg-[#00D1E0] px-6 text-sm font-extrabold text-black transition-opacity hover:opacity-90 disabled:opacity-35"
            >
              {uploadProgress ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>{uploadProgress.phase}</span>
                </>
              ) : (
                <span>إضافة</span>
              )}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // VIEW 3: CapCut Main Dark Editor Workspace (matches Screenshot 3!)
  // =========================================================================
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/95 sm:p-3"
      role="dialog"
      aria-modal="true"
      aria-label="محرر الفيديو"
      data-testid="video-editor-drawer"
      dir="rtl"
    >
      {hiddenInputs}
      <div className="relative flex h-dvh w-full flex-col overflow-hidden bg-black text-white sm:h-[94dvh] sm:max-w-[560px] md:max-w-[920px] lg:max-w-[1060px] sm:rounded-2xl sm:border sm:border-neutral-800 sm:shadow-2xl">
        {/* Top Bar (Exact CapCut style: Export cyan, 1080p pill, search/edits, projects, close X) */}
        <header className="flex h-12 shrink-0 items-center justify-between gap-2 bg-black px-3 border-b border-neutral-900">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق المحرر"
              data-testid="close-video-editor-btn"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full text-white hover:bg-neutral-900"
            >
              <X className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setView('home');
                void refreshProjectsList();
              }}
              aria-label="المشاريع"
              title="المشاريع"
              data-testid="editor-home-btn"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full text-neutral-300 hover:bg-neutral-900 hover:text-white"
            >
              <FolderOpen className="h-4.5 w-4.5" />
            </button>
            <button
              type="button"
              onClick={() => setActiveSheet(activeSheet === 'edits_versions' ? null : 'edits_versions')}
              aria-label="التعديلات والنسخ"
              title="التعديلات والنسخ"
              data-testid="editor-edits-btn"
              className="relative inline-flex h-9 w-9 items-center justify-center rounded-full text-neutral-300 hover:bg-neutral-900 hover:text-white"
            >
              <Search className="h-4.5 w-4.5" />
              {activeEdits.length > 0 && (
                <span className="absolute top-1 left-1 min-w-[14px] h-[14px] rounded-full bg-[#00D1E0] px-1 text-[9px] font-extrabold leading-[14px] text-black text-center">
                  {activeEdits.length}
                </span>
              )}
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveSheet(activeSheet === 'export' ? null : 'export')}
              data-testid="editor-quality-pill"
              className="inline-flex h-8 items-center gap-1 rounded-full bg-[#1f1f1f] px-3 text-xs font-semibold text-neutral-100 hover:bg-[#2a2a2a]"
            >
              <span className="font-mono-tabular">{resolutionLabel} · {renderFormat.toUpperCase()}</span>
              <ChevronDown className="h-3.5 w-3.5 text-neutral-400" />
            </button>

            <button
              type="button"
              onClick={() => void handleRender()}
              disabled={rendering || saving || !draftEdit || isJobRunning}
              data-testid="editor-export-btn"
              className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg bg-[#00D1E0] px-4 text-xs font-extrabold text-black transition-opacity hover:opacity-90 disabled:opacity-45"
            >
              {rendering || isJobRunning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              <span>تصدير</span>
            </button>
          </div>
        </header>

        {/* Status / Toast / Render progress banners */}
        {(error || notice || isJobRunning || uploadProgress || (renderJob?.status === 'completed' && renderJob.downloadUrl)) && (
          <div className="shrink-0 space-y-1 bg-[#0a0a0a] px-3 py-1.5 border-b border-neutral-900">
            {error && (
              <div className="flex items-center justify-between gap-2 rounded-lg bg-rose-950/80 border border-rose-700/50 px-2.5 py-1.5 text-xs text-rose-200">
                <span className="truncate">{error}</span>
                <button type="button" onClick={() => setError(null)} aria-label="إغلاق الخطأ"><X className="h-3.5 w-3.5" /></button>
              </div>
            )}
            {notice && !error && (
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#00D1E0]">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{notice}</span>
              </div>
            )}
            {uploadProgress && (
              <div className="flex items-center gap-2 text-[11px] text-neutral-200">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#00D1E0]" />
                <span>{uploadProgress.phase}</span>
              </div>
            )}
            {isJobRunning && renderJob && (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] text-neutral-200">
                  <span>جاري التصدير ({renderJob.format.toUpperCase()})...</span>
                  <span className="font-mono-tabular font-bold text-[#00D1E0]">{Math.round(renderJob.progress)}%</span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-neutral-800">
                  <div className="h-full rounded-full bg-[#00D1E0] transition-all" style={{ width: `${Math.max(4, Math.min(100, renderJob.progress))}%` }} />
                </div>
              </div>
            )}
            {renderJob?.status === 'completed' && renderJob.downloadUrl && !isJobRunning && (
              <div className="flex items-center justify-between gap-2 text-[11px] text-emerald-300">
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  تم تصدير النسخة الجديدة!
                </span>
                <a
                  href={renderJob.downloadUrl}
                  download
                  className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-0.5 text-[11px] font-bold text-white hover:bg-emerald-500"
                >
                  <Download className="h-3 w-3" />
                  تنزيل
                </a>
              </div>
            )}
          </div>
        )}

        {/* Loading state */}
        {loading && (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 text-neutral-300">
            <Loader2 className="h-7 w-7 animate-spin text-[#00D1E0]" />
            <p className="text-xs">جاري تحميل مشروع الفيديو...</p>
          </div>
        )}

        {/* Empty/No project fallback inside editor */}
        {!loading && (!project || !draftEdit) && (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-neutral-400">
            <Film className="h-10 w-10 text-neutral-600" />
            <p className="text-sm font-semibold text-white">لا يوجد مشروع مفتوح</p>
            <button
              type="button"
              onClick={() => openMediaPicker('new_project')}
              className="rounded-xl bg-[#00D1E0] px-5 py-2.5 text-xs font-extrabold text-black"
            >
              اختر فيديو للبدء
            </button>
          </div>
        )}

        {/* Center Preview Stage */}
        {!loading && project && draftEdit && (
          <div
            ref={previewContainerRef}
            className="relative flex flex-1 min-h-[190px] items-center justify-center overflow-hidden bg-black px-3 py-2"
          >
            <div
              className={`relative flex items-center justify-center overflow-hidden bg-black ${getPreviewAspectClass(draftEdit.effects.aspectRatio)}`}
              style={{
                border:
                  (draftEdit.effects.borderWidth ?? 0) > 0
                    ? `${Math.min(12, (draftEdit.effects.borderWidth ?? 0) / 2)}px solid ${draftEdit.effects.borderColor || '#ffffff'}`
                    : undefined,
              }}
            >
              <video
                ref={videoRef}
                src={streamUrl}
                playsInline
                preload="metadata"
                onLoadedMetadata={(e) => {
                  const dur = e.currentTarget.duration;
                  if (Number.isFinite(dur) && dur > 0) {
                    setMediaDuration(dur);
                  }
                  e.currentTarget.muted = Boolean(draftEdit.audio.muted);
                  e.currentTarget.volume = Math.max(0, Math.min(1, draftEdit.audio.volume));
                  e.currentTarget.playbackRate = Math.max(0.25, Math.min(4, draftEdit.effects.speed));
                }}
                onTimeUpdate={(e) => {
                  if (!scrubbingRef.current) setPlayheadSec(e.currentTarget.currentTime);
                }}
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                onClick={togglePlayback}
                style={{ filter: previewFilter, transform: previewTransform }}
                className="max-h-full max-w-full cursor-pointer object-contain transition-[filter,transform] duration-150"
              />

              {/* Letterbox preview */}
              {draftEdit.effects.letterbox && (
                <>
                  <div className="pointer-events-none absolute top-0 left-0 right-0 h-[10%] bg-black z-10" />
                  <div className="pointer-events-none absolute bottom-0 left-0 right-0 h-[10%] bg-black z-10" />
                </>
              )}

              {/* Watermark preview */}
              {draftEdit.effects.watermarkText && (
                <div className="pointer-events-none absolute top-2.5 right-2.5 z-20 rounded bg-black/50 px-2 py-0.5 text-[11px] font-bold text-white/90">
                  {draftEdit.effects.watermarkText}
                </div>
              )}

              {/* Privacy regions preview */}
              {(draftEdit.privacyRegions ?? []).map((pr) => (
                <div
                  key={pr.id}
                  style={{
                    left: `${pr.x}%`,
                    top: `${pr.y}%`,
                    width: `${pr.width}%`,
                    height: `${pr.height}%`,
                  }}
                  className={`pointer-events-none absolute z-10 rounded border border-dashed border-white/50 ${
                    pr.mode === 'blackout' ? 'bg-black/95' : 'bg-white/20 backdrop-blur-md'
                  }`}
                />
              ))}

              {/* External image/logo overlays preview */}
              {project &&
                (draftEdit.imageOverlays ?? []).map((img) => {
                  const st = img.startTime ?? 0;
                  const et = img.endTime ?? (sourceDuration || 99999);
                  if (playheadSec < st || playheadSec > et) return null;
                  return (
                    <img
                      key={img.id}
                      src={`/api/video/${encodeURIComponent(project.id)}/overlay/${encodeURIComponent(img.filename)}`}
                      alt={img.originalName || 'صورة مضافة'}
                      style={{
                        left: `${img.x}%`,
                        top: `${img.y}%`,
                        width: `${img.widthPct}%`,
                        opacity: img.opacity,
                        transform: 'translate(-50%, -50%)',
                      }}
                      className="pointer-events-none absolute z-20 max-h-[80%] object-contain rounded"
                    />
                  );
                })}

              {/* Highlight boxes preview */}
              {(draftEdit.highlightBoxes ?? []).map((hb) => (
                <div
                  key={hb.id}
                  style={{
                    left: `${hb.x}%`,
                    top: `${hb.y}%`,
                    width: `${hb.width}%`,
                    height: `${hb.height}%`,
                    borderColor: hb.color,
                    borderWidth: hb.thickness === 'fill' ? 0 : 2,
                    backgroundColor: hb.thickness === 'fill' ? `${hb.color}44` : 'transparent',
                  }}
                  className="pointer-events-none absolute z-10 rounded"
                />
              ))}

              {/* Active text overlays at playhead */}
              {activeTextOverlaysAtPlayhead.map((ov) => (
                <div
                  key={ov.id}
                  style={{
                    left: `${ov.x ?? 50}%`,
                    top: `${ov.y ?? 50}%`,
                    transform: 'translate(-50%, -50%)',
                    color: ov.color || '#ffffff',
                    backgroundColor: (ov.backgroundOpacity ?? 0) > 0 ? (ov.backgroundColor || '#000000') : 'transparent',
                    fontSize: `${Math.max(12, Math.min(34, (ov.fontSize || 34) * 0.5))}px`,
                  }}
                  className="pointer-events-none absolute z-20 max-w-[90%] rounded px-2 py-0.5 font-extrabold text-center shadow"
                >
                  {ov.text}
                </div>
              ))}

              {/* Active subtitles at playhead */}
              {activeSubtitlesAtPlayhead.map((sb) => (
                <div
                  key={sb.id}
                  className="pointer-events-none absolute bottom-3 left-1/2 z-20 max-w-[92%] -translate-x-1/2 rounded bg-black/75 px-2.5 py-0.5 text-center text-xs font-semibold text-white"
                >
                  {sb.text}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Playback Controls Row (matches Screenshot 3) */}
        {!loading && project && draftEdit && (
          <div className="flex h-10 shrink-0 items-center justify-between bg-[#060606] px-3 border-t border-neutral-900">
            <div dir="ltr" className="flex items-center gap-1.5 text-[11px] font-mono-tabular">
              <span className="text-white font-semibold">{formatSecondsToTimecode(playheadSec)}</span>
              <span className="text-neutral-500">/</span>
              <span className="text-neutral-400">{formatSecondsToTimecode(sourceDuration)}</span>
            </div>

            <button
              type="button"
              onClick={togglePlayback}
              aria-label={isPlaying ? 'إيقاف مؤقت' : 'تشغيل'}
              data-testid="editor-play-btn"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full text-white hover:bg-neutral-800"
            >
              {isPlaying ? <Pause className="h-5 w-5 fill-white" /> : <Play className="h-5 w-5 fill-white" />}
            </button>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handleUndo}
                disabled={undoStack.length === 0}
                aria-label="تراجع"
                data-testid="editor-undo-btn"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full text-neutral-200 hover:bg-neutral-800 disabled:opacity-35"
              >
                <Undo2 className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={handleRedo}
                disabled={redoStack.length === 0}
                aria-label="إعادة"
                data-testid="editor-redo-btn"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full text-neutral-200 hover:bg-neutral-800 disabled:opacity-35"
              >
                <Redo2 className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={handleFullscreen}
                aria-label="ملء الشاشة"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full text-neutral-200 hover:bg-neutral-800"
              >
                <Maximize2 className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {/* Multitrack Center-Playhead Timeline (dir="ltr" for exact scrub coordinates!) */}
        {!loading && project && draftEdit && (
          <div
            data-testid="video-editor-timeline"
            dir="ltr"
            className="shrink-0 bg-[#0d0d0d] px-2 pt-1.5 pb-2 border-t border-neutral-900 select-none"
          >
            {/* Compact Quick Actions + Zoom */}
            <div className="mb-1.5 flex items-center justify-between gap-2 text-[10px] text-neutral-400" dir="rtl">
              <div className="flex items-center gap-1.5">
                <span className="font-mono-tabular">المدة المعدّلة: <strong className="text-neutral-200">{formatSecondsToTimecode(editedDuration)}</strong></span>
                {draftEdit.audio.muted && (
                  <span className="rounded bg-rose-950/70 px-1.5 py-0.5 text-rose-300">مكتوم</span>
                )}
              </div>
              <label className="inline-flex items-center gap-1">
                <ZoomIn className="h-3 w-3" />
                <input
                  type="range"
                  min={1}
                  max={6}
                  step={0.5}
                  value={timelineZoom}
                  onChange={(e) => setTimelineZoom(Number(e.target.value))}
                  aria-label="تكبير الخط الزمني"
                  className="w-16 accent-[#00D1E0]"
                />
                <span className="font-mono-tabular">{timelineZoom}x</span>
              </label>
            </div>

            <div className="flex items-stretch gap-2">
              {/* Left quick clip controls column (Mute + AI Cut matching CapCut screenshot) */}
              <div className="flex w-[108px] shrink-0 flex-col gap-1.5 pt-5 text-[9px] font-semibold text-neutral-300" dir="rtl">
                <div className="flex gap-1">
                  <button
                    type="button"
                    data-testid="timeline-mute-btn"
                    onClick={() => applyOp({ type: 'set_audio', patch: { muted: !draftEdit.audio.muted } })}
                    className={`flex h-11 flex-1 flex-col items-center justify-center gap-0.5 rounded-lg border px-1 transition-colors ${
                      draftEdit.audio.muted
                        ? 'border-rose-600/60 bg-rose-950/60 text-rose-200'
                        : 'border-neutral-800 bg-[#181818] text-neutral-200 hover:bg-[#232323]'
                    }`}
                  >
                    {draftEdit.audio.muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
                    <span className="leading-tight text-center">{draftEdit.audio.muted ? 'إلغاء الكتم' : 'كتم صوت المقطع'}</span>
                  </button>
                  <button
                    type="button"
                    data-testid="timeline-ai-cut-btn"
                    disabled={montageRunning || isJobRunning}
                    onClick={() => void handleRunAutoMontage('clean_fix')}
                    title="القص بالذكاء الاصطناعي"
                    className="relative flex h-11 flex-1 flex-col items-center justify-center gap-0.5 rounded-lg border border-neutral-800 bg-[#181818] px-1 text-[#00D1E0] hover:bg-[#232323] disabled:opacity-50"
                  >
                    <span className="absolute -top-1.5 -left-0.5 rounded bg-orange-500 px-1 text-[7px] font-extrabold text-white leading-tight">
                      New
                    </span>
                    {montageRunning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Scissors className="h-3.5 w-3.5" />}
                    <span className="leading-tight text-center text-neutral-100">القص الذكي</span>
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveSheet('audio')}
                  className="flex h-7 items-center justify-center rounded-md bg-[#181818] text-neutral-300 hover:bg-[#232323]"
                  aria-label="مسار الصوت"
                  title="مسار الصوت"
                >
                  <Music className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setActiveSheet('text')}
                  className="flex h-7 items-center justify-center rounded-md bg-[#181818] text-neutral-300 hover:bg-[#232323]"
                  aria-label="مسار النص"
                  title="مسار النص"
                >
                  <Type className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* Scrollable Timeline Tracks (exact 0%..100% shared width!) */}
              <div className="min-w-0 flex-1 overflow-x-auto pb-1 pl-1 pr-1">
                <div
                  style={{ width: `${Math.max(100, timelineZoom * 100)}%`, minWidth: '100%' }}
                  className="relative space-y-1.5"
                >
                  {/* Ruler with Pointer Drag Scrubbing */}
                  <div
                    ref={rulerRef}
                    role="slider"
                    aria-label="مؤشر الوقت"
                    aria-valuemin={0}
                    aria-valuemax={Math.round(sourceDuration)}
                    aria-valuenow={Math.round(playheadSec)}
                    tabIndex={0}
                    onPointerDown={(e) => {
                      scrubbingRef.current = true;
                      e.currentTarget.setPointerCapture(e.pointerId);
                      scrubFromClientX(e.clientX);
                    }}
                    onPointerMove={(e) => {
                      if (!scrubbingRef.current) return;
                      scrubFromClientX(e.clientX);
                    }}
                    onPointerUp={(e) => {
                      scrubbingRef.current = false;
                      e.currentTarget.releasePointerCapture(e.pointerId);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'ArrowRight') seekToTime(playheadSec + 1);
                      if (e.key === 'ArrowLeft') seekToTime(playheadSec - 1);
                    }}
                    className="relative h-5 cursor-ew-resize touch-none"
                  >
                    {rulerTicks.map((t, idx) => {
                      const pct = (t / sourceDuration) * 100;
                      return (
                        <span
                          key={idx}
                          style={{
                            left: `${pct}%`,
                            transform: idx === 0 ? 'translateX(4px)' : idx === rulerTicks.length - 1 ? 'translateX(calc(-100% - 2px))' : 'translateX(-50%)',
                          }}
                          className="absolute top-0 text-[9px] font-mono-tabular text-neutral-400"
                        >
                          {formatSecondsToTimecode(t)}
                        </span>
                      );
                    })}
                  </div>

                  {/* Video Filmstrip Track */}
                  <div className="relative h-11 w-full overflow-hidden rounded-lg bg-[#191919]">
                    {/* Keyframe filmstrip background */}
                    {keyframes.length > 0 && (
                      <div className="pointer-events-none absolute inset-0 flex opacity-65">
                        {keyframes.slice(0, 12).map((kf) => (
                          <img
                            key={kf.filename}
                            src={`/api/video/${encodeURIComponent(project.id)}/thumb/${encodeURIComponent(kf.filename)}`}
                            alt=""
                            className="h-full flex-1 object-cover border-r border-black/30"
                          />
                        ))}
                      </div>
                    )}
                    {draftEdit.segments.map((seg) => {
                      const leftPct = (seg.startTime / sourceDuration) * 100;
                      const widthPct = Math.max(3, ((seg.endTime - seg.startTime) / sourceDuration) * 100);
                      const selected = selectedSegmentId === seg.id;
                      return (
                        <button
                          key={seg.id}
                          type="button"
                          onClick={() => {
                            setSelectedSegmentId(seg.id);
                            seekToTime(seg.startTime);
                          }}
                          style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                          title={`${formatSecondsToTimecode(seg.startTime)} → ${formatSecondsToTimecode(seg.endTime)}`}
                          className={`absolute top-0 bottom-0 flex items-end overflow-hidden border transition-colors ${
                            seg.deleted
                              ? 'border-rose-500/70 bg-rose-950/75 text-rose-200 line-through'
                              : selected
                              ? 'border-2 border-white bg-[#00D1E0]/20 text-white'
                              : 'border-neutral-600/70 bg-teal-900/35 text-white hover:bg-[#00D1E0]/25'
                          }`}
                        >
                          <span className="truncate bg-black/60 px-1 py-0.5 text-[9px] font-mono-tabular">
                            {Math.max(0.1, seg.endTime - seg.startTime).toFixed(1)}s
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Audio Track Bar */}
                  <div className="relative flex h-7 items-center overflow-hidden rounded-md bg-[#181818] px-2">
                    {draftEdit.bgAudioTrack ? (
                      <div className="flex w-full items-center justify-between gap-2 text-[10px] font-semibold text-emerald-300" dir="rtl">
                        <span className="truncate">♪ {draftEdit.bgAudioTrack.originalName}</span>
                        <button
                          type="button"
                          onClick={() => applyOp({ type: 'clear_bg_audio' })}
                          className="text-rose-300 hover:underline shrink-0"
                        >
                          إزالة
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setActiveSheet('audio')}
                        className="flex w-full items-center gap-1.5 text-[10px] font-semibold text-neutral-300 hover:text-white"
                        dir="rtl"
                      >
                        <Plus className="h-3 w-3" />
                        <span>إضافة صوت</span>
                      </button>
                    )}
                    {draftEdit.sfxEvents.map((sx) => (
                      <span
                        key={sx.id}
                        onClick={() => seekToTime(sx.startTime)}
                        style={{ left: `${(sx.startTime / sourceDuration) * 100}%` }}
                        title={sx.label}
                        className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 cursor-pointer rounded-full bg-purple-400 ring-1 ring-white"
                      />
                    ))}
                  </div>

                  {/* Text / Captions Track Bar */}
                  <div className="relative flex h-7 items-center overflow-hidden rounded-md bg-[#181818] px-2">
                    {draftEdit.textOverlays.length === 0 && draftEdit.subtitles.length === 0 ? (
                      <button
                        type="button"
                        onClick={() => {
                          setNewTextStart(playheadSec.toFixed(1));
                          setNewTextEnd(Math.min(sourceDuration, playheadSec + 4).toFixed(1));
                          setActiveSheet('text');
                        }}
                        className="flex w-full items-center gap-1.5 text-[10px] font-semibold text-neutral-300 hover:text-white"
                        dir="rtl"
                      >
                        <Plus className="h-3 w-3" />
                        <span>إضافة نص</span>
                      </button>
                    ) : (
                      <>
                        {draftEdit.textOverlays.map((ov) => (
                          <button
                            key={ov.id}
                            type="button"
                            onClick={() => {
                              seekToTime(ov.startTime);
                              setActiveSheet('text');
                            }}
                            style={{
                              left: `${(ov.startTime / sourceDuration) * 100}%`,
                              width: `${Math.max(8, ((ov.endTime - ov.startTime) / sourceDuration) * 100)}%`,
                            }}
                            className="absolute top-0.5 bottom-0.5 truncate rounded bg-amber-500/90 px-1.5 text-[10px] font-bold text-black"
                          >
                            {ov.text}
                          </button>
                        ))}
                        {draftEdit.subtitles.map((sb) => (
                          <button
                            key={sb.id}
                            type="button"
                            onClick={() => {
                              seekToTime(sb.startTime);
                              setActiveSheet('captions');
                            }}
                            style={{
                              left: `${(sb.startTime / sourceDuration) * 100}%`,
                              width: `${Math.max(8, ((sb.endTime - sb.startTime) / sourceDuration) * 100)}%`,
                            }}
                            className="absolute top-0.5 bottom-0.5 truncate rounded bg-sky-500/90 px-1.5 text-[10px] font-semibold text-white"
                          >
                            {sb.text}
                          </button>
                        ))}
                      </>
                    )}
                  </div>

                  {/* Crisp White Playhead Line */}
                  <div
                    style={{ left: `${Math.max(0, Math.min(100, (playheadSec / sourceDuration) * 100))}%` }}
                    className="pointer-events-none absolute top-0 bottom-0 z-30 w-0.5 bg-white shadow-[0_0_6px_rgba(255,255,255,0.65)]"
                  />
                </div>
              </div>

              {/* Separate Append Clip (+) column aligned with video filmstrip */}
              <div className="flex w-8 shrink-0 flex-col pt-[26px]">
                <button
                  type="button"
                  data-testid="timeline-add-clip-btn"
                  onClick={() => openMediaPicker('merge_clip')}
                  aria-label="إضافة مقطع جديد"
                  title="إضافة / دمج مقطع"
                  className="flex h-11 w-8 items-center justify-center rounded-lg bg-white text-black hover:bg-neutral-200"
                >
                  <Plus className="h-4.5 w-4.5 stroke-[2.5]" />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Slide-Up Dark Tool Sub-Sheet (anchored above bottom toolbar so toolbar never clips!) */}
        {activeSheet && project && draftEdit && (
          <div
            data-testid={`editor-sheet-${activeSheet}`}
            className="absolute bottom-[62px] left-0 right-0 z-40 max-h-[48dvh] overflow-y-auto border-t border-neutral-800 bg-[#121212]/98 px-3.5 py-3 text-white shadow-[0_-10px_28px_rgba(0,0,0,0.75)] backdrop-blur-sm"
          >
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-xs font-extrabold text-white">
                {activeSheet === 'edit' && 'تعديل المقطع والقص'}
                {activeSheet === 'audio' && 'الصوت والموسيقى والمؤثرات'}
                {activeSheet === 'text' && 'النصوص والعلامة المائية'}
                {activeSheet === 'effects' && 'المؤثرات والكروما والإصلاح'}
                {activeSheet === 'captions' && 'الشروحات والترجمة (SRT)'}
                {activeSheet === 'filters' && 'الألوان والفلاتر الحرة'}
                {activeSheet === 'adjust' && 'ضبط الألوان والإضاءة'}
                {activeSheet === 'stickers' && 'ملصقات وشارات سريعة'}
                {activeSheet === 'ratio' && 'نسبة العرض والأبعاد'}
                {activeSheet === 'background' && 'الخلفية والإطار'}
                {activeSheet === 'edits_versions' && `التعديلات النشطة (${activeEdits.length}) والنسخ`}
                {activeSheet === 'export' && 'إعدادات التصدير'}
              </h3>
              <button
                type="button"
                onClick={() => setActiveSheet(null)}
                aria-label="إغلاق اللوحة"
                className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-neutral-800 text-neutral-200 hover:bg-neutral-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* EDIT SHEET */}
            {activeSheet === 'edit' && (
              <div className="space-y-3">
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                  <DarkActionBtn icon={Scissors} label="تقسيم هنا" onClick={() => applyOp({ type: 'split_at', time: playheadSec })} />
                  <DarkActionBtn
                    icon={ChevronRight}
                    label="قص قبل المؤشر"
                    onClick={() => {
                      if (playheadSec <= 0.1) return;
                      applyOp({ type: 'cut_range', startTime: 0, endTime: playheadSec, reason: 'قص قبل المؤشر' });
                    }}
                  />
                  <DarkActionBtn
                    icon={ChevronLeft}
                    label="قص بعد المؤشر"
                    onClick={() => {
                      if (playheadSec >= sourceDuration - 0.1) return;
                      applyOp({ type: 'cut_range', startTime: playheadSec, endTime: sourceDuration, reason: 'قص بعد المؤشر' });
                    }}
                  />
                  <DarkActionBtn
                    icon={Trash2}
                    label="حذف / استعادة"
                    onClick={() => {
                      const targetId = selectedSegmentId ?? draftEdit.segments[0]?.id;
                      const seg = draftEdit.segments.find((s) => s.id === targetId);
                      if (seg) {
                        applyOp({ type: seg.deleted ? 'restore_segment' : 'delete_segment', segmentId: seg.id });
                      }
                    }}
                  />
                  <DarkActionBtn
                    icon={RotateCcw}
                    label={`تدوير ${draftEdit.color.rotate}°`}
                    onClick={() => applyOp({ type: 'adjust_color', patch: { rotate: ((draftEdit.color.rotate + 90) % 360) as 0 | 90 | 180 | 270 } })}
                  />
                  <DarkActionBtn
                    icon={Copy}
                    label="قلب أفقي"
                    active={draftEdit.color.flipH}
                    onClick={() => applyOp({ type: 'adjust_color', patch: { flipH: !draftEdit.color.flipH } })}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <DarkSlider
                    label="السرعة"
                    value={draftEdit.effects.speed}
                    min={0.25}
                    max={4}
                    step={0.25}
                    suffix="x"
                    onChange={(v) => applyOp({ type: 'set_effects', patch: { speed: v } }, true)}
                  />
                  <DarkSlider
                    label="التكبير (Zoom)"
                    value={draftEdit.effects.zoom}
                    min={1}
                    max={2.2}
                    step={0.05}
                    suffix="x"
                    onChange={(v) => applyOp({ type: 'set_effects', patch: { zoom: v } }, true)}
                  />
                </div>

                <div className="flex flex-wrap gap-1.5">
                  <DarkChip active={draftEdit.color.flipV} label="قلب عمودي" onClick={() => applyOp({ type: 'adjust_color', patch: { flipV: !draftEdit.color.flipV } })} />
                  <DarkChip active={draftEdit.effects.reverse} label="تشغيل معكوس" onClick={() => applyOp({ type: 'set_effects', patch: { reverse: !draftEdit.effects.reverse } })} />
                  <DarkChip label="قص الحواف السوداء" onClick={() => applyOp({ type: 'auto_crop_borders' })} />
                  <DarkChip label="حذف الصمت" onClick={() => applyOp({ type: 'remove_silences' })} />
                  <DarkChip label="حذف اللقطات المتجمدة" onClick={() => applyOp({ type: 'remove_freeze_and_black' })} />
                  <DarkChip label="حذف تشوهات السريع" onClick={() => applyOp({ type: 'remove_fast_motion_glitches' })} />
                  {selectedSegmentId && (
                    <>
                      <DarkChip label="تحريك للأمام" onClick={() => applyOp({ type: 'move_segment', segmentId: selectedSegmentId, direction: 'up' })} />
                      <DarkChip label="تحريك للخلف" onClick={() => applyOp({ type: 'move_segment', segmentId: selectedSegmentId, direction: 'down' })} />
                    </>
                  )}
                </div>

                {/* Autonomous Pro Auto-Montage */}
                <div className="rounded-xl border border-[#00D1E0]/25 bg-[#122024] p-2.5 space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-bold text-[#00D1E0]">
                    <span>مونتاج احترافي تلقائي (يكمل على آخر نسخة)</span>
                    {montageRunning && <span className="text-neutral-300">جاري التنفيذ...</span>}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                    <button type="button" disabled={montageRunning} onClick={() => void handleRunAutoMontage('cinematic')} className="rounded-lg bg-[#00D1E0]/15 px-2.5 py-1.5 text-[11px] font-bold text-[#67e8f9] hover:bg-[#00D1E0]/25 disabled:opacity-50">سينمائي فخم</button>
                    <button type="button" disabled={montageRunning} onClick={() => void handleRunAutoMontage('reels')} className="rounded-lg bg-[#00D1E0]/15 px-2.5 py-1.5 text-[11px] font-bold text-[#67e8f9] hover:bg-[#00D1E0]/25 disabled:opacity-50">ريلز / تيك توك</button>
                    <button type="button" disabled={montageRunning} onClick={() => void handleRunAutoMontage('clean_fix')} className="rounded-lg bg-[#00D1E0]/15 px-2.5 py-1.5 text-[11px] font-bold text-[#67e8f9] hover:bg-[#00D1E0]/25 disabled:opacity-50">تنظيف وتثبيت</button>
                    <button type="button" disabled={montageRunning} onClick={() => void handleRunAutoMontage('dynamic')} className="rounded-lg bg-[#00D1E0]/15 px-2.5 py-1.5 text-[11px] font-bold text-[#67e8f9] hover:bg-[#00D1E0]/25 disabled:opacity-50">إيقاع سريع</button>
                  </div>
                </div>
              </div>
            )}

            {/* AUDIO SHEET */}
            {activeSheet === 'audio' && (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <DarkSlider label="مستوى الصوت" value={draftEdit.audio.volume} min={0} max={3} step={0.1} suffix="x" onChange={(v) => applyOp({ type: 'set_audio', patch: { volume: v } }, true)} />
                  <DarkSlider label="الجهير (Bass)" value={draftEdit.audio.bass} min={-12} max={12} step={1} suffix="dB" onChange={(v) => applyOp({ type: 'set_audio', patch: { bass: v } }, true)} />
                  <DarkSlider label="الحدة (Treble)" value={draftEdit.audio.treble} min={-12} max={12} step={1} suffix="dB" onChange={(v) => applyOp({ type: 'set_audio', patch: { treble: v } }, true)} />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <DarkChip active={draftEdit.audio.muted} label="كتم الصوت" onClick={() => applyOp({ type: 'set_audio', patch: { muted: !draftEdit.audio.muted } })} />
                  <DarkChip active={draftEdit.audio.normalize} label="تطبيع" onClick={() => applyOp({ type: 'set_audio', patch: { normalize: !draftEdit.audio.normalize } })} />
                  <DarkChip active={draftEdit.audio.denoise} label="عزل الضوضاء" onClick={() => applyOp({ type: 'set_audio', patch: { denoise: !draftEdit.audio.denoise } })} />
                  <DarkChip active={Boolean(draftEdit.audio.declick)} label="إزالة الطقطقة" onClick={() => applyOp({ type: 'set_audio_fx_pro', patch: { declick: !draftEdit.audio.declick } })} />
                  <DarkChip active={Boolean(draftEdit.audio.compressor)} label="ضاغط" onClick={() => applyOp({ type: 'set_audio_fx_pro', patch: { compressor: !draftEdit.audio.compressor } })} />
                  <DarkChip active={Boolean(draftEdit.audio.echo)} label="صدى" onClick={() => applyOp({ type: 'set_audio_fx_pro', patch: { echo: !draftEdit.audio.echo } })} />
                  <DarkChip active={draftEdit.extractAudioOnly} label="استخراج MP3 فقط" onClick={() => applyOp({ type: 'set_extract_audio', enabled: !draftEdit.extractAudioOnly })} />
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-neutral-400 ml-1">نبرة الصوت:</span>
                  {VOICE_OPTIONS.map((vp) => (
                    <DarkChip
                      key={vp}
                      active={(draftEdit.audio.voicePreset || 'none') === vp}
                      label={VIDEO_VOICE_PRESET_LABELS[vp]}
                      onClick={() => applyOp({ type: 'set_audio_fx_pro', patch: { voicePreset: vp } })}
                    />
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-2 rounded-xl bg-[#1b1b1b] p-2.5">
                  <button
                    type="button"
                    onClick={() => audioInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#00D1E0] px-3 py-1.5 text-xs font-extrabold text-black"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    رفع موسيقى خلفية
                  </button>
                  {draftEdit.bgAudioTrack && (
                    <>
                      <span className="text-xs text-emerald-300 truncate max-w-[160px]">{draftEdit.bgAudioTrack.originalName}</span>
                      <button
                        type="button"
                        onClick={() => applyOp({ type: 'clear_bg_audio' })}
                        className="text-xs text-rose-400 hover:underline"
                      >
                        حذف
                      </button>
                    </>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2 rounded-xl bg-[#1b1b1b] p-2.5">
                  <input
                    value={extAudioUrl}
                    onChange={(e) => setExtAudioUrl(e.target.value)}
                    placeholder="استيراد موسيقى/صوت من رابط خارجي (https://...mp3)"
                    dir="ltr"
                    className="flex-1 min-w-[180px] rounded-lg border border-neutral-700 bg-neutral-900 px-2.5 py-1.5 text-xs text-white"
                  />
                  <button
                    type="button"
                    disabled={extImporting || !extAudioUrl.trim()}
                    onClick={() => void handleImportExternalUrl('music', extAudioUrl)}
                    className="rounded-lg bg-[#00D1E0] px-3 py-1.5 text-xs font-extrabold text-black disabled:opacity-40"
                  >
                    {extImporting ? 'استيراد...' : 'استيراد صوت'}
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-2 rounded-xl bg-[#1b1b1b] p-2.5">
                  <select
                    value={sfxType}
                    onChange={(e) => setSfxType(e.target.value as VideoSfxType)}
                    className="rounded-lg bg-neutral-900 border border-neutral-700 px-2 py-1.5 text-xs text-white"
                  >
                    {SFX_OPTIONS.map((s) => (
                      <option key={s} value={s}>{VIDEO_SFX_LABELS[s]}</option>
                    ))}
                  </select>
                  <input
                    value={sfxTime}
                    onChange={(e) => setSfxTime(e.target.value)}
                    placeholder="الثانية"
                    className="w-20 rounded-lg bg-neutral-900 border border-neutral-700 px-2 py-1.5 text-xs font-mono-tabular text-white"
                  />
                  <button
                    type="button"
                    onClick={() => applyOp({ type: 'add_sfx', sfx: { type: sfxType, startTime: sfxTime } })}
                    className="rounded-lg bg-neutral-100 px-3 py-1.5 text-xs font-bold text-black"
                  >
                    إضافة مؤثر
                  </button>
                </div>
              </div>
            )}

            {/* TEXT SHEET */}
            {activeSheet === 'text' && (
              <div className="space-y-3">
                <div className="space-y-2 rounded-xl bg-[#1b1b1b] p-2.5">
                  <input
                    value={newText}
                    onChange={(e) => setNewText(e.target.value)}
                    placeholder="اكتب النص على الفيديو..."
                    className="w-full rounded-lg bg-neutral-900 border border-neutral-700 px-3 py-2 text-xs text-white placeholder-neutral-500"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <input value={newTextStart} onChange={(e) => setNewTextStart(e.target.value)} placeholder="من" className="w-16 rounded-lg bg-neutral-900 border border-neutral-700 px-2 py-1 text-xs font-mono-tabular text-white" />
                    <input value={newTextEnd} onChange={(e) => setNewTextEnd(e.target.value)} placeholder="إلى" className="w-16 rounded-lg bg-neutral-900 border border-neutral-700 px-2 py-1 text-xs font-mono-tabular text-white" />
                    <input type="color" value={newTextColor} onChange={(e) => setNewTextColor(e.target.value)} title="لون النص" className="h-7 w-9 rounded bg-transparent cursor-pointer" />
                    <input type="color" value={newTextBg} onChange={(e) => setNewTextBg(e.target.value)} title="لون الخلفية" className="h-7 w-9 rounded bg-transparent cursor-pointer" />
                    <select
                      value={newTextPosition}
                      onChange={(e) => setNewTextPosition(e.target.value as 'top' | 'center' | 'bottom')}
                      className="rounded-lg bg-neutral-900 border border-neutral-700 px-2 py-1 text-xs text-white"
                    >
                      <option value="top">أعلى</option>
                      <option value="center">وسط</option>
                      <option value="bottom">أسفل</option>
                    </select>
                    <input type="number" min={16} max={96} value={newTextSize} onChange={(e) => setNewTextSize(Number(e.target.value))} className="w-16 rounded-lg bg-neutral-900 border border-neutral-700 px-2 py-1 text-xs font-mono-tabular text-white" />
                    <button
                      type="button"
                      onClick={() => {
                        if (!newText.trim()) return;
                        applyOp({
                          type: 'add_text',
                          overlay: {
                            text: newText.trim(),
                            startTime: newTextStart,
                            endTime: newTextEnd,
                            color: newTextColor,
                            backgroundColor: newTextBg,
                            backgroundOpacity: 0.75,
                            fontSize: newTextSize,
                            x: 50,
                            y: newTextPosition === 'top' ? 16 : newTextPosition === 'bottom' ? 84 : 50,
                          },
                        });
                        setNewText('');
                      }}
                      className="rounded-lg bg-[#00D1E0] px-4 py-1.5 text-xs font-extrabold text-black"
                    >
                      إضافة
                    </button>
                  </div>
                </div>

                {draftEdit.textOverlays.length > 0 && (
                  <div className="space-y-1.5">
                    {draftEdit.textOverlays.map((ov) => (
                      <div key={ov.id} className="flex items-center justify-between rounded-lg bg-[#1b1b1b] px-3 py-1.5 text-xs">
                        <span className="truncate">{ov.text} <span className="text-neutral-400 font-mono-tabular">({ov.startTime}s–{ov.endTime}s)</span></span>
                        <button type="button" onClick={() => applyOp({ type: 'remove_text', id: ov.id })} className="text-rose-400 hover:text-rose-300">
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex items-center gap-2 rounded-xl bg-[#1b1b1b] p-2.5">
                  <input
                    value={watermarkInput}
                    onChange={(e) => setWatermarkInput(e.target.value)}
                    placeholder="علامة مائية دائمة (مثال: @Nawa)"
                    className="flex-1 rounded-lg bg-neutral-900 border border-neutral-700 px-3 py-1.5 text-xs text-white"
                  />
                  <button
                    type="button"
                    onClick={() => applyOp({ type: 'set_watermark', text: watermarkInput })}
                    className="rounded-lg bg-neutral-100 px-3 py-1.5 text-xs font-bold text-black"
                  >
                    حفظ
                  </button>
                </div>
              </div>
            )}

            {/* EFFECTS & CHROMA & RESTORE SHEET */}
            {activeSheet === 'effects' && (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-1.5">
                  <span className="text-[11px] text-neutral-400 self-center ml-1">إصلاح التمرير السريع:</span>
                  {(['off', 'light', 'balanced', 'strong'] as VideoFastMotionFixMode[]).map((mode) => (
                    <DarkChip
                      key={mode}
                      active={(draftEdit.restoration?.fastMotionFix || 'off') === mode}
                      label={VIDEO_FAST_MOTION_LABELS[mode]}
                      onClick={() => applyOp({ type: 'fix_fast_motion', mode })}
                    />
                  ))}
                  <DarkChip active={Boolean(draftEdit.restoration?.deflicker)} label="منع الوميض" onClick={() => applyOp({ type: 'deflicker_video', enabled: !draftEdit.restoration?.deflicker })} />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <DarkSlider label="تثبيت الاهتزاز" value={draftEdit.restoration?.stabilize ?? 0} min={0} max={1} step={0.05} onChange={(v) => applyOp({ type: 'stabilize_video', strength: v }, true)} />
                  <DarkSlider label="إزالة التشويش" value={draftEdit.restoration?.denoise ?? 0} min={0} max={1} step={0.05} onChange={(v) => applyOp({ type: 'denoise_video', strength: v }, true)} />
                  <DarkSlider label="البكسلة" value={draftEdit.effects.pixelate} min={0} max={24} step={1} onChange={(v) => applyOp({ type: 'set_effects', patch: { pixelate: v } }, true)} />
                  <DarkSlider label="حبيبات سينمائية" value={draftEdit.restoration?.filmGrain ?? 0} min={0} max={1} step={0.05} onChange={(v) => applyOp({ type: 'set_film_grain', strength: v }, true)} />
                  <DarkSlider label="تلاشي دخول (ث)" value={draftEdit.effects.fadeIn} min={0} max={10} step={0.5} onChange={(v) => applyOp({ type: 'set_effects', patch: { fadeIn: v } }, true)} />
                  <DarkSlider label="تلاشي خروج (ث)" value={draftEdit.effects.fadeOut} min={0} max={10} step={0.5} onChange={(v) => applyOp({ type: 'set_effects', patch: { fadeOut: v } }, true)} />
                  <DarkSlider label="توضيح التفاصيل" value={draftEdit.restoration?.deblur ?? 0} min={0} max={1} step={0.05} onChange={(v) => applyOp({ type: 'deblur_clarity', strength: v }, true)} />
                  <DarkSlider label="تصحيح العدسة" value={draftEdit.restoration?.lensK1 ?? 0} min={-0.5} max={0.5} step={0.02} onChange={(v) => applyOp({ type: 'set_lens_correction', k1: v }, true)} />
                </div>

                <div className="flex flex-wrap items-center gap-2 rounded-xl bg-[#1b1b1b] p-2.5">
                  <span className="text-[11px] font-semibold">مرآة مزدوجة:</span>
                  {(['none', 'left', 'right'] as const).map((m) => (
                    <DarkChip key={m} active={(draftEdit.effects.mirrorSplit || 'none') === m} label={m === 'none' ? 'إيقاف' : m === 'left' ? 'يسار' : 'يمين'} onClick={() => applyOp({ type: 'set_mirror_split', mode: m })} />
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2 rounded-xl bg-[#1b1b1b] p-2.5">
                  <span className="text-[11px] font-semibold">كروما كي:</span>
                  <input type="color" value={chromaColor} onChange={(e) => setChromaColor(e.target.value)} className="h-7 w-9 rounded bg-transparent cursor-pointer" />
                  <input type="color" value={chromaBgColor} onChange={(e) => setChromaBgColor(e.target.value)} className="h-7 w-9 rounded bg-transparent cursor-pointer" />
                  <DarkChip label="تفعيل" onClick={() => applyOp({ type: 'set_chroma_key', enabled: true, keyColor: chromaColor, bgColor: chromaBgColor })} />
                  <DarkChip label="إلغاء" onClick={() => applyOp({ type: 'set_chroma_key', enabled: false })} />
                </div>

                <div className="flex flex-wrap items-center gap-2 rounded-xl bg-[#1b1b1b] p-2.5">
                  <select value={privacyMode} onChange={(e) => setPrivacyMode(e.target.value as 'blur' | 'pixelate' | 'delogo' | 'blackout')} className="rounded-lg bg-neutral-900 border border-neutral-700 px-2 py-1 text-xs text-white">
                    <option value="blur">تمويه</option>
                    <option value="pixelate">بكسلة</option>
                    <option value="delogo">إزالة شعار</option>
                    <option value="blackout">تعتيم</option>
                  </select>
                  <input value={privacyLabel} onChange={(e) => setPrivacyLabel(e.target.value)} placeholder="منطقة خصوصية..." className="flex-1 rounded-lg bg-neutral-900 border border-neutral-700 px-2 py-1 text-xs text-white" />
                  <DarkChip label="إخفاء منطقة" onClick={() => { applyOp({ type: 'add_privacy_region', region: { mode: privacyMode, x: 35, y: 35, width: 25, height: 20, label: privacyLabel.trim() || undefined } }); setPrivacyLabel(''); }} />
                </div>

                <div className="flex flex-wrap items-center gap-2 rounded-xl bg-[#1b1b1b] p-2.5">
                  <input type="color" value={hlColor} onChange={(e) => setHlColor(e.target.value)} className="h-7 w-9 rounded bg-transparent cursor-pointer" />
                  <input value={hlLabel} onChange={(e) => setHlLabel(e.target.value)} placeholder="إبراز جزء (مربع توضيحي)..." className="flex-1 rounded-lg bg-neutral-900 border border-neutral-700 px-2 py-1 text-xs text-white" />
                  <DarkChip label="إضافة إبراز" onClick={() => { applyOp({ type: 'add_highlight_box', box: { color: hlColor, x: 30, y: 30, width: 30, height: 25, label: hlLabel.trim() || undefined } }); setHlLabel(''); }} />
                </div>
              </div>
            )}

            {/* CAPTIONS / SRT SHEET */}
            {activeSheet === 'captions' && (
              <div className="space-y-3">
                <div className="space-y-2 rounded-xl bg-[#1b1b1b] p-2.5">
                  <input value={newSub} onChange={(e) => setNewSub(e.target.value)} placeholder="نص الشرح / الترجمة..." className="w-full rounded-lg bg-neutral-900 border border-neutral-700 px-3 py-2 text-xs text-white" />
                  <div className="flex items-center gap-2">
                    <input value={newSubStart} onChange={(e) => setNewSubStart(e.target.value)} placeholder="من" className="w-20 rounded-lg bg-neutral-900 border border-neutral-700 px-2 py-1 text-xs font-mono-tabular text-white" />
                    <input value={newSubEnd} onChange={(e) => setNewSubEnd(e.target.value)} placeholder="إلى" className="w-20 rounded-lg bg-neutral-900 border border-neutral-700 px-2 py-1 text-xs font-mono-tabular text-white" />
                    <button
                      type="button"
                      onClick={() => {
                        if (!newSub.trim()) return;
                        applyOp({ type: 'add_subtitle', cue: { text: newSub.trim(), startTime: newSubStart, endTime: newSubEnd } });
                        setNewSub('');
                      }}
                      className="flex-1 rounded-lg bg-[#00D1E0] py-1.5 text-xs font-extrabold text-black"
                    >
                      إضافة سطر ترجمة
                    </button>
                    {draftEdit.subtitles.length > 0 && (
                      <button type="button" onClick={handleDownloadSrt} className="rounded-lg bg-neutral-800 px-3 py-1.5 text-xs font-semibold text-white">
                        تصدير SRT
                      </button>
                    )}
                  </div>
                </div>

                {draftEdit.subtitles.length > 0 && (
                  <div className="space-y-1.5">
                    {draftEdit.subtitles.map((sb) => (
                      <div key={sb.id} className="flex items-center justify-between rounded-lg bg-[#1b1b1b] px-3 py-1.5 text-xs">
                        <span className="truncate">{sb.text} <span className="text-neutral-400 font-mono-tabular">({sb.startTime}s–{sb.endTime}s)</span></span>
                        <button type="button" onClick={() => applyOp({ type: 'remove_subtitle', id: sb.id })} className="text-rose-400"><Trash2 className="h-3.5 w-3.5" /></button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="space-y-2 rounded-xl bg-[#1b1b1b] p-2.5">
                  <textarea
                    rows={2}
                    value={srtPaste}
                    onChange={(e) => setSrtPaste(e.target.value)}
                    placeholder="استيراد ملف SRT: الصق نص SRT هنا..."
                    className="w-full rounded-lg bg-neutral-900 border border-neutral-700 px-2.5 py-1.5 text-xs text-white"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const cues = parseSrtToCues(srtPaste);
                      if (cues.length === 0) {
                        setError('تعذر قراءة صيغة SRT.');
                        return;
                      }
                      applyOp({ type: 'set_subtitles', cues });
                      setSrtPaste('');
                    }}
                    className="rounded-lg bg-neutral-100 px-3 py-1.5 text-xs font-bold text-black"
                  >
                    استيراد الترجمات
                  </button>
                </div>
              </div>
            )}

            {/* FREE-FORM LOOK / GRADING SHEET (ZERO PRESET TEMPLATES) */}
            {activeSheet === 'filters' && (
              <div className="space-y-3">
                <p className="text-[11px] text-neutral-300 leading-relaxed">
                  اضبط طابع الألوان بحرية كاملة من المنزلقات أو صف لنواة الشكل الذي تريده في الدردشة لتصنعه لك بدون قوالب جاهزة.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <DarkSlider label="الحرارة" value={draftEdit.color.temperature ?? 0} min={-1} max={1} step={0.05} onChange={(v) => applyOp({ type: 'adjust_color', patch: { temperature: v } }, true)} />
                  <DarkSlider label="التشبع" value={draftEdit.color.saturation} min={0} max={2.5} step={0.05} onChange={(v) => applyOp({ type: 'adjust_color', patch: { saturation: v } }, true)} />
                  <DarkSlider label="التباين" value={draftEdit.color.contrast} min={0.5} max={2} step={0.05} onChange={(v) => applyOp({ type: 'adjust_color', patch: { contrast: v } }, true)} />
                  <DarkSlider label="التدرج (Hue)" value={draftEdit.color.hue ?? 0} min={-180} max={180} step={5} suffix="°" onChange={(v) => applyOp({ type: 'adjust_color', patch: { hue: v } }, true)} />
                  <DarkSlider label="ضبابية" value={draftEdit.color.blur} min={0} max={12} step={1} onChange={(v) => applyOp({ type: 'adjust_color', patch: { blur: v } }, true)} />
                  <DarkSlider label="الحدة" value={draftEdit.color.sharpen} min={0} max={3} step={0.1} onChange={(v) => applyOp({ type: 'adjust_color', patch: { sharpen: v } }, true)} />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {draftEdit.filterPreset !== 'none' ? (
                    <DarkChip active label={`إزالة التأثير (${VIDEO_FILTER_LABELS[draftEdit.filterPreset]})`} onClick={() => applyOp({ type: 'set_filter', preset: 'none' })} />
                  ) : (
                    <DarkChip active={draftEdit.color.saturation === 0} label="أبيض وأسود" onClick={() => applyOp({ type: 'adjust_color', patch: { saturation: draftEdit.color.saturation === 0 ? 1 : 0 } })} />
                  )}
                  <DarkChip active={Boolean(draftEdit.color.autoLevels)} label="موازنة تلقائية" onClick={() => applyOp({ type: 'adjust_color', patch: { autoLevels: !draftEdit.color.autoLevels } })} />
                  <DarkChip active={draftEdit.color.invert} label="عكس الألوان" onClick={() => applyOp({ type: 'adjust_color', patch: { invert: !draftEdit.color.invert } })} />
                </div>
              </div>
            )}

            {/* ADJUST COLOR SHEET */}
            {activeSheet === 'adjust' && (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <DarkSlider label="السطوع" value={draftEdit.color.brightness} min={-0.5} max={0.5} step={0.02} onChange={(v) => applyOp({ type: 'adjust_color', patch: { brightness: v } }, true)} />
                  <DarkSlider label="التباين" value={draftEdit.color.contrast} min={0.5} max={2} step={0.05} onChange={(v) => applyOp({ type: 'adjust_color', patch: { contrast: v } }, true)} />
                  <DarkSlider label="التشبع" value={draftEdit.color.saturation} min={0} max={2.5} step={0.05} onChange={(v) => applyOp({ type: 'adjust_color', patch: { saturation: v } }, true)} />
                  <DarkSlider label="الجاما" value={draftEdit.color.gamma} min={0.5} max={2} step={0.05} onChange={(v) => applyOp({ type: 'adjust_color', patch: { gamma: v } }, true)} />
                  <DarkSlider label="الحرارة" value={draftEdit.color.temperature ?? 0} min={-1} max={1} step={0.05} onChange={(v) => applyOp({ type: 'adjust_color', patch: { temperature: v } }, true)} />
                  <DarkSlider label="التدرج (Hue)" value={draftEdit.color.hue ?? 0} min={-180} max={180} step={5} suffix="°" onChange={(v) => applyOp({ type: 'adjust_color', patch: { hue: v } }, true)} />
                  <DarkSlider label="التعريض" value={draftEdit.color.exposure ?? 0} min={-2} max={2} step={0.1} suffix=" EV" onChange={(v) => applyOp({ type: 'adjust_color', patch: { exposure: v } }, true)} />
                  <DarkSlider label="الحدة" value={draftEdit.color.sharpen} min={0} max={3} step={0.1} onChange={(v) => applyOp({ type: 'adjust_color', patch: { sharpen: v } }, true)} />
                  <DarkSlider label="ضبابية" value={draftEdit.color.blur} min={0} max={12} step={1} onChange={(v) => applyOp({ type: 'adjust_color', patch: { blur: v } }, true)} />
                  <DarkSlider label="تعتيم الأطراف" value={draftEdit.color.vignette} min={0} max={1} step={0.05} onChange={(v) => applyOp({ type: 'adjust_color', patch: { vignette: v } }, true)} />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <DarkChip active={Boolean(draftEdit.color.autoLevels)} label="موازنة تلقائية" onClick={() => applyOp({ type: 'adjust_color', patch: { autoLevels: !draftEdit.color.autoLevels } })} />
                  <DarkChip active={draftEdit.color.invert} label="عكس الألوان" onClick={() => applyOp({ type: 'adjust_color', patch: { invert: !draftEdit.color.invert } })} />
                </div>
              </div>
            )}

            {/* STICKERS & EXTERNAL MEDIA SHEET (FREE-FORM) */}
            {activeSheet === 'stickers' && (
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                <div className="col-span-2 sm:col-span-5 flex flex-wrap items-center gap-2 rounded-xl bg-[#1b1b1b] p-2.5 border border-neutral-800">
                  <input
                    type="text"
                    value={newText}
                    onChange={(e) => setNewText(e.target.value)}
                    placeholder="اكتب نص الملصق أو أي إيموجي بحرية..."
                    className="flex-1 min-w-[160px] rounded-lg border border-neutral-700 bg-black/50 px-2.5 py-1.5 text-xs text-white"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const val = newText.trim();
                      if (!val) return;
                      applyOp({
                        type: 'add_text',
                        overlay: {
                          text: val,
                          color: newTextColor,
                          backgroundColor: newTextBg,
                          backgroundOpacity: 0.85,
                          fontSize: 42,
                          x: 50,
                          y: 22,
                          startTime: playheadSec,
                          endTime: Math.min(sourceDuration, playheadSec + 4),
                        },
                      });
                      setNewText('');
                    }}
                    className="rounded-lg bg-[#00D1E0] px-3 py-1.5 text-xs font-extrabold text-black"
                  >
                    إضافة ملصق حر
                  </button>
                </div>

                {/* External image/logo/video URL import */}
                <div className="col-span-2 sm:col-span-5 mt-2 space-y-2 rounded-xl bg-[#1b1b1b] p-2.5 border border-neutral-800">
                  <div className="text-[11px] font-bold text-[#00D1E0]">استيراد صور/شعارات أو مقاطع فيديو خارجية</div>
                  <div className="flex flex-wrap gap-2">
                    <input
                      value={extImageUrl}
                      onChange={(e) => setExtImageUrl(e.target.value)}
                      placeholder="رابط صورة أو شعار (https://...png/jpg/webp)"
                      dir="ltr"
                      className="flex-1 min-w-[160px] rounded-lg border border-neutral-700 bg-neutral-900 px-2.5 py-1.5 text-xs text-white"
                    />
                    <button
                      type="button"
                      disabled={extImporting || !extImageUrl.trim()}
                      onClick={() => void handleImportExternalUrl('image', extImageUrl)}
                      className="rounded-lg bg-[#00D1E0] px-3 py-1.5 text-xs font-extrabold text-black disabled:opacity-40"
                    >
                      إضافة صورة
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <input
                      value={extVideoUrl}
                      onChange={(e) => setExtVideoUrl(e.target.value)}
                      placeholder="رابط مقطع فيديو خارجي للدمج (https://...mp4)"
                      dir="ltr"
                      className="flex-1 min-w-[160px] rounded-lg border border-neutral-700 bg-neutral-900 px-2.5 py-1.5 text-xs text-white"
                    />
                    <button
                      type="button"
                      disabled={extImporting || !extVideoUrl.trim()}
                      onClick={() => void handleImportExternalUrl('video', extVideoUrl)}
                      className="rounded-lg bg-neutral-800 border border-[#00D1E0]/40 px-3 py-1.5 text-xs font-bold text-[#67e8f9] disabled:opacity-40"
                    >
                      استيراد مقطع
                    </button>
                  </div>
                  {(draftEdit.imageOverlays ?? []).length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {(draftEdit.imageOverlays ?? []).map((img) => (
                        <span key={img.id} className="inline-flex items-center gap-1.5 rounded-lg bg-neutral-900 px-2 py-1 text-[11px] text-neutral-200">
                          <span className="truncate max-w-[120px]">{img.originalName}</span>
                          <button
                            type="button"
                            onClick={() => applyOp({ type: 'remove_image_overlay', id: img.id })}
                            className="text-rose-400 hover:text-rose-300"
                            aria-label="حذف الصورة"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* ASPECT RATIO SHEET */}
            {activeSheet === 'ratio' && (
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                {ASPECT_OPTIONS.map((ar) => (
                  <button
                    key={ar}
                    type="button"
                    onClick={() => applyOp({ type: 'set_effects', patch: { aspectRatio: ar } })}
                    className={`flex h-14 flex-col items-center justify-center rounded-xl border text-xs font-bold font-mono-tabular ${
                      draftEdit.effects.aspectRatio === ar
                        ? 'border-[#00D1E0] bg-[#00D1E0]/15 text-[#00D1E0]'
                        : 'border-neutral-800 bg-[#1b1b1b] text-neutral-200 hover:bg-neutral-800'
                    }`}
                  >
                    {ar === 'original' ? 'الأصلي' : ar}
                  </button>
                ))}
              </div>
            )}

            {/* BACKGROUND & BORDER SHEET */}
            {activeSheet === 'background' && (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-2">
                  <DarkChip active={draftEdit.effects.letterbox} label="أشرطة سينمائية (Letterbox)" onClick={() => applyOp({ type: 'set_effects', patch: { letterbox: !draftEdit.effects.letterbox } })} />
                </div>
                <DarkSlider
                  label="سُمك الإطار الخارجي"
                  value={draftEdit.effects.borderWidth ?? 0}
                  min={0}
                  max={40}
                  step={2}
                  suffix="px"
                  onChange={(v) => applyOp({ type: 'set_border', width: v, color: draftEdit.effects.borderColor || '#ffffff' }, true)}
                />
                <div className="flex items-center gap-3 text-xs">
                  <span className="text-neutral-300">لون الإطار:</span>
                  <input
                    type="color"
                    value={draftEdit.effects.borderColor || '#ffffff'}
                    onChange={(e) => applyOp({ type: 'set_border', width: Math.max(4, draftEdit.effects.borderWidth ?? 0), color: e.target.value })}
                    className="h-8 w-10 rounded bg-transparent cursor-pointer"
                  />
                  <span className="text-neutral-300 mr-2">لون التلاشي:</span>
                  <input
                    type="color"
                    value={draftEdit.effects.fadeColor || '#000000'}
                    onChange={(e) => applyOp({ type: 'set_effects', patch: { fadeColor: e.target.value } })}
                    className="h-8 w-10 rounded bg-transparent cursor-pointer"
                  />
                </div>
              </div>
            )}

            {/* ACTIVE EDITS & VERSIONS SHEET */}
            {activeSheet === 'edits_versions' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => void saveDraft()}
                    disabled={saving}
                    className="rounded-lg bg-[#00D1E0] px-4 py-1.5 text-xs font-extrabold text-black disabled:opacity-40"
                  >
                    {saving ? 'جاري الحفظ...' : 'حفظ التغييرات'}
                  </button>
                  <button
                    type="button"
                    onClick={() => applyOp({ type: 'reset_all' })}
                    disabled={activeEdits.length === 0}
                    className="rounded-lg bg-rose-950/70 border border-rose-700/50 px-3 py-1.5 text-xs font-semibold text-rose-200 disabled:opacity-40"
                  >
                    مسح كل التعديلات
                  </button>
                </div>

                {activeEdits.length === 0 ? (
                  <p className="py-2 text-xs text-neutral-400">لا توجد تعديلات نشطة حالياً.</p>
                ) : (
                  <div className="space-y-1.5">
                    {activeEdits.map((entry) => (
                      <div key={entry.id} className="flex items-center justify-between gap-2 rounded-lg bg-[#1b1b1b] px-3 py-2 text-xs">
                        <div className="min-w-0">
                          <p className="font-bold text-white truncate">{entry.label}</p>
                          <p className="text-[11px] text-neutral-400 truncate">{entry.detail}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => applyOp(entry.removeOp)}
                          className="shrink-0 rounded-md bg-neutral-800 px-2.5 py-1 text-[11px] text-rose-300 hover:bg-rose-950"
                        >
                          إزالة
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="border-t border-neutral-800 pt-2.5 space-y-1.5">
                  <p className="text-[11px] font-bold text-neutral-300">النسخ المحفوظة</p>
                  <div className={`flex items-center justify-between rounded-lg px-3 py-2 text-xs ${activeVersionId === 'original' ? 'bg-[#00D1E0]/15 border border-[#00D1E0]/60' : 'bg-[#1b1b1b]'}`}>
                    <span>الفيديو الأصلي</span>
                    <button
                      type="button"
                      disabled={activeVersionId === 'original' || saving}
                      onClick={() => void handleSwitchVersion('original')}
                      className="rounded bg-neutral-800 px-2.5 py-1 text-[11px] disabled:opacity-40"
                    >
                      {activeVersionId === 'original' ? 'النشطة' : 'العودة للأصل'}
                    </button>
                  </div>
                  {versions.map((ver) => (
                    <div key={ver.id} className={`flex items-center justify-between rounded-lg px-3 py-2 text-xs ${activeVersionId === ver.id ? 'bg-[#00D1E0]/15 border border-[#00D1E0]/60' : 'bg-[#1b1b1b]'}`}>
                      <span className="truncate">{ver.label} · {formatSecondsToTimecode(ver.sourceAsset.duration)}</span>
                      <button
                        type="button"
                        disabled={activeVersionId === ver.id || saving}
                        onClick={() => void handleSwitchVersion(ver.id)}
                        className="rounded bg-neutral-800 px-2.5 py-1 text-[11px] disabled:opacity-40 shrink-0"
                      >
                        {activeVersionId === ver.id ? 'النشطة' : 'أكمل عليها'}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* EXPORT SETTINGS SHEET */}
            {activeSheet === 'export' && (
              <div className="space-y-3">
                <div>
                  <p className="mb-1.5 text-[11px] text-neutral-400">الصيغة</p>
                  <div className="grid grid-cols-3 gap-2">
                    {(['mp4', 'webm', 'mp3'] as VideoOutputFormat[]).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() => setRenderFormat(fmt)}
                        className={`rounded-xl py-2 text-xs font-extrabold font-mono-tabular border ${
                          renderFormat === fmt ? 'border-[#00D1E0] bg-[#00D1E0]/15 text-[#00D1E0]' : 'border-neutral-800 bg-[#1b1b1b] text-neutral-200'
                        }`}
                      >
                        {fmt.toUpperCase()}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <p className="mb-1.5 text-[11px] text-neutral-400">الدقة والجودة</p>
                  <div className="grid grid-cols-3 gap-2">
                    {([
                      { id: 'high', label: '1080p عالية' },
                      { id: 'balanced', label: '720p متوازنة' },
                      { id: 'small', label: '480p سريعة' },
                    ] as Array<{ id: VideoExportQuality; label: string }>).map((q) => (
                      <button
                        key={q.id}
                        type="button"
                        onClick={() => applyOp({ type: 'set_export_quality', quality: q.id })}
                        className={`rounded-xl py-2 text-xs font-bold border ${
                          (draftEdit.exportQuality || 'balanced') === q.id ? 'border-[#00D1E0] bg-[#00D1E0]/15 text-[#00D1E0]' : 'border-neutral-800 bg-[#1b1b1b] text-neutral-200'
                        }`}
                      >
                        {q.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <p className="mb-1.5 text-[11px] text-neutral-400">معدل الإطارات (FPS)</p>
                  <div className="flex flex-wrap gap-1.5">
                    {FPS_OPTIONS.map((fps) => (
                      <DarkChip
                        key={fps}
                        active={(draftEdit.restoration?.targetFps || 0) === fps}
                        label={fps === 0 ? 'أصلي' : `${fps} fps`}
                        onClick={() => applyOp({ type: 'set_frame_rate', fps, smoothMotion: fps === 60 })}
                      />
                    ))}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleRender()}
                  disabled={rendering || saving || isJobRunning}
                  className="w-full rounded-xl bg-[#00D1E0] py-2.5 text-sm font-extrabold text-black hover:opacity-90 disabled:opacity-40"
                >
                  تصدير الفيديو الآن
                </button>
              </div>
            )}
          </div>
        )}

        {/* Bottom Scrollable CapCut Icon Toolbar (matches Screenshot 3!) */}
        {!loading && project && draftEdit && (
          <>
            <button
              type="button"
              data-testid="capcut-floating-ai-btn"
              onClick={() => void handleRunAutoMontage('reels')}
              disabled={montageRunning || isJobRunning}
              aria-label="مونتاج بالذكاء الاصطناعي"
              title="مونتاج سريع بالذكاء الاصطناعي"
              className="absolute bottom-[74px] left-3 z-30 flex h-10 w-10 items-center justify-center rounded-full border border-[#00D1E0]/50 bg-[#0d1f22]/95 text-[#00D1E0] shadow-lg transition-transform hover:scale-105 active:scale-95 disabled:opacity-50"
            >
              {montageRunning ? <Loader2 className="h-4.5 w-4.5 animate-spin" /> : <Sparkles className="h-4.5 w-4.5" />}
            </button>
            <nav
              aria-label="أدوات المحرر"
              data-testid="capcut-bottom-toolbar"
              className="flex h-[62px] shrink-0 items-center gap-1 overflow-x-auto border-t border-neutral-900 bg-[#080808] px-1.5"
            >
            {toolbarItems.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`capcut-tool-${item.id}`}
                  onClick={item.action}
                  className={`flex h-12 min-w-[58px] shrink-0 flex-col items-center justify-center gap-1 rounded-lg px-2 transition-colors ${
                    item.active ? 'bg-neutral-800 text-[#00D1E0]' : 'text-neutral-200 hover:bg-neutral-900'
                  }`}
                >
                  <Icon className="h-[19px] w-[19px]" />
                  <span className="text-[10px] font-semibold whitespace-nowrap">{item.label}</span>
                </button>
              );
            })}
          </nav>
          </>
        )}
      </div>
    </div>
  );
}

function DarkActionBtn({
  icon: Icon,
  label,
  active,
  onClick,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex min-h-[54px] flex-col items-center justify-center gap-1 rounded-xl border px-2 py-1.5 text-[10px] font-bold transition-colors ${
        active
          ? 'border-[#00D1E0] bg-[#00D1E0]/15 text-[#00D1E0]'
          : 'border-neutral-800 bg-[#1b1b1b] text-neutral-100 hover:bg-neutral-800'
      }`}
    >
      <Icon className="h-4 w-4" />
      <span className="text-center leading-tight">{label}</span>
    </button>
  );
}

function DarkChip({
  label,
  active,
  onClick,
}: {
  label: string;
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-full border px-3 py-1 text-[11px] font-semibold transition-colors ${
        active
          ? 'border-[#00D1E0] bg-[#00D1E0]/20 text-[#00D1E0]'
          : 'border-neutral-700 bg-[#1b1b1b] text-neutral-200 hover:bg-neutral-800'
      }`}
    >
      {label}
    </button>
  );
}

function DarkSlider({
  label,
  value,
  min,
  max,
  step,
  suffix = '',
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  suffix?: string;
  onChange: (val: number) => void;
}) {
  return (
    <label className="block space-y-1">
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-neutral-200 font-semibold">{label}</span>
        <span className="font-mono-tabular text-[#00D1E0] font-bold">
          {Number.isFinite(value) ? value.toFixed(step < 0.1 ? 2 : step < 1 ? 1 : 0) : 0}
          {suffix}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={Number.isFinite(value) ? value : 0}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full h-1.5 cursor-pointer appearance-none rounded-lg bg-neutral-700 accent-[#00D1E0]"
      />
    </label>
  );
}
