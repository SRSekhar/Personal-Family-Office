/**
 * Pure paper-portfolio snapshot serialize/validate round-trip.
 *
 * A snapshot record is a verifiable point-in-time record of a paper
 * portfolio: the complete, already-validated paper report (which
 * already embeds the cash-movement ledger) inside a minimal format
 * envelope. The record's identity is the SHA-256 digest of its
 * canonical JSON, following the run-result content-addressing pattern
 * in `run-storage.ts`: the digest is the record id, it is not stored
 * inside the record, and a stored record is verified by recomputing
 * the digest over the stored bytes.
 *
 * This module is deliberately pure: it performs no I/O (no file, no
 * SQLite, no network, no clock read) and exposes no store, save,
 * load, delete, prune, expire or retire API. Nothing here persists a
 * paper portfolio. A snapshot is a record, not a resume token: it
 * does not carry the `PaperPortfolioConfiguration` that
 * `createPaperPortfolio()` needs, so a tradable portfolio cannot be
 * reconstructed from it.
 *
 * Design: `docs/architecture/IPM-08-PAPER-PORTFOLIO-PERSISTENCE.md`.
 * The store, save route, backup bundling and restore activation are
 * design-only and blocked on the owner approving the retention /
 * licensing policy (decisions D1, D2, D6, D7, D8). Until then the
 * effective rule is retain everything, delete nothing.
 */
import { createHash } from 'node:crypto';

import type { PaperPortfolioReport } from './paper-portfolio.js';
import { validatePaperPortfolioReport } from './paper-reporting.js';
import { canonicalizeJsonValue } from './run-storage.js';

export const PAPER_PORTFOLIO_SNAPSHOT_FORMAT = 'PFO-PAPER-PORTFOLIO-SNAPSHOT';
export const PAPER_PORTFOLIO_SNAPSHOT_FORMAT_VERSION = 1;
/** Maximum snapshot input accepted by the parser (10 MiB); larger inputs are rejected, never truncated. */
export const PAPER_PORTFOLIO_SNAPSHOT_MAX_BYTES = 10 * 1024 * 1024;

const SNAPSHOT_RECORD_KEYS = ['format', 'formatVersion', 'report'] as const;
const DIGEST_PATTERN = /^[a-f0-9]{64}$/u;

/**
 * A paper-portfolio snapshot record: the complete paper report inside
 * a minimal format envelope. The digest is the record id and is not
 * stored inside the record; no `savedAt` is part of the record (the
 * report already carries `asOf`; a future store records its own
 * stored-at time in its catalog row).
 */
export interface PaperPortfolioSnapshotRecord {
    readonly format: typeof PAPER_PORTFOLIO_SNAPSHOT_FORMAT;
    readonly formatVersion: typeof PAPER_PORTFOLIO_SNAPSHOT_FORMAT_VERSION;
    readonly report: PaperPortfolioReport;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sha256Hex(canonicalJson: string): string {
    return createHash('sha256').update(canonicalJson, 'utf8').digest('hex');
}

function canonicalJsonOf(record: unknown): string {
    return canonicalizeJsonValue(record);
}

/**
 * Fail-closed validation of a snapshot record: exactly the envelope
 * keys, the expected format and version, and a fully valid paper
 * report (including its cash-ledger reconciliation, via
 * `validatePaperPortfolioReport()`). When an expected digest is
 * supplied it must be a lowercase 64-hex SHA-256 digest and the
 * record's recomputed digest must match it exactly; a mismatch is a
 * verification failure and the record is rejected, never served under
 * a recomputed digest.
 */
export function validatePaperPortfolioSnapshotRecord(
    record: unknown,
    expectedDigest?: string,
): asserts record is PaperPortfolioSnapshotRecord {
    if (!isRecord(record)) {
        throw new RangeError('Paper portfolio snapshot record must be an object.');
    }
    for (const key of Object.keys(record)) {
        if (!(SNAPSHOT_RECORD_KEYS as readonly string[]).includes(key)) {
            throw new RangeError(
                `Paper portfolio snapshot record has unknown field '${key}'; unknown fields are rejected rather than ignored.`,
            );
        }
    }
    if (record['format'] !== PAPER_PORTFOLIO_SNAPSHOT_FORMAT) {
        throw new RangeError(
            `Paper portfolio snapshot format must be '${PAPER_PORTFOLIO_SNAPSHOT_FORMAT}'.`,
        );
    }
    if (record['formatVersion'] !== PAPER_PORTFOLIO_SNAPSHOT_FORMAT_VERSION) {
        throw new RangeError(
            `Paper portfolio snapshot formatVersion must be ${String(PAPER_PORTFOLIO_SNAPSHOT_FORMAT_VERSION)}.`,
        );
    }
    validatePaperPortfolioReport(record['report']);
    if (expectedDigest !== undefined) {
        if (typeof expectedDigest !== 'string' || !DIGEST_PATTERN.test(expectedDigest)) {
            throw new RangeError(
                'Expected paper portfolio snapshot digest must be a lowercase 64-hex SHA-256 digest.',
            );
        }
        const digest = sha256Hex(canonicalJsonOf(record));
        if (digest !== expectedDigest) {
            throw new RangeError(
                'Paper portfolio snapshot digest mismatch; the record is rejected, never served under a recomputed digest.',
            );
        }
    }
}

/**
 * Recomputes the digest for a validated record: the SHA-256 of the
 * record's canonical JSON. The record is validated fail-closed first;
 * a digest is never computed for an invalid record.
 */
export function paperPortfolioSnapshotDigest(record: unknown): string {
    validatePaperPortfolioSnapshotRecord(record);
    return sha256Hex(canonicalJsonOf(record));
}

/**
 * Serializes a paper report into a snapshot record. The report is
 * validated fail-closed first (including its cash-movement ledger
 * reconciliation), so a report that fails
 * `validatePaperPortfolioReport()` can never be serialized. Returns
 * the record, its canonical JSON bytes, and the SHA-256 digest of
 * those bytes. Serializing the same report always yields the same
 * bytes and digest. The returned record wraps the report as validated
 * at call time; callers must not mutate the report afterwards.
 */
export function serializePaperPortfolioSnapshot(report: unknown): {
    record: PaperPortfolioSnapshotRecord;
    canonicalJson: string;
    digest: string;
} {
    validatePaperPortfolioReport(report);
    const record: PaperPortfolioSnapshotRecord = {
        format: PAPER_PORTFOLIO_SNAPSHOT_FORMAT,
        formatVersion: PAPER_PORTFOLIO_SNAPSHOT_FORMAT_VERSION,
        report,
    };
    const canonicalJson = canonicalJsonOf(record);
    return { record, canonicalJson, digest: sha256Hex(canonicalJson) };
}

/**
 * Parses snapshot bytes back into a record. The input must be exactly
 * the canonical form: it must be a string within the 10 MiB limit,
 * valid JSON, and re-canonicalizing the parsed value must reproduce
 * the input byte-for-byte. The record is then validated fail-closed
 * (envelope, format, version, and the full report validation). A
 * non-canonical, tampered, truncated or report-invalid input is
 * rejected; it is never repaired or served.
 */
export function parsePaperPortfolioSnapshot(canonicalJson: unknown): PaperPortfolioSnapshotRecord {
    if (typeof canonicalJson !== 'string') {
        throw new RangeError('Paper portfolio snapshot must be a canonical JSON string.');
    }
    if (Buffer.byteLength(canonicalJson, 'utf8') > PAPER_PORTFOLIO_SNAPSHOT_MAX_BYTES) {
        throw new RangeError(
            `Paper portfolio snapshot exceeds the ${String(PAPER_PORTFOLIO_SNAPSHOT_MAX_BYTES)}-byte limit; oversized snapshots are rejected, never truncated.`,
        );
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(canonicalJson);
    } catch {
        throw new RangeError('Paper portfolio snapshot is not valid JSON.');
    }
    if (canonicalizeJsonValue(parsed) !== canonicalJson) {
        throw new RangeError(
            'Paper portfolio snapshot is not in canonical form; non-canonical snapshots are rejected, never repaired.',
        );
    }
    validatePaperPortfolioSnapshotRecord(parsed);
    return parsed;
}
