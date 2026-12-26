export type ArtifactKind = 'app' | 'game' | 'widget' | 'browser';

export interface QuickPreviewCommand {
  label: string;
  action: 'click' | 'set_value' | 'press_key' | 'run_js' | 'custom';
  selector?: string;
  key?: string;
  value?: string;
  jsCode?: string;
}

export interface GeneratedAppItem {
  id: string;
  artifactId: string;
  kind: ArtifactKind;
  title: string;
  description?: string;
  htmlCode: string;
  sourceUrl?: string;
  originalHtml?: string;
  quickCommands?: QuickPreviewCommand[];
  updatedAt: number;
}

export type DataCellValue = string | number | boolean | null;

export interface GeneratedDataItem {
  id: string;
  artifactId: string;
  title: string;
  summary?: string;
  columns: string[];
  rows: Array<Record<string, DataCellValue>>;
  insights?: string[];
  chartConfig?: {
    labelKey: string;
    valueKey: string;
    title?: string;
  };
  updatedAt: number;
}

export interface PreviewCommand {
  id: string;
  targetArtifactId: string;
  action:
    | 'click'
    | 'set_value'
    | 'press_key'
    | 'run_js'
    | 'custom'
    | 'read_state'
    | 'patch_element'
    | 'inject_css'
    | 'get_snapshot_html';
  selector?: string;
  key?: string;
  value?: unknown;
  jsCode?: string;
  note?: string;
}

export interface ArtifactContextSummary {
  artifactId: string;
  kind: 'app' | 'game' | 'widget' | 'browser' | 'data' | 'script';
  title: string;
  format?: string;
  sourceUrl?: string;
  snippet: string;
  liveState?: Record<string, unknown>;
}

export interface NumericColumnStat {
  column: string;
  count: number;
  sum: number;
  avg: number;
  min: number;
  max: number;
}

export interface DatasetSummaryResult {
  rowCount: number;
  columnCount: number;
  numericStats: NumericColumnStat[];
  suggestedChart?: {
    labelKey: string;
    valueKey: string;
  };
}

function buildInjectedBridgeScript(artifactId: string, enableBrowserNavigation = false): string {
  const safeIdJson = JSON.stringify(artifactId);
  const navFlag = enableBrowserNavigation ? 'true' : 'false';
  return `<script data-nawa-bridge="true">
(function() {
  if (window.__nawaBridgeInitialized) return;
  window.__nawaBridgeInitialized = true;
  var ARTIFACT_ID = ${safeIdJson};
  var ENABLE_BROWSER_NAV = ${navFlag};
  var handlers = [];
  var lastEmitAt = 0;
  var inspectorEnabled = false;
  var inspectorBox = null;
  var selectedEl = null;

  function safeClone(val) {
    try {
      return JSON.parse(JSON.stringify(val));
    } catch (e) {
      return { raw: String(val) };
    }
  }

  function buildCssSelector(el) {
    if (!el || el.nodeType !== 1) return '';
    if (el.id && /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(el.id)) {
      return '#' + el.id;
    }
    var parts = [];
    var cur = el;
    while (cur && cur.nodeType === 1 && cur !== document.documentElement) {
      var tag = cur.tagName.toLowerCase();
      var part = tag;
      if (cur.id && /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(cur.id)) {
        parts.unshift('#' + cur.id);
        break;
      }
      var parent = cur.parentElement;
      if (parent) {
        var siblings = Array.prototype.filter.call(parent.children, function(c) {
          return c.tagName === cur.tagName;
        });
        if (siblings.length > 1) {
          var idx = siblings.indexOf(cur) + 1;
          part += ':nth-of-type(' + idx + ')';
        }
      }
      parts.unshift(part);
      cur = parent;
      if (parts.length >= 4) break;
    }
    return parts.join(' > ');
  }

  function ensureInspectorBox() {
    if (inspectorBox && inspectorBox.parentNode) return inspectorBox;
    inspectorBox = document.createElement('div');
    inspectorBox.setAttribute('data-nawa-inspector', 'true');
    inspectorBox.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483647;border:2px solid #0f766e;background:rgba(15,118,110,0.12);border-radius:4px;transition:all 60ms ease;display:none;';
    (document.body || document.documentElement).appendChild(inspectorBox);
    return inspectorBox;
  }

  function extractCleanHtmlSnapshot() {
    try {
      var clone = document.documentElement.cloneNode(true);
      var bridgeNodes = clone.querySelectorAll('[data-nawa-bridge="true"], [data-nawa-inspector="true"]');
      for (var i = 0; i < bridgeNodes.length; i++) {
        if (bridgeNodes[i].parentNode) bridgeNodes[i].parentNode.removeChild(bridgeNodes[i]);
      }
      return '<!doctype html>\\n' + clone.outerHTML;
    } catch (e) {
      return '';
    }
  }

  function extractDomSummary() {
    var scoreEl = document.querySelector('[data-score], #score, .score');
    var statusEl = document.querySelector('[data-status], #status, .status');
    var buttons = Array.prototype.slice.call(document.querySelectorAll('button')).slice(0, 12).map(function(b) {
      return (b.textContent || '').trim();
    }).filter(Boolean);
    var inputs = Array.prototype.slice.call(document.querySelectorAll('input, select, textarea')).slice(0, 10).map(function(el) {
      return {
        id: el.id || el.name || el.tagName.toLowerCase(),
        value: el.type === 'checkbox' ? Boolean(el.checked) : el.value
      };
    });
    var links = Array.prototype.slice.call(document.querySelectorAll('a[href]')).slice(0, 20).map(function(a, idx) {
      return {
        index: idx,
        selector: buildCssSelector(a),
        text: (a.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 80),
        href: a.getAttribute('href') || a.href || ''
      };
    });
    var visibleText = (document.body && document.body.innerText ? document.body.innerText : '')
      .replace(/\\s+/g, ' ')
      .trim()
      .slice(0, 260);
    return {
      title: document.title || '',
      scoreText: scoreEl ? (scoreEl.textContent || '').trim() : undefined,
      statusText: statusEl ? (statusEl.textContent || '').trim() : undefined,
      buttons: buttons,
      inputs: inputs,
      links: links,
      visibleText: visibleText
    };
  }

  function postToParent(type, payload) {
    try {
      window.parent.postMessage(Object.assign({
        source: 'nawa-artifact',
        artifactId: ARTIFACT_ID,
        type: type
      }, payload), '*');
    } catch (e) {}
  }

  window.nawaBridge = {
    artifactId: ARTIFACT_ID,
    sendState: function(state, summary) {
      postToParent('state', {
        state: safeClone(state || {}),
        summary: typeof summary === 'string' ? summary : ''
      });
    },
    emitEvent: function(eventName, payload, notifyNawa) {
      postToParent('event', {
        eventName: String(eventName || 'update'),
        payload: safeClone(payload || {}),
        notifyNawa: Boolean(notifyNawa)
      });
    },
    onCommand: function(cb) {
      if (typeof cb === 'function') handlers.push(cb);
    }
  };

  function runFallbackDomCommand(cmd) {
    var action = cmd.action || 'custom';
    if (action === 'read_state') {
      postToParent('state', {
        state: extractDomSummary(),
        summary: 'قراءة حالة المعاينة الحالية'
      });
      return { ok: true, state: extractDomSummary() };
    }
    if (action === 'get_snapshot_html') {
      var snapHtml = extractCleanHtmlSnapshot();
      postToParent('snapshot_html', { html: snapHtml });
      return { ok: Boolean(snapHtml) };
    }
    if (action === 'inject_css' && typeof cmd.value === 'string') {
      var st = document.createElement('style');
      st.setAttribute('data-nawa-live-css', 'true');
      st.textContent = cmd.value;
      (document.head || document.documentElement).appendChild(st);
      postToParent('snapshot_html', { html: extractCleanHtmlSnapshot() });
      return { ok: true };
    }
    if (action === 'patch_element' && cmd.selector) {
      var patchTarget = document.querySelector(cmd.selector);
      if (!patchTarget) return { ok: false, reason: 'element_not_found' };
      var patch = cmd.value && typeof cmd.value === 'object' ? cmd.value : {};
      if (patch.remove) {
        if (patchTarget.parentNode) patchTarget.parentNode.removeChild(patchTarget);
      } else {
        if (typeof patch.text === 'string') {
          patchTarget.textContent = patch.text;
        }
        if (typeof patch.html === 'string') {
          patchTarget.innerHTML = patch.html;
        }
        if (typeof patch.color === 'string' && patch.color) {
          patchTarget.style.color = patch.color;
        }
        if (typeof patch.backgroundColor === 'string' && patch.backgroundColor) {
          patchTarget.style.backgroundColor = patch.backgroundColor;
        }
        if (typeof patch.fontSize === 'string' && patch.fontSize) {
          patchTarget.style.fontSize = patch.fontSize;
        }
        if (typeof patch.display === 'string' && patch.display) {
          patchTarget.style.display = patch.display;
        }
        if (typeof patch.href === 'string' && patch.href.trim()) {
          patchTarget.setAttribute('href', patch.href.trim());
        }
        if (typeof patch.attrName === 'string' && patch.attrName.trim() && !/^on/i.test(patch.attrName.trim())) {
          if (patch.attrValue === null || patch.attrValue === undefined) {
            patchTarget.removeAttribute(patch.attrName.trim());
          } else {
            patchTarget.setAttribute(patch.attrName.trim(), String(patch.attrValue));
          }
        }
      }
      postToParent('snapshot_html', { html: extractCleanHtmlSnapshot() });
      return { ok: true };
    }
    if (action === 'click') {
      var target = cmd.selector ? document.querySelector(cmd.selector) : null;
      if (!target && cmd.value) {
        var needle = String(cmd.value).trim();
        var btns = document.querySelectorAll('button, [role="button"], a');
        for (var i = 0; i < btns.length; i++) {
          if ((btns[i].textContent || '').trim().indexOf(needle) !== -1) {
            target = btns[i];
            break;
          }
        }
      }
      if (target && typeof target.click === 'function') {
        target.click();
        return { ok: true, clicked: (target.textContent || cmd.selector || '').trim() };
      }
      return { ok: false, reason: 'element_not_found' };
    }
    if (action === 'set_value' && cmd.selector) {
      var inputEl = document.querySelector(cmd.selector);
      if (inputEl) {
        inputEl.value = cmd.value == null ? '' : String(cmd.value);
        inputEl.dispatchEvent(new Event('input', { bubbles: true }));
        inputEl.dispatchEvent(new Event('change', { bubbles: true }));
        return { ok: true, value: inputEl.value };
      }
      return { ok: false, reason: 'input_not_found' };
    }
    if (action === 'press_key' && (cmd.key || cmd.value)) {
      var keyName = String(cmd.key || cmd.value);
      var down = new KeyboardEvent('keydown', { key: keyName, code: keyName, bubbles: true });
      var up = new KeyboardEvent('keyup', { key: keyName, code: keyName, bubbles: true });
      document.dispatchEvent(down);
      window.dispatchEvent(down);
      setTimeout(function() {
        document.dispatchEvent(up);
        window.dispatchEvent(up);
      }, 90);
      return { ok: true, key: keyName };
    }
    if (action === 'run_js' && typeof cmd.jsCode === 'string' && cmd.jsCode.trim()) {
      try {
        var fn = new Function('bridge', cmd.jsCode);
        var res = fn(window.nawaBridge);
        postToParent('snapshot_html', { html: extractCleanHtmlSnapshot() });
        return { ok: true, result: safeClone(res) };
      } catch (err) {
        return { ok: false, error: err && err.message ? err.message : String(err) };
      }
    }
    return { ok: true };
  }

  document.addEventListener('mousemove', function(e) {
    if (!inspectorEnabled) return;
    var el = e.target;
    if (!el || el.nodeType !== 1 || el.getAttribute('data-nawa-inspector') === 'true') return;
    var box = ensureInspectorBox();
    var rect = el.getBoundingClientRect();
    box.style.display = 'block';
    box.style.top = rect.top + 'px';
    box.style.left = rect.left + 'px';
    box.style.width = rect.width + 'px';
    box.style.height = rect.height + 'px';
  }, true);

  document.addEventListener('click', function(e) {
    if (inspectorEnabled) {
      var el = e.target;
      if (el && el.nodeType === 1 && el.getAttribute('data-nawa-inspector') !== 'true') {
        e.preventDefault();
        e.stopPropagation();
        selectedEl = el;
        var cs = window.getComputedStyle(el);
        postToParent('element_selected', {
          element: {
            selector: buildCssSelector(el),
            tagName: el.tagName.toLowerCase(),
            text: (el.textContent || '').trim().slice(0, 500),
            href: el.tagName.toLowerCase() === 'a' ? (el.getAttribute('href') || el.href || '') : '',
            color: cs.color || '',
            backgroundColor: cs.backgroundColor || '',
            fontSize: cs.fontSize || ''
          }
        });
      }
      return;
    }
    var isFramed = false;
    try { isFramed = window.parent !== window; } catch (err) { isFramed = true; }
    if (ENABLE_BROWSER_NAV && isFramed && e.target && e.target.closest) {
      var link = e.target.closest('a[href]');
      if (link && !link.hasAttribute('download') && link.getAttribute('data-nawa-external') !== 'true') {
        var rawHref = (link.getAttribute('href') || '').trim();
        if (rawHref && rawHref.charAt(0) !== '#' && !/^(?:javascript|mailto|tel|data):/i.test(rawHref)) {
          var resolvedHref = link.href || '';
          if (/^https?:\\/\\//i.test(resolvedHref)) {
            e.preventDefault();
            e.stopPropagation();
            postToParent('navigate_url', {
              url: resolvedHref,
              title: (link.textContent || '').trim().slice(0, 80)
            });
            return;
          }
        }
      }
    }
    setTimeout(scheduleAutoEmit, 120);
  }, true);

  if (ENABLE_BROWSER_NAV) {
    document.addEventListener('submit', function(e) {
      if (inspectorEnabled) return;
      var inFrame = false;
      try { inFrame = window.parent !== window; } catch (err) { inFrame = true; }
      if (!inFrame) return;
      var form = e.target;
      if (!form || form.tagName !== 'FORM') return;
      var method = (form.getAttribute('method') || 'get').toLowerCase();
      if (method !== 'get') return;
      try {
        var baseAction = form.action || (document.baseURI || window.location.href);
        var urlObj = new URL(baseAction);
        if (urlObj.protocol === 'http:' || urlObj.protocol === 'https:') {
          var fd = new FormData(form);
          fd.forEach(function(val, key) {
            if (typeof val === 'string') {
              urlObj.searchParams.set(key, val);
            }
          });
          e.preventDefault();
          e.stopPropagation();
          postToParent('navigate_url', { url: urlObj.toString() });
        }
      } catch (err) {}
    }, true);
  }

  window.addEventListener('message', function(event) {
    var msg = event.data;
    if (!msg || msg.source !== 'nawa-parent' || msg.artifactId !== ARTIFACT_ID) return;
    if (msg.type === 'toggle_inspector') {
      inspectorEnabled = Boolean(msg.enabled);
      if (!inspectorEnabled && inspectorBox) {
        inspectorBox.style.display = 'none';
      }
      return;
    }
    if (msg.type === 'command') {
      var handledByCustom = false;
      for (var i = 0; i < handlers.length; i++) {
        try {
          var r = handlers[i](msg.command);
          if (r === true) handledByCustom = true;
        } catch (e) {}
      }
      var outcome = !handledByCustom ? runFallbackDomCommand(msg.command || {}) : { ok: true, custom: true };
      postToParent('command_result', {
        commandId: msg.command && msg.command.id,
        outcome: outcome,
        state: extractDomSummary()
      });
    }
  });

  function scheduleAutoEmit() {
    var now = Date.now();
    if (now - lastEmitAt < 350) return;
    lastEmitAt = now;
    postToParent('state', { state: extractDomSummary() });
  }

  window.addEventListener('load', function() {
    setTimeout(scheduleAutoEmit, 200);
  });
  document.addEventListener('change', function() {
    setTimeout(scheduleAutoEmit, 120);
  }, true);
})();
</script>`;
}

export function wrapHtmlWithNawaBridge(
  rawHtml: string,
  artifactId: string,
  enableBrowserNavigation = false
): string {
  const trimmed = (rawHtml || '').trim();
  const bridgeScript = buildInjectedBridgeScript(artifactId, enableBrowserNavigation);

  const hasFullDoc = /<!doctype html/i.test(trimmed) || /<html[\s>]/i.test(trimmed);
  let fullHtml = trimmed;

  if (!hasFullDoc) {
    fullHtml = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>معاينة نواة</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 16px;
      font-family: system-ui, -apple-system, Tahoma, sans-serif;
      background: #f8fafc;
      color: #0f172a;
      min-height: 100vh;
    }
  </style>
</head>
<body>
${trimmed}
</body>
</html>`;
  }

  if (/<\/body>/i.test(fullHtml)) {
    return fullHtml.replace(/<\/body>/i, `${bridgeScript}\n</body>`);
  }
  if (/<\/html>/i.test(fullHtml)) {
    return fullHtml.replace(/<\/html>/i, `${bridgeScript}\n</html>`);
  }
  return `${fullHtml}\n${bridgeScript}`;
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function coerceCellValue(raw: string): DataCellValue {
  const trimmed = raw.trim();
  if (trimmed === '') return '';
  if (trimmed === 'null') return null;
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed);
    if (Number.isFinite(num)) return num;
  }
  return trimmed;
}

export function parseTabularDataInput(rawText: string): {
  columns: string[];
  rows: Array<Record<string, DataCellValue>>;
} {
  const trimmed = rawText.trim();
  if (!trimmed) return { columns: [], rows: [] };

  // Try JSON first
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      const arr = Array.isArray(parsed)
        ? parsed
        : Array.isArray((parsed as { rows?: unknown[] })?.rows)
        ? (parsed as { rows: unknown[] }).rows
        : [parsed];
      const objectRows = arr.filter(
        (item): item is Record<string, unknown> =>
          Boolean(item) && typeof item === 'object' && !Array.isArray(item)
      );
      if (objectRows.length > 0) {
        const colSet = new Set<string>();
        for (const r of objectRows) {
          for (const k of Object.keys(r)) colSet.add(k);
        }
        const columns = Array.from(colSet);
        const rows = objectRows.map((r) => {
          const cleanRow: Record<string, DataCellValue> = {};
          for (const col of columns) {
            const val = r[col];
            if (
              val === null ||
              typeof val === 'string' ||
              typeof val === 'number' ||
              typeof val === 'boolean'
            ) {
              cleanRow[col] = val;
            } else if (val === undefined) {
              cleanRow[col] = '';
            } else {
              cleanRow[col] = JSON.stringify(val);
            }
          }
          return cleanRow;
        });
        return { columns, rows };
      }
    } catch {
      // Fall through to CSV/TSV parser
    }
  }

  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return { columns: [], rows: [] };

  const headerLine = lines[0];
  const delimiter = headerLine.includes('\t')
    ? '\t'
    : headerLine.includes(';') && !headerLine.includes(',')
    ? ';'
    : ',';

  const columns = splitCsvLine(headerLine, delimiter).map(
    (c, idx) => c || `column_${idx + 1}`
  );
  const rows: Array<Record<string, DataCellValue>> = [];

  for (let i = 1; i < lines.length; i++) {
    const values = splitCsvLine(lines[i], delimiter);
    const row: Record<string, DataCellValue> = {};
    columns.forEach((col, colIdx) => {
      row[col] = coerceCellValue(values[colIdx] ?? '');
    });
    rows.push(row);
  }

  return { columns, rows };
}

export function computeDatasetSummary(
  columns: string[],
  rows: Array<Record<string, DataCellValue>>
): DatasetSummaryResult {
  const numericStats: NumericColumnStat[] = [];
  let firstTextCol: string | undefined;

  for (const col of columns) {
    const nums: number[] = [];
    let hasText = false;
    for (const row of rows) {
      const val = row[col];
      if (typeof val === 'number' && Number.isFinite(val)) {
        nums.push(val);
      } else if (typeof val === 'string' && val.trim() !== '') {
        const parsed = Number(val.trim());
        if (Number.isFinite(parsed)) {
          nums.push(parsed);
        } else {
          hasText = true;
        }
      }
    }
    if (!firstTextCol && (hasText || nums.length === 0)) {
      firstTextCol = col;
    }
    if (nums.length > 0 && !hasText) {
      const sum = nums.reduce((a, b) => a + b, 0);
      numericStats.push({
        column: col,
        count: nums.length,
        sum: Number(sum.toFixed(2)),
        avg: Number((sum / nums.length).toFixed(2)),
        min: Math.min(...nums),
        max: Math.max(...nums),
      });
    }
  }

  const labelKey = firstTextCol ?? columns[0];
  const valueKey = numericStats[0]?.column;

  return {
    rowCount: rows.length,
    columnCount: columns.length,
    numericStats,
    suggestedChart:
      labelKey && valueKey && labelKey !== valueKey
        ? { labelKey, valueKey }
        : valueKey && columns.length > 0
        ? { labelKey: columns[0], valueKey }
        : undefined,
  };
}

export function serializeDatasetToCsv(
  columns: string[],
  rows: Array<Record<string, DataCellValue>>
): string {
  const escapeCell = (val: DataCellValue): string => {
    const str = val === null || val === undefined ? '' : String(val);
    if (/[",\n\r;]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const header = columns.map((c) => escapeCell(c)).join(',');
  const body = rows.map((r) => columns.map((c) => escapeCell(r[c] ?? '')).join(','));
  return `\uFEFF${[header, ...body].join('\n')}`;
}

export function buildArtifactsContextText(
  artifacts: ArtifactContextSummary[]
): string {
  if (!Array.isArray(artifacts) || artifacts.length === 0) return '';
  return artifacts
    .slice(-8)
    .map((a) => {
      const parts = [
        `- [${a.kind}] artifactId="${a.artifactId}" | العنوان: "${a.title}"`,
      ];
      if (a.sourceUrl) parts.push(`الرابط: ${a.sourceUrl}`);
      if (a.format) parts.push(`الصيغة: ${a.format}`);
      if (a.liveState && Object.keys(a.liveState).length > 0) {
        parts.push(`الحالة الحية الآن: ${JSON.stringify(a.liveState).slice(0, 400)}`);
      }
      if (a.snippet) {
        parts.push(`المحتوى الحالي:\n${a.snippet.slice(0, 2600)}`);
      }
      return parts.join(' | ');
    })
    .join('\n\n');
}
