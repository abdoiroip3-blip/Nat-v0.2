import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ackAndroidCommand,
  formatAndroidScreenForModel,
  getAndroidBridgeStatus,
  getLatestAndroidScreenshotForModel,
  parseUiAutomatorXml,
  pollPendingAndroidCommands,
  queueAndroidCommand,
  resetAndroidBridgeStateForTest,
  updateAndroidScreenSnapshot,
} from '../../server/androidBridge.ts';

test('parseUiAutomatorXml extracts clickable/text nodes with tap center coordinates', () => {
  const xml = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="بحث" resource-id="com.google.android.youtube:id/menu_item_view" class="android.widget.ImageView" content-desc="بحث" clickable="true" bounds="[900,100][1020,220]" />
  <node index="1" text="" resource-id="" class="android.view.View" content-desc="" clickable="false" bounds="[0,0][1080,1920]" />
  <node index="2" text="تشغيل الفيديو" resource-id="com.app:id/play_btn" class="android.widget.Button" content-desc="" clickable="true" bounds="[400,800][680,920]" />
</hierarchy>`;

  const nodes = parseUiAutomatorXml(xml);
  assert.equal(nodes.length, 2);
  assert.equal(nodes[0].text, 'بحث');
  assert.equal(nodes[0].centerX, 960);
  assert.equal(nodes[0].centerY, 160);
  assert.equal(nodes[0].clickable, true);
  assert.equal(nodes[0].resourceId, 'menu_item_view');
  assert.equal(nodes[1].text, 'تشغيل الفيديو');
  assert.equal(nodes[1].centerX, 540);
  assert.equal(nodes[1].centerY, 860);
});

test('queueAndroidCommand validates actions, coordinates, package names, and blocks unsafe URLs', () => {
  resetAndroidBridgeStateForTest();

  const tap = queueAndroidCommand({ action: 'tap', x: 540.4, y: 860.6, note: 'اضغط تشغيل' });
  assert.equal(tap.action, 'tap');
  assert.equal(tap.x, 540);
  assert.equal(tap.y, 861);
  assert.equal(tap.status, 'pending');

  const swipe = queueAndroidCommand({ action: 'swipe', x: 500, y: 1400, x2: 500, y2: 400, durationMs: 350 });
  assert.equal(swipe.action, 'swipe');

  assert.throws(() => queueAndroidCommand({ action: 'rm_rf' }));
  assert.throws(() => queueAndroidCommand({ action: 'tap', x: 100 }));
  assert.throws(() => queueAndroidCommand({ action: 'swipe', x: 100, y: 200 }));
  assert.throws(() => queueAndroidCommand({ action: 'launch', packageName: 'bad; rm -rf /' }));
  assert.throws(() => queueAndroidCommand({ action: 'open_url', url: 'javascript:alert(1)' }));
  assert.throws(() => queueAndroidCommand({ action: 'open_url', url: 'file:///etc/passwd' }));
});

test('full poll -> ack -> screen snapshot -> model formatting lifecycle works', () => {
  resetAndroidBridgeStateForTest();
  assert.equal(formatAndroidScreenForModel(), '');

  const fakePngB64 = Buffer.from('fake-png-bytes').toString('base64');
  updateAndroidScreenSnapshot({
    appPackage: 'com.google.android.youtube',
    appLabel: 'YouTube',
    windowTitle: 'Home',
    screenWidth: 1080,
    screenHeight: 2400,
    uiXml: '<hierarchy><node text="اشتراك" clickable="true" bounds="[100,200][300,300]" /></hierarchy>',
    screenshotBase64: `data:image/png;base64,${fakePngB64}`,
    screenshotMimeType: 'image/png',
  });

  const shot = getLatestAndroidScreenshotForModel();
  assert.ok(shot);
  assert.equal(shot.data, fakePngB64);
  assert.equal(shot.mimeType, 'image/png');

  const ctx = formatAndroidScreenForModel();
  assert.ok(ctx.includes('YouTube'));
  assert.ok(ctx.includes('اشتراك'));
  assert.ok(ctx.includes('(200, 250)'));

  const queued = queueAndroidCommand({ action: 'tap', x: 200, y: 250 });
  const polled = pollPendingAndroidCommands(5);
  assert.equal(polled.length, 1);
  assert.equal(polled[0].id, queued.id);
  assert.equal(polled[0].status, 'dispatched');

  // Re-poll should not re-dispatch already dispatched commands
  assert.equal(pollPendingAndroidCommands(5).length, 0);

  const acked = ackAndroidCommand(queued.id, true, 'tapped ok');
  assert.ok(acked);
  assert.equal(acked.status, 'done');
  assert.equal(acked.result, 'tapped ok');

  const status = getAndroidBridgeStatus();
  assert.equal(status.connected, true);
  assert.equal(status.pendingCount, 0);
  assert.equal(status.recentCommands.length, 1);
  assert.equal(status.screen?.hasScreenshot, true);
});

test('heartbeat metadata displays model, Android version, and backend cleanly', async () => {
  const { recordAndroidHeartbeat } = await import('../../server/androidBridge.ts');
  resetAndroidBridgeStateForTest();
  recordAndroidHeartbeat({ model: 'Pixel 8', androidVersion: '15', backend: 'adb' });
  const ctx = formatAndroidScreenForModel();
  assert.ok(ctx.includes('Pixel 8'));
  assert.ok(ctx.includes('Android 15'));
  assert.ok(ctx.includes('adb'));
});

test('waitForAndroidCommandAck resolves immediately when ack arrives', async () => {
  const { waitForAndroidCommandAck } = await import('../../server/androidBridge.ts');
  resetAndroidBridgeStateForTest();
  const queued = queueAndroidCommand({ action: 'tap', x: 100, y: 200 });
  const waiter = waitForAndroidCommandAck(queued.id, 3000);
  setTimeout(() => ackAndroidCommand(queued.id, true, 'done fast'), 15);
  const acked = await waiter;
  assert.ok(acked);
  assert.equal(acked.status, 'done');
  assert.equal(acked.result, 'done fast');
});

test('waitForAndroidScreenUpdate resolves immediately on newer screen snapshot', async () => {
  const { waitForAndroidScreenUpdate } = await import('../../server/androidBridge.ts');
  resetAndroidBridgeStateForTest();
  const sinceTs = Date.now();
  const waiter = waitForAndroidScreenUpdate(sinceTs, 3000);
  setTimeout(() => {
    updateAndroidScreenSnapshot({
      appLabel: 'Instagram',
      uiXml: '<hierarchy><node text="نشر" clickable="true" bounds="[10,10][110,90]" /></hierarchy>',
    });
  }, 15);
  const snap = await waiter;
  assert.ok(snap);
  assert.equal(snap.appLabel, 'Instagram');
  assert.equal(snap.nodes[0].text, 'نشر');
});

test('executeAndroidCommandForNawa returns fast when disconnected and closes loop with screenshot when connected', async () => {
  const { executeAndroidCommandForNawa, recordAndroidHeartbeat } = await import('../../server/androidBridge.ts');
  resetAndroidBridgeStateForTest();

  // Disconnected path returns immediately without blocking
  const t0 = Date.now();
  const off = await executeAndroidCommandForNawa({ action: 'tap', x: 50, y: 80 }, 3000);
  assert.equal(off.response.connected, false);
  assert.equal(off.response.ok, true);
  assert.equal(off.freshScreenshot, undefined);
  assert.ok(Date.now() - t0 < 500);

  // Connected closed-loop screenshot path
  resetAndroidBridgeStateForTest();
  recordAndroidHeartbeat({ model: 'Pixel 9', androidVersion: '15', backend: 'shizuku' });
  const fakeB64 = Buffer.from('screen-shot-bytes').toString('base64');

  const execPromise = executeAndroidCommandForNawa({ action: 'screenshot' }, 3000);
  setTimeout(() => {
    const polled = pollPendingAndroidCommands(1);
    assert.equal(polled.length, 1);
    assert.equal(polled[0].action, 'screenshot');
    updateAndroidScreenSnapshot({
      appLabel: 'YouTube',
      appPackage: 'com.google.android.youtube',
      screenWidth: 1080,
      screenHeight: 2400,
      uiXml: '<hierarchy><node text="بحث" clickable="true" bounds="[800,100][1000,200]" /></hierarchy>',
      screenshotBase64: `data:image/png;base64,${fakeB64}`,
      screenshotMimeType: 'image/png',
    });
    ackAndroidCommand(polled[0].id, true, 'screenshot uploaded');
  }, 20);

  const live = await execPromise;
  assert.equal(live.response.connected, true);
  assert.equal(live.response.executed, true);
  assert.equal(live.response.status, 'done');
  assert.equal(live.response.ok, true);
  assert.equal(live.response.hasFreshScreenshot, true);
  assert.ok(live.freshScreenshot);
  assert.equal(live.freshScreenshot.data, fakeB64);
  assert.equal(live.freshScreenshot.mimeType, 'image/png');
  const screenObj = live.response.screen as { appLabel?: string; nodes?: Array<{ label: string }> };
  assert.equal(screenObj.appLabel, 'YouTube');
  assert.equal(screenObj.nodes?.[0]?.label, 'بحث');
});

test('resolveAndroidPackageName and findNodeCenterByText handle Arabic apps and Play Store buttons', async () => {
  const { resolveAndroidPackageName, findNodeCenterByText, executeAndroidCommandForNawa, recordAndroidHeartbeat } =
    await import('../../server/androidBridge.ts');

  assert.equal(resolveAndroidPackageName('بلاي سطور'), 'com.android.vending');
  assert.equal(resolveAndroidPackageName('واتساب'), 'com.whatsapp');
  assert.equal(resolveAndroidPackageName('لعبة ببجي'), 'com.tencent.ig');
  assert.equal(resolveAndroidPackageName('com.whatsapp'), 'com.whatsapp');
  assert.equal(resolveAndroidPackageName('bad; rm -rf /'), undefined);

  const nodes = [
    { text: 'إلغاء التثبيت', clickable: true, centerX: 280, centerY: 640 },
    { text: 'تحديث', clickable: true, centerX: 780, centerY: 640 },
    { text: 'واتساب', clickable: false, centerX: 540, centerY: 320 },
  ];
  const updateBtn = findNodeCenterByText(nodes, 'تحديث');
  assert.ok(updateBtn);
  assert.equal(updateBtn.x, 780);
  assert.equal(updateBtn.y, 640);

  const uninstallBtn = findNodeCenterByText(nodes, 'الغاء التثبيت');
  assert.ok(uninstallBtn);
  assert.equal(uninstallBtn.x, 280);

  // Verify tap_text resolves against cached screen automatically
  resetAndroidBridgeStateForTest();
  recordAndroidHeartbeat({ model: 'Pixel 9', androidVersion: '15', backend: 'adb' });
  updateAndroidScreenSnapshot({
    appPackage: 'com.android.vending',
    appLabel: 'Google Play',
    uiXml: '<hierarchy><node text="تحديث" clickable="true" bounds="[600,600][960,700]" /></hierarchy>',
  });

  const tapPromise = executeAndroidCommandForNawa({ action: 'tap_text', text: 'تحديث' }, 3000);
  setTimeout(() => {
    const polled = pollPendingAndroidCommands(1);
    assert.equal(polled.length, 1);
    assert.equal(polled[0].action, 'tap');
    assert.equal(polled[0].x, 780);
    assert.equal(polled[0].y, 650);
    updateAndroidScreenSnapshot({
      appPackage: 'com.android.vending',
      appLabel: 'Google Play',
      uiXml: '<hierarchy><node text="إلغاء" clickable="true" bounds="[600,600][960,700]" /></hierarchy>',
    });
    ackAndroidCommand(polled[0].id, true, 'tapped تحديث');
  }, 20);

  const tapRes = await tapPromise;
  assert.equal(tapRes.response.ok, true);
  assert.equal(tapRes.response.matchedLabel, 'تحديث');

  // Verify uninstall/app_info/scroll_down/market:// validation
  const unCmd = queueAndroidCommand({ action: 'uninstall', packageName: 'واتساب' });
  assert.equal(unCmd.packageName, 'com.whatsapp');
  const infoCmd = queueAndroidCommand({ action: 'app_info', packageName: 'بلاي ستور' });
  assert.equal(infoCmd.packageName, 'com.android.vending');
  const marketCmd = queueAndroidCommand({ action: 'open_url', url: 'market://details?id=com.whatsapp' });
  assert.equal(marketCmd.url, 'market://details?id=com.whatsapp');
  const scrollCmd = queueAndroidCommand({ action: 'scroll_down' });
  assert.equal(scrollCmd.action, 'scroll_down');
  assert.throws(() => queueAndroidCommand({ action: 'tap_text' }));
  assert.throws(() => queueAndroidCommand({ action: 'uninstall' }));
});


