import {
    resolveInstrumentClassification, summarizeClassificationCoverage, validateInstrumentClassifications
} from './instrument-classification.js';

const CURRENCIES = new Set(['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'JPY', 'AUD', 'CAD', 'CHF']);
const SCOPES = new Set(['portfolio', 'account']);
const GROUPINGS = new Set(['instrumentType', 'instrument']);
const COMPARATORS = new Set(['>', '>=']);
const INSTRUMENT_TYPES = new Set(['Equity', 'MutualFund', 'ETF', 'Bond', 'FixedDeposit', 'PublicProvidentFund', 'NationalPensionSystem', 'EmployeesProvidentFund', 'Gold', 'Silver', 'RealEstateInvestment', 'Cryptocurrency', 'AlternativeInvestment', 'Other']);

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
    if (typeof value !== 'string' || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) {
        throw new TypeError(label + ' must be a canonical ISO-8601 timestamp.');
    }
    return value;
}

/**
 * Validate one immutable, user-authored concentration policy version.
 * Each rule limits the percentage of the selected currency/scope held in one allocation group.
 * The application supplies no thresholds: every rule and comparison operator is explicit.
 */
export function validateInvestmentConcentrationPolicy(policy, { accounts, instruments } = {}) {
    if (!policy || typeof policy !== 'object' || Array.isArray(policy)) throw new TypeError('A concentration policy is required.');
    if (!Array.isArray(accounts) || !Array.isArray(instruments)) throw new TypeError('Investment accounts and instruments are required for policy validation.');
    const id = requireText(policy.id, 'Concentration policy ID');
    const policySetId = requireText(policy.policySetId, 'Concentration policy set ID');
    const name = requireText(policy.name, 'Concentration policy name');
    if (!Number.isSafeInteger(policy.version) || policy.version < 1) throw new RangeError('Concentration policy version must be a positive integer.');
    if (!CURRENCIES.has(policy.currency)) throw new RangeError('Concentration policy currency is unsupported.');
    if (!SCOPES.has(policy.scope)) throw new RangeError('Concentration policy scope must be portfolio or account.');
    const accountId = policy.accountId === undefined ? undefined : requireText(policy.accountId, 'Concentration policy account ID');
    if ((policy.scope === 'account') !== Boolean(accountId)) throw new RangeError('Account-scoped concentration policies require exactly one account ID; portfolio policies must not specify one.');
    if (accountId) {
        const account = accounts.find((item) => item.id === accountId);
        if (!account || account.currency !== policy.currency) throw new RangeError('Concentration policy account must exist and use the policy currency.');
    }
    if (!GROUPINGS.has(policy.groupBy)) throw new RangeError('Concentration policy grouping must be instrumentType or instrument.');
    const effectiveFrom = requireDate(policy.effectiveFrom, 'Concentration policy effective date');
    const recordedAt = requireTimestamp(policy.recordedAt, 'Concentration policy recorded-at timestamp');
    if (!Array.isArray(policy.rules) || policy.rules.length === 0) throw new RangeError('Concentration policy must contain at least one user-defined limit.');
    const seen = new Set();
    const rules = policy.rules.map((rule) => {
        if (!rule || typeof rule !== 'object' || Array.isArray(rule)) throw new TypeError('Each concentration limit must be an object.');
        const key = requireText(rule.key, 'Concentration limit group key');
        if (seen.has(key)) throw new RangeError('Concentration limit group keys must be unique within a policy.');
        seen.add(key);
        if (!Number.isFinite(rule.maxWeightPercent) || rule.maxWeightPercent < 0 || rule.maxWeightPercent > 100) {
            throw new RangeError('User-defined maximum concentration must be a finite percentage from 0 to 100.');
        }
        if (!COMPARATORS.has(rule.operator)) throw new RangeError('Concentration limit operator must be > or >= and must be selected explicitly.');
        if (policy.groupBy === 'instrumentType') {
            if (!INSTRUMENT_TYPES.has(key)) throw new RangeError('Concentration limit contains an unsupported instrument type: ' + key);
        } else {
            const instrument = instruments.find((item) => item.id === key);
            if (!instrument || instrument.currency !== policy.currency) {
                throw new RangeError('Instrument concentration limits must reference an existing instrument in the policy currency.');
            }
        }
        return { key, maxWeightPercent: rule.maxWeightPercent, operator: rule.operator };
    });
    return { id, policySetId, version: policy.version, name, currency: policy.currency, scope: policy.scope,
        ...(accountId ? { accountId } : {}), groupBy: policy.groupBy, effectiveFrom, recordedAt, rules };
}

/** Validate append-only policy history and stable dimensions within each policy set. */
export function validateInvestmentConcentrationPolicies(policies, context) {
    if (!Array.isArray(policies)) throw new TypeError('Investment concentration policies must be an array.');
    const ids = new Set(), versions = new Set(), dimensionsBySet = new Map();
    const validated = policies.map((policy) => {
        const value = validateInvestmentConcentrationPolicy(policy, context);
        if (ids.has(value.id)) throw new RangeError('Concentration policy IDs must be unique.');
        const versionKey = value.policySetId + ':' + value.version;
        if (versions.has(versionKey)) throw new RangeError('Each concentration policy set version must be unique.');
        const dimensions = JSON.stringify([value.currency, value.scope, value.accountId ?? null, value.groupBy]);
        const existing = dimensionsBySet.get(value.policySetId);
        if (existing !== undefined && existing !== dimensions) {
            throw new RangeError('Versions in one concentration policy set must retain currency, scope, account and grouping.');
        }
        ids.add(value.id);
        versions.add(versionKey);
        dimensionsBySet.set(value.policySetId, dimensions);
        return value;
    });
    return validated.sort((a, b) => a.policySetId.localeCompare(b.policySetId) || a.version - b.version);
}

/** Select the immutable policy version effective and known at the requested cutoffs. */
export function selectInvestmentConcentrationPolicy(policies, { asOfDate, recordedAtCutoff, scope, currency, accountId } = {}, context) {
    if (!(asOfDate instanceof Date) || !Number.isFinite(asOfDate.getTime())
        || !(recordedAtCutoff instanceof Date) || !Number.isFinite(recordedAtCutoff.getTime())) {
        throw new RangeError('Concentration policy selection requires valid effective and recorded-at cutoffs.');
    }
    const validated = validateInvestmentConcentrationPolicies(policies, context);
    const eligible = validated.filter((policy) => policy.currency === currency && policy.scope === scope
        && (scope !== 'account' || policy.accountId === accountId)
        && Date.parse(policy.effectiveFrom + 'T00:00:00.000Z') <= asOfDate.getTime()
        && Date.parse(policy.recordedAt) <= recordedAtCutoff.getTime());
    eligible.sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom)
        || Date.parse(b.recordedAt) - Date.parse(a.recordedAt) || b.version - a.version);
    return eligible[0] ?? null;
}

/** Build a complete concentration allocation directly from FIFO positions, without requiring an allocation-target policy. */
export function analyzeInvestmentConcentrationPositions({ positions, instruments, accounts, policy, asOfDate, recordedAtCutoff = asOfDate, classifications = [] }) {
    if (!Array.isArray(positions) || !Array.isArray(instruments) || !Array.isArray(accounts)) {
        throw new TypeError('Positions, instruments and accounts must be arrays.');
    }
    if (!(asOfDate instanceof Date) || !Number.isFinite(asOfDate.getTime())
        || !(recordedAtCutoff instanceof Date) || !Number.isFinite(recordedAtCutoff.getTime())) {
        throw new RangeError('Concentration analysis requires valid effective and recorded-at cutoffs.');
    }
    const validated = validateInvestmentConcentrationPolicy(policy, { accounts, instruments });
    if (Date.parse(validated.effectiveFrom + 'T00:00:00.000Z') > asOfDate.getTime()
        || Date.parse(validated.recordedAt) > recordedAtCutoff.getTime()) {
        throw new RangeError('The concentration policy was not both effective and known at the requested cutoffs.');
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
                + position.instrumentId + '; refusing to double-count it in concentration.');
        }
        seenPositions.add(positionKey);
        const instrument = instrumentMap.get(position.instrumentId);
        const account = accountMap.get(position.accountId);
        if (!instrument || position.currency !== instrument.currency) throw new RangeError('A position references an unknown or wrong-currency instrument.');
        if (!account || account.currency !== instrument.currency) throw new RangeError('A position references an unknown account or an account with a different currency.');
        if (!Number.isFinite(position.quantity) || position.quantity < 0) throw new RangeError('Position quantity must be non-negative and finite.');
        if (position.quantity <= 1e-8) continue;
        if (position.marketValue === null || position.marketValue === undefined) {
            unvalued.push({ accountId: position.accountId, instrumentId: position.instrumentId,
                instrumentName: instrument.name ?? null, instrumentType: instrument.type,
                quantity: position.quantity });
            continue;
        }
        if (!Number.isFinite(position.marketValue) || position.marketValue < 0) throw new RangeError('Position market value must be non-negative and finite.');
        included.push({ position, instrument });
    }
    if (unvalued.length > 0) {
        return { status: 'unavailable', currency: validated.currency, scope: validated.scope,
            ...(validated.accountId ? { accountId: validated.accountId } : {}), groupBy: validated.groupBy,
            reason: 'At least one open position has no eligible valuation; partial concentration is suppressed.',
            exceptions: unvalued.map((item) => 'Unvalued open position: ' + (item.instrumentName ?? item.instrumentId)
                + ' (' + item.instrumentId + ') in account ' + item.accountId + ' has no eligible valuation.'),
            unvaluedHoldings: unvalued, rows: [] };
    }
    const totalValue = included.reduce((sum, item) => sum + item.position.marketValue, 0);
    if (!Number.isFinite(totalValue)) throw new RangeError('Portfolio market value exceeds the supported numeric range.');
    const dimensions = { currency: validated.currency, scope: validated.scope,
        ...(validated.accountId ? { accountId: validated.accountId } : {}), groupBy: validated.groupBy };
    if (totalValue <= 1e-8) return { status: 'empty', ...dimensions, totalValue: 0, rows: [],
        message: 'No positively valued open positions are available for this concentration policy scope.' };
    const validatedClassifications = validateInstrumentClassifications(classifications, { instruments });
    const asOfDay = asOfDate.toISOString().slice(0, 10);
    const recordedAtCutoffIso = recordedAtCutoff.toISOString();
    const buckets = new Map();
    for (const { position, instrument } of included) {
        const key = validated.groupBy === 'instrumentType' ? instrument.type : instrument.id;
        const resolved = resolveInstrumentClassification(validatedClassifications, instrument.id, asOfDay,
            { recordedAtCutoff: recordedAtCutoffIso });
        const bucket = buckets.get(key) ?? { actualValue: 0, holdings: [] };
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
        buckets.set(key, bucket);
    }
    const rows = [...buckets.entries()].sort(([a], [b]) => a.localeCompare(b))
        .map(([key, bucket]) => ({ key, actualValue: bucket.actualValue,
            actualWeightPercent: bucket.actualValue / totalValue * 100,
            holdings: bucket.holdings.sort((a, b) => b.marketValue - a.marketValue
                || a.accountId.localeCompare(b.accountId) || a.instrumentId.localeCompare(b.instrumentId)) }));
    const rowsActualValue = rows.reduce((sum, row) => sum + row.actualValue, 0);
    const holdingsActualValue = rows.reduce((sum, row) => sum
        + row.holdings.reduce((inner, holding) => inner + holding.marketValue, 0), 0);
    const actualWeightPercentTotal = rows.reduce((sum, row) => sum + row.actualWeightPercent, 0);
    const tolerance = Math.max(1e-6, totalValue * 1e-9);
    return { status: 'available', ...dimensions, totalValue, asOfDate: asOfDate.toISOString(),
        recordedAtCutoff: recordedAtCutoff.toISOString(), rows,
        reconciliation: {
            totalValue, rowsActualValue, holdingsActualValue,
            difference: rowsActualValue - totalValue,
            holdingsDifference: holdingsActualValue - totalValue,
            actualWeightPercentTotal,
            identityHolds: Math.abs(rowsActualValue - totalValue) <= tolerance
                && Math.abs(holdingsActualValue - totalValue) <= tolerance
                && Math.abs(actualWeightPercentTotal - 100) <= 1e-6,
            exceptions: ['Cash, liabilities and manual/illiquid assets are outside this holdings concentration; see family net-worth reconciliation.']
        },
        classificationCoverage: summarizeClassificationCoverage(
            included.map(({ position }) => ({ instrumentId: position.instrumentId,
                valueMinorUnits: Math.round(position.marketValue * 100) })),
            validatedClassifications, asOfDay, { recordedAtCutoff: recordedAtCutoffIso }) };
}

/**
 * Evaluate explicit per-group maximum weight limits against a complete allocation result.
 * The metric is actual group market value / total market value in the selected currency and scope.
 * No cross-currency conversion, inferred limit, severity score or recommended action is produced.
 */
export function evaluateInvestmentConcentrationPolicy({ allocation, policy, asOfDate, recordedAtCutoff = asOfDate, accounts, instruments }) {
    if (!allocation || typeof allocation !== 'object' || Array.isArray(allocation)) throw new TypeError('A complete allocation analysis result is required.');
    if (!(asOfDate instanceof Date) || !Number.isFinite(asOfDate.getTime())
        || !(recordedAtCutoff instanceof Date) || !Number.isFinite(recordedAtCutoff.getTime())) {
        throw new RangeError('Concentration evaluation requires valid effective and recorded-at cutoffs.');
    }
    const validated = validateInvestmentConcentrationPolicy(policy, { accounts, instruments });
    if (Date.parse(validated.effectiveFrom + 'T00:00:00.000Z') > asOfDate.getTime()
        || Date.parse(validated.recordedAt) > recordedAtCutoff.getTime()) {
        throw new RangeError('The concentration policy was not both effective and known at the requested cutoffs.');
    }
    if (allocation.currency !== undefined && allocation.currency !== validated.currency
        || allocation.scope !== undefined && allocation.scope !== validated.scope
        || allocation.scope === 'account' && allocation.accountId !== validated.accountId
        || allocation.groupBy !== undefined && allocation.groupBy !== validated.groupBy) {
        throw new RangeError('Concentration policy dimensions must match the analyzed allocation currency, scope and grouping.');
    }
    if (allocation.status === 'unavailable') {
        return { status: 'unavailable', policyId: validated.id, currency: validated.currency,
            reason: 'Concentration evaluation is unavailable because the underlying allocation is incomplete: ' + String(allocation.reason ?? 'required valuation data is missing.'), exceptions: allocation.exceptions ?? [], unvaluedHoldings: allocation.unvaluedHoldings ?? [], results: [] };
    }
    if (allocation.status === 'empty') {
        return { status: 'empty', policyId: validated.id, currency: validated.currency,
            message: 'No positively valued open positions are available for this concentration policy scope.', results: [] };
    }
    if (allocation.status !== 'available' || !Array.isArray(allocation.rows)) throw new TypeError('Allocation analysis must have available, empty or unavailable status.');
    if (allocation.currency !== validated.currency || allocation.scope !== validated.scope
        || (validated.scope === 'account' && allocation.accountId !== validated.accountId)
        || allocation.groupBy !== validated.groupBy) {
        throw new RangeError('Concentration policy dimensions must match the analyzed allocation currency, scope and grouping.');
    }
    // Fail closed on an allocation that does not reconcile: supplied
    // weights are never trusted without the values behind them.
    if (!Number.isFinite(allocation.totalValue) || allocation.totalValue <= 0) {
        throw new RangeError('Allocation result must carry a positive total value for concentration evaluation.');
    }
    const actualByKey = new Map();
    let rowsActualValue = 0;
    let actualWeightPercentTotal = 0;
    for (const row of allocation.rows) {
        if (!row || typeof row.key !== 'string' || row.key.trim() === ''
            || !Number.isFinite(row.actualWeightPercent)
            || row.actualWeightPercent < 0 || row.actualWeightPercent > 100
            || !Number.isFinite(row.actualValue) || row.actualValue < 0) {
            throw new RangeError('Allocation rows must contain valid group keys, non-negative actual values and actual weights from 0 to 100%.');
        }
        if (actualByKey.has(row.key)) throw new RangeError('Allocation result contains duplicate group keys.');
        const expectedWeight = row.actualValue / allocation.totalValue * 100;
        if (Math.abs(expectedWeight - row.actualWeightPercent) > 1e-6) {
            throw new RangeError('Allocation row ' + row.key + ' weight does not reconcile with its actual value and the allocation total; concentration evaluation is refused.');
        }
        if (row.holdings !== undefined) {
            if (!Array.isArray(row.holdings)) throw new RangeError('Allocation row holdings drill-down must be an array.');
            const holdingsValue = row.holdings.reduce((sum, holding) => {
                if (!holding || !Number.isFinite(holding.marketValue) || holding.marketValue < 0) {
                    throw new RangeError('Allocation holdings drill-down must carry non-negative market values.');
                }
                return sum + holding.marketValue;
            }, 0);
            if (Math.abs(holdingsValue - row.actualValue) > Math.max(1e-6, allocation.totalValue * 1e-9)) {
                throw new RangeError('Allocation row ' + row.key + ' holdings do not sum to its actual value; concentration evaluation is refused.');
            }
        }
        rowsActualValue += row.actualValue;
        actualWeightPercentTotal += row.actualWeightPercent;
        actualByKey.set(row.key, row);
    }
    if (Math.abs(rowsActualValue - allocation.totalValue) > Math.max(1e-6, allocation.totalValue * 1e-9)
        || Math.abs(actualWeightPercentTotal - 100) > 1e-6) {
        throw new RangeError('Allocation rows do not sum to the allocation total (100%); partial concentration evaluation is refused.');
    }
    const results = validated.rules.map((rule) => {
        const row = actualByKey.get(rule.key);
        const actualWeightPercent = row?.actualWeightPercent ?? 0;
        const breached = rule.operator === '>' ? actualWeightPercent > rule.maxWeightPercent
            : actualWeightPercent >= rule.maxWeightPercent;
        return { key: rule.key, actualValue: row?.actualValue ?? 0, actualWeightPercent,
            maxWeightPercent: rule.maxWeightPercent,
            operator: rule.operator, status: breached ? 'breach' : 'withinLimit',
            holdings: row?.holdings ?? [] };
    });
    const breachCount = results.filter((item) => item.status === 'breach').length;
    return { status: breachCount > 0 ? 'breach' : 'withinLimits', policyId: validated.id,
        policySetId: validated.policySetId, policyVersion: validated.version, currency: validated.currency,
        scope: validated.scope, ...(validated.accountId ? { accountId: validated.accountId } : {}),
        groupBy: validated.groupBy, asOfDate: asOfDate.toISOString(), recordedAtCutoff: recordedAtCutoff.toISOString(),
        totalValue: allocation.totalValue,
        reconciliation: allocation.reconciliation ?? {
            totalValue: allocation.totalValue, rowsActualValue,
            difference: rowsActualValue - allocation.totalValue,
            actualWeightPercentTotal, identityHolds: true, exceptions: []
        },
        classificationCoverage: allocation.classificationCoverage ?? null,
        breachCount, evaluatedRuleCount: results.length, results };
}
/** Validate the persisted concentration-policy collection against ledger references. */
export function validateInvestmentConcentrationCollections(payload) {
    if (!payload || !Array.isArray(payload.investmentConcentrationPolicies)) {
        throw new TypeError('Investment concentration policies must be an array.');
    }
    return {
        investmentConcentrationPolicies: validateInvestmentConcentrationPolicies(payload.investmentConcentrationPolicies, {
            accounts: payload.investmentAccounts, instruments: payload.investmentInstruments
        })
    };
}
