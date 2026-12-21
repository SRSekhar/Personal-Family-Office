import { describe, expect, it } from 'vitest';
import {
    analyzeInvestmentConcentrationPositions,
    evaluateInvestmentConcentrationPolicy,
    selectInvestmentConcentrationPolicy,
    validateInvestmentConcentrationPolicies,
    validateInvestmentConcentrationPolicy
} from './investment-concentration.js';

const accounts = [
    { id: 'account-inr-1', name: 'Account one', currency: 'INR' },
    { id: 'account-inr-2', name: 'Account two', currency: 'INR' },
    { id: 'account-usd', name: 'USD account', currency: 'USD' }
];
const instruments = [
    { id: 'equity-1', name: 'Equity one', type: 'Equity', currency: 'INR' },
    { id: 'fund-1', name: 'Fund one', type: 'MutualFund', currency: 'INR' },
    { id: 'bond-usd', name: 'USD bond', type: 'Bond', currency: 'USD' }
];
const policy = (overrides = {}) => ({
    id: 'concentration-v1', policySetId: 'portfolio-limits', version: 1, name: 'User concentration limits',
    currency: 'INR', scope: 'portfolio', groupBy: 'instrumentType',
    effectiveFrom: '2026-01-01', recordedAt: '2026-01-01T00:00:00.000Z',
    rules: [{ key: 'Equity', maxWeightPercent: 60, operator: '>' }],
    ...overrides
});
const allocation = (overrides = {}) => ({
    status: 'available', currency: 'INR', scope: 'portfolio', groupBy: 'instrumentType',
    asOfDate: '2026-11-01T23:59:59.999Z', recordedAtCutoff: '2026-11-01T23:59:59.999Z',
    totalValue: 1000,
    rows: [
        { key: 'Equity', actualValue: 650, actualWeightPercent: 65 },
        { key: 'MutualFund', actualValue: 350, actualWeightPercent: 35 }
    ],
    ...overrides
});
const context = { accounts, instruments };
const asOfDate = new Date('2026-11-01T23:59:59.999Z');
const recordedAtCutoff = new Date('2026-11-02T00:00:00.000Z');

describe('investment concentration policy validation', () => {
    it('accepts explicit user-defined percentage limits and comparison operators', () => {
        expect(validateInvestmentConcentrationPolicy(policy(), context).rules).toEqual([
            { key: 'Equity', maxWeightPercent: 60, operator: '>' }
        ]);
    });
    it('requires at least one explicitly configured rule; no default threshold exists', () => {
        expect(() => validateInvestmentConcentrationPolicy(policy({ rules: [] }), context)).toThrow(/at least one user-defined limit/);
        expect(() => validateInvestmentConcentrationPolicy({ ...policy(), rules: undefined }, context)).toThrow(/at least one user-defined limit/);
    });
    it('rejects invalid percentages, operators and duplicate group keys', () => {
        expect(() => validateInvestmentConcentrationPolicy(policy({ rules: [{ key: 'Equity', maxWeightPercent: 101, operator: '>' }] }), context)).toThrow(/from 0 to 100/);
        expect(() => validateInvestmentConcentrationPolicy(policy({ rules: [{ key: 'Equity', maxWeightPercent: 60, operator: '>' }, { key: 'Equity', maxWeightPercent: 70, operator: '>=' }] }), context)).toThrow(/unique/);
        expect(() => validateInvestmentConcentrationPolicy(policy({ rules: [{ key: 'Equity', maxWeightPercent: 60, operator: 'approx' }] }), context)).toThrow(/operator/);
    });
    it('validates account scope, currency and instrument references', () => {
        expect(() => validateInvestmentConcentrationPolicy(policy({ scope: 'account' }), context)).toThrow(/exactly one account ID/);
        expect(() => validateInvestmentConcentrationPolicy(policy({ scope: 'account', accountId: 'account-usd' }), context)).toThrow(/policy currency/);
        expect(() => validateInvestmentConcentrationPolicy(policy({ groupBy: 'instrument', rules: [{ key: 'bond-usd', maxWeightPercent: 20, operator: '>' }] }), context)).toThrow(/policy currency/);
    });
    it('rejects empty or invalid effective dates and non-canonical timestamps', () => {
        expect(() => validateInvestmentConcentrationPolicy(policy({ effectiveFrom: '2026-02-30' }), context)).toThrow(/real calendar date/);
        expect(() => validateInvestmentConcentrationPolicy(policy({ recordedAt: '2026-01-01' }), context)).toThrow(/canonical ISO-8601/);
    });
    it('validates immutable policy set versions and stable dimensions', () => {
        const second = policy({ id: 'v2', version: 2, effectiveFrom: '2026-06-01', rules: [{ key: 'Equity', maxWeightPercent: 55, operator: '>=' }] });
        expect(validateInvestmentConcentrationPolicies([second, policy()], context).map((item) => item.version)).toEqual([1, 2]);
        expect(() => validateInvestmentConcentrationPolicies([policy(), policy({ id: 'duplicate' })], context)).toThrow(/version must be unique/);
        expect(() => validateInvestmentConcentrationPolicies([policy(), policy({ id: 'other', version: 2, groupBy: 'instrument', rules: [{ key: 'equity-1', maxWeightPercent: 50, operator: '>' }] })], context)).toThrow(/retain currency, scope, account and grouping/);
    });
});

describe('investment concentration policy evaluation', () => {
    it('reports a breach only when actual category weight exceeds the user limit', () => {
        const result = evaluateInvestmentConcentrationPolicy({ allocation: allocation(), policy: policy(), asOfDate, recordedAtCutoff, ...context });
        expect(result).toMatchObject({ status: 'breach', breachCount: 1, evaluatedRuleCount: 1 });
        expect(result.results).toEqual([{ key: 'Equity', actualValue: 650, actualWeightPercent: 65, maxWeightPercent: 60, operator: '>', status: 'breach', holdings: [] }]);
        expect(result.reconciliation.identityHolds).toBe(true);
    });
    it('supports a user-selected inclusive boundary operator', () => {
        const result = evaluateInvestmentConcentrationPolicy({
            allocation: allocation({ rows: [{ key: 'Equity', actualValue: 600, actualWeightPercent: 60 }, { key: 'MutualFund', actualValue: 400, actualWeightPercent: 40 }] }),
            policy: policy({ rules: [{ key: 'Equity', maxWeightPercent: 60, operator: '>=' }] }),
            asOfDate, recordedAtCutoff, ...context
        });
        expect(result.status).toBe('breach');
    });
    it('treats an unconfigured category as no rule and an explicitly configured absent category as zero weight', () => {
        const result = evaluateInvestmentConcentrationPolicy({
            allocation: allocation({ rows: [{ key: 'Equity', actualValue: 1000, actualWeightPercent: 100 }] }),
            policy: policy({ rules: [{ key: 'MutualFund', maxWeightPercent: 1, operator: '>' }] }),
            asOfDate, recordedAtCutoff, ...context
        });
        expect(result.results[0]).toMatchObject({ actualWeightPercent: 0, status: 'withinLimit' });
    });
    it('returns withinLimits when all user-authored limits are met', () => {
        const result = evaluateInvestmentConcentrationPolicy({
            allocation: allocation({ rows: [{ key: 'Equity', actualValue: 550, actualWeightPercent: 55 }, { key: 'MutualFund', actualValue: 450, actualWeightPercent: 45 }] }),
            policy: policy(), asOfDate, recordedAtCutoff, ...context
        });
        expect(result.status).toBe('withinLimits');
        expect(result.breachCount).toBe(0);
    });
    it('suppresses evaluation when the underlying allocation is incomplete or empty', () => {
        expect(evaluateInvestmentConcentrationPolicy({
            allocation: allocation({ status: 'unavailable', reason: 'Missing valuation' }),
            policy: policy(), asOfDate, recordedAtCutoff, ...context
        })).toMatchObject({ status: 'unavailable', results: [] });
        expect(evaluateInvestmentConcentrationPolicy({
            allocation: allocation({ status: 'empty' }),
            policy: policy(), asOfDate, recordedAtCutoff, ...context
        })).toMatchObject({ status: 'empty', results: [] });
    });
    it('rejects mismatched currency, scope and grouping instead of silently mixing dimensions', () => {
        expect(() => evaluateInvestmentConcentrationPolicy({
            allocation: allocation({ currency: 'USD' }), policy: policy(), asOfDate, recordedAtCutoff, ...context
        })).toThrow(/dimensions must match/);
        expect(() => evaluateInvestmentConcentrationPolicy({
            allocation: allocation({ scope: 'account' }), policy: policy(), asOfDate, recordedAtCutoff, ...context
        })).toThrow(/dimensions must match/);
    });
    it('rejects policies that are future-effective or not yet recorded', () => {
        expect(() => evaluateInvestmentConcentrationPolicy({
            allocation: allocation(), policy: policy({ effectiveFrom: '2026-12-01' }), asOfDate, recordedAtCutoff, ...context
        })).toThrow(/not both effective and known/);
        expect(() => evaluateInvestmentConcentrationPolicy({
            allocation: allocation(), policy: policy({ recordedAt: '2026-12-01T00:00:00.000Z' }), asOfDate, recordedAtCutoff, ...context
        })).toThrow(/not both effective and known/);
    });
    it('selects policy versions using both effective and recorded-at cutoffs', () => {
        const selected = selectInvestmentConcentrationPolicy([
            policy(),
            policy({ id: 'v2', version: 2, effectiveFrom: '2026-12-01', recordedAt: '2026-11-01T00:00:00.000Z' }),
            policy({ id: 'v3', version: 3, effectiveFrom: '2026-06-01', recordedAt: '2026-12-01T00:00:00.000Z' })
        ], { asOfDate, recordedAtCutoff, scope: 'portfolio', currency: 'INR' }, context);
        expect(selected.id).toBe('concentration-v1');
    });
});

describe('investment concentration position analysis', () => {
    const positions = [
        { accountId: 'account-inr-1', instrumentId: 'equity-1', quantity: 2, marketValue: 700, currency: 'INR' },
        { accountId: 'account-inr-2', instrumentId: 'fund-1', quantity: 1, marketValue: 300, currency: 'INR' },
        { accountId: 'account-usd', instrumentId: 'bond-usd', quantity: 1, marketValue: 500, currency: 'USD' }
    ];
    it('calculates category weights without requiring allocation target policies', () => {
        const result = analyzeInvestmentConcentrationPositions({
            positions, accounts, instruments, policy: policy(), asOfDate, recordedAtCutoff
        });
        expect(result).toMatchObject({
            status: 'available', currency: 'INR', scope: 'portfolio', groupBy: 'instrumentType', totalValue: 1000
        });
        expect(result.rows.map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'holdings')))).toEqual([
            { key: 'Equity', actualValue: 700, actualWeightPercent: 70 },
            { key: 'MutualFund', actualValue: 300, actualWeightPercent: 30 }
        ]);
        expect(result.rows[0].holdings.map((h) => [h.accountId, h.instrumentId, h.marketValue]))
            .toEqual([['account-inr-1', 'equity-1', 700]]);
        expect(result.reconciliation).toMatchObject({
            totalValue: 1000, rowsActualValue: 1000, holdingsActualValue: 1000, identityHolds: true
        });
        expect(result.classificationCoverage.dimensions
            .find((d) => d.dimension === 'assetClass').unclassifiedInstrumentIds)
            .toEqual(expect.arrayContaining(['equity-1', 'fund-1']));
    });
    it('supports one-account and instrument-level concentration dimensions', () => {
        const result = analyzeInvestmentConcentrationPositions({
            positions, accounts, instruments,
            policy: policy({ scope: 'account', accountId: 'account-inr-1', groupBy: 'instrument', rules: [{ key: 'equity-1', maxWeightPercent: 50, operator: '>' }] }),
            asOfDate, recordedAtCutoff
        });
        expect(result).toMatchObject({ status: 'available', scope: 'account', accountId: 'account-inr-1', groupBy: 'instrument', totalValue: 700 });
        expect(result.rows.map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'holdings')))).toEqual([{ key: 'equity-1', actualValue: 700, actualWeightPercent: 100 }]);
    });
    it('suppresses incomplete valuations and reports empty scopes explicitly', () => {
        expect(analyzeInvestmentConcentrationPositions({
            positions: [{ ...positions[0], marketValue: null }], accounts, instruments, policy: policy(), asOfDate, recordedAtCutoff
        })).toMatchObject({ status: 'unavailable', rows: [] });
        expect(analyzeInvestmentConcentrationPositions({
            positions: [], accounts, instruments, policy: policy(), asOfDate, recordedAtCutoff
        })).toMatchObject({ status: 'empty', totalValue: 0, rows: [] });
    });
});

describe('concentration reconciliation fail-closed (fin-intel C)', () => {
    it('refuses allocations whose rows do not sum to the total', () => {
        expect(() => evaluateInvestmentConcentrationPolicy({
            allocation: allocation({ rows: [{ key: 'Equity', actualValue: 650, actualWeightPercent: 65 }] }),
            policy: policy(), asOfDate, recordedAtCutoff, ...context
        })).toThrow(/do not sum to the allocation total/);
    });
    it('refuses weights that do not reconcile with values', () => {
        expect(() => evaluateInvestmentConcentrationPolicy({
            allocation: allocation({ rows: [
                { key: 'Equity', actualValue: 650, actualWeightPercent: 10 },
                { key: 'MutualFund', actualValue: 350, actualWeightPercent: 90 }] }),
            policy: policy(), asOfDate, recordedAtCutoff, ...context
        })).toThrow(/does not reconcile/);
    });
    it('refuses holdings drill-down that does not sum to the row', () => {
        expect(() => evaluateInvestmentConcentrationPolicy({
            allocation: allocation({ rows: [
                { key: 'Equity', actualValue: 650, actualWeightPercent: 65,
                    holdings: [{ accountId: 'account-inr-1', instrumentId: 'equity-1', marketValue: 100 }] },
                { key: 'MutualFund', actualValue: 350, actualWeightPercent: 35 }] }),
            policy: policy(), asOfDate, recordedAtCutoff, ...context
        })).toThrow(/holdings do not sum/);
    });
    it('names unvalued holdings and refuses duplicate positions', () => {
        const result = analyzeInvestmentConcentrationPositions({
            positions: [{ accountId: 'account-inr-1', instrumentId: 'equity-1', quantity: 1, marketValue: null, currency: 'INR' }],
            accounts, instruments, policy: policy(), asOfDate, recordedAtCutoff
        });
        expect(result.status).toBe('unavailable');
        expect(result.exceptions.join(' ')).toMatch(/equity-1/);
        const dup = { accountId: 'account-inr-1', instrumentId: 'equity-1', quantity: 1, marketValue: 100, currency: 'INR' };
        expect(() => analyzeInvestmentConcentrationPositions({
            positions: [dup, dup], accounts, instruments, policy: policy(), asOfDate, recordedAtCutoff
        })).toThrow(/Duplicate position/);
    });
    it('carries classification drill-down and coverage when classifications are supplied', () => {
        const result = analyzeInvestmentConcentrationPositions({
            positions: [{ accountId: 'account-inr-1', instrumentId: 'equity-1', quantity: 1, marketValue: 100, currency: 'INR' }],
            accounts, instruments, policy: policy(), asOfDate, recordedAtCutoff,
            classifications: [{
                id: 'class-1', instrumentId: 'equity-1', assetClass: 'equity', sector: 'Banking',
                provenance: 'user-entered', effectiveFrom: '2026-01-01',
                recordedAt: '2026-01-02T00:00:00.000Z'
            }]
        });
        expect(result.rows[0].holdings[0].classification.sector)
            .toMatchObject({ value: 'Banking', provenance: 'user-entered' });
        expect(result.classificationCoverage.dimensions
            .find((d) => d.dimension === 'sector').classifiedShare).toBe(1);
    });
});
