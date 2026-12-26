import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyDynamicWidgetCommand,
  buildSandboxedWidgetSrcDoc,
  formatWidgetsContextForModel,
  type DynamicWidget,
} from './dynamicWidgets.ts';

test('applyDynamicWidgetCommand creates, updates, minimizes, restores, moves, removes, and clears widgets', () => {
  let widgets: DynamicWidget[] = [];

  widgets = applyDynamicWidgetCommand(widgets, {
    action: 'create_or_update',
    id: 'timer_box',
    title: 'عداد التركيز',
    html: '<div id="c">10:00</div>',
    css: '#c { font-weight: bold; }',
    js: 'window.nawaWidget.notify("جاهز");',
    position: 'bottom-left',
    widthPx: 9999,
    heightPx: 10,
  });
  assert.equal(widgets.length, 1);
  assert.equal(widgets[0].id, 'timer_box');
  assert.equal(widgets[0].widthPx, 720);
  assert.equal(widgets[0].heightPx, 64);

  widgets = applyDynamicWidgetCommand(widgets, { action: 'minimize', id: 'timer_box' });
  assert.equal(widgets[0].minimized, true);

  widgets = applyDynamicWidgetCommand(widgets, { action: 'restore', id: 'timer_box' });
  assert.equal(widgets[0].minimized, false);

  widgets = applyDynamicWidgetCommand(widgets, {
    action: 'move',
    id: 'timer_box',
    position: 'top-right',
    widthPx: 300,
    heightPx: 180,
  });
  assert.equal(widgets[0].position, 'top-right');
  assert.equal(widgets[0].widthPx, 300);

  widgets = applyDynamicWidgetCommand(widgets, { action: 'remove', id: 'timer_box' });
  assert.equal(widgets.length, 0);

  widgets = applyDynamicWidgetCommand(widgets, {
    action: 'create_or_update',
    id: 'w1',
    title: 'أداة 1',
    html: '<p>أهلاً</p>',
  });
  widgets = applyDynamicWidgetCommand(widgets, {
    action: 'create_or_update',
    id: 'w2',
    title: 'أداة 2',
    html: '<p>مرحباً</p>',
  });
  assert.equal(widgets.length, 2);

  widgets = applyDynamicWidgetCommand(widgets, { action: 'clear_all' });
  assert.equal(widgets.length, 0);
});

test('buildSandboxedWidgetSrcDoc embeds safe nawaWidget bridge and widget content', () => {
  const [widget] = applyDynamicWidgetCommand([], {
    action: 'create_or_update',
    id: 'hello_w',
    title: 'ترحيب',
    html: '<button id="b">اضغط</button>',
    css: 'button { color: #fff; }',
    js: 'document.getElementById("b").onclick = () => nawaWidget.sendChat("hi");',
  });
  const doc = buildSandboxedWidgetSrcDoc(widget, true);
  assert.match(doc, /window\.nawaWidget/);
  assert.match(doc, /postMessage/);
  assert.match(doc, /<button id="b">اضغط<\/button>/);
  assert.match(doc, /#0f172a/);

  const ctx = formatWidgetsContextForModel([widget]);
  assert.match(ctx, /hello_w/);
  assert.match(ctx, /ترحيب/);
});
