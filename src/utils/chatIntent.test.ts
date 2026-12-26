import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeChatWebIntent } from './chatIntent';

test('normal conversation in a fresh chat never triggers website opening or browsing', () => {
  const normalPrompts = [
    'مرحبا كيف حالك؟',
    'أعطني مثال على البرمجة بلغة بايثون',
    'كيف أفتح قناة يوتيوب ناجحة؟',
    'اعرضي لي أفضل طرق تعلم جوجل والبرمجة',
    'ما هي أشهر فيديوهات يوتيوب التعليمية؟',
    'لماذا المتصفح بطيء على هاتفي؟',
    'اكتب لي قصة قصيرة عن الذكاء الاصطناعي',
    'صمم لي لعبة ثعبان جميلة',
    'ابحثي عن أفضل وصفات القهوة المختصة',
    'ترجم هذه الجملة للإنجليزية',
    'فعلاً كلامك ممتاز',
    'أخبرني حول تاريخ أمازون وفيسبوك',
  ];

  for (const prompt of normalPrompts) {
    const res = analyzeChatWebIntent({ prompt });
    assert.equal(res.isWebsiteInteractionTurn, false, `Expected non-web turn for: ${prompt}`);
    assert.equal(res.wantsOpenUrl, false, `Expected wantsOpenUrl=false for: ${prompt}`);
    assert.equal(res.wantsOpenBrowserOnly, false, `Expected wantsOpenBrowserOnly=false for: ${prompt}`);
    assert.equal(res.hasWebActionIntent, false, `Expected hasWebActionIntent=false for: ${prompt}`);
  }
});

test('normal conversation AFTER opening a website stays conversational and does not hijack the open site', () => {
  const ctx = {
    activeSessionUrl: 'https://ar.wikipedia.org/wiki/%D8%B0%D9%83%D8%A7%D8%A1_%D8%A7%D8%B5%D8%B7%D9%86%D8%A7%D8%B9%D9%8A',
    fallbackActiveUrl: 'https://ar.wikipedia.org/wiki/%D8%B0%D9%83%D8%A7%D8%A1_%D8%A7%D8%B5%D8%B7%D9%86%D8%A7%D8%B9%D9%8A',
    seedHistoryLength: 2,
  };

  const conversationalFollowUps = [
    'مرحبا كيف حالك اليوم؟',
    'فعلاً موضوع رائع، شكراً لك',
    'اكتب لي قصة قصيرة عن المستقبل',
    'اعملي لي خطة لتعلم البرمجة في شهر',
    'اعملي لي لعبة تفاعلية جميلة',
    'سوي لي جدول لتنظيم وقتي',
    'أخبريني حول هذا الموضوع بالتفصيل',
    'اعطني مثال على ذلك',
    'ترجم لي هذه الفقرة إلى الإنجليزية',
    'ابحثي عن الطقس في الرياض اليوم',
    'غيّر أسلوب كلامك واجعله ودوداً أكثر',
    'رجوعاً إلى كلامنا السابق عن السفر',
    'حدث خطأ أثناء المحادثة',
    'بصوت هادئ وبسيط من فضلك',
    'اخترع لي فكرة مشروع جديد',
  ];

  for (const prompt of conversationalFollowUps) {
    const res = analyzeChatWebIntent({ ...ctx, prompt });
    assert.equal(res.isWebsiteInteractionTurn, false, `Should stay normal chat for: ${prompt}`);
    assert.equal(res.hasWebActionIntent, false, `Should have hasWebActionIntent=false for: ${prompt}`);
    assert.equal(res.hasWebEditIntent, false, `Should have hasWebEditIntent=false for: ${prompt}`);
    assert.equal(res.wantsGoBackInPrompt, false, `Should not trigger go_back for: ${prompt}`);
    assert.equal(res.wantsReloadInPrompt, false, `Should not trigger reload for: ${prompt}`);
  }
});

test('explicit browser, URL, navigation, and DOM interaction prompts are still detected accurately', () => {
  const freshSiteOpen = analyzeChatWebIntent({ prompt: 'افتحي https://ar.wikipedia.org/' });
  assert.equal(freshSiteOpen.wantsOpenUrl, true);
  assert.equal(freshSiteOpen.isWebsiteInteractionTurn, true);

  const openBrowser = analyzeChatWebIntent({ prompt: 'إفتحي المتصفح' });
  assert.equal(openBrowser.wantsOpenBrowserOnly, true);
  assert.equal(openBrowser.isWebsiteInteractionTurn, true);

  const openYoutubeAndPlay = analyzeChatWebIntent({ prompt: 'افتحي يوتيوب وشغلي اول فيديو' });
  assert.deepEqual(openYoutubeAndPlay.promptUrls, ['https://www.youtube.com/']);
  assert.equal(openYoutubeAndPlay.hasWebActionIntent, true);
  assert.equal(openYoutubeAndPlay.wantsPlayVideoInPrompt, true);
  assert.equal(openYoutubeAndPlay.isWebsiteInteractionTurn, true);

  const activeCtx = {
    activeSessionUrl: 'https://ar.wikipedia.org/wiki/%D8%B0%D9%83%D8%A7%D8%A1_%D8%A7%D8%B5%D8%B7%D9%86%D8%A7%D8%B9%D9%8A',
    fallbackActiveUrl: 'https://ar.wikipedia.org/wiki/%D8%B0%D9%83%D8%A7%D8%A1_%D8%A7%D8%B5%D8%B7%D9%86%D8%A7%D8%B9%D9%8A',
    seedHistoryLength: 2,
  };

  const searchInSite = analyzeChatWebIntent({ ...activeCtx, prompt: 'ابحثي عن الذكاء الاصطناعي في الموقع' });
  assert.equal(searchInSite.hasWebActionIntent, true);
  assert.equal(searchInSite.isWebsiteInteractionTurn, true);

  const goBackDialect = analyzeChatWebIntent({ ...activeCtx, prompt: 'إرجعي خطو لي الخلف' });
  assert.equal(goBackDialect.wantsGoBackInPrompt, true);
  assert.equal(goBackDialect.hasWebActionIntent, true);
  assert.equal(goBackDialect.isWebsiteInteractionTurn, true);

  const goForward = analyzeChatWebIntent({ ...activeCtx, prompt: 'تقدمي خطوة للأمام' });
  assert.equal(goForward.wantsGoForwardInPrompt, true);
  assert.equal(goForward.hasWebActionIntent, true);
  assert.equal(goForward.isWebsiteInteractionTurn, true);

  const reloadPage = analyzeChatWebIntent({ ...activeCtx, prompt: 'أعيدي تحميل الصفحة' });
  assert.equal(reloadPage.wantsReloadInPrompt, true);
  assert.equal(reloadPage.hasWebActionIntent, true);
  assert.equal(reloadPage.isWebsiteInteractionTurn, true);

  const clickLink = analyzeChatWebIntent({ ...activeCtx, prompt: 'اضغطي على رابط تعلم الي' });
  assert.equal(clickLink.hasWebActionIntent, true);
  assert.equal(clickLink.isWebsiteInteractionTurn, true);

  const fillBox = analyzeChatWebIntent({ ...activeCtx, prompt: 'اكتبي الذكاء الاصطناعي في خانة البحث' });
  assert.equal(fillBox.hasWebActionIntent, true);
  assert.equal(fillBox.isWebsiteInteractionTurn, true);

  const editPageColor = analyzeChatWebIntent({ ...activeCtx, prompt: 'غيّري لون خلفية الموقع للأزرق' });
  assert.equal(editPageColor.hasWebEditIntent, true);
  assert.equal(editPageColor.isWebsiteInteractionTurn, true);
});

test('bare website names without .com resolve via aliases or bareSiteNameCandidate', () => {
  const knownBare = analyzeChatWebIntent({ prompt: 'افتحي نتفلكس' });
  assert.deepEqual(knownBare.promptUrls, ['https://www.netflix.com/']);
  assert.equal(knownBare.wantsOpenUrl, true);
  assert.equal(knownBare.isWebsiteInteractionTurn, true);

  const knownBareAr = analyzeChatWebIntent({ prompt: 'افتحي موقع الجزيرة' });
  assert.deepEqual(knownBareAr.promptUrls, ['https://www.aljazeera.net/']);
  assert.equal(knownBareAr.wantsOpenUrl, true);

  const unknownBare = analyzeChatWebIntent({ prompt: 'افتحي موقع airbnb' });
  assert.equal(unknownBare.bareSiteNameCandidate, 'airbnb');
  assert.equal(unknownBare.wantsOpenUrl, true);
  assert.equal(unknownBare.isWebsiteInteractionTurn, true);

  const unknownSlug = analyzeChatWebIntent({ prompt: 'افتحي vercel' });
  assert.equal(unknownSlug.bareSiteNameCandidate, 'vercel');
  assert.equal(unknownSlug.wantsOpenUrl, true);

  const normalTalk = analyzeChatWebIntent({ prompt: 'افتحي محرر الفيديو' });
  assert.equal(normalTalk.bareSiteNameCandidate, null);
  assert.equal(normalTalk.isWebsiteInteractionTurn, false);
});

