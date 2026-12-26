import {
  findMemoryMatches,
  type MemoryEntry,
} from './memoryEngine.ts';

export interface StrictTaughtReply {
  text: string;
  matchedKey?: string;
}

function normalizeDigits(str: string): string {
  return str
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
}

/**
 * Safe recursive-descent arithmetic parser supporting +, -, *, /, %, parentheses.
 */
export function tryEvaluateMath(rawInput: string): number | null {
  const normalized = normalizeDigits(rawInput)
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/،/g, '.');

  const stripped = normalized
    .replace(/(?:احسب|حساب|كم|ناتج|ما هو|ما هي|يساوي|=|\?|؟)/gi, ' ')
    .trim();

  if (!stripped || !/^[0-9+\-*/%().\s]+$/.test(stripped)) {
    return null;
  }
  if (!/[+\-*/%]/.test(stripped) || !/\d/.test(stripped)) {
    return null;
  }

  const tokens = stripped.match(/\d+(?:\.\d+)?|[+\-*/%()]/g);
  if (!tokens || tokens.length === 0) return null;

  let pos = 0;

  function parseExpression(): number {
    let val = parseTerm();
    while (pos < tokens!.length && (tokens![pos] === '+' || tokens![pos] === '-')) {
      const op = tokens![pos++];
      const rhs = parseTerm();
      val = op === '+' ? val + rhs : val - rhs;
    }
    return val;
  }

  function parseTerm(): number {
    let val = parseFactor();
    while (
      pos < tokens!.length &&
      (tokens![pos] === '*' || tokens![pos] === '/' || tokens![pos] === '%')
    ) {
      const op = tokens![pos++];
      const rhs = parseFactor();
      if (op === '*') val *= rhs;
      else if (op === '/') {
        if (rhs === 0) throw new Error('DIV_ZERO');
        val /= rhs;
      } else {
        if (rhs === 0) throw new Error('DIV_ZERO');
        val %= rhs;
      }
    }
    return val;
  }

  function parseFactor(): number {
    const tok = tokens![pos];
    if (tok === '-') {
      pos++;
      return -parseFactor();
    }
    if (tok === '+') {
      pos++;
      return parseFactor();
    }
    if (tok === '(') {
      pos++;
      const val = parseExpression();
      if (tokens![pos] !== ')') throw new Error('UNCLOSED_PAREN');
      pos++;
      return val;
    }
    if (tok && /^\d+(?:\.\d+)?$/.test(tok)) {
      pos++;
      return Number(tok);
    }
    throw new Error('UNEXPECTED_TOKEN');
  }

  try {
    const result = parseExpression();
    if (pos !== tokens.length || !Number.isFinite(result)) return null;
    return Number(result.toFixed(8));
  } catch {
    return null;
  }
}

/**
 * Only returns a reply when the user explicitly taught Nawa an exact matching answer (source === 'taught')
 * or wrote an exact arithmetic expression. Never synthesizes canned fallback phrases.
 */
export function findStrictTaughtOfflineReply(
  rawInput: string,
  entries: MemoryEntry[]
): StrictTaughtReply | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  const matchResult = findMemoryMatches(trimmed, entries);
  if (matchResult.exactMatch && matchResult.exactMatch.source === 'taught') {
    return {
      text: matchResult.exactMatch.value,
      matchedKey: matchResult.exactMatch.key,
    };
  }

  const mathResult = tryEvaluateMath(trimmed);
  if (mathResult !== null) {
    return {
      text: `${mathResult}`,
    };
  }

  return null;
}
