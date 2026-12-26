import { mergeMemoryEntries } from './agentSync.ts';
import {
  createConversation,
  enforceConversationMessageLimit,
  mergeConversations,
  type Conversation,
} from './conversations.ts';
import {
  type GeneratedAppItem,
  type GeneratedDataItem,
  type PreviewCommand,
} from './commandEngine.ts';
import { type GeneratedFileItem } from './scriptStudio.ts';
import { type ChatVideoResult } from './videoEditor.ts';
import { type Animation2DScene } from './animation2d.ts';
import {
  type ExternalLinkItem,
} from './urlSafety.ts';
import {
  createMemoryEntry,
  toMemoryDictionary,
  type MemoryEntry,
} from './memoryEngine.ts';

export const MEMORY_ENTRIES_KEY = 'living_ai_memory_entries';
export const MEMORY_DICT_KEY = 'living_ai_memory_dict';
export const CHAT_HISTORY_KEY = 'living_ai_chat_history';
export const CONVERSATIONS_KEY = 'living_ai_conversations';
export const ACTIVE_CONVERSATION_KEY = 'living_ai_active_conversation_id';
export const DELETED_CONVERSATIONS_KEY = 'living_ai_deleted_conversations';
export const AGENT_ID_KEY = 'living_ai_agent_id';
const AGENT_COOKIE_NAME = 'nawa_agent_id';
const AGENT_ID_PATTERN = /^[a-zA-Z0-9_-]{4,40}$/;

function readAgentCookie(): string | null {
  try {
    if (typeof document === 'undefined' || !document.cookie) return null;
    const parts = document.cookie.split(';');
    for (const part of parts) {
      const [rawName, ...rest] = part.trim().split('=');
      if (rawName === AGENT_COOKIE_NAME) {
        const val = decodeURIComponent(rest.join('='));
        if (AGENT_ID_PATTERN.test(val)) return val;
      }
    }
  } catch {
    // Ignore cookie read error
  }
  return null;
}

function writeAgentCookie(agentId: string): void {
  try {
    if (typeof document === 'undefined') return;
    document.cookie = `${AGENT_COOKIE_NAME}=${encodeURIComponent(
      agentId
    )}; path=/; max-age=31536000; SameSite=Lax`;
  } catch {
    // Ignore cookie write error
  }
}

export function extractAgentIdFromSearch(search: string): string | null {
  try {
    const params = new URLSearchParams(search);
    const candidate = params.get('agent')?.trim() ?? '';
    return AGENT_ID_PATTERN.test(candidate) ? candidate : null;
  } catch {
    return null;
  }
}

export function extractAgentIdFromInput(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;
  const trainMatch = trimmed.match(/\/train\/([a-zA-Z0-9_-]{4,40})/);
  if (trainMatch) return trainMatch[1];
  try {
    if (trimmed.includes('?')) {
      const url = new URL(trimmed, 'http://localhost');
      const fromParam = extractAgentIdFromSearch(url.search);
      if (fromParam) return fromParam;
    }
  } catch {
    // Ignore URL parse error
  }
  if (AGENT_ID_PATTERN.test(trimmed)) return trimmed;
  return null;
}

export function setStoredAgentId(agentId: string): boolean {
  if (!AGENT_ID_PATTERN.test(agentId)) return false;
  try {
    localStorage.setItem(AGENT_ID_KEY, agentId);
    writeAgentCookie(agentId);
    return true;
  } catch {
    return false;
  }
}

export function getOrCreateAgentId(): string {
  try {
    if (typeof window !== 'undefined' && window.location?.search) {
      const fromUrl = extractAgentIdFromSearch(window.location.search);
      if (fromUrl) {
        localStorage.setItem(AGENT_ID_KEY, fromUrl);
        writeAgentCookie(fromUrl);
        return fromUrl;
      }
    }
    const fromStorage = localStorage.getItem(AGENT_ID_KEY);
    if (fromStorage && AGENT_ID_PATTERN.test(fromStorage)) {
      writeAgentCookie(fromStorage);
      return fromStorage;
    }
    const fromCookie = readAgentCookie();
    if (fromCookie) {
      localStorage.setItem(AGENT_ID_KEY, fromCookie);
      return fromCookie;
    }
    const generated = `nawa-${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(AGENT_ID_KEY, generated);
    writeAgentCookie(generated);
    return generated;
  } catch {
    return 'nawa-local';
  }
}

export type MessageOrigin =
  | 'memory_exact'
  | 'memory_guided'
  | 'memory_offline'
  | 'taught'
  | 'web_learned'
  | 'ai_new'
  | 'proactive';

export interface MediaAttachment {
  id: string;
  kind: 'image' | 'video';
  name: string;
  mimeType: string;
  previewUrl?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  timestamp: number;
  origin?: MessageOrigin;
  matchedKey?: string;
  learnedCount?: number;
  sources?: Array<{ title: string; uri: string }>;
  attachments?: MediaAttachment[];
  generatedFiles?: GeneratedFileItem[];
  generatedApps?: GeneratedAppItem[];
  generatedDatasets?: GeneratedDataItem[];
  previewCommands?: PreviewCommand[];
  externalLinks?: ExternalLinkItem[];
  videoResult?: ChatVideoResult;
  animation2dScenes?: Animation2DScene[];
  promptForReply?: string;
}

export function loadMemoryEntries(): MemoryEntry[] {
  let entriesFromList: MemoryEntry[] = [];
  let entriesFromDict: MemoryEntry[] = [];

  try {
    const rawEntries = localStorage.getItem(MEMORY_ENTRIES_KEY);
    if (rawEntries) {
      const parsed = JSON.parse(rawEntries);
      if (Array.isArray(parsed)) {
        entriesFromList = parsed.filter(
          (item): item is MemoryEntry =>
            typeof item === 'object' &&
            item !== null &&
            typeof item.key === 'string' &&
            typeof item.value === 'string'
        );
      }
    }
  } catch {
    // Ignore corrupted entries list
  }

  try {
    const rawDict = localStorage.getItem(MEMORY_DICT_KEY);
    if (rawDict) {
      const parsedDict = JSON.parse(rawDict);
      if (
        parsedDict &&
        typeof parsedDict === 'object' &&
        !Array.isArray(parsedDict)
      ) {
        entriesFromDict = Object.entries(parsedDict)
          .filter(([, val]) => typeof val === 'string')
          .map(([key, val]) => createMemoryEntry(key, val as string, 'chat'));
      }
    }
  } catch {
    // Ignore corrupted dict
  }

  if (entriesFromList.length === 0) return entriesFromDict;
  if (entriesFromDict.length === 0) return entriesFromList;

  // Merge legacy dictionary entries that may not exist in MEMORY_ENTRIES_KEY
  return mergeMemoryEntries(entriesFromList, entriesFromDict).merged;
}

export function saveMemoryEntries(entries: MemoryEntry[]): void {
  try {
    localStorage.setItem(MEMORY_ENTRIES_KEY, JSON.stringify(entries));
    localStorage.setItem(
      MEMORY_DICT_KEY,
      JSON.stringify(toMemoryDictionary(entries))
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function loadConversations(): {
  conversations: Conversation[];
  activeId: string;
} {
  let storedConvs: Conversation[] = [];
  let legacyMsgs: ChatMessage[] = [];

  try {
    const rawConvs = localStorage.getItem(CONVERSATIONS_KEY);
    if (rawConvs) {
      const parsed = JSON.parse(rawConvs);
      if (Array.isArray(parsed)) {
        storedConvs = parsed
          .filter(
            (c): c is Conversation =>
              typeof c === 'object' &&
              c !== null &&
              typeof c.id === 'string' &&
              typeof c.title === 'string' &&
              Array.isArray(c.messages)
          )
          .map((c) => enforceConversationMessageLimit(c).conversation);
      }
    }
  } catch {
    // Ignore corrupted conversations
  }

  try {
    const rawLegacy = localStorage.getItem(CHAT_HISTORY_KEY);
    if (rawLegacy) {
      const parsedLegacy = JSON.parse(rawLegacy);
      if (Array.isArray(parsedLegacy)) {
        legacyMsgs = parsedLegacy.filter(
          (m): m is ChatMessage =>
            typeof m === 'object' &&
            m !== null &&
            typeof m.id === 'string' &&
            (m.role === 'user' || m.role === 'model') &&
            typeof m.text === 'string'
        );
      }
    }
  } catch {
    // Ignore corrupted legacy history
  }

  let conversations = storedConvs;

  if (legacyMsgs.length > 0) {
    const existingMsgIds = new Set<string>();
    for (const c of conversations) {
      for (const m of c.messages) {
        existingMsgIds.add(m.id);
      }
    }
    const unmigrated = legacyMsgs.filter((m) => !existingMsgIds.has(m.id));
    if (unmigrated.length > 0) {
      const legacyConv: Conversation = {
        ...createConversation(unmigrated),
        id: 'legacy-migrated-chat',
      };
      conversations = mergeConversations(conversations, [legacyConv]);
    }
  }

  if (conversations.length > 0) {
    const savedActive = localStorage.getItem(ACTIVE_CONVERSATION_KEY);
    const activeId =
      savedActive && conversations.some((c) => c.id === savedActive)
        ? savedActive
        : conversations[0].id;
    return { conversations, activeId };
  }

  const initial = createConversation([]);
  return { conversations: [initial], activeId: initial.id };
}

function sanitizeConversationsForStorage(
  conversations: Conversation[],
  compactBrowserSnapshots = false
): Conversation[] {
  return conversations.map((c) => ({
    ...c,
    messages: c.messages.map((m) => {
      const legacyRecord = m as ChatMessage & {
        generatedImages?: unknown;
        generatedVideos?: unknown;
      };
      const hasLegacyMedia =
        'generatedImages' in legacyRecord || 'generatedVideos' in legacyRecord;
      const hasApps = Boolean(m.generatedApps && m.generatedApps.length > 0);
      if (!hasLegacyMedia && !hasApps) return m;
      const {
        generatedImages: _dropImgs,
        generatedVideos: _dropVids,
        ...cleanMessage
      } = legacyRecord;
      if (!hasApps) return cleanMessage;
      return {
        ...cleanMessage,
        generatedApps: m.generatedApps?.map((appItem) => {
          if (appItem.kind !== 'browser') return appItem;
          if (compactBrowserSnapshots) {
            return {
              ...appItem,
              originalHtml: undefined,
              htmlCode: appItem.htmlCode.slice(0, 120_000),
            };
          }
          return {
            ...appItem,
            originalHtml:
              appItem.originalHtml && appItem.originalHtml.length > 180_000
                ? undefined
                : appItem.originalHtml,
          };
        }),
      };
    }),
  }));
}

export function saveConversations(
  conversations: Conversation[],
  activeId: string
): void {
  const clean = sanitizeConversationsForStorage(conversations, false);
  try {
    localStorage.setItem(CONVERSATIONS_KEY, JSON.stringify(clean));
    localStorage.setItem(ACTIVE_CONVERSATION_KEY, activeId);
  } catch {
    // Compact heavy browser HTML snapshots & older messages cleanly if mobile localStorage quota is tight
    try {
      const compact = sanitizeConversationsForStorage(conversations, true)
        .slice(0, 120)
        .map((c) => ({
          ...c,
          messages: c.messages.slice(-300),
        }));
      localStorage.setItem(CONVERSATIONS_KEY, JSON.stringify(compact));
      localStorage.setItem(ACTIVE_CONVERSATION_KEY, activeId);
    } catch {
      // Ignore storage quota errors
    }
  }
}

export function loadDeletedConversationIds(): string[] {
  try {
    const raw = localStorage.getItem(DELETED_CONVERSATIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === 'string')
      : [];
  } catch {
    return [];
  }
}

export function saveDeletedConversationIds(ids: string[]): void {
  try {
    localStorage.setItem(
      DELETED_CONVERSATIONS_KEY,
      JSON.stringify(Array.from(new Set(ids)).slice(-300))
    );
  } catch {
    // Ignore storage quota errors
  }
}

