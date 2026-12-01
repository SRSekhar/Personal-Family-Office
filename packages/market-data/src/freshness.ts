import type { HistoricalBar, IsoTimestamp } from './contracts.js';

/**
 * Freshness and missing-data assessment for provider bars (IPM-06).
 *
 * Given the bars a provider returned and the expected session
 * schedule (from the caller's reviewed trading calendar — never
 * inferred here), this reports which expected sessions have no bar,
 * which observed bars are not on the schedule, and whether the
 * series is up to date as of the reference time. It never fills a
 * gap: a missing session stays missing, and the caller decides what
 * a gap means (reject the series, re-fetch, or exclude the
 * sessions). This complements the backtesting dataset validator,
 * which performs the same comparison on an imported dataset; this
 * module performs it on raw provider output, before a dataset
 * exists.
 *
 * Freshness is judged against the schedule, not the wall clock
 * alone: the series is up to date when every expected session end
 * at or before `asOf` has a bar. A series whose latest bar is the
 * latest expected session is current even if that session was days
 * ago (a long weekend, for example); a series missing its latest
 * expected session is stale. No staleness threshold in hours or
 * days is invented — the schedule is the authority.
 */

export interface ProviderBarsFreshnessAssessment {
    /** True when every expected session end at or before `asOf` has a bar. */
    readonly upToDate: boolean;
    /** Latest observed bar end, or null when there are no bars. */
    readonly latestBarEndAt: IsoTimestamp | null;
    /** Expected session ends at or before `asOf` with no observed bar, in schedule order. */
    readonly missingSessions: readonly IsoTimestamp[];
    /** Observed bar ends that are not on the expected schedule. */
    readonly unexpectedSessions: readonly IsoTimestamp[];
    readonly expectedSessionCount: number;
    readonly observedSessionCount: number;
    readonly summary: string;
}

export interface AssessProviderBarsFreshnessOptions {
    readonly bars: readonly HistoricalBar[];
    /** Explicit expected session ends from a reviewed calendar; never inferred. */
    readonly expectedSessionEnds: readonly IsoTimestamp[];
    /** Reference time; defaults to now. Callers needing a deterministic assessment must pass it. */
    readonly asOf?: IsoTimestamp;
}

function isCanonicalTimestamp(value: unknown): value is string {
    return (
        typeof value === 'string' &&
        Number.isFinite(Date.parse(value)) &&
        new Date(value).toISOString() === value
    );
}

export function assessProviderBarsFreshness(
    options: AssessProviderBarsFreshnessOptions,
): ProviderBarsFreshnessAssessment {
    const asOf = options.asOf ?? new Date().toISOString();
    if (!isCanonicalTimestamp(asOf)) {
        throw new RangeError(
            'Provider bars freshness asOf must be a canonical UTC ISO-8601 timestamp.',
        );
    }
    // The `Array.isArray` guards run on `unknown` aliases: calling
    // them on the typed arrays would narrow the arrays to `any[]` for
    // the rest of the function.
    const rawBars: unknown = options.bars;
    if (!Array.isArray(rawBars)) {
        throw new RangeError('Provider bars freshness requires a bars array.');
    }
    const rawExpected: unknown = options.expectedSessionEnds;
    if (!Array.isArray(rawExpected)) {
        throw new RangeError(
            'Provider bars freshness requires an expected session schedule array.',
        );
    }
    for (const timestamp of options.expectedSessionEnds) {
        if (!isCanonicalTimestamp(timestamp)) {
            throw new RangeError(
                'Provider bars freshness expected session ends must be canonical UTC ISO-8601 timestamps.',
            );
        }
    }
    const expected = [...options.expectedSessionEnds].sort();
    const observedEndAt = new Set<string>();
    let latestBarEndAt: string | null = null;
    for (const bar of options.bars) {
        if (isCanonicalTimestamp(bar.endAt)) {
            observedEndAt.add(bar.endAt);
            if (latestBarEndAt === null || bar.endAt > latestBarEndAt) {
                latestBarEndAt = bar.endAt;
            }
        }
    }
    const due = expected.filter((timestamp) => timestamp <= asOf);
    const missingSessions = due.filter((timestamp) => !observedEndAt.has(timestamp));
    const expectedSet = new Set(expected);
    const unexpectedSessions = [...observedEndAt]
        .filter((timestamp) => !expectedSet.has(timestamp))
        .sort();
    const upToDate = missingSessions.length === 0;
    return {
        upToDate,
        latestBarEndAt,
        missingSessions,
        unexpectedSessions,
        expectedSessionCount: expected.length,
        observedSessionCount: observedEndAt.size,
        summary: upToDate
            ? `Provider bars are up to date as of ${asOf}: ${String(observedEndAt.size)} observed session(s) cover every expected session due. No sessions were synthesised.`
            : `Provider bars are NOT up to date as of ${asOf}: ${String(missingSessions.length)} expected session(s) due have no bar (${missingSessions.join(', ')}). No sessions were synthesised.`,
    };
}
