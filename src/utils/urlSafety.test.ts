import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAndroidBrowserIntentUrl,
  extractBareSiteNameCandidate,
  extractSafeExternalUrls,
  isAndroidStandaloneOrWebView,
  isRestrictedNetworkHost,
  normalizeArabicIntentText,
  normalizeWebUrlInput,
  resolveImmediateExternalLaunchUrl,
  resolveKnownSiteAliasUrl,
  sanitizeExternalUrl,
  unwrapSearchInterstitialUrl,
} from './urlSafety';

test('sanitizeExternalUrl allows http/https only and rejects dangerous schemes', () => {
  assert.equal(sanitizeExternalUrl('https://example.com/path?a=1'), 'https://example.com/path?a=1');
  assert.equal(sanitizeExternalUrl('http://news.ycombinator.com'), 'http://news.ycombinator.com/');
  assert.equal(sanitizeExternalUrl('\u200fhttps://example.com/rtl\u200e'), 'https://example.com/rtl');
  assert.equal(sanitizeExternalUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeExternalUrl('data:text/html,<script>'), null);
  assert.equal(sanitizeExternalUrl('file:///etc/passwd'), null);
});

test('normalizeWebUrlInput handles bare domains and rejects unsafe schemes', () => {
  assert.equal(normalizeWebUrlInput('reddit.com/r/technology'), 'https://reddit.com/r/technology');
  assert.equal(normalizeWebUrlInput('\u200fgoogle.com\u200e'), 'https://google.com/');
  assert.equal(normalizeWebUrlInput('http://example.com'), 'http://example.com/');
  assert.equal(normalizeWebUrlInput('javascript:alert(1)'), null);
  assert.equal(normalizeWebUrlInput('not a domain'), null);
});

test('isRestrictedNetworkHost blocks localhost, metadata IPs, RFC1918, integer IPv4, and IPv6 ULA', () => {
  assert.equal(isRestrictedNetworkHost('localhost'), true);
  assert.equal(isRestrictedNetworkHost('127.0.0.1'), true);
  assert.equal(isRestrictedNetworkHost('169.254.169.254'), true);
  assert.equal(isRestrictedNetworkHost('10.0.0.5'), true);
  assert.equal(isRestrictedNetworkHost('172.16.0.1'), true);
  assert.equal(isRestrictedNetworkHost('192.168.1.10'), true);
  assert.equal(isRestrictedNetworkHost('2130706433'), true);
  assert.equal(isRestrictedNetworkHost('[::1]'), true);
  assert.equal(isRestrictedNetworkHost('fc00::1'), true);
  assert.equal(isRestrictedNetworkHost('example.com'), false);
  assert.equal(isRestrictedNetworkHost('8.8.8.8'), false);
});

test('extractSafeExternalUrls deduplicates and strips trailing punctuation safely', () => {
  const urls = extractSafeExternalUrls(
    'زوروا https://example.com/page، وأيضاً https://example.com/page و https://developer.mozilla.org/ar.'
  );
  assert.deepEqual(urls, [
    'https://example.com/page',
    'https://developer.mozilla.org/ar',
  ]);
});

test('extractSafeExternalUrls extracts bare domains across modern TLDs while ignoring filenames, emails, and decimals', () => {
  const urls = extractSafeExternalUrls(
    'افتح google.com و discord.gg و my-site.xyz وكذلك en.wikipedia.org/wiki/AI وتجاهل main.py و report.pdf و user@example.com و 3.14'
  );
  assert.deepEqual(urls, [
    'https://google.com/',
    'https://discord.gg/',
    'https://my-site.xyz/',
    'https://en.wikipedia.org/wiki/AI',
  ]);
});

test('resolveKnownSiteAliasUrl resolves Arabic and English popular site names', () => {
  assert.equal(resolveKnownSiteAliasUrl('افتح جوجل في المتصفح'), 'https://www.google.com/');
  assert.equal(resolveKnownSiteAliasUrl('ادخل يوتيوب الان'), 'https://www.youtube.com/');
  assert.equal(resolveKnownSiteAliasUrl('open wikipedia'), 'https://ar.wikipedia.org/');
  assert.equal(resolveKnownSiteAliasUrl('افتحي نتفلكس'), 'https://www.netflix.com/');
  assert.equal(resolveKnownSiteAliasUrl('افتحي سبوتيفاي'), 'https://open.spotify.com/');
  assert.equal(resolveKnownSiteAliasUrl('افتحي كانفا'), 'https://www.canva.com/');
  assert.equal(resolveKnownSiteAliasUrl('افتحي موقع الجزيرة'), 'https://www.aljazeera.net/');
  assert.equal(resolveKnownSiteAliasUrl('مرحبا كيف حالك'), null);
});

test('extractBareSiteNameCandidate extracts unknown site names without .com while ignoring ordinary chat', () => {
  assert.equal(extractBareSiteNameCandidate('افتحي موقع airbnb'), 'airbnb');
  assert.equal(extractBareSiteNameCandidate('افتحي vercel'), 'vercel');
  assert.equal(extractBareSiteNameCandidate('open supabase'), 'supabase');
  assert.equal(extractBareSiteNameCandidate('افتحي موقع سوق المفتوح'), 'سوق المفتوح');
  assert.equal(extractBareSiteNameCandidate('افتحي موقع linear بدون دوت كوم'), 'linear');
  assert.equal(extractBareSiteNameCandidate('افتحي المتصفح'), null);
  assert.equal(extractBareSiteNameCandidate('افتحي محرر الفيديو'), null);
  assert.equal(extractBareSiteNameCandidate('افتحي الباب'), null);
  assert.equal(extractBareSiteNameCandidate('كيف أفتح قناة يوتيوب'), null);
  assert.equal(extractBareSiteNameCandidate('أعطني مثال على البرمجة'), null);
  assert.equal(extractBareSiteNameCandidate('افتحي https://example.com'), null);
});

test('buildAndroidBrowserIntentUrl builds valid Android browser intent URIs and rejects unsafe schemes', () => {
  const httpsIntent = buildAndroidBrowserIntentUrl('https://www.google.com/search?q=nawa#top');
  assert.equal(
    httpsIntent,
    'intent://www.google.com/search?q=nawa#top#Intent;scheme=https;action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;S.browser_fallback_url=https%3A%2F%2Fwww.google.com%2Fsearch%3Fq%3Dnawa%23top;end'
  );
  const httpIntent = buildAndroidBrowserIntentUrl('http://example.com');
  assert.equal(
    httpIntent,
    'intent://example.com/#Intent;scheme=http;action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;S.browser_fallback_url=http%3A%2F%2Fexample.com%2F;end'
  );
  assert.equal(buildAndroidBrowserIntentUrl('javascript:alert(1)'), null);
  assert.equal(buildAndroidBrowserIntentUrl('data:text/html,hi'), null);
});

test('normalizeArabicIntentText normalizes hamza alef, alef maqsura, diacritics, and spacing', () => {
  assert.equal(normalizeArabicIntentText('إفتحي   المتصفح'), 'افتحي المتصفح');
  assert.equal(normalizeArabicIntentText('أَعملي على إرسالِ الرسالة'), 'اعملي علي ارسال الرسالة');
});

test('unwrapSearchInterstitialUrl extracts validated destination from Google sorry interstitial', () => {
  assert.equal(
    unwrapSearchInterstitialUrl(
      'https://www.google.com/sorry/index?continue=https%3A%2F%2Fwww.google.com%2Fsearch%3Fq%3Dtest&q=abc'
    ),
    'https://www.google.com/search?q=test'
  );
  assert.equal(
    unwrapSearchInterstitialUrl(
      'https://www.google.com/sorry/index?continue=javascript%3Aalert(1)'
    ),
    'https://www.google.com/sorry/index?continue=javascript%3Aalert(1)'
  );
  assert.equal(
    unwrapSearchInterstitialUrl('https://ar.wikipedia.org/wiki/AI'),
    'https://ar.wikipedia.org/wiki/AI'
  );
});

test('isAndroidStandaloneOrWebView distinguishes normal Chrome tabs from PWA/WebView/embedded hosts', () => {
  const androidChromeUa = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36';
  const androidWebViewUa = 'Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36';
  assert.equal(isAndroidStandaloneOrWebView(androidChromeUa, false, '', false), false);
  assert.equal(isAndroidStandaloneOrWebView(androidChromeUa, true, '', false), true);
  assert.equal(isAndroidStandaloneOrWebView(androidChromeUa, false, '', true), true);
  assert.equal(isAndroidStandaloneOrWebView(androidWebViewUa, false, '', false), true);
  assert.equal(isAndroidStandaloneOrWebView('Mozilla/5.0 (Windows NT 10.0)', true, '', true), false);
});

test('resolveImmediateExternalLaunchUrl opens direct browser/site commands immediately and defers multi-step actions', () => {
  assert.equal(resolveImmediateExternalLaunchUrl('إفتحي المتصفح'), 'https://www.google.com/');
  assert.equal(
    resolveImmediateExternalLaunchUrl('افتحي المتصفح', 'https://www.youtube.com/'),
    'https://www.youtube.com/'
  );
  assert.equal(
    resolveImmediateExternalLaunchUrl('افتحي https://www.youtube.com/'),
    'https://www.youtube.com/'
  );
  assert.equal(resolveImmediateExternalLaunchUrl('افتحي يوتيوب'), 'https://www.youtube.com/');
  // Multi-step commands must wait for the server to resolve the target search/video URL
  assert.equal(resolveImmediateExternalLaunchUrl('افتحي يوتيوب وشغلي اول فيديو'), null);
  assert.equal(resolveImmediateExternalLaunchUrl('افتحي جوجل وابحثي عن الذكاء الاصطناعي'), null);
  assert.equal(resolveImmediateExternalLaunchUrl('شغل اول فيديو في الموقع'), null);
  assert.equal(resolveImmediateExternalLaunchUrl('ارجعي خطوة للخلف في المتصفح', 'https://ar.wikipedia.org/'), null);
});

