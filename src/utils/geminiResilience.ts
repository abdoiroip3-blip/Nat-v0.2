export const FAST_RELIABLE_MODEL = 'gemini-3.5-flash-lite';
export const SECONDARY_MODEL = 'gemini-4-hydrogen';

export const DEFAULT_COOLDOWN_MS = 180_000; // 3 minutes
export const DEFAULT_FAST_TIMEOUT_MS = 22_000;
export const DEFAULT_SECONDARY_TIMEOUT_MS = 12_000;

export function isModelOverloadOrTimeoutError(error: unknown): boolean {
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return (
    msg.includes('503') ||
    msg.includes('unavailable') ||
    msg.includes('high demand') ||
    msg.includes('etimedout') ||
    msg.includes('model_attempt_timeout') ||
    msg.includes('timeout') ||
    msg.includes('500') ||
    msg.includes('internal')
  );
}

export function isTransientGeminiError(error: unknown): boolean {
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return (
    isModelOverloadOrTimeoutError(error) ||
    msg.includes('429') ||
    msg.includes('resource_exhausted') ||
    msg.includes('econnreset') ||
    msg.includes('econnrefused') ||
    msg.includes('eai_again') ||
    msg.includes('fetch failed') ||
    msg.includes('socket') ||
    msg.includes('und_err') ||
    msg.includes('aborted')
  );
}

export function isQuotaOrRateLimitError(error: unknown): boolean {
  const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return msg.includes('429') || msg.includes('resource_exhausted');
}

export function isRequestAbortedError(error: unknown): boolean {
  if (!error) return false;
  if (error instanceof Error && error.name === 'AbortError') return true;
  const msg = error instanceof Error ? error.message : String(error);
  return msg === 'REQUEST_ABORTED' || msg.includes('user_stop');
}

export function withAttemptTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<T> {
  if (signal?.aborted) {
    return Promise.reject(new Error('REQUEST_ABORTED'));
  }

  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(`MODEL_ATTEMPT_TIMEOUT_${timeoutMs}ms`));
    }, timeoutMs);

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('REQUEST_ABORTED'));
    };

    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };

    signal?.addEventListener('abort', onAbort, { once: true });

    promise.then(
      (val) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(val);
      },
      (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      }
    );
  });
}

export class ModelHealthTracker {
  private cooldownUntil = new Map<string, number>();
  private searchCooldownUntil = 0;

  isInCooldown(model: string, now = Date.now()): boolean {
    const until = this.cooldownUntil.get(model) ?? 0;
    if (until <= now) {
      if (until > 0) this.cooldownUntil.delete(model);
      return false;
    }
    return true;
  }

  markDegraded(model: string, durationMs = DEFAULT_COOLDOWN_MS, now = Date.now()): void {
    this.cooldownUntil.set(model, now + Math.max(1000, durationMs));
  }

  clearCooldown(model: string): void {
    this.cooldownUntil.delete(model);
  }

  isSearchGroundingInCooldown(now = Date.now()): boolean {
    return this.searchCooldownUntil > now;
  }

  markSearchGroundingDegraded(durationMs = DEFAULT_COOLDOWN_MS, now = Date.now()): void {
    this.searchCooldownUntil = now + Math.max(1000, durationMs);
  }

  selectAttemptPlan(options?: {
    hasRichMedia?: boolean;
    now?: number;
  }): Array<{ model: string; timeoutMs: number }> {
    const now = options?.now ?? Date.now();
    const fastTimeout = options?.hasRichMedia ? 38_000 : DEFAULT_FAST_TIMEOUT_MS;
    const secondaryTimeout = options?.hasRichMedia ? 24_000 : DEFAULT_SECONDARY_TIMEOUT_MS;

    const plan: Array<{ model: string; timeoutMs: number }> = [
      { model: FAST_RELIABLE_MODEL, timeoutMs: fastTimeout },
      { model: FAST_RELIABLE_MODEL, timeoutMs: fastTimeout },
    ];

    if (!this.isInCooldown(SECONDARY_MODEL, now)) {
      plan.push({ model: SECONDARY_MODEL, timeoutMs: secondaryTimeout });
    } else {
      plan.push({ model: FAST_RELIABLE_MODEL, timeoutMs: fastTimeout });
    }

    return plan;
  }
}

export async function runWithModelResilience<T>(
  tracker: ModelHealthTracker,
  fn: (model: string) => Promise<T>,
  options?: {
    hasRichMedia?: boolean;
    signal?: AbortSignal;
    delaysMs?: number[];
  }
): Promise<T> {
  const plan = tracker.selectAttemptPlan({ hasRichMedia: options?.hasRichMedia });
  const delays = options?.delaysMs ?? [450, 1100];
  let lastError: unknown;

  for (let i = 0; i < plan.length; i++) {
    if (options?.signal?.aborted) {
      throw new Error('REQUEST_ABORTED');
    }
    const { model, timeoutMs } = plan[i];
    try {
      const result = await withAttemptTimeout(fn(model), timeoutMs, options?.signal);
      tracker.clearCooldown(model);
      return result;
    } catch (err) {
      lastError = err;
      if (isRequestAbortedError(err) || options?.signal?.aborted) {
        throw err;
      }
      if (isModelOverloadOrTimeoutError(err) && model !== FAST_RELIABLE_MODEL) {
        tracker.markDegraded(model);
      }
      if (i < plan.length - 1 && isTransientGeminiError(err)) {
        const waitMs = delays[Math.min(i, delays.length - 1)] ?? 600;
        await new Promise((resolve) => setTimeout(resolve, waitMs));
        continue;
      }
      throw err;
    }
  }

  throw lastError;
}
