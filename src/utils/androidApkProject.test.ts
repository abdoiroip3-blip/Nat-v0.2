import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAndroidApkProjectFiles, buildZipBuffer, DEFAULT_PUBLISHED_NAWA_URL } from '../../server/androidApkProject.ts';

test('buildAndroidApkProjectFiles generates complete Kotlin AccessibilityService project with sanitized server URL', () => {
  const files = buildAndroidApkProjectFiles('https://nawa.example.com/some/path');
  const paths = new Set(files.map((f) => f.path));

  for (const required of [
    'settings.gradle.kts',
    'build.gradle.kts',
    'app/build.gradle.kts',
    'app/src/main/AndroidManifest.xml',
    'app/src/main/res/xml/nawa_accessibility_config.xml',
    'app/src/main/res/values/strings.xml',
    'app/src/main/java/com/nawa/autoclick/BridgeConfig.kt',
    'app/src/main/java/com/nawa/autoclick/NawaAccessibilityService.kt',
    'app/src/main/java/com/nawa/autoclick/NawaOverlayService.kt',
    'app/src/main/java/com/nawa/autoclick/NawaInputMethodService.kt',
    'app/src/main/java/com/nawa/autoclick/MainActivity.kt',
    '.github/workflows/build-apk.yml',
    'README.md',
  ]) {
    assert.ok(paths.has(required), `Missing required project file: ${required}`);
  }

  for (const removed of [
    'app/src/main/java/com/nawa/autoclick/NawaLiveScreenCapture.kt',
    'app/src/main/java/com/nawa/autoclick/ScreenCapturePermissionActivity.kt',
    'app/src/main/java/com/nawa/autoclick/NawaVisualCursor.kt',
  ]) {
    assert.ok(!paths.has(removed), `Old vision/cursor file must be removed: ${removed}`);
  }

  const manifest = files.find((f) => f.path.endsWith('AndroidManifest.xml'))!;
  assert.ok(manifest.content.includes('SYSTEM_ALERT_WINDOW'));
  assert.ok(manifest.content.includes('NawaOverlayService'));
  assert.ok(!manifest.content.includes('FOREGROUND_SERVICE_MEDIA_PROJECTION'));
  assert.ok(!manifest.content.includes('ScreenCapturePermissionActivity'));
  assert.ok(!manifest.content.includes('mediaProjection'));

  const a11yCfg = files.find((f) => f.path.endsWith('nawa_accessibility_config.xml'))!;
  assert.ok(a11yCfg.content.includes('canRetrieveWindowContent="true"'));
  assert.ok(!a11yCfg.content.includes('canTakeScreenshot'));
  assert.ok(!a11yCfg.content.includes('canPerformGestures'));

  const overlay = files.find((f) => f.path.endsWith('NawaOverlayService.kt'))!;
  assert.ok(overlay.content.includes('TYPE_APPLICATION_OVERLAY'));
  assert.ok(overlay.content.includes('/api/skydive/command'));
  assert.ok(overlay.content.includes('buildScreenMapJson'));
  assert.ok(overlay.content.includes('executeSemanticPlanStep'));
  assert.ok(overlay.content.includes('compileLocalLiteralPlan'));
  assert.ok(overlay.content.includes('requestPlanViaChatEndpoint'));
  assert.ok(overlay.content.includes('validateRemotePlanSteps'));
  assert.ok(overlay.content.includes('setSingleLine(true)'));
  assert.ok(!overlay.content.includes('singleLine = true'));
  assert.ok(!overlay.content.includes('previewScreenMap'));
  assert.ok(!overlay.content.includes('📋'));
  assert.ok(!overlay.content.includes('NawaLiveScreenCapture'));
  assert.ok(!overlay.content.includes('NawaVisualCursor'));
  assert.ok(!overlay.content.includes('ScreenCapturePermissionActivity'));

  const mainActivity = files.find((f) => f.path.endsWith('MainActivity.kt'))!;
  assert.ok(mainActivity.content.includes('import android.os.Build'));
  assert.ok(mainActivity.content.includes('launchSkydiveOverlay'));
  assert.ok(mainActivity.content.includes('moveTaskToBack(true)'));
  assert.ok(mainActivity.content.includes('setAcceptThirdPartyCookies(selfWebView, true)'));
  assert.ok(mainActivity.content.includes('onReceivedHttpError'));
  assert.ok(mainActivity.content.includes('buildServerErrorOverlay'));
  assert.ok(mainActivity.content.includes('fun setServerUrl('));
  assert.ok(mainActivity.content.includes('WebViewAssetLoader'));
  assert.ok(mainActivity.content.includes('BUNDLED_APP_URL'));
  assert.ok(mainActivity.content.includes('fetchServerInfo'));
  assert.ok(mainActivity.content.includes('checkForLiveServerUpdate'));
  assert.ok(mainActivity.content.includes('instanceFollowRedirects = false'));

  const config = files.find((f) => f.path.endsWith('BridgeConfig.kt'))!;
  assert.ok(config.content.includes('https://nawa.example.com'));
  assert.ok(!config.content.includes('/some/path'));

  const service = files.find((f) => f.path.endsWith('NawaAccessibilityService.kt'))!;
  for (const token of ['buildScreenMapJson', 'executeSemanticPlanStep', 'PRESS_NODE', 'LONG_PRESS_NODE', 'SET_TEXT', 'SCROLL_DIR', 'OPEN_APP', 'SYSTEM_ACTION', 'ACTION_SET_TEXT']) {
    assert.ok(service.content.includes(token), `Service missing ${token}`);
  }
  assert.ok(!service.content.includes('dispatchGesture'));
  assert.ok(!service.content.includes('takeScreenshot'));
  assert.ok(!service.content.includes('NawaVisualCursor'));
  assert.ok(!service.content.includes('NawaLiveScreenCapture'));

  const badUrlFiles = buildAndroidApkProjectFiles('javascript:alert(1)');
  const badConfig = badUrlFiles.find((f) => f.path.endsWith('BridgeConfig.kt'))!;
  assert.ok(badConfig.content.includes(DEFAULT_PUBLISHED_NAWA_URL));

  const devUrlFiles = buildAndroidApkProjectFiles('https://ais-dev-nfft5q33d26gnenmwaqxym-117938212701.europe-west1.run.app');
  const devConfig = devUrlFiles.find((f) => f.path.endsWith('BridgeConfig.kt'))!;
  assert.ok(devConfig.content.includes(DEFAULT_PUBLISHED_NAWA_URL));

  for (const f of files.filter((entry) => entry.path.endsWith('.kt'))) {
    const withoutEscapedBackslashes = f.content.replace(/\\\\/g, '');
    const invalidEscapes = [...withoutEscapedBackslashes.matchAll(/\\(?!([tbnr'"$]|u[0-9a-fA-F]{4}))/g)];
    assert.equal(
      invalidEscapes.length,
      0,
      `Invalid Kotlin escape in ${f.path}: ${invalidEscapes.map((m) => m[0]).join(', ')}`
    );

    let commentDepth = 0;
    for (let i = 0; i < f.content.length - 1; i += 1) {
      if (f.content[i] === '/' && f.content[i + 1] === '*') {
        commentDepth += 1;
        i += 1;
      } else if (f.content[i] === '*' && f.content[i + 1] === '/' && commentDepth > 0) {
        commentDepth -= 1;
        i += 1;
      }
    }
    assert.equal(commentDepth, 0, `Unclosed Kotlin block comment in ${f.path} (depth=${commentDepth})`);
  }
});

test('buildZipBuffer produces valid PKZIP archive with exact local/central/EOCD headers', () => {
  const files = buildAndroidApkProjectFiles('https://nawa.example.com');
  const zip = buildZipBuffer(files);

  // Local file header signature
  assert.equal(zip.readUInt32LE(0), 0x04034b50);

  // EOCD signature at the very end (no archive comment)
  const eocdOffset = zip.length - 22;
  assert.equal(zip.readUInt32LE(eocdOffset), 0x06054b50);
  assert.equal(zip.readUInt16LE(eocdOffset + 8), files.length);
  assert.equal(zip.readUInt16LE(eocdOffset + 10), files.length);

  // Central directory starts at offset specified by EOCD
  const cdOffset = zip.readUInt32LE(eocdOffset + 16);
  assert.equal(zip.readUInt32LE(cdOffset), 0x02014b50);
});
