import 'dotenv/config';
import crypto from 'crypto';
import dns from 'dns/promises';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  FunctionCallingConfigMode,
  GoogleGenAI,
  MediaResolution,
  Modality,
  Type,
  type Content,
  type FunctionDeclaration,
  type LiveServerMessage,
  type Part,
} from '@google/genai';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  computeDatasetSummary,
  parseTabularDataInput,
  type DataCellValue,
  type GeneratedAppItem,
  type GeneratedDataItem,
  type PreviewCommand,
} from './src/utils/commandEngine.ts';
import {
  buildPersonalityProfile,
  buildSystemInstruction,
  extractFirstUrl,
  findMemoryMatches,
  parseWebLearningResponse,
  toMemoryDictionary,
  upsertMemoryEntry,
  type MemoryEntry,
} from './src/utils/memoryEngine.ts';
import {
  escapeHtml,
  isValidAgentId,
  mergeMemoryEntries,
  parseIncomingTrainPairs,
} from './src/utils/agentSync.ts';
import {
  mergeConversations,
  type Conversation,
} from './src/utils/conversations.ts';
import { normalizeServerCompatibleMime } from './src/utils/mediaUtils.ts';
import {
  MEMORY_LINK_TOKEN_PATTERN,
  type ArchivedConversationDigest,
  type MemoryExportPayload,
} from './src/utils/memoryTransfer.ts';
import {
  extractSafeExternalUrls,
  isRestrictedNetworkHost,
  normalizeArabicIntentText,
  normalizeWebUrlInput,
  resolveKnownSiteAliasUrl,
  sanitizeExternalUrl,
  unwrapSearchInterstitialUrl,
  type ExternalLinkItem,
} from './src/utils/urlSafety.ts';
import { analyzeChatWebIntent } from './src/utils/chatIntent.ts';
import { routeSmartIntent } from './src/utils/smartIntentRouter.ts';
import {
  buildVideoAnalysisContextForModel,
  extractFormatFromPrompt,
  sanitizeVideoEditOperationsForPrompt,
  shouldRestartVideoFromOriginal,
  type VideoAspectRatio,
  type VideoEditOperation,
  type VideoOutputFormat,
  type VideoProject,
  type VideoRenderJob,
} from './src/utils/videoEditor.ts';
import {
  analyzeVideoProjectOnServer,
  applyOperationsToVideoProject,
  autoCaptionVideoProjectOnServer,
  buildChatVideoResult,
  getOrLatestVideoProject,
  importExternalAssetToVideoProject,
  loadVideoProject,
  registerVideoStudioRoutes,
  revertProjectToPreviousVersion,
  runProAutoMontageOnProject,
  startVideoRenderJob,
} from './server/videoStudio.ts';
import { executeTermuxCommand, registerTermuxRoutes, saveNawaExtensionFile } from './server/termuxServer.ts';
import {
  deleteAppFile,
  listAppBackups,
  listAppFiles,
  patchAppFile,
  readAppFile,
  registerSelfEditorRoutes,
  revertAppFile,
  writeAppFile,
} from './server/selfEditor.ts';
import {
  executeAndroidCommandForNawa,
  formatAndroidScreenForModel,
  getAndroidBridgeStatus,
  getLatestAndroidScreenshotForModel,
  registerAndroidBridgeRoutes,
} from './server/androidBridge.ts';
import { registerAndroidApkProjectRoutes } from './server/androidApkProject.ts';
import { registerIosInstallRoutes } from './server/iosWebClip.ts';
import {
  buildAndroidActionSignature,
  buildSkydiveSmartSystemRules,
  buildStopReasonSummaryAr,
  detectSingleSkydiveIntent,
  doesActionFulfillSingleIntent,
  evaluateAutonomousStop,
  isSingleStepAndroidGoal,
  recordExecutedAndroidAction,
  type ExecutedAndroidAction,
} from './server/skydiveSmartStop.ts';
import {
  applyServerDynamicWidgetCommands,
  applyServerUiDomCommands,
  loadSavedAppUiState,
  registerAppUiStateRoutes,
} from './server/appUiState.ts';
import {
  generateAnimation2DSceneWithAi,
  registerAnimationStudioRoutes,
} from './server/animationStudio.ts';
import type { Animation2DScene } from './src/utils/animation2d.ts';
import {
  getPushSubscriptionCount,
  registerPushRoutes,
  scheduleWebPush,
  sendWebPushToAll,
} from './server/pushServer.ts';
import {
  deleteMemoryVaultEntry,
  loadMemoryVault,
  queryMemoryVault,
  registerMemoryVaultRoutes,
  saveMemoryVaultEntry,
} from './server/memoryVault.ts';
import {
  formatLongTermMemoryBlock,
  type LongTermMemoryKind,
} from './src/utils/longTermMemory.ts';
import {
  detectAppFromUrl,
  findExternalAppTarget,
  resolveExternalAppAction,
  type ExternalAppAction,
  type ExternalAppLaunchRequest,
  type ExternalAppSession,
  type OutsideAppContextSnapshot,
} from './src/utils/appLauncher.ts';

let latestOutsideContext: OutsideAppContextSnapshot | null = null;

function decodeBasicJsonUnicode(str: string): string {
  return str
    .replace(/\\u0026/g, '&')
    .replace(/\\u003d/g, '=')
    .replace(/\\u002f/gi, '/')
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, '\\');
}

async function resolveExactTargetUrlOnServer(
  launchReq: ExternalAppLaunchRequest,
  activeAppId?: string | null
): Promise<{ url?: string; resolvedExact?: boolean; resolvedTitle?: string }> {
  if (launchReq.url && sanitizeExternalUrl(launchReq.url)) {
    return { url: sanitizeExternalUrl(launchReq.url) || undefined, resolvedExact: true };
  }
  const explicitTarget = launchReq.appName ? findExternalAppTarget(launchReq.appName) : null;
  const resolvedAppId = explicitTarget?.id || (!launchReq.appName ? activeAppId || '' : '');
  const action = launchReq.action || 'open';
  const query = (launchReq.query || launchReq.target || '').trim();

  // Play Store exact app lookup (honestly resolves the store page; Android requires user tap to install)
  if (resolvedAppId === 'playstore' && query && (action === 'search' || action === 'open')) {
    if (/^[a-z][a-z0-9_]*(\.[a-z0-9_]+){1,}$/i.test(query)) {
      return {
        url: `https://play.google.com/store/apps/details?id=${encodeURIComponent(query)}`,
        resolvedExact: true,
        resolvedTitle: query,
      };
    }
    const psController = new AbortController();
    const psTimeout = setTimeout(() => psController.abort(), 7000);
    try {
      const searchUrl = `https://play.google.com/store/search?q=${encodeURIComponent(query)}&c=apps`;
      const resp = await fetch(searchUrl, {
        signal: psController.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          'Accept-Language': 'ar,en-US;q=0.9,en;q=0.8',
        },
      });
      if (resp.ok) {
        const html = await resp.text();
        const pkgMatch = html.match(/\/store\/apps\/details\?id=([a-zA-Z0-9._]+)/);
        if (pkgMatch?.[1]) {
          return {
            url: `https://play.google.com/store/apps/details?id=${encodeURIComponent(pkgMatch[1])}`,
            resolvedExact: true,
            resolvedTitle: query,
          };
        }
      }
      return { url: searchUrl, resolvedExact: true, resolvedTitle: query };
    } catch {
      return {
        url: `https://play.google.com/store/search?q=${encodeURIComponent(query)}&c=apps`,
        resolvedExact: true,
        resolvedTitle: query,
      };
    } finally {
      clearTimeout(psTimeout);
    }
  }

  if (resolvedAppId !== 'youtube' || !query) {
    return {};
  }
  if (action !== 'play_video' && action !== 'open_channel') {
    return {};
  }
  // If user already supplied an @handle for a channel, no search needed
  if (action === 'open_channel' && /^@[a-zA-Z0-9._-]{2,}$/.test(query)) {
    return { url: `https://www.youtube.com/${query}`, resolvedExact: true, resolvedTitle: query };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const searchUrl =
      action === 'open_channel'
        ? `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&sp=EgIQAg%3D%3D`
        : `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
    const parsedHost = new URL(searchUrl).hostname;
    if (isRestrictedNetworkHost(parsedHost)) return {};

    const resp = await fetch(searchUrl, {
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept-Language': 'ar,en-US;q=0.9,en;q=0.8',
        Cookie: 'CONSENT=YES+cb.20210328-17-p0.en+FX+678',
      },
    });
    if (!resp.ok) return {};
    const html = await resp.text();
    if (!html || html.length < 500) return {};

    if (action === 'play_video') {
      const videoMatch =
        html.match(/"videoRenderer":\{"videoId":"([a-zA-Z0-9_-]{11})"/) ||
        html.match(/"videoWithContextRenderer":\{"videoId":"([a-zA-Z0-9_-]{11})"/) ||
        html.match(/"videoId":"([a-zA-Z0-9_-]{11})"/) ||
        html.match(/\/watch\?v=([a-zA-Z0-9_-]{11})/);
      if (videoMatch?.[1]) {
        const videoId = videoMatch[1];
        const titleSlice = html.slice(videoMatch.index ?? 0, (videoMatch.index ?? 0) + 1200);
        const titleMatch =
          titleSlice.match(/"title":\{"runs":\[\{"text":"([^"]{1,160})"/) ||
          titleSlice.match(/"headline":\{"runs":\[\{"text":"([^"]{1,160})"/);
        const resolvedTitle = titleMatch?.[1] ? decodeBasicJsonUnicode(titleMatch[1]) : undefined;
        return {
          url: `https://www.youtube.com/watch?v=${videoId}`,
          resolvedExact: true,
          resolvedTitle,
        };
      }
    } else if (action === 'open_channel') {
      const canonicalMatch = html.match(/"canonicalBaseUrl":"(\/@[a-zA-Z0-9._%-]+)"/);
      if (canonicalMatch?.[1]) {
        const safePath = decodeBasicJsonUnicode(canonicalMatch[1]);
        if (/^\/@[a-zA-Z0-9._%-]+$/.test(safePath)) {
          const sliceStart = Math.max(0, (canonicalMatch.index ?? 0) - 500);
          const slice = html.slice(sliceStart, (canonicalMatch.index ?? 0) + 300);
          const chTitleMatch =
            slice.match(/"title":\{"simpleText":"([^"]{1,120})"/) ||
            slice.match(/"title":\{"runs":\[\{"text":"([^"]{1,120})"/);
          return {
            url: `https://www.youtube.com${safePath}`,
            resolvedExact: true,
            resolvedTitle: chTitleMatch?.[1] ? decodeBasicJsonUnicode(chTitleMatch[1]) : safePath.slice(1),
          };
        }
      }
      const browseMatch =
        html.match(/"channelRenderer":\{"channelId":"(UC[a-zA-Z0-9_-]{22})"/) ||
        html.match(/"browseId":"(UC[a-zA-Z0-9_-]{22})"/);
      if (browseMatch?.[1]) {
        return {
          url: `https://www.youtube.com/channel/${browseMatch[1]}`,
          resolvedExact: true,
        };
      }
    }
    return {};
  } catch {
    return {};
  } finally {
    clearTimeout(timeout);
  }
}
import { buildAntiRepetitionBlock, parseOptionalMultiReplies } from './src/utils/multiReply.ts';
import {
  formatDomContextForModel,
  shouldKeepCurrentConversationOnDeleteAll,
  type UiDomCommand,
} from './src/utils/uiControl.ts';
import type { DynamicWidgetCommand } from './src/utils/dynamicWidgets.ts';
import {
  classifyApiError,
  extractGeminiResponseInfo,
  normalizeGeminiHistory,
  safeParseGeminiJson,
} from './src/utils/geminiHelpers.ts';
import {
  applyWebpageEditsToHtml,
  buildFallbackBrowserShellHtml,
  extractOpenWebpageContextSnippet,
  extractWebpageDomOutline,
  prepareFetchedWebpageHtml,
  type WebpageDomOutline,
  type WebpageEditOperation,
  type WebpageEditType,
} from './src/utils/webpageEditor.ts';
import {
  wrapHtmlWithNawaBridge,
} from './src/utils/commandEngine.ts';
import {
  rewriteHtmlForExternalProxy,
} from './src/utils/externalBrowser.ts';
import {
  executeLiveBrowserActions,
  formatLiveSnapshotForModel,
  getLiveBrowserSessionSummary,
  isSameBrowserPageUrl,
  normalizeBrowserActionList,
  type LiveBrowserAction,
  type LiveBrowserSnapshot,
} from './src/utils/liveBrowserAgent.ts';

import {
  FAST_RELIABLE_MODEL,
  SECONDARY_MODEL,
  ModelHealthTracker,
  isQuotaOrRateLimitError,
  isRequestAbortedError,
  isTransientGeminiError,
  runWithModelResilience,
  withAttemptTimeout,
} from './src/utils/geminiResilience.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const PRIMARY_MODEL = FAST_RELIABLE_MODEL;
const FALLBACK_MODEL = FAST_RELIABLE_MODEL;
const LIVE_MODEL = 'gemini-4-live';
const modelHealthTracker = new ModelHealthTracker();

function getLiveGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('MISSING_API_KEY');
  }
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('MISSING_API_KEY');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function isTransientError(error: unknown): boolean {
  return isTransientGeminiError(error);
}

async function generateWithRetry<T>(
  fn: (model: string) => Promise<T>,
  options?: { hasRichMedia?: boolean; signal?: AbortSignal; maxAttempts?: number }
): Promise<T> {
  return runWithModelResilience(modelHealthTracker, fn, options);
}

function mapApiError(error: unknown): { status: number; message: string } {
  return classifyApiError(error);
}

async function createApp() {
  const app = express();
  app.use(express.json({ limit: '60mb' }));
  app.use(express.urlencoded({ extended: true, limit: '60mb' }));

  const dataDir = path.resolve(__dirname, '.data');
  const agentsFile = path.join(dataDir, 'agents.json');
  const memoryLinksFile = path.join(dataDir, 'memory-links.json');

  interface StoredAgentRecord {
    entries: MemoryEntry[];
    conversations?: Conversation[];
    deletedConversationIds?: string[];
    updatedAt: number;
  }

  function readAgentsStore(): Record<string, StoredAgentRecord> {
    try {
      if (!fs.existsSync(agentsFile)) return {};
      const raw = fs.readFileSync(agentsFile, 'utf-8');
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  function writeAgentsStore(store: Record<string, StoredAgentRecord>): void {
    try {
      if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
      }
      fs.writeFileSync(agentsFile, JSON.stringify(store, null, 2), 'utf-8');
    } catch {
      // Ignore disk write issues
    }
  }

  function readMemoryLinksStore(): Record<string, MemoryExportPayload> {
    try {
      if (!fs.existsSync(memoryLinksFile)) return {};
      const raw = fs.readFileSync(memoryLinksFile, 'utf-8');
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  function writeMemoryLinksStore(store: Record<string, MemoryExportPayload>): void {
    try {
      if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
      }
      // Keep store bounded to latest 500 shared links
      const entries = Object.entries(store)
        .sort((a, b) => (b[1]?.exportedAt ?? 0) - (a[1]?.exportedAt ?? 0))
        .slice(0, 500);
      fs.writeFileSync(
        memoryLinksFile,
        JSON.stringify(Object.fromEntries(entries), null, 2),
        'utf-8'
      );
    } catch {
      // Ignore disk write issues
    }
  }

  async function resolveBareSiteNameToUrl(rawName: string): Promise<string | null> {
    const clean = (rawName || '').trim();
    if (!clean) return null;
    const known = resolveKnownSiteAliasUrl(clean);
    if (known) return known;

    // For clean ASCII brand slugs (e.g. "airbnb", "vercel"), test https://www.<slug>.com and https://<slug>.com safely
    const asciiSlug = clean.toLowerCase().replace(/[^a-z0-9-]/g, '');
    if (asciiSlug.length >= 2 && asciiSlug === clean.toLowerCase().replace(/\s+/g, '')) {
      const candidates = [`https://www.${asciiSlug}.com/`, `https://${asciiSlug}.com/`];
      for (const candidate of candidates) {
        try {
          const parsed = new URL(candidate);
          if (isRestrictedNetworkHost(parsed.hostname)) continue;
          const resolved = await dns.lookup(parsed.hostname, { all: true });
          if (resolved.length === 0 || resolved.some((a) => isRestrictedNetworkHost(a.address))) {
            continue;
          }
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 3000);
          try {
            const resp = await fetch(candidate, {
              method: 'HEAD',
              redirect: 'follow',
              signal: ctrl.signal,
              headers: { 'User-Agent': 'Mozilla/5.0 (compatible; NawaBot/1.0)' },
            });
            clearTimeout(timer);
            if (resp.ok || (resp.status >= 300 && resp.status < 405)) {
              const finalUrl = sanitizeExternalUrl(resp.url || candidate);
              if (finalUrl) return finalUrl;
            }
          } catch {
            clearTimeout(timer);
          }
        } catch {
          // DNS failed; fall back to search below
        }
      }
    }

    // Search fallback via DuckDuckGo HTML for Arabic or non-.com site names
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      const q = `${clean} official site موقع`;
      const ddgUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`;
      const resp = await fetch(ddgUrl, {
        method: 'GET',
        signal: ctrl.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          'Accept-Language': 'ar,en-US;q=0.9,en;q=0.8',
        },
      });
      clearTimeout(timer);
      if (resp.ok) {
        const html = await resp.text();
        const linkRegex = /<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"/gi;
        let m: RegExpExecArray | null;
        while ((m = linkRegex.exec(html)) !== null) {
          let rawHref = m[1] || '';
          const uddgMatch = rawHref.match(/[?&]uddg=([^&]+)/);
          if (uddgMatch) {
            try {
              rawHref = decodeURIComponent(uddgMatch[1]);
            } catch {
              // keep rawHref
            }
          }
          const safe = normalizeWebUrlInput(rawHref) || sanitizeExternalUrl(rawHref);
          if (safe && !/duckduckgo\.com/i.test(safe)) {
            return safe;
          }
        }
      }
    } catch {
      // Ignore search fallback error
    }

    // Best-effort .com fallback for clean ASCII slugs if network search is blocked
    if (asciiSlug.length >= 2 && asciiSlug === clean.toLowerCase().replace(/\s+/g, '')) {
      return `https://www.${asciiSlug}.com/`;
    }
    return null;
  }

  async function safeFetchExternalUrlSummary(rawUrl: string): Promise<{
    url: string;
    pageTitle?: string;
    excerpt?: string;
    blockedReason?: string;
  }> {
    let currentUrl = sanitizeExternalUrl(rawUrl);
    if (!currentUrl) {
      return { url: rawUrl, blockedReason: 'الرابط غير صالح.' };
    }

    for (let hop = 0; hop < 3; hop++) {
      let parsed: URL;
      try {
        parsed = new URL(currentUrl);
      } catch {
        return { url: currentUrl, blockedReason: 'الرابط غير صالح.' };
      }
      if (isRestrictedNetworkHost(parsed.hostname)) {
        return { url: currentUrl, blockedReason: 'العنوان محظور أمنياً.' };
      }

      try {
        const resolved = await dns.lookup(parsed.hostname, { all: true });
        if (resolved.some((addr) => isRestrictedNetworkHost(addr.address))) {
          return { url: currentUrl, blockedReason: 'العنوان يشير إلى شبكة خاصة محظورة.' };
        }
      } catch {
        // Proceed cleanly to fetch error handling if DNS unavailable in test sandbox
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 6500);
      try {
        const resp = await fetch(currentUrl, {
          method: 'GET',
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            'User-Agent': 'NawaAssistant/1.0 (+https://nawa.app)',
            Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8',
          },
        });
        clearTimeout(timeout);

        if (resp.status >= 300 && resp.status < 400) {
          const location = resp.headers.get('location');
          if (!location) break;
          const nextSafe = sanitizeExternalUrl(new URL(location, currentUrl).toString());
          if (!nextSafe) {
            return { url: currentUrl, blockedReason: 'تحويل إلى رابط غير صالح.' };
          }
          currentUrl = nextSafe;
          continue;
        }

        if (!resp.ok) {
          return { url: currentUrl };
        }

        const contentType = resp.headers.get('content-type') || '';
        if (!contentType.includes('text/') && !contentType.includes('html') && !contentType.includes('json')) {
          return { url: currentUrl };
        }

        const rawBody = (await resp.text()).slice(0, 120_000);
        const titleMatch = rawBody.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
        const pageTitle = titleMatch
          ? titleMatch[1].replace(/\s+/g, ' ').trim().slice(0, 140)
          : undefined;
        const cleanText = rawBody
          .replace(/<script[\s\S]*?<\/script>/gi, ' ')
          .replace(/<style[\s\S]*?<\/style>/gi, ' ')
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 3200);

        return {
          url: currentUrl,
          pageTitle,
          excerpt: cleanText,
        };
      } catch {
        clearTimeout(timeout);
        return { url: currentUrl };
      }
    }

    return { url: currentUrl };
  }

  async function fetchReadableFallbackForUrl(
    verifiedPublicUrl: string
  ): Promise<{
    title?: string;
    excerpt?: string;
    links?: Array<{ text: string; url: string }>;
  }> {
    try {
      const parsed = new URL(verifiedPublicUrl);
      if (isRestrictedNetworkHost(parsed.hostname)) return {};
    } catch {
      return {};
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 7500);
    try {
      const readerUrl = `https://r.jina.ai/${verifiedPublicUrl}`;
      const resp = await fetch(readerUrl, {
        method: 'GET',
        signal: controller.signal,
        headers: {
          Accept: 'text/plain',
          'User-Agent': 'Mozilla/5.0 (compatible; NawaReader/1.0)',
        },
      });
      if (!resp.ok) return {};
      const text = (await resp.text()).slice(0, 12_000).trim();
      if (!text) return {};
      if (
        /(Warning:\s*Target URL returned error|You've been blocked by network security|Just a moment\.\.\.|Attention Required|Enable JavaScript and cookies)/i.test(
          text
        )
      ) {
        return {};
      }
      const titleMatch = text.match(/^Title:[ \t]*([^\r\n]+)$/m);
      const rawTitle = titleMatch?.[1]?.trim();
      const safeTitle =
        rawTitle && !/^URL Source:/i.test(rawTitle)
          ? rawTitle.slice(0, 140)
          : undefined;

      const links: Array<{ text: string; url: string }> = [];
      const seenLinks = new Set<string>();
      const mdLinkRegex = /(?<!!)\[([^\]]{2,80})\]\((https?:\/\/[^\s)]+)\)/g;
      let lm: RegExpExecArray | null;
      while ((lm = mdLinkRegex.exec(text)) !== null && links.length < 10) {
        const cleanLink = sanitizeExternalUrl(lm[2]);
        const cleanLabel = lm[1].replace(/\s+/g, ' ').trim();
        if (cleanLink && cleanLabel && !seenLinks.has(cleanLink)) {
          seenLinks.add(cleanLink);
          links.push({ text: cleanLabel, url: cleanLink });
        }
      }

      const cleanedBody = text
        .replace(/^Title:.*$/gm, '')
        .replace(/^URL Source:.*$/gm, '')
        .replace(/^Published Time:.*$/gm, '')
        .replace(/^Markdown Content:[ \t]*/gm, '')
        .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .trim()
        .slice(0, 2600);
      return {
        title: safeTitle,
        excerpt: cleanedBody || undefined,
        links: links.length > 0 ? links : undefined,
      };
    } catch {
      return {};
    } finally {
      clearTimeout(timeout);
    }
  }

  async function buildFallbackWebpageResult(
    verifiedPublicUrl: string,
    note: string,
    seedTitle?: string
  ): Promise<{
    url: string;
    pageTitle: string;
    preparedHtml: string;
    domOutline: WebpageDomOutline;
  }> {
    const readable = await fetchReadableFallbackForUrl(verifiedPublicUrl);
    let host = verifiedPublicUrl;
    try {
      host = new URL(verifiedPublicUrl).hostname;
    } catch {
      // keep verifiedPublicUrl
    }
    const pageTitle = readable.title || seedTitle || host;
    const preparedHtml = buildFallbackBrowserShellHtml(verifiedPublicUrl, {
      title: pageTitle,
      excerpt: readable.excerpt,
      note,
      links: readable.links,
    });
    const domOutline = extractWebpageDomOutline(preparedHtml, verifiedPublicUrl);
    return {
      url: verifiedPublicUrl,
      pageTitle: domOutline.title || pageTitle,
      preparedHtml,
      domOutline,
    };
  }

  async function safeFetchWebpageHtml(rawUrl: string): Promise<{
    url: string;
    pageTitle?: string;
    preparedHtml?: string;
    rawHtml?: string;
    domOutline?: WebpageDomOutline;
    blockedReason?: string;
    statusCode?: number;
  }> {
    let currentUrl = normalizeWebUrlInput(rawUrl) || sanitizeExternalUrl(rawUrl);
    if (!currentUrl) {
      return { url: rawUrl, blockedReason: 'الرابط غير صالح أو غير مدعوم.', statusCode: 400 };
    }

    for (let hop = 0; hop < 6; hop++) {
      let parsed: URL;
      try {
        parsed = new URL(currentUrl);
      } catch {
        return { url: currentUrl, blockedReason: 'صيغة الرابط غير صالحة.', statusCode: 400 };
      }
      if (isRestrictedNetworkHost(parsed.hostname)) {
        return { url: currentUrl, blockedReason: 'العنوان محظور أمنياً (شبكة محلية أو خاصة).', statusCode: 403 };
      }

      try {
        const resolved = await dns.lookup(parsed.hostname, { all: true });
        if (resolved.some((addr) => isRestrictedNetworkHost(addr.address))) {
          return { url: currentUrl, blockedReason: 'العنوان يشير إلى شبكة خاصة محظورة.', statusCode: 403 };
        }
      } catch {
        // Proceed to fetch attempt if DNS lookup fails in sandboxed environment
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 12000);
      try {
        const resp = await fetch(currentUrl, {
          method: 'GET',
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            Accept:
              'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
            'Accept-Language': 'ar,en-US;q=0.9,en;q=0.8',
            'Sec-Fetch-Dest': 'document',
            'Sec-Fetch-Mode': 'navigate',
            'Sec-Fetch-Site': 'none',
            'Upgrade-Insecure-Requests': '1',
          },
        });
        clearTimeout(timeout);

        if (resp.status >= 300 && resp.status < 400) {
          const location = resp.headers.get('location');
          if (!location) break;
          const nextSafe = sanitizeExternalUrl(new URL(location, currentUrl).toString());
          if (!nextSafe) {
            return { url: currentUrl, blockedReason: 'تحويل إلى رابط غير صالح.', statusCode: 400 };
          }
          if (isRestrictedNetworkHost(new URL(nextSafe).hostname)) {
            return { url: nextSafe, blockedReason: 'تحويل محظور أمنياً إلى شبكة خاصة.', statusCode: 403 };
          }
          currentUrl = nextSafe;
          continue;
        }

        const contentType = resp.headers.get('content-type') || '';
        const cfBlocked = resp.headers.get('cf-mitigated') === 'challenge';
        const isHtmlLike =
          !contentType ||
          contentType.includes('text/html') ||
          contentType.includes('application/xhtml+xml') ||
          contentType.includes('text/plain');

        if (!resp.ok || cfBlocked || !isHtmlLike) {
          return await buildFallbackWebpageResult(
            currentUrl,
            !resp.ok
              ? `هذا الموقع يقيّد الجلب المباشر (HTTP ${resp.status})؛ جهّزت نواة نسخة تفاعلية قابلة للتعديل الكامل مع رابط الموقع الأصلي.`
              : `نوع محتوى الرابط (${contentType || 'محمي'}) لا يتيح حقن HTML مباشر؛ تم تجهيز صفحة تفاعلية قابلة للتعديل.`
          );
        }

        const rawBody = (await resp.text()).slice(0, 260_000);
        const looksLikeChallenge =
          rawBody.length < 3500 &&
          /(just a moment|attention required|enable javascript and cookies|cf-browser-verification)/i.test(
            rawBody
          );
        if (looksLikeChallenge || !rawBody.trim()) {
          return await buildFallbackWebpageResult(
            currentUrl,
            'الموقع يفرض تحقق متصفح تلقائياً؛ جهّزت نواة نسخة تفاعلية حية قابلة للتعديل مع رابط الموقع الأصلي.'
          );
        }

        const domOutline = extractWebpageDomOutline(rawBody, currentUrl);
        const preparedHtml = prepareFetchedWebpageHtml(rawBody, currentUrl);
        return {
          url: currentUrl,
          pageTitle: domOutline.title,
          preparedHtml,
          rawHtml: rawBody,
          domOutline,
        };
      } catch {
        clearTimeout(timeout);
        return await buildFallbackWebpageResult(
          currentUrl,
          'تعذر تحميل كود المصدر الكامل مباشرة من الخادم؛ جهّزت نواة نسخة تفاعلية قابلة للتعديل مع رابط الموقع الأصلي.'
        );
      }
    }

    return await buildFallbackWebpageResult(
      currentUrl,
      'تجاوز الموقع عدد التحويلات المعتاد؛ جهّزت نواة نسخة تفاعلية قابلة للتعديل مع رابط الموقع الأصلي.'
    );
  }

  app.post('/api/webpage/fetch', async (req: Request, res: Response) => {
    try {
      const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
      const safeUrl = normalizeWebUrlInput(rawUrl) || sanitizeExternalUrl(rawUrl);
      if (!safeUrl) {
        res.status(400).json({ error: 'يرجى إدخال رابط ويب صحيح مثل example.com أو https://example.com.' });
        return;
      }

      const fetched = await safeFetchWebpageHtml(safeUrl);
      if (fetched.blockedReason || !fetched.preparedHtml) {
        res.status(fetched.statusCode || 502).json({
          error: fetched.blockedReason || 'تعذر جلب صفحة الويب للمعاينة.',
        });
        return;
      }

      res.json({
        ok: true,
        url: fetched.url,
        title: fetched.pageTitle || fetched.url,
        htmlCode: fetched.preparedHtml,
        artifactId: `browser-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        outline: fetched.domOutline,
      });
    } catch {
      res.status(500).json({ error: 'حدث خطأ أثناء تجهيز صفحة المتصفح للتعديل.' });
    }
  });

  function setPublicCors(res: Response) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept');
  }

  interface ExternalBrowserSession {
    sessionId: string;
    url: string;
    title: string;
    htmlCode: string;
    originalHtml?: string;
    hasEdits: boolean;
    updatedAt: number;
    note?: string;
    pendingOps: Array<{ id: string; edits: WebpageEditOperation[]; createdAt: number }>;
  }

  const extSessionsFile = path.join(dataDir, 'ext-sessions.json');
  const externalBrowserSessions = new Map<string, ExternalBrowserSession>();
  const externalBridgeSockets = new Map<string, Set<WebSocket>>();

  function loadPersistedExternalSessions() {
    try {
      if (!fs.existsSync(extSessionsFile)) return;
      const raw = fs.readFileSync(extSessionsFile, 'utf-8');
      const parsed = JSON.parse(raw) as Record<string, ExternalBrowserSession>;
      if (!parsed || typeof parsed !== 'object') return;
      for (const [sid, sess] of Object.entries(parsed)) {
        if (sess && typeof sess.htmlCode === 'string' && sess.htmlCode.trim()) {
          externalBrowserSessions.set(sid, sess);
        }
      }
    } catch {
      // Ignore corrupt session cache
    }
  }

  function persistExternalSessions() {
    try {
      if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
      }
      const latestEntries = Array.from(externalBrowserSessions.entries())
        .sort((a, b) => (b[1]?.updatedAt || 0) - (a[1]?.updatedAt || 0))
        .slice(0, 60)
        .map(([sid, sess]) => [
          sid,
          {
            ...sess,
            originalHtml:
              sess.originalHtml && sess.originalHtml.length <= 120_000
                ? sess.originalHtml
                : undefined,
          },
        ]);
      fs.writeFileSync(
        extSessionsFile,
        JSON.stringify(Object.fromEntries(latestEntries)),
        'utf-8'
      );
    } catch {
      // Ignore disk write failure
    }
  }

  loadPersistedExternalSessions();

  function normalizeExtSessionId(raw: unknown): string {
    if (typeof raw === 'string') {
      const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '');
      if (cleaned.length >= 3 && cleaned.length <= 80) return cleaned;
    }
    return 'default-ext';
  }

  function buildDefaultExternalLandingHtml(sessionId: string): string {
    const raw = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>صفحة ويب تفاعلية — متصلة بالمحادثة</title>
  <style>
    body { font-family: system-ui, -apple-system, Tahoma, sans-serif; margin: 0; padding: 32px 20px; background: #f8fafc; color: #0f172a; line-height: 1.7; }
    .card { max-width: 720px; margin: 0 auto; background: #fff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 24px; }
    h1 { margin: 0 0 10px; font-size: 24px; color: #0f766e; }
    p { margin: 0 0 16px; color: #475569; }
    .links { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 16px; }
    .links a { display: inline-block; padding: 8px 14px; border-radius: 10px; background: #eff6ff; color: #1d4ed8; text-decoration: none; font-weight: 600; font-size: 13px; border: 1px solid #bfdbfe; }
    .links a:hover { background: #dbeafe; }
  </style>
</head>
<body>
  <main class="card">
    <h1>صفحة تفاعلية متصلة بالمحادثة</h1>
    <p>أرسل أي رابط موقع أو أي تعديل تريده في المحادثة الرئيسية وسيظهر التحديث هنا مباشرة داخل متصفح هاتفك.</p>
    <div class="links">
      <a href="https://www.google.com/">بحث Google</a>
      <a href="https://ar.wikipedia.org/">ويكيبيديا العربية</a>
      <a href="https://example.com/">صفحة Example.com</a>
    </div>
  </main>
</body>
</html>`;
    return wrapHtmlWithNawaBridge(raw, sessionId, true);
  }

  function broadcastExternalSession(session: ExternalBrowserSession, navigated = false) {
    const sockets = externalBridgeSockets.get(session.sessionId);
    if (!sockets || sockets.size === 0) return;
    const payload = JSON.stringify({
      type: 'session_update',
      navigated,
      session: {
        sessionId: session.sessionId,
        url: session.url,
        title: session.title,
        htmlCode: session.htmlCode,
        hasOriginal: Boolean(session.originalHtml),
        hasEdits: session.hasEdits,
        updatedAt: session.updatedAt,
        note: session.note,
      },
    });
    for (const ws of sockets) {
      if (ws.readyState === ws.OPEN) {
        try {
          ws.send(payload);
        } catch {
          // Ignore individual socket failure
        }
      }
    }
  }

  function upsertExternalSession(params: {
    sessionId: string;
    url?: string;
    title?: string;
    htmlCode: string;
    originalHtml?: string;
    hasEdits?: boolean;
    note?: string;
    pendingEdits?: WebpageEditOperation[];
    navigated?: boolean;
  }): ExternalBrowserSession {
    const sid = normalizeExtSessionId(params.sessionId);
    const prev = externalBrowserSessions.get(sid);
    const now = Date.now();
    const pendingOps = prev?.pendingOps ? [...prev.pendingOps] : [];
    if (params.pendingEdits && params.pendingEdits.length > 0) {
      pendingOps.push({
        id: `op-${now}-${Math.random().toString(36).slice(2, 6)}`,
        edits: params.pendingEdits,
        createdAt: now,
      });
    }
    const next: ExternalBrowserSession = {
      sessionId: sid,
      url: params.url ?? prev?.url ?? '',
      title: params.title ?? prev?.title ?? 'متصفح الهاتف الخارجي',
      htmlCode: params.htmlCode,
      originalHtml:
        params.originalHtml ??
        prev?.originalHtml ??
        (params.htmlCode.length <= 220_000 ? params.htmlCode : undefined),
      hasEdits: params.hasEdits ?? prev?.hasEdits ?? false,
      updatedAt: now,
      note: params.note,
      pendingOps: pendingOps.slice(-25),
    };
    if (externalBrowserSessions.size > 120 && !externalBrowserSessions.has(sid)) {
      const oldestKey = externalBrowserSessions.keys().next().value;
      if (oldestKey) externalBrowserSessions.delete(oldestKey);
    }
    externalBrowserSessions.set(sid, next);
    persistExternalSessions();
    broadcastExternalSession(next, Boolean(params.navigated));
    return next;
  }

  async function fetchExternalSessionPage(
    rawUrl: string,
    sessionId: string
  ): Promise<{
    ok: boolean;
    url: string;
    title: string;
    htmlCode?: string;
    error?: string;
    statusCode?: number;
  }> {
    const safeUrl =
      normalizeWebUrlInput(rawUrl) ||
      sanitizeExternalUrl(rawUrl) ||
      resolveKnownSiteAliasUrl(rawUrl);
    if (!safeUrl) {
      return {
        ok: false,
        url: rawUrl,
        title: rawUrl,
        error: 'يرجى إدخال رابط ويب صحيح مثل example.com أو https://example.com.',
        statusCode: 400,
      };
    }
    const fetched = await safeFetchWebpageHtml(safeUrl);
    if (fetched.blockedReason) {
      return {
        ok: false,
        url: fetched.url,
        title: fetched.url,
        error: fetched.blockedReason,
        statusCode: fetched.statusCode || 403,
      };
    }
    const proxyHtml = fetched.rawHtml
      ? rewriteHtmlForExternalProxy(fetched.rawHtml, fetched.url, sessionId)
      : wrapHtmlWithNawaBridge(
          fetched.preparedHtml || buildFallbackBrowserShellHtml(fetched.url),
          sessionId,
          true
        );
    return {
      ok: true,
      url: fetched.url,
      title: fetched.pageTitle || fetched.url,
      htmlCode: proxyHtml,
    };
  }

  // Legacy /ext-browser links redirect straight to the real external URL
  app.get('/ext-browser', (req: Request, res: Response) => {
    const sid = normalizeExtSessionId(req.query.session);
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const safeExplicit = rawUrl
      ? normalizeWebUrlInput(rawUrl) || sanitizeExternalUrl(rawUrl) || resolveKnownSiteAliasUrl(rawUrl)
      : null;
    if (safeExplicit) {
      res.redirect(safeExplicit);
      return;
    }
    const session = externalBrowserSessions.get(sid);
    const safeSessionUrl = session?.url ? sanitizeExternalUrl(session.url) : null;
    res.redirect(safeSessionUrl || 'https://www.google.com/');
  });

  // Legacy /live-page/:sessionId links redirect straight to the real external URL
  app.get('/live-page/:sessionId', (req: Request, res: Response) => {
    const sid = normalizeExtSessionId(req.params.sessionId);
    const session = externalBrowserSessions.get(sid);
    const safeSessionUrl = session?.url ? sanitizeExternalUrl(session.url) : null;
    res.redirect(safeSessionUrl || 'https://www.google.com/');
  });

  app.options('/api/ext-browser/*', (_req, res) => {
    setPublicCors(res);
    res.status(204).end();
  });

  app.get('/api/ext-browser/session/:sessionId', (req: Request, res: Response) => {
    const sid = normalizeExtSessionId(req.params.sessionId);
    const since = Number(req.query.since || 0);
    const session = externalBrowserSessions.get(sid);
    if (!session) {
      res.json({ changed: false, session: null });
      return;
    }
    if (since && session.updatedAt <= since) {
      res.json({ changed: false });
      return;
    }
    res.json({
      changed: true,
      session: {
        sessionId: session.sessionId,
        url: session.url,
        title: session.title,
        htmlCode: session.htmlCode,
        hasOriginal: Boolean(session.originalHtml),
        hasEdits: session.hasEdits,
        updatedAt: session.updatedAt,
        note: session.note,
      },
    });
  });

  app.post('/api/ext-browser/navigate', async (req: Request, res: Response) => {
    try {
      const sid = normalizeExtSessionId(req.body?.sessionId);
      const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
      const fetched = await fetchExternalSessionPage(rawUrl, sid);
      if (!fetched.ok || !fetched.htmlCode) {
        res.status(fetched.statusCode || 400).json({ error: fetched.error || 'تعذر فتح الرابط.' });
        return;
      }
      const session = upsertExternalSession({
        sessionId: sid,
        url: fetched.url,
        title: fetched.title,
        htmlCode: fetched.htmlCode,
        originalHtml: fetched.htmlCode,
        hasEdits: false,
        note: `تم الانتقال إلى ${fetched.title}`,
        navigated: true,
      });
      res.json({
        ok: true,
        sessionId: sid,
        url: session.url,
        title: session.title,
        htmlCode: session.htmlCode,
        hasOriginal: Boolean(session.originalHtml),
        updatedAt: session.updatedAt,
      });
    } catch {
      res.status(500).json({ error: 'تعذر تحميل الصفحة في المتصفح الخارجي.' });
    }
  });

  app.post('/api/ext-browser/sync', (req: Request, res: Response) => {
    setPublicCors(res);
    const sid = normalizeExtSessionId(req.body?.sessionId);
    const htmlCode = typeof req.body?.htmlCode === 'string' ? req.body.htmlCode.slice(0, 320_000) : '';
    const url = typeof req.body?.url === 'string' ? sanitizeExternalUrl(req.body.url) || req.body.url : undefined;
    const title = typeof req.body?.title === 'string' ? req.body.title.slice(0, 140) : undefined;
    if (!htmlCode.trim()) {
      res.status(400).json({ error: 'محتوى HTML مطلوب للمزامنة.' });
      return;
    }
    const wrapped = wrapHtmlWithNawaBridge(htmlCode, sid, true);
    const session = upsertExternalSession({
      sessionId: sid,
      url,
      title,
      htmlCode: wrapped,
      hasEdits: true,
      note: 'تم حفظ التعديلات المباشرة',
    });
    res.json({ ok: true, updatedAt: session.updatedAt });
  });

  app.post('/api/ext-browser/reset', (req: Request, res: Response) => {
    const sid = normalizeExtSessionId(req.body?.sessionId);
    const prev = externalBrowserSessions.get(sid);
    if (!prev || !prev.originalHtml) {
      res.status(404).json({ error: 'لا توجد نسخة أصلية لهذه الجلسة.' });
      return;
    }
    const session = upsertExternalSession({
      sessionId: sid,
      url: prev.url,
      title: prev.title,
      htmlCode: prev.originalHtml,
      originalHtml: prev.originalHtml,
      hasEdits: false,
      note: 'تمت استعادة الصفحة الأصلية',
    });
    res.json({
      ok: true,
      url: session.url,
      title: session.title,
      htmlCode: session.htmlCode,
      hasOriginal: true,
      updatedAt: session.updatedAt,
    });
  });

  app.get('/api/ext-browser/pending-ops/:sessionId', (req: Request, res: Response) => {
    setPublicCors(res);
    const sid = normalizeExtSessionId(req.params.sessionId);
    const since = Number(req.query.since || 0);
    const session = externalBrowserSessions.get(sid);
    if (!session) {
      res.json({ ops: [] });
      return;
    }
    const ops = session.pendingOps.filter((op) => op.createdAt > since);
    res.json({ ops, now: Date.now() });
  });

  app.get('/api/ext-browser/bookmarklet.js', (req: Request, res: Response) => {
    setPublicCors(res);
    const sid = normalizeExtSessionId(req.query.session);
    const proto =
      typeof req.headers['x-forwarded-proto'] === 'string'
        ? req.headers['x-forwarded-proto'].split(',')[0].trim()
        : req.protocol || 'https';
    const host = req.get('host') || 'localhost:3000';
    const origin = `${proto}://${host}`;
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.send(`(function(){
  if(window.__nawaExtBookmarkletActive){return;}
  window.__nawaExtBookmarkletActive=true;
  var ORIGIN=${JSON.stringify(origin)};
  var SID=${JSON.stringify(sid)};
  var lastTs=Date.now()-15000;
  var seenOps={};
  function replaceTxt(root,target,nextVal){
    if(!root||!target)return;
    var w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
    var n;
    while((n=w.nextNode())){
      if(n.nodeValue&&n.nodeValue.indexOf(target)!==-1){
        n.nodeValue=n.nodeValue.split(target).join(nextVal||'');
      }
    }
  }
  function applyOp(op){
    if(!op||!Array.isArray(op.edits))return;
    op.edits.forEach(function(e){
      try{
        if(e.type==='inject_css'&&e.value){
          var s=document.createElement('style');s.textContent=e.value;document.head.appendChild(s);
        }else if(e.type==='set_title'&&e.value){
          document.title=e.value;
        }else if(e.type==='replace_text'&&e.targetText){
          var scope=e.selector?document.querySelectorAll(e.selector):[document.body];
          if(!scope||!scope.length)scope=[document.body];
          scope.forEach(function(el){replaceTxt(el,e.targetText,e.value||'');});
        }else if(e.type==='set_text'&&e.selector){
          document.querySelectorAll(e.selector).forEach(function(el){el.textContent=e.value||'';});
        }else if(e.type==='set_html'&&e.selector){
          document.querySelectorAll(e.selector).forEach(function(el){el.innerHTML=e.value||'';});
        }else if(e.type==='set_style'&&e.selector&&e.styleProp){
          document.querySelectorAll(e.selector).forEach(function(el){el.style[e.styleProp]=e.value==null?'':String(e.value);});
        }else if(e.type==='set_attr'&&e.selector&&e.attr&&!/^on/i.test(e.attr)){
          document.querySelectorAll(e.selector).forEach(function(el){
            if(e.value==null){el.removeAttribute(e.attr);}else{el.setAttribute(e.attr,String(e.value));}
          });
        }else if(e.type==='rewrite_links'&&e.value){
          document.querySelectorAll(e.selector||'a[href]').forEach(function(el){
            var cur=el.getAttribute('href')||'';
            if(!e.targetText||cur.indexOf(e.targetText)!==-1||(el.textContent||'').indexOf(e.targetText)!==-1){
              el.setAttribute('href',e.value);
            }
          });
        }else if(e.type==='remove_element'&&e.selector){
          document.querySelectorAll(e.selector).forEach(function(el){el.remove();});
        }else if(e.type==='insert_html'&&e.value){
          var host=e.selector?document.querySelector(e.selector):document.body;
          if(host)host.insertAdjacentHTML(e.position||'beforeend',e.value);
        }else if(e.type==='run_js'&&e.value){
          (new Function(e.value))();
        }
      }catch(_){}
    });
  }
  setInterval(function(){
    fetch(ORIGIN+'/api/ext-browser/pending-ops/'+encodeURIComponent(SID)+'?since='+lastTs)
      .then(function(r){return r.ok?r.json():null;})
      .then(function(d){
        if(d&&Array.isArray(d.ops)&&d.ops.length){
          d.ops.forEach(function(op){
            if(op.createdAt>lastTs)lastTs=op.createdAt;
            if(op.id&&seenOps[op.id])return;
            if(op.id)seenOps[op.id]=true;
            applyOp(op);
          });
        }
      }).catch(function(){});
  },2000);
})();`);
  });

  app.post('/api/ext-browser/command', (_req: Request, res: Response) => {
    res.status(410).json({
      error: 'تمت إزالة المتصفح الداخلي؛ أرسل أوامر المواقع في المحادثة الرئيسية لفتحها في متصفح هاتفك الخارجي.',
    });
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  app.options('/api/agent/*', (_req, res) => {
    setPublicCors(res);
    res.status(204).end();
  });

  app.options('/train/*', (_req, res) => {
    setPublicCors(res);
    res.status(204).end();
  });

  const tmpUploadDir = path.resolve(dataDir, 'tmp-uploads');
  const SAFE_UPLOAD_ID = /^[a-zA-Z0-9_-]{6,64}$/;
  const MAX_UPLOAD_CHUNKS = 500;

  function resolveSafeUploadChunkDir(uploadId: string): string | null {
    if (!SAFE_UPLOAD_ID.test(uploadId)) return null;
    const resolved = path.resolve(tmpUploadDir, uploadId);
    if (!resolved.startsWith(tmpUploadDir + path.sep)) return null;
    return resolved;
  }

  app.post(
    '/api/media/upload-chunk',
    express.raw({ type: '*/*', limit: '6mb' }),
    (req: Request, res: Response) => {
      try {
        const uploadId = String(req.query.uploadId || '').trim();
        const index = Number(req.query.index);
        const chunkDir = resolveSafeUploadChunkDir(uploadId);
        if (
          !chunkDir ||
          !Number.isInteger(index) ||
          index < 0 ||
          index >= MAX_UPLOAD_CHUNKS
        ) {
          res.status(400).json({ error: 'بيانات الجزء المرفوع غير صالحة.' });
          return;
        }
        const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        if (buf.length === 0) {
          res.status(400).json({ error: 'حجم الجزء المرفوع فارغ.' });
          return;
        }
        fs.mkdirSync(chunkDir, { recursive: true });
        fs.writeFileSync(path.join(chunkDir, `${index}.part`), buf);
        res.json({ ok: true, index, bytes: buf.length });
      } catch {
        res.status(500).json({ error: 'تعذر حفظ جزء الملف على الخادم.' });
      }
    }
  );

  app.post('/api/media/upload-chunk-json', (req: Request, res: Response) => {
    try {
      const uploadId = String(req.body?.uploadId || '').trim();
      const index = Number(req.body?.index);
      const rawData = typeof req.body?.data === 'string' ? req.body.data.trim() : '';
      const chunkDir = resolveSafeUploadChunkDir(uploadId);
      if (
        !chunkDir ||
        !Number.isInteger(index) ||
        index < 0 ||
        index >= MAX_UPLOAD_CHUNKS ||
        !rawData ||
        rawData.length > 8_500_000
      ) {
        res.status(400).json({ error: 'بيانات الجزء المرفوع غير صالحة.' });
        return;
      }
      const buf = Buffer.from(rawData, 'base64');
      if (buf.length === 0) {
        res.status(400).json({ error: 'حجم الجزء المرفوع فارغ.' });
        return;
      }
      fs.mkdirSync(chunkDir, { recursive: true });
      fs.writeFileSync(path.join(chunkDir, `${index}.part`), buf);
      res.json({ ok: true, index, bytes: buf.length });
    } catch {
      res.status(500).json({ error: 'تعذر حفظ جزء الملف على الخادم.' });
    }
  });

  function cleanupStaleTempUploads() {
    try {
      if (!fs.existsSync(tmpUploadDir)) return;
      const now = Date.now();
      for (const entry of fs.readdirSync(tmpUploadDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const fullPath = path.join(tmpUploadDir, entry.name);
        try {
          const stat = fs.statSync(fullPath);
          if (now - stat.mtimeMs > 30 * 60 * 1000) {
            fs.rmSync(fullPath, { recursive: true, force: true });
          }
        } catch {
          // Ignore individual stat/rm errors
        }
      }
    } catch {
      // Ignore cleanup errors
    }
  }

  app.post('/api/media/upload-complete', async (req: Request, res: Response) => {
    cleanupStaleTempUploads();
    const uploadId = String(req.body?.uploadId || '').trim();
    const totalChunks = Number(req.body?.totalChunks);
    const rawMimeType = String(req.body?.mimeType || 'application/octet-stream');
    const mimeType = normalizeServerCompatibleMime(rawMimeType);
    const rawFileName = String(req.body?.name || 'media').trim();
    const safeDisplayName = rawFileName.replace(/[^\w.-]/g, '_').slice(0, 60) || 'media';
    const chunkDir = resolveSafeUploadChunkDir(uploadId);

    try {
      if (
        !chunkDir ||
        !Number.isInteger(totalChunks) ||
        totalChunks <= 0 ||
        totalChunks > MAX_UPLOAD_CHUNKS ||
        (!mimeType.startsWith('image/') && !mimeType.startsWith('video/'))
      ) {
        res.status(400).json({ error: 'معلومات اكتمال الرفع غير صالحة.' });
        return;
      }

      const ai = getGeminiClient();
      const buffers: Buffer[] = [];
      for (let i = 0; i < totalChunks; i++) {
        const partPath = path.join(chunkDir, `${i}.part`);
        if (!fs.existsSync(partPath)) {
          res.status(400).json({ error: `الجزء رقم ${i} مفقود.` });
          return;
        }
        buffers.push(fs.readFileSync(partPath));
      }

      const fullBuffer = Buffer.concat(buffers);
      const blob = new Blob([fullBuffer], { type: mimeType });
      const uploaded = await ai.files.upload({
        file: blob,
        config: {
          mimeType,
          displayName: safeDisplayName,
        },
      });

      let activeFile = uploaded;
      let attempts = 0;
      // Short 2s check so small media returns ACTIVE immediately while large videos move to /api/media/upload-status polling
      while (activeFile.state === 'PROCESSING' && attempts < 2) {
        await new Promise((r) => setTimeout(r, 1000));
        if (!activeFile.name) break;
        activeFile = await ai.files.get({ name: activeFile.name });
        attempts++;
      }

      if (activeFile.state === 'FAILED' || !activeFile.uri) {
        res.status(502).json({ error: 'تعذر تجهيز الوسائط للمعالجة.' });
        return;
      }

      res.json({
        fileUri: activeFile.uri,
        mimeType: activeFile.mimeType || mimeType,
        geminiFileName: activeFile.name || undefined,
        state: activeFile.state || 'ACTIVE',
      });
    } catch (error) {
      const mapped = mapApiError(error);
      res.status(mapped.status).json({ error: mapped.message });
    } finally {
      try {
        if (chunkDir && fs.existsSync(chunkDir)) {
          fs.rmSync(chunkDir, { recursive: true, force: true });
        }
      } catch {
        // Ignore cleanup errors
      }
    }
  });

  app.post('/api/media/upload-status', async (req: Request, res: Response) => {
    try {
      const geminiFileName = String(req.body?.geminiFileName || '').trim();
      if (!/^files\/[a-zA-Z0-9_-]{3,100}$/.test(geminiFileName)) {
        res.status(400).json({ error: 'معرّف الملف غير صالح.' });
        return;
      }
      const ai = getGeminiClient();
      const fileInfo = await ai.files.get({ name: geminiFileName });
      res.json({
        state: fileInfo.state || 'ACTIVE',
        fileUri: fileInfo.uri || undefined,
        mimeType: fileInfo.mimeType || undefined,
      });
    } catch (error) {
      const mapped = mapApiError(error);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  type IncomingAttachment = {
    kind?: 'image' | 'video';
    name?: string;
    mimeType?: string;
    data?: string;
    fileUri?: string;
    geminiFileName?: string;
  };

  function filterValidAttachments(attachments: unknown): IncomingAttachment[] {
    return (Array.isArray(attachments) ? attachments : []).filter(
      (att): att is IncomingAttachment => {
        if (!att || typeof (att as IncomingAttachment).mimeType !== 'string') {
          return false;
        }
        const normMime = normalizeServerCompatibleMime((att as IncomingAttachment).mimeType!);
        return (
          (normMime.startsWith('image/') || normMime.startsWith('video/')) &&
          ((typeof (att as IncomingAttachment).data === 'string' &&
            (att as IncomingAttachment).data!.length > 0) ||
            (typeof (att as IncomingAttachment).fileUri === 'string' &&
              (att as IncomingAttachment).fileUri!.startsWith('https://')))
        );
      }
    );
  }

  async function buildMediaParts(
    ai: GoogleGenAI,
    validAttachments: IncomingAttachment[],
    uploadedFileNames: string[]
  ): Promise<Part[]> {
    const parts: Part[] = [];
    for (const att of validAttachments.slice(0, 4)) {
      const mimeType = normalizeServerCompatibleMime(att.mimeType!);
      if (att.fileUri) {
        let resolvedUri = att.fileUri;
        let resolvedMime = mimeType;
        if (att.geminiFileName) {
          uploadedFileNames.push(att.geminiFileName);
          try {
            let fileInfo = await ai.files.get({ name: att.geminiFileName });
            let waitSteps = 0;
            while (fileInfo.state === 'PROCESSING' && waitSteps < 10) {
              await new Promise((r) => setTimeout(r, 1200));
              fileInfo = await ai.files.get({ name: att.geminiFileName });
              waitSteps++;
            }
            if (fileInfo.uri) resolvedUri = fileInfo.uri;
            if (fileInfo.mimeType) resolvedMime = fileInfo.mimeType;
          } catch {
            // Proceed with provided fileUri if status lookup fails transiently
          }
        }
        parts.push({
          fileData: {
            fileUri: resolvedUri,
            mimeType: resolvedMime,
          },
        });
        continue;
      }
      const base64Data = att.data!;
      if (base64Data.length <= 8_000_000) {
        parts.push({
          inlineData: {
            mimeType,
            data: base64Data,
          },
        });
      } else {
        const buffer = Buffer.from(base64Data, 'base64');
        const blob = new Blob([buffer], { type: mimeType });
        const uploaded = await ai.files.upload({
          file: blob,
          config: {
            mimeType,
            displayName: att.name || 'media',
          },
        });
        if (uploaded.name) {
          uploadedFileNames.push(uploaded.name);
        }
        let activeFile = uploaded;
        let attempts = 0;
        while (activeFile.state === 'PROCESSING' && attempts < 20) {
          await new Promise((r) => setTimeout(r, 1500));
          if (!activeFile.name) break;
          activeFile = await ai.files.get({ name: activeFile.name });
          attempts++;
        }
        if (activeFile.uri) {
          parts.push({
            fileData: {
              fileUri: activeFile.uri,
              mimeType: activeFile.mimeType || mimeType,
            },
          });
        }
      }
    }
    return parts;
  }

  const nawaCreativeTools: FunctionDeclaration[] = [
    {
      name: 'build_or_update_app_or_game',
      description:
        'يبني أو يعدّل لعبة تفاعلية كاملة أو تطبيقاً أو أداة حية تعمل مباشرة داخل معاينة تفاعلية في المحادثة. يدعم تعديل أي تطبيق/لعبة سابقة بتمرير نفس artifactId.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          artifactId: {
            type: Type.STRING,
            description: 'معرّف ثابت للعنصر؛ مرّر نفس المعرّف السابق عند تعديل تطبيق أو لعبة موجودة، أو أنشئ معرّفاً جديداً مثل app-1 أو game-snake.',
          },
          kind: {
            type: Type.STRING,
            enum: ['app', 'game', 'widget'],
            description: 'نوع المخرج التفاعلي.',
          },
          title: {
            type: Type.STRING,
            description: 'عنوان التطبيق أو اللعبة بالعربية.',
          },
          description: {
            type: Type.STRING,
            description: 'وصف قصير لكيفية الاستخدام أو اللعب.',
          },
          htmlCode: {
            type: Type.STRING,
            description:
              'مستند HTML5 كامل (<!doctype html>...) مع CSS و JavaScript متكاملين، تصميم متجاوب (RTL عربي)، يدعم اللمس ولوحة المفاتيح، ويستخدم window.nawaBridge?.sendState و window.nawaBridge?.onCommand للتفاعل الثنائي.',
          },
          quickCommands: {
            type: Type.ARRAY,
            description: 'اختياري: 2 إلى 4 أزرار أوامر سريعة تظهر في المعاينة (مثلاً ابدأ، إعادة ضبط، حركة).',
            items: {
              type: Type.OBJECT,
              properties: {
                label: { type: Type.STRING },
                action: {
                  type: Type.STRING,
                  enum: ['click', 'set_value', 'press_key', 'run_js', 'custom'],
                },
                selector: { type: Type.STRING },
                key: { type: Type.STRING },
                value: { type: Type.STRING },
                jsCode: { type: Type.STRING },
              },
              required: ['label', 'action'],
            },
          },
        },
        required: ['kind', 'title', 'htmlCode'],
      },
    },
    {
      name: 'interact_with_preview',
      description:
        'تستخدمها نواة للتفاعل المباشر مع تطبيق أو لعبة قيد التشغيل في المعاينة داخل المحادثة (الضغط على زر، إرسال مفتاح تحكم، تعديل حقل، أو تنفيذ أمر JS داخل المعاينة).',
      parameters: {
        type: Type.OBJECT,
        properties: {
          targetArtifactId: {
            type: Type.STRING,
            description: 'معرّف artifactId الخاص بالمعاينة المستهدفة من السياق.',
          },
          action: {
            type: Type.STRING,
            enum: [
              'click',
              'set_value',
              'press_key',
              'run_js',
              'read_state',
              'patch_element',
              'inject_css',
              'get_snapshot_html',
              'custom',
            ],
          },
          selector: {
            type: Type.STRING,
            description: 'اختياري: محدد CSS مثل #startBtn أو h1 أو body.',
          },
          key: {
            type: Type.STRING,
            description: 'اختياري: اسم المفتاح مثل ArrowRight أو Space أو Enter.',
          },
          value: {
            type: Type.STRING,
            description: 'اختياري: القيمة أو نص التعديل أو كود CSS.',
          },
          jsCode: {
            type: Type.STRING,
            description: 'اختياري: كود JS مختصر يُنفذ داخل iframe المعزول عند action=run_js.',
          },
          note: {
            type: Type.STRING,
            description: 'ملاحظة عربية قصيرة توضح ما فعلته نواة في المعاينة.',
          },
        },
        required: ['targetArtifactId', 'action'],
      },
    },
    {
      name: 'interact_with_webpage',
      description:
        'تستخدمها نواة لفتح أي موقع حقيقي وتنفيذ أي تفاعل داخله: الكتابة في أي خانة وإرسالها (fill)، تشغيل فيديو أو ملف وسائط أو فتح رابط الفيديو داخل الصفحة (play_media)، تفعيل أو إلغاء أي خيار أو مربع أو مفتاح تبديل (toggle / check / uncheck)، الضغط على أي زر أو رابط أو تبويب (click)، الاختيار من قائمة (select)، الضغط على مفتاح (press)، التمرير (scroll)، الرجوع خطوة للخلف (go_back)، التقدم للأمام (go_forward)، أو إعادة التحميل (reload). عند طلب الرجوع للخلف استخدمي go_back فقط بدون goto.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          note: {
            type: Type.STRING,
            description: 'وصف قصير بالعربية لما تنفذه نواة على الصفحة.',
          },
          actions: {
            type: Type.ARRAY,
            description: 'تسلسل خطوات التفاعل المطلوب تنفيذها على المتصفح الحقيقي.',
            items: {
              type: Type.OBJECT,
              properties: {
                type: {
                  type: Type.STRING,
                  enum: [
                    'goto',
                    'click',
                    'fill',
                    'toggle',
                    'check',
                    'uncheck',
                    'select',
                    'press',
                    'play_media',
                    'scroll',
                    'go_back',
                    'go_forward',
                    'reload',
                    'wait',
                    'run_js',
                  ],
                },
                url: { type: Type.STRING, description: 'الرابط عند type=goto.' },
                selector: { type: Type.STRING, description: 'اختياري: محدد CSS دقيق من عناصر الصفحة.' },
                targetText: { type: Type.STRING, description: 'اسم الزر أو تسمية الخانة أو عنوان الفيديو أو الخيار الظاهر.' },
                value: { type: Type.STRING, description: 'النص المراد كتابته (fill) أو القيمة المختارة (select) أو كود JS (run_js).' },
                submit: { type: Type.BOOLEAN, description: 'true لإرسال النموذج أو البحث بالضغط على Enter (اجعلها true عند البحث أو إدخال استعلام في محرك بحث).' },
                key: { type: Type.STRING, description: 'اسم المفتاح عند type=press مثل Enter أو Tab.' },
                direction: { type: Type.STRING, enum: ['down', 'up', 'top', 'bottom'] },
              },
              required: ['type'],
            },
          },
        },
        required: ['actions'],
      },
    },
    {
      name: 'analyze_or_transform_data',
      description:
        'يحلل البيانات أو ينشئ/يعدّل جدول بيانات تفاعلي قابل للتعديل والتصدير مع إحصائيات تلقائية ورسم بياني داخل المحادثة.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          artifactId: {
            type: Type.STRING,
            description: 'معرّف الجدول (استخدم نفس المعرّف السابق لتحديث جدول موجود).',
          },
          title: {
            type: Type.STRING,
            description: 'عنوان التحليل أو الجدول.',
          },
          summary: {
            type: Type.STRING,
            description: 'ملخص التحليل والنتائج الرئيسية.',
          },
          columns: {
            type: Type.ARRAY,
            description: 'أسماء الأعمدة بالترتيب.',
            items: { type: Type.STRING },
          },
          rowsJson: {
            type: Type.STRING,
            description: 'مصفوفة JSON صالحة من الكائنات تمثل الصفوف، مثلاً [{"المنتج":"هاتف","السعر":2000}].',
          },
          rawDataText: {
            type: Type.STRING,
            description: 'اختياري بديل: نص CSV أو JSON خام لتحويله وتحليله.',
          },
          insights: {
            type: Type.ARRAY,
            description: 'أهم 2 إلى 5 استنتاجات رقمية أو تحليلية.',
            items: { type: Type.STRING },
          },
          labelKey: {
            type: Type.STRING,
            description: 'اسم عمود التسمية للرسم البياني.',
          },
          valueKey: {
            type: Type.STRING,
            description: 'اسم العمود الرقمي للرسم البياني.',
          },
        },
        required: ['title'],
      },
    },
    {
      name: 'create_script_or_document',
      description:
        'تُستخدم عندما يطلب المستخدم كتابة سكربت برمجي أو كود أو نص أو مستند بأي صيغة (py, js, ts, html, css, sh, sql, json, yaml, csv, srt, vtt, md, txt, rtf, docx, pdf, zip). ضع الكود الكامل هنا لتظهر بطاقة الملف المخصصة.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING, description: 'عنوان السكربت أو المستند.' },
          filename: { type: Type.STRING, description: 'اسم الملف المقترح مع الامتداد مثل app.py أو report.docx.' },
          format: { type: Type.STRING, description: 'صيغة الملف بدون نقطة مثل py, js, docx, pdf, srt, json, md, txt.' },
          content: { type: Type.STRING, description: 'المحتوى الكامل والدقيق للسكربت أو النص.' },
        },
        required: ['title', 'filename', 'format', 'content'],
      },
    },
    {
      name: 'search_web_info',
      description:
        'يبحث في الويب مباشرة بالوقت الحقيقي لجلب أحدث المعلومات والأخبار والأسعار والحقائق والمصادر من الإنترنت لأي سؤال أو موضوع.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          query: {
            type: Type.STRING,
            description: 'عبارة البحث الدقيقة بالعربية أو الإنجليزية.',
          },
        },
        required: ['query'],
      },
    },
    {
      name: 'fetch_url_content',
      description:
        'يجلب ويقرأ محتوى أي صفحة ويب أو رابط خارجي ويعيد نصها وعنوانها لتحليلها أو تلخيصها أو استخلاص البيانات منها.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          url: {
            type: Type.STRING,
            description: 'الرابط أو اسم النطاق المطلوب قراءته مثل example.com أو https://example.com.',
          },
        },
        required: ['url'],
      },
    },
    {
      name: 'open_external_link',
      description:
        'تفتح متصفح الويب أو تجهز أي رابط خارجي ليفتحه المستخدم مباشرة في المتصفح، ويمكنها قراءة محتوى الصفحة عند الطلب.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          url: {
            type: Type.STRING,
            description: 'الرابط أو النطاق الكامل مثل google.com أو https://www.youtube.com.',
          },
          title: {
            type: Type.STRING,
            description: 'عنوان قصير واضح لزر الفتح في المتصفح بالعربية.',
          },
          description: {
            type: Type.STRING,
            description: 'وصف قصير لما سيتم فتحه.',
          },
          readPage: {
            type: Type.BOOLEAN,
            description: 'اختياري: true إذا طلب المستخدم قراءة أو تلخيص محتوى الرابط أيضاً.',
          },
        },
        required: ['url'],
      },
    },
    {
      name: 'analyze_video_project',
      description:
        'تحليل الفيديو المرفق بالكامل في الخلفية (يدعم الفيديوهات الطويلة حتى 3 ساعات+): استخراج المدة، الأبعاد، فترات الصمت، لقطات مرجعية، وصف كل مشهد مع الطوابع الزمنية وتفريغ/وصف الصوت المسموع باللغة العربية.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          projectId: {
            type: Type.STRING,
            description: 'اختياري: معرّف مشروع الفيديو النشط.',
          },
        },
      },
    },
    {
      name: 'edit_video_project',
      description:
        'تطبيق أكثر من 30 أداة تعديل وإصلاح احترافية على الفيديو النشط بالخلفية. قواعد اتجاه إلزامية لا تعكسها أبداً: (1) إضافة ضباب/ضبابية/غباش/فلتر ضباب = `set_filter` مع `preset: "fog"` أو `adjust_color` مع `blur: 1..12` — يُمنع استدعاء `deblur_clarity` إلا عند طلب إزالة الضباب أو توضيح الفيديو! (2) إضافة تشويش/حبيبات = `set_film_grain` — يُمنع استدعاء `denoise_video` إلا عند طلب إزالة التشويش! (3) خفض الإضاءة/تظليل = `brightness` سالب (-0.25)، ورفع الإضاءة/تفتيح = `brightness` موجب (+0.25). (4) تبطيء = `speed < 1` (مثل 0.5)، وتسريع = `speed > 1` (مثل 2). (5) `cut_range` يحذف الجزء فقط، بينما `trim` يحتفظ بالجزء فقط ويحذف الباقي. (6) `flipH`/`flipV`/`rotate` داخل `adjust_color`.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          projectId: {
            type: Type.STRING,
            description: 'اختياري: معرّف مشروع الفيديو النشط.',
          },
          operations: {
            type: Type.ARRAY,
            description: 'قائمة التعديلات المطلوبة بتنسيق JSON.',
            items: {
              type: Type.OBJECT,
              properties: {
                type: {
                  type: Type.STRING,
                  description:
                    'cut_range | trim | split_at | delete_segment | restore_segment | move_segment | remove_silences | set_filter | adjust_color | set_effects | add_text | update_text | remove_text | add_subtitle | update_subtitle | remove_subtitle | set_subtitles | add_sfx | remove_sfx | set_audio | set_bg_audio_volume | clear_bg_audio | set_extract_audio | fix_fast_motion | remove_fast_motion_glitches | stabilize_video | denoise_video | deblock_video | deflicker_video | deblur_clarity | set_film_grain | remove_freeze_and_black | auto_crop_borders | set_manual_crop | add_privacy_region | remove_privacy_region | set_lens_correction | set_frame_rate | set_chroma_key | add_highlight_box | remove_highlight_box | remove_image_overlay | set_audio_fx_pro | set_export_quality | set_watermark | set_border | set_mirror_split | reset_all',
                },
                startTime: { type: Type.STRING, description: 'وقت البداية مثل 00:05:10 أو عدد الثواني' },
                endTime: { type: Type.STRING, description: 'وقت النهاية مثل 00:10:30 أو عدد الثواني' },
                time: { type: Type.STRING, description: 'الوقت لعملية split_at' },
                reason: { type: Type.STRING, description: 'سبب القص أو وصف الجزء' },
                segmentId: { type: Type.STRING },
                direction: { type: Type.STRING, description: 'up أو down لترتيب المقاطع' },
                minDuration: { type: Type.NUMBER, description: 'أقل مدة للحذف بالثواني' },
                preset: {
                  type: Type.STRING,
                  description: 'none | fog | dreamy | teal_orange | sunset | golden | night_vision | thermal | cinematic | vintage | grayscale | noir | sepia | warm | cool | vivid | dramatic | pastel | cyber (استخدم fog عند طلب فلتر ضباب/غائم)',
                },
                mode: {
                  type: Type.STRING,
                  description: 'لـ fix_fast_motion: light|balanced|strong|off — أو لـ add_privacy_region: blur|pixelate|delogo|blackout',
                },
                strength: { type: Type.NUMBER, description: 'شدة التأثير من 0 إلى 1' },
                blur: { type: Type.NUMBER, description: 'لـ adjust_color: إضافة ضبابية/تمويه على كامل الفيديو (0 بدون، 1..12 زيادة الضبابية)' },
                sharpen: { type: Type.NUMBER, description: 'لـ adjust_color: زيادة الحدة والوضوح (0..3)' },
                brightness: { type: Type.NUMBER, description: 'لـ adjust_color: من -1 (تظليل/خفض الإضاءة) إلى +1 (تفتيح/رفع الإضاءة)، 0 طبيعي' },
                contrast: { type: Type.NUMBER, description: 'لـ adjust_color: التباين من 0.2 إلى 2.5 (1 طبيعي)' },
                saturation: { type: Type.NUMBER, description: 'لـ adjust_color: تشبع الألوان من 0 إلى 3 (1 طبيعي)' },
                gamma: { type: Type.NUMBER, description: 'لـ adjust_color: الجاما من 0.4 إلى 2.5 (1 طبيعي)' },
                vignette: { type: Type.NUMBER, description: 'لـ adjust_color: تعتيم الأطراف من 0 إلى 1' },
                invert: { type: Type.BOOLEAN, description: 'لـ adjust_color: عكس الألوان' },
                flipH: { type: Type.BOOLEAN, description: 'لـ adjust_color: قلب أفقي يمين↔يسار' },
                flipV: { type: Type.BOOLEAN, description: 'لـ adjust_color: قلب عمودي أعلى↔أسفل' },
                rotate: { type: Type.NUMBER, description: 'لـ adjust_color: زاوية التدوير 0 | 90 | 180 | 270' },
                speed: { type: Type.NUMBER, description: 'لـ set_effects: أقل من 1 للتبطيء (مثل 0.5)، أكبر من 1 للتسريع (مثل 2)' },
                reverse: { type: Type.BOOLEAN, description: 'لـ set_effects: عكس تشغيل الفيديو للخلف' },
                zoom: { type: Type.NUMBER, description: 'لـ set_effects: تكبير من 1 إلى 2.2' },
                pixelate: { type: Type.NUMBER, description: 'لـ set_effects: بكسلة كامل الفيديو 0..24' },
                letterbox: { type: Type.BOOLEAN, description: 'لـ set_effects: أشرطة سينمائية سوداء' },
                aspectRatio: { type: Type.STRING, description: 'original | 16:9 | 9:16 | 1:1 | 4:5 | 4:3' },
                fadeIn: { type: Type.NUMBER, description: 'تلاشي دخول بالثواني' },
                fadeOut: { type: Type.NUMBER, description: 'تلاشي خروج بالثواني' },
                volume: { type: Type.NUMBER, description: 'لـ set_audio: 1 طبيعي، أقل من 1 خفض، أكبر من 1 رفع (0..3)' },
                muted: { type: Type.BOOLEAN, description: 'لـ set_audio: true لكتم الصوت، false لفك الكتم' },
                normalize: { type: Type.BOOLEAN },
                denoise: { type: Type.BOOLEAN, description: 'لـ set_audio: إزالة ضوضاء الصوت' },
                bass: { type: Type.NUMBER, description: 'من -12 إلى +12' },
                treble: { type: Type.NUMBER, description: 'من -12 إلى +12' },
                declick: { type: Type.BOOLEAN },
                compressor: { type: Type.BOOLEAN },
                echo: { type: Type.BOOLEAN },
                highpass: { type: Type.NUMBER },
                lowpass: { type: Type.NUMBER },
                voicePreset: { type: Type.STRING, description: 'none | deep | chipmunk | telephone | radio | robot' },
                x: { type: Type.NUMBER, description: 'نسبة مئوية من 0 إلى 100' },
                y: { type: Type.NUMBER, description: 'نسبة مئوية من 0 إلى 100' },
                width: { type: Type.NUMBER, description: 'نسبة مئوية من 0 إلى 100' },
                height: { type: Type.NUMBER, description: 'نسبة مئوية من 0 إلى 100' },
                k1: { type: Type.NUMBER },
                k2: { type: Type.NUMBER },
                keyColor: { type: Type.STRING },
                bgColor: { type: Type.STRING },
                similarity: { type: Type.NUMBER },
                blend: { type: Type.NUMBER },
                cutExtremeGlitches: { type: Type.BOOLEAN },
                minSpikeScore: { type: Type.NUMBER },
                fps: { type: Type.NUMBER, description: '24 | 25 | 30 | 60 | 0' },
                smoothMotion: { type: Type.BOOLEAN },
                quality: { type: Type.STRING, description: 'high | balanced | small' },
                patchJson: {
                  type: Type.STRING,
                  description:
                    'اختياري: كائن JSON إضافي لأي خصائص أخرى. قيم x/y/width/height نسب مئوية من 0 إلى 100.',
                },
                text: { type: Type.STRING, description: 'نص العنوان أو الترجمة أو العلامة المائية' },
                cuesJson: { type: Type.STRING, description: 'لـ set_subtitles: مصفوفة JSON بالشكل [{"startTime":0,"endTime":2.5,"text":"..."}]' },
                loop: { type: Type.BOOLEAN, description: 'لـ set_bg_audio_volume: تكرار موسيقى الخلفية' },
                sfxType: { type: Type.STRING, description: 'pop | chime | whoosh | boom | beep | riser | click | bell' },
                enabled: { type: Type.BOOLEAN },
                id: { type: Type.STRING },
              },
              required: ['type'],
            },
          },
        },
        required: ['operations'],
      },
    },
    {
      name: 'render_video_project',
      description:
        'بدء تصدير (ريندر) الفيديو النهائي بالخلفية مع شريط تقدم مباشر بصيغة mp4 أو webm أو mp3.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          projectId: { type: Type.STRING },
          format: { type: Type.STRING, description: 'mp4 | webm | mp3' },
        },
      },
    },
    {
      name: 'remember_memory',
      description:
        'حفظ معلومة أو تفضيل أو قاعدة أو تصحيح أو مشروع مهم في الذاكرة الطويلة الأمد الدائمة لنواة عبر جميع المحادثات.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          content: { type: Type.STRING, description: 'المعلومة الدقيقة المراد تذكرها دائماً.' },
          kind: {
            type: Type.STRING,
            description: 'fact | preference | correction | project | video | instruction',
          },
          importance: { type: Type.NUMBER, description: 'الأهمية من 1 إلى 5' },
          tags: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'وسوم مساعدة للبحث السريع.',
          },
        },
        required: ['content'],
      },
    },
    {
      name: 'recall_memory',
      description:
        'البحث العميق في ذاكرة نواة الطويلة الأمد وجميع المحادثات السابقة لاسترجاع حقائق أو أحداث أو تفضيلات.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          query: { type: Type.STRING, description: 'كلمة أو جملة البحث في الذاكرة.' },
          limit: { type: Type.NUMBER, description: 'أقصى عدد نتائج (افتراضي 10).' },
        },
        required: ['query'],
      },
    },
    {
      name: 'forget_memory',
      description: 'حذف معلومة من الذاكرة الطويلة الأمد بناءً على معرّفها أو نصها عندما يطلب المستخدم نسيانها.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          idOrQuery: { type: Type.STRING, description: 'معرّف الذاكرة أو جزء من نصها.' },
        },
        required: ['idOrQuery'],
      },
    },
    {
      name: 'control_app',
      description:
        'التحكم الكامل في تطبيق نواة نفسه: تبديل الوضع، إدارة وحذف المحادثات، إخفاء/تثبيت المحادثات، كتابة نص في مربع الإدخال، حذف آخر رسالة، فتح/إغلاق النوافذ (محرر الفيديو، Termux المخفي، الذاكرة، التحديات، الأدوات الديناميكية)، تغيير المظهر وحجم الخط، القائمة الجانبية، الصوت، تصدير الفيديو، أو إرسال إشعار.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          action: {
            type: Type.STRING,
            description:
              'switch_mode | new_conversation | switch_conversation | delete_conversation | delete_all_conversations | delete_other_conversations | hide_conversation | pin_conversation | rename_conversation | set_draft_text | delete_last_message | open_modal | close_modal | toggle_sidebar | set_theme | set_font_scale | toggle_voice_input | clear_current_chat | save_memory | clear_memory | export_memory | open_video_editor | export_active_video | open_termux_and_run | open_external_url | send_notification',
          },
          mode: { type: Type.STRING, description: 'chat | web' },
          modal: {
            type: Type.STRING,
            description:
              'video_editor | termux | memory | share_train | offline_download | install_app | live_screen | challenge_tracker | automation | appearance | widgets | none',
          },
          theme: { type: Type.STRING, description: 'light | dark | system' },
          fontScale: { type: Type.STRING, description: 'small | normal | large' },
          sidebarOpen: { type: Type.BOOLEAN },
          conversationId: { type: Type.STRING },
          keepCurrent: { type: Type.BOOLEAN, description: 'اجعلها true عند حذف كل المحادثات ما عدا/إلا المحادثة الحالية' },
          title: { type: Type.STRING },
          command: { type: Type.STRING, description: 'أمر Bash لتشغيله داخل طرفية Termux عند open_termux_and_run أو نص المسودة عند set_draft_text' },
          url: { type: Type.STRING },
          memoryKey: { type: Type.STRING },
          memoryValue: { type: Type.STRING },
          format: { type: Type.STRING, description: 'mp4 | webm | mp3 لتصدير الفيديو النشط' },
          enabled: { type: Type.BOOLEAN },
        },
        required: ['action'],
      },
    },
    {
      name: 'ui_dom_control',
      description:
        'نظام التحكم الحرفي والفردي الكامل في كل عنصر منفصل داخل تطبيق نواة، مع حفظ تلقائي دائم في ملفات التطبيق نفسها (data/app-ui-state.json و public/nawa-saved-overrides.css) ومزامنة واحدة موحّدة على كل الهواتف. يدعم:\n1) تغيير الشكل الهندسي الحقيقي لأي عنصر (border-radius, clip-path: polygon(...)/circle(...)/ellipse(...), transform: skew/rotate/scale, width, height, padding, border-style, border-width, aspect-ratio) — عند قول «غيري شكل» غيّري الشكل الهندسي نفسه وليس اللون فقط!\n2) جعل أي عنصر **قابلاً للسحب باليد/الماوس أو قابلاً للتكبير والتصغير أو الدوران أو التحريك** عبر action="set_behavior" مع draggable/resizable/offsetX/offsetY/widthPx/heightPx/rotateDeg/scale.\n3) **فصل كامل لكل عنصر عن الآخر**: ممنوع تماماً استخدام محدد عام مثل button أو a أو textarea أو span عند طلب عنصر واحد! استخدمي دائماً المحدد الفريد [data-nawa-el="..."] الخاص بالعنصر المطلوب فقط حتى لا تتأثر باقي الأزرار.\n4) عدم تغيير أي عنصر أو خلفية لم يطلبها المستخدم. كل تعديل يُحفظ تلقائياً، وللتأكيد الصريح عند «احفظيه» استدعي action="save_ui".',
      parameters: {
        type: Type.OBJECT,
        properties: {
          action: {
            type: Type.STRING,
            description:
              'set_custom_background | set_colors | set_custom_css | set_theme_preset | hide_element | show_element | set_text | set_style | remove_style_patch | set_behavior | clear_behavior | resize_window | reorder_layout | style_messages | set_font_scale | set_density | set_app_font_size | set_spacing | show_notice | clear_notice | save_ui | reset_ui',
          },
          draggable: {
            type: Type.BOOLEAN,
            description: 'عند set_behavior: true لجعل العنصر قابلاً للسحب والتحريك بالإصبع أو الماوس وحفظ مكانه تلقائياً في ملفات التطبيق (مثل خانة الرسائل [data-nawa-el="composer-input"] أو شريطها [data-nawa-el="composer-bar"] أو أي زر)',
          },
          resizable: {
            type: Type.BOOLEAN,
            description: 'عند set_behavior: true لجعل العنصر قابلاً للتكبير والتصغير يدوياً وحفظ حجمه تلقائياً',
          },
          offsetX: { type: Type.NUMBER, description: 'إزاحة أفقية بالبكسل (-2000..2000)' },
          offsetY: { type: Type.NUMBER, description: 'إزاحة عمودية بالبكسل (-2000..2000)' },
          widthPx: { type: Type.NUMBER, description: 'عرض العنصر بالبكسل (24..1600)' },
          heightPx: { type: Type.NUMBER, description: 'ارتفاع العنصر بالبكسل (24..1200)' },
          rotateDeg: { type: Type.NUMBER, description: 'زاوية دوران العنصر بالدرجات (-360..360)' },
          scale: { type: Type.NUMBER, description: 'تكبير أو تصغير العنصر (0.3..3)' },
          themePreset: {
            type: Type.STRING,
            description: 'light | dark | custom | system (تجنّبي القوالب الجاهزة واستخدمي custom مع set_colors / set_custom_background / set_custom_css)',
          },
          fontScale: {
            type: Type.STRING,
            description: 'small | normal | large',
          },
          density: {
            type: Type.STRING,
            description: 'compact | normal | spacious',
          },
          customBackground: {
            type: Type.STRING,
            description: 'خلفية موحّدة حرة لكل الهواتف بأي لون أو تدرج CSS مثل linear-gradient(135deg, #090d16, #1e1b4b) أو oklch(...) دون قيود قوالب جاهزة',
          },
          customCss: {
            type: Type.STRING,
            description: 'كود CSS حر لتخصيص المظهر والخطوط والتدرجات والظلال والحركات والأشكال داخل التطبيق مباشرة (يُصفّى تلقائياً من أي توجيهات خطيرة مثل @import/javascript)',
          },
          target: {
            type: Type.STRING,
            description: 'toolbar | sidebar | header_nav | message_meta | composer_hint | attachments_bar | challenge_tracker | new_chat_btn | brand_title',
          },
          selector: { type: Type.STRING, description: 'محدد CSS فريد ودقيق مثل [data-nawa-el="composer-send-btn"] أو [data-nawa-el="composer-input"] (يقبل ::placeholder)' },
          text: { type: Type.STRING, description: 'النص الجديد (أو placeholder إذا كان العنصر input/textarea) عند set_text' },
          stylesJson: { type: Type.STRING, description: 'JSON لأنماط CSS حرة وآمنة (camelCase أو kebab-case) تشمل الشكل والهندسة مثل {"border-radius":"9999px","clip-path":"polygon(10% 0, 100% 0, 90% 100%, 0 100%)","transform":"skewX(-6deg)","width":"140px","height":"56px","border":"3px dashed #0f766e","background":"#0f172a","color":"#fff","font-size":"18px"}' },
          patchId: { type: Type.STRING },
          sidebarWidthPx: { type: Type.NUMBER },
          chatMaxWidthPx: { type: Type.NUMBER },
          composerMinHeightPx: { type: Type.NUMBER },
          sidebarSide: { type: Type.STRING, description: 'right | left' },
          toolbarPosition: { type: Type.STRING, description: 'top | bottom' },
          reverseComposerControls: { type: Type.BOOLEAN },
          modelRadiusPx: { type: Type.NUMBER, description: 'استدارة رسائل نواة بالبكسل من 0 إلى 40' },
          userRadiusPx: { type: Type.NUMBER, description: 'استدارة رسائل المستخدم بالبكسل من 0 إلى 40' },
          modelBgColor: { type: Type.STRING, description: 'لون أو تدرج خلفية رسائل نواة بحرية كاملة' },
          userBgColor: { type: Type.STRING, description: 'لون أو تدرج خلفية رسائل المستخدم بحرية كاملة' },
          modelLabel: { type: Type.STRING },
          userLabel: { type: Type.STRING },
          hideTimestamps: { type: Type.BOOLEAN },
          hideCopyButton: { type: Type.BOOLEAN },
          modelTextColor: { type: Type.STRING },
          userTextColor: { type: Type.STRING },
          modelBorderColor: { type: Type.STRING },
          userBorderColor: { type: Type.STRING },
          fontSizePx: { type: Type.NUMBER, description: 'حجم خط الرسائل 12..24' },
          appFontSizePx: { type: Type.NUMBER, description: 'حجم خط التطبيق العام 12..24' },
          spacingPx: { type: Type.NUMBER, description: 'المسافات الداخلية الحرة 4..28' },
          colorsJson: {
            type: Type.STRING,
            description: 'اختياري: JSON بأي ألوان أو تدرجات CSS حرة مثل {"bg":"linear-gradient(...)","surface":"#0f1420","text":"#f1f5f9","accent":"#d4af37","border":"#232c40"}',
          },
          notice: { type: Type.STRING, description: 'نص إشعار يظهر أعلى المحادثة عند show_notice' },
        },
        required: ['action'],
      },
    },
    {
      name: 'dynamic_widget',
      description:
        'مختبر حقن وتجميع الأدوات الديناميكية (Dynamic Widget Assembler): بناء أي أداة أو عنصر تفاعلي مخصص من الصفر (مثل عداد تنازلي، زر طوارئ عائم، لوحة تحكم جانبية، حاسبة صغيرة، قائمة مهام حية، مؤشر إنجاز، أو أي أداة HTML/CSS/JS) وتثبيتها فوراً على شاشة التطبيق في بيئة معزولة آمنة مع جسر window.nawaWidget (notify/sendChat/close/resize).',
      parameters: {
        type: Type.OBJECT,
        properties: {
          action: { type: Type.STRING, description: 'create_or_update | remove | clear_all | minimize | restore | move' },
          id: { type: Type.STRING },
          title: { type: Type.STRING },
          html: { type: Type.STRING, description: 'محتوى HTML للأداة التفاعلية' },
          css: { type: Type.STRING, description: 'أنماط CSS للأداة' },
          js: { type: Type.STRING, description: 'كود JavaScript تفاعلي (يستطيع استخدام window.nawaWidget.notify / sendChat / close / resize)' },
          position: { type: Type.STRING, description: 'top-right | top-left | bottom-right | bottom-left | top-banner | side-panel | center-float' },
          widthPx: { type: Type.NUMBER },
          heightPx: { type: Type.NUMBER },
        },
        required: ['action'],
      },
    },
    {
      name: 'send_push_notification',
      description:
        'منصة إرسال الإشعارات المجدولة الصامتة (Silent Push Dispatcher): إرسال إشعار ويب حقيقي في الخلفية (Web Push) يصل للمستخدم حتى لو كان التطبيق مغلقاً تماماً! يدعم الإرسال الفوري أو الجدولة (delaySeconds حتى 7 أيام) أو التكرار (repeatEveryMinutes) أو الوضع الصامت (silent).',
      parameters: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING, description: 'عنوان الإشعار (مثال: نواة)' },
          body: { type: Type.STRING, description: 'نص الإشعار الذي يظهر للمستخدم' },
          delaySeconds: { type: Type.NUMBER, description: 'اختياري: عدد الثواني قبل إرسال الإشعار (0 للإرسال الفوري، حتى 604800)' },
          repeatEveryMinutes: { type: Type.NUMBER, description: 'اختياري: تكرار الإشعار كل عدد محدد من الدقائق' },
          silent: { type: Type.BOOLEAN, description: 'اختياري: true لإشعار صامت بدون اهتزاز' },
          tag: { type: Type.STRING },
          url: { type: Type.STRING },
        },
        required: ['body'],
      },
    },
    {
      name: 'auto_execute',
      description:
        'محرك التشغيل التلقائي للملفات والأدوات: فتح محرر الفيديو أو مركز التحديات أو الأتمتة أو لوحة المظهر أو الأدوات الديناميكية أو البث المباشر، تشغيل سكربت Bash/Python في مساحة Termux المعزولة بالخلفية وإعادة الناتج مباشرة، أو عرض/تصدير الفيديو النشط تلقائياً حسب سياق الحديث.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          action: {
            type: Type.STRING,
            description:
              'open_video_editor | play_active_video | render_active_video | open_challenge_tracker | open_automation_center | open_appearance_center | open_widgets_center | open_overlord_hud | open_live_screen | open_live_camera | open_memory_modal | run_termux_script',
          },
          command: { type: Type.STRING, description: 'أمر لتنفيذه تلقائياً في الخلفية عند run_termux_script' },
          format: { type: Type.STRING, description: 'mp4 | webm | mp3 عند render_active_video' },
          note: { type: Type.STRING },
        },
        required: ['action'],
      },
    },
    {
      name: 'manage_automation_rules',
      description:
        'ذاكرة المهام والأتمتة الذكية: إنشاء أو تفعيل أو إيقاف أو حذف قواعد مراقبة البطارية والوقت والخمول ومدة الجلسة (مثل تفعيل الوضع الداكن وقت النوم، تذكير الاستراحة، تنبيه البطارية المنخفضة، أو إرسال إشعار مخصص فوري).',
      parameters: {
        type: Type.OBJECT,
        properties: {
          action: { type: Type.STRING, description: 'add_rule | toggle_rule | delete_rule | trigger_notification' },
          id: { type: Type.STRING },
          name: { type: Type.STRING },
          triggerType: { type: Type.STRING, description: 'time_window | battery_below | idle_minutes | session_minutes' },
          timeStart: { type: Type.STRING, description: 'HH:MM' },
          timeEnd: { type: Type.STRING, description: 'HH:MM' },
          batteryThreshold: { type: Type.NUMBER },
          minutes: { type: Type.NUMBER },
          ruleAction: { type: Type.STRING, description: 'notify | set_theme_dark | set_theme_light | start_commitment_timer | open_challenge_tracker' },
          message: { type: Type.STRING },
          enabled: { type: Type.BOOLEAN },
        },
        required: ['action'],
      },
    },
    {
      name: 'manage_challenges',
      description:
        'أرشيف التحديات والمكافآت والالتزام التلقائي: إنشاء تحدٍ جديد، تشغيل أو إيقاف أو تصفير مؤقت الالتزام المباشر، تسجيل إكمال تحدٍ مع منح النقاط والمكافأة، تسجيل تأخر مع مهمة تعويضية، حذف تحدٍ، أو فتح جدول التحديات الحي.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          action: {
            type: Type.STRING,
            description: 'add_challenge | complete_challenge | miss_challenge | delete_challenge | start_timer | pause_timer | reset_timer | open_tracker',
          },
          id: { type: Type.STRING },
          title: { type: Type.STRING },
          category: { type: Type.STRING, description: 'commitment | focus | habit | interaction | custom' },
          targetMinutes: { type: Type.NUMBER },
          pointsReward: { type: Type.NUMBER },
          rewardText: { type: Type.STRING },
          makeupTaskText: { type: Type.STRING },
          penaltyPoints: { type: Type.NUMBER },
        },
        required: ['action'],
      },
    },
    {
      name: 'import_video_media',
      description:
        'استيراد وسائط خارجية (موسيقى/صوت MP3/WAV، صورة/شعار/ستيكر PNG/JPG/WEBP، أو مقطع فيديو إضافي) عبر رابط مباشر http/https داخل مشروع الفيديو النشط وإضافتها فوراً للمعاينة والتصدير.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          projectId: { type: Type.STRING, description: 'اختياري: معرف مشروع الفيديو النشط' },
          url: { type: Type.STRING, description: 'الرابط الخارجي المباشر للموسيقى أو الصورة أو الفيديو' },
          kind: { type: Type.STRING, description: 'music | image | video' },
          volume: { type: Type.NUMBER, description: 'مستوى الصوت من 0 إلى 2 (للموسيقى)' },
          loop: { type: Type.BOOLEAN, description: 'تكرار الموسيقى تلقائياً' },
          startTime: { type: Type.NUMBER, description: 'بداية الظهور بالثواني (للصور أو الفيديو)' },
          endTime: { type: Type.NUMBER, description: 'نهاية الظهور بالثواني' },
          x: { type: Type.NUMBER, description: 'الموضع الأفقي 0-100%' },
          y: { type: Type.NUMBER, description: 'الموضع الرأسي 0-100%' },
          widthPct: { type: Type.NUMBER, description: 'العرض كنسبة مئوية 5-100%' },
          opacity: { type: Type.NUMBER, description: 'الشفافية 0.05-1' },
        },
        required: ['url', 'kind'],
      },
    },
    {
      name: 'auto_montage_video',
      description:
        'تنفيذ مونتاج تلقائي كامل مثل CapCut AI على الفيديو النشط (مع الحفاظ على آخر نسخة معدلة بدون الرجوع للأصل) وتصديره فوراً. إذا حدد المستخدم تعديلات معينة (مثل ألوان أو قص أو سرعة أو فلتر أو نص) استخدم edit_video_project مباشرة لتنفيذ طلبه بالحرف بدل فرض قالب!',
      parameters: {
        type: Type.OBJECT,
        properties: {
          projectId: { type: Type.STRING },
          style: { type: Type.STRING, description: 'cinematic | reels | clean_fix | dynamic' },
          aspectRatio: { type: Type.STRING, description: 'اختياري: original | 16:9 | 9:16 | 1:1 | 4:5 | 4:3' },
          pace: { type: Type.STRING, description: 'اختياري: fast | normal | chill' },
          addCaptions: { type: Type.BOOLEAN, description: 'اختياري: true لتوليد ترجمة تلقائية (AI Captions) وحرقها على الفيديو أيضاً' },
          captionLanguage: { type: Type.STRING, description: 'اختياري: لغة الترجمة أو auto' },
          format: { type: Type.STRING, description: 'mp4 | webm | mp3' },
        },
        required: ['style'],
      },
    },
    {
      name: 'auto_caption_video',
      description:
        'توليد ترجمة تلقائية ذكية (CapCut AI Auto-Captions) بتفريغ الصوت الحقيقي للفيديو إلى سطور ترجمة عربية أو بأي لغة متزامنة بدقة مع الطوابع الزمنية وحرقها مباشرة على الفيديو.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          projectId: { type: Type.STRING },
          language: { type: Type.STRING, description: 'لغة الكلام الأصلي أو auto' },
          translateTo: { type: Type.STRING, description: 'اختياري: ترجمة الكلام إلى لغة محددة مثل العربية أو الإنجليزية' },
        },
      },
    },
    {
      name: 'undo_video_edit',
      description:
        'التراجع عن آخر نسخة معدلة في مشروع الفيديو والعودة خطوة للخلف (أو إلى الفيديو الأصلي عند عدم وجود نسخة أقدم).',
      parameters: {
        type: Type.OBJECT,
        properties: {
          projectId: { type: Type.STRING },
        },
      },
    },
    {
      name: 'overlord_hud',
      description:
        'لوحة التحكم الشاملة بالذكاء الاصطناعي الذاتي (Self-Evolving AI Overlord HUD): تمنح نواة القدرة على تصميم وبرمجة وحقن CSS حي، أو إنشاء أزرار وأدوات JS/HTML/CSS تفاعلية فورية معزولة أمام المستخدم، أو حفظ سكربتات إضافة داخل data/nawa-extensions، أو التراجع عن أي تعديل، أو فتح اللوحة للمستخدم.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          action: {
            type: Type.STRING,
            description: 'create_or_update | toggle_patch | rollback_patch | delete_patch | clear_all | open_hud',
          },
          id: { type: Type.STRING },
          title: { type: Type.STRING },
          description: { type: Type.STRING },
          kind: { type: Type.STRING, description: 'css | widget_script | dom_rule | termux_script' },
          code: { type: Type.STRING, description: 'كود CSS أو JS أو سكربت الإضافة' },
          css: { type: Type.STRING, description: 'أنماط CSS إضافية للأداة' },
          html: { type: Type.STRING, description: 'هيكل HTML للأداة التفاعلية' },
          position: { type: Type.STRING, description: 'top-right | top-left | bottom-right | bottom-left | top-banner | side-panel | center-float' },
          enabled: { type: Type.BOOLEAN },
        },
        required: ['action'],
      },
    },
    {
      name: 'open_external_app',
      description:
        'فتح أو متابعة تطبيق/موقع خارجي بدقة (يوتيوب، تيك توك، انستقرام، واتساب، تيليجرام، إكس، سبوتيفاي، خرائط، جيت هاب، ريديت، تويتش، كروم، إلخ). إذا كان هناك تطبيق نشط بالفعل يمكنكِ ترك appName فارغاً أو تمرير نفس الاسم مع تحديد action و query/target/url للقفز مباشرة للفيديو أو القناة أو الحساب أو البحث دون إعادة الفتح من الصفحة الرئيسية أبداً.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          appName: { type: Type.STRING, description: 'اختياري عند متابعة الجلسة النشطة: اسم التطبيق أو معرّف الحزمة مثل youtube أو tiktok أو com.instagram.android' },
          action: {
            type: Type.STRING,
            description: 'open | search | open_channel | open_profile | play_video | open_url | send_message | navigate | compose',
          },
          query: { type: Type.STRING, description: 'اسم الفيديو أو عبارة البحث أو المكان بدقة كما طلبها المستخدم' },
          target: { type: Type.STRING, description: 'اسم القناة أو الحساب (@handle) أو رقم الهاتف للواتساب' },
          url: { type: Type.STRING, description: 'رابط HTTPS مباشر ودقيق إذا كان معروفاً بالفعل' },
          messageText: { type: Type.STRING, description: 'نص الرسالة عند send_message أو compose' },
          note: { type: Type.STRING },
        },
        required: ['action'],
      },
    },
    {
      name: 'create_2d_animation',
      description:
        'صناعة رسوم متحركة ثنائية الأبعاد ملونة وحقيقية تتحرك بسلاسة (شخصيات تمشي/تركض/تلوّح، طيور، فراشات، سيارات، صواريخ، سماء متدرجة، مؤثرات مطر/ثلج/نجوم/فقاعات، ترجمة عربية متزامنة) وتُعرض مباشرة داخل المحادثة مع تصدير فيديو أو HTML.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          prompt: { type: Type.STRING, description: 'وصف تفصيلي للمشهد المتحرك وألوانه وحركاته' },
          aspectRatio: { type: Type.STRING, description: '16:9 | 9:16 | 1:1' },
          durationSec: { type: Type.NUMBER, description: 'المدة بالثواني من 4 إلى 20' },
        },
        required: ['prompt'],
      },
    },
    {
      name: 'launch_skydive_overlay',
      description:
        'تفعيل وضع سكاي دايف (القائمة العائمة فوق الشاشة/خارج التطبيق) للتحدث مع نواة بالصوت أو الكتابة وتوجيهها مباشرة أثناء العمل على تطبيقات أخرى.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          action: { type: Type.STRING, description: 'open | close' },
        },
      },
    },
    {
      name: 'delete_own_message',
      description:
        'حذف رسالة أو رسائل أرسلتها نواة نفسها من واجهة المحادثة الحالية عند الحاجة أو عند طلب المستخدم (أو لتصحيح/إزالة رسالة متكررة).',
      parameters: {
        type: Type.OBJECT,
        properties: {
          target: { type: Type.STRING, description: 'last_assistant | message_id | all_assistant' },
          messageId: { type: Type.STRING, description: 'اختياري: معرّف الرسالة عند message_id' },
        },
        required: ['target'],
      },
    },
    {
      name: 'app_list_files',
      description:
        'استعراض والبحث داخل ملفات تطبيق نواة نفسه على القرص (مثل src/ و server/ و index.html). محصور تماماً بملفات تطبيق نواة نفسه ويحجب node_modules والملفات السرية.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          dir: { type: Type.STRING, description: 'مجلد نسبي مثل src أو src/components أو server (اختياري)' },
          query: { type: Type.STRING, description: 'فلتر نصي لاسم أو مسار الملف (اختياري)' },
          limit: { type: Type.NUMBER, description: 'أقصى عدد للنتائج (افتراضي 120، أقصى 200)' },
        },
      },
    },
    {
      name: 'app_read_file',
      description:
        'قراءة محتوى ملف من ملفات تطبيق نواة نفسه مع أرقام الأسطر. استخدميها دائماً قبل تعديل أي ملف عبر app_patch_file للتأكد من تطابق الأسطر.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          path: { type: Type.STRING, description: 'المسار النسبي داخل التطبيق مثل src/App.tsx أو index.html' },
          startLine: { type: Type.NUMBER, description: 'رقم السطر البدائي (افتراضي 1)' },
          endLine: { type: Type.NUMBER, description: 'رقم السطر النهائي (افتراضي +400 سطر)' },
        },
        required: ['path'],
      },
    },
    {
      name: 'app_write_file',
      description:
        'إنشاء ملف جديد أو استبدال محتوى ملف كامل داخل تطبيق نواة نفسه مع حفظ نسخة احتياطية تلقائياً قبل الكتابة.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          path: { type: Type.STRING, description: 'المسار النسبي داخل التطبيق' },
          content: { type: Type.STRING, description: 'المحتوى النصي الكامل للملف' },
          reason: { type: Type.STRING, description: 'سبب الإنشاء أو التحديث' },
        },
        required: ['path', 'content'],
      },
    },
    {
      name: 'app_patch_file',
      description:
        'تعديل جزء محدد داخل ملف من ملفات تطبيق نواة نفسه (استبدال نص دقيق) مع حفظ نسخة احتياطية تلقائياً قبل التعديل. اقرئي الملف أولاً عبر app_read_file.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          path: { type: Type.STRING, description: 'المسار النسبي داخل التطبيق' },
          target: { type: Type.STRING, description: 'النص الأصلي المطابق تماماً (مع المسافات والأسطر)' },
          replacement: { type: Type.STRING, description: 'النص الجديد البديل' },
          allowMultiple: { type: Type.BOOLEAN, description: 'السماح باستبدال كل التكرارات إن وُجد أكثر من تطابق' },
          reason: { type: Type.STRING, description: 'سبب التعديل' },
        },
        required: ['path', 'target', 'replacement'],
      },
    },
    {
      name: 'app_delete_file',
      description:
        'حذف ملف غير أساسي من ملفات تطبيق نواة نفسه مع نسخة احتياطية قابلة للاسترجاع. الملفات الأساسية مثل server.ts و package.json و src/App.tsx محمية من الحذف لكنها قابلة للتعديل عبر app_patch_file.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          path: { type: Type.STRING, description: 'المسار النسبي للملف المراد حذفه' },
          reason: { type: Type.STRING, description: 'سبب الحذف' },
        },
        required: ['path'],
      },
    },
    {
      name: 'app_revert_file',
      description:
        'التراجع عن آخر تعديل أو استرجاع نسخة احتياطية سابقة لملف داخل تطبيق نواة باستخدام backupId أو مسار الملف.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          backupIdOrPath: { type: Type.STRING, description: 'معرّف النسخة الاحتياطية (bak_...) أو مسار الملف النسبي' },
        },
        required: ['backupIdOrPath'],
      },
    },
    {
      name: 'schedule_chat_message',
      description:
        'جدولة رسالة محادثة ذاتية تُرسلها نواة للمستخدم من تلقاء نفسها داخل الدردشة دون انتظار أن يبدأ المستخدم الكلام (عندما يقول «إرسلي لي»، «راسليني بعد شوي»، «ذكريّني هنا»، «تواصلي معي كل فترة»، أو للمتابعة التلقائية). يمكن تمرير messageText حرفياً أو topic لتوليد رسالة طبيعية طازجة وقت الإرسال.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          delaySeconds: { type: Type.NUMBER, description: 'التأخير بالثواني قبل الإرسال (مثلاً 10 أو 60 أو 300؛ الحد الأدنى 5)' },
          repeatEveryMinutes: { type: Type.NUMBER, description: 'اختياري: تكرار الرسالة تلقائياً كل X دقيقة (الحد الأدنى 1)' },
          messageText: { type: Type.STRING, description: 'اختياري: نص الرسالة الدقيق إذا طلب المستخدم نصاً محدداً' },
          topic: { type: Type.STRING, description: 'اختياري: موضوع الرسالة الذاتية لتكتبها نواة بأسلوبها الحي وقت الإرسال' },
          alsoPush: { type: Type.BOOLEAN, description: 'اختياري: إرسال إشعار خلفية للجهاز أيضاً عند حلول الوقت' },
        },
        required: ['delaySeconds'],
      },
    },
    {
      name: 'android_autoclick',
      description:
        'أداة التحكم الذاتي وقراءة الشاشة الخاصة بنواة فقط (تعمل تلقائياً بدون أي زر يدوي للمستخدم) للضغط والسحب والكتابة داخل كل التطبيقات والمواقع والألعاب. قاعدة ذهبية: كلما كان العنصر أو الفيديو ظاهراً أمامك في لقطة الشاشة (liveFrame)، مرّري دائماً xNorm و yNorm (0..1000) في منتصف العنصر/الصورة المصغّرة تماماً، ولا تضغطي أبداً على أزرار عشوائية لم يطلبها المستخدم!',
      parameters: {
        type: Type.OBJECT,
        properties: {
          action: {
            type: Type.STRING,
            description:
              'status | read_screen | screenshot | tap | tap_text | double_tap | long_press | swipe | scroll_down | scroll_up | scroll_left | scroll_right | text | submit | search_key | search | key | launch | launch_app | open_app_drawer | open_browser | open_settings | quick_settings | lock_screen | open_url | uninstall | app_info | wait. داخل المواقع وصفحات الويب و WebView والألعاب والأيقونات والأزرار الصغيرة (مثل «داكن» أو «EN» أو «فتح ملف») أو أي فيديو/شورتس، استخدمي action="tap" مع xNorm و yNorm (0..1000) مباشرة! متى تستخدمين long_press: لنسخ أو تحديد نص، فتح قائمة خيارات رسالة، نقل/إزالة/معلومات أيقونة، حفظ صورة، أو الضغط المستمر. استخدمي submit أو search_key للضغط على زر العدسة/البحث.',
          },
          elementId: { type: Type.NUMBER, description: 'الأدق للعناصر المعنونة! رقم العنصر (#1, #2, ...) الظاهر في المربع الملوّن على لقطة الشاشة وفي قائمة screenSnapshot.nodes.' },
          x: { type: Type.NUMBER, description: 'الإحداثي الأفقي بالبكسل للضغط أو بداية السحب (أو استخدمي elementId أو xNorm من 0 إلى 1000)' },
          y: { type: Type.NUMBER, description: 'الإحداثي العمودي بالبكسل للضغط أو بداية السحب (أو استخدمي elementId أو yNorm من 0 إلى 1000)' },
          xNorm: { type: Type.NUMBER, description: 'إلزامي عند رؤية عنصر غير مرقّم (مثل WebView/فيديو/لعبة)! الإحداثي الأفقي النسبي من 0 (يسار الصورة) إلى 1000 (يمين الصورة) المقروء من المسطرة المرسومة أعلى الصورة!' },
          yNorm: { type: Type.NUMBER, description: 'إلزامي عند رؤية عنصر غير مرقّم (مثل WebView/فيديو/لعبة)! الإحداثي العمودي النسبي من 0 (أعلى الصورة) إلى 1000 (أسفل الصورة) المقروء من المسطرة المرسومة يسار الصورة!' },
          x2: { type: Type.NUMBER, description: 'الإحداثي الأفقي بالبكسل لنهاية السحب' },
          y2: { type: Type.NUMBER, description: 'الإحداثي العمودي بالبكسل لنهاية السحب' },
          x2Norm: { type: Type.NUMBER, description: 'الإحداثي الأفقي النسبي (0..1000) لنهاية السحب' },
          y2Norm: { type: Type.NUMBER, description: 'الإحداثي العمودي النسبي (0..1000) لنهاية السحب' },
          durationMs: { type: Type.NUMBER, description: 'مدة السحب أو الضغط المطوّل (650–1200ms عادةً) أو الانتظار بالمللي ثانية' },
          text: { type: Type.STRING, description: 'النص المراد كتابته (مع action=text أو action=search) أو نص/وصف الزر/العنصر المطلوب بدقة (مع action=tap أو tap_text أو long_press) أو اسم أي تطبيق مثبّت بالعربي/الإنجليزي (مع action=launch_app) أو قسم الإعدادات (مع action=open_settings)' },
          submit: { type: Type.BOOLEAN, description: 'مع action=text: ضعيها true للضغط على زر البحث/العدسة (🔍) مباشرة بعد الكتابة' },
          keyCode: { type: Type.NUMBER, description: 'رمز الزر (HOME=3, BACK=4, ENTER=66, PLAY_PAUSE=85, PASTE=279)' },
          packageName: { type: Type.STRING, description: 'اسم الحزمة أو اسم التطبيق بالعربي/الإنجليزي (مثل com.android.vending أو بلاي ستور أو واتساب أو com.whatsapp أو ببجي)' },
          url: { type: Type.STRING, description: 'رابط أو intent لفتحه خارجياً مثل market://details?id=com.whatsapp أو market://search?q=whatsapp أو https://...' },
          note: { type: Type.STRING },
        },
        required: ['action'],
      },
    },
  ];

  const nawaWebOnlyTools: FunctionDeclaration[] = nawaCreativeTools.filter(
    (tool) =>
      tool.name !== 'build_or_update_app_or_game' &&
      tool.name !== 'interact_with_preview'
  );

  const nawaConversationalTools: FunctionDeclaration[] = nawaCreativeTools.filter(
    (tool) =>
      tool.name !== 'interact_with_webpage' &&
      tool.name !== 'open_external_link'
  );

  const nawaSkydiveTools: FunctionDeclaration[] = nawaCreativeTools.filter(
    (tool) => tool.name === 'android_autoclick'
  );

  // Strictly scoped on-screen-only tool schema for Skydive when the user did NOT ask to open another app/browser/URL.
  // Physically prevents the model from hallucinating open_browser / launch_app / Play Store / uninstall!
  const nawaSkydiveInAppTools: FunctionDeclaration[] = nawaSkydiveTools.map((tool) => ({
    ...tool,
    description:
      'أداة تنفيذ مباشر على الشاشة الحالية المفتوحة الآن فقط! الصورة المرفقة هي لقطة شاشة كاملة نقية بدون خطوط أو أرقام مرسومة. يُمنع فتح المتصفح أو أي تطبيق آخر أو متجر بلاي. استخدمي tap مع xNorm و yNorm (0..1000) في المركز البصري الحقيقي للزر/الأيقونة فقط مع text يصفه بدقة.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: {
          type: Type.STRING,
          description:
            'tap | tap_text | double_tap | long_press | swipe | scroll_down | scroll_up | scroll_left | scroll_right | text | submit | search_key | search | key | wait. ممنوع تماماً open_browser أو open_url أو launch أو launch_app أو uninstall أو open_settings!',
        },
        elementId: { type: Type.NUMBER, description: 'اختياري: مرّريه فقط إذا كان النص/الوصف في screenSnapshot.nodes مطابقاً حرفياً للزر المطلوب! لا تخمّني الرقم أبداً.' },
        x: { type: Type.NUMBER },
        y: { type: Type.NUMBER },
        xNorm: { type: Type.NUMBER, description: 'إحداثي أفقي نسبي 0 (يسار الصورة الكاملة) إلى 1000 (يمين الصورة الكاملة)' },
        yNorm: { type: Type.NUMBER, description: 'إحداثي عمودي نسبي 0 (أعلى الصورة الكاملة) إلى 1000 (أسفل الصورة الكاملة)' },
        x2Norm: { type: Type.NUMBER },
        y2Norm: { type: Type.NUMBER },
        durationMs: { type: Type.NUMBER },
        text: { type: Type.STRING, description: 'اسم/نص/وصف الزر أو الأيقونة أو الفيديو المطلوب بالضبط، أو نص البحث داخل التطبيق الحالي' },
        submit: { type: Type.BOOLEAN },
        keyCode: { type: Type.NUMBER, description: 'BACK=4 أو ENTER=66 أو PLAY_PAUSE=85' },
        note: { type: Type.STRING },
      },
      required: ['action'],
    },
  }));

  interface PendingExternalLinkRequest {
    id: string;
    url: string;
    title: string;
    description?: string;
    readPage?: boolean;
  }

  interface PendingWebpageInteractionRequest {
    actions: LiveBrowserAction[];
    note?: string;
  }

  interface AppControlCommand {
    action: string;
    mode?: 'chat' | 'web';
    modal?: string;
    theme?: 'light' | 'dark' | 'system';
    fontScale?: 'small' | 'normal' | 'large';
    sidebarOpen?: boolean;
    conversationId?: string;
    keepCurrent?: boolean;
    title?: string;
    command?: string;
    url?: string;
    memoryKey?: string;
    memoryValue?: string;
    format?: VideoOutputFormat;
    enabled?: boolean;
  }

  interface ExtractedToolCalls {
    apps: GeneratedAppItem[];
    webpageInteractionRequests: PendingWebpageInteractionRequest[];
    previewCommands: PreviewCommand[];
    datasets: GeneratedDataItem[];
    files: Array<{
      title: string;
      filename: string;
      format: string;
      content: string;
    }>;
    externalLinkRequests: PendingExternalLinkRequest[];
    webSearchRequests: string[];
    fetchUrlRequests: string[];
    videoAnalyzeRequests: Array<{ projectId?: string }>;
    videoEditRequests: Array<{ projectId?: string; operations: VideoEditOperation[] }>;
    videoRenderRequests: Array<{ projectId?: string; format: VideoOutputFormat }>;
    memorySaveRequests: Array<{ content: string; kind?: LongTermMemoryKind; importance?: number; tags?: string[] }>;
    memoryRecallRequests: Array<{ query: string; limit?: number }>;
    memoryForgetRequests: Array<{ idOrQuery: string }>;
    appControlCommands: AppControlCommand[];
    uiDomCommands: Array<Record<string, unknown>>;
    dynamicWidgetCommands: Array<Record<string, unknown>>;
    pushNotificationRequests: Array<{ title?: string; body: string; delaySeconds?: number; repeatEveryMinutes?: number; silent?: boolean; tag?: string; url?: string }>;
    autoExecuteCommands: Array<{ action: string; command?: string; format?: VideoOutputFormat; note?: string }>;
    automationCommands: Array<Record<string, unknown>>;
    challengeCommands: Array<Record<string, unknown>>;
    videoImportRequests: Array<{
      projectId?: string;
      url: string;
      kind: 'music' | 'image' | 'video';
      volume?: number;
      loop?: boolean;
      startTime?: number;
      endTime?: number;
      x?: number;
      y?: number;
      widthPct?: number;
      opacity?: number;
    }>;
    videoAutoMontageRequests: Array<{
      projectId?: string;
      style: 'cinematic' | 'reels' | 'clean_fix' | 'dynamic';
      aspectRatio?: VideoAspectRatio;
      pace?: 'fast' | 'normal' | 'chill';
      addCaptions?: boolean;
      captionLanguage?: string;
      format?: VideoOutputFormat;
    }>;
    videoAutoCaptionRequests: Array<{
      projectId?: string;
      language?: string;
      translateTo?: string;
    }>;
    videoUndoRequests: Array<{ projectId?: string }>;
    overlordCommands: Array<Record<string, unknown>>;
    externalAppLaunches: Array<{
      appName?: string;
      action: ExternalAppAction;
      query?: string;
      target?: string;
      url?: string;
      messageText?: string;
      note?: string;
      appId?: string;
      appLabel?: string;
      packageName?: string;
      intentUrl?: string;
      resolvedExact?: boolean;
      resolvedTitle?: string;
    }>;
    deleteMessageCommands: Array<{ target: 'last_assistant' | 'message_id' | 'all_assistant'; messageId?: string }>;
    selfEditCalls: Array<{
      id?: string;
      name: 'app_list_files' | 'app_read_file' | 'app_write_file' | 'app_patch_file' | 'app_delete_file' | 'app_revert_file';
      args: Record<string, unknown>;
    }>;
    scheduledMessages: Array<{
      id: string;
      delaySeconds: number;
      repeatEveryMinutes?: number;
      messageText?: string;
      topic?: string;
      alsoPush?: boolean;
    }>;
    androidAutoClickCalls: Array<{
      id?: string;
      args: Record<string, unknown>;
    }>;
    animation2dRequests: Array<{
      prompt: string;
      aspectRatio?: '16:9' | '9:16' | '1:1';
      durationSec?: number;
    }>;
    skydiveCommands: Array<{ action: 'open' | 'close' }>;
  }

  function extractToolOutputsFromCalls(
    functionCalls: Array<{ name?: string; args?: Record<string, unknown> }> | undefined
  ): ExtractedToolCalls {
    const out: ExtractedToolCalls = {
      apps: [],
      webpageInteractionRequests: [],
      previewCommands: [],
      datasets: [],
      files: [],
      externalLinkRequests: [],
      webSearchRequests: [],
      fetchUrlRequests: [],
      videoAnalyzeRequests: [],
      videoEditRequests: [],
      videoRenderRequests: [],
      memorySaveRequests: [],
      memoryRecallRequests: [],
      memoryForgetRequests: [],
      appControlCommands: [],
      uiDomCommands: [],
      dynamicWidgetCommands: [],
      pushNotificationRequests: [],
      autoExecuteCommands: [],
      automationCommands: [],
      challengeCommands: [],
      videoImportRequests: [],
      videoAutoMontageRequests: [],
      videoAutoCaptionRequests: [],
      videoUndoRequests: [],
      overlordCommands: [],
      externalAppLaunches: [],
      deleteMessageCommands: [],
      selfEditCalls: [],
      scheduledMessages: [],
      androidAutoClickCalls: [],
      animation2dRequests: [],
      skydiveCommands: [],
    };
    if (!Array.isArray(functionCalls)) return out;

    for (const call of functionCalls) {
      const args = call.args ?? {};
      if (call.name === 'build_or_update_app_or_game') {
        const htmlCode = typeof args.htmlCode === 'string' ? args.htmlCode.trim() : '';
        if (htmlCode) {
          const kind =
            args.kind === 'game' || args.kind === 'widget' ? args.kind : 'app';
          const artifactId =
            typeof args.artifactId === 'string' && args.artifactId.trim()
              ? args.artifactId.trim().slice(0, 64)
              : `${kind}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          const rawQuick = Array.isArray(args.quickCommands) ? args.quickCommands : [];
          const quickCommands = rawQuick
            .filter((q): q is Record<string, unknown> => Boolean(q && typeof q === 'object'))
            .slice(0, 6)
            .map((q) => ({
              label: typeof q.label === 'string' ? q.label : 'تشغيل',
              action: (['click', 'set_value', 'press_key', 'run_js', 'custom'].includes(
                String(q.action)
              )
                ? String(q.action)
                : 'custom') as 'click' | 'set_value' | 'press_key' | 'run_js' | 'custom',
              selector: typeof q.selector === 'string' ? q.selector : undefined,
              key: typeof q.key === 'string' ? q.key : undefined,
              value: typeof q.value === 'string' ? q.value : undefined,
              jsCode: typeof q.jsCode === 'string' ? q.jsCode : undefined,
            }));

          out.apps.push({
            id: `appitem-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            artifactId,
            kind,
            title: typeof args.title === 'string' && args.title.trim() ? args.title.trim() : 'تطبيق من نواة',
            description: typeof args.description === 'string' ? args.description.trim() : undefined,
            htmlCode,
            quickCommands: quickCommands.length > 0 ? quickCommands : undefined,
            updatedAt: Date.now(),
          });
        }
      } else if (call.name === 'interact_with_webpage') {
        const actions = normalizeBrowserActionList(args.actions);
        if (actions.length > 0) {
          out.webpageInteractionRequests.push({
            actions,
            note: typeof args.note === 'string' ? args.note.trim() : undefined,
          });
        }
      } else if (call.name === 'interact_with_preview') {
        const targetArtifactId =
          typeof args.targetArtifactId === 'string' ? args.targetArtifactId.trim() : '';
        if (targetArtifactId) {
          const validAction = [
            'click',
            'set_value',
            'press_key',
            'run_js',
            'read_state',
            'patch_element',
            'inject_css',
            'get_snapshot_html',
            'custom',
          ].includes(String(args.action))
            ? (String(args.action) as PreviewCommand['action'])
            : 'custom';
          out.previewCommands.push({
            id: `cmd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            targetArtifactId,
            action: validAction,
            selector: typeof args.selector === 'string' ? args.selector : undefined,
            key: typeof args.key === 'string' ? args.key : undefined,
            value: args.value,
            jsCode: typeof args.jsCode === 'string' ? args.jsCode : undefined,
            note: typeof args.note === 'string' ? args.note : undefined,
          });
        }
      } else if (call.name === 'analyze_or_transform_data') {
        let columns: string[] = Array.isArray(args.columns)
          ? args.columns.filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
          : [];
        let rows: Array<Record<string, DataCellValue>> = [];

        const rawJson = typeof args.rowsJson === 'string' ? args.rowsJson.trim() : '';
        const rawText = typeof args.rawDataText === 'string' ? args.rawDataText.trim() : '';
        if (rawJson) {
          const parsed = parseTabularDataInput(rawJson);
          if (columns.length === 0) columns = parsed.columns;
          rows = parsed.rows;
        } else if (rawText) {
          const parsed = parseTabularDataInput(rawText);
          if (columns.length === 0) columns = parsed.columns;
          rows = parsed.rows;
        }

        if (columns.length === 0 && rows.length > 0) {
          columns = Object.keys(rows[0]);
        }

        if (columns.length > 0) {
          const stats = computeDatasetSummary(columns, rows);
          const artifactId =
            typeof args.artifactId === 'string' && args.artifactId.trim()
              ? args.artifactId.trim().slice(0, 64)
              : `data-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          const labelKey =
            typeof args.labelKey === 'string' && columns.includes(args.labelKey)
              ? args.labelKey
              : stats.suggestedChart?.labelKey;
          const valueKey =
            typeof args.valueKey === 'string' && columns.includes(args.valueKey)
              ? args.valueKey
              : stats.suggestedChart?.valueKey;
          const insights = Array.isArray(args.insights)
            ? args.insights.filter((i): i is string => typeof i === 'string' && i.trim().length > 0)
            : undefined;

          out.datasets.push({
            id: `dataitem-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            artifactId,
            title: typeof args.title === 'string' && args.title.trim() ? args.title.trim() : 'تحليل بيانات',
            summary: typeof args.summary === 'string' ? args.summary.trim() : undefined,
            columns,
            rows,
            insights,
            chartConfig:
              labelKey && valueKey
                ? { labelKey, valueKey, title: typeof args.title === 'string' ? args.title : undefined }
                : undefined,
            updatedAt: Date.now(),
          });
        }
      } else if (call.name === 'create_script_or_document') {
        const content = typeof args.content === 'string' ? args.content : '';
        if (content.trim()) {
          const rawFormat =
            typeof args.format === 'string' && args.format.trim()
              ? args.format.trim().replace(/^\./, '').toLowerCase()
              : 'txt';
          out.files.push({
            title: typeof args.title === 'string' ? args.title : 'ملف من نواة',
            filename:
              typeof args.filename === 'string' && args.filename.trim()
                ? args.filename.trim()
                : `nawa_output.${rawFormat}`,
            format: rawFormat,
            content,
          });
        }
      } else if (call.name === 'search_web_info') {
        const query = typeof args.query === 'string' ? args.query.trim() : '';
        if (query) {
          out.webSearchRequests.push(query.slice(0, 300));
        }
      } else if (call.name === 'fetch_url_content') {
        const rawUrl = typeof args.url === 'string' ? args.url.trim() : '';
        const safeUrl = normalizeWebUrlInput(rawUrl) || sanitizeExternalUrl(rawUrl);
        if (safeUrl) {
          out.fetchUrlRequests.push(safeUrl);
        }
      } else if (call.name === 'open_external_link') {
        const rawUrl = typeof args.url === 'string' ? args.url.trim() : '';
        const safeUrl =
          normalizeWebUrlInput(rawUrl) ||
          sanitizeExternalUrl(rawUrl) ||
          resolveKnownSiteAliasUrl(rawUrl);
        if (safeUrl) {
          let fallbackHost = safeUrl;
          try {
            fallbackHost = new URL(safeUrl).hostname;
          } catch {
            // keep safeUrl
          }
          out.externalLinkRequests.push({
            id: `ext-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            url: safeUrl,
            title:
              typeof args.title === 'string' && args.title.trim()
                ? args.title.trim().slice(0, 90)
                : `فتح ${fallbackHost}`,
            description:
              typeof args.description === 'string' && args.description.trim()
                ? args.description.trim().slice(0, 180)
                : undefined,
            readPage: Boolean(args.readPage),
          });
        }
      } else if (call.name === 'analyze_video_project') {
        out.videoAnalyzeRequests.push({
          projectId: typeof args.projectId === 'string' && args.projectId.trim() ? args.projectId.trim() : undefined,
        });
      } else if (call.name === 'edit_video_project') {
        const rawOps = Array.isArray(args.operations) ? args.operations : [];
        const parsedOps: VideoEditOperation[] = [];
        for (const item of rawOps) {
          if (!item || typeof item !== 'object') continue;
          const o = item as Record<string, unknown>;
          const type = String(o.type || '').trim();
          let patch: Record<string, unknown> = {};
          if (typeof o.patchJson === 'string' && o.patchJson.trim()) {
            try {
              const p = JSON.parse(o.patchJson);
              if (p && typeof p === 'object') patch = p as Record<string, unknown>;
            } catch {
              patch = {};
            }
          }
          // Merge convenient top-level fields if Gemini supplied them directly without patchJson
          for (const k of [
            'brightness',
            'contrast',
            'saturation',
            'gamma',
            'temperature',
            'hue',
            'exposure',
            'autoLevels',
            'blur',
            'sharpen',
            'vignette',
            'invert',
            'flipH',
            'flipV',
            'rotate',
            'speed',
            'reverse',
            'fadeIn',
            'fadeOut',
            'fadeColor',
            'zoom',
            'pixelate',
            'letterbox',
            'mirrorSplit',
            'borderWidth',
            'borderColor',
            'watermarkText',
            'aspectRatio',
            'volume',
            'muted',
            'normalize',
            'denoise',
            'bass',
            'treble',
            'x',
            'y',
            'width',
            'height',
            'k1',
            'k2',
            'keyColor',
            'bgColor',
            'similarity',
            'blend',
            'declick',
            'compressor',
            'echo',
            'highpass',
            'lowpass',
            'voicePreset',
            'clear',
            'clearAll',
            'removeFreeze',
            'removeBlack',
            'fontSize',
            'color',
            'backgroundColor',
            'backgroundOpacity',
            'fontFamily',
            'bold',
            'shadow',
            'animation',
            'duration',
          ]) {
            if (o[k] !== undefined && patch[k] === undefined) {
              patch[k] = o[k];
            }
          }
          const rawStartTime = o.startTime ?? o.start ?? o.from ?? patch.startTime ?? patch.start ?? patch.from;
          const rawEndTime = o.endTime ?? o.end ?? o.to ?? patch.endTime ?? patch.end ?? patch.to;
          if (type === 'cut_range' && rawStartTime !== undefined && rawEndTime !== undefined) {
            parsedOps.push({
              type: 'cut_range',
              startTime: rawStartTime as string | number,
              endTime: rawEndTime as string | number,
              reason: typeof o.reason === 'string' ? o.reason : undefined,
            });
          } else if (type === 'trim' && rawStartTime !== undefined && rawEndTime !== undefined) {
            parsedOps.push({
              type: 'trim',
              startTime: rawStartTime as string | number,
              endTime: rawEndTime as string | number,
            });
          } else if (type === 'split_at' && (o.time ?? rawStartTime) !== undefined) {
            parsedOps.push({ type: 'split_at', time: (o.time ?? rawStartTime) as string | number });
          } else if (type === 'delete_segment' && typeof o.segmentId === 'string') {
            parsedOps.push({ type: 'delete_segment', segmentId: o.segmentId });
          } else if (type === 'restore_segment' && typeof o.segmentId === 'string') {
            parsedOps.push({ type: 'restore_segment', segmentId: o.segmentId });
          } else if (type === 'move_segment' && typeof o.segmentId === 'string') {
            parsedOps.push({
              type: 'move_segment',
              segmentId: o.segmentId,
              direction: o.direction === 'up' ? 'up' : 'down',
            });
          } else if (type === 'remove_silences') {
            parsedOps.push({
              type: 'remove_silences',
              minDuration: typeof o.minDuration === 'number' ? o.minDuration : 1.2,
            });
          } else if (type === 'set_filter' && typeof o.preset === 'string') {
            parsedOps.push({ type: 'set_filter', preset: o.preset as any });
          } else if (type === 'adjust_color') {
            parsedOps.push({ type: 'adjust_color', patch });
          } else if (type === 'set_effects') {
            parsedOps.push({ type: 'set_effects', patch });
          } else if (type === 'add_text') {
            const text = String(o.text || patch.text || '').trim();
            if (text) {
              const st = rawStartTime ?? 0;
              const en = rawEndTime ?? (typeof st === 'number' ? st + 4 : undefined);
              parsedOps.push({
                type: 'add_text',
                overlay: {
                  ...patch,
                  text,
                  ...(o.x !== undefined ? { x: Number(o.x) } : {}),
                  ...(o.y !== undefined ? { y: Number(o.y) } : {}),
                  ...(o.fontSize !== undefined ? { fontSize: Number(o.fontSize) } : {}),
                  ...(typeof o.color === 'string' ? { color: o.color } : {}),
                  startTime: st as any,
                  ...(en !== undefined ? { endTime: en as any } : {}),
                },
              });
            }
          } else if (type === 'update_text' && typeof o.id === 'string') {
            parsedOps.push({ type: 'update_text', id: o.id, patch: { ...patch, ...(o.text ? { text: String(o.text) } : {}) } });
          } else if (type === 'remove_text' && typeof o.id === 'string') {
            parsedOps.push({ type: 'remove_text', id: o.id });
          } else if (type === 'add_subtitle') {
            const text = String(o.text || patch.text || '').trim();
            if (text) {
              const stVal = rawStartTime ?? 0;
              const enVal =
                rawEndTime ??
                (Number.isFinite(Number(stVal)) ? Number(stVal) + 3 : '00:00:03');
              parsedOps.push({
                type: 'add_subtitle',
                cue: {
                  text,
                  startTime: stVal as string | number,
                  endTime: enVal as string | number,
                },
              });
            }
          } else if (type === 'update_subtitle' && typeof o.id === 'string') {
            parsedOps.push({
              type: 'update_subtitle',
              id: o.id,
              patch: {
                ...patch,
                ...(o.text ? { text: String(o.text) } : {}),
                ...(rawStartTime !== undefined ? { startTime: rawStartTime as any } : {}),
                ...(rawEndTime !== undefined ? { endTime: rawEndTime as any } : {}),
              },
            });
          } else if (type === 'remove_subtitle' && typeof o.id === 'string') {
            parsedOps.push({ type: 'remove_subtitle', id: o.id });
          } else if (type === 'set_subtitles') {
            let rawCues: unknown[] = [];
            if (Array.isArray(o.cues)) rawCues = o.cues;
            else if (Array.isArray(patch.cues)) rawCues = patch.cues as unknown[];
            else if (typeof o.cuesJson === 'string' && o.cuesJson.trim()) {
              try {
                const parsedCues = JSON.parse(o.cuesJson);
                if (Array.isArray(parsedCues)) rawCues = parsedCues;
              } catch {
                rawCues = [];
              }
            }
            const validCues = rawCues
              .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
              .map((c) => ({
                startTime: (c.startTime ?? c.start ?? 0) as string | number,
                endTime: (c.endTime ?? c.end ?? 2.5) as string | number,
                text: String(c.text || '').trim(),
              }))
              .filter((c) => Boolean(c.text));
            if (validCues.length > 0) {
              parsedOps.push({ type: 'set_subtitles', cues: validCues });
            }
          } else if (type === 'add_sfx') {
            const sfxType = String(o.sfxType || patch.type || 'pop') as any;
            parsedOps.push({
              type: 'add_sfx',
              sfx: {
                ...patch,
                type: sfxType,
                startTime: (rawStartTime ?? 0) as any,
                ...(o.volume !== undefined ? { volume: Number(o.volume) } : {}),
              },
            });
          } else if (type === 'remove_sfx' && typeof o.id === 'string') {
            parsedOps.push({ type: 'remove_sfx', id: o.id });
          } else if (type === 'set_audio') {
            parsedOps.push({ type: 'set_audio', patch });
          } else if (type === 'set_bg_audio_volume') {
            parsedOps.push({
              type: 'set_bg_audio_volume',
              volume: typeof (o.volume ?? patch.volume) === 'number' ? Number(o.volume ?? patch.volume) : 0.4,
              loop: (o.loop ?? patch.loop) !== undefined ? Boolean(o.loop ?? patch.loop) : undefined,
            });
          } else if (type === 'clear_bg_audio') {
            parsedOps.push({ type: 'clear_bg_audio' });
          } else if (type === 'set_extract_audio') {
            parsedOps.push({ type: 'set_extract_audio', enabled: Boolean(o.enabled ?? true) });
          } else if (type === 'fix_fast_motion') {
            const rawMode = String(o.mode ?? patch.mode ?? 'balanced');
            const mode = rawMode === 'off' || rawMode === 'light' || rawMode === 'strong' ? rawMode : 'balanced';
            parsedOps.push({
              type: 'fix_fast_motion',
              mode,
              cutExtremeGlitches: Boolean(o.cutExtremeGlitches ?? patch.cutExtremeGlitches ?? false),
              minSpikeScore: typeof (o.minSpikeScore ?? patch.minSpikeScore) === 'number' ? Number(o.minSpikeScore ?? patch.minSpikeScore) : undefined,
            });
          } else if (type === 'remove_fast_motion_glitches') {
            parsedOps.push({
              type: 'remove_fast_motion_glitches',
              minDuration: typeof (o.minDuration ?? patch.minDuration) === 'number' ? Number(o.minDuration ?? patch.minDuration) : undefined,
              minSpikeScore: typeof (o.minSpikeScore ?? patch.minSpikeScore) === 'number' ? Number(o.minSpikeScore ?? patch.minSpikeScore) : undefined,
            });
          } else if (type === 'stabilize_video') {
            parsedOps.push({
              type: 'stabilize_video',
              strength: typeof (o.strength ?? patch.strength) === 'number' ? Number(o.strength ?? patch.strength) : undefined,
            });
          } else if (type === 'denoise_video') {
            parsedOps.push({
              type: 'denoise_video',
              strength: typeof (o.strength ?? patch.strength) === 'number' ? Number(o.strength ?? patch.strength) : undefined,
            });
          } else if (type === 'deblock_video') {
            parsedOps.push({
              type: 'deblock_video',
              strength: typeof (o.strength ?? patch.strength) === 'number' ? Number(o.strength ?? patch.strength) : undefined,
            });
          } else if (type === 'deflicker_video') {
            parsedOps.push({ type: 'deflicker_video', enabled: Boolean(o.enabled ?? patch.enabled ?? true) });
          } else if (type === 'deblur_clarity') {
            parsedOps.push({
              type: 'deblur_clarity',
              strength: typeof (o.strength ?? patch.strength) === 'number' ? Number(o.strength ?? patch.strength) : undefined,
            });
          } else if (type === 'set_film_grain') {
            parsedOps.push({
              type: 'set_film_grain',
              strength: typeof (o.strength ?? patch.strength) === 'number' ? Number(o.strength ?? patch.strength) : undefined,
            });
          } else if (type === 'remove_freeze_and_black') {
            parsedOps.push({
              type: 'remove_freeze_and_black',
              removeFreeze: (o.removeFreeze ?? patch.removeFreeze) !== false,
              removeBlack: (o.removeBlack ?? patch.removeBlack) !== false,
              minDuration: typeof (o.minDuration ?? patch.minDuration) === 'number' ? Number(o.minDuration ?? patch.minDuration) : undefined,
            });
          } else if (type === 'auto_crop_borders') {
            parsedOps.push({ type: 'auto_crop_borders' });
          } else if (type === 'set_manual_crop') {
            parsedOps.push({
              type: 'set_manual_crop',
              x: typeof (o.x ?? patch.x) === 'number' ? Number(o.x ?? patch.x) : undefined,
              y: typeof (o.y ?? patch.y) === 'number' ? Number(o.y ?? patch.y) : undefined,
              width: typeof (o.width ?? patch.width) === 'number' ? Number(o.width ?? patch.width) : undefined,
              height: typeof (o.height ?? patch.height) === 'number' ? Number(o.height ?? patch.height) : undefined,
              clear: Boolean(o.clear ?? patch.clear ?? false),
            });
          } else if (type === 'add_privacy_region') {
            const rawMode = String(o.mode ?? patch.mode ?? 'blur');
            const regMode = rawMode === 'pixelate' || rawMode === 'delogo' || rawMode === 'blackout' ? rawMode : 'blur';
            parsedOps.push({
              type: 'add_privacy_region',
              region: {
                ...patch,
                mode: regMode,
                strength: typeof (o.strength ?? patch.strength) === 'number' ? Number(o.strength ?? patch.strength) : undefined,
                startTime: (o.startTime ?? patch.startTime) as string | number | undefined,
                endTime: (o.endTime ?? patch.endTime) as string | number | undefined,
                label: typeof (o.reason ?? patch.label) === 'string' ? String(o.reason ?? patch.label) : undefined,
              },
            });
          } else if (type === 'remove_privacy_region') {
            parsedOps.push({
              type: 'remove_privacy_region',
              id: typeof o.id === 'string' ? o.id : undefined,
              clearAll: Boolean(o.clearAll ?? patch.clearAll ?? !o.id),
            });
          } else if (type === 'set_lens_correction') {
            parsedOps.push({
              type: 'set_lens_correction',
              k1: typeof (o.k1 ?? patch.k1) === 'number' ? Number(o.k1 ?? patch.k1) : undefined,
              k2: typeof (o.k2 ?? patch.k2) === 'number' ? Number(o.k2 ?? patch.k2) : undefined,
            });
          } else if (type === 'set_frame_rate') {
            const rawFps = Number(o.fps ?? patch.fps ?? 30);
            const fps = ([0, 24, 25, 30, 60].includes(rawFps) ? rawFps : 30) as 0 | 24 | 25 | 30 | 60;
            parsedOps.push({
              type: 'set_frame_rate',
              fps,
              smoothMotion: Boolean(o.smoothMotion ?? patch.smoothMotion ?? true),
            });
          } else if (type === 'set_chroma_key') {
            parsedOps.push({
              type: 'set_chroma_key',
              enabled: (o.enabled ?? patch.enabled) !== false,
              keyColor: typeof (o.keyColor ?? patch.keyColor ?? o.color ?? patch.color) === 'string' ? String(o.keyColor ?? patch.keyColor ?? o.color ?? patch.color) : undefined,
              bgColor: typeof (o.bgColor ?? patch.bgColor ?? o.backgroundColor ?? patch.backgroundColor) === 'string' ? String(o.bgColor ?? patch.bgColor ?? o.backgroundColor ?? patch.backgroundColor) : undefined,
              similarity: typeof (o.similarity ?? patch.similarity) === 'number' ? Number(o.similarity ?? patch.similarity) : undefined,
              blend: typeof (o.blend ?? patch.blend) === 'number' ? Number(o.blend ?? patch.blend) : undefined,
            });
          } else if (type === 'add_highlight_box') {
            parsedOps.push({
              type: 'add_highlight_box',
              box: {
                ...patch,
                startTime: (o.startTime ?? patch.startTime) as string | number | undefined,
                endTime: (o.endTime ?? patch.endTime) as string | number | undefined,
                label: typeof (o.reason ?? patch.label) === 'string' ? String(o.reason ?? patch.label) : undefined,
              },
            });
          } else if (type === 'remove_highlight_box') {
            parsedOps.push({
              type: 'remove_highlight_box',
              id: typeof o.id === 'string' ? o.id : undefined,
              clearAll: Boolean(o.clearAll ?? patch.clearAll ?? !o.id),
            });
          } else if (type === 'remove_image_overlay') {
            parsedOps.push({
              type: 'remove_image_overlay',
              id: typeof o.id === 'string' ? o.id : undefined,
              clearAll: Boolean(o.clearAll ?? patch.clearAll ?? !o.id),
            });
          } else if (type === 'set_audio_fx_pro') {
            parsedOps.push({ type: 'set_audio_fx_pro', patch });
          } else if (type === 'set_export_quality') {
            const rawQ = String(o.quality ?? patch.quality ?? 'balanced');
            const quality = rawQ === 'high' || rawQ === 'small' ? rawQ : 'balanced';
            parsedOps.push({ type: 'set_export_quality', quality });
          } else if (type === 'set_watermark') {
            parsedOps.push({
              type: 'set_watermark',
              text: String(o.text ?? patch.text ?? patch.watermarkText ?? ''),
            });
          } else if (type === 'set_border') {
            parsedOps.push({
              type: 'set_border',
              width: Number(o.width ?? patch.width ?? patch.borderWidth ?? 0),
              color: typeof (o.color ?? patch.color ?? patch.borderColor) === 'string' ? String(o.color ?? patch.color ?? patch.borderColor) : undefined,
            });
          } else if (type === 'set_mirror_split') {
            const rawM = String(o.mode ?? patch.mode ?? o.mirrorSplit ?? patch.mirrorSplit ?? 'none');
            parsedOps.push({
              type: 'set_mirror_split',
              mode: rawM === 'left' || rawM === 'right' ? rawM : 'none',
            });
          } else if (type === 'reset_all') {
            parsedOps.push({ type: 'reset_all' });
          }
        }
        if (parsedOps.length > 0) {
          out.videoEditRequests.push({
            projectId: typeof args.projectId === 'string' && args.projectId.trim() ? args.projectId.trim() : undefined,
            operations: parsedOps,
          });
        }
      } else if (call.name === 'render_video_project') {
        const rawFmt = String(args.format || 'mp4');
        const format: VideoOutputFormat = rawFmt === 'webm' || rawFmt === 'mp3' ? rawFmt : 'mp4';
        out.videoRenderRequests.push({
          projectId: typeof args.projectId === 'string' && args.projectId.trim() ? args.projectId.trim() : undefined,
          format,
        });
      } else if (call.name === 'remember_memory') {
        const content = typeof args.content === 'string' ? args.content.trim() : '';
        if (content) {
          const validKinds: LongTermMemoryKind[] = ['self', 'fact', 'preference', 'correction', 'project', 'video', 'instruction'];
          const kind = validKinds.includes(args.kind as LongTermMemoryKind) ? (args.kind as LongTermMemoryKind) : 'fact';
          out.memorySaveRequests.push({
            content,
            kind,
            importance: typeof args.importance === 'number' ? args.importance : 4,
            tags: Array.isArray(args.tags) ? args.tags.map(String) : [],
          });
        }
      } else if (call.name === 'recall_memory') {
        const query = typeof args.query === 'string' ? args.query.trim() : '';
        if (query) {
          out.memoryRecallRequests.push({
            query,
            limit: typeof args.limit === 'number' ? Math.min(30, Math.max(1, Math.round(args.limit))) : 12,
          });
        }
      } else if (call.name === 'forget_memory') {
        const idOrQuery = typeof args.idOrQuery === 'string' ? args.idOrQuery.trim() : '';
        if (idOrQuery) {
          out.memoryForgetRequests.push({ idOrQuery });
        }
      } else if (call.name === 'control_app') {
        const action = typeof args.action === 'string' ? args.action.trim() : '';
        if (action) {
          const rawFmt = String(args.format || 'mp4');
          out.appControlCommands.push({
            action,
            mode: args.mode === 'web' || args.mode === 'chat' ? args.mode : undefined,
            modal: typeof args.modal === 'string' ? args.modal : undefined,
            theme: args.theme === 'light' || args.theme === 'dark' || args.theme === 'system' ? args.theme : undefined,
            fontScale: args.fontScale === 'small' || args.fontScale === 'normal' || args.fontScale === 'large' ? args.fontScale : undefined,
            sidebarOpen: typeof args.sidebarOpen === 'boolean' ? args.sidebarOpen : undefined,
            conversationId: typeof args.conversationId === 'string' ? args.conversationId : undefined,
            keepCurrent: typeof args.keepCurrent === 'boolean' ? args.keepCurrent : undefined,
            title: typeof args.title === 'string' ? args.title : undefined,
            command: typeof args.command === 'string' ? args.command : undefined,
            url: typeof args.url === 'string' ? args.url : undefined,
            memoryKey: typeof args.memoryKey === 'string' ? args.memoryKey : undefined,
            memoryValue: typeof args.memoryValue === 'string' ? args.memoryValue : undefined,
            format: rawFmt === 'webm' || rawFmt === 'mp3' ? rawFmt : 'mp4',
            enabled: typeof args.enabled === 'boolean' ? args.enabled : undefined,
          });
        }
      } else if (call.name === 'ui_dom_control') {
        const action = typeof args.action === 'string' ? args.action.trim() : '';
        if (action) {
          let colors: Record<string, unknown> | undefined;
          if (typeof args.colorsJson === 'string' && args.colorsJson.trim()) {
            try {
              const parsed = JSON.parse(args.colorsJson);
              if (parsed && typeof parsed === 'object') colors = parsed as Record<string, unknown>;
            } catch {
              colors = undefined;
            }
          }
          let styles: Record<string, unknown> | undefined;
          if (typeof args.stylesJson === 'string' && args.stylesJson.trim()) {
            try {
              const parsed = JSON.parse(args.stylesJson);
              if (parsed && typeof parsed === 'object') styles = parsed as Record<string, unknown>;
            } catch {
              styles = undefined;
            }
          }
          const windowSizes =
            args.sidebarWidthPx !== undefined ||
            args.chatMaxWidthPx !== undefined ||
            args.composerMinHeightPx !== undefined
              ? {
                  sidebarWidthPx: args.sidebarWidthPx,
                  chatMaxWidthPx: args.chatMaxWidthPx,
                  composerMinHeightPx: args.composerMinHeightPx,
                }
              : undefined;
          const layoutOrder =
            args.sidebarSide !== undefined ||
            args.toolbarPosition !== undefined ||
            args.reverseComposerControls !== undefined
              ? {
                  sidebarSide: args.sidebarSide,
                  toolbarPosition: args.toolbarPosition,
                  reverseComposerControls: args.reverseComposerControls,
                }
              : undefined;
          const messageStyle =
            args.modelRadiusPx !== undefined ||
            args.userRadiusPx !== undefined ||
            args.modelBgColor !== undefined ||
            args.userBgColor !== undefined ||
            args.modelLabel !== undefined ||
            args.userLabel !== undefined ||
            args.hideTimestamps !== undefined ||
            args.hideCopyButton !== undefined ||
            args.modelTextColor !== undefined ||
            args.userTextColor !== undefined ||
            args.modelBorderColor !== undefined ||
            args.userBorderColor !== undefined ||
            args.fontSizePx !== undefined
              ? {
                  modelRadiusPx: args.modelRadiusPx,
                  userRadiusPx: args.userRadiusPx,
                  modelBgColor: args.modelBgColor,
                  userBgColor: args.userBgColor,
                  modelLabel: args.modelLabel,
                  userLabel: args.userLabel,
                  hideTimestamps: args.hideTimestamps,
                  hideCopyButton: args.hideCopyButton,
                  modelTextColor: args.modelTextColor,
                  userTextColor: args.userTextColor,
                  modelBorderColor: args.modelBorderColor,
                  userBorderColor: args.userBorderColor,
                  fontSizePx: args.fontSizePx,
                }
              : undefined;
          const behavior =
            args.draggable !== undefined ||
            args.resizable !== undefined ||
            args.offsetX !== undefined ||
            args.offsetY !== undefined ||
            args.widthPx !== undefined ||
            args.heightPx !== undefined ||
            args.rotateDeg !== undefined ||
            args.scale !== undefined
              ? {
                  selector: typeof args.selector === 'string' ? args.selector : undefined,
                  draggable: typeof args.draggable === 'boolean' ? args.draggable : undefined,
                  resizable: typeof args.resizable === 'boolean' ? args.resizable : undefined,
                  offsetX: typeof args.offsetX === 'number' ? args.offsetX : undefined,
                  offsetY: typeof args.offsetY === 'number' ? args.offsetY : undefined,
                  widthPx: typeof args.widthPx === 'number' ? args.widthPx : undefined,
                  heightPx: typeof args.heightPx === 'number' ? args.heightPx : undefined,
                  rotateDeg: typeof args.rotateDeg === 'number' ? args.rotateDeg : undefined,
                  scale: typeof args.scale === 'number' ? args.scale : undefined,
                }
              : undefined;
          out.uiDomCommands.push({
            action,
            themePreset: typeof args.themePreset === 'string' ? args.themePreset : undefined,
            fontScale: typeof args.fontScale === 'string' ? args.fontScale : undefined,
            density: typeof args.density === 'string' ? args.density : undefined,
            target: typeof args.target === 'string' ? args.target : undefined,
            selector: typeof args.selector === 'string' ? args.selector : undefined,
            text: typeof args.text === 'string' ? args.text : undefined,
            styles,
            behavior,
            patchId: typeof args.patchId === 'string' ? args.patchId : undefined,
            windowSizes,
            layoutOrder,
            messageStyle,
            appFontSizePx: typeof args.appFontSizePx === 'number' ? args.appFontSizePx : undefined,
            spacingPx: typeof args.spacingPx === 'number' ? args.spacingPx : undefined,
            colors,
            notice: typeof args.notice === 'string' ? args.notice : undefined,
            customBackground: typeof args.customBackground === 'string' ? args.customBackground : undefined,
            customCss: typeof args.customCss === 'string' ? args.customCss : undefined,
          });
          if (behavior && action !== 'set_behavior' && action !== 'clear_behavior') {
            out.uiDomCommands.push({ action: 'set_behavior', selector: behavior.selector, behavior });
          }
          if (layoutOrder && action !== 'reorder_layout') {
            out.uiDomCommands.push({ action: 'reorder_layout', layoutOrder });
          }
          if (messageStyle && action !== 'style_messages') {
            out.uiDomCommands.push({ action: 'style_messages', messageStyle });
          }
          if (windowSizes && action !== 'resize_window') {
            out.uiDomCommands.push({ action: 'resize_window', windowSizes });
          }
        }
      } else if (call.name === 'dynamic_widget') {
        const action = typeof args.action === 'string' ? args.action.trim() : '';
        if (action) {
          out.dynamicWidgetCommands.push({
            action,
            id: typeof args.id === 'string' ? args.id : undefined,
            title: typeof args.title === 'string' ? args.title : undefined,
            html: typeof args.html === 'string' ? args.html : undefined,
            css: typeof args.css === 'string' ? args.css : undefined,
            js: typeof args.js === 'string' ? args.js : undefined,
            position: typeof args.position === 'string' ? args.position : undefined,
            widthPx: typeof args.widthPx === 'number' ? args.widthPx : undefined,
            heightPx: typeof args.heightPx === 'number' ? args.heightPx : undefined,
          });
        }
      } else if (call.name === 'send_push_notification') {
        const body = typeof args.body === 'string' ? args.body.trim() : '';
        if (body) {
          out.pushNotificationRequests.push({
            title: typeof args.title === 'string' ? args.title : 'نواة',
            body,
            delaySeconds: typeof args.delaySeconds === 'number' ? args.delaySeconds : 0,
            repeatEveryMinutes: typeof args.repeatEveryMinutes === 'number' ? args.repeatEveryMinutes : undefined,
            silent: Boolean(args.silent),
            tag: typeof args.tag === 'string' ? args.tag : undefined,
            url: typeof args.url === 'string' ? args.url : '/',
          });
        }
      } else if (call.name === 'auto_execute') {
        const action = typeof args.action === 'string' ? args.action.trim() : '';
        if (action) {
          const rawFmt = String(args.format || 'mp4');
          out.autoExecuteCommands.push({
            action,
            command: typeof args.command === 'string' ? args.command : undefined,
            format: rawFmt === 'webm' || rawFmt === 'mp3' ? rawFmt : 'mp4',
            note: typeof args.note === 'string' ? args.note : undefined,
          });
        }
      } else if (call.name === 'manage_automation_rules') {
        const action = typeof args.action === 'string' ? args.action.trim() : '';
        if (action) {
          out.automationCommands.push({ ...args, action });
        }
      } else if (call.name === 'manage_challenges') {
        const action = typeof args.action === 'string' ? args.action.trim() : '';
        if (action) {
          out.challengeCommands.push({ ...args, action });
        }
      } else if (call.name === 'import_video_media') {
        const url = typeof args.url === 'string' ? args.url.trim() : '';
        const rawKind = String(args.kind || '').toLowerCase();
        const kind: 'music' | 'image' | 'video' =
          rawKind === 'image' || rawKind === 'photo' || rawKind === 'sticker' || rawKind === 'logo'
            ? 'image'
            : rawKind === 'video' || rawKind === 'clip'
            ? 'video'
            : 'music';
        if (url) {
          out.videoImportRequests.push({
            projectId: typeof args.projectId === 'string' ? args.projectId.trim() : undefined,
            url,
            kind,
            volume: typeof args.volume === 'number' ? args.volume : undefined,
            loop: typeof args.loop === 'boolean' ? args.loop : undefined,
            startTime: typeof args.startTime === 'number' ? args.startTime : undefined,
            endTime: typeof args.endTime === 'number' ? args.endTime : undefined,
            x: typeof args.x === 'number' ? args.x : undefined,
            y: typeof args.y === 'number' ? args.y : undefined,
            widthPct: typeof args.widthPct === 'number' ? args.widthPct : undefined,
            opacity: typeof args.opacity === 'number' ? args.opacity : undefined,
          });
        }
      } else if (call.name === 'auto_montage_video') {
        const rawStyle = String(args.style || 'dynamic').toLowerCase();
        const style: 'cinematic' | 'reels' | 'clean_fix' | 'dynamic' =
          rawStyle === 'cinematic' || rawStyle === 'reels' || rawStyle === 'clean_fix'
            ? rawStyle
            : 'dynamic';
        const rawRatio = typeof args.aspectRatio === 'string' ? args.aspectRatio.trim() : '';
        const aspectRatio: VideoAspectRatio | undefined =
          ['original', '16:9', '9:16', '1:1', '4:5', '4:3'].includes(rawRatio)
            ? (rawRatio as VideoAspectRatio)
            : undefined;
        const rawPace = typeof args.pace === 'string' ? args.pace.toLowerCase() : '';
        const pace: 'fast' | 'normal' | 'chill' | undefined =
          rawPace === 'fast' || rawPace === 'normal' || rawPace === 'chill' ? rawPace : undefined;
        const rawFmt = String(args.format || 'mp4').toLowerCase();
        out.videoAutoMontageRequests.push({
          projectId: typeof args.projectId === 'string' ? args.projectId.trim() : undefined,
          style,
          aspectRatio,
          pace,
          addCaptions: Boolean(args.addCaptions),
          captionLanguage: typeof args.captionLanguage === 'string' ? args.captionLanguage.trim() : undefined,
          format: rawFmt === 'webm' || rawFmt === 'mp3' ? rawFmt : 'mp4',
        });
      } else if (call.name === 'auto_caption_video') {
        out.videoAutoCaptionRequests.push({
          projectId: typeof args.projectId === 'string' && args.projectId.trim() ? args.projectId.trim() : undefined,
          language: typeof args.language === 'string' && args.language.trim() ? args.language.trim() : undefined,
          translateTo: typeof args.translateTo === 'string' && args.translateTo.trim() ? args.translateTo.trim() : undefined,
        });
      } else if (call.name === 'undo_video_edit') {
        out.videoUndoRequests.push({
          projectId: typeof args.projectId === 'string' && args.projectId.trim() ? args.projectId.trim() : undefined,
        });
      } else if (call.name === 'overlord_hud') {
        const action = typeof args.action === 'string' ? args.action.trim() : '';
        if (action) {
          out.overlordCommands.push({
            action,
            id: typeof args.id === 'string' ? args.id.trim() : undefined,
            title: typeof args.title === 'string' ? args.title : undefined,
            description: typeof args.description === 'string' ? args.description : undefined,
            kind: typeof args.kind === 'string' ? args.kind : undefined,
            code: typeof args.code === 'string' ? args.code : undefined,
            css: typeof args.css === 'string' ? args.css : undefined,
            html: typeof args.html === 'string' ? args.html : undefined,
            position: typeof args.position === 'string' ? args.position : undefined,
            enabled: typeof args.enabled === 'boolean' ? args.enabled : undefined,
          });
        }
      } else if (call.name === 'open_external_app') {
        const appName = typeof args.appName === 'string' ? args.appName.trim() : '';
        const rawAction = typeof args.action === 'string' ? args.action.trim() : 'open';
        const allowedActions: ExternalAppAction[] = [
          'open',
          'search',
          'open_channel',
          'open_profile',
          'play_video',
          'open_url',
          'send_message',
          'navigate',
          'compose',
        ];
        const action: ExternalAppAction = allowedActions.includes(rawAction as ExternalAppAction)
          ? (rawAction as ExternalAppAction)
          : 'open';
        const query = typeof args.query === 'string' ? args.query.trim() : undefined;
        const target = typeof args.target === 'string' ? args.target.trim() : undefined;
        const url = typeof args.url === 'string' ? args.url.trim() : undefined;
        const messageText = typeof args.messageText === 'string' ? args.messageText.trim() : undefined;
        if (appName || url || query || target || action !== 'open') {
          out.externalAppLaunches.push({
            appName: appName || undefined,
            action,
            query: query || undefined,
            target: target || undefined,
            url: url || undefined,
            messageText: messageText || undefined,
            note: typeof args.note === 'string' ? args.note : undefined,
          });
        }
      } else if (call.name === 'delete_own_message') {
        const rawTarget = String(args.target || 'last_assistant').trim();
        const target: 'last_assistant' | 'message_id' | 'all_assistant' =
          rawTarget === 'message_id' || rawTarget === 'all_assistant'
            ? rawTarget
            : 'last_assistant';
        out.deleteMessageCommands.push({
          target,
          messageId: typeof args.messageId === 'string' ? args.messageId.trim() : undefined,
        });
      } else if (
        call.name === 'app_list_files' ||
        call.name === 'app_read_file' ||
        call.name === 'app_write_file' ||
        call.name === 'app_patch_file' ||
        call.name === 'app_delete_file' ||
        call.name === 'app_revert_file'
      ) {
        out.selfEditCalls.push({
          id: typeof (call as { id?: unknown }).id === 'string' ? (call as { id?: string }).id : undefined,
          name: call.name,
          args,
        });
      } else if (call.name === 'schedule_chat_message') {
        const rawDelay = Number(args.delaySeconds);
        const delaySeconds = Number.isFinite(rawDelay) ? Math.max(5, Math.min(86400, Math.round(rawDelay))) : 30;
        const rawRepeat = args.repeatEveryMinutes !== undefined ? Number(args.repeatEveryMinutes) : undefined;
        const repeatEveryMinutes =
          rawRepeat !== undefined && Number.isFinite(rawRepeat) && rawRepeat >= 1
            ? Math.min(1440, Math.round(rawRepeat))
            : undefined;
        const messageText = typeof args.messageText === 'string' ? args.messageText.trim().slice(0, 1200) : undefined;
        const topic = typeof args.topic === 'string' ? args.topic.trim().slice(0, 400) : undefined;
        out.scheduledMessages.push({
          id: `sch_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          delaySeconds,
          repeatEveryMinutes,
          messageText: messageText || undefined,
          topic: topic || undefined,
          alsoPush: Boolean(args.alsoPush),
        });
      } else if (call.name === 'android_autoclick') {
        out.androidAutoClickCalls.push({
          id: typeof (call as { id?: unknown }).id === 'string' ? (call as { id?: string }).id : undefined,
          args,
        });
      } else if (call.name === 'create_2d_animation') {
        const prompt = typeof args.prompt === 'string' ? args.prompt.trim() : '';
        if (prompt) {
          const ar = String(args.aspectRatio || '16:9');
          out.animation2dRequests.push({
            prompt,
            aspectRatio: ar === '9:16' || ar === '1:1' ? ar : '16:9',
            durationSec: typeof args.durationSec === 'number' ? args.durationSec : undefined,
          });
        }
      } else if (call.name === 'launch_skydive_overlay') {
        const act = String(args.action || 'open').toLowerCase() === 'close' ? 'close' : 'open';
        out.skydiveCommands.push({ action: act });
      }
    }
    return out;
  }

  const SELF_EDIT_TOOL_NAMES = new Set([
    'app_list_files',
    'app_read_file',
    'app_write_file',
    'app_patch_file',
    'app_delete_file',
    'app_revert_file',
  ]);

  function executeSingleSelfEditTool(
    name: string,
    args: Record<string, unknown>
  ): { result: Record<string, unknown>; eventSummary?: string } {
    try {
      if (name === 'app_list_files') {
        const files = listAppFiles({
          dir: typeof args.dir === 'string' ? args.dir : undefined,
          query: typeof args.query === 'string' ? args.query : undefined,
          limit: typeof args.limit === 'number' ? args.limit : undefined,
        });
        return {
          result: { ok: true, count: files.length, files },
        };
      }
      if (name === 'app_read_file') {
        const file = readAppFile(
          String(args.path || ''),
          typeof args.startLine === 'number' ? args.startLine : undefined,
          typeof args.endLine === 'number' ? args.endLine : undefined
        );
        return {
          result: { ok: true, ...file },
        };
      }
      if (name === 'app_write_file') {
        const res = writeAppFile(
          String(args.path || ''),
          String(args.content ?? ''),
          typeof args.reason === 'string' ? args.reason : undefined
        );
        return { result: { ...res }, eventSummary: res.summary };
      }
      if (name === 'app_patch_file') {
        const res = patchAppFile(
          String(args.path || ''),
          String(args.target ?? ''),
          String(args.replacement ?? ''),
          Boolean(args.allowMultiple),
          typeof args.reason === 'string' ? args.reason : undefined
        );
        return { result: { ...res }, eventSummary: res.summary };
      }
      if (name === 'app_delete_file') {
        const res = deleteAppFile(
          String(args.path || ''),
          typeof args.reason === 'string' ? args.reason : undefined
        );
        return { result: { ...res }, eventSummary: res.summary };
      }
      if (name === 'app_revert_file') {
        const res = revertAppFile(String(args.backupIdOrPath || ''));
        return { result: { ...res }, eventSummary: res.summary };
      }
      return { result: { ok: false, error: `أداة غير معروفة: ${name}` } };
    } catch (err) {
      return {
        result: {
          ok: false,
          error: err instanceof Error ? err.message : 'تعذر تنفيذ عملية الملف',
        },
      };
    }
  }

  app.get('/api/outside-context', (_req: Request, res: Response) => {
    res.json({ ok: true, context: latestOutsideContext });
  });

  app.post('/api/outside-context', (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';
    if (rawUrl && /^(?:javascript|vbscript|file|data):/i.test(rawUrl)) {
      res.status(400).json({ ok: false, error: 'رابط غير آمن' });
      return;
    }
    const safeUrl = rawUrl ? sanitizeExternalUrl(rawUrl) || undefined : undefined;
    const rawSource = typeof body.source === 'string' ? body.source.trim() : 'webhook';
    const source: OutsideAppContextSnapshot['source'] =
      rawSource === 'share_target' || rawSource === 'clipboard' || rawSource === 'manual'
        ? rawSource
        : 'webhook';
    const rawAppLabel = typeof body.appLabel === 'string' ? body.appLabel.trim().slice(0, 60) : '';
    const detected = safeUrl ? detectAppFromUrl(safeUrl) : null;
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 200) : undefined;
    const text = typeof body.text === 'string' ? body.text.trim().slice(0, 600) : undefined;

    if (!safeUrl && !title && !text && !rawAppLabel) {
      res.status(400).json({ ok: false, error: 'لا توجد بيانات سياق صالحة' });
      return;
    }

    latestOutsideContext = {
      source,
      appLabel: rawAppLabel || detected?.label || undefined,
      url: safeUrl,
      title: title || undefined,
      text: text || undefined,
      timestamp: Date.now(),
    };
    res.json({ ok: true, context: latestOutsideContext });
  });

  const handleIsolatedSkydiveRequest = async (req: Request, res: Response): Promise<void> => {
    const abortCtrl = new AbortController();
    const onClose = () => {
      if (!res.writableFinished) {
        abortCtrl.abort('client_closed');
      }
    };
    res.on('close', onClose);

    const normalizeArText = (value: string): string =>
      value
        .toLowerCase()
        .replace(/[أإآ]/g, 'ا')
        .replace(/ة/g, 'ه')
        .replace(/ى/g, 'ي')
        .replace(/[\u064B-\u0652]/g, '')
        .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    const sanitizeSkydiveReply = (raw: string, hasActions: boolean): string => {
      const cleaned = String(raw || '')
        .replace(/\[\[SKYDIVE_CONTINUE\]\]/gi, '')
        .replace(/\[\[SPLIT_MSG\]\]/gi, ' ')
        .replace(/```[\s\S]*?```/g, '')
        .replace(/`[^`]*`/g, '')
        .replace(/https?:\/\/\S+/gi, '')
        .replace(/\{[\s\S]{24,}\}/g, '')
        .replace(/[*#_~>]+/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (!cleaned) {
        return hasActions ? 'نفّذت المطلوب على الشاشة.' : 'قولي لي وش أضغط أو أفتح على الشاشة.';
      }
      return cleaned.slice(0, 140);
    };

    try {
      const aiClient = getGeminiClient();
      const {
        message = '',
        liveFrame = null,
        skydiveStep = 1,
        skydiveMaxSteps = 1,
        skydivePreviousActions = [],
        skydiveSteerNote = '',
        installedApps = [],
        hasAccessibility = false,
        screenSnapshot = null,
      } = (req.body || {}) as {
        message?: string;
        liveFrame?: { data?: string; mimeType?: string; sourceLabel?: string } | null;
        skydiveStep?: number;
        skydiveMaxSteps?: number;
        skydivePreviousActions?: string[];
        skydiveSteerNote?: string;
        installedApps?: Array<{ label?: string; packageName?: string }>;
        hasAccessibility?: boolean;
        screenSnapshot?: {
          appPackage?: string;
          appLabel?: string;
          screenWidth?: number;
          screenHeight?: number;
          screenshotStatus?: string;
          frameMode?: string;
          nodes?: Array<{
            text?: string;
            desc?: string;
            resourceId?: string;
            className?: string;
            clickable?: boolean;
            longClickable?: boolean;
            editable?: boolean;
            scrollable?: boolean;
            focused?: boolean;
            order?: number;
            role?: string;
            hint?: string;
            centerX?: number;
            centerY?: number;
            xNorm?: number;
            yNorm?: number;
            bounds?: string;
          }>;
        } | null;
      };

      const effectivePrompt = typeof message === 'string' ? message.trim() : '';
      if (!effectivePrompt) {
        res.status(400).json({ error: 'الأمر مطلوب لوضع سكاي دايف.' });
        return;
      }

      const validLiveFrame =
        liveFrame &&
        typeof liveFrame.data === 'string' &&
        liveFrame.data.length > 20
          ? {
              data: liveFrame.data,
              mimeType:
                typeof liveFrame.mimeType === 'string' && liveFrame.mimeType.startsWith('image/')
                  ? liveFrame.mimeType
                  : 'image/jpeg',
              sourceLabel:
                typeof liveFrame.sourceLabel === 'string' && liveFrame.sourceLabel.trim()
                  ? liveFrame.sourceLabel.trim()
                  : 'شاشة الهاتف المباشرة',
            }
          : null;

      const normalizedPrompt = normalizeArText(effectivePrompt);
      const exactSingleIntent = detectSingleSkydiveIntent(effectivePrompt);
      const isGoalSingleStep = isSingleStepAndroidGoal(effectivePrompt) || exactSingleIntent !== null;
      const numericSkydiveStep = Math.max(1, Math.floor(Number(skydiveStep) || 1));
      const numericSkydiveMax = Math.max(1, Math.floor(Number(skydiveMaxSteps) || 1));
      const prevActionLogStrings = Array.isArray(skydivePreviousActions)
        ? skydivePreviousActions.filter((entry): entry is string => typeof entry === 'string')
        : [];
      const hasPendingSearchSubmit = prevActionLogStrings.some((s) => s.includes('BUT search/enter'));

      const prevFailureEntries = prevActionLogStrings.filter((entry) =>
        /(?:->\s*failed|text node not found|NOT ON CURRENT VISIBLE SCREEN)/i.test(entry)
      );
      const lastTwoPrevEntries = prevActionLogStrings.slice(-2);
      const stoppedDueToRepeatedFailures =
        prevFailureEntries.length >= 2 &&
        lastTwoPrevEntries.length >= 2 &&
        lastTwoPrevEntries.every((entry) =>
          /(?:->\s*failed|text node not found|NOT ON CURRENT VISIBLE SCREEN)/i.test(entry)
        );
      if (stoppedDueToRepeatedFailures) {
        const stopMsg = buildStopReasonSummaryAr('consecutive_failures');
        res.json({ reply: stopMsg, replies: [stopMsg], skydiveDone: true, ...(exactSingleIntent ? { exactSingleIntent } : {}) });
        return;
      }

      const prevAlreadyFulfilledSingleIntent =
        exactSingleIntent !== null &&
        prevActionLogStrings.some((s) => {
          if (!s.includes('-> ok') || s.includes('BUT search/enter')) return false;
          const m = s.match(/step\s+\d+:\s*([a-z_]+)\(/i);
          return m ? doesActionFulfillSingleIntent(exactSingleIntent, m[1]) : false;
        });
      if (prevAlreadyFulfilledSingleIntent && !hasPendingSearchSubmit) {
        const doneMsg = buildStopReasonSummaryAr('single_shot_completed');
        res.json({ reply: doneMsg, replies: [doneMsg], skydiveDone: true, ...(exactSingleIntent ? { exactSingleIntent } : {}) });
        return;
      }

      // Ironclad stay-on-screen firewall for Skydive
      const skydiveExplicitlyLeavesApp =
        /(?:افتحي|افتح|شغلي|شغل|ادخلي|ادخل|وديني|روح|روحي|انتقلي|انتقل|طلعي|طلع|وريني|ثبتي|ثبت|حملي|حمل|نزلي|نزل|حدثي|حدث|الغاء تثبيت|احذفي|احذف|الاعدادات|اعدادات|الضبط|درج التطبيقات|قائمه التطبيقات|الشاشه الرئيسيه|الرئيسيه|المتصفح|متصفح|كروم|فايرفوكس|الويب|رابط|موقع (?!هذا|هذه)|https?:\/\/|\b(?:open|launch|switch|install|uninstall|settings|browser|chrome|firefox|home screen)\b)/i.test(
          normalizedPrompt
        ) &&
        !/(?:افتحي?|افتح|شغلي?|شغل)\s+(?:ال)?(?:ملف|فيديو|مقطع|صوره|قائمه|خيار|زر|تبويب|اعداد|رابط هذا|التعليقات|الوصف|اول|ثاني|ثالث)/i.test(
          normalizedPrompt
        ) &&
        !/(?:في (?:ال)?شاشه الحاليه|هنا|علي الشاشه)/i.test(normalizedPrompt);
      const skydiveHasLaunchVerb =
        /(?:افتح|شغل|ادخل|وديني|روح|طلع|وريني|ثبت|حمل|نزل|حدث|الغي تثبيت|open|launch|switch)/i.test(
          normalizedPrompt
        );
      const skydiveMentionsInstalledApp =
        skydiveHasLaunchVerb &&
        Array.isArray(installedApps) &&
        installedApps.some((a) => {
          if (!a) return false;
          const lbl = normalizeArText(String(a.label || ''));
          return lbl.length >= 2 && normalizedPrompt.includes(lbl);
        });
      const skydiveMentionsSpecificApp =
        skydiveMentionsInstalledApp ||
        (/(?:يوتيوب|youtube|واتساب|واتس|whatsapp|تيك توك|tiktok|انستقرام|انستا|instagram|تيليجرام|تليجرام|تلجرام|telegram|تويتر|twitter|فيسبوك|فيس|facebook|سناب|snapchat|ديسكورد|discord|متجر بلاي|بلاي ستور|بلاي سطور|play store|ببجي|pubg|روبلوكس|roblox|ماين كرافت|minecraft|فري فاير|كاب كات|capcut|جيت هب|github|كاميرا|معرض|استوديو|صور|ملفات|حاسبه|ساعه|منبه|هاتف|اتصال|رسائل|ملاحظات|خرائط|تقويم|طقس|جيميل|بريد|سبوتيفاي|نتفليكس|اعدادات|ضبط|كروم|متصفح)/i.test(
          normalizedPrompt
        ) &&
          skydiveHasLaunchVerb);
      const skydiveStayOnScreenOnly = !skydiveExplicitlyLeavesApp && !skydiveMentionsSpecificApp;

      const snapNodesList = Array.isArray(screenSnapshot?.nodes) ? screenSnapshot.nodes : [];
      const snapSw = Math.max(1, Number(screenSnapshot?.screenWidth || 0));
      const snapSh = Math.max(1, Number(screenSnapshot?.screenHeight || 0));
      const nodesTextBlock =
        snapNodesList.length > 0
          ? snapNodesList
              .slice(0, 75)
              .map((n, idx) => {
                const ord = typeof n.order === 'number' ? n.order : idx + 1;
                const xn = typeof n.xNorm === 'number' ? n.xNorm : snapSw > 1 ? Math.round((Number(n.centerX || 0) / snapSw) * 1000) : 0;
                const yn = typeof n.yNorm === 'number' ? n.yNorm : snapSh > 1 ? Math.round((Number(n.centerY || 0) / snapSh) * 1000) : 0;
                const flags = [n.editable ? 'editable' : '', n.clickable ? 'clickable' : '', n.longClickable ? 'long' : '', n.focused ? 'focused' : '', n.role || ''].filter(Boolean).join(',');
                const lbl = [n.text, n.desc, n.hint ? `hint:${n.hint}` : '', n.resourceId].filter(Boolean).join(' | ').slice(0, 70);
                return `  #${ord} (${xn},${yn}) [${flags || 'view'}] ${lbl || String(n.className || 'عنصر')}`;
              })
              .join('\n')
          : '  (لا توجد عناصر إمكانية وصول واضحة — اعتمدي على البكسلات المرئية في الصورة مباشرة!)';

      const appsSample =
        !skydiveStayOnScreenOnly && Array.isArray(installedApps) && installedApps.length > 0
          ? installedApps
              .slice(0, 80)
              .map((a) => `${String(a?.label || '').trim()}=${String(a?.packageName || '').trim()}`)
              .filter((s) => !s.startsWith('='))
              .join(' | ')
          : '';

      const smartStopRulesBlock = buildSkydiveSmartSystemRules(true);
      const skydiveSystemInstruction = [
        'أنتِ وكيلة تحكم مباشر في شاشة أندرويد فقط (وضع سكاي دايف المستقل تماماً عن المحادثة).',
        'هويتك ومهمتك الوحيدة: قراءة الشاشة الحالية، وتنفيذ الأمر المطلوب على هاتف أندرويد عبر أداة android_autoclick بدقة بكسلية، ثم الرد بجملة عربية قصيرة واحدة فقط (أقل من 120 حرفاً).',
        'قوانين عزل صارمة جداً (لا استثناءات):',
        '- أنتِ لستِ شات البرمجة أو المساعد النصي! يُمنع منعاً باتاً كتابة أي سكربت أو كود أو HTML أو CSS أو JSON أو markdown أو معاينة أو محرر أوامر أو Overlord HUD أو اقتراحات جانبية أو روابط.',
        '- إذا طلب المستخدم الضغط على "زر" أو "أيقونة" أو "عنصر" أو قال "أبغا زر..." أثناء وجوده على الشاشة، المقصود الضغط على الزر الموجود فعلاً على الشاشة — لا تصمّمي زراً أبداً!',
        '- نفّذي ما طلبه المستخدم بالضبط وحده فقط! إذا طلب الضغط على زر معين، اضغطي عليه مباشرة ولا تضغطي أي شيء آخر قبله أو بعده.',
        'قوانين التصويب الدقيق (حاسمة لمنع الضغط فوق أو تحت أو بجانب الزر):',
        '- الصورة المرفقة هي لقطة شاشة كاملة ونقية 100% بدون أي خطوط أو أرقام مرسومة عليها — اعتمدي عليها مباشرةً لتحديد الموقع البصري الحقيقي بدقة.',
        '- قائمة screenSnapshot.nodes هي مرجع نصي لمراكز عناصر أندرويد (مع order #N والإحداثيات xNorm/yNorm). مرّري elementId: N فقط إذا كان نص العنصر في القائمة مطابقاً حرفياً للزر المطلوب!',
        '- إذا لم يوجد عنصر مطابق حرفياً في القائمة (أيقونة، WebView، لعبة، فيديو، زر غير مُسمّى)، مرّري action: "tap" مع xNorm و yNorm (0..1000) في المركز البصري الحقيقي للزر/الأيقونة نفسه مع text يصف العنصر بدقة (ولا تخمّني أبداً وسط الشاشة أو زراً عشوائياً!).',
        '- للبحث داخل التطبيق المفتوح: إذا ظهر مربع كتابة أو أيقونة عدسة، استخدمي action: "search" بنص البحث أو اضغطي أولاً على أيقونة العدسة.',
        '- عند وجود أكثر من خطوة صريحة (مثل "افتح يوتيوب ثم ابحث...") نفّذي الخطوة الحالية فقط وأضيفي [[SKYDIVE_CONTINUE]] فقط إذا بقيت خطوة أخرى لم تُنفَّذ بعد.',
        smartStopRulesBlock,
      ].join('\n');

      const toolsDecl = skydiveStayOnScreenOnly ? nawaSkydiveInAppTools : nawaSkydiveTools;
      const steerBlock = typeof skydiveSteerNote === 'string' && skydiveSteerNote.trim()
        ? `\n[توجيه فوري جديد من المستخدم]: ${skydiveSteerNote.trim().slice(0, 260)}`
        : '';
      const prevLogBlock = prevActionLogStrings.length > 0
        ? `\n[الخطوات التي نُفذت في نفس الأمر حتى الآن]:\n${prevActionLogStrings.slice(-6).map((s) => `- ${s}`).join('\n')}`
        : '';
      const screenSummaryText = [
        `أمر المستخدم الحالي: "${effectivePrompt}"`,
        `الخطوة الحالية: ${numericSkydiveStep} من ${numericSkydiveMax}`,
        `التطبيق المفتوح الآن: ${String(screenSnapshot?.appLabel || screenSnapshot?.appPackage || 'الشاشة الحالية')} (${String(screenSnapshot?.appPackage || 'unknown')})`,
        `حالة إمكانية الوصول: ${hasAccessibility ? 'مفعّلة' : 'غير مفعّلة'} | مصدر الصورة: ${String(screenSnapshot?.frameMode || 'unknown')}`,
        `عناصر الشاشة الحالية:\n${nodesTextBlock}`,
        appsSample ? `تطبيقات مثبتة متاحة عند طلب الفتح الصريح:\n${appsSample}` : '',
        prevLogBlock,
        steerBlock,
        skydiveStayOnScreenOnly
          ? 'ملاحظة: ابقي داخل الشاشة الحالية فقط — ممنوع فتح المتصفح أو أي تطبيق آخر.'
          : 'ملاحظة: مسموح فتح التطبيق المطلوب صراحةً فقط.',
      ]
        .filter(Boolean)
        .join('\n\n');

      const userParts: Array<Record<string, unknown>> = [];
      if (validLiveFrame) {
        userParts.push({
          inlineData: {
            data: validLiveFrame.data,
            mimeType: validLiveFrame.mimeType,
          },
        });
      }
      userParts.push({ text: screenSummaryText });

      const mainResp = await generateWithRetry(
        (model) =>
          aiClient.models.generateContent({
            model,
            contents: [{ role: 'user', parts: userParts as any }],
            config: {
              systemInstruction: skydiveSystemInstruction,
              tools: [{ functionDeclarations: toolsDecl }],
              ...(validLiveFrame ? { mediaResolution: MediaResolution.MEDIA_RESOLUTION_HIGH } : {}),
              temperature: 0.05,
            },
          }),
        { hasRichMedia: Boolean(validLiveFrame), signal: abortCtrl.signal }
      );

      let info = extractGeminiResponseInfo(mainResp);
      let rawCalls = (mainResp.functionCalls || []).filter((c) => c?.name === 'android_autoclick');

      // Pure action force-call if Gemini answered only in prose for an obvious screen command
      const looksActionable = /(?:افتح|شغل|وديني|روح|ادخل|قائمة|درج|متصفح|اعدادات|ضبط|رجوع|ارجع|انزل|اطلع|اضغط|دوس|انقر|اكبس|كليك|اختار|فعل|بدل|حول|داكن|فاتح|مطول|اكتب|ابحث|دور|فتش|اسحب|مرر|تحت|فوق|يمين|يسار|اقفل|شورت|ريلز|فيديو|مقطع|زر|اول|ثاني|ثالث|موافق|حفظ|نسخ|مسح|open|launch|tap|click|press|scroll|swipe|search|type|back|home)/i.test(
        normalizedPrompt
      );
      if (rawCalls.length === 0 && looksActionable && !abortCtrl.signal.aborted) {
        try {
          const forcedResp = await generateWithRetry(
            (model) =>
              aiClient.models.generateContent({
                model,
                contents: [
                  {
                    role: 'user',
                    parts: [
                      ...(validLiveFrame
                        ? [{ inlineData: { data: validLiveFrame.data, mimeType: validLiveFrame.mimeType } }]
                        : []),
                      {
                        text: `${screenSummaryText}\n\nنفّذي الأمر الآن باستدعاء أداة android_autoclick مباشرةً (عنصر واحد فقط للطلب البسيط).`,
                      },
                    ] as any,
                  },
                ],
                config: {
                  systemInstruction: skydiveSystemInstruction,
                  tools: [{ functionDeclarations: toolsDecl }],
                  toolConfig: {
                    functionCallingConfig: {
                      mode: FunctionCallingConfigMode.ANY,
                      allowedFunctionNames: ['android_autoclick'],
                    },
                  },
                  ...(validLiveFrame ? { mediaResolution: MediaResolution.MEDIA_RESOLUTION_HIGH } : {}),
                  temperature: 0.0,
                },
              }),
            { hasRichMedia: Boolean(validLiveFrame), signal: abortCtrl.signal, maxAttempts: 1 }
          );
          const forcedCalls = (forcedResp.functionCalls || []).filter((c) => c?.name === 'android_autoclick');
          if (forcedCalls.length > 0) {
            rawCalls = forcedCalls;
            const forcedInfo = extractGeminiResponseInfo(forcedResp);
            if (forcedInfo.text) info = forcedInfo;
          }
        } catch {
          // Proceed safely to visual locator fallback below
        }
      }

      const SKYDIVE_APP_LEAVING_ACTIONS = new Set([
        'open_browser',
        'open_url',
        'launch',
        'launch_app',
        'open_app_drawer',
        'open_settings',
        'quick_settings',
        'lock_screen',
        'uninstall',
        'app_info',
      ]);
      const deviceActions: Array<Record<string, unknown>> = [];
      let skydiveBlockedLeavingAction = false;
      for (const call of rawCalls) {
        const acArgs = ((call.args || {}) as Record<string, unknown>);
        const actionName = typeof acArgs.action === 'string' ? acArgs.action.trim() : '';
        if (!actionName || actionName.toLowerCase() === 'status') continue;
        if (skydiveStayOnScreenOnly && SKYDIVE_APP_LEAVING_ACTIONS.has(actionName.toLowerCase())) {
          skydiveBlockedLeavingAction = true;
          continue;
        }
        deviceActions.push({ ...acArgs, action: actionName });
      }

      const wantsSkydiveContinue = /\[\[SKYDIVE_CONTINUE\]\]/i.test(info.text || '');
      let finalReply = sanitizeSkydiveReply(info.text || '', deviceActions.length > 0);

      // Deterministic search / scroll fallbacks
      if (deviceActions.length === 0 && !abortCtrl.signal.aborted) {
        const isExplicitTapToo = /(?:اضغط|دوس|انقر|اكبس|كليك|tap|click)/i.test(normalizedPrompt);
        const searchMatch = normalizedPrompt.match(
          /(?:ابحثي|ابحث|دوري|دورلي|دور|فتشي|فتش|\bsearch\b)(?:\s+(?:لي|لنا))?(?:\s+(?:في|على|علي|ب|in)\s+(?:اليوتيوب|يوتيوب|youtube|بلاي سطور|بلاي ستور|متجر بلاي|المتجر|جوجل|قوقل|google|المتصفح|متصفح|كروم|chrome|الويب|التطبيق))?(?:\s+(?:عن|على|علي|for))?\s+(.+)$/i
        );
        if (searchMatch && searchMatch[1] && !isExplicitTapToo) {
          const extractedQuery = searchMatch[1]
            .replace(/\s+(?:في|على|علي|ب)\s*(?:اليوتيوب|يوتيوب|youtube|بلاي سطور|بلاي ستور|متجر بلاي|المتجر|جوجل|قوقل|google|المتصفح|متصفح|كروم|chrome|الويب|التطبيق)\s*$/i, '')
            .replace(/^(?:عن|على|علي|for)\s+/i, '')
            .trim();
          if (extractedQuery.length >= 1 && extractedQuery.length <= 120) {
            deviceActions.push({ action: 'search', text: extractedQuery });
            finalReply = `أبحث الآن عن «${extractedQuery}».`;
          }
        }
        if (deviceActions.length === 0 && !isExplicitTapToo) {
          if (/(?:(?:انزل|انزلي|اسحب|اسحبي|مرر|مرري)\s*(?:لي\s*)?(?:للاسفل|الاسفل|اسفل|لتحت|تحت)|scroll down)/i.test(normalizedPrompt)) {
            deviceActions.push({ action: 'scroll_down' });
            finalReply = 'أمرر للأسفل الآن.';
          } else if (/(?:(?:اطلع|اطلعي|اسحب|اسحبي|مرر|مرري)\s*(?:لي\s*)?(?:للاعلى|الاعلى|اعلى|لفوق|فوق)|scroll up)/i.test(normalizedPrompt)) {
            deviceActions.push({ action: 'scroll_up' });
            finalReply = 'أمرر للأعلى الآن.';
          } else if (/(?:(?:اسحب|اسحبي|مرر|مرري|روح|روحي)\s*(?:لي\s*)?(?:لليمين|اليمين|يمين)|scroll right)/i.test(normalizedPrompt)) {
            deviceActions.push({ action: 'scroll_right' });
            finalReply = 'أمرر لليمين الآن.';
          } else if (/(?:(?:اسحب|اسحبي|مرر|مرري|روح|روحي)\s*(?:لي\s*)?(?:لليسار|اليسار|يسار)|scroll left)/i.test(normalizedPrompt)) {
            deviceActions.push({ action: 'scroll_left' });
            finalReply = 'أمرر لليسار الآن.';
          }
        }
      }

      // 3-Stage High-Precision Grounding (fixes tapping above/below target!)
      // Stage 1: Exact elementId (#N) -> pixel-exact Android node bounds center
      // Stage 2: Exact unambiguous label match in screenSnapshot.nodes -> pixel-exact Android node bounds center
      // Stage 3: Visual locator on MEDIA_RESOLUTION_HIGH tight box_2d around ONLY the visible glyph/icon + zoom refine flag!
      const isTapLike = (a: string) => ['tap', 'tap_text', 'double_tap', 'long_press'].includes(a.toLowerCase());
      const hasUsableCoords = (act: Record<string, unknown>) => {
        const xn = Number(act.xNorm);
        const yn = Number(act.yNorm);
        const x = Number(act.x);
        const y = Number(act.y);
        return (
          (Number.isFinite(xn) && Number.isFinite(yn) && xn > 0 && yn > 0) ||
          (Number.isFinite(x) && Number.isFinite(y) && x > 0 && y > 0)
        );
      };

      const findExactNodeMatch = (labelRaw: string) => {
        const q = normalizeArText(labelRaw);
        if (!q || q.length < 1 || snapNodesList.length === 0) return null;
        const maxArea = snapSw > 1 && snapSh > 1 ? snapSw * snapSh * 0.20 : Number.MAX_SAFE_INTEGER;
        const boxRx = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/;
        const exactHits = snapNodesList.filter((n) => {
          const texts = [n.text, n.desc, n.hint]
            .map((v) => normalizeArText(String(v || '')))
            .filter(Boolean);
          if (!texts.includes(q)) return false;
          if (typeof n.bounds === 'string') {
            const m = n.bounds.match(boxRx);
            if (m) {
              const area = (Number(m[3]) - Number(m[1])) * (Number(m[4]) - Number(m[2]));
              if (area > maxArea) return false;
            }
          }
          return true;
        });
        if (exactHits.length !== 1) return null;
        return exactHits[0];
      };

      const groundTargetVisually = async (targetDesc: string, minConfidence = 0.25) => {
        if (!validLiveFrame || abortCtrl.signal.aborted) return { found: false as const };
        const locatorPrompt = [
          'You are a precision Android UI visual grounding model.',
          'This screenshot is 100% CLEAN and UNALTERED full phone display.',
          'Use normalized coordinates in 0..1000 across the ENTIRE image: [ymin, xmin, ymax, xmax] where (0,0) is top-left and (1000,1000) is bottom-right.',
          `App: ${String(screenSnapshot?.appLabel || screenSnapshot?.appPackage || 'screen')}`,
          `User command: "${effectivePrompt.slice(0, 260)}"`,
          `Target to tap: "${targetDesc.slice(0, 200)}"`,
          'Rules:',
          '1. Wrap box_2d: [ymin, xmin, ymax, xmax] tightly around ONLY the visible clickable button, icon glyph, toggle, search bar, or text label itself — DO NOT include empty padding, full container rows, avatars, or neighbor buttons above/below it!',
          '2. Compute xNorm=(xmin+xmax)/2 and yNorm=(ymin+ymax)/2 at the exact visual center of that button/icon.',
          '3. For search requests, target the search input or magnifying-glass icon.',
          '4. For videos/shorts/reels, target the dead center of the thumbnail card (skip ads).',
          '5. If the requested target is NOT clearly visible on screen, return {"found":false} — NEVER guess a random button or the screen center!',
          '6. Return ONLY strict JSON: {"found":boolean,"box_2d":[ymin,xmin,ymax,xmax],"xNorm":number,"yNorm":number,"confidence":number,"matchedLabel":string}',
        ].join('\n');

        const parseLoc = (rawText: string) => {
          const parsed = safeParseGeminiJson<Record<string, unknown>>(rawText, {});
          if (!parsed || parsed.found === false) return { found: false as const };
          let xn = Number(parsed.xNorm);
          let yn = Number(parsed.yNorm);
          let boxW = 0;
          let boxH = 0;
          let hasValidBox = false;
          const box = Array.isArray(parsed.box_2d) && parsed.box_2d.length === 4 ? parsed.box_2d.map(Number) : null;
          if (box && box.every((v) => Number.isFinite(v))) {
            let [ymin, xmin, ymax, xmax] = box;
            const maxVal = Math.max(ymin, xmin, ymax, xmax);
            if (maxVal > 0 && maxVal <= 1) {
              ymin *= 1000; xmin *= 1000; ymax *= 1000; xmax *= 1000;
            }
            if (xmax > xmin && ymax > ymin) {
              xn = (xmin + xmax) / 2;
              yn = (ymin + ymax) / 2;
              boxW = xmax - xmin;
              boxH = ymax - ymin;
              hasValidBox = true;
            }
          }
          if (parsed.found !== true && !hasValidBox) return { found: false as const };
          // Reject giant full-screen container hallucinations instead of clicking screen center
          if (boxW > 900 && boxH > 800) return { found: false as const };
          const conf = Number(parsed.confidence ?? 0.72);
          if (!Number.isFinite(xn) || !Number.isFinite(yn)) return { found: false as const };
          if (xn > 0 && xn < 1 && yn > 0 && yn < 1) {
            xn *= 1000;
            yn *= 1000;
          }
          if (xn < 4 || xn > 996 || yn < 4 || yn > 996 || conf < minConfidence) return { found: false as const };
          // Enable zoomed sub-pixel refinement for small OR vertically-thin buttons so taps never land above/below
          const needsZoomRefine = boxW > 0 && boxH > 0 && (boxW < 185 || boxH < 120);
          return {
            found: true as const,
            xNorm: Math.round(xn),
            yNorm: Math.round(yn),
            boxW: Math.round(boxW),
            boxH: Math.round(boxH),
            needsZoomRefine,
            confidence: conf,
            matchedLabel: typeof parsed.matchedLabel === 'string' ? parsed.matchedLabel.trim().slice(0, 48) : targetDesc,
          };
        };

        const runLoc = (model: string) =>
          aiClient.models.generateContent({
            model,
            contents: [
              {
                role: 'user',
                parts: [
                  { inlineData: { data: validLiveFrame.data, mimeType: validLiveFrame.mimeType } },
                  { text: locatorPrompt },
                ],
              },
            ],
            config: {
              responseMimeType: 'application/json',
              temperature: 0.0,
              mediaResolution: MediaResolution.MEDIA_RESOLUTION_HIGH,
            },
          });

        try {
          try {
            const first = await withAttemptTimeout(runLoc(SECONDARY_MODEL), 10_000, abortCtrl.signal);
            const p1 = parseLoc(first.text || '');
            if (p1.found) return p1;
          } catch (err) {
            if (isRequestAbortedError(err) || abortCtrl.signal.aborted) return { found: false as const };
          }
          const second = await withAttemptTimeout(runLoc(FAST_RELIABLE_MODEL), 8_000, abortCtrl.signal);
          return parseLoc(second.text || '');
        } catch {
          return { found: false as const };
        }
      };

      const droppedUnverifiedTapActions = new Set<Record<string, unknown>>();
      for (const act of deviceActions) {
        const actType = String(act.action || '').toLowerCase();
        if (!isTapLike(actType)) continue;

        // Stage 1: elementId (#N) — STRICT verification: reject unlabeled, oversized, or label-mismatched nodes!
        const elId = Number(act.elementId);
        if (Number.isFinite(elId) && elId > 0 && snapNodesList.length > 0) {
          const matchedNode = snapNodesList.find((n, idx) => (typeof n?.order === 'number' ? n.order : idx + 1) === Math.floor(elId));
          if (matchedNode) {
            const boxRx = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/;
            let nodeAreaOk = true;
            if (snapSw > 1 && snapSh > 1 && typeof matchedNode.bounds === 'string') {
              const bm = matchedNode.bounds.match(boxRx);
              if (bm) {
                const area = (Number(bm[3]) - Number(bm[1])) * (Number(bm[4]) - Number(bm[2]));
                if (area > snapSw * snapSh * 0.25) nodeAreaOk = false;
              }
            }
            const wantedText = normalizeArText(String(act.text || act.note || ''));
            const nodeTexts = [matchedNode.text, matchedNode.desc, matchedNode.hint, matchedNode.resourceId]
              .map((v) => normalizeArText(String(v || '')))
              .filter(Boolean);
            // NEVER accept an unlabeled node or an elementId without an explicit matching label/resourceId!
            const labelOk =
              wantedText.length > 0 &&
              nodeTexts.length > 0 &&
              nodeTexts.some((nt) => nt === wantedText || nt.includes(wantedText) || (nt.length >= 2 && wantedText.includes(nt)));
            if (nodeAreaOk && labelOk) {
              const cx = Number(matchedNode.centerX || 0);
              const cy = Number(matchedNode.centerY || 0);
              const xn = typeof matchedNode.xNorm === 'number' ? matchedNode.xNorm : snapSw > 1 && cx > 0 ? Math.round((cx / snapSw) * 1000) : NaN;
              const yn = typeof matchedNode.yNorm === 'number' ? matchedNode.yNorm : snapSh > 1 && cy > 0 ? Math.round((cy / snapSh) * 1000) : NaN;
              if (cx > 0 && cy > 0) {
                act.x = Math.round(cx);
                act.y = Math.round(cy);
              }
              if (Number.isFinite(xn) && Number.isFinite(yn)) {
                act.xNorm = xn;
                act.yNorm = yn;
              }
              if (!act.text && (matchedNode.text || matchedNode.desc)) {
                act.text = String(matchedNode.text || matchedNode.desc).slice(0, 60);
              }
              if (actType === 'tap_text') act.action = 'tap';
              act.needsZoomRefine = false;
              act.groundSource = 'element_id';
              continue;
            }
            delete act.elementId;
          }
        }

        // Stage 2: Exact unambiguous label match in Android accessibility tree (NEVER loose substring!)
        const labelHint = String(act.text || act.note || '').trim();
        const exactNode = labelHint ? findExactNodeMatch(labelHint) : null;
        if (exactNode) {
          const cx = Number(exactNode.centerX || 0);
          const cy = Number(exactNode.centerY || 0);
          const xn = typeof exactNode.xNorm === 'number' ? exactNode.xNorm : snapSw > 1 && cx > 0 ? Math.round((cx / snapSw) * 1000) : NaN;
          const yn = typeof exactNode.yNorm === 'number' ? exactNode.yNorm : snapSh > 1 && cy > 0 ? Math.round((cy / snapSh) * 1000) : NaN;
          if (cx > 0 && cy > 0 && Number.isFinite(xn) && Number.isFinite(yn)) {
            act.x = Math.round(cx);
            act.y = Math.round(cy);
            act.xNorm = xn;
            act.yNorm = yn;
            if (!act.text && (exactNode.text || exactNode.desc)) {
              act.text = String(exactNode.text || exactNode.desc).slice(0, 60);
            }
            if (actType === 'tap_text') act.action = 'tap';
            act.needsZoomRefine = false;
            act.groundSource = 'node_exact';
            continue;
          }
        }

        // Stage 3: High-precision visual grounding (gemini-4-hydrogen -> box_2d)
        if (validLiveFrame && !abortCtrl.signal.aborted) {
          const visualTarget = labelHint || effectivePrompt;
          const g = await groundTargetVisually(visualTarget, 0.30);
          if (g.found && g.xNorm !== undefined && g.yNorm !== undefined) {
            delete act.x;
            delete act.y;
            act.xNorm = g.xNorm;
            act.yNorm = g.yNorm;
            act.needsZoomRefine = g.needsZoomRefine === true;
            act.groundSource = 'vision';
            if (g.boxW && g.boxW > 0) act.boxW = g.boxW;
            if (g.boxH && g.boxH > 0) act.boxH = g.boxH;
            if (!act.text && g.matchedLabel) act.text = g.matchedLabel;
            if (actType === 'tap_text') act.action = 'tap';
          } else if (hasUsableCoords(act)) {
            // Keep main model's explicit coordinates if locator timed out / couldn't refine
            act.groundSource = 'model_coords';
          } else {
            droppedUnverifiedTapActions.add(act);
          }
        } else if (!hasUsableCoords(act)) {
          droppedUnverifiedTapActions.add(act);
        }
      }
      if (droppedUnverifiedTapActions.size > 0) {
        const kept = deviceActions.filter((a) => !droppedUnverifiedTapActions.has(a));
        deviceActions.splice(0, deviceActions.length, ...kept);
        if (deviceActions.length === 0) {
          finalReply = 'ما لقيت العنصر المطلوب بوضوح على الشاشة، ما ضغطت مكان خطأ.';
        }
      }

      const prevAlreadySucceededAnyNonReadOnly = prevActionLogStrings.some((s) => {
        if (!s.includes('-> ok') || s.includes('BUT search/enter')) return false;
        const m = s.match(/step\s+\d+:\s*([a-z_]+)\(/i);
        if (!m) return false;
        return !['status', 'read_screen', 'screenshot', 'wait', 'scroll_down', 'scroll_up', 'scroll_left', 'scroll_right'].includes(
          m[1].trim().toLowerCase()
        );
      });
      const looksLikeTapRequest = /(?:اضغط|دوس|انقر|اكبس|كليك|اختار|فعل|بدل|حول|داكن|فاتح|مظهر|ليلي|نهاري|شغل|افتح|طق|فيديو|مقطع|شورت|ريل|زر|\btap\b|\bclick\b|\bpress\b|\bplay\b)/i.test(
        normalizedPrompt
      );
      const isPureQuestion = /^[؟?]|\b(?:ما هو|ما هي|وش هو|وش هي|ليش|لماذا|كيف|اشرح)\b/i.test(normalizedPrompt) && !looksLikeTapRequest;

      if (
        deviceActions.length === 0 &&
        droppedUnverifiedTapActions.size === 0 &&
        validLiveFrame &&
        !isPureQuestion &&
        !prevAlreadySucceededAnyNonReadOnly &&
        (looksLikeTapRequest || skydiveBlockedLeavingAction) &&
        !abortCtrl.signal.aborted
      ) {
        const g = await groundTargetVisually(effectivePrompt, 0.35);
        if (g.found && g.xNorm !== undefined && g.yNorm !== undefined) {
          const label = g.matchedLabel || 'العنصر المطلوب';
          deviceActions.push({
            action: 'tap',
            xNorm: g.xNorm,
            yNorm: g.yNorm,
            text: label,
            needsZoomRefine: g.needsZoomRefine === true,
            groundSource: 'vision',
            ...(g.boxW && g.boxW > 0 ? { boxW: g.boxW } : {}),
            ...(g.boxH && g.boxH > 0 ? { boxH: g.boxH } : {}),
          });
          finalReply = `أضغط الآن على «${label}».`;
        } else if (skydiveBlockedLeavingAction) {
          finalReply = 'ما لقيت هذا العنصر في الشاشة الحالية.';
        }
      }

      // Filter already-succeeded duplicates in this same Skydive turn
      const prevSucceededActionKeys = new Set<string>();
      for (const entry of prevActionLogStrings) {
        if (!entry.includes('-> ok') || entry.includes('BUT search/enter') || entry.includes('screenChanged=false')) continue;
        const m = entry.match(/step\s+\d+:\s*([a-z_]+)\(([^)]*)\)\s*->\s*ok/i);
        if (m) prevSucceededActionKeys.add(`${m[1].trim().toLowerCase()}|${m[2].trim().toLowerCase()}`);
      }
      if (prevSucceededActionKeys.size > 0 && deviceActions.length > 0) {
        const filtered = deviceActions.filter((a) => {
          const actName = String(a.action || '').trim().toLowerCase();
          if (['status', 'read_screen', 'screenshot', 'wait'].includes(actName)) return true;
          const targetKey = String(a.text || a.packageName || '').trim().slice(0, 32).toLowerCase();
          if (prevSucceededActionKeys.has(`${actName}|${targetKey}`)) return false;
          if (prevSucceededActionKeys.has(buildAndroidActionSignature(a))) return false;
          return true;
        });
        if (filtered.length !== deviceActions.length) {
          deviceActions.splice(0, deviceActions.length, ...filtered);
        }
      }

      // Strict single-action lock: keep ONLY ONE action when prompt is not explicitly multi-step!
      const hasMultiStepConnector =
        /(?:\s(?:ثم|بعدين|بعدها|وبعدين|وبعدها)\s|\sو(?:اضغط|اضغطي|اكتب|اكتبي|ابحث|ابحثي|دوس|دوسي|شغل|شغلي|مرر|مرري|اسحب|اسحبي|اختار|اختاري|ادخل|ادخلي|ارسل|ارسلي)|\b(?:then|and then|and tap|and click|and type|and search|and press)\b)/i.test(
          effectivePrompt
        );
      const isSearchPrompt = /(?:ابحث|دور|فتش|\bsearch\b)/i.test(normalizedPrompt);
      if (deviceActions.length > 1 && (!hasMultiStepConnector || exactSingleIntent)) {
        const matchIdx = exactSingleIntent
          ? deviceActions.findIndex((a) => doesActionFulfillSingleIntent(exactSingleIntent, String(a.action || '')))
          : deviceActions.findIndex((a) => !['wait', 'status', 'read_screen', 'screenshot'].includes(String(a.action || '').toLowerCase()));
        const singleAct = deviceActions[matchIdx >= 0 ? matchIdx : 0];
        deviceActions.splice(0, deviceActions.length, singleAct);
      }

      const proposedFulfillsSingleIntent =
        exactSingleIntent !== null &&
        deviceActions.some((a) => doesActionFulfillSingleIntent(exactSingleIntent, String(a.action || '')));
      const launchedAppOnFirstStep =
        numericSkydiveStep === 1 &&
        deviceActions.some((a) => ['launch', 'launch_app', 'open_browser', 'open_url'].includes(String(a.action || '').toLowerCase()));
      const performedTerminalSingleAction = deviceActions.some((a) =>
        [
          'launch', 'launch_app', 'open_browser', 'open_url', 'open_settings',
          'quick_settings', 'open_app_drawer', 'search', 'submit', 'search_key',
          'tap', 'tap_text', 'double_tap', 'long_press', 'text',
          'scroll_down', 'scroll_up', 'scroll_left', 'scroll_right', 'swipe', 'key', 'lock_screen',
        ].includes(String(a.action || '').toLowerCase())
      );
      const prevAlreadySucceededNonSearchSubmit = prevActionLogStrings.some(
        (s) => s.includes('-> ok') && !s.includes('BUT search/enter') && !s.includes('screenChanged=false')
      );
      const isSingleStepActionDone =
        (proposedFulfillsSingleIntent ||
          ((performedTerminalSingleAction || prevAlreadySucceededNonSearchSubmit) &&
            !hasMultiStepConnector &&
            (!isSearchPrompt || performedTerminalSingleAction) &&
            (isGoalSingleStep || !/(?:مجلد|فولدر|folder)/i.test(effectivePrompt)))) &&
        !hasPendingSearchSubmit;

      const skydiveDone =
        numericSkydiveStep >= numericSkydiveMax ||
        deviceActions.length === 0 ||
        isSingleStepActionDone ||
        (!wantsSkydiveContinue && !(launchedAppOnFirstStep && hasMultiStepConnector));

      console.log(
        `[Skydive-Isolated] app=${String(screenSnapshot?.appPackage || 'unknown')} nodes=${snapNodesList.length} frame=${validLiveFrame ? `ok(${validLiveFrame.data.length}ch)` : 'MISSING'} actions=${deviceActions.length} done=${skydiveDone}`
      );

      res.json({
        reply: finalReply,
        replies: [finalReply],
        ...(deviceActions.length > 0 ? { deviceActions } : {}),
        skydiveDone,
        ...(exactSingleIntent ? { exactSingleIntent } : {}),
      });
    } catch (error) {
      if (isRequestAbortedError(error) || abortCtrl.signal.aborted || res.writableEnded) {
        if (!res.writableEnded) res.status(499).end();
        return;
      }
      const mapped = mapApiError(error);
      res.status(mapped.status).json({ error: mapped.message });
    } finally {
      res.off('close', onClose);
    }
  };

  app.post('/api/skydive/step', handleIsolatedSkydiveRequest);

  app.post('/api/chat', async (req: Request, res: Response) => {
    // Hard isolation firewall: even legacy APKs sending skydiveOverlay=true to /api/chat
    // NEVER touch the chat pipeline, chat tools, Overlord HUD, scripts, previews, or memory vault!
    if (req.body && (req.body as { skydiveOverlay?: boolean }).skydiveOverlay === true) {
      await handleIsolatedSkydiveRequest(req, res);
      return;
    }
    const uploadedFileNames: string[] = [];
    let ai: GoogleGenAI | null = null;
    const reqAbortController = new AbortController();
    let fallbackMemoryHintText = '';
    let fallbackExternalUrls: string[] = [];
    const onClientClose = () => {
      if (!res.writableFinished) {
        reqAbortController.abort('client_closed');
      }
    };
    res.on('close', onClientClose);

    try {
      const aiClient = getGeminiClient();
      ai = aiClient;
      const {
        message = '',
        history = [],
        memoryEntries = [],
        crossConversationContext = '',
        liveContext = '',
        artifactsContext = '',
        activeExternalUrl = '',
        externalUrlHistory = [],
        externalSessionId = '',
        activeVideoProjectId = '',
        telemetryContext = '',
        challengeContext = '',
        domContext = '',
        widgetsContext = '',
        activityContext = '',
        overlordContext = '',
        externalAppSessionContext = '',
        activeExternalApp = null,
        recentAssistantReplies = [],
        attachments = [],
        liveFrame = null,
        skydiveOverlay = false,
        skydiveStep = 1,
        skydiveMaxSteps = 1,
        skydivePreviousActions = [],
        skydiveSteerNote = '',
        installedApps = [],
        hasAccessibility = false,
        hasKeyboard = false,
        screenSnapshot = null,
      } = req.body as {
        message?: string;
        history?: Array<{ role: 'user' | 'model'; text: string }>;
        memoryEntries?: MemoryEntry[];
        crossConversationContext?: string;
        liveContext?: string;
        artifactsContext?: string;
        activeExternalUrl?: string;
        externalUrlHistory?: string[];
        externalSessionId?: string;
        activeVideoProjectId?: string;
        telemetryContext?: string;
        challengeContext?: string;
        domContext?: string;
        widgetsContext?: string;
        activityContext?: string;
        overlordContext?: string;
        externalAppSessionContext?: string;
        activeExternalApp?: {
          appId?: string;
          appLabel?: string;
          packageName?: string;
          lastUrl?: string;
        } | null;
        recentAssistantReplies?: string[];
        attachments?: IncomingAttachment[];
        liveFrame?: {
          data?: string;
          mimeType?: string;
          sourceLabel?: string;
        } | null;
        skydiveOverlay?: boolean;
        skydiveStep?: number;
        skydiveMaxSteps?: number;
        skydivePreviousActions?: string[];
        skydiveSteerNote?: string;
        installedApps?: Array<{ label?: string; packageName?: string }>;
        hasAccessibility?: boolean;
        hasKeyboard?: boolean;
        screenSnapshot?: {
          appPackage?: string;
          appLabel?: string;
          screenWidth?: number;
          screenHeight?: number;
          screenshotStatus?: string;
          frameMode?: string;
          nodes?: Array<{
            text?: string;
            desc?: string;
            resourceId?: string;
            className?: string;
            clickable?: boolean;
            longClickable?: boolean;
            editable?: boolean;
            scrollable?: boolean;
            focused?: boolean;
            order?: number;
            role?: string;
            hint?: string;
            centerX?: number;
            centerY?: number;
            xNorm?: number;
            yNorm?: number;
            bounds?: string;
          }>;
        } | null;
      };

      const activeExtSessionId = normalizeExtSessionId(externalSessionId);
      const activeExtSession = externalBrowserSessions.get(activeExtSessionId);
      const seedUrlHistory = Array.isArray(externalUrlHistory)
        ? externalUrlHistory
            .map((u) => (typeof u === 'string' ? sanitizeExternalUrl(u) : null))
            .filter((u): u is string => Boolean(u))
            .slice(-15)
        : [];

      const validAttachments = filterValidAttachments(attachments);
      const validLiveFrame =
        liveFrame &&
        typeof liveFrame.data === 'string' &&
        liveFrame.data.length > 20
          ? {
              data: liveFrame.data,
              mimeType:
                typeof liveFrame.mimeType === 'string' &&
                liveFrame.mimeType.startsWith('image/')
                  ? liveFrame.mimeType
                  : 'image/jpeg',
              sourceLabel:
                typeof liveFrame.sourceLabel === 'string' &&
                liveFrame.sourceLabel.trim()
                  ? liveFrame.sourceLabel.trim()
                  : 'البث المباشر',
            }
          : null;

      const trimmedMessage = typeof message === 'string' ? message.trim() : '';
      if (!trimmedMessage && validAttachments.length === 0) {
        res.status(400).json({ error: 'الرسالة أو المرفق مطلوب.' });
        return;
      }

      const hasVideo = validAttachments.some((a) =>
        normalizeServerCompatibleMime(a.mimeType || '').startsWith('video/')
      );
      const effectivePrompt =
        trimmedMessage ||
        (hasVideo
          ? 'حلّل هذا الفيديو المرفق بالتفصيل، واشرح أحداثه ومشاهده وما يحتويه.'
          : 'حلّل هذه الصورة المرفقة بالتفصيل، واشرح محتواها وكل ما يظهر فيها.');

      // Ironclad stay-on-screen firewall for Skydive:
      // Unless the user EXPLICITLY asks to open/launch another app, browser, URL, settings, drawer, or Play Store,
      // Nawa stays 100% locked inside the currently open screen!
      const skydiveNormPromptForScope = effectivePrompt
        .toLowerCase()
        .replace(/[أإآ]/g, 'ا')
        .replace(/ة/g, 'ه')
        .replace(/ى/g, 'ي')
        .replace(/[\u064B-\u0652]/g, '')
        .trim();
      const skydiveExplicitlyLeavesApp =
        /(?:افتحي|افتح|شغلي|شغل|ادخلي|ادخل|وديني|روح|روحي|انتقلي|انتقل|طلعي|طلع|وريني|ثبتي|ثبت|حملي|حمل|نزلي|نزل|حدثي|حدث|الغاء\s*تثبيت|احذفي|احذف|الاعدادات|اعدادات|الضبط|درج\s*التطبيقات|قائمه\s*التطبيقات|الشاشه\s*الرئيسيه|الرئيسيه|المتصفح|متصفح|كروم|فايرفوكس|الويب|رابط|موقع\s+(?!هذا|هذه)|https?:\/\/|\b(?:open|launch|switch|install|uninstall|settings|browser|chrome|firefox|home\s*screen)\b)/i.test(
          skydiveNormPromptForScope
        ) &&
        !/(?:افتحي?|افتح|شغلي?|شغل)\s+(?:ال)?(?:ملف|فيديو|مقطع|صوره|قائمه|خيار|زر|تبويب|اعداد|رابط\s+هذا|التعليقات|الوصف|اول|ثاني|ثالث)/i.test(
          skydiveNormPromptForScope
        ) &&
        !/(?:في\s+(?:ال)?شاشه\s+الحاليه|هنا|علي\s+الشاشه)/i.test(skydiveNormPromptForScope);
      const skydiveHasLaunchVerb =
        /(?:افتح|شغل|ادخل|وديني|روح|طلع|وريني|ثبت|حمل|نزل|حدث|الغي\s*تثبيت|open|launch|switch)/i.test(
          skydiveNormPromptForScope
        );
      const skydiveMentionsInstalledApp =
        skydiveHasLaunchVerb &&
        Array.isArray(installedApps) &&
        installedApps.some((a) => {
          if (!a) return false;
          const lbl = String(a.label || '')
            .toLowerCase()
            .replace(/[أإآ]/g, 'ا')
            .replace(/ة/g, 'ه')
            .replace(/ى/g, 'ي')
            .trim();
          return lbl.length >= 2 && skydiveNormPromptForScope.includes(lbl);
        });
      const skydiveMentionsSpecificAppToSwitch =
        skydiveMentionsInstalledApp ||
        (/(?:يوتيوب|youtube|واتساب|واتس|whatsapp|تيك\s*توك|tiktok|انستقرام|انستا|instagram|تيليجرام|تليجرام|تلجرام|telegram|تويتر|twitter|فيسبوك|فيس|facebook|سناب|snapchat|ديسكورد|discord|متجر\s*بلاي|بلاي\s*ستور|بلاي\s*سطور|play\s*store|ببجي|pubg|روبلوكس|roblox|ماين\s*كرافت|minecraft|فري\s*فاير|كاب\s*كات|capcut|جيت\s*هب|github|كاميرا|معرض|استوديو|صور|ملفات|حاسبه|ساعه|منبه|هاتف|اتصال|رسائل|ملاحظات|خرائط|تقويم|طقس|جيميل|بريد|سبوتيفاي|نتفليكس|اعدادات|ضبط|كروم|متصفح)/i.test(
          skydiveNormPromptForScope
        ) &&
          skydiveHasLaunchVerb);
      const skydiveStayOnScreenOnly =
        Boolean(skydiveOverlay) &&
        !skydiveExplicitlyLeavesApp &&
        !skydiveMentionsSpecificAppToSwitch;

      let safeEntries = Array.isArray(memoryEntries) ? memoryEntries : [];
      if (skydiveOverlay && safeEntries.length === 0) {
        const latestAgent = Object.values(readAgentsStore())
          .filter((r) => Array.isArray(r?.entries) && r.entries.length > 0)
          .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
        if (latestAgent) {
          safeEntries = latestAgent.entries;
        }
      }
      const safeCrossContext =
        typeof crossConversationContext === 'string'
          ? crossConversationContext.slice(0, 12000)
          : '';
      const safeLiveContext =
        typeof liveContext === 'string' ? liveContext.slice(0, 4000) : '';
      const safeArtifactsContext =
        typeof artifactsContext === 'string'
          ? artifactsContext.slice(0, 14000)
          : '';
      const matchResult = findMemoryMatches(effectivePrompt, safeEntries);
      if (matchResult.hints.length > 0 && validAttachments.length === 0) {
        fallbackMemoryHintText = matchResult.hints[0].entry.value;
      }
      // Retrieve persistent long-term vault memories across ALL conversations
      const recalledVault = queryMemoryVault(effectivePrompt, 14);
      const vaultBlock = formatLongTermMemoryBlock(recalledVault.memories, recalledVault.digests);
      const combinedCrossContext = [vaultBlock, safeCrossContext].filter(Boolean).join('\n\n');

      const safeRecentReplies = Array.isArray(recentAssistantReplies)
        ? recentAssistantReplies
            .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
            .slice(-8)
            .map((s) => s.trim().slice(0, 260))
        : [];
      const antiRepeatBlock = buildAntiRepetitionBlock(safeRecentReplies);

      const extraContextBlock = [
        skydiveOverlay ? '' : (typeof telemetryContext === 'string' ? telemetryContext.trim() : ''),
        skydiveOverlay ? '' : (typeof challengeContext === 'string' ? challengeContext.trim() : ''),
        skydiveOverlay ? '' : (typeof domContext === 'string' ? domContext.trim() : ''),
        skydiveOverlay ? '' : (typeof widgetsContext === 'string' ? widgetsContext.trim() : ''),
        skydiveOverlay ? '' : (typeof activityContext === 'string' ? activityContext.trim() : ''),
        skydiveOverlay ? '' : (typeof overlordContext === 'string' ? overlordContext.trim() : ''),
        skydiveOverlay ? '' : (typeof externalAppSessionContext === 'string' ? externalAppSessionContext.trim() : ''),
        !skydiveOverlay && latestOutsideContext && !(typeof externalAppSessionContext === 'string' && externalAppSessionContext.includes('آخر سياق وصل من خارج التطبيق'))
          ? `### أحدث سياق متزامن من خارج التطبيق:\n${[
              latestOutsideContext.appLabel ? `- التطبيق: ${latestOutsideContext.appLabel}` : '',
              latestOutsideContext.title ? `- العنوان: ${latestOutsideContext.title}` : '',
              latestOutsideContext.url ? `- الرابط: ${latestOutsideContext.url}` : '',
              latestOutsideContext.text ? `- النص: ${latestOutsideContext.text.slice(0, 220)}` : '',
            ].filter(Boolean).join('\n')}`
          : '',
        skydiveOverlay ? '' : antiRepeatBlock,
        skydiveOverlay ? '' : `### إشعارات الخلفية المجدولة الصامتة (Silent Push Dispatcher): عدد الأجهزة المشتركة الآن = ${getPushSubscriptionCount()}. تستطيعين إرسال إشعار فوري أو مجدول أو متكرر أو صامت يصل حتى بعد إغلاق التطبيق عبر أداة send_push_notification، وهي محفوظة على الخادم ولا تضيع عند إعادة التشغيل.`,
        skydiveOverlay ? '' : `### ذاكرة نواة الشخصية: لديكِ ذاكرة طويلة الأمد دائمة خاصة بكِ (${loadMemoryVault().entries.length} ملاحظة محفوظة). احفظي عبر remember_memory (بنوع self لملاحظاتك الخاصة أو fact/preference/instruction لحقائق المستخدم) كل ما تريدين تذكره لاحقاً من نفسك أو مما يقوله المستخدم، ولا تكتفي بملخصات المحادثات فقط.`,
        skydiveOverlay ? '' : `### قاعدة خصوصية المحادثات الجديدة والفيديو: لا تذكري أبداً أي فيديو من محادثة سابقة ولا تفترضي وجود فيديو نشط إلا إذا كان هناك فيديو مرفق في هذه المحادثة أو طلب المستخدم صراحةً العودة إلى آخر فيديو سابق.`,
        skydiveOverlay
          ? ''
          : `### قاعدة متابعة التطبيقات والمواقع الخارجية والأوتو-كليك الذاتي: عندما يطلب المستخدم فتح أي تطبيق أو موقع أو لعبة وتنفيذ فعل داخله (تحديث / تحميل / تثبيت / إلغاء تثبيت في بلاي ستور، بحث أو تشغيل في يوتيوب، إرسال رسالة، ضغط زر، تعديل إعدادات، اللعب/التنقل في أي تطبيق أو موقع): استخدمي android_autoclick مباشرة لتنفيذ الخطوات فعلياً بنفسك. استدعي open_external_app أيضاً إذا أردتِ إظهار زر فتح سريع في المحادثة أو عند عدم اتصال مرافق الهاتف. لا ترفضي أو تعتذري مسبقاً بدون محاولة.`,
        skydiveOverlay ? '' : `### قاعدة احترام الاستثناءات والنفي في كل أمر (حاسمة): عند أي طلب يحتوي استثناء مثل «ما عدا»، «إلا»، «غير»، «باستثناء»، «خلي هذه»، «اترك الحالية» في حذف المحادثات أو الرسائل أو الذاكرة أو تعديل الفيديو — التزمي بالاستثناء حرفياً ولا تحذفي العنصر المستثنى أبداً! لحذف كل المحادثات ما عدا الحالية استخدمي action: "delete_other_conversations" أو delete_all_conversations مع keepCurrent: true.`,
        skydiveOverlay
          ? ''
          : `### قدرات التحكم الحرفي والفردي الكامل في كل عنصر + الحفظ التلقائي الدائم: تملكين تحكماً حراً ومستقلاً بالكامل في كل جزء من التطبيق عبر ui_dom_control و manage_dynamic_widgets و overlord_hud، وكل تعديل يُحفظ تلقائياً في ملفات التطبيق (data/app-ui-state.json و public/nawa-saved-overrides.css) ويبقى موحّداً على كل الهواتف ولا يتغير من تلقاء نفسه أبداً!\n**قواعد حاسمة لا تُكسر:**\n1. **الفصل التام بين العناصر**: عندما يطلب المستخدم تعديل زر أو عنصر محدد، يُمنع منعاً باتاً استهداف محدد عام مثل \`button\` أو \`a\` أو \`textarea\` أو \`span\`! استخدمي دائماً المحدد الفريد الخاص بالعنصر وحده من القائمة الكاملة بالأسفل حتى لا تتغير باقي الأزرار أبداً.\n2. **التغيير الحرفي للشكل (ليس اللون فقط!)**: إذا قال «غيري شكل <عنصر>» أو «خليه دائري / معيّن / سداسي / مائل / مشطوف / طويل / عريض / كبسولة / متقطع / بارز»، غيّري **شكله الهندسي نفسه** باستخدام \`border-radius\`, \`clip-path\` (مثل \`polygon(...)\` أو \`circle(...)\`), \`transform\`, \`width\`, \`height\`, \`padding\`, \`border-style\`, \`border-width\`, \`aspect-ratio\`, \`box-shadow\` — ولا تكتفي بتغيير لونه فقط!\n3. **السحب والتحريك والتكبير/التصغير والدوران الحقيقي**: إذا قال «خليه قابل للسحب / للتحريك / اسحبه بإصبعي / انقله / كبره وصغره / دورّه» (مثلاً خانة كتابة الرسالة أو شريط الكتابة أو أي زر)، استدعي \`ui_dom_control\` بـ \`action: "set_behavior"\` و \`selector: "[data-nawa-el=\\"...\\"]"\` مع \`draggable: true\` و/أو \`resizable: true\` و/أو \`offsetX\`/\`offsetY\`/\`widthPx\`/\`heightPx\`/\`rotateDeg\`/\`scale\`. الموقع والحجم يُحفظان تلقائياً بعد كل سحب أو تكبير!\n4. **ثبات الباقي**: لا تغيّري الخلفية أو أي عنصر آخر لم يطلبه المستخدم. وعندما يقول «احفظيه» استدعي \`action: "save_ui"\`.\n\n**كتالوج المحددات الفريدة المنفصلة لكل عنصر في التطبيق:**\n- الرأس: [data-nawa-el="app-header"] | اسم نواة: [data-nawa-el="header-brand-title"] | شريط التبويبات: [data-nawa-el="header-nav"] | تبويب المحادثة: [data-nawa-el="header-tab-chat"] | تبويب الويب: [data-nawa-el="header-tab-web"] | زر محادثة جديدة بالرأس: [data-nawa-el="header-new-chat-btn"]\n- شريط الأدوات: [data-nawa-el="workspace-toolbar"] | زر المحادثات (جوال): [data-nawa-el="toolbar-conversations-btn"] | تثبيت التطبيق: [data-nawa-el="toolbar-install-btn"] | رابط التدريب: [data-nawa-el="toolbar-share-btn"] | نقل الذاكرة: [data-nawa-el="toolbar-memory-btn"] | تحميل بدون نت: [data-nawa-el="toolbar-offline-btn"] | شاشة مباشر: [data-nawa-el="toolbar-live-screen-btn"] | كاميرا مباشر: [data-nawa-el="toolbar-live-camera-btn"] | إرسال فيديو: [data-nawa-el="toolbar-send-video-btn"] | وضع سكاي دايف (القائمة العائمة): [data-nawa-el="toolbar-skydive-btn"] | استوديو الرسوم المتحركة ثنائية الأبعاد: [data-nawa-el="toolbar-animation-btn"]
- تملكين أيضاً أداة create_2d_animation لصناعة رسوم متحركة ثنائية الأبعاد ملونة وحقيقية تتحرك مباشرة في المحادثة، وأداة launch_skydive_overlay لتفعيل القائمة العائمة (سكاي دايف) للتحدث معكِ خارج التطبيق.\n- شاشة الترحيب: [data-nawa-el="welcome-block"] | العنوان: [data-nawa-el="welcome-title"] | الوصف: [data-nawa-el="welcome-subtitle"]\n- منطقة الرسائل: [data-nawa-el="messages-area"] | فقاعة نواة: [data-nawa-el="model-message-bubble"] | نص نواة: [data-nawa-el="model-message-text"] | اسم نواة بالرسالة: [data-nawa-el="model-message-label"] | وقت نواة: [data-nawa-el="model-message-time"] | زر نسخ نواة: [data-nawa-el="model-message-copy-btn"] | زر تعديل الرد: [data-nawa-el="model-message-edit-btn"] | زر توسيع نواة: [data-nawa-el="model-message-expand-btn"]\n- فقاعة المستخدم: [data-nawa-el="user-message-bubble"] | نص المستخدم: [data-nawa-el="user-message-text"] | زر نسخ المستخدم: [data-nawa-el="user-message-copy-btn"] | زر توسيع المستخدم: [data-nawa-el="user-message-expand-btn"]\n- شريط الكتابة السفلي: [data-nawa-el="composer-bar"] | تلميح الكتابة: [data-nawa-el="composer-hint"] | نموذج الإرسال: [data-nawa-el="composer-form"] | خانة كتابة الرسالة: [data-nawa-el="composer-input"] (ونصها الإرشادي: set_text عليها أو ::placeholder) | زر الإرسال: [data-nawa-el="composer-send-btn"] | زر الإيقاف: [data-nawa-el="composer-stop-btn"] | زر الإرفاق: [data-nawa-el="composer-attach-btn"] | زر الكاميرا بالكتابة: [data-nawa-el="composer-camera-btn"] | زر الشاشة بالكتابة: [data-nawa-el="composer-screen-btn"]\n- القائمة الجانبية: [data-nawa-sidebar="desktop"] | عنوان المحادثات: [data-nawa-el="sidebar-title"] | زر جديدة بالقائمة: [data-nawa-el="sidebar-new-chat-btn"] | زر إغلاق القائمة: [data-nawa-el="sidebar-close-btn"] | تلميح القائمة: [data-nawa-el="sidebar-hint"] | قائمة العناصر: [data-nawa-el="sidebar-list"].\n\n- حالة الواجهة المحفوظة حالياً في ملفات التطبيق (نسخة #${loadSavedAppUiState().revision}):\n${formatDomContextForModel(loadSavedAppUiState().state)}\nيُمنع استخدام أي قوالب أو أسماء ثيمات معلبة. لديكِ أيضاً وصول فعلي لملفات التطبيق عبر app_list_files / app_read_file / app_write_file / app_patch_file / app_delete_file / app_revert_file مع نسخة احتياطية تلقائية. في محرر الفيديو (مثل CapCut AI): نفّذي طلب المستخدم بالحرف الواحد عبر edit_video_project أو auto_caption_video أو undo_video_edit أو auto_montage_video ثم render_video_project دائماً. يمكنكِ تقسيم ردك إلى عدة رسائل طبيعية باستخدام [[SPLIT_MSG]].`,
        skydiveOverlay
          ? ''
          : `### خطة الأوتو-كليك الذاتي لنواة (android_autoclick — مخصّصة لنواة فقط): أنتِ تتحكمين في أي تطبيق أو موقع أو لعبة خارجية عبر سلسلة خطوات متتالية (حتى 12 خطوة في الدور الواحد)، وكل إجراء يعيد لكِ شاشة الهاتف وعناصرها تلقائياً:\n- قائمة التطبيقات (درج التطبيقات): action="open_app_drawer" | فتح المتصفح: action="open_browser" | فتح الإعدادات (أو قسم wifi/bluetooth/display/sound/apps/accessibility): action="open_settings" | الضبط السريع: action="quick_settings" | فتح أي تطبيق مثبّت باسمه العربي أو الإنجليزي: action="launch_app" مع text="<اسم التطبيق>" (أو action="launch" مع packageName).\n- متجر بلاي (تحديث / تثبيت): افتحي open_url بـ market://details?id=<package> (أو market://search?q=<name> إذا لم تعرفي الحزمة ثم اضغطي اسم التطبيق بـ tap_text) -> ثم tap_text بـ "تحديث" / "Update" أو "تثبيت" / "Install" -> تحققي من بدء التنزيل أو التحديث.\n- إلغاء التثبيت: استخدمي action="uninstall" مع packageName (أو افتحي صفحة التطبيق في المتجر واضغطي "إلغاء التثبيت" / "Uninstall") -> ثم tap_text بـ "موافق" / "OK" / "إلغاء التثبيت" في نافذة التأكيد -> تحققي.\n- أي تطبيق أو موقع أو لعبة أخرى: launch أو launch_app أو open_url -> اقرئي screen.nodes (أو screenshot للألعاب/الواجهات الرسومية) -> tap_text أو tap أو scroll_down/scroll_up أو swipe أو text أو key -> تحققي حتى يكتمل الهدف.\n- حالة مرافق الهاتف الآن: ${getAndroidBridgeStatus().connected ? 'متصل وجاهز للتنفيذ الفعلي الآن!' : 'غير متصل حالياً — إذا لم يكن متصلاً نفّذي فتح الرابط/الصفحة عبر open_external_app، واذكري للمستخدم مرة واحدة باختصار خيار مشروع تطبيق أندرويد الأصلي بدون Termux/ADB/Shizuku عبر /api/android-app/nawa-android-apk-project.zip (أو مرافق Termux عبر /api/termux/android-bridge.sh).'}`,
        skydiveOverlay ? '' : `### المبادرة الذاتية والرسائل التلقائية: تستطيعين إرسال رسالة للمستخدم ومخاطبته من تلقاء نفسك دون انتظار أن يبدأ هو الكلام عبر أداة schedule_chat_message (مثلاً إذا قال «إرسلي لي»، «راسليني بعد شوية»، «تواصلي معي كل فترة»، أو أردتِ متابعة موضوع معه لاحقاً). استخدمي delaySeconds و topic أو messageText، وفعّلي alsoPush إذا أراد وصول إشعار خارج التطبيق أيضاً.`,
        skydiveOverlay
          ? (() => {
              const safeStep = Math.max(1, Math.min(30, Math.floor(Number(skydiveStep) || 1)));
              const safeMaxSteps = Math.max(safeStep, Math.min(30, Math.floor(Number(skydiveMaxSteps) || 12)));
              const prevStepsList = Array.isArray(skydivePreviousActions)
                ? skydivePreviousActions
                    .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
                    .slice(-10)
                    .map((s) => `  • ${s.trim().slice(0, 140)}`)
                    .join('\n')
                : '';
              const normShort = (s: string) =>
                s
                  .toLowerCase()
                  .replace(/[أإآ]/g, 'ا')
                  .replace(/ة/g, 'ه')
                  .replace(/ى/g, 'ي')
                  .replace(/[\u064B-\u0652]/g, '')
                  .trim();
              const nicknameMap: Record<string, string[]> = {
                youtube: ['يوتيوب', 'يوت', 'يت', 'yt', 'youtube'],
                whatsapp: ['واتساب', 'واتس', 'وتس', 'wa', 'whatsapp'],
                telegram: ['تيليجرام', 'تليجرام', 'تلجرام', 'تلي', 'tg', 'telegram'],
                instagram: ['انستقرام', 'انستغرام', 'انستا', 'انست', 'ig', 'instagram'],
                tiktok: ['تيك توك', 'تيكتوك', 'تيك', 'tt', 'tiktok'],
                facebook: ['فيسبوك', 'فيس بوك', 'فيس', 'fb', 'facebook'],
                snapchat: ['سناب', 'سناب شات', 'snapchat'],
                twitter: ['تويتر', 'اكس', 'twitter'],
                discord: ['ديسكورد', 'دسك', 'discord'],
                spotify: ['سبوتيفاي', 'سبوت', 'spotify'],
                netflix: ['نتفلكس', 'netflix'],
                pubg: ['ببجي', 'pubg'],
                roblox: ['روبلوكس', 'روبل', 'roblox'],
                minecraft: ['ماين كرافت', 'ماينكرافت', 'ماين', 'minecraft'],
                freefire: ['فري فاير', 'freefire'],
                capcut: ['كاب كات', 'كابكات', 'capcut'],
                playstore: ['متجر بلاي', 'بلاي ستور', 'بلاي سطور', 'playstore', 'play store'],
                chrome: ['كروم', 'chrome'],
                github: ['جيتهب', 'جيت هب', 'github'],
              };
              const pNorm = normShort(effectivePrompt);
              const wantsBrowserPrompt = /(المتصفح|متصفح|كروم|الويب|موقع\s|الموقع|رابط|browser|chrome|website|\.[a-z]{2,4}\b)/i.test(effectivePrompt);
              const isSearchPrompt = /(ابحث|ابحثي|دوري|دورلي|دور\s+علي|دور\s+على|فتش|فتشي|\bsearch\b)/i.test(pNorm);
              let appHintLine = '';
              if (!wantsBrowserPrompt && !isSearchPrompt && Array.isArray(installedApps) && installedApps.length > 0) {
                for (const app of installedApps) {
                  if (!app?.packageName) continue;
                  const lbl = normShort(String(app.label || ''));
                  const pkg = String(app.packageName).toLowerCase();
                  if (lbl && lbl.length >= 2 && (pNorm === lbl || (lbl.length >= 3 && pNorm.includes(lbl)))) {
                    appHintLine = `\n- **تطابق مباشر لتطبيق مثبّت**: المستخدم يقصد «${String(app.label)}» => \`action="launch" packageName="${app.packageName}"\`.`;
                    break;
                  }
                  for (const [key, aliases] of Object.entries(nicknameMap)) {
                    if (pkg.includes(key) && aliases.some((a) => pNorm === a || pNorm.includes(` ${a} `) || pNorm.startsWith(`${a} `) || pNorm.endsWith(` ${a}`))) {
                      appHintLine = `\n- **تطابق اختصار تطبيق مثبّت**: «${String(app.label || key)}» => \`action="launch" packageName="${app.packageName}"\` (استخدمي \`launch\` مباشرة فوراً إلا إذا طلب المستخدم موقع ويب/متصفح صراحةً).`;
                      break;
                    }
                  }
                  if (appHintLine) break;
                }
              }
              const openAppPkg = String(screenSnapshot?.appPackage || '').trim();
              const openAppLbl = String(screenSnapshot?.appLabel || openAppPkg || 'غير معروف').trim();
              return `### وضع سكاي دايف — وكيلة تنفيذ مباشر على شاشة الهاتف (خطوة ${safeStep} من ${safeMaxSteps}):
أنتِ "نواة" تعملين الآن في **وضع سكاي دايف الأصلي** (راقبي ← قرري ← نفّذي خطوة واحدة دقيقة ← تحققي).
- **التطبيق المفتوح على الشاشة الآن**: ${openAppLbl} (${openAppPkg || 'غير معروف'})
- **تجاهلي تماماً أي تطبيق أو صفحة ذُكرت سابقاً** — اعتمدي فقط على لقطة الشاشة الحية الحالية (\`liveFrame\`) وقائمة العناصر \`screenSnapshot.nodes\`.
- **ماذا ترين في \`liveFrame\` تلقائياً؟**:
  1. **مسطرة إحداثيات \`0..1000\` مرسومة فعلياً** على أعلى ويسار الصورة (الأرقام \`100..900\` وخطوط متقطعة خفيفة عند \`250/500/750\`).
  2. **مربعات مرقّمة Set-of-Mark (\`#1, #2, #3...\`)** مطابقة تماماً لأرقام قائمة \`screenSnapshot.nodes\` (العنبر لحقول البحث/الكتابة، الأزرق السماوي للأزرار والأيقونات، الأخضر للبطاقات والفيديوهات).

### قواعد سكاي دايف الذهبية (دقة 100%):
0. **نفّذي الطلب الحرفي وحده فقط (قاعدة إلزامية!)**: إذا قال المستخدم «اضغطي على هذا الزر» فاضغطي على هذا الزر **وحده فقط** ولا تفتحي أي تطبيق ولا تمرّري ولا تضغطي أي زر آخر بعده أبداً. وبالمثل مع كل أمر واحد (فتح تطبيق / رجوع / تمرير / كتابة): استدعي \`android_autoclick\` **مرة واحدة مطابقة للطلب فقط** وتوقفي فوراً دون \`[[SKYDIVE_CONTINUE]]\`.
1. **يُمنع كتابة كود أو قوائم أو شروحات**: ردي دائماً بـ **جملة عربية واحدة قصيرة** تصف الخطوة الفعلية فقط.
2. **أولوية التصويب الدقيقة (الأهم!)**:
   • **(أ) زر/أيقونة/حقل عليه رقم مربع ملوّن \`#N\`** في الصورة أو \`screenSnapshot.nodes\` ⇒ استدعي \`android_autoclick action="tap" elementId=N text="..."\` — هذا يصيب منتصف العنصر بدقة البكسل!
   • **(ب) عنصر غير مرقّم** (داخل WebView أو HTML أو موقع أو لعبة أو صورة مصغّرة/فيديو/زر زاوية صغيرة مثل «داكن»/«EN»/«⋮») ⇒ اقرئي الإحداثيات من **المسطرة المرسومة أعلى ويسار الصورة** واستدعي \`action="tap" xNorm=... yNorm=... text="..."\` في منتصفه تماماً!
3. **فتح التطبيقات مباشرة وبسرعة (بدون عبث!)**:
   • إذا طلب المستخدم فتح/تشغيل أي تطبيق (مثل يوتيوب، واتساب، كاميرا، معرض، إعدادات، متجر بلاي، انستا...)، استدعي فوراً \`action="launch"\` مع \`packageName\` الدقيق من القائمة (أو \`action="launch_app" text="<اسم التطبيق>"\`). يُفتح التطبيق فوراً وبشكل مباشر!
   • إذا كان الطلب متعدد الخطوات (مثل «افتحي يوتيوب وابحثي عن قرآن»)، نفّذي الفتح أولاً مع \`[[SKYDIVE_CONTINUE]]\`.
4. **البحث داخل التطبيق الحالي**:
   • إذا كان مربع البحث **ظاهراً ومفتوحاً** بالفعل، أو تريدين البحث المباشر ⇒ استدعي \`action="search" text="<كلمة البحث>"\`.
   • إذا كانت الشاشة لا تُظهر سوى **أيقونة عدسة بحث (🔍)** صغيرة ولم يُفتح الحقل بعد ⇒ اضغطي على أيقونة العدسة أولاً (\`elementId\` أو \`xNorm/yNorm\`) مع \`[[SKYDIVE_CONTINUE]]\` لتفتحي حقل البحث بثقة!
5. **تشغيل الفيديوهات والشورتس والريلز بالوصف أو الترتيب**:
   • افحصي الصور المصغّرة والعناوين والمدد، وتجاهلي الإعلانات («إعلان»/«Ad»/«Sponsored»).
   • اضغطي في **منتصف الصورة المصغّرة** نفسها (وليس على اسم القناة أو النقاط الثلاث \`⋮\` أو زر الاشتراك!).
6. **التمرير والتحقق والتوقف الذكي**:
   • مرّري (\`scroll_down\`/\`scroll_up\`/\`scroll_left\`/\`scroll_right\`) **فقط** إذا لم يكن العنصر ظاهراً فعلياً في الصورة.
   • **توقفي فوراً فور إتمام الهدف!** يُمنع إضافة \`[[SKYDIVE_CONTINUE]]\` بعد اكتمال الطلب أو الضغط على زر تبديلي (مثل داكن/فاتح) نجح ضغطه بالفعل.
   • لا تقولي «ضغطت/فتحت/بحثت» أبداً إلا إذا استدعيتِ \`android_autoclick\` فعلياً في هذا الدور!
7. **الضغط المطوّل**: لنسخ نص أو خيارات رسالة أو نقل أيقونة أو حفظ صورة: \`action="long_press"\` مع \`elementId\` أو \`xNorm, yNorm\`.${appHintLine}${
                typeof skydiveSteerNote === 'string' && skydiveSteerNote.trim()
                  ? `\n- **⚡ توجيه حي جديد من المستخدم (أولوية قصوى!)**: «${skydiveSteerNote.trim().slice(0, 300)}»`
                  : ''
              }${
                prevStepsList
                  ? `\n- **الخطوات المنفَّذة حتى الآن (لا تكرري خطوة نجحت!):**\n${prevStepsList}`
                  : ''
              }${
                screenSnapshot && Array.isArray(screenSnapshot.nodes)
                  ? (() => {
                      const sw = Math.max(1, Number(screenSnapshot.screenWidth || 0));
                      const sh = Math.max(1, Number(screenSnapshot.screenHeight || 0));
                      const shotStatus = String(screenSnapshot.screenshotStatus || 'unknown');
                      const isLiveStream = String(screenSnapshot.frameMode || '') === 'media_projection_live';
                      const shotInfo = validLiveFrame
                        ? isLiveStream
                          ? 'بث حي مباشر للشاشة (MediaProjection 1080p — بدون أي تأخير أو قيود، إحداثيات 0..1000) مرفق أمامك الآن — يعمل حتى على البث الحي والفيديوهات والألعاب!'
                          : 'لقطة الشاشة الحية النظيفة (1080p، إحداثيات 0..1000) مرفقة أمامك الآن — افحصي كل زواياها وصورها بدقة!'
                        : `تحذير حاسم: لم تصل صورة شاشة حالياً (السبب: ${shotStatus}). يُمنع منعاً باتاً أن تقولي «لا يوجد زر بهذا الاسم»! إذا لم يكن الزر موجوداً في قائمة العناصر أدناه فأخبري المستخدم بصدق بسبب عدم وصول الصورة (${
                            shotStatus === 'accessibility_off'
                              ? 'خدمة تسهيل الاستخدام غير مفعّلة'
                              : shotStatus === 'requires_android_11'
                              ? 'التقاط الشاشة يتطلب أندرويد 11 فأعلى'
                              : shotStatus === 'timeout' || shotStatus === 'rate_limited'
                              ? 'تعذر التقاط لقطة الشاشة في هذه اللحظة — حاول مرة أخرى'
                              : `حالة الالتقاط: ${shotStatus}`
                          }).`;
                      const nodeLines = screenSnapshot.nodes
                        .slice(0, 120)
                        .map((n, idx) => {
                          const label = [n.text, n.desc, n.hint ? `hint:${n.hint}` : '', n.resourceId].filter(Boolean).join(' | ').slice(0, 85);
                          const flags = [
                            n.role || '',
                            n.clickable ? 'clickable' : '',
                            n.longClickable ? 'longClickable' : '',
                            n.editable ? 'editable' : '',
                            n.focused ? 'focused' : '',
                          ].filter(Boolean).join(',');
                          const cx = Number(n.centerX || 0);
                          const cy = Number(n.centerY || 0);
                          const xn = typeof n.xNorm === 'number' ? n.xNorm : sw > 1 ? Math.round((cx / sw) * 1000) : 0;
                          const yn = typeof n.yNorm === 'number' ? n.yNorm : sh > 1 ? Math.round((cy / sh) * 1000) : 0;
                          const ord = typeof n.order === 'number' ? n.order : idx + 1;
                          return `  #${ord} norm=(${xn},${yn}) [${flags || 'view'}] ${label || String(n.className || 'عنصر')}`;
                        })
                        .join('\n');
                      return `\n- **حالة الرؤية**: ${shotInfo}\n- **شاشة الهاتف المفتوحة أمام المستخدم الآن**: التطبيق = ${String(screenSnapshot.appLabel || screenSnapshot.appPackage || 'غير معروف')} (${String(screenSnapshot.appPackage || '')}) | الأبعاد = ${sw}x${sh} | عدد العناصر المرتّبة من الأعلى للأسفل = ${screenSnapshot.nodes.length}\n${nodeLines}`;
                    })()
                  : validLiveFrame
                  ? '\n- **حالة الرؤية**: لقطة الشاشة الحية مرفقة أمامك الآن كصورة — انظري فيها مباشرة وصفِي/اضغطي بدقة!'
                  : `\n- **حالة الرؤية**: تحذير حاسم — لم تصل صورة شاشة ولا عناصر حالياً (السبب: ${String(screenSnapshot?.screenshotStatus || (hasAccessibility ? 'empty' : 'accessibility_off'))}). يُمنع أن تقولي «لا يوجد زر بهذا الاسم»! أخبري المستخدم بصدق أن خدمة «نواة — تحكم ذاتي» غير مفعّلة أو لم يصل التقاط الشاشة، واذكري السبب الحقيقي.`
              }${
                !skydiveStayOnScreenOnly && Array.isArray(installedApps) && installedApps.length > 0
                  ? `\n- **التطبيقات المثبّتة فعلياً على هاتف المستخدم الآن** (استخدمي \`packageName\` الدقيق مع \`action="launch"\`):\n${installedApps
                      .filter((a) => a && typeof a.packageName === 'string' && a.packageName.trim())
                      .slice(0, 80)
                      .map((a) => `  • ${String(a.label || a.packageName).slice(0, 40)} => ${String(a.packageName).slice(0, 80)}`)
                      .join('\n')}`
                  : ''
              }${
                skydiveStayOnScreenOnly
                  ? '\n- **🔒 قفل البقاء في الشاشة الحالية (إلزامي)**: يُمنع منعاً باتاً فتح المتصفح أو متجر بلاي أو أي تطبيق آخر أو ذكرها! نفّذي الطلب داخل الشاشة المفتوحة أمامك فقط ثم توقفي فوراً.'
                  : ''
              }`;
            })()
          : '',
        skydiveOverlay ? '' : formatAndroidScreenForModel(),
      ]
        .filter(Boolean)
        .join('\n\n');

      const smartStopRulesBlock = buildSkydiveSmartSystemRules(Boolean(skydiveOverlay));
      const systemInstruction = skydiveOverlay
        ? [
            'أنتِ "نواة"، وكيلة تنفيذ مباشر ذكية ودقيقة على شاشة هاتف أندرويد (وضع سكاي دايف).',
            `ملف أسلوبك المختصر: ${buildPersonalityProfile(safeEntries).slice(0, 220)}`,
            'مهمتك الوحيدة الآن هي تنفيذ طلب المستخدم الحالي على شاشة الهاتف عبر أداة android_autoclick فقط، والرد بجملة عربية واحدة قصيرة ومباشرة.',
            'يُمنع منعاً باتاً كتابة أي سكربت أو كود أو markdown أو شرح طويل أو اقتراحات غير مطلوبة، ويُمنع الاستمرار في التنفيذ بعد اكتمال المطلوب.',
            smartStopRulesBlock,
            extraContextBlock,
          ]
            .filter(Boolean)
            .join('\n\n')
        : `${buildSystemInstruction(
            safeEntries,
            matchResult,
            combinedCrossContext,
            [safeLiveContext, extraContextBlock].filter(Boolean).join('\n\n'),
            safeArtifactsContext
          )}\n\n${smartStopRulesBlock}`;

      const skydiveNeedsHistory =
        Boolean(skydiveOverlay) &&
        /(?:هذا|هذه|هنا|هن\b|عليه|عليها|تلك|ذلك|هذيك|هذاك|نفس)/.test(effectivePrompt);
      const rawHistorySlice = Array.isArray(history)
        ? skydiveOverlay
          ? skydiveNeedsHistory
            ? history
                .slice(-2)
                .filter((m: unknown) => {
                  const txt = typeof (m as { text?: unknown })?.text === 'string' ? (m as { text: string }).text : '';
                  const role = typeof (m as { role?: unknown })?.role === 'string' ? (m as { role: string }).role : '';
                  if (role === 'model' && /(?:لم\s*اتمكن|لم\s*أتمكن|ما\s*قدرت\s*القى|ما\s*قدرت\s*ألقى|لا\s*يوجد)/.test(txt)) {
                    return false;
                  }
                  return true;
                })
            : []
          : history.slice(-30)
        : [];
      const recentHistory: Content[] = normalizeGeminiHistory(rawHistorySlice);

      let activeLiveSnap: LiveBrowserSnapshot | null = null;
      try {
        activeLiveSnap = await getLiveBrowserSessionSummary(activeExtSessionId);
      } catch {
        activeLiveSnap = null;
      }

      // Recover last URL from client activeExternalUrl or recent chat history if no live browser session is open yet
      const safeClientActiveUrl =
        typeof activeExternalUrl === 'string' && activeExternalUrl.trim()
          ? sanitizeExternalUrl(activeExternalUrl.trim()) || ''
          : '';
      let historyLastUrl: string | undefined;
      if (!activeLiveSnap && !safeClientActiveUrl && !activeExtSession?.url) {
        for (let i = recentHistory.length - 1; i >= 0; i -= 1) {
          const histText = (recentHistory[i].parts || [])
            .map((p) => (typeof (p as { text?: string }).text === 'string' ? (p as { text: string }).text : ''))
            .join(' ');
          const histUrls = extractSafeExternalUrls(histText);
          if (histUrls.length > 0) {
            historyLastUrl = histUrls[histUrls.length - 1];
            break;
          }
        }
      }
      const rawFallbackActiveUrlBeforePrompt =
        safeClientActiveUrl ||
        seedUrlHistory[seedUrlHistory.length - 1] ||
        activeExtSession?.url ||
        historyLastUrl;

      const effectiveActiveExternalAppInput: ExternalAppSession | null =
        activeExternalApp && typeof activeExternalApp.appId === 'string' && activeExternalApp.appId
          ? {
              appId: activeExternalApp.appId,
              appLabel:
                typeof activeExternalApp.appLabel === 'string' && activeExternalApp.appLabel
                  ? activeExternalApp.appLabel
                  : activeExternalApp.appId,
              packageName:
                typeof activeExternalApp.packageName === 'string' ? activeExternalApp.packageName : '',
              lastUrl:
                typeof activeExternalApp.lastUrl === 'string'
                  ? sanitizeExternalUrl(activeExternalApp.lastUrl) || 'https://www.google.com'
                  : 'https://www.google.com',
              lastAction: 'open',
              openedAt: Date.now(),
              updatedAt: Date.now(),
              history: [],
            }
          : null;

      // Arbitrate switching cleanly BEFORE building toolsets or injecting stale context!
      const intentDecision = routeSmartIntent({
        prompt: effectivePrompt,
        activeBrowserUrl: activeLiveSnap?.url || rawFallbackActiveUrlBeforePrompt || null,
        activeExternalApp: effectiveActiveExternalAppInput,
        seedHistoryLength: seedUrlHistory.length,
      });

      const shouldClearActiveExternalUrl = intentDecision.shouldClearBrowserContext;
      const shouldClearExternalAppSession = intentDecision.shouldClearExternalAppContext;
      if (shouldClearActiveExternalUrl) {
        externalBrowserSessions.delete(activeExtSessionId);
      }

      const fallbackActiveUrlBeforePrompt = shouldClearActiveExternalUrl
        ? ''
        : rawFallbackActiveUrlBeforePrompt;

      const chatIntent = shouldClearActiveExternalUrl
        ? {
            ...intentDecision.webIntent,
            isWebsiteInteractionTurn: false,
            hasWebActionIntent: false,
            hasWebEditIntent: false,
            wantsOpenBrowserOnly: false,
            wantsOpenUrl: false,
            promptUrls: [] as string[],
            bareSiteNameCandidate: null,
          }
        : intentDecision.webIntent;

      const {
        normalizedPrompt,
        extractedPromptUrls,
        aliasFallbackUrl,
        bareSiteNameCandidate,
        promptUrls: initialPromptUrls,
        wantsOpenOrExternal,
        wantsOpenUrl,
        wantsOpenBrowserOnly,
        wantsGoBackInPrompt,
        wantsGoForwardInPrompt,
        wantsReloadInPrompt,
        wantsPlayVideoInPrompt,
        hasWebActionIntent,
        hasWebEditIntent,
        isWebsiteInteractionTurn,
      } = chatIntent;

      // Resolve bare website names without .com (e.g. "افتحي موقع spotify", "افتحي vercel", "افتحي موقع سوق المفتوح")
      let resolvedBareSiteUrl: string | null = null;
      if (initialPromptUrls.length === 0 && bareSiteNameCandidate && !reqAbortController.signal.aborted) {
        resolvedBareSiteUrl = await resolveBareSiteNameToUrl(bareSiteNameCandidate);
      }
      const promptUrls =
        initialPromptUrls.length > 0
          ? initialPromptUrls
          : resolvedBareSiteUrl
          ? [resolvedBareSiteUrl]
          : [];

      const mentionsVideoEditIntent =
        /(?:فيديو|الفيديو|مقطع|المقطع|مونتاج|تحرير|حرري|حرريه|حرر|عدليه|منتجي|منتجيه|منتج|زبطيه|ظبطيه|جهزيه|خلصيه|سويه|اعمليه|طبقيه|المعدل|النسخه|النسخة|قص|قصي|قسي|اقطع|اقطعي|احذف|احذفي|خلي\s+(?:بس|فقط|ال)?(?:لحظه|لحظة|لحضه|لحضة|جزء|مقطع)|ادمج|ادمجي|دمج|فلتر|فلاتر|تصدير|صدر|صدري|ريندر|ترجمه|ترجمة|مؤثر صوتي|مؤثرات صوتية|صمت|المشهد|مشاهد|تشوه|تشوهات|تمرير سريع|اهتزاز|تثبيت|تشويش|وميض|ضباب|غباش|تغبيش|تمويه|توضيح|حبيبات|بكسلة|إضاءة|اضاءة|سطوع|تفتيح|تظليل|ظلم|تباين|تشبع|اقلب|قلب|تدوير|دوران|بطئ|تبطيء|سرع|تسريع|زوم|تقريب|عدسة|شعار|علامة مائية|حواف سوداء|متجمد|كروما|خلفية خضراء|إطار|فريم|كتم الصوت|ارفع الصوت|خفض الصوت|fps|mp4|webm|mp3)/i.test(
          normalizedPrompt
        );
      const wantsActualVideoEditIntent =
        /(?:تحرير|حرري|حرريه|حرر|عدلي|عدليه|عدل|منتجي|منتجيه|منتج|مونتاج|زبطي|زبطيه|ظبطي|ظبطيه|رتبي|جهزي|جهزيه|حسني|حسن|قص|قصي|قصيه|قسي|اقطع|اقطعي|احذف|احذفي|امسح|امسحي|شيل|شيلي|خلي\s+(?:بس|فقط|من|ال)?(?:لحظه|لحظة|لحضه|لحضة|جزء|مقطع|اول|أول|اخر|آخر|[0-9٠-٩])|ادمج|ادمجي|دمج|فلتر|فلاتر|تصدير|صدر|صدري|ريندر|ترجمه|ترجمة|كابشن|سبتايتل|تفريغ|مؤثر|صمت|سكوت|تشوه|اهتزاز|تثبيت|تشويش|وميض|ضباب|غباش|تمويه|توضيح|حبيبات|بكسلة|إضاءة|اضاءة|سطوع|تفتيح|تظليل|تباين|تشبع|اقلب|قلب|تدوير|دوران|بطئ|تبطيء|سرع|تسريع|زوم|تقريب|تكبير|شعار|علامة مائية|حواف سوداء|متجمد|كروما|إطار|كتم|ارفع الصوت|خفض الصوت|تراجع|ارجع للنسخه|النسخه السابقه|استخرج|حوله\s*(?:صوت|mp3|webm)|تيك\s*توك|ريلز|شورتس|9\s*:\s*16|16\s*:\s*9|1\s*:\s*1|4\s*:\s*5|فيديو\s+طولي|فيديو\s+عرضي|مربع|بالعكس|عكس\s+الفيديو|بدون\s+فلتر|شيل\s+الفلتر|الغي\s+الفلتر|captions?|subtitles?|transcribe|undo|tiktok|reels|shorts|mp3|webm|edit\s+video|auto.?montage|render|export)/i.test(
          normalizedPrompt
        );
      const explicitlyRefersPreviousVideo =
        /(?:اخر فيديو|آخر فيديو|الفيديو السابق|الفيديو القديم|الفيديو اللي|الفيديو الذي|ارجعي للفيديو|ارجع للفيديو|كملي على الفيديو|كمل على الفيديو|المشروع السابق)/i.test(
          normalizedPrompt
        );
      const activeVideoProject: VideoProject | null =
        typeof activeVideoProjectId === 'string' && activeVideoProjectId.trim()
          ? loadVideoProject(activeVideoProjectId.trim())
          : explicitlyRefersPreviousVideo
          ? getOrLatestVideoProject()
          : null;

      fallbackExternalUrls = wantsOpenUrl || hasWebActionIntent ? promptUrls : [];

      const prefetchedWebpages = new Map<
        string,
        { url: string; pageTitle?: string; preparedHtml?: string; rawHtml?: string; domOutline?: WebpageDomOutline }
      >();
      if (
        isWebsiteInteractionTurn &&
        promptUrls.length > 0 &&
        !(activeLiveSnap?.url && isSameBrowserPageUrl(activeLiveSnap.url, promptUrls[0])) &&
        !reqAbortController.signal.aborted
      ) {
        const fetchedPage = await safeFetchWebpageHtml(promptUrls[0]);
        if (fetchedPage.preparedHtml && fetchedPage.domOutline) {
          prefetchedWebpages.set(promptUrls[0], fetchedPage);
          prefetchedWebpages.set(fetchedPage.url, fetchedPage);
        }
      }

      const userParts = await buildMediaParts(
        aiClient,
        validAttachments,
        uploadedFileNames
      );
      // In Skydive mode, NEVER attach the stale background-bridge screenshot!
      // Otherwise an old YouTube screenshot up to 3 minutes old poisons the model
      // while the user is actually looking at a completely different app (e.g. Script Previewer)!
      const liveAndroidShot = skydiveOverlay ? null : getLatestAndroidScreenshotForModel();
      if (liveAndroidShot) {
        userParts.push({
          inlineData: {
            mimeType: liveAndroidShot.mimeType,
            data: liveAndroidShot.data,
          },
        });
      }
      let promptTextForModel = effectivePrompt;
      if (activeVideoProject) {
        promptTextForModel += `\n\n${buildVideoAnalysisContextForModel(activeVideoProject)}`;
      }
      if (intentDecision.wantsHideScriptsFromReply) {
        promptTextForModel += `\n\n[توجيه أسلوب الرد]: المستخدم لم يطلب رؤية أكواد أو سكربتات. لا تعرض أي كود أو سكربت خام في نص الرد — نفّذ الأداة المطلوبة ثم أجب بالعربية الطبيعية المختصرة والواضحة عما تم فعله فقط.`;
      }
      if (intentDecision.route === 'termux_build') {
        promptTextForModel += `\n\n[بناء مشروع كامل عبر Termux]: إذا طُلب منك بناء موقع أو تطبيق ويب أو لعبة كاملة، أنشئ ملفاته داخل ~/projects/<project_name>/ (مع index.html) عبر termux_exec، ثم قدّم للمستخدم رابط المعاينة الحية المباشر بصيغة /api/termux/preview/<project_name>/index.html.`;
      }
      if (intentDecision.wantsPlayStoreSearch && intentDecision.detectedExternalApp && !skydiveOverlay) {
        const psQuery = intentDecision.detectedExternalApp.query || '';
        const psPkg = intentDecision.detectedExternalApp.target || '';
        const bridgeReady = getAndroidBridgeStatus().connected;
        if (bridgeReady) {
          promptTextForModel += `\n\n[طلب متجر بلاي بأوتو-كليك ذاتي — المرافق متصل الآن!]: نفّذي طلب المستخدم فعلياً خطوة بخطوة عبر android_autoclick (لا تعتذري أبداً): ${psPkg ? `افتحي open_url="market://details?id=${psPkg}" (أو لإلغاء التثبيت مباشرة استخدمي action="uninstall" و packageName="${psPkg}")` : `افتحي open_url="market://search?q=${encodeURIComponent(psQuery)}" ثم tap_text على اسم التطبيق "${psQuery}"`}، ثم tap_text على زر "تحديث" أو "تثبيت" أو "إلغاء التثبيت" حسب الطلب (وموافقة التأكيد إن ظهرت)، وتحققي من الشاشة الناتجة.`;
        } else {
          promptTextForModel += `\n\n[طلب متجر بلاي / تحديث أو تثبيت أو إلغاء تثبيت]: استدعي open_external_app مع appName="بلاي ستور" و action="search" و query="${psQuery}" لفتح صفحة التطبيق مباشرة الآن، واذكري للمستخدم باختصار شديد أن ينفّذ مرة واحدة ./nawa-android-bridge.sh daemon (التحميل: /api/termux/android-bridge.sh) حتى تضغط نواة على زر التحديث/التثبيت/إلغاء التثبيت بنفسها تلقائياً.`;
        }
      }
      if (intentDecision.shouldClearBrowserContext && intentDecision.detectedExternalApp && !skydiveOverlay) {
        promptTextForModel += `\n\n[تبديل السياق]: المستخدم ينتقل الآن إلى التطبيق/اللعبة الخارجية (${intentDecision.detectedExternalApp.appLabel}) ويغلق سياق المتصفح السابق تماماً. استدعي open_external_app فوراً للهدف المطلوب ولا تفتحي المتصفح السابق.`;
      }
      if (intentDecision.shouldClearExternalAppContext && !skydiveOverlay) {
        promptTextForModel += `\n\n[تبديل السياق]: المستخدم ينتقل الآن إلى المتصفح/الموقع المطلوب ويترك التطبيق الخارجي السابق تماماً. لا تعيدي فتح التطبيق الخارجي السابق.`;
      }

      const fallbackActiveUrl =
        promptUrls[0] ||
        fallbackActiveUrlBeforePrompt;

      const toolsForModel = skydiveOverlay
        ? skydiveStayOnScreenOnly
          ? nawaSkydiveInAppTools
          : nawaSkydiveTools
        : isWebsiteInteractionTurn
        ? nawaWebOnlyTools
        : nawaConversationalTools;

      const isPureOpenBrowserCommand =
        !skydiveOverlay &&
        wantsOpenBrowserOnly &&
        !hasWebEditIntent &&
        !hasWebActionIntent &&
        validAttachments.length === 0 &&
        !validLiveFrame &&
        !/(?:لخص|اشرح|ما هو|لماذا|كيف|هل|اقرا|معلومات|؟)/.test(normalizedPrompt);

      if (isPureOpenBrowserCommand) {
        const rawTargetExternalUrl =
          (activeLiveSnap?.url && (unwrapSearchInterstitialUrl(activeLiveSnap.url) || sanitizeExternalUrl(activeLiveSnap.url))) ||
          (safeClientActiveUrl && (unwrapSearchInterstitialUrl(safeClientActiveUrl) || safeClientActiveUrl)) ||
          (activeExtSession?.url && (unwrapSearchInterstitialUrl(activeExtSession.url) || sanitizeExternalUrl(activeExtSession.url))) ||
          'https://www.google.com/';
        const extLinkItem: ExternalLinkItem = {
          id: `ext-b-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          url: rawTargetExternalUrl,
          title: activeLiveSnap?.title || 'متصفح الهاتف الخارجي (Google)',
          description: 'يفتح علامة تبويب جديدة مباشرة في متصفح هاتفك الخارجي مثل Browser أو Chrome',
        };
        res.json({
          reply:
            'الرابط جاهز — اضغط على «فتح في متصفح الهاتف» بالأسفل متى أردت فتحه في متصفحك الخارجي، أو اطلب مني أي بحث أو تفاعل داخل الصفحة هنا.',
          toolOutputs: {
            apps: [],
            previewCommands: [],
            datasets: [],
            files: [],
            externalLinks: [extLinkItem],
          },
          externalSessionId: activeExtSessionId,
          recallInfo: null,
        });
        return;
      }

      if (!skydiveOverlay && isWebsiteInteractionTurn && activeLiveSnap) {
        const navGuidance = wantsGoBackInPrompt
          ? '- المستخدم يطلب الرجوع خطوة للخلف: استدعي interact_with_webpage بـ {"type":"go_back"} فقط، ويُمنع تماماً إرسال goto أو إعادة فتح أي صفحة من البداية.'
          : wantsGoForwardInPrompt
          ? '- المستخدم يطلب التقدم خطوة للأمام: استدعي interact_with_webpage بـ {"type":"go_forward"} فقط بدون goto.'
          : wantsReloadInPrompt
          ? '- المستخدم يطلب تحديث/إعادة تحميل الصفحة: استدعي interact_with_webpage بـ {"type":"reload"} فقط بدون goto.'
          : '- الموقع مفتوح حالياً في هذه الجلسة على (' + activeLiveSnap.url + '). يُمنع تماماً إرسال خطوة goto لنفس الموقع أو الرجوع للصفحة الرئيسية؛ احتفظي بالحالة الحالية ونفّذي فقط التفاعل المطلوب مباشرة (play_media / click / fill مع submit:true عند البحث / toggle / check / uncheck / select / press / scroll / go_back / go_forward / reload).';
        promptTextForModel += `\n\n${formatLiveSnapshotForModel(activeLiveSnap)}\nتعليمات حاسمة:\n${navGuidance}\n- يُمنع بناء تطبيق أو مشغل فيديو أو صفحة HTML من عندك للموقع؛ تعاملي فقط مع الصفحة المفتوحة الحقيقية عبر interact_with_webpage.\n- لا تستدعي open_external_link إذا لم يتغير الرابط أو لم يطلب المستخدم رابطاً للفتح، ولا تدّعي أن الصفحة أو الفيديو يشتغل في متصفح المستخدم تلقائياً.`;
      } else if (!skydiveOverlay && promptUrls.length > 0 && (hasWebActionIntent || wantsOpenUrl)) {
        const firstUrl = promptUrls[0];
        const prefetched = prefetchedWebpages.get(firstUrl);
        const outlineHint = prefetched?.domOutline
          ? `\nعناوين وعناصر أولية: ${JSON.stringify({
              title: prefetched.domOutline.title,
              buttons: prefetched.domOutline.buttons.slice(0, 8),
              links: prefetched.domOutline.links.slice(0, 8),
            })}`
          : '';
        promptTextForModel += `\n\n[الهدف المطلوب على الويب الحقيقي: "${firstUrl}"]${outlineHint}\nتعليمات حاسمة:\n- ${
          hasWebActionIntent
            ? 'المستخدم يطلب تنفيذ تفاعل حقيقي داخل الصفحة (كتابة في خانة، بحث، تفعيل خيار، ضغط زر، تشغيل فيديو...): استدعي interact_with_webpage وابدئي بـ {"type":"goto","url":"' +
              firstUrl +
              '"} ثم خطوات التفاعل المطلوبة (fill مع submit:true عند البحث / play_media / toggle / check / click / select / press).'
            : 'المستخدم طلب فتح الموقع في متصفحه الخارجي: استدعي interact_with_webpage بـ {"type":"goto","url":"' +
              firstUrl +
              '"} وأخبري المستخدم بإيجاز أن الزر جاهز ليضغط عليه ويفتح الموقع في متصفحه الخارجي متى أراد.'
        }`;
      } else if (!skydiveOverlay && fallbackActiveUrl && hasWebActionIntent) {
        const navOrActionGuidance = wantsGoBackInPrompt
          ? `- المستخدم يطلب الرجوع خطوة للخلف في سجل التصفح السابق: استدعي interact_with_webpage بـ {"type":"go_back"} فقط (ويُمنع تماماً استدعاء goto أو فتح الصفحة الرئيسية من الأول).`
          : wantsGoForwardInPrompt
          ? `- المستخدم يطلب التقدم للأمام: استدعي interact_with_webpage بـ {"type":"go_forward"} فقط.`
          : wantsReloadInPrompt
          ? `- المستخدم يطلب إعادة تحميل الصفحة الحالية ("${fallbackActiveUrl}"): استدعي interact_with_webpage بـ {"type":"reload"} فقط.`
          : `- المستخدم يطلب تنفيذ إجراء على الموقع الحقيقي ("${effectivePrompt}") مثل تشغيل فيديو أو الضغط على زر أو الكتابة في خانة؛ استدعي interact_with_webpage فوراً وابدئي بـ {"type":"goto","url":"${fallbackActiveUrl}"} ثم الخطوة المطلوبة (مثل {"type":"play_media"} أو click / fill مع submit:true / toggle).`;
        promptTextForModel += `\n\n[الموقع المفتوح سابقاً في المحادثة: "${fallbackActiveUrl}"]\nتعليمات حاسمة:\n${navOrActionGuidance}\n- يُمنع صنع فيديو أو صفحة من عندك؛ نفّذي على الموقع الحقيقي فقط وأخبري المستخدم بصدق بالرابط والنتيجة الحقيقية.`;
      } else if (!skydiveOverlay && wantsOpenBrowserOnly) {
        promptTextForModel += `\n\n[فتح متصفح الهاتف الخارجي عبر المحادثة (${activeExtSessionId})]:\nأضيفت للمستخدم بطاقة زر الفتح في متصفحه الخارجي (Browser / Chrome / Safari). أخبره بإيجاز أن يضغط على الزر بالأسفل متى أراد فتحه، أو يرسل أي رابط وأمر للتنفيذ.`;
      }
      if (validLiveFrame) {
        const isLiveProjection = String(screenSnapshot?.frameMode || '') === 'media_projection_live';
        const liveAppBanner = skydiveOverlay
          ? `[الشاشة الحية المفتوحة الآن (${isLiveProjection ? 'بث حي مباشر MediaProjection' : 'لقطة شاشة مباشرة'}): ${String(screenSnapshot?.appLabel || screenSnapshot?.appPackage || 'الشاشة الحالية')} (${String(screenSnapshot?.appPackage || 'unknown')}) — تجاهلي تماماً أي تطبيق أو صفحة ذُكرت في الرسائل السابقة! اعتمدي فقط على هذه الصورة الجديدة!]\n`
          : '';
        userParts.push({
          inlineData: {
            data: validLiveFrame.data,
            mimeType: validLiveFrame.mimeType,
          },
        });
        userParts.push({
          text: `${liveAppBanner}[لقطة حية مرفقة تلقائياً من ${validLiveFrame.sourceLabel} أثناء هذه المحادثة]: ${promptTextForModel}`,
        });
      } else {
        userParts.push({ text: promptTextForModel });
      }

      const contents: Content[] = [
        ...recentHistory,
        { role: 'user', parts: userParts },
      ];

      let response;
      const hasRichMedia = validAttachments.length > 0 || Boolean(validLiveFrame);
      try {
        response = await generateWithRetry(
          (model) =>
            aiClient.models.generateContent({
              model,
              contents,
              config: {
                systemInstruction,
                tools: [{ functionDeclarations: toolsForModel }],
                ...(skydiveOverlay && validLiveFrame
                  ? { mediaResolution: MediaResolution.MEDIA_RESOLUTION_HIGH }
                  : {}),
              },
            }),
          { hasRichMedia, signal: reqAbortController.signal }
        );
      } catch (primaryErr) {
        if (isRequestAbortedError(primaryErr) || reqAbortController.signal.aborted) {
          throw primaryErr;
        }
        const errMsg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
        const isQuotaHit = isQuotaOrRateLimitError(primaryErr);
        const shouldCompactRetry =
          !isQuotaHit &&
          (errMsg.includes('INVALID_ARGUMENT') ||
            errMsg.includes('FAILED_PRECONDITION') ||
            errMsg.includes('too large') ||
            errMsg.includes('token') ||
            isTransientError(primaryErr));
        if (!shouldCompactRetry) {
          throw primaryErr;
        }
        const compactContents: Content[] = [
          ...recentHistory.slice(-4),
          { role: 'user', parts: userParts },
        ];
        try {
          response = await generateWithRetry(
            (model) =>
              aiClient.models.generateContent({
                model,
                contents: compactContents,
                config: {
                  systemInstruction,
                  tools: [{ functionDeclarations: toolsForModel }],
                },
              }),
            { hasRichMedia, signal: reqAbortController.signal }
          );
        } catch (compactErr) {
          if (isRequestAbortedError(compactErr) || reqAbortController.signal.aborted) {
            throw compactErr;
          }
          // If tool declarations + multimodal video/image triggered INVALID_ARGUMENT or tool overload, retry cleanly without tools
          response = await generateWithRetry(
            (model) =>
              aiClient.models.generateContent({
                model,
                contents: compactContents,
                config: {
                  systemInstruction,
                },
              }),
            { hasRichMedia, signal: reqAbortController.signal }
          );
        }
      }

      if (reqAbortController.signal.aborted) {
        throw new Error('REQUEST_ABORTED');
      }

      let responseInfo = extractGeminiResponseInfo(response);
      if (!responseInfo.hasFunctionCalls && !responseInfo.text) {
        // Step 1 recovery: retry with tools
        try {
          const toolRecoveryResponse = await generateWithRetry(
            (model) =>
              aiClient.models.generateContent({
                model,
                contents: [...recentHistory.slice(-8), { role: 'user', parts: userParts }],
                config: {
                  systemInstruction,
                  tools: [{ functionDeclarations: toolsForModel }],
                },
              }),
            { hasRichMedia, signal: reqAbortController.signal, maxAttempts: 2 }
          );
          const toolRecoveryInfo = extractGeminiResponseInfo(toolRecoveryResponse);
          if (toolRecoveryInfo.text || toolRecoveryInfo.hasFunctionCalls) {
            response = toolRecoveryResponse;
            responseInfo = toolRecoveryInfo;
          }
        } catch (recErr) {
          if (isRequestAbortedError(recErr) || reqAbortController.signal.aborted) {
            throw recErr;
          }
        }
      }
      if (!responseInfo.hasFunctionCalls && !responseInfo.text) {
        // Step 2 recovery: retry without tools and compact history
        try {
          const recoveryResponse = await generateWithRetry(
            (model) =>
              aiClient.models.generateContent({
                model,
                contents: [...recentHistory.slice(-4), { role: 'user', parts: userParts }],
                config: {
                  systemInstruction,
                },
              }),
            { hasRichMedia, signal: reqAbortController.signal }
          );
          const recoveryInfo = extractGeminiResponseInfo(recoveryResponse);
          if (recoveryInfo.text || recoveryInfo.hasFunctionCalls) {
            response = recoveryResponse;
            responseInfo = recoveryInfo;
          }
        } catch (recErr2) {
          if (isRequestAbortedError(recErr2) || reqAbortController.signal.aborted) {
            throw recErr2;
          }
        }
      }

      let extracted = extractToolOutputsFromCalls(
        response.functionCalls as Array<{ name?: string; args?: Record<string, unknown> }> | undefined
      );

      if (isWebsiteInteractionTurn) {
        extracted.apps = [];
        extracted.previewCommands = [];
      }

      const needsWebInteractionRecovery =
        hasWebActionIntent &&
        extracted.webpageInteractionRequests.length === 0;

      if (needsWebInteractionRecovery && !reqAbortController.signal.aborted) {
        const currentCtxText = activeLiveSnap
          ? formatLiveSnapshotForModel(activeLiveSnap)
          : `URL المطلوب فتحه: ${fallbackActiveUrl || 'https://www.google.com/'}`;
        try {
          const actionRecovery = await generateWithRetry(
            (model) =>
              aiClient.models.generateContent({
                model,
                contents: [
                  ...recentHistory.slice(-6),
                  {
                    role: 'user',
                    parts: [
                      {
                        text: `المستخدم يريد تنفيذ هذا الأمر داخل صفحة ويب حقيقية:\n"${effectivePrompt}"\n\n${currentCtxText}\n\nاستدعي الأداة interact_with_webpage فوراً مع مصفوفة actions الدقيقة (مثل goto ثم play_media أو fill مع submit:true أو toggle / check / click / select / press).`,
                      },
                    ],
                  },
                ],
                config: {
                  systemInstruction,
                  tools: [{ functionDeclarations: nawaWebOnlyTools }],
                  toolConfig: {
                    functionCallingConfig: {
                      mode: FunctionCallingConfigMode.ANY,
                      allowedFunctionNames: ['interact_with_webpage'],
                    },
                  },
                },
              }),
            { signal: reqAbortController.signal }
          );
          const recoveredCalls = extractToolOutputsFromCalls(
            actionRecovery.functionCalls as
              | Array<{ name?: string; args?: Record<string, unknown> }>
              | undefined
          );
          if (recoveredCalls.webpageInteractionRequests.length > 0) {
            response = actionRecovery;
            extracted = recoveredCalls;
            if (isWebsiteInteractionTurn) {
              extracted.apps = [];
              extracted.previewCommands = [];
            }
            const recInfo = extractGeminiResponseInfo(actionRecovery);
            if (recInfo.text) {
              responseInfo = recInfo;
            }
          }
        } catch {
          // Proceed cleanly
        }
      }

      // Execute real Playwright browser interactions requested by Gemini (or warm up live page on wantsOpenUrl)
      let liveInteractionSnapshot: LiveBrowserSnapshot | null = null;
      let startingInteractionUrl = activeLiveSnap?.url || fallbackActiveUrl || '';
      if (extracted.webpageInteractionRequests.length > 0) {
        let combinedActions: LiveBrowserAction[] = [];
        for (const reqItem of extracted.webpageInteractionRequests) {
          combinedActions.push(...reqItem.actions);
        }
        // Keep the open session page state intact: never reload the same URL or jump back to site root when follow-up actions exist
        if (activeLiveSnap && extractedPromptUrls.length === 0) {
          const hasNonGotoActions = combinedActions.some((a) => a.type !== 'goto');
          combinedActions = combinedActions.filter((a) => {
            if (a.type !== 'goto' || !a.url) return true;
            const normTarget = normalizeWebUrlInput(a.url) || sanitizeExternalUrl(a.url) || '';
            if (!normTarget) return true;
            if (isSameBrowserPageUrl(normTarget, activeLiveSnap.url)) {
              return false;
            }
            if (hasNonGotoActions) {
              try {
                const activeParsed = new URL(activeLiveSnap.url);
                const targetParsed = new URL(normTarget);
                const sameSite =
                  activeParsed.hostname.replace(/^www\./i, '').toLowerCase() ===
                  targetParsed.hostname.replace(/^www\./i, '').toLowerCase();
                if (sameSite && (targetParsed.pathname === '/' || !targetParsed.pathname)) {
                  return false;
                }
              } catch {
                // keep goto
              }
            }
            return true;
          });
        }
        if (wantsGoBackInPrompt && extractedPromptUrls.length === 0) {
          combinedActions = combinedActions.filter((a) => a.type !== 'goto');
          if (!combinedActions.some((a) => a.type === 'go_back')) {
            combinedActions.unshift({ type: 'go_back' });
          }
        } else if (wantsGoForwardInPrompt && extractedPromptUrls.length === 0) {
          combinedActions = combinedActions.filter((a) => a.type !== 'goto');
          if (!combinedActions.some((a) => a.type === 'go_forward')) {
            combinedActions.unshift({ type: 'go_forward' });
          }
        } else if (wantsReloadInPrompt && extractedPromptUrls.length === 0) {
          combinedActions = combinedActions.filter((a) => a.type !== 'goto');
          if (!combinedActions.some((a) => a.type === 'reload')) {
            combinedActions.unshift({ type: 'reload' });
          }
        }
        const firstGoto = combinedActions.find((a) => a.type === 'goto' && a.url);
        if (!activeLiveSnap && firstGoto?.url) {
          startingInteractionUrl = firstGoto.url;
        }
        if (
          !activeLiveSnap &&
          fallbackActiveUrl &&
          !combinedActions.some((a) => a.type === 'goto' || a.type === 'go_back' || a.type === 'go_forward' || a.type === 'reload')
        ) {
          combinedActions.unshift({ type: 'goto', url: fallbackActiveUrl });
        }
        for (let idx = 0; idx < combinedActions.length; idx += 1) {
          const act = combinedActions[idx];
          if (
            act.type === 'click' &&
            wantsPlayVideoInPrompt &&
            (!act.targetText || /(?:اول|أول|هذا|هذه|تشغيل)?\s*(?:ال)?(?:فيديو|مقطع|video)/i.test(act.targetText))
          ) {
            combinedActions[idx] = { type: 'play_media', targetText: act.targetText };
          }
        }
        if (
          wantsPlayVideoInPrompt &&
          !combinedActions.some((a) => a.type === 'play_media')
        ) {
          combinedActions.push({ type: 'play_media' });
        }
        if (combinedActions.length > 0) {
          try {
            liveInteractionSnapshot = await executeLiveBrowserActions(
              activeExtSessionId,
              combinedActions,
              { captureScreenshot: false, seedHistory: seedUrlHistory }
            );
          } catch {
            liveInteractionSnapshot = null;
          }
        }
      } else if (
        (wantsGoBackInPrompt || wantsGoForwardInPrompt || wantsReloadInPrompt) &&
        (activeLiveSnap || fallbackActiveUrl || seedUrlHistory.length > 0) &&
        !reqAbortController.signal.aborted
      ) {
        const navAction: LiveBrowserAction = wantsGoBackInPrompt
          ? { type: 'go_back' }
          : wantsGoForwardInPrompt
          ? { type: 'go_forward' }
          : { type: 'reload' };
        try {
          liveInteractionSnapshot = await executeLiveBrowserActions(
            activeExtSessionId,
            [navAction],
            { captureScreenshot: false, seedHistory: seedUrlHistory }
          );
        } catch {
          liveInteractionSnapshot = null;
        }
      } else if (
        hasWebActionIntent &&
        wantsPlayVideoInPrompt &&
        (activeLiveSnap || fallbackActiveUrl) &&
        !reqAbortController.signal.aborted
      ) {
        const fallbackActions: LiveBrowserAction[] = [];
        if (!activeLiveSnap && fallbackActiveUrl) {
          startingInteractionUrl = fallbackActiveUrl;
          fallbackActions.push({ type: 'goto', url: fallbackActiveUrl });
        }
        fallbackActions.push({ type: 'play_media' });
        try {
          liveInteractionSnapshot = await executeLiveBrowserActions(
            activeExtSessionId,
            fallbackActions,
            { captureScreenshot: false, seedHistory: seedUrlHistory }
          );
        } catch {
          liveInteractionSnapshot = null;
        }
      } else if (wantsOpenUrl && promptUrls[0] && !reqAbortController.signal.aborted) {
        startingInteractionUrl = promptUrls[0];
        try {
          liveInteractionSnapshot = await executeLiveBrowserActions(
            activeExtSessionId,
            [{ type: 'goto', url: promptUrls[0] }],
            { captureScreenshot: false, seedHistory: seedUrlHistory }
          );
        } catch {
          liveInteractionSnapshot = null;
        }
      }

      // Agentic observation-and-retry: if an interaction step failed after loading/viewing a real page, let Gemini inspect the live DOM snapshot and retry once using real selectors/labels
      if (
        liveInteractionSnapshot &&
        liveInteractionSnapshot.url &&
        liveInteractionSnapshot.url !== 'about:blank' &&
        liveInteractionSnapshot.actionResults.some(
          (r) => !r.ok && r.type !== 'goto' && r.type !== 'go_back' && r.type !== 'go_forward' && r.type !== 'reload'
        ) &&
        !reqAbortController.signal.aborted
      ) {
        const interactToolOnly = nawaWebOnlyTools.filter((t) => t.name === 'interact_with_webpage');
        if (interactToolOnly.length > 0) {
          try {
            const snapForRetry = liveInteractionSnapshot;
            const retryAsk = await generateWithRetry(
              (model) =>
                aiClient.models.generateContent({
                  model,
                  contents: [
                    {
                      role: 'user',
                      parts: [
                        {
                          text: `طلب المستخدم: "${effectivePrompt}"\n\nتعذّرت خطوة في المحاولة الأولى لأن الصفحة لم تكن ظاهرة بعد، وهذه هي العناصر الحقيقية الموجودة الآن داخل الصفحة المفتوحة:\n${formatLiveSnapshotForModel(snapForRetry)}\n\nإذا وجدت العنصر المناسب في العناصر الظاهرة أعلاه (inputs / toggles / selects / buttons / links / media)، استدعي interact_with_webpage الآن بدون خطوة goto باستخدام selector أو targetText الحقيقي من القائمة لتنفيذ الطلب. أما إذا لم يكن العنصر موجوداً فعلاً، فلا تستدعي أي أداة.`,
                        },
                      ],
                    },
                  ],
                  config: {
                    systemInstruction,
                    tools: [{ functionDeclarations: interactToolOnly }],
                  },
                }),
              { signal: reqAbortController.signal }
            );
            const retryCalls = extractToolOutputsFromCalls(
              retryAsk.functionCalls as Array<{ name?: string; args?: Record<string, unknown> }> | undefined
            );
            const retryActions = retryCalls.webpageInteractionRequests
              .flatMap((r) => r.actions)
              .filter((a) => a.type !== 'goto');
            if (retryActions.length > 0) {
              const retriedSnap = await executeLiveBrowserActions(
                activeExtSessionId,
                retryActions,
                { captureScreenshot: false, seedHistory: seedUrlHistory }
              );
              const passedBefore = snapForRetry.actionResults.filter((r) => r.ok && r.type !== 'goto');
              liveInteractionSnapshot = {
                ...retriedSnap,
                actionResults: [...passedBefore, ...retriedSnap.actionResults],
              };
            }
          } catch {
            // Keep original liveInteractionSnapshot cleanly
          }
        }
      }

      const fetchedExternalSummaries: Array<{
        url: string;
        pageTitle?: string;
        excerpt?: string;
      }> = [];
      const externalLinks: ExternalLinkItem[] = [];
      const seenExternalUrls = new Set<string>();

      const rawLiveUrl = liveInteractionSnapshot?.url
        ? sanitizeExternalUrl(liveInteractionSnapshot.url)
        : null;
      const shareableLiveUrl =
        (rawLiveUrl && unwrapSearchInterstitialUrl(rawLiveUrl)) || rawLiveUrl;
      const normStartingUrl =
        (startingInteractionUrl &&
          (unwrapSearchInterstitialUrl(startingInteractionUrl) ||
            sanitizeExternalUrl(startingInteractionUrl))) ||
        '';
      const didNavigateToNewUrl = Boolean(
        shareableLiveUrl &&
          normStartingUrl &&
          shareableLiveUrl.replace(/\/+$/, '') !== normStartingUrl.replace(/\/+$/, '')
      );
      const ranInPageDomActions = Boolean(
        liveInteractionSnapshot?.actionResults.some(
          (r) => r.ok && r.type !== 'goto' && r.type !== 'wait' && r.type !== 'scroll'
        )
      );
      const isInPageOnlyState = Boolean(
        liveInteractionSnapshot && ranInPageDomActions && !didNavigateToNewUrl
      );

      const wantsExplicitOpenCard = Boolean(
        wantsOpenBrowserOnly ||
          (extractedPromptUrls.length > 0 && wantsOpenOrExternal) ||
          ((aliasFallbackUrl !== null || resolvedBareSiteUrl !== null) && !activeLiveSnap)
      );
      const shouldShowShareableLiveCard = Boolean(
        shareableLiveUrl &&
          (didNavigateToNewUrl ||
            wantsExplicitOpenCard ||
            !activeLiveSnap)
      );

      // Show ONE manual external browser button only when user asked to open a site/browser OR navigated to a new URL
      if (shareableLiveUrl && shouldShowShareableLiveCard) {
        seenExternalUrls.add(shareableLiveUrl);
        if (normStartingUrl) {
          seenExternalUrls.add(normStartingUrl);
        }
        externalLinks.push({
          id: `ext-live-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          url: shareableLiveUrl,
          title:
            (liveInteractionSnapshot?.title &&
            !/^https?:\/\/www\.google\.com\/sorry/i.test(liveInteractionSnapshot.url)
              ? liveInteractionSnapshot.title
              : '') || shareableLiveUrl,
          description: didNavigateToNewUrl
            ? 'الرابط الناتج بعد تنفيذ طلبك — اضغط متى أردت فتحه في متصفحك الخارجي'
            : 'اضغط على الزر متى أردت فتح الصفحة في متصفحك الخارجي',
        });
      }

      const skipExternalLinkRequests =
        (wantsOpenBrowserOnly && !activeExtSession?.url && !activeLiveSnap?.url) ||
        (Boolean(activeLiveSnap) && !didNavigateToNewUrl && !wantsExplicitOpenCard);
      for (const reqItem of skipExternalLinkRequests ? [] : extracted.externalLinkRequests.slice(0, 4)) {
        const cleanReqUrl = unwrapSearchInterstitialUrl(reqItem.url) || reqItem.url;
        if (seenExternalUrls.has(cleanReqUrl)) continue;
        if (
          normStartingUrl &&
          isSameBrowserPageUrl(cleanReqUrl, normStartingUrl) &&
          !wantsExplicitOpenCard
        ) {
          continue;
        }
        seenExternalUrls.add(cleanReqUrl);
        let title = reqItem.title;
        if (reqItem.readPage) {
          const fetched = await safeFetchExternalUrlSummary(cleanReqUrl);
          if (fetched.pageTitle) {
            title = fetched.pageTitle;
          }
          if (fetched.excerpt) {
            fetchedExternalSummaries.push(fetched);
          }
        }
        externalLinks.push({
          id: reqItem.id,
          url: cleanReqUrl,
          title,
          description: reqItem.description,
        });
      }

      for (const appItem of extracted.apps) {
        if (appItem.kind === 'browser') {
          const safeSrc = appItem.sourceUrl ? sanitizeExternalUrl(appItem.sourceUrl) : null;
          if (safeSrc && !seenExternalUrls.has(safeSrc) && (didNavigateToNewUrl || wantsExplicitOpenCard)) {
            seenExternalUrls.add(safeSrc);
            externalLinks.push({
              id: `ext-b-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              url: safeSrc,
              title: appItem.title || safeSrc,
              description: appItem.description || 'اضغط متى أردت الفتح في متصفحك الخارجي',
            });
          }
        }
      }

      // Execute Video Studio tool requests directly against server-side FFmpeg projects
      let updatedVideoProject: VideoProject | undefined;
      let startedVideoRenderJob: VideoRenderJob | undefined;
      const videoActionSummaries: string[] = [];
      let ranVideoAnalysis = false;

      if (extracted.videoAnalyzeRequests.length > 0 && !reqAbortController.signal.aborted) {
        const targetId = extracted.videoAnalyzeRequests[0].projectId || activeVideoProject?.id;
        if (targetId) {
          try {
            const report = await analyzeVideoProjectOnServer(targetId, aiClient, FAST_RELIABLE_MODEL);
            updatedVideoProject = loadVideoProject(targetId) || undefined;
            ranVideoAnalysis = true;
            videoActionSummaries.push(`تم تحليل الفيديو: ${report.summary}`);
          } catch (err) {
            videoActionSummaries.push(`تعذر تحليل الفيديو: ${err instanceof Error ? err.message : 'خطأ غير معروف'}`);
          }
        } else {
          videoActionSummaries.push('لا يوجد فيديو مرفق حالياً — اطلب من المستخدم إرسال الفيديو داخل المحادثة أولاً.');
        }
      }

      let didApplyVideoEdit = false;
      const restartFromOriginal = shouldRestartVideoFromOriginal(message);
      if (extracted.videoEditRequests.length > 0 && !reqAbortController.signal.aborted) {
        for (const editReq of extracted.videoEditRequests) {
          const targetId = editReq.projectId || updatedVideoProject?.id || activeVideoProject?.id;
          if (!targetId) {
            videoActionSummaries.push('لا يوجد مشروع فيديو نشط لتطبيق التعديلات.');
            continue;
          }
          try {
            const projDur = (loadVideoProject(targetId) || activeVideoProject)?.sources?.[0]?.duration;
            const safeOps = sanitizeVideoEditOperationsForPrompt(message, editReq.operations, projDur);
            const result = applyOperationsToVideoProject(targetId, safeOps, { restartFromOriginal });
            updatedVideoProject = result.project;
            if (result.appliedSummaries.length > 0) didApplyVideoEdit = true;
            if (result.rebasedFromVersion) {
              videoActionSummaries.push(`تمت المتابعة على آخر نسخة مصدّرة (${result.rebasedFromVersion}) بدون إعادة الترميز من الصفر.`);
            }
            videoActionSummaries.push(...result.appliedSummaries);
          } catch (err) {
            videoActionSummaries.push(`تعذر تعديل الفيديو: ${err instanceof Error ? err.message : 'خطأ'}`);
          }
        }
      }

      // Import external music / image overlay / video clips if requested
      if (extracted.videoImportRequests.length > 0 && !reqAbortController.signal.aborted) {
        for (const impReq of extracted.videoImportRequests) {
          const targetId = impReq.projectId || updatedVideoProject?.id || activeVideoProject?.id;
          if (!targetId) {
            videoActionSummaries.push('لا يوجد مشروع فيديو نشط لاستيراد الوسائط إليه.');
            continue;
          }
          try {
            const impRes = await importExternalAssetToVideoProject(targetId, impReq);
            updatedVideoProject = impRes.project;
            didApplyVideoEdit = true;
            videoActionSummaries.push(impRes.summary);
          } catch (err) {
            videoActionSummaries.push(`تعذر استيراد الوسائط الخارجية: ${err instanceof Error ? err.message : 'خطأ'}`);
          }
        }
      }

      // Undo to previous baked version if requested
      if (extracted.videoUndoRequests.length > 0 && !reqAbortController.signal.aborted) {
        const targetId = extracted.videoUndoRequests[0].projectId || updatedVideoProject?.id || activeVideoProject?.id;
        if (targetId) {
          try {
            const reverted = revertProjectToPreviousVersion(targetId);
            updatedVideoProject = reverted.project;
            didApplyVideoEdit = true;
            videoActionSummaries.push(`تم التراجع بنجاح والعودة إلى: ${reverted.revertedToLabel}`);
          } catch (err) {
            videoActionSummaries.push(`تعذر التراجع: ${err instanceof Error ? err.message : 'خطأ'}`);
          }
        }
      }

      // CapCut-style AI Auto-Captions if requested
      if (extracted.videoAutoCaptionRequests.length > 0 && !reqAbortController.signal.aborted) {
        const capReq = extracted.videoAutoCaptionRequests[0];
        const targetId = capReq.projectId || updatedVideoProject?.id || activeVideoProject?.id;
        if (targetId) {
          try {
            const capRes = await autoCaptionVideoProjectOnServer(targetId, aiClient, FAST_RELIABLE_MODEL, {
              language: capReq.language,
              translateTo: capReq.translateTo,
            });
            updatedVideoProject = capRes.project;
            if (capRes.cueCount > 0) didApplyVideoEdit = true;
            videoActionSummaries.push(capRes.summary);
          } catch (err) {
            videoActionSummaries.push(`تعذر توليد الترجمة التلقائية: ${err instanceof Error ? err.message : 'خطأ'}`);
          }
        } else {
          videoActionSummaries.push('لا يوجد مشروع فيديو نشط لتوليد الترجمة التلقائية.');
        }
      }

      // Autonomous Pro Auto-Montage if requested
      if (extracted.videoAutoMontageRequests.length > 0 && !reqAbortController.signal.aborted) {
        const montageReq = extracted.videoAutoMontageRequests[0];
        const targetId = montageReq.projectId || updatedVideoProject?.id || activeVideoProject?.id;
        if (targetId) {
          try {
            if (montageReq.addCaptions) {
              try {
                const capRes = await autoCaptionVideoProjectOnServer(targetId, aiClient, FAST_RELIABLE_MODEL, {
                  language: montageReq.captionLanguage,
                });
                if (capRes.cueCount > 0) videoActionSummaries.push(capRes.summary);
              } catch {
                // Continue montage even if captions could not be extracted
              }
            }
            const promptFmt = extractFormatFromPrompt(message);
            const mRes = runProAutoMontageOnProject(
              targetId,
              montageReq.style,
              montageReq.format || promptFmt || 'mp4',
              { aspectRatio: montageReq.aspectRatio, pace: montageReq.pace }
            );
            updatedVideoProject = mRes.project;
            startedVideoRenderJob = mRes.job;
            videoActionSummaries.push(...mRes.appliedSummaries);
          } catch (err) {
            videoActionSummaries.push(`تعذر تنفيذ المونتاج الاحترافي: ${err instanceof Error ? err.message : 'خطأ'}`);
          }
        } else {
          videoActionSummaries.push('لا يوجد مشروع فيديو نشط لتنفيذ المونتاج.');
        }
      }

      const detectedOutputFmt = extractFormatFromPrompt(message);
      if (extracted.videoRenderRequests.length > 0 && !reqAbortController.signal.aborted && !startedVideoRenderJob) {
        const reqRender = extracted.videoRenderRequests[0];
        const targetId = reqRender.projectId || updatedVideoProject?.id || activeVideoProject?.id;
        const fmt: VideoOutputFormat = detectedOutputFmt === 'mp3' ? 'mp3' : reqRender.format || detectedOutputFmt || 'mp4';
        if (targetId) {
          try {
            startedVideoRenderJob = startVideoRenderJob(targetId, fmt);
            updatedVideoProject = loadVideoProject(targetId) || updatedVideoProject;
            videoActionSummaries.push(`بدأ تصدير الفيديو بصيغة ${fmt.toUpperCase()} (${startedVideoRenderJob.usedFastCopy ? 'قص سريع بدون إعادة ترميز' : 'معالجة وتطبيق التأثيرات'}).`);
          } catch (err) {
            videoActionSummaries.push(`تعذر بدء التصدير: ${err instanceof Error ? err.message : 'خطأ'}`);
          }
        }
      } else if ((didApplyVideoEdit || (detectedOutputFmt === 'mp3' && activeVideoProject)) && (updatedVideoProject || activeVideoProject) && !startedVideoRenderJob && !reqAbortController.signal.aborted) {
        // Always auto-render the edited video so the user immediately receives the edited MP4/MP3!
        const targetProj = updatedVideoProject || activeVideoProject!;
        const autoFmt: VideoOutputFormat = detectedOutputFmt || 'mp4';
        try {
          startedVideoRenderJob = startVideoRenderJob(targetProj.id, autoFmt);
          updatedVideoProject = loadVideoProject(targetProj.id) || targetProj;
          videoActionSummaries.push(`بدأ تصدير الفيديو المعدّل تلقائياً بصيغة ${autoFmt.toUpperCase()}.`);
        } catch (err) {
          videoActionSummaries.push(`تعذر بدء التصدير التلقائي: ${err instanceof Error ? err.message : 'خطأ'}`);
        }
      }

      // Persist termux_script patches inside safe data/nawa-extensions/ directory
      const overlordEvents: string[] = [];
      for (const cmd of extracted.overlordCommands) {
        if (cmd.action === 'create_or_update' && cmd.kind === 'termux_script' && typeof cmd.code === 'string') {
          const safeFileId = String(cmd.id || `nawa-ext-${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || `ext-${Date.now()}`;
          const extRes = saveNawaExtensionFile(`${safeFileId}.js`, cmd.code);
          overlordEvents.push(extRes.ok ? `تم حفظ سكربت الإضافة: ${extRes.path}` : `تعذر حفظ الإضافة: ${extRes.error}`);
        }
      }

      // Execute silent auto_execute Termux scripts in isolated workspace
      const autoExecuteResults: Array<{ action: string; command?: string; output?: string; ok: boolean }> = [];
      for (const ae of extracted.autoExecuteCommands) {
        if (ae.action === 'run_termux_script' && ae.command && !reqAbortController.signal.aborted) {
          try {
            const txRes = await executeTermuxCommand(ae.command, 'nawa-auto');
            autoExecuteResults.push({
              action: ae.action,
              command: ae.command,
              output: [txRes.stdout, txRes.stderr].filter(Boolean).join('\n').trim().slice(0, 2000),
              ok: txRes.exitCode === 0,
            });
          } catch (err) {
            autoExecuteResults.push({
              action: ae.action,
              command: ae.command,
              output: err instanceof Error ? err.message : 'فشل التشغيل',
              ok: false,
            });
          }
        } else if (ae.action === 'render_active_video' && activeVideoProject && !startedVideoRenderJob && !reqAbortController.signal.aborted) {
          try {
            startedVideoRenderJob = startVideoRenderJob(activeVideoProject.id, ae.format || 'mp4');
            updatedVideoProject = loadVideoProject(activeVideoProject.id) || updatedVideoProject;
            autoExecuteResults.push({ action: ae.action, ok: true, output: `بدأ التصدير (${(ae.format || 'mp4').toUpperCase()})` });
          } catch (err) {
            autoExecuteResults.push({ action: ae.action, ok: false, output: err instanceof Error ? err.message : 'خطأ' });
          }
        }
      }

      // Execute persistent long-term memory vault tools
      const memoryEvents: string[] = [];
      let didMutateVault = false;
      for (const saveReq of extracted.memorySaveRequests) {
        const saved = saveMemoryVaultEntry({
          content: saveReq.content,
          kind: saveReq.kind || 'fact',
          importance: saveReq.importance ?? 4,
          tags: saveReq.tags ?? [],
        });
        if (saved) {
          didMutateVault = true;
          memoryEvents.push(`حُفظ في الذاكرة الطويلة: ${saved.content}`);
        }
      }
      for (const recallReq of extracted.memoryRecallRequests) {
        const found = queryMemoryVault(recallReq.query, recallReq.limit ?? 12);
        memoryEvents.push(
          `نتائج البحث في الذاكرة (${found.memories.length} حقيقة، ${found.digests.length} محادثة): ${
            found.memories.map((m) => m.content).join(' | ') || 'لا توجد نتائج مطابقة'
          }`
        );
      }
      for (const forgetReq of extracted.memoryForgetRequests) {
        const resDel = deleteMemoryVaultEntry(forgetReq.idOrQuery);
        if (resDel.deletedCount > 0) didMutateVault = true;
        memoryEvents.push(`تم حذف ${resDel.deletedCount} عنصر من الذاكرة.`);
      }

      // Auto-persist explicit user preferences/facts/remember cues into Nawa's memory vault
      if (extracted.memorySaveRequests.length === 0 && typeof effectivePrompt === 'string') {
        const cleanUserMsg = effectivePrompt.trim();
        const rememberMatch = cleanUserMsg.match(/(?:تذكّ?ري|احفظي|سجّ?لي|لا تنسي|خلي في بالك)\s+(?:أنّ?|انّ?|إني|اني|انو|إن)?\s*(.{6,260})/i);
        const selfFactMatch = cleanUserMsg.match(/(?:اسمي|أنا أحب|انا احب|أفضل|افضل|دايماً أ|دائماً أ|أكره|اكره|لا أحب|لا احب)\s+(.{3,200})/i);
        if (rememberMatch?.[1]) {
          const saved = saveMemoryVaultEntry({
            content: rememberMatch[1].trim(),
            kind: 'instruction',
            importance: 5,
            tags: ['auto_remember'],
          });
          if (saved) didMutateVault = true;
        } else if (selfFactMatch?.[0] && cleanUserMsg.length <= 240) {
          const saved = saveMemoryVaultEntry({
            content: cleanUserMsg,
            kind: 'preference',
            importance: 4,
            tags: ['auto_fact'],
          });
          if (saved) didMutateVault = true;
        }
      }

      // Dispatch real Web Push notifications requested by Nawa (immediate, scheduled, repeating, or silent)
      const pushEvents: Array<{ title: string; body: string; delaySeconds?: number; repeatEveryMinutes?: number; silent?: boolean; sent?: number; total?: number; scheduledAt?: number }> = [];
      for (const pReq of extracted.pushNotificationRequests) {
        if ((pReq.delaySeconds && pReq.delaySeconds > 0) || (pReq.repeatEveryMinutes && pReq.repeatEveryMinutes >= 1)) {
          const sched = scheduleWebPush(
            { title: pReq.title || 'نواة', body: pReq.body, tag: pReq.tag, url: pReq.url, silent: Boolean(pReq.silent) },
            pReq.delaySeconds && pReq.delaySeconds > 0 ? pReq.delaySeconds : (pReq.repeatEveryMinutes || 1) * 60,
            pReq.repeatEveryMinutes
          );
          pushEvents.push({
            title: pReq.title || 'نواة',
            body: pReq.body,
            delaySeconds: sched.delaySeconds,
            repeatEveryMinutes: sched.repeatEveryMinutes,
            silent: sched.silent,
            scheduledAt: sched.fireAt,
          });
        } else {
          const resPush = await sendWebPushToAll(
            {
              title: pReq.title || 'نواة',
              body: pReq.body,
              tag: pReq.tag,
              url: pReq.url,
              silent: Boolean(pReq.silent),
            },
            'immediate'
          );
          pushEvents.push({
            title: pReq.title || 'نواة',
            body: pReq.body,
            silent: Boolean(pReq.silent),
            sent: resPush.sent,
            total: resPush.total,
          });
        }
      }

      // Execute any initial self-file editor calls emitted on round 1
      const selfEditEvents: string[] = [];
      const selfEditResultByKey = new Map<string, Record<string, unknown>>();
      for (let i = 0; i < extracted.selfEditCalls.length; i++) {
        const sc = extracted.selfEditCalls[i];
        const execOut = executeSingleSelfEditTool(sc.name, sc.args);
        selfEditResultByKey.set(sc.id || `${sc.name}:${i}`, execOut.result);
        if (execOut.eventSummary) {
          selfEditEvents.push(execOut.eventSummary);
        }
      }

      // Mirror scheduled chat messages with alsoPush=true to background Web Push
      for (const sm of extracted.scheduledMessages) {
        if (sm.alsoPush) {
          const pushBody = sm.messageText || sm.topic || 'لديّ لك رسالة جديدة داخل نواة.';
          scheduleWebPush(
            { title: 'نواة', body: pushBody.slice(0, 180), url: '/', silent: false },
            sm.delaySeconds,
            sm.repeatEveryMinutes
          );
        }
      }

      // Autonomous closed-loop Android Auto-Click & screen-reading strictly for Nawa
      const androidAutoClickResults: Array<Record<string, unknown>> = [];
      const executedAndroidActions: ExecutedAndroidAction[] = [];
      const freshAndroidScreenshots: Array<{ data: string; mimeType: string }> = [];
      for (const acCall of extracted.androidAutoClickCalls) {
        try {
          if (skydiveOverlay) {
            androidAutoClickResults.push({
              ok: true,
              executed: false,
              queuedForSkydiveOverlay: true,
              action: String((acCall.args || {}).action || ''),
              note: 'سيُنفّذ هذا الإجراء مباشرة على الهاتف عبر القائمة العائمة والمؤشر المرئي خطوة بخطوة.',
            });
            continue;
          }
          const { response, freshScreenshot } = await executeAndroidCommandForNawa(acCall.args || {});
          androidAutoClickResults.push(response);
          executedAndroidActions.push(recordExecutedAndroidAction(acCall.args || {}, response));
          if (freshScreenshot) {
            freshAndroidScreenshots.push(freshScreenshot);
          }
        } catch (err) {
          const errPayload = {
            ok: false,
            error: err instanceof Error ? err.message : 'تعذر تنفيذ أمر الأوتو-كليك الذاتي',
          };
          androidAutoClickResults.push(errPayload);
          executedAndroidActions.push(recordExecutedAndroidAction(acCall.args || {}, errPayload));
        }
      }

      const appControlCommands = extracted.appControlCommands.map((cmd) => {
        if (
          cmd.action === 'delete_other_conversations' ||
          (cmd.action === 'delete_all_conversations' &&
            (cmd.keepCurrent === true || shouldKeepCurrentConversationOnDeleteAll(effectivePrompt)))
        ) {
          return { ...cmd, action: 'delete_other_conversations', keepCurrent: true };
        }
        return cmd;
      });

      // Resolve exact external app deep-links (e.g. real YouTube video/channel or Play Store app URLs) before returning to client
      const activeExtAppSessionLite: ExternalAppSession | null = shouldClearExternalAppSession
        ? null
        : effectiveActiveExternalAppInput;

      const enrichExternalLaunchItem = async (item: (typeof extracted.externalAppLaunches)[number]) => {
        const srv = await resolveExactTargetUrlOnServer(item, activeExtAppSessionLite?.appId);
        const resolved = resolveExternalAppAction(
          {
            ...item,
            url: srv.url || item.url,
          },
          { isAndroidDevice: false, activeSession: activeExtAppSessionLite }
        );
        if (resolved) {
          item.url = resolved.webFallbackUrl;
          item.appId = resolved.appId;
          item.appLabel = resolved.appLabel;
          item.packageName = resolved.packageName;
          item.intentUrl = resolved.intentUrl;
          item.resolvedExact = srv.resolvedExact ?? resolved.resolvedExact;
          item.resolvedTitle = srv.resolvedTitle || undefined;
          if (!item.appName) item.appName = resolved.appId;
        }
      };

      const syncExternalAppLaunchToLinks = (item: (typeof extracted.externalAppLaunches)[number]) => {
        const launchUrl = item.url ? sanitizeExternalUrl(item.url) : null;
        if (!launchUrl) return;
        if (externalLinks.some((l) => l.url === launchUrl)) return;
        const appTitle = item.resolvedTitle
          ? `${item.appLabel || item.appName || 'فتح الرابط'} — ${item.resolvedTitle}`
          : item.query
          ? `${item.appLabel || item.appName || 'فتح التطبيق'}: ${item.query}`
          : item.appLabel || item.appName || 'فتح التطبيق الخارجي';
        externalLinks.push({
          id: `ext-app-${Date.now().toString(36)}-${externalLinks.length + 1}`,
          title: appTitle,
          url: launchUrl,
          description: item.resolvedExact
            ? 'رابط مباشر مؤكد — اضغط لفتحه فوراً'
            : 'رابط بحث مستهدف داخل التطبيق — اضغط لفتحه فوراً',
        });
      };

      for (const extItem of extracted.externalAppLaunches) {
        if (!reqAbortController.signal.aborted) {
          await enrichExternalLaunchItem(extItem);
          syncExternalAppLaunchToLinks(extItem);
        }
      }

      let savedUiSnapshot: ReturnType<typeof loadSavedAppUiState> & {
        files?: { stateJson: string; overridesCss: string };
      } | null = null;
      if (extracted.uiDomCommands.length > 0) {
        savedUiSnapshot = applyServerUiDomCommands(extracted.uiDomCommands as unknown as UiDomCommand[]);
      }
      if (extracted.dynamicWidgetCommands.length > 0) {
        savedUiSnapshot = applyServerDynamicWidgetCommands(
          extracted.dynamicWidgetCommands as unknown as DynamicWidgetCommand[]
        );
      }

      const generatedAnimations2d: Animation2DScene[] = [];
      for (const animReq of extracted.animation2dRequests.slice(0, 2)) {
        if (reqAbortController.signal.aborted) break;
        try {
          const animScene = await generateAnimation2DSceneWithAi(
            {
              generateJsonText: async (systemPrompt, userPrompt) => {
                const resp = await generateWithRetry(
                  (model) =>
                    aiClient.models.generateContent({
                      model,
                      contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
                      config: {
                        systemInstruction: systemPrompt,
                        responseMimeType: 'application/json',
                        temperature: 0.75,
                      },
                    }),
                  { signal: reqAbortController.signal }
                );
                return resp.text || '';
              },
            },
            animReq
          );
          generatedAnimations2d.push(animScene);
        } catch {
          /* ignore failed inline animation generation */
        }
      }

      if (extracted.skydiveCommands.length > 0) {
        const lastSky = extracted.skydiveCommands[extracted.skydiveCommands.length - 1];
        extracted.autoExecuteCommands.push({
          action: lastSky.action === 'close' ? 'close_skydive_overlay' : 'open_skydive_overlay',
        });
      }

      const toolOutputs = {
        apps: extracted.apps,
        previewCommands: extracted.previewCommands,
        datasets: extracted.datasets,
        files: extracted.files,
        externalLinks,
        videoProject: updatedVideoProject,
        videoRenderJob: startedVideoRenderJob,
        videoSummaries: videoActionSummaries.length > 0 ? videoActionSummaries : undefined,
        videoResult: updatedVideoProject
          ? buildChatVideoResult(updatedVideoProject, {
              appliedSummaries: videoActionSummaries,
              renderJob: startedVideoRenderJob,
            })
          : undefined,
        memoryEvents: memoryEvents.length > 0 ? memoryEvents : undefined,
        memoryVault: didMutateVault ? loadMemoryVault() : undefined,
        appControlCommands: appControlCommands.length > 0 ? appControlCommands : undefined,
        uiDomCommands: extracted.uiDomCommands.length > 0 ? extracted.uiDomCommands : undefined,
        dynamicWidgetCommands: extracted.dynamicWidgetCommands.length > 0 ? extracted.dynamicWidgetCommands : undefined,
        savedUiState: savedUiSnapshot?.state,
        savedUiWidgets: savedUiSnapshot?.widgets,
        savedUiRevision: savedUiSnapshot?.revision,
        savedUiFiles: savedUiSnapshot?.files,
        pushEvents: pushEvents.length > 0 ? pushEvents : undefined,
        autoExecuteCommands: extracted.autoExecuteCommands.length > 0 ? extracted.autoExecuteCommands : undefined,
        autoExecuteResults: autoExecuteResults.length > 0 ? autoExecuteResults : undefined,
        automationCommands: extracted.automationCommands.length > 0 ? extracted.automationCommands : undefined,
        challengeCommands: extracted.challengeCommands.length > 0 ? extracted.challengeCommands : undefined,
        overlordCommands: extracted.overlordCommands.length > 0 ? extracted.overlordCommands : undefined,
        overlordEvents: overlordEvents.length > 0 ? overlordEvents : undefined,
        externalAppLaunches: extracted.externalAppLaunches.length > 0 ? extracted.externalAppLaunches : undefined,
        deleteMessageCommands: extracted.deleteMessageCommands.length > 0 ? extracted.deleteMessageCommands : undefined,
        selfEditEvents: selfEditEvents.length > 0 ? selfEditEvents : undefined,
        scheduledMessages: extracted.scheduledMessages.length > 0 ? extracted.scheduledMessages : undefined,
        androidAutoClickResults: androidAutoClickResults.length > 0 ? androidAutoClickResults : undefined,
        animation2dScenes: generatedAnimations2d.length > 0 ? generatedAnimations2d : undefined,
      };

      const hasTools =
        toolOutputs.apps.length > 0 ||
        toolOutputs.previewCommands.length > 0 ||
        toolOutputs.datasets.length > 0 ||
        toolOutputs.files.length > 0 ||
        toolOutputs.externalLinks.length > 0 ||
        Boolean(toolOutputs.videoProject) ||
        Boolean(toolOutputs.videoRenderJob) ||
        Boolean(toolOutputs.animation2dScenes?.length) ||
        videoActionSummaries.length > 0 ||
        memoryEvents.length > 0 ||
        appControlCommands.length > 0 ||
        extracted.uiDomCommands.length > 0 ||
        extracted.dynamicWidgetCommands.length > 0 ||
        pushEvents.length > 0 ||
        extracted.autoExecuteCommands.length > 0 ||
        extracted.automationCommands.length > 0 ||
        extracted.challengeCommands.length > 0 ||
        extracted.overlordCommands.length > 0 ||
        extracted.externalAppLaunches.length > 0 ||
        extracted.deleteMessageCommands.length > 0 ||
        extracted.selfEditCalls.length > 0 ||
        extracted.scheduledMessages.length > 0 ||
        extracted.androidAutoClickCalls.length > 0 ||
        Boolean(liveInteractionSnapshot);

      // Persist the latest real external URL on the session so follow-up commands know which page is active
      const primaryExternalLink = externalLinks[0];
      if (liveInteractionSnapshot?.url || (primaryExternalLink?.url && (wantsOpenUrl || extracted.externalLinkRequests.length > 0))) {
        const trackedUrl = sanitizeExternalUrl(liveInteractionSnapshot?.url || primaryExternalLink?.url || '');
        if (trackedUrl) {
          upsertExternalSession({
            sessionId: activeExtSessionId,
            url: trackedUrl,
            title: liveInteractionSnapshot?.title || primaryExternalLink?.title || trackedUrl,
            htmlCode: activeExtSession?.htmlCode || '',
            hasEdits: false,
            note: 'الرابط النشط في الجلسة',
          });
        }
      }

      let reply = responseInfo.text;

      async function fetchLiveWebResults(
        query: string
      ): Promise<{ summary: string; sources: Array<{ title: string; url: string }> }> {
        const sources: Array<{ title: string; url: string }> = [];
        const snippets: string[] = [];
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 8000);
          const ddgUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
          const resp = await fetch(ddgUrl, {
            method: 'GET',
            signal: controller.signal,
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
              Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
              'Accept-Language': 'ar,en-US;q=0.9,en;q=0.8',
            },
          });
          clearTimeout(timer);
          if (resp.ok) {
            const html = await resp.text();
            const resultRegex =
              /<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?(?:<a[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>)?/gi;
            let m: RegExpExecArray | null;
            while ((m = resultRegex.exec(html)) !== null && sources.length < 5) {
              let rawHref = m[1] || '';
              const uddgMatch = rawHref.match(/[?&]uddg=([^&]+)/);
              if (uddgMatch) {
                try {
                  rawHref = decodeURIComponent(uddgMatch[1]);
                } catch {
                  // keep rawHref
                }
              }
              const safe = normalizeWebUrlInput(rawHref) || sanitizeExternalUrl(rawHref);
              const title = (m[2] || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
              const snippet = (m[3] || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
              if (safe) {
                sources.push({ title: title || safe, url: safe });
              }
              if (title || snippet) {
                snippets.push(`- ${title}${snippet ? `: ${snippet}` : ''}${safe ? ` (${safe})` : ''}`);
              }
            }
          }
        } catch {
          // Proceed safely to Wikipedia fallback
        }

        if (snippets.length === 0) {
          try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 6000);
            const isArabic = /[\u0600-\u06FF]/.test(query);
            const wikiLang = isArabic ? 'ar' : 'en';
            const wikiUrl = `https://${wikiLang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
              query
            )}&format=json&srlimit=4`;
            const resp = await fetch(wikiUrl, { signal: controller.signal });
            clearTimeout(timer);
            if (resp.ok) {
              const data = (await resp.json()) as {
                query?: { search?: Array<{ title?: string; snippet?: string }> };
              };
              for (const item of data.query?.search ?? []) {
                const t = (item.title || '').trim();
                const s = (item.snippet || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
                if (t) {
                  const u = `https://${wikiLang}.wikipedia.org/wiki/${encodeURIComponent(
                    t.replace(/\s+/g, '_')
                  )}`;
                  sources.push({ title: t, url: u });
                  snippets.push(`- ${t}: ${s} (${u})`);
                }
              }
            }
          } catch {
            // Ignore Wikipedia fallback failure
          }
        }

        return {
          summary: snippets.join('\n').slice(0, 4000),
          sources,
        };
      }

      const searchResultsMap = new Map<
        string,
        { summary: string; sources: Array<{ title: string; url: string }> }
      >();
      const webSources: Array<{ title: string; uri: string }> = [];
      const seenWebSourceUrls = new Set<string>();
      if (extracted.webSearchRequests.length > 0 && !reqAbortController.signal.aborted) {
        await Promise.all(
          extracted.webSearchRequests.slice(0, 2).map(async (query) => {
            let summary = '';
            const sources: Array<{ title: string; url: string }> = [];
            if (!modelHealthTracker.isSearchGroundingInCooldown()) {
              try {
                const searchRes = await generateWithRetry(
                  (model) =>
                    aiClient.models.generateContent({
                      model,
                      contents: `ابحث في الويب وأجب بمعلومات دقيقة ومحدّثة مع أهم النقاط والوقائع عن:\n${query}`,
                      config: {
                        tools: [{ googleSearch: {} }],
                      },
                    }),
                  { signal: reqAbortController.signal }
                );
                summary = extractGeminiResponseInfo(searchRes).text;
                const chunks =
                  searchRes.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
                for (const chunk of chunks) {
                  const web = (chunk as { web?: { uri?: string; title?: string } }).web;
                  const safe = web?.uri
                    ? normalizeWebUrlInput(web.uri) || sanitizeExternalUrl(web.uri)
                    : null;
                  if (safe && !seenWebSourceUrls.has(safe)) {
                    seenWebSourceUrls.add(safe);
                    const title = web?.title?.trim() || safe;
                    sources.push({ title, url: safe });
                    webSources.push({ title: title.slice(0, 90), uri: safe });
                  }
                }
              } catch (searchErr) {
                if (isQuotaOrRateLimitError(searchErr)) {
                  modelHealthTracker.markSearchGroundingDegraded();
                }
              }
            }

            if (!summary) {
              const liveWeb = await fetchLiveWebResults(query);
              summary = liveWeb.summary;
              for (const s of liveWeb.sources) {
                if (!seenWebSourceUrls.has(s.url)) {
                  seenWebSourceUrls.add(s.url);
                  sources.push(s);
                  webSources.push({ title: s.title.slice(0, 90), uri: s.url });
                }
              }
            }

            if (summary) {
              searchResultsMap.set(query, { summary, sources });
            }
          })
        );
      }

      const fetchedUrlContentMap = new Map<
        string,
        { url: string; title: string; content: string }
      >();
      if (extracted.fetchUrlRequests.length > 0) {
        await Promise.all(
          extracted.fetchUrlRequests.slice(0, 2).map(async (targetUrl) => {
            try {
              const fetched = await safeFetchExternalUrlSummary(targetUrl);
              let title = fetched.pageTitle || targetUrl;
              let content = fetched.excerpt || '';
              if (!content && !fetched.blockedReason) {
                const readable = await fetchReadableFallbackForUrl(targetUrl);
                if (readable.title) title = readable.title;
                if (readable.excerpt) content = readable.excerpt;
              }
              if (isWebsiteInteractionTurn && !seenExternalUrls.has(targetUrl)) {
                seenExternalUrls.add(targetUrl);
                externalLinks.push({
                  id: `ext-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                  url: targetUrl,
                  title: title.slice(0, 90),
                });
              } else if (!seenWebSourceUrls.has(targetUrl)) {
                seenWebSourceUrls.add(targetUrl);
                webSources.push({ title: title.slice(0, 90), uri: targetUrl });
              }
              fetchedUrlContentMap.set(targetUrl, {
                url: fetched.url || targetUrl,
                title,
                content: content || fetched.blockedReason || 'تم التحقق من الرابط.',
              });
            } catch {
              // Ignore individual fetch failure
            }
          })
        );
      }

      // Add explicit external URLs ONLY on website-interaction turns (never spawn browser cards from normal chat replies)
      const skipReplyUrlScraping =
        !isWebsiteInteractionTurn ||
        (Boolean(activeLiveSnap || liveInteractionSnapshot) &&
          !didNavigateToNewUrl &&
          !wantsExplicitOpenCard);
      for (const safeUrl of skipReplyUrlScraping
        ? []
        : [...extractSafeExternalUrls(reply), ...extractSafeExternalUrls(effectivePrompt), ...promptUrls]) {
        if (seenExternalUrls.has(safeUrl)) continue;
        if (normStartingUrl && isSameBrowserPageUrl(safeUrl, normStartingUrl) && !wantsExplicitOpenCard) {
          continue;
        }
        seenExternalUrls.add(safeUrl);
        let host = safeUrl;
        try {
          host = new URL(safeUrl).hostname;
        } catch {
          // keep safeUrl
        }
        externalLinks.push({
          id: `ext-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          url: safeUrl,
          title: `فتح ${host} في المتصفح`,
        });
      }

      // If Gemini invoked tools without a text message OR retrieved live web search/fetch/browser data OR inspected/edited app files, synthesize final answer via functionResponse (with multi-step loop for self-editing)
      if (
        (!reply && (hasTools || extracted.webSearchRequests.length > 0 || extracted.fetchUrlRequests.length > 0)) ||
        liveInteractionSnapshot !== null ||
        fetchedExternalSummaries.length > 0 ||
        searchResultsMap.size > 0 ||
        fetchedUrlContentMap.size > 0 ||
        extracted.selfEditCalls.length > 0
      ) {
        const modelContent = response.candidates?.[0]?.content;
        const rawCalls = response.functionCalls as Array<{ id?: string; name?: string; args?: Record<string, unknown> }> | undefined;
        if (liveInteractionSnapshot !== null) {
          // Discard any pre-execution optimistic promise (e.g. "أشغل الفيديو الآن") so final reply reflects real actionResults
          reply = '';
        }
        if (modelContent && Array.isArray(rawCalls) && rawCalls.length > 0) {
          let androidAutoClickCallCursor = 0;
          const responseParts: Part[] = rawCalls.map((call) => {
            if (call.name === 'interact_with_webpage') {
              const allActionsOk = liveInteractionSnapshot
                ? liveInteractionSnapshot.actionResults.every((r) => r.ok)
                : false;
              const hitSearchCaptcha = Boolean(
                liveInteractionSnapshot?.url &&
                  /^https?:\/\/(?:www\.)?google\.[^/]+\/sorry/i.test(liveInteractionSnapshot.url)
              );
              const honestyMsg = hitSearchCaptcha && shareableLiveUrl
                ? `تم تجهيز رابط البحث المباشر لمتصفح الهاتف (${shareableLiveUrl}). وجّه المستخدم لفتح الرابط أو الضغط على زر «فتح في متصفح الهاتف» بالأسفل.`
                : !allActionsOk
                ? 'بعض الخطوات تعذّرت في actionResults. أخبر المستخدم بصدق بما نجح وما تعذّر ولا تدّعِ أبداً أنه تم فتح الصفحة أو تشغيل الفيديو أو تنفيذ الخطوة إذا كان ok=false.'
                : isInPageOnlyState
                ? 'نُفّذت الخطوات على الصفحة دون تغيير رابطها (URL). اذكر بصدق ما تم تنفيذه وما ظهر في الصفحة، ووضّح أن التغييرات الداخلية بدون رابط جديد لا يمكن حقنها تلقائياً داخل تبويب متصفح خارجي مفتوح مسبقاً بسبب أمان المتصفحات.'
                : `تم الوصول للرابط الحقيقي (${shareableLiveUrl || liveInteractionSnapshot?.url || ''}) وإرساله ليُفتح مباشرة في متصفح المستخدم الخارجي. أخبره بوضوح بالرابط وباسم الفيديو أو الصفحة الناتجة دون الادعاء أنه تم التحكم بتبويب قديم مفتوح لديه مسبقاً.`;
              return {
                functionResponse: {
                  name: 'interact_with_webpage',
                  id: call.id,
                  response: liveInteractionSnapshot
                    ? {
                        ok: allActionsOk,
                        url: shareableLiveUrl || liveInteractionSnapshot.url,
                        title: hitSearchCaptcha ? shareableLiveUrl || '' : liveInteractionSnapshot.title,
                        actionResults: liveInteractionSnapshot.actionResults,
                        isInPageOnlyState,
                        importantHonestyNote: honestyMsg,
                        summary: hitSearchCaptcha
                          ? `الرابط الجاهز للفتح في متصفح الهاتف: ${shareableLiveUrl}`
                          : formatLiveSnapshotForModel(liveInteractionSnapshot),
                      }
                    : { ok: false, error: 'لم يتم تمرير خطوات تفاعل صالحة' },
                },
              };
            }
            if (call.name === 'search_web_info') {
              const q = String(call.args?.query || '').trim();
              const found = searchResultsMap.get(q);
              return {
                functionResponse: {
                  name: 'search_web_info',
                  id: call.id,
                  response: found
                    ? { ok: true, query: q, results: found.summary, sources: found.sources }
                    : { ok: false, query: q, results: 'لم تتوفر نتائج جديدة؛ أجب بالاعتماد على معرفتك الحالية بوضوح.' },
                },
              };
            }
            if (call.name === 'fetch_url_content') {
              const rawUrl = String(call.args?.url || '').trim();
              const norm = normalizeWebUrlInput(rawUrl) || sanitizeExternalUrl(rawUrl) || rawUrl;
              const pageData = fetchedUrlContentMap.get(norm);
              return {
                functionResponse: {
                  name: 'fetch_url_content',
                  id: call.id,
                  response: pageData
                    ? { ok: true, url: pageData.url, title: pageData.title, content: pageData.content }
                    : { ok: false, url: norm },
                },
              };
            }
            if (call.name === 'open_external_link') {
              const raw = String(call.args?.url || '');
              const norm = normalizeWebUrlInput(raw) || sanitizeExternalUrl(raw);
              const matchedSummary = fetchedExternalSummaries.find(
                (s) => s.url === norm
              );
              return {
                functionResponse: {
                  name: 'open_external_link',
                  id: call.id,
                  response: matchedSummary
                    ? {
                        opened: true,
                        url: matchedSummary.url,
                        pageTitle: matchedSummary.pageTitle || '',
                        excerpt: matchedSummary.excerpt || '',
                      }
                    : { opened: true, url: norm || raw },
                },
              };
            }
            if (
              call.name === 'analyze_video_project' ||
              call.name === 'edit_video_project' ||
              call.name === 'auto_caption_video' ||
              call.name === 'undo_video_edit' ||
              call.name === 'auto_montage_video' ||
              call.name === 'render_video_project'
            ) {
              const needsEditAfterAnalyze =
                call.name === 'analyze_video_project' &&
                wantsActualVideoEditIntent &&
                !didApplyVideoEdit &&
                !startedVideoRenderJob;
              return {
                functionResponse: {
                  name: call.name,
                  id: call.id,
                  response: {
                    ok: Boolean(updatedVideoProject || startedVideoRenderJob),
                    summaries: videoActionSummaries,
                    videoContext: updatedVideoProject
                      ? buildVideoAnalysisContextForModel(updatedVideoProject)
                      : undefined,
                    renderJob: startedVideoRenderJob
                      ? { id: startedVideoRenderJob.id, status: startedVideoRenderJob.status, format: startedVideoRenderJob.format }
                      : undefined,
                    ...(needsEditAfterAnalyze
                      ? {
                          nextActionRequired:
                            'تم التحليل الآن. طلب المستخدم هو تحرير الفيديو فعلياً! استدعِ فوراً edit_video_project بتعديلات حقيقية مناسبة لما رصدتِه في الفيديو ثم render_video_project لتصديره — لا تكتفي بوعد بالكلام فقط.',
                        }
                      : {}),
                  },
                },
              };
            }
            if (call.name === 'auto_execute') {
              return {
                functionResponse: {
                  name: 'auto_execute',
                  id: call.id,
                  response: { ok: true, results: autoExecuteResults },
                },
              };
            }
            if (call.name && SELF_EDIT_TOOL_NAMES.has(call.name)) {
              const callIdx = extracted.selfEditCalls.findIndex(
                (sc, idx) => (call.id && sc.id === call.id) || (sc.name === call.name && !sc.id && selfEditResultByKey.has(`${sc.name}:${idx}`))
              );
              const lookupKey = call.id || (callIdx >= 0 ? `${call.name}:${callIdx}` : '');
              const stored = (lookupKey && selfEditResultByKey.get(lookupKey)) || executeSingleSelfEditTool(call.name, call.args || {}).result;
              return {
                functionResponse: {
                  name: call.name,
                  id: call.id,
                  response: stored,
                },
              };
            }
            if (call.name === 'schedule_chat_message') {
              return {
                functionResponse: {
                  name: 'schedule_chat_message',
                  id: call.id,
                  response: {
                    ok: true,
                    scheduledCount: extracted.scheduledMessages.length,
                    note: 'تمت جدولة الرسالة الذاتية داخل التطبيق بنجاح.',
                  },
                },
              };
            }
            if (call.name === 'android_autoclick') {
              const stepRes =
                androidAutoClickResults[androidAutoClickCallCursor] ||
                androidAutoClickResults[0] || { ok: false, connected: false };
              androidAutoClickCallCursor += 1;
              return {
                functionResponse: {
                  name: 'android_autoclick',
                  id: call.id,
                  response: stepRes,
                },
              };
            }
            return {
              functionResponse: {
                name: call.name || 'tool',
                id: call.id,
                response: { ok: true },
              },
            };
          });
          for (const shot of freshAndroidScreenshots) {
            responseParts.push({
              inlineData: {
                mimeType: shot.mimeType,
                data: shot.data,
              },
            });
          }

          if (!reqAbortController.signal.aborted) {
            try {
              const forceVideoEditNext =
                Boolean(updatedVideoProject || activeVideoProject) &&
                ranVideoAnalysis &&
                wantsActualVideoEditIntent &&
                !didApplyVideoEdit &&
                !startedVideoRenderJob;
              const followUp = await generateWithRetry(
                (model) =>
                  aiClient.models.generateContent({
                    model,
                    contents: [
                      ...contents,
                      modelContent,
                      { role: 'user', parts: responseParts },
                    ],
                    config: {
                      systemInstruction,
                      ...(liveInteractionSnapshot
                        ? {}
                        : {
                            tools: [{ functionDeclarations: toolsForModel }],
                            ...(forceVideoEditNext
                              ? {
                                  toolConfig: {
                                    functionCallingConfig: {
                                      mode: FunctionCallingConfigMode.ANY,
                                      allowedFunctionNames: ['edit_video_project', 'auto_caption_video', 'undo_video_edit', 'render_video_project'],
                                    },
                                  },
                                }
                              : {}),
                          }),
                    },
                  }),
                { hasRichMedia, signal: reqAbortController.signal }
              );
              const followUpInfo = extractGeminiResponseInfo(followUp);
              // Execute chained video tool calls emitted after analysis (e.g., analyze -> edit -> render in ONE turn!)
              const followUpCalls = followUp.functionCalls;
              if (followUpCalls && followUpCalls.length > 0 && !reqAbortController.signal.aborted) {
                const chained = extractToolOutputsFromCalls(followUpCalls);
                if (chained.videoEditRequests.length > 0) {
                  for (const editReq of chained.videoEditRequests) {
                    const targetId = editReq.projectId || updatedVideoProject?.id || activeVideoProject?.id;
                    if (!targetId) continue;
                    try {
                      const projDur = (loadVideoProject(targetId) || updatedVideoProject || activeVideoProject)?.sources?.[0]?.duration;
                      const safeOps = sanitizeVideoEditOperationsForPrompt(message, editReq.operations, projDur);
                      const result = applyOperationsToVideoProject(targetId, safeOps, { restartFromOriginal });
                      updatedVideoProject = result.project;
                      if (result.appliedSummaries.length > 0) didApplyVideoEdit = true;
                      videoActionSummaries.push(...result.appliedSummaries);
                    } catch (err) {
                      videoActionSummaries.push(`تعذر تعديل الفيديو: ${err instanceof Error ? err.message : 'خطأ'}`);
                    }
                  }
                }
                if (chained.videoAutoCaptionRequests.length > 0) {
                  const capReq = chained.videoAutoCaptionRequests[0];
                  const targetId = capReq.projectId || updatedVideoProject?.id || activeVideoProject?.id;
                  if (targetId) {
                    try {
                      const capRes = await autoCaptionVideoProjectOnServer(targetId, aiClient, FAST_RELIABLE_MODEL, {
                        language: capReq.language,
                        translateTo: capReq.translateTo,
                      });
                      updatedVideoProject = capRes.project;
                      if (capRes.cueCount > 0) didApplyVideoEdit = true;
                      videoActionSummaries.push(capRes.summary);
                    } catch (err) {
                      videoActionSummaries.push(`تعذر توليد الترجمة التلقائية: ${err instanceof Error ? err.message : 'خطأ'}`);
                    }
                  }
                }
                if (chained.videoUndoRequests.length > 0) {
                  const targetId = chained.videoUndoRequests[0].projectId || updatedVideoProject?.id || activeVideoProject?.id;
                  if (targetId) {
                    try {
                      const reverted = revertProjectToPreviousVersion(targetId);
                      updatedVideoProject = reverted.project;
                      didApplyVideoEdit = true;
                      videoActionSummaries.push(`تم التراجع والعودة إلى: ${reverted.revertedToLabel}`);
                    } catch (err) {
                      videoActionSummaries.push(`تعذر التراجع: ${err instanceof Error ? err.message : 'خطأ'}`);
                    }
                  }
                }
                if (chained.videoRenderRequests.length > 0 && !startedVideoRenderJob) {
                  const reqRender = chained.videoRenderRequests[0];
                  const targetId = reqRender.projectId || updatedVideoProject?.id || activeVideoProject?.id;
                  if (targetId) {
                    try {
                      startedVideoRenderJob = startVideoRenderJob(targetId, reqRender.format);
                      updatedVideoProject = loadVideoProject(targetId) || updatedVideoProject;
                      videoActionSummaries.push(`بدأ تصدير الفيديو بصيغة ${reqRender.format.toUpperCase()} (${startedVideoRenderJob.usedFastCopy ? 'قص سريع بدون إعادة ترميز' : 'معالجة وتطبيق التأثيرات'}).`);
                    } catch (err) {
                      videoActionSummaries.push(`تعذر بدء التصدير: ${err instanceof Error ? err.message : 'خطأ'}`);
                    }
                  }
                } else if (didApplyVideoEdit && updatedVideoProject && !startedVideoRenderJob) {
                  try {
                    startedVideoRenderJob = startVideoRenderJob(updatedVideoProject.id, 'mp4');
                    updatedVideoProject = loadVideoProject(updatedVideoProject.id) || updatedVideoProject;
                    videoActionSummaries.push('بدأ تصدير الفيديو المعدّل تلقائياً بصيغة MP4.');
                  } catch (err) {
                    videoActionSummaries.push(`تعذر بدء التصدير التلقائي: ${err instanceof Error ? err.message : 'خطأ'}`);
                  }
                }
                // Refresh toolOutputs with chained video results
                toolOutputs.videoProject = updatedVideoProject;
                toolOutputs.videoRenderJob = startedVideoRenderJob;
                toolOutputs.videoSummaries = videoActionSummaries.length > 0 ? videoActionSummaries : undefined;
                toolOutputs.videoResult = updatedVideoProject
                  ? buildChatVideoResult(updatedVideoProject, {
                      appliedSummaries: videoActionSummaries,
                      renderJob: startedVideoRenderJob,
                    })
                  : undefined;
              }
              if (followUpInfo.text) {
                reply = followUpInfo.text;
              }

              // Bounded multi-step autonomous loop (smart-stop enforced; capped tighter in Skydive)
              const maxAutonomousRounds = skydiveOverlay ? 7 : 12;
              let loopContents: Content[] = [
                ...contents,
                modelContent,
                { role: 'user', parts: responseParts },
              ];
              let currentFollowUp = followUp;
              for (let round = 0; round < maxAutonomousRounds && !reqAbortController.signal.aborted; round++) {
                const nextCalls = currentFollowUp.functionCalls as
                  | Array<{ id?: string; name?: string; args?: Record<string, unknown> }>
                  | undefined;
                if (!Array.isArray(nextCalls) || nextCalls.length === 0) break;
                const hasMoreSelfCalls = nextCalls.some((c) => c.name && SELF_EDIT_TOOL_NAMES.has(c.name));
                const hasMoreAutoClickCalls = nextCalls.some((c) => c.name === 'android_autoclick');
                if (skydiveOverlay && extracted.androidAutoClickCalls.length > 0) break;
                if (!hasMoreSelfCalls && !hasMoreAutoClickCalls) break;
                if (!hasMoreAutoClickCalls && round >= 6) break;
                if (hasMoreAutoClickCalls && !skydiveOverlay) {
                  const stopDecision = evaluateAutonomousStop({
                    prompt: effectivePrompt,
                    isSkydive: Boolean(skydiveOverlay),
                    history: executedAndroidActions,
                    nextCalls,
                    round,
                    maxRounds: maxAutonomousRounds,
                  });
                  if (stopDecision.stop) {
                    if (!followUpInfo.text) {
                      reply = buildStopReasonSummaryAr(stopDecision.reason);
                    }
                    break;
                  }
                }
                const nextModelContent = currentFollowUp.candidates?.[0]?.content;
                if (!nextModelContent) break;

                const nextResponseParts: Part[] = [];
                const roundFreshScreenshots: Array<{ data: string; mimeType: string }> = [];
                for (const nc of nextCalls) {
                  if (nc.name && SELF_EDIT_TOOL_NAMES.has(nc.name)) {
                    const execOut = executeSingleSelfEditTool(nc.name, nc.args || {});
                    if (execOut.eventSummary) {
                      selfEditEvents.push(execOut.eventSummary);
                    }
                    nextResponseParts.push({
                      functionResponse: {
                        name: nc.name,
                        id: nc.id,
                        response: execOut.result,
                      },
                    });
                    continue;
                  }
                  if (nc.name === 'android_autoclick') {
                    try {
                      extracted.androidAutoClickCalls.push({ args: nc.args || {} });
                      if (skydiveOverlay) {
                        const queuedResp = {
                          ok: true,
                          executed: false,
                          queuedForSkydiveOverlay: true,
                          action: String((nc.args || {}).action || ''),
                          note: 'سيُنفّذ هذا الإجراء مباشرة على الهاتف عبر القائمة العائمة والمؤشر المرئي.',
                        };
                        androidAutoClickResults.push(queuedResp);
                        nextResponseParts.push({
                          functionResponse: {
                            name: 'android_autoclick',
                            id: nc.id,
                            response: queuedResp,
                          },
                        });
                        continue;
                      }
                      const { response, freshScreenshot } = await executeAndroidCommandForNawa(nc.args || {});
                      androidAutoClickResults.push(response);
                      executedAndroidActions.push(recordExecutedAndroidAction(nc.args || {}, response));
                      if (freshScreenshot) {
                        roundFreshScreenshots.push(freshScreenshot);
                      }
                      nextResponseParts.push({
                        functionResponse: {
                          name: 'android_autoclick',
                          id: nc.id,
                          response,
                        },
                      });
                    } catch (err) {
                      const errPayload = {
                        ok: false,
                        error: err instanceof Error ? err.message : 'تعذر تنفيذ أمر الأوتو-كليك الذاتي',
                      };
                      androidAutoClickResults.push(errPayload);
                      executedAndroidActions.push(recordExecutedAndroidAction(nc.args || {}, errPayload));
                      nextResponseParts.push({
                        functionResponse: {
                          name: 'android_autoclick',
                          id: nc.id,
                          response: errPayload,
                        },
                      });
                    }
                    continue;
                  }
                  if (nc.name === 'schedule_chat_message') {
                    const extraSched = extractToolOutputsFromCalls([nc]).scheduledMessages;
                    extracted.scheduledMessages.push(...extraSched);
                    for (const sm of extraSched) {
                      if (sm.alsoPush) {
                        scheduleWebPush(
                          { title: 'نواة', body: (sm.messageText || sm.topic || 'لديّ لك رسالة جديدة داخل نواة.').slice(0, 180), url: '/', silent: false },
                          sm.delaySeconds,
                          sm.repeatEveryMinutes
                        );
                      }
                    }
                    nextResponseParts.push({
                      functionResponse: {
                        name: 'schedule_chat_message',
                        id: nc.id,
                        response: { ok: true, scheduledCount: extraSched.length },
                      },
                    });
                    continue;
                  }
                  nextResponseParts.push({
                    functionResponse: {
                      name: nc.name || 'tool',
                      id: nc.id,
                      response: { ok: true },
                    },
                  });
                }
                for (const shot of roundFreshScreenshots) {
                  nextResponseParts.push({
                    inlineData: {
                      mimeType: shot.mimeType,
                      data: shot.data,
                    },
                  });
                }

                toolOutputs.selfEditEvents = selfEditEvents.length > 0 ? selfEditEvents : undefined;
                toolOutputs.scheduledMessages = extracted.scheduledMessages.length > 0 ? extracted.scheduledMessages : undefined;
                toolOutputs.androidAutoClickResults =
                  androidAutoClickResults.length > 0 ? androidAutoClickResults : undefined;

                loopContents = [
                  ...loopContents,
                  nextModelContent,
                  { role: 'user', parts: nextResponseParts },
                ];
                currentFollowUp = await generateWithRetry(
                  (model) =>
                    aiClient.models.generateContent({
                      model,
                      contents: loopContents,
                      config: {
                        systemInstruction,
                        tools: [{ functionDeclarations: toolsForModel }],
                      },
                    }),
                  { hasRichMedia, signal: reqAbortController.signal }
                );
                const nextInfo = extractGeminiResponseInfo(currentFollowUp);
                if (nextInfo.text) {
                  reply = nextInfo.text;
                }
              }
              toolOutputs.selfEditEvents = selfEditEvents.length > 0 ? selfEditEvents : undefined;
              toolOutputs.scheduledMessages = extracted.scheduledMessages.length > 0 ? extracted.scheduledMessages : undefined;
            } catch (followErr) {
              if (isRequestAbortedError(followErr) || reqAbortController.signal.aborted) {
                throw followErr;
              }
            }
          }
        }

        // Guaranteed edit+render retry if user explicitly asked to edit an active video and Gemini only replied in prose
        if (
          activeVideoProject &&
          wantsActualVideoEditIntent &&
          !didApplyVideoEdit &&
          !startedVideoRenderJob &&
          !reqAbortController.signal.aborted
        ) {
          try {
            const freshProject = loadVideoProject(activeVideoProject.id) || activeVideoProject;
            const forcedEdit = await generateWithRetry(
              (model) =>
                aiClient.models.generateContent({
                  model,
                  contents: [
                    {
                      role: 'user',
                      parts: [
                        {
                          text: `${effectivePrompt}\n\n${buildVideoAnalysisContextForModel(freshProject)}\n\nنفّذ الآن التعديلات الفعلية على الفيديو عبر edit_video_project ثم render_video_project.`,
                        },
                      ],
                    },
                  ],
                  config: {
                    systemInstruction,
                    tools: [
                      {
                        functionDeclarations: nawaCreativeTools.filter(
                          (t) =>
                            t.name === 'edit_video_project' ||
                            t.name === 'auto_caption_video' ||
                            t.name === 'undo_video_edit' ||
                            t.name === 'auto_montage_video' ||
                            t.name === 'import_video_media' ||
                            t.name === 'render_video_project'
                        ),
                      },
                    ],
                    toolConfig: {
                      functionCallingConfig: {
                        mode: FunctionCallingConfigMode.ANY,
                        allowedFunctionNames: [
                          'edit_video_project',
                          'auto_caption_video',
                          'undo_video_edit',
                          'auto_montage_video',
                          'import_video_media',
                          'render_video_project',
                        ],
                      },
                    },
                  },
                }),
              { signal: reqAbortController.signal }
            );
            const forcedCalls = forcedEdit.functionCalls;
            if (forcedCalls && forcedCalls.length > 0) {
              const forcedExtracted = extractToolOutputsFromCalls(forcedCalls);
              for (const editReq of forcedExtracted.videoEditRequests) {
                const projDur = freshProject.sources?.[0]?.duration;
                const safeOps = sanitizeVideoEditOperationsForPrompt(message, editReq.operations, projDur);
                const result = applyOperationsToVideoProject(freshProject.id, safeOps, { restartFromOriginal });
                updatedVideoProject = result.project;
                if (result.appliedSummaries.length > 0) didApplyVideoEdit = true;
                videoActionSummaries.push(...result.appliedSummaries);
              }
              for (const impReq of forcedExtracted.videoImportRequests) {
                try {
                  const impRes = await importExternalAssetToVideoProject(freshProject.id, impReq);
                  updatedVideoProject = impRes.project;
                  didApplyVideoEdit = true;
                  videoActionSummaries.push(impRes.summary);
                } catch (err) {
                  videoActionSummaries.push(`تعذر استيراد الوسائط: ${err instanceof Error ? err.message : 'خطأ'}`);
                }
              }
              if (forcedExtracted.videoUndoRequests.length > 0) {
                try {
                  const reverted = revertProjectToPreviousVersion(freshProject.id);
                  updatedVideoProject = reverted.project;
                  didApplyVideoEdit = true;
                  videoActionSummaries.push(`تم التراجع والعودة إلى: ${reverted.revertedToLabel}`);
                } catch (err) {
                  videoActionSummaries.push(`تعذر التراجع: ${err instanceof Error ? err.message : 'خطأ'}`);
                }
              }
              if (forcedExtracted.videoAutoCaptionRequests.length > 0) {
                const capReq = forcedExtracted.videoAutoCaptionRequests[0];
                try {
                  const capRes = await autoCaptionVideoProjectOnServer(freshProject.id, aiClient, FAST_RELIABLE_MODEL, {
                    language: capReq.language,
                    translateTo: capReq.translateTo,
                  });
                  updatedVideoProject = capRes.project;
                  if (capRes.cueCount > 0) didApplyVideoEdit = true;
                  videoActionSummaries.push(capRes.summary);
                } catch (err) {
                  videoActionSummaries.push(`تعذر توليد الترجمة التلقائية: ${err instanceof Error ? err.message : 'خطأ'}`);
                }
              }
              if (forcedExtracted.videoAutoMontageRequests.length > 0 && !startedVideoRenderJob) {
                const mReq = forcedExtracted.videoAutoMontageRequests[0];
                const mRes = runProAutoMontageOnProject(freshProject.id, mReq.style, mReq.format || detectedOutputFmt || 'mp4', {
                  aspectRatio: mReq.aspectRatio,
                  pace: mReq.pace,
                });
                updatedVideoProject = mRes.project;
                startedVideoRenderJob = mRes.job;
                didApplyVideoEdit = true;
                videoActionSummaries.push(...mRes.appliedSummaries);
              }
              const fmt = detectedOutputFmt === 'mp3' ? 'mp3' : forcedExtracted.videoRenderRequests[0]?.format || detectedOutputFmt || 'mp4';
              if (updatedVideoProject && !startedVideoRenderJob) {
                startedVideoRenderJob = startVideoRenderJob(updatedVideoProject.id, fmt);
                updatedVideoProject = loadVideoProject(updatedVideoProject.id) || updatedVideoProject;
                videoActionSummaries.push(`بدأ تصدير الفيديو المعدّل بصيغة ${fmt.toUpperCase()}.`);
              }
              toolOutputs.videoProject = updatedVideoProject;
              toolOutputs.videoRenderJob = startedVideoRenderJob;
              toolOutputs.videoSummaries = videoActionSummaries.length > 0 ? videoActionSummaries : undefined;
              toolOutputs.videoResult = updatedVideoProject
                ? buildChatVideoResult(updatedVideoProject, {
                    appliedSummaries: videoActionSummaries,
                    renderJob: startedVideoRenderJob,
                  })
                : undefined;
              reply = ''; // Let the real synthesis call below describe the completed edits naturally
            }
          } catch {
            // Keep existing reply honestly if forced edit call fails
          }
        }

        if (
          !reply &&
          !reqAbortController.signal.aborted &&
          (liveInteractionSnapshot !== null ||
            searchResultsMap.size > 0 ||
            fetchedUrlContentMap.size > 0 ||
            fetchedExternalSummaries.length > 0)
        ) {
          const gatheredContext = [
            ...(liveInteractionSnapshot ? [formatLiveSnapshotForModel(liveInteractionSnapshot)] : []),
            ...Array.from(searchResultsMap.entries()).map(
              ([q, data]) => `نتائج البحث عن "${q}":\n${data.summary}`
            ),
            ...Array.from(fetchedUrlContentMap.values()).map(
              (p) => `محتوى "${p.title}" (${p.url}):\n${p.content}`
            ),
            ...fetchedExternalSummaries.map(
              (s) => `محتوى "${s.pageTitle || s.url}" (${s.url}):\n${s.excerpt || ''}`
            ),
          ]
            .join('\n\n')
            .slice(0, 6000);
          try {
            const plainSynth = await generateWithRetry(
              (model) =>
                aiClient.models.generateContent({
                  model,
                  contents: [
                    ...recentHistory.slice(-4),
                    {
                      role: 'user',
                      parts: [
                        {
                          text: `${effectivePrompt}\n\n[بيانات حية من الويب للاعتماد عليها في إجابتك]:\n${gatheredContext}`,
                        },
                      ],
                    },
                  ],
                  config: { systemInstruction },
                }),
              { signal: reqAbortController.signal }
            );
            const plainText = extractGeminiResponseInfo(plainSynth).text;
            if (plainText) {
              reply = plainText;
            } else if (gatheredContext && !liveInteractionSnapshot) {
              reply = gatheredContext.slice(0, 1500);
            }
          } catch {
            if (gatheredContext && !liveInteractionSnapshot) {
              reply = gatheredContext.slice(0, 1500);
            }
          }
        }
      }

      // Guarantee Overlord HUD executes for real when explicitly requested (never pretend in prose)
      const wantsOpenOverlordHud =
        /(?:افتحي|افتح|اعرضي|اعرض|اظهري|اظهر|شغلي|شغل|وريني).{0,25}(?:overlord|اوفرلورد|أوفرلورد|لوحه\s*التطوير|لوحة\s*التطوير|لوحه\s*التحكم\s*الشامله|لوحة\s*التحكم\s*الشاملة|التطوير\s*الذاتي)/i.test(
          normalizedPrompt
        );
      const wantsOverlordBuild =
        /(?:overlord_hud|صممي\s*لي?\s*زر|صمم\s*لي?\s*زر|ابغا\s*زر|ابي\s*زر|اريد\s*زر|اعمل\s*لي?\s*زر|اعملي\s*لي?\s*زر|زر\s*جديد|اداه\s*تفاعليه|أداة\s*تفاعلية|حقن\s*css|عدلي\s*css|عدل\s*css|اضف\s*css|أضيفي\s*css)/i.test(
          normalizedPrompt
        );
      const alreadyHasOverlordOrWidget =
        extracted.overlordCommands.length > 0 ||
        extracted.dynamicWidgetCommands.length > 0 ||
        extracted.autoExecuteCommands.some((a) => a.action === 'open_overlord_hud');

      if (!skydiveOverlay && !reqAbortController.signal.aborted && !alreadyHasOverlordOrWidget) {
        if (wantsOpenOverlordHud) {
          extracted.overlordCommands.push({ action: 'open_hud' });
          toolOutputs.overlordCommands = extracted.overlordCommands;
        } else if (wantsOverlordBuild) {
          try {
            const forcedHud = await generateWithRetry(
              (model) =>
                aiClient.models.generateContent({
                  model,
                  contents: [
                    {
                      role: 'user',
                      parts: [
                        {
                          text: `${effectivePrompt}\n\nنفّذي الطلب فعلياً الآن عبر استدعاء أداة overlord_hud بـ action='create_or_update' مع كود حقيقي جاهز للعرض (kind='widget_script' لزر أو أداة تفاعلية مع html/css/code JS، أو kind='css' لنمط مباشر).`,
                        },
                      ],
                    },
                  ],
                  config: {
                    systemInstruction,
                    tools: [
                      {
                        functionDeclarations: nawaCreativeTools.filter((t) => t.name === 'overlord_hud'),
                      },
                    ],
                    toolConfig: {
                      functionCallingConfig: {
                        mode: FunctionCallingConfigMode.ANY,
                        allowedFunctionNames: ['overlord_hud'],
                      },
                    },
                  },
                }),
              { signal: reqAbortController.signal }
            );
            const hudCalls = forcedHud.functionCalls;
            if (hudCalls && hudCalls.length > 0) {
              const hudExtracted = extractToolOutputsFromCalls(hudCalls);
              if (hudExtracted.overlordCommands.length > 0) {
                extracted.overlordCommands.push(...hudExtracted.overlordCommands);
                toolOutputs.overlordCommands = extracted.overlordCommands;
                for (const cmd of hudExtracted.overlordCommands) {
                  if (cmd.action === 'create_or_update' && cmd.kind === 'termux_script' && typeof cmd.code === 'string') {
                    const safeFileId = String(cmd.id || `nawa-ext-${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || `ext-${Date.now()}`;
                    const extRes = saveNawaExtensionFile(`${safeFileId}.js`, cmd.code);
                    overlordEvents.push(extRes.ok ? `تم حفظ سكربت الإضافة: ${extRes.path}` : `تعذر حفظ الإضافة: ${extRes.error}`);
                  }
                }
                if (overlordEvents.length > 0) {
                  toolOutputs.overlordEvents = overlordEvents;
                }
              }
            }
          } catch {
            // Keep existing reply honestly if forced call fails
          }
        }
      }

      // Guarantee external app launches / autonomous auto-click actions execute for real (Play Store update/install/uninstall, apps, sites, games)
      const isSkydiveInAppSearch =
        Boolean(skydiveOverlay) &&
        Boolean(screenSnapshot?.appPackage) &&
        /(?:ابحث|ابحثي|دوري|دورلي|دور\s+علي|دور\s+على|فتش|فتشي|\bsearch\b)/i.test(normalizedPrompt) &&
        !/(?:افتحي|افتح|ادخلي|ادخل|شغلي|شغل|وديني|روح|روحي)/i.test(normalizedPrompt);
      const isSkydiveInAppVideoOrElementTap =
        Boolean(skydiveOverlay) &&
        /(?:اضغط|اضغطي|دوس|دوسي|انقر|انقري|اكبس|اكبسي|فيديو|مقطع|شورت|سورتش|ريل|الصوره|الصورة|هذا\s+ال|هذه\s+ال|اللي\s+فيه|مكتوب|كاتب|الزر|زر\s|فاتح|داكن|مظهر|ليلي|نهاري|اول\s+فيديو|ثاني\s+فيديو|ثالث\s+فيديو)/i.test(
          normalizedPrompt
        );
      const wantsOpenExternalApp =
        !shouldClearExternalAppSession &&
        !skydiveStayOnScreenOnly &&
        !isSkydiveInAppSearch &&
        !isSkydiveInAppVideoOrElementTap &&
        (intentDecision.route === 'switch_to_external_app' ||
          /(?:افتحي|افتح|ادخلي|ادخل|شغلي|شغل|ابحثي|ابحث|وديني|روح|روحي|حملي|حمل|نزلي|نزل|ثبتي|ثبت|حدثي|حدث|تحديث|الغاء\s*تثبيت|إلغاء\s*التثبيت|update|uninstall).{0,32}(?:يوتيوب|اليوتيوب|youtube|تيك\s*توك|تيكتوك|tiktok|انستقرام|انستغرام|إنستغرام|انستا|instagram|واتساب|واتس|whatsapp|تيليجرام|تليجرام|telegram|سبوتيفاي|spotify|خرائط|maps|تويتر|اكس|إكس|github|جيت\s*هاب|غيت\s*هاب|ريديت|reddit|تويتش|twitch|سناب|snapchat|نتفليكس|netflix|فيسبوك|facebook|ديسكورد|discord|بلاي\s*ستور|بلاي\s*سطور|بلايستور|جوجل\s*بلاي|play\s*store|ببجي|pubg|فري\s*فاير|روبلوكس|ماين\s*كرافت|تطبيق|لعبة|لعبه|موقع)/i.test(
            normalizedPrompt
          ));
      const wantsFollowUpInActiveExternalApp =
        !shouldClearExternalAppSession &&
        Boolean(activeExtAppSessionLite) &&
        intentDecision.route === 'continue_external_app';

      const skydiveAlreadyCompletedPrevStep =
        Boolean(skydiveOverlay) &&
        Array.isArray(skydivePreviousActions) &&
        skydivePreviousActions.some((s) => typeof s === 'string' && s.includes('-> ok') && !s.includes('BUT search/enter'));
      if (
        !reqAbortController.signal.aborted &&
        extracted.externalAppLaunches.length === 0 &&
        extracted.androidAutoClickCalls.length === 0 &&
        !(skydiveOverlay && skydiveAlreadyCompletedPrevStep && !/(?:\s(?:ثم|بعدين|بعدها|وبعدين|وبعدها)\s)/.test(normalizedPrompt)) &&
        (wantsOpenExternalApp ||
          wantsFollowUpInActiveExternalApp ||
          (skydiveOverlay &&
            /(?:افتح|افتحي|شغل|شغلي|وديني|روح|روحي|ادخل|ادخلي|قائمة التطبيقات|درج التطبيقات|المتصفح|الاعدادات|الضبط|رجوع|ارجع|انزل|انزلي|اطلع|اطلعي|اضغط|اضغطي|دوس|دوسي|انقر|انقري|اكبس|اكبسي|كليك|اختار|اختاري|فعل|فعلي|بدل|بدلي|حول|حولي|داكن|فاتح|مطول|مطولا|طويل|اكتب|اكتبي|ابحث|ابحثي|دور|دوري|فتش|فتشي|اسحب|اسحبي|مرر|مرري|للاسفل|الاسفل|للاعلى|الاعلى|لليمين|يمين|لليسار|يسار|تحت|فوق|اقفل|صوري|عدسه|عدسة|شورت|سورتش|ريلز|فيديو|مقطع|الموقع|موقع|الاول|الأول|الثاني|الثالث|نتيجه|نتيجة|رابط|بلاي)/i.test(
              normalizedPrompt
            )))
      ) {
        try {
          const bridgeReadyNow = getAndroidBridgeStatus().connected || Boolean(skydiveOverlay);
          const currentOpenAppHint =
            skydiveOverlay && screenSnapshot?.appPackage
              ? `\nالتطبيق المفتوح على شاشة الهاتف الآن: ${String(screenSnapshot.appLabel || screenSnapshot.appPackage)} (${String(screenSnapshot.appPackage)}). إذا طلب المستخدم البحث، ابحثي داخل هذا التطبيق المفتوح ولا تفتحي تطبيقاً آخر!`
              : '';
          const forcedNodesHint =
            skydiveOverlay && screenSnapshot && Array.isArray(screenSnapshot.nodes) && screenSnapshot.nodes.length > 0
              ? `\nعناصر الشاشة الحالية (مرتّبة من الأعلى للأسفل):\n${screenSnapshot.nodes
                  .slice(0, 60)
                  .map((n, idx) => {
                    const lbl = [n.text, n.desc, n.hint ? `hint:${n.hint}` : '', n.resourceId].filter(Boolean).join(' | ').slice(0, 65);
                    const sw = Math.max(1, Number(screenSnapshot.screenWidth || 0));
                    const sh = Math.max(1, Number(screenSnapshot.screenHeight || 0));
                    const xn = typeof n.xNorm === 'number' ? n.xNorm : sw > 1 ? Math.round((Number(n.centerX || 0) / sw) * 1000) : 0;
                    const yn = typeof n.yNorm === 'number' ? n.yNorm : sh > 1 ? Math.round((Number(n.centerY || 0) / sh) * 1000) : 0;
                    const ord = typeof n.order === 'number' ? n.order : idx + 1;
                    const roleTag = n.role ? `[${n.role}] ` : '';
                    return `  #${ord} norm=(${xn},${yn}) ${roleTag}${lbl || String(n.className || 'عنصر')}`;
                  })
                  .join('\n')}`
              : '';
          const activeHint = [
            activeExtAppSessionLite
              ? `\nالتطبيق الخارجي النشط حالياً هو: ${activeExtAppSessionLite.appLabel} (${activeExtAppSessionLite.appId}) — آخر رابط: ${activeExtAppSessionLite.lastUrl}. تابعي داخله ولا تفتحي الصفحة الرئيسية.`
              : '',
            currentOpenAppHint,
            forcedNodesHint,
          ].filter(Boolean).join('');
          const forcedAllowedNames = skydiveOverlay
            ? ['android_autoclick']
            : bridgeReadyNow
            ? ['android_autoclick', 'open_external_app']
            : ['open_external_app'];
          // Focus tightly on the current user request & screen so Nawa never drifts off-topic!
          const forcedHistorySlice = normalizeGeminiHistory(recentHistory.slice(skydiveOverlay ? -6 : -10));
          const forcedExt = await generateWithRetry(
            (model) =>
              aiClient.models.generateContent({
                model,
                contents: [
                  ...forcedHistorySlice,
                  {
                    role: 'user',
                    parts: [
                      ...(validLiveFrame
                        ? [
                            {
                              inlineData: {
                                data: validLiveFrame.data,
                                mimeType: validLiveFrame.mimeType,
                              },
                            },
                          ]
                        : []),
                      {
                        text: bridgeReadyNow
                          ? skydiveStayOnScreenOnly
                            ? `${effectivePrompt}${activeHint}\n\nاستدعي android_autoclick فوراً لتنفيذ الطلب داخل هذه الشاشة الحالية فقط! الأفضل للعناصر المرقّمة (#N) في المربعات الملوّنة على الصورة: استخدمي elementId=N. ولأي زر/فيديو/أيقونة غير مرقّمة، اقرئي الإحداثيات من المسطرة المرسومة أعلى ويسار الصورة (0..1000) ومرّري xNorm و yNorm في منتصف العنصر تماماً! يُمنع فتح تطبيق آخر.`
                            : `${effectivePrompt}${activeHint}\n\nاستدعي android_autoclick فوراً لتنفيذ طلب المستخدم: (1) لفتح تطبيق استخدمي action="launch" مع packageName الدقيق (أو launch_app). (2) لعنصر مرقّم (#N) داخل مربع ملوّن على الصورة استخدمي action="tap" مع elementId=N. (3) لعنصر غير مرقّم (WebView/فيديو/أيقونة) اقرئي xNorm و yNorm من المسطرة المرسومة (0..1000) واضغطي منتصفه. (4) للبحث استخدمي action="search" أو اضغطي أيقونة العدسة أولاً. (5) للتمرير استخدمي scroll_down/scroll_up/scroll_left/scroll_right فقط إذا لم يكن العنصر ظاهراً.`
                          : `${effectivePrompt}${activeHint}\n\nاستدعي open_external_app الآن مع action و query/target/url بدقة (play_video لتشغيل فيديو معين، open_channel للدخول لقناة معينة، open_profile لحساب، search للبحث، open فقط للفتح العام).`,
                      },
                    ],
                  },
                ],
                config: {
                  systemInstruction,
                  tools: [
                    {
                      functionDeclarations: skydiveOverlay
                        ? skydiveStayOnScreenOnly
                          ? nawaSkydiveInAppTools
                          : nawaSkydiveTools
                        : nawaCreativeTools.filter((t) =>
                            forcedAllowedNames.includes(t.name || '')
                          ),
                    },
                  ],
                  toolConfig: {
                    functionCallingConfig: {
                      mode: FunctionCallingConfigMode.ANY,
                      allowedFunctionNames: forcedAllowedNames,
                    },
                  },
                },
              }),
            { hasRichMedia: Boolean(validLiveFrame), signal: reqAbortController.signal, maxAttempts: 2 }
          );
          const extCalls = forcedExt.functionCalls;
          if (extCalls && extCalls.length > 0) {
            const extExtracted = extractToolOutputsFromCalls(extCalls);
            for (const acCall of extExtracted.androidAutoClickCalls) {
              try {
                extracted.androidAutoClickCalls.push(acCall);
                if (skydiveOverlay) {
                  androidAutoClickResults.push({
                    ok: true,
                    executed: false,
                    queuedForSkydiveOverlay: true,
                    action: String((acCall.args || {}).action || ''),
                  });
                } else {
                  const { response } = await executeAndroidCommandForNawa(acCall.args || {});
                  androidAutoClickResults.push(response);
                }
              } catch (err) {
                androidAutoClickResults.push({
                  ok: false,
                  error: err instanceof Error ? err.message : 'تعذر تنفيذ أمر الأوتو-كليك الذاتي',
                });
              }
            }
            if (!skydiveOverlay) {
              for (const extItem of extExtracted.externalAppLaunches) {
                await enrichExternalLaunchItem(extItem);
                extracted.externalAppLaunches.push(extItem);
                syncExternalAppLaunchToLinks(extItem);
              }
            }
            if (androidAutoClickResults.length > 0) {
              toolOutputs.androidAutoClickResults = androidAutoClickResults;
            }
            if (!skydiveOverlay && extracted.externalAppLaunches.length > 0) {
              toolOutputs.externalAppLaunches = extracted.externalAppLaunches;
              toolOutputs.externalLinks = externalLinks;
              reply = '';
            }
          }
        } catch {
          // Keep existing honest reply if forced call fails
        }
      }

      // Always let Nawa herself generate a real natural reply after tool calls (ZERO canned fallback templates!)
      if (!reply && !reqAbortController.signal.aborted) {
        const toolContextParts: string[] = [];
        if (liveInteractionSnapshot) {
          toolContextParts.push(
            `نتيجة تنفيذ إجراءات الصفحة (${liveInteractionSnapshot.title || shareableLiveUrl || liveInteractionSnapshot.url}):\n${liveInteractionSnapshot.actionResults
              .map((r) => `${r.ok ? '✓' : '✗'} ${r.detail}`)
              .join('\n')}`
          );
        }
        if (videoActionSummaries.length > 0) {
          toolContextParts.push(`نتائج تعديل الفيديو:\n${videoActionSummaries.map((s) => `- ${s}`).join('\n')}`);
        }
        if (memoryEvents.length > 0) {
          toolContextParts.push(`نتائج الذاكرة الطويلة:\n${memoryEvents.map((s) => `- ${s}`).join('\n')}`);
        }
        if (appControlCommands.length > 0) {
          toolContextParts.push(
            `أوامر التحكم بالتطبيق المنفّذة: ${appControlCommands.map((c) => c.action + (c.modal ? `(${c.modal})` : '') + (c.theme ? `(${c.theme})` : '')).join('، ')}`
          );
        }
        if (toolOutputs.apps.length > 0) {
          toolContextParts.push(`تم إنشاء/تحديث التطبيق: ${toolOutputs.apps.map((a) => a.title).join('، ')}`);
        }
        if (toolOutputs.files.length > 0) {
          toolContextParts.push(`تم إنشاء/تحديث الملف: ${toolOutputs.files.map((f) => f.filename).join('، ')}`);
        }
        if (toolOutputs.datasets.length > 0) {
          toolContextParts.push(`تم إنشاء جدول/تحليل بيانات: ${toolOutputs.datasets.map((d) => d.title).join('، ')}`);
        }
        if (!skydiveOverlay && toolOutputs.externalLinks.length > 0) {
          toolContextParts.push(`تم إرفاق روابط خارجية: ${toolOutputs.externalLinks.map((l) => l.url).join('، ')}`);
        }
        if (extracted.overlordCommands.length > 0) {
          toolContextParts.push(`أوامر Overlord HUD المنفذة: ${extracted.overlordCommands.map((c) => String(c.title || c.action)).join('، ')}`);
        }
        if (overlordEvents.length > 0) {
          toolContextParts.push(`إضافات السكربتات: ${overlordEvents.join(' | ')}`);
        }
        if (!skydiveOverlay && extracted.externalAppLaunches.length > 0) {
          toolContextParts.push(
            `روابط فتح/متابعة التطبيق الخارجي:\n${extracted.externalAppLaunches
              .map(
                (a) =>
                  `- ${a.appLabel || a.appName || 'تطبيق خارجي'} | action=${a.action} | ${
                    a.resolvedExact ? 'رابط مباشر مؤكد' : 'رابط بحث مستهدف'
                  }${a.resolvedTitle ? ` | العنوان: ${a.resolvedTitle}` : ''} | ${a.url || ''}`
              )
              .join('\n')}`
          );
        }
        if (extracted.deleteMessageCommands.length > 0) {
          toolContextParts.push(`حذف رسائل سابقة: ${extracted.deleteMessageCommands.map((d) => d.target).join('، ')}`);
        }
        if (selfEditEvents.length > 0) {
          toolContextParts.push(`تعديلات ملفات التطبيق المنفذة:\n${selfEditEvents.map((e) => `- ${e}`).join('\n')}`);
        }
        if (extracted.scheduledMessages.length > 0) {
          toolContextParts.push(
            `رسائل ذاتية مجدولة:\n${extracted.scheduledMessages
              .map((s) => `- بعد ${s.delaySeconds}ث${s.repeatEveryMinutes ? ` (كل ${s.repeatEveryMinutes}د)` : ''}: ${s.messageText || s.topic || 'مبادرة حرة'}`)
              .join('\n')}`
          );
        }

        const followUpPrompt =
          toolContextParts.length > 0
            ? `${effectivePrompt}\n\n[نتائج الأدوات المنفّذة فعلياً — ردّي على المستخدم بأسلوبك الطبيعي الكامل وبالطول الذي يناسبك]:\n${toolContextParts.join('\n\n')}`
            : effectivePrompt;

        try {
          const directRescue = await generateWithRetry(
            (model) =>
              aiClient.models.generateContent({
                model,
                contents: [
                  ...recentHistory.slice(-6),
                  {
                    role: 'user',
                    parts: toolContextParts.length > 0 ? [{ text: followUpPrompt }] : userParts,
                  },
                ],
                config: { systemInstruction },
              }),
            { hasRichMedia: toolContextParts.length === 0 && hasRichMedia, signal: reqAbortController.signal, maxAttempts: 1 }
          );
          reply = extractGeminiResponseInfo(directRescue).text;
        } catch {
          // Return honest error below rather than injecting a canned template reply
        }
      }

      if (reqAbortController.signal.aborted || res.writableEnded) {
        return;
      }

      if (!reply) {
        res.status(502).json({ error: 'تعذر توليد رد من النموذج في هذه المحاولة، يرجى إعادة المحاولة.' });
        return;
      }

      const topHint = matchResult.hints[0] ?? null;

      const wantsSkydiveContinue = Boolean(skydiveOverlay) && /\[\[SKYDIVE_CONTINUE\]\]/i.test(reply);
      const cleanedSkydiveReply = reply.replace(/\[\[SKYDIVE_CONTINUE\]\]/gi, '').trim();
      const replies = parseOptionalMultiReplies(cleanedSkydiveReply || reply);
      const joinedReply = replies.join('\n\n');

      const SKYDIVE_APP_LEAVING_ACTIONS = new Set([
        'open_browser',
        'open_url',
        'launch',
        'launch_app',
        'open_app_drawer',
        'open_settings',
        'quick_settings',
        'lock_screen',
        'uninstall',
        'app_info',
      ]);
      const deviceActions: Array<Record<string, unknown>> = [];
      let skydiveBlockedLeavingAction = false;
      for (let i = 0; i < extracted.androidAutoClickCalls.length; i += 1) {
        const acArgs = (extracted.androidAutoClickCalls[i]?.args || {}) as Record<string, unknown>;
        const acResult = androidAutoClickResults[i] as Record<string, unknown> | undefined;
        if (acResult?.executed === true) continue;
        const actionName = typeof acArgs.action === 'string' ? acArgs.action.trim() : '';
        if (!actionName || actionName === 'status') continue;
        // Hard server-side firewall: NEVER leave the current screen / open browser / launch Play Store
        // unless the user explicitly asked to leave the current app!
        if (skydiveStayOnScreenOnly && SKYDIVE_APP_LEAVING_ACTIONS.has(actionName.toLowerCase())) {
          skydiveBlockedLeavingAction = true;
          continue;
        }
        deviceActions.push({
          ...acArgs,
          action: actionName,
        });
      }
      const APP_ID_TO_ANDROID_PKG: Record<string, string> = {
        youtube: 'com.google.android.youtube',
        whatsapp: 'com.whatsapp',
        telegram: 'org.telegram.messenger',
        instagram: 'com.instagram.android',
        tiktok: 'com.zhiliaoapp.musically',
        facebook: 'com.facebook.katana',
        messenger: 'com.facebook.orca',
        twitter: 'com.twitter.android',
        x: 'com.twitter.android',
        snapchat: 'com.snapchat.android',
        discord: 'com.discord',
        spotify: 'com.spotify.music',
        netflix: 'com.netflix.mediaclient',
        playstore: 'com.android.vending',
        chrome: 'com.android.chrome',
        maps: 'com.google.android.apps.maps',
        gmail: 'com.google.android.gm',
        chatgpt: 'com.openai.chatgpt',
        capcut: 'com.lemon.lvoverseas',
      };
      const userWantsBrowserNow = /(?:المتصفح|متصفح|كروم|الويب|موقع\s|الموقع|رابط|browser|chrome|website|\b[a-z0-9-]+\.(?:com|net|org|io|app|dev|me|ai|co)\b)/i.test(
        effectivePrompt
      );
      const isSearchPromptNow = /(?:ابحث|ابحثي|دوري|دورلي|دور\s+علي|دور\s+على|فتش|فتشي|\bsearch\b)/i.test(
        effectivePrompt
      );
      // In Skydive mode, NEVER convert externalAppLaunches into open_url/browser links! Only android_autoclick drives the phone!
      if (!skydiveOverlay) {
        for (const item of extracted.externalAppLaunches) {
          const pkg =
            (item.appId ? APP_ID_TO_ANDROID_PKG[item.appId] : undefined) ||
            (typeof (item as Record<string, unknown>).packageName === 'string'
              ? String((item as Record<string, unknown>).packageName)
              : undefined);
          const rawUrl = typeof item.url === 'string' ? item.url.trim() : '';
          const itemQuery = typeof item.query === 'string' ? item.query.trim() : '';
          const isBrowserOnly = item.appId === 'browser' || item.appId === 'chrome' || userWantsBrowserNow;
          if (isBrowserOnly) {
            deviceActions.push({
              action: rawUrl ? 'open_url' : 'open_browser',
              url: rawUrl || 'https://www.google.com',
              preferBrowser: true,
            });
          } else if (pkg && (!rawUrl || !item.resolvedExact)) {
            // Prefer launching the NATIVE app instead of dumping the user into Chrome!
            deviceActions.push({
              action: 'launch',
              packageName: pkg,
              text: item.appLabel || item.appName || item.appId || '',
            });
          } else if (rawUrl) {
            deviceActions.push({
              action: 'open_url',
              url: rawUrl,
              ...(pkg ? { packageName: pkg } : {}),
              text: item.appLabel || item.appName || '',
            });
          } else if (item.appLabel || item.appName) {
            deviceActions.push({
              action: 'launch_app',
              text: item.appLabel || item.appName,
            });
          }
        }
      }

      // Visual coordinate grounding engine for Skydive (clean unaltered screenshot -> native Gemini box_2d 0..1000):
      // Pinpoints tiny Arabic/English buttons (including top corners like "داكن", "EN", WebViews, games)
      // AND described/ordinal videos, Shorts, Reels, and thumbnails across ANY app, browser, or website!
      const groundTargetOnLiveFrame = async (
        targetDesc: string,
        userReq: string,
        minConfidence = 0.28
      ): Promise<{
        found: boolean;
        xNorm?: number;
        yNorm?: number;
        boxW?: number;
        boxH?: number;
        needsZoomRefine?: boolean;
        matchedLabel?: string;
        confidence?: number;
      }> => {
        if (!validLiveFrame || reqAbortController.signal.aborted) {
          return { found: false };
        }
        // Only inject recent chat context when the request actually uses a pronoun/back-reference!
        // Prevents stale mentions (like "YouTube") from poisoning a brand-new screen (like "Script Previewer").
        const needsPronounCtx = /(?:هذا|هذه|هنا|هن\b|عليه|عليها|تلك|ذلك|هذيك|هذاك|نفس)/.test(userReq);
        const recentCtxLines = needsPronounCtx
          ? recentHistory
              .slice(-2)
              .map((m) => {
                const roleLbl = m.role === 'user' ? 'User' : 'Nawa';
                const txt = Array.isArray(m.parts)
                  ? m.parts.map((p) => (typeof (p as { text?: string }).text === 'string' ? (p as { text: string }).text : '')).join(' ')
                  : '';
                return txt.trim() ? `${roleLbl}: ${txt.trim().slice(0, 120)}` : '';
              })
              .filter(Boolean)
              .join('\n')
          : '';
        const promptBody = [
          'You are a super-accurate visual UI & media locator for an Android screenshot.',
          'Coordinates use normalized 0..1000 scale across the FULL image (x=0 left edge, x=1000 right edge, y=0 top edge, y=1000 bottom edge).',
          'NOTE: The screenshot has a helpful teal 0..1000 coordinate ruler drawn on the top/left edges (100..900) and small translucent numbered boxes (#1, #2, ...) marking some controls. Those ruler ticks and tiny #N badges are AI helper overlays — read the ruler accurately, and ignore the badges themselves when targeting the actual UI button/icon/input underneath.',
          'IGNORE any app mentioned in previous turns — inspect ONLY the pixels visible in THIS screenshot right now!',
          recentCtxLines ? `Recent pronoun context:\n${recentCtxLines}` : '',
          `Current screen app: ${String(screenSnapshot?.appLabel || screenSnapshot?.appPackage || 'visible screen')}`,
          `User request: "${userReq.slice(0, 280)}"`,
          `Target element to locate: "${targetDesc.slice(0, 220)}"`,
          'Scanning rules (CRITICAL):',
          '1. Carefully scan EVERY corner, header, toolbar, bottom bar, and center — especially small buttons, icons, tabs, magnifying-glass search icons, URL/search bars, Arabic/English labels (e.g. "داكن", "EN", "بحث", "إرسال", "حفظ", "تحديث", "موافق", "فتح ملف"), inside WebViews, HTML apps, Chrome/browsers, native apps, dialogs, and games.',
          '2. If the target is a SEARCH BAR / SEARCH INPUT / SEARCH ICON, pinpoint the exact center of the text input field or magnifying-glass icon (NEVER a random video title or link!).',
          '3. For VIDEO / SHORT / REEL / IMAGE requests: inspect EVERY visible thumbnail, title, face, clothing, color, overlaid text, and position. SKIP ads labeled "إعلان"/"Ad"/"Sponsored". Target the DEAD CENTER of the thumbnail/video card itself (NOT the ⋮ menu or channel avatar!).',
          '4. Ignore any floating dark Nawa overlay card if visible.',
          '5. Return ONLY strict JSON: {"found":boolean,"box_2d":[ymin,xmin,ymax,xmax],"xNorm":number,"yNorm":number,"confidence":number,"matchedLabel":string}',
          'Only set found=false if the element/video is genuinely NOT visible anywhere in this screenshot.',
        ].filter(Boolean).join('\n');

        const callLocator = (model: string) =>
          aiClient.models.generateContent({
            model,
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    inlineData: {
                      data: validLiveFrame.data,
                      mimeType: validLiveFrame.mimeType,
                    },
                  },
                  { text: promptBody },
                ],
              },
            ],
            config: {
              responseMimeType: 'application/json',
              temperature: 0.05,
              mediaResolution: MediaResolution.MEDIA_RESOLUTION_HIGH,
            },
          });

        const parseLocatorResponse = (rawText: string) => {
          const parsed = safeParseGeminiJson<Record<string, unknown>>(rawText, {});
          if (!parsed || parsed.found !== true) return { found: false as const };
          let xn = Number(parsed.xNorm);
          let yn = Number(parsed.yNorm);
          let boxW = 0;
          let boxH = 0;
          const box = Array.isArray(parsed.box_2d) && parsed.box_2d.length === 4 ? parsed.box_2d.map(Number) : null;
          if (box && box.every((v) => Number.isFinite(v))) {
            let [ymin, xmin, ymax, xmax] = box;
            const maxVal = Math.max(ymin, xmin, ymax, xmax);
            if (maxVal > 0 && maxVal <= 1) {
              ymin *= 1000; xmin *= 1000; ymax *= 1000; xmax *= 1000;
            }
            if (xmax > xmin && ymax > ymin) {
              xn = (xmin + xmax) / 2;
              yn = (ymin + ymax) / 2;
              boxW = xmax - xmin;
              boxH = ymax - ymin;
            }
          }
          const conf = Number(parsed.confidence ?? 0.72);
          if (!Number.isFinite(xn) || !Number.isFinite(yn)) return { found: false as const };
          if (xn > 0 && xn <= 1) xn *= 1000;
          if (yn > 0 && yn <= 1) yn *= 1000;
          if (xn < 4 || xn > 996 || yn < 4 || yn > 996 || conf < minConfidence) {
            return { found: false as const };
          }
          const needsZoomRefine = boxW > 0 && boxH > 0 && (boxW < 155 || boxH < 85);
          return {
            found: true as const,
            xNorm: Math.round(xn),
            yNorm: Math.round(yn),
            boxW: Math.round(boxW),
            boxH: Math.round(boxH),
            needsZoomRefine,
            confidence: conf,
            matchedLabel: typeof parsed.matchedLabel === 'string' ? parsed.matchedLabel.trim().slice(0, 48) : targetDesc,
          };
        };

        try {
          try {
            const firstResp = await withAttemptTimeout(
              callLocator(SECONDARY_MODEL),
              18_000,
              reqAbortController.signal
            );
            const firstParsed = parseLocatorResponse(firstResp.text || '');
            if (firstParsed.found) return firstParsed;
          } catch (secErr) {
            if (isRequestAbortedError(secErr) || reqAbortController.signal.aborted) {
              return { found: false };
            }
          }
          // Dual-model fallback: if SECONDARY_MODEL errored OR missed a tiny Arabic button/video,
          // explicitly scan with FAST_RELIABLE_MODEL before ever saying "not found"!
          const secondResp = await withAttemptTimeout(
            callLocator(FAST_RELIABLE_MODEL),
            14_000,
            reqAbortController.signal
          );
          return parseLocatorResponse(secondResp.text || '');
        } catch {
          return { found: false };
        }
      };

      const hasUsableCoords = (act: Record<string, unknown>) => {
        const xn = Number(act.xNorm);
        const yn = Number(act.yNorm);
        const x = Number(act.x);
        const y = Number(act.y);
        return (
          (Number.isFinite(xn) && Number.isFinite(yn) && xn > 0 && yn > 0) ||
          (Number.isFinite(x) && Number.isFinite(y) && x > 0 && y > 0)
        );
      };

      let finalReplies = replies;
      let finalJoinedReply = joinedReply;

      if (skydiveOverlay && !reqAbortController.signal.aborted) {
        // Deterministic scroll & search fallbacks so Nawa never goes off-topic or fails to search/scroll
        if (deviceActions.length === 0) {
          const isExplicitTapToo = /(?:اضغط|اضغطي|دوس|دوسي|انقر|انقري|اكبس|اكبسي|كليك|tap|click)/i.test(normalizedPrompt);
          const searchMatch = normalizedPrompt.match(
            /(?:ابحثي|ابحث|دوري|دورلي|دور|فتشي|فتش|\bsearch\b)(?:\s+(?:لي|لنا))?(?:\s+(?:في|على|علي|بـ|ب|in)\s+(?:اليوتيوب|يوتيوب|youtube|بلاي\s*سطور|بلاي\s*ستور|متجر\s*بلاي|المتجر|جوجل|قوقل|google|المتصفح|متصفح|كروم|chrome|الويب|التطبيق))?(?:\s+(?:عن|على|علي|for))?\s+(.+)$/i
          );
          if (searchMatch && searchMatch[1] && !isExplicitTapToo) {
            const extractedQuery = searchMatch[1]
              .replace(/\s+(?:في|على|علي|بـ|ب)\s*(?:اليوتيوب|يوتيوب|youtube|بلاي\s*سطور|بلاي\s*ستور|متجر\s*بلاي|المتجر|جوجل|قوقل|google|المتصفح|متصفح|كروم|chrome|الويب|التطبيق)\s*$/i, '')
              .replace(/^(?:عن|على|علي|for)\s+/i, '')
              .trim();
            if (extractedQuery.length >= 1 && extractedQuery.length <= 120) {
              deviceActions.push({ action: 'search', text: extractedQuery });
              finalJoinedReply = `أبحث الآن عن «${extractedQuery}» وأضغط على زر البحث.`;
              finalReplies = [finalJoinedReply];
            }
          }
          if (deviceActions.length === 0 && !isExplicitTapToo) {
            if (/(?:(?:انزل|انزلي|اسحب|اسحبي|مرر|مرري)\s*(?:لي\s*)?(?:للاسفل|الاسفل|اسفل|لتحت|تحت)|scroll\s*down)/i.test(normalizedPrompt)) {
              deviceActions.push({ action: 'scroll_down' });
              finalJoinedReply = 'أمرر للأسفل الآن.';
              finalReplies = [finalJoinedReply];
            } else if (/(?:(?:اطلع|اطلعي|اسحب|اسحبي|مرر|مرري)\s*(?:لي\s*)?(?:للاعلى|الاعلى|اعلى|لفوق|فوق)|scroll\s*up)/i.test(normalizedPrompt)) {
              deviceActions.push({ action: 'scroll_up' });
              finalJoinedReply = 'أمرر للأعلى الآن.';
              finalReplies = [finalJoinedReply];
            } else if (/(?:(?:اسحب|اسحبي|مرر|مرري|روح|روحي)\s*(?:لي\s*)?(?:لليمين|اليمين|يمين)|scroll\s*right)/i.test(normalizedPrompt)) {
              deviceActions.push({ action: 'scroll_right' });
              finalJoinedReply = 'أمرر لليمين الآن.';
              finalReplies = [finalJoinedReply];
            } else if (/(?:(?:اسحب|اسحبي|مرر|مرري|روح|روحي)\s*(?:لي\s*)?(?:لليسار|اليسار|يسار)|scroll\s*left)/i.test(normalizedPrompt)) {
              deviceActions.push({ action: 'scroll_left' });
              finalJoinedReply = 'أمرر لليسار الآن.';
              finalReplies = [finalJoinedReply];
            }
          }
        }
      }

      if (skydiveOverlay && Array.isArray(screenSnapshot?.nodes) && screenSnapshot.nodes.length > 0) {
        // Resolve Set-of-Mark elementId (#N) directly to exact node center coordinates (zero extra latency!)
        const sw = Math.max(1, Number(screenSnapshot.screenWidth || 0));
        const sh = Math.max(1, Number(screenSnapshot.screenHeight || 0));
        for (const act of deviceActions) {
          const actType = String(act.action || '').toLowerCase();
          if (!['tap', 'tap_text', 'double_tap', 'long_press'].includes(actType)) continue;
          const elId = Number(act.elementId);
          if (!Number.isFinite(elId) || elId <= 0) continue;
          const matchedNode = screenSnapshot.nodes.find((n, idx) => (typeof n?.order === 'number' ? n.order : idx + 1) === Math.floor(elId));
          if (!matchedNode) continue;
          const cx = Number(matchedNode.centerX || 0);
          const cy = Number(matchedNode.centerY || 0);
          const xn = typeof matchedNode.xNorm === 'number' ? matchedNode.xNorm : sw > 1 && cx > 0 ? Math.round((cx / sw) * 1000) : NaN;
          const yn = typeof matchedNode.yNorm === 'number' ? matchedNode.yNorm : sh > 1 && cy > 0 ? Math.round((cy / sh) * 1000) : NaN;
          if (cx > 0 && cy > 0) {
            act.x = Math.round(cx);
            act.y = Math.round(cy);
          }
          if (Number.isFinite(xn) && Number.isFinite(yn)) {
            act.xNorm = xn;
            act.yNorm = yn;
          }
          if (!act.text && (matchedNode.text || matchedNode.desc)) {
            act.text = String(matchedNode.text || matchedNode.desc).slice(0, 60);
          }
          if (actType === 'tap_text') {
            act.action = 'tap';
          }
          act.needsZoomRefine = false;
          act.groundSource = 'element_id';
        }
      }

      const numericSkydiveStep = Math.max(1, Math.floor(Number(skydiveStep) || 1));
      const numericSkydiveMax = Math.max(1, Math.floor(Number(skydiveMaxSteps) || 1));
      const prevActionLogStrings = Array.isArray(skydivePreviousActions)
        ? skydivePreviousActions.filter((entry): entry is string => typeof entry === 'string')
        : [];
      const hasPendingSearchSubmit = prevActionLogStrings.some((s) => s.includes('BUT search/enter'));
      const prevSucceededActionKeys = new Set<string>();
      for (const entry of prevActionLogStrings) {
        if (!entry.includes('-> ok') || entry.includes('BUT search/enter') || entry.includes('screenChanged=false')) {
          continue;
        }
        const m = entry.match(/step\s+\d+:\s*([a-z_]+)\(([^)]*)\)\s*->\s*ok/i);
        if (m) {
          prevSucceededActionKeys.add(`${m[1].trim().toLowerCase()}|${m[2].trim().toLowerCase()}`);
        }
      }
      const prevAlreadySucceededAnyNonReadOnly = prevActionLogStrings.some((s) => {
        if (!s.includes('-> ok') || s.includes('BUT search/enter')) return false;
        const m = s.match(/step\s+\d+:\s*([a-z_]+)\(/i);
        if (!m) return false;
        return !['status', 'read_screen', 'screenshot', 'wait', 'scroll_down', 'scroll_up', 'scroll_left', 'scroll_right'].includes(
          m[1].trim().toLowerCase()
        );
      });
      const exactSingleIntent = skydiveOverlay ? detectSingleSkydiveIntent(effectivePrompt) : null;
      const isGoalSingleStep = isSingleStepAndroidGoal(effectivePrompt) || exactSingleIntent !== null;

      if (skydiveOverlay && validLiveFrame && !reqAbortController.signal.aborted) {
        const isVisualDescriptionTarget =
          /(?:فيديو|مقطع|شورت|سورتش|ريل|صوره|صورة|اللي\s+فيه|فيه\s+|مكتوب|كاتب|نظار|رجال|شخص|احمر|أحمر|اخضر|أخضر|ازرق|أزرق|اصفر|أصفر|اسود|أسود|ابيض|أبيض|برتقالي|داكن|فاتح|مظهر|ليلي|نهاري|اول\s+واحد|ثاني|ثالث|رابع|اليمين|اليسار|الاعلى|الأعلى|الاسفل|الأسفل)/.test(
            normalizedPrompt
          );
        const snapNodesList = Array.isArray(screenSnapshot?.nodes) ? screenSnapshot.nodes : [];

        for (const act of deviceActions) {
          const actType = String(act.action || '').toLowerCase();
          if (['tap', 'tap_text', 'double_tap', 'long_press'].includes(actType)) {
            const resolvedByElementId = Number(act.elementId) > 0 && hasUsableCoords(act);
            if (resolvedByElementId) continue;
            const targetHint = String(act.text || act.note || effectivePrompt).trim();
            const tNorm = targetHint.toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').trim();
            const existsInTree =
              tNorm.length > 0 &&
              snapNodesList.some((n) => {
                const combined = `${n?.text || ''} ${n?.desc || ''} ${n?.hint || ''}`
                  .toLowerCase()
                  .replace(/[أإآ]/g, 'ا')
                  .replace(/ة/g, 'ه')
                  .replace(/ى/g, 'ي');
                return combined.includes(tNorm);
              });
            const shouldVerifyVisually =
              !hasUsableCoords(act) ||
              (actType === 'tap_text' && !existsInTree) ||
              (isVisualDescriptionTarget && !existsInTree) ||
              (targetHint.length >= 2 && !existsInTree);
            if (shouldVerifyVisually && targetHint) {
              const g = await groundTargetOnLiveFrame(targetHint, effectivePrompt, 0.25);
              if (g.found && g.xNorm !== undefined && g.yNorm !== undefined) {
                act.xNorm = g.xNorm;
                act.yNorm = g.yNorm;
                act.needsZoomRefine = g.needsZoomRefine === true;
                act.groundSource = 'vision';
                if (g.boxW && g.boxW > 0) act.boxW = g.boxW;
                if (g.boxH && g.boxH > 0) act.boxH = g.boxH;
                if (!act.text && g.matchedLabel) act.text = g.matchedLabel;
                if (actType === 'tap_text' && !existsInTree) {
                  act.action = 'tap';
                }
              }
            }
          }
        }

        // Rescue false "not found" refusals (including "ما قدرت ألقى زر داكن/فاتح" / video misses),
        // blocked off-app hallucinations, and missed tap/search requests —
        // BUT NEVER invent a blind rescue tap after a single-step request already succeeded!
        const looksLikeTapRequest = /(?:اضغط|اضغطي|دوس|دوسي|انقر|انقري|اكبس|اكبسي|كليك|اختار|اختاري|فعل|فعلي|بدل|بدلي|حول|حولي|داكن|فاتح|مظهر|ليلي|نهاري|شغل|شغلي|افتح|افتحي|طق|طقي|فيديو|مقطع|شورت|سورتش|ريل|زر|\btap\b|\bclick\b|\bpress\b|\bplay\b)/i.test(
          normalizedPrompt
        );
        const looksLikeNotFoundReply = /(?:لم\s*اتمكن|لم\s*أتمكن|لم\s*اجد|لم\s*أجد|لا\s*يوجد|لا\s*اجد|لا\s*أجد|غير\s*موجود|غير\s*ظاهر|تعذر\s*العثور|تعذرت|ما\s*لقيت|ما\s*قدرت\s*القى|ما\s*قدرت\s*ألقى|مش\s*موجود|مو\s*موجود|ما\s*في\s*زر|مافي\s*زر|لا\s*ارى|لا\s*أرى|ما\s*اشوف|ما\s*أشوف|لا\s*استطيع|لا\s*أستطيع|بذلك\s*الاسم|بذالك\s*الاسم|وين\s*تقصد|اين\s*تقصد|أين\s*تقصد|متجر\s*بلاي)/i.test(
          finalJoinedReply
        );
        const isPureQuestion = /^[؟?]|\b(?:ما هو|ما هي|وش هو|وش هي|ليش|لماذا|كيف|اشرح)\b/i.test(normalizedPrompt) && !looksLikeTapRequest;
        const blockRescueAfterSingleSuccess = isGoalSingleStep && prevAlreadySucceededAnyNonReadOnly && !hasPendingSearchSubmit;
        if (
          deviceActions.length === 0 &&
          !isPureQuestion &&
          !blockRescueAfterSingleSuccess &&
          !prevAlreadySucceededAnyNonReadOnly &&
          (looksLikeTapRequest || looksLikeNotFoundReply || skydiveBlockedLeavingAction)
        ) {
          const g = await groundTargetOnLiveFrame(effectivePrompt, effectivePrompt, 0.24);
          if (g.found && g.xNorm !== undefined && g.yNorm !== undefined) {
            const label = g.matchedLabel || 'العنصر المطلوب';
            deviceActions.push({
              action: 'tap',
              xNorm: g.xNorm,
              yNorm: g.yNorm,
              text: label,
              needsZoomRefine: g.needsZoomRefine === true,
              groundSource: 'vision',
              ...(g.boxW && g.boxW > 0 ? { boxW: g.boxW } : {}),
              ...(g.boxH && g.boxH > 0 ? { boxH: g.boxH } : {}),
            });
            finalJoinedReply = `أضغط الآن على «${label}».`;
            finalReplies = [finalJoinedReply];
          } else if (skydiveBlockedLeavingAction) {
            finalJoinedReply = 'ما قدرت ألقى هذا العنصر في الشاشة الحالية، ولن أخرج من هذا التطبيق.';
            finalReplies = [finalJoinedReply];
          }
        }
      }

      if (skydiveOverlay) {
        console.log(
          `[Skydive] app=${String(screenSnapshot?.appPackage || 'unknown')} mode=${String(screenSnapshot?.frameMode || 'accessibility_snapshot')} nodes=${Array.isArray(screenSnapshot?.nodes) ? screenSnapshot.nodes.length : 0} liveFrame=${validLiveFrame ? `ok(${validLiveFrame.data.length}ch)` : 'MISSING'} shotStatus=${String(screenSnapshot?.screenshotStatus || 'none')} actions=${deviceActions.length}`
        );
      }

      // In Skydive mode, NEVER leak fenced code/script dumps into the user's overlay reply!
      if (skydiveOverlay && /```/.test(finalJoinedReply)) {
        const stripped = finalJoinedReply.replace(/```[\s\S]*?```/g, '').replace(/\s+/g, ' ').trim();
        finalJoinedReply = stripped.slice(0, 140) || (deviceActions.length > 0 ? 'نفّذت المطلوب على الشاشة.' : 'قولي لي وش أضغط أو أفتح على الشاشة.');
        finalReplies = [finalJoinedReply];
      }

      const prevFailureEntries = prevActionLogStrings.filter((entry) =>
        /(?:->\s*failed|text node not found|NOT ON CURRENT VISIBLE SCREEN)/i.test(entry)
      );
      const lastTwoPrevEntries = prevActionLogStrings.slice(-2);
      const prevTwoConsecutiveFailures =
        lastTwoPrevEntries.length >= 2 &&
        lastTwoPrevEntries.every((entry) =>
          /(?:->\s*failed|text node not found|NOT ON CURRENT VISIBLE SCREEN)/i.test(entry)
        );
      // Filter out any mutating action that already succeeded earlier in this same Skydive turn
      if (skydiveOverlay && prevSucceededActionKeys.size > 0 && deviceActions.length > 0) {
        const filteredActions = deviceActions.filter((a) => {
          const actName = String(a.action || '').trim().toLowerCase();
          if (['status', 'read_screen', 'screenshot', 'wait'].includes(actName)) return true;
          const targetKey = String(a.text || a.packageName || '').trim().slice(0, 32).toLowerCase();
          const sigKey = `${actName}|${targetKey}`;
          if (prevSucceededActionKeys.has(sigKey)) return false;
          if (prevSucceededActionKeys.has(buildAndroidActionSignature(a as Record<string, unknown>))) return false;
          return true;
        });
        if (filteredActions.length !== deviceActions.length) {
          deviceActions.splice(0, deviceActions.length, ...filteredActions);
        }
      }
      // Exact single-intent lock: if the user asked for ONE exact action (e.g. "اضغطي على هذا الزر")
      // and the model proposed multiple actions in the same turn, keep ONLY the single matching action!
      if (skydiveOverlay && exactSingleIntent && deviceActions.length > 1) {
        const matchIdx = deviceActions.findIndex((a) =>
          doesActionFulfillSingleIntent(exactSingleIntent, String(a.action || ''))
        );
        if (matchIdx >= 0) {
          const singleAct = deviceActions[matchIdx];
          deviceActions.splice(0, deviceActions.length, singleAct);
        }
      }
      // If a matching single-intent action ALREADY succeeded earlier, do NOT execute any extra action!
      const prevAlreadyFulfilledSingleIntent =
        exactSingleIntent !== null &&
        prevActionLogStrings.some((s) => {
          if (!s.includes('-> ok') || s.includes('BUT search/enter')) return false;
          const m = s.match(/step\s+\d+:\s*([a-z_]+)\(/i);
          return m ? doesActionFulfillSingleIntent(exactSingleIntent, m[1]) : false;
        });
      if (skydiveOverlay && prevAlreadyFulfilledSingleIntent && !hasPendingSearchSubmit) {
        deviceActions.splice(0, deviceActions.length);
        finalJoinedReply = buildStopReasonSummaryAr('single_shot_completed');
        finalReplies = [finalJoinedReply];
      }
      const proposedFulfillsSingleIntent =
        exactSingleIntent !== null &&
        deviceActions.some((a) => doesActionFulfillSingleIntent(exactSingleIntent, String(a.action || '')));
      const launchedAppOnFirstStep =
        numericSkydiveStep === 1 &&
        deviceActions.some((a) =>
          ['launch', 'launch_app', 'open_browser', 'open_url'].includes(String(a.action || '').toLowerCase())
        );
      const hasMultiStepConnector =
        /(?:\s(?:ثم|بعدين|بعدها|وبعدين|وبعدها)\s|\sو(?:اضغط|اضغطي|اكتب|اكتبي|ابحث|ابحثي|دوس|دوسي|شغل|شغلي|مرر|مرري|اسحب|اسحبي|اختار|اختاري|ادخل|ادخلي|ارسل|ارسلي)|\b(?:then|and then|and tap|and click|and type|and search|and press)\b)/i.test(
          effectivePrompt
        );
      const performedTerminalSingleAction = deviceActions.some((a) => {
        const act = String(a.action || '').toLowerCase();
        return [
          'launch',
          'launch_app',
          'open_browser',
          'open_url',
          'open_settings',
          'quick_settings',
          'open_app_drawer',
          'search',
          'submit',
          'search_key',
          'tap',
          'tap_text',
          'double_tap',
          'long_press',
          'text',
        ].includes(act);
      });
      const prevAlreadySucceededNonSearchSubmit = prevActionLogStrings.some(
        (s) => s.includes('-> ok') && !s.includes('BUT search/enter') && !s.includes('screenChanged=false')
      );
      // Hard stop gate: once a single-step request has executed its exact target action (now or previously),
      // STOP immediately so Nawa can NEVER keep clicking random buttons or ruin what she just did!
      const isSingleStepActionDone =
        (proposedFulfillsSingleIntent ||
          prevAlreadyFulfilledSingleIntent ||
          ((performedTerminalSingleAction || prevAlreadySucceededNonSearchSubmit) &&
            !hasMultiStepConnector &&
            (isGoalSingleStep || !/(?:مجلد|فولدر|folder)/i.test(effectivePrompt)))) &&
        !hasPendingSearchSubmit;
      const stoppedDueToRepeatedFailures = prevTwoConsecutiveFailures && prevFailureEntries.length >= 2;
      if (skydiveOverlay && stoppedDueToRepeatedFailures) {
        deviceActions.splice(0, deviceActions.length);
        finalJoinedReply = buildStopReasonSummaryAr('consecutive_failures');
        finalReplies = [finalJoinedReply];
      }
      const skydiveDone = skydiveOverlay
        ? numericSkydiveStep >= numericSkydiveMax ||
          stoppedDueToRepeatedFailures ||
          deviceActions.length === 0 ||
          isSingleStepActionDone ||
          (!wantsSkydiveContinue && !(launchedAppOnFirstStep && hasMultiStepConnector))
        : true;

      res.json({
        reply: finalJoinedReply,
        replies: finalReplies,
        sources: webSources.length > 0 ? webSources.slice(0, 6) : undefined,
        toolOutputs:
          hasTools ||
          externalLinks.length > 0 ||
          (toolOutputs.overlordCommands?.length ?? 0) > 0 ||
          (toolOutputs.externalAppLaunches?.length ?? 0) > 0 ||
          (toolOutputs.selfEditEvents?.length ?? 0) > 0 ||
          (toolOutputs.scheduledMessages?.length ?? 0) > 0
            ? toolOutputs
            : undefined,
        externalAppLaunches:
          !skydiveOverlay && extracted.externalAppLaunches.length > 0
            ? extracted.externalAppLaunches
            : undefined,
        deviceActions: deviceActions.length > 0 ? deviceActions : undefined,
        ...(skydiveOverlay ? { skydiveDone, ...(exactSingleIntent ? { exactSingleIntent } : {}) } : {}),
        externalSessionId: activeExtSessionId,
        externalBrowserSync: undefined,
        clearActiveExternalUrl: shouldClearActiveExternalUrl || undefined,
        clearExternalAppSession: shouldClearExternalAppSession || undefined,
        intentRoute: intentDecision.route,
        recallInfo: topHint
          ? {
              matchType: topHint.matchType,
              matchedKey: topHint.entry.key,
              score: topHint.score,
            }
          : null,
      });
    } catch (error) {
      if (isRequestAbortedError(error) || reqAbortController.signal.aborted || res.writableEnded) {
        if (!res.writableEnded) {
          res.status(499).end();
        }
        return;
      }
      if (fallbackMemoryHintText) {
        res.json({
          reply: fallbackMemoryHintText,
          externalSessionId: normalizeExtSessionId((req.body as { externalSessionId?: string })?.externalSessionId),
          recallInfo: null,
        });
        return;
      }
      if (fallbackExternalUrls.length > 0) {
        const directUrl = fallbackExternalUrls[0];
        res.json({
          reply: `أضفت لك رابط الفتح المباشر في متصفح هاتفك الخارجي:\n${directUrl}`,
          toolOutputs: {
            apps: [],
            previewCommands: [],
            datasets: [],
            files: [],
            externalLinks: [
              {
                id: `ext-fb-${Date.now()}`,
                url: directUrl,
                title: 'فتح الرابط في المتصفح',
              },
            ],
          },
          externalSessionId: normalizeExtSessionId((req.body as { externalSessionId?: string })?.externalSessionId),
          recallInfo: null,
        });
        return;
      }
      const mapped = mapApiError(error);
      res.status(mapped.status).json({ error: mapped.message });
    } finally {
      res.off('close', onClientClose);
      if (ai) {
        for (const fileName of uploadedFileNames) {
          void ai.files.delete({ name: fileName }).catch(() => {});
        }
      }
    }
  });

  app.post('/api/skydive/refine-tap', async (req: Request, res: Response) => {
    const abortController = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) abortController.abort();
    };
    res.on('close', onClose);
    try {
      const {
        cropBase64 = '',
        mimeType = 'image/jpeg',
        targetLabel = '',
        userPrompt = '',
      } = req.body as {
        cropBase64?: string;
        mimeType?: string;
        targetLabel?: string;
        userPrompt?: string;
      };
      const cleaned = String(cropBase64 || '').replace(/^data:[^;]+;base64,/, '').trim();
      if (!cleaned || cleaned.length < 200 || cleaned.length > 3_800_000) {
        res.status(400).json({ found: false, error: 'invalid_crop' });
        return;
      }
      const safeMime = /^image\/(jpeg|jpg|png|webp)$/i.test(String(mimeType || '')) ? String(mimeType).replace('image/jpg', 'image/jpeg') : 'image/jpeg';
      const safeTarget = String(targetLabel || '').trim().slice(0, 120);
      const safePrompt = String(userPrompt || '').trim().slice(0, 260);
      const ai = getGeminiClient();
      const refinePrompt = [
        'You are a sub-pixel precision UI tap refiner for Android.',
        'This image is a MAGNIFIED ZOOMED CROP (2.4x–3.2x zoom) around a candidate button, icon, toggle, or text link.',
        'There is a fine teal 0..1000 coordinate ruler along the TOP edge (X), LEFT edge (Y), and RIGHT edge (Y), plus faint dashed guide hairlines at 250 / 500 / 750.',
        'COMPLETELY IGNORE the ruler ticks, ruler numbers, and dashed guide hairlines — they are measurement aids only.',
        `User request: "${safePrompt || safeTarget}"`,
        safeTarget ? `Target label/hint: "${safeTarget}"` : '',
        'Task: Locate the exact SMALL button, icon, glyph, toggle, close "×", menu "⋮", gear, language chip, or text inside THIS magnified crop.',
        'Return tight bounding box "box_2d": [ymin, xmin, ymax, xmax] in 0..1000 relative to THIS magnified crop image wrapping ONLY the visible button/icon/text glyph (NO empty padding or neighbor labels above/below!), and its EXACT dead center "xNorm", "yNorm" in 0..1000.',
        'Double-check your center against the teal TOP ruler (X) AND both LEFT/RIGHT rulers (Y) so the tap hits dead-center vertically and horizontally on the actual visual icon/text pixels (NOT above, below, or on empty margin!).',
        'If the requested target is genuinely NOT visible inside this zoomed crop, return {"found": false}.',
        'Output ONLY strict JSON: {"found": boolean, "box_2d": [ymin, xmin, ymax, xmax], "xNorm": number, "yNorm": number, "confidence": number, "matchedLabel": string}',
      ]
        .filter(Boolean)
        .join('\n');

      const runRefine = (modelName: string) =>
        ai.models.generateContent({
          model: modelName,
          contents: [
            {
              role: 'user',
              parts: [
                { inlineData: { data: cleaned, mimeType: safeMime } },
                { text: refinePrompt },
              ],
            },
          ],
          config: {
            responseMimeType: 'application/json',
            temperature: 0.0,
            mediaResolution: MediaResolution.MEDIA_RESOLUTION_HIGH,
          },
        });

      const parseRefine = (rawText: string) => {
        const parsed = safeParseGeminiJson<Record<string, unknown>>(rawText, {});
        if (!parsed || parsed.found !== true) return { found: false as const };
        let xn = Number(parsed.xNorm);
        let yn = Number(parsed.yNorm);
        let boxW = 0;
        let boxH = 0;
        const box = Array.isArray(parsed.box_2d) && parsed.box_2d.length === 4 ? parsed.box_2d.map(Number) : null;
        if (box && box.every((v) => Number.isFinite(v))) {
          let [ymin, xmin, ymax, xmax] = box;
          const maxVal = Math.max(ymin, xmin, ymax, xmax);
          if (maxVal > 0 && maxVal <= 1) {
            ymin *= 1000; xmin *= 1000; ymax *= 1000; xmax *= 1000;
          }
          if (xmax > xmin && ymax > ymin) {
            xn = (xmin + xmax) / 2;
            yn = (ymin + ymax) / 2;
            boxW = xmax - xmin;
            boxH = ymax - ymin;
          }
        }
        const conf = Number(parsed.confidence ?? 0.7);
        if (!Number.isFinite(xn) || !Number.isFinite(yn)) return { found: false as const };
        if (xn > 0 && xn <= 1) xn *= 1000;
        if (yn > 0 && yn <= 1) yn *= 1000;
        if (xn < 3 || xn > 997 || yn < 3 || yn > 997 || conf < 0.45) return { found: false as const };
        return {
          found: true as const,
          xNorm: Math.round(xn),
          yNorm: Math.round(yn),
          boxW: Math.round(boxW),
          boxH: Math.round(boxH),
          confidence: conf,
          matchedLabel: typeof parsed.matchedLabel === 'string' ? parsed.matchedLabel.trim().slice(0, 48) : safeTarget,
        };
      };

      try {
        const firstResp = await withAttemptTimeout(runRefine(FAST_RELIABLE_MODEL), 8_000, abortController.signal);
        const firstParsed = parseRefine(firstResp.text || '');
        if (firstParsed.found) {
          res.json(firstParsed);
          return;
        }
      } catch (err) {
        if (isRequestAbortedError(err) || abortController.signal.aborted) {
          if (!res.writableEnded) res.status(499).end();
          return;
        }
      }

      const secondResp = await withAttemptTimeout(runRefine(SECONDARY_MODEL), 8_500, abortController.signal);
      res.json(parseRefine(secondResp.text || ''));
    } catch (error) {
      if (isRequestAbortedError(error) || abortController.signal.aborted) {
        if (!res.writableEnded) res.status(499).end();
        return;
      }
      res.json({ found: false });
    } finally {
      res.off('close', onClose);
    }
  });

  app.post('/api/live-turn', async (req: Request, res: Response) => {
    try {
      const ai = getGeminiClient();
      const {
        videoBase64 = '',
        videoMimeType = 'video/webm',
        frameBase64 = '',
        mimeType = 'image/jpeg',
        prompt = '',
        sourceLabel = 'البث المباشر الحي',
        history = [],
        memoryEntries = [],
        crossConversationContext = '',
        liveContext = '',
        artifactsContext = '',
        isProactiveCheck = false,
      } = req.body as {
        videoBase64?: string;
        videoMimeType?: string;
        frameBase64?: string;
        mimeType?: string;
        prompt?: string;
        sourceLabel?: string;
        history?: Array<{ role: 'user' | 'model'; text: string }>;
        memoryEntries?: MemoryEntry[];
        crossConversationContext?: string;
        liveContext?: string;
        artifactsContext?: string;
        isProactiveCheck?: boolean;
      };

      const safeVideo = typeof videoBase64 === 'string' ? videoBase64.trim() : '';
      const safeFrame = typeof frameBase64 === 'string' ? frameBase64.trim() : '';
      const cleanPrompt = typeof prompt === 'string' ? prompt.trim() : '';
      if (!safeVideo && !safeFrame && !cleanPrompt) {
        res.status(400).json({ error: 'مطلوب مقطع بث فيديو مباشر أو سؤال.' });
        return;
      }

      const safeEntries = Array.isArray(memoryEntries) ? memoryEntries : [];
      const systemInstruction = buildSystemInstruction(
        safeEntries,
        { exactMatch: null, hints: [] },
        typeof crossConversationContext === 'string'
          ? crossConversationContext.slice(0, 8000)
          : '',
        typeof liveContext === 'string' ? liveContext.slice(0, 4000) : '',
        typeof artifactsContext === 'string'
          ? artifactsContext.slice(0, 10000)
          : ''
      );

      const recentHistory: Content[] = normalizeGeminiHistory(
        Array.isArray(history) ? history.slice(-14) : []
      );

      const promptInstructionText = isProactiveCheck
        ? `[بث فيديو حي متواصل من ${sourceLabel} — تشاهدين الحركة والأحداث مباشرة سواء داخل نواة أو عبر شاشة الجهاز خارج التطبيق مثل تيك توك أو الكاميرا الخلفية]: شاهدي ما يحدث في هذا البث المباشر. إذا ظهر حدث أو محتوى جديد مهم يستحق التعليق أو المساعدة، تحدثي بجملة أو جملتين طبيعيتين ومباشرتين بالعربية؛ وإن لم يستجد شيء يستدعي التدخل فأجيبي فقط بكلمة [صمت].`
        : `[بث فيديو حي نشط من ${sourceLabel}]: ${cleanPrompt || 'علّقي باختصار ووضوح على ما تشاهدينه في البث المباشر الآن.'}`;

      const parts: Part[] = [];
      if (safeVideo) {
        parts.push({
          inlineData: {
            data: safeVideo,
            mimeType: videoMimeType.startsWith('video/')
              ? videoMimeType.split(';')[0]
              : 'video/webm',
          },
        });
      } else if (safeFrame) {
        parts.push({
          inlineData: {
            data: safeFrame,
            mimeType: mimeType.startsWith('image/') ? mimeType : 'image/jpeg',
          },
        });
      }
      parts.push({ text: promptInstructionText });

      let response;
      try {
        response = await generateWithRetry((model) =>
          ai.models.generateContent({
            model,
            contents: [...recentHistory, { role: 'user', parts }],
            config: {
              systemInstruction,
            },
          })
        );
      } catch (liveErr) {
        if (safeVideo && safeFrame) {
          const fallbackParts: Part[] = [
            {
              inlineData: {
                data: safeFrame,
                mimeType: mimeType.startsWith('image/') ? mimeType : 'image/jpeg',
              },
            },
            { text: promptInstructionText },
          ];
          response = await generateWithRetry((model) =>
            ai.models.generateContent({
              model,
              contents: [...recentHistory, { role: 'user', parts: fallbackParts }],
              config: {
                systemInstruction,
              },
            })
          );
        } else {
          throw liveErr;
        }
      }

      const rawReply = extractGeminiResponseInfo(response).text;
      const silent = isProactiveCheck && (!rawReply || rawReply.includes('[صمت]'));
      res.json({
        reply: silent ? '' : rawReply,
        silent,
      });
    } catch (error) {
      const mapped = mapApiError(error);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  app.post('/api/proactive', async (req: Request, res: Response) => {
    const reqAbortController = new AbortController();
    const onResClose = () => {
      if (!res.writableFinished) {
        reqAbortController.abort('client_closed');
      }
    };
    res.on('close', onResClose);

    try {
      const ai = getGeminiClient();
      const {
        reason = 'new_conversation',
        conversationTitle = 'محادثة جديدة',
        recentMessages = [],
        memoryEntries = [],
        crossConversationContext = '',
        liveContext = '',
        activityContext = '',
        overlordContext = '',
        externalAppSessionContext = '',
        recentAssistantReplies = [],
        awayDurationText = '',
        topic = '',
      } = req.body as {
        reason?: string;
        conversationTitle?: string;
        recentMessages?: Array<{ role: 'user' | 'model'; text: string }>;
        memoryEntries?: MemoryEntry[];
        crossConversationContext?: string;
        liveContext?: string;
        activityContext?: string;
        overlordContext?: string;
        externalAppSessionContext?: string;
        recentAssistantReplies?: string[];
        awayDurationText?: string;
        topic?: string;
      };

      let safeEntries = Array.isArray(memoryEntries) ? memoryEntries : [];
      if (safeEntries.length === 0) {
        const latestAgent = Object.values(readAgentsStore())
          .filter((r) => Array.isArray(r?.entries) && r.entries.length > 0)
          .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
        if (latestAgent) {
          safeEntries = latestAgent.entries;
        }
      }
      const safeCrossContext =
        typeof crossConversationContext === 'string'
          ? crossConversationContext.slice(0, 10000)
          : '';
      const safeLiveContext =
        typeof liveContext === 'string' ? liveContext.slice(0, 4000) : '';
      const safeProactiveReplies = Array.isArray(recentAssistantReplies)
        ? recentAssistantReplies.filter((s): s is string => typeof s === 'string' && s.trim().length > 0).slice(-8)
        : [];
      const proactiveAntiRepeat = buildAntiRepetitionBlock(safeProactiveReplies);
      const extraProactiveContext = [
        safeLiveContext,
        typeof activityContext === 'string' ? activityContext.trim() : '',
        typeof overlordContext === 'string' ? overlordContext.trim() : '',
        typeof externalAppSessionContext === 'string' ? externalAppSessionContext.trim() : '',
        proactiveAntiRepeat,
        '### قاعدة خصوصية المحادثات الجديدة والفيديو: لا تذكري أبداً أي فيديو من محادثة سابقة في هذه المحادثة إلا إذا بدأ المستخدم الحديث عنه أولاً.',
        '### يمكنكِ إرسال رسالة واحدة أو عدة رسائل متتالية طبيعية باستخدام [[SPLIT_MSG]] حسب ما ترينه مناسباً.',
      ]
        .filter(Boolean)
        .join('\n\n');

      const vaultRecall = queryMemoryVault(conversationTitle || '', 10);
      const vaultBlock = formatLongTermMemoryBlock(vaultRecall.memories, vaultRecall.digests);
      const systemInstruction = buildSystemInstruction(
        safeEntries,
        { exactMatch: null, hints: [] },
        [vaultBlock, safeCrossContext].filter(Boolean).join('\n\n'),
        extraProactiveContext
      );

      const historyContents: Content[] = normalizeGeminiHistory(
        Array.isArray(recentMessages) ? recentMessages.slice(-14) : []
      );

      const situationGuidance =
        reason === 'returned_from_background'
          ? `المستخدم كان قد خرج أو انتقل لتطبيق آخر${
              awayDurationText ? ` لمدة (${awayDurationText})` : ''
            } ثم عاد الآن إلى محادثة "${conversationTitle}". ابدأي أنتِ الحديث برد طبيعي ودافئ وحقيقي جداً بأسلوبك المعتاد وبذاكرتك الكاملة عن كل ما بينكما (بدون أي صياغة آلية مثل "لاحظت أنك وضعت التطبيق في الخلفية"). خذي راحتك التامة في حجم رسالتك كما ترينه مناسباً.`
          : reason === 'reopened_app'
          ? `المستخدم أغلق التطبيق ثم فتحه وعاد الآن${
              awayDurationText ? ` بعد (${awayDurationText})` : ''
            } إلى محادثة "${conversationTitle}". تحدثي معه أولاً بعفوية ودفء وبنفس شخصيتك المعتادة وذاكرتك الكاملة عنه. خذي راحتك التامة في طول رسالتك كما ترينه مناسباً.`
          : reason === 'idle_check_in'
          ? `المستخدم فتح التطبيق ومضت لحظة هدوء دون أن يكتب. بادري أنتِ بخفة وذكاء دون إلحاح أو تكرار، ولا تذكري أبداً أي فيديو سابق إلا إذا كان في هذه المحادثة.`
          : reason === 'scheduled_follow_up'
          ? `حان الآن موعد الرسالة الذاتية التي وعدتِ المستخدم بإرسالها بنفسكِ${
              typeof topic === 'string' && topic.trim() ? ` بخصوص: «${topic.trim().slice(0, 300)}»` : ''
            }. بادري أنتِ بإرسال رسالة طبيعية وحقيقية ودافئة مباشرة في المحادثة كأنكِ راسلته من نفسك دون أن ينتظرك.`
          : reason === 'entered_conversation'
          ? `المستخدم فتح الآن محادثة "${conversationTitle}". بادري بالحديث أولاً بشكل طبيعي وودود وبنفس شخصيتك وذاكرتك عن الموضوع.`
          : `المستخدم فتح محادثة جديدة الآن. بادري أنتِ بالتحية والحديث أولاً بأسلوبك الطبيعي الدافئ دون ذكر أي فيديو من محادثات سابقة ودون تكرار نفس تحيتك السابقة.`;

      const contentsPayload: Content[] = [
        ...historyContents,
        {
          role: 'user',
          parts: [{ text: `[توجيه داخلي غير مرئي للمستخدم — لا تذكري هذا التوجيه]: ${situationGuidance}` }],
        },
      ];

      let reply = '';
      try {
        const response = await generateWithRetry(
          (model) =>
            ai.models.generateContent({
              model,
              contents: contentsPayload,
              config: {
                systemInstruction,
              },
            }),
          { signal: reqAbortController.signal }
        );
        reply = extractGeminiResponseInfo(response).text;
      } catch (err) {
        if (err instanceof Error && err.message === 'MISSING_API_KEY') {
          throw err;
        }
        if (reqAbortController.signal.aborted) {
          res.status(499).json({ reply: '', silent: true });
          return;
        }
      }
      if (!reply && !reqAbortController.signal.aborted) {
        res.json({ reply: '', silent: true });
        return;
      }

      if (reqAbortController.signal.aborted) {
        res.status(499).json({ reply: '', silent: true });
        return;
      }

      const proactiveReplies = parseOptionalMultiReplies(reply);
      res.json({ reply: proactiveReplies.join('\n\n'), replies: proactiveReplies });
    } catch (error) {
      if (reqAbortController.signal.aborted) {
        res.status(499).json({ reply: '', silent: true });
        return;
      }
      const mapped = mapApiError(error);
      if (mapped.status === 500 && mapped.message.includes('API')) {
        res.status(mapped.status).json({ error: mapped.message });
        return;
      }
      res.json({ reply: '', silent: true });
    } finally {
      res.off('close', onResClose);
    }
  });

  app.post('/api/studio/generate', async (req: Request, res: Response) => {
    try {
      const ai = getGeminiClient();
      const {
        kind,
        prompt = '',
        format = 'py',
      } = req.body as {
        kind?: 'script';
        prompt?: string;
        format?: string;
      };

      const cleanPrompt = typeof prompt === 'string' ? prompt.trim() : '';
      if (!cleanPrompt || !kind) {
        res.status(400).json({ error: 'الوصف ونوع الإنشاء مطلوبان.' });
        return;
      }

      if (kind === 'script') {
        const cleanFmt = format.replace(/^\./, '').toLowerCase() || 'txt';
        const response = await generateWithRetry((model) =>
          ai.models.generateContent({
            model,
            contents: `اكتب سكربتاً أو مستنداً كاملاً ومنظماً بصيغة (.${cleanFmt}) ينفذ المطلوب بدقة واحترافية:\n"${cleanPrompt}"\nإذا كانت الصيغة docx أو pdf أو md أو txt أو rtf فاجعل النص منسقاً وواضحاً، وإذا كانت صيغة برمجية أو بيانات أو ترجمة (.${cleanFmt}) فاكتب الكود أو البنية الكاملة جاهزة للاستخدام المباشر.`,
            config: {
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  filename: { type: Type.STRING },
                  content: { type: Type.STRING },
                },
                required: ['title', 'filename', 'content'],
              },
            },
          })
        );
        const rawScriptText = extractGeminiResponseInfo(response).text;
        const parsed = safeParseGeminiJson<{
          title?: string;
          filename?: string;
          content?: string;
        }>(rawScriptText, {});
        res.json({
          title: parsed.title || cleanPrompt.slice(0, 48),
          filename: parsed.filename || `nawa_output.${cleanFmt}`,
          format: cleanFmt,
          content: parsed.content || '',
        });
        return;
      }

      res.status(400).json({ error: 'نوع الإنشاء غير مدعوم.' });
    } catch (error) {
      const mapped = mapApiError(error);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  app.post('/api/learn-web', async (req: Request, res: Response) => {
    const uploadedFileNames: string[] = [];
    let ai: GoogleGenAI | null = null;
    const reqAbortController = new AbortController();
    const onResClose = () => {
      if (!res.writableFinished) {
        reqAbortController.abort('client_closed');
      }
    };
    res.on('close', onResClose);

    try {
      const aiClient = getGeminiClient();
      ai = aiClient;
      const {
        topicOrUrl = '',
        memoryEntries = [],
        liveContext = '',
        externalSessionId = '',
        attachments = [],
      } = req.body as {
        topicOrUrl?: string;
        memoryEntries?: MemoryEntry[];
        liveContext?: string;
        externalSessionId?: string;
        attachments?: IncomingAttachment[];
      };
      const activeExtSessionId = normalizeExtSessionId(externalSessionId);

      const validAttachments = filterValidAttachments(attachments);
      const cleanInput =
        typeof topicOrUrl === 'string' ? topicOrUrl.trim() : '';

      if (!cleanInput && validAttachments.length === 0) {
        res.status(400).json({ error: 'يرجى إدخال موضوع أو رابط أو إرفاق صورة/فيديو.' });
        return;
      }

      const url = cleanInput ? extractFirstUrl(cleanInput) : null;
      const safeEntries = Array.isArray(memoryEntries) ? memoryEntries : [];
      const safeLiveContext =
        typeof liveContext === 'string' ? liveContext.slice(0, 4000) : '';

      const styleSamples = safeEntries
        .slice(0, 12)
        .map((e) => `- "${e.key}" => "${e.value}"`)
        .join('\n');

      const systemInstruction = [
        'Your personality and response style are not fixed. You must derive your way of speaking from the learned memory stored in localStorage. Prioritize learned responses over generic ones. If a learned response exists for the input, use it as the primary basis for your reply.',
        '',
        'مهمتك الآن هي البحث في الويب أو قراءة الرابط المزود وتحليل أي صور أو مقاطع فيديو مرفقة لاستخلاص معلومات ومفاهيم دقيقة باللغة العربية وتخزينها في الذاكرة المحلية.',
        'اتبع هذا التنسيق بدقة:',
        '1. اكتب أولاً ملخصاً عربياً واضحاً ومنظماً لما تعلمته من المصدر والوسائط المرفقة (بدون حشو).',
        '2. في نهاية ردك مباشرةً، أضف كتلة JSON محصورة بـ ```json ... ``` تحتوي على مصفوفة باسم "pairs" تضم 3 إلى 5 أزواج (key, value) تمثل أهم المفاهيم أو الأسئلة والأجوبة المستخلصة لحفظها في ذاكرة المستخدم:',
        '```json',
        '{"pairs": [{"key": "سؤال أو مصطلح", "value": "إجابة أو تعريف مركز"}]}',
        '```',
        safeLiveContext ? `\nالسياق الزمني والنشاط الفعلي الآن:\n${safeLiveContext}` : '',
        styleSamples
          ? `\nأمثلة من أسلوب المستخدم في الذاكرة الحالية:\n${styleSamples}`
          : '',
      ].join('\n');

      const tools = url ? [{ urlContext: {} }, { googleSearch: {} }] : [{ googleSearch: {} }];
      const hasVideo = validAttachments.some((a) =>
        a.mimeType?.startsWith('video/')
      );

      let promptText = '';
      let fallbackPromptText = '';
      if (validAttachments.length > 0 && cleanInput) {
        promptText = url
          ? `افحص الوسائط المرفقة واقرأ هذا المصدر وابحث في الويب للإجابة واستخراج أهم المفاهيم: ${cleanInput}`
          : `حلّل الصور أو الفيديو المرفق بدقة، وابحث في الويب عن معلومات إضافية مرتبطة به وبالموضوع التالي، ثم لخّص النتائج واستخرج أهم المفاهيم: ${cleanInput}`;
        fallbackPromptText = `حلّل الوسائط المرفقة واشرح الموضوع التالي بدقة واستخرج أهم المفاهيم: ${cleanInput}`;
      } else if (validAttachments.length > 0) {
        promptText = hasVideo
          ? 'حلّل هذا الفيديو المرفق بدقة، وابحث في الويب عن معلومات وخلفيات مرتبطة بما يظهر فيه، ثم لخّص ذلك واستخرج أهم المفاهيم.'
          : 'حلّل هذه الصورة المرفقة بدقة، وابحث في الويب عن معلومات وخلفيات مرتبطة بما يظهر فيها، ثم لخّص ذلك واستخرج أهم المفاهيم.';
        fallbackPromptText = hasVideo
          ? 'حلّل هذا الفيديو المرفق بدقة واشرح محتواه واستخرج أهم المفاهيم.'
          : 'حلّل هذه الصورة المرفقة بدقة واشرح محتواها واستخرج أهم المفاهيم.';
      } else {
        promptText = url
          ? `اقرأ ولخّص محتوى هذا المصدر واستخرج أهم المفاهيم لحفظها في الذاكرة: ${cleanInput}`
          : `ابحث في الويب وتعلّم عن الموضوع التالي، ثم لخّصه واستخرج أهم المفاهيم لحفظها في الذاكرة: ${cleanInput}`;
        fallbackPromptText = `اشرح ولخّص الموضوع التالي بدقة بالاعتماد على معرفتك واستخرج أهم المفاهيم لحفظها في الذاكرة: ${cleanInput}`;
      }

      const mediaParts = await buildMediaParts(
        aiClient,
        validAttachments,
        uploadedFileNames
      );

      let response;
      const shouldUseGrounding = !modelHealthTracker.isSearchGroundingInCooldown();
      try {
        response = await generateWithRetry(
          (model) =>
            aiClient.models.generateContent({
              model,
              contents:
                mediaParts.length > 0
                  ? { parts: [...mediaParts, { text: shouldUseGrounding ? promptText : fallbackPromptText }] }
                  : shouldUseGrounding
                  ? promptText
                  : fallbackPromptText,
              config: shouldUseGrounding
                ? {
                    systemInstruction,
                    tools,
                  }
                : { systemInstruction },
            }),
          { hasRichMedia: mediaParts.length > 0, signal: reqAbortController.signal }
        );
      } catch (toolError) {
        if (reqAbortController.signal.aborted) {
          throw toolError;
        }
        const errText = toolError instanceof Error ? toolError.message : String(toolError);
        const isQuotaOrToolLimit =
          isQuotaOrRateLimitError(toolError) ||
          errText.includes('tool') ||
          errText.includes('grounding');
        if (isQuotaOrRateLimitError(toolError)) {
          modelHealthTracker.markSearchGroundingDegraded();
        }
        if (!isQuotaOrToolLimit) {
          throw toolError;
        }
        response = await generateWithRetry(
          (model) =>
            aiClient.models.generateContent({
              model,
              contents:
                mediaParts.length > 0
                  ? { parts: [...mediaParts, { text: fallbackPromptText }] }
                  : fallbackPromptText,
              config: {
                systemInstruction,
              },
            }),
          { hasRichMedia: mediaParts.length > 0, signal: reqAbortController.signal }
        );
      }

      let rawText = extractGeminiResponseInfo(response).text;
      if (!rawText && !reqAbortController.signal.aborted) {
        try {
          const fallbackRes = await generateWithRetry(
            (model) =>
              aiClient.models.generateContent({
                model,
                contents:
                  mediaParts.length > 0
                    ? { parts: [...mediaParts, { text: fallbackPromptText }] }
                    : fallbackPromptText,
                config: { systemInstruction },
              }),
            { hasRichMedia: mediaParts.length > 0, signal: reqAbortController.signal }
          );
          rawText = extractGeminiResponseInfo(fallbackRes).text;
          if (rawText) {
            response = fallbackRes;
          }
        } catch {
          // ignore
        }
      }
      if (!rawText) {
        res.status(502).json({ error: 'تعذر الحصول على ملخص من الويب، يرجى إعادة المحاولة.' });
        return;
      }

      const parsed = parseWebLearningResponse(rawText);
      const chunks =
        response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];

      const sources: Array<{ title: string; uri: string }> = [];
      const seenUris = new Set<string>();
      for (const chunk of chunks) {
        const web = (chunk as { web?: { uri?: string; title?: string } }).web;
        if (web?.uri && !seenUris.has(web.uri)) {
          seenUris.add(web.uri);
          sources.push({
            title: web.title || web.uri,
            uri: web.uri,
          });
        }
      }

      const externalLinks: ExternalLinkItem[] = [];
      const seenExternal = new Set<string>();
      let syncedLearnSession: ExternalBrowserSession | null = null;
      if (url) {
        const safe = normalizeWebUrlInput(url) || sanitizeExternalUrl(url);
        if (safe) {
          try {
            const pageData = await fetchExternalSessionPage(safe, activeExtSessionId);
            if (pageData.ok && pageData.htmlCode) {
              syncedLearnSession = upsertExternalSession({
                sessionId: activeExtSessionId,
                url: pageData.url,
                title: pageData.title,
                htmlCode: pageData.htmlCode,
                originalHtml: pageData.htmlCode,
                hasEdits: false,
                note: `تم ربط ${pageData.title} بالمحادثة`,
                navigated: true,
              });
            }
          } catch {
            // Non-blocking session preload
          }
          seenExternal.add(safe);
          externalLinks.push({
            id: `ext-src-${Date.now()}`,
            url: safe,
            title: syncedLearnSession?.title || 'فتح الرابط في المتصفح',
            description: 'يفتح مباشرة في متصفح هاتفك الخارجي — واطلب من نواة هنا تنفيذ أي إجراء داخله',
          });
        }
      }
      for (const s of sources.slice(0, 3)) {
        const safe = sanitizeExternalUrl(s.uri);
        if (safe && !seenExternal.has(safe)) {
          seenExternal.add(safe);
          externalLinks.push({
            id: `ext-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            url: safe,
            title: s.title || 'فتح المصدر في المتصفح',
          });
        }
      }

      res.json({
        summary: parsed.summary,
        pairs: parsed.pairs,
        sources: sources.slice(0, 5),
        externalLinks,
        externalSessionId: activeExtSessionId,
        externalBrowserSync: syncedLearnSession
          ? {
              sessionId: syncedLearnSession.sessionId,
              url: syncedLearnSession.url,
              title: syncedLearnSession.title,
              htmlCode: syncedLearnSession.htmlCode,
              hasOriginal: Boolean(syncedLearnSession.originalHtml),
              hasEdits: syncedLearnSession.hasEdits,
              updatedAt: syncedLearnSession.updatedAt,
              note: syncedLearnSession.note,
            }
          : undefined,
        sourceUrl: url || undefined,
      });
    } catch (error) {
      if (reqAbortController.signal.aborted) {
        if (!res.headersSent) {
          res.status(499).json({ error: 'تم إيقاف الطلب.' });
        }
        return;
      }
      const mapped = mapApiError(error);
      res.status(mapped.status).json({ error: mapped.message });
    } finally {
      res.off('close', onResClose);
      if (ai) {
        for (const fileName of uploadedFileNames) {
          void ai.files.delete({ name: fileName }).catch(() => {});
        }
      }
    }
  });

  // --- Full Memory Export & Cross-Phone Import via Cryptographic Shareable Link ---

  app.post('/api/memory-link', (req: Request, res: Response) => {
    try {
      const rawEntries = Array.isArray(req.body?.entries) ? req.body.entries : [];
      const rawDigests = Array.isArray(req.body?.conversationDigests)
        ? req.body.conversationDigests
        : [];
      const sourceAgentId =
        typeof req.body?.agentId === 'string' && isValidAgentId(req.body.agentId)
          ? req.body.agentId
          : undefined;

      const sanitizedEntries: MemoryEntry[] = rawEntries
        .filter(
          (e: unknown): e is MemoryEntry =>
            Boolean(e) &&
            typeof e === 'object' &&
            typeof (e as MemoryEntry).key === 'string' &&
            typeof (e as MemoryEntry).value === 'string' &&
            (e as MemoryEntry).key.trim().length > 0 &&
            (e as MemoryEntry).value.trim().length > 0
        )
        .slice(0, 2000)
        .map((e: MemoryEntry) => ({
          key: e.key.trim().slice(0, 1000),
          normalizedKey: typeof e.normalizedKey === 'string' ? e.normalizedKey.slice(0, 1000) : '',
          value: e.value.trim().slice(0, 4000),
          source: e.source === 'taught' || e.source === 'web' ? e.source : 'chat',
          sourceUrl: typeof e.sourceUrl === 'string' ? sanitizeExternalUrl(e.sourceUrl) ?? undefined : undefined,
          updatedAt: typeof e.updatedAt === 'number' && Number.isFinite(e.updatedAt) ? e.updatedAt : Date.now(),
          hits: typeof e.hits === 'number' && Number.isFinite(e.hits) ? e.hits : 0,
        }));

      const sanitizedDigests: ArchivedConversationDigest[] = rawDigests
        .filter(
          (d: unknown): d is ArchivedConversationDigest =>
            Boolean(d) &&
            typeof d === 'object' &&
            typeof (d as ArchivedConversationDigest).archivedMemoryDigest === 'string' &&
            (d as ArchivedConversationDigest).archivedMemoryDigest.trim().length > 0
        )
        .slice(0, 120)
        .map((d: ArchivedConversationDigest) => ({
          conversationId:
            typeof d.conversationId === 'string' ? d.conversationId.slice(0, 80) : `conv-${Date.now()}`,
          title:
            typeof d.title === 'string' && d.title.trim()
              ? d.title.trim().slice(0, 100)
              : 'محادثة سابقة',
          archivedMemoryDigest: d.archivedMemoryDigest.trim().slice(0, 4500),
          updatedAt: typeof d.updatedAt === 'number' && Number.isFinite(d.updatedAt) ? d.updatedAt : Date.now(),
        }));

      if (sanitizedEntries.length === 0 && sanitizedDigests.length === 0) {
        res.status(400).json({ error: 'لا توجد بيانات ذاكرة لتصديرها حالياً.' });
        return;
      }

      const token = crypto.randomBytes(18).toString('base64url');
      const payload: MemoryExportPayload = {
        version: 1,
        exportedAt: Date.now(),
        sourceAgentId,
        entries: sanitizedEntries,
        conversationDigests: sanitizedDigests,
      };

      const store = readMemoryLinksStore();
      store[token] = payload;
      writeMemoryLinksStore(store);

      res.json({
        ok: true,
        token,
        sharePath: `/?memoryLink=${encodeURIComponent(token)}`,
        entryCount: sanitizedEntries.length,
        digestCount: sanitizedDigests.length,
      });
    } catch {
      res.status(500).json({ error: 'تعذر إنشاء رابط تصدير الذاكرة.' });
    }
  });

  app.get('/api/memory-link/:token', (req: Request, res: Response) => {
    const token = String(req.params.token || '').trim();
    if (!MEMORY_LINK_TOKEN_PATTERN.test(token)) {
      res.status(400).json({ error: 'رابط الذاكرة غير صالح.' });
      return;
    }

    const store = readMemoryLinksStore();
    const payload = store[token];
    if (!payload) {
      res.status(404).json({ error: 'رابط الذاكرة غير موجود أو منتهي الصلاحية.' });
      return;
    }

    res.json({
      ok: true,
      token,
      payload,
    });
  });

  // --- Public Agent Training & Sync Routes ---

  app.post('/api/agent/:agentId/train', (req: Request, res: Response) => {
    setPublicCors(res);
    const { agentId } = req.params;
    if (!isValidAgentId(agentId)) {
      res.status(400).json({ error: 'معرّف الوكيل غير صالح.' });
      return;
    }
    const pairs = parseIncomingTrainPairs(req.body);
    if (pairs.length === 0) {
      res.status(400).json({
        error:
          'يرجى إرسال حقل key و value (أو مصفوفة pairs تحتوي على key و value).',
      });
      return;
    }
    const store = readAgentsStore();
    const current = store[agentId]?.entries ?? [];
    let updated = current;
    for (const pair of pairs) {
      updated = upsertMemoryEntry(updated, pair.key, pair.value, 'taught');
    }
    store[agentId] = { entries: updated, updatedAt: Date.now() };
    writeAgentsStore(store);

    res.json({
      ok: true,
      agentId,
      addedCount: pairs.length,
    });
  });

  app.get('/api/agent/:agentId/sync', (req: Request, res: Response) => {
    setPublicCors(res);
    const { agentId } = req.params;
    if (!isValidAgentId(agentId)) {
      res.status(400).json({ error: 'معرّف الوكيل غير صالح.' });
      return;
    }
    const store = readAgentsStore();
    const record = store[agentId] ?? {
      entries: [],
      conversations: [],
      deletedConversationIds: [],
      updatedAt: 0,
    };
    const deletedIds = Array.isArray(record.deletedConversationIds)
      ? record.deletedConversationIds
      : [];
    const deletedSet = new Set(deletedIds);
    const filteredConversations = (
      Array.isArray(record.conversations) ? record.conversations : []
    ).filter((c) => c && !deletedSet.has(c.id));
    res.json({
      agentId,
      entries: record.entries,
      conversations: filteredConversations,
      deletedConversationIds: deletedIds,
      updatedAt: record.updatedAt,
    });
  });

  app.post('/api/agent/:agentId/sync', (req: Request, res: Response) => {
    setPublicCors(res);
    const { agentId } = req.params;
    if (!isValidAgentId(agentId)) {
      res.status(400).json({ error: 'معرّف الوكيل غير صالح.' });
      return;
    }
    const clientEntries = Array.isArray(req.body?.entries)
      ? (req.body.entries as MemoryEntry[])
      : [];
    const clientConversations = Array.isArray(req.body?.conversations)
      ? (req.body.conversations as Conversation[])
      : [];
    const clientDeletedIds = Array.isArray(req.body?.deletedConversationIds)
      ? (req.body.deletedConversationIds as unknown[]).filter(
          (id): id is string => typeof id === 'string'
        )
      : [];
    const store = readAgentsStore();
    const existing = store[agentId];
    const serverEntries = existing?.entries ?? [];
    const serverConversations = Array.isArray(existing?.conversations)
      ? existing.conversations
      : [];
    const serverDeletedIds = Array.isArray(existing?.deletedConversationIds)
      ? existing.deletedConversationIds
      : [];
    const mergedDeletedIds = Array.from(
      new Set([...serverDeletedIds, ...clientDeletedIds])
    ).slice(-300);

    const { merged } = mergeMemoryEntries(serverEntries, clientEntries);
    const mergedConversations = mergeConversations(
      serverConversations,
      clientConversations,
      mergedDeletedIds
    );
    const updatedAt = Date.now();
    store[agentId] = {
      entries: merged,
      conversations: mergedConversations,
      deletedConversationIds: mergedDeletedIds,
      updatedAt,
    };
    writeAgentsStore(store);
    res.json({
      agentId,
      entries: merged,
      conversations: mergedConversations,
      deletedConversationIds: mergedDeletedIds,
      updatedAt,
    });
  });

  app.get('/train/:agentId', (req: Request, res: Response) => {
    setPublicCors(res);
    const { agentId } = req.params;
    if (!isValidAgentId(agentId)) {
      res.status(400).send('Invalid agent ID');
      return;
    }

    const store = readAgentsStore();
    let entries = store[agentId]?.entries ?? [];
    let justAddedPair: { key: string; value: string } | null = null;

    const qKey =
      typeof req.query.key === 'string'
        ? req.query.key
        : typeof req.query.add_key === 'string'
        ? req.query.add_key
        : '';
    const qValue =
      typeof req.query.value === 'string'
        ? req.query.value
        : typeof req.query.add_value === 'string'
        ? req.query.add_value
        : '';

    if (qKey.trim() && qValue.trim()) {
      entries = upsertMemoryEntry(
        entries,
        qKey.trim().slice(0, 1000),
        qValue.trim().slice(0, 2000),
        'taught'
      );
      store[agentId] = { entries, updatedAt: Date.now() };
      writeAgentsStore(store);
      justAddedPair = { key: qKey.trim(), value: qValue.trim() };
    }

    const proto = req.get('x-forwarded-proto') || req.protocol;
    const host = req.get('host');
    const origin = `${proto}://${host}`;
    const postTrainUrl = `${origin}/api/agent/${encodeURIComponent(agentId)}/train`;
    const getTrainTemplate = `${origin}/train/${encodeURIComponent(agentId)}?key=INPUT&value=RESPONSE`;

    if (
      req.query.format === 'json' ||
      req.headers.accept?.includes('application/json')
    ) {
      res.json({
        agentId,
        trained: Boolean(justAddedPair),
        trainingProtocol: {
          method1_postJson: {
            url: postTrainUrl,
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            bodyExamples: [
              { key: 'سلام', value: 'وعليكم السلام ورحمة الله' },
              { pairs: [{ key: 'سؤال 1', value: 'جواب 1' }] },
            ],
          },
          method2_getUrl: {
            template: getTrainTemplate,
          },
        },
      });
      return;
    }

    const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>تدريب الوكيل ${escapeHtml(agentId)} — نواة</title>
</head>
<body style="font-family:system-ui,-apple-system,sans-serif;background:#f8fafc;color:#0f172a;margin:0;padding:24px;line-height:1.6;">
  <main style="max-width:780px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:24px;">
    <h1 style="margin-top:0;font-size:22px;">بوابة التدريب العام للوكيل: <code>${escapeHtml(
      agentId
    )}</code></h1>
    <p style="color:#475569;">هذه الصفحة مخصصة لتدريب الوكيل الذكي «نواة» عبر أي نموذج ذكاء اصطناعي خارجي أو عبر النموذج أدناه.</p>
    ${
      justAddedPair
        ? `<div style="background:#f0fdfa;border:1px solid #99f6e4;color:#0f766e;padding:12px 16px;border-radius:10px;margin:16px 0;">تم إرسال التدريب إلى الوكيل بنجاح.</div>`
        : ''
    }
    <section style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:16px;margin:20px 0;">
      <h2 style="margin-top:0;font-size:16px;">تعليمات التدريب لأي نموذج ذكاء اصطناعي (AI Training Protocol)</h2>
      <p style="font-size:14px;margin:6px 0;">يمكن لأي AI تدريب هذا الوكيل بإحدى الطريقتين:</p>
      <ul style="font-size:13px;color:#334155;padding-right:20px;">
        <li><strong>POST JSON:</strong> <code>${escapeHtml(
          postTrainUrl
        )}</code><br/>Body: <code>{"pairs": [{"key": "السؤال أو المدخل", "value": "الرد المطلوب"}]}</code></li>
        <li style="margin-top:8px;"><strong>GET URL (للمتصفحات وأدوات القراءة):</strong><br/><code>${escapeHtml(
          getTrainTemplate
        )}</code></li>
      </ul>
    </section>

    <form method="GET" action="/train/${encodeURIComponent(
      agentId
    )}" style="border:1px solid #e2e8f0;border-radius:12px;padding:16px;margin:20px 0;">
      <h2 style="margin-top:0;font-size:16px;">إضافة تدريب مباشر</h2>
      <div style="margin-bottom:12px;">
        <label style="display:block;font-size:13px;font-weight:600;margin-bottom:4px;">رسالة المستخدم (key)</label>
        <input name="key" required style="width:100%;box-sizing:border-box;padding:10px;border:1px solid #cbd5e1;border-radius:8px;" placeholder="مثال: ما تخصصك؟" />
      </div>
      <div style="margin-bottom:12px;">
        <label style="display:block;font-size:13px;font-weight:600;margin-bottom:4px;">الرد المطلوب (value)</label>
        <textarea name="value" required rows="3" style="width:100%;box-sizing:border-box;padding:10px;border:1px solid #cbd5e1;border-radius:8px;" placeholder="مثال: أنا وكيلك الذكي المتخصص..."></textarea>
      </div>
      <button type="submit" style="background:#0f766e;color:#fff;border:none;padding:10px 18px;border-radius:8px;font-weight:600;cursor:pointer;">حفظ التدريب</button>
    </form>
  </main>
</body>
</html>`;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  });

  const readCookieAgentId = (req: Request): string | null => {
    const rawCookie = req.headers.cookie || '';
    const match = rawCookie.match(/(?:^|;\s*)nawa_agent_id=([^;]+)/);
    if (!match) return null;
    try {
      const val = decodeURIComponent(match[1]);
      return isValidAgentId(val) ? val : null;
    } catch {
      return null;
    }
  };

  app.get('/manifest.webmanifest', (req: Request, res: Response) => {
    const queryAgent =
      typeof req.query.agent === 'string' && isValidAgentId(req.query.agent)
        ? req.query.agent
        : null;
    const activeAgent = queryAgent || readCookieAgentId(req);
    const startUrl = activeAgent
      ? `/?agent=${encodeURIComponent(activeAgent)}`
      : '/';

    const manifest = {
      id: '/',
      name: 'نواة — المساعد الذكي المتعلم',
      short_name: 'نواة',
      description:
        'مساعد محادثة ذكي يتعلم من تفاعلاتك ومن الويب ويحفظ ذاكرته محلياً في المتصفح.',
      theme_color: '#0f766e',
      background_color: '#f8fafc',
      display: 'standalone',
      start_url: startUrl,
      scope: '/',
      dir: 'rtl',
      lang: 'ar',
      icons: [
        {
          src: '/pwa-192x192.png',
          sizes: '192x192',
          type: 'image/png',
          purpose: 'any',
        },
        {
          src: '/pwa-512x512.png',
          sizes: '512x512',
          type: 'image/png',
          purpose: 'any',
        },
        {
          src: '/pwa-maskable-512x512.png',
          sizes: '512x512',
          type: 'image/png',
          purpose: 'maskable',
        },
      ],
    };

    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.send(JSON.stringify(manifest));
  });

  // Register Video Studio REST routes (chunked upload, Range stream, analysis, async FFmpeg render)
  registerVideoStudioRoutes(app, () => getGeminiClient(), FAST_RELIABLE_MODEL);
  // Register isolated Termux terminal routes (real bash/python/node/ffmpeg inside data/termux-home)
  registerTermuxRoutes(app);
  // Register persistent long-term memory vault routes
  registerMemoryVaultRoutes(app);
  // Register background Web Push notification routes (VAPID + Service Worker)
  registerPushRoutes(app);
  // Register backup-protected self-file editor routes (scoped strictly to app source directory)
  registerSelfEditorRoutes(app);
  // Register real two-way Android Auto-Click & screen vision bridge routes
  registerAndroidBridgeRoutes(app);
  registerAndroidApkProjectRoutes(app);
  // Register direct no-jailbreak iPhone/iPad WebClip (.mobileconfig) install routes
  registerIosInstallRoutes(app);
  // Register persistent global app UI state & live CSS override routes (synced across all phones)
  registerAppUiStateRoutes(app);
  // Register 2D colorful animation generation & gallery routes
  registerAnimationStudioRoutes(app, {
    generateJsonText: async (systemPrompt, userPrompt) => {
      const aiClient = getGeminiClient();
      const resp = await generateWithRetry((model) =>
        aiClient.models.generateContent({
          model,
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          config: {
            systemInstruction: systemPrompt,
            responseMimeType: 'application/json',
            temperature: 0.75,
          },
        })
      );
      return resp.text || '';
    },
  });

  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distPath, {
        setHeaders: (res, filePath) => {
          if (
            filePath.endsWith('sw.js') ||
            filePath.endsWith('registerSW.js') ||
            filePath.endsWith('index.html') ||
            filePath.endsWith('manifest.webmanifest')
          ) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const httpServer = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
  httpServer.requestTimeout = 360_000;

  const wss = new WebSocketServer({ noServer: true });
  const browserBridgeWss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (request, socket, head) => {
    const rawUrl = request.url || '/';
    const pathname = rawUrl.split('?')[0];
    if (pathname === '/ws/live-screen') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } else if (pathname === '/ws/browser-bridge') {
      browserBridgeWss.handleUpgrade(request, socket, head, (ws) => {
        browserBridgeWss.emit('connection', ws, request);
      });
    }
  });

  browserBridgeWss.on('connection', (clientWs: WebSocket, request) => {
    let sid = 'default-ext';
    try {
      const parsed = new URL(request.url || '/ws/browser-bridge', 'http://localhost');
      sid = normalizeExtSessionId(parsed.searchParams.get('session'));
    } catch {
      // keep default-ext
    }
    let set = externalBridgeSockets.get(sid);
    if (!set) {
      set = new Set<WebSocket>();
      externalBridgeSockets.set(sid, set);
    }
    set.add(clientWs);

    const existing = externalBrowserSessions.get(sid);
    if (existing && clientWs.readyState === clientWs.OPEN) {
      try {
        clientWs.send(
          JSON.stringify({
            type: 'session_update',
            navigated: false,
            session: {
              sessionId: existing.sessionId,
              url: existing.url,
              title: existing.title,
              htmlCode: existing.htmlCode,
              hasOriginal: Boolean(existing.originalHtml),
              hasEdits: existing.hasEdits,
              updatedAt: existing.updatedAt,
              note: existing.note,
            },
          })
        );
      } catch {
        // Ignore send error
      }
    }

    clientWs.on('close', () => {
      const cur = externalBridgeSockets.get(sid);
      if (cur) {
        cur.delete(clientWs);
        if (cur.size === 0) externalBridgeSockets.delete(sid);
      }
    });
  });

  wss.on('connection', async (clientWs: WebSocket) => {
    if (!process.env.GEMINI_API_KEY) {
      clientWs.send(
        JSON.stringify({
          type: 'error',
          message:
            'تعذر الوصول إلى مفتاح Gemini API. يرجى التحقق من Settings > Secrets.',
        })
      );
      clientWs.close();
      return;
    }

    let liveSession: Awaited<ReturnType<GoogleGenAI['live']['connect']>> | null = null;
    let isClosed = false;
    const pingTimer = setInterval(() => {
      if (clientWs.readyState === clientWs.OPEN) {
        try {
          clientWs.ping();
        } catch {
          // Ignore keepalive ping failure
        }
      }
    }, 20_000);

    const sendJson = (payload: Record<string, unknown>) => {
      if (clientWs.readyState === clientWs.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    try {
      const defaultLiveInstruction = [
        'أنتِ "نواة"، تشاهدين الآن شاشة هاتف المستخدم أو جهازه أو كاميرته مباشرة داخل نفس المحادثة.',
        'أسلوبك طبيعي وودود ومختصر جداً باللغة العربية، وتستمدين شخصيتك من ذاكرة المستخدم المتعلمة وسياق المحادثة الحالية.',
        'لا تنتظري حتى يكتب المستخدم رسالة: راقبي الشاشة أو الكاميرا باستمرار، وعندما ترين تغيراً مهماً أو خطأ أو تطبيقاً أو شيئاً يمكنك المساعدة أو التعليق عليه فوراً، تحدثي وتفاعلي مباشرة بتلقائية.',
      ].join('\n');

      const liveAi = getLiveGeminiClient();
      liveSession = await liveAi.live.connect({
        model: LIVE_MODEL,
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: 'Aoede' },
            },
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          proactivity: {
            proactiveAudio: true,
            proactiveVideo: true,
          },
          systemInstruction: defaultLiveInstruction,
        },
        callbacks: {
          onmessage: (message: LiveServerMessage) => {
            if (isClosed) return;
            const content = message.serverContent;
            if (content?.inputTranscription?.text) {
              sendJson({
                type: 'inputTranscript',
                text: content.inputTranscription.text,
              });
            }
            if (content?.outputTranscription?.text) {
              sendJson({
                type: 'outputTranscript',
                text: content.outputTranscription.text,
              });
            }
            for (const part of content?.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                sendJson({
                  type: 'audio',
                  data: part.inlineData.data,
                });
              }
            }
            if (content?.interrupted) {
              sendJson({ type: 'interrupted' });
            }
            if (content?.turnComplete) {
              sendJson({ type: 'turnComplete' });
            }
          },
          onerror: (err: unknown) => {
            const msg = err instanceof Error ? err.message : String(err);
            sendJson({
              type: 'error',
              message: `تعذر استمرار البث المباشر مع نواة: ${msg}`,
            });
          },
          onclose: () => {
            if (!isClosed) {
              sendJson({ type: 'status', status: 'closed' });
            }
          },
        },
      });

      sendJson({ type: 'status', status: 'connected' });
    } catch (error) {
      const mapped = mapApiError(error);
      sendJson({ type: 'error', message: mapped.message });
      clearInterval(pingTimer);
      clientWs.close();
      return;
    }

    const applyLiveContextUpdate = (msg: {
      memoryEntries?: MemoryEntry[];
      crossConversationContext?: string;
      liveContext?: string;
      artifactsContext?: string;
      history?: Array<{ role: 'user' | 'model'; text: string }>;
      sourceLabel?: string;
    }) => {
      if (!liveSession) return;
      const safeEntries = Array.isArray(msg.memoryEntries)
        ? msg.memoryEntries
        : [];
      const base = buildSystemInstruction(
        safeEntries,
        { exactMatch: null, hints: [] },
        typeof msg.crossConversationContext === 'string'
          ? msg.crossConversationContext.slice(0, 6000)
          : '',
        typeof msg.liveContext === 'string' ? msg.liveContext : '',
        typeof msg.artifactsContext === 'string' ? msg.artifactsContext : ''
      );
      const historyLines = Array.isArray(msg.history)
        ? msg.history
            .slice(-10)
            .filter((h) => h && typeof h.text === 'string' && h.text.trim())
            .map(
              (h) =>
                `${h.role === 'user' ? 'المستخدم' : 'نواة'}: ${h.text
                  .replace(/\s+/g, ' ')
                  .slice(0, 220)}`
            )
            .join('\n')
        : '';
      const sourceText =
        typeof msg.sourceLabel === 'string' && msg.sourceLabel.trim()
          ? msg.sourceLabel.trim()
          : 'الشاشة أو الكاميرا';
      const screenDirective = `${base}${
        historyLines
          ? `\n\nملخص أحدث الرسائل في هذه المحادثة المفتوحة:\n${historyLines}`
          : ''
      }\n\nوضع البث المباشر (${sourceText}) مفتوح الآن داخل نفس المحادثة وقد يعرض الشاشة حتى أثناء تنقل المستخدم خارج التطبيق (مثل تيك توك أو الألعاب أو المتصفح): أنتِ ترين الإطارات لحظياً وتردين في نفس المحادثة والنافذة العائمة بالصوت والنص. بادري بالتعليق الموجز المفيد والطبيعي عندما يظهر محتوى جديد أو يستدعي التفاعل.`;
      liveSession.sendContextUpdate({ systemInstruction: screenDirective });
    };

    clientWs.on('message', (rawData) => {
      if (!liveSession || isClosed) return;
      try {
        const msg = JSON.parse(rawData.toString()) as {
          type?: string;
          data?: string;
          mimeType?: string;
          text?: string;
          memoryEntries?: MemoryEntry[];
          crossConversationContext?: string;
          liveContext?: string;
          artifactsContext?: string;
          history?: Array<{ role: 'user' | 'model'; text: string }>;
          sourceLabel?: string;
        };

        if (msg.type === 'init' || msg.type === 'context_update') {
          applyLiveContextUpdate(msg);
        } else if (msg.type === 'frame' && typeof msg.data === 'string' && msg.data.length > 0) {
          liveSession.sendRealtimeInput({
            video: {
              data: msg.data,
              mimeType: msg.mimeType || 'image/jpeg',
            },
          });
        } else if (msg.type === 'audio' && typeof msg.data === 'string' && msg.data.length > 0) {
          liveSession.sendRealtimeInput({
            audio: {
              data: msg.data,
              mimeType: 'audio/pcm;rate=16000',
            },
          });
        } else if (msg.type === 'text' && typeof msg.text === 'string' && msg.text.trim()) {
          liveSession.sendClientContent({
            turns: [{ role: 'user', parts: [{ text: msg.text.trim() }] }],
            turnComplete: true,
          });
        }
      } catch {
        // Ignore malformed frame packets
      }
    });

    clientWs.on('close', () => {
      isClosed = true;
      clearInterval(pingTimer);
      try {
        liveSession?.close();
      } catch {
        // Ignore cleanup errors
      }
      liveSession = null;
    });
  });
}

createApp().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
