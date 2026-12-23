import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import process from 'node:process';
import { createRequire } from 'node:module';
import { once } from 'node:events';
import { createDashboardServer } from './serve.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

let server;
let browser;
let temporaryDirectory;

async function assertOfflineReport(download, expectedFilename, expectedText) {
    assert.equal(download.suggestedFilename(), expectedFilename);
    const path = join(temporaryDirectory, expectedFilename);
    await download.saveAs(path);
    const html = await readFile(path, 'utf8');
    assert.match(html, /<!doctype html/i, 'report should be a standalone HTML document');
    assert.ok(html.includes(expectedText), `report should contain expected assumption text: ${expectedText}`);
    assert.doesNotMatch(html, /<script\b/i, 'offline report must not contain executable scripts');
    assert.doesNotMatch(html, /<(?:script|link|img)\b[^>]*(?:src|href)=["']https?:\/\//i,
        'offline report must not depend on remote assets');
    return html;
}

async function assertOpensWithoutNetwork(browserInstance, reportPath, expectedText) {
    const offlineContext = await browserInstance.newContext();
    const offlinePage = await offlineContext.newPage();
    const externalRequests = [];
    offlinePage.on('request', (request) => {
        if (/^https?:\/\//i.test(request.url())) externalRequests.push(request.url());
    });
    await offlinePage.route(/^https?:\/\//i, (route) => route.abort());
    await offlinePage.goto(pathToFileURL(reportPath).href);
    assert.ok((await offlinePage.locator('body').innerText()).includes(expectedText),
        'standalone report should render its essential content when opened from a local file');
    assert.deepEqual(externalRequests, [],
        'opening a standalone report must not attempt any HTTP or HTTPS requests');
    await offlineContext.close();
}

// Ruling 7A blank-field coverage. Every list below is asserted empty
// BEFORE anything fills or copies into those fields, and again after a
// real reload: a fragment-only navigation (goto with a new #hash) does
// not clear inputs, so asserting blank after one would either fail on
// values typed earlier in the run or, worse, be skipped while a fill
// silently overwrites a prefill regression.
const FIRE_PLANNER_ASSUMPTION_FIELDS = ['fire-return', 'fire-inflation', 'fire-withdrawal'];
const FIRE_COMPARE_ASSUMPTION_FIELDS = ['a', 'b', 'c'].flatMap((key) =>
    ['contribution', 'return', 'inflation', 'withdrawal'].map((field) => `fire-compare-${key}-${field}`));
const FIRE_SIMULATOR_REQUIRED_FIELDS = [
    'firesim-age', 'firesim-growth', 'firesim-return', 'firesim-inflation',
    'firesim-expenses', 'firesim-withdrawal', 'firesim-target-age', 'firesim-life-age'
];
// Optional in the form, but explicit-only when used: Monte Carlo
// volatility and the simulator scenario return/inflation assumptions
// must also start empty, never prefilled.
const FIRE_SIMULATOR_EXPLICIT_FIELDS = [
    'firesim-mc-volatility',
    'firesim-scenario-a-name', 'firesim-scenario-a-return', 'firesim-scenario-a-inflation',
    'firesim-scenario-b-name', 'firesim-scenario-b-return', 'firesim-scenario-b-inflation'
];

async function assertBlankFields(page, ids, context) {
    for (const id of ids) {
        assert.equal(await page.locator(`#${id}`).inputValue(), '',
            `${context}: #${id} must start empty, never prefilled (ruling 7A)`);
    }
}

async function fillFields(page, values) {
    for (const [id, value] of Object.entries(values)) {
        await page.locator(`#${id}`).fill(value);
    }
}

try {
    temporaryDirectory = await mkdtemp(join(tmpdir(), 'pfo-fire-browser-'));
    server = createDashboardServer(undefined, { databasePath: join(temporaryDirectory, 'pfo-os.sqlite') });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const baseUrl = `http://127.0.0.1:${address.port}/`;

    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ acceptDownloads: true });
    await context.addInitScript(() => {
        globalThis.__pfoPrintInvoked = false;
        globalThis.print = () => {
            globalThis.__pfoPrintInvoked = true;
        };
    });
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));

    // Wait for the load event and then for rendered content, not networkidle: the
    // dashboard loads 19 module scripts plus several load-time API calls, and
    // networkidle timed out in CI (PR #505, run 46614535706) even though every
    // request completes in milliseconds. Playwright likewise discourages
    // networkidle as a readiness signal. The locator assertion below still
    // verifies the rendered sample-workspace content.
    await page.goto(baseUrl, { waitUntil: 'load' });
    await page.locator('#historical-snapshots-source').waitFor();
    assert.equal(await page.locator('#historical-snapshots-source').innerText(), 'Fictional development fixture · not saved');
    assert.equal(await page.locator('#historical-snapshot-rows tr').count(), 3,
        'local development sample workspace should show fictional multi-year history points only');
    assert.equal(await page.evaluate(() => globalThis.globalThis.localStorage.getItem('pfo-os.historical-snapshots.v1')), null,
        'fictional history fixtures must never be written to browser storage');
    assert.equal(await page.locator('#historical-net-worth-chart li').count(), 3,
        'the trend chart should contain one point per actual sample snapshot');
    assert.ok(!(await page.locator('#historical-net-worth-chart').innerText()).includes('2023'),
        'sample history must not invent a missing year');
    const cancelledDemoImport = page.waitForEvent('dialog');
    await page.locator('#import-file').setInputFiles({
        name: 'cancelled-demo-import.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify({
            schemaVersion: 1,
            currency: 'INR',
            records: [{ name: 'Must not import', category: 'Investments', type: 'asset', value: 100 }]
        }))
    });
    const cancelledDemoImportDialog = await cancelledDemoImport;
    assert.match(cancelledDemoImportDialog.message(), /Backup import preview/);
    await cancelledDemoImportDialog.dismiss();
    await page.waitForFunction(() => globalThis.document.querySelector('#toast')?.textContent.includes('Import cancelled.'));
    assert.equal(await page.locator('#workspace-label').innerText(), 'SAMPLE WORKSPACE',
        'cancelling a backup import must not switch away from the sample workspace');
    assert.ok(!(await page.locator('#records-body').innerText()).includes('Must not import'),
        'cancelling a backup import must not import any records');

    const cancelledCsvImport = new Promise((resolve) => {
        page.once('dialog', async (dialog) => {
            const message = dialog.message();
            await dialog.dismiss();
            resolve(message);
        });
    });
    await page.locator('#import-csv-file').setInputFiles({
        name: 'cancelled-records.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from('Name,Category,Type,Value,Currency\r\n"Should not appear","Cash & deposits","asset",100,"INR"\r\n')
    });
    assert.match(await cancelledCsvImport, /cash-flow transactions, budgets, and historical snapshots are preserved/i);
    await page.waitForFunction(() => globalThis.document.querySelector('#toast')?.textContent.includes('CSV import cancelled.'));
    assert.equal(await page.locator('#workspace-label').innerText(), 'SAMPLE WORKSPACE',
        'cancelling a CSV import from the sample workspace must not switch workspaces');
    assert.ok(!(await page.locator('#records-body').innerText()).includes('Should not appear'),
        'cancelling a CSV import must not change the sample records');
    process.stdout.write('PASS: cancelling CSV replacement preserves the current workspace and all saved data.\n');

    await page.evaluate(() => {
        const originalSetItem = globalThis.Storage.prototype.setItem;
        globalThis.__pfoOriginalSetItem = originalSetItem;
        let failNextPrivateWrite = true;
        globalThis.Storage.prototype.setItem = function (key, value) {
            if (failNextPrivateWrite && key === 'pfo-os.dashboard.private.v1') {
                failNextPrivateWrite = false;
                throw new globalThis.DOMException('Simulated storage quota failure', 'QuotaExceededError');
            }
            return originalSetItem.call(this, key, value);
        };
    });
    const failedDemoImport = page.waitForEvent('dialog');
    await page.locator('#import-file').setInputFiles({
        name: 'failed-demo-import.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify({
            schemaVersion: 1,
            currency: 'INR',
            records: [{ name: 'Must not replace workspace', category: 'Investments', type: 'asset', value: 100 }]
        }))
    });
    const failedDemoImportDialog = await failedDemoImport;
    assert.match(failedDemoImportDialog.message(), /Backup import preview/);
    await failedDemoImportDialog.accept();
    await page.waitForFunction(() => globalThis.document.querySelector('#toast')?.textContent.includes('Could not save locally.'));
    assert.equal(await page.locator('#workspace-label').innerText(), 'SAMPLE WORKSPACE',
        'a failed backup write must not switch the sample workspace to private');
    assert.ok(!(await page.locator('#records-body').innerText()).includes('Must not replace workspace'),
        'a failed backup write must not display unpersisted imported records');
    await page.evaluate(() => {
        globalThis.Storage.prototype.setItem = globalThis.__pfoOriginalSetItem;
        delete globalThis.__pfoOriginalSetItem;
    });
    assert.equal(await page.locator('#ratio-liabilities-to-assets').innerText(), '18.6%',
        'dashboard should show liabilities as a share of sample assets');
    assert.equal(await page.locator('#ratio-net-worth-to-assets').innerText(), '81.4%',
        'dashboard should show reconciled net worth as a share of sample assets');
    assert.equal(await page.locator('#ratio-assets-to-liabilities').innerText(), '5.37×',
        'dashboard should show assets per unit of sample liabilities');
    assert.match(await page.locator('#financial-ratios').innerText(), /no benchmarks, forecasts, or recommendations/);
    assert.equal(await page.locator('#allocation-concentration').isVisible(), true,
        'overview should show category concentration metrics for sample assets');
    assert.equal(await page.locator('#allocation-concentration .concentration-metrics article').count(), 3,
        'concentration summary should show HHI, effective category count, and largest category share');
    assert.equal(await page.locator('#allocation-concentration .concentration-metrics article:nth-child(3) strong').innerText(), '54.0%',
        'largest category share should reconcile to the sample allocation');
    assert.match(await page.locator('#allocation-concentration').innerText(), /does not measure holding-level diversification/);

    await page.keyboard.press('Tab');
    assert.equal(
        await page.evaluate(() => globalThis.document.activeElement?.classList.contains('skip-link')),
        true,
        'the first keyboard Tab should reveal and focus the skip link'
    );
    await page.keyboard.press('Enter');
    assert.equal(
        await page.evaluate(() => globalThis.document.activeElement?.id),
        'main-content',
        'activating the skip link should move focus to the main content landmark'
    );
    process.stdout.write('PASS: keyboard skip link is first in tab order and moves focus to main content.\n');

    const comparisonControls = page.locator('#investment-period-comparison-form').locator('input, select, textarea, button');
    assert.ok(await page.locator('#investment-period-comparison-demo-note').isVisible(),
        'historical period comparison must show its private-workspace notice in demo mode');
    assert.ok((await comparisonControls.count()) > 0, 'historical comparison controls should be present');
    assert.equal(await comparisonControls.evaluateAll((controls) => controls.every((control) => control.disabled)), true,
        'historical comparison inputs and actions must be disabled in demo mode');
    assert.equal(await page.locator('#investment-period-comparison-download-html').isDisabled(), true);
    assert.equal(await page.locator('#investment-period-comparison-download-csv').isDisabled(), true);
    await page.locator('#switch-private-button').click();
    assert.equal(await page.locator('#workspace-label').innerText(), 'PRIVATE WORKSPACE');
    assert.equal(await comparisonControls.evaluateAll((controls) => controls.every((control) => !control.disabled)), true,
        'comparison controls should be enabled only in the validated local private workspace');
    await page.locator('#switch-demo-button').click();
    assert.equal(await page.locator('#workspace-label').innerText(), 'SAMPLE WORKSPACE');
    assert.equal(await comparisonControls.evaluateAll((controls) => controls.every((control) => control.disabled)), true,
        'switching back to demo must disable historical comparison controls');
    process.stdout.write('PASS: historical comparison is isolated to the local private workspace.\\n');
    const [historyHtmlDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#export-historical-snapshots-html').click()
    ]);
    const historyHtml = await assertOfflineReport(historyHtmlDownload, 'pfo-os-sample-historical-net-worth.html', 'Historical net worth');
    assert.ok(historyHtml.includes('24,20,000'), 'history report should include the first captured net worth');
    assert.ok(historyHtml.includes('44,75,000'), 'history report should include the latest captured net worth');
    assert.ok(historyHtml.includes('missing dates are not interpolated'), 'history report must not imply missing years were captured');
    await assertOpensWithoutNetwork(browser, join(temporaryDirectory, 'pfo-os-sample-historical-net-worth.html'), 'Historical net worth');
    process.stdout.write('PASS: historical net worth report includes captured snapshots and opens offline.\\n');
    const [allocationHtmlDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#export-allocation-html').click()
    ]);
    const allocationHtml = await assertOfflineReport(allocationHtmlDownload, 'pfo-os-asset-allocation.html', 'Asset allocation by category');
    assert.ok(allocationHtml.includes('53.98%'), 'allocation report should reconcile the largest category share');
    const dashboardConcentrationMetrics = await page.locator('#allocation-concentration .concentration-metrics article strong').allInnerTexts();
    assert.equal(dashboardConcentrationMetrics.length, 3, 'dashboard should expose all three category concentration metrics');
    const allocationMetricLabels = ['Concentration index (HHI)', 'Effective category count', 'Largest category share'];
    for (const label of allocationMetricLabels) {
        assert.ok(allocationHtml.includes('<span>' + label + '</span>'),
            'allocation report should include the ' + label + ' summary metric');
    }
    const reportLargestShare = Number(allocationHtml.match(/<span>Largest category share<\/span><strong>([0-9.]+)%<\/strong>/u)?.[1]);
    const dashboardLargestShare = Number(dashboardConcentrationMetrics[2].replace('%', ''));
    assert.ok(Number.isFinite(reportLargestShare) && Number.isFinite(dashboardLargestShare),
        'allocation report and dashboard should expose numeric largest-category shares');
    assert.ok(Math.abs(reportLargestShare - dashboardLargestShare) <= 0.051,
        'exported largest-category share should reconcile with the dashboard value within display rounding');
    assert.ok(allocationHtml.includes(dashboardConcentrationMetrics[0].trim()),
        'exported HHI should match the displayed dashboard concentration index');
    assert.ok(allocationHtml.includes(dashboardConcentrationMetrics[1].trim()),
        'exported effective category count should match the dashboard value');
    assert.ok(allocationHtml.includes('does not measure holding-level diversification'), 'allocation report should disclose concentration limitations');
    await assertOpensWithoutNetwork(browser, join(temporaryDirectory, 'pfo-os-asset-allocation.html'), 'Asset allocation by category');
    process.stdout.write('PASS: asset allocation report includes category totals and opens offline without network dependencies.\n');
    const [ratiosHtmlDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#export-financial-ratios-html').click()
    ]);
    const ratiosHtml = await assertOfflineReport(ratiosHtmlDownload, 'pfo-os-balance-sheet-ratios.html', 'Balance-sheet ratios');
    assert.ok(ratiosHtml.includes('18.64%'), 'ratio report should reconcile the liabilities-to-assets ratio');
    assert.ok(ratiosHtml.includes('do not measure liquidity'), 'ratio report should disclose interpretation limits');
    await assertOpensWithoutNetwork(browser, join(temporaryDirectory, 'pfo-os-balance-sheet-ratios.html'), 'Balance-sheet ratios');
    process.stdout.write('PASS: balance-sheet ratios report reconciles sample totals and opens offline.\n');
    const historyDetailsTrigger = page.locator('[data-history-details="2025-12-31"]');
    await historyDetailsTrigger.click();
    assert.equal(await page.locator('#historical-snapshot-detail').isVisible(), true);
    assert.equal(await page.evaluate(() => globalThis.document.activeElement?.id), 'historical-snapshot-detail-heading',
        'opening snapshot details should move keyboard and screen-reader focus to the details heading');
    assert.match(await page.locator('#historical-snapshot-detail').innerText(), /Investment portfolio/);
    assert.match(await page.locator('#historical-snapshot-detail').innerText(), /Cash & deposits/);
    assert.match(await page.locator('#historical-snapshot-detail').innerText(), /Residential property/);
    assert.equal(await page.locator('#historical-snapshot-category-rows tr').count(), 4,
        'snapshot detail should group fictional records by category and asset/liability type');
    await page.locator('#close-historical-snapshot-detail').click();
    assert.equal(await page.locator('#historical-snapshot-detail').isVisible(), false);
    assert.equal(await page.evaluate(() => globalThis.document.activeElement?.getAttribute('data-history-details')), '2025-12-31',
        'closing snapshot details should return focus to the exact triggering button');

    await page.setViewportSize({ width: 320, height: 900 });
    const historyChart = page.locator('#historical-net-worth-chart');
    assert.equal(await historyChart.evaluate((element) => element.ownerDocument.defaultView.getComputedStyle(element).gridTemplateColumns.split(' ').length), 1,
        'historical trend should collapse to a single column at a 320 CSS-pixel viewport');
    assert.ok(await historyChart.evaluate((element) => element.scrollWidth <= element.clientWidth),
        'historical trend should not introduce internal horizontal overflow at a 320 CSS-pixel viewport');
    assert.ok(await page.locator('.historical-snapshots-panel').evaluate((element) => element.scrollWidth <= element.clientWidth),
        'history panel should contain its content at a 320 CSS-pixel viewport');
    await page.locator('[data-history-details="2025-12-31"]').click();
    const mobileDetail = page.locator('#historical-snapshot-detail');
    assert.ok(await mobileDetail.isVisible(), 'snapshot details should remain available at a narrow viewport');
    assert.equal(await mobileDetail.evaluate((element) => element.ownerDocument.defaultView.getComputedStyle(element.querySelector('.historical-detail-totals')).gridTemplateColumns.split(' ').length), 1,
        'snapshot detail totals should stack in one column at a 320 CSS-pixel viewport');
    assert.ok(await mobileDetail.evaluate((element) => element.scrollWidth <= element.clientWidth),
        'snapshot detail should contain its content at a 320 CSS-pixel viewport');
    assert.equal(await page.evaluate(() => globalThis.document.activeElement?.id), 'historical-snapshot-detail-heading',
        'opening details at a narrow viewport should still move focus to the detail heading');
    await page.locator('#close-historical-snapshot-detail').click();
    assert.equal(await page.evaluate(() => globalThis.document.activeElement?.getAttribute('data-history-details')), '2025-12-31',
        'closing narrow-viewport details should restore focus to the trigger');
    await page.setViewportSize({ width: 1280, height: 900 });
    process.stdout.write('PASS: historical trend and snapshot details reflow and retain focus at a 320 CSS-pixel viewport.\\n');

    await page.setViewportSize({ width: 320, height: 900 });
    for (const [fragment, selector, label] of [
        ['fire-planner', '.fire-planner-panel', 'FIRE planner'],
        ['goal-tracker', '.goal-tracker-panel', 'Goal Tracker'],
        ['return-risk-analysis', '.return-risk-panel', 'return-risk analysis']
    ]) {
        await page.goto(`${baseUrl}#${fragment}`, { waitUntil: 'load' });
        const panel = page.locator(selector);
        assert.ok(await panel.isVisible(), `${label} should remain visible at a 320 CSS-pixel viewport`);
        assert.ok(await panel.evaluate((element) => element.scrollWidth <= element.clientWidth),
            `${label} panel should contain its content at a 320 CSS-pixel viewport`);
        assert.ok(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.document.documentElement.clientWidth),
            `${label} should not cause document-level horizontal overflow at a 320 CSS-pixel viewport`);
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    process.stdout.write('PASS: FIRE planner, Goal Tracker, and return-risk panels contain content at a 320 CSS-pixel viewport.\\n');

    await page.goto(`${baseUrl}#fire-planner`, { waitUntil: 'load' });
    await page.waitForFunction(() => globalThis.document.querySelector('.nav-item[href="#fire-planner"]')?.getAttribute('aria-current') === 'page');
    assert.equal(await page.locator('#page-breadcrumb').innerText(), 'FIRE planner',
        'initial URL fragment should synchronize the breadcrumb');
    assert.equal(await page.locator('.nav-item[href="#fire-planner"]').getAttribute('aria-current'), 'page');
    process.stdout.write('PASS: initial URL fragment synchronizes sidebar and breadcrumb.\n');

    await page.locator('.nav-item[href="#records"]').click();
    await page.waitForFunction(() => globalThis.location.hash === '#records'
        && globalThis.document.querySelector('.nav-item[href="#records"]')?.getAttribute('aria-current') === 'page');
    assert.equal(await page.locator('#page-breadcrumb').innerText(), 'Financial records');
    assert.equal(await page.locator('.nav-item[href="#fire-planner"]').getAttribute('aria-current'), null,
        'only the current navigation item should expose aria-current');
    process.stdout.write('PASS: sidebar navigation updates active state and breadcrumb.\n');

    await page.goBack();
    await page.waitForFunction(() => globalThis.location.hash === '#fire-planner'
        && globalThis.document.querySelector('.nav-item[href="#fire-planner"]')?.getAttribute('aria-current') === 'page');
    assert.equal(await page.locator('#page-breadcrumb').innerText(), 'FIRE planner',
        'browser Back should restore the matching breadcrumb');
    await page.goForward();
    await page.waitForFunction(() => globalThis.location.hash === '#records'
        && globalThis.document.querySelector('.nav-item[href="#records"]')?.getAttribute('aria-current') === 'page');
    assert.equal(await page.locator('#page-breadcrumb').innerText(), 'Financial records',
        'browser Forward should restore the matching breadcrumb');
    process.stdout.write('PASS: browser Back and Forward keep navigation state synchronized.\n');
    const fullCsvDownload = page.waitForEvent('download');
    await page.locator('#export-csv-button').click();
    const fullCsv = await fullCsvDownload;
    assert.equal(fullCsv.suggestedFilename(), 'pfo-os-financial-records.csv');
    const fullCsvPath = join(temporaryDirectory, fullCsv.suggestedFilename());
    await fullCsv.saveAs(fullCsvPath);
    const fullCsvText = await readFile(fullCsvPath, 'utf8');
    assert.match(fullCsvText, /^Name,Category,Type,Value,Currency\r\n/);
    assert.ok(fullCsvText.includes('Savings account'), 'full CSV should include the matching demo record');
    assert.ok(fullCsvText.includes('Mutual fund portfolio'), 'full CSV should include records beyond the first row');
    process.stdout.write('PASS: full CSV export downloads and contains the complete record set.\n');

    await page.locator('#record-search').fill('Savings account');
    const filteredCsvDownload = page.waitForEvent('download');
    await page.locator('#export-view-csv-button').click();
    const filteredCsv = await filteredCsvDownload;
    assert.equal(filteredCsv.suggestedFilename(), 'pfo-os-financial-records-view.csv');
    const filteredCsvPath = join(temporaryDirectory, filteredCsv.suggestedFilename());
    await filteredCsv.saveAs(filteredCsvPath);
    const filteredCsvText = await readFile(filteredCsvPath, 'utf8');
    assert.ok(filteredCsvText.includes('Savings account'), 'filtered CSV should include matching records');
    assert.ok(!filteredCsvText.includes('Mutual fund portfolio'), 'filtered CSV must exclude non-matching records');
    process.stdout.write('PASS: filtered CSV export contains only matching records.\n');
    await page.locator('#record-search').fill('');
    const financialReportDownload = page.waitForEvent('download');
    await page.locator('#export-report-button').click();
    const financialReport = await financialReportDownload;
    const financialReportHtml = await assertOfflineReport(
        financialReport,
        'pfo-os-financial-summary.html',
        'Financial overview'
    );
    assert.ok(financialReportHtml.includes('Savings account'), 'financial report should include demo assets');
    assert.ok(financialReportHtml.includes('Home loan'), 'financial report should include liabilities');
    assert.ok(financialReportHtml.includes('does not track valuation dates'),
        'financial report must disclose that records have no valuation dates');
    assert.ok(financialReportHtml.includes('Net worth'), 'financial report should include a net-worth summary');
    assert.ok(financialReportHtml.includes('Liability breakdown'), 'financial report should include liabilities grouped by category');
    assert.ok(financialReportHtml.includes('Reconciliation:'), 'financial report should explicitly reconcile assets, liabilities, and net worth');
    assert.ok(financialReportHtml.includes('@page{margin:14mm}'), 'financial report should define printable page margins');
    assert.ok(financialReportHtml.includes('thead{display:table-header-group}'), 'printed report should repeat table headings');
    await assertOpensWithoutNetwork(browser, join(temporaryDirectory, 'pfo-os-financial-summary.html'), 'Financial overview');
    process.stdout.write('PASS: financial summary opens from a local file without network access.\\n');
    const [printReportPage] = await Promise.all([
        page.waitForEvent('popup'),
        page.locator('#print-report-button').click()
    ]);
    await printReportPage.waitForLoadState('load');
    assert.ok((await printReportPage.locator('body').innerText()).includes('Financial overview'),
        'print workflow should open the same self-contained financial report');
    await printReportPage.waitForFunction(() => globalThis.__pfoPrintInvoked === true);
    assert.ok((await page.locator('#toast').innerText()).includes('Choose Save as PDF'),
        'dashboard should explain how to save the print-ready report as PDF');
    await printReportPage.close();
    process.stdout.write('PASS: financial summary can open a print-ready window and invoke Save as PDF workflow.\n');
    process.stdout.write('PASS: financial summary report downloads with totals, records, and valuation-date limitation.\n');

    // Ruling 7A: assumption fields start empty; choose explicitly.
    // Asserted before the first fill anywhere in this run.
    await assertBlankFields(page, FIRE_PLANNER_ASSUMPTION_FIELDS, 'FIRE planner on first use');
    process.stdout.write('PASS: FIRE planner return, inflation and withdrawal start empty.\n');
    await page.locator('#fire-return').fill('7');
    await page.locator('#fire-inflation').fill('3');
    await page.locator('#fire-withdrawal').fill('4');
    await page.getByRole('button', { name: 'Solve required annual contribution' }).click();
    assert.equal(await page.locator('#fire-required-result').isVisible(), true,
        'required-contribution result should be visible before editing assumptions');
    await page.locator('#fire-inflation').fill('3.5');
    assert.equal(await page.locator('#fire-required-result').isHidden(), true,
        'editing a shared assumption must hide the stale required-contribution result');
    assert.equal(await page.locator('#fire-results').isHidden(), true,
        'editing a shared assumption must hide stale readiness results');
    process.stdout.write('PASS: editing FIRE assumptions invalidates stale required-contribution and readiness results.\n');

    await page.getByLabel('Current investable portfolio (₹)').fill('10000000');
    await page.locator('#fire-annual-contribution').fill('300000');
    await page.getByLabel('Years until retirement').fill('10');
    await page.locator('#fire-return').fill('7');
    await page.locator('#fire-inflation').fill('3');
    await page.getByLabel("Annual spending in today's money (₹)").fill('600000');
    await page.locator('#fire-withdrawal').fill('4');

    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    assert.equal(
        await page.evaluate(() => globalThis.document.activeElement?.textContent?.trim()),
        'Calculate readiness',
        'keyboard navigation from the final assumption should reach the readiness action in tab order'
    );
    await page.keyboard.press('Enter');
    assert.equal(
        await page.evaluate(() => globalThis.document.activeElement?.textContent?.trim()),
        'Calculate readiness',
        'activating readiness should preserve focus on its action button'
    );
    assert.equal(await page.locator('#fire-results').isVisible(), true, 'readiness results should appear');
    assert.notEqual((await page.locator('#fire-projected-portfolio').innerText()).trim(), '—');
    assert.notEqual((await page.locator('#fire-target-corpus').innerText()).trim(), '—');
    process.stdout.write('PASS: FIRE readiness calculates and displays results.\n');

    // Bypass the input event intentionally so this specifically exercises the invalid-submit stale-result guard.
    await page.locator('#fire-spending').evaluate((element) => { element.value = ''; });
    const solveContributionButton = page.getByRole('button', { name: 'Solve required annual contribution' });
    await solveContributionButton.focus();
    await page.keyboard.press('Enter');
    assert.equal(
        await page.locator('#fire-spending').evaluate((input) => input === globalThis.document.activeElement),
        true,
        'keyboard submission should move focus to the invalid required spending field'
    );
    assert.equal(await page.locator('#fire-results').isHidden(), true,
        'an invalid required-contribution solve must clear stale results');
    assert.equal(await page.locator('#fire-required-result').isHidden(), true,
        'an invalid solve must clear the previous required-contribution message');
    process.stdout.write('PASS: keyboard-submitted invalid contribution solve clears stale results and retains focus.\n');

    await page.getByLabel("Annual spending in today's money (₹)").fill('600000');
    // Assumption fields still hold the explicitly chosen 7/3/4 from above.
    await page.getByRole('button', { name: 'Solve required annual contribution' }).click();
    assert.equal(await page.locator('#fire-results').isVisible(), true, 'valid solver results should appear');
    assert.equal(await page.locator('#fire-required-result').isVisible(), true,
        'required annual contribution should be displayed');
    assert.match(await page.locator('#fire-required-result').innerText(), /Required constant annual contribution:/);
    process.stdout.write('PASS: required annual contribution solver returns a visible result.\n');

    let reachedSingleReportDownload = false;
    for (let index = 0; index < 6; index += 1) {
        await page.keyboard.press('Tab');
        if (await page.evaluate(() => globalThis.document.activeElement?.id === 'fire-download-report')) {
            reachedSingleReportDownload = true;
            break;
        }
    }
    assert.equal(reachedSingleReportDownload, true,
        'keyboard tab order should reach the single-scenario report download action');
    const [singleDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.keyboard.press('Enter')
    ]);
    await assertOfflineReport(singleDownload, 'pfo-fire-scenario-report.html', 'Annual spending today:');
    await assertOpensWithoutNetwork(browser, join(temporaryDirectory, 'pfo-fire-scenario-report.html'), 'Annual spending today:');
    process.stdout.write('PASS: single-scenario FIRE report opens from a local file without network access.\\n');
    process.stdout.write('PASS: single-scenario report downloads as standalone, script-free HTML.\n');

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.evaluate(() => {
        globalThis.__scrollIntoViewBehavior = null;
        globalThis.__originalScrollIntoView = globalThis.Element.prototype.scrollIntoView;
        globalThis.Element.prototype.scrollIntoView = function (options) {
            globalThis.__scrollIntoViewBehavior = options?.behavior;
            return globalThis.__originalScrollIntoView.call(this, options);
        };
    });
    await page.getByRole('button', { name: 'Compare scenarios' }).click();
    assert.equal(
        await page.evaluate(() => globalThis.__scrollIntoViewBehavior),
        'auto',
        'scenario panel navigation should avoid smooth scrolling when reduced motion is requested'
    );
    await page.evaluate(() => { globalThis.Element.prototype.scrollIntoView = globalThis.__originalScrollIntoView; });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    assert.equal(await page.locator('#fire-comparison').isVisible(), true, 'scenario comparison panel should open');
    process.stdout.write('PASS: scenario navigation respects the reduced-motion preference.\n');
    assert.equal(await page.locator('#fire-comparison').isVisible(), true, 'scenario comparison panel should open');
    // Blank BEFORE the copy action: copying first would overwrite (and
    // hide) any prefilled scenario assumption.
    await assertBlankFields(page, FIRE_COMPARE_ASSUMPTION_FIELDS, 'FIRE compare scenarios on first open');
    process.stdout.write('PASS: all compare-scenario contribution, return, inflation and withdrawal fields start empty.\n');
    await page.getByRole('button', { name: 'Copy current assumptions into all scenarios' }).click();
    // The copy is the explicit action that populates scenarios from the
    // main 7/3/4 assumptions chosen above (numeric compare: the copy
    // writes String(rate * 100), e.g. 7.000000000000001 for 7%).
    for (const key of ['a', 'b', 'c']) {
        for (const [field, expected] of [['return', 7], ['inflation', 3], ['withdrawal', 4]]) {
            const copied = Number(await page.locator(`#fire-compare-${key}-${field}`).inputValue());
            assert.ok(Math.abs(copied - expected) < 1e-9,
                `copy should populate scenario ${key} ${field} from the explicit main assumption`);
        }
    }
    // Then choose every scenario field explicitly, not by copy alone.
    await fillFields(page, {
        'fire-compare-a-name': 'Conservative', 'fire-compare-a-contribution': '200000',
        'fire-compare-a-return': '7', 'fire-compare-a-inflation': '3', 'fire-compare-a-withdrawal': '4',
        'fire-compare-b-name': 'Baseline', 'fire-compare-b-contribution': '300000',
        'fire-compare-b-return': '7', 'fire-compare-b-inflation': '3', 'fire-compare-b-withdrawal': '4',
        'fire-compare-c-name': 'Higher saving', 'fire-compare-c-contribution': '500000',
        'fire-compare-c-return': '7', 'fire-compare-c-inflation': '3', 'fire-compare-c-withdrawal': '4'
    });
    let reachedCompareRun = false;
    for (let index = 0; index < 6; index += 1) {
        await page.keyboard.press('Tab');
        if (await page.evaluate(() => globalThis.document.activeElement?.id === 'fire-compare-run')) {
            reachedCompareRun = true;
            break;
        }
    }
    assert.equal(reachedCompareRun, true,
        'keyboard tab order should reach the scenario comparison action after scenario inputs');
    await page.keyboard.press('Enter');
    assert.equal(
        await page.evaluate(() => globalThis.document.activeElement?.id),
        'fire-compare-run',
        'activating comparison should preserve focus on its action button'
    );
    assert.equal(await page.locator('#fire-compare-results').isVisible(), true, 'comparison results should appear');
    assert.equal(await page.locator('#fire-compare-body tr').count(), 3, 'comparison should render all three scenarios');
    assert.match(await page.locator('#fire-compare-body').innerText(), /Conservative[\s\S]*Baseline[\s\S]*Higher saving/);
    process.stdout.write('PASS: three-scenario comparison renders each scenario in entered order.\n');

    await page.keyboard.press('Tab');
    assert.equal(
        await page.evaluate(() => globalThis.document.activeElement?.id),
        'fire-download-comparison-report',
        'keyboard tab order should reach the comparison report action after results appear'
    );
    const [comparisonDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.keyboard.press('Enter')
    ]);
    await assertOfflineReport(comparisonDownload, 'pfo-fire-comparison-report.html', 'Conservative');
    const comparisonHtml = await readFile(join(temporaryDirectory, 'pfo-fire-comparison-report.html'), 'utf8');
    assert.ok(comparisonHtml.includes('Baseline') && comparisonHtml.includes('Higher saving'),
        'comparison report should include all three scenario names');
    const normalizedComparisonHtml = comparisonHtml.replace(/\s+/gu, '');
    const comparisonRows = page.locator('#fire-compare-body tr');
    for (let rowIndex = 0; rowIndex < await comparisonRows.count(); rowIndex += 1) {
        const row = comparisonRows.nth(rowIndex);
        const scenarioName = (await row.locator('td').first().innerText()).split(/\r?\n/u)[0]?.trim();
        assert.ok(scenarioName && normalizedComparisonHtml.includes(scenarioName.replace(/\s+/gu, '')),
            'comparison report should preserve the displayed scenario name');
        const reportRowStart = comparisonHtml.indexOf('<th scope="row">' + scenarioName);
        assert.notEqual(reportRowStart, -1, 'comparison report should contain a row for ' + scenarioName);
        const reportRowEnd = comparisonHtml.indexOf('</tr>', reportRowStart);
        assert.notEqual(reportRowEnd, -1, 'comparison report row should be complete for ' + scenarioName);
        const reportScenarioRow = comparisonHtml.slice(reportRowStart, reportRowEnd);
        const metricValues = await row.locator('td').allInnerTexts();
        const reportAmounts = [...reportScenarioRow.matchAll(/INR\s+([\d,]+(?:\.\d{2})?)/gu)]
            .map((match) => Math.round(Number(match[1].replace(/,/gu, ''))));
        for (const metricValue of metricValues.slice(1, 4)) {
            const displayedAmount = Number(metricValue.replace(/[^\d]/gu, ''));
            assert.ok(Number.isFinite(displayedAmount) && reportAmounts.includes(displayedAmount),
                'comparison report should preserve each displayed amount after currency formatting and rounding: ' + metricValue);
        }
        assert.ok(comparisonHtml.includes(metricValues[4].trim()),
            'comparison report should preserve the displayed scenario status');
    }
    assert.match(comparisonHtml, /Results are shown in the order entered/u,
        'comparison report should state that scenarios retain user-entered order');
    assert.match(comparisonHtml, /not a forecast, investment recommendation, or guarantee/iu,
        'comparison report should disclose that results are illustrations, not guarantees');
    await assertOpensWithoutNetwork(browser, join(temporaryDirectory, 'pfo-fire-comparison-report.html'), 'Conservative');
    process.stdout.write('PASS: comparison FIRE report opens from a local file without network access.\\n');
    process.stdout.write('PASS: comparison report downloads with all scenario assumptions and no remote dependencies.\n');

    await page.locator('#fire-compare-a-contribution').fill('250000');
    assert.equal(await page.locator('#fire-compare-results').isHidden(), true,
        'editing comparison assumptions should hide results calculated from the previous assumptions');
    // Negative assertion: wait long enough that a stray download has time to
    // fire on a loaded runner. A 1s window made this a false pass if the
    // download arrived late; the assertion itself is unchanged (no download
    // may occur after invalidation), it only observes longer.
    const staleComparisonDownload = page.waitForEvent('download', { timeout: 5000 })
        .then(() => true, () => false);
    await page.locator('#fire-download-comparison-report').evaluate((button) => button.click());
    assert.equal(await staleComparisonDownload, false,
        'an invalidated comparison must not retain a downloadable report snapshot');
    assert.match(await page.locator('#toast').innerText(), /Calculate a scenario before downloading its report/,
        'attempting to use an invalidated comparison report should explain that a fresh comparison is required');
    process.stdout.write('PASS: editing comparison assumptions invalidates the old report snapshot.\n');
    await page.locator('#fire-compare-run').click();
    assert.equal(await page.locator('#fire-compare-results').isVisible(), true,
        'running the comparison again should refresh results after assumptions change');

    await page.setViewportSize({ width: 320, height: 800 });
    const narrowComparison = await page.evaluate(() => {
        const table = globalThis.document.querySelector('#fire-compare-results table');
        const wrapper = table?.parentElement;
        return {
            viewportWidth: globalThis.window.innerWidth,
            documentWidth: globalThis.document.documentElement.scrollWidth,
            wrapperClientWidth: wrapper?.clientWidth ?? 0,
            wrapperScrollWidth: wrapper?.scrollWidth ?? 0,
            wrapperOverflowX: wrapper ? globalThis.getComputedStyle(wrapper).overflowX : 'missing'
        };
    });
    assert.ok(narrowComparison.documentWidth <= narrowComparison.viewportWidth,
        `320px comparison view should not create page-level horizontal overflow: ${JSON.stringify(narrowComparison)}`);
    assert.ok(['auto', 'scroll'].includes(narrowComparison.wrapperOverflowX),
        `wide comparison table should remain inside a horizontally scrollable wrapper: ${JSON.stringify(narrowComparison)}`);
    assert.ok(narrowComparison.wrapperScrollWidth > narrowComparison.wrapperClientWidth,
        `comparison table should scroll within its own container at narrow widths: ${JSON.stringify(narrowComparison)}`);
    await page.locator('#fire-compare-run').focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#fire-compare-results').isVisible(), true,
        'keyboard activation should recalculate comparison results at a 320px viewport');
    assert.equal(await page.evaluate(() => globalThis.document.activeElement?.id), 'fire-compare-run',
        'comparison action should retain keyboard focus at a 320px viewport');
    let reachedNarrowReportDownload = false;
    for (let index = 0; index < 8; index += 1) {
        await page.keyboard.press('Tab');
        if (await page.evaluate(() => globalThis.document.activeElement?.id === 'fire-download-comparison-report')) {
            reachedNarrowReportDownload = true;
            break;
        }
    }
    assert.equal(reachedNarrowReportDownload, true,
        'keyboard tab order should reach the comparison report action at a 320px viewport');
    const narrowReportButton = await page.locator('#fire-download-comparison-report').boundingBox();
    assert.ok(narrowReportButton && narrowReportButton.x >= 0
        && narrowReportButton.x + narrowReportButton.width <= narrowComparison.viewportWidth,
    `comparison report action should fit within the narrow viewport: ${JSON.stringify(narrowReportButton)}`);
    process.stdout.write('PASS: narrow comparison layout contains table overflow without widening the page.\n');
    process.stdout.write('PASS: comparison recalculation and report-action keyboard focus work at 320px.\n');
    await page.setViewportSize({ width: 1280, height: 800 });

    // A 320 CSS-pixel viewport is the automated reflow proxy for 400% zoom from a 1280px baseline.
    // Headless Chromium does not expose browser-chrome zoom shortcuts, so do not claim to test browser UI zoom itself.
    await page.goto(`${baseUrl}#fire-planner`, { waitUntil: 'load' });
    // A fragment-only goto does not clear inputs typed earlier in this
    // run; reload for real so the blank assertions below are meaningful.
    await page.reload({ waitUntil: 'load' });
    const initialCssViewportWidth = await page.evaluate(() => globalThis.window.innerWidth);
    const zoomEquivalentWidth = Math.floor(initialCssViewportWidth / 4);
    await page.setViewportSize({ width: zoomEquivalentWidth, height: 800 });
    const zoomEquivalentViewport = await page.evaluate(() => ({
        width: globalThis.window.innerWidth,
        documentWidth: globalThis.document.documentElement.scrollWidth
    }));
    assert.equal(zoomEquivalentViewport.width, zoomEquivalentWidth,
        '400%-zoom-equivalent test should use one quarter of the baseline CSS viewport width');
    assert.ok(zoomEquivalentViewport.documentWidth <= zoomEquivalentViewport.width,
        `FIRE planner should not create page-level horizontal overflow at a 400%-zoom-equivalent viewport: ${JSON.stringify(zoomEquivalentViewport)}`);
    // Reload cleared every assumption field (ruling 7A: no prefills);
    // assert blank before refilling explicitly.
    await assertBlankFields(page, FIRE_PLANNER_ASSUMPTION_FIELDS, 'FIRE planner after reload');
    await assertBlankFields(page, FIRE_COMPARE_ASSUMPTION_FIELDS, 'FIRE compare scenarios after reload');
    await page.getByLabel('Current investable portfolio (₹)').fill('10000000');
    await page.locator('#fire-annual-contribution').fill('300000');
    await page.getByLabel('Years until retirement').fill('10');
    await page.getByLabel("Annual spending in today's money (₹)").fill('600000');
    await page.locator('#fire-return').fill('7');
    await page.locator('#fire-inflation').fill('3');
    await page.locator('#fire-withdrawal').fill('4');
    await page.getByRole('button', { name: 'Calculate readiness' }).focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#fire-results').isVisible(), true,
        'FIRE readiness should remain operable at a 400%-zoom-equivalent viewport');
    assert.equal(await page.locator('#fire-projected-portfolio').isVisible(), true,
        'FIRE results should remain available at a 400%-zoom-equivalent viewport');
    await page.setViewportSize({ width: initialCssViewportWidth, height: 800 });
    process.stdout.write('PASS: FIRE planner reflows and remains operable at a 320 CSS-pixel viewport (400% zoom equivalent from 1280px); this is not a browser-chrome zoom test.\n');

    // FIRE simulator: no smoke coverage existed for its blank fields.
    // The reload above cleared them; navigate, assert blank, then fill
    // every required assumption explicitly before running.
    await page.goto(`${baseUrl}#fire-simulator`, { waitUntil: 'load' });
    await assertBlankFields(page, FIRE_SIMULATOR_REQUIRED_FIELDS, 'FIRE simulator on first use');
    await assertBlankFields(page, FIRE_SIMULATOR_EXPLICIT_FIELDS, 'FIRE simulator explicit-only fields on first use');
    process.stdout.write('PASS: FIRE simulator required and explicit-only assumption fields start empty.\n');
    const simulatorValues = {
        'firesim-age': '40', 'firesim-investable': '5000000', 'firesim-illiquid': '0',
        'firesim-liabilities': '0', 'firesim-monthly': '50000', 'firesim-growth': '5',
        'firesim-return': '8', 'firesim-inflation': '5', 'firesim-expenses': '50000',
        'firesim-withdrawal': '4', 'firesim-target-age': '55', 'firesim-life-age': '85'
    };
    await fillFields(page, simulatorValues);
    await page.locator('#firesim-form button[type="submit"]').click();
    assert.equal(await page.locator('#firesim-results').isVisible(), true,
        'simulator results should appear after explicit assumptions are entered');
    assert.match(await page.locator('#firesim-results').innerText(), /Your assumptions: return 8\.00%, inflation 5\.00%/,
        'simulator should echo the explicitly chosen return and inflation');
    assert.match(await page.locator('#firesim-results').innerText(), /Simulation only/,
        'simulator results must be labelled a simulation');
    process.stdout.write('PASS: FIRE simulator runs from explicitly filled assumptions.\n');

    // Simulator scenario compare: scenario fields are still blank after
    // the base run (nothing populates them), so assert, then fill.
    await assertBlankFields(page, FIRE_SIMULATOR_EXPLICIT_FIELDS, 'FIRE simulator scenarios before compare');
    await fillFields(page, {
        'firesim-scenario-a-name': 'Lower return', 'firesim-scenario-a-return': '6',
        'firesim-scenario-a-inflation': '5',
        'firesim-scenario-b-name': 'Higher return', 'firesim-scenario-b-return': '10',
        'firesim-scenario-b-inflation': '4'
    });
    await page.locator('#firesim-compare').click();
    assert.equal(await page.locator('#firesim-results').isVisible(), true,
        'simulator comparison results should appear');
    const simulatorCompareText = await page.locator('#firesim-results').innerText();
    assert.match(simulatorCompareText, /Scenario comparison/);
    assert.match(simulatorCompareText, /Lower return[\s\S]*6\.00%[\s\S]*Higher return[\s\S]*10\.00%/,
        'simulator comparison should render both explicitly labelled scenarios in entered order');
    process.stdout.write('PASS: FIRE simulator compares explicitly filled scenarios.\n');

    // Monte Carlo volatility is explicit-only: blank must fail closed
    // (the button bypasses form required-validation), then an explicit
    // value runs.
    assert.equal(await page.locator('#firesim-mc-volatility').inputValue(), '',
        'Monte Carlo volatility must still be empty before it is chosen');
    await page.locator('#firesim-montecarlo').click();
    assert.equal(await page.locator('#firesim-validation').isVisible(), true,
        'blank Monte Carlo volatility must be refused, not treated as 0%');
    assert.match(await page.locator('#firesim-validation').innerText(),
        /Monte Carlo volatility \(%\) is required/);
    await page.locator('#firesim-mc-volatility').fill('12');
    await page.locator('#firesim-montecarlo').click();
    assert.equal(await page.locator('#firesim-validation').isHidden(), true,
        'explicit Monte Carlo volatility should clear the validation message');
    assert.match(await page.locator('#firesim-results').innerText(),
        /Monte Carlo \(500 seeded paths, volatility 12\.0% supplied by you\)/,
        'Monte Carlo should run only with the explicitly supplied volatility');
    process.stdout.write('PASS: Monte Carlo refuses blank volatility and runs with an explicit value.\n');

    // Reload: planner, compare and simulator assumptions are blank
    // again and must be refilled explicitly, never restored/prefilled.
    await page.reload({ waitUntil: 'load' });
    await assertBlankFields(page, FIRE_PLANNER_ASSUMPTION_FIELDS, 'FIRE planner after simulator reload');
    await assertBlankFields(page, FIRE_COMPARE_ASSUMPTION_FIELDS, 'FIRE compare scenarios after simulator reload');
    await assertBlankFields(page, FIRE_SIMULATOR_REQUIRED_FIELDS, 'FIRE simulator after reload');
    await assertBlankFields(page, FIRE_SIMULATOR_EXPLICIT_FIELDS, 'FIRE simulator explicit-only fields after reload');
    await fillFields(page, simulatorValues);
    await page.locator('#firesim-form button[type="submit"]').click();
    assert.equal(await page.locator('#firesim-results').isVisible(), true,
        'simulator should run again after explicit refill following reload');
    assert.match(await page.locator('#firesim-results').innerText(), /Your assumptions: return 8\.00%/);
    process.stdout.write('PASS: reload blanks FIRE planner, compare and simulator fields; explicit refill runs again.\n');

    const futureDate = new Date();
    futureDate.setFullYear(futureDate.getFullYear() + 1);
    await page.locator('#goal-name').fill('Emergency fund');
    await page.locator('#goal-target').fill('1000000');
    await page.locator('#goal-current').fill('250000');
    await page.locator('#goal-date').fill(futureDate.toISOString().slice(0, 10));
    await page.getByRole('button', { name: 'Calculate goal progress' }).focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#goal-results').isVisible(), true, 'goal progress results should appear');
    assert.equal((await page.locator('#goal-progress-percent').innerText()).trim(), '25%',
        'goal progress should reflect accumulated amount divided by target');
    assert.equal(await page.locator('#goal-progress-bar').getAttribute('aria-valuetext'), '25 percent of target');
    assert.ok((await page.locator('#goal-monthly-pace-result').innerText()).includes('62,500'),
        'goal results should show an approximate monthly savings pace');

    // A normal input event must invalidate stale results before native keyboard validation runs.
    await page.locator('#goal-target').fill('');
    assert.equal(await page.locator('#goal-results').isHidden(), true,
        'editing the required target amount should clear stale goal results');
    const calculateGoalButton = page.getByRole('button', { name: 'Calculate goal progress' });
    await calculateGoalButton.focus();
    await page.keyboard.press('Enter');
    assert.equal(
        await page.locator('#goal-target').evaluate((input) => input === globalThis.document.activeElement),
        true,
        'keyboard submission should focus the invalid required goal target field'
    );
    assert.equal(await page.locator('#goal-results').isHidden(), true,
        'invalid keyboard submission must not restore stale goal results');
    await page.locator('#goal-target').fill('1000000');
    process.stdout.write('PASS: invalid keyboard-submitted goal assumptions clear stale results and focus the required target field.\\n');

    await page.locator('#goal-current').fill('1500000');
    await page.getByRole('button', { name: 'Calculate goal progress' }).focus();
    await page.keyboard.press('Enter');
    assert.equal((await page.locator('#goal-progress-percent').innerText()).trim(), '150%',
        'goal progress should show the full accumulated amount when it exceeds the target');
    assert.equal(await page.locator('#goal-progress-bar').getAttribute('value'), '100',
        'the native progress element should cap its visual value at its maximum');
    assert.equal(await page.locator('#goal-progress-bar').getAttribute('aria-valuetext'), '150 percent of target',
        'assistive technology should receive the uncapped percentage-of-target wording');
    assert.match(await page.locator('#goal-status').innerText(), /Goal reached/,
        'a goal above its target should be marked as reached');
    assert.equal((await page.locator('#goal-remaining-result').innerText()).replace(/[^0-9]/g, ''), '0',
        'amount remaining should not become negative after exceeding the target');
    process.stdout.write('PASS: over-target goal progress stays accurate while the native progress bar and accessible value remain valid.\\n');

    await page.locator('#goal-reset-button').click();
    assert.equal(await page.locator('#goal-results').isHidden(), true, 'reset should clear goal results');
    process.stdout.write('PASS: goal tracker calculates accessible progress and reset clears its results.\n');

    await page.goto(`${baseUrl}#return-risk-analysis`, { waitUntil: 'load' });
    assert.equal(await page.locator('#page-breadcrumb').innerText(), 'Return risk analysis',
        'return risk navigation should synchronize the breadcrumb');
    await page.locator('#return-risk-observations').fill('2026-01-31,10\n2026-02-28,-20\n2026-03-31,5');
    await page.locator('#return-risk-risk-free').fill('1');
    await page.locator('#return-risk-target').fill('0');
    const calculateReturnRiskButton = page.getByRole('button', { name: 'Calculate risk metrics' });
    await calculateReturnRiskButton.focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#return-risk-results').isVisible(), true,
        'keyboard submission should display return-risk results');
    assert.equal(await page.locator('#return-risk-observation-count').innerText(), '3');
    assert.equal(await page.locator('#return-risk-drawdown').innerText(), '20%');
    assert.equal(await page.locator('#return-risk-worst-period').innerText(), '-20%');
    assert.equal(await page.locator('#return-risk-negative-count').innerText(), '1');
    assert.notEqual(await page.locator('#return-risk-sharpe').innerText(), '—',
        'an explicit risk-free return should enable the Sharpe ratio');
    assert.notEqual(await page.locator('#return-risk-sortino').innerText(), '—',
        'an explicit target should enable the Sortino ratio');
    const riskCsvDownload = page.waitForEvent('download');
    await page.locator('#return-risk-export-csv').click();
    const riskCsv = await riskCsvDownload;
    assert.equal(riskCsv.suggestedFilename(), 'pfo-return-risk-analysis.csv');
    const riskCsvPath = join(temporaryDirectory, riskCsv.suggestedFilename());
    await riskCsv.saveAs(riskCsvPath);
    const riskCsvText = await readFile(riskCsvPath, 'utf8');
    const parseCsvRows = (content) => content.trimEnd().split(/\r?\n/u).map((line) =>
        line.match(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/gu).map((cell) => {
            const value = cell.startsWith(',') ? cell.slice(1) : cell;
            if (value.startsWith('"') && value.endsWith('"')) return value.slice(1, -1).replaceAll('""', '"');
            return value;
        })
    );
    const riskMetricRows = parseCsvRows(riskCsvText);
    assert.deepEqual(riskMetricRows[0], ['metric', 'value'], 'risk metrics CSV should use its documented header');
    const riskMetricMap = new Map(riskMetricRows.slice(1).map(([key, value]) => [key, value]));
    assert.equal(riskMetricMap.get('observation_count'), '3');
    assert.equal(riskMetricMap.get('periods_per_year'), '12');
    assert.ok(Math.abs(Number(riskMetricMap.get('maximum_drawdown')) - 0.2) < 1e-12,
        'risk CSV should export the calculated maximum drawdown');
    assert.ok(Math.abs(Number(riskMetricMap.get('worst_period_return')) + 0.2) < 1e-12,
        'risk CSV should export the worst supplied return');
    assert.equal(riskMetricMap.get('negative_period_count'), '1');
    assert.ok(Math.abs(Number(riskMetricMap.get('risk_free_rate_per_period')) - 0.01) < 1e-12);
    assert.ok(Math.abs(Number(riskMetricMap.get('minimum_acceptable_return_per_period')) - 0) < 1e-12);

    const [observationCsvDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#return-risk-export-observations-csv').click()
    ]);
    assert.equal(observationCsvDownload.suggestedFilename(), 'pfo-return-risk-observations.csv');
    const observationCsvPath = join(temporaryDirectory, observationCsvDownload.suggestedFilename());
    await observationCsvDownload.saveAs(observationCsvPath);
    const observationCsv = await readFile(observationCsvPath, 'utf8');
    assert.equal(observationCsv, '"date","return_percent"\r\n"2026-01-31","10"\r\n"2026-02-28","-20"\r\n"2026-03-31","5"\r\n',
        'observations CSV should preserve exact dates, order, signed percentage values, and CRLF separators');

    const [riskHtmlDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#return-risk-export-html').click()
    ]);
    assert.equal(riskHtmlDownload.suggestedFilename(), 'pfo-return-risk-analysis.html');
    const riskHtmlPath = join(temporaryDirectory, riskHtmlDownload.suggestedFilename());
    await riskHtmlDownload.saveAs(riskHtmlPath);
    const riskHtml = await readFile(riskHtmlPath, 'utf8');
    assert.ok(riskHtml.includes('Return risk analysis'), 'HTML report should include its title');
    assert.ok(riskHtml.includes('Maximum drawdown'), 'HTML report should include the drawdown metric');
    assert.ok(riskHtml.includes('2026-02-28'), 'HTML report should include the supplied observation dates');
    for (const [selector, label] of [
        ['#return-risk-observation-count', 'Observations'],
        ['#return-risk-cumulative-return', 'Cumulative return'],
        ['#return-risk-volatility', 'Annualized volatility'],
        ['#return-risk-drawdown', 'Maximum drawdown'],
        ['#return-risk-worst-period', 'Worst period return'],
        ['#return-risk-negative-count', 'Negative periods'],
        ['#return-risk-sharpe', 'Annualized Sharpe ratio'],
        ['#return-risk-sortino', 'Annualized Sortino ratio']
    ]) {
        assert.ok(riskHtml.includes(label), 'HTML report should include ' + label);
        assert.ok(riskHtml.includes(await page.locator(selector).innerText()),
            'HTML report should reconcile ' + label + ' to the currently displayed result');
    }
    assert.ok(!riskHtml.includes('<script') && !riskHtml.includes('<iframe')
        && !riskHtml.includes('https://') && !riskHtml.includes('http://'),
    'risk HTML report must be self-contained and script-free');
    await assertOfflineReport(riskHtmlDownload, 'pfo-return-risk-analysis.html', 'Return risk analysis');
    await assertOpensWithoutNetwork(browser, riskHtmlPath, 'Return risk analysis');
    await page.locator('#return-risk-observations').fill('2026-02-30,3');
    assert.equal(await page.locator('#return-risk-export-csv').isDisabled(), true,
        'editing risk observations should invalidate stale metric exports');
    assert.equal(await page.locator('#return-risk-export-observations-csv').isDisabled(), true,
        'editing risk observations should invalidate stale observation exports');
    assert.equal(await page.locator('#return-risk-export-html').isDisabled(), true,
        'editing risk observations should invalidate stale HTML exports');
    await page.locator('#return-risk-form button[type="submit"]').click();
    assert.equal(await page.locator('#return-risk-validation').isVisible(), true,
        'invalid calendar dates should show an actionable validation message');
    process.stdout.write('PASS: return risk calculator validates dates, calculates metrics, exports CSV, and invalidates stale results.\n');

    const cashFlowDate = await page.evaluate(() => {
        const now = new Date();
        return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
    });
    await page.locator('#cash-flow-date').fill(cashFlowDate);
    await page.locator('#cash-flow-type').selectOption('income');
    await page.locator('#cash-flow-category').fill('Salary');
    await page.locator('#cash-flow-description').fill('Browser test salary');
    await page.locator('#cash-flow-amount').fill('100000');
    await page.locator('#cash-flow-recurring').check();
    await page.locator('#cash-flow-save').click();
    await page.locator('#cash-flow-type').selectOption('expense');
    await page.locator('#cash-flow-category').fill('Housing');
    await page.locator('#cash-flow-description').fill('Browser test rent');
    await page.locator('#cash-flow-amount').fill('20000');
    await page.locator('#cash-flow-recurring').uncheck();
    await page.locator('#cash-flow-save').click();
    assert.equal((await page.locator('#cash-flow-income-total').innerText()).replace(/[^0-9]/g, ''), '100000',
        'cash flow should total income separately');
    assert.equal((await page.locator('#cash-flow-expense-total').innerText()).replace(/[^0-9]/g, ''), '20000',
        'cash flow should total expenses separately');
    assert.equal((await page.locator('#cash-flow-net-total').innerText()).replace(/[^0-9]/g, ''), '80000',
        'cash flow should calculate net cash flow');
    assert.equal(await page.locator('#cash-flow-savings-rate').innerText(), '80%',
        'savings rate should be net cash flow divided by income');
    assert.equal(await page.locator('#cash-flow-rows tr').count(), 2, 'cash flow should list both transactions');
    const housingCategoryRow = page.locator('#cash-flow-category-rows tr').filter({ hasText: 'Housing' });
    const salaryCategoryRow = page.locator('#cash-flow-category-rows tr').filter({ hasText: 'Salary' });
    assert.equal(await housingCategoryRow.locator('td').count(), 6,
        'cash-flow category table should include the expense-share column');
    assert.equal(await housingCategoryRow.locator('td').nth(3).innerText(), '100%',
        'housing should account for all recorded expenses in the sample period');
    assert.equal(await salaryCategoryRow.locator('td').nth(3).innerText(), '0%',
        'income-only categories should have zero share of recorded expenses');
    await page.locator('#cash-flow-type-filter').selectOption('expense');
    assert.equal(await page.locator('#cash-flow-rows tr').count(), 1, 'type filter should limit visible transactions');
    assert.match(await page.locator('#cash-flow-count').innerText(), /1 shown of 2 transactions/,
        'filtered count should distinguish visible rows from period totals');
    await page.locator('#cash-flow-search').fill('Browser test rent');
    assert.equal(await page.locator('#cash-flow-rows tr').count(), 1, 'search should match descriptions');
    await page.locator('#cash-flow-search').fill('no matching transaction');
    assert.equal(await page.locator('#cash-flow-rows tr').count(), 0, 'empty search results should be handled');
    assert.match(await page.locator('#cash-flow-empty').innerText(), /No transactions match/);
    await page.locator('#cash-flow-reset-filters').click();
    assert.equal(await page.locator('#cash-flow-rows tr').count(), 2, 'reset should restore visible transactions');
    const cashFlowRangeToday = new Date();
    const cashFlowRangeTodayString = [cashFlowRangeToday.getFullYear(), String(cashFlowRangeToday.getMonth() + 1).padStart(2, '0'), String(cashFlowRangeToday.getDate()).padStart(2, '0')].join('-');
    const cashFlowRangeTomorrow = new Date(cashFlowRangeToday);
    cashFlowRangeTomorrow.setDate(cashFlowRangeTomorrow.getDate() + 1);
    const cashFlowRangeTomorrowString = [cashFlowRangeTomorrow.getFullYear(), String(cashFlowRangeTomorrow.getMonth() + 1).padStart(2, '0'), String(cashFlowRangeTomorrow.getDate()).padStart(2, '0')].join('-');
    await page.locator('#cash-flow-date-from').fill(cashFlowRangeTomorrowString);
    assert.equal(await page.locator('#cash-flow-rows tr').count(), 0, 'a valid future start date should exclude earlier transactions');
    await page.locator('#cash-flow-date-to').fill(cashFlowRangeTodayString);
    assert.equal(await page.locator('#cash-flow-rows tr').count(), 0, 'an inverted date range should not render stale or misleading rows');
    assert.match(await page.locator('#cash-flow-date-range-error').innerText(), /Start date must be on or before end date/);
    assert.equal(await page.locator('#cash-flow-count').innerText(), 'Invalid date range');
    assert.equal(await page.locator('#cash-flow-export-filtered-csv').isDisabled(), true,
        'filtered CSV export should be disabled while the date range is invalid');
    assert.equal(await page.locator('#cash-flow-export-filtered-summary-csv').isDisabled(), true,
        'filtered summary export should be disabled while the date range is invalid');
    assert.equal(await page.locator('#cash-flow-export-filtered-category-csv').isDisabled(), true,
        'filtered category export should be disabled while the date range is invalid');
    await page.locator('#cash-flow-reset-filters').click();
    assert.equal(await page.locator('#cash-flow-date-range-error').isHidden(), true,
        'reset should clear date-range validation errors');
    assert.equal(await page.locator('#cash-flow-rows tr').count(), 2, 'reset should clear date range filters');
    await page.locator('#cash-flow-category-filter').selectOption({ label: 'Housing' });
    assert.equal(await page.locator('#cash-flow-rows tr').count(), 1, 'category filter should show only matching transactions');
    assert.equal((await page.locator('#cash-flow-filtered-expenses').innerText()).replace(/[^0-9]/g, ''), '20000',
        'filtered totals should reflect the category-filtered expense');
    assert.equal((await page.locator('#cash-flow-filtered-income').innerText()).replace(/[^0-9]/g, ''), '0',
        'filtered totals should exclude income outside the selected category');
    assert.equal((await page.locator('#cash-flow-filtered-net').innerText()).replace(/[^0-9]/g, ''), '20000',
        'filtered net should reconcile to the visible expense');
    const filteredSummaryDownloadPromise = page.waitForEvent('download');
    await page.locator('#cash-flow-export-filtered-summary-csv').click();
    const filteredSummaryDownload = await filteredSummaryDownloadPromise;
    assert.equal(filteredSummaryDownload.suggestedFilename(), 'pfo-cash-flow-filtered-summary.csv');
    const filteredSummaryPath = join(temporaryDirectory, 'pfo-cash-flow-filtered-summary.csv');
    await filteredSummaryDownload.saveAs(filteredSummaryPath);
    const filteredSummaryCsv = await readFile(filteredSummaryPath, 'utf8');
    assert.match(filteredSummaryCsv, /"income","expenses","net","savings_rate_percent","transaction_count"/);
    assert.match(filteredSummaryCsv, /"0","20000","-20000","","1"/,
        'filtered summary export should match category-filtered totals and leave savings rate empty without income');
    const filteredCategoryDownloadPromise = page.waitForEvent('download');
    await page.locator('#cash-flow-export-filtered-category-csv').click();
    const filteredCategoryDownload = await filteredCategoryDownloadPromise;
    assert.equal(filteredCategoryDownload.suggestedFilename(), 'pfo-cash-flow-filtered-categories.csv');
    const filteredCategoryPath = join(temporaryDirectory, 'pfo-cash-flow-filtered-categories.csv');
    await filteredCategoryDownload.saveAs(filteredCategoryPath);
    const filteredCategoryCsv = await readFile(filteredCategoryPath, 'utf8');
    assert.match(filteredCategoryCsv, /"category","income","expenses","expense_share_percent","net","transaction_count"/);
    assert.match(filteredCategoryCsv, /"Housing","0","20000","100","-20000","1"/,
        'filtered category export should include only the selected category and calculate its expense share');
    assert.match(await page.locator('#cash-flow-rows tr').first().innerText(), /Browser test rent/,
        'category filter should select the matching expense');
    await page.locator('#cash-flow-reset-filters').click();
    await page.locator('#cash-flow-sort-order').selectOption('amount-high');
    assert.match(await page.locator('#cash-flow-rows tr').first().innerText(), /Browser test salary/,
        'highest-amount sort should put income first');
    await page.locator('#cash-flow-sort-order').selectOption('amount-low');
    assert.match(await page.locator('#cash-flow-rows tr').first().innerText(), /Browser test rent/,
        'lowest-amount sort should put the expense first');
    await page.locator('#cash-flow-reset-filters').click();
    assert.equal(await page.locator('#cash-flow-sort-order').inputValue(), 'date-newest',
        'reset view should restore the default sort');
    assert.equal(await page.locator('#cash-flow-category-rows tr').count(), 2,
        'cash flow should summarize each category for the selected period');
    const housingCategory = page.locator('#cash-flow-category-rows tr').filter({ hasText: 'Housing' });
    assert.equal((await housingCategory.locator('td').nth(2).innerText()).replace(/[^0-9]/g, ''), '20000',
        'category summary should show expenses in the correct category');
    assert.equal(await housingCategory.locator('td').nth(5).innerText(), '1',
        'category summary should show the number of transactions in each category');
    assert.equal(await page.locator('#cash-flow-monthly-rows tr').count(), 1,
        'monthly trend should group transactions that share the same month');
    const monthlyTrend = page.locator('#cash-flow-monthly-rows tr').first();
    assert.equal((await monthlyTrend.locator('td').nth(1).innerText()).replace(/[^0-9]/g, ''), '100000',
        'monthly trend should total recorded income');
    assert.equal((await monthlyTrend.locator('td').nth(2).innerText()).replace(/[^0-9]/g, ''), '20000',
        'monthly trend should total recorded expenses');
    assert.equal((await monthlyTrend.locator('td').nth(3).innerText()).replace(/[^0-9]/g, ''), '80000',
        'monthly trend should calculate recorded net cash flow');
    assert.equal(await monthlyTrend.locator('td').nth(4).innerText(), '80%',
        'monthly trend should calculate net cash flow as a share of income');
    const [monthlyCsvDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#cash-flow-export-monthly-csv').click()
    ]);
    assert.equal(monthlyCsvDownload.suggestedFilename(), 'pfo-cash-flow-monthly-summary.csv');
    const monthlyCsvPath = join(temporaryDirectory, 'pfo-cash-flow-monthly-summary.csv');
    await monthlyCsvDownload.saveAs(monthlyCsvPath);
    const monthlyCsv = await readFile(monthlyCsvPath, 'utf8');
    assert.ok(monthlyCsv.includes('"' + cashFlowDate.slice(0, 7) + '"'), 'monthly CSV should include the current recorded month key');
    assert.ok(monthlyCsv.includes('"month","income","expenses","net","savings_rate_percent","transaction_count"'),
        'monthly CSV should include the machine-readable savings-rate column');
    assert.ok(monthlyCsv.includes('"100000","20000","80000","80","2"'),
        'monthly CSV should include income, expenses, net, savings rate, and count matching the trend');
    const [categoryCsvDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#cash-flow-export-category-csv').click()
    ]);
    assert.equal(categoryCsvDownload.suggestedFilename(), 'pfo-cash-flow-category-summary.csv');
    const categoryCsvPath = join(temporaryDirectory, 'pfo-cash-flow-category-summary.csv');
    await categoryCsvDownload.saveAs(categoryCsvPath);
    const categoryCsv = await readFile(categoryCsvPath, 'utf8');
    assert.ok(categoryCsv.includes('"category","income","expenses","expense_share_percent","net","transaction_count"'),
        'category CSV should include its machine-readable header');
    assert.ok(categoryCsv.includes('"Salary","100000","0","0","100000","1"'),
        'category CSV should include income totals matching the visible category breakdown');
    assert.ok(categoryCsv.includes('"Housing","0","20000","100","-20000","1"'),
        'category CSV should preserve negative category net as a numeric value');
    await page.locator('#cash-flow-frequency-filter').selectOption('recurring');
    assert.equal(await page.locator('#cash-flow-rows tr').count(), 1, 'recurring filter should show recurring transactions only');
    assert.equal((await page.locator('#cash-flow-rows tr').innerText()).includes('Browser test salary'), true);
    await page.locator('#cash-flow-frequency-filter').selectOption('one-time');
    assert.equal(await page.locator('#cash-flow-rows tr').count(), 1, 'one-time filter should show one-time transactions only');
    assert.equal((await page.locator('#cash-flow-rows tr').innerText()).includes('Browser test rent'), true);
    await page.locator('#cash-flow-reset-filters').click();
    await page.reload({ waitUntil: 'load' });
    assert.equal((await page.locator('#cash-flow-income-total').innerText()).replace(/[^0-9]/g, ''), '100000',
        'cash flow transactions should persist across reloads');
    const salaryRow = page.locator('#cash-flow-rows tr').filter({ hasText: 'Browser test salary' });
    await salaryRow.getByRole('button', { name: 'Edit Browser test salary' }).click();
    await page.locator('#cash-flow-amount').fill('110000');
    await page.locator('#cash-flow-save').click();
    assert.equal((await page.locator('#cash-flow-net-total').innerText()).replace(/[^0-9]/g, ''), '90000',
        'editing a transaction should recalculate net cash flow');
    assert.equal(await page.locator('#cash-flow-savings-rate').innerText(), '81.8%',
        'editing income should recalculate savings rate');
    const [cashFlowBackupDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#cash-flow-export-json').click()
    ]);
    assert.equal(cashFlowBackupDownload.suggestedFilename(), 'pfo-cash-flow-backup.json');
    const cashFlowBackupPath = join(temporaryDirectory, 'pfo-cash-flow-backup.json');
    await cashFlowBackupDownload.saveAs(cashFlowBackupPath);
    const cashFlowBackup = JSON.parse(await readFile(cashFlowBackupPath, 'utf8'));
    assert.equal(cashFlowBackup.schemaVersion, 1);
    assert.equal(cashFlowBackup.entries.length, 2);
    await page.locator('#cash-flow-type').selectOption('income');
    await page.locator('#cash-flow-category').fill('Other');
    await page.locator('#cash-flow-description').fill('Temporary extra income');
    await page.locator('#cash-flow-amount').fill('1000');
    await page.locator('#cash-flow-save').click();
    page.once('dialog', (dialog) => {
        assert.match(dialog.message(), /Import preview: 2 transactions/);
        assert.match(dialog.message(), /Income:/);
        assert.match(dialog.message(), /Expenses:/);
        assert.match(dialog.message(), /Net cash flow:/);
        dialog.dismiss();
    });
    await page.locator('#cash-flow-import-json').setInputFiles({
        name: 'cash-flow-backup.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(cashFlowBackup))
    });
    await page.waitForFunction(() => globalThis.document.querySelector('#cash-flow-message')?.innerText.includes('Import cancelled'));
    assert.equal(await page.locator('#cash-flow-count').innerText(), '3 transactions',
        'cancelling import preview should leave the existing ledger unchanged');

    page.once('dialog', (dialog) => dialog.accept());
    await page.locator('#cash-flow-import-json').setInputFiles({
        name: 'cash-flow-backup.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(cashFlowBackup))
    });
    await page.waitForFunction(() => globalThis.document.querySelector('#cash-flow-count')?.innerText === '2 transactions');
    assert.equal((await page.locator('#cash-flow-net-total').innerText()).replace(/[^0-9]/g, ''), '90000',
        'restoring the cash flow backup should replace all transactions with the validated backup');
    await page.locator('#cash-flow-type-filter').selectOption('expense');
    const [cashFlowFilteredCsvDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#cash-flow-export-filtered-csv').click()
    ]);
    assert.equal(cashFlowFilteredCsvDownload.suggestedFilename(), 'pfo-cash-flow-filtered.csv');
    const cashFlowFilteredCsvPath = join(temporaryDirectory, 'pfo-cash-flow-filtered.csv');
    await cashFlowFilteredCsvDownload.saveAs(cashFlowFilteredCsvPath);
    const cashFlowFilteredCsv = await readFile(cashFlowFilteredCsvPath, 'utf8');
    assert.ok(cashFlowFilteredCsv.includes('Browser test rent'), 'filtered CSV should include visible expense rows');
    assert.ok(!cashFlowFilteredCsv.includes('Browser test salary'), 'filtered CSV should exclude rows outside the active filter');
    await page.locator('#cash-flow-reset-filters').click();

    const rentRow = page.locator('#cash-flow-rows tr').filter({ hasText: 'Browser test rent' });
    page.once('dialog', async (dialog) => {
        assert.match(dialog.message(), /Delete this cash-flow transaction/);
        assert.match(dialog.message(), /Description: Browser test rent/);
        assert.match(dialog.message(), /Date: \d{4}-\d{2}-\d{2}/);
        assert.match(dialog.message(), /Type: Expense/);
        assert.match(dialog.message(), /Category: Housing/);
        assert.match(dialog.message(), /20,000/);
        await dialog.dismiss();
    });
    await rentRow.getByRole('button', { name: 'Delete Browser test rent' }).click();
    assert.equal(await page.locator('#cash-flow-rows tr').count(), 2,
        'cancelling deletion should preserve the transaction row');
    assert.equal((await page.locator('#cash-flow-net-total').innerText()).replace(/[^0-9]/g, ''), '90000',
        'cancelling deletion should preserve net cash flow');
    assert.equal(await page.locator('#cash-flow-savings-rate').innerText(), '81.8%',
        'cancelling deletion should preserve the savings rate');

    page.once('dialog', (dialog) => {
        assert.match(dialog.message(), /Delete this cash-flow transaction/);
        assert.match(dialog.message(), /Description: Browser test rent/);
        assert.match(dialog.message(), /Date: \d{4}-\d{2}-\d{2}/);
        assert.match(dialog.message(), /Type: Expense/);
        assert.match(dialog.message(), /Category: Housing/);
        assert.match(dialog.message(), /20,000/);
        dialog.accept();
    });
    await rentRow.getByRole('button', { name: 'Delete Browser test rent' }).click();
    assert.equal(await page.locator('#cash-flow-rows tr').count(), 1, 'deleting a transaction should remove it');
    assert.equal((await page.locator('#cash-flow-net-total').innerText()).replace(/[^0-9]/g, ''), '110000',
        'deleting an expense should recalculate net cash flow');
    assert.equal(await page.locator('#cash-flow-savings-rate').innerText(), '100%',
        'savings rate should update when expenses are deleted');
    const duplicateSalaryRow = page.locator('#cash-flow-rows tr').filter({ hasText: 'Browser test salary' });
    await duplicateSalaryRow.getByRole('button', { name: 'Duplicate Browser test salary' }).click();
    assert.equal(await page.locator('#cash-flow-save').innerText(), 'Save as new transaction',
        'duplicate action should clearly indicate that a new entry will be created');
    assert.equal(await page.locator('#cash-flow-description').inputValue(), 'Browser test salary',
        'duplicate action should prefill the selected transaction');
    page.once('dialog', async (dialog) => {
        assert.match(dialog.message(), /same date, type, category, description, amount, and frequency/i);
        await dialog.accept();
    });
    await page.locator('#cash-flow-save').click();
    assert.equal(await page.locator('#cash-flow-rows tr').count(), 2,
        'saving a duplicate should add a new transaction rather than edit the original');
    assert.equal((await page.locator('#cash-flow-income-total').innerText()).replace(/[^0-9]/g, ''), '220000',
        'duplicating an income transaction should update totals using the edited source amount');
    assert.match(await page.locator('#cash-flow-message').innerText(), /duplicated locally/);
    process.stdout.write('PASS: local cash flow add, persistence, edit, delete, summaries, and JSON backup/restore work in Chromium.\n');
    const [cashFlowCsvDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#cash-flow-export-all-csv').click()
    ]);
    assert.equal(cashFlowCsvDownload.suggestedFilename(), 'pfo-cash-flow.csv');
    const cashFlowCsvPath = join(temporaryDirectory, 'pfo-cash-flow.csv');
    await cashFlowCsvDownload.saveAs(cashFlowCsvPath);
    const cashFlowCsv = await readFile(cashFlowCsvPath, 'utf8');
    assert.match(cashFlowCsv, /"date","type","category","description","amount","recurring"/);
    assert.ok(cashFlowCsv.includes('Browser test salary'));
    process.stdout.write('PASS: cash flow CSV export downloads the current ledger.\n');

    // Repeated budget insights render from the exact saved budgets and recorded expenses.
    // Preserve the earlier ledger fixture so later backup assertions still exercise that workspace.
    const priorBudgetStorage = await page.evaluate(() => ({
        budgets: globalThis.localStorage.getItem('pfo-os.cash-flow-budgets.v1'),
        entries: globalThis.localStorage.getItem('pfo-os.cash-flow.v1')
    }));
    const repeatedBudgetFixtures = {
        budgets: [
            { month: '2026-01', category: 'Groceries', amount: 1000 },
            { month: '2026-02', category: 'Groceries', amount: 1000 },
            { month: '2026-03', category: 'Groceries', amount: 1000 },
            { month: '2026-01', category: 'Rent', amount: 5000 }
        ],
        entries: [
            { id: 'browser-grocery-jan', date: '2026-01-10', type: 'expense', category: 'Groceries', description: 'Browser test groceries January', amount: 1250, recurring: false },
            { id: 'browser-grocery-feb', date: '2026-02-10', type: 'expense', category: 'Groceries', description: 'Browser test groceries February', amount: 1500, recurring: false },
            { id: 'browser-grocery-mar', date: '2026-03-10', type: 'expense', category: 'Groceries', description: 'Browser test groceries March', amount: 900, recurring: false },
            { id: 'browser-rent-jan', date: '2026-01-05', type: 'expense', category: 'Rent', description: 'Browser test rent January', amount: 5500, recurring: false },
            { id: 'browser-unbudgeted-jan', date: '2026-01-15', type: 'expense', category: 'Unbudgeted', description: 'Browser test unbudgeted expense', amount: 9000, recurring: false }
        ]
    };
    await page.evaluate((fixtures) => {
        globalThis.localStorage.setItem('pfo-os.cash-flow-budgets.v1', JSON.stringify(fixtures.budgets));
        globalThis.localStorage.setItem('pfo-os.cash-flow.v1', JSON.stringify(fixtures.entries));
        globalThis.document.querySelector('#cash-flow').dispatchEvent(new globalThis.Event('click', { bubbles: true }));
    }, repeatedBudgetFixtures);
    await page.waitForFunction(() => globalThis.document.querySelector('#cash-flow-repeated-budget-overrun-rows')?.querySelectorAll('tr').length === 1);
    const repeatedOverrunRow = await page.locator('#cash-flow-repeated-budget-overrun-rows tr').first().innerText();
    assert.match(repeatedOverrunRow, /Groceries/);
    assert.match(repeatedOverrunRow, /2/);
    assert.match(repeatedOverrunRow, /3/);
    assert.match(repeatedOverrunRow, /750/);
    assert.match(repeatedOverrunRow, /375/);
    assert.ok(!repeatedOverrunRow.includes('Rent'), 'a category over budget in only one month must be excluded');
    assert.ok(!repeatedOverrunRow.includes('Unbudgeted'), 'expenses without an explicit budget must be excluded');
    await page.evaluate(() => {
        const entries = JSON.parse(globalThis.localStorage.getItem('pfo-os.cash-flow.v1') || '[]');
        globalThis.localStorage.setItem('pfo-os.cash-flow.v1', JSON.stringify(entries.map((entry) => (
            entry.category === 'Groceries' ? { ...entry, amount: 100 } : entry
        ))));
        globalThis.document.querySelector('#cash-flow').dispatchEvent(new globalThis.Event('click', { bubbles: true }));
    });
    await page.waitForFunction(() => globalThis.document.querySelector('#cash-flow-repeated-budget-overrun-rows')?.querySelectorAll('tr').length === 0
        && !globalThis.document.querySelector('#cash-flow-repeated-budget-overrun-empty')?.hidden);
    assert.match(await page.locator('#cash-flow-repeated-budget-overrun-empty').innerText(),
        /No category has exceeded its saved budget in two or more recorded months/);
    await page.evaluate((previous) => {
        if (previous.budgets === null) globalThis.localStorage.removeItem('pfo-os.cash-flow-budgets.v1');
        else globalThis.localStorage.setItem('pfo-os.cash-flow-budgets.v1', previous.budgets);
        if (previous.entries === null) globalThis.localStorage.removeItem('pfo-os.cash-flow.v1');
        else globalThis.localStorage.setItem('pfo-os.cash-flow.v1', previous.entries);
        globalThis.document.querySelector('#cash-flow').dispatchEvent(new globalThis.Event('click', { bubbles: true }));
    }, priorBudgetStorage);
    process.stdout.write('PASS: repeated budget-overrun insights render correct browser results and the no-repeat-overrun empty state.\\n');

    // Cash-flow tests do not depend on the asset/liability workspace; switch back explicitly for its backup assertions.
    await page.locator('#switch-private-button').click();
    await page.locator('#historical-snapshot-date').fill('2023-12-31');
    await page.locator('#capture-historical-snapshot-button').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#historical-snapshot-rows')?.innerText.includes('Dec 2023')
        || globalThis.document.querySelector('#historical-snapshot-rows')?.innerText.includes('31 Dec 2023'));
    assert.equal(await page.evaluate(() => JSON.parse(globalThis.globalThis.localStorage.getItem('pfo-os.historical-snapshots.v1') || '[]').length), 1,
        'capturing a dated snapshot should persist it locally');
    await page.locator('#capture-historical-snapshot-button').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#toast')?.innerText.includes('A historical snapshot already exists for this date.'));
    assert.equal(await page.evaluate(() => JSON.parse(globalThis.globalThis.localStorage.getItem('pfo-os.historical-snapshots.v1') || '[]').length), 1,
        'a duplicate capture must leave the original saved snapshot unchanged');
    let cancelledRemovalMessage = '';
    page.once('dialog', async (dialog) => {
        cancelledRemovalMessage = dialog.message();
        await dialog.dismiss();
    });
    await page.locator('[data-history-remove="2023-12-31"]').focus();
    await page.keyboard.press('Enter');
    assert.match(cancelledRemovalMessage, /export a full workspace backup first/i);
    assert.equal(await page.evaluate(() => JSON.parse(globalThis.globalThis.localStorage.getItem('pfo-os.historical-snapshots.v1') || '[]').length), 1,
        'cancelling snapshot removal must preserve saved history');
    assert.equal(await page.evaluate(() => globalThis.document.activeElement?.getAttribute('data-history-remove')), '2023-12-31',
        'cancelling keyboard-initiated removal should return focus to its trigger');
    let removalFailureMessage = '';
    await page.evaluate(() => {
        const originalSetItem = globalThis.Storage.prototype.setItem;
        globalThis.__pfoHistoryOriginalSetItem = originalSetItem;
        let failHistoryWriteOnce = true;
        globalThis.Storage.prototype.setItem = function (key, value) {
            if (failHistoryWriteOnce && key === 'pfo-os.historical-snapshots.v1') {
                failHistoryWriteOnce = false;
                throw new globalThis.DOMException('Simulated history removal storage failure', 'QuotaExceededError');
            }
            return originalSetItem.call(this, key, value);
        };
    });
    page.once('dialog', async (dialog) => {
        removalFailureMessage = dialog.message();
        await dialog.accept();
    });
    await page.locator('[data-history-remove="2023-12-31"]').focus();
    await page.keyboard.press('Enter');
    assert.match(removalFailureMessage, /does not change current financial records/i);
    await page.waitForFunction(() => globalThis.document.querySelector('#toast')?.innerText.includes('previous saved history was left unchanged'));
    assert.equal(await page.evaluate(() => JSON.parse(globalThis.globalThis.localStorage.getItem('pfo-os.historical-snapshots.v1') || '[]').length), 1,
        'failed snapshot removal persistence must leave the original history intact');
    assert.equal(await page.locator('#historical-snapshot-rows tr').count(), 1,
        'failed snapshot removal must not remove the visible history row');
    assert.equal(await page.evaluate(() => globalThis.document.activeElement?.getAttribute('data-history-remove')), '2023-12-31',
        'failed keyboard-initiated removal should retain focus on its trigger');
    await page.evaluate(() => {
        globalThis.Storage.prototype.setItem = globalThis.__pfoHistoryOriginalSetItem;
        delete globalThis.__pfoHistoryOriginalSetItem;
    });
    let confirmedRemovalMessage = '';
    page.once('dialog', async (dialog) => {
        confirmedRemovalMessage = dialog.message();
        await dialog.accept();
    });
    await page.locator('[data-history-remove="2023-12-31"]').focus();
    await page.keyboard.press('Enter');
    assert.match(confirmedRemovalMessage, /does not change current financial records/i);
    await page.waitForFunction(() => globalThis.document.querySelector('#historical-snapshot-rows')?.children.length === 0);
    assert.deepEqual(await page.evaluate(() => JSON.parse(globalThis.globalThis.localStorage.getItem('pfo-os.historical-snapshots.v1') || '[]')), [],
        'confirmed removal should persist an empty history collection');
    assert.equal(await page.evaluate(() => globalThis.document.activeElement?.id), 'historical-snapshots-heading',
        'successful keyboard-initiated removal should move focus to the history heading');
    await page.locator('#historical-snapshot-date').fill('2023-12-31');
    await page.locator('#capture-historical-snapshot-button').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#historical-snapshot-rows')?.innerText.includes('Dec 2023')
        || globalThis.document.querySelector('#historical-snapshot-rows')?.innerText.includes('31 Dec 2023'));
    assert.equal(await page.evaluate(() => JSON.parse(globalThis.globalThis.localStorage.getItem('pfo-os.historical-snapshots.v1') || '[]').length), 1,
        'an explicitly removed snapshot date should be available for a corrected recapture');
    const [historyCsvDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#export-historical-snapshots-csv').click()
    ]);
    assert.equal(historyCsvDownload.suggestedFilename(), 'pfo-os-historical-snapshots.csv');
    process.stdout.write('PASS: explicit historical snapshot capture persists locally and exports to CSV.\n');
    await page.locator('#switch-demo-button').click();
    assert.equal(await page.locator('#historical-snapshots-source').innerText(), 'Fictional development fixture · not saved');
    assert.equal(await page.locator('#historical-snapshot-rows tr').count(), 3);
    assert.equal(await page.locator('#historical-net-worth-chart li').count(), 3);
    assert.equal(await page.evaluate(() => JSON.parse(globalThis.globalThis.localStorage.getItem('pfo-os.historical-snapshots.v1') || '[]').length), 1,
        'switching to sample mode must not replace saved private history');
    await page.locator('#switch-private-button').click();
    assert.equal(await page.evaluate(() => JSON.parse(globalThis.globalThis.localStorage.getItem('pfo-os.historical-snapshots.v1') || '[]').length), 1,
        'switching back must preserve the private historical snapshot');

    // Exercise the complete investment ledger using isolated, explicitly fictional browser-test data.
    await page.locator('#investment-account-form [name="name"]').fill('Browser test brokerage');
    await page.locator('#investment-account-form [name="institution"]').fill('Browser test institution');
    await page.locator('#investment-account-form [name="type"]').selectOption('Brokerage');
    await page.locator('#investment-account-form [name="currency"]').selectOption('INR');
    await page.locator('#investment-account-form button[type="submit"]').click();
    await page.locator('#investment-cash-account-form [name="investmentAccountId"]').selectOption({ index: 1 });
    await page.locator('#investment-cash-account-form [name="name"]').fill('Browser test broker cash');
    await page.locator('#investment-cash-account-form button[type="submit"]').click();
    await page.locator('#investment-instrument-form [name="name"]').fill('Browser test equity');
    await page.locator('#investment-instrument-form [name="type"]').selectOption('Equity');
    await page.locator('#investment-instrument-form [name="symbol"]').fill('BROWSERTEST');
    await page.locator('#investment-instrument-form [name="currency"]').selectOption('INR');
    await page.locator('#investment-instrument-form button[type="submit"]').click();
    await page.locator('#investment-transaction-form [name="accountId"]').selectOption({ index: 0 });
    await page.locator('#investment-transaction-form [name="cashAccountId"]').selectOption({ index: 1 });
    await page.locator('#investment-transaction-form [name="instrumentId"]').selectOption({ index: 0 });
    await page.locator('#investment-transaction-form [name="type"]').selectOption('Purchase');
    await page.locator('#investment-transaction-form [name="cashAmount"]').fill('-1000');
    await page.locator('#investment-transaction-form [name="date"]').fill('2026-10-30');
    await page.locator('#investment-transaction-form [name="quantity"]').fill('10');
    await page.locator('#investment-transaction-form [name="unitPrice"]').fill('100');
    await page.locator('#investment-transaction-form button[type="submit"]').click();
    await page.locator('#investment-transaction-form [name="type"]').selectOption('Dividend');
    await page.locator('#investment-transaction-form [name="cashAmount"]').fill('5');
    await page.locator('#investment-transaction-form [name="date"]').fill('2026-10-30');
    await page.locator('#investment-transaction-form button[type="submit"]').click();
    await page.locator('#investment-cash-movement-form [name="cashAccountId"]').selectOption({ index: 1 });
    await page.locator('#investment-cash-movement-form [name="type"]').selectOption('OpeningBalance');
    await page.locator('#investment-cash-movement-form [name="amount"]').fill('1000');
    await page.locator('#investment-cash-movement-form [name="effectiveAt"]').fill('2025-10-29');
    await page.locator('#investment-cash-movement-form [name="openingBalanceSource"]').selectOption('statement');
    await page.locator('#investment-cash-movement-form button[type="submit"]').click();
    await page.locator('#investment-cash-movement-form [name="cashAccountId"]').selectOption({ index: 1 });
    await page.locator('#investment-cash-movement-form [name="type"]').selectOption('ExternalContribution');
    await page.locator('#investment-cash-movement-form [name="amount"]').fill('500');
    await page.locator('#investment-cash-movement-form [name="effectiveAt"]').fill('2026-10-30');
    await page.locator('#investment-cash-movement-form button[type="submit"]').click();
    await page.locator('#investment-cash-movement-form [name="cashAccountId"]').selectOption({ index: 1 });
    await page.locator('#investment-cash-movement-form [name="type"]').selectOption('ExternalWithdrawal');
    await page.locator('#investment-cash-movement-form [name="amount"]').fill('-100');
    await page.locator('#investment-cash-movement-form [name="effectiveAt"]').fill('2026-10-30');
    await page.locator('#investment-cash-movement-form button[type="submit"]').click();
    await page.locator('#investment-cash-statement-form [name="cashAccountId"]').selectOption({ index: 1 });
    await page.locator('#investment-cash-statement-form [name="closingBalance"]').fill('405');
    await page.locator('#investment-cash-statement-form [name="periodStart"]').fill('2025-10-29');
    await page.locator('#investment-cash-statement-form [name="periodEnd"]').fill('2026-10-31');
    await page.locator('#investment-cash-statement-form [name="statementAsOf"]').fill('2026-10-31');
    await page.locator('#investment-cash-statement-form [name="sourceName"]').fill('Browser test statement');
    await page.locator('#investment-cash-statement-form button[type="submit"]').click();
    assert.match(await page.locator('#investment-cash-account-rows').innerText(), /incomplete/,
        'a legacy transaction without a settlement link must make cash reconciliation incomplete');
    const legacyDividendBeforeLink = await page.evaluate(() => JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-transactions.v1') || '[]').find((item) => item.type === 'Dividend'));
    const legacyDividendRow = page.locator('#investment-cash-unlinked-transaction-rows tr').filter({ hasText: 'Dividend' });
    await legacyDividendRow.locator('select').selectOption({ index: 1 });
    await legacyDividendRow.locator('button[data-link-transaction]').click();
    const legacyDividendAfterLink = await page.evaluate(() => JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-transactions.v1') || '[]').find((item) => item.type === 'Dividend'));
    assert.deepEqual({
        cashAmount: legacyDividendAfterLink.cashAmount, date: legacyDividendAfterLink.date,
        recordedAt: legacyDividendAfterLink.recordedAt, quantity: legacyDividendAfterLink.quantity,
        unitPrice: legacyDividendAfterLink.unitPrice
    }, {
        cashAmount: legacyDividendBeforeLink.cashAmount, date: legacyDividendBeforeLink.date,
        recordedAt: legacyDividendBeforeLink.recordedAt, quantity: legacyDividendBeforeLink.quantity,
        unitPrice: legacyDividendBeforeLink.unitPrice
    }, 'linking a historical transaction must preserve its original financial event');
    assert.ok(legacyDividendAfterLink.cashAccountId, 'the historical dividend should now have an explicit settlement account');
    assert.match(await page.locator('#investment-cash-account-rows').innerText(), /reconciled.*405/,
        'linking the historical dividend settlement must reconcile the cash statement without changing transaction values');
    assert.match(await page.locator('#investment-portfolio-performance').innerText(), /Unavailable[\s\S]*no eligible valuation/i,
        'portfolio XIRR must remain unavailable while an open position lacks a terminal valuation');
    await page.locator('#investment-valuation-form [name="instrumentId"]').selectOption({ index: 0 });
    await page.locator('#investment-valuation-form [name="price"]').fill('120');
    await page.locator('#investment-valuation-form [name="asOf"]').fill('2026-10-31');
    await page.locator('#investment-valuation-form button[type="submit"]').click();
    assert.equal(await page.locator('#investment-account-count').innerText(), '1');
    assert.equal(await page.locator('#investment-instrument-count').innerText(), '1');
    assert.equal(await page.locator('#investment-transaction-count').innerText(), '2');
    assert.equal(await page.locator('#investment-valuation-count').innerText(), '1');
    assert.match(await page.locator('#investment-transaction-rows').innerText(), /Browser test equity[\s\S]*Browser test brokerage[\s\S]*Purchase/);
    assert.match(await page.locator('#investment-valuation-rows').innerText(), /Browser test equity[\s\S]*120/);
    assert.match(await page.locator('#investment-position-rows').innerText(), /Browser test equity[\s\S]*Browser test brokerage[\s\S]*10[\s\S]*1,000[\s\S]*1,200[\s\S]*200/,
        'FIFO position view should reconcile quantity, open cost basis, market value and unrealised gain');
    assert.match(await page.locator('#investment-portfolio-summaries').innerText(), /Portfolio totals · INR[\s\S]*1,000[\s\S]*1,200/,
        'portfolio totals should be grouped and displayed in their ledger currency');
    assert.match(await page.locator('#investment-portfolio-performance').innerText(), /Portfolio XIRR · INR[\s\S]*annualized money-weighted return[\s\S]*Terminal value[\s\S]*1,605/,
        'portfolio XIRR should include explicit external flows and a complete terminal value of cash plus valued holdings');
    const [portfolioHtmlDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#investment-portfolio-export-html').click()
    ]);
    assert.match(portfolioHtmlDownload.suggestedFilename(), /\.html$/u);
    const [portfolioCsvDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#investment-portfolio-export-csv').click()
    ]);
    assert.match(portfolioCsvDownload.suggestedFilename(), /\.csv$/u);
    await page.locator('#switch-demo-button').click();
    assert.equal(await page.locator('#investment-cash-account-count').innerText(), '0', 'demo workspace must not expose private cash account counts');
    assert.equal(await page.locator('#investment-cash-account-rows').innerText(), '', 'demo workspace must not expose private cash account rows');
    assert.equal(await page.locator('#investment-cash-unlinked-transaction-rows').innerText(), '', 'demo workspace must not expose private transaction-link details');
    assert.equal(await page.locator('#investment-portfolio-performance').innerText(), '', 'demo workspace must not expose private portfolio XIRR');
    assert.equal(await page.locator('#investment-portfolio-export-html').isDisabled(), true, 'demo workspace must disable private portfolio HTML export');
    assert.equal(await page.locator('#investment-portfolio-export-csv').isDisabled(), true, 'demo workspace must disable private portfolio CSV export');
    assert.equal(await page.locator('#investment-cash-owner option').count(), 0, 'demo workspace must clear private account names from selectors');
    assert.equal(await page.locator('#investment-account-count').innerText(), '0', 'demo workspace must not expose private investment counts');
    assert.equal(await page.locator('#investment-transaction-rows').innerText(), '', 'demo workspace must not expose private investment transactions');
    assert.equal(await page.locator('#investment-transaction-cash-account option').count(), 0, 'demo workspace must clear private settlement account names');
    await page.locator('#switch-private-button').click();
    assert.equal(await page.locator('#investment-portfolio-export-html').isDisabled(), false, 'private workspace should restore the validated portfolio HTML export');
    assert.equal(await page.locator('#investment-portfolio-export-csv').isDisabled(), false, 'private workspace should restore the validated portfolio CSV export');
    assert.match(await page.locator('#investment-cash-account-rows').innerText(), /Browser test broker cash/, 'switching back to private must restore local cash ledger records');
    assert.match(await page.locator('#investment-transaction-rows').innerText(), /Browser test equity[\s\S]*Dividend/, 'switching back to private must restore local investment history');
    assert.match(await page.locator('#investment-reconciliation-warnings').innerText(), /No missing-valuation or FIFO quantity exceptions/,
        'a fully valued, reconciled position should not emit an exception warning');
    // Create and analyze a user-authored weighted look-through classification.
    await page.locator('#investment-exposure-instrument').selectOption({ index: 1 });
    await page.locator('#investment-exposure-form [name="dimensionId"]').fill('sector');
    await page.locator('#investment-exposure-form [name="dimensionName"]').fill('Sector');
    await page.locator('#investment-exposure-form [name="effectiveFrom"]').fill('2026-10-30');
    await page.locator('#investment-exposure-form [name="sourceName"]').fill('Browser test factsheet');
    const exposureAllocation = page.locator('#investment-exposure-allocations .investment-exposure-allocation-row').first();
    await exposureAllocation.locator('input[aria-label="Stable group ID"]').fill('technology');
    await exposureAllocation.locator('input[aria-label="Group display name"]').fill('Technology');
    await exposureAllocation.locator('input[aria-label="Allocation weight percentage"]').fill('100');
    const exposureFormState = await page.evaluate(() => {
        const form = globalThis.document.querySelector('#investment-exposure-form');
        return { valid: form.checkValidity(), invalidControls: [...form.elements].filter((control) => !control.checkValidity()).map((control) => ({
            name: control.name || control.id || control.className, value: control.value, message: control.validationMessage
        })) };
    });
    assert.equal(exposureFormState.valid, true, 'exposure classification form must be valid before submit: ' + JSON.stringify(exposureFormState.invalidControls));
    await page.locator('#investment-exposure-form button[type="submit"]').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-exposure-count')?.textContent === '1');
    await page.locator('#investment-exposure-dimension').selectOption('sector');
    await page.locator('#investment-exposure-currency').selectOption('INR');
    await page.locator('#investment-exposure-scope').selectOption('portfolio');
    await page.locator('#investment-exposure-as-of').fill('2026-10-31');
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-exposure-analysis')?.textContent.includes('Technology'));
    assert.match(await page.locator('#investment-exposure-analysis').innerText(), /Technology/);
    assert.match(await page.locator('#investment-exposure-analysis').innerText(), /100%/,
        'a fully classified direct holding should reconcile to 100% look-through exposure');
    assert.match(await page.locator('#investment-exposure-history').innerText(), /Browser test factsheet/,
        'classification history should retain source provenance');
    process.stdout.write('PASS: private weighted exposure classification saves immutably and reconciles to the valued position.\\n');

    // Create and evaluate an explicit user-defined maximum exposure policy.
    await page.locator('#investment-exposure-policy-form [name="name"]').fill('Browser test sector limits');
    await page.locator('#investment-exposure-policy-form [name="policySetId"]').fill('browser-sector-limits');
    await page.locator('#investment-exposure-policy-dimension').selectOption('sector');
    await page.locator('#investment-exposure-policy-currency').selectOption('INR');
    await page.locator('#investment-exposure-policy-scope').selectOption('portfolio');
    await page.locator('#investment-exposure-policy-form [name="effectiveFrom"]').fill('2026-10-30');
    const exposurePolicyRule = page.locator('#investment-exposure-policy-rules .investment-exposure-policy-rule-row').first();
    await exposurePolicyRule.locator('[aria-label="Exposure group"]').selectOption('technology');
    await exposurePolicyRule.locator('[aria-label="Maximum exposure percentage"]').fill('50');
    await exposurePolicyRule.locator('[aria-label="Comparison operator"]').selectOption('>=');
    const exposurePolicyFormState = await page.evaluate(() => {
        const form = globalThis.document.querySelector('#investment-exposure-policy-form');
        return { valid: form.checkValidity(), invalidControls: [...form.elements].filter((control) => !control.checkValidity()).map((control) => ({
            name: control.name || control.id || control.className, value: control.value, message: control.validationMessage
        })) };
    });
    assert.equal(exposurePolicyFormState.valid, true,
        'exposure policy form must require explicit group, maximum and comparator: ' + JSON.stringify(exposurePolicyFormState.invalidControls));
    await page.locator('#investment-exposure-policy-form button[type="submit"]').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-exposure-policy-count')?.textContent === '1');
    assert.match(await page.locator('#investment-exposure-policy-history').innerText(), /Browser test sector limits/);
    await page.locator('#investment-exposure-policy-analyze-set').selectOption('browser-sector-limits');
    await page.locator('#investment-exposure-policy-as-of').fill('2026-10-31');
    await page.locator('#investment-exposure-policy-recorded-at').fill(await page.evaluate(() => {
        const future = new Date(Date.now() + 60000);
        return new Date(future.getTime() - future.getTimezoneOffset() * 60000).toISOString().slice(0, 19);
    }));
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-exposure-policy-analysis')?.textContent.includes('1 of 1'));
    assert.match(await page.locator('#investment-exposure-policy-analysis').innerText(), /1 of 1 user-defined exposure limits are breached/);
    assert.match(await page.locator('#investment-exposure-policy-analysis').innerText(), /Technology/);
    process.stdout.write('PASS: private exposure policy saves an immutable version and evaluates the explicit >= 50% limit against complete look-through exposure.\\n');


    const investmentStorage = await page.evaluate(() => ({
        accounts: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-accounts.v1') || '[]'),
        instruments: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-instruments.v1') || '[]'),
        transactions: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-transactions.v1') || '[]'),
        valuations: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-valuations.v1') || '[]'),
        cashAccounts: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-cash-accounts.v1') || '[]'),
        cashMovements: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-cash-movements.v1') || '[]'),
        cashTransfers: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-cash-transfers.v1') || '[]'),
        cashStatements: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-cash-statements.v1') || '[]'),
        exposureClassifications: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-exposure-classifications.v1') || '[]'),
        exposurePolicies: JSON.parse(globalThis.localStorage.getItem('pfo-os.' + 'investment-exposure-policies.v1') || '[]'),
        drawdownSnapshots: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-drawdown-snapshots.v1') || '[]'),
        drawdownCalendars: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-drawdown-calendars.v1') || '[]')
    }));
    assert.equal(investmentStorage.accounts.length, 1);
    assert.equal(investmentStorage.instruments.length, 1);
    assert.equal(investmentStorage.transactions.length, 2);
    assert.equal(investmentStorage.valuations.length, 1);
    assert.equal(investmentStorage.cashAccounts.length, 1);
    assert.equal(investmentStorage.cashMovements.length, 3);
    assert.equal(investmentStorage.cashStatements.length, 1);
    assert.equal(investmentStorage.cashTransfers.length, 0);
    assert.equal(investmentStorage.exposurePolicies.length, 1, 'the saved exposure policy version should persist locally');
    process.stdout.write('PASS: private investment and cash ledgers record funding, withdrawals, trade settlement and statement reconciliation.\n');
    await page.locator('#investment-drawdown-calendar-form').scrollIntoViewIfNeeded();
    await page.locator('#investment-drawdown-calendar-form [name="calendarSetId"]').fill('browser-portfolio-inr-2026');
    await page.locator('#investment-drawdown-calendar-form [name="startAt"]').fill('2026-11-02T00:00:00.000Z');
    await page.locator('#investment-drawdown-calendar-form [name="endAt"]').fill('2026-11-04T23:59:59.999Z');
    await page.locator('#investment-drawdown-calendar-form [name="expectedDailyCloseAt"]').fill(
        '2026-11-02T15:30:00.000Z\n2026-11-03T15:30:00.000Z\n2026-11-04T15:30:00.000Z'
    );
    await page.locator('#investment-drawdown-calendar-form button[type="submit"]').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-drawdown-calendar-history')?.innerText.includes('browser-portfolio-inr-2026'));
    investmentStorage.drawdownCalendars = await page.evaluate(() =>
        JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-drawdown-calendars.v1') || '[]'));
    assert.equal(investmentStorage.drawdownCalendars.length, 1, 'private calendar UI should persist one explicitly entered schedule');
    assert.equal(investmentStorage.drawdownCalendars[0].expectedDailyCloseAt.length, 3,
        'calendar UI should persist only the three explicitly entered close timestamps');
    process.stdout.write('PASS: private calendar authoring stores an explicit UTC close schedule without generating dates.\\n');

    // Capture a manually valued daily-close observation from the explicitly synthetic
    // browser-test investment ledger. The UI derives quantities/balances from the ledgers
    // and accepts only the valuation evidence entered below.
    const drawdownIds = await page.evaluate(() => ({
        accountId: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-accounts.v1') || '[]')[0]?.id,
        instrumentId: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-instruments.v1') || '[]')[0]?.id,
        cashAccount: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-cash-accounts.v1') || '[]')[0]
    }));
    assert.ok(drawdownIds.accountId && drawdownIds.instrumentId && drawdownIds.cashAccount?.id,
        'drawdown capture smoke should use existing ledger identifiers');
    drawdownIds.cashAccountId = drawdownIds.cashAccount.id;
    await page.locator('#investment-drawdown-snapshot-form').scrollIntoViewIfNeeded();
    const drawdownAccountCreatedAt = Date.parse(drawdownIds.cashAccount.createdAt);
    const waitForPastDrawdownWindow = drawdownAccountCreatedAt + 4000 - Date.now();
    if (waitForPastDrawdownWindow > 0) await page.waitForTimeout(waitForPastDrawdownWindow);
    const drawdownEffectiveAt = new Date(drawdownAccountCreatedAt + 1000).toISOString();
    const drawdownRecordedAtCutoff = new Date(Date.now() + 5000).toISOString();
    await page.locator('#investment-drawdown-snapshot-form [name="effectiveAt"]').fill(drawdownEffectiveAt);
    await page.locator('#investment-drawdown-snapshot-form [name="recordedAtCutoff"]').fill(drawdownRecordedAtCutoff);
    await page.locator('#investment-drawdown-snapshot-form [name="sourceName"]').fill('Browser test broker valuation and cash statement');
    await page.locator('#investment-drawdown-snapshot-form [name="dailyComponents"]').fill(JSON.stringify([
        { type: 'position', accountId: drawdownIds.accountId, instrumentId: drawdownIds.instrumentId, quantity: 10, unitPrice: { amount: 120, currency: 'INR' } },
        { type: 'cash', cashAccountId: drawdownIds.cashAccountId, value: { amount: 405, currency: 'INR' } }
    ]));
    await page.locator('#investment-drawdown-snapshot-form button[type="submit"]').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-drawdown-snapshot-history')?.innerText.includes('DailyClose'));
    const capturedDrawdownSnapshots = await page.evaluate(() =>
        JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-drawdown-snapshots.v1') || '[]'));
    assert.equal(capturedDrawdownSnapshots.length, 1, 'manual drawdown capture should persist one immutable observation');
    assert.equal(capturedDrawdownSnapshots[0].complete, true,
        'the manually captured observation should pass its independent FIFO and cash-ledger completeness contract');
    assert.equal(capturedDrawdownSnapshots[0].totalValue.amount, 1605,
        'the captured total should reconcile the explicit 1,200 position valuation and 405 cash balance');
    assert.equal(capturedDrawdownSnapshots[0].components.length, 2,
        'the captured observation should retain one position and one cash component');
    assert.equal(page.isClosed(), false, 'the dashboard page should remain open after saving a drawdown observation');
    const drawdownHistoryText = await page.evaluate(() => globalThis.document.querySelector('#investment-drawdown-snapshot-history')?.innerText ?? '');
    assert.match(drawdownHistoryText, /Complete/u,
        'the private observation history should visibly mark the reconciled observation complete');
    const flowEffectiveAt = new Date(Date.parse(drawdownEffectiveAt) + 1000).toISOString();
    await page.evaluate(({ cashAccountId, effectiveAt }) => {
        const key = 'pfo-os.investment-cash-movements.v1';
        const movements = JSON.parse(globalThis.localStorage.getItem(key) || '[]');
        movements.push({
            id: globalThis.crypto.randomUUID(),
            cashAccountId,
            type: 'ExternalContribution',
            amount: { amount: 50, currency: 'INR' },
            effectiveAt,
            recordedAt: new Date().toISOString()
        });
        globalThis.localStorage.setItem(key, JSON.stringify(movements));
        globalThis.window.dispatchEvent(new globalThis.Event('pfo:workspace-updated'));
    }, { cashAccountId: drawdownIds.cashAccountId, effectiveAt: flowEffectiveAt });
    investmentStorage.cashMovements = await page.evaluate(() =>
        JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-cash-movements.v1') || '[]'));
    await page.locator('#investment-drawdown-snapshot-form [name="kind"]').selectOption('ExternalFlowPair');
    await page.locator('#investment-drawdown-snapshot-form [name="effectiveAt"]').fill(flowEffectiveAt);
    await page.locator('#investment-drawdown-snapshot-form [name="recordedAtCutoff"]').fill(new Date(Date.now() + 5000).toISOString());
    await page.locator('#investment-drawdown-snapshot-form [name="sourceName"]').fill('Browser test paired flow-boundary evidence');
    await page.locator('#investment-drawdown-snapshot-form [name="flowId"]').selectOption({ index: 1 });
    await page.locator('#investment-drawdown-snapshot-form [name="preComponents"]').fill(JSON.stringify([
        { type: 'position', accountId: drawdownIds.accountId, instrumentId: drawdownIds.instrumentId, quantity: 10, unitPrice: { amount: 120, currency: 'INR' } },
        { type: 'cash', cashAccountId: drawdownIds.cashAccountId, value: { amount: 405, currency: 'INR' } }
    ]));
    await page.locator('#investment-drawdown-snapshot-form [name="postComponents"]').fill(JSON.stringify([
        { type: 'position', accountId: drawdownIds.accountId, instrumentId: drawdownIds.instrumentId, quantity: 10, unitPrice: { amount: 120, currency: 'INR' } },
        { type: 'cash', cashAccountId: drawdownIds.cashAccountId, value: { amount: 455, currency: 'INR' } }
    ]));
    await page.locator('#investment-drawdown-snapshot-form button[type="submit"]').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-drawdown-snapshot-history')?.innerText.includes('ExternalFlowPre'));
    const capturedFlowSnapshots = await page.evaluate(() =>
        JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-drawdown-snapshots.v1') || '[]'));
    assert.equal(capturedFlowSnapshots.length, 3, 'paired flow capture should append exactly two boundary observations');
    assert.deepEqual(capturedFlowSnapshots.slice(1).map((item) => item.kind), ['ExternalFlowPre', 'ExternalFlowPost']);
    assert.ok(capturedFlowSnapshots.slice(1).every((item) => item.complete),
        'both flow-boundary observations should reconcile independently against their pre/post cash balances');
    assert.equal(capturedFlowSnapshots[1].flowId, capturedFlowSnapshots[2].flowId,
        'paired observations must reference the same authoritative cash-ledger flow');
    assert.equal(capturedFlowSnapshots[1].components.length, capturedFlowSnapshots[2].components.length,
        'paired observations must retain the same component universe');
    assert.equal(capturedFlowSnapshots[1].totalValue.amount, 1605);
    assert.equal(capturedFlowSnapshots[2].totalValue.amount, 1655);
    investmentStorage.drawdownSnapshots = capturedFlowSnapshots;
    process.stdout.write('PASS: paired pre-flow/post-flow capture is tied to an authoritative ledger flow and reconciles both cash boundaries.\\n');
    await page.locator('#switch-demo-button').click();
    const demoDrawdownHistory = await page.evaluate(() => globalThis.document.querySelector('#investment-drawdown-snapshot-history')?.innerText ?? '');
    assert.match(demoDrawdownHistory, /Switch to the local private workspace/u,
        'sample mode must not reveal private drawdown observations');
    assert.equal(await page.locator('#investment-drawdown-snapshot-form button[type="submit"]').isDisabled(), true,
        'sample mode must disable manual drawdown capture');
    await page.locator('#switch-private-button').click();
    const privateDrawdownHistory = await page.evaluate(() => globalThis.document.querySelector('#investment-drawdown-snapshot-history')?.innerText ?? '');
    assert.match(privateDrawdownHistory, /DailyClose/u,
        'switching back to private mode should restore the locally saved drawdown observation');
    const drawdownFinalCloseAt = new Date(Date.parse(flowEffectiveAt) + 1000).toISOString();
    await page.locator('#investment-drawdown-snapshot-form [name="kind"]').selectOption('DailyClose');
    await page.locator('#investment-drawdown-snapshot-form [name="effectiveAt"]').fill(drawdownFinalCloseAt);
    await page.locator('#investment-drawdown-snapshot-form [name="recordedAtCutoff"]').fill(new Date(Date.now() + 5000).toISOString());
    await page.locator('#investment-drawdown-snapshot-form [name="sourceName"]').fill('Browser test final close valuation and cash statement');
    await page.locator('#investment-drawdown-snapshot-form [name="dailyComponents"]').fill(JSON.stringify([
        { type: 'position', accountId: drawdownIds.accountId, instrumentId: drawdownIds.instrumentId, quantity: 10, unitPrice: { amount: 120, currency: 'INR' } },
        { type: 'cash', cashAccountId: drawdownIds.cashAccountId, value: { amount: 455, currency: 'INR' } }
    ]));
    await page.locator('#investment-drawdown-snapshot-form button[type="submit"]').click();
    await page.waitForFunction(() => {
        const rows = globalThis.document.querySelector('#investment-drawdown-snapshot-history')?.innerText ?? '';
        return rows.includes('DailyClose') && rows.includes('ExternalFlowPost');
    });
    const capturedFinalSnapshots = await page.evaluate(() =>
        JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-drawdown-snapshots.v1') || '[]'));
    assert.equal(capturedFinalSnapshots.length, 4, 'the smoke fixture should contain two daily closes and one paired external flow');
    assert.equal(capturedFinalSnapshots[3].complete, true);
    investmentStorage.drawdownSnapshots = capturedFinalSnapshots;

    await page.locator('#investment-drawdown-calendar-form [name="calendarSetId"]').fill('drawdown-report-smoke-window');
    await page.locator('#investment-drawdown-calendar-form [name="scope"]').selectOption('portfolio');
    await page.locator('#investment-drawdown-calendar-form [name="currency"]').selectOption('INR');
    await page.locator('#investment-drawdown-calendar-form [name="startAt"]').fill(drawdownEffectiveAt);
    await page.locator('#investment-drawdown-calendar-form [name="endAt"]').fill(drawdownFinalCloseAt);
    await page.locator('#investment-drawdown-calendar-form [name="expectedDailyCloseAt"]').fill(drawdownEffectiveAt + '\n' + drawdownFinalCloseAt);
    await page.locator('#investment-drawdown-calendar-form button[type="submit"]').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-drawdown-calendar-history')?.innerText.includes('drawdown-report-smoke-window'));
    investmentStorage.drawdownCalendars = await page.evaluate(() =>
        JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-drawdown-calendars.v1') || '[]'));
    assert.equal(investmentStorage.drawdownCalendars.length, 2, 'the report smoke should retain both explicit calendar sets');

    await page.locator('#investment-drawdown-report-form [name="scope"]').selectOption('portfolio');
    await page.locator('#investment-drawdown-report-form [name="currency"]').selectOption('INR');
    await page.locator('#investment-drawdown-report-form [name="startAt"]').fill(drawdownEffectiveAt);
    await page.locator('#investment-drawdown-report-form [name="endAt"]').fill(drawdownFinalCloseAt);
    await page.locator('#investment-drawdown-report-form [name="recordedAtCutoff"]').fill(new Date(Date.now() + 5000).toISOString());
    await page.locator('#investment-drawdown-report-form button[type="submit"]').click();
    await page.waitForFunction(() => {
        const preview = globalThis.document.querySelector('#investment-drawdown-report-preview')?.getAttribute('srcdoc') ?? '';
        const error = globalThis.document.querySelector('#investment-drawdown-report-error')?.textContent?.trim() ?? '';
        return preview.length > 0 || error.length > 0;
    });
    const reportState = await page.evaluate(() => ({
        html: globalThis.document.querySelector('#investment-drawdown-report-preview')?.getAttribute('srcdoc') ?? '',
        error: globalThis.document.querySelector('#investment-drawdown-report-error')?.textContent?.trim() ?? '',
        status: globalThis.document.querySelector('#investment-drawdown-report-status')?.textContent?.trim() ?? ''
    }));
    if (!reportState.html.includes('Calculation available')) {
        throw new Error('Drawdown report did not become available: ' + reportState.error + ' ' + reportState.status);
    }
    const reportHtml = reportState.html;
    assert.match(reportHtml, /Investment drawdown/u);
    assert.match(reportHtml, /Maximum drawdown/u);
    assert.match(reportHtml, /Paired external flows/u);
    const [drawdownHtmlDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#investment-drawdown-report-download-html').click()
    ]);
    assert.match(drawdownHtmlDownload.suggestedFilename(), /\.html$/u);
    const [drawdownCsvDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#investment-drawdown-report-download-csv').click()
    ]);
    assert.match(drawdownCsvDownload.suggestedFilename(), /\.csv$/u);
    process.stdout.write('PASS: private flow-adjusted drawdown analysis generates a descriptive HTML report and spreadsheet-safe CSV export.\\n');

    await page.locator('#investment-period-comparison-form').scrollIntoViewIfNeeded();
    await page.locator('#investment-period-comparison-form [name="scope"]').selectOption('portfolio');
    await page.locator('#investment-period-comparison-form [name="currency"]').selectOption('INR');
    await page.locator('#investment-period-comparison-form [name="recordedAtCutoff"]').fill(new Date(Date.now() + 5000).toISOString());
    await page.locator('#investment-period-comparison-form [name="periods"]').fill(
        'Window A | ' + drawdownEffectiveAt + ' | ' + drawdownFinalCloseAt + '\n' +
        'Window B | ' + drawdownEffectiveAt + ' | ' + drawdownFinalCloseAt
    );
    await page.locator('#investment-period-comparison-form button[type="submit"]').click();
    await page.waitForFunction(() => {
        const preview = globalThis.document.querySelector('#investment-period-comparison-preview')?.getAttribute('srcdoc') ?? '';
        const error = globalThis.document.querySelector('#investment-period-comparison-error')?.textContent?.trim() ?? '';
        return preview.length > 0 || error.length > 0;
    });
    const comparisonState = await page.evaluate(() => ({
        html: globalThis.document.querySelector('#investment-period-comparison-preview')?.getAttribute('srcdoc') ?? '',
        error: globalThis.document.querySelector('#investment-period-comparison-error')?.textContent?.trim() ?? '',
        status: globalThis.document.querySelector('#investment-period-comparison-status')?.textContent?.trim() ?? ''
    }));
    if (!comparisonState.html.includes('Historical investment performance comparison')) {
        throw new Error('Historical period comparison did not become available: ' + comparisonState.error + ' ' + comparisonState.status);
    }
    assert.match(comparisonState.html, /Period return/u);
    assert.match(comparisonState.html, /Overlaps an earlier period/u);
    const [comparisonHtmlDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#investment-period-comparison-download-html').click()
    ]);
    assert.match(comparisonHtmlDownload.suggestedFilename(), /\.html$/u);
    const [comparisonCsvDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#investment-period-comparison-download-csv').click()
    ]);
    assert.match(comparisonCsvDownload.suggestedFilename(), /\.csv$/u);
    await page.evaluate(() => {
        const key = 'pfo-os.investment-drawdown-snapshots.v1';
        const snapshots = JSON.parse(globalThis.localStorage.getItem(key) || '[]');
        snapshots[0].sourceName = 'Changed after comparison';
        globalThis.localStorage.setItem(key, JSON.stringify(snapshots));
    });
    await page.locator('#investment-period-comparison-download-html').click();
    await page.waitForFunction(() =>
        globalThis.document.querySelector('#investment-period-comparison-download-html')?.disabled === true
        && globalThis.document.querySelector('#investment-period-comparison-preview')?.hidden === true
    );
    assert.match(await page.locator('#investment-period-comparison-status').innerText(), /Source data changed/u);
    await page.locator('#investment-period-comparison-form button[type="submit"]').click();
    await page.waitForFunction(() =>
        (globalThis.document.querySelector('#investment-period-comparison-preview')?.getAttribute('srcdoc') ?? '').length > 0
    );
    await page.locator('#investment-period-comparison-form [name="periods"]').fill(
        'Renamed A | ' + drawdownEffectiveAt + ' | ' + drawdownFinalCloseAt + '\n' +
        'Renamed B | ' + drawdownEffectiveAt + ' | ' + drawdownFinalCloseAt
    );
    assert.equal(await page.locator('#investment-period-comparison-preview').isHidden(), true,
        'editing comparison parameters must clear the previously generated report');
    assert.equal(await page.locator('#investment-period-comparison-download-html').isDisabled(), true,
        'editing comparison parameters must disable stale HTML export');
    assert.match(await page.locator('#investment-period-comparison-status').innerText(), /parameters changed/u);
    await page.evaluate(() => {
        const key = 'pfo-os.investment-drawdown-snapshots.v1';
        const snapshots = JSON.parse(globalThis.localStorage.getItem(key) || '[]');
        snapshots[0].sourceName = 'Browser test broker valuation and cash statement';
        globalThis.localStorage.setItem(key, JSON.stringify(snapshots));
    });
    process.stdout.write('PASS: historical comparison produces HTML/CSV and blocks stale exports after source data changes.\\n');


    await page.locator('#switch-demo-button').click();
    assert.equal(await page.locator('#investment-drawdown-report-preview').isHidden(), true,
        'demo mode must clear the private drawdown report preview');
    assert.equal(await page.locator('#investment-drawdown-report-download-html').isDisabled(), true,
        'demo mode must disable private drawdown report exports');
    await page.locator('#switch-private-button').click();
    assert.equal(await page.locator('#investment-drawdown-report-preview').isHidden(), true,
        'switching back to private mode must not restore a stale drawdown report');
    investmentStorage.drawdownSnapshots = capturedFinalSnapshots;
    process.stdout.write('PASS: private drawdown reports and exports are cleared when switching to demo mode.\\n');
    const [backupDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#export-button').click()
    ]);
    assert.equal(backupDownload.suggestedFilename(), 'pfo-os-full-workspace-backup.json');
    const backupPath = join(temporaryDirectory, 'pfo-os-full-workspace-backup.json');
    await backupDownload.saveAs(backupPath);
    const backup = JSON.parse(await readFile(backupPath, 'utf8'));
    assert.equal(backup.schemaVersion, 16, 'private JSON backup should use schema version 16 with exposure policy history');
    assert.equal(backup.investmentExposurePolicies.length, 1, 'private JSON backup should include exposure policy history');
    assert.deepEqual(backup.investmentDrawdownSnapshots, investmentStorage.drawdownSnapshots, 'schema-v16 backup should preserve all manually captured drawdown observations');
    assert.equal(backup.investmentDrawdownCalendars.length, 2, 'schema-v16 backup should include both explicitly authored daily-close calendars');
    assert.equal(backup.currency, 'INR', 'JSON backup should declare the workspace currency');
    assert.ok(Array.isArray(backup.records), 'JSON backup should contain a records array');
    assert.deepEqual(backup.goals, [], 'private JSON backup should include an empty goals array when no goals are saved');
    assert.equal(backup.cashFlowEntries.length, 2, 'private JSON backup should include all cash-flow transactions');
    assert.ok(backup.cashFlowEntries.some((entry) => entry.description === 'Browser test salary'), 'cash-flow backup should preserve transaction details');
    assert.deepEqual(backup.budgets, [], 'private JSON backup should include category budgets');
    assert.equal(backup.historicalSnapshots.length, 1, 'private JSON backup should include historical snapshots');
    assert.equal(backup.historicalSnapshots[0].date, '2023-12-31');
    for (const collection of ['investmentAccounts', 'investmentInstruments', 'investmentTransactions', 'investmentValuations', 'investmentCashAccounts', 'investmentCashMovements', 'investmentCashTransfers', 'investmentCashStatements', 'investmentAllocationPolicies', 'investmentConcentrationPolicies', 'investmentExposureClassifications', 'investmentExposurePolicies', 'investmentDrawdownSnapshots', 'investmentDrawdownCalendars', 'investmentStatementEvidence', 'familyMembers', 'familyInstitutions', 'familyAccounts', 'familyManualHoldings', 'familyLiabilities', 'ledgerImportTemplates', 'ledgerPendingReviewQueue', 'ledgerReconciliationHistory', 'investmentCorporateActions', 'accountLinks', 'ledgerCorrectionProposals', 'ledgerReconciliationFindings', 'investmentLedgerImportOutcomes']) {
        assert.ok(Array.isArray(backup[collection]), `schema-v16 backup should include ${collection}`);
        const expectedCount = {
            investmentAccounts: investmentStorage.accounts.length,
            investmentInstruments: investmentStorage.instruments.length,
            investmentTransactions: investmentStorage.transactions.length,
            investmentValuations: investmentStorage.valuations.length,
            investmentCashAccounts: investmentStorage.cashAccounts.length,
            investmentCashMovements: investmentStorage.cashMovements.length,
            investmentCashTransfers: investmentStorage.cashTransfers.length,
            investmentCashStatements: investmentStorage.cashStatements.length,
            investmentAllocationPolicies: 0,
            investmentConcentrationPolicies: 0,
            investmentExposureClassifications: investmentStorage.exposureClassifications.length,
            investmentExposurePolicies: investmentStorage.exposurePolicies.length,
            investmentDrawdownSnapshots: investmentStorage.drawdownSnapshots.length,
            investmentDrawdownCalendars: investmentStorage.drawdownCalendars.length,
            investmentStatementEvidence: 0,
            familyMembers: 0,
            familyInstitutions: 0,
            familyAccounts: 0,
            familyManualHoldings: 0,
            familyLiabilities: 0,
            ledgerImportTemplates: 0,
            ledgerPendingReviewQueue: 0,
            ledgerReconciliationHistory: 0,
            // Mission 9 v16 (S1): the five new collections are empty in this
            // smoke — no corporate actions, links, proposals, findings or
            // import outcomes have been created in the browser session.
            investmentCorporateActions: 0,
            accountLinks: 0,
            ledgerCorrectionProposals: 0,
            ledgerReconciliationFindings: 0,
            investmentLedgerImportOutcomes: 0
        }[collection];
        assert.equal(backup[collection].length, expectedCount, `schema-v16 backup should preserve the saved ${collection}`);
    }
    assert.deepEqual(backup.investmentCashAccounts, investmentStorage.cashAccounts);
    assert.deepEqual(backup.investmentCashMovements, investmentStorage.cashMovements);
    assert.deepEqual(backup.investmentCashTransfers, investmentStorage.cashTransfers);
    assert.deepEqual(backup.investmentCashStatements, investmentStorage.cashStatements);
    assert.equal(typeof backup.exportedAt, 'string', 'JSON backup should include an export timestamp');
    process.stdout.write('PASS: private workspace JSON backup downloads and contains a valid versioned payload.\n');
    const [investmentLedgerCollectionCsvDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('[data-investment-csv-export="investmentAccounts"]').click()
    ]);
    assert.equal(investmentLedgerCollectionCsvDownload.suggestedFilename(), 'investmentAccounts.pfo.csv');
    const investmentLedgerCollectionCsvPath = join(temporaryDirectory, 'investmentAccounts.pfo.csv');
    await investmentLedgerCollectionCsvDownload.saveAs(investmentLedgerCollectionCsvPath);

    // A malformed required cell should produce a downloadable row-level report and block the whole batch.
    const invalidInvestmentCsvRows = (await readFile(investmentLedgerCollectionCsvPath, 'utf8')).split('\r\n');
    invalidInvestmentCsvRows[2] = invalidInvestmentCsvRows[2].replace(/^"[^"]*",/u, '"",');
    const invalidInvestmentCsvPath = join(temporaryDirectory, 'investmentAccounts-invalid.pfo.csv');
    await writeFile(invalidInvestmentCsvPath, invalidInvestmentCsvRows.join('\r\n'), 'utf8');
    await page.locator('#investment-csv-files').setInputFiles(invalidInvestmentCsvPath);
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-csv-preview')?.textContent.includes('row-level error(s)'));
    assert.equal(await page.locator('#investment-csv-confirm').isDisabled(), true,
        'a row-level import error must block confirmation of the entire batch');
    const [investmentCsvErrorReportDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#investment-csv-error-report').click()
    ]);
    assert.equal(investmentCsvErrorReportDownload.suggestedFilename(), 'investment-csv-import-errors.csv');
    const investmentCsvErrorReportPath = join(temporaryDirectory, 'investment-csv-import-errors.csv');
    await investmentCsvErrorReportDownload.saveAs(investmentCsvErrorReportPath);
    const investmentCsvErrorReport = await readFile(investmentCsvErrorReportPath, 'utf8');
    assert.match(investmentCsvErrorReport, /rawRowJson/);
    assert.match(investmentCsvErrorReport, /investmentAccounts-invalid\.pfo\.csv/);
    await page.locator('#investment-csv-files').setInputFiles(investmentLedgerCollectionCsvPath);
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-csv-status')?.textContent.includes('Preview validated'));
    assert.match(await page.locator('#investment-csv-preview').innerText(), /investmentAccounts: 1 rows/);
    await page.locator('#investment-csv-confirm').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-csv-status')?.textContent.includes('Import committed'));
    assert.equal(await page.locator('#investment-account-count').innerText(), '1',
        'PFO-native CSV replace import should round-trip the existing account without duplication');

    // Reload the private workspace and compare a fresh export byte-for-byte with the imported source.
    await page.reload({ waitUntil: 'load' });
    if (await page.locator('#switch-private-button').isVisible()) await page.locator('#switch-private-button').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-account-count')?.textContent === '1');
    const [investmentLedgerReloadCsvDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('[data-investment-csv-export="investmentAccounts"]').click()
    ]);
    const investmentLedgerReloadCsvPath = join(temporaryDirectory, 'investmentAccounts-after-reload.pfo.csv');
    await investmentLedgerReloadCsvDownload.saveAs(investmentLedgerReloadCsvPath);
    assert.equal(await readFile(investmentLedgerReloadCsvPath, 'utf8'), await readFile(investmentLedgerCollectionCsvPath, 'utf8'),
        'CSV import must survive reload and re-export to byte-identical PFO-native CSV');

    // Re-import the exported file and verify the canonical data remains unchanged.
    await page.locator('#investment-csv-files').setInputFiles(investmentLedgerReloadCsvPath);
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-csv-status')?.textContent.includes('Preview validated'));
    await page.locator('#investment-csv-confirm').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-csv-status')?.textContent.includes('Import committed'));
    const reimportedInvestmentAccount = await page.evaluate(() =>
        JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-accounts.v1') || '[]'));
    assert.equal(reimportedInvestmentAccount.length, 1);
    assert.equal(typeof reimportedInvestmentAccount[0].id, 'string');
    assert.ok(reimportedInvestmentAccount[0].id.length > 0,
        'export/re-import must preserve a non-empty stable account ID');
    const [investmentLedgerReimportCsvDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('[data-investment-csv-export="investmentAccounts"]').click()
    ]);
    const investmentLedgerReimportCsvPath = join(temporaryDirectory, 'investmentAccounts-after-reimport.pfo.csv');
    await investmentLedgerReimportCsvDownload.saveAs(investmentLedgerReimportCsvPath);
    assert.equal(await readFile(investmentLedgerReimportCsvPath, 'utf8'), await readFile(investmentLedgerReloadCsvPath, 'utf8'),
        'a second export after re-import must remain byte-identical');
    process.stdout.write('PASS: CSV import survives reload and export/re-import preserves byte-identical CSV and stable IDs.\\n');

    await page.locator('input[name="investment-csv-mode"][value="append"]').check();
    await page.waitForFunction(() => /unique/i.test(globalThis.document.querySelector('#investment-csv-status')?.textContent ?? ''));
    assert.equal(await page.locator('#investment-account-count').innerText(), '1',
        'duplicate-ID append preview must reject without mutating the saved investment ledger');
    await page.locator('input[name="investment-csv-mode"][value="replace"]').check();
    process.stdout.write('PASS: investment CSV export, preview, confirmed round-trip and duplicate-append rejection.\\n');

    const [investmentInstrumentCsvDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('[data-investment-csv-export="investmentInstruments"]').click()
    ]);
    const investmentInstrumentCsvPath = join(temporaryDirectory, 'investmentInstruments.pfo.csv');
    await investmentInstrumentCsvDownload.saveAs(investmentInstrumentCsvPath);
    const csvStorageBeforeFailedCommit = await page.evaluate(() => Object.fromEntries([
        'pfo-os.investment-accounts.v1', 'pfo-os.investment-instruments.v1',
        'pfo-os.investment-transactions.v1', 'pfo-os.investment-valuations.v1',
        'pfo-os.investment-cash-accounts.v1', 'pfo-os.investment-cash-movements.v1',
        'pfo-os.investment-cash-transfers.v1', 'pfo-os.investment-cash-statements.v1', 'pfo-os.investment-exposure-classifications.v1',
        'pfo-os.investment-exposure-classifications.v1'
    ].map((key) => [key, globalThis.localStorage.getItem(key)])));
    await page.evaluate(() => {
        const originalSetItem = globalThis.Storage.prototype.setItem;
        globalThis.__pfoCsvOriginalSetItem = originalSetItem;
        let failOnce = true;
        globalThis.Storage.prototype.setItem = function (key, value) {
            if (failOnce && key === 'pfo-os.investment-instruments.v1') {
                failOnce = false;
                throw new globalThis.DOMException('Simulated CSV storage quota failure', 'QuotaExceededError');
            }
            return originalSetItem.call(this, key, value);
        };
    });
    await page.locator('#investment-csv-files').setInputFiles([investmentLedgerCollectionCsvPath, investmentInstrumentCsvPath]);
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-csv-status')?.textContent.includes('Preview validated'));
    await page.locator('#investment-csv-confirm').click();
    await page.waitForFunction(() => /quota failure/i.test(globalThis.document.querySelector('#investment-csv-status')?.textContent ?? ''));
    const csvStorageAfterFailedCommit = await page.evaluate(() => {
        globalThis.Storage.prototype.setItem = globalThis.__pfoCsvOriginalSetItem;
        delete globalThis.__pfoCsvOriginalSetItem;
        return Object.fromEntries([
            'pfo-os.investment-accounts.v1', 'pfo-os.investment-instruments.v1',
            'pfo-os.investment-transactions.v1', 'pfo-os.investment-valuations.v1',
            'pfo-os.investment-cash-accounts.v1', 'pfo-os.investment-cash-movements.v1',
            'pfo-os.investment-cash-transfers.v1', 'pfo-os.investment-cash-statements.v1', 'pfo-os.investment-exposure-classifications.v1'
        ].map((key) => [key, globalThis.localStorage.getItem(key)]));
    });
    assert.deepEqual(csvStorageAfterFailedCommit, csvStorageBeforeFailedCommit,
        'a failed multi-collection CSV commit must restore every prior browser-storage value byte-for-byte');
    assert.equal(await page.locator('#investment-account-count').innerText(), '1',
        'failed CSV persistence must not change the visible investment ledger');
    assert.equal(await page.locator('#investment-instrument-count').innerText(), '1',
        'failed CSV persistence must not change the visible instrument ledger');
    process.stdout.write('PASS: failed multi-collection CSV persistence rolls every browser-storage key back byte-for-byte.\\n');

    await page.locator('#investment-csv-files').setInputFiles({
        name: 'oversized-investment.csv',
        mimeType: 'text/csv',
        buffer: Buffer.alloc(10 * 1024 * 1024 + 1, 0x41)
    });
    await page.waitForFunction(() => /10 MiB investment CSV limit/i.test(
        globalThis.document.querySelector('#investment-csv-status')?.textContent ?? ''
    ));
    assert.equal(await page.locator('#investment-csv-files').evaluate((input) => input.files.length), 0,
        'oversized investment CSV selection must be reset after rejection');
    const csvStorageAfterOversizedImport = await page.evaluate(() => Object.fromEntries([
        'pfo-os.investment-accounts.v1', 'pfo-os.investment-instruments.v1',
        'pfo-os.investment-transactions.v1', 'pfo-os.investment-valuations.v1',
        'pfo-os.investment-cash-accounts.v1', 'pfo-os.investment-cash-movements.v1',
        'pfo-os.investment-cash-transfers.v1', 'pfo-os.investment-cash-statements.v1', 'pfo-os.investment-exposure-classifications.v1'
    ].map((key) => [key, globalThis.localStorage.getItem(key)])));
    assert.deepEqual(csvStorageAfterOversizedImport, csvStorageBeforeFailedCommit,
        'oversized CSV rejection must preserve every investment/cash browser-storage value');
    process.stdout.write('PASS: oversized investment CSV is rejected before reading and preserves all saved collections.\\n');


    const investmentRestoreDialogPromise = page.waitForEvent('dialog');
    await page.locator('#import-file').setInputFiles({
        name: 'investment-ledger-v12-roundtrip.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(backup))
    });
    const investmentRestoreDialog = await investmentRestoreDialogPromise;
    assert.match(investmentRestoreDialog.message(), /Backup import preview/);
    assert.match(investmentRestoreDialog.message(), /Investment accounts: 1/);
    await investmentRestoreDialog.accept();
    await page.waitForFunction(() =>
        globalThis.document.querySelector('#toast')?.textContent.includes('Restored full workspace')
    );
    const restoredInvestmentStorage = await page.evaluate(() => ({
        accounts: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-accounts.v1') || '[]'),
        instruments: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-instruments.v1') || '[]'),
        transactions: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-transactions.v1') || '[]'),
        valuations: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-valuations.v1') || '[]'),
        cashAccounts: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-cash-accounts.v1') || '[]'),
        cashMovements: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-cash-movements.v1') || '[]'),
        cashTransfers: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-cash-transfers.v1') || '[]'),
        cashStatements: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-cash-statements.v1') || '[]'),
        exposureClassifications: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-exposure-classifications.v1') || '[]'),
        exposurePolicies: JSON.parse(globalThis.localStorage.getItem('pfo-os.' + 'investment-exposure-policies.v1') || '[]'),
        drawdownSnapshots: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-drawdown-snapshots.v1') || '[]'),
        drawdownCalendars: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-drawdown-calendars.v1') || '[]')
    }));
    assert.deepEqual(restoredInvestmentStorage, investmentStorage,
        'schema-v12 JSON restore must round-trip investment and exposure collections without changing IDs or values');
    process.stdout.write('PASS: schema-v12 JSON backup restore round-trips accounts, instruments, transactions, valuations and exposure classifications.\n');

    const legacyV3Backup = {
        schemaVersion: 3, currency: 'INR', exportedAt: new Date().toISOString(),
        records: [{ name: 'Legacy full backup asset', category: 'Investments', type: 'asset', value: 321000 }],
        goals: [], cashFlowEntries: [], budgets: []
    };
    const legacyV3Confirmation = new Promise((resolve) => {
        page.once('dialog', async (dialog) => {
            const message = dialog.message();
            await dialog.accept();
            resolve(message);
        });
    });
    await page.locator('#import-file').setInputFiles({
        name: 'legacy-v3-backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(legacyV3Backup))
    });
    assert.match(await legacyV3Confirmation, /existing history is preserved/i);
    await page.waitForFunction(() => globalThis.document.querySelector('#records-body')?.innerText.includes('Legacy full backup asset'));
    assert.equal(await page.evaluate(() => JSON.parse(globalThis.globalThis.localStorage.getItem('pfo-os.historical-snapshots.v1') || '[]').length), 1,
        'restoring a schema v3 backup should preserve historical snapshots');
    process.stdout.write('PASS: schema v3 full-workspace restore preserves history omitted by the legacy format.\n');

    const validBackup = {
        schemaVersion: 1,
        currency: 'INR',
        exportedAt: new Date().toISOString(),
        records: [{ name: 'Imported browser asset', category: 'Investments', type: 'asset', value: 123456 }]
    };
    const importPreviewDialogPromise = page.waitForEvent('dialog');
    await page.locator('#import-file').setInputFiles({
        name: 'valid-backup.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(validBackup))
    });
    const importPreviewDialog = await importPreviewDialogPromise;
    assert.equal(importPreviewDialog.type(), 'confirm');
    assert.match(importPreviewDialog.message(), /Backup import preview/);
    assert.match(importPreviewDialog.message(), /\nFinancial records: 1/);
    assert.doesNotMatch(importPreviewDialog.message(), /\\\\nFinancial records: 1/);
    assert.match(importPreviewDialog.message(), /Financial records: 1/);
    assert.match(importPreviewDialog.message(), /Assets:/);
    assert.match(importPreviewDialog.message(), /Net worth:/);
    assert.match(importPreviewDialog.message(), /Saved goals: not included/);
    assert.match(importPreviewDialog.message(), /cash flow and budgets: not included/i);
    await importPreviewDialog.accept();
    await page.waitForFunction(() =>
        globalThis.document.querySelector('#records-body')?.innerText.includes('Imported browser asset')
    );
    assert.match(await page.locator('#net-worth').innerText(), /1,23,456/,
        'imported financial records should update the dashboard totals');
    assert.equal(await page.locator('#ratio-assets-to-liabilities').innerText(), '—',
        'zero liabilities should produce an unavailable assets-to-liabilities ratio rather than infinity');
    process.stdout.write('PASS: importing a valid backup updates the private workspace and totals.\n');

    await page.locator('#import-file').setInputFiles({
        name: 'invalid-backup.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify({ schemaVersion: 999, currency: 'INR', records: [] }))
    });
    await page.waitForFunction(() =>
        globalThis.document.querySelector('#toast')?.textContent.includes('Unsupported backup format.')
    );
    assert.ok((await page.locator('#records-body').innerText()).includes('Imported browser asset'),
        'a rejected backup must not overwrite the previously imported records');
    assert.match(await page.locator('#net-worth').innerText(), /1,23,456/,
        'a rejected backup must preserve the prior financial totals');
    process.stdout.write('PASS: invalid backup rejection preserves the current records and totals.\n');

    const workspaceBeforeMalformedBackup = await page.evaluate(() => ({
        records: globalThis.localStorage.getItem('pfo-os.dashboard.private.v1'),
        goals: globalThis.localStorage.getItem('pfo-os.dashboard.goals.v1'),
        cashFlow: globalThis.localStorage.getItem('pfo-os.cash-flow.v1'),
        budgets: globalThis.localStorage.getItem('pfo-os.cash-flow-budgets.v1'),
        history: globalThis.localStorage.getItem('pfo-os.historical-snapshots.v1')
    }));
    await page.locator('#import-file').setInputFiles({
        name: 'truncated-backup.json', mimeType: 'application/json', buffer: Buffer.from('{"schemaVersion":4,"currency":"INR","records":[')
    });
    await page.waitForFunction(() => globalThis.document.querySelector('#toast')?.textContent.includes('Unexpected end of JSON input'));
    assert.deepEqual(await page.evaluate(() => ({
        records: globalThis.localStorage.getItem('pfo-os.dashboard.private.v1'),
        goals: globalThis.localStorage.getItem('pfo-os.dashboard.goals.v1'),
        cashFlow: globalThis.localStorage.getItem('pfo-os.cash-flow.v1'),
        budgets: globalThis.localStorage.getItem('pfo-os.cash-flow-budgets.v1'),
        history: globalThis.localStorage.getItem('pfo-os.historical-snapshots.v1')
    })), workspaceBeforeMalformedBackup, 'truncated JSON must preserve all five browser workspace collections');

    await page.locator('#import-file').setInputFiles({
        name: 'oversized-backup.json', mimeType: 'application/json',
        buffer: Buffer.alloc(32 * 1024 * 1024 + 1, 0x20)
    });
    await page.waitForFunction(() => globalThis.document.querySelector('#toast')?.textContent.includes('exceeds the 32 MiB limit'));
    assert.deepEqual(await page.evaluate(() => ({
        records: globalThis.localStorage.getItem('pfo-os.dashboard.private.v1'),
        goals: globalThis.localStorage.getItem('pfo-os.dashboard.goals.v1'),
        cashFlow: globalThis.localStorage.getItem('pfo-os.cash-flow.v1'),
        budgets: globalThis.localStorage.getItem('pfo-os.cash-flow-budgets.v1'),
        history: globalThis.localStorage.getItem('pfo-os.historical-snapshots.v1')
    })), workspaceBeforeMalformedBackup, 'oversized JSON must be rejected before changing any browser workspace collection');
    assert.match(await page.locator('#net-worth').innerText(), /1,23,456/,
        'malformed and oversized backup rejection must preserve visible financial totals');
    process.stdout.write('PASS: truncated and oversized full-workspace backups are rejected without changing any browser collection.\\n');

    const replacementBackup = {
        schemaVersion: 1,
        currency: 'INR',
        exportedAt: new Date().toISOString(),
        records: [{ name: 'Replacement browser asset', category: 'Investments', type: 'asset', value: 654321 }]
    };
    const dismissedConfirmation = new Promise((resolve) => {
        page.once('dialog', async (dialog) => {
            const message = dialog.message();
            await dialog.dismiss();
            resolve(message);
        });
    });
    await page.locator('#import-file').setInputFiles({
        name: 'replacement-cancelled.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(replacementBackup))
    });
    assert.match(await dismissedConfirmation, /Importing replaces financial records/i);
    await page.waitForFunction(() =>
        globalThis.document.querySelector('#toast')?.textContent.includes('Import cancelled.')
    );
    assert.ok((await page.locator('#records-body').innerText()).includes('Imported browser asset'),
        'cancelling replacement must preserve existing records');
    assert.ok(!(await page.locator('#records-body').innerText()).includes('Replacement browser asset'),
        'cancelling replacement must not import the replacement records');
    process.stdout.write('PASS: cancelling backup replacement preserves existing records.\n');

    const acceptedConfirmation = new Promise((resolve) => {
        page.once('dialog', async (dialog) => {
            const message = dialog.message();
            await dialog.accept();
            resolve(message);
        });
    });
    await page.locator('#import-file').setInputFiles({
        name: 'replacement-confirmed.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(replacementBackup))
    });
    assert.match(await acceptedConfirmation, /Importing replaces financial records/i);
    await page.waitForFunction(() =>
        globalThis.document.querySelector('#records-body')?.innerText.includes('Replacement browser asset')
    );
    const replacedRecords = await page.locator('#records-body').innerText();
    assert.ok(!replacedRecords.includes('Imported browser asset'),
        'confirmed replacement should replace rather than append existing records');
    assert.match(await page.locator('#net-worth').innerText(), /6,54,321/,
        'confirmed replacement should recalculate totals from the new backup');
    process.stdout.write('PASS: confirming backup replacement imports the new records and recalculates totals.\n');

    // Saved financial goals are private, persist across reloads, and support update/delete.
    await page.locator('#goal-name').fill('Browser test emergency fund');
    await page.locator('#goal-target').fill('500000');
    await page.locator('#goal-current').fill('125000');
    await page.locator('#goal-date').fill('2027-12-31');
    await page.locator('#goal-save-button').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#saved-goals-list')?.innerText.includes('Browser test emergency fund'));
    assert.match(await page.locator('#saved-goals-count').innerText(), /1 goal/);
    assert.match(await page.locator('#saved-goals-list').innerText(), /3,75,000/);
    assert.match(await page.locator('#saved-goals-list').innerText(), /₹[\d,]+ per month/,
        'saved goal should display a calculated monthly savings pace');
    assert.equal(await page.locator('#saved-goals-export-csv').isDisabled(), false,
        'saved-goal CSV export should be enabled in the private workspace when a goal exists');
    const [goalProgressCsvDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#saved-goals-export-csv').click()
    ]);
    assert.equal(goalProgressCsvDownload.suggestedFilename(), 'pfo-saved-goal-progress.csv');
    const goalProgressCsvPath = join(temporaryDirectory, 'pfo-saved-goal-progress.csv');
    await goalProgressCsvDownload.saveAs(goalProgressCsvPath);
    const goalProgressCsv = await readFile(goalProgressCsvPath, 'utf8');
    assert.ok(goalProgressCsv.includes('Browser test emergency fund'), 'goal CSV should include the saved goal name');
    assert.ok(goalProgressCsv.includes('500000,125000,375000,25'), 'goal CSV should include target, current, remaining, and progress');
    assert.ok(goalProgressCsv.includes('2027-12-31'), 'goal CSV should include the target date');
    process.stdout.write('PASS: saved goal progress can be exported as a local CSV.\n');
    process.stdout.write('PASS: a financial goal can be saved with calculated progress and monthly pace in the private workspace.\n');

    const csvImportConfirmation = new Promise((resolve) => {
        page.once('dialog', async (dialog) => {
            const message = dialog.message();
            await dialog.accept();
            resolve(message);
        });
    });
    await page.locator('#import-csv-file').setInputFiles(fullCsvPath);
    assert.match(await csvImportConfirmation, /replace all financial records in your private workspace/i);
    await page.waitForFunction(() =>
        globalThis.document.querySelector('#records-body')?.innerText.includes('Savings account')
    );
    await page.locator('#view-all-button').click();
    assert.ok((await page.locator('#records-body').innerText()).includes('Home loan'),
        'view all should reveal the sixth imported record');
    assert.match(await page.locator('#net-worth').innerText(), /63,30,000/,
        'CSV import should recalculate totals from all imported rows');
    assert.ok((await page.locator('#saved-goals-list').innerText()).includes('Browser test emergency fund'),
        'CSV import must preserve saved goals');
    process.stdout.write('PASS: CSV import replaces financial records, recalculates totals, and preserves saved goals.\n');

    await page.locator('#import-csv-file').setInputFiles({
        name: 'invalid-records.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from('Name,Value\nCash,1')
    });
    await page.waitForFunction(() =>
        globalThis.document.querySelector('#toast')?.textContent.includes('Unsupported CSV format')
    );
    assert.ok((await page.locator('#records-body').innerText()).includes('Savings account'),
        'invalid CSV must not overwrite imported records');
    assert.ok((await page.locator('#saved-goals-list').innerText()).includes('Browser test emergency fund'),
        'invalid CSV must not alter saved goals');
    process.stdout.write('PASS: malformed CSV is rejected without changing records or saved goals.\n');

    
    await page.locator('#import-csv-file').setInputFiles({
        name: 'partially-invalid-records.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(
            'Name,Category,Type,Value,Currency\r\n'
            + '"Would be first","Investments","asset",100,"INR"\r\n'
            + '"Invalid second","Investments","asset",-1,"INR"\r\n'
        )
    });
    await page.waitForFunction(() =>
        globalThis.document.querySelector('#toast')?.textContent.includes('invalid financial record')
    );
    assert.ok((await page.locator('#records-body').innerText()).includes('Savings account'),
        'a CSV with a valid first row and invalid later row must not partially replace saved records');
    assert.ok(!(await page.locator('#records-body').innerText()).includes('Would be first'),
        'CSV validation must complete before any imported record is persisted');
    process.stdout.write('PASS: a later invalid CSV row rejects the entire import without partial persistence.\n');

    await page.locator('#import-csv-file').setInputFiles({
        name: 'empty-records.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from('Name,Category,Type,Value,Currency\r\n')
    });
    await page.waitForFunction(() =>
        globalThis.document.querySelector('#toast')?.textContent.includes('CSV contains no financial records')
    );
    assert.ok((await page.locator('#records-body').innerText()).includes('Savings account'),
        'header-only CSV must not erase previously imported financial records');
    assert.ok((await page.locator('#saved-goals-list').innerText()).includes('Browser test emergency fund'),
        'header-only CSV must preserve saved goals');
    assert.match(await page.locator('#net-worth').innerText(), /63,30,000/,
        'header-only CSV must leave financial totals unchanged');
    process.stdout.write('PASS: header-only CSV is rejected without prompting to replace or changing saved records.\n');

    const [goalBackupDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#export-button').click()
    ]);
    const goalBackupPath = join(temporaryDirectory, 'goal-aware-backup.json');
    await goalBackupDownload.saveAs(goalBackupPath);
    const goalBackup = JSON.parse(await readFile(goalBackupPath, 'utf8'));
    assert.equal(goalBackup.schemaVersion, 16, 'private backup should use schema v16 and include saved goals, history, and exposure policy collections');
    assert.equal(goalBackup.investmentExposurePolicies.length, 1, 'full backup should preserve exposure policy history');
    assert.deepEqual(goalBackup.investmentDrawdownSnapshots, investmentStorage.drawdownSnapshots, 'goal backup should preserve all captured drawdown observations');
    assert.equal(goalBackup.investmentDrawdownCalendars.length, 2, 'goal backup should preserve both explicit drawdown calendars');
    assert.equal(goalBackup.goals.length, 1, 'backup should include the saved goal collection');
    assert.equal(goalBackup.goals[0].name, 'Browser test emergency fund');
    assert.equal(goalBackup.goals[0].currentAmount, 125000);
    assert.ok(Array.isArray(goalBackup.cashFlowEntries), 'backup should include validated cash-flow transactions');
    assert.ok(Array.isArray(goalBackup.budgets), 'backup should include validated category budgets');
    assert.equal(goalBackup.historicalSnapshots.length, 1, 'goal backup should also preserve historical snapshots');
    process.stdout.write('PASS: private schema-v16 backup includes records, goals, cash flow, budgets, history, and complete investment exposure policy history.\\n');

    const restoreFailureCases = [
        { key: 'pfo-os.dashboard.private.v1', message: 'Could not save financial records.' },
        { key: 'pfo-os.dashboard.goals.v1', message: 'Could not save financial goals.' },
        { key: 'pfo-os.cash-flow.v1', message: 'Could not save cash-flow transactions.' },
        { key: 'pfo-os.cash-flow-budgets.v1', message: 'Could not save category budgets.' },
        { key: 'pfo-os.historical-snapshots.v1', message: 'Could not save historical snapshots.' },
        { key: 'pfo-os.investment-exposure-classifications.v1', message: 'Could not save investment exposure classifications to browser storage.' },
        { key: 'pfo-os.' + 'investment-exposure-policies.v1', message: 'Could not save investment exposure policies to browser storage.' },
        { key: 'pfo-os.investment-drawdown-snapshots.v1', message: 'Could not save investment drawdown snapshots to browser storage.' },
        { key: 'pfo-os.investment-cash-accounts.v1', message: 'Could not save investmentCashAccounts to browser storage.' },
        { key: 'pfo-os.investment-cash-movements.v1', message: 'Could not save investmentCashMovements to browser storage.' },
        { key: 'pfo-os.investment-cash-transfers.v1', message: 'Could not save investmentCashTransfers to browser storage.' },
        { key: 'pfo-os.investment-cash-statements.v1', message: 'Could not save investmentCashStatements to browser storage.' }
    ];
    const readWorkspaceStorage = () => page.evaluate(() => ({
        records: globalThis.globalThis.localStorage.getItem('pfo-os.dashboard.private.v1'),
        goals: globalThis.globalThis.localStorage.getItem('pfo-os.dashboard.goals.v1'),
        cashFlow: globalThis.globalThis.localStorage.getItem('pfo-os.cash-flow.v1'),
        budgets: globalThis.globalThis.localStorage.getItem('pfo-os.cash-flow-budgets.v1'),
        history: globalThis.globalThis.localStorage.getItem('pfo-os.historical-snapshots.v1'),
        exposureClassifications: globalThis.localStorage.getItem('pfo-os.investment-exposure-classifications.v1'),
        cashAccounts: globalThis.localStorage.getItem('pfo-os.investment-cash-accounts.v1'),
        cashMovements: globalThis.localStorage.getItem('pfo-os.investment-cash-movements.v1'),
        cashTransfers: globalThis.localStorage.getItem('pfo-os.investment-cash-transfers.v1'),
        cashStatements: globalThis.localStorage.getItem('pfo-os.investment-cash-statements.v1')
    }));
    const storageCollectionNames = {
        'pfo-os.dashboard.private.v1': 'records',
        'pfo-os.dashboard.goals.v1': 'goals',
        'pfo-os.cash-flow.v1': 'cashFlow',
        'pfo-os.cash-flow-budgets.v1': 'budgets',
        'pfo-os.historical-snapshots.v1': 'history',
        'pfo-os.investment-exposure-classifications.v1': 'exposureClassifications',
        ['pfo-os.' + 'investment-exposure-policies.v1']: 'exposurePolicies',
        'pfo-os.investment-drawdown-snapshots.v1': 'drawdownSnapshots',
        'pfo-os.investment-cash-accounts.v1': 'cashAccounts',
        'pfo-os.investment-cash-movements.v1': 'cashMovements',
        'pfo-os.investment-cash-transfers.v1': 'cashTransfers',
        'pfo-os.investment-cash-statements.v1': 'cashStatements'
    };
    for (const failureCase of restoreFailureCases) {
        const priorWorkspace = await readWorkspaceStorage();
        await page.evaluate((targetKey) => {
            const originalSetItem = globalThis.Storage.prototype.setItem;
            globalThis.__pfoOriginalSetItem = originalSetItem;
            let failTargetWriteOnce = true;
            globalThis.Storage.prototype.setItem = function (key, value) {
                if (failTargetWriteOnce && key === targetKey) {
                    failTargetWriteOnce = false;
                    throw new globalThis.DOMException('Simulated storage quota failure for ' + targetKey, 'QuotaExceededError');
                }
                return originalSetItem.call(this, key, value);
            };
        }, failureCase.key);
        const failedRestoreConfirmation = new Promise((resolve) => {
            page.once('dialog', async (dialog) => {
                const message = dialog.message();
                await dialog.accept();
                resolve(message);
            });
        });
        await page.locator('#import-file').setInputFiles({
            name: 'restore-write-failure.json',
            mimeType: 'application/json',
            buffer: await readFile(goalBackupPath)
        });
        const confirmationMessage = await failedRestoreConfirmation;
        assert.match(confirmationMessage, /Backup import preview/);
        await page.waitForFunction((expectedMessage) =>
            globalThis.document.querySelector('#toast')?.textContent.includes(expectedMessage),
        failureCase.message, { timeout: 5000 });
        const afterFailedRestore = await readWorkspaceStorage();
        assert.deepEqual(afterFailedRestore, priorWorkspace,
            'a failed write to ' + failureCase.key + ' must roll back every workspace collection');
        assert.equal(afterFailedRestore[storageCollectionNames[failureCase.key]], priorWorkspace[storageCollectionNames[failureCase.key]],
            'the failing collection must retain its original serialized value');
        await page.evaluate(() => {
            globalThis.Storage.prototype.setItem = globalThis.__pfoOriginalSetItem || globalThis.Storage.prototype.setItem;
            delete globalThis.__pfoOriginalSetItem;
        });
    }
    process.stdout.write('PASS: failed writes to records, goals, cash flow, budgets, history, and exposure classifications each roll back the entire workspace.\\n');

    await page.reload({ waitUntil: 'load' });
    await page.locator('#switch-private-button').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#saved-goals-list')?.innerText.includes('Browser test emergency fund'));
    assert.equal(await page.locator('#investment-account-count').innerText(), '1',
        'investment account should persist across page reloads');
    assert.equal(await page.locator('#investment-instrument-count').innerText(), '1',
        'investment instrument should persist across page reloads');
    assert.equal(await page.locator('#investment-transaction-count').innerText(), '2',
        'both original and historically linked investment transactions should persist across page reloads');
    assert.equal(await page.locator('#investment-valuation-count').innerText(), '1',
        'manual valuation should persist across page reloads');
    assert.equal(await page.locator('#historical-snapshot-rows tr').count(), 1,
        'historical snapshot should persist across page reloads');
    assert.ok((await page.locator('#historical-snapshot-rows').innerText()).includes('31 Dec 2023'),
        'reloaded history should retain the explicitly captured valuation date');
    assert.match(await page.locator('#saved-goals-list').innerText(), /1,25,000 saved/,
        'saved goal progress should persist across reloads');
    await page.locator('[data-goal-edit]').click();
    assert.equal(await page.locator('#goal-save-button').innerText(), 'Update saved goal');
    await page.locator('#goal-current').fill('250000');
    await page.locator('#goal-save-button').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#saved-goals-list')?.innerText.includes('2,50,000 saved'));
    process.stdout.write('PASS: saved goal can be edited and progress updates persist.\n');

    const cancelledDeleteConfirmation = new Promise((resolve) => {
        page.once('dialog', async (dialog) => {
            const message = dialog.message();
            await dialog.dismiss();
            resolve(message);
        });
    });
    await page.locator('[data-goal-delete]').click();
    assert.match(await cancelledDeleteConfirmation, /Delete saved goal "Browser test emergency fund"/);
    await page.waitForFunction(() =>
        globalThis.document.querySelector('#saved-goals-list')?.innerText.includes('Browser test emergency fund')
    );
    assert.match(await page.locator('#saved-goals-count').innerText(), /1 goal/,
        'cancelling deletion should leave the saved goal in the list');
    assert.match(await page.locator('#saved-goals-list').innerText(), /2,50,000 saved/,
        'cancelling deletion should preserve the saved goal progress');
    await page.reload({ waitUntil: 'load' });
    await page.locator('#switch-private-button').click();
    await page.waitForFunction(() =>
        globalThis.document.querySelector('#saved-goals-list')?.innerText.includes('Browser test emergency fund')
    );
    assert.match(await page.locator('#saved-goals-list').innerText(), /2,50,000 saved/,
        'a cancelled deletion must preserve the persisted goal across reload');
    process.stdout.write('PASS: cancelling saved-goal deletion preserves the goal and persisted progress.\n');

    const deleteGoalConfirmation = new Promise((resolve) => {
        page.once('dialog', async (dialog) => {
            const message = dialog.message();
            await dialog.accept();
            resolve(message);
        });
    });
    await page.locator('[data-goal-delete]').click();
    assert.match(await deleteGoalConfirmation, /Delete saved goal "Browser test emergency fund"/);
    await page.waitForFunction(() => globalThis.document.querySelector('#saved-goals-empty')?.hidden === false);
    assert.match(await page.locator('#saved-goals-count').innerText(), /0 goals/);
    process.stdout.write('PASS: saved goal can be deleted after confirmation.\n');

    const restoreGoalConfirmation = new Promise((resolve) => {
        page.once('dialog', async (dialog) => {
            const message = dialog.message();
            await dialog.accept();
            resolve(message);
        });
    });
    await page.locator('#import-file').setInputFiles({
        name: 'goal-aware-backup.json',
        mimeType: 'application/json',
        buffer: await readFile(goalBackupPath)
    });
    assert.match(await restoreGoalConfirmation, /Importing replaces records, goals, cash-flow transactions, budgets, historical snapshots, and all investment-ledger collections in this browser/i);
    await page.waitForFunction(() =>
        globalThis.document.querySelector('#saved-goals-list')?.innerText.includes('Browser test emergency fund')
    );
    assert.match(await page.locator('#saved-goals-list').innerText(), /1,25,000 saved/,
        'restoring a backup should recover saved-goal progress');
    process.stdout.write('PASS: importing a goal-aware backup restores saved goals and progress.\n');

    const finalDeleteConfirmation = new Promise((resolve) => {
        page.once('dialog', async (dialog) => {
            await dialog.accept();
            resolve();
        });
    });
    await page.locator('[data-goal-delete]').click();
    await finalDeleteConfirmation;
    await page.waitForFunction(() => globalThis.document.querySelector('#saved-goals-empty')?.hidden === false);

    await page.reload({ waitUntil: 'load' });
    await page.locator('#switch-private-button').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#saved-goals-count')?.textContent === '0 goals');

    const customCategoryConfirmation = new Promise((resolve) => {
        page.once('dialog', async (dialog) => {
            const message = dialog.message();
            await dialog.accept();
            resolve(message);
        });
    });
    await page.locator('#import-csv-file').setInputFiles({
        name: 'custom-category.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from('Name,Category,Type,Value,Currency\r\n"Private equity holding","Private equity","asset",1000,"INR"\r\n')
    });
    assert.match(await customCategoryConfirmation, /replace all financial records in your private workspace/i);
    await page.waitForFunction(() => globalThis.document.querySelector('#records-body')?.innerText.includes('Private equity holding'));
    await page.locator('[data-edit]').first().click();
    assert.equal(await page.locator('#record-category').inputValue(), 'Private equity',
        'editing an imported record must preserve its non-standard category');
    await page.locator('#record-name').fill('Private equity holding updated');
    await page.locator('#record-form button[type="submit"]').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#records-body')?.innerText.includes('Private equity holding updated'));
    assert.ok((await page.locator('#records-body').innerText()).includes('Private equity'),
        'saving an edited imported record must not silently replace its category');
    process.stdout.write('PASS: editing an imported record preserves its custom category.\n');

    let reachedFireInput = false;
    // Cap has headroom for sidebar growth: each new nav item is one
    // more tab stop before the FIRE input (55 nav items at Mission 11 L).
    for (let index = 0; index < 140; index += 1) {
        await page.keyboard.press('Tab');
        if (await page.evaluate(() => globalThis.document.activeElement?.id === 'fire-current-portfolio')) {
            reachedFireInput = true;
            break;
        }
    }
    assert.equal(reachedFireInput, true, 'keyboard tab order should reach the first FIRE planner input');
    await page.setViewportSize({ width: 320, height: 800 });
    const viewport = await page.evaluate(() => ({
        width: globalThis.window.innerWidth,
        documentWidth: globalThis.document.documentElement.scrollWidth,
        offenders: [...globalThis.document.querySelectorAll('body *')]
            .map((element) => ({ tag: element.tagName, id: element.id, className: String(element.className).slice(0, 80),
                left: Math.round(element.getBoundingClientRect().left), right: Math.round(element.getBoundingClientRect().right) }))
            .filter((element) => element.right > globalThis.window.innerWidth + 1 || element.left < -1)
            .slice(0, 12)
    }));
    assert.ok(viewport.documentWidth <= viewport.width,
        `narrow viewport should not cause page-level horizontal overflow (viewport ${viewport.width}, document ${viewport.documentWidth}, offenders ${JSON.stringify(viewport.offenders)})`);
    process.stdout.write('PASS: keyboard tab order reaches FIRE controls and 320px layout has no page-level horizontal overflow.\n');

    // Fields were cleared by the reloads above; assert blank before
    // filling explicitly (asserting after a fill would prove nothing).
    await assertBlankFields(page, FIRE_PLANNER_ASSUMPTION_FIELDS, 'FIRE planner before zero-year boundary');
    await assertBlankFields(page, FIRE_COMPARE_ASSUMPTION_FIELDS, 'FIRE compare scenarios before zero-year boundary');
    await page.getByLabel('Current investable portfolio (₹)').fill('10000000');
    await page.locator('#fire-annual-contribution').fill('500000');
    await page.getByLabel('Years until retirement').fill('0');
    await page.locator('#fire-return').fill('7');
    await page.locator('#fire-inflation').fill('3');
    await page.getByLabel("Annual spending in today's money (₹)").fill('600000');
    await page.locator('#fire-withdrawal').fill('4');
    await page.getByRole('button', { name: 'Calculate readiness' }).focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#fire-results').isVisible(), true,
        'zero years until retirement should be a valid boundary scenario');
    assert.equal((await page.locator('#fire-projected-portfolio').innerText()).replaceAll('₹', '').replaceAll(',', '').trim(), '10000000',
        'with zero years, projected portfolio should equal the current portfolio regardless of annual contribution');
    assert.equal((await page.locator('#fire-target-corpus').innerText()).replaceAll('₹', '').replaceAll(',', '').trim(), '15000000',
        'with zero years, target corpus should use current annual spending without future inflation');
    process.stdout.write('PASS: zero-year FIRE boundary preserves current portfolio and applies no future inflation.\n');

    await page.locator('#fire-reset-button').click();
    assert.equal(await page.locator('#fire-current-portfolio').inputValue(), '0',
        'reset should restore the current portfolio default');
    assert.equal(await page.locator('#fire-annual-contribution').inputValue(), '0',
        'reset should restore the annual contribution default');
    assert.equal(await page.locator('#fire-years').inputValue(), '10',
        'reset should restore the years-to-retirement default');
    assert.equal(await page.locator('#fire-return').inputValue(), '',
        'reset should clear the expected return to empty (ruling 7A, no prefill)');
    assert.equal(await page.locator('#fire-inflation').inputValue(), '',
        'reset should clear inflation to empty (ruling 7A, no prefill)');
    assert.equal(await page.locator('#fire-spending').inputValue(), '0',
        'reset should restore the retirement spending default');
    assert.equal(await page.locator('#fire-withdrawal').inputValue(), '',
        'reset should clear the withdrawal rate to empty (ruling 7A, no prefill)');
    assert.equal(await page.locator('#fire-contribution-timing').inputValue(), 'end',
        'reset should restore end-of-year contribution timing');
    assert.equal(await page.locator('#fire-results').isHidden(), true,
        'reset should clear the previous FIRE result');
    assert.equal(await page.locator('#fire-required-result').isHidden(), true,
        'reset should clear the required-contribution result');
    assert.equal(await page.locator('#fire-compare-results').isHidden(), true,
        'reset should clear scenario-comparison results');
    assert.equal(await page.locator('#fire-download-report').isVisible(), false,
        'reset should hide the single-scenario report action');
    assert.equal(await page.locator('#fire-download-comparison-report').isVisible(), false,
        'reset should hide the comparison report action');
    assert.equal(await page.locator('#fire-validation').isHidden(), true,
        'reset should clear validation messages');
    await assertBlankFields(page, FIRE_COMPARE_ASSUMPTION_FIELDS, 'FIRE compare scenarios after reset');
    for (const key of ['a', 'b', 'c']) {
        assert.equal(await page.locator(`#fire-compare-${key}-name`).inputValue(),
            `Scenario ${key.toUpperCase()}`, 'reset should restore the scenario name label');
    }
    process.stdout.write('PASS: FIRE reset restores defaults, clears assumptions to empty, and clears stale results and report actions.\n');

    await page.locator('#cagr-beginning-value').fill('1000');
    await page.locator('#cagr-ending-value').fill('1331');
    await page.locator('#cagr-periods').fill('3');
    await page.locator('#cagr-form button[type="submit"]').click();
    assert.equal(await page.locator('#cagr-rate-result').innerText(), '10%',
        'CAGR calculator should annualize value growth over the stated period');
    assert.equal((await page.locator('#cagr-beginning-result').innerText()).replace(/[^0-9]/g, ''), '1000');
    assert.equal((await page.locator('#cagr-ending-result').innerText()).replace(/[^0-9]/g, ''), '1331');
    const [cagrCsvDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#cagr-export-csv').click()
    ]);
    assert.equal(cagrCsvDownload.suggestedFilename(), 'pfo-cagr-result.csv');
    const cagrCsvPath = join(temporaryDirectory, 'pfo-cagr-result.csv');
    await cagrCsvDownload.saveAs(cagrCsvPath);
    const cagrCsv = await readFile(cagrCsvPath, 'utf8');
    assert.ok(cagrCsv.includes('Beginning value,1000'), 'CAGR CSV should include beginning value');
    assert.ok(cagrCsv.includes('Ending value,1331'), 'CAGR CSV should include ending value');
    assert.ok(cagrCsv.includes('Elapsed years,3'), 'CAGR CSV should include elapsed years');
    assert.ok(cagrCsv.includes('Compound annual growth rate (%),10'), 'CAGR CSV should include annualized rate');
    const [cagrHtmlDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#cagr-export-html').click()
    ]);
    const cagrHtml = await assertOfflineReport(cagrHtmlDownload, 'pfo-cagr-report.html', 'Annualized growth rate');
    assert.ok(cagrHtml.includes('10%'), 'CAGR HTML report should include the annualized rate');
    assert.ok(cagrHtml.includes('interim cash flows'), 'CAGR HTML report should disclose its cash-flow limitation');
    await assertOpensWithoutNetwork(browser, join(temporaryDirectory, 'pfo-cagr-report.html'), 'Annualized growth rate');
    process.stdout.write('PASS: CAGR HTML report reconciles assumptions and opens offline without network dependencies.\\n');

    // Keyboard submission must respect native required-field validation and never leave stale results visible.
    await page.locator('#cagr-beginning-value').fill('');
    assert.equal(await page.locator('#cagr-results').isHidden(), true,
        'editing the required beginning value should clear stale CAGR results');
    const calculateCagrButton = page.getByRole('button', { name: 'Calculate CAGR' });
    await calculateCagrButton.focus();
    await page.keyboard.press('Enter');
    assert.equal(
        await page.locator('#cagr-beginning-value').evaluate((input) => input === globalThis.document.activeElement),
        true,
        'keyboard submission should focus the invalid required beginning value'
    );
    assert.equal(await page.locator('#cagr-results').isHidden(), true,
        'invalid keyboard submission must not restore stale CAGR results');
    await page.locator('#cagr-beginning-value').fill('1000');
    process.stdout.write('PASS: invalid keyboard-submitted CAGR assumptions clear stale results and focus the required beginning value.\n');

    await page.locator('#cagr-ending-value').fill('1400');
    assert.equal(await page.locator('#cagr-results').isHidden(), true,
        'editing CAGR inputs should invalidate the previous result');
    assert.equal(await page.locator('#cagr-export-csv').isDisabled(), true,
        'editing CAGR inputs should disable stale CSV export');
    assert.equal(await page.locator('#cagr-export-html').isDisabled(), true,
        'editing CAGR inputs should disable stale HTML export');
    await page.locator('#cagr-reset').click();
    assert.equal(await page.locator('#cagr-results').isHidden(), true,
        'CAGR reset should clear previous results');

    await page.locator('#growth-initial-value').fill('100000');
    await page.locator('#growth-annual-contribution').fill('12000');
    await page.locator('#growth-annual-rate').fill('7');
    await page.locator('#growth-years').fill('10');
    await page.locator('#growth-contribution-timing').selectOption('end');
    await page.locator('#growth-projection-form button[type="submit"]').click();
    const endOfYearProjection = Number((await page.locator('#growth-projected-value').innerText()).replace(/[^0-9]/g, ''));
    assert.equal((await page.locator('#growth-total-contributions').innerText()).replace(/[^0-9]/g, ''), '220000',
        'growth projection should total the starting amount and annual contributions');
    assert.ok(Number((await page.locator('#growth-estimated-growth').innerText()).replace(/[^0-9]/g, '')) > 0,
        'growth projection should report growth above contributed capital for positive return assumptions');
    assert.equal(await page.locator('#growth-schedule-rows tr').count(), 11,
        '10-year projection should render year zero plus 10 annual rows');
    assert.equal((await page.locator('#growth-schedule-rows tr').last().locator('td').nth(1).innerText()).replace(/[^0-9]/g, ''),
        (await page.locator('#growth-projected-value').innerText()).replace(/[^0-9]/g, ''),
        'final schedule row should reconcile to the summary future value');
    const [growthCsvDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#growth-export-csv').click()
    ]);
    assert.equal(growthCsvDownload.suggestedFilename(), 'pfo-growth-projection.csv');
    const growthCsvPath = join(temporaryDirectory, 'pfo-growth-projection.csv');
    await growthCsvDownload.saveAs(growthCsvPath);
    const growthCsv = await readFile(growthCsvPath, 'utf8');
    assert.equal(growthCsv.trim().split(/\r?\n/).length, 12,
        'growth schedule CSV should include a header and 11 annual rows');
    const [growthHtmlDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#growth-export-html').click()
    ]);
    assert.equal(growthHtmlDownload.suggestedFilename(), 'pfo-growth-projection.html');
    const growthHtmlPath = join(temporaryDirectory, growthHtmlDownload.suggestedFilename());
    await growthHtmlDownload.saveAs(growthHtmlPath);
    const growthHtml = await readFile(growthHtmlPath, 'utf8');
    assert.ok(growthHtml.includes('Compound growth projection'), 'growth report should include its title');
    assert.ok(growthHtml.includes('7%'), 'growth report should preserve the supplied return assumption');
    assert.ok(growthHtml.includes('End of year'), 'growth report should disclose contribution timing');
    assert.equal((growthHtml.match(/<tr>/g) || []).length, 17,
        'growth report should include five assumption rows, the schedule header, and all 11 annual schedule rows');
    await assertOfflineReport(growthHtmlDownload, 'pfo-growth-projection.html', 'Compound growth projection');
    await assertOpensWithoutNetwork(browser, growthHtmlPath, 'Compound growth projection');
    assert.equal(await page.locator('#growth-export-html').isEnabled(), true,
        'HTML export should be enabled after a valid calculation');
    await page.locator('#growth-annual-rate').fill('8');
    assert.equal(await page.locator('#growth-export-html').isDisabled(), true,
        'editing assumptions must disable stale HTML report export');
    assert.equal(await page.locator('#growth-results').isHidden(), true,
        'editing a growth assumption must hide stale projection results');
    assert.equal(await page.locator('#growth-export-csv').isDisabled(), true,
        'editing a growth assumption must disable stale projection export');
    assert.ok(growthCsv.includes('Year,Projected value,Total contributed capital,Estimated growth'),
        'growth schedule CSV should have stable column headings');
    await page.locator('#growth-contribution-timing').selectOption('beginning');
    await page.locator('#growth-projection-form button[type="submit"]').click();
    const beginningOfYearProjection = Number((await page.locator('#growth-projected-value').innerText()).replace(/[^0-9]/g, ''));
    assert.ok(beginningOfYearProjection > endOfYearProjection,
        'beginning-of-year contributions should compound for one additional period');
    await page.locator('#growth-years').fill('0');
    await page.locator('#growth-projection-form button[type="submit"]').click();
    assert.equal((await page.locator('#growth-projected-value').innerText()).replace(/[^0-9]/g, ''), '100000',
        'zero years should preserve the starting amount without future contributions');
    await page.locator('#growth-reset').click();
    assert.equal(await page.locator('#growth-results').isHidden(), true,
        'growth projection reset should clear previous results');
    assert.equal(await page.locator('#growth-schedule-rows tr').count(), 0,
        'growth projection reset should clear annual schedule rows');
    assert.equal(await page.locator('#growth-export-csv').isDisabled(), true,
        'growth projection reset should disable CSV export until another calculation');

    const investmentFlow0 = page.locator('#investment-cash-flows .investment-flow-row').nth(0);
    await investmentFlow0.locator('.investment-flow-date').fill('2025-01-01');
    await investmentFlow0.locator('.investment-flow-amount').fill('-1000');
    await page.locator('#investment-add-flow').click();
    const investmentFlow1 = page.locator('#investment-cash-flows .investment-flow-row').nth(1);
    await investmentFlow1.locator('.investment-flow-date').fill('2026-01-01');
    await investmentFlow1.locator('.investment-flow-amount').fill('1100');
    const calculateInvestmentPerformanceButton = page.getByRole('button', { name: 'Calculate performance' });
    await calculateInvestmentPerformanceButton.focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#investment-performance-results').isVisible(), true,
        'keyboard submission should display the calculated investment-performance results');
    assert.equal((await page.locator('#investment-gross-contributions').innerText()).replace(/[^0-9]/g, ''), '1000',
        'investment performance should total negative cash flows as contributions');
    assert.equal((await page.locator('#investment-gross-proceeds').innerText()).replace(/[^0-9]/g, ''), '1100',
        'investment performance should total positive cash flows as proceeds');
    assert.equal((await page.locator('#investment-net-gain').innerText()).replace(/[^0-9]/g, ''), '100',
        'investment performance should reconcile net gain');
    assert.equal(await page.locator('#investment-simple-return').innerText(), '10%',
        'investment performance should calculate simple return on contributions');
    assert.equal(await page.locator('#investment-xirr').innerText(), '10%',
        'investment performance should calculate annualized money-weighted return');
    const [investmentCsvDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#investment-performance-export-csv').click()
    ]);
    assert.equal(investmentCsvDownload.suggestedFilename(), 'pfo-investment-performance.csv');
    const investmentCsvPath = join(temporaryDirectory, 'pfo-investment-performance.csv');
    await investmentCsvDownload.saveAs(investmentCsvPath);
    const investmentCsv = await readFile(investmentCsvPath, 'utf8');
    assert.ok(investmentCsv.includes('Gross contributions,1000'), 'investment CSV should include gross contributions');
    assert.ok(investmentCsv.includes('Annualized money-weighted return (XIRR %),10'), 'investment CSV should include annualized return');
    assert.ok(investmentCsv.includes('2025-01-01,-1000'), 'investment CSV should preserve dated contribution signs');
    assert.ok(investmentCsv.includes('2026-01-01,1100'), 'investment CSV should preserve dated receipt signs');
    const [investmentHtmlDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#investment-performance-export-html').click()
    ]);
    assert.equal(investmentHtmlDownload.suggestedFilename(), 'pfo-investment-performance.html');
    const investmentHtmlPath = join(temporaryDirectory, 'pfo-investment-performance.html');
    await investmentHtmlDownload.saveAs(investmentHtmlPath);
    const investmentHtml = await readFile(investmentHtmlPath, 'utf8');
    assert.ok(investmentHtml.includes('Investment performance'), 'HTML report should include the performance summary');
    assert.ok(investmentHtml.includes('Gross contributions'), 'HTML report should include contributions');
    assert.ok(investmentHtml.includes('2025-01-01'), 'HTML report should include the first dated cash flow');
    assert.ok(investmentHtml.includes('2026-01-01'), 'HTML report should include the terminal cash flow date');
    assert.doesNotMatch(investmentHtml, /<script\b|<iframe\b|https?:\/\//i,
        'HTML report must be self-contained and script-free');
    await assertOfflineReport(investmentHtmlDownload, 'pfo-investment-performance.html', 'Investment performance');
    await assertOpensWithoutNetwork(browser, investmentHtmlPath, 'Investment performance');
    process.stdout.write('PASS: investment performance HTML report opens offline with the exact signed cash flows.\\n');

    const [investmentCashFlowsDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#investment-cash-flows-export-csv').click()
    ]);
    assert.equal(investmentCashFlowsDownload.suggestedFilename(), 'pfo-investment-cash-flows.csv');
    const investmentCashFlowsPath = join(temporaryDirectory, 'pfo-investment-cash-flows.csv');
    await investmentCashFlowsDownload.saveAs(investmentCashFlowsPath);
    const investmentCashFlowsCsv = await readFile(investmentCashFlowsPath, 'utf8');
    assert.match(investmentCashFlowsCsv, /^"date","amount"\r\n/u,
        'cash-flow export should use the import-compatible date,amount schema');
    assert.ok(investmentCashFlowsCsv.includes('"2025-01-01","-1000"'),
        'cash-flow export should preserve negative contribution signs');
    assert.ok(investmentCashFlowsCsv.includes('"2026-01-01","1100"'),
        'cash-flow export should preserve positive receipt signs');
    await page.locator('#investment-add-flow').click();
    assert.equal(await page.locator('#investment-performance-export-csv').isDisabled(), true,
        'adding a cash flow should invalidate the prior result and disable export');
    assert.equal(await page.locator('#investment-cash-flows-export-csv').isDisabled(), true,
        'adding a cash flow should disable the reusable cash-flow export too');
    const investmentFlow2 = page.locator('#investment-cash-flows .investment-flow-row').nth(2);
    await investmentFlow2.locator('.investment-flow-date').fill('2026-06-01');
    await investmentFlow2.locator('.investment-flow-amount').fill('-100');
    await page.locator('#investment-performance-form button[type="submit"]').click();
    assert.equal(await page.locator('#investment-performance-validation').isVisible(), true,
        'investment performance should reject ambiguous multiple sign changes');
    await page.locator('#investment-performance-reset').click();
    assert.equal(await page.locator('#investment-performance-results').isHidden(), true,
        'investment performance reset should clear previous results');
    assert.equal(await page.locator('#investment-performance-export-csv').isDisabled(), true,
        'investment performance reset should disable CSV export');
    assert.equal(await page.locator('#investment-cash-flows .investment-flow-row').count(), 1,
        'investment performance reset should restore one empty cash-flow row');

    page.once('dialog', (dialog) => dialog.accept());
    await page.locator('#investment-import-csv').setInputFiles({
        name: 'investment-cash-flows.csv',
        mimeType: 'text/csv',
        buffer: await readFile(investmentCashFlowsPath)
    });
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-performance-import-status')?.innerText.includes('Imported 2 investment cash flows from CSV.'));
    assert.equal(await page.locator('#investment-cash-flows .investment-flow-row').count(), 2,
        'investment CSV import should replace inputs with the imported dated cash flows');
    assert.equal(await page.locator('#investment-cash-flows .investment-flow-row').nth(0).locator('.investment-flow-amount').inputValue(), '-1000',
        'investment CSV import should preserve negative contribution signs');
    await page.locator('#investment-performance-form button[type="submit"]').click();
    assert.equal(await page.locator('#investment-xirr').innerText(), '10%',
        'imported dated cash flows should calculate the same annualized return as manual entry');

    await page.locator('#investment-import-csv').setInputFiles({
        name: 'invalid-investment-cash-flows.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from('date,amount\r\n2025-02-30,-100\r\n')
    });
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-performance-import-status')?.innerText.includes('invalid calendar date'));
    assert.equal(await page.locator('#investment-cash-flows .investment-flow-row').count(), 2,
        'invalid investment CSV must preserve the previously entered cash flows');

    page.once('dialog', (dialog) => dialog.dismiss());
    await page.locator('#investment-import-csv').setInputFiles({
        name: 'cancelled-investment-cash-flows.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from('date,amount\r\n2025-01-01,-500\r\n')
    });
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-performance-import-status')?.innerText.includes('CSV import cancelled.'));
    assert.equal(await page.locator('#investment-cash-flows .investment-flow-row').count(), 2,
        'cancelling investment CSV replacement must preserve the existing cash flows');

    await page.locator('#investment-import-csv').setInputFiles({
        name: 'oversized-investment-cash-flows.csv',
        mimeType: 'text/csv',
        buffer: Buffer.alloc(10 * 1024 * 1024 + 1, 0x61)
    });
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-performance-import-status')?.innerText.includes('exceeds the 10 MiB import limit'));
    assert.equal(await page.locator('#investment-cash-flows .investment-flow-row').count(), 2,
        'rejecting an oversized investment CSV must preserve the previously imported cash flows');
    assert.equal(await page.locator('#investment-import-csv').inputValue(), '',
        'rejecting an oversized investment CSV must reset the file input so the user can retry');
    process.stdout.write('PASS: oversized investment CSV is rejected in Chromium without reading/replacing existing cash flows.\\n');

    await page.locator('#loan-outstanding-principal').fill('1200');
    await page.locator('#loan-annual-rate').fill('0');
    await page.locator('#loan-monthly-payment').fill('500');
    await page.locator('#loan-first-payment-date').fill('2026-01-31');
    await page.locator('#loan-amortization-form button[type="submit"]').click();
    assert.equal((await page.locator('#loan-total-interest').innerText()).replace(/[^0-9]/g, ''), '0',
        'zero-interest loan should have no interest');
    assert.equal((await page.locator('#loan-total-payments').innerText()).replace(/[^0-9]/g, ''), '1200',
        'loan schedule should cap the final payment at the remaining balance');
    assert.equal((await page.locator('#loan-remaining-balance').innerText()).replace(/[^0-9]/g, ''), '0',
        'fully amortized loan should show no remaining balance');
    assert.equal(await page.locator('#loan-schedule-rows tr').count(), 3,
        'loan calculator should show each scheduled payment when fewer than 12 exist');
    const [loanScheduleDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#loan-export-schedule').click()
    ]);
    assert.equal(loanScheduleDownload.suggestedFilename(), 'pfo-loan-amortization.csv');
    const loanSchedulePath = join(temporaryDirectory, 'pfo-loan-amortization.csv');
    await loanScheduleDownload.saveAs(loanSchedulePath);
    const loanScheduleCsv = await readFile(loanSchedulePath, 'utf8');
    assert.ok(loanScheduleCsv.includes('2026-01-31T00:00:00.000Z'), 'loan CSV should preserve the first payment date');
    assert.ok(loanScheduleCsv.includes('"200"'), 'loan CSV should include the capped final payment');
    const [loanHtmlDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#loan-export-html').click()
    ]);
    assert.equal(loanHtmlDownload.suggestedFilename(), 'pfo-loan-amortization.html');
    const loanHtmlPath = join(temporaryDirectory, loanHtmlDownload.suggestedFilename());
    await loanHtmlDownload.saveAs(loanHtmlPath);
    const loanHtml = await readFile(loanHtmlPath, 'utf8');
    assert.ok(loanHtml.includes('Loan amortization report'));
    assert.ok(loanHtml.includes('2026-01-31'));
    assert.ok(loanHtml.includes('2026-03-31'));
    assert.ok(loanHtml.includes('Assumptions and limitations'));
    assert.equal((loanHtml.match(/<tr>/g) || []).length, 10,
        'loan report should include six assumptions/outcome rows, one schedule header, and three payments');
    await assertOfflineReport(loanHtmlDownload, 'pfo-loan-amortization.html', 'Loan amortization report');
    await assertOpensWithoutNetwork(browser, loanHtmlPath, 'Loan amortization report');
    await page.locator('#loan-monthly-payment').fill('0');
    assert.equal(await page.locator('#loan-estimate-results').isHidden(), true,
        'editing a loan assumption must hide the stale amortization summary');
    assert.equal(await page.locator('#loan-export-schedule').isHidden(), true,
        'editing a loan assumption must hide the stale schedule export');
    assert.equal(await page.locator('#loan-export-html').isHidden(), true,
        'editing a loan assumption must hide the stale HTML report export');
    await page.locator('#loan-amortization-form button[type="submit"]').click();
    assert.equal(await page.locator('#loan-validation').isVisible(), true,
        'loan calculator should reject a payment that cannot amortize a non-zero balance');
    await page.locator('#loan-reset').click();
    assert.equal(await page.locator('#loan-estimate-results').isHidden(), true,
        'loan reset should clear prior results');
    assert.equal(await page.locator('#loan-export-html').isHidden(), true,
        'loan reset should hide the stale HTML report export');

    await page.locator('#taxable-income').fill('100000');
    await page.locator('#tax-add-bracket').click();
    await page.locator('#tax-add-bracket').click();
    const firstTaxBracket = page.locator('#tax-brackets .tax-bracket-row').nth(0);
    await firstTaxBracket.locator('.tax-bracket-bound').fill('25000');
    await firstTaxBracket.locator('.tax-bracket-rate').fill('0');
    const secondTaxBracket = page.locator('#tax-brackets .tax-bracket-row').nth(1);
    await secondTaxBracket.locator('.tax-bracket-bound').fill('50000');
    await secondTaxBracket.locator('.tax-bracket-rate').fill('10');
    const finalTaxBracket = page.locator('#tax-brackets .tax-bracket-row').nth(2);
    await finalTaxBracket.locator('.tax-bracket-rate').fill('20');
    await page.locator('#tax-estimator-form button[type="submit"]').click();
    assert.equal((await page.locator('#tax-estimated-tax').innerText()).replace(/[^0-9]/g, ''), '12500',
        'tax estimator should apply marginal rates only within each supplied bracket');
    assert.equal(await page.locator('#tax-effective-rate').innerText(), '12.5%',
        'tax estimator should show the effective tax rate');
    const [taxCsvDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#tax-export-csv').click()
    ]);
    assert.equal(taxCsvDownload.suggestedFilename(), 'pfo-tax-estimate.csv');
    const taxCsvPath = join(temporaryDirectory, 'pfo-tax-estimate.csv');
    await taxCsvDownload.saveAs(taxCsvPath);
    const taxCsv = await readFile(taxCsvPath, 'utf8');
    assert.ok(taxCsv.includes('Taxable income,100000'), 'tax CSV should include taxable income');
    assert.ok(taxCsv.includes('Estimated tax,12500'), 'tax CSV should include the estimate');
    assert.ok(taxCsv.includes('25000,0'), 'tax CSV should include supplied bracket assumptions');
    assert.ok(taxCsv.includes('No upper limit,20'), 'tax CSV should identify the final open-ended bracket');
    const [taxHtmlDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#tax-export-html').click()
    ]);
    assert.equal(taxHtmlDownload.suggestedFilename(), 'pfo-tax-estimate.html');
    const taxHtmlPath = join(temporaryDirectory, 'pfo-tax-estimate.html');
    await taxHtmlDownload.saveAs(taxHtmlPath);
    const taxHtml = await readFile(taxHtmlPath, 'utf8');
    assert.ok(taxHtml.includes('Progressive tax estimate'), 'HTML report should include its title');
    assert.ok(taxHtml.includes('\u20b912,500'), 'HTML report should include the estimated tax');
    assert.ok(taxHtml.includes('No upper limit'), 'HTML report should include supplied open-ended bracket');
    assert.ok(taxHtml.includes('not tax advice'), 'HTML report should state its limitations');
    assert.ok(!taxHtml.includes('<script') && !taxHtml.includes('<iframe')
        && !taxHtml.includes('https://') && !taxHtml.includes('http://'),
    'tax HTML report must be self-contained and script-free');
    await assertOfflineReport(taxHtmlDownload, 'pfo-tax-estimate.html', 'Progressive tax estimate');
    await assertOpensWithoutNetwork(browser, taxHtmlPath, 'Progressive tax estimate');
    await secondTaxBracket.locator('.tax-bracket-bound').fill('10000');
    assert.equal(await page.locator('#tax-estimate-results').isHidden(), true,
        'editing tax inputs should invalidate the previously calculated result');
    assert.equal(await page.locator('#tax-export-csv').isDisabled(), true,
        'editing tax inputs should disable stale CSV export');
    assert.equal(await page.locator('#tax-export-html').isDisabled(), true,
        'editing tax inputs should disable stale HTML export');
    await page.locator('#tax-estimator-form button[type="submit"]').click();
    assert.equal(await page.locator('#tax-validation').isVisible(), true,
        'tax estimator should reject non-increasing bracket thresholds');
    await page.locator('#tax-reset').click();
    assert.equal(await page.locator('#tax-estimate-results').isHidden(), true,
        'tax reset should clear previous results');
    assert.equal(await page.locator('#tax-export-csv').isDisabled(), true,
        'tax reset should disable CSV export until another valid estimate');
    assert.equal(await page.locator('#tax-export-html').isDisabled(), true,
        'tax reset should disable HTML export until another valid estimate');
    assert.equal(await page.locator('#tax-brackets .tax-bracket-row').count(), 1,
        'tax reset should restore a single final bracket');
    process.stdout.write('PASS: progressive tax estimator applies caller-supplied marginal brackets and validates bad schedules.\n');

    await page.locator('#cash-flow-period').selectOption('all');
    page.once('dialog', (dialog) => dialog.accept());
    await page.locator('#cash-flow-import-csv').setInputFiles({
        name: 'cash-flow-import.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from('date,type,category,description,amount,recurring\r\n"2026-10-20","income","Salary","CSV import, test",50000,"true"\r\n')
    });
    await page.waitForFunction(() => globalThis.document.querySelector('#cash-flow-message')?.innerText.includes('Imported 1 cash flow transactions from CSV'));
    assert.equal((await page.locator('#cash-flow-income-total').innerText()).replace(/[^0-9]/g, ''), '50000',
        'CSV import should replace the ledger with the validated imported income');
    assert.equal(await page.locator('#cash-flow-rows tr').count(), 1,
        'CSV import should create exactly the imported transaction');
    assert.match(await page.locator('#cash-flow-rows').innerText(), /CSV import, test/,
        'CSV import should preserve quoted commas in transaction descriptions');
    assert.match(await page.locator('#cash-flow-message').innerText(), /Imported 1 cash flow transactions from CSV/,
        'CSV import should announce successful replacement');
    process.stdout.write('PASS: cash-flow CSV import validates exported schema, previews replacement, and preserves quoted fields.\n');

    const appendConfirmation = new Promise((resolve) => {
        page.once('dialog', async (dialog) => {
            const confirmationMessage = dialog.message();
            await dialog.accept();
            resolve(confirmationMessage);
        });
    });
    await page.locator('#cash-flow-append-csv').setInputFiles({
        name: 'cash-flow-append.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from('date,type,category,description,amount,recurring\r\n"2026-10-20","income","Salary","CSV import, test",50000,"true"\r\n')
    });
    const appendConfirmationMessage = await appendConfirmation;
    assert.match(appendConfirmationMessage, /CSV append preview: 1 transaction/);
    assert.match(appendConfirmationMessage, /Potential exact duplicates against the existing ledger: 1/);
    assert.match(appendConfirmationMessage, /Existing transactions will be kept and the imported transactions appended/);
    await page.waitForFunction(() => globalThis.document.querySelector('#cash-flow-message')?.innerText.includes('Appended 1 cash flow transactions from CSV'));
    assert.equal((await page.locator('#cash-flow-income-total').innerText()).replace(/[^0-9]/g, ''), '100000',
        'CSV append should add to, not replace, the existing ledger total');
    assert.equal(await page.locator('#cash-flow-rows tr').count(), 2,
        'CSV append should preserve the original transaction and add the repeated transaction');
    assert.match(await page.locator('#cash-flow-message').innerText(), /Appended 1 cash flow transactions from CSV/);
    process.stdout.write('PASS: cash-flow CSV append preserves existing transactions and warns about potential duplicates.\n');
    await page.locator('#cash-flow-import-csv').setInputFiles({
        name: 'invalid-calendar-date.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from('date,type,category,description,amount,recurring\r\n2026-02-30,expense,Food,Invalid date,100,false\r\n')
    });
    await page.waitForFunction(() => globalThis.document.querySelector('#cash-flow-message')?.innerText.includes('invalid calendar date'));
    assert.equal((await page.locator('#cash-flow-income-total').innerText()).replace(/[^0-9]/g, ''), '100000',
        'a rejected CSV replacement must leave existing cash-flow totals unchanged');
    assert.equal(await page.locator('#cash-flow-rows tr').count(), 2,
        'a rejected CSV replacement must leave every existing transaction unchanged');
    process.stdout.write('PASS: invalid cash-flow CSV dates are rejected without changing the saved ledger.\n');

    const cancelledCashFlowImport = new Promise((resolve) => {
        page.once('dialog', async (dialog) => {
            const confirmationMessage = dialog.message();
            await dialog.dismiss();
            resolve(confirmationMessage);
        });
    });
    await page.locator('#cash-flow-import-csv').setInputFiles({
        name: 'cancelled-cash-flow-replacement.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from('date,type,category,description,amount,recurring\r\n2026-10-21,expense,Food,Cancelled replacement,250,false\r\n')
    });
    assert.match(await cancelledCashFlowImport, /Importing this CSV replaces all cash flow transactions/);
    await page.waitForFunction(() => globalThis.document.querySelector('#cash-flow-message')?.innerText.includes('CSV import cancelled. Existing transactions were not changed.'));
    assert.equal((await page.locator('#cash-flow-income-total').innerText()).replace(/[^0-9]/g, ''), '100000',
        'cancelling a CSV replacement must preserve existing cash-flow totals');
    assert.equal(await page.locator('#cash-flow-rows tr').count(), 2,
        'cancelling a CSV replacement must preserve the existing transactions');
    process.stdout.write('PASS: cancelling cash-flow CSV replacement preserves the existing ledger.\n');


    await page.locator('#cash-flow-budget-month').fill('2026-10');
    await page.locator('#cash-flow-budget-category').fill('Groceries');
    await page.locator('#cash-flow-budget-amount').fill('10000');
    await page.locator('#cash-flow-budget-save').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#cash-flow-budget-message')?.innerText.includes('Monthly category budget saved'));
    assert.match(await page.locator('#cash-flow-budget-rows').innerText(), /Groceries[\s\S]*₹10,000[\s\S]*Not spent/,
        'saved budget should appear with zero actual spending');
    await page.locator('#cash-flow-date').fill('2026-10-20');
    await page.locator('#cash-flow-type').selectOption('expense');
    await page.locator('#cash-flow-category').fill('groceries');
    await page.locator('#cash-flow-description').fill('Budget smoke expense');
    await page.locator('#cash-flow-amount').fill('12000');
    await page.locator('#cash-flow-save').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#cash-flow-budget-rows')?.innerText.includes('₹12,000'));
    assert.match(await page.locator('#cash-flow-budget-rows').innerText(), /Groceries[\s\S]*₹10,000[\s\S]*₹12,000[\s\S]*-₹2,000[\s\S]*Over budget/,
        'budget comparison should aggregate category actuals case-insensitively and flag overspending');
    await page.locator('#cash-flow-budget-category').fill('Review <img src=x> category');
    await page.locator('#cash-flow-budget-amount').fill('10000');
    await page.locator('#cash-flow-budget-save').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#cash-flow-budget-message')?.innerText.includes('Monthly category budget saved'));
    await page.locator('#cash-flow-date').fill('2026-10-21');
    await page.locator('#cash-flow-type').selectOption('expense');
    await page.locator('#cash-flow-category').fill('Review <img src=x> category');
    await page.locator('#cash-flow-description').fill('HTML escaping regression expense');
    await page.locator('#cash-flow-amount').fill('12000');
    await page.locator('#cash-flow-save').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#cash-flow-budget-rows')?.innerText.includes('Review <img src=x> category'));
    assert.match(await page.locator('#cash-flow-budget-rows').innerText(), /Over budget/,
        'HTML-looking category text should still participate in normal budget calculations');
    await page.reload({ waitUntil: 'load' });
    await page.locator('#cash-flow-budget-month').fill('2026-10');
    assert.match(await page.locator('#cash-flow-budget-rows').innerText(), /Groceries[\s\S]*Over budget/,
        'budget and ledger values should remain available after reload');
    process.stdout.write('PASS: monthly category budgets persist, aggregate recorded expenses, and flag overspending.\n');


    if (await page.locator('#switch-private-button').isVisible()) {
        await page.locator('#switch-private-button').click();
    }
    await page.locator('#goal-name').fill('Monthly review <img src=x onerror=alert(1)> goal');
    await page.locator('#goal-target').fill('500000');
    await page.locator('#goal-current').fill('200000');
    await page.locator('#goal-date').fill('2027-12-31');
    await page.locator('#goal-save-button').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#saved-goals-list')?.innerText.includes('Monthly review <img src=x onerror=alert(1)> goal'));
    await page.locator('#monthly-review-month').fill('2026-10');
    const [monthlyReviewDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#monthly-review-export-button').click()
    ]);
    assert.equal(monthlyReviewDownload.suggestedFilename(), 'pfo-os-monthly-financial-review-2026-10.html',
        'monthly review export should include the explicitly selected reporting month');
    const monthlyReviewPath = join(temporaryDirectory, monthlyReviewDownload.suggestedFilename());
    await monthlyReviewDownload.saveAs(monthlyReviewPath);
    const monthlyReviewHtml = await readFile(monthlyReviewPath, 'utf8');
    assert.ok(monthlyReviewHtml.includes('Monthly financial review'), 'monthly review should include its report title');
    assert.ok(monthlyReviewHtml.includes('October 2026'), 'monthly review should disclose the selected month');
    assert.ok(monthlyReviewHtml.includes('Groceries'), 'monthly review should include the recorded budget category');
    assert.ok(monthlyReviewHtml.includes('Over budget'), 'monthly review should report the explicit budget overrun');
    assert.ok(monthlyReviewHtml.includes('Monthly review &lt;img src=x onerror=alert(1)&gt; goal'),
        'monthly review should render user-entered goal names as escaped text');
    assert.ok(monthlyReviewHtml.includes('Review &lt;img src=x&gt; category'),
        'monthly review should render user-entered budget and transaction categories as escaped text');
    assert.doesNotMatch(monthlyReviewHtml, /<img\b/i,
        'monthly review must not turn user-entered goal or category text into an HTML element');
    await assertOfflineReport(monthlyReviewDownload, 'pfo-os-monthly-financial-review-2026-10.html', 'Monthly financial review');
    await assertOpensWithoutNetwork(browser, monthlyReviewPath, 'Monthly financial review');
    process.stdout.write('PASS: monthly financial review opens offline and reconciles saved cash flow, budget, and goal data.\\n');

    await page.locator('#annual-review-year').fill('2026');
    const [annualReviewDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#annual-review-export-button').click()
    ]);
    assert.equal(annualReviewDownload.suggestedFilename(), 'pfo-os-annual-financial-review-2026.html',
        'annual review export should include the explicitly selected reporting year');
    const annualReviewPath = join(temporaryDirectory, annualReviewDownload.suggestedFilename());
    await annualReviewDownload.saveAs(annualReviewPath);
    const annualReviewHtml = await readFile(annualReviewPath, 'utf8');
    assert.ok(annualReviewHtml.includes('Annual financial review'), 'annual review should include its report title');
    assert.ok(annualReviewHtml.includes('Month-by-month cash flow'), 'annual review should include monthly totals');
    assert.ok(annualReviewHtml.includes('Year-over-year comparison'), 'annual review should compare the selected year with the prior year');
    assert.ok(annualReviewHtml.includes('Percentage changes are unavailable when the prior-year baseline is zero'),
        'annual review should disclose undefined percentage changes');
    assert.ok(annualReviewHtml.includes('Groceries'), 'annual review should include recorded categories');
    assert.ok(annualReviewHtml.includes('Monthly review &lt;img src=x onerror=alert(1)&gt; goal'),
        'annual review should escape user-entered goal names');
    assert.doesNotMatch(annualReviewHtml, /<script\b|<iframe\b|<img\b/i,
        'annual review must not create executable or user-injected HTML elements');
    await assertOfflineReport(annualReviewDownload, 'pfo-os-annual-financial-review-2026.html', 'Annual financial review');
    await assertOpensWithoutNetwork(browser, annualReviewPath, 'Annual financial review');
    process.stdout.write('PASS: annual financial review opens offline and aggregates only recorded annual data.\n');

    // Ensure the selected October report has a deterministic, fictional prior-month baseline.
    // Keep existing smoke transactions while adding two uniquely identified September entries.
    await page.evaluate(() => {
        const key = 'pfo-os.cash-flow.v1';
        const existing = JSON.parse(globalThis.globalThis.localStorage.getItem(key) || '[]')
            .filter((entry) => !['smoke-health-prior-income', 'smoke-health-prior-expense'].includes(entry.id));
        existing.push(
            { id: 'smoke-health-prior-income', date: '2026-09-05', type: 'income', category: 'Salary', description: 'Fictional September income', amount: 1000, recurring: false },
            { id: 'smoke-health-prior-expense', date: '2026-09-10', type: 'expense', category: 'Household', description: 'Fictional September expense', amount: 400, recurring: false }
        );
        globalThis.localStorage.setItem(key, JSON.stringify(existing));
        globalThis.dispatchEvent(new globalThis.Event('pfo:cashflow-updated'));
    });
    const healthMonth = page.locator('#financial-health-month');
    await healthMonth.fill('2026-09');
    await page.waitForFunction(() => globalThis.document.querySelector('#financial-health-status')?.innerText === 'Local data · September 2026');
    assert.match(await page.locator('#financial-health-metrics').innerText(), /Recorded cash flow · September 2026/,
        'financial health should recalculate cash-flow metrics for the selected historical month');
    await healthMonth.fill('2026-10');
    await page.waitForFunction(() => globalThis.document.querySelector('#financial-health-status')?.innerText === 'Local data · October 2026');

    await healthMonth.fill('2025-01');
    await page.waitForFunction(() => globalThis.document.querySelector('#financial-health-status')?.innerText === 'Local data · January 2025');
    const januaryHealthCards = await page.locator('#financial-health-metrics .financial-health-card').allInnerTexts();
    assert.ok(januaryHealthCards.some((card) => /Change vs December 2024\s+Unavailable\s+No recorded transactions in December 2024; no zero-activity baseline is assumed/u.test(card)),
        'an empty prior month must be shown as unavailable rather than treated as a zero-activity baseline');
    assert.ok(januaryHealthCards.some((card) => /Savings rate · January 2025\s+Unavailable\s+No recorded income for this month/u.test(card)),
        'savings rate must be unavailable when no income is recorded');
    assert.ok(januaryHealthCards.some((card) => /Monthly budget control\s+No budgets set/u.test(card)),
        'the dashboard must not imply a budget comparison when no budget exists');
    assert.ok(januaryHealthCards.some((card) => /Budget coverage · January 2025\s+No expenses recorded/u.test(card)),
        'budget coverage must be unavailable when there are no expenses');

    await page.evaluate(() => {
        const key = 'pfo-os.cash-flow.v1';
        const entries = JSON.parse(globalThis.localStorage.getItem(key) || '[]')
            .filter((entry) => entry.id !== 'smoke-health-expense-without-income');
        entries.push({
            id: 'smoke-health-expense-without-income',
            date: '2025-02-10',
            type: 'expense',
            category: 'Unbudgeted test expense',
            description: 'Fictional expense without income or budget',
            amount: 500,
            recurring: false
        });
        globalThis.localStorage.setItem(key, JSON.stringify(entries));
        globalThis.dispatchEvent(new globalThis.Event('pfo:cashflow-updated'));
    });
    await healthMonth.fill('2025-02');
    await page.waitForFunction(() => globalThis.document.querySelector('#financial-health-status')?.innerText === 'Local data · February 2025');
    const februaryHealthCards = await page.locator('#financial-health-metrics .financial-health-card').allInnerTexts();
    assert.ok(februaryHealthCards.some((card) => /Savings rate · February 2025\s+Unavailable\s+No recorded income for this month/u.test(card)),
        'a month with expenses but no income must not display a fabricated savings rate');
    assert.ok(februaryHealthCards.some((card) => /Budget coverage · February 2025\s+0%\s+0 of 1 expense categories covered · ₹500 recorded expenses without a budget/u.test(card)),
        'unbudgeted expense-only months must show zero budget coverage and the unbudgeted amount');
    assert.ok(februaryHealthCards.some((card) => /Monthly budget control\s+No budgets set/u.test(card)),
        'expense-only activity must not imply a budget was configured');
    await page.evaluate(() => {
        const key = 'pfo-os.cash-flow.v1';
        const entries = JSON.parse(globalThis.localStorage.getItem(key) || '[]')
            .filter((entry) => entry.id !== 'smoke-health-expense-without-income');
        globalThis.localStorage.setItem(key, JSON.stringify(entries));
        globalThis.dispatchEvent(new globalThis.Event('pfo:cashflow-updated'));
    });
    await healthMonth.fill('2026-10');
    await page.waitForFunction(() => globalThis.document.querySelector('#financial-health-status')?.innerText === 'Local data · October 2026');
    process.stdout.write('PASS: financial health reports unavailable savings rates, missing comparison baselines, and unbudgeted expense-only months without inventing data.\\n');
    assert.match(await page.locator('#financial-health-status').innerText(), /^Local data · /,
        'financial health HTML export should only be available after validated private data is displayed');
    const financialHealthStatus = await page.locator('#financial-health-status').innerText();
    const financialHealthCards = await page.locator('#financial-health-metrics .financial-health-card').evaluateAll((cards) =>
        cards.map((card) => [...card.children].slice(0, 3).map((part) => part.textContent))
    );
    assert.equal(financialHealthCards.length, 7, 'financial health should display all seven validated metric cards, including the prior-month comparison');
    assert.ok(financialHealthCards.some(([label, value, detail]) => label === 'Change vs September 2026'
        && value.startsWith('Net cash flow ')
        && detail.includes('Income ') && detail.includes('Expenses ') && detail.includes('Savings rate')),
    'financial health should compare October metrics with recorded September transactions');
    const escapeFinancialHealthHtml = (value) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
    const [financialHealthDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#export-financial-health-html').click()
    ]);
    const financialHealthPath = join(temporaryDirectory, financialHealthDownload.suggestedFilename());
    assert.equal(financialHealthDownload.suggestedFilename(), 'pfo-os-financial-health.html',
        'financial health export should use a stable HTML filename');
    await financialHealthDownload.saveAs(financialHealthPath);
    const financialHealthHtml = await readFile(financialHealthPath, 'utf8');
    assert.ok(financialHealthHtml.includes('Financial health overview'),
        'financial health report should include its title');
    assert.ok(financialHealthHtml.includes('Net worth'), 'financial health report should include balance-sheet summary');
    assert.ok(financialHealthHtml.includes('Savings rate'), 'financial health report should include recorded cash-flow metrics');
    assert.ok(financialHealthHtml.includes('October 2026'), 'financial health report should disclose the selected reporting month');
    for (const metric of financialHealthCards) {
        for (const text of metric) {
            assert.ok(financialHealthHtml.includes(escapeFinancialHealthHtml(text)),
                'financial health HTML export should preserve each displayed metric label, value, and detail');
        }
    }
    assert.ok(financialHealthHtml.includes('Keep this file private'),
        'financial health report should include a privacy warning');
    assert.doesNotMatch(financialHealthHtml, /<script\\b|<iframe\\b|<img\\b/i,
        'financial health report must not contain executable scripts or injected elements');
    await assertOfflineReport(financialHealthDownload, 'pfo-os-financial-health.html', 'Financial health overview');
    await assertOpensWithoutNetwork(browser, financialHealthPath, 'Financial health overview');

    const [financialHealthCsvDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#export-financial-health-csv').click()
    ]);
    assert.equal(financialHealthCsvDownload.suggestedFilename(), 'pfo-os-financial-health.csv',
        'financial health CSV export should use a stable filename');
    const financialHealthCsvPath = join(temporaryDirectory, financialHealthCsvDownload.suggestedFilename());
    await financialHealthCsvDownload.saveAs(financialHealthCsvPath);
    const financialHealthCsv = await readFile(financialHealthCsvPath, 'utf8');
    assert.ok(financialHealthCsv.startsWith('"metric","value","details","reporting_period","scope"\r\n'),
        'financial health CSV should contain the documented column header');
    const csvCell = (value) => '"' + String(value ?? '').replaceAll('"', '""') + '"';
    for (const [label, value, detail] of financialHealthCards) {
        const expectedRow = [label, value, detail, financialHealthStatus.slice('Local data · '.length), 'Private local workspace']
            .map(csvCell).join(',');
        assert.ok(financialHealthCsv.includes(expectedRow),
            'financial health CSV should preserve each displayed metric and its reporting scope');
    }
    assert.ok(financialHealthCsv.endsWith('\r\n'), 'financial health CSV should end with a CRLF record separator');
    assert.ok(!financialHealthCsv.includes('<!doctype html'), 'financial health CSV must remain a CSV file, not an HTML report');
    assert.ok(financialHealthCsv.includes('"Private local workspace"'),
        'financial health CSV should label its local private-data scope');
    process.stdout.write('PASS: financial health HTML and CSV exports reconcile to the selected, displayed private metrics.\n');

    assert.equal(await page.locator('#saved-goals-export-html').isEnabled(), true,
        'saved goal HTML export should be enabled for validated saved goals in the private workspace');
    const [goalReportDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#saved-goals-export-html').click()
    ]);
    assert.equal(goalReportDownload.suggestedFilename(), 'pfo-saved-goal-progress.html',
        'saved goal report should use a stable filename');
    const goalReportPath = join(temporaryDirectory, goalReportDownload.suggestedFilename());
    await goalReportDownload.saveAs(goalReportPath);
    const goalReportHtml = await readFile(goalReportPath, 'utf8');
    assert.ok(goalReportHtml.includes('Saved goal progress'), 'goal report should include its title');
    assert.ok(goalReportHtml.includes('Combined target'), 'goal report should include combined target totals');
    assert.ok(goalReportHtml.includes('Monthly review &lt;img src=x onerror=alert(1)&gt; goal'),
        'goal report should escape user-entered goal names');
    assert.ok(goalReportHtml.includes('no returns assumed'),
        'goal report should state the monthly pace does not assume returns');
    assert.doesNotMatch(goalReportHtml, /<script\b|<iframe\b|<img\b/i,
        'goal report must not include executable or injected elements');
    await assertOfflineReport(goalReportDownload, 'pfo-saved-goal-progress.html', 'Saved goal progress');
    await assertOpensWithoutNetwork(browser, goalReportPath, 'Saved goal progress');
    process.stdout.write('PASS: saved goal progress HTML report reconciles goals and opens offline.\n');

    const validHistoryBeforeCorruption = await page.evaluate(() => globalThis.globalThis.localStorage.getItem('pfo-os.historical-snapshots.v1'));
    assert.ok(validHistoryBeforeCorruption, 'private history should be available before the malformed-storage check');
    await page.evaluate(() => globalThis.localStorage.setItem('pfo-os.historical-snapshots.v1', '{invalid'));
    await page.reload({ waitUntil: 'load' });
    if (await page.locator('#switch-private-button').isVisible()) await page.locator('#switch-private-button').click();
    assert.equal(await page.locator('#historical-snapshots-error').isVisible(), true,
        'malformed saved history should produce an explicit recovery message');
    assert.match(await page.locator('#historical-snapshots-error').innerText(), /Saved history could not be validated/);
    assert.equal(await page.locator('#capture-historical-snapshot-button').isDisabled(), true,
        'snapshot capture should be paused while saved history is invalid');
    assert.equal(await page.locator('#historical-snapshot-rows tr').count(), 0,
        'malformed history should not be presented as valid snapshot data');
    assert.equal(await page.evaluate(() => globalThis.globalThis.localStorage.getItem('pfo-os.historical-snapshots.v1')), '{invalid',
        'reading malformed history must not overwrite or silently clear the original storage value');
    const historyRecoveryDialogPromise = page.waitForEvent('dialog');
    await page.locator('#import-file').setInputFiles(backupPath);
    const historyRecoveryDialog = await historyRecoveryDialogPromise;
    assert.match(historyRecoveryDialog.message(), /Backup import preview/);
    assert.match(historyRecoveryDialog.message(), /Historical snapshots: 1/);
    await historyRecoveryDialog.accept();
    await page.waitForFunction(() => globalThis.document.querySelector('#toast')?.innerText.includes('Restored full workspace:'));
    assert.equal(await page.evaluate(() => JSON.parse(globalThis.globalThis.localStorage.getItem('pfo-os.historical-snapshots.v1') || '[]').length), 1,
        'restoring a valid full-workspace backup should recover history after malformed storage');
    assert.equal(await page.locator('#historical-snapshot-rows tr').count(), 1,
        'backup recovery should restore the historical snapshot row');
    assert.equal(await page.locator('#capture-historical-snapshot-button').isDisabled(), false,
        'snapshot capture should resume after valid history is restored');

    // Create a versioned allocation policy and verify its analysis uses the existing valued FIFO position.
    await page.locator('#investment-allocation-name').fill('Browser smoke allocation');
    await page.locator('#investment-allocation-currency').selectOption('INR');
    await page.locator('#investment-allocation-scope').selectOption('portfolio');
    await page.locator('#investment-allocation-group-by').selectOption('instrumentType');
    await page.locator('#investment-allocation-effective-from').fill('2026-01-01');
    await page.locator('#investment-allocation-add-target').click();
    await page.locator('#investment-allocation-targets .investment-allocation-target-row').last()
        .locator('.investment-allocation-target-key').selectOption('Equity');
    await page.locator('#investment-allocation-targets .investment-allocation-target-row').last()
        .locator('.investment-allocation-target-weight').fill('100');
    const allocationConfirm = page.waitForEvent('dialog');
    const allocationSubmit = page.locator('#investment-allocation-form button[type="submit"]').click();
    const allocationDialog = await allocationConfirm;
    assert.match(allocationDialog.message(), /Save immutable allocation policy Browser smoke allocation v1/);
    await allocationDialog.accept();
    await allocationSubmit;
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-allocation-policy-count')?.textContent === '1');
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-allocation-analysis')?.textContent.includes('100%'));
    assert.match(await page.locator('#investment-allocation-policy-rows').innerText(), /Browser smoke allocation/);
    assert.match(await page.locator('#investment-allocation-analysis').innerText(), /Equity/);
    const allocationPolicySetId = await page.locator('#investment-allocation-policy-set').inputValue();
    await page.locator('#investment-allocation-policy-set').selectOption('');
    await page.locator('#investment-allocation-policy-set').selectOption(allocationPolicySetId);
    await page.locator('#investment-allocation-name').fill('Browser smoke allocation v2');
    const allocationV2DialogPromise = page.waitForEvent('dialog');
    const allocationV2Submit = page.locator('#investment-allocation-form button[type="submit"]').click();
    const allocationV2Dialog = await allocationV2DialogPromise;
    assert.match(allocationV2Dialog.message(), /Save immutable allocation policy Browser smoke allocation v2 v2/);
    await allocationV2Dialog.accept();
    await allocationV2Submit;
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-allocation-policy-count')?.textContent === '2');
    assert.equal(await page.locator('#investment-allocation-policy-rows tr').count(), 2,
        'saving a new version must preserve the earlier immutable policy version');
    assert.match(await page.locator('#investment-allocation-policy-rows').innerText(), /Browser smoke allocation v2/);
    // Capture a stale policy snapshot in the second tab. Commit a newer version
    // in the first tab, then prove the second tab's stale baseline is rejected.
    const secondPage = await context.newPage();
    const secondPageErrors = [];
    secondPage.on('pageerror', (error) => secondPageErrors.push(error.message));
    await secondPage.goto(baseUrl, { waitUntil: 'load' });
    if ((await secondPage.locator('#workspace-label').innerText()).toLowerCase().includes('sample')) {
        await secondPage.locator('#switch-private-button').click();
    }
    await secondPage.waitForFunction(() => globalThis.document.querySelector('#workspace-label')?.textContent.includes('PRIVATE'));
    await secondPage.locator('#investment-allocation-policy-set').selectOption(allocationPolicySetId);
    await secondPage.locator('#investment-allocation-name').fill('Browser smoke concurrent v3');
    await secondPage.locator('#investment-allocation-effective-from').fill('2026-01-01');
    const stalePolicySnapshot = await secondPage.evaluate(() =>
        globalThis.localStorage.getItem('pfo-os.investment-allocation-policies.v1'));
    await page.locator('#investment-allocation-policy-set').selectOption(allocationPolicySetId);
    await page.locator('#investment-allocation-name').fill('Browser smoke concurrent v3');
    await page.evaluate(() => {
        globalThis.__pfoAllocationOriginalConfirm = globalThis.confirm;
        globalThis.confirm = () => true;
    });
    await page.evaluate(() => globalThis.document.querySelector('#investment-allocation-form')
        .dispatchEvent(new globalThis.Event('submit', { bubbles: true, cancelable: true })));
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-allocation-policy-count')?.textContent === '3');
    const currentPolicySnapshot = await secondPage.evaluate(() =>
        globalThis.localStorage.getItem('pfo-os.investment-allocation-policies.v1'));
    assert.notEqual(stalePolicySnapshot, currentPolicySnapshot,
        'the second tab must hold an older policy snapshot before the competing commit');
    await secondPage.evaluate((staleSnapshot) => {
        const storage = globalThis.localStorage;
        const originalGetItem = storage.getItem.bind(storage);
        globalThis.__pfoAllocationPolicyReads = [];
        Object.defineProperty(storage, 'getItem', {
            configurable: true,
            value(key) {
                if (key === 'pfo-os.investment-allocation-policies.v1') {
                    const value = globalThis.__pfoAllocationPolicyReads.length === 0
                        ? staleSnapshot : originalGetItem(key);
                    globalThis.__pfoAllocationPolicyReads.push(value);
                    return value;
                }
                return originalGetItem(key);
            }
        });
        globalThis.confirm = () => true;
    }, stalePolicySnapshot);
    // Use the browser's native form submission algorithm, and fail with the
    // exact invalid controls rather than timing out if HTML validation blocks it.
    const staleFormState = await secondPage.evaluate(() => {
        const form = globalThis.document.querySelector('#investment-allocation-form');
        return {
            valid: form.checkValidity(),
            invalidControls: [...form.elements].filter((control) => !control.checkValidity()).map((control) => ({
                name: control.name || control.id || control.className,
                value: control.value,
                message: control.validationMessage
            }))
        };
    });
    assert.equal(staleFormState.valid, true, 'stale policy form must be valid before submission: ' + JSON.stringify(staleFormState.invalidControls));
    await secondPage.evaluate(() => globalThis.document.querySelector('#investment-allocation-form').requestSubmit());
    await secondPage.waitForFunction(() => globalThis.__pfoAllocationPolicyReads?.length >= 3, { timeout: 10000 });
    const staleWriteDiagnostics = await secondPage.evaluate(() => ({
        reads: globalThis.__pfoAllocationPolicyReads,
        message: globalThis.document.querySelector('#investment-allocation-message')?.textContent ?? ''
    }));
    assert.equal(staleWriteDiagnostics.reads[0], stalePolicySnapshot,
        'the policy baseline read must use the captured stale snapshot');
    assert.equal(staleWriteDiagnostics.reads.at(-1), currentPolicySnapshot,
        'the commit-time comparison must read the latest committed policy snapshot');
    assert.match(staleWriteDiagnostics.message, /changed in another tab/,
        'the stale second-tab write must be rejected with a visible conflict message');
    assert.equal(await page.evaluate(() => JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-allocation-policies.v1') || '[]').length), 3,
        'a stale cross-tab policy append must not overwrite or duplicate the winning version');
    assert.deepEqual(secondPageErrors, [], 'stale cross-tab allocation flow must not cause browser exceptions');
    await secondPage.close();
    process.stdout.write('PASS: stale cross-tab allocation policy writes are rejected without overwriting committed history.\\n');


    // A failed browser-storage write must leave the previously committed policy history unchanged.
    await page.evaluate(() => {
        const originalSetItem = globalThis.Storage.prototype.setItem;
        globalThis.__pfoAllocationOriginalSetItem = originalSetItem;
        globalThis.Storage.prototype.setItem = function (key, value) {
            if (key === 'pfo-os.investment-allocation-policies.v1') {
                throw new globalThis.DOMException('Simulated allocation policy storage failure', 'QuotaExceededError');
            }
            return originalSetItem.call(this, key, value);
        };
    });
    await page.locator('#investment-allocation-name').fill('Browser smoke failed write');
    await page.evaluate(() => {
        globalThis.confirm = () => true;
        globalThis.document.querySelector('#investment-allocation-form')
            .dispatchEvent(new globalThis.Event('submit', { bubbles: true, cancelable: true }));
    });
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-allocation-message')?.textContent.includes('Simulated allocation policy storage failure'));
    assert.equal(await page.evaluate(() => JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-allocation-policies.v1') || '[]').length), 3,
        'a failed allocation policy write must preserve every previously saved version');
    assert.equal(await page.locator('#investment-allocation-policy-count').innerText(), '3',
        'failed policy persistence must not present an unsaved version as committed');
    await page.evaluate(() => {
        globalThis.Storage.prototype.setItem = globalThis.__pfoAllocationOriginalSetItem;
        delete globalThis.__pfoAllocationOriginalSetItem;
        globalThis.confirm = globalThis.__pfoAllocationOriginalConfirm;
        delete globalThis.__pfoAllocationOriginalConfirm;
    });
    process.stdout.write('PASS: failed allocation policy storage writes preserve the prior immutable policy history.\\n');
    process.stdout.write('PASS: private allocation policy creation is immutable/versioned and drift analysis reconciles the valued FIFO position.\\n');

    // User-configured concentration limits are independent from allocation targets.
    await page.locator('#investment-concentration-name').fill('Browser smoke concentration');
    await page.locator('#investment-concentration-currency').selectOption('INR');
    await page.locator('#investment-concentration-scope').selectOption('portfolio');
    await page.locator('#investment-concentration-group-by').selectOption('instrumentType');
    await page.locator('#investment-concentration-effective-from').fill('2026-01-01');
    await page.locator('#investment-concentration-add-rule').click();
    const concentrationRule = page.locator('#investment-concentration-rules .investment-concentration-rule-row').last();
    assert.equal(await concentrationRule.locator('.investment-concentration-rule-limit').inputValue(), '',
        'the application must not prefill a default risk threshold');
    await concentrationRule.locator('.investment-concentration-rule-key').selectOption('Equity');
    await concentrationRule.locator('.investment-concentration-rule-limit').fill('50');
    await concentrationRule.locator('.investment-concentration-rule-operator').selectOption('>');
    const concentrationFormState = await page.evaluate(() => {
        const form = globalThis.document.querySelector('#investment-concentration-form');
        return {
            valid: form.checkValidity(),
            disabled: form.querySelector('button[type="submit"]')?.disabled,
            invalidControls: [...form.elements].filter((control) => !control.checkValidity()).map((control) => ({
                name: control.name || control.id || control.className, value: control.value, message: control.validationMessage
            }))
        };
    });
    assert.equal(concentrationFormState.valid, true, 'concentration policy form must be valid before submit: ' + JSON.stringify(concentrationFormState.invalidControls));
    assert.equal(concentrationFormState.disabled, false, 'concentration policy submit must be enabled in the private workspace');
    const concentrationDialogPromise = page.waitForEvent('dialog');
    const concentrationSubmit = page.locator('#investment-concentration-form button[type="submit"]').click();
    const concentrationDialog = await concentrationDialogPromise;
    assert.match(concentrationDialog.message(), /Save immutable concentration policy Browser smoke concentration v1/);
    await concentrationDialog.accept();
    await concentrationSubmit;
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-concentration-policy-count')?.textContent === '1');
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-concentration-analysis')?.textContent.includes('breached'));
    assert.match(await page.locator('#investment-concentration-history').innerText(), /Browser smoke concentration/);
    assert.match(await page.locator('#investment-concentration-analysis').innerText(), /Equity/);
    assert.match(await page.locator('#investment-concentration-analysis').innerText(), /Limit breached/);
    const concentrationSetId = await page.locator('#investment-concentration-policy-set').inputValue();
    await page.locator('#investment-concentration-policy-set').selectOption('');
    await page.locator('#investment-concentration-policy-set').selectOption(concentrationSetId);
    await page.locator('#investment-concentration-name').fill('Browser smoke concentration v2');
    await page.locator('#investment-concentration-effective-from').fill('2026-01-01');
    await page.locator('#investment-concentration-rules .investment-concentration-rule-limit').fill('75');
    const concentrationV2DialogPromise = page.waitForEvent('dialog');
    const concentrationV2Submit = page.locator('#investment-concentration-form button[type="submit"]').click();
    const concentrationV2Dialog = await concentrationV2DialogPromise;
    assert.match(concentrationV2Dialog.message(), /Save immutable concentration policy Browser smoke concentration v2 v2/);
    await concentrationV2Dialog.accept();
    await concentrationV2Submit;
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-concentration-policy-count')?.textContent === '2');
    assert.equal(await page.locator('#investment-concentration-history tr').count(), 2,
        'concentration policy updates must append immutable versions rather than overwrite history');
    assert.match(await page.locator('#investment-concentration-history').innerText(), /Browser smoke concentration v2/);

    // A failed browser-storage write must leave all previously committed policy versions unchanged.
    await page.evaluate(() => {
        const originalSetItem = globalThis.Storage.prototype.setItem;
        globalThis.__pfoConcentrationOriginalSetItem = originalSetItem;
        globalThis.Storage.prototype.setItem = function (key, value) {
            if (key === 'pfo-os.' + 'investment-concentration-policies.v1') {
                throw new globalThis.DOMException('Simulated concentration policy storage failure', 'QuotaExceededError');
            }
            return originalSetItem.call(this, key, value);
        };
    });
    await page.locator('#investment-concentration-name').fill('Browser smoke failed concentration write');
    await page.locator('#investment-concentration-rules .investment-concentration-rule-limit').fill('80');
    const failedConcentrationDialogPromise = page.waitForEvent('dialog');
    const failedConcentrationSubmit = page.locator('#investment-concentration-form button[type="submit"]').click();
    const failedConcentrationDialog = await failedConcentrationDialogPromise;
    await failedConcentrationDialog.accept();
    await failedConcentrationSubmit;
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-concentration-message')?.textContent.includes('Simulated concentration policy storage failure'));
    assert.equal(await page.evaluate(() => JSON.parse(globalThis.localStorage.getItem('pfo-os.' + 'investment-concentration-policies.v1') || '[]').length), 2,
        'a failed concentration policy write must preserve all previously saved versions');
    assert.equal(await page.locator('#investment-concentration-policy-count').innerText(), '2',
        'failed concentration persistence must not present an unsaved version as committed');
    await page.evaluate(() => {
        globalThis.Storage.prototype.setItem = globalThis.__pfoConcentrationOriginalSetItem;
        delete globalThis.__pfoConcentrationOriginalSetItem;
    });
    process.stdout.write('PASS: concentration policy storage failures preserve the prior immutable policy history.\\n');
    process.stdout.write('PASS: users can save immutable concentration limits with no default thresholds and evaluate them against complete valued positions.\\n');

    const [policyBackupDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#export-button').click()
    ]);
    const policyBackupPath = join(temporaryDirectory, policyBackupDownload.suggestedFilename());
    await policyBackupDownload.saveAs(policyBackupPath);
    const policyBackup = JSON.parse(await readFile(policyBackupPath, 'utf8'));
    assert.equal(policyBackup.schemaVersion, 16);
    assert.equal(policyBackup.investmentAllocationPolicies.length, 3);
    assert.equal(policyBackup.investmentConcentrationPolicies.length, 2);
    assert.equal(policyBackup.investmentExposurePolicies.length, 1);
    assert.equal(policyBackup.investmentDrawdownCalendars.length, 2);
    const legacyV6Backup = JSON.parse(JSON.stringify(policyBackup));
    legacyV6Backup.schemaVersion = 6;
    delete legacyV6Backup.investmentAllocationPolicies;
    delete legacyV6Backup.investmentConcentrationPolicies;
    delete legacyV6Backup.investmentExposureClassifications;
    delete legacyV6Backup.investmentExposurePolicies;
    delete legacyV6Backup.investmentDrawdownSnapshots;
    delete legacyV6Backup.investmentDrawdownCalendars;
    // A genuine v6 backup carries no post-v6 collections; unknown
    // top-level keys are refused by name since Mission 9 sequence 8,
    // so the downgraded fixture must drop every newer collection.
    delete legacyV6Backup.investmentStatementEvidence;
    delete legacyV6Backup.familyMembers;
    delete legacyV6Backup.familyInstitutions;
    delete legacyV6Backup.familyAccounts;
    delete legacyV6Backup.familyManualHoldings;
    delete legacyV6Backup.familyLiabilities;
    delete legacyV6Backup.ledgerImportTemplates;
    delete legacyV6Backup.ledgerPendingReviewQueue;
    delete legacyV6Backup.ledgerReconciliationHistory;
    delete legacyV6Backup.investmentCorporateActions;
    delete legacyV6Backup.accountLinks;
    delete legacyV6Backup.ledgerCorrectionProposals;
    delete legacyV6Backup.ledgerReconciliationFindings;
    delete legacyV6Backup.investmentLedgerImportOutcomes;
    delete legacyV6Backup.investmentLedgerImportSessions;
    delete legacyV6Backup.ledgerReconciliationRuns;
    delete legacyV6Backup.accountConnections;
    delete legacyV6Backup.accountSyncHistory;
    delete legacyV6Backup.dashboardImportHistory;
    delete legacyV6Backup.consolidatedFamilyWealthRecords;
    delete legacyV6Backup.fireSimulationRecords;
    const legacyV6BackupPath = join(temporaryDirectory, 'pfo-os-legacy-v6-backup.json');
    await writeFile(legacyV6BackupPath, JSON.stringify(legacyV6Backup));

    const invalidLegacyPolicyBackup = JSON.parse(JSON.stringify(policyBackup));
    invalidLegacyPolicyBackup.schemaVersion = 9;
    delete invalidLegacyPolicyBackup.investmentExposurePolicies;
    delete invalidLegacyPolicyBackup.exposurePoliciesMigratedFromV9;
    // Same downgrade discipline for the v9 fixture: drop every
    // post-v9 collection so the refusal under test is the orphaned
    // exposure-policy group reference, not an unrecognised key.
    delete invalidLegacyPolicyBackup.investmentDrawdownSnapshots;
    delete invalidLegacyPolicyBackup.investmentDrawdownCalendars;
    delete invalidLegacyPolicyBackup.investmentStatementEvidence;
    delete invalidLegacyPolicyBackup.familyMembers;
    delete invalidLegacyPolicyBackup.familyInstitutions;
    delete invalidLegacyPolicyBackup.familyAccounts;
    delete invalidLegacyPolicyBackup.familyManualHoldings;
    delete invalidLegacyPolicyBackup.familyLiabilities;
    delete invalidLegacyPolicyBackup.ledgerImportTemplates;
    delete invalidLegacyPolicyBackup.ledgerPendingReviewQueue;
    delete invalidLegacyPolicyBackup.ledgerReconciliationHistory;
    delete invalidLegacyPolicyBackup.investmentCorporateActions;
    delete invalidLegacyPolicyBackup.accountLinks;
    delete invalidLegacyPolicyBackup.ledgerCorrectionProposals;
    delete invalidLegacyPolicyBackup.ledgerReconciliationFindings;
    delete invalidLegacyPolicyBackup.investmentLedgerImportOutcomes;
    delete invalidLegacyPolicyBackup.investmentLedgerImportSessions;
    delete invalidLegacyPolicyBackup.ledgerReconciliationRuns;
    delete invalidLegacyPolicyBackup.accountConnections;
    delete invalidLegacyPolicyBackup.accountSyncHistory;
    delete invalidLegacyPolicyBackup.dashboardImportHistory;
    delete invalidLegacyPolicyBackup.consolidatedFamilyWealthRecords;
    delete invalidLegacyPolicyBackup.fireSimulationRecords;
    invalidLegacyPolicyBackup.investmentExposureClassifications[0].allocations[0].groupId = 'different-group';
    const invalidLegacyPolicyBackupPath = join(temporaryDirectory, 'pfo-os-invalid-legacy-policy-backup.json');
    await writeFile(invalidLegacyPolicyBackupPath, JSON.stringify(invalidLegacyPolicyBackup));
    const invalidLegacyPolicyImport = page.locator('#import-file').setInputFiles(invalidLegacyPolicyBackupPath);
    await invalidLegacyPolicyImport;
    await page.waitForFunction(() => globalThis.document.querySelector('#toast')?.textContent.includes('invalidate existing exposure policy'));
    assert.equal(await page.evaluate(() => JSON.parse(globalThis.localStorage.getItem('pfo-os.' + 'investment-exposure-policies.v1') || '[]').length), 1,
        'a legacy backup with incompatible group references must not discard existing exposure policy history');
    assert.equal(await page.locator('#investment-exposure-policy-count').innerText(), '1',
        'an invalid legacy policy restore must leave the saved exposure policy visible');
    process.stdout.write('PASS: legacy imports that orphan exposure-policy group references are rejected before workspace writes.\\n');

    const legacyImportDialogPromise = page.waitForEvent('dialog');
    const legacyImport = page.locator('#import-file').setInputFiles(legacyV6BackupPath);
    const legacyImportDialog = await legacyImportDialogPromise;
    assert.match(legacyImportDialog.message(), /Backup import preview/);
    await legacyImportDialog.accept();
    await legacyImport;
    await page.waitForFunction(() => globalThis.document.querySelector('#toast')?.textContent.includes('Restored full workspace'));
    assert.equal(await page.evaluate(() => JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-allocation-policies.v1') || '[]').length), 3,
        'a compatible legacy v6 backup must preserve allocation policies that were not present in that backup');
    assert.equal(await page.locator('#investment-allocation-policy-count').innerText(), '3',
        'legacy restore must leave the allocation policy visible in the private dashboard');
    assert.equal(await page.evaluate(() => JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-concentration-policies.v1') || '[]').length), 2,
        'a compatible legacy v6 backup must preserve concentration policies absent from that backup');
    assert.equal(await page.locator('#investment-concentration-policy-count').innerText(), '2',
        'legacy restore must leave concentration policies visible in the private dashboard');
    assert.equal(await page.evaluate(() => JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-exposure-classifications.v1') || '[]').length), 1,
        'a compatible legacy v6 backup must preserve existing exposure classifications');
    assert.equal(await page.locator('#investment-exposure-count').innerText(), '1',
        'legacy restore must leave exposure classifications visible in the private dashboard');
    assert.equal(await page.locator('#investment-exposure-policy-count').innerText(), '1',
        'a compatible legacy backup must preserve valid exposure policy history');
    process.stdout.write('PASS: compatible legacy v6 backup import preserves allocation policy versions.\\n');

    // SQLite persistence is explicit and round-trips the full validated private workspace.
    if ((await page.locator('#workspace-label').innerText()).toLowerCase().includes('sample')) {
        await page.locator('#switch-private-button').click();
    }
    await page.locator('#database-save-button').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#toast')?.textContent.includes('Complete private workspace saved to the local SQLite database'));
    await page.locator('#database-integrity-button').click();
    await page.waitForFunction(() =>
        globalThis.document.querySelector('#database-integrity-result')?.textContent.includes('SQLite integrity check passed'));
    process.stdout.write('PASS: dashboard exposes a read-only SQLite integrity check.\\n');
    const [databaseBackupDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#database-export-backup-button').click()
    ]);
    assert.match(databaseBackupDownload.suggestedFilename(), /^pfo-os-sqlite-backup-\d{4}-\d{2}-\d{2}\.json$/,
        'SQLite backup export should use a dated JSON filename');
    const databaseBackupPath = join(temporaryDirectory, databaseBackupDownload.suggestedFilename());
    await databaseBackupDownload.saveAs(databaseBackupPath);
    const databaseBackup = JSON.parse(await readFile(databaseBackupPath, 'utf8'));
    assert.equal(databaseBackup.schemaVersion, 16, 'SQLite backup should retain the supported full-workspace schema version');
    for (const collection of ['records', 'goals', 'cashFlowEntries', 'budgets', 'historicalSnapshots', 'investmentAccounts', 'investmentInstruments', 'investmentTransactions', 'investmentValuations', 'investmentCashAccounts', 'investmentCashMovements', 'investmentCashTransfers', 'investmentCashStatements', 'investmentAllocationPolicies', 'investmentConcentrationPolicies', 'investmentExposureClassifications', 'investmentExposurePolicies', 'investmentDrawdownSnapshots', 'investmentDrawdownCalendars', 'investmentStatementEvidence', 'familyMembers', 'familyInstitutions', 'familyAccounts', 'familyManualHoldings', 'familyLiabilities', 'ledgerImportTemplates', 'ledgerPendingReviewQueue', 'ledgerReconciliationHistory', 'investmentCorporateActions', 'accountLinks', 'ledgerCorrectionProposals', 'ledgerReconciliationFindings', 'investmentLedgerImportOutcomes']) {
        assert.ok(Array.isArray(databaseBackup[collection]), `SQLite backup should include the ${collection} collection`);
    }
    const privateRecordCount = await page.evaluate(() => JSON.parse(globalThis.globalThis.localStorage.getItem('pfo-os.dashboard.private.v1') || '[]').length);
    assert.equal(databaseBackup.records.length, privateRecordCount,
        'SQLite backup should match the saved private record count rather than assume fixture data');
    const committedDatabaseWorkspace = await page.evaluate(async () => {
        const response = await globalThis.fetch('/api/v1/workspace');
        if (!response.ok) throw new Error('Could not read the committed SQLite workspace during backup verification.');
        return (await response.json()).payload;
    });
    assert.deepEqual(databaseBackup, committedDatabaseWorkspace,
        'portable JSON export must exactly match the committed SQLite snapshot across every field and nested collection');
    process.stdout.write('PASS: portable SQLite backup exactly matches the committed full workspace.\\n');
    assert.equal(databaseBackup.investmentAllocationPolicies.length, 3,
        'schema-v16 backup should include all saved allocation policy versions, including those preserved by legacy restore');
    assert.equal(databaseBackup.investmentConcentrationPolicies.length, 2,
        'schema-v16 backup should include all user-defined concentration policy versions');
    assert.equal(databaseBackup.investmentExposureClassifications.length, 1,
        'schema-v16 backup should include the weighted exposure classification history');
    assert.equal(databaseBackup.investmentDrawdownCalendars.length, 2,
        'schema-v16 backup should include the explicitly authored daily-close calendar');
    assert.deepEqual(databaseBackup.investmentDrawdownSnapshots, investmentStorage.drawdownSnapshots,
        'schema-v12 SQLite backup should preserve the manually captured drawdown observations');
    assert.equal(databaseBackup.investmentExposurePolicies.length, 1,
        'schema-v16 backup should include user-defined exposure policy history');
    // Capture the backup response the UI itself renders: the record and
    // collection totals come from its collectionCounts object
    // (scripts/dashboard/workspace-database.mjs, createOnlineBackup), so the
    // expectation follows the server instead of a hardcoded number. The
    // literal 28 below is the tripwire: it must match the collection list
    // in validateWorkspacePayload, so adding or dropping a schema-v16
    // collection fails loudly here instead of drifting silently.
    const onlineBackupResponsePromise = page.waitForResponse((response) => response.url().includes('/api/v1/database/backup') && response.request().method() === 'POST');
    await page.locator('#database-online-backup-button').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#database-integrity-result')?.textContent.includes('Verified SQLite backup created'));
    const onlineBackupResult = await (await onlineBackupResponsePromise).json();
    const onlineBackupCounts = onlineBackupResult.collectionCounts ?? {};
    const expectedBackupRecordCount = Object.values(onlineBackupCounts).reduce((sum, value) => sum + value, 0);
    const expectedBackupCollectionCount = Object.keys(onlineBackupCounts).length;
    const onlineBackupStatus = await page.locator('#database-integrity-result').innerText();
    assert.match(onlineBackupStatus, /pfo-os-sqlite-.*\.sqlite/i,
        'the dashboard should report the verified online SQLite backup filename');
    assert.match(onlineBackupStatus, new RegExp(`${expectedBackupRecordCount} records across ${expectedBackupCollectionCount} collections`, 'i'),
        'the online backup UI should report the record and collection totals from the verified backup response');
    assert.equal(expectedBackupCollectionCount, 38,
        'the verified online backup must cover 38 schema-v16 workspace collections in this smoke (33 required plus optional investmentLedgerImportSessions, ledgerReconciliationRuns and dashboardImportHistory, which the imports above populate, plus fireSimulationRecords, which the saved FIRE run above populates, plus consolidatedFamilyWealthRecords, which current payload assembly always carries — empty when no shared-ownership records exist; accountConnections and accountSyncHistory are absent because this smoke never records a connection — see collectionCounts in scripts/dashboard/workspace-database.mjs and the required list in validateWorkspacePayload)');
    assert.match(onlineBackupStatus, /\.backups/i,
        'the online backup UI should report the private backup directory');
    process.stdout.write('PASS: dashboard creates and verifies a native online SQLite backup file.\\n');


    const savedDatabaseState = await page.evaluate(() => ({
        records: JSON.parse(globalThis.globalThis.localStorage.getItem('pfo-os.dashboard.private.v1') || '[]'),
        goals: JSON.parse(globalThis.globalThis.localStorage.getItem('pfo-os.dashboard.goals.v1') || '[]'),
        cashFlow: JSON.parse(globalThis.globalThis.localStorage.getItem('pfo-os.cash-flow.v1') || '[]'),
        budgets: JSON.parse(globalThis.globalThis.localStorage.getItem('pfo-os.cash-flow-budgets.v1') || '[]'),
        history: JSON.parse(globalThis.localStorage.getItem('pfo-os.historical-snapshots.v1') || '[]'),
        investmentAccounts: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-accounts.v1') || '[]'),
        investmentInstruments: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-instruments.v1') || '[]'),
        investmentTransactions: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-transactions.v1') || '[]'),
        investmentValuations: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-valuations.v1') || '[]'),
        investmentCashAccounts: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-cash-accounts.v1') || '[]'),
        investmentCashMovements: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-cash-movements.v1') || '[]'),
        investmentCashTransfers: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-cash-transfers.v1') || '[]'),
        investmentCashStatements: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-cash-statements.v1') || '[]'),
        investmentAllocationPolicies: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-allocation-policies.v1') || '[]'),
        investmentConcentrationPolicies: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-concentration-policies.v1') || '[]'),
        investmentExposureClassifications: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-exposure-classifications.v1') || '[]'),
        investmentExposurePolicies: JSON.parse(globalThis.localStorage.getItem('pfo-os.' + 'investment-exposure-policies.v1') || '[]'),
        investmentDrawdownSnapshots: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-drawdown-snapshots.v1') || '[]'),
        investmentDrawdownCalendars: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-drawdown-calendars.v1') || '[]'),
        investmentStatementEvidence: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-statement-evidence.v1') || '[]')
    }));
    assert.equal(await page.locator('#database-restore-button').isDisabled(), false,
        'a successful SQLite save should enable database restore');
    const databaseRestoreDialogPromise = page.waitForEvent('dialog');
    await page.locator('#database-restore-button').click();
    const databaseRestoreDialog = await databaseRestoreDialogPromise;
    assert.match(databaseRestoreDialog.message(), /Backup import preview/);
    assert.match(databaseRestoreDialog.message(), /Historical snapshots:/);
    await databaseRestoreDialog.accept();
    await page.waitForFunction(() => globalThis.document.querySelector('#toast')?.textContent.includes('Restored full workspace from the local SQLite database'));
    const restoredDatabaseState = await page.evaluate(() => ({
        records: JSON.parse(globalThis.globalThis.localStorage.getItem('pfo-os.dashboard.private.v1') || '[]'),
        goals: JSON.parse(globalThis.globalThis.localStorage.getItem('pfo-os.dashboard.goals.v1') || '[]'),
        cashFlow: JSON.parse(globalThis.globalThis.localStorage.getItem('pfo-os.cash-flow.v1') || '[]'),
        budgets: JSON.parse(globalThis.globalThis.localStorage.getItem('pfo-os.cash-flow-budgets.v1') || '[]'),
        history: JSON.parse(globalThis.localStorage.getItem('pfo-os.historical-snapshots.v1') || '[]'),
        investmentAccounts: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-accounts.v1') || '[]'),
        investmentInstruments: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-instruments.v1') || '[]'),
        investmentTransactions: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-transactions.v1') || '[]'),
        investmentValuations: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-valuations.v1') || '[]'),
        investmentCashAccounts: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-cash-accounts.v1') || '[]'),
        investmentCashMovements: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-cash-movements.v1') || '[]'),
        investmentCashTransfers: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-cash-transfers.v1') || '[]'),
        investmentCashStatements: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-cash-statements.v1') || '[]'),
        investmentAllocationPolicies: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-allocation-policies.v1') || '[]'),
        investmentConcentrationPolicies: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-concentration-policies.v1') || '[]'),
        investmentExposureClassifications: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-exposure-classifications.v1') || '[]'),
        investmentExposurePolicies: JSON.parse(globalThis.localStorage.getItem('pfo-os.' + 'investment-exposure-policies.v1') || '[]'),
        investmentDrawdownSnapshots: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-drawdown-snapshots.v1') || '[]'),
        investmentDrawdownCalendars: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-drawdown-calendars.v1') || '[]'),
        investmentStatementEvidence: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-statement-evidence.v1') || '[]')
    }));
    assert.deepEqual(restoredDatabaseState, savedDatabaseState,
        'SQLite restore must exactly preserve all values, stable IDs, and nested historical records across the twenty localStorage collections compared in this round-trip (the family-registry and ledger mirrors are covered by the backup-content checks above, not by this comparison)');
    process.stdout.write('PASS: explicit SQLite save/restore exactly round-trips the twenty localStorage collections compared in this round-trip.\\n');

    // Open an isolated second browser tab with the same persisted browser baseline.
    // Its localStorage copy is deliberately isolated so it cannot see the first tab's later edit.
    const secondTabStorage = await page.evaluate(() => Object.fromEntries(
        Array.from({ length: globalThis.localStorage.length }, (_, index) => {
            const key = globalThis.localStorage.key(index);
            return [key, globalThis.localStorage.getItem(key)];
        })
    ));
    const secondTabContext = await browser.newContext();
    await secondTabContext.addInitScript((entries) => {
        if (globalThis.window !== globalThis.window.top) return;
        for (const [key, value] of Object.entries(entries)) globalThis.localStorage.setItem(key, value);
    }, secondTabStorage);
    const secondTab = await secondTabContext.newPage();
    const secondTabErrors = [];
    secondTab.on('pageerror', (error) => secondTabErrors.push(error.message));
    await secondTab.goto(baseUrl, { waitUntil: 'load' });
    if (await secondTab.locator('#switch-private-button').isVisible()) {
        await secondTab.locator('#switch-private-button').click();
    }
    await secondTab.waitForFunction(() =>
        globalThis.document.querySelector('#database-storage-status')?.textContent.includes('SQLite ready'));
    await page.locator('#investment-valuation-instrument').selectOption({ index: 0 });
    await page.locator('#investment-valuation-form [name="price"]').fill('121');
    await page.locator('#investment-valuation-form [name="asOf"]').fill('2026-11-01');
    await page.locator('#investment-valuation-form button[type="submit"]').click();
    await page.waitForFunction(() =>
        globalThis.document.querySelector('#investment-ledger-message')?.textContent.includes('Saved locally in this browser.'));
    await page.locator('#database-save-button').click();
    await page.waitForFunction(() =>
        globalThis.document.querySelector('#toast')?.textContent.includes('Complete private workspace saved to the local SQLite database'));
    await secondTab.locator('#database-save-button').click();
    await secondTab.waitForFunction(() =>
        globalThis.document.querySelector('#database-storage-status')?.textContent.includes('SQLite changed elsewhere'));
    const multiTabLatest = await page.evaluate(async () => {
        const response = await globalThis.fetch('/api/v1/workspace');
        if (!response.ok) throw new Error('Could not verify the latest SQLite snapshot after a stale second-tab save.');
        return (await response.json()).payload;
    });
    assert.equal(multiTabLatest.investmentValuations.at(-1).price.amount, 121,
        'a stale second-tab save must not overwrite the valuation committed by the first tab');
    assert.deepEqual(secondTabErrors, [], 'second browser tab should not report uncaught JavaScript errors');
    await secondTabContext.close();
    process.stdout.write('PASS: isolated second browser tab receives a stale-write conflict and cannot overwrite the latest investment valuation.\\n');

    await page.locator('#database-auto-save-button').click();
    await page.waitForFunction(() =>
        globalThis.document.querySelector('#database-auto-save-button')?.textContent.includes('Disable automatic')
        && globalThis.document.querySelector('#database-storage-status')?.textContent.includes('Automatic SQLite saves enabled'));
    await page.locator('#cash-flow-date').fill('2026-10-27');
    await page.locator('#cash-flow-type').selectOption('income');
    await page.locator('#cash-flow-category').fill('Automation test');
    await page.locator('#cash-flow-description').fill('SQLite auto-save smoke');
    await page.locator('#cash-flow-amount').fill('1234.56');
    await page.locator('#cash-flow-save').click();
    await page.waitForFunction(() =>
        globalThis.document.querySelector('#database-storage-status')?.textContent.includes('Auto-save saved to SQLite'));
    const autoSavedTransaction = await page.evaluate(async () => {
        const response = await globalThis.fetch('/api/v1/workspace');
        if (!response.ok) return false;
        const saved = await response.json();
        return saved.payload.cashFlowEntries.some((entry) => entry.description === 'SQLite auto-save smoke'
            && entry.amount === 1234.56);
    });
    assert.equal(autoSavedTransaction, true,
        'a cash-flow edit after enabling automatic persistence must reach the SQLite database');
    process.stdout.write('PASS: opt-in automatic SQLite saves persist subsequent cash-flow edits.\\n');

    // Transient failures retry automatically with bounded backoff; no second user edit is required.
    let failNextAutomaticDatabaseWrite = true;
    await page.route('**/api/v1/workspace', async (route) => {
        if (route.request().method() === 'PUT' && failNextAutomaticDatabaseWrite) {
            failNextAutomaticDatabaseWrite = false;
            await route.fulfill({
                status: 503,
                contentType: 'application/json',
                body: JSON.stringify({ error: 'Simulated temporary SQLite outage.' })
            });
            return;
        }
        await route.continue();
    });
    await page.locator('#cash-flow-date').fill('2026-10-28');
    await page.locator('#cash-flow-type').selectOption('expense');
    await page.locator('#cash-flow-category').fill('Persistence recovery');
    await page.locator('#cash-flow-description').fill('SQLite transient failure smoke');
    await page.locator('#cash-flow-amount').fill('321');
    await page.locator('#cash-flow-save').click();
    await page.waitForFunction(() =>
        globalThis.document.querySelector('#database-storage-status')?.textContent.includes('retry scheduled'));
    const browserWorkspaceAfterDatabaseFailure = await page.evaluate(() =>
        JSON.parse(globalThis.localStorage.getItem('pfo-os.cash-flow.v1') || '[]'));
    assert.ok(browserWorkspaceAfterDatabaseFailure.some((entry) =>
        entry.description === 'SQLite transient failure smoke' && entry.amount === 321),
    'a failed SQLite write must leave the already-saved browser-local transaction intact');
    const databaseWorkspaceAfterFailure = await page.evaluate(async () => {
        const response = await globalThis.fetch('/api/v1/workspace');
        if (!response.ok) throw new Error('Could not read the SQLite snapshot after simulated write failure.');
        return (await response.json()).payload;
    });
    assert.equal(databaseWorkspaceAfterFailure.cashFlowEntries.some((entry) =>
        entry.description === 'SQLite transient failure smoke'), false,
    'a rejected SQLite write must not partially persist the new transaction');

    await page.waitForFunction(() =>
        globalThis.document.querySelector('#database-storage-status')?.textContent.includes('Auto-save saved to SQLite'),
    null, { timeout: 10000 });
    const automaticallyRecoveredWorkspace = await page.evaluate(async () => {
        const response = await globalThis.fetch('/api/v1/workspace');
        if (!response.ok) throw new Error('Could not read the SQLite snapshot after automatic retry.');
        return (await response.json()).payload;
    });
    assert.ok(automaticallyRecoveredWorkspace.cashFlowEntries.some((entry) =>
        entry.description === 'SQLite transient failure smoke' && entry.amount === 321),
    'the automatic retry must persist the failed edit without requiring another user edit');
    await page.unroute('**/api/v1/workspace');
    process.stdout.write('PASS: transient SQLite failure is recovered by bounded automatic retry without another edit.\\n');

    // Repeated transient failures stop after three retries; a later user edit starts a fresh retry window.
    let failingWritesRemaining = 4;
    let failedWriteAttempts = 0;
    await page.route('**/api/v1/workspace', async (route) => {
        if (route.request().method() === 'PUT' && failingWritesRemaining > 0) {
            failingWritesRemaining -= 1;
            failedWriteAttempts += 1;
            await route.fulfill({
                status: 503,
                contentType: 'application/json',
                body: JSON.stringify({ error: 'Simulated persistent SQLite outage.' })
            });
            return;
        }
        await route.continue();
    });
    await page.locator('#cash-flow-date').fill('2026-10-29');
    await page.locator('#cash-flow-type').selectOption('expense');
    await page.locator('#cash-flow-category').fill('Persistence recovery');
    await page.locator('#cash-flow-description').fill('SQLite retry limit smoke');
    await page.locator('#cash-flow-amount').fill('654');
    await page.locator('#cash-flow-save').click();
    await page.waitForFunction(() =>
        globalThis.document.querySelector('#database-storage-status')?.textContent.includes('paused after retries'),
    null, { timeout: 20000 });
    assert.equal(failedWriteAttempts, 4, 'automatic persistence must stop after the initial attempt plus three retries');
    const browserWorkspaceAfterRetryLimit = await page.evaluate(() =>
        JSON.parse(globalThis.localStorage.getItem('pfo-os.cash-flow.v1') || '[]'));
    assert.ok(browserWorkspaceAfterRetryLimit.some((entry) =>
        entry.description === 'SQLite retry limit smoke' && entry.amount === 654),
    'retry exhaustion must not discard the browser-local transaction');

    await page.locator('#cash-flow-date').fill('2026-10-30');
    await page.locator('#cash-flow-type').selectOption('expense');
    await page.locator('#cash-flow-category').fill('Persistence recovery');
    await page.locator('#cash-flow-description').fill('SQLite retry window reset smoke');
    await page.locator('#cash-flow-amount').fill('987');
    await page.locator('#cash-flow-save').click();
    await page.waitForFunction(() =>
        globalThis.document.querySelector('#database-storage-status')?.textContent.includes('Auto-save saved to SQLite'),
    null, { timeout: 10000 });
    const recoveredDatabaseWorkspace = await page.evaluate(async () => {
        const response = await globalThis.fetch('/api/v1/workspace');
        if (!response.ok) throw new Error('Could not read the SQLite snapshot after retry-window reset.');
        return (await response.json()).payload;
    });
    for (const [description, amount] of [
        ['SQLite transient failure smoke', 321],
        ['SQLite retry limit smoke', 654],
        ['SQLite retry window reset smoke', 987]
    ]) {
        assert.ok(recoveredDatabaseWorkspace.cashFlowEntries.some((entry) =>
            entry.description === description && entry.amount === amount),
        'the successful save after retry exhaustion must persist all retained browser-local edits: ' + description);
    }
    await page.unroute('**/api/v1/workspace');
    process.stdout.write('PASS: SQLite autosave retries are bounded, preserve browser data, and reset after a later edit.\\n');

    // Simulate browser workspace data being cleared while the durable SQLite snapshot remains.
    await page.evaluate(() => {
        for (const key of ['pfo-os.dashboard.private.v1', 'pfo-os.dashboard.goals.v1', 'pfo-os.cash-flow.v1', 'pfo-os.cash-flow-budgets.v1', 'pfo-os.historical-snapshots.v1', 'pfo-os.investment-accounts.v1', 'pfo-os.investment-instruments.v1', 'pfo-os.investment-transactions.v1', 'pfo-os.investment-valuations.v1', 'pfo-os.investment-cash-accounts.v1', 'pfo-os.investment-cash-movements.v1', 'pfo-os.investment-cash-transfers.v1', 'pfo-os.investment-cash-statements.v1', 'pfo-os.investment-exposure-classifications.v1', 'pfo-os.investment-allocation-policies.v1', 'pfo-os.investment-concentration-policies.v1', 'pfo-os.' + 'investment-exposure-policies.v1', 'pfo-os.investment-drawdown-snapshots.v1', 'pfo-os.investment-drawdown-calendars.v1', 'pfo-os.investment-statement-evidence.v1', 'pfo-os.family-registry.v1', 'pfo-os.ledger-import-templates.v1', 'pfo-os.ledger-pending-review.v1', 'pfo-os.ledger-reconciliation-history.v1',
            // Every key hasBrowserWorkspaceData checks must clear, including
            // the sequence-8 collections (import history is non-empty here).
            'pfo-os.investment-corporate-actions.v1', 'pfo-os.account-links.v1', 'pfo-ledger-correction-proposals-v1',
            'pfo-os.ledger-reconciliation-findings-log.v1', 'pfo-os.investment-ledger-import-outcomes.v1',
            'pfo-os.investment-ledger-import-sessions.v1', 'pfo-os.ledger-reconciliation-runs.v1',
            'pfo-os.account-connections.v1', 'pfo-os.account-sync-history.v1', 'pfo-os.import-history.v1', 'pfo-os.fire-simulation-records.v1']) {
            globalThis.localStorage.removeItem(key);
        }
    });
    await page.reload();
    await page.waitForFunction(() => globalThis.document.querySelector('#database-storage-status')?.textContent.includes('recovery needed'));
    assert.equal(await page.locator('#database-restore-button').innerText(), 'Review database recovery',
        'a saved database snapshot with an empty browser workspace should offer recovery review');
    const databaseAfterRecoveryDetection = await page.evaluate(async () => {
        const response = await globalThis.fetch('/api/v1/workspace');
        if (!response.ok) return null;
        const saved = await response.json();
        return saved.payload.cashFlowEntries.some((entry) => entry.description === 'SQLite auto-save smoke' && entry.amount === 1234.56);
    });
    assert.equal(databaseAfterRecoveryDetection, true,
        'startup recovery detection must not auto-save an empty browser workspace over the database');
    process.stdout.write('PASS: startup recovery detection pauses automatic saves when browser data is empty.\\n');

    assert.deepEqual(pageErrors, [], 'browser should not report uncaught JavaScript errors');
    process.stdout.write('PASS: no uncaught browser JavaScript errors.\n');
    await context.close();
} catch (error) {
    process.stderr.write('FIRE planner browser smoke test failed.\n');
    // DIAGNOSTIC (temporary, PR #599): surface the failure as a CI
    // annotation so the exact assertion is readable without log access.
    const diag = String(error?.stack ?? error).split('\n').slice(0, 6).join(' | ')
        + ' actual=' + JSON.stringify(error?.actual)?.slice(0, 300)
        + ' expected=' + JSON.stringify(error?.expected)?.slice(0, 300);
    process.stdout.write('::error::DIAG-STEP24 ' + diag.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A') + '\n');
    throw error;
} finally {
    if (browser) await browser.close();
    if (server?.listening) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    if (temporaryDirectory) await rm(temporaryDirectory, { recursive: true, force: true });
}