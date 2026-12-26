import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildIosMobileConfigXml,
  sanitizeAgentId,
} from '../../server/iosWebClip.ts';

test('buildIosMobileConfigXml generates valid full-screen Apple WebClip profile with embedded icon', () => {
  const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const xml = buildIosMobileConfigXml({
    baseUrl: 'https://nawa.example.com/some/path#hash',
    agentId: 'nawa-1234_abc',
    iconPngBuffer: fakePng,
    profileUuid: '11111111-1111-4111-8111-111111111111',
    clipUuid: '22222222-2222-4222-8222-222222222222',
  });

  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
  assert.match(xml, /<!DOCTYPE plist PUBLIC "-\/\/Apple\/\/DTD PLIST 1\.0\/\/EN"/);
  assert.match(xml, /<string>com\.apple\.webClip\.managed<\/string>/);
  assert.match(xml, /<key>FullScreen<\/key>\s*<true\/>/);
  assert.match(xml, /<key>IsRemovable<\/key>\s*<true\/>/);
  assert.match(xml, /<key>Precomposed<\/key>\s*<true\/>/);
  assert.match(xml, /<string>https:\/\/nawa\.example\.com\/\?agent=nawa-1234_abc<\/string>/);
  assert.match(xml, new RegExp(fakePng.toString('base64')));
  assert.match(xml, /11111111-1111-4111-8111-111111111111/);
  assert.match(xml, /22222222-2222-4222-8222-222222222222/);
});

test('buildIosMobileConfigXml escapes XML characters and rejects unsafe agentId and protocols', () => {
  assert.equal(sanitizeAgentId('nawa-ok_1'), 'nawa-ok_1');
  assert.equal(sanitizeAgentId('bad"agent<script>'), '');

  const xml = buildIosMobileConfigXml({
    baseUrl: 'https://nawa.example.com',
    agentId: 'invalid<script>',
    label: 'نواة <A&B>',
    description: 'وصف "تجريبي" & \'آمن\'',
    iconPngBuffer: null,
  });

  assert.ok(!xml.includes('<key>Icon</key>'));
  assert.ok(xml.includes('<string>نواة &lt;A&amp;B&gt;</string>'));
  assert.ok(xml.includes('&quot;تجريبي&quot; &amp; &apos;آمن&apos;'));
  assert.ok(xml.includes('<string>https://nawa.example.com/</string>'));
  assert.throws(() =>
    buildIosMobileConfigXml({ baseUrl: 'javascript:alert(1)' })
  );
});
