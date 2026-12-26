export type WidgetPosition =
  | 'top-right'
  | 'top-left'
  | 'bottom-right'
  | 'bottom-left'
  | 'top-banner'
  | 'side-panel'
  | 'center-float';

export interface DynamicWidget {
  id: string;
  title: string;
  html: string;
  css: string;
  js: string;
  position: WidgetPosition;
  widthPx: number;
  heightPx: number;
  minimized: boolean;
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface DynamicWidgetCommand {
  action: 'create_or_update' | 'remove' | 'clear_all' | 'minimize' | 'restore' | 'move';
  id?: string;
  title?: string;
  html?: string;
  css?: string;
  js?: string;
  position?: WidgetPosition;
  widthPx?: number;
  heightPx?: number;
}

export const WIDGET_POSITION_LABELS: Record<WidgetPosition, string> = {
  'top-right': 'أعلى اليمين',
  'top-left': 'أعلى اليسار',
  'bottom-right': 'أسفل اليمين',
  'bottom-left': 'أسفل اليسار',
  'top-banner': 'شريط علوي',
  'side-panel': 'لوحة جانبية',
  'center-float': 'نافذة وسطية عائمة',
};

const VALID_POSITIONS = new Set<WidgetPosition>(Object.keys(WIDGET_POSITION_LABELS) as WidgetPosition[]);
const STORAGE_KEY = 'nawa-dynamic-widgets-v1';
const MAX_WIDGETS = 24;
const MAX_CODE_LEN = 64_000;

function makeWidgetId(raw?: string): string {
  const clean = (raw || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
  return clean || `wdg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export function clampWidgetDimension(val: unknown, min: number, max: number, fallback: number): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

export function normalizeWidgetPosition(raw: unknown): WidgetPosition {
  if (typeof raw === 'string' && VALID_POSITIONS.has(raw as WidgetPosition)) {
    return raw as WidgetPosition;
  }
  return 'bottom-left';
}

export function applyDynamicWidgetCommand(
  current: DynamicWidget[],
  cmd: DynamicWidgetCommand
): DynamicWidget[] {
  const now = Date.now();
  switch (cmd.action) {
    case 'create_or_update': {
      const id = makeWidgetId(cmd.id || cmd.title);
      const existingIdx = current.findIndex((w) => w.id === id);
      const nextItem: DynamicWidget = {
        id,
        title: (cmd.title || (existingIdx >= 0 ? current[existingIdx].title : 'أداة مخصصة'))
          .trim()
          .slice(0, 80),
        html: typeof cmd.html === 'string' ? cmd.html.slice(0, MAX_CODE_LEN) : existingIdx >= 0 ? current[existingIdx].html : '',
        css: typeof cmd.css === 'string' ? cmd.css.slice(0, MAX_CODE_LEN) : existingIdx >= 0 ? current[existingIdx].css : '',
        js: typeof cmd.js === 'string' ? cmd.js.slice(0, MAX_CODE_LEN) : existingIdx >= 0 ? current[existingIdx].js : '',
        position: cmd.position
          ? normalizeWidgetPosition(cmd.position)
          : existingIdx >= 0
          ? current[existingIdx].position
          : 'bottom-left',
        widthPx: clampWidgetDimension(cmd.widthPx, 160, 720, existingIdx >= 0 ? current[existingIdx].widthPx : 300),
        heightPx: clampWidgetDimension(cmd.heightPx, 64, 620, existingIdx >= 0 ? current[existingIdx].heightPx : 210),
        minimized: false,
        pinned: true,
        createdAt: existingIdx >= 0 ? current[existingIdx].createdAt : now,
        updatedAt: now,
      };
      if (existingIdx >= 0) {
        const copy = [...current];
        copy[existingIdx] = nextItem;
        return copy;
      }
      return [nextItem, ...current].slice(0, MAX_WIDGETS);
    }
    case 'remove':
      if (!cmd.id) return current;
      return current.filter((w) => w.id !== cmd.id && w.title !== cmd.id);
    case 'clear_all':
      return [];
    case 'minimize':
      return current.map((w) =>
        w.id === cmd.id || w.title === cmd.id ? { ...w, minimized: true, updatedAt: now } : w
      );
    case 'restore':
      return current.map((w) =>
        w.id === cmd.id || w.title === cmd.id ? { ...w, minimized: false, updatedAt: now } : w
      );
    case 'move':
      if (!cmd.position) return current;
      return current.map((w) =>
        w.id === cmd.id || w.title === cmd.id
          ? {
              ...w,
              position: normalizeWidgetPosition(cmd.position),
              widthPx: cmd.widthPx ? clampWidgetDimension(cmd.widthPx, 160, 720, w.widthPx) : w.widthPx,
              heightPx: cmd.heightPx ? clampWidgetDimension(cmd.heightPx, 64, 620, w.heightPx) : w.heightPx,
              updatedAt: now,
            }
          : w
      );
  }
  return current;
}

/**
 * Builds an isolated HTML document rendered inside <iframe sandbox="allow-scripts">
 * (no allow-same-origin, so widgets cannot access parent cookies, localStorage, or API keys).
 * Includes a safe nawaBridge helper for benign interactions (notify, sendChat, close).
 */
export function buildSandboxedWidgetSrcDoc(widget: DynamicWidget, isDark: boolean): string {
  const bg = isDark ? '#0f172a' : '#ffffff';
  const fg = isDark ? '#f1f5f9' : '#0f172a';
  const border = isDark ? '#334155' : '#cbd5e1';
  const safeId = JSON.stringify(widget.id);

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<style>
  *, *::before, *::after { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 8px;
    background: ${bg};
    color: ${fg};
    font-family: 'IBM Plex Sans Arabic', system-ui, -apple-system, sans-serif;
    font-size: 13px;
    line-height: 1.5;
    overflow-x: hidden;
  }
  button {
    font-family: inherit;
    cursor: pointer;
    border: 1px solid ${border};
    border-radius: 8px;
    padding: 6px 10px;
    background: #0f766e;
    color: #fff;
    font-weight: 600;
    transition: opacity 0.15s ease;
  }
  button:hover { opacity: 0.9; }
  input, select, textarea {
    font-family: inherit;
    border: 1px solid ${border};
    border-radius: 8px;
    padding: 5px 8px;
    background: ${bg};
    color: ${fg};
  }
  ${widget.css}
</style>
</head>
<body>
${widget.html}
<script>
(function(){
  const WIDGET_ID = ${safeId};
  window.nawaWidget = {
    id: WIDGET_ID,
    notify: function(message, title) {
      window.parent.postMessage({ source: 'nawa-widget', id: WIDGET_ID, type: 'notify', message: String(message || ''), title: title ? String(title) : undefined }, '*');
    },
    sendChat: function(text) {
      window.parent.postMessage({ source: 'nawa-widget', id: WIDGET_ID, type: 'send_chat', text: String(text || '') }, '*');
    },
    close: function() {
      window.parent.postMessage({ source: 'nawa-widget', id: WIDGET_ID, type: 'close' }, '*');
    },
    resize: function(heightPx) {
      window.parent.postMessage({ source: 'nawa-widget', id: WIDGET_ID, type: 'resize', heightPx: Number(heightPx) || 200 }, '*');
    }
  };
  try {
    ${widget.js}
  } catch (err) {
    var box = document.createElement('div');
    box.style.cssText = 'margin-top:8px;padding:6px;border-radius:6px;background:#7f1d1d;color:#fecaca;font-size:11px;';
    box.textContent = 'خطأ في سكربت الأداة: ' + (err && err.message ? err.message : String(err));
    document.body.appendChild(box);
  }
})();
</script>
</body>
</html>`;
}

export function formatWidgetsContextForModel(widgets: DynamicWidget[]): string {
  if (widgets.length === 0) return 'لا توجد أدوات ديناميكية مثبتة حالياً.';
  const lines = ['### الأدوات الديناميكية المثبتة على الشاشة حالياً:'];
  for (const w of widgets) {
    lines.push(`- [${w.id}] ${w.title} (${WIDGET_POSITION_LABELS[w.position]} · ${w.widthPx}×${w.heightPx}px · ${w.minimized ? 'مصغّرة' : 'ظاهرة'})`);
  }
  return lines.join('\n');
}

export function loadDynamicWidgets(): DynamicWidget[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(0, MAX_WIDGETS) as DynamicWidget[];
  } catch {
    return [];
  }
}

export function saveDynamicWidgets(widgets: DynamicWidget[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(widgets.slice(0, MAX_WIDGETS)));
  } catch {
    /* ignore storage quota */
  }
}
