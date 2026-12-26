import JSZip from 'jszip';
import { buildDocxArchiveBlob } from './docxBuilder.ts';
import {
  buildPdfBytesFromJpegPages,
  buildPlainTextFallbackPdfBytes,
  dataUrlToBytes,
  type PdfJpegPage,
} from './pdfBuilder.ts';

export type ScriptFormatCategory = 'script' | 'data' | 'document';

export interface GeneratedFileItem {
  id: string;
  title: string;
  filename: string;
  format: string;
  content: string;
}

export interface ScriptFormatDefinition {
  id: string;
  ext: string;
  label: string;
  category: ScriptFormatCategory;
  mimeType: string;
}

export const SCRIPT_FORMAT_CATALOG: ScriptFormatDefinition[] = [
  // Scripts & Programming Languages
  { id: 'py', ext: 'py', label: 'Python (.py)', category: 'script', mimeType: 'text/x-python;charset=utf-8' },
  { id: 'js', ext: 'js', label: 'JavaScript (.js)', category: 'script', mimeType: 'text/javascript;charset=utf-8' },
  { id: 'ts', ext: 'ts', label: 'TypeScript (.ts)', category: 'script', mimeType: 'application/typescript;charset=utf-8' },
  { id: 'tsx', ext: 'tsx', label: 'React TSX (.tsx)', category: 'script', mimeType: 'text/tsx;charset=utf-8' },
  { id: 'sh', ext: 'sh', label: 'Bash / Shell (.sh)', category: 'script', mimeType: 'application/x-sh;charset=utf-8' },
  { id: 'ps1', ext: 'ps1', label: 'PowerShell (.ps1)', category: 'script', mimeType: 'text/plain;charset=utf-8' },
  { id: 'sql', ext: 'sql', label: 'SQL (.sql)', category: 'script', mimeType: 'application/sql;charset=utf-8' },
  { id: 'html', ext: 'html', label: 'HTML (.html)', category: 'script', mimeType: 'text/html;charset=utf-8' },
  { id: 'css', ext: 'css', label: 'CSS (.css)', category: 'script', mimeType: 'text/css;charset=utf-8' },
  { id: 'php', ext: 'php', label: 'PHP (.php)', category: 'script', mimeType: 'application/x-httpd-php;charset=utf-8' },
  { id: 'cpp', ext: 'cpp', label: 'C++ (.cpp)', category: 'script', mimeType: 'text/x-c++src;charset=utf-8' },
  { id: 'lua', ext: 'lua', label: 'Lua (.lua)', category: 'script', mimeType: 'text/x-lua;charset=utf-8' },

  // Structured Data & Subtitles
  { id: 'json', ext: 'json', label: 'JSON (.json)', category: 'data', mimeType: 'application/json;charset=utf-8' },
  { id: 'yaml', ext: 'yaml', label: 'YAML (.yaml)', category: 'data', mimeType: 'application/yaml;charset=utf-8' },
  { id: 'xml', ext: 'xml', label: 'XML (.xml)', category: 'data', mimeType: 'application/xml;charset=utf-8' },
  { id: 'csv', ext: 'csv', label: 'CSV (.csv)', category: 'data', mimeType: 'text/csv;charset=utf-8' },
  { id: 'tsv', ext: 'tsv', label: 'TSV (.tsv)', category: 'data', mimeType: 'text/tab-separated-values;charset=utf-8' },
  { id: 'srt', ext: 'srt', label: 'ترجمة SRT (.srt)', category: 'data', mimeType: 'application/x-subrip;charset=utf-8' },
  { id: 'vtt', ext: 'vtt', label: 'ترجمة WebVTT (.vtt)', category: 'data', mimeType: 'text/vtt;charset=utf-8' },

  // Rich Documents & Archives
  { id: 'md', ext: 'md', label: 'Markdown (.md)', category: 'document', mimeType: 'text/markdown;charset=utf-8' },
  { id: 'txt', ext: 'txt', label: 'نص عادي (.txt)', category: 'document', mimeType: 'text/plain;charset=utf-8' },
  { id: 'rtf', ext: 'rtf', label: 'مستند RTF (.rtf)', category: 'document', mimeType: 'application/rtf;charset=utf-8' },
  { id: 'docx', ext: 'docx', label: 'مستند Word (.docx)', category: 'document', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
  { id: 'pdf', ext: 'pdf', label: 'مستند PDF (.pdf)', category: 'document', mimeType: 'application/pdf' },
  { id: 'zip', ext: 'zip', label: 'أرشيف ZIP (.zip)', category: 'document', mimeType: 'application/zip' },
];

const EXTENSION_ALIASES: Record<string, string> = {
  python: 'py',
  javascript: 'js',
  typescript: 'ts',
  bash: 'sh',
  shell: 'sh',
  zsh: 'sh',
  powershell: 'ps1',
  markdown: 'md',
  text: 'txt',
  plain: 'txt',
  word: 'docx',
  yml: 'yaml',
  'c++': 'cpp',
};

export function normalizeFileExtension(rawFormat: string): string {
  const cleaned = rawFormat.trim().replace(/^\./, '').toLowerCase();
  if (!cleaned) return 'txt';
  const aliased = EXTENSION_ALIASES[cleaned] ?? cleaned;
  return aliased.replace(/[^a-z0-9]/g, '') || 'txt';
}

export function buildMimeTypeForFormat(format: string): string {
  const ext = normalizeFileExtension(format);
  const found = SCRIPT_FORMAT_CATALOG.find((item) => item.ext === ext);
  return found?.mimeType ?? 'text/plain;charset=utf-8';
}

export function sanitizeBaseFilename(rawName: string): string {
  const withoutExt = rawName.trim().replace(/\.[a-zA-Z0-9]{1,8}$/, '');
  const cleaned = withoutExt
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, '-')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[-_]+|[-_]+$/g, '');
  return cleaned.slice(0, 64) || 'nawa_script';
}

export function ensureFilenameWithExtension(baseOrFilename: string, targetFormat: string): string {
  const ext = normalizeFileExtension(targetFormat);
  const base = sanitizeBaseFilename(baseOrFilename);
  return `${base}.${ext}`;
}

export function escapeRtfText(text: string): string {
  let out = '';
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    if (ch === '\\' || ch === '{' || ch === '}') {
      out += `\\${ch}`;
    } else if (ch === '\n') {
      out += '\\par\n';
    } else if (ch === '\r') {
      continue;
    } else if (ch === '\t') {
      out += '\\tab ';
    } else if (code >= 32 && code <= 126) {
      out += ch;
    } else {
      const signed = code > 32767 ? code - 65536 : code;
      out += `\\u${signed}?`;
    }
  }
  return `{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Tahoma;}}\\fs24\\rtlpar\n${out}\n}`;
}

function escapeHtmlBasic(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function wrapContentAsHtmlDocument(title: string, content: string): string {
  const trimmed = content.trim();
  if (/<!doctype html/i.test(trimmed) || /<html[\s>]/i.test(trimmed)) {
    return content;
  }
  const hasArabic = /[\u0600-\u06FF]/.test(content);
  return `<!doctype html>
<html lang="${hasArabic ? 'ar' : 'en'}" dir="${hasArabic ? 'rtl' : 'ltr'}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtmlBasic(title)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; line-height: 1.7; max-width: 820px; margin: 40px auto; padding: 0 20px; color: #0f172a; background: #ffffff; }
    pre { white-space: pre-wrap; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; padding: 18px; font-size: 14px; }
  </style>
</head>
<body>
  <h1>${escapeHtmlBasic(title)}</h1>
  <pre>${escapeHtmlBasic(content)}</pre>
</body>
</html>`;
}

export function formatAsCsvWithBom(content: string): string {
  const trimmed = content.trim();
  const lines = trimmed.split(/\r?\n/);
  const alreadyCsv = lines.length > 0 && lines.every((l) => l.includes(',') || l.includes(';'));
  const body = alreadyCsv
    ? trimmed
    : ['Line,Content', ...lines.map((line, idx) => `${idx + 1},"${line.replace(/"/g, '""')}"`)].join('\n');
  return `\uFEFF${body}`;
}

function isArabicText(str: string): boolean {
  return /[\u0600-\u06FF]/.test(str);
}

async function buildDocxBlob(title: string, content: string): Promise<Blob> {
  return buildDocxArchiveBlob(title, content);
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const wrapped: string[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    if (!rawLine) {
      wrapped.push('');
      continue;
    }
    const words = rawLine.split(' ');
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        if (current) wrapped.push(current);
        if (ctx.measureText(word).width <= maxWidth) {
          current = word;
        } else {
          // Break ultra-long token
          let chunk = '';
          for (const ch of word) {
            if (ctx.measureText(chunk + ch).width > maxWidth && chunk) {
              wrapped.push(chunk);
              chunk = ch;
            } else {
              chunk += ch;
            }
          }
          current = chunk;
        }
      }
    }
    if (current) wrapped.push(current);
  }
  return wrapped;
}

async function buildPdfBlob(title: string, content: string): Promise<Blob> {
  // Render via high-DPI HTML Canvas so Arabic RTL glyphs and code render crisply without garbled encoding
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const pageWidthPx = 1190;
      const pageHeightPx = 1684;
      const marginPx = 90;
      const lineHeightPx = 38;
      const contentWidthPx = pageWidthPx - marginPx * 2;
      const rtl = isArabicText(content) || isArabicText(title);

      canvas.width = pageWidthPx;
      canvas.height = pageHeightPx;
      ctx.font = '24px "Segoe UI", Tahoma, Arial, sans-serif';
      const lines = wrapCanvasText(ctx, content, contentWidthPx);
      const maxLinesFirstPage = Math.floor((pageHeightPx - marginPx * 2 - 90) / lineHeightPx);
      const maxLinesPerPage = Math.floor((pageHeightPx - marginPx * 2) / lineHeightPx);

      const pages: string[][] = [];
      pages.push(lines.slice(0, maxLinesFirstPage));
      let offset = maxLinesFirstPage;
      while (offset < lines.length) {
        pages.push(lines.slice(offset, offset + maxLinesPerPage));
        offset += maxLinesPerPage;
      }

      const renderedPages: PdfJpegPage[] = pages.map((pageLines, pageIndex) => {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, pageWidthPx, pageHeightPx);

        let y = marginPx;
        if (pageIndex === 0 && title) {
          ctx.fillStyle = '#0f766e';
          ctx.font = 'bold 34px "Segoe UI", Tahoma, Arial, sans-serif';
          ctx.direction = rtl ? 'rtl' : 'ltr';
          ctx.textAlign = rtl ? 'right' : 'left';
          ctx.fillText(title, rtl ? pageWidthPx - marginPx : marginPx, y + 10);
          y += 70;
          ctx.strokeStyle = '#cbd5e1';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(marginPx, y - 24);
          ctx.lineTo(pageWidthPx - marginPx, y - 24);
          ctx.stroke();
        }

        ctx.fillStyle = '#0f172a';
        ctx.font = '24px "Segoe UI", Tahoma, Arial, sans-serif';
        ctx.direction = rtl ? 'rtl' : 'ltr';
        ctx.textAlign = rtl ? 'right' : 'left';

        for (const line of pageLines) {
          ctx.fillText(line, rtl ? pageWidthPx - marginPx : marginPx, y);
          y += lineHeightPx;
        }

        const jpegDataUrl = canvas.toDataURL('image/jpeg', 0.92);
        return {
          jpegBytes: dataUrlToBytes(jpegDataUrl),
          pixelWidth: pageWidthPx,
          pixelHeight: pageHeightPx,
        };
      });

      const pdfBytes = buildPdfBytesFromJpegPages(renderedPages);
      const copy = new Uint8Array(pdfBytes.byteLength);
      copy.set(pdfBytes);
      return new Blob([copy.buffer], { type: 'application/pdf' });
    }
  }

  // Non-DOM Node fallback for unit tests
  const fallbackBytes = buildPlainTextFallbackPdfBytes(content.slice(0, 1500));
  const copy = new Uint8Array(fallbackBytes.byteLength);
  copy.set(fallbackBytes);
  return new Blob([copy.buffer], { type: 'application/pdf' });
}

export async function convertContentToFormatBlob(
  content: string,
  baseFilename: string,
  targetFormat: string,
  sourceExtHint = 'txt'
): Promise<{ blob: Blob; filename: string; mimeType: string }> {
  const ext = normalizeFileExtension(targetFormat);
  const filename = ensureFilenameWithExtension(baseFilename, ext);
  const mimeType = buildMimeTypeForFormat(ext);
  const title = sanitizeBaseFilename(baseFilename).replace(/_/g, ' ');

  if (ext === 'docx') {
    const blob = await buildDocxBlob(title, content);
    return { blob, filename, mimeType };
  }

  if (ext === 'pdf') {
    const blob = await buildPdfBlob(title, content);
    return { blob, filename, mimeType };
  }

  if (ext === 'zip') {
    const zip = new JSZip();
    const innerExt =
      normalizeFileExtension(sourceExtHint) === 'zip'
        ? 'txt'
        : normalizeFileExtension(sourceExtHint);
    const innerName = ensureFilenameWithExtension(baseFilename, innerExt);
    zip.file(innerName, content);
    zip.file(
      'README.txt',
      `تم الإنشاء بواسطة نواة\nالملف المضمن: ${innerName}\nالتاريخ: ${new Date().toISOString()}\n`
    );
    const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
    return { blob, filename, mimeType };
  }

  let outputText = content;
  if (ext === 'rtf') {
    outputText = escapeRtfText(content);
  } else if (ext === 'html') {
    outputText = wrapContentAsHtmlDocument(title, content);
  } else if (ext === 'csv') {
    outputText = formatAsCsvWithBom(content);
  } else if (ext === 'json') {
    try {
      JSON.parse(content);
      outputText = content;
    } catch {
      outputText = JSON.stringify({ title, content }, null, 2);
    }
  } else if (ext === 'xml') {
    const trimmed = content.trim();
    if (!trimmed.startsWith('<')) {
      outputText = `<?xml version="1.0" encoding="UTF-8"?>\n<document title="${escapeHtmlBasic(title)}">\n  <body>${escapeHtmlBasic(content)}</body>\n</document>\n`;
    }
  }

  const blob = new Blob([outputText], { type: mimeType });
  return { blob, filename, mimeType };
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function buildLocalScriptFromTemplate(
  rawPrompt: string,
  targetFormat: string
): { title: string; filename: string; format: string; content: string } {
  const ext = normalizeFileExtension(targetFormat);
  const prompt = rawPrompt.trim() || 'مشروع جديد';
  const baseName = sanitizeBaseFilename(prompt.split(/\s+/).slice(0, 4).join('_'));
  const filename = ensureFilenameWithExtension(baseName, ext);

  const templates: Record<string, string> = {
    py: `# -*- coding: utf-8 -*-\n"""${prompt}"""\n\ndef main():\n    print("تم التشغيل بنجاح: ${prompt.replace(/"/g, '\\"')}")\n\nif __name__ == "__main__":\n    main()\n`,
    js: `// ${prompt}\nexport function runTask(input = "${prompt.replace(/"/g, '\\"')}") {\n  console.log("جاهز للتنفيذ:", input);\n  return { ok: true, topic: input };\n}\n\nrunTask();\n`,
    ts: `// ${prompt}\nexport interface TaskResult {\n  ok: boolean;\n  topic: string;\n}\n\nexport function runTask(topic: string = "${prompt.replace(/"/g, '\\"')}"): TaskResult {\n  return { ok: true, topic };\n}\n`,
    sh: `#!/usr/bin/env bash\nset -euo pipefail\n# ${prompt}\necho "تنفيذ المهمة: ${prompt.replace(/"/g, '\\"')}"\n`,
    ps1: `# ${prompt}\nWrite-Output "تنفيذ المهمة: ${prompt.replace(/"/g, "'")}"\n`,
    sql: `-- ${prompt}\nCREATE TABLE IF NOT EXISTS items (\n  id INTEGER PRIMARY KEY,\n  title TEXT NOT NULL,\n  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP\n);\n\nINSERT INTO items (title) VALUES ('${prompt.replace(/'/g, "''")}');\n`,
    html: wrapContentAsHtmlDocument(prompt, `محتوى تم إنشاؤه لطلبك:\n${prompt}`),
    css: `/* ${prompt} */\n:root {\n  --primary: #0f766e;\n  --bg: #f8fafc;\n}\nbody {\n  font-family: system-ui, sans-serif;\n  background: var(--bg);\n}\n`,
    json: JSON.stringify({ title: prompt, createdBy: 'نواة', items: [{ step: 1, note: prompt }] }, null, 2),
    yaml: `title: "${prompt.replace(/"/g, '\\"')}"\ncreated_by: "نواة"\nsteps:\n  - id: 1\n    description: "${prompt.replace(/"/g, '\\"')}"\n`,
    xml: `<?xml version="1.0" encoding="UTF-8"?>\n<project>\n  <title>${escapeHtmlBasic(prompt)}</title>\n</project>\n`,
    csv: `الرقم,العنوان,الملاحظة\n1,"${prompt.replace(/"/g, '""')}","تم الإنشاء محلياً"\n`,
    srt: `1\n00:00:00,000 --> 00:00:04,000\n${prompt}\n\n2\n00:00:04,500 --> 00:00:08,000\nتم التجهيز عبر مكتبة نواة للسكربتات\n`,
    vtt: `WEBVTT\n\n00:00:00.000 --> 00:00:04.000\n${prompt}\n`,
    md: `# ${prompt}\n\nملخص منظّم أعدّته نواة:\n\n- الفكرة الرئيسية: ${prompt}\n- الحالة: جاهز للتعديل والتصدير لأي صيغة.\n`,
  };

  const content =
    templates[ext] ??
    `${prompt}\n\nتم إعداد هذا النص عبر مكتبة نواة بصيغة (.${ext}).\n`;

  return {
    title: prompt,
    filename,
    format: ext,
    content,
  };
}
