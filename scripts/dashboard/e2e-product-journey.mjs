/**
 * Mission 7 product-journey E2E (Playwright, Chromium installed by CI).
 *
 * Runs the important user journeys through the real dashboard UI in a
 * real browser against a loopback-only server with temporary storage:
 *
 *   1. Navigation — every product area is reachable and renders.
 *   1B. Content, not just anchors — planning (sample-workspace gate,
 *      then private summary lines), obligations (empty register,
 *      alerts/calendar, disclaimer), monthly report (snapshot-first
 *      refusal, downloads disabled), Market Intelligence Lab
 *      (permitted-source copy, paid gate off, persisted counts),
 *      monitoring (refresh renders overall/backup/drill state) and
 *      distinct accessible names for their primary controls.
 *   1M. Mobile navigation disclosure (WP30-03) — at 320px and
 *      375px the Menu toggle opens the primary nav, Tab reaches
 *      its first link, Escape from inside the list closes it and
 *      returns focus to the toggle, Escape with focus elsewhere
 *      neither closes it nor steals focus, selecting a destination
 *      navigates (hash, aria-current and breadcrumb synced), closes
 *      the disclosure and returns focus to the toggle, the seven
 *      IA destinations (WP30-05B-1) are all reachable when open, a
 *      deep link to a non-default route lands with the correct
 *      aria-current and destination breadcrumb, breakpoint
 *      crossings never strand focus on a hidden control, and
 *      neither the open list nor the document overflows
 *      horizontally. No modal dialog is opened in this step, so no
 *      dialog handler is armed and no evaluate runs under one.
 *   2. Family setup — members, institutions, accounts and a manual
 *      holding are created, saved, and still there after a server
 *      restart on the same database.
 *   2P. Figure provenance (WP30-05B-2 mount, WP30-08 serve
 *      object) — the mounted provenance workspace beside Net
 *      worth: with a saved family record but no saved workspace
 *      snapshot yet, both totals are suppressed naming that cause
 *      (never ₹0), the derived badge and unknown confidence are
 *      visible without expanding anything, the
 *      drill-down opens/closes from the keyboard, and the panel
 *      does not overflow at 320/375px. No dialog is opened.
 *   2S. Research screening (WP30-05B-3) — empty criteria builder
 *      (no default set/threshold/version/universe), a synthetic
 *      two-instrument run in caller order (pass beside a
 *      zero-denominator missing, criteria version and limitations
 *      shown, not-a-recommendation rendered), then an
 *      all-or-nothing batch refusal with no partial results, and
 *      320/375px containment. No dialog is opened.
 *   2G. Goal earmarking (WP30-05B-4) — empty form (nothing
 *      prefilled), one synthetic goal/asset/earmark analysed
 *      through the real route with an unknown contribution plan
 *      (unknown is not zero), conflicts section rendered, nothing
 *      saved, and 320/375px containment. No dialog is opened.
 *   2L. Scenario lab (WP30-05B-5) — every base field blank (no
 *      prefilled return/inflation), two identical synthetic
 *      scenarios compared through the real route (exact-zero
 *      delta, caller order, disclosures + disclaimer visible),
 *      and 320/375px containment. No dialog is opened.
 *   2K. Baskets, PPF & NPS (WP30-05B-6) — no baskets recorded,
 *      what-if fields all blank with no preselected option, an
 *      empty run refused naming the missing owner assumptions,
 *      and 320/375px containment. No dialog is opened.
 *   2W. Baskets/PPF/NPS wiring (WP30-07C) — seeded synthetic
 *      basket renders drift with manual exclusion, an unmatched
 *      NPS record is named cannot-compute, a filled what-if runs
 *      and its saved run persists with owner assumptions.
 *   2V. Coverage gap (WP30-12C) — blank needs lines cannot
 *      compute naming the line, entered needs (explicit zeros)
 *      produce the gap with formula beside it, excluded-policy
 *      section present, no verdict, 320/375px containment.
 *   2X. Chat context pack (WP30-15C, after step 4) — consent
 *      surface reachable, export OFF with reason and disabled
 *      export button even after preview + consent, literal L1
 *      preview with redaction report, invalid reply quarantined,
 *      320/375px containment. No dialog is opened.
 *   2B. Ledger seeding — the synthetic ledger is seeded from the
 *      family account ids step 2 created (the ledger account ids
 *      match the family account ids here only because the seed copies
 *      them; the snapshot does NOT join on id equality).
 *   2C. Account linking (Mission 9, workstream D) — the two seeded
 *      ledger accounts are linked to their family accounts through
 *      the Account linking UI; the snapshot joins only through an
 *      explicit link, so step 5B depends on this step.
 *   3. Asset entry — a record is added through the dialog; the
 *      overview net worth updates.
 *   4. Import — a records CSV is imported through the file input.
 *   5A. Template → pending → approve → commit — an import template
 *      is created, a pending-review candidate is imported, approved
 *      and committed to the ledger.
 *   5. Portfolio — the seeded synthetic ledger renders in the
 *      portfolio overview and in the asset-class views, now with the
 *      committed transaction (equity 15 units).
 *   5B. Portfolio snapshot — the canonical snapshot is built for
 *      2026-11-30 and its verified net worth is checked against the
 *      hand-computed figure; the manual holding is excluded and
 *      disclosed (its asset class has no canonical mapping).
 *   5C. Account connections — a fixture connection is imported,
 *      transitioned disconnected → connecting → connected, and a
 *      sync run is recorded; no live credentials exist anywhere.
 *   5D. Reconcile — statement evidence matching the committed
 *      transaction and the post-commit holdings is imported, the
 *      workspace is saved to SQLite, and the server runs and
 *      persists both reconciliations (history included, no
 *      duplicate recording).
 *   5E. Corporate actions (Mission 9, C1) — history view, add form,
 *      JSON import, review transitions, validation preview with
 *      before/after and refusals, export; a 2-for-1 split, a dividend
 *      and its correction, a refused 3-for-1 split, and an unmodelled
 *      rights event are exercised against the seeded ledger, and the
 *      ledger is verified unchanged afterwards.
 *   5F. Ledger import (Mission 9, sequence 2b) — a canonical CSV
 *      with two valid rows, an invalid row and a duplicate of a
 *      committed transaction is previewed as a persisted session,
 *      one valid row is approved and partially committed, the page
 *      reloads, the session is found resumable in import history,
 *      and resume commits the remaining row without duplicating
 *      the first.
 *   5G. Reconciliation loop (Mission 9, sequence 3) — a missing
 *      dividend statement row is reconciled on the server, a
 *      correction proposal is generated from the finding, approved
 *      and applied in Correction proposals, and a re-run shows the
 *      row matched (resolved).
 *   5H. Transaction lifecycle (Mission 9, sequence 6/7) — a manual
 *      Deposit and a manual Transfer are recorded through the
 *      transaction form; history shows cash-only, source →
 *      destination and manual provenance, and the import-status
 *      report summarizes the sequence-2 session.
 *   5I. Financial intelligence shell (Mission 10, J) — the eight
 *      decision-support cards render with honest unavailable
 *      states, and a provider registered through the documented
 *      event renders its figure with basis, freshness, warning
 *      and drill-down.
 *   5J. Monthly report — after the 5B snapshot, a wrong report month
 *      is refused by name and the valuation month generates a report
 *      whose summary carries the verified net worth, disclosed
 *      missing data and drill-downs; downloads enable only then.
 *   6. FIRE planner, compare scenarios and simulator — blank required
 *      assumptions (ruling 7A) are asserted before explicit fills,
 *      including after a reload; nothing is prefilled or restored.
 *      Compare/simulator results assert their assumption echoes,
 *      per-scenario figures, status wording and no-ranking notes,
 *      distinct Scenario A/B/C accessible names, and 320px wrapping
 *      (no panel or document horizontal overflow) for planning,
 *      obligations, monthly report, Lab, monitoring and FIRE.
 *   7. Reports — a standalone report downloads with no scripts.
 *   8. Audit & backup — a verified workspace backup is created, a
 *      backtesting backup is created through the real workspace,
 *      listed, and restored through the two-step UI; a JSON workspace
 *      export is then checked for the three new v15 collections and
 *      restored through the file input, and the entries survive.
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
 * without a browser. On failure the temporary directory is kept and
 * its path is printed to stderr, so CI can upload it as an artifact;
 * a passing run removes it.
 */
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { URL } from 'node:url';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { createRequire } from 'node:module';
import { once } from 'node:events';
import { createResearchWatchlistStore } from './research-provenance.mjs';
import { createDashboardServer } from './serve.mjs';
import { armConfirmDialog, armRestorePreview, createSmokeTracker, expectElementText, expectToast } from './smoke-harness.mjs';

import { BacktestDatasetWorkspace } from '../../packages/backtesting/dist/index.js';

const tracker = createSmokeTracker('Product journey (browser)');

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const OPERATOR_TOKEN = 'e2e-product-journey-' + 'x'.repeat(32);
const NAV_TARGETS = [
    '#overview', '#onboarding-checklist', '#financial-intelligence', '#family-setup', '#net-worth-view', '#figure-provenance', '#records', '#historical-snapshots',
    '#investment-portfolio-overview', '#consolidated-performance', '#asset-class-mutual-funds', '#asset-class-indian-equities',
    '#asset-class-fixed-income-retirement', '#asset-class-real-estate', '#family-wealth', '#shared-ownership',
    '#investment-ledger', '#investment-cash-ledger', '#investment-allocation-workspace',
    '#investment-exposure-workspace', '#investment-exposure-policy-workspace',
    '#investment-drawdown-calendar', '#investment-period-comparison', '#investment-performance', '#tax-lots', '#smallcase-ppf-nps',
    '#instrument-classification-workspace', '#research-screening',
    '#fire-planner', '#fire-simulator', '#goal-tracker', '#goal-earmarking', '#scenario-lab', '#cash-flow', '#loan-calculator', '#return-risk-analysis',
    '#growth-projection', '#cagr-calculator', '#tax-estimator', '#research',
    '#backtesting-datasets', '#backtesting-runs', '#backtesting-run-history', '#paper-portfolio',
    '#investment-statement-reconciliation', '#ledger-reconciliation-findings-log',
    '#ledger-correction-proposals', '#ledger-import-templates', '#ledger-import', '#ledger-pending-review',
    '#ledger-reconciliation-history', '#ledger-finding-evidence', '#investment-corporate-actions', '#investment-portfolio-snapshot', '#account-connections',
    '#account-linking', '#import-management', '#obligations-register', '#coverage-gap', '#illiquid-assets', '#planning',
    '#portfolio-risk', '#monthly-report', '#reports', '#audit-backup', '#context-pack', '#database-storage', '#settings',
];

// Synthetic ledger fixtures, seeded in step 2B from the family
// account ids step 2 creates (the ledger account ids match the family
// account ids here only because the seed copies them; the snapshot
// joins ONLY through an explicit account link, created in step 2C —
// id equality is not a join). Amounts are
// integer rupees; valuations use the CURRENT ledger shape
// { instrumentId, price: { amount, currency }, asOf, recordedAt,
//   sourceType, sourceName } — the older { id, price: number, date }
// shape fails the dashboard validator.
const LEDGER_INSTRUMENTS = [
    { id: 'e2e-instrument-equity', name: 'Synthetic equity', type: 'Equity', currency: 'INR' },
    { id: 'e2e-instrument-fund', name: 'Synthetic index fund', type: 'MutualFund', currency: 'INR' },
];
const LEDGER_VALUATIONS = [
    { instrumentId: 'e2e-instrument-equity', price: { amount: 2200, currency: 'INR' },
        asOf: '2026-11-30T00:00:00.000Z', recordedAt: '2026-11-30T00:00:00.000Z',
        sourceType: 'manual', sourceName: 'Synthetic test valuation' },
    { instrumentId: 'e2e-instrument-fund', price: { amount: 1100, currency: 'INR' },
        asOf: '2026-11-30T00:00:00.000Z', recordedAt: '2026-11-30T00:00:00.000Z',
        sourceType: 'manual', sourceName: 'Synthetic test valuation' },
];
// The fund is a MutualFund: its asset class is never assumed. This
// exposure classification pins it to equity-mutual-fund so the
// snapshot can classify the position.
const LEDGER_FUND_CLASSIFICATIONS = [
    { id: 'e2e-class-fund', instrumentId: 'e2e-instrument-fund', dimensionId: 'asset-class',
        dimensionName: 'Asset class', effectiveFrom: '2026-10-01',
        recordedAt: '2026-10-02T00:00:00.000Z', sourceType: 'manual',
        sourceName: 'Synthetic test classification',
        allocations: [{ groupId: 'equity-mutual-fund', groupName: 'Equity mutual fund', weightPercent: 100 }] },
];
// Expected verified snapshot net worth (rupees, as of 2026-11-30):
// holdings 15 × 2,200 + 50 × 1,100 = 88,000; cash 39,500 + 0 =
// 39,500 (account 1: 70,000 opening − 20,000 e2e-tx-1 − 10,500
// e2e-tx-3; account 2: 50,000 opening − 50,000 e2e-tx-2). The manual
// holding (E2E test flat) is excluded: its asset class 'Real estate'
// has no canonical mapping, so it is never silently included.
const EXPECTED_SNAPSHOT_NET_WORTH = '₹1,27,500.00';
// Statement evidence for step 5D: the transactions statement matches
// the committed e2e-tx-3 exactly; the holdings statement matches the
// post-commit quantities of the savings account (equity 15). Both
// statements must reconcile cleanly.
const EVIDENCE = (savingsId) => ([
    { id: 'e2e-evidence-transactions', kind: 'transactions', accountId: savingsId, currency: 'INR',
        periodStart: '2026-11-01T00:00:00.000Z', periodEnd: '2026-11-30T23:59:59.999Z',
        statementAsOf: '2026-11-30T00:00:00.000Z', recordedAt: '2026-12-01T00:00:00.000Z',
        sourceName: 'E2E broker statement',
        rows: [{ sourceRowId: 'e2e-row-1', effectiveAt: '2026-11-15T00:00:00.000Z',
            instrumentId: 'e2e-instrument-equity', type: 'Purchase',
            cashAmount: { amount: -10500, currency: 'INR' }, quantity: 5,
            unitPrice: { amount: 2100, currency: 'INR' }, externalReference: 'SYN-REF-3' }] },
    { id: 'e2e-evidence-holdings', kind: 'holdings', accountId: savingsId, currency: 'INR',
        periodStart: '2026-11-01T00:00:00.000Z', periodEnd: '2026-11-30T23:59:59.999Z',
        statementAsOf: '2026-11-30T00:00:00.000Z', recordedAt: '2026-12-01T00:00:00.000Z',
        sourceName: 'E2E broker statement',
        rows: [{ sourceRowId: 'e2e-holding-1', instrumentId: 'e2e-instrument-equity', quantity: 15 }] },
]);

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

// Corporate-action evidence for step 5E (Mission 9, C1): full stored
// records, exactly as the UI import validates them — canonical ISO
// timestamps, history starting with `created` at recordedAt, and
// evidenceKind derived from the source (exchange + evidence id =
// verified). availableAt must not be later than recordedAt. The
// seeded ledger behind the preview is equity 15 units (10 @ ₹2,000
// + 5 @ ₹2,100, cost basis ₹30,500): a 2-for-1 split restates it to
// 30 shares at the same cost basis, a ₹5/share dividend credits
// ₹75.00, and a 3-for-1 split is refused (₹2,000 / 3 is not whole
// paise).
const CA_IMPORT_BATCH = [
    { id: 'e2e-evidence-div-1', eventId: 'e2e-event-div-equity', instrumentId: 'e2e-instrument-equity',
        type: 'dividend', effectiveAt: '2026-11-25T00:00:00.000Z', availableAt: '2026-11-25T00:00:00.000Z',
        recordedAt: '2026-11-25T00:00:00.000Z', sourceKind: 'exchange', sourceEvidenceId: 'E2E-EXCH-DIV-1',
        amountPerShareMinorUnits: 500, validationStatus: 'pending', evidenceKind: 'verified',
        history: [{ action: 'created', at: '2026-11-25T00:00:00.000Z', by: 'E2E' }] },
    { id: 'e2e-evidence-rights-1', eventId: 'e2e-event-rights-equity', instrumentId: 'e2e-instrument-equity',
        type: 'rights', effectiveAt: '2026-11-25T00:00:00.000Z', availableAt: '2026-11-25T00:00:00.000Z',
        recordedAt: '2026-11-25T00:00:00.000Z', sourceKind: 'exchange', sourceEvidenceId: 'E2E-EXCH-RIGHTS-1',
        validationStatus: 'pending', evidenceKind: 'verified',
        history: [{ action: 'created', at: '2026-11-25T00:00:00.000Z', by: 'E2E' }] },
    { id: 'e2e-evidence-split3-1', eventId: 'e2e-event-split3-equity', instrumentId: 'e2e-instrument-equity',
        type: 'split', factor: 3, effectiveAt: '2026-11-26T00:00:00.000Z', availableAt: '2026-11-26T00:00:00.000Z',
        recordedAt: '2026-11-26T00:00:00.000Z', sourceKind: 'exchange', sourceEvidenceId: 'E2E-EXCH-SPLIT3-1',
        validationStatus: 'pending', evidenceKind: 'verified',
        history: [{ action: 'created', at: '2026-11-26T00:00:00.000Z', by: 'E2E' }] },
];
// The dividend correction: same event, later recorded date, ₹6/share.
const CA_DIVIDEND_CORRECTION = {
    id: 'e2e-evidence-div-2', eventId: 'e2e-event-div-equity', instrumentId: 'e2e-instrument-equity',
    type: 'dividend', effectiveAt: '2026-11-25T00:00:00.000Z', availableAt: '2026-11-26T00:00:00.000Z',
    recordedAt: '2026-11-26T00:00:00.000Z', sourceKind: 'exchange', sourceEvidenceId: 'E2E-EXCH-DIV-1',
    amountPerShareMinorUnits: 600, validationStatus: 'pending', evidenceKind: 'verified',
    history: [{ action: 'created', at: '2026-11-26T00:00:00.000Z', by: 'E2E' }],
};
// A bonus record without its factor: bonus is applicable since Mission 10 C,
// but a factorless bonus must fail closed (factor = additional shares per 1 held).
const CA_BONUS_RECORD = {
    id: 'e2e-evidence-bonus-1', eventId: 'e2e-event-bonus-equity', instrumentId: 'e2e-instrument-equity',
    type: 'bonus', effectiveAt: '2026-11-25T00:00:00.000Z', availableAt: '2026-11-25T00:00:00.000Z',
    recordedAt: '2026-11-25T00:00:00.000Z', sourceKind: 'exchange', sourceEvidenceId: 'E2E-EXCH-BONUS-1',
    validationStatus: 'pending', evidenceKind: 'verified',
    history: [{ action: 'created', at: '2026-11-25T00:00:00.000Z', by: 'E2E' }],
};

let server;
let browser;
let page;
let temporaryDirectory;
let backtestWorkspace;
let backtestOptions;
let pageErrors = [];
let pageDiagnostics = { consoleErrors: [], failedRequests: [] };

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
    const errors = [];
    page.on('pageerror', (error) => {
        if (error.message.includes("document is sandboxed and lacks the 'allow-same-origin' flag")) return;
        errors.push(error.message);
    });
    return errors;
}

// Browser-side diagnostics for failure evidence only: console errors and
// failed requests are recorded, never asserted. On a journey failure the
// catch block writes them (plus a screenshot and the DOM) into the
// temporary directory, which CI uploads as product-journey-evidence.
// A failed module load shows up in failedRequests; a module that
// evaluates with an error shows up in consoleErrors or pageErrors.
function trackPageDiagnostics(page) {
    const consoleErrors = [];
    const failedRequests = [];
    page.on('console', (message) => {
        if (message.type() === 'error') consoleErrors.push(message.text());
    });
    page.on('requestfailed', (request) => {
        failedRequests.push(request.url() + ' :: ' + (request.failure()?.errorText ?? 'unknown failure'));
    });
    return { consoleErrors, failedRequests };
}

function assertNoPageErrors(pageErrors, step) {
    assert.deepEqual(pageErrors, [], 'no page errors during ' + step + ' (got: ' + pageErrors.join(' | ') + ')');
}

// Ruling 7A: assumption fields start empty. Assert blank BEFORE any
// fill/copy in the segment (a fill first would overwrite and hide a
// prefill), and again after a real reload — fragment-only navigation
// does not clear inputs typed earlier in the run.
const FIRE_PLANNER_ASSUMPTION_FIELDS = ['fire-return', 'fire-inflation', 'fire-withdrawal'];
const FIRE_COMPARE_ASSUMPTION_FIELDS = ['a', 'b', 'c'].flatMap((key) =>
    ['contribution', 'return', 'inflation', 'withdrawal'].map((field) => `fire-compare-${key}-${field}`));
const FIRE_SIMULATOR_REQUIRED_FIELDS = [
    'firesim-age', 'firesim-growth', 'firesim-return', 'firesim-inflation',
    'firesim-expenses', 'firesim-withdrawal', 'firesim-target-age', 'firesim-life-age'
];
const FIRE_SIMULATOR_EXPLICIT_FIELDS = [
    'firesim-mc-volatility',
    'firesim-scenario-a-name', 'firesim-scenario-a-return', 'firesim-scenario-a-inflation',
    'firesim-scenario-b-name', 'firesim-scenario-b-return', 'firesim-scenario-b-inflation'
];

async function assertBlankFields(ids, context) {
    for (const id of ids) {
        assert.equal(await page.locator(`#${id}`).inputValue(), '',
            `${context}: #${id} must start empty, never prefilled (ruling 7A)`);
    }
}

async function fillFields(values) {
    for (const [id, value] of Object.entries(values)) {
        await page.locator(`#${id}`).fill(value);
    }
}

// Read one corporate-action history row's cells by event id (and
// detail text when several records share the event, e.g. a
// correction). Returns null when no such row exists; the columns are
// Event, Instrument, Type, Effective, Detail, Status, Evidence,
// Application, Latest note, Review.
async function corporateActionRow(eventId, detail) {
    return page.evaluate(({ eventId, detail }) => {
        const rows = [...globalThis.document.querySelectorAll('#investment-corporate-actions-rows tr')];
        const row = rows.find((candidate) => candidate.textContent.includes(eventId)
            && (detail === undefined || candidate.textContent.includes(detail)));
        if (!row) return null;
        const cells = [...row.querySelectorAll('td')].map((cell) => cell.textContent);
        return { event: cells[0], instrument: cells[1], type: cells[2], effective: cells[3],
            detail: cells[4], status: cells[5], evidence: cells[6], application: cells[7],
            note: cells[8], review: cells[9] };
    }, { eventId, detail });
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

    // The server closes the workspace it was given when it stops
    // (serve.mjs closes the injected backtestWorkspace on server
    // close), so a restarted server must get a freshly opened workspace
    // on the same catalog. Reusing the closed object makes every
    // dataset call answer 500 — the background 500s from
    // /api/v1/backtesting/datasets after the step-2 restart — and
    // step 8's managed backup creation fails the same way. Re-opening
    // re-attaches to the existing catalog; the imported dataset is
    // still there (verified by a server-level reproduction).
    function reopenBacktestWorkspace() {
        backtestWorkspace = BacktestDatasetWorkspace.open({
            env: {
                PFO_BACKTEST_CATALOG_PATH: join(storageRoot, 'catalog', 'catalog.sqlite'),
                PFO_BACKTEST_ARTIFACT_DIRECTORY: join(storageRoot, 'artifacts'),
            },
            repositoryRoot: process.cwd(),
        });
        backtestOptions = {
            backtestWorkspace,
            backtestBackupDirectory: backupDirectory,
            restoreBacktestBackup: makeRestoreBacktestBackup(storageRoot, backupDirectory),
        };
    }

    let baseUrl = await startServer(databasePath, {
        ...backtestOptions,
        workforceStorePath: join(temporaryDirectory, 'workforce.json'),
        committeeStorePath: join(temporaryDirectory, 'committee.json'),
        automationStorePath: join(temporaryDirectory, 'automation.json'),
        researchWatchlistStore: createResearchWatchlistStore(join(temporaryDirectory, 'watchlist.json')),
    });
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ acceptDownloads: true });
    page = await context.newPage();
    pageErrors = trackPageErrors(page);
    pageDiagnostics = trackPageDiagnostics(page);
    tracker.diagnostics(() => [
        'url: ' + page.url(),
        ...pageErrors.map((entry) => 'pageerror: ' + entry),
        ...pageDiagnostics.consoleErrors.map((entry) => 'console: ' + entry),
        ...pageDiagnostics.failedRequests.map((entry) => 'requestfailed: ' + entry),
    ]);

    tracker.step('1. navigation');
    // 1. Navigation: every product area renders.
    // Wait for the load event and then for rendered content, not networkidle:
    // the dashboard loads 19 module scripts plus several load-time API calls,
    // and networkidle timed out in CI on PR #505 (runs 46614535706 and
    // 46631692102) even though every request completes in milliseconds.
    // Playwright likewise discourages networkidle as a readiness signal.
    // The locator assertions below still verify the rendered content.
    await page.goto(baseUrl, { waitUntil: 'load' });
    await page.locator('#operator-auth-login').waitFor({ state: 'attached' });
    assert.equal(await page.locator('#operator-auth-login').isHidden(), true,
        'with the gate off there is no login form');
    // Synthetic fixtures in a separate browser page, same disposable local API.
    const desk = await context.newPage();
    try {
        await desk.setViewportSize({ width: 375, height: 800 });
        await desk.goto(baseUrl + '#research');
        await desk.locator('#review-desk > summary').click();
        for (const [control, expected] of [
            ['committee', 'No committee runs recorded.'],
            ['jobs', 'No automation jobs configured.'],
            ['watch', 'Watchlist is empty.'],
        ]) {
            await desk.locator('#review-' + control).click();
            await desk.locator('#review-result').getByText(expected).waitFor({ timeout: 5000 });
        }
        await desk.getByText('Check an automation draft', { exact: true }).click();
        const jobForm = desk.locator('#review-draft');
        await jobForm.locator('textarea').fill(JSON.stringify({
            jobId: 'synthetic.draft', workflowKind: 'freshness',
            schedule: { kind: 'interval', everyMinutes: 60, anchorAt: '2026-12-28T03:00:00.000Z' },
            overlapPolicy: 'skip', misfirePolicy: 'run-once',
            retry: { maxAttempts: 2, baseDelayMs: 60000, maxDelayMs: 600000 }, input: { maxAgeHours: 24 },
        }));
        await jobForm.locator('button').click();
        await jobForm.getByText(/Valid definition for synthetic.draft/).waitFor({ timeout: 5000 });
        await desk.locator('#review-jobs').click();
        await desk.locator('#review-result').getByText('No automation jobs configured.').waitFor({ timeout: 5000 });
        await desk.getByText('Submit a committee brief', { exact: true }).click();
        const brief = desk.locator('#review-brief');
        await brief.locator('[name=run]').fill('synthetic_review');
        await brief.locator('[name=brief]').setInputFiles({
            name: 'synthetic-brief.json', mimeType: 'application/json',
            buffer: Buffer.from(JSON.stringify({
                subject: { instrumentId: 'example-ltd', label: 'Example Ltd' },
                question: 'Is the synthetic evidence sufficient?',
                asOf: '2026-12-28T03:00:00.000Z',
                evidence: [{ id: 'ev-1', kind: 'fact', label: 'Synthetic results',
                    sourceRef: 'annual-report', asOf: '2026-12-01T00:00:00.000Z' }],
                assumptions: [],
            })),
        });
        await brief.locator('button').click();
        await desk.getByText(/defer-insufficient-data/).first().waitFor({ timeout: 5000 });
        await desk.locator('#review-committee').click();
        await desk.getByText('Review tasks', { exact: true }).click();
        await desk.getByText('Committee run synthetic_review').waitFor({ timeout: 5000 });
        await desk.getByText('Add a watchlist entry', { exact: true }).click();
        const add = desk.locator('#review-add');
        for (const [key, value] of Object.entries({
            instrument: 'instrument-1', company: 'Synthetic Industries', author: 'Test operator',
            reason: 'Synthetic review only', review: '2099-01-01T12:00',
        })) await add.locator('[name=' + key + ']').fill(value);
        await add.locator('button').click();
        await desk.locator('#review-result').getByText(/Synthetic Industries/).waitFor({ timeout: 5000 });
        const records = desk.locator('#review-result');
        for (const [action, note] of [['Create thesis', 'Synthetic initial'], ['Revise thesis', 'Synthetic update']]) {
            await records.getByText(action, { exact: true }).click();
            await records.getByLabel('Recorded by').fill('Synthetic reviewer');
            await records.getByLabel(/Assumptions/).fill(note);
            await records.getByLabel('Change note').fill(note);
            await records.getByRole('button', { name: 'Save revision' }).click();
            await records.locator('p').filter({ hasText: note }).first().waitFor({ timeout: 5000 });
        }
        assert.equal(await records.locator('p').filter({ hasText: 'no-verified-facts' }).count(), 2);
        await records.getByText('Archive entry', { exact: true }).click();
        await records.getByLabel('Archive reason').fill('Synthetic closure');
        await records.getByRole('button', { name: 'Confirm archive' }).click();
        await records.getByText('Archived / Synthetic closure', { exact: true }).waitFor({ timeout: 5000 });
        assert.equal(await records.getByText('Revise thesis', { exact: true }).count(), 0);
        assert.equal(await desk.locator('#review-desk').evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
        await desk.getByText('Check source provenance', { exact: true }).click();
        const uploaded = await desk.request.post(baseUrl + 'api/v1/research/source-documents', {
            headers: { Origin: new URL(baseUrl).origin },
            data: { adapter: 'owner-document', document: {
                id: 'doc-1', sourceLabel: 'Owner upload', publishedAt: '2026-01-15T00:00:00.000Z',
                title: 'Synthetic Industries update', body: 'Synthetic Industries review.',
            } },
        });
        assert.equal(uploaded.status(), 201);
        const assessment = {
            documents: (await uploaded.json()).documents,
            instrumentMappings: [{ instrumentId: 'instrument-1', ticker: 'SYN', companyName: 'Synthetic Industries', aliases: [] }],
            policy: { asOf: '2026-01-20T00:00:00.000Z', maxAgeDays: 30, expectedCurrency: 'INR' },
        };
        const source = desk.locator('#review-source');
        await source.locator('input').setInputFiles({
            name: 'assessment.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(assessment)),
        });
        await source.locator('button').click();
        await source.getByText(/Owner upload.*fresh/).waitFor({ timeout: 5000 });
        tracker.step('2Y. automation timer wiring');
        // 2Y. WP30-17B: hourly allowlist timer surface in the
        // review desk — running state, next tick (start + 1h, no
        // start-up burst), missed/refused/dead-letter lines,
        // persisted pause/resume, manual tick retained. Timer
        // cadence itself is proven by fake-clock package tests,
        // never by waiting an hour here.
        await desk.locator('#review-jobs').click();
        await desk.locator('#review-result').getByText(/Automation timer running \/ every 3600s/)
            .waitFor({ timeout: 5000 });
        await desk.locator('#review-result').getByText(/snapshot prompt-only, no automatic capture/)
            .waitFor({ timeout: 5000 });
        await desk.locator('#review-result').getByText(/Last timer tick: none yet \/ next timer tick:/)
            .waitFor({ timeout: 5000 });
        await desk.locator('#review-result').getByText('Missed while off or paused: none reported.')
            .waitFor({ timeout: 5000 });
        await desk.locator('#review-result').getByText('Dead-letter runs: none.')
            .waitFor({ timeout: 5000 });
        await desk.getByText('Pause timer', { exact: true }).click();
        await desk.locator('#review-result').getByText(/Timer paused\. The pause persists across restart\./)
            .waitFor({ timeout: 5000 });
        await desk.getByText('Resume timer', { exact: true }).click();
        await desk.locator('#review-result').getByText(/Timer resumed\. First tick 1h after resume/)
            .waitFor({ timeout: 5000 });
        await desk.getByText('Run manual tick now', { exact: true }).click();
        await desk.locator('#review-result').getByText(/Manual tick complete: 0 executed/)
            .waitFor({ timeout: 5000 });
        for (const width of [375, 320]) {
            await desk.setViewportSize({ width, height: 800 });
            assert.equal(await desk.locator('#review-desk').evaluate(node =>
                node.scrollWidth <= node.clientWidth + 1), true,
                'review desk timer surface does not overflow at ' + width + 'px');
            assert.equal(await desk.getByRole('button', { name: 'Menu', exact: true }).count(), 1,
                'exactly one Menu toggle at ' + width + 'px');
        }
        await desk.setViewportSize({ width: 375, height: 800 });
        assertNoPageErrors(pageErrors, 'automation timer wiring');

        // Exercise the pause UI with a synthetic job, without scheduling work.
        let paused = false;
        await desk.route('**/api/v1/automation/jobs', route => route.fulfill({ json: {
            jobs: [{ definition: { jobId: 'fixture', workflowKind: 'freshness' }, status: paused ? 'paused' : 'active' }],
        } }));
        await desk.route('**/api/v1/automation/jobs/fixture/pause', route => {
            paused = route.request().method() === 'POST';
            return route.fulfill({ json: { job: { status: 'paused' } } });
        });
        await desk.locator('#review-jobs').click();
        await desk.getByText('Pause job', { exact: true }).click();
        await desk.getByText('Paused fixture', { exact: true }).waitFor({ timeout: 5000 });
        assert.equal(paused, true);
        await desk.route('**/api/v1/automation/jobs', route => route.fulfill({ status: 401, json: {} }));
        await desk.locator('#review-jobs').click();
        await desk.locator('#review-result').getByText(/Sign in/).waitFor({ timeout: 5000 });
        await desk.locator('#paper-guide > summary').click();
        const guide = desk.locator('#paper-guide-form');
        const draft = desk.locator('#paper-portfolio-create-request');
        await guide.locator('input[type=file]').setInputFiles({
            name: 'synthetic.json', mimeType: 'application/json', buffer: Buffer.from(await draft.inputValue()),
        });
        await guide.locator('[name=account]').fill('synthetic-guide');
        await guide.locator('[name=capital]').fill('1000000');
        await guide.locator('button').click();
        await guide.getByText(/Prepared synthetic-guide/).waitFor({ timeout: 5000 });
        assert.equal(JSON.parse(await draft.inputValue()).paperAccountId, 'synthetic-guide');
    } finally {
        await desk.close();
    }
    for (const target of NAV_TARGETS) {
        const section = page.locator(target);
        assert.equal(await section.count(), 1, 'section ' + target + ' must exist');
    }
    // Editors content: planning and obligations sections render their
    // headings and explanatory copy, not just empty shells.
    assert.match(await page.locator('#planning-heading').textContent(), /Goals, budget/);
    assert.match(await page.locator('#planning .cash-flow-intro').textContent(), /unavailable data is stated/);
    assert.match(await page.locator('#obligations-register-heading').textContent(), /Insurance, nominations/);
    assert.match(await page.locator('#obligations-register').textContent(), /Nothing is inferred/);

    tracker.step('1B. planning/obligations/monthly/Lab/monitoring content');
    // 1B. Content assertions for the editors/reporting/Lab/monitoring
    // panels: dynamic empty/gated states and explanatory copy, not
    // just section anchors. Still in the sample workspace here.
    await page.waitForFunction(() => globalThis.document.querySelector('#planning-summary')
        ?.textContent.includes('available only in the loopback-only private workspace'));
    assert.match(await page.locator('#planning').innerText(), /Record EMI \/ SIP forecast rule/);
    assert.match(await page.locator('#planning').innerText(), /Link allocation to a goal/);
    assert.match(await page.locator('#planning').innerText(), /no return assumed/);
    assert.equal(await page.locator('#planning-rule-label').isDisabled(), true,
        'planning forms stay disabled in the sample workspace');
    assert.equal(await page.getByRole('button', { name: 'Record rule', exact: true }).count(), 1);
    assert.equal(await page.getByRole('button', { name: 'Save allocation', exact: true }).count(), 1);

    await page.waitForFunction(() => globalThis.document.querySelector('#obligations-register-summary')
        ?.textContent.includes('active policies'));
    assert.match(await page.locator('#obligations-register-summary').innerText(),
        /0 active policies · cover ₹0 · annualised premium ₹0 · 0 without a nominee recorded/);
    assert.match(await page.locator('#obligations-alert-rows').innerText(),
        /No local alerts from recorded dates\./);
    assert.match(await page.locator('#obligations-calendar-rows').innerText(),
        /No obligations due in the next 90 days from recorded dates\./);
    assert.match(await page.locator('#insurance-policy-rows').innerText(), /No insurance policies recorded yet\./);
    assert.match(await page.locator('#estate-nomination-rows').innerText(),
        /No estate nomination records yet\./);
    assert.match(await page.locator('#family-obligation-rows').innerText(),
        /No obligations recorded yet\./);
    assert.match(await page.locator('#obligations-register-message').innerText(),
        /not legal advice and do not create, change or validate any legal instrument/);
    for (const name of ['Add policy', 'Add nomination record', 'Add obligation']) {
        assert.equal(await page.getByRole('button', { name, exact: true }).count(), 1,
            'obligations control must have a distinct accessible name: ' + name);
    }
    for (const name of ['Insurance policy notes', 'Estate nomination notes', 'Obligation notes']) {
        assert.equal(await page.getByLabel(name, { exact: true }).count(), 1,
            'obligations notes fields must be distinguishable: ' + name);
    }

    assert.match(await page.locator('#monthly-report-heading').innerText(),
        /Monthly family-office report/);
    assert.match(await page.locator('#monthly-report').innerText(),
        /sections without data are disclosed as missing, never filled in/);
    assert.match(await page.locator('#monthly-report').innerText(), /Dated · missing data disclosed/);
    assert.equal(await page.locator('#monthly-report-download-html').isDisabled(), true,
        'monthly HTML download stays disabled before a report is generated');
    assert.equal(await page.locator('#monthly-report-download-csv').isDisabled(), true,
        'monthly CSV download stays disabled before a report is generated');
    assert.equal(await page.getByRole('button', { name: 'Generate monthly report', exact: true }).count(), 1);
    await page.locator('#monthly-report-generate').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#monthly-report-status')
        ?.textContent.includes('Build a portfolio snapshot first'));
    assert.equal(await page.locator('#monthly-report-summary li').count(), 0,
        'no monthly summary is invented before a snapshot exists');

    assert.match(await page.locator('#market-intelligence-lab').innerText(), /Market Intelligence Lab/);
    assert.match(await page.locator('#market-intelligence-lab').innerText(),
        /Permitted sources only[\s\S]*no scraping, no private messages, no orders/);
    assert.match(await page.locator('#market-intelligence-lab').innerText(),
        /Synthetic fixtures are labelled demo data/);
    await page.waitForFunction(() => globalThis.document.querySelector('#market-lab-gate-status')
        ?.textContent.includes('Paid activation off'));
    assert.match(await page.locator('#market-lab-gate-status').innerText(),
        /Selection alone never activates/);
    await page.waitForFunction(() => globalThis.document.querySelector('#market-lab-status')
        ?.textContent.includes('advisory only'));
    assert.match(await page.locator('#market-lab-status').innerText(),
        /0 permitted document\(s\), 0 active source consent\(s\) of 0 recorded, 0 research document\(s\), 0 idea\(s\), 0 synthetic demo run\(s\) persisted locally/);
    assert.match(await page.locator('#market-intelligence-lab').innerText(),
        /No source consent recorded: licensed-feed, RSS, official-filing, X and Telegram ingestion is refused until consent is captured/);
    assert.match(await page.locator('#market-lab-ticker').innerText(), /SYNALPHA[\s\S]*SYNBETA/);
    assert.equal(await page.getByRole('button', { name: 'Run synthetic analysis', exact: true }).count(), 1);
    assert.equal(await page.getByRole('button', { name: 'Save provider gate', exact: true }).count(), 1);
    assert.equal(await page.getByRole('button', { name: 'Record source consent', exact: true }).count(), 1);
    assert.equal(await page.getByRole('button', { name: 'Revoke selected consent', exact: true }).count(), 1);

    assert.match(await page.locator('#ops-monitoring-heading').innerText(),
        /Local monitoring & alerts/);
    assert.match(await page.locator('#ops-monitoring').innerText(),
        /Unknown means not recorded — never assume healthy\. Nothing is transmitted\./);
    assert.equal(await page.getByRole('button', { name: 'Refresh monitoring', exact: true }).count(), 1);
    await page.locator('#ops-monitoring-refresh-button').click();
    await page.waitForFunction(() => /^Overall: /.test(
        globalThis.document.querySelector('#ops-monitoring-status')?.textContent ?? ''));
    assert.match(await page.locator('#ops-monitoring-status').innerText(),
        /Overall: \S+ · Ready: (yes|no) · Backup verification: [^·]+· Rollback drill: /);
    assert.ok(await page.locator('#ops-monitoring-alerts li').count() >= 1,
        'monitoring refresh must render at least the no-alerts line or a real alert');
    assertNoPageErrors(pageErrors, 'planning/obligations/monthly/Lab/monitoring content');
    await page.locator('.nav-item[href="#family-setup"]').click();
    await page.waitForFunction(() => globalThis.location.hash === '#family-setup');
    // aria-current syncs on hashchange, which can land after the hash
    // itself is observable; wait for the synced state, not just hash.
    await page.waitForFunction(() => globalThis.document
        .querySelector('.nav-item[href="#family-setup"]')?.getAttribute('aria-current') === 'page');
    assertNoPageErrors(pageErrors, 'navigation');

    tracker.step('1M. mobile navigation disclosure');
    // 1M. Mobile navigation disclosure (WP30-03) at 320px and
    // 375px, in a separate page per width so the main page's hash,
    // viewport and workspace state are untouched. Waits key on the
    // synced state (aria-expanded / aria-current / breadcrumb /
    // activeElement), never on the hash alone. The destination link
    // is addressed by its unique href inside the primary nav: its
    // accessible name also carries the decorative icon glyph, so a
    // name locator would not be exact. No click here opens a modal
    // dialog, so there is no dialog handler to arm before clicking
    // and no evaluate runs while one is open.
    for (const width of [320, 375]) {
        const mobile = await context.newPage();
        const mobileErrors = trackPageErrors(mobile);
        try {
            await mobile.setViewportSize({ width, height: 800 });
            await mobile.goto(baseUrl + '#overview', { waitUntil: 'load' });
            await mobile.waitForFunction(() => globalThis.document
                .querySelector('.nav-item[href="#overview"]')
                ?.getAttribute('aria-current') === 'page');
            const toggle = mobile.getByRole('button', { name: 'Menu', exact: true });
            assert.equal(await toggle.count(), 1,
                width + 'px: exactly one Menu toggle by accessible name');
            assert.equal(await mobile.locator('#mobile-nav-toggle').count(), 1);
            const nav = mobile.locator('#primary-navigation');
            const overviewLink = nav.locator('a.nav-item[href="#overview"]');
            const recordsLink = nav.locator('a.nav-item[href="#records"]');
            assert.equal(await overviewLink.count(), 1,
                width + 'px: overview link is unique inside the primary nav');
            assert.equal(await recordsLink.count(), 1,
                width + 'px: records link is unique inside the primary nav');
            const activeId = () => mobile.evaluate(
                () => globalThis.document.activeElement?.id ?? '');
            const activeHref = () => mobile.evaluate(
                () => globalThis.document.activeElement?.getAttribute('href') ?? '');
            const assertNoHorizontalOverflow = async (when) => {
                assert.ok(await mobile.evaluate(() =>
                    globalThis.document.documentElement.scrollWidth
                        <= globalThis.document.documentElement.clientWidth + 1),
                width + 'px: no document horizontal overflow ' + when);
                assert.ok(await nav.evaluate((element) =>
                    element.scrollWidth <= element.clientWidth + 1),
                width + 'px: nav list contains its content ' + when);
            };
            const waitExpanded = (expanded) => mobile.waitForFunction(
                (value) => globalThis.document.querySelector('#mobile-nav-toggle')
                    ?.getAttribute('aria-expanded') === value, String(expanded));
            const waitFocusOnToggle = () => mobile.waitForFunction(
                () => globalThis.document.activeElement?.id === 'mobile-nav-toggle');

            // Closed by default: toggle visible (and tall enough to
            // tap), list hidden, nothing overflows.
            assert.equal(await toggle.isVisible(), true,
                width + 'px: Menu toggle is visible');
            assert.ok((await toggle.boundingBox()).height >= 40,
                width + 'px: Menu toggle is at least 40px tall');
            assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
            assert.equal(await toggle.getAttribute('aria-controls'), 'primary-navigation');
            assert.equal(await nav.isHidden(), true,
                width + 'px: primary nav starts hidden');
            await assertNoHorizontalOverflow('while closed');

            // Keyboard open: focus stays on the toggle, Tab moves
            // into the disclosed list, Escape from inside the list
            // closes it and returns focus to the toggle.
            await toggle.focus();
            await mobile.keyboard.press('Enter');
            await waitExpanded(true);
            assert.equal(await nav.isVisible(), true,
                width + 'px: primary nav opens');
            assert.equal(await recordsLink.isVisible(), true,
                width + 'px: destinations are reachable when open');
            assert.equal(await activeId(), 'mobile-nav-toggle',
                width + 'px: opening keeps focus on the toggle');
            await assertNoHorizontalOverflow('while open');
            await mobile.keyboard.press('Tab');
            await mobile.waitForFunction(() => globalThis.document.activeElement
                ?.getAttribute('href') === '#overview');
            assert.equal(await activeHref(), '#overview',
                width + 'px: Tab from the toggle reaches the first nav link');
            await mobile.keyboard.press('Escape');
            await waitExpanded(false);
            await waitFocusOnToggle();
            assert.equal(await nav.isHidden(), true,
                width + 'px: Escape closes the disclosure');
            assert.equal(await activeId(), 'mobile-nav-toggle',
                width + 'px: Escape returns focus to the toggle');

            // Escape with focus outside the disclosure must neither
            // close it nor steal focus (WP30-03 defect); Escape from
            // a nav link still closes and returns focus.
            await toggle.click();
            await waitExpanded(true);
            await mobile.locator('#export-button').focus();
            await mobile.keyboard.press('Escape');
            assert.equal(await toggle.getAttribute('aria-expanded'), 'true',
                width + 'px: Escape outside the nav leaves it open');
            assert.equal(await activeId(), 'export-button',
                width + 'px: Escape outside the nav does not steal focus');
            await recordsLink.focus();
            await mobile.keyboard.press('Escape');
            await waitExpanded(false);
            await waitFocusOnToggle();

            // Selecting a destination navigates and closes: hash,
            // aria-current and breadcrumb all sync (not hash alone),
            // focus returns to the toggle because the selected link
            // becomes hidden, and the destination section renders.
            // WP30-05B-1 IA regroup: all seven destinations are
            // reachable in the disclosed nav — each group heading
            // renders and each destination's default route link is
            // present exactly once and visible when open.
            await toggle.click();
            await waitExpanded(true);
            assert.deepEqual(
                await nav.locator('.nav-group').allInnerTexts(),
                ['Home', 'Wealth', 'Planning', 'Research',
                    'Records & reconciliation', 'Protection & reports',
                    'Family & settings'],
                width + 'px: seven IA destination headings in order');
            for (const defaultRoute of ['#overview',
                '#investment-portfolio-overview', '#fire-planner',
                '#research', '#records', '#monthly-report',
                '#family-setup']) {
                const defaultLink = nav.locator(
                    'a.nav-item[href="' + defaultRoute + '"]');
                assert.equal(await defaultLink.count(), 1,
                    width + 'px: destination default ' + defaultRoute
                    + ' is unique in the nav');
                assert.equal(await defaultLink.isVisible(), true,
                    width + 'px: destination default ' + defaultRoute
                    + ' is reachable when open');
            }
            await assertNoHorizontalOverflow('while open at the IA groups');
            await recordsLink.click();
            // Split waits, same assertions: a single conjunction
            // timeout (the first CI run of this step) does not say
            // which condition never held. Navigation state first,
            // then toggle focus, which the app restores after the
            // fragment navigation that would otherwise reset it.
            await mobile.waitForFunction(() => globalThis.location.hash === '#records'
                && globalThis.document.querySelector('.nav-item[href="#records"]')
                    ?.getAttribute('aria-current') === 'page'
                && globalThis.document.querySelector('#page-breadcrumb-destination')
                    ?.textContent === 'Records & reconciliation'
                && globalThis.document.querySelector('#page-breadcrumb')
                    ?.textContent === 'Financial records'
                && globalThis.document.querySelector('#mobile-nav-toggle')
                    ?.getAttribute('aria-expanded') === 'false');
            await waitFocusOnToggle();
            assert.equal(await activeId(), 'mobile-nav-toggle',
                width + 'px: selecting a destination returns focus to the toggle');
            assert.equal(await nav.isHidden(), true,
                width + 'px: selecting a destination closes the disclosure');
            assert.equal(await mobile.locator('#records').isVisible(), true,
                width + 'px: destination section renders after navigation');
            await assertNoHorizontalOverflow('after navigation');

            // Deep link to a non-default route (WP30-05B-1): hash
            // unchanged by the regroup, aria-current and the
            // destination breadcrumb land on Wealth / Tax lots &
            // gains, and the disclosure stays closed.
            await mobile.goto(baseUrl + '#tax-lots', { waitUntil: 'load' });
            await mobile.waitForFunction(() => globalThis.location.hash === '#tax-lots'
                && globalThis.document.querySelector('.nav-item[href="#tax-lots"]')
                    ?.getAttribute('aria-current') === 'page'
                && globalThis.document.querySelector('#page-breadcrumb-destination')
                    ?.textContent === 'Wealth'
                && globalThis.document.querySelector('#page-breadcrumb')
                    ?.textContent === 'Tax lots & gains'
                && globalThis.document.querySelector('#mobile-nav-toggle')
                    ?.getAttribute('aria-expanded') === 'false');
            assert.equal(await nav.isHidden(), true,
                width + 'px: deep link lands with the disclosure closed');
            await assertNoHorizontalOverflow('after deep-link navigation');

            // Breakpoint crossings never strand focus on a hidden
            // control. Open, focus a link, cross to desktop: the
            // list stays visible and keeps focus, state resets.
            await toggle.click();
            await waitExpanded(true);
            await recordsLink.focus();
            await mobile.setViewportSize({ width: 1280, height: 900 });
            await waitExpanded(false);
            assert.equal(await toggle.isHidden(), true,
                width + 'px: toggle hides above the breakpoint');
            assert.equal(await nav.isVisible(), true,
                width + 'px: nav is always visible above the breakpoint');
            assert.equal(await activeHref(), '#records',
                width + 'px: crossing to desktop keeps focus on the visible link');
            // Cross back: the closed list hides, so focus is rescued
            // to the toggle instead of dropping to <body>.
            await mobile.setViewportSize({ width, height: 800 });
            await waitFocusOnToggle();
            assert.equal(await nav.isHidden(), true,
                width + 'px: nav is closed again below the breakpoint');
            // Cross to desktop with the toggle focused: focus lands
            // on the current destination in the visible nav (the
            // deep-linked #tax-lots, which carries aria-current).
            await mobile.setViewportSize({ width: 1280, height: 900 });
            await mobile.waitForFunction(() => globalThis.document.activeElement
                ?.getAttribute('href') === '#tax-lots');
            assert.equal(await toggle.isHidden(), true);
            assertNoPageErrors(mobileErrors, 'mobile navigation disclosure ' + width + 'px');
        } finally {
            await mobile.close();
        }
    }

    // Private workspace: the family record and the ledger live here.
    await page.locator('#switch-private-button').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#workspace-label')?.textContent === 'PRIVATE WORKSPACE');
    // Private planning content: honest empty lines, forms enabled.
    await page.waitForFunction(() => globalThis.document.querySelector('#planning-summary')
        ?.textContent.includes('Goals: none recorded yet'));
    assert.match(await page.locator('#planning-summary').innerText(),
        /Budget \d{4}-\d{2}: unavailable — no budgets recorded for this month\./);
    assert.match(await page.locator('#planning-summary').innerText(),
        /Cash-flow forecast: unavailable — tag recurring income\/expenses in Cash flow/);
    assert.equal(await page.locator('#planning-rule-label').isDisabled(), false,
        'planning forms enable in the private workspace');
    assertNoPageErrors(pageErrors, 'private planning content');

    tracker.step('2. family setup, save, reload, restart');
    // 2. Family setup: create, save, reload, restart.
    await page.goto(baseUrl + '#family-setup', { waitUntil: 'load' });
    await page.locator('#family-member-name').fill('E2E Self');
    await page.locator('#family-member-relationship').fill('self');
    await page.locator('#family-member-form button[type="submit"]').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#family-members-list')?.textContent.includes('E2E Self'));
    await page.locator('#family-institution-name').fill('Synthetic Bank');
    await page.locator('#family-institution-kind').selectOption('bank');
    await page.locator('#family-institution-form button[type="submit"]').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#family-institutions-list')?.textContent.includes('Synthetic Bank'));
    await page.locator('#family-account-name').fill('E2E Savings');
    await page.locator('#family-account-member').selectOption({ label: 'E2E Self' });
    await page.locator('#family-account-institution').selectOption({ label: 'Synthetic Bank' });
    await page.locator('#family-account-form button[type="submit"]').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#family-accounts-list')?.textContent.includes('E2E Savings'));
    // A second family account: the ledger seed (step 2B) aligns the
    // ledger account ids with these two, so the snapshot can join
    // their positions to members and institutions once step 2C links
    // them explicitly.
    await page.locator('#family-account-name').fill('E2E AMC');
    await page.locator('#family-account-type').selectOption('MutualFund');
    await page.locator('#family-account-member').selectOption({ label: 'E2E Self' });
    await page.locator('#family-account-institution').selectOption({ label: 'Synthetic Bank' });
    await page.locator('#family-account-form button[type="submit"]').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#family-accounts-list')?.textContent.includes('E2E AMC'));
    await page.locator('#family-holding-member').selectOption({ label: 'E2E Self' });
    await page.locator('#family-holding-class').fill('Real estate');
    await page.locator('#family-holding-description').fill('E2E test flat');
    await page.locator('#family-holding-value').fill('5000000');
    await page.locator('#family-holding-source').fill('Synthetic test deed');
    await page.locator('#family-holding-asof').fill('2026-11-30');
    await page.locator('#family-holding-valuation').selectOption('verified');
    await page.locator('#family-holding-form button[type="submit"]').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#family-holdings-list')?.textContent.includes('E2E test flat'));
    assert.match(await page.locator('#family-setup-verified').innerText(), /₹50,00,000\.00/);
    // Mission 9 sequence 5: a liability recorded in Family setup is
    // saved in the canonical server record. Estimated basis, so the
    // verified snapshot net worth in step 5B is unchanged; the
    // estimated-liabilities line there must show it.
    await page.locator('#family-liability-member').selectOption({ label: 'E2E Self' });
    await page.locator('#family-liability-description').fill('E2E home loan');
    await page.locator('#family-liability-amount').fill('10000');
    await page.locator('#family-liability-basis').selectOption('manual-estimate');
    await page.locator('#family-liability-form button[type="submit"]').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#family-liabilities-list')?.textContent.includes('E2E home loan'));
    assert.match(await page.locator('#family-setup-liabilities-estimate').innerText(), /₹10,000\.00/);
    await page.locator('#family-setup-save').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#family-setup-status')?.textContent.includes('Saved to the local database'));
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => globalThis.document.querySelector('#family-members-list')?.textContent.includes('E2E Self'));
    await stopServer();
    reopenBacktestWorkspace();
    baseUrl = await startServer(databasePath, backtestOptions);
    await page.goto(baseUrl + '#family-setup', { waitUntil: 'load' });
    // The restart changed the origin, so the persisted workspace
    // choice is absent and the sample workspace is active; family
    // setup is private-only, so switch before expecting the record.
    if (await page.locator('#switch-private-button').isVisible()) {
        await page.locator('#switch-private-button').click();
    }
    await page.waitForFunction(
        () => globalThis.document.querySelector('#workspace-label')?.textContent === 'PRIVATE WORKSPACE',
    );
    await page.waitForFunction(() => globalThis.document.querySelector('#family-members-list')?.textContent.includes('E2E Self'),
        null, { timeout: 10000 });
    assert.match(await page.locator('#family-holdings-list').innerText(), /E2E test flat/,
        'the family record must survive a server restart on the same database');
    assert.match(await page.locator('#family-liabilities-list').innerText(), /E2E home loan/,
        'liabilities must survive a server restart in the canonical family record');
    assertNoPageErrors(pageErrors, 'family setup');

    tracker.step('2P. figure provenance mount');
    // 2P. Figure provenance (WP30-05B-2 mount, WP30-08 serve object):
    // private workspace, family record saved in step 2. The
    // family-wealth response now carries the additive provenance
    // object, but at this point only the family record is saved:
    // no workspace snapshot has been saved to SQLite yet (the
    // ledger seed and workspace save come later), so ledger
    // holdings and cash are unavailable and the mount must show
    // both totals suppressed naming that cause — never ₹0, and
    // never a manual-holdings-only sum relabelled as net worth —
    // with the derived badge and unknown confidence visible
    // outside the drill-down.
    await page.goto(baseUrl + '#figure-provenance', { waitUntil: 'load' });
    const provenancePanel = page.locator('#figure-provenance');
    await provenancePanel.locator('.provenance-card').first()
        .waitFor({ state: 'visible', timeout: 10000 });
    assert.equal(await provenancePanel.locator('.provenance-card').count(), 2,
        'verified and including-estimates provenance cards both render');
    const provenanceText = await provenancePanel.innerText();
    assert.match(provenanceText, /Net worth \(verified\)/);
    assert.match(provenanceText, /Net worth \(including estimates\)/);
    assert.match(provenanceText, /Cannot compute —/);
    // Pin the actual suppression cause, not just suppression: no
    // saved workspace snapshot exists yet at 2P, so both totals
    // are suppressed naming that — a manual-holdings-only sum is
    // never presented as net worth.
    assert.match(provenanceText, /no saved workspace snapshot/);
    assert.match(provenanceText, /not presented as net worth/);
    assert.equal(provenanceText.includes('does not supply a provenance object'), false,
        'the serve provenance object has landed; suppression names the actual cause');
    assert.match(provenanceText, /Derived \(calculated\)/);
    assert.match(provenanceText, /Confidence unknown/);
    assert.equal(provenanceText.includes('₹0.00'), false,
        'a suppressed total is never rendered as ₹0');
    assert.equal(await page.locator('.nav-item[href="#figure-provenance"]').getAttribute('aria-current'), 'page',
        'provenance nav item is current on its route');
    // Keyboard in/out of the drill-down: summary is focusable, Enter
    // opens, Enter again closes, focus stays on the summary.
    const drillSummary = provenancePanel.locator('.provenance-card').first()
        .locator('.provenance-drilldown > summary');
    await drillSummary.focus();
    await page.keyboard.press('Enter');
    assert.equal(await provenancePanel.locator('.provenance-card').first()
        .locator('.provenance-drilldown').evaluate((node) => node.open), true,
        'Enter opens the provenance drill-down');
    await page.keyboard.press('Enter');
    assert.equal(await provenancePanel.locator('.provenance-card').first()
        .locator('.provenance-drilldown').evaluate((node) => node.open), false,
        'Enter again closes the provenance drill-down');
    // 320/375px: panel and document do not overflow horizontally.
    for (const width of [375, 320]) {
        await page.setViewportSize({ width, height: 800 });
        assert.equal(await page.evaluate(() =>
            globalThis.document.documentElement.scrollWidth
                <= globalThis.document.documentElement.clientWidth + 1), true,
            'no document horizontal overflow at ' + width + 'px on figure provenance');
        assert.equal(await provenancePanel.evaluate((node) =>
            node.scrollWidth <= node.clientWidth + 1), true,
            'provenance panel does not overflow at ' + width + 'px');
        assert.equal(await page.getByRole('button', { name: 'Menu', exact: true }).count(), 1,
            'exactly one Menu toggle at ' + width + 'px');
    }
    await page.setViewportSize({ width: 1280, height: 720 });
    assertNoPageErrors(pageErrors, 'figure provenance mount');

    tracker.step('2N. data-in journey import reconcile wealth');
    // 2N. N2 data-in journey (D-N2 A read-only): import surface
    // cross-links to reconciliation review and wealth provenance;
    // no persisted reconciliation run exists yet at this point, so
    // the disclosure beside the wealth figures is incomplete with
    // a missing count — never "0 unresolved" and never reconciled.
    // No resolution/auto-resolve control is offered.
    await page.goto(baseUrl + '#import-management', { waitUntil: 'load' });
    const importNext = page.locator('#data-in-import-next');
    await importNext.waitFor({ state: 'visible', timeout: 10000 });
    assert.match(await importNext.innerText(), /review-required/);
    assert.equal(await importNext.locator('a[href="#investment-statement-reconciliation"]').count(), 1,
        'import surface links to statement reconciliation review');
    assert.equal(await importNext.locator('a[href="#figure-provenance"]').count(), 1,
        'import surface links to wealth figure provenance');
    await page.goto(baseUrl + '#figure-provenance', { waitUntil: 'load' });
    const disclosure = page.locator('#data-in-reconciliation-disclosure');
    await page.waitForFunction(
        () => globalThis.document.querySelector('#data-in-reconciliation-disclosure')
            ?.textContent.includes('Reconciliation incomplete'),
        null, { timeout: 10000 });
    assert.equal(await disclosure.getAttribute('data-state'), 'incomplete',
        'no persisted run yet discloses incomplete, not reconciled');
    const disclosureText = await disclosure.innerText();
    assert.match(disclosureText, /missing evidence, not zero unresolved/);
    assert.equal(disclosureText.includes('0 runs have unresolved'), false,
        'missing reconciliation evidence is never rendered as zero unresolved');
    assert.equal(await page.locator('#data-in-wealth-review a[href="#import-management"]').count(), 1,
        'wealth surface links back to import');
    assert.equal(await page.locator('#data-in-wealth-review a[href="#investment-statement-reconciliation"]').count(), 1,
        'wealth surface links back to reconciliation review');
    for (const width of [375, 320]) {
        await page.setViewportSize({ width, height: 800 });
        assert.equal(await page.evaluate(() =>
            globalThis.document.documentElement.scrollWidth
                <= globalThis.document.documentElement.clientWidth + 1), true,
            'no document horizontal overflow at ' + width + 'px on data-in journey');
        assert.equal(await page.getByRole('button', { name: 'Menu', exact: true }).count(), 1,
            'exactly one Menu toggle at ' + width + 'px');
    }
    await page.setViewportSize({ width: 1280, height: 720 });
    assertNoPageErrors(pageErrors, 'data-in journey');

    tracker.step('2S. research screening mount');
    // 2S. Research screening (WP30-05B-3): the builder starts empty
    // (no default criteria set, threshold, version or universe),
    // then a synthetic caller-ordered run: instrument A passes
    // debt/equity, instrument B has an explicit zero equity
    // denominator, which is missing — distinct from fail and zero.
    await page.goto(baseUrl + '#research-screening', { waitUntil: 'load' });
    const screeningPanel = page.locator('#research-screening');
    await screeningPanel.getByText('No criteria are defined yet').waitFor({ timeout: 10000 });
    assert.equal(await screeningPanel.locator('input').evaluateAll(
        (inputs) => inputs.every((input) => input.value === '')), true,
        'screening builder starts with every field blank — no defaults');
    assert.equal(await screeningPanel.locator('select').evaluateAll(
        (selects) => selects.every((select) => select.value === '')), true,
        'screening builder starts with no metric or operator chosen');
    assert.equal(await page.locator('.nav-item[href="#research-screening"]').getAttribute('aria-current'), 'page');
    await screeningPanel.getByLabel('Criteria set name').fill('journey-screen');
    await screeningPanel.getByLabel('Criteria set version (yours)').fill('3');
    await screeningPanel.getByLabel('Criterion id').fill('leverage');
    // Selects are located by data-field: a wrapping label's accessible
    // name for a select includes the chosen option text, so an exact
    // 'Metric' label match never resolves.
    await screeningPanel.locator('[data-criterion-row] select[data-field="metric"]')
        .selectOption('debt-to-equity');
    await screeningPanel.locator('[data-criterion-row] select[data-field="operator"]')
        .selectOption('at-most');
    await screeningPanel.getByLabel('Threshold (metric units)').fill('1');
    const fillInstrument = async (card, id, debt, equity) => {
        await card.getByLabel('Instrument id (yours)').fill(id);
        await card.getByLabel('As-of date and time').fill('2026-11-30T10:00');
        await card.getByLabel('Source name for these figures').fill('Synthetic journey source');
        await card.getByLabel('Source date and time').fill('2026-11-29T10:00');
        await card.getByLabel('Total debt (paise)').fill(debt);
        await card.getByLabel('Equity (paise)').fill(equity);
    };
    const instrumentCards = screeningPanel.locator('[data-instrument-card]');
    await fillInstrument(instrumentCards.nth(0), 'synthetic-a', '500000', '1000000');
    await screeningPanel.getByRole('button', { name: 'Add instrument' }).click();
    await fillInstrument(instrumentCards.nth(1), 'synthetic-b', '500000', '0');
    await screeningPanel.getByRole('button', { name: 'Explain screen' }).click();
    await screeningPanel.getByText('Results, in the order you entered them')
        .waitFor({ timeout: 10000 });
    const screeningText = await screeningPanel.innerText();
    assert.ok(screeningText.indexOf('synthetic-a') < screeningText.indexOf('synthetic-b'),
        'instruments render in caller order, unranked');
    assert.match(screeningText, /version 3/);
    assert.match(screeningText, /Pass/);
    assert.match(screeningText, /Missing — not evaluated/);
    assert.match(screeningText, /Limitations/);
    assert.match(screeningText, /not a recommendation/);
    // All-or-nothing: a source timestamp after the as-of refuses the
    // whole batch; no partial results from the previous run remain.
    await instrumentCards.nth(1).getByLabel('Source date and time').fill('2026-12-01T10:00');
    await screeningPanel.getByRole('button', { name: 'Explain screen' }).click();
    await screeningPanel.getByText('Batch refused').waitFor({ timeout: 10000 });
    const refusedText = await screeningPanel.innerText();
    assert.match(refusedText, /all-or-nothing/);
    assert.equal(refusedText.includes('Results, in the order you entered them'), false,
        'a refused batch shows no partial results');
    for (const width of [375, 320]) {
        await page.setViewportSize({ width, height: 800 });
        assert.equal(await page.evaluate(() =>
            globalThis.document.documentElement.scrollWidth
                <= globalThis.document.documentElement.clientWidth + 1), true,
            'no document horizontal overflow at ' + width + 'px on research screening');
        assert.equal(await screeningPanel.evaluate((node) =>
            node.scrollWidth <= node.clientWidth + 1), true,
            'screening panel does not overflow at ' + width + 'px');
        assert.equal(await page.getByRole('button', { name: 'Menu', exact: true }).count(), 1,
            'exactly one Menu toggle at ' + width + 'px');
    }
    await page.setViewportSize({ width: 1280, height: 720 });
    assertNoPageErrors(pageErrors, 'research screening mount');

tracker.step('2G. goal earmarking mount');
    // 2G. Goal earmarking (WP30-05B-4): the form starts empty, then
    // one synthetic goal/asset/earmark runs through the real
    // POST /api/v1/goals/earmarking/analyze route. The contribution
    // plan is marked unknown (not zero) and cash flow left blank
    // (unknown capacity), so missing stays distinct from zero.
    await page.goto(baseUrl + '#goal-earmarking', { waitUntil: 'load' });
    const earmarkingPanel = page.locator('#goal-earmarking');
    await earmarkingPanel.getByText('No goals or earmarks are defined yet')
        .waitFor({ timeout: 10000 });
    assert.equal(await earmarkingPanel.locator('input').evaluateAll(
        (inputs) => inputs.every((input) => input.value === '')), true,
        'goal earmarking form starts with every field blank — no defaults');
    assert.equal(await page.locator('.nav-item[href="#goal-earmarking"]').getAttribute('aria-current'), 'page');
    await earmarkingPanel.locator('[data-field="asOfDate"]').fill('2027-01-01');
    await earmarkingPanel.locator('[data-field="contributionPlan"]').selectOption('unknown');
    const goalRow = earmarkingPanel.locator('[data-goal-row]');
    await goalRow.locator('[data-field="id"]').fill('education');
    await goalRow.locator('[data-field="name"]').fill('Education');
    await goalRow.locator('[data-field="priority"]').selectOption('high');
    await goalRow.locator('[data-field="targetAmount"]').fill('12000');
    await goalRow.locator('[data-field="targetDate"]').fill('2028-01-01');
    const assetRow = earmarkingPanel.locator('[data-asset-row]');
    await assetRow.locator('[data-field="id"]').fill('mutual-fund');
    await assetRow.locator('[data-field="value"]').fill('10000');
    await assetRow.locator('[data-field="valuationBasis"]').fill('Statement value');
    await assetRow.locator('[data-field="valuationAsOf"]').fill('2026-12-31');
    const earmarkRow = earmarkingPanel.locator('[data-earmark-row]');
    await earmarkRow.locator('[data-field="assetId"]').fill('mutual-fund');
    await earmarkRow.locator('[data-field="goalId"]').fill('education');
    await earmarkRow.locator('[data-field="claimKind"]').selectOption('basis-points');
    await earmarkRow.locator('[data-field="basisPoints"]').fill('6000');
    await earmarkingPanel.getByRole('button', { name: 'Analyse earmarking' }).click();
    await earmarkingPanel.getByText('All conflicts').waitFor({ timeout: 10000 });
    const earmarkingText = await earmarkingPanel.innerText();
    assert.match(earmarkingText, /Education/);
    assert.match(earmarkingText, /Assets and valuation provenance/);
    assert.match(earmarkingText, /Analysis complete\. Nothing was saved\./);
    for (const width of [375, 320]) {
        await page.setViewportSize({ width, height: 800 });
        assert.equal(await page.evaluate(() =>
            globalThis.document.documentElement.scrollWidth
                <= globalThis.document.documentElement.clientWidth + 1), true,
            'no document horizontal overflow at ' + width + 'px on goal earmarking');
        assert.equal(await earmarkingPanel.evaluate((node) =>
            node.scrollWidth <= node.clientWidth + 1), true,
            'goal earmarking panel does not overflow at ' + width + 'px');
        assert.equal(await page.getByRole('button', { name: 'Menu', exact: true }).count(), 1,
            'exactly one Menu toggle at ' + width + 'px');
    }
    await page.setViewportSize({ width: 1280, height: 720 });
    assertNoPageErrors(pageErrors, 'goal earmarking mount');

tracker.step('2L. scenario lab mount');
    // 2L. Scenario lab (WP30-05B-5): base assumptions start blank;
    // the journey enters its own synthetic assumptions and compares
    // two identical scenarios, so the delta is exactly zero.
    await page.goto(baseUrl + '#scenario-lab', { waitUntil: 'load' });
    const scenarioPanel = page.locator('#scenario-lab');
    await scenarioPanel.getByText('Nothing is prefilled by this workspace')
        .waitFor({ timeout: 10000 });
    assert.equal(await scenarioPanel.locator('[data-base-field]').evaluateAll(
        (inputs) => inputs.every((input) => input.value === '')), true,
        'scenario lab base fields start blank — no assumed return or inflation');
    assert.equal(await page.locator('.nav-item[href="#scenario-lab"]').getAttribute('aria-current'), 'page');
    const scenarioBase = {
        asOfDate: '2027-01-01', currentAgeYears: '35', investableAssetsRupees: '5000000',
        illiquidAssetsRupees: '0', liabilitiesRupees: '0', monthlyContributionRupees: '100000',
        annualContributionGrowthPercent: '5', expectedAnnualReturnPercent: '10',
        annualInflationPercent: '5', monthlyExpensesTodayRupees: '50000',
        withdrawalRatePercent: '4', targetAgeYears: '50', lifeExpectancyAgeYears: '85',
    };
    for (const [field, value] of Object.entries(scenarioBase)) {
        await scenarioPanel.locator('[data-base-field="' + field + '"]').fill(value);
    }
    const scenarioCards = scenarioPanel.locator('fieldset', { hasText: 'your name, your order' });
    await scenarioCards.nth(0).locator('input').first().fill('Reference');
    await scenarioCards.nth(1).locator('input').first().fill('Identical copy');
    await scenarioCards.nth(1).locator('select').first().selectOption('unchanged');
    await scenarioPanel.getByRole('button', { name: 'Compare scenarios' }).click();
    await scenarioPanel.getByText('Comparison (caller order; not ranked)')
        .waitFor({ timeout: 10000 });
    const scenarioText = await scenarioPanel.innerText();
    assert.ok(scenarioText.indexOf('Reference') < scenarioText.indexOf('Identical copy'),
        'scenario columns render in caller order');
    assert.match(scenarioText, /Disclosures/);
    assert.match(scenarioText, /₹0/);
    for (const width of [375, 320]) {
        await page.setViewportSize({ width, height: 800 });
        assert.equal(await page.evaluate(() =>
            globalThis.document.documentElement.scrollWidth
                <= globalThis.document.documentElement.clientWidth + 1), true,
            'no document horizontal overflow at ' + width + 'px on scenario lab');
        assert.equal(await scenarioPanel.evaluate((node) =>
            node.scrollWidth <= node.clientWidth + 1), true,
            'scenario lab panel does not overflow at ' + width + 'px');
        assert.equal(await page.getByRole('button', { name: 'Menu', exact: true }).count(), 1,
            'exactly one Menu toggle at ' + width + 'px');
    }
    await page.setViewportSize({ width: 1280, height: 720 });
    assertNoPageErrors(pageErrors, 'scenario lab mount');

tracker.step('2K. smallcase ppf nps mount');
    // 2K. Baskets, PPF & NPS (WP30-05B-6): nothing recorded yet,
    // and the what-if refuses an empty run naming every missing
    // owner assumption instead of defaulting any rate or rule.
    await page.goto(baseUrl + '#smallcase-ppf-nps', { waitUntil: 'load' });
    const smallcasePanel = page.locator('#smallcase-ppf-nps');
    await smallcasePanel.getByText('No baskets recorded.').waitFor({ timeout: 10000 });
    assert.equal(await page.locator('.nav-item[href="#smallcase-ppf-nps"]').getAttribute('aria-current'), 'page');
    assert.equal(await smallcasePanel.locator('[data-smallcase-ppf-nps-what-if] input').evaluateAll(
        (inputs) => inputs.every((input) => input.value === '')), true,
        'what-if fields start blank — no prefilled rate or amount');
    assert.equal(await smallcasePanel.locator('[data-smallcase-ppf-nps-what-if] select').evaluateAll(
        (selects) => selects.every((select) => select.value === '')), true,
        'what-if selects start unchosen — nothing preselected');
    // Empty run: native required-field validation blocks the submit
    // (the parse-level refusal naming each missing assumption is
    // unit-tested); no result is produced from blank assumptions.
    await smallcasePanel.getByRole('button', { name: 'Run what-if' }).click();
    assert.equal(await smallcasePanel.locator('[data-smallcase-ppf-nps-what-if]')
        .evaluate((form) => form.checkValidity()), false,
        'empty what-if cannot run — every assumption is required');
    const smallcaseText = await smallcasePanel.innerText();
    assert.match(smallcaseText, /owner assumption — not a statutory rate\/rule/);
    assert.match(smallcaseText, /No saved what-if runs\./);
    for (const width of [375, 320]) {
        await page.setViewportSize({ width, height: 800 });
        assert.equal(await page.evaluate(() =>
            globalThis.document.documentElement.scrollWidth
                <= globalThis.document.documentElement.clientWidth + 1), true,
            'no document horizontal overflow at ' + width + 'px on baskets/PPF/NPS');
        assert.equal(await smallcasePanel.evaluate((node) =>
            node.scrollWidth <= node.clientWidth + 1), true,
            'baskets panel does not overflow at ' + width + 'px');
        assert.equal(await page.getByRole('button', { name: 'Menu', exact: true }).count(), 1,
            'exactly one Menu toggle at ' + width + 'px');
    }
    await page.setViewportSize({ width: 1280, height: 720 });
    assertNoPageErrors(pageErrors, 'smallcase ppf nps mount');

tracker.step('2W. smallcase ppf nps wiring');
    // 2W. WP30-07C wiring: seed the optional collection (synthetic),
    // reload so the mount reads it, and verify drift/exclusion,
    // the unmatched-record refusal, and saved-run persistence.
    await page.evaluate(() => {
        globalThis.localStorage.setItem('pfo-os.smallcase-ppf-nps.v1', JSON.stringify({
            schemaVersion: 1,
            baskets: [{
                id: 'basket-1', name: 'Synthetic basket',
                constituents: [
                    { id: 'c-a', label: 'Synthetic A', targetWeightBasisPoints: 6000,
                        sourceKind: 'recorded-holding', holdingId: 'holding-a',
                        currentValuePaise: 70000, valueAsOf: '2027-01-01', valuationBasis: 'verified' },
                    { id: 'c-b', label: 'Synthetic B', targetWeightBasisPoints: 4000,
                        sourceKind: 'manual', currentValuePaise: 30000,
                        valueAsOf: '2027-01-01', valuationBasis: 'manual-estimate' },
                ],
            }],
            accountRecords: [{
                id: 'nps-1', schemeLabel: 'nps', linkedHoldingId: 'holding-nps',
                statementAsOf: null,
                contributions: [{ id: 'k1', date: '2026-04-05', amountPaise: 100000,
                    sourceNote: 'synthetic statement' }],
            }],
            savedWhatIfRuns: [],
        }));
    });
    await page.reload({ waitUntil: 'load' });
    await page.goto(baseUrl + '#smallcase-ppf-nps', { waitUntil: 'load' });
    await smallcasePanel.getByText('Synthetic basket').waitFor({ timeout: 10000 });
    const wiredText = await smallcasePanel.innerText();
    assert.match(wiredText, /\+1000 bp/);
    assert.match(wiredText, /excluded from wealth totals/);
    assert.match(wiredText, /adds ₹0\.00 to wealth totals/);
    assert.match(wiredText, /Cannot compute — NPS account record nps-1/);
    const whatIf = {
        openingBalance: '1000', openingBalanceAsOf: '2027-01-01',
        contributionAmount: '100', startDate: '2027-01-31',
        horizonMonths: '6', assumedAnnualRatePercent: '12',
    };
    for (const [name, value] of Object.entries(whatIf)) {
        await smallcasePanel.locator('input[name="' + name + '"]').fill(value);
    }
    await smallcasePanel.locator('select[name="openingBalanceBasis"]').selectOption('owner-entered');
    await smallcasePanel.locator('select[name="contributionFrequency"]').selectOption('monthly');
    await smallcasePanel.locator('select[name="contributionTiming"]').selectOption('period-start');
    await smallcasePanel.locator('select[name="creditingConvention"]').selectOption('quarterly');
    await smallcasePanel.getByRole('button', { name: 'Run what-if' }).click();
    await smallcasePanel.getByText(/Final value/).waitFor({ timeout: 10000 });
    const savedRuns = await page.evaluate(() => JSON.parse(
        globalThis.localStorage.getItem('pfo-os.smallcase-ppf-nps.v1')).savedWhatIfRuns);
    assert.equal(savedRuns.length, 1, 'completed what-if run is saved');
    assert.match(savedRuns[0].result.assumptionLabel, /owner assumption/);
    assertNoPageErrors(pageErrors, 'smallcase ppf nps wiring');

tracker.step('2V. coverage gap wiring');
    // 2V. WP30-12C: blank needs lines are missing (not zero); the
    // journey then enters its own needs with explicit zeros and
    // checks the arithmetic gap and formula.
    await page.goto(baseUrl + '#coverage-gap', { waitUntil: 'load' });
    const coveragePanel = page.locator('#coverage-gap');
    await coveragePanel.getByText('Coverage gap — owner-entered needs')
        .waitFor({ timeout: 10000 });
    assert.equal(await page.locator('.nav-item[href="#coverage-gap"]').getAttribute('aria-current'), 'page');
    let coverageText = await coveragePanel.innerText();
    assert.match(coverageText, /cannot compute/);
    assert.match(coverageText, /Excluded policies/);
    await coveragePanel.locator('input[name="incomeReplacementAnnual"]').fill('100000');
    await coveragePanel.locator('input[name="incomeReplacementYears"]').fill('10');
    await coveragePanel.locator('input[name="outstandingLiabilities"]').fill('0');
    await coveragePanel.locator('input[name="goalEducationProvisions"]').fill('0');
    await coveragePanel.locator('input[name="finalExpenses"]').fill('0');
    await coveragePanel.getByRole('button', { name: 'Analyse coverage gap' }).click();
    await coveragePanel.getByText(/Gap: ₹10,00,000\.00/).waitFor({ timeout: 10000 });
    coverageText = await coveragePanel.innerText();
    assert.match(coverageText, /Formula:/);
    assert.equal(/adequately insured/i.test(coverageText), false,
        'no adequacy verdict is rendered');
    const savedCoverageInputs = await page.evaluate(() => JSON.parse(
        globalThis.localStorage.getItem('pfo-os.coverage-gap-inputs.v1')));
    assert.equal(savedCoverageInputs.needs.outstandingLiabilitiesPaise, 0,
        'explicit zero needs line is saved as zero, distinct from blank');
    for (const width of [375, 320]) {
        await page.setViewportSize({ width, height: 800 });
        assert.equal(await page.evaluate(() =>
            globalThis.document.documentElement.scrollWidth
                <= globalThis.document.documentElement.clientWidth + 1), true,
            'no document horizontal overflow at ' + width + 'px on coverage gap');
        assert.equal(await coveragePanel.evaluate((node) =>
            node.scrollWidth <= node.clientWidth + 1), true,
            'coverage gap panel does not overflow at ' + width + 'px');
        assert.equal(await page.getByRole('button', { name: 'Menu', exact: true }).count(), 1,
            'exactly one Menu toggle at ' + width + 'px');
    }
    await page.setViewportSize({ width: 1280, height: 720 });
    assertNoPageErrors(pageErrors, 'coverage gap wiring');

    tracker.step('2B. ledger seeding');
    // 2B. Seed the ledger from the family account ids step 2 created,
    // so the snapshot can join ledger positions to family accounts.
    // (The server restart changed the port, so this runs after it, on
    // the current origin; the seed lives in localStorage, which the
    // later steps share.)
    const familyRecord = await page.evaluate(async (url) => {
        const response = await globalThis.fetch(`${url}api/v1/family-wealth`);
        if (!response.ok) return null;
        return response.json();
    }, baseUrl);
    assert.ok(familyRecord?.record, 'family record payload must be readable after setup');
    const savingsAccount = familyRecord.record.accounts.find((account) => account.name === 'E2E Savings');
    const amcAccount = familyRecord.record.accounts.find((account) => account.name === 'E2E AMC');
    assert.ok(savingsAccount, 'family record must contain the E2E Savings account');
    assert.ok(amcAccount, 'family record must contain the E2E AMC account');
    const savingsId = savingsAccount.id;
    const amcId = amcAccount.id;
    await page.evaluate(({ savings, amc, instruments, valuations, fundClassifications }) => {
        const accounts = [
            { id: savings, name: 'E2E Savings', institution: 'Synthetic Bank', type: 'Brokerage', currency: 'INR' },
            { id: amc, name: 'E2E AMC', institution: 'Synthetic Bank', type: 'MutualFund', currency: 'INR' },
        ];
        const transactions = [
            { id: 'e2e-tx-1', accountId: savings, instrumentId: 'e2e-instrument-equity', type: 'Purchase',
                cashAmount: { amount: -20000, currency: 'INR' }, quantity: 10,
                unitPrice: { amount: 2000, currency: 'INR' },
                date: '2026-10-01T00:00:00.000Z', recordedAt: '2026-10-01T00:00:00.000Z',
                cashAccountId: 'e2e-cash-1' },
            { id: 'e2e-tx-2', accountId: amc, instrumentId: 'e2e-instrument-fund', type: 'Purchase',
                cashAmount: { amount: -50000, currency: 'INR' }, quantity: 50,
                unitPrice: { amount: 1000, currency: 'INR' },
                date: '2026-10-01T00:00:00.000Z', recordedAt: '2026-10-01T00:00:00.000Z',
                cashAccountId: 'e2e-cash-2' },
        ];
        const cashAccounts = [
            { id: 'e2e-cash-1', investmentAccountId: savings, name: 'E2E brokerage cash', currency: 'INR', createdAt: '2026-10-01T00:00:00.000Z' },
            { id: 'e2e-cash-2', investmentAccountId: amc, name: 'E2E AMC cash', currency: 'INR', createdAt: '2026-10-01T00:00:00.000Z' },
        ];
        const cashMovements = [
            { id: 'e2e-cash-open-1', cashAccountId: 'e2e-cash-1', type: 'OpeningBalance',
                amount: { amount: 70000, currency: 'INR' }, effectiveAt: '2026-10-01T00:00:00.000Z',
                recordedAt: '2026-10-01T00:00:00.000Z', openingBalanceSource: 'manual' },
            { id: 'e2e-cash-open-2', cashAccountId: 'e2e-cash-2', type: 'OpeningBalance',
                amount: { amount: 50000, currency: 'INR' }, effectiveAt: '2026-10-01T00:00:00.000Z',
                recordedAt: '2026-10-01T00:00:00.000Z', openingBalanceSource: 'manual' },
        ];
        globalThis.localStorage.setItem('pfo-os.investment-accounts.v1', JSON.stringify(accounts));
        globalThis.localStorage.setItem('pfo-os.investment-instruments.v1', JSON.stringify(instruments));
        globalThis.localStorage.setItem('pfo-os.investment-transactions.v1', JSON.stringify(transactions));
        globalThis.localStorage.setItem('pfo-os.investment-valuations.v1', JSON.stringify(valuations));
        globalThis.localStorage.setItem('pfo-os.investment-cash-accounts.v1', JSON.stringify(cashAccounts));
        globalThis.localStorage.setItem('pfo-os.investment-cash-movements.v1', JSON.stringify(cashMovements));
        globalThis.localStorage.setItem('pfo-os.investment-cash-transfers.v1', JSON.stringify([]));
        globalThis.localStorage.setItem('pfo-os.investment-cash-statements.v1', JSON.stringify([]));
        globalThis.localStorage.setItem('pfo-os.investment-exposure-classifications.v1', JSON.stringify(fundClassifications));
    }, { savings: savingsId, amc: amcId, instruments: LEDGER_INSTRUMENTS, valuations: LEDGER_VALUATIONS, fundClassifications: LEDGER_FUND_CLASSIFICATIONS });
    // Reload so app.js re-reads the seeded collections.
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(
        () => /WORKSPACE/.test(globalThis.document.querySelector('#workspace-label')?.textContent ?? ''),
    );
    assertNoPageErrors(pageErrors, 'ledger seeding');

    tracker.step('2C. account linking');
    // 2C. Account linking (Mission 9, workstream D): the snapshot
    // joins ledger positions to family accounts ONLY through an
    // explicit link — id equality is not a join — so link both seeded
    // ledger accounts to their family accounts through the Account
    // linking UI. Step 5B's snapshot depends on these links. The
    // link form resets after each submit, so the operator name is
    // filled again for every link.
    await page.goto(baseUrl + '#account-linking', { waitUntil: 'load' });
    if (await page.locator('#switch-private-button').isVisible()) {
        await page.locator('#switch-private-button').click();
    }
    await page.waitForFunction(
        () => globalThis.document.querySelector('#workspace-label')?.textContent === 'PRIVATE WORKSPACE',
    );
    for (const [familyId, ledgerId] of [[savingsId, savingsId], [amcId, amcId]]) {
        await page.locator('#account-linking-family-account').selectOption(familyId);
        await page.locator('#account-linking-ledger-account').selectOption(ledgerId);
        await page.locator('#account-linking-linked-by').fill('E2E');
        await page.locator('#account-linking-form button[type="submit"]').click();
        await page.waitForFunction(
            (ledger) => globalThis.document.querySelector('#account-linking-rows')?.textContent.includes(ledger),
            ledgerId,
        );
    }
    assert.match(await page.locator('#account-linking-summary').innerText(), /2 linked account\(s\)/,
        'both seeded ledger accounts must be linked before the snapshot');
    // Mission 9 sequence 5: the operator sees whose account is
    // linked and on what basis, and links are saved server-side.
    assert.match(await page.locator('#account-linking-rows').innerText(), /E2E Self/,
        'the linking table must show the family account owner');
    assert.match(await page.locator('#account-linking-rows').innerText(), /actual ownership/,
        'the linking table must show the ownership basis');
    await page.waitForFunction(
        () => globalThis.document.querySelector('#account-linking-summary')?.textContent.includes('saved in the local database'),
        null, { timeout: 10000 },
    );
    assertNoPageErrors(pageErrors, 'account linking');

    tracker.step('3. asset entry');
    // 3. Asset entry through the add-record dialog.
    await page.goto(baseUrl, { waitUntil: 'load' });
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

    tracker.step('4. records CSV import');
    // 4. Import a records CSV through the file input. The CSV import
    // replaces the private records, so it asks for confirmation first
    // (in-page confirm dialog, Wave K1); accept it, then check the
    // replacement landed.
    const csvPath = join(temporaryDirectory, 'records.csv');
    await writeFile(csvPath, 'Name,Category,Type,Value,Currency\nE2E Imported deposit,Deposits,asset,100000,INR\n', 'utf8');
    const csvImportDialog = armConfirmDialog(page, 'accept');
    await expectToast(page, 'Imported 1 financial records', async () => {
        await page.locator('#import-csv-file').setInputFiles(csvPath);
        await csvImportDialog;
    });
    await page.waitForFunction(() => globalThis.document.querySelector('#record-count')?.textContent.trim() === '1');
    assert.match(await page.locator('#net-worth').innerText(), /₹1,00,000/,
        'the imported record must replace the records and set the overview net worth');
    assertNoPageErrors(pageErrors, 'CSV import');

tracker.step('2X. context pack mount export off');
    // 2X. WP30-15C: mounted consent surface, export OFF (§9.4
    // 1A/2A). Preview + consent must not enable export; the
    // separate recorded owner enable action has not been taken.
    await page.goto(baseUrl + '#context-pack', { waitUntil: 'load' });
    const contextPackPanel = page.locator('#context-pack');
    await contextPackPanel.getByText('Chat context pack (tier L1 aggregates only)')
        .waitFor({ timeout: 10000 });
    assert.equal(await page.locator('.nav-item[href="#context-pack"]').getAttribute('aria-current'), 'page');
    let contextPackText = await contextPackPanel.innerText();
    assert.match(contextPackText, /Export OFF/);
    assert.match(contextPackText, /No packs exported yet\./);
    const exportButton = contextPackPanel.getByRole('button', { name: 'Export previewed pack' });
    assert.equal(await exportButton.isDisabled(), true, 'export button disabled while flag off');
    await contextPackPanel.getByPlaceholder('e.g. Monthly review').fill('Monthly review');
    await contextPackPanel.getByPlaceholder('Destination label (owner-attested)')
        .fill('Owner chat subscription');
    await contextPackPanel.getByRole('button', { name: 'Preview L1 pack' }).click();
    await contextPackPanel.getByText(/pack hash/).waitFor({ timeout: 10000 });
    contextPackText = await contextPackPanel.innerText();
    assert.match(contextPackText, /Redaction report/);
    assert.match(contextPackText, /Never-leaves scan passed\./);
    assert.equal(contextPackText.includes('E2E Imported deposit'), false,
        'record names never appear in the pack surface preview');
    await contextPackPanel.locator('.context-pack-consent input[type="checkbox"]').check();
    assert.equal(await exportButton.isDisabled(), true,
        'preview + consent do not enable export while the flag is off');
    await contextPackPanel.locator('.context-pack-import').fill('{"not":"a reply"}');
    await contextPackPanel.getByRole('button', { name: 'Validate reply into review inbox' }).click();
    await contextPackPanel.getByText(/quarantined/).first().waitFor({ timeout: 10000 });
    for (const width of [375, 320]) {
        await page.setViewportSize({ width, height: 800 });
        assert.equal(await page.evaluate(() =>
            globalThis.document.documentElement.scrollWidth
                <= globalThis.document.documentElement.clientWidth + 1), true,
            'no document horizontal overflow at ' + width + 'px on context pack');
        assert.equal(await contextPackPanel.evaluate((node) =>
            node.scrollWidth <= node.clientWidth + 1), true,
            'context pack panel does not overflow at ' + width + 'px');
        assert.equal(await page.getByRole('button', { name: 'Menu', exact: true }).count(), 1,
            'exactly one Menu toggle at ' + width + 'px');
    }
    await page.setViewportSize({ width: 1280, height: 720 });
    assertNoPageErrors(pageErrors, 'context pack mount export off');

    tracker.step('5A. template pending approve commit');
    // 5A. Template → pending → approve → commit. The candidate is a
    // canonical export record (integer paise, per the Mission 8 v15
    // contract); committing converts it to a dashboard ledger record.
    await page.goto(baseUrl + '#ledger-import-templates', { waitUntil: 'load' });
    await page.waitForFunction(
        () => /WORKSPACE/.test(globalThis.document.querySelector('#workspace-label')?.textContent ?? ''),
    );
    await page.locator('#ledger-import-templates-template-id').fill('e2e-broker-template');
    await page.locator('#ledger-import-templates-name').fill('E2E broker statement');
    await page.locator('#ledger-import-templates-provider-id').fill('e2e-broker');
    await page.locator('#ledger-import-templates-provider-name').fill('E2E Broker');
    await page.locator('#ledger-import-templates-created-by').fill('E2E');
    await page.locator('#ledger-import-templates-account-id').fill(savingsId);
    await page.locator('#ledger-import-templates-currency').fill('INR');
    await page.locator('#ledger-import-templates-date-format').selectOption('yyyy-mm-dd');
    await page.locator('#ledger-import-templates-date-column').fill('Trade Date');
    await page.locator('#ledger-import-templates-instrument-column').fill('Symbol');
    await page.locator('#ledger-import-templates-external-reference-column').fill('Reference');
    await page.locator('#ledger-import-templates-amount-source').selectOption('amount');
    await page.locator('#ledger-import-templates-amount-column').fill('Amount');
    await page.locator('#ledger-import-templates-type-source').selectOption('type');
    await page.locator('#ledger-import-templates-type-column').fill('Type');
    await page.locator('#ledger-import-templates-type-values').fill('BUY=Purchase\nSELL=Sale');
    await page.locator('#ledger-import-templates-quantity-column').fill('Qty');
    await page.locator('#ledger-import-templates-unit-price-column').fill('Price');
    await page.locator('#ledger-import-templates-create-form button[type="submit"]').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#ledger-import-templates-status')?.textContent.includes('Template "e2e-broker-template" recorded.'));
    await page.waitForFunction(() => globalThis.document.querySelector('#ledger-import-templates-rows')?.textContent.includes('e2e-broker-template'));
    await page.goto(baseUrl + '#ledger-pending-review', { waitUntil: 'load' });
    await page.waitForFunction(
        () => /WORKSPACE/.test(globalThis.document.querySelector('#workspace-label')?.textContent ?? ''),
    );
    const pendingQueue = JSON.stringify([{
        itemId: 'e2e-pending-1',
        sourceName: 'E2E broker statement',
        templateId: 'e2e-broker-template',
        status: 'pending',
        createdAt: '2026-11-10T00:00:00.000Z',
        createdBy: 'E2E',
        candidate: {
            id: 'e2e-tx-3', accountId: savingsId, instrumentId: 'e2e-instrument-equity', type: 'Purchase',
            cashAmountPaise: -1050000, unitPricePaise: 210000, currency: 'INR',
            quantity: 5, date: '2026-11-15T00:00:00.000Z', recordedAt: '2026-11-15T00:00:00.000Z',
            externalReference: 'SYN-REF-3', cashAccountId: 'e2e-cash-1',
        },
        history: [{ action: 'created', at: '2026-11-10T00:00:00.000Z', by: 'E2E', note: 'Synthetic pending candidate' }],
    }]);
    await page.locator('#ledger-pending-review-json').fill(pendingQueue);
    await page.locator('#ledger-pending-review-import-form button[type="submit"]').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#ledger-pending-review-status')?.textContent.includes('1 new pending-review item(s) recorded.'));
    await page.waitForFunction(() => globalThis.document.querySelector('#ledger-pending-review-rows')?.textContent.includes('e2e-pending-1'));
    await page.locator('#ledger-pending-review-reviewer').fill('E2E');
    await page.locator('#ledger-pending-review-rows tr', { hasText: 'e2e-pending-1' }).locator('button', { hasText: 'Approve' }).click();
    await page.waitForFunction(() => globalThis.document.querySelector('#ledger-pending-review-status')?.textContent.includes('Item "e2e-pending-1" approved.'));
    await page.locator('#ledger-pending-review-reviewed-by').fill('E2E');
    await page.locator('#ledger-pending-review-commit').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#ledger-pending-review-status')?.textContent.includes('1 approved item(s) committed to the ledger.'));
    const committed = await page.evaluate(() => {
        const transactions = JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-transactions.v1') ?? '[]');
        return transactions.find((transaction) => transaction.id === 'e2e-tx-3');
    });
    assert.ok(committed, 'the committed candidate must land in the ledger as e2e-tx-3');
    assert.equal(committed.cashAmount.amount, -10500, 'the committed transaction must carry -10500 rupees');
    assertNoPageErrors(pageErrors, 'template, pending review and commit');

    tracker.step('5. portfolio overview');
    // 5. Portfolio overview and asset-class views from the seeded ledger.
    await page.goto(baseUrl + '#investment-portfolio-overview', { waitUntil: 'load' });
    await page.locator('#investment-portfolio-overview-as-of').fill('2026-11-30');
    await page.locator('#investment-portfolio-overview-as-of').dispatchEvent('change');
    await page.waitForFunction(() => globalThis.document.querySelectorAll('#investment-portfolio-overview-holding-rows tr').length === 2);
    assert.match(await page.locator('#investment-portfolio-overview-holding-rows').innerText(), /Synthetic equity/);
    assert.match(await page.locator('#investment-portfolio-overview-holding-rows').innerText(), /Synthetic index fund/);
    // The committed e2e-tx-3 raised the equity holding from 10 to 15
    // units (15 × 2,200 = 33,000).
    const equityRow = page.locator('#investment-portfolio-overview-holding-rows tr', { hasText: 'Synthetic equity' });
    assert.match(await equityRow.innerText(), /15/, 'the equity holding must show 15 units after the commit');
    assert.match(await equityRow.innerText(), /33,000/, 'the equity holding must be worth 33,000 rupees');
    await page.goto(baseUrl + '#asset-class-mutual-funds', { waitUntil: 'load' });
    await page.waitForFunction(() => globalThis.document.querySelector('#asset-class-mutual-funds-rows')?.textContent.includes('Synthetic index fund'));
    await page.goto(baseUrl + '#asset-class-indian-equities', { waitUntil: 'load' });
    await page.waitForFunction(() => globalThis.document.querySelector('#asset-class-indian-equities-rows')?.textContent.includes('Synthetic equity'));
    await page.goto(baseUrl + '#asset-class-real-estate', { waitUntil: 'load' });
    await page.waitForFunction(() => globalThis.document.querySelector('#asset-class-real-estate-rows')?.textContent.includes('E2E test flat'));
    assert.match(await page.locator('#asset-class-real-estate-rows').innerText(), /verified/,
        'the manual holding must show its valuation basis');
    assertNoPageErrors(pageErrors, 'portfolio and asset-class views');

    tracker.step('5B. portfolio snapshot');
    // 5B. Portfolio snapshot: the canonical snapshot for 2026-11-30.
    // Expected verified net worth is hand-computed (see
    // EXPECTED_SNAPSHOT_NET_WORTH); the manual holding is excluded
    // and disclosed because its asset class has no canonical mapping.
    await page.goto(baseUrl + '#investment-portfolio-snapshot', { waitUntil: 'load' });
    await page.waitForFunction(
        () => /WORKSPACE/.test(globalThis.document.querySelector('#workspace-label')?.textContent ?? ''),
    );
    if (!(await page.locator('#workspace-label').innerText()).includes('PRIVATE')) {
        await page.locator('#switch-private-button').click();
        await page.waitForFunction(
            () => globalThis.document.querySelector('#workspace-label')?.textContent.includes('PRIVATE WORKSPACE'),
        );
    }
    assert.match(await page.locator('#workspace-label').innerText(), /PRIVATE WORKSPACE/,
        'portfolio snapshot must be built in the private workspace');
    await page.locator('#investment-portfolio-snapshot-as-of').fill('2026-11-30');
    // 5B diagnostics (Mission 8.1, PR #510 step-28 failure): the snapshot
    // wait used to time out after 30 s with no surfaced error. Log the
    // button state before clicking so the last line identifies the hanging
    // call, and probe that the button is enabled first: if this probe
    // times out, the defect is the disabled button (workspace/render
    // path); if it passes and the snapshot wait then times out, the
    // defect is the click handler or the build start.
    process.stderr.write('5B snapshot: label=' + JSON.stringify(await page.locator('#workspace-label').innerText()) + '\n');
    process.stderr.write('5B snapshot: build button disabled=' + String(await page.locator('#investment-portfolio-snapshot-build').isDisabled()) + '\n');
    await page.waitForFunction(
        () => !globalThis.document.querySelector('#investment-portfolio-snapshot-build').disabled,
        null,
        { timeout: 10000 },
    );
    process.stderr.write('5B snapshot: build button enabled; clicking\n');
    await page.locator('#investment-portfolio-snapshot-build').click();
    process.stderr.write('5B snapshot: clicked; waiting for result or error\n');
    await page.waitForFunction(() => {
        const result = globalThis.document.querySelector('#investment-portfolio-snapshot-net-worth');
        const error = globalThis.document.querySelector('#investment-portfolio-snapshot-error');
        return result?.textContent.includes('Verified net worth:')
            || (error && !error.hidden && error.textContent.trim().length > 0);
    });
    process.stderr.write('5B snapshot: wait resolved\n');
    const snapshotError = await page.locator('#investment-portfolio-snapshot-error').textContent();
    const snapshotNetWorth = await page.locator('#investment-portfolio-snapshot-net-worth').textContent();
    assert.ok(
        snapshotNetWorth.includes(EXPECTED_SNAPSHOT_NET_WORTH),
        snapshotError?.trim() || `Expected verified net worth ${EXPECTED_SNAPSHOT_NET_WORTH}, received: ${snapshotNetWorth}`,
    );
    assert.match(await page.locator('#investment-portfolio-snapshot-source').innerText(), /server family record/);
    assert.match(await page.locator('#investment-portfolio-snapshot-holdings-value').innerText(), /Liabilities \(estimated\): ₹10,000\.00/,
        'the liability recorded in Family setup must reach the snapshot from the server record');
    assert.match(await page.locator('#investment-portfolio-snapshot-excluded-rows').innerText(), /E2E test flat/);
    // Regression: allocation weights are fractions (0.3098), and
    // formatPercent expects a fraction (and rounds to one decimal, so
    // 0.3098 renders as 31%). The cash row must show 31%, not 3,098%
    // (the workspace used to pass weight * 100).
    const allocationText = await page.locator('#investment-portfolio-snapshot-allocations').innerText();
    assert.match(allocationText, /31%/, 'the allocation table must show the cash weight as 31%');
    assert.doesNotMatch(allocationText, /3,098%|4,313\.7%|2,588\.2%|6,902%|10,000%/,
        'allocation weights must not render 100x too large');
    assertNoPageErrors(pageErrors, 'portfolio snapshot');

    tracker.step('5J. monthly report');
    // 5J. Monthly report from the 5B snapshot. Fragment-only
    // navigation (no reload): the intelligence workspace holds the
    // built snapshot in module state from the snapshot-built event.
    await page.goto(baseUrl + '#monthly-report', { waitUntil: 'load' });
    await page.waitForFunction(() => globalThis.document.querySelector('#monthly-report-status')
        ?.textContent.includes('Snapshot ready'));
    await page.locator('#monthly-report-period').fill('2026-10');
    await page.locator('#monthly-report-generate').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#monthly-report-status')
        ?.textContent.includes('Report month must be 2026-11'));
    assert.match(await page.locator('#monthly-report-status').innerText(),
        /month of the valuation date 2026-11-30/);
    assert.equal(await page.locator('#monthly-report-download-html').isDisabled(), true,
        'a refused report month must not enable downloads');
    await page.locator('#monthly-report-period').fill('');
    await page.locator('#monthly-report-generate').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#monthly-report-status')
        ?.textContent.includes('Monthly report for 2026-11 generated'));
    assert.match(await page.locator('#monthly-report-status').innerText(),
        /Valuation date 2026-11-30\./);
    assert.match(await page.locator('#monthly-report-summary').innerText(),
        /Verified net worth at the valuation date: INR 1,27,500\.00/);
    assert.match(await page.locator('#monthly-report-summary').innerText(),
        /Net worth including estimates \(labelled, not verified\):/);
    assert.match(await page.locator('#monthly-report-summary').innerText(), /Drill down:/);
    assert.ok(await page.locator('#monthly-report-summary a').count() >= 1,
        'monthly summary must link to the workspaces behind its figures');
    assert.equal(await page.locator('#monthly-report-download-html').isDisabled(), false,
        'monthly HTML download enables after generation');
    assert.equal(await page.locator('#monthly-report-download-csv').isDisabled(), false,
        'monthly CSV download enables after generation');
    assertNoPageErrors(pageErrors, 'monthly report');

    tracker.step('5C. account connections');
    // 5C. Account connections: fixture data only — no live
    // credentials exist anywhere in this journey.
    await page.goto(baseUrl + '#account-connections', { waitUntil: 'load' });
    await page.waitForFunction(
        () => /WORKSPACE/.test(globalThis.document.querySelector('#workspace-label')?.textContent ?? ''),
    );
    const connections = JSON.stringify({
        schemaVersion: 1,
        createdAt: '2026-12-01T00:00:00.000Z',
        connectionCount: 1,
        connections: [{
            connectionId: 'e2e-kite', providerId: 'kite', providerName: 'E2E Kite',
            familyAccountId: savingsId, providerAccountId: 'E2E-ACC-1',
            displayName: 'E2E Kite brokerage', kind: 'broker', currency: 'INR',
            state: 'disconnected', note: 'Synthetic fixture connection',
            // A connection record must carry createdAt/updatedAt: the
            // import validator requires both (as does @pfo/accounts).
            // Omitting them made the import throw, the status never
            // changed, and the wait below timed out after 30 s.
            createdAt: '2026-12-01T00:00:00.000Z',
            updatedAt: '2026-12-01T00:00:00.000Z',
        }],
    });
    await page.locator('#account-connections-json').fill(connections);
    await page.locator('#account-connections-import-form button[type="submit"]').click();
    // Fail fast with the real import error instead of a 30 s opaque
    // timeout: import failures are reported in #account-connections-error,
    // not the status element (same pattern as the 5B snapshot wait).
    await page.waitForFunction(() => {
        const status = globalThis.document.querySelector('#account-connections-status');
        const error = globalThis.document.querySelector('#account-connections-error');
        return status?.textContent.includes('1 new account connection(s) recorded.')
            || (error && !error.hidden && error.textContent.trim().length > 0);
    });
    const connectionsError = await page.locator('#account-connections-error').textContent();
    assert.ok(
        (await page.locator('#account-connections-status').textContent()).includes('1 new account connection(s) recorded.'),
        connectionsError?.trim() || 'Expected 1 new account connection(s) recorded.',
    );
    await page.locator('#account-connections-rows tr', { hasText: 'e2e-kite' }).locator('button', { hasText: '→ connecting' }).click();
    await page.waitForFunction(() => globalThis.document.querySelector('#account-connections-status')?.textContent.includes('Connection "e2e-kite" is now connecting.'));
    await page.locator('#account-connections-rows tr', { hasText: 'e2e-kite' }).locator('button', { hasText: '→ connected' }).click();
    await page.waitForFunction(() => globalThis.document.querySelector('#account-connections-status')?.textContent.includes('Connection "e2e-kite" is now connected.'));
    await page.locator('#account-sync-run-connection-id').fill('e2e-kite');
    await page.locator('#account-sync-run-run-id').fill('e2e-run-1');
    await page.locator('#account-sync-run-started-at').fill('2026-12-01T00:00:00.000Z');
    await page.locator('#account-sync-run-finished-at').fill('2026-12-01T00:05:00.000Z');
    await page.locator('#account-sync-run-status').selectOption('succeeded');
    await page.locator('#account-sync-run-accounts-discovered').fill('1');
    await page.locator('#account-sync-run-holdings-fetched').fill('2');
    await page.locator('#account-sync-run-transactions-fetched').fill('3');
    await page.locator('#account-sync-run-transactions-imported').fill('3');
    await page.locator('#account-sync-run-transactions-rejected').fill('0');
    await page.locator('#account-sync-run-duplicates-skipped').fill('0');
    await page.locator('#account-sync-run-proposals-created').fill('0');
    await page.locator('#account-sync-run-form button[type="submit"]').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#account-connections-status')?.textContent.includes('Sync run "e2e-run-1" recorded (succeeded).'));
    await page.waitForFunction(() => globalThis.document.querySelector('#account-sync-runs-rows')?.textContent.includes('e2e-run-1'));
    assertNoPageErrors(pageErrors, 'account connections');

    tracker.step('5D. statement reconciliation');
    // 5D. Reconcile: import the statement evidence matching the
    // committed transaction and the post-commit holdings, run the
    // reconciliation, and record the run in the history.
    await page.goto(baseUrl + '#investment-statement-reconciliation', { waitUntil: 'load' });
    await page.waitForFunction(
        () => /WORKSPACE/.test(globalThis.document.querySelector('#workspace-label')?.textContent ?? ''),
    );
    if (await page.locator('#switch-private-button').isVisible()) {
        await page.locator('#switch-private-button').click();
        await page.waitForFunction(
            () => globalThis.document.querySelector('#workspace-label')?.textContent === 'PRIVATE WORKSPACE',
        );
    }
    await page.locator('#investment-statement-json').fill(JSON.stringify(EVIDENCE(savingsId)));
    await page.locator('#investment-statement-evidence-form button[type="submit"]').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-statement-status')?.textContent.includes('2 statement evidence document(s) saved.'));
    // The server is the reconciliation authority, so the workspace
    // (evidence + ledger) must be in SQLite before the run.
    await page.goto(baseUrl + '#audit-backup', { waitUntil: 'load' });
    // Fresh-toast wait: the toast retains the previous save's text,
    // so a bare text wait passes stale while this save is in flight
    // and the next step races it (see smoke-harness.mjs).
    await expectToast(page, 'Complete private workspace saved', async () => {
        await page.locator('#database-save-button').click();
    });
    await page.goto(baseUrl + '#investment-statement-reconciliation', { waitUntil: 'load' });
    await page.locator('#investment-statement-checked-by').fill('E2E Operator');
    await page.locator('#investment-statement-cutoff').fill(new Date().toISOString());
    await page.locator('#investment-statement-run').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-statement-result-summary')?.textContent === '2 statements · 2 reconciled · 0 with differences · 0 incomplete');
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-statement-runs-summary')?.textContent.includes('2 persisted run(s)'));
    await page.goto(baseUrl + '#ledger-reconciliation-history', { waitUntil: 'load' });
    await page.waitForFunction(
        () => /WORKSPACE/.test(globalThis.document.querySelector('#workspace-label')?.textContent ?? ''),
    );
    await page.waitForFunction(() => globalThis.document.querySelector('#ledger-reconciliation-history-latest-run')?.textContent.includes('Latest run: 2 statement(s)'));
    await page.locator('#ledger-reconciliation-history-record-latest-run').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#ledger-reconciliation-history-status')?.textContent.includes('already recorded; nothing new was added'));
    await page.waitForFunction(() => globalThis.document.querySelector('#ledger-reconciliation-history-summary')?.textContent.includes('2 run(s)'));
    assertNoPageErrors(pageErrors, 'reconciliation and history');

    tracker.step('5E. corporate actions');
    // 5E. Corporate actions (Mission 9, C1): history view, add form,
    // JSON import, review transitions, validation preview with
    // before/after and refusals, export. The portfolio views do not
    // consume stored evidence on this base (renderPortfolio passes no
    // actions), so this step asserts the preview — the fail-closed
    // surface — and ledger immutability, not portfolio-view quantities.
    await page.goto(baseUrl + '#investment-corporate-actions', { waitUntil: 'load' });
    await page.waitForFunction(
        () => /WORKSPACE/.test(globalThis.document.querySelector('#workspace-label')?.textContent ?? ''),
    );
    if (!(await page.locator('#workspace-label').innerText()).includes('PRIVATE')) {
        await page.locator('#switch-private-button').click();
        await page.waitForFunction(
            () => globalThis.document.querySelector('#workspace-label')?.textContent.includes('PRIVATE WORKSPACE'),
        );
    }
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-corporate-actions-summary')?.textContent.includes('No corporate-action evidence is stored'));
    assert.match(await page.locator('#investment-corporate-actions-rows').innerText(), /No corporate-action evidence has been recorded yet\./);
    assert.equal(await page.locator('#investment-corporate-actions-export-json').isDisabled(), true, 'export is disabled with no evidence stored');
    assert.equal(await page.locator('#investment-corporate-actions-download-raw').isDisabled(), true, 'raw download is disabled with no evidence stored');

    // Preview with no evidence: the set validates clean and nothing
    // is applicable.
    await page.locator('#investment-corporate-actions-preview-as-of').fill('2026-11-30');
    await expectElementText(page, '#investment-corporate-actions-preview-results', 'Checked 0 corporate-action evidence record(s)', async () => {
        await page.locator('#investment-corporate-actions-preview').click();
    });
    assert.match(await page.locator('#investment-corporate-actions-preview-results').innerText(), /Checked 0 corporate-action evidence record\(s\) across 0 event\(s\); no errors\. Nothing was adjusted\./);
    assert.match(await page.locator('#investment-corporate-actions-preview-results').innerText(), /No valid, applicable evidence resolves at this as-of date/);

    // The add form fails closed on a 1-for-1 split factor (a factor
    // of 1 is not a split). The factor input passes native validation
    // (min 0, step any), so this reaches the model and is refused.
    await page.locator('#investment-corporate-actions-instrument').selectOption('e2e-instrument-equity');
    await page.locator('#investment-corporate-actions-type').selectOption('split');
    await page.locator('#investment-corporate-actions-effective').fill('2026-11-25');
    await page.locator('#investment-corporate-actions-available').fill('2026-11-25');
    await page.locator('#investment-corporate-actions-factor').fill('1');
    await page.locator('#investment-corporate-actions-source-kind').selectOption('exchange');
    await page.locator('#investment-corporate-actions-source-evidence').fill('E2E-EXCH-SPLIT-0');
    await page.locator('#investment-corporate-actions-created-by').fill('E2E');
    await page.locator('#investment-corporate-actions-add-form button[type="submit"]').click();
    await page.waitForFunction(() => !globalThis.document.querySelector('#investment-corporate-actions-error')?.hidden);
    assert.match(await page.locator('#investment-corporate-actions-error').innerText(), /not 1/);
    assert.match(await page.locator('#investment-corporate-actions-summary').innerText(), /No corporate-action evidence is stored/);

    // Record a 2-for-1 split through the add form.
    await page.locator('#investment-corporate-actions-effective').fill('2026-11-20');
    await page.locator('#investment-corporate-actions-available').fill('2026-11-20');
    await page.locator('#investment-corporate-actions-factor').fill('2');
    await page.locator('#investment-corporate-actions-source-evidence').fill('E2E-EXCH-SPLIT-1');
    await page.locator('#investment-corporate-actions-event').fill('e2e-event-split-equity');
    await page.locator('#investment-corporate-actions-id').fill('e2e-evidence-split-1');
    await page.locator('#investment-corporate-actions-add-form button[type="submit"]').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-corporate-actions-status')?.textContent.includes('Evidence "e2e-evidence-split-1" recorded for event "e2e-event-split-equity" and awaiting review.'));
    const splitRow = await corporateActionRow('e2e-event-split-equity', '× 2');
    assert.ok(splitRow, 'the recorded split must appear in history');
    assert.equal(splitRow.status, 'pending');
    assert.equal(splitRow.evidence, 'pending-validation');
    assert.equal(splitRow.effective, '2026-11-20');
    assert.match(await page.locator('#investment-corporate-actions-summary').innerText(), /1 evidence record\(s\): 1 pending · 0 valid · 0 ambiguous · 0 invalid/);

    // Confirming without a reviewer fails closed.
    await page.locator('#investment-corporate-actions-rows tr', { hasText: 'e2e-event-split-equity' }).locator('button', { hasText: 'Confirm' }).click();
    await page.waitForFunction(() => !globalThis.document.querySelector('#investment-corporate-actions-error')?.hidden);
    assert.match(await page.locator('#investment-corporate-actions-error').innerText(), /Enter your name in “Reviewed by”/);
    assert.equal((await corporateActionRow('e2e-event-split-equity', '× 2')).status, 'pending', 'a refused review must not change the status');

    // Confirm the split; externally sourced evidence is now verified.
    await page.locator('#investment-corporate-actions-reviewer').fill('E2E');
    await page.locator('#investment-corporate-actions-rows tr', { hasText: 'e2e-event-split-equity' }).locator('button', { hasText: 'Confirm' }).click();
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-corporate-actions-status')?.textContent.includes('Evidence "e2e-evidence-split-1" is now valid.'));
    const confirmedSplitRow = await corporateActionRow('e2e-event-split-equity', '× 2');
    assert.ok(confirmedSplitRow, 'the confirmed split must still appear in history');
    assert.equal(confirmedSplitRow.status, 'valid');
    assert.equal(confirmedSplitRow.evidence, 'verified');
    assert.match(await page.locator('#investment-corporate-actions-summary').innerText(), /1 evidence record\(s\): 0 pending · 1 valid · 0 ambiguous · 0 invalid/);

    // Preview the confirmed split at today's date (the form records
    // recordedAt as now, so a fixed 2026-11-30 as-of would not see
    // it): 15 shares at ₹30,500.00 become 30 shares at ₹30,500.00.
    const todayIso = new Date().toISOString().slice(0, 10);
    await page.locator('#investment-corporate-actions-preview-as-of').fill(todayIso);
    await expectElementText(page, '#investment-corporate-actions-preview-results', 'Checked 1 corporate-action evidence record(s)', async () => {
        await page.locator('#investment-corporate-actions-preview').click();
    });
    const previewToday = await page.locator('#investment-corporate-actions-preview-results').innerText();
    assert.match(previewToday, /Checked 1 corporate-action evidence record\(s\) across 1 event\(s\); no errors\. Nothing was adjusted\./);
    assert.match(previewToday, /Split e2e-event-split-equity — e2e-instrument-equity/);
    assert.match(previewToday, /E2E Savings: 15 shares, cost basis ₹30,500\.00 → 30 shares, cost basis ₹30,500\.00\. Cost basis is preserved exactly; no ledger transaction was changed\./);

    // JSON import fails closed on a bonus record with no factor.
    await page.locator('#investment-corporate-actions-json').fill(JSON.stringify([CA_BONUS_RECORD]));
    await page.locator('#investment-corporate-actions-import-form button[type="submit"]').click();
    await page.waitForFunction(() => !globalThis.document.querySelector('#investment-corporate-actions-error')?.hidden);
    assert.match(await page.locator('#investment-corporate-actions-error').innerText(), /type bonus requires factor/);
    assert.match(await page.locator('#investment-corporate-actions-summary').innerText(), /1 evidence record\(s\): 0 pending · 1 valid/);

    // Import a dividend, an unmodelled rights event and a
    // non-representable 3-for-1 split in one batch.
    await page.locator('#investment-corporate-actions-json').fill(JSON.stringify(CA_IMPORT_BATCH));
    await page.locator('#investment-corporate-actions-import-form button[type="submit"]').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-corporate-actions-status')?.textContent.includes('3 new corporate-action evidence record(s) recorded.'));
    assert.match(await page.locator('#investment-corporate-actions-summary').innerText(), /4 evidence record\(s\): 3 pending · 1 valid · 0 ambiguous · 0 invalid/);
    assert.ok(await corporateActionRow('e2e-event-div-equity', '₹5.00 / share'), 'the imported dividend must appear in history');
    assert.ok(await corporateActionRow('e2e-event-rights-equity'), 'the imported rights event must appear in history');
    assert.ok(await corporateActionRow('e2e-event-split3-equity', '× 3'), 'the imported 3-for-1 split must appear in history');

    // Re-importing the same evidence adds nothing.
    await page.locator('#investment-corporate-actions-json').fill(JSON.stringify(CA_IMPORT_BATCH));
    await page.locator('#investment-corporate-actions-import-form button[type="submit"]').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-corporate-actions-status')?.textContent.includes('Every record in the pasted evidence is already stored; nothing new was recorded.'));
    assert.match(await page.locator('#investment-corporate-actions-summary').innerText(), /4 evidence record\(s\): 3 pending · 1 valid/);

    // Confirm the three imported records.
    await page.locator('#investment-corporate-actions-rows tr', { hasText: 'e2e-event-div-equity' }).locator('button', { hasText: 'Confirm' }).click();
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-corporate-actions-status')?.textContent.includes('Evidence "e2e-evidence-div-1" is now valid.'));
    await page.locator('#investment-corporate-actions-rows tr', { hasText: 'e2e-event-split3-equity' }).locator('button', { hasText: 'Confirm' }).click();
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-corporate-actions-status')?.textContent.includes('Evidence "e2e-evidence-split3-1" is now valid.'));
    await page.locator('#investment-corporate-actions-rows tr', { hasText: 'e2e-event-rights-equity' }).locator('button', { hasText: 'Confirm' }).click();
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-corporate-actions-status')?.textContent.includes('Evidence "e2e-evidence-rights-1" is now valid.'));
    assert.match(await page.locator('#investment-corporate-actions-summary').innerText(), /4 evidence record\(s\): 0 pending · 4 valid · 0 ambiguous · 0 invalid/);
    assert.equal((await corporateActionRow('e2e-event-div-equity', '₹5.00 / share')).evidence, 'verified');

    // An unmodelled event can be held ambiguous and confirmed again;
    // the round trip is audited, not silent.
    await page.locator('#investment-corporate-actions-reason').fill('E2E: economics not modelled; hold for review');
    await page.locator('#investment-corporate-actions-rows tr', { hasText: 'e2e-event-rights-equity' }).locator('button', { hasText: 'Mark ambiguous' }).click();
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-corporate-actions-status')?.textContent.includes('Evidence "e2e-evidence-rights-1" is now ambiguous.'));
    assert.equal((await corporateActionRow('e2e-event-rights-equity')).status, 'ambiguous');
    await page.locator('#investment-corporate-actions-rows tr', { hasText: 'e2e-event-rights-equity' }).locator('button', { hasText: 'Confirm' }).click();
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-corporate-actions-status')?.textContent.includes('Evidence "e2e-evidence-rights-1" is now valid.'));
    assert.equal((await corporateActionRow('e2e-event-rights-equity')).status, 'valid');

    // Preview at 2026-11-30: the dividend credits ₹75.00, the
    // 3-for-1 split is refused with its residual, and the rights
    // event is never applied. The form-recorded split is
    // future-dated at this as-of date, so the set report flags it.
    await page.locator('#investment-corporate-actions-preview-as-of').fill('2026-11-30');
    await expectElementText(page, '#investment-corporate-actions-preview-results', 'Checked 4 corporate-action evidence record(s)', async () => {
        await page.locator('#investment-corporate-actions-preview').click();
    });
    const previewNov30 = await page.locator('#investment-corporate-actions-preview-results').innerText();
    assert.match(previewNov30, /Checked 4 corporate-action evidence record\(s\) across 4 event\(s\); 1 error\(s\) found\. Nothing was adjusted\./);
    assert.match(previewNov30, /\[error\] future-dated-data: Event "e2e-event-split-equity" was recorded at .* after the reference time 2026-11-30T23:59:59\.999Z\./);
    assert.match(previewNov30, /Dividend e2e-event-div-equity — e2e-instrument-equity/);
    assert.match(previewNov30, /E2E Savings: 15 shares → dividend income ₹75\.00 \(was ₹0\.00\)\. No ledger transaction was changed\./);
    assert.match(previewNov30, /Split e2e-event-split3-equity — e2e-instrument-equity/);
    assert.match(previewNov30, /Refused: restated unit cost ₹666\.67 leaves a residual of -0\.3333333333430346 paise\. The split is not applied; the residual settlement policy is undecided, so the action fails closed\./);
    // Sequence 4: the confirmed rights event is explicitly
    // unapplied with its reason — never applied, never silently
    // omitted, and it does not brick the preview.
    assert.match(previewNov30, /Unapplied corporate action: rights event "e2e-event-rights-equity" for instrument "e2e-instrument-equity", effective [0-9-]+ — not applied because rights economics require complete exercise evidence/);
    assert.equal((await corporateActionRow('e2e-event-rights-equity')).application, 'Unapplied — incomplete rights evidence');
    assert.equal((await corporateActionRow('e2e-event-div-equity', '₹5.00 / share')).application, 'Applied');

    // A correction is a new record with the same event id and a later
    // recorded date; the earlier record is preserved, and the preview
    // resolves to the correction: ₹6/share credits ₹90.00, not ₹75.00.
    await page.locator('#investment-corporate-actions-json').fill(JSON.stringify([CA_DIVIDEND_CORRECTION]));
    await page.locator('#investment-corporate-actions-import-form button[type="submit"]').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-corporate-actions-status')?.textContent.includes('1 new corporate-action evidence record(s) recorded.'));
    assert.match(await page.locator('#investment-corporate-actions-summary').innerText(), /5 evidence record\(s\): 1 pending · 4 valid · 0 ambiguous · 0 invalid/);
    assert.ok(await corporateActionRow('e2e-event-div-equity', '₹5.00 / share'), 'the superseded dividend record must be preserved');
    assert.ok(await corporateActionRow('e2e-event-div-equity', '₹6.00 / share'), 'the correction must be recorded alongside the original');
    await page.locator('#investment-corporate-actions-rows tr', { hasText: '₹6.00 / share' }).locator('button', { hasText: 'Confirm' }).click();
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-corporate-actions-status')?.textContent.includes('Evidence "e2e-evidence-div-2" is now valid.'));
    await expectElementText(page, '#investment-corporate-actions-preview-results', 'Checked 5 corporate-action evidence record(s)', async () => {
        await page.locator('#investment-corporate-actions-preview').click();
    });
    const previewCorrected = await page.locator('#investment-corporate-actions-preview-results').innerText();
    assert.match(previewCorrected, /Checked 5 corporate-action evidence record\(s\) across 4 event\(s\); 1 error\(s\) found\. Nothing was adjusted\./);
    assert.match(previewCorrected, /E2E Savings: 15 shares → dividend income ₹90\.00 \(was ₹0\.00\)\. No ledger transaction was changed\./);
    assert.doesNotMatch(previewCorrected, /₹75\.00/, 'the superseded ₹5 dividend must not be credited after the correction');
    assert.match(previewCorrected, /Refused: restated unit cost ₹666\.67 leaves a residual of -0\.3333333333430346 paise/);

    // Ambiguous evidence is never applied: mark the correction
    // ambiguous and the dividend disappears from the preview; confirm
    // it again and the ₹90.00 credit returns.
    await page.locator('#investment-corporate-actions-reason').fill('E2E: hold for review');
    await page.locator('#investment-corporate-actions-rows tr', { hasText: '₹6.00 / share' }).locator('button', { hasText: 'Mark ambiguous' }).click();
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-corporate-actions-status')?.textContent.includes('Evidence "e2e-evidence-div-2" is now ambiguous.'));
    assert.equal((await corporateActionRow('e2e-event-div-equity', '₹6.00 / share')).status, 'ambiguous');
    await expectElementText(page, '#investment-corporate-actions-preview-results', 'Checked 5 corporate-action evidence record(s)', async () => {
        await page.locator('#investment-corporate-actions-preview').click();
    });
    const previewAmbiguous = await page.locator('#investment-corporate-actions-preview-results').innerText();
    assert.doesNotMatch(previewAmbiguous, /Dividend e2e-event-div-equity/, 'ambiguous evidence must never be applied');
    assert.match(previewAmbiguous, /Refused: restated unit cost ₹666\.67 leaves a residual of -0\.3333333333430346 paise/);
    await page.locator('#investment-corporate-actions-rows tr', { hasText: '₹6.00 / share' }).locator('button', { hasText: 'Confirm' }).click();
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-corporate-actions-status')?.textContent.includes('Evidence "e2e-evidence-div-2" is now valid.'));
    await expectElementText(page, '#investment-corporate-actions-preview-results', 'dividend income ₹90.00', async () => {
        await page.locator('#investment-corporate-actions-preview').click();
    });
    assert.match(await page.locator('#investment-corporate-actions-preview-results').innerText(), /E2E Savings: 15 shares → dividend income ₹90\.00 \(was ₹0\.00\)/);

    // Invalid is terminal and never applied: mark the refused split
    // invalid and it disappears from the preview entirely.
    await page.locator('#investment-corporate-actions-reason').fill('E2E: restatement not representable in whole paise');
    await page.locator('#investment-corporate-actions-rows tr', { hasText: 'e2e-event-split3-equity' }).locator('button', { hasText: 'Mark invalid' }).click();
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-corporate-actions-status')?.textContent.includes('Evidence "e2e-evidence-split3-1" is now invalid.'));
    assert.equal((await corporateActionRow('e2e-event-split3-equity', '× 3')).status, 'invalid');
    assert.equal((await corporateActionRow('e2e-event-split3-equity', '× 3')).review, '—', 'invalid is terminal: no review action remains');
    await expectElementText(page, '#investment-corporate-actions-preview-results', 'dividend income ₹90.00', async () => {
        await page.locator('#investment-corporate-actions-preview').click();
    });
    const previewInvalid = await page.locator('#investment-corporate-actions-preview-results').innerText();
    assert.doesNotMatch(previewInvalid, /Split e2e-event-split3-equity/, 'invalid evidence must never be applied');
    assert.doesNotMatch(previewInvalid, /Refused:/, 'no refused action may appear once its evidence is invalid');
    assert.match(previewInvalid, /E2E Savings: 15 shares → dividend income ₹90\.00 \(was ₹0\.00\)/);

    // Export carries every record with its provenance and audit
    // history; the raw download carries the stored text as saved.
    assert.equal(await page.locator('#investment-corporate-actions-export-json').isDisabled(), false, 'export is enabled once evidence is stored');
    const [evidenceDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#investment-corporate-actions-export-json').click(),
    ]);
    assert.equal(evidenceDownload.suggestedFilename(), 'pfo-investment-corporate-actions.json');
    const evidencePath = join(temporaryDirectory, evidenceDownload.suggestedFilename());
    await evidenceDownload.saveAs(evidencePath);
    const exported = JSON.parse(await readFile(evidencePath, 'utf8'));
    assert.equal(exported.length, 5, 'the export must carry all five evidence records');
    const exportedById = new Map(exported.map((record) => [record.id, record]));
    assert.equal(exportedById.get('e2e-evidence-div-2').amountPerShareMinorUnits, 600, 'the export must carry the correction, not the superseded amount');
    assert.equal(exportedById.get('e2e-evidence-div-2').validationStatus, 'valid');
    assert.equal(exportedById.get('e2e-evidence-split3-1').validationStatus, 'invalid');
    assert.equal(exportedById.get('e2e-evidence-split-1').sourceEvidenceId, 'E2E-EXCH-SPLIT-1', 'provenance must survive export');
    assert.equal(exportedById.get('e2e-evidence-split-1').evidenceKind, 'verified');
    assert.equal(exportedById.get('e2e-evidence-div-2').history.length, 4, 'the correction audit history must record created, confirmed, ambiguous and confirmed again');
    assert.equal(exportedById.get('e2e-evidence-div-2').history[0].action, 'created');
    const [rawDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#investment-corporate-actions-download-raw').click(),
    ]);
    assert.equal(rawDownload.suggestedFilename(), 'pfo-investment-corporate-actions.raw.json');
    const rawPath = join(temporaryDirectory, rawDownload.suggestedFilename());
    await rawDownload.saveAs(rawPath);
    assert.equal(JSON.parse(await readFile(rawPath, 'utf8')).length, 5, 'the raw download must carry the stored evidence');

    // Recording evidence never rewrites the ledger.
    const ledgerAfter = await page.evaluate(() => ({
        transactions: JSON.parse(globalThis.localStorage.getItem('pfo-os.investment-transactions.v1') ?? '[]'),
    }));
    assert.deepEqual(ledgerAfter.transactions.map((transaction) => transaction.id), ['e2e-tx-1', 'e2e-tx-2', 'e2e-tx-3'], 'no corporate action may add, remove or rewrite a ledger transaction');

    // The evidence survives a reload.
    await page.reload({ waitUntil: 'load' });
    await page.goto(baseUrl + '#investment-corporate-actions', { waitUntil: 'load' });
    await page.waitForFunction(
        () => /WORKSPACE/.test(globalThis.document.querySelector('#workspace-label')?.textContent ?? ''),
    );
    if (!(await page.locator('#workspace-label').innerText()).includes('PRIVATE')) {
        await page.locator('#switch-private-button').click();
        await page.waitForFunction(
            () => globalThis.document.querySelector('#workspace-label')?.textContent.includes('PRIVATE WORKSPACE'),
        );
    }
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-corporate-actions-summary')?.textContent.includes('5 evidence record(s)'));
    assert.match(await page.locator('#investment-corporate-actions-summary').innerText(), /5 evidence record\(s\): 0 pending · 4 valid · 0 ambiguous · 1 invalid/);
    assertNoPageErrors(pageErrors, 'corporate actions');

    tracker.step('5F. ledger import');
    // 5F. Ledger import workspace (Mission 9, sequence 2b): preview
    // a canonical CSV as a persisted session, partially commit one
    // approved row, reload, find the session resumable in history,
    // and resume the remaining row without duplicating the first.
    // The invalid row and the duplicate of committed e2e-tx-3 are
    // never committable. Workspace mode resets on reload, so the
    // private-workspace guard runs again (step 2C pattern).
    // The import server classifies duplicates against the saved
    // SQLite ledger, so the seeded mirror ledger must be saved
    // first — previewing against an unsaved ledger fails closed.
    // Fresh-toast wait: the toast retains the previous save's text,
    // so a bare text wait passes stale while this save is in flight
    // and the next step races it (see smoke-harness.mjs).
    await expectToast(page, 'Complete private workspace saved', async () => {
        await page.locator('#database-save-button').click();
    });
    await page.goto(baseUrl + '#ledger-import', { waitUntil: 'load' });
    if (await page.locator('#switch-private-button').isVisible()) {
        await page.locator('#switch-private-button').click();
        await page.waitForFunction(
            () => globalThis.document.querySelector('#workspace-label')?.textContent === 'PRIVATE WORKSPACE',
        );
    }
    const importCsv = [
        'id,accountId,instrumentId,type,date,recordedAt,cashAccountId,cashAccountLinkedAt,quantity,unitPricePaise,cashAmountPaise,currency,externalReference,notes',
        `e2e-import-tx-1,${savingsId},e2e-instrument-equity,Purchase,2026-11-20T00:00:00.000Z,2026-11-20T00:00:00.000Z,,,1,210000,-210000,INR,SYN-IMPORT-1,Synthetic import row`,
        `e2e-import-tx-2,${savingsId},e2e-instrument-equity,Purchase,2026-11-21T00:00:00.000Z,2026-11-21T00:00:00.000Z,,,2,210000,-420000,INR,SYN-IMPORT-2,Synthetic import row`,
        `e2e-import-tx-bad,${savingsId},e2e-instrument-equity,Purchase,2026-11-22T00:00:00.000Z,2026-11-22T00:00:00.000Z,,,not-a-quantity,210000,-210000,INR,SYN-IMPORT-BAD,Synthetic invalid row`,
        `e2e-tx-3,${savingsId},e2e-instrument-equity,Purchase,2026-11-15T00:00:00.000Z,2026-11-15T00:00:00.000Z,,,5,210000,-1050000,INR,SYN-REF-3,Duplicate of committed transaction`,
    ].join('\n') + '\n';
    await page.locator('#ledger-import-operator').fill('E2E Operator');
    await page.locator('#ledger-import-file').setInputFiles({
        name: 'e2e-ledger-import.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(importCsv, 'utf8'),
    });
    await page.waitForFunction(
        () => globalThis.document.querySelector('#ledger-import-status')?.textContent.includes('identified as csv'),
    );
    await page.locator('#ledger-import-preview-form button[type="submit"]').click();
    await page.waitForFunction(
        () => globalThis.document.querySelector('#ledger-import-detail-summary')?.textContent.includes('e2e-ledger-import.csv'),
    );
    const importSummary = await page.locator('#ledger-import-detail-summary').innerText();
    assert.match(importSummary, /4 row\(s\): 2 valid · 1 invalid · 1 duplicate/,
        'preview must classify valid, invalid and duplicate rows: ' + importSummary);
    const importRowsText = await page.locator('#ledger-import-rows').innerText();
    assert.match(importRowsText, /Duplicate already in ledger/,
        'the duplicate of a committed transaction must be named as such');
    assert.match(importRowsText, /Invalid/, 'the invalid row must be inspectable with its state');
    // Approve only the first valid row; the second stays for resume.
    await page.locator('.ledger-import-approve[data-row-index="1"]').uncheck();
    await page.locator('#ledger-import-commit').click();
    await page.waitForFunction(
        () => globalThis.document.querySelector('#ledger-import-status')?.textContent.includes('1 committed'),
    );
    assert.match(await page.locator('#ledger-import-outcome-lines').innerText(), /Committed: 1/);
    assert.match(await page.locator('#ledger-import-outcome-lines').innerText(), /Skipped not approved: 1/);
    // Reload: the session must be found resumable in import history.
    await page.reload({ waitUntil: 'load' });
    await page.goto(baseUrl + '#ledger-import', { waitUntil: 'load' });
    if (await page.locator('#switch-private-button').isVisible()) {
        await page.locator('#switch-private-button').click();
        await page.waitForFunction(
            () => globalThis.document.querySelector('#workspace-label')?.textContent === 'PRIVATE WORKSPACE',
        );
    }
    await page.waitForFunction(
        () => globalThis.document.querySelector('#ledger-import-history-rows')?.textContent.includes('e2e-ledger-import.csv'),
    );
    assert.match(await page.locator('#ledger-import-history-rows').innerText(), /partially-committed/);
    assert.match(await page.locator('#ledger-import-history-rows').innerText(), /Yes — 1 row\(s\) remaining/);
    const importHistoryRow = page.locator('#ledger-import-history-rows tr', { hasText: 'e2e-ledger-import.csv' });
    assert.equal(await importHistoryRow.count(), 1, 'exactly one import-history row for the sequence-2 session');
    await importHistoryRow.locator('[data-ledger-import-inspect]').click();
    await page.waitForFunction(
        () => globalThis.document.querySelector('#ledger-import-detail-summary')?.textContent.includes('partially-committed'),
    );
    await page.locator('#ledger-import-operator').fill('E2E Operator');
    await page.locator('#ledger-import-resume').click();
    await page.waitForFunction(
        () => globalThis.document.querySelector('#ledger-import-status')?.textContent.includes('Resume complete'),
    );
    const resumeOutcome = await page.locator('#ledger-import-outcome-lines').innerText();
    assert.match(resumeOutcome, /Committed: 1/, 'resume commits the remaining row');
    assert.match(resumeOutcome, /Already committed: 1/, 'resume never duplicates the first row');
    assert.match(await page.locator('#ledger-import-detail-summary').innerText(), /completed/);
    assertNoPageErrors(pageErrors, 'ledger import');

    tracker.step('5G. reconciliation loop');
    // 5G. Reconciliation loop (Mission 9, sequence 3): a dividend
    // the statement evidences but the ledger lacks traces from
    // finding -> proposal -> approve -> apply -> re-run matched.
    // Reload first so the app re-reads the SQLite snapshot version
    // the server endpoints advanced; mirrors survive in localStorage.
    await page.reload({ waitUntil: 'load' });
    await page.goto(baseUrl + '#investment-statement-reconciliation', { waitUntil: 'load' });
    await page.locator('#operator-auth-login').waitFor({ state: 'attached' });
    assert.equal(await page.locator('#operator-auth-login').isHidden(), true,
        'with the gate off there is no login form');
    if (await page.locator('#switch-private-button').isVisible()) {
        await page.locator('#switch-private-button').click();
        await page.waitForFunction(
            () => globalThis.document.querySelector('#workspace-label')?.textContent === 'PRIVATE WORKSPACE',
        );
    }
    const discrepancyEvidence = [{
        id: 'e2e-evidence-discrepancy', kind: 'transactions', accountId: savingsId, currency: 'INR',
        periodStart: '2026-11-01T00:00:00.000Z', periodEnd: '2026-11-30T23:59:59.999Z',
        statementAsOf: '2026-11-30T00:00:00.000Z', recordedAt: '2026-12-01T00:00:00.000Z',
        sourceName: 'E2E broker statement',
        rows: [{ sourceRowId: 'e2e-row-dividend', effectiveAt: '2026-11-20T00:00:00.000Z',
            instrumentId: 'e2e-instrument-equity', type: 'Dividend',
            cashAmount: { amount: 250, currency: 'INR' }, externalReference: 'SYN-DIV-1' }],
    }];
    await page.locator('#investment-statement-json').fill(JSON.stringify(discrepancyEvidence));
    await page.locator('#investment-statement-evidence-form button[type="submit"]').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-statement-status')?.textContent.includes('1 statement evidence document(s) saved.'));
    await page.goto(baseUrl + '#audit-backup', { waitUntil: 'load' });
    // Fresh-toast wait: the toast retains the previous save's text,
    // so a bare text wait passes stale while this save is in flight
    // and the next step races it (see smoke-harness.mjs).
    await expectToast(page, 'Complete private workspace saved', async () => {
        await page.locator('#database-save-button').click();
    });
    await page.goto(baseUrl + '#investment-statement-reconciliation', { waitUntil: 'load' });
    await page.locator('#investment-statement-checked-by').fill('E2E Operator');
    await page.locator('#investment-statement-cutoff').fill(new Date().toISOString());
    await page.locator('#investment-statement-run').click();
    await page.waitForFunction(() => {
        const rows = [...globalThis.document.querySelectorAll('#investment-statement-result-rows tr')];
        const row = rows.find((item) => item.textContent.includes('e2e-row-dividend'));
        return row?.textContent.includes('unmatched-statement') && row?.textContent.includes('25000 paise');
    });
    await page.locator('#investment-statement-result-rows tr', { hasText: 'e2e-row-dividend' })
        .locator('button', { hasText: 'Generate proposal' }).click();
    await page.waitForFunction(() => globalThis.document.querySelector('#investment-statement-status')?.textContent.includes('generated (add-transaction, proposed)'));
    await page.goto(baseUrl + '#ledger-correction-proposals', { waitUntil: 'load' });
    await page.waitForFunction(() => globalThis.document.querySelector('#ledger-correction-proposals-rows')?.textContent.includes('SYN-DIV-1'));
    await page.locator('#ledger-correction-proposals-reviewer').fill('E2E Reviewer');
    await page.locator('#ledger-correction-proposals-rows tr', { hasText: 'SYN-DIV-1' })
        .locator('button', { hasText: 'Approve' }).click();
    await page.waitForFunction(() => globalThis.document.querySelector('#ledger-correction-proposals-status')?.textContent.includes('approved by E2E Reviewer'));
    await page.locator('#ledger-correction-proposals-rows tr', { hasText: 'SYN-DIV-1' })
        .locator('button', { hasText: 'Apply' }).click();
    await page.waitForFunction(() => globalThis.document.querySelector('#ledger-correction-proposals-status')?.textContent.includes('applied by E2E Reviewer'));
    await page.goto(baseUrl + '#investment-statement-reconciliation', { waitUntil: 'load' });
    await page.locator('#investment-statement-checked-by').fill('E2E Operator');
    await page.locator('#investment-statement-cutoff').fill(new Date().toISOString());
    await page.locator('#investment-statement-run').click();
    await page.waitForFunction(() => {
        const rows = [...globalThis.document.querySelectorAll('#investment-statement-result-rows tr')];
        const row = rows.find((item) => item.textContent.includes('e2e-row-dividend'));
        return row?.textContent.includes('matched') && !row?.textContent.includes('unmatched-statement');
    });
    assertNoPageErrors(pageErrors, 'reconciliation loop');

    tracker.step('5H. transaction lifecycle');
    // 5H. Transaction lifecycle (Mission 9, sequence 6/7): record a
    // manual Deposit (cash-only, no instrument) and a manual
    // Transfer (holdings move, zero cash) through the transaction
    // form, and check history provenance plus the import-status
    // report from the sequence-2 session.
    await page.goto(baseUrl + '#investment-ledger', { waitUntil: 'load' });
    await page.locator('#operator-auth-login').waitFor({ state: 'attached' });
    if (await page.locator('#switch-private-button').isVisible()) {
        await page.locator('#switch-private-button').click();
        await page.waitForFunction(
            () => globalThis.document.querySelector('#workspace-label')?.textContent === 'PRIVATE WORKSPACE',
        );
    }
    await page.waitForFunction(
        () => globalThis.document.querySelectorAll('#investment-transaction-account option').length >= 2,
    );
    await page.locator('#investment-transaction-account').selectOption(savingsId);
    await page.locator('#investment-transaction-type').selectOption('Deposit');
    await page.locator('#investment-transaction-cash-amount').fill('5000');
    await page.locator('#investment-transaction-form input[name="date"]').fill('2026-11-25');
    await page.locator('#investment-transaction-form button[type="submit"]').click();
    await page.waitForFunction(
        () => globalThis.document.querySelector('#investment-transaction-rows')?.textContent.includes('Deposit'),
    );
    assert.equal(await page.locator('#investment-transaction-rows tr', { hasText: 'Deposit' }).count(), 1,
        'exactly one Deposit history row');
    const depositRow = await page.locator('#investment-transaction-rows tr', { hasText: 'Deposit' }).first().innerText();
    assert.match(depositRow, /cash only/, 'deposit history row must show cash-only: ' + depositRow);
    assert.match(depositRow, /manual/, 'deposit history row must show manual provenance: ' + depositRow);
    await page.locator('#investment-transaction-account').selectOption(savingsId);
    await page.locator('#investment-transaction-type').selectOption('Transfer');
    await page.locator('#investment-transaction-instrument').selectOption('e2e-instrument-equity');
    await page.locator('#investment-transaction-destination').selectOption(amcId);
    await page.locator('#investment-transaction-quantity').fill('1');
    await page.locator('#investment-transaction-form input[name="date"]').fill('2026-11-26');
    await page.locator('#investment-transaction-form button[type="submit"]').click();
    await page.waitForFunction(
        () => globalThis.document.querySelector('#investment-transaction-rows')?.textContent.includes('Transfer'),
    );
    assert.equal(await page.locator('#investment-transaction-rows tr', { hasText: 'Transfer' }).count(), 1,
        'exactly one Transfer history row');
    const transferRow = await page.locator('#investment-transaction-rows tr', { hasText: 'Transfer' }).first().innerText();
    assert.match(transferRow, /→/, 'transfer history row must show source → destination: ' + transferRow);
    assert.match(transferRow, /manual/, 'transfer history row must show manual provenance: ' + transferRow);
    await page.goto(baseUrl + '#ledger-import', { waitUntil: 'load' });
    await page.waitForFunction(
        () => globalThis.document.querySelector('#ledger-import-status-report-lines')?.textContent.includes('session(s)'),
    );
    assert.match(await page.locator('#ledger-import-status-report-lines').innerText(), /completed: 1/,
        'import-status report must summarize the completed sequence-2 session');
    assertNoPageErrors(pageErrors, 'transaction lifecycle');

    tracker.step('5I. financial intelligence');
    // 5I. Financial intelligence shell (Mission 10, J): eight
    // decision-support cards, honest unavailable states, and the
    // provider-registration contract workstreams A-H will use.
    await page.goto(baseUrl + '#financial-intelligence', { waitUntil: 'load' });
    await page.waitForFunction(
        () => globalThis.document.querySelectorAll('#intelligence-cards .intelligence-card').length === 8,
    );
    assert.match(await page.locator('#intelligence-summary').innerText(), /of 8 views ready/);
    // Providers are wired (Mission 11 P): performance computes from
    // the journey ledger, so the card is connected — a figure or an
    // honest unavailable reason, never 'not connected yet'.
    assert.match(await page.locator('#intelligence-card-performance').innerText(), /Unavailable|%/);
    assert.doesNotMatch(await page.locator('#intelligence-card-performance').innerText(), /not connected yet/);
    // Relative as-of (today, in the browser): a hard-coded date
    // crosses the shell's 45-day staleness threshold and the basis
    // label flips to Stale, failing this step deterministically.
    const intelligenceAsOf = await page.evaluate(() => {
        const now = new Date();
        const asOf = now.getFullYear() + '-'
            + String(now.getMonth() + 1).padStart(2, '0') + '-'
            + String(now.getDate()).padStart(2, '0');
        globalThis.dispatchEvent(new globalThis.CustomEvent('pfo:intelligence-provider', {
            detail: {
                slotId: 'performance',
                provider: {
                    state: 'ready',
                    value: { kind: 'percent', amount: 0.123 },
                    basis: 'derived',
                    asOf,
                    warnings: ['Synthetic journey warning.'],
                },
            },
        }));
        return asOf;
    });
    await page.waitForFunction(
        () => globalThis.document.querySelector('#intelligence-card-performance .intelligence-value')?.textContent === '12.3%',
    );
    const performanceCard = await page.locator('#intelligence-card-performance').innerText();
    assert.match(performanceCard, /Calculated from your records/);
    assert.match(performanceCard, new RegExp('As of ' + intelligenceAsOf));
    assert.match(performanceCard, /Warning: Synthetic journey warning\./);
    assert.equal(
        await page.locator('#intelligence-card-performance .intelligence-drilldown').getAttribute('href'),
        '#consolidated-performance',
    );
    // Provider figures are invalidated on workspace switch / ledger
    // edit: after pfo:workspace-updated the synthetic figure must
    // be gone, not persist into another workspace.
    await page.evaluate(() => {
        globalThis.dispatchEvent(new globalThis.Event('pfo:workspace-updated'));
    });
    // The wired provider recomputes from the ledger on the same
    // event; the synthetic figure and warning must be gone either way.
    await page.waitForFunction(
        () => !globalThis.document.querySelector('#intelligence-card-performance')?.textContent.includes('Synthetic journey warning'),
    );
    assert.doesNotMatch(await page.locator('#intelligence-card-performance').innerText(), /Synthetic journey warning/);
    assertNoPageErrors(pageErrors, 'financial intelligence shell');

    tracker.step('6. FIRE planner/compare/simulator');
    // 6. FIRE planner, compare scenarios and simulator from typed
    // assumptions. Blank required fields are asserted before filling:
    // fragment navigation to #fire-planner does not itself clear
    // inputs, so these assertions rely on the fields never having
    // been filled earlier in the journey (and, below, on a reload).
    await page.goto(baseUrl + '#fire-planner', { waitUntil: 'load' });
    await assertBlankFields(FIRE_PLANNER_ASSUMPTION_FIELDS, 'FIRE planner on first use');
    await fillFields({
        'fire-current-portfolio': '2500000', 'fire-annual-contribution': '300000',
        'fire-years': '10', 'fire-return': '7', 'fire-inflation': '3.5',
        'fire-spending': '600000', 'fire-withdrawal': '4'
    });
    await page.locator('#fire-planner-form button[type="submit"]').click();
    await page.waitForFunction(() => !globalThis.document.querySelector('#fire-results')?.hidden);
    assert.notEqual((await page.locator('#fire-target-corpus').innerText()).trim(), '—');
    assert.notEqual((await page.locator('#fire-projected-portfolio').innerText()).trim(), '—');
    assertNoPageErrors(pageErrors, 'FIRE planner');

    // Compare scenarios: blank before opening/filling (no copy-first
    // shortcut that would mask a prefill), then explicit per-scenario
    // assumptions.
    await assertBlankFields(FIRE_COMPARE_ASSUMPTION_FIELDS, 'FIRE compare scenarios on first open');
    await page.locator('#fire-compare-toggle').click();
    assert.equal(await page.locator('#fire-comparison').isVisible(), true,
        'scenario comparison panel should open');
    assert.match(await page.locator('#fire-comparison').innerText(), /Compare three scenarios/);
    assert.match(await page.locator('#fire-comparison').innerText(),
        /Each scenario has its own annual contribution, return, inflation, withdrawal rate/);
    for (const name of ['Scenario A expected return (%)', 'Scenario B expected return (%)',
        'Scenario C expected return (%)', 'Scenario A annual contribution (₹)',
        'Scenario B inflation (%)', 'Scenario C withdrawal rate (%)']) {
        assert.equal(await page.getByLabel(name, { exact: true }).count(), 1,
            'FIRE compare fields must have distinct accessible names: ' + name);
    }
    assert.equal(await page.getByRole('button', { name: 'Compare three FIRE scenarios', exact: true }).count(), 1);
    assert.equal(await page.getByRole('button', { name: 'Compare scenarios', exact: true }).count(), 1,
        'the compare toggle and run button must not share an accessible name');
    await fillFields({
        'fire-compare-a-name': 'Conservative', 'fire-compare-a-contribution': '200000',
        'fire-compare-a-return': '6', 'fire-compare-a-inflation': '3.5', 'fire-compare-a-withdrawal': '4',
        'fire-compare-b-name': 'Baseline', 'fire-compare-b-contribution': '300000',
        'fire-compare-b-return': '7', 'fire-compare-b-inflation': '3.5', 'fire-compare-b-withdrawal': '4',
        'fire-compare-c-name': 'Higher saving', 'fire-compare-c-contribution': '500000',
        'fire-compare-c-return': '8', 'fire-compare-c-inflation': '3.5', 'fire-compare-c-withdrawal': '4'
    });
    await page.locator('#fire-compare-run').click();
    await page.waitForFunction(() => !globalThis.document.querySelector('#fire-compare-results')?.hidden);
    assert.equal(await page.locator('#fire-compare-body tr').count(), 3,
        'comparison should render all three explicitly filled scenarios');
    assert.match(await page.locator('#fire-compare-body').innerText(),
        /Conservative[\s\S]*Baseline[\s\S]*Higher saving/);
    // Content per row: shared inputs and each scenario's own
    // assumptions are echoed, with a status under those assumptions.
    const compareText = await page.locator('#fire-compare-results').innerText();
    assert.match(compareText, /Scenario and assumptions[\s\S]*Projected portfolio[\s\S]*Target corpus[\s\S]*Surplus \/ shortfall[\s\S]*Status/);
    assert.match(compareText, /Contribution ₹2,00,000 \/ year · Return 6% · Inflation 3\.5% · Withdrawal 4%/);
    assert.match(compareText, /Contribution ₹5,00,000 \/ year · Return 8% · Inflation 3\.5% · Withdrawal 4%/);
    assert.match(compareText, /(On track|Shortfall) under assumptions/);
    assert.match(compareText, /Scenarios are not ranked or recommended\./);
    assert.match(compareText, /deterministic illustrations, not forecasts or guarantees/);
    assertNoPageErrors(pageErrors, 'FIRE compare scenarios');

    // FIRE simulator: required and explicit-only fields blank, then
    // filled explicitly; scenario compare likewise.
    await page.goto(baseUrl + '#fire-simulator', { waitUntil: 'load' });
    await assertBlankFields(FIRE_SIMULATOR_REQUIRED_FIELDS, 'FIRE simulator on first use');
    await assertBlankFields(FIRE_SIMULATOR_EXPLICIT_FIELDS, 'FIRE simulator explicit-only fields on first use');
    await fillFields({
        'firesim-age': '40', 'firesim-investable': '5000000', 'firesim-illiquid': '0',
        'firesim-liabilities': '0', 'firesim-monthly': '50000', 'firesim-growth': '5',
        'firesim-return': '8', 'firesim-inflation': '5', 'firesim-expenses': '50000',
        'firesim-withdrawal': '4', 'firesim-target-age': '55', 'firesim-life-age': '85'
    });
    await page.locator('#firesim-form button[type="submit"]').click();
    await page.waitForFunction(() => !globalThis.document.querySelector('#firesim-results')?.hidden);
    assert.match(await page.locator('#firesim-results').innerText(),
        /Your assumptions: return 8\.00%, inflation 5\.00%/,
        'simulator should echo the explicitly chosen assumptions');
    const simulatorText = await page.locator('#firesim-results').innerText();
    assert.match(simulatorText, /contribution ₹50,000\/month growing 5\.00%\/yr/);
    assert.match(simulatorText, /age 40 → target 55 → life expectancy 85\. Simulation only\./);
    assert.match(simulatorText, /Net worth [\s\S]*investable [\s\S]*illiquid excluded/);
    assert.match(simulatorText, /target corpus today ₹/);
    assert.match(simulatorText, /(Balance at target age|Ending balance at age) ₹/);
    assert.match(simulatorText, /Required starting monthly contribution for target age: ₹/);
    assert.match(simulatorText, /Totals over simulated horizon: contributions ₹[\s\S]*withdrawals ₹/);
    assert.match(simulatorText, /Age[\s\S]*Phase[\s\S]*Balance[\s\S]*Target corpus/);
    await assertBlankFields(FIRE_SIMULATOR_EXPLICIT_FIELDS, 'FIRE simulator scenarios before compare');
    await fillFields({
        'firesim-scenario-a-name': 'Lower return', 'firesim-scenario-a-return': '6',
        'firesim-scenario-a-inflation': '5',
        'firesim-scenario-b-name': 'Higher return', 'firesim-scenario-b-return': '10',
        'firesim-scenario-b-inflation': '4'
    });
    await page.locator('#firesim-compare').click();
    assert.match(await page.locator('#firesim-results').innerText(),
        /Scenario comparison[\s\S]*Lower return[\s\S]*Higher return/,
        'simulator comparison should render both explicitly labelled scenarios');
    const simulatorCompareText = await page.locator('#firesim-results').innerText();
    assert.match(simulatorCompareText,
        /your labelled assumptions only; no scenario is ranked or recommended\. Simulation only\./);
    assert.match(simulatorCompareText, /Lower return[\s\S]*6\.00%[\s\S]*5\.00%/);
    assert.match(simulatorCompareText, /Higher return[\s\S]*10\.00%[\s\S]*4\.00%/);
    assert.match(simulatorCompareText, /FI age[\s\S]*Balance at target age[\s\S]*Depletion age/);
    assertNoPageErrors(pageErrors, 'FIRE simulator');

    // Small-viewport wrapping: at 320 CSS pixels every content panel
    // above (now populated where applicable) contains its content —
    // no panel-level or document-level horizontal overflow.
    // Fragment-only navigation keeps the populated results in place.
    await page.setViewportSize({ width: 320, height: 900 });
    for (const [fragment, selector, label] of [
        ['planning', '#planning', 'planning'],
        ['obligations-register', '#obligations-register', 'obligations'],
        ['monthly-report', '#monthly-report', 'monthly report'],
        ['research', '#market-intelligence-lab', 'Market Intelligence Lab'],
        ['database-storage', '#ops-monitoring', 'monitoring'],
        ['fire-planner', '#fire-planner', 'FIRE planner/compare'],
        ['fire-simulator', '#fire-simulator', 'FIRE simulator'],
        ['onboarding-checklist', '#onboarding-checklist', 'onboarding checklist'],
        ['import-management', '#import-management', 'import chooser'],
    ]) {
        await page.goto(baseUrl + '#' + fragment, { waitUntil: 'load' });
        const panel = page.locator(selector);
        assert.ok(await panel.isVisible(), label + ' should remain visible at 320px');
        assert.ok(await panel.evaluate((element) => element.scrollWidth <= element.clientWidth + 1),
            label + ' panel should contain its content at 320px (scrollWidth '
            + await panel.evaluate((element) => element.scrollWidth) + ' vs clientWidth '
            + await panel.evaluate((element) => element.clientWidth) + ')');
        assert.ok(await page.evaluate(() =>
            globalThis.document.documentElement.scrollWidth
                <= globalThis.document.documentElement.clientWidth + 1),
            label + ' should not cause document horizontal overflow at 320px');
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    assertNoPageErrors(pageErrors, 'small-viewport wrapping');

    // Reload blanks planner, compare and simulator assumptions; they
    // are refilled explicitly, never restored from storage/prefills.
    await page.reload({ waitUntil: 'load' });
    // Nav-sync wait: blank asserts must run after app init, or an
    // async prefill could land after the assert and pass unseen.
    await page.waitForFunction(() => globalThis.document
        .querySelector('.nav-item[aria-current="page"]') !== null);
    await assertBlankFields(FIRE_PLANNER_ASSUMPTION_FIELDS, 'FIRE planner after reload');
    await assertBlankFields(FIRE_COMPARE_ASSUMPTION_FIELDS, 'FIRE compare scenarios after reload');
    await assertBlankFields(FIRE_SIMULATOR_REQUIRED_FIELDS, 'FIRE simulator after reload');
    await assertBlankFields(FIRE_SIMULATOR_EXPLICIT_FIELDS, 'FIRE simulator explicit-only fields after reload');
    await page.goto(baseUrl + '#fire-planner', { waitUntil: 'load' });
    await fillFields({
        'fire-current-portfolio': '2500000', 'fire-annual-contribution': '300000',
        'fire-years': '10', 'fire-return': '7', 'fire-inflation': '3.5',
        'fire-spending': '600000', 'fire-withdrawal': '4'
    });
    await page.locator('#fire-planner-form button[type="submit"]').click();
    await page.waitForFunction(() => !globalThis.document.querySelector('#fire-results')?.hidden);
    assert.notEqual((await page.locator('#fire-projected-portfolio').innerText()).trim(), '—',
        'FIRE readiness should calculate again after explicit refill following reload');
    assertNoPageErrors(pageErrors, 'FIRE planner after reload');

    tracker.step('7. reports');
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

    tracker.step('8. audit and backup');
    // 8. Audit & backup: verified workspace backup, backtesting backup, restore.
    await page.reload({ waitUntil: 'load' });
    if (await page.locator('#switch-private-button').isVisible()) {
        await page.locator('#switch-private-button').click();
        await page.waitForFunction(
            () => globalThis.document.querySelector('#workspace-label')?.textContent === 'PRIVATE WORKSPACE',
        );
    }
    await page.goto(baseUrl + '#audit-backup', { waitUntil: 'load' });
    // Fresh-toast wait: the toast retains the previous save's text,
    // so a bare text wait passes stale while this save is in flight
    // and the next step races it (see smoke-harness.mjs).
    await expectToast(page, 'Complete private workspace saved', async () => {
        await page.locator('#database-save-button').click();
    });
    await page.locator('#audit-backup-workspace-button').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#audit-backup-message')?.textContent.includes('Verified SQLite backup created'));
    await page.locator('#audit-backup-backtesting-button').click();
    await page.waitForFunction(() => globalThis.document.querySelector('#audit-backup-list')?.textContent.includes('backup-'));
    await page.waitForFunction(() => globalThis.document.querySelector('#audit-backup-message')?.textContent.includes('Backtesting backup created'));
    // Select the restore button by the backup id the creation
    // message named, not by list position: the list is rebuilt by
    // an async refresh, so position is order-dependent.
    const backupMessage = await page.locator('#audit-backup-message').innerText();
    const createdBackupId = backupMessage.match(/backup-[0-9]+-[0-9a-f-]+/u)?.[0];
    assert.ok(createdBackupId, 'backtesting backup message must name the backup id: ' + backupMessage);
    const restoreRow = page.locator('#audit-backup-list .family-row', { hasText: createdBackupId });
    assert.equal(await restoreRow.count(), 1, 'exactly one audit-backup row for the created backup');
    const restoreButton = restoreRow.locator('button');
    await restoreButton.click();
    // Wait for the armed state instead of reading it immediately: a
    // list rebuild landing between the click and the read resets
    // the button text.
    await page.waitForFunction((backupId) => {
        const rows = [...globalThis.document.querySelectorAll('#audit-backup-list .family-row')];
        const row = rows.find((candidate) => candidate.textContent.includes(backupId));
        return row?.querySelector('button')?.textContent === 'Confirm restore';
    }, createdBackupId);
    assert.equal(await restoreButton.innerText(), 'Confirm restore', 'restore is two-step');
    await expectElementText(page, '#audit-backup-message', 'restored and verified', async () => {
        await restoreButton.click();
    });
    // JSON workspace export: the three new v15 collections must be
    // present as arrays with the entries this journey created, and
    // they must survive a file-input restore.
    const [workspaceDownload] = await Promise.all([
        page.waitForEvent('download'),
        page.locator('#export-button').click(),
    ]);
    const workspaceBackupPath = join(temporaryDirectory, workspaceDownload.suggestedFilename());
    await workspaceDownload.saveAs(workspaceBackupPath);
    const workspaceBackup = JSON.parse(await readFile(workspaceBackupPath, 'utf8'));
    assert.equal(workspaceBackup.schemaVersion, 16, 'the JSON workspace backup must use schema v16');
    assert.ok(Array.isArray(workspaceBackup.ledgerImportTemplates), 'the backup must include ledgerImportTemplates');
    assert.equal(workspaceBackup.ledgerImportTemplates.length, 1, 'the backup must include the E2E template');
    assert.ok(Array.isArray(workspaceBackup.ledgerPendingReviewQueue), 'the backup must include ledgerPendingReviewQueue');
    assert.equal(workspaceBackup.ledgerPendingReviewQueue.length, 1, 'the backup must include the committed queue item');
    assert.equal(workspaceBackup.ledgerPendingReviewQueue[0].status, 'applied', 'the committed queue item must be applied in the backup');
    assert.ok(Array.isArray(workspaceBackup.ledgerReconciliationHistory), 'the backup must include ledgerReconciliationHistory');
    assert.ok(workspaceBackup.ledgerReconciliationHistory.length >= 4, 'the backup must include the server-recorded reconciliation runs');
    assert.ok(Array.isArray(workspaceBackup.ledgerReconciliationRuns), 'the backup must include ledgerReconciliationRuns');
    assert.ok(workspaceBackup.ledgerReconciliationRuns.length >= 4, 'the backup must include the persisted reconciliation runs');
    assert.equal(workspaceBackup.ledgerCorrectionProposals.length, 1, 'the backup must include the correction proposal log');
    assert.equal(workspaceBackup.ledgerCorrectionProposals[0].proposals[0].status, 'applied', 'the backup must include the applied correction proposal');
    // Mission 9 sequence 8: exclusions are disclosed in the file,
    // and the dashboard import history rides along instead of being
    // silently omitted.
    assert.ok(Array.isArray(workspaceBackup.excludedCollections), 'the backup must disclose excluded collections');
    assert.ok(workspaceBackup.excludedCollections.some((entry) => entry.collection === 'serverAuditLog'),
        'the backup must name the server audit log as excluded');
    assert.ok(Array.isArray(workspaceBackup.dashboardImportHistory), 'the backup must include dashboardImportHistory');
    const restoreDialog = armRestorePreview(page, 'accept');
    // Fresh toast carrying the atomic-restore wording: this both
    // proves this restore finished and that the canonical server
    // records were written (a stale toast from an earlier restore
    // cannot satisfy it, the text is cleared before the trigger).
    await expectToast(page, 'Server workspace, family record and account links were restored atomically', async () => {
        await page.locator('#import-file').setInputFiles(workspaceBackupPath);
        await restoreDialog;
    });
    assert.match(await page.locator('#audit-backup-last-drill').innerText(),
        /Last successful restore: \d{4}-\d{2}-\d{2}.*from a workspace backup file/);
    const restored = await page.evaluate(() => ({
        templates: JSON.parse(globalThis.localStorage.getItem('pfo-os.ledger-import-templates.v1') ?? '[]'),
        queue: JSON.parse(globalThis.localStorage.getItem('pfo-os.ledger-pending-review.v1') ?? '[]'),
        history: JSON.parse(globalThis.localStorage.getItem('pfo-os.ledger-reconciliation-history.v1') ?? '[]'),
        runs: JSON.parse(globalThis.localStorage.getItem('pfo-os.ledger-reconciliation-runs.v1') ?? '[]'),
    }));
    assert.equal(restored.templates.length, 1, 'the template must survive the JSON restore');
    assert.equal(restored.queue.length, 1, 'the queue item must survive the JSON restore');
    assert.equal(restored.history.length, workspaceBackup.ledgerReconciliationHistory.length, 'the history entries must survive the JSON restore');
    assert.equal(restored.runs.length, workspaceBackup.ledgerReconciliationRuns.length, 'the persisted runs must survive the JSON restore');
    assertNoPageErrors(pageErrors, 'audit and backup');

    tracker.step('9. login/logout');
    // 9. Login/logout with the operator-token gate enabled.
    await stopServer();
    reopenBacktestWorkspace();
    baseUrl = await startServer(databasePath, {
        ...backtestOptions,
        operatorAuth: { enabled: true, token: OPERATOR_TOKEN },
    });
    // This page shares a browser context with the preceding server instance.
    // Clear host-scoped cookies and wait for the asynchronous auth bootstrap
    // to settle before asserting the gate-on login state.
    await page.context().clearCookies();
    await page.goto(baseUrl, { waitUntil: 'load' });
    await page.waitForFunction(() => {
        const status = globalThis.document.querySelector('#operator-auth-status');
        const login = globalThis.document.querySelector('#operator-auth-login');
        const session = globalThis.document.querySelector('#operator-auth-session');
        return status
            && !status.textContent.includes('Checking operator authentication')
            && (login && !login.hidden || session && !session.hidden);
    });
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

    tracker.pass('product journey — navigation, family setup, ledger seeding, asset entry, import, template → pending → approve → commit, portfolio, snapshot, account connections, reconcile → history, corporate actions, FIRE planner/compare/simulator (blank assumptions, explicit fills, reload), monthly report, Lab/monitoring content, 320px wrapping, reports, backup/restore, login/logout.');
} catch (error) {
    tracker.fail(error);
    // Capture browser-side failure evidence into the temporary directory
    // (uploaded by CI as product-journey-evidence): a screenshot, the
    // DOM, and the collected page/console/request diagnostics. Each
    // capture is best effort and must not mask the original failure.
    if (temporaryDirectory && page) {
        try {
            await page.screenshot({ path: join(temporaryDirectory, 'failure.png'), fullPage: true });
            process.stderr.write('Failure screenshot kept at ' + join(temporaryDirectory, 'failure.png') + '\n');
        } catch (captureError) {
            process.stderr.write('Could not capture failure screenshot: ' + captureError.message + '\n');
        }
        try {
            await writeFile(join(temporaryDirectory, 'failure.html'), await page.content());
            process.stderr.write('Failure DOM kept at ' + join(temporaryDirectory, 'failure.html') + '\n');
        } catch (captureError) {
            process.stderr.write('Could not capture failure DOM: ' + captureError.message + '\n');
        }
        try {
            await writeFile(join(temporaryDirectory, 'failure-diagnostics.json'), JSON.stringify({
                pageErrors,
                consoleErrors: pageDiagnostics.consoleErrors,
                failedRequests: pageDiagnostics.failedRequests,
            }, null, 2));
            process.stderr.write('Failure diagnostics kept at ' + join(temporaryDirectory, 'failure-diagnostics.json') + '\n');
        } catch (captureError) {
            process.stderr.write('Could not capture failure diagnostics: ' + captureError.message + '\n');
        }
    }
    process.exitCode = 1;
} finally {
    await tracker.cleanup(async () => {
        try { await browser?.close(); } catch { /* already closed */ }
        await stopServer();
        try { backtestWorkspace?.close(); } catch { /* already closed */ }
        if (temporaryDirectory) {
            // Keep the evidence on failure so CI can upload the temporary
            // directory (server database, downloads, backtesting store) as
            // an artifact; a passing run cleans up after itself.
            if (process.exitCode) {
                process.stderr.write('Product journey failed; temporary evidence kept at ' + temporaryDirectory + '\n');
            } else {
                await rm(temporaryDirectory, { recursive: true, force: true });
            }
        }
    });
}
