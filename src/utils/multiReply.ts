export const MULTI_REPLY_DELIMITER = '[[SPLIT_MSG]]';

/**
 * Splits an optional multi-message response emitted by Nawa using [[SPLIT_MSG]].
 * Never forces splitting — if Nawa writes one continuous reply, returns [reply].
 * Caps visual bubbles at maxBubbles (default 12) by merging any tail segments without losing a single character.
 */
export function parseOptionalMultiReplies(rawText: string, maxBubbles = 12): string[] {
  const cleaned = (rawText || '').trim();
  if (!cleaned) return [];
  if (!cleaned.includes(MULTI_REPLY_DELIMITER)) {
    return [cleaned];
  }
  const parts = cleaned
    .split(MULTI_REPLY_DELIMITER)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  if (parts.length === 0) return [];
  const cap = Math.max(1, maxBubbles);
  if (parts.length <= cap) return parts;
  const head = parts.slice(0, cap - 1);
  const tail = parts.slice(cap - 1).join('\n\n');
  return [...head, tail];
}

/**
 * Computes a natural short typing pause before displaying subsequent chat bubbles.
 */
export function computeReplyTypingDelayMs(chunkText: string, index: number): number {
  if (index <= 0) return 0;
  const len = (chunkText || '').trim().length;
  return Math.max(350, Math.min(1100, 320 + Math.round(len * 4)));
}

/**
 * Builds a strict anti-repetition block listing both recent replies and their exact opening
 * phrases so Nawa varies phrasing naturally across turns and new conversations.
 */
export function buildAntiRepetitionBlock(recentReplies: string[]): string {
  const cleaned = Array.isArray(recentReplies)
    ? Array.from(
        new Set(
          recentReplies
            .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
            .map((s) => s.trim().replace(/\s+/g, ' '))
        )
      ).slice(-8)
    : [];
  if (cleaned.length === 0) return '';

  const openers = Array.from(
    new Set(
      cleaned
        .map((r) => r.split(/\s+/).slice(0, 6).join(' ').replace(/[،,:؛.!؟]+$/g, '').trim())
        .filter((o) => o.length >= 4)
    )
  ).slice(-6);

  const lines = [
    '### قاعدة صارمة ضد التكرار (ممنوع تماماً إعادة نفس الكلام أو نفس الافتتاحية):',
    ...cleaned.map((r, idx) => `- (${idx + 1}) ${r.slice(0, 220)}`),
  ];
  if (openers.length > 0) {
    lines.push(
      `لا تبدأي ردك بأي من هذه الافتتاحيات السابقة أبداً: ${openers.map((o) => `"${o}"`).join('، ')}. ادخلي في صلب كلامك مباشرة بأسلوب طبيعي جديد.`
    );
  }
  return lines.join('\n');
}

