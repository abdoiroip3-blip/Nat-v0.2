import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_UI_CONTROL_STATE,
  applyUiControlCommand,
  buildUiCssVariables,
  generateUiOverridesCss,
  hasCustomUiColors,
  isDarkThemePreset,
  normalizeUiControlState,
  sanitizeCssSelector,
  sanitizeSafeColor,
  sanitizeStyleMap,
  shouldKeepCurrentConversationOnDeleteAll,
} from './uiControl.ts';

test('sanitizeSafeColor allows valid hex/rgb/hsl and rejects injection payloads', () => {
  assert.equal(sanitizeSafeColor('#0f1420'), '#0f1420');
  assert.equal(sanitizeSafeColor('rgb(15, 20, 32)'), 'rgb(15, 20, 32)');
  assert.equal(sanitizeSafeColor('rgba(212, 175, 55, 0.5)'), 'rgba(212, 175, 55, 0.5)');
  assert.equal(sanitizeSafeColor('hsl(220, 40%, 10%)'), 'hsl(220, 40%, 10%)');
  assert.equal(sanitizeSafeColor('url(javascript:alert(1))'), undefined);
  assert.equal(sanitizeSafeColor('red; background: url(https://evil)'), undefined);
  assert.equal(sanitizeSafeColor(''), undefined);
});

test('applyUiControlCommand applies free-form dark/custom theme colors and numeric sizing vars', () => {
  let state = applyUiControlCommand(DEFAULT_UI_CONTROL_STATE, {
    action: 'set_theme_preset',
    themePreset: 'dark',
  });
  assert.equal(state.themePreset, 'dark');
  assert.equal(isDarkThemePreset(state.themePreset), true);
  assert.equal(isDarkThemePreset('light'), false);
  assert.equal(isDarkThemePreset('custom'), false);

  state = applyUiControlCommand(state, {
    action: 'set_colors',
    colors: { bg: '#07090f', accent: '#d4af37', text: '#f1f5f9' },
  });
  state = applyUiControlCommand(state, { action: 'set_app_font_size', appFontSizePx: 19 });
  state = applyUiControlCommand(state, { action: 'set_spacing', spacingPx: 20 });

  const vars = buildUiCssVariables(state);
  assert.equal(vars['--nawa-bg'], '#07090f');
  assert.equal(vars['--nawa-accent'], '#d4af37');
  assert.equal(vars['--nawa-text'], '#f1f5f9');
  assert.equal(vars['--nawa-app-font-size'], '19px');
  assert.equal(vars['--nawa-spacing'], '20px');
});

test('hide_element, show_element, custom colors, notice, and reset_ui work reliably', () => {
  let state = applyUiControlCommand(DEFAULT_UI_CONTROL_STATE, {
    action: 'hide_element',
    target: 'toolbar',
  });
  state = applyUiControlCommand(state, {
    action: 'hide_element',
    target: 'toolbar',
  });
  assert.deepEqual(state.hiddenTargets, ['toolbar']);

  state = applyUiControlCommand(state, {
    action: 'set_colors',
    colors: { accent: '#22c55e', bg: 'url(bad)' },
  });
  assert.equal(state.colorOverrides.accent, '#22c55e');
  assert.equal(state.colorOverrides.bg, undefined);

  state = applyUiControlCommand(state, {
    action: 'show_notice',
    notice: '  وضع التركيز مفعل  ',
  });
  assert.equal(state.customNotice, 'وضع التركيز مفعل');

  state = applyUiControlCommand(state, {
    action: 'show_element',
    target: 'toolbar',
  });
  assert.deepEqual(state.hiddenTargets, []);

  state = applyUiControlCommand(state, { action: 'reset_ui' });
  assert.equal(state.themePreset, 'light');
  assert.equal(state.customNotice, null);
  assert.deepEqual(state.colorOverrides, {});
});

test('DOM Controller Pro sanitizes selectors and blocks unsafe CSS values', () => {
  assert.equal(sanitizeCssSelector('[data-testid=send-message-btn]'), '[data-testid=send-message-btn]');
  assert.equal(sanitizeCssSelector('[data-nawa-el="composer-input"]'), '[data-nawa-el="composer-input"]');
  assert.equal(
    sanitizeCssSelector('[data-nawa-el="composer-input"]::placeholder'),
    '[data-nawa-el="composer-input"]::placeholder'
  );
  assert.equal(sanitizeCssSelector('header .nav-item'), 'header .nav-item');
  assert.equal(sanitizeCssSelector('div { background: red }'), undefined);
  assert.equal(sanitizeCssSelector('javascript:alert(1)'), undefined);
  assert.equal(sanitizeCssSelector('[data-x="expression(alert(1))"]'), undefined);
  assert.equal(sanitizeCssSelector('[data-x="bad"]; body'), undefined);

  const safe = sanitizeStyleMap({
    backgroundColor: '#112233',
    borderRadius: '18px',
    'font-size': '19px',
    'min-height': '92px',
    'caret-color': '#10b981',
    backgroundImage: 'url(https://evil.example/x.png)',
    color: 'red; position: fixed',
    unknownProp: '10px',
  });
  assert.deepEqual(safe, {
    backgroundColor: '#112233',
    borderRadius: '18px',
    fontSize: '19px',
    minHeight: '92px',
    caretColor: '#10b981',
  });
});

test('DOM Controller Pro supports text overrides, style patches, window resizing, reordering, and free-form message styling', () => {
  let state = applyUiControlCommand(DEFAULT_UI_CONTROL_STATE, {
    action: 'set_text',
    selector: '[data-testid=brand-title]',
    text: 'نواة برو',
  });
  assert.equal(state.textOverrides.length, 1);
  assert.equal(state.textOverrides[0].text, 'نواة برو');

  state = applyUiControlCommand(state, {
    action: 'set_style',
    selector: 'header',
    patchId: 'hdr_glow',
    styles: { borderColor: '#d4af37', borderWidth: '2px' },
  });
  assert.equal(state.stylePatches.length, 1);
  assert.equal(state.stylePatches[0].id, 'hdr_glow');

  state = applyUiControlCommand(state, {
    action: 'resize_window',
    windowSizes: { sidebarWidthPx: 999, chatMaxWidthPx: 1000, composerMinHeightPx: 90 },
  });
  assert.equal(state.windowSizes.sidebarWidthPx, 440);
  assert.equal(state.windowSizes.chatMaxWidthPx, 1000);
  assert.equal(state.windowSizes.composerMinHeightPx, 90);

  state = applyUiControlCommand(state, {
    action: 'reorder_layout',
    layoutOrder: { sidebarSide: 'left', toolbarPosition: 'bottom', reverseComposerControls: true },
  });
  assert.equal(state.layoutOrder.sidebarSide, 'left');
  assert.equal(state.layoutOrder.toolbarPosition, 'bottom');
  assert.equal(state.layoutOrder.reverseComposerControls, true);

  state = applyUiControlCommand(state, {
    action: 'style_messages',
    messageStyle: {
      modelRadiusPx: 6,
      userRadiusPx: 28,
      modelBgColor: 'rgba(15, 23, 42, 0.85)',
      userBgColor: '#0f766e',
      hideTimestamps: true,
      fontSizePx: 17,
    },
  });
  assert.equal(state.messageStyle.modelRadiusPx, 6);
  assert.equal(state.messageStyle.userRadiusPx, 28);
  assert.equal(state.messageStyle.modelBgColor, 'rgba(15, 23, 42, 0.85)');
  assert.equal(state.messageStyle.userBgColor, '#0f766e');
  assert.equal(state.messageStyle.hideTimestamps, true);
  assert.equal(state.messageStyle.fontSizePx, 17);

  const vars = buildUiCssVariables(state);
  assert.equal(vars['--nawa-model-radius'], '6px');
  assert.equal(vars['--nawa-user-radius'], '28px');
  assert.equal(vars['--nawa-model-bg'], 'rgba(15, 23, 42, 0.85)');
  assert.equal(vars['--nawa-user-bg'], '#0f766e');

  state = applyUiControlCommand(state, { action: 'remove_style_patch', patchId: 'hdr_glow' });
  assert.equal(state.stylePatches.length, 0);

  state = applyUiControlCommand(state, { action: 'reset_ui' });
  assert.equal(state.layoutOrder.sidebarSide, 'right');
  assert.equal(state.messageStyle.modelRadiusPx, 16);
  assert.equal(state.messageStyle.userRadiusPx, 16);
  assert.equal(state.textOverrides.length, 0);
});

test('free-form theme supports gradients, oklch, named colors, customBackground, and safe customCss', () => {
  assert.equal(
    sanitizeSafeColor('linear-gradient(135deg, #0f172a, #1e1b4b)'),
    'linear-gradient(135deg, #0f172a, #1e1b4b)'
  );
  assert.equal(sanitizeSafeColor('oklch(0.7 0.15 240)'), 'oklch(0.7 0.15 240)');
  assert.equal(sanitizeSafeColor('rebeccapurple'), 'rebeccapurple');
  assert.equal(sanitizeSafeColor('expression(alert(1))'), undefined);

  let state = applyUiControlCommand(DEFAULT_UI_CONTROL_STATE, {
    action: 'set_custom_background',
    customBackground: 'radial-gradient(circle at top, #1e293b, #020617)',
  });
  assert.equal(state.themePreset, 'custom');
  assert.equal(state.customBackground, 'radial-gradient(circle at top, #1e293b, #020617)');

  state = applyUiControlCommand(state, {
    action: 'set_custom_css',
    customCss: '@import url(https://evil.test/x.css); body { letter-spacing: 0.2px; } .x { background: url(https://evil.test/a.png); }',
  });
  assert.ok(state.customCss?.includes('letter-spacing: 0.2px'));
  assert.ok(!state.customCss?.includes('@import'));
  assert.ok(!state.customCss?.includes('evil.test'));
});

test('shouldKeepCurrentConversationOnDeleteAll detects Arabic and English exceptions', () => {
  assert.equal(shouldKeepCurrentConversationOnDeleteAll('احذفي كل المحادثات ما عدا اللي نحن فيها'), true);
  assert.equal(shouldKeepCurrentConversationOnDeleteAll('إحدفي كل المحادثات ماعدا هذي'), true);
  assert.equal(shouldKeepCurrentConversationOnDeleteAll('امسحي كل المحادثات إلا الحالية'), true);
  assert.equal(shouldKeepCurrentConversationOnDeleteAll('احذفي كل المحادثات باستثناء هذه المحادثة'), true);
  assert.equal(shouldKeepCurrentConversationOnDeleteAll('delete all conversations except this one'), true);
  assert.equal(shouldKeepCurrentConversationOnDeleteAll('احذفي كل المحادثات'), false);
  assert.equal(shouldKeepCurrentConversationOnDeleteAll('delete all chats'), false);
});

test('generateUiOverridesCss compiles global background, composer sizing, quoted selectors, and save_ui cleanly', () => {
  let state = applyUiControlCommand(DEFAULT_UI_CONTROL_STATE, {
    action: 'set_custom_background',
    customBackground: 'linear-gradient(135deg, #090d16, #1e1b4b)',
  });
  state = applyUiControlCommand(state, {
    action: 'set_style',
    selector: '[data-nawa-el="composer-input"]',
    patchId: 'composer_box',
    styles: {
      'background-color': '#111827',
      color: '#f8fafc',
      'font-size': '18px',
      'min-height': '84px',
      'border-radius': '24px',
    },
  });
  state = applyUiControlCommand(state, {
    action: 'set_text',
    selector: '[data-nawa-el="composer-input"]',
    text: 'اكتب أمرك لنواة...',
  });
  state = applyUiControlCommand(state, { action: 'save_ui' });

  const css = generateUiOverridesCss(state);
  assert.ok(css.includes('linear-gradient(135deg, #090d16, #1e1b4b)'));
  assert.ok(css.includes('#root > div, main[data-nawa-main="1"], [data-nawa-el="messages-area"]'));
  assert.ok(css.includes('[data-nawa-el="composer-input"] {'));
  assert.ok(css.includes('background-color: #111827 !important;'));
  assert.ok(css.includes('font-size: 18px !important;'));
  assert.ok(css.includes('min-height: 84px !important;'));
  assert.ok(css.includes('border-radius: 24px !important;'));

  const normalized = normalizeUiControlState(JSON.parse(JSON.stringify(state)));
  assert.equal(normalized.customBackground, 'linear-gradient(135deg, #090d16, #1e1b4b)');
  assert.equal(normalized.stylePatches.length, 1);
  assert.equal(normalized.textOverrides[0]?.text, 'اكتب أمرك لنواة...');
  assert.equal(hasCustomUiColors(DEFAULT_UI_CONTROL_STATE), false);
  assert.equal(hasCustomUiColors(normalizeUiControlState(DEFAULT_UI_CONTROL_STATE)), false);
  assert.equal(hasCustomUiColors(normalized), true);
  assert.equal(
    hasCustomUiColors(
      applyUiControlCommand(DEFAULT_UI_CONTROL_STATE, { action: 'set_colors', colors: { accent: '#0f766e' } })
    ),
    true
  );
});

test('elementBehaviors supports draggable, resizable, offsets, rotate, scale, clear_behavior, and geometry shape CSS', () => {
  let state = applyUiControlCommand(DEFAULT_UI_CONTROL_STATE, {
    action: 'set_behavior',
    selector: '[data-nawa-el="composer-input"]',
    behavior: { draggable: true, resizable: true, offsetX: 24, offsetY: -60, rotateDeg: 4, scale: 1.05, widthPx: 320, heightPx: 96 },
  });
  state = applyUiControlCommand(state, {
    action: 'set_style',
    selector: '[data-nawa-el="composer-send-btn"]',
    patchId: 'send_shape',
    styles: {
      'clip-path': 'polygon(12% 0, 100% 0, 88% 100%, 0 100%)',
      'border-radius': '9999px',
      'border-style': 'dashed',
      'aspect-ratio': '2 / 1',
      'outline-offset': '3px',
    },
  });

  const css = generateUiOverridesCss(state);
  assert.ok(css.includes('translate: 24px -60px !important;'));
  assert.ok(css.includes('rotate: 4deg !important;'));
  assert.ok(css.includes('scale: 1.05 !important;'));
  assert.ok(css.includes('resize: both !important;'));
  assert.ok(css.includes('width: 320px !important;'));
  assert.ok(css.includes('height: 96px !important;'));
  assert.ok(css.includes('clip-path: polygon(12% 0, 100% 0, 88% 100%, 0 100%) !important;'));
  assert.ok(css.includes('aspect-ratio: 2 / 1 !important;'));
  // Ensure send button shape change never touches composer-input and vice versa
  assert.ok(!css.includes('button {'));

  const reloaded = normalizeUiControlState(JSON.parse(JSON.stringify(state)));
  assert.equal(reloaded.elementBehaviors.length, 1);
  assert.equal(reloaded.elementBehaviors[0]?.draggable, true);
  assert.equal(reloaded.elementBehaviors[0]?.offsetY, -60);

  const cleared = applyUiControlCommand(reloaded, {
    action: 'clear_behavior',
    selector: '[data-nawa-el="composer-input"]',
  });
  assert.equal(cleared.elementBehaviors.length, 0);
});
