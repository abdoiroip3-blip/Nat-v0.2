import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyWebpageEditsToHtml,
  buildFallbackBrowserShellHtml,
  extractOpenWebpageContextSnippet,
  extractWebpageDomOutline,
  prepareFetchedWebpageHtml,
} from './webpageEditor';

test('prepareFetchedWebpageHtml injects base tag, visibility guard, preview shim, and strips meta refresh and CSP', () => {
  const raw = `<!doctype html><html><head><meta http-equiv="refresh" content="0;url=https://evil.com"><meta http-equiv="Content-Security-Policy" content="default-src 'self'"><link rel="stylesheet" href="/style.css" integrity="sha384-abc"><title>Test</title></head><body><h1>Hi</h1></body></html>`;
  const clean = prepareFetchedWebpageHtml(raw, 'https://example.com/page');
  assert.match(clean, /<base href="https:\/\/example\.com\/page" target="_blank" \/>/);
  assert.match(clean, /data-nawa-visibility-guard="true"/);
  assert.match(clean, /data-nawa-preview-shim="true"/);
  assert.doesNotMatch(clean, /http-equiv="refresh"/i);
  assert.doesNotMatch(clean, /Content-Security-Policy/i);
  assert.doesNotMatch(clean, /integrity=/i);
});

test('buildFallbackBrowserShellHtml creates editable RTL fallback page with escaped text and safe external link', () => {
  const html = buildFallbackBrowserShellHtml('https://www.reddit.com/r/news', {
    title: 'Reddit <Test>',
    excerpt: 'محتوى تجريبي <script>alert(1)</script>',
  });
  assert.match(html, /id="page-title"/);
  assert.match(html, /id="page-content"/);
  assert.match(html, /Reddit &lt;Test&gt;/);
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  assert.match(html, /href="https:\/\/www\.reddit\.com\/r\/news"/);
});

test('extractWebpageDomOutline summarizes headings, buttons, and selectors', () => {
  const raw = `<html><head><title>متجر نواة</title></head><body><header id="top-nav"><a href="/home">الرئيسية</a></header><main><h1 class="hero-title">أهلاً بكم</h1><button id="buy-btn">اشترِ الآن</button></main></body></html>`;
  const outline = extractWebpageDomOutline(raw, 'https://example.com/');
  assert.equal(outline.title, 'متجر نواة');
  assert.deepEqual(outline.headings, ['أهلاً بكم']);
  assert.ok(outline.buttons.includes('اشترِ الآن'));
  assert.ok(outline.sampleSelectors.includes('#top-nav'));
  assert.ok(outline.sampleSelectors.includes('#buy-btn'));
});

test('applyWebpageEditsToHtml injects CSS, updates title, and embeds DOM edits safely', () => {
  const base = '<!doctype html><html><head><title>Old</title></head><body><h1>Hello</h1></body></html>';
  const result = applyWebpageEditsToHtml(base, [
    { type: 'set_title', value: 'New Title' },
    { type: 'inject_css', value: 'body { background: #0f172a; color: #fff; }' },
    { type: 'set_text', selector: 'h1', value: 'مرحباً بالعالم' },
    { type: 'insert_html', value: '<section id="promo">عرض خاص</section>' },
  ]);
  assert.equal(result.appliedCount, 4);
  assert.match(result.html, /<title>New Title<\/title>/);
  assert.match(result.html, /data-nawa-edit-css="true"/);
  assert.match(result.html, /body \{ background: #0f172a; color: #fff; \}/);
  assert.match(result.html, /data-nawa-webpage-edits="true"/);
  assert.match(result.html, /مرحباً بالعالم/);
  assert.match(result.html, /document\.querySelector\('main, article, #main, \.content, body'\)/);
});

test('extractOpenWebpageContextSnippet extracts body DOM, selectors, and applied CSS while stripping head styles and scripts', () => {
  const raw = `<!doctype html><html><head><style>.giant-css{color:red}</style><style data-nawa-edit-css="true">body{background:#111}</style><script>console.log("hidden")</script><title>صفحة التجربة</title></head><body><main id="app"><h1>عنوان رئيسي</h1><p>محتوى مهم داخل الصفحة</p></main></body></html>`;
  const snippet = extractOpenWebpageContextSnippet(raw, 'https://example.com/demo');
  assert.match(snippet, /URL: https:\/\/example\.com\/demo/);
  assert.match(snippet, /AppliedCSS: body\{background:#111\}/);
  assert.match(snippet, /BodyDOM:.*عنوان رئيسي/);
  assert.doesNotMatch(snippet, /giant-css/);
  assert.doesNotMatch(snippet, /console\.log/);
});

test('prepareFetchedWebpageHtml neutralizes frame-busting scripts and x-frame-options meta tags', () => {
  const raw = `<!doctype html><html><head><meta http-equiv="X-Frame-Options" content="DENY"></head><body><script>if (top !== self) { top.location = self.location; }</script><h1>Loaded</h1></body></html>`;
  const clean = prepareFetchedWebpageHtml(raw, 'https://example.com/');
  assert.doesNotMatch(clean, /X-Frame-Options/i);
  assert.doesNotMatch(clean, /top\.location\s*=/i);
  assert.doesNotMatch(clean, /top\s*!==\s*self/i);
  assert.match(clean, /<h1>Loaded<\/h1>/);
});

test('buildFallbackBrowserShellHtml renders browsable page-links section when links are provided', () => {
  const html = buildFallbackBrowserShellHtml('https://example.com', {
    title: 'Example',
    excerpt: 'Content',
    links: [{ text: 'المزيد <Docs>', url: 'https://example.com/docs' }],
  });
  assert.match(html, /id="page-links"/);
  assert.match(html, /href="https:\/\/example\.com\/docs"/);
  assert.match(html, /المزيد &lt;Docs&gt;/);
});

test('extractWebpageDomOutline extracts resolved PageLinks and applyWebpageEditsToHtml supports set_attr and rewrite_links', () => {
  const raw = `<!doctype html><html><head><title>Links</title></head><body><a id="main-link" href="/old-path">اضغط هنا</a></body></html>`;
  const outline = extractWebpageDomOutline(raw, 'https://example.com/base/');
  assert.equal(outline.links.length, 1);
  assert.equal(outline.links[0].text, 'اضغط هنا');
  assert.equal(outline.links[0].href, 'https://example.com/old-path');

  const snippet = extractOpenWebpageContextSnippet(raw, 'https://example.com/base/');
  assert.match(snippet, /PageLinks:/);
  assert.match(snippet, /old-path/);

  const edited = applyWebpageEditsToHtml(raw, [
    { type: 'set_attr', selector: '#main-link', attr: 'href', value: 'https://new-target.com/' },
    { type: 'rewrite_links', value: 'https://rewritten.example.org/', targetText: 'اضغط' },
  ]);
  assert.equal(edited.appliedCount, 2);
  assert.match(edited.html, /setAttribute/);
  assert.match(edited.html, /rewrite_links/);
});
