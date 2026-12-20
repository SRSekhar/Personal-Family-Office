#!/usr/bin/env node
/**
 * Scale benchmark — synthetic data only, isolated temp state.
 *
 * Measures the hot paths a heavy household workspace exercises at
 * the 100k-transaction scale: workspace validation (the cost inside
 * every save/read), investment CSV export/import, FIFO ledger
 * analysis with many lots (buys then sells), and the persistence
 * drill from benchmark-workspace.mjs (save/read/integrity/online
 * backup/restore). Counts and headline figures are verified after
 * every step; a mismatch fails the benchmark instead of reporting a
 * fast wrong answer.
 *
 * Usage:
 *   node scripts/ops/benchmark-scale.mjs [--transactions N] [--json]
 *
 * Requires built packages and generated dashboard runtime modules
 * (`pnpm build && node scripts/dashboard/prepare-calculators.mjs`),
 * the same prerequisites as `pnpm test`. Timings are wall-clock on
 * the machine that runs it — compare medians of repeated runs, not
 * single samples, and see
 * docs/operations/PERFORMANCE_AND_RELIABILITY.md for the recorded
 * baseline and budgets.
 */

import { Buffer } from 'node:buffer';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { buildSyntheticWorkspace, runBenchmark } from './benchmark-workspace.mjs';
import { validateBackupPayload } from '../../apps/dashboard/backup.js';
import {
    exportInvestmentCollectionCsv,
    parseInvestmentCollectionCsv,
} from '../../apps/dashboard/investment-csv.js';
import { analyzeInvestmentPortfolio } from '../../apps/dashboard/investment-portfolio.js';

function timed(label, fn, timingsMs) {
    const started = performance.now();
    const value = fn();
    timingsMs[label] = Math.round((performance.now() - started) * 10) / 10;
    return value;
}

export async function runScaleBenchmark({ transactions = 100000 } = {}) {
    if (!Number.isInteger(transactions) || transactions < 2) {
        throw new Error('transactions must be an integer >= 2.');
    }
    const timingsMs = {};
    const payload = buildSyntheticWorkspace({ records: 10000, transactions });

    const validated = timed('validateWorkspaceMs', () => validateBackupPayload(payload, 'INR'), timingsMs);
    if (validated.investmentTransactions.length !== transactions) {
        throw new Error('Validated transaction count does not match the synthetic input.');
    }

    const csv = timed('csvExportMs', () => exportInvestmentCollectionCsv(
        'investmentTransactions', payload.investmentTransactions,
    ), timingsMs);
    const parsed = timed('csvParseMs', () => parseInvestmentCollectionCsv(csv, 'investmentTransactions'), timingsMs);
    if (parsed.length !== transactions) {
        throw new Error('Parsed CSV row count does not match the synthetic input.');
    }

    // FIFO stress: half buys of 1 @ 100, then half sells of 1 @ 110.
    // Every sell consumes the oldest remaining lot; a quadratic lot
    // scan shows up here immediately (50k+50k took ~76 s before the
    // lot-cursor fix, ~2 s after).
    const half = Math.floor(transactions / 2);
    const fifoTransactions = [];
    for (let i = 0; i < half; i += 1) {
        fifoTransactions.push({ ...payload.investmentTransactions[0], id: `bench-buy-${i}` });
    }
    for (let i = 0; i < half; i += 1) {
        fifoTransactions.push({
            id: `bench-sell-${i}`, accountId: 'bench-acct', instrumentId: 'bench-instrument',
            type: 'Sale', date: '2026-06-05T00:00:00.000Z', recordedAt: '2026-06-05T00:00:00.000Z',
            cashAmount: { amount: 110, currency: 'INR' }, quantity: 1,
            unitPrice: { amount: 110, currency: 'INR' },
        });
    }
    const positions = timed('fifoAnalysisMs', () => analyzeInvestmentPortfolio({
        accounts: payload.investmentAccounts,
        instruments: payload.investmentInstruments,
        transactions: fifoTransactions,
        valuations: payload.investmentValuations,
        asOfDate: new Date('2026-12-19T00:00:00.000Z'),
    }), timingsMs);
    const position = positions[0];
    if (!position || position.quantity !== 0 || position.realizedGain !== half * 10) {
        throw new Error('FIFO analysis result does not match the synthetic expectation.');
    }

    const persistence = await runBenchmark({ records: 10000, transactions });
    Object.assign(timingsMs, persistence.timingsMs);

    return {
        transactions,
        csvBytes: Buffer.byteLength(csv, 'utf8'),
        payloadBytes: persistence.payloadBytes,
        payloadCapBytes: persistence.payloadCapBytes,
        payloadCapHeadroomBytes: persistence.payloadCapHeadroomBytes,
        databaseBytes: persistence.databaseBytes,
        backupBytes: persistence.backupBytes,
        timingsMs,
    };
}

function parseArgs(argv) {
    const args = { transactions: 100000, json: false };
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg === '--json') args.json = true;
        else if (arg === '--transactions') {
            const value = Number(argv[i + 1]);
            if (!Number.isInteger(value) || value < 2) throw new Error('--transactions must be an integer >= 2.');
            args.transactions = value;
            i += 1;
        } else throw new Error(`Unknown argument: ${arg}`);
    }
    return args;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    try {
        const args = parseArgs(process.argv.slice(2));
        const result = await runScaleBenchmark(args);
        if (args.json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
        else {
            process.stdout.write(
                `Synthetic scale benchmark: ${result.transactions} transactions\n`
                + `Payload ${(result.payloadBytes / 1048576).toFixed(2)} MiB of ${(result.payloadCapBytes / 1048576).toFixed(0)} MiB cap; `
                + `CSV ${(result.csvBytes / 1048576).toFixed(2)} MiB\n`
                + Object.entries(result.timingsMs).map(([k, v]) => `${k}: ${v} ms`).join('\n') + '\n',
            );
        }
    } catch (error) {
        process.stderr.write(`Scale benchmark failed: ${error instanceof Error ? error.message : String(error)}\n`);
        process.exitCode = 1;
    }
}
