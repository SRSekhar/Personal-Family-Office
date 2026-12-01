/**
 * Canonical investment taxonomy (Mission 7, portfolio management).
 *
 * Two levels, never inferred from a name, symbol or description:
 *
 * - Asset class — the fine grain a holding is reported under. Every
 *   holding that enters a portfolio snapshot must carry one, either
 *   from the instrument type (when the type determines the class) or
 *   from an explicit caller-supplied class (when it does not).
 * - Investment category — the coarse grain for allocation reporting.
 *   The mapping from asset class to category is total and fixed: every
 *   asset class maps to exactly one category, so a category allocation
 *   is a regrouping of the asset-class allocation and the two totals
 *   always reconcile.
 *
 * Ambiguity fails closed:
 *
 * - A mutual fund is never assumed to be an equity, debt or hybrid
 *   fund: `assetClassForInvestmentType` requires the caller to state
 *   which one. An ETF is likewise never assumed to be an equity, debt
 *   or gold ETF.
 * - `normalizeManualAssetClass` accepts only unambiguous legacy
 *   strings. A legacy `'mutual-fund'` or `'etf'` class is rejected
 *   with a message naming the specific classes, because silently
 *   mapping it to one of them would invent a fact about the holding.
 * - A category is never derived from an instrument id, name or type
 *   without going through the asset class first.
 */

import { InvestmentType } from '../investments/InvestmentType.js';

/** Fine-grained asset class. Every value is a canonical string. */
export type AssetClass =
    | 'listed-equity'
    | 'equity-mutual-fund'
    | 'debt-mutual-fund'
    | 'hybrid-mutual-fund'
    | 'equity-etf'
    | 'debt-etf'
    | 'gold-etf'
    | 'bond'
    | 'fixed-deposit'
    | 'ppf'
    | 'nps'
    | 'epf'
    | 'real-estate'
    | 'gold'
    | 'silver'
    | 'cryptocurrency'
    | 'cash'
    | 'other';

export const ASSET_CLASSES: readonly AssetClass[] = [
    'listed-equity',
    'equity-mutual-fund',
    'debt-mutual-fund',
    'hybrid-mutual-fund',
    'equity-etf',
    'debt-etf',
    'gold-etf',
    'bond',
    'fixed-deposit',
    'ppf',
    'nps',
    'epf',
    'real-estate',
    'gold',
    'silver',
    'cryptocurrency',
    'cash',
    'other',
];

export const ASSET_CLASS_LABELS: Readonly<Record<AssetClass, string>> = {
    'listed-equity': 'Listed equity',
    'equity-mutual-fund': 'Equity mutual fund',
    'debt-mutual-fund': 'Debt mutual fund',
    'hybrid-mutual-fund': 'Hybrid mutual fund',
    'equity-etf': 'Equity ETF',
    'debt-etf': 'Debt ETF',
    'gold-etf': 'Gold ETF',
    bond: 'Bond',
    'fixed-deposit': 'Fixed deposit',
    ppf: 'Public Provident Fund (PPF)',
    nps: 'National Pension System (NPS)',
    epf: 'Employees’ Provident Fund (EPF)',
    'real-estate': 'Real estate',
    gold: 'Gold',
    silver: 'Silver',
    cryptocurrency: 'Cryptocurrency',
    cash: 'Cash',
    other: 'Other',
};

/** Coarse investment category used for allocation reporting. */
export type InvestmentCategory =
    'equity' | 'debt' | 'hybrid' | 'gold-and-precious-metals' | 'real-estate' | 'cash' | 'other';

export const INVESTMENT_CATEGORIES: readonly InvestmentCategory[] = [
    'equity',
    'debt',
    'hybrid',
    'gold-and-precious-metals',
    'real-estate',
    'cash',
    'other',
];

export const INVESTMENT_CATEGORY_LABELS: Readonly<Record<InvestmentCategory, string>> = {
    equity: 'Equity',
    debt: 'Debt',
    hybrid: 'Hybrid',
    'gold-and-precious-metals': 'Gold and precious metals',
    'real-estate': 'Real estate',
    cash: 'Cash',
    other: 'Other',
};

/**
 * Total mapping from asset class to investment category. Every asset
 * class appears exactly once, so a category allocation is always a
 * regrouping of the asset-class allocation.
 */
export const ASSET_CLASS_CATEGORIES: Readonly<Record<AssetClass, InvestmentCategory>> = {
    'listed-equity': 'equity',
    'equity-mutual-fund': 'equity',
    'debt-mutual-fund': 'debt',
    'hybrid-mutual-fund': 'hybrid',
    'equity-etf': 'equity',
    'debt-etf': 'debt',
    'gold-etf': 'gold-and-precious-metals',
    bond: 'debt',
    'fixed-deposit': 'debt',
    ppf: 'debt',
    nps: 'debt',
    epf: 'debt',
    'real-estate': 'real-estate',
    gold: 'gold-and-precious-metals',
    silver: 'gold-and-precious-metals',
    cryptocurrency: 'other',
    cash: 'cash',
    other: 'other',
};

export function isAssetClass(value: unknown): value is AssetClass {
    return typeof value === 'string' && (ASSET_CLASSES as readonly string[]).includes(value);
}

export function isInvestmentCategory(value: unknown): value is InvestmentCategory {
    return (
        typeof value === 'string' && (INVESTMENT_CATEGORIES as readonly string[]).includes(value)
    );
}

/** Parses a canonical asset class; anything else is rejected, never defaulted. */
export function parseAssetClass(value: unknown, label = 'Asset class'): AssetClass {
    if (!isAssetClass(value)) {
        throw new RangeError(
            `${label} must be one of ${ASSET_CLASSES.join(', ')}; the class is never inferred or defaulted.`,
        );
    }
    return value;
}

/** The category for an asset class. The mapping is total, so this never returns null. */
export function categoryForAssetClass(assetClass: AssetClass): InvestmentCategory {
    return ASSET_CLASS_CATEGORIES[assetClass];
}

/** Investment types whose asset class is determined by the type alone. */
const TYPE_ASSET_CLASSES: Readonly<Partial<Record<InvestmentType, AssetClass>>> = {
    [InvestmentType.Equity]: 'listed-equity',
    [InvestmentType.Bond]: 'bond',
    [InvestmentType.FixedDeposit]: 'fixed-deposit',
    [InvestmentType.PublicProvidentFund]: 'ppf',
    [InvestmentType.NationalPensionSystem]: 'nps',
    [InvestmentType.EmployeesProvidentFund]: 'epf',
    [InvestmentType.Gold]: 'gold',
    [InvestmentType.Silver]: 'silver',
    [InvestmentType.RealEstateInvestment]: 'real-estate',
    [InvestmentType.Cryptocurrency]: 'cryptocurrency',
    [InvestmentType.AlternativeInvestment]: 'other',
    [InvestmentType.Other]: 'other',
};

/** Asset classes a mutual-fund instrument may be explicitly classified as. */
export const MUTUAL_FUND_ASSET_CLASSES: readonly AssetClass[] = [
    'equity-mutual-fund',
    'debt-mutual-fund',
    'hybrid-mutual-fund',
];

/** Asset classes an ETF instrument may be explicitly classified as. */
export const ETF_ASSET_CLASSES: readonly AssetClass[] = ['equity-etf', 'debt-etf', 'gold-etf'];

/**
 * Resolves the asset class for an instrument.
 *
 * For most types the type determines the class. For a mutual fund the
 * caller must state one of the mutual-fund classes, and for an ETF one
 * of the ETF classes; a supplied explicit class for any other type must
 * agree with the type-determined class. Nothing is ever guessed from
 * the instrument name or symbol.
 */
export function assetClassForInvestmentType(
    type: InvestmentType,
    explicitClass?: AssetClass,
): AssetClass {
    if (!Object.values(InvestmentType).includes(type)) {
        throw new RangeError('Investment instrument type is not supported.');
    }
    if (explicitClass !== undefined) {
        parseAssetClass(explicitClass, 'Explicit asset class');
    }
    if (type === InvestmentType.MutualFund) {
        if (explicitClass === undefined) {
            throw new RangeError(
                'A mutual-fund instrument requires an explicit asset class (equity-mutual-fund, debt-mutual-fund or hybrid-mutual-fund); the fund type is never assumed.',
            );
        }
        if (!(MUTUAL_FUND_ASSET_CLASSES as readonly string[]).includes(explicitClass)) {
            throw new RangeError(
                `A mutual-fund instrument cannot be classified as '${explicitClass}'; use one of ${MUTUAL_FUND_ASSET_CLASSES.join(', ')}.`,
            );
        }
        return explicitClass;
    }
    if (type === InvestmentType.ETF) {
        if (explicitClass === undefined) {
            throw new RangeError(
                'An ETF instrument requires an explicit asset class (equity-etf, debt-etf or gold-etf); the ETF type is never assumed.',
            );
        }
        if (!(ETF_ASSET_CLASSES as readonly string[]).includes(explicitClass)) {
            throw new RangeError(
                `An ETF instrument cannot be classified as '${explicitClass}'; use one of ${ETF_ASSET_CLASSES.join(', ')}.`,
            );
        }
        return explicitClass;
    }
    const determined = TYPE_ASSET_CLASSES[type];
    if (determined === undefined) {
        throw new RangeError(`Investment instrument type '${type}' has no asset-class mapping.`);
    }
    if (explicitClass !== undefined && explicitClass !== determined) {
        throw new RangeError(
            `Explicit asset class '${explicitClass}' disagrees with the class '${determined}' determined by instrument type '${type}'.`,
        );
    }
    return determined;
}

/**
 * Normalizes a legacy free-text manual-holding asset class to the
 * canonical taxonomy. Only unambiguous legacy strings are accepted:
 * 'mutual-fund' and 'etf' are rejected because they do not say which
 * kind of fund or ETF the holding is, and inventing one would be a
 * financial assumption. Callers holding such a value must reclassify
 * the holding explicitly.
 */
export function normalizeManualAssetClass(value: unknown): AssetClass {
    if (typeof value !== 'string' || value.trim() === '') {
        throw new RangeError('Manual asset holding asset class cannot be empty.');
    }
    const normalized = value.trim();
    if (isAssetClass(normalized)) {
        return normalized;
    }
    const legacy: Readonly<Record<string, AssetClass>> = {
        equity: 'listed-equity',
        'real-estate': 'real-estate',
        ppf: 'ppf',
        nps: 'nps',
        'fixed-deposit': 'fixed-deposit',
        cash: 'cash',
        other: 'other',
    };
    const mapped = legacy[normalized];
    if (mapped !== undefined) {
        return mapped;
    }
    if (normalized === 'mutual-fund') {
        throw new RangeError(
            "Manual asset class 'mutual-fund' is ambiguous: reclassify the holding explicitly as 'equity-mutual-fund', 'debt-mutual-fund' or 'hybrid-mutual-fund'.",
        );
    }
    if (normalized === 'etf') {
        throw new RangeError(
            "Manual asset class 'etf' is ambiguous: reclassify the holding explicitly as 'equity-etf', 'debt-etf' or 'gold-etf'.",
        );
    }
    throw new RangeError(
        `Manual asset class '${normalized}' is not a canonical asset class (${ASSET_CLASSES.join(', ')}) and has no unambiguous legacy mapping.`,
    );
}
