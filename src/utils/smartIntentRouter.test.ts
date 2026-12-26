import test from 'node:test';
import assert from 'node:assert/strict';
import { didUserAskForCode, routeSmartIntent } from './smartIntentRouter.ts';
import type { ExternalAppSession } from './appLauncher.ts';

const youtubeSession: ExternalAppSession = {
  appId: 'youtube',
  appLabel: 'يوتيوب',
  packageName: 'com.google.android.youtube',
  lastUrl: 'https://www.youtube.com',
  lastAction: 'open',
  openedAt: 1000,
  updatedAt: 2000,
  history: [],
};

test('switching from browser to external app or game clears browser context', () => {
  const tiktok = routeSmartIntent({
    prompt: 'افتحي تطبيق تيك توك',
    activeBrowserUrl: 'https://www.google.com',
  });
  assert.equal(tiktok.route, 'switch_to_external_app');
  assert.equal(tiktok.shouldClearBrowserContext, true);
  assert.equal(tiktok.detectedExternalApp?.appId, 'tiktok');

  const pubg = routeSmartIntent({
    prompt: 'افتحي لعبة ببجي',
    activeBrowserUrl: 'https://example.com',
  });
  assert.equal(pubg.route, 'switch_to_external_app');
  assert.equal(pubg.shouldClearBrowserContext, true);
  assert.equal(pubg.detectedExternalApp?.isGame, true);
  assert.equal(pubg.detectedExternalApp?.appId, 'pubg');

  const unknownApp = routeSmartIntent({
    prompt: 'افتحي تطبيق كين ماستر',
    activeBrowserUrl: 'https://example.com',
  });
  assert.equal(unknownApp.route, 'switch_to_external_app');
  assert.equal(unknownApp.shouldClearBrowserContext, true);
  assert.equal(unknownApp.wantsPlayStoreSearch, true);
});

test('Play Store search clears browser context and extracts query', () => {
  const res = routeSmartIntent({
    prompt: 'افتحي بلاي ستور وابحثي عن واتساب',
    activeBrowserUrl: 'https://www.google.com',
  });
  assert.equal(res.route, 'switch_to_external_app');
  assert.equal(res.shouldClearBrowserContext, true);
  assert.equal(res.wantsPlayStoreSearch, true);
  assert.equal(res.detectedExternalApp?.appId, 'playstore');
  assert.ok(res.detectedExternalApp?.query);
});

test('switching from external app to browser or explicit website clears external app context', () => {
  const openBrowser = routeSmartIntent({
    prompt: 'افتحي المتصفح',
    activeExternalApp: youtubeSession,
  });
  assert.equal(openBrowser.route, 'switch_to_browser');
  assert.equal(openBrowser.shouldClearExternalAppContext, true);

  const openWiki = routeSmartIntent({
    prompt: 'افتحي موقع wikipedia.org',
    activeExternalApp: youtubeSession,
  });
  assert.equal(openWiki.route, 'switch_to_browser');
  assert.equal(openWiki.shouldClearExternalAppContext, true);
});

test('follow-up commands stay inside the active context cleanly', () => {
  const ytFollow = routeSmartIntent({
    prompt: 'شغلي فيديو تعلم بايثون',
    activeExternalApp: youtubeSession,
  });
  assert.equal(ytFollow.route, 'continue_external_app');
  assert.equal(ytFollow.detectedExternalApp?.appId, 'youtube');
  assert.equal(ytFollow.detectedExternalApp?.action, 'play_video');

  const browserFollow = routeSmartIntent({
    prompt: 'اضغطي على زر البحث',
    activeBrowserUrl: 'https://www.wikipedia.org',
  });
  assert.equal(browserFollow.route, 'continue_browser');
});

test('normal chat never hijacks browser or external apps and detects code requests', () => {
  const chat = routeSmartIntent({
    prompt: 'كم الساعة الآن وكيف حالك؟',
    activeBrowserUrl: 'https://example.com',
    activeExternalApp: youtubeSession,
  });
  assert.equal(chat.route, 'chat');
  assert.equal(chat.wantsHideScriptsFromReply, true);
  assert.equal(didUserAskForCode('غيري الخلفية إلى أزرق'), false);
  assert.equal(didUserAskForCode('اعطني الكود الذي كتبته'), true);
});

test('detects UI control, delete message, and Termux build routes', () => {
  assert.equal(
    routeSmartIntent({ prompt: 'غيري خلفية التطبيق لتدرج ليلي فخم' }).route,
    'ui_control'
  );
  assert.equal(
    routeSmartIntent({ prompt: 'احذفي آخر رسالة من المحادثة' }).route,
    'delete_message'
  );
  assert.equal(
    routeSmartIntent({ prompt: 'ابني لي موقع متجر الكتروني كامل' }).route,
    'termux_build'
  );
});

test('routes YouTube channel follow-ups with Arabic prepositions and video montage/cut commands', () => {
  const chSearch = routeSmartIntent({
    prompt: 'دوري على قناة أبو فلة',
    activeExternalApp: youtubeSession,
  });
  assert.equal(chSearch.route, 'continue_external_app');
  assert.equal(chSearch.detectedExternalApp?.action, 'open_channel');

  const vidSearch = routeSmartIntent({
    prompt: 'ابحثي عن فيديو شرح البرمجة',
    activeExternalApp: youtubeSession,
  });
  assert.equal(vidSearch.route, 'continue_external_app');
  assert.equal(vidSearch.detectedExternalApp?.action, 'play_video');

  assert.equal(routeSmartIntent({ prompt: 'منتجي الفيديو كامل' }).route, 'video_studio');
  assert.equal(routeSmartIntent({ prompt: 'قصي من 0:05 إلى 0:12' }).route, 'video_studio');
});

test('routes colloquial بلاي سطور update and uninstall requests cleanly', () => {
  const upd = routeSmartIntent({ prompt: 'افتحي بلاي سطور واعملي تحديث لتطبيق واتساب' });
  assert.equal(upd.route, 'switch_to_external_app');
  assert.equal(upd.wantsPlayStoreSearch, true);
  assert.equal(upd.detectedExternalApp?.appId, 'playstore');
  assert.equal(upd.detectedExternalApp?.target, 'com.whatsapp');

  const un = routeSmartIntent({ prompt: 'افتحي بلاي سطور واعملي إلغاء التثبيت لتطبيق تيك توك' });
  assert.equal(un.route, 'switch_to_external_app');
  assert.equal(un.wantsPlayStoreSearch, true);
  assert.equal(un.detectedExternalApp?.target, 'com.zhiliaoapp.musically');
});

