import { describe, expect, it } from 'vitest';

import { buildTaxLotReport, formatMinorUnits, formatPaise, sessionTaxRuleSet } from '../investment-tax-lots.js';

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
    it('rights evidence fields reach the engine (audit P1-1)', () => {
        const report = buildTaxLotReport({
            accounts, instruments,
            transactions: [transactions[0]],
            valuations: [],
            asOfDate: new Date('2026-12-19T00:00:00.000Z'),
            corporateActions: [{
                instrumentId: 'inst-1', kind: 'rights', ratio: 0.5,
                accountId: 'acc-1', exercisedQuantity: 3,
                subscriptionPriceMinorUnits: 8000,
                renouncedQuantity: 1, renouncedProceedsMinorUnits: 1500,
                recordDate: '2024-02-01T00:00:00.000Z',
                date: '2024-03-01T00:00:00.000Z', recordedAt: '2024-03-02T00:00:00.000Z',
                eventId: 'rights-1', evidenceId: 'ev-rights-1',
            }],
        });
        const lot = report.lots.find((entry) => entry.unitCostPaise === 8000);
        expect(lot?.remainingQuantity).toBe(3);
        expect(lot?.remainingCostBasisPaise).toBe(24000);
        expect(report.warnings.join(' ')).toContain('renounced 1 entitlement');
        // Drilldown: partial exercise/renounce/lapse reconciles to
        // the record-date entitlement and names its evidence.
        expect(report.rightsEvents[0]).toMatchObject({
            evidenceId: 'ev-rights-1', recordQuantity: 10, entitlementQuantity: 5,
            exercisedQuantity: 3, renouncedQuantity: 1, lapsedQuantity: 1,
            subscriptionCostPaise: 24000, renouncedProceedsPaise: 1500, lotId: lot?.lotId,
        });
        expect(lot).toMatchObject({ sourceKind: 'rights', evidenceId: 'ev-rights-1' });
        expect(report.summary.rightsRenunciationProceedsPaise).toBe(1500);
    });

    it('correctionOfTransactionId reaches the transaction entity', () => {
        // A negative Dividend amount correction is only admissible
        // with the correction link + reconciliation provenance; if
        // the adapter dropped the link this would throw.
        const report = buildTaxLotReport({
            accounts, instruments,
            transactions: [
                transactions[0],
                {
                    id: 'tx-div', accountId: 'acc-1', instrumentId: 'inst-1', type: 'Dividend',
                    cashAmount: { amount: 500, currency: 'INR' },
                    date: '2024-06-01T00:00:00.000Z', recordedAt: '2024-06-01T00:00:00.000Z',
                },
                {
                    id: 'tx-div-correction', accountId: 'acc-1', instrumentId: 'inst-1', type: 'Dividend',
                    cashAmount: { amount: -100, currency: 'INR' },
                    date: '2024-06-01T00:00:00.000Z', recordedAt: '2024-06-02T00:00:00.000Z',
                    provenance: { source: 'reconciliation-proposal', sourceId: 'proposal-1' },
                    correctionOfTransactionId: 'tx-div',
                },
            ],
            valuations: [],
            asOfDate: new Date('2026-12-19T00:00:00.000Z'),
        });
        expect(report.summary.dividendIncomePaise).toBe(40000);
        expect(report.dividendEvents.map((event) => event.amountPaise)).toEqual([50000, -10000]);
        expect(report.summary.currency).toBe('INR');
        expect(formatMinorUnits(50000, 'USD')).toBe('USD 500.00');
        expect(formatMinorUnits(null, 'USD')).toBe('Unavailable');
    });
});
