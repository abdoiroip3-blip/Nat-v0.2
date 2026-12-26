export type ChatLoadingKind = 'thinking' | 'web' | 'media' | 'local';

export const USER_STOP_REASON = 'user_stop';
export const REQUEST_TIMEOUT_REASON = 'request_timeout';
export const CLIENT_TEXT_TIMEOUT_MS = 55_000;
export const CLIENT_MEDIA_TIMEOUT_MS = 95_000;

export function buildExternalSessionIdForConv(
  conversationId: string | undefined,
  agentId: string
): string {
  const raw = (conversationId || agentId || 'nawa')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 28);
  return `ext-${raw || 'nawa'}`;
}

export function setConvMapValue<T>(
  prev: Record<string, T>,
  convId: string,
  value: T
): Record<string, T> {
  if (!convId) return prev;
  if (prev[convId] === value) return prev;
  return { ...prev, [convId]: value };
}

export function clearConvMapKey<T>(
  prev: Record<string, T>,
  convId: string
): Record<string, T> {
  if (!convId || !(convId in prev)) return prev;
  const next = { ...prev };
  delete next[convId];
  return next;
}

export function isUserStopAbort(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted && signal.reason === USER_STOP_REASON) {
    return true;
  }
  if (err === USER_STOP_REASON) return true;
  if (err instanceof Error && err.message === USER_STOP_REASON) return true;
  return false;
}

export function isRequestTimeoutAbort(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted && signal.reason === REQUEST_TIMEOUT_REASON) {
    return true;
  }
  if (err === REQUEST_TIMEOUT_REASON) return true;
  if (err instanceof Error && err.message === REQUEST_TIMEOUT_REASON) return true;
  return false;
}

export function resolveClientTimeoutMs(hasMedia: boolean): number {
  return hasMedia ? CLIENT_MEDIA_TIMEOUT_MS : CLIENT_TEXT_TIMEOUT_MS;
}
