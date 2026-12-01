#!/usr/bin/env node
import { access, copyFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const source = resolve(root, 'packages/calculators/dist');
const destination = resolve(root, 'apps/dashboard/calculators-runtime');
const analyticsSource = resolve(root, 'packages/analytics/dist');
const analyticsDestination = resolve(root, 'apps/dashboard/analytics-runtime');
const reportSource = resolve(root, 'packages/reports/dist');
const reportDestination = resolve(root, 'apps/dashboard/reports-runtime');

const copies = [
    ...[
        'CompoundGrowth.js',
        'Cagr.js',
        'FireReadiness.js',
        'FireScenarioComparison.js',
        'RequiredFireContribution.js',
        'GoalProgress.js',
        'FinancialPlanning.js',
        'ProgressiveTaxMath.js',
        'LoanAmortizationMath.js',
        'Xirr.js',
        'InvestmentPerformanceMath.js',
        'InvestmentDrawdownMath.js',
    ].map((name) => [resolve(source, name), resolve(destination, name)]),
    [resolve(analyticsSource, 'RiskAnalysis.js'), resolve(analyticsDestination, 'RiskAnalysis.js')],
    [
        resolve(analyticsSource, 'DiversificationAnalysis.js'),
        resolve(analyticsDestination, 'DiversificationAnalysis.js'),
    ],
    [
        resolve(analyticsSource, 'FinancialRatios.js'),
        resolve(analyticsDestination, 'FinancialRatios.js'),
    ],
    [
        resolve(reportSource, 'FireScenarioReport.js'),
        resolve(reportDestination, 'FireScenarioReport.js'),
    ],
    [
        resolve(reportSource, 'FinancialPlanningReport.js'),
        resolve(reportDestination, 'FinancialPlanningReport.js'),
    ],
];

// Fail with an actionable message instead of a bare ENOENT when the
// packages have not been built yet: the dashboard runtime modules are
// copies of built package output, so a missing source means `pnpm build`
// has not run (or failed) on this checkout.
const missing = [];
for (const [from] of copies) {
    try {
        await access(from);
    } catch {
        missing.push(from);
    }
}
if (missing.length > 0) {
    throw new Error(
        'Cannot prepare dashboard runtime modules; the following built files are missing:\n' +
            missing.map((path) => `  ${path}`).join('\n') +
            '\nRun `pnpm build` first, then re-run this script.',
    );
}

await mkdir(destination, { recursive: true });
await mkdir(analyticsDestination, { recursive: true });
await mkdir(reportDestination, { recursive: true });
for (const [from, to] of copies) {
    await copyFile(from, to);
}
process.stdout.write('Prepared local calculator, analytics, and report modules.\n');
