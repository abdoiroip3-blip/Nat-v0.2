import { sanitizeExternalUrl } from './urlSafety.ts';

export type WebpageEditType =
  | 'inject_css'
  | 'set_text'
  | 'set_html'
  | 'set_style'
  | 'set_attr'
  | 'rewrite_links'
  | 'remove_element'
  | 'insert_html'
  | 'replace_text'
  | 'set_title'
  | 'run_js';

export interface WebpageEditOperation {
  type: WebpageEditType;
  selector?: string;
  value?: string;
  targetText?: string;
  styleProp?: string;
  attr?: string;
  position?: 'beforeend' | 'afterbegin' | 'beforebegin' | 'afterend';
}

export interface WebpageDomOutline {
  url: string;
  title: string;
  headings: string[];
  buttons: string[];
  links: Array<{ text: string; href: string }>;
  linksCount: number;
  formsCount: number;
  sampleSelectors: string[];
  textExcerpt: string;
}

export function buildFallbackBrowserShellHtml(
  targetUrl: string,
  options?: {
    title?: string;
    excerpt?: string;
    note?: string;
    links?: Array<{ text: string; url: string }>;
  }
): string {
  const safeUrl = sanitizeExternalUrl(targetUrl) || 'https://example.com/';
  let host = safeUrl;
  try {
    host = new URL(safeUrl).hostname;
  } catch {
    // keep safeUrl
  }
  const esc = (s: string) =>
    s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const safeTitle = esc(options?.title?.trim() || host);
  const safeNote = esc(
    options?.note?.trim() ||
      'نسخة تفاعلية قابلة للتعديل بالكامل من هذه الصفحة تفتح مباشرة في متصفحك الخارجي.'
  );
  const excerptParas = (options?.excerpt || '')
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 14)
    .map((line) => `<p>${esc(line)}</p>`)
    .join('\n      ');

  const validLinks = (options?.links || [])
    .map((item) => {
      const safeLink = sanitizeExternalUrl(item.url);
      if (!safeLink) return null;
      return { text: item.text?.trim() || safeLink, url: safeLink };
    })
    .filter((item): item is { text: string; url: string } => Boolean(item))
    .slice(0, 12);

  const linksSection =
    validLinks.length > 0
      ? `\n    <section id="page-links" class="nawa-shell-links">\n      <h2>روابط وأقسام داخل الصفحة</h2>\n      <ul>\n        ${validLinks
          .map((l) => `<li><a href="${esc(l.url)}">${esc(l.text)}</a></li>`)
          .join('\n        ')}\n      </ul>\n    </section>`
      : '';

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle}</title>
  <style>
    body { font-family: system-ui, -apple-system, Tahoma, sans-serif; margin: 0; padding: 20px; background: #f8fafc; color: #0f172a; line-height: 1.7; }
    .nawa-shell-card { max-width: 780px; margin: 0 auto; background: #ffffff; border: 1px solid #cbd5e1; border-radius: 16px; padding: 20px; box-shadow: 0 4px 16px rgba(15,23,42,0.06); }
    .nawa-shell-badge { display: inline-block; background: #ccfbf1; color: #115e59; font-size: 12px; font-weight: 700; padding: 4px 10px; border-radius: 8px; margin-bottom: 10px; }
    h1 { margin: 0 0 8px; font-size: 22px; color: #0f172a; }
    h2 { margin: 16px 0 8px; font-size: 15px; color: #0f172a; }
    .nawa-shell-url { direction: ltr; text-align: left; font-family: monospace; font-size: 12px; color: #475569; word-break: break-all; margin-bottom: 14px; }
    .nawa-shell-note { background: #f1f5f9; border-radius: 10px; padding: 10px 14px; font-size: 13px; color: #334155; margin-bottom: 16px; }
    .nawa-shell-content p { margin: 0 0 10px; font-size: 14px; color: #1e293b; }
    .nawa-shell-links ul { margin: 0; padding: 0 18px; display: grid; gap: 6px; }
    .nawa-shell-links a { color: #0f766e; font-size: 13px; text-decoration: none; font-weight: 500; }
    .nawa-shell-links a:hover { text-decoration: underline; }
    .nawa-shell-actions { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 16px; }
    .nawa-shell-btn { display: inline-block; background: #0f766e; color: #fff; text-decoration: none; padding: 8px 14px; border-radius: 10px; font-size: 13px; font-weight: 600; }
  </style>
</head>
<body>
  <main id="nawa-browser-main" class="nawa-shell-card">
    <span class="nawa-shell-badge">${esc(host)}</span>
    <h1 id="page-title">${safeTitle}</h1>
    <div class="nawa-shell-url">${esc(safeUrl)}</div>
    <div class="nawa-shell-note">${safeNote}</div>
    <section id="page-content" class="nawa-shell-content">
      ${excerptParas || `<p>يمكنك الآن الطلب من نواة تعديل أي عنصر أو إضافة أقسام وتنسيقات أو ألعاب وأدوات داخل هذه الصفحة مباشرة.</p>`}
    </section>${linksSection}
    <div class="nawa-shell-actions">
      <a class="nawa-shell-btn" href="${esc(safeUrl)}" target="_blank" rel="noopener noreferrer" data-nawa-external="true">فتح الموقع الأصلي في تبويب خارجي</a>
    </div>
  </main>
</body>
</html>`;
}

export function prepareFetchedWebpageHtml(
  rawHtml: string,
  finalUrl: string
): string {
  const safeUrl = sanitizeExternalUrl(finalUrl) || 'https://example.com/';
  let html = (rawHtml || '').trim();
  if (!html) {
    return buildFallbackBrowserShellHtml(safeUrl);
  }

  // Neutralize meta refresh redirects, CSP meta tags, integrity attrs, and JS frame-busting patterns
  html = html
    .replace(/<meta[^>]+http-equiv\s*=\s*["']?refresh["']?[^>]*>/gi, '')
    .replace(/<meta[^>]+http-equiv\s*=\s*["']?content-security-policy["']?[^>]*>/gi, '')
    .replace(/<meta[^>]+http-equiv\s*=\s*["']?x-frame-options["']?[^>]*>/gi, '')
    .replace(/<base\b[^>]*>/gi, '')
    .replace(/\s+integrity\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(?:window\.)?(?:top|parent)\.location(?:\.href)?\s*=/gi, 'void 0;')
    .replace(/\b(?:window\.)?top\s*!==?\s*(?:window\.)?self\b/gi, 'false')
    .replace(/\b(?:window\.)?self\s*!==?\s*(?:window\.)?top\b/gi, 'false');

  const hasDocShell = /<html[\s>]/i.test(html);
  if (!hasDocShell) {
    html = `<!doctype html><html><head><meta charset="UTF-8" /></head><body>${html}</body></html>`;
  }

  const baseTag = `<base href="${safeUrl.replace(/"/g, '&quot;')}" target="_blank" />`;
  const previewGuard = `<style data-nawa-visibility-guard="true">html,body{opacity:1!important;visibility:visible!important;}</style><script data-nawa-preview-shim="true">(function(){try{window.addEventListener('error',function(e){e.preventDefault();},true);}catch(_){}})();</script>`;
  if (/<head[\s>]/i.test(html)) {
    html = html.replace(/<head([^>]*)>/i, `<head$1>\n  ${baseTag}\n  ${previewGuard}`);
  } else if (/<html[^>]*>/i.test(html)) {
    html = html.replace(/<html([^>]*)>/i, `<html$1>\n<head>\n  ${baseTag}\n  ${previewGuard}\n</head>`);
  } else {
    html = `${baseTag}\n${previewGuard}\n${html}`;
  }

  return html;
}

export function extractWebpageDomOutline(
  rawHtml: string,
  finalUrl: string
): WebpageDomOutline {
  const html = rawHtml || '';
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch
    ? titleMatch[1].replace(/\s+/g, ' ').trim().slice(0, 140)
    : finalUrl;

  const stripTags = (s: string) =>
    s
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const headings: string[] = [];
  const headingRegex = /<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi;
  let hm: RegExpExecArray | null;
  while ((hm = headingRegex.exec(html)) !== null && headings.length < 10) {
    const clean = stripTags(hm[1]).slice(0, 100);
    if (clean) headings.push(clean);
  }

  const buttons: string[] = [];
  const btnRegex = /<(?:button|a)[^>]*>([\s\S]*?)<\/(?:button|a)>/gi;
  let bm: RegExpExecArray | null;
  while ((bm = btnRegex.exec(html)) !== null && buttons.length < 12) {
    const clean = stripTags(bm[1]).slice(0, 60);
    if (clean && !buttons.includes(clean)) buttons.push(clean);
  }

  const sampleSelectors: string[] = [];
  const idClassRegex = /<([a-z][a-z0-9]*)\b[^>]*?(?:\sid=["']([a-zA-Z0-9_-]+)["']|\sclass=["']([^"']+)["'])[^>]*>/gi;
  let sm: RegExpExecArray | null;
  while ((sm = idClassRegex.exec(html)) !== null && sampleSelectors.length < 22) {
    const tag = sm[1].toLowerCase();
    if (['script', 'style', 'meta', 'link', 'svg', 'path'].includes(tag)) continue;
    if (sm[2]) {
      const sel = `#${sm[2]}`;
      if (!sampleSelectors.includes(sel)) sampleSelectors.push(sel);
    } else if (sm[3]) {
      const firstClass = sm[3].trim().split(/\s+/)[0];
      if (firstClass && /^[a-zA-Z0-9_-]+$/.test(firstClass)) {
        const sel = `${tag}.${firstClass}`;
        if (!sampleSelectors.includes(sel)) sampleSelectors.push(sel);
      }
    }
  }

  const links: Array<{ text: string; href: string }> = [];
  const aRegex = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let am: RegExpExecArray | null;
  while ((am = aRegex.exec(html)) !== null && links.length < 24) {
    const rawHref = (am[1] || '').trim();
    if (!rawHref || rawHref.startsWith('#') || /^javascript:/i.test(rawHref)) continue;
    let resolvedHref = rawHref;
    try {
      resolvedHref = new URL(rawHref, finalUrl || 'https://example.com/').toString();
    } catch {
      // keep rawHref
    }
    const text = stripTags(am[2]).slice(0, 80) || resolvedHref;
    links.push({ text, href: resolvedHref });
  }

  const linksCount = (html.match(/<a\b/gi) || []).length;
  const formsCount = (html.match(/<form\b/gi) || []).length;
  const textExcerpt = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 2600);

  return {
    url: finalUrl,
    title,
    headings,
    buttons,
    links,
    linksCount,
    formsCount,
    sampleSelectors,
    textExcerpt,
  };
}

export function extractOpenWebpageContextSnippet(
  rawHtml: string,
  url?: string
): string {
  const html = rawHtml || '';
  const outline = extractWebpageDomOutline(html, url || '');

  // Strip bulky <style>, <script>, <svg> tags so Gemini sees actual <body> DOM tags, IDs, classes & text
  const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  const bodyInner = (bodyMatch ? bodyMatch[1] : html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' [svg] ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const cssPatches: string[] = [];
  const cssRegex = /<style[^>]*data-nawa-edit-css=["']true["'][^>]*>([\s\S]*?)<\/style>/gi;
  let cm: RegExpExecArray | null;
  while ((cm = cssRegex.exec(html)) !== null) {
    const css = cm[1].replace(/\s+/g, ' ').trim();
    if (css) cssPatches.push(css.slice(0, 300));
  }

  const lines: string[] = [
    `URL: ${outline.url || '(غير محدد)'}`,
    `Title: ${outline.title}`,
  ];
  if (outline.headings.length > 0) {
    lines.push(`Headings: ${outline.headings.join(' | ')}`);
  }
  if (outline.buttons.length > 0) {
    lines.push(`Buttons/Links: ${outline.buttons.join(' | ')}`);
  }
  if (outline.links.length > 0) {
    lines.push(
      `PageLinks: ${outline.links
        .slice(0, 12)
        .map((l) => `[${l.text}](${l.href})`)
        .join(' ; ')}`
    );
  }
  if (outline.sampleSelectors.length > 0) {
    lines.push(`Selectors: ${outline.sampleSelectors.join(', ')}`);
  }
  if (cssPatches.length > 0) {
    lines.push(`AppliedCSS: ${cssPatches.slice(-3).join(' ; ')}`);
  }
  if (bodyInner) {
    lines.push(`BodyDOM: ${bodyInner.slice(0, 2200)}`);
  }
  return lines.join('\n').slice(0, 3800);
}

function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function applyWebpageEditsToHtml(
  baseHtml: string,
  edits: WebpageEditOperation[],
  fullHtmlOverride?: string
): { html: string; appliedCount: number } {
  let html =
    typeof fullHtmlOverride === 'string' &&
    fullHtmlOverride.trim().length > 20 &&
    /<[a-z][\s\S]*>/i.test(fullHtmlOverride)
      ? fullHtmlOverride.trim()
      : baseHtml;

  if (!Array.isArray(edits) || edits.length === 0) {
    return { html, appliedCount: fullHtmlOverride ? 1 : 0 };
  }

  const cssBlocks: string[] = [];
  const domOps: WebpageEditOperation[] = [];
  let appliedCount = 0;

  for (const op of edits) {
    if (!op || typeof op !== 'object') continue;
    if (op.type === 'set_title' && typeof op.value === 'string' && op.value.trim()) {
      const safeTitle = escapeHtmlText(op.value.trim().slice(0, 140));
      if (/<title[^>]*>[\s\S]*?<\/title>/i.test(html)) {
        html = html.replace(/<title[^>]*>[\s\S]*?<\/title>/i, `<title>${safeTitle}</title>`);
      } else if (/<\/head>/i.test(html)) {
        html = html.replace(/<\/head>/i, `  <title>${safeTitle}</title>\n</head>`);
      }
      appliedCount++;
    } else if (op.type === 'inject_css' && typeof op.value === 'string' && op.value.trim()) {
      cssBlocks.push(op.value.replace(/<\/style>/gi, ''));
      appliedCount++;
    } else {
      domOps.push(op);
      appliedCount++;
    }
  }

  if (cssBlocks.length > 0) {
    const styleTag = `<style data-nawa-edit-css="true">\n${cssBlocks.join('\n')}\n</style>`;
    if (/<\/head>/i.test(html)) {
      html = html.replace(/<\/head>/i, `${styleTag}\n</head>`);
    } else if (/<body[^>]*>/i.test(html)) {
      html = html.replace(/<body([^>]*)>/i, `${styleTag}\n<body$1>`);
    } else {
      html = `${styleTag}\n${html}`;
    }
  }

  if (domOps.length > 0) {
    const safeOpsJson = JSON.stringify(domOps).replace(/<\/script>/gi, '<\\/script>');
    const patchScript = `<script data-nawa-webpage-edits="true">
(function() {
  var ops = ${safeOpsJson};
  function replaceTextInRoot(root, targetText, nextValue) {
    if (!root || !targetText) return false;
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    var node;
    var changed = false;
    while ((node = walker.nextNode())) {
      if (node.nodeValue && node.nodeValue.indexOf(targetText) !== -1) {
        node.nodeValue = node.nodeValue.split(targetText).join(nextValue || '');
        changed = true;
      }
    }
    return changed;
  }
  function applyAll() {
    for (var i = 0; i < ops.length; i++) {
      var op = ops[i];
      if (!op || !op.type) continue;
      try {
        if (op.type === 'replace_text' && op.targetText) {
          var scope = op.selector ? document.querySelectorAll(op.selector) : [document.body];
          if (!scope || scope.length === 0) scope = [document.body];
          for (var s = 0; s < scope.length; s++) {
            replaceTextInRoot(scope[s], op.targetText, op.value || '');
          }
          continue;
        }
        if (op.type === 'run_js' && typeof op.value === 'string' && op.value.trim()) {
          var fn = new Function('document', 'window', op.value);
          fn(document, window);
          continue;
        }
        if (op.type === 'rewrite_links' && typeof op.value === 'string' && op.value.trim()) {
          var nextHref = op.value.trim();
          var linkSelector = op.selector || 'a[href]';
          var anchors = document.querySelectorAll(linkSelector);
          var pattern = op.targetText ? String(op.targetText).toLowerCase() : '';
          for (var aIdx = 0; aIdx < anchors.length; aIdx++) {
            var anchor = anchors[aIdx];
            var curHref = (anchor.getAttribute('href') || '').toLowerCase();
            var curLabel = (anchor.textContent || '').toLowerCase();
            if (!pattern || curHref.indexOf(pattern) !== -1 || curLabel.indexOf(pattern) !== -1) {
              anchor.setAttribute('href', nextHref);
            }
          }
          continue;
        }
        if (op.type === 'insert_html' && typeof op.value === 'string') {
          var insertTargets = op.selector ? document.querySelectorAll(op.selector) : [];
          if (!insertTargets || insertTargets.length === 0) {
            var fallbackTarget = document.querySelector('main, article, #main, .content, body') || document.body;
            insertTargets = fallbackTarget ? [fallbackTarget] : [];
          }
          var pos = op.position || 'beforeend';
          for (var k = 0; k < insertTargets.length; k++) {
            insertTargets[k].insertAdjacentHTML(pos, op.value);
          }
          continue;
        }
        if (!op.selector) continue;
        var els = document.querySelectorAll(op.selector);
        if ((!els || els.length === 0) && op.targetText && (op.type === 'set_text' || op.type === 'set_html')) {
          replaceTextInRoot(document.body, op.targetText, op.value || '');
          continue;
        }
        for (var j = 0; j < els.length; j++) {
          var el = els[j];
          if (op.type === 'set_text') {
            el.textContent = op.value == null ? '' : String(op.value);
          } else if (op.type === 'set_html') {
            el.innerHTML = op.value == null ? '' : String(op.value);
          } else if (op.type === 'set_style' && op.styleProp) {
            el.style[op.styleProp] = op.value == null ? '' : String(op.value);
          } else if (op.type === 'set_attr' && op.attr) {
            var safeAttr = String(op.attr).trim();
            if (safeAttr && !/^on/i.test(safeAttr)) {
              if (op.value === null || op.value === undefined) {
                el.removeAttribute(safeAttr);
              } else {
                el.setAttribute(safeAttr, String(op.value));
              }
            }
          } else if (op.type === 'remove_element') {
            if (el.parentNode) el.parentNode.removeChild(el);
          }
        }
      } catch (e) {}
    }
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', applyAll);
  } else {
    applyAll();
  }
})();
</script>`;
    if (/<\/body>/i.test(html)) {
      html = html.replace(/<\/body>/i, `${patchScript}\n</body>`);
    } else {
      html = `${html}\n${patchScript}`;
    }
  }

  return { html, appliedCount };
}
