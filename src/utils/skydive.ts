/**
 * Pure helper utilities for Nawa Skydive Mode (floating always-on-top overlay
 * assistant inspired by real-time screen/voice AI overlays).
 */

export interface SkydivePosition {
  x: number;
  y: number;
}

export interface SkydiveCapabilities {
  hasAndroidOverlayBridge: boolean;
  hasDocumentPip: boolean;
  hasScreenCapture: boolean;
  hasSpeechRecognition: boolean;
  hasSpeechSynthesis: boolean;
}

export interface NawaAndroidBridgeApi {
  launchSkydiveOverlay?: () => boolean | void;
  stopSkydiveOverlay?: () => void;
  isOverlayPermissionGranted?: () => boolean;
  openOverlayPermissionSettings?: () => void;
  minimizeApp?: () => void;
  getServerUrl?: () => string;
  setServerUrl?: (url: string) => void;
  showServerSettings?: () => void;
  syncSkydiveContext?: (json: string) => void;
  consumeSkydiveOutbox?: () => string;
  isNawaKeyboardEnabled?: () => boolean;
  openKeyboardSettings?: () => void;
  showKeyboardPicker?: () => void;
}

declare global {
  interface Window {
    NawaAndroid?: NawaAndroidBridgeApi;
    documentPictureInPicture?: {
      requestWindow?: (options?: { width?: number; height?: number }) => Promise<Window>;
    };
  }
}

export function isNawaAndroidApp(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.NawaAndroid?.launchSkydiveOverlay) return true;
  return /NawaAndroidAPK/i.test(navigator?.userAgent || '');
}

export function isAndroidDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return /Android/i.test(navigator?.userAgent || '');
}

export function detectSkydiveCapabilities(): SkydiveCapabilities {
  if (typeof window === 'undefined') {
    return {
      hasAndroidOverlayBridge: false,
      hasDocumentPip: false,
      hasScreenCapture: false,
      hasSpeechRecognition: false,
      hasSpeechSynthesis: false,
    };
  }
  const win = window as unknown as Record<string, unknown>;
  return {
    hasAndroidOverlayBridge: isNawaAndroidApp(),
    hasDocumentPip: Boolean(window.documentPictureInPicture?.requestWindow),
    hasScreenCapture: Boolean(navigator?.mediaDevices?.getDisplayMedia),
    hasSpeechRecognition: Boolean(win.SpeechRecognition || win.webkitSpeechRecognition),
    hasSpeechSynthesis: Boolean(window.speechSynthesis),
  };
}

export function clampSkydivePosition(
  pos: SkydivePosition,
  viewportWidth: number,
  viewportHeight: number,
  panelWidth: number,
  panelHeight: number,
  margin = 10
): SkydivePosition {
  const maxX = Math.max(margin, viewportWidth - panelWidth - margin);
  const maxY = Math.max(margin, viewportHeight - panelHeight - margin);
  return {
    x: Math.round(Math.max(margin, Math.min(maxX, Number.isFinite(pos.x) ? pos.x : margin))),
    y: Math.round(Math.max(margin, Math.min(maxY, Number.isFinite(pos.y) ? pos.y : margin))),
  };
}

export function getInitialSkydivePosition(
  viewportWidth: number,
  viewportHeight: number,
  minimized: boolean
): SkydivePosition {
  const panelW = minimized ? 132 : Math.min(360, viewportWidth - 20);
  const panelH = minimized ? 48 : Math.min(430, viewportHeight - 100);
  return clampSkydivePosition(
    {
      x: viewportWidth - panelW - 14,
      y: Math.max(64, viewportHeight - panelH - 86),
    },
    viewportWidth,
    viewportHeight,
    panelW,
    panelH
  );
}

export function cleanSkydiveSpokenText(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[\[SPLIT_MSG\]\]/g, ' ')
    .replace(/[*_`#>~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 320);
}

export function buildSkydiveModeLabel(caps: SkydiveCapabilities): string {
  if (caps.hasAndroidOverlayBridge) return 'عائم فوق كل تطبيقات أندرويد';
  if (caps.hasDocumentPip) return 'نافذة عائمة خارج المتصفح';
  return 'لوحة عائمة مباشرة مع نواة';
}
