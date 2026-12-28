/**
 * Watchlist with thesis linkage, append-only revision history and
 * fail-closed staleness.
 *
 * A watchlist entry records *that* an instrument is being watched,
 * *why* (an attributed claim, never an unattributed assertion), and
 * the full history of investment theses written for it. Revisions
 * are append-only: a thesis is never edited or deleted in place, a
 * newer thesis supersedes an older one by being appended with a
 * change note, and archiving an entry keeps its history readable.
 * There is deliberately no delete operation and no field for a
 * price target, rating or trade instruction — watching is not a
 * recommendation.
 *
 * Staleness fails closed. An active entry with no thesis, a thesis
 * older than the caller-supplied maximum age, a future-dated
 * thesis, or an overdue review date is reported as needing
 * attention with explicit reasons; it is never silently presented
 * as current. The maximum thesis age is an explicit caller policy
 * input — this module invents no default freshness window.
 *
 * Persistence is strict, mirroring `research-records.ts`: unknown
 * fields, duplicate ids, two active entries for one instrument,
 * broken revision sequences and non-monotonic timestamps are
 * refused, and every stored thesis is rebuilt from its claims at
 * parse time so a tampered summary or evidence-strength label is
 * rejected rather than displayed.
 */

import { validateAttributedClaim, type AttributedClaim } from './provenance.js';
import { buildInvestmentThesis, type InvestmentThesis, type ThesisInput } from './thesis.js';

export const WATCHLIST_VERSION = 1;

export interface WatchlistThesisRevision {
    /** 1-based, contiguous within the entry. */
    readonly revision: number;
    /** Canonical ISO-8601 timestamp when this revision was recorded. */
    readonly recordedAt: string;
    readonly recordedBy: string;
    /** Why this revision exists; required for every revision. */
    readonly changeNote: string;
    readonly thesis: InvestmentThesis;
}

export interface WatchlistEntry {
    readonly id: string;
    readonly instrumentId: string;
    readonly name: string;
    readonly addedAt: string;
    readonly addedBy: string;
    /** Why the instrument is watched, with provenance. */
    readonly reason: AttributedClaim;
    readonly status: 'active' | 'archived';
    /** Explicit review deadline, or null when none was set. */
    readonly nextReviewAt: string | null;
    readonly archivedAt: string | null;
    readonly archiveReason: string | null;
    readonly thesisRevisions: readonly WatchlistThesisRevision[];
}

export interface Watchlist {
    readonly version: typeof WATCHLIST_VERSION;
    readonly entries: readonly WatchlistEntry[];
}

export function emptyWatchlist(): Watchlist {
    return { version: WATCHLIST_VERSION, entries: [] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function rejectUnknownKeys(
    record: Record<string, unknown>,
    allowed: readonly string[],
    label: string,
): void {
    for (const key of Object.keys(record)) {
        if (!allowed.includes(key)) {
            throw new RangeError(
                `${label} has unknown field '${key}'; unknown fields are rejected rather than ignored.`,
            );
        }
    }
}

function requireText(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new RangeError(`${label} must be a non-empty string.`);
    }
    return value;
}

function requireCanonicalTimestamp(value: unknown, label: string): string {
    const text = requireText(value, label);
    if (new Date(text).toISOString() !== text) {
        throw new RangeError(`${label} must be a canonical ISO-8601 timestamp.`);
    }
    return text;
}

const CLAIM_KEYS = ['statement', 'attribution', 'evidenceIds'] as const;
const ATTRIBUTION_KEYS = [
    'kind',
    'sourceName',
    'sourceUrl',
    'sourceDate',
    'retrievedAt',
    'modelId',
    'promptVersion',
    'note',
] as const;

function parseClaim(value: unknown, label: string): AttributedClaim {
    if (!isRecord(value)) {
        throw new RangeError(`${label} must be an object.`);
    }
    rejectUnknownKeys(value, CLAIM_KEYS, label);
    if (isRecord(value['attribution'])) {
        rejectUnknownKeys(value['attribution'], ATTRIBUTION_KEYS, `${label} attribution`);
    }
    validateAttributedClaim(value);
    return value;
}

const THESIS_KEYS = [
    'subjectName',
    'asOf',
    'summary',
    'strengths',
    'risks',
    'openQuestions',
    'assumptions',
    'missingInformation',
    'evidenceStrength',
    'disclaimer',
] as const;

function parseThesis(value: unknown, label: string, entryName: string): InvestmentThesis {
    if (!isRecord(value)) {
        throw new RangeError(`${label} must be an object.`);
    }
    rejectUnknownKeys(value, THESIS_KEYS, label);
    for (const field of ['strengths', 'risks', 'openQuestions', 'missingInformation'] as const) {
        if (!Array.isArray(value[field])) {
            throw new RangeError(`${label} ${field} must be an array.`);
        }
    }
    if (!Array.isArray(value['assumptions'])) {
        throw new RangeError(`${label} assumptions must be an array.`);
    }
    const input: ThesisInput = {
        subjectName: requireText(value['subjectName'], `${label} subjectName`),
        asOf: requireText(value['asOf'], `${label} asOf`),
        strengths: (value['strengths'] as unknown[]).map((claim, i) =>
            parseClaim(claim, `${label} strengths[${String(i)}]`),
        ),
        risks: (value['risks'] as unknown[]).map((claim, i) =>
            parseClaim(claim, `${label} risks[${String(i)}]`),
        ),
        openQuestions: (value['openQuestions'] as unknown[]).map((claim, i) =>
            parseClaim(claim, `${label} openQuestions[${String(i)}]`),
        ),
        missingInformation: (value['missingInformation'] as unknown[]).map((claim, i) =>
            parseClaim(claim, `${label} missingInformation[${String(i)}]`),
        ),
        assumptions: value['assumptions'] as string[],
    };
    if (input.subjectName !== entryName) {
        throw new RangeError(
            `${label} subjectName '${input.subjectName}' does not match watchlist entry name '${entryName}'; a thesis may only be linked to the instrument it was written for.`,
        );
    }
    // Rebuild from claims: summary, evidence strength and disclaimer
    // are derived, so any stored value that differs is tampering.
    const rebuilt = buildInvestmentThesis(input);
    if (
        value['summary'] !== rebuilt.summary ||
        value['evidenceStrength'] !== rebuilt.evidenceStrength ||
        value['disclaimer'] !== rebuilt.disclaimer
    ) {
        throw new RangeError(
            `${label} summary, evidenceStrength or disclaimer does not match its claims; refusing a tampered thesis.`,
        );
    }
    return rebuilt;
}

const REVISION_KEYS = ['revision', 'recordedAt', 'recordedBy', 'changeNote', 'thesis'] as const;
const ENTRY_KEYS = [
    'id',
    'instrumentId',
    'name',
    'addedAt',
    'addedBy',
    'reason',
    'status',
    'nextReviewAt',
    'archivedAt',
    'archiveReason',
    'thesisRevisions',
] as const;

// A thesis asOf is often date-only (UTC midnight) while recordedAt is
// an instant; in a half-hour-offset zone a same-day thesis can parse
// up to a day ahead of the recording instant. Tolerate that calendar
// effect, but no more: anything further ahead is future-dated.
const DAY_MS = 86_400_000;

function parseEntry(value: unknown, index: number): WatchlistEntry {
    const label = `Watchlist entry ${String(index)}`;
    if (!isRecord(value)) {
        throw new RangeError(`${label} must be an object.`);
    }
    rejectUnknownKeys(value, ENTRY_KEYS, label);
    const id = requireText(value['id'], `${label} id`);
    const instrumentId = requireText(value['instrumentId'], `${label} instrumentId`);
    const name = requireText(value['name'], `${label} name`);
    const addedAt = requireCanonicalTimestamp(value['addedAt'], `${label} addedAt`);
    const addedBy = requireText(value['addedBy'], `${label} addedBy`);
    const reason = parseClaim(value['reason'], `${label} reason`);
    if (value['status'] !== 'active' && value['status'] !== 'archived') {
        throw new RangeError(`${label} status must be 'active' or 'archived'.`);
    }
    const status = value['status'];
    const nextReviewAt =
        value['nextReviewAt'] === null
            ? null
            : requireCanonicalTimestamp(value['nextReviewAt'], `${label} nextReviewAt`);
    if (nextReviewAt !== null && Date.parse(nextReviewAt) < Date.parse(addedAt)) {
        throw new RangeError(`${label} nextReviewAt precedes addedAt.`);
    }
    const archivedAt =
        value['archivedAt'] === null
            ? null
            : requireCanonicalTimestamp(value['archivedAt'], `${label} archivedAt`);
    const archiveReason =
        value['archiveReason'] === null
            ? null
            : requireText(value['archiveReason'], `${label} archiveReason`);
    if (status === 'archived' && (archivedAt === null || archiveReason === null)) {
        throw new RangeError(`${label} is archived but lacks archivedAt or archiveReason.`);
    }
    if (status === 'active' && (archivedAt !== null || archiveReason !== null)) {
        throw new RangeError(`${label} is active but carries archive fields.`);
    }
    if (archivedAt !== null && Date.parse(archivedAt) < Date.parse(addedAt)) {
        throw new RangeError(`${label} archivedAt precedes addedAt.`);
    }
    if (!Array.isArray(value['thesisRevisions'])) {
        throw new RangeError(`${label} thesisRevisions must be an array.`);
    }
    const thesisRevisions: WatchlistThesisRevision[] = [];
    let previousRecordedAt = Date.parse(addedAt);
    let previousAsOf = Number.NEGATIVE_INFINITY;
    (value['thesisRevisions'] as unknown[]).forEach((raw, i) => {
        const revisionLabel = `${label} thesis revision ${String(i + 1)}`;
        if (!isRecord(raw)) {
            throw new RangeError(`${revisionLabel} must be an object.`);
        }
        rejectUnknownKeys(raw, REVISION_KEYS, revisionLabel);
        if (raw['revision'] !== i + 1) {
            throw new RangeError(
                `${revisionLabel} revision must be ${String(i + 1)}; revision history must be contiguous and append-only.`,
            );
        }
        const recordedAt = requireCanonicalTimestamp(
            raw['recordedAt'],
            `${revisionLabel} recordedAt`,
        );
        if (Date.parse(recordedAt) < previousRecordedAt) {
            throw new RangeError(
                `${revisionLabel} recordedAt precedes the previous revision or the entry's addedAt; history must be monotonic.`,
            );
        }
        const thesis = parseThesis(raw['thesis'], `${revisionLabel} thesis`, name);
        const asOfMs = Date.parse(thesis.asOf);
        if (asOfMs < previousAsOf) {
            throw new RangeError(
                `${revisionLabel} thesis asOf precedes the previous revision's asOf; a newer revision must not rest on older-dated analysis.`,
            );
        }
        if (asOfMs > Date.parse(recordedAt) + DAY_MS) {
            throw new RangeError(
                `${revisionLabel} thesis asOf is after it was recorded; future-dated theses are refused.`,
            );
        }
        previousRecordedAt = Date.parse(recordedAt);
        previousAsOf = asOfMs;
        thesisRevisions.push({
            revision: i + 1,
            recordedAt,
            recordedBy: requireText(raw['recordedBy'], `${revisionLabel} recordedBy`),
            changeNote: requireText(raw['changeNote'], `${revisionLabel} changeNote`),
            thesis,
        });
    });
    if (archivedAt !== null && Date.parse(archivedAt) < previousRecordedAt) {
        throw new RangeError(`${label} archivedAt precedes its last thesis revision.`);
    }
    return {
        id,
        instrumentId,
        name,
        addedAt,
        addedBy,
        reason,
        status,
        nextReviewAt,
        archivedAt,
        archiveReason,
        thesisRevisions,
    };
}

/** Strict parse: unknown fields/versions, duplicate ids, duplicate active instruments and any tampered thesis are refused. */
export function parseWatchlist(value: unknown): Watchlist {
    if (!isRecord(value)) {
        throw new RangeError('Watchlist must be an object.');
    }
    rejectUnknownKeys(value, ['version', 'entries'], 'Watchlist');
    if (value['version'] !== WATCHLIST_VERSION) {
        throw new RangeError(
            `Watchlist version must be ${String(WATCHLIST_VERSION)}; received ${String(value['version'])}.`,
        );
    }
    if (!Array.isArray(value['entries'])) {
        throw new RangeError('Watchlist entries must be an array.');
    }
    const entries = value['entries'].map(parseEntry);
    const ids = new Set<string>();
    const activeInstruments = new Set<string>();
    for (const entry of entries) {
        if (ids.has(entry.id)) {
            throw new RangeError(`Watchlist contains duplicate entry id '${entry.id}'.`);
        }
        ids.add(entry.id);
        if (entry.status === 'active') {
            if (activeInstruments.has(entry.instrumentId)) {
                throw new RangeError(
                    `Watchlist already has an active entry for instrument '${entry.instrumentId}'; archive it before re-adding.`,
                );
            }
            activeInstruments.add(entry.instrumentId);
        }
    }
    return { version: WATCHLIST_VERSION, entries };
}

export function serializeWatchlist(watchlist: Watchlist): string {
    return JSON.stringify(parseWatchlist(watchlist));
}

export interface AddWatchlistEntryInput {
    readonly id: string;
    readonly instrumentId: string;
    readonly name: string;
    readonly addedAt: string;
    readonly addedBy: string;
    readonly reason: AttributedClaim;
    readonly nextReviewAt?: string | null;
}

/** Add an active entry (validated) without mutating the input watchlist. */
export function addWatchlistEntry(watchlist: Watchlist, input: AddWatchlistEntryInput): Watchlist {
    const parsed = parseWatchlist(watchlist);
    return parseWatchlist({
        version: WATCHLIST_VERSION,
        entries: [
            ...parsed.entries,
            {
                id: input.id,
                instrumentId: input.instrumentId,
                name: input.name,
                addedAt: input.addedAt,
                addedBy: input.addedBy,
                reason: input.reason,
                status: 'active',
                nextReviewAt: input.nextReviewAt ?? null,
                archivedAt: null,
                archiveReason: null,
                thesisRevisions: [],
            },
        ],
    });
}

function mapEntry(
    watchlist: Watchlist,
    entryId: string,
    update: (entry: WatchlistEntry) => WatchlistEntry,
): Watchlist {
    const parsed = parseWatchlist(watchlist);
    if (!parsed.entries.some((entry) => entry.id === entryId)) {
        throw new RangeError(`Watchlist has no entry '${entryId}'.`);
    }
    return parseWatchlist({
        version: WATCHLIST_VERSION,
        entries: parsed.entries.map((entry) => (entry.id === entryId ? update(entry) : entry)),
    });
}

export interface AppendThesisRevisionInput {
    readonly recordedAt: string;
    readonly recordedBy: string;
    readonly changeNote: string;
    readonly thesis: ThesisInput;
}

/**
 * Append a thesis revision to an active entry. The thesis is built
 * (and therefore validated) here, its subject must be the entry's
 * instrument name, and prior revisions are preserved untouched.
 */
export function appendThesisRevision(
    watchlist: Watchlist,
    entryId: string,
    input: AppendThesisRevisionInput,
): Watchlist {
    return mapEntry(watchlist, entryId, (entry) => {
        if (entry.status !== 'active') {
            throw new RangeError(
                `Watchlist entry '${entryId}' is archived; archived entries accept no new thesis revisions.`,
            );
        }
        return {
            ...entry,
            thesisRevisions: [
                ...entry.thesisRevisions,
                {
                    revision: entry.thesisRevisions.length + 1,
                    recordedAt: input.recordedAt,
                    recordedBy: input.recordedBy,
                    changeNote: input.changeNote,
                    thesis: buildInvestmentThesis(input.thesis),
                },
            ],
        };
    });
}

/** Set or clear the explicit review deadline of an active entry. */
export function setWatchlistNextReviewAt(
    watchlist: Watchlist,
    entryId: string,
    nextReviewAt: string | null,
): Watchlist {
    return mapEntry(watchlist, entryId, (entry) => {
        if (entry.status !== 'active') {
            throw new RangeError(`Watchlist entry '${entryId}' is archived.`);
        }
        return { ...entry, nextReviewAt };
    });
}

/** Archive an entry, keeping its reason and full thesis history. There is no delete. */
export function archiveWatchlistEntry(
    watchlist: Watchlist,
    entryId: string,
    archivedAt: string,
    archiveReason: string,
): Watchlist {
    return mapEntry(watchlist, entryId, (entry) => {
        if (entry.status !== 'active') {
            throw new RangeError(`Watchlist entry '${entryId}' is already archived.`);
        }
        return { ...entry, status: 'archived', archivedAt, archiveReason };
    });
}

export interface WatchlistStalenessPolicy {
    /** Evaluation instant (ISO timestamp), supplied explicitly. */
    readonly now: string;
    /** Maximum acceptable thesis age in days; explicit caller policy, no default. */
    readonly maxThesisAgeDays: number;
}

export type WatchlistStalenessStatus =
    'fresh' | 'stale' | 'no-thesis' | 'review-overdue' | 'future-dated' | 'archived';

export interface WatchlistEntryStaleness {
    readonly entryId: string;
    readonly instrumentId: string;
    readonly status: WatchlistStalenessStatus;
    readonly latestRevision: number | null;
    readonly thesisAsOf: string | null;
    readonly thesisAgeDays: number | null;
    readonly evidenceStrength: InvestmentThesis['evidenceStrength'] | null;
    readonly reasons: readonly string[];
}

function validatePolicy(policy: WatchlistStalenessPolicy): number {
    if (typeof policy.now !== 'string' || Number.isNaN(Date.parse(policy.now))) {
        throw new RangeError('Staleness policy now must be an ISO timestamp.');
    }
    if (
        typeof policy.maxThesisAgeDays !== 'number' ||
        !Number.isFinite(policy.maxThesisAgeDays) ||
        policy.maxThesisAgeDays <= 0
    ) {
        throw new RangeError(
            'Staleness policy maxThesisAgeDays must be a positive finite number supplied by the caller; no default freshness window is assumed.',
        );
    }
    return Date.parse(policy.now);
}

/**
 * Evaluate one entry against the caller's freshness policy. Fails
 * closed: missing, old, future-dated or review-overdue analysis is
 * flagged with reasons, never presented as current.
 */
export function evaluateWatchlistEntryStaleness(
    entry: WatchlistEntry,
    policy: WatchlistStalenessPolicy,
): WatchlistEntryStaleness {
    const nowMs = validatePolicy(policy);
    const latest = entry.thesisRevisions[entry.thesisRevisions.length - 1];
    const base = {
        entryId: entry.id,
        instrumentId: entry.instrumentId,
        latestRevision: latest?.revision ?? null,
        thesisAsOf: latest?.thesis.asOf ?? null,
        evidenceStrength: latest?.thesis.evidenceStrength ?? null,
    };
    if (entry.status === 'archived') {
        return {
            ...base,
            status: 'archived',
            thesisAgeDays: null,
            reasons: ['Entry is archived.'],
        };
    }
    if (latest === undefined) {
        return {
            ...base,
            status: 'no-thesis',
            thesisAgeDays: null,
            reasons: ['No thesis has been recorded for this watched instrument.'],
        };
    }
    const asOfMs = Date.parse(latest.thesis.asOf);
    if (asOfMs > nowMs + DAY_MS) {
        return {
            ...base,
            status: 'future-dated',
            thesisAgeDays: null,
            reasons: [`Latest thesis is dated ${latest.thesis.asOf}, after the evaluation time.`],
        };
    }
    const thesisAgeDays = Math.max(0, Math.floor((nowMs - asOfMs) / DAY_MS));
    const reasons: string[] = [];
    if (thesisAgeDays > policy.maxThesisAgeDays) {
        reasons.push(
            `Latest thesis is ${String(thesisAgeDays)} day(s) old, exceeding the ${String(policy.maxThesisAgeDays)}-day maximum.`,
        );
    }
    const reviewOverdue = entry.nextReviewAt !== null && Date.parse(entry.nextReviewAt) < nowMs;
    if (reviewOverdue) {
        reasons.push(`Review was due at ${entry.nextReviewAt} and has not been rescheduled.`);
    }
    if (latest.thesis.evidenceStrength === 'no-verified-facts') {
        reasons.push('Latest thesis has no verified facts supporting it.');
    }
    const status: WatchlistStalenessStatus =
        thesisAgeDays > policy.maxThesisAgeDays
            ? 'stale'
            : reviewOverdue
              ? 'review-overdue'
              : 'fresh';
    return { ...base, status, thesisAgeDays, reasons };
}

export interface WatchlistSummary {
    readonly evaluatedAt: string;
    readonly maxThesisAgeDays: number;
    readonly counts: Readonly<Record<WatchlistStalenessStatus, number>>;
    /** Active entries needing attention: stale, no-thesis, future-dated or review-overdue. */
    readonly attentionEntryIds: readonly string[];
    readonly entries: readonly WatchlistEntryStaleness[];
    readonly disclaimer: string;
}

const WATCHLIST_DISCLAIMER =
    'A watchlist records instruments under observation and the age of their analysis. Inclusion is not a recommendation, rating, price target or trade instruction.';

export function summarizeWatchlist(
    watchlist: Watchlist,
    policy: WatchlistStalenessPolicy,
): WatchlistSummary {
    validatePolicy(policy);
    const parsed = parseWatchlist(watchlist);
    const entries = parsed.entries.map((entry) => evaluateWatchlistEntryStaleness(entry, policy));
    const counts: Record<WatchlistStalenessStatus, number> = {
        fresh: 0,
        stale: 0,
        'no-thesis': 0,
        'review-overdue': 0,
        'future-dated': 0,
        archived: 0,
    };
    for (const entry of entries) {
        counts[entry.status] += 1;
    }
    return {
        evaluatedAt: policy.now,
        maxThesisAgeDays: policy.maxThesisAgeDays,
        counts,
        attentionEntryIds: entries
            .filter((entry) => entry.status !== 'fresh' && entry.status !== 'archived')
            .map((entry) => entry.entryId),
        entries,
        disclaimer: WATCHLIST_DISCLAIMER,
    };
}
