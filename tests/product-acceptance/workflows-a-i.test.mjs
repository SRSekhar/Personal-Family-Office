/**
 * Mission 7 product acceptance suite — workflows A–I at library/server level.
 *
 * Every scenario uses synthetic fixtures only (see fixtures.mjs). No live
 * market data, no real household records. Financial expectations are
 * hand-computed in this file from the fixture values.
 *
 * Browser E2E belongs to Agent 6 and is deliberately NOT duplicated here:
 * workflow I is exercised through the real HTTP server (loopback-only,
 * temp storage), not through a browser.
 */
import { Buffer } from 'node:buffer';
/* global fetch */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { computeDatasetContentDigest } from '../../packages/backtesting/dist/dataset-content-digest.js';

import { afterEach, describe, expect, it } from 'vitest';
import { Identifier } from '@pfo/core';
import {
    Currency,
    FamilyAccount,
    FamilyMember,
    InvestmentAccountType,
    InvestmentLedger,
    InvestmentTransaction,
    InvestmentTransactionType,
    Money,
    applyLedgerCorrectionProposal,
    approveLedgerCorrectionProposal,
    commitInvestmentLedgerImportPreview,
    previewStatementImport,
    proposeMissingStatementTransaction,
} from '@pfo/models';
import {
    analyzeFamilyWealth,
    analyzeInvestmentPerformance,
    compareToBenchmark,
} from '@pfo/analytics';
import {
    calculateFireReadiness,
    calculateRequiredFireContribution,
    calculateXirr,
} from '@pfo/calculators';
import {
    compareStatementToLedger,
    createFireScenarioReport,
    renderFireScenarioReportHtml,
    renderStatementLedgerComparisonCsv,
    renderStatementLedgerComparisonHtml,
} from '@pfo/reports';
import {
    BacktestDatasetWorkspace,
    FamilyOfficeStore,
    createInstrumentMaster,
    createPaperPortfolio,
    runDatasetQualityGate,
    runSimulation,
} from '@pfo/backtesting';
import { FileResearchRunRepository, runInvestmentResearch } from '@pfo/research';
import { createDashboardServer } from '../../scripts/dashboard/serve.mjs';
import { WorkspaceDatabase } from '../../scripts/dashboard/workspace-database.mjs';
import {
    syntheticCalendar,
    syntheticConfiguration,
    syntheticDataset,
    syntheticUniverse,
    DEC1,
    DEC2,
    DEC3,
    DEC4,
} from '../../scripts/dashboard/backtesting-run-fixture.mjs';
import {
    AS_OF,
    FAMILY_WEALTH_EXPECTED,
    OHLCV_CSV,
    RUN_CSV,
    STATEMENT_CSV,
    ohlcvMetadata,
    runOhlcvMetadata,
    workspacePayload,
} from './fixtures.mjs';

const DASHBOARD_ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../apps/dashboard');

const tempRoots = [];
const closables = [];

async function tempRoot(prefix) {
    const root = await mkdtemp(join(tmpdir(), prefix));
    tempRoots.push(root);
    return root;
}

afterEach(async () => {
    for (const close of closables.splice(0)) {
        try {
            await close();
        } catch {
            /* already closed */
        }
    }
    for (const root of tempRoots.splice(0)) {
        await rm(root, { recursive: true, force: true });
    }
});

function member(id, name) {
    return new FamilyMember(Identifier.create(id), name);
}

function account(id, name, memberId, ownershipBasis, type = InvestmentAccountType.Brokerage) {
    return new FamilyAccount(Identifier.create(id), name, {
        memberId,
        institutionId: 'inst-1',
        type,
        currency: Currency.INR,
        ownershipBasis,
        fractionalSharesAllowed: false,
    });
}

/** Hand-computed family-wealth input; expectations in fixtures.mjs. */
function familyWealthInput() {
    const holding = (overrides) => ({
        quantity: 10,
        costBasisMinorUnits: 1_000_000,
        valueMinorUnits: 1_000_000,
        unrealizedPnlMinorUnits: 0,
        realizedPnlMinorUnits: 0,
        dividendIncomeMinorUnits: 0,
        interestIncomeMinorUnits: 0,
        feesMinorUnits: 0,
        taxesMinorUnits: 0,
        ownershipBasis: 'actual',
        valuationBasis: 'verified',
        ...overrides,
    });
    return {
        currency: Currency.INR,
        asOf: AS_OF,
        members: [member('member-self', 'Self'), member('member-child', 'Child'), member('member-kiran', 'Kiran')],
        accounts: [
            account('acct-self', 'Self brokerage', 'member-self', 'actual'),
            account('acct-child', 'Child brokerage', 'member-child', 'actual'),
            account('acct-kiran', 'Kiran brokerage', 'member-kiran', 'beneficial'),
        ],
        holdings: [
            holding({
                accountId: 'acct-self',
                instrumentId: 'RELIANCE',
                instrumentName: 'Reliance Industries',
                assetClass: 'equity',
                sector: 'energy',
                costBasisMinorUnits: 1_000_000,
                valueMinorUnits: 1_200_000,
                unrealizedPnlMinorUnits: 200_000,
                dividendIncomeMinorUnits: 50_000,
            }),
            holding({
                accountId: 'acct-self',
                instrumentId: 'GOLD-EST',
                instrumentName: 'Gold (estimate)',
                assetClass: 'gold',
                costBasisMinorUnits: 4_000_000,
                valueMinorUnits: 5_000_000,
                unrealizedPnlMinorUnits: 1_000_000,
                valuationBasis: 'manual-estimate',
            }),
            holding({
                accountId: 'acct-child',
                instrumentId: 'INFY',
                instrumentName: 'Infosys',
                assetClass: 'equity',
                sector: 'technology',
                quantity: 5,
                costBasisMinorUnits: 500_000,
                valueMinorUnits: 600_000,
                unrealizedPnlMinorUnits: 100_000,
            }),
            holding({
                accountId: 'acct-kiran',
                instrumentId: 'HDFCBANK',
                instrumentName: 'HDFC Bank',
                assetClass: 'equity',
                sector: 'financials',
                costBasisMinorUnits: 400_000,
                valueMinorUnits: 500_000,
                unrealizedPnlMinorUnits: 100_000,
                ownershipBasis: 'beneficial',
            }),
        ],
        manualHoldings: [],
        cash: [
            { accountId: 'acct-self', cashMinorUnits: 1_200_000 },
            { accountId: 'acct-child', cashMinorUnits: 0 },
            { accountId: 'acct-kiran', cashMinorUnits: 0 },
        ],
    };
}

function statementTransaction(id, overrides = {}) {
    // Money amounts are rupees (major units); paise = amount x 100.
    return new InvestmentTransaction({
        id: Identifier.create(id),
        accountId: 'account-1',
        instrumentId: 'instrument-1',
        type: InvestmentTransactionType.Purchase,
        quantity: 10,
        unitPrice: new Money(1500.25, Currency.INR),
        cashAmount: new Money(-15002.5, Currency.INR),
        date: new Date('2026-01-05T00:00:00.000Z'),
        recordedAt: new Date('2026-01-05T00:00:00.000Z'),
        externalReference: 'ORD-1',
        ...overrides,
    });
}

async function listen(server) {
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    const baseUrl = `http://127.0.0.1:${address.port}`;
    closables.push(
        () =>
            new Promise((resolve) => {
                server.closeAllConnections?.();
                server.close(() => resolve());
            }),
    );
    return baseUrl;
}

async function fetchJson(baseUrl, path, options = {}) {
    const response = await fetch(`${baseUrl}${path}`, {
        headers: { Accept: 'application/json', ...(options.headers ?? {}) },
        ...options,
    });
    const text = await response.text();
    let body;
    try {
        body = JSON.parse(text);
    } catch {
        body = text;
    }
    return { status: response.status, body };
}

function familyOfficePaths(root) {
    return {
        catalogPath: join(root, 'catalog', 'family-office.sqlite'),
        artifactDirectory: join(root, 'artifacts'),
    };
}

/**
 * The run fixture's recorded digest predates the cycle-5 digest gate;
 * recompute the true digest from the bars, as the gate tests do, so the
 * passing legs really exercise a valid dataset.
 */
function validDataset() {
    const { contentDigest: _staleDigest, ...bare } = syntheticDataset();
    void _staleDigest;
    return { ...bare, contentDigest: computeDatasetContentDigest(bare) };
}

const paperStrategy = {
    id: 'strategy-1',
    version: '1.0.0',
    implementationDigest: 'a'.repeat(64),
    parametersDigest: 'a'.repeat(64),
    supportedIntervals: ['1d'],
};

function scriptedStrategy(script) {
    return {
        id: 'strategy-1',
        version: '1.0.0',
        implementationDigest: 'a'.repeat(64),
        parametersDigest: 'a'.repeat(64),
        evaluate: (view) => script[view.decisionAt] ?? [],
    };
}

describe('Mission 7 product acceptance — workflows A–I (synthetic fixtures only)', () => {
    describe('Workflow A — set up a family office', () => {
        it('family profile, members, accounts, holdings and cash survive close/reopen and backup/restore', async () => {
            const root = await tempRoot('pfo-m7-a-store-');
            const paths = familyOfficePaths(root);
            const store = new FamilyOfficeStore(paths);
            closables.push(() => {
                store.close();
                return Promise.resolve();
            });
            const self = store.createFamilyMember({ displayName: 'Self', relationship: 'self' });
            const child = store.createFamilyMember({ displayName: 'Child', relationship: 'child' });
            const bank = store.createInstitution({ name: 'Synthetic Bank', kind: 'bank' });
            const broker = store.createInstitution({ name: 'Synthetic Broker', kind: 'broker' });
            const savings = store.createAccount({
                institutionId: bank.id,
                ownerMemberId: self.id,
                kind: 'savings',
                displayName: 'Primary savings',
            });
            const demat = store.createAccount({
                institutionId: broker.id,
                ownerMemberId: self.id,
                kind: 'demat',
                displayName: 'Demat',
            });
            store.setOwnership(self.id, savings.id, 10000);
            store.setOwnership(child.id, demat.id, 5000);
            const instrument = store.createInstrument({
                symbol: 'SYN',
                name: 'Synthetic Instrument',
                kind: 'equity',
                lotSize: 1,
                tickSizePaise: 5,
            });
            store.upsertHolding(demat.id, instrument.id, 10, '2026-11-30T00:00:00.000Z');
            const cash = store.createCashAccount(savings.id, 100000, '2026-11-30T00:00:00.000Z');
            const moved = store.recordCashMovement({
                cashAccountId: cash.id,
                direction: 'in',
                amountPaise: 5000,
                kind: 'deposit',
                occurredAt: '2026-11-30T00:00:00.000Z',
                idempotencyKey: 'm7-a-deposit-1',
                source: 'manual',
            });
            expect(moved.balancePaise).toBe(105000);
            expect(store.getStatus().schemaVersion).toBe(3);
            expect(store.checkIntegrity().ok).toBe(true);

            const before = store.exportState();
            store.close();
            closables.pop();
            const reopened = new FamilyOfficeStore(paths);
            closables.push(() => {
                reopened.close();
                return Promise.resolve();
            });
            expect(reopened.exportState()).toEqual(before);
            expect(reopened.listFamilyMembers()).toHaveLength(2);
            expect(reopened.getHoldings(demat.id)).toHaveLength(1);
            expect(reopened.getHoldings(demat.id)[0]?.quantity).toBe(10);

            const backupPath = join(root, 'backup.json');
            const backup = reopened.createBackup(backupPath);
            expect(backup.schemaVersion).toBe(3);
            const restoreRoot = await tempRoot('pfo-m7-a-restore-');
            const restorePaths = familyOfficePaths(restoreRoot);
            const summary = FamilyOfficeStore.restoreBackup(backupPath, restorePaths);
            expect(summary.schemaVersion).toBe(3);
            const restored = new FamilyOfficeStore(restorePaths);
            closables.push(() => {
                restored.close();
                return Promise.resolve();
            });
            expect(restored.exportState()).toEqual(before);
        });

        it('the live server workspace survives a restart byte-identically', async () => {
            const root = await tempRoot('pfo-m7-a-server-');
            const databasePath = join(root, 'workspace.sqlite');
            const payload = workspacePayload();
            const start = async () => {
                const server = createDashboardServer(DASHBOARD_ROOT, { databasePath });
                return { server, baseUrl: await listen(server) };
            };
            const first = await start();
            const saved = await fetchJson(first.baseUrl, '/api/v1/workspace', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ payload, expectedUpdatedAt: null }),
            });
            expect(saved.status).toBe(200);
            const readBack = await fetchJson(first.baseUrl, '/api/v1/workspace');
            expect(readBack.status).toBe(200);
            expect(readBack.body.payload.records).toHaveLength(2);
            expect(readBack.body.payload.records[0]?.name).toBe('Savings');
            const updatedAt = readBack.body.updatedAt;
            await closables.pop()();

            const second = await start();
            const afterRestart = await fetchJson(second.baseUrl, '/api/v1/workspace');
            expect(afterRestart.status).toBe(200);
            expect(afterRestart.body.updatedAt).toBe(updatedAt);
            expect(afterRestart.body.payload).toEqual(readBack.body.payload);
            const status = await fetchJson(second.baseUrl, '/api/v1/database/status');
            expect(status.body).toMatchObject({ hasWorkspace: true, schemaVersion: 15 });
        });
    });

    describe('Workflow B — import and reconcile investments', () => {
        const sourceName = 'Synthetic broker statement';
        const parsedAt = new Date('2026-11-30T04:05:00.000Z');
        const recordedAt = new Date('2026-11-30T04:05:00.000Z');
        const importedAt = new Date('2026-11-30T04:10:00.000Z');
        const mapping = {
            accountId: 'account-1',
            currency: Currency.INR,
            dateColumn: 'TradeDate',
            dateFormat: 'dd-mmm-yyyy',
            instrumentColumn: 'Symbol',
            externalReferenceColumn: 'OrderId',
            sideColumn: 'Side',
            quantityColumn: 'Qty',
            unitPriceColumn: 'Price',
            amountColumn: 'Amount',
        };

        it('imports a statement, reconciles it, corrects the gap with audit history, and refuses a duplicate re-import', () => {
            // Import leg: 3 rows map with zero errors and commit.
            const preview = previewStatementImport(STATEMENT_CSV, mapping, { sourceName, parsedAt, recordedAt });
            expect(preview.mappingErrors).toEqual([]);
            const committed = commitInvestmentLedgerImportPreview(InvestmentLedger.empty(), preview.preview, {
                sourceName,
                importedAt,
            });
            expect(committed.ledger.size).toBe(3);
            expect(committed.rejected).toEqual([]);

            // Idempotency: the same preview against the committed ledger is refused as duplicates.
            const repeat = commitInvestmentLedgerImportPreview(committed.ledger, preview.preview, {
                sourceName,
                importedAt,
            });
            expect(repeat.ledger.size).toBe(3);
            expect(repeat.rejected.length).toBeGreaterThan(0);

            // Reconciliation leg: ORD-1 matched, ORD-2 missing, ORD-3 amount mismatch.
            // Ledger holds ORD-1 identical and ORD-3 at ₹4,900 against a ₹6,080 statement row.
            const windowStart = new Date('2026-01-01T00:00:00.000Z');
            const windowEnd = new Date('2026-02-28T23:59:59.999Z');
            const generatedAt = new Date('2026-03-01T09:00:00.000Z');
            const stmtOrd1 = statementTransaction('stmt-1');
            const stmtOrd2 = statementTransaction('stmt-2', {
                quantity: 5,
                unitPrice: new Money(1500, Currency.INR),
                cashAmount: new Money(-7500, Currency.INR),
                date: new Date('2026-01-06T00:00:00.000Z'),
                recordedAt: new Date('2026-01-06T00:00:00.000Z'),
                externalReference: 'ORD-2',
            });
            const stmtOrd3 = statementTransaction('stmt-3', {
                type: InvestmentTransactionType.Sale,
                quantity: 4,
                unitPrice: new Money(1520, Currency.INR),
                cashAmount: new Money(6080, Currency.INR),
                date: new Date('2026-01-07T00:00:00.000Z'),
                recordedAt: new Date('2026-01-07T00:00:00.000Z'),
                externalReference: 'ORD-3',
            });
            const ledgerOrd1 = statementTransaction('tx-1');
            const ledgerOrd3 = statementTransaction('tx-3', {
                type: InvestmentTransactionType.Sale,
                quantity: 4,
                unitPrice: new Money(1225, Currency.INR),
                cashAmount: new Money(4900, Currency.INR),
                date: new Date('2026-01-07T00:00:00.000Z'),
                recordedAt: new Date('2026-01-07T00:00:00.000Z'),
                externalReference: 'ORD-3',
            });
            const comparison = compareStatementToLedger({
                statementTransactions: [stmtOrd1, stmtOrd2, stmtOrd3],
                ledgerTransactions: [ledgerOrd1, ledgerOrd3],
                windowStart,
                windowEnd,
                generatedAt,
                sourceName,
            });
            expect(comparison.status).toBe('differences-found');
            expect(comparison.rows.map((row) => row.kind)).toEqual([
                'matched',
                'missing-from-ledger',
                'amount-mismatch',
            ]);
            const mismatch = comparison.rows[2];
            expect(mismatch?.differencePaise).toBe(608000 - 490000);
            expect(renderStatementLedgerComparisonHtml(comparison)).not.toContain('<script');
            expect(renderStatementLedgerComparisonCsv(comparison)).toContain('amount-mismatch');

            // Correction leg: propose the missing row, approve, apply through the import gate.
            const ledger = new InvestmentLedger([ledgerOrd1, ledgerOrd3]);
            const proposed = proposeMissingStatementTransaction({
                proposalId: 'prop-1',
                createdAt: new Date('2026-03-01T10:00:00.000Z'),
                createdBy: 'operator',
                statementTransaction: stmtOrd2,
                comparisonSourceName: sourceName,
                reason: 'Statement row ORD-2 is missing from the ledger.',
            });
            expect(proposed.status).toBe('proposed');
            const approved = approveLedgerCorrectionProposal(proposed, {
                by: 'reviewer',
                at: new Date('2026-03-01T11:00:00.000Z'),
            });
            const applied = applyLedgerCorrectionProposal(ledger, approved, {
                sourceName,
                importedAt: new Date('2026-03-01T12:00:00.000Z'),
                appliedBy: 'operator',
            });
            expect(applied.ledger.size).toBe(3);
            expect(applied.proposal.status).toBe('applied');
            expect(applied.proposal.history.length).toBeGreaterThanOrEqual(3);
            expect(applied.proposal.history[0]?.action).toBe('created');

            // Re-comparison after the fix: ORD-2 now matches; only the mismatch remains.
            const after = compareStatementToLedger({
                statementTransactions: [stmtOrd1, stmtOrd2, stmtOrd3],
                ledgerTransactions: [...applied.ledger.transactions],
                windowStart,
                windowEnd,
                generatedAt,
                sourceName,
            });
            expect(after.rows.map((row) => row.kind)).toEqual(['matched', 'matched', 'amount-mismatch']);
        });
    });

    describe('Workflow C — understand family wealth', () => {
        it('reports hand-computed verified/estimate net worth with an ownership split, never double-counting', () => {
            const result = analyzeFamilyWealth(familyWealthInput());
            const expected = FAMILY_WEALTH_EXPECTED;
            const byId = new Map(result.members.map((m) => [m.memberId, m]));
            expect(byId.get('member-self')?.netWorthVerified.value).toBe(expected.selfNetWorthVerified);
            expect(byId.get('member-child')?.netWorthVerified.value).toBe(expected.childNetWorthVerified);
            expect(result.family.netWorthVerified.value).toBe(expected.familyNetWorthVerified);
            expect(result.family.netWorthIncludingEstimates.value).toBe(expected.familyNetWorthIncludingEstimates);
            expect(result.family.ownershipSplit.actual.assetsVerifiedTotal.value).toBe(expected.actualAssetsVerified);
            expect(result.family.ownershipSplit.beneficial.assetsVerifiedTotal.value).toBe(
                expected.beneficialAssetsVerified,
            );
            expect(result.income.dividendsMinorUnits).toBe(expected.dividends);
            // Allocation: verified holdings 1,800,000 + verified cash 1,200,000.
            expect(result.allocationVerified?.totalValueMinorUnits).toBe(expected.verifiedAllocationTotal);
            const allocationWeights = (result.allocationVerified?.rows ?? []).reduce(
                (sum, row) => sum + row.weight,
                0,
            );
            expect(allocationWeights).toBeCloseTo(1, 10);
            const equityRow = result.allocationVerified?.rows.find((row) => row.assetClass === 'equity');
            expect(equityRow?.valueMinorUnits).toBe(2_300_000);
            // Concentration: RELIANCE 1,200,000 of 1,800,000 verified instrument value.
            expect(result.instrumentConcentration?.topInstruments[0]?.instrumentId).toBe(expected.largestInstrumentId);
            expect(result.instrumentConcentration?.topInstruments[0]?.share).toBeCloseTo(12 / 23, 10);
            // Performance: unrealised verified 400,000 + dividends 50,000 = net gain 450,000.
            expect(result.performance.netGainVerified.value).toBe(450_000);
            expect(result.performance.costBasisVerifiedMinorUnits).toBe(1_900_000);
        });

        it('fails closed on an unvalued holding instead of guessing a value', () => {
            const input = familyWealthInput();
            const unvalued = {
                ...input,
                holdings: [
                    ...input.holdings,
                    {
                        accountId: 'acct-self',
                        instrumentId: 'NOVALUE',
                        quantity: 1,
                        costBasisMinorUnits: 100,
                        valueMinorUnits: null,
                        unrealizedPnlMinorUnits: null,
                        realizedPnlMinorUnits: 0,
                        dividendIncomeMinorUnits: 0,
                        interestIncomeMinorUnits: 0,
                        feesMinorUnits: 0,
                        taxesMinorUnits: 0,
                        ownershipBasis: 'actual',
                        valuationBasis: 'verified',
                    },
                ],
            };
            const result = analyzeFamilyWealth(unvalued);
            const self = result.members.find((m) => m.memberId === 'member-self');
            expect(self?.netWorthVerified.value).toBeNull();
            expect(self?.netWorthVerified.unavailableReason).toBeTruthy();
            expect(result.family.netWorthVerified.value).toBeNull();
        });
    });

    describe('Workflow D — understand investment performance', () => {
        it('computes XIRR from a hand-computed cash-flow pair and compares against a benchmark', () => {
            // -1000 on 2025-01-01, +1100 exactly one year later: XIRR is exactly 10%.
            const xirr = calculateXirr([
                { amount: -1000, date: new Date('2025-01-01T00:00:00.000Z') },
                { amount: 1100, date: new Date('2026-01-01T00:00:00.000Z') },
            ]);
            expect(xirr).toBeCloseTo(0.1, 10);

            const performance = analyzeInvestmentPerformance({
                currency: Currency.INR,
                cashFlows: [
                    { amount: new Money(-1000, Currency.INR), date: new Date('2025-01-01T00:00:00.000Z') },
                    { amount: new Money(1100, Currency.INR), date: new Date('2026-01-01T00:00:00.000Z') },
                ],
            });
            expect(performance.netGain.amount).toBe(100);
            expect(performance.netReturnOnContributionsPercentage).toBe(10);
            expect(performance.annualizedMoneyWeightedReturn).toBeCloseTo(0.1, 10);

            // Portfolio +10%, +5% vs benchmark +8%, +4%: cumulative 15.5% vs 12.32%, alpha 3.18%.
            const comparison = compareToBenchmark({
                benchmarkName: 'Synthetic benchmark',
                periodsPerYear: 12,
                portfolioReturns: [
                    { date: '2026-01-31', returnRate: 0.1 },
                    { date: '2026-02-28', returnRate: 0.05 },
                ],
                benchmarkReturns: [
                    { date: '2026-01-31', returnRate: 0.08 },
                    { date: '2026-02-28', returnRate: 0.04 },
                ],
            });
            expect(comparison.portfolioCumulativeReturn).toBeCloseTo(0.155, 10);
            expect(comparison.benchmarkCumulativeReturn).toBeCloseTo(0.1232, 10);
            expect(comparison.alphaVsBenchmark).toBeCloseTo(0.0318, 10);
        });
    });

    describe('Workflow E — plan financial independence', () => {
        it('projects FIRE from hand-computed compound growth and solves the required contribution', () => {
            // Current 2,500,000 at 6% for 20y: 2,500,000 * 1.06^20 = 8,017,839 (rounded).
            // Contributions 600,000/yr end-of-year: 600,000 * ((1.06^20 - 1) / 0.06) = 22,071,355.
            // Spending 1,200,000 inflated at 5% for 20y: 3,183,957; target at 4% withdrawal: 79,598,929.
            const input = {
                currentPortfolio: 2_500_000,
                annualContribution: 600_000,
                yearsToRetirement: 20,
                expectedAnnualReturn: 0.06,
                annualInflationRate: 0.05,
                annualRetirementSpendingToday: 1_200_000,
                withdrawalRate: 0.04,
            };
            const result = calculateFireReadiness(input);
            const growthFactor = 1.06 ** 20;
            expect(result.projectedPortfolioAtRetirement).toBeCloseTo(
                2_500_000 * growthFactor + 600_000 * ((growthFactor - 1) / 0.06),
                0,
            );
            expect(result.targetCorpusAtRetirement).toBeCloseTo((1_200_000 * 1.05 ** 20) / 0.04, 0);
            expect(result.isOnTrack).toBe(false);
            expect(result.surplusOrShortfall).toBeLessThan(0);

            const required = calculateRequiredFireContribution({
                currentPortfolio: 2_500_000,
                yearsToRetirement: 20,
                expectedAnnualReturn: 0.06,
                annualInflationRate: 0.05,
                annualRetirementSpendingToday: 1_200_000,
                withdrawalRate: 0.04,
            });
            expect(required.readiness.isOnTrack).toBe(true);
            expect(required.requiredAnnualContribution).toBeCloseTo(
                ((1_200_000 * 1.05 ** 20) / 0.04 - 2_500_000 * growthFactor) / ((growthFactor - 1) / 0.06),
                0,
            );
            expect(required.requiredAnnualContribution).toBeGreaterThan(600_000);

            const report = createFireScenarioReport({
                currency: Currency.INR,
                generatedAt: new Date('2026-11-30T00:00:00.000Z'),
                scenarios: [
                    {
                        id: 'scenario-base',
                        name: 'Base case',
                        assumptions: {
                            currentPortfolio: 2_500_000,
                            annualContribution: 600_000,
                            yearsToRetirement: 20,
                            expectedAnnualReturn: 0.06,
                            annualInflationRate: 0.05,
                            annualRetirementSpendingToday: 1_200_000,
                            withdrawalRate: 0.04,
                            contributionTiming: 'end',
                        },
                        result,
                    },
                ],
            });
            const html = renderFireScenarioReportHtml(report);
            expect(html).not.toContain('<script');
            expect(html).toMatch(/not guaranteed|not a forecast/i);
        });
    });

    describe('Workflow F — research an investment', () => {
        it('runs evidence-grounded research with a labelled fixture provider and persists provenance', async () => {
            const root = await tempRoot('pfo-m7-f-research-');
            const repository = new FileResearchRunRepository(join(root, 'runs.json'));
            const evidence = {
                id: 'ev-1',
                sourceName: 'Synthetic exchange filing',
                sourceUrl: 'https://example.test/filing',
                sourceKind: 'filing',
                publishedAt: '2026-01-01T00:00:00Z',
                availableAt: '2026-01-01T00:00:00Z',
                retrievedAt: '2026-01-02T00:00:00Z',
                knownAtOrBefore: '2026-01-01T00:00:00Z',
                contentDigest: 'a'.repeat(64),
                excerpt: 'Revenue increased year over year.',
                pointInTimeGuaranteed: true,
            };
            const specialist = {
                domain: 'fundamentals',
                async analyze() {
                    return {
                        domain: 'fundamentals',
                        summary: 'One supplied filing was reviewed.',
                        claims: [
                            {
                                id: 'claim-1',
                                domain: 'fundamentals',
                                statement: 'The filing reports revenue growth.',
                                assessment: 'supports-positive-case',
                                confidence: 0.7,
                                evidenceIds: ['ev-1'],
                                limitations: ['Single-period evidence.'],
                            },
                        ],
                    };
                },
            };
            const model = {
                async challenge(input) {
                    return {
                        stance: input.stance,
                        summary: `${input.stance} challenge complete.`,
                        challengedClaimIds: [],
                        supportedClaimIds: ['claim-1'],
                        missingEvidence: [],
                        confidence: 0.6,
                    };
                },
            };
            const result = await runInvestmentResearch(
                {
                    idempotencyKey: 'm7-acceptance-run-1',
                    subject: { instrumentId: 'instrument-1', name: 'Synthetic Co' },
                    asOf: '2026-02-01T00:00:00Z',
                    recordedAt: '2026-02-02T00:00:00Z',
                    domains: ['fundamentals'],
                    evidence: [evidence],
                    model: {
                        providerId: 'fixture',
                        providerName: 'Synthetic fixture',
                        modelId: 'fixture-model',
                        modelVersion: '1',
                        adapterVersion: '1',
                    },
                    promptVersion: 'ipm-07-v1',
                    maxEvidenceAgeDays: 365,
                },
                { specialists: [specialist], model, repository, createId: () => 'run-1' },
            );
            expect(result.status).toBe('completed');
            expect(result.report?.evidenceRegister[0]?.id).toBe('ev-1');
            expect(result.report?.disclaimer).toContain('not a personalized investment recommendation');
            expect((await repository.get('run-1'))?.status).toBe('completed');

            // Idempotent re-run does not invoke the model again.
            let calls = 0;
            const never = {
                async challenge() {
                    calls += 1;
                    throw new Error('must not execute');
                },
            };
            const again = await runInvestmentResearch(
                {
                    idempotencyKey: 'm7-acceptance-run-1',
                    subject: { instrumentId: 'instrument-1', name: 'Synthetic Co' },
                    asOf: '2026-02-01T00:00:00Z',
                    recordedAt: '2026-02-02T00:00:00Z',
                    domains: ['fundamentals'],
                    evidence: [evidence],
                    model: {
                        providerId: 'fixture',
                        providerName: 'Synthetic fixture',
                        modelId: 'fixture-model',
                        modelVersion: '1',
                        adapterVersion: '1',
                    },
                    promptVersion: 'ipm-07-v1',
                    maxEvidenceAgeDays: 365,
                },
                { specialists: [specialist], model: never, repository },
            );
            expect(again.id).toBe('run-1');
            expect(calls).toBe(0);
        });
    });

    describe('Workflow G — run a paper portfolio and backtest', () => {
        it('refuses a restricted dataset at the quality gate and runs the reviewed synthetic dataset exactly', () => {
            const dataset = validDataset();
            const restricted = { ...dataset, source: { ...dataset.source, licenseStatus: 'restricted' } };
            const instrumentMaster = createInstrumentMaster([
                {
                    instrumentId: 'instrument-1',
                    name: 'Synthetic Instrument',
                    symbol: 'SYN',
                    exchange: 'NSE',
                    currency: Currency.INR,
                    lotSize: 1,
                    tickSizeMinorUnits: 5,
                    sourceEvidenceId: 'synthetic-master-evidence-1',
                    recordedAt: '2026-01-01T00:00:00.000Z',
                },
            ]);
            const gateInput = {
                asOf: '2026-01-05T00:00:00.000Z',
                configuration: syntheticConfiguration(),
                context: { datasets: [restricted], universe: syntheticUniverse(), calendar: syntheticCalendar() },
                instrumentMaster,
            };
            const refused = runDatasetQualityGate(gateInput);
            expect(refused.passed).toBe(false);
            expect(refused.findings.some((f) => /license status is 'restricted'/.test(f.message))).toBe(true);

            const allowed = runDatasetQualityGate({
                ...gateInput,
                context: { datasets: [dataset], universe: syntheticUniverse(), calendar: syntheticCalendar() },
            });
            expect(allowed.passed).toBe(true);

            // EXEC-001 shape: buy 10 at DEC1 (fills DEC2 open 100), sell 10 at DEC3
            // (fills DEC4 open 90). Final 990,000 paise, total return -0.01.
            const result = runSimulation({
                configuration: syntheticConfiguration({ strategy: paperStrategy }),
                context: { datasets: [dataset], universe: syntheticUniverse(), calendar: syntheticCalendar() },
                decisionTimes: [DEC1, DEC2, DEC3, DEC4],
                strategy: scriptedStrategy({
                    [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }],
                    [DEC3]: [{ instrumentId: 'instrument-1', side: 'sell', quantity: 10 }],
                }),
                executionAssumptions: {
                    fixedFeeMinorUnits: 0,
                    proportionalCommissionBasisPoints: 0,
                    slippageBasisPoints: 0,
                    partialFillPolicy: 'partial-fill',
                },
            });
            expect(result.metrics.finalPortfolioValueMinorUnits).toBe(990_000);
            expect(result.metrics.totalReturn).toBeCloseTo(-0.01, 10);
            expect(result.engineVersion).toBe('simulation-v2-next-bar-open');
        });

        it('paper portfolio buys, advances and sells with exact cash accounting', () => {
            const portfolio = createPaperPortfolio({
                paperAccountId: 'paper-acceptance-1',
                initialCapitalMinorUnits: 1_000_000,
                runConfiguration: syntheticConfiguration({ strategy: paperStrategy }),
                context: {
                    datasets: [validDataset()],
                    universe: syntheticUniverse(),
                    calendar: syntheticCalendar(),
                },
                decisionTimes: [DEC1, DEC2, DEC3, DEC4],
                executionAssumptions: {
                    fixedFeeMinorUnits: 0,
                    proportionalCommissionBasisPoints: 0,
                    slippageBasisPoints: 0,
                    partialFillPolicy: 'partial-fill',
                },
                taxConfiguration: {
                    buyBasisPoints: 0,
                    sellBasisPoints: 0,
                    description: 'Synthetic test tax configuration: explicit zero on buys and sells.',
                },
            });
            const created = portfolio.getSnapshot();
            expect(created.cashMinorUnits).toBe(1_000_000);
            const order = portfolio.placeOrder({
                instrumentId: 'instrument-1',
                side: 'buy',
                quantity: 10,
                placedAt: DEC1,
            });
            expect(order.status).toBe('open');
            const afterBuy = portfolio.advanceTo(DEC2);
            expect(afterBuy.cashMinorUnits).toBe(900_000);
            expect(afterBuy.portfolioValueMinorUnits).toBe(1_010_000);
            portfolio.placeOrder({ instrumentId: 'instrument-1', side: 'sell', quantity: 10, placedAt: DEC3 });
            const afterSell = portfolio.advanceTo(DEC4);
            expect(afterSell.cashMinorUnits).toBe(990_000);
            expect(afterSell.portfolioValueMinorUnits).toBe(990_000);
            expect(portfolio.getReport().totalReturn).toBeCloseTo(-0.01, 10);
        });
    });

    describe('Workflow H — backup and disaster recovery', () => {
        it('backtest bundle v3 creates, lists and restores with identical datasets', async () => {
            const root = await tempRoot('pfo-m7-h-backtest-');
            const workspace = BacktestDatasetWorkspace.open({
                env: {
                    PFO_BACKTEST_CATALOG_PATH: join(root, 'catalog', 'catalog.sqlite'),
                    PFO_BACKTEST_ARTIFACT_DIRECTORY: join(root, 'artifacts'),
                },
                repositoryRoot: process.cwd(),
            });
            closables.push(() => {
                workspace.close();
                return Promise.resolve();
            });
            const imported = await workspace.importCsv(Buffer.from(OHLCV_CSV, 'utf8'), ohlcvMetadata());
            expect(imported.observationCount).toBe(2);
            expect((await workspace.checkIntegrity()).ok).toBe(true);
            const backupDirectory = join(root, 'backup-bundle');
            const backup = await workspace.createBackup(backupDirectory);
            expect(backup.datasetVersions).toBe(1);

            const restoreRoot = await tempRoot('pfo-m7-h-restored-');
            const restored = await BacktestDatasetWorkspace.restoreBackup(backupDirectory, {
                env: {
                    PFO_BACKTEST_CATALOG_PATH: join(restoreRoot, 'catalog', 'catalog.sqlite'),
                    PFO_BACKTEST_ARTIFACT_DIRECTORY: join(restoreRoot, 'artifacts'),
                },
                repositoryRoot: process.cwd(),
            });
            closables.push(() => {
                restored.close();
                return Promise.resolve();
            });
            expect(restored.listDatasets()).toEqual([imported]);
            const loaded = await restored.loadDataset('acceptance-fixture', 1);
            expect(loaded.bars).toHaveLength(2);
            expect(loaded.bars[0]?.close).toBe(105);
            expect((await restored.checkIntegrity()).ok).toBe(true);
        });

        it('workspace database online backup passes integrity', async () => {
            const root = await tempRoot('pfo-m7-h-workspace-');
            const database = new WorkspaceDatabase(join(root, 'workspace.sqlite'));
            closables.push(() => {
                database.close();
                return Promise.resolve();
            });
            database.saveWorkspace(workspacePayload());
            const backup = await database.createOnlineBackup();
            expect(backup.schemaVersion).toBe(15);
            expect(backup.bytes).toBeGreaterThan(0);
            expect(database.checkIntegrity().ok).toBe(true);
        });
    });

    describe('Workflow I — browser-free product journey over the real HTTP server', () => {
        it('workspace, import, run, paper portfolio, backup, list and restore chain end to end', async () => {
            const root = await tempRoot('pfo-m7-i-server-');
            const databasePath = join(root, 'workspace.sqlite');
            const backtestRoot = join(root, 'backtest');
            const backtestWorkspace = BacktestDatasetWorkspace.open({
                env: {
                    PFO_BACKTEST_CATALOG_PATH: join(backtestRoot, 'catalog', 'catalog.sqlite'),
                    PFO_BACKTEST_ARTIFACT_DIRECTORY: join(backtestRoot, 'artifacts'),
                },
                repositoryRoot: process.cwd(),
            });
            // The server closes the backtest workspace on close; do not close it twice here.
            const backupDirectory = join(root, 'backups');
            const restoreBacktestBackup = async (backupId) => {
                const generationId = randomUUID();
                const catalogPath = join(root, 'restores', generationId, 'catalog.sqlite');
                const artifactDirectory = join(root, 'artifact-restores', generationId);
                const restored = await BacktestDatasetWorkspace.restoreBackup(join(backupDirectory, backupId), {
                    env: {
                        PFO_BACKTEST_CATALOG_PATH: catalogPath,
                        PFO_BACKTEST_ARTIFACT_DIRECTORY: artifactDirectory,
                    },
                    repositoryRoot: process.cwd(),
                });
                try {
                    const integrity = await restored.checkIntegrity();
                    if (!integrity.ok) throw new Error('Restored candidate failed its final integrity check.');
                } finally {
                    restored.close();
                }
                return { backupId, catalogPath, artifactDirectory, verified: true, powershell: '', bash: '' };
            };
            const server = createDashboardServer(DASHBOARD_ROOT, {
                databasePath,
                backtestWorkspace,
                backtestBackupDirectory: backupDirectory,
                createBacktestBackup: (destination) => backtestWorkspace.createBackup(destination),
                restoreBacktestBackup,
                runBacktest: (input) => runSimulation(input),
            });
            const baseUrl = await listen(server);

            // Workspace leg.
            const saved = await fetchJson(baseUrl, '/api/v1/workspace', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ payload: workspacePayload(), expectedUpdatedAt: null }),
            });
            expect(saved.status).toBe(200);
            const workspace = await fetchJson(baseUrl, '/api/v1/workspace');
            expect(workspace.body.payload.records).toHaveLength(2);

            // Import leg: synthetic OHLCV via the real import route.
            const imported = await fetchJson(baseUrl, '/api/v1/backtesting/import', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    csvBase64: Buffer.from(RUN_CSV, 'utf8').toString('base64'),
                    metadata: runOhlcvMetadata(),
                }),
            });
            expect(imported.status).toBe(201);
            expect(imported.body.dataset.id).toBe('dataset-1');
            expect(imported.body.dataset.observationCount).toBe(4);
            const datasets = await fetchJson(baseUrl, '/api/v1/backtesting/datasets');
            expect(datasets.body.datasets).toHaveLength(1);

            // Run leg: the reviewed synthetic dataset through the real run route.
            const run = await fetchJson(baseUrl, '/api/v1/backtesting/runs', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    configuration: syntheticConfiguration(),
                    universe: syntheticUniverse(),
                    calendar: syntheticCalendar(),
                    datasetSelections: [{ id: 'dataset-1', version: 1 }],
                    decisionTimes: [DEC1, DEC2, DEC3, DEC4],
                    orders: {
                        [DEC1]: [{ instrumentId: 'instrument-1', side: 'buy', quantity: 10 }],
                        [DEC3]: [{ instrumentId: 'instrument-1', side: 'sell', quantity: 10 }],
                    },
                    executionAssumptions: {
                        fixedFeeMinorUnits: 0,
                        proportionalCommissionBasisPoints: 0,
                        slippageBasisPoints: 0,
                        partialFillPolicy: 'partial-fill',
                    },
                }),
            });
            expect(run.status).toBe(201);
            expect(run.body.run.metrics.finalPortfolioValueMinorUnits).toBe(990_000);

            // Paper leg: create, order, advance — the server's own request
            // shape (paper-portfolio.test.mjs syntheticCreateRequest):
            // `configuration` WITHOUT strategy (the server derives the
            // strategy descriptor) and `datasetSelections`, not `context`.
            const paper = await fetchJson(baseUrl, '/api/v1/backtesting/paper-portfolios', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    paperAccountId: 'paper-acceptance-1',
                    initialCapitalMinorUnits: 1_000_000,
                    configuration: syntheticConfiguration(),
                    universe: syntheticUniverse(),
                    calendar: syntheticCalendar(),
                    datasetSelections: [{ id: 'dataset-1', version: 1 }],
                    decisionTimes: [DEC1, DEC2, DEC3, DEC4],
                    executionAssumptions: {
                        fixedFeeMinorUnits: 0,
                        proportionalCommissionBasisPoints: 0,
                        slippageBasisPoints: 0,
                        partialFillPolicy: 'partial-fill',
                    },
                    taxConfiguration: {
                        buyBasisPoints: 0,
                        sellBasisPoints: 0,
                        description: 'Synthetic test tax configuration: explicit zero on buys and sells.',
                    },
                }),
            });
            expect(paper.status).toBe(201);
            const paperId = paper.body.paperPortfolio.paperAccountId;
            const placed = await fetchJson(baseUrl, `/api/v1/backtesting/paper-portfolios/${paperId}/orders`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    instrumentId: 'instrument-1',
                    side: 'buy',
                    quantity: 10,
                    placedAt: DEC1,
                }),
            });
            expect(placed.status).toBe(201);
            expect(placed.body.order.status).toBe('open');
            const advanced = await fetchJson(baseUrl, `/api/v1/backtesting/paper-portfolios/${paperId}/advance`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ target: DEC2 }),
            });
            expect(advanced.status).toBe(200);
            expect(advanced.body.paperPortfolio.cashMinorUnits).toBe(900_000);
            expect(advanced.body.paperPortfolio.portfolioValueMinorUnits).toBe(1_010_000);

            // Backup leg: create, list (the #504 path), restore.
            const backup = await fetchJson(baseUrl, '/api/v1/backtesting/backup', { method: 'POST' });
            expect(backup.status).toBe(201);
            const listed = await fetchJson(baseUrl, '/api/v1/backtesting/backups');
            expect(listed.body.backups).toHaveLength(1);
            expect(listed.body.backups[0]?.id).toBe(backup.body.backup.id);
            const restored = await fetchJson(baseUrl, '/api/v1/backtesting/restore', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ backupId: backup.body.backup.id }),
            });
            expect(restored.status).toBe(201);
            expect(restored.body.restore.verified).toBe(true);
            expect(paperId).toBe('paper-acceptance-1');
        });
    });
});
