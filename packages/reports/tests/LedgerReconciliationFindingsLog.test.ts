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
    parseLedgerReconciliationFindingsLog,
    planReconciliationChecks,
    renderLedgerReconciliationFindingsLogHtml,
    serializeLedgerReconciliationFindingsLog,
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

describe('serializeLedgerReconciliationFindingsLog / parseLedgerReconciliationFindingsLog', () => {
    function twoCheckLog(): ReturnType<typeof appendReconciliationCheckToLog> {
        const empty = createLedgerReconciliationFindingsLog(
            sourceName,
            new Date('2026-03-01T00:00:00.000Z'),
        );
        const first = appendReconciliationCheckToLog(empty, reconciledReport, {
            checkedAt: new Date('2026-03-01T09:30:00.000Z'),
        });
        return appendReconciliationCheckToLog(first, differencesReport, {
            checkedAt: new Date('2026-03-08T09:30:00.000Z'),
        });
    }

    /** Same FNV-1a as the module: rebuilds a valid checksum after a deliberate edit. */
    function fnv1aHex(text: string): string {
        let hash = 2166136261;
        for (let index = 0; index < text.length; index += 1) {
            hash ^= text.charCodeAt(index);
            hash = Math.imul(hash, 16777619);
        }
        return (hash >>> 0).toString(16).padStart(8, '0');
    }

    function recheckEntry(entry: Record<string, unknown>): Record<string, unknown> {
        const checksum = fnv1aHex(
            JSON.stringify({
                sequence: entry['sequence'],
                sourceName: entry['sourceName'],
                asOf: entry['asOf'],
                generatedAt: entry['generatedAt'],
                checkedAt: entry['checkedAt'],
                checkedBy: entry['checkedBy'] ?? null,
                status: entry['status'],
                positionsAvailable: entry['positionsAvailable'],
                mismatchCount: entry['mismatchCount'],
                unmatchedCount: entry['unmatchedCount'],
                ambiguousCount: entry['ambiguousCount'],
                findingCount: (entry['findings'] as readonly unknown[]).length,
                findings: entry['findings'],
            }),
        );
        return {
            ...entry,
            entryChecksum: checksum,
            checkId: `REC-${String(entry['sequence'])}-${checksum}`,
        };
    }

    it('round-trips a two-check log exactly', () => {
        const log = twoCheckLog();
        const text = serializeLedgerReconciliationFindingsLog(log);

        expect(text.endsWith('\n')).toBe(true);
        expect(parseLedgerReconciliationFindingsLog(text)).toEqual(log);
    });

    it('rejects non-JSON text and text over the 10 MiB limit', () => {
        expect(() => parseLedgerReconciliationFindingsLog('not json')).toThrow(/not valid JSON/);
        expect(() =>
            parseLedgerReconciliationFindingsLog(' '.repeat(10 * 1024 * 1024 + 1)),
        ).toThrow(/10 MiB/);
    });

    it('rejects unknown fields at the log, entry and finding levels', () => {
        const log = twoCheckLog();
        expect(() =>
            parseLedgerReconciliationFindingsLog(JSON.stringify({ ...log, unexpected: true })),
        ).toThrow(/unknown field/);
        expect(() =>
            parseLedgerReconciliationFindingsLog(
                JSON.stringify({
                    ...log,
                    entries: [{ ...log.entries[0], unexpected: true }],
                }),
            ),
        ).toThrow(/unknown field/);
        expect(() =>
            parseLedgerReconciliationFindingsLog(
                JSON.stringify({
                    ...log,
                    entries: [
                        log.entries[0],
                        {
                            ...log.entries[1],
                            findings: [
                                {
                                    ...(log.entries[1]?.findings[0] as object),
                                    unexpected: true,
                                },
                            ],
                        },
                    ],
                }),
            ),
        ).toThrow(/unknown field/);
    });

    it('rejects an invented finding kind even with a correctly recomputed checksum', () => {
        const log = twoCheckLog();
        const entry = log.entries[1] as unknown as Record<string, unknown>;
        const findings = entry['findings'] as Array<Record<string, unknown>>;
        const tampered = recheckEntry({
            ...entry,
            findings: [{ ...findings[0], kind: 'invented-kind' }],
        });
        // Recompute the log totals? Totals are unchanged (same finding
        // count and category), so only the entry checksum needs fixing —
        // and recheckEntry did that. The shape check must still refuse.
        const text = JSON.stringify({ ...log, entries: [log.entries[0], tampered] });

        expect(() => parseLedgerReconciliationFindingsLog(text)).toThrow(/unsupported kind/);
    });

    it('rejects kind/category pairings the report itself forbids', () => {
        const log = twoCheckLog();
        const entry = log.entries[1] as unknown as Record<string, unknown>;
        const findings = entry['findings'] as Array<Record<string, unknown>>;
        const ambiguous = recheckEntry({
            ...entry,
            findings: [{ ...findings[0], kind: 'ambiguous-expected', category: 'mismatch' }],
        });
        expect(() =>
            parseLedgerReconciliationFindingsLog(
                JSON.stringify({ ...log, entries: [log.entries[0], ambiguous] }),
            ),
        ).toThrow(/ambiguous category/);

        const unmatched = recheckEntry({
            ...entry,
            findings: [{ ...findings[0], kind: 'unmatched-transaction', category: 'mismatch' }],
        });
        expect(() =>
            parseLedgerReconciliationFindingsLog(
                JSON.stringify({ ...log, entries: [log.entries[0], unmatched] }),
            ),
        ).toThrow(/unmatched category/);
    });

    it('rejects a non-integer paise value on a finding', () => {
        const log = twoCheckLog();
        const entry = log.entries[1] as unknown as Record<string, unknown>;
        const findings = entry['findings'] as Array<Record<string, unknown>>;
        const tampered = recheckEntry({
            ...entry,
            findings: [{ ...findings[0], expectedPaise: 100.5 }],
        });
        expect(() =>
            parseLedgerReconciliationFindingsLog(
                JSON.stringify({ ...log, entries: [log.entries[0], tampered] }),
            ),
        ).toThrow(/integer number of paise/);
    });
});

describe('renderLedgerReconciliationFindingsLogHtml', () => {
    it('renders checks and findings as a script-free read-only page', () => {
        const empty = createLedgerReconciliationFindingsLog(
            sourceName,
            new Date('2026-03-01T00:00:00.000Z'),
        );
        const log = appendReconciliationCheckToLog(
            appendReconciliationCheckToLog(empty, reconciledReport, {
                checkedAt: new Date('2026-03-01T09:30:00.000Z'),
            }),
            differencesReport,
            { checkedAt: new Date('2026-03-08T09:30:00.000Z') },
        );
        const html = renderLedgerReconciliationFindingsLogHtml(log);

        expect(html).toContain('Synthetic reconciliation check');
        expect(html).toContain('REC-1-');
        expect(html).toContain('REC-2-');
        expect(html).toContain('quantity-mismatch');
        expect(html).toContain('nothing was corrected');
        expect(html).not.toContain('<script');
        expect(html).not.toContain('src=');
    });

    it('renders an empty log with empty states', () => {
        const log = createLedgerReconciliationFindingsLog(
            sourceName,
            new Date('2026-03-01T00:00:00.000Z'),
        );
        const html = renderLedgerReconciliationFindingsLogHtml(log);

        expect(html).toContain('No reconciliation checks have been recorded yet.');
        expect(html).toContain('No findings recorded.');
    });

    it('escapes HTML in the source name and finding reasons', () => {
        const evil = 'Source <b> & "quoted"';
        const evilReport = createInvestmentLedgerReconciliationReport(
            baseInput({ sourceName: evil }),
        );
        const log = appendReconciliationCheckToLog(
            createLedgerReconciliationFindingsLog(evil, new Date('2026-03-01T00:00:00.000Z')),
            evilReport,
            { checkedAt: new Date('2026-03-01T09:30:00.000Z') },
        );
        const html = renderLedgerReconciliationFindingsLogHtml(log);

        expect(html).toContain('Source &lt;b&gt; &amp; &quot;quoted&quot;');
        expect(html).not.toContain('Source <b>');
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
