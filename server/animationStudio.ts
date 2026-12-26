import fs from 'node:fs';
import path from 'node:path';
import type { Express, Request, Response } from 'express';
import {
  normalizeAnimation2DScene,
  parseAnimation2DSceneFromText,
  type Animation2DScene,
} from '../src/utils/animation2d.ts';

export const ANIMATION_2D_DIRECTOR_SYSTEM_PROMPT = `أنتِ مخرجة رسوم متحركة ثنائية الأبعاد (2D Cartoon Director) في نواة.
مهمتك: تحويل وصف المستخدم العربي إلى مشهد رسوم متحركة ثنائي الأبعاد مليء بالألوان والحركة السلسة على هيئة JSON فقط بدون أي كلام خارج JSON.

القواعد الأساسية:
- أرجعي كائن JSON صالحاً فقط (بدون markdown إن أمكن).
- استعملي ألواناً زاهية متناسقة ومتعددة التدرجات في background.colors (من 2 إلى 4 ألوان hex مثل ["#0ea5e9","#7dd3fc","#fef08a"]).
- أضيفي من 5 إلى 18 طبقة (layers) غنية بالتفاصيل والعمق (سماء، شمس/قمر، سحب، جبال/مدينة/أمواج، أشجار/زهور/بيت، شخصيات رئيسية، كائنات متحركة، تأثيرات).
- استخدمي الإحداثيات النسبية x و y من 0 إلى 100 (بحيث 50,50 وسط الشاشة، والأرض عادة عند groundY: 72 إلى 82).
- حرّكي الطبقات فعلياً باستخدام keyframes متعددة (2 إلى 6 إطارات مفتاحية لكل عنصر متحرك) مع easing مناسب: linear | easeIn | easeOut | easeInOut | bounce | elastic.
- الأنواع المتاحة (kind):
  character | bird | fish | butterfly | car | rocket | boat | house | tree | flower | sun | moon | cloud | star | heart | ball | rainbow | mountain | cityscape | waves | circle | ellipse | rect | roundRect | triangle | polygon | path | text
- للشخصيات (character): style يقبل skinColor, hairColor, shirtColor, pantsColor, accentColor, pose (idle|walk|run|wave|jump|dance), mood (happy|excited|surprised|sad|neutral), flipX, motionSpeed.
- للـ particles في background.particleType: none | stars | rain | snow | bubbles | sparkles | petals | embers | confetti.
- للترجمة العربية المتزامنة: captions: [{ text, startSec, endSec, position: "bottom"|"top"|"center", color }].
- للرسوم الحرة المخصصة: kind: "path" مع style.pathData (SVG path ضمن 0..100) أو kind: "polygon" مع style.points.

بنية JSON المطلوبة:
{
  "title": "عنوان عربي قصير",
  "durationSec": 8,
  "aspectRatio": "16:9",
  "loop": true,
  "background": {
    "colors": ["#38bdf8", "#bae6fd", "#fef9c3"],
    "angleDeg": 180,
    "groundY": 76,
    "groundColor": "#22c55e",
    "groundAccentColor": "#15803d",
    "particleType": "sparkles",
    "particleColor": "#fef08a",
    "particleCount": 24,
    "sunRays": true
  },
  "layers": [
    {
      "id": "sun_1",
      "name": "الشمس",
      "kind": "sun",
      "size": 22,
      "zIndex": 1,
      "style": { "fill": "#facc15", "secondaryFill": "#fde047", "accentColor": "#f97316" },
      "keyframes": [{ "t": 0, "x": 82, "y": 20, "scaleX": 1, "scaleY": 1 }, { "t": 8, "x": 78, "y": 24, "scaleX": 1.08, "scaleY": 1.08 }]
    }
  ],
  "captions": [
    { "text": "تعليق عربي لطيف", "startSec": 0, "endSec": 4, "position": "bottom", "color": "#ffffff" }
  ]
}`;

const MAX_SAVED_ANIMATIONS = 30;

function getStorePath(rootDir?: string): string {
  return path.join(path.resolve(rootDir || process.cwd()), 'data', 'nawa-animations.json');
}

function atomicWrite(filePath: string, data: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, data, 'utf8');
  fs.renameSync(tmp, filePath);
}

export function loadSavedAnimations(rootDir?: string): Animation2DScene[] {
  const filePath = getStorePath(rootDir);
  if (!fs.existsSync(filePath)) return [];
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!Array.isArray(raw)) return [];
    return raw.slice(0, MAX_SAVED_ANIMATIONS).map((s) => normalizeAnimation2DScene(s));
  } catch {
    return [];
  }
}

export function saveAnimationScene(sceneInput: unknown, rootDir?: string): Animation2DScene {
  const scene = normalizeAnimation2DScene(sceneInput);
  const current = loadSavedAnimations(rootDir).filter((s) => s.id !== scene.id);
  const next = [scene, ...current].slice(0, MAX_SAVED_ANIMATIONS);
  atomicWrite(getStorePath(rootDir), JSON.stringify(next, null, 2));
  return scene;
}

export function deleteSavedAnimation(id: string, rootDir?: string): boolean {
  const current = loadSavedAnimations(rootDir);
  const next = current.filter((s) => s.id !== id);
  if (next.length === current.length) return false;
  atomicWrite(getStorePath(rootDir), JSON.stringify(next, null, 2));
  return true;
}

export interface GenerateAnimationDeps {
  generateJsonText: (systemPrompt: string, userPrompt: string) => Promise<string>;
}

export async function generateAnimation2DSceneWithAi(
  deps: GenerateAnimationDeps,
  options: {
    prompt: string;
    aspectRatio?: '16:9' | '9:16' | '1:1';
    durationSec?: number;
    currentScene?: Animation2DScene | null;
  }
): Promise<Animation2DScene> {
  const cleanPrompt = options.prompt.trim();
  const aspect = options.aspectRatio ?? options.currentScene?.aspectRatio ?? '16:9';
  const duration = Math.max(3, Math.min(30, Number(options.durationSec ?? options.currentScene?.durationSec ?? 8)));

  const userInstruction = options.currentScene
    ? `عدّل مشهد الرسوم المتحركة ثنائي الأبعاد الحالي بناءً على طلب المستخدم مع الحفاظ على الألوان الزاهية والحركة السلسة:\nطلب التعديل: ${cleanPrompt}\nنسبة الأبعاد: ${aspect}\nالمدة بالثواني: ${duration}\nالمشهد الحالي:\n${JSON.stringify(options.currentScene)}`
    : `اصنعي مشهد رسوم متحركة ثنائي الأبعاد ملوناً ومتحركاً وجميلاً يطابق وصف المستخدم بدقة:\nالوصف: ${cleanPrompt}\nنسبة الأبعاد: ${aspect}\nالمدة بالثواني: ${duration}`;

  const rawText = await deps.generateJsonText(ANIMATION_2D_DIRECTOR_SYSTEM_PROMPT, userInstruction);
  const parsed = parseAnimation2DSceneFromText(rawText, cleanPrompt);
  if (!parsed) {
    throw new Error('تعذر توليد بيانات الرسوم المتحركة ثنائية الأبعاد؛ حاول وصف المشهد بشكل أوضح.');
  }
  parsed.aspectRatio = aspect;
  parsed.durationSec = duration;
  parsed.prompt = cleanPrompt;
  return saveAnimationScene(parsed);
}

export function registerAnimationStudioRoutes(app: Express, deps: GenerateAnimationDeps): void {
  app.get('/api/animation', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, animations: loadSavedAnimations() });
  });

  app.post('/api/animation/save', (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as { scene?: unknown };
      const scene = saveAnimationScene(body.scene ?? body);
      res.json({ ok: true, scene });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر حفظ الرسوم المتحركة',
      });
    }
  });

  app.delete('/api/animation/:id', (req: Request, res: Response) => {
    const id = String(req.params.id || '').trim();
    const deleted = deleteSavedAnimation(id);
    res.json({ ok: deleted });
  });

  app.post('/api/animation/generate', async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as {
        prompt?: string;
        aspectRatio?: '16:9' | '9:16' | '1:1';
        durationSec?: number;
        currentScene?: Animation2DScene | null;
      };
      const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
      if (!prompt) {
        res.status(400).json({ ok: false, error: 'اكتب وصف الرسوم المتحركة التي تريدها أولاً.' });
        return;
      }
      const scene = await generateAnimation2DSceneWithAi(deps, {
        prompt,
        aspectRatio: body.aspectRatio,
        durationSec: body.durationSec,
        currentScene: body.currentScene ?? null,
      });
      res.json({ ok: true, scene });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر إنشاء الرسوم المتحركة الآن.',
      });
    }
  });
}
