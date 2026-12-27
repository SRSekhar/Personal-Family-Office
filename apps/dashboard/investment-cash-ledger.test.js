import { describe, expect, it } from 'vitest';
import { buildInvestmentCashAccountTrace, buildInvestmentExternalCashFlows, reconcileInvestmentCashAccount, validateInvestmentCashCollections } from './investment-cash-ledger.js';

const date = '2026-01-01T00:00:00.000Z';
const fixture = () => ({
    investmentAccounts: [{ id: 'broker-1', currency: 'INR' }],
    investmentCashAccounts: [{ id: 'cash-1', investmentAccountId: 'broker-1', name: 'Broker cash', currency: 'INR', createdAt: date }],
    investmentCashMovements: [
        { id: 'opening', cashAccountId: 'cash-1', type: 'OpeningBalance', amount: { amount: 1000, currency: 'INR' }, effectiveAt: date, recordedAt: date, openingBalanceSource: 'statement' },
        { id: 'contribution', cashAccountId: 'cash-1', type: 'ExternalContribution', amount: { amount: 500, currency: 'INR' }, effectiveAt: '2026-01-02T00:00:00.000Z', recordedAt: '2026-01-02T00:00:00.000Z' },
        { id: 'withdrawal', cashAccountId: 'cash-1', type: 'ExternalWithdrawal', amount: { amount: -100, currency: 'INR' }, effectiveAt: '2026-01-03T00:00:00.000Z', recordedAt: '2026-01-03T00:00:00.000Z' }
    ],
    investmentCashTransfers: [],
    investmentCashStatements: [{ id: 'statement-1', cashAccountId: 'cash-1', closingBalance: { amount: 1400, currency: 'INR' }, periodStart: date, periodEnd: '2026-01-31T00:00:00.000Z', statementAsOf: '2026-01-31T00:00:00.000Z', recordedAt: '2026-01-31T00:00:00.000Z', sourceName: 'Bank statement' }],
    investmentTransactions: []
});

describe('investment cash ledger', () => {
    it('validates explicit cash accounts, opening balances, movements and statements', () => {
        const value = fixture();
        expect(validateInvestmentCashCollections(value).investmentCashAccounts).toHaveLength(1);
    });

    it('rejects inferred cross-currency cash accounts, invalid contribution signs and invalid transfers', () => {
        const wrongCurrency = fixture();
        wrongCurrency.investmentCashAccounts[0].currency = 'USD';
        expect(() => validateInvestmentCashCollections(wrongCurrency)).toThrow(/must match its owning/i);
        const wrongSign = fixture();
        wrongSign.investmentCashMovements[1].amount.amount = -500;
        expect(() => validateInvestmentCashCollections(wrongSign)).toThrow(/contribution must increase/i);
        const crossCurrency = fixture();
        crossCurrency.investmentAccounts.push({ id: 'broker-usd', currency: 'USD' });
        crossCurrency.investmentCashAccounts.push({ id: 'cash-usd', investmentAccountId: 'broker-usd', name: 'USD', currency: 'USD', createdAt: date });
        crossCurrency.investmentCashTransfers.push({ id: 'fx-transfer', sourceCashAccountId: 'cash-1', destinationCashAccountId: 'cash-usd',
            amount: { amount: 10, currency: 'INR' }, effectiveAt: date, recordedAt: date });
        expect(() => validateInvestmentCashCollections(crossCurrency)).toThrow(/cross-currency/i);
    });

    it('reconciles only from explicit opening balance and statement evidence', () => {
        const value = fixture();
        const result = reconcileInvestmentCashAccount({ cashAccountId: 'cash-1', ...value });
        expect(result.status).toBe('reconciled');
        expect(result.expectedBalance.amount).toBe(1400);
        expect(result.difference.amount).toBe(0);
    });

    it('accepts an explicit zero opening balance without treating it as an inferred balance', () => {
        const value = fixture();
        value.investmentCashMovements[0].amount.amount = 0;
        value.investmentCashStatements[0].closingBalance.amount = 400;
        const validated = validateInvestmentCashCollections(value);
        expect(validated.investmentCashMovements[0].amount.amount).toBe(0);
        expect(reconcileInvestmentCashAccount({ cashAccountId: 'cash-1', ...validated, investmentTransactions: [] }).status).toBe('reconciled');
    });

    it('omits a zero opening balance from investor cash flows', () => {
        const value = fixture();
        value.investmentCashMovements[0].amount.amount = 0;
        const flows = buildInvestmentExternalCashFlows({ cashAccountId: 'cash-1', ...value, recordedAt: '2026-02-01T00:00:00.000Z' });
        expect(flows.map((flow) => flow.amount)).toEqual([-500, 100]);
    });

    it('marks missing opening balance as incomplete instead of assuming zero', () => {
        const value = fixture();
        value.investmentCashMovements.shift();
        const result = reconcileInvestmentCashAccount({ cashAccountId: 'cash-1', ...value });
        expect(result.status).toBe('incomplete');
        expect(result.expectedBalance).toBeNull();
    });

    it('uses investor-perspective signs and excludes internal transfer records', () => {
        const value = fixture();
        const flows = buildInvestmentExternalCashFlows({ cashAccountId: 'cash-1', ...value, recordedAt: '2026-02-01T00:00:00.000Z' });
        expect(flows.map((flow) => flow.amount)).toEqual([-1000, -500, 100]);
        expect(flows.every((flow) => flow.currency === 'INR')).toBe(true);
    });

    it('rejects cross-currency transfers and accepts only same-currency account pairs', () => {
        const value = fixture();
        value.investmentAccounts.push({ id: 'broker-usd', currency: 'USD' });
        value.investmentCashAccounts.push({ id: 'cash-usd', investmentAccountId: 'broker-usd', name: 'USD cash', currency: 'USD', createdAt: date });
        value.investmentCashTransfers.push({ id: 'fx-transfer', sourceCashAccountId: 'cash-1', destinationCashAccountId: 'cash-usd',
            amount: { amount: 10, currency: 'INR' }, effectiveAt: date, recordedAt: date });
        expect(() => validateInvestmentCashCollections(value)).toThrow(/cross-currency/i);
    });

    it('excludes backfilled entries recorded after the requested point-in-time cutoff', () => {
        const value = fixture();
        value.investmentCashMovements.push({ id: 'late', cashAccountId: 'cash-1', type: 'ExternalContribution',
            amount: { amount: 999, currency: 'INR' }, effectiveAt: '2026-01-04T00:00:00.000Z', recordedAt: '2026-02-02T00:00:00.000Z' });
        const flows = buildInvestmentExternalCashFlows({ cashAccountId: 'cash-1', ...value, recordedAt: '2026-02-01T00:00:00.000Z' });
        expect(flows).toHaveLength(3);
    });

    it('includes append-only corrections in external investor flows with the inverse cash sign', () => {
        const value = fixture();
        value.investmentCashMovements.push({ id: 'correction', cashAccountId: 'cash-1', type: 'Correction',
            amount: { amount: -20, currency: 'INR' }, effectiveAt: '2026-01-04T00:00:00.000Z',
            recordedAt: '2026-01-04T00:00:00.000Z', reason: 'Corrected withdrawal', reversesMovementId: 'withdrawal' });
        const flows = buildInvestmentExternalCashFlows({ cashAccountId: 'cash-1', ...value, recordedAt: '2026-02-01T00:00:00.000Z' });
        expect(flows.map((flow) => flow.amount)).toEqual([-1000, -500, 100, 20]);
    });

    it('does not reconcile against a statement recorded after the requested point-in-time', () => {
        const value = fixture();
        const result = reconcileInvestmentCashAccount({ cashAccountId: 'cash-1', ...value, recordedAt: '2026-01-15T00:00:00.000Z' });
        expect(result.status).toBe('incomplete');
        expect(result.statementBalance).toBeNull();
    });

    it('includes linked trade settlement and both sides of internal transfers in cash reconciliation', () => {
        const value = fixture();
        value.investmentAccounts.push({ id: 'broker-2', currency: 'INR' });
        value.investmentCashAccounts.push({ id: 'cash-2', investmentAccountId: 'broker-2', name: 'Second cash', currency: 'INR', createdAt: date });
        value.investmentCashMovements.push({ id: 'opening-2', cashAccountId: 'cash-2', type: 'OpeningBalance',
            amount: { amount: 50, currency: 'INR' }, effectiveAt: date, recordedAt: date, openingBalanceSource: 'statement' });
        value.investmentCashTransfers.push({ id: 'transfer-1', sourceCashAccountId: 'cash-1', destinationCashAccountId: 'cash-2',
            amount: { amount: 25, currency: 'INR' }, effectiveAt: '2026-01-04T00:00:00.000Z', recordedAt: '2026-01-04T00:00:00.000Z' });
        value.investmentTransactions.push({ id: 'purchase-1', accountId: 'broker-1', cashAccountId: 'cash-1',
            cashAmount: { amount: -100, currency: 'INR' }, date: '2026-01-05T00:00:00.000Z', recordedAt: '2026-01-05T00:00:00.000Z' });
        value.investmentCashStatements[0].closingBalance.amount = 1275;
        value.investmentCashStatements.push(
            { id: 'statement-2', cashAccountId: 'cash-2', closingBalance: { amount: 75, currency: 'INR' },
                periodStart: date, periodEnd: '2026-01-31T00:00:00.000Z', statementAsOf: '2026-01-31T00:00:00.000Z',
                recordedAt: '2026-01-31T00:00:00.000Z', sourceName: 'Second broker statement' }
        );
        const first = reconcileInvestmentCashAccount({ cashAccountId: 'cash-1', ...value });
        const second = reconcileInvestmentCashAccount({ cashAccountId: 'cash-2', ...value });
        expect(first.status).toBe('reconciled');
        expect(first.expectedBalance.amount).toBe(1275);
        expect(second.status).toBe('reconciled');
        expect(second.expectedBalance.amount).toBe(75);
    });

    it('reports a statement difference rather than creating an automatic balancing movement', () => {
        const value = fixture();
        value.investmentCashStatements[0].closingBalance.amount = 1399;
        const result = reconcileInvestmentCashAccount({ cashAccountId: 'cash-1', ...value });
        expect(result.status).toBe('difference');
        expect(result.difference.amount).toBe(1);
        expect(value.investmentCashMovements).toHaveLength(3);
    });

    it('marks reconciliation incomplete when any transaction for the investment account is unlinked', () => {
        const value = fixture();
        value.investmentTransactions.push({ id: 'legacy-purchase', accountId: 'broker-1',
            cashAmount: { amount: -10, currency: 'INR' }, date: '2026-01-05T00:00:00.000Z', recordedAt: '2026-01-05T00:00:00.000Z' });
        const result = reconcileInvestmentCashAccount({ cashAccountId: 'cash-1', ...value });
        expect(result.status).toBe('incomplete');
        expect(result.unmatchedCount).toBe(1);
    });

    it('rejects corrections without a valid same-account original movement reference', () => {
        const value = fixture();
        value.investmentCashMovements.push({ id: 'correction', cashAccountId: 'cash-1', type: 'Correction',
            amount: { amount: 10, currency: 'INR' }, effectiveAt: '2026-01-04T00:00:00.000Z',
            recordedAt: '2026-01-04T00:00:00.000Z', reason: 'Correction', reversesMovementId: 'missing' });
        expect(() => validateInvestmentCashCollections(value)).toThrow(/unknown original movement/i);
        value.investmentCashMovements.at(-1).reversesMovementId = 'opening';
        expect(() => validateInvestmentCashCollections(value)).not.toThrow();

        value.investmentAccounts.push({ id: 'broker-2', currency: 'INR' });
        value.investmentCashAccounts.push({ id: 'cash-2', investmentAccountId: 'broker-2', name: 'Other cash', currency: 'INR', createdAt: date });
        value.investmentCashMovements.at(-1).cashAccountId = 'cash-2';
        expect(() => validateInvestmentCashCollections(value)).toThrow(/same cash account/i);

        const backdated = fixture();
        backdated.investmentCashMovements.push({ id: 'correction', cashAccountId: 'cash-1', type: 'Correction',
            amount: { amount: 10, currency: 'INR' }, effectiveAt: '2025-12-31T00:00:00.000Z',
            recordedAt: '2026-01-04T00:00:00.000Z', reason: 'Backdated correction', reversesMovementId: 'withdrawal' });
        expect(() => validateInvestmentCashCollections(backdated)).toThrow(/cannot predate/i);
    });

    it('rejects multiple opening balances and movements before the opening baseline', () => {
        const duplicate = fixture();
        duplicate.investmentCashMovements.push({ id: 'opening-2', cashAccountId: 'cash-1', type: 'OpeningBalance',
            amount: { amount: 1, currency: 'INR' }, effectiveAt: '2026-01-02T00:00:00.000Z',
            recordedAt: '2026-01-02T00:00:00.000Z', openingBalanceSource: 'manual' });
        expect(() => validateInvestmentCashCollections(duplicate)).toThrow(/only one explicit opening/i);

        const before = fixture();
        before.investmentCashMovements[1].effectiveAt = '2025-12-31T00:00:00.000Z';
        expect(() => validateInvestmentCashCollections(before)).toThrow(/cannot predate/i);
    });

    it('rejects linked trades and transfers dated before the cash opening baseline', () => {
        const value = fixture();
        value.investmentTransactions.push({ id: 'historic-trade', accountId: 'broker-1', cashAccountId: 'cash-1',
            cashAmount: { amount: -20, currency: 'INR' }, date: '2025-12-31T00:00:00.000Z', recordedAt: date });
        expect(() => validateInvestmentCashCollections(value)).toThrow(/cannot predate the explicit cash opening/i);
    });
    it('treats a settlement link as unavailable until the link itself was recorded', () => {
        const value = fixture();
        value.investmentTransactions.push({ id: 'late-linked-trade', accountId: 'broker-1', cashAccountId: 'cash-1',
            cashAccountLinkedAt: '2026-01-20T00:00:00.000Z',
            cashAmount: { amount: -50, currency: 'INR' }, date: '2026-01-04T00:00:00.000Z',
            recordedAt: '2026-01-05T00:00:00.000Z' });
        value.investmentCashStatements[0].closingBalance.amount = 1350;
        value.investmentCashStatements[0].recordedAt = '2026-01-10T00:00:00.000Z';
        const beforeLink = reconcileInvestmentCashAccount({ cashAccountId: 'cash-1', ...value, recordedAt: '2026-01-15T00:00:00.000Z' });
        expect(beforeLink.status).toBe('incomplete');
        expect(beforeLink.unmatchedCount).toBe(1);
        const afterLink = reconcileInvestmentCashAccount({ cashAccountId: 'cash-1', ...value, recordedAt: '2026-01-31T00:00:00.000Z' });
        expect(afterLink.status).toBe('reconciled');
        expect(afterLink.expectedBalance.amount).toBe(1350);
    });


});

describe('per-account cash movement trace (Mission 9, sequence 6/7)', () => {
    function traceFixture() {
        const value = fixture();
        value.investmentTransactions = [
            { id: 'buy-1', accountId: 'broker-1', instrumentId: 'i1', type: 'Purchase', cashAmount: { amount: -300, currency: 'INR' }, cashAccountId: 'cash-1', date: '2026-01-10T00:00:00.000Z', recordedAt: '2026-01-10T00:00:00.000Z' },
            { id: 'dep-1', accountId: 'broker-1', instrumentId: '', type: 'Deposit', cashAmount: { amount: 200, currency: 'INR' }, cashAccountId: 'cash-1', date: '2026-01-12T00:00:00.000Z', recordedAt: '2026-01-12T00:00:00.000Z' },
            { id: 'tr-1', accountId: 'broker-1', instrumentId: 'i1', type: 'Transfer', cashAmount: { amount: 0, currency: 'INR' }, quantity: 2, destinationAccountId: 'broker-2', date: '2026-01-15T00:00:00.000Z', recordedAt: '2026-01-15T00:00:00.000Z' },
            { id: 'unlinked-1', accountId: 'broker-1', instrumentId: 'i1', type: 'Dividend', cashAmount: { amount: 50, currency: 'INR' }, date: '2026-01-20T00:00:00.000Z', recordedAt: '2026-01-20T00:00:00.000Z' },
        ];
        value.investmentCashStatements = [
            { id: 'statement-mid', cashAccountId: 'cash-1', closingBalance: { amount: 1400, currency: 'INR' }, periodStart: date, periodEnd: '2026-01-11T00:00:00.000Z', statementAsOf: '2026-01-11T00:00:00.000Z', recordedAt: '2026-01-11T00:00:00.000Z', sourceName: 'Bank statement' },
            { id: 'statement-1', cashAccountId: 'cash-1', closingBalance: { amount: 1300, currency: 'INR' }, periodStart: date, periodEnd: '2026-01-31T00:00:00.000Z', statementAsOf: '2026-01-31T00:00:00.000Z', recordedAt: '2026-01-31T00:00:00.000Z', sourceName: 'Bank statement' },
        ];
        return value;
    }
    const traceOf = (value) => buildInvestmentCashAccountTrace({
        cashAccountId: 'cash-1',
        investmentCashAccounts: value.investmentCashAccounts,
        investmentCashMovements: value.investmentCashMovements,
        investmentCashTransfers: value.investmentCashTransfers,
        investmentCashStatements: value.investmentCashStatements,
        investmentTransactions: value.investmentTransactions,
        recordedAt: '2026-02-01T00:00:00.000Z',
    });

    it('ties every movement to a running paise balance with statement checkpoints', () => {
        const trace = traceOf(traceFixture());
        expect(trace.entries.map((entry) => entry.id)).toEqual([
            'opening', 'contribution', 'withdrawal', 'buy-1', 'dep-1',
        ]);
        expect(trace.entries.map((entry) => entry.runningBalancePaise)).toEqual([
            100000, 150000, 140000, 110000, 130000,
        ]);
        expect(trace.derivedBalancePaise).toBe(130000);
        expect(trace.checkpoints).toHaveLength(2);
        // Mid-period checkpoint: derived 110000 vs statement 140000.
        expect(trace.checkpoints[0]).toMatchObject({
            statementId: 'statement-mid', derivedBalancePaise: 110000,
            statementBalancePaise: 140000, differencePaise: -30000,
            status: 'difference',
        });
        expect(trace.checkpoints[1]).toMatchObject({ differencePaise: 0, status: 'reconciled' });
        expect(trace.transferTransactionCount).toBe(1);
        expect(trace.unlinked.map((item) => item.id)).toEqual(['unlinked-1']);
    });

    it('exposes offsetting errors that reconcile cleanly in aggregate', () => {
        const value = traceFixture();
        // Buy recorded as 0 instead of -300 (+300 error) and the
        // deposit recorded as -100 instead of +200 (-300 error):
        // the final balance still reconciles, but the checkpoint
        // between the two errors exposes the +300 discrepancy.
        value.investmentTransactions[0].cashAmount.amount = 0;
        value.investmentTransactions[1].cashAmount.amount = -100;
        value.investmentCashStatements[0].closingBalance.amount = 1100;
        const trace = traceOf(value);
        expect(trace.checkpoints[1]).toMatchObject({ differencePaise: 0, status: 'reconciled' });
        expect(trace.checkpoints[0]).toMatchObject({ differencePaise: 30000, status: 'difference' });
    });

    it('refuses sub-paise amounts and unknown accounts', () => {
        const value = traceFixture();
        value.investmentCashMovements[1].amount.amount = 500.001;
        expect(() => traceOf(value)).toThrow(/whole number of paise/);
        expect(() => buildInvestmentCashAccountTrace({
            cashAccountId: 'nope',
            investmentCashAccounts: value.investmentCashAccounts,
            investmentCashMovements: [], investmentCashTransfers: [],
            investmentCashStatements: [], investmentTransactions: [],
            recordedAt: '2026-02-01T00:00:00.000Z',
        })).toThrow(/known investment cash account/);
    });
});

describe('investment cash sub-paise refusal (ruling 5B)', () => {
    it('refuses sub-paise movement, transfer and statement amounts', () => {
        const movement = fixture();
        movement.investmentCashMovements[1].amount.amount = 500.123;
        expect(() => validateInvestmentCashCollections(movement))
            .toThrow(/Cash movement amount must be exact to paise; sub-paise amounts are refused/);
        const statement = fixture();
        statement.investmentCashStatements[0].closingBalance.amount = 1400.001;
        expect(() => validateInvestmentCashCollections(statement))
            .toThrow(/Statement closing balance must be exact to paise/);
        const transfer = fixture();
        transfer.investmentCashAccounts.push({ id: 'cash-2', investmentAccountId: 'broker-1', name: 'Second', currency: 'INR', createdAt: date });
        transfer.investmentCashTransfers.push({ id: 'transfer-1', sourceCashAccountId: 'cash-1',
            destinationCashAccountId: 'cash-2', amount: { amount: 10.123, currency: 'INR' },
            effectiveAt: date, recordedAt: date });
        expect(() => validateInvestmentCashCollections(transfer))
            .toThrow(/Cash transfer amount must be exact to paise/);
    });
});

describe('cash trace checkpoints at 100k scale (Wave H3)', () => {
    it('derives 2,000 checkpoint balances over 100,000 entries in one pass', () => {
        // Regression guard for the O(entries × statements) checkpoint
        // re-sum. Derived balances are exact integer paise at the
        // start, middle and end of the entry stream.
        const transactions = Array.from({ length: 100_000 }, (_, i) => {
            const at = new Date(Date.UTC(2020, 0, 1) + i * 60_000).toISOString();
            return {
                id: `tx-${i}`, accountId: 'broker-1', cashAccountId: 'cash-1',
                type: 'Purchase', date: at, recordedAt: at,
                cashAmount: { amount: -100, currency: 'INR' }
            };
        });
        const statements = Array.from({ length: 2_000 }, (_, s) => {
            const covered = Math.min(100_000, s * 50);
            const asOf = covered === 0
                ? '2019-12-31T00:00:00.000Z'
                : new Date(Date.UTC(2020, 0, 1) + (covered - 1) * 60_000).toISOString();
            return {
                id: `statement-${s}`, cashAccountId: 'cash-1',
                closingBalance: { amount: -100 * covered, currency: 'INR' },
                periodStart: '2019-01-01T00:00:00.000Z', periodEnd: '2027-01-01T00:00:00.000Z',
                statementAsOf: asOf, recordedAt: '2026-12-31T00:00:00.000Z', sourceName: 'Bank statement'
            };
        });
        const trace = buildInvestmentCashAccountTrace({
            cashAccountId: 'cash-1',
            investmentCashAccounts: [{ id: 'cash-1', investmentAccountId: 'broker-1', name: 'Broker cash', currency: 'INR', createdAt: date }],
            investmentCashMovements: [],
            investmentCashTransfers: [],
            investmentCashStatements: statements,
            investmentTransactions: transactions,
            recordedAt: '2027-01-01T00:00:00.000Z'
        });
        expect(trace.entries).toHaveLength(100_000);
        expect(trace.derivedBalancePaise).toBe(-1_000_000_000);
        expect(trace.checkpoints).toHaveLength(2_000);
        expect(trace.checkpoints[0]).toMatchObject({ derivedBalancePaise: 0, status: 'reconciled' });
        expect(trace.checkpoints[1_000]).toMatchObject({ derivedBalancePaise: -500_000_000, status: 'reconciled' });
        expect(trace.checkpoints[1_999]).toMatchObject({ derivedBalancePaise: -999_500_000, status: 'reconciled' });
        expect(trace.checkpoints.every((checkpoint) => checkpoint.differencePaise === 0)).toBe(true);
    }, 20_000);

    it('refuses predating linked transactions and transfers in account order', () => {
        const value = fixture();
        value.investmentCashAccounts.push({ id: 'cash-2', investmentAccountId: 'broker-1', name: 'Second', currency: 'INR', createdAt: date });
        value.investmentCashMovements.push({ id: 'opening-2', cashAccountId: 'cash-2', type: 'OpeningBalance', amount: { amount: 0, currency: 'INR' }, effectiveAt: '2026-02-01T00:00:00.000Z', recordedAt: '2026-02-01T00:00:00.000Z', openingBalanceSource: 'manual' });
        value.investmentTransactions = [{
            id: 'early-buy', accountId: 'broker-1', cashAccountId: 'cash-2', type: 'Purchase',
            date: '2026-01-15T00:00:00.000Z', recordedAt: '2026-01-15T00:00:00.000Z',
            cashAmount: { amount: -100, currency: 'INR' }
        }];
        expect(() => validateInvestmentCashCollections(value)).toThrow(/Linked investment transactions cannot predate/);
        value.investmentTransactions = [];
        value.investmentCashTransfers = [{
            id: 'early-transfer', sourceCashAccountId: 'cash-1', destinationCashAccountId: 'cash-2',
            amount: { amount: 10, currency: 'INR' },
            effectiveAt: '2026-01-15T00:00:00.000Z', recordedAt: '2026-01-15T00:00:00.000Z'
        }];
        expect(() => validateInvestmentCashCollections(value)).toThrow(/Cash transfers cannot predate/);
    });
});

describe('investment cash validation memoization (Wave L3)', () => {
    it('reuses the result for frozen constituents and recomputes after an edit', async () => {
        const { deepFreeze } = await import('./workspace-snapshot.js');
        const value = fixture();
        for (const key of Object.keys(value)) deepFreeze(value[key]);
        const first = validateInvestmentCashCollections(value);
        expect(validateInvestmentCashCollections({ ...value })).toBe(first);
        expect(Object.isFrozen(first.investmentCashMovements)).toBe(true);
        const edited = {
            ...value,
            investmentCashMovements: deepFreeze(value.investmentCashMovements.map((item) =>
                item.id === 'contribution'
                    ? { ...item, amount: { amount: 750.25, currency: 'INR' } }
                    : item)),
        };
        const after = validateInvestmentCashCollections(edited);
        expect(after).not.toBe(first);
        expect(after.investmentCashMovements[1].amount.amount).toBe(750.25);
        expect(first.investmentCashMovements[1].amount.amount).toBe(500);
    });

    it('malformed frozen cash collections fail closed on every call', async () => {
        const { deepFreeze } = await import('./workspace-snapshot.js');
        const value = fixture();
        for (const key of Object.keys(value)) deepFreeze(value[key]);
        const malformed = {
            ...value,
            investmentCashMovements: deepFreeze(value.investmentCashMovements.map((item) =>
                item.id === 'contribution'
                    ? { ...item, amount: { amount: -500, currency: 'INR' } }
                    : item)),
        };
        expect(() => validateInvestmentCashCollections(malformed)).toThrow(/contribution must increase/i);
        expect(() => validateInvestmentCashCollections(malformed)).toThrow(/contribution must increase/i);
    });
});
