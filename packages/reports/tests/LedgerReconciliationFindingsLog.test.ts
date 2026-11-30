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

import { createInvestmentLedgerReconciliationReport } from '../src/InvestmentLedgerReconciliationReport.js';
import {
    appendReconciliationCheckToLog,
    createLedgerReconciliationFindingsLog,
    isReconciliationCheckDue,
    latestReconciliationCheck,
    nextScheduledReconciliationCheck,
    planReconciliationChecks,
    validateLedgerReconciliationFindingsLog,
} from '../src/LedgerReconciliationFindingsLog.js';
import * as findingsLogModule from '../src/LedgerReconciliationFindingsLog.js';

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

const reconciledReport = createInvestmentLedgerReconciliationReport(baseInput());
const differencesReport = createInvestmentLedgerReconciliationReport(
    baseInput({
        generatedAt: new Date('2026-03-08T09:00:00.000Z'),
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

describe('createLedgerReconciliationFindingsLog', () => {
    it('starts empty with zeroed totals', () => {
        const log = createLedgerReconciliationFindingsLog(
            sourceName,
            new Date('2026-03-01T00:00:00.000Z'),
        );

        expect(log.schemaVersion).toBe(1);
        expect(log.totalChecks).toBe(0);
        expect(log.reconciledChecks).toBe(0);
        expect(log.checksWithFindings).toBe(0);
        expect(log.totalFindings).toBe(0);
        expect(log.entries).toEqual([]);
        expect(() => {
            validateLedgerReconciliationFindingsLog(log);
        }).not.toThrow();
    });

    it('rejects an empty sourceName', () => {
        expect(() =>
            createLedgerReconciliationFindingsLog(' ', new Date('2026-03-01T00:00:00.000Z')),
        ).toThrow('non-empty sourceName');
    });
});

describe('appendReconciliationCheckToLog', () => {
    it('records a reconciled check with sequence 1 and a content-bound checkId', () => {
        const log = createLedgerReconciliationFindingsLog(
            sourceName,
            new Date('2026-03-01T00:00:00.000Z'),
        );

        const next = appendReconciliationCheckToLog(log, reconciledReport, {
            checkedAt: new Date('2026-03-01T09:30:00.000Z'),
            checkedBy: 'operator-a',
        });

        expect(next.totalChecks).toBe(1);
        expect(next.reconciledChecks).toBe(1);
        expect(next.checksWithFindings).toBe(0);
        expect(next.entries).toHaveLength(1);
        expect(next.entries[0]?.sequence).toBe(1);
        expect(next.entries[0]?.status).toBe('reconciled');
        expect(next.entries[0]?.findingCount).toBe(0);
        expect(next.entries[0]?.findings).toEqual([]);
        expect(next.entries[0]?.checkedBy).toBe('operator-a');
        expect(next.entries[0]?.checkId).toMatch(/^REC-1-[0-9a-f]{8}$/);
        expect(next.entries[0]?.entryChecksum).toMatch(/^[0-9a-f]{8}$/);
        expect(log.totalChecks).toBe(0);
    });

    it('accumulates findings across checks without mutating earlier logs', () => {
        const empty = createLedgerReconciliationFindingsLog(
            sourceName,
            new Date('2026-03-01T00:00:00.000Z'),
        );
        const first = appendReconciliationCheckToLog(empty, reconciledReport, {
            checkedAt: new Date('2026-03-01T09:30:00.000Z'),
        });
        const second = appendReconciliationCheckToLog(first, differencesReport, {
            checkedAt: new Date('2026-03-08T09:30:00.000Z'),
        });

        expect(first.totalChecks).toBe(1);
        expect(second.totalChecks).toBe(2);
        expect(second.reconciledChecks).toBe(1);
        expect(second.checksWithFindings).toBe(1);
        expect(second.totalFindings).toBe(1);
        expect(second.totalMismatches).toBe(1);
        expect(second.entries[1]?.sequence).toBe(2);
        expect(second.entries[1]?.status).toBe('differences-found');
        expect(second.entries[1]?.findings[0]?.kind).toBe('quantity-mismatch');
        expect(second.entries[1]?.checkId).not.toBe(second.entries[0]?.checkId);
        expect(latestReconciliationCheck(second)?.sequence).toBe(2);
        expect(latestReconciliationCheck(empty)).toBeNull();
    });

    it('refuses a report from a different source', () => {
        const log = createLedgerReconciliationFindingsLog(
            sourceName,
            new Date('2026-03-01T00:00:00.000Z'),
        );
        const otherSource = createInvestmentLedgerReconciliationReport(
            baseInput({ sourceName: 'Another ledger' }),
        );

        expect(() =>
            appendReconciliationCheckToLog(log, otherSource, {
                checkedAt: new Date('2026-03-01T09:30:00.000Z'),
            }),
        ).toThrow('does not match the findings log sourceName');
    });
});

describe('validateLedgerReconciliationFindingsLog', () => {
    it('rejects a tampered finding count, a broken sequence and an edited finding', () => {
        const log = appendReconciliationCheckToLog(
            createLedgerReconciliationFindingsLog(sourceName, new Date('2026-03-01T00:00:00.000Z')),
            differencesReport,
            { checkedAt: new Date('2026-03-08T09:30:00.000Z') },
        );

        expect(() => {
            validateLedgerReconciliationFindingsLog({ ...log, totalFindings: 0 });
        }).toThrow('totalFindings must equal');
        expect(() => {
            validateLedgerReconciliationFindingsLog({
                ...log,
                entries: [{ ...log.entries[0], sequence: 2 }],
            });
        }).toThrow('sequences must be contiguous');
        expect(() => {
            validateLedgerReconciliationFindingsLog({
                ...log,
                entries: [
                    {
                        ...log.entries[0],
                        findings: [
                            {
                                ...(log.entries[0]?.findings[0] as object),
                                reason: 'Edited reason.',
                            },
                        ],
                    },
                ],
            });
        }).toThrow('entryChecksum does not match');
        expect(() => {
            validateLedgerReconciliationFindingsLog({
                ...log,
                entries: [{ ...log.entries[0], findingCount: 5 }],
            });
        }).toThrow('findingCount must equal');
    });

    it('exposes no delete, prune, expire, remove or clear API', () => {
        for (const name of Object.keys(findingsLogModule)) {
            expect(name).not.toMatch(/delete|prune|expire|remove|clear/i);
        }
    });
});

describe('reconciliation scheduling', () => {
    const schedule = {
        startDate: new Date('2026-03-01T00:00:00.000Z'),
        intervalDays: 7,
    };

    it('plans explicit due dates between start and end inclusive', () => {
        expect(planReconciliationChecks(schedule, new Date('2026-03-22T00:00:00.000Z'))).toEqual([
            '2026-03-01T00:00:00.000Z',
            '2026-03-08T00:00:00.000Z',
            '2026-03-15T00:00:00.000Z',
            '2026-03-22T00:00:00.000Z',
        ]);
        expect(planReconciliationChecks(schedule, new Date('2026-03-07T00:00:00.000Z'))).toEqual([
            '2026-03-01T00:00:00.000Z',
        ]);
    });

    it('finds the next scheduled check after the last one and reports due state', () => {
        expect(nextScheduledReconciliationCheck(schedule, null)).toBe('2026-03-01T00:00:00.000Z');
        expect(
            nextScheduledReconciliationCheck(schedule, new Date('2026-03-01T09:30:00.000Z')),
        ).toBe('2026-03-08T00:00:00.000Z');
        expect(
            nextScheduledReconciliationCheck(schedule, new Date('2026-03-10T00:00:00.000Z')),
        ).toBe('2026-03-15T00:00:00.000Z');
        expect(
            isReconciliationCheckDue(
                schedule,
                new Date('2026-03-01T09:30:00.000Z'),
                new Date('2026-03-07T00:00:00.000Z'),
            ),
        ).toBe(false);
        expect(
            isReconciliationCheckDue(
                schedule,
                new Date('2026-03-01T09:30:00.000Z'),
                new Date('2026-03-08T00:00:00.000Z'),
            ),
        ).toBe(true);
        expect(isReconciliationCheckDue(schedule, null, new Date('2026-03-01T00:00:00.000Z'))).toBe(
            true,
        );
    });

    it('rejects invalid schedules fail-closed', () => {
        expect(() =>
            planReconciliationChecks(
                { startDate: new Date('2026-03-01T00:00:00.000Z'), intervalDays: 0 },
                new Date('2026-03-22T00:00:00.000Z'),
            ),
        ).toThrow('intervalDays must be an integer from 1 to 366');
        expect(() =>
            planReconciliationChecks(
                { startDate: new Date('2026-03-01T00:00:00.000Z'), intervalDays: 367 },
                new Date('2026-03-22T00:00:00.000Z'),
            ),
        ).toThrow('intervalDays must be an integer from 1 to 366');
        expect(() =>
            planReconciliationChecks(schedule, new Date('2026-02-01T00:00:00.000Z')),
        ).toThrow('startDate must not be after endDate');
    });
});
