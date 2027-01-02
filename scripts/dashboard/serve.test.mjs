import { Buffer } from 'node:buffer';
/* global fetch */
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { URL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout } from 'node:timers/promises';

import { afterEach, describe, expect, it, vi } from 'vitest';
import { WORKSPACE_COLLECTION_KEYS, WorkspaceDatabase } from './workspace-database.mjs';

import { createDashboardServer, DASHBOARD_STYLE_HASHES, findMissingRuntimeModules, parsePort, startDashboardServer } from './serve.mjs';
import { BacktestDatasetWorkspace, BacktestRunWorkspace, createPaperPortfolio, runSimulation } from '../../packages/backtesting/dist/index.js';
import { Currency } from '../../packages/models/dist/index.js';
import { createPaperPortfolioStore } from './paper-portfolio.mjs';
import {
    DEC1,
    DEC2,
    DEC3,
    DEC4,
    syntheticCalendar,
    syntheticConfiguration,
    syntheticDataset,
    syntheticRunRequest,
    syntheticUniverse,
    ZERO_ASSUMPTIONS,
} from './backtesting-run-fixture.mjs';

const temporaryDirectories = [];
const servers = [];

async function createRoot() {
    const directory = await mkdtemp(join(tmpdir(), 'pfo-dashboard-test-'));
    temporaryDirectories.push(directory);
    const root = join(directory, 'public');
    await mkdir(root);
    await writeFile(join(root, 'index.html'), '<!doctype html><title>Local PFO</title>', 'utf8');
    await writeFile(join(root, 'app.js'), 'export const localOnly = true;', 'utf8');
    await writeFile(join(directory, 'secret.txt'), 'outside the dashboard root', 'utf8');
    return root;
}

async function startServer(root, options = {}) {
    const server = createDashboardServer(root, options);
    servers.push(server);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') {
        throw new Error('Test server did not bind to a TCP port.');
    }
    return `http://127.0.0.1:${address.port}`;
}

afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
    })));
    await Promise.all(temporaryDirectories.splice(0).map((directory) =>
        rm(directory, { recursive: true, force: true })));
});

describe('local dashboard preview server', () => {
    it('serves the dashboard root with restrictive security headers', async () => {
        const origin = await startServer(await createRoot());
        const response = await fetch(`${origin}/`);
        expect(response.status).toBe(200);
        expect(response.headers.get('content-type')).toContain('text/html');
        expect(response.headers.get('cache-control')).toBe('no-store');
        expect(response.headers.get('x-content-type-options')).toBe('nosniff');
        expect(response.headers.get('content-security-policy')).toContain("default-src 'self'");
        // Mission 9, K: the CSP deliberately no longer allows
        // style-src 'unsafe-inline'. The live page carries no inline
        // style attributes; the only authorised styles are the three
        // constant report style blocks, pinned by SHA-256 hash. This
        // supersedes the previous assertion, which pinned the weaker
        // policy — the contract is stricter now, not weaker.
        expect(response.headers.get('content-security-policy')).not.toContain("'unsafe-inline'");
        expect(response.headers.get('content-security-policy')).toContain("style-src 'self'");
        for (const hash of Object.values(DASHBOARD_STYLE_HASHES)) {
            expect(response.headers.get('content-security-policy')).toContain(`'sha256-${hash}'`);
        }
        expect(await response.text()).toContain('Local PFO');
    });

    it('persists a complete validated workspace through the local SQLite API', async () => {
        const root = await createRoot();
        const origin = await startServer(root, { databasePath: join(root, '..', 'api-workspace.sqlite') });
        const statusBefore = await fetch(`${origin}/api/v1/database/status`);
        expect(statusBefore.status).toBe(200);
        expect(await statusBefore.json()).toMatchObject({ database: 'SQLite', configured: true, hasWorkspace: false });

        const missing = await fetch(`${origin}/api/v1/workspace`);
        expect(missing.status).toBe(404);

        const payload = {
            schemaVersion: 16, currency: 'INR', exportedAt: '2026-10-28T00:00:00.000Z',
            records: [{ id: 'api-record-1', name: 'Savings', category: 'Cash', type: 'asset', value: 1000 }],
            goals: [], cashFlowEntries: [], budgets: [], historicalSnapshots: [], investmentAccounts: [], investmentInstruments: [], investmentTransactions: [], investmentValuations: [], investmentCashAccounts: [], investmentCashMovements: [], investmentCashTransfers: [], investmentCashStatements: [], investmentAllocationPolicies: [], investmentConcentrationPolicies: [], investmentExposureClassifications: [], investmentExposurePolicies: [], investmentDrawdownSnapshots: [], investmentDrawdownCalendars: [], investmentStatementEvidence: [], familyMembers: [], familyInstitutions: [], familyAccounts: [], familyManualHoldings: [], familyLiabilities: [], ledgerImportTemplates: [], ledgerPendingReviewQueue: [], ledgerReconciliationHistory: [], investmentCorporateActions: [], accountLinks: [], ledgerCorrectionProposals: [], ledgerReconciliationFindings: [], investmentLedgerImportOutcomes: []
        };
        const save = await fetch(`${origin}/api/v1/workspace`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ payload, expectedUpdatedAt: null })
        });
        expect(save.status).toBe(200);
        expect(await save.json()).toMatchObject({ database: 'SQLite', hasWorkspace: true, recordCount: 1 });

        const read = await fetch(`${origin}/api/v1/workspace`);
        expect(read.status).toBe(200);
        expect(await read.json()).toMatchObject({ payload, updatedAt: expect.any(String) });
        expect((await fetch(`${origin}/api/v1/database/status`)).headers.get('content-security-policy'))
            .toContain("connect-src 'self'");
        const integrity = await fetch(`${origin}/api/v1/database/integrity`);
        expect(integrity.status).toBe(200);
        expect(await integrity.json()).toEqual({ ok: true, messages: ['ok'] });
    });

    it('validates and atomically restores a workspace backup through the server restore endpoints', async () => {
        const root = await createRoot();
        const origin = await startServer(root, { databasePath: join(root, '..', 'restore-workspace.sqlite') });
        const payload = {
            schemaVersion: 16, currency: 'INR', exportedAt: '2026-12-12T00:00:00.000Z',
            records: [{ id: 'restore-record-1', name: 'Savings', category: 'Cash', type: 'asset', value: 1000 }],
            goals: [], cashFlowEntries: [], budgets: [], historicalSnapshots: [],
            investmentAccounts: [{ id: 'account-1', name: 'Brokerage', institution: 'Example', type: 'Brokerage', currency: 'INR' }],
            investmentInstruments: [], investmentTransactions: [], investmentValuations: [],
            investmentCashAccounts: [], investmentCashMovements: [], investmentCashTransfers: [], investmentCashStatements: [],
            investmentAllocationPolicies: [], investmentConcentrationPolicies: [], investmentExposureClassifications: [],
            investmentExposurePolicies: [], investmentDrawdownSnapshots: [], investmentDrawdownCalendars: [],
            investmentStatementEvidence: [],
            familyMembers: [{ id: 'm1', name: 'Self', relationship: 'self' }],
            familyInstitutions: [{ id: 'i1', name: 'Broker', kind: 'broker' }],
            familyAccounts: [{ id: 'fam-1', name: 'Brokerage', memberId: 'm1', institutionId: 'i1', type: 'Brokerage', currency: 'INR', ownershipBasis: 'actual', fractionalSharesAllowed: false }],
            familyManualHoldings: [],
            familyLiabilities: [{ memberId: 'm1', institutionId: 'i1', description: 'Home loan', amountMinorUnits: 5000000, basis: 'verified' }],
            ledgerImportTemplates: [], ledgerPendingReviewQueue: [], ledgerReconciliationHistory: [],
            investmentCorporateActions: [],
            accountLinks: [{ id: '11111111-1111-4111-8111-111111111111', familyAccountId: 'fam-1', investmentAccountId: 'account-1', linkedAt: '2026-12-06T11:30:00.000Z', linkedBy: 'operator', status: 'linked', history: [{ at: '2026-12-06T11:30:00.000Z', by: 'operator', action: 'linked' }] }],
            ledgerCorrectionProposals: [], ledgerReconciliationFindings: [], investmentLedgerImportOutcomes: [],
        };
        const validate = await fetch(`${origin}/api/v1/database/restore/validate`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ payload })
        });
        expect(validate.status).toBe(200);
        expect(await validate.json()).toMatchObject({ ok: true, supported: true, failures: [] });

        const malformed = await fetch(`${origin}/api/v1/database/restore`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ payload: { ...payload, futureCollection: [] }, expectedUpdatedAt: null })
        });
        expect(malformed.status).toBe(400);
        expect((await fetch(`${origin}/api/v1/workspace`)).status).toBe(404);

        const restore = await fetch(`${origin}/api/v1/database/restore`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ payload, expectedUpdatedAt: null })
        });
        expect(restore.status).toBe(200);
        const restored = await restore.json();
        expect(restored).toMatchObject({ schemaVersion: 16, accountLinkCount: 1, familyLiabilityCount: 1, preRestoreBackup: null });

        // The canonical server records were written by the restore.
        const family = await (await fetch(`${origin}/api/v1/family-wealth`)).json();
        expect(family.record.members).toEqual(payload.familyMembers);
        expect(family.record.liabilities).toEqual(payload.familyLiabilities);
        const links = await (await fetch(`${origin}/api/v1/account-links`)).json();
        expect(links.accountLinks).toEqual(payload.accountLinks);

        // A second restore preserves the previous database as a
        // verified online backup and refuses a stale timestamp.
        const stale = await fetch(`${origin}/api/v1/database/restore`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ payload, expectedUpdatedAt: null })
        });
        expect(stale.status).toBe(409);
        const again = await fetch(`${origin}/api/v1/database/restore`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ payload, expectedUpdatedAt: restored.updatedAt })
        });
        expect(again.status).toBe(200);
        expect((await again.json()).preRestoreBackup).toMatch(/^pfo-os-sqlite-.*\.sqlite$/);
    });

    it('refuses a restore when the only family record has no recoverable workspace backup', async () => {
        const root = await createRoot();
        const origin = await startServer(root, { databasePath: join(root, '..', 'side-only.sqlite') });
        const record = {
            format: 'pfo-family-wealth-record-v1', version: 1, recordId: 'family-only',
            recordedAt: '2026-12-01T00:00:00.000Z', asOf: '2026-11-30T00:00:00.000Z', currency: 'INR',
            members: [{ id: 'member-self', name: 'Self', relationship: 'self' }],
            institutions: [], accounts: [], manualHoldings: [], liabilities: [],
        };
        const headers = { 'Content-Type': 'application/json' };
        const familyUrl = `${origin}/api/v1/family-wealth`;
        const saved = await fetch(familyUrl, {
            method: 'PUT', headers, body: JSON.stringify({ record, expectedUpdatedAt: null }),
        });
        expect(saved.status).toBe(200);
        const before = await (await fetch(familyUrl)).json();
        const payload = {
            schemaVersion: 16, currency: 'INR', exportedAt: '2026-12-12T00:00:00.000Z',
            records: [], goals: [], cashFlowEntries: [], budgets: [], historicalSnapshots: [],
            investmentAccounts: [], investmentInstruments: [], investmentTransactions: [], investmentValuations: [],
            investmentCashAccounts: [], investmentCashMovements: [], investmentCashTransfers: [], investmentCashStatements: [],
            investmentAllocationPolicies: [], investmentConcentrationPolicies: [], investmentExposureClassifications: [],
            investmentExposurePolicies: [], investmentDrawdownSnapshots: [], investmentDrawdownCalendars: [],
            investmentStatementEvidence: [],
            familyMembers: [],
            familyInstitutions: [], familyAccounts: [], familyManualHoldings: [], familyLiabilities: [],
            ledgerImportTemplates: [], ledgerPendingReviewQueue: [], ledgerReconciliationHistory: [],
            investmentCorporateActions: [], accountLinks: [], ledgerCorrectionProposals: [],
            ledgerReconciliationFindings: [], investmentLedgerImportOutcomes: [],
        };
        const restore = await fetch(`${origin}/api/v1/database/restore`, {
            method: 'POST', headers,
            body: JSON.stringify({ payload, expectedUpdatedAt: null, expectedFamilyWealthUpdatedAt: before.updatedAt }),
        });
        expect(restore.status).toBe(409);
        expect((await restore.json()).error).toMatch(/backup/i);
        expect(await (await fetch(familyUrl)).json()).toEqual(before);
        expect((await fetch(`${origin}/api/v1/workspace`)).status).toBe(404);
    });

    it('refuses a restore when only account links exist with no recoverable workspace backup', async () => {
        const root = await createRoot();
        const origin = await startServer(root, { databasePath: join(root, '..', 'links-only.sqlite') });
        const headers = { 'Content-Type': 'application/json' };
        const linksUrl = `${origin}/api/v1/account-links`;
        const accountLinks = [{
            id: '22222222-2222-4222-8222-222222222222', familyAccountId: 'fam-1',
            investmentAccountId: 'account-1', linkedAt: '2026-12-06T11:30:00.000Z',
            linkedBy: 'operator', status: 'linked',
            history: [{ at: '2026-12-06T11:30:00.000Z', by: 'operator', action: 'linked' }],
        }];
        const saved = await fetch(linksUrl, {
            method: 'PUT', headers, body: JSON.stringify({ accountLinks, expectedUpdatedAt: null }),
        });
        expect(saved.status).toBe(200);
        const before = await (await fetch(linksUrl)).json();
        expect(before.accountLinks).toEqual(accountLinks);
        expect((await fetch(`${origin}/api/v1/family-wealth`)).status).toBe(404);
        expect((await fetch(`${origin}/api/v1/workspace`)).status).toBe(404);
        const payload = {
            schemaVersion: 16, currency: 'INR', exportedAt: '2026-12-12T00:00:00.000Z',
            records: [], goals: [], cashFlowEntries: [], budgets: [], historicalSnapshots: [],
            investmentAccounts: [], investmentInstruments: [], investmentTransactions: [], investmentValuations: [],
            investmentCashAccounts: [], investmentCashMovements: [], investmentCashTransfers: [], investmentCashStatements: [],
            investmentAllocationPolicies: [], investmentConcentrationPolicies: [], investmentExposureClassifications: [],
            investmentExposurePolicies: [], investmentDrawdownSnapshots: [], investmentDrawdownCalendars: [],
            investmentStatementEvidence: [],
            familyMembers: [],
            familyInstitutions: [], familyAccounts: [], familyManualHoldings: [], familyLiabilities: [],
            ledgerImportTemplates: [], ledgerPendingReviewQueue: [], ledgerReconciliationHistory: [],
            investmentCorporateActions: [], accountLinks: [], ledgerCorrectionProposals: [],
            ledgerReconciliationFindings: [], investmentLedgerImportOutcomes: [],
        };
        const restore = await fetch(`${origin}/api/v1/database/restore`, {
            method: 'POST', headers,
            body: JSON.stringify({ payload, expectedUpdatedAt: null, expectedAccountLinksUpdatedAt: before.updatedAt }),
        });
        expect(restore.status).toBe(409);
        expect((await restore.json()).error).toMatch(/backup/i);
        expect(await (await fetch(linksUrl)).json()).toEqual(before);
        expect((await fetch(`${origin}/api/v1/workspace`)).status).toBe(404);
        expect((await fetch(`${origin}/api/v1/family-wealth`)).status).toBe(404);
    });

    it('derives the restored family record from the validated payload, not the raw body', async () => {
        const root = await createRoot();
        const origin = await startServer(root, { databasePath: join(root, '..', 'restore-normalized.sqlite') });
        const payload = {
            schemaVersion: 16, currency: 'INR', exportedAt: '2026-12-12T00:00:00.000Z',
            records: [], goals: [], cashFlowEntries: [], budgets: [], historicalSnapshots: [],
            investmentAccounts: [], investmentInstruments: [], investmentTransactions: [], investmentValuations: [],
            investmentCashAccounts: [], investmentCashMovements: [], investmentCashTransfers: [], investmentCashStatements: [],
            investmentAllocationPolicies: [], investmentConcentrationPolicies: [], investmentExposureClassifications: [],
            investmentExposurePolicies: [], investmentDrawdownSnapshots: [], investmentDrawdownCalendars: [],
            investmentStatementEvidence: [],
            // Untrimmed text is normalized by workspace validation;
            // the family record must carry the same normalized form
            // as the stored workspace snapshot, never the raw body.
            familyMembers: [{ id: ' m1 ', name: ' Self ', relationship: 'self' }],
            familyInstitutions: [], familyAccounts: [], familyManualHoldings: [], familyLiabilities: [],
            ledgerImportTemplates: [], ledgerPendingReviewQueue: [], ledgerReconciliationHistory: [],
            investmentCorporateActions: [], accountLinks: [], ledgerCorrectionProposals: [],
            ledgerReconciliationFindings: [], investmentLedgerImportOutcomes: [],
        };
        const restore = await fetch(`${origin}/api/v1/database/restore`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ payload, expectedUpdatedAt: null })
        });
        expect(restore.status).toBe(200);
        const workspace = await (await fetch(`${origin}/api/v1/workspace`)).json();
        const family = await (await fetch(`${origin}/api/v1/family-wealth`)).json();
        expect(workspace.payload.familyMembers).toEqual([{ id: 'm1', name: 'Self', relationship: 'self' }]);
        expect(family.record.members).toEqual(workspace.payload.familyMembers);
    });

    it('persists a validated family-wealth record through the local SQLite API', async () => {
        const root = await createRoot();
        const origin = await startServer(root, { databasePath: join(root, '..', 'api-family-wealth.sqlite') });

        const missing = await fetch(`${origin}/api/v1/family-wealth`);
        expect(missing.status).toBe(404);

        const record = {
            format: 'pfo-family-wealth-record-v1', version: 1, recordId: 'family-wealth-test-1',
            recordedAt: '2026-12-01T00:00:00.000Z', asOf: '2026-11-30T00:00:00.000Z', currency: 'INR',
            members: [{ id: 'member-self', name: 'Self', relationship: 'self' }],
            institutions: [{ id: 'inst-hdfc', name: 'HDFC Bank', kind: 'bank' }],
            accounts: [{ id: 'acct-savings', name: 'Savings account', memberId: 'member-self', institutionId: 'inst-hdfc',
                type: 'Other', currency: 'INR', ownershipBasis: 'actual', fractionalSharesAllowed: false }],
            manualHoldings: [{ id: 'holding-flat', memberId: 'member-self', accountId: 'acct-savings', assetClass: 'Real estate',
                description: 'Family flat', valueMinorUnits: 500000000, ownershipBasis: 'actual', valuationBasis: 'verified',
                valuationSource: 'Registered sale deed', asOf: '2026-11-30T00:00:00.000Z', recordedAt: '2026-12-01T00:00:00.000Z' }],
        };
        const save = await fetch(`${origin}/api/v1/family-wealth`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ record, expectedUpdatedAt: null }),
        });
        expect(save.status).toBe(200);
        expect(await save.json()).toMatchObject({ memberCount: 1, institutionCount: 1, accountCount: 1, manualHoldingCount: 1 });

        const read = await fetch(`${origin}/api/v1/family-wealth`);
        expect(read.status).toBe(200);
        const readBody = await read.json();
        expect(readBody).toMatchObject({ record, updatedAt: expect.any(String) });
        // Additive provenance object (WP30-08): existing fields are
        // unchanged, and with no saved workspace snapshot the totals
        // are suppressed with a named reason — never ₹0.
        expect(readBody.provenance.currency).toBe('INR');
        expect(readBody.provenance.asOf).toBe(record.asOf);
        expect(readBody.provenance.netWorthVerified.value).toBeNull();
        expect(readBody.provenance.netWorthVerified.unavailableReason)
            .toMatch(/no saved workspace snapshot/);
        expect(readBody.provenance.netWorthIncludingEstimates.value).toBeNull();

        // A record that references an unknown member is refused, never
        // repaired, and the stored record is untouched.
        const broken = { ...record, accounts: [{ ...record.accounts[0], memberId: 'member-ghost' }] };
        const rejected = await fetch(`${origin}/api/v1/family-wealth`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ record: broken, expectedUpdatedAt: readBody.updatedAt }),
        });
        expect(rejected.status).toBe(400);
        const after = await fetch(`${origin}/api/v1/family-wealth`);
        expect(after.status).toBe(200);
        expect((await after.json()).record.accounts[0].memberId).toBe('member-self');

        // A stale expectedUpdatedAt is a conflict, like the workspace API.
        const stale = await fetch(`${origin}/api/v1/family-wealth`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ record, expectedUpdatedAt: '2020-01-01T00:00:00.000Z' }),
        });
        expect(stale.status).toBe(409);
    });

    it('serves present and explicit-zero provenance totals, and suppresses on workspace read failure', async () => {
        const root = await createRoot();
        const origin = await startServer(root, { databasePath: join(root, '..', 'api-provenance.sqlite') });
        const headers = { 'Content-Type': 'application/json' };
        // Synthetic household (same hand-computed fixture as the
        // provenance helper suite): holdings ₹22,000 + cash ₹50,000
        // + manual ₹10,000 − liability ₹4,000 = ₹78,000 verified.
        const record = {
            format: 'pfo-family-wealth-record-v1', version: 1, recordId: 'family-provenance-1',
            recordedAt: '2026-12-01T10:00:00.000Z', asOf: '2026-11-30T00:00:00.000Z', currency: 'INR',
            members: [{ id: 'm1', name: 'Self', relationship: 'self' }],
            institutions: [{ id: 'i1', name: 'Broker', kind: 'broker' }],
            accounts: [{ id: 'acct-1', name: 'Brokerage', memberId: 'm1', institutionId: 'i1',
                type: 'Brokerage', currency: 'INR', ownershipBasis: 'actual', fractionalSharesAllowed: false }],
            manualHoldings: [{ id: 'manual-1', memberId: 'm1', assetClass: 'real-estate',
                description: 'Test flat', valueMinorUnits: 1000000, ownershipBasis: 'actual',
                valuationBasis: 'verified', valuationSource: 'Synthetic test deed',
                asOf: '2026-11-30T00:00:00.000Z', recordedAt: '2026-12-01T10:00:00.000Z' }],
            liabilities: [{ memberId: 'm1', description: 'Test loan', amountMinorUnits: 400000, basis: 'verified' }],
        };
        const payloadFor = (liabilities) => ({
            schemaVersion: 16, currency: 'INR', exportedAt: '2026-12-01T10:00:00.000Z',
            ...Object.fromEntries(WORKSPACE_COLLECTION_KEYS.map((key) => [key, []])),
            investmentAccounts: [{ id: 'acct-1', name: 'Brokerage', institution: 'Broker', type: 'Brokerage', currency: 'INR' }],
            investmentInstruments: [{ id: 'inst-1', name: 'Equity', type: 'Equity', currency: 'INR' }],
            investmentTransactions: [{ id: 'tx-1', accountId: 'acct-1', instrumentId: 'inst-1', type: 'Purchase',
                cashAmount: { amount: -20000, currency: 'INR' }, quantity: 10,
                unitPrice: { amount: 2000, currency: 'INR' },
                date: '2026-10-01T00:00:00.000Z', recordedAt: '2026-10-01T00:00:00.000Z', cashAccountId: 'cash-1' }],
            investmentValuations: [{ instrumentId: 'inst-1', price: { amount: 2200, currency: 'INR' },
                asOf: '2026-11-30T00:00:00.000Z', recordedAt: '2026-11-30T00:00:00.000Z',
                sourceType: 'manual', sourceName: 'Test valuation' }],
            investmentCashAccounts: [{ id: 'cash-1', investmentAccountId: 'acct-1', name: 'Brokerage cash',
                currency: 'INR', createdAt: '2026-10-01T00:00:00.000Z' }],
            investmentCashMovements: [{ id: 'mov-1', cashAccountId: 'cash-1', type: 'OpeningBalance',
                amount: { amount: 70000, currency: 'INR' }, effectiveAt: '2026-10-01T00:00:00.000Z',
                recordedAt: '2026-10-01T00:00:00.000Z', openingBalanceSource: 'manual' }],
            familyMembers: record.members,
            familyInstitutions: record.institutions,
            familyAccounts: record.accounts,
            familyManualHoldings: record.manualHoldings,
            familyLiabilities: liabilities,
            accountLinks: [{ id: '11111111-1111-4111-8111-111111111111', familyAccountId: 'acct-1',
                investmentAccountId: 'acct-1', linkedAt: '2026-10-01T00:00:00.000Z', linkedBy: 'operator',
                status: 'linked', history: [{ at: '2026-10-01T00:00:00.000Z', by: 'operator', action: 'linked' }] }],
        });
        const put = async (path, body) => {
            const response = await fetch(`${origin}${path}`, {
                method: 'PUT', headers, body: JSON.stringify(body),
            });
            const parsed = await response.json();
            expect(response.status, JSON.stringify(parsed)).toBe(200);
            return parsed;
        };
        const workspaceSave = await put('/api/v1/workspace', {
            payload: payloadFor(record.liabilities), expectedUpdatedAt: null,
        });
        const familySave = await put('/api/v1/family-wealth', { record, expectedUpdatedAt: null });

        const present = await (await fetch(`${origin}/api/v1/family-wealth`)).json();
        expect(present.record).toEqual(record);
        expect(present.provenance.currency).toBe('INR');
        expect(present.provenance.asOf).toBe(record.asOf);
        expect(present.provenance.netWorthVerified.value).toBe(7800000);
        expect(present.provenance.netWorthVerified.unavailableReason).toBeNull();
        expect(present.provenance.netWorthVerified.provenanceStatus).toBe('recorded');
        expect(present.provenance.netWorthIncludingEstimates.value).toBe(7800000);

        // Explicit zero: liability raised to the verified asset
        // total (₹82,000) — present ₹0, never confused with missing.
        const zeroLiabilities = [{ ...record.liabilities[0], amountMinorUnits: 8200000 }];
        await put('/api/v1/workspace', {
            payload: payloadFor(zeroLiabilities), expectedUpdatedAt: workspaceSave.updatedAt,
        });
        await put('/api/v1/family-wealth', {
            record: { ...record, liabilities: zeroLiabilities },
            expectedUpdatedAt: familySave.updatedAt,
        });
        const zero = await (await fetch(`${origin}/api/v1/family-wealth`)).json();
        expect(zero.provenance.netWorthVerified.value).toBe(0);
        expect(zero.provenance.netWorthVerified.unavailableReason).toBeNull();
        expect(zero.provenance.netWorthIncludingEstimates.value).toBe(0);

        // A workspace read failure suppresses provenance with its
        // named cause; the saved record is still served (no 500)
        // and raw error text is not echoed.
        const fault = vi.spyOn(WorkspaceDatabase.prototype, 'getWorkspace')
            .mockImplementationOnce(() => { throw new Error('unreadable: raw-marker-999'); });
        try {
            const response = await fetch(`${origin}/api/v1/family-wealth`);
            expect(response.status).toBe(200);
            const body = await response.json();
            expect(body.record.recordId).toBe('family-provenance-1');
            expect(body.provenance.netWorthVerified.value).toBeNull();
            expect(body.provenance.netWorthVerified.unavailableReason)
                .toMatch(/saved workspace snapshot could not be read/);
            expect(JSON.stringify(body)).not.toMatch(/raw-marker-999/);
        } finally { fault.mockRestore(); }
    });

    it('keeps committed save receipts when the audit sink fails and reports lost acknowledgements honestly', async () => {
        const root = await createRoot();
        const databasePath = join(root, '..', 'save-receipt.sqlite');
        const record = vi.fn(() => { throw new Error('synthetic sink failure'); });
        const origin = await startServer(root, { databasePath, auditLogger: { record } });
        const url = `${origin}/api/v1/workspace`;
        const payload = {
            schemaVersion: 16, currency: 'INR', exportedAt: '2026-12-12T00:00:00.000Z',
            ...Object.fromEntries(WORKSPACE_COLLECTION_KEYS.map((key) => [key, []])),
        };
        const put = (expectedUpdatedAt) => fetch(url, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ payload, expectedUpdatedAt }),
        });
        const saved = await put(null);
        expect(saved.status).toBe(200);
        expect(record).toHaveBeenCalled();
        const { updatedAt } = await saved.json();
        expect(updatedAt).toEqual(expect.any(String));
        expect((await (await fetch(url)).json()).updatedAt).toBe(updatedAt);

        // Simulate the ambiguous outcome where SQLite did commit but the
        // repository could not return its acknowledgement to the route.
        const original = WorkspaceDatabase.prototype.saveWorkspace;
        const fault = vi.spyOn(WorkspaceDatabase.prototype, 'saveWorkspace').mockImplementationOnce(function (...args) {
            original.apply(this, args);
            throw new Error('synthetic lost acknowledgement');
        });
        try {
            payload.records = [{ id: 'r1', name: 'Synthetic', category: 'Cash', type: 'asset', value: 100 }];
            const uncertain = await put(updatedAt);
            expect(uncertain.status).toBe(500);
            const { error } = await uncertain.json();
            expect(error).toMatch(/could not be confirmed.*reload/i);
            expect(error).not.toMatch(/preserved|synthetic/i);
            const observed = await (await fetch(url)).json();
            expect(observed.payload.records).toEqual(payload.records);
            expect(observed.updatedAt).not.toBe(updatedAt);
            expect((await put(updatedAt)).status).toBe(409);
        } finally { fault.mockRestore(); }
    });

    it('returns the committed ledger token even if the audit sink throws', async () => {
        const root = await createRoot();
        const origin = await startServer(root, {
            databasePath: join(root, '..', 'ledger-receipt.sqlite'),
            auditLogger: { record() { throw new Error('injected audit failure'); } },
        });
        const url = `${origin}/api/v1/ledger/templates`;
        const template = {
            templateId: 'synthetic-1', name: 'Synthetic statement', providerId: 'manual', providerName: 'Manual',
            mapping: {
                accountId: 'account-1', dateColumn: 'Date', instrumentColumn: 'Symbol',
                externalReferenceColumn: 'Order ID', typeColumn: 'Type', typeValues: { BUY: 'Purchase', SELL: 'Sale' },
                amountColumn: 'Amount', currency: 'INR', dateFormat: 'dd-mmm-yyyy',
            },
            createdBy: 'operator',
        };
        const response = await fetch(url, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ template, expectedUpdatedAt: null }),
        });
        expect(response.status).toBe(200);
        const saved = await response.json();
        expect(await (await fetch(url)).json()).toMatchObject({
            updatedAt: saved.updatedAt, templates: [{ templateId: template.templateId }],
        });
    });

    it('answers 500 instead of crashing when the database status read fails', async () => {
        const root = await createRoot();
        const databasePath = join(root, '..', 'damaged-status-workspace.sqlite');
        const origin = await startServer(root, { databasePath });
        const healthy = await fetch(`${origin}/api/v1/database/status`);
        expect(healthy.status).toBe(200);
        // Damage the workspace table out from under the running server,
        // as a corrupted or externally modified database would: the
        // status read must fail closed with a 500 instead of rejecting
        // the request handler and taking the whole local server down.
        const damage = new DatabaseSync(databasePath);
        try {
            damage.exec('DROP TABLE workspace_snapshot');
        } finally {
            damage.close();
        }
        const damaged = await fetch(`${origin}/api/v1/database/status`);
        expect(damaged.status).toBe(500);
        expect(await damaged.json()).toEqual({ error: 'The database status could not be read.' });
        // The server is still alive and serving other routes afterwards.
        const integrity = await fetch(`${origin}/api/v1/database/integrity`);
        expect(integrity.status).toBe(200);
        expect(await integrity.json()).toEqual({ ok: true, messages: ['ok'] });
    });

    it('rejects stale multi-tab investment-ledger writes and preserves the latest committed valuation', async () => {
        const root = await createRoot();
        const origin = await startServer(root, { databasePath: join(root, '..', 'concurrency-workspace.sqlite') });
        // Two browser tabs read the same baseline snapshot and updatedAt token.
        const payload = {
            schemaVersion: 16, currency: 'INR', exportedAt: '2026-10-28T00:00:00.000Z',
            records: [{ id: 'api-record-1', name: 'Savings', category: 'Cash', type: 'asset', value: 1000 }],
            goals: [], cashFlowEntries: [], budgets: [], historicalSnapshots: [],
            investmentAccounts: [{ id: 'account-1', name: 'Brokerage', institution: 'Example', type: 'Brokerage', currency: 'INR' }],
            investmentInstruments: [{ id: 'instrument-1', name: 'Example Fund', type: 'MutualFund', currency: 'INR' }],
            investmentTransactions: [{
                id: 'transaction-1', accountId: 'account-1', instrumentId: 'instrument-1',
                type: 'Purchase', cashAmount: { amount: -200, currency: 'INR' },
                quantity: 2, unitPrice: { amount: 100, currency: 'INR' },
                date: '2026-10-01T00:00:00.000Z', recordedAt: '2026-10-02T00:00:00.000Z'
            }],
            investmentValuations: [{
                instrumentId: 'instrument-1', price: { amount: 110, currency: 'INR' },
                asOf: '2026-10-03T00:00:00.000Z', recordedAt: '2026-10-03T00:00:00.000Z',
                sourceType: 'manual', sourceName: 'User-entered'
            }],
            investmentCashAccounts: [], investmentCashMovements: [], investmentCashTransfers: [], investmentCashStatements: [], investmentAllocationPolicies: [], investmentConcentrationPolicies: [], investmentExposureClassifications: [], investmentExposurePolicies: [], investmentDrawdownSnapshots: [], investmentDrawdownCalendars: [], investmentStatementEvidence: [], familyMembers: [], familyInstitutions: [], familyAccounts: [], familyManualHoldings: [], familyLiabilities: [], ledgerImportTemplates: [], ledgerPendingReviewQueue: [], ledgerReconciliationHistory: [], investmentCorporateActions: [], accountLinks: [], ledgerCorrectionProposals: [], ledgerReconciliationFindings: [], investmentLedgerImportOutcomes: []
        };
        const firstSave = await fetch(`${origin}/api/v1/workspace`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ payload, expectedUpdatedAt: null })
        });
        expect(firstSave.status).toBe(200);
        const firstVersion = (await firstSave.json()).updatedAt;
        const updatedPayload = {
            ...payload,
            records: [{ ...payload.records[0], value: 2000 }],
            investmentValuations: [{ ...payload.investmentValuations[0], price: { amount: 120, currency: 'INR' } }]
        };
        const secondTabStalePayload = {
            ...payload,
            investmentValuations: [{ ...payload.investmentValuations[0], price: { amount: 130, currency: 'INR' } }]
        };
        const secondSave = await fetch(`${origin}/api/v1/workspace`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ payload: updatedPayload, expectedUpdatedAt: firstVersion })
        });
        expect(secondSave.status).toBe(200);
        const staleSave = await fetch(`${origin}/api/v1/workspace`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ payload: secondTabStalePayload, expectedUpdatedAt: firstVersion })
        });
        expect(staleSave.status).toBe(409);
        const latest = await (await fetch(`${origin}/api/v1/workspace`)).json();
        expect(latest.payload).toEqual(updatedPayload);
        expect(latest.payload.investmentValuations[0].price.amount).toBe(120);
        expect(latest.payload.investmentTransactions[0].id).toBe('transaction-1');
    });

    it('rejects invalid and cross-origin database writes without replacing saved data', async () => {
        const root = await createRoot();
        const origin = await startServer(root, { databasePath: join(root, '..', 'protected-workspace.sqlite') });
        const payload = {
            schemaVersion: 16, currency: 'INR', exportedAt: '2026-10-28T00:00:00.000Z',
            records: [{ id: 'api-record-1', name: 'Savings', category: 'Cash', type: 'asset', value: 1000 }],
            goals: [], cashFlowEntries: [], budgets: [], historicalSnapshots: [], investmentAccounts: [], investmentInstruments: [], investmentTransactions: [], investmentValuations: [], investmentCashAccounts: [], investmentCashMovements: [], investmentCashTransfers: [], investmentCashStatements: [], investmentAllocationPolicies: [], investmentConcentrationPolicies: [], investmentExposureClassifications: [], investmentExposurePolicies: [], investmentDrawdownSnapshots: [], investmentDrawdownCalendars: [], investmentStatementEvidence: [], familyMembers: [], familyInstitutions: [], familyAccounts: [], familyManualHoldings: [], familyLiabilities: [], ledgerImportTemplates: [], ledgerPendingReviewQueue: [], ledgerReconciliationHistory: [], investmentCorporateActions: [], accountLinks: [], ledgerCorrectionProposals: [], ledgerReconciliationFindings: [], investmentLedgerImportOutcomes: []
        };
        const save = await fetch(`${origin}/api/v1/workspace`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ payload, expectedUpdatedAt: null })
        });
        expect(save.status).toBe(200);

        const invalid = await fetch(`${origin}/api/v1/workspace`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ payload: { ...payload, currency: 'USD' }, expectedUpdatedAt: null })
        });
        expect(invalid.status).toBe(400);
        expect((await fetch(`${origin}/api/v1/workspace`)).status).toBe(200);

        const crossOrigin = await fetch(`${origin}/api/v1/workspace`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', Origin: 'https://attacker.example' },
            body: JSON.stringify({ payload, expectedUpdatedAt: null })
        });
        expect(crossOrigin.status).toBe(403);
        expect((await fetch(`${origin}/api/v1/workspace`)).status).toBe(200);
    });

    it('rejects malformed and oversized SQLite API bodies without changing the committed snapshot', async () => {
        const root = await createRoot();
        const origin = await startServer(root, { databasePath: join(root, '..', 'request-boundary.sqlite') });
        const payload = {
            schemaVersion: 16, currency: 'INR', exportedAt: '2026-10-28T00:00:00.000Z',
            records: [{ id: 'api-record-stable', name: 'Savings', category: 'Cash', type: 'asset', value: 123456 }],
            goals: [], cashFlowEntries: [], budgets: [], historicalSnapshots: [], investmentAccounts: [], investmentInstruments: [], investmentTransactions: [], investmentValuations: [], investmentCashAccounts: [], investmentCashMovements: [], investmentCashTransfers: [], investmentCashStatements: [], investmentAllocationPolicies: [], investmentConcentrationPolicies: [], investmentExposureClassifications: [], investmentExposurePolicies: [], investmentDrawdownSnapshots: [], investmentDrawdownCalendars: [], investmentStatementEvidence: [], familyMembers: [], familyInstitutions: [], familyAccounts: [], familyManualHoldings: [], familyLiabilities: [], ledgerImportTemplates: [], ledgerPendingReviewQueue: [], ledgerReconciliationHistory: [], investmentCorporateActions: [], accountLinks: [], ledgerCorrectionProposals: [], ledgerReconciliationFindings: [], investmentLedgerImportOutcomes: []
        };
        const initial = await fetch(`${origin}/api/v1/workspace`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ payload, expectedUpdatedAt: null })
        });
        expect(initial.status).toBe(200);
        const committed = await (await fetch(`${origin}/api/v1/workspace`)).json();

        const malformed = await fetch(`${origin}/api/v1/workspace`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: '{"payload":'
        });
        expect(malformed.status).toBe(400);
        expect((await malformed.json()).error).toContain('valid JSON');

        const oversized = await fetch(`${origin}/api/v1/workspace`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: new Uint8Array(32 * 1024 * 1024 + 64 * 1024 + 1).fill(0x20)
        });
        expect(oversized.status).toBe(413);
        expect((await oversized.json()).error).toContain('32.06 MiB limit');

        const after = await (await fetch(`${origin}/api/v1/workspace`)).json();
        expect(after).toEqual(committed);
        expect(after.payload).toEqual(payload);
    });

    it('persists ledger templates, pending-review items and reconciliation history through the ledger API', async () => {
        const root = await createRoot();
        const origin = await startServer(root, { databasePath: join(root, '..', 'ledger-api.sqlite') });
        const empty = await fetch(`${origin}/api/v1/ledger/collections`);
        expect(empty.status).toBe(200);
        expect(await empty.json()).toEqual({ templates: [], pendingReviewItems: [], reconciliationEntries: [], investmentCorporateActions: [], ledgerCorrectionProposals: [], ledgerReconciliationFindings: [], ledgerReconciliationRuns: [], investmentLedgerImportOutcomes: [], investmentLedgerImportSessions: [], updatedAt: null });

        const template = {
            templateId: 'template-1', name: 'Zerodha statement', providerId: 'zerodha', providerName: 'Zerodha',
            mapping: {
                accountId: 'account-1', dateColumn: 'Date', instrumentColumn: 'Symbol',
                externalReferenceColumn: 'Order ID', typeColumn: 'Type', typeValues: { BUY: 'Purchase', SELL: 'Sale' },
                amountColumn: 'Amount', currency: 'INR', dateFormat: 'dd-mmm-yyyy',
            },
            createdBy: 'operator',
        };
        const created = await fetch(`${origin}/api/v1/ledger/templates`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ template, expectedUpdatedAt: null }),
        });
        expect(created.status).toBe(200);
        const createdBody = await created.json();
        expect(createdBody.template.templateId).toBe('template-1');
        expect(createdBody.template.createdAt).toBe(createdBody.template.updatedAt);
        const templates = await (await fetch(`${origin}/api/v1/ledger/templates`)).json();
        expect(templates.templates).toHaveLength(1);
        expect(templates.updatedAt).toBe(createdBody.updatedAt);

        const updated = await fetch(`${origin}/api/v1/ledger/templates/template-1`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ changes: { name: 'Zerodha statement v2' }, expectedUpdatedAt: createdBody.updatedAt }),
        });
        expect(updated.status).toBe(200);
        const updatedBody = await updated.json();
        expect(updatedBody.template.name).toBe('Zerodha statement v2');

        // Seed the ledger accounts the pending candidate references.
        const payload = {
            schemaVersion: 16, currency: 'INR', exportedAt: '2026-10-28T00:00:00.000Z',
            records: [{ id: 'api-record-1', name: 'Savings', category: 'Cash', type: 'asset', value: 1000 }],
            goals: [], cashFlowEntries: [], budgets: [], historicalSnapshots: [],
            investmentAccounts: [{ id: 'account-1', name: 'Brokerage', institution: 'Example', type: 'Brokerage', currency: 'INR' }],
            investmentInstruments: [{ id: 'instrument-1', name: 'Example Fund', type: 'MutualFund', currency: 'INR' }],
            investmentTransactions: [], investmentValuations: [], investmentCashAccounts: [], investmentCashMovements: [], investmentCashTransfers: [], investmentCashStatements: [], investmentAllocationPolicies: [], investmentConcentrationPolicies: [], investmentExposureClassifications: [], investmentExposurePolicies: [], investmentDrawdownSnapshots: [], investmentDrawdownCalendars: [], investmentStatementEvidence: [], familyMembers: [], familyInstitutions: [], familyAccounts: [], familyManualHoldings: [], familyLiabilities: [],
            ledgerImportTemplates: (await (await fetch(`${origin}/api/v1/ledger/templates`)).json()).templates,
            ledgerPendingReviewQueue: [], ledgerReconciliationHistory: [], investmentCorporateActions: [], accountLinks: [], ledgerCorrectionProposals: [], ledgerReconciliationFindings: [], investmentLedgerImportOutcomes: [],
        };
        const seeded = await fetch(`${origin}/api/v1/workspace`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ payload, expectedUpdatedAt: updatedBody.updatedAt }),
        });
        expect(seeded.status).toBe(200);
        const seededVersion = (await seeded.json()).updatedAt;

        const item = {
            itemId: 'item-1', sourceRowIndex: 0, sourceName: 'statement.csv',
            candidate: {
                id: 'tx-1', accountId: 'account-1', instrumentId: 'instrument-1', type: 'Purchase',
                date: '2026-01-05T00:00:00.000Z', recordedAt: '2026-01-05T00:00:00.000Z',
                quantity: 2, unitPricePaise: 10000, cashAmountPaise: -20000, currency: 'INR',
            },
            createdBy: 'operator',
        };
        const createdItem = await fetch(`${origin}/api/v1/ledger/pending-review`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ item, expectedUpdatedAt: seededVersion }),
        });
        expect(createdItem.status).toBe(200);
        const createdItemBody = await createdItem.json();
        expect(createdItemBody.item.status).toBe('pending');
        expect(createdItemBody.item.history).toHaveLength(1);

        const approved = await fetch(`${origin}/api/v1/ledger/pending-review/item-1/approve`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ by: 'reviewer', expectedUpdatedAt: createdItemBody.updatedAt }),
        });
        expect(approved.status).toBe(200);
        const approvedBody = await approved.json();
        expect(approvedBody.item.status).toBe('approved');
        expect(approvedBody.item.history).toHaveLength(2);

        const committed = await fetch(`${origin}/api/v1/ledger/pending-review/commit`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ committedBy: 'operator', expectedUpdatedAt: approvedBody.updatedAt }),
        });
        expect(committed.status).toBe(200);
        const committedBody = await committed.json();
        expect(committedBody.committed).toEqual([{ itemId: 'item-1', transactionId: 'tx-1' }]);
        expect(committedBody.rejected).toEqual([]);
        const queue = await (await fetch(`${origin}/api/v1/ledger/pending-review`)).json();
        expect(queue.items[0].status).toBe('applied');
        expect(queue.items[0].appliedTransactionId).toBe('tx-1');
        expect(queue.items[0].history).toHaveLength(3);
        const workspace = await (await fetch(`${origin}/api/v1/workspace`)).json();
        expect(workspace.payload.investmentTransactions).toHaveLength(1);
        expect(workspace.payload.investmentTransactions[0]).toMatchObject({
            id: 'tx-1', cashAmount: { amount: -200, currency: 'INR' },
        });

        const reportText = 'holdings-cash reconciliation as of 2026-01-31: 1 transaction, 0 findings';
        const { createHash } = await import('node:crypto');
        const entry = {
            entryId: 'entry-1', reportKind: 'holdings-cash', asOf: '2026-01-31T00:00:00.000Z',
            sourceName: 'statement.csv', status: 'reconciled', transactionCount: 1, findingCount: 0,
            mismatchCount: 0, unmatchedCount: 0, ambiguousCount: 0, reportText,
        };
        const appended = await fetch(`${origin}/api/v1/ledger/reconciliation-history`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ entry, expectedUpdatedAt: committedBody.updatedAt }),
        });
        expect(appended.status).toBe(200);
        expect((await appended.json()).entry.reportDigest).toBe(
            createHash('sha256').update(reportText, 'utf8').digest('hex'),
        );
        const history = await (await fetch(`${origin}/api/v1/ledger/reconciliation-history`)).json();
        expect(history.entries).toHaveLength(1);
        const collections = await (await fetch(`${origin}/api/v1/ledger/collections`)).json();
        expect(collections.templates).toHaveLength(1);
        expect(collections.pendingReviewItems).toHaveLength(1);
        expect(collections.reconciliationEntries).toHaveLength(1);
    });

    it('previews a statement workbook (.xlsx) through the ledger import API (Wave G)', async () => {
        const root = await createRoot();
        const origin = await startServer(root, { databasePath: join(root, '..', 'ledger-xlsx.sqlite') });
        const payload = {
            schemaVersion: 16, currency: 'INR', exportedAt: '2026-12-01T00:00:00.000Z',
            records: [], goals: [], cashFlowEntries: [], budgets: [], historicalSnapshots: [],
            investmentAccounts: [{ id: 'account-1', name: 'Brokerage', institution: 'Example', type: 'Brokerage', currency: 'INR' }],
            investmentInstruments: [{ id: 'instrument-1', name: 'Example Fund', type: 'MutualFund', currency: 'INR' }],
            investmentTransactions: [], investmentValuations: [],
            investmentCashAccounts: [], investmentCashMovements: [], investmentCashTransfers: [], investmentCashStatements: [],
            investmentAllocationPolicies: [], investmentConcentrationPolicies: [], investmentExposureClassifications: [], investmentExposurePolicies: [], investmentDrawdownSnapshots: [], investmentDrawdownCalendars: [], investmentStatementEvidence: [],
            familyMembers: [], familyInstitutions: [], familyAccounts: [], familyManualHoldings: [], familyLiabilities: [], ledgerImportTemplates: [], ledgerPendingReviewQueue: [], ledgerReconciliationHistory: [], investmentCorporateActions: [], accountLinks: [], ledgerCorrectionProposals: [], ledgerReconciliationFindings: [], investmentLedgerImportOutcomes: []
        };
        const save = await fetch(`${origin}/api/v1/workspace`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ payload, expectedUpdatedAt: null })
        });
        expect(save.status).toBe(200);
        const { updatedAt } = await save.json();

        const { utils: xlsxUtils, write: writeWorkbook } = await import(
            '../../packages/models/node_modules/@e965/xlsx/xlsx.mjs'
        );
        const workbook = xlsxUtils.book_new();
        xlsxUtils.book_append_sheet(workbook, xlsxUtils.aoa_to_sheet([
            ['TradeDate', 'Symbol', 'Side', 'Qty', 'Price', 'Amount', 'OrderId'],
            [new Date(2026, 0, 5), 'instrument-1', 'BUY', 10, 100, -1000, 'ORD-1'],
            ['not-a-date', 'instrument-1', 'BUY', 1, 100, -100, 'ORD-2'],
        ]), 'Trades');
        const mapping = {
            accountId: 'account-1', currency: 'INR', dateColumn: 'TradeDate',
            dateFormat: 'yyyy-mm-dd', instrumentColumn: 'Symbol',
            externalReferenceColumn: 'OrderId', sideColumn: 'Side',
            quantityColumn: 'Qty', unitPriceColumn: 'Price', amountColumn: 'Amount',
        };
        const preview = await fetch(`${origin}/api/v1/ledger/import-sessions/preview`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                sessionId: 'xlsx-http-1', sourceName: 'synthetic-statement.xlsx',
                format: 'statement-xlsx',
                content: Buffer.from(writeWorkbook(workbook, {
                    bookType: 'xlsx', type: 'buffer',
                })).toString('base64'),
                mapping, expectedUpdatedAt: updatedAt,
            })
        });
        expect(preview.status).toBe(200);
        const previewBody = await preview.json();
        expect(previewBody.session.format).toBe('statement-xlsx');
        expect(previewBody.session.rows.map((row) => row.state)).toEqual(['valid', 'invalid']);
        expect(previewBody.session.rows[1].reason).toMatch(/^Row 3:/u);
        expect(previewBody.session.preview.candidates[0].date).toBe('2026-01-05T00:00:00.000Z');

        // A malformed workbook fails closed with nothing persisted.
        const malformed = await fetch(`${origin}/api/v1/ledger/import-sessions/preview`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                sessionId: 'xlsx-http-2', sourceName: 'synthetic-statement.xlsx',
                format: 'statement-xlsx',
                content: Buffer.from('not a workbook').toString('base64'),
                mapping, expectedUpdatedAt: previewBody.updatedAt,
            })
        });
        expect(malformed.status).toBe(400);
        expect((await malformed.json()).error).toContain('not a readable .xlsx workbook');

        // The import endpoints accept the base64 envelope of a
        // 10 MiB workbook, but a body beyond it is still refused.
        const oversized = await fetch(`${origin}/api/v1/ledger/import-sessions/preview`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: new Uint8Array(Math.ceil(10 * 1024 * 1024 * 4 / 3) + 1024 * 1024 + 1).fill(0x20)
        });
        expect(oversized.status).toBe(413);
        const sessions = await (await fetch(`${origin}/api/v1/ledger/import-sessions`)).json();
        expect(sessions.sessions.map((session) => session.sessionId)).toEqual(['xlsx-http-1']);
    });

    it('persists corporate-action evidence and previews its before/after reconciliation through the ledger API (Mission 9, C1)', async () => {
        const root = await createRoot();
        const origin = await startServer(root, { databasePath: join(root, '..', 'corporate-actions-api.sqlite') });
        const empty = await fetch(`${origin}/api/v1/ledger/corporate-actions`);
        expect(empty.status).toBe(200);
        expect(await empty.json()).toEqual({ records: [], updatedAt: null });

        // Seed the acceptance ledger: buy 10 @ ₹100, sell 5 @ ₹70, valued at ₹60.
        const payload = {
            schemaVersion: 16, currency: 'INR', exportedAt: '2026-10-28T00:00:00.000Z',
            records: [{ id: 'api-record-1', name: 'Savings', category: 'Cash', type: 'asset', value: 1000 }],
            goals: [], cashFlowEntries: [], budgets: [], historicalSnapshots: [],
            investmentAccounts: [{ id: 'account-1', name: 'Brokerage', institution: 'Example', type: 'Brokerage', currency: 'INR' }],
            investmentInstruments: [{ id: 'instrument-1', name: 'Example Equity', type: 'Equity', currency: 'INR', symbol: 'EXAMPLE', exchange: 'NSE' }],
            investmentTransactions: [
                { id: 'tx-buy', accountId: 'account-1', instrumentId: 'instrument-1', type: 'Purchase', date: '2026-01-05T00:00:00.000Z', recordedAt: '2026-01-05T00:00:00.000Z', cashAmount: { amount: -1000, currency: 'INR' }, quantity: 10, unitPrice: { amount: 100, currency: 'INR' } },
                { id: 'tx-sell', accountId: 'account-1', instrumentId: 'instrument-1', type: 'Sale', date: '2026-02-15T00:00:00.000Z', recordedAt: '2026-02-15T00:00:00.000Z', cashAmount: { amount: 350, currency: 'INR' }, quantity: 5, unitPrice: { amount: 70, currency: 'INR' } },
            ],
            investmentValuations: [{ instrumentId: 'instrument-1', price: { amount: 60, currency: 'INR' }, asOf: '2026-11-30T00:00:00.000Z', recordedAt: '2026-11-30T00:00:00.000Z', sourceType: 'manual', sourceName: 'User-entered valuation' }],
            investmentCashAccounts: [], investmentCashMovements: [], investmentCashTransfers: [], investmentCashStatements: [], investmentAllocationPolicies: [], investmentConcentrationPolicies: [], investmentExposureClassifications: [], investmentExposurePolicies: [], investmentDrawdownSnapshots: [], investmentDrawdownCalendars: [], investmentStatementEvidence: [], familyMembers: [], familyInstitutions: [], familyAccounts: [], familyManualHoldings: [], familyLiabilities: [],
            ledgerImportTemplates: [], ledgerPendingReviewQueue: [], ledgerReconciliationHistory: [], investmentCorporateActions: [], accountLinks: [], ledgerCorrectionProposals: [], ledgerReconciliationFindings: [], investmentLedgerImportOutcomes: [],
        };
        const seeded = await fetch(`${origin}/api/v1/workspace`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ payload, expectedUpdatedAt: null }),
        });
        expect(seeded.status).toBe(200);
        let version = (await seeded.json()).updatedAt;

        const split = {
            id: 'evidence-split-1', eventId: 'event-split-1', instrumentId: 'instrument-1', type: 'split',
            effectiveAt: '2026-02-01T00:00:00.000Z', availableAt: '2026-01-15T00:00:00.000Z',
            sourceKind: 'exchange', sourceEvidenceId: 'nse-circular-2026-0115', factor: 2, createdBy: 'operator',
        };
        const createdSplit = await fetch(`${origin}/api/v1/ledger/corporate-actions`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ record: split, expectedUpdatedAt: version }),
        });
        expect(createdSplit.status).toBe(200);
        const createdSplitBody = await createdSplit.json();
        expect(createdSplitBody.record.validationStatus).toBe('pending');
        expect(createdSplitBody.record.evidenceKind).toBe('verified');
        expect(createdSplitBody.record.history).toHaveLength(1);
        version = createdSplitBody.updatedAt;

        const dividend = {
            id: 'evidence-dividend-1', eventId: 'event-dividend-1', instrumentId: 'instrument-1', type: 'dividend',
            effectiveAt: '2026-03-01T00:00:00.000Z', availableAt: '2026-02-20T00:00:00.000Z',
            sourceKind: 'provider', sourceEvidenceId: 'provider-feed-2026-0220', amountPerShareMinorUnits: 500, createdBy: 'operator',
        };
        const createdDividend = await fetch(`${origin}/api/v1/ledger/corporate-actions`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ record: dividend, expectedUpdatedAt: version }),
        });
        expect(createdDividend.status).toBe(200);
        version = (await createdDividend.json()).updatedAt;

        // A pending record is never applied: the preview shows the
        // unadjusted positions and no resolved actions.
        // Preserve the fixture horizon and include server-side recordings even
        // when the test runs after that date. Never project before a commit.
        const previewAtCommit = async (updatedAt) => {
            const horizon = Math.max(Date.parse('2026-12-31T00:00:00.000Z'), Date.parse(updatedAt));
            const asOf = new Date(horizon).toISOString();
            const response = await fetch(`${origin}/api/v1/ledger/corporate-actions/preview?asOf=${asOf}`);
            expect(response.status).toBe(200);
            return response.json();
        };
        const pendingPreview = await previewAtCommit(version);
        expect(pendingPreview.setReport.valid).toBe(true);
        expect(pendingPreview.resolvedActions).toEqual([]);
        expect(pendingPreview.before).toHaveLength(1);
        expect(pendingPreview.before[0]).toMatchObject({
            quantity: 5, costBasis: { amount: 500, currency: 'INR' },
            realizedGain: { amount: -150, currency: 'INR' },
        });
        expect(pendingPreview.after).toEqual(pendingPreview.before);
        expect(pendingPreview.refusal).toBeNull();

        // Duplicate ids, unknown instruments and stale writes fail closed.
        const duplicate = await fetch(`${origin}/api/v1/ledger/corporate-actions`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ record: split, expectedUpdatedAt: version }),
        });
        expect(duplicate.status).toBe(400);
        const unknownInstrument = await fetch(`${origin}/api/v1/ledger/corporate-actions`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                record: { ...split, id: 'evidence-split-9', eventId: 'event-split-9', instrumentId: 'missing-instrument' },
                expectedUpdatedAt: version,
            }),
        });
        expect(unknownInstrument.status).toBe(400);
        const stale = await fetch(`${origin}/api/v1/ledger/corporate-actions`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                record: { ...split, id: 'evidence-split-10', eventId: 'event-split-10' },
                expectedUpdatedAt: null,
            }),
        });
        expect(stale.status).toBe(409);
        const unknownRecord = await fetch(`${origin}/api/v1/ledger/corporate-actions/missing-record/confirm`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ by: 'reviewer', expectedUpdatedAt: version }),
        });
        expect(unknownRecord.status).toBe(404);

        // Confirm both records, then preview at or after the latest commit (including the
        // server recording time, so the decision-time projection sees
        // them): the hand-computed acceptance values must reconcile.
        for (const recordId of ['evidence-split-1', 'evidence-dividend-1']) {
            const confirmed = await fetch(`${origin}/api/v1/ledger/corporate-actions/${recordId}/confirm`, {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ by: 'reviewer', expectedUpdatedAt: version }),
            });
            expect(confirmed.status).toBe(200);
            const confirmedBody = await confirmed.json();
            expect(confirmedBody.record.validationStatus).toBe('valid');
            expect(confirmedBody.record.history).toHaveLength(2);
            version = confirmedBody.updatedAt;
        }
        const preview = await previewAtCommit(version);
        expect(preview.setReport.valid).toBe(true);
        expect(preview.resolvedActions).toHaveLength(2);
        expect(preview.refusal).toBeNull();
        expect(preview.before[0]).toMatchObject({
            quantity: 5, costBasis: { amount: 500, currency: 'INR' },
            realizedGain: { amount: -150, currency: 'INR' },
            dividendIncome: { amount: 0, currency: 'INR' },
        });
        // 2-for-1 split on 5 held at ₹100 cost, then the sale is
        // restated: 15 @ ₹50, cost ₹750, realised ₹100; dividend
        // 15 x ₹5 = ₹75; market 15 x ₹60 = ₹900, unrealised ₹150.
        expect(preview.after[0]).toMatchObject({
            quantity: 15, costBasis: { amount: 750, currency: 'INR' },
            realizedGain: { amount: 100, currency: 'INR' },
            dividendIncome: { amount: 75, currency: 'INR' },
            marketValue: { amount: 900, currency: 'INR' },
            unrealizedGain: { amount: 150, currency: 'INR' },
        });

        // A 3-for-1 split on a ₹100 unit cost is not representable in
        // whole paise: the preview refuses it with the residual
        // instead of rounding, and reports no after state.
        const thirdSplit = {
            id: 'evidence-split-3', eventId: 'event-split-3', instrumentId: 'instrument-1', type: 'split',
            effectiveAt: '2026-02-01T00:00:00.000Z', availableAt: '2026-01-15T00:00:00.000Z',
            sourceKind: 'exchange', sourceEvidenceId: 'nse-circular-2026-0115', factor: 3, createdBy: 'operator',
        };
        const createdThird = await fetch(`${origin}/api/v1/ledger/corporate-actions`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ record: thirdSplit, expectedUpdatedAt: version }),
        });
        expect(createdThird.status).toBe(200);
        version = (await createdThird.json()).updatedAt;
        const confirmedThird = await fetch(`${origin}/api/v1/ledger/corporate-actions/evidence-split-3/confirm`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ by: 'reviewer', expectedUpdatedAt: version }),
        });
        expect(confirmedThird.status).toBe(200);
        const refused = await previewAtCommit((await confirmedThird.json()).updatedAt);
        expect(refused.after).toBeNull();
        expect(refused.refusal).toMatch(/event-split-3/);
        expect(refused.refusal).toMatch(/residual of .* paise/);
        expect(refused.before[0]).toMatchObject({ quantity: 5 });

        // The evidence survives a workspace round-trip unchanged.
        const stored = await (await fetch(`${origin}/api/v1/ledger/corporate-actions`)).json();
        expect(stored.records).toHaveLength(3);
        const workspace = await (await fetch(`${origin}/api/v1/workspace`)).json();
        expect(workspace.payload.investmentCorporateActions).toHaveLength(3);
    });

    it('rejects stale ledger writes with 409, wrong content types with 415 and unknown ids with 404', async () => {
        const root = await createRoot();
        const origin = await startServer(root, { databasePath: join(root, '..', 'ledger-guards.sqlite') });
        const template = {
            templateId: 'template-1', name: 'Zerodha statement', providerId: 'zerodha', providerName: 'Zerodha',
            mapping: {
                accountId: 'account-1', dateColumn: 'Date', instrumentColumn: 'Symbol',
                externalReferenceColumn: 'Order ID', typeColumn: 'Type', typeValues: { BUY: 'Purchase' },
                amountColumn: 'Amount', currency: 'INR', dateFormat: 'iso',
            },
            createdBy: 'operator',
        };
        const created = await fetch(`${origin}/api/v1/ledger/templates`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ template, expectedUpdatedAt: null }),
        });
        expect(created.status).toBe(200);
        const version = (await created.json()).updatedAt;

        const stale = await fetch(`${origin}/api/v1/ledger/templates`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                template: { ...template, templateId: 'template-2', name: 'Second', providerId: 'groww', providerName: 'Groww' },
                expectedUpdatedAt: null,
            }),
        });
        expect(stale.status).toBe(409);

        const wrongType = await fetch(`${origin}/api/v1/ledger/templates`, {
            method: 'POST', headers: { 'Content-Type': 'text/plain' },
            body: JSON.stringify({ template, expectedUpdatedAt: version }),
        });
        expect(wrongType.status).toBe(415);

        const unknownTemplate = await fetch(`${origin}/api/v1/ledger/templates/missing-template`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ changes: { name: 'Nope' }, expectedUpdatedAt: version }),
        });
        expect(unknownTemplate.status).toBe(404);

        const unknownItem = await fetch(`${origin}/api/v1/ledger/pending-review/missing-item/approve`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ by: 'reviewer', expectedUpdatedAt: version }),
        });
        expect(unknownItem.status).toBe(404);

        const unknownRoute = await fetch(`${origin}/api/v1/ledger/no-such-collection`);
        expect(unknownRoute.status).toBe(404);
    });

    it('preserves server-side ledger collections when a browser snapshot carries empty arrays', async () => {
        const root = await createRoot();
        const origin = await startServer(root, { databasePath: join(root, '..', 'ledger-merge.sqlite') });
        const template = {
            templateId: 'template-1', name: 'Zerodha statement', providerId: 'zerodha', providerName: 'Zerodha',
            mapping: {
                accountId: 'account-1', dateColumn: 'Date', instrumentColumn: 'Symbol',
                externalReferenceColumn: 'Order ID', typeColumn: 'Type', typeValues: { BUY: 'Purchase' },
                amountColumn: 'Amount', currency: 'INR', dateFormat: 'iso',
            },
            createdBy: 'operator',
        };
        const created = await fetch(`${origin}/api/v1/ledger/templates`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ template, expectedUpdatedAt: null }),
        });
        expect(created.status).toBe(200);
        const version = (await created.json()).updatedAt;

        // A browser that never loaded the templates sends empty arrays;
        // the server must keep its stored templates.
        const payload = {
            schemaVersion: 16, currency: 'INR', exportedAt: '2026-10-28T00:00:00.000Z',
            records: [{ id: 'api-record-1', name: 'Savings', category: 'Cash', type: 'asset', value: 1000 }],
            goals: [], cashFlowEntries: [], budgets: [], historicalSnapshots: [], investmentAccounts: [], investmentInstruments: [], investmentTransactions: [], investmentValuations: [], investmentCashAccounts: [], investmentCashMovements: [], investmentCashTransfers: [], investmentCashStatements: [], investmentAllocationPolicies: [], investmentConcentrationPolicies: [], investmentExposureClassifications: [], investmentExposurePolicies: [], investmentDrawdownSnapshots: [], investmentDrawdownCalendars: [], investmentStatementEvidence: [], familyMembers: [], familyInstitutions: [], familyAccounts: [], familyManualHoldings: [], familyLiabilities: [], ledgerImportTemplates: [], ledgerPendingReviewQueue: [], ledgerReconciliationHistory: [], investmentCorporateActions: [], accountLinks: [], ledgerCorrectionProposals: [], ledgerReconciliationFindings: [], investmentLedgerImportOutcomes: [],
        };
        const browserSave = await fetch(`${origin}/api/v1/workspace`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ payload, expectedUpdatedAt: version }),
        });
        expect(browserSave.status).toBe(200);
        const stored = await (await fetch(`${origin}/api/v1/workspace`)).json();
        expect(stored.payload.ledgerImportTemplates).toHaveLength(1);
        expect(stored.payload.ledgerImportTemplates[0].templateId).toBe('template-1');
    });

    it('serves JavaScript with the correct MIME type and supports HEAD', async () => {
        const origin = await startServer(await createRoot());
        const response = await fetch(`${origin}/app.js`);
        expect(response.status).toBe(200);
        expect(response.headers.get('content-type')).toContain('text/javascript');
        expect(await response.text()).toContain('localOnly');

        const head = await fetch(`${origin}/app.js`, { method: 'HEAD' });
        expect(head.status).toBe(200);
        expect(await head.text()).toBe('');
    });

    it('rejects methods other than GET and HEAD', async () => {
        const origin = await startServer(await createRoot());
        const response = await fetch(`${origin}/`, { method: 'POST' });
        expect(response.status).toBe(405);
        expect(response.headers.get('allow')).toBe('GET, HEAD');
    });

    it('does not serve files outside the dashboard root or unknown extensions', async () => {
        const origin = await startServer(await createRoot());
        const traversal = await fetch(`${origin}/..%2fsecret.txt`);
        expect(traversal.status).toBe(404);

        const unsupported = await fetch(`${origin}/secret.txt`);
        expect(unsupported.status).toBe(404);
    });

    it('validates the configured port', () => {
        expect(parsePort(undefined)).toBe(4173);
        expect(parsePort('8080')).toBe(8080);
        expect(() => parsePort('0')).toThrow('between 1 and 65535');
        expect(() => parsePort('not-a-port')).toThrow('between 1 and 65535');
    });
});


describe('verified online SQLite backup API', () => {
    it('creates a verified local backup without changing the committed workspace and rejects cross-origin requests', async () => {
        const root = await createRoot();
        const databasePath = join(root, '..', 'online-backup.sqlite');
        const origin = await startServer(root, { databasePath });
        const payload = {
            schemaVersion: 16, currency: 'INR', exportedAt: '2026-10-28T00:00:00.000Z',
            records: [{ id: 'backup-record-1', name: 'Savings', category: 'Cash', type: 'asset', value: 1250 }],
            goals: [], cashFlowEntries: [], budgets: [], historicalSnapshots: [],
            investmentAccounts: [], investmentInstruments: [], investmentTransactions: [], investmentValuations: [],
            investmentCashAccounts: [], investmentCashMovements: [], investmentCashTransfers: [], investmentCashStatements: [], investmentAllocationPolicies: [], investmentConcentrationPolicies: [], investmentExposureClassifications: [], investmentExposurePolicies: [], investmentDrawdownSnapshots: [], investmentDrawdownCalendars: [], investmentStatementEvidence: [], familyMembers: [], familyInstitutions: [], familyAccounts: [], familyManualHoldings: [], familyLiabilities: [], ledgerImportTemplates: [], ledgerPendingReviewQueue: [], ledgerReconciliationHistory: [], investmentCorporateActions: [], accountLinks: [], ledgerCorrectionProposals: [], ledgerReconciliationFindings: [], investmentLedgerImportOutcomes: []
        };
        const save = await fetch(`${origin}/api/v1/workspace`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ payload, expectedUpdatedAt: null })
        });
        expect(save.status).toBe(200);
        const before = await (await fetch(`${origin}/api/v1/workspace`)).json();
        const response = await fetch(`${origin}/api/v1/database/backup`, { method: 'POST' });
        expect(response.status).toBe(201);
        const backup = await response.json();
        expect(backup).toMatchObject({
            filename: expect.stringMatching(/^pfo-os-sqlite-.*\.sqlite$/),
            directory: databasePath + '.backups', path: expect.stringContaining('.backups'),
            bytes: expect.any(Number), updatedAt: before.updatedAt, schemaVersion: 16,
            collectionCounts: { records: 1, goals: 0, cashFlowEntries: 0, budgets: 0, historicalSnapshots: 0, investmentExposurePolicies: 0, investmentDrawdownSnapshots: 0 }
        });
        expect(backup.bytes).toBeGreaterThan(0);
        expect(await (await fetch(`${origin}/api/v1/workspace`)).json()).toEqual(before);
        const crossOrigin = await fetch(`${origin}/api/v1/database/backup`, {
            method: 'POST', headers: { Origin: 'https://attacker.example' }
        });
        expect(crossOrigin.status).toBe(403);
    });

    it('rejects backup creation when no committed workspace exists', async () => {
        const root = await createRoot();
        const origin = await startServer(root, { databasePath: join(root, '..', 'empty-backup.sqlite') });
        const response = await fetch(`${origin}/api/v1/database/backup`, { method: 'POST' });
        expect(response.status).toBe(500);
        expect((await response.json()).error).toContain('verified online SQLite backup could not be created');
    });
});

describe('explicit local backtesting dataset API', () => {
 it('keeps backtesting disabled unless explicitly injected', async () => {
  const origin=await startServer(await createRoot());
  expect((await fetch(`${origin}/api/v1/backtesting/datasets`)).status).toBe(503);
 });
 it('lists, checks integrity and imports byte-preserving CSV through the injected workspace', async () => {
  const calls=[];
  const workspace={listDatasets:()=>[{id:'fixture',version:1}],checkIntegrity:async()=>({ok:true}),importCsv:async(bytes,metadata)=>{calls.push({csv:Buffer.from(bytes).toString('utf8'),metadata});return {id:metadata.id,version:metadata.version};},close:()=>{}};
  const origin=await startServer(await createRoot(),{backtestWorkspace:workspace});
  expect((await (await fetch(`${origin}/api/v1/backtesting/datasets`)).json()).datasets).toHaveLength(1);
  expect((await fetch(`${origin}/api/v1/backtesting/integrity`)).status).toBe(200);
  const metadata={id:'fixture',version:1};
  const response=await fetch(`${origin}/api/v1/backtesting/import`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({csvBase64:Buffer.from("#PFO-BACKTEST-DATASET,1,OHLCV\\nstartAt,endAt,open,high,low,close,volume,availableAt,recordedAt,providerInstrumentId\\n2026-01-01T00:00:00.000Z,2026-01-01T10:00:00.000Z,100,105,99,103,1000,,2026-01-02T00:00:00.000Z,").toString('base64'),metadata})});
  expect(response.status).toBe(201);
  expect(await response.json()).toMatchObject({dataset:{id:'fixture',version:1}});
  expect(calls).toEqual([{csv:"#PFO-BACKTEST-DATASET,1,OHLCV\\nstartAt,endAt,open,high,low,close,volume,availableAt,recordedAt,providerInstrumentId\\n2026-01-01T00:00:00.000Z,2026-01-01T10:00:00.000Z,100,105,99,103,1000,,2026-01-02T00:00:00.000Z,",metadata}]);
 });
 it('lists datasets again after a server restart only with a freshly re-opened workspace', async () => {
  // Regression (Mission 8.1, PR #510 step 28): the server closes the
  // injected workspace on server close, so a restarted server that
  // reuses the same workspace object answers 500 for every dataset
  // call — the background 500s from /api/v1/backtesting/datasets
  // after the browser journey's step-2 restart, which also broke
  // step 8's managed backup creation. The journey must re-open the
  // workspace before the next start; re-opening re-attaches to the
  // same catalog. (Fetches send Connection: close so the mid-test
  // server closes do not wait out keep-alive sockets.)
  const root = await createRoot();
  const storageRoot = await mkdtemp(join(tmpdir(), 'pfo-workspace-restart-'));
  temporaryDirectories.push(storageRoot);
  const workspaceEnv = {
    PFO_BACKTEST_CATALOG_PATH: join(storageRoot, 'catalog', 'catalog.sqlite'),
    PFO_BACKTEST_ARTIFACT_DIRECTORY: join(storageRoot, 'artifacts'),
  };
  let workspace = BacktestDatasetWorkspace.open({
    env: workspaceEnv,
    repositoryRoot: process.cwd(),
  });
  const closeServer = (server) => new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  const datasets = async (origin) => fetch(`${origin}/api/v1/backtesting/datasets`, { headers: { Connection: 'close' } });
  try {
    await workspace.importCsv(Buffer.from(BACKUP_ROUNDTRIP_CSV, 'utf8'), BACKUP_ROUNDTRIP_METADATA);
    const origin = await startServer(root, { backtestWorkspace: workspace });
    expect((await (await datasets(origin)).json()).datasets).toHaveLength(1);
    // The stopped server closes the injected workspace: a restarted
    // server reusing it answers 500.
    await closeServer(servers.pop());
    const staleOrigin = await startServer(root, { backtestWorkspace: workspace });
    expect((await datasets(staleOrigin)).status).toBe(500);
    await closeServer(servers.pop());
    // A freshly re-opened workspace on the same catalog lists again.
    workspace = BacktestDatasetWorkspace.open({
      env: workspaceEnv,
      repositoryRoot: process.cwd(),
    });
    const freshOrigin = await startServer(root, { backtestWorkspace: workspace });
    expect((await (await datasets(freshOrigin)).json()).datasets).toHaveLength(1);
  } finally {
    workspace.close();
  }
 });
 it('answers every page-load endpoint after a restart with a request in flight when the server stops', async () => {
  // Regression (Mission 8.1, main CI run 47626602557 step 28): the browser
  // journey's step-2 restart stops the server while the live page still
  // has background requests in flight (the audit view refreshes on every
  // page load). A request issued as the server stops must settle — it
  // either completes or is refused — and the restarted server (freshly
  // re-opened workspace, same database) must answer every endpoint the
  // page loads with its expected status: 200 for status/integrity/
  // backups/datasets, 404 for family-wealth with no record yet, and 503
  // for runs, which is the configured answer when no run workspace is
  // injected (not a readiness gap). The page-side fix (audit-backup.js)
  // is what turns a refused request into degraded UI instead of an
  // unhandled "Failed to fetch" page error; this test pins the server
  // half of the restart: no hang, no crash, fully ready after restart.
  // (Fetches send Connection: close so the mid-test server closes do not
  // wait out keep-alive sockets.)
  const root = await createRoot();
  const storageRoot = await mkdtemp(join(tmpdir(), 'pfo-restart-readiness-'));
  temporaryDirectories.push(storageRoot);
  const workspaceEnv = {
    PFO_BACKTEST_CATALOG_PATH: join(storageRoot, 'catalog', 'catalog.sqlite'),
    PFO_BACKTEST_ARTIFACT_DIRECTORY: join(storageRoot, 'artifacts'),
  };
  let workspace = BacktestDatasetWorkspace.open({
    env: workspaceEnv,
    repositoryRoot: process.cwd(),
  });
  const closeServer = (server) => new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  const call = async (origin, path) => {
    const response = await fetch(`${origin}${path}`, { headers: { Connection: 'close' } });
    return { status: response.status, body: await response.json().catch(() => ({})) };
  };
  try {
    await workspace.importCsv(Buffer.from(BACKUP_ROUNDTRIP_CSV, 'utf8'), BACKUP_ROUNDTRIP_METADATA);
    const databasePath = join(storageRoot, 'pfo-os.sqlite');
    const options = {
      databasePath,
      backtestWorkspace: workspace,
      backtestBackupDirectory: join(storageRoot, 'managed-backups'),
    };
    const origin = await startServer(root, options);
    // A request in flight as the server stops settles instead of hanging.
    const attempt = fetch(`${origin}/api/v1/backtesting/backups`, { headers: { Connection: 'close' } })
        .then((response) => String(response.status))
        .catch((error) => error.cause?.code ?? 'rejected');
    const [settled] = await Promise.all([attempt, closeServer(servers.pop())]);
    // UND_ERR_SOCKET: the socket was already connected and the server
    // closed it mid-request — also a settle, not a hang. The HTTP
    // journey observes this outcome for the same race.
    expect(['200', 'ECONNREFUSED', 'UND_ERR_SOCKET']).toContain(settled);
    // Re-open the workspace (the stopped server closed it) and restart
    // on the same database, exactly as the journey does.
    workspace = BacktestDatasetWorkspace.open({
      env: workspaceEnv,
      repositoryRoot: process.cwd(),
    });
    const restarted = await startServer(root, { ...options, backtestWorkspace: workspace });
    expect((await call(restarted, '/api/v1/database/status')).status).toBe(200);
    expect((await call(restarted, '/api/v1/database/integrity')).status).toBe(200);
    expect((await call(restarted, '/api/v1/backtesting/backups')).status).toBe(200);
    const datasets = await call(restarted, '/api/v1/backtesting/datasets');
    expect(datasets.status).toBe(200);
    expect(datasets.body.datasets).toHaveLength(1);
    expect((await call(restarted, '/api/v1/family-wealth')).status).toBe(404);
    const runs = await call(restarted, '/api/v1/backtesting/runs');
    expect(runs.status).toBe(503);
    expect(runs.body.error).toBe('Run history is not configured for this server instance.');
  } finally {
    workspace.close();
  }
 });
 it('rejects cross-origin and malformed base64 uploads', async () => {
  const workspace={listDatasets:()=>[],checkIntegrity:async()=>({ok:true}),importCsv:async()=>{throw new Error('must not run');},close:()=>{}};
  const origin=await startServer(await createRoot(),{backtestWorkspace:workspace});
  expect((await fetch(`${origin}/api/v1/backtesting/datasets`,{headers:{Origin:'https://attacker.example'}})).status).toBe(403);
  const response=await fetch(`${origin}/api/v1/backtesting/import`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({csvBase64:'%%%bad%%%',metadata:{}})});
  expect(response.status).toBe(400);
  // Non-canonical encodings fail the decode/re-encode round-trip:
  // non-zero trailing bits, missing padding, embedded whitespace and
  // the URL-safe alphabet are all refused, import never runs.
  for (const csvBase64 of ['QR==', 'QQ', 'QQ==\n', 'Q Q=', '-_8=']) {
   const rejected=await fetch(`${origin}/api/v1/backtesting/import`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({csvBase64,metadata:{}})});
   expect(rejected.status).toBe(400);
  }
 });
});

// Synthetic two-bar dataset for the real backup round-trip test below.
// No live market data; prices are synthetic INR values.
const BACKUP_ROUNDTRIP_CSV = [
    '#PFO-BACKTEST-DATASET,1,OHLCV',
    'startAt,endAt,open,high,low,close,volume,availableAt,recordedAt,providerInstrumentId',
    '2026-01-01T00:00:00.000Z,2026-01-01T10:00:00.000Z,100,110,95,105,1000,2026-01-01T10:05:00.000Z,2026-01-01T11:00:00.000Z,SYN-1',
    '2026-01-02T00:00:00.000Z,2026-01-02T10:00:00.000Z,110,120,108,115,1200,2026-01-02T10:05:00.000Z,2026-01-02T11:00:00.000Z,SYN-1'
].join('\r\n') + '\r\n';

const BACKUP_ROUNDTRIP_METADATA = {
    id: 'backup-roundtrip-fixture',
    version: 1,
    instrument: {
        instrumentId: 'instrument-1', name: 'Synthetic Instrument', currency: Currency.INR,
        symbol: 'SYN', exchange: 'NSE'
    },
    interval: '1d',
    adjustmentBasis: 'unadjusted',
    marketTimeZone: 'Asia/Kolkata',
    source: {
        kind: 'user-supplied', name: 'Synthetic fixture', licenseName: 'Synthetic fixture terms',
        licenseStatus: 'reviewed', attributionText: 'Synthetic test data; not live market data.',
        retrievedAt: '2026-01-01T00:00:00.000Z', licenseReviewedAt: '2026-01-01T00:00:00.000Z',
        pointInTimeStatus: 'per-observation'
    },
    recordedAt: '2026-01-03T12:00:00.000Z',
    coverage: {
        startAt: '2025-12-31T00:00:00.000Z', endAt: '2026-01-02T23:59:59.000Z',
        status: 'complete',
        expectedBarEndAt: ['2026-01-01T10:00:00.000Z', '2026-01-02T10:00:00.000Z']
    }
};

describe('managed historical dataset backup and restore API', () => {
    it('creates managed backups and restores only to a new verified candidate', async () => {
        const root = await createRoot();
        const backupDirectory = join(root, '..', 'managed-backups');
        const workspace = { listDatasets: () => [], checkIntegrity: async () => ({ ok: true }), importCsv: async () => ({}), close: () => {} };
        const origin = await startServer(root, {
            backtestWorkspace: workspace,
            backtestBackupDirectory: backupDirectory,
            createBacktestBackup: async (destination) => {
                await mkdir(destination, { recursive: true });
                await writeFile(join(destination, 'manifest.json'), JSON.stringify({
                    format: 'PFO-BACKTEST-BACKUP', formatVersion: 1, createdAt: '2026-11-25T00:00:00.000Z',
                    datasetVersions: [{ dataset_id: 'fixture', version: 1 }], artifacts: [{ digest: 'a'.repeat(64) }]
                }));
                return { datasetVersions: 1, artifacts: 1, artifactBytes: 128, catalogSha256: 'b'.repeat(64) };
            },
            restoreBacktestBackup: async (backupId) => ({ backupId, verified: true, catalogPath: '/safe/catalog.sqlite', artifactDirectory: '/safe/artifacts' })
        });
        const created = await fetch(`${origin}/api/v1/backtesting/backup`, { method: 'POST' });
        expect(created.status).toBe(201);
        const backup = (await created.json()).backup;
        expect(backup.id).toMatch(/^backup-[0-9]{13}-/u);
        expect(backup).toMatchObject({ datasetVersions: 1, artifacts: 1, catalogSha256: 'b'.repeat(64) });
        const listed = await (await fetch(`${origin}/api/v1/backtesting/backups`)).json();
        expect(listed.backups).toHaveLength(1);
        const restored = await fetch(`${origin}/api/v1/backtesting/restore`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ backupId: backup.id })
        });
        expect(restored.status).toBe(201);
        expect(await restored.json()).toMatchObject({ restore: { backupId: backup.id, verified: true } });
        const arbitraryPath = await fetch(`${origin}/api/v1/backtesting/restore`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ backupId: '../catalog.sqlite' })
        });
        expect(arbitraryPath.status).toBe(400);
    });

    it('lists and restores a backup created through the real createBackup path', async () => {
        // Regression test: the server listing used to require
        // formatVersion === 1 while createBackup writes the current library
        // format (v3), so a backup created through the real path was never
        // listed and its restore always 404'd. This test creates the backup
        // through the real workspace — no hand-written manifest — and drives
        // the full create -> list -> restore path through the server.
        const root = await createRoot();
        const storageRoot = await mkdtemp(join(tmpdir(), 'pfo-backup-roundtrip-'));
        temporaryDirectories.push(storageRoot);
        const backupDirectory = join(storageRoot, 'managed-backups');
        const restoreRoot = join(storageRoot, 'restores');
        const workspace = BacktestDatasetWorkspace.open({
            env: {
                PFO_BACKTEST_CATALOG_PATH: join(storageRoot, 'catalog', 'catalog.sqlite'),
                PFO_BACKTEST_ARTIFACT_DIRECTORY: join(storageRoot, 'artifacts')
            },
            repositoryRoot: process.cwd()
        });
        let restoredWorkspace = null;
        try {
            await workspace.importCsv(Buffer.from(BACKUP_ROUNDTRIP_CSV, 'utf8'), BACKUP_ROUNDTRIP_METADATA);
            // Unsupported manifests must stay invisible: a future format
            // version and a non-integer version are never restore candidates.
            for (const [id, formatVersion] of [
                ['backup-1700000000000-00000000-0000-0000-0000-000000000000', 99],
                ['backup-1700000000001-00000000-0000-0000-0000-000000000001', '3']
            ]) {
                const directory = join(backupDirectory, id);
                await mkdir(directory, { recursive: true });
                await writeFile(join(directory, 'manifest.json'), JSON.stringify({
                    format: 'PFO-BACKTEST-BACKUP', formatVersion, createdAt: '2026-11-25T00:00:00.000Z',
                    datasetVersions: [{ dataset_id: 'fixture', version: 1 }], artifacts: [{ digest: 'a'.repeat(64) }]
                }));
            }
            const origin = await startServer(root, {
                backtestWorkspace: workspace,
                backtestBackupDirectory: backupDirectory,
                restoreBacktestBackup: async (backupId) => {
                    // Mirror the production staging path: restore into a
                    // fresh, previously unused candidate location and verify
                    // it before reporting success. Existing data is never
                    // overwritten.
                    const generation = randomUUID();
                    const catalogPath = join(restoreRoot, generation, 'catalog', 'catalog.sqlite');
                    const artifactDirectory = join(restoreRoot, generation, 'artifacts');
                    const candidate = await BacktestDatasetWorkspace.restoreBackup(join(backupDirectory, backupId), {
                        env: { PFO_BACKTEST_CATALOG_PATH: catalogPath, PFO_BACKTEST_ARTIFACT_DIRECTORY: artifactDirectory },
                        repositoryRoot: process.cwd()
                    });
                    try {
                        const integrity = await candidate.checkIntegrity();
                        if (!integrity.ok) throw new Error('Restored candidate failed its final integrity check.');
                    } finally { candidate.close(); }
                    return { backupId, catalogPath, artifactDirectory, verified: true };
                }
            });
            const created = await fetch(`${origin}/api/v1/backtesting/backup`, { method: 'POST' });
            expect(created.status).toBe(201);
            const backup = (await created.json()).backup;
            expect(backup.id).toMatch(/^backup-[0-9]{13}-/u);
            const manifest = JSON.parse(await readFile(join(backupDirectory, backup.id, 'manifest.json'), 'utf8'));
            expect(manifest.format).toBe('PFO-BACKTEST-BACKUP');
            expect(Number.isInteger(manifest.formatVersion)).toBe(true);
            expect(manifest.formatVersion).toBeGreaterThanOrEqual(1);
            const listed = await (await fetch(`${origin}/api/v1/backtesting/backups`)).json();
            expect(listed.backups).toHaveLength(1);
            expect(listed.backups[0]).toMatchObject({ id: backup.id });
            const restored = await fetch(`${origin}/api/v1/backtesting/restore`, {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ backupId: backup.id })
            });
            expect(restored.status).toBe(201);
            const restore = (await restored.json()).restore;
            expect(restore).toMatchObject({ backupId: backup.id, verified: true });
            restoredWorkspace = BacktestDatasetWorkspace.open({
                env: {
                    PFO_BACKTEST_CATALOG_PATH: restore.catalogPath,
                    PFO_BACKTEST_ARTIFACT_DIRECTORY: restore.artifactDirectory
                },
                repositoryRoot: process.cwd()
            });
            expect(restoredWorkspace.listDatasets()).toMatchObject([{ id: BACKUP_ROUNDTRIP_METADATA.id, version: 1 }]);
        } finally {
            restoredWorkspace?.close();
            workspace.close();
        }
    });

    it('rejects restore requests without a JSON Content-Type and never invokes restore', async () => {        const root = await createRoot();
        let restoreCalls = 0;
        const origin = await startServer(root, {
            backtestWorkspace: { listDatasets: () => [], checkIntegrity: async () => ({ ok: true }), importCsv: async () => ({}), close: () => {} },
            backtestBackupDirectory: join(root, '..', 'backups'),
            createBacktestBackup: async () => ({}),
            restoreBacktestBackup: async () => { restoreCalls += 1; return {}; }
        });
        const response = await fetch(`${origin}/api/v1/backtesting/restore`, {
            method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ backupId: 'backup-0000000000000-00000000-0000-0000-0000-000000000000' })
        });
        expect(response.status).toBe(415);
        expect(await response.json()).toMatchObject({ error: 'Content-Type must be application/json.' });
        expect(restoreCalls).toBe(0);
    });

    it('rejects cross-origin backup and restore requests', async () => {
        const root = await createRoot();
        const workspace = { listDatasets: () => [], checkIntegrity: async () => ({ ok: true }), importCsv: async () => ({}), close: () => {} };
        const origin = await startServer(root, {
            backtestWorkspace: workspace, backtestBackupDirectory: join(root, '..', 'backups'),
            createBacktestBackup: async () => ({}), restoreBacktestBackup: async () => ({})
        });
        const response = await fetch(`${origin}/api/v1/backtesting/backup`, { method: 'POST', headers: { Origin: 'https://attacker.example' } });
        expect(response.status).toBe(403);
    });
});

describe('generated dashboard runtime modules', () => {
    it('reports a missing generated runtime module as a 404 that names the regeneration step', async () => {
        const origin = await startServer(await createRoot());
        const response = await fetch(`${origin}/calculators-runtime/Cagr.js`);
        expect(response.status).toBe(404);
        expect(await response.text()).toContain('node scripts/dashboard/prepare-calculators.mjs');
    });

    it('serves native temp-root assets but refuses a junction into a same-prefix sibling', async () => {
        // Keep tmpdir() spelling here: on Windows it can contain a short
        // user-directory alias while the native file path uses the long name.
        const root = await createRoot();
        const sibling = join(dirname(root), 'public-other');
        await mkdir(sibling);
        await writeFile(join(sibling, 'app.js'), 'export const outside = true;', 'utf8');
        await symlink(sibling, join(root, 'linked'), 'junction');
        const origin = await startServer(root);
        const inside = await fetch(`${origin}/app.js`);
        expect(inside.status).toBe(200);
        expect(await inside.text()).toBe('export const localOnly = true;');
        const outside = await fetch(`${origin}/linked/app.js`);
        expect(outside.status).toBe(404);
        expect(await outside.text()).not.toContain('outside');
    });

    it('serves the dashboard through a symlinked root directory', async () => {
        const root = await createRoot();
        const linkedRoot = join(root, '..', 'linked-public');
        await symlink(root, linkedRoot, 'junction');
        const origin = await startServer(linkedRoot);
        expect((await fetch(`${origin}/`)).status).toBe(200);
        const app = await fetch(`${origin}/app.js`);
        expect(app.status).toBe(200);
        expect(await app.text()).toContain('localOnly');
    });

    it('expects every runtime module prepare-calculators generates', async () => {
        // Regression pin (Mission 10 review): FireSimulator,
        // ConsolidatedPerformance and TaxLotAnalysis were generated
        // but unlisted, so a missing ConsolidatedPerformance 404'd
        // silently and killed the app.js module graph. Cross-check
        // the preparation script so the lists cannot drift again.
        const { EXPECTED_RUNTIME_MODULES } = await import('./serve.mjs');
        const expected = new Set(Object.entries(EXPECTED_RUNTIME_MODULES)
            .flatMap(([directory, names]) => names.map((name) => `${directory}/${name}`)));
        for (const path of [
            'calculators-runtime/FireSimulator.js',
            'analytics-runtime/ConsolidatedPerformance.js',
            'analytics-runtime/TaxLotAnalysis.js',
        ]) expect(expected.has(path), path).toBe(true);
        const preparation = await readFile(new URL('./prepare-calculators.mjs', import.meta.url), 'utf8');
        const generated = new Set([...preparation.matchAll(/'([A-Za-z0-9_/-]+\.js)'/g)]
            .map((match) => match[1].split('/').at(-1)));
        const expectedBasenames = new Set([...expected].map((path) => path.split('/').at(-1)));
        expect([...generated].filter((name) => !expectedBasenames.has(name))).toEqual([]);
    });

    it('lists missing generated runtime modules and shrinks as they appear', async () => {
        const root = await createRoot();
        const missing = findMissingRuntimeModules(root);
        expect(missing).toContain('calculators-runtime/Cagr.js');
        expect(missing).toContain('calculators-runtime/FireSimulator.js');
        expect(missing).toContain('analytics-runtime/RiskAnalysis.js');
        expect(missing).toContain('analytics-runtime/DiversificationAnalysis.js');
        expect(missing).toContain('analytics-runtime/ConsolidatedPerformance.js');
        expect(missing).toContain('analytics-runtime/TaxLotAnalysis.js');
        expect(missing).toContain('reports-runtime/FireScenarioReport.js');
        expect(missing).toContain('models-runtime/index.js');
        expect(missing).toContain('core-runtime/index.js');
        await mkdir(join(root, 'calculators-runtime'), { recursive: true });
        await writeFile(join(root, 'calculators-runtime', 'Cagr.js'), 'export const prepared = true;', 'utf8');
        expect(findMissingRuntimeModules(root)).not.toContain('calculators-runtime/Cagr.js');
        expect(findMissingRuntimeModules(root)).toContain('analytics-runtime/RiskAnalysis.js');
    });

    it('warns on startup when generated runtime modules are missing', async () => {
        const root = await createRoot();
        const output = [];
        const server = await startDashboardServer({
            rootDirectory: root,
            port: 0,
            databasePath: join(root, '..', 'startup-warning.sqlite'),
            output: { write: (text) => { output.push(text); } }
        });
        servers.push(server);
        if (!server.listening) await once(server, 'listening');
        expect(output.join('')).toContain('generated runtime modules are missing');
        expect(output.join('')).toContain('calculators-runtime/Cagr.js');
    });
});

describe('dashboard simulation run API', () => {
    // Synthetic fixtures only; the workspace stub loads the same synthetic
    // dataset the direct runSimulation() comparison below uses, so the
    // displayed HTTP result can be checked against the library output.
    const workspace = {
        listDatasets: () => [{ id: 'dataset-1', version: 1 }],
        checkIntegrity: async () => ({ ok: true }),
        importCsv: async () => ({}),
        loadDataset: async (id, version) => {
            if (id === 'dataset-1' && version === 1) return syntheticDataset();
            throw new RangeError('Backtest dataset version was not found.');
        },
        close: () => {},
    };
    const postRun = (origin, body, headers = {}) => fetch(`${origin}/api/v1/backtesting/runs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: typeof body === 'string' ? body : JSON.stringify(body),
    });

    it('runs a synthetic simulation through the route and matches runSimulation() output', async () => {
        const origin = await startServer(await createRoot(), {
            backtestWorkspace: workspace,
            runBacktest: (input) => runSimulation(input),
        });
        const response = await postRun(origin, syntheticRunRequest());
        expect(response.status).toBe(201);
        const { run } = await response.json();
        expect(run.engineVersion).toBe('simulation-v2-next-bar-open');
        expect(run.executionTiming).toBe('next-bar-open');
        expect(run.strategy.id).toBe('explicit-orders');
        expect(run.metrics.finalPortfolioValueMinorUnits).toBe(990_000);
        expect(run.metrics.totalReturn).toBeCloseTo(-0.01, 10);
        expect(run.decisions).toHaveLength(4);
        expect(run.decisions[0].orders[0]).toMatchObject({
            status: 'filled', signalAt: DEC1, executionAt: '2026-01-02T00:00:00.000Z',
            executedPriceMinorUnits: 10000, referenceOpenMinorUnits: 10000,
        });
        expect(run.decisions[0].portfolioValueMinorUnits).toBe(1_000_000);
        expect(run.decisions[1].holdings).toEqual([{ instrumentId: 'instrument-1', quantity: 10 }]);
        expect(run.decisions[1].portfolioValueMinorUnits).toBe(1_010_000);
        expect(run.decisions[3].cashMinorUnits).toBe(990_000);
        expect(run.survivorshipBiasStatement.length).toBeGreaterThan(0);
        expect(run.limitations.join(' ')).toContain('Corporate actions');
        expect(run.corporateActionLimitation).toContain('Corporate actions are enforced from supplied evidence');
        expect(run.corporateActionLimitation).toContain('No policy adjusts a price');

        // The HTTP result must match a direct runSimulation() call with
        // the same explicit orders (scripted strategy), apart from the
        // strategy descriptor the route derives from the orders.
        const direct = runSimulation({
            configuration: {
                ...syntheticConfiguration(),
                strategy: {
                    id: 'strategy-1', version: '1.0.0',
                    implementationDigest: 'a'.repeat(64), parametersDigest: 'a'.repeat(64),
                    supportedIntervals: ['1d'],
                },
            },
            context: {
                datasets: [syntheticDataset()],
                universe: syntheticUniverse(),
                calendar: syntheticCalendar(),
            },
            decisionTimes: [DEC1, DEC2, DEC3, DEC4],
            strategy: {
                id: 'strategy-1', version: '1.0.0',
                implementationDigest: 'a'.repeat(64), parametersDigest: 'a'.repeat(64),
                evaluate: (view) => syntheticRunRequest().orders[view.decisionAt] ?? [],
            },
            executionAssumptions: ZERO_ASSUMPTIONS,
        });
        expect(run.metrics).toEqual(direct.metrics);
        expect(run.decisions).toEqual(direct.decisions);
        expect(run.limitations).toEqual(direct.limitations);
    });

    it('returns 503 when backtesting is disabled and when no runner is configured', async () => {
        const disabled = await startServer(await createRoot());
        expect((await postRun(disabled, syntheticRunRequest())).status).toBe(503);
        const noRunner = await startServer(await createRoot(), { backtestWorkspace: workspace });
        const response = await postRun(noRunner, syntheticRunRequest());
        expect(response.status).toBe(503);
        expect((await response.json()).error).toContain('not configured');
    });

    it('rejects cross-origin runs, non-JSON bodies, unknown datasets and invalid orders', async () => {
        const origin = await startServer(await createRoot(), {
            backtestWorkspace: workspace,
            runBacktest: (input) => runSimulation(input),
        });
        const crossOrigin = await postRun(origin, syntheticRunRequest(), { Origin: 'https://attacker.example' });
        expect(crossOrigin.status).toBe(403);

        const wrongType = await fetch(`${origin}/api/v1/backtesting/runs`, {
            method: 'POST', headers: { 'Content-Type': 'text/plain' },
            body: JSON.stringify(syntheticRunRequest()),
        });
        expect(wrongType.status).toBe(415);

        const unknown = syntheticRunRequest();
        unknown.datasetSelections = [{ id: 'dataset-missing', version: 1 }];
        unknown.configuration.datasetIds = ['dataset-missing'];
        const missing = await postRun(origin, unknown);
        expect(missing.status).toBe(404);
        expect((await missing.json()).error).toContain('was not found');

        const badOrder = syntheticRunRequest();
        badOrder.orders = { [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 0 }] };
        expect((await postRun(origin, badOrder)).status).toBe(400);

        const withPath = syntheticRunRequest();
        withPath.datasetPath = '/tmp/evil.csv';
        expect((await postRun(origin, withPath)).status).toBe(400);
    });

    it('rejects a run whose costs are missing, so zero is never assumed', async () => {
        const origin = await startServer(await createRoot(), {
            backtestWorkspace: workspace,
            runBacktest: (input) => runSimulation(input),
        });
        const request = syntheticRunRequest();
        delete request.executionAssumptions.fixedFeeMinorUnits;
        const response = await postRun(origin, request);
        expect(response.status).toBe(400);
        expect((await response.json()).error).toContain('must contain exactly these keys');
    });

    it('refuses a run on a restricted dataset at the HTTP boundary', async () => {
        // The dataset is the synthetic fixture with an explicit
        // `restricted` eligibility (the NSE bhavcopy position under
        // D-M6-MD-1) while its legacy license status stays
        // `reviewed`, so the refusal comes from the eligibility
        // gate itself: the run gate must refuse it before any
        // simulation happens, and the route must answer 400 naming
        // the eligibility state.
        const restricted = syntheticDataset();
        restricted.source = { ...restricted.source, eligibility: 'restricted' };
        const restrictedWorkspace = {
            ...workspace,
            loadDataset: async (id, version) => {
                if (id === 'dataset-1' && version === 1) return restricted;
                throw new RangeError('Backtest dataset version was not found.');
            },
        };
        const origin = await startServer(await createRoot(), {
            backtestWorkspace: restrictedWorkspace,
            runBacktest: (input) => runSimulation(input),
        });
        const response = await postRun(origin, syntheticRunRequest());
        expect(response.status).toBe(400);
        const body = await response.json();
        expect(body.error).toContain('not eligible for backtest execution');
        expect(body.error).toContain("'restricted'");
    });
});

describe('dashboard simulation run history API', () => {
    // Synthetic fixtures only; runs are stored in a throwaway run
    // catalog under a fresh temp directory, never in the real one.
    const workspace = {
        listDatasets: () => [{ id: 'dataset-1', version: 1 }],
        checkIntegrity: async () => ({ ok: true }),
        importCsv: async () => ({}),
        loadDataset: async (id, version) => {
            if (id === 'dataset-1' && version === 1) return syntheticDataset();
            throw new RangeError('Backtest dataset version was not found.');
        },
        close: () => {},
    };
    const postRun = (origin, body, headers = {}) => fetch(`${origin}/api/v1/backtesting/runs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: typeof body === 'string' ? body : JSON.stringify(body),
    });

    async function startHistoryServer() {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-run-history-test-'));
        temporaryDirectories.push(directory);
        const runWorkspace = BacktestRunWorkspace.open({
            env: {
                ...process.env,
                PFO_BACKTEST_RUN_CATALOG_PATH: join(directory, 'catalog', 'runs.sqlite'),
                PFO_BACKTEST_RUN_ARTIFACT_DIRECTORY: join(directory, 'run-artifacts'),
            },
        });
        const origin = await startServer(await createRoot(), {
            backtestWorkspace: workspace,
            runBacktest: (input) => runSimulation(input),
            runWorkspace,
        });
        return { origin, runWorkspace };
    }

    it('stores a completed run, lists it, loads it with verification, and compares two runs', async () => {
        const { origin } = await startHistoryServer();
        const first = await postRun(origin, syntheticRunRequest());
        expect(first.status).toBe(201);
        const firstBody = await first.json();
        expect(firstBody.runStored).toBe(true);
        expect(firstBody.runId).toMatch(/^[a-f0-9]{64}$/);
        expect(firstBody.run.metrics.finalPortfolioValueMinorUnits).toBe(990_000);

        // A second run with a different order script is a different
        // record: buy 10 at DEC1 and hold to the end (no sell). The
        // buy fills DEC2 open 100 and the holding is worth 10 x 120
        // at DEC4: cash 900,000 + 120,000 = 1,020,000 paise.
        const secondRequest = syntheticRunRequest();
        secondRequest.orders = { [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }] };
        secondRequest.configuration.id = 'run-2';
        const second = await postRun(origin, secondRequest);
        expect(second.status).toBe(201);
        const secondBody = await second.json();
        expect(secondBody.runStored).toBe(true);
        expect(secondBody.runId).not.toBe(firstBody.runId);
        expect(secondBody.run.metrics.finalPortfolioValueMinorUnits).toBe(1_020_000);

        const list = await fetch(`${origin}/api/v1/backtesting/runs`);
        expect(list.status).toBe(200);
        const { runs } = await list.json();
        expect(runs).toHaveLength(2);
        expect(runs.map((run) => run.id).sort()).toEqual([firstBody.runId, secondBody.runId].sort());
        expect(runs[0].configurationId).toMatch(/run-/);

        const loaded = await fetch(`${origin}/api/v1/backtesting/runs/${firstBody.runId}`);
        expect(loaded.status).toBe(200);
        const { record, verification } = await loaded.json();
        expect(record.id).toBe(firstBody.runId);
        expect(record.result.metrics.finalPortfolioValueMinorUnits).toBe(990_000);
        expect(verification.ok).toBe(true);

        const compared = await fetch(
            `${origin}/api/v1/backtesting/runs/compare?ids=${firstBody.runId},${secondBody.runId}`,
        );
        expect(compared.status).toBe(200);
        const { comparison } = await compared.json();
        // Comparison run ids are the runs' own runId (the
        // configuration id), not the stored content digest.
        expect(comparison.runIds).toEqual(['run-1', 'run-2']);
        const totalReturn = comparison.rows.find((row) => row.metric === 'totalReturn');
        expect(totalReturn.values).toEqual([-0.01, 0.02]);
        expect(totalReturn.deltasVsFirst[1]).toBeCloseTo(0.03, 10);

        const missing = await fetch(`${origin}/api/v1/backtesting/runs/${'0'.repeat(64)}`);
        expect(missing.status).toBe(404);
        const tooFew = await fetch(`${origin}/api/v1/backtesting/runs/compare?ids=${firstBody.runId}`);
        expect(tooFew.status).toBe(400);
        const duplicate = await fetch(
            `${origin}/api/v1/backtesting/runs/compare?ids=${firstBody.runId},${firstBody.runId}`,
        );
        expect(duplicate.status).toBe(400);
    });

    it('returns 503 for history routes when no run workspace is configured, and still returns the run unpersisted', async () => {
        const origin = await startServer(await createRoot(), {
            backtestWorkspace: workspace,
            runBacktest: (input) => runSimulation(input),
        });
        const response = await postRun(origin, syntheticRunRequest());
        expect(response.status).toBe(201);
        const body = await response.json();
        expect(body.runStored).toBe(false);
        expect(body.run.metrics.finalPortfolioValueMinorUnits).toBe(990_000);
        expect((await fetch(`${origin}/api/v1/backtesting/runs`)).status).toBe(503);
        expect((await fetch(`${origin}/api/v1/backtesting/runs/${'0'.repeat(64)}`)).status).toBe(503);
        expect((await fetch(`${origin}/api/v1/backtesting/runs/compare?ids=a,b`)).status).toBe(503);
    });
});

describe('dashboard paper portfolio API', () => {
    // Synthetic fixtures only; the workspace stub loads the same synthetic
    // dataset the direct PaperPortfolio comparison below uses, so the
    // displayed HTTP report can be checked against the library output.
    // Hand-calculated: buy 10 at DEC1 fills at the 2026-01-02 open
    // (INR 100) -> cash INR 9,000, holdings 10, valued at the
    // 2026-01-02 close (INR 110) -> portfolio INR 10,100, total return
    // +1%; sell 10 at DEC3 fills at the 2026-01-04 open (INR 90) ->
    // cash INR 9,900, holdings 0, total return -1%.
    const workspace = {
        listDatasets: () => [{ id: 'dataset-1', version: 1 }],
        checkIntegrity: async () => ({ ok: true }),
        importCsv: async () => ({}),
        loadDataset: async (id, version) => {
            if (id === 'dataset-1' && version === 1) return syntheticDataset();
            throw new RangeError('Backtest dataset version was not found.');
        },
        close: () => {},
    };
    const paperStore = () => createPaperPortfolioStore((configuration) =>
        Promise.resolve(createPaperPortfolio(configuration)));
    const createRequest = () => ({
        paperAccountId: 'paper-1',
        initialCapitalMinorUnits: 1_000_000,
        configuration: syntheticConfiguration(),
        universe: syntheticUniverse(),
        calendar: syntheticCalendar(),
        datasetSelections: [{ id: 'dataset-1', version: 1 }],
        decisionTimes: [DEC1, DEC2, DEC3, DEC4],
        executionAssumptions: { ...ZERO_ASSUMPTIONS },
        taxConfiguration: {
            buyBasisPoints: 0,
            sellBasisPoints: 0,
            description: 'Synthetic test tax configuration: explicit zero on buys and sells; no capital-gains tax modelled.',
        },
    });
    const postPaper = (origin, path, body, headers = {}) => fetch(`${origin}/api/v1/backtesting/paper-portfolios${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: typeof body === 'string' ? body : JSON.stringify(body),
    });

    it('runs a synthetic paper portfolio lifecycle through the route and matches the library report', async () => {
        const origin = await startServer(await createRoot(), {
            backtestWorkspace: workspace,
            runBacktest: (input) => runSimulation(input),
            paperPortfolioStore: paperStore(),
        });
        const created = await postPaper(origin, '', createRequest());
        expect(created.status).toBe(201);
        const createdReport = (await created.json()).paperPortfolio;
        expect(createdReport.paperAccountId).toBe('paper-1');
        expect(createdReport.cashMinorUnits).toBe(1_000_000);
        expect(createdReport.totalReturn).toBe(0);
        expect(createdReport.xirr).toBeNull();
        expect(createdReport.xirrUnavailableReason).toMatch(/no decision has been settled yet/i);
        expect(createdReport.limitations.join(' ')).toContain('isolated in-memory simulated account');

        const listed = await (await fetch(`${origin}/api/v1/backtesting/paper-portfolios`)).json();
        expect(listed.paperPortfolios).toEqual([{
            paperAccountId: 'paper-1',
            asOf: '2026-01-01T00:00:00.000Z',
            cashMinorUnits: 1_000_000,
            holdingsValueMinorUnits: 0,
            portfolioValueMinorUnits: 1_000_000,
            valuationBreakdown: expect.objectContaining({
                methodology: 'hybrid-cash-plus-holdings-latest-visible-close-or-latest-fill-price',
                totalValueMinorUnits: 1_000_000,
                cashMinorUnits: 1_000_000,
                holdingsValueMinorUnits: 0,
                isVerifiedMarketPrice: false,
            }),
            positionCount: 0,
            openOrderIds: [],
        }]);

        const placed = await postPaper(origin, '/paper-1/orders', {
            instrumentId: 'instrument-1', side: 'buy', quantity: 10, placedAt: DEC1,
        });
        expect(placed.status).toBe(201);
        expect((await placed.json()).order).toMatchObject({ id: 'paper-order-1', status: 'open' });

        const advanced = await postPaper(origin, '/paper-1/advance', { target: DEC2 });
        expect(advanced.status).toBe(200);
        const snapshot = (await advanced.json()).paperPortfolio;
        expect(snapshot.cashMinorUnits).toBe(900_000);
        expect(snapshot.portfolioValueMinorUnits).toBe(1_010_000);

        const report = (await (await fetch(`${origin}/api/v1/backtesting/paper-portfolios/paper-1`)).json()).paperPortfolio;
        expect(report.totalReturn).toBeCloseTo(0.01, 10);
        expect(report.realizedPnlMinorUnits).toBe(0);
        expect(report.unrealizedPnlMinorUnits).toBe(10_000);
        expect(report.xirr).not.toBeNull();
        expect(report.xirr).toBeGreaterThan(0);
        expect(report.xirrUnavailableReason).toBeNull();
        expect(report.maxDrawdown).toBe(0);
        expect(report.portfolioValueMinorUnits - report.initialCapitalMinorUnits).toBe(
            report.realizedPnlMinorUnits +
                report.unrealizedPnlMinorUnits -
                report.totalFeesMinorUnits -
                report.totalTaxesMinorUnits,
        );
        expect(report.fills).toHaveLength(1);
        expect(report.fills[0]).toMatchObject({ executionAt: '2026-01-02T00:00:00.000Z', filledQuantity: 10 });

        await postPaper(origin, '/paper-1/orders', {
            instrumentId: 'instrument-1', side: 'sell', quantity: 10, placedAt: DEC3,
        });
        const settled = await postPaper(origin, '/paper-1/advance', { target: DEC4 });
        expect(settled.status).toBe(200);
        const finalReport = (await (await fetch(`${origin}/api/v1/backtesting/paper-portfolios/paper-1`)).json()).paperPortfolio;
        expect(finalReport.cashMinorUnits).toBe(990_000);
        expect(finalReport.portfolioValueMinorUnits).toBe(990_000);
        expect(finalReport.totalReturn).toBeCloseTo(-0.01, 10);
        expect(finalReport.realizedPnlMinorUnits).toBe(-10_000);
        expect(finalReport.fills).toHaveLength(2);
        expect(finalReport.xirr).not.toBeNull();
        expect(finalReport.xirr).toBeLessThan(0);
    });

    it('returns 503 when backtesting is disabled, and rejects duplicates, unknown accounts, bad orders and cross-origin creates', async () => {
        const disabled = await startServer(await createRoot());
        expect((await postPaper(disabled, '', createRequest())).status).toBe(503);

        const origin = await startServer(await createRoot(), {
            backtestWorkspace: workspace,
            runBacktest: (input) => runSimulation(input),
            paperPortfolioStore: paperStore(),
        });
        expect((await postPaper(origin, '', createRequest())).status).toBe(201);
        const duplicate = await postPaper(origin, '', createRequest());
        expect(duplicate.status).toBe(409);
        expect((await duplicate.json()).error).toMatch(/already exists/);

        const missing = await fetch(`${origin}/api/v1/backtesting/paper-portfolios/paper-missing`);
        expect(missing.status).toBe(404);

        const badOrder = await postPaper(origin, '/paper-1/orders', {
            instrumentId: 'instrument-1', side: 'buy', quantity: 0, placedAt: DEC1,
        });
        expect(badOrder.status).toBe(400);

        const crossOrigin = await postPaper(origin, '', createRequest(), { Origin: 'https://attacker.example' });
        expect(crossOrigin.status).toBe(403);

        const wrongType = await fetch(`${origin}/api/v1/backtesting/paper-portfolios`, {
            method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(createRequest()),
        });
        expect(wrongType.status).toBe(415);

        const unknownDataset = createRequest();
        unknownDataset.paperAccountId = 'paper-2';
        unknownDataset.datasetSelections = [{ id: 'dataset-missing', version: 1 }];
        unknownDataset.configuration = syntheticConfiguration({ datasetIds: ['dataset-missing'] });
        const notFound = await postPaper(origin, '', unknownDataset);
        expect(notFound.status).toBe(404);
        expect((await notFound.json()).error).toContain('was not found');
    });

    it('consolidates paper accounts over HTTP and combines them with a real-ledger summary', async () => {
        const origin = await startServer(await createRoot(), {
            backtestWorkspace: workspace,
            runBacktest: (input) => runSimulation(input),
            paperPortfolioStore: paperStore(),
        });
        // An empty store has no family to report.
        const empty = await fetch(`${origin}/api/v1/backtesting/paper-portfolios/consolidated`);
        expect(empty.status).toBe(400);
        expect((await empty.json()).error).toMatch(/at least one account/);

        const first = createRequest();
        expect((await postPaper(origin, '', first)).status).toBe(201);
        const second = createRequest();
        second.paperAccountId = 'paper-2';
        expect((await postPaper(origin, '', second)).status).toBe(201);
        expect((await postPaper(origin, '/paper-1/orders', {
            instrumentId: 'instrument-1', side: 'buy', quantity: 10, placedAt: DEC1,
        })).status).toBe(201);
        expect((await postPaper(origin, '/paper-2/orders', {
            instrumentId: 'instrument-1', side: 'buy', quantity: 5, placedAt: DEC1,
        })).status).toBe(201);
        expect((await postPaper(origin, '/paper-1/advance', { target: DEC2 })).status).toBe(200);
        expect((await postPaper(origin, '/paper-2/advance', { target: DEC2 })).status).toBe(200);

        // Hand-calculated paper family: cash 1850000, holdings 165000, total 2015000.
        const consolidated = await fetch(`${origin}/api/v1/backtesting/paper-portfolios/consolidated`);
        expect(consolidated.status).toBe(200);
        const family = (await consolidated.json()).consolidatedHoldings;
        expect(family.currencies).toHaveLength(1);
        expect(family.currencies[0]).toMatchObject({
            currency: 'INR',
            accountCount: 2,
            cashMinorUnits: 1_850_000,
            holdingsValueMinorUnits: 165_000,
            totalValueMinorUnits: 2_015_000,
        });

        const html = await fetch(`${origin}/api/v1/backtesting/paper-portfolios/consolidated?format=html`);
        expect(html.status).toBe(200);
        expect(html.headers.get('content-type')).toContain('text/html');
        expect(html.headers.get('content-disposition')).toContain('pfo-consolidated-holdings-');
        const htmlText = await html.text();
        expect(htmlText).toContain('Consolidated family holdings');
        expect(htmlText).toContain('INR 20,150.00');
        expect(htmlText).not.toContain('<script');

        const csv = await fetch(`${origin}/api/v1/backtesting/paper-portfolios/consolidated?format=csv`);
        expect(csv.status).toBe(200);
        expect(csv.headers.get('content-type')).toContain('text/csv');
        const csvText = await csv.text();
        expect(csvText).toContain('"FamilySummary","INR"');
        expect(csvText).toContain(',2015000,');

        const badFormat = await fetch(`${origin}/api/v1/backtesting/paper-portfolios/consolidated?format=pdf`);
        expect(badFormat.status).toBe(400);

        // Combined family: paper-1 (cash 900000, holdings 110000) plus the
        // real summary below (major units: cost 960, value 1280, realised
        // 560, unrealised 320, dividends 25, interest 3, fees 10, taxes 5,
        // cash 10000) → cash 1900000, holdings 238000, total 2138000.
        const realSummary = {
            currency: 'INR',
            asOfDate: '2026-03-31T23:59:59.999Z',
            costBasis: 960,
            marketValue: 1280,
            realizedGain: 560,
            unrealizedGain: 320,
            dividendIncome: 25,
            interestIncome: 3,
            fees: 10,
            taxes: 5,
            cash: { status: 'available', balance: 10000, reason: null },
            performance: { status: 'available', xirr: 0.05, reason: null },
            topHoldings: [{
                instrumentName: 'Example equity',
                accountName: 'Brokerage',
                instrumentType: 'Equity',
                quantity: 8,
                marketValue: 1280,
                unrealizedGain: 320,
            }],
            unvaluedHoldings: [],
        };
        const combined = await postPaper(origin, '/consolidated', {
            paperAccountIds: ['paper-1'],
            realLedgerCurrencies: [realSummary],
        });
        expect(combined.status).toBe(200);
        const combinedFamily = (await combined.json()).consolidatedHoldings;
        expect(combinedFamily.currencies[0]).toMatchObject({
            currency: 'INR',
            accountCount: 2,
            cashMinorUnits: 1_900_000,
            holdingsValueMinorUnits: 238_000,
            totalValueMinorUnits: 2_138_000,
        });

        const combinedCsv = await postPaper(origin, '/consolidated', {
            paperAccountIds: ['paper-1'],
            realLedgerCurrencies: [realSummary],
            format: 'csv',
        });
        expect(combinedCsv.status).toBe(200);
        expect(combinedCsv.headers.get('content-type')).toContain('text/csv');
        expect(await combinedCsv.text()).toContain('"real-ledger:INR"');

        const unknownAccount = await postPaper(origin, '/consolidated', {
            paperAccountIds: ['paper-missing'],
            realLedgerCurrencies: [],
        });
        expect(unknownAccount.status).toBe(404);

        const badReal = await postPaper(origin, '/consolidated', {
            paperAccountIds: [],
            realLedgerCurrencies: [{ ...realSummary, costBasis: 960.005 }],
        });
        expect(badReal.status).toBe(400);
        expect((await badReal.json()).error).toMatch(/whole minor units/);

        const wrongType = await fetch(`${origin}/api/v1/backtesting/paper-portfolios/consolidated`, {
            method: 'POST', headers: { 'Content-Type': 'text/plain' },
            body: JSON.stringify({ paperAccountIds: [], realLedgerCurrencies: [] }),
        });
        expect(wrongType.status).toBe(415);
    });
});

describe('operator token gate for the local API', () => {
    const TOKEN = 'operator-token-that-is-long-enough-0123456789';

    it('throws fail-closed when the gate is enabled without a usable token', () => {
        expect(() => createDashboardServer(tmpdir(), { operatorAuth: { enabled: true } })).toThrow(/missing or shorter than 32/);
        expect(() => createDashboardServer(tmpdir(), { operatorAuth: { enabled: true, token: 'short' } })).toThrow(/shorter than 32/);
    });

    it('reports the gate state without a token and gates every API route with it', async () => {
        const root = await createRoot();
        const origin = await startServer(root, {
            databasePath: join(root, '..', 'operator-auth-workspace.sqlite'),
            operatorAuth: { enabled: true, token: TOKEN },
        });

        const status = await fetch(`${origin}/api/v1/auth/status`);
        expect(status.status).toBe(200);
        expect(await status.json()).toEqual({ operatorAuthEnabled: true });

        const noToken = await fetch(`${origin}/api/v1/database/status`);
        expect(noToken.status).toBe(401);
        expect((await noToken.json()).error).toBe('Operator authentication is required for this local API.');

        const wrongToken = await fetch(`${origin}/api/v1/database/status`, { headers: { Authorization: 'Bearer wrong-token-that-is-also-long-enough-0123' } });
        expect(wrongToken.status).toBe(401);
        expect((await wrongToken.json()).error).toBe('Operator authentication is required for this local API.');

        const malformed = await fetch(`${origin}/api/v1/workspace`, { headers: { Authorization: TOKEN } });
        expect(malformed.status).toBe(401);

        const authorized = await fetch(`${origin}/api/v1/database/status`, { headers: { Authorization: 'Bearer ' + TOKEN } });
        expect(authorized.status).toBe(200);
        expect(await authorized.json()).toMatchObject({ database: 'SQLite', configured: true });

        const missingWorkspace = await fetch(`${origin}/api/v1/workspace`, { headers: { Authorization: 'Bearer ' + TOKEN } });
        expect(missingWorkspace.status).toBe(404);

        const backtesting = await fetch(`${origin}/api/v1/backtesting/datasets`, { headers: { Authorization: 'Bearer ' + TOKEN } });
        expect(backtesting.status).toBe(503);
        const backtestingUnauthenticated = await fetch(`${origin}/api/v1/backtesting/datasets`);
        expect(backtestingUnauthenticated.status).toBe(401);
    });

    it('leaves static files ungated and the API open while the gate is disabled', async () => {
        const root = await createRoot();
        const origin = await startServer(root, { databasePath: join(root, '..', 'operator-auth-off.sqlite') });

        const status = await fetch(`${origin}/api/v1/auth/status`);
        expect(status.status).toBe(200);
        expect(await status.json()).toEqual({ operatorAuthEnabled: false });

        const page = await fetch(`${origin}/`);
        expect(page.status).toBe(200);

        const databaseStatus = await fetch(`${origin}/api/v1/database/status`);
        expect(databaseStatus.status).toBe(200);
    });

    it('leaves static files ungated even while the gate is enabled', async () => {
        const root = await createRoot();
        const origin = await startServer(root, { operatorAuth: { enabled: true, token: TOKEN } });
        const page = await fetch(`${origin}/`);
        expect(page.status).toBe(200);
        expect(await page.text()).toContain('Local PFO');
    });
});

describe('operator browser session (D-2)', () => {
    const TOKEN = 'operator-token-that-is-long-enough-0123456789';
    const WRONG_TOKEN = 'a-different-operator-token-that-is-long-0123456789';

    async function login(origin, token) {
        const response = await fetch(`${origin}/api/v1/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token }),
        });
        return { response, setCookie: response.headers.getSetCookie().join('; ') };
    }

    async function startGatedServer(options = {}) {
        const root = await createRoot();
        return startServer(root, {
            databasePath: join(root, '..', 'operator-session-workspace.sqlite'),
            operatorAuth: { enabled: true, token: TOKEN },
            ...options,
        });
    }

    // Provision an isolated real database and listener before exercising
    // the HTTP contract. Never let a request race a still-starting server.
    const sessionTest = it.extend({
        sessionOrigin: async ({ task }, use) => {
            const started = Date.now();
            const origin = await startGatedServer();
            task.meta.serverStartupMs = Date.now() - started;
            await use(origin);
        },
    });

    sessionTest('signs the browser in with the operator token and authorizes the API with the session cookie', async ({ sessionOrigin: origin }) => {

        const before = await fetch(`${origin}/api/v1/auth/session`);
        expect(before.status).toBe(200);
        expect(await before.json()).toEqual({ authenticated: false, expiresAt: null });

        const { response, setCookie } = await login(origin, TOKEN);
        expect(response.status).toBe(200);
        const loginBody = await response.json();
        expect(loginBody.authenticated).toBe(true);
        const expiresAt = Date.parse(loginBody.expiresAt);
        expect(expiresAt - Date.now()).toBeGreaterThan(29 * 60 * 1000);
        expect(expiresAt - Date.now()).toBeLessThanOrEqual(30 * 60 * 1000);
        // Issue on Path=/ plus clearing any tossed narrower-path
        // duplicates (cookie-tossing defence, audit fix B).
        expect(setCookie).toMatch(/^pfo-operator-session=[A-Za-z0-9_-]{43}; HttpOnly; Path=\/; SameSite=Strict; Max-Age=1800; pfo-operator-session=; HttpOnly; Path=\/api\/v1; SameSite=Strict; Max-Age=0; pfo-operator-session=; HttpOnly; Path=\/api\/v1\/auth; SameSite=Strict; Max-Age=0$/u);
        expect(setCookie).not.toContain('Secure');
        expect(setCookie).not.toContain(TOKEN);

        const cookie = setCookie.split(';')[0];
        const authorized = await fetch(`${origin}/api/v1/database/status`, { headers: { Cookie: cookie } });
        expect(authorized.status).toBe(200);
        expect(await authorized.json()).toMatchObject({ database: 'SQLite', configured: true });

        const session = await fetch(`${origin}/api/v1/auth/session`, { headers: { Cookie: cookie } });
        expect(session.status).toBe(200);
        expect(await session.json()).toEqual({ authenticated: true, expiresAt: loginBody.expiresAt });

        const forged = await fetch(`${origin}/api/v1/database/status`, { headers: { Cookie: 'pfo-operator-session=' + 'c'.repeat(43) } });
        expect(forged.status).toBe(401);
        expect((await forged.json()).error).toBe('Operator authentication is required for this local API.');
    });

    sessionTest('rejects a wrong, missing or malformed login with the same generic 401 and no cookie', async ({ sessionOrigin: origin }) => {
        const generic = 'Operator authentication is required for this local API.';

        const wrong = await login(origin, WRONG_TOKEN);
        expect(wrong.response.status).toBe(401);
        expect((await wrong.response.json()).error).toBe(generic);
        expect(wrong.setCookie).toBe('');

        for (const body of ['{}', '{"token":42}', '{"token":"' + TOKEN + '","extra":true}', '{"token":"short"}']) {
            const malformed = await fetch(`${origin}/api/v1/auth/login`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body,
            });
            expect(malformed.status, body).toBe(401);
            expect((await malformed.json()).error).toBe(generic);
            expect(malformed.headers.getSetCookie()).toEqual([]);
        }

        const notJson = await fetch(`${origin}/api/v1/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: 'this is not json',
        });
        expect(notJson.status).toBe(401);
        expect((await notJson.json()).error).toBe(generic);

        const wrongContentType = await fetch(`${origin}/api/v1/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain' },
            body: JSON.stringify({ token: TOKEN }),
        });
        expect(wrongContentType.status).toBe(401);

        const getLogin = await fetch(`${origin}/api/v1/auth/login`);
        expect(getLogin.status).toBe(405);

        const crossOrigin = await fetch(`${origin}/api/v1/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: 'https://attacker.example' },
            body: JSON.stringify({ token: TOKEN }),
        });
        expect(crossOrigin.status).toBe(403);
    });

    it('has no session endpoints while the gate is off', async () => {
        const root = await createRoot();
        const origin = await startServer(root, { databasePath: join(root, '..', 'operator-session-off.sqlite') });

        for (const [path, method] of [['/api/v1/auth/login', 'POST'], ['/api/v1/auth/logout', 'POST'], ['/api/v1/auth/session', 'GET']]) {
            const response = await fetch(`${origin}${path}`, {
                method,
                headers: { 'Content-Type': 'application/json' },
                body: method === 'POST' ? JSON.stringify({ token: TOKEN }) : undefined,
            });
            expect(response.status, path).toBe(404);
            expect((await response.json()).error).toBe('Unknown local auth endpoint.');
        }
    });

    sessionTest('logs out, revoking the session server-side and clearing the cookie', async ({ sessionOrigin: origin }) => {
        const { response, setCookie } = await login(origin, TOKEN);
        expect(response.status).toBe(200);
        const cookie = setCookie.split(';')[0];

        const before = await fetch(`${origin}/api/v1/database/status`, { headers: { Cookie: cookie } });
        expect(before.status).toBe(200);

        const logout = await fetch(`${origin}/api/v1/auth/logout`, { method: 'POST', headers: { Cookie: cookie } });
        expect(logout.status).toBe(200);
        expect(await logout.json()).toEqual({ authenticated: false });
        expect(logout.headers.getSetCookie()).toEqual([
            'pfo-operator-session=; HttpOnly; Path=/; SameSite=Strict; Max-Age=0',
            'pfo-operator-session=; HttpOnly; Path=/api/v1; SameSite=Strict; Max-Age=0',
            'pfo-operator-session=; HttpOnly; Path=/api/v1/auth; SameSite=Strict; Max-Age=0',
        ]);

        const after = await fetch(`${origin}/api/v1/database/status`, { headers: { Cookie: cookie } });
        expect(after.status).toBe(401);
        const session = await fetch(`${origin}/api/v1/auth/session`, { headers: { Cookie: cookie } });
        expect(await session.json()).toEqual({ authenticated: false, expiresAt: null });

        // Logout is idempotent: it succeeds even with no session.
        const again = await fetch(`${origin}/api/v1/auth/logout`, { method: 'POST' });
        expect(again.status).toBe(200);
        expect(await again.json()).toEqual({ authenticated: false });

        const getLogout = await fetch(`${origin}/api/v1/auth/logout`);
        expect(getLogout.status).toBe(405);
        const postSession = await fetch(`${origin}/api/v1/auth/session`, { method: 'POST' });
        expect(postSession.status).toBe(405);
    });

    it('rejects an expired session exactly like no session', async () => {
        // A 1s TTL with a 1.3s wait: generous enough that the login
        // round-trip on a slow machine cannot expire the session
        // before the fresh check, short enough to prove expiry.
        const origin = await startGatedServer({ operatorSessionTtlMs: 1000 });
        const { response, setCookie } = await login(origin, TOKEN);
        expect(response.status).toBe(200);
        const cookie = setCookie.split(';')[0];

        const fresh = await fetch(`${origin}/api/v1/database/status`, { headers: { Cookie: cookie } });
        expect(fresh.status).toBe(200);

        await setTimeout(1300);

        const expired = await fetch(`${origin}/api/v1/database/status`, { headers: { Cookie: cookie } });
        expect(expired.status).toBe(401);
        const session = await fetch(`${origin}/api/v1/auth/session`, { headers: { Cookie: cookie } });
        expect(await session.json()).toEqual({ authenticated: false, expiresAt: null });
    });
});

describe('health, readiness, request logging and audit (Mission 7)', () => {
    const TOKEN = 'operator-token-that-is-long-enough-0123456789';
    const WRONG_TOKEN = 'a-different-operator-token-that-is-long-0123456789';

    function captureLogger() {
        const lines = [];
        const logger = {
            info: (message, fields) => { lines.push({ level: 'info', message, fields }); },
            warn: (message, fields) => { lines.push({ level: 'warn', message, fields }); },
            error: (message, fields) => { lines.push({ level: 'error', message, fields }); },
        };
        return { lines, logger };
    }

    function captureAudit() {
        const events = [];
        const auditLogger = {
            record: (event, detail, requestId) => { events.push({ event, detail, requestId }); },
            fileReady: false,
        };
        return { events, auditLogger };
    }

    async function createRuntimeModules(root) {
        const { EXPECTED_RUNTIME_MODULES } = await import('./serve.mjs');
        for (const [directory, names] of Object.entries(EXPECTED_RUNTIME_MODULES)) {
            for (const name of names) {
                await mkdir(join(root, directory, dirname(name)), { recursive: true });
                await writeFile(join(root, directory, name), 'export const prepared = true;', 'utf8');
            }
        }
    }

    it('answers health without a database and echoes a safe correlation id', async () => {
        const root = await createRoot();
        const origin = await startServer(root);
        const response = await fetch(`${origin}/api/v1/health`, { headers: { 'X-Request-Id': 'probe-1' } });
        expect(response.status).toBe(200);
        expect(response.headers.get('x-request-id')).toBe('probe-1');
        // Wave K2 pin: the ungated probe is exactly { status: 'ok' }.
        // Uptime and request-metric aggregates moved behind the
        // operator gate on /api/v1/monitoring; they must not return
        // here. Probe responses are never cacheable.
        expect(response.headers.get('cache-control')).toBe('no-store');
        expect(response.headers.get('x-content-type-options')).toBe('nosniff');
        const body = await response.json();
        expect(body).toEqual({ status: 'ok' });

        const generated = await fetch(`${origin}/api/v1/health`);
        expect(generated.headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/u);

        const replaced = await fetch(`${origin}/api/v1/health`, { headers: { 'X-Request-Id': 'bad id!' } });
        expect(replaced.headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/u);
        expect(replaced.headers.get('x-request-id')).not.toBe('bad id!');
    });

    it('reports readiness 503 while runtime modules are missing and 200 once present', async () => {
        const root = await createRoot();
        const origin = await startServer(root, { databasePath: join(root, '..', 'readiness-workspace.sqlite') });
        const notReady = await fetch(`${origin}/api/v1/ready`);
        expect(notReady.status).toBe(503);
        expect(notReady.headers.get('cache-control')).toBe('no-store');
        expect(notReady.headers.get('x-content-type-options')).toBe('nosniff');
        // Wave K2 pin: the ungated probe is exactly { ready } — no
        // workspace existence, schema version, missing module paths,
        // backtesting state or component reasons, even on failure.
        const notReadyBody = await notReady.json();
        expect(notReadyBody).toEqual({ ready: false });
        for (const leaked of ['hasWorkspace', 'schemaVersion', 'Cagr.js', 'checks', 'reason']) {
            expect(JSON.stringify(notReadyBody)).not.toContain(leaked);
        }
        // The detail is relocated, not lost: the monitoring
        // aggregate (operator-gated when the gate is on) still
        // carries the full per-component readiness.
        const monitoring = await (await fetch(`${origin}/api/v1/monitoring`)).json();
        expect(monitoring.ready).toBe(false);
        expect(monitoring.checks.database.ok).toBe(true);
        expect(monitoring.checks.database.schemaVersion).toBe(16);
        expect(monitoring.checks.runtimeModules.ok).toBe(false);
        expect(monitoring.checks.runtimeModules.missing).toContain('calculators-runtime/Cagr.js');
        expect(monitoring.checks.backtesting).toEqual({ ok: true, enabled: false });
        expect(monitoring.uptimeMs).toBeGreaterThanOrEqual(0);
        expect(monitoring.metrics.requestsTotal).toBeGreaterThanOrEqual(0);

        await createRuntimeModules(root);
        const ready = await fetch(`${origin}/api/v1/ready`);
        expect(ready.status).toBe(200);
        expect(await ready.json()).toEqual({ ready: true });
    });

    it('leaves health and readiness ungated while the operator token gate is on', async () => {
        const root = await createRoot();
        const origin = await startServer(root, { operatorAuth: { enabled: true, token: TOKEN } });
        const health = await fetch(`${origin}/api/v1/health`);
        expect(health.status).toBe(200);
        expect(await health.json()).toEqual({ status: 'ok' });
        // Readiness is 503 here only because the test root has no
        // runtime modules; the point is it is not a 401, and the
        // body still reveals nothing beyond the verdict (Wave K2).
        const ready = await fetch(`${origin}/api/v1/ready`);
        expect(ready.status).toBe(503);
        expect(await ready.json()).toEqual({ ready: false });
        expect((await fetch(`${origin}/api/v1/database/status`)).status).toBe(401);
        // Detail requires the gate: monitoring is 401 unauthenticated
        // and carries uptime/metrics/checks only with the bearer.
        expect((await fetch(`${origin}/api/v1/monitoring`)).status).toBe(401);
        const monitoring = await fetch(`${origin}/api/v1/monitoring`, {
            headers: { Authorization: `Bearer ${TOKEN}` },
        });
        expect(monitoring.status).toBe(200);
        const monitoringBody = await monitoring.json();
        expect(monitoringBody.uptimeMs).toBeGreaterThanOrEqual(0);
        expect(monitoringBody.metrics.requestsTotal).toBeGreaterThanOrEqual(0);
        expect(monitoringBody.checks.runtimeModules.missing)
            .toContain('calculators-runtime/Cagr.js');
        // Authenticated probe callers get the same minimal shape:
        // one probe contract, detail only via monitoring.
        const authedHealth = await fetch(`${origin}/api/v1/health`, {
            headers: { Authorization: `Bearer ${TOKEN}` },
        });
        expect(await authedHealth.json()).toEqual({ status: 'ok' });
    });

    it('serves aggregated local monitoring with backup/drill status and alerts', async () => {
        const root = await createRoot();
        await createRuntimeModules(root);
        const backupStatusPath = join(root, '..', 'backup-verification-status.json');
        const drillStatusPath = join(root, '..', 'rollback-drill-status.json');
        const finishedAt = new Date().toISOString();
        await writeFile(backupStatusPath, JSON.stringify({
            format: 'PFO-BACKUP-VERIFICATION-STATUS', version: 1, finishedAt, ok: true,
            summary: { sqlite: { checked: 2, passed: 2 }, drills: { checked: 1, passed: 1 } },
            sqliteBackupCount: 2, newestSqliteBackupAgeHours: 3, stale: false, problems: [],
        }), 'utf8');
        await writeFile(drillStatusPath, JSON.stringify({
            format: 'PFO-ROLLBACK-DRILL-STATUS', version: 1, finishedAt, ok: true,
            steps: [{ name: 'rollback-payload-identical', ok: true }],
        }), 'utf8');
        const origin = await startServer(root, {
            databasePath: join(root, '..', 'monitoring-workspace.sqlite'),
            backupVerificationStatusFile: backupStatusPath,
            rollbackDrillStatusFile: drillStatusPath,
        });
        const response = await fetch(`${origin}/api/v1/monitoring`);
        expect(response.status).toBe(200);
        const body = await response.json();
        expect(body).toMatchObject({
            status: 'ok', ready: true, alerts: [],
            backupVerification: { state: 'ok', sqlitePassed: 2 },
            rollbackDrill: { state: 'ok', stepsPassed: 1 },
        });
        expect(body.metrics.requestsTotal).toBeGreaterThanOrEqual(0);
        expect(body.uptimeMs).toBeGreaterThanOrEqual(0);
        // No status-file paths or household data in the payload.
        expect(JSON.stringify(body)).not.toContain(backupStatusPath);
    });

    it('monitoring reports unknown (degraded) when no status files are configured', async () => {
        const root = await createRoot();
        const origin = await startServer(root, {
            backupVerificationStatusFile: join(root, '..', 'missing-backup-status.json'),
            rollbackDrillStatusFile: join(root, '..', 'missing-drill-status.json'),
        });
        const response = await fetch(`${origin}/api/v1/monitoring`);
        expect(response.status).toBe(200);
        const body = await response.json();
        expect(body.backupVerification.state).toBe('unknown');
        expect(body.rollbackDrill.state).toBe('unknown');
        expect(body.alerts.map((entry) => entry.id)).toEqual(expect.arrayContaining(
            ['backup-verification-unknown', 'rollback-drill-unknown']));
        expect((await fetch(`${origin}/api/v1/monitoring`, { method: 'POST' })).status).toBe(405);
    });

    it('logs each request as one structured line without bodies or headers', async () => {
        const root = await createRoot();
        const { lines, logger } = captureLogger();
        const origin = await startServer(root, { logger });
        const response = await fetch(`${origin}/`, { headers: { 'X-Request-Id': 'req-log-1' } });
        expect(response.status).toBe(200);
        const requestLines = lines.filter((line) => line.message === 'http.request');
        expect(requestLines).toHaveLength(1);
        expect(requestLines[0].fields).toEqual({
            requestId: 'req-log-1', method: 'GET', path: '/', status: 200, durationMs: expect.any(Number),
        });
        expect(JSON.stringify(lines)).not.toContain('Local PFO');
    });

    it('audits login success, login failure, logout and authorization failures without recording credentials', async () => {
        const root = await createRoot();
        const { events, auditLogger } = captureAudit();
        const origin = await startServer(root, {
            databasePath: join(root, '..', 'audit-workspace.sqlite'),
            operatorAuth: { enabled: true, token: TOKEN },
            auditLogger,
        });

        const failed = await fetch(`${origin}/api/v1/auth/login`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: WRONG_TOKEN }),
        });
        expect(failed.status).toBe(401);

        const succeeded = await fetch(`${origin}/api/v1/auth/login`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: TOKEN }),
        });
        expect(succeeded.status).toBe(200);
        const cookie = succeeded.headers.getSetCookie().join('; ').split(';')[0];

        const denied = await fetch(`${origin}/api/v1/database/status`);
        expect(denied.status).toBe(401);

        const allowed = await fetch(`${origin}/api/v1/database/status`, { headers: { Cookie: cookie } });
        expect(allowed.status).toBe(200);

        const logout = await fetch(`${origin}/api/v1/auth/logout`, { method: 'POST', headers: { Cookie: cookie } });
        expect(logout.status).toBe(200);

        expect(events.map((entry) => entry.event)).toEqual([
            'auth.login.failure', 'auth.login.success', 'auth.unauthorized', 'auth.logout',
        ]);
        for (const entry of events) {
            expect(typeof entry.requestId).toBe('string');
            expect(entry.requestId.length).toBeGreaterThan(0);
        }
        // No credential ever reaches the audit trail.
        expect(JSON.stringify(events)).not.toContain(TOKEN);
        expect(JSON.stringify(events)).not.toContain(WRONG_TOKEN);
    });

    it('audits workspace saves and backups with identifiers only', async () => {
        const root = await createRoot();
        const { events, auditLogger } = captureAudit();
        const origin = await startServer(root, {
            databasePath: join(root, '..', 'audit-save-workspace.sqlite'),
            auditLogger,
        });
        const payload = {
            schemaVersion: 16, currency: 'INR', exportedAt: '2026-10-28T00:00:00.000Z',
            records: [{ id: 'api-record-1', name: 'Savings', category: 'Cash', type: 'asset', value: 1000 }],
            goals: [], cashFlowEntries: [], budgets: [], historicalSnapshots: [], investmentAccounts: [], investmentInstruments: [], investmentTransactions: [], investmentValuations: [], investmentCashAccounts: [], investmentCashMovements: [], investmentCashTransfers: [], investmentCashStatements: [], investmentAllocationPolicies: [], investmentConcentrationPolicies: [], investmentExposureClassifications: [], investmentExposurePolicies: [], investmentDrawdownSnapshots: [], investmentDrawdownCalendars: [], investmentStatementEvidence: [], familyMembers: [], familyInstitutions: [], familyAccounts: [], familyManualHoldings: [], familyLiabilities: [], ledgerImportTemplates: [], ledgerPendingReviewQueue: [], ledgerReconciliationHistory: [], investmentCorporateActions: [], accountLinks: [], ledgerCorrectionProposals: [], ledgerReconciliationFindings: [], investmentLedgerImportOutcomes: []
        };
        const save = await fetch(`${origin}/api/v1/workspace`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ payload, expectedUpdatedAt: null }),
        });
        expect(save.status).toBe(200);

        const backup = await fetch(`${origin}/api/v1/database/backup`, { method: 'POST' });
        expect(backup.status).toBe(201);

        expect(events.map((entry) => entry.event)).toEqual(['workspace.save', 'workspace.backup']);
        expect(events[0].detail).toEqual({ updatedAt: expect.any(String), recordCount: 1 });
        expect(events[1].detail).toMatchObject({ schemaVersion: 16 });
        expect(typeof events[1].detail.filename).toBe('string');
        // The saved record's name and value never reach the audit trail.
        expect(JSON.stringify(events)).not.toContain('Savings');
        expect(JSON.stringify(events)).not.toContain('1000');
    });

    it('audits every ledger operation with identifiers only', async () => {
        // Regression: the ledger audit events are emitted by the ledger
        // routes, but no test previously proved they reach the audit sink —
        // a wiring regression (e.g. a dropped audit.record call) would have
        // been silent. This test drives the full ledger flow and asserts the
        // exact event sequence with identifiers only.
        const root = await createRoot();
        const { events, auditLogger } = captureAudit();
        const origin = await startServer(root, {
            databasePath: join(root, '..', 'audit-ledger.sqlite'),
            auditLogger,
        });
        const template = {
            templateId: 'template-1', name: 'Zerodha statement', providerId: 'zerodha', providerName: 'Zerodha',
            mapping: {
                accountId: 'account-1', dateColumn: 'Date', instrumentColumn: 'Symbol',
                externalReferenceColumn: 'Order ID', typeColumn: 'Type', typeValues: { BUY: 'Purchase', SELL: 'Sale' },
                amountColumn: 'Amount', currency: 'INR', dateFormat: 'dd-mmm-yyyy',
            },
            createdBy: 'operator',
        };
        const created = await fetch(`${origin}/api/v1/ledger/templates`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ template, expectedUpdatedAt: null }),
        });
        expect(created.status).toBe(200);
        const createdBody = await created.json();
        const updated = await fetch(`${origin}/api/v1/ledger/templates/template-1`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ changes: { name: 'Zerodha statement v2' }, expectedUpdatedAt: createdBody.updatedAt }),
        });
        expect(updated.status).toBe(200);
        const updatedBody = await updated.json();
        const payload = {
            schemaVersion: 16, currency: 'INR', exportedAt: '2026-10-28T00:00:00.000Z',
            records: [{ id: 'api-record-1', name: 'Savings', category: 'Cash', type: 'asset', value: 1000 }],
            goals: [], cashFlowEntries: [], budgets: [], historicalSnapshots: [],
            investmentAccounts: [{ id: 'account-1', name: 'Brokerage', institution: 'Example', type: 'Brokerage', currency: 'INR' }],
            investmentInstruments: [{ id: 'instrument-1', name: 'Example Fund', type: 'MutualFund', currency: 'INR' }],
            investmentTransactions: [], investmentValuations: [], investmentCashAccounts: [], investmentCashMovements: [], investmentCashTransfers: [], investmentCashStatements: [], investmentAllocationPolicies: [], investmentConcentrationPolicies: [], investmentExposureClassifications: [], investmentExposurePolicies: [], investmentDrawdownSnapshots: [], investmentDrawdownCalendars: [], investmentStatementEvidence: [], familyMembers: [], familyInstitutions: [], familyAccounts: [], familyManualHoldings: [], familyLiabilities: [],
            ledgerImportTemplates: (await (await fetch(`${origin}/api/v1/ledger/templates`)).json()).templates,
            ledgerPendingReviewQueue: [], ledgerReconciliationHistory: [], investmentCorporateActions: [], accountLinks: [], ledgerCorrectionProposals: [], ledgerReconciliationFindings: [], investmentLedgerImportOutcomes: [],
        };
        const seeded = await fetch(`${origin}/api/v1/workspace`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ payload, expectedUpdatedAt: updatedBody.updatedAt }),
        });
        expect(seeded.status).toBe(200);
        const seededVersion = (await seeded.json()).updatedAt;
        const item = {
            itemId: 'item-1', sourceRowIndex: 0, sourceName: 'statement.csv',
            candidate: {
                id: 'tx-1', accountId: 'account-1', instrumentId: 'instrument-1', type: 'Purchase',
                date: '2026-01-05T00:00:00.000Z', recordedAt: '2026-01-05T00:00:00.000Z',
                quantity: 2, unitPricePaise: 10000, cashAmountPaise: -20000, currency: 'INR',
            },
            createdBy: 'operator',
        };
        const createdItem = await fetch(`${origin}/api/v1/ledger/pending-review`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ item, expectedUpdatedAt: seededVersion }),
        });
        expect(createdItem.status).toBe(200);
        const createdItemBody = await createdItem.json();
        const approved = await fetch(`${origin}/api/v1/ledger/pending-review/item-1/approve`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ by: 'reviewer', expectedUpdatedAt: createdItemBody.updatedAt }),
        });
        expect(approved.status).toBe(200);
        const approvedBody = await approved.json();
        const committed = await fetch(`${origin}/api/v1/ledger/pending-review/commit`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ committedBy: 'operator', expectedUpdatedAt: approvedBody.updatedAt }),
        });
        expect(committed.status).toBe(200);
        const committedBody = await committed.json();
        const { createHash } = await import('node:crypto');
        const reportText = 'holdings-cash reconciliation as of 2026-01-31: 1 transaction, 0 findings';
        const entry = {
            entryId: 'entry-1', reportKind: 'holdings-cash', asOf: '2026-01-31T00:00:00.000Z',
            sourceName: 'statement.csv', status: 'reconciled', transactionCount: 1, findingCount: 0,
            mismatchCount: 0, unmatchedCount: 0, ambiguousCount: 0, reportText,
        };
        const appended = await fetch(`${origin}/api/v1/ledger/reconciliation-history`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ entry, expectedUpdatedAt: committedBody.updatedAt }),
        });
        expect(appended.status).toBe(200);
        expect((await appended.json()).entry.reportDigest).toBe(
            createHash('sha256').update(reportText, 'utf8').digest('hex'),
        );

        // Mission 9, C1: corporate-action evidence is audited with
        // identifiers only, like the other ledger operations.
        const appendedBody = await (await fetch(`${origin}/api/v1/ledger/reconciliation-history`)).json();
        const evidence = {
            id: 'evidence-split-1', eventId: 'event-split-1', instrumentId: 'instrument-1', type: 'split',
            effectiveAt: '2026-02-01T00:00:00.000Z', availableAt: '2026-01-15T00:00:00.000Z',
            sourceKind: 'exchange', sourceEvidenceId: 'nse-circular-2026-0115', factor: 2, createdBy: 'operator',
        };
        const createdEvidence = await fetch(`${origin}/api/v1/ledger/corporate-actions`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ record: evidence, expectedUpdatedAt: appendedBody.updatedAt }),
        });
        expect(createdEvidence.status).toBe(200);
        const createdEvidenceBody = await createdEvidence.json();
        const confirmedEvidence = await fetch(`${origin}/api/v1/ledger/corporate-actions/evidence-split-1/confirm`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ by: 'reviewer', expectedUpdatedAt: createdEvidenceBody.updatedAt }),
        });
        expect(confirmedEvidence.status).toBe(200);

        expect(events.map((entry) => entry.event)).toEqual([
            'ledger.template.create',
            'ledger.template.update',
            'workspace.save',
            'ledger.pending-review.create',
            'ledger.pending-review.transition',
            'ledger.pending-review.commit',
            'ledger.reconciliation-history.append',
            'ledger.corporate-action.create',
            'ledger.corporate-action.transition',
        ]);
        expect(events[0].detail).toEqual({ templateId: 'template-1', updatedAt: expect.any(String) });
        expect(events[1].detail).toEqual({ templateId: 'template-1', updatedAt: expect.any(String) });
        expect(events[3].detail).toEqual({ itemId: 'item-1', updatedAt: expect.any(String) });
        expect(events[4].detail).toEqual({ itemId: 'item-1', action: 'approve', status: 'approved', updatedAt: expect.any(String) });
        expect(events[5].detail).toEqual({ committedCount: 1, rejectedCount: 0, updatedAt: expect.any(String) });
        expect(events[6].detail).toEqual({ entryId: 'entry-1', updatedAt: expect.any(String) });
        expect(events[7].detail).toEqual({ recordId: 'evidence-split-1', eventId: 'event-split-1', updatedAt: expect.any(String) });
        expect(events[8].detail).toEqual({ recordId: 'evidence-split-1', action: 'confirm', status: 'valid', updatedAt: expect.any(String) });
        // No candidate payload, amount, or template mapping ever reaches the audit trail.
        expect(JSON.stringify(events)).not.toContain('tx-1');
        expect(JSON.stringify(events)).not.toContain('20000');
        expect(JSON.stringify(events)).not.toContain('Zerodha');
    });
});

describe('operator integration status API (Mission 8)', () => {
    it('defaults every integration to not-configured and never claims a live connection', async () => {
        const origin = await startServer(await createRoot());
        const response = await fetch(`${origin}/api/v1/integrations/status`);
        expect(response.status).toBe(200);
        const body = await response.json();
        expect(body.accounts.status).toBe('not-configured');
        expect(body.marketData.status).toBe('not-configured');
        expect(body.ai.status).toBe('not-configured');
        expect(JSON.stringify(body)).not.toContain('healthy');
    });

    it('serves an injected status verbatim', async () => {
        const origin = await startServer(await createRoot(), {
            integrationsStatus: {
                accounts: { status: 'healthy', detail: 'One connection is connected.' },
                marketData: { status: 'degraded', detail: 'One provider is rate-limited.' },
            },
        });
        const body = await (await fetch(`${origin}/api/v1/integrations/status`)).json();
        expect(body.accounts).toEqual({ status: 'healthy', detail: 'One connection is connected.' });
        expect(body.marketData).toEqual({ status: 'degraded', detail: 'One provider is rate-limited.' });
        expect(body.ai.status).toBe('not-configured');
    });

    it('calls an injected status function per request', async () => {
        let calls = 0;
        const origin = await startServer(await createRoot(), {
            integrationsStatus: () => {
                calls += 1;
                return { ai: { status: 'healthy', detail: `Checked ${calls} time(s).` } };
            },
        });
        const first = await (await fetch(`${origin}/api/v1/integrations/status`)).json();
        const second = await (await fetch(`${origin}/api/v1/integrations/status`)).json();
        expect(first.ai.detail).toBe('Checked 1 time(s).');
        expect(second.ai.detail).toBe('Checked 2 time(s).');
    });

    it('rejects non-GET methods and cross-origin requests, and sits behind the operator gate', async () => {
        const token = 'operator-token-that-is-long-enough-0123456789';
        const origin = await startServer(await createRoot(), { operatorAuth: { enabled: true, token } });
        const bearer = { Authorization: `Bearer ${token}` };
        expect((await fetch(`${origin}/api/v1/integrations/status`, { method: 'POST', headers: bearer })).status).toBe(405);
        expect((await fetch(`${origin}/api/v1/integrations/status`, { headers: { ...bearer, Origin: 'https://attacker.example' } })).status).toBe(403);
        // Wave H auth audit: which providers are configured is
        // operator detail, so the gate applies when enabled (unlike
        // the health/readiness probes).
        expect((await fetch(`${origin}/api/v1/integrations/status`)).status).toBe(401);
        expect((await fetch(`${origin}/api/v1/integrations/status`, { headers: bearer })).status).toBe(200);
    });

    it('fails closed at startup on an invalid injected status', async () => {
        const root = await createRoot();
        await expect(
            startServer(root, { integrationsStatus: { accounts: { status: 'live', detail: 'not a real status' } } }),
        ).rejects.toThrow(/one of/);
    });
});
