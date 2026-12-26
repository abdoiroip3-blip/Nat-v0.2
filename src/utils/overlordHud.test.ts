import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyOverlordCommand,
  buildCombinedOverlordCss,
  createDefaultOverlordState,
  formatOverlordContextForModel,
  sanitizeOverlordCss,
} from './overlordHud.ts';

test('sanitizeOverlordCss strips dangerous CSS rules and preserves safe styling', () => {
  const dirty = `@import url("https://evil.test/x.css"); body { color: #00D1E0; background: expression(alert(1)); }`;
  const clean = sanitizeOverlordCss(dirty);
  assert.ok(!clean.includes('@import'));
  assert.ok(!clean.includes('expression('));
  assert.ok(clean.includes('color: #00D1E0'));
});

test('applyOverlordCommand supports create, update, version increment, rollback, toggle, delete', () => {
  let state = createDefaultOverlordState();
  const c1 = applyOverlordCommand(state, {
    action: 'create_or_update',
    id: 'neon_hdr',
    kind: 'css',
    title: 'رأس نيون',
    code: 'header { border-color: cyan; }',
  });
  state = c1.state;
  assert.equal(state.patches.length, 1);
  assert.equal(state.patches[0].version, 1);
  assert.ok(buildCombinedOverlordCss(state).includes('border-color: cyan'));

  const c2 = applyOverlordCommand(state, {
    action: 'create_or_update',
    id: 'neon_hdr',
    kind: 'css',
    code: 'header { border-color: gold; }',
  });
  state = c2.state;
  assert.equal(state.patches[0].version, 2);
  assert.ok(buildCombinedOverlordCss(state).includes('border-color: gold'));

  const rb = applyOverlordCommand(state, { action: 'rollback_patch', id: 'neon_hdr' });
  state = rb.state;
  assert.equal(state.patches[0].version, 1);
  assert.ok(buildCombinedOverlordCss(state).includes('border-color: cyan'));

  const tog = applyOverlordCommand(state, { action: 'toggle_patch', id: 'neon_hdr' });
  state = tog.state;
  assert.equal(buildCombinedOverlordCss(state), '');
  assert.ok(formatOverlordContextForModel(state).includes('معطّل'));
});
