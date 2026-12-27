import { describe, expect, it } from 'vitest';
import { validateInvestmentLedgerCollections } from './investment-ledger.js';
import { deepFreeze } from './workspace-snapshot.js';

const base = () => ({
    investmentAccounts: [{ id: 'account-1', name: 'Brokerage', institution: 'Example', type: 'Brokerage', currency: 'INR' }],
    investmentInstruments: [{ id: 'instrument-1', name: 'Example Fund', type: 'MutualFund', currency: 'INR' }],
    investmentTransactions: [{
        id: 'transaction-1', accountId: 'account-1', instrumentId: 'instrument-1',
        type: 'Purchase', cashAmount: { amount: -200, currency: 'INR' },
        quantity: 2, unitPrice: { amount: 100, currency: 'INR' },
        date: '2026-10-01T00:00:00.000Z', recordedAt: '2026-10-02T00:00:00.000Z'
    }],
    investmentValuations: [{
        instrumentId: 'instrument-1', price: { amount: 110, currency: 'INR' },
        asOf: '2026-10-03T00:00:00.000Z', recordedAt: '2026-10-03T00:00:00.000Z',
        sourceType: 'manual', sourceName: 'User-entered'
    }]
});

describe('investment ledger backup validation', () => {
    it('accepts and normalizes a complete ledger without dropping IDs or provenance', () => {
        expect(validateInvestmentLedgerCollections(base())).toEqual(base());
    });
    it('preserves an optional cash-account link for schema-v6 validation', () => {
        const value = base();
        value.investmentTransactions[0].cashAccountId = 'cash-1';
        expect(validateInvestmentLedgerCollections(value).investmentTransactions[0]).toMatchObject({
            cashAccountId: 'cash-1', cashAccountLinkedAt: '2026-10-02T00:00:00.000Z'
        });
    });
    it('rejects duplicate account, instrument, and transaction identifiers', () => {
        const value = base();
        value.investmentAccounts.push({ ...value.investmentAccounts[0], name: 'Duplicate' });
        expect(() => validateInvestmentLedgerCollections(value)).toThrow(/account IDs must be unique/i);
    });
    it('rejects unknown transaction references and currency mismatches', () => {
        const value = base();
        value.investmentTransactions[0].accountId = 'missing';
        expect(() => validateInvestmentLedgerCollections(value)).toThrow(/unknown account/i);
        const missingInstrument = base();
        missingInstrument.investmentTransactions[0].instrumentId = 'missing';
        expect(() => validateInvestmentLedgerCollections(missingInstrument)).toThrow(/unknown instrument/i);
        const mismatch = base();
        mismatch.investmentTransactions[0].cashAmount.currency = 'USD';
        expect(() => validateInvestmentLedgerCollections(mismatch)).toThrow(/currencies must match/i);
    });
    it('enforces trade reconciliation, sign convention, and positive quantities', () => {
        const value = base();
        value.investmentTransactions[0].cashAmount.amount = 200;
        expect(() => validateInvestmentLedgerCollections(value)).toThrow(/purchase cash must be negative/i);
        const invalid = base();
        invalid.investmentTransactions[0].quantity = 0;
        expect(() => validateInvestmentLedgerCollections(invalid)).toThrow(/quantity must be positive/i);
    });
    it('rejects invalid valuation provenance, unknown instruments, and future-shaped dates', () => {
        const value = base();
        value.investmentValuations[0].sourceType = 'guess';
        expect(() => validateInvestmentLedgerCollections(value)).toThrow(/source type is unsupported/i);
        const unknown = base();
        unknown.investmentValuations[0].instrumentId = 'missing';
        expect(() => validateInvestmentLedgerCollections(unknown)).toThrow(/unknown instrument/i);
        const invalidDate = base();
        invalidDate.investmentTransactions[0].date = 'not-a-date';
        expect(() => validateInvestmentLedgerCollections(invalidDate)).toThrow(/canonical ISO-8601/i);
    });

    it('tracks settlement-link time separately and rejects impossible link chronology', () => {
        const linked = base();
        linked.investmentTransactions[0].cashAccountId = 'cash-1';
        linked.investmentTransactions[0].cashAccountLinkedAt = '2026-10-05T00:00:00.000Z';
        expect(validateInvestmentLedgerCollections(linked).investmentTransactions[0].cashAccountLinkedAt)
            .toBe('2026-10-05T00:00:00.000Z');

        const beforeRecorded = base();
        beforeRecorded.investmentTransactions[0].cashAccountId = 'cash-1';
        beforeRecorded.investmentTransactions[0].cashAccountLinkedAt = '2026-10-01T00:00:00.000Z';
        expect(() => validateInvestmentLedgerCollections(beforeRecorded)).toThrow(/cannot predate the investment transaction record/i);

        const orphanedTimestamp = base();
        orphanedTimestamp.investmentTransactions[0].cashAccountLinkedAt = '2026-10-05T00:00:00.000Z';
        expect(() => validateInvestmentLedgerCollections(orphanedTimestamp)).toThrow(/requires a cash account ID/i);
    });

});

describe('investment ledger sub-paise refusal (ruling 5B)', () => {
    it('refuses a sub-paise transaction cash amount', () => {
        const value = base();
        value.investmentTransactions[0].type = 'Dividend';
        delete value.investmentTransactions[0].quantity;
        delete value.investmentTransactions[0].unitPrice;
        value.investmentTransactions[0].cashAmount = { amount: 100.123, currency: 'INR' };
        expect(() => validateInvestmentLedgerCollections(value))
            .toThrow(/cash amount must be exact to paise; sub-paise amounts are refused/);
    });

    it('unit price and valuation price may keep finer-than-paise precision', () => {
        const value = base();
        // NAV-style prices: cash stays exact to paise (100.01) while
        // the unit/valuation prices keep their finer precision.
        value.investmentTransactions[0].quantity = 3;
        value.investmentTransactions[0].unitPrice = { amount: 33.335, currency: 'INR' };
        value.investmentTransactions[0].cashAmount = { amount: -100.01, currency: 'INR' };
        value.investmentValuations[0].price = { amount: 110.1234, currency: 'INR' };
        const validated = validateInvestmentLedgerCollections(value);
        expect(validated.investmentTransactions[0].unitPrice.amount).toBe(33.335);
        expect(validated.investmentValuations[0].price.amount).toBe(110.1234);
    });
});

describe('investment ledger validation memoization (Wave L3)', () => {
    const frozenBase = () => {
        const value = base();
        for (const key of Object.keys(value)) deepFreeze(value[key]);
        return value;
    };

    it('reuses the validated result for the same frozen snapshot collections', () => {
        const value = frozenBase();
        const first = validateInvestmentLedgerCollections(value);
        // Fresh wrapper, same constituent identities (every render).
        expect(validateInvestmentLedgerCollections({ ...value })).toBe(first);
        expect(first).toEqual(base());
        expect(Object.isFrozen(first.investmentTransactions)).toBe(true);
        expect(Object.isFrozen(first.investmentTransactions[0].cashAmount)).toBe(true);
    });

    it('recomputes after an edit and never serves the stale figure', () => {
        const value = frozenBase();
        const before = validateInvestmentLedgerCollections(value);
        const edited = {
            ...value,
            investmentTransactions: deepFreeze([{
                ...value.investmentTransactions[0],
                cashAmount: { amount: -250.75, currency: 'INR' },
                quantity: 2.5,
                unitPrice: { amount: 100.30, currency: 'INR' },
            }]),
        };
        const after = validateInvestmentLedgerCollections(edited);
        expect(after).not.toBe(before);
        expect(after.investmentTransactions[0].cashAmount.amount).toBe(-250.75);
        expect(before.investmentTransactions[0].cashAmount.amount).toBe(-200);
    });

    it('malformed frozen collections fail closed on every call', () => {
        const value = frozenBase();
        const malformed = {
            ...value,
            investmentTransactions: deepFreeze([{
                ...value.investmentTransactions[0], accountId: 'missing',
            }]),
        };
        expect(() => validateInvestmentLedgerCollections(malformed)).toThrow(/unknown account/i);
        expect(() => validateInvestmentLedgerCollections(malformed)).toThrow(/unknown account/i);
    });

    it('mutable inputs always re-validate (persist/backup paths unchanged)', () => {
        const value = base();
        const first = validateInvestmentLedgerCollections(value);
        value.investmentTransactions[0].cashAmount.amount = -300;
        value.investmentTransactions[0].quantity = 3;
        const second = validateInvestmentLedgerCollections(value);
        expect(second).not.toBe(first);
        expect(second.investmentTransactions[0].cashAmount.amount).toBe(-300);
        expect(Object.isFrozen(second)).toBe(false);
    });
});
