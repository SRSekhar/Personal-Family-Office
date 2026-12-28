import { describe, expect, it, vi } from 'vitest';

import { AiError } from '../src/contracts.js';
import {
    computeRetryDelayMs,
    isRetryableError,
    retryWithBackoff,
    withTimeout,
} from '../src/retry.js';

describe('retry classification', () => {
    it('retries transient failures only', () => {
        expect(isRetryableError(new AiError('provider-unavailable', 'down'))).toBe(true);
        expect(isRetryableError(new AiError('rate-limited', 'slow down'))).toBe(true);
        expect(isRetryableError(new AiError('provider-timeout', 'slow'))).toBe(true);
        expect(isRetryableError(new AiError('invalid-config', 'bad'))).toBe(false);
        expect(isRetryableError(new AiError('ai-disabled', 'off'))).toBe(false);
        expect(isRetryableError(new AiError('unauthorized', 'no'))).toBe(false);
        expect(isRetryableError(new Error('plain'))).toBe(false);
    });

    it('computes capped exponential delays', () => {
        expect(computeRetryDelayMs(0, 100, 1000)).toBeGreaterThanOrEqual(100);
        expect(computeRetryDelayMs(0, 100, 1000)).toBeLessThanOrEqual(110);
        expect(computeRetryDelayMs(10, 100, 1000)).toBeLessThanOrEqual(1100);
    });
});

describe('withTimeout', () => {
    it('returns the result when the task finishes in time', async () => {
        await expect(withTimeout(Promise.resolve('ok'), 1000)).resolves.toBe('ok');
    });

    it('times out a slow task with a provider-timeout error', async () => {
        const slow = new Promise<string>((resolve) => setTimeout(() => { resolve('late'); }, 200));
        await expect(withTimeout(slow, 10)).rejects.toMatchObject({ code: 'provider-timeout' });
    });

    it('honours an already-aborted signal', async () => {
        const controller = new AbortController();
        controller.abort();
        await expect(
            withTimeout(Promise.resolve('ok'), 1000, controller.signal),
        ).rejects.toMatchObject({ code: 'provider-timeout' });
    });
});

describe('retryWithBackoff', () => {
    it('retries transient failures and reports the attempt count', async () => {
        let calls = 0;
        const sleep = vi.fn(() => Promise.resolve());
        const { result, attempts } = await retryWithBackoff(
            () => {
                calls += 1;
                if (calls < 3) {
                    return Promise.reject(new AiError('provider-unavailable', 'down'));
                }
                return Promise.resolve('done');
            },
            { maxAttempts: 3, baseDelayMs: 10, maxDelayMs: 100, sleep },
        );
        expect(result).toBe('done');
        expect(attempts).toBe(3);
        expect(sleep).toHaveBeenCalledTimes(2);
    });

    it('does not retry non-retryable failures', async () => {
        const sleep = vi.fn(() => Promise.resolve());
        let calls = 0;
        await expect(
            retryWithBackoff(
                () => {
                    calls += 1;
                    return Promise.reject(new AiError('invalid-config', 'bad'));
                },
                { maxAttempts: 3, baseDelayMs: 10, maxDelayMs: 100, sleep },
            ),
        ).rejects.toMatchObject({ code: 'invalid-config' });
        expect(calls).toBe(1);
        expect(sleep).not.toHaveBeenCalled();
    });

    it('throws the last error when attempts are exhausted', async () => {
        await expect(
            retryWithBackoff(
                () => Promise.reject(new AiError('rate-limited', 'slow down')),
                { maxAttempts: 2, baseDelayMs: 0, maxDelayMs: 0, sleep: () => Promise.resolve() },
            ),
        ).rejects.toMatchObject({ code: 'rate-limited' });
    });

    it('rejects invalid policies before any attempt', async () => {
        await expect(
            retryWithBackoff(() => Promise.resolve('x'), { maxAttempts: 0, baseDelayMs: 0, maxDelayMs: 0 }),
        ).rejects.toThrow('maxAttempts');
    });
});

describe('Day 10 hardening: retry policy ceilings', () => {
    it('rejects unbounded attempts and non-finite or excessive delays before any attempt', async () => {
        let calls = 0;
        const task = (): Promise<string> => {
            calls += 1;
            return Promise.resolve('x');
        };
        await expect(
            retryWithBackoff(task, { maxAttempts: 11, baseDelayMs: 0, maxDelayMs: 0 }),
        ).rejects.toThrow(/maxAttempts/);
        await expect(
            retryWithBackoff(task, { maxAttempts: 2, baseDelayMs: Number.NaN, maxDelayMs: 0 }),
        ).rejects.toThrow(/delays/);
        await expect(
            retryWithBackoff(task, { maxAttempts: 2, baseDelayMs: 0, maxDelayMs: 300_001 }),
        ).rejects.toThrow(/delays/);
        expect(calls).toBe(0);
        expect(() => computeRetryDelayMs(-1, 100, 1000)).toThrow(/attempt/);
        expect(() => computeRetryDelayMs(0, Number.POSITIVE_INFINITY, 1000)).toThrow(/delays/);
    });
});
