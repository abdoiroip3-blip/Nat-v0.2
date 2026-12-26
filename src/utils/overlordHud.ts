export type EvolutionPatchKind = 'css' | 'widget_script' | 'dom_rule' | 'termux_script';

export interface EvolutionPatch {
  id: string;
  title: string;
  description: string;
  kind: EvolutionPatchKind;
  code: string;
  css?: string;
  html?: string;
  enabled: boolean;
  version: number;
  previousCode?: string;
  previousCss?: string;
  previousHtml?: string;
  createdAt: number;
  updatedAt: number;
  author: 'nawa' | 'user';
}

export interface OverlordHudState {
  patches: EvolutionPatch[];
  autoEvolveEnabled: boolean;
  history: Array<{ id: string; timestamp: number; action: string; summary: string }>;
}

const STORAGE_KEY = 'nawa-overlord-hud-v1';
const MAX_PATCHES = 24;
const MAX_HISTORY = 40;

export function createDefaultOverlordState(): OverlordHudState {
  return {
    patches: [],
    autoEvolveEnabled: true,
    history: [],
  };
}

/**
 * Strips dangerous CSS constructs (@import, expression, javascript URLs) while
 * keeping full styling power (variables, animations, layout, shadows, themes).
 */
export function sanitizeOverlordCss(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  let css = raw.slice(0, 16000);
  css = css
    .replace(/@import\b[^;]*;?/gi, '')
    .replace(/expression\s*\([^)]*\)/gi, '')
    .replace(/javascript\s*:/gi, '')
    .replace(/vbscript\s*:/gi, '')
    .replace(/behavior\s*:[^;]*(;|$)/gi, '')
    .replace(/-moz-binding\s*:[^;]*(;|$)/gi, '')
    .replace(/<\/style/gi, '');
  return css.trim();
}

export interface OverlordCommandInput {
  action:
    | 'create_or_update'
    | 'toggle_patch'
    | 'rollback_patch'
    | 'delete_patch'
    | 'clear_all'
    | 'set_auto_evolve'
    | 'open_hud';
  id?: string;
  title?: string;
  description?: string;
  kind?: EvolutionPatchKind;
  code?: string;
  css?: string;
  html?: string;
  position?: string;
  enabled?: boolean;
  autoEvolveEnabled?: boolean;
  author?: 'nawa' | 'user';
}

export function applyOverlordCommand(
  prev: OverlordHudState,
  cmd: OverlordCommandInput
): { state: OverlordHudState; summary: string; patch?: EvolutionPatch } {
  const now = Date.now();
  const next: OverlordHudState = {
    patches: prev.patches.map((p) => ({ ...p })),
    autoEvolveEnabled: prev.autoEvolveEnabled,
    history: [...prev.history],
  };

  const pushHist = (action: string, summary: string) => {
    next.history = [
      { id: `ovh_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`, timestamp: now, action, summary },
      ...next.history,
    ].slice(0, MAX_HISTORY);
  };

  switch (cmd.action) {
    case 'set_auto_evolve': {
      next.autoEvolveEnabled = Boolean(cmd.autoEvolveEnabled);
      const summary = next.autoEvolveEnabled
        ? 'تفعيل التطوير الذاتي المباشر للواجهة'
        : 'إيقاف التطوير الذاتي المباشر مؤقتاً';
      pushHist(cmd.action, summary);
      return { state: next, summary };
    }
    case 'create_or_update': {
      const kind: EvolutionPatchKind =
        cmd.kind === 'widget_script' || cmd.kind === 'dom_rule' || cmd.kind === 'termux_script'
          ? cmd.kind
          : 'css';
      const cleanCss = kind === 'css' ? sanitizeOverlordCss(cmd.code || cmd.css || '') : sanitizeOverlordCss(cmd.css || '');
      const cleanCode = typeof cmd.code === 'string' ? cmd.code.slice(0, 20000) : '';
      const cleanHtml = typeof cmd.html === 'string' ? cmd.html.slice(0, 12000) : undefined;
      const safeId =
        typeof cmd.id === 'string' && cmd.id.trim()
          ? cmd.id.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48)
          : `evo_${now.toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
      const title = (cmd.title || 'تطوير واجهة جديد').trim().slice(0, 80);
      const description = (cmd.description || 'تعديل ديناميكي أُضيف من نواة').trim().slice(0, 200);
      const existingIdx = next.patches.findIndex((p) => p.id === safeId);

      if (existingIdx >= 0) {
        const old = next.patches[existingIdx];
        const updated: EvolutionPatch = {
          ...old,
          title: cmd.title ? title : old.title,
          description: cmd.description ? description : old.description,
          kind,
          code: kind === 'css' ? cleanCss : cleanCode || old.code,
          css: cleanCss || old.css,
          html: cleanHtml !== undefined ? cleanHtml : old.html,
          enabled: cmd.enabled !== undefined ? Boolean(cmd.enabled) : true,
          version: old.version + 1,
          previousCode: old.code,
          previousCss: old.css,
          previousHtml: old.html,
          updatedAt: now,
          author: cmd.author || 'nawa',
        };
        next.patches[existingIdx] = updated;
        const summary = `تحديث "${updated.title}" إلى الإصدار v${updated.version}`;
        pushHist('update', summary);
        return { state: next, summary, patch: updated };
      }

      const created: EvolutionPatch = {
        id: safeId,
        title,
        description,
        kind,
        code: kind === 'css' ? cleanCss : cleanCode,
        css: cleanCss || undefined,
        html: cleanHtml,
        enabled: cmd.enabled !== false,
        version: 1,
        createdAt: now,
        updatedAt: now,
        author: cmd.author || 'nawa',
      };
      next.patches = [created, ...next.patches].slice(0, MAX_PATCHES);
      const summary = `إضافة تطوير "${created.title}" (${kind}) وتفعيله فوراً`;
      pushHist('create', summary);
      return { state: next, summary, patch: created };
    }
    case 'toggle_patch': {
      const target = next.patches.find((p) => p.id === cmd.id);
      if (!target) return { state: next, summary: 'التطوير غير موجود' };
      target.enabled = cmd.enabled !== undefined ? Boolean(cmd.enabled) : !target.enabled;
      target.updatedAt = now;
      const summary = `${target.enabled ? 'تفعيل' : 'تعطيل'} "${target.title}"`;
      pushHist('toggle', summary);
      return { state: next, summary, patch: target };
    }
    case 'rollback_patch': {
      const target = next.patches.find((p) => p.id === cmd.id);
      if (!target || target.previousCode === undefined) {
        return { state: next, summary: 'لا توجد نسخة سابقة للاسترجاع' };
      }
      const curCode = target.code;
      const curCss = target.css;
      const curHtml = target.html;
      target.code = target.previousCode;
      target.css = target.previousCss;
      target.html = target.previousHtml;
      target.previousCode = curCode;
      target.previousCss = curCss;
      target.previousHtml = curHtml;
      target.version = Math.max(1, target.version - 1);
      target.updatedAt = now;
      const summary = `استرجاع الإصدار السابق من "${target.title}"`;
      pushHist('rollback', summary);
      return { state: next, summary, patch: target };
    }
    case 'delete_patch': {
      const target = next.patches.find((p) => p.id === cmd.id);
      next.patches = next.patches.filter((p) => p.id !== cmd.id);
      const summary = target ? `حذف التطوير "${target.title}"` : 'حذف تطوير';
      pushHist('delete', summary);
      return { state: next, summary };
    }
    case 'clear_all': {
      next.patches = [];
      const summary = 'مسح جميع التطويرات والسكربتات الحية';
      pushHist('clear_all', summary);
      return { state: next, summary };
    }
    default:
      return { state: next, summary: 'أمر غير معروف' };
  }
}

export function buildCombinedOverlordCss(state: OverlordHudState): string {
  return state.patches
    .filter((p) => p.enabled && p.kind === 'css' && p.code.trim())
    .map((p) => `/* ${p.id}: ${p.title.replace(/\*\//g, '')} */\n${sanitizeOverlordCss(p.code)}`)
    .join('\n\n');
}

export function formatOverlordContextForModel(state: OverlordHudState): string {
  if (state.patches.length === 0) {
    return `لوحة التطوير الذاتي (Overlord HUD): لا توجد تعديلات كود حية مفعّلة حالياً. التطوير التلقائي: ${state.autoEvolveEnabled ? 'مفعّل' : 'موقوف'}.`;
  }
  const active = state.patches.filter((p) => p.enabled);
  const lines = [
    `لوحة التطوير الذاتي (Overlord HUD): ${active.length} تطوير مفعّل من أصل ${state.patches.length}:`,
    ...state.patches.slice(0, 8).map(
      (p) => `- [${p.enabled ? 'مفعّل' : 'معطّل'}] ${p.title} (${p.kind}, id=${p.id}, v${p.version})`
    ),
  ];
  return lines.join('\n');
}

export function loadOverlordState(): OverlordHudState {
  if (typeof window === 'undefined') return createDefaultOverlordState();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultOverlordState();
    const parsed = JSON.parse(raw) as Partial<OverlordHudState>;
    return {
      patches: Array.isArray(parsed.patches) ? parsed.patches.slice(0, MAX_PATCHES) : [],
      autoEvolveEnabled: parsed.autoEvolveEnabled !== false,
      history: Array.isArray(parsed.history) ? parsed.history.slice(0, MAX_HISTORY) : [],
    };
  } catch {
    return createDefaultOverlordState();
  }
}

export function saveOverlordState(state: OverlordHudState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota errors
  }
}
