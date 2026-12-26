import express, { type Express, type Request, type Response } from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import type { GoogleGenAI } from '@google/genai';
import {
  applyVideoEditOperations,
  buildActiveEditsList,
  buildAssSubtitleFile,
  buildFfmpegRenderPlan,
  buildSubtitlesFromTranscriptJson,
  createDefaultEditState,
  formatSecondsToTimecode,
  getEditedDurationSeconds,
  nextEditorId,
  type ChatVideoResult,
  type VideoAnalysisReport,
  type VideoAspectRatio,
  type VideoDetectedCrop,
  type VideoEditOperation,
  type VideoEditState,
  type VideoEditVersion,
  type VideoKeyframe,
  type VideoMotionSpike,
  type VideoOutputFormat,
  type VideoProject,
  type VideoRangeMarker,
  type VideoRenderJob,
  type VideoSceneMarker,
  type VideoSilenceMarker,
  type VideoSourceAsset,
} from '../src/utils/videoEditor.ts';
import { isTransientGeminiError } from '../src/utils/geminiResilience.ts';
import { isRestrictedNetworkHost, sanitizeExternalUrl } from '../src/utils/urlSafety.ts';

const DEFAULT_ANALYSIS_MODEL = 'gemini-3.5-flash-lite';

const STUDIO_ROOT = process.env.VIDEO_STUDIO_DIR?.trim()
  ? path.resolve(process.env.VIDEO_STUDIO_DIR.trim())
  : path.join(os.tmpdir(), 'nawa-video-studio');
const UPLOADS_DIR = path.join(STUDIO_ROOT, 'uploads');
const PROJECTS_DIR = path.join(STUDIO_ROOT, 'projects');
const THUMBS_DIR = path.join(STUDIO_ROOT, 'thumbs');
const OUTPUTS_DIR = path.join(STUDIO_ROOT, 'outputs');
const CHUNKS_DIR = path.join(STUDIO_ROOT, 'chunks');

const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{4,80}$/;
const ALLOWED_VIDEO_EXTS = new Set(['.mp4', '.mov', '.mkv', '.webm', '.avi', '.m4v', '.ts', '.flv', '.wmv', '.3gp']);
const ALLOWED_AUDIO_EXTS = new Set(['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac', '.opus']);
const ALLOWED_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
const MAX_UPLOAD_BYTES = 12 * 1024 * 1024 * 1024; // 12 GB cap for 3+ hour videos

interface UploadSession {
  uploadId: string;
  projectId: string | null;
  mode: 'new_project' | 'merge_clip' | 'audio_track';
  originalName: string;
  mimeType: string;
  totalSize: number;
  receivedBytes: number;
  receivedChunks: Set<number>;
  tempPath: string;
  ext: string;
  createdAt: number;
  updatedAt: number;
}

const uploadSessions = new Map<string, UploadSession>();
const renderJobs = new Map<string, VideoRenderJob>();
const activeJobProcesses = new Map<string, ChildProcess>();

interface PersistedUploadSessionMeta {
  uploadId: string;
  projectId: string | null;
  mode: 'new_project' | 'merge_clip' | 'audio_track';
  originalName: string;
  mimeType: string;
  totalSize: number;
  receivedBytes: number;
  receivedChunks: number[];
  tempPath: string;
  ext: string;
  createdAt: number;
  updatedAt: number;
}

function getUploadMetaPath(uploadId: string): string | null {
  if (!isSafeId(uploadId)) return null;
  return resolveInside(CHUNKS_DIR, `${uploadId}.meta.json`);
}

function saveUploadSessionMeta(session: UploadSession): void {
  const metaPath = getUploadMetaPath(session.uploadId);
  if (!metaPath) return;
  const payload: PersistedUploadSessionMeta = {
    uploadId: session.uploadId,
    projectId: session.projectId,
    mode: session.mode,
    originalName: session.originalName,
    mimeType: session.mimeType,
    totalSize: session.totalSize,
    receivedBytes: session.receivedBytes,
    receivedChunks: Array.from(session.receivedChunks),
    tempPath: session.tempPath,
    ext: session.ext,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
  };
  try {
    const tmp = `${metaPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8');
    fs.renameSync(tmp, metaPath);
  } catch {
    // ignore disk meta write errors
  }
}

function loadUploadSession(uploadId: string): UploadSession | null {
  if (!isSafeId(uploadId)) return null;
  const existing = uploadSessions.get(uploadId);
  if (existing) return existing;
  const metaPath = getUploadMetaPath(uploadId);
  if (!metaPath || !fs.existsSync(metaPath)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as Partial<PersistedUploadSessionMeta>;
    if (!raw || raw.uploadId !== uploadId || typeof raw.tempPath !== 'string') return null;
    if (!raw.tempPath.startsWith(CHUNKS_DIR + path.sep) || !fs.existsSync(raw.tempPath)) {
      fs.unlinkSync(metaPath);
      return null;
    }
    const restored: UploadSession = {
      uploadId,
      projectId: typeof raw.projectId === 'string' ? raw.projectId : null,
      mode: raw.mode === 'merge_clip' || raw.mode === 'audio_track' ? raw.mode : 'new_project',
      originalName: typeof raw.originalName === 'string' ? raw.originalName : 'video.mp4',
      mimeType: typeof raw.mimeType === 'string' ? raw.mimeType : 'video/mp4',
      totalSize: Number(raw.totalSize || 0),
      receivedBytes: Number(raw.receivedBytes || 0),
      receivedChunks: new Set(Array.isArray(raw.receivedChunks) ? raw.receivedChunks.filter((n) => typeof n === 'number') : []),
      tempPath: raw.tempPath,
      ext: typeof raw.ext === 'string' ? raw.ext : '.mp4',
      createdAt: Number(raw.createdAt || Date.now()),
      updatedAt: Number(raw.updatedAt || Date.now()),
    };
    uploadSessions.set(uploadId, restored);
    return restored;
  } catch {
    return null;
  }
}

function removeUploadSession(uploadId: string, deleteTempFile = false): void {
  const session = loadUploadSession(uploadId);
  uploadSessions.delete(uploadId);
  const metaPath = getUploadMetaPath(uploadId);
  if (metaPath && fs.existsSync(metaPath)) {
    try {
      fs.unlinkSync(metaPath);
    } catch {
      // ignore
    }
  }
  if (deleteTempFile && session && fs.existsSync(session.tempPath)) {
    try {
      fs.unlinkSync(session.tempPath);
    } catch {
      // ignore
    }
  }
}

function pruneStaleUploadSessions(): void {
  const cutoff = Date.now() - 2 * 60 * 60 * 1000;
  for (const [id, sess] of uploadSessions.entries()) {
    if (sess.updatedAt < cutoff) {
      removeUploadSession(id, true);
    }
  }
  try {
    for (const file of fs.readdirSync(CHUNKS_DIR)) {
      if (!file.endsWith('.meta.json')) continue;
      const full = path.join(CHUNKS_DIR, file);
      const st = fs.statSync(full);
      if (st.mtimeMs < cutoff) {
        const id = file.replace(/\.meta\.json$/, '');
        removeUploadSession(id, true);
      }
    }
  } catch {
    // ignore
  }
}

function ensureStudioDirs(): void {
  for (const dir of [STUDIO_ROOT, UPLOADS_DIR, PROJECTS_DIR, THUMBS_DIR, OUTPUTS_DIR, CHUNKS_DIR]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function isSafeId(id: unknown): id is string {
  return typeof id === 'string' && SAFE_ID_REGEX.test(id);
}

function resolveInside(baseDir: string, fileName: string): string | null {
  const safeBase = path.basename(fileName);
  if (!safeBase || safeBase === '.' || safeBase === '..') return null;
  const resolved = path.resolve(baseDir, safeBase);
  if (!resolved.startsWith(baseDir + path.sep)) return null;
  return resolved;
}

function sanitizeOriginalName(raw: unknown, fallback = 'video.mp4'): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = path.basename(raw).replace(/[\u0000-\u001f<>:"/\\|?*]+/g, '_').trim();
  return cleaned ? cleaned.slice(0, 140) : fallback;
}

function pickSafeExt(filename: string, allowed: Set<string>, fallback: string): string {
  const ext = path.extname(filename).toLowerCase();
  return allowed.has(ext) ? ext : fallback;
}

function projectJsonPath(projectId: string): string | null {
  if (!isSafeId(projectId)) return null;
  return resolveInside(PROJECTS_DIR, `${projectId}.json`);
}

export function loadVideoProject(projectId: string): VideoProject | null {
  ensureStudioDirs();
  const filePath = projectJsonPath(projectId);
  if (!filePath || !fs.existsSync(filePath)) return null;
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw) as VideoProject;
  } catch {
    return null;
  }
}

export function saveVideoProject(project: VideoProject): void {
  ensureStudioDirs();
  const filePath = projectJsonPath(project.id);
  if (!filePath) return;
  project.updatedAt = Date.now();
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(project, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

export function listVideoProjects(): VideoProject[] {
  ensureStudioDirs();
  try {
    const files = fs.readdirSync(PROJECTS_DIR).filter((f) => f.endsWith('.json'));
    const projects: VideoProject[] = [];
    for (const file of files) {
      const full = resolveInside(PROJECTS_DIR, file);
      if (!full) continue;
      try {
        projects.push(JSON.parse(fs.readFileSync(full, 'utf8')) as VideoProject);
      } catch {
        // Ignore corrupt entries
      }
    }
    return projects.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  } catch {
    return [];
  }
}

export function getOrLatestVideoProject(projectId?: string): VideoProject | null {
  if (typeof projectId === 'string' && projectId.trim()) {
    const exact = loadVideoProject(projectId.trim());
    if (exact) return exact;
  }
  const all = listVideoProjects();
  return all.length > 0 ? all[0] : null;
}

export function buildChatVideoResult(
  project: VideoProject,
  opts?: {
    appliedSummaries?: string[];
    renderJob?: VideoRenderJob;
  }
): ChatVideoResult {
  const primary = project.sources[0];
  const activeJob = opts?.renderJob || project.lastJob;
  const enrichedJob: VideoRenderJob | undefined = activeJob
    ? {
        ...activeJob,
        downloadUrl: `/api/video/jobs/${activeJob.id}/download`,
      }
    : undefined;
  const versions = project.versions ?? [];
  const activeVersion = versions.find((v) => v.id === project.activeVersionId) ?? null;
  const activeEditsCount = buildActiveEditsList(project.edit).length;
  return {
    projectId: project.id,
    title: project.title,
    originalDuration: project.originalSources?.[0]?.duration ?? primary?.duration ?? 0,
    editedDuration: getEditedDurationSeconds(project.edit),
    streamUrl: `/api/video/${project.id}/stream?v=${encodeURIComponent(activeVersion?.id ?? 'original')}&t=${project.updatedAt || Date.now()}`,
    width: primary?.width ?? 1280,
    height: primary?.height ?? 720,
    hasAudio: Boolean(primary?.hasAudio),
    filterPreset: project.edit.filterPreset,
    analysisSummary: project.analysis?.summary,
    transcript: project.analysis?.transcript,
    sceneCount: project.analysis?.scenes.length,
    silenceCount: project.analysis?.silences.length,
    analysisSource: project.analysis?.analysisSource,
    analysisError: project.analysis?.analysisError,
    appliedSummaries:
      opts?.appliedSummaries && opts.appliedSummaries.length > 0
        ? opts.appliedSummaries
        : undefined,
    renderJob: enrichedJob,
    versionNumber: activeVersion?.number ?? 0,
    versionLabel: activeVersion?.label ?? 'الأصل',
    activeVersionId: activeVersion?.id ?? 'original',
    versionCount: versions.length,
    editCount: activeEditsCount,
    updatedAt: Date.now(),
  };
}

function safeExtractJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const fenced = trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try {
    const direct = JSON.parse(fenced);
    if (direct && typeof direct === 'object' && !Array.isArray(direct)) {
      return direct as Record<string, unknown>;
    }
  } catch {
    // Fall through to brace extraction
  }
  const firstBrace = fenced.indexOf('{');
  const lastBrace = fenced.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    try {
      const sliced = JSON.parse(fenced.slice(firstBrace, lastBrace + 1));
      if (sliced && typeof sliced === 'object' && !Array.isArray(sliced)) {
        return sliced as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }
  return null;
}

function runCommand(cmd: string, args: string[], timeoutMs = 120_000): Promise<{ stdout: string; stderr: string; code: number }> {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args, { shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
      reject(new Error(`انتهت مهلة تنفيذ ${cmd}`));
    }, timeoutMs);

    proc.stdout.on('data', (chunk: Buffer) => {
      if (stdout.length < 2_000_000) stdout += chunk.toString('utf8');
    });
    proc.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < 2_000_000) stderr += chunk.toString('utf8');
    });
    proc.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      resolve({ stdout, stderr, code: code ?? 1 });
    });
  });
}

function parseFrameRate(raw: string | undefined): number {
  if (!raw) return 30;
  if (raw.includes('/')) {
    const [num, den] = raw.split('/').map(Number);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      return Math.round((num / den) * 100) / 100;
    }
  }
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 30;
}

function parseTagDurationSeconds(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return raw;
  if (typeof raw !== 'string') return 0;
  const s = raw.trim();
  const num = Number(s);
  if (Number.isFinite(num) && num > 0) return num;
  const m = s.match(/^(\d+):(\d+):(\d+(?:\.\d+)?)$/);
  if (m) return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  return 0;
}

export async function probeMediaFile(filePath: string): Promise<{
  duration: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  codec: string;
  valid: boolean;
}> {
  let detectedWidth = 1280;
  let detectedHeight = 720;
  let detectedFps = 30;
  let detectedHasAudio = false;
  let detectedCodec = 'unknown';

  try {
    const { stdout, code } = await runCommand(
      'ffprobe',
      ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', filePath],
      30_000
    );
    if (code === 0 && stdout.trim()) {
      const data = JSON.parse(stdout) as {
        format?: { duration?: string; tags?: Record<string, string> };
        streams?: Array<{
          codec_type?: string;
          codec_name?: string;
          width?: number;
          height?: number;
          duration?: string;
          r_frame_rate?: string;
          avg_frame_rate?: string;
          tags?: Record<string, string>;
        }>;
      };
      const streams = data.streams ?? [];
      const vStream = streams.find((s) => s.codec_type === 'video');
      const aStream = streams.find((s) => s.codec_type === 'audio');
      detectedWidth = vStream?.width || 1280;
      detectedHeight = vStream?.height || 720;
      detectedFps = parseFrameRate(vStream?.avg_frame_rate || vStream?.r_frame_rate);
      detectedHasAudio = Boolean(aStream);
      detectedCodec = vStream?.codec_name || aStream?.codec_name || 'unknown';

      const durationCandidates = [
        parseTagDurationSeconds(data.format?.duration),
        parseTagDurationSeconds(vStream?.duration),
        parseTagDurationSeconds(aStream?.duration),
        parseTagDurationSeconds(data.format?.tags?.DURATION || data.format?.tags?.duration),
        parseTagDurationSeconds(vStream?.tags?.DURATION || vStream?.tags?.duration),
        parseTagDurationSeconds(aStream?.tags?.DURATION || aStream?.tags?.duration),
      ].filter((d) => Number.isFinite(d) && d > 0);

      if (durationCandidates.length > 0) {
        return {
          duration: Math.max(0.1, Math.max(...durationCandidates)),
          width: detectedWidth,
          height: detectedHeight,
          fps: detectedFps,
          hasAudio: detectedHasAudio,
          codec: detectedCodec,
          valid: true,
        };
      }
    }
  } catch {
    // Fall through to lightweight ffmpeg probe
  }

  // Mobile fallback 1: parse ffmpeg -i stderr header for unusual mobile containers (.mov/.3gp/HEVC)
  try {
    const { stderr } = await runCommand('ffmpeg', ['-hide_banner', '-i', filePath], 15_000);
    const durMatch = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
    const resMatch = stderr.match(/Video:.*?,\s*(\d{2,5})x(\d{2,5})/);
    const fpsMatch = stderr.match(/(\d+(?:\.\d+)?)\s*fps/);
    if (resMatch) {
      detectedWidth = Number(resMatch[1]);
      detectedHeight = Number(resMatch[2]);
    }
    if (fpsMatch) detectedFps = parseFrameRate(fpsMatch[1]);
    if (/Audio:\s*/i.test(stderr)) detectedHasAudio = true;
    const codecMatch = stderr.match(/Video:\s*([a-zA-Z0-9_]+)/);
    if (codecMatch?.[1]) detectedCodec = codecMatch[1];

    if (durMatch) {
      const duration = Math.max(
        0.1,
        Number(durMatch[1]) * 3600 + Number(durMatch[2]) * 60 + Number(durMatch[3])
      );
      return {
        duration,
        width: detectedWidth,
        height: detectedHeight,
        fps: detectedFps,
        hasAudio: detectedHasAudio,
        codec: detectedCodec,
        valid: true,
      };
    }
  } catch {
    // continue to decode duration probe
  }

  // Mobile fallback 2: headerless recordings (e.g. WebM/MediaRecorder/stream captures) — parse last decoded timestamp
  try {
    const { stderr } = await runCommand(
      'ffmpeg',
      ['-hide_banner', '-err_detect', 'ignore_err', '-i', filePath, '-map', '0:v:0?', '-c', 'copy', '-f', 'null', '-'],
      45_000
    );
    const times = Array.from(stderr.matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g));
    const last = times.length > 0 ? times[times.length - 1] : null;
    if (last) {
      const decodedDur = Number(last[1]) * 3600 + Number(last[2]) * 60 + Number(last[3]);
      if (Number.isFinite(decodedDur) && decodedDur > 0.05) {
        return {
          duration: Math.max(0.1, decodedDur),
          width: detectedWidth,
          height: detectedHeight,
          fps: detectedFps,
          hasAudio: detectedHasAudio,
          codec: detectedCodec,
          valid: true,
        };
      }
    }
  } catch {
    // Report invalid below instead of fabricating duration
  }

  return {
    duration: 0,
    width: detectedWidth,
    height: detectedHeight,
    fps: detectedFps,
    hasAudio: detectedHasAudio,
    codec: detectedCodec,
    valid: false,
  };
}

async function tryRemuxRepairMedia(inputPath: string, outputPath: string): Promise<boolean> {
  // Pass 1: fast stream-copy remux ignoring minor container errors
  try {
    const res = await runCommand(
      'ffmpeg',
      [
        '-y',
        '-v', 'error',
        '-err_detect', 'ignore_err',
        '-fflags', '+genpts+discardcorrupt',
        '-i', inputPath,
        '-c', 'copy',
        '-movflags', '+faststart',
        outputPath,
      ],
      60_000
    );
    if (res.code === 0 && fs.existsSync(outputPath) && fs.statSync(outputPath).size > 0) {
      const check = await probeMediaFile(outputPath);
      if (check.valid && check.duration > 0) return true;
    }
  } catch {
    // fall through to re-encode repair
  }

  // Pass 2: ultrafast H.264/AAC re-encode fallback for exotic mobile codecs/headers (<= 250 MB)
  try {
    const size = fs.statSync(inputPath).size;
    if (size > 0 && size <= 250 * 1024 * 1024) {
      const res = await runCommand(
        'ffmpeg',
        [
          '-y',
          '-v', 'error',
          '-err_detect', 'ignore_err',
          '-fflags', '+genpts+discardcorrupt',
          '-i', inputPath,
          '-c:v', 'libx264',
          '-preset', 'ultrafast',
          '-threads', '0',
          '-pix_fmt', 'yuv420p',
          '-c:a', 'aac',
          '-b:a', '128k',
          '-movflags', '+faststart',
          outputPath,
        ],
        180_000
      );
      return res.code === 0 && fs.existsSync(outputPath) && fs.statSync(outputPath).size > 0;
    }
  } catch {
    return false;
  }
  return false;
}

function parseSilencesFromStderr(stderr: string, duration: number): VideoSilenceMarker[] {
  const silences: VideoSilenceMarker[] = [];
  let currentStart: number | null = null;
  for (const line of stderr.split(/\r?\n/)) {
    const startMatch = line.match(/silence_start:\s*([0-9.]+)/);
    if (startMatch) {
      currentStart = Number(startMatch[1]);
      continue;
    }
    const endMatch = line.match(/silence_end:\s*([0-9.]+)\s*\|\s*silence_duration:\s*([0-9.]+)/);
    if (endMatch) {
      const end = Number(endMatch[1]);
      const dur = Number(endMatch[2]);
      const start = currentStart !== null ? currentStart : Math.max(0, end - dur);
      if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
        silences.push({
          startTime: Math.max(0, Math.round(start * 100) / 100),
          endTime: Math.min(duration, Math.round(end * 100) / 100),
          duration: Math.round(dur * 100) / 100,
        });
      }
      currentStart = null;
    }
  }
  return silences.slice(0, 200);
}

/**
 * Analyzes any video (including 3+ hour videos quickly via audio-only silence scan
 * and fast input-seeking frame extraction) plus optional Gemini multimodal scene labeling.
 */
export async function analyzeVideoProjectOnServer(
  projectId: string,
  aiClient: GoogleGenAI | null,
  modelName = DEFAULT_ANALYSIS_MODEL
): Promise<VideoAnalysisReport> {
  const project = loadVideoProject(projectId);
  if (!project || project.sources.length === 0) {
    throw new Error('المشروع غير موجود أو لا يحتوي على فيديو');
  }
  const primary = project.sources[0];
  const videoPath = resolveInside(UPLOADS_DIR, primary.filename);
  if (!videoPath || !fs.existsSync(videoPath)) {
    throw new Error('ملف الفيديو غير موجود على الخادم');
  }

  const meta = await probeMediaFile(videoPath);
  primary.duration = meta.duration;
  primary.width = meta.width;
  primary.height = meta.height;
  primary.fps = meta.fps;
  primary.hasAudio = meta.hasAudio;
  primary.codec = meta.codec;

  // 1. Fast silence detection (audio-only decode handles 3-hour files quickly)
  let silences: VideoSilenceMarker[] = [];
  if (meta.hasAudio) {
    try {
      const silRes = await runCommand(
        'ffmpeg',
        ['-hide_banner', '-nostats', '-i', videoPath, '-vn', '-af', 'silencedetect=noise=-35dB:d=1.0', '-f', 'null', '-'],
        180_000
      );
      silences = parseSilencesFromStderr(silRes.stderr, meta.duration);
    } catch {
      silences = [];
    }
  }

  // 1b. Fast visual distortion scan (fast-scroll/whip-pan spikes, freezes, black screens, black borders)
  let motionSpikes: VideoMotionSpike[] = [];
  let freezeRanges: VideoRangeMarker[] = [];
  let blackRanges: VideoRangeMarker[] = [];
  let detectedCrop: VideoDetectedCrop | undefined;
  try {
    // Downscaled scan for motion spikes, freeze frames & black screens (capped at 1200s = 20m scan window for speed on 3h files)
    const scanDur = Math.min(meta.duration, 1200);
    const diagRes = await runCommand(
      'ffmpeg',
      [
        '-hide_banner',
        '-nostats',
        '-t',
        String(Math.ceil(scanDur)),
        '-i',
        videoPath,
        '-an',
        '-vf',
        "fps=4,scale=160:-2,freezedetect=n=-50dB:d=1.5,blackdetect=d=0.4:pix_th=0.10,select='gt(scene,0.32)',metadata=print:file=-",
        '-f',
        'null',
        '-',
      ],
      45_000
    );

    // Parse motion / fast-scroll spikes from metadata=print stdout
    const spikeHits: Array<{ t: number; score: number }> = [];
    let pendingTime: number | null = null;
    for (const line of diagRes.stdout.split(/\r?\n/)) {
      const tm = line.match(/pts_time:([0-9.]+)/);
      if (tm) {
        pendingTime = Number(tm[1]);
        continue;
      }
      const sm = line.match(/lavfi\.scene_score=([0-9.]+)/);
      if (sm && pendingTime !== null) {
        const score = Number(sm[1]);
        if (Number.isFinite(score) && score >= 0.32) {
          spikeHits.push({ t: pendingTime, score: Math.min(1, score) });
        }
        pendingTime = null;
      }
    }
    // Group nearby high-motion spikes into contiguous distortion windows
    for (const hit of spikeHits) {
      const prev = motionSpikes[motionSpikes.length - 1];
      const padStart = Math.max(0, Math.round((hit.t - 0.15) * 100) / 100);
      const padEnd = Math.min(meta.duration, Math.round((hit.t + 0.25) * 100) / 100);
      if (prev && padStart <= prev.endTime + 0.35) {
        prev.endTime = Math.max(prev.endTime, padEnd);
        prev.duration = Math.round((prev.endTime - prev.startTime) * 100) / 100;
        prev.peakScore = Math.max(prev.peakScore, hit.score);
        if (prev.peakScore >= 0.6) prev.kind = 'glitch';
      } else {
        motionSpikes.push({
          startTime: padStart,
          endTime: padEnd,
          duration: Math.max(0.1, Math.round((padEnd - padStart) * 100) / 100),
          peakScore: Math.round(hit.score * 100) / 100,
          kind: hit.score >= 0.6 ? 'glitch' : 'fast_scroll',
        });
      }
    }
    motionSpikes = motionSpikes.slice(0, 100);

    // Parse freeze ranges from stderr
    let fStart: number | null = null;
    for (const line of diagRes.stderr.split(/\r?\n/)) {
      const fsMatch = line.match(/freeze_start:\s*([0-9.]+)/);
      if (fsMatch) {
        fStart = Number(fsMatch[1]);
        continue;
      }
      const fdMatch = line.match(/freeze_duration:\s*([0-9.]+)/);
      const feMatch = line.match(/freeze_end:\s*([0-9.]+)/);
      if (feMatch) {
        const end = Number(feMatch[1]);
        const start = fStart !== null ? fStart : Math.max(0, end - (fdMatch ? Number(fdMatch[1]) : 1.5));
        if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
          freezeRanges.push({
            startTime: Math.max(0, Math.round(start * 100) / 100),
            endTime: Math.min(meta.duration, Math.round(end * 100) / 100),
            duration: Math.round((end - start) * 100) / 100,
          });
        }
        fStart = null;
      }
      const bkMatch = line.match(/black_start:([0-9.]+)\s+black_end:([0-9.]+)\s+black_duration:([0-9.]+)/);
      if (bkMatch) {
        const s = Number(bkMatch[1]);
        const e = Number(bkMatch[2]);
        const d = Number(bkMatch[3]);
        if (Number.isFinite(s) && Number.isFinite(e) && e > s) {
          blackRanges.push({
            startTime: Math.max(0, Math.round(s * 100) / 100),
            endTime: Math.min(meta.duration, Math.round(e * 100) / 100),
            duration: Math.round(d * 100) / 100,
          });
        }
      }
    }
    freezeRanges = freezeRanges.slice(0, 80);
    blackRanges = blackRanges.slice(0, 80);

    // Quick native-res border crop detection on first 10 seconds
    const cropRes = await runCommand(
      'ffmpeg',
      [
        '-hide_banner',
        '-nostats',
        '-ss',
        String(Math.min(1, Math.max(0, meta.duration * 0.1)).toFixed(1)),
        '-t',
        String(Math.min(10, Math.max(1, meta.duration))),
        '-i',
        videoPath,
        '-an',
        '-vf',
        'fps=1,cropdetect=24:2:0',
        '-f',
        'null',
        '-',
      ],
      20_000
    );
    const cropMatches = Array.from(cropRes.stderr.matchAll(/crop=(\d+):(\d+):(\d+):(\d+)/g));
    if (cropMatches.length > 0) {
      const last = cropMatches[cropMatches.length - 1];
      const cw = Number(last[1]);
      const ch = Number(last[2]);
      const cx = Number(last[3]);
      const cy = Number(last[4]);
      if (cw > 0 && ch > 0 && (cw < meta.width - 12 || ch < meta.height - 12)) {
        detectedCrop = { x: cx, y: cy, width: cw, height: ch };
      }
    }
  } catch (diagErr) {
    console.warn('Video distortion diagnostic pass skipped:', diagErr instanceof Error ? diagErr.message : diagErr);
  }

  // 2. Sample evenly-spaced keyframes using fast input seeking (-ss before -i)
  const sampleCount = meta.duration <= 30 ? 6 : meta.duration <= 180 ? 8 : meta.duration <= 1200 ? 10 : 12;
  const keyframes: VideoKeyframe[] = [];
  const step = meta.duration / (sampleCount + 0.2);

  for (let i = 0; i < sampleCount; i++) {
    const t = Math.min(Math.max(0.2, (i + 0.5) * step), Math.max(0.2, meta.duration - 0.3));
    const thumbFile = `${project.id}_kf_${i}_${Date.now().toString(36)}.jpg`;
    const thumbPath = resolveInside(THUMBS_DIR, thumbFile);
    if (!thumbPath) continue;
    try {
      const r = await runCommand(
        'ffmpeg',
        [
          '-y',
          '-hide_banner',
          '-loglevel',
          'error',
          '-ss',
          t.toFixed(2),
          '-i',
          videoPath,
          '-frames:v',
          '1',
          '-vf',
          'scale=480:-2',
          '-q:v',
          '5',
          thumbPath,
        ],
        20_000
      );
      if (r.code === 0 && fs.existsSync(thumbPath)) {
        keyframes.push({ time: Math.round(t * 10) / 10, filename: thumbFile });
      }
    } catch {
      // Skip individual frame failure
    }
  }

  // 3. Build baseline scenes from keyframes
  let scenes: VideoSceneMarker[] = keyframes.map((kf, idx) => {
    const startTime = idx === 0 ? 0 : Math.round(((keyframes[idx - 1].time + kf.time) / 2) * 10) / 10;
    const endTime =
      idx === keyframes.length - 1
        ? Math.round(meta.duration * 10) / 10
        : Math.round(((kf.time + keyframes[idx + 1].time) / 2) * 10) / 10;
    return {
      id: nextEditorId('sc'),
      startTime,
      endTime: Math.max(startTime + 0.5, endTime),
      label: `مشهد ${idx + 1}`,
      description: `لقطة عند ${formatSecondsToTimecode(kf.time)}`,
      thumbnail: `/api/video/${project.id}/thumb/${kf.filename}`,
    };
  });

  let summary = `فيديو بدقة ${meta.width}×${meta.height} ومدته ${formatSecondsToTimecode(meta.duration)} (${meta.codec})، تم استخراج ${keyframes.length} لقطة مرجعية واكتشاف ${silences.length} فترة صمت.`;
  let transcript: string | undefined;
  let analysisSource: 'gemini' | 'fallback_frames' = 'fallback_frames';
  let analysisError: string | undefined;

  // 3b. Extract a lightweight mono audio snippet so Gemini can hear spoken words/sounds too
  let audioSampleBase64: string | null = null;
  if (aiClient && meta.hasAudio) {
    const tempAudioFile = resolveInside(CHUNKS_DIR, `${project.id}_audsample_${Date.now().toString(36)}.mp3`);
    if (tempAudioFile) {
      try {
        const sampleLen = Math.min(60, Math.max(2, Math.floor(meta.duration)));
        const ar = await runCommand(
          'ffmpeg',
          [
            '-y',
            '-hide_banner',
            '-loglevel',
            'error',
            '-i',
            videoPath,
            '-t',
            String(sampleLen),
            '-vn',
            '-ac',
            '1',
            '-ar',
            '16000',
            '-b:a',
            '24k',
            tempAudioFile,
          ],
          30_000
        );
        if (ar.code === 0 && fs.existsSync(tempAudioFile)) {
          const st = fs.statSync(tempAudioFile);
          if (st.size > 200 && st.size <= 2 * 1024 * 1024) {
            audioSampleBase64 = fs.readFileSync(tempAudioFile).toString('base64');
          }
        }
      } catch {
        audioSampleBase64 = null;
      } finally {
        if (fs.existsSync(tempAudioFile)) {
          try {
            fs.unlinkSync(tempAudioFile);
          } catch {
            // ignore
          }
        }
      }
    }
  }

  // 4. Deep multimodal scene + audio understanding via Gemini generateContent
  if (aiClient && keyframes.length > 0) {
    try {
      const parts: Array<
        | { text: string }
        | { inlineData: { mimeType: string; data: string } }
      > = [
        {
          text: [
            `أنتِ "نواة" — محللة فيديو محترفة. حلّلي هذا الفيديو بدقة بناءً على اللقطات المصوّرة بالتسلسل${audioSampleBase64 ? ' ومقطع الصوت المرفق' : ''}.`,
            `المدة الإجمالية للفيديو: ${formatSecondsToTimecode(meta.duration)} (${meta.width}x${meta.height}, صوت: ${meta.hasAudio ? 'نعم' : 'لا'}, فترات صمت: ${silences.length}).`,
            'أعدي كائن JSON فقط بدون أي نص خارجه بالشكل التالي:',
            '{"summary":"ملخص عربي واضح ومفصل لما يحدث في الفيديو","transcript":"تفريغ أو وصف قصير للصوت أو الكلام المسموع بالعربية (أو فارغ إن لم يوجد)","scenes":[{"index":0,"label":"عنوان قصير للمشهد","description":"وصف دقيق لما يظهر في اللقطة باللغة العربية"}]}',
            'الأوقات المقابلة للصور المرفقة:',
            ...keyframes.map((kf, idx) => `- صورة ${idx}: عند الثانية ${kf.time.toFixed(1)} (${formatSecondsToTimecode(kf.time)})`),
          ].join('\n'),
        },
      ];

      for (const kf of keyframes) {
        const tp = resolveInside(THUMBS_DIR, kf.filename);
        if (!tp || !fs.existsSync(tp)) continue;
        const b64 = fs.readFileSync(tp).toString('base64');
        parts.push({ inlineData: { mimeType: 'image/jpeg', data: b64 } });
      }

      if (audioSampleBase64) {
        parts.push({ inlineData: { mimeType: 'audio/mp3', data: audioSampleBase64 } });
      }

      const effectiveModel = modelName || DEFAULT_ANALYSIS_MODEL;
      const attemptModels = [effectiveModel, effectiveModel, effectiveModel];
      let responseText = '';
      let lastErr: unknown = null;

      for (let attempt = 0; attempt < attemptModels.length; attempt += 1) {
        const modelToUse = attemptModels[attempt];
        try {
          const analysisPromise = aiClient.models.generateContent({
            model: modelToUse,
            contents: [{ role: 'user', parts }],
            config: {
              responseMimeType: 'application/json',
            },
          });
          const timeoutPromise = new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('analysis_timeout')), 35_000)
          );
          const response = await Promise.race([analysisPromise, timeoutPromise]);
          responseText = (response.text || '').trim();
          lastErr = null;
          break;
        } catch (attemptErr) {
          lastErr = attemptErr;
          if (attempt < attemptModels.length - 1 && isTransientGeminiError(attemptErr)) {
            await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
            continue;
          }
          throw attemptErr;
        }
      }
      if (lastErr) throw lastErr;

      const rawText = responseText;
      const parsed = safeExtractJsonObject(rawText) as {
        summary?: string;
        transcript?: string;
        scenes?: Array<{ index?: number; label?: string; description?: string }>;
      } | null;

      if (parsed && (typeof parsed.summary === 'string' || Array.isArray(parsed.scenes))) {
        if (typeof parsed.summary === 'string' && parsed.summary.trim()) {
          summary = parsed.summary.trim();
        }
        if (typeof parsed.transcript === 'string' && parsed.transcript.trim()) {
          transcript = parsed.transcript.trim().slice(0, 2000);
        }
        if (Array.isArray(parsed.scenes)) {
          for (const item of parsed.scenes) {
            const idx = typeof item.index === 'number' ? item.index : -1;
            if (idx >= 0 && scenes[idx]) {
              if (typeof item.label === 'string' && item.label.trim()) {
                scenes[idx].label = item.label.trim().slice(0, 80);
              }
              if (typeof item.description === 'string' && item.description.trim()) {
                scenes[idx].description = item.description.trim().slice(0, 260);
              }
              if (keyframes[idx] && scenes[idx].label) {
                keyframes[idx].caption = scenes[idx].label;
              }
            }
          }
        }
        analysisSource = 'gemini';
      } else {
        analysisError = 'رد التحليل لم يكن بتنسيق JSON صالح';
        console.warn('Video multimodal analysis returned non-JSON:', rawText.slice(0, 240));
      }
    } catch (err) {
      analysisError = err instanceof Error ? err.message : String(err);
      console.warn('Video multimodal analysis failed:', analysisError);
    }
  } else if (!aiClient) {
    analysisError = 'مفتاح الذكاء الاصطناعي غير مهيأ على الخادم';
  }

  const report: VideoAnalysisReport = {
    analyzedAt: Date.now(),
    summary,
    duration: meta.duration,
    width: meta.width,
    height: meta.height,
    fps: meta.fps,
    hasAudio: meta.hasAudio,
    codec: meta.codec,
    transcript,
    analysisSource,
    analysisError,
    scenes,
    silences,
    keyframes,
    motionSpikes: motionSpikes.length > 0 ? motionSpikes : undefined,
    freezeRanges: freezeRanges.length > 0 ? freezeRanges : undefined,
    blackRanges: blackRanges.length > 0 ? blackRanges : undefined,
    detectedCrop,
  };

  project.analysis = report;
  // Sync segment end times if single untouched segment existed
  if (project.edit.segments.length === 1 && project.edit.segments[0].sourceId === primary.id) {
    if (Math.abs(project.edit.segments[0].endTime - meta.duration) > 1) {
      project.edit.segments[0].endTime = meta.duration;
    }
  }
  saveVideoProject(project);
  return report;
}

export function applyOperationsToVideoProject(
  projectId: string,
  operations: VideoEditOperation[],
  opts?: { restartFromOriginal?: boolean }
): { project: VideoProject; appliedSummaries: string[]; rebasedFromVersion?: string } {
  const project = loadVideoProject(projectId);
  if (!project) throw new Error('مشروع الفيديو غير موجود');

  let rebasedFromVersion: string | undefined;
  const wantsExplicitReset = Boolean(opts?.restartFromOriginal) || operations.some((op) => op.type === 'reset_all');

  if (wantsExplicitReset && project.originalSources && project.originalSources.length > 0) {
    project.sources = project.originalSources.map((s) => ({ ...s }));
    project.activeVersionId = 'original';
    project.pendingDeltaSummaries = [];
    project.edit = createDefaultEditState(project.sources[0]);
    if (project.sources.length > 1) {
      for (const extra of project.sources.slice(1)) {
        project.edit.segments.push({
          id: nextEditorId('seg'),
          sourceId: extra.id,
          sourceLabel: extra.originalName,
          startTime: 0,
          endTime: extra.duration,
        });
      }
    }
  } else if (!wantsExplicitReset && (project.versions?.length ?? 0) > 0) {
    // Incremental editing: if the last completed version exists AND current edit matches
    // the snapshot already baked into the active version (or is already clean), rebase cleanly onto it.
    const latestVer = project.versions![project.versions!.length - 1];
    const activeAsset = project.sources[0];
    const bakedPath = resolveInside(UPLOADS_DIR, latestVer.sourceAsset.filename);
    if (
      latestVer &&
      bakedPath &&
      fs.existsSync(bakedPath) &&
      activeAsset?.id !== latestVer.sourceAsset.id &&
      project.lastJob?.status === 'completed' &&
      project.lastJob.id === latestVer.renderJobId
    ) {
      if (!project.originalSources) {
        project.originalSources = project.sources.map((s) => ({ ...s }));
      }
      project.sources = [{ ...latestVer.sourceAsset }];
      project.edit = createDefaultEditState(latestVer.sourceAsset);
      project.activeVersionId = latestVer.id;
      project.pendingDeltaSummaries = [];
      rebasedFromVersion = latestVer.label;
    }
  }

  const prevSegments = project.edit.segments.map((s) => ({ ...s }));
  const { state, appliedSummaries } = applyVideoEditOperations(project.edit, operations, project.analysis);
  if (!state.segments.some((s) => !s.deleted) && prevSegments.some((s) => !s.deleted)) {
    state.segments = prevSegments;
    appliedSummaries.push('تم تجاهل عملية قص كانت ستحذف الفيديو بالكامل.');
  }
  project.edit = state;
  if (appliedSummaries.length > 0) {
    project.pendingDeltaSummaries = [...(project.pendingDeltaSummaries ?? []), ...appliedSummaries].slice(-30);
  }
  saveVideoProject(project);
  return { project, appliedSummaries, rebasedFromVersion };
}

export function rebaseProjectToBakedVersion(projectId: string, versionId?: string): VideoProject {
  const project = loadVideoProject(projectId);
  if (!project) throw new Error('مشروع الفيديو غير موجود');
  const versions = project.versions ?? [];
  if (versionId === 'original' || !versionId) {
    if (versionId === 'original' && project.originalSources && project.originalSources.length > 0) {
      project.sources = project.originalSources.map((s) => ({ ...s }));
      project.activeVersionId = 'original';
      project.edit = createDefaultEditState(project.sources[0]);
      project.pendingDeltaSummaries = [];
      saveVideoProject(project);
      return project;
    }
    if (versions.length === 0) return project;
  }
  const target = versionId
    ? versions.find((v) => v.id === versionId)
    : versions[versions.length - 1];
  if (!target) throw new Error('النسخة المطلوبة غير موجودة');
  const bakedPath = resolveInside(UPLOADS_DIR, target.sourceAsset.filename);
  if (!bakedPath || !fs.existsSync(bakedPath)) {
    throw new Error('ملف النسخة غير متوفر على الخادم');
  }
  if (!project.originalSources) {
    project.originalSources = project.sources.map((s) => ({ ...s }));
  }
  project.sources = [{ ...target.sourceAsset }];
  project.activeVersionId = target.id;
  project.edit = createDefaultEditState(target.sourceAsset);
  project.pendingDeltaSummaries = [];
  saveVideoProject(project);
  return project;
}

export function resetProjectToOriginal(projectId: string): VideoProject {
  const project = loadVideoProject(projectId);
  if (!project) throw new Error('مشروع الفيديو غير موجود');
  if (project.originalSources && project.originalSources.length > 0) {
    project.sources = project.originalSources.map((s) => ({ ...s }));
  }
  project.activeVersionId = 'original';
  project.pendingDeltaSummaries = [];
  project.edit = createDefaultEditState(project.sources[0]);
  if (project.sources.length > 1) {
    for (const extra of project.sources.slice(1)) {
      project.edit.segments.push({
        id: nextEditorId('seg'),
        sourceId: extra.id,
        sourceLabel: extra.originalName,
        startTime: 0,
        endTime: extra.duration,
      });
    }
  }
  saveVideoProject(project);
  return project;
}

/**
 * Reverts a video project one step back to its previous baked version (or original).
 */
export function revertProjectToPreviousVersion(
  projectId: string
): { project: VideoProject; revertedToLabel: string } {
  const project = loadVideoProject(projectId);
  if (!project) throw new Error('مشروع الفيديو غير موجود');
  const versions = project.versions ?? [];
  if (versions.length === 0) {
    const reset = resetProjectToOriginal(projectId);
    return { project: reset, revertedToLabel: 'الفيديو الأصلي' };
  }
  const activeIdx = versions.findIndex((v) => v.id === project.activeVersionId);
  const targetIdx = activeIdx >= 0 ? activeIdx - 1 : versions.length - 2;
  if (targetIdx < 0) {
    const reset = resetProjectToOriginal(projectId);
    return { project: reset, revertedToLabel: 'الفيديو الأصلي' };
  }
  const target = versions[targetIdx];
  const bakedPath = resolveInside(UPLOADS_DIR, target.sourceAsset.filename);
  if (!bakedPath || !fs.existsSync(bakedPath)) {
    const reset = resetProjectToOriginal(projectId);
    return { project: reset, revertedToLabel: 'الفيديو الأصلي' };
  }
  project.sources = [{ ...target.sourceAsset }];
  project.activeVersionId = target.id;
  project.edit = createDefaultEditState(target.sourceAsset);
  project.pendingDeltaSummaries = [];
  saveVideoProject(project);
  return { project, revertedToLabel: target.label };
}

/**
 * CapCut-style AI Auto-Captions: extracts real audio chunks via FFmpeg, transcribes
 * spoken words with accurate timestamps using Gemini (optionally translating to target
 * language), and saves timed RTL/LTR subtitle cues directly into the project.
 */
export async function autoCaptionVideoProjectOnServer(
  projectId: string,
  aiClient: GoogleGenAI | null,
  modelName = DEFAULT_ANALYSIS_MODEL,
  opts?: { language?: string; translateTo?: string; maxChunks?: number }
): Promise<{ project: VideoProject; cueCount: number; summary: string }> {
  ensureStudioDirs();
  const project = loadVideoProject(projectId);
  if (!project || project.sources.length === 0) {
    throw new Error('مشروع الفيديو غير موجود');
  }
  if (!aiClient) {
    throw new Error('مفتاح الذكاء الاصطناعي غير مهيأ لتوليد الترجمة التلقائية.');
  }
  const primary = project.sources[0];
  const videoPath = resolveInside(UPLOADS_DIR, primary.filename);
  if (!videoPath || !fs.existsSync(videoPath)) {
    throw new Error('ملف الفيديو غير متوفر على الخادم.');
  }
  const meta = await probeMediaFile(videoPath);
  if (!meta.hasAudio) {
    throw new Error('هذا الفيديو لا يحتوي على مسار صوتي لتفريغ الكلام منه.');
  }

  const totalDur = Math.max(1, meta.duration || primary.duration || 1);
  const chunkSec = 90;
  const maxChunks = Math.max(1, Math.min(opts?.maxChunks ?? 10, 12));
  const numChunks = Math.min(maxChunks, Math.max(1, Math.ceil(totalDur / chunkSec)));
  const targetLang = opts?.translateTo?.trim();
  const spokenLang = opts?.language?.trim() || 'auto';

  const allCues: Array<{ startTime: number; endTime: number; text: string }> = [];
  const attemptModels = [modelName, 'gemini-2.5-flash'].filter((m, i, arr) => m && arr.indexOf(m) === i);

  for (let i = 0; i < numChunks; i += 1) {
    const startOffset = i * chunkSec;
    const len = Math.min(chunkSec, Math.max(1, totalDur - startOffset));
    if (len < 0.5) break;

    const tempAudio = resolveInside(CHUNKS_DIR, `${project.id}_cap_${i}_${Date.now().toString(36)}.mp3`);
    if (!tempAudio) continue;
    try {
      const ar = await runCommand(
        'ffmpeg',
        [
          '-y',
          '-hide_banner',
          '-loglevel',
          'error',
          '-ss',
          startOffset.toFixed(2),
          '-t',
          len.toFixed(2),
          '-i',
          videoPath,
          '-vn',
          '-ac',
          '1',
          '-ar',
          '16000',
          '-b:a',
          '24k',
          tempAudio,
        ],
        45_000
      );
      if (ar.code !== 0 || !fs.existsSync(tempAudio)) continue;
      const st = fs.statSync(tempAudio);
      if (st.size < 400 || st.size > 4 * 1024 * 1024) continue;
      const audioB64 = fs.readFileSync(tempAudio).toString('base64');

      const langInstruction = targetLang
        ? `ترجم كل الكلام المسموع بدقة إلى اللغة (${targetLang}) واكتب الترجمة القصيرة المناسبة لشاشة الفيديو.`
        : spokenLang !== 'auto'
        ? `فرّغ الكلام المنطوق باللغة (${spokenLang}) كما قيل حرفياً وبوضوح.`
        : `فرّغ الكلام المنطوق بنفس لغة المتحدث (يفضل العربية إن كان الكلام عربياً) بجمل قصيرة وسهلة القراءة مثل ترجمات CapCut.`;

      const prompt = [
        'استمع لهذا المقطع الصوتي بعناية فائقة واستخرج ترجمة زمنية (Captions) دقيقة ومقسمة إلى سطور قصيرة (3 إلى 8 كلمات لكل سطر).',
        langInstruction,
        `مدة هذا المقطع: ${len.toFixed(1)} ثانية. اجعل الأوقات startTime و endTime نسبةً لبداية هذا المقطع (من 0 إلى ${len.toFixed(1)}).`,
        'إذا لم يوجد كلام بشري مفهوم في المقطع أرجع {"cues":[]}.',
        'أرجع JSON فقط بهذا الشكل بالضبط:',
        '{"cues":[{"startTime":0.2,"endTime":2.4,"text":"النص المنطوق هنا"}]}',
      ].join('\n');

      let rawText = '';
      for (let attempt = 0; attempt < attemptModels.length; attempt += 1) {
        try {
          const resp = await Promise.race([
            aiClient.models.generateContent({
              model: attemptModels[attempt],
              contents: [
                {
                  role: 'user',
                  parts: [
                    { text: prompt },
                    { inlineData: { mimeType: 'audio/mp3', data: audioB64 } },
                  ],
                },
              ],
              config: { responseMimeType: 'application/json' },
            }),
            new Promise<never>((_, reject) => setTimeout(() => reject(new Error('caption_timeout')), 40_000)),
          ]);
          rawText = (resp.text || '').trim();
          break;
        } catch (err) {
          if (attempt < attemptModels.length - 1 && isTransientGeminiError(err)) {
            await new Promise((r) => setTimeout(r, 1000));
            continue;
          }
          throw err;
        }
      }

      const parsed = safeExtractJsonObject(rawText) as { cues?: Array<{ startTime?: number | string; endTime?: number | string; text?: string }> } | null;
      if (parsed && Array.isArray(parsed.cues) && parsed.cues.length > 0) {
        const normalized = buildSubtitlesFromTranscriptJson(parsed.cues, startOffset, totalDur);
        allCues.push(...normalized);
      }
    } finally {
      if (fs.existsSync(tempAudio)) {
        try {
          fs.unlinkSync(tempAudio);
        } catch {
          // ignore
        }
      }
    }
  }

  const deduped = buildSubtitlesFromTranscriptJson(allCues, 0, totalDur);
  if (deduped.length === 0) {
    return {
      project,
      cueCount: 0,
      summary: 'لم يُرصد كلام واضح قابل للتفريغ في صوت الفيديو.',
    };
  }

  const applied = applyOperationsToVideoProject(
    projectId,
    [{ type: 'set_subtitles', cues: deduped }],
    { restartFromOriginal: false }
  );
  return {
    project: applied.project,
    cueCount: deduped.length,
    summary: `تم توليد وتركيب ${deduped.length} سطر ترجمة تلقائية (AI Captions) متزامنة مع الصوت${targetLang ? ` مترجمة إلى ${targetLang}` : ''}.`,
  };
}

export function startVideoRenderJob(
  projectId: string,
  format: VideoOutputFormat = 'mp4'
): VideoRenderJob {
  ensureStudioDirs();
  const project = loadVideoProject(projectId);
  if (!project || project.sources.length === 0) {
    throw new Error('لا يوجد مشروع فيديو صالح للتصدير');
  }

  const effectiveFormat: VideoOutputFormat = project.edit.extractAudioOnly ? 'mp3' : format;
  const inputPathsBySourceId: Record<string, string> = {};
  for (const src of project.sources) {
    const p = resolveInside(UPLOADS_DIR, src.filename);
    if (!p || !fs.existsSync(p)) {
      throw new Error(`ملف المصدر غير متوفر على الخادم: ${src.originalName}`);
    }
    inputPathsBySourceId[src.id] = p;
  }

  let bgAudioPath: string | undefined;
  if (project.edit.bgAudioTrack) {
    const bp = resolveInside(UPLOADS_DIR, project.edit.bgAudioTrack.filename);
    if (bp && fs.existsSync(bp)) bgAudioPath = bp;
  }

  const jobId = `job_${crypto.randomBytes(6).toString('hex')}`;
  const outputFilename = `${project.id}_${jobId}.${effectiveFormat}`;
  const outputPath = resolveInside(OUTPUTS_DIR, outputFilename);
  if (!outputPath) throw new Error('مسار التصدير غير صالح');

  let assFilePath: string | undefined;
  const hasWatermark = Boolean(project.edit.effects.watermarkText && project.edit.effects.watermarkText.trim());
  if (
    effectiveFormat !== 'mp3' &&
    (project.edit.textOverlays.length > 0 || project.edit.subtitles.length > 0 || hasWatermark)
  ) {
    const primary = project.sources[0];
    const assContent = buildAssSubtitleFile(
      project.edit.textOverlays,
      project.edit.subtitles,
      primary?.width || 1280,
      primary?.height || 720,
      project.edit.effects.watermarkText
    );
    const ap = resolveInside(OUTPUTS_DIR, `${jobId}.ass`);
    if (ap) {
      fs.writeFileSync(ap, assContent, 'utf8');
      assFilePath = ap;
    }
  }

  const imageOverlayPathsById: Record<string, string> = {};
  for (const img of project.edit.imageOverlays ?? []) {
    const ip = resolveInside(UPLOADS_DIR, img.filename);
    if (ip && fs.existsSync(ip)) {
      imageOverlayPathsById[img.id] = ip;
    }
  }

  const plan = buildFfmpegRenderPlan(project, {
    inputPathsBySourceId,
    imageOverlayPathsById,
    bgAudioPath,
    assFilePath,
    outputPath,
    outputFormat: effectiveFormat,
  });

  const translateFfmpegError = (stderr: string, code: number | null): string => {
    if (code === null) {
      return 'توقفت المعالجة بسبب استهلاك الذاكرة أثناء تصدير فيديو طويل. أعد المحاولة بعد تقليل الفلاتر الثقيلة.';
    }
    const low = stderr.toLowerCase();
    if (low.includes('too many packets buffered')) {
      return 'تعارض توقيت الإطارات/الصوت في الفيديو الطويل (تمت إعادة المحاولة بوضع الأمان).';
    }
    if (low.includes('no space left')) {
      return 'المساحة المؤقتة على الخادم غير كافية لتصدير هذا الفيديو.';
    }
    if (low.includes('moov atom not found') || low.includes('invalid data found')) {
      return 'جزء من ملف الفيديو تالف أو غير مكتمل. جرّب إعادة رفعه بصيغة MP4 (H.264).';
    }
    if (low.includes('could not find tag for codec')) {
      return 'ترميز الفيديو الأصلي غير متوافق مع النسخ السريع إلى MP4.';
    }
    return stderr.trim().split('\n').slice(-2).join(' ') || `فشل التصدير (code ${code})`;
  };

  type AttemptOpts = { forceReencode?: boolean; safeMode?: boolean; skipAudio?: boolean };

  const attemptQueue: AttemptOpts[] = [{}];
  if (plan.usedFastCopy) {
    attemptQueue.push({ forceReencode: true });
  }
  attemptQueue.push({ forceReencode: true, safeMode: true });

  const initialJob: VideoRenderJob = {
    id: jobId,
    projectId: project.id,
    status: 'running',
    progress: 1,
    format: effectiveFormat,
    usedFastCopy: plan.usedFastCopy,
    outputFilename,
    downloadUrl: `/api/video/jobs/${jobId}/download`,
    startedAt: Date.now(),
    updatedAt: Date.now(),
  };

  renderJobs.set(jobId, initialJob);
  project.lastJob = initialJob;
  saveVideoProject(project);

  const cleanupAss = () => {
    if (assFilePath && fs.existsSync(assFilePath)) {
      try {
        fs.unlinkSync(assFilePath);
      } catch {
        // ignore
      }
    }
  };

  const cleanupPartialOutput = () => {
    if (fs.existsSync(outputPath)) {
      try {
        fs.unlinkSync(outputPath);
      } catch {
        // ignore
      }
    }
  };

  let lastSavedProgress = 0;

  const finalizeSuccess = async () => {
    const stat = fs.statSync(outputPath);
    const p = loadVideoProject(project.id);
    if (p && effectiveFormat !== 'mp3') {
      try {
        if (!p.originalSources) {
          p.originalSources = p.sources.map((s) => ({ ...s }));
        }
        const nextNum = (p.versionCounter ?? 0) + 1;
        const verId = `ver_${crypto.randomBytes(5).toString('hex')}`;
        const bakedFilename = `${verId}.${effectiveFormat}`;
        const bakedPath = resolveInside(UPLOADS_DIR, bakedFilename);
        if (bakedPath) {
          // Hard-link to avoid duplicating large rendered MP4 files on disk; fall back to copy across filesystems.
          try {
            await fs.promises.unlink(bakedPath).catch(() => {});
            await fs.promises.link(outputPath, bakedPath);
          } catch {
            await fs.promises.copyFile(outputPath, bakedPath);
          }
          const meta = await probeMediaFile(bakedPath);
          const bakedStat = await fs.promises.stat(bakedPath);
          const bakedAsset: VideoSourceAsset = {
            id: verId,
            originalName: `${p.title}_v${nextNum}.${effectiveFormat}`,
            filename: bakedFilename,
            mimeType: effectiveFormat === 'webm' ? 'video/webm' : 'video/mp4',
            sizeBytes: bakedStat.size,
            duration: meta.duration,
            width: meta.width,
            height: meta.height,
            fps: meta.fps,
            hasAudio: meta.hasAudio,
            codec: meta.codec,
          };
          const summaries =
            p.pendingDeltaSummaries && p.pendingDeltaSummaries.length > 0
              ? [...p.pendingDeltaSummaries]
              : buildActiveEditsList(p.edit).map((e) => e.label);
          const newVersion: VideoEditVersion = {
            id: verId,
            number: nextNum,
            label: `النسخة ${nextNum}`,
            createdAt: Date.now(),
            sourceAsset: bakedAsset,
            appliedSummaries: summaries,
            parentVersionId: p.activeVersionId || 'original',
            renderJobId: initialJob.id,
            downloadUrl: `/api/video/jobs/${initialJob.id}/download`,
          };
          p.versions = [...(p.versions ?? []), newVersion].slice(-12);
          p.versionCounter = nextNum;
          p.activeVersionId = verId;
          // Rebase current working source onto baked asset with a clean edit slate
          // BEFORE marking job completed so no reader can race and see the old original!
          p.sources = [{ ...bakedAsset }];
          p.edit = createDefaultEditState(bakedAsset);
          p.pendingDeltaSummaries = [];
        }
      } catch {
        // Keep completed render even if checkpoint copy encounters an issue
      }
    }
    initialJob.status = 'completed';
    initialJob.progress = 100;
    initialJob.outputSizeBytes = stat.size;
    initialJob.updatedAt = Date.now();
    initialJob.finishedAt = Date.now();
    if (p) {
      p.lastJob = initialJob;
      saveVideoProject(p);
    }
    cleanupAss();
  };

  const runAttempt = (attemptIndex: number) => {
    if (initialJob.status === 'cancelled') {
      cleanupAss();
      cleanupPartialOutput();
      return;
    }
    const opts = attemptQueue[attemptIndex];
    let currentPlan;
    try {
      currentPlan =
        attemptIndex === 0
          ? plan
          : buildFfmpegRenderPlan(project, {
              inputPathsBySourceId,
              imageOverlayPathsById,
              bgAudioPath,
              assFilePath: opts.safeMode ? undefined : assFilePath,
              outputPath,
              outputFormat: effectiveFormat,
              forceReencode: opts.forceReencode,
              safeMode: opts.safeMode,
              skipAudio: opts.skipAudio,
            });
    } catch (err) {
      cleanupAss();
      initialJob.status = 'failed';
      initialJob.error = err instanceof Error ? err.message : 'تعذر بناء أمر التصدير';
      initialJob.updatedAt = Date.now();
      initialJob.finishedAt = Date.now();
      const p = loadVideoProject(project.id);
      if (p) {
        p.lastJob = initialJob;
        saveVideoProject(p);
      }
      return;
    }

    if (attemptIndex > 0) {
      cleanupPartialOutput();
      initialJob.usedFastCopy = false;
      initialJob.progress = Math.max(1, Math.min(initialJob.progress, 5));
      initialJob.updatedAt = Date.now();
    }

    const proc = spawn('ffmpeg', currentPlan.args, { shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    activeJobProcesses.set(jobId, proc);

    let stderrTail = '';
    const expectedUs = Math.max(100_000, currentPlan.expectedDuration * 1_000_000);
    let stdoutBuf = '';

    proc.stdout.on('data', (chunk: Buffer) => {
      stdoutBuf += chunk.toString('utf8');
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() ?? '';
      for (const line of lines) {
        const m = line.match(/^out_time_us=(-?\d+)/) || line.match(/^out_time_ms=(-?\d+)/);
        if (m) {
          const val = Number(m[1]);
          if (Number.isFinite(val) && val > 0) {
            const pct = Math.min(99, Math.max(1, Math.round((val / expectedUs) * 100)));
            initialJob.progress = Math.max(initialJob.progress, pct);
            initialJob.updatedAt = Date.now();
            if (initialJob.progress - lastSavedProgress >= 10) {
              lastSavedProgress = initialJob.progress;
              const p = loadVideoProject(project.id);
              if (p) {
                p.lastJob = initialJob;
                saveVideoProject(p);
              }
            }
          }
        } else if (line.trim() === 'progress=end') {
          initialJob.progress = 99;
          initialJob.updatedAt = Date.now();
        }
      }
    });

    proc.stderr.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-3000);
    });

    proc.on('error', (err) => {
      activeJobProcesses.delete(jobId);
      cleanupAss();
      initialJob.status = 'failed';
      initialJob.error = err.message;
      initialJob.updatedAt = Date.now();
      initialJob.finishedAt = Date.now();
      const p = loadVideoProject(project.id);
      if (p) {
        p.lastJob = initialJob;
        saveVideoProject(p);
      }
    });

    proc.on('close', (code) => {
      activeJobProcesses.delete(jobId);
      if (initialJob.status === 'cancelled') {
        cleanupAss();
        cleanupPartialOutput();
        return;
      }
      if (code === 0 && fs.existsSync(outputPath) && fs.statSync(outputPath).size > 0) {
        void finalizeSuccess();
        return;
      }

      // Auto-detect audio stream failure and add a skipAudio fallback before giving up
      const lowErr = stderrTail.toLowerCase();
      if (
        !opts.skipAudio &&
        effectiveFormat !== 'mp3' &&
        (lowErr.includes('matches no streams') ||
          lowErr.includes('error while decoding stream') ||
          lowErr.includes('aresample') ||
          lowErr.includes('audio')) &&
        !attemptQueue.some((a) => a.skipAudio)
      ) {
        attemptQueue.push({ forceReencode: true, safeMode: true, skipAudio: true });
      }

      if (attemptIndex + 1 < attemptQueue.length) {
        console.warn(
          `[video-studio] Render attempt ${attemptIndex + 1} failed for ${jobId} (code=${code}); retrying fallback ${attemptIndex + 2}/${attemptQueue.length}...`
        );
        runAttempt(attemptIndex + 1);
        return;
      }

      cleanupAss();
      cleanupPartialOutput();
      initialJob.status = 'failed';
      initialJob.error = translateFfmpegError(stderrTail, code);
      initialJob.updatedAt = Date.now();
      initialJob.finishedAt = Date.now();
      const p = loadVideoProject(project.id);
      if (p) {
        p.lastJob = initialJob;
        saveVideoProject(p);
      }
    });
  };

  runAttempt(0);
  return initialJob;
}

export function getVideoRenderJob(jobId: string): VideoRenderJob | null {
  if (!isSafeId(jobId)) return null;
  const cached = renderJobs.get(jobId);
  if (cached) return cached;
  // Recover completed jobs from project metadata after restart
  for (const proj of listVideoProjects()) {
    if (proj.lastJob && proj.lastJob.id === jobId) {
      return proj.lastJob;
    }
  }
  return null;
}

export async function importExternalAssetToVideoProject(
  projectId: string,
  options: {
    url: string;
    kind: 'music' | 'image' | 'video';
    volume?: number;
    loop?: boolean;
    startTime?: number;
    endTime?: number;
    x?: number;
    y?: number;
    widthPct?: number;
    opacity?: number;
  }
): Promise<{ project: VideoProject; summary: string }> {
  const project = loadVideoProject(projectId);
  if (!project) throw new Error('مشروع الفيديو غير موجود');
  const safeUrlStr = sanitizeExternalUrl(options.url);
  if (!safeUrlStr) throw new Error('الرابط غير صالح. يرجى استخدام رابط http/https مباشر.');
  const parsed = new URL(safeUrlStr);
  if (isRestrictedNetworkHost(parsed.hostname)) {
    throw new Error('غير مسموح باستيراد روابط داخلية أو محلية.');
  }

  const maxBytes = options.kind === 'video' ? 120 * 1024 * 1024 : 30 * 1024 * 1024;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 45_000);
  let tempPath = '';
  try {
    const resp = await fetch(safeUrlStr, {
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'User-Agent': 'NawaVideoStudio/1.0' },
    });
    if (!resp.ok) throw new Error(`تعذر تحميل الملف الخارجي (HTTP ${resp.status}).`);
    // Re-check final redirected host against SSRF guard
    if (resp.url) {
      const finalHost = new URL(resp.url).hostname;
      if (isRestrictedNetworkHost(finalHost)) {
        throw new Error('تم حظر التوجيه إلى عنوان داخلي.');
      }
    }
    const contentType = (resp.headers.get('content-type') || '').toLowerCase();
    const urlPathExt = path.extname(parsed.pathname).toLowerCase();
    let ext = urlPathExt;
    if (options.kind === 'music') {
      if (!ALLOWED_AUDIO_EXTS.has(ext)) {
        ext = contentType.includes('wav') ? '.wav' : contentType.includes('ogg') ? '.ogg' : contentType.includes('m4a') || contentType.includes('aac') ? '.m4a' : '.mp3';
      }
    } else if (options.kind === 'image') {
      if (!ALLOWED_IMAGE_EXTS.has(ext)) {
        ext = contentType.includes('png') ? '.png' : contentType.includes('webp') ? '.webp' : contentType.includes('gif') ? '.gif' : '.jpg';
      }
    } else {
      if (!ALLOWED_VIDEO_EXTS.has(ext)) {
        ext = contentType.includes('webm') ? '.webm' : contentType.includes('quicktime') ? '.mov' : '.mp4';
      }
    }

    ensureStudioDirs();
    const assetId = `ext_${crypto.randomBytes(6).toString('hex')}`;
    const filename = `${assetId}${ext}`;
    const finalPath = resolveInside(UPLOADS_DIR, filename);
    if (!finalPath) throw new Error('مسار الحفظ غير صالح');
    tempPath = finalPath;

    const reader = resp.body?.getReader();
    if (!reader) throw new Error('الاستجابة فارغة');
    const out = fs.createWriteStream(finalPath);
    let written = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          written += value.byteLength;
          if (written > maxBytes) {
            throw new Error('حجم الملف الخارجي يتجاوز الحد المسموح.');
          }
          await new Promise<void>((resolve, reject) => {
            out.write(value, (err) => (err ? reject(err) : resolve()));
          });
        }
      }
    } finally {
      out.end();
      await new Promise<void>((resolve) => out.once('close', () => resolve()));
    }
    if (written <= 0) throw new Error('الملف المحمّل فارغ.');

    const displayName = path.basename(parsed.pathname).slice(0, 80) || `${options.kind}${ext}`;
    if (options.kind === 'music') {
      const meta = await probeMediaFile(finalPath).catch(() => ({ duration: 0 }));
      project.edit.bgAudioTrack = {
        id: assetId,
        filename,
        originalName: displayName,
        duration: meta.duration || 0,
        volume: Math.max(0.05, Math.min(2, Number(options.volume ?? 0.35))),
        startTime: Math.max(0, Number(options.startTime ?? 0)),
        loop: options.loop !== false,
      };
      const summary = `تم استيراد موسيقى خارجية (${displayName})`;
      project.pendingDeltaSummaries = [...(project.pendingDeltaSummaries ?? []), summary].slice(-30);
      saveVideoProject(project);
      return { project, summary };
    }

    if (options.kind === 'image') {
      const imgs = project.edit.imageOverlays ?? [];
      imgs.push({
        id: assetId,
        filename,
        originalName: displayName,
        x: Math.max(0, Math.min(100, Number(options.x ?? 50))),
        y: Math.max(0, Math.min(100, Number(options.y ?? 12))),
        widthPct: Math.max(5, Math.min(100, Number(options.widthPct ?? 26))),
        opacity: Math.max(0.1, Math.min(1, Number(options.opacity ?? 0.95))),
        startTime: options.startTime !== undefined ? Math.max(0, Number(options.startTime)) : undefined,
        endTime: options.endTime !== undefined && options.endTime > (options.startTime ?? 0) ? Number(options.endTime) : undefined,
      });
      project.edit.imageOverlays = imgs;
      const summary = `تم استيراد صورة/ملصق خارجي (${displayName})`;
      project.pendingDeltaSummaries = [...(project.pendingDeltaSummaries ?? []), summary].slice(-30);
      saveVideoProject(project);
      return { project, summary };
    }

    // Video clip merge
    const meta = await probeMediaFile(finalPath);
    const stat = await fs.promises.stat(finalPath);
    const asset: VideoSourceAsset = {
      id: assetId,
      originalName: displayName,
      filename,
      mimeType: ext === '.webm' ? 'video/webm' : 'video/mp4',
      sizeBytes: stat.size,
      duration: meta.duration,
      width: meta.width,
      height: meta.height,
      fps: meta.fps,
      hasAudio: meta.hasAudio,
      codec: meta.codec,
    };
    project.sources.push(asset);
    if (!project.originalSources) {
      project.originalSources = project.sources.map((s) => ({ ...s }));
    }
    project.edit.segments.push({
      id: nextEditorId('seg'),
      sourceId: asset.id,
      sourceLabel: asset.originalName,
      startTime: 0,
      endTime: asset.duration,
    });
    const summary = `تم استيراد ودمج مقطع فيديو خارجي (${displayName})`;
    project.pendingDeltaSummaries = [...(project.pendingDeltaSummaries ?? []), summary].slice(-30);
    saveVideoProject(project);
    return { project, summary };
  } catch (err) {
    if (tempPath && fs.existsSync(tempPath)) {
      try {
        fs.unlinkSync(tempPath);
      } catch {
        // ignore
      }
    }
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}

export function runProAutoMontageOnProject(
  projectId: string,
  style: 'cinematic' | 'reels' | 'clean_fix' | 'dynamic' = 'dynamic',
  format: VideoOutputFormat = 'mp4',
  opts?: { aspectRatio?: VideoAspectRatio; pace?: 'fast' | 'normal' | 'chill'; customOps?: VideoEditOperation[] }
): { project: VideoProject; job: VideoRenderJob; appliedSummaries: string[] } {
  const ops: VideoEditOperation[] = [];
  if (opts?.customOps && opts.customOps.length > 0) {
    ops.push(...opts.customOps);
  } else {
    const silenceMin = opts?.pace === 'fast' ? 0.55 : opts?.pace === 'chill' ? 1.4 : style === 'reels' ? 0.7 : 0.95;
    if (style === 'cinematic') {
      ops.push(
        { type: 'remove_silences', minDuration: silenceMin },
        { type: 'fix_fast_motion', mode: 'balanced', cutExtremeGlitches: true },
        { type: 'set_filter', preset: 'teal_orange' },
        { type: 'adjust_color', patch: { contrast: 1.14, saturation: 1.08, vignette: 0.3, sharpen: 0.35 } },
        { type: 'set_effects', patch: { letterbox: true, fadeIn: 0.6, fadeOut: 0.6, fadeColor: '#000000', ...(opts?.aspectRatio ? { aspectRatio: opts.aspectRatio } : {}) } },
        { type: 'set_audio', patch: { normalize: true, compressor: true, denoise: true } }
      );
    } else if (style === 'reels') {
      ops.push(
        { type: 'remove_silences', minDuration: silenceMin },
        { type: 'remove_fast_motion_glitches' },
        { type: 'set_filter', preset: 'vivid' },
        { type: 'adjust_color', patch: { contrast: 1.12, saturation: 1.22, sharpen: 0.45 } },
        { type: 'set_effects', patch: { aspectRatio: opts?.aspectRatio || '9:16', zoom: 1.05, fadeIn: 0.25, fadeOut: 0.3 } },
        { type: 'set_audio', patch: { normalize: true, compressor: true } }
      );
    } else if (style === 'clean_fix') {
      ops.push(
        { type: 'remove_silences', minDuration: silenceMin },
        { type: 'remove_freeze_and_black' },
        { type: 'fix_fast_motion', mode: 'balanced', cutExtremeGlitches: true },
        { type: 'stabilize_video', strength: 0.5 },
        { type: 'deflicker_video', enabled: true },
        { type: 'denoise_video', strength: 0.35 },
        { type: 'adjust_color', patch: { autoLevels: true, sharpen: 0.3 } },
        { type: 'set_audio', patch: { normalize: true, denoise: true, declick: true } },
        ...(opts?.aspectRatio ? [{ type: 'set_effects' as const, patch: { aspectRatio: opts.aspectRatio } }] : [])
      );
    } else {
      ops.push(
        { type: 'remove_silences', minDuration: silenceMin },
        { type: 'fix_fast_motion', mode: 'light', cutExtremeGlitches: true },
        { type: 'set_filter', preset: 'cinematic' },
        { type: 'adjust_color', patch: { contrast: 1.1, saturation: 1.12, sharpen: 0.35 } },
        { type: 'set_effects', patch: { fadeIn: 0.35, fadeOut: 0.4, ...(opts?.aspectRatio ? { aspectRatio: opts.aspectRatio } : {}) } },
        { type: 'set_audio', patch: { normalize: true, compressor: true } }
      );
    }
  }
  const applied = applyOperationsToVideoProject(projectId, ops, { restartFromOriginal: false });
  const job = startVideoRenderJob(projectId, format);
  const fresh = loadVideoProject(projectId) || applied.project;
  return { project: fresh, job, appliedSummaries: applied.appliedSummaries };
}

export function registerVideoStudioRoutes(
  app: Express,
  getAiClient: () => GoogleGenAI | null,
  modelName = DEFAULT_ANALYSIS_MODEL
): void {
  ensureStudioDirs();

  // List projects
  app.get('/api/video/projects', (_req: Request, res: Response) => {
    res.json({ projects: listVideoProjects() });
  });

  // Get single project
  app.get('/api/video/:id', (req: Request, res: Response) => {
    const project = loadVideoProject(req.params.id);
    if (!project) return res.status(404).json({ error: 'مشروع الفيديو غير موجود' });
    res.json({ project });
  });

  // Update project edit state / title
  app.patch('/api/video/:id', (req: Request, res: Response) => {
    const project = loadVideoProject(req.params.id);
    if (!project) return res.status(404).json({ error: 'مشروع الفيديو غير موجود' });
    const body = req.body as { title?: string; edit?: VideoEditState; operations?: VideoEditOperation[] };
    if (typeof body.title === 'string' && body.title.trim()) {
      project.title = body.title.trim().slice(0, 120);
    }
    if (body.edit && typeof body.edit === 'object') {
      project.edit = body.edit;
    }
    if (Array.isArray(body.operations) && body.operations.length > 0) {
      const { state } = applyVideoEditOperations(project.edit, body.operations, project.analysis);
      project.edit = state;
    }
    saveVideoProject(project);
    res.json({ project });
  });

  // Delete project & its files
  app.delete('/api/video/:id', (req: Request, res: Response) => {
    const project = loadVideoProject(req.params.id);
    if (!project) return res.status(404).json({ error: 'مشروع الفيديو غير موجود' });
    const filesToDelete = new Set<string>();
    for (const src of project.sources) filesToDelete.add(src.filename);
    for (const src of project.originalSources ?? []) filesToDelete.add(src.filename);
    for (const ver of project.versions ?? []) {
      if (ver.sourceAsset?.filename) filesToDelete.add(ver.sourceAsset.filename);
    }
    for (const img of project.edit.imageOverlays ?? []) {
      if (img.filename) filesToDelete.add(img.filename);
    }
    for (const fname of filesToDelete) {
      const p = resolveInside(UPLOADS_DIR, fname);
      if (p && fs.existsSync(p)) {
        try {
          fs.unlinkSync(p);
        } catch {
          // ignore
        }
      }
    }
    if (project.edit.bgAudioTrack) {
      const bp = resolveInside(UPLOADS_DIR, project.edit.bgAudioTrack.filename);
      if (bp && fs.existsSync(bp)) {
        try {
          fs.unlinkSync(bp);
        } catch {
          // ignore
        }
      }
    }
    if (project.analysis?.keyframes) {
      for (const kf of project.analysis.keyframes) {
        const tp = resolveInside(THUMBS_DIR, kf.filename);
        if (tp && fs.existsSync(tp)) {
          try {
            fs.unlinkSync(tp);
          } catch {
            // ignore
          }
        }
      }
    }
    const jp = projectJsonPath(project.id);
    if (jp && fs.existsSync(jp)) fs.unlinkSync(jp);
    res.json({ ok: true });
  });

  // Chunked upload: Init (supports 3+ hour multi-GB files, parallel indexed chunks)
  app.post('/api/video/upload/init', (req: Request, res: Response) => {
    ensureStudioDirs();
    pruneStaleUploadSessions();
    const body = req.body as {
      filename?: string;
      mimeType?: string;
      sizeBytes?: number;
      mode?: 'new_project' | 'merge_clip' | 'audio_track';
      projectId?: string;
    };
    const totalSize = Number(body.sizeBytes || 0);
    if (!Number.isFinite(totalSize) || totalSize <= 0 || totalSize > MAX_UPLOAD_BYTES) {
      return res.status(400).json({ error: 'حجم الملف غير صالح أو يتجاوز الحد المسموح (12GB).' });
    }
    const mode = body.mode === 'merge_clip' || body.mode === 'audio_track' ? body.mode : 'new_project';
    if (mode !== 'new_project' && (!isSafeId(body.projectId) || !loadVideoProject(body.projectId))) {
      return res.status(404).json({ error: 'مشروع الفيديو الهدف غير موجود' });
    }
    const originalName = sanitizeOriginalName(body.filename, mode === 'audio_track' ? 'audio.mp3' : 'video.mp4');
    const ext =
      mode === 'audio_track'
        ? pickSafeExt(originalName, ALLOWED_AUDIO_EXTS, '.mp3')
        : pickSafeExt(originalName, ALLOWED_VIDEO_EXTS, '.mp4');

    const uploadId = `upl_${crypto.randomBytes(8).toString('hex')}`;
    const tempPath = resolveInside(CHUNKS_DIR, `${uploadId}${ext}.part`);
    if (!tempPath) return res.status(400).json({ error: 'تعذر تجهيز مسار الرفع' });

    try {
      fs.writeFileSync(tempPath, Buffer.alloc(0));
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر إنشاء ملف الرفع المؤقت' });
    }

    const now = Date.now();
    const session: UploadSession = {
      uploadId,
      projectId: mode === 'new_project' ? null : (body.projectId as string),
      mode,
      originalName,
      mimeType: typeof body.mimeType === 'string' ? body.mimeType : mode === 'audio_track' ? 'audio/mpeg' : 'video/mp4',
      totalSize,
      receivedBytes: 0,
      receivedChunks: new Set<number>(),
      tempPath,
      ext,
      createdAt: now,
      updatedAt: now,
    };
    uploadSessions.set(uploadId, session);
    saveUploadSessionMeta(session);
    res.json({ uploadId, chunkSizeBytes: 512 * 1024 });
  });

  // Shared helper for writing a video upload chunk (raw binary OR base64 JSON fallback)
  async function writeVideoUploadChunk(
    uploadId: string,
    chunk: Buffer,
    rawOffset: unknown,
    rawIndex: unknown,
    res: Response
  ): Promise<void> {
    const session = loadUploadSession(uploadId);
    if (!session) {
      res.status(404).json({ error: 'جلسة الرفع غير موجودة أو انتهت' });
      return;
    }
    if (chunk.length === 0) {
      res.status(400).json({ error: 'الجزء المرسل فارغ' });
      return;
    }
    const hasOffset = rawOffset !== undefined && rawOffset !== '';
    const offset = hasOffset ? Number(rawOffset) : session.receivedBytes;
    const chunkIndex = rawIndex !== undefined && rawIndex !== '' ? Number(rawIndex) : Math.floor(offset / Math.max(1, chunk.length));

    if (!Number.isFinite(offset) || offset < 0 || offset + chunk.length > session.totalSize + 1024 * 1024) {
      res.status(400).json({ error: 'إزاحة الجزء غير صالحة' });
      return;
    }
    if (offset + chunk.length > MAX_UPLOAD_BYTES) {
      res.status(413).json({ error: 'تجاوز الملف الحد الأقصى للحجم' });
      return;
    }

    let handle: fs.promises.FileHandle | null = null;
    try {
      handle = await fs.promises.open(session.tempPath, 'r+');
      await handle.write(chunk, 0, chunk.length, offset);
      session.updatedAt = Date.now();
      if (!session.receivedChunks.has(chunkIndex)) {
        session.receivedChunks.add(chunkIndex);
        session.receivedBytes = Math.min(session.totalSize, session.receivedBytes + chunk.length);
      }
      saveUploadSessionMeta(session);
      res.json({
        ok: true,
        chunkIndex,
        receivedBytes: session.receivedBytes,
        totalSize: session.totalSize,
        percent: Math.min(100, Math.round((session.receivedBytes / session.totalSize) * 100)),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'فشل كتابة جزء الملف' });
    } finally {
      if (handle) {
        await handle.close().catch(() => {});
      }
    }
  }

  // Chunked upload: Write raw binary chunk at exact byte offset (async, idempotent on retry!)
  app.post(
    '/api/video/upload/chunk',
    express.raw({ type: '*/*', limit: '12mb' }),
    async (req: Request, res: Response) => {
      const uploadId = String(req.query.uploadId || req.headers['x-upload-id'] || '');
      const chunk = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      await writeVideoUploadChunk(
        uploadId,
        chunk,
        req.query.offset ?? req.headers['x-chunk-offset'],
        req.query.chunkIndex ?? req.headers['x-chunk-index'],
        res
      );
    }
  );

  // Chunked upload JSON base64 fallback (for mobile proxies / WebViews that strip octet-stream binary bodies)
  app.post('/api/video/upload/chunk-json', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as {
      uploadId?: string;
      chunkIndex?: number;
      offset?: number;
      data?: string;
    };
    const uploadId = String(body.uploadId || '');
    const b64 = typeof body.data === 'string' ? body.data : '';
    if (!uploadId || !b64) {
      return res.status(400).json({ error: 'بيانات الجزء المرسل ناقصة.' });
    }
    const chunk = Buffer.from(b64, 'base64');
    await writeVideoUploadChunk(uploadId, chunk, body.offset, body.chunkIndex, res);
  });

  // Chunked upload: Abort and clean temp file
  app.post('/api/video/upload/abort', (req: Request, res: Response) => {
    const uploadId = String((req.body as { uploadId?: string })?.uploadId || '');
    removeUploadSession(uploadId, true);
    res.json({ ok: true });
  });

  // Chunked upload: Complete, verify all chunks & size, probe via ffprobe (repair if needed), and attach to project
  app.post('/api/video/upload/complete', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { uploadId?: string; totalChunks?: number };
    const uploadId = String(body.uploadId || '');
    const session = loadUploadSession(uploadId);
    if (!session) return res.status(404).json({ error: 'جلسة الرفع غير موجودة' });

    // Verify chunk completeness before consuming/deleting session so client can re-send missing chunks!
    const expectedChunks = Number.isFinite(body.totalChunks) && (body.totalChunks as number) > 0
      ? Math.floor(body.totalChunks as number)
      : Math.max(1, Math.ceil(session.totalSize / (512 * 1024)));
    if (body.totalChunks && session.receivedChunks.size < expectedChunks) {
      const missingChunks: number[] = [];
      for (let i = 0; i < expectedChunks; i++) {
        if (!session.receivedChunks.has(i)) missingChunks.push(i);
      }
      if (missingChunks.length > 0) {
        return res.status(409).json({
          error: `أجزاء مفقودة من الفيديو (${missingChunks.length}) — جارٍ إعادة إرسالها تلقائياً.`,
          missingChunks,
          receivedCount: session.receivedChunks.size,
          expectedChunks,
        });
      }
    }

    try {
      const tempStat = await fs.promises.stat(session.tempPath);
      if (tempStat.size <= 0) {
        removeUploadSession(uploadId, true);
        return res.status(422).json({ error: 'ملف الفيديو المرفوع فارغ.' });
      }
      if (session.totalSize > 0 && tempStat.size < session.totalSize) {
        const missingChunks: number[] = [];
        const chunkEst = Math.max(1, Math.ceil(session.totalSize / expectedChunks));
        for (let i = 0; i < expectedChunks; i++) {
          if (!session.receivedChunks.has(i)) missingChunks.push(i);
        }
        return res.status(409).json({
          error: `الفيديو ناقص (${tempStat.size} من ${session.totalSize} بايت).`,
          missingChunks: missingChunks.length > 0 ? missingChunks : [Math.floor(tempStat.size / chunkEst)],
        });
      }
    } catch {
      removeUploadSession(uploadId, true);
      return res.status(422).json({ error: 'تعذر قراءة ملف الفيديو المؤقت على الخادم.' });
    }

    removeUploadSession(uploadId, false);

    let finalPath: string | null = null;
    try {
      const assetId = `${session.mode === 'audio_track' ? 'aud' : 'src'}_${crypto.randomBytes(6).toString('hex')}`;
      const finalFilename = `${assetId}${session.ext}`;
      finalPath = resolveInside(UPLOADS_DIR, finalFilename);
      if (!finalPath) throw new Error('مسار الملف النهائي غير صالح');

      // Use rename when same filesystem, fallback to copy+unlink for safety
      try {
        await fs.promises.rename(session.tempPath, finalPath);
      } catch {
        await fs.promises.copyFile(session.tempPath, finalPath);
        await fs.promises.unlink(session.tempPath).catch(() => {});
      }

      const stat = await fs.promises.stat(finalPath);
      if (stat.size <= 0) {
        throw new Error('ملف الفيديو المرفوع فارغ.');
      }

      let meta = await probeMediaFile(finalPath);
      if ((!meta.valid || meta.duration <= 0) && session.mode !== 'audio_track') {
        const repairedPath = `${finalPath}.repaired.mp4`;
        const repaired = await tryRemuxRepairMedia(finalPath, repairedPath);
        if (repaired) {
          const repairedMeta = await probeMediaFile(repairedPath);
          if (repairedMeta.valid && repairedMeta.duration > 0) {
            await fs.promises.rename(repairedPath, finalPath);
            meta = repairedMeta;
          } else {
            await fs.promises.unlink(repairedPath).catch(() => {});
          }
        }
      }

      if (!meta.valid || meta.duration <= 0) {
        await fs.promises.unlink(finalPath).catch(() => {});
        return res.status(422).json({
          error: 'تعذر قراءة مدة الفيديو أو تلف أثناء الرفع. جرّب إعادة إرساله بصيغة MP4 (H.264) أو انتظر اكتمال الرفع 100%.',
        });
      }

      if (session.mode === 'audio_track' && session.projectId) {
        const project = loadVideoProject(session.projectId);
        if (!project) throw new Error('مشروع الفيديو غير موجود');
        project.edit.bgAudioTrack = {
          id: assetId,
          filename: finalFilename,
          originalName: session.originalName,
          duration: meta.duration,
          volume: 0.35,
          startTime: 0,
          loop: true,
        };
        saveVideoProject(project);
        return res.json({ project });
      }

      const sourceAsset: VideoSourceAsset = {
        id: assetId,
        originalName: session.originalName,
        filename: finalFilename,
        mimeType: session.mimeType,
        sizeBytes: stat.size,
        duration: meta.duration,
        width: meta.width,
        height: meta.height,
        fps: meta.fps,
        hasAudio: meta.hasAudio,
        codec: meta.codec,
      };

      if (session.mode === 'merge_clip' && session.projectId) {
        const project = loadVideoProject(session.projectId);
        if (!project) throw new Error('مشروع الفيديو غير موجود');
        project.sources.push(sourceAsset);
        if (!project.originalSources) {
          project.originalSources = project.sources.map((s) => ({ ...s }));
        } else {
          project.originalSources.push({ ...sourceAsset });
        }
        project.edit.segments.push({
          id: nextEditorId('seg'),
          sourceId: sourceAsset.id,
          sourceLabel: sourceAsset.originalName,
          startTime: 0,
          endTime: sourceAsset.duration,
        });
        saveVideoProject(project);
        return res.json({ project });
      }

      // New project
      const projectId = `vid_${crypto.randomBytes(6).toString('hex')}`;
      const project: VideoProject = {
        id: projectId,
        title: session.originalName.replace(/\.[^.]+$/, '') || 'فيديو جديد',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        sources: [sourceAsset],
        originalSources: [{ ...sourceAsset }],
        edit: createDefaultEditState(sourceAsset),
        versions: [],
        activeVersionId: 'original',
        versionCounter: 0,
      };
      saveVideoProject(project);
      return res.json({ project });
    } catch (err) {
      if (fs.existsSync(session.tempPath)) {
        try {
          fs.unlinkSync(session.tempPath);
        } catch {
          // ignore
        }
      }
      return res.status(500).json({ error: err instanceof Error ? err.message : 'فشل معالجة ملف الفيديو المرفوع' });
    }
  });

  // Version history routes (incremental editing checkpoints)
  app.get('/api/video/:id/versions', (req: Request, res: Response) => {
    const project = loadVideoProject(req.params.id);
    if (!project) return res.status(404).json({ error: 'مشروع الفيديو غير موجود' });
    res.json({
      activeVersionId: project.activeVersionId || 'original',
      versions: project.versions ?? [],
      originalDuration: project.originalSources?.[0]?.duration ?? project.sources[0]?.duration ?? 0,
    });
  });

  app.post('/api/video/:id/version', (req: Request, res: Response) => {
    try {
      const versionId = String((req.body as { versionId?: string })?.versionId || 'original');
      const project = rebaseProjectToBakedVersion(req.params.id, versionId);
      res.json({ project, videoResult: buildChatVideoResult(project) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تبديل نسخة الفيديو' });
    }
  });

  app.post('/api/video/:id/reset-to-original', (req: Request, res: Response) => {
    try {
      const project = resetProjectToOriginal(req.params.id);
      res.json({ project, videoResult: buildChatVideoResult(project) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر استعادة الفيديو الأصلي' });
    }
  });

  app.post('/api/video/:id/rebase-latest', (req: Request, res: Response) => {
    try {
      const project = rebaseProjectToBakedVersion(req.params.id);
      res.json({ project, videoResult: buildChatVideoResult(project) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر الانتقال لآخر نسخة' });
    }
  });

  // HTTP Range streaming (instant seek even inside 3+ hour videos!)
  app.get('/api/video/:id/stream', (req: Request, res: Response) => {
    const project = loadVideoProject(req.params.id);
    if (!project || project.sources.length === 0) {
      return res.status(404).end();
    }
    const sourceId = typeof req.query.sourceId === 'string' ? req.query.sourceId : project.sources[0].id;
    const source = project.sources.find((s) => s.id === sourceId) || project.sources[0];
    const filePath = resolveInside(UPLOADS_DIR, source.filename);
    if (!filePath || !fs.existsSync(filePath)) return res.status(404).end();

    const stat = fs.statSync(filePath);
    const total = stat.size;
    const range = req.headers.range;
    const contentType = source.mimeType || 'video/mp4';

    if (range) {
      const m = range.match(/bytes=(\d*)-(\d*)/);
      const start = m && m[1] ? Number(m[1]) : 0;
      const end = m && m[2] ? Math.min(Number(m[2]), total - 1) : Math.min(start + 8 * 1024 * 1024 - 1, total - 1);
      if (start >= total || start > end) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${total}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
        'Content-Type': contentType,
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      });
      fs.createReadStream(filePath, { start, end }).pipe(res);
    } else {
      res.writeHead(200, {
        'Content-Length': total,
        'Accept-Ranges': 'bytes',
        'Content-Type': contentType,
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      });
      fs.createReadStream(filePath).pipe(res);
    }
  });

  // Serve imported external image overlays safely for live editor preview
  app.get('/api/video/:id/overlay/:filename', (req: Request, res: Response) => {
    if (!isSafeId(req.params.id)) return res.status(400).end();
    const safeName = path.basename(req.params.filename);
    const ext = path.extname(safeName).toLowerCase();
    if (!ALLOWED_IMAGE_EXTS.has(ext)) return res.status(403).end();
    const filePath = resolveInside(UPLOADS_DIR, safeName);
    if (!filePath || !fs.existsSync(filePath)) return res.status(404).end();
    const mime =
      ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : ext === '.gif' ? 'image/gif' : 'image/jpeg';
    res.setHeader('Content-Type', mime);
    res.setHeader('Cache-Control', 'no-store');
    fs.createReadStream(filePath).pipe(res);
  });

  // Import external media asset (music, image overlay, or video clip) via safe URL
  app.post('/api/video/:id/import-url', async (req: Request, res: Response) => {
    try {
      const body = req.body as {
        url?: string;
        kind?: 'music' | 'image' | 'video';
        volume?: number;
        loop?: boolean;
        startTime?: number;
        endTime?: number;
        x?: number;
        y?: number;
        widthPct?: number;
        opacity?: number;
      };
      const result = await importExternalAssetToVideoProject(req.params.id, {
        url: String(body.url || ''),
        kind: body.kind === 'image' || body.kind === 'video' ? body.kind : 'music',
        volume: body.volume,
        loop: body.loop,
        startTime: body.startTime,
        endTime: body.endTime,
        x: body.x,
        y: body.y,
        widthPct: body.widthPct,
        opacity: body.opacity,
      });
      res.json({
        project: result.project,
        summary: result.summary,
        videoResult: buildChatVideoResult(result.project, { appliedSummaries: [result.summary] }),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر استيراد الملف الخارجي' });
    }
  });

  // Autonomous pro auto-montage pipeline (cuts silences/glitches, grades, stabilizes, normalizes, renders)
  app.post('/api/video/:id/auto-montage', (req: Request, res: Response) => {
    try {
      const body = req.body as { style?: 'cinematic' | 'reels' | 'clean_fix' | 'dynamic'; format?: VideoOutputFormat };
      const result = runProAutoMontageOnProject(req.params.id, body.style || 'dynamic', body.format || 'mp4');
      res.json({
        project: result.project,
        job: result.job,
        appliedSummaries: result.appliedSummaries,
        videoResult: buildChatVideoResult(result.project, {
          appliedSummaries: result.appliedSummaries,
          renderJob: result.job,
        }),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر تشغيل المونتاج الاحترافي' });
    }
  });

  // Keyframe thumbnail endpoint
  app.get('/api/video/:id/thumb/:name', (req: Request, res: Response) => {
    if (!isSafeId(req.params.id)) return res.status(400).end();
    const safeName = path.basename(req.params.name);
    if (!safeName.startsWith(`${req.params.id}_kf_`) || !safeName.endsWith('.jpg')) {
      return res.status(403).end();
    }
    const thumbPath = resolveInside(THUMBS_DIR, safeName);
    if (!thumbPath || !fs.existsSync(thumbPath)) return res.status(404).end();
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    fs.createReadStream(thumbPath).pipe(res);
  });

  // Deep analysis endpoint
  app.post('/api/video/:id/analyze', async (req: Request, res: Response) => {
    try {
      const report = await analyzeVideoProjectOnServer(req.params.id, getAiClient(), modelName);
      const project = loadVideoProject(req.params.id);
      res.json({
        analysis: report,
        project,
        videoResult: project ? buildChatVideoResult(project) : undefined,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'فشل تحليل الفيديو' });
    }
  });

  // Start async render job
  app.post('/api/video/:id/render', (req: Request, res: Response) => {
    try {
      const rawFmt = (req.body as { format?: string })?.format;
      const format: VideoOutputFormat = rawFmt === 'webm' || rawFmt === 'mp3' ? rawFmt : 'mp4';
      const job = startVideoRenderJob(req.params.id, format);
      res.json({ job });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر بدء تصدير الفيديو' });
    }
  });

  // Poll render job status
  app.get('/api/video/jobs/:jobId', (req: Request, res: Response) => {
    const job = getVideoRenderJob(req.params.jobId);
    if (!job) return res.status(404).json({ error: 'مهمة التصدير غير موجودة' });
    res.json({ job });
  });

  // Cancel render job
  app.post('/api/video/jobs/:jobId/cancel', (req: Request, res: Response) => {
    const job = getVideoRenderJob(req.params.jobId);
    if (!job) return res.status(404).json({ error: 'مهمة التصدير غير موجودة' });
    job.status = 'cancelled';
    job.updatedAt = Date.now();
    job.finishedAt = Date.now();
    const proc = activeJobProcesses.get(job.id);
    if (proc) {
      try {
        proc.kill('SIGTERM');
      } catch {
        // ignore
      }
      activeJobProcesses.delete(job.id);
    }
    res.json({ job });
  });

  // Stream rendered file inline (HTTP 206 Range for instant seek inside chat bubbles!)
  app.get('/api/video/jobs/:jobId/stream', (req: Request, res: Response) => {
    const job = getVideoRenderJob(req.params.jobId);
    if (!job || !job.outputFilename || job.status !== 'completed') {
      return res.status(404).end();
    }
    const outputPath = resolveInside(OUTPUTS_DIR, job.outputFilename);
    if (!outputPath || !fs.existsSync(outputPath)) {
      return res.status(404).end();
    }
    const mime =
      job.format === 'mp3' ? 'audio/mpeg' : job.format === 'webm' ? 'video/webm' : 'video/mp4';
    const stat = fs.statSync(outputPath);
    const total = stat.size;
    const range = req.headers.range;

    if (range) {
      const m = range.match(/bytes=(\d*)-(\d*)/);
      const start = m && m[1] ? Number(m[1]) : 0;
      const end = m && m[2] ? Math.min(Number(m[2]), total - 1) : Math.min(start + 8 * 1024 * 1024 - 1, total - 1);
      if (start >= total || start > end) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${total}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
        'Content-Type': mime,
      });
      fs.createReadStream(outputPath, { start, end }).pipe(res);
    } else {
      res.writeHead(200, {
        'Content-Length': total,
        'Accept-Ranges': 'bytes',
        'Content-Type': mime,
      });
      fs.createReadStream(outputPath).pipe(res);
    }
  });

  // Download rendered file
  app.get('/api/video/jobs/:jobId/download', (req: Request, res: Response) => {
    const job = getVideoRenderJob(req.params.jobId);
    if (!job || !job.outputFilename || job.status !== 'completed') {
      return res.status(404).json({ error: 'الملف المصدّر غير جاهز بعد' });
    }
    const outputPath = resolveInside(OUTPUTS_DIR, job.outputFilename);
    if (!outputPath || !fs.existsSync(outputPath)) {
      return res.status(404).json({ error: 'ملف التصدير غير موجود' });
    }
    const mime =
      job.format === 'mp3' ? 'audio/mpeg' : job.format === 'webm' ? 'video/webm' : 'video/mp4';
    const stat = fs.statSync(outputPath);
    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="nawa-edited-${job.id}.${job.format}"`
    );
    fs.createReadStream(outputPath).pipe(res);
  });
}
