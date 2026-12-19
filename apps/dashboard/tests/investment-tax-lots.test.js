import { describe, expect, it } from 'vitest';

import { buildTaxLotReport, formatPaise, sessionTaxRuleSet } from '../investment-tax-lots.js';

const accounts = [{ id: 'acc-1', name: 'Brokerage', currency: 'INR' }];
const instruments = [{ id: 'inst-1', name: 'Example Equity', type: 'Equity', currency: 'INR' }];
const transactions = [
    {
        id: 'tx-buy', accountId: 'acc-1', instrumentId: 'inst-1', type: 'Purchase',
        cashAmount: { amount: -1000, currency: 'INR' },
        date: '2024-01-01T00:00:00.000Z', recordedAt: '2024-01-01T00:00:00.000Z',
        quantity: 10, unitPrice: { amount: 100, currency: 'INR' },
    },
    {
        id: 'tx-sell', accountId: 'acc-1', instrumentId: 'inst-1', type: 'Sale',
        cashAmount: { amount: 600, currency: 'INR' },
        date: '2026-01-10T00:00:00.000Z', recordedAt: '2026-01-10T00:00:00.000Z',
        quantity: 4, unitPrice: { amount: 150, currency: 'INR' },
    },
];

describe('dashboard tax lots adapter (Mission 10 B)', () => {
    it('delegates to canonical engine with exact paise', () => {
        const report = buildTaxLotReport({
            accounts, instruments, transactions, valuations: [],
            asOfDate: new Date('2026-12-19T00:00:00.000Z'),
        });
        expect(report.summary.realizedLongTermPaise).toBe(20000);
        expect(report.unrealized[0]?.quantity).toBe(6);
        expect(report.ruleSet.status).toBe('assumption-requires-owner-confirmation');
    });

    it('session thresholds reclassify and stay labelled assumptions', () => {
        const report = buildTaxLotReport({
            accounts, instruments, transactions, valuations: [],
            asOfDate: new Date('2026-12-19T00:00:00.000Z'),
            taxRules: sessionTaxRuleSet({ equityDays: 1000, otherDays: 1000 }),
        });
        expect(report.summary.realizedShortTermPaise).toBe(20000);
        expect(() => sessionTaxRuleSet({ equityDays: -1, otherDays: 730 })).toThrow(/whole number/);
    });

    it('formats paise exactly and unavailable explicitly', () => {
        expect(formatPaise(123456)).toBe('₹1,234.56');
        expect(formatPaise(-500)).toBe('-₹5.00');
        expect(formatPaise(null)).toBe('Unavailable');
    });
});
