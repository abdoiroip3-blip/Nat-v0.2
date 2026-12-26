import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  applyServerDynamicWidgetCommands,
  applyServerUiDomCommands,
  loadSavedAppUiState,
  saveAppUiStateToFiles,
} from '../../server/appUiState.ts';

test('server appUiState writes canonical JSON and CSS files atomically and increments revisions', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nawa-ui-state-'));
  try {
    const initial = loadSavedAppUiState({ rootDir: tmpDir });
    assert.equal(initial.revision, 0);

    const saved = applyServerUiDomCommands(
      [
        {
          action: 'set_custom_background',
          customBackground: 'radial-gradient(circle at top, #172554, #020617)',
        },
        {
          action: 'set_style',
          selector: '[data-nawa-el="composer-input"]',
          patchId: 'composer_custom',
          styles: {
            'font-size': '19px',
            'min-height': '80px',
            'border-radius': '26px',
            'background-color': '#0f172a',
            color: '#f8fafc',
          },
        },
        {
          action: 'set_text',
          selector: '[data-nawa-el="composer-input"]',
          text: 'اكتب لنواة...',
        },
        { action: 'save_ui' },
      ],
      { rootDir: tmpDir }
    );

    assert.equal(saved.revision, 1);
    const stateJsonPath = path.join(tmpDir, 'data', 'app-ui-state.json');
    const dataCssPath = path.join(tmpDir, 'data', 'nawa-saved-overrides.css');
    const publicCssPath = path.join(tmpDir, 'public', 'nawa-saved-overrides.css');

    assert.equal(fs.existsSync(stateJsonPath), true);
    assert.equal(fs.existsSync(dataCssPath), true);
    assert.equal(fs.existsSync(publicCssPath), true);

    const css = fs.readFileSync(publicCssPath, 'utf8');
    assert.ok(css.includes('radial-gradient(circle at top, #172554, #020617)'));
    assert.ok(css.includes('[data-nawa-el="composer-input"]'));
    assert.ok(css.includes('font-size: 19px !important;'));
    assert.ok(css.includes('min-height: 80px !important;'));

    const reloaded = loadSavedAppUiState({ rootDir: tmpDir });
    assert.equal(reloaded.revision, 1);
    assert.equal(reloaded.state.customBackground, 'radial-gradient(circle at top, #172554, #020617)');
    assert.equal(reloaded.state.textOverrides[0]?.text, 'اكتب لنواة...');

    const withWidget = applyServerDynamicWidgetCommands(
      [
        {
          action: 'create_or_update',
          id: 'status_chip',
          title: 'اختبار',
          html: '<div>مرحبا</div>',
          position: 'top-right',
        },
      ],
      { rootDir: tmpDir }
    );
    assert.equal(withWidget.revision, 2);
    assert.equal(withWidget.widgets.length, 1);

    const reset = saveAppUiStateToFiles(
      { ...reloaded.state, customBackground: null, stylePatches: [], textOverrides: [] },
      [],
      { rootDir: tmpDir }
    );
    assert.equal(reset.revision, 3);
    assert.equal(reset.widgets.length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
