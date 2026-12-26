export interface FencedCodeBlock {
  language: string;
  content: string;
}

export const COLLAPSE_CHAR_LIMIT = 360;
export const COLLAPSE_LINE_LIMIT = 7;

export function shouldCollapseMessage(text: string): boolean {
  if (!text) return false;
  if (text.length > COLLAPSE_CHAR_LIMIT) return true;
  const lineCount = text.split('\n').length;
  return lineCount > COLLAPSE_LINE_LIMIT;
}

export function getCollapsedMessagePreview(text: string): string {
  if (!shouldCollapseMessage(text)) return text;

  const lines = text.split('\n');
  let candidate = text;

  if (lines.length > COLLAPSE_LINE_LIMIT - 1) {
    candidate = lines.slice(0, COLLAPSE_LINE_LIMIT - 1).join('\n');
  }

  if (candidate.length > 300) {
    const sliced = candidate.slice(0, 300);
    const lastSpace = Math.max(sliced.lastIndexOf(' '), sliced.lastIndexOf('\n'));
    candidate = lastSpace > 180 ? sliced.slice(0, lastSpace) : sliced;
  }

  return `${candidate.trimEnd()}…`;
}

export function extractFencedCodeBlocks(text: string): FencedCodeBlock[] {
  if (!text) return [];
  const blocks: FencedCodeBlock[] = [];
  const regex = /```([a-zA-Z0-9_+-]*)\r?\n([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const content = match[2].trim();
    if (content.length > 0) {
      blocks.push({
        language: (match[1] || 'txt').toLowerCase(),
        content,
      });
    }
  }
  return blocks;
}

export function stripFencedCodeBlocks(text: string): string {
  if (!text) return '';
  return text
    .replace(/```[a-zA-Z0-9_+-]*\r?\n[\s\S]*?```/g, '')
    .replace(/```[a-zA-Z0-9_+-]*\r?\n[\s\S]*$/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function getMessageBubbleProseText(
  text: string,
  hasDedicatedCards: boolean
): string {
  if (!text) return '';
  const hasFences = /```[a-zA-Z0-9_+-]*\r?\n/.test(text);
  if (!hasFences && !hasDedicatedCards) {
    return text;
  }
  return stripFencedCodeBlocks(text);
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === 'function'
    ) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback
  }

  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}
