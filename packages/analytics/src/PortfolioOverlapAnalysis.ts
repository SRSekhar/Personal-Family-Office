/**
 * Mission R Day 7 (slice B) — portfolio overlap analysis.
 *
 * Pairwise overlap between caller-supplied portfolios (accounts,
 * members, funds with caller-supplied look-through holdings, …).
 * Identity is the instrumentId only: two holdings overlap iff the
 * caller gave them the same id. Nothing is inferred from names,
 * tickers or fund identity — a fund's constituents overlap a direct
 * holding only when the caller supplies look-through holdings keyed
 * by the constituent instrumentId. Money is integer minor units
 * (paise for INR); weights are decimal fractions of each portfolio's
 * own valued total.
 *
 * Weighted overlap share is Σ min(weightA, weightB) over common
 * instruments: 0 for disjoint portfolios, 1 for identical weights.
 * Fail-closed: a portfolio containing an unvalued holding (value
 * null) or with a zero valued total makes every pair involving it
 * unavailable with a reason — weights formed over a partial total
 * would overstate every share, so no figure is emitted. Other pairs
 * still compute. Malformed input (fractional/negative paise,
 * duplicate portfolio ids, blank ids) throws.
 */

export interface OverlapHoldingInput {
    readonly instrumentId: string;
    readonly label?: string;
    /** Integer minor units; null means unvalued → pairs unavailable. */
    readonly valueMinorUnits: number | null;
}

export interface OverlapPortfolioInput {
    readonly id: string;
    readonly label: string;
    readonly holdings: readonly OverlapHoldingInput[];
}

export interface PortfolioOverlapInput {
    readonly portfolios: readonly OverlapPortfolioInput[];
    /**
     * Caller-set guardrail: warn when a pair's weighted overlap share
     * exceeds this fraction (0–1). Absent → no warnings; there is no
     * default threshold and no recommendation attached to a breach.
     */
    readonly warnAboveOverlapShare?: number;
}

export interface OverlapCommonInstrument {
    readonly instrumentId: string;
    readonly label: string | null;
    readonly valueAMinorUnits: number;
    readonly valueBMinorUnits: number;
    readonly combinedValueMinorUnits: number;
    readonly weightA: number;
    readonly weightB: number;
    /** min(weightA, weightB): this instrument's contribution to the overlap share. */
    readonly overlapContributionShare: number;
}

export interface PortfolioOverlapPair {
    readonly portfolioAId: string;
    readonly portfolioBId: string;
    readonly status: 'available' | 'unavailable';
    readonly unavailableReason: string | null;
    /** Σ min(weightA, weightB); null when unavailable. */
    readonly weightedOverlapShare: number | null;
    readonly commonInstrumentCount: number | null;
    readonly unionInstrumentCount: number | null;
    /** common / union by instrument count (unweighted); null when unavailable. */
    readonly jaccardCountShare: number | null;
    readonly commonInstruments: readonly OverlapCommonInstrument[];
    /** Valued minor units in A held in instruments B does not hold. */
    readonly exclusiveValueAMinorUnits: number | null;
    readonly exclusiveValueBMinorUnits: number | null;
}

export interface MultiPortfolioInstrument {
    readonly instrumentId: string;
    readonly label: string | null;
    readonly portfolioIds: readonly string[];
    /** Sum of valued minor units across the portfolios holding it. */
    readonly combinedValueMinorUnits: number;
    /** True when some holding portfolio is unvalued/incomplete, so the combined value is a floor. */
    readonly combinedValueIsFloor: boolean;
}

export interface PortfolioOverlapWarning {
    readonly portfolioAId: string;
    readonly portfolioBId: string;
    readonly weightedOverlapShare: number;
    readonly threshold: number;
    readonly explanation: string;
}

export interface PortfolioOverlapAnalysis {
    readonly portfolioCount: number;
    readonly pairs: readonly PortfolioOverlapPair[];
    /** Instruments held by two or more portfolios, largest combined value first. */
    readonly multiPortfolioInstruments: readonly MultiPortfolioInstrument[];
    readonly warnings: readonly PortfolioOverlapWarning[];
    readonly notes: readonly string[];
}

interface ConsolidatedPortfolio {
    readonly id: string;
    readonly label: string;
    readonly byInstrument: ReadonlyMap<string, { label: string | null; valueMinorUnits: number }>;
    readonly valuedTotalMinorUnits: number;
    readonly unvaluedInstrumentIds: readonly string[];
    readonly consolidatedDuplicateCount: number;
}

function consolidate(portfolio: OverlapPortfolioInput): ConsolidatedPortfolio {
    if (typeof portfolio.id !== 'string' || portfolio.id.trim() === '') {
        throw new TypeError('Every portfolio needs a non-empty id.');
    }
    if (typeof portfolio.label !== 'string' || portfolio.label.trim() === '') {
        throw new TypeError(`Portfolio "${portfolio.id}" needs a non-empty label.`);
    }
    if (!Array.isArray(portfolio.holdings)) {
        throw new TypeError(`Portfolio "${portfolio.id}" holdings are required.`);
    }
    const byInstrument = new Map<string, { label: string | null; valueMinorUnits: number }>();
    const unvalued: string[] = [];
    let total = 0;
    let duplicates = 0;
    for (const holding of portfolio.holdings as readonly OverlapHoldingInput[]) {
        if (typeof holding.instrumentId !== 'string' || holding.instrumentId.trim() === '') {
            throw new TypeError(
                `Portfolio "${portfolio.id}": every holding needs an instrument id.`,
            );
        }
        if (holding.valueMinorUnits === null) {
            if (!unvalued.includes(holding.instrumentId)) {
                unvalued.push(holding.instrumentId);
            }
            continue;
        }
        if (!Number.isSafeInteger(holding.valueMinorUnits) || holding.valueMinorUnits < 0) {
            throw new RangeError(
                `Portfolio "${portfolio.id}" holding "${holding.instrumentId}" value must be ` +
                    'non-negative integer minor units, or null when unvalued.',
            );
        }
        total += holding.valueMinorUnits;
        if (!Number.isSafeInteger(total)) {
            throw new RangeError(
                `Portfolio "${portfolio.id}" valued total is outside the supported range.`,
            );
        }
        const existing = byInstrument.get(holding.instrumentId);
        if (existing === undefined) {
            byInstrument.set(holding.instrumentId, {
                label: holding.label?.trim() ? holding.label : null,
                valueMinorUnits: holding.valueMinorUnits,
            });
        } else {
            // Same instrument in several accounts/lots of one portfolio
            // is one exposure; sum paise exactly and disclose the merge.
            duplicates += 1;
            existing.valueMinorUnits += holding.valueMinorUnits;
            if (existing.label === null && holding.label?.trim()) {
                existing.label = holding.label;
            }
        }
    }
    return {
        id: portfolio.id,
        label: portfolio.label,
        byInstrument,
        valuedTotalMinorUnits: total,
        unvaluedInstrumentIds: unvalued,
        consolidatedDuplicateCount: duplicates,
    };
}

function unavailableReason(portfolio: ConsolidatedPortfolio): string | null {
    if (portfolio.unvaluedInstrumentIds.length > 0) {
        return (
            `Portfolio "${portfolio.label}" has unvalued holding(s) ` +
            `(${portfolio.unvaluedInstrumentIds.join(', ')}), so its weights cannot be formed ` +
            'over a complete total; overlap is unavailable, not estimated.'
        );
    }
    if (portfolio.valuedTotalMinorUnits === 0) {
        return (
            `Portfolio "${portfolio.label}" has a zero valued total, so no weights can be formed; ` +
            'overlap is unavailable.'
        );
    }
    return null;
}

export function analyzePortfolioOverlap(input: PortfolioOverlapInput): PortfolioOverlapAnalysis {
    if (!Array.isArray(input.portfolios) || input.portfolios.length < 2) {
        throw new RangeError('Portfolio overlap needs at least two portfolios.');
    }
    const threshold = input.warnAboveOverlapShare;
    if (
        threshold !== undefined &&
        (!Number.isFinite(threshold) || threshold < 0 || threshold > 1)
    ) {
        throw new RangeError('warnAboveOverlapShare must be a finite fraction between 0 and 1.');
    }
    const seen = new Set<string>();
    const portfolios = (input.portfolios as readonly OverlapPortfolioInput[]).map((portfolio) => {
        const consolidated = consolidate(portfolio);
        if (seen.has(consolidated.id)) {
            throw new RangeError(`Duplicate portfolio id "${consolidated.id}".`);
        }
        seen.add(consolidated.id);
        return consolidated;
    });

    const pairs: PortfolioOverlapPair[] = [];
    const warnings: PortfolioOverlapWarning[] = [];
    for (let i = 0; i < portfolios.length; i += 1) {
        for (let j = i + 1; j < portfolios.length; j += 1) {
            const a = portfolios[i] as ConsolidatedPortfolio;
            const b = portfolios[j] as ConsolidatedPortfolio;
            const reason = unavailableReason(a) ?? unavailableReason(b);
            if (reason !== null) {
                pairs.push({
                    portfolioAId: a.id,
                    portfolioBId: b.id,
                    status: 'unavailable',
                    unavailableReason: reason,
                    weightedOverlapShare: null,
                    commonInstrumentCount: null,
                    unionInstrumentCount: null,
                    jaccardCountShare: null,
                    commonInstruments: [],
                    exclusiveValueAMinorUnits: null,
                    exclusiveValueBMinorUnits: null,
                });
                continue;
            }
            const common: OverlapCommonInstrument[] = [];
            let overlap = 0;
            let exclusiveA = 0;
            for (const [instrumentId, holdingA] of a.byInstrument) {
                const holdingB = b.byInstrument.get(instrumentId);
                if (holdingB === undefined) {
                    exclusiveA += holdingA.valueMinorUnits;
                    continue;
                }
                const weightA = holdingA.valueMinorUnits / a.valuedTotalMinorUnits;
                const weightB = holdingB.valueMinorUnits / b.valuedTotalMinorUnits;
                const contribution = Math.min(weightA, weightB);
                overlap += contribution;
                common.push({
                    instrumentId,
                    label: holdingA.label ?? holdingB.label,
                    valueAMinorUnits: holdingA.valueMinorUnits,
                    valueBMinorUnits: holdingB.valueMinorUnits,
                    combinedValueMinorUnits: holdingA.valueMinorUnits + holdingB.valueMinorUnits,
                    weightA,
                    weightB,
                    overlapContributionShare: contribution,
                });
            }
            let exclusiveB = 0;
            for (const [instrumentId, holdingB] of b.byInstrument) {
                if (!a.byInstrument.has(instrumentId)) {
                    exclusiveB += holdingB.valueMinorUnits;
                }
            }
            common.sort(
                (x, y) =>
                    y.overlapContributionShare - x.overlapContributionShare ||
                    x.instrumentId.localeCompare(y.instrumentId),
            );
            const unionCount = a.byInstrument.size + b.byInstrument.size - common.length;
            pairs.push({
                portfolioAId: a.id,
                portfolioBId: b.id,
                status: 'available',
                unavailableReason: null,
                weightedOverlapShare: overlap,
                commonInstrumentCount: common.length,
                unionInstrumentCount: unionCount,
                jaccardCountShare: unionCount > 0 ? common.length / unionCount : 0,
                commonInstruments: common,
                exclusiveValueAMinorUnits: exclusiveA,
                exclusiveValueBMinorUnits: exclusiveB,
            });
            if (threshold !== undefined && overlap > threshold) {
                warnings.push({
                    portfolioAId: a.id,
                    portfolioBId: b.id,
                    weightedOverlapShare: overlap,
                    threshold,
                    explanation:
                        `"${a.label}" and "${b.label}" overlap ${(overlap * 100).toFixed(1)}% ` +
                        `by weight (Σ min weights), above the caller-set ${(threshold * 100).toFixed(1)}% ` +
                        'guardrail. This is a measurement, not a recommendation.',
                });
            }
        }
    }

    const across = new Map<
        string,
        {
            label: string | null;
            portfolioIds: string[];
            combined: number;
            isFloor: boolean;
        }
    >();
    for (const portfolio of portfolios) {
        const incomplete = unavailableReason(portfolio) !== null;
        for (const [instrumentId, holding] of portfolio.byInstrument) {
            const entry = across.get(instrumentId) ?? {
                label: holding.label,
                portfolioIds: [],
                combined: 0,
                isFloor: false,
            };
            if (entry.label === null) {
                entry.label = holding.label;
            }
            entry.portfolioIds.push(portfolio.id);
            entry.combined += holding.valueMinorUnits;
            // An unvalued lot of the same instrument, or an incomplete
            // portfolio, means the combined value can only be a floor.
            if (incomplete && portfolio.unvaluedInstrumentIds.includes(instrumentId)) {
                entry.isFloor = true;
            }
            across.set(instrumentId, entry);
        }
        for (const instrumentId of portfolio.unvaluedInstrumentIds) {
            if (!portfolio.byInstrument.has(instrumentId)) {
                const entry = across.get(instrumentId) ?? {
                    label: null,
                    portfolioIds: [],
                    combined: 0,
                    isFloor: false,
                };
                if (!entry.portfolioIds.includes(portfolio.id)) {
                    entry.portfolioIds.push(portfolio.id);
                }
                entry.isFloor = true;
                across.set(instrumentId, entry);
            }
        }
    }
    const multiPortfolioInstruments: MultiPortfolioInstrument[] = [...across.entries()]
        .filter(([, entry]) => entry.portfolioIds.length >= 2)
        .map(([instrumentId, entry]) => ({
            instrumentId,
            label: entry.label,
            portfolioIds: entry.portfolioIds,
            combinedValueMinorUnits: entry.combined,
            combinedValueIsFloor: entry.isFloor,
        }))
        .sort(
            (x, y) =>
                y.combinedValueMinorUnits - x.combinedValueMinorUnits ||
                x.instrumentId.localeCompare(y.instrumentId),
        );

    const duplicateNotes = portfolios
        .filter((portfolio) => portfolio.consolidatedDuplicateCount > 0)
        .map(
            (portfolio) =>
                `"${portfolio.label}": ${String(portfolio.consolidatedDuplicateCount)} ` +
                'duplicate-instrument holding(s) were consolidated by summing minor units before weighting.',
        );

    return {
        portfolioCount: portfolios.length,
        pairs,
        multiPortfolioInstruments,
        warnings,
        notes: [
            'Overlap identity is instrumentId only; names/tickers are never matched and fund ' +
                'constituents are never inferred — supply look-through holdings keyed by constituent ' +
                'instrumentId to measure fund/direct overlap.',
            'Weighted overlap share is Σ min(weightA, weightB) over common instruments (0 = disjoint, ' +
                "1 = identical weights); each weight uses that portfolio's own valued total.",
            'A portfolio with an unvalued holding or zero valued total makes its pairs unavailable ' +
                'with a reason; no overlap figure is formed over a partial total.',
            ...duplicateNotes,
        ],
    };
}
