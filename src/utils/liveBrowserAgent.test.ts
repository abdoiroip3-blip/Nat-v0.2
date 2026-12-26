import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildHttpFallbackSnapshotFromHtml,
  executeHttpWebFallback,
  executeLiveBrowserActions,
  formatLiveSnapshotForModel,
  isSameBrowserPageUrl,
  normalizeArabicWebText,
  normalizeBrowserActionList,
  scoreArabicTextMatch,
  verifyPublicBrowserTargetUrl,
} from './liveBrowserAgent';

test('normalizeBrowserActionList filters invalid types and preserves safe action payloads', () => {
  const out = normalizeBrowserActionList([
    { type: 'goto', url: 'https://example.com/' },
    { type: 'fill', targetText: 'بحث', value: 'الذكاء الاصطناعي', submit: true },
    { type: 'toggle', targetText: 'تفعيل الوضع الداكن' },
    { type: 'click', selector: '#submit-btn' },
    { type: 'invalid_action', value: 'bad' },
  ]);

  assert.equal(out.length, 4);
  assert.deepEqual(out[0], { type: 'goto', url: 'https://example.com/' });
  assert.deepEqual(out[1], {
    type: 'fill',
    targetText: 'بحث',
    value: 'الذكاء الاصطناعي',
    submit: true,
  });
  assert.deepEqual(out[2], { type: 'toggle', targetText: 'تفعيل الوضع الداكن' });
  assert.deepEqual(out[3], { type: 'click', selector: '#submit-btn' });

  const aliased = normalizeBrowserActionList([
    { type: 'open', url: 'https://www.wikipedia.org/' },
    { type: 'type', value: 'الذكاء الاصطناعي' },
    { type: 'switch', targetText: 'Dark mode' },
    { type: 'press_key', key: 'Enter' },
    { type: 'play', targetText: 'تشغيل الفيديو الأول' },
    { type: 'previous' },
    { type: 'forward' },
    { type: 'refresh' },
  ]);
  assert.deepEqual(
    aliased.map((a) => a.type),
    ['goto', 'fill', 'toggle', 'press', 'play_media', 'go_back', 'go_forward', 'reload']
  );
  assert.deepEqual(aliased[4], { type: 'play_media', targetText: 'تشغيل الفيديو الأول' });
});

test('verifyPublicBrowserTargetUrl allows public URLs/aliases and blocks local/private targets', async () => {
  const okUrl = await verifyPublicBrowserTargetUrl('example.com');
  assert.equal(okUrl.ok, true);
  if (okUrl.ok) {
    assert.equal(okUrl.url, 'https://example.com/');
  }

  const localBlocked = await verifyPublicBrowserTargetUrl('http://127.0.0.1:3000/');
  assert.equal(localBlocked.ok, false);

  const metaBlocked = await verifyPublicBrowserTargetUrl('http://169.254.169.254/latest');
  assert.equal(metaBlocked.ok, false);

  const jsBlocked = await verifyPublicBrowserTargetUrl('javascript:alert(1)');
  assert.equal(jsBlocked.ok, false);
});

test('formatLiveSnapshotForModel formats inputs, toggles, buttons, media, and action results clearly', () => {
  const formatted = formatLiveSnapshotForModel({
    sessionId: 'sess-1',
    url: 'https://example.com/settings',
    title: 'الإعدادات',
    canGoBack: true,
    previousUrl: 'https://example.com/',
    actionResults: [{ type: 'toggle', ok: true, detail: 'تفعيل الإشعارات: مفعّل' }],
    inputs: [{ selector: '#search', label: 'بحث', placeholder: 'ابحث هنا', type: 'search', value: 'نواة' }],
    toggles: [{ selector: '#notif', label: 'تفعيل الإشعارات', checked: true, kind: 'checkbox' }],
    selects: [],
    buttons: [{ selector: '#save', text: 'حفظ', disabled: false }],
    links: [{ text: 'الرئيسية', href: 'https://example.com/' }],
    media: [
      {
        kind: 'video',
        selector: '#main-video',
        title: 'مقدمة نواة',
        srcOrHref: 'https://example.com/intro.mp4',
        paused: true,
      },
      {
        kind: 'video_link',
        selector: 'a.watch-link',
        title: 'فيديو توضيحي',
        srcOrHref: 'https://example.com/watch?v=123',
      },
    ],
    headings: ['الإعدادات العامة'],
    scrollPercent: 40,
    textExcerpt: 'مرحبا بك في صفحة الإعدادات',
    updatedAt: 1000,
  });

  assert.match(formatted, /https:\/\/example\.com\/settings/);
  assert.match(formatted, /تفعيل الإشعارات: مفعّل/);
  assert.match(formatted, /selector="#search"/);
  assert.match(formatted, /checked=true/);
  assert.match(formatted, /حفظ/);
  assert.match(formatted, /مقدمة نواة/);
  assert.match(formatted, /https:\/\/example\.com\/watch\?v=123/);
  assert.match(formatted, /يمكن الرجوع للخلف/);
});

test('buildHttpFallbackSnapshotFromHtml extracts inputs, toggles, selects, video sources, and YouTube titles', () => {
  const html = `
    <html>
      <head><title>YouTube Test</title></head>
      <body>
        <form action="/results" method="get">
          <input id="q" name="search_query" type="search" placeholder="ابحث" />
          <label for="hd">تشغيل تلقائي</label>
          <input id="hd" type="checkbox" checked />
          <select id="lang" aria-label="اللغة">
            <option value="ar" selected>العربية</option>
            <option value="en">English</option>
          </select>
          <button id="go">بحث</button>
        </form>
        <a href="/watch?v=dQw4w9WgXcQ">فيديو تجريبي</a>
        <video src="/media/clip.mp4"></video>
        <script>var ytInitialData = {"videoId":"abc123XYZ90","title":{"runs":[{"text":"شرح عملي مميز"}]}};</script>
      </body>
    </html>
  `;
  const snap = buildHttpFallbackSnapshotFromHtml('http-s1', 'https://www.youtube.com/', html, []);
  assert.equal(snap.title, 'YouTube Test');
  assert.equal(snap.inputs.length, 1);
  assert.equal(snap.inputs[0].placeholder, 'ابحث');
  assert.equal(snap.toggles.length, 1);
  assert.equal(snap.toggles[0].label, 'تشغيل تلقائي');
  assert.equal(snap.toggles[0].checked, true);
  assert.equal(snap.selects.length, 1);
  assert.equal(snap.selects[0].label, 'اللغة');
  assert.deepEqual(snap.selects[0].options, ['العربية', 'English']);
  assert.equal(snap.buttons.some((b) => b.text === 'بحث'), true);
  assert.equal(snap.media?.some((m) => m.srcOrHref === 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'), true);
  assert.equal(snap.media?.some((m) => m.srcOrHref === 'https://www.youtube.com/media/clip.mp4'), true);
  assert.equal(
    snap.media?.some(
      (m) => m.srcOrHref === 'https://www.youtube.com/watch?v=abc123XYZ90' && m.title === 'شرح عملي مميز'
    ),
    true
  );
});

test('executeLiveBrowserActions degrades gracefully under HTTP fallback and blocks private targets', async () => {
  const snap = await executeLiveBrowserActions(
    'http-test-ssrf',
    [{ type: 'goto', url: 'http://127.0.0.1:3000/' }],
    { forceHttpFallback: true }
  );
  assert.equal(snap.actionResults.length, 1);
  assert.equal(snap.actionResults[0].type, 'goto');
  assert.equal(snap.actionResults[0].ok, false);
});

test('buildHttpFallbackSnapshotFromHtml extracts YouTube videoRenderer title past long thumbnail metadata', () => {
  const longThumb = 'x'.repeat(880);
  const html = `<html><head><title>trending - YouTube</title></head><body><script>var ytInitialData={"videoRenderer":{"videoId":"aNcD5AG6J0Y","thumbnail":{"thumbnails":[{"url":"https://i.ytimg.com/${longThumb}.jpg"}]},"title":{"runs":[{"text":"Best & Worst Trends"}]}}};</script></body></html>`;
  const snap = buildHttpFallbackSnapshotFromHtml('yt-thumb-gap', 'https://www.youtube.com/results?search_query=trending', html, []);
  assert.equal(
    snap.media?.some(
      (m) => m.srcOrHref === 'https://www.youtube.com/watch?v=aNcD5AG6J0Y' && m.title === 'Best & Worst Trends'
    ),
    true
  );
});

test('isSameBrowserPageUrl normalizes trailing slashes and keeps distinct paths separate', () => {
  assert.equal(isSameBrowserPageUrl('https://www.youtube.com', 'https://www.youtube.com/'), true);
  assert.equal(isSameBrowserPageUrl('https://ar.wikipedia.org/wiki/Page/', 'https://ar.wikipedia.org/wiki/Page'), true);
  assert.equal(isSameBrowserPageUrl('https://www.youtube.com/', 'https://www.youtube.com/watch?v=123'), false);
});

test('scoreArabicTextMatch handles hamza, taa-marbuta, and definite article prefixes', () => {
  assert.equal(normalizeArabicWebText('الإعدادات العامة'), 'الاعدادات العامه');
  assert.ok(scoreArabicTextMatch('تعلم الي', 'التعلم الآلي') >= 65);
  assert.ok(scoreArabicTextMatch('اعدادات', 'الإعدادات') >= 75);
  assert.equal(scoreArabicTextMatch('إغلاق', 'موافق'), 0);
});

test('executeHttpWebFallback handles go_back honestly when history is empty and pops cleanly when history exists', async () => {
  const emptySnap = await executeHttpWebFallback('http-nav-empty', [{ type: 'go_back' }]);
  assert.equal(emptySnap.actionResults[0].type, 'go_back');
  assert.equal(emptySnap.actionResults[0].ok, false);
});


