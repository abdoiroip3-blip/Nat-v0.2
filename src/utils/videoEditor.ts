export type VideoFilterPreset =
  | 'none'
  | 'grayscale'
  | 'sepia'
  | 'vintage'
  | 'warm'
  | 'cool'
  | 'vivid'
  | 'cinematic'
  | 'dramatic'
  | 'noir'
  | 'pastel'
  | 'cyber'
  | 'fog'
  | 'dreamy'
  | 'teal_orange'
  | 'sunset'
  | 'golden'
  | 'night_vision'
  | 'thermal';

export type VideoAspectRatio = 'original' | '16:9' | '9:16' | '1:1' | '4:5' | '4:3';

export type VideoSfxType =
  | 'pop'
  | 'chime'
  | 'whoosh'
  | 'boom'
  | 'beep'
  | 'riser'
  | 'click'
  | 'bell';

export type VideoOutputFormat = 'mp4' | 'webm' | 'mp3';

export interface VideoSourceAsset {
  id: string;
  originalName: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  duration: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  codec: string;
}

export interface VideoSegment {
  id: string;
  sourceId: string;
  sourceLabel: string;
  startTime: number;
  endTime: number;
  deleted?: boolean;
}

export interface VideoColorAdjustments {
  brightness: number; // -1 to 1 (0 default)
  contrast: number; // 0.2 to 2.5 (1 default)
  saturation: number; // 0 to 3 (1 default)
  gamma: number; // 0.4 to 2.5 (1 default)
  blur: number; // 0 to 12 (0 default)
  sharpen: number; // 0 to 3 (0 default)
  vignette: number; // 0 to 1 (0 default)
  invert: boolean;
  flipH: boolean;
  flipV: boolean;
  rotate: 0 | 90 | 180 | 270;
  temperature?: number; // -1 (cool) to 1 (warm)
  hue?: number; // -180 to 180 degrees
  exposure?: number; // -2 to 2 EV
  autoLevels?: boolean;
}

export interface VideoEffects {
  speed: number; // 0.25 to 4
  reverse: boolean;
  fadeIn: number; // seconds
  fadeOut: number; // seconds
  zoom: number; // 1 to 2.2
  pixelate: number; // 0 to 24 (0 off)
  letterbox: boolean;
  aspectRatio: VideoAspectRatio;
  mirrorSplit?: 'none' | 'left' | 'right';
  fadeColor?: string; // #rrggbb
  borderWidth?: number; // 0 to 40 px
  borderColor?: string; // #rrggbb
  watermarkText?: string;
}

export interface VideoTextOverlay {
  id: string;
  text: string;
  startTime: number;
  endTime: number;
  x: number; // 0 to 100 (%)
  y: number; // 0 to 100 (%)
  fontSize: number; // px on 1080p ref
  color: string; // #rrggbb
  backgroundColor: string; // #rrggbb
  backgroundOpacity: number; // 0 to 1
  fontFamily: 'sans' | 'kufi' | 'naskh';
  bold: boolean;
  shadow: boolean;
  animation: 'none' | 'fade';
}

export interface VideoSubtitleCue {
  id: string;
  startTime: number;
  endTime: number;
  text: string;
}

export interface VideoSfxEvent {
  id: string;
  type: VideoSfxType;
  startTime: number;
  duration: number;
  volume: number; // 0 to 2
  label: string;
}

export interface VideoAudioTrack {
  id: string;
  filename: string;
  originalName: string;
  duration: number;
  volume: number; // 0 to 2
  startTime: number;
  loop: boolean;
}

export interface VideoImageOverlay {
  id: string;
  filename: string;
  originalName: string;
  x: number; // 0 to 100 (%)
  y: number; // 0 to 100 (%)
  widthPct: number; // 5 to 100 (%)
  opacity: number; // 0.1 to 1
  startTime?: number;
  endTime?: number;
}

export type VideoVoicePreset = 'none' | 'deep' | 'chipmunk' | 'telephone' | 'radio' | 'robot';
export type VideoFastMotionFixMode = 'off' | 'light' | 'balanced' | 'strong';
export type VideoExportQuality = 'high' | 'balanced' | 'small';

export interface VideoAudioSettings {
  volume: number; // 0 to 3 (1 default)
  muted: boolean;
  fadeIn: number; // seconds
  fadeOut: number; // seconds
  normalize: boolean;
  denoise: boolean;
  bass: number; // -12 to 12 dB
  treble: number; // -12 to 12 dB
  declick?: boolean;
  compressor?: boolean;
  echo?: boolean;
  highpass?: number; // Hz (0 off)
  lowpass?: number; // Hz (0 off)
  voicePreset?: VideoVoicePreset;
}

export interface VideoRestorationSettings {
  fastMotionFix: VideoFastMotionFixMode;
  stabilize: number; // 0 to 1 (deshake)
  denoise: number; // 0 to 1 (hqdn3d + gradfun)
  deblock: number; // 0 to 1 (deblock + gradfun)
  deflicker: boolean;
  deblur: number; // 0 to 1 (cas + unsharp)
  filmGrain: number; // 0 to 1 (noise)
  lensK1: number; // -0.5 to 0.5
  lensK2: number; // -0.5 to 0.5
  targetFps: 0 | 24 | 25 | 30 | 60;
  smoothMotion: boolean;
  chromaKeyColor: string; // '' off, or #rrggbb
  chromaKeyBgColor: string; // #rrggbb
  chromaKeySimilarity: number; // 0.05 to 0.6
  chromaKeyBlend: number; // 0 to 0.3
}

export interface VideoCropRect {
  x: number; // 0 to 100 (%)
  y: number; // 0 to 100 (%)
  width: number; // 5 to 100 (%)
  height: number; // 5 to 100 (%)
}

export interface VideoPrivacyRegion {
  id: string;
  mode: 'blur' | 'pixelate' | 'delogo' | 'blackout';
  x: number; // 0 to 100 (%)
  y: number; // 0 to 100 (%)
  width: number; // 2 to 100 (%)
  height: number; // 2 to 100 (%)
  strength: number; // 0.1 to 1
  startTime?: number;
  endTime?: number;
  label?: string;
}

export interface VideoHighlightBox {
  id: string;
  x: number; // 0 to 100 (%)
  y: number; // 0 to 100 (%)
  width: number; // 2 to 100 (%)
  height: number; // 2 to 100 (%)
  color: string; // #rrggbb
  opacity: number; // 0.1 to 1
  thickness: number | 'fill';
  startTime?: number;
  endTime?: number;
  label?: string;
}

export interface VideoMotionSpike {
  startTime: number;
  endTime: number;
  duration: number;
  peakScore: number; // 0 to 1
  kind: 'fast_scroll' | 'glitch';
}

export interface VideoRangeMarker {
  startTime: number;
  endTime: number;
  duration: number;
}

export interface VideoDetectedCrop {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface VideoSceneMarker {
  id: string;
  startTime: number;
  endTime: number;
  label: string;
  description: string;
  thumbnail?: string;
}

export interface VideoSilenceMarker {
  startTime: number;
  endTime: number;
  duration: number;
}

export interface VideoKeyframe {
  time: number;
  filename: string;
  caption?: string;
}

export interface VideoAnalysisReport {
  analyzedAt: number;
  summary: string;
  duration: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  codec: string;
  transcript?: string;
  analysisSource?: 'gemini' | 'fallback_frames';
  analysisError?: string;
  scenes: VideoSceneMarker[];
  silences: VideoSilenceMarker[];
  keyframes: VideoKeyframe[];
  motionSpikes?: VideoMotionSpike[];
  freezeRanges?: VideoRangeMarker[];
  blackRanges?: VideoRangeMarker[];
  detectedCrop?: VideoDetectedCrop;
}

export interface ChatVideoResult {
  projectId: string;
  title: string;
  originalDuration: number;
  editedDuration: number;
  streamUrl: string;
  width: number;
  height: number;
  hasAudio: boolean;
  filterPreset?: VideoFilterPreset;
  analysisSummary?: string;
  transcript?: string;
  sceneCount?: number;
  silenceCount?: number;
  analysisSource?: 'gemini' | 'fallback_frames';
  analysisError?: string;
  appliedSummaries?: string[];
  renderJob?: VideoRenderJob;
  versionNumber?: number;
  versionLabel?: string;
  activeVersionId?: string;
  versionCount?: number;
  editCount?: number;
  updatedAt: number;
}

export interface VideoEditState {
  filterPreset: VideoFilterPreset;
  color: VideoColorAdjustments;
  effects: VideoEffects;
  textOverlays: VideoTextOverlay[];
  subtitles: VideoSubtitleCue[];
  sfxEvents: VideoSfxEvent[];
  audio: VideoAudioSettings;
  segments: VideoSegment[];
  bgAudioTrack: VideoAudioTrack | null;
  extractAudioOnly: boolean;
  restoration?: VideoRestorationSettings;
  cropRect?: VideoCropRect | null;
  privacyRegions?: VideoPrivacyRegion[];
  highlightBoxes?: VideoHighlightBox[];
  imageOverlays?: VideoImageOverlay[];
  exportQuality?: VideoExportQuality;
}

export interface VideoRenderJob {
  id: string;
  projectId: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  progress: number; // 0 to 100
  format: VideoOutputFormat;
  usedFastCopy: boolean;
  outputFilename?: string;
  outputSizeBytes?: number;
  downloadUrl?: string;
  error?: string;
  startedAt: number;
  updatedAt: number;
  finishedAt?: number;
}

export interface VideoEditVersion {
  id: string;
  number: number;
  label: string;
  createdAt: number;
  sourceAsset: VideoSourceAsset;
  appliedSummaries: string[];
  parentVersionId?: string;
  editSnapshot?: VideoEditState;
  renderJobId?: string;
  downloadUrl?: string;
}

export interface VideoProject {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  sources: VideoSourceAsset[];
  originalSources?: VideoSourceAsset[];
  edit: VideoEditState;
  analysis?: VideoAnalysisReport;
  lastJob?: VideoRenderJob;
  versions?: VideoEditVersion[];
  activeVersionId?: string;
  versionCounter?: number;
  pendingDeltaSummaries?: string[];
}

export type VideoEditOperation =
  | { type: 'cut_range'; startTime: number | string; endTime: number | string; reason?: string }
  | { type: 'trim'; startTime: number | string; endTime: number | string }
  | { type: 'split_at'; time: number | string }
  | { type: 'delete_segment'; segmentId: string }
  | { type: 'restore_segment'; segmentId: string }
  | { type: 'move_segment'; segmentId: string; direction: 'up' | 'down' }
  | { type: 'remove_silences'; minDuration?: number }
  | { type: 'set_filter'; preset: VideoFilterPreset }
  | { type: 'adjust_color'; patch: Partial<VideoColorAdjustments> }
  | { type: 'set_effects'; patch: Partial<VideoEffects> }
  | { type: 'add_text'; overlay: Omit<Partial<VideoTextOverlay>, 'startTime' | 'endTime'> & { text: string; startTime?: number | string; endTime?: number | string } }
  | { type: 'update_text'; id: string; patch: Partial<VideoTextOverlay> }
  | { type: 'remove_text'; id: string }
  | { type: 'add_subtitle'; cue: Omit<Partial<VideoSubtitleCue>, 'startTime' | 'endTime'> & { text: string; startTime: number | string; endTime: number | string } }
  | { type: 'update_subtitle'; id: string; patch: Partial<VideoSubtitleCue> }
  | { type: 'remove_subtitle'; id: string }
  | { type: 'set_subtitles'; cues: Array<{ startTime: number | string; endTime: number | string; text: string }> }
  | { type: 'add_sfx'; sfx: Omit<Partial<VideoSfxEvent>, 'startTime'> & { type: VideoSfxType; startTime: number | string } }
  | { type: 'remove_sfx'; id: string }
  | { type: 'set_audio'; patch: Partial<VideoAudioSettings> }
  | { type: 'set_bg_audio_volume'; volume: number; loop?: boolean }
  | { type: 'clear_bg_audio' }
  | { type: 'set_extract_audio'; enabled: boolean }
  | { type: 'fix_fast_motion'; mode?: VideoFastMotionFixMode; cutExtremeGlitches?: boolean; minSpikeScore?: number }
  | { type: 'remove_fast_motion_glitches'; minDuration?: number; minSpikeScore?: number }
  | { type: 'stabilize_video'; strength?: number }
  | { type: 'denoise_video'; strength?: number }
  | { type: 'deblock_video'; strength?: number }
  | { type: 'deflicker_video'; enabled?: boolean }
  | { type: 'deblur_clarity'; strength?: number }
  | { type: 'set_film_grain'; strength?: number }
  | { type: 'remove_freeze_and_black'; removeFreeze?: boolean; removeBlack?: boolean; minDuration?: number }
  | { type: 'auto_crop_borders' }
  | { type: 'set_manual_crop'; x?: number; y?: number; width?: number; height?: number; clear?: boolean }
  | { type: 'add_privacy_region'; region: Omit<Partial<VideoPrivacyRegion>, 'startTime' | 'endTime'> & { startTime?: number | string; endTime?: number | string } }
  | { type: 'remove_privacy_region'; id?: string; clearAll?: boolean }
  | { type: 'set_lens_correction'; k1?: number; k2?: number }
  | { type: 'set_frame_rate'; fps: 0 | 24 | 25 | 30 | 60; smoothMotion?: boolean }
  | { type: 'set_chroma_key'; enabled?: boolean; keyColor?: string; bgColor?: string; similarity?: number; blend?: number }
  | { type: 'add_highlight_box'; box: Omit<Partial<VideoHighlightBox>, 'startTime' | 'endTime'> & { startTime?: number | string; endTime?: number | string } }
  | { type: 'remove_highlight_box'; id?: string; clearAll?: boolean }
  | { type: 'remove_image_overlay'; id?: string; clearAll?: boolean }
  | { type: 'set_audio_fx_pro'; patch: Partial<Pick<VideoAudioSettings, 'declick' | 'compressor' | 'echo' | 'highpass' | 'lowpass' | 'voicePreset'>> }
  | { type: 'set_export_quality'; quality: VideoExportQuality }
  | { type: 'set_watermark'; text: string }
  | { type: 'set_border'; width: number; color?: string }
  | { type: 'set_mirror_split'; mode: 'none' | 'left' | 'right' }
  | { type: 'reset_all' };

export const VIDEO_FILTER_LABELS: Record<VideoFilterPreset, string> = {
  none: 'أصلي',
  cinematic: 'سينمائي',
  vintage: 'كلاسيكي',
  grayscale: 'أبيض وأسود',
  noir: 'نوار داكن',
  sepia: 'سيبيا دافئ',
  warm: 'دافئ',
  cool: 'بارد',
  vivid: 'حيوي',
  dramatic: 'درامي',
  pastel: 'ناعم',
  cyber: 'نيون عصري',
  fog: 'ضبابي / غائم',
  dreamy: 'حالم ناعم',
  teal_orange: 'سينمائي أزرق وبرتقالي',
  sunset: 'غروب دافئ',
  golden: 'ذهبي مشرق',
  night_vision: 'رؤية ليلية',
  thermal: 'حراري',
};

export const VIDEO_SFX_LABELS: Record<VideoSfxType, string> = {
  pop: 'بوب انتقال',
  chime: 'رنين ناعم',
  whoosh: 'هواء انتقال (Whoosh)',
  boom: 'ضربة عميقة (Boom)',
  beep: 'صفارة تنبيه',
  riser: 'تصاعد درامي',
  click: 'نقرة',
  bell: 'جرس',
};

export const DEFAULT_COLOR_ADJUSTMENTS: VideoColorAdjustments = {
  brightness: 0,
  contrast: 1,
  saturation: 1,
  gamma: 1,
  blur: 0,
  sharpen: 0,
  vignette: 0,
  invert: false,
  flipH: false,
  flipV: false,
  rotate: 0,
  temperature: 0,
  hue: 0,
  exposure: 0,
  autoLevels: false,
};

export const DEFAULT_EFFECTS: VideoEffects = {
  speed: 1,
  reverse: false,
  fadeIn: 0,
  fadeOut: 0,
  zoom: 1,
  pixelate: 0,
  letterbox: false,
  aspectRatio: 'original',
  mirrorSplit: 'none',
  fadeColor: '#000000',
  borderWidth: 0,
  borderColor: '#ffffff',
  watermarkText: '',
};

export const DEFAULT_AUDIO_SETTINGS: VideoAudioSettings = {
  volume: 1,
  muted: false,
  fadeIn: 0,
  fadeOut: 0,
  normalize: false,
  denoise: false,
  bass: 0,
  treble: 0,
  declick: false,
  compressor: false,
  echo: false,
  highpass: 0,
  lowpass: 0,
  voicePreset: 'none',
};

export const DEFAULT_RESTORATION_SETTINGS: VideoRestorationSettings = {
  fastMotionFix: 'off',
  stabilize: 0,
  denoise: 0,
  deblock: 0,
  deflicker: false,
  deblur: 0,
  filmGrain: 0,
  lensK1: 0,
  lensK2: 0,
  targetFps: 0,
  smoothMotion: false,
  chromaKeyColor: '',
  chromaKeyBgColor: '#0f172a',
  chromaKeySimilarity: 0.25,
  chromaKeyBlend: 0.08,
};

export const VIDEO_FAST_MOTION_LABELS: Record<VideoFastMotionFixMode, string> = {
  off: 'موقوف',
  light: 'خفيف',
  balanced: 'متوازن',
  strong: 'قوي',
};

export const VIDEO_VOICE_PRESET_LABELS: Record<VideoVoicePreset, string> = {
  none: 'طبيعي',
  deep: 'صوت عميق',
  chipmunk: 'صوت رفيع وسريع النبرة',
  telephone: 'صوت هاتف',
  radio: 'صوت راديو إذاعي',
  robot: 'صوت روبوتي',
};

let idCounter = 1;
export function nextEditorId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter.toString(36)}`;
}

export function clampNumber(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function normalizeArabicDigits(raw: string): string {
  const arabicDigits = '٠١٢٣٤٥٦٧٨٩';
  const persianDigits = '۰۱۲۳۴۵۶۷۸۹';
  let out = raw;
  for (let i = 0; i < 10; i++) {
    out = out.replaceAll(arabicDigits[i], String(i)).replaceAll(persianDigits[i], String(i));
  }
  return out;
}

/**
 * Parses seconds, MM:SS, HH:MM:SS, or HH:MM:SS.ms (supporting Arabic numerals and 3+ hour videos).
 */
export function parseTimecodeToSeconds(input: number | string | null | undefined): number | null {
  if (typeof input === 'number') {
    return Number.isFinite(input) && input >= 0 ? input : null;
  }
  if (typeof input !== 'string') return null;
  const cleaned = normalizeArabicDigits(input.trim()).replace(',', '.');
  if (!cleaned) return null;

  if (/^\d+(?:\.\d+)?$/.test(cleaned)) {
    const val = Number(cleaned);
    return Number.isFinite(val) && val >= 0 ? val : null;
  }

  const parts = cleaned.split(':').map((p) => p.trim());
  if (parts.length < 2 || parts.length > 3) return null;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isFinite(n) || n < 0)) return null;

  if (nums.length === 2) {
    const [m, s] = nums;
    return m * 60 + s;
  }
  const [h, m, s] = nums;
  return h * 3600 + m * 60 + s;
}

/**
 * Formats seconds as HH:MM:SS (or HH:MM:SS.d) cleanly even for 3+ hour durations.
 */
export function formatSecondsToTimecode(seconds: number, includeMs = false): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const totalMs = Math.round(safe * 10);
  const tenths = totalMs % 10;
  const totalSeconds = Math.floor(totalMs / 10);
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  const base = `${pad(h)}:${pad(m)}:${pad(s)}`;
  return includeMs ? `${base}.${tenths}` : base;
}

export function createDefaultEditState(source?: VideoSourceAsset): VideoEditState {
  const segments: VideoSegment[] = source
    ? [
        {
          id: nextEditorId('seg'),
          sourceId: source.id,
          sourceLabel: source.originalName,
          startTime: 0,
          endTime: Math.max(0.1, Number(source.duration) || 0.1),
        },
      ]
    : [];
  return {
    filterPreset: 'none',
    color: { ...DEFAULT_COLOR_ADJUSTMENTS },
    effects: { ...DEFAULT_EFFECTS },
    textOverlays: [],
    subtitles: [],
    sfxEvents: [],
    audio: { ...DEFAULT_AUDIO_SETTINGS },
    segments,
    bgAudioTrack: null,
    extractAudioOnly: false,
    restoration: { ...DEFAULT_RESTORATION_SETTINGS },
    cropRect: null,
    privacyRegions: [],
    highlightBoxes: [],
    exportQuality: 'balanced',
  };
}

export function getActiveSegments(state: VideoEditState): VideoSegment[] {
  return state.segments.filter((s) => !s.deleted && s.endTime - s.startTime >= 0.05);
}

export function getRawTimelineDuration(state: VideoEditState): number {
  return getActiveSegments(state).reduce(
    (sum, seg) => sum + Math.max(0, seg.endTime - seg.startTime),
    0
  );
}

export function getEditedDurationSeconds(state: VideoEditState): number {
  const raw = getRawTimelineDuration(state);
  const speed = clampNumber(state.effects.speed, 0.25, 4, 1);
  return Math.max(0, raw / speed);
}

function cloneEditState(state: VideoEditState): VideoEditState {
  return {
    ...state,
    color: { ...state.color },
    effects: { ...state.effects },
    audio: { ...state.audio },
    segments: state.segments.map((s) => ({ ...s })),
    textOverlays: state.textOverlays.map((t) => ({ ...t })),
    subtitles: state.subtitles.map((c) => ({ ...c })),
    sfxEvents: state.sfxEvents.map((e) => ({ ...e })),
    bgAudioTrack: state.bgAudioTrack ? { ...state.bgAudioTrack } : null,
    restoration: { ...DEFAULT_RESTORATION_SETTINGS, ...(state.restoration ?? {}) },
    cropRect: state.cropRect ? { ...state.cropRect } : null,
    privacyRegions: (state.privacyRegions ?? []).map((r) => ({ ...r })),
    highlightBoxes: (state.highlightBoxes ?? []).map((b) => ({ ...b })),
    exportQuality: state.exportQuality ?? 'balanced',
  };
}

function cutRangeFromSegments(
  segments: VideoSegment[],
  cutStart: number,
  cutEnd: number
): VideoSegment[] {
  if (cutEnd <= cutStart) return segments;
  let timelineCursor = 0;
  const next: VideoSegment[] = [];

  for (const seg of segments) {
    if (seg.deleted) {
      next.push(seg);
      continue;
    }
    const segLen = Math.max(0, seg.endTime - seg.startTime);
    const segTStart = timelineCursor;
    const segTEnd = timelineCursor + segLen;
    timelineCursor = segTEnd;

    if (cutEnd <= segTStart || cutStart >= segTEnd) {
      next.push(seg);
      continue;
    }

    const localCutStart = Math.max(0, cutStart - segTStart);
    const localCutEnd = Math.min(segLen, cutEnd - segTStart);

    // Left kept piece
    if (localCutStart >= 0.05) {
      next.push({
        id: nextEditorId('seg'),
        sourceId: seg.sourceId,
        sourceLabel: seg.sourceLabel,
        startTime: seg.startTime,
        endTime: seg.startTime + localCutStart,
      });
    }
    // Cut piece (marked deleted so user can restore/undo!)
    if (localCutEnd - localCutStart >= 0.05) {
      next.push({
        id: nextEditorId('seg'),
        sourceId: seg.sourceId,
        sourceLabel: seg.sourceLabel,
        startTime: seg.startTime + localCutStart,
        endTime: seg.startTime + localCutEnd,
        deleted: true,
      });
    }
    // Right kept piece
    if (segLen - localCutEnd >= 0.05) {
      next.push({
        id: nextEditorId('seg'),
        sourceId: seg.sourceId,
        sourceLabel: seg.sourceLabel,
        startTime: seg.startTime + localCutEnd,
        endTime: seg.endTime,
      });
    }
  }

  // Safety guard: never allow a cut to leave 0 active (non-deleted) segments
  if (!next.some((seg) => !seg.deleted)) {
    return segments;
  }

  return next;
}

function splitSegmentsAtTime(segments: VideoSegment[], splitTime: number): VideoSegment[] {
  let timelineCursor = 0;
  const next: VideoSegment[] = [];
  for (const seg of segments) {
    if (seg.deleted) {
      next.push(seg);
      continue;
    }
    const segLen = Math.max(0, seg.endTime - seg.startTime);
    const segTStart = timelineCursor;
    const segTEnd = timelineCursor + segLen;
    timelineCursor = segTEnd;

    if (splitTime > segTStart + 0.05 && splitTime < segTEnd - 0.05) {
      const offset = splitTime - segTStart;
      next.push(
        {
          id: nextEditorId('seg'),
          sourceId: seg.sourceId,
          sourceLabel: seg.sourceLabel,
          startTime: seg.startTime,
          endTime: seg.startTime + offset,
        },
        {
          id: nextEditorId('seg'),
          sourceId: seg.sourceId,
          sourceLabel: seg.sourceLabel,
          startTime: seg.startTime + offset,
          endTime: seg.endTime,
        }
      );
    } else {
      next.push(seg);
    }
  }
  return next;
}

function trimSegmentsToRange(
  segments: VideoSegment[],
  keepStart: number,
  keepEnd: number
): VideoSegment[] {
  if (keepEnd <= keepStart) return segments;
  const totalTimeline = segments
    .filter((s) => !s.deleted)
    .reduce((sum, s) => sum + Math.max(0, s.endTime - s.startTime), 0);
  if (totalTimeline <= 0 || keepStart >= totalTimeline - 0.1 || keepEnd <= 0.1) {
    return segments;
  }
  const safeStart = Math.max(0, Math.min(keepStart, totalTimeline - 0.2));
  const safeEnd = Math.min(totalTimeline, Math.max(keepEnd, safeStart + 0.2));
  let result = cutRangeFromSegments(segments, safeEnd, Number.MAX_SAFE_INTEGER);
  result = cutRangeFromSegments(result, 0, safeStart);
  if (!result.some((s) => !s.deleted)) {
    return segments;
  }
  return result;
}

export function applyVideoEditOperations(
  currentState: VideoEditState,
  operations: VideoEditOperation[],
  analysis?: VideoAnalysisReport
): { state: VideoEditState; appliedSummaries: string[] } {
  let state = cloneEditState(currentState);
  const appliedSummaries: string[] = [];

  for (const op of operations) {
    switch (op.type) {
      case 'cut_range': {
        const s = parseTimecodeToSeconds(op.startTime);
        const e = parseTimecodeToSeconds(op.endTime);
        if (s !== null && e !== null && e > s) {
          state.segments = cutRangeFromSegments(state.segments, s, e);
          appliedSummaries.push(
            `قص الجزء من ${formatSecondsToTimecode(s)} إلى ${formatSecondsToTimecode(e)}${op.reason ? ` (${op.reason})` : ''}`
          );
        }
        break;
      }
      case 'trim': {
        const s = parseTimecodeToSeconds(op.startTime);
        const e = parseTimecodeToSeconds(op.endTime);
        if (s !== null && e !== null && e > s) {
          state.segments = trimSegmentsToRange(state.segments, s, e);
          appliedSummaries.push(
            `اقتصاص الفيديو ليكون من ${formatSecondsToTimecode(s)} إلى ${formatSecondsToTimecode(e)}`
          );
        }
        break;
      }
      case 'split_at': {
        const t = parseTimecodeToSeconds(op.time);
        if (t !== null) {
          state.segments = splitSegmentsAtTime(state.segments, t);
          appliedSummaries.push(`تقسيم المقطع عند ${formatSecondsToTimecode(t)}`);
        }
        break;
      }
      case 'delete_segment': {
        const target = state.segments.find((s) => s.id === op.segmentId);
        if (target) {
          const activeCount = getActiveSegments(state).length;
          if (activeCount > 1) {
            target.deleted = true;
            appliedSummaries.push(`حذف مقطع (${formatSecondsToTimecode(target.startTime)} - ${formatSecondsToTimecode(target.endTime)})`);
          }
        }
        break;
      }
      case 'restore_segment': {
        const target = state.segments.find((s) => s.id === op.segmentId);
        if (target) {
          target.deleted = false;
          appliedSummaries.push(`استعادة مقطع (${formatSecondsToTimecode(target.startTime)} - ${formatSecondsToTimecode(target.endTime)})`);
        }
        break;
      }
      case 'move_segment': {
        const idx = state.segments.findIndex((s) => s.id === op.segmentId);
        if (idx >= 0) {
          const swapIdx = op.direction === 'up' ? idx - 1 : idx + 1;
          if (swapIdx >= 0 && swapIdx < state.segments.length) {
            const tmp = state.segments[idx];
            state.segments[idx] = state.segments[swapIdx];
            state.segments[swapIdx] = tmp;
            appliedSummaries.push(`إعادة ترتيب المقطع ${op.direction === 'up' ? 'للأمام' : 'للخلف'}`);
          }
        }
        break;
      }
      case 'remove_silences': {
        const minDur = clampNumber(op.minDuration ?? 1.2, 0.4, 30, 1.2);
        const silences = (analysis?.silences ?? [])
          .filter((sil) => sil.duration >= minDur && sil.endTime > sil.startTime)
          .sort((a, b) => b.startTime - a.startTime);
        let removed = 0;
        for (const sil of silences) {
          // Leave 0.1s breathing room on each side
          const cs = sil.startTime + 0.1;
          const ce = sil.endTime - 0.1;
          if (ce > cs + 0.2) {
            state.segments = cutRangeFromSegments(state.segments, cs, ce);
            removed += 1;
          }
        }
        if (removed > 0) {
          appliedSummaries.push(`إزالة ${removed} فترات صمت تلقائياً`);
        }
        break;
      }
      case 'set_filter': {
        if (op.preset in VIDEO_FILTER_LABELS) {
          state.filterPreset = op.preset;
          appliedSummaries.push(`تطبيق فلتر "${VIDEO_FILTER_LABELS[op.preset]}"`);
        }
        break;
      }
      case 'adjust_color': {
        const p = op.patch as Partial<VideoColorAdjustments & VideoEffects>;
        const changes: string[] = [];
        if (typeof p.brightness === 'number') {
          state.color.brightness = clampNumber(p.brightness, -1, 1, 0);
          changes.push(
            state.color.brightness > 0
              ? `رفع الإضاءة (+${state.color.brightness.toFixed(2)})`
              : state.color.brightness < 0
              ? `خفض الإضاءة/تظليل (${state.color.brightness.toFixed(2)})`
              : 'إرجاع الإضاءة للطبيعي'
          );
        }
        if (typeof p.contrast === 'number') {
          state.color.contrast = clampNumber(p.contrast, 0.2, 2.5, 1);
          changes.push(`ضبط التباين (${state.color.contrast.toFixed(2)})`);
        }
        if (typeof p.saturation === 'number') {
          state.color.saturation = clampNumber(p.saturation, 0, 3, 1);
          changes.push(`ضبط التشبع اللوني (${state.color.saturation.toFixed(2)})`);
        }
        if (typeof p.gamma === 'number') {
          state.color.gamma = clampNumber(p.gamma, 0.4, 2.5, 1);
          changes.push(`ضبط الجاما (${state.color.gamma.toFixed(2)})`);
        }
        if (typeof p.blur === 'number') {
          state.color.blur = clampNumber(p.blur, 0, 12, 0);
          changes.push(state.color.blur > 0 ? `إضافة ضبابية/تمويه (${state.color.blur})` : 'إزالة الضبابية الكاملة');
        }
        if (typeof p.sharpen === 'number') {
          state.color.sharpen = clampNumber(p.sharpen, 0, 3, 0);
          changes.push(state.color.sharpen > 0 ? `زيادة الحدة (${state.color.sharpen})` : 'إزالة الحدة الإضافية');
        }
        if (typeof p.vignette === 'number') {
          state.color.vignette = clampNumber(p.vignette, 0, 1, 0);
          changes.push(state.color.vignette > 0 ? `تعتيم الأطراف (${Math.round(state.color.vignette * 100)}%)` : 'إزالة تعتيم الأطراف');
        }
        if (typeof p.invert === 'boolean') {
          state.color.invert = p.invert;
          changes.push(p.invert ? 'عكس الألوان' : 'إلغاء عكس الألوان');
        }
        if (typeof p.flipH === 'boolean') {
          state.color.flipH = p.flipH;
          changes.push(p.flipH ? 'قلب الفيديو أفقياً' : 'إلغاء القلب الأفقي');
        }
        if (typeof p.flipV === 'boolean') {
          state.color.flipV = p.flipV;
          changes.push(p.flipV ? 'قلب الفيديو عمودياً' : 'إلغاء القلب العمودي');
        }
        if (p.rotate === 0 || p.rotate === 90 || p.rotate === 180 || p.rotate === 270) {
          state.color.rotate = p.rotate;
          changes.push(p.rotate === 0 ? 'إلغاء التدوير' : `تدوير الفيديو ${p.rotate}°`);
        }
        if (typeof p.temperature === 'number') {
          state.color.temperature = clampNumber(p.temperature, -1, 1, 0);
          changes.push(
            state.color.temperature > 0
              ? `تدفئة حرارة الألوان (+${state.color.temperature.toFixed(2)})`
              : state.color.temperature < 0
              ? `تبريد حرارة الألوان (${state.color.temperature.toFixed(2)})`
              : 'إرجاع حرارة الألوان للطبيعي'
          );
        }
        if (typeof p.hue === 'number') {
          state.color.hue = clampNumber(p.hue, -180, 180, 0);
          changes.push(`تعديل تدرج الألوان (${Math.round(state.color.hue)}°)`);
        }
        if (typeof p.exposure === 'number') {
          state.color.exposure = clampNumber(p.exposure, -2, 2, 0);
          changes.push(`ضبط التعريض الضوئي (${state.color.exposure >= 0 ? '+' : ''}${state.color.exposure.toFixed(2)})`);
        }
        if (typeof p.autoLevels === 'boolean') {
          state.color.autoLevels = p.autoLevels;
          changes.push(p.autoLevels ? 'تفعيل موازنة الألوان التلقائية' : 'إلغاء موازنة الألوان التلقائية');
        }
        // Gracefully accept effects fields if mistakenly placed in adjust_color
        if (typeof p.speed === 'number') {
          state.effects.speed = clampNumber(p.speed, 0.25, 4, 1);
          changes.push(state.effects.speed < 1 ? `تبطيء السرعة إلى ${state.effects.speed}x` : state.effects.speed > 1 ? `تسريع الفيديو إلى ${state.effects.speed}x` : 'السرعة الطبيعية 1x');
        }
        if (typeof p.reverse === 'boolean') {
          state.effects.reverse = p.reverse;
          changes.push(p.reverse ? 'عكس اتجاه التشغيل للخلف' : 'إلغاء عكس التشغيل');
        }
        if (typeof p.zoom === 'number') {
          state.effects.zoom = clampNumber(p.zoom, 1, 2.2, 1);
          changes.push(state.effects.zoom > 1 ? `تكبير الصورة (${state.effects.zoom.toFixed(2)}x)` : 'إلغاء التكبير');
        }
        if (changes.length > 0) {
          appliedSummaries.push(changes.join('، '));
        }
        break;
      }
      case 'set_effects': {
        const p = op.patch as Partial<VideoEffects & VideoColorAdjustments>;
        const changes: string[] = [];
        if (typeof p.speed === 'number') {
          state.effects.speed = clampNumber(p.speed, 0.25, 4, 1);
          changes.push(state.effects.speed < 1 ? `تبطيء السرعة إلى ${state.effects.speed}x` : state.effects.speed > 1 ? `تسريع الفيديو إلى ${state.effects.speed}x` : 'السرعة الطبيعية 1x');
        }
        if (typeof p.reverse === 'boolean') {
          state.effects.reverse = p.reverse;
          changes.push(p.reverse ? 'عكس اتجاه التشغيل للخلف' : 'إلغاء عكس التشغيل');
        }
        if (typeof p.fadeIn === 'number') {
          state.effects.fadeIn = clampNumber(p.fadeIn, 0, 30, 0);
          changes.push(`تلاشي دخول (${state.effects.fadeIn}ث)`);
        }
        if (typeof p.fadeOut === 'number') {
          state.effects.fadeOut = clampNumber(p.fadeOut, 0, 30, 0);
          changes.push(`تلاشي خروج (${state.effects.fadeOut}ث)`);
        }
        if (typeof p.zoom === 'number') {
          state.effects.zoom = clampNumber(p.zoom, 1, 2.2, 1);
          changes.push(state.effects.zoom > 1 ? `تكبير الصورة (${state.effects.zoom.toFixed(2)}x)` : 'إلغاء التكبير');
        }
        if (typeof p.pixelate === 'number') {
          state.effects.pixelate = clampNumber(p.pixelate, 0, 24, 0);
          changes.push(state.effects.pixelate > 0 ? `بكسلة الصورة (${state.effects.pixelate})` : 'إزالة البكسلة');
        }
        if (typeof p.letterbox === 'boolean') {
          state.effects.letterbox = p.letterbox;
          changes.push(p.letterbox ? 'إضافة أشرطة سينمائية سوداء' : 'إزالة الأشرطة السينمائية');
        }
        if (p.aspectRatio && ['original', '16:9', '9:16', '1:1', '4:5', '4:3'].includes(p.aspectRatio)) {
          state.effects.aspectRatio = p.aspectRatio;
          changes.push(`ضبط نسبة العرض إلى ${p.aspectRatio}`);
        }
        if (p.mirrorSplit === 'none' || p.mirrorSplit === 'left' || p.mirrorSplit === 'right') {
          state.effects.mirrorSplit = p.mirrorSplit;
          changes.push(p.mirrorSplit === 'none' ? 'إلغاء الانعكاس المزدوج' : 'تفعيل تأثير المرآة المزدوجة');
        }
        if (typeof p.fadeColor === 'string' && /^#[0-9a-f]{6}$/i.test(p.fadeColor)) {
          state.effects.fadeColor = p.fadeColor;
          changes.push(`ضبط لون التلاشي (${p.fadeColor})`);
        }
        if (typeof p.borderWidth === 'number') {
          state.effects.borderWidth = Math.round(clampNumber(p.borderWidth, 0, 40, 0));
          changes.push(state.effects.borderWidth > 0 ? `إضافة إطار (${state.effects.borderWidth}px)` : 'إزالة الإطار');
        }
        if (typeof p.borderColor === 'string' && /^#[0-9a-f]{6}$/i.test(p.borderColor)) {
          state.effects.borderColor = p.borderColor;
        }
        if (typeof p.watermarkText === 'string') {
          state.effects.watermarkText = p.watermarkText.trim().slice(0, 80);
          changes.push(state.effects.watermarkText ? `تفعيل العلامة المائية "${state.effects.watermarkText}"` : 'إزالة العلامة المائية');
        }
        // Gracefully accept color/flip/blur fields if mistakenly placed in set_effects
        if (typeof p.blur === 'number') {
          state.color.blur = clampNumber(p.blur, 0, 12, 0);
          changes.push(state.color.blur > 0 ? `إضافة ضبابية/تمويه (${state.color.blur})` : 'إزالة الضبابية');
        }
        if (typeof p.sharpen === 'number') {
          state.color.sharpen = clampNumber(p.sharpen, 0, 3, 0);
          changes.push(`زيادة الحدة (${state.color.sharpen})`);
        }
        if (typeof p.brightness === 'number') {
          state.color.brightness = clampNumber(p.brightness, -1, 1, 0);
          changes.push(state.color.brightness > 0 ? `رفع الإضاءة (+${state.color.brightness.toFixed(2)})` : `خفض الإضاءة/تظليل (${state.color.brightness.toFixed(2)})`);
        }
        if (typeof p.contrast === 'number') {
          state.color.contrast = clampNumber(p.contrast, 0.2, 2.5, 1);
          changes.push(`ضبط التباين (${state.color.contrast.toFixed(2)})`);
        }
        if (typeof p.saturation === 'number') {
          state.color.saturation = clampNumber(p.saturation, 0, 3, 1);
          changes.push(`ضبط التشبع اللوني (${state.color.saturation.toFixed(2)})`);
        }
        if (typeof p.vignette === 'number') {
          state.color.vignette = clampNumber(p.vignette, 0, 1, 0);
          changes.push(`تعتيم الأطراف (${Math.round(state.color.vignette * 100)}%)`);
        }
        if (typeof p.invert === 'boolean') {
          state.color.invert = p.invert;
          changes.push(p.invert ? 'عكس الألوان' : 'إلغاء عكس الألوان');
        }
        if (typeof p.flipH === 'boolean') {
          state.color.flipH = p.flipH;
          changes.push(p.flipH ? 'قلب الفيديو أفقياً' : 'إلغاء القلب الأفقي');
        }
        if (typeof p.flipV === 'boolean') {
          state.color.flipV = p.flipV;
          changes.push(p.flipV ? 'قلب الفيديو عمودياً' : 'إلغاء القلب العمودي');
        }
        if (p.rotate === 0 || p.rotate === 90 || p.rotate === 180 || p.rotate === 270) {
          state.color.rotate = p.rotate;
          changes.push(p.rotate === 0 ? 'إلغاء التدوير' : `تدوير الفيديو ${p.rotate}°`);
        }
        if (changes.length > 0) {
          appliedSummaries.push(changes.join('، '));
        }
        break;
      }
      case 'add_text': {
        const rawText = (op.overlay.text || '').trim();
        if (!rawText) break;
        const maxDur = Math.max(5, getEditedDurationSeconds(state));
        const startTime = parseTimecodeToSeconds(op.overlay.startTime as number | string | undefined) ?? 0;
        const endTimeRaw = parseTimecodeToSeconds(op.overlay.endTime as number | string | undefined);
        const endTime = endTimeRaw !== null && endTimeRaw > startTime ? endTimeRaw : Math.min(maxDur, startTime + 5);
        const defaultY = 18 + (state.textOverlays.length % 4) * 16;
        const item: VideoTextOverlay = {
          id: op.overlay.id || nextEditorId('txt'),
          text: rawText.slice(0, 200),
          startTime,
          endTime,
          x: clampNumber(op.overlay.x ?? 50, 5, 95, 50),
          y: clampNumber(op.overlay.y ?? defaultY, 5, 95, defaultY),
          fontSize: clampNumber(op.overlay.fontSize ?? 52, 18, 140, 52),
          color: /^#[0-9a-f]{6}$/i.test(op.overlay.color || '') ? (op.overlay.color as string) : '#ffffff',
          backgroundColor: /^#[0-9a-f]{6}$/i.test(op.overlay.backgroundColor || '')
            ? (op.overlay.backgroundColor as string)
            : '#0f172a',
          backgroundOpacity: clampNumber(op.overlay.backgroundOpacity ?? 0.65, 0, 1, 0.65),
          fontFamily:
            op.overlay.fontFamily === 'kufi' || op.overlay.fontFamily === 'naskh'
              ? op.overlay.fontFamily
              : 'sans',
          bold: op.overlay.bold ?? true,
          shadow: op.overlay.shadow ?? true,
          animation: op.overlay.animation === 'none' ? 'none' : 'fade',
        };
        state.textOverlays.push(item);
        appliedSummaries.push(`إضافة نص "${item.text.slice(0, 32)}"`);
        break;
      }
      case 'update_text': {
        const target = state.textOverlays.find((t) => t.id === op.id);
        if (target) {
          const p = op.patch;
          if (typeof p.text === 'string' && p.text.trim()) target.text = p.text.trim().slice(0, 200);
          if (p.startTime !== undefined) {
            const parsed = parseTimecodeToSeconds(p.startTime as number | string);
            if (parsed !== null) target.startTime = parsed;
          }
          if (p.endTime !== undefined) {
            const parsed = parseTimecodeToSeconds(p.endTime as number | string);
            if (parsed !== null && parsed > target.startTime) target.endTime = parsed;
          }
          if (typeof p.x === 'number') target.x = clampNumber(p.x, 5, 95, target.x);
          if (typeof p.y === 'number') target.y = clampNumber(p.y, 5, 95, target.y);
          if (typeof p.fontSize === 'number') target.fontSize = clampNumber(p.fontSize, 18, 140, target.fontSize);
          if (typeof p.color === 'string' && /^#[0-9a-f]{6}$/i.test(p.color)) target.color = p.color;
          if (typeof p.backgroundColor === 'string' && /^#[0-9a-f]{6}$/i.test(p.backgroundColor)) {
            target.backgroundColor = p.backgroundColor;
          }
          if (typeof p.backgroundOpacity === 'number') {
            target.backgroundOpacity = clampNumber(p.backgroundOpacity, 0, 1, target.backgroundOpacity);
          }
          if (p.fontFamily === 'sans' || p.fontFamily === 'kufi' || p.fontFamily === 'naskh') {
            target.fontFamily = p.fontFamily;
          }
          if (typeof p.bold === 'boolean') target.bold = p.bold;
          if (typeof p.shadow === 'boolean') target.shadow = p.shadow;
          appliedSummaries.push(`تعديل النص "${target.text.slice(0, 28)}"`);
        }
        break;
      }
      case 'remove_text': {
        state.textOverlays = state.textOverlays.filter((t) => t.id !== op.id);
        appliedSummaries.push('حذف طبقة نصية');
        break;
      }
      case 'add_subtitle': {
        const s = parseTimecodeToSeconds(op.cue.startTime);
        const e = parseTimecodeToSeconds(op.cue.endTime);
        const text = (op.cue.text || '').trim();
        if (s !== null && e !== null && e > s && text) {
          state.subtitles.push({
            id: op.cue.id || nextEditorId('sub'),
            startTime: s,
            endTime: e,
            text: text.slice(0, 240),
          });
          state.subtitles.sort((a, b) => a.startTime - b.startTime);
          appliedSummaries.push(`إضافة ترجمة عند ${formatSecondsToTimecode(s)}`);
        }
        break;
      }
      case 'update_subtitle': {
        const target = state.subtitles.find((c) => c.id === op.id);
        if (target) {
          if (typeof op.patch.text === 'string' && op.patch.text.trim()) {
            target.text = op.patch.text.trim().slice(0, 240);
          }
          if (typeof op.patch.startTime === 'number' && op.patch.startTime >= 0) {
            target.startTime = op.patch.startTime;
          }
          if (typeof op.patch.endTime === 'number' && op.patch.endTime > target.startTime) {
            target.endTime = op.patch.endTime;
          }
          state.subtitles.sort((a, b) => a.startTime - b.startTime);
          appliedSummaries.push('تعديل سطر ترجمة');
        }
        break;
      }
      case 'remove_subtitle': {
        state.subtitles = state.subtitles.filter((c) => c.id !== op.id);
        appliedSummaries.push('حذف سطر ترجمة');
        break;
      }
      case 'set_subtitles': {
        state.subtitles = op.cues
          .map((cue) => {
            const s = parseTimecodeToSeconds(cue.startTime);
            const e = parseTimecodeToSeconds(cue.endTime);
            const text = (cue.text || '').trim();
            if (s === null || e === null || e <= s || !text) return null;
            return { id: nextEditorId('sub'), startTime: s, endTime: e, text: text.slice(0, 240) };
          })
          .filter((c): c is VideoSubtitleCue => c !== null)
          .sort((a, b) => a.startTime - b.startTime);
        appliedSummaries.push(`تحديث الترجمة (${state.subtitles.length} سطر)`);
        break;
      }
      case 'add_sfx': {
        const t = parseTimecodeToSeconds(op.sfx.startTime);
        if (t !== null && op.sfx.type in VIDEO_SFX_LABELS) {
          const duration = clampNumber(op.sfx.duration ?? 0.6, 0.15, 4, 0.6);
          state.sfxEvents.push({
            id: op.sfx.id || nextEditorId('sfx'),
            type: op.sfx.type,
            startTime: t,
            duration,
            volume: clampNumber(op.sfx.volume ?? 0.7, 0.05, 2, 0.7),
            label: op.sfx.label || VIDEO_SFX_LABELS[op.sfx.type],
          });
          appliedSummaries.push(`إضافة مؤثر صوتي "${VIDEO_SFX_LABELS[op.sfx.type]}" عند ${formatSecondsToTimecode(t)}`);
        }
        break;
      }
      case 'remove_sfx': {
        state.sfxEvents = state.sfxEvents.filter((s) => s.id !== op.id);
        appliedSummaries.push('حذف مؤثر صوتي');
        break;
      }
      case 'set_audio': {
        const p = op.patch;
        if (typeof p.volume === 'number') state.audio.volume = clampNumber(p.volume, 0, 3, 1);
        if (typeof p.muted === 'boolean') state.audio.muted = p.muted;
        if (typeof p.fadeIn === 'number') state.audio.fadeIn = clampNumber(p.fadeIn, 0, 30, 0);
        if (typeof p.fadeOut === 'number') state.audio.fadeOut = clampNumber(p.fadeOut, 0, 30, 0);
        if (typeof p.normalize === 'boolean') state.audio.normalize = p.normalize;
        if (typeof p.denoise === 'boolean') state.audio.denoise = p.denoise;
        if (typeof p.bass === 'number') state.audio.bass = clampNumber(p.bass, -12, 12, 0);
        if (typeof p.treble === 'number') state.audio.treble = clampNumber(p.treble, -12, 12, 0);
        appliedSummaries.push('تحديث إعدادات الصوت');
        break;
      }
      case 'set_bg_audio_volume': {
        if (state.bgAudioTrack) {
          state.bgAudioTrack.volume = clampNumber(op.volume, 0, 2, state.bgAudioTrack.volume);
          if (typeof op.loop === 'boolean') state.bgAudioTrack.loop = op.loop;
          appliedSummaries.push('تعديل صوت الموسيقى الخلفية');
        }
        break;
      }
      case 'clear_bg_audio': {
        state.bgAudioTrack = null;
        appliedSummaries.push('إزالة المسار الصوتي الخلفي');
        break;
      }
      case 'set_extract_audio': {
        state.extractAudioOnly = Boolean(op.enabled);
        appliedSummaries.push(op.enabled ? 'تفعيل استخراج الصوت فقط (MP3)' : 'إعادة تصدير الفيديو الكامل');
        break;
      }
      case 'fix_fast_motion': {
        const rest = state.restoration ?? { ...DEFAULT_RESTORATION_SETTINGS };
        const mode: VideoFastMotionFixMode =
          op.mode === 'off' || op.mode === 'light' || op.mode === 'strong' ? op.mode : 'balanced';
        rest.fastMotionFix = mode;
        state.restoration = rest;
        if (mode === 'off') {
          appliedSummaries.push('إيقاف معالجة تشوهات التمرير السريع');
        } else {
          appliedSummaries.push(
            `تفعيل إزالة تشوهات التمرير السريع تلقائياً (${VIDEO_FAST_MOTION_LABELS[mode]}) — إزالة مربعات الضغط، تثبيت الاهتزاز، منع الوميض، تنعيم الحركة، واستعادة الحدة`
          );
        }
        if (op.cutExtremeGlitches && (analysis?.motionSpikes?.length ?? 0) > 0) {
          const minScore = clampNumber(op.minSpikeScore ?? 0.6, 0.2, 0.99, 0.6);
          const spikes = (analysis?.motionSpikes ?? [])
            .filter((sp) => sp.peakScore >= minScore && sp.endTime > sp.startTime)
            .sort((a, b) => b.startTime - a.startTime);
          let removed = 0;
          for (const sp of spikes) {
            if (sp.endTime - sp.startTime >= 0.15) {
              const candidate = cutRangeFromSegments(state.segments, sp.startTime, sp.endTime);
              if (candidate.some((s) => !s.deleted && s.endTime - s.startTime >= 0.05)) {
                state.segments = candidate;
                removed += 1;
              }
            }
          }
          if (removed > 0) {
            appliedSummaries.push(`حذف ${removed} لقطات تمرير سريع شديد التشوه تلقائياً`);
          }
        }
        break;
      }
      case 'remove_fast_motion_glitches': {
        const minDur = clampNumber(op.minDuration ?? 0.2, 0.05, 10, 0.2);
        const minScore = clampNumber(op.minSpikeScore ?? 0.35, 0.15, 0.99, 0.35);
        const spikes = (analysis?.motionSpikes ?? [])
          .filter((sp) => sp.duration >= minDur && sp.peakScore >= minScore && sp.endTime > sp.startTime)
          .sort((a, b) => b.startTime - a.startTime);
        let removed = 0;
        for (const sp of spikes) {
          const candidate = cutRangeFromSegments(state.segments, sp.startTime, sp.endTime);
          if (candidate.some((s) => !s.deleted && s.endTime - s.startTime >= 0.05)) {
            state.segments = candidate;
            removed += 1;
          }
        }
        appliedSummaries.push(
          removed > 0
            ? `قص وإزالة ${removed} مقاطع تمرير سريع/تشوه تلقائياً`
            : 'لم يتم العثور على لقطات تمرير سريع مشوّهة فوق الحد المطلوب'
        );
        break;
      }
      case 'stabilize_video': {
        const rest = state.restoration ?? { ...DEFAULT_RESTORATION_SETTINGS };
        rest.stabilize = clampNumber(op.strength ?? 0.65, 0, 1, 0.65);
        state.restoration = rest;
        appliedSummaries.push(
          rest.stabilize > 0
            ? `تفعيل تثبيت الفيديو ومنع الاهتزاز (${Math.round(rest.stabilize * 100)}%)`
            : 'إيقاف تثبيت الفيديو'
        );
        break;
      }
      case 'denoise_video': {
        const rest = state.restoration ?? { ...DEFAULT_RESTORATION_SETTINGS };
        rest.denoise = clampNumber(op.strength ?? 0.6, 0, 1, 0.6);
        state.restoration = rest;
        appliedSummaries.push(
          rest.denoise > 0
            ? `إزالة التشويش والحبيبات البصرية (${Math.round(rest.denoise * 100)}%)`
            : 'إيقاف إزالة التشويش البصري'
        );
        break;
      }
      case 'deblock_video': {
        const rest = state.restoration ?? { ...DEFAULT_RESTORATION_SETTINGS };
        rest.deblock = clampNumber(op.strength ?? 0.7, 0, 1, 0.7);
        state.restoration = rest;
        appliedSummaries.push(
          rest.deblock > 0
            ? `إزالة مربعات الضغط والتكسر (${Math.round(rest.deblock * 100)}%)`
            : 'إيقاف إزالة مربعات الضغط'
        );
        break;
      }
      case 'deflicker_video': {
        const rest = state.restoration ?? { ...DEFAULT_RESTORATION_SETTINGS };
        rest.deflicker = op.enabled ?? true;
        state.restoration = rest;
        appliedSummaries.push(rest.deflicker ? 'إزالة الوميض وتذبذب الإضاءة' : 'إيقاف إزالة الوميض');
        break;
      }
      case 'deblur_clarity': {
        const rest = state.restoration ?? { ...DEFAULT_RESTORATION_SETTINGS };
        rest.deblur = clampNumber(op.strength ?? 0.6, 0, 1, 0.6);
        state.restoration = rest;
        appliedSummaries.push(
          rest.deblur > 0
            ? `توضيح التفاصيل وإزالة الضبابية الخفيفة (${Math.round(rest.deblur * 100)}%)`
            : 'إيقاف توضيح التفاصيل'
        );
        break;
      }
      case 'set_film_grain': {
        const rest = state.restoration ?? { ...DEFAULT_RESTORATION_SETTINGS };
        rest.filmGrain = clampNumber(op.strength ?? 0.35, 0, 1, 0.35);
        state.restoration = rest;
        appliedSummaries.push(
          rest.filmGrain > 0
            ? `إضافة حبيبات سينمائية (${Math.round(rest.filmGrain * 100)}%)`
            : 'إزالة الحبيبات السينمائية'
        );
        break;
      }
      case 'remove_freeze_and_black': {
        const rmFreeze = op.removeFreeze ?? true;
        const rmBlack = op.removeBlack ?? true;
        const minDur = clampNumber(op.minDuration ?? 0.5, 0.15, 30, 0.5);
        const ranges: VideoRangeMarker[] = [];
        if (rmFreeze && analysis?.freezeRanges) ranges.push(...analysis.freezeRanges);
        if (rmBlack && analysis?.blackRanges) ranges.push(...analysis.blackRanges);
        const sorted = ranges
          .filter((r) => r.duration >= minDur && r.endTime > r.startTime)
          .sort((a, b) => b.startTime - a.startTime);
        let removed = 0;
        for (const r of sorted) {
          const candidate = cutRangeFromSegments(state.segments, r.startTime, r.endTime);
          if (candidate.some((s) => !s.deleted && s.endTime - s.startTime >= 0.05)) {
            state.segments = candidate;
            removed += 1;
          }
        }
        appliedSummaries.push(
          removed > 0
            ? `حذف ${removed} لقطات متجمدة/سوداء تلقائياً`
            : 'لم تُرصد لقطات متجمدة أو شاشات سوداء طويلة'
        );
        break;
      }
      case 'auto_crop_borders': {
        const dc = analysis?.detectedCrop;
        const fullW = analysis?.width ?? 0;
        const fullH = analysis?.height ?? 0;
        if (dc && fullW > 0 && fullH > 0 && dc.width >= fullW * 0.2 && dc.height >= fullH * 0.2) {
          const xPct = clampNumber((dc.x / fullW) * 100, 0, 45, 0);
          const yPct = clampNumber((dc.y / fullH) * 100, 0, 45, 0);
          const wPct = clampNumber((dc.width / fullW) * 100, 20, 100 - xPct, 100);
          const hPct = clampNumber((dc.height / fullH) * 100, 20, 100 - yPct, 100);
          if (wPct < 98 || hPct < 98) {
            state.cropRect = { x: Math.round(xPct * 10) / 10, y: Math.round(yPct * 10) / 10, width: Math.round(wPct * 10) / 10, height: Math.round(hPct * 10) / 10 };
            appliedSummaries.push('قص الحواف السوداء تلقائياً');
          } else {
            appliedSummaries.push('لا توجد حواف سوداء كبيرة تحتاج للقص');
          }
        } else {
          appliedSummaries.push('لا توجد حواف سوداء مكتشفة للقص التلقائي');
        }
        break;
      }
      case 'set_manual_crop': {
        if (op.clear) {
          state.cropRect = null;
          appliedSummaries.push('إلغاء الاقتصاص اليدوي واستعادة الكادر الكامل');
        } else {
          const x = clampNumber(op.x ?? 0, 0, 90, 0);
          const y = clampNumber(op.y ?? 0, 0, 90, 0);
          const width = clampNumber(op.width ?? 100 - x, 10, 100 - x, 100 - x);
          const height = clampNumber(op.height ?? 100 - y, 10, 100 - y, 100 - y);
          state.cropRect = { x, y, width, height };
          appliedSummaries.push(`اقتصاص يدوي للكادر (${Math.round(width)}%×${Math.round(height)}%)`);
        }
        break;
      }
      case 'add_privacy_region': {
        const reg = op.region;
        const x = clampNumber(reg.x ?? 35, 0, 96, 35);
        const y = clampNumber(reg.y ?? 35, 0, 96, 35);
        const width = clampNumber(reg.width ?? 22, 2, 100 - x, 22);
        const height = clampNumber(reg.height ?? 18, 2, 100 - y, 18);
        const mode: VideoPrivacyRegion['mode'] =
          reg.mode === 'pixelate' || reg.mode === 'delogo' || reg.mode === 'blackout' ? reg.mode : 'blur';
        const st = reg.startTime !== undefined ? (parseTimecodeToSeconds(reg.startTime) ?? undefined) : undefined;
        const et = reg.endTime !== undefined ? (parseTimecodeToSeconds(reg.endTime) ?? undefined) : undefined;
        const nextList = state.privacyRegions ?? [];
        nextList.push({
          id: reg.id || nextEditorId('prv'),
          mode,
          x,
          y,
          width,
          height,
          strength: clampNumber(reg.strength ?? 0.75, 0.1, 1, 0.75),
          startTime: st,
          endTime: et && st !== undefined && et > st ? et : et,
          label: typeof reg.label === 'string' ? reg.label.slice(0, 60) : undefined,
        });
        state.privacyRegions = nextList;
        const modeLabel =
          mode === 'delogo' ? 'إزالة شعار/علامة مائية' : mode === 'pixelate' ? 'بكسلة منطقة' : mode === 'blackout' ? 'تعتيم منطقة' : 'تمويه منطقة';
        appliedSummaries.push(`${modeLabel}${reg.label ? ` (${reg.label})` : ''}`);
        break;
      }
      case 'remove_privacy_region': {
        if (op.clearAll) {
          state.privacyRegions = [];
          appliedSummaries.push('إزالة جميع مناطق الإخفاء والتمويه');
        } else if (op.id) {
          state.privacyRegions = (state.privacyRegions ?? []).filter((r) => r.id !== op.id);
          appliedSummaries.push('حذف منطقة إخفاء');
        }
        break;
      }
      case 'set_lens_correction': {
        const rest = state.restoration ?? { ...DEFAULT_RESTORATION_SETTINGS };
        rest.lensK1 = clampNumber(op.k1 ?? -0.18, -0.5, 0.5, -0.18);
        rest.lensK2 = clampNumber(op.k2 ?? 0, -0.5, 0.5, 0);
        state.restoration = rest;
        appliedSummaries.push(
          Math.abs(rest.lensK1) > 0.005 || Math.abs(rest.lensK2) > 0.005
            ? 'تصحيح انحناء العدسة الواسعة'
            : 'إيقاف تصحيح العدسة'
        );
        break;
      }
      case 'set_frame_rate': {
        const rest = state.restoration ?? { ...DEFAULT_RESTORATION_SETTINGS };
        const allowed: Array<0 | 24 | 25 | 30 | 60> = [0, 24, 25, 30, 60];
        rest.targetFps = allowed.includes(op.fps) ? op.fps : 30;
        if (typeof op.smoothMotion === 'boolean') rest.smoothMotion = op.smoothMotion;
        state.restoration = rest;
        appliedSummaries.push(
          rest.targetFps > 0
            ? `ضبط معدل الإطارات إلى ${rest.targetFps} إطار/ثانية${rest.smoothMotion ? ' مع تنعيم الحركة' : ''}`
            : 'إرجاع معدل الإطارات الأصلي'
        );
        break;
      }
      case 'set_chroma_key': {
        const rest = state.restoration ?? { ...DEFAULT_RESTORATION_SETTINGS };
        if (op.enabled === false) {
          rest.chromaKeyColor = '';
          appliedSummaries.push('إيقاف إزالة الخلفية (الكروما)');
        } else {
          rest.chromaKeyColor = /^#[0-9a-f]{6}$/i.test(op.keyColor || '') ? (op.keyColor as string) : '#00ff00';
          rest.chromaKeyBgColor = /^#[0-9a-f]{6}$/i.test(op.bgColor || '') ? (op.bgColor as string) : '#0f172a';
          rest.chromaKeySimilarity = clampNumber(op.similarity ?? 0.25, 0.05, 0.6, 0.25);
          rest.chromaKeyBlend = clampNumber(op.blend ?? 0.08, 0, 0.3, 0.08);
          appliedSummaries.push(`إزالة الخلفية اللونية (${rest.chromaKeyColor}) واستبدالها بـ ${rest.chromaKeyBgColor}`);
        }
        state.restoration = rest;
        break;
      }
      case 'add_highlight_box': {
        const box = op.box;
        const x = clampNumber(box.x ?? 10, 0, 96, 10);
        const y = clampNumber(box.y ?? 75, 0, 96, 75);
        const width = clampNumber(box.width ?? 80, 2, 100 - x, 80);
        const height = clampNumber(box.height ?? 14, 2, 100 - y, 14);
        const st = box.startTime !== undefined ? (parseTimecodeToSeconds(box.startTime) ?? undefined) : undefined;
        const et = box.endTime !== undefined ? (parseTimecodeToSeconds(box.endTime) ?? undefined) : undefined;
        const boxes = state.highlightBoxes ?? [];
        boxes.push({
          id: box.id || nextEditorId('box'),
          x,
          y,
          width,
          height,
          color: /^#[0-9a-f]{6}$/i.test(box.color || '') ? (box.color as string) : '#0f766e',
          opacity: clampNumber(box.opacity ?? 0.55, 0.1, 1, 0.55),
          thickness: box.thickness === 'fill' ? 'fill' : clampNumber(Number(box.thickness ?? 4), 1, 20, 4),
          startTime: st,
          endTime: et && st !== undefined && et > st ? et : et,
          label: typeof box.label === 'string' ? box.label.slice(0, 60) : undefined,
        });
        state.highlightBoxes = boxes;
        appliedSummaries.push(`إضافة إطار/شريط توضيحي${box.label ? ` (${box.label})` : ''}`);
        break;
      }
      case 'remove_highlight_box': {
        if (op.clearAll) {
          state.highlightBoxes = [];
          appliedSummaries.push('إزالة جميع الأطر التوضيحية');
        } else if (op.id) {
          state.highlightBoxes = (state.highlightBoxes ?? []).filter((b) => b.id !== op.id);
          appliedSummaries.push('حذف إطار توضيحي');
        }
        break;
      }
      case 'remove_image_overlay': {
        if (op.clearAll) {
          state.imageOverlays = [];
          appliedSummaries.push('إزالة جميع الصور المضافة');
        } else if (op.id) {
          state.imageOverlays = (state.imageOverlays ?? []).filter((img) => img.id !== op.id);
          appliedSummaries.push('حذف صورة مضافة');
        }
        break;
      }
      case 'set_audio_fx_pro': {
        const p = op.patch;
        if (typeof p.declick === 'boolean') state.audio.declick = p.declick;
        if (typeof p.compressor === 'boolean') state.audio.compressor = p.compressor;
        if (typeof p.echo === 'boolean') state.audio.echo = p.echo;
        if (typeof p.highpass === 'number') state.audio.highpass = p.highpass > 0 ? clampNumber(p.highpass, 40, 2000, 120) : 0;
        if (typeof p.lowpass === 'number') state.audio.lowpass = p.lowpass > 0 ? clampNumber(p.lowpass, 800, 18000, 8000) : 0;
        if (p.voicePreset && p.voicePreset in VIDEO_VOICE_PRESET_LABELS) {
          state.audio.voicePreset = p.voicePreset;
        }
        const fxLabels: string[] = [];
        if (p.declick) fxLabels.push('إزالة الطقطقة');
        if (p.compressor) fxLabels.push('توازن ضغط الصوت');
        if (p.echo) fxLabels.push('صدى');
        if (p.highpass) fxLabels.push('عزل الهمهمة المنخفضة');
        if (p.lowpass) fxLabels.push('تصفية الصفير العالي');
        if (p.voicePreset && p.voicePreset !== 'none') fxLabels.push(VIDEO_VOICE_PRESET_LABELS[p.voicePreset]);
        appliedSummaries.push(fxLabels.length > 0 ? `تطبيق مؤثرات صوتية متقدمة: ${fxLabels.join('، ')}` : 'تحديث المؤثرات الصوتية المتقدمة');
        break;
      }
      case 'set_export_quality': {
        if (op.quality === 'high' || op.quality === 'balanced' || op.quality === 'small') {
          state.exportQuality = op.quality;
          const qLabel = op.quality === 'high' ? 'عالية (CRF 19)' : op.quality === 'small' ? 'مضغوطة حجم صغير (CRF 28)' : 'متوازنة (CRF 23)';
          appliedSummaries.push(`ضبط جودة التصدير إلى ${qLabel}`);
        }
        break;
      }
      case 'set_watermark': {
        state.effects.watermarkText = (op.text || '').trim().slice(0, 80);
        appliedSummaries.push(
          state.effects.watermarkText
            ? `إضافة علامة مائية "${state.effects.watermarkText}"`
            : 'إزالة العلامة المائية'
        );
        break;
      }
      case 'set_border': {
        const bw = Math.round(clampNumber(op.width ?? 0, 0, 40, 0));
        state.effects.borderWidth = bw;
        if (op.color && /^#[0-9a-f]{6}$/i.test(op.color)) {
          state.effects.borderColor = op.color;
        }
        appliedSummaries.push(bw > 0 ? `إضافة إطار خارجي (${bw}px)` : 'إزالة الإطار الخارجي');
        break;
      }
      case 'set_mirror_split': {
        state.effects.mirrorSplit = op.mode === 'left' || op.mode === 'right' ? op.mode : 'none';
        appliedSummaries.push(
          state.effects.mirrorSplit === 'none'
            ? 'إيقاف تأثير المرآة المزدوجة'
            : `تفعيل تأثير المرآة المزدوجة (${state.effects.mirrorSplit === 'left' ? 'يسار' : 'يمين'})`
        );
        break;
      }
      case 'reset_all': {
        state.filterPreset = 'none';
        state.color = { ...DEFAULT_COLOR_ADJUSTMENTS };
        state.effects = { ...DEFAULT_EFFECTS };
        state.textOverlays = [];
        state.subtitles = [];
        state.sfxEvents = [];
        state.audio = { ...DEFAULT_AUDIO_SETTINGS };
        state.extractAudioOnly = false;
        state.restoration = { ...DEFAULT_RESTORATION_SETTINGS };
        state.cropRect = null;
        state.privacyRegions = [];
        state.highlightBoxes = [];
        state.exportQuality = 'balanced';
        state.segments = state.segments.map((s) => ({ ...s, deleted: false }));
        appliedSummaries.push('إعادة ضبط جميع التعديلات إلى الأصل');
        break;
      }
    }
  }

  return { state, appliedSummaries };
}

function formatSrtTime(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalMs = Math.round(safe * 1000);
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const pad = (n: number, l = 2) => String(n).padStart(l, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms, 3)}`;
}

function formatAssTime(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalCs = Math.round(safe * 100);
  const cs = totalCs % 100;
  const totalSec = Math.floor(totalCs / 100);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${h}:${pad(m)}:${pad(s)}.${pad(cs)}`;
}

function hexToAssColor(hex: string, opacity = 1): string {
  const clean = /^#[0-9a-f]{6}$/i.test(hex) ? hex.slice(1) : 'ffffff';
  const r = clean.slice(0, 2);
  const g = clean.slice(2, 4);
  const b = clean.slice(4, 6);
  const alphaByte = Math.round((1 - clampNumber(opacity, 0, 1, 1)) * 255)
    .toString(16)
    .padStart(2, '0')
    .toUpperCase();
  return `&H${alphaByte}${b}${g}${r}`.toUpperCase();
}

function escapeAssText(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/\{/g, '(')
    .replace(/\}/g, ')')
    .replace(/\r?\n/g, '\\N');
}

function containsArabic(text: string): boolean {
  return /[\u0600-\u06FF]/.test(text);
}

export function buildSrtFromCues(cues: VideoSubtitleCue[]): string {
  return cues
    .slice()
    .sort((a, b) => a.startTime - b.startTime)
    .map((cue, idx) => `${idx + 1}\n${formatSrtTime(cue.startTime)} --> ${formatSrtTime(cue.endTime)}\n${cue.text}`)
    .join('\n\n');
}

export function parseSrtToCues(srt: string): VideoSubtitleCue[] {
  if (!srt.trim()) return [];
  const blocks = srt.replace(/\r\n/g, '\n').trim().split(/\n{2,}/);
  const cues: VideoSubtitleCue[] = [];
  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    const timeLineIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeLineIdx < 0) continue;
    const [startRaw, endRaw] = lines[timeLineIdx].split('-->').map((p) => p.trim());
    const startTime = parseTimecodeToSeconds(startRaw);
    const endTime = parseTimecodeToSeconds(endRaw);
    const text = lines.slice(timeLineIdx + 1).join('\n').trim();
    if (startTime !== null && endTime !== null && endTime > startTime && text) {
      cues.push({ id: nextEditorId('sub'), startTime, endTime, text });
    }
  }
  return cues;
}

/**
 * Generates an ASS subtitle script rendered via libass + fribidi + Noto Arabic fonts
 * so Arabic RTL text overlays & subtitles stay connected and properly shaped.
 */
export function buildAssSubtitleFile(
  overlays: VideoTextOverlay[],
  subtitles: VideoSubtitleCue[],
  width: number,
  height: number,
  watermarkText?: string
): string {
  const resX = Math.max(320, Math.round(width || 1280));
  const resY = Math.max(240, Math.round(height || 720));
  const scaleFactor = resY / 720;

  const fontMap: Record<'sans' | 'kufi' | 'naskh', string> = {
    sans: 'Noto Sans Arabic',
    kufi: 'Noto Kufi Arabic',
    naskh: 'Noto Naskh Arabic',
  };

  const lines: string[] = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${resX}`,
    `PlayResY: ${resY}`,
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: SubDefault,Noto Sans Arabic,${Math.round(38 * scaleFactor)},&H00FFFFFF,&H00FFFFFF,&H00111827,&H900F172A,-1,0,0,0,100,100,0,0,3,2,1,2,36,36,${Math.round(42 * scaleFactor)},1`,
    `Style: OverlayBase,Noto Sans Arabic,${Math.round(46 * scaleFactor)},&H00FFFFFF,&H00FFFFFF,&H00000000,&H800F172A,-1,0,0,0,100,100,0,0,1,2,2,5,24,24,24,1`,
    `Style: Watermark,Noto Sans Arabic,${Math.round(24 * scaleFactor)},&H66FFFFFF,&H66FFFFFF,&H88000000,&H00000000,-1,0,0,0,100,100,0,0,1,1,1,9,24,24,20,1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  const wm = (watermarkText || '').trim();
  if (wm) {
    const prefix = containsArabic(wm) ? '\u200F' : '';
    lines.push(
      `Dialogue: 3,0:00:00.00,9:59:59.00,Watermark,,0,0,0,,${prefix}${escapeAssText(wm)}`
    );
  }

  for (const cue of subtitles) {
    if (!cue.text.trim() || cue.endTime <= cue.startTime) continue;
    const prefix = containsArabic(cue.text) ? '\u200F' : '';
    lines.push(
      `Dialogue: 1,${formatAssTime(cue.startTime)},${formatAssTime(cue.endTime)},SubDefault,,0,0,0,,${prefix}${escapeAssText(cue.text.trim())}`
    );
  }

  for (const ov of overlays) {
    if (!ov.text.trim() || ov.endTime <= ov.startTime) continue;
    const px = Math.round((clampNumber(ov.x, 5, 95, 50) / 100) * resX);
    const py = Math.round((clampNumber(ov.y, 5, 95, 18) / 100) * resY);
    const fsize = Math.round(clampNumber(ov.fontSize, 18, 140, 52) * (resY / 1080));
    const fontName = fontMap[ov.fontFamily] || 'Noto Sans Arabic';
    const primary = hexToAssColor(ov.color, 1);
    const borderStyle = ov.backgroundOpacity > 0.05 ? 3 : 1;
    const outlineCol =
      ov.backgroundOpacity > 0.05
        ? hexToAssColor(ov.backgroundColor, ov.backgroundOpacity)
        : '&H00000000';
    const backCol = hexToAssColor(ov.backgroundColor, ov.backgroundOpacity);
    const outlineW = ov.backgroundOpacity > 0.05 ? Math.max(4, Math.round(8 * scaleFactor)) : ov.shadow ? 2 : 0;
    const shadW = ov.shadow && borderStyle === 1 ? 2 : 0;
    const fadeTag = ov.animation === 'fade' ? '\\fad(250,250)' : '';
    const boldTag = ov.bold ? '\\b1' : '\\b0';
    const prefix = containsArabic(ov.text) ? '\u200F' : '';
    const override = `{\\an5\\pos(${px},${py})\\fn${fontName}\\fs${fsize}${boldTag}\\1c${primary}\\3c${outlineCol}\\4c${backCol}\\bord${outlineW}\\shad${shadW}${fadeTag}}`;
    const style = borderStyle === 3 ? 'SubDefault' : 'OverlayBase';
    lines.push(
      `Dialogue: 2,${formatAssTime(ov.startTime)},${formatAssTime(ov.endTime)},${style},,0,0,0,,${override}${prefix}${escapeAssText(ov.text.trim())}`
    );
  }

  return lines.join('\n') + '\n';
}

function getFilterPresetExpressions(preset: VideoFilterPreset): string[] {
  switch (preset) {
    case 'grayscale':
      return ['hue=s=0'];
    case 'noir':
      return ['hue=s=0', 'eq=contrast=1.35:brightness=-0.06'];
    case 'sepia':
      return ['colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131'];
    case 'vintage':
      return ['eq=contrast=1.08:saturation=0.72:brightness=0.02', 'colorbalance=rs=.12:gs=.04:bs=-.12:rm=.08:bm=-.08'];
    case 'warm':
      return ['colorbalance=rs=.10:gs=.03:bs=-.08:rm=.06:bm=-.06', 'eq=saturation=1.1'];
    case 'cool':
      return ['colorbalance=rs=-.08:gs=.02:bs=.12:rm=-.05:bm=.08', 'eq=saturation=1.05'];
    case 'vivid':
      return ['eq=contrast=1.12:saturation=1.42'];
    case 'cinematic':
      return ['eq=contrast=1.18:saturation=0.9:brightness=-0.02', 'colorbalance=rs=-.04:gs=.01:bs=.08:rh=.10:gh=.03:bh=-.06'];
    case 'dramatic':
      return ['eq=contrast=1.32:saturation=0.78:brightness=-0.05'];
    case 'pastel':
      return ['eq=contrast=0.88:saturation=0.82:brightness=0.06:gamma=1.12'];
    case 'cyber':
      return ['eq=contrast=1.22:saturation=1.45', 'colorbalance=rs=.12:gs=-.05:bs=.18:rm=.06:bm=.12'];
    case 'fog':
      return [
        'boxblur=3:1',
        'eq=contrast=0.86:brightness=0.06:saturation=0.82',
        'colorbalance=rs=-.02:gs=.01:bs=.05:rh=.04:gh=.04:bh=.06',
      ];
    case 'dreamy':
      return [
        'boxblur=2:1',
        'eq=contrast=0.92:brightness=0.05:saturation=1.18:gamma=1.08',
        'colorbalance=rs=.06:gs=.02:bs=.08:rh=.10:gh=.04:bh=.10',
      ];
    case 'teal_orange':
      return [
        'eq=contrast=1.22:saturation=1.12',
        'colorbalance=rs=-.14:gs=.02:bs=.16:rm=-.02:gm=.02:bm=.04:rh=.18:gh=.05:bh=-.14',
      ];
    case 'sunset':
      return [
        'eq=contrast=1.10:saturation=1.28:brightness=0.02',
        'colorbalance=rs=.18:gs=.04:bs=-.12:rm=.16:gm=.03:bm=-.10:rh=.20:gh=.06:bh=-.15',
      ];
    case 'golden':
      return [
        'eq=contrast=1.06:saturation=1.22:brightness=0.04:gamma=1.05',
        'colorbalance=rs=.12:gs=.08:bs=-.14:rh=.14:gh=.09:bh=-.12',
      ];
    case 'night_vision':
      return [
        'hue=s=0',
        'eq=contrast=1.35:brightness=0.06:gamma=1.18',
        'colorchannelmixer=0:0:0:0:0.25:0.95:0.25:0:0:0:0:0',
      ];
    case 'thermal':
      return [
        'eq=contrast=1.55:saturation=2.1:brightness=-0.04',
        'hue=h=145',
      ];
    case 'none':
    default:
      return [];
  }
}

export function computeTargetDimensions(
  sourceWidth: number,
  sourceHeight: number,
  aspectRatio: VideoAspectRatio
): { width: number; height: number } {
  const sw = Math.max(2, Math.round(sourceWidth || 1280));
  const sh = Math.max(2, Math.round(sourceHeight || 720));
  const ensureEven = (n: number) => Math.max(2, Math.floor(n / 2) * 2);

  if (aspectRatio === 'original') {
    return { width: ensureEven(sw), height: ensureEven(sh) };
  }
  const map: Record<Exclude<VideoAspectRatio, 'original'>, [number, number]> = {
    '16:9': [1280, 720],
    '9:16': [720, 1280],
    '1:1': [1080, 1080],
    '4:5': [864, 1080],
    '4:3': [960, 720],
  };
  const [tw, th] = map[aspectRatio];
  return { width: ensureEven(tw), height: ensureEven(th) };
}

function hasVisualModifications(edit: VideoEditState): boolean {
  const c = edit.color;
  const e = edit.effects;
  const r = edit.restoration;
  const hasRest = Boolean(
    r &&
      (r.fastMotionFix !== 'off' ||
        r.stabilize > 0 ||
        r.denoise > 0 ||
        r.deblock > 0 ||
        r.deflicker ||
        r.deblur > 0 ||
        r.filmGrain > 0 ||
        Math.abs(r.lensK1) > 0.005 ||
        Math.abs(r.lensK2) > 0.005 ||
        r.targetFps > 0 ||
        r.smoothMotion ||
        Boolean(r.chromaKeyColor))
  );
  return (
    edit.filterPreset !== 'none' ||
    c.brightness !== 0 ||
    c.contrast !== 1 ||
    c.saturation !== 1 ||
    c.gamma !== 1 ||
    c.blur > 0 ||
    c.sharpen > 0 ||
    c.vignette > 0 ||
    c.invert ||
    c.flipH ||
    c.flipV ||
    c.rotate !== 0 ||
    Math.abs(c.temperature ?? 0) > 0.01 ||
    Math.abs(c.hue ?? 0) > 0.5 ||
    Math.abs(c.exposure ?? 0) > 0.01 ||
    Boolean(c.autoLevels) ||
    e.speed !== 1 ||
    e.reverse ||
    e.fadeIn > 0 ||
    e.fadeOut > 0 ||
    e.zoom > 1.01 ||
    e.pixelate > 0 ||
    e.letterbox ||
    (e.mirrorSplit && e.mirrorSplit !== 'none') ||
    Boolean(e.borderWidth && e.borderWidth > 0) ||
    Boolean(e.watermarkText && e.watermarkText.trim()) ||
    e.aspectRatio !== 'original' ||
    edit.textOverlays.length > 0 ||
    edit.subtitles.length > 0 ||
    hasRest ||
    Boolean(edit.cropRect) ||
    Boolean(edit.privacyRegions && edit.privacyRegions.length > 0) ||
    Boolean(edit.highlightBoxes && edit.highlightBoxes.length > 0) ||
    edit.exportQuality === 'high' ||
    edit.exportQuality === 'small'
  );
}

function hasAudioModifications(edit: VideoEditState): boolean {
  const a = edit.audio;
  return (
    a.volume !== 1 ||
    a.muted ||
    a.fadeIn > 0 ||
    a.fadeOut > 0 ||
    a.normalize ||
    a.denoise ||
    a.bass !== 0 ||
    a.treble !== 0 ||
    Boolean(a.declick) ||
    Boolean(a.compressor) ||
    Boolean(a.echo) ||
    Boolean(a.highpass && a.highpass > 0) ||
    Boolean(a.lowpass && a.lowpass > 0) ||
    Boolean(a.voicePreset && a.voicePreset !== 'none') ||
    edit.effects.speed !== 1 ||
    edit.effects.reverse ||
    edit.sfxEvents.length > 0 ||
    Boolean(edit.bgAudioTrack)
  );
}

/**
 * Determines whether a render can use ultra-fast lossless stream copy (-c copy),
 * which trims or cuts even 3+ hour videos in seconds instead of re-encoding.
 */
export function canUseFastStreamCopy(
  edit: VideoEditState,
  outputFormat: VideoOutputFormat,
  sourcesCount: number
): boolean {
  if (outputFormat !== 'mp4' || edit.extractAudioOnly) return false;
  if (sourcesCount > 1) return false;
  if ((edit.imageOverlays?.length ?? 0) > 0) return false;
  if (hasVisualModifications(edit) || hasAudioModifications(edit)) return false;
  const active = getActiveSegments(edit);
  // Single trimmed segment can always stream copy with -ss/-t -c copy
  return active.length === 1;
}

function buildAtempoChain(speed: number): string[] {
  const safe = clampNumber(speed, 0.25, 4, 1);
  if (Math.abs(safe - 1) < 0.01) return [];
  const filters: string[] = [];
  let rem = safe;
  while (rem < 0.5) {
    filters.push('atempo=0.5');
    rem /= 0.5;
  }
  while (rem > 2.0) {
    filters.push('atempo=2.0');
    rem /= 2.0;
  }
  filters.push(`atempo=${rem.toFixed(3)}`);
  return filters;
}

function buildSfxSynthExpr(type: VideoSfxType, duration: number): string {
  const d = Math.max(0.15, Math.min(4, duration));
  switch (type) {
    case 'pop':
      return `aevalsrc='0.55*sin(2*PI*(240+520*t/${d})*t)*exp(-14*t)':d=${d.toFixed(2)}:s=44100`;
    case 'chime':
      return `aevalsrc='0.35*(sin(2*PI*880*t)+0.5*sin(2*PI*1320*t))*exp(-4.5*t)':d=${d.toFixed(2)}:s=44100`;
    case 'whoosh':
      return `anoisesrc=d=${d.toFixed(2)}:c=pink:r=44100:a=0.45,bandpass=f=900:w=700,afade=t=in:st=0:d=${(d * 0.4).toFixed(2)},afade=t=out:st=${(d * 0.4).toFixed(2)}:d=${(d * 0.6).toFixed(2)}`;
    case 'boom':
      return `aevalsrc='0.7*sin(2*PI*(110-70*t/${d})*t)*exp(-3.5*t)':d=${d.toFixed(2)}:s=44100`;
    case 'beep':
      return `sine=frequency=1000:duration=${d.toFixed(2)},afade=t=out:st=${Math.max(0, d - 0.05).toFixed(2)}:d=0.05`;
    case 'riser':
      return `aevalsrc='0.4*sin(2*PI*(180+900*(t/${d})*(t/${d}))*t)*(t/${d})':d=${d.toFixed(2)}:s=44100`;
    case 'click':
      return `aevalsrc='0.6*sin(2*PI*1800*t)*exp(-65*t)':d=${Math.min(0.18, d).toFixed(2)}:s=44100`;
    case 'bell':
      return `aevalsrc='0.3*(sin(2*PI*587*t)+0.6*sin(2*PI*1174*t)+0.3*sin(2*PI*1761*t))*exp(-2.8*t)':d=${d.toFixed(2)}:s=44100`;
  }
}

export interface FfmpegRenderPlanOptions {
  inputPathsBySourceId: Record<string, string>;
  imageOverlayPathsById?: Record<string, string>;
  bgAudioPath?: string;
  assFilePath?: string;
  outputPath: string;
  outputFormat: VideoOutputFormat;
  forceReencode?: boolean;
  safeMode?: boolean;
  skipAudio?: boolean;
}

export interface FfmpegRenderPlan {
  args: string[];
  usedFastCopy: boolean;
  expectedDuration: number;
}

/**
 * Builds deterministic FFmpeg CLI arguments (array form — zero shell injection)
 * supporting 3+ hour fast stream-copy trims, multi-clip merging, filters, color grading,
 * visual effects, ASS RTL Arabic overlays/subtitles, audio FX, background music, and synthesized SFX.
 */
export function buildFfmpegRenderPlan(
  project: { sources: VideoSourceAsset[]; edit: VideoEditState },
  options: FfmpegRenderPlanOptions
): FfmpegRenderPlan {
  const { sources, edit } = project;
  const active = getActiveSegments(edit);
  if (active.length === 0) {
    throw new Error('لا توجد مقاطع نشطة للتصدير');
  }

  const effectiveFormat: VideoOutputFormat = edit.extractAudioOnly ? 'mp3' : options.outputFormat;
  const primarySource = sources.find((s) => s.id === active[0].sourceId) ?? sources[0];
  const expectedDuration = Math.max(0.1, getEditedDurationSeconds(edit));
  const useFastCopy =
    !options.forceReencode &&
    !options.safeMode &&
    !options.skipAudio &&
    canUseFastStreamCopy(edit, effectiveFormat, sources.length);

  if (useFastCopy) {
    const seg = active[0];
    const inputPath = options.inputPathsBySourceId[seg.sourceId];
    if (!inputPath) throw new Error('ملف الفيديو الأصلي غير موجود');
    const segDuration = Math.max(0.1, seg.endTime - seg.startTime);
    const args = [
      '-y',
      '-hide_banner',
      '-nostats',
      '-progress',
      'pipe:1',
      '-fflags',
      '+genpts',
      '-err_detect',
      'ignore_err',
      '-ss',
      seg.startTime.toFixed(3),
      '-i',
      inputPath,
      '-t',
      segDuration.toFixed(3),
      '-c',
      'copy',
      '-movflags',
      '+faststart',
      '-avoid_negative_ts',
      'make_zero',
      options.outputPath,
    ];
    return { args, usedFastCopy: true, expectedDuration: segDuration };
  }

  const safeMode = Boolean(options.safeMode);
  const skipAudio = Boolean(options.skipAudio);

  // Full filter_complex pipeline
  const args: string[] = [
    '-y',
    '-hide_banner',
    '-nostats',
    '-progress',
    'pipe:1',
    '-fflags',
    '+genpts',
    '-err_detect',
    'ignore_err',
  ];

  // Fast input-level seek for single trimmed segment when no time-anchored overlays/FX depend on original timestamps
  const hasTimeAnchoredItems =
    edit.textOverlays.length > 0 ||
    edit.subtitles.length > 0 ||
    edit.sfxEvents.length > 0 ||
    (edit.imageOverlays?.length ?? 0) > 0 ||
    (edit.privacyRegions?.length ?? 0) > 0 ||
    (edit.highlightBoxes?.length ?? 0) > 0 ||
    Boolean(edit.effects.reverse);
  const canInputSeekSingle =
    active.length === 1 && active[0].startTime > 0.5 && !hasTimeAnchoredItems;

  const sourceInputIndex = new Map<string, number>();
  let nextInputIdx = 0;

  for (const seg of active) {
    if (!sourceInputIndex.has(seg.sourceId)) {
      const p = options.inputPathsBySourceId[seg.sourceId];
      if (!p) throw new Error(`ملف المصدر غير موجود: ${seg.sourceLabel}`);
      if (canInputSeekSingle) {
        const segDur = Math.max(0.1, seg.endTime - seg.startTime);
        args.push('-ss', seg.startTime.toFixed(3), '-t', segDur.toFixed(3));
      }
      args.push('-i', p);
      sourceInputIndex.set(seg.sourceId, nextInputIdx++);
    }
  }

  let bgInputIdx: number | null = null;
  if (edit.bgAudioTrack && options.bgAudioPath && !skipAudio) {
    if (edit.bgAudioTrack.loop) {
      args.push('-stream_loop', '-1');
    }
    args.push('-i', options.bgAudioPath);
    bgInputIdx = nextInputIdx++;
  }

  const imageOverlayInputIndices: Array<{ img: VideoImageOverlay; inputIdx: number }> = [];
  if (effectiveFormat !== 'mp3' && options.imageOverlayPathsById) {
    for (const img of edit.imageOverlays ?? []) {
      const p = options.imageOverlayPathsById[img.id];
      if (!p) continue;
      args.push('-i', p);
      imageOverlayInputIndices.push({ img, inputIdx: nextInputIdx++ });
    }
  }

  const targetDims = computeTargetDimensions(
    primarySource?.width || 1280,
    primarySource?.height || 720,
    edit.effects.aspectRatio
  );
  // In safeMode, gently cap extreme vertical/4K dimensions to avoid OOM on long videos
  let w = targetDims.width;
  let h = targetDims.height;
  if (safeMode && Math.max(w, h) > 1280) {
    const scale = 1280 / Math.max(w, h);
    w = Math.max(2, Math.floor((w * scale) / 2) * 2);
    h = Math.max(2, Math.floor((h * scale) / 2) * 2);
  }

  const filterParts: string[] = [];
  const concatInputs: string[] = [];

  for (let i = 0; i < active.length; i++) {
    const seg = active[i];
    const inIdx = sourceInputIndex.get(seg.sourceId) as number;
    const srcMeta = sources.find((s) => s.id === seg.sourceId);
    const hasSrcAudio = !skipAudio && (srcMeta ? srcMeta.hasAudio : true);
    const segDur = Math.max(0.05, seg.endTime - seg.startTime);

    if (effectiveFormat !== 'mp3') {
      if (canInputSeekSingle) {
        filterParts.push(
          `[${inIdx}:v]setpts=PTS-STARTPTS,scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:black,setsar=1[vseg${i}]`
        );
      } else {
        filterParts.push(
          `[${inIdx}:v]trim=start=${seg.startTime.toFixed(3)}:end=${seg.endTime.toFixed(3)},setpts=PTS-STARTPTS,scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:black,setsar=1[vseg${i}]`
        );
      }
      concatInputs.push(`[vseg${i}]`);
    }

    if (hasSrcAudio) {
      if (canInputSeekSingle) {
        filterParts.push(`[${inIdx}:a]asetpts=PTS-STARTPTS,aresample=44100[aseg${i}]`);
      } else {
        filterParts.push(
          `[${inIdx}:a]atrim=start=${seg.startTime.toFixed(3)}:end=${seg.endTime.toFixed(3)},asetpts=PTS-STARTPTS,aresample=44100[aseg${i}]`
        );
      }
    } else {
      filterParts.push(
        `anullsrc=channel_layout=stereo:sample_rate=44100:d=${segDur.toFixed(3)}[aseg${i}]`
      );
    }
    concatInputs.push(`[aseg${i}]`);
  }

  let videoOutLabel = '';
  let audioOutLabel = '';

  if (effectiveFormat === 'mp3') {
    filterParts.push(`${concatInputs.join('')}concat=n=${active.length}:v=0:a=1[acat]`);
    audioOutLabel = 'acat';
  } else if (active.length === 1) {
    videoOutLabel = 'vseg0';
    audioOutLabel = 'aseg0';
  } else {
    filterParts.push(`${concatInputs.join('')}concat=n=${active.length}:v=1:a=1[vcat][acat]`);
    videoOutLabel = 'vcat';
    audioOutLabel = 'acat';
  }

  // Video filter chain
  if (effectiveFormat !== 'mp3') {
    const vFilters: string[] = [];
    const r = edit.restoration;

    // 1. Restoration & fast-scroll distortion repair (run BEFORE styling/overlays)
    // Skip OOM/slow temporal filters when retrying in safeMode or on very long clips
    if (!safeMode) {
      if (r?.fastMotionFix === 'light') {
        vFilters.push('deblock=filter=weak:block=4', 'hqdn3d=1.2:1.0:2.5:2.0', 'cas=0.25');
      } else if (r?.fastMotionFix === 'balanced') {
        vFilters.push(
          'deblock=filter=strong:block=4',
          'hqdn3d=2.0:1.6:4.0:3.2',
          ...(expectedDuration <= 240 ? ['deflicker=mode=pm:size=7', 'deshake=edge=mirror'] : []),
          'cas=0.45'
        );
      } else if (r?.fastMotionFix === 'strong') {
        vFilters.push(
          'deblock=filter=strong:block=4',
          ...(expectedDuration <= 180 ? ['atadenoise=0a=0.04:0b=0.06:1a=0.04:1b=0.06'] : []),
          'hqdn3d=3.0:2.4:5.5:4.5',
          ...(expectedDuration <= 180 ? ['deflicker=mode=pm:size=9', 'deshake=edge=mirror'] : []),
          'cas=0.65',
          'unsharp=5:5:0.75:5:5:0.0',
          ...(expectedDuration <= 120 ? ["tmix=frames=3:weights='1 2 1'"] : [])
        );
      }
    }

    if (!safeMode && r && r.deblock > 0 && r.fastMotionFix === 'off') {
      const alpha = (0.04 + r.deblock * 0.12).toFixed(3);
      vFilters.push(`deblock=filter=strong:block=4:alpha=${alpha}`, 'gradfun=strength=1.2');
    }
    if (!safeMode && r && r.denoise > 0 && r.fastMotionFix === 'off') {
      const l = (r.denoise * 4.0).toFixed(2);
      const cVal = (r.denoise * 3.0).toFixed(2);
      const lt = (r.denoise * 6.0).toFixed(2);
      vFilters.push(`hqdn3d=${l}:${cVal}:${lt}:${(r.denoise * 4.5).toFixed(2)}`);
    }
    if (!safeMode && expectedDuration <= 240 && r && r.deflicker && r.fastMotionFix !== 'balanced' && r.fastMotionFix !== 'strong') {
      vFilters.push('deflicker=mode=pm:size=7');
    }
    if (!safeMode && expectedDuration <= 240 && r && r.stabilize > 0 && r.fastMotionFix !== 'balanced' && r.fastMotionFix !== 'strong') {
      const rx = Math.max(8, Math.min(64, Math.round(16 + r.stabilize * 48)));
      vFilters.push(`deshake=rx=${rx}:ry=${rx}:edge=mirror`);
    }
    if (r && (Math.abs(r.lensK1) > 0.005 || Math.abs(r.lensK2) > 0.005)) {
      vFilters.push(`lenscorrection=k1=${r.lensK1.toFixed(3)}:k2=${r.lensK2.toFixed(3)}`);
    }
    if (r && r.deblur > 0 && r.fastMotionFix !== 'strong') {
      const casAmt = clampNumber(r.deblur * 0.85, 0.05, 1, 0.5).toFixed(2);
      const sharpAmt = clampNumber(r.deblur * 1.1, 0.1, 2.0, 0.6).toFixed(2);
      vFilters.push(`cas=${casAmt}`, `unsharp=5:5:${sharpAmt}:5:5:0.0`);
    }

    // 2. Manual / auto crop rect
    if (edit.cropRect) {
      const cw = Math.max(16, Math.floor(((edit.cropRect.width / 100) * w) / 2) * 2);
      const ch = Math.max(16, Math.floor(((edit.cropRect.height / 100) * h) / 2) * 2);
      const cx = Math.max(0, Math.min(w - cw, Math.floor(((edit.cropRect.x / 100) * w) / 2) * 2));
      const cy = Math.max(0, Math.min(h - ch, Math.floor(((edit.cropRect.y / 100) * h) / 2) * 2));
      vFilters.push(`crop=${cw}:${ch}:${cx}:${cy}`, `scale=${w}:${h}`);
    }

    // 3. Filters, color grading, and styling
    vFilters.push(...getFilterPresetExpressions(edit.filterPreset));

    const c = edit.color;
    if (c.brightness !== 0 || c.contrast !== 1 || c.saturation !== 1 || c.gamma !== 1) {
      vFilters.push(
        `eq=brightness=${c.brightness.toFixed(3)}:contrast=${c.contrast.toFixed(3)}:saturation=${c.saturation.toFixed(3)}:gamma=${c.gamma.toFixed(3)}`
      );
    }
    if (typeof c.exposure === 'number' && Math.abs(c.exposure) > 0.01) {
      const ev = clampNumber(c.exposure, -2, 2, 0).toFixed(2);
      vFilters.push(`eq=brightness=${(Number(ev) * 0.18).toFixed(3)}:gamma=${Math.max(0.5, Math.min(2, 1 + Number(ev) * 0.25)).toFixed(2)}`);
    }
    if (typeof c.temperature === 'number' && Math.abs(c.temperature) > 0.01) {
      const t = clampNumber(c.temperature, -1, 1, 0);
      const rs = (t * 0.16).toFixed(3);
      const bs = (-t * 0.16).toFixed(3);
      vFilters.push(`colorbalance=rs=${rs}:bs=${bs}:rm=${rs}:bm=${bs}`);
    }
    if (typeof c.hue === 'number' && Math.abs(c.hue) > 0.5) {
      vFilters.push(`hue=h=${clampNumber(c.hue, -180, 180, 0).toFixed(1)}`);
    }
    if (c.autoLevels && !safeMode) {
      vFilters.push('normalize=blackpt=black:whitept=white:smoothing=10:independence=0.5');
    }
    if (c.blur > 0) {
      const luma = Math.max(1, Math.round(c.blur));
      vFilters.push(`boxblur=${luma}:1`);
    }
    if (c.sharpen > 0) {
      const amount = clampNumber(c.sharpen, 0, 3, 0).toFixed(2);
      vFilters.push(`unsharp=5:5:${amount}:5:5:0.0`);
    }
    if (c.vignette > 0) {
      const angle = (Math.PI / 5) * clampNumber(c.vignette, 0.1, 1, 0.5);
      vFilters.push(`vignette=${angle.toFixed(3)}`);
    }
    if (r && r.filmGrain > 0 && !safeMode) {
      const grainStr = Math.max(2, Math.min(35, Math.round(r.filmGrain * 28)));
      vFilters.push(`noise=alls=${grainStr}:allf=t+u`);
    }
    if (c.invert) vFilters.push('negate');
    if (c.flipH) vFilters.push('hflip');
    if (c.flipV) vFilters.push('vflip');
    if (c.rotate === 90) vFilters.push('transpose=1');
    if (c.rotate === 180) vFilters.push('transpose=2,transpose=2');
    if (c.rotate === 270) vFilters.push('transpose=2');

    const e = edit.effects;
    if (e.pixelate > 0) {
      const factor = Math.max(2, Math.round(e.pixelate));
      const pw = Math.max(16, Math.round(w / factor));
      const ph = Math.max(16, Math.round(h / factor));
      vFilters.push(`scale=${pw}:${ph}:flags=neighbor,scale=${w}:${h}:flags=neighbor`);
    }
    if (e.zoom > 1.01) {
      const z = clampNumber(e.zoom, 1, 2.2, 1);
      const cw = Math.max(2, Math.floor(w / z / 2) * 2);
      const ch = Math.max(2, Math.floor(h / z / 2) * 2);
      vFilters.push(`crop=${cw}:${ch}:(iw-${cw})/2:(ih-${ch})/2,scale=${w}:${h}`);
    }
    if (e.letterbox) {
      const barH = Math.round(h * 0.1);
      vFilters.push(`drawbox=x=0:y=0:w=iw:h=${barH}:color=black:t=fill`);
      vFilters.push(`drawbox=x=0:y=ih-${barH}:w=iw:h=${barH}:color=black:t=fill`);
    }
    if (e.borderWidth && e.borderWidth > 0) {
      const bw = Math.min(40, Math.max(1, Math.round(e.borderWidth)));
      const bCol = /^#[0-9a-f]{6}$/i.test(e.borderColor || '') ? e.borderColor : '#ffffff';
      vFilters.push(`drawbox=x=0:y=0:w=iw:h=ih:color=${bCol}:t=${bw}`);
    }
    // FFmpeg `reverse` buffers every decoded frame in RAM -> skip on very long clips or safeMode to prevent OOM
    if (e.reverse && !safeMode && expectedDuration <= 90) {
      vFilters.push('reverse');
    }
    if (Math.abs(e.speed - 1) >= 0.01) {
      const spd = clampNumber(e.speed, 0.25, 4, 1);
      vFilters.push(`setpts=${(1 / spd).toFixed(4)}*PTS`);
    }
    if (r && r.targetFps > 0) {
      if (r.smoothMotion) {
        vFilters.push(`framerate=fps=${r.targetFps}:interp_start=0:interp_end=255:scene=100`);
      } else {
        vFilters.push(`fps=${r.targetFps}`);
      }
    }

    // 4. Single-stream privacy regions (delogo / blackout) and highlight boxes
    const privacyRegions = edit.privacyRegions ?? [];
    const overlayPrivacyRegions: VideoPrivacyRegion[] = [];
    for (const reg of privacyRegions) {
      const enableExpr =
        reg.startTime !== undefined && reg.endTime !== undefined && reg.endTime > reg.startTime
          ? `:enable='between(t,${reg.startTime.toFixed(2)},${reg.endTime.toFixed(2)})'`
          : '';
      if (reg.mode === 'delogo') {
        const dx = Math.max(1, Math.min(w - 4, Math.round((reg.x / 100) * w)));
        const dy = Math.max(1, Math.min(h - 4, Math.round((reg.y / 100) * h)));
        const dw = Math.max(2, Math.min(w - dx - 1, Math.round((reg.width / 100) * w)));
        const dh = Math.max(2, Math.min(h - dy - 1, Math.round((reg.height / 100) * h)));
        vFilters.push(`delogo=x=${dx}:y=${dy}:w=${dw}:h=${dh}${enableExpr}`);
      } else if (reg.mode === 'blackout') {
        const bx = Math.max(0, Math.min(w - 2, Math.round((reg.x / 100) * w)));
        const by = Math.max(0, Math.min(h - 2, Math.round((reg.y / 100) * h)));
        const bw = Math.max(2, Math.min(w - bx, Math.round((reg.width / 100) * w)));
        const bh = Math.max(2, Math.min(h - by, Math.round((reg.height / 100) * h)));
        vFilters.push(`drawbox=x=${bx}:y=${by}:w=${bw}:h=${bh}:color=black:t=fill${enableExpr}`);
      } else {
        overlayPrivacyRegions.push(reg);
      }
    }

    for (const box of edit.highlightBoxes ?? []) {
      const bx = Math.max(0, Math.min(w - 2, Math.round((box.x / 100) * w)));
      const by = Math.max(0, Math.min(h - 2, Math.round((box.y / 100) * h)));
      const bw = Math.max(2, Math.min(w - bx, Math.round((box.width / 100) * w)));
      const bh = Math.max(2, Math.min(h - by, Math.round((box.height / 100) * h)));
      const col = `${box.color}@${clampNumber(box.opacity, 0.1, 1, 0.6).toFixed(2)}`;
      const thick = box.thickness === 'fill' ? 'fill' : String(Math.max(1, Math.round(box.thickness)));
      const enableExpr =
        box.startTime !== undefined && box.endTime !== undefined && box.endTime > box.startTime
          ? `:enable='between(t,${box.startTime.toFixed(2)},${box.endTime.toFixed(2)})'`
          : '';
      vFilters.push(`drawbox=x=${bx}:y=${by}:w=${bw}:h=${bh}:color=${col}:t=${thick}${enableExpr}`);
    }

    if (vFilters.length > 0) {
      filterParts.push(`[${videoOutLabel}]${vFilters.join(',')}[vpre]`);
      videoOutLabel = 'vpre';
    }

    // 5. Split/overlay privacy blur & pixelate regions cleanly
    for (let i = 0; i < overlayPrivacyRegions.length; i++) {
      const reg = overlayPrivacyRegions[i];
      const rx = Math.max(0, Math.min(w - 8, Math.floor(((reg.x / 100) * w) / 2) * 2));
      const ry = Math.max(0, Math.min(h - 8, Math.floor(((reg.y / 100) * h) / 2) * 2));
      const rw = Math.max(8, Math.min(w - rx, Math.floor(((reg.width / 100) * w) / 2) * 2));
      const rh = Math.max(8, Math.min(h - ry, Math.floor(((reg.height / 100) * h) / 2) * 2));
      const enableExpr =
        reg.startTime !== undefined && reg.endTime !== undefined && reg.endTime > reg.startTime
          ? `:enable='between(t,${reg.startTime.toFixed(2)},${reg.endTime.toFixed(2)})'`
          : '';
      const reqBlur = Math.max(2, Math.round(reg.strength * 14));
      const maxLuma = Math.max(1, Math.floor(Math.min(rw, rh) / 2) - 1);
      const maxChroma = Math.max(1, Math.floor(Math.min(rw, rh) / 4) - 1);
      const lumaR = Math.min(reqBlur, maxLuma);
      const chromaR = Math.min(reqBlur, maxChroma);
      const effectExpr =
        reg.mode === 'pixelate'
          ? `scale=${Math.max(2, Math.round(rw / Math.max(4, Math.round(reg.strength * 14))))}:${Math.max(2, Math.round(rh / Math.max(4, Math.round(reg.strength * 14))))}:flags=neighbor,scale=${rw}:${rh}:flags=neighbor`
          : `boxblur=luma_radius=${lumaR}:luma_power=2:chroma_radius=${chromaR}:chroma_power=1`;
      filterParts.push(`[${videoOutLabel}]split[pbase${i}][ptmp${i}]`);
      filterParts.push(`[ptmp${i}]crop=${rw}:${rh}:${rx}:${ry},${effectExpr}[peff${i}]`);
      filterParts.push(`[pbase${i}][peff${i}]overlay=${rx}:${ry}${enableExpr}[pout${i}]`);
      videoOutLabel = `pout${i}`;
    }

    // 5b. External imported image overlays (logos, stickers, pictures)
    for (let i = 0; i < imageOverlayInputIndices.length; i++) {
      const { img, inputIdx } = imageOverlayInputIndices[i];
      const ow = Math.max(16, Math.min(w, Math.round((clampNumber(img.widthPct, 5, 100, 28) / 100) * w)));
      const ox = Math.max(0, Math.min(w - 4, Math.round((clampNumber(img.x, 0, 100, 50) / 100) * w - ow / 2)));
      const oy = Math.max(0, Math.min(h - 4, Math.round((clampNumber(img.y, 0, 100, 50) / 100) * h)));
      const opacity = clampNumber(img.opacity, 0.1, 1, 1);
      const enableExpr =
        img.startTime !== undefined && img.endTime !== undefined && img.endTime > img.startTime
          ? `:enable='between(t,${img.startTime.toFixed(2)},${img.endTime.toFixed(2)})'`
          : '';
      const alphaExpr = opacity < 0.99 ? `,format=rgba,colorchannelmixer=aa=${opacity.toFixed(2)}` : '';
      filterParts.push(`[${inputIdx}:v]scale=${ow}:-1${alphaExpr}[imgov${i}]`);
      filterParts.push(`[${videoOutLabel}][imgov${i}]overlay=${ox}:${oy}${enableExpr}[vimg${i}]`);
      videoOutLabel = `vimg${i}`;
    }

    // 6. Optional Chroma Key background replacement
    if (r && r.chromaKeyColor && /^#[0-9a-f]{6}$/i.test(r.chromaKeyColor)) {
      const ckHex = '0x' + r.chromaKeyColor.slice(1).toLowerCase();
      const sim = clampNumber(r.chromaKeySimilarity, 0.05, 0.6, 0.25).toFixed(2);
      const blend = clampNumber(r.chromaKeyBlend, 0, 0.3, 0.08).toFixed(2);
      const bgHex = /^#[0-9a-f]{6}$/i.test(r.chromaKeyBgColor) ? r.chromaKeyBgColor : '#0f172a';
      const bgFps = r.targetFps > 0 ? r.targetFps : Math.max(15, Math.min(60, Math.round(primarySource?.fps || 30)));
      filterParts.push(`[${videoOutLabel}]colorkey=${ckHex}:${sim}:${blend}[vckfg]`);
      filterParts.push(`color=c=${bgHex}:s=${w}x${h}:d=${(expectedDuration + 2).toFixed(2)}:r=${bgFps}[vckbg]`);
      filterParts.push(`[vckbg][vckfg]overlay=0:0:shortest=1:format=auto[vckout]`);
      videoOutLabel = 'vckout';
    }

    // 6b. Optional mirror split (kaleidoscope symmetry)
    if (e.mirrorSplit === 'left' || e.mirrorSplit === 'right') {
      const halfW = Math.max(2, Math.floor(w / 2 / 2) * 2);
      const cropX = e.mirrorSplit === 'left' ? 0 : halfW;
      const overlayX = e.mirrorSplit === 'left' ? halfW : 0;
      filterParts.push(`[${videoOutLabel}]split[msbase][mstmp]`);
      filterParts.push(`[mstmp]crop=${halfW}:${h}:${cropX}:0,hflip[msflip]`);
      filterParts.push(`[msbase][msflip]overlay=${overlayX}:0[msout]`);
      videoOutLabel = 'msout';
    }

    // 7. Final fades, ASS Arabic overlays/subtitles, and pixel format
    const fadeColHex = /^#[0-9a-f]{6}$/i.test(e.fadeColor || '') ? (e.fadeColor as string) : '#000000';
    const postFilters: string[] = [];
    if (e.fadeIn > 0) {
      postFilters.push(`fade=t=in:st=0:d=${Math.min(expectedDuration / 2, e.fadeIn).toFixed(2)}:color=${fadeColHex}`);
    }
    if (e.fadeOut > 0) {
      const d = Math.min(expectedDuration / 2, e.fadeOut);
      const st = Math.max(0, expectedDuration - d);
      postFilters.push(`fade=t=out:st=${st.toFixed(2)}:d=${d.toFixed(2)}:color=${fadeColHex}`);
    }
    if (options.assFilePath && (edit.textOverlays.length > 0 || edit.subtitles.length > 0 || (e.watermarkText && e.watermarkText.trim()))) {
      const escapedPath = options.assFilePath.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
      postFilters.push(`ass='${escapedPath}'`);
    }
    postFilters.push('format=yuv420p');

    filterParts.push(`[${videoOutLabel}]${postFilters.join(',')}[vfinal]`);
    videoOutLabel = 'vfinal';
  }

  // Audio filter chain
  const aFilters: string[] = [];
  if (edit.effects.reverse && !safeMode && expectedDuration <= 90) {
    aFilters.push('areverse');
  }
  aFilters.push(...buildAtempoChain(edit.effects.speed));
  if (edit.audio.declick && !safeMode) {
    aFilters.push('adeclick');
  }
  if (edit.audio.denoise && !safeMode) {
    aFilters.push('afftdn=nf=-25');
  }
  if (edit.audio.highpass && edit.audio.highpass > 0) {
    aFilters.push(`highpass=f=${Math.round(clampNumber(edit.audio.highpass, 40, 2000, 120))}`);
  }
  if (edit.audio.lowpass && edit.audio.lowpass > 0) {
    aFilters.push(`lowpass=f=${Math.round(clampNumber(edit.audio.lowpass, 800, 18000, 8000))}`);
  }
  if (edit.audio.voicePreset === 'deep') {
    aFilters.push('asetrate=44100*0.80,aresample=44100,atempo=1.25');
  } else if (edit.audio.voicePreset === 'chipmunk') {
    aFilters.push('asetrate=44100*1.30,aresample=44100,atempo=0.769');
  } else if (edit.audio.voicePreset === 'telephone') {
    aFilters.push('highpass=f=350,lowpass=f=3200,acompressor=threshold=-20dB:ratio=4');
  } else if (edit.audio.voicePreset === 'radio') {
    aFilters.push('highpass=f=220,lowpass=f=4500,acompressor=threshold=-18dB:ratio=6,volume=1.15');
  } else if (edit.audio.voicePreset === 'robot') {
    aFilters.push('flanger=delay=8:depth=4:speed=6,highpass=f=180');
  }
  if (edit.audio.bass !== 0) {
    aFilters.push(`bass=g=${clampNumber(edit.audio.bass, -12, 12, 0).toFixed(1)}`);
  }
  if (edit.audio.treble !== 0) {
    aFilters.push(`treble=g=${clampNumber(edit.audio.treble, -12, 12, 0).toFixed(1)}`);
  }
  if (edit.audio.compressor && !safeMode) {
    aFilters.push('acompressor=threshold=-18dB:ratio=3:attack=20:release=250');
  }
  if (edit.audio.echo && !safeMode) {
    aFilters.push('aecho=0.8:0.88:180:0.35');
  }
  if (edit.audio.normalize && !safeMode) {
    aFilters.push('loudnorm=I=-16:TP=-1.5:LRA=11');
  }
  const baseVol = edit.audio.muted ? 0 : clampNumber(edit.audio.volume, 0, 3, 1);
  if (baseVol !== 1) {
    aFilters.push(`volume=${baseVol.toFixed(3)}`);
  }
  if (edit.audio.fadeIn > 0) {
    aFilters.push(`afade=t=in:st=0:d=${Math.min(expectedDuration / 2, edit.audio.fadeIn).toFixed(2)}`);
  }
  if (edit.audio.fadeOut > 0) {
    const d = Math.min(expectedDuration / 2, edit.audio.fadeOut);
    const st = Math.max(0, expectedDuration - d);
    aFilters.push(`afade=t=out:st=${st.toFixed(2)}:d=${d.toFixed(2)}`);
  }

  const mixInputs: string[] = [];
  if (aFilters.length > 0) {
    filterParts.push(`[${audioOutLabel}]${aFilters.join(',')}[amain]`);
    mixInputs.push('[amain]');
  } else {
    mixInputs.push(`[${audioOutLabel}]`);
  }

  // Optional background music track
  if (bgInputIdx !== null && edit.bgAudioTrack) {
    const bgVol = clampNumber(edit.bgAudioTrack.volume, 0, 2, 0.35);
    const bgDelayMs = Math.max(0, Math.round((edit.bgAudioTrack.startTime || 0) * 1000));
    const bgChain = [
      'aresample=44100',
      `volume=${bgVol.toFixed(3)}`,
      bgDelayMs > 0 ? `adelay=${bgDelayMs}|${bgDelayMs}` : '',
      `atrim=0:${expectedDuration.toFixed(3)}`,
    ]
      .filter(Boolean)
      .join(',');
    filterParts.push(`[${bgInputIdx}:a]${bgChain}[abg]`);
    mixInputs.push('[abg]');
  }

  // Synthesized SFX events
  for (let i = 0; i < edit.sfxEvents.length; i++) {
    const sfx = edit.sfxEvents[i];
    const delayMs = Math.max(0, Math.round(sfx.startTime * 1000));
    const sfxVol = clampNumber(sfx.volume, 0.05, 2, 0.7);
    const synth = buildSfxSynthExpr(sfx.type, sfx.duration);
    filterParts.push(`${synth},volume=${sfxVol.toFixed(2)},adelay=${delayMs}|${delayMs},aformat=channel_layouts=stereo:sample_rates=44100[asfx${i}]`);
    mixInputs.push(`[asfx${i}]`);
  }

  if (mixInputs.length > 1) {
    filterParts.push(
      `${mixInputs.join('')}amix=inputs=${mixInputs.length}:duration=first:dropout_transition=0:normalize=0[afinal]`
    );
    audioOutLabel = 'afinal';
  } else {
    audioOutLabel = mixInputs[0].replace(/^\[|\]$/g, '');
  }

  args.push('-filter_complex', filterParts.join(';'));

  if (effectiveFormat === 'mp3') {
    args.push('-map', `[${audioOutLabel}]`, '-vn', '-c:a', 'libmp3lame', '-q:a', '2', '-threads', '2', '-max_muxing_queue_size', '2048', options.outputPath);
  } else if (effectiveFormat === 'webm') {
    args.push(
      '-map',
      `[${videoOutLabel}]`,
      '-map',
      `[${audioOutLabel}]`,
      '-c:v',
      'libvpx-vp9',
      '-deadline',
      'realtime',
      '-cpu-used',
      '6',
      '-crf',
      safeMode ? '36' : '32',
      '-b:v',
      '0',
      '-threads',
      '2',
      '-c:a',
      'libopus',
      '-b:a',
      '128k',
      '-max_muxing_queue_size',
      '2048',
      options.outputPath
    );
  } else {
    const crf =
      safeMode ? '26' : edit.exportQuality === 'high' ? '19' : edit.exportQuality === 'small' ? '28' : '23';
    args.push(
      '-map',
      `[${videoOutLabel}]`,
      '-map',
      `[${audioOutLabel}]`,
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-threads',
      '2',
      '-pix_fmt',
      'yuv420p',
      '-crf',
      crf,
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-max_muxing_queue_size',
      '2048',
      '-movflags',
      '+faststart',
      options.outputPath
    );
  }

  return { args, usedFastCopy: false, expectedDuration };
}

export function buildCssFilterPreview(edit: VideoEditState): string {
  const parts: string[] = [];
  const presetMap: Record<VideoFilterPreset, string> = {
    none: '',
    grayscale: 'grayscale(1)',
    noir: 'grayscale(1) contrast(1.35) brightness(0.92)',
    sepia: 'sepia(0.85)',
    vintage: 'sepia(0.35) contrast(1.08) saturate(0.75)',
    warm: 'sepia(0.2) saturate(1.18) brightness(1.03)',
    cool: 'hue-rotate(15deg) saturate(1.05) brightness(0.98)',
    vivid: 'contrast(1.12) saturate(1.42)',
    cinematic: 'contrast(1.18) saturate(0.9) brightness(0.96)',
    dramatic: 'contrast(1.32) saturate(0.78) brightness(0.92)',
    pastel: 'contrast(0.88) saturate(0.82) brightness(1.08)',
    cyber: 'contrast(1.22) saturate(1.45) hue-rotate(-12deg)',
    fog: 'blur(2px) contrast(0.86) brightness(1.06) saturate(0.82)',
    dreamy: 'blur(1.2px) contrast(0.92) brightness(1.06) saturate(1.18)',
    teal_orange: 'contrast(1.22) saturate(1.15) hue-rotate(-6deg)',
    sunset: 'sepia(0.35) saturate(1.38) contrast(1.1) hue-rotate(-10deg)',
    golden: 'sepia(0.28) saturate(1.25) brightness(1.05)',
    night_vision: 'grayscale(1) sepia(1) hue-rotate(68deg) saturate(2.5) contrast(1.35)',
    thermal: 'contrast(1.55) saturate(2.2) hue-rotate(145deg)',
  };
  if (presetMap[edit.filterPreset]) parts.push(presetMap[edit.filterPreset]);

  const c = edit.color;
  const effBright = 1 + c.brightness * 0.8 + (c.exposure ?? 0) * 0.18;
  if (Math.abs(effBright - 1) > 0.01) parts.push(`brightness(${Math.max(0.1, effBright).toFixed(2)})`);
  if (c.contrast !== 1) parts.push(`contrast(${c.contrast.toFixed(2)})`);
  if (c.saturation !== 1) parts.push(`saturate(${c.saturation.toFixed(2)})`);
  if (typeof c.hue === 'number' && Math.abs(c.hue) > 0.5) parts.push(`hue-rotate(${Math.round(c.hue)}deg)`);
  if (typeof c.temperature === 'number' && Math.abs(c.temperature) > 0.01) {
    if (c.temperature > 0) parts.push(`sepia(${(c.temperature * 0.35).toFixed(2)})`);
    else parts.push(`hue-rotate(${Math.round(c.temperature * -20)}deg)`);
  }
  if (c.blur > 0) parts.push(`blur(${Math.min(8, c.blur * 0.65).toFixed(1)}px)`);
  if (c.invert) parts.push('invert(1)');
  return parts.length > 0 ? parts.join(' ') : 'none';
}

export function buildCssTransformPreview(edit: VideoEditState): string {
  const parts: string[] = [];
  const sx = (edit.color.flipH ? -1 : 1) * clampNumber(edit.effects.zoom, 1, 2.2, 1);
  const sy = (edit.color.flipV ? -1 : 1) * clampNumber(edit.effects.zoom, 1, 2.2, 1);
  parts.push(`scale(${sx.toFixed(3)}, ${sy.toFixed(3)})`);
  if (edit.color.rotate) parts.push(`rotate(${edit.color.rotate}deg)`);
  return parts.join(' ');
}

/**
 * Compact structured summary fed to Gemini so Nawa understands the full video timeline,
 * scenes, silences, clips, overlays, and audio settings when editing in Arabic chat.
 */
export function buildVideoAnalysisContextForModel(project: VideoProject): string {
  const active = getActiveSegments(project.edit);
  const editedDur = getEditedDurationSeconds(project.edit);
  const lines: string[] = [
    `مشروع تحرير الفيديو النشط: "${project.title}" (ID: ${project.id})`,
    `المدة الأصلية: ${formatSecondsToTimecode(project.sources[0]?.duration ?? 0, true)} | المدة بعد التعديل: ${formatSecondsToTimecode(editedDur, true)}`,
    `الدقة: ${project.sources[0]?.width ?? 0}x${project.sources[0]?.height ?? 0} | عدد المصادر المدمجة: ${project.sources.length}`,
    `الفلتر الحالي: ${VIDEO_FILTER_LABELS[project.edit.filterPreset]} | السرعة: ${project.edit.effects.speed}x | نسبة العرض: ${project.edit.effects.aspectRatio}`,
    `المقاطع النشطة (${active.length}):`,
  ];

  active.slice(0, 20).forEach((s, idx) => {
    lines.push(
      `  ${idx + 1}. [${s.id}] ${s.sourceLabel}: ${formatSecondsToTimecode(s.startTime)} -> ${formatSecondsToTimecode(s.endTime)}`
    );
  });

  if (project.edit.textOverlays.length > 0) {
    lines.push(`النصوص المضافة (${project.edit.textOverlays.length}):`);
    project.edit.textOverlays.slice(0, 12).forEach((t) => {
      lines.push(`  - [${t.id}] "${t.text}" (${formatSecondsToTimecode(t.startTime)} -> ${formatSecondsToTimecode(t.endTime)})`);
    });
  }

  if (project.edit.sfxEvents.length > 0) {
    lines.push(`المؤثرات الصوتية (${project.edit.sfxEvents.length}):`);
    project.edit.sfxEvents.slice(0, 12).forEach((s) => {
      lines.push(`  - [${s.id}] ${s.label} عند ${formatSecondsToTimecode(s.startTime)}`);
    });
  }

  if (project.analysis) {
    const activeSourceDur = project.sources.reduce((sum, s) => sum + (s.duration || 0), 0);
    const analysisIsStaleForVersion =
      activeSourceDur > 0 && project.analysis.duration > activeSourceDur + 1.5;
    const withinActive = (startTime: number, endTime: number) =>
      !analysisIsStaleForVersion || startTime < activeSourceDur - 0.1;
    const clampEnd = (endTime: number) =>
      analysisIsStaleForVersion ? Math.min(endTime, activeSourceDur) : endTime;

    lines.push(`ملخص تحليل الفيديو: ${project.analysis.summary}`);
    if (analysisIsStaleForVersion) {
      lines.push(
        `تنبيه زمني مهم: التحليل السابق أُجري على نسخة أطول (${formatSecondsToTimecode(project.analysis.duration, true)}) بينما النسخة الحالية مدتها ${formatSecondsToTimecode(activeSourceDur, true)} فقط. التزم حصراً بالطوابع الزمنية ضمن 00:00 إلى ${formatSecondsToTimecode(activeSourceDur, true)}.`
      );
    }
    if (project.analysis.analysisSource === 'fallback_frames') {
      lines.push(`ملاحظة تحليل: تعذر التحليل البصري بالذكاء الاصطناعي (${project.analysis.analysisError || 'سبب غير محدد'}) وتم الاكتفاء بالبيانات الفنية واللقطات المرجعية.`);
    }
    if (project.analysis.transcript && project.analysis.transcript.trim()) {
      lines.push(`ملخص/تفريغ الصوت المسموع في الفيديو: ${project.analysis.transcript.slice(0, 1200)}`);
    }
    const visibleScenes = project.analysis.scenes.filter((sc) => withinActive(sc.startTime, sc.endTime));
    if (visibleScenes.length > 0) {
      lines.push(`المشاهد المكتشفة (${visibleScenes.length}):`);
      visibleScenes.slice(0, 24).forEach((sc, idx) => {
        lines.push(
          `  ${idx + 1}. ${formatSecondsToTimecode(sc.startTime)} -> ${formatSecondsToTimecode(clampEnd(sc.endTime))}: ${sc.label}${sc.description ? ` — ${sc.description}` : ''}`
        );
      });
    }
    const visibleSilences = project.analysis.silences.filter((sil) => withinActive(sil.startTime, sil.endTime));
    if (visibleSilences.length > 0) {
      lines.push(`فترات الصمت المكتشفة (${visibleSilences.length}):`);
      visibleSilences.slice(0, 15).forEach((sil) => {
        lines.push(
          `  - ${formatSecondsToTimecode(sil.startTime)} -> ${formatSecondsToTimecode(clampEnd(sil.endTime))} (${sil.duration.toFixed(1)}s)`
        );
      });
    }
    const visibleSpikes = (project.analysis.motionSpikes ?? []).filter((sp) => withinActive(sp.startTime, sp.endTime));
    if (visibleSpikes.length > 0) {
      lines.push(`لقطات التمرير السريع/التشوه المكتشفة (${visibleSpikes.length}):`);
      visibleSpikes.slice(0, 15).forEach((sp) => {
        lines.push(
          `  - ${formatSecondsToTimecode(sp.startTime)} -> ${formatSecondsToTimecode(clampEnd(sp.endTime))} (حدة الحركة: ${Math.round(sp.peakScore * 100)}%)`
        );
      });
    }
    if (project.analysis.freezeRanges && project.analysis.freezeRanges.length > 0) {
      lines.push(`اللقطات المتجمدة المكتشفة (${project.analysis.freezeRanges.length}).`);
    }
    if (project.analysis.blackRanges && project.analysis.blackRanges.length > 0) {
      lines.push(`الشاشات السوداء المكتشفة (${project.analysis.blackRanges.length}).`);
    }
    if (project.analysis.detectedCrop) {
      lines.push(
        `حواف سوداء مقترح قصّها: x=${project.analysis.detectedCrop.x} y=${project.analysis.detectedCrop.y} w=${project.analysis.detectedCrop.width} h=${project.analysis.detectedCrop.height}`
      );
    }
  } else {
    lines.push('تنبيه: لم يتم تشغيل التحليل العميق بعد؛ استدعِ `analyze_video_project` أولاً إذا كان المستخدم يسأل عن محتوى الفيديو أو يطلب القص حسب المشهد.');
  }

  return lines.join('\n');
}

function normalizePromptForEditGuard(text: string): string {
  return (text || '')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Deterministic safety guard preventing inverted video edit calls when Arabic/English
 * intent is unambiguous (e.g., "ضيف فلتر للضباب" must never invoke deblur_clarity,
 * "ضيف تشويش وحبيبات" must never invoke denoise_video, "خفض الإضاءة" must use negative brightness, etc.).
 */
export function sanitizeVideoEditOperationsForPrompt(
  userMessage: string,
  operations: VideoEditOperation[],
  activeDurationSec?: number
): VideoEditOperation[] {
  const norm = normalizePromptForEditGuard(userMessage);
  if (!norm) return operations;

  const removeVerbRe =
    /(?:ازل|ازاله|ازيلي|شيل|شيلي|امسح|امسحي|حذف|احذف|احذفي|تخلص|منع|الغ|الغي|الغاء|بدون|بلا|دون|خفف|تخفيف|قلل|تقليل|نزل|خفض|فك|ايقاف|وقف|وقفي|نظف|تنظيف|نضف|تنضيف|صفي|تصفيه|نقي|تنقيه|remove|clear|delete|disable|stop|reduce|no\s+)/i;
  const addVerbRe =
    /(?:ضيف|ضيفي|اضف|اضيفي|اضافه|حط|حطي|ركب|ركبي|طبق|طبقي|فعل|فعلي|زيد|زيدي|زود|زودي|كثر|كتر|add|apply|enable|increase|with)/i;

  const hasModelExplicitBlurZero = operations.some(
    (op) =>
      (op.type === 'adjust_color' && op.patch.blur === 0) ||
      (op.type === 'set_effects' && (op.patch as Partial<VideoColorAdjustments>).blur === 0) ||
      op.type === 'deblur_clarity'
  );

  // Detect clear single-direction blur/fog intent — NEVER treat removal/negation/reduction/clarity as "add blur"!
  const blurNoun = '(?:ال|لل|ل)?(?:ضباب|ضبابي|ضبابيه|غباش|تغبيش|مغبش|تمويه|مضبب|بلور|fog|mist|haze|blur|blurry|blurriness)';
  const mentionsBlurOrFog = new RegExp(blurNoun, 'i').test(norm);
  const explicitRemoveBlur =
    new RegExp(`(?:ازل|ازاله|ازيلي|شيل|شيلي|امسح|امسحي|حذف|احذف|احذفي|منع|الغ|الغي|الغاء|بدون|بلا|دون|خفف|تخفيف|قلل|تقليل|نزل|خفض|فك|ايقاف|وقف|وقفي|نظف|نضف|remove|clear|disable|stop|reduce|deblur|unblur)\\s+(?:\\S+\\s+){0,2}${blurNoun}`, 'i').test(norm) ||
    /(?:وضح|توضيح|صفاء|نقاء|حده|حاد|clarity|sharpen|unblur|deblur)/i.test(norm);
  const explicitAddBlur =
    mentionsBlurOrFog &&
    !explicitRemoveBlur &&
    !removeVerbRe.test(norm) &&
    (addVerbRe.test(norm) || /(?:خلي|اجعل|اعمل|اعملي|سوي|حوله|حولي)\s+(?:الفيديو|المقطع|الصوره|الشاشه)?\s*(?:ضبابي|مغبش|مضبب|غائم|blur|fog)/i.test(norm) || /(?:فلتر\s+(?:ال|ل|لي)?\s*ضباب|ضباب\s+سينمائي|fog\s+filter)/i.test(norm));

  const wantsRemoveBlur = explicitRemoveBlur;
  const wantsAddBlur = explicitAddBlur;

  // Detect clear single-direction grain/noise intent — NEVER treat removal/negation/clean as "add grain"!
  const grainNoun = '(?:ال|لل|ل)?(?:تشويش|حبيبات|تحبب|نويز|grain|noise|noisy)';
  const mentionsGrainNoise = new RegExp(grainNoun, 'i').test(norm);
  const explicitRemoveNoise =
    new RegExp(`(?:ازل|ازاله|ازيلي|شيل|شيلي|امسح|امسحي|حذف|احذف|احذفي|نضف|نظف|تنظيف|تنضيف|منع|تقليل|قلل|خفض|تخفيف|خفف|بدون|بلا|دون|الغ|الغي|الغاء|remove|clear|reduce|denoise)\\s+(?:\\S+\\s+){0,2}${grainNoun}`, 'i').test(norm) ||
    /(?:ازاله\s+الضوضاء|denoise)/i.test(norm);
  const wantsRemoveNoise = explicitRemoveNoise;
  const wantsAddGrain =
    mentionsGrainNoise &&
    !explicitRemoveNoise &&
    !removeVerbRe.test(norm) &&
    addVerbRe.test(norm) &&
    !/(?:صوت|الصوت|ضوضاء|خلفيه|الخلفيه)/i.test(norm);

  const wantsDarken =
    /(?:خفض الاضاءه|قلل الاضاءه|خفف الاضاءه|نزل الاضاءه|خفض السطوع|قلل السطوع|ظلم|تظليل|غمق|تغميق|اغمق|داكن|darken|dim|darker)/i.test(norm) &&
    !/(?:ارفع الاضاءه|زيد الاضاءه|فتح|تفتيح|brighten)/i.test(norm);
  const wantsBrighten =
    /(?:ارفع الاضاءه|زيد الاضاءه|زود الاضاءه|كتر الاضاءه|ارفع السطوع|زيد السطوع|زود السطوع|فتح|تفتيح|افتح|نور|منور|brighten|brighter|lighter)/i.test(norm) &&
    !/(?:خفض الاضاءه|قلل الاضاءه|ظلم|تظليل|غمق|darken)/i.test(norm);

  const wantsSlow =
    /(?:بطئ|بطي|تبطيء|ابطا|سلو موشن|slow\s*motion|slow\s*down|slower)/i.test(norm) &&
    !/(?:سرع|تسريع|اسرع|speed\s*up|faster)/i.test(norm);
  const wantsFast =
    /(?:سرع|تسريع|اسرع|مضاعفه السرعه|speed\s*up|faster)/i.test(norm) &&
    !/(?:بطئ|بطي|تبطيء|ابطا|slow)/i.test(norm);

  const wantsFlipH = /(?:اقلب|اعكس|قلب|عكس)\s+(?:الفيديو|المقطع|الصوره)?\s*(?:افقي|افقيا|يمين|يسار|مراه|مرآه)|(?:horizontal|mirror)/i.test(norm);
  const wantsFlipV = /(?:اقلب|اعكس|قلب|عكس)\s+(?:الفيديو|المقطع|الصوره)?\s*(?:عمودي|عموديا|راسي|راسيا|مقلوب)|(?:vertical)/i.test(norm);

  const wantsMute = /(?:اكتم الصوت|كتم الصوت|بدون صوت|ازل الصوت|شيل الصوت|صمت الصوت|mute)/i.test(norm) &&
    !/(?:الغاء الكتم|فك الكتم|شغل الصوت|ارفع الصوت|unmute)/i.test(norm);
  const wantsUnmuteOrLouder = /(?:الغاء الكتم|فك الكتم|شغل الصوت|ارفع الصوت|علي الصوت|زيد الصوت|زود الصوت|unmute|louder)/i.test(norm) &&
    !/(?:اكتم|خفض الصوت|وطي الصوت|قلل الصوت|mute|quieter)/i.test(norm);
  const wantsQuieter = /(?:خفض الصوت|وطي الصوت|قلل الصوت|خفف الصوت|نزل الصوت|quieter|lower volume)/i.test(norm) &&
    !/(?:ارفع الصوت|علي الصوت|زيد الصوت|louder)/i.test(norm);

  let next: VideoEditOperation[] = [];
  let hasBlurEffect = false;
  let hasFogFilter = false;
  let hasGrainEffect = false;
  let hasFlipH = false;
  let hasFlipV = false;
  let hasSharpenOrDeblur = false;

  for (const rawOp of operations) {
    // 1. Filter out clearly inverted restoration ops
    if (wantsAddBlur && rawOp.type === 'deblur_clarity') {
      continue;
    }
    if (wantsRemoveBlur && rawOp.type === 'set_filter' && rawOp.preset === 'fog') {
      continue;
    }
    if (wantsAddGrain && rawOp.type === 'denoise_video') {
      continue;
    }
    if (wantsRemoveNoise && rawOp.type === 'set_film_grain' && (rawOp.strength ?? 0) > 0) {
      continue;
    }

    if (rawOp.type === 'deblur_clarity') {
      hasSharpenOrDeblur = true;
    }

    // 2. Fix inverted signs/values inside adjust_color / set_effects / set_audio
    if (rawOp.type === 'adjust_color') {
      const patch = { ...rawOp.patch };
      if (wantsRemoveBlur && typeof patch.blur === 'number' && patch.blur > 0) {
        patch.blur = 0;
      }
      if (typeof patch.blur === 'number' && patch.blur > 0) {
        hasBlurEffect = true;
      }
      if (typeof patch.sharpen === 'number' && patch.sharpen > 0) {
        hasSharpenOrDeblur = true;
      }
      if (wantsDarken && typeof patch.brightness === 'number' && patch.brightness > 0) {
        patch.brightness = -Math.min(0.6, Math.abs(patch.brightness));
      } else if (wantsBrighten && typeof patch.brightness === 'number' && patch.brightness < 0) {
        patch.brightness = Math.min(0.6, Math.abs(patch.brightness));
      }
      if (patch.flipH === true) hasFlipH = true;
      if (patch.flipV === true) hasFlipV = true;
      next.push({ type: 'adjust_color', patch });
      continue;
    }

    if (rawOp.type === 'set_effects') {
      const patch = { ...rawOp.patch } as Partial<VideoEffects & VideoColorAdjustments>;
      if (wantsSlow && typeof patch.speed === 'number' && patch.speed > 1) {
        patch.speed = clampNumber(1 / patch.speed, 0.25, 0.9, 0.5);
      } else if (wantsFast && typeof patch.speed === 'number' && patch.speed > 0 && patch.speed < 1) {
        patch.speed = clampNumber(1 / patch.speed, 1.1, 4, 2);
      }
      if (wantsRemoveBlur && typeof patch.blur === 'number' && patch.blur > 0) {
        patch.blur = 0;
      }
      if (typeof patch.blur === 'number' && patch.blur > 0) hasBlurEffect = true;
      if (patch.flipH === true) hasFlipH = true;
      if (patch.flipV === true) hasFlipV = true;
      if (wantsDarken && typeof patch.brightness === 'number' && patch.brightness > 0) {
        patch.brightness = -Math.min(0.6, Math.abs(patch.brightness));
      } else if (wantsBrighten && typeof patch.brightness === 'number' && patch.brightness < 0) {
        patch.brightness = Math.min(0.6, Math.abs(patch.brightness));
      }
      next.push({ type: 'set_effects', patch });
      continue;
    }

    if (rawOp.type === 'set_audio') {
      const patch = { ...rawOp.patch };
      if (wantsMute) {
        patch.muted = true;
      } else if (wantsUnmuteOrLouder) {
        patch.muted = false;
        if (typeof patch.volume === 'number' && patch.volume < 1) {
          patch.volume = 1.4;
        }
      } else if (wantsQuieter && typeof patch.volume === 'number' && patch.volume > 1) {
        patch.volume = clampNumber(1 / patch.volume, 0.1, 0.85, 0.5);
      }
      next.push({ type: 'set_audio', patch });
      continue;
    }

    if (rawOp.type === 'set_filter') {
      if (rawOp.preset === 'fog') hasFogFilter = true;
      next.push(rawOp);
      continue;
    }

    if (rawOp.type === 'add_privacy_region' && rawOp.region.mode === 'blur') {
      hasBlurEffect = true;
      next.push(rawOp);
      continue;
    }

    if (rawOp.type === 'set_film_grain' && (rawOp.strength ?? 0.35) > 0) {
      hasGrainEffect = true;
      next.push(rawOp);
      continue;
    }

    next.push(rawOp);
  }

  // 3. Inject ONLY when the user unambiguously asked for it AND the model omitted it (never inject blur:4 on removal/clarity!)
  if (wantsAddBlur && !hasBlurEffect && !hasFogFilter) {
    const askedForFogFilter = /(?:فلتر\s+(?:ال|ل|لي)?\s*ضباب|ضباب\s+سينمائي|غائم|fog|mist)/i.test(norm);
    if (askedForFogFilter) {
      next = next.filter((op) => op.type !== 'set_filter');
      next.push({ type: 'set_filter', preset: 'fog' });
    } else {
      next.push({ type: 'adjust_color', patch: { blur: 4 } });
    }
  }
  if (wantsAddBlur && /(?:فلتر\s+(?:ال|ل|لي)?\s*ضباب|fog)/i.test(norm) && !hasFogFilter) {
    next = next.filter((op) => op.type !== 'set_filter');
    next.push({ type: 'set_filter', preset: 'fog' });
  }
  if (wantsRemoveBlur && !hasSharpenOrDeblur && !hasModelExplicitBlurZero) {
    next.push({ type: 'deblur_clarity', strength: 0.6 });
  }
  if (wantsAddGrain && !hasGrainEffect) {
    next.push({ type: 'set_film_grain', strength: 0.4 });
  }
  if (wantsRemoveNoise && !next.some((op) => op.type === 'denoise_video')) {
    next.push({ type: 'denoise_video', strength: 0.6 });
  }
  if (wantsDarken && !next.some((op) => op.type === 'adjust_color' && typeof op.patch.brightness === 'number' && op.patch.brightness < 0)) {
    next.push({ type: 'adjust_color', patch: { brightness: -0.25 } });
  }
  if (wantsBrighten && !next.some((op) => op.type === 'adjust_color' && typeof op.patch.brightness === 'number' && op.patch.brightness > 0)) {
    next.push({ type: 'adjust_color', patch: { brightness: 0.25 } });
  }
  if (wantsFlipH && !hasFlipH) {
    next.push({ type: 'adjust_color', patch: { flipH: true } });
  }
  if (wantsFlipV && !hasFlipV) {
    next.push({ type: 'adjust_color', patch: { flipV: true } });
  }

  // 4. Enforce unambiguous speed, audio, grayscale, rotation, filter-clear, reverse, zoom, aspect ratio, and restoration intents
  const speedNumMatch = norm.match(
    /(?:سرع|تسريع|السرعه|سرعه|بطئ|تبطيء|speed)\s*(?:(?:الفيديو|المقطع|الصوره)\s+)?(?:الى|الي|لـ?|ل|على|x)?\s*([0-9٠-٩]+(?:\.[0-9٠-٩]+)?)\s*x?/i
  );
  const parsedSpeedNum = speedNumMatch?.[1]
    ? Number(speedNumMatch[1].replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))))
    : NaN;
  const clampedCustomSpeed =
    Number.isFinite(parsedSpeedNum) && parsedSpeedNum >= 0.25 && parsedSpeedNum <= 4
      ? Math.round(parsedSpeedNum * 100) / 100
      : null;

  if (clampedCustomSpeed !== null && clampedCustomSpeed !== 1) {
    const hasMatchingSpeed = next.some(
      (op) =>
        op.type === 'set_effects' &&
        typeof (op.patch as Partial<VideoEffects>).speed === 'number' &&
        Math.abs((op.patch as Partial<VideoEffects>).speed! - clampedCustomSpeed) < 0.05
    );
    if (!hasMatchingSpeed) {
      next = next.map((op) => {
        if (op.type === 'set_effects' && typeof (op.patch as Partial<VideoEffects>).speed === 'number') {
          return { ...op, patch: { ...op.patch, speed: clampedCustomSpeed } };
        }
        return op;
      });
      if (!next.some((op) => op.type === 'set_effects' && typeof (op.patch as Partial<VideoEffects>).speed === 'number')) {
        next.push({ type: 'set_effects', patch: { speed: clampedCustomSpeed } });
      }
    }
  } else if (wantsSlow && !next.some((op) => op.type === 'set_effects' && typeof (op.patch as Partial<VideoEffects>).speed === 'number' && (op.patch as Partial<VideoEffects>).speed! < 1)) {
    next.push({ type: 'set_effects', patch: { speed: 0.5 } });
  } else if (wantsFast && !next.some((op) => op.type === 'set_effects' && typeof (op.patch as Partial<VideoEffects>).speed === 'number' && (op.patch as Partial<VideoEffects>).speed! > 1)) {
    next.push({ type: 'set_effects', patch: { speed: 2 } });
  }

  if (wantsMute && !next.some((op) => op.type === 'set_audio' && op.patch.muted === true)) {
    next.push({ type: 'set_audio', patch: { muted: true } });
  } else if (wantsUnmuteOrLouder && !next.some((op) => op.type === 'set_audio' && (op.patch.muted === false || (typeof op.patch.volume === 'number' && op.patch.volume > 1)))) {
    next.push({ type: 'set_audio', patch: { muted: false, volume: 1.5 } });
  } else if (wantsQuieter && !next.some((op) => op.type === 'set_audio' && typeof op.patch.volume === 'number' && op.patch.volume < 1)) {
    next.push({ type: 'set_audio', patch: { volume: 0.5 } });
  }

  // Filter clear vs grayscale
  const wantsRemoveFilter =
    /(?:شيل|شيلي|ازل|ازيلي|الغي|الغاء|احذف|احذفي|امسح|امسحي|بدون|بلا)\s+(?:ال)?فلتر|(?:remove|clear|no)\s+filter/i.test(norm);
  if (wantsRemoveFilter) {
    next = next.filter((op) => op.type !== 'set_filter');
    next.push({ type: 'set_filter', preset: 'none' });
  } else if (/(?:ابيض\s+واسود|أبيض\s+وأسود|رمادي|black\s*(?:and|&)\s*white|grayscale)/i.test(norm) && !next.some((op) => op.type === 'set_filter' && op.preset === 'grayscale')) {
    next.push({ type: 'set_filter', preset: 'grayscale' });
  }

  // Rotation (numeric or Arabic quarter/half turn)
  const rotMatch = norm.match(/(?:دور|دوري|تدوير|لف|لفي|rotate)\s+(?:الفيديو|المقطع|الصوره)?\s*(90|180|270|٩٠|١٨٠|٢٧٠)/i);
  const rotWord = /ربع\s+دوره/i.test(norm) ? 90 : /نصف\s+دوره/i.test(norm) ? 180 : null;
  const resolvedRot = rotMatch?.[1]
    ? Number(rotMatch[1].replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))))
    : rotWord;
  if ((resolvedRot === 90 || resolvedRot === 180 || resolvedRot === 270) && !next.some((op) => op.type === 'adjust_color' && typeof op.patch.rotate === 'number' && op.patch.rotate !== 0)) {
    next.push({ type: 'adjust_color', patch: { rotate: resolvedRot } });
  }

  // Explicit reverse playback (distinct from horizontal flip)
  const wantsReversePlayback =
    /(?:اعكس\s+(?:تشغيل\s+)?الفيديو|شغله\s+بالعكس|الفيديو\s+بالعكس|رجوع\s+للخلف|reverse\s+video|play\s+backwards?)/i.test(norm) &&
    !wantsFlipH &&
    !wantsFlipV;
  if (wantsReversePlayback && !next.some((op) => op.type === 'set_effects' && (op.patch as Partial<VideoEffects>).reverse === true)) {
    next.push({ type: 'set_effects', patch: { reverse: true } });
  }

  // Explicit zoom factor
  const zoomMatch = norm.match(/(?:زوم|تكبير|تقريب|zoom)\s*(?:(?:الفيديو|المقطع|الصوره|على)\s+)?(?:الى|الي|لـ?|ل|x)?\s*([0-9٠-٩]+(?:\.[0-9٠-٩]+)?)\s*(%|x)?/i);
  if (zoomMatch?.[1] && !next.some((op) => op.type === 'set_effects' && typeof (op.patch as Partial<VideoEffects>).zoom === 'number' && (op.patch as Partial<VideoEffects>).zoom! > 1)) {
    let z = Number(zoomMatch[1].replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))));
    if (zoomMatch[2] === '%' && z > 100) z = z / 100;
    if (Number.isFinite(z) && z > 1 && z <= 2.5) {
      next.push({ type: 'set_effects', patch: { zoom: Math.round(clampNumber(z, 1, 2.2, 1.25) * 100) / 100 } });
    }
  } else if (/(?:اعمل\s+زوم|ضيف\s+زوم|قرب\s+الفيديو|كبر\s+الفيديو)/i.test(norm) && !next.some((op) => op.type === 'set_effects' && typeof (op.patch as Partial<VideoEffects>).zoom === 'number' && (op.patch as Partial<VideoEffects>).zoom! > 1)) {
    next.push({ type: 'set_effects', patch: { zoom: 1.25 } });
  }

  // Explicit aspect ratio (TikTok/Reels 9:16, YouTube 16:9, square 1:1, portrait 4:5)
  const wantsAspect: VideoAspectRatio | null =
    /(?:9\s*:\s*16|تيك\s*توك|ريلز|شورتس|فيديو\s+طولي|مقاس\s+طولي|حجم\s+طولي|reels|tiktok|shorts)/i.test(norm)
      ? '9:16'
      : /(?:16\s*:\s*9|مقاس\s+يوتيوب|حجم\s+يوتيوب|فيديو\s+عرضي|مقاس\s+عرضي|youtube\s+size)/i.test(norm)
      ? '16:9'
      : /(?:1\s*:\s*1|مربع|square)/i.test(norm)
      ? '1:1'
      : /(?:4\s*:\s*5)/i.test(norm)
      ? '4:5'
      : null;
  if (wantsAspect && !next.some((op) => op.type === 'set_effects' && (op.patch as Partial<VideoEffects>).aspectRatio === wantsAspect)) {
    next.push({ type: 'set_effects', patch: { aspectRatio: wantsAspect } });
  }

  // Explicit silence removal, stabilization, freeze removal, audio denoise, and reset
  if (/(?:شيل|شيلي|قص|قصي|احذف|احذفي|ازل|ازيلي|ازاله)\s+(?:ال)?(?:صمت|سكوت|فراغات)|remove\s+silence/i.test(norm) && !next.some((op) => op.type === 'remove_silences')) {
    next.push({ type: 'remove_silences', minDuration: 0.9 });
  }
  if (/(?:ثبت|ثبتي|تثبيت|منع\s+الاهتزاز|ازاله\s+الاهتزاز|stabiliz)/i.test(norm) && !next.some((op) => op.type === 'stabilize_video')) {
    next.push({ type: 'stabilize_video', strength: 0.6 });
  }
  if (/(?:شيل|شيلي|احذف|احذفي|ازل|ازيلي)\s+(?:ال)?(?:لقطات\s+)?(?:المتجمده|السوداء)|remove\s+(?:freeze|black)/i.test(norm) && !next.some((op) => op.type === 'remove_freeze_and_black')) {
    next.push({ type: 'remove_freeze_and_black', removeFreeze: true, removeBlack: true });
  }
  if (/(?:نقي|نقّي|صفي|وضّح|وضح|شيل\s+تشويش|ازل\s+تشويش|ازاله\s+ضوضاء|تنظيف)\s+(?:ال)?صوت|denoise\s+audio/i.test(norm) && !next.some((op) => op.type === 'set_audio' && op.patch.denoise === true)) {
    next.push({ type: 'set_audio', patch: { denoise: true, normalize: true } });
  }

  // 5. Guard explicit Arabic cut-range ("قصي/احذفي من X إلى Y", "أول/آخر X ثانية") vs keep-range ("خلي فقط من X إلى Y", "خلي آخر X ثانية")
  const timeTok = '([0-9٠-٩]{1,2}:[0-9٠-٩]{2}(?::[0-9٠-٩]{2})?|[0-9٠-٩]+(?:\\.[0-9٠-٩]+)?)';
  const unitTok = '(ثانيه|ثواني|ث|دقيقه|دقائق|د)?';
  const keepMatch = norm.match(
    new RegExp(`(?:خلي|ابق|ابقي|احتفظ|فقط|بس)\\s+(?:فقط\\s+|بس\\s+|لي\\s+|من\\s+|الجزء\\s+|المقطع\\s+|اللحظه\\s+|اللحضه\\s+)*من\\s+(?:الثانيه\\s+|الدقيقه\\s+)?${timeTok}\\s*${unitTok}\\s*(?:الي|إلى|لين|لحد|لـ?|ل|حتى|-)\\s*(?:الثانيه\\s+|الدقيقه\\s+)?${timeTok}\\s*${unitTok}`, 'i')
  );
  const cutMatch = norm.match(
    new RegExp(`(?:قص|قصي|قسي|اقطع|اقطعي|احذف|احذفي|شيل|شيلي|امسح|امسحي)\\s+(?:لي\\s+|الجزء\\s+|المقطع\\s+|اللحظه\\s+|اللحضه\\s+)*من\\s+(?:الثانيه\\s+|الدقيقه\\s+)?${timeTok}\\s*${unitTok}\\s*(?:الي|إلى|لين|لحد|لـ?|ل|حتى|-)\\s*(?:الثانيه\\s+|الدقيقه\\s+)?${timeTok}\\s*${unitTok}`, 'i')
  );
  const cutFirstMatch = norm.match(/(?:قص|قصي|قسي|احذف|احذفي|شيل|شيلي|اقطع|اقطعي)\s+(?:اول|أول|البدايه)\s+([0-9٠-٩]+(?:\.[0-9٠-٩]+)?)\s*(ثانيه|ثواني|ث|دقيقه|دقائق|د)?/i);
  const cutLastMatch = norm.match(/(?:قص|قصي|قسي|احذف|احذفي|شيل|شيلي|اقطع|اقطعي)\s+(?:اخر|آخر|النهايه)\s+([0-9٠-٩]+(?:\.[0-9٠-٩]+)?)\s*(ثانيه|ثواني|ث|دقيقه|دقائق|د)?/i);
  const keepFirstMatch = norm.match(/(?:خلي|ابق|ابقي|احتفظ)\s+(?:فقط\s+|بس\s+)?(?:اول|أول)\s+([0-9٠-٩]+(?:\.[0-9٠-٩]+)?)\s*(ثانيه|ثواني|ث|دقيقه|دقائق|د)?/i);
  const keepLastMatch = norm.match(/(?:خلي|ابق|ابقي|احتفظ)\s+(?:فقط\s+|بس\s+)?(?:اخر|آخر)\s+([0-9٠-٩]+(?:\.[0-9٠-٩]+)?)\s*(ثانيه|ثواني|ث|دقيقه|دقائق|د)?/i);

  // Conflict guard: never allow contradictory cut_range when user explicitly asked "خلي فقط من X إلى Y" (or vice-versa)
  if (keepMatch && next.some((op) => op.type === 'cut_range') && !next.some((op) => op.type === 'trim')) {
    next = next.filter((op) => op.type !== 'cut_range');
  } else if (cutMatch && !keepMatch && next.some((op) => op.type === 'trim') && !next.some((op) => op.type === 'cut_range')) {
    next = next.filter((op) => op.type !== 'trim');
  }

  const hasAnyRangeOp = next.some(
    (op) => op.type === 'cut_range' || op.type === 'trim' || op.type === 'remove_silences'
  );
  if (!hasAnyRangeOp) {
    const toSec = (val: string, unit?: string): number | null => {
      const parsed = parseTimecodeToSeconds(val);
      if (parsed === null) return null;
      if (unit && /^(?:دقيقه|دقائق|د)$/i.test(unit)) return parsed * 60;
      return parsed;
    };

    if (keepMatch?.[1] && keepMatch?.[3]) {
      const st = toSec(keepMatch[1], keepMatch[2]);
      const en = toSec(keepMatch[3], keepMatch[4]);
      if (st !== null && en !== null && en > st) {
        next.push({ type: 'trim', startTime: st, endTime: en });
      }
    } else if (cutMatch?.[1] && cutMatch?.[3]) {
      const st = toSec(cutMatch[1], cutMatch[2]);
      const en = toSec(cutMatch[3], cutMatch[4]);
      if (st !== null && en !== null && en > st) {
        next.push({ type: 'cut_range', startTime: st, endTime: en });
      }
    } else if (keepFirstMatch?.[1]) {
      const secs = toSec(keepFirstMatch[1], keepFirstMatch[2]);
      if (secs !== null && secs > 0) {
        next.push({ type: 'trim', startTime: 0, endTime: secs });
      }
    } else if (keepLastMatch?.[1] && activeDurationSec && activeDurationSec > 0) {
      const secs = toSec(keepLastMatch[1], keepLastMatch[2]);
      if (secs !== null && secs > 0 && secs < activeDurationSec) {
        next.push({ type: 'trim', startTime: Math.max(0, activeDurationSec - secs), endTime: activeDurationSec });
      }
    } else if (cutFirstMatch?.[1]) {
      const secs = toSec(cutFirstMatch[1], cutFirstMatch[2]);
      if (secs !== null && secs > 0) {
        next.push({ type: 'cut_range', startTime: 0, endTime: secs });
      }
    } else if (cutLastMatch?.[1] && activeDurationSec && activeDurationSec > 0) {
      const secs = toSec(cutLastMatch[1], cutLastMatch[2]);
      if (secs !== null && secs > 0 && secs < activeDurationSec) {
        next.push({ type: 'cut_range', startTime: Math.max(0, activeDurationSec - secs), endTime: activeDurationSec });
      }
    }
  }

  return next;
}

/**
 * Normalizes and validates timed caption cues returned by AI transcription,
 * adding a chunk offset, clamping durations, deduplicating, and sorting chronologically.
 */
export function buildSubtitlesFromTranscriptJson(
  rawCues: Array<{ startTime?: number | string; endTime?: number | string; start?: number | string; end?: number | string; text?: string }>,
  offsetSec = 0,
  maxDurationSec?: number
): Array<{ startTime: number; endTime: number; text: string }> {
  const out: Array<{ startTime: number; endTime: number; text: string }> = [];
  for (const raw of rawCues) {
    const text = typeof raw?.text === 'string' ? raw.text.replace(/\s+/g, ' ').trim().slice(0, 180) : '';
    if (!text) continue;
    const sRaw = parseTimecodeToSeconds(raw.startTime ?? raw.start ?? null);
    const eRaw = parseTimecodeToSeconds(raw.endTime ?? raw.end ?? null);
    if (sRaw === null || sRaw < 0) continue;
    let startTime = Math.round((sRaw + offsetSec) * 100) / 100;
    let endTime = eRaw !== null && eRaw > sRaw ? Math.round((eRaw + offsetSec) * 100) / 100 : Math.round((startTime + 2.5) * 100) / 100;
    if (maxDurationSec && maxDurationSec > 0) {
      if (startTime >= maxDurationSec) continue;
      endTime = Math.min(endTime, maxDurationSec);
    }
    if (endTime <= startTime + 0.1) continue;
    const prev = out[out.length - 1];
    if (prev && prev.text === text && Math.abs(prev.startTime - startTime) < 0.5) continue;
    out.push({ startTime, endTime, text });
  }
  out.sort((a, b) => a.startTime - b.startTime);
  return out;
}

/**
 * Detects requested output format from Arabic/English user prompt.
 */
export function extractFormatFromPrompt(message: string): VideoOutputFormat | null {
  const norm = normalizePromptForEditGuard(message);
  if (/(?:استخرج\s+(?:ال)?صوت|حوله?\s+(?:لـ?|الى|إلى)?\s*(?:mp3|صوت)|بصيغه\s+mp3|\bmp3\b|extract\s+audio)/i.test(norm)) {
    return 'mp3';
  }
  if (/(?:بصيغه\s+webm|حوله?\s+(?:لـ?|الى|إلى)?\s*webm|\bwebm\b)/i.test(norm)) {
    return 'webm';
  }
  if (/(?:بصيغه\s+mp4|\bmp4\b)/i.test(norm)) {
    return 'mp4';
  }
  return null;
}

export interface VideoActiveEditEntry {
  id: string;
  category: 'filter' | 'color' | 'effect' | 'cut' | 'text' | 'subtitle' | 'audio' | 'restoration' | 'privacy' | 'crop' | 'export';
  label: string;
  detail: string;
  removeOp: VideoEditOperation;
}

/**
 * Returns a complete flat list of every active edit applied on the current VideoEditState
 * so the sub-window editor displays them clearly with one-click removal.
 */
export function buildActiveEditsList(state: VideoEditState): VideoActiveEditEntry[] {
  const entries: VideoActiveEditEntry[] = [];
  const c = state.color;
  const e = state.effects;
  const a = state.audio;
  const r = state.restoration;

  if (state.filterPreset !== 'none') {
    entries.push({
      id: 'filter',
      category: 'filter',
      label: `فلتر: ${VIDEO_FILTER_LABELS[state.filterPreset]}`,
      detail: 'تأثير لوني كامل على الفيديو',
      removeOp: { type: 'set_filter', preset: 'none' },
    });
  }
  if (c.brightness !== 0) {
    entries.push({ id: 'brightness', category: 'color', label: 'السطوع', detail: `${c.brightness > 0 ? '+' : ''}${c.brightness.toFixed(2)}`, removeOp: { type: 'adjust_color', patch: { brightness: 0 } } });
  }
  if (c.contrast !== 1) {
    entries.push({ id: 'contrast', category: 'color', label: 'التباين', detail: c.contrast.toFixed(2), removeOp: { type: 'adjust_color', patch: { contrast: 1 } } });
  }
  if (c.saturation !== 1) {
    entries.push({ id: 'saturation', category: 'color', label: 'التشبع اللوني', detail: c.saturation.toFixed(2), removeOp: { type: 'adjust_color', patch: { saturation: 1 } } });
  }
  if (c.gamma !== 1) {
    entries.push({ id: 'gamma', category: 'color', label: 'الجاما', detail: c.gamma.toFixed(2), removeOp: { type: 'adjust_color', patch: { gamma: 1 } } });
  }
  if ((c.temperature ?? 0) !== 0) {
    entries.push({ id: 'temperature', category: 'color', label: 'حرارة الألوان', detail: `${(c.temperature ?? 0) > 0 ? '+' : ''}${(c.temperature ?? 0).toFixed(2)}`, removeOp: { type: 'adjust_color', patch: { temperature: 0 } } });
  }
  if ((c.hue ?? 0) !== 0) {
    entries.push({ id: 'hue', category: 'color', label: 'تدرج اللون', detail: `${Math.round(c.hue ?? 0)}°`, removeOp: { type: 'adjust_color', patch: { hue: 0 } } });
  }
  if ((c.exposure ?? 0) !== 0) {
    entries.push({ id: 'exposure', category: 'color', label: 'التعريض الضوئي', detail: `${(c.exposure ?? 0) > 0 ? '+' : ''}${(c.exposure ?? 0).toFixed(2)} EV`, removeOp: { type: 'adjust_color', patch: { exposure: 0 } } });
  }
  if (c.autoLevels) {
    entries.push({ id: 'autoLevels', category: 'color', label: 'موازنة ألوان تلقائية', detail: 'مفعّلة', removeOp: { type: 'adjust_color', patch: { autoLevels: false } } });
  }
  if (c.blur > 0) {
    entries.push({ id: 'blur', category: 'color', label: 'ضبابية', detail: `${c.blur}`, removeOp: { type: 'adjust_color', patch: { blur: 0 } } });
  }
  if (c.sharpen > 0) {
    entries.push({ id: 'sharpen', category: 'color', label: 'حدة التفاصيل', detail: `${c.sharpen}`, removeOp: { type: 'adjust_color', patch: { sharpen: 0 } } });
  }
  if (c.vignette > 0) {
    entries.push({ id: 'vignette', category: 'color', label: 'تعتيم الأطراف', detail: `${Math.round(c.vignette * 100)}%`, removeOp: { type: 'adjust_color', patch: { vignette: 0 } } });
  }
  if (c.invert) {
    entries.push({ id: 'invert', category: 'color', label: 'عكس الألوان', detail: 'مفعّل', removeOp: { type: 'adjust_color', patch: { invert: false } } });
  }
  if (c.flipH) {
    entries.push({ id: 'flipH', category: 'effect', label: 'قلب أفقي', detail: 'مفعّل', removeOp: { type: 'adjust_color', patch: { flipH: false } } });
  }
  if (c.flipV) {
    entries.push({ id: 'flipV', category: 'effect', label: 'قلب عمودي', detail: 'مفعّل', removeOp: { type: 'adjust_color', patch: { flipV: false } } });
  }
  if (c.rotate !== 0) {
    entries.push({ id: 'rotate', category: 'effect', label: 'تدوير', detail: `${c.rotate}°`, removeOp: { type: 'adjust_color', patch: { rotate: 0 } } });
  }
  if (e.speed !== 1) {
    entries.push({ id: 'speed', category: 'effect', label: 'السرعة', detail: `${e.speed}x`, removeOp: { type: 'set_effects', patch: { speed: 1 } } });
  }
  if (e.reverse) {
    entries.push({ id: 'reverse', category: 'effect', label: 'تشغيل معكوس', detail: 'مفعّل', removeOp: { type: 'set_effects', patch: { reverse: false } } });
  }
  if (e.zoom > 1.01) {
    entries.push({ id: 'zoom', category: 'effect', label: 'تكبير', detail: `${e.zoom.toFixed(2)}x`, removeOp: { type: 'set_effects', patch: { zoom: 1 } } });
  }
  if (e.pixelate > 0) {
    entries.push({ id: 'pixelate', category: 'effect', label: 'بكسلة', detail: `${e.pixelate}`, removeOp: { type: 'set_effects', patch: { pixelate: 0 } } });
  }
  if (e.letterbox) {
    entries.push({ id: 'letterbox', category: 'effect', label: 'أشرطة سينمائية', detail: 'مفعّلة', removeOp: { type: 'set_effects', patch: { letterbox: false } } });
  }
  if (e.mirrorSplit && e.mirrorSplit !== 'none') {
    entries.push({ id: 'mirrorSplit', category: 'effect', label: 'مرآة مزدوجة', detail: e.mirrorSplit === 'left' ? 'يسار' : 'يمين', removeOp: { type: 'set_mirror_split', mode: 'none' } });
  }
  if (e.borderWidth && e.borderWidth > 0) {
    entries.push({ id: 'border', category: 'effect', label: 'إطار خارجي', detail: `${e.borderWidth}px`, removeOp: { type: 'set_border', width: 0 } });
  }
  if (e.watermarkText && e.watermarkText.trim()) {
    entries.push({ id: 'watermark', category: 'text', label: 'علامة مائية', detail: e.watermarkText, removeOp: { type: 'set_watermark', text: '' } });
  }
  if (e.fadeIn > 0) {
    entries.push({ id: 'fadeIn', category: 'effect', label: 'تلاشي دخول', detail: `${e.fadeIn}ث`, removeOp: { type: 'set_effects', patch: { fadeIn: 0 } } });
  }
  if (e.fadeOut > 0) {
    entries.push({ id: 'fadeOut', category: 'effect', label: 'تلاشي خروج', detail: `${e.fadeOut}ث`, removeOp: { type: 'set_effects', patch: { fadeOut: 0 } } });
  }
  if (e.aspectRatio !== 'original') {
    entries.push({ id: 'aspectRatio', category: 'crop', label: 'نسبة العرض', detail: e.aspectRatio, removeOp: { type: 'set_effects', patch: { aspectRatio: 'original' } } });
  }
  if (state.cropRect) {
    entries.push({ id: 'cropRect', category: 'crop', label: 'اقتصاص الكادر', detail: `${Math.round(state.cropRect.width)}%×${Math.round(state.cropRect.height)}%`, removeOp: { type: 'set_manual_crop', clear: true } });
  }

  for (const seg of state.segments) {
    if (seg.deleted) {
      entries.push({
        id: `seg-${seg.id}`,
        category: 'cut',
        label: 'مقطع مقصوص',
        detail: `${formatSecondsToTimecode(seg.startTime)} - ${formatSecondsToTimecode(seg.endTime)}`,
        removeOp: { type: 'restore_segment', segmentId: seg.id },
      });
    }
  }
  for (const t of state.textOverlays) {
    entries.push({
      id: `txt-${t.id}`,
      category: 'text',
      label: `نص: ${t.text.slice(0, 26)}`,
      detail: `${formatSecondsToTimecode(t.startTime)} - ${formatSecondsToTimecode(t.endTime)}`,
      removeOp: { type: 'remove_text', id: t.id },
    });
  }
  for (const sub of state.subtitles) {
    entries.push({
      id: `sub-${sub.id}`,
      category: 'subtitle',
      label: `ترجمة: ${sub.text.slice(0, 26)}`,
      detail: `${formatSecondsToTimecode(sub.startTime)} - ${formatSecondsToTimecode(sub.endTime)}`,
      removeOp: { type: 'remove_subtitle', id: sub.id },
    });
  }
  for (const sfx of state.sfxEvents) {
    entries.push({
      id: `sfx-${sfx.id}`,
      category: 'audio',
      label: `مؤثر: ${sfx.label}`,
      detail: formatSecondsToTimecode(sfx.startTime),
      removeOp: { type: 'remove_sfx', id: sfx.id },
    });
  }
  for (const pr of state.privacyRegions ?? []) {
    entries.push({
      id: `prv-${pr.id}`,
      category: 'privacy',
      label: `إخفاء (${pr.mode})`,
      detail: pr.label || `${Math.round(pr.width)}%×${Math.round(pr.height)}%`,
      removeOp: { type: 'remove_privacy_region', id: pr.id },
    });
  }
  for (const box of state.highlightBoxes ?? []) {
    entries.push({
      id: `box-${box.id}`,
      category: 'privacy',
      label: 'إطار توضيحي',
      detail: box.label || `${Math.round(box.width)}%×${Math.round(box.height)}%`,
      removeOp: { type: 'remove_highlight_box', id: box.id },
    });
  }
  for (const img of state.imageOverlays ?? []) {
    entries.push({
      id: `img-${img.id}`,
      category: 'effect',
      label: `صورة خارجية: ${img.originalName}`,
      detail: `${Math.round(img.widthPct)}%`,
      removeOp: { type: 'remove_image_overlay', id: img.id },
    });
  }

  if (a.muted) entries.push({ id: 'muted', category: 'audio', label: 'كتم الصوت', detail: 'مفعّل', removeOp: { type: 'set_audio', patch: { muted: false } } });
  if (!a.muted && a.volume !== 1) entries.push({ id: 'volume', category: 'audio', label: 'مستوى الصوت', detail: `${Math.round(a.volume * 100)}%`, removeOp: { type: 'set_audio', patch: { volume: 1 } } });
  if (a.normalize) entries.push({ id: 'normalize', category: 'audio', label: 'تطبيع الصوت', detail: 'مفعّل', removeOp: { type: 'set_audio', patch: { normalize: false } } });
  if (a.denoise) entries.push({ id: 'aud-denoise', category: 'audio', label: 'إزالة ضوضاء الصوت', detail: 'مفعّل', removeOp: { type: 'set_audio', patch: { denoise: false } } });
  if (a.declick) entries.push({ id: 'declick', category: 'audio', label: 'إزالة الطقطقة', detail: 'مفعّل', removeOp: { type: 'set_audio_fx_pro', patch: { declick: false } } });
  if (a.compressor) entries.push({ id: 'compressor', category: 'audio', label: 'ضاغط صوت', detail: 'مفعّل', removeOp: { type: 'set_audio_fx_pro', patch: { compressor: false } } });
  if (a.echo) entries.push({ id: 'echo', category: 'audio', label: 'صدى صوتي', detail: 'مفعّل', removeOp: { type: 'set_audio_fx_pro', patch: { echo: false } } });
  if (a.bass !== 0) entries.push({ id: 'bass', category: 'audio', label: 'الجهير (Bass)', detail: `${a.bass > 0 ? '+' : ''}${a.bass} dB`, removeOp: { type: 'set_audio', patch: { bass: 0 } } });
  if (a.treble !== 0) entries.push({ id: 'treble', category: 'audio', label: 'الحدة (Treble)', detail: `${a.treble > 0 ? '+' : ''}${a.treble} dB`, removeOp: { type: 'set_audio', patch: { treble: 0 } } });
  if (a.voicePreset && a.voicePreset !== 'none') entries.push({ id: 'voicePreset', category: 'audio', label: 'نبرة الصوت', detail: VIDEO_VOICE_PRESET_LABELS[a.voicePreset], removeOp: { type: 'set_audio_fx_pro', patch: { voicePreset: 'none' } } });
  if (state.bgAudioTrack) entries.push({ id: 'bgAudio', category: 'audio', label: 'موسيقى خلفية', detail: state.bgAudioTrack.originalName, removeOp: { type: 'clear_bg_audio' } });
  if (state.extractAudioOnly) entries.push({ id: 'extractAudio', category: 'export', label: 'استخراج الصوت فقط', detail: 'MP3', removeOp: { type: 'set_extract_audio', enabled: false } });

  if (r) {
    if (r.fastMotionFix !== 'off') entries.push({ id: 'fastMotionFix', category: 'restoration', label: 'إزالة تشوهات التمرير السريع', detail: VIDEO_FAST_MOTION_LABELS[r.fastMotionFix], removeOp: { type: 'fix_fast_motion', mode: 'off' } });
    if (r.stabilize > 0) entries.push({ id: 'stabilize', category: 'restoration', label: 'تثبيت الاهتزاز', detail: `${Math.round(r.stabilize * 100)}%`, removeOp: { type: 'stabilize_video', strength: 0 } });
    if (r.denoise > 0) entries.push({ id: 'denoise', category: 'restoration', label: 'إزالة التشويش البصري', detail: `${Math.round(r.denoise * 100)}%`, removeOp: { type: 'denoise_video', strength: 0 } });
    if (r.deblock > 0) entries.push({ id: 'deblock', category: 'restoration', label: 'إزالة مربعات الضغط', detail: `${Math.round(r.deblock * 100)}%`, removeOp: { type: 'deblock_video', strength: 0 } });
    if (r.deflicker) entries.push({ id: 'deflicker', category: 'restoration', label: 'منع الوميض', detail: 'مفعّل', removeOp: { type: 'deflicker_video', enabled: false } });
    if (r.deblur > 0) entries.push({ id: 'deblur', category: 'restoration', label: 'توضيح التفاصيل', detail: `${Math.round(r.deblur * 100)}%`, removeOp: { type: 'deblur_clarity', strength: 0 } });
    if (r.filmGrain > 0) entries.push({ id: 'filmGrain', category: 'restoration', label: 'حبيبات سينمائية', detail: `${Math.round(r.filmGrain * 100)}%`, removeOp: { type: 'set_film_grain', strength: 0 } });
    if (Math.abs(r.lensK1) > 0.005 || Math.abs(r.lensK2) > 0.005) entries.push({ id: 'lens', category: 'restoration', label: 'تصحيح العدسة', detail: `k1=${r.lensK1.toFixed(2)}`, removeOp: { type: 'set_lens_correction', k1: 0, k2: 0 } });
    if (r.targetFps > 0) entries.push({ id: 'fps', category: 'export', label: 'معدل الإطارات', detail: `${r.targetFps} fps`, removeOp: { type: 'set_frame_rate', fps: 0, smoothMotion: false } });
    if (r.chromaKeyColor) entries.push({ id: 'chroma', category: 'restoration', label: 'عزل الخلفية (كروما)', detail: r.chromaKeyColor, removeOp: { type: 'set_chroma_key', enabled: false } });
  }

  if (state.exportQuality && state.exportQuality !== 'balanced') {
    entries.push({
      id: 'exportQuality',
      category: 'export',
      label: 'جودة التصدير',
      detail: state.exportQuality === 'high' ? 'عالية' : 'حجم صغير',
      removeOp: { type: 'set_export_quality', quality: 'balanced' },
    });
  }

  return entries;
}

/**
 * Returns true ONLY when the user explicitly asks to discard previous versions and
 * start editing from the original unedited video.
 */
export function shouldRestartVideoFromOriginal(message: string): boolean {
  const norm = normalizePromptForEditGuard(message);
  if (!norm) return false;
  return /(?:من الاول|من البدايه|من الصفر|علي الاصل|علي الفيديو الاصلي|(?:ابدا|اعد|ارجع|رجع)\s+من\s+الفيديو\s+الاصلي|اعد التعديل من البدايه|اعاده ضبط|امسح كل التعديلات|احذف كل التعديلات|ارجع للاصل|start over|from scratch|from original|from the beginning|reset all)/i.test(norm);
}


