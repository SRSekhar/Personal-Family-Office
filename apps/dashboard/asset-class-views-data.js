/**
 * Asset-class views (Mission 7): Mutual funds, Indian equities, Fixed
 * income & retirement, and Real estate.
 *
 * Pure data layer over the same validated investment ledger the
 * portfolio overview uses — no new data model, no second source of
 * truth. Positions come from `analyzeInvestmentPortfolio()`; the
 * instrument type decides the class. Market values come only from
 * recorded valuations: a holding without a valuation reports its
 * market value as unavailable, never an inferred price. Manual
 * holdings from the family-wealth record join the Real estate class
 * only when their free-text asset class names real estate explicitly;
 * anything else stays in the family-setup view, never guessed into a
 * class.
 */

export const ASSET_CLASSES = [
    {
        id: 'mutual-funds',
        label: 'Mutual funds',
        types: ['MutualFund'],
        intro: 'Recorded mutual-fund holdings from the investment ledger. Values use recorded valuations only; no NAV is fetched.',
    },
    {
        id: 'indian-equities',
        label: 'Indian equities',
        types: ['Equity', 'ETF'],
        intro: 'Recorded equity and ETF holdings from the investment ledger. Values use recorded valuations only; no market price is fetched.',
    },
    {
        id: 'fixed-income-retirement',
        label: 'Fixed income & retirement',
        types: ['Bond', 'FixedDeposit', 'PublicProvidentFund', 'NationalPensionSystem', 'EmployeesProvidentFund'],
        intro: 'Recorded bonds, fixed deposits, PPF, NPS and EPF holdings from the investment ledger. Interest is recorded income, not an assumed yield.',
    },
    {
        id: 'real-estate',
        label: 'Real estate',
        types: ['RealEstateInvestment'],
        intro: 'Recorded real-estate investment holdings, plus manually valued property from the family record. Manual values are shown with their valuation basis and source; an estimate is never presented as verified.',
    },
];

const CLASS_BY_TYPE = new Map();
for (const assetClass of ASSET_CLASSES) {
    for (const type of assetClass.types) CLASS_BY_TYPE.set(type, assetClass.id);
}

const REAL_ESTATE_MANUAL_CLASSES = new Set(['real estate', 'property', 'realestateinvestment']);

export function classIdForInstrumentType(type) {
    return CLASS_BY_TYPE.get(type) ?? null;
}

/** Groups analysed positions by asset class. Throws on bad input. */
export function groupPositionsByAssetClass(positions, instruments, valuations = []) {
    if (!Array.isArray(positions) || !Array.isArray(instruments) || !Array.isArray(valuations)) {
        throw new TypeError('Positions, instruments and valuations must be arrays.');
    }
    const instrumentMap = new Map(instruments.map((item) => [item.id, item]));
    const latestValuation = new Map();
    for (const valuation of valuations) {
        if (!valuation || typeof valuation.instrumentId !== 'string') continue;
        const previous = latestValuation.get(valuation.instrumentId);
        if (!previous || String(valuation.date ?? '') > String(previous.date ?? '')) {
            latestValuation.set(valuation.instrumentId, valuation);
        }
    }
    const grouped = new Map(ASSET_CLASSES.map((assetClass) => [assetClass.id, []]));
    const unclassified = [];
    for (const position of positions) {
        const instrument = instrumentMap.get(position.instrumentId);
        if (!instrument) throw new RangeError('Position references an unknown instrument: ' + position.instrumentName + '.');
        const classId = CLASS_BY_TYPE.get(instrument.type);
        const row = {
            kind: 'investment',
            instrumentId: position.instrumentId,
            instrumentName: position.instrumentName,
            instrumentType: instrument.type,
            accountId: position.accountId,
            accountName: position.accountName,
            currency: position.currency,
            quantity: position.quantity,
            costBasis: position.costBasis,
            marketValue: position.marketValue,
            unrealizedGain: position.unrealizedGain,
            realizedGain: position.realizedGain,
            dividendIncome: position.dividendIncome,
            interestIncome: position.interestIncome,
            latestValuationDate: latestValuation.get(position.instrumentId)?.date ?? null,
            // Wave N: carry the unapplied-corporate-action and
            // possible-dividend-double-count flags through grouping.
            // They were dropped here, so this view showed quantities
            // and totals with no warning line while every other
            // portfolio view named the unapplied action.
            unappliedCorporateActions: [...(position.unappliedCorporateActions ?? [])],
            possibleDividendDoubleCounts: [...(position.possibleDividendDoubleCounts ?? [])],
        };
        if (classId) grouped.get(classId).push(row);
        else unclassified.push(row);
    }
    return { grouped, unclassified };
}

/** Manual family-record holdings that belong in the Real estate class. */
export function realEstateManualHoldings(manualHoldings = []) {
    if (!Array.isArray(manualHoldings)) throw new TypeError('Manual holdings must be an array.');
    return manualHoldings
        .filter((holding) => holding && REAL_ESTATE_MANUAL_CLASSES.has(String(holding.assetClass ?? '').trim().toLowerCase()))
        .map((holding) => ({
            kind: 'manual',
            instrumentId: null,
            instrumentName: holding.description,
            instrumentType: 'Manual holding',
            accountId: holding.accountId ?? null,
            accountName: null,
            currency: 'INR',
            quantity: null,
            costBasis: null,
            marketValue: holding.valueMinorUnits / 100,
            unrealizedGain: null,
            realizedGain: null,
            dividendIncome: null,
            interestIncome: null,
            latestValuationDate: holding.asOf ?? null,
            valuationBasis: holding.valuationBasis,
            valuationSource: holding.valuationSource,
            memberId: holding.memberId,
            unappliedCorporateActions: [],
            possibleDividendDoubleCounts: [],
        }));
}

/** Totals per class, per currency. Missing valuations stay visible. */
export function summarizeAssetClassRows(rows) {
    const byCurrency = new Map();
    for (const row of rows) {
        const entry = byCurrency.get(row.currency) ?? {
            currency: row.currency, holdings: 0, costBasis: 0, marketValue: 0, marketValueKnown: true,
            realizedGain: 0, unrealizedGain: 0, unrealizedGainKnown: true, income: 0, missingValuation: 0,
        };
        entry.holdings += 1;
        entry.costBasis += row.costBasis ?? 0;
        entry.realizedGain += row.realizedGain ?? 0;
        entry.income += (row.dividendIncome ?? 0) + (row.interestIncome ?? 0);
        if (row.marketValue === null || row.marketValue === undefined) {
            entry.marketValueKnown = false;
            entry.missingValuation += 1;
        } else {
            entry.marketValue += row.marketValue;
        }
        if (row.unrealizedGain === null || row.unrealizedGain === undefined) entry.unrealizedGainKnown = false;
        else entry.unrealizedGain += row.unrealizedGain;
        byCurrency.set(row.currency, entry);
    }
    return [...byCurrency.values()].sort((a, b) => a.currency.localeCompare(b.currency));
}

export const ASSET_CLASS_SORTS = ['value-desc', 'value-asc', 'name-asc'];

export function filterAndSortAssetClassRows(rows, { query = '', sort = 'value-desc' } = {}) {
    if (!Array.isArray(rows)) throw new TypeError('Rows must be an array.');
    if (typeof query !== 'string') throw new TypeError('Search query must be a string.');
    if (!ASSET_CLASS_SORTS.includes(sort)) throw new RangeError('Unsupported asset-class sort: ' + sort + '.');
    const normalized = query.trim().toLowerCase();
    const filtered = rows.filter((row) => {
        if (!normalized) return true;
        return (row.instrumentName + ' ' + (row.accountName ?? '') + ' ' + row.instrumentType).toLowerCase().includes(normalized);
    });
    const withIndex = filtered.map((row, index) => ({ row, index }));
    withIndex.sort((a, b) => {
        if (sort === 'name-asc') {
            return a.row.instrumentName.localeCompare(b.row.instrumentName) || a.index - b.index;
        }
        const aValue = a.row.marketValue ?? -Infinity;
        const bValue = b.row.marketValue ?? -Infinity;
        if (aValue !== bValue) return sort === 'value-desc' ? bValue - aValue : aValue - bValue;
        return a.row.instrumentName.localeCompare(b.row.instrumentName) || a.index - b.index;
    });
    return withIndex.map(({ row }) => row);
}
