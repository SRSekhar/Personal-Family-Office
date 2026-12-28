/**
 * Deterministic financial context / evidence layer for AI assistance.
 *
 * This module assembles the household financial picture that may be
 * shown to a (gated) AI provider as context. It is deliberately not a
 * provider: it makes no network call, activates no paid service, and
 * holds no credential. It only validates, classifies and selects
 * caller-supplied figures so that whatever a provider later says can
 * be traced back to evidence.
 *
 * Fail-closed rules, enforced by {@link buildFinancialContext}:
 *
 * - Nothing is invented. A section the caller did not provide is
 *   listed in `missingData`; it is never defaulted to zero, empty or
 *   an estimate. A present-but-empty section is different: the caller
 *   asserted "none", so it counts as present and is listed in
 *   `emptySections`.
 * - Every figure is integer paise. Fractional, non-finite or unsafe
 *   amounts reject; totals that would leave the safe-integer range
 *   reject rather than rounding.
 * - Every item must cite at least one provenance source declared by
 *   its section, and every citation must resolve. Uncited or
 *   dangling figures reject the whole build.
 * - Freshness is judged only against the caller's explicit `now` and
 *   `maxAgeMs`. This module never reads the wall clock. A section
 *   whose `asOf` is older than `maxAgeMs` is flagged stale (still
 *   returned, never silently dropped or refreshed); an `asOf` in the
 *   future rejects.
 * - Facts, assumptions and estimates are kept separate end to end:
 *   each item declares its evidence kind, and the built context
 *   partitions evidence references by kind. An assumption is never
 *   promoted to a fact.
 * - Confidence is derived only from completeness and freshness (see
 *   {@link FinancialContextConfidence}); it says nothing about
 *   whether the underlying figures are correct.
 *
 * The built context is deeply frozen and copied from the input, so
 * later caller mutation cannot rewrite evidence already assembled.
 */

export type FinancialContextSectionKind =
    | 'assets'
    | 'liabilities'
    | 'investments'
    | 'transactions'
    | 'cashflows'
    | 'goals'
    | 'allocation';

/** Canonical section order; all output ordering follows this list. */
export const FINANCIAL_CONTEXT_SECTION_KINDS: readonly FinancialContextSectionKind[] = [
    'assets',
    'liabilities',
    'investments',
    'transactions',
    'cashflows',
    'goals',
    'allocation',
] as const;

export type ProvenanceSourceKind =
    'ledger' | 'import' | 'statement' | 'manual-entry' | 'calculation' | 'external-document';

/** Where a figure came from. `id` is cited by items; it must be unique per section. */
export interface ProvenanceSourceRef {
    readonly id: string;
    readonly kind: ProvenanceSourceKind;
    readonly label: string;
    /** Optional pointer into the source (record id, file name, page). Never a credential. */
    readonly locator?: string;
}

/**
 * `fact`: observed/recorded value. `assumption`: caller-declared
 * premise (e.g. an expected return). `estimate`: derived approximation
 * of a value not directly observed. The three are never merged.
 */
export type EvidenceKind = 'fact' | 'assumption' | 'estimate';

export const EVIDENCE_KINDS: readonly EvidenceKind[] = ['fact', 'assumption', 'estimate'] as const;

interface ContextItemBase {
    readonly id: string;
    readonly label: string;
    readonly evidenceKind: EvidenceKind;
    /** Ids of provenance sources declared by the owning section; at least one. */
    readonly sourceRefIds: readonly string[];
    readonly note?: string;
}

export interface AssetItem extends ContextItemBase {
    readonly category: string;
    readonly valuePaise: number;
}

export interface LiabilityItem extends ContextItemBase {
    readonly category: string;
    readonly outstandingPaise: number;
    /** Calendar date `YYYY-MM-DD`, when the liability falls due. */
    readonly dueDate?: string;
}

export interface InvestmentItem extends ContextItemBase {
    readonly instrument: string;
    readonly investedPaise: number;
    /**
     * Current value when actually known. Absent means unknown: it is
     * reported as unknown, never filled in from invested amount.
     */
    readonly currentValuePaise?: number;
}

export interface TransactionItem extends ContextItemBase {
    /** Calendar date `YYYY-MM-DD`. */
    readonly date: string;
    /** Signed: positive is money in, negative is money out. */
    readonly amountPaise: number;
    readonly accountLabel?: string;
}

export interface CashflowItem extends ContextItemBase {
    /** Calendar dates `YYYY-MM-DD`; `periodEnd` must not precede `periodStart`. */
    readonly periodStart: string;
    readonly periodEnd: string;
    /** Signed: positive is inflow, negative is outflow. */
    readonly amountPaise: number;
    readonly recurring: boolean;
}

export interface GoalItem extends ContextItemBase {
    readonly targetPaise: number;
    readonly savedPaise: number;
    /** Calendar date `YYYY-MM-DD`. */
    readonly targetDate?: string;
}

export interface AllocationItem extends ContextItemBase {
    readonly assetClass: string;
    readonly valuePaise: number;
    /**
     * Weight in basis points (10000 = 100%). Either every item in the
     * section carries a weight summing to exactly 10000, or none does;
     * partial weights reject rather than being renormalised.
     */
    readonly weightBps?: number;
}

export interface FinancialContextItemBySection {
    readonly assets: AssetItem;
    readonly liabilities: LiabilityItem;
    readonly investments: InvestmentItem;
    readonly transactions: TransactionItem;
    readonly cashflows: CashflowItem;
    readonly goals: GoalItem;
    readonly allocation: AllocationItem;
}

export interface FinancialContextSectionInput<K extends FinancialContextSectionKind> {
    /** ISO-8601 timestamp with explicit offset, e.g. `2026-12-28T08:00:00+05:30`. */
    readonly asOf: string;
    readonly sources: readonly ProvenanceSourceRef[];
    readonly items: ReadonlyArray<FinancialContextItemBySection[K]>;
}

export type FinancialContextInput = {
    readonly [K in FinancialContextSectionKind]?: FinancialContextSectionInput<K>;
};

export interface BuildFinancialContextOptions {
    /** Explicit "now" (ISO-8601 with offset). The wall clock is never read. */
    readonly now: string;
    /** Maximum acceptable section age in milliseconds; must be a positive integer. */
    readonly maxAgeMs: number;
    /**
     * Sections the caller requires. Defaults to all seven. Missing
     * required sections are reported in `missingData` and lower
     * completeness; provided non-required sections are still included.
     */
    readonly requiredSections?: readonly FinancialContextSectionKind[];
}

/** One traceable claim: an item, its evidence kind, and what backs it. */
export interface EvidenceReference {
    /** Deterministic: `ev:<section>:<itemId>`. */
    readonly id: string;
    readonly section: FinancialContextSectionKind;
    readonly itemId: string;
    readonly label: string;
    readonly kind: EvidenceKind;
    readonly sourceRefIds: readonly string[];
    /** The owning section's `asOf`. */
    readonly asOf: string;
}

export interface FinancialContextTotalsBySection {
    readonly assets: { readonly totalValuePaise: number };
    readonly liabilities: { readonly totalOutstandingPaise: number };
    readonly investments: {
        readonly totalInvestedPaise: number;
        /** Null unless every item's current value is known; never a partial sum. */
        readonly totalCurrentValuePaise: number | null;
        readonly currentValueKnownCount: number;
        readonly itemCount: number;
    };
    readonly transactions: {
        readonly netPaise: number;
        readonly inflowPaise: number;
        /** Positive magnitude of money out. */
        readonly outflowPaise: number;
    };
    readonly cashflows: {
        readonly netPaise: number;
        readonly inflowPaise: number;
        readonly outflowPaise: number;
    };
    readonly goals: {
        readonly totalTargetPaise: number;
        readonly totalSavedPaise: number;
        /** Sum over goals of max(target - saved, 0); overfunding one goal does not offset another. */
        readonly remainingPaise: number;
    };
    readonly allocation: {
        readonly totalValuePaise: number;
        /** 10000 when weights were supplied (validated), otherwise null. */
        readonly weightBpsTotal: number | null;
    };
}

export interface BuiltFinancialContextSection<K extends FinancialContextSectionKind> {
    readonly kind: K;
    readonly asOf: string;
    /** `now - asOf` in milliseconds; never negative (future `asOf` rejects). */
    readonly ageMs: number;
    /** True when `ageMs > maxAgeMs`. Age exactly equal to `maxAgeMs` is fresh. */
    readonly stale: boolean;
    readonly sources: readonly ProvenanceSourceRef[];
    readonly items: ReadonlyArray<FinancialContextItemBySection[K]>;
    readonly totals: FinancialContextTotalsBySection[K];
}

export type AnyBuiltFinancialContextSection = {
    [K in FinancialContextSectionKind]: BuiltFinancialContextSection<K>;
}[FinancialContextSectionKind];

export interface MissingFinancialData {
    readonly section: FinancialContextSectionKind;
    readonly reason: 'not-provided';
}

/**
 * Confidence in basis points, derived only from completeness and
 * freshness — never from the figures themselves:
 *
 * - `completenessBps = floor(presentRequired * 10000 / requiredCount)`
 * - `freshnessBps = presentRequired == 0 ? 0
 *                   : floor(freshRequired * 10000 / presentRequired)`
 * - `scoreBps = floor(completenessBps * freshnessBps / 10000)`
 *
 * The product form is fail-closed: all sections present but all stale
 * scores 0, and half the sections present and fresh scores ~5000, so
 * missing data can never be compensated by freshness alone.
 */
export interface FinancialContextConfidence {
    readonly scoreBps: number;
    readonly completenessBps: number;
    readonly freshnessBps: number;
    readonly requiredCount: number;
    readonly presentRequiredCount: number;
    readonly freshRequiredCount: number;
}

export interface FinancialContext {
    readonly generatedAt: string;
    readonly maxAgeMs: number;
    readonly requiredSections: readonly FinancialContextSectionKind[];
    /** Present sections only, in canonical order. Missing ones are not fabricated here. */
    readonly sections: readonly AnyBuiltFinancialContextSection[];
    readonly missingData: readonly MissingFinancialData[];
    readonly staleSections: readonly FinancialContextSectionKind[];
    /** Present sections with zero items (caller asserted "none"). */
    readonly emptySections: readonly FinancialContextSectionKind[];
    /** Every item as an evidence reference, in canonical section then input order. */
    readonly evidence: readonly EvidenceReference[];
    readonly facts: readonly EvidenceReference[];
    readonly assumptions: readonly EvidenceReference[];
    readonly estimates: readonly EvidenceReference[];
    readonly confidence: FinancialContextConfidence;
}

export class FinancialContextError extends Error {
    public readonly code = 'invalid-financial-context' as const;

    public constructor(message: string) {
        super(message);
        this.name = 'FinancialContextError';
    }
}

function fail(message: string): never {
    throw new FinancialContextError(message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireNonEmptyString(value: unknown, what: string): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
        fail(`${what} must be a non-empty string`);
    }
    return value;
}

function requirePaise(
    value: unknown,
    what: string,
    sign: 'non-negative' | 'positive' | 'any',
): number {
    if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
        fail(`${what} must be an integer number of paise`);
    }
    if (sign === 'non-negative' && value < 0) {
        fail(`${what} must not be negative`);
    }
    if (sign === 'positive' && value <= 0) {
        fail(`${what} must be positive`);
    }
    return value;
}

function sumPaise(values: readonly number[], what: string): number {
    let total = 0;
    for (const value of values) {
        total += value;
        if (!Number.isSafeInteger(total)) {
            fail(`${what} exceeds the safe integer paise range`);
        }
    }
    return total;
}

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

function isLeapYear(year: number): boolean {
    return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function validateCalendarDate(year: number, month: number, day: number, what: string): void {
    if (month < 1 || month > 12) {
        fail(`${what} has an invalid month`);
    }
    const maxDay = month === 2 && isLeapYear(year) ? 29 : DAYS_IN_MONTH[month - 1];
    if (maxDay === undefined || day < 1 || day > maxDay) {
        fail(`${what} has an invalid day of month`);
    }
}

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function requireCalendarDate(value: unknown, what: string): string {
    const text = requireNonEmptyString(value, what);
    const match = DATE_PATTERN.exec(text);
    if (match === null) {
        fail(`${what} must be a YYYY-MM-DD date`);
    }
    validateCalendarDate(Number(match[1]), Number(match[2]), Number(match[3]), what);
    return text;
}

const TIMESTAMP_PATTERN =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|[+-]\d{2}:\d{2})$/;

/**
 * Parse an ISO-8601 timestamp with an explicit offset to epoch
 * milliseconds. Components are validated by hand because `Date.parse`
 * silently normalises impossible dates (e.g. 30 February rolls into
 * March), which would misstate freshness.
 */
function parseTimestampMs(value: unknown, what: string): number {
    const text = requireNonEmptyString(value, what);
    const match = TIMESTAMP_PATTERN.exec(text);
    if (match === null) {
        fail(`${what} must be an ISO-8601 timestamp with an explicit offset`);
    }
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const hour = Number(match[4]);
    const minute = Number(match[5]);
    const second = Number(match[6]);
    const millisecond = match[7] === undefined ? 0 : Number(match[7].padEnd(3, '0'));
    validateCalendarDate(year, month, day, what);
    if (hour > 23 || minute > 59 || second > 59) {
        fail(`${what} has an invalid time of day`);
    }
    const offset = match[8] ?? 'Z';
    let offsetMs = 0;
    if (offset !== 'Z') {
        const offsetHour = Number(offset.slice(1, 3));
        const offsetMinute = Number(offset.slice(4, 6));
        if (offsetHour > 14 || offsetMinute > 59 || (offsetHour === 14 && offsetMinute !== 0)) {
            fail(`${what} has an invalid UTC offset`);
        }
        offsetMs = (offsetHour * 60 + offsetMinute) * 60_000;
        if (offset.startsWith('-')) {
            offsetMs = -offsetMs;
        }
    }
    return Date.UTC(year, month - 1, day, hour, minute, second, millisecond) - offsetMs;
}

const SOURCE_KINDS: readonly ProvenanceSourceKind[] = [
    'ledger',
    'import',
    'statement',
    'manual-entry',
    'calculation',
    'external-document',
];

function validateSources(
    raw: unknown,
    section: FinancialContextSectionKind,
): ProvenanceSourceRef[] {
    if (!Array.isArray(raw)) {
        fail(`${section}.sources must be an array`);
    }
    const seen = new Set<string>();
    return raw.map((entry, index) => {
        const what = `${section}.sources[${String(index)}]`;
        if (!isRecord(entry)) {
            fail(`${what} must be an object`);
        }
        const id = requireNonEmptyString(entry['id'], `${what}.id`);
        if (seen.has(id)) {
            fail(`${section} declares duplicate source id "${id}"`);
        }
        seen.add(id);
        const kind = entry['kind'];
        if (typeof kind !== 'string' || !SOURCE_KINDS.includes(kind as ProvenanceSourceKind)) {
            fail(`${what}.kind must be one of ${SOURCE_KINDS.join(', ')}`);
        }
        const source: ProvenanceSourceRef = {
            id,
            kind: kind as ProvenanceSourceKind,
            label: requireNonEmptyString(entry['label'], `${what}.label`),
            ...(entry['locator'] === undefined
                ? {}
                : { locator: requireNonEmptyString(entry['locator'], `${what}.locator`) }),
        };
        return source;
    });
}

function validateItemBase(
    entry: Record<string, unknown>,
    section: FinancialContextSectionKind,
    index: number,
    sourceIds: ReadonlySet<string>,
): ContextItemBase {
    const what = `${section}.items[${String(index)}]`;
    const id = requireNonEmptyString(entry['id'], `${what}.id`);
    const evidenceKind = entry['evidenceKind'];
    if (
        typeof evidenceKind !== 'string' ||
        !EVIDENCE_KINDS.includes(evidenceKind as EvidenceKind)
    ) {
        fail(`${what}.evidenceKind must be one of ${EVIDENCE_KINDS.join(', ')}`);
    }
    const rawRefs = entry['sourceRefIds'];
    if (!Array.isArray(rawRefs) || rawRefs.length === 0) {
        fail(`${what}.sourceRefIds must cite at least one provenance source`);
    }
    const sourceRefIds: string[] = [];
    for (const ref of rawRefs) {
        const refId = requireNonEmptyString(ref, `${what}.sourceRefIds entry`);
        if (!sourceIds.has(refId)) {
            fail(`${what} cites undeclared source "${refId}" in section ${section}`);
        }
        if (!sourceRefIds.includes(refId)) {
            sourceRefIds.push(refId);
        }
    }
    return {
        id,
        label: requireNonEmptyString(entry['label'], `${what}.label`),
        evidenceKind: evidenceKind as EvidenceKind,
        sourceRefIds,
        ...(entry['note'] === undefined
            ? {}
            : { note: requireNonEmptyString(entry['note'], `${what}.note`) }),
    };
}

function rawItems(
    raw: unknown,
    section: FinancialContextSectionKind,
): ReadonlyArray<Record<string, unknown>> {
    if (!Array.isArray(raw)) {
        fail(`${section}.items must be an array`);
    }
    const seen = new Set<string>();
    return raw.map((entry, index) => {
        if (!isRecord(entry)) {
            fail(`${section}.items[${String(index)}] must be an object`);
        }
        const id = requireNonEmptyString(entry['id'], `${section}.items[${String(index)}].id`);
        if (seen.has(id)) {
            fail(`${section} contains duplicate item id "${id}"`);
        }
        seen.add(id);
        return entry;
    });
}

function optionalDate(
    entry: Record<string, unknown>,
    field: string,
    what: string,
): { readonly [key: string]: string } {
    return entry[field] === undefined
        ? {}
        : { [field]: requireCalendarDate(entry[field], `${what}.${field}`) };
}

function buildSection<K extends FinancialContextSectionKind>(
    kind: K,
    rawInput: FinancialContextSectionInput<K>,
    nowMs: number,
    maxAgeMs: number,
): BuiltFinancialContextSection<K> {
    if (!isRecord(rawInput)) {
        fail(`${kind} section must be an object`);
    }
    const asOf = requireNonEmptyString(rawInput.asOf, `${kind}.asOf`);
    const asOfMs = parseTimestampMs(asOf, `${kind}.asOf`);
    if (asOfMs > nowMs) {
        fail(`${kind}.asOf is in the future relative to now`);
    }
    const ageMs = nowMs - asOfMs;
    const sources = validateSources(rawInput.sources, kind);
    const sourceIds = new Set(sources.map((source) => source.id));
    const entries = rawItems(rawInput.items, kind);
    const base = entries.map((entry, index) => validateItemBase(entry, kind, index, sourceIds));
    const baseAt = (index: number): ContextItemBase => base[index] as ContextItemBase;

    let items: ReadonlyArray<FinancialContextItemBySection[K]>;
    let totals: FinancialContextTotalsBySection[K];

    switch (kind) {
        case 'assets': {
            const built: AssetItem[] = entries.map((entry, index) => ({
                ...baseAt(index),
                category: requireNonEmptyString(
                    entry['category'],
                    `assets.items[${String(index)}].category`,
                ),
                valuePaise: requirePaise(
                    entry['valuePaise'],
                    `assets.items[${String(index)}].valuePaise`,
                    'non-negative',
                ),
            }));
            items = built as unknown as ReadonlyArray<FinancialContextItemBySection[K]>;
            totals = {
                totalValuePaise: sumPaise(
                    built.map((item) => item.valuePaise),
                    'assets total',
                ),
            } as FinancialContextTotalsBySection[K];
            break;
        }
        case 'liabilities': {
            const built: LiabilityItem[] = entries.map((entry, index) => ({
                ...baseAt(index),
                category: requireNonEmptyString(
                    entry['category'],
                    `liabilities.items[${String(index)}].category`,
                ),
                outstandingPaise: requirePaise(
                    entry['outstandingPaise'],
                    `liabilities.items[${String(index)}].outstandingPaise`,
                    'non-negative',
                ),
                ...optionalDate(entry, 'dueDate', `liabilities.items[${String(index)}]`),
            }));
            items = built as unknown as ReadonlyArray<FinancialContextItemBySection[K]>;
            totals = {
                totalOutstandingPaise: sumPaise(
                    built.map((item) => item.outstandingPaise),
                    'liabilities total',
                ),
            } as FinancialContextTotalsBySection[K];
            break;
        }
        case 'investments': {
            const built: InvestmentItem[] = entries.map((entry, index) => ({
                ...baseAt(index),
                instrument: requireNonEmptyString(
                    entry['instrument'],
                    `investments.items[${String(index)}].instrument`,
                ),
                investedPaise: requirePaise(
                    entry['investedPaise'],
                    `investments.items[${String(index)}].investedPaise`,
                    'non-negative',
                ),
                ...(entry['currentValuePaise'] === undefined
                    ? {}
                    : {
                          currentValuePaise: requirePaise(
                              entry['currentValuePaise'],
                              `investments.items[${String(index)}].currentValuePaise`,
                              'non-negative',
                          ),
                      }),
            }));
            const known = built.filter((item) => item.currentValuePaise !== undefined);
            items = built as unknown as ReadonlyArray<FinancialContextItemBySection[K]>;
            totals = {
                totalInvestedPaise: sumPaise(
                    built.map((item) => item.investedPaise),
                    'investments invested total',
                ),
                totalCurrentValuePaise:
                    known.length === built.length
                        ? sumPaise(
                              known.map((item) => item.currentValuePaise as number),
                              'investments current value total',
                          )
                        : null,
                currentValueKnownCount: known.length,
                itemCount: built.length,
            } as FinancialContextTotalsBySection[K];
            break;
        }
        case 'transactions':
        case 'cashflows': {
            const amounts = entries.map((entry, index) =>
                requirePaise(
                    entry['amountPaise'],
                    `${kind}.items[${String(index)}].amountPaise`,
                    'any',
                ),
            );
            if (kind === 'transactions') {
                const built: TransactionItem[] = entries.map((entry, index) => ({
                    ...baseAt(index),
                    date: requireCalendarDate(
                        entry['date'],
                        `transactions.items[${String(index)}].date`,
                    ),
                    amountPaise: amounts[index] as number,
                    ...(entry['accountLabel'] === undefined
                        ? {}
                        : {
                              accountLabel: requireNonEmptyString(
                                  entry['accountLabel'],
                                  `transactions.items[${String(index)}].accountLabel`,
                              ),
                          }),
                }));
                items = built as unknown as ReadonlyArray<FinancialContextItemBySection[K]>;
            } else {
                const built: CashflowItem[] = entries.map((entry, index) => {
                    const periodStart = requireCalendarDate(
                        entry['periodStart'],
                        `cashflows.items[${String(index)}].periodStart`,
                    );
                    const periodEnd = requireCalendarDate(
                        entry['periodEnd'],
                        `cashflows.items[${String(index)}].periodEnd`,
                    );
                    if (periodEnd < periodStart) {
                        fail(
                            `cashflows.items[${String(index)}].periodEnd precedes its periodStart`,
                        );
                    }
                    if (typeof entry['recurring'] !== 'boolean') {
                        fail(`cashflows.items[${String(index)}].recurring must be a boolean`);
                    }
                    return {
                        ...baseAt(index),
                        periodStart,
                        periodEnd,
                        amountPaise: amounts[index] as number,
                        recurring: entry['recurring'],
                    };
                });
                items = built as unknown as ReadonlyArray<FinancialContextItemBySection[K]>;
            }
            totals = {
                netPaise: sumPaise(amounts, `${kind} net total`),
                inflowPaise: sumPaise(
                    amounts.filter((amount) => amount > 0),
                    `${kind} inflow total`,
                ),
                outflowPaise: -sumPaise(
                    amounts.filter((amount) => amount < 0),
                    `${kind} outflow total`,
                ),
            } as FinancialContextTotalsBySection[K];
            break;
        }
        case 'goals': {
            const built: GoalItem[] = entries.map((entry, index) => ({
                ...baseAt(index),
                targetPaise: requirePaise(
                    entry['targetPaise'],
                    `goals.items[${String(index)}].targetPaise`,
                    'positive',
                ),
                savedPaise: requirePaise(
                    entry['savedPaise'],
                    `goals.items[${String(index)}].savedPaise`,
                    'non-negative',
                ),
                ...optionalDate(entry, 'targetDate', `goals.items[${String(index)}]`),
            }));
            items = built as unknown as ReadonlyArray<FinancialContextItemBySection[K]>;
            totals = {
                totalTargetPaise: sumPaise(
                    built.map((item) => item.targetPaise),
                    'goals target total',
                ),
                totalSavedPaise: sumPaise(
                    built.map((item) => item.savedPaise),
                    'goals saved total',
                ),
                remainingPaise: sumPaise(
                    built.map((item) => Math.max(item.targetPaise - item.savedPaise, 0)),
                    'goals remaining total',
                ),
            } as FinancialContextTotalsBySection[K];
            break;
        }
        case 'allocation': {
            const built: AllocationItem[] = entries.map((entry, index) => {
                const weight = entry['weightBps'];
                if (weight !== undefined) {
                    if (
                        typeof weight !== 'number' ||
                        !Number.isSafeInteger(weight) ||
                        weight < 0 ||
                        weight > 10_000
                    ) {
                        fail(
                            `allocation.items[${String(index)}].weightBps must be an integer between 0 and 10000`,
                        );
                    }
                }
                return {
                    ...baseAt(index),
                    assetClass: requireNonEmptyString(
                        entry['assetClass'],
                        `allocation.items[${String(index)}].assetClass`,
                    ),
                    valuePaise: requirePaise(
                        entry['valuePaise'],
                        `allocation.items[${String(index)}].valuePaise`,
                        'non-negative',
                    ),
                    ...(weight === undefined ? {} : { weightBps: weight }),
                };
            });
            const weighted = built.filter((item) => item.weightBps !== undefined);
            let weightBpsTotal: number | null = null;
            if (weighted.length > 0) {
                if (weighted.length !== built.length) {
                    fail('allocation weights must be supplied for every item or for none');
                }
                weightBpsTotal = sumPaise(
                    weighted.map((item) => item.weightBps as number),
                    'allocation weight total',
                );
                if (weightBpsTotal !== 10_000) {
                    fail(`allocation weights must sum to 10000 bps, got ${String(weightBpsTotal)}`);
                }
            }
            items = built as unknown as ReadonlyArray<FinancialContextItemBySection[K]>;
            totals = {
                totalValuePaise: sumPaise(
                    built.map((item) => item.valuePaise),
                    'allocation total',
                ),
                weightBpsTotal,
            } as FinancialContextTotalsBySection[K];
            break;
        }
        default:
            fail(`unknown section kind ${String(kind)}`);
    }
    return {
        kind,
        asOf,
        ageMs,
        stale: ageMs > maxAgeMs,
        sources,
        items,
        totals,
    };
}

function deepFreeze<T>(value: T): T {
    if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
        for (const child of Object.values(value)) {
            deepFreeze(child);
        }
        Object.freeze(value);
    }
    return value;
}

/**
 * Validate and assemble a financial context. Throws
 * {@link FinancialContextError} on any malformed, uncited, future-dated
 * or out-of-range input; missing required sections do not throw, they
 * are reported in `missingData` so the caller (and any provider shown
 * this context) can see exactly what is unknown.
 */
export function buildFinancialContext(
    input: FinancialContextInput,
    options: BuildFinancialContextOptions,
): FinancialContext {
    if (!isRecord(input)) {
        fail('financial context input must be an object');
    }
    if (!isRecord(options)) {
        fail('build options must be an object');
    }
    for (const key of Object.keys(input)) {
        if (!FINANCIAL_CONTEXT_SECTION_KINDS.includes(key as FinancialContextSectionKind)) {
            fail(`unknown financial context section "${key}"`);
        }
    }
    const now = requireNonEmptyString(options.now, 'options.now');
    const nowMs = parseTimestampMs(now, 'options.now');
    if (!Number.isSafeInteger(options.maxAgeMs) || options.maxAgeMs <= 0) {
        fail('options.maxAgeMs must be a positive integer number of milliseconds');
    }
    const maxAgeMs = options.maxAgeMs;

    let requiredSections: FinancialContextSectionKind[];
    if (options.requiredSections === undefined) {
        requiredSections = [...FINANCIAL_CONTEXT_SECTION_KINDS];
    } else {
        if (!Array.isArray(options.requiredSections) || options.requiredSections.length === 0) {
            fail('options.requiredSections must be a non-empty array when supplied');
        }
        const seen = new Set<FinancialContextSectionKind>();
        for (const section of options.requiredSections as readonly unknown[]) {
            if (
                typeof section !== 'string' ||
                !FINANCIAL_CONTEXT_SECTION_KINDS.includes(section as FinancialContextSectionKind)
            ) {
                fail(`unknown required section "${String(section)}"`);
            }
            if (seen.has(section as FinancialContextSectionKind)) {
                fail(`duplicate required section "${section}"`);
            }
            seen.add(section as FinancialContextSectionKind);
        }
        requiredSections = FINANCIAL_CONTEXT_SECTION_KINDS.filter((kind) => seen.has(kind));
    }

    const sections: AnyBuiltFinancialContextSection[] = [];
    for (const kind of FINANCIAL_CONTEXT_SECTION_KINDS) {
        const raw = input[kind];
        if (raw !== undefined) {
            sections.push(
                buildSection(kind, raw, nowMs, maxAgeMs) as AnyBuiltFinancialContextSection,
            );
        }
    }
    const present = new Set(sections.map((section) => section.kind));
    const missingData: MissingFinancialData[] = requiredSections
        .filter((kind) => !present.has(kind))
        .map((section) => ({ section, reason: 'not-provided' as const }));
    const staleSections = sections
        .filter((section) => section.stale)
        .map((section) => section.kind);
    const emptySections = sections
        .filter((section) => section.items.length === 0)
        .map((section) => section.kind);

    const evidence: EvidenceReference[] = [];
    for (const section of sections) {
        for (const item of section.items) {
            evidence.push({
                id: `ev:${section.kind}:${item.id}`,
                section: section.kind,
                itemId: item.id,
                label: item.label,
                kind: item.evidenceKind,
                sourceRefIds: [...item.sourceRefIds],
                asOf: section.asOf,
            });
        }
    }

    const presentRequired = requiredSections.filter((kind) => present.has(kind));
    const freshRequiredCount = sections.filter(
        (section) => requiredSections.includes(section.kind) && !section.stale,
    ).length;
    const completenessBps = Math.floor((presentRequired.length * 10_000) / requiredSections.length);
    const freshnessBps =
        presentRequired.length === 0
            ? 0
            : Math.floor((freshRequiredCount * 10_000) / presentRequired.length);
    const confidence: FinancialContextConfidence = {
        scoreBps: Math.floor((completenessBps * freshnessBps) / 10_000),
        completenessBps,
        freshnessBps,
        requiredCount: requiredSections.length,
        presentRequiredCount: presentRequired.length,
        freshRequiredCount,
    };

    return deepFreeze({
        generatedAt: now,
        maxAgeMs,
        requiredSections,
        sections,
        missingData,
        staleSections,
        emptySections,
        evidence,
        facts: evidence.filter((entry) => entry.kind === 'fact'),
        assumptions: evidence.filter((entry) => entry.kind === 'assumption'),
        estimates: evidence.filter((entry) => entry.kind === 'estimate'),
        confidence,
    });
}

/**
 * Deterministic retrieval keywords per section. A query term matching
 * a section's set scores one point for that section; a term may match
 * several sections (e.g. "cash" is both an asset and a cashflow).
 */
export const FINANCIAL_CONTEXT_SECTION_KEYWORDS: Readonly<
    Record<FinancialContextSectionKind, readonly string[]>
> = {
    assets: [
        'asset',
        'assets',
        'property',
        'house',
        'home',
        'cash',
        'bank',
        'balance',
        'wealth',
        'networth',
    ],
    liabilities: [
        'liability',
        'liabilities',
        'debt',
        'loan',
        'loans',
        'emi',
        'credit',
        'mortgage',
        'owed',
        'borrowing',
    ],
    investments: [
        'investment',
        'investments',
        'stock',
        'stocks',
        'share',
        'shares',
        'mutual',
        'fund',
        'funds',
        'portfolio',
        'equity',
        'etf',
        'bond',
        'bonds',
        'holding',
        'holdings',
    ],
    transactions: [
        'transaction',
        'transactions',
        'purchase',
        'purchases',
        'spending',
        'spent',
        'expense',
        'expenses',
        'payment',
        'payments',
    ],
    cashflows: [
        'cashflow',
        'cashflows',
        'cash',
        'income',
        'salary',
        'inflow',
        'outflow',
        'monthly',
    ],
    goals: ['goal', 'goals', 'retirement', 'fire', 'target', 'education', 'corpus'],
    allocation: [
        'allocation',
        'allocate',
        'diversification',
        'weight',
        'weights',
        'rebalance',
        'rebalancing',
        'exposure',
    ],
};

export interface SelectedContextSection {
    readonly kind: FinancialContextSectionKind;
    /** Number of distinct query terms matching this section. */
    readonly score: number;
    /** Matching query terms, sorted alphabetically. */
    readonly matchedTerms: readonly string[];
    readonly section: AnyBuiltFinancialContextSection;
}

export interface ContextSectionSelection {
    /** Distinct normalised query terms, sorted alphabetically. */
    readonly queryTerms: readonly string[];
    /** Present sections scoring above zero: score descending, then canonical order. */
    readonly selected: readonly SelectedContextSection[];
    /**
     * Sections the query asked about that are absent from the context.
     * Retrieval never substitutes another section for missing data.
     */
    readonly missingMatched: readonly FinancialContextSectionKind[];
}

function normaliseQueryTerms(query: string | readonly string[]): string[] {
    const parts = typeof query === 'string' ? [query] : query;
    const terms = new Set<string>();
    for (const part of parts) {
        if (typeof part !== 'string') {
            fail('query terms must be strings');
        }
        for (const token of part.toLowerCase().split(/[^a-z0-9]+/)) {
            if (token.length > 0) {
                terms.add(token);
            }
        }
    }
    return [...terms].sort();
}

/**
 * Select the context sections relevant to a query, deterministically:
 * same context and same query always yield the same selection in the
 * same order. An empty or unmatched query selects nothing — it never
 * falls back to dumping the whole context.
 */
export function selectContextSections(
    context: FinancialContext,
    query: string | readonly string[],
): ContextSectionSelection {
    const queryTerms = normaliseQueryTerms(query);
    const present = new Map(context.sections.map((section) => [section.kind, section]));
    const scored: Array<{ kind: FinancialContextSectionKind; matchedTerms: string[] }> = [];
    for (const kind of FINANCIAL_CONTEXT_SECTION_KINDS) {
        const keywords = new Set(FINANCIAL_CONTEXT_SECTION_KEYWORDS[kind]);
        const matchedTerms = queryTerms.filter((term) => keywords.has(term));
        if (matchedTerms.length > 0) {
            scored.push({ kind, matchedTerms });
        }
    }
    const selected: SelectedContextSection[] = scored
        .filter((entry) => present.has(entry.kind))
        .map((entry) => ({
            kind: entry.kind,
            score: entry.matchedTerms.length,
            matchedTerms: entry.matchedTerms,
            section: present.get(entry.kind) as AnyBuiltFinancialContextSection,
        }))
        .sort(
            (a, b) =>
                b.score - a.score ||
                FINANCIAL_CONTEXT_SECTION_KINDS.indexOf(a.kind) -
                    FINANCIAL_CONTEXT_SECTION_KINDS.indexOf(b.kind),
        );
    const missingMatched = scored
        .filter((entry) => !present.has(entry.kind))
        .map((entry) => entry.kind);
    return deepFreeze({ queryTerms, selected, missingMatched });
}
