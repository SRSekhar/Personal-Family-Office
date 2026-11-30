import { describe, expect, it } from 'vitest';

import {
    extendLedgerReconciliationFindingsLog,
    ledgerReconciliationFindingsLogToCsv,
    parseLedgerReconciliationFindingsLogJson,
    serializeLedgerReconciliationFindingsLogData,
    validateLedgerReconciliationFindingsLogData,
} from '../ledger-reconciliation-findings-log.js';
import * as findingsLogModule from '../ledger-reconciliation-findings-log.js';

const sourceName = 'Synthetic reconciliation check';
const createdAt = '2026-03-01T00:00:00.000Z';

function fnv1aHex(text) {
    let hash = 2166136261;
    for (let index = 0; index < text.length; index += 1) {
        hash ^= text.charCodeAt(index);
        hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
}

function checkEntry(sequence, overrides = {}, entrySourceName = sourceName) {
    const content = {
        sequence,
        sourceName: entrySourceName,
        asOf: '2026-03-01T00:00:00.000Z',
        generatedAt: '2026-03-01T09:00:00.000Z',
        checkedAt: '2026-03-01T09:30:00.000Z',
        status: 'reconciled',
        positionsAvailable: true,
        mismatchCount: 0,
        unmatchedCount: 0,
        ambiguousCount: 0,
        findingCount: 0,
        findings: [],
        ...overrides,
    };
    const entryChecksum = fnv1aHex(
        JSON.stringify({
            sequence: content.sequence,
            sourceName: content.sourceName,
            asOf: content.asOf,
            generatedAt: content.generatedAt,
            checkedAt: content.checkedAt,
            checkedBy: content.checkedBy ?? null,
            status: content.status,
            positionsAvailable: content.positionsAvailable,
            mismatchCount: content.mismatchCount,
            unmatchedCount: content.unmatchedCount,
            ambiguousCount: content.ambiguousCount,
            findingCount: content.findings.length,
            findings: content.findings,
        }),
    );
    const { checkedBy, ...rest } = content;
    return {
        ...rest,
        ...(checkedBy === undefined ? {} : { checkedBy }),
        checkId: 'REC-' + sequence + '-' + entryChecksum,
        entryChecksum,
    };
}

function quantityMismatchFinding(overrides = {}) {
    return {
        kind: 'quantity-mismatch',
        category: 'mismatch',
        reason: 'Holding for account "account-1" and instrument "instrument-1": ledger FIFO quantity is 10 but the projection expects 9.',
        accountId: 'account-1',
        instrumentId: 'instrument-1',
        currency: 'INR',
        transactionIds: ['tx-1'],
        expectedQuantity: 9,
        actualQuantity: 10,
        ...overrides,
    };
}

function logWith(entries, logSourceName = sourceName) {
    return {
        schemaVersion: 1,
        sourceName: logSourceName,
        createdAt,
        totalChecks: entries.length,
        reconciledChecks: entries.filter((entry) => entry.status === 'reconciled').length,
        checksWithFindings: entries.filter((entry) => entry.findingCount > 0).length,
        totalFindings: entries.reduce((total, entry) => total + entry.findingCount, 0),
        totalMismatches: entries.reduce((total, entry) => total + entry.mismatchCount, 0),
        totalUnmatched: entries.reduce((total, entry) => total + entry.unmatchedCount, 0),
        totalAmbiguous: entries.reduce((total, entry) => total + entry.ambiguousCount, 0),
        entries,
    };
}

function twoCheckLog() {
    return logWith([
        checkEntry(1, { checkedBy: 'operator-a' }),
        checkEntry(2, {
            asOf: '2026-03-08T00:00:00.000Z',
            generatedAt: '2026-03-08T09:00:00.000Z',
            checkedAt: '2026-03-08T09:30:00.000Z',
            status: 'differences-found',
            mismatchCount: 1,
            findingCount: 1,
            findings: [quantityMismatchFinding()],
        }),
    ]);
}

describe('validateLedgerReconciliationFindingsLogData', () => {
    it('accepts a valid two-check log', () => {
        expect(() => {
            validateLedgerReconciliationFindingsLogData(twoCheckLog());
        }).not.toThrow();
    });

    it('rejects a tampered finding reason through the entry checksum', () => {
        const log = twoCheckLog();
        const tampered = {
            ...log,
            entries: [
                log.entries[0],
                {
                    ...log.entries[1],
                    findings: [{ ...log.entries[1].findings[0], reason: 'Edited reason.' }],
                },
            ],
        };

        expect(() => {
            validateLedgerReconciliationFindingsLogData(tampered);
        }).toThrow(/entryChecksum does not match/);
    });

    it('rejects an invented finding kind even with a recomputed checksum', () => {
        const log = twoCheckLog();
        const entry = checkEntry(2, {
            asOf: '2026-03-08T00:00:00.000Z',
            generatedAt: '2026-03-08T09:00:00.000Z',
            checkedAt: '2026-03-08T09:30:00.000Z',
            status: 'differences-found',
            mismatchCount: 1,
            findingCount: 1,
            findings: [quantityMismatchFinding({ kind: 'invented-kind' })],
        });
        const tampered = logWith([log.entries[0], entry]);

        expect(() => {
            validateLedgerReconciliationFindingsLogData(tampered);
        }).toThrow(/unsupported kind/);
    });

    it('rejects unknown fields at the log, entry and finding levels', () => {
        const log = twoCheckLog();
        expect(() => {
            validateLedgerReconciliationFindingsLogData({ ...log, unexpected: true });
        }).toThrow(/unknown field/);
        expect(() => {
            validateLedgerReconciliationFindingsLogData({
                ...log,
                entries: [{ ...log.entries[0], unexpected: true }],
            });
        }).toThrow(/unknown field/);
        expect(() => {
            validateLedgerReconciliationFindingsLogData({
                ...log,
                entries: [
                    log.entries[0],
                    {
                        ...log.entries[1],
                        findings: [{ ...log.entries[1].findings[0], unexpected: true }],
                    },
                ],
            });
        }).toThrow(/unknown field/);
    });

    it('rejects kind/category pairings the report forbids and non-integer paise', () => {
        const log = twoCheckLog();
        const ambiguous = checkEntry(2, {
            asOf: '2026-03-08T00:00:00.000Z',
            generatedAt: '2026-03-08T09:00:00.000Z',
            checkedAt: '2026-03-08T09:30:00.000Z',
            status: 'differences-found',
            mismatchCount: 1,
            findingCount: 1,
            findings: [
                quantityMismatchFinding({ kind: 'ambiguous-expected', category: 'mismatch' }),
            ],
        });
        expect(() => {
            validateLedgerReconciliationFindingsLogData(logWith([log.entries[0], ambiguous]));
        }).toThrow(/ambiguous category/);

        const paise = checkEntry(2, {
            asOf: '2026-03-08T00:00:00.000Z',
            generatedAt: '2026-03-08T09:00:00.000Z',
            checkedAt: '2026-03-08T09:30:00.000Z',
            status: 'differences-found',
            mismatchCount: 1,
            findingCount: 1,
            findings: [quantityMismatchFinding({ expectedPaise: 100.5 })],
        });
        expect(() => {
            validateLedgerReconciliationFindingsLogData(logWith([log.entries[0], paise]));
        }).toThrow(/integer number of paise/);
    });

    it('exposes no delete, prune, expire, remove or clear API', () => {
        for (const name of Object.keys(findingsLogModule)) {
            expect(name).not.toMatch(/delete|prune|expire|remove|clear/i);
        }
    });
});

describe('parseLedgerReconciliationFindingsLogJson / serializeLedgerReconciliationFindingsLogData', () => {
    it('round-trips a two-check log exactly', () => {
        const log = twoCheckLog();
        expect(
            parseLedgerReconciliationFindingsLogJson(
                serializeLedgerReconciliationFindingsLogData(log),
            ),
        ).toEqual(log);
    });

    it('rejects non-JSON text and text over the 10 MiB limit', () => {
        expect(() => parseLedgerReconciliationFindingsLogJson('not json')).toThrow(
            /not valid JSON/,
        );
        expect(() =>
            parseLedgerReconciliationFindingsLogJson(' '.repeat(10 * 1024 * 1024 + 1)),
        ).toThrow(/10 MiB/);
    });
});

describe('extendLedgerReconciliationFindingsLog', () => {
    it('accepts an incoming log with no stored log', () => {
        expect(extendLedgerReconciliationFindingsLog(null, twoCheckLog())).toEqual(twoCheckLog());
    });

    it('accepts a proper extension and reports it unchanged', () => {
        const stored = logWith([checkEntry(1, { checkedBy: 'operator-a' })]);
        const incoming = twoCheckLog();

        expect(extendLedgerReconciliationFindingsLog(stored, incoming)).toEqual(incoming);
    });

    it('accepts an identical log as a no-op extension', () => {
        const log = twoCheckLog();
        expect(extendLedgerReconciliationFindingsLog(log, structuredClone(log))).toEqual(log);
    });

    it('refuses a different source, a shorter log and an edited stored entry', () => {
        const stored = twoCheckLog();
        const otherSource = logWith(
            [
                checkEntry(1, { checkedBy: 'operator-a' }, 'Another ledger'),
                checkEntry(
                    2,
                    {
                        asOf: '2026-03-08T00:00:00.000Z',
                        generatedAt: '2026-03-08T09:00:00.000Z',
                        checkedAt: '2026-03-08T09:30:00.000Z',
                        status: 'differences-found',
                        mismatchCount: 1,
                        findingCount: 1,
                        findings: [quantityMismatchFinding()],
                    },
                    'Another ledger',
                ),
            ],
            'Another ledger',
        );
        expect(() => extendLedgerReconciliationFindingsLog(stored, otherSource)).toThrow(
            /sourceName does not match/,
        );
        expect(() =>
            extendLedgerReconciliationFindingsLog(stored, logWith([stored.entries[0]])),
        ).toThrow(/fewer checks/);

        const edited = {
            ...stored,
            entries: [
                stored.entries[0],
                checkEntry(2, {
                    asOf: '2026-03-08T00:00:00.000Z',
                    generatedAt: '2026-03-08T09:00:00.000Z',
                    checkedAt: '2026-03-08T09:30:00.000Z',
                    checkedBy: 'someone-else',
                    status: 'differences-found',
                    mismatchCount: 1,
                    findingCount: 1,
                    findings: [quantityMismatchFinding()],
                }),
            ],
        };
        expect(() =>
            extendLedgerReconciliationFindingsLog(stored, logWith(edited.entries)),
        ).toThrow(/stored check 2 differs/);
    });

    it('refuses a reordered log at validation, before any merge', () => {
        const stored = twoCheckLog();
        const reordered = logWith([stored.entries[1], stored.entries[0]]);

        expect(() => extendLedgerReconciliationFindingsLog(stored, reordered)).toThrow(
            /sequences must be contiguous/,
        );
    });
});

describe('ledgerReconciliationFindingsLogToCsv', () => {
    it('emits one row per finding plus one row per finding-less check, all with the same column count', () => {
        const csv = ledgerReconciliationFindingsLogToCsv(twoCheckLog());
        const rows = csv.split('\r\n').filter((line) => line !== '');

        expect(rows).toHaveLength(3);
        expect(rows[0]).toBe(
            '"checkId","sequence","asOf","generatedAt","checkedAt","checkedBy","status","positionsAvailable","findingKind","findingCategory","findingReason","accountId","instrumentId","currency","transactionIds","expectedQuantity","actualQuantity","expectedPaise","actualPaise"',
        );
        const columnCounts = rows.map((row) => row.split('","').length);
        expect(new Set(columnCounts).size).toBe(1);
        expect(rows[1]).toContain('"REC-1-');
        expect(rows[2]).toContain('"quantity-mismatch","mismatch"');
        expect(rows[2]).toContain('"tx-1"');
    });

    it('neutralizes formula-like finding reasons and quotes embedded quotes', () => {
        const log = logWith([
            checkEntry(1, {
                status: 'differences-found',
                mismatchCount: 1,
                findingCount: 1,
                findings: [quantityMismatchFinding({ reason: '=2+2 "quoted"' })],
            }),
        ]);
        const csv = ledgerReconciliationFindingsLogToCsv(log);

        expect(csv).toContain('"\'=2+2 ""quoted"""');
        expect(csv).not.toContain(',"=2+2');
    });

    it('emits only the header for an empty log', () => {
        const csv = ledgerReconciliationFindingsLogToCsv(logWith([]));
        expect(csv.split('\r\n').filter((line) => line !== '')).toHaveLength(1);
    });
});
