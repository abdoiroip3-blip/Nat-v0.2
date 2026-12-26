import type { Content } from '@google/genai';

export interface RawHistoryItem {
  role: 'user' | 'model';
  text: string;
}

export interface ExtractedGeminiResponseInfo {
  text: string;
  finishReason?: string;
  hasFunctionCalls: boolean;
}

export function extractGeminiResponseInfo(response: unknown): ExtractedGeminiResponseInfo {
  const res = response as {
    text?: string;
    functionCalls?: unknown[];
    candidates?: Array<{
      finishReason?: string;
      content?: {
        parts?: Array<{
          text?: string;
          thought?: boolean;
          functionCall?: unknown;
        }>;
      };
    }>;
  } | null | undefined;

  if (!res) {
    return { text: '', hasFunctionCalls: false };
  }

  let primaryText = '';
  try {
    if (typeof res.text === 'string') {
      primaryText = res.text.trim();
    }
  } catch {
    primaryText = '';
  }

  const candidate = res.candidates?.[0];
  const finishReason = candidate?.finishReason;
  const parts = Array.isArray(candidate?.content?.parts)
    ? candidate.content.parts
    : [];

  if (!primaryText && parts.length > 0) {
    primaryText = parts
      .filter((p) => p && !p.thought && typeof p.text === 'string')
      .map((p) => p.text as string)
      .join('')
      .trim();
  }

  const hasFunctionCalls =
    (Array.isArray(res.functionCalls) && res.functionCalls.length > 0) ||
    parts.some((p) => Boolean(p?.functionCall));

  return {
    text: primaryText,
    finishReason,
    hasFunctionCalls,
  };
}

export function normalizeGeminiHistory(history: unknown): Content[] {
  if (!Array.isArray(history)) return [];

  const merged: Array<{ role: 'user' | 'model'; text: string }> = [];
  for (const item of history) {
    if (
      !item ||
      typeof item !== 'object' ||
      ((item as RawHistoryItem).role !== 'user' &&
        (item as RawHistoryItem).role !== 'model') ||
      typeof (item as RawHistoryItem).text !== 'string'
    ) {
      continue;
    }
    const cleanText = (item as RawHistoryItem).text.trim();
    if (!cleanText) continue;

    const role = (item as RawHistoryItem).role;
    const prev = merged[merged.length - 1];
    if (prev && prev.role === role) {
      prev.text = `${prev.text}\n${cleanText}`;
    } else {
      merged.push({ role, text: cleanText });
    }
  }

  const contents: Content[] = merged.map((m) => ({
    role: m.role,
    parts: [{ text: m.text }],
  }));

  if (contents.length > 0 && contents[0].role === 'model') {
    contents.unshift({
      role: 'user',
      parts: [{ text: '[بداية جلسة المحادثة الحالية]' }],
    });
  }

  return contents;
}

export function safeParseGeminiJson<T extends Record<string, unknown>>(
  rawText: string | undefined | null,
  fallback: T
): T {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    return fallback;
  }

  let candidate = rawText.trim();
  const fenced = candidate.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenced && fenced[1]) {
    candidate = fenced[1].trim();
  }

  try {
    const parsed = JSON.parse(candidate);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as T;
    }
  } catch {
    const firstBrace = candidate.indexOf('{');
    const lastBrace = candidate.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        const sliced = candidate.slice(firstBrace, lastBrace + 1);
        const parsed = JSON.parse(sliced);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as T;
        }
      } catch {
        // fall through to fallback
      }
    }
  }

  return fallback;
}

export interface ToolSummaryInput {
  apps: Array<{ kind: string; title: string; sourceUrl?: string }>;
  previewCommands: Array<{ note?: string; targetArtifactId: string; action: string }>;
  datasets: Array<{ title: string }>;
  files: Array<{ filename: string; title: string }>;
  externalLinks: Array<{ title: string; url: string }>;
}

export function buildToolSuccessFallbackReply(summary: ToolSummaryInput): string {
  const lines: string[] = [];

  for (const app of summary.apps) {
    if (app.kind === 'browser') {
      lines.push(
        `جهّزت لك معاينة المتصفح الحية القابلة للتعديل «${app.title}» ويمكنك تعديل أي عنصر فيها مباشرة أو إخباري بالتعديل التالي.`
      );
    } else if (app.kind === 'game') {
      lines.push(`صمّمت لك لعبة «${app.title}» داخل المعاينة الحية في المحادثة لتجربتها مباشرة.`);
    } else {
      lines.push(`أنشأت لك المعاينة التفاعلية «${app.title}» مباشرة في المحادثة.`);
    }
  }

  for (const cmd of summary.previewCommands) {
    lines.push(cmd.note || `نفّذت أمر (${cmd.action}) على المعاينة (${cmd.targetArtifactId}).`);
  }

  for (const ds of summary.datasets) {
    lines.push(`حلّلت البيانات وجهّزت جدول «${ds.title}» التفاعلي مع الإحصائيات والرسوم البيانية.`);
  }

  for (const file of summary.files) {
    lines.push(`أعددت لك الملف «${file.filename || file.title}» في البطاقة المخصصة للنسخ والتحميل.`);
  }

  if (lines.length === 0 && summary.externalLinks.length > 0) {
    lines.push(`جهّزت لك بطاقة فتح الرابط في المتصفح: ${summary.externalLinks[0].title}.`);
  }

  return lines.join('\n');
}

export function classifyApiError(error: unknown): { status: number; message: string } {
  const msg = error instanceof Error ? error.message : String(error);
  if (
    msg === 'MISSING_API_KEY' ||
    msg.includes('API_KEY_INVALID') ||
    /API key not valid/i.test(msg)
  ) {
    return {
      status: 500,
      message:
        'تعذر الوصول إلى مفتاح Gemini API. يرجى التحقق من إعداد المفتاح في لوحة Settings > Secrets.',
    };
  }
  if (msg.includes('PERMISSION_DENIED') || /\b403\b/.test(msg)) {
    return {
      status: 403,
      message:
        'تم رفض الصلاحية من خدمة Gemini. يرجى مراجعة مفتاح API في لوحة Settings > Secrets.',
    };
  }
  if (msg.includes('RESOURCE_EXHAUSTED') || /\b429\b/.test(msg)) {
    return {
      status: 429,
      message:
        'تم تجاوز حد الاستخدام المؤقت لنموذج Gemini. يرجى المحاولة مجدداً بعد لحظات.',
    };
  }
  if (msg.includes('NOT_FOUND') || /\b404\b/.test(msg)) {
    return {
      status: 502,
      message:
        'تعذر الوصول إلى أحد نماذج أو مسارات Gemini المطلوبة حالياً. يرجى المحاولة مجدداً.',
    };
  }
  if (msg.includes('503') || msg.includes('UNAVAILABLE') || msg.includes('high demand')) {
    return {
      status: 503,
      message:
        'تشهد خدمة Gemini ضغطاً مؤقتاً في الوقت الحالي. يرجى الضغط على إعادة المحاولة بعد لحظات.',
    };
  }
  if (msg.includes('INVALID_ARGUMENT') || /\b400\b/.test(msg)) {
    return {
      status: 400,
      message:
        'تعذر تمرير أحد المدخلات أو المرفقات للنموذج بصيغته الحالية. جرّب إعادة صياغة الطلب أو إرسال ملف أصغر.',
    };
  }
  if (
    /browserType\.launch|Executable doesn't exist|chrome-headless-shell/i.test(msg)
  ) {
    return {
      status: 503,
      message:
        'تعذر تشغيل جلسة التصفح على الخادم مؤقتاً؛ يمكنك فتح الرابط مباشرة في متصفح هاتفك الخارجي أو إعادة المحاولة.',
    };
  }
  return {
    status: 500,
    message: `حدث خطأ أثناء الاتصال بنموذج Gemini: ${msg}`,
  };
}
