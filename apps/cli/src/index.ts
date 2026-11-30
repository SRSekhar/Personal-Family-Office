#!/usr/bin/env node

import { randomUUID } from 'node:crypto';
import { open, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import process from 'node:process';

import {
    convertDashboardBackupToPortfolioInput,
    createReportHtmlFromInput,
    parseCanonicalUtcTimestamp,
} from './portfolio-input.js';
import { parseInvestmentTransactionImportInput } from './ledger-input.js';
import {
    createInvestmentLedgerDuplicateReport,
    renderInvestmentLedgerDuplicateReportHtml,
} from '@pfo/reports';

interface CreateCommand {
    readonly kind: 'create';
    readonly inputPath: string;
    readonly outputPath: string;
    readonly generatedAt: Date | undefined;
    readonly format: 'portfolio-input' | 'dashboard-backup';
    readonly asOfDate: Date | undefined;
    readonly force: boolean;
}

interface CheckDuplicatesCommand {
    readonly kind: 'check-duplicates';
    readonly inputPath: string;
    readonly outputPath: string;
    readonly generatedAt: Date | undefined;
    readonly force: boolean;
}

type CliCommand = CreateCommand | CheckDuplicatesCommand | { readonly kind: 'help' };

const usage = `PFO OS local report CLI

Usage:
  pfo-report create --input <input.json> --output <report.html> [--format portfolio-input|dashboard-backup] [--as-of <UTC timestamp>] [--generated-at <UTC timestamp>] [--force]
  pfo-report check-duplicates --input <transactions.json> --output <report.html> [--generated-at <UTC timestamp>] [--force]
  pfo-report --help

The portfolio-input format requires schemaVersion 1, an asOfDate, and explicit position selections.\nThe dashboard-backup format requires --as-of because export time is not a valuation date.
The check-duplicates format requires schemaVersion 1, a sourceName, and investment transactions. It writes a duplicate report and exits 1 when any duplicate group is found, so an import can be gated on it.
No network access, market data, currency conversion, database, or AI service is used.
Existing output files are not overwritten unless --force is supplied.`;

export function parseCliArguments(args: readonly string[]): CliCommand {
    if (
        args.length === 0 ||
        args[0] === '--help' ||
        args[0] === 'help' ||
        args.includes('--help')
    ) {
        return { kind: 'help' };
    }
    if (args[0] === 'check-duplicates') {
        const { values, force } = parseFlags(args, ['--input', '--output', '--generated-at']);
        const inputPath = values.get('--input');
        const outputPath = values.get('--output');
        if (!inputPath || !outputPath) {
            throw new Error('Both --input and --output are required.');
        }
        const generatedAtValue = values.get('--generated-at');
        return {
            kind: 'check-duplicates',
            inputPath,
            outputPath,
            generatedAt:
                generatedAtValue === undefined
                    ? undefined
                    : parseCanonicalUtcTimestamp(generatedAtValue, '--generated-at'),
            force,
        };
    }
    if (args[0] !== 'create') {
        throw new Error(
            `Unsupported command "${args[0] ?? '(missing)'}". Run pfo-report --help for usage.`,
        );
    }

    const { values, force } = parseFlags(args, [
        '--input',
        '--output',
        '--generated-at',
        '--format',
        '--as-of',
    ]);

    const inputPath = values.get('--input');
    const outputPath = values.get('--output');
    if (!inputPath || !outputPath) {
        throw new Error('Both --input and --output are required.');
    }

    const generatedAtValue = values.get('--generated-at');
    const formatValue = values.get('--format') ?? 'portfolio-input';
    if (formatValue !== 'portfolio-input' && formatValue !== 'dashboard-backup') {
        throw new Error('--format must be portfolio-input or dashboard-backup.');
    }
    const asOfValue = values.get('--as-of');
    const asOfDate =
        asOfValue === undefined ? undefined : parseCanonicalUtcTimestamp(asOfValue, '--as-of');
    if (formatValue === 'dashboard-backup' && asOfDate === undefined) {
        throw new Error(
            '--as-of is required with --format dashboard-backup; export time is not a valuation date.',
        );
    }
    if (formatValue === 'portfolio-input' && asOfDate !== undefined) {
        throw new Error(
            '--as-of is only supported with --format dashboard-backup; portfolio-input includes asOfDate.',
        );
    }

    return {
        kind: 'create',
        inputPath,
        outputPath,
        generatedAt:
            generatedAtValue === undefined
                ? undefined
                : parseCanonicalUtcTimestamp(generatedAtValue, '--generated-at'),
        format: formatValue,
        asOfDate,
        force,
    };
}

function parseFlags(
    args: readonly string[],
    allowedOptions: readonly string[],
): { readonly values: Map<string, string>; readonly force: boolean } {
    const values = new Map<string, string>();
    let force = false;
    for (let index = 1; index < args.length; index += 1) {
        const flag = args[index] ?? '';
        if (flag === '--force') {
            if (force) {
                throw new Error('--force must not be repeated.');
            }
            force = true;
            continue;
        }
        if (!allowedOptions.includes(flag)) {
            throw new Error(`Unsupported option "${flag}". Run pfo-report --help for usage.`);
        }
        if (values.has(flag)) {
            throw new Error(`${flag} must not be repeated.`);
        }
        const value = args[index + 1];
        if (value === undefined || value.startsWith('--')) {
            throw new Error(`${flag} requires a value.`);
        }
        values.set(flag, value);
        index += 1;
    }
    return { values, force };
}

export async function writeReportFile(
    outputPath: string,
    html: string,
    force: boolean,
): Promise<void> {
    if (force) {
        const temporaryPath = join(
            dirname(outputPath),
            `.${basename(outputPath)}.${randomUUID()}.tmp`,
        );
        try {
            await writeFile(temporaryPath, html, { encoding: 'utf8', flag: 'wx' });
            await rename(temporaryPath, outputPath);
        } catch (error) {
            await unlink(temporaryPath).catch(() => undefined);
            throw error;
        }
        return;
    }

    const handle = await open(outputPath, 'wx');
    try {
        await handle.writeFile(html, 'utf8');
        await handle.sync();
    } catch (error) {
        await handle.close();
        await unlink(outputPath).catch(() => undefined);
        throw error;
    }
    await handle.close();
}

export async function runCli(
    args: readonly string[],
    stdout: Pick<NodeJS.WriteStream, 'write'> = process.stdout,
    stderr: Pick<NodeJS.WriteStream, 'write'> = process.stderr
): Promise<number> {
    try {
        const command = parseCliArguments(args);
        if (command.kind === 'help') {
            stdout.write(`${usage}\n`);
            return 0;
        }

        const inputPath = resolve(command.inputPath);
        const outputPath = resolve(command.outputPath);
        if (inputPath === outputPath) {
            throw new Error('Input and output paths must be different.');
        }
        if (!['.html', '.htm'].includes(extname(outputPath).toLowerCase())) {
            throw new Error('Output path must end in .html or .htm.');
        }

        const outputDirectory = await stat(dirname(outputPath));
        if (!outputDirectory.isDirectory()) {
            throw new Error(`Output directory is not a directory: ${dirname(outputPath)}`);
        }

        const inputText = await readFile(inputPath, 'utf8');
        let payload: unknown;
        try {
            payload = JSON.parse(inputText) as unknown;
        } catch {
            throw new Error(`Input file is not valid JSON: ${inputPath}`);
        }

        let reportInput: unknown = payload;
        if (command.kind === 'check-duplicates') {
            const parsed = parseInvestmentTransactionImportInput(payload);
            const report = createInvestmentLedgerDuplicateReport({
                transactions: parsed.transactions,
                detectedAt: command.generatedAt ?? new Date(),
                sourceName: parsed.sourceName,
            });
            const html = renderInvestmentLedgerDuplicateReportHtml(report);
            await writeReportFile(outputPath, html, command.force);
            stdout.write(
                `Duplicate check: ${String(report.transactionCount)} transactions, ${String(report.duplicateGroupCount)} duplicate groups, ${String(report.excessTransactionCount)} excess events — ${report.status}.\n`,
            );
            stdout.write(`Report written: ${outputPath}\n`);
            return report.status === 'clean' ? 0 : 1;
        }
        if (command.format === 'dashboard-backup') {
            if (!command.asOfDate) {
                throw new Error(
                    '--as-of is required with --format dashboard-backup; export time is not a valuation date.',
                );
            }
            reportInput = convertDashboardBackupToPortfolioInput(payload, command.asOfDate);
        }
        const html = createReportHtmlFromInput(reportInput, command.generatedAt ?? new Date());
        await writeReportFile(outputPath, html, command.force);
        stdout.write(`Report written: ${outputPath}\n`);
        return 0;
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        stderr.write(`pfo-report: ${message}\n`);
        return 1;
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    process.exitCode = await runCli(process.argv.slice(2));
}
