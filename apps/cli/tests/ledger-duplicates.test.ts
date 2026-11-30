import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { PassThrough } from 'node:stream';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { parseInvestmentTransactionImportInput } from '../src/ledger-input.js';
import { parseCliArguments, runCli } from '../src/index.js';

const fixturePath = new URL('../examples/sample-transactions.json', import.meta.url);
const sampleTransactions: unknown = JSON.parse(await readFile(fixturePath, 'utf8'));
const temporaryDirectories: string[] = [];

async function createTemporaryDirectory(): Promise<string> {
    const path = await mkdtemp(join(tmpdir(), 'pfo-cli-ledger-test-'));
    temporaryDirectories.push(path);
    return path;
}

afterEach(async () => {
    await Promise.all(
        temporaryDirectories.splice(0).map((path) => rm(path, { recursive: true, force: true })),
    );
});

function captureStreams(): {
    readonly stdout: PassThrough;
    readonly stderr: PassThrough;
    readonly readStdout: () => string;
    readonly readStderr: () => string;
} {
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    let stdoutText = '';
    let stderrText = '';
    stdout.on('data', (chunk: Buffer) => {
        stdoutText += chunk.toString('utf8');
    });
    stderr.on('data', (chunk: Buffer) => {
        stderrText += chunk.toString('utf8');
    });
    return { stdout, stderr, readStdout: () => stdoutText, readStderr: () => stderrText };
}

describe('parseInvestmentTransactionImportInput', () => {
    it('parses the synthetic fixture into validated transactions', () => {
        const parsed = parseInvestmentTransactionImportInput(sampleTransactions);

        expect(parsed.sourceName).toBe('Synthetic broker export (fixture)');
        expect(parsed.transactions).toHaveLength(5);
        expect(parsed.transactions[0]?.cashAmount.amount).toBe(-1_000);
    });

    it('rejects unknown envelope and transaction fields', () => {
        expect(() =>
            parseInvestmentTransactionImportInput({
                ...(sampleTransactions as object),
                unexpected: true,
            }),
        ).toThrow('input contains unsupported field(s): unexpected');

        const invalid = structuredClone(sampleTransactions) as {
            transactions: Array<Record<string, unknown>>;
        };
        invalid.transactions[0] = { ...invalid.transactions[0], unexpected: true };
        expect(() => parseInvestmentTransactionImportInput(invalid)).toThrow(
            'input.transactions[0] contains unsupported field(s): unexpected',
        );
    });

    it('rejects a transaction whose trade cash does not reconcile, naming its path', () => {
        const invalid = structuredClone(sampleTransactions) as {
            transactions: Array<{ cashAmount: { amount: number } }>;
        };
        const firstTransaction = invalid.transactions[0];
        if (!firstTransaction) {
            throw new Error('Sample fixture must include one transaction.');
        }
        firstTransaction.cashAmount.amount = -999;
        expect(() => parseInvestmentTransactionImportInput(invalid)).toThrow(
            'input.transactions[0]: Trade cash amount must reconcile',
        );
    });

    it('rejects non-canonical timestamps and unknown types', () => {
        const invalid = structuredClone(sampleTransactions) as {
            transactions: Array<Record<string, unknown>>;
        };
        invalid.transactions[0] = { ...invalid.transactions[0], date: '2026-01-15' };
        expect(() => parseInvestmentTransactionImportInput(invalid)).toThrow(
            'input.transactions[0].date must be a canonical ISO-8601 UTC timestamp',
        );

        const wrongType = structuredClone(sampleTransactions) as {
            transactions: Array<Record<string, unknown>>;
        };
        wrongType.transactions[0] = { ...wrongType.transactions[0], type: 'Transfer' };
        expect(() => parseInvestmentTransactionImportInput(wrongType)).toThrow(
            'input.transactions[0].type must be one of:',
        );
    });
});

describe('parseCliArguments for check-duplicates', () => {
    it('parses input, output, generated-at and force', () => {
        const result = parseCliArguments([
            'check-duplicates',
            '--input',
            'tx.json',
            '--output',
            'report.html',
            '--generated-at',
            '2026-11-30T03:15:00.000Z',
            '--force',
        ]);

        expect(result.kind).toBe('check-duplicates');
        if (result.kind === 'check-duplicates') {
            expect(result.inputPath).toBe('tx.json');
            expect(result.generatedAt?.toISOString()).toBe('2026-11-30T03:15:00.000Z');
            expect(result.force).toBe(true);
        }
    });

    it('requires input and output and rejects create-only options', () => {
        expect(() => parseCliArguments(['check-duplicates', '--input', 'tx.json'])).toThrow(
            'Both --input and --output are required.',
        );
        expect(() =>
            parseCliArguments([
                'check-duplicates',
                '--input',
                'tx.json',
                '--output',
                'report.html',
                '--format',
                'portfolio-input',
            ]),
        ).toThrow('Unsupported option "--format"');
    });
});

describe('runCli check-duplicates end-to-end', () => {
    it('exits 1 with a duplicate report for the synthetic fixture', async () => {
        const directory = await createTemporaryDirectory();
        const inputPath = join(directory, 'transactions.json');
        const outputPath = join(directory, 'duplicates.html');
        await writeFile(inputPath, JSON.stringify(sampleTransactions), 'utf8');
        const streams = captureStreams();

        const exitCode = await runCli(
            [
                'check-duplicates',
                '--input',
                inputPath,
                '--output',
                outputPath,
                '--generated-at',
                '2026-11-30T03:15:00.000Z',
            ],
            streams.stdout,
            streams.stderr,
        );

        expect(exitCode).toBe(1);
        expect(streams.readStdout()).toContain(
            'Duplicate check: 5 transactions, 2 duplicate groups, 2 excess events — duplicates-found.',
        );
        expect(streams.readStdout()).toContain('Report written:');
        expect(streams.readStderr()).toBe('');
        const html = await readFile(outputPath, 'utf8');
        expect(html).toContain('Duplicates found');
        expect(html).toContain('duplicate-external-reference');
        expect(html).toContain('suspected-identical-fields');
        expect(html).toContain('sample-tx-1');
        expect(html).not.toContain('<script');
    });

    it('exits 0 with a clean report when no duplicates exist', async () => {
        const directory = await createTemporaryDirectory();
        const inputPath = join(directory, 'transactions.json');
        const outputPath = join(directory, 'duplicates.html');
        const clean = structuredClone(sampleTransactions) as {
            transactions: Array<Record<string, unknown>>;
        };
        clean.transactions = clean.transactions.slice(0, 1).concat(clean.transactions.slice(2, 4));
        await writeFile(inputPath, JSON.stringify(clean), 'utf8');
        const streams = captureStreams();

        const exitCode = await runCli(
            [
                'check-duplicates',
                '--input',
                inputPath,
                '--output',
                outputPath,
                '--generated-at',
                '2026-11-30T03:15:00.000Z',
            ],
            streams.stdout,
            streams.stderr,
        );

        expect(exitCode).toBe(0);
        expect(streams.readStdout()).toContain(
            'Duplicate check: 3 transactions, 0 duplicate groups, 0 excess events — clean.',
        );
        const html = await readFile(outputPath, 'utf8');
        expect(html).toContain('No duplicates detected');
    });

    it('fails without writing a report when the input is malformed', async () => {
        const directory = await createTemporaryDirectory();
        const inputPath = join(directory, 'transactions.json');
        const outputPath = join(directory, 'duplicates.html');
        const invalid = structuredClone(sampleTransactions) as {
            transactions: Array<{ cashAmount: { amount: number } }>;
        };
        const firstTransaction = invalid.transactions[0];
        if (!firstTransaction) {
            throw new Error('Sample fixture must include one transaction.');
        }
        firstTransaction.cashAmount.amount = -999;
        await writeFile(inputPath, JSON.stringify(invalid), 'utf8');
        const streams = captureStreams();

        const exitCode = await runCli(
            ['check-duplicates', '--input', inputPath, '--output', outputPath],
            streams.stdout,
            streams.stderr,
        );

        expect(exitCode).toBe(1);
        expect(streams.readStderr()).toContain('Trade cash amount must reconcile');
        await expect(readFile(outputPath, 'utf8')).rejects.toThrow();
    });
});
