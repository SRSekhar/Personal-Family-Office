import { createHash, randomUUID } from 'node:crypto';

import type { AiErrorCode, AiRequestLogEntry, AiRequestOutcome } from './contracts.js';

/**
 * Request logging with sensitive-data protection.
 *
 * A log entry never stores a raw prompt or response. It stores:
 *
 * - SHA-256 digests of the prompt and response, so an entry can
 *   prove what was sent without revealing it;
 * - the names of any credential-like patterns detected (the
 *   matched text itself is never stored; `promptExcerpt` is always
 *   empty — audit slice A — because even a redacted excerpt can
 *   carry household financial detail);
 * - token counts, latency, provider/model identity and outcome.
 *
 * Redaction covers credential-shaped content: `key=`, `token=`,
 * `password=`, `secret=`, bearer tokens, `sk-` keys and AWS-style
 * access-key ids. Prompts must not contain account numbers, PANs or
 * household financial identifiers in the first place — see
 * `scanPromptForSensitiveContent()` in the client, which rejects
 * such prompts before any provider sees them. The log is bounded
 * (default 1000 entries); overflow is counted in `droppedEntries`,
 * never silently hidden.
 */

const REDACTION_PATTERNS: ReadonlyArray<{ name: string; pattern: RegExp }> = [
    {
        name: 'credential-assignment',
        pattern:
            /(api[_-]?key|apikey|secret|password|passwd|token|bearer|credential|private[_-]?key)\s*[:=]\s*\S+/gi,
    },
    { name: 'bearer-token', pattern: /Bearer\s+[A-Za-z0-9._\-+/=]+/g },
    { name: 'sk-key', pattern: /\bsk-[A-Za-z0-9]{8,}\b/g },
    { name: 'aws-access-key', pattern: /\bAKIA[0-9A-Z]{16}\b/g },
];

export interface RedactionResult {
    readonly text: string;
    readonly redactedFields: readonly string[];
}

export function redactSensitiveText(text: string): RedactionResult {
    let redacted = text;
    const redactedFields: string[] = [];
    for (const { name, pattern } of REDACTION_PATTERNS) {
        pattern.lastIndex = 0;
        if (pattern.test(redacted)) {
            redactedFields.push(name);
            pattern.lastIndex = 0;
            redacted = redacted.replace(pattern, '[REDACTED]');
        }
    }
    return { text: redacted, redactedFields };
}

export function sha256Hex(text: string): string {
    return createHash('sha256').update(text, 'utf8').digest('hex');
}

export interface AiRequestLogger {
    readonly maxEntries: number;
    readonly droppedEntries: number;
    append(
        entry: Omit<
            AiRequestLogEntry,
            'id' | 'promptDigest' | 'promptExcerpt' | 'redactedFields'
        > & {
            prompt: string;
            responseText?: string;
        },
    ): AiRequestLogEntry;
    entries(): readonly AiRequestLogEntry[];
}

export function createAiRequestLogger(maxEntries = 1000): AiRequestLogger {
    if (!Number.isInteger(maxEntries) || maxEntries <= 0) {
        throw new RangeError('Request logger maxEntries must be a positive integer.');
    }
    const stored: AiRequestLogEntry[] = [];
    let dropped = 0;
    const logger: AiRequestLogger = {
        maxEntries,
        get droppedEntries(): number {
            return dropped;
        },
        append(entry): AiRequestLogEntry {
            const { redactedFields } = redactSensitiveText(entry.prompt);
            const logged: AiRequestLogEntry = {
                id: randomUUID(),
                at: entry.at,
                providerKind: entry.providerKind,
                modelId: entry.modelId,
                purpose: entry.purpose,
                promptDigest: sha256Hex(entry.prompt),
                ...(entry.responseText !== undefined
                    ? { responseDigest: sha256Hex(entry.responseText) }
                    : {}),
                promptExcerpt: '',
                redactedFields,
                ...(entry.promptTokens !== undefined ? { promptTokens: entry.promptTokens } : {}),
                ...(entry.completionTokens !== undefined
                    ? { completionTokens: entry.completionTokens }
                    : {}),
                latencyMs: entry.latencyMs,
                outcome: entry.outcome,
                ...(entry.errorCode !== undefined ? { errorCode: entry.errorCode } : {}),
            };
            stored.push(logged);
            while (stored.length > maxEntries) {
                stored.shift();
                dropped += 1;
            }
            return { ...logged };
        },
        entries(): readonly AiRequestLogEntry[] {
            return stored.map((entry) => ({ ...entry }));
        },
    };
    return logger;
}

export type { AiRequestOutcome, AiErrorCode };
