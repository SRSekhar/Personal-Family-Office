import type { AiErrorCode } from './contracts.js';
import { AiError } from './contracts.js';

/**
 * Timeouts and retries.
 *
 * - `withTimeout()` races a task against a deadline and against the
 *   caller's abort signal. A timeout is reported as an `AiError`
 *   with code `provider-timeout`; an abort is reported the same
 *   way, because from the caller's point of view the provider did
 *   not answer in time.
 * - `retryWithBackoff()` retries transient failures only:
 *   `provider-unavailable`, `rate-limited` and `provider-timeout`.
 *   Configuration errors, disabled AI, unauthorized responses and
 *   rejected prompts are never retried. Delays grow exponentially
 *   from `baseDelayMs`, capped at `maxDelayMs`, with a small
 *   deterministic jitter so parallel clients do not retry in
 *   lockstep. The sleep function is injectable so tests can run
 *   without waiting.
 */

export const RETRYABLE_ERROR_CODES: readonly AiErrorCode[] = [
    'provider-unavailable',
    'rate-limited',
    'provider-timeout',
] as const;

export function isRetryableError(error: unknown): boolean {
    return (
        error instanceof AiError &&
        (RETRYABLE_ERROR_CODES as readonly string[]).includes(error.code)
    );
}

/** Hard ceilings: a retry policy can never schedule unbounded work. */
export const MAX_RETRY_ATTEMPTS = 10;
export const MAX_RETRY_DELAY_MS = 300_000;

function assertRetryDelays(baseDelayMs: number, maxDelayMs: number): void {
    if (
        !Number.isFinite(baseDelayMs) ||
        !Number.isFinite(maxDelayMs) ||
        baseDelayMs < 0 ||
        maxDelayMs < baseDelayMs ||
        maxDelayMs > MAX_RETRY_DELAY_MS
    ) {
        throw new RangeError(
            `Retry policy delays must satisfy 0 <= baseDelayMs <= maxDelayMs <= ${String(MAX_RETRY_DELAY_MS)}.`,
        );
    }
}

export function computeRetryDelayMs(
    attempt: number,
    baseDelayMs: number,
    maxDelayMs: number,
): number {
    if (!Number.isInteger(attempt) || attempt < 0) {
        throw new RangeError('Retry attempt must be a non-negative integer.');
    }
    assertRetryDelays(baseDelayMs, maxDelayMs);
    const exponential = baseDelayMs * 2 ** attempt;
    const capped = Math.min(exponential, maxDelayMs);
    // Deterministic jitter: up to 10% of the capped delay, derived
    // from the attempt number so retries are reproducible in tests.
    const jitter = Math.floor((capped * 0.1 * ((attempt * 37) % 10)) / 10);
    return capped + jitter;
}

export async function withTimeout<T>(
    task: Promise<T>,
    timeoutMs: number,
    signal?: AbortSignal,
): Promise<T> {
    if (timeoutMs <= 0 || !Number.isFinite(timeoutMs)) {
        throw new AiError(
            'invalid-config',
            'Timeout must be a positive finite number of milliseconds.',
        );
    }
    if (signal?.aborted) {
        throw new AiError('provider-timeout', 'Operation was aborted before it started.');
    }
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    let onAbort: (() => void) | undefined;
    try {
        const timeoutPromise = new Promise<never>((_resolve, reject) => {
            timeoutId = setTimeout(() => {
                reject(
                    new AiError(
                        'provider-timeout',
                        `Operation timed out after ${String(timeoutMs)} ms.`,
                    ),
                );
            }, timeoutMs);
            if (signal !== undefined) {
                onAbort = (): void => {
                    reject(new AiError('provider-timeout', 'Operation was aborted.'));
                };
                signal.addEventListener('abort', onAbort, { once: true });
            }
        });
        return await Promise.race([task, timeoutPromise]);
    } finally {
        if (timeoutId !== undefined) {
            clearTimeout(timeoutId);
        }
        if (signal !== undefined && onAbort !== undefined) {
            signal.removeEventListener('abort', onAbort);
        }
    }
}

export interface RetryOptions {
    readonly maxAttempts: number;
    readonly baseDelayMs: number;
    readonly maxDelayMs: number;
    readonly signal?: AbortSignal;
    readonly sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Run `task`, retrying retryable failures. Returns the first success;
 * on exhaustion, throws the last error. `maxAttempts` counts the
 * initial attempt: 1 means no retry. Throws `RangeError` for an
 * invalid policy before any attempt is made.
 */
export async function retryWithBackoff<T>(
    task: () => Promise<T>,
    options: RetryOptions,
): Promise<{ result: T; attempts: number }> {
    if (
        !Number.isInteger(options.maxAttempts) ||
        options.maxAttempts < 1 ||
        options.maxAttempts > MAX_RETRY_ATTEMPTS
    ) {
        throw new RangeError(
            `Retry policy maxAttempts must be an integer between 1 and ${String(MAX_RETRY_ATTEMPTS)}.`,
        );
    }
    assertRetryDelays(options.baseDelayMs, options.maxDelayMs);
    const sleep = options.sleep ?? defaultSleep;
    let lastError: unknown;
    for (let attempt = 0; attempt < options.maxAttempts; attempt += 1) {
        if (options.signal?.aborted) {
            throw new AiError('provider-timeout', 'Retry loop was aborted.');
        }
        try {
            const result = await task();
            return { result, attempts: attempt + 1 };
        } catch (error) {
            lastError = error;
            if (
                !isRetryableError(error) ||
                attempt === options.maxAttempts - 1 ||
                options.signal?.aborted
            ) {
                throw error;
            }
            const delay = computeRetryDelayMs(attempt, options.baseDelayMs, options.maxDelayMs);
            await sleep(delay);
        }
    }
    throw lastError;
}
