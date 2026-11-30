import { createHash } from 'node:crypto';

import type {
    BacktestRunConfiguration,
    BacktestRunValidationContext,
    BacktestTradingCalendar,
    BacktestUniverse,
    IsoTimestamp,
} from './contracts.js';
// This module reuses the strict validators in `./validation.ts`
// read-only, so this import is part of a module cycle
// (versioned-universe-calendar -> validation ->
// run-readiness-quality-gate -> ...). It is safe for the same reason
// as the existing validation -> gate cycle: every module in the cycle
// only defines functions at load time, and the validators are invoked
// at runtime, after all modules have been evaluated.
import { validateBacktestTradingCalendar, validateBacktestUniverse } from './validation.js';

/**
 * Stored, versioned universe snapshots and trading-calendar versions
 * with provenance (cycle 4, 24h mission market-data work).
 *
 * The run contract already pins a universe and a calendar by
 * `{ id, version }`, but a bare `{ id, version }` carries no proof
 * of *what* that version contained, *where* it came from, or
 * *whether a newer version already existed* when the run was
 * configured. A version could be silently rewritten, a stale
 * membership replayed, or a session schedule swapped, and nothing
 * in the run validation could tell. This module closes that gap:
 *
 * - A `UniverseSnapshot` is one immutable version of a universe:
 *   the full membership list plus provenance (`sourceName`,
 *   `sourceEvidenceId`, `recordedAt`) plus a SHA-256
 *   `contentDigest` over the canonical snapshot content, plus
 *   `supersedesVersion` naming the version it replaces. A snapshot
 *   whose digest does not match its content is tampered, not
 *   versioned, and is rejected rather than resolved.
 * - A `CalendarVersion` is the same for a trading calendar: the
 *   explicit session schedule plus provenance plus a SHA-256 digest
 *   over the canonical calendar content. Calendar versions in this
 *   release are NSE daily (1d) only, matching the run scope; any
 *   other exchange or interval is rejected at version time.
 * - A store (`createUniverseSnapshotStore()` /
 *   `createCalendarVersionStore()`) holds the complete lineage for
 *   ONE universe / calendar id: versions start at 1 with no gaps,
 *   `recordedAt` never goes backwards, and every version above 1
 *   supersedes exactly the previous version. There is no
 *   update/delete API — a correction is a new version, and the old
 *   versions stay resolvable so an old run reproduces exactly.
 * - Point-in-time resolution is by `recordedAt`, never by "latest":
 *   `resolveAtCutoff(cutoff)` returns the latest version recorded
 *   at or before the cutoff. That is the version a run at that
 *   knowledge state may use. Pinning an older version while a newer
 *   one was already recorded at the cutoff is stale knowledge, and
 *   run validation rejects it (see
 *   `assertVersionedRunReferences()`); reproducing an old run is
 *   unaffected, because the same cutoff resolves the same version.
 * - Membership stays point-in-time correct: snapshots never rewrite
 *   history — a new snapshot supersedes, it does not edit, the
 *   membership facts of an earlier version, and the decision-time
 *   projection (`./decision-time-projection.ts`) still resolves
 *   membership per decision time from the pinned snapshot's facts.
 *   `diffCalendarVersions()` reports added/removed sessions between
 *   versions so a schedule change is auditable, never inferred.
 *
 * This module invents no market data: every snapshot and calendar
 * version is caller-supplied, every digest is computed from the
 * supplied content, and no session, membership or holiday is ever
 * inferred. It never fetches, stores to disk, or mutates household
 * records — the stores in this module are pure in-memory,
 * deterministic lookups, exactly like the instrument-master
 * registry. Durable storage for the same lineage lives in
 * `./versioned-universe-calendar-storage.ts`
 * (`VersionedUniverseCalendarStore`), which appends the same
 * versions to a SQLite catalog plus content-addressed artifacts and
 * rebuilds these in-memory stores from disk with the same lineage
 * rules; see that module and
 * `./versioned-universe-calendar-workspace.ts` for the adoption path.
 */

export interface UniverseSnapshot extends BacktestUniverse {
    readonly contentDigest: string;
    readonly sourceName: string;
    readonly sourceEvidenceId: string;
}

export interface CalendarVersion extends BacktestTradingCalendar {
    readonly contentDigest: string;
}

export interface UniverseSnapshotStore {
    /** Universe id every snapshot in this store belongs to. */
    readonly id: string;
    readonly size: number;
    /** Versions in ascending order (1..N, contiguous). */
    readonly versions: readonly number[];
    get(version: number): UniverseSnapshot | undefined;
    snapshots(): readonly UniverseSnapshot[];
    latest(): UniverseSnapshot;
    /**
     * Latest snapshot recorded at or before the cutoff, or
     * `undefined` when no version was recorded yet at the cutoff.
     */
    resolveAtCutoff(cutoff: IsoTimestamp): UniverseSnapshot | undefined;
    /** True when a later version exists in the store. */
    isSuperseded(version: number): boolean;
}

export interface CalendarVersionStore {
    /** Calendar id every version in this store belongs to. */
    readonly id: string;
    readonly size: number;
    /** Versions in ascending order (1..N, contiguous). */
    readonly versions: readonly number[];
    get(version: number): CalendarVersion | undefined;
    versionsList(): readonly CalendarVersion[];
    latest(): CalendarVersion;
    /**
     * Latest calendar version recorded at or before the cutoff, or
     * `undefined` when no version was recorded yet at the cutoff.
     */
    resolveAtCutoff(cutoff: IsoTimestamp): CalendarVersion | undefined;
    /** True when a later version exists in the store. */
    isSuperseded(version: number): boolean;
}

export interface CalendarVersionDiff {
    readonly calendarId: string;
    readonly fromVersion: number;
    readonly toVersion: number;
    /** Sessions on the newer schedule but not the older, in schedule order. */
    readonly addedSessions: readonly IsoTimestamp[];
    /** Sessions on the older schedule but not the newer, in schedule order. */
    readonly removedSessions: readonly IsoTimestamp[];
    readonly coverageStartChanged: boolean;
    readonly coverageEndChanged: boolean;
    readonly summary: string;
}

export interface VersionedReferenceStatus {
    /** False when no store was supplied: the reference is unversioned and the previous behaviour applies. */
    readonly versioned: boolean;
    readonly pinnedVersion: number;
    /** Latest version recorded at or before the run cutoff; null when unversioned or none recorded yet. */
    readonly latestVersionAtCutoff: number | null;
    /** True when unversioned, or when the pinned version is the latest at the cutoff. */
    readonly isLatestAtCutoff: boolean;
    readonly isSuperseded: boolean;
    /** Newer version that supersedes the pinned one, or null. */
    readonly supersededByVersion: number | null;
    /** True only when the supplied universe/calendar digest matches the stored version's digest. */
    readonly digestVerified: boolean;
    readonly detail: string;
}

export interface VersionedRunReferenceReport {
    /** True when every versioned reference is digest-verified and latest at the cutoff. */
    readonly passed: boolean;
    readonly universe: VersionedReferenceStatus;
    readonly calendar: VersionedReferenceStatus;
    readonly disclosures: readonly string[];
}

const DIGEST_PATTERN = /^[a-f0-9]{64}$/u;

const UNIVERSE_SNAPSHOT_FIELDS = [
    'id',
    'version',
    'name',
    'pointInTimeComplete',
    'recordedAt',
    'memberships',
    'contentDigest',
    'sourceName',
    'sourceEvidenceId',
    'supersedesVersion',
] as const;

const CALENDAR_VERSION_FIELDS = [
    'id',
    'version',
    'exchange',
    'interval',
    'marketTimeZone',
    'sourceName',
    'sourceEvidenceId',
    'recordedAt',
    'coverage',
    'contentDigest',
    'supersedesVersion',
] as const;

function sha256Hex(value: string): string {
    return createHash('sha256').update(value, 'utf8').digest('hex');
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCanonicalTimestamp(value: unknown): value is string {
    return (
        typeof value === 'string' &&
        Number.isFinite(Date.parse(value)) &&
        new Date(value).toISOString() === value
    );
}

function requireCanonicalTimestamp(value: unknown, label: string): asserts value is string {
    if (!isCanonicalTimestamp(value)) {
        throw new RangeError(`${label} must be a canonical UTC ISO-8601 timestamp.`);
    }
}

function requireText(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.trim() === '') {
        throw new RangeError(`${label} must be a non-empty string.`);
    }
    return value;
}

function requireDigest(value: unknown, label: string): string {
    if (typeof value !== 'string' || !DIGEST_PATTERN.test(value)) {
        throw new RangeError(`${label} must be a lowercase SHA-256 hex digest.`);
    }
    return value;
}

function rejectUnknownFields(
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

function checkSupersedes(supersedesVersion: unknown, version: number, label: string): void {
    // A standalone version above v1 without a supersedes link is not
    // rejected here: the store enforces the lineage, and a single
    // supplied version may legitimately be the only copy the caller
    // holds. The digest still binds its content. What IS incoherent
    // is a link that does not point backwards — including v1 claiming
    // to supersede anything, since there is no earlier version.
    if (supersedesVersion === undefined) {
        return;
    }
    if (!Number.isSafeInteger(supersedesVersion) || (supersedesVersion as number) < 1) {
        throw new RangeError(
            `${label} supersedesVersion must be a positive safe integer when supplied.`,
        );
    }
    if ((supersedesVersion as number) >= version) {
        throw new RangeError(
            `${label} supersedesVersion must be earlier than its own version; a version cannot supersede itself or a later version.`,
        );
    }
}

/**
 * Canonical JSON form: object keys sorted, `undefined` dropped,
 * arrays kept in order. The same content always digests to the same
 * value regardless of the caller's key order (mirrors the
 * canonicalization in `./csv-import.ts`). Caller-supplied snapshot
 * content arrives from JavaScript code, not JSON, so a membership or
 * coverage object may carry a self-reference — and the membership /
 * calendar validators only read known scalar fields, so such a
 * cycle reaches this recursion. An ancestor revisited while
 * canonicalizing is therefore a cyclic value, rejected with a
 * fail-closed `RangeError` instead of recursing until the stack
 * overflows (the same class as fixed F-S5). A merely shared
 * (non-cyclic) reference is allowed: ancestors are removed as the
 * walk returns, so only a reference on the current path rejects.
 */
function canonicalize(value: unknown, ancestors: Set<object> = new Set()): unknown {
    if (value !== null && typeof value === 'object') {
        if (ancestors.has(value)) {
            throw new RangeError(
                'Versioned snapshot content must not contain cyclic references; a cyclic value cannot be digested.',
            );
        }
        ancestors.add(value);
        try {
            if (Array.isArray(value)) {
                return value.map((item) => canonicalize(item, ancestors));
            }
            const record = value as Record<string, unknown>;
            return Object.fromEntries(
                Object.keys(record)
                    .sort()
                    .filter((key) => record[key] !== undefined)
                    .map((key) => [key, canonicalize(record[key], ancestors)]),
            );
        } finally {
            ancestors.delete(value);
        }
    }
    return value;
}

function membershipSortKey(membership: BacktestUniverse['memberships'][number]): string {
    return membership.id;
}

/**
 * SHA-256 digest of a universe snapshot's content. Memberships are
 * sorted by membership id before digesting, so the digest is
 * independent of the order the caller listed them in — the same
 * membership set always produces the same digest. The digest covers
 * id, version, name, point-in-time completeness, recordedAt,
 * provenance and the full membership list, but NOT the digest
 * itself.
 */
export function computeUniverseSnapshotDigest(
    snapshot: Omit<UniverseSnapshot, 'contentDigest'>,
): string {
    const digestInput = {
        id: snapshot.id,
        version: snapshot.version,
        name: snapshot.name,
        pointInTimeComplete: snapshot.pointInTimeComplete,
        recordedAt: snapshot.recordedAt,
        sourceName: snapshot.sourceName,
        sourceEvidenceId: snapshot.sourceEvidenceId,
        ...(snapshot.supersedesVersion !== undefined
            ? { supersedesVersion: snapshot.supersedesVersion }
            : {}),
        memberships: [...snapshot.memberships].sort((a, b) =>
            membershipSortKey(a) < membershipSortKey(b)
                ? -1
                : membershipSortKey(a) > membershipSortKey(b)
                  ? 1
                  : 0,
        ),
    };
    return sha256Hex(JSON.stringify(canonicalize(digestInput)));
}

/**
 * SHA-256 digest of a trading-calendar version's content: id,
 * version, exchange, interval, market timezone, provenance,
 * recordedAt and the full explicit coverage schedule, but NOT the
 * digest itself. The schedule order is significant (it is validated
 * strictly increasing), so it is digested as listed.
 */
export function computeCalendarVersionDigest(
    calendar: Omit<CalendarVersion, 'contentDigest'>,
): string {
    const digestInput = {
        id: calendar.id,
        version: calendar.version,
        exchange: calendar.exchange,
        interval: calendar.interval,
        marketTimeZone: calendar.marketTimeZone,
        sourceName: calendar.sourceName,
        sourceEvidenceId: calendar.sourceEvidenceId,
        recordedAt: calendar.recordedAt,
        ...(calendar.supersedesVersion !== undefined
            ? { supersedesVersion: calendar.supersedesVersion }
            : {}),
        coverage: calendar.coverage,
    };
    return sha256Hex(JSON.stringify(canonicalize(digestInput)));
}

/**
 * Validates one universe snapshot fail-closed. Throws `RangeError`
 * on any malformed field, any unknown field, missing provenance, a
 * malformed or mismatching content digest, or a supersedes link that
 * does not point backwards. The membership list itself is validated
 * by the existing universe validator, reused read-only.
 */
export function validateUniverseSnapshot(snapshot: unknown): asserts snapshot is UniverseSnapshot {
    if (!isRecord(snapshot)) {
        throw new RangeError('Universe snapshot must be an object.');
    }
    rejectUnknownFields(snapshot, UNIVERSE_SNAPSHOT_FIELDS, 'Universe snapshot');
    validateBacktestUniverse(snapshot as unknown as BacktestUniverse);
    requireText(snapshot['sourceName'], 'Universe snapshot sourceName');
    requireText(snapshot['sourceEvidenceId'], 'Universe snapshot sourceEvidenceId');
    requireDigest(snapshot['contentDigest'], 'Universe snapshot contentDigest');
    checkSupersedes(
        snapshot['supersedesVersion'],
        snapshot['version'] as number,
        'Universe snapshot',
    );
    const { contentDigest: _ignored, ...withoutDigest } = snapshot as unknown as Omit<
        UniverseSnapshot,
        'contentDigest'
    > & {
        contentDigest: string;
    };
    const recomputed = computeUniverseSnapshotDigest(withoutDigest);
    if (recomputed !== snapshot['contentDigest']) {
        throw new RangeError(
            `Universe snapshot ${String(snapshot['id'])} version ${String(snapshot['version'])} contentDigest does not match its content (stored ${String(snapshot['contentDigest'])}, recomputed ${recomputed}); the snapshot is tampered or was digested over different content and cannot be used.`,
        );
    }
}

/**
 * Validates one trading-calendar version fail-closed. Throws
 * `RangeError` on any malformed field, any unknown field, a
 * non-NSE exchange or non-1d interval (this release runs NSE daily
 * calendars only), a malformed or mismatching content digest, or a
 * supersedes link that does not point backwards. The schedule
 * itself is validated by the existing calendar validator, reused
 * read-only.
 */
export function validateCalendarVersion(calendar: unknown): asserts calendar is CalendarVersion {
    if (!isRecord(calendar)) {
        throw new RangeError('Trading-calendar version must be an object.');
    }
    rejectUnknownFields(calendar, CALENDAR_VERSION_FIELDS, 'Trading-calendar version');
    validateBacktestTradingCalendar(calendar as unknown as BacktestTradingCalendar);
    if (calendar['exchange'] !== 'NSE') {
        throw new RangeError(
            `Trading-calendar version ${String(calendar['id'])} uses exchange '${String(calendar['exchange'])}'; this release accepts NSE calendars only.`,
        );
    }
    if (calendar['interval'] !== '1d') {
        throw new RangeError(
            `Trading-calendar version ${String(calendar['id'])} uses interval '${String(calendar['interval'])}'; this release accepts daily (1d) calendars only.`,
        );
    }
    requireDigest(calendar['contentDigest'], 'Trading-calendar version contentDigest');
    checkSupersedes(
        calendar['supersedesVersion'],
        calendar['version'] as number,
        'Trading-calendar version',
    );
    const { contentDigest: _ignored, ...withoutDigest } = calendar as unknown as Omit<
        CalendarVersion,
        'contentDigest'
    > & {
        contentDigest: string;
    };
    const recomputed = computeCalendarVersionDigest(withoutDigest);
    if (recomputed !== calendar['contentDigest']) {
        throw new RangeError(
            `Trading-calendar version ${String(calendar['id'])} version ${String(calendar['version'])} contentDigest does not match its content (stored ${String(calendar['contentDigest'])}, recomputed ${recomputed}); the calendar version is tampered or was digested over different content and cannot be used.`,
        );
    }
}

function freezeUniverseSnapshot(snapshot: UniverseSnapshot): UniverseSnapshot {
    const memberships = Object.freeze(
        snapshot.memberships.map((item) => Object.freeze({ ...item })),
    );
    return Object.freeze({ ...snapshot, memberships });
}

function freezeCalendarVersion(calendar: CalendarVersion): CalendarVersion {
    const coverage = Object.freeze({
        ...calendar.coverage,
        expectedBarEndAt: Object.freeze([...calendar.coverage.expectedBarEndAt]),
    });
    return Object.freeze({ ...calendar, coverage });
}

/**
 * Builds an immutable universe-snapshot store for ONE universe id
 * from caller-supplied snapshots. Throws `RangeError` on any
 * invalid snapshot, an empty list, mixed universe ids, duplicate
 * versions, a version gap (versions must be exactly 1..N with no
 * gaps, so the lineage is complete), a `recordedAt` that goes
 * backwards with version, or a supersedes link that is not exactly
 * the previous version (v1 must carry no link). Snapshots are
 * copied and frozen: holding the caller's objects would let a later
 * caller mutation rewrite a stored version out from under runs.
 */
export function createUniverseSnapshotStore(snapshots: readonly unknown[]): UniverseSnapshotStore {
    if (!Array.isArray(snapshots) || snapshots.length === 0) {
        throw new RangeError('Universe snapshot store requires a non-empty array of snapshots.');
    }
    const validated: UniverseSnapshot[] = [];
    for (const snapshot of snapshots) {
        validateUniverseSnapshot(snapshot);
        validated.push(freezeUniverseSnapshot(snapshot));
    }
    validated.sort((a, b) => a.version - b.version);
    const id = validated[0]?.id;
    if (id === undefined) {
        throw new RangeError('Universe snapshot store requires at least one snapshot.');
    }
    for (let index = 0; index < validated.length; index += 1) {
        const snapshot = validated[index] as UniverseSnapshot;
        if (snapshot.id !== id) {
            throw new RangeError(
                `Universe snapshot store holds universe ${id} but snapshot version ${String(snapshot.version)} belongs to universe ${snapshot.id}; a store holds one universe's lineage only.`,
            );
        }
        if (snapshot.version !== index + 1) {
            throw new RangeError(
                `Universe snapshot store for ${id} has versions ${validated.map((item) => String(item.version)).join(', ')}; versions must be exactly 1..${String(validated.length)} with no gaps, so the lineage is complete and no version is missing.`,
            );
        }
        if (snapshot.version === 1) {
            if (snapshot.supersedesVersion !== undefined) {
                throw new RangeError(
                    `Universe snapshot ${id} version 1 cannot supersede any earlier version.`,
                );
            }
        } else if (snapshot.supersedesVersion !== snapshot.version - 1) {
            throw new RangeError(
                `Universe snapshot ${id} version ${String(snapshot.version)} must supersede version ${String(snapshot.version - 1)}; it supersedes ${snapshot.supersedesVersion === undefined ? 'no version' : `version ${String(snapshot.supersedesVersion)}`}.`,
            );
        }
        const previous = index > 0 ? validated[index - 1] : undefined;
        if (previous !== undefined && snapshot.recordedAt < previous.recordedAt) {
            throw new RangeError(
                `Universe snapshot ${id} version ${String(snapshot.version)} was recorded at ${snapshot.recordedAt}, before version ${String(previous.version)} at ${previous.recordedAt}; recordedAt must not go backwards with version.`,
            );
        }
    }
    const frozen = Object.freeze([...validated]);
    const byVersion = new Map(frozen.map((item) => [item.version, item]));
    return {
        id,
        size: frozen.length,
        versions: Object.freeze(frozen.map((item) => item.version)),
        get(version: number): UniverseSnapshot | undefined {
            return byVersion.get(version);
        },
        snapshots(): readonly UniverseSnapshot[] {
            return frozen;
        },
        latest(): UniverseSnapshot {
            const item = frozen[frozen.length - 1];
            if (item === undefined) {
                throw new RangeError('Universe snapshot store is empty.');
            }
            return item;
        },
        resolveAtCutoff(cutoff: IsoTimestamp): UniverseSnapshot | undefined {
            requireCanonicalTimestamp(cutoff, 'RecordedAt cutoff');
            let resolved: UniverseSnapshot | undefined;
            for (const snapshot of frozen) {
                if (snapshot.recordedAt <= cutoff) {
                    resolved = snapshot;
                }
            }
            return resolved;
        },
        isSuperseded(version: number): boolean {
            return byVersion.has(version) && version < (frozen[frozen.length - 1]?.version ?? 0);
        },
    };
}

/**
 * Builds an immutable trading-calendar version store for ONE
 * calendar id. Same lineage rules as the universe store: versions
 * exactly 1..N with no gaps, `recordedAt` never backwards,
 * `supersedesVersion` exactly the previous version (absent for
 * v1). Every version is digest-verified and NSE/1d at build time.
 */
export function createCalendarVersionStore(versions: readonly unknown[]): CalendarVersionStore {
    if (!Array.isArray(versions) || versions.length === 0) {
        throw new RangeError(
            'Trading-calendar version store requires a non-empty array of calendar versions.',
        );
    }
    const validated: CalendarVersion[] = [];
    for (const version of versions) {
        validateCalendarVersion(version);
        validated.push(freezeCalendarVersion(version));
    }
    validated.sort((a, b) => a.version - b.version);
    const id = validated[0]?.id;
    if (id === undefined) {
        throw new RangeError(
            'Trading-calendar version store requires at least one calendar version.',
        );
    }
    for (let index = 0; index < validated.length; index += 1) {
        const version = validated[index] as CalendarVersion;
        if (version.id !== id) {
            throw new RangeError(
                `Trading-calendar version store holds calendar ${id} but version ${String(version.version)} belongs to calendar ${version.id}; a store holds one calendar's lineage only.`,
            );
        }
        if (version.version !== index + 1) {
            throw new RangeError(
                `Trading-calendar version store for ${id} has versions ${validated.map((item) => String(item.version)).join(', ')}; versions must be exactly 1..${String(validated.length)} with no gaps, so the lineage is complete and no version is missing.`,
            );
        }
        if (version.version === 1) {
            if (version.supersedesVersion !== undefined) {
                throw new RangeError(
                    `Trading-calendar version ${id} version 1 cannot supersede any earlier version.`,
                );
            }
        } else if (version.supersedesVersion !== version.version - 1) {
            throw new RangeError(
                `Trading-calendar version ${id} version ${String(version.version)} must supersede version ${String(version.version - 1)}; it supersedes ${version.supersedesVersion === undefined ? 'no version' : `version ${String(version.supersedesVersion)}`}.`,
            );
        }
        const previous = index > 0 ? validated[index - 1] : undefined;
        if (previous !== undefined && version.recordedAt < previous.recordedAt) {
            throw new RangeError(
                `Trading-calendar version ${id} version ${String(version.version)} was recorded at ${version.recordedAt}, before version ${String(previous.version)} at ${previous.recordedAt}; recordedAt must not go backwards with version.`,
            );
        }
    }
    const frozen = Object.freeze([...validated]);
    const byVersion = new Map(frozen.map((item) => [item.version, item]));
    return {
        id,
        size: frozen.length,
        versions: Object.freeze(frozen.map((item) => item.version)),
        get(version: number): CalendarVersion | undefined {
            return byVersion.get(version);
        },
        versionsList(): readonly CalendarVersion[] {
            return frozen;
        },
        latest(): CalendarVersion {
            const item = frozen[frozen.length - 1];
            if (item === undefined) {
                throw new RangeError('Trading-calendar version store is empty.');
            }
            return item;
        },
        resolveAtCutoff(cutoff: IsoTimestamp): CalendarVersion | undefined {
            requireCanonicalTimestamp(cutoff, 'RecordedAt cutoff');
            let resolved: CalendarVersion | undefined;
            for (const version of frozen) {
                if (version.recordedAt <= cutoff) {
                    resolved = version;
                }
            }
            return resolved;
        },
        isSuperseded(version: number): boolean {
            return byVersion.has(version) && version < (frozen[frozen.length - 1]?.version ?? 0);
        },
    };
}

/**
 * Auditable diff between two versions of one calendar: which
 * sessions were added or removed, and whether the coverage window
 * moved. Pure and deterministic; it reports the difference, never
 * merges, fills or relabels either schedule. `to` must be a later
 * version than `from` — a diff is read older-to-newer.
 */
export function diffCalendarVersions(
    from: CalendarVersion,
    to: CalendarVersion,
): CalendarVersionDiff {
    validateCalendarVersion(from);
    validateCalendarVersion(to);
    if (from.id !== to.id) {
        throw new RangeError(
            `Cannot diff trading-calendar versions from different calendars (${from.id} vs ${to.id}); a diff compares versions of one calendar.`,
        );
    }
    if (to.version <= from.version) {
        throw new RangeError(
            `Cannot diff trading-calendar ${from.id} from version ${String(from.version)} to version ${String(to.version)}; the target version must be later than the source version.`,
        );
    }
    const fromSet = new Set(from.coverage.expectedBarEndAt);
    const toSet = new Set(to.coverage.expectedBarEndAt);
    const addedSessions = to.coverage.expectedBarEndAt.filter((item) => !fromSet.has(item));
    const removedSessions = from.coverage.expectedBarEndAt.filter((item) => !toSet.has(item));
    const coverageStartChanged = from.coverage.startAt !== to.coverage.startAt;
    const coverageEndChanged = from.coverage.endAt !== to.coverage.endAt;
    return {
        calendarId: from.id,
        fromVersion: from.version,
        toVersion: to.version,
        addedSessions: Object.freeze(addedSessions),
        removedSessions: Object.freeze(removedSessions),
        coverageStartChanged,
        coverageEndChanged,
        summary:
            `Calendar ${from.id} v${String(from.version)} -> v${String(to.version)}: ` +
            `${String(addedSessions.length)} session(s) added, ${String(removedSessions.length)} session(s) removed` +
            (coverageStartChanged
                ? `, coverage start moved ${from.coverage.startAt} -> ${to.coverage.startAt}`
                : '') +
            (coverageEndChanged
                ? `, coverage end moved ${from.coverage.endAt} -> ${to.coverage.endAt}`
                : '') +
            '.',
    };
}

function unversionedStatus(pinnedVersion: number, label: string): VersionedReferenceStatus {
    return {
        versioned: false,
        pinnedVersion,
        latestVersionAtCutoff: null,
        isLatestAtCutoff: true,
        isSuperseded: false,
        supersededByVersion: null,
        digestVerified: false,
        detail: `${label} is not resolved from a version store; the bare id/version match and recordedAt cutoff checks apply.`,
    };
}

/**
 * Non-throwing report of how a run configuration's pinned universe
 * and calendar versions stand against their version stores. Never
 * throws for a stale, missing or tampered reference — those are
 * reported with `passed: false` and an explicit detail. It throws
 * only for malformed input (a non-canonical cutoff, a missing
 * configuration id/version). Callers that want the run rejected on
 * a failing report use `assertVersionedRunReferences()`, which is
 * what run validation calls.
 */
export function resolveVersionedRunReferences(
    configuration: BacktestRunConfiguration,
    context: BacktestRunValidationContext,
): VersionedRunReferenceReport {
    requireText(configuration.universeId, 'Backtest universe ID');
    requireText(configuration.calendarId, 'Backtest calendar ID');
    requireCanonicalTimestamp(configuration.recordedAtCutoff, 'Backtest recordedAtCutoff');
    const cutoff = configuration.recordedAtCutoff;

    let universeStatus: VersionedReferenceStatus;
    const universeStore = context.universeSnapshotStore;
    if (universeStore === undefined) {
        universeStatus = unversionedStatus(configuration.universeVersion, 'Universe');
    } else {
        const latestAtCutoff = universeStore.resolveAtCutoff(cutoff);
        const stored = universeStore.get(configuration.universeVersion);
        let digestVerified = false;
        let detail: string;
        if (stored === undefined) {
            detail = `Universe ${configuration.universeId} version ${String(configuration.universeVersion)} is not in the snapshot store (store holds versions ${universeStore.versions.join(', ')}); the pinned version cannot be evidenced.`;
        } else if (stored.id !== configuration.universeId) {
            detail = `Universe snapshot store holds universe ${universeStore.id} but the run pins universe ${configuration.universeId}; the store does not evidence the pinned universe.`;
        } else {
            try {
                const recomputed = computeUniverseSnapshotDigest({
                    id: context.universe.id,
                    version: context.universe.version,
                    name: context.universe.name,
                    pointInTimeComplete: context.universe.pointInTimeComplete,
                    recordedAt: context.universe.recordedAt,
                    sourceName: context.universe.sourceName ?? '',
                    sourceEvidenceId: context.universe.sourceEvidenceId ?? '',
                    ...(context.universe.supersedesVersion !== undefined
                        ? { supersedesVersion: context.universe.supersedesVersion }
                        : {}),
                    memberships: context.universe.memberships,
                });
                digestVerified =
                    recomputed === stored.contentDigest &&
                    context.universe.contentDigest === stored.contentDigest &&
                    context.universe.id === stored.id &&
                    context.universe.version === stored.version;
            } catch {
                digestVerified = false;
            }
            detail = digestVerified
                ? `Universe ${configuration.universeId} version ${String(configuration.universeVersion)} matches the stored snapshot (digest verified).`
                : `Universe ${configuration.universeId} version ${String(configuration.universeVersion)} does not match the stored snapshot: the supplied universe is not the digest-verified stored version (missing provenance, a different membership list, or a tampered digest).`;
        }
        const isLatestAtCutoff =
            latestAtCutoff !== undefined &&
            latestAtCutoff.version === configuration.universeVersion;
        const supersededBy = universeStore.isSuperseded(configuration.universeVersion)
            ? universeStore.latest().version
            : null;
        universeStatus = {
            versioned: true,
            pinnedVersion: configuration.universeVersion,
            latestVersionAtCutoff: latestAtCutoff?.version ?? null,
            isLatestAtCutoff,
            isSuperseded: universeStore.isSuperseded(configuration.universeVersion),
            supersededByVersion: supersededBy,
            digestVerified,
            detail:
                detail +
                (isLatestAtCutoff
                    ? ` It is the latest version recorded at or before the cutoff ${cutoff}.`
                    : latestAtCutoff === undefined
                      ? ` No universe version was recorded at or before the cutoff ${cutoff}.`
                      : ` The latest version recorded at or before the cutoff ${cutoff} is version ${String(latestAtCutoff.version)}.`),
        };
    }

    let calendarStatus: VersionedReferenceStatus;
    const calendarStore = context.calendarVersionStore;
    if (calendarStore === undefined) {
        calendarStatus = unversionedStatus(configuration.calendarVersion, 'Calendar');
    } else {
        const latestAtCutoff = calendarStore.resolveAtCutoff(cutoff);
        const stored = calendarStore.get(configuration.calendarVersion);
        let digestVerified = false;
        let detail: string;
        if (stored === undefined) {
            detail = `Calendar ${configuration.calendarId} version ${String(configuration.calendarVersion)} is not in the version store (store holds versions ${calendarStore.versions.join(', ')}); the pinned version cannot be evidenced.`;
        } else if (stored.id !== configuration.calendarId) {
            detail = `Calendar version store holds calendar ${calendarStore.id} but the run pins calendar ${configuration.calendarId}; the store does not evidence the pinned calendar.`;
        } else {
            try {
                const recomputed = computeCalendarVersionDigest({
                    id: context.calendar.id,
                    version: context.calendar.version,
                    exchange: context.calendar.exchange,
                    interval: context.calendar.interval,
                    marketTimeZone: context.calendar.marketTimeZone,
                    sourceName: context.calendar.sourceName,
                    sourceEvidenceId: context.calendar.sourceEvidenceId,
                    recordedAt: context.calendar.recordedAt,
                    ...(context.calendar.supersedesVersion !== undefined
                        ? { supersedesVersion: context.calendar.supersedesVersion }
                        : {}),
                    coverage: context.calendar.coverage,
                });
                digestVerified =
                    recomputed === stored.contentDigest &&
                    context.calendar.contentDigest === stored.contentDigest &&
                    context.calendar.id === stored.id &&
                    context.calendar.version === stored.version;
            } catch {
                digestVerified = false;
            }
            detail = digestVerified
                ? `Calendar ${configuration.calendarId} version ${String(configuration.calendarVersion)} matches the stored version (digest verified).`
                : `Calendar ${configuration.calendarId} version ${String(configuration.calendarVersion)} does not match the stored version: the supplied calendar is not the digest-verified stored version (a different session schedule, or a tampered digest).`;
        }
        const isLatestAtCutoff =
            latestAtCutoff !== undefined &&
            latestAtCutoff.version === configuration.calendarVersion;
        const supersededBy = calendarStore.isSuperseded(configuration.calendarVersion)
            ? calendarStore.latest().version
            : null;
        calendarStatus = {
            versioned: true,
            pinnedVersion: configuration.calendarVersion,
            latestVersionAtCutoff: latestAtCutoff?.version ?? null,
            isLatestAtCutoff,
            isSuperseded: calendarStore.isSuperseded(configuration.calendarVersion),
            supersededByVersion: supersededBy,
            digestVerified,
            detail:
                detail +
                (isLatestAtCutoff
                    ? ` It is the latest version recorded at or before the cutoff ${cutoff}.`
                    : latestAtCutoff === undefined
                      ? ` No calendar version was recorded at or before the cutoff ${cutoff}.`
                      : ` The latest version recorded at or before the cutoff ${cutoff} is version ${String(latestAtCutoff.version)}.`),
        };
    }

    const disclosures: string[] = [universeStatus.detail, calendarStatus.detail];
    const passed =
        (!universeStatus.versioned ||
            (universeStatus.digestVerified && universeStatus.isLatestAtCutoff)) &&
        (!calendarStatus.versioned ||
            (calendarStatus.digestVerified && calendarStatus.isLatestAtCutoff));
    return {
        passed,
        universe: universeStatus,
        calendar: calendarStatus,
        disclosures: Object.freeze(disclosures),
    };
}

/**
 * Throwing enforcement of versioned universe/calendar references,
 * for run validation. When neither store is supplied this is a
 * no-op and the previous behaviour applies. When a store is
 * supplied, the pinned version must exist in the store, the
 * supplied universe/calendar must be the digest-verified stored
 * version, and the pinned version must be the latest version
 * recorded at or before the run's `recordedAtCutoff`. A stale pin
 * rejects the run: a run must use the membership and session
 * schedule knowable at its cutoff, never a superseded version
 * replayed silently. Throws `RangeError` with the exact reason.
 */
export function assertVersionedRunReferences(
    configuration: BacktestRunConfiguration,
    context: BacktestRunValidationContext,
): void {
    if (context.universeSnapshotStore === undefined && context.calendarVersionStore === undefined) {
        return;
    }
    const report = resolveVersionedRunReferences(configuration, context);
    if (report.passed) {
        return;
    }
    const reasons: string[] = [];
    if (report.universe.versioned && !report.universe.digestVerified) {
        reasons.push(report.universe.detail);
    }
    if (
        report.universe.versioned &&
        report.universe.digestVerified &&
        !report.universe.isLatestAtCutoff
    ) {
        reasons.push(
            `Universe ${configuration.universeId} version ${String(configuration.universeVersion)} is superseded at the run cutoff ${configuration.recordedAtCutoff}: ` +
                `the latest version recorded at or before the cutoff is version ${String(report.universe.latestVersionAtCutoff ?? -1)}; ` +
                'a run must use the universe knowable at its cutoff, never a superseded version replayed silently.',
        );
    }
    if (report.calendar.versioned && !report.calendar.digestVerified) {
        reasons.push(report.calendar.detail);
    }
    if (
        report.calendar.versioned &&
        report.calendar.digestVerified &&
        !report.calendar.isLatestAtCutoff
    ) {
        reasons.push(
            `Calendar ${configuration.calendarId} version ${String(configuration.calendarVersion)} is superseded at the run cutoff ${configuration.recordedAtCutoff}: ` +
                `the latest version recorded at or before the cutoff is version ${String(report.calendar.latestVersionAtCutoff ?? -1)}; ` +
                'a run must use the calendar knowable at its cutoff, never a superseded session schedule replayed silently.',
        );
    }
    if (reasons.length === 0) {
        reasons.push(
            'Versioned universe/calendar references failed verification; see the reference report.',
        );
    }
    throw new RangeError(
        `Versioned run references failed for run ${configuration.id}: ${reasons.join(' ')}`,
    );
}
