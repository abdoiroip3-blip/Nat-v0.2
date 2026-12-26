import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCameraConstraintsAttempts,
  buildDisplayMediaConstraints,
  buildDisplayMediaConstraintsAttempts,
  computeFrameDimensions,
  createBackgroundInterval,
  createSilentKeepaliveController,
  detectLiveCapabilities,
  downsampleFloat32ToInt16,
  formatLiveDurationArabic,
  shouldFallbackOnWsClose,
  shouldRetryCameraConstraintError,
  shouldRetryDisplayConstraintError,
  wrapArabicLines,
} from './liveStreamUtils.ts';

test('detectLiveCapabilities accurately detects mobile and missing getDisplayMedia', () => {
  const mobileCaps = detectLiveCapabilities(
    {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15',
      mediaDevices: {
        getUserMedia: () => {},
      },
      mediaSession: {},
    },
    {
      WebSocket: function () {},
      AudioContext: function () {},
      documentPictureInPicture: { requestWindow: () => {} },
      Notification: function () {},
      isSecureContext: true,
    },
    {
      pictureInPictureEnabled: true,
    }
  );
  assert.equal(mobileCaps.isMobileViewportOrAgent, true);
  assert.equal(mobileCaps.canDisplayMedia, false);
  assert.equal(mobileCaps.canUserMedia, true);
  assert.equal(mobileCaps.canWebSocket, true);
  assert.equal(mobileCaps.canDocumentPictureInPicture, true);
  assert.equal(mobileCaps.canPictureInPicture, true);
  assert.equal(mobileCaps.canMediaSession, true);
  assert.equal(mobileCaps.canNotifications, true);
});

test('buildDisplayMediaConstraints prioritizes full-screen external monitor capture', () => {
  const opts = buildDisplayMediaConstraints();
  assert.equal(opts.preferCurrentTab, false);
  assert.equal(opts.surfaceSwitching, 'include');
  assert.equal(opts.selfBrowserSurface, 'include');
  assert.equal((opts.video as { displaySurface?: string }).displaySurface, 'monitor');
});

test('buildDisplayMediaConstraintsAttempts returns progressive fallback ladder', () => {
  const attempts = buildDisplayMediaConstraintsAttempts();
  assert.equal(attempts.length, 3);
  assert.deepEqual(attempts[2], { video: true, audio: false });
  assert.equal(shouldRetryDisplayConstraintError({ name: 'TypeError' }), true);
  assert.equal(shouldRetryDisplayConstraintError({ name: 'OverconstrainedError' }), true);
  assert.equal(shouldRetryDisplayConstraintError({ name: 'NotAllowedError' }), false);
});

test('createSilentKeepaliveController initializes and stops safely in headless/non-DOM envs', () => {
  const ctrl = createSilentKeepaliveController();
  assert.equal(typeof ctrl.stop, 'function');
  ctrl.stop();
});

test('wrapArabicLines wraps RTL sentences cleanly within line and char limits', () => {
  const lines = wrapArabicLines(
    'أهلاً بك نواة تتابع معك البث المباشر للشاشة فوق التطبيقات الأخرى بسلاسة تامة الآن',
    24,
    3
  );
  assert.equal(lines.length, 3);
  assert.ok(lines[0].length <= 24);
  assert.ok(lines[2].endsWith('…'));
  assert.deepEqual(wrapArabicLines('   '), []);
});

test('formatLiveDurationArabic formats mm:ss accurately', () => {
  assert.equal(formatLiveDurationArabic(0), '00:00');
  assert.equal(formatLiveDurationArabic(65), '01:05');
  assert.equal(formatLiveDurationArabic(-10), '00:00');
});

test('createBackgroundInterval schedules and cleans up gracefully', () => {
  const stop = createBackgroundInterval(() => {}, 500);
  assert.equal(typeof stop, 'function');
  stop();
});

test('buildCameraConstraintsAttempts returns progressive fallback ladder', () => {
  const attempts = buildCameraConstraintsAttempts('user');
  assert.equal(attempts.length, 3);
  assert.deepEqual(attempts[2], { video: true, audio: false });
  assert.equal(
    (attempts[1].video as MediaTrackConstraints).facingMode,
    'user'
  );
});

test('shouldRetryCameraConstraintError identifies constraint errors safely', () => {
  assert.equal(
    shouldRetryCameraConstraintError({ name: 'OverconstrainedError' }),
    true
  );
  assert.equal(
    shouldRetryCameraConstraintError({ name: 'NotAllowedError' }),
    false
  );
});

test('downsampleFloat32ToInt16 converts 48kHz audio cleanly down to 16kHz PCM', () => {
  const input = new Float32Array(4800); // 100ms @ 48kHz
  for (let i = 0; i < input.length; i++) {
    input[i] = Math.sin((2 * Math.PI * 440 * i) / 48000) * 0.5;
  }
  const pcm16 = downsampleFloat32ToInt16(input, 48000, 16000);
  assert.equal(pcm16.length, 1600); // 100ms @ 16kHz
  assert.ok(pcm16.some((v) => v > 1000));
  assert.ok(pcm16.some((v) => v < -1000));
});

test('computeFrameDimensions preserves aspect ratio within maxWidth', () => {
  const dims = computeFrameDimensions(1920, 1080, 960);
  assert.deepEqual(dims, { width: 960, height: 540 });
  const fallback = computeFrameDimensions(0, 0, 960);
  assert.deepEqual(fallback, { width: 640, height: 360 });
});

test('shouldFallbackOnWsClose transitions connecting and live WS drops to continuous HTTP stream', () => {
  assert.equal(shouldFallbackOnWsClose('connecting', true), true);
  assert.equal(shouldFallbackOnWsClose('live', true), true);
  assert.equal(shouldFallbackOnWsClose('idle', true), false);
  assert.equal(shouldFallbackOnWsClose('live', false), false);
});
