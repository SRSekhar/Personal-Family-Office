/**
 * Property and illiquid-asset analysis (Mission 11, Workstream L).
 *
 * Deterministic, integer-paise analysis over the illiquid-asset
 * registry (`@pfo/models` IlliquidAssetRegistry). Rules:
 *
 * - Cost basis = purchase + registration + other acquisition costs +
 *   capitalised improvements dated on/before the analysis date.
 *   Expensed improvements are reported separately, never capitalised.
 * - Current value is the latest recorded valuation on/before the
 *   analysis date. With no such valuation the value is unavailable
 *   with a reason — cost is never substituted as a value.
 * - Verified totals include only valuations whose basis is 'verified';
 *   manual estimates appear only in the labelled including-estimates
 *   total. Uncertainty bands are summed and disclosed, never used to
 *   adjust a point value.
 * - Equity = value − linked-loan balances supplied by the caller. A
 *   linked loan with no supplied balance makes equity unavailable
 *   (named), never zero. A loan linked to more than one current asset
 *   (cross-collateralised) is subtracted exactly once in the equity
 *   total; per-asset equity for such an asset is unavailable with the
 *   shared loan named, because no allocation of one loan across
 *   assets is invented.
 * - Per-asset cost/income/gain/equity fields describe the whole
 *   asset; the `familyShare*` fields are the family's basis-point
 *   share (named residual excluded) and every total — cost basis,
 *   equity, net income, realised gain, by-kind cost — sums the
 *   family-share fields, on the same basis as the family value
 *   totals. The equity total is the including-estimates family-share
 *   value minus each distinct linked-loan balance once (loan balances
 *   are the family's liability in full; they are not share-adjusted).
 * - Depreciation is straight-line over the caller-supplied useful
 *   life, pro-rated by days, capped at the depreciable amount, and
 *   labelled an accounting assumption. Book value is not a market
 *   value and never enters net-worth totals.
 * - Disposed assets leave current totals; realised gain =
 *   proceeds − disposal costs − cost basis at disposal.
 * - Ownership allocation uses basis-point shares (Mission 10 F shape)
 *   with the named residual excluded from family totals and disclosed.
 * - One currency per analysis; other-currency assets are named and
 *   excluded, never converted.
 */

import {
    allocateIlliquidByShares,
    ILLIQUID_OWNERSHIP_TOTAL_BASIS_POINTS,
    ILLIQUID_RESIDUAL_OWNER_ID,
    parseIlliquidAssetRegistry,
    type IlliquidAsset,
    type IlliquidAssetKind,
    type IlliquidAssetRegistry,
    type IlliquidValuation,
} from '@pfo/models';

export const ILLIQUID_ANALYSIS_VERSION = 'illiquid-assets-v2';
export const ILLIQUID_DEFAULT_STALE_AFTER_DAYS = 365;

export interface IlliquidLoanBalanceInput {
    readonly loanId: string;
    readonly balanceMinorUnits: number;
    readonly asOf: string;
    readonly source: string;
}

export interface IlliquidAnalysisOptions {
    /** Canonical ISO-8601 analysis date. */
    readonly asOf: string;
    readonly currency: string;
    readonly loanBalances?: readonly IlliquidLoanBalanceInput[];
    /** Valuation older than this many days is flagged stale. Default 365. */
    readonly staleAfterDays?: number;
}

export interface IlliquidAssetResult {
    readonly id: string;
    readonly kind: IlliquidAssetKind;
    readonly name: string;
    readonly disposed: boolean;
    readonly costBasisMinorUnits: number;
    readonly expensedImprovementMinorUnits: number;
    readonly latestValuation: IlliquidValuation | null;
    readonly valueMinorUnits: number | null;
    readonly valueUnavailableReason: string | null;
    readonly valuationStale: boolean;
    readonly unrealizedGainMinorUnits: number | null;
    readonly linkedLoanBalanceMinorUnits: number | null;
    readonly equityMinorUnits: number | null;
    readonly equityUnavailableReason: string | null;
    readonly rentalIncomeMinorUnits: number;
    readonly otherIncomeMinorUnits: number;
    readonly expenseMinorUnits: number;
    readonly netIncomeMinorUnits: number;
    /** Net income divided by cost basis; descriptive, not annualised. */
    readonly netIncomeOnCostRatio: number | null;
    readonly accumulatedDepreciationMinorUnits: number | null;
    readonly bookValueMinorUnits: number | null;
    readonly depreciationAssumptionLabel: string | null;
    readonly realizedGainMinorUnits: number | null;
    /** Family-owned share of value (residual excluded); null when unvalued. */
    readonly familyShareValueMinorUnits: number | null;
    /** Family share of cost basis (residual excluded). */
    readonly familyShareCostBasisMinorUnits: number;
    /** Family-share value − family-share cost basis; null when unvalued. */
    readonly familyShareUnrealizedGainMinorUnits: number | null;
    /**
     * Family-share value − linked-loan balances in full; null when
     * unvalued, a balance is missing, or a linked loan is shared with
     * another current asset (see equityUnavailableReason).
     */
    readonly familyShareEquityMinorUnits: number | null;
    /** Family share of cumulative net income (residual excluded). */
    readonly familyShareNetIncomeMinorUnits: number;
    /** Family share of realised gain; null when not disposed. */
    readonly familyShareRealizedGainMinorUnits: number | null;
    readonly residualShareValueMinorUnits: number | null;
    readonly memberShareValueMinorUnits: Readonly<Record<string, number>> | null;
    readonly warnings: readonly string[];
}

export interface IlliquidKindTotal {
    readonly kind: IlliquidAssetKind;
    readonly assetCount: number;
    readonly valuedCount: number;
    readonly verifiedFamilyValueMinorUnits: number;
    readonly includingEstimatesFamilyValueMinorUnits: number;
    /** Sum of family-share cost basis of current assets of this kind. */
    readonly costBasisMinorUnits: number;
}

export interface IlliquidAnalysis {
    readonly version: typeof ILLIQUID_ANALYSIS_VERSION;
    readonly asOf: string;
    readonly currency: string;
    readonly assets: readonly IlliquidAssetResult[];
    readonly excludedOtherCurrencyAssetIds: readonly string[];
    readonly totals: {
        readonly currentAssetCount: number;
        readonly valuedCount: number;
        readonly unvaluedAssetIds: readonly string[];
        readonly verifiedFamilyValueMinorUnits: number;
        readonly includingEstimatesFamilyValueMinorUnits: number;
        readonly uncertaintyLowFamilyMinorUnits: number;
        readonly uncertaintyHighFamilyMinorUnits: number;
        readonly residualExcludedValueMinorUnits: number;
        /** Sum of family-share cost basis of current assets. */
        readonly costBasisMinorUnits: number;
        /**
         * Including-estimates family-share value minus each distinct
         * linked-loan balance once; null when any current asset is
         * unvalued or a linked-loan balance is missing.
         */
        readonly equityMinorUnits: number | null;
        readonly equityUnavailableReason: string | null;
        /** Sum of family-share cumulative net income (incl. disposed). */
        readonly netIncomeMinorUnits: number;
        /** Sum of family-share realised gain of disposed assets. */
        readonly realizedGainMinorUnits: number;
    };
    readonly byKind: readonly IlliquidKindTotal[];
    readonly memberFamilyValueMinorUnits: Readonly<Record<string, number>>;
    readonly warnings: readonly string[];
    readonly limitations: readonly string[];
}

const LIMITATIONS: readonly string[] = [
    'Illiquid values are exactly the valuations recorded with evidence; no price is fetched, inferred or substituted. An asset with no valuation on or before the analysis date contributes no value and is named as unvalued.',
    'Verified totals exclude manual-estimate valuations; including-estimates totals are labelled as such. Uncertainty bands are disclosed alongside point values and never adjust them.',
    'Depreciated book value is an accounting assumption supplied by the caller, not a market value, and is excluded from net-worth totals. Rental yield shown is cumulative net income over cost basis, not an annualised return.',
    'One currency per analysis; other-currency assets are excluded by name. No tax, stamp-duty or capital-gains computation is performed.',
    'Totals are family-share figures: cost basis, net income and realised gain are allocated by ownership basis points with the named residual excluded, matching the family value totals. Per-asset fields without the familyShare prefix describe the whole asset. Linked-loan balances are subtracted in full (once per distinct loan) from family-share value to give equity; a loan shared by several assets is never subtracted per asset or allocated between them.',
];

function requireIso(value: string, label: string): number {
    const parsed = new Date(value);
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString() !== value) {
        throw new RangeError(`${label} must be a canonical ISO-8601 timestamp.`);
    }
    return parsed.getTime();
}

function costBasisAt(asset: IlliquidAsset, cutoffIso: string): {
    costBasisMinorUnits: number;
    expensedImprovementMinorUnits: number;
} {
    let cost =
        asset.acquisition.purchaseCostMinorUnits +
        asset.acquisition.registrationCostMinorUnits +
        asset.acquisition.otherAcquisitionCostMinorUnits;
    let expensed = 0;
    for (const improvement of asset.improvements) {
        if (improvement.date > cutoffIso) {
            continue;
        }
        if (improvement.capitalised) {
            cost += improvement.amountMinorUnits;
        } else {
            expensed += improvement.amountMinorUnits;
        }
    }
    return { costBasisMinorUnits: cost, expensedImprovementMinorUnits: expensed };
}

/** Family share (residual excluded) of a signed whole-asset amount. */
function familyShareOf(
    amountMinorUnits: number,
    shares: IlliquidAsset['shares'],
    residualBasisPoints: number,
): number {
    if (residualBasisPoints === 0 || amountMinorUnits === 0) {
        return amountMinorUnits;
    }
    const allocation = allocateIlliquidByShares(
        Math.abs(amountMinorUnits), shares, residualBasisPoints);
    const familyAbsolute = Math.abs(amountMinorUnits) -
        (allocation.get(ILLIQUID_RESIDUAL_OWNER_ID) ?? 0);
    return amountMinorUnits < 0 ? -familyAbsolute : familyAbsolute;
}

export function analyzeIlliquidAssets(
    registryInput: IlliquidAssetRegistry,
    options: IlliquidAnalysisOptions,
): IlliquidAnalysis {
    const registry = parseIlliquidAssetRegistry(
        JSON.parse(JSON.stringify(registryInput)) as unknown,
    );
    const asOfMs = requireIso(options.asOf, 'Illiquid analysis asOf');
    if (!/^[A-Z]{3}$/.test(options.currency)) {
        throw new RangeError('Illiquid analysis currency must be a three-letter code.');
    }
    const staleAfterDays = options.staleAfterDays ?? ILLIQUID_DEFAULT_STALE_AFTER_DAYS;
    if (!Number.isSafeInteger(staleAfterDays) || staleAfterDays < 0) {
        throw new RangeError('staleAfterDays must be a non-negative integer.');
    }
    const loanBalances = new Map<string, IlliquidLoanBalanceInput>();
    for (const loan of options.loanBalances ?? []) {
        if (
            typeof loan.loanId !== 'string' || loan.loanId.trim() === '' ||
            !Number.isSafeInteger(loan.balanceMinorUnits) || loan.balanceMinorUnits < 0 ||
            typeof loan.source !== 'string' || loan.source.trim() === ''
        ) {
            throw new RangeError('Loan balance inputs require an id, a non-negative integer balance and a named source.');
        }
        requireIso(loan.asOf, `Loan balance '${loan.loanId}' asOf`);
        if (loanBalances.has(loan.loanId)) {
            throw new RangeError(`Duplicate loan balance for '${loan.loanId}'.`);
        }
        loanBalances.set(loan.loanId, loan);
    }

    const warnings: string[] = [];
    const excludedOtherCurrencyAssetIds: string[] = [];
    const results: IlliquidAssetResult[] = [];
    const memberTotals = new Map<string, number>();

    let verifiedFamily = 0;
    let includingEstimatesFamily = 0;
    let uncertaintyLowFamily = 0;
    let uncertaintyHighFamily = 0;
    let residualExcluded = 0;
    let totalCostBasis = 0;
    let totalNetIncome = 0;
    let totalRealizedGain = 0;
    // Distinct linked loans of current in-currency assets, and which
    // assets link each one. A loan linked to several current assets is
    // subtracted once in the equity total, never once per asset.
    const currentLoanAssetIds = new Map<string, string[]>();
    for (const asset of registry.assets) {
        if (asset.currency !== options.currency) {
            continue;
        }
        if (asset.disposal !== undefined && asset.disposal.date <= options.asOf) {
            continue;
        }
        for (const loanId of asset.linkedLoanIds) {
            const assetIds = currentLoanAssetIds.get(loanId) ?? [];
            assetIds.push(asset.id);
            currentLoanAssetIds.set(loanId, assetIds);
        }
    }
    let equityComplete = true;
    const unvaluedAssetIds: string[] = [];
    let currentAssetCount = 0;
    let valuedCount = 0;
    const kindTotals = new Map<IlliquidAssetKind, {
        assetCount: number; valuedCount: number; verified: number;
        includingEstimates: number; costBasis: number;
    }>();

    for (const asset of registry.assets) {
        if (asset.currency !== options.currency) {
            excludedOtherCurrencyAssetIds.push(asset.id);
            warnings.push(
                `Asset '${asset.id}' is in ${asset.currency} and is excluded from this ${options.currency} analysis; no conversion is performed.`,
            );
            continue;
        }
        const assetWarnings: string[] = [];
        const disposal = asset.disposal !== undefined && asset.disposal.date <= options.asOf
            ? asset.disposal : undefined;
        const disposed = disposal !== undefined;
        const cutoff = disposal ? disposal.date : options.asOf;
        const { costBasisMinorUnits, expensedImprovementMinorUnits } = costBasisAt(asset, cutoff);

        let rentalIncome = 0;
        let otherIncome = 0;
        let expenses = 0;
        for (const event of asset.incomeExpenseEvents) {
            if (event.date > cutoff) {
                continue;
            }
            if (event.kind === 'rental-income') {
                rentalIncome += event.amountMinorUnits;
            } else if (event.kind === 'other-income') {
                otherIncome += event.amountMinorUnits;
            } else {
                expenses += event.amountMinorUnits;
            }
        }
        const netIncome = rentalIncome + otherIncome - expenses;

        const eligibleValuations = asset.valuations
            .filter((valuation) => valuation.asOf <= cutoff)
            .sort((a, b) => (a.asOf < b.asOf ? -1 : a.asOf > b.asOf ? 1
                : a.recordedAt < b.recordedAt ? -1 : a.recordedAt > b.recordedAt ? 1 : 0));
        const latestValuation = eligibleValuations.at(-1) ?? null;
        const value = disposed ? null : latestValuation?.valueMinorUnits ?? null;
        const valuationStale = latestValuation !== null &&
            asOfMs - requireIso(latestValuation.asOf, 'valuation asOf') >
                staleAfterDays * 24 * 60 * 60 * 1000;
        if (!disposed && latestValuation === null) {
            assetWarnings.push(
                `No valuation recorded on or before ${options.asOf}; value unavailable, cost is not substituted.`,
            );
        }
        if (!disposed && latestValuation && valuationStale) {
            assetWarnings.push(
                `Latest valuation is from ${latestValuation.asOf}, more than ${String(staleAfterDays)} days before the analysis date; treat the value as stale.`,
            );
        }
        if (!disposed && latestValuation?.valuationBasis === 'manual-estimate') {
            assetWarnings.push(
                'Latest valuation is a manual estimate; it is excluded from verified totals.',
            );
        }

        const shareTotal = asset.shares.reduce((sum, share) => sum + share.basisPoints, 0);
        const residualBasisPoints = ILLIQUID_OWNERSHIP_TOTAL_BASIS_POINTS - shareTotal;
        let familyShareValue: number | null = null;
        let residualShareValue: number | null = null;
        let memberShareValue: Record<string, number> | null = null;
        if (value !== null) {
            const allocation = allocateIlliquidByShares(value, asset.shares, residualBasisPoints);
            residualShareValue = allocation.get(ILLIQUID_RESIDUAL_OWNER_ID) ?? 0;
            familyShareValue = value - residualShareValue;
            memberShareValue = {};
            for (const share of asset.shares) {
                memberShareValue[share.memberId] = allocation.get(share.memberId) ?? 0;
            }
        }

        const familyShareCostBasis = familyShareOf(
            costBasisMinorUnits, asset.shares, residualBasisPoints);
        const familyShareNetIncome = familyShareOf(
            netIncome, asset.shares, residualBasisPoints);

        let linkedLoanBalance: number | null = null;
        let equity: number | null = null;
        let familyShareEquity: number | null = null;
        let equityUnavailableReason: string | null = null;
        if (!disposed) {
            const missing = asset.linkedLoanIds.filter((loanId) => !loanBalances.has(loanId));
            const sharedLoanIds = asset.linkedLoanIds.filter(
                (loanId) => (currentLoanAssetIds.get(loanId)?.length ?? 0) > 1);
            if (missing.length > 0) {
                equityUnavailableReason =
                    `No balance supplied for linked loan(s) ${missing.join(', ')}; equity is unavailable, never assumed.`;
                assetWarnings.push(equityUnavailableReason);
                equityComplete = false;
            } else {
                linkedLoanBalance = asset.linkedLoanIds.reduce(
                    (sum, loanId) => sum + (loanBalances.get(loanId)?.balanceMinorUnits ?? 0), 0);
                if (value === null || familyShareValue === null) {
                    equityUnavailableReason = 'Asset is unvalued; equity is unavailable.';
                    equityComplete = false;
                } else if (sharedLoanIds.length > 0) {
                    // One loan secured on several assets: subtracting it
                    // from each asset would double-count the liability,
                    // and splitting it would invent an allocation. The
                    // equity total subtracts it once; per-asset equity
                    // is unavailable and the sharing is named.
                    equityUnavailableReason =
                        `Linked loan(s) ${sharedLoanIds.join(', ')} also secured on ` +
                        `${sharedLoanIds.flatMap((loanId) =>
                            (currentLoanAssetIds.get(loanId) ?? [])
                                .filter((assetId) => assetId !== asset.id)).join(', ')}; ` +
                        'per-asset equity is unavailable rather than allocating one loan ' +
                        'across assets — the equity total subtracts each distinct loan once.';
                    assetWarnings.push(equityUnavailableReason);
                } else {
                    equity = value - linkedLoanBalance;
                    familyShareEquity = familyShareValue - linkedLoanBalance;
                }
            }
        }

        let accumulatedDepreciation: number | null = null;
        let bookValue: number | null = null;
        if (asset.depreciation && !disposed) {
            const depreciable = Math.max(
                0, costBasisMinorUnits - asset.depreciation.salvageValueMinorUnits);
            const startMs = requireIso(asset.depreciation.startDate, 'depreciation startDate');
            const elapsedYears = Math.max(0, (asOfMs - startMs) / (365.25 * 24 * 60 * 60 * 1000));
            const fraction = Math.min(1, elapsedYears / asset.depreciation.usefulLifeYears);
            accumulatedDepreciation = Math.floor(depreciable * fraction);
            bookValue = costBasisMinorUnits - accumulatedDepreciation;
        }

        const realizedGain = disposal
            ? disposal.proceedsMinorUnits -
                disposal.disposalCostMinorUnits -
                costBasisMinorUnits
            : null;
        const familyShareRealizedGain = realizedGain === null
            ? null
            : familyShareOf(realizedGain, asset.shares, residualBasisPoints);

        results.push({
            id: asset.id,
            kind: asset.kind,
            name: asset.name,
            disposed,
            costBasisMinorUnits,
            expensedImprovementMinorUnits,
            latestValuation,
            valueMinorUnits: value,
            valueUnavailableReason: disposed
                ? 'Asset disposed; it no longer contributes current value.'
                : value === null
                    ? `No valuation recorded on or before ${options.asOf}.`
                    : null,
            valuationStale,
            unrealizedGainMinorUnits: value === null ? null : value - costBasisMinorUnits,
            linkedLoanBalanceMinorUnits: linkedLoanBalance,
            equityMinorUnits: equity,
            equityUnavailableReason,
            rentalIncomeMinorUnits: rentalIncome,
            otherIncomeMinorUnits: otherIncome,
            expenseMinorUnits: expenses,
            netIncomeMinorUnits: netIncome,
            netIncomeOnCostRatio: familyShareCostBasis > 0
                ? familyShareNetIncome / familyShareCostBasis : null,
            accumulatedDepreciationMinorUnits: accumulatedDepreciation,
            bookValueMinorUnits: bookValue,
            depreciationAssumptionLabel: asset.depreciation?.assumptionLabel ?? null,
            realizedGainMinorUnits: realizedGain,
            familyShareValueMinorUnits: familyShareValue,
            familyShareCostBasisMinorUnits: familyShareCostBasis,
            familyShareUnrealizedGainMinorUnits: familyShareValue === null
                ? null : familyShareValue - familyShareCostBasis,
            familyShareEquityMinorUnits: familyShareEquity,
            familyShareNetIncomeMinorUnits: familyShareNetIncome,
            familyShareRealizedGainMinorUnits: familyShareRealizedGain,
            residualShareValueMinorUnits: residualShareValue,
            memberShareValueMinorUnits: memberShareValue,
            warnings: assetWarnings,
        });
        warnings.push(...assetWarnings.map((warning) => `${asset.id}: ${warning}`));

        totalNetIncome += familyShareNetIncome;
        if (familyShareRealizedGain !== null) {
            totalRealizedGain += familyShareRealizedGain;
        }
        if (disposed) {
            continue;
        }
        currentAssetCount += 1;
        totalCostBasis += familyShareCostBasis;
        const kindTotal = kindTotals.get(asset.kind) ?? {
            assetCount: 0, valuedCount: 0, verified: 0, includingEstimates: 0, costBasis: 0,
        };
        kindTotal.assetCount += 1;
        kindTotal.costBasis += familyShareCostBasis;
        if (value !== null && latestValuation && familyShareValue !== null) {
            valuedCount += 1;
            kindTotal.valuedCount += 1;
            includingEstimatesFamily += familyShareValue;
            kindTotal.includingEstimates += familyShareValue;
            if (latestValuation.valuationBasis === 'verified') {
                verifiedFamily += familyShareValue;
                kindTotal.verified += familyShareValue;
            }
            const lowAllocation = allocateIlliquidByShares(
                latestValuation.uncertainty.lowMinorUnits, asset.shares, residualBasisPoints);
            const highAllocation = allocateIlliquidByShares(
                latestValuation.uncertainty.highMinorUnits, asset.shares, residualBasisPoints);
            uncertaintyLowFamily += latestValuation.uncertainty.lowMinorUnits -
                (lowAllocation.get(ILLIQUID_RESIDUAL_OWNER_ID) ?? 0);
            uncertaintyHighFamily += latestValuation.uncertainty.highMinorUnits -
                (highAllocation.get(ILLIQUID_RESIDUAL_OWNER_ID) ?? 0);
            residualExcluded += residualShareValue ?? 0;
            if (memberShareValue) {
                for (const [memberId, amount] of Object.entries(memberShareValue)) {
                    memberTotals.set(memberId, (memberTotals.get(memberId) ?? 0) + amount);
                }
            }
        } else {
            unvaluedAssetIds.push(asset.id);
        }
        kindTotals.set(asset.kind, kindTotal);
    }

    // Equity total: family-share value (including estimates, matching
    // the per-asset equity basis) minus each distinct linked loan of a
    // current asset exactly once, however many assets link it.
    const distinctLinkedLoanBalance = [...currentLoanAssetIds.keys()].reduce(
        (sum, loanId) => sum + (loanBalances.get(loanId)?.balanceMinorUnits ?? 0), 0);
    const equityTotal = includingEstimatesFamily - distinctLinkedLoanBalance;

    return {
        version: ILLIQUID_ANALYSIS_VERSION,
        asOf: options.asOf,
        currency: options.currency,
        assets: results,
        excludedOtherCurrencyAssetIds,
        totals: {
            currentAssetCount,
            valuedCount,
            unvaluedAssetIds,
            verifiedFamilyValueMinorUnits: verifiedFamily,
            includingEstimatesFamilyValueMinorUnits: includingEstimatesFamily,
            uncertaintyLowFamilyMinorUnits: uncertaintyLowFamily,
            uncertaintyHighFamilyMinorUnits: uncertaintyHighFamily,
            residualExcludedValueMinorUnits: residualExcluded,
            costBasisMinorUnits: totalCostBasis,
            equityMinorUnits: equityComplete ? equityTotal : null,
            equityUnavailableReason: equityComplete
                ? null
                : 'Equity is unavailable for at least one current asset (unvalued or missing linked-loan balance); no partial equity total is shown.',
            netIncomeMinorUnits: totalNetIncome,
            realizedGainMinorUnits: totalRealizedGain,
        },
        byKind: [...kindTotals.entries()]
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([kind, total]) => ({
                kind,
                assetCount: total.assetCount,
                valuedCount: total.valuedCount,
                verifiedFamilyValueMinorUnits: total.verified,
                includingEstimatesFamilyValueMinorUnits: total.includingEstimates,
                costBasisMinorUnits: total.costBasis,
            })),
        memberFamilyValueMinorUnits: Object.fromEntries(
            [...memberTotals.entries()].sort(([a], [b]) => (a < b ? -1 : 1))),
        warnings,
        limitations: LIMITATIONS,
    };
}
