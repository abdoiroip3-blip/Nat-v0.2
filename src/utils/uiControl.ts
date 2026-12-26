export type UiThemePreset =
  | 'light'
  | 'dark'
  | 'system'
  | 'custom';

export type UiDomTarget =
  | 'toolbar'
  | 'sidebar'
  | 'header_nav'
  | 'message_meta'
  | 'composer_hint'
  | 'attachments_bar'
  | 'challenge_tracker'
  | 'new_chat_btn'
  | 'brand_title';

export type UiDensity = 'compact' | 'normal' | 'spacious';
export type UiFontScale = 'small' | 'normal' | 'large';
export type SidebarPlacement = 'right' | 'left';
export type ToolbarPlacement = 'top' | 'bottom';

export interface UiColorOverrides {
  bg?: string;
  surface?: string;
  text?: string;
  accent?: string;
  border?: string;
  bubbleModel?: string;
  bubbleUser?: string;
}

export interface DomTextOverride {
  selector: string;
  text: string;
}

export interface DomStylePatch {
  id: string;
  selector: string;
  styles: Record<string, string>;
}

export interface UiWindowSizes {
  sidebarWidthPx?: number; // 200..440
  chatMaxWidthPx?: number; // 560..1400
  composerMinHeightPx?: number; // 40..180
}

export interface UiLayoutOrder {
  sidebarSide: SidebarPlacement;
  toolbarPosition: ToolbarPlacement;
  reverseComposerControls: boolean;
}

export interface MessageBubbleStyleConfig {
  modelRadiusPx?: number; // 0..40
  userRadiusPx?: number; // 0..40
  modelBgColor?: string;
  userBgColor?: string;
  modelLabel?: string;
  userLabel?: string;
  hideTimestamps: boolean;
  hideCopyButton: boolean;
  modelTextColor?: string;
  userTextColor?: string;
  modelBorderColor?: string;
  userBorderColor?: string;
  fontSizePx?: number; // 12..24
}

export interface UiElementBehavior {
  selector: string;
  draggable?: boolean;
  resizable?: boolean;
  offsetX?: number;
  offsetY?: number;
  widthPx?: number;
  heightPx?: number;
  rotateDeg?: number;
  scale?: number;
}

export interface UiControlState {
  themePreset: UiThemePreset;
  fontScale: UiFontScale;
  density: UiDensity;
  appFontSizePx?: number; // 12..24 free numeric control
  spacingPx?: number; // 4..28 free numeric control
  hiddenTargets: UiDomTarget[];
  hiddenSelectors: string[];
  colorOverrides: UiColorOverrides;
  textOverrides: DomTextOverride[];
  stylePatches: DomStylePatch[];
  elementBehaviors: UiElementBehavior[];
  windowSizes: UiWindowSizes;
  layoutOrder: UiLayoutOrder;
  messageStyle: MessageBubbleStyleConfig;
  customNotice: string | null;
  customBackground?: string | null;
  customCss?: string | null;
  updatedAt: number;
}

export interface UiDomCommand {
  action:
    | 'set_theme_preset'
    | 'set_colors'
    | 'hide_element'
    | 'show_element'
    | 'set_text'
    | 'set_style'
    | 'remove_style_patch'
    | 'set_behavior'
    | 'clear_behavior'
    | 'resize_window'
    | 'reorder_layout'
    | 'style_messages'
    | 'set_font_scale'
    | 'set_density'
    | 'set_app_font_size'
    | 'set_spacing'
    | 'show_notice'
    | 'clear_notice'
    | 'set_custom_background'
    | 'set_custom_css'
    | 'save_ui'
    | 'reset_ui';
  themePreset?: UiThemePreset;
  colors?: UiColorOverrides;
  target?: UiDomTarget;
  selector?: string;
  text?: string;
  styles?: Record<string, string>;
  patchId?: string;
  behavior?: Partial<UiElementBehavior>;
  windowSizes?: UiWindowSizes;
  layoutOrder?: Partial<UiLayoutOrder>;
  messageStyle?: Partial<MessageBubbleStyleConfig>;
  fontScale?: UiFontScale;
  density?: UiDensity;
  appFontSizePx?: number;
  spacingPx?: number;
  notice?: string;
  customBackground?: string;
  customCss?: string;
}

export const UI_THEME_LABELS: Record<UiThemePreset, string> = {
  light: 'فاتح',
  dark: 'داكن',
  system: 'حسب النظام',
  custom: 'تصميم حر مخصص',
};

export const UI_DOM_TARGET_LABELS: Record<UiDomTarget, string> = {
  toolbar: 'شريط الأدوات العلوي',
  sidebar: 'قائمة المحادثات الجانبية',
  header_nav: 'أزرار التنقل في الرأس',
  message_meta: 'بيانات الرسائل والوقت',
  composer_hint: 'تلميح مربع الكتابة',
  attachments_bar: 'أزرار إرفاق الوسائط',
  challenge_tracker: 'زر سجل التحديات',
  new_chat_btn: 'زر محادثة جديدة',
  brand_title: 'اسم التطبيق في الرأس',
};

const VALID_THEME_PRESETS = new Set<UiThemePreset>(Object.keys(UI_THEME_LABELS) as UiThemePreset[]);
const VALID_DOM_TARGETS = new Set<UiDomTarget>(Object.keys(UI_DOM_TARGET_LABELS) as UiDomTarget[]);

const DANGEROUS_CSS_VALUE_REGEX =
  /javascript:|vbscript:|expression\(|@import|behavior\s*:|-moz-binding|;|[{}<>]/i;

const UNSAFE_URL_FUNC_REGEX = /url\(\s*['"]?(?!data:image\/(?:png|jpeg|jpg|webp|gif);base64,)[^)]*\)/i;

const SAFE_COLOR_REGEX =
  /^(?:#[0-9a-f]{3,8}|(?:rgb|rgba|hsl|hsla|oklch|oklab|lab|lch|color-mix)\([^;{}<>]{1,120}\)|(?:linear|radial|conic|repeating-linear|repeating-radial)-gradient\([^;{}<>]{1,220}\)|[a-z]{3,24}|transparent|currentcolor)$/i;

const SAFE_STYLE_PROPS = new Set([
  'color',
  'caretColor',
  'accentColor',
  'background',
  'backgroundColor',
  'backgroundImage',
  'backgroundSize',
  'backgroundPosition',
  'backgroundRepeat',
  'backgroundAttachment',
  'border',
  'borderTop',
  'borderBottom',
  'borderLeft',
  'borderRight',
  'borderTopColor',
  'borderBottomColor',
  'borderLeftColor',
  'borderRightColor',
  'borderTopWidth',
  'borderBottomWidth',
  'borderLeftWidth',
  'borderRightWidth',
  'borderTopStyle',
  'borderBottomStyle',
  'borderLeftStyle',
  'borderRightStyle',
  'borderColor',
  'borderWidth',
  'borderStyle',
  'borderRadius',
  'borderTopLeftRadius',
  'borderTopRightRadius',
  'borderBottomLeftRadius',
  'borderBottomRightRadius',
  'clipPath',
  'shapeOutside',
  'aspectRatio',
  'outline',
  'outlineWidth',
  'outlineStyle',
  'outlineColor',
  'outlineOffset',
  'fontFamily',
  'fontSize',
  'fontWeight',
  'fontStyle',
  'fontVariant',
  'letterSpacing',
  'wordSpacing',
  'lineHeight',
  'textTransform',
  'textDecoration',
  'whiteSpace',
  'wordBreak',
  'textOverflow',
  'padding',
  'paddingTop',
  'paddingBottom',
  'paddingLeft',
  'paddingRight',
  'margin',
  'marginTop',
  'marginBottom',
  'marginLeft',
  'marginRight',
  'opacity',
  'width',
  'maxWidth',
  'minWidth',
  'height',
  'maxHeight',
  'minHeight',
  'boxSizing',
  'display',
  'position',
  'top',
  'bottom',
  'left',
  'right',
  'flex',
  'flexBasis',
  'flexGrow',
  'flexShrink',
  'alignSelf',
  'justifySelf',
  'flexDirection',
  'flexWrap',
  'justifyContent',
  'alignItems',
  'placeItems',
  'gridTemplateColumns',
  'gridColumn',
  'gridRow',
  'order',
  'textAlign',
  'verticalAlign',
  'float',
  'direction',
  'textShadow',
  'boxShadow',
  'filter',
  'backdropFilter',
  'mixBlendMode',
  'objectFit',
  'objectPosition',
  'gap',
  'transform',
  'transformOrigin',
  'translate',
  'rotate',
  'scale',
  'perspective',
  'transition',
  'animation',
  'overflow',
  'overflowX',
  'overflowY',
  'resize',
  'cursor',
  'userSelect',
  'touchAction',
  'pointerEvents',
  'zIndex',
]);

export function sanitizeSafeColor(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 260) return undefined;
  if (DANGEROUS_CSS_VALUE_REGEX.test(trimmed) || UNSAFE_URL_FUNC_REGEX.test(trimmed) || /url\(/i.test(trimmed)) {
    return undefined;
  }
  return SAFE_COLOR_REGEX.test(trimmed) ? trimmed : undefined;
}

export function sanitizeSafeBackground(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 480) return undefined;
  if (DANGEROUS_CSS_VALUE_REGEX.test(trimmed) || UNSAFE_URL_FUNC_REGEX.test(trimmed)) {
    return undefined;
  }
  return trimmed;
}

export function sanitizeCustomCss(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  let css = raw.trim();
  if (!css) return undefined;
  if (css.length > 16_000) css = css.slice(0, 16_000);
  // Strip dangerous CSS directives while allowing free-form layout/colors/gradients/keyframes
  css = css
    .replace(/@import\b[^;]*;?/gi, '')
    .replace(/expression\s*\([^)]*\)/gi, '')
    .replace(/javascript\s*:[^;"')]*/gi, '')
    .replace(/vbscript\s*:[^;"')]*/gi, '')
    .replace(/behavior\s*:[^;"]*;?/gi, '')
    .replace(/-moz-binding\s*:[^;"]*;?/gi, '')
    .replace(/<\/?style[^>]*>/gi, '')
    .replace(/url\(\s*['"]?(?!data:image\/(?:png|jpeg|jpg|webp|gif);base64,)[^)]*\)/gi, 'none');
  return css.trim() || undefined;
}

export function sanitizeCssSelector(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw.trim();
  if (!cleaned || cleaned.length > 180) return undefined;
  // Block dangerous or broken characters while allowing safe quoted attribute selectors like [data-nawa-el="composer-input"]
  if (/[{}<>;\\`]|javascript:|expression\(|@import/i.test(cleaned)) return undefined;
  // Allow common semantic selectors: tag, .class, #id, [attr="val"], ::placeholder, combinators
  if (!/^[a-zA-Z0-9_\-.\s#\[\]=:'"()*+~,^$|]+$/.test(cleaned)) return undefined;
  return cleaned;
}

function toCamelCssProp(prop: string): string {
  return prop.includes('-')
    ? prop.trim().replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase())
    : prop.trim();
}

export function sanitizeStyleMap(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, string> = {};
  for (const [rawKey, v] of Object.entries(raw as Record<string, unknown>)) {
    const k = toCamelCssProp(rawKey);
    if (!SAFE_STYLE_PROPS.has(k)) continue;
    if (typeof v !== 'string' && typeof v !== 'number') continue;
    const val = String(v).trim();
    if (!val || val.length > 360) continue;
    if (DANGEROUS_CSS_VALUE_REGEX.test(val) || UNSAFE_URL_FUNC_REGEX.test(val)) continue;
    if (k === 'backgroundImage' && /url\(/i.test(val) && !/data:image\/(?:png|jpeg|jpg|webp|gif);base64,/i.test(val)) {
      continue;
    }
    if (k === 'backgroundImage' && /^url\(/i.test(val) && !/^url\(\s*['"]?data:image\//i.test(val)) {
      continue;
    }
    out[k] = val;
  }
  return out;
}

export function isDarkThemePreset(preset: UiThemePreset): boolean {
  return preset === 'dark';
}

export const DEFAULT_MESSAGE_STYLE: MessageBubbleStyleConfig = {
  modelRadiusPx: 16,
  userRadiusPx: 16,
  hideTimestamps: false,
  hideCopyButton: false,
};

export const DEFAULT_UI_CONTROL_STATE: UiControlState = {
  themePreset: 'light',
  fontScale: 'normal',
  density: 'normal',
  appFontSizePx: 16,
  spacingPx: 12,
  hiddenTargets: [],
  hiddenSelectors: [],
  colorOverrides: {},
  textOverrides: [],
  stylePatches: [],
  elementBehaviors: [],
  windowSizes: {},
  layoutOrder: {
    sidebarSide: 'right',
    toolbarPosition: 'top',
    reverseComposerControls: false,
  },
  messageStyle: { ...DEFAULT_MESSAGE_STYLE },
  customNotice: null,
  customBackground: null,
  customCss: null,
  updatedAt: 0,
};

export function sanitizeColorOverrides(raw: unknown): UiColorOverrides {
  if (!raw || typeof raw !== 'object') return {};
  const src = raw as Record<string, unknown>;
  const out: UiColorOverrides = {};
  const keys: Array<keyof UiColorOverrides> = [
    'bg',
    'surface',
    'text',
    'accent',
    'border',
    'bubbleModel',
    'bubbleUser',
  ];
  for (const key of keys) {
    const clean = sanitizeSafeColor(src[key]);
    if (clean) out[key] = clean;
  }
  return out;
}

function clampNum(v: unknown, min: number, max: number): number | undefined {
  const n = Number(v);
  if (!Number.isFinite(n)) return undefined;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function clampFloat(v: unknown, min: number, max: number, decimals = 2): number | undefined {
  const n = Number(v);
  if (!Number.isFinite(n)) return undefined;
  const f = 10 ** decimals;
  return Math.max(min, Math.min(max, Math.round(n * f) / f));
}

export function applyUiControlCommand(
  current: UiControlState,
  cmd: UiDomCommand
): UiControlState {
  const next: UiControlState = {
    ...current,
    hiddenTargets: [...current.hiddenTargets],
    hiddenSelectors: [...current.hiddenSelectors],
    colorOverrides: { ...current.colorOverrides },
    textOverrides: [...current.textOverrides],
    stylePatches: [...current.stylePatches],
    windowSizes: { ...current.windowSizes },
    layoutOrder: { ...current.layoutOrder },
    messageStyle: { ...current.messageStyle },
    updatedAt: Date.now(),
  };

  switch (cmd.action) {
    case 'set_theme_preset':
      if (cmd.themePreset && VALID_THEME_PRESETS.has(cmd.themePreset)) {
        next.themePreset = cmd.themePreset;
        if (cmd.themePreset !== 'custom') {
          next.colorOverrides = {};
          next.customBackground = null;
          next.customCss = null;
        }
      }
      break;
    case 'set_colors': {
      const cleaned = sanitizeColorOverrides(cmd.colors);
      next.colorOverrides = { ...next.colorOverrides, ...cleaned };
      if (Object.keys(cleaned).length > 0) {
        next.themePreset = 'custom';
      }
      if (cleaned.bg && /gradient\(/i.test(cleaned.bg)) {
        next.customBackground = cleaned.bg;
      }
      break;
    }
    case 'hide_element':
      if (cmd.target && VALID_DOM_TARGETS.has(cmd.target)) {
        if (!next.hiddenTargets.includes(cmd.target)) {
          next.hiddenTargets.push(cmd.target);
        }
      } else {
        const sel = sanitizeCssSelector(cmd.selector);
        if (sel && !next.hiddenSelectors.includes(sel)) {
          next.hiddenSelectors.push(sel);
        }
      }
      break;
    case 'show_element':
      if (cmd.target && VALID_DOM_TARGETS.has(cmd.target)) {
        next.hiddenTargets = next.hiddenTargets.filter((t) => t !== cmd.target);
      } else {
        const sel = sanitizeCssSelector(cmd.selector);
        if (sel) {
          next.hiddenSelectors = next.hiddenSelectors.filter((s) => s !== sel);
        }
      }
      break;
    case 'set_text': {
      const sel = sanitizeCssSelector(cmd.selector);
      const txt = typeof cmd.text === 'string' ? cmd.text.trim().slice(0, 200) : '';
      if (sel && txt) {
        const idx = next.textOverrides.findIndex((o) => o.selector === sel);
        if (idx >= 0) next.textOverrides[idx] = { selector: sel, text: txt };
        else next.textOverrides.push({ selector: sel, text: txt });
      }
      break;
    }
    case 'set_style': {
      const sel = sanitizeCssSelector(cmd.selector);
      const styles = sanitizeStyleMap(cmd.styles);
      if (sel && Object.keys(styles).length > 0) {
        const id = cmd.patchId?.trim().slice(0, 48) || `patch_${next.stylePatches.length + 1}_${Date.now().toString(36)}`;
        const idx = next.stylePatches.findIndex((p) => p.selector === sel || p.id === id);
        if (idx >= 0) {
          next.stylePatches[idx] = {
            id: next.stylePatches[idx].id,
            selector: sel,
            styles: { ...next.stylePatches[idx].styles, ...styles },
          };
        } else {
          next.stylePatches = [...next.stylePatches, { id, selector: sel, styles }].slice(-120);
        }
      }
      break;
    }
    case 'remove_style_patch': {
      if (cmd.patchId) {
        next.stylePatches = next.stylePatches.filter((p) => p.id !== cmd.patchId);
      } else if (cmd.selector) {
        const sel = sanitizeCssSelector(cmd.selector);
        if (sel) next.stylePatches = next.stylePatches.filter((p) => p.selector !== sel);
      }
      break;
    }
    case 'set_behavior': {
      const sel = sanitizeCssSelector(cmd.selector ?? cmd.behavior?.selector);
      if (sel && cmd.behavior && typeof cmd.behavior === 'object') {
        const currentList = Array.isArray(next.elementBehaviors) ? next.elementBehaviors : [];
        const existingIdx = currentList.findIndex((b) => b.selector === sel);
        const prev = existingIdx >= 0 ? currentList[existingIdx] : { selector: sel };
        const merged: UiElementBehavior = {
          selector: sel,
          draggable:
            typeof cmd.behavior.draggable === 'boolean' ? cmd.behavior.draggable : prev.draggable,
          resizable:
            typeof cmd.behavior.resizable === 'boolean' ? cmd.behavior.resizable : prev.resizable,
          offsetX:
            cmd.behavior.offsetX !== undefined
              ? clampNum(cmd.behavior.offsetX, -2000, 2000)
              : prev.offsetX,
          offsetY:
            cmd.behavior.offsetY !== undefined
              ? clampNum(cmd.behavior.offsetY, -2000, 2000)
              : prev.offsetY,
          widthPx:
            cmd.behavior.widthPx !== undefined
              ? clampNum(cmd.behavior.widthPx, 24, 1600)
              : prev.widthPx,
          heightPx:
            cmd.behavior.heightPx !== undefined
              ? clampNum(cmd.behavior.heightPx, 24, 1200)
              : prev.heightPx,
          rotateDeg:
            cmd.behavior.rotateDeg !== undefined
              ? clampNum(cmd.behavior.rotateDeg, -360, 360)
              : prev.rotateDeg,
          scale:
            cmd.behavior.scale !== undefined ? clampFloat(cmd.behavior.scale, 0.3, 3, 2) : prev.scale,
        };
        const updatedList = [...currentList];
        if (existingIdx >= 0) updatedList[existingIdx] = merged;
        else updatedList.push(merged);
        next.elementBehaviors = updatedList.slice(-60);
      }
      break;
    }
    case 'clear_behavior': {
      const currentList = Array.isArray(next.elementBehaviors) ? next.elementBehaviors : [];
      const sel = sanitizeCssSelector(cmd.selector ?? cmd.behavior?.selector);
      if (sel) {
        next.elementBehaviors = currentList.filter((b) => b.selector !== sel);
      } else {
        next.elementBehaviors = [];
      }
      break;
    }
    case 'resize_window': {
      if (cmd.windowSizes) {
        const sw = clampNum(cmd.windowSizes.sidebarWidthPx, 200, 440);
        const cw = clampNum(cmd.windowSizes.chatMaxWidthPx, 520, 1440);
        const ch = clampNum(cmd.windowSizes.composerMinHeightPx, 40, 200);
        if (sw !== undefined) next.windowSizes.sidebarWidthPx = sw;
        if (cw !== undefined) next.windowSizes.chatMaxWidthPx = cw;
        if (ch !== undefined) next.windowSizes.composerMinHeightPx = ch;
      }
      break;
    }
    case 'reorder_layout': {
      if (cmd.layoutOrder) {
        if (cmd.layoutOrder.sidebarSide === 'left' || cmd.layoutOrder.sidebarSide === 'right') {
          next.layoutOrder.sidebarSide = cmd.layoutOrder.sidebarSide;
        }
        if (cmd.layoutOrder.toolbarPosition === 'top' || cmd.layoutOrder.toolbarPosition === 'bottom') {
          next.layoutOrder.toolbarPosition = cmd.layoutOrder.toolbarPosition;
        }
        if (typeof cmd.layoutOrder.reverseComposerControls === 'boolean') {
          next.layoutOrder.reverseComposerControls = cmd.layoutOrder.reverseComposerControls;
        }
      }
      break;
    }
    case 'style_messages': {
      const ms = cmd.messageStyle;
      if (ms) {
        const mr = clampNum(ms.modelRadiusPx, 0, 40);
        const ur = clampNum(ms.userRadiusPx, 0, 40);
        if (mr !== undefined) next.messageStyle.modelRadiusPx = mr;
        if (ur !== undefined) next.messageStyle.userRadiusPx = ur;
        const mBg = sanitizeSafeBackground(ms.modelBgColor);
        const uBg = sanitizeSafeBackground(ms.userBgColor);
        if (ms.modelBgColor === '') next.messageStyle.modelBgColor = undefined;
        else if (mBg) next.messageStyle.modelBgColor = mBg;
        if (ms.userBgColor === '') next.messageStyle.userBgColor = undefined;
        else if (uBg) next.messageStyle.userBgColor = uBg;
        if (typeof ms.modelLabel === 'string') next.messageStyle.modelLabel = ms.modelLabel.trim().slice(0, 40);
        if (typeof ms.userLabel === 'string') next.messageStyle.userLabel = ms.userLabel.trim().slice(0, 40);
        if (typeof ms.hideTimestamps === 'boolean') next.messageStyle.hideTimestamps = ms.hideTimestamps;
        if (typeof ms.hideCopyButton === 'boolean') next.messageStyle.hideCopyButton = ms.hideCopyButton;
        const mText = sanitizeSafeColor(ms.modelTextColor);
        const uText = sanitizeSafeColor(ms.userTextColor);
        const mBorder = sanitizeSafeColor(ms.modelBorderColor);
        const uBorder = sanitizeSafeColor(ms.userBorderColor);
        if (mText) next.messageStyle.modelTextColor = mText;
        if (uText) next.messageStyle.userTextColor = uText;
        if (mBorder) next.messageStyle.modelBorderColor = mBorder;
        if (uBorder) next.messageStyle.userBorderColor = uBorder;
        const fs = clampNum(ms.fontSizePx, 12, 24);
        if (fs !== undefined) next.messageStyle.fontSizePx = fs;
      }
      break;
    }
    case 'set_font_scale':
      if (cmd.fontScale === 'small' || cmd.fontScale === 'normal' || cmd.fontScale === 'large') {
        next.fontScale = cmd.fontScale;
        next.appFontSizePx = cmd.fontScale === 'small' ? 14 : cmd.fontScale === 'large' ? 18 : 16;
      }
      break;
    case 'set_app_font_size': {
      const sz = clampNum(cmd.appFontSizePx, 12, 24);
      if (sz !== undefined) {
        next.appFontSizePx = sz;
        next.fontScale = sz <= 14 ? 'small' : sz >= 18 ? 'large' : 'normal';
      }
      break;
    }
    case 'set_density':
      if (cmd.density === 'compact' || cmd.density === 'normal' || cmd.density === 'spacious') {
        next.density = cmd.density;
        next.spacingPx = cmd.density === 'compact' ? 8 : cmd.density === 'spacious' ? 18 : 12;
      }
      break;
    case 'set_spacing': {
      const sp = clampNum(cmd.spacingPx, 4, 28);
      if (sp !== undefined) {
        next.spacingPx = sp;
        next.density = sp <= 8 ? 'compact' : sp >= 18 ? 'spacious' : 'normal';
      }
      break;
    }
    case 'show_notice':
      next.customNotice = (cmd.notice || '').trim().slice(0, 240) || null;
      break;
    case 'clear_notice':
      next.customNotice = null;
      break;
    case 'set_custom_background': {
      const cleanBg = sanitizeSafeBackground(cmd.customBackground ?? cmd.colors?.bg);
      next.customBackground = cleanBg || null;
      if (cleanBg) next.themePreset = 'custom';
      break;
    }
    case 'set_custom_css': {
      const cleanCss = sanitizeCustomCss(cmd.customCss);
      next.customCss = cleanCss || null;
      if (cleanCss) next.themePreset = 'custom';
      break;
    }
    case 'save_ui':
      // Explicit save command: preserves all current styles and refreshes updatedAt
      break;
    case 'reset_ui':
      return {
        ...DEFAULT_UI_CONTROL_STATE,
        elementBehaviors: [],
        layoutOrder: { ...DEFAULT_UI_CONTROL_STATE.layoutOrder },
        messageStyle: { ...DEFAULT_MESSAGE_STYLE },
        customBackground: null,
        customCss: null,
        updatedAt: Date.now(),
      };
  }

  return next;
}

export function buildUiCssVariables(state: UiControlState): Record<string, string> {
  const merged: UiColorOverrides = { ...state.colorOverrides };
  const vars: Record<string, string> = {};
  if (merged.bg) vars['--nawa-bg'] = merged.bg;
  if (merged.surface) vars['--nawa-surface'] = merged.surface;
  if (merged.text) vars['--nawa-text'] = merged.text;
  if (merged.accent) vars['--nawa-accent'] = merged.accent;
  if (merged.border) vars['--nawa-border'] = merged.border;
  if (merged.bubbleModel) vars['--nawa-bubble-model'] = merged.bubbleModel;
  if (merged.bubbleUser) vars['--nawa-bubble-user'] = merged.bubbleUser;
  if (state.windowSizes.sidebarWidthPx) vars['--nawa-sidebar-w'] = `${state.windowSizes.sidebarWidthPx}px`;
  if (state.windowSizes.chatMaxWidthPx) vars['--nawa-chat-max-w'] = `${state.windowSizes.chatMaxWidthPx}px`;
  if (state.appFontSizePx) vars['--nawa-app-font-size'] = `${state.appFontSizePx}px`;
  if (state.spacingPx !== undefined) vars['--nawa-spacing'] = `${state.spacingPx}px`;
  if (state.messageStyle.fontSizePx) vars['--nawa-msg-font-size'] = `${state.messageStyle.fontSizePx}px`;
  if (state.messageStyle.modelRadiusPx !== undefined) vars['--nawa-model-radius'] = `${state.messageStyle.modelRadiusPx}px`;
  if (state.messageStyle.userRadiusPx !== undefined) vars['--nawa-user-radius'] = `${state.messageStyle.userRadiusPx}px`;
  if (state.messageStyle.modelBgColor) vars['--nawa-model-bg'] = state.messageStyle.modelBgColor;
  if (state.messageStyle.userBgColor) vars['--nawa-user-bg'] = state.messageStyle.userBgColor;
  if (state.messageStyle.modelTextColor) vars['--nawa-model-text'] = state.messageStyle.modelTextColor;
  if (state.messageStyle.userTextColor) vars['--nawa-user-text'] = state.messageStyle.userTextColor;
  if (state.messageStyle.modelBorderColor) vars['--nawa-model-border'] = state.messageStyle.modelBorderColor;
  if (state.messageStyle.userBorderColor) vars['--nawa-user-border'] = state.messageStyle.userBorderColor;
  return vars;
}

export function hasCustomUiColors(state: UiControlState): boolean {
  const c = state.colorOverrides;
  const m = state.messageStyle;
  return Boolean(
    state.customBackground ||
      c.bg ||
      c.surface ||
      c.text ||
      c.accent ||
      c.border ||
      c.bubbleModel ||
      c.bubbleUser ||
      m.modelBgColor ||
      m.userBgColor ||
      m.modelTextColor ||
      m.userTextColor ||
      m.modelBorderColor ||
      m.userBorderColor
  );
}

export function formatDomContextForModel(state: UiControlState): string {
  const lines = [
    '### حالة DOM والواجهة الحالية (تحكم حر بدون قوالب):',
    `- النمط: ${UI_THEME_LABELS[state.themePreset]} · حجم الخط: ${state.appFontSizePx ?? 16}px · المسافات: ${state.spacingPx ?? 12}px`,
    `- موضع القائمة الجانبية: ${state.layoutOrder.sidebarSide === 'left' ? 'يسار' : 'يمين'} · شريط الأدوات: ${state.layoutOrder.toolbarPosition === 'bottom' ? 'أسفل' : 'أعلى'}`,
    `- استدارة رسائل نواة: ${state.messageStyle.modelRadiusPx ?? 16}px · استدارة رسائل المستخدم: ${state.messageStyle.userRadiusPx ?? 16}px`,
  ];
  if (state.hiddenTargets.length > 0) lines.push(`- عناصر مخفية: ${state.hiddenTargets.join(', ')}`);
  if (state.hiddenSelectors.length > 0) lines.push(`- محددات مخفية: ${state.hiddenSelectors.join(', ')}`);
  if (state.customBackground) lines.push(`- خلفية حرة مخصصة نشطة: ${state.customBackground.slice(0, 100)}`);
  if (state.customCss) lines.push(`- CSS مخصص حر نشط (${state.customCss.length} حرف)`);
  if (state.textOverrides.length > 0) lines.push(`- تعديلات نصوص نشطة: ${state.textOverrides.length}`);
  if (state.stylePatches.length > 0) lines.push(`- تعديلات CSS نشطة: ${state.stylePatches.length}`);
  if (Array.isArray(state.elementBehaviors) && state.elementBehaviors.length > 0) {
    lines.push(
      `- سلوكيات تفاعلية نشطة (${state.elementBehaviors.length}): ${state.elementBehaviors
        .map((b) => {
          const flags = [
            b.draggable ? 'قابل للسحب' : '',
            b.resizable ? 'قابل للتكبير/التصغير' : '',
            b.offsetX || b.offsetY ? `إزاحة(${b.offsetX ?? 0},${b.offsetY ?? 0})` : '',
            b.rotateDeg ? `دوران(${b.rotateDeg}°)` : '',
            b.scale && b.scale !== 1 ? `حجم(${b.scale}x)` : '',
          ]
            .filter(Boolean)
            .join(' ');
          return `${b.selector} [${flags}]`;
        })
        .join(' | ')}`
    );
  }
  return lines.join('\n');
}

export function generateUiOverridesCss(state: UiControlState): string {
  const blocks: string[] = [];
  const vars = buildUiCssVariables(state);
  const varEntries = Object.entries(vars);
  if (varEntries.length > 0 || state.appFontSizePx) {
    const rootDecls = varEntries.map(([k, v]) => `  ${k}: ${v};`);
    if (state.appFontSizePx) {
      rootDecls.push(`  font-size: ${state.appFontSizePx}px;`);
    }
    blocks.push(`:root {\n${rootDecls.join('\n')}\n}`);
  }
  const safeCustomBg = sanitizeSafeBackground(state.customBackground);
  if (safeCustomBg) {
    blocks.push(
      `html, body {\n  background: ${safeCustomBg} !important;\n  background-attachment: fixed !important;\n}\n#root > div, main[data-nawa-main="1"], [data-nawa-el="messages-area"] {\n  background: transparent !important;\n}`
    );
  }
  if (state.windowSizes.composerMinHeightPx) {
    blocks.push(
      `[data-nawa-el="composer-input"] {\n  min-height: ${state.windowSizes.composerMinHeightPx}px !important;\n}`
    );
  }
  for (const rawSel of state.hiddenSelectors) {
    const sel = sanitizeCssSelector(rawSel);
    if (sel) blocks.push(`${sel} { display: none !important; }`);
  }
  for (const b of state.elementBehaviors || []) {
    const sel = sanitizeCssSelector(b.selector);
    if (!sel) continue;
    const decls: string[] = [];
    const hasOffset = (b.offsetX ?? 0) !== 0 || (b.offsetY ?? 0) !== 0;
    if (b.draggable || hasOffset) {
      decls.push('position: relative !important;');
      decls.push('z-index: 35 !important;');
    }
    if (hasOffset) {
      decls.push(`translate: ${b.offsetX ?? 0}px ${b.offsetY ?? 0}px !important;`);
    }
    if (b.rotateDeg !== undefined && b.rotateDeg !== 0) {
      decls.push(`rotate: ${b.rotateDeg}deg !important;`);
    }
    if (b.scale !== undefined && b.scale !== 1) {
      decls.push(`scale: ${b.scale} !important;`);
    }
    if (b.widthPx !== undefined) {
      decls.push(`width: ${b.widthPx}px !important;`);
      decls.push('max-width: none !important;');
    }
    if (b.heightPx !== undefined) {
      decls.push(`height: ${b.heightPx}px !important;`);
      decls.push('max-height: none !important;');
    }
    if (b.resizable) {
      decls.push('resize: both !important;');
      decls.push('overflow: auto !important;');
    }
    if (decls.length > 0) {
      blocks.push(`${sel} { ${decls.join(' ')} }`);
    }
  }
  for (const patch of state.stylePatches) {
    const sel = sanitizeCssSelector(patch.selector);
    const safeStyles = sanitizeStyleMap(patch.styles);
    const decls = Object.entries(safeStyles)
      .map(([prop, val]) => `${prop.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}: ${val} !important;`)
      .join(' ');
    if (sel && decls) blocks.push(`${sel} { ${decls} }`);
  }
  const safeCustomCss = sanitizeCustomCss(state.customCss);
  if (safeCustomCss) {
    blocks.push(`/* Nawa free-form CSS */\n${safeCustomCss}`);
  }
  return blocks.join('\n\n');
}

export function normalizeUiControlState(raw: unknown): UiControlState {
  if (!raw || typeof raw !== 'object') {
    return {
      ...DEFAULT_UI_CONTROL_STATE,
      layoutOrder: { ...DEFAULT_UI_CONTROL_STATE.layoutOrder },
      messageStyle: { ...DEFAULT_MESSAGE_STYLE },
    };
  }
  const parsed = raw as Partial<UiControlState>;
  const themePreset =
    parsed.themePreset && VALID_THEME_PRESETS.has(parsed.themePreset)
      ? parsed.themePreset
      : 'light';
  const fontScale =
    parsed.fontScale === 'small' || parsed.fontScale === 'normal' || parsed.fontScale === 'large'
      ? parsed.fontScale
      : 'normal';
  const density =
    parsed.density === 'compact' || parsed.density === 'normal' || parsed.density === 'spacious'
      ? parsed.density
      : 'normal';
  const hiddenTargets = Array.isArray(parsed.hiddenTargets)
    ? parsed.hiddenTargets.filter((t): t is UiDomTarget => VALID_DOM_TARGETS.has(t as UiDomTarget))
    : [];
  const hiddenSelectors = Array.isArray(parsed.hiddenSelectors)
    ? parsed.hiddenSelectors.map((s) => sanitizeCssSelector(s)).filter((s): s is string => Boolean(s))
    : [];
  const textOverrides = Array.isArray(parsed.textOverrides)
    ? parsed.textOverrides
        .filter((o) => o && typeof o.selector === 'string' && typeof o.text === 'string')
        .map((o) => ({ selector: sanitizeCssSelector(o.selector) || '', text: o.text.slice(0, 200) }))
        .filter((o) => Boolean(o.selector))
    : [];
  const stylePatches = Array.isArray(parsed.stylePatches)
    ? parsed.stylePatches
        .filter((p) => p && typeof p.selector === 'string' && p.styles)
        .map((p) => ({
          id: typeof p.id === 'string' ? p.id.slice(0, 48) : `p_${Math.random().toString(36).slice(2, 6)}`,
          selector: sanitizeCssSelector(p.selector) || '',
          styles: sanitizeStyleMap(p.styles),
        }))
        .filter((p) => Boolean(p.selector) && Object.keys(p.styles).length > 0)
        .slice(-120)
    : [];
  const elementBehaviors: UiElementBehavior[] = Array.isArray(parsed.elementBehaviors)
    ? parsed.elementBehaviors
        .filter((b) => b && typeof b.selector === 'string')
        .map((b) => {
          const sel = sanitizeCssSelector(b.selector);
          if (!sel) return null;
          return {
            selector: sel,
            draggable: typeof b.draggable === 'boolean' ? b.draggable : undefined,
            resizable: typeof b.resizable === 'boolean' ? b.resizable : undefined,
            offsetX: clampNum(b.offsetX, -2000, 2000),
            offsetY: clampNum(b.offsetY, -2000, 2000),
            widthPx: clampNum(b.widthPx, 24, 1600),
            heightPx: clampNum(b.heightPx, 24, 1200),
            rotateDeg: clampFloat(b.rotateDeg, -360, 360, 1),
            scale: clampFloat(b.scale, 0.3, 3, 2),
          } as UiElementBehavior;
        })
        .filter((b): b is UiElementBehavior => Boolean(b))
        .slice(-60)
    : [];
  const appFontSizePx = clampNum(parsed.appFontSizePx, 12, 24) ?? (fontScale === 'small' ? 14 : fontScale === 'large' ? 18 : 16);
  const spacingPx = clampNum(parsed.spacingPx, 4, 28) ?? (density === 'compact' ? 8 : density === 'spacious' ? 18 : 12);
  return {
    themePreset,
    fontScale,
    density,
    appFontSizePx,
    spacingPx,
    hiddenTargets,
    hiddenSelectors,
    colorOverrides: sanitizeColorOverrides(parsed.colorOverrides),
    textOverrides,
    stylePatches,
    elementBehaviors,
    windowSizes: parsed.windowSizes && typeof parsed.windowSizes === 'object' ? parsed.windowSizes : {},
    layoutOrder: {
      sidebarSide: parsed.layoutOrder?.sidebarSide === 'left' ? 'left' : 'right',
      toolbarPosition: parsed.layoutOrder?.toolbarPosition === 'bottom' ? 'bottom' : 'top',
      reverseComposerControls: Boolean(parsed.layoutOrder?.reverseComposerControls),
    },
    messageStyle: {
      ...DEFAULT_MESSAGE_STYLE,
      ...(parsed.messageStyle && typeof parsed.messageStyle === 'object' ? parsed.messageStyle : {}),
    },
    customNotice: typeof parsed.customNotice === 'string' ? parsed.customNotice.slice(0, 240) : null,
    customBackground: sanitizeSafeBackground(parsed.customBackground) || null,
    customCss: sanitizeCustomCss(parsed.customCss) || null,
    updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
  };
}

export function loadUiControlState(): UiControlState {
  if (typeof window === 'undefined') {
    return normalizeUiControlState(null);
  }
  try {
    const raw = window.localStorage.getItem('nawa-ui-control-v1');
    if (!raw) return normalizeUiControlState(null);
    return normalizeUiControlState(JSON.parse(raw));
  } catch {
    return normalizeUiControlState(null);
  }
}

export function saveUiControlState(state: UiControlState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem('nawa-ui-control-v1', JSON.stringify(state));
  } catch {
    /* ignore storage quota errors */
  }
}

/**
 * Detects whether a "delete all conversations" request explicitly excludes the
 * current conversation (e.g. "احذفي كل المحادثات ما عدا اللي نحن فيها", "except this one").
 */
export function shouldKeepCurrentConversationOnDeleteAll(userText: string): boolean {
  const norm = (userText || '')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim();
  if (!norm) return false;
  return (
    /(?:ما\s*عدا|باستثناء|عدا\s+(?:هذي|هذه|هاي|الحاليه|الي|اللي)|الا\s+(?:هذي|هذه|هاي|الحاليه|الي|اللي|المحادثه\s+الحاليه|المحادثه\s+الي|المحادثه\s+اللي|نحن\s+فيها)|غير\s+(?:هذي|هذه|هاي|الحاليه|الي|اللي|المحادثه\s+الحاليه)|بدون\s+(?:هذي|هذه|هاي|الحاليه|الي|اللي)|خلي\s+(?:هذي|هذه|هاي|الحاليه|الي|اللي|المحادثه\s+الحاليه)|ابقي\s+(?:هذي|هذه|هاي|الحاليه|الي|اللي)|اترك\s+(?:هذي|هذه|هاي|الحاليه|الي|اللي)|اللي\s+نحن\s+فيها|الي\s+نحن\s+فيها|اللي\s+احنا\s+فيها|الي\s+احنا\s+فيها)/i.test(
      norm
    ) ||
    /(?:\bexcept\b|\bother\s+than\b|\bexcluding\b|\bbesides\b|\bkeep\s+(?:this|the\s+current|current)\b|\ball\s+other\s+(?:chats|conversations)\b|\bdelete\s+other\b)/i.test(
      norm
    )
  );
}
