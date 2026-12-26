import { wrapHtmlWithNawaBridge } from './commandEngine.ts';
import { sanitizeExternalUrl } from './urlSafety.ts';

function resolveAbsoluteUrl(rawRef: string, baseUrl: string): string {
  const trimmed = (rawRef || '').trim();
  if (
    !trimmed ||
    trimmed.startsWith('#') ||
    /^(?:javascript|mailto|tel|data|blob|about):/i.test(trimmed)
  ) {
    return trimmed;
  }
  try {
    return new URL(trimmed, baseUrl).toString();
  } catch {
    return trimmed;
  }
}

function escapeAttr(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Prepares fetched external HTML so relative CSS/JS/images/links resolve properly
 * inside the external browser host and Nawa can mutate every element & link live.
 */
export function rewriteHtmlForExternalProxy(
  rawHtml: string,
  finalUrl: string,
  sessionId: string
): string {
  const safeUrl = sanitizeExternalUrl(finalUrl) || 'https://example.com/';
  let html = (rawHtml || '').trim();
  if (!html) {
    return '';
  }

  // Strip blocking headers/meta/integrity/frame-busters
  html = html
    .replace(/<meta[^>]+http-equiv\s*=\s*["']?refresh["']?[^>]*>/gi, '')
    .replace(/<meta[^>]+http-equiv\s*=\s*["']?content-security-policy["']?[^>]*>/gi, '')
    .replace(/<meta[^>]+http-equiv\s*=\s*["']?x-frame-options["']?[^>]*>/gi, '')
    .replace(/<base\b[^>]*>/gi, '')
    .replace(/\s+integrity\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s+nonce\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(?:window\.)?(?:top|parent)\.location(?:\.href)?\s*=/gi, 'void 0;')
    .replace(/\b(?:window\.)?top\s*!==?\s*(?:window\.)?self\b/gi, 'false')
    .replace(/\b(?:window\.)?self\s*!==?\s*(?:window\.)?top\b/gi, 'false');

  // Resolve relative href/src/action/poster attributes against finalUrl
  html = html.replace(
    /\b(href|src|action|poster|data-src)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi,
    (_full, attrName: string, dblVal?: string, sglVal?: string) => {
      const rawVal = dblVal ?? sglVal ?? '';
      const resolved = resolveAbsoluteUrl(rawVal, safeUrl);
      return `${attrName}="${escapeAttr(resolved)}"`;
    }
  );

  // Resolve srcset URLs cleanly
  html = html.replace(
    /\bsrcset\s*=\s*(?:"([^"]*)"|'([^']*)')/gi,
    (_full, dblVal?: string, sglVal?: string) => {
      const rawSet = dblVal ?? sglVal ?? '';
      const rewritten = rawSet
        .split(',')
        .map((entry) => {
          const parts = entry.trim().split(/\s+/);
          if (!parts[0]) return entry;
          parts[0] = resolveAbsoluteUrl(parts[0], safeUrl);
          return parts.join(' ');
        })
        .join(', ');
      return `srcset="${escapeAttr(rewritten)}"`;
    }
  );

  // Resolve url(...) inside inline styles and <style> blocks
  html = html.replace(
    /url\(\s*(?:"([^"]+)"|'([^']+)'|([^)"'\s]+))\s*\)/gi,
    (_full, dVal?: string, sVal?: string, uVal?: string) => {
      const rawUrl = dVal ?? sVal ?? uVal ?? '';
      const resolved = resolveAbsoluteUrl(rawUrl, safeUrl);
      return `url("${resolved.replace(/"/g, '%22')}")`;
    }
  );

  if (!/<html[\s>]/i.test(html)) {
    html = `<!doctype html><html><head><meta charset="UTF-8" /></head><body>${html}</body></html>`;
  }

  const baseTag = `<base href="${escapeAttr(safeUrl)}" target="_self" />`;
  const previewGuard = `<style data-nawa-visibility-guard="true">html,body{opacity:1!important;visibility:visible!important;}</style><script data-nawa-preview-shim="true">(function(){try{window.addEventListener('error',function(e){e.preventDefault();},true);}catch(_){}})();</script>`;
  if (/<head[\s>]/i.test(html)) {
    html = html.replace(/<head([^>]*)>/i, `<head$1>\n  ${baseTag}\n  ${previewGuard}`);
  } else if (/<html[^>]*>/i.test(html)) {
    html = html.replace(/<html([^>]*)>/i, `<html$1>\n<head>\n  ${baseTag}\n  ${previewGuard}\n</head>`);
  } else {
    html = `${baseTag}\n${previewGuard}\n${html}`;
  }

  return wrapHtmlWithNawaBridge(html, sessionId, true);
}

/**
 * Generates the standalone External Live Browser UI (/ext-browser?session=...&url=...)
 * that runs in a real external tab/window and syncs live edits & links with Nawa.
 */
export function buildExternalBrowserHostPageHtml(params: {
  sessionId: string;
  initialUrl: string;
  initialTitle: string;
  initialHtml: string;
  hasOriginal: boolean;
}): string {
  void params.hasOriginal;
  const safeSessionJson = JSON.stringify(params.sessionId);
  const safeUrlJson = JSON.stringify(params.initialUrl);
  const safeTitleJson = JSON.stringify(params.initialTitle);
  const safeHtmlJson = JSON.stringify(params.initialHtml).replace(/<\/script>/gi, '<\\/script>');

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>متصفح نواة الخارجي — متصل حياً بالمحادثة</title>
  <style>
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; height: 100%; font-family: system-ui, -apple-system, Tahoma, sans-serif; background: #0f172a; color: #f8fafc; overflow: hidden; }
    .shell { display: flex; flex-direction: column; height: 100dvh; width: 100%; }
    .topbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 8px 12px; background: #0f172a; border-bottom: 1px solid #1e293b; }
    .brand { display: inline-flex; align-items: center; gap: 6px; font-weight: 700; font-size: 13px; color: #5eead4; white-space: nowrap; }
    .nav-btns { display: flex; align-items: center; gap: 4px; }
    .btn { display: inline-flex; align-items: center; justify-content: center; gap: 5px; min-height: 32px; padding: 0 10px; border-radius: 8px; border: 1px solid #334155; background: #1e293b; color: #e2e8f0; font-size: 12px; font-weight: 600; cursor: pointer; text-decoration: none; white-space: nowrap; }
    .btn:hover:not(:disabled) { background: #334155; }
    .btn:disabled { opacity: 0.45; cursor: not-allowed; }
    .btn-primary { background: #0f766e; border-color: #14b8a6; color: #fff; }
    .btn-primary:hover:not(:disabled) { background: #115e59; }
    .btn-amber { background: #f59e0b; border-color: #fbbf24; color: #0f172a; }
    .btn-blue { background: #1d4ed8; border-color: #3b82f6; color: #fff; }
    .url-form { display: flex; flex: 1; min-width: 180px; align-items: center; gap: 6px; }
    .url-input { flex: 1; min-width: 0; height: 32px; border-radius: 8px; border: 1px solid #334155; background: #020617; color: #f8fafc; padding: 0 10px; font-family: monospace; font-size: 12px; direction: ltr; text-align: left; }
    .url-input:focus { outline: none; border-color: #14b8a6; }
    .actions-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
    .status-pill { font-size: 11px; color: #94a3b8; padding: 2px 8px; border-radius: 6px; background: #1e293b; white-space: nowrap; }
    .status-pill.live { color: #5eead4; background: rgba(20,184,166,0.14); }
    .sync-note { font-size: 11px; color: #94a3b8; white-space: nowrap; max-width: 240px; overflow: hidden; text-overflow: ellipsis; }
    .viewport-wrap { position: relative; flex: 1; min-height: 0; background: #ffffff; display: flex; flex-direction: column; }
    iframe.browser-frame { flex: 1; width: 100%; height: 100%; border: 0; background: #ffffff; }
    .drawer-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
    .modal-backdrop { position: fixed; inset: 0; background: rgba(2,6,23,0.72); display: none; align-items: center; justify-content: center; padding: 16px; z-index: 9999; }
    .modal-backdrop.open { display: flex; }
    .modal-card { width: 100%; max-width: 560px; background: #0f172a; border: 1px solid #334155; border-radius: 14px; padding: 16px; color: #f8fafc; }
    .code-box { width: 100%; min-height: 76px; border-radius: 8px; border: 1px solid #334155; background: #020617; color: #5eead4; padding: 8px; font-family: monospace; font-size: 11px; direction: ltr; text-align: left; }
    @media (max-width: 640px) {
      .topbar { padding: 6px 8px; gap: 6px; }
      .btn { padding: 0 8px; font-size: 11px; min-height: 30px; }
    }
  </style>
</head>
<body>
  <div class="shell">
    <header class="topbar">
      <div class="brand">
        <span>متصفح نواة الخارجي</span>
        <span id="ext-sync-status" class="status-pill live">متصل بالمحادثة حياً</span>
      </div>

      <div class="nav-btns">
        <button type="button" id="ext-back-btn" class="btn" disabled title="رجوع">→</button>
        <button type="button" id="ext-fwd-btn" class="btn" disabled title="تقدم">←</button>
        <button type="button" id="ext-reload-btn" class="btn" title="تحديث">تحديث</button>
      </div>

      <form id="ext-url-form" class="url-form">
        <input id="ext-address-input" data-testid="ext-address-input" type="text" class="url-input" placeholder="https://example.com أو example.com" />
        <button type="submit" id="ext-go-btn" data-testid="ext-go-btn" class="btn btn-primary">انتقال</button>
      </form>

      <div class="actions-row">
        <a id="ext-share-edited-link" data-testid="ext-share-edited-link" class="btn btn-primary" target="_blank" rel="noopener noreferrer">رابط الصفحة المعدلة</a>
        <a id="ext-raw-link" data-testid="ext-raw-link" class="btn btn-blue" target="_blank" rel="noopener noreferrer">الموقع الأصلي</a>
        <button type="button" id="ext-bookmarklet-btn" class="btn">جسر التبويبات</button>
        <span id="ext-last-note" class="sync-note">اطلب أي تعديل من المحادثة الرئيسية</span>
      </div>
    </header>

    <div class="viewport-wrap">
      <iframe id="ext-browser-iframe" data-testid="ext-browser-iframe" class="browser-frame" sandbox="allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads"></iframe>
    </div>
  </div>

  <!-- Bookmarklet Modal for native external tabs -->
  <div id="ext-bookmarklet-modal" class="modal-backdrop">
    <div class="modal-card">
      <div class="drawer-head">
        <strong>جسر نواة لأي تبويب متصفح خارجي</strong>
        <button type="button" id="ext-close-bookmarklet" class="btn">إغلاق</button>
      </div>
      <p style="font-size:12px;color:#cbd5e1;line-height:1.6;margin:0 0 10px;">
        لربط أي موقع مفتوح مباشرة في تبويب آخر (مثل Chrome أو Edge) بجلسة نواة الحية وتعديله من المحادثة الرئيسية، اسحب هذا الزر إلى شريط الإشارات المرجعية أو انسخ الكود لتنفيذه في التبويب الخارجي:
      </p>
      <div style="margin-bottom:10px;display:flex;gap:8px;flex-wrap:wrap;">
        <a id="ext-bookmarklet-anchor" class="btn btn-amber" href="#">ربط التبويب بنواة</a>
        <button type="button" id="ext-copy-bookmarklet" class="btn btn-primary">نسخ كود الجسر</button>
      </div>
      <textarea id="ext-bookmarklet-code" class="code-box" readonly></textarea>
    </div>
  </div>

  <script>
    (function() {
      var SESSION_ID = ${safeSessionJson};
      var currentUrl = ${safeUrlJson};
      var currentTitle = ${safeTitleJson};
      var currentHtml = ${safeHtmlJson};
      var historyStack = [{ url: currentUrl, title: currentTitle, htmlCode: currentHtml }];
      var historyIdx = 0;
      var lastUpdatedAt = 0;
      var bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('nawa-browser-bridge') : null;

      var iframe = document.getElementById('ext-browser-iframe');
      var addressInput = document.getElementById('ext-address-input');
      var backBtn = document.getElementById('ext-back-btn');
      var fwdBtn = document.getElementById('ext-fwd-btn');
      var reloadBtn = document.getElementById('ext-reload-btn');
      var shareEditedLink = document.getElementById('ext-share-edited-link');
      var rawLink = document.getElementById('ext-raw-link');
      var syncStatusEl = document.getElementById('ext-sync-status');
      var lastNoteEl = document.getElementById('ext-last-note');

      function updateNavControls() {
        addressInput.value = currentUrl || '';
        document.title = (currentTitle ? currentTitle + ' — ' : '') + 'متصفح نواة الخارجي';
        backBtn.disabled = historyIdx <= 0;
        fwdBtn.disabled = historyIdx >= historyStack.length - 1;
        if (currentUrl) {
          rawLink.href = currentUrl;
          rawLink.style.display = 'inline-flex';
        } else {
          rawLink.style.display = 'none';
        }
        shareEditedLink.href = '/live-page/' + encodeURIComponent(SESSION_ID);
      }

      function renderIframeHtml(html) {
        currentHtml = html || '';
        iframe.srcdoc = currentHtml;
      }

      function pushLocalSync(html) {
        if (!html || html.length < 20) return;
        currentHtml = html;
        fetch('/api/ext-browser/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId: SESSION_ID,
            url: currentUrl,
            title: currentTitle,
            htmlCode: html
          })
        }).catch(function(){});
      }

      function applySessionPayload(payload, pushHistory) {
        if (!payload) return;
        if (payload.updatedAt && payload.updatedAt <= lastUpdatedAt) return;
        if (payload.updatedAt) lastUpdatedAt = payload.updatedAt;
        if (payload.url !== undefined) currentUrl = payload.url || '';
        if (payload.title) currentTitle = payload.title;
        if (typeof payload.htmlCode === 'string' && payload.htmlCode.trim()) {
          renderIframeHtml(payload.htmlCode);
          if (pushHistory) {
            historyStack = historyStack.slice(0, historyIdx + 1);
            historyStack.push({ url: currentUrl, title: currentTitle, htmlCode: payload.htmlCode });
            historyIdx = historyStack.length - 1;
          }
        }
        if (payload.note) {
          lastNoteEl.textContent = payload.note;
        }
        updateNavControls();
      }

      async function navigateTo(targetUrl) {
        var clean = (targetUrl || '').trim();
        if (!clean) return;
        lastNoteEl.textContent = 'جاري تحميل الصفحة...';
        try {
          var res = await fetch('/api/ext-browser/navigate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sessionId: SESSION_ID, url: clean })
          });
          var data = await res.json();
          if (!res.ok || !data.htmlCode) {
            lastNoteEl.textContent = data.error || 'تعذر فتح الرابط.';
            return;
          }
          applySessionPayload({
            url: data.url,
            title: data.title,
            htmlCode: data.htmlCode,
            updatedAt: data.updatedAt || Date.now(),
            note: 'تم فتح ' + (data.title || data.url)
          }, true);
        } catch (err) {
          lastNoteEl.textContent = 'تعذر الاتصال بالخادم.';
        }
      }

      window.addEventListener('message', function(event) {
        if (iframe.contentWindow && event.source !== iframe.contentWindow) return;
        var msg = event.data;
        if (!msg || msg.source !== 'nawa-artifact' || msg.artifactId !== SESSION_ID) return;
        if (msg.type === 'navigate_url' && msg.url) {
          void navigateTo(msg.url);
        } else if (msg.type === 'snapshot_html' && msg.html) {
          pushLocalSync(msg.html);
        }
      });

      document.getElementById('ext-url-form').onsubmit = function(e) {
        e.preventDefault();
        void navigateTo(addressInput.value);
      };

      backBtn.onclick = function() {
        if (historyIdx <= 0) return;
        historyIdx--;
        var item = historyStack[historyIdx];
        applySessionPayload({ url: item.url, title: item.title, htmlCode: item.htmlCode, updatedAt: Date.now() }, false);
        pushLocalSync(item.htmlCode);
      };

      fwdBtn.onclick = function() {
        if (historyIdx >= historyStack.length - 1) return;
        historyIdx++;
        var item = historyStack[historyIdx];
        applySessionPayload({ url: item.url, title: item.title, htmlCode: item.htmlCode, updatedAt: Date.now() }, false);
        pushLocalSync(item.htmlCode);
      };

      reloadBtn.onclick = function() {
        renderIframeHtml(currentHtml);
        lastNoteEl.textContent = 'تم تحديث العرض';
      };

      // Bookmarklet modal setup
      var bmModal = document.getElementById('ext-bookmarklet-modal');
      var bmCode = "javascript:(function(){var s=document.createElement('script');s.src='" + location.origin + "/api/ext-browser/bookmarklet.js?session=" + encodeURIComponent(SESSION_ID) + "';document.head.appendChild(s);})();";
      document.getElementById('ext-bookmarklet-code').value = bmCode;
      document.getElementById('ext-bookmarklet-anchor').href = bmCode;
      document.getElementById('ext-bookmarklet-btn').onclick = function() { bmModal.classList.add('open'); };
      document.getElementById('ext-close-bookmarklet').onclick = function() { bmModal.classList.remove('open'); };
      document.getElementById('ext-copy-bookmarklet').onclick = function() {
        navigator.clipboard && navigator.clipboard.writeText(bmCode);
        lastNoteEl.textContent = 'تم نسخ كود الجسر';
      };

      function connectBridge() {
        var proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
        var wsUrl = proto + '//' + location.host + '/ws/browser-bridge?session=' + encodeURIComponent(SESSION_ID) + '&role=browser';
        try {
          var ws = new WebSocket(wsUrl);
          ws.onopen = function() {
            syncStatusEl.textContent = 'متصل بالمحادثة حياً';
            syncStatusEl.classList.add('live');
          };
          ws.onmessage = function(ev) {
            try {
              var msg = JSON.parse(ev.data);
              if (msg.type === 'session_update' && msg.session) {
                applySessionPayload(msg.session, Boolean(msg.navigated));
              }
            } catch (e) {}
          };
          ws.onclose = function() {
            syncStatusEl.textContent = 'مزامنة تلقائية';
            setTimeout(connectBridge, 3000);
          };
        } catch (e) {}
      }

      if (bc) {
        bc.onmessage = function(ev) {
          var msg = ev.data;
          if (msg && msg.sessionId === SESSION_ID && msg.type === 'session_update' && msg.session) {
            applySessionPayload(msg.session, Boolean(msg.navigated));
          }
        };
      }

      setInterval(function() {
        fetch('/api/ext-browser/session/' + encodeURIComponent(SESSION_ID) + '?since=' + lastUpdatedAt)
          .then(function(r) { return r.ok ? r.json() : null; })
          .then(function(data) {
            if (data && data.changed && data.session) {
              applySessionPayload(data.session, false);
            }
          }).catch(function(){});
      }, 2500);

      updateNavControls();
      renderIframeHtml(currentHtml);
      connectBridge();
    })();
  </script>
</body>
</html>`;
}
