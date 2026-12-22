/**
 * Ruling 1A — terminal (and paper as-of) valuation methodology.
 *
 * Kept in its own module so the simulator, run metrics, paper
 * portfolio and validators can all share the label/breakdown without
 * an import cycle. Re-exported from `./simulation.js`.
 */

/**
 * Ruling 1A — terminal (and paper as-of) valuation methodology label.
 *
 * The final portfolio value is a HYBRID, cash-adjusted valuation:
 * settled cash plus holdings, where each holding is valued at the
 * latest visible close in the final decision view, or — only when no
 * bar is visible for that holding — at its latest fill price. It is
 * therefore NOT a verified market price, NOT a single-instrument
 * market quotation, and must never be presented as one: part of it is
 * cash, and part may rest on a fill price rather than a visible close.
 * Every result that carries such a value also carries this label, the
 * cash/holdings breakdown and the per-holding valuation basis, so a
 * consumer cannot mistake the cash-adjusted total for a market price.
 */
export const HYBRID_VALUATION_METHODOLOGY =
    'hybrid-cash-plus-holdings-latest-visible-close-or-latest-fill-price' as const;
/** Alias naming the same methodology at the terminal (final) valuation. */
export const TERMINAL_VALUATION_METHODOLOGY = HYBRID_VALUATION_METHODOLOGY;

export const HYBRID_VALUATION_DISCLOSURE =
    'Hybrid cash-adjusted valuation (ruling 1A): the total is settled cash plus holdings, ' +
    'with each holding valued at the latest visible close in the valuation view, or at its ' +
    'latest fill price when no bar is visible for that holding (those instruments are named ' +
    'in the breakdown). The cash component is disclosed separately from the holdings ' +
    'component. This cash-adjusted total is not a verified market price and must not be ' +
    'presented as one; no stale or later price is substituted and no price is invented.';
export const TERMINAL_VALUATION_DISCLOSURE = HYBRID_VALUATION_DISCLOSURE;

/** Cash vs holdings breakdown of a hybrid cash-adjusted valuation. */
export interface CashAdjustedValuationBreakdown {
    readonly methodology: typeof HYBRID_VALUATION_METHODOLOGY;
    readonly disclosure: string;
    /** Cash plus holdings, in minor units (paise). Equal to the reported total value. */
    readonly totalValueMinorUnits: number;
    /** Settled cash component, in minor units (paise), disclosed separately. */
    readonly cashMinorUnits: number;
    /** Holdings component (total minus cash), in minor units (paise). */
    readonly holdingsValueMinorUnits: number;
    /** Cash / total; null when the total is zero. A report ratio, never a cash input. */
    readonly cashShareOfTotal: number | null;
    /** Holdings / total; null when the total is zero. */
    readonly holdingsShareOfTotal: number | null;
    /** Holdings valued at the latest visible close, sorted by instrumentId. */
    readonly holdingsValuedAtLatestVisibleCloseInstrumentIds: readonly string[];
    /** Holdings valued at the latest fill price because no bar was visible, sorted. */
    readonly holdingsValuedAtLatestFillPriceInstrumentIds: readonly string[];
    /**
     * False only for a breakdown reconstructed from a legacy result that
     * recorded the cash/total figures but not the per-holding basis; the
     * basis lists are then empty because they were not recorded, not
     * because no holding existed.
     */
    readonly holdingsBasisRecorded: boolean;
    /** Always false: a cash-adjusted hybrid total is never a verified market price. */
    readonly isVerifiedMarketPrice: false;
}

/** The terminal (final) valuation breakdown carried in `SimulationMetrics`. */
export type TerminalValuationBreakdown = CashAdjustedValuationBreakdown;

/**
 * Build (and fail-closed validate) a hybrid valuation breakdown. The
 * components must reconcile exactly in integer paise: cash + holdings
 * = total, every component non-negative, and no instrument may claim
 * both valuation bases.
 */
export function buildCashAdjustedValuationBreakdown(input: {
    readonly totalValueMinorUnits: number;
    readonly cashMinorUnits: number;
    readonly holdingsValueMinorUnits: number;
    readonly holdingsValuedAtLatestVisibleCloseInstrumentIds?: readonly string[];
    readonly holdingsValuedAtLatestFillPriceInstrumentIds?: readonly string[];
    readonly holdingsBasisRecorded?: boolean;
}): CashAdjustedValuationBreakdown {
    for (const [label, value] of [
        ['Valuation total', input.totalValueMinorUnits],
        ['Valuation cash component', input.cashMinorUnits],
        ['Valuation holdings component', input.holdingsValueMinorUnits],
    ] as const) {
        if (!Number.isSafeInteger(value) || value < 0) {
            throw new RangeError(`${label} must be a non-negative integer number of minor units.`);
        }
    }
    if (input.cashMinorUnits + input.holdingsValueMinorUnits !== input.totalValueMinorUnits) {
        throw new RangeError(
            'Hybrid valuation breakdown does not reconcile: cash plus holdings must equal the total value.',
        );
    }
    for (const ids of [
        input.holdingsValuedAtLatestVisibleCloseInstrumentIds,
        input.holdingsValuedAtLatestFillPriceInstrumentIds,
    ]) {
        if (ids !== undefined && !Array.isArray(ids)) {
            throw new RangeError('Hybrid valuation basis instrument ids must be arrays.');
        }
    }
    const visibleCloseIds = [
        ...(input.holdingsValuedAtLatestVisibleCloseInstrumentIds ?? []),
    ].sort();
    const fillPriceIds = [...(input.holdingsValuedAtLatestFillPriceInstrumentIds ?? [])].sort();
    for (const ids of [visibleCloseIds, fillPriceIds]) {
        if (
            ids.some((id) => typeof id !== 'string' || id.trim() === '') ||
            new Set(ids).size !== ids.length
        ) {
            throw new RangeError(
                'Hybrid valuation basis instrument ids must be unique non-empty strings.',
            );
        }
    }
    if (visibleCloseIds.some((id) => fillPriceIds.includes(id))) {
        throw new RangeError(
            'A holding cannot be valued at both the latest visible close and the latest fill price.',
        );
    }
    const total = input.totalValueMinorUnits;
    return {
        methodology: HYBRID_VALUATION_METHODOLOGY,
        disclosure: HYBRID_VALUATION_DISCLOSURE,
        totalValueMinorUnits: total,
        cashMinorUnits: input.cashMinorUnits,
        holdingsValueMinorUnits: input.holdingsValueMinorUnits,
        cashShareOfTotal: total > 0 ? input.cashMinorUnits / total : null,
        holdingsShareOfTotal: total > 0 ? input.holdingsValueMinorUnits / total : null,
        holdingsValuedAtLatestVisibleCloseInstrumentIds: visibleCloseIds,
        holdingsValuedAtLatestFillPriceInstrumentIds: fillPriceIds,
        holdingsBasisRecorded: input.holdingsBasisRecorded ?? true,
        isVerifiedMarketPrice: false,
    };
}

const BREAKDOWN_KEYS: readonly string[] = [
    'methodology',
    'disclosure',
    'totalValueMinorUnits',
    'cashMinorUnits',
    'holdingsValueMinorUnits',
    'cashShareOfTotal',
    'holdingsShareOfTotal',
    'holdingsValuedAtLatestVisibleCloseInstrumentIds',
    'holdingsValuedAtLatestFillPriceInstrumentIds',
    'holdingsBasisRecorded',
    'isVerifiedMarketPrice',
];

/**
 * Fail-closed validation of a recorded valuation breakdown against the
 * totals it claims to break down. A breakdown that relabels the
 * methodology, drops/softens the disclosure, claims the cash-adjusted
 * total is a verified market price, or does not reconcile cash +
 * holdings = total in integer paise is rejected, never repaired.
 */
export function validateCashAdjustedValuationBreakdown(
    value: unknown,
    expected: {
        readonly totalValueMinorUnits: number;
        readonly cashMinorUnits: number;
        readonly holdingsValueMinorUnits: number;
    },
    label = 'Valuation breakdown',
): CashAdjustedValuationBreakdown {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new RangeError(`${label} must be an object.`);
    }
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record)) {
        if (!BREAKDOWN_KEYS.includes(key)) {
            throw new RangeError(
                `${label} has unknown field '${key}'; unknown fields are rejected.`,
            );
        }
    }
    if (record['methodology'] !== HYBRID_VALUATION_METHODOLOGY) {
        throw new RangeError(
            `${label} methodology must be '${HYBRID_VALUATION_METHODOLOGY}'; a cash-adjusted hybrid total must not be relabelled.`,
        );
    }
    if (record['disclosure'] !== HYBRID_VALUATION_DISCLOSURE) {
        throw new RangeError(
            `${label} disclosure must be the ruling 1A hybrid-valuation disclosure verbatim.`,
        );
    }
    if (record['isVerifiedMarketPrice'] !== false) {
        throw new RangeError(
            `${label} must record isVerifiedMarketPrice: false; a cash-adjusted hybrid total is not a verified market price.`,
        );
    }
    if (typeof record['holdingsBasisRecorded'] !== 'boolean') {
        throw new RangeError(`${label} holdingsBasisRecorded must be a boolean.`);
    }
    const rebuilt = buildCashAdjustedValuationBreakdown({
        totalValueMinorUnits: record['totalValueMinorUnits'] as number,
        cashMinorUnits: record['cashMinorUnits'] as number,
        holdingsValueMinorUnits: record['holdingsValueMinorUnits'] as number,
        holdingsValuedAtLatestVisibleCloseInstrumentIds: record[
            'holdingsValuedAtLatestVisibleCloseInstrumentIds'
        ] as readonly string[],
        holdingsValuedAtLatestFillPriceInstrumentIds: record[
            'holdingsValuedAtLatestFillPriceInstrumentIds'
        ] as readonly string[],
        holdingsBasisRecorded: record['holdingsBasisRecorded'],
    });
    if (
        rebuilt.totalValueMinorUnits !== expected.totalValueMinorUnits ||
        rebuilt.cashMinorUnits !== expected.cashMinorUnits ||
        rebuilt.holdingsValueMinorUnits !== expected.holdingsValueMinorUnits
    ) {
        throw new RangeError(
            `${label} does not reconcile with the reported total, cash and holdings components.`,
        );
    }
    if (
        record['cashShareOfTotal'] !== rebuilt.cashShareOfTotal ||
        record['holdingsShareOfTotal'] !== rebuilt.holdingsShareOfTotal
    ) {
        throw new RangeError(`${label} cash/holdings shares do not reconcile with its components.`);
    }
    const sorted = (ids: readonly string[]): readonly string[] => [...ids].sort();
    if (
        JSON.stringify(record['holdingsValuedAtLatestVisibleCloseInstrumentIds']) !==
            JSON.stringify(sorted(rebuilt.holdingsValuedAtLatestVisibleCloseInstrumentIds)) ||
        JSON.stringify(record['holdingsValuedAtLatestFillPriceInstrumentIds']) !==
            JSON.stringify(sorted(rebuilt.holdingsValuedAtLatestFillPriceInstrumentIds))
    ) {
        throw new RangeError(
            `${label} holdings basis instrument ids must be sorted unique arrays.`,
        );
    }
    return rebuilt;
}
