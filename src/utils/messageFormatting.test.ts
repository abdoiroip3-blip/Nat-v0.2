import assert from 'node:assert/strict';
import test from 'node:test';
import {
  extractFencedCodeBlocks,
  getCollapsedMessagePreview,
  getMessageBubbleProseText,
  shouldCollapseMessage,
  stripFencedCodeBlocks,
} from './messageFormatting.ts';

test('shouldCollapseMessage returns false for short messages', () => {
  assert.equal(shouldCollapseMessage('مرحباً بك في نواة'), false);
  assert.equal(shouldCollapseMessage('سطر 1\nسطر 2\nسطر 3'), false);
});

test('shouldCollapseMessage returns true when text exceeds 360 chars or 7 lines', () => {
  const longSingleLine = 'أ'.repeat(380);
  assert.equal(shouldCollapseMessage(longSingleLine), true);

  const manyLines = Array.from({ length: 9 }, (_, i) => `سطر رقم ${i + 1}`).join('\n');
  assert.equal(shouldCollapseMessage(manyLines), true);
});

test('getCollapsedMessagePreview truncates long messages cleanly with ellipsis', () => {
  const manyLines = Array.from({ length: 12 }, (_, i) => `السطر رقم ${i + 1}`).join('\n');
  const preview = getCollapsedMessagePreview(manyLines);
  assert.equal(preview.endsWith('…'), true);
  assert.ok(preview.split('\n').length <= 7);
});

test('extractFencedCodeBlocks extracts language and code blocks cleanly', () => {
  const text = [
    'هذا كود بايثون:',
    '```python',
    'print("hello")',
    '```',
    'وكود جافاسكربت:',
    '```js',
    'console.log(1);',
    '```',
  ].join('\n');

  const blocks = extractFencedCodeBlocks(text);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].language, 'python');
  assert.equal(blocks[0].content, 'print("hello")');
  assert.equal(blocks[1].language, 'js');
  assert.equal(blocks[1].content, 'console.log(1);');
});

test('stripFencedCodeBlocks removes code blocks completely while preserving prose', () => {
  const text = [
    'أعددت لك السكربت في بطاقته المخصصة:',
    '',
    '```python',
    'def hello():',
    '    return "world"',
    '```',
    '',
    'يمكنك تحميله أو نسخه مباشرة من الأسفل.',
  ].join('\n');

  const cleaned = stripFencedCodeBlocks(text);
  assert.equal(
    cleaned,
    'أعددت لك السكربت في بطاقته المخصصة:\n\nيمكنك تحميله أو نسخه مباشرة من الأسفل.'
  );
  assert.equal(cleaned.includes('def hello'), false);
});

test('getMessageBubbleProseText strips fenced code when script cards render', () => {
  const raw = '```bash\necho hi\n```';
  assert.equal(getMessageBubbleProseText(raw, true), '');
  assert.equal(getMessageBubbleProseText('رد عادي بدون أكواد', false), 'رد عادي بدون أكواد');
});
