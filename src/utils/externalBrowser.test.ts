import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildExternalBrowserHostPageHtml,
  rewriteHtmlForExternalProxy,
} from './externalBrowser';

test('rewriteHtmlForExternalProxy strips blockers, resolves relative URLs, and injects Nawa bridge', () => {
  const raw = `<!doctype html>
  <html>
    <head>
      <meta http-equiv="Content-Security-Policy" content="default-src 'self'">
      <meta http-equiv="X-Frame-Options" content="SAMEORIGIN">
      <link rel="stylesheet" href="/assets/app.css" integrity="sha384-xyz">
      <style>body { background-image: url('/img/bg.png'); }</style>
    </head>
    <body>
      <script>if (top !== self) { top.location = self.location; }</script>
      <a href="/about">About</a>
      <img src="logo.png" srcset="/img/1x.png 1x, /img/2x.png 2x" />
    </body>
  </html>`;

  const out = rewriteHtmlForExternalProxy(raw, 'https://shop.example.com/dir/page.html', 'sess-1');
  assert.doesNotMatch(out, /Content-Security-Policy/i);
  assert.doesNotMatch(out, /X-Frame-Options/i);
  assert.doesNotMatch(out, /integrity=/i);
  assert.doesNotMatch(out, /top\.location\s*=/i);
  assert.match(out, /href="https:\/\/shop\.example\.com\/assets\/app\.css"/);
  assert.match(out, /href="https:\/\/shop\.example\.com\/about"/);
  assert.match(out, /src="https:\/\/shop\.example\.com\/dir\/logo\.png"/);
  assert.match(out, /https:\/\/shop\.example\.com\/img\/2x\.png 2x/);
  assert.match(out, /url\("https:\/\/shop\.example\.com\/img\/bg\.png"\)/);
  assert.match(out, /<base href="https:\/\/shop\.example\.com\/dir\/page\.html" target="_self" \/>/);
  assert.match(out, /data-nawa-bridge="true"/);
});

test('buildExternalBrowserHostPageHtml builds standalone host UI and escapes embedded script tags', () => {
  const html = buildExternalBrowserHostPageHtml({
    sessionId: 'sess-demo',
    initialUrl: 'https://example.com/',
    initialTitle: 'Example Site',
    initialHtml: '<html><body><h1>Test</h1><script>var x = 1;</script></body></html>',
    hasOriginal: true,
  });

  assert.match(html, /data-testid="ext-browser-iframe"/);
  assert.doesNotMatch(html, /data-testid="ext-inspector-btn"/);
  assert.doesNotMatch(html, /data-testid="ext-links-btn"/);
  assert.doesNotMatch(html, /data-testid="ext-nawa-command-form"/);
  assert.match(html, /\/ws\/browser-bridge/);
  assert.match(html, /\/live-page\//);
  assert.match(html, /<\\\/script>/);
});
