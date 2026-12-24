/**
 * Mission 7 HTTP-level product journey (no browser required).
 *
 * Exercises the same server paths the browser journey in
 * `e2e-product-journey.mjs` drives through the UI, using plain HTTP
 * against a loopback-only server with temporary storage:
 *
 *   1. The dashboard page serves and contains the new product areas
 *      (family setup, asset-class views, audit & backup, import
 *      templates, pending review, portfolio snapshot, reconciliation
 *      history, account connections) and the `@pfo/*` import map the
 *      snapshot view uses.
 *   2. Family-wealth record: 404 before save, save, read-back,
 *      invalid member reference refused (400, stored record intact),
 *      stale expectedUpdatedAt refused (409), and the record survives
 *      a server restart on the same database.
 *   3. Workspace: 404 before save, schema-v16 save (with one import
 *      template, one pending-review item and one reconciliation-history
 *      entry, plus the corporate-action acceptance ledger: buy 10 @
 *      ₹100, sell 5 @ ₹70, valued at ₹60), read-back, stale save
 *      refused (409), a schema-v14 payload refused (400 — the server
 *      only accepts the current version; v14 stored snapshots migrate
 *      to v16 on open, covered by workspace-database.test.mjs),
 *      database status + integrity, and a verified online backup.
 *   3b. Corporate actions (Mission 9, C1): evidence list starts
 *      empty, a 2-for-1 split and a ₹5/share dividend are recorded
 *      (pending), confirmed, and the preview reconciles the
 *      hand-computed before/after positions (15 shares, cost ₹750,
 *      realised ₹100, dividend ₹75, market ₹900, unrealised ₹150);
 *      the evidence survives a workspace read-back. The collections
 *      endpoint — the source the dashboard hydrates absent mirrors
 *      from — carries the evidence alongside the other collections;
 *      a dividend correction (new record, same eventId, ₹6/share)
 *      leaves the original untouched and the corrected preview
 *      reports ₹90 of dividend income, everything else unchanged;
 *      the full payload round-trips through the workspace save path.
 *   3d. Reconciliation loop (Mission 9, sequence 3): statement
 *      evidence with a missing dividend is reconciled on the
 *      server, the finding generates a correction proposal, the
 *      proposal is approved and applied, and a re-run shows the
 *      row matched; an identical re-run duplicates nothing.
 *   4. Backtesting: dataset import (201), dataset list, integrity,
 *      managed backup create + list, managed restore (201), unknown
 *      restore id refused (404).
 *   5. Operator auth: gate off (status disabled, login 404) and gate
 *      on (workspace 401 unauthenticated, wrong token 401, right token
 *      signs in with a session cookie, session + workspace work,
 *      logout ends the session).
 *   6. Restart readiness: the server is stopped and restarted twice
 *      on the same database, each time with a freshly re-opened
 *      backtesting workspace (the server closes the injected workspace
 *      on close, so reusing it answers 500 for dataset calls — the
 *      latent pattern the browser journey had before PR #511). A
 *      request in flight as the server stops settles (completes or is
 *      refused) instead of hanging, and after the gate-off restart the
 *      journey verifies the expected-status contract: database/status
 *      and database/integrity 200, backtesting/backups and
 *      backtesting/datasets 200 with the imported dataset still
 *      present, family-wealth and workspace read back identical to
 *      what was written before the restart, a managed backup created
 *      and listed after the restart, and backtesting/runs 503 with
 *      the configuration message (no run workspace is injected).
 *
 * No real household data is used: the family record, workspace
 * records and backtest dataset are synthetic fixtures (the backtest
 * CSV is the canonical two-bar fixture also used by serve.test.mjs).
 * The operator token is a synthetic test-only value generated for
 * this run; it is never written to the repository.
 *
 * Client-side-only journeys (FIRE planner calculation, CSV import
 * through the file input, the add-record dialog, localStorage ledger
 * views) cannot be exercised over HTTP; they are covered by the
 * browser journey in CI.
 */
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
/* global AbortSignal, fetch */
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { once } from 'node:events';
import { createDashboardServer } from './serve.mjs';
import { createSmokeTracker } from './smoke-harness.mjs';

import { BacktestDatasetWorkspace } from '../../packages/backtesting/dist/index.js';

const tracker = createSmokeTracker('HTTP journey');

const OPERATOR_TOKEN = 'e2e-http-journey-' + 'x'.repeat(32);

const FAMILY_RECORD = {
    format: 'pfo-family-wealth-record-v1', version: 1, recordId: 'http-journey-family-1',
    recordedAt: '2026-12-01T00:00:00.000Z', asOf: '2026-11-30T00:00:00.000Z', currency: 'INR',
    members: [{ id: 'member-self', name: 'HTTP Self', relationship: 'self' }],
    institutions: [{ id: 'inst-synthetic', name: 'Synthetic Bank', kind: 'bank' }],
    accounts: [{
        id: 'acct-savings', name: 'HTTP savings', memberId: 'member-self', institutionId: 'inst-synthetic',
        type: 'Other', currency: 'INR', ownershipBasis: 'actual', fractionalSharesAllowed: false,
    }],
    manualHoldings: [{
        id: 'holding-flat', memberId: 'member-self', accountId: 'acct-savings', assetClass: 'Real estate',
        description: 'HTTP test flat', valueMinorUnits: 500000000, ownershipBasis: 'actual',
        valuationBasis: 'verified', valuationSource: 'Synthetic test deed',
        asOf: '2026-11-30T00:00:00.000Z', recordedAt: '2026-12-01T00:00:00.000Z',
    }],
    // Mission 9 sequence 5: liabilities in the canonical server record.
    liabilities: [{
        memberId: 'member-self', accountId: 'acct-savings', institutionId: 'inst-synthetic',
        description: 'HTTP home loan', amountMinorUnits: 145000000, basis: 'verified',
    }],
};

const WORKSPACE_PAYLOAD = {
    schemaVersion: 16, currency: 'INR', exportedAt: '2026-11-30T00:00:00.000Z',
    records: [{ id: 'http-record-1', name: 'HTTP savings', category: 'Cash', type: 'asset', value: 250000 }],
    goals: [], cashFlowEntries: [], budgets: [], historicalSnapshots: [],
    // Corporate-action acceptance ledger (Mission 9, C1): buy 10 @ ₹100,
    // sell 5 @ ₹70, valued at ₹60 on 2026-11-30. The pending-review
    // candidate below references the same account and instrument.
    investmentAccounts: [{ id: 'http-acct-1', name: 'HTTP Brokerage', institution: 'HTTP Broker', type: 'Brokerage', currency: 'INR' }],
    investmentInstruments: [{ id: 'http-instrument-1', name: 'HTTP Equity', type: 'Equity', currency: 'INR', symbol: 'HTTP', exchange: 'NSE' }],
    investmentTransactions: [
        { id: 'http-tx-buy', accountId: 'http-acct-1', instrumentId: 'http-instrument-1', type: 'Purchase', date: '2026-01-05T00:00:00.000Z', recordedAt: '2026-01-05T00:00:00.000Z', cashAmount: { amount: -1000, currency: 'INR' }, quantity: 10, unitPrice: { amount: 100, currency: 'INR' } },
        { id: 'http-tx-sell', accountId: 'http-acct-1', instrumentId: 'http-instrument-1', type: 'Sale', date: '2026-02-15T00:00:00.000Z', recordedAt: '2026-02-15T00:00:00.000Z', cashAmount: { amount: 350, currency: 'INR' }, quantity: 5, unitPrice: { amount: 70, currency: 'INR' } },
    ],
    investmentValuations: [{ instrumentId: 'http-instrument-1', price: { amount: 60, currency: 'INR' }, asOf: '2026-11-30T00:00:00.000Z', recordedAt: '2026-11-30T00:00:00.000Z', sourceType: 'manual', sourceName: 'User-entered valuation' }],
    investmentCashAccounts: [],
    investmentCashMovements: [], investmentCashTransfers: [], investmentCashStatements: [],
    investmentAllocationPolicies: [], investmentConcentrationPolicies: [], investmentExposureClassifications: [],
    investmentExposurePolicies: [], investmentDrawdownSnapshots: [], investmentDrawdownCalendars: [],
    investmentStatementEvidence: [], familyMembers: [], familyInstitutions: [], familyAccounts: [],
    familyManualHoldings: [], familyLiabilities: [],
    ledgerImportTemplates: [{
        templateId: 'http-broker-template', name: 'HTTP broker statement',
        providerId: 'http-broker', providerName: 'HTTP Broker',
        mapping: {
            accountId: 'http-acct-1', currency: 'INR', dateFormat: 'yyyy-mm-dd',
            dateColumn: 'Trade Date', instrumentColumn: 'Symbol', externalReferenceColumn: 'Reference',
            typeColumn: 'Type', typeValues: { BUY: 'Purchase', SELL: 'Sale' },
            amountColumn: 'Amount', quantityColumn: 'Qty', unitPriceColumn: 'Price',
        },
        createdAt: '2026-11-10T00:00:00.000Z', updatedAt: '2026-11-10T00:00:00.000Z',
        createdBy: 'HTTP journey',
    }],
    ledgerPendingReviewQueue: [{
        itemId: 'http-pending-1', sourceName: 'HTTP broker statement',
        templateId: 'http-broker-template', status: 'pending',
        createdAt: '2026-11-10T00:00:00.000Z', createdBy: 'HTTP journey',
        candidate: {
            id: 'http-tx-1', accountId: 'http-acct-1', instrumentId: 'http-instrument-1', type: 'Purchase',
            cashAmountPaise: -1050000, unitPricePaise: 210000, currency: 'INR',
            quantity: 5, date: '2026-11-15T00:00:00.000Z', recordedAt: '2026-11-15T00:00:00.000Z',
            externalReference: 'HTTP-REF-1',
        },
        history: [{ action: 'created', at: '2026-11-10T00:00:00.000Z', by: 'HTTP journey', note: 'Synthetic pending candidate' }],
    }],
    ledgerReconciliationHistory: [{
        entryId: 'http-recon-1', reportKind: 'statement-comparison',
        asOf: '2026-11-30T00:00:00.000Z', generatedAt: '2026-12-01T00:00:00.000Z',
        sourceName: 'HTTP broker statement', status: 'reconciled', transactionCount: 1,
        mismatchCount: 0, unmatchedCount: 0, ambiguousCount: 0, findingCount: 0,
        reportDigest: createHash('sha256').update('HTTP reconciliation report\n').digest('hex'),
    }],
    investmentCorporateActions: [], accountLinks: [], ledgerCorrectionProposals: [],
    ledgerReconciliationFindings: [], investmentLedgerImportOutcomes: [],
};

const BACKTEST_CSV = [
    '#PFO-BACKTEST-DATASET,1,OHLCV',
    'startAt,endAt,open,high,low,close,volume,availableAt,recordedAt,providerInstrumentId',
    '2026-01-01T00:00:00.000Z,2026-01-01T10:00:00.000Z,100,110,95,105,1000,2026-01-01T10:05:00.000Z,2026-01-01T11:00:00.000Z,SYN-1',
    '2026-01-02T00:00:00.000Z,2026-01-02T10:00:00.000Z,110,120,108,115,1200,2026-01-02T10:05:00.000Z,2026-01-02T11:00:00.000Z,SYN-1',
].join('\r\n') + '\r\n';

const BACKTEST_METADATA = {
    id: 'http-journey-fixture', version: 1,
    instrument: { instrumentId: 'instrument-1', name: 'Synthetic HTTP instrument', currency: 'INR', symbol: 'SYN', exchange: 'NSE' },
    interval: '1d', adjustmentBasis: 'unadjusted', marketTimeZone: 'Asia/Kolkata',
    source: {
        kind: 'user-supplied', name: 'Synthetic fixture', licenseName: 'Synthetic fixture terms',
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
let temporaryDirectory;
let backtestWorkspace;
let backtestOptions;

/**
 * The safe managed restore, mirroring startDashboardServer: a backup
 * is restored into a fresh generation directory (never over the live
 * store) and integrity-checked before the server reports success.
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

async function call(origin, path, init = {}) {
    // Bounded wait: a hung request must fail this step, not hang
    // until the CI job timeout with no step context. 30s matches the
    // Playwright default the browser journeys already use.
    const response = await fetch(origin + path, { signal: AbortSignal.timeout(30000), ...init });
    const text = await response.text();
    let body = null;
    try { body = JSON.parse(text); } catch { /* HTML or plain-text body */ }
    return { status: response.status, headers: response.headers, body, text };
}

function jsonBody(value) {
    return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) };
}

try {
    temporaryDirectory = await mkdtemp(join(tmpdir(), 'pfo-e2e-http-'));
    const databasePath = join(temporaryDirectory, 'pfo-os.sqlite');
    const storageRoot = join(temporaryDirectory, 'backtesting');
    backtestWorkspace = BacktestDatasetWorkspace.open({
        env: {
            PFO_BACKTEST_CATALOG_PATH: join(storageRoot, 'catalog', 'catalog.sqlite'),
            PFO_BACKTEST_ARTIFACT_DIRECTORY: join(storageRoot, 'artifacts'),
        },
        repositoryRoot: process.cwd(),
    });
    const backupDirectory = join(storageRoot, 'managed-backups');
    backtestOptions = {
        backtestWorkspace,
        backtestBackupDirectory: backupDirectory,
        restoreBacktestBackup: makeRestoreBacktestBackup(storageRoot, backupDirectory),
    };

    // The server closes the workspace it was given when it stops
    // (serve.mjs closes the injected backtestWorkspace on server
    // close), so a restarted server must get a freshly opened workspace
    // on the same catalog — the same pattern the browser journey uses
    // (reopenBacktestWorkspace in e2e-product-journey.mjs). Reusing the
    // closed object makes every dataset call answer 500. Re-opening
    // re-attaches to the existing catalog; the imported dataset is
    // still there.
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
    let origin = await startServer(databasePath, backtestOptions);

    tracker.step('1. dashboard page serves');
    // 1. The dashboard page serves with the new product areas.
    const page = await call(origin, '');
    assert.equal(page.status, 200);
    for (const section of ['id="family-setup"', 'id="asset-class-mutual-funds"', 'id="asset-class-indian-equities"',
        'id="asset-class-fixed-income-retirement"', 'id="asset-class-real-estate"', 'id="audit-backup"',
        'id="ledger-import-templates"', 'id="ledger-pending-review"', 'id="investment-corporate-actions"', 'id="investment-portfolio-snapshot"',
        'id="ledger-reconciliation-history"', 'id="account-connections"']) {
        assert.ok(page.text.includes(section), 'dashboard page must contain ' + section);
    }
    assert.ok(page.text.includes('"@pfo/models"'), 'dashboard page must contain the @pfo/models import map');
    assert.ok(page.text.includes('"@pfo/analytics"'), 'dashboard page must contain the @pfo/analytics import map');
    assert.ok(!page.text.includes('<script src="e2e-'), 'dashboard page must not reference test scripts');

    tracker.step('2. family-wealth round-trip');
    // 2. Family-wealth record round-trip with fail-closed guards.
    assert.equal((await call(origin, 'api/v1/family-wealth')).status, 404);
    const familySave = await call(origin, 'api/v1/family-wealth',
        { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ record: FAMILY_RECORD, expectedUpdatedAt: null }) });
    assert.equal(familySave.status, 200);
    assert.equal(familySave.body.memberCount, 1);
    assert.equal(familySave.body.manualHoldingCount, 1);
    assert.equal(familySave.body.liabilityCount, 1);
    const familyRead = await call(origin, 'api/v1/family-wealth');
    assert.equal(familyRead.status, 200);
    assert.deepEqual(familyRead.body.record, FAMILY_RECORD);
    const brokenLiability = { ...FAMILY_RECORD, liabilities: [{ ...FAMILY_RECORD.liabilities[0], memberId: 'member-ghost' }] };
    const rejectedLiability = await call(origin, 'api/v1/family-wealth',
        { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ record: brokenLiability, expectedUpdatedAt: familyRead.body.updatedAt }) });
    assert.equal(rejectedLiability.status, 400, 'a liability referencing an unknown member must be refused');
    const broken = { ...FAMILY_RECORD, accounts: [{ ...FAMILY_RECORD.accounts[0], memberId: 'member-ghost' }] };
    const rejected = await call(origin, 'api/v1/family-wealth',
        { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ record: broken, expectedUpdatedAt: familyRead.body.updatedAt }) });
    assert.equal(rejected.status, 400);
    assert.equal((await call(origin, 'api/v1/family-wealth')).body.record.accounts[0].memberId, 'member-self');
    const stale = await call(origin, 'api/v1/family-wealth',
        { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ record: FAMILY_RECORD, expectedUpdatedAt: '2020-01-01T00:00:00.000Z' }) });
    assert.equal(stale.status, 409);

    tracker.step('2b. account links');
    // 2b. Account links server record (Mission 9 sequence 5): saved
    // before any workspace snapshot exists, duplicate pairs refused,
    // tombstones preserved by the extend-only merge.
    const linksEmpty = await call(origin, 'api/v1/account-links');
    assert.equal(linksEmpty.status, 200);
    assert.deepEqual(linksEmpty.body, { accountLinks: [], updatedAt: null });
    const httpLink = {
        id: '11111111-1111-4111-8111-111111111111', familyAccountId: 'acct-savings',
        investmentAccountId: 'http-acct-1', linkedAt: '2026-12-01T00:00:00.000Z',
        linkedBy: 'HTTP journey', status: 'linked',
        history: [{ at: '2026-12-01T00:00:00.000Z', by: 'HTTP journey', action: 'linked' }],
    };
    const linksSave = await call(origin, 'api/v1/account-links',
        { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accountLinks: [httpLink], expectedUpdatedAt: null }) });
    assert.equal(linksSave.status, 200);
    assert.equal(linksSave.body.linkedCount, 1);
    const duplicatePair = await call(origin, 'api/v1/account-links',
        { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accountLinks: [{ ...httpLink, id: '22222222-2222-4222-8222-222222222222' }], expectedUpdatedAt: linksSave.body.updatedAt }) });
    assert.equal(duplicatePair.status, 400, 'a second record for the same pair must be refused');
    const httpTombstone = {
        ...httpLink, status: 'unlinked',
        history: [...httpLink.history, { at: '2026-12-01T01:00:00.000Z', by: 'HTTP journey', action: 'unlinked' }],
    };
    const linksUnlink = await call(origin, 'api/v1/account-links',
        { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accountLinks: [httpTombstone], expectedUpdatedAt: linksSave.body.updatedAt }) });
    assert.equal(linksUnlink.status, 200);
    assert.equal(linksUnlink.body.linkedCount, 0);
    const linksStaleSave = await call(origin, 'api/v1/account-links',
        { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accountLinks: [], expectedUpdatedAt: linksUnlink.body.updatedAt }) });
    assert.equal(linksStaleSave.status, 200);
    assert.deepEqual(linksStaleSave.body.accountLinks, [httpTombstone],
        'an empty collection from a new origin must not drop the tombstone');

    tracker.step('3. workspace round-trip');
    // 3. Workspace round-trip, status, integrity, verified backup.
    assert.equal((await call(origin, 'api/v1/workspace')).status, 404);
    const workspaceSave = await call(origin, 'api/v1/workspace',
        { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ payload: WORKSPACE_PAYLOAD, expectedUpdatedAt: null }) });
    assert.equal(workspaceSave.status, 200);
    assert.equal(workspaceSave.body.recordCount, 1);
    const workspaceRead = await call(origin, 'api/v1/workspace');
    assert.equal(workspaceRead.status, 200);
    assert.deepEqual(workspaceRead.body.payload, WORKSPACE_PAYLOAD);
    assert.equal(workspaceRead.body.payload.ledgerImportTemplates.length, 1, 'the saved workspace must round-trip its import template');
    assert.equal(workspaceRead.body.payload.ledgerPendingReviewQueue.length, 1, 'the saved workspace must round-trip its pending-review item');
    assert.equal(workspaceRead.body.payload.ledgerReconciliationHistory.length, 1, 'the saved workspace must round-trip its reconciliation-history entry');
    const workspaceStale = await call(origin, 'api/v1/workspace',
        { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ payload: WORKSPACE_PAYLOAD, expectedUpdatedAt: '2020-01-01T00:00:00.000Z' }) });
    assert.equal(workspaceStale.status, 409);
    // A schema-v14 payload is refused: the server only accepts the
    // current version (v14 stored snapshots migrate to v16 on open,
    // covered by workspace-database.test.mjs).
    const workspaceV14 = await call(origin, 'api/v1/workspace',
        { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ payload: { ...WORKSPACE_PAYLOAD, schemaVersion: 14 }, expectedUpdatedAt: workspaceRead.body.updatedAt }) });
    assert.equal(workspaceV14.status, 400);
    assert.equal((await call(origin, 'api/v1/workspace')).body.payload.schemaVersion, 16, 'the rejected v14 save must leave the v16 snapshot intact');
    assert.equal((await call(origin, 'api/v1/database/status')).status, 200);
    assert.equal((await call(origin, 'api/v1/database/status')).body.hasWorkspace, true);
    const integrity = await call(origin, 'api/v1/database/integrity');
    assert.equal(integrity.status, 200);
    assert.equal(integrity.body.ok, true);
    const dbBackup = await call(origin, 'api/v1/database/backup', { method: 'POST' });
    assert.equal(dbBackup.status, 201);
    assert.equal(typeof dbBackup.body.filename, 'string');

    tracker.step('3b. corporate actions');
    // 3b. Corporate actions (Mission 9, C1): record, confirm and preview.
    // Hand-computed from the acceptance ledger: buy 10 @ ₹100, 2-for-1
    // split, sell 5 @ ₹70, dividend ₹5/share on 15 held, valued at ₹60
    // -> 15 shares, cost ₹750, realised ₹100, dividend ₹75, market
    // ₹900, unrealised ₹150; net gain ₹325.
    const emptyActions = await call(origin, 'api/v1/ledger/corporate-actions');
    assert.equal(emptyActions.status, 200);
    assert.deepEqual(emptyActions.body.records, []);
    let actionVersion = workspaceRead.body.updatedAt;
    const splitAction = await call(origin, 'api/v1/ledger/corporate-actions', jsonBody({
        record: {
            id: 'http-evidence-split-1', eventId: 'http-event-split-1', instrumentId: 'http-instrument-1', type: 'split',
            effectiveAt: '2026-02-01T00:00:00.000Z', availableAt: '2026-01-15T00:00:00.000Z',
            sourceKind: 'exchange', sourceEvidenceId: 'http-nse-circular-1', factor: 2, createdBy: 'HTTP journey',
        },
        expectedUpdatedAt: actionVersion,
    }));
    assert.equal(splitAction.status, 200);
    assert.equal(splitAction.body.record.validationStatus, 'pending');
    assert.equal(splitAction.body.record.evidenceKind, 'verified');
    actionVersion = splitAction.body.updatedAt;
    const dividendAction = await call(origin, 'api/v1/ledger/corporate-actions', jsonBody({
        record: {
            id: 'http-evidence-dividend-1', eventId: 'http-event-dividend-1', instrumentId: 'http-instrument-1', type: 'dividend',
            effectiveAt: '2026-03-01T00:00:00.000Z', availableAt: '2026-02-20T00:00:00.000Z',
            sourceKind: 'provider', sourceEvidenceId: 'http-provider-feed-1', amountPerShareMinorUnits: 500, createdBy: 'HTTP journey',
        },
        expectedUpdatedAt: actionVersion,
    }));
    assert.equal(dividendAction.status, 200);
    actionVersion = dividendAction.body.updatedAt;
    for (const recordId of ['http-evidence-split-1', 'http-evidence-dividend-1']) {
        const confirmed = await call(origin, `api/v1/ledger/corporate-actions/${recordId}/confirm`,
            jsonBody({ by: 'HTTP journey', expectedUpdatedAt: actionVersion }));
        assert.equal(confirmed.status, 200);
        assert.equal(confirmed.body.record.validationStatus, 'valid');
        actionVersion = confirmed.body.updatedAt;
    }
    const asOfToday = `${new Date().toISOString().slice(0, 10)}T23:59:59.999Z`;
    const preview = await call(origin, `api/v1/ledger/corporate-actions/preview?asOf=${asOfToday}`);
    assert.equal(preview.status, 200);
    assert.equal(preview.body.setReport.valid, true);
    assert.equal(preview.body.resolvedActions.length, 2);
    assert.equal(preview.body.refusal, null);
    assert.equal(preview.body.before[0].quantity, 5);
    assert.equal(preview.body.before[0].costBasis.amount, 500);
    assert.equal(preview.body.before[0].realizedGain.amount, -150);
    assert.equal(preview.body.after[0].quantity, 15);
    assert.equal(preview.body.after[0].costBasis.amount, 750);
    assert.equal(preview.body.after[0].realizedGain.amount, 100);
    assert.equal(preview.body.after[0].dividendIncome.amount, 75);
    assert.equal(preview.body.after[0].marketValue.amount, 900);
    assert.equal(preview.body.after[0].unrealizedGain.amount, 150);
    const workspaceAfterActions = await call(origin, 'api/v1/workspace');
    assert.equal(workspaceAfterActions.body.payload.investmentCorporateActions.length, 2);

    // The collections endpoint is the source the dashboard hydrates
    // absent mirrors from; it must carry the evidence alongside the
    // other collections, with the same snapshot version.
    const collections = await call(origin, 'api/v1/ledger/collections');
    assert.equal(collections.status, 200);
    assert.equal(collections.body.investmentCorporateActions.length, 2);
    assert.deepEqual(collections.body.investmentCorporateActions.map((record) => record.id), ['http-evidence-split-1', 'http-evidence-dividend-1']);
    assert.ok(collections.body.investmentCorporateActions.every((record) => record.validationStatus === 'valid'));
    assert.equal(collections.body.templates.length, 1);
    assert.equal(collections.body.pendingReviewItems.length, 1);
    assert.equal(collections.body.reconciliationEntries.length, 1);
    assert.equal(collections.body.updatedAt, actionVersion);

    // A correction is a new record with the same eventId and a later
    // recordedAt; the original is never rewritten. The corrected
    // dividend is ₹6/share, so the resolved preview reports ₹90 of
    // dividend income on 15 held shares and nothing else changes.
    const correctedDividend = await call(origin, 'api/v1/ledger/corporate-actions', jsonBody({
        record: {
            id: 'http-evidence-dividend-2', eventId: 'http-event-dividend-1', instrumentId: 'http-instrument-1', type: 'dividend',
            effectiveAt: '2026-03-01T00:00:00.000Z', availableAt: '2026-02-20T00:00:00.000Z',
            sourceKind: 'provider', sourceEvidenceId: 'http-provider-feed-1', amountPerShareMinorUnits: 600, createdBy: 'HTTP journey',
        },
        expectedUpdatedAt: actionVersion,
    }));
    assert.equal(correctedDividend.status, 200);
    assert.equal(correctedDividend.body.record.validationStatus, 'pending');
    actionVersion = correctedDividend.body.updatedAt;
    const confirmedCorrection = await call(origin, 'api/v1/ledger/corporate-actions/http-evidence-dividend-2/confirm',
        jsonBody({ by: 'HTTP journey', expectedUpdatedAt: actionVersion }));
    assert.equal(confirmedCorrection.status, 200);
    assert.equal(confirmedCorrection.body.record.validationStatus, 'valid');
    actionVersion = confirmedCorrection.body.updatedAt;
    const collectionsAfterCorrection = await call(origin, 'api/v1/ledger/collections');
    assert.equal(collectionsAfterCorrection.status, 200);
    assert.equal(collectionsAfterCorrection.body.investmentCorporateActions.length, 3);
    const originalDividend = collectionsAfterCorrection.body.investmentCorporateActions.find((record) => record.id === 'http-evidence-dividend-1');
    assert.equal(originalDividend.amountPerShareMinorUnits, 500);
    assert.equal(originalDividend.validationStatus, 'valid');
    assert.equal(originalDividend.history.length, 2);
    const correctedPreview = await call(origin, `api/v1/ledger/corporate-actions/preview?asOf=${asOfToday}`);
    assert.equal(correctedPreview.status, 200);
    assert.equal(correctedPreview.body.setReport.valid, true);
    assert.equal(correctedPreview.body.resolvedActions.length, 2);
    assert.equal(correctedPreview.body.refusal, null);
    assert.equal(correctedPreview.body.after[0].quantity, 15);
    assert.equal(correctedPreview.body.after[0].costBasis.amount, 750);
    assert.equal(correctedPreview.body.after[0].realizedGain.amount, 100);
    assert.equal(correctedPreview.body.after[0].dividendIncome.amount, 90);
    assert.equal(correctedPreview.body.after[0].marketValue.amount, 900);
    assert.equal(correctedPreview.body.after[0].unrealizedGain.amount, 150);
    assert.deepEqual(correctedPreview.body.unappliedActions, []);

    // Sequence 4 + Mission 10: confirming a rights issue and a
    // symbol change no longer refuses the whole preview. Rights are
    // returned explicitly unapplied with reason and flagged on the
    // after position; the symbol change is identity continuity
    // (holdings keyed by instrument id) returned in symbolChanges.
    // The applied numbers do not change.
    for (const record of [
        {
            id: 'http-evidence-rights-1', eventId: 'http-event-rights-1', instrumentId: 'http-instrument-1', type: 'rights',
            effectiveAt: '2026-02-10T00:00:00.000Z', availableAt: '2026-01-15T00:00:00.000Z',
            sourceKind: 'exchange', sourceEvidenceId: 'http-nse-rights-1', createdBy: 'HTTP journey',
        },
        {
            id: 'http-evidence-symbol-1', eventId: 'http-event-symbol-1', instrumentId: 'http-instrument-1', type: 'symbol-change',
            effectiveAt: '2026-04-01T00:00:00.000Z', availableAt: '2026-03-15T00:00:00.000Z',
            sourceKind: 'exchange', sourceEvidenceId: 'http-nse-symbol-1',
            previousSymbol: 'OLDSYM', newSymbol: 'NEWSYM', createdBy: 'HTTP journey',
        },
    ]) {
        const created = await call(origin, 'api/v1/ledger/corporate-actions',
            jsonBody({ record, expectedUpdatedAt: actionVersion }));
        assert.equal(created.status, 200);
        actionVersion = created.body.updatedAt;
        const confirmed = await call(origin, `api/v1/ledger/corporate-actions/${record.id}/confirm`,
            jsonBody({ by: 'HTTP journey', expectedUpdatedAt: actionVersion }));
        assert.equal(confirmed.status, 200);
        assert.equal(confirmed.body.record.validationStatus, 'valid');
        actionVersion = confirmed.body.updatedAt;
    }
    const unappliedPreview = await call(origin, `api/v1/ledger/corporate-actions/preview?asOf=${asOfToday}`);
    assert.equal(unappliedPreview.status, 200);
    assert.equal(unappliedPreview.body.refusal, null);
    assert.equal(unappliedPreview.body.resolvedActions.length, 2);
    assert.deepEqual(
        unappliedPreview.body.unappliedActions.map((entry) => entry.type),
        ['rights'],
    );
    assert.match(unappliedPreview.body.unappliedActions[0].reason, /ruling 3A/);
    assert.equal(unappliedPreview.body.symbolChanges.length, 1);
    assert.equal(unappliedPreview.body.symbolChanges[0].previousSymbol, 'OLDSYM');
    assert.equal(unappliedPreview.body.symbolChanges[0].newSymbol, 'NEWSYM');
    assert.equal(unappliedPreview.body.after[0].quantity, 15);
    assert.equal(unappliedPreview.body.after[0].dividendIncome.amount, 90);
    assert.equal(unappliedPreview.body.after[0].unappliedCorporateActions.length, 1);
    assert.deepEqual(unappliedPreview.body.after[0].possibleDividendDoubleCounts, []);

    // The full payload — evidence included — round-trips through the
    // workspace save path the dashboard's database save uses: export,
    // save back unchanged, read again. Nothing is lost or rewritten.
    const exported = await call(origin, 'api/v1/workspace');
    assert.equal(exported.status, 200);
    assert.equal(exported.body.payload.investmentCorporateActions.length, 5);
    const savedBack = await call(origin, 'api/v1/workspace',
        { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ payload: exported.body.payload, expectedUpdatedAt: exported.body.updatedAt }) });
    assert.equal(savedBack.status, 200);
    const reread = await call(origin, 'api/v1/workspace');
    assert.equal(reread.body.payload.investmentCorporateActions.length, 5);
    const rereadOriginal = reread.body.payload.investmentCorporateActions.find((record) => record.id === 'http-evidence-dividend-1');
    assert.equal(rereadOriginal.amountPerShareMinorUnits, 500);
    assert.equal(rereadOriginal.history.length, 2);
    actionVersion = reread.body.updatedAt;

    tracker.step('3c. import sessions');
    // 3c. Import sessions (Mission 9, sequence 2): preview persists a
    // restart-safe session, partial commit approves one row, resume
    // commits the rest, and a repeated commit duplicates nothing.
    const importContent = JSON.stringify({
        format: 'PFO-INVESTMENT-LEDGER', formatVersion: 1,
        sourceName: 'http-broker-export.json', exportedAt: '2026-12-01T00:00:00.000Z',
        transactionCount: 2,
        transactions: [
            { id: 'http-import-tx-1', accountId: 'http-acct-1', instrumentId: 'http-instrument-1', type: 'Purchase', date: '2026-03-02T00:00:00.000Z', recordedAt: '2026-03-02T00:00:00.000Z', quantity: 2, unitPricePaise: 5000, cashAmountPaise: -10000, currency: 'INR' },
            { id: 'http-import-tx-2', accountId: 'http-acct-1', instrumentId: 'http-instrument-1', type: 'Purchase', date: '2026-03-03T00:00:00.000Z', recordedAt: '2026-03-03T00:00:00.000Z', quantity: 1, unitPricePaise: 5000, cashAmountPaise: -5000, currency: 'INR' },
        ],
    });
    const sessionCreated = await call(origin, 'api/v1/ledger/import-sessions/preview',
        jsonBody({ expectedUpdatedAt: actionVersion, sessionId: 'http-session-1', sourceName: 'http-broker-export.json', format: 'json', content: importContent }));
    assert.equal(sessionCreated.status, 200, 'import session preview: ' + JSON.stringify(sessionCreated.body));
    assert.equal(sessionCreated.body.session.status, 'previewed');
    assert.equal(sessionCreated.body.summary.resumable, true);
    const sessionPartial = await call(origin, 'api/v1/ledger/import-sessions/http-session-1/commit',
        jsonBody({ expectedUpdatedAt: sessionCreated.body.updatedAt, approvedRowIndexes: [0] }));
    assert.equal(sessionPartial.status, 200);
    assert.deepEqual(sessionPartial.body.report.rows.map((row) => row.outcome), ['committed', 'skipped-not-approved']);
    assert.equal(sessionPartial.body.session.status, 'partially-committed');
    const sessionList = await call(origin, 'api/v1/ledger/import-sessions');
    assert.equal(sessionList.status, 200);
    assert.equal(sessionList.body.sessions.length, 1);
    assert.equal(sessionList.body.sessions[0].resumable, true);
    const sessionResumed = await call(origin, 'api/v1/ledger/import-sessions/http-session-1/resume',
        jsonBody({ expectedUpdatedAt: sessionPartial.body.updatedAt, content: importContent }));
    assert.equal(sessionResumed.status, 200);
    assert.deepEqual(sessionResumed.body.report.rows.map((row) => row.outcome), ['already-committed', 'committed']);
    assert.equal(sessionResumed.body.session.status, 'completed');
    const sessionRepeated = await call(origin, 'api/v1/ledger/import-sessions/http-session-1/commit',
        jsonBody({ expectedUpdatedAt: sessionResumed.body.updatedAt }));
    assert.equal(sessionRepeated.status, 200);
    assert.equal(sessionRepeated.body.report.committedCount, 0);
    assert.equal(sessionRepeated.body.report.alreadyCommittedCount, 2);
    const workspaceAfterImport = await call(origin, 'api/v1/workspace');
    assert.equal(workspaceAfterImport.body.payload.investmentTransactions.length, 4);
    assert.equal(workspaceAfterImport.body.payload.investmentLedgerImportSessions.length, 1);
    assert.equal(workspaceAfterImport.body.payload.investmentLedgerImportOutcomes.length, 3);
    actionVersion = sessionRepeated.body.updatedAt;

    tracker.step('3d. reconciliation loop');
    // 3d. Reconciliation loop (Mission 9, sequence 3).
    const workspaceBeforeRecon = await call(origin, 'api/v1/workspace');
    assert.equal(workspaceBeforeRecon.status, 200);
    const reconPayload = {
        ...workspaceBeforeRecon.body.payload,
        investmentStatementEvidence: [{
            id: 'http-statement-1', kind: 'transactions', accountId: 'http-acct-1',
            currency: 'INR', periodStart: '2026-01-01T00:00:00.000Z',
            periodEnd: '2026-03-31T00:00:00.000Z',
            statementAsOf: '2026-03-31T00:00:00.000Z',
            recordedAt: '2026-04-01T00:00:00.000Z',
            sourceName: 'HTTP broker statement',
            rows: [
                { sourceRowId: 'http-row-buy', effectiveAt: '2026-01-05T00:00:00.000Z',
                    instrumentId: 'http-instrument-1', type: 'Purchase', quantity: 10,
                    unitPrice: { amount: 100, currency: 'INR' },
                    cashAmount: { amount: -1000, currency: 'INR' } },
                { sourceRowId: 'http-row-dividend', effectiveAt: '2026-03-10T00:00:00.000Z',
                    instrumentId: 'http-instrument-1', type: 'Dividend',
                    cashAmount: { amount: 250, currency: 'INR' },
                    externalReference: 'HTTP-DIV-1' },
            ],
        }],
    };
    const reconSaved = await call(origin, 'api/v1/workspace',
        { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ payload: reconPayload, expectedUpdatedAt: actionVersion }) });
    assert.equal(reconSaved.status, 200, 'recon workspace save: ' + JSON.stringify(reconSaved.body));
    const reconRun = await call(origin, 'api/v1/ledger/reconciliation/run',
        jsonBody({ statementId: 'http-statement-1', checkedBy: 'HTTP journey', expectedUpdatedAt: reconSaved.body.updatedAt }));
    assert.equal(reconRun.status, 200, 'recon run: ' + JSON.stringify(reconRun.body));
    assert.equal(reconRun.body.created, true);
    assert.equal(reconRun.body.run.rows.find((row) => row.sourceRowId === 'http-row-buy').status, 'matched');
    const dividendRow = reconRun.body.run.rows.find((row) => row.sourceRowId === 'http-row-dividend');
    assert.equal(dividendRow.status, 'unmatched-statement');
    assert.equal(dividendRow.expectedPaise, 25000);
    const reconAgain = await call(origin, 'api/v1/ledger/reconciliation/run',
        jsonBody({ statementId: 'http-statement-1', checkedBy: 'HTTP journey', expectedUpdatedAt: reconRun.body.updatedAt }));
    assert.equal(reconAgain.status, 200);
    assert.equal(reconAgain.body.created, false, 'identical re-run must not duplicate the run');
    assert.equal(reconAgain.body.run.runId, reconRun.body.run.runId);
    const generated = await call(origin, `api/v1/ledger/reconciliation/runs/${reconRun.body.run.runId}/proposals`,
        jsonBody({ createdBy: 'HTTP journey', sourceRowId: 'http-row-dividend', expectedUpdatedAt: reconAgain.body.updatedAt }));
    assert.equal(generated.status, 200, 'proposal generate: ' + JSON.stringify(generated.body));
    assert.equal(generated.body.proposal.action, 'add-transaction');
    assert.equal(generated.body.proposal.candidate.cashAmountPaise, 25000);
    const proposalId = generated.body.proposal.proposalId;
    const approved = await call(origin, `api/v1/ledger/correction-proposals/${proposalId}/approve`,
        jsonBody({ by: 'HTTP reviewer', expectedUpdatedAt: generated.body.updatedAt }));
    assert.equal(approved.status, 200);
    assert.equal(approved.body.proposal.status, 'approved');
    const applied = await call(origin, `api/v1/ledger/correction-proposals/${proposalId}/apply`,
        jsonBody({ appliedBy: 'HTTP reviewer', expectedUpdatedAt: approved.body.updatedAt }));
    assert.equal(applied.status, 200, 'proposal apply: ' + JSON.stringify(applied.body));
    assert.equal(applied.body.proposal.status, 'applied');
    const rerun = await call(origin, 'api/v1/ledger/reconciliation/run',
        jsonBody({ statementId: 'http-statement-1', checkedBy: 'HTTP journey', expectedUpdatedAt: applied.body.updatedAt }));
    assert.equal(rerun.status, 200);
    assert.equal(rerun.body.created, true);
    assert.equal(rerun.body.run.rows.find((row) => row.sourceRowId === 'http-row-dividend').status, 'matched',
        'the applied dividend must reconcile on re-run');
    const reconState = await call(origin, 'api/v1/ledger/reconciliation');
    assert.equal(reconState.status, 200);
    assert.equal(reconState.body.runs.length, 2);
    assert.equal(reconState.body.proposals.length, 1);
    assert.equal(reconState.body.proposals[0].status, 'applied');
    actionVersion = rerun.body.updatedAt;
    const workspaceAfterRecon = await call(origin, 'api/v1/workspace');
    assert.equal(workspaceAfterRecon.status, 200);
    assert.equal(workspaceAfterRecon.body.payload.ledgerReconciliationRuns.length, 2);
    assert.equal(workspaceAfterRecon.body.payload.ledgerCorrectionProposals.length, 1);

    tracker.step('3e. transaction lifecycle');
    // 3e. Transaction lifecycle (Mission 9, sequence 6/7): a v2
    // import session carrying Deposit, Withdrawal and Transfer rows
    // commits with import-session provenance stamped by the server;
    // the correction-applied dividend carries reconciliation
    // provenance. A second account is added first so the Transfer
    // destination is a known account.
    const workspaceBeforeLifecycle = await call(origin, 'api/v1/workspace');
    assert.equal(workspaceBeforeLifecycle.status, 200);
    const correctedDividendTx = workspaceBeforeLifecycle.body.payload.investmentTransactions
        .find((item) => item.externalReference === 'HTTP-DIV-1');
    assert.deepEqual(correctedDividendTx.provenance,
        { source: 'reconciliation-proposal', sourceId: proposalId },
        'correction-applied transactions must carry reconciliation provenance');
    const lifecyclePayload = {
        ...workspaceBeforeLifecycle.body.payload,
        investmentAccounts: [
            ...workspaceBeforeLifecycle.body.payload.investmentAccounts,
            { id: 'http-acct-2', name: 'HTTP Demat B', institution: 'HTTP Broker', type: 'Brokerage', currency: 'INR' },
        ],
    };
    const lifecycleSaved = await call(origin, 'api/v1/workspace',
        { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ payload: lifecyclePayload, expectedUpdatedAt: actionVersion }) });
    assert.equal(lifecycleSaved.status, 200, 'lifecycle workspace save: ' + JSON.stringify(lifecycleSaved.body));
    const lifecycleContent = JSON.stringify({
        format: 'PFO-INVESTMENT-LEDGER', formatVersion: 2,
        sourceName: 'http-lifecycle-export.json', exportedAt: '2026-12-01T00:00:00.000Z',
        transactionCount: 3,
        transactions: [
            { id: 'http-lifecycle-deposit', accountId: 'http-acct-1', instrumentId: '', type: 'Deposit', date: '2026-04-01T00:00:00.000Z', recordedAt: '2026-04-01T00:00:00.000Z', cashAmountPaise: 500000, currency: 'INR', externalReference: 'HTTP-DEP-1' },
            { id: 'http-lifecycle-transfer', accountId: 'http-acct-1', instrumentId: 'http-instrument-1', type: 'Transfer', date: '2026-04-02T00:00:00.000Z', recordedAt: '2026-04-02T00:00:00.000Z', quantity: 2, cashAmountPaise: 0, currency: 'INR', destinationAccountId: 'http-acct-2', externalReference: 'HTTP-TR-1' },
            { id: 'http-lifecycle-withdrawal', accountId: 'http-acct-1', instrumentId: '', type: 'Withdrawal', date: '2026-04-03T00:00:00.000Z', recordedAt: '2026-04-03T00:00:00.000Z', cashAmountPaise: -100000, currency: 'INR', externalReference: 'HTTP-WDL-1' },
        ],
    });
    const lifecycleCreated = await call(origin, 'api/v1/ledger/import-sessions/preview',
        jsonBody({ expectedUpdatedAt: lifecycleSaved.body.updatedAt, sessionId: 'http-session-lifecycle', sourceName: 'http-lifecycle-export.json', format: 'json', content: lifecycleContent }));
    assert.equal(lifecycleCreated.status, 200, 'lifecycle session preview: ' + JSON.stringify(lifecycleCreated.body));
    const lifecycleCommitted = await call(origin, 'api/v1/ledger/import-sessions/http-session-lifecycle/commit',
        jsonBody({ expectedUpdatedAt: lifecycleCreated.body.updatedAt }));
    assert.equal(lifecycleCommitted.status, 200, 'lifecycle session commit: ' + JSON.stringify(lifecycleCommitted.body));
    assert.deepEqual(lifecycleCommitted.body.report.rows.map((row) => row.outcome),
        ['committed', 'committed', 'committed']);
    const workspaceAfterLifecycle = await call(origin, 'api/v1/workspace');
    assert.equal(workspaceAfterLifecycle.status, 200);
    const lifecycleTxs = workspaceAfterLifecycle.body.payload.investmentTransactions
        .filter((item) => item.id.startsWith('http-lifecycle-'));
    assert.equal(lifecycleTxs.length, 3);
    for (const item of lifecycleTxs) {
        assert.deepEqual(item.provenance,
            { source: 'import-session', sourceId: 'http-session-lifecycle' },
            'import-committed transactions must carry import-session provenance');
    }
    const lifecycleTransfer = lifecycleTxs.find((item) => item.type === 'Transfer');
    assert.equal(lifecycleTransfer.destinationAccountId, 'http-acct-2');
    assert.equal(lifecycleTransfer.cashAmount.amount, 0);
    assert.equal(lifecycleTransfer.quantity, 2);
    assert.equal(lifecycleTxs.find((item) => item.type === 'Deposit').instrumentId, '');
    assert.equal(lifecycleTxs.find((item) => item.type === 'Withdrawal').cashAmount.amount, -1000);
    actionVersion = lifecycleCommitted.body.updatedAt;

    tracker.step('3f. backup/restore acceptance');
    // 3f. Backup/restore acceptance (Mission 9, sequence 8): the
    // exported workspace validates as a restore candidate, restores
    // atomically through the server endpoint (workspace + canonical
    // family record + account links), preserves the previous
    // database as a verified online backup, and a malformed
    // candidate is refused whole.
    const exportedWorkspace = await call(origin, 'api/v1/workspace');
    assert.equal(exportedWorkspace.status, 200);
    // A product export resolves the canonical registry and links into
    // the payload; this journey's synthetic workspace payload carried
    // them empty, so assemble the backup the way export does.
    const restoredPayload = {
        ...exportedWorkspace.body.payload,
        familyMembers: FAMILY_RECORD.members,
        familyInstitutions: FAMILY_RECORD.institutions,
        familyAccounts: FAMILY_RECORD.accounts,
        familyManualHoldings: FAMILY_RECORD.manualHoldings,
        familyLiabilities: FAMILY_RECORD.liabilities,
        accountLinks: [httpTombstone],
    };
    const candidate = await call(origin, 'api/v1/database/restore/validate',
        jsonBody({ payload: restoredPayload }));
    assert.equal(candidate.status, 200);
    assert.equal(candidate.body.ok, true, 'exported workspace must validate as a restore candidate: ' + JSON.stringify(candidate.body.failures));
    assert.equal(candidate.body.collectionCounts.investmentTransactions,
        restoredPayload.investmentTransactions.length);
    const malformedRestore = await call(origin, 'api/v1/database/restore',
        jsonBody({ payload: { ...restoredPayload, futureCollection: [] }, expectedUpdatedAt: actionVersion }));
    assert.equal(malformedRestore.status, 400, 'unknown top-level keys must be refused, not dropped');
    const serverRestored = await call(origin, 'api/v1/database/restore',
        jsonBody({ payload: restoredPayload, expectedUpdatedAt: actionVersion }));
    assert.equal(serverRestored.status, 200, 'server restore: ' + JSON.stringify(serverRestored.body));
    assert.match(serverRestored.body.preRestoreBackup, /^pfo-os-sqlite-.*\.sqlite$/,
        'restore must preserve the previous database as a verified backup');
    const workspaceAfterRestore = await call(origin, 'api/v1/workspace');
    assert.deepEqual(workspaceAfterRestore.body.payload, restoredPayload,
        'restored workspace must deep-equal the exported backup');
    const familyAfterRestore = await call(origin, 'api/v1/family-wealth');
    assert.deepEqual(familyAfterRestore.body.record.liabilities,
        restoredPayload.familyLiabilities,
        'restore must write the canonical family record incl. liabilities');
    const linksAfterRestore = await call(origin, 'api/v1/account-links');
    assert.deepEqual(linksAfterRestore.body.accountLinks,
        restoredPayload.accountLinks,
        'restore must write the account-links record');
    actionVersion = serverRestored.body.updatedAt;

    tracker.step('4. backtesting import/backup/restore');
    // 4. Backtesting: import, list, integrity, backup, restore.
    const imported = await call(origin, 'api/v1/backtesting/import',
        jsonBody({ csvBase64: Buffer.from(BACKTEST_CSV, 'utf8').toString('base64'), metadata: BACKTEST_METADATA }));
    assert.equal(imported.status, 201);
    assert.equal(imported.body.dataset.id, 'http-journey-fixture');
    const datasets = await call(origin, 'api/v1/backtesting/datasets');
    assert.equal(datasets.status, 200);
    assert.ok(datasets.body.datasets.some((dataset) => dataset.id === 'http-journey-fixture'));
    const backtestIntegrity = await call(origin, 'api/v1/backtesting/integrity');
    assert.equal(backtestIntegrity.status, 200);
    assert.equal(backtestIntegrity.body.ok, true);
    const created = await call(origin, 'api/v1/backtesting/backup', { method: 'POST' });
    assert.equal(created.status, 201, 'backup create: ' + JSON.stringify(created.body));
    assert.match(created.body.backup.id, /^backup-/);
    const listed = await call(origin, 'api/v1/backtesting/backups');
    assert.equal(listed.status, 200);
    assert.ok(listed.body.backups.some((backup) => backup.id === created.body.backup.id));
    const restored = await call(origin, 'api/v1/backtesting/restore', jsonBody({ backupId: created.body.backup.id }));
    assert.equal(restored.status, 201);
    assert.equal(restored.body.restore.verified, true);
    const unknownRestore = await call(origin, 'api/v1/backtesting/restore', jsonBody({ backupId: 'backup-0000000000000-00000000-0000-0000-0000-000000000000' }));
    assert.equal(unknownRestore.status, 404);

    tracker.step('5. operator auth');
    // 5a. Auth gate off: status disabled, session endpoints absent.
    const statusOff = await call(origin, 'api/v1/auth/status');
    assert.equal(statusOff.status, 200);
    assert.equal(statusOff.body.operatorAuthEnabled, false);
    assert.equal((await call(origin, 'api/v1/auth/login', jsonBody({ token: OPERATOR_TOKEN }))).status, 404);

    // 5b. Auth gate on: 401 unauthenticated, wrong token refused,
    // right token signs in, session works, logout ends it.
    // A request in flight as the server stops must settle — it either
    // completes or is refused — instead of hanging or leaving an
    // unhandled rejection (modelled on the restart-readiness test in
    // serve.test.mjs; the fetch sends Connection: close so the server
    // close does not wait out a keep-alive socket).
    const inFlight = fetch(origin + 'api/v1/backtesting/backups', { headers: { Connection: 'close' }, signal: AbortSignal.timeout(30000) })
        .then((response) => String(response.status))
        .catch((error) => error.cause?.code ?? 'rejected');
    const [settled] = await Promise.all([inFlight, stopServer()]);
    // 200: the request completed before the close. ECONNREFUSED: the
    // connect itself was refused. UND_ERR_SOCKET: the socket was
    // already connected and the server closed it mid-request — also a
    // settle, not a hang. (serve.test.mjs lists only the first two;
    // this journey hits the third when the close lands mid-request.)
    assert.ok(['200', 'ECONNREFUSED', 'UND_ERR_SOCKET'].includes(settled),
        'a request in flight as the server stops must settle (got: ' + settled + ')');
    reopenBacktestWorkspace();
    origin = await startServer(databasePath, {
        ...backtestOptions,
        operatorAuth: { enabled: true, token: OPERATOR_TOKEN },
    });
    const statusOn = await call(origin, 'api/v1/auth/status');
    assert.equal(statusOn.status, 200);
    assert.equal(statusOn.body.operatorAuthEnabled, true);
    assert.equal((await call(origin, 'api/v1/workspace')).status, 401);
    const wrongLogin = await call(origin, 'api/v1/auth/login',
        { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin.slice(0, -1) }, body: JSON.stringify({ token: 'wrong-token-that-is-long-enough-1234' }) });
    assert.equal(wrongLogin.status, 401);
    assert.equal(wrongLogin.headers.get('set-cookie'), null);
    const login = await call(origin, 'api/v1/auth/login',
        { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin.slice(0, -1) }, body: JSON.stringify({ token: OPERATOR_TOKEN }) });
    assert.equal(login.status, 200);
    assert.equal(login.body.authenticated, true);
    const cookie = login.headers.get('set-cookie');
    assert.ok(cookie && cookie.includes('HttpOnly'), 'login must issue an HttpOnly session cookie');
    const sessionCookie = cookie.split(';')[0];
    const session = await call(origin, 'api/v1/auth/session', { headers: { Cookie: sessionCookie, Origin: origin.slice(0, -1) } });
    assert.equal(session.status, 200);
    assert.equal(session.body.authenticated, true);
    const authed = await call(origin, 'api/v1/workspace', { headers: { Cookie: sessionCookie } });
    assert.equal(authed.status, 200);
    // The re-opened workspace serves after the restart, not just the
    // database: the imported dataset is still listable behind the
    // authenticated session.
    const authedDatasets = await call(origin, 'api/v1/backtesting/datasets', { headers: { Cookie: sessionCookie } });
    assert.equal(authedDatasets.status, 200);
    assert.ok(authedDatasets.body.datasets.some((dataset) => dataset.id === 'http-journey-fixture'),
        'the imported dataset must still be listable after the restart with a re-opened workspace');
    const logout = await call(origin, 'api/v1/auth/logout', { method: 'POST', headers: { Origin: origin.slice(0, -1), Cookie: sessionCookie } });
    assert.equal(logout.status, 200);
    assert.equal(logout.body.authenticated, false);
    assert.equal((await call(origin, 'api/v1/auth/session', { headers: { Cookie: sessionCookie, Origin: origin.slice(0, -1) } })).body.authenticated, false);
    assert.equal((await call(origin, 'api/v1/workspace', { headers: { Cookie: sessionCookie } })).status, 401);

    tracker.step('6. restart readiness');
    // 6. Restart readiness on the same database, gate off: the family
    // record and the workspace survive, and the re-opened backtesting
    // workspace serves again. This is the expected-status contract
    // from the restart-readiness test in serve.test.mjs — 200 for
    // status/integrity/backups/datasets, 200 for family-wealth with
    // the record saved before the restart, and 503 for runs, which is
    // the configured answer when no run workspace is injected (not a
    // readiness gap) — plus a managed backup created and listed after
    // the restart, proving the workspace is writable as well as
    // readable.
    await stopServer();
    reopenBacktestWorkspace();
    origin = await startServer(databasePath, backtestOptions);
    const statusAfterRestart = await call(origin, 'api/v1/database/status');
    assert.equal(statusAfterRestart.status, 200);
    assert.equal(statusAfterRestart.body.hasWorkspace, true);
    const integrityAfterRestart = await call(origin, 'api/v1/database/integrity');
    assert.equal(integrityAfterRestart.status, 200);
    assert.equal(integrityAfterRestart.body.ok, true);
    const familyAfterRestart = await call(origin, 'api/v1/family-wealth');
    assert.equal(familyAfterRestart.status, 200);
    // Identity and content survive; recordedAt is the sequence-8
    // restore time, not the original save time.
    assert.deepEqual(familyAfterRestart.body.record,
        { ...FAMILY_RECORD, recordedAt: familyAfterRestore.body.record.recordedAt },
        'the family record must survive a server restart on the same database');
    assert.equal(familyAfterRestart.body.record.liabilities[0].amountMinorUnits, 145000000,
        'liabilities must survive a server restart in the canonical record');
    const linksAfterRestart = await call(origin, 'api/v1/account-links');
    assert.equal(linksAfterRestart.status, 200);
    assert.equal(linksAfterRestart.body.accountLinks.length, 1,
        'the account-link tombstone must survive a server restart');
    assert.equal(linksAfterRestart.body.accountLinks[0].status, 'unlinked');
    const workspaceAfterRestart = await call(origin, 'api/v1/workspace');
    assert.equal(workspaceAfterRestart.status, 200);
    assert.equal(workspaceAfterRestart.body.payload.investmentCorporateActions.length, 5,
        'the corporate-action records must survive a server restart on the same database');
    assert.deepEqual(
        workspaceAfterRestart.body.payload,
        restoredPayload,
        'the workspace — import sessions, outcome reports, reconciliation runs, correction proposals and lifecycle transactions included — must survive a server restart on the same database');
    const collectionsAfterRestart = await call(origin, 'api/v1/ledger/collections');
    assert.equal(collectionsAfterRestart.status, 200);
    assert.equal(collectionsAfterRestart.body.investmentCorporateActions.length, 5);
    const datasetsAfterRestart = await call(origin, 'api/v1/backtesting/datasets');
    assert.equal(datasetsAfterRestart.status, 200);
    assert.ok(datasetsAfterRestart.body.datasets.some((dataset) => dataset.id === 'http-journey-fixture'),
        'the imported dataset must still be present after the restart');
    const backtestIntegrityAfterRestart = await call(origin, 'api/v1/backtesting/integrity');
    assert.equal(backtestIntegrityAfterRestart.status, 200);
    assert.equal(backtestIntegrityAfterRestart.body.ok, true);
    const backupsAfterRestart = await call(origin, 'api/v1/backtesting/backups');
    assert.equal(backupsAfterRestart.status, 200);
    assert.ok(backupsAfterRestart.body.backups.some((backup) => backup.id === created.body.backup.id),
        'the managed backup created before the restart must still be listed after it');
    const backupAfterRestart = await call(origin, 'api/v1/backtesting/backup', { method: 'POST' });
    assert.equal(backupAfterRestart.status, 201, 'backup create after restart: ' + JSON.stringify(backupAfterRestart.body));
    assert.match(backupAfterRestart.body.backup.id, /^backup-/);
    const listedAfterRestart = await call(origin, 'api/v1/backtesting/backups');
    assert.equal(listedAfterRestart.status, 200);
    assert.ok(listedAfterRestart.body.backups.some((backup) => backup.id === backupAfterRestart.body.backup.id),
        'the managed backup created after the restart must be listed');
    const runsAfterRestart = await call(origin, 'api/v1/backtesting/runs');
    assert.equal(runsAfterRestart.status, 503);
    assert.equal(runsAfterRestart.body.error, 'Run history is not configured for this server instance.');

    tracker.pass('HTTP journey — dashboard page, family-wealth, workspace v16 with ledger and Mission 9 collections, corporate actions (collections hydration, corrections), reconciliation loop (run, proposal, approve, apply, re-run), backup/restore acceptance (candidate validation, atomic server restore, pre-restore backup), database backup, backtesting backup/restore, operator auth, restart persistence (in-flight request settles, workspace re-opened, post-restart status contract, managed backup after restart, runs 503).');
} catch (error) {
    tracker.fail(error);
    process.exitCode = 1;
} finally {
    await tracker.cleanup(async () => {
        await stopServer();
        try { backtestWorkspace?.close(); } catch { /* already closed */ }
        if (temporaryDirectory) await rm(temporaryDirectory, { recursive: true, force: true });
    });
}
