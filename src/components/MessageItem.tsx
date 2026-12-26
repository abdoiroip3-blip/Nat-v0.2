import { useMemo, useState } from 'react';
import {
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  Film,
  Globe,
  Image as ImageIcon,
  Loader2,
  PenLine,
  Save,
  X,
} from 'lucide-react';
import type {
  GeneratedAppItem,
  GeneratedDataItem,
  PreviewCommand,
} from '../utils/commandEngine';
import {
  copyTextToClipboard,
  extractFencedCodeBlocks,
  getCollapsedMessagePreview,
  getMessageBubbleProseText,
  shouldCollapseMessage,
} from '../utils/messageFormatting';
import {
  convertContentToFormatBlob,
  ensureFilenameWithExtension,
  SCRIPT_FORMAT_CATALOG,
  triggerBlobDownload,
  type GeneratedFileItem,
} from '../utils/scriptStudio';
import type { ChatMessage } from '../utils/storage';
import {
  buildAndroidBrowserIntentUrl,
  isAndroidStandaloneOrWebView,
  sanitizeExternalUrl,
  type ExternalLinkItem,
} from '../utils/urlSafety';
import {
  GeneratedDataCard,
  InteractivePreviewCard,
} from './InteractivePreviewCard';
import { InlineVideoCard } from './InlineVideoCard';
import { InlineAnimation2DCard } from './InlineAnimation2DCard';
import type { Animation2DScene } from '../utils/animation2d';
import type { MessageBubbleStyleConfig } from '../utils/uiControl';

interface MessageItemProps {
  message: ChatMessage;
  onTeachCorrection: (key: string, newValue: string) => void;
  liveArtifactStates?: Record<string, Record<string, unknown>>;
  activePreviewCommands?: PreviewCommand[];
  onArtifactStateUpdate?: (
    artifactId: string,
    state: Record<string, unknown>,
    eventNotice?: {
      eventName: string;
      payload: Record<string, unknown>;
      notifyNawa: boolean;
    }
  ) => void;
  onUpdateAppHtml?: (artifactId: string, updatedHtml: string) => void;
  onUpdateDataset?: (artifactId: string, updated: GeneratedDataItem) => void;
  externalSessionId?: string;
  onOpenEditor?: (projectId: string) => void;
  onOpenAnimationStudio?: (scene: Animation2DScene) => void;
  messageStyle?: MessageBubbleStyleConfig;
}

function formatTime(timestamp: number): string {
  try {
    return new Intl.DateTimeFormat('ar-EG', {
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(timestamp));
  } catch {
    return '';
  }
}

function renderInlineFormatting(text: string, isDarkSurface: boolean, keyPrefix: string) {
  const segments = text.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/g);
  if (segments.length <= 1) return text;
  return segments.map((seg, i) => {
    if (seg.startsWith('**') && seg.endsWith('**') && seg.length > 4) {
      return (
        <strong key={`${keyPrefix}-b-${i}`} className="font-bold">
          {seg.slice(2, -2)}
        </strong>
      );
    }
    if (seg.startsWith('`') && seg.endsWith('`') && seg.length > 2) {
      return (
        <code
          key={`${keyPrefix}-c-${i}`}
          dir="ltr"
          className={`rounded px-1.5 py-0.5 font-mono text-[0.9em] ${
            isDarkSurface
              ? 'bg-slate-800 text-teal-200'
              : 'bg-slate-100 text-slate-900 border border-slate-200'
          }`}
        >
          {seg.slice(1, -1)}
        </code>
      );
    }
    return <span key={`${keyPrefix}-t-${i}`}>{seg}</span>;
  });
}

function renderTextWithSafeLinks(text: string, isDarkSurface = false) {
  const parts = text.split(/(https?:\/\/[^\s<>"{}|\\^`\[\]()«»]+)/gi);
  const useAndroidIntent = isAndroidStandaloneOrWebView();

  return parts.map((part, idx) => {
    if (/^https?:\/\//i.test(part)) {
      const safe = sanitizeExternalUrl(part);
      if (safe) {
        const intentHref = useAndroidIntent ? buildAndroidBrowserIntentUrl(safe) : null;
        return (
          <a
            key={`${idx}-${safe}`}
            href={intentHref || safe}
            {...(intentHref ? {} : { target: '_blank', rel: 'noopener noreferrer' })}
            className={`underline break-all ${
              isDarkSurface
                ? 'text-teal-300 hover:text-teal-200'
                : 'text-blue-700 hover:text-blue-900'
            }`}
          >
            {part}
          </a>
        );
      }
    }
    return <span key={idx}>{renderInlineFormatting(part, isDarkSurface, `p${idx}`)}</span>;
  });
}

function GeneratedScriptCard({ file }: { file: GeneratedFileItem }) {
  const [selectedFormat, setSelectedFormat] = useState(file.format || 'txt');
  const [copiedCode, setCopiedCode] = useState(false);
  const [isExporting, setIsExporting] = useState(false);

  const handleCopyCode = async () => {
    const ok = await copyTextToClipboard(file.content);
    if (ok) {
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 2000);
    }
  };

  const handleDownloadAsFormat = async (fmt = selectedFormat) => {
    setIsExporting(true);
    try {
      const { blob, filename } = await convertContentToFormatBlob(
        file.content,
        file.filename || file.title || 'nawa_script',
        fmt,
        file.format || 'txt'
      );
      triggerBlobDownload(blob, filename);
    } finally {
      setIsExporting(false);
    }
  };

  const isLtrCode = [
    'py',
    'js',
    'ts',
    'tsx',
    'sh',
    'ps1',
    'sql',
    'html',
    'css',
    'php',
    'cpp',
    'lua',
    'json',
    'yaml',
    'xml',
    'csv',
    'tsv',
  ].includes(file.format.toLowerCase());

  return (
    <div
      data-testid="generated-file-card"
      className="overflow-hidden rounded-xl border border-slate-200 bg-slate-950 text-slate-100"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900 px-3 py-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <FileCode2
            className="h-4 w-4 shrink-0 text-teal-400"
            aria-hidden="true"
          />
          <span className="truncate font-mono text-slate-100">
            {file.filename}
          </span>
          <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-mono uppercase text-teal-300">
            .{file.format}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleCopyCode()}
            className="inline-flex min-h-[28px] items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition-colors hover:bg-slate-700 whitespace-nowrap"
          >
            {copiedCode ? (
              <Check className="h-3 w-3 text-teal-400" aria-hidden="true" />
            ) : (
              <Copy className="h-3 w-3" aria-hidden="true" />
            )}
            <span>{copiedCode ? 'تم النسخ' : 'نسخ'}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleDownloadAsFormat(file.format)}
            disabled={isExporting}
            className="inline-flex min-h-[28px] items-center gap-1 rounded-md bg-teal-700 px-2.5 py-1 text-[11px] font-medium text-white transition-colors hover:bg-teal-600 whitespace-nowrap"
          >
            <Download className="h-3 w-3" aria-hidden="true" />
            <span>تحميل .{file.format}</span>
          </button>
        </div>
      </div>

      <pre
        dir={isLtrCode ? 'ltr' : 'auto'}
        className={`max-h-56 overflow-auto p-3 text-xs leading-relaxed text-slate-200 font-mono whitespace-pre-wrap ${
          isLtrCode ? 'text-left' : 'text-right'
        }`}
      >
        {file.content}
      </pre>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-slate-900/90 px-3 py-2 text-[11px] text-slate-300">
        <span>تصدير بأي صيغة:</span>
        <div className="flex items-center gap-1.5">
          <select
            value={selectedFormat}
            onChange={(e) => setSelectedFormat(e.target.value)}
            aria-label="اختر صيغة التصدير"
            className="rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-white focus:border-teal-500 focus:outline-none"
          >
            {SCRIPT_FORMAT_CATALOG.map((fmt) => (
              <option key={fmt.id} value={fmt.ext}>
                {fmt.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            data-testid="export-format-btn"
            onClick={() => void handleDownloadAsFormat(selectedFormat)}
            disabled={isExporting}
            className="inline-flex min-h-[28px] items-center gap-1 rounded-md border border-teal-600/60 bg-teal-900/50 px-2.5 py-1 text-[11px] font-medium text-teal-200 transition-colors hover:bg-teal-800 whitespace-nowrap"
          >
            {isExporting ? (
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            ) : (
              <Download className="h-3 w-3" aria-hidden="true" />
            )}
            <span>تصدير</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export function MessageItem({
  message,
  onTeachCorrection,
  liveArtifactStates,
  activePreviewCommands,
  onArtifactStateUpdate,
  onUpdateAppHtml,
  onUpdateDataset,
  onOpenEditor,
  onOpenAnimationStudio,
  messageStyle,
}: MessageItemProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [draftValue, setDraftValue] = useState(message.text);
  const [justSaved, setJustSaved] = useState(false);
  const [copiedMessage, setCopiedMessage] = useState(false);
  const [copiedLinkId, setCopiedLinkId] = useState<string | null>(null);
  const [isExpanded, setIsExpanded] = useState(false);

  const generatedApps: GeneratedAppItem[] = (message.generatedApps ?? []).filter(
    (app) => app.kind !== 'browser'
  );
  const generatedDatasets: GeneratedDataItem[] =
    message.generatedDatasets ?? [];
  const previewCommands = message.previewCommands ?? [];

  const externalLinks = useMemo<ExternalLinkItem[]>(() => {
    const explicit = message.externalLinks ?? [];
    const seen = new Set<string>();
    const combined: ExternalLinkItem[] = [];
    for (const item of explicit) {
      const safe = sanitizeExternalUrl(item.url);
      if (safe && !seen.has(safe)) {
        seen.add(safe);
        combined.push({ ...item, url: safe, editedPageUrl: undefined, externalBrowserUrl: undefined });
      }
    }
    return combined;
  }, [message.externalLinks]);

  const generatedFiles = useMemo<GeneratedFileItem[]>(() => {
    const existing = message.generatedFiles ?? [];
    if (message.role !== 'model') return existing;
    const blocks = extractFencedCodeBlocks(message.text);
    if (blocks.length === 0) return existing;

    const existingNormalized = new Set(existing.map((f) => f.content.trim()));
    const extraFiles: GeneratedFileItem[] = [];
    blocks.forEach((b, idx) => {
      if (!existingNormalized.has(b.content.trim())) {
        extraFiles.push({
          id: `${message.id}-code-${idx}`,
          title: `كود ${b.language || 'نص'}`,
          filename: ensureFilenameWithExtension(
            `nawa_code_${idx + 1}`,
            b.language || 'txt'
          ),
          format: b.language || 'txt',
          content: b.content,
        });
      }
    });
    return [...existing, ...extraFiles];
  }, [message.id, message.role, message.text, message.generatedFiles]);

  const hasDedicatedCards = Boolean(
    generatedFiles.length > 0 ||
      generatedApps.length > 0 ||
      generatedDatasets.length > 0 ||
      externalLinks.length > 0 ||
      message.videoResult ||
      (message.animation2dScenes && message.animation2dScenes.length > 0)
  );

  const proseText =
    message.role === 'model'
      ? getMessageBubbleProseText(message.text, hasDedicatedCards)
      : message.text;

  const isCollapsible = shouldCollapseMessage(proseText);
  const displayedText =
    isCollapsible && !isExpanded
      ? getCollapsedMessagePreview(proseText)
      : proseText;

  const handleCopyMessage = async () => {
    const fallbackContent =
      generatedFiles
        .map((f) => `${f.filename}:\n${f.content}`)
        .join('\n\n') || '';
    const textToCopy = proseText.trim() || fallbackContent;
    const ok = await copyTextToClipboard(textToCopy);
    if (ok) {
      setCopiedMessage(true);
      window.setTimeout(() => setCopiedMessage(false), 2000);
    }
  };

  if (message.role === 'user') {
    const attachments = message.attachments ?? [];
    const userRadius = messageStyle?.userRadiusPx ?? 16;
    const showCopy = !messageStyle?.hideCopyButton;
    const showTime = !messageStyle?.hideTimestamps;
    const userLabel = messageStyle?.userLabel?.trim() || 'أنت';
    return (
      <div className="flex justify-start">
        <div
          data-testid="chat-message-user"
          data-nawa-el="user-message-bubble"
          className="max-w-[85%] sm:max-w-[75%] px-4 py-3 text-white bg-slate-900"
          style={{
            borderRadius: `${userRadius}px`,
            background: messageStyle?.userBgColor || undefined,
            color: messageStyle?.userTextColor || undefined,
            borderColor: messageStyle?.userBorderColor || undefined,
            borderWidth: messageStyle?.userBorderColor ? '1px' : undefined,
            borderStyle: messageStyle?.userBorderColor ? 'solid' : undefined,
          }}
        >
          {attachments.length > 0 && (
            <div className="mb-2.5 flex flex-wrap gap-2">
              {attachments.map((att) => (
                <div
                  key={att.id}
                  className="overflow-hidden rounded-xl border border-white/15 bg-slate-800"
                >
                  {att.previewUrl ? (
                    <div className="relative">
                      <img
                        src={att.previewUrl}
                        alt={att.name}
                        className="max-h-48 max-w-[220px] object-cover"
                      />
                      {att.kind === 'video' && (
                        <span className="absolute bottom-1.5 right-1.5 inline-flex items-center gap-1 rounded-md bg-slate-950/80 px-2 py-0.5 text-[10px] font-medium text-white">
                          <Film className="h-3 w-3" aria-hidden="true" />
                          <span>فيديو</span>
                        </span>
                      )}
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 px-3 py-2 text-xs text-slate-200">
                      {att.kind === 'image' ? (
                        <ImageIcon
                          className="h-4 w-4 shrink-0 text-teal-400"
                          aria-hidden="true"
                        />
                      ) : (
                        <Film
                          className="h-4 w-4 shrink-0 text-teal-400"
                          aria-hidden="true"
                        />
                      )}
                      <span className="max-w-[160px] truncate">{att.name}</span>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {proseText && (
            <div>
              <p
                data-testid="message-text-body"
                data-nawa-el="user-message-text"
                className="whitespace-pre-wrap text-[15px] leading-relaxed"
                style={messageStyle?.fontSizePx ? { fontSize: `${messageStyle.fontSizePx}px` } : undefined}
              >
                {renderTextWithSafeLinks(displayedText, true)}
              </p>
              {isCollapsible && (
                <button
                  type="button"
                  data-testid="expand-message-btn"
                  data-nawa-el="user-message-expand-btn"
                  aria-expanded={isExpanded}
                  onClick={() => setIsExpanded((prev) => !prev)}
                  className="mt-2 inline-flex min-h-[30px] items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1 text-xs font-medium text-teal-200 transition-colors hover:bg-white/20"
                >
                  {isExpanded ? (
                    <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{isExpanded ? 'إظهار أقل' : 'عرض الرسالة كاملة'}</span>
                </button>
              )}
            </div>
          )}

          {(showCopy || showTime) && (
            <div className="mt-2 flex items-center justify-between gap-3 text-[11px] text-slate-300">
              {showCopy ? (
                <button
                  type="button"
                  data-testid="copy-message-btn"
                  data-nawa-el="user-message-copy-btn"
                  onClick={() => void handleCopyMessage()}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
                >
                  {copiedMessage ? (
                    <Check className="h-3 w-3 text-teal-300" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3 w-3" aria-hidden="true" />
                  )}
                  <span>{copiedMessage ? 'تم النسخ' : 'نسخ'}</span>
                </button>
              ) : (
                <span />
              )}

              <div className="flex items-center gap-1.5">
                <span>{userLabel}</span>
                {showTime && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-tabular">
                      {formatTime(message.timestamp)}
                    </span>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const targetKey = (message.promptForReply || message.matchedKey || '').trim();
    const cleaned = draftValue.trim();
    if (!targetKey || !cleaned) return;
    onTeachCorrection(targetKey, cleaned);
    setIsEditing(false);
    setJustSaved(true);
    window.setTimeout(() => setJustSaved(false), 2500);
  };

  const canCorrect = Boolean(message.promptForReply || message.matchedKey);

  const modelRadius = messageStyle?.modelRadiusPx ?? 16;
  const showModelTime = !messageStyle?.hideTimestamps;
  const showModelCopy = !messageStyle?.hideCopyButton;
  const modelLabel = messageStyle?.modelLabel?.trim() || 'نواة';

  return (
    <div className="flex justify-end">
      <div
        data-testid="chat-message-model"
        data-nawa-el="model-message-bubble"
        className="w-full max-w-[95%] sm:max-w-[88%] px-4 py-3.5 text-slate-800 border border-slate-200 bg-white"
        style={{
          borderRadius: `${modelRadius}px`,
          background: messageStyle?.modelBgColor || undefined,
          color: messageStyle?.modelTextColor || undefined,
          borderColor: messageStyle?.modelBorderColor || undefined,
        }}
      >
        {/* Top metadata row */}
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          {message.origin === 'web_learned' ? (
            <span data-nawa-el="model-message-label" className="inline-flex items-center gap-1.5 text-blue-700 font-medium">
              <Globe className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>بحث من الويب</span>
            </span>
          ) : (
            <span data-nawa-el="model-message-label" className="font-medium text-slate-500">{modelLabel}</span>
          )}
          {showModelTime && (
            <span data-nawa-el="model-message-time" className="text-slate-400 font-mono-tabular">
              {formatTime(message.timestamp)}
            </span>
          )}
        </div>

        {/* Message body or inline correction editor (isolated from fenced code) */}
        {isEditing ? (
          <form onSubmit={handleSave} className="space-y-2.5">
            <textarea
              value={draftValue}
              onChange={(e) => setDraftValue(e.target.value)}
              rows={3}
              aria-label="تعديل الرد"
              className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-teal-700 focus:bg-white focus:outline-none"
              required
            />
            <div className="flex items-center gap-2">
              <button
                type="submit"
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-teal-800 whitespace-nowrap shrink-0"
              >
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
                <span>حفظ التعديل</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsEditing(false);
                  setDraftValue(message.text);
                }}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                <span>إلغاء</span>
              </button>
            </div>
          </form>
        ) : (
          proseText && (
            <div>
              <p
                data-testid="message-text-body"
                data-nawa-el="model-message-text"
                className="whitespace-pre-wrap text-[15px] leading-7 text-slate-800"
                style={messageStyle?.fontSizePx ? { fontSize: `${messageStyle.fontSizePx}px` } : undefined}
              >
                {renderTextWithSafeLinks(displayedText, false)}
              </p>
              {isCollapsible && (
                <button
                  type="button"
                  data-testid="expand-message-btn"
                  data-nawa-el="model-message-expand-btn"
                  aria-expanded={isExpanded}
                  onClick={() => setIsExpanded((prev) => !prev)}
                  className="mt-2 inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-teal-700/30 bg-teal-50/70 px-3 py-1 text-xs font-medium text-teal-800 transition-colors hover:bg-teal-100/80"
                >
                  {isExpanded ? (
                    <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{isExpanded ? 'إظهار أقل' : 'عرض الرسالة كاملة'}</span>
                </button>
              )}
            </div>
          )
        )}

        {/* Preview Interaction Actions Performed by Nawa */}
        {previewCommands.length > 0 && (
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {previewCommands.map((cmd) => (
              <span
                key={cmd.id}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900"
              >
                <Bot className="h-3.5 w-3.5 shrink-0 text-amber-700" aria-hidden="true" />
                <span>
                  {cmd.note ||
                    `تفاعل مع (${cmd.targetArtifactId}): ${cmd.action}`}
                </span>
              </span>
            ))}
          </div>
        )}

        {/* Interactive Live Apps, Games, Widgets & Editable Browser Pages */}
        {generatedApps.length > 0 && (
          <div className="mt-3 space-y-3">
            {generatedApps.map((app) => (
              <InteractivePreviewCard
                key={app.id}
                app={app}
                liveState={liveArtifactStates?.[app.artifactId]}
                pendingCommands={activePreviewCommands}
                onArtifactStateUpdate={onArtifactStateUpdate}
                onUpdateAppHtml={onUpdateAppHtml}
              />
            ))}
          </div>
        )}

        {/* Data Analysis & Editable Tables */}
        {generatedDatasets.length > 0 && (
          <div className="mt-3 space-y-3">
            {generatedDatasets.map((ds) => (
              <GeneratedDataCard
                key={ds.id}
                dataset={ds}
                onUpdateDataset={onUpdateDataset}
              />
            ))}
          </div>
        )}

        {/* Generated Scripts & Documents (Strictly isolated from message prose) */}
        {generatedFiles.length > 0 && (
          <div className="mt-3 space-y-2.5">
            {generatedFiles.map((file) => (
              <GeneratedScriptCard key={file.id} file={file} />
            ))}
          </div>
        )}

        {/* Inline Video Result Card (owned and controlled exclusively by Nawa in chat) */}
        {message.videoResult && (
          <InlineVideoCard
            videoResult={message.videoResult}
            onOpenEditor={onOpenEditor}
          />
        )}

        {/* Inline 2D Colorful Animation Cards */}
        {message.animation2dScenes && message.animation2dScenes.length > 0 && (
          <div className="mt-3 space-y-3">
            {message.animation2dScenes.map((anim) => (
              <InlineAnimation2DCard
                key={anim.id}
                scene={anim}
                onOpenStudio={onOpenAnimationStudio}
                compact
                autoPlay
              />
            ))}
          </div>
        )}

        {/* External Browser Links (connected live to this chat) */}
        {externalLinks.length > 0 && (
          <div
            data-testid="external-links-card"
            className="mt-3 space-y-2 rounded-xl border border-blue-200 bg-blue-50/50 p-3"
          >
            <p className="flex items-center gap-1.5 text-xs font-semibold text-blue-900">
              <Globe className="h-3.5 w-3.5 shrink-0 text-blue-700" aria-hidden="true" />
              <span>روابط تفتح مباشرة في متصفحك الخارجي:</span>
            </p>
            <div className="space-y-1.5">
              {externalLinks.map((link) => {
                const directTargetUrl =
                  link.url && /^https?:\/\//i.test(link.url)
                    ? link.url
                    : 'https://www.google.com/';
                const useAndroidIntent = isAndroidStandaloneOrWebView();
                const androidDirectIntentUrl = useAndroidIntent
                  ? buildAndroidBrowserIntentUrl(directTargetUrl)
                  : null;
                const finalHref = androidDirectIntentUrl || directTargetUrl;

                return (
                  <div
                    key={link.id}
                    className="flex flex-col gap-2 rounded-lg border border-blue-100 bg-white px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-semibold text-slate-900">
                        {link.title}
                      </p>
                      {link.description && (
                        <p className="line-clamp-2 text-[11px] text-slate-500">
                          {link.description}
                        </p>
                      )}
                      <p dir="ltr" className="truncate text-left text-[11px] text-slate-400 font-mono-tabular">
                        {directTargetUrl}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0 sm:justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          void copyTextToClipboard(directTargetUrl).then((ok) => {
                            if (ok) {
                              setCopiedLinkId(link.id);
                              window.setTimeout(() => setCopiedLinkId(null), 2000);
                            }
                          });
                        }}
                        title="نسخ الرابط"
                        className="inline-flex min-h-[36px] items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 whitespace-nowrap"
                      >
                        {copiedLinkId === link.id ? (
                          <Check className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>{copiedLinkId === link.id ? 'تم النسخ' : 'نسخ الرابط'}</span>
                      </button>
                      <a
                        href={finalHref}
                        {...(androidDirectIntentUrl
                          ? {}
                          : { target: '_blank', rel: 'noopener noreferrer' })}
                        data-testid="open-external-browser-btn"
                        className="inline-flex min-h-[36px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-teal-800 whitespace-nowrap sm:flex-initial"
                      >
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>فتح في متصفح الهاتف</span>
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Web sources if present */}
        {message.sources && message.sources.length > 0 && (
          <div className="mt-3 border-t border-slate-100 pt-2.5">
            <p className="mb-1.5 text-xs font-medium text-slate-500">مصادر الويب:</p>
            <ul className="space-y-1">
              {message.sources.map((src) => {
                const safeSrc = sanitizeExternalUrl(src.uri);
                if (!safeSrc) return null;
                return (
                  <li key={safeSrc}>
                    <a
                      href={safeSrc}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs text-blue-700 hover:underline max-w-full"
                    >
                      <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span className="truncate">{src.title}</span>
                    </a>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {/* Action bar: Copy message + Edit response */}
        {!isEditing && (showModelCopy || canCorrect || justSaved) && (
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2">
            <div className="flex items-center gap-3">
              {showModelCopy && (
                <button
                  type="button"
                  data-testid="copy-message-btn"
                  data-nawa-el="model-message-copy-btn"
                  onClick={() => void handleCopyMessage()}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 transition-colors hover:text-teal-700 whitespace-nowrap shrink-0"
                >
                  {copiedMessage ? (
                    <Check className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{copiedMessage ? 'تم النسخ' : 'نسخ'}</span>
                </button>
              )}

              {canCorrect && (
                <button
                  type="button"
                  data-nawa-el="model-message-edit-btn"
                  onClick={() => {
                    setDraftValue(message.text);
                    setIsEditing(true);
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 transition-colors hover:text-teal-700 whitespace-nowrap shrink-0"
                >
                  <PenLine className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>تعديل الرد</span>
                </button>
              )}
            </div>

            {justSaved && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-teal-700">
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                <span>تم الحفظ</span>
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
