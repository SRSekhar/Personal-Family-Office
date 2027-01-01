import { preferredSectorLabel, sectorIdentity } from './analytics-runtime/PortfolioRiskSummary.js';
import {
    INSTRUMENT_ASSET_CLASSES, INSTRUMENT_CAP_BANDS, INSTRUMENT_FUND_CATEGORIES, INSTRUMENT_GEOGRAPHIES,
    canonicalSectorIdentity, resolveInstrumentClassification, summarizeClassificationCoverage,
    validateInstrumentClassifications
} from './instrument-classification.js';

const CURRENCIES = new Set(['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'JPY', 'AUD', 'CAD', 'CHF']);
const ACCOUNT_SCOPES = new Set(['portfolio', 'account']);
const GROUPINGS = new Set(['instrumentType', 'instrument', 'assetClass', 'sector', 'capBand', 'fundCategory', 'geography']);
export const CLASSIFICATION_GROUPINGS = ['assetClass', 'sector', 'capBand', 'fundCategory', 'geography'];
export const UNCLASSIFIED_KEY = 'unclassified';
const GROUPING_VALUES = {
    assetClass: INSTRUMENT_ASSET_CLASSES, capBand: INSTRUMENT_CAP_BANDS,
    fundCategory: INSTRUMENT_FUND_CATEGORIES, geography: INSTRUMENT_GEOGRAPHIES
};
const INSTRUMENT_TYPES = new Set(['Equity', 'MutualFund', 'ETF', 'Bond', 'FixedDeposit', 'PublicProvidentFund', 'NationalPensionSystem', 'EmployeesProvidentFund', 'Gold', 'Silver', 'RealEstateInvestment', 'Cryptocurrency', 'AlternativeInvestment', 'Other']);
const WEIGHT_TOLERANCE = 1e-8;
const VALUE_TOLERANCE = 1e-8;

function requireText(value, label) {
    if (typeof value !== 'string' || value.trim() === '') throw new TypeError(label + ' must be a non-empty string.');
    return value.trim();
}
function requireDate(value, label) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new TypeError(label + ' must use YYYY-MM-DD.');
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) throw new RangeError(label + ' must be a real calendar date.');
    return value;
}
function requireTimestamp(value, label) {
    if (typeof value !== 'string' || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) throw new TypeError(label + ' must be a canonical ISO-8601 timestamp.');
    return value;
}

/**
 * Sector target options from recorded classifications: one option per
 * case-folded sector identity (A01-C04-03) under a deterministic
 * display spelling, so 'Banking'/'banking' cannot be offered — or
 * targeted — as two sectors. The missing-sector marker is excluded;
 * callers add the explicit unclassified option themselves.
 */
export function sectorTargetOptions(classifications) {
    const labels = new Map();
    for (const item of classifications ?? []) {
        if (!item?.sector) continue;
        const identity = canonicalSectorIdentity(item.sector);
        if (identity === 'unclassified') continue;
        const label = item.sector.trim().replace(/\s+/gu, ' ');
        const prior = labels.get(identity);
        labels.set(identity, prior === undefined ? label : preferredSectorLabel(prior, label));
    }
    return [...labels.values()].sort();
}

/** Validate one immutable allocation-policy version. Targets must total 100%. */
export function validateInvestmentAllocationPolicy(policy, { accounts, instruments } = {}) {
    if (!policy || typeof policy !== 'object' || Array.isArray(policy)) throw new TypeError('An allocation policy is required.');
    if (!Array.isArray(accounts) || !Array.isArray(instruments)) throw new TypeError('Investment accounts and instruments are required for policy validation.');
    const id = requireText(policy.id, 'Allocation policy ID');
    const policySetId = requireText(policy.policySetId, 'Allocation policy set ID');
    const name = requireText(policy.name, 'Allocation policy name');
    if (!Number.isSafeInteger(policy.version) || policy.version < 1) throw new RangeError('Allocation policy version must be a positive integer.');
    if (!CURRENCIES.has(policy.currency)) throw new RangeError('Allocation policy currency is unsupported.');
    if (!ACCOUNT_SCOPES.has(policy.scope)) throw new RangeError('Allocation policy scope must be portfolio or account.');
    const accountId = policy.accountId === undefined ? undefined : requireText(policy.accountId, 'Allocation policy account ID');
    if ((policy.scope === 'account') !== Boolean(accountId)) throw new RangeError('Account-scoped policies require exactly one account ID; portfolio policies must not specify one.');
    if (accountId) {
        const account = accounts.find((item) => item.id === accountId);
        if (!account || account.currency !== policy.currency) throw new RangeError('Allocation policy account must exist and use the policy currency.');
    }
    if (!GROUPINGS.has(policy.groupBy)) throw new RangeError('Allocation policy grouping must be instrumentType, instrument, assetClass, sector, capBand, fundCategory or geography.');
    const effectiveFrom = requireDate(policy.effectiveFrom, 'Allocation policy effective date');
    const recordedAt = requireTimestamp(policy.recordedAt, 'Allocation policy recorded-at timestamp');
    if (!Array.isArray(policy.targets) || policy.targets.length === 0) throw new RangeError('Allocation policy must contain at least one target.');
    const seen = new Set();
    const targets = policy.targets.map((target) => {
        if (!target || typeof target !== 'object' || Array.isArray(target)) throw new TypeError('Each allocation target must be an object.');
        // Sector target keys are recorded sector labels in immutable
        // policy history: preserve them exactly (WP30-02) and match
        // canonically at analysis time. Other groupings name enum or
        // instrument keys and keep the existing trimmed form.
        const key = policy.groupBy === 'sector'
            ? (typeof target.key === 'string' && target.key.trim() !== ''
                ? target.key
                : (() => { throw new TypeError('Allocation target key must be a non-empty string.'); })())
            : requireText(target.key, 'Allocation target key');
        // Sector uniqueness is canonical (review fix): 'Banking' and
        // ' Banking ' are one sector and must not both be targeted,
        // even though the recorded key itself is preserved exactly.
        const seenKey = policy.groupBy === 'sector' ? canonicalSectorIdentity(key) : key;
        if (seen.has(seenKey)) throw new RangeError('Allocation target keys must be unique within a policy.');
        seen.add(seenKey);
        if (!Number.isFinite(target.weightPercent) || target.weightPercent < 0 || target.weightPercent > 100) throw new RangeError('Allocation target weights must be finite percentages from 0 to 100.');
        if (policy.groupBy === 'instrumentType') {
            if (!INSTRUMENT_TYPES.has(key)) throw new RangeError('Allocation target contains an unsupported instrument type: ' + key);
        } else if (CLASSIFICATION_GROUPINGS.includes(policy.groupBy)) {
            // Classification targets name a dimension value, or the
            // explicit unclassified bucket; sector is free text as
            // recorded in the classification master.
            const allowed = GROUPING_VALUES[policy.groupBy];
            if (key !== UNCLASSIFIED_KEY && allowed && !allowed.includes(key)) {
                throw new RangeError('Allocation target contains an unsupported ' + policy.groupBy + ' value: ' + key);
            }
            const keyLength = policy.groupBy === 'sector'
                ? key.trim().replace(/\s+/gu, ' ').length : key.length;
            if (keyLength > 100) throw new RangeError('Allocation target keys must be at most 100 characters.');
            // Raw recorded label is also bounded (review fix): preserving
            // history does not require unbounded whitespace padding.
            if (policy.groupBy === 'sector' && key.length > 256) {
                throw new RangeError('Sector target keys must be at most 256 characters as recorded.');
            }
        } else {
            const instrument = instruments.find((item) => item.id === key);
            if (!instrument || instrument.currency !== policy.currency) throw new RangeError('Instrument allocation targets must reference an existing instrument in the policy currency.');
        }
        return { key, weightPercent: target.weightPercent };
    });
    const totalWeight = targets.reduce((sum, target) => sum + target.weightPercent, 0);
    if (Math.abs(totalWeight - 100) > WEIGHT_TOLERANCE) throw new RangeError('Allocation target weights must total 100%; received ' + totalWeight + '%.');
    return { id, policySetId, version: policy.version, name, currency: policy.currency, scope: policy.scope,
        ...(accountId ? { accountId } : {}), groupBy: policy.groupBy, effectiveFrom, recordedAt, targets };
}

/** Validate append-only policy history: IDs and policy-set versions are unique. */
export function validateInvestmentAllocationPolicies(policies, context) {
    if (!Array.isArray(policies)) throw new TypeError('Investment allocation policies must be an array.');
    const ids = new Set(), versions = new Set(), policySetDimensions = new Map();
    const validated = policies.map((policy) => {
        const value = validateInvestmentAllocationPolicy(policy, context);
        if (ids.has(value.id)) throw new RangeError('Allocation policy IDs must be unique.');
        const versionKey = value.policySetId + ':' + value.version;
        if (versions.has(versionKey)) throw new RangeError('Each allocation policy set version must be unique.');
        const dimensions = JSON.stringify([value.currency, value.scope, value.accountId ?? null, value.groupBy]);
        const existingDimensions = policySetDimensions.get(value.policySetId);
        if (existingDimensions !== undefined && existingDimensions !== dimensions) {
            throw new RangeError('Versions in one allocation policy set must retain currency, scope, account and grouping.');
        }
        policySetDimensions.set(value.policySetId, dimensions);
        ids.add(value.id); versions.add(versionKey);
        return value;
    });
    return validated.sort((a, b) => a.policySetId.localeCompare(b.policySetId) || a.version - b.version);
}

/** Compare a policy with valued FIFO positions; missing valuation suppresses partial results. */
export function analyzeInvestmentAllocation({ positions, instruments, accounts, policy, asOfDate, recordedAtCutoff = asOfDate, classifications = [] }) {
    if (!Array.isArray(positions) || !Array.isArray(instruments) || !Array.isArray(accounts)) throw new TypeError('Positions, instruments and accounts must be arrays.');
    if (!(asOfDate instanceof Date) || !Number.isFinite(asOfDate.getTime()) || !(recordedAtCutoff instanceof Date) || !Number.isFinite(recordedAtCutoff.getTime())) {
        throw new RangeError('Allocation analysis requires valid effective and recorded-at cutoffs.');
    }
    const validated = validateInvestmentAllocationPolicy(policy, { accounts, instruments });
    if (Date.parse(validated.effectiveFrom + 'T00:00:00.000Z') > asOfDate.getTime()
        || Date.parse(validated.recordedAt) > recordedAtCutoff.getTime()) {
        throw new RangeError('The allocation policy was not both effective and known at the requested cutoffs.');
    }
    const instrumentMap = new Map(instruments.map((item) => [item.id, item]));
    const accountMap = new Map(accounts.map((item) => [item.id, item]));
    const selected = positions.filter((position) => validated.scope === 'portfolio'
        ? position.currency === validated.currency
        : position.accountId === validated.accountId);
    const included = [];
    const unvalued = [];
    const seenPositions = new Set();
    for (const position of selected) {
        const positionKey = position.accountId + '|' + position.instrumentId;
        if (seenPositions.has(positionKey)) {
            throw new RangeError('Duplicate position for account ' + position.accountId + ' and instrument '
                + position.instrumentId + '; refusing to double-count it in allocation.');
        }
        seenPositions.add(positionKey);
        const instrument = instrumentMap.get(position.instrumentId);
        const account = accountMap.get(position.accountId);
        if (!instrument || position.currency !== instrument.currency) throw new RangeError('A position references an unknown or wrong-currency instrument.');
        if (!account || account.currency !== instrument.currency) throw new RangeError('A position references an unknown account or an account with a different currency.');
        if (!Number.isFinite(position.quantity) || position.quantity < 0) throw new RangeError('Position quantity must be non-negative and finite.');
        if (position.quantity <= VALUE_TOLERANCE) continue;
        if (position.marketValue === null || position.marketValue === undefined) {
            unvalued.push({ accountId: position.accountId, instrumentId: position.instrumentId,
                instrumentName: instrument.name ?? null, instrumentType: instrument.type,
                quantity: position.quantity });
            continue;
        }
        if (!Number.isFinite(position.marketValue) || position.marketValue < 0) throw new RangeError('Position market value must be non-negative and finite.');
        included.push({ position, instrument });
    }
    if (unvalued.length > 0) return {
        status: 'unavailable', currency: validated.currency,
        reason: 'At least one open position has no eligible valuation; partial allocation is suppressed.',
        exceptions: unvalued.map((item) => 'Unvalued open position: ' + (item.instrumentName ?? item.instrumentId)
            + ' (' + item.instrumentId + ') in account ' + item.accountId + ' has no eligible valuation.'),
        unvaluedHoldings: unvalued, rows: []
    };
    const totalValue = included.reduce((sum, item) => sum + item.position.marketValue, 0);
    if (!Number.isFinite(totalValue)) throw new RangeError('Portfolio market value exceeds the supported numeric range.');
    if (totalValue <= VALUE_TOLERANCE) return {
        status: 'empty', currency: validated.currency, totalValue: 0, rows: [],
        message: 'No positively valued open positions are available for this policy scope.'
    };
    const validatedClassifications = validateInstrumentClassifications(classifications, { instruments });
    const asOfDay = asOfDate.toISOString().slice(0, 10);
    // Bitemporal discipline: a classification recorded after the
    // recorded-at cutoff must not leak into a historical analysis.
    const recordedAtCutoffIso = recordedAtCutoff.toISOString();
    // Preserve immutable historical targets exactly as recorded; each
    // canonical sector appears at most once (validated above).
    const identity = validated.groupBy === 'sector' ? sectorIdentity : (key) => key;
    const targetMap = new Map();
    const targetLabels = new Map();
    for (const target of validated.targets) {
        const id = identity(target.key);
        targetMap.set(id, (targetMap.get(id) ?? 0) + target.weightPercent);
        // Display label only; the recorded target key is unchanged.
        const label = validated.groupBy === 'sector'
            ? target.key.trim().replace(/\s+/gu, ' ') : target.key;
        targetLabels.set(id, targetLabels.has(id)
            ? (validated.groupBy === 'sector' ? preferredSectorLabel(targetLabels.get(id), label) : targetLabels.get(id))
            : label);
    }
    const buckets = new Map();
    for (const { position, instrument } of included) {
        const resolved = resolveInstrumentClassification(validatedClassifications, instrument.id, asOfDay,
            { recordedAtCutoff: recordedAtCutoffIso });
        let key;
        if (validated.groupBy === 'instrumentType') key = instrument.type;
        else if (validated.groupBy === 'instrument') key = instrument.id;
        else {
            // Classification grouping: missing dimension value goes to
            // the explicit unclassified bucket, never inferred from
            // instrument type/name and never redistributed.
            key = resolved[validated.groupBy]?.value ?? UNCLASSIFIED_KEY;
        }
        const id = identity(key);
        // Bucket key is a display label derived from the recorded
        // sector spelling; the classification record itself and the
        // drill-down below keep the exact recorded label.
        const displayKey = validated.groupBy === 'sector'
            ? key.trim().replace(/\s+/gu, ' ') : key;
        const bucket = buckets.get(id) ?? { key: displayKey, actualValue: 0, holdings: [] };
        bucket.key = validated.groupBy === 'sector'
            ? preferredSectorLabel(bucket.key, displayKey)
            : (key < bucket.key ? key : bucket.key);
        bucket.actualValue += position.marketValue;
        bucket.holdings.push({
            accountId: position.accountId, instrumentId: instrument.id,
            instrumentName: instrument.name ?? null, instrumentType: instrument.type,
            quantity: position.quantity, marketValue: position.marketValue,
            weightPercent: position.marketValue / totalValue * 100,
            classification: Object.fromEntries(['assetClass', 'sector', 'capBand', 'fundCategory', 'geography']
                .map((dimension) => [dimension, resolved[dimension] ?? null])),
            missingClassificationDimensions: [...resolved.missingDimensions]
        });
        buckets.set(id, bucket);
    }
    for (const bucket of buckets.values()) {
        bucket.holdings.sort((a, b) => b.marketValue - a.marketValue
            || a.accountId.localeCompare(b.accountId) || a.instrumentId.localeCompare(b.instrumentId));
    }
    const keys = [...new Set([...buckets.keys(), ...targetMap.keys()])].sort((a, b) => a.localeCompare(b));
    const rows = keys.map((key) => {
        const actualValue = buckets.get(key)?.actualValue ?? 0;
        const actualWeightPercent = actualValue / totalValue * 100;
        const targetWeightPercent = targetMap.get(key) ?? 0;
        const targetValue = totalValue * targetWeightPercent / 100;
        const label = key === UNCLASSIFIED_KEY ? key : targetLabels.get(key) ?? buckets.get(key)?.key ?? key;
        return { key: label, actualValue, actualWeightPercent, targetWeightPercent,
            driftPercentagePoints: actualWeightPercent - targetWeightPercent, driftValue: actualValue - targetValue,
            holdings: buckets.get(key)?.holdings ?? [] };
    });
    const hhi = rows.reduce((sum, row) => sum + (row.actualWeightPercent / 100) ** 2, 0);
    return { status: 'available', policyId: validated.id, policySetId: validated.policySetId, policyVersion: validated.version,
        currency: validated.currency, scope: validated.scope, ...(validated.accountId ? { accountId: validated.accountId } : {}),
        groupBy: validated.groupBy, asOfDate: asOfDate.toISOString(), recordedAtCutoff: recordedAtCutoff.toISOString(),
        totalValue, hhi, effectiveCategoryCount: hhi > 0 ? 1 / hhi : null,
        largestCategorySharePercent: Math.max(...rows.map((row) => row.actualWeightPercent)), rows,
        reconciliation: (() => {
            const rowsActualValue = rows.reduce((sum, row) => sum + row.actualValue, 0);
            const holdingsActualValue = rows.reduce((sum, row) => sum
                + row.holdings.reduce((inner, holding) => inner + holding.marketValue, 0), 0);
            const actualWeightPercentTotal = rows.reduce((sum, row) => sum + row.actualWeightPercent, 0);
            const targetWeightPercentTotal = rows.reduce((sum, row) => sum + row.targetWeightPercent, 0);
            const tolerance = Math.max(1e-6, totalValue * 1e-9);
            return {
                totalValue, rowsActualValue, holdingsActualValue,
                difference: rowsActualValue - totalValue,
                holdingsDifference: holdingsActualValue - totalValue,
                actualWeightPercentTotal, targetWeightPercentTotal,
                identityHolds: Math.abs(rowsActualValue - totalValue) <= tolerance
                    && Math.abs(holdingsActualValue - totalValue) <= tolerance
                    && Math.abs(actualWeightPercentTotal - 100) <= 1e-6
                    && Math.abs(targetWeightPercentTotal - 100) <= 1e-6,
                exceptions: [
                    ...(rows.some((row) => row.key === UNCLASSIFIED_KEY && row.actualValue > 0)
                        ? ['Unclassified value is its own bucket; it is never inferred or redistributed.'] : []),
                    'Cash, liabilities and manual/illiquid assets are outside this holdings allocation; see family net-worth reconciliation.'
                ]
            };
        })(),
        classificationCoverage: summarizeClassificationCoverage(
            included.map(({ position }) => ({ instrumentId: position.instrumentId,
                valueMinorUnits: Math.round(position.marketValue * 100) })),
            validatedClassifications, asOfDay, { recordedAtCutoff: recordedAtCutoffIso }) };
}

/** Select the policy version known at the recorded-at cutoff and effective on the requested date. */
export function selectInvestmentAllocationPolicy(policies, { asOfDate, recordedAtCutoff, scope, currency, accountId } = {}, context) {
    if (!(asOfDate instanceof Date) || !Number.isFinite(asOfDate.getTime())
        || !(recordedAtCutoff instanceof Date) || !Number.isFinite(recordedAtCutoff.getTime())) {
        throw new RangeError('Policy selection requires valid effective and recorded-at cutoffs.');
    }
    const validated = validateInvestmentAllocationPolicies(policies, context);
    const eligible = validated.filter((policy) => policy.currency === currency && policy.scope === scope
        && (scope !== 'account' || policy.accountId === accountId)
        && Date.parse(policy.effectiveFrom + 'T00:00:00.000Z') <= asOfDate.getTime()
        && Date.parse(policy.recordedAt) <= recordedAtCutoff.getTime());
    eligible.sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom)
        || Date.parse(b.recordedAt) - Date.parse(a.recordedAt) || b.version - a.version);
    return eligible[0] ?? null;
}


/** Validate the persisted allocation-policy collection against ledger references. */
export function validateInvestmentAllocationCollections(payload) {
    if (!payload || !Array.isArray(payload.investmentAllocationPolicies)) throw new TypeError('Investment allocation policies must be an array.');
    return { investmentAllocationPolicies: validateInvestmentAllocationPolicies(payload.investmentAllocationPolicies, {
        accounts: payload.investmentAccounts, instruments: payload.investmentInstruments
    }) };
}
