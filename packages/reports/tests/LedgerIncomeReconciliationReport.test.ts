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
    createLedgerIncomeReconciliationReport,
    parseLedgerIncomeReconciliationReport,
    renderLedgerIncomeReconciliationReportCsv,
    renderLedgerIncomeReconciliationReportHtml,
    serializeLedgerIncomeReconciliationReport,
    type ExpectedLedgerIncome,
    type LedgerIncomeReconciliationReportInput,
} from '../src/LedgerIncomeReconciliationReport.js';

const windowStart = new Date('2026-02-01T00:00:00.000Z');
const windowEnd = new Date('2026-02-28T23:59:59.999Z');
const generatedAt = new Date('2026-03-01T09:00:00.000Z');
const sourceName = 'Synthetic income reconciliation';

function account(id = 'account-1'): InvestmentAccount {
    return new InvestmentAccount(
        Identifier.create(id),
        `Account ${id}`,
        InvestmentAccountType.Brokerage,
        Currency.INR,
        'Synthetic Bank',
    );
}

function instrument(id = 'instrument-1', symbol = 'INFY'): InvestmentInstrument {
    return new InvestmentInstrument(
        Identifier.create(id),
        `Instrument ${id}`,
        InvestmentType.Equity,
        Currency.INR,
        { symbol },
    );
}

function income(
    id: string,
    type: InvestmentTransactionType.Dividend | InvestmentTransactionType.Interest,
    amountRupees: number,
    overrides: Record<string, unknown> = {},
): InvestmentTransaction {
    return new InvestmentTransaction({
        id: Identifier.create(id),
        accountId: 'account-1',
        instrumentId: 'instrument-1',
        type,
        cashAmount: new Money(amountRupees, Currency.INR),
        date: new Date('2026-02-01T00:00:00.000Z'),
        recordedAt: new Date('2026-02-01T00:00:00.000Z'),
        ...overrides,
    });
}

function baseInput(
    overrides: Partial<LedgerIncomeReconciliationReportInput> = {},
): LedgerIncomeReconciliationReportInput {
    return {
        transactions: [
            income('tx-d1', InvestmentTransactionType.Dividend, 250),
            income('tx-d2', InvestmentTransactionType.Dividend, 100, {
                date: new Date('2026-02-10T00:00:00.000Z'),
                recordedAt: new Date('2026-02-10T00:00:00.000Z'),
            }),
            income('tx-i1', InvestmentTransactionType.Interest, 50, {
                date: new Date('2026-02-15T00:00:00.000Z'),
                recordedAt: new Date('2026-02-15T00:00:00.000Z'),
            }),
            income('tx-d3', InvestmentTransactionType.Dividend, 500, {
                instrumentId: 'instrument-2',
                date: new Date('2026-02-20T00:00:00.000Z'),
                recordedAt: new Date('2026-02-20T00:00:00.000Z'),
            }),
        ],
        accounts: [account()],
        instruments: [instrument(), instrument('instrument-2', 'RELIANCE')],
        windowStart,
        windowEnd,
        generatedAt,
        sourceName,
        expectedIncome: [
            {
                accountId: 'account-1',
                instrumentId: 'instrument-1',
                type: 'Dividend',
                currency: Currency.INR,
                expectedPaise: 35_000,
                sourceReference: 'payout-schedule-1',
            },
            {
                accountId: 'account-1',
                instrumentId: 'instrument-1',
                type: 'Interest',
                currency: Currency.INR,
                expectedPaise: 5_000,
            },
            {
                accountId: 'account-1',
                instrumentId: 'instrument-2',
                type: 'Dividend',
                currency: Currency.INR,
                expectedPaise: 40_000,
            },
        ] as readonly ExpectedLedgerIncome[],
        ...overrides,
    };
}

describe('createLedgerIncomeReconciliationReport', () => {
    it('matches hand-computed income and reports the one mismatch', () => {
        const report = createLedgerIncomeReconciliationReport(baseInput());
        expect(report.status).toBe('differences-found');
        expect(report.totalsByCurrency).toEqual([
            { currency: Currency.INR, ledgerPaise: 90_000, expectedPaise: 80_000 },
        ]);
        expect(report.inScopeIncomeCount).toBe(4);
        expect(report.excludedIncomeCount).toBe(0);
        const infyDividend = report.comparisons.find(
            (comparison) =>
                comparison.instrumentId === 'instrument-1' && comparison.type === 'Dividend',
        );
        expect(infyDividend).toMatchObject({
            ledgerPaise: 35_000,
            expectedPaise: 35_000,
            differencePaise: 0,
            status: 'matched',
        });
        const relianceDividend = report.comparisons.find(
            (comparison) =>
                comparison.instrumentId === 'instrument-2' && comparison.type === 'Dividend',
        );
        expect(relianceDividend).toMatchObject({
            ledgerPaise: 50_000,
            expectedPaise: 40_000,
            differencePaise: 10_000,
            status: 'mismatch',
        });
        expect(report.findings).toHaveLength(1);
        expect(report.findings[0]?.kind).toBe('income-mismatch');
        expect(report.mismatchCount).toBe(1);
    });

    it('reports missing expected income and unexpected ledger income', () => {
        const input = baseInput();
        const report = createLedgerIncomeReconciliationReport({
            ...input,
            transactions: [
                ...input.transactions,
                income('tx-d4', InvestmentTransactionType.Dividend, 300, {
                    instrumentId: 'instrument-3',
                    date: new Date('2026-02-22T00:00:00.000Z'),
                    recordedAt: new Date('2026-02-22T00:00:00.000Z'),
                }),
            ],
            instruments: [...input.instruments, instrument('instrument-3', 'TCS')],
            expectedIncome: [
                ...input.expectedIncome,
                {
                    accountId: 'account-1',
                    instrumentId: 'instrument-2',
                    type: 'Interest',
                    currency: Currency.INR,
                    expectedPaise: 7_500,
                },
            ],
        });
        expect(report.findings.map((finding) => finding.kind).sort()).toEqual([
            'income-mismatch',
            'missing-expected-income',
            'unexpected-ledger-income',
        ]);
        const missing = report.comparisons.find(
            (comparison) =>
                comparison.instrumentId === 'instrument-2' && comparison.type === 'Interest',
        );
        expect(missing).toMatchObject({
            ledgerPaise: 0,
            expectedPaise: 7_500,
            status: 'missing-expected',
        });
        const unexpected = report.comparisons.filter(
            (comparison) => comparison.status === 'unexpected-ledger',
        );
        expect(unexpected).toHaveLength(1);
        expect(unexpected[0]).toMatchObject({
            instrumentId: 'instrument-3',
            type: 'Dividend',
            ledgerPaise: 30_000,
            expectedPaise: 0,
        });
    });

    it('aggregates an account-level expectation across instruments', () => {
        const report = createLedgerIncomeReconciliationReport(
            baseInput({
                expectedIncome: [
                    {
                        accountId: 'account-1',
                        type: 'Dividend',
                        currency: Currency.INR,
                        expectedPaise: 85_000,
                    },
                    {
                        accountId: 'account-1',
                        instrumentId: 'instrument-1',
                        type: 'Interest',
                        currency: Currency.INR,
                        expectedPaise: 5_000,
                    },
                ],
            }),
        );
        const accountDividend = report.comparisons.find(
            (comparison) => comparison.instrumentId === null && comparison.type === 'Dividend',
        );
        expect(accountDividend).toMatchObject({
            ledgerPaise: 85_000,
            expectedPaise: 85_000,
            status: 'matched',
        });
    });

    it('refuses to mix account-level and instrument-level expectations for one scope', () => {
        const report = createLedgerIncomeReconciliationReport(
            baseInput({
                expectedIncome: [
                    {
                        accountId: 'account-1',
                        type: 'Dividend',
                        currency: Currency.INR,
                        expectedPaise: 85_000,
                    },
                    {
                        accountId: 'account-1',
                        instrumentId: 'instrument-1',
                        type: 'Dividend',
                        currency: Currency.INR,
                        expectedPaise: 35_000,
                    },
                ],
            }),
        );
        expect(report.ambiguousCount).toBe(1);
        expect(report.findings[0]?.kind).toBe('ambiguous-expected');
        expect(report.findings[0]?.reason).toMatch(/counted twice/);
    });

    it('excludes out-of-window income and income recorded after the window', () => {
        const input = baseInput();
        const report = createLedgerIncomeReconciliationReport({
            ...input,
            transactions: [
                ...input.transactions,
                income('tx-late', InvestmentTransactionType.Dividend, 999, {
                    date: new Date('2026-03-05T00:00:00.000Z'),
                    recordedAt: new Date('2026-03-05T00:00:00.000Z'),
                }),
                income('tx-unrecorded', InvestmentTransactionType.Dividend, 888, {
                    date: new Date('2026-02-25T00:00:00.000Z'),
                    recordedAt: new Date('2026-03-02T00:00:00.000Z'),
                }),
            ],
        });
        expect(report.excludedIncomeCount).toBe(2);
        expect(report.totalsByCurrency).toEqual([
            { currency: Currency.INR, ledgerPaise: 90_000, expectedPaise: 80_000 },
        ]);
    });

    it('reports unknown references and non-whole-paise amounts as findings', () => {
        const input = baseInput();
        const report = createLedgerIncomeReconciliationReport({
            ...input,
            transactions: [
                ...input.transactions,
                income('tx-unknown', InvestmentTransactionType.Dividend, 100, {
                    instrumentId: 'instrument-unknown',
                }),
                income('tx-fraction', InvestmentTransactionType.Dividend, 100.005),
            ],
            expectedIncome: [
                ...input.expectedIncome,
                {
                    accountId: 'account-unknown',
                    type: 'Dividend',
                    currency: Currency.INR,
                    expectedPaise: 1_000,
                },
                {
                    accountId: 'account-1',
                    instrumentId: 'instrument-1',
                    type: 'Dividend',
                    currency: Currency.INR,
                    expectedPaise: 35_000,
                },
            ],
        });
        expect(report.findings.map((finding) => finding.kind).sort()).toEqual([
            'ambiguous-expected',
            'ambiguous-expected',
            'income-mismatch',
            'non-whole-paise-amount',
            'unmatched-transaction',
        ]);
    });

    it('says reconciled only when every comparison matches', () => {
        const report = createLedgerIncomeReconciliationReport(
            baseInput({
                expectedIncome: [
                    {
                        accountId: 'account-1',
                        instrumentId: 'instrument-1',
                        type: 'Dividend',
                        currency: Currency.INR,
                        expectedPaise: 35_000,
                    },
                    {
                        accountId: 'account-1',
                        instrumentId: 'instrument-1',
                        type: 'Interest',
                        currency: Currency.INR,
                        expectedPaise: 5_000,
                    },
                    {
                        accountId: 'account-1',
                        instrumentId: 'instrument-2',
                        type: 'Dividend',
                        currency: Currency.INR,
                        expectedPaise: 50_000,
                    },
                ],
            }),
        );
        expect(report.status).toBe('reconciled');
        expect(report.findingCount).toBe(0);
    });

    it('rejects a window that ends before it starts', () => {
        expect(() =>
            createLedgerIncomeReconciliationReport(
                baseInput({
                    windowStart: new Date('2026-03-01T00:00:00.000Z'),
                    windowEnd: new Date('2026-02-01T00:00:00.000Z'),
                }),
            ),
        ).toThrow('windowStart cannot be after windowEnd');
    });
});

describe('income reconciliation rendering and serialization', () => {
    it('round-trips through JSON and refuses a hand-edited difference', () => {
        const report = createLedgerIncomeReconciliationReport(baseInput());
        const parsed = parseLedgerIncomeReconciliationReport(
            serializeLedgerIncomeReconciliationReport(report),
        );
        expect(parsed).toEqual(report);
        const tampered = JSON.parse(serializeLedgerIncomeReconciliationReport(report)) as {
            comparisons: Array<Record<string, unknown>>;
        };
        const firstComparison = tampered.comparisons[0];
        if (firstComparison === undefined) {
            throw new Error('Test fixture is missing the first comparison.');
        }
        firstComparison['differencePaise'] = 999;
        expect(() => parseLedgerIncomeReconciliationReport(JSON.stringify(tampered))).toThrow(
            'differencePaise does not match',
        );
    });

    it('renders script-free HTML and spreadsheet-safe CSV', () => {
        const report = createLedgerIncomeReconciliationReport(baseInput());
        const html = renderLedgerIncomeReconciliationReportHtml(report);
        expect(html).not.toContain('<script');
        expect(html).toContain('INR 900.00');
        expect(html).toContain('income-mismatch');
        const csv = renderLedgerIncomeReconciliationReportCsv(report);
        expect(csv).toContain('accountId,instrumentId,type,currency,ledgerPaise');
        expect(csv).toContain(
            '"account-1","instrument-2","Dividend","INR",50000,40000,10000,"mismatch"',
        );
    });
});
