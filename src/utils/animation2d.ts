/**
 * Pure TypeScript 2D Colorful Animation Engine for Nawa.
 * Renders expressive, smooth 60fps multi-layer cartoon animations on HTML5 Canvas
 * from safe validated JSON specs — zero eval, deterministic scrubbing, standalone HTML export.
 */

export type Animation2DEasing =
  | 'linear'
  | 'easeIn'
  | 'easeOut'
  | 'easeInOut'
  | 'bounce'
  | 'elastic';

export type Animation2DParticleType =
  | 'none'
  | 'stars'
  | 'rain'
  | 'snow'
  | 'bubbles'
  | 'sparkles'
  | 'petals'
  | 'embers'
  | 'confetti';

export type Animation2DKind =
  | 'character'
  | 'bird'
  | 'fish'
  | 'butterfly'
  | 'car'
  | 'rocket'
  | 'boat'
  | 'house'
  | 'tree'
  | 'flower'
  | 'sun'
  | 'moon'
  | 'cloud'
  | 'star'
  | 'heart'
  | 'ball'
  | 'rainbow'
  | 'mountain'
  | 'cityscape'
  | 'waves'
  | 'circle'
  | 'ellipse'
  | 'rect'
  | 'roundRect'
  | 'triangle'
  | 'polygon'
  | 'path'
  | 'text';

export interface Animation2DKeyframe {
  /** Time in seconds from animation start */
  t: number;
  /** Normalized horizontal center (0..100) */
  x: number;
  /** Normalized vertical center (0..100) */
  y: number;
  scaleX?: number;
  scaleY?: number;
  /** Rotation in degrees */
  rotation?: number;
  opacity?: number;
  easing?: Animation2DEasing;
}

export interface Animation2DLayerStyle {
  fill?: string;
  secondaryFill?: string;
  accentColor?: string;
  stroke?: string;
  strokeWidth?: number;
  glowColor?: string;
  skinColor?: string;
  hairColor?: string;
  shirtColor?: string;
  pantsColor?: string;
  pose?: 'idle' | 'walk' | 'run' | 'wave' | 'jump' | 'dance';
  mood?: 'happy' | 'excited' | 'surprised' | 'sad' | 'neutral';
  text?: string;
  fontSize?: number;
  pathData?: string;
  points?: Array<{ x: number; y: number }>;
  flipX?: boolean;
  /** Optional bobbing/breathing intensity (0..2) */
  motionSpeed?: number;
}

export interface Animation2DLayer {
  id: string;
  name?: string;
  kind: Animation2DKind;
  /** Base normalized size relative to canvas min dimension (1..120) */
  size: number;
  zIndex: number;
  widthRatio?: number;
  heightRatio?: number;
  style: Animation2DLayerStyle;
  keyframes: Animation2DKeyframe[];
}

export interface Animation2DCaption {
  text: string;
  startSec: number;
  endSec: number;
  position?: 'top' | 'bottom' | 'center';
  color?: string;
}

export interface Animation2DBackground {
  /** 2 to 4 CSS color stops for multi-stop sky/scene gradient */
  colors: string[];
  angleDeg?: number;
  groundColor?: string;
  groundAccentColor?: string;
  /** Normalized ground line y (0..100), omit or >=100 for no ground */
  groundY?: number;
  particleType?: Animation2DParticleType;
  particleColor?: string;
  particleCount?: number;
  sunRays?: boolean;
}

export interface Animation2DScene {
  id: string;
  title: string;
  prompt?: string;
  durationSec: number;
  aspectRatio: '16:9' | '9:16' | '1:1';
  loop: boolean;
  background: Animation2DBackground;
  layers: Animation2DLayer[];
  captions: Animation2DCaption[];
  createdAt: number;
}

export interface InterpolatedTransform {
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
  rotation: number;
  opacity: number;
}

const VALID_KINDS = new Set<Animation2DKind>([
  'character',
  'bird',
  'fish',
  'butterfly',
  'car',
  'rocket',
  'boat',
  'house',
  'tree',
  'flower',
  'sun',
  'moon',
  'cloud',
  'star',
  'heart',
  'ball',
  'rainbow',
  'mountain',
  'cityscape',
  'waves',
  'circle',
  'ellipse',
  'rect',
  'roundRect',
  'triangle',
  'polygon',
  'path',
  'text',
]);

const VALID_PARTICLES = new Set<Animation2DParticleType>([
  'none',
  'stars',
  'rain',
  'snow',
  'bubbles',
  'sparkles',
  'petals',
  'embers',
  'confetti',
]);

const VALID_EASINGS = new Set<Animation2DEasing>([
  'linear',
  'easeIn',
  'easeOut',
  'easeInOut',
  'bounce',
  'elastic',
]);

const VALID_POSES = new Set(['idle', 'walk', 'run', 'wave', 'jump', 'dance']);
const VALID_MOODS = new Set(['happy', 'excited', 'surprised', 'sad', 'neutral']);

const SAFE_COLOR_RE =
  /^(?:#[0-9a-fA-F]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)|hsla?\(\s*\d{1,3}(?:\.\d+)?\s*,\s*\d{1,3}%\s*,\s*\d{1,3}%(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)|transparent)$/i;

const SAFE_SVG_PATH_RE = /^[mMlLhHvVcCsSqQtTaAzZ0-9.,+\-\s]+$/;

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

export function sanitizeAnimationColor(value: unknown, fallback = '#ffffff'): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  return SAFE_COLOR_RE.test(trimmed) ? trimmed : fallback;
}

export function sanitizeSvgPathData(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 2400) return undefined;
  return SAFE_SVG_PATH_RE.test(trimmed) ? trimmed : undefined;
}

export function applyEasing(t: number, easing: Animation2DEasing = 'easeInOut'): number {
  const x = clamp(t, 0, 1);
  switch (easing) {
    case 'linear':
      return x;
    case 'easeIn':
      return x * x * x;
    case 'easeOut':
      return 1 - Math.pow(1 - x, 3);
    case 'easeInOut':
      return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
    case 'bounce': {
      const n1 = 7.5625;
      const d1 = 2.75;
      if (x < 1 / d1) return n1 * x * x;
      if (x < 2 / d1) {
        const k = x - 1.5 / d1;
        return n1 * k * k + 0.75;
      }
      if (x < 2.5 / d1) {
        const k = x - 2.25 / d1;
        return n1 * k * k + 0.9375;
      }
      const k = x - 2.625 / d1;
      return n1 * k * k + 0.984375;
    }
    case 'elastic': {
      if (x === 0 || x === 1) return x;
      const c4 = (2 * Math.PI) / 3;
      return Math.pow(2, -10 * x) * Math.sin((x * 10 - 0.75) * c4) + 1;
    }
    default:
      return x;
  }
}

export function interpolateKeyframes(
  keyframes: Animation2DKeyframe[],
  timeSec: number
): InterpolatedTransform {
  if (!keyframes || keyframes.length === 0) {
    return { x: 50, y: 50, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1 };
  }
  const sorted =
    keyframes.length === 1
      ? keyframes
      : [...keyframes].sort((a, b) => a.t - b.t);

  if (timeSec <= sorted[0].t) {
    const k = sorted[0];
    return {
      x: k.x,
      y: k.y,
      scaleX: k.scaleX ?? 1,
      scaleY: k.scaleY ?? 1,
      rotation: k.rotation ?? 0,
      opacity: k.opacity ?? 1,
    };
  }
  const last = sorted[sorted.length - 1];
  if (timeSec >= last.t) {
    return {
      x: last.x,
      y: last.y,
      scaleX: last.scaleX ?? 1,
      scaleY: last.scaleY ?? 1,
      rotation: last.rotation ?? 0,
      opacity: last.opacity ?? 1,
    };
  }

  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (timeSec >= a.t && timeSec <= b.t) {
      const span = Math.max(0.0001, b.t - a.t);
      const rawProgress = (timeSec - a.t) / span;
      const p = applyEasing(rawProgress, b.easing ?? a.easing ?? 'easeInOut');
      const lerp = (v1: number, v2: number) => v1 + (v2 - v1) * p;
      return {
        x: lerp(a.x, b.x),
        y: lerp(a.y, b.y),
        scaleX: lerp(a.scaleX ?? 1, b.scaleX ?? 1),
        scaleY: lerp(a.scaleY ?? 1, b.scaleY ?? 1),
        rotation: lerp(a.rotation ?? 0, b.rotation ?? 0),
        opacity: clamp(lerp(a.opacity ?? 1, b.opacity ?? 1), 0, 1),
      };
    }
  }

  return {
    x: last.x,
    y: last.y,
    scaleX: last.scaleX ?? 1,
    scaleY: last.scaleY ?? 1,
    rotation: last.rotation ?? 0,
    opacity: last.opacity ?? 1,
  };
}

export function getActiveCaption(
  captions: Animation2DCaption[],
  timeSec: number
): Animation2DCaption | null {
  if (!Array.isArray(captions) || captions.length === 0) return null;
  for (const c of captions) {
    if (c.text && timeSec >= c.startSec && timeSec <= c.endSec) {
      return c;
    }
  }
  return null;
}

export function getCanvasDimensionsForAspect(
  aspectRatio: Animation2DScene['aspectRatio']
): { width: number; height: number } {
  switch (aspectRatio) {
    case '9:16':
      return { width: 540, height: 960 };
    case '1:1':
      return { width: 720, height: 720 };
    case '16:9':
    default:
      return { width: 960, height: 540 };
  }
}

export function normalizeAnimation2DScene(raw: unknown, fallbackPrompt?: string): Animation2DScene {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const durationSec = clamp(Number(src.durationSec ?? 8), 2, 60);
  const aspectRatioRaw = String(src.aspectRatio ?? '16:9');
  const aspectRatio: Animation2DScene['aspectRatio'] =
    aspectRatioRaw === '9:16' || aspectRatioRaw === '1:1' ? aspectRatioRaw : '16:9';

  const bgRaw = (src.background && typeof src.background === 'object'
    ? src.background
    : {}) as Record<string, unknown>;
  const rawColors = Array.isArray(bgRaw.colors) ? bgRaw.colors : [];
  const colors = rawColors
    .slice(0, 4)
    .map((c) => sanitizeAnimationColor(c, ''))
    .filter(Boolean);
  if (colors.length < 2) {
    colors.splice(0, colors.length, '#38bdf8', '#bae6fd', '#fef08a');
  }

  const pTypeRaw = String(bgRaw.particleType ?? 'none') as Animation2DParticleType;
  const particleType: Animation2DParticleType = VALID_PARTICLES.has(pTypeRaw)
    ? pTypeRaw
    : 'none';

  const background: Animation2DBackground = {
    colors,
    angleDeg: clamp(Number(bgRaw.angleDeg ?? 180), 0, 360),
    groundColor: bgRaw.groundColor ? sanitizeAnimationColor(bgRaw.groundColor, '#22c55e') : undefined,
    groundAccentColor: bgRaw.groundAccentColor
      ? sanitizeAnimationColor(bgRaw.groundAccentColor, '#16a34a')
      : undefined,
    groundY:
      bgRaw.groundY !== undefined && Number.isFinite(Number(bgRaw.groundY))
        ? clamp(Number(bgRaw.groundY), 20, 105)
        : undefined,
    particleType,
    particleColor: bgRaw.particleColor
      ? sanitizeAnimationColor(bgRaw.particleColor, '#ffffff')
      : undefined,
    particleCount: clamp(Math.round(Number(bgRaw.particleCount ?? 26)), 0, 80),
    sunRays: Boolean(bgRaw.sunRays),
  };

  const rawLayers = Array.isArray(src.layers) ? src.layers : [];
  const layers: Animation2DLayer[] = rawLayers
    .slice(0, 40)
    .map((item, idx) => {
      const l = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
      const kindRaw = String(l.kind ?? 'circle') as Animation2DKind;
      const kind: Animation2DKind = VALID_KINDS.has(kindRaw) ? kindRaw : 'circle';
      const styleRaw = (l.style && typeof l.style === 'object'
        ? l.style
        : {}) as Record<string, unknown>;

      const poseRaw = String(styleRaw.pose ?? 'idle');
      const moodRaw = String(styleRaw.mood ?? 'happy');
      const pointsRaw = Array.isArray(styleRaw.points) ? styleRaw.points : [];
      const points = pointsRaw
        .slice(0, 24)
        .map((pt) => {
          const p = (pt && typeof pt === 'object' ? pt : {}) as Record<string, unknown>;
          return {
            x: clamp(Number(p.x ?? 0), -100, 100),
            y: clamp(Number(p.y ?? 0), -100, 100),
          };
        })
        .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));

      const style: Animation2DLayerStyle = {
        fill: styleRaw.fill ? sanitizeAnimationColor(styleRaw.fill, '#f97316') : undefined,
        secondaryFill: styleRaw.secondaryFill
          ? sanitizeAnimationColor(styleRaw.secondaryFill, '#fbbf24')
          : undefined,
        accentColor: styleRaw.accentColor
          ? sanitizeAnimationColor(styleRaw.accentColor, '#0f766e')
          : undefined,
        stroke: styleRaw.stroke ? sanitizeAnimationColor(styleRaw.stroke, '#1e293b') : undefined,
        strokeWidth:
          styleRaw.strokeWidth !== undefined
            ? clamp(Number(styleRaw.strokeWidth), 0, 20)
            : undefined,
        glowColor: styleRaw.glowColor
          ? sanitizeAnimationColor(styleRaw.glowColor, '#fef08a')
          : undefined,
        skinColor: styleRaw.skinColor
          ? sanitizeAnimationColor(styleRaw.skinColor, '#fdba74')
          : undefined,
        hairColor: styleRaw.hairColor
          ? sanitizeAnimationColor(styleRaw.hairColor, '#451a03')
          : undefined,
        shirtColor: styleRaw.shirtColor
          ? sanitizeAnimationColor(styleRaw.shirtColor, '#0ea5e9')
          : undefined,
        pantsColor: styleRaw.pantsColor
          ? sanitizeAnimationColor(styleRaw.pantsColor, '#1e293b')
          : undefined,
        pose: VALID_POSES.has(poseRaw)
          ? (poseRaw as Animation2DLayerStyle['pose'])
          : 'idle',
        mood: VALID_MOODS.has(moodRaw)
          ? (moodRaw as Animation2DLayerStyle['mood'])
          : 'happy',
        text: typeof styleRaw.text === 'string' ? styleRaw.text.trim().slice(0, 120) : undefined,
        fontSize:
          styleRaw.fontSize !== undefined
            ? clamp(Number(styleRaw.fontSize), 10, 120)
            : undefined,
        pathData: sanitizeSvgPathData(styleRaw.pathData),
        points: points.length >= 3 ? points : undefined,
        flipX: Boolean(styleRaw.flipX),
        motionSpeed:
          styleRaw.motionSpeed !== undefined
            ? clamp(Number(styleRaw.motionSpeed), 0, 3)
            : 1,
      };

      const rawKfs = Array.isArray(l.keyframes) ? l.keyframes : [];
      const keyframes: Animation2DKeyframe[] = rawKfs
        .slice(0, 30)
        .map((kfItem) => {
          const k = (kfItem && typeof kfItem === 'object' ? kfItem : {}) as Record<string, unknown>;
          const eRaw = String(k.easing ?? 'easeInOut') as Animation2DEasing;
          return {
            t: clamp(Number(k.t ?? 0), 0, durationSec),
            x: clamp(Number(k.x ?? 50), -40, 140),
            y: clamp(Number(k.y ?? 50), -40, 140),
            scaleX: k.scaleX !== undefined ? clamp(Number(k.scaleX), 0.05, 6) : 1,
            scaleY: k.scaleY !== undefined ? clamp(Number(k.scaleY), 0.05, 6) : 1,
            rotation: k.rotation !== undefined ? clamp(Number(k.rotation), -1440, 1440) : 0,
            opacity: k.opacity !== undefined ? clamp(Number(k.opacity), 0, 1) : 1,
            easing: VALID_EASINGS.has(eRaw) ? eRaw : 'easeInOut',
          };
        })
        .sort((a, b) => a.t - b.t);

      if (keyframes.length === 0) {
        keyframes.push({ t: 0, x: 50, y: 50, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1 });
      }

      return {
        id:
          typeof l.id === 'string' && l.id.trim()
            ? l.id.trim().slice(0, 48)
            : `layer_${idx + 1}`,
        name: typeof l.name === 'string' ? l.name.trim().slice(0, 60) : undefined,
        kind,
        size: clamp(Number(l.size ?? 18), 2, 130),
        zIndex: Math.round(clamp(Number(l.zIndex ?? idx), -20, 100)),
        widthRatio:
          l.widthRatio !== undefined ? clamp(Number(l.widthRatio), 0.1, 10) : undefined,
        heightRatio:
          l.heightRatio !== undefined ? clamp(Number(l.heightRatio), 0.1, 10) : undefined,
        style,
        keyframes,
      };
    });

  const rawCaptions = Array.isArray(src.captions) ? src.captions : [];
  const captions: Animation2DCaption[] = rawCaptions
    .slice(0, 20)
    .map((cItem) => {
      const c = (cItem && typeof cItem === 'object' ? cItem : {}) as Record<string, unknown>;
      const text = typeof c.text === 'string' ? c.text.trim().slice(0, 140) : '';
      const startSec = clamp(Number(c.startSec ?? 0), 0, durationSec);
      const endSec = clamp(Number(c.endSec ?? Math.min(durationSec, startSec + 3)), startSec, durationSec);
      const posRaw = String(c.position ?? 'bottom');
      const position: 'top' | 'center' | 'bottom' =
        posRaw === 'top' || posRaw === 'center' ? posRaw : 'bottom';
      return {
        text,
        startSec,
        endSec,
        position,
        color: c.color ? sanitizeAnimationColor(c.color, '#ffffff') : '#ffffff',
      };
    })
    .filter((c) => Boolean(c.text));

  const id =
    typeof src.id === 'string' && src.id.trim()
      ? src.id.trim().slice(0, 60)
      : `anim_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  const title =
    typeof src.title === 'string' && src.title.trim()
      ? src.title.trim().slice(0, 80)
      : (fallbackPrompt || 'رسوم متحركة').slice(0, 60);

  return {
    id,
    title,
    prompt: typeof src.prompt === 'string' ? src.prompt.trim().slice(0, 400) : fallbackPrompt,
    durationSec,
    aspectRatio,
    loop: src.loop !== false,
    background,
    layers,
    captions,
    createdAt:
      typeof src.createdAt === 'number' && Number.isFinite(src.createdAt)
        ? src.createdAt
        : Date.now(),
  };
}

export function parseAnimation2DSceneFromText(
  rawText: string,
  fallbackPrompt?: string
): Animation2DScene | null {
  if (!rawText || typeof rawText !== 'string') return null;
  let candidate = rawText.trim();
  const fence = candidate.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence && fence[1]) {
    candidate = fence[1].trim();
  }
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace <= firstBrace) return null;
  candidate = candidate.slice(firstBrace, lastBrace + 1);
  try {
    const parsed = JSON.parse(candidate) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return null;
    const inner =
      parsed.scene && typeof parsed.scene === 'object' ? parsed.scene : parsed;
    if (!Array.isArray((inner as Record<string, unknown>).layers)) return null;
    return normalizeAnimation2DScene(inner, fallbackPrompt);
  } catch {
    return null;
  }
}

/** Deterministic PRNG for particle & skyline seeds so scrubbing never flickers */
function seededRand(seed: number): () => number {
  let s = (seed * 9301 + 49297) % 233280;
  return () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function drawBackground(
  ctx: CanvasRenderingContext2D,
  bg: Animation2DBackground,
  t: number,
  w: number,
  h: number
) {
  const angle = ((bg.angleDeg ?? 180) * Math.PI) / 180;
  const cx = w / 2;
  const cy = h / 2;
  const halfDiag = Math.hypot(w, h) / 2;
  const grad = ctx.createLinearGradient(
    cx - Math.sin(angle) * halfDiag,
    cy - Math.cos(angle) * halfDiag,
    cx + Math.sin(angle) * halfDiag,
    cy + Math.cos(angle) * halfDiag
  );
  const cols = bg.colors.length >= 2 ? bg.colors : ['#38bdf8', '#fef08a'];
  cols.forEach((c, idx) => {
    grad.addColorStop(idx / Math.max(1, cols.length - 1), c);
  });
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  if (bg.sunRays) {
    ctx.save();
    ctx.translate(w * 0.78, h * 0.2);
    ctx.rotate(t * 0.14);
    for (let i = 0; i < 12; i++) {
      ctx.rotate((Math.PI * 2) / 12);
      ctx.fillStyle = 'rgba(255, 250, 210, 0.14)';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(-w * 0.08, -Math.max(w, h) * 1.1);
      ctx.lineTo(w * 0.08, -Math.max(w, h) * 1.1);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  if (bg.groundY !== undefined && bg.groundY < 100) {
    const gy = (bg.groundY / 100) * h;
    ctx.save();
    ctx.fillStyle = bg.groundColor ?? '#22c55e';
    ctx.beginPath();
    ctx.moveTo(0, gy + Math.sin(0) * 6);
    for (let px = 0; px <= w; px += Math.max(24, w / 24)) {
      const wave = Math.sin((px / w) * Math.PI * 2.5 + 0.4) * (h * 0.018);
      ctx.lineTo(px, gy + wave);
    }
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fill();

    if (bg.groundAccentColor) {
      ctx.fillStyle = bg.groundAccentColor;
      ctx.beginPath();
      ctx.moveTo(0, gy + h * 0.09);
      for (let px = 0; px <= w; px += Math.max(24, w / 24)) {
        const wave = Math.cos((px / w) * Math.PI * 2.2) * (h * 0.02);
        ctx.lineTo(px, gy + h * 0.09 + wave);
      }
      ctx.lineTo(w, h);
      ctx.lineTo(0, h);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }
}

function drawParticles(
  ctx: CanvasRenderingContext2D,
  bg: Animation2DBackground,
  t: number,
  w: number,
  h: number
) {
  const type = bg.particleType ?? 'none';
  const count = bg.particleCount ?? 0;
  if (type === 'none' || count <= 0) return;

  const rand = seededRand(42);
  ctx.save();
  for (let i = 0; i < count; i++) {
    const rx = rand();
    const ry = rand();
    const rs = 0.5 + rand();
    const speed = 0.6 + rand() * 1.1;

    if (type === 'stars') {
      const x = rx * w;
      const y = ry * h * 0.72;
      const alpha = 0.35 + 0.65 * Math.abs(Math.sin(t * speed * 1.6 + i));
      const r = rs * Math.max(1.5, Math.min(w, h) * 0.0048);
      ctx.fillStyle = bg.particleColor ?? '#fef9c3';
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    } else if (type === 'rain') {
      const x = ((rx * w - t * 65 * speed) % w + w) % w;
      const y = ((ry * h + t * 380 * speed) % h + h) % h;
      ctx.strokeStyle = bg.particleColor ?? 'rgba(186,230,253,0.75)';
      ctx.lineWidth = Math.max(1.2, rs * 1.6);
      ctx.globalAlpha = 0.65;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x - 5 * rs, y + 18 * rs);
      ctx.stroke();
    } else if (type === 'snow') {
      const x = ((rx * w + Math.sin(t * 1.4 + i) * 26) % w + w) % w;
      const y = ((ry * h + t * 56 * speed) % h + h) % h;
      ctx.fillStyle = bg.particleColor ?? '#ffffff';
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      ctx.arc(x, y, rs * 3.8, 0, Math.PI * 2);
      ctx.fill();
    } else if (type === 'bubbles') {
      const x = rx * w + Math.sin(t * 1.8 + i * 1.7) * 16;
      const y = ((ry * h - t * 52 * speed) % h + h) % h;
      const r = rs * 8;
      ctx.strokeStyle = bg.particleColor ?? 'rgba(255,255,255,0.8)';
      ctx.lineWidth = 1.6;
      ctx.globalAlpha = 0.65;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      ctx.beginPath();
      ctx.arc(x - r * 0.3, y - r * 0.3, r * 0.25, 0, Math.PI * 2);
      ctx.fill();
    } else if (type === 'sparkles' || type === 'embers') {
      const isEmber = type === 'embers';
      const x = rx * w + Math.sin(t * 2 + i) * 20;
      const y = isEmber
        ? ((ry * h - t * 70 * speed) % h + h) % h
        : ry * h + Math.cos(t * 1.7 + i) * 14;
      const pulse = 0.25 + 0.75 * Math.abs(Math.sin(t * 2.8 * speed + i));
      const r = rs * (isEmber ? 3.5 : 5);
      ctx.fillStyle = bg.particleColor ?? (isEmber ? '#fb923c' : '#fde047');
      ctx.globalAlpha = pulse;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    } else if (type === 'petals' || type === 'confetti') {
      const palette = ['#fb7185', '#fbbf24', '#34d399', '#60a5fa', '#c084fc', '#f472b6'];
      const x = ((rx * w + Math.sin(t * 1.5 + i) * 34) % w + w) % w;
      const y = ((ry * h + t * 68 * speed) % h + h) % h;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(t * 2.2 * speed + i);
      ctx.fillStyle =
        type === 'petals'
          ? bg.particleColor ?? '#f9a8d4'
          : palette[i % palette.length];
      ctx.globalAlpha = 0.88;
      if (type === 'petals') {
        ctx.beginPath();
        ctx.ellipse(0, 0, rs * 6.5, rs * 3.5, 0, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillRect(-rs * 4, -rs * 2.5, rs * 8, rs * 5);
      }
      ctx.restore();
    }
  }
  ctx.restore();
}

function drawCharacter(
  ctx: CanvasRenderingContext2D,
  s: number,
  style: Animation2DLayerStyle,
  t: number
) {
  const speed = style.motionSpeed ?? 1;
  const pose = style.pose ?? 'idle';
  const mood = style.mood ?? 'happy';
  const skin = style.skinColor ?? '#fdba74';
  const hair = style.hairColor ?? '#451a03';
  const shirt = style.shirtColor ?? style.fill ?? '#0ea5e9';
  const pants = style.pantsColor ?? style.secondaryFill ?? '#1e293b';
  const shoe = style.accentColor ?? '#f97316';

  const cycle = t * speed * (pose === 'run' ? 9 : pose === 'dance' ? 7 : 5);
  const bob =
    pose === 'jump'
      ? -Math.abs(Math.sin(t * speed * 4.5)) * s * 0.25
      : pose === 'walk' || pose === 'run'
      ? -Math.abs(Math.sin(cycle)) * s * 0.06
      : pose === 'dance'
      ? Math.sin(cycle * 2) * s * 0.06
      : Math.sin(t * speed * 2.6) * s * 0.025;

  const legSwing =
    pose === 'walk'
      ? Math.sin(cycle) * 0.48
      : pose === 'run'
      ? Math.sin(cycle) * 0.85
      : pose === 'dance'
      ? Math.sin(cycle) * 0.35
      : 0;
  const armLeft =
    pose === 'wave'
      ? -2.35 + Math.sin(t * speed * 8) * 0.4
      : pose === 'jump'
      ? -2.4
      : pose === 'dance'
      ? -1.6 + Math.sin(cycle) * 0.9
      : pose === 'walk' || pose === 'run'
      ? -legSwing * 0.9
      : Math.sin(t * speed * 2.2) * 0.08 + 0.2;
  const armRight =
    pose === 'jump'
      ? 2.4
      : pose === 'dance'
      ? 1.6 + Math.cos(cycle) * 0.9
      : pose === 'walk' || pose === 'run'
      ? legSwing * 0.9
      : -Math.sin(t * speed * 2.2) * 0.08 - 0.2;

  ctx.save();
  ctx.translate(0, bob);

  // Soft ground shadow
  ctx.fillStyle = 'rgba(15, 23, 42, 0.16)';
  ctx.beginPath();
  ctx.ellipse(0, s * 0.48 - bob * 0.85, s * 0.24, s * 0.055, 0, 0, Math.PI * 2);
  ctx.fill();

  const drawLimb = (
    ox: number,
    oy: number,
    len: number,
    thick: number,
    angle: number,
    color: string,
    endColor?: string
  ) => {
    ctx.save();
    ctx.translate(ox, oy);
    ctx.rotate(angle);
    ctx.strokeStyle = color;
    ctx.lineWidth = thick;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, len);
    ctx.stroke();
    if (endColor) {
      ctx.fillStyle = endColor;
      ctx.beginPath();
      ctx.arc(0, len, thick * 0.56, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  };

  // Legs
  drawLimb(-s * 0.1, s * 0.14, s * 0.3, s * 0.11, legSwing, pants, shoe);
  drawLimb(s * 0.1, s * 0.14, s * 0.3, s * 0.11, -legSwing, pants, shoe);

  // Arms
  drawLimb(-s * 0.18, -s * 0.12, s * 0.28, s * 0.095, armLeft, shirt, skin);
  drawLimb(s * 0.18, -s * 0.12, s * 0.28, s * 0.095, armRight, shirt, skin);

  // Torso
  ctx.fillStyle = shirt;
  drawRoundedRectPath(ctx, -s * 0.2, -s * 0.17, s * 0.4, s * 0.35, s * 0.12);
  ctx.fill();
  ctx.strokeStyle = 'rgba(15,23,42,0.16)';
  ctx.lineWidth = Math.max(1.2, s * 0.02);
  ctx.stroke();

  // Head
  const headY = -s * 0.34;
  ctx.fillStyle = skin;
  ctx.beginPath();
  ctx.arc(0, headY, s * 0.2, 0, Math.PI * 2);
  ctx.fill();

  // Hair cap
  ctx.fillStyle = hair;
  ctx.beginPath();
  ctx.arc(0, headY - s * 0.04, s * 0.205, Math.PI * 0.95, Math.PI * 2.05);
  ctx.quadraticCurveTo(s * 0.14, headY - s * 0.1, 0, headY - s * 0.11);
  ctx.quadraticCurveTo(-s * 0.14, headY - s * 0.1, -s * 0.205, headY - s * 0.03);
  ctx.fill();

  // Blinking eyes
  const isBlink = Math.sin(t * 1.9 + 0.7) > 0.96;
  ctx.fillStyle = '#0f172a';
  if (isBlink) {
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = Math.max(1.5, s * 0.02);
    ctx.beginPath();
    ctx.moveTo(-s * 0.095, headY - s * 0.01);
    ctx.lineTo(-s * 0.035, headY - s * 0.01);
    ctx.moveTo(s * 0.035, headY - s * 0.01);
    ctx.lineTo(s * 0.095, headY - s * 0.01);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(-s * 0.065, headY - s * 0.01, s * 0.028, 0, Math.PI * 2);
    ctx.arc(s * 0.065, headY - s * 0.01, s * 0.028, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(-s * 0.072, headY - s * 0.02, s * 0.01, 0, Math.PI * 2);
    ctx.arc(s * 0.058, headY - s * 0.02, s * 0.01, 0, Math.PI * 2);
    ctx.fill();
  }

  // Cheeks
  ctx.fillStyle = 'rgba(244, 114, 182, 0.35)';
  ctx.beginPath();
  ctx.arc(-s * 0.115, headY + s * 0.04, s * 0.03, 0, Math.PI * 2);
  ctx.arc(s * 0.115, headY + s * 0.04, s * 0.03, 0, Math.PI * 2);
  ctx.fill();

  // Mouth by mood
  ctx.strokeStyle = '#7c2d12';
  ctx.lineWidth = Math.max(1.5, s * 0.022);
  ctx.lineCap = 'round';
  ctx.beginPath();
  if (mood === 'excited') {
    ctx.fillStyle = '#ef4444';
    ctx.arc(0, headY + s * 0.055, s * 0.052, 0, Math.PI);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (mood === 'surprised') {
    ctx.fillStyle = '#7c2d12';
    ctx.ellipse(0, headY + s * 0.065, s * 0.03, s * 0.04, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (mood === 'sad') {
    ctx.arc(0, headY + s * 0.11, s * 0.055, Math.PI * 1.15, Math.PI * 1.85);
    ctx.stroke();
  } else if (mood === 'neutral') {
    ctx.moveTo(-s * 0.045, headY + s * 0.07);
    ctx.lineTo(s * 0.045, headY + s * 0.07);
    ctx.stroke();
  } else {
    ctx.arc(0, headY + s * 0.045, s * 0.06, 0.2, Math.PI - 0.2);
    ctx.stroke();
  }

  ctx.restore();
}

function drawLayer(
  ctx: CanvasRenderingContext2D,
  layer: Animation2DLayer,
  t: number,
  w: number,
  h: number
) {
  const tr = interpolateKeyframes(layer.keyframes, t);
  const minDim = Math.min(w, h);
  const s = (layer.size / 100) * minDim;
  const st = layer.style;
  const speed = st.motionSpeed ?? 1;
  const fill = st.fill ?? '#0ea5e9';
  const secondary = st.secondaryFill ?? '#fbbf24';
  const accent = st.accentColor ?? '#f97316';

  ctx.save();
  ctx.globalAlpha = clamp(tr.opacity, 0, 1);
  ctx.translate((tr.x / 100) * w, (tr.y / 100) * h);
  ctx.rotate((tr.rotation * Math.PI) / 180);
  ctx.scale(st.flipX ? -tr.scaleX : tr.scaleX, tr.scaleY);

  if (st.glowColor) {
    ctx.shadowColor = st.glowColor;
    ctx.shadowBlur = Math.max(8, s * 0.22);
  }

  switch (layer.kind) {
    case 'character': {
      drawCharacter(ctx, s, st, t);
      break;
    }
    case 'sun': {
      const pulse = 1 + Math.sin(t * 2.5 * speed) * 0.05;
      ctx.save();
      ctx.scale(pulse, pulse);
      ctx.save();
      ctx.rotate(t * 0.5 * speed);
      ctx.strokeStyle = secondary;
      ctx.lineWidth = Math.max(3, s * 0.09);
      ctx.lineCap = 'round';
      for (let i = 0; i < 12; i++) {
        ctx.rotate((Math.PI * 2) / 12);
        ctx.beginPath();
        ctx.moveTo(0, -s * 0.42);
        ctx.lineTo(0, -s * 0.58);
        ctx.stroke();
      }
      ctx.restore();
      const grad = ctx.createRadialGradient(0, 0, s * 0.05, 0, 0, s * 0.4);
      grad.addColorStop(0, '#fef9c3');
      grad.addColorStop(0.65, fill || '#facc15');
      grad.addColorStop(1, accent || '#f97316');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.36, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      break;
    }
    case 'moon': {
      ctx.fillStyle = fill || '#fef08a';
      ctx.shadowColor = st.glowColor ?? '#fef9c3';
      ctx.shadowBlur = s * 0.35;
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.38, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = st.secondaryFill ?? 'rgba(15,23,42,0.12)';
      ctx.beginPath();
      ctx.arc(s * 0.14, -s * 0.08, s * 0.08, 0, Math.PI * 2);
      ctx.arc(-s * 0.1, s * 0.12, s * 0.06, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'cloud': {
      ctx.fillStyle = fill || 'rgba(255,255,255,0.95)';
      const driftY = Math.sin(t * 1.4 * speed) * s * 0.04;
      ctx.translate(0, driftY);
      ctx.beginPath();
      ctx.arc(-s * 0.32, s * 0.06, s * 0.24, 0, Math.PI * 2);
      ctx.arc(0, -s * 0.06, s * 0.32, 0, Math.PI * 2);
      ctx.arc(s * 0.32, s * 0.05, s * 0.24, 0, Math.PI * 2);
      ctx.arc(s * 0.14, s * 0.12, s * 0.22, 0, Math.PI * 2);
      ctx.arc(-s * 0.14, s * 0.12, s * 0.22, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'bird': {
      const flap = Math.sin(t * 10 * speed) * s * 0.28;
      ctx.strokeStyle = fill || '#1e293b';
      ctx.fillStyle = fill || '#3b82f6';
      ctx.lineWidth = Math.max(2.5, s * 0.09);
      ctx.lineCap = 'round';
      // Body
      ctx.beginPath();
      ctx.ellipse(0, 0, s * 0.28, s * 0.16, 0, 0, Math.PI * 2);
      ctx.fill();
      // Beak
      ctx.fillStyle = '#fbbf24';
      ctx.beginPath();
      ctx.moveTo(s * 0.24, -s * 0.04);
      ctx.lineTo(s * 0.4, 0);
      ctx.lineTo(s * 0.24, s * 0.06);
      ctx.closePath();
      ctx.fill();
      // Flapping wing
      ctx.fillStyle = secondary || '#93c5fd';
      ctx.beginPath();
      ctx.moveTo(-s * 0.06, 0);
      ctx.quadraticCurveTo(-s * 0.1, -s * 0.34 + flap, s * 0.12, -s * 0.28 + flap);
      ctx.quadraticCurveTo(s * 0.14, -s * 0.04, -s * 0.06, 0);
      ctx.fill();
      // Eye
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.arc(s * 0.15, -s * 0.05, s * 0.03, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'fish': {
      const wag = Math.sin(t * 8 * speed) * s * 0.1;
      ctx.fillStyle = secondary || '#f59e0b';
      // Tail
      ctx.beginPath();
      ctx.moveTo(-s * 0.26, 0);
      ctx.lineTo(-s * 0.52, -s * 0.22 + wag);
      ctx.lineTo(-s * 0.46, wag * 0.5);
      ctx.lineTo(-s * 0.52, s * 0.22 + wag);
      ctx.closePath();
      ctx.fill();
      // Body
      ctx.fillStyle = fill || '#fb923c';
      ctx.beginPath();
      ctx.ellipse(0, 0, s * 0.34, s * 0.21, 0, 0, Math.PI * 2);
      ctx.fill();
      // Fin
      ctx.fillStyle = accent || '#fef08a';
      ctx.beginPath();
      ctx.moveTo(-s * 0.06, -s * 0.18);
      ctx.quadraticCurveTo(s * 0.08, -s * 0.34, s * 0.16, -s * 0.14);
      ctx.closePath();
      ctx.fill();
      // Eye
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(s * 0.18, -s * 0.05, s * 0.06, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.arc(s * 0.2, -s * 0.05, s * 0.03, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'butterfly': {
      const wing = 0.35 + Math.abs(Math.sin(t * 11 * speed)) * 0.65;
      ctx.save();
      ctx.scale(wing, 1);
      ctx.fillStyle = fill || '#ec4899';
      ctx.beginPath();
      ctx.ellipse(-s * 0.22, -s * 0.12, s * 0.26, s * 0.18, -0.35, 0, Math.PI * 2);
      ctx.ellipse(s * 0.22, -s * 0.12, s * 0.26, s * 0.18, 0.35, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = secondary || '#fbbf24';
      ctx.beginPath();
      ctx.ellipse(-s * 0.18, s * 0.12, s * 0.18, s * 0.14, 0.35, 0, Math.PI * 2);
      ctx.ellipse(s * 0.18, s * 0.12, s * 0.18, s * 0.14, -0.35, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      ctx.fillStyle = '#1e293b';
      drawRoundedRectPath(ctx, -s * 0.045, -s * 0.2, s * 0.09, s * 0.42, s * 0.045);
      ctx.fill();
      break;
    }
    case 'car': {
      const wheelRot = t * 8 * speed;
      const bounce = Math.sin(t * 12 * speed) * s * 0.012;
      ctx.translate(0, bounce);
      // Body
      ctx.fillStyle = fill || '#ef4444';
      drawRoundedRectPath(ctx, -s * 0.52, -s * 0.1, s * 1.04, s * 0.3, s * 0.1);
      ctx.fill();
      // Roof
      ctx.fillStyle = secondary || '#dc2626';
      ctx.beginPath();
      ctx.moveTo(-s * 0.3, -s * 0.1);
      ctx.lineTo(-s * 0.16, -s * 0.34);
      ctx.lineTo(s * 0.2, -s * 0.34);
      ctx.lineTo(s * 0.34, -s * 0.1);
      ctx.closePath();
      ctx.fill();
      // Windows
      ctx.fillStyle = '#bae6fd';
      drawRoundedRectPath(ctx, -s * 0.14, -s * 0.29, s * 0.28, s * 0.16, s * 0.04);
      ctx.fill();
      // Headlight
      ctx.fillStyle = '#fef08a';
      ctx.beginPath();
      ctx.arc(s * 0.47, s * 0.02, s * 0.06, 0, Math.PI * 2);
      ctx.fill();
      // Wheels
      [-s * 0.3, s * 0.3].forEach((wx) => {
        ctx.save();
        ctx.translate(wx, s * 0.2);
        ctx.rotate(wheelRot);
        ctx.fillStyle = '#0f172a';
        ctx.beginPath();
        ctx.arc(0, 0, s * 0.14, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#cbd5e1';
        ctx.beginPath();
        ctx.arc(0, 0, s * 0.065, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#64748b';
        ctx.lineWidth = Math.max(1.5, s * 0.02);
        ctx.beginPath();
        ctx.moveTo(-s * 0.06, 0);
        ctx.lineTo(s * 0.06, 0);
        ctx.stroke();
        ctx.restore();
      });
      break;
    }
    case 'rocket': {
      // Flame
      const flameLen = s * (0.34 + Math.abs(Math.sin(t * 22 * speed)) * 0.22);
      ctx.fillStyle = '#f97316';
      ctx.beginPath();
      ctx.moveTo(-s * 0.14, s * 0.32);
      ctx.lineTo(0, s * 0.32 + flameLen);
      ctx.lineTo(s * 0.14, s * 0.32);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#fef08a';
      ctx.beginPath();
      ctx.moveTo(-s * 0.07, s * 0.32);
      ctx.lineTo(0, s * 0.32 + flameLen * 0.65);
      ctx.lineTo(s * 0.07, s * 0.32);
      ctx.closePath();
      ctx.fill();
      // Fins
      ctx.fillStyle = accent || '#ef4444';
      ctx.beginPath();
      ctx.moveTo(-s * 0.2, s * 0.1);
      ctx.lineTo(-s * 0.38, s * 0.36);
      ctx.lineTo(-s * 0.16, s * 0.3);
      ctx.closePath();
      ctx.moveTo(s * 0.2, s * 0.1);
      ctx.lineTo(s * 0.38, s * 0.36);
      ctx.lineTo(s * 0.16, s * 0.3);
      ctx.closePath();
      ctx.fill();
      // Body
      ctx.fillStyle = fill || '#f8fafc';
      ctx.beginPath();
      ctx.moveTo(0, -s * 0.5);
      ctx.quadraticCurveTo(s * 0.26, -s * 0.14, s * 0.2, s * 0.32);
      ctx.lineTo(-s * 0.2, s * 0.32);
      ctx.quadraticCurveTo(-s * 0.26, -s * 0.14, 0, -s * 0.5);
      ctx.fill();
      // Nose
      ctx.fillStyle = secondary || '#ef4444';
      ctx.beginPath();
      ctx.moveTo(0, -s * 0.5);
      ctx.quadraticCurveTo(s * 0.13, -s * 0.32, s * 0.16, -s * 0.22);
      ctx.lineTo(-s * 0.16, -s * 0.22);
      ctx.quadraticCurveTo(-s * 0.13, -s * 0.32, 0, -s * 0.5);
      ctx.fill();
      // Window
      ctx.fillStyle = '#38bdf8';
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = Math.max(2, s * 0.035);
      ctx.beginPath();
      ctx.arc(0, -s * 0.02, s * 0.11, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      break;
    }
    case 'boat': {
      ctx.rotate(Math.sin(t * 2.2 * speed) * 0.06);
      // Mast
      ctx.fillStyle = '#78350f';
      ctx.fillRect(-s * 0.03, -s * 0.45, s * 0.06, s * 0.55);
      // Sail
      ctx.fillStyle = secondary || '#f8fafc';
      ctx.beginPath();
      ctx.moveTo(s * 0.03, -s * 0.42);
      ctx.quadraticCurveTo(s * 0.36, -s * 0.18, s * 0.34, s * 0.04);
      ctx.lineTo(s * 0.03, s * 0.04);
      ctx.closePath();
      ctx.fill();
      // Hull
      ctx.fillStyle = fill || '#b45309';
      ctx.beginPath();
      ctx.moveTo(-s * 0.46, s * 0.08);
      ctx.lineTo(s * 0.46, s * 0.08);
      ctx.lineTo(s * 0.34, s * 0.3);
      ctx.lineTo(-s * 0.34, s * 0.3);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'house': {
      // Body
      ctx.fillStyle = fill || '#fef3c7';
      ctx.fillRect(-s * 0.38, -s * 0.05, s * 0.76, s * 0.48);
      // Roof
      ctx.fillStyle = secondary || '#dc2626';
      ctx.beginPath();
      ctx.moveTo(-s * 0.48, -s * 0.04);
      ctx.lineTo(0, -s * 0.46);
      ctx.lineTo(s * 0.48, -s * 0.04);
      ctx.closePath();
      ctx.fill();
      // Door
      ctx.fillStyle = accent || '#92400e';
      drawRoundedRectPath(ctx, -s * 0.1, s * 0.16, s * 0.2, s * 0.27, s * 0.04);
      ctx.fill();
      // Glowing windows
      ctx.fillStyle = '#fde047';
      ctx.fillRect(-s * 0.3, s * 0.06, s * 0.15, s * 0.15);
      ctx.fillRect(s * 0.15, s * 0.06, s * 0.15, s * 0.15);
      break;
    }
    case 'tree': {
      const sway = Math.sin(t * 1.8 * speed) * 0.045;
      ctx.fillStyle = accent || '#78350f';
      drawRoundedRectPath(ctx, -s * 0.1, s * 0.05, s * 0.2, s * 0.44, s * 0.05);
      ctx.fill();
      ctx.save();
      ctx.rotate(sway);
      ctx.fillStyle = secondary || '#15803d';
      ctx.beginPath();
      ctx.arc(-s * 0.18, -s * 0.04, s * 0.24, 0, Math.PI * 2);
      ctx.arc(s * 0.18, -s * 0.04, s * 0.24, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = fill || '#22c55e';
      ctx.beginPath();
      ctx.arc(0, -s * 0.22, s * 0.29, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      break;
    }
    case 'flower': {
      const sway = Math.sin(t * 2.4 * speed) * 0.08;
      ctx.rotate(sway);
      ctx.strokeStyle = accent || '#16a34a';
      ctx.lineWidth = Math.max(3, s * 0.08);
      ctx.beginPath();
      ctx.moveTo(0, s * 0.42);
      ctx.quadraticCurveTo(s * 0.06, s * 0.1, 0, -s * 0.1);
      ctx.stroke();
      ctx.fillStyle = fill || '#f43f5e';
      for (let i = 0; i < 6; i++) {
        ctx.save();
        ctx.translate(0, -s * 0.14);
        ctx.rotate((i * Math.PI * 2) / 6 + t * 0.3);
        ctx.beginPath();
        ctx.ellipse(0, -s * 0.18, s * 0.11, s * 0.17, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.fillStyle = secondary || '#facc15';
      ctx.beginPath();
      ctx.arc(0, -s * 0.14, s * 0.12, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'star': {
      const twinkle = 0.88 + Math.sin(t * 4 * speed) * 0.12;
      ctx.scale(twinkle, twinkle);
      ctx.fillStyle = fill || '#fde047';
      ctx.beginPath();
      for (let i = 0; i < 10; i++) {
        const r = i % 2 === 0 ? s * 0.44 : s * 0.2;
        const a = (i * Math.PI) / 5 - Math.PI / 2;
        const px = Math.cos(a) * r;
        const py = Math.sin(a) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'heart': {
      const beat = 1 + Math.sin(t * 4.5 * speed) * 0.09;
      ctx.scale(beat, beat);
      ctx.fillStyle = fill || '#f43f5e';
      ctx.beginPath();
      ctx.moveTo(0, s * 0.36);
      ctx.bezierCurveTo(-s * 0.56, 0, -s * 0.54, -s * 0.48, 0, -s * 0.16);
      ctx.bezierCurveTo(s * 0.54, -s * 0.48, s * 0.56, 0, 0, s * 0.36);
      ctx.fill();
      break;
    }
    case 'ball': {
      const rot = t * 3.5 * speed;
      ctx.rotate(rot);
      ctx.fillStyle = fill || '#f97316';
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.34, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = secondary || '#ffffff';
      ctx.lineWidth = Math.max(2, s * 0.06);
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.34, -0.5, 0.5);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.beginPath();
      ctx.arc(-s * 0.12, -s * 0.12, s * 0.09, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'rainbow': {
      const bands = ['#ef4444', '#f97316', '#facc15', '#22c55e', '#38bdf8', '#6366f1', '#a855f7'];
      ctx.lineWidth = Math.max(4, s * 0.09);
      bands.forEach((color, idx) => {
        ctx.strokeStyle = color;
        ctx.globalAlpha = 0.85 * tr.opacity;
        ctx.beginPath();
        ctx.arc(0, s * 0.4, Math.max(10, s * 0.9 - idx * s * 0.085), Math.PI, 0);
        ctx.stroke();
      });
      break;
    }
    case 'mountain': {
      ctx.fillStyle = fill || '#475569';
      ctx.beginPath();
      ctx.moveTo(-s * 0.6, s * 0.42);
      ctx.lineTo(0, -s * 0.46);
      ctx.lineTo(s * 0.6, s * 0.42);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = secondary || '#f8fafc';
      ctx.beginPath();
      ctx.moveTo(0, -s * 0.46);
      ctx.lineTo(s * 0.2, -s * 0.16);
      ctx.lineTo(s * 0.08, -s * 0.22);
      ctx.lineTo(0, -s * 0.12);
      ctx.lineTo(-s * 0.1, -s * 0.22);
      ctx.lineTo(-s * 0.2, -s * 0.16);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'cityscape': {
      const rand = seededRand(99);
      const totalW = w * 1.04;
      const count = 11;
      const bw = totalW / count;
      for (let i = 0; i < count; i++) {
        const bh = s * (0.45 + rand() * 0.65);
        const bx = -totalW / 2 + i * bw;
        ctx.fillStyle = i % 2 === 0 ? fill || '#1e293b' : secondary || '#334155';
        ctx.fillRect(bx, s * 0.45 - bh, bw - 3, bh);
        ctx.fillStyle = accent || '#fef08a';
        const rows = Math.max(2, Math.floor(bh / 22));
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < 2; c++) {
            if (rand() > 0.38) {
              ctx.fillRect(
                bx + bw * (0.2 + c * 0.38),
                s * 0.45 - bh + 12 + r * 18,
                bw * 0.2,
                9
              );
            }
          }
        }
      }
      break;
    }
    case 'waves': {
      ctx.fillStyle = fill || '#0284c7';
      ctx.beginPath();
      ctx.moveTo(-w, s * 0.5);
      for (let px = -w; px <= w; px += 28) {
        const wy = Math.sin(px * 0.02 + t * 2.8 * speed) * s * 0.12;
        ctx.lineTo(px, wy);
      }
      ctx.lineTo(w, h);
      ctx.lineTo(-w, h);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = secondary || 'rgba(56, 189, 248, 0.72)';
      ctx.beginPath();
      ctx.moveTo(-w, s * 0.5);
      for (let px = -w; px <= w; px += 28) {
        const wy = Math.cos(px * 0.024 - t * 2.2 * speed) * s * 0.1 + s * 0.16;
        ctx.lineTo(px, wy);
      }
      ctx.lineTo(w, h);
      ctx.lineTo(-w, h);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'circle': {
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.38, 0, Math.PI * 2);
      ctx.fill();
      if (st.stroke && (st.strokeWidth ?? 0) > 0) {
        ctx.strokeStyle = st.stroke;
        ctx.lineWidth = st.strokeWidth ?? 2;
        ctx.stroke();
      }
      break;
    }
    case 'ellipse': {
      const rx = s * 0.38 * (layer.widthRatio ?? 1.4);
      const ry = s * 0.32 * (layer.heightRatio ?? 0.9);
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'rect':
    case 'roundRect': {
      const rw = s * (layer.widthRatio ?? 1);
      const rh = s * (layer.heightRatio ?? 0.7);
      ctx.fillStyle = fill;
      if (layer.kind === 'roundRect') {
        drawRoundedRectPath(ctx, -rw / 2, -rh / 2, rw, rh, Math.min(rw, rh) * 0.2);
        ctx.fill();
      } else {
        ctx.fillRect(-rw / 2, -rh / 2, rw, rh);
      }
      if (st.stroke && (st.strokeWidth ?? 0) > 0) {
        ctx.strokeStyle = st.stroke;
        ctx.lineWidth = st.strokeWidth ?? 2;
        ctx.stroke();
      }
      break;
    }
    case 'triangle': {
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.moveTo(0, -s * 0.42);
      ctx.lineTo(s * 0.42, s * 0.34);
      ctx.lineTo(-s * 0.42, s * 0.34);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'polygon': {
      const pts = st.points;
      if (pts && pts.length >= 3) {
        ctx.fillStyle = fill;
        ctx.beginPath();
        pts.forEach((pt, idx) => {
          const px = (pt.x / 50) * s * 0.5;
          const py = (pt.y / 50) * s * 0.5;
          if (idx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.closePath();
        ctx.fill();
      }
      break;
    }
    case 'path': {
      if (st.pathData && typeof Path2D !== 'undefined') {
        try {
          const p = new Path2D(st.pathData);
          const sc = s / 100;
          ctx.scale(sc, sc);
          ctx.translate(-50, -50);
          if (fill) {
            ctx.fillStyle = fill;
            ctx.fill(p);
          }
          if (st.stroke && (st.strokeWidth ?? 0) > 0) {
            ctx.strokeStyle = st.stroke;
            ctx.lineWidth = st.strokeWidth ?? 3;
            ctx.stroke(p);
          }
        } catch {
          /* ignore malformed SVG path */
        }
      }
      break;
    }
    case 'text': {
      const txt = st.text ?? '';
      if (txt) {
        const fs = st.fontSize ?? Math.max(18, Math.round(s * 0.45));
        ctx.font = `700 ${fs}px system-ui, -apple-system, "Segoe UI", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.direction = 'rtl';
        if (st.stroke) {
          ctx.strokeStyle = st.stroke;
          ctx.lineWidth = Math.max(3, st.strokeWidth ?? 4);
          ctx.strokeText(txt, 0, 0);
        }
        ctx.fillStyle = fill || '#ffffff';
        ctx.fillText(txt, 0, 0);
      }
      break;
    }
  }

  ctx.restore();
}

function drawCaption(
  ctx: CanvasRenderingContext2D,
  caption: Animation2DCaption | null,
  w: number,
  h: number
) {
  if (!caption || !caption.text) return;
  const fs = Math.max(16, Math.round(Math.min(w, h) * 0.044));
  ctx.save();
  ctx.font = `700 ${fs}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.direction = 'rtl';
  const metrics = ctx.measureText(caption.text);
  const padX = fs * 0.9;
  const padY = fs * 0.45;
  const boxW = Math.min(w - 28, metrics.width + padX * 2);
  const boxH = fs + padY * 2;
  const cy =
    caption.position === 'top'
      ? Math.max(boxH / 2 + 18, h * 0.12)
      : caption.position === 'center'
      ? h * 0.5
      : Math.min(h - boxH / 2 - 20, h * 0.88);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
  drawRoundedRectPath(ctx, w / 2 - boxW / 2, cy - boxH / 2, boxW, boxH, boxH * 0.35);
  ctx.fill();
  ctx.fillStyle = caption.color ?? '#ffffff';
  ctx.fillText(caption.text, w / 2, cy, w - 48);
  ctx.restore();
}

export function renderAnimation2DFrame(
  ctx: CanvasRenderingContext2D,
  scene: Animation2DScene,
  rawTimeSec: number,
  width: number,
  height: number
): void {
  const dur = Math.max(0.5, scene.durationSec);
  const t = scene.loop
    ? ((rawTimeSec % dur) + dur) % dur
    : clamp(rawTimeSec, 0, dur);

  ctx.clearRect(0, 0, width, height);
  drawBackground(ctx, scene.background, t, width, height);
  drawParticles(ctx, scene.background, t, width, height);

  const ordered = [...scene.layers].sort((a, b) => a.zIndex - b.zIndex);
  for (const layer of ordered) {
    drawLayer(ctx, layer, t, width, height);
  }

  const caption = getActiveCaption(scene.captions, t);
  drawCaption(ctx, caption, width, height);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Generates a fully standalone, offline-playable colorful 2D HTML5 Canvas animation file.
 */
export function exportAnimation2DToHtml(scene: Animation2DScene): string {
  const dims = getCanvasDimensionsForAspect(scene.aspectRatio);
  const safeTitle = escapeHtml(scene.title || 'رسوم متحركة - نواة');
  const serializedScene = JSON.stringify(scene).replace(/</g, '\\u003c');

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${safeTitle}</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;background:#0f172a;color:#f8fafc;font-family:system-ui,-apple-system,sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:16px;gap:12px}
  .wrap{width:100%;max-width:960px;background:#1e293b;border-radius:18px;padding:12px;box-shadow:0 20px 50px rgba(0,0,0,.45)}
  canvas{width:100%;height:auto;display:block;border-radius:12px;background:#0f172a}
  .bar{display:flex;align-items:center;gap:10px;margin-top:10px;flex-wrap:wrap}
  button{background:#0f766e;color:#fff;border:0;border-radius:10px;padding:8px 14px;font-weight:600;cursor:pointer}
  button.sec{background:#334155}
  input[type=range]{flex:1;min-width:120px}
  .title{font-size:15px;font-weight:700;margin:0 0 8px}
</style>
</head>
<body>
<div class="wrap">
  <div class="title">${safeTitle}</div>
  <canvas id="c" width="${dims.width}" height="${dims.height}"></canvas>
  <div class="bar">
    <button id="toggle">إيقاف</button>
    <button id="replay" class="sec">إعادة</button>
    <input id="scrub" type="range" min="0" max="${scene.durationSec}" step="0.05" value="0" />
    <span id="tm">0.0s</span>
  </div>
</div>
<script>
const scene=${serializedScene};
const c=document.getElementById('c'),ctx=c.getContext('2d');
const toggleBtn=document.getElementById('toggle'),replayBtn=document.getElementById('replay'),scrub=document.getElementById('scrub'),tm=document.getElementById('tm');
function clamp(n,a,b){return Math.max(a,Math.min(b,n))}
function ease(t,e){t=clamp(t,0,1);if(e==='linear')return t;if(e==='easeIn')return t*t*t;if(e==='easeOut')return 1-Math.pow(1-t,3);if(e==='bounce'){const n=7.5625,d=2.75;if(t<1/d)return n*t*t;if(t<2/d){t-=1.5/d;return n*t*t+.75}if(t<2.5/d){t-=2.25/d;return n*t*t+.9375}t-=2.625/d;return n*t*t+.984375}if(e==='elastic'){return t===0||t===1?t:Math.pow(2,-10*t)*Math.sin((t*10-.75)*(2*Math.PI)/3)+1}return t<.5?4*t*t*t:1-Math.pow(-2*t+2,3)/2}
function interp(kfs,t){if(!kfs||!kfs.length)return{x:50,y:50,scaleX:1,scaleY:1,rotation:0,opacity:1};const s=[...kfs].sort((a,b)=>a.t-b.t);if(t<=s[0].t)return{x:s[0].x,y:s[0].y,scaleX:s[0].scaleX??1,scaleY:s[0].scaleY??1,rotation:s[0].rotation??0,opacity:s[0].opacity??1};const L=s[s.length-1];if(t>=L.t)return{x:L.x,y:L.y,scaleX:L.scaleX??1,scaleY:L.scaleY??1,rotation:L.rotation??0,opacity:L.opacity??1};for(let i=0;i<s.length-1;i++){const a=s[i],b=s[i+1];if(t>=a.t&&t<=b.t){const p=ease((t-a.t)/Math.max(1e-4,b.t-a.t),b.easing||a.easing||'easeInOut');return{x:a.x+(b.x-a.x)*p,y:a.y+(b.y-a.y)*p,scaleX:(a.scaleX??1)+((b.scaleX??1)-(a.scaleX??1))*p,scaleY:(a.scaleY??1)+((b.scaleY??1)-(a.scaleY??1))*p,rotation:(a.rotation??0)+((b.rotation??0)-(a.rotation??0))*p,opacity:clamp((a.opacity??1)+((b.opacity??1)-(a.opacity??1))*p,0,1)}}}return{x:L.x,y:L.y,scaleX:1,scaleY:1,rotation:0,opacity:1}}
function srand(seed){let s=(seed*9301+49297)%233280;return()=>((s=(s*9301+49297)%233280)/233280)}
function rrect(x,y,w,h,r){r=Math.min(r,w/2,h/2);ctx.beginPath();ctx.moveTo(x+r,y);ctx.arcTo(x+w,y,x+w,y+h,r);ctx.arcTo(x+w,y+h,x,y+h,r);ctx.arcTo(x,y+h,x,y,r);ctx.arcTo(x,y,x+w,y,r);ctx.closePath()}
function draw(t){const w=c.width,h=c.height,bg=scene.background||{colors:['#38bdf8','#fef08a']};const ang=((bg.angleDeg??180)*Math.PI)/180,hd=Math.hypot(w,h)/2;const g=ctx.createLinearGradient(w/2-Math.sin(ang)*hd,h/2-Math.cos(ang)*hd,w/2+Math.sin(ang)*hd,h/2+Math.cos(ang)*hd);bg.colors.forEach((col,i)=>g.addColorStop(i/Math.max(1,bg.colors.length-1),col));ctx.fillStyle=g;ctx.fillRect(0,0,w,h);if(bg.groundY!==undefined&&bg.groundY<100){const gy=bg.groundY/100*h;ctx.fillStyle=bg.groundColor||'#22c55e';ctx.fillRect(0,gy,w,h-gy)}const rand=srand(42);for(let i=0;i<(bg.particleCount||0);i++){const rx=rand(),ry=rand(),rs=.5+rand(),sp=.6+rand()*1.1;if(bg.particleType==='stars'){ctx.globalAlpha=.35+.65*Math.abs(Math.sin(t*sp*1.6+i));ctx.fillStyle=bg.particleColor||'#fef9c3';ctx.beginPath();ctx.arc(rx*w,ry*h*.72,rs*3,0,Math.PI*2);ctx.fill()}else if(bg.particleType==='snow'){ctx.globalAlpha=.85;ctx.fillStyle='#fff';ctx.beginPath();ctx.arc((rx*w+Math.sin(t+i)*24+w)%w,(ry*h+t*56*sp)%h,rs*3.8,0,Math.PI*2);ctx.fill()}else if(bg.particleType==='rain'){ctx.globalAlpha=.65;ctx.strokeStyle='#bae6fd';ctx.lineWidth=1.5;const x=(rx*w-t*65*sp+w*4)%w,y=(ry*h+t*360*sp)%h;ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x-5,y+18);ctx.stroke()}else if(bg.particleType==='bubbles'){ctx.globalAlpha=.65;ctx.strokeStyle='#fff';ctx.lineWidth=1.6;ctx.beginPath();ctx.arc(rx*w+Math.sin(t*1.8+i)*16,(ry*h-t*52*sp+h*4)%h,rs*8,0,Math.PI*2);ctx.stroke()}}ctx.globalAlpha=1;const layers=[...scene.layers].sort((a,b)=>a.zIndex-b.zIndex);for(const L of layers){const tr=interp(L.keyframes,t),s=L.size/100*Math.min(w,h),st=L.style||{};ctx.save();ctx.globalAlpha=tr.opacity;ctx.translate(tr.x/100*w,tr.y/100*h);ctx.rotate(tr.rotation*Math.PI/180);ctx.scale(st.flipX?-tr.scaleX:tr.scaleX,tr.scaleY);ctx.fillStyle=st.fill||'#0ea5e9';if(L.kind==='circle'){ctx.beginPath();ctx.arc(0,0,s*.38,0,Math.PI*2);ctx.fill()}else if(L.kind==='sun'){ctx.fillStyle=st.fill||'#facc15';ctx.beginPath();ctx.arc(0,0,s*.36,0,Math.PI*2);ctx.fill()}else if(L.kind==='cloud'){ctx.fillStyle=st.fill||'#fff';ctx.beginPath();ctx.arc(-s*.3,s*.05,s*.24,0,Math.PI*2);ctx.arc(0,-s*.06,s*.32,0,Math.PI*2);ctx.arc(s*.3,s*.05,s*.24,0,Math.PI*2);ctx.fill()}else if(L.kind==='heart'){ctx.fillStyle=st.fill||'#f43f5e';ctx.beginPath();ctx.moveTo(0,s*.36);ctx.bezierCurveTo(-s*.56,0,-s*.54,-s*.48,0,-s*.16);ctx.bezierCurveTo(s*.54,-s*.48,s*.56,0,0,s*.36);ctx.fill()}else if(L.kind==='character'){const bob=Math.sin(t*4)*s*.03;ctx.translate(0,bob);ctx.fillStyle=st.shirtColor||'#0ea5e9';rrect(-s*.2,-s*.17,s*.4,s*.35,s*.12);ctx.fill();ctx.fillStyle=st.skinColor||'#fdba74';ctx.beginPath();ctx.arc(0,-s*.34,s*.2,0,Math.PI*2);ctx.fill();ctx.fillStyle=st.hairColor||'#451a03';ctx.beginPath();ctx.arc(0,-s*.38,s*.2,Math.PI,0);ctx.fill()}else if(L.kind==='text'&&st.text){ctx.font='700 '+(st.fontSize||28)+'px system-ui,sans-serif';ctx.textAlign='center';ctx.fillText(st.text,0,0)}else if(L.kind==='path'&&st.pathData&&typeof Path2D!=='undefined'){try{ctx.scale(s/100,s/100);ctx.translate(-50,-50);ctx.fill(new Path2D(st.pathData))}catch{}}else{ctx.beginPath();ctx.arc(0,0,s*.35,0,Math.PI*2);ctx.fill()}ctx.restore()}const cap=(scene.captions||[]).find(x=>t>=x.startSec&&t<=x.endSec);if(cap){const fs=Math.max(16,Math.round(Math.min(w,h)*.044));ctx.font='700 '+fs+'px system-ui,sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';const tw=Math.min(w-28,ctx.measureText(cap.text).width+fs*1.8);const cy=cap.position==='top'?h*.12:cap.position==='center'?h*.5:h*.88;ctx.fillStyle='rgba(15,23,42,.72)';rrect(w/2-tw/2,cy-fs*.95,tw,fs*1.9,fs*.6);ctx.fill();ctx.fillStyle=cap.color||'#fff';ctx.fillText(cap.text,w/2,cy,w-48)}}
let playing=true,t=0,last=performance.now();
function loop(now){const dt=(now-last)/1000;last=now;if(playing){t+=dt;if(t>=scene.durationSec){t=scene.loop?t%scene.durationSec:scene.durationSec;if(!scene.loop){playing=false;toggleBtn.textContent='تشغيل'}}}draw(t);scrub.value=String(t.toFixed(2));tm.textContent=t.toFixed(1)+'s';requestAnimationFrame(loop)}
toggleBtn.onclick=()=>{playing=!playing;toggleBtn.textContent=playing?'إيقاف':'تشغيل'};
replayBtn.onclick=()=>{t=0;playing=true;toggleBtn.textContent='إيقاف'};
scrub.oninput=()=>{t=Number(scrub.value)||0;draw(t);tm.textContent=t.toFixed(1)+'s'};
requestAnimationFrame(loop);
</script>
</body>
</html>`;
}
