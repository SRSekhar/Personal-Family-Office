#!/usr/bin/env node
/**
 * Workspace persistence benchmark / scale drill — synthetic data only.
 *
 * Builds a large schema-v16 workspace in an isolated temp directory
 * (never the live database), then measures the operations an operator
 * depends on at scale: save (validate + serialize + commit), read back
 * (parse + validate), integrity check, verified online backup, and a
 * restore drill into a second temp database. Counts are verified after
 * every step; a mismatch fails the drill. Nothing is deleted except
 * the temp directory this script created.
 *
 * Usage:
 *   node scripts/ops/benchmark-workspace.mjs [--records N]
 *     [--transactions N] [--json]
 *
 * Defaults approximate a heavy household: 10,000 financial records and
 * 20,000 investment transactions. Owner ruling 8A raised the payload
 * cap from 10 MiB to 32 MiB (roughly 110,000 transactions of this
 * shape at ~280 bytes each); the drill reports payload bytes so
 * headroom against that cap is visible before a real workspace
 * reaches it. Try --transactions 100000 for a near-cap drill.
 */

import { Buffer } from 'node:buffer';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { WORKSPACE_PAYLOAD_MAX_BYTES, WorkspaceDatabase, workspaceCollectionCounts } from '../dashboard/workspace-database.mjs';

const REQUIRED_EMPTY = [
    'goals', 'cashFlowEntries', 'budgets', 'historicalSnapshots',
    'investmentCashAccounts', 'investmentCashMovements', 'investmentCashTransfers',
    'investmentCashStatements', 'investmentAllocationPolicies',
    'investmentConcentrationPolicies', 'investmentExposureClassifications',
    'investmentExposurePolicies', 'investmentDrawdownSnapshots',
    'investmentDrawdownCalendars', 'investmentStatementEvidence',
    'familyMembers', 'familyInstitutions', 'familyAccounts',
    'familyManualHoldings', 'familyLiabilities', 'ledgerImportTemplates',
    'ledgerPendingReviewQueue', 'ledgerReconciliationHistory',
    'investmentCorporateActions', 'accountLinks', 'ledgerCorrectionProposals',
    'ledgerReconciliationFindings', 'investmentLedgerImportOutcomes',
];

export function buildSyntheticWorkspace({ records = 10000, transactions = 20000 } = {}) {
    const payload = {
        schemaVersion: 16, currency: 'INR', exportedAt: '2026-12-19T00:00:00.000Z',
        records: Array.from({ length: records }, (_, i) => ({
            id: `bench-record-${i}`, name: `Synthetic record ${i}`,
            category: 'Cash', type: 'asset', value: 1000 + i,
        })),
        investmentAccounts: [{
            id: 'bench-acct', name: 'Synthetic Brokerage', institution: 'Synthetic',
            type: 'Brokerage', currency: 'INR',
        }],
        investmentInstruments: [{
            id: 'bench-instrument', name: 'Synthetic Equity', type: 'Equity',
            currency: 'INR', symbol: 'BENCH', exchange: 'NSE',
        }],
        investmentTransactions: Array.from({ length: transactions }, (_, i) => ({
            id: `bench-tx-${i}`, accountId: 'bench-acct', instrumentId: 'bench-instrument',
            type: 'Purchase', date: '2026-01-05T00:00:00.000Z',
            recordedAt: '2026-01-05T00:00:00.000Z',
            cashAmount: { amount: -100, currency: 'INR' }, quantity: 1,
            unitPrice: { amount: 100, currency: 'INR' },
        })),
        investmentValuations: [{
            instrumentId: 'bench-instrument', price: { amount: 110, currency: 'INR' },
            asOf: '2026-12-19T00:00:00.000Z', recordedAt: '2026-12-19T00:00:00.000Z',
            sourceType: 'manual', sourceName: 'Synthetic benchmark valuation',
        }],
    };
    for (const key of REQUIRED_EMPTY) payload[key] = [];
    return payload;
}

function timed(label, fn, results) {
    const started = performance.now();
    const value = fn();
    results[label] = Math.round((performance.now() - started) * 10) / 10;
    return value;
}

export async function runBenchmark({ records = 10000, transactions = 20000 } = {}) {
    const directory = mkdtempSync(join(tmpdir(), 'pfo-benchmark-'));
    const timingsMs = {};
    try {
        const payload = buildSyntheticWorkspace({ records, transactions });
        const payloadBytes = Buffer.byteLength(JSON.stringify(payload), 'utf8');
        const databasePath = join(directory, 'bench.sqlite');
        const database = new WorkspaceDatabase(databasePath);
        let result;
        try {
            const saved = timed('saveMs', () => database.saveWorkspace(payload, null), timingsMs);
            if (saved.recordCount !== records || saved.investmentTransactionCount !== transactions) {
                throw new Error('Save counts do not match the synthetic input.');
            }
            const read = timed('readMs', () => database.getWorkspace(), timingsMs);
            const counts = workspaceCollectionCounts(read.payload);
            if (counts.records !== records || counts.investmentTransactions !== transactions) {
                throw new Error('Read-back counts do not match the synthetic input.');
            }
            const integrity = timed('integrityMs', () => database.checkIntegrity(), timingsMs);
            if (!integrity.ok) throw new Error(`Integrity check failed: ${integrity.messages.join('; ')}`);
            const backupStarted = performance.now();
            const backup = await database.createOnlineBackup();
            timingsMs.onlineBackupMs = Math.round((performance.now() - backupStarted) * 10) / 10;
            // Restore drill: open the backup file as a live database in
            // isolation and verify counts there.
            const drill = timed('restoreDrillMs', () => {
                const restored = new WorkspaceDatabase(backup.path);
                try {
                    const workspace = restored.getWorkspace();
                    const restoredCounts = workspaceCollectionCounts(workspace.payload);
                    if (restoredCounts.records !== records
                        || restoredCounts.investmentTransactions !== transactions) {
                        throw new Error('Restored backup counts do not match the synthetic input.');
                    }
                    return restored.checkIntegrity();
                } finally { restored.close(); }
            }, timingsMs);
            if (!drill.ok) throw new Error('Restored backup failed its integrity check.');
            result = {
                records, transactions, payloadBytes,
                payloadCapBytes: WORKSPACE_PAYLOAD_MAX_BYTES,
                payloadCapHeadroomBytes: WORKSPACE_PAYLOAD_MAX_BYTES - payloadBytes,
                backupBytes: backup.bytes,
                timingsMs,
            };
        } finally { database.close(); }
        // Measured after close so the WAL checkpoint has folded the
        // write-ahead log into the main file.
        result.databaseBytes = statSync(databasePath).size;
        return result;
    } finally {
        rmSync(directory, { recursive: true, force: true });
    }
}

function parseArgs(argv) {
    const args = { records: 10000, transactions: 20000, json: false };
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === '--json') args.json = true;
        else if (arg === '--records' || arg === '--transactions') {
            const value = Number(argv[i + 1]);
            if (!Number.isInteger(value) || value < 0) throw new Error(`${arg} must be a non-negative integer.`);
            args[arg.slice(2)] = value;
            i += 1;
        } else throw new Error(`Unknown argument: ${arg}`);
    }
    return args;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    try {
        const args = parseArgs(process.argv.slice(2));
        const result = await runBenchmark(args);
        if (args.json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
        else {
            process.stdout.write(
                `Synthetic workspace: ${result.records} records, ${result.transactions} transactions\n`
                + `Payload ${(result.payloadBytes / 1048576).toFixed(2)} MiB of ${(result.payloadCapBytes / 1048576).toFixed(0)} MiB cap `
                + `(headroom ${(result.payloadCapHeadroomBytes / 1048576).toFixed(2)} MiB)\n`
                + Object.entries(result.timingsMs).map(([k, v]) => `${k}: ${v} ms`).join('\n') + '\n',
            );
        }
    } catch (error) {
        process.stderr.write(`Benchmark failed: ${error instanceof Error ? error.message : String(error)}\n`);
        process.exitCode = 1;
    }
}
