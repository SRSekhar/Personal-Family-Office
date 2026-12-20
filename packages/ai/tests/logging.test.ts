import { describe, expect, it } from 'vitest';

import { createAiRequestLogger, redactSensitiveText, sha256Hex } from '../src/logging.js';

describe('redaction', () => {
    it('redacts credential assignments, bearer tokens, sk keys and AWS keys', () => {
        const result = redactSensitiveText(
            'call with api_key=supersecret and Bearer abcdefgh12345678 and sk-abcdefgh12345678 and AKIAIOSFODNN7EXAMPLE',
        );
        expect(result.text).not.toContain('supersecret');
        expect(result.text).not.toContain('abcdefgh12345678');
        expect(result.text).not.toContain('AKIAIOSFODNN7EXAMPLE');
        expect(result.redactedFields).toContain('credential-assignment');
        expect(result.redactedFields).toContain('bearer-token');
        expect(result.redactedFields).toContain('sk-key');
        expect(result.redactedFields).toContain('aws-access-key');
    });

    it('leaves ordinary financial text untouched', () => {
        const text = 'Revenue was 1,250,000 paise in FY26; net margin 0.12.';
        expect(redactSensitiveText(text).text).toBe(text);
    });
});

describe('request logger', () => {
    it('stores digests only, never a raw or redacted excerpt', () => {
        const logger = createAiRequestLogger();
        const entry = logger.append({
            at: '2026-12-01T00:00:00Z',
            providerKind: 'local',
            modelId: 'pfo-local-stub',
            purpose: 'research',
            prompt: 'Summarise with token=should-not-appear-in-logs.',
            responseText: 'Stub answer.',
            promptTokens: 0,
            completionTokens: 0,
            latencyMs: 3,
            outcome: 'success',
        });
        expect(entry.promptDigest).toBe(
            sha256Hex('Summarise with token=should-not-appear-in-logs.'),
        );
        // Digest only (audit slice A): no raw or redacted excerpt.
        expect(entry.promptExcerpt).toBe('');
        expect(entry.redactedFields).toContain('credential-assignment');
        expect(entry.responseDigest).toBe(sha256Hex('Stub answer.'));
    });

    it('bounds entries and counts dropped ones instead of hiding overflow', () => {
        const logger = createAiRequestLogger(2);
        const base = {
            at: '2026-12-01T00:00:00Z',
            providerKind: 'local' as const,
            modelId: 'pfo-local-stub',
            purpose: 'research',
            latencyMs: 1,
            outcome: 'success' as const,
        };
        logger.append({ ...base, prompt: 'one' });
        logger.append({ ...base, prompt: 'two' });
        logger.append({ ...base, prompt: 'three' });
        expect(logger.entries()).toHaveLength(2);
        expect(logger.droppedEntries).toBe(1);
        expect(logger.entries()[0]?.promptExcerpt).toBe('');
    });
});
