import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSkydiveModeLabel,
  clampSkydivePosition,
  cleanSkydiveSpokenText,
  getInitialSkydivePosition,
} from './skydive';

test('clampSkydivePosition keeps overlay inside viewport bounds', () => {
  const pos = clampSkydivePosition({ x: -50, y: 900 }, 390, 844, 340, 380);
  assert.equal(pos.x, 10);
  assert.equal(pos.y, 454);

  const pos2 = clampSkydivePosition({ x: 5000, y: -20 }, 1280, 720, 360, 400);
  assert.equal(pos2.x, 910);
  assert.equal(pos2.y, 10);
});

test('getInitialSkydivePosition adapts cleanly to mobile and desktop', () => {
  const mobile = getInitialSkydivePosition(390, 844, false);
  assert.ok(mobile.x >= 10);
  assert.ok(mobile.y >= 64);

  const bubble = getInitialSkydivePosition(390, 844, true);
  assert.ok(bubble.x > 200);
});

test('cleanSkydiveSpokenText strips markdown and split tokens for TTS', () => {
  const cleaned = cleanSkydiveSpokenText('مرحباً! [[SPLIT_MSG]] **رائع** ```json {"a":1} ``` تم التنفيذ');
  assert.equal(cleaned, 'مرحباً! رائع تم التنفيذ');
});

test('buildSkydiveModeLabel describes the real active overlay mode honestly', () => {
  assert.ok(
    buildSkydiveModeLabel({
      hasAndroidOverlayBridge: true,
      hasDocumentPip: false,
      hasScreenCapture: false,
      hasSpeechRecognition: true,
      hasSpeechSynthesis: true,
    }).includes('أندرويد')
  );
  assert.ok(
    buildSkydiveModeLabel({
      hasAndroidOverlayBridge: false,
      hasDocumentPip: true,
      hasScreenCapture: true,
      hasSpeechRecognition: true,
      hasSpeechSynthesis: true,
    }).includes('خارج المتصفح')
  );
});
