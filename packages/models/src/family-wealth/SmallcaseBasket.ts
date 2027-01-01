/**
 * Smallcase-style basket over existing equity holdings (WP30-07,
 * owner ruling B).
 *
 * A basket is a *grouping*, never a second wealth-counting asset
 * class: there is deliberately no `smallcase` entry in
 * {@link AssetClass} (InvestmentTaxonomy), and analysing a basket
 * adds exactly zero to household wealth totals. Each constituent is
 * either:
 *
 * - `recorded-holding` — a reference to a holding already recorded
 *   elsewhere (its recorded value contributes to basket weight and
 *   drift only; the holding itself is counted once, where it is
 *   recorded), or
 * - `manual` — a label with an owner-entered value that is
 *   **excluded from wealth totals** until it is also recorded as a
 *   holding. The exclusion is stated on every analysis row, never
 *   silent.
 *
 * Rules, all fail-closed:
 *
 * - Target weights are integer basis points. They either sum to
 *   exactly 10,000 (`complete`) or the basket is explicitly
 *   `incomplete-targets` and drift is cannot-compute; targets are
 *   never normalised silently.
 * - A constituent whose value is missing (`null`), whose as-of date
 *   is not recorded, or which the caller has flagged stale makes
 *   current weights and drift `null` (cannot compute) with the
 *   constituent named. Missing is never zero-filled; an explicit
 *   owner-entered zero value is honoured and distinct from missing.
 * - No staleness threshold is invented here: `valueStaleFlagged` is
 *   a caller/owner flag, and the as-of date is echoed so the owner
 *   can judge freshness.
 * - Current weights are allocated by largest remainder so they sum
 *   to exactly 10,000 bp whenever the basket total is positive, with
 *   ties broken by constituent id, so the result is deterministic
 *   under input reordering.
 * - Unknown fields are refused at every level; counts are capped.
 *
 * This module performs no I/O, reads no clock, and fetches nothing:
 * there is no smallcase API, scraping, or external sync here.
 */

import { requireValuationBasis, type ValuationBasis } from './OwnershipBasis.js';

export const MAX_SMALLCASE_CONSTITUENTS = 100;

export type SmallcaseConstituentSourceKind = 'recorded-holding' | 'manual';

export interface SmallcaseConstituent {
    readonly id: string;
    readonly label: string;
    /** Owner-entered target weight, integer basis points 0–10,000. */
    readonly targetWeightBasisPoints: number;
    readonly sourceKind: SmallcaseConstituentSourceKind;
    /** Required for `recorded-holding`; absent for `manual`. */
    readonly holdingId?: string;
    /**
     * Current value in integer paise, or `null` when not recorded.
     * Explicit `0` is a real owner-entered zero, distinct from `null`.
     */
    readonly currentValuePaise: number | null;
    /** Calendar date (YYYY-MM-DD) the value is as of, or `null`. */
    readonly valueAsOf: string | null;
    readonly valuationBasis: ValuationBasis;
    /** Caller/owner stale flag; no threshold is invented here. */
    readonly valueStaleFlagged?: boolean;
}

export interface SmallcaseBasket {
    readonly id: string;
    readonly name: string;
    readonly constituents: readonly SmallcaseConstituent[];
}

export type SmallcaseTargetStatus = 'complete' | 'incomplete-targets';

export interface SmallcaseConstituentAnalysis {
    readonly id: string;
    readonly label: string;
    readonly sourceKind: SmallcaseConstituentSourceKind;
    readonly holdingId: string | null;
    readonly targetWeightBasisPoints: number;
    readonly currentValuePaise: number | null;
    readonly valueAsOf: string | null;
    readonly valuationBasis: ValuationBasis;
    /** `null` = cannot compute (missing/stale value or zero total). */
    readonly currentWeightBasisPoints: number | null;
    /** Current − target, bp. `null` = cannot compute. */
    readonly driftBasisPoints: number | null;
    /**
     * True only for `recorded-holding` constituents, whose value is
     * already counted where the holding is recorded. Manual
     * constituents are excluded from wealth totals.
     */
    readonly countsTowardWealthTotals: boolean;
    readonly wealthTotalsNote: string;
}

export interface SmallcaseBasketAnalysis {
    readonly basketId: string;
    readonly name: string;
    readonly targetStatus: SmallcaseTargetStatus;
    readonly targetTotalBasisPoints: number;
    readonly constituents: readonly SmallcaseConstituentAnalysis[];
    /** Sum of constituent values; `null` when any value is unavailable. */
    readonly totalCurrentValuePaise: number | null;
    /**
     * Value already counted in wealth totals via the referenced
     * recorded holdings; `null` when a recorded value is unavailable.
     */
    readonly recordedHoldingsValuePaise: number | null;
    /** Manual-constituent value excluded from wealth totals. */
    readonly manualExcludedValuePaise: number | null;
    /** A basket never adds to wealth totals: always exactly 0. */
    readonly additionalWealthTotalsPaise: 0;
    /** Constituent ids whose value is missing, undated, or stale-flagged. */
    readonly unavailableConstituentIds: readonly string[];
    /** Why weights/drift cannot compute, or `null` when they can. */
    readonly unavailableReason: string | null;
}

const BASKET_KEYS = new Set(['id', 'name', 'constituents']);
const CONSTITUENT_KEYS = new Set([
    'id',
    'label',
    'targetWeightBasisPoints',
    'sourceKind',
    'holdingId',
    'currentValuePaise',
    'valueAsOf',
    'valuationBasis',
    'valueStaleFlagged',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function rejectUnknownKeys(
    record: Record<string, unknown>,
    allowed: ReadonlySet<string>,
    label: string,
): void {
    for (const key of Object.keys(record)) {
        if (!allowed.has(key)) {
            throw new RangeError(
                `${label} has unknown field "${key}"; unknown fields are refused, never dropped.`,
            );
        }
    }
}

function requireText(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.trim() === '') {
        throw new RangeError(`${label} must be a non-empty string.`);
    }
    return value.trim();
}

/** Validates a real calendar date in YYYY-MM-DD form (no timezone shift). */
export function requireCalendarDate(value: unknown, label: string): string {
    const text = requireText(value, label);
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
    if (match === null) {
        throw new RangeError(`${label} must be a calendar date in YYYY-MM-DD form.`);
    }
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const probe = new Date(Date.UTC(year, month - 1, day));
    if (
        probe.getUTCFullYear() !== year ||
        probe.getUTCMonth() !== month - 1 ||
        probe.getUTCDate() !== day
    ) {
        throw new RangeError(`${label} "${text}" is not a real calendar date.`);
    }
    return text;
}

function validateConstituent(value: unknown, index: number): SmallcaseConstituent {
    const label = `Smallcase constituent ${String(index)}`;
    if (!isRecord(value)) {
        throw new RangeError(`${label} must be an object.`);
    }
    rejectUnknownKeys(value, CONSTITUENT_KEYS, label);
    const id = requireText(value['id'], `${label} id`);
    const constituentLabel = requireText(value['label'], `${label} label`);
    const target = value['targetWeightBasisPoints'];
    if (
        typeof target !== 'number' ||
        !Number.isSafeInteger(target) ||
        target < 0 ||
        target > 10_000
    ) {
        throw new RangeError(
            `${label} targetWeightBasisPoints must be an integer from 0 to 10000.`,
        );
    }
    const sourceKind = value['sourceKind'];
    if (sourceKind !== 'recorded-holding' && sourceKind !== 'manual') {
        throw new RangeError(
            `${label} sourceKind must be "recorded-holding" or "manual"; it is never defaulted.`,
        );
    }
    let holdingId: string | undefined;
    if (sourceKind === 'recorded-holding') {
        holdingId = requireText(value['holdingId'], `${label} holdingId`);
    } else if (value['holdingId'] !== undefined) {
        throw new RangeError(
            `${label} is a manual constituent and must not carry a holdingId; ` +
                'record it as a holding first, then reference it.',
        );
    }
    if (!('currentValuePaise' in value)) {
        throw new RangeError(
            `${label} must carry currentValuePaise; missing is null, never absent or zero.`,
        );
    }
    const currentValuePaise = value['currentValuePaise'];
    if (
        currentValuePaise !== null &&
        (typeof currentValuePaise !== 'number' ||
            !Number.isSafeInteger(currentValuePaise) ||
            currentValuePaise < 0)
    ) {
        throw new RangeError(
            `${label} currentValuePaise must be null (not recorded) or a non-negative integer paise amount.`,
        );
    }
    if (!('valueAsOf' in value)) {
        throw new RangeError(`${label} must carry valueAsOf; not recorded is null, never absent.`);
    }
    const valueAsOf =
        value['valueAsOf'] === null
            ? null
            : requireCalendarDate(value['valueAsOf'], `${label} valueAsOf`);
    if (currentValuePaise !== null && valueAsOf === null) {
        throw new RangeError(
            `${label} carries a value with no as-of date; an undated value cannot support weights or drift.`,
        );
    }
    const valuationBasis = requireValuationBasis(
        value['valuationBasis'],
        `${label} valuationBasis`,
    );
    const stale = value['valueStaleFlagged'];
    if (stale !== undefined && typeof stale !== 'boolean') {
        throw new RangeError(`${label} valueStaleFlagged must be a boolean when present.`);
    }
    return Object.freeze({
        id,
        label: constituentLabel,
        targetWeightBasisPoints: target,
        sourceKind,
        ...(holdingId === undefined ? {} : { holdingId }),
        currentValuePaise,
        valueAsOf,
        valuationBasis,
        ...(stale === undefined ? {} : { valueStaleFlagged: stale }),
    });
}

/** Validate untrusted basket input fail-closed; returns a frozen copy. */
export function validateSmallcaseBasket(value: unknown): SmallcaseBasket {
    if (!isRecord(value)) {
        throw new RangeError('A smallcase basket must be an object.');
    }
    rejectUnknownKeys(value, BASKET_KEYS, 'Smallcase basket');
    const id = requireText(value['id'], 'Smallcase basket id');
    const name = requireText(value['name'], 'Smallcase basket name');
    const raw = value['constituents'];
    if (!Array.isArray(raw) || raw.length === 0) {
        throw new RangeError('A smallcase basket must carry at least one constituent.');
    }
    if (raw.length > MAX_SMALLCASE_CONSTITUENTS) {
        throw new RangeError(
            `A smallcase basket may carry at most ${String(MAX_SMALLCASE_CONSTITUENTS)} constituents.`,
        );
    }
    const constituents = raw.map((entry, index) => validateConstituent(entry, index));
    const seenIds = new Set<string>();
    const seenHoldings = new Set<string>();
    for (const constituent of constituents) {
        if (seenIds.has(constituent.id)) {
            throw new RangeError(`Smallcase constituent id "${constituent.id}" is duplicated.`);
        }
        seenIds.add(constituent.id);
        if (constituent.holdingId !== undefined) {
            if (seenHoldings.has(constituent.holdingId)) {
                throw new RangeError(
                    `Holding "${constituent.holdingId}" appears twice in one basket; ` +
                        'a holding is counted once, never double-weighted.',
                );
            }
            seenHoldings.add(constituent.holdingId);
        }
    }
    return Object.freeze({ id, name, constituents: Object.freeze(constituents) });
}

function isUnavailable(constituent: SmallcaseConstituent): boolean {
    return (
        constituent.currentValuePaise === null ||
        constituent.valueAsOf === null ||
        constituent.valueStaleFlagged === true
    );
}

/**
 * Largest-remainder allocation of 10,000 bp over constituent values.
 * Exact integer arithmetic (BigInt); remainder ties break by
 * constituent id so reordering the input cannot change the result.
 */
function allocateWeights(
    constituents: readonly SmallcaseConstituent[],
    totalPaise: number,
): Map<string, number> {
    const total = BigInt(totalPaise);
    const rows = constituents.map((constituent) => {
        const scaled = BigInt(constituent.currentValuePaise ?? 0) * 10_000n;
        return {
            id: constituent.id,
            floor: scaled / total,
            remainder: scaled % total,
        };
    });
    let allocated = 0n;
    for (const row of rows) {allocated += row.floor;}
    let remaining = 10_000n - allocated;
    const byRemainder = [...rows].sort((a, b) => {
        if (a.remainder !== b.remainder) {return a.remainder > b.remainder ? -1 : 1;}
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
    const weights = new Map<string, number>();
    for (const row of rows) {weights.set(row.id, Number(row.floor));}
    for (const row of byRemainder) {
        if (remaining <= 0n) {break;}
        weights.set(row.id, (weights.get(row.id) ?? 0) + 1);
        remaining -= 1n;
    }
    return weights;
}

/**
 * Analyse a basket: target completeness, current weights, and drift.
 * Missing/stale values and incomplete targets yield `null` figures
 * with named reasons — never zero-filled, never normalised.
 */
export function analyzeSmallcaseBasket(value: unknown): SmallcaseBasketAnalysis {
    const basket = validateSmallcaseBasket(value);
    const targetTotalBasisPoints = basket.constituents.reduce(
        (sum, constituent) => sum + constituent.targetWeightBasisPoints,
        0,
    );
    const targetStatus: SmallcaseTargetStatus =
        targetTotalBasisPoints === 10_000 ? 'complete' : 'incomplete-targets';
    const unavailable = basket.constituents.filter(isUnavailable);
    const unavailableConstituentIds = unavailable.map((constituent) => constituent.id);

    let totalCurrentValuePaise: number | null = null;
    let recordedHoldingsValuePaise: number | null = null;
    let manualExcludedValuePaise: number | null = null;
    let weights: Map<string, number> | null = null;
    let unavailableReason: string | null = null;

    if (unavailable.length > 0) {
        const names = unavailable
            .map((constituent) => `"${constituent.label}" (${constituent.id})`)
            .join(', ');
        unavailableReason =
            `cannot compute — missing, undated, or stale-flagged value for ${names}; ` +
            'missing is not zero';
    } else {
        totalCurrentValuePaise = basket.constituents.reduce(
            (sum, constituent) => sum + (constituent.currentValuePaise ?? 0),
            0,
        );
        recordedHoldingsValuePaise = basket.constituents
            .filter((constituent) => constituent.sourceKind === 'recorded-holding')
            .reduce((sum, constituent) => sum + (constituent.currentValuePaise ?? 0), 0);
        manualExcludedValuePaise = basket.constituents
            .filter((constituent) => constituent.sourceKind === 'manual')
            .reduce((sum, constituent) => sum + (constituent.currentValuePaise ?? 0), 0);
        if (!Number.isSafeInteger(totalCurrentValuePaise)) {
            throw new RangeError('Smallcase basket total exceeds the supported numeric range.');
        }
        if (totalCurrentValuePaise === 0) {
            unavailableReason =
                'cannot compute — basket total is an explicit zero, so weights are undefined';
        } else {
            weights = allocateWeights(basket.constituents, totalCurrentValuePaise);
        }
    }
    if (weights !== null && targetStatus === 'incomplete-targets') {
        unavailableReason =
            `cannot compute drift — target weights sum to ${String(targetTotalBasisPoints)} bp, ` +
            'not 10000 bp (incomplete-targets); targets are never normalised silently';
    }

    const constituents = basket.constituents.map((constituent) => {
        const currentWeightBasisPoints =
            weights === null ? null : (weights.get(constituent.id) ?? null);
        const driftBasisPoints =
            currentWeightBasisPoints === null || targetStatus !== 'complete'
                ? null
                : currentWeightBasisPoints - constituent.targetWeightBasisPoints;
        const countsTowardWealthTotals = constituent.sourceKind === 'recorded-holding';
        return Object.freeze({
            id: constituent.id,
            label: constituent.label,
            sourceKind: constituent.sourceKind,
            holdingId: constituent.holdingId ?? null,
            targetWeightBasisPoints: constituent.targetWeightBasisPoints,
            currentValuePaise: constituent.currentValuePaise,
            valueAsOf: constituent.valueAsOf,
            valuationBasis: constituent.valuationBasis,
            currentWeightBasisPoints,
            driftBasisPoints,
            countsTowardWealthTotals,
            wealthTotalsNote: countsTowardWealthTotals
                ? 'Counted once where the recorded holding sits; the basket adds nothing to wealth totals.'
                : 'Manual constituent — excluded from wealth totals until also recorded as a holding.',
        });
    });

    return Object.freeze({
        basketId: basket.id,
        name: basket.name,
        targetStatus,
        targetTotalBasisPoints,
        constituents: Object.freeze(constituents),
        totalCurrentValuePaise,
        recordedHoldingsValuePaise,
        manualExcludedValuePaise,
        additionalWealthTotalsPaise: 0 as const,
        unavailableConstituentIds: Object.freeze(unavailableConstituentIds),
        unavailableReason,
    });
}
