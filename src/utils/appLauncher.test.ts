import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyLaunchToExternalSession,
  formatExternalAppSessionForModel,
  resolveExternalAppAction,
  resolveExternalAppLaunch,
} from './appLauncher.ts';

test('resolveExternalAppLaunch resolves Arabic/English app names and blocks unsafe schemes', () => {
  const wa = resolveExternalAppLaunch('افتح واتساب', true);
  assert.ok(wa);
  assert.equal(wa.appLabel, 'واتساب');
  assert.ok(wa.intentUrl.includes('com.whatsapp'));
  assert.ok(wa.webFallbackUrl.startsWith('https://'));

  const rawPkg = resolveExternalAppLaunch('com.spotify.music', true);
  assert.ok(rawPkg && rawPkg.intentUrl.includes('com.spotify.music'));

  assert.equal(resolveExternalAppLaunch('javascript:alert(1)', true), null);
  assert.equal(resolveExternalAppLaunch('file:///etc/passwd', false), null);
});

test('resolveExternalAppAction preserves active session and builds exact deep-links without resetting to home', () => {
  const openYt = resolveExternalAppAction({ appName: 'يوتيوب', action: 'open' }, { isAndroidDevice: true });
  assert.ok(openYt);
  assert.equal(openYt.appId, 'youtube');
  const session1 = applyLaunchToExternalSession(null, openYt, 'فتح يوتيوب', 1000);

  // Follow-up omits appName — MUST stay on YouTube and deep-link to exact channel!
  const ch = resolveExternalAppAction(
    { action: 'open_channel', target: '@Fireship' },
    { isAndroidDevice: true, activeSession: session1 }
  );
  assert.ok(ch);
  assert.equal(ch.appId, 'youtube');
  assert.equal(ch.webFallbackUrl, 'https://www.youtube.com/@Fireship');
  assert.ok(ch.intentUrl.includes('intent://www.youtube.com/@Fireship'));
  assert.ok(ch.intentUrl.includes('com.google.android.youtube'));

  const session2 = applyLaunchToExternalSession(session1, ch, 'قناة Fireship', 2000);
  assert.equal(session2.history.length, 2);

  // Follow-up plays a specific resolved video URL
  const exactVid = resolveExternalAppAction(
    { action: 'play_video', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', query: 'test video' },
    { isAndroidDevice: true, activeSession: session2 }
  );
  assert.ok(exactVid);
  assert.equal(exactVid.webFallbackUrl, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(exactVid.resolvedExact, true);

  const formatted = formatExternalAppSessionForModel(session2, {
    source: 'share_target',
    appLabel: 'يوتيوب',
    url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    title: 'Sample',
    timestamp: 3000,
  });
  assert.ok(formatted.includes('يوتيوب'));
  assert.ok(formatted.includes('https://www.youtube.com/@Fireship'));
  assert.ok(formatted.includes('مشاركة مباشرة من تطبيق آخر'));
});

test('resolveExternalAppAction supports TikTok, Instagram, WhatsApp, Maps, X, and blocks javascript URLs', () => {
  const tt = resolveExternalAppAction({ appName: 'تيك توك', action: 'open_profile', target: '@nawa_dev' });
  assert.equal(tt?.webFallbackUrl, 'https://www.tiktok.com/@nawa_dev');

  const ig = resolveExternalAppAction({ appName: 'انستقرام', action: 'open_profile', target: 'openai' });
  assert.equal(ig?.webFallbackUrl, 'https://www.instagram.com/openai/');

  const map = resolveExternalAppAction({ appName: 'خرائط جوجل', action: 'navigate', query: 'الرياض' });
  assert.ok(map?.webFallbackUrl.includes('google.com/maps/search'));

  const wa = resolveExternalAppAction({ appName: 'واتساب', action: 'send_message', target: '+966500000000', messageText: 'هلا' });
  assert.ok(wa?.webFallbackUrl.startsWith('https://wa.me/966500000000'));

  assert.equal(resolveExternalAppAction({ appName: 'يوتيوب', url: 'javascript:alert(1)' }), null);
});

test('resolveExternalAppAction builds exact Play Store search and details links', () => {
  const search = resolveExternalAppAction({ appName: 'بلاي ستور', action: 'search', query: 'واتساب' });
  assert.ok(search);
  assert.equal(search.appId, 'playstore');
  assert.ok(search.webFallbackUrl.includes('play.google.com/store/search?q='));
  assert.ok(search.webFallbackUrl.includes('c=apps'));

  const details = resolveExternalAppAction({
    appName: 'بلاي ستور',
    action: 'open',
    target: 'com.whatsapp',
  });
  assert.ok(details);
  assert.equal(details.webFallbackUrl, 'https://play.google.com/store/apps/details?id=com.whatsapp');

  const pkgSearch = resolveExternalAppAction({
    appName: 'com.android.vending',
    action: 'search',
    query: 'واتساب',
  });
  assert.ok(pkgSearch);
  assert.equal(pkgSearch.appId, 'playstore');
  assert.ok(pkgSearch.webFallbackUrl.includes('play.google.com/store/search?q='));
});
