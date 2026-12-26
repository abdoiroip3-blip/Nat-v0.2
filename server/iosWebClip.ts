import crypto from 'crypto';
import type { Express, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';

export interface IosMobileConfigOptions {
  baseUrl: string;
  agentId?: string;
  label?: string;
  description?: string;
  iconPngBuffer?: Buffer | null;
  profileUuid?: string;
  clipUuid?: string;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function sanitizeBaseUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim();
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('Unsupported protocol');
    }
    parsed.username = '';
    parsed.password = '';
    parsed.hash = '';
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    throw new Error('رابط السيرفر غير صالح لإنشاء ملف تثبيت الآيفون.');
  }
}

export function sanitizeAgentId(raw: unknown): string {
  const str = typeof raw === 'string' ? raw.trim() : '';
  if (!str) return '';
  return /^[a-zA-Z0-9_-]{1,80}$/.test(str) ? str : '';
}

function formatBase64Lines(buf: Buffer): string {
  const b64 = buf.toString('base64');
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += 76) {
    lines.push(b64.slice(i, i + 76));
  }
  return lines.join('\n');
}

function normalizeUuid(raw?: string): string {
  if (raw && /^[0-9a-fA-F-]{36}$/.test(raw.trim())) {
    return raw.trim().toUpperCase();
  }
  return crypto.randomUUID().toUpperCase();
}

export function buildIosMobileConfigXml(options: IosMobileConfigOptions): string {
  const safeBaseUrl = sanitizeBaseUrl(options.baseUrl);
  const safeAgentId = sanitizeAgentId(options.agentId);
  const targetUrl = safeAgentId
    ? `${safeBaseUrl}/?agent=${encodeURIComponent(safeAgentId)}`
    : `${safeBaseUrl}/`;

  const label = (options.label || 'نواة').trim().slice(0, 40) || 'نواة';
  const description = (
    options.description ||
    'تثبيت تطبيق نواة مباشرة على الشاشة الرئيسية للآيفون بملء الشاشة بدون جلبريك أو كمبيوتر.'
  )
    .trim()
    .slice(0, 240);

  const profileUuid = normalizeUuid(options.profileUuid);
  const clipUuid = normalizeUuid(options.clipUuid);

  const hasValidIcon =
    Buffer.isBuffer(options.iconPngBuffer) && options.iconPngBuffer.length > 0;
  const iconEntry = hasValidIcon
    ? `      <key>Icon</key>
      <data>
${formatBase64Lines(options.iconPngBuffer!)}
      </data>\n`
    : '';

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadContent</key>
  <array>
    <dict>
      <key>FullScreen</key>
      <true/>
${iconEntry}      <key>IgnoreManifestScope</key>
      <false/>
      <key>IsRemovable</key>
      <true/>
      <key>Label</key>
      <string>${escapeXml(label)}</string>
      <key>PayloadDescription</key>
      <string>${escapeXml(description)}</string>
      <key>PayloadDisplayName</key>
      <string>${escapeXml(label)}</string>
      <key>PayloadIdentifier</key>
      <string>com.nawa.assistant.webclip</string>
      <key>PayloadType</key>
      <string>com.apple.webClip.managed</string>
      <key>PayloadUUID</key>
      <string>${clipUuid}</string>
      <key>PayloadVersion</key>
      <integer>1</integer>
      <key>Precomposed</key>
      <true/>
      <key>URL</key>
      <string>${escapeXml(targetUrl)}</string>
    </dict>
  </array>
  <key>PayloadDescription</key>
  <string>${escapeXml(description)}</string>
  <key>PayloadDisplayName</key>
  <string>${escapeXml('نواة — المساعد الذكي')}</string>
  <key>PayloadIdentifier</key>
  <string>com.nawa.assistant.profile</string>
  <key>PayloadOrganization</key>
  <string>Nawa</string>
  <key>PayloadRemovalDisallowed</key>
  <false/>
  <key>PayloadType</key>
  <string>Configuration</string>
  <key>PayloadUUID</key>
  <string>${profileUuid}</string>
  <key>PayloadVersion</key>
  <integer>1</integer>
</dict>
</plist>
`;
}

function getRequestBaseUrl(req: Request): string {
  const rawHost = String(
    req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000'
  );
  const safeHost = rawHost.replace(/[^a-zA-Z0-9.:-]/g, '');
  const protoHeader = String(req.headers['x-forwarded-proto'] || req.protocol || 'https')
    .split(',')[0]
    .trim();
  const proto = protoHeader === 'http' ? 'http' : 'https';
  return `${proto}://${safeHost}`;
}

let cachedIconBuffer: Buffer | null | undefined;

function loadIosIconBuffer(): Buffer | null {
  if (cachedIconBuffer !== undefined) return cachedIconBuffer;
  const candidates = [
    path.resolve(process.cwd(), 'public', 'apple-touch-icon.png'),
    path.resolve(process.cwd(), 'public', 'pwa-192x192.png'),
    path.resolve(process.cwd(), 'dist', 'apple-touch-icon.png'),
  ];
  for (const filePath of candidates) {
    try {
      if (fs.existsSync(filePath)) {
        const buf = fs.readFileSync(filePath);
        if (buf.length > 0) {
          cachedIconBuffer = buf;
          return buf;
        }
      }
    } catch {
      // Try next icon candidate
    }
  }
  cachedIconBuffer = null;
  return null;
}

export function registerIosInstallRoutes(app: Express): void {
  app.get('/api/ios/info', (req: Request, res: Response) => {
    const baseUrl = getRequestBaseUrl(req);
    const agentId = sanitizeAgentId(req.query.agent);
    const mobileConfigUrl = agentId
      ? `/api/ios/nawa.mobileconfig?agent=${encodeURIComponent(agentId)}`
      : '/api/ios/nawa.mobileconfig';

    res.json({
      ok: true,
      serverUrl: baseUrl,
      mobileConfigUrl,
      requiresJailbreak: false,
      requiresComputer: false,
      requiresAppStore: false,
      supportsFullScreenStandalone: true,
      note: 'تثبيت مباشر عبر ملف تعريف Apple WebClip (.mobileconfig) أو عبر Safari ← مشاركة ← إضافة إلى الشاشة الرئيسية، بدون جلبريك أو كمبيوتر.',
    });
  });

  app.get('/api/ios/nawa.mobileconfig', (req: Request, res: Response) => {
    try {
      const baseUrl = getRequestBaseUrl(req);
      const agentId = sanitizeAgentId(req.query.agent);
      const iconPngBuffer = loadIosIconBuffer();
      const xml = buildIosMobileConfigXml({
        baseUrl,
        agentId,
        iconPngBuffer,
      });
      const buf = Buffer.from(xml, 'utf8');
      res.setHeader('Content-Type', 'application/x-apple-aspen-config; charset=utf-8');
      res.setHeader('Content-Length', String(buf.length));
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="nawa-iphone.mobileconfig"'
      );
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(buf);
    } catch {
      res.status(400).json({
        ok: false,
        error: 'تعذّر إنشاء ملف تثبيت الآيفون لهذا الرابط.',
      });
    }
  });
}
