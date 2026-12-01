import { describe, expect, it } from 'vitest';

import {
    appendAccountSyncRun,
    assertAccountSyncHistoryExtends,
    createAccountSyncHistory,
    createAccountSyncRun,
    parseAccountSyncHistory,
    serializeAccountSyncHistory,
} from '../src/history.js';
import type { AccountSyncRun } from '../src/history.js';

function run(overrides: Partial<AccountSyncRun> = {}): AccountSyncRun {
    return createAccountSyncRun({
        runId: 'run-1',
        connectionId: 'conn-1',
        providerId: 'kite-connect',
        startedAt: new Date('2026-12-01T09:00:00.000Z'),
        finishedAt: new Date('2026-12-01T09:00:05.000Z'),
        status: 'succeeded',
        accountsDiscovered: 1,
        holdingsFetched: 2,
        transactionsFetched: 3,
        transactionsImported: 3,
        transactionsRejected: 0,
        duplicatesSkipped: 0,
        proposalsCreated: 0,
        errors: [],
        ...overrides,
    });
}

describe('sync history', () => {
    it('creates a history with recomputed counts and round-trips it', () => {
        const history = createAccountSyncHistory(
            [
                run(),
                run({
                    runId: 'run-2',
                    startedAt: new Date('2026-12-01T10:00:00.000Z'),
                    finishedAt: new Date('2026-12-01T10:00:01.000Z'),
                }),
            ],
            new Date('2026-12-01T09:00:00.000Z'),
        );
        expect(history.runCount).toBe(2);
        expect(parseAccountSyncHistory(serializeAccountSyncHistory(history))).toEqual(history);
    });

    it('appends a run and refuses a duplicate run id', () => {
        const history = createAccountSyncHistory([run()], new Date('2026-12-01T09:00:00.000Z'));
        const appended = appendAccountSyncRun(
            history,
            run({
                runId: 'run-2',
                startedAt: new Date('2026-12-01T10:00:00.000Z'),
                finishedAt: new Date('2026-12-01T10:00:01.000Z'),
            }),
        );
        expect(appended.runCount).toBe(2);
        expect(() => appendAccountSyncRun(appended, run({ runId: 'run-2' }))).toThrow(
            /already contains run id/,
        );
    });

    it('refuses a replacement that drops or rewrites a stored run', () => {
        const history = createAccountSyncHistory([run()], new Date('2026-12-01T09:00:00.000Z'));
        expect(() => {
            assertAccountSyncHistoryExtends(
                history,
                createAccountSyncHistory([], new Date('2026-12-01T09:00:00.000Z')),
            );
        }).toThrow(/drops stored runs/);
        const rewritten = createAccountSyncHistory(
            [run({ transactionsImported: 99 })],
            new Date('2026-12-01T09:00:00.000Z'),
        );
        expect(() => {
            assertAccountSyncHistoryExtends(history, rewritten);
        }).toThrow(/rewrites stored run/);
    });

    it('rejects a run whose finish precedes its start', () => {
        expect(() =>
            run({
                startedAt: new Date('2026-12-01T09:00:05.000Z'),
                finishedAt: new Date('2026-12-01T09:00:00.000Z'),
            }),
        ).toThrow(/finishedAt cannot precede startedAt/);
    });

    it('rejects a tampered run count on parse', () => {
        const history = createAccountSyncHistory([run()], new Date('2026-12-01T09:00:00.000Z'));
        const tampered = JSON.parse(serializeAccountSyncHistory(history)) as Record<
            string,
            unknown
        >;
        tampered['runCount'] = 7;
        expect(() => parseAccountSyncHistory(JSON.stringify(tampered))).toThrow(/does not match/);
    });

    it('records errors on a partial run', () => {
        const partial = run({
            status: 'partial',
            transactionsImported: 2,
            transactionsRejected: 1,
            errors: [{ code: 'mapping-failed', message: 'Bad record.', recordRef: 'T-9' }],
        });
        expect(partial.errors).toHaveLength(1);
        expect(partial.errors[0]?.recordRef).toBe('T-9');
    });
});
