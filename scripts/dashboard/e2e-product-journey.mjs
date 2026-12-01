/**
 * Mission 7 product-journey E2E (Playwright, Chromium installed by CI).
 *
 * Runs the important user journeys through the real dashboard UI in a
 * real browser against a loopback-only server with temporary storage:
 *
 *   1. Navigation — every product area is reachable and renders.
 *   2. Family setup — members, institutions, accounts and a manual
 *      holding are created, saved, and still there after a server
 *      restart on the same database.
 *   3. Asset entry — a record is added through the dialog; the
 *      overview net worth updates.
 *   4. Import — a records CSV is imported through the file input.
 *   5. Portfolio — a seeded synthetic ledger renders in the portfolio
 *      overview and in the asset-class views.
 *   6. FIRE planner — readiness is calculated from typed assumptions.
 *   7. Reports — a standalone report downloads with no scripts.
 *   8. Audit & backup — a verified workspace backup is created, a
 *      backtesting backup is created through the real workspace,
 *      listed, and restored through the two-step UI.
 *   9. Login/logout — with the operator-token gate enabled, a wrong
 *      token is refused, the right token signs in, and sign-out ends
 *      the session (protected API answers 401 afterwards).
 *
 * The operator token here is a synthetic test-only value generated
 * for this run; it is never written to the repository. No real
 * household data is used anywhere: the ledger, statement and family
 * fixtures are synthetic and labelled as such in the test.
 *
 * Runs in CI (see `.github/workflows/ci.yml`, "Verify the product
 * journey in a real browser"). Chromium is not available in the
 * development sandbox, so this script is verified there only by
 * `node --check` plus the HTTP-level journey in
 * `e2e-http-journey.mjs`, which exercises the same server paths
 * without a browser.
 */
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { createRequire } from 'node:module';
import { once } from 'node:events';
import { createDashboardServer } from './serve.mjs';
import { BacktestDatasetWorkspace } from '../../packages/backtesting/dist/index.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const OPERATOR_TOKEN = 'e2e-product-journey-' + 'x'.repeat(32);
const NAV_TARGETS = [
    '#overview', '#family-setup', '#net-worth-view', '#records', '#historical-snapshots',
    '#investment-portfolio-overview', '#asset-class-mutual-funds', '#asset-class-indian-equities',
    '#asset-class-fixed-income-retirement', '#asset-class-real-estate', '#family-wealth',
    '#investment-ledger', '#investment-cash-ledger', '#investment-allocation-workspace',
    '#investment-exposure-workspace', '#investment-exposure-policy-workspace',
    '#investment-drawdown-calendar', '#investment-period-comparison', '#investment-performance',
    '#fire-planner', '#goal-tracker', '#cash-flow', '#loan-calculator', '#return-risk-analysis',
    '#growth-projection', '#cagr-calculator', '#tax-estimator', '#research',
    '#backtesting-datasets', '#backtesting-runs', '#paper-portfolio',
    '#investment-statement-reconciliation', '#ledger-reconciliation-findings-log',
    '#ledger-correction-proposals', '#import-management', '#reports', '#audit-backup', '#settings',
];

const LEDGER = {
    'pfo-os.investment-accounts.v1': [
        { id: 'e2e-account-1', name: 'Synthetic brokerage', institution: 'Synthetic broker', type: 'Brokerage', currency: 'INR' },
        { id: 'e2e-account-2', name: 'Synthetic AMC', institution: 'Synthetic AMC', type: 'MutualFund', currency: 'INR' },
    ],
    'pfo-os.investment-instruments.v1': [
        { id: 'e2e-instrument-equity', name: 'Synthetic equity', type: 'Equity', currency: 'INR' },
        { id: 'e2e-instrument-fund', name: 'Synthetic index fund', type: 'MutualFund', currency: 'INR' },
    ],
    'pfo-os.investment-transactions.v1': [
        {
            id: 'e2e-tx-1', accountId: 'e2e-account-1', instrumentId: 'e2e-instrument-equity', type: 'Purchase',
            cashAmount: { amount: -20000, currency: 'INR' }, quantity: 10,
            unitPrice: { amount: 2000, currency: 'INR' }, date: '2026-10-01T00:00:00.000Z',
            recordedAt: '2026-10-02T00:00:00.000Z',
        },
        {
            id: 'e2e-tx-2', accountId: 'e2e-account-2', instrumentId: 'e2e-instrument-fund', type: 'Purchase',
            cashAmount: { amount: -50000, currency: 'INR' }, quantity: 50,
            unitPrice: { amount: 1000, currency: 'INR' }, date: '2026-10-01T00:00:00.000Z',
            recordedAt: '2026-10-02T00:00:00.000Z',
        },
    ],
    'pfo-os.investment-valuations.v1': [
        { id: 'e2e-val-1', instrumentId: 'e2e-instrument-equity', price: 2200, date: '2026-11-30', recordedAt: '2026-11-30T00:00:00.000Z', currency: 'INR' },
        { id: 'e2e-val-2', instrumentId: 'e2e-instrument-fund', price: 1100, date: '2026-11-30', recordedAt: '2026-11-30T00:00:00.000Z', currency: 'INR' },
    ],
};

// Synthetic two-bar dataset in the canonical PFO backtest CSV format
// (same shape as the serve.test.mjs round-trip fixture). No live
// market data; prices are synthetic INR values.
const BACKTEST_CSV = [
    '#PFO-BACKTEST-DATASET,1,OHLCV',
    'startAt,endAt,open,high,low,close,volume,availableAt,recordedAt,providerInstrumentId',
    '2026-01-01T00:00:00.000Z,2026-01-01T10:00:00.000Z,100,110,95,105,1000,2026-01-01T10:05:00.000Z,2026-01-01T11:00:00.000Z,SYN-1',
    '2026-01-02T00:00:00.000Z,2026-01-02T10:00:00.000Z,110,120,108,115,1200,2026-01-02T10:05:00.000Z,2026-01-02T11:00:00.000Z,SYN-1',
].join('\r\n') + '\r\n';
const BACKTEST_METADATA = {
    id: 'e2e-synthetic-daily', version: 1,
    instrument: { instrumentId: 'e2e-instrument-1', name: 'Synthetic E2E instrument', currency: 'INR', symbol: 'SYN', exchange: 'NSE' },
    interval: '1d', adjustmentBasis: 'unadjusted', marketTimeZone: 'Asia/Kolkata',
    source: {
        kind: 'user-supplied', name: 'Synthetic E2E fixture', licenseName: 'Synthetic fixture terms',
        licenseStatus: 'reviewed', attributionText: 'Synthetic test data; not live market data.',
        retrievedAt: '2026-01-01T00:00:00.000Z', licenseReviewedAt: '2026-01-01T00:00:00.000Z',
        pointInTimeStatus: 'per-observation',
    },
    recordedAt: '2026-01-03T12:00:00.000Z',
    coverage: {
        startAt: '2025-12-31T00:00:00.000Z', endAt: '2026-01-02T23:59:59.000Z', status: 'complete',
        expectedBarEndAt: ['2026-01-01T10:00:00.000Z', '2026-01-02T10:00:00.000Z'],
    },
};

let server;
let browser;
let temporaryDirectory;
let backtestWorkspace;
let backtestOptions;

/**
 * The safe managed restore, mirroring startDashboardServer: a backup
 * is restored into a fresh generation directory (never over the live
 * store) and integrity-checked before the server reports success.
 * createDashboardServer leaves restore unconfigured (null) unless
 * this is supplied, so the audit & backup UI restore would 503
 * without it.
 */
function makeRestoreBacktestBackup(storageRoot, backupDirectory) {
    return async (backupId) => {
        const generationId = randomUUID();
        const catalogPath = join(storageRoot, 'backtesting-catalog-restores', generationId, 'catalog.sqlite');
        const artifactDirectory = join(storageRoot, 'backtesting-artifact-restores', generationId);
        const restored = await BacktestDatasetWorkspace.restoreBackup(join(backupDirectory, backupId), {
            env: { ...process.env, PFO_BACKTEST_CATALOG_PATH: catalogPath, PFO_BACKTEST_ARTIFACT_DIRECTORY: artifactDirectory },
        });
        try {
            const integrity = await restored.checkIntegrity();
            if (!integrity.ok) throw new Error('Restored candidate failed its final integrity check.');
        } finally { restored.close(); }
        const quotePowerShell = (value) => "'" + value.replaceAll("'", "''") + "'";
        const quoteBash = (value) => "'" + value.replaceAll("'", "'\\''") + "'";
        return {
            backupId, catalogPath, artifactDirectory, verified: true,
            powershell: '$env:PFO_BACKTEST_CATALOG_PATH = ' + quotePowerShell(catalogPath) + '; $env:PFO_BACKTEST_ARTIFACT_DIRECTORY = ' + quotePowerShell(artifactDirectory) + '; $env:PFO_BACKTEST_BACKUP_DIRECTORY = ' + quotePowerShell(backupDirectory) + '; $env:PFO_BACKTESTING_ENABLED = "true"; pnpm dashboard:serve',
            bash: 'export PFO_BACKTEST_CATALOG_PATH=' + quoteBash(catalogPath) + ' PFO_BACKTEST_ARTIFACT_DIRECTORY=' + quoteBash(artifactDirectory) + ' PFO_BACKTEST_BACKUP_DIRECTORY=' + quoteBash(backupDirectory) + ' PFO_BACKTESTING_ENABLED=true && pnpm dashboard:serve',
        };
    };
}

async function startServer(databasePath, options = {}) {
    server = createDashboardServer(undefined, { databasePath, ...options });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    return 'http://127.0.0.1:' + address.port + '/';
}

async function stopServer() {
    if (!server) return;
    await new Promise((resolve) => server.close(() => resolve()));
    server = null;
}

function trackPageErrors(page) {
    const pageErrors = [];
    page.on('pageerror', (error) => {
        if (error.message.includes("document is sandboxed and lacks the 'allow-same-origin' flag")) return;
        pageErrors.push(error.message);
    });
    return pageErrors;
}

function assertNoPageErrors(pageErrors, step) {
    assert.deepEqual(pageErrors, [], 'no page errors during ' + step + ' (got: ' + pageErrors.join(' | ') + ')');
}

try {
    temporaryDirectory = await mkdtemp(join(tmpdir(), 'pfo-e2e-journey-'));
    const databasePath = join(temporaryDirectory, 'pfo-os.sqlite');
    const storageRoot = join(temporaryDirectory, 'backtesting');
    backtestWorkspace = BacktestDatasetWorkspace.open({
        env: {
            PFO_BACKTEST_CATALOG_PATH: join(storageRoot, 'catalog', 'catalog.sqlite'),
            PFO_BACKTEST_ARTIFACT_DIRECTORY: join(storageRoot, 'artifacts'),
        },
        repositoryRoot: process.cwd(),
    });
    await backtestWorkspace.importCsv(Buffer.from(BACKTEST_CSV, 'utf8'), BACKTEST_METADATA);
    const backupDirectory = join(storageRoot, 'managed-backups');
    backtestOptions = {
        backtestWorkspace,
        backtestBackupDirectory: backupDirectory,
        restoreBacktestBackup: makeRestoreBacktestBackup(storageRoot, backupDirectory),
    };

    let baseUrl = await startServer(databasePath, backtestOptions);
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ acceptDownloads: true });
    const page = await context.newPage();
    const pageErrors = trackPageErrors(page);
    await context.addInitScript((collections) => {
        for (const [key, value] of Object.entries(collections)) {
            globalThis.localStorage.setItem(key, JSON.stringify(value));
        }
    }, LEDGER);

    // 1. Navigation: every product area renders.
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    assert.equal(await page.locator('#operator-auth-login').isHidden(), true,
        'with the gate off there is no login form');
    for (const target of NAV_TARGETS) {
        const section = page.locator(target);
        assert.equal(await section.count(), 1, 'section ' + target + ' must exist');
    }
    await page.locator('.nav-item[href="#family-setup"]').click();
    await page.waitForFunction(() => globalThis.location.hash === '#family-setup');
    assert.equal(await page.locator('.nav-item[href="#family-setup"]').getAttribute('aria-current'), 'page');
    assertNoPageErrors(pageErrors, 'navigation');

    // Private workspace: the family record and the ledger live here.
    await page.locator('#switch-private-button').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#workspace-label')?.textContent === 'PRIVATE WORKSPACE');

    // 2. Family setup: create, save, reload, restart.
    await page.goto(baseUrl + '#family-setup', { waitUntil: 'networkidle' });
    await page.locator('#family-member-name').fill('E2E Self');
    await page.locator('#family-member-relationship').fill('self');
    await page.locator('#family-member-form button[type="submit"]').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#family-members-list')?.textContent.includes('E2E Self'));
    await page.locator('#family-institution-name').fill('Synthetic Bank');
    await page.locator('#family-institution-kind').selectOption('bank');
    await page.locator('#family-institution-form button[type="submit"]').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#family-institutions-list')?.textContent.includes('Synthetic Bank'));
    await page.locator('#family-account-name').fill('E2E Savings');
    await page.locator('#family-account-member').selectOption({ index: 1 });
    await page.locator('#family-account-institution').selectOption({ index: 1 });
    await page.locator('#family-account-form button[type="submit"]').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#family-accounts-list')?.textContent.includes('E2E Savings'));
    await page.locator('#family-holding-member').selectOption({ index: 1 });
    await page.locator('#family-holding-class').fill('Real estate');
    await page.locator('#family-holding-description').fill('E2E test flat');
    await page.locator('#family-holding-value').fill('5000000');
    await page.locator('#family-holding-source').fill('Synthetic test deed');
    await page.locator('#family-holding-asof').fill('2026-11-30');
    await page.locator('#family-holding-form button[type="submit"]').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#family-holdings-list')?.textContent.includes('E2E test flat'));
    assert.match(await page.locator('#family-setup-verified').innerText(), /₹50,00,000\.00/);
    await page.locator('#family-setup-save').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#family-setup-status')?.textContent.includes('Saved to the local database'));
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForFunction(() => globalThis.document.querySelector('#family-members-list')?.textContent.includes('E2E Self'));
    await stopServer();
    baseUrl = await startServer(databasePath, backtestOptions);
    await page.goto(baseUrl + '#family-setup', { waitUntil: 'networkidle' });
    await page.waitForFunction(() => globalThis.document.querySelector('#family-members-list')?.textContent.includes('E2E Self'),
        null, { timeout: 10000 });
    assert.match(await page.locator('#family-holdings-list').innerText(), /E2E test flat/,
        'the family record must survive a server restart on the same database');
    assertNoPageErrors(pageErrors, 'family setup');

    // 3. Asset entry through the add-record dialog.
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    if (await page.locator('#switch-private-button').isVisible()) {
        await page.locator('#switch-private-button').click();
        await page.waitForFunction(() => globalThis.document.querySelector('#workspace-label')?.textContent === 'PRIVATE WORKSPACE');
    }
    await page.locator('#add-record-button').click();
    await page.locator('#record-name').fill('E2E Emergency fund');
    await page.locator('#record-value').fill('250000');
    await page.locator('#record-form button[type="submit"]').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#record-count')?.textContent.trim() !== '0');
    assert.match(await page.locator('#net-worth').innerText(), /₹2,50,000/,
        'the overview net worth must include the record just added');
    assertNoPageErrors(pageErrors, 'asset entry');

    // 4. Import a records CSV through the file input. The CSV import
    // replaces the private records, so it asks for confirmation first;
    // accept that dialog, then check the replacement landed.
    const csvPath = join(temporaryDirectory, 'records.csv');
    await writeFile(csvPath, 'Name,Category,Type,Value,Currency\nE2E Imported deposit,Deposits,asset,100000,INR\n', 'utf8');
    page.once('dialog', (dialog) => { void dialog.accept(); });
    await page.locator('#import-csv-file').setInputFiles(csvPath);
    await page.waitForFunction(() => globalThis.document.querySelector('#toast')?.textContent.includes('Imported 1 financial records'));
    await page.waitForFunction(() => globalThis.document.querySelector('#record-count')?.textContent.trim() === '1');
    assert.match(await page.locator('#net-worth').innerText(), /₹1,00,000/,
        'the imported record must replace the records and set the overview net worth');
    assertNoPageErrors(pageErrors, 'CSV import');

    // 5. Portfolio overview and asset-class views from the seeded ledger.
    await page.goto(baseUrl + '#investment-portfolio-overview', { waitUntil: 'networkidle' });
    await page.locator('#investment-portfolio-overview-as-of').fill('2026-11-30');
    await page.locator('#investment-portfolio-overview-as-of').dispatchEvent('change');
    await page.waitForFunction(() => globalThis.document.querySelectorAll('#investment-portfolio-overview-holding-rows tr').length === 2);
    assert.match(await page.locator('#investment-portfolio-overview-holding-rows').innerText(), /Synthetic equity/);
    assert.match(await page.locator('#investment-portfolio-overview-holding-rows').innerText(), /Synthetic index fund/);
    await page.goto(baseUrl + '#asset-class-mutual-funds', { waitUntil: 'networkidle' });
    await page.waitForFunction(() => globalThis.document.querySelector('#asset-class-mutual-funds-rows')?.textContent.includes('Synthetic index fund'));
    await page.goto(baseUrl + '#asset-class-indian-equities', { waitUntil: 'networkidle' });
    await page.waitForFunction(() => globalThis.document.querySelector('#asset-class-indian-equities-rows')?.textContent.includes('Synthetic equity'));
    await page.goto(baseUrl + '#asset-class-real-estate', { waitUntil: 'networkidle' });
    await page.waitForFunction(() => globalThis.document.querySelector('#asset-class-real-estate-rows')?.textContent.includes('E2E test flat'));
    assert.match(await page.locator('#asset-class-real-estate-rows').innerText(), /verified/,
        'the manual holding must show its valuation basis');
    assertNoPageErrors(pageErrors, 'portfolio and asset-class views');

    // 6. FIRE planner from typed assumptions.
    await page.goto(baseUrl + '#fire-planner', { waitUntil: 'networkidle' });
    await page.locator('#fire-current-portfolio').fill('2500000');
    await page.locator('#fire-annual-contribution').fill('300000');
    await page.locator('#fire-return').fill('7');
    await page.locator('#fire-inflation').fill('3.5');
    await page.locator('#fire-planner-form button[type="submit"]').click();
    await page.waitForFunction(() => !globalThis.document.querySelector('#fire-results')?.hidden);
    assert.notEqual((await page.locator('#fire-target-corpus').innerText()).trim(), '—');
    assert.notEqual((await page.locator('#fire-projected-portfolio').innerText()).trim(), '—');
    assertNoPageErrors(pageErrors, 'FIRE planner');

    // 7. Reports: a standalone ratios report downloads with no scripts.
    const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#export-financial-ratios-html').click(),
    ]);
    assert.equal(download.suggestedFilename().endsWith('.html'), true);
    const reportPath = join(temporaryDirectory, download.suggestedFilename());
    await download.saveAs(reportPath);
    const report = await readFile(reportPath, 'utf8');
    assert.match(report, /<!doctype html/i);
    assert.doesNotMatch(report, /<script\b/i, 'offline reports must not contain executable scripts');
    assertNoPageErrors(pageErrors, 'reports');

    // 8. Audit & backup: verified workspace backup, backtesting backup, restore.
    await page.goto(baseUrl + '#audit-backup', { waitUntil: 'networkidle' });
    await page.locator('#database-save-button').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#toast')?.textContent.includes('Complete private workspace saved'));
    await page.locator('#audit-backup-workspace-button').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#audit-backup-message')?.textContent.includes('Verified SQLite backup created'));
    await page.locator('#audit-backup-backtesting-button').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#audit-backup-list')?.textContent.includes('backup-'));
    await page.waitForFunction(() => globalThis.document.querySelector('#audit-backup-message')?.textContent.includes('Backtesting backup created'));
    const restoreButton = page.locator('#audit-backup-list .family-row button').first();
    await restoreButton.click();
    assert.equal(await restoreButton.innerText(), 'Confirm restore', 'restore is two-step');
    await restoreButton.click();
    await page.waitForFunction(() => globalThis.document.querySelector('#audit-backup-message')?.textContent.includes('restored and verified'));
    assertNoPageErrors(pageErrors, 'audit and backup');

    // 9. Login/logout with the operator-token gate enabled.
    await stopServer();
    baseUrl = await startServer(databasePath, {
        ...backtestOptions,
        operatorAuth: { enabled: true, token: OPERATOR_TOKEN },
    });
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    assert.equal(await page.locator('#operator-auth-login').isVisible(), true, 'the login form shows when the gate is on');
    await page.locator('#operator-auth-token').fill('wrong-token-that-is-long-enough-1234');
    await page.locator('#operator-auth-login button[type="submit"]').click();
    await page.waitForFunction(() => !globalThis.document.querySelector('#operator-auth-error')?.hidden);
    const denied = await page.evaluate(async (url) => {
        const response = await globalThis.fetch(url + 'api/v1/workspace');
        return response.status;
    }, baseUrl);
    assert.equal(denied, 401, 'a wrong token must not authorize the workspace API');
    await page.locator('#operator-auth-token').fill(OPERATOR_TOKEN);
    await page.locator('#operator-auth-login button[type="submit"]').click();
    await page.waitForFunction(() => !globalThis.document.querySelector('#operator-auth-session')?.hidden);
    const allowed = await page.evaluate(async (url) => {
        const response = await globalThis.fetch(url + 'api/v1/workspace');
        return response.status;
    }, baseUrl);
    assert.equal(allowed, 200, 'a signed-in session must authorize the workspace API');
    await page.locator('#operator-auth-logout').click();
    await page.waitForFunction(() => !globalThis.document.querySelector('#operator-auth-login')?.hidden);
    const afterLogout = await page.evaluate(async (url) => {
        const response = await globalThis.fetch(url + 'api/v1/workspace');
        return response.status;
    }, baseUrl);
    assert.equal(afterLogout, 401, 'sign-out must end the session');
    assertNoPageErrors(pageErrors, 'login and logout');

    process.stdout.write('PASS: product journey — navigation, family setup, asset entry, import, portfolio, FIRE, reports, backup/restore, login/logout.\n');
} catch (error) {
    process.stderr.write('FAIL: product journey — ' + (error instanceof Error ? error.stack : String(error)) + '\n');
    process.exitCode = 1;
} finally {
    try { await browser?.close(); } catch { /* already closed */ }
    await stopServer();
    try { backtestWorkspace?.close(); } catch { /* already closed */ }
    if (temporaryDirectory) await rm(temporaryDirectory, { recursive: true, force: true });
}
