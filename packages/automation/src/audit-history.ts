import { createHash } from 'node:crypto';

import {
    AutomationError,
    canonicalJson,
    requireCanonicalTimestamp,
    requireId,
    requireNonEmptyString,
    requirePayload,
    type Payload,
} from './contracts.js';

/**
 * Append-only, hash-chained audit history for automation activity.
 *
 * Every entry links to the previous entry's SHA-256 digest, so a
 * stored history that drops, reorders or edits an entry fails
 * verification and is refused — never repaired. Entries are frozen;
 * correction is a new entry, mirroring the account sync history.
 */

export interface AuditEntry {
    readonly sequence: number;
    readonly recordedAt: string;
    readonly actor: string;
    readonly action: string;
    readonly subject: string;
    readonly detail: Payload;
    readonly previousDigest: string;
    readonly digest: string;
}

export interface AuditHistory {
    readonly schemaVersion: 1;
    readonly entryCount: number;
    readonly headDigest: string;
    readonly entries: readonly AuditEntry[];
}

export interface AppendAuditInput {
    readonly recordedAt: string;
    readonly actor: string;
    readonly action: string;
    readonly subject: string;
    readonly detail?: Payload;
}

const GENESIS_DIGEST = '0'.repeat(64);

function digestOf(entry: Omit<AuditEntry, 'digest'>): string {
    return createHash('sha256').update(canonicalJson(entry), 'utf8').digest('hex');
}

export class AuditLog {
    readonly #entries: AuditEntry[] = [];

    public constructor(existing?: AuditHistory) {
        if (existing !== undefined) {
            const verified = verifyAuditHistory(existing);
            this.#entries.push(...verified.entries);
        }
    }

    public append(input: AppendAuditInput): AuditEntry {
        const previous = this.#entries[this.#entries.length - 1];
        const base: Omit<AuditEntry, 'digest'> = {
            sequence: this.#entries.length + 1,
            recordedAt: requireCanonicalTimestamp(input.recordedAt, 'recordedAt'),
            actor: requireId(input.actor, 'actor'),
            action: requireId(input.action, 'action'),
            subject: requireNonEmptyString(input.subject, 'subject'),
            detail: requirePayload(input.detail ?? {}, 'detail'),
            previousDigest: previous?.digest ?? GENESIS_DIGEST,
        };
        if (previous !== undefined && base.recordedAt < previous.recordedAt) {
            throw new AutomationError(
                'audit-integrity',
                'Audit entries must not move backwards in time.',
            );
        }
        const entry: AuditEntry = Object.freeze({ ...base, digest: digestOf(base) });
        this.#entries.push(entry);
        return entry;
    }

    public history(): AuditHistory {
        const head = this.#entries[this.#entries.length - 1];
        return Object.freeze({
            schemaVersion: 1 as const,
            entryCount: this.#entries.length,
            headDigest: head?.digest ?? GENESIS_DIGEST,
            entries: Object.freeze([...this.#entries]),
        });
    }
}

/** Recompute counts and the full hash chain; refuse any mismatch. */
export function verifyAuditHistory(input: AuditHistory): AuditHistory {
    const history = input as unknown as {
        schemaVersion?: unknown;
        entryCount?: unknown;
        headDigest?: unknown;
        entries?: unknown;
    } | null;
    if (
        history === null ||
        typeof history !== 'object' ||
        history.schemaVersion !== 1 ||
        !Array.isArray(history.entries)
    ) {
        throw new AutomationError('audit-integrity', 'Unsupported audit history shape.');
    }
    const entries = history.entries as AuditEntry[];
    if (history.entryCount !== entries.length) {
        throw new AutomationError('audit-integrity', 'Audit entryCount does not match entries.');
    }
    let previousDigest = GENESIS_DIGEST;
    let previousAt: string | null = null;
    entries.forEach((entry, index) => {
        // Re-validate the same field rules append enforces: the hash
        // chain is unkeyed, so a crafted history can carry a valid
        // chain over fields append would have refused (secret-looking
        // detail keys, non-scalar detail, malformed actor/action).
        if ((entry as unknown) === null || typeof entry !== 'object' || Array.isArray(entry)) {
            throw new AutomationError(
                'audit-integrity',
                `Audit entry ${String(index + 1)} is malformed.`,
            );
        }
        try {
            requireId(entry.actor, 'actor');
            requireId(entry.action, 'action');
            requireNonEmptyString(entry.subject, 'subject');
            requirePayload(entry.detail, 'detail');
        } catch {
            throw new AutomationError(
                'audit-integrity',
                `Audit entry ${String(index + 1)} carries fields append would have refused.`,
            );
        }
        if (entry.sequence !== index + 1 || entry.previousDigest !== previousDigest) {
            throw new AutomationError(
                'audit-integrity',
                `Audit chain broken at sequence ${String(index + 1)}.`,
            );
        }
        requireCanonicalTimestamp(entry.recordedAt, 'recordedAt');
        if (previousAt !== null && entry.recordedAt < previousAt) {
            throw new AutomationError('audit-integrity', 'Audit entries move backwards in time.');
        }
        const { digest, ...base } = entry;
        if (digestOf(base) !== digest) {
            throw new AutomationError(
                'audit-integrity',
                `Audit entry ${String(entry.sequence)} digest mismatch (tampered or corrupted).`,
            );
        }
        previousDigest = digest;
        previousAt = entry.recordedAt;
    });
    if (history.headDigest !== previousDigest) {
        throw new AutomationError('audit-integrity', 'Audit headDigest does not match the chain.');
    }
    return input;
}

export function serializeAuditHistory(history: AuditHistory): string {
    return canonicalJson(verifyAuditHistory(history));
}

export function parseAuditHistory(json: string): AuditHistory {
    let parsed: unknown;
    try {
        parsed = JSON.parse(json) as unknown;
    } catch {
        throw new AutomationError('audit-integrity', 'Audit history is not valid JSON.');
    }
    return verifyAuditHistory(parsed as AuditHistory);
}
