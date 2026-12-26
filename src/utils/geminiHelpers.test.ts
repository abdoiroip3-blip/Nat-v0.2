import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildToolSuccessFallbackReply,
  classifyApiError,
  extractGeminiResponseInfo,
  normalizeGeminiHistory,
  safeParseGeminiJson,
} from './geminiHelpers';

test('extractGeminiResponseInfo reads text and skips thought parts when primary .text is empty', () => {
  const info = extractGeminiResponseInfo({
    text: '',
    candidates: [
      {
        finishReason: 'STOP',
        content: {
          parts: [
            { text: 'internal reasoning', thought: true },
            { text: 'مرحباً! هذه هي الإجابة النهائية.' },
          ],
        },
      },
    ],
  });
  assert.equal(info.text, 'مرحباً! هذه هي الإجابة النهائية.');
  assert.equal(info.finishReason, 'STOP');
  assert.equal(info.hasFunctionCalls, false);
});

test('extractGeminiResponseInfo detects function calls cleanly', () => {
  const info = extractGeminiResponseInfo({
    text: undefined,
    functionCalls: [{ name: 'build_or_update_app_or_game', args: {} }],
  });
  assert.equal(info.text, '');
  assert.equal(info.hasFunctionCalls, true);
});

test('normalizeGeminiHistory merges consecutive same-role entries and ensures user-first turn', () => {
  const normalized = normalizeGeminiHistory([
    { role: 'model', text: 'أهلاً بك!' },
    { role: 'model', text: 'كيف أساعدك اليوم؟' },
    { role: 'user', text: 'اصنع لي لعبة' },
    { role: 'user', text: 'بسيطة وسريعة' },
    { role: 'model', text: '   ' },
  ]);
  assert.equal(normalized.length, 3);
  assert.equal(normalized[0].role, 'user');
  assert.equal(normalized[1].role, 'model');
  assert.match(normalized[1].parts?.[0]?.text || '', /أهلاً بك!\nكيف أساعدك اليوم؟/);
  assert.equal(normalized[2].role, 'user');
  assert.match(normalized[2].parts?.[0]?.text || '', /اصنع لي لعبة\nبسيطة وسريعة/);
});

test('safeParseGeminiJson handles fenced markdown JSON and noisy wrappers', () => {
  const parsed = safeParseGeminiJson<{ title: string; count: number }>(
    '```json\n{"title": "مشهد غروب", "count": 3}\n```',
    { title: 'افتراضي', count: 0 }
  );
  assert.deepEqual(parsed, { title: 'مشهد غروب', count: 3 });

  const invalid = safeParseGeminiJson('not json at all', { title: 'fallback', count: 1 });
  assert.deepEqual(invalid, { title: 'fallback', count: 1 });
});

test('buildToolSuccessFallbackReply preserves tool outcomes when followUp text is missing', () => {
  const msg = buildToolSuccessFallbackReply({
    apps: [{ kind: 'browser', title: 'صفحة مثال' }],
    previewCommands: [],
    datasets: [],
    files: [{ filename: 'script.py', title: 'سكربت' }],
    externalLinks: [],
  });
  assert.match(msg, /صفحة مثال/);
  assert.match(msg, /script\.py/);
});

test('classifyApiError does not misclassify arbitrary 400 substrings as API key error', () => {
  const sizeErr = classifyApiError(new Error('Payload limit 40000 exceeded'));
  assert.equal(sizeErr.status, 500);
  assert.doesNotMatch(sizeErr.message, /Settings > Secrets/);

  const keyErr = classifyApiError(new Error('MISSING_API_KEY'));
  assert.equal(keyErr.status, 500);
  assert.match(keyErr.message, /Settings > Secrets/);

  const invalidArgErr = classifyApiError(new Error('400 INVALID_ARGUMENT: role must be user or model'));
  assert.equal(invalidArgErr.status, 400);
  assert.doesNotMatch(invalidArgErr.message, /Settings > Secrets/);

  const playwrightErr = classifyApiError(
    new Error(
      "browserType.launch: Executable doesn't exist at /www-data-home/.cache/ms-playwright/chromium_headless_shell-1259/chrome-headless-shell-linux64/chrome-headless-shell"
    )
  );
  assert.equal(playwrightErr.status, 503);
  assert.doesNotMatch(playwrightErr.message, /Gemini/i);
  assert.doesNotMatch(playwrightErr.message, /www-data-home/i);
});
