import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyEasing,
  exportAnimation2DToHtml,
  getActiveCaption,
  getCanvasDimensionsForAspect,
  interpolateKeyframes,
  normalizeAnimation2DScene,
  parseAnimation2DSceneFromText,
  sanitizeAnimationColor,
  sanitizeSvgPathData,
} from './animation2d';

test('sanitizeAnimationColor permits safe colors and rejects injection', () => {
  assert.equal(sanitizeAnimationColor('#ff6600', '#000000'), '#ff6600');
  assert.equal(sanitizeAnimationColor('rgba(10, 20, 30, 0.5)', '#000'), 'rgba(10, 20, 30, 0.5)');
  assert.equal(sanitizeAnimationColor('url(javascript:alert(1))', '#123456'), '#123456');
});

test('sanitizeSvgPathData permits valid SVG commands and rejects scripts', () => {
  assert.equal(sanitizeSvgPathData('M10 10 L90 10 L50 90 Z'), 'M10 10 L90 10 L50 90 Z');
  assert.equal(sanitizeSvgPathData('M0 0 <script>alert(1)</script>'), undefined);
});

test('applyEasing bounds endpoints and produces smooth curves', () => {
  for (const easing of ['linear', 'easeIn', 'easeOut', 'easeInOut', 'bounce', 'elastic'] as const) {
    assert.ok(Math.abs(applyEasing(0, easing)) < 0.001);
    assert.ok(Math.abs(applyEasing(1, easing) - 1) < 0.001);
  }
  assert.equal(applyEasing(0.5, 'linear'), 0.5);
  assert.ok(applyEasing(0.25, 'easeIn') < 0.25);
  assert.ok(applyEasing(0.25, 'easeOut') > 0.25);
});

test('interpolateKeyframes smoothly interpolates position, scale, rotation, and opacity', () => {
  const kfs = [
    { t: 0, x: 10, y: 80, scaleX: 1, scaleY: 1, rotation: 0, opacity: 0.5, easing: 'linear' as const },
    { t: 4, x: 90, y: 20, scaleX: 2, scaleY: 1.5, rotation: 180, opacity: 1, easing: 'linear' as const },
  ];
  const mid = interpolateKeyframes(kfs, 2);
  assert.equal(mid.x, 50);
  assert.equal(mid.y, 50);
  assert.equal(mid.scaleX, 1.5);
  assert.equal(mid.scaleY, 1.25);
  assert.equal(mid.rotation, 90);
  assert.equal(mid.opacity, 0.75);
});

test('normalizeAnimation2DScene clamps invalid bounds and preserves colors/layers', () => {
  const scene = normalizeAnimation2DScene({
    title: 'رحلة الفضاء',
    durationSec: 999,
    aspectRatio: '9:16',
    background: {
      colors: ['#0f172a', '#1d4ed8', 'evil()'],
      particleType: 'stars',
      particleCount: 150,
    },
    layers: [
      {
        id: 'r1',
        kind: 'rocket',
        size: 25,
        zIndex: 5,
        style: { fill: '#f8fafc', secondaryFill: '#ef4444' },
        keyframes: [
          { t: 0, x: 50, y: 85 },
          { t: 10, x: 50, y: 15 },
        ],
      },
    ],
    captions: [{ text: 'انطلاق!', startSec: 0, endSec: 3, position: 'bottom' }],
  });

  assert.equal(scene.durationSec, 60);
  assert.equal(scene.aspectRatio, '9:16');
  assert.deepEqual(scene.background.colors, ['#0f172a', '#1d4ed8']);
  assert.equal(scene.background.particleCount, 80);
  assert.equal(scene.layers.length, 1);
  assert.equal(scene.layers[0].kind, 'rocket');
  assert.equal(getActiveCaption(scene.captions, 1.5)?.text, 'انطلاق!');
  assert.equal(getActiveCaption(scene.captions, 5), null);
});

test('parseAnimation2DSceneFromText extracts fenced JSON and exports standalone HTML safely', () => {
  const raw = 'إليك المشهد:\n```json\n{"title":"حديقة ملونة","durationSec":6,"aspectRatio":"16:9","background":{"colors":["#38bdf8","#fef08a"],"groundY":72,"groundColor":"#22c55e","particleType":"petals","particleCount":20},"layers":[{"id":"sun1","kind":"sun","size":22,"zIndex":1,"style":{"fill":"#facc15"},"keyframes":[{"t":0,"x":80,"y":22}]},{"id":"boy","kind":"character","size":30,"zIndex":2,"style":{"pose":"wave","mood":"happy","shirtColor":"#0ea5e9"},"keyframes":[{"t":0,"x":30,"y":65},{"t":6,"x":70,"y":65}]}],"captions":[{"text":"<script>x</script>مرحباً","startSec":0,"endSec":4}]}\n```';
  const scene = parseAnimation2DSceneFromText(raw, 'حديقة');
  assert.ok(scene);
  assert.equal(scene.title, 'حديقة ملونة');
  assert.equal(scene.layers.length, 2);

  const dims = getCanvasDimensionsForAspect(scene.aspectRatio);
  assert.deepEqual(dims, { width: 960, height: 540 });

  const html = exportAnimation2DToHtml(scene);
  assert.ok(html.includes('<!DOCTYPE html>'));
  assert.ok(html.includes('حديقة ملونة'));
  assert.ok(!html.includes('<script>x</script>'));
});
