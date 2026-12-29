import { describe, expect, it } from 'vitest';

import { Identifier } from '@pfo/core';
import {
    Currency,
    InvestmentAccount,
    InvestmentAccountType,
    InvestmentInstrument,
    InvestmentTransaction,
    InvestmentTransactionType,
    InvestmentType,
    Money,
} from '@pfo/models';

import {
    createInvestmentLedgerReconciliationReport,
    renderInvestmentLedgerReconciliationReportHtml,
    validateInvestmentLedgerReconciliationReport,
    type InvestmentLedgerReconciliationReportData,
} from '../src/InvestmentLedgerReconciliationReport.js';

const asOf = new Date('2026-03-01T00:00:00.000Z');
const generatedAt = new Date('2026-03-01T09:00:00.000Z');
const sourceName = 'Synthetic reconciliation check';

function account(id = 'account-1'): InvestmentAccount {
    return new InvestmentAccount(
        Identifier.create(id),
        `Account ${id}`,
        InvestmentAccountType.Brokerage,
        Currency.INR,
        'Synthetic Bank',
    );
}

function instrument(id = 'instrument-1'): InvestmentInstrument {
    return new InvestmentInstrument(
        Identifier.create(id),
        `Instrument ${id}`,
        InvestmentType.Equity,
        Currency.INR,
        { symbol: 'SYNTH' },
    );
}

function purchase(id: string, overrides: Record<string, unknown> = {}): InvestmentTransaction {
    return new InvestmentTransaction({
        id: Identifier.create(id),
        accountId: 'account-1',
        instrumentId: 'instrument-1',
        type: InvestmentTransactionType.Purchase,
        quantity: 10,
        unitPrice: new Money(100, Currency.INR),
        cashAmount: new Money(-1_000, Currency.INR),
        date: new Date('2026-01-15T00:00:00.000Z'),
        recordedAt: new Date('2026-01-15T00:00:00.000Z'),
        ...overrides,
    });
}

function dividend(id: string): InvestmentTransaction {
    return new InvestmentTransaction({
        id: Identifier.create(id),
        accountId: 'account-1',
        instrumentId: 'instrument-1',
        type: InvestmentTransactionType.Dividend,
        cashAmount: new Money(250, Currency.INR),
        date: new Date('2026-02-01T00:00:00.000Z'),
        recordedAt: new Date('2026-02-01T00:00:00.000Z'),
    });
}

function baseInput(
    overrides: Record<string, unknown> = {},
): Parameters<typeof createInvestmentLedgerReconciliationReport>[0] {
    return {
        transactions: [purchase('tx-1'), dividend('tx-2')],
        accounts: [account()],
        instruments: [instrument()],
        valuations: [
            {
                instrumentId: 'instrument-1',
                price: new Money(110, Currency.INR),
                asOf: new Date('2026-02-15T00:00:00.000Z'),
                recordedAt: new Date('2026-02-15T00:00:00.000Z'),
                sourceType: 'manual',
                sourceName: 'Synthetic valuation',
            },
        ],
        asOf,
        generatedAt,
        sourceName,
        expectedHoldings: [
            {
                accountId: 'account-1',
                instrumentId: 'instrument-1',
                quantity: 10,
                costBasisPaise: 100_000,
                currency: Currency.INR,
            },
        ],
        expectedCash: [
            {
                accountId: 'account-1',
                currency: Currency.INR,
                openingBalancePaise: 500_000,
                expectedBalancePaise: 425_000,
            },
        ],
        ...overrides,
    };
}

describe('canonical action and correction reconciliation', () => {
    const date = new Date('2026-02-01');
    const action = { instrumentId: 'instrument-1', eventId: 'action', date, recordedAt: date };
    const dividendAction = { ...action, kind: 'dividend', amountPerShareMinorUnits: 500 };
    const rights = {
        ...action, kind: 'rights', accountId: 'account-1', ratio: 1,
        recordDate: new Date('2026-01-20'), exercisedQuantity: 5, subscriptionPriceMinorUnits: 5_000,
    };
    const cash = (openingBalancePaise: number, expectedBalancePaise: number): Array<{ accountId: string; currency: Currency; openingBalancePaise: number; expectedBalancePaise: number }> => [{
        accountId: 'account-1', currency: Currency.INR, openingBalancePaise, expectedBalancePaise,
    }];
    const holding = (quantity: number, costBasisPaise: number): Array<{ accountId: string; instrumentId: string; currency: Currency; quantity: number; costBasisPaise: number }> => [{
        accountId: 'account-1', instrumentId: 'instrument-1', currency: Currency.INR, quantity, costBasisPaise,
    }];
    const sale = (id: string, quantity: number): InvestmentTransaction => purchase(id, {
        type: InvestmentTransactionType.Sale, quantity, cashAmount: new Money(60 * quantity),
        unitPrice: new Money(60), date: new Date('2026-02-10'), recordedAt: new Date('2026-02-10'),
    });

    it.each([{ kind: 'split', ratio: 2 }, { kind: 'bonus', ratio: 1 }])(
        'permits disposal of every share after a $kind', (terms) => {
            const report = createInvestmentLedgerReconciliationReport(baseInput({
                transactions: [purchase('buy'), sale('sell', 20)], corporateActions: [{ ...action, ...terms }],
                expectedHoldings: holding(0, 0), expectedCash: cash(0, 20_000),
            }));
            expect(report.status).toBe('reconciled');
            expect(report.holdings[0]?.ledgerQuantity).toBe(0);
        },
    );

    it('uses the corrected sale quantity even when the original sale alone would oversell', () => {
        const correction = purchase('correction', {
            quantity: 2, unitPrice: new Money(60), cashAmount: new Money(-120),
            correctionOfTransactionId: 'sale', provenance: { source: 'reconciliation-proposal', sourceId: 'review' },
            date: new Date('2026-02-10'), recordedAt: new Date('2026-02-12'),
        });
        const report = createInvestmentLedgerReconciliationReport(baseInput({
            transactions: [purchase('buy'), sale('sale', 12), correction],
            expectedHoldings: holding(0, 0), expectedCash: cash(100_000, 60_000),
        }));
        expect(report.status).toBe('reconciled');
    });

    it('preserves all oversell diagnostics against the actual post-split quantity', () => {
        const report = createInvestmentLedgerReconciliationReport(baseInput({
            transactions: [purchase('buy'), sale('sell-a', 6), sale('sell-b', 7)],
            corporateActions: [{ ...action, kind: 'split', ratio: 0.5 }],
        }));
        expect(report.positionsAvailable).toBe(false);
        expect(report.findings.filter((row) => row.kind === 'oversold-position')).toMatchObject([
            { transactionIds: ['sell-a'], expectedQuantity: 5, actualQuantity: 6 },
            { transactionIds: ['sell-b'], expectedQuantity: 5, actualQuantity: 7 },
        ]);
    });

    it('credits dividend cash once and excludes actions recorded after the cutoff', () => {
        const report = createInvestmentLedgerReconciliationReport(baseInput({
            transactions: [purchase('buy')], corporateActions: [dividendAction, {
                ...dividendAction, eventId: 'later', date: new Date('2026-02-18'), recordedAt: new Date('2026-03-02'),
            }], expectedCash: cash(100_000, 5_000),
        }));
        expect(report.status).toBe('reconciled');
        expect(report.cash[0]?.ledgerCashPaise).toBe(-95_000);
    });

    it('discloses a possible duplicate dividend without silently dropping either credit', () => {
        const report = createInvestmentLedgerReconciliationReport(baseInput({
            corporateActions: [{ ...dividendAction, amountPerShareMinorUnits: 2_500 }],
        }));
        expect(report.cash[0]).toMatchObject({ ledgerCashPaise: -50_000, status: 'mismatch' });
        expect(report.disclosures?.join(' ')).toMatch(/possible duplicate dividend.*tx-2/i);
    });

    it.each([0, 750])('accounts for subscription and %i paise of renunciation proceeds', (proceeds) => {
        const report = createInvestmentLedgerReconciliationReport(baseInput({
            transactions: [purchase('buy')], corporateActions: [{
                ...rights, renouncedQuantity: proceeds > 0 ? 3 : 0, renouncedProceedsMinorUnits: proceeds,
            }],
            expectedHoldings: holding(15, 125_000), expectedCash: cash(125_000, proceeds),
        }));
        expect(report.status).toBe('reconciled');
        expect(report.cash[0]?.ledgerCashPaise).toBe(-125_000 + proceeds);
    });

    it('withholds cash instead of claiming a transaction-only match after failed rights replay', () => {
        const report = createInvestmentLedgerReconciliationReport(baseInput({
            corporateActions: [{ ...rights, exercisedQuantity: 11 }],
        }));
        expect(report.positionsAvailable).toBe(false);
        expect(report.cash).toEqual([]);
        expect(report.disclosures?.join(' ')).toContain('Cash comparison is unavailable');
    });
});

describe('createInvestmentLedgerReconciliationReport', () => {
    it('reports reconciled when FIFO holdings and projected cash both match', () => {
        const report = createInvestmentLedgerReconciliationReport(baseInput());

        expect(report.schemaVersion).toBe(1);
        expect(report.status).toBe('reconciled');
        expect(report.findingCount).toBe(0);
        expect(report.mismatchCount).toBe(0);
        expect(report.unmatchedCount).toBe(0);
        expect(report.ambiguousCount).toBe(0);
        expect(report.transactionCount).toBe(2);
        expect(report.inScopeTransactionCount).toBe(2);
        expect(report.excludedAfterAsOfCount).toBe(0);
        expect(report.positionsAvailable).toBe(true);
        expect(report.positionCount).toBe(1);
        expect(report.holdings).toHaveLength(1);
        expect(report.holdings[0]?.status).toBe('matched');
        expect(report.holdings[0]?.ledgerQuantity).toBe(10);
        expect(report.holdings[0]?.ledgerCostBasisPaise).toBe(100_000);
        expect(report.cash).toHaveLength(1);
        expect(report.cash[0]).toEqual({
            accountId: 'account-1',
            currency: 'INR',
            openingBalancePaise: 500_000,
            ledgerCashPaise: -75_000,
            projectedBalancePaise: 425_000,
            expectedBalancePaise: 425_000,
            differencePaise: 0,
            status: 'matched',
        });
        expect(report.asOf).toBe('2026-03-01T00:00:00.000Z');
    });

    it('reports a quantity mismatch with expected and actual quantities', () => {
        const report = createInvestmentLedgerReconciliationReport(
            baseInput({
                expectedHoldings: [
                    {
                        accountId: 'account-1',
                        instrumentId: 'instrument-1',
                        quantity: 9,
                        costBasisPaise: 100_000,
                        currency: Currency.INR,
                    },
                ],
            }),
        );

        expect(report.status).toBe('differences-found');
        expect(report.mismatchCount).toBe(1);
        expect(report.findings[0]?.kind).toBe('quantity-mismatch');
        expect(report.findings[0]?.category).toBe('mismatch');
        expect(report.findings[0]?.expectedQuantity).toBe(9);
        expect(report.findings[0]?.actualQuantity).toBe(10);
        expect(report.holdings[0]?.status).toBe('mismatch');
    });

    it('reports a cost-basis mismatch only beyond the 1-paise tolerance', () => {
        const withinTolerance = createInvestmentLedgerReconciliationReport(
            baseInput({
                expectedHoldings: [
                    {
                        accountId: 'account-1',
                        instrumentId: 'instrument-1',
                        quantity: 10,
                        costBasisPaise: 99_999,
                        currency: Currency.INR,
                    },
                ],
            }),
        );
        expect(withinTolerance.status).toBe('reconciled');

        const beyondTolerance = createInvestmentLedgerReconciliationReport(
            baseInput({
                expectedHoldings: [
                    {
                        accountId: 'account-1',
                        instrumentId: 'instrument-1',
                        quantity: 10,
                        costBasisPaise: 99_998,
                        currency: Currency.INR,
                    },
                ],
            }),
        );
        expect(beyondTolerance.status).toBe('differences-found');
        expect(beyondTolerance.findings[0]?.kind).toBe('cost-basis-mismatch');
        expect(beyondTolerance.findings[0]?.expectedPaise).toBe(99_998);
        expect(beyondTolerance.findings[0]?.actualPaise).toBe(100_000);
    });

    it('reports a cash mismatch with the projected and expected balances', () => {
        const report = createInvestmentLedgerReconciliationReport(
            baseInput({
                expectedCash: [
                    {
                        accountId: 'account-1',
                        currency: Currency.INR,
                        openingBalancePaise: 500_000,
                        expectedBalancePaise: 425_100,
                    },
                ],
            }),
        );

        expect(report.status).toBe('differences-found');
        expect(report.findings.some((finding) => finding.kind === 'cash-mismatch')).toBe(true);
        const cashFinding = report.findings.find((finding) => finding.kind === 'cash-mismatch');
        expect(cashFinding?.expectedPaise).toBe(425_100);
        expect(cashFinding?.actualPaise).toBe(425_000);
        expect(report.cash[0]?.differencePaise).toBe(-100);
        expect(report.cash[0]?.status).toBe('mismatch');
    });

    it('reports a ledger position with no expected holding and vice versa', () => {
        const missing = createInvestmentLedgerReconciliationReport(
            baseInput({ expectedHoldings: [] }),
        );
        expect(
            missing.findings.some((finding) => finding.kind === 'missing-expected-holding'),
        ).toBe(true);
        expect(missing.holdings[0]?.status).toBe('missing-expected');

        const unexpected = createInvestmentLedgerReconciliationReport(
            baseInput({
                transactions: [],
                expectedHoldings: [
                    {
                        accountId: 'account-1',
                        instrumentId: 'instrument-1',
                        quantity: 5,
                        costBasisPaise: 50_000,
                        currency: Currency.INR,
                    },
                ],
                expectedCash: [
                    {
                        accountId: 'account-1',
                        currency: Currency.INR,
                        openingBalancePaise: 0,
                        expectedBalancePaise: 0,
                    },
                ],
            }),
        );
        expect(
            unexpected.findings.some((finding) => finding.kind === 'unexpected-expected-holding'),
        ).toBe(true);
        expect(unexpected.holdings[0]?.status).toBe('unexpected-expected');

        const zeroExpected = createInvestmentLedgerReconciliationReport(
            baseInput({
                transactions: [],
                expectedHoldings: [
                    {
                        accountId: 'account-1',
                        instrumentId: 'instrument-1',
                        quantity: 0,
                        currency: Currency.INR,
                    },
                ],
                expectedCash: [
                    {
                        accountId: 'account-1',
                        currency: Currency.INR,
                        openingBalancePaise: 0,
                        expectedBalancePaise: 0,
                    },
                ],
            }),
        );
        expect(zeroExpected.status).toBe('reconciled');
    });

    it('reports missing expected cash when the ledger has cash but no projection does', () => {
        const report = createInvestmentLedgerReconciliationReport(baseInput({ expectedCash: [] }));

        expect(report.findings.some((finding) => finding.kind === 'missing-expected-cash')).toBe(
            true,
        );
        expect(report.cash[0]?.status).toBe('missing-expected');
    });

    it('reports unknown references as unmatched and makes holdings unavailable while cash still runs', () => {
        const report = createInvestmentLedgerReconciliationReport(
            baseInput({
                transactions: [
                    purchase('tx-1'),
                    purchase('tx-unknown', { accountId: 'account-9' }),
                ],
            }),
        );

        expect(report.status).toBe('differences-found');
        expect(report.unmatchedCount).toBeGreaterThan(0);
        expect(report.findings.some((finding) => finding.kind === 'unmatched-transaction')).toBe(
            true,
        );
        expect(report.positionsAvailable).toBe(false);
        expect(report.positionsUnavailableReason).toMatch(/unknown account/);
        expect(report.holdings).toEqual([]);
        expect(report.positionCount).toBe(0);
        // Cash comparison still runs for the known account.
        expect(report.cash.some((row) => row.accountId === 'account-1')).toBe(true);
    });

    it('reports an oversold sale and makes holdings unavailable', () => {
        const oversold = new InvestmentTransaction({
            id: Identifier.create('tx-sale'),
            accountId: 'account-1',
            instrumentId: 'instrument-1',
            type: InvestmentTransactionType.Sale,
            quantity: 11,
            unitPrice: new Money(100, Currency.INR),
            cashAmount: new Money(1_100, Currency.INR),
            date: new Date('2026-02-10T00:00:00.000Z'),
            recordedAt: new Date('2026-02-10T00:00:00.000Z'),
        });
        const report = createInvestmentLedgerReconciliationReport(
            baseInput({
                transactions: [purchase('tx-1'), oversold],
                expectedCash: [
                    {
                        accountId: 'account-1',
                        currency: Currency.INR,
                        openingBalancePaise: 0,
                        expectedBalancePaise: 10_000,
                    },
                ],
            }),
        );

        expect(report.findings.some((finding) => finding.kind === 'oversold-position')).toBe(true);
        expect(report.positionsAvailable).toBe(false);
        expect(report.positionsUnavailableReason).toMatch(/exceed the FIFO position/);
        expect(report.cash[0]?.status).toBe('matched');
    });

    it('reports duplicated and unresolvable expected entries as ambiguous, never assigning them', () => {
        const report = createInvestmentLedgerReconciliationReport(
            baseInput({
                expectedHoldings: [
                    {
                        accountId: 'account-1',
                        instrumentId: 'instrument-1',
                        quantity: 10,
                        costBasisPaise: 100_000,
                        currency: Currency.INR,
                    },
                    {
                        accountId: 'account-1',
                        instrumentId: 'instrument-1',
                        quantity: 10,
                        costBasisPaise: 100_000,
                        currency: Currency.INR,
                    },
                    {
                        accountId: 'account-1',
                        instrumentId: 'instrument-9',
                        quantity: 1,
                        currency: Currency.INR,
                    },
                ],
                expectedCash: [
                    {
                        accountId: 'account-1',
                        currency: Currency.INR,
                        openingBalancePaise: 500_000,
                        expectedBalancePaise: 425_000,
                    },
                    {
                        accountId: 'account-9',
                        currency: Currency.INR,
                        openingBalancePaise: 0,
                        expectedBalancePaise: 0,
                    },
                ],
            }),
        );

        expect(report.ambiguousCount).toBe(3);
        expect(report.findings.every((finding) => finding.category === 'ambiguous')).toBe(true);
        expect(report.holdings[0]?.status).toBe('matched');
        expect(report.cash[0]?.status).toBe('matched');
    });

    it('excludes transactions after the as-of cutoff and counts them', () => {
        const future = purchase('tx-future', {
            date: new Date('2026-04-01T00:00:00.000Z'),
            recordedAt: new Date('2026-04-01T00:00:00.000Z'),
        });
        const report = createInvestmentLedgerReconciliationReport(
            baseInput({ transactions: [purchase('tx-1'), dividend('tx-2'), future] }),
        );

        expect(report.status).toBe('reconciled');
        expect(report.transactionCount).toBe(3);
        expect(report.inScopeTransactionCount).toBe(2);
        expect(report.excludedAfterAsOfCount).toBe(1);
    });

    it('reports a non-whole-paise cash amount instead of rounding it', () => {
        const fractional = new InvestmentTransaction({
            id: Identifier.create('tx-frac'),
            accountId: 'account-1',
            instrumentId: 'instrument-1',
            type: InvestmentTransactionType.Dividend,
            cashAmount: new Money(100.005, Currency.INR),
            date: new Date('2026-02-05T00:00:00.000Z'),
            recordedAt: new Date('2026-02-05T00:00:00.000Z'),
        });
        const report = createInvestmentLedgerReconciliationReport(
            baseInput({
                transactions: [fractional],
                expectedHoldings: [],
                expectedCash: [
                    {
                        accountId: 'account-1',
                        currency: Currency.INR,
                        openingBalancePaise: 0,
                        expectedBalancePaise: 0,
                    },
                ],
            }),
        );

        expect(report.findings.some((finding) => finding.kind === 'non-whole-paise-amount')).toBe(
            true,
        );
        expect(report.cash[0]?.ledgerCashPaise).toBe(0);
    });

    it('never corrects: the input transactions are unchanged after a differences-found report', () => {
        const transactions = [purchase('tx-1'), dividend('tx-2')];
        const report = createInvestmentLedgerReconciliationReport(
            baseInput({
                transactions,
                expectedCash: [
                    {
                        accountId: 'account-1',
                        currency: Currency.INR,
                        openingBalancePaise: 500_000,
                        expectedBalancePaise: 1,
                    },
                ],
            }),
        );

        expect(report.status).toBe('differences-found');
        expect(transactions[0]?.cashAmount.amount).toBe(-1_000);
        expect(transactions[1]?.cashAmount.amount).toBe(250);
        expect(report).not.toHaveProperty('ledger');
        expect(report).not.toHaveProperty('correctedTransactions');
    });

    it('does not confuse account/instrument pairs that only collide under a separator join', () => {
        // Account "A" with instrument "B\nC" and account "A\nB" with
        // instrument "C" are distinct holdings. The holdings and cash
        // keys used to join them with "\n" and collapse both pairs into
        // one; they now use unambiguous JSON-array keys.
        const report = createInvestmentLedgerReconciliationReport(
            baseInput({
                transactions: [
                    purchase('tx-1', { accountId: 'A', instrumentId: 'B\nC' }),
                    purchase('tx-2', {
                        accountId: 'A\nB',
                        instrumentId: 'C',
                        quantity: 5,
                        unitPrice: new Money(100, Currency.INR),
                        cashAmount: new Money(-500, Currency.INR),
                    }),
                ],
                accounts: [account('A'), account('A\nB')],
                instruments: [instrument('B\nC'), instrument('C')],
                valuations: [
                    {
                        instrumentId: 'B\nC',
                        price: new Money(110, Currency.INR),
                        asOf: new Date('2026-02-15T00:00:00.000Z'),
                        recordedAt: new Date('2026-02-15T00:00:00.000Z'),
                        sourceType: 'manual',
                        sourceName: 'Synthetic valuation',
                    },
                    {
                        instrumentId: 'C',
                        price: new Money(110, Currency.INR),
                        asOf: new Date('2026-02-15T00:00:00.000Z'),
                        recordedAt: new Date('2026-02-15T00:00:00.000Z'),
                        sourceType: 'manual',
                        sourceName: 'Synthetic valuation',
                    },
                ],
                expectedHoldings: [
                    {
                        accountId: 'A',
                        instrumentId: 'B\nC',
                        quantity: 10,
                        costBasisPaise: 100_000,
                        currency: Currency.INR,
                    },
                    {
                        accountId: 'A\nB',
                        instrumentId: 'C',
                        quantity: 5,
                        costBasisPaise: 50_000,
                        currency: Currency.INR,
                    },
                ],
                expectedCash: [
                    {
                        accountId: 'A',
                        currency: Currency.INR,
                        openingBalancePaise: 0,
                        expectedBalancePaise: -100_000,
                    },
                    {
                        accountId: 'A\nB',
                        currency: Currency.INR,
                        openingBalancePaise: 0,
                        expectedBalancePaise: -50_000,
                    },
                ],
            }),
        );

        expect(report.status).toBe('reconciled');
        expect(report.holdings).toHaveLength(2);
        expect(report.cash).toHaveLength(2);
        expect(report.findingCount).toBe(0);
    });
});

describe('renderInvestmentLedgerReconciliationReportHtml', () => {
    it('renders the reconciled state and escapes injected text', () => {
        const html = renderInvestmentLedgerReconciliationReportHtml(
            createInvestmentLedgerReconciliationReport(
                baseInput({ sourceName: 'Check <script>alert(1)</script>' }),
            ),
        );

        expect(html).toContain('Reconciled.');
        expect(html).not.toContain('<script>alert(1)</script>');
        expect(html).toContain('&lt;script&gt;');
    });

    it('renders findings and states that nothing was corrected', () => {
        const html = renderInvestmentLedgerReconciliationReportHtml(
            createInvestmentLedgerReconciliationReport(
                baseInput({
                    expectedCash: [
                        {
                            accountId: 'account-1',
                            currency: Currency.INR,
                            openingBalancePaise: 500_000,
                            expectedBalancePaise: 1,
                        },
                    ],
                }),
            ),
        );

        expect(html).toContain('Differences found');
        expect(html).toContain('cash-mismatch');
        expect(html).toContain('nothing was corrected');
    });

    it('rejects a tampered report that claims reconciled while listing findings', () => {
        const report = createInvestmentLedgerReconciliationReport(
            baseInput({
                expectedCash: [
                    {
                        accountId: 'account-1',
                        currency: Currency.INR,
                        openingBalancePaise: 500_000,
                        expectedBalancePaise: 1,
                    },
                ],
            }),
        );
        const tampered: InvestmentLedgerReconciliationReportData = {
            ...report,
            status: 'reconciled',
        };

        expect(() => renderInvestmentLedgerReconciliationReportHtml(tampered)).toThrow(
            /differences-found when findings exist/,
        );

        const tamperedCounts: InvestmentLedgerReconciliationReportData = {
            ...report,
            mismatchCount: 99,
        };
        expect(() => renderInvestmentLedgerReconciliationReportHtml(tamperedCounts)).toThrow(
            /mismatchCount must equal/,
        );
    });
});

describe('Transfer and Deposit reconciliation (Mission 9, S7)', () => {
    function deposit(id: string): InvestmentTransaction {
        return new InvestmentTransaction({
            id: Identifier.create(id),
            accountId: 'account-1',
            instrumentId: '',
            type: InvestmentTransactionType.Deposit,
            cashAmount: new Money(5_000, Currency.INR),
            date: new Date('2026-01-10T00:00:00.000Z'),
            recordedAt: new Date('2026-01-10T00:00:00.000Z'),
            provenance: { source: 'manual' },
        });
    }
    function transfer(id: string, quantity: number, destination = 'account-2'): InvestmentTransaction {
        return new InvestmentTransaction({
            id: Identifier.create(id),
            accountId: 'account-1',
            instrumentId: 'instrument-1',
            type: InvestmentTransactionType.Transfer,
            quantity,
            destinationAccountId: destination,
            cashAmount: new Money(0, Currency.INR),
            date: new Date('2026-02-10T00:00:00.000Z'),
            recordedAt: new Date('2026-02-10T00:00:00.000Z'),
        });
    }

    it('reconciles holdings across a Transfer and cash including a Deposit', () => {
        const report = createInvestmentLedgerReconciliationReport(baseInput({
            transactions: [purchase('tx-1'), dividend('tx-2'), deposit('tx-3'), transfer('tx-4', 4)],
            accounts: [account(), account('account-2')],
            expectedHoldings: [
                { accountId: 'account-1', instrumentId: 'instrument-1', quantity: 6, costBasisPaise: 60_000, currency: Currency.INR },
                { accountId: 'account-2', instrumentId: 'instrument-1', quantity: 4, costBasisPaise: 40_000, currency: Currency.INR },
            ],
            expectedCash: [{
                accountId: 'account-1', currency: Currency.INR,
                openingBalancePaise: 500_000, expectedBalancePaise: 925_000,
            }],
        }));
        expect(report.status).toBe('reconciled');
        expect(report.findingCount).toBe(0);
        expect(report.holdings).toHaveLength(2);
    });

    it('flags a Transfer exceeding the available position as oversold', () => {
        const report = createInvestmentLedgerReconciliationReport(baseInput({
            transactions: [purchase('tx-1'), transfer('tx-4', 11)],
            accounts: [account(), account('account-2')],
        }));
        expect(report.positionsAvailable).toBe(false);
        const finding = report.findings.find((item) => item.kind === 'oversold-position');
        expect(finding?.reason).toMatch(/Transfer "tx-4" of 11 exceeds/);
    });

    it('flags a Transfer to an unknown destination as unmatched, not unknown instrument', () => {
        const report = createInvestmentLedgerReconciliationReport(baseInput({
            transactions: [purchase('tx-1'), deposit('tx-3'), transfer('tx-4', 4, 'account-ghost')],
            accounts: [account(), account('account-2')],
        }));
        const unmatched = report.findings.filter((item) => item.kind === 'unmatched-transaction');
        expect(unmatched).toHaveLength(1);
        expect(unmatched[0]?.reason).toMatch(/unknown destination account "account-ghost"/);
        expect(report.findings.some((item) => /unknown instrument ""/.test(item.reason))).toBe(false);
    });

    it('discloses the owner-confirmed bonus zero-cost basis rule only when an in-scope bonus is present', () => {
        const bonus = {
            instrumentId: 'instrument-1', kind: 'bonus' as const, ratio: 1,
            date: new Date('2026-02-01T00:00:00.000Z'),
            recordedAt: new Date('2026-02-01T00:00:00.000Z'),
            eventId: 'bonus-1',
        };
        // 10 purchased + 10 bonus = 20 units; cost basis unchanged.
        const withBonus = createInvestmentLedgerReconciliationReport(baseInput({
            corporateActions: [bonus],
            expectedHoldings: [{
                accountId: 'account-1', instrumentId: 'instrument-1',
                quantity: 20, costBasisPaise: 100_000, currency: Currency.INR,
            }],
        }));
        expect(withBonus.status).toBe('reconciled');
        expect(withBonus.disclosures?.join(' ')).toContain(
            'zero cost basis (owner-confirmed rule 2A',
        );
        expect(withBonus.disclosures?.join(' ')).toContain('not an assumption');
        const html = renderInvestmentLedgerReconciliationReportHtml(withBonus);
        expect(html).toContain('Disclosures');
        expect(html).toContain('owner-confirmed rule 2A');

        // No bonus supplied: no disclosure field, nothing rendered.
        const withoutBonus = createInvestmentLedgerReconciliationReport(baseInput());
        expect(withoutBonus.disclosures).toBeUndefined();
        expect(renderInvestmentLedgerReconciliationReportHtml(withoutBonus))
            .not.toContain('owner-confirmed rule 2A');

        // A bonus after the as-of date is not applied, so not disclosed.
        const futureBonus = createInvestmentLedgerReconciliationReport(baseInput({
            corporateActions: [{
                ...bonus,
                date: new Date('2026-04-01T00:00:00.000Z'),
                recordedAt: new Date('2026-04-01T00:00:00.000Z'),
            }],
        }));
        expect(futureBonus.disclosures).toBeUndefined();

        // Validator refuses malformed disclosures.
        expect(() => {
            validateInvestmentLedgerReconciliationReport({
                ...withBonus, disclosures: [''],
            });
        }).toThrow(/disclosures must be an array of non-empty strings/);
    });
});
