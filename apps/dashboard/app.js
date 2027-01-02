import { BACKUP_EXCLUDED_COLLECTIONS, assessBackupProvenance, compareBackupWithCurrent, summarizeValidatedBackup, validateBackupPayload } from './backup.js';
import { parseAccountConnectionCollection, parseAccountSyncHistory, serializeAccountConnectionCollection, serializeAccountSyncHistory } from './account-connections.js';
import { CONSOLIDATED_FAMILY_WEALTH_STORAGE_NAMESPACE, readConsolidatedFamilyWealthRecords, serializeConsolidatedFamilyWealthRecords } from './family-shared-ownership.js';
import { AI_RESEARCH_RECORDS_STORAGE_NAMESPACE, parseAiResearchRecords, serializeAiResearchRecords } from './ai-research-records.js';
import { AI_PROVIDER_SELECTION_KEY, parseAiProviderSelection } from './ai-provider-selection.js';
import { MARKET_INTELLIGENCE_LAB_NAMESPACE, labRecordCount, parseLabRecords, serializeLabRecords } from './market-intelligence-lab.js';
import { FIRE_SIMULATION_RECORDS_STORAGE_NAMESPACE, parseFireSimulationRecords, serializeFireSimulationRecords } from './fire-simulation-records.js';
import { createRestorePreviewConfirmer } from './restore-preview-dialog.js';
import { confirmInPage } from './confirm-dialog.js';
import {
    RESTORE_DRILL_RECORD_STORAGE_NAMESPACE, createRestoreDrillRecord,
    describeRestoreDrillRecord, parseRestoreDrillRecord,
    readRestoreDrillRecord, serializeRestoreDrillRecord,
} from './restore-drill-record.js';
import { validateInvestmentLedgerCollections } from './investment-ledger.js';
import { validateInvestmentCashCollections } from './investment-cash-ledger.js';
import { validateInvestmentAllocationCollections } from './investment-allocation.js';
import { validateInvestmentConcentrationCollections } from './investment-concentration.js';
import { validateInvestmentExposureClassifications } from './investment-exposure.js';
import { validateInstrumentClassifications } from './instrument-classification.js';
import { validateInvestmentExposurePolicyCollections } from './investment-exposure-policy.js';
import { validateInvestmentDrawdownSnapshots } from './investment-drawdown-snapshots.js';
import { validateInvestmentDrawdownCalendars } from './investment-drawdown-calendars.js';
import { validateInvestmentStatementEvidence } from './investment-statement-reconciliation.js';
import { familyRegistryCollectionsFromServerRecord, validateFamilyRegistryCollections } from './family-registry.js';
import { validateLedgerImportTemplates } from './ledger-import-templates.js';
import { validateLedgerPendingReviewQueue } from './ledger-pending-review.js';
import { validateLedgerReconciliationHistory } from './ledger-reconciliation-history.js';
import { validateInvestmentCorporateActions } from './investment-corporate-actions.js';
import { validateLedgerCorrectionProposalLogData } from './ledger-correction-proposals.js';
import { validateLedgerReconciliationFindingsLogData } from './ledger-reconciliation-findings-log.js';
import { mergeAccountLinkCollections, validateAccountLinkCollection } from './account-linking.js';
import { persistLedgerWorkspaceCollections, readLedgerWorkspaceCollections } from './ledger-workspace-collections.js';
import { initializeInvestmentDrawdownCalendarWorkspace } from './investment-drawdown-calendar-workspace.js';
import { initializeInvestmentDrawdownSnapshotWorkspace } from './investment-drawdown-snapshot-workspace.js';
import { initializeInvestmentDrawdownReportWorkspace } from './investment-drawdown-report-workspace.js';
import { initializeInvestmentPeriodComparisonWorkspace } from './investment-period-comparison-workspace.js';
import { initializeInvestmentWorkspace } from './investment-workspace.js';
import { recordsToCsv } from './csv-export.js';
import { parseRecordsCsv, recordsCsvImportPreview } from './csv-import.js';
import { renderFinancialReportHtml } from './financial-report.js';
import { calculateFinancialTotals } from './financial-totals.js';
import { captureHistoricalSnapshot, removeHistoricalSnapshot, summarizeHistoricalSnapshots, validateHistoricalSnapshots } from './historical-snapshots.js';
import { renderHistoricalSnapshotsReportHtml } from './historical-snapshots-report.js';
import { destinationForRoute, iaRouteLabel } from './information-architecture.js';
import { mountProvenanceWorkspace } from './provenance-workspace.js';
import { mountResearchScreeningWorkspace } from './research-screening-workspace.js';
import { mountGoalEarmarkingWorkspace } from './goal-earmarking-workspace.js';
import { mountScenarioLabWorkspace } from './scenario-lab-workspace.js';
import { mountSmallcasePpfNpsWorkspace } from './smallcase-ppf-nps-workspace.js';
import { SMALLCASE_PPF_NPS_STORAGE_NAMESPACE, emptySmallcasePpfNpsRecords, validateSmallcasePpfNpsRecords } from './smallcase-ppf-nps.js';
import { mountCoverageGapWorkspace } from './coverage-gap-workspace.js';
import { COVERAGE_GAP_INPUTS_STORAGE_NAMESPACE, readCoverageGapInputs, validateCoverageGapInputs } from './coverage-gap.js';
import { CONTEXT_PACK_BRIDGE_STORAGE_NAMESPACE, mountContextPackWorkspace } from './context-pack-workspace.js';
import { validateContextPackBridgeRecordsForBackup } from './context-pack-bridge-records.js';
import { filterFinancialRecords } from './record-filter.js';
import { sortFinancialRecords } from './record-sort.js';
import { CrossTabDivergenceError, RESTORE_IN_PROGRESS_STORAGE_KEY, assertCollectionUnchanged, assertRecordFormUnchanged, captureRecordFormBaseline, clearRestoreMarker, findStoredCollectionRecord, noteCollectionBaseline, persistJson, readJsonArray, readRestoreMarker, restoreStorageSnapshot, writeCollectionGuarded, writeRestoreMarker } from './storage.js';
import { isExactPaiseAmount } from './exact-paise.js';
import { GOALS_STORAGE_KEY, readSavedGoals, saveSavedGoals } from './goals-storage.js';
import { goalProgressToCsv } from './goal-progress-export.js';
import { renderGoalProgressReportHtml } from './goal-progress-report.js';
import { buildFinancialPlanningReportHtml, rupeesToPaise } from './financial-planning-report.js';
import { isPrivateWorkspaceAllowed } from './workspace-security.js';
import { calculateFireReadiness } from './calculators-runtime/FireReadiness.js';
import { compareFireReadinessScenarios } from './calculators-runtime/FireScenarioComparison.js';
import { createFireScenarioReport, renderFireScenarioReportHtml } from './reports-runtime/FireScenarioReport.js';
import { calculateRequiredFireContribution } from './calculators-runtime/RequiredFireContribution.js';
import { calculateGoalProgress } from './calculators-runtime/GoalProgress.js';
import { initializeCashFlowTracker } from './cashflow.js';
import { createImportEvent, IMPORT_HISTORY_KEY, readImportHistory, recordImportEvent } from './import-history.js';
import {
    ESTATE_NOMINATIONS_STORAGE_NAMESPACE, FAMILY_OBLIGATIONS_STORAGE_NAMESPACE,
    INSURANCE_POLICIES_STORAGE_NAMESPACE, readRegisterCollection,
    validateEstateNominations, validateFamilyObligations, validateInsurancePolicies,
} from './obligations-register.js';
import { ILLIQUID_ASSETS_STORAGE_NAMESPACE, readIlliquidAssets } from './illiquid-assets.js';
import { initializeTaxEstimator } from './tax-estimator.js';
import { initializeLoanAmortizationCalculator } from './loan-amortization.js';
import { initializeInvestmentPerformanceCalculator } from './investment-performance.js';
import { initializeGrowthProjectionCalculator } from './growth-projection.js';
import { initializeCagrCalculator } from './cagr.js';
import { initializeReturnRiskCalculator } from './return-risk.js';
import { analyzeDiversification } from './analytics-runtime/DiversificationAnalysis.js';
import { renderAssetAllocationReportHtml } from './asset-allocation-report.js';
import { calculateFinancialRatios } from './analytics-runtime/FinancialRatios.js';
import { renderFinancialRatiosReportHtml } from './financial-ratios-report.js';
import { validateCashFlowEntries, validateCashFlowBudgets } from './cashflow-ledger.js';
import { calculateFinancialHealth } from './financial-health.js';
import { renderFinancialHealthReportHtml } from './financial-health-report.js';
import { buildMonthlyFinancialReview, renderMonthlyFinancialReviewHtml } from './monthly-financial-review.js';
import { buildAnnualFinancialReview, renderAnnualFinancialReviewHtml } from './annual-financial-review.js';
import { announceWorkspaceUpdated, sharedWorkspaceSnapshot, shouldRefreshForEvent } from './workspace-snapshot.js';
import { buildAllocationShares, buildWealthTrajectory } from './home-visualisations.js';

const STORAGE_KEY = 'pfo-os.dashboard.private.v1';
const WORKSPACE_CHOICE_NAMESPACE = 'pfo-os.workspace-choice.v1';
const HISTORICAL_STORAGE_KEY = 'pfo-os.historical-snapshots.v1';
const INVESTMENT_STORAGE_KEYS = {
    investmentAccounts: 'pfo-os.investment-accounts.v1',
    investmentInstruments: 'pfo-os.investment-instruments.v1',
    investmentTransactions: 'pfo-os.investment-transactions.v1',
    investmentValuations: 'pfo-os.investment-valuations.v1'
};
const INVESTMENT_CASH_STORAGE_KEYS = {
    investmentCashAccounts: 'pfo-os.investment-cash-accounts.v1',
    investmentCashMovements: 'pfo-os.investment-cash-movements.v1',
    investmentCashTransfers: 'pfo-os.investment-cash-transfers.v1',
    investmentCashStatements: 'pfo-os.investment-cash-statements.v1'
};
const INVESTMENT_ALLOCATION_STORAGE_KEY = 'pfo-os.investment-allocation-policies.v1';
const INVESTMENT_CONCENTRATION_STORAGE_KEY = 'pfo-os.' + 'investment-concentration-policies.v1';
const INVESTMENT_EXPOSURE_STORAGE_KEY = 'pfo-os.investment-exposure-classifications.v1';
const INSTRUMENT_CLASSIFICATIONS_STORAGE_NAMESPACE = 'pfo-os.instrument-classifications.v1';
const INVESTMENT_EXPOSURE_POLICY_STORAGE_KEY = 'pfo-os.' + 'investment-exposure-policies.v1';
const INVESTMENT_DRAWDOWN_SNAPSHOT_STORAGE_KEY = 'pfo-os.investment-drawdown-snapshots.v1';
const INVESTMENT_DRAWDOWN_CALENDAR_STORAGE_KEY = 'pfo-os.investment-drawdown-calendars.v1';
const INVESTMENT_STATEMENT_EVIDENCE_STORAGE_KEY = 'pfo-os.investment-statement-evidence.v1';
const FAMILY_REGISTRY_STORAGE_KEY = 'pfo-os.family-registry.v1';
const LEDGER_IMPORT_TEMPLATES_STORAGE_KEY = 'pfo-os.ledger-import-templates.v1';
const LEDGER_PENDING_REVIEW_STORAGE_KEY = 'pfo-os.ledger-pending-review.v1';
const LEDGER_RECONCILIATION_HISTORY_STORAGE_KEY = 'pfo-os.ledger-reconciliation-history.v1';
// Mission 9 (S1): the five v16 collections. The two log keys use the exact
// strings their workspaces already store under — the correction-proposal log
// lives under 'pfo-ledger-correction-proposals-v1' (ledger-correction-proposals-workspace.js)
// and the findings log under 'pfo-os.ledger-reconciliation-findings-log.v1'
// (ledger-reconciliation-findings-log-workspace.js) — not the 'pfo-os.…'
// strings the S1 decision note originally recorded.
const INVESTMENT_CORPORATE_ACTIONS_STORAGE_KEY = 'pfo-os.investment-corporate-actions.v1';
const ACCOUNT_LINKS_STORAGE_KEY = 'pfo-os.account-links.v1';
const LEDGER_CORRECTION_PROPOSALS_STORAGE_NAMESPACE = 'pfo-ledger-correction-proposals-v1';
const LEDGER_RECONCILIATION_FINDINGS_STORAGE_NAMESPACE = 'pfo-os.ledger-reconciliation-findings-log.v1';
const INVESTMENT_LEDGER_IMPORT_OUTCOMES_STORAGE_KEY = 'pfo-os.investment-ledger-import-outcomes.v1';
const INVESTMENT_LEDGER_IMPORT_SESSIONS_STORAGE_KEY = 'pfo-os.investment-ledger-import-sessions.v1';
const LEDGER_RECONCILIATION_RUNS_STORAGE_NAMESPACE = 'pfo-os.ledger-reconciliation-runs.v1';
const LEDGER_FINDING_EVIDENCE_STORAGE_NAMESPACE = 'pfo-os.ledger-finding-evidence.v1';
// Mission 9 sequence 8: account connections, sync history and the
// dashboard import history joined the workspace backup as optional
// v16 collections instead of being silently omitted from it.
const ACCOUNT_CONNECTIONS_STORAGE_NAMESPACE = 'pfo-os.account-connections.v1';
const ACCOUNT_SYNC_HISTORY_STORAGE_NAMESPACE = 'pfo-os.account-sync-history.v1';
const DATABASE_AUTO_SAVE_KEY = 'pfo-os.sqlite-auto-save.v1';
const CASH_FLOW_STORAGE_KEY = 'pfo-os.cash-flow.v1';
const CASH_FLOW_BUDGETS_STORAGE_KEY = 'pfo-os.cash-flow-budgets.v1';
// Payload readers below read through the shared workspace snapshot
// (ruling 4A): one deep-frozen parse per raw stored string, shared
// with every workspace render, so assembling a payload neither
// re-parses 100k-transaction collections nor can carry stale
// figures after an external write. Snapshot values are only fed to
// validators that return fresh objects (account links, whose
// validator returns nothing, are merged/serialised read-only).
// Corrupt JSON throws into each reader's existing health-flag /
// fail-closed path instead of silently reading as empty. Records
// and goals stay on readJsonArray: they are mutable in-memory
// editing state with deliberate ok:false health semantics.
const CURRENCY = 'INR';
const COLORS = ['#176b4d', '#4d8b70', '#9dbb9f', '#c4a15d', '#7898b6', '#a18cb5', '#d18b70', '#7c8a82'];
const ASSET_CATEGORIES = ['Cash & deposits', 'Investments', 'Property', 'Retirement', 'Insurance', 'Other assets'];
const LIABILITY_CATEGORIES = ['Home loan', 'Personal loan', 'Credit card', 'Other liabilities'];
const demoRecords = [
    { id: 'demo-1', name: 'Savings account', category: 'Cash & deposits', type: 'asset', value: 425000 },
    { id: 'demo-2', name: 'Mutual fund portfolio', category: 'Investments', type: 'asset', value: 1850000 },
    { id: 'demo-3', name: 'Retirement savings', category: 'Retirement', type: 'asset', value: 920000 },
    { id: 'demo-4', name: 'Residential property', category: 'Property', type: 'asset', value: 4200000 },
    { id: 'demo-5', name: 'Other investments', category: 'Investments', type: 'asset', value: 385000 },
    { id: 'demo-6', name: 'Home loan', category: 'Home loan', type: 'liability', value: 1450000 }
];
const demoHistoricalSnapshots = [
    { date: '2022-12-31', currency: CURRENCY, records: [
        { id: 'demo-history-cash-2022', name: 'Savings account', category: 'Cash & deposits', type: 'asset', value: 240000 },
        { id: 'demo-history-investments-2022', name: 'Investment portfolio', category: 'Investments', type: 'asset', value: 780000 },
        { id: 'demo-history-home-2022', name: 'Residential property', category: 'Property', type: 'asset', value: 3500000 },
        { id: 'demo-history-loan-2022', name: 'Home loan', category: 'Home loan', type: 'liability', value: 2100000 }
    ] },
    { date: '2024-12-31', currency: CURRENCY, records: [
        { id: 'demo-history-cash-2024', name: 'Savings account', category: 'Cash & deposits', type: 'asset', value: 320000 },
        { id: 'demo-history-investments-2024', name: 'Investment portfolio', category: 'Investments', type: 'asset', value: 1250000 },
        { id: 'demo-history-home-2024', name: 'Residential property', category: 'Property', type: 'asset', value: 3900000 },
        { id: 'demo-history-loan-2024', name: 'Home loan', category: 'Home loan', type: 'liability', value: 1750000 }
    ] },
    { date: '2025-12-31', currency: CURRENCY, records: [
        { id: 'demo-history-cash-2025', name: 'Savings account', category: 'Cash & deposits', type: 'asset', value: 375000 },
        { id: 'demo-history-investments-2025', name: 'Investment portfolio', category: 'Investments', type: 'asset', value: 1580000 },
        { id: 'demo-history-home-2025', name: 'Residential property', category: 'Property', type: 'asset', value: 4100000 },
        { id: 'demo-history-loan-2025', name: 'Home loan', category: 'Home loan', type: 'liability', value: 1580000 }
    ] }
];
let records = [];
let workspace = 'demo';
let privateStorageHealthy = true;
let historicalStorageHealthy = true;
let investmentStorageHealthy = true;
let investmentCashStorageHealthy = true;
let investmentAllocationStorageHealthy = true;
let investmentConcentrationStorageHealthy = true;
let investmentExposureStorageHealthy = true;
let investmentExposurePolicyStorageHealthy = true;
let investmentDrawdownSnapshotStorageHealthy = true;
let investmentDrawdownCalendarStorageHealthy = true;
let investmentStatementEvidenceStorageHealthy = true;
let familyRegistryStorageHealthy = true;
let ledgerCollectionsStorageHealthy = true;
let drawdownCalendarWorkspace;
let drawdownSnapshotWorkspace;
let drawdownReportWorkspace;
let periodComparisonWorkspace;
let editingId = null;
// Wave O2 record-level stale-form baselines: the exact record the
// edit form was populated from. The whole-collection guard alone
// misses a save after a re-sync (workspace switch, restore
// preview read, planning-workspace goal reload) re-baselined the
// collection while the form stayed open with stale fields.
let editingRecordBaseline = null;
let savedGoals = [];
let goalsStorageHealthy = true;
let editingGoalId = null;
let editingGoalBaseline = null;
let toastTimer;
let lastFireReportScenarios = [];
let lastComparisonReportScenarios = [];
let databaseAutoSaveEnabled = false;
let databaseAutoSaveTimer;
let databaseSaveQueue = Promise.resolve();
let databaseStatusChecked = false;
let databaseRecoveryRequired = false;
let databaseLastKnownUpdatedAt = null;
let databaseWriteConflict = false;
// A confirmed restore in this tab, from validation until the
// browser mirrors land. Together with the durable restore marker
// (storage.js) this pauses database saves: while a restore is
// outstanding the mirrors may hold the pre-restore workspace while
// the server holds the restored one, and a save would overwrite it.
let restoreImportInProgress = false;
// Bumped whenever a restore marker appears or clears (this tab or,
// via the storage event, another tab). A database save captures it
// before assembling its payload and re-checks before sending, so a
// payload assembled from mirrors while a restore was replacing
// them can never be saved over the restored workspace.
let restoreGeneration = 0;

function restoreBlocksDatabaseSave() {
    return restoreImportInProgress || readRestoreMarker(localStorage) !== null;
}

function markRestorePhase(phase, serverUpdatedAt = null) {
    const written = writeRestoreMarker(localStorage, { phase, serverUpdatedAt });
    if (written) restoreGeneration += 1;
    return written;
}

function clearRestorePhase() {
    const cleared = clearRestoreMarker(localStorage);
    if (cleared) restoreGeneration += 1;
    return cleared;
}
try { databaseAutoSaveEnabled = localStorage.getItem(DATABASE_AUTO_SAVE_KEY) === 'true'; } catch { /* automatic persistence remains off if the preference cannot be read */ }

const $ = (selector) => document.querySelector(selector);
// Wave J3: the restore preview is confirmed in-page (exact preview
// text, two-step 15s arming, fail-closed) instead of window.confirm.
// Wave K1 generalized the pattern (confirm-dialog.js) to the
// riskiest remaining destructive confirms: SQLite save-over, the
// records-CSV replacement preview, record/goal deletion and
// historical-snapshot removal. Wave L2 converted the ranked
// remainder, including the import-button/CSV-button pre-confirms
// below: the armed second confirm click supplies the user
// activation the file picker needs, and the destructive step
// behind them still re-confirms in-page (restore preview / CSV
// preview).
const restorePreviewConfirmer = createRestorePreviewConfirmer({
    dialog: $('#restore-preview-dialog'),
    previewText: $('#restore-preview-text'),
    confirmButton: $('#restore-preview-confirm-button'),
    cancelButton: $('#restore-preview-cancel-button'),
    // Wave M1: never stack the restore preview over a pending
    // destructive confirmation (the reverse guard lives in
    // confirmDestructive/confirmInPage below).
    isBlocked: () => $('#confirm-dialog')?.open === true,
});

/**
 * Confirm a destructive/irreversible action in-page. Fail-closed:
 * while the restore preview is open (or another confirmation is
 * pending) this refuses instead of stacking a second modal over
 * it, so a stray async trigger cannot confirm a replacement
 * mid-restore.
 */
function confirmDestructive(text, options) {
    if (restorePreviewConfirmer.isOpen) return Promise.resolve(false);
    return confirmInPage(text, options);
}

/** Show the last-landed-restore record (or unknown) in backup/restore UI. */
function renderRestoreDrillRecord() {
    const text = describeRestoreDrillRecord(readRestoreDrillRecord(localStorage));
    for (const selector of ['#audit-backup-last-drill', '#database-last-restore-drill']) {
        const node = $(selector);
        if (node) node.textContent = text;
    }
}

/**
 * Record a restore that has just landed (Wave J3). Best-effort
 * metadata like import history: a failure to record must never turn
 * a landed restore into a reported failure, so it returns a note
 * for the success toast instead of throwing. The record rides the
 * next export/SQLite save as the optional restoreDrillRecord
 * collection; absent/corrupt prior state is replaced only now that
 * a restore has actually succeeded.
 */
function recordSuccessfulRestoreDrill(backup, options) {
    try {
        const record = createRestoreDrillRecord({
            restoredAt: new Date(),
            source: options.sourceLabel && options.sourceLabel.includes('SQLite')
                ? 'sqlite' : 'workspace-backup',
            backupSchemaVersion: backup.schemaVersion,
            recordCount: backup.records.length,
        });
        writeCollectionGuarded(localStorage,
            RESTORE_DRILL_RECORD_STORAGE_NAMESPACE, serializeRestoreDrillRecord(record),
            'Restore drill record');
        renderRestoreDrillRecord();
        return '';
    } catch {
        renderRestoreDrillRecord();
        return ' The restore landed, but the last-restore record could not be saved in this browser, so restore readiness still shows as unproven.';
    }
}
const money = (value) => new Intl.NumberFormat('en-IN', {
    style: 'currency', currency: CURRENCY, maximumFractionDigits: 0
}).format(value);
const number = (value) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(value);
const escapeHtml = (value) => String(value)
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');

function readPrivateRecords({ syncBaseline = true } = {}) {
    // Wave N1: sync point for the cross-tab guard — records state
    // is derived from exactly this stored raw string. Wave O1: a
    // read that does not replace records state (the restore
    // preview divergence lines) must not sync the baseline, or
    // cancelling the preview would mask a divergence predating it
    // and the next save from the stale state would clobber the
    // other tab's records instead of refusing.
    if (syncBaseline) {
        try { noteCollectionBaseline(localStorage, STORAGE_KEY); } catch { /* read below fails closed */ }
    }
    const seenIds = new Set();
    let assets = 0;
    let liabilities = 0;
    const result = readJsonArray(localStorage, STORAGE_KEY, (record) => {
        if (!record || typeof record.id !== 'string' || record.id.trim() === ''
            || seenIds.has(record.id)
            || typeof record.name !== 'string' || record.name.trim() === ''
            || typeof record.category !== 'string' || record.category.trim() === ''
            || !['asset', 'liability'].includes(record.type)
            || !Number.isFinite(record.value) || record.value < 0 || !isExactPaiseAmount(record.value)) {
            return false;
        }
        const nextTotal = record.type === 'asset' ? assets + record.value : liabilities + record.value;
        if (!Number.isFinite(nextTotal)) return false;
        if (record.type === 'asset') assets = nextTotal;
        else liabilities = nextTotal;
        seenIds.add(record.id);
        return true;
    });
    privateStorageHealthy = result.ok;
    if (!result.ok) {
        showToast('Saved data could not be safely read. It has been left untouched. Import a valid backup to recover this workspace before editing.');
        return [];
    }
    return result.records;
}

function savePrivateRecords(nextRecords, allowRecovery = false) {
    if (!privateStorageHealthy && !allowRecovery) {
        showToast('Editing is paused because saved data could not be read. Import a valid backup to recover safely; existing storage will not be overwritten.');
        return false;
    }
    try {
        calculateFinancialTotals(nextRecords);
    } catch (error) {
        showToast(error instanceof Error ? error.message : 'Financial totals are outside the supported numeric range.');
        return false;
    }
    let saved;
    try {
        saved = persistJson(localStorage, STORAGE_KEY, nextRecords, 'Financial records');
    } catch (error) {
        if (error instanceof CrossTabDivergenceError) {
            showToast(error.message);
            return false;
        }
        throw error;
    }
    if (!saved) {
        showToast('Could not save locally. Check browser storage availability. Your previous saved records are unchanged.');
        return false;
    }
    privateStorageHealthy = true;
    announceWorkspaceUpdated(window, [STORAGE_KEY]);
    return true;
}


function fireInput() {
    const form = $('#fire-planner-form');
    // Owner ruling 7A: return/inflation/withdrawal start empty and are
    // never silently assumed — a blank field must fail closed here,
    // not become Number('') === 0.
    const n = (name) => {
        const raw = form.elements[name].value.trim();
        if (raw === '') throw new RangeError('Choose every FIRE assumption explicitly — return, inflation and withdrawal rate are not assumed for you.');
        const value = Number(raw);
        if (!Number.isFinite(value)) throw new RangeError('FIRE assumptions must be numbers.');
        return value;
    };
    return {
        currentPortfolio: n('currentPortfolio'), annualContribution: n('annualContribution'),
        yearsToRetirement: n('yearsToRetirement'), expectedAnnualReturn: n('expectedAnnualReturn') / 100,
        annualInflationRate: n('annualInflationRate') / 100,
        annualRetirementSpendingToday: n('annualRetirementSpendingToday'),
        withdrawalRate: n('withdrawalRate') / 100, contributionTiming: form.elements.contributionTiming.value
    };
}
function fireError(message = '') {
    $('#fire-validation').textContent = message;
    $('#fire-validation').hidden = !message;
}
function renderFireGapAnalysis(result, input, requiredAnnualContribution = null) {
    const body = $('#fire-gap-analysis-metrics');
    body.replaceChildren();
    const target = result.targetCorpusAtRetirement;
    const projected = result.projectedPortfolioAtRetirement;
    const coverage = target > 0 ? projected / target * 100 : null;
    let required = requiredAnnualContribution;
    let requiredError = '';
    if (required === null) {
        try {
            required = calculateRequiredFireContribution({
                currentPortfolio: input.currentPortfolio,
                yearsToRetirement: input.yearsToRetirement,
                expectedAnnualReturn: input.expectedAnnualReturn,
                annualInflationRate: input.annualInflationRate,
                annualRetirementSpendingToday: input.annualRetirementSpendingToday,
                withdrawalRate: input.withdrawalRate,
                contributionTiming: input.contributionTiming
            }).requiredAnnualContribution;
        } catch (error) {
            requiredError = error instanceof Error ? error.message : 'Required contribution is unavailable under these assumptions.';
        }
    }
    const additionalAnnual = required === null ? null : Math.max(0, required - input.annualContribution);
    const percent = (value) => Number.isFinite(value) ? number(value) + '%' : 'Unavailable';
    const cards = [
        ['Target corpus funded', coverage === null ? 'Unavailable' : percent(coverage), target === 0 ? 'Enter annual retirement spending to calculate a corpus target.' : 'Projected portfolio ÷ target corpus'],
        [result.surplusOrShortfall < 0 ? 'Corpus shortfall' : 'Corpus surplus', money(Math.abs(result.surplusOrShortfall)), result.surplusOrShortfall < 0 ? 'Additional corpus needed at retirement' : 'Projected amount above the target'],
        ['Required annual contribution', required === null ? 'Unavailable' : money(required), required === null ? requiredError : 'Constant nominal contribution under the same assumptions'],
        ['Additional contribution equivalent', additionalAnnual === null ? 'Unavailable' : money(additionalAnnual / 12) + ' / month', additionalAnnual === null ? 'Cannot solve with the current assumptions.' : additionalAnnual === 0 ? 'No additional contribution required under these assumptions.' : money(additionalAnnual) + ' / year above the entered annual plan']
    ];
    for (const [label, value, detail] of cards) {
        const card = document.createElement('article');
        card.className = 'fire-gap-card';
        const heading = document.createElement('span');
        heading.textContent = label;
        const strong = document.createElement('strong');
        strong.textContent = value;
        const small = document.createElement('small');
        small.textContent = detail;
        card.append(heading, strong, small);
        body.append(card);
    }
    $('#fire-gap-analysis-note').textContent = 'Gap analysis uses the same deterministic assumptions as the scenario above. Monthly equivalent is annual contribution divided by 12, not a monthly cash-flow simulation. Contributions remain constant in nominal terms; results are not forecasts or recommendations.';
}

function showFireResult(result, required = null, input = fireInput()) {
    const reportInput = { ...input, annualContribution: required === null ? input.annualContribution : required };
    lastFireReportScenarios = [{ id: 'current', name: required === null ? 'Current scenario' : 'Required contribution scenario', input: reportInput, result }];
    $('#fire-results').hidden = false;
    $('#fire-status').textContent = result.isOnTrack ? 'On track under assumptions' : 'Shortfall under assumptions';
    $('#fire-status').className = 'fire-status ' + (result.isOnTrack ? 'on-track' : 'shortfall');
    $('#fire-projected-portfolio').textContent = money(result.projectedPortfolioAtRetirement);
    $('#fire-target-corpus').textContent = money(result.targetCorpusAtRetirement);
    $('#fire-projected-spending').textContent = money(result.projectedAnnualRetirementSpending);
    $('#fire-gap').textContent = (result.surplusOrShortfall < 0 ? '−' : '+') + money(Math.abs(result.surplusOrShortfall));
    renderFireGapAnalysis(result, input, required);
    const out = $('#fire-required-result');
    out.hidden = required === null;
    out.textContent = required === null ? '' : 'Required constant annual contribution: ' + money(required) + '. Mathematical scenario only; not a recommendation.';
}
function calculateFire(solve = false) {
    if (!isPrivateWorkspaceAllowed(window.location.hostname)) {
        fireError('Use the loopback-only dashboard before entering retirement assumptions.');
        return;
    }
    if (solve && !$('#fire-planner-form').reportValidity()) {
        fireError();
        $('#fire-results').hidden = true;
        $('#fire-required-result').hidden = true;
        lastFireReportScenarios = [];
        return;
    }
    fireError();
    try {
        const input = fireInput();
        if (solve) {
            const result = calculateRequiredFireContribution({
                currentPortfolio: input.currentPortfolio, yearsToRetirement: input.yearsToRetirement,
                expectedAnnualReturn: input.expectedAnnualReturn, annualInflationRate: input.annualInflationRate,
                annualRetirementSpendingToday: input.annualRetirementSpendingToday,
                withdrawalRate: input.withdrawalRate, contributionTiming: input.contributionTiming
            });
            showFireResult(result.readiness, result.requiredAnnualContribution, input);
        } else showFireResult(calculateFireReadiness(input), null, input);
    } catch (error) {
        $('#fire-results').hidden = true;
        lastFireReportScenarios = [];
        fireError(error instanceof Error ? error.message : 'Check all assumptions and try again.');
    }
}


function downloadFireReport(scenarios, filename) {
    if (!isPrivateWorkspaceAllowed(window.location.hostname)) {
        showLocalWorkspaceRequired();
        return;
    }
    if (!scenarios.length) {
        showToast('Calculate a scenario before downloading its report.');
        return;
    }
    try {
        const report = createFireScenarioReport({
            currency: CURRENCY,
            generatedAt: new Date(),
            scenarios: scenarios.map(({ id, name, input, result }) => ({
                id, name, assumptions: { ...input, contributionTiming: input.contributionTiming ?? 'end' }, result
            }))
        });
        const blob = new Blob([renderFireScenarioReportHtml(report)], { type: 'text/html;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast('Downloaded an offline HTML report. Keep the file private; it contains your assumptions.');
    } catch (error) {
        showToast(error instanceof Error ? error.message : 'Could not create the offline FIRE report.');
    }
}
function readCompareScenarios() {
    const base = fireInput();
    return ['a', 'b', 'c'].map((key) => {
        const read = (suffix) => $(`#fire-compare-${key}-${suffix}`);
        const name = read('name').value.trim();
        if (!name) throw new RangeError('Each scenario needs a name.');
        for (const field of ['contribution', 'return', 'inflation', 'withdrawal']) {
            if (read(field).value.trim() === '') throw new RangeError(`Enter a value for scenario ${name}: ${field}.`);
        }
        return { id: key, name, input: {
            ...base,
            annualContribution: Number(read('contribution').value),
            expectedAnnualReturn: Number(read('return').value) / 100,
            annualInflationRate: Number(read('inflation').value) / 100,
            withdrawalRate: Number(read('withdrawal').value) / 100,
            contributionTiming: read('timing').value
        }};
    });
}
function setCompareValidation(message = '') {
    $('#fire-compare-validation').textContent = message;
    $('#fire-compare-validation').hidden = message === '';
}
function compareFireScenarios() {
    if (!$('#fire-planner-form').reportValidity()) return;
    if (!isPrivateWorkspaceAllowed(window.location.hostname)) {
        setCompareValidation('Use the loopback-only dashboard before entering retirement assumptions.');
        return;
    }
    setCompareValidation();
    try {
        const results = compareFireReadinessScenarios(readCompareScenarios());
        lastComparisonReportScenarios = results;
        const body = $('#fire-compare-body'); body.replaceChildren();
        for (const scenario of results) {
            const row = document.createElement('tr');
            const assumptions = document.createElement('td');
            const name = document.createElement('strong'); name.textContent = scenario.name;
            const detail = document.createElement('p'); detail.className = 'fire-scenario-assumptions';
            detail.textContent = `Portfolio ${money(scenario.input.currentPortfolio)} · ${scenario.input.yearsToRetirement} years · Spending today ${money(scenario.input.annualRetirementSpendingToday)} / year · Contribution ${money(scenario.input.annualContribution)} / year · Return ${number(scenario.input.expectedAnnualReturn * 100)}% · Inflation ${number(scenario.input.annualInflationRate * 100)}% · Withdrawal ${number(scenario.input.withdrawalRate * 100)}% · Contributions at ${scenario.input.contributionTiming === 'beginning' ? 'year start' : 'year end'}`;
            assumptions.append(name, detail);
            const portfolio = document.createElement('td'); portfolio.textContent = money(scenario.result.projectedPortfolioAtRetirement);
            const target = document.createElement('td'); target.textContent = money(scenario.result.targetCorpusAtRetirement);
            const gap = document.createElement('td'); gap.textContent = `${scenario.result.surplusOrShortfall < 0 ? '−' : '+'}${money(Math.abs(scenario.result.surplusOrShortfall))}`;
            const status = document.createElement('td'); status.textContent = scenario.result.isOnTrack ? 'On track under assumptions' : 'Shortfall under assumptions';
            status.className = scenario.result.isOnTrack ? 'fire-status on-track' : 'fire-status shortfall';
            row.append(assumptions, portfolio, target, gap, status); body.append(row);
        }
        $('#fire-compare-results').hidden = false;
    } catch (error) {
        $('#fire-compare-results').hidden = true;
        lastComparisonReportScenarios = [];
        setCompareValidation(error instanceof Error ? error.message : 'Check all scenario assumptions and try again.');
    }
}
function copyFireAssumptionsToScenarios() {
    if (!$('#fire-planner-form').reportValidity()) return;
    const base = fireInput();
    for (const key of ['a', 'b', 'c']) {
        $(`#fire-compare-${key}-contribution`).value = String(base.annualContribution);
        $(`#fire-compare-${key}-return`).value = String(base.expectedAnnualReturn * 100);
        $(`#fire-compare-${key}-inflation`).value = String(base.annualInflationRate * 100);
        $(`#fire-compare-${key}-withdrawal`).value = String(base.withdrawalRate * 100);
        $(`#fire-compare-${key}-timing`).value = base.contributionTiming;
    }
    setCompareValidation(); $('#fire-compare-results').hidden = true; lastComparisonReportScenarios = [];
}
function resetFire() {
    const form = $('#fire-planner-form');
    // Ruling 7A: reset restores empty assumption fields, not prefills.
    const defaults = {currentPortfolio:0,annualContribution:0,yearsToRetirement:10,expectedAnnualReturn:'',annualInflationRate:'',annualRetirementSpendingToday:0,withdrawalRate:'',contributionTiming:'end'};
    for (const [name,value] of Object.entries(defaults)) form.elements[name].value = String(value);
    fireError(); $('#fire-results').hidden = true; $('#fire-required-result').hidden = true; $('#fire-compare-results').hidden = true; $('#fire-gap-analysis-metrics').replaceChildren(); setCompareValidation(); lastFireReportScenarios = []; lastComparisonReportScenarios = [];
    for (const key of ['a', 'b', 'c']) {
        $(`#fire-compare-${key}-name`).value = `Scenario ${key.toUpperCase()}`;
        for (const field of ['contribution', 'return', 'inflation', 'withdrawal']) $(`#fire-compare-${key}-${field}`).value = '';
        $(`#fire-compare-${key}-timing`).value = 'end';
    }
}
function goalFormInput() {
    const form = $('#goal-tracker-form');
    const name = form.elements.goalName.value.trim();
    if (!name) throw new RangeError('Enter a name for this goal.');
    const input = {
        targetAmount: Number(form.elements.targetAmount.value),
        currentAmount: Number(form.elements.currentAmount.value),
        targetDate: form.elements.targetDate.value
    };
    const priority = form.elements.goalPriority.value;
    if (!['high', 'medium', 'low'].includes(priority)) throw new RangeError('Choose a goal priority of high, medium, or low.');
    const monthlyContribution = Number(form.elements.monthlyContribution.value);
    if (!Number.isFinite(monthlyContribution) || monthlyContribution < 0) {
        throw new RangeError('Monthly contribution must be a non-negative number of rupees.');
    }
    const result = calculateGoalProgress(input);
    return { name, ...input, priority, monthlyContribution, result };
}

function calculateGoal(event) {
    event?.preventDefault();
    $('#goal-validation').hidden = true;
    if (!isPrivateWorkspaceAllowed(window.location.hostname)) {
        $('#goal-validation').textContent = 'Use the loopback-only dashboard before entering personal financial goals.';
        $('#goal-validation').hidden = false;
        return;
    }
    try {
        const goal = goalFormInput();
        $('#goal-results-heading').textContent = goal.name;
        $('#goal-status').textContent = goal.result.isComplete ? 'Goal reached' : goal.result.isOverdue ? 'Past target date' : 'In progress';
        $('#goal-status').className = 'fire-status ' + (goal.result.isComplete ? 'on-track' : goal.result.isOverdue ? 'shortfall' : 'on-track');
        $('#goal-progress-percent').textContent = number(goal.result.progressPercent) + '%';
        $('#goal-progress-detail').textContent = money(goal.result.currentAmount) + ' accumulated';
        $('#goal-progress-bar').value = Math.min(100, goal.result.progressPercent);
        $('#goal-progress-bar').setAttribute('aria-valuetext', number(goal.result.progressPercent) + ' percent of target');
        $('#goal-target-result').textContent = money(goal.result.targetAmount);
        $('#goal-remaining-result').textContent = money(goal.result.amountRemaining);
        $('#goal-date-result').textContent = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(goal.targetDate + 'T00:00:00Z'));
        $('#goal-time-result').textContent = goal.result.isComplete ? 'Target reached' : goal.result.daysRemaining < 0 ? Math.abs(goal.result.daysRemaining) + ' days overdue' : goal.result.daysRemaining + ' days remaining';
        $('#goal-monthly-pace-result').textContent = goal.result.isComplete
            ? 'Goal reached'
            : goal.result.monthlyContributionNeeded === null
                ? (goal.result.daysRemaining < 0 ? 'Target date passed' : 'Target date is today')
                : money(goal.result.monthlyContributionNeeded) + ' per month';
        $('#goal-results').hidden = false;
    } catch (error) {
        $('#goal-results').hidden = true;
        $('#goal-validation').textContent = error instanceof Error ? error.message : 'Check the goal details and try again.';
        $('#goal-validation').hidden = false;
    }
}

function showGoalMessage(message = '') {
    $('#saved-goals-message').textContent = message;
    $('#saved-goals-message').hidden = message === '';
}

function persistGoals(nextGoals) {
    if (!isPrivateWorkspaceAllowed(window.location.hostname) || workspace !== 'private') {
        showGoalMessage('Saved goals can only be managed in the loopback-only private workspace.');
        return false;
    }
    if (!privateStorageHealthy || !goalsStorageHealthy) {
        showGoalMessage('Goal changes are paused because saved workspace data could not be read safely. Existing data was left untouched.');
        return false;
    }
    let goalsSaved;
    try {
        goalsSaved = saveSavedGoals(localStorage, nextGoals);
    } catch (error) {
        if (error instanceof CrossTabDivergenceError) {
            showGoalMessage(error.message);
            return false;
        }
        throw error;
    }
    if (!goalsSaved) {
        showGoalMessage('Could not save goals in this browser. Check storage availability; your previous saved goals are unchanged.');
        return false;
    }
    savedGoals = nextGoals;
    renderSavedGoals();
    showGoalMessage();
    announceWorkspaceUpdated(window, [GOALS_STORAGE_KEY]);
    return true;
}

function saveGoal() {
    showGoalMessage();
    if (!isPrivateWorkspaceAllowed(window.location.hostname)) {
        showGoalMessage('Use the loopback-only dashboard before saving personal financial goals.');
        return;
    }
    if (workspace !== 'private') {
        showGoalMessage('Switch to your private workspace before saving goals.');
        return;
    }
    if (!$('#goal-tracker-form').reportValidity()) return;
    try {
        const input = goalFormInput();
        // Persisted goals feed the integer-paise plan; refuse sub-paise
        // amounts at save time rather than storing a goal the plan
        // would have to skip.
        rupeesToPaise(input.targetAmount, 'Target amount');
        rupeesToPaise(input.currentAmount, 'Amount accumulated');
        const now = new Date().toISOString();
        if (editingGoalId) {
            assertRecordFormUnchanged(editingGoalBaseline,
                findStoredCollectionRecord(localStorage, GOALS_STORAGE_KEY, (goal) => goal?.id === editingGoalId),
                'This saved goal');
        }
        const existing = editingGoalId ? savedGoals.find((goal) => goal.id === editingGoalId) : null;
        const goal = {
            id: existing?.id ?? crypto.randomUUID(),
            name: input.name,
            targetAmount: input.targetAmount,
            currentAmount: input.currentAmount,
            targetDate: input.targetDate,
            priority: input.priority,
            monthlyContributionPaise: rupeesToPaise(input.monthlyContribution, 'Monthly contribution'),
            // Editing in the tracker must not destroy planning fields it
            // does not edit: linked allocations (the double-count guard
            // data), owner and contribution growth survive an update.
            ...(existing?.annualContributionGrowthRate !== undefined
                ? { annualContributionGrowthRate: existing.annualContributionGrowthRate } : {}),
            ...(existing?.ownerMemberId !== undefined ? { ownerMemberId: existing.ownerMemberId } : {}),
            ...(existing?.linkedAllocations !== undefined
                ? { linkedAllocations: existing.linkedAllocations } : {}),
            createdAt: existing?.createdAt ?? now,
            updatedAt: now
        };
        const nextGoals = existing
            ? savedGoals.map((item) => item.id === existing.id ? goal : item)
            : [...savedGoals, goal];
        if (persistGoals(nextGoals)) {
            showToast(existing ? 'Saved goal updated.' : 'Goal saved in this browser.');
            resetGoal();
        }
    } catch (error) {
        showGoalMessage(error instanceof Error ? error.message : 'Check the goal details and try again.');
    }
}

function editSavedGoal(id) {
    if (!isPrivateWorkspaceAllowed(window.location.hostname) || workspace !== 'private') {
        showGoalMessage('Switch to your local private workspace to edit saved goals.');
        return;
    }
    const goal = savedGoals.find((item) => item.id === id);
    if (!goal) return;
    editingGoalId = goal.id;
    editingGoalBaseline = captureRecordFormBaseline(goal);
    const form = $('#goal-tracker-form');
    form.elements.goalName.value = goal.name;
    form.elements.targetAmount.value = String(goal.targetAmount);
    form.elements.currentAmount.value = String(goal.currentAmount);
    form.elements.targetDate.value = goal.targetDate;
    form.elements.goalPriority.value = goal.priority ?? 'medium';
    form.elements.monthlyContribution.value = String((goal.monthlyContributionPaise ?? 0) / 100);
    $('#goal-save-button').textContent = 'Update saved goal';
    $('#goal-cancel-edit-button').hidden = false;
    $('#goal-validation').hidden = true;
    $('#goal-results').hidden = true;
    $('#goal-tracker-heading').scrollIntoView({ behavior: 'auto', block: 'start' });
    form.elements.goalName.focus();
}

async function deleteSavedGoal(id) {
    if (!isPrivateWorkspaceAllowed(window.location.hostname) || workspace !== 'private') {
        showGoalMessage('Switch to your local private workspace to delete saved goals.');
        return;
    }
    const goal = savedGoals.find((item) => item.id === id);
    if (!goal) return;
    const goalBaseline = captureRecordFormBaseline(goal);
    const confirmed = await confirmDestructive(
        'Delete saved goal "' + goal.name + '"? This cannot be undone.',
        { title: 'Delete saved goal', confirmLabel: 'Delete saved goal', armedLabel: 'Confirm delete — click again within 15 seconds' },
    );
    // Re-validate after the async confirmation: the goal or the
    // workspace may have changed while the dialog was open.
    if (!confirmed || workspace !== 'private' || !savedGoals.some((item) => item.id === id)) return;
    try {
        assertRecordFormUnchanged(goalBaseline,
            findStoredCollectionRecord(localStorage, GOALS_STORAGE_KEY, (item) => item?.id === id),
            'This saved goal');
    } catch (error) {
        showGoalMessage(error instanceof Error ? error.message : 'The saved goal changed; nothing was deleted.');
        return;
    }
    if (persistGoals(savedGoals.filter((item) => item.id !== id))) {
        if (editingGoalId === id) resetGoal();
        showToast('Saved goal deleted.');
    }
}

function renderSavedGoals() {
    const container = $('#saved-goals-list');
    $('#saved-goals-count').textContent = savedGoals.length + (savedGoals.length === 1 ? ' goal' : ' goals');
    $('#saved-goals-empty').hidden = savedGoals.length !== 0;
    container.replaceChildren();
    const formatter = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'UTC' });
    for (const goal of savedGoals) {
        let result;
        try {
            result = calculateGoalProgress({ targetAmount: goal.targetAmount, currentAmount: goal.currentAmount, targetDate: goal.targetDate });
        } catch {
            showGoalMessage('One or more saved goals are invalid. Existing saved data was left untouched.');
            continue;
        }
        const card = document.createElement('article');
        card.className = 'saved-goal-card';
        const statusText = result.isComplete ? 'Goal reached' : result.isOverdue ? 'Past target date' : 'In progress';
        const statusClass = result.isComplete ? 'complete' : result.isOverdue ? 'overdue' : 'progress';
        const monthlyPace = result.isComplete
            ? 'Goal reached; no additional monthly saving needed.'
            : result.monthlyContributionNeeded === null
                ? (result.isOverdue ? 'Target date passed; shortfall remains.' : 'Target date is today; shortfall remains.')
                : 'Approx. ' + money(result.monthlyContributionNeeded) + ' per month needed (no returns assumed).';
        const priorityText = goal.priority ? ` · ${escapeHtml(goal.priority)} priority` : '';
        const monthlyText = goal.monthlyContributionPaise > 0
            ? ` · ${escapeHtml(money(goal.monthlyContributionPaise / 100))} per month planned`
            : '';
        card.innerHTML = `<div class="saved-goal-heading"><div><h4>${escapeHtml(goal.name)}</h4><p class="saved-goal-meta">Target ${escapeHtml(money(goal.targetAmount))} · Due ${escapeHtml(formatter.format(new Date(goal.targetDate + 'T00:00:00Z')))}${priorityText}${monthlyText}</p></div><span class="saved-goal-status ${statusClass}">${statusText}</span></div><div class="saved-goal-progress"><span>${escapeHtml(money(goal.currentAmount))} saved</span><strong>${escapeHtml(number(result.progressPercent))}%</strong></div><progress max="100" value="${Math.min(100, result.progressPercent)}" aria-label="${escapeHtml(goal.name)} progress">${Math.min(100, result.progressPercent)}%</progress><p class="saved-goal-meta">${result.isComplete ? 'Target reached' : result.isOverdue ? Math.abs(result.daysRemaining) + ' days overdue · ' + escapeHtml(money(result.amountRemaining)) + ' remaining' : result.daysRemaining + ' days remaining · ' + escapeHtml(money(result.amountRemaining)) + ' remaining'}</p><p class="saved-goal-meta">${escapeHtml(monthlyPace)}</p><div class="saved-goal-actions"><button class="button button-secondary" type="button" data-goal-edit="${escapeHtml(goal.id)}">Edit / update progress</button><button class="button button-secondary" type="button" data-goal-delete="${escapeHtml(goal.id)}">Delete goal</button></div>`;
        container.append(card);
    }
    renderFinancialHealth();
    const canManage = workspace === 'private' && isPrivateWorkspaceAllowed(window.location.hostname) && privateStorageHealthy && goalsStorageHealthy;
    container.querySelectorAll('[data-goal-edit], [data-goal-delete]').forEach((button) => { button.disabled = !canManage; });
    $('#saved-goals-export-csv').disabled = !(workspace === 'private'
        && isPrivateWorkspaceAllowed(window.location.hostname)
        && goalsStorageHealthy
        && savedGoals.length > 0);
    $('#saved-goals-export-html').disabled = !(workspace === 'private'
        && isPrivateWorkspaceAllowed(window.location.hostname)
        && privateStorageHealthy && goalsStorageHealthy
        && savedGoals.length > 0);
    $('#saved-goals-export-planning').disabled = $('#saved-goals-export-html').disabled;
}

function loadSavedGoals() {
    if (workspace !== 'private' || !isPrivateWorkspaceAllowed(window.location.hostname)) {
        savedGoals = [];
        goalsStorageHealthy = true;
        renderSavedGoals();
        return;
    }
    try { noteCollectionBaseline(localStorage, GOALS_STORAGE_KEY); } catch { /* read below fails closed */ }
    const result = readSavedGoals(localStorage);
    goalsStorageHealthy = result.ok;
    savedGoals = result.records;
    renderSavedGoals();
    if (!result.ok) showToast('Saved goals could not be safely read. They have been left untouched and goal edits are paused.');
}

function exportSavedGoalsCsv() {
    if (!isPrivateWorkspaceAllowed(window.location.hostname) || workspace !== 'private'
        || !goalsStorageHealthy || savedGoals.length === 0) {
        showGoalMessage('Export requires saved goals in the loopback-only private workspace.');
        return;
    }
    try {
        const asOfDate = new Date();
        const rows = savedGoals.map((goal) => {
            const result = calculateGoalProgress({
                targetAmount: goal.targetAmount,
                currentAmount: goal.currentAmount,
                targetDate: goal.targetDate,
                asOfDate
            });
            return {
                name: goal.name,
                targetAmount: goal.targetAmount,
                currentAmount: goal.currentAmount,
                amountRemaining: result.amountRemaining,
                progressPercent: result.progressPercent,
                targetDate: goal.targetDate,
                daysRemaining: result.daysRemaining,
                status: result.isComplete ? 'Goal reached' : result.isOverdue ? 'Past target date' : 'In progress',
                monthlyContributionNeeded: result.monthlyContributionNeeded
            };
        });
        const blob = new Blob([goalProgressToCsv(rows)], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'pfo-saved-goal-progress.csv';
        document.body.append(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 0);
        showToast('Saved goal progress exported to this device.');
    } catch (error) {
        showGoalMessage(error instanceof Error ? error.message : 'Could not export saved goal progress.');
    }
}

function exportSavedGoalsHtml() {
    if (!isPrivateWorkspaceAllowed(window.location.hostname) || workspace !== 'private'
        || !privateStorageHealthy || !goalsStorageHealthy || savedGoals.length === 0) {
        showGoalMessage('HTML report export requires validated saved goals in the loopback-only private workspace.');
        return;
    }
    try {
        const asOfDate = new Date();
        const asOfDateString = [asOfDate.getFullYear(), String(asOfDate.getMonth() + 1).padStart(2, '0'),
            String(asOfDate.getDate()).padStart(2, '0')].join('-');
        const rows = savedGoals.map((goal) => {
            const result = calculateGoalProgress({
                targetAmount: goal.targetAmount,
                currentAmount: goal.currentAmount,
                targetDate: goal.targetDate,
                asOfDate
            });
            return {
                name: goal.name,
                targetAmount: goal.targetAmount,
                currentAmount: goal.currentAmount,
                amountRemaining: result.amountRemaining,
                progressPercent: result.progressPercent,
                targetDate: goal.targetDate,
                daysRemaining: result.daysRemaining,
                status: result.isComplete ? 'Goal reached' : result.isOverdue ? 'Past target date' : 'In progress',
                monthlyContributionNeeded: result.monthlyContributionNeeded
            };
        });
        const report = renderGoalProgressReportHtml({
            asOfDate: asOfDateString,
            generatedAt: asOfDate.toISOString(),
            goals: rows
        });
        const blob = new Blob([report], { type: 'text/html;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'pfo-saved-goal-progress.html';
        document.body.append(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 0);
        showToast('Saved goal progress HTML report exported to this device.');
    } catch (error) {
        showGoalMessage(error instanceof Error ? error.message : 'Could not export saved goal progress report.');
    }
}

function exportFinancialPlanningReport() {
    if (!isPrivateWorkspaceAllowed(window.location.hostname) || workspace !== 'private'
        || !privateStorageHealthy || !goalsStorageHealthy || savedGoals.length === 0) {
        showGoalMessage('Planning report export requires validated saved goals in the loopback-only private workspace.');
        return;
    }
    try {
        const asOfDate = new Date();
        const asOfDateString = [asOfDate.getFullYear(), String(asOfDate.getMonth() + 1).padStart(2, '0'),
            String(asOfDate.getDate()).padStart(2, '0')].join('-');
        const cashFlowEntries = validateCashFlowEntries(sharedWorkspaceSnapshot().read(CASH_FLOW_STORAGE_KEY, []));
        const fire = fireInput();
        // The FIRE planner form has no current-age field, so the report's
        // FIRE-by-age section is omitted rather than built on an invented age.
        const report = buildFinancialPlanningReportHtml({
            goals: savedGoals, records, cashFlowEntries,
            assumptions: { expectedAnnualReturn: fire.expectedAnnualReturn, annualInflationRate: fire.annualInflationRate },
            asOfDate: asOfDateString, generatedAt: asOfDate.toISOString()
        });
        const blob = new Blob([report], { type: 'text/html;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'pfo-financial-planning-report.html';
        document.body.append(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 0);
        showToast('Financial planning report exported to this device.');
    } catch (error) {
        showGoalMessage(error instanceof Error ? error.message : 'Could not export the financial planning report.');
    }
}

function resetGoal() {
    const form = $('#goal-tracker-form');
    form.reset();
    form.elements.goalName.value = 'My financial goal';
    form.elements.targetAmount.value = '1000000';
    form.elements.currentAmount.value = '0';
    form.elements.targetDate.value = new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10);
    form.elements.goalPriority.value = 'medium';
    form.elements.monthlyContribution.value = '0';
    editingGoalId = null;
    editingGoalBaseline = null;
    $('#goal-save-button').textContent = 'Save goal';
    $('#goal-cancel-edit-button').hidden = true;
    $('#goal-validation').hidden = true;
    $('#goal-results').hidden = true;
}

function showHostedPrivacyWarning() {
    const isHosted = !isPrivateWorkspaceAllowed(window.location.hostname);
    $('#hosted-privacy-notice').hidden = !isHosted;
    if (isHosted) {
        $('.privacy-card strong').textContent = 'Public demo only';
        $('.privacy-card p').textContent = 'Use the local preview for private records.';
    }
}

function showLocalWorkspaceRequired() {
    showToast('The public hosted demo is sample-only. Run pnpm dashboard:serve locally to enter or import personal financial records.');
}

function readInvestmentLedgerCollections() {
    try {
        const collections = {};
        for (const [collection, key] of Object.entries(INVESTMENT_STORAGE_KEYS)) {
            noteCollectionBaseline(localStorage, key);
            const parsed = sharedWorkspaceSnapshot().read(key, []);
            if (!Array.isArray(parsed)) throw new Error('Saved ' + collection + ' data is not a collection.');
            collections[collection] = parsed;
        }
        investmentStorageHealthy = true;
        return validateInvestmentLedgerCollections(collections);
    } catch (error) {
        investmentStorageHealthy = false;
        showToast(error instanceof Error ? 'Investment data could not be validated and was left untouched: ' + error.message : 'Investment data could not be validated. Existing storage was left untouched.');
        return { investmentAccounts: [], investmentInstruments: [], investmentTransactions: [], investmentValuations: [] };
    }
}

function persistInvestmentLedgerCollections(collections) {
    const validated = validateInvestmentLedgerCollections(collections);
    // Wave N1: assert every collection before writing any, so a
    // diverged collection refuses the whole save instead of
    // landing a partial ledger over another tab's write.
    for (const key of Object.values(INVESTMENT_STORAGE_KEYS)) {
        assertCollectionUnchanged(localStorage, key, 'Investment ledger');
    }
    for (const [collection, key] of Object.entries(INVESTMENT_STORAGE_KEYS)) {
        if (!persistJson(localStorage, key, validated[collection])) throw new Error('Could not save ' + collection + ' to browser storage.');
    }
    investmentStorageHealthy = true;
    return validated;
}

function readInvestmentCashCollections() {
    try {
        const collections = {};
        for (const [collection, key] of Object.entries(INVESTMENT_CASH_STORAGE_KEYS)) {
            noteCollectionBaseline(localStorage, key);
            const parsed = sharedWorkspaceSnapshot().read(key, []);
            if (!Array.isArray(parsed)) throw new Error('Saved ' + collection + ' data is not a collection.');
            collections[collection] = parsed;
        }
        const validated = validateInvestmentCashCollections({ ...readInvestmentLedgerCollections(), ...collections });
        investmentCashStorageHealthy = true;
        return {
            investmentCashAccounts: validated.investmentCashAccounts,
            investmentCashMovements: validated.investmentCashMovements,
            investmentCashTransfers: validated.investmentCashTransfers,
            investmentCashStatements: validated.investmentCashStatements
        };
    } catch (error) {
        investmentCashStorageHealthy = false;
        showToast(error instanceof Error ? 'Investment cash data could not be validated and was left untouched: ' + error.message : 'Investment cash data could not be validated. Existing storage was left untouched.');
        return { investmentCashAccounts: [], investmentCashMovements: [], investmentCashTransfers: [], investmentCashStatements: [] };
    }
}

function persistInvestmentCashCollections(collections) {
    const validated = validateInvestmentCashCollections({ ...readInvestmentLedgerCollections(), ...collections });
    for (const key of Object.values(INVESTMENT_CASH_STORAGE_KEYS)) {
        assertCollectionUnchanged(localStorage, key, 'Investment cash ledger');
    }
    for (const [collection, key] of Object.entries(INVESTMENT_CASH_STORAGE_KEYS)) {
        if (!persistJson(localStorage, key, validated[collection])) throw new Error('Could not save ' + collection + ' to browser storage.');
    }
    investmentCashStorageHealthy = true;
    return validated;
}

function readInvestmentAllocationPolicies() {
    try {
        noteCollectionBaseline(localStorage, INVESTMENT_ALLOCATION_STORAGE_KEY);
        const policies = sharedWorkspaceSnapshot().read(INVESTMENT_ALLOCATION_STORAGE_KEY, []);
        if (!Array.isArray(policies)) throw new Error('Saved investment allocation policies are not a collection.');
        const validated = validateInvestmentAllocationCollections({ ...readInvestmentLedgerCollections(), investmentAllocationPolicies: policies });
        investmentAllocationStorageHealthy = true;
        return validated;
    } catch (error) {
        investmentAllocationStorageHealthy = false;
        showToast(error instanceof Error ? 'Investment allocation policies could not be validated and were left untouched: ' + error.message : 'Investment allocation policies could not be validated. Existing storage was left untouched.');
        return { investmentAllocationPolicies: [] };
    }
}

function persistInvestmentAllocationPolicies(policies) {
    const validated = validateInvestmentAllocationCollections({ ...readInvestmentLedgerCollections(), investmentAllocationPolicies: policies });
    if (!persistJson(localStorage, INVESTMENT_ALLOCATION_STORAGE_KEY, validated.investmentAllocationPolicies, 'Investment allocation policies')) throw new Error('Could not save investment allocation policies to browser storage.');
    investmentAllocationStorageHealthy = true;
    return validated;
}

function readInvestmentConcentrationPolicies() {
    try {
        noteCollectionBaseline(localStorage, INVESTMENT_CONCENTRATION_STORAGE_KEY);
        const policies = sharedWorkspaceSnapshot().read(INVESTMENT_CONCENTRATION_STORAGE_KEY, []);
        if (!Array.isArray(policies)) throw new Error('Saved investment concentration policies are not a collection.');
        const validated = validateInvestmentConcentrationCollections({ ...readInvestmentLedgerCollections(), investmentConcentrationPolicies: policies });
        investmentConcentrationStorageHealthy = true;
        return validated;
    } catch (error) {
        investmentConcentrationStorageHealthy = false;
        showToast(error instanceof Error ? 'Investment concentration policies could not be validated and were left untouched: ' + error.message : 'Investment concentration policies could not be validated. Existing storage was left untouched.');
        return { investmentConcentrationPolicies: [] };
    }
}

function persistInvestmentConcentrationPolicies(policies) {
    const validated = validateInvestmentConcentrationCollections({ ...readInvestmentLedgerCollections(), investmentConcentrationPolicies: policies });
    if (!persistJson(localStorage, INVESTMENT_CONCENTRATION_STORAGE_KEY, validated.investmentConcentrationPolicies, 'Investment concentration policies')) {
        throw new Error('Could not save investment concentration policies to browser storage.');
    }
    investmentConcentrationStorageHealthy = true;
    return validated;
}

function readInvestmentExposureClassifications() {
    try {
        noteCollectionBaseline(localStorage, INVESTMENT_EXPOSURE_STORAGE_KEY);
        const classifications = sharedWorkspaceSnapshot().read(INVESTMENT_EXPOSURE_STORAGE_KEY, []);
        if (!Array.isArray(classifications)) throw new Error('Saved investment exposure classifications are not a collection.');
        const ledger = readInvestmentLedgerCollections();
        if (!investmentStorageHealthy) throw new Error('Investment ledger storage could not be validated.');
        const validated = validateInvestmentExposureClassifications(classifications, { instruments: ledger.investmentInstruments });
        investmentExposureStorageHealthy = true;
        return { investmentExposureClassifications: validated };
    } catch (error) {
        investmentExposureStorageHealthy = false;
        showToast(error instanceof Error ? 'Investment exposure classifications could not be validated and were left untouched: ' + error.message : 'Investment exposure classifications could not be validated. Existing storage was left untouched.');
        return { investmentExposureClassifications: [] };
    }
}

function persistInvestmentExposureClassifications(classifications) {
    const ledger = readInvestmentLedgerCollections();
    const validated = validateInvestmentExposureClassifications(classifications, { instruments: ledger.investmentInstruments });
    if (!persistJson(localStorage, INVESTMENT_EXPOSURE_STORAGE_KEY, validated, 'Investment exposure classifications')) {
        throw new Error('Could not save investment exposure classifications to browser storage.');
    }
    investmentExposureStorageHealthy = true;
    return { investmentExposureClassifications: validated };
}

function readInvestmentExposurePolicies() {
    try {
        noteCollectionBaseline(localStorage, INVESTMENT_EXPOSURE_POLICY_STORAGE_KEY);
        const policies = sharedWorkspaceSnapshot().read(INVESTMENT_EXPOSURE_POLICY_STORAGE_KEY, []);
        if (!Array.isArray(policies)) throw new Error('Saved investment exposure policies are not a collection.');
        const ledger = readInvestmentLedgerCollections();
        const classifications = readInvestmentExposureClassifications();
        if (!investmentStorageHealthy || !investmentExposureStorageHealthy) throw new Error('Investment ledger or exposure classifications could not be validated.');
        const validated = validateInvestmentExposurePolicyCollections({
            ...ledger, ...classifications, investmentExposurePolicies: policies
        });
        investmentExposurePolicyStorageHealthy = true;
        return validated;
    } catch (error) {
        investmentExposurePolicyStorageHealthy = false;
        showToast(error instanceof Error ? 'Investment exposure policies could not be validated and were left untouched: ' + error.message : 'Investment exposure policies could not be validated. Existing storage was left untouched.');
        return { investmentExposurePolicies: [] };
    }
}

function persistInvestmentExposurePolicies(policies) {
    const ledger = readInvestmentLedgerCollections();
    const classifications = readInvestmentExposureClassifications();
    const validated = validateInvestmentExposurePolicyCollections({
        ...ledger, ...classifications, investmentExposurePolicies: policies
    });
    if (!persistJson(localStorage, INVESTMENT_EXPOSURE_POLICY_STORAGE_KEY, validated.investmentExposurePolicies, 'Investment exposure policies')) {
        throw new Error('Could not save investment exposure policies to browser storage.');
    }
    investmentExposurePolicyStorageHealthy = true;
    return validated;
}

function readInvestmentDrawdownSnapshots() {
    try {
        noteCollectionBaseline(localStorage, INVESTMENT_DRAWDOWN_SNAPSHOT_STORAGE_KEY);
        const snapshots = sharedWorkspaceSnapshot().read(INVESTMENT_DRAWDOWN_SNAPSHOT_STORAGE_KEY, []);
        if (!Array.isArray(snapshots)) throw new Error('Saved investment drawdown snapshots are not a collection.');
        const ledger = readInvestmentLedgerCollections();
        const cash = readInvestmentCashCollections();
        if (!investmentStorageHealthy || !investmentCashStorageHealthy) throw new Error('Investment ledger or cash ledger could not be validated.');
        const validated = validateInvestmentDrawdownSnapshots({ ...ledger, ...cash, investmentDrawdownSnapshots: snapshots });
        investmentDrawdownSnapshotStorageHealthy = true;
        return validated;
    } catch (error) {
        investmentDrawdownSnapshotStorageHealthy = false;
        showToast(error instanceof Error ? 'Investment drawdown snapshots could not be validated and were left untouched: ' + error.message : 'Investment drawdown snapshots could not be validated. Existing storage was left untouched.');
        return { investmentDrawdownSnapshots: [] };
    }
}

function persistInvestmentDrawdownSnapshots(snapshots, source = null) {
    const ledger = source ?? readInvestmentLedgerCollections();
    const cash = source ?? readInvestmentCashCollections();
    const validated = validateInvestmentDrawdownSnapshots({ ...ledger, ...cash, investmentDrawdownSnapshots: snapshots });
    if (!persistJson(localStorage, INVESTMENT_DRAWDOWN_SNAPSHOT_STORAGE_KEY, validated.investmentDrawdownSnapshots, 'Investment drawdown snapshots')) {
        throw new Error('Could not save investment drawdown snapshots to browser storage.');
    }
    investmentDrawdownSnapshotStorageHealthy = true;
    return validated;
}

function readInvestmentDrawdownCalendars() {
    try {
        noteCollectionBaseline(localStorage, INVESTMENT_DRAWDOWN_CALENDAR_STORAGE_KEY);
        const calendars = sharedWorkspaceSnapshot().read(INVESTMENT_DRAWDOWN_CALENDAR_STORAGE_KEY, []);
        if (!Array.isArray(calendars)) throw new Error('Saved investment drawdown calendars are not a collection.');
        const ledger = readInvestmentLedgerCollections();
        if (!investmentStorageHealthy) throw new Error('Investment ledger could not be validated.');
        const validated = validateInvestmentDrawdownCalendars({ ...ledger, investmentDrawdownCalendars: calendars });
        investmentDrawdownCalendarStorageHealthy = true;
        return validated;
    } catch (error) {
        investmentDrawdownCalendarStorageHealthy = false;
        showToast(error instanceof Error ? 'Investment drawdown calendars could not be validated and were left untouched: ' + error.message : 'Investment drawdown calendars could not be validated. Existing storage was left untouched.');
        return { investmentDrawdownCalendars: [] };
    }
}

function persistInvestmentDrawdownCalendars(calendars, source = null) {
    const ledger = source ?? readInvestmentLedgerCollections();
    const validated = validateInvestmentDrawdownCalendars({ ...ledger, investmentDrawdownCalendars: calendars });
    if (!persistJson(localStorage, INVESTMENT_DRAWDOWN_CALENDAR_STORAGE_KEY, validated.investmentDrawdownCalendars, 'Investment drawdown calendars')) {
        throw new Error('Could not save investment drawdown calendars to browser storage.');
    }
    investmentDrawdownCalendarStorageHealthy = true;
    return validated;
}

function readInvestmentStatementEvidence() {
    try {
        noteCollectionBaseline(localStorage, INVESTMENT_STATEMENT_EVIDENCE_STORAGE_KEY);
        const evidence = sharedWorkspaceSnapshot().read(INVESTMENT_STATEMENT_EVIDENCE_STORAGE_KEY, []);
        if (!Array.isArray(evidence)) throw new Error('Saved investment statement evidence is not a collection.');
        const ledger = readInvestmentLedgerCollections();
        if (!investmentStorageHealthy) throw new Error('Investment ledger could not be validated.');
        const validated = validateInvestmentStatementEvidence({ ...ledger, investmentStatementEvidence: evidence });
        investmentStatementEvidenceStorageHealthy = true;
        return validated;
    } catch (error) {
        investmentStatementEvidenceStorageHealthy = false;
        showToast(error instanceof Error ? 'Investment statement evidence could not be validated and was left untouched: ' + error.message : 'Investment statement evidence could not be validated. Existing storage was left untouched.');
        return { investmentStatementEvidence: [] };
    }
}

function persistInvestmentStatementEvidence(evidence, source = null) {
    const ledger = source ?? readInvestmentLedgerCollections();
    const validated = validateInvestmentStatementEvidence({ ...ledger, investmentStatementEvidence: evidence });
    if (!persistJson(localStorage, INVESTMENT_STATEMENT_EVIDENCE_STORAGE_KEY, validated.investmentStatementEvidence, 'Investment statement evidence')) {
        throw new Error('Could not save investment statement evidence to browser storage.');
    }
    investmentStatementEvidenceStorageHealthy = true;
    return validated;
}

function readFamilyRegistryCollections() {
    try {
        noteCollectionBaseline(localStorage, FAMILY_REGISTRY_STORAGE_KEY);
        const registry = sharedWorkspaceSnapshot().read(FAMILY_REGISTRY_STORAGE_KEY,
            { familyMembers: [], familyInstitutions: [], familyAccounts: [], familyManualHoldings: [], familyLiabilities: [] });
        const validated = validateFamilyRegistryCollections(registry);
        familyRegistryStorageHealthy = true;
        return validated;
    } catch (error) {
        familyRegistryStorageHealthy = false;
        showToast(error instanceof Error ? 'Family registry could not be validated and was left untouched: ' + error.message : 'Family registry could not be validated. Existing storage was left untouched.');
        return { familyMembers: [], familyInstitutions: [], familyAccounts: [], familyManualHoldings: [], familyLiabilities: [] };
    }
}

function persistFamilyRegistryCollections(registry) {
    const validated = validateFamilyRegistryCollections(registry);
    if (!persistJson(localStorage, FAMILY_REGISTRY_STORAGE_KEY, validated, 'Family registry')) {
        throw new Error('Could not save family registry to browser storage.');
    }
    familyRegistryStorageHealthy = true;
    return validated;
}

/**
 * Resolve the family registry for a workspace payload from the
 * canonical server family record, refreshing the browser mirror on
 * the current origin. The mirror alone is not canonical: it is
 * origin-scoped, so a mirror written before a server restart on a
 * new port is absent afterwards, while the server record and any
 * account links created on the new origin are present — assembling
 * the payload from the empty mirror then fails strict
 * dangling-reference validation for links whose family accounts
 * plainly exist. Liabilities are part of the server record; only a
 * record written before they entered it falls back to the mirror.
 * A missing server record (404) or an unreachable server
 * falls back to the mirror; a server error or an invalid record
 * fails closed rather than exporting a stale registry.
 */
async function resolveCanonicalFamilyRegistryCollections() {
    const mirrored = readFamilyRegistryCollections();
    if (!familyRegistryStorageHealthy) return mirrored;
    let response;
    try {
        response = await fetch('./api/v1/family-wealth', { headers: { Accept: 'application/json' } });
    } catch {
        return mirrored;
    }
    if (response.status === 404) return mirrored;
    if (!response.ok) {
        throw new Error(`The server family record could not be read (HTTP ${response.status}); the workspace payload was not assembled from a stale registry mirror.`);
    }
    let stored;
    try {
        stored = await response.json();
    } catch {
        throw new Error('The server family record could not be read; the workspace payload was not assembled from a stale registry mirror.');
    }
    const registry = familyRegistryCollectionsFromServerRecord(stored.record, mirrored);
    persistFamilyRegistryCollections(registry);
    return registry;
}

// Ledger collections (Mission 8, P0): import templates, the
// pending-review queue and the reconciliation history. They mirror
// in localStorage exactly like the family registry, so file exports,
// restores and database saves carry them. The three collections
// share one health flag: a failure in any of them pauses export and
// database save until a valid backup is restored.
function readLedgerImportTemplates() {
    try {
        noteCollectionBaseline(localStorage, LEDGER_IMPORT_TEMPLATES_STORAGE_KEY);
        const templates = sharedWorkspaceSnapshot().read(LEDGER_IMPORT_TEMPLATES_STORAGE_KEY, []);
        const validated = validateLedgerImportTemplates({ ledgerImportTemplates: templates });
        ledgerCollectionsStorageHealthy = true;
        return validated;
    } catch (error) {
        ledgerCollectionsStorageHealthy = false;
        showToast(error instanceof Error ? 'Ledger import templates could not be validated and were left untouched: ' + error.message : 'Ledger import templates could not be validated. Existing storage was left untouched.');
        return { ledgerImportTemplates: [] };
    }
}

function persistLedgerImportTemplates(collections) {
    const validated = validateLedgerImportTemplates(collections);
    if (!persistJson(localStorage, LEDGER_IMPORT_TEMPLATES_STORAGE_KEY, validated.ledgerImportTemplates, 'Ledger import templates')) {
        throw new Error('Could not save ledger import templates to browser storage.');
    }
    ledgerCollectionsStorageHealthy = true;
    return validated;
}

function readLedgerPendingReviewQueue() {
    try {
        noteCollectionBaseline(localStorage, LEDGER_PENDING_REVIEW_STORAGE_KEY);
        const items = sharedWorkspaceSnapshot().read(LEDGER_PENDING_REVIEW_STORAGE_KEY, []);
        const validated = validateLedgerPendingReviewQueue({ ledgerPendingReviewQueue: items });
        ledgerCollectionsStorageHealthy = true;
        return validated;
    } catch (error) {
        ledgerCollectionsStorageHealthy = false;
        showToast(error instanceof Error ? 'Ledger pending-review queue could not be validated and was left untouched: ' + error.message : 'Ledger pending-review queue could not be validated. Existing storage was left untouched.');
        return { ledgerPendingReviewQueue: [] };
    }
}

function persistLedgerPendingReviewQueue(collections) {
    const validated = validateLedgerPendingReviewQueue(collections);
    if (!persistJson(localStorage, LEDGER_PENDING_REVIEW_STORAGE_KEY, validated.ledgerPendingReviewQueue, 'Ledger pending-review queue')) {
        throw new Error('Could not save ledger pending-review queue to browser storage.');
    }
    ledgerCollectionsStorageHealthy = true;
    return validated;
}

function readLedgerReconciliationHistory() {
    try {
        noteCollectionBaseline(localStorage, LEDGER_RECONCILIATION_HISTORY_STORAGE_KEY);
        const entries = sharedWorkspaceSnapshot().read(LEDGER_RECONCILIATION_HISTORY_STORAGE_KEY, []);
        const validated = validateLedgerReconciliationHistory({ ledgerReconciliationHistory: entries });
        ledgerCollectionsStorageHealthy = true;
        return validated;
    } catch (error) {
        ledgerCollectionsStorageHealthy = false;
        showToast(error instanceof Error ? 'Ledger reconciliation history could not be validated and was left untouched: ' + error.message : 'Ledger reconciliation history could not be validated. Existing storage was left untouched.');
        return { ledgerReconciliationHistory: [] };
    }
}

function persistLedgerReconciliationHistory(collections) {
    const validated = validateLedgerReconciliationHistory(collections);
    if (!persistJson(localStorage, LEDGER_RECONCILIATION_HISTORY_STORAGE_KEY, validated.ledgerReconciliationHistory, 'Ledger reconciliation history')) {
        throw new Error('Could not save ledger reconciliation history to browser storage.');
    }
    ledgerCollectionsStorageHealthy = true;
    return validated;
}

// Account links (Mission 9, workstream D): the explicit join between
// ledger accounts and family accounts. They mirror in localStorage
// exactly like the other ledger collections, so file exports, restores
// and database saves carry them. Shape is validated here; references
// are validated by the backup validator (which has the registry and
// ledger collections) and at link time in the Account linking view.
function readAccountLinks() {
    try {
        noteCollectionBaseline(localStorage, ACCOUNT_LINKS_STORAGE_KEY);
        const links = sharedWorkspaceSnapshot().read(ACCOUNT_LINKS_STORAGE_KEY, []);
        validateAccountLinkCollection(links);
        ledgerCollectionsStorageHealthy = true;
        return { accountLinks: links };
    } catch (error) {
        ledgerCollectionsStorageHealthy = false;
        showToast(error instanceof Error ? 'Account links could not be validated and were left untouched: ' + error.message : 'Account links could not be validated. Existing storage was left untouched.');
        return { accountLinks: [] };
    }
}

function persistAccountLinks(collections) {
    const links = collections.accountLinks;
    validateAccountLinkCollection(links);
    if (!persistJson(localStorage, ACCOUNT_LINKS_STORAGE_KEY, links, 'Account links')) {
        throw new Error('Could not save account links to browser storage.');
    }
    ledgerCollectionsStorageHealthy = true;
    return { accountLinks: links };
}

/**
 * Resolve account links for a workspace payload from the canonical
 * server record merged with the browser mirror (Mission 9 sequence
 * 5). The mirror alone is origin-scoped, so links created before a
 * server restart on a new port are absent afterwards; the server
 * record alone could miss a link recorded locally while the server
 * was unreachable. The append-only merge keeps every tombstone and
 * transition from both sides and refuses divergent histories.
 * An unreachable server falls back to the mirror; a server error or
 * an invalid/divergent collection fails closed rather than
 * exporting a stale link set. The merged collection refreshes the
 * mirror on the current origin.
 */
async function resolveCanonicalAccountLinks() {
    const mirrored = readAccountLinks();
    if (!ledgerCollectionsStorageHealthy) return mirrored;
    let response;
    try {
        response = await fetch('./api/v1/account-links', { headers: { Accept: 'application/json' } });
    } catch {
        return mirrored;
    }
    if (!response.ok) {
        throw new Error(`The server account links could not be read (HTTP ${response.status}); the workspace payload was not assembled from a stale link mirror.`);
    }
    let stored;
    try {
        stored = await response.json();
    } catch {
        throw new Error('The server account links could not be read; the workspace payload was not assembled from a stale link mirror.');
    }
    const merged = mergeAccountLinkCollections(mirrored.accountLinks, stored.accountLinks ?? []);
    return persistAccountLinks({ accountLinks: merged });
}

// Mission 9 (C1): corporate-action evidence reader/writer, mirroring
// the pending-review queue. The workspace module owns the UI; these
// functions wire the collection into export, database save and
// restore, so a backup round-trip preserves the evidence exactly.
function readInvestmentCorporateActions() {
    try {
        noteCollectionBaseline(localStorage, INVESTMENT_CORPORATE_ACTIONS_STORAGE_KEY);
        const records = sharedWorkspaceSnapshot().read(INVESTMENT_CORPORATE_ACTIONS_STORAGE_KEY, []);
        const validated = validateInvestmentCorporateActions({ investmentCorporateActions: records });
        ledgerCollectionsStorageHealthy = true;
        return validated;
    } catch (error) {
        ledgerCollectionsStorageHealthy = false;
        showToast(error instanceof Error ? 'Corporate-action evidence could not be validated and was left untouched: ' + error.message : 'Corporate-action evidence could not be validated. Existing storage was left untouched.');
        return { investmentCorporateActions: [] };
    }
}

function persistInvestmentCorporateActions(collections) {
    const validated = validateInvestmentCorporateActions(collections);
    if (!persistJson(localStorage, INVESTMENT_CORPORATE_ACTIONS_STORAGE_KEY, validated.investmentCorporateActions, 'Investment corporate actions')) {
        throw new Error('Could not save corporate-action evidence to browser storage.');
    }
    ledgerCollectionsStorageHealthy = true;
    return validated;
}

/**
 * Hydrate absent ledger mirrors from the server, one collection at
 * a time. A collection hydrates only when its own mirror is absent;
 * a present mirror is never overwritten, and a collection whose
 * persist fails neither blocks nor wipes the others — the failure
 * is named, and export and database save pause until valid data is
 * restored. (Mission 9, C1: corporate-action evidence hydrates
 * through the same per-collection path, from the collections
 * endpoint the server already serves.)
 */
async function hydrateLedgerCollectionsFromDatabase() {
    if (workspace !== 'private' || !isPrivateWorkspaceAllowed(window.location.hostname)) return;
    // Never write mirrors while a restore preview/import is in
    // flight: the preview baselines every guarded collection and
    // refuses on any change while confirming, so hydration landing
    // mid-preview (refreshDatabaseStatus runs concurrently with
    // the SQLite restore preview) would false-refuse the restore
    // as a cross-tab change. The restore itself lands the mirrors.
    if (restoreImportInProgress) return;
    let absent;
    try {
        absent = {
            templates: localStorage.getItem(LEDGER_IMPORT_TEMPLATES_STORAGE_KEY) === null,
            pendingReview: localStorage.getItem(LEDGER_PENDING_REVIEW_STORAGE_KEY) === null,
            reconciliationHistory: localStorage.getItem(LEDGER_RECONCILIATION_HISTORY_STORAGE_KEY) === null,
            corporateActions: localStorage.getItem(INVESTMENT_CORPORATE_ACTIONS_STORAGE_KEY) === null,
            // Mission 9 sequence 8 hydration parity: the remaining
            // server-authoritative ledger collections hydrate absent
            // mirrors the same way instead of reading as empty.
            correctionProposals: localStorage.getItem(LEDGER_CORRECTION_PROPOSALS_STORAGE_NAMESPACE) === null,
            reconciliationFindings: localStorage.getItem(LEDGER_RECONCILIATION_FINDINGS_STORAGE_NAMESPACE) === null,
            importOutcomes: localStorage.getItem(INVESTMENT_LEDGER_IMPORT_OUTCOMES_STORAGE_KEY) === null,
            importSessions: localStorage.getItem(INVESTMENT_LEDGER_IMPORT_SESSIONS_STORAGE_KEY) === null,
            reconciliationRuns: localStorage.getItem(LEDGER_RECONCILIATION_RUNS_STORAGE_NAMESPACE) === null,
            findingEvidence: localStorage.getItem(LEDGER_FINDING_EVIDENCE_STORAGE_NAMESPACE) === null,
        };
    } catch { return; }
    if (!Object.values(absent).some(Boolean)) return;
    // Wave N1: baseline the absent mirrors (null) before the async
    // fetch, so a collection created in another tab meanwhile is
    // not overwritten by hydration of the server copy.
    for (const [flag, key] of [
        ['templates', LEDGER_IMPORT_TEMPLATES_STORAGE_KEY],
        ['pendingReview', LEDGER_PENDING_REVIEW_STORAGE_KEY],
        ['reconciliationHistory', LEDGER_RECONCILIATION_HISTORY_STORAGE_KEY],
        ['corporateActions', INVESTMENT_CORPORATE_ACTIONS_STORAGE_KEY],
        ['correctionProposals', LEDGER_CORRECTION_PROPOSALS_STORAGE_NAMESPACE],
        ['reconciliationFindings', LEDGER_RECONCILIATION_FINDINGS_STORAGE_NAMESPACE],
        ['importOutcomes', INVESTMENT_LEDGER_IMPORT_OUTCOMES_STORAGE_KEY],
        ['importSessions', INVESTMENT_LEDGER_IMPORT_SESSIONS_STORAGE_KEY],
        ['reconciliationRuns', LEDGER_RECONCILIATION_RUNS_STORAGE_NAMESPACE],
        ['findingEvidence', LEDGER_FINDING_EVIDENCE_STORAGE_NAMESPACE],
    ]) {
        if (absent[flag]) noteCollectionBaseline(localStorage, key, null);
    }
    const failures = [];
    try {
        const response = await fetch('./api/v1/ledger/collections', { headers: { Accept: 'application/json' } });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Ledger collections could not be loaded from SQLite.');
        if (restoreImportInProgress) return;
        const hydrate = (name, persist, value) => {
            try {
                persist(value);
            } catch (error) {
                failures.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
            }
        };
        if (absent.templates) hydrate('ledger import templates', (value) => persistLedgerImportTemplates({ ledgerImportTemplates: value }), result.templates ?? []);
        if (absent.pendingReview) hydrate('pending review', (value) => persistLedgerPendingReviewQueue({ ledgerPendingReviewQueue: value }), result.pendingReviewItems ?? []);
        if (absent.reconciliationHistory) hydrate('reconciliation history', (value) => persistLedgerReconciliationHistory({ ledgerReconciliationHistory: value }), result.reconciliationEntries ?? []);
        if (absent.corporateActions) hydrate('corporate-action evidence', (value) => persistInvestmentCorporateActions({ investmentCorporateActions: value }), result.investmentCorporateActions ?? []);
        if (absent.correctionProposals || absent.reconciliationFindings || absent.importOutcomes || absent.importSessions || absent.reconciliationRuns || absent.findingEvidence) {
            hydrate('ledger workspace collections', (value) => persistLedgerWorkspaceCollections(localStorage, value), {
                ...readLedgerWorkspaceCollections(localStorage),
                ...(absent.correctionProposals ? { ledgerCorrectionProposals: result.ledgerCorrectionProposals ?? [] } : {}),
                ...(absent.reconciliationFindings ? { ledgerReconciliationFindings: result.ledgerReconciliationFindings ?? [] } : {}),
                ...(absent.importOutcomes ? { investmentLedgerImportOutcomes: result.investmentLedgerImportOutcomes ?? [] } : {}),
                ...(absent.importSessions ? { investmentLedgerImportSessions: result.investmentLedgerImportSessions ?? [] } : {}),
                ...(absent.reconciliationRuns ? { ledgerReconciliationRuns: result.ledgerReconciliationRuns ?? [] } : {}),
                ...(absent.findingEvidence && result.ledgerFindingEvidence !== undefined ? { ledgerFindingEvidence: result.ledgerFindingEvidence } : {}),
            });
        }
    } catch (error) {
        failures.push(error instanceof Error ? error.message : String(error));
    }
    if (failures.length > 0) {
        ledgerCollectionsStorageHealthy = false;
        showToast('Ledger collections could not be loaded from SQLite; export and database save are paused. ' + failures.join('; '));
    } else {
        ledgerCollectionsStorageHealthy = true;
    }
}

function switchWorkspace(nextWorkspace) {
    workspace = nextWorkspace;
    // Remember the choice so a returning owner lands on their own
    // data, not the sample workspace. Restore is fail-closed: a
    // stored 'private' is honoured only on a loopback host (see
    // startup below), never on the hosted demo.
    try { localStorage.setItem(WORKSPACE_CHOICE_NAMESPACE, workspace); } catch { /* choice simply will not persist */ }
    records = workspace === 'demo' ? structuredClone(demoRecords) : readPrivateRecords();
    if (workspace === 'private') { readInvestmentLedgerCollections(); readInvestmentCashCollections(); readInvestmentAllocationPolicies(); readInvestmentConcentrationPolicies(); readInvestmentExposureClassifications(); readInvestmentExposurePolicies(); readInvestmentDrawdownSnapshots(); readInvestmentDrawdownCalendars(); readInvestmentStatementEvidence(); readFamilyRegistryCollections(); readLedgerImportTemplates(); readLedgerPendingReviewQueue(); readLedgerReconciliationHistory(); readAccountLinks(); }
    else { investmentStorageHealthy = true; investmentAllocationStorageHealthy = true; investmentConcentrationStorageHealthy = true; investmentExposureStorageHealthy = true; investmentExposurePolicyStorageHealthy = true; investmentDrawdownSnapshotStorageHealthy = true; investmentDrawdownCalendarStorageHealthy = true; investmentStatementEvidenceStorageHealthy = true; familyRegistryStorageHealthy = true; ledgerCollectionsStorageHealthy = true; }
    loadSavedGoals();
    $('#workspace-label').textContent = workspace === 'demo' ? 'SAMPLE WORKSPACE' : 'PRIVATE WORKSPACE';
    $('#sample-notice').hidden = workspace !== 'demo';
    $('#switch-demo-button').hidden = workspace !== 'private' || !isPrivateWorkspaceAllowed(window.location.hostname);
    $('#switch-private-button').textContent = isPrivateWorkspaceAllowed(window.location.hostname) ? 'Use my data →' : 'Use locally →';
    render();
    // The unscoped announcement renders calendar/snapshot/period
    // through the app listener below; rendering them here too
    // double-rendered every workspace switch (Wave P2). The
    // report workspace is the exception in private mode: the
    // listener only invalidates it there, so render once after
    // the announcement to enable its controls for the new
    // workspace (in demo mode the listener already rendered it).
    window.dispatchEvent(new Event('pfo:workspace-updated'));
    if (workspace === 'private') drawdownReportWorkspace?.render();
}


function readHistoricalSnapshots() {
    try {
        noteCollectionBaseline(localStorage, HISTORICAL_STORAGE_KEY);
        const parsed = sharedWorkspaceSnapshot().read(HISTORICAL_STORAGE_KEY, []);
        historicalStorageHealthy = true;
        return validateHistoricalSnapshots(parsed, CURRENCY);
    } catch {
        historicalStorageHealthy = false;
        return null;
    }
}


// Mission R Day 9 (slice A): home wealth-trajectory visualisation.
// Built with DOM APIs and textContent only (no new innerHTML sink).
// Data is the already-validated historical-snapshot summary; the
// caller states the source so sample/unavailable history is
// disclosed, never presented as the household's real trajectory.
function renderWealthTrajectory(summary, { sourceLabel, unavailableReason = null }) {
    const container = $('#wealth-trajectory-content');
    $('#wealth-trajectory-source').textContent = sourceLabel;
    container.replaceChildren();
    const fmtDate = (value) => new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'UTC' })
        .format(new Date(value + 'T00:00:00Z'));
    const emptyState = (heading, copy) => {
        const paragraph = document.createElement('p');
        paragraph.className = 'wealth-trajectory-empty';
        const strong = document.createElement('strong');
        strong.textContent = heading;
        paragraph.append(strong, document.createTextNode(' ' + copy));
        container.append(paragraph);
    };
    if (unavailableReason) {
        emptyState('Trajectory unavailable.', unavailableReason);
        return;
    }
    const trajectory = buildWealthTrajectory(summary);
    if (trajectory.state === 'unavailable') {
        emptyState('Trajectory unavailable.', trajectory.reason + ' No chart is shown rather than guessing.');
        return;
    }
    if (trajectory.state === 'empty') {
        emptyState('No recorded snapshots yet.',
            'Capture a dated snapshot in History and your net-worth trajectory will appear here — nothing is estimated or filled in.');
        return;
    }
    if (trajectory.state === 'single') {
        emptyState('One recorded snapshot so far.',
            'Net worth was ' + money(trajectory.latest.netWorth) + ' on ' + fmtDate(trajectory.latest.date)
            + '. Capture another dated snapshot to see a trajectory; a single point is not drawn as a trend.');
        return;
    }
    const stats = document.createElement('div');
    stats.className = 'wealth-trajectory-stats';
    const changeText = (trajectory.change >= 0 ? '+' : '−') + money(Math.abs(trajectory.change))
        + (trajectory.changePercent === null ? '' : ' (' + (trajectory.changePercent >= 0 ? '+' : '−')
            + number(Math.abs(trajectory.changePercent)) + '%)');
    for (const [label, value] of [
        ['First recorded · ' + fmtDate(trajectory.first.date), money(trajectory.first.netWorth)],
        ['Latest recorded · ' + fmtDate(trajectory.latest.date), money(trajectory.latest.netWorth)],
        ['Change across ' + trajectory.points.length + ' snapshots', changeText]
    ]) {
        const stat = document.createElement('div');
        stat.className = 'wealth-trajectory-stat';
        const statLabel = document.createElement('span');
        statLabel.textContent = label;
        const statValue = document.createElement('strong');
        statValue.textContent = value;
        stat.append(statLabel, statValue);
        stats.append(stat);
    }
    const svgNs = 'http://www.w3.org/2000/svg';
    const chart = document.createElementNS(svgNs, 'svg');
    chart.setAttribute('class', 'wealth-trajectory-chart');
    chart.setAttribute('viewBox', '0 0 100 100');
    chart.setAttribute('preserveAspectRatio', 'none');
    chart.setAttribute('role', 'img');
    chart.setAttribute('aria-label', 'Wealth trajectory chart: net worth from '
        + money(trajectory.first.netWorth) + ' on ' + fmtDate(trajectory.first.date)
        + ' to ' + money(trajectory.latest.netWorth) + ' on ' + fmtDate(trajectory.latest.date)
        + ' across ' + trajectory.points.length + ' recorded snapshots.');
    for (const gridY of [8, 50, 92]) {
        const grid = document.createElementNS(svgNs, 'line');
        grid.setAttribute('x1', '0'); grid.setAttribute('x2', '100');
        grid.setAttribute('y1', String(gridY)); grid.setAttribute('y2', String(gridY));
        grid.setAttribute('class', 'wealth-trajectory-gridline');
        chart.append(grid);
    }
    if (trajectory.zeroY !== null) {
        const zero = document.createElementNS(svgNs, 'line');
        zero.setAttribute('x1', '0'); zero.setAttribute('x2', '100');
        zero.setAttribute('y1', trajectory.zeroY.toFixed(2));
        zero.setAttribute('y2', trajectory.zeroY.toFixed(2));
        zero.setAttribute('class', 'wealth-trajectory-zeroline');
        chart.append(zero);
    }
    const line = document.createElementNS(svgNs, 'polyline');
    line.setAttribute('points', trajectory.polyline);
    line.setAttribute('class', 'wealth-trajectory-line');
    chart.append(line);
    for (const point of trajectory.points) {
        // Zero-length round-capped strokes stay circular under
        // preserveAspectRatio="none"; <circle> would distort.
        const dot = document.createElementNS(svgNs, 'line');
        dot.setAttribute('x1', point.x.toFixed(2)); dot.setAttribute('x2', point.x.toFixed(2));
        dot.setAttribute('y1', point.y.toFixed(2)); dot.setAttribute('y2', point.y.toFixed(2));
        dot.setAttribute('class', 'wealth-trajectory-dot');
        chart.append(dot);
    }
    const axis = document.createElement('div');
    axis.className = 'wealth-trajectory-axis';
    const axisStart = document.createElement('span');
    axisStart.textContent = fmtDate(trajectory.first.date);
    const axisEnd = document.createElement('span');
    axisEnd.textContent = fmtDate(trajectory.latest.date);
    axis.append(axisStart, axisEnd);
    const pointList = document.createElement('ul');
    pointList.className = 'sr-only';
    for (const point of trajectory.points) {
        const item = document.createElement('li');
        item.textContent = fmtDate(point.date) + ': net worth ' + money(point.netWorth);
        pointList.append(item);
    }
    container.append(stats, chart, axis, pointList);
}

function renderHistoricalSnapshots() {
    const body = $('#historical-snapshot-rows');
    const empty = $('#historical-snapshots-empty');
    const error = $('#historical-snapshots-error');
    const captureForm = $('#historical-snapshot-form');
    const canCapture = workspace === 'private' && isPrivateWorkspaceAllowed(window.location.hostname)
        && privateStorageHealthy && historicalStorageHealthy;
    $('#historical-snapshot-date').disabled = !canCapture;
    $('#capture-historical-snapshot-button').disabled = !canCapture;
    const showDevelopmentFixture = workspace === 'demo' && isPrivateWorkspaceAllowed(window.location.hostname);
    $('#historical-demo-note').hidden = !showDevelopmentFixture;
    $('#historical-snapshots-source').textContent = showDevelopmentFixture
        ? 'Fictional development fixture · not saved'
        : workspace === 'demo' ? 'Sample history disabled outside local development' : 'Saved locally in this browser';
    body.replaceChildren();
    error.hidden = true;
    let snapshots = [];
    if (showDevelopmentFixture) {
        snapshots = validateHistoricalSnapshots(demoHistoricalSnapshots, CURRENCY);
    } else if (workspace === 'demo') {
        snapshots = [];
    } else if (!isPrivateWorkspaceAllowed(window.location.hostname)) {
        error.textContent = 'Private history is disabled outside the loopback-only dashboard.';
        error.hidden = false;
    } else {
        snapshots = readHistoricalSnapshots() ?? [];
        if (!historicalStorageHealthy) {
            error.textContent = 'Saved history could not be validated. Existing data was left untouched; capture is paused until valid history is restored.';
            error.hidden = false;
        }
    }
    const summary = summarizeHistoricalSnapshots(snapshots, CURRENCY);
    renderWealthTrajectory(summary, showDevelopmentFixture
        ? { sourceLabel: 'Fictional sample history · not saved' }
        : workspace === 'demo'
            ? { sourceLabel: 'Sample history unavailable here', unavailableReason: 'Historical development fixtures are available only in the local development workspace, so no trajectory is shown.' }
            : !isPrivateWorkspaceAllowed(window.location.hostname)
                ? { sourceLabel: 'Private history unavailable here', unavailableReason: 'Private history is disabled outside the loopback-only dashboard, so no trajectory is shown.' }
                : !historicalStorageHealthy
                    ? { sourceLabel: 'Saved history needs attention', unavailableReason: 'Saved history could not be validated and was left untouched, so no trajectory is shown until valid history is restored.' }
                    : { sourceLabel: 'Saved snapshots · this device' });
    const trend = $('#historical-net-worth-chart');
    const trendEmpty = $('#historical-trend-empty');
    trend.replaceChildren();
    trendEmpty.hidden = summary.length > 0;
    const maxAbsoluteNetWorth = Math.max(1, ...summary.map((point) => Math.abs(point.netWorth)));
    const trendDate = (value) => new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'UTC' })
        .format(new Date(value + 'T00:00:00Z'));
    for (const point of summary) {
        const item = document.createElement('li');
        item.className = 'historical-trend-point';
        const heading = document.createElement('div');
        heading.className = 'historical-trend-point-heading';
        const date = document.createElement('span');
        date.textContent = trendDate(point.date);
        const value = document.createElement('strong');
        value.textContent = money(point.netWorth);
        heading.append(date, value);
        const track = document.createElement('div');
        track.className = 'historical-trend-track';
        track.setAttribute('aria-hidden', 'true');
        const bar = document.createElement('span');
        bar.className = point.netWorth < 0 ? 'historical-trend-bar negative' : 'historical-trend-bar';
        bar.style.width = Math.max(2, Math.abs(point.netWorth) / maxAbsoluteNetWorth * 100) + '%';
        track.append(bar);
        item.append(heading, track);
        trend.append(item);
    }
    empty.hidden = summary.length > 0;
    empty.textContent = workspace === 'demo'
        ? (showDevelopmentFixture ? 'The development fixture has no dated snapshots.' : 'Historical development fixtures are available only in the local development workspace.')
        : 'No historical snapshots yet. Choose a valuation date and capture your current balance sheet.';
    const fmtDate = (value) => new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'UTC' })
        .format(new Date(value + 'T00:00:00Z'));
    for (const point of [...summary].reverse()) {
        const row = document.createElement('tr');
        const values = [fmtDate(point.date), String(point.recordCount), money(point.assets), money(point.liabilities),
            money(point.netWorth), point.netWorthChange === null ? '—' : (point.netWorthChange >= 0 ? '+' : '−') + money(Math.abs(point.netWorthChange)),
            point.netWorthChangePercent === null ? '—' : number(point.netWorthChangePercent) + '%'];
        values.forEach((value, index) => {
            const cell = document.createElement('td');
            cell.textContent = value;
            if (index > 0) cell.className = 'align-right';
            row.append(cell);
        });
        const detailsCell = document.createElement('td');
        const detailsButton = document.createElement('button');
        detailsButton.className = 'button button-secondary button-small';
        detailsButton.type = 'button';
        detailsButton.textContent = 'View details';
        detailsButton.setAttribute('aria-label', 'View details for ' + fmtDate(point.date));
        detailsButton.dataset.historyDetails = point.date;
        detailsButton.addEventListener('click', () => renderHistoricalSnapshotDetails(
            snapshots.find((snapshot) => snapshot.date === point.date), detailsButton
        ));
        detailsCell.append(detailsButton);
        if (workspace === 'private' && isPrivateWorkspaceAllowed(window.location.hostname)) {
            const removeButton = document.createElement('button');
            removeButton.className = 'button button-secondary button-small historical-snapshot-remove';
            removeButton.type = 'button';
            removeButton.textContent = 'Remove';
            removeButton.setAttribute('aria-label', 'Remove snapshot for ' + fmtDate(point.date));
            removeButton.dataset.historyRemove = point.date;
            removeButton.addEventListener('click', () => { void removeHistoricalSnapshotFromHistory(point.date); });
            detailsCell.append(removeButton);
        }
        row.append(detailsCell);
        body.append(row);
    }
    const captureAllowedAfterValidation = workspace === 'private' && isPrivateWorkspaceAllowed(window.location.hostname)
        && privateStorageHealthy && historicalStorageHealthy;
    $('#historical-snapshot-date').disabled = !captureAllowedAfterValidation;
    $('#capture-historical-snapshot-button').disabled = !captureAllowedAfterValidation;
    captureForm.hidden = workspace !== 'private' || !isPrivateWorkspaceAllowed(window.location.hostname);
}

let lastHistoricalDetailsTrigger = null;

function renderHistoricalSnapshotDetails(snapshot, trigger) {
    if (!snapshot) return;
    lastHistoricalDetailsTrigger = trigger;
    const panel = $('#historical-snapshot-detail');
    const heading = $('#historical-snapshot-detail-heading');
    const totals = $('#historical-snapshot-detail-totals');
    const categoryRows = $('#historical-snapshot-category-rows');
    const recordRows = $('#historical-snapshot-record-rows');
    const dateLabel = new Intl.DateTimeFormat('en-IN', { dateStyle: 'long', timeZone: 'UTC' })
        .format(new Date(snapshot.date + 'T00:00:00Z'));
    heading.textContent = 'Valuation date · ' + dateLabel;
    totals.replaceChildren();
    for (const [label, value] of [
        ['Assets', snapshot.totals.assets],
        ['Liabilities', snapshot.totals.liabilities],
        ['Net worth', snapshot.totals.netWorth]
    ]) {
        const card = document.createElement('article');
        const name = document.createElement('span');
        name.textContent = label;
        const amount = document.createElement('strong');
        amount.textContent = money(value);
        card.append(name, amount);
        totals.append(card);
    }
    const categories = new Map();
    for (const record of snapshot.records) {
        const key = JSON.stringify([record.type, record.category]);
        categories.set(key, (categories.get(key) || 0) + record.value);
    }
    categoryRows.replaceChildren();
    const sortedCategories = [...categories.entries()].sort(([a], [b]) => a.localeCompare(b, 'en'));
    for (const [key, amount] of sortedCategories) {
        const [type, category] = JSON.parse(key);
        const row = document.createElement('tr');
        for (const value of [type === 'asset' ? 'Asset' : 'Liability', category, money(amount)]) {
            const cell = document.createElement('td');
            cell.textContent = value;
            row.append(cell);
        }
        row.lastElementChild.className = 'align-right';
        categoryRows.append(row);
    }
    if (sortedCategories.length === 0) {
        const row = document.createElement('tr');
        const cell = document.createElement('td');
        cell.colSpan = 3;
        cell.textContent = 'No records were captured in this snapshot.';
        row.append(cell);
        categoryRows.append(row);
    }
    recordRows.replaceChildren();
    for (const record of snapshot.records) {
        const row = document.createElement('tr');
        for (const value of [record.name, record.category, record.type === 'asset' ? 'Asset' : 'Liability', money(record.value)]) {
            const cell = document.createElement('td');
            cell.textContent = value;
            row.append(cell);
        }
        row.lastElementChild.className = 'align-right';
        recordRows.append(row);
    }
    if (snapshot.records.length === 0) {
        const row = document.createElement('tr');
        const cell = document.createElement('td');
        cell.colSpan = 4;
        cell.textContent = 'No financial records were present on this valuation date.';
        row.append(cell);
        recordRows.append(row);
    }
    panel.hidden = false;
    heading.focus();
    panel.scrollIntoView({ behavior: 'auto', block: 'nearest' });
}

function closeHistoricalSnapshotDetails() {
    $('#historical-snapshot-detail').hidden = true;
    if (lastHistoricalDetailsTrigger?.isConnected) lastHistoricalDetailsTrigger.focus();
    lastHistoricalDetailsTrigger = null;
}

async function removeHistoricalSnapshotFromHistory(date) {
    if (workspace !== 'private' || !isPrivateWorkspaceAllowed(window.location.hostname)) {
        showLocalWorkspaceRequired();
        return;
    }
    if (!historicalStorageHealthy) {
        showToast('Snapshot removal is paused because saved history could not be validated. Existing data was left untouched.');
        return;
    }
    // Wave O2: baseline the stored history before confirming; the
    // fresh read after the dialog would otherwise re-baseline and
    // remove a same-date snapshot another tab replaced meanwhile.
    const historyBaseline = localStorage.getItem(HISTORICAL_STORAGE_KEY);
    const dateLabel = new Intl.DateTimeFormat('en-IN', { dateStyle: 'long', timeZone: 'UTC' })
        .format(new Date(date + 'T00:00:00Z'));
    const confirmed = await confirmDestructive(
        'Remove the historical snapshot for ' + dateLabel + ' from this browser? This does not change current financial records. ' +
        'The removal cannot be undone here; export a full workspace backup first if you may need this snapshot later.',
        { title: 'Remove historical snapshot', confirmLabel: 'Remove snapshot', armedLabel: 'Confirm removal — click again within 15 seconds' },
    );
    if (!confirmed) {
        showToast('Historical snapshot removal cancelled.');
        return;
    }
    if (workspace !== 'private' || !historicalStorageHealthy) {
        showToast('Snapshot removal is paused because the workspace changed while confirming. Existing data was left untouched.');
        return;
    }
    try {
        if (localStorage.getItem(HISTORICAL_STORAGE_KEY) !== historyBaseline) {
            throw new Error('Saved history changed in another tab while confirming, so nothing was removed. Reload the dashboard and remove the snapshot again if still intended.');
        }
        const existing = readHistoricalSnapshots();
        if (existing === null) throw new Error('Saved history could not be validated; nothing was changed.');
        const next = removeHistoricalSnapshot({ snapshots: existing, date, currency: CURRENCY });
        if (!persistJson(localStorage, HISTORICAL_STORAGE_KEY, next, 'Historical snapshots')) {
            throw new Error('Could not save the removal. Your previous saved history was left unchanged.');
        }
        historicalStorageHealthy = true;
        announceWorkspaceUpdated(window, [HISTORICAL_STORAGE_KEY]);
        $('#historical-snapshot-detail').hidden = true;
        lastHistoricalDetailsTrigger = null;
        renderHistoricalSnapshots();
        $('#historical-snapshots-heading').focus();
        showToast('Historical snapshot removed for ' + date + '. Current financial records were not changed.');
    } catch (error) {
        showToast(error instanceof Error ? error.message : 'Could not remove the historical snapshot.');
    }
}

function captureCurrentHistoricalSnapshot(event) {
    event.preventDefault();
    if (workspace !== 'private' || !isPrivateWorkspaceAllowed(window.location.hostname)) {
        showLocalWorkspaceRequired();
        return;
    }
    if (!privateStorageHealthy || !historicalStorageHealthy) {
        showToast('Snapshot capture is paused because current records or saved history could not be validated.');
        return;
    }
    try {
        // Wave O2: the snapshot is captured from in-memory records;
        // if they diverged from storage (another tab), capturing
        // would silently record stale values as history.
        assertCollectionUnchanged(localStorage, STORAGE_KEY, 'Financial records');
        const existing = readHistoricalSnapshots();
        if (existing === null) throw new Error('Saved history could not be validated; nothing was changed.');
        const date = $('#historical-snapshot-date').value;
        const next = captureHistoricalSnapshot({ records, date, currency: CURRENCY, existingSnapshots: existing });
        if (!persistJson(localStorage, HISTORICAL_STORAGE_KEY, next, 'Historical snapshots')) {
            throw new Error('Could not save the snapshot locally. Existing history was not intentionally replaced; check browser storage availability.');
        }
        historicalStorageHealthy = true;
        renderHistoricalSnapshots();
        announceWorkspaceUpdated(window, [HISTORICAL_STORAGE_KEY]);
        showToast('Historical snapshot saved for ' + date + '.');
    } catch (error) {
        showToast(error instanceof Error ? error.message : 'Could not capture the historical snapshot.');
    }
}

function exportHistoricalSnapshotsHtml() {
    let snapshots;
    if (!isPrivateWorkspaceAllowed(window.location.hostname)) {
        showLocalWorkspaceRequired();
        return;
    }
    if (workspace === 'demo') {
        snapshots = validateHistoricalSnapshots(demoHistoricalSnapshots, CURRENCY);
    } else {
        snapshots = readHistoricalSnapshots();
        if (snapshots === null) {
            showToast('Saved history could not be validated. Nothing was exported.');
            return;
        }
    }
    try {
        const report = renderHistoricalSnapshotsReportHtml({
            snapshots, currency: CURRENCY, generatedAt: new Date().toISOString()
        });
        const blob = new Blob([report], { type: 'text/html;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = workspace === 'demo'
            ? 'pfo-os-sample-historical-net-worth.html' : 'pfo-os-historical-net-worth.html';
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast(workspace === 'demo'
            ? 'Exported fictional development history report.' : 'Exported saved historical net worth report.');
    } catch (error) {
        showToast(error instanceof Error ? error.message : 'Could not create historical net worth report.');
    }
}

function exportHistoricalSnapshotsCsv() {
    let snapshots;
    if (workspace === 'demo') {
        if (!isPrivateWorkspaceAllowed(window.location.hostname)) {
            showLocalWorkspaceRequired();
            return;
        }
        snapshots = validateHistoricalSnapshots(demoHistoricalSnapshots, CURRENCY);
    }
    else {
        if (!isPrivateWorkspaceAllowed(window.location.hostname)) {
            showLocalWorkspaceRequired();
            return;
        }
        snapshots = readHistoricalSnapshots();
        if (snapshots === null) {
            showToast('Saved history could not be validated. Nothing was exported.');
            return;
        }
    }
    const points = summarizeHistoricalSnapshots(snapshots, CURRENCY);
    const rows = [
        ['valuation_date', 'currency', 'record_count', 'assets', 'liabilities', 'net_worth', 'net_worth_change', 'net_worth_change_percent'],
        ...points.map((point) => [point.date, point.currency, point.recordCount, point.assets, point.liabilities,
            point.netWorth, point.netWorthChange ?? '', point.netWorthChangePercent ?? ''])
    ];
    const csv = rows.map((row) => row.map((value) => '"' + String(value ?? '').replaceAll('"', '""') + '"').join(',')).join('\r\n') + '\r\n';
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = workspace === 'demo' ? 'pfo-os-sample-historical-snapshots.csv' : 'pfo-os-historical-snapshots.csv';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(workspace === 'demo' ? 'Exported fictional development history.' : 'Exported saved historical snapshots.');
}

function totals() {
    return calculateFinancialTotals(records);
}

function renderFinancialHealth() {
    const status = $('#financial-health-status');
    const body = $('#financial-health-metrics');
    const note = $('#financial-health-note');
    body.replaceChildren();
    const showUnavailable = (message) => {
        status.textContent = 'Unavailable';
        note.textContent = message;
        body.innerHTML = '<p class="financial-health-empty">No combined summary is shown until the required local data can be validated.</p>';
    };
    if (!isPrivateWorkspaceAllowed(window.location.hostname)) {
        showUnavailable('This summary is disabled outside a trusted local dashboard.');
        return;
    }
    if (workspace !== 'private') {
        status.textContent = 'Sample workspace';
        note.textContent = 'Switch to your private workspace to summarize your saved financial records.';
        body.innerHTML = '<p class="financial-health-empty">Your saved financial data is not read while the sample workspace is active.</p>';
        return;
    }
    if (!privateStorageHealthy || !goalsStorageHealthy) {
        showUnavailable('Financial records or saved goals could not be validated. Existing data has been left untouched.');
        return;
    }
    try {
        const entries = validateCashFlowEntries(sharedWorkspaceSnapshot().read(CASH_FLOW_STORAGE_KEY, []));
        const budgets = sharedWorkspaceSnapshot().read(CASH_FLOW_BUDGETS_STORAGE_KEY, []);
        if (!Array.isArray(budgets)) throw new Error('Saved budget data is not a valid list.');
        const budgetKeys = new Set();
        for (const budget of budgets) {
            if (!budget || typeof budget.month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(budget.month)
                || typeof budget.category !== 'string' || !budget.category.trim()
                || typeof budget.amount !== 'number' || !Number.isFinite(budget.amount) || budget.amount <= 0) {
                throw new Error('Saved budget data failed validation.');
            }
            const key = budget.month + '|' + budget.category.trim().toLocaleLowerCase('en-US');
            if (budgetKeys.has(key)) throw new Error('Saved budget data contains duplicate month/category entries.');
            budgetKeys.add(key);
        }
        const now = new Date();
        const currentMonth = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
        const monthInput = $('#financial-health-month');
        if (monthInput && !monthInput.value) monthInput.value = currentMonth;
        const month = monthInput?.value || currentMonth;
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
            throw new Error('Choose a valid financial health reporting month.');
        }
        const result = calculateFinancialHealth({ records, cashFlowEntries: entries, budgets, goals: savedGoals, month });
        const monthLabel = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric' })
            .format(new Date(month + '-01T12:00:00'));
        const percent = (value) => value === null ? 'Unavailable' : number(value) + '%';
        const priorMonthLabel = new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric' })
            .format(new Date(result.priorMonth + '-01T12:00:00'));
        const deltaMoney = (value) => value > 0 ? '+' + money(value) : value < 0 ? '−' + money(Math.abs(value)) : money(0);
        const comparisonValue = result.priorMonthTransactionCount === 0
            ? 'Unavailable'
            : 'Net cash flow ' + deltaMoney(result.netCashFlow - result.priorNetCashFlow);
        const comparisonDetail = result.priorMonthTransactionCount === 0
            ? 'No recorded transactions in ' + priorMonthLabel + '; no zero-activity baseline is assumed.'
            : 'Income ' + deltaMoney(result.income - result.priorIncome)
                + ' · Expenses ' + deltaMoney(result.expenses - result.priorExpenses)
                + ' · Savings rate ' + (result.savingsRate === null || result.priorSavingsRate === null
                    ? 'unavailable'
                    : (result.savingsRate - result.priorSavingsRate > 0 ? '+' : '') + number(result.savingsRate - result.priorSavingsRate) + ' percentage points');
        const cards = [
            ['Net worth', money(result.netWorth), 'Assets ' + money(result.assets) + ' · Liabilities ' + money(result.liabilities)],
            ['Recorded cash flow · ' + monthLabel, money(result.netCashFlow), 'Income ' + money(result.income) + ' · Expenses ' + money(result.expenses)],
            ['Change vs ' + priorMonthLabel, comparisonValue, comparisonDetail],
            ['Savings rate · ' + monthLabel, percent(result.savingsRate), result.savingsRate === null ? 'No recorded income for this month' : 'Recorded net cash flow ÷ recorded income'],
            ['Monthly budget control', result.budgetedCategoryCount === 0 ? 'No budgets set' : result.overBudgetCategoryCount + ' over budget', result.budgetedCategoryCount === 0 ? 'Save monthly category budgets to compare' : money(result.totalPositiveOverrun) + ' positive overruns · ' + money(result.actualInBudgetedCategories) + ' spent in budgeted categories'],
            ['Budget coverage · ' + monthLabel, result.expenseCoverageRate === null ? 'No expenses recorded' : percent(result.expenseCoverageRate), result.coveredExpenseCategoryCount + ' of ' + result.expenseCategoryCount + ' expense categories covered · ' + money(result.unbudgetedExpenses) + ' recorded expenses without a budget'],
            ['Saved goal progress', result.goalProgressPercent === null ? 'No goals saved' : percent(result.goalProgressPercent), result.goalCount === 0 ? 'Save a goal to track progress' : result.completedGoals + ' of ' + result.goalCount + ' goals reached · ' + money(result.goalCurrentTotal) + ' of ' + money(result.goalTargetTotal)]
        ];
        for (const [label, value, detail] of cards) {
            const card = document.createElement('article');
            card.className = 'financial-health-card';
            const heading = document.createElement('span');
            heading.textContent = label;
            const strong = document.createElement('strong');
            strong.textContent = value;
            const small = document.createElement('small');
            small.textContent = detail;
            card.append(heading, strong, small);
            body.append(card);
        }
        status.textContent = 'Local data · ' + monthLabel;
        note.textContent = 'Historical and descriptive only. Uses recorded balances, transactions, explicit budgets, and saved goals; no forecasts, external feeds, financial score, or recommendations.';
    } catch {
        showUnavailable('Cash-flow or budget data could not be validated. The dashboard has not changed or overwritten your saved data.');
    }
}

function render() {
    const result = totals();
    $('#net-worth').textContent = money(result.netWorth);
    $('#total-assets').textContent = money(result.assets);
    $('#total-liabilities').textContent = money(result.liabilities);
    $('#record-count').textContent = number(records.length);
    $('#asset-count').textContent = `${records.filter((item) => item.type === 'asset').length} records`;
    $('#liability-count').textContent = `${records.filter((item) => item.type === 'liability').length} records`;
    $('#net-worth-caption').textContent = result.netWorth < 0 ? 'Liabilities exceed assets' : 'Assets minus liabilities';
    renderFinancialRatios(result);
    renderFinancialHealth();
    renderHistoricalSnapshots();
    renderAllocation(result.assets);
    renderRecords();
}

function exportFinancialRatiosCsv() {
    if (!isPrivateWorkspaceAllowed(window.location.hostname)) {
        showLocalWorkspaceRequired();
        return;
    }
    if (workspace === 'private' && !privateStorageHealthy) {
        showToast('Ratio export is paused because saved financial data could not be read safely. Existing storage remains untouched.');
        return;
    }
    try {
        const result = totals();
        const ratios = calculateFinancialRatios({
            currency: CURRENCY,
            totalAssets: { amount: result.assets, currency: CURRENCY },
            totalLiabilities: { amount: result.liabilities, currency: CURRENCY },
            netWorth: { amount: result.netWorth, currency: CURRENCY }
        });
        const rows = [
            ['metric', 'ratio_value', 'numerator_inr', 'denominator_inr', 'status'],
            ['liabilities_to_assets', ratios.liabilitiesToAssets ?? '', result.liabilities, result.assets, ratios.liabilitiesToAssets === null ? 'Unavailable: zero assets' : 'Available'],
            ['net_worth_to_assets', ratios.netWorthToAssets ?? '', result.netWorth, result.assets, ratios.netWorthToAssets === null ? 'Unavailable: zero assets' : 'Available'],
            ['assets_to_liabilities', ratios.assetsToLiabilities ?? '', result.assets, result.liabilities, ratios.assetsToLiabilities === null ? 'Unavailable: zero liabilities' : 'Available']
        ];
        const cell = (value) => {
            let text = String(value ?? '');
            if (typeof value !== 'number' && /^[=+@\t\r-]/u.test(text.trimStart())) text = "'" + text;
            return '"' + text.replaceAll('"', '""') + '"';
        };
        const csv = rows.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'pfo-os-balance-sheet-ratios.csv';
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast('Balance-sheet ratios exported to this device.');
    } catch (error) {
        showToast(error instanceof Error ? error.message : 'Could not create ratio CSV export.');
    }
}
function exportFinancialRatiosHtml() {
    if (!isPrivateWorkspaceAllowed(window.location.hostname)) {
        showLocalWorkspaceRequired();
        return;
    }
    if (workspace === 'private' && !privateStorageHealthy) {
        showToast('Ratio report is paused because saved financial data could not be read safely. Existing storage remains untouched.');
        return;
    }
    try {
        const result = totals();
        const ratios = calculateFinancialRatios({
            currency: CURRENCY,
            totalAssets: { amount: result.assets, currency: CURRENCY },
            totalLiabilities: { amount: result.liabilities, currency: CURRENCY },
            netWorth: { amount: result.netWorth, currency: CURRENCY }
        });
        const report = renderFinancialRatiosReportHtml({
            assets: result.assets, liabilities: result.liabilities, netWorth: result.netWorth,
            ratios, generatedAt: new Date().toISOString()
        });
        const blob = new Blob([report], { type: 'text/html;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'pfo-os-balance-sheet-ratios.html';
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast('Standalone balance-sheet ratios report exported to this device.');
    } catch (error) {
        showToast(error instanceof Error ? error.message : 'Could not create balance-sheet ratios report.');
    }
}

function exportFinancialHealthCsv() {
    if (!isPrivateWorkspaceAllowed(window.location.hostname)) {
        showLocalWorkspaceRequired();
        return;
    }
    if (workspace !== 'private' || !privateStorageHealthy || !goalsStorageHealthy) {
        showToast('Health export is available only after the private workspace data has been validated.');
        return;
    }
    const status = $('#financial-health-status').textContent;
    const cards = [...$('#financial-health-metrics').querySelectorAll('.financial-health-card')];
    if (!status.startsWith('Local data · ') || cards.length === 0) {
        showToast('Health export is unavailable because no validated local summary is displayed.');
        return;
    }
    try {
        const reportingPeriod = status.slice('Local data · '.length);
        const cell = (value) => {
            let text = String(value ?? '');
            if (/^[=+@\t\r-]/u.test(text.trimStart())) text = "'" + text;
            return '"' + text.replaceAll('"', '""') + '"';
        };
        const rows = [['metric', 'value', 'details', 'reporting_period', 'scope']];
        for (const card of cards) {
            const parts = [...card.children];
            if (parts.length < 3) throw new Error('The displayed health summary is incomplete.');
            rows.push([parts[0].textContent, parts[1].textContent, parts[2].textContent, reportingPeriod, 'Private local workspace']);
        }
        const csv = rows.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'pfo-os-financial-health.csv';
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast('Financial health summary exported to this device.');
    } catch (error) {
        showToast(error instanceof Error ? error.message : 'Could not create financial health CSV export.');
    }
}

function exportFinancialHealthHtml() {
    if (!isPrivateWorkspaceAllowed(window.location.hostname)) {
        showLocalWorkspaceRequired();
        return;
    }
    if (workspace !== 'private' || !privateStorageHealthy || !goalsStorageHealthy) {
        showToast('Health report is available only after the private workspace data has been validated.');
        return;
    }
    const status = $('#financial-health-status').textContent;
    const cards = [...$('#financial-health-metrics').querySelectorAll('.financial-health-card')];
    if (!status.startsWith('Local data · ') || cards.length === 0) {
        showToast('Health report is unavailable because no validated local summary is displayed.');
        return;
    }
    try {
        const metrics = cards.map((card) => {
            const parts = [...card.children];
            if (parts.length < 3) throw new Error('The displayed health summary is incomplete.');
            return { label: parts[0].textContent, value: parts[1].textContent, detail: parts[2].textContent };
        });
        const report = renderFinancialHealthReportHtml({
            reportingPeriod: status.slice('Local data · '.length),
            generatedAt: new Date().toISOString(),
            metrics
        });
        const blob = new Blob([report], { type: 'text/html;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'pfo-os-financial-health.html';
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast('Standalone financial health report exported to this device.');
    } catch (error) {
        showToast(error instanceof Error ? error.message : 'Could not create financial health report.');
    }
}

function renderFinancialRatios(result) {
    const ratios = calculateFinancialRatios({
        currency: CURRENCY,
        totalAssets: { amount: result.assets, currency: CURRENCY },
        totalLiabilities: { amount: result.liabilities, currency: CURRENCY },
        netWorth: { amount: result.netWorth, currency: CURRENCY }
    });
    const percentage = (value) => value === null ? '—' : (value * 100).toFixed(1) + '%';
    const multiple = (value) => value === null ? '—' : value.toFixed(2) + '×';
    $('#financial-ratios').innerHTML = `<div class="financial-ratio-metrics">
            <article><span>Liabilities / assets</span><strong id="ratio-liabilities-to-assets">${percentage(ratios.liabilitiesToAssets)}</strong><small>Recorded liabilities as a share of recorded assets.</small></article>
            <article><span>Net worth / assets</span><strong id="ratio-net-worth-to-assets">${percentage(ratios.netWorthToAssets)}</strong><small>Recorded net worth as a share of recorded assets.</small></article>
            <article><span>Assets / liabilities</span><strong id="ratio-assets-to-liabilities">${multiple(ratios.assetsToLiabilities)}</strong><small>Recorded assets per unit of recorded liabilities.</small></article>
        </div>
        <p class="financial-ratio-note">Descriptive ratios only; no benchmarks, forecasts, or recommendations are implied. A dash means the denominator is zero.</p>`;
}

function renderAllocation(totalAssets) {
    const container = $('#allocation-content');
    $('#allocation-concentration').hidden = true;
    const grouped = new Map();
    records.filter((item) => item.type === 'asset').forEach((item) => {
        grouped.set(item.category, (grouped.get(item.category) || 0) + item.value);
    });
    const entries = [...grouped.entries()].sort((a, b) => b[1] - a[1]);
    if (entries.length === 0 || totalAssets <= 0) {
        container.innerHTML = '<div class="empty-chart"><strong>No assets to allocate yet</strong><span>Add an asset to see the breakdown.</span></div>';
        return;
    }
    // Mission 9, K: segment width and dot/segment colors are applied
    // through the CSSOM (element.style.*) rather than inline style
    // attributes, so style-src can drop 'unsafe-inline'. CSSOM
    // assignments are not governed by the CSP style-src directive.
    const segments = entries.map(([category, value]) =>
        `<span class="allocation-segment" title="${escapeHtml(category)}: ${money(value)}"></span>`).join('');
    const legend = entries.map(([category, value]) => `<div class="legend-item"><span class="legend-dot"></span><span class="legend-name" title="${escapeHtml(category)}">${escapeHtml(category)}</span><span class="legend-value">${money(value)} · ${(value / totalAssets * 100).toFixed(1)}%</span></div>`).join('');
    container.innerHTML = `<div class="allocation-total"><strong>${money(totalAssets)}</strong><span>${entries.length} categories</span></div><div class="allocation-visual"><div class="allocation-donut" aria-hidden="true"></div><div class="allocation-visual-main"><div class="allocation-bar" role="img" aria-label="Asset allocation: ${escapeHtml(entries.map(([category, value]) => `${category} ${(value / totalAssets * 100).toFixed(1)} percent`).join(', '))}">${segments}</div><div class="allocation-legend">${legend}</div></div></div>`;
    container.querySelectorAll('.allocation-segment').forEach((element, index) => {
        element.style.width = (entries[index][1] / totalAssets * 100).toFixed(4) + '%';
        element.style.background = COLORS[index % COLORS.length];
    });
    container.querySelectorAll('.legend-dot').forEach((element, index) => {
        element.style.background = COLORS[index % COLORS.length];
    });
    // Mission R Day 9 (slice A): donut of the same exact category
    // shares as the bar/legend above. Decorative (aria-hidden): the
    // bar's label and the legend already carry every figure, so the
    // donut must not announce a second, duplicate allocation.
    const allocationShares = buildAllocationShares(entries, totalAssets);
    if (allocationShares.state === 'ready') {
        const svgNs = 'http://www.w3.org/2000/svg';
        const donut = document.createElementNS(svgNs, 'svg');
        donut.setAttribute('viewBox', '0 0 42 42');
        donut.setAttribute('class', 'allocation-donut-chart');
        const circumference = 2 * Math.PI * 15.9155;
        allocationShares.shares.forEach((item, index) => {
            const ring = document.createElementNS(svgNs, 'circle');
            ring.setAttribute('cx', '21'); ring.setAttribute('cy', '21'); ring.setAttribute('r', '15.9155');
            ring.setAttribute('class', 'allocation-donut-segment');
            ring.setAttribute('stroke', COLORS[index % COLORS.length]);
            ring.setAttribute('stroke-dasharray',
                (item.share * circumference).toFixed(3) + ' ' + ((1 - item.share) * circumference).toFixed(3));
            ring.setAttribute('stroke-dashoffset', (circumference * (0.25 - item.start)).toFixed(3));
            donut.append(ring);
        });
        const donutTotal = document.createElementNS(svgNs, 'text');
        donutTotal.setAttribute('x', '21'); donutTotal.setAttribute('y', '20');
        donutTotal.setAttribute('class', 'allocation-donut-total');
        donutTotal.textContent = money(totalAssets);
        const donutCaption = document.createElementNS(svgNs, 'text');
        donutCaption.setAttribute('x', '21'); donutCaption.setAttribute('y', '24.5');
        donutCaption.setAttribute('class', 'allocation-donut-caption');
        donutCaption.textContent = 'total assets';
        donut.append(donutTotal, donutCaption);
        container.querySelector('.allocation-donut').append(donut);
    }
    const concentration = analyzeDiversification({
        currency: CURRENCY,
        totalValue: { amount: totalAssets, currency: CURRENCY },
        allocations: entries.map(([category, value]) => ({
            category,
            value: { amount: value, currency: CURRENCY },
            weight: value / totalAssets
        }))
    });
    $('#allocation-concentration').hidden = false;
    $('#allocation-concentration').innerHTML = `<p class="eyebrow">CATEGORY CONCENTRATION</p>
        <div class="concentration-metrics">
            <article><span>Concentration index (HHI)</span><strong>${concentration.concentrationIndex.toFixed(3)}</strong><small>Sum of squared category shares; higher means more concentrated.</small></article>
            <article><span>Effective category count</span><strong>${concentration.effectiveCategoryCount.toFixed(2)}</strong><small>Equivalent number of equally sized categories.</small></article>
            <article><span>Largest category</span><strong>${(concentration.largestCategoryShare * 100).toFixed(1)}%</strong><small>Share held by the largest asset category.</small></article>
        </div>
        <p class="concentration-note">Category concentration only. This does not measure holding-level diversification, correlations, liquidity, or overall portfolio risk.</p>`;
}

function renderRecords() {
    const query = $('#record-search').value;
    const typeFilter = $('#records-type-filter').value;
    const categoryFilter = $('#records-category-filter');
    const selectedCategory = categoryFilter.value;
    const categories = [...new Set(records.map((item) => item.category))].sort((a, b) => a.localeCompare(b, 'en'));
    categoryFilter.innerHTML = `<option value="all">All categories</option>${categories.map((category) =>
        `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`).join('')}`;
    categoryFilter.value = categories.includes(selectedCategory) ? selectedCategory : 'all';
    const filtered = sortFinancialRecords(
        filterFinancialRecords(records, query, typeFilter, categoryFilter.value),
        $('#records-sort-order').value
    );
    const visible = $('#view-all-button').dataset.all === 'true' ? filtered : filtered.slice(0, 5);
    $('#records-body').innerHTML = visible.map((item) => {
        const asset = item.type === 'asset';
        return `<tr>
<td><div class="record-name"><span class="record-icon ${asset ? '' : 'liability'}">${asset ? '↗' : '↙'}</span><span class="record-title">${escapeHtml(item.name)}<small>${asset ? 'Owned asset' : 'Outstanding liability'}</small></span></div></td>
<td>${escapeHtml(item.category)}</td>
<td><span class="type-pill ${escapeHtml(item.type)}">${asset ? 'Asset' : 'Liability'}</span></td>
<td class="record-value">${money(item.value)}</td>
<td><div class="row-actions"><button class="row-action" data-edit="${escapeHtml(item.id)}" type="button" aria-label="Edit ${escapeHtml(item.name)}">Edit</button><button class="row-action" data-delete="${escapeHtml(item.id)}" type="button" aria-label="Delete ${escapeHtml(item.name)}">×</button></div></td>
</tr>`;
    }).join('');
    $('#empty-records').hidden = records.length !== 0;
    $('#no-matching-records').hidden = records.length === 0 || filtered.length !== 0;
    $('.table-wrap').hidden = records.length === 0 || filtered.length === 0;
    const hasFilter = query.trim() !== '' || typeFilter !== 'all' || categoryFilter.value !== 'all';
    const hasActiveViewOptions = hasFilter || $('#records-sort-order').value !== 'default';
    const matchingTotals = calculateFinancialTotals(filtered);
    $('#filtered-record-totals').hidden = !hasFilter;
    $('#filtered-record-totals').textContent = hasFilter
        ? `Matching totals — Assets: ${money(matchingTotals.assets)} · Liabilities: ${money(matchingTotals.liabilities)} · Net worth: ${money(matchingTotals.netWorth)}`
        : '';
    $('#records-summary').textContent = hasFilter
        ? `Showing ${visible.length} of ${filtered.length} matching records`
        : `Showing ${visible.length} of ${records.length} records`;
    $('#reset-record-view-button').hidden = !hasActiveViewOptions;
    $('#export-view-csv-button').hidden = !hasActiveViewOptions;
    $('#view-all-button').hidden = filtered.length <= 5;
    $('#view-all-button').textContent = $('#view-all-button').dataset.all === 'true' ? 'Show less' : 'View all';
}

function updateCategoryOptions(selectedCategory) {
    const type = $('#record-type').value;
    const standardCategories = type === 'asset' ? ASSET_CATEGORIES : LIABILITY_CATEGORIES;
    const categories = selectedCategory && !standardCategories.includes(selectedCategory)
        ? [...standardCategories, selectedCategory]
        : standardCategories;
    $('#record-category').innerHTML = categories.map((category) => `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`).join('');
    if (categories.includes(selectedCategory)) $('#record-category').value = selectedCategory;
}

function openRecordDialog(type = 'asset', record = null) {
    if (!isPrivateWorkspaceAllowed(window.location.hostname)) {
        showLocalWorkspaceRequired();
        return;
    }
    if (workspace === 'demo') {
        if (record) {
            showToast('Sample records are read-only. Switch to your private workspace to manage your own records.');
            return;
        }
        switchWorkspace('private');
    }
    editingId = record ? record.id : null;
    editingRecordBaseline = captureRecordFormBaseline(record);
    $('#record-form').reset();
    $('#dialog-title').textContent = record ? 'Edit record' : 'Add a record';
    $('#record-type').value = record ? record.type : type;
    updateCategoryOptions(record?.category);
    $('#record-name').value = record?.name || '';
    $('#record-value').value = record ? String(record.value) : '';
    $('#record-dialog').showModal();
    $('#record-name').focus();
}

function closeRecordDialog() {
    $('#record-dialog').close();
    editingId = null;
    editingRecordBaseline = null;
}

function showToast(message) {
    const toast = $('#toast');
    toast.textContent = message;
    toast.classList.add('visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('visible'), 2800);
}

/**
 * Read the optional sequence-8 collections (account connections,
 * sync history, dashboard import history) for a backup payload.
 * Absent storage omits the key; present-but-corrupt storage throws so
 * export/save pause instead of silently dropping the collection.
 */
function readOptionalBackupCollections() {
    const collections = {};
    const connectionsRaw = localStorage.getItem(ACCOUNT_CONNECTIONS_STORAGE_NAMESPACE);
    if (connectionsRaw !== null) collections.accountConnections = parseAccountConnectionCollection(connectionsRaw);
    const syncRaw = localStorage.getItem(ACCOUNT_SYNC_HISTORY_STORAGE_NAMESPACE);
    if (syncRaw !== null) collections.accountSyncHistory = parseAccountSyncHistory(syncRaw);
    const importHistory = readImportHistory(localStorage);
    if (!importHistory.ok) throw new Error('Dashboard import history could not be validated; it was left untouched.');
    if (localStorage.getItem(IMPORT_HISTORY_KEY) !== null) collections.dashboardImportHistory = importHistory.entries;
    const insurancePolicies = readRegisterCollection(localStorage, INSURANCE_POLICIES_STORAGE_NAMESPACE, validateInsurancePolicies);
    if (insurancePolicies !== undefined) collections.insurancePolicies = insurancePolicies;
    const estateNominations = readRegisterCollection(localStorage, ESTATE_NOMINATIONS_STORAGE_NAMESPACE, validateEstateNominations);
    if (estateNominations !== undefined) collections.estateNominations = estateNominations;
    const familyObligations = readRegisterCollection(localStorage, FAMILY_OBLIGATIONS_STORAGE_NAMESPACE, validateFamilyObligations);
    if (familyObligations !== undefined) collections.familyObligations = familyObligations;
    const illiquidAssets = readIlliquidAssets(localStorage);
    if (!illiquidAssets.ok) throw new Error('Property & illiquid-assets registry could not be validated; it was left untouched.');
    if (illiquidAssets.present) collections.illiquidAssets = illiquidAssets.assets;
    if (localStorage.getItem(INSTRUMENT_CLASSIFICATIONS_STORAGE_NAMESPACE) !== null) {
        const ledger = readInvestmentLedgerCollections();
        if (!investmentStorageHealthy) throw new Error('Investment ledger storage could not be validated; instrument classifications were left untouched.');
        collections.instrumentClassifications = validateInstrumentClassifications(
            sharedWorkspaceSnapshot().read(INSTRUMENT_CLASSIFICATIONS_STORAGE_NAMESPACE),
            { instruments: ledger.investmentInstruments });
    }
    // Mission 10 F persistence: shared-ownership records are always
    // carried by current payload assembly (empty records when none are
    // recorded), so the online-backup collection tripwire is 37.
    // Corrupt storage throws, pausing export/save instead of dropping it.
    collections.consolidatedFamilyWealthRecords = readConsolidatedFamilyWealthRecords(localStorage);
    // Gap wave T: AI research records are optional and absent-preserved
    // (not always carried), so the online-backup tripwire stays 37.
    // Present-but-corrupt storage throws instead of dropping records.
    if (localStorage.getItem(AI_RESEARCH_RECORDS_STORAGE_NAMESPACE) !== null) {
        collections.aiResearchRecords = parseAiResearchRecords(sharedWorkspaceSnapshot().read(AI_RESEARCH_RECORDS_STORAGE_NAMESPACE));
    }
    if (localStorage.getItem(AI_PROVIDER_SELECTION_KEY) !== null) {
        collections.aiProviderSelection = parseAiProviderSelection(sharedWorkspaceSnapshot().read(AI_PROVIDER_SELECTION_KEY));
    }
    // Lab persistence migration: records written to localStorage by
    // the synthetic Lab join the workspace payload as the optional
    // marketIntelligenceRecords collection on the next save/export.
    // Present-but-corrupt storage throws, pausing save/export instead
    // of silently dropping Lab history.
    if (localStorage.getItem(MARKET_INTELLIGENCE_LAB_NAMESPACE) !== null) {
        collections.marketIntelligenceRecords = parseLabRecords(sharedWorkspaceSnapshot().read(MARKET_INTELLIGENCE_LAB_NAMESPACE));
    }
    // Wave C slice 2: saved FIRE runs/assumptions join the payload
    // as the optional fireSimulationRecords collection.
    // Present-but-corrupt storage throws, pausing save/export
    // instead of silently dropping the runs the monthly report
    // reads. Optional/absent-preserved, so the tripwire stays 37.
    if (localStorage.getItem(FIRE_SIMULATION_RECORDS_STORAGE_NAMESPACE) !== null) {
        collections.fireSimulationRecords = parseFireSimulationRecords(sharedWorkspaceSnapshot().read(FIRE_SIMULATION_RECORDS_STORAGE_NAMESPACE));
    }
    // Wave J3: the last-landed-restore record joins the payload as
    // the optional restoreDrillRecord collection. Present-but-corrupt
    // storage throws, pausing save/export instead of silently
    // dropping the proof (or exporting a fabricated one).
    // Optional/absent-preserved, so the tripwire stays 37.
    if (localStorage.getItem(RESTORE_DRILL_RECORD_STORAGE_NAMESPACE) !== null) {
        collections.restoreDrillRecord = parseRestoreDrillRecord(
            sharedWorkspaceSnapshot().read(RESTORE_DRILL_RECORD_STORAGE_NAMESPACE));
    }
    // Phase 2 shell wiring: smallcasePpfNpsRecords joins the payload as an
    // optional, absent-preserved collection. Present-but-corrupt
    // storage throws, pausing save/export instead of dropping it.
    if (localStorage.getItem(SMALLCASE_PPF_NPS_STORAGE_NAMESPACE) !== null) {
        collections.smallcasePpfNpsRecords = validateSmallcasePpfNpsRecords(
            sharedWorkspaceSnapshot().read(SMALLCASE_PPF_NPS_STORAGE_NAMESPACE));
    }
    // Phase 2 shell wiring: coverageGapInputs joins the payload as an
    // optional, absent-preserved collection. Present-but-corrupt
    // storage throws, pausing save/export instead of dropping it.
    if (localStorage.getItem(COVERAGE_GAP_INPUTS_STORAGE_NAMESPACE) !== null) {
        collections.coverageGapInputs = validateCoverageGapInputs(
            sharedWorkspaceSnapshot().read(COVERAGE_GAP_INPUTS_STORAGE_NAMESPACE));
    }
    // Phase 2 shell wiring: contextPackBridgeRecords joins the payload as an
    // optional, absent-preserved collection. Present-but-corrupt
    // storage throws, pausing save/export instead of dropping it.
    if (localStorage.getItem(CONTEXT_PACK_BRIDGE_STORAGE_NAMESPACE) !== null) {
        collections.contextPackBridgeRecords = validateContextPackBridgeRecordsForBackup(
            sharedWorkspaceSnapshot().read(CONTEXT_PACK_BRIDGE_STORAGE_NAMESPACE));
    }
    return collections;
}

function persistOptionalBackupCollections(backup) {
    if (backup.includesAccountConnections) {
        writeCollectionGuarded(localStorage, ACCOUNT_CONNECTIONS_STORAGE_NAMESPACE, serializeAccountConnectionCollection(backup.accountConnections), 'Account connections');
    }
    if (backup.includesAccountSyncHistory) {
        writeCollectionGuarded(localStorage, ACCOUNT_SYNC_HISTORY_STORAGE_NAMESPACE, serializeAccountSyncHistory(backup.accountSyncHistory), 'Account sync history');
    }
    if (backup.includesDashboardImportHistory) {
        writeCollectionGuarded(localStorage, IMPORT_HISTORY_KEY, JSON.stringify(backup.dashboardImportHistory), 'Import history');
    }
    if (backup.includesInsurancePolicies) {
        writeCollectionGuarded(localStorage, INSURANCE_POLICIES_STORAGE_NAMESPACE, JSON.stringify(backup.insurancePolicies), 'Insurance policies');
    }
    if (backup.includesEstateNominations) {
        writeCollectionGuarded(localStorage, ESTATE_NOMINATIONS_STORAGE_NAMESPACE, JSON.stringify(backup.estateNominations), 'Estate nominations');
    }
    if (backup.includesFamilyObligations) {
        writeCollectionGuarded(localStorage, FAMILY_OBLIGATIONS_STORAGE_NAMESPACE, JSON.stringify(backup.familyObligations), 'Family obligations');
    }
    if (backup.includesIlliquidAssets) {
        writeCollectionGuarded(localStorage, ILLIQUID_ASSETS_STORAGE_NAMESPACE, JSON.stringify(backup.illiquidAssets), 'Illiquid assets');
    }
    if (backup.includesInstrumentClassifications) {
        writeCollectionGuarded(localStorage, INSTRUMENT_CLASSIFICATIONS_STORAGE_NAMESPACE, JSON.stringify(backup.instrumentClassifications), 'Instrument classifications');
    }
    if (backup.includesConsolidatedFamilyWealthRecords) {
        writeCollectionGuarded(localStorage, CONSOLIDATED_FAMILY_WEALTH_STORAGE_NAMESPACE,
            serializeConsolidatedFamilyWealthRecords(backup.consolidatedFamilyWealthRecords), 'Consolidated family wealth records');
    }
    if (backup.includesAiResearchRecords) {
        writeCollectionGuarded(localStorage, AI_RESEARCH_RECORDS_STORAGE_NAMESPACE,
            serializeAiResearchRecords(backup.aiResearchRecords), 'AI research records');
    }
    if (backup.includesAiProviderSelection) {
        writeCollectionGuarded(localStorage, AI_PROVIDER_SELECTION_KEY, JSON.stringify(backup.aiProviderSelection), 'AI provider selection');
    }
    if (backup.includesMarketIntelligenceRecords) {
        writeCollectionGuarded(localStorage, MARKET_INTELLIGENCE_LAB_NAMESPACE,
            serializeLabRecords(backup.marketIntelligenceRecords), 'Market Intelligence Lab records');
    }
    if (backup.includesFireSimulationRecords) {
        writeCollectionGuarded(localStorage, FIRE_SIMULATION_RECORDS_STORAGE_NAMESPACE,
            serializeFireSimulationRecords(backup.fireSimulationRecords), 'FIRE simulation records');
    }
    if (backup.includesRestoreDrillRecord) {
        writeCollectionGuarded(localStorage, RESTORE_DRILL_RECORD_STORAGE_NAMESPACE,
            serializeRestoreDrillRecord(backup.restoreDrillRecord), 'Restore drill record');
    }
    if (backup.includesSmallcasePpfNpsRecords) {
        writeCollectionGuarded(localStorage, SMALLCASE_PPF_NPS_STORAGE_NAMESPACE,
            JSON.stringify(validateSmallcasePpfNpsRecords(backup.smallcasePpfNpsRecords)), 'Smallcase PPF/NPS records');
    }
    if (backup.includesCoverageGapInputs) {
        writeCollectionGuarded(localStorage, COVERAGE_GAP_INPUTS_STORAGE_NAMESPACE,
            JSON.stringify(validateCoverageGapInputs(backup.coverageGapInputs)), 'Coverage-gap inputs');
    }
    if (backup.includesContextPackBridgeRecords) {
        writeCollectionGuarded(localStorage, CONTEXT_PACK_BRIDGE_STORAGE_NAMESPACE,
            JSON.stringify(validateContextPackBridgeRecordsForBackup(backup.contextPackBridgeRecords)), 'Context-pack bridge records');
    }
}

async function exportData() {
    if (restoreBlocksDatabaseSave()) {
        // Mirrors may be mid-replacement or diverged from the
        // server; an export assembled now could mix pre- and
        // post-restore collections while looking like a valid backup.
        showToast('Export is paused while a workspace restore is outstanding. Resolve the restore first so the export cannot mix pre- and post-restore data.');
        return;
    }
    const isPrivateExport = workspace === 'private' && isPrivateWorkspaceAllowed(window.location.hostname);
    if (isPrivateExport && (!privateStorageHealthy || !goalsStorageHealthy || !historicalStorageHealthy || !investmentStorageHealthy || !investmentCashStorageHealthy || !investmentAllocationStorageHealthy || !investmentConcentrationStorageHealthy || !investmentExposureStorageHealthy || !investmentExposurePolicyStorageHealthy || !investmentDrawdownSnapshotStorageHealthy || !investmentDrawdownCalendarStorageHealthy || !investmentStatementEvidenceStorageHealthy || !familyRegistryStorageHealthy || !ledgerCollectionsStorageHealthy)) {
        showToast('Export is paused because saved records or goals could not be read safely. Existing storage remains untouched; import a valid backup to recover.');
        return;
    }
    const payload = {
        schemaVersion: isPrivateExport ? 16 : 1,
        currency: CURRENCY,
        exportedAt: new Date().toISOString(),
        records
    };
    if (isPrivateExport) {
        try {
            payload.goals = savedGoals;
            payload.cashFlowEntries = validateCashFlowEntries(sharedWorkspaceSnapshot().read(CASH_FLOW_STORAGE_KEY, []));
            payload.budgets = validateCashFlowBudgets(sharedWorkspaceSnapshot().read(CASH_FLOW_BUDGETS_STORAGE_KEY, []));
            const historicalSnapshots = readHistoricalSnapshots();
            if (historicalSnapshots === null) throw new Error('Historical snapshots could not be validated.');
            payload.historicalSnapshots = historicalSnapshots;
            Object.assign(payload, readInvestmentLedgerCollections());
            if (!investmentStorageHealthy) throw new Error('Investment ledger storage could not be validated.');
            Object.assign(payload, readInvestmentCashCollections());
            if (!investmentCashStorageHealthy) throw new Error('Investment cash ledger storage could not be validated.');
            Object.assign(payload, readInvestmentAllocationPolicies());
            if (!investmentAllocationStorageHealthy) throw new Error('Investment allocation policy storage could not be validated.');
            Object.assign(payload, readInvestmentConcentrationPolicies());
            if (!investmentConcentrationStorageHealthy) throw new Error('Investment concentration policy storage could not be validated.');
            Object.assign(payload, readInvestmentExposureClassifications());
            if (!investmentExposureStorageHealthy) throw new Error('Investment exposure classification storage could not be validated.');
            Object.assign(payload, readInvestmentExposurePolicies());
            if (!investmentExposurePolicyStorageHealthy) throw new Error('Investment exposure policy storage could not be validated.');
            Object.assign(payload, readInvestmentDrawdownSnapshots());
            if (!investmentDrawdownSnapshotStorageHealthy) throw new Error('Investment drawdown snapshot storage could not be validated.');
            Object.assign(payload, readInvestmentDrawdownCalendars());
            if (!investmentDrawdownCalendarStorageHealthy) throw new Error('Investment drawdown calendar storage could not be validated.');
            Object.assign(payload, readInvestmentStatementEvidence());
            Object.assign(payload, await resolveCanonicalFamilyRegistryCollections());
            if (!familyRegistryStorageHealthy) throw new Error('Family registry storage could not be validated.');
            // Ledger import templates, the pending-review queue and reconciliation
            // history have no browser storage yet (Mission 8 Agent A owns the
            // dashboard readers/writers); the v15 export carries them empty so
            // the backup contract is honoured and nothing is silently dropped.
            payload.ledgerImportTemplates = [];
            payload.ledgerPendingReviewQueue = [];
            payload.ledgerReconciliationHistory = [];
            // Mission 9, workstream E: preserve the two validated append-only
            // log documents and every validated partial-import outcome in
            // the v16 backup instead of silently exporting empty arrays.
            Object.assign(payload, readLedgerWorkspaceCollections(localStorage));
            if (!investmentStatementEvidenceStorageHealthy) throw new Error('Investment statement evidence storage could not be validated.');
            Object.assign(payload, readLedgerImportTemplates());
            Object.assign(payload, readLedgerPendingReviewQueue());
            Object.assign(payload, readLedgerReconciliationHistory());
            Object.assign(payload, readInvestmentCorporateActions());
            Object.assign(payload, await resolveCanonicalAccountLinks());
            if (!ledgerCollectionsStorageHealthy) throw new Error('Ledger import templates, pending-review queue or reconciliation history storage could not be validated.');
            Object.assign(payload, readOptionalBackupCollections());
            payload.excludedCollections = BACKUP_EXCLUDED_COLLECTIONS;
        } catch (error) {
            showToast(error instanceof Error ? 'Full workspace export paused: ' + error.message : 'Full workspace data could not be validated; nothing was exported.');
            return;
        }
    }
    // Export self-validation (Mission 9 sequence 8): the file must
    // pass the same validator restore uses, so a cross-collection
    // inconsistency can never produce an unrestorable "successful"
    // backup.
    try {
        validateBackupPayload(payload, CURRENCY);
    } catch (error) {
        showToast(error instanceof Error ? 'Export paused: the assembled backup failed validation and was not downloaded. ' + error.message : 'Export paused: the assembled backup failed validation and was not downloaded.');
        return;
    }
    // Compact JSON, not pretty-printed: indentation can push a
    // near-cap workspace past the 32 MiB import limit, producing an
    // export that cannot be re-imported.
    const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const exportDate = new Date();
    const localDate = exportDate.getFullYear() + '-' + String(exportDate.getMonth() + 1).padStart(2, '0') + '-' + String(exportDate.getDate()).padStart(2, '0');
    link.download = 'pfo-os-full-workspace-backup-' + localDate + '.json';
    document.body.append(link);
    link.click();
    link.remove();
    // Keep the object URL alive briefly so the browser can begin consuming the download.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(isPrivateExport
        ? 'Full workspace backup exported to this device and self-validated, including records, goals, cash flow, budgets, and ' + payload.historicalSnapshots.length + ' historical snapshots. Not included: ' + BACKUP_EXCLUDED_COLLECTIONS.map((entry) => entry.collection).join(', ') + ' (reasons recorded in the file).'
        + ' This file is not encrypted: copy it to separate protected storage, and run the restore drill (encrypt it with scripts/ops/encrypted-export.mjs and verify the encrypted copy) so a bad file or forgotten passphrase is found while other backups exist.'
        : 'Sample financial records exported to this device.');
}

function recordDashboardImport(kind, fileName, succeeded, detail) {
    // Import history is best-effort metadata: a failure to record it
    // must never change the outcome the operator was already shown.
    try {
        recordImportEvent(localStorage, createImportEvent({
            kind,
            label: fileName,
            status: succeeded ? 'success' : 'failed',
            detail: String(detail ?? '').slice(0, 500)
        }));
    } catch {
        /* the import itself already reported its outcome */
    }
}

function importCsvData(file) {
    if (!isPrivateWorkspaceAllowed(window.location.hostname)) {
        showLocalWorkspaceRequired();
        return;
    }
    if (!file) return;
    if (restoreBlocksDatabaseSave()) {
        // Replacing records while a restore is outstanding would
        // mix CSV data into a possibly pre-restore workspace whose
        // divergence is still unresolved.
        showToast('A workspace restore is outstanding and this browser may differ from the server workspace. Restore from SQLite, re-import the backup, or explicitly confirm a save-over before importing CSV records; nothing was imported.');
        return;
    }
    // Keep browser imports aligned with the local SQLite API's 10 MiB request limit.
    // Reject before FileReader allocates/decodes the entire file; no workspace data is touched.
    const maximumBackupBytes = 10 * 1024 * 1024;
    if (file.size > maximumBackupBytes) {
        showToast('Backup file exceeds the 10 MiB limit. No records were imported.');
        recordDashboardImport('records-csv', file.name, false, 'File exceeds the 10 MiB limit.');
        $('#import-file').value = '';
        return;
    }
    const reader = new FileReader();
    reader.addEventListener('load', async () => {
        try {
            const parsed = parseRecordsCsv(String(reader.result), CURRENCY);
            const parsedRecords = parsed
                .map((item) => ({ id: crypto.randomUUID(), ...item }));
            // Always preview before replacing (Wave F): counts and
            // exact-duplicate rows are named so duplicates cannot
            // silently double-count, even into an empty workspace.
            const preview = recordsCsvImportPreview(parsed);
            const duplicateLines = preview.duplicateGroups.slice(0, 10).map((group) =>
                '- Rows ' + group.rowNumbers.join(', ') + ': "' + group.name + '" ('
                + group.category + ', ' + group.type + ', ' + money(group.value) + ') appears '
                + group.rowNumbers.length + ' times.');
            if (preview.duplicateGroups.length > 10) {
                duplicateLines.push('- And ' + (preview.duplicateGroups.length - 10) + ' more duplicate group(s).');
            }
            const replacementConfirmed = await confirmDestructive(
                'Records CSV import preview: ' + preview.recordCount + ' record(s) ('
                + preview.assetCount + ' asset(s), ' + preview.liabilityCount + ' liability(ies))'
                + (preview.duplicateGroups.length === 0
                    ? '; no exact duplicate rows found.'
                    : '; ' + preview.duplicateRowCount + ' row(s) are exact duplicates:\n'
                        + duplicateLines.join('\n')
                        + '\nDuplicates are imported as separate records and counted each time — cancel and fix the file if that is not intended.')
                + '\nImporting this CSV will replace all financial records in your private workspace. Saved goals, cash-flow transactions, budgets, and historical snapshots are preserved. Continue?',
                { title: 'Records CSV import preview', confirmLabel: 'Import CSV and replace records', armedLabel: 'Confirm import — click again within 15 seconds' },
            );
            if (!replacementConfirmed) {
                showToast('CSV import cancelled. Existing records, goals, cash flow, budgets, and historical snapshots were not changed.');
                return;
            }
            if (restoreBlocksDatabaseSave()) {
                // A restore became outstanding (e.g. another tab)
                // while the preview was open; replacing records now
                // would mix CSV data into the divergent workspace.
                showToast('A workspace restore is outstanding and this browser may differ from the server workspace. Restore from SQLite, re-import the backup, or explicitly confirm a save-over before importing CSV records; nothing was imported.');
                return;
            }
            if (savePrivateRecords(parsedRecords, true)) {
                if (workspace === 'demo') switchWorkspace('private');
                records = parsedRecords;
                render();
                showToast(`Imported ${records.length} financial records from CSV. Saved goals, cash flow, budgets, and historical snapshots were preserved.`);
                recordDashboardImport('records-csv', file.name, true, `Imported ${records.length} financial records from CSV after preview (${preview.duplicateRowCount} exact-duplicate row(s) confirmed by the operator).`);
            }
        } catch (error) {
            showToast(error instanceof Error ? error.message : 'Could not import this CSV.');
            recordDashboardImport('records-csv', file.name, false, error instanceof Error ? error.message : 'Could not import this CSV.');
        } finally {
            $('#import-csv-file').value = '';
        }
    });
    reader.addEventListener('error', () => {
        showToast('Could not read the selected CSV file.');
        recordDashboardImport('records-csv', file.name, false, 'Could not read the selected CSV file.');
        $('#import-csv-file').value = '';
    });
    reader.readAsText(file);
}

function exportMonthlyFinancialReview() {
    if (!isPrivateWorkspaceAllowed(window.location.hostname)) {
        showLocalWorkspaceRequired();
        return;
    }
    if (workspace !== 'private') {
        showToast('Switch to your local private workspace before generating a monthly financial review.');
        return;
    }
    if (!privateStorageHealthy || !goalsStorageHealthy) {
        showToast('Monthly review is unavailable until saved financial records and goals can be validated safely.');
        return;
    }
    const month = $('#monthly-review-month').value;
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
        showToast('Choose a valid reporting month.');
        return;
    }
    try {
        const entries = validateCashFlowEntries(sharedWorkspaceSnapshot().read(CASH_FLOW_STORAGE_KEY, []));
        const budgets = sharedWorkspaceSnapshot().read(CASH_FLOW_BUDGETS_STORAGE_KEY, []);
        const review = buildMonthlyFinancialReview({ entries, budgets, goals: savedGoals, month, generatedAt: new Date() });
        const blob = new Blob([renderMonthlyFinancialReviewHtml(review)], { type: 'text/html;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'pfo-os-monthly-financial-review-' + month + '.html';
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast('Downloaded the offline monthly financial review. Keep the report private; it contains financial details.');
    } catch (error) {
        showToast(error instanceof Error ? error.message : 'Could not safely create the monthly financial review.');
    }
}

function exportAnnualFinancialReview() {
    if (!isPrivateWorkspaceAllowed(window.location.hostname)) {
        showLocalWorkspaceRequired();
        return;
    }
    if (workspace !== 'private') {
        showToast('Switch to your local private workspace before generating an annual financial review.');
        return;
    }
    if (!privateStorageHealthy || !goalsStorageHealthy) {
        showToast('Annual review is unavailable until saved financial records and goals can be validated safely.');
        return;
    }
    const year = $('#annual-review-year').value;
    if (!/^\d{4}$/.test(year)) {
        showToast('Choose a valid reporting year.');
        return;
    }
    try {
        const entries = validateCashFlowEntries(sharedWorkspaceSnapshot().read(CASH_FLOW_STORAGE_KEY, []));
        const budgets = sharedWorkspaceSnapshot().read(CASH_FLOW_BUDGETS_STORAGE_KEY, []);
        const review = buildAnnualFinancialReview({ entries, budgets, goals: savedGoals, year, generatedAt: new Date() });
        const blob = new Blob([renderAnnualFinancialReviewHtml(review)], { type: 'text/html;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'pfo-os-annual-financial-review-' + year + '.html';
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast('Downloaded the offline annual financial review. Keep the report private; it contains financial details.');
    } catch (error) {
        showToast(error instanceof Error ? error.message : 'Could not safely create the annual financial review.');
    }
}

function exportFinancialReport() {
    if (workspace === 'private' && (!isPrivateWorkspaceAllowed(window.location.hostname) || !privateStorageHealthy)) {
        showToast('Financial report export is unavailable until the local private workspace can be read safely.');
        return;
    }
    try {
        const html = renderFinancialReportHtml({ records, currency: CURRENCY, generatedAt: new Date() });
        const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'pfo-os-financial-summary.html';
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast('Downloaded a self-contained financial summary. Keep the file private; it may contain sensitive information.');
    } catch (error) {
        showToast(error instanceof Error ? error.message : 'Could not create the financial summary report.');
    }
}

function printFinancialReport() {
    if (workspace === 'private' && (!isPrivateWorkspaceAllowed(window.location.hostname) || !privateStorageHealthy)) {
        showToast('Financial report printing is unavailable until the local private workspace can be read safely.');
        return;
    }
    let printWindow;
    try {
        const html = renderFinancialReportHtml({ records, currency: CURRENCY, generatedAt: new Date() });
        printWindow = window.open('', '_blank');
        if (!printWindow) {
            showToast('Allow pop-ups for this local dashboard to print or save the financial report as PDF.');
            return;
        }
        printWindow.opener = null;
        printWindow.document.open();
        printWindow.document.write(html);
        printWindow.document.close();
        printWindow.setTimeout(() => {
            if (!printWindow.closed) {
                printWindow.focus();
                printWindow.print();
            }
        }, 100);
        showToast('Print-ready report opened. Choose Save as PDF in the browser print dialog.');
    } catch (error) {
        if (printWindow && !printWindow.closed) printWindow.close();
        showToast(error instanceof Error ? error.message : 'Could not open the financial report for printing.');
    }
}

function exportAllocationCsv() {
    if (!isPrivateWorkspaceAllowed(window.location.hostname)) {
        showLocalWorkspaceRequired();
        return;
    }
    if (workspace === 'private' && !privateStorageHealthy) {
        showToast('Allocation export is paused because saved financial data could not be read safely. Existing storage remains untouched.');
        return;
    }
    try {
        const grouped = new Map();
        records.filter((item) => item.type === 'asset').forEach((item) => {
            grouped.set(item.category, (grouped.get(item.category) || 0) + item.value);
        });
        const entries = [...grouped.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'en'));
        const totalAssets = entries.reduce((sum, [, value]) => sum + value, 0);
        if (entries.length === 0 || !Number.isFinite(totalAssets) || totalAssets <= 0) {
            showToast('Add a positive-value asset before exporting allocation.');
            return;
        }
        const concentration = analyzeDiversification({
            currency: CURRENCY,
            totalValue: { amount: totalAssets, currency: CURRENCY },
            allocations: entries.map(([category, value]) => ({
                category, value: { amount: value, currency: CURRENCY }, weight: value / totalAssets
            }))
        });
        const cell = (value) => {
            let text = String(value ?? '');
            if (typeof value !== 'number' && /^[=+@\t\r-]/u.test(text.trimStart())) text = "'" + text;
            return '"' + text.replaceAll('"', '""') + '"';
        };
        const header = ['record_type', 'category', 'value_inr', 'share_percent', 'concentration_index_hhi', 'effective_category_count', 'largest_category_share_percent', 'total_assets_inr'];
        const rows = [[
            'summary', '', '', '', concentration.concentrationIndex, concentration.effectiveCategoryCount,
            concentration.largestCategoryShare * 100, totalAssets
        ]];
        for (const [category, value] of entries) {
            rows.push(['category', category, value, value / totalAssets * 100, '', '', '', totalAssets]);
        }
        const csv = [header, ...rows].map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'pfo-os-asset-allocation.csv';
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast('Asset allocation and category concentration exported to this device.');
    } catch (error) {
        showToast(error instanceof Error ? error.message : 'Could not create allocation CSV export.');
    }
}
function exportAllocationHtml() {
    if (!isPrivateWorkspaceAllowed(window.location.hostname)) {
        showLocalWorkspaceRequired();
        return;
    }
    if (workspace === 'private' && !privateStorageHealthy) {
        showToast('Allocation report is paused because saved financial data could not be read safely. Existing storage remains untouched.');
        return;
    }
    try {
        const grouped = new Map();
        records.filter((item) => item.type === 'asset').forEach((item) => {
            grouped.set(item.category, (grouped.get(item.category) || 0) + item.value);
        });
        const report = renderAssetAllocationReportHtml({
            entries: [...grouped.entries()].map(([category, value]) => ({ category, value })),
            generatedAt: new Date().toISOString()
        });
        const blob = new Blob([report], { type: 'text/html;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'pfo-os-asset-allocation.html';
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast('Standalone asset allocation report exported to this device.');
    } catch (error) {
        showToast(error instanceof Error ? error.message : 'Could not create asset allocation report.');
    }
}

function exportCsv() {
    if (workspace === 'private' && !privateStorageHealthy) {
        showToast('Export is paused because saved data could not be read. Existing storage remains untouched; import a valid backup to recover.');
        return;
    }
    let csv;
    try {
        csv = recordsToCsv(records, CURRENCY);
    } catch (error) {
        showToast(error instanceof Error ? error.message : 'Could not create CSV export.');
        return;
    }
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'pfo-os-financial-records.csv';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('CSV exported to this device.');
}

function exportViewCsv() {
    if (workspace === 'private' && !privateStorageHealthy) {
        showToast('Export is paused because saved data could not be read. Existing storage remains untouched; import a valid backup to recover.');
        return;
    }
    let csv;
    try {
        const filteredRecords = sortFinancialRecords(
            filterFinancialRecords(
                records,
                $('#record-search').value,
                $('#records-type-filter').value,
                $('#records-category-filter').value
            ),
            $('#records-sort-order').value
        );
        csv = recordsToCsv(filteredRecords, CURRENCY);
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'pfo-os-financial-records-view.csv';
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast(`Exported ${filteredRecords.length} matching records to CSV.`);
    } catch (error) {
        showToast(error instanceof Error ? error.message : 'Could not create CSV export.');
    }
}

// Rollback of browser mirrors goes through restoreStorageSnapshot
// (storage.js): multi-pass with read-back verification, so a
// transient quota failure while other keys still hold large
// restored values is retried instead of leaving a mixed workspace.

async function buildDatabaseWorkspacePayload() {
    if (workspace !== 'private' || !isPrivateWorkspaceAllowed(window.location.hostname)) {
        throw new Error('Switch to the local private workspace before saving to SQLite.');
    }
    if (!privateStorageHealthy || !goalsStorageHealthy || !historicalStorageHealthy || !investmentStorageHealthy || !investmentCashStorageHealthy || !investmentAllocationStorageHealthy || !investmentConcentrationStorageHealthy || !investmentExposureStorageHealthy || !investmentExposurePolicyStorageHealthy || !investmentDrawdownSnapshotStorageHealthy || !investmentDrawdownCalendarStorageHealthy || !investmentStatementEvidenceStorageHealthy || !familyRegistryStorageHealthy || !ledgerCollectionsStorageHealthy) {
        throw new Error('Database save is paused because saved workspace data could not be validated. Recover from a verified backup first.');
    }
    const historicalSnapshots = readHistoricalSnapshots();
    if (historicalSnapshots === null) throw new Error('Historical snapshots could not be validated.');
    const investmentCollections = readInvestmentLedgerCollections();
    if (!investmentStorageHealthy) throw new Error('Investment ledger validation failed; database save is paused.');
    const investmentCashCollections = readInvestmentCashCollections();
    if (!investmentCashStorageHealthy) throw new Error('Investment cash ledger validation failed; database save is paused.');
    const investmentAllocationPolicies = readInvestmentAllocationPolicies();
    if (!investmentAllocationStorageHealthy) throw new Error('Investment allocation policy validation failed; database save is paused.');
    const investmentConcentrationPolicies = readInvestmentConcentrationPolicies();
    if (!investmentConcentrationStorageHealthy) throw new Error('Investment concentration policy validation failed; database save is paused.');
    const investmentExposureClassifications = readInvestmentExposureClassifications();
    if (!investmentExposureStorageHealthy) throw new Error('Investment exposure classification validation failed; database save is paused.');
    const investmentExposurePolicies = readInvestmentExposurePolicies();
    if (!investmentExposurePolicyStorageHealthy) throw new Error('Investment exposure policy validation failed; database save is paused.');
    const investmentDrawdownSnapshots = readInvestmentDrawdownSnapshots();
    if (!investmentDrawdownSnapshotStorageHealthy) throw new Error('Investment drawdown snapshot validation failed; database save is paused.');
    const investmentDrawdownCalendars = readInvestmentDrawdownCalendars();
    if (!investmentDrawdownCalendarStorageHealthy) throw new Error('Investment drawdown calendar validation failed; database save is paused.');
    const investmentStatementEvidence = readInvestmentStatementEvidence();
    if (!investmentStatementEvidenceStorageHealthy) throw new Error('Investment statement evidence validation failed; database save is paused.');
    const familyRegistry = await resolveCanonicalFamilyRegistryCollections();
    if (!familyRegistryStorageHealthy) throw new Error('Family registry validation failed; database save is paused.');
    const ledgerImportTemplates = readLedgerImportTemplates();
    const ledgerPendingReviewQueue = readLedgerPendingReviewQueue();
    const ledgerReconciliationHistory = readLedgerReconciliationHistory();
    const investmentCorporateActions = readInvestmentCorporateActions();
    const accountLinks = await resolveCanonicalAccountLinks();
    if (!ledgerCollectionsStorageHealthy) throw new Error('Ledger collections validation failed; database save is paused.');
    const payload = {
        schemaVersion: 16,
        currency: CURRENCY,
        exportedAt: new Date().toISOString(),
        records,
        goals: savedGoals,
        cashFlowEntries: validateCashFlowEntries(sharedWorkspaceSnapshot().read(CASH_FLOW_STORAGE_KEY, [])),
        budgets: validateCashFlowBudgets(sharedWorkspaceSnapshot().read(CASH_FLOW_BUDGETS_STORAGE_KEY, [])),
        historicalSnapshots,
        ...investmentCollections,
        ...investmentCashCollections,
        ...investmentAllocationPolicies,
        ...investmentConcentrationPolicies,
        ...investmentExposureClassifications,
        ...investmentExposurePolicies,
        ...investmentDrawdownSnapshots,
        ...investmentDrawdownCalendars,
        ...investmentStatementEvidence,
        ...familyRegistry,
        ...ledgerImportTemplates,
        ...ledgerPendingReviewQueue,
        ...ledgerReconciliationHistory,
        ...investmentCorporateActions,
        ...accountLinks,
        // Mission 9, workstream E: persist the same validated log and
        // import-outcome collections as JSON backup/restore.
        ...readLedgerWorkspaceCollections(localStorage),
        // Mission 9 sequence 8: connections/sync/import-history ride
        // along so SQLite save/restore round-trips them; exclusions
        // are disclosed in the payload metadata.
        ...readOptionalBackupCollections(),
        excludedCollections: BACKUP_EXCLUDED_COLLECTIONS
    };
    // Run the same backup validator used by file restore before sending anything to the server.
    validateBackupPayload(payload, CURRENCY);
    return payload;
}

function setDatabaseStatus(status, detail = '') {
    $('#database-storage-status').textContent = status;
    $('#database-storage-detail').textContent = detail;
}

function updateDatabaseAutoSaveButton() {
    const button = $('#database-auto-save-button');
    if (!button) return;
    button.textContent = databaseAutoSaveEnabled ? 'Disable automatic SQLite saves' : 'Enable automatic SQLite saves';
    button.setAttribute('aria-pressed', String(databaseAutoSaveEnabled));
}

// Unreadable browser values count as existing data: recovery must never assume they are disposable.
function hasBrowserWorkspaceData() {
    const keys = [STORAGE_KEY, GOALS_STORAGE_KEY, CASH_FLOW_STORAGE_KEY, CASH_FLOW_BUDGETS_STORAGE_KEY, HISTORICAL_STORAGE_KEY, ...Object.values(INVESTMENT_STORAGE_KEYS), ...Object.values(INVESTMENT_CASH_STORAGE_KEYS), INVESTMENT_ALLOCATION_STORAGE_KEY, INVESTMENT_CONCENTRATION_STORAGE_KEY, INVESTMENT_EXPOSURE_STORAGE_KEY, INVESTMENT_EXPOSURE_POLICY_STORAGE_KEY, INVESTMENT_DRAWDOWN_SNAPSHOT_STORAGE_KEY, INVESTMENT_DRAWDOWN_CALENDAR_STORAGE_KEY, INVESTMENT_STATEMENT_EVIDENCE_STORAGE_KEY, FAMILY_REGISTRY_STORAGE_KEY, LEDGER_IMPORT_TEMPLATES_STORAGE_KEY, LEDGER_PENDING_REVIEW_STORAGE_KEY, LEDGER_RECONCILIATION_HISTORY_STORAGE_KEY, INVESTMENT_CORPORATE_ACTIONS_STORAGE_KEY, ACCOUNT_LINKS_STORAGE_KEY, LEDGER_CORRECTION_PROPOSALS_STORAGE_NAMESPACE, LEDGER_RECONCILIATION_FINDINGS_STORAGE_NAMESPACE, INVESTMENT_LEDGER_IMPORT_OUTCOMES_STORAGE_KEY, INVESTMENT_LEDGER_IMPORT_SESSIONS_STORAGE_KEY, LEDGER_RECONCILIATION_RUNS_STORAGE_NAMESPACE, ACCOUNT_CONNECTIONS_STORAGE_NAMESPACE, ACCOUNT_SYNC_HISTORY_STORAGE_NAMESPACE, IMPORT_HISTORY_KEY, LEDGER_FINDING_EVIDENCE_STORAGE_NAMESPACE, INSURANCE_POLICIES_STORAGE_NAMESPACE, ESTATE_NOMINATIONS_STORAGE_NAMESPACE, FAMILY_OBLIGATIONS_STORAGE_NAMESPACE, ILLIQUID_ASSETS_STORAGE_NAMESPACE, INSTRUMENT_CLASSIFICATIONS_STORAGE_NAMESPACE, CONSOLIDATED_FAMILY_WEALTH_STORAGE_NAMESPACE, AI_RESEARCH_RECORDS_STORAGE_NAMESPACE, AI_PROVIDER_SELECTION_KEY, MARKET_INTELLIGENCE_LAB_NAMESPACE, FIRE_SIMULATION_RECORDS_STORAGE_NAMESPACE, RESTORE_DRILL_RECORD_STORAGE_NAMESPACE, SMALLCASE_PPF_NPS_STORAGE_NAMESPACE, COVERAGE_GAP_INPUTS_STORAGE_NAMESPACE, CONTEXT_PACK_BRIDGE_STORAGE_NAMESPACE];
    const absent = Symbol('absent-storage-value');
    try {
        return keys.some((key) => {
            const parsed = sharedWorkspaceSnapshot().read(key, absent);
            if (parsed === absent) return false;
            // Empty shared-ownership records are the always-carried
            // default, not user data.
            if (key === MARKET_INTELLIGENCE_LAB_NAMESPACE) {
                // Every Lab collection counts: consent/document/
                // research/virtual records alone are real operator
                // data, and missing them would invite a restore over
                // them. A parse failure lands in the catch (data).
                return labRecordCount(parseLabRecords(parsed)) > 0;
            }
            if (key === FIRE_SIMULATION_RECORDS_STORAGE_NAMESPACE) {
                return (parsed?.runs?.length ?? 0) > 0;
            }
            if (key === CONSOLIDATED_FAMILY_WEALTH_STORAGE_NAMESPACE) {
                return (parsed?.sharedAssets?.length ?? 0) + (parsed?.sharedLiabilities?.length ?? 0)
                    + (parsed?.interFamilyBalances?.length ?? 0) > 0;
            }
            return !Array.isArray(parsed) || parsed.length > 0;
        });
    } catch {
        return true;
    }
}

function enqueueDatabaseSave(options = {}) {
    const operation = databaseSaveQueue.then(
        () => saveWorkspaceToDatabase(options),
        () => saveWorkspaceToDatabase(options)
    );
    databaseSaveQueue = operation.catch(() => false);
    return operation;
}

function scheduleDatabaseAutoSave() {
    if (!databaseStatusChecked || databaseRecoveryRequired || databaseWriteConflict || restoreBlocksDatabaseSave() || !databaseAutoSaveEnabled || workspace !== 'private'
        || !isPrivateWorkspaceAllowed(window.location.hostname)) return;
    // A fresh edit supersedes any pending retry and starts a new bounded retry window.
    clearTimeout(databaseAutoSaveTimer);
    databaseAutoSaveTimer = setTimeout(() => {
        void enqueueDatabaseSave({ quiet: true, retryAttempt: 0 });
    }, 450);
}

async function toggleDatabaseAutoSave() {
    if (databaseAutoSaveEnabled) {
        try {
            localStorage.removeItem(DATABASE_AUTO_SAVE_KEY);
            databaseAutoSaveEnabled = false;
            clearTimeout(databaseAutoSaveTimer);
            updateDatabaseAutoSaveButton();
            setDatabaseStatus('Automatic SQLite saves disabled', 'Your browser-local workspace remains available. The last database snapshot is unchanged.');
            showToast('Automatic SQLite saves disabled.');
        } catch {
            showToast('Could not change the automatic-save preference in browser storage.');
        }
        return;
    }
    await enqueueDatabaseSave({ enableAutoSave: true });
}

async function refreshDatabaseStatus() {
    if (!isPrivateWorkspaceAllowed(window.location.hostname)) {
        $('#database-storage').hidden = true;
        return false;
    }
    try {
        try { databaseAutoSaveEnabled = localStorage.getItem(DATABASE_AUTO_SAVE_KEY) === 'true'; } catch { /* preference remains off */ }
        updateDatabaseAutoSaveButton();
        const response = await fetch('./api/v1/database/status', { headers: { Accept: 'application/json' } });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Local SQLite service is unavailable.');
        $('#database-storage').hidden = false;
        databaseLastKnownUpdatedAt = result.updatedAt ?? null;
        // An outstanding restore marker means a confirmed restore
        // did not land in the browser mirrors (tab close, crash or
        // mirror failure after the server commit): browser and
        // server may diverge, so saves stay paused across reloads
        // and tabs until the operator restores from SQLite,
        // re-imports the backup, or explicitly confirms replacing
        // the server workspace with this browser workspace. Adopting
        // the server timestamp above is safe only because of this
        // block — without it the next autosave would overwrite the
        // restored server workspace with the older mirrors.
        const restoreMarker = readRestoreMarker(localStorage);
        if (restoreMarker) databaseWriteConflict = true;
        databaseRecoveryRequired = Boolean(result.hasWorkspace && !hasBrowserWorkspaceData()) || Boolean(restoreMarker);
        databaseStatusChecked = true;
        // Hydrating absent mirrors from the server mid-divergence
        // would mix restored collections into the older browser
        // workspace; skip it until the restore is resolved.
        if (!restoreMarker) await hydrateLedgerCollectionsFromDatabase();
        $('#database-restore-button').disabled = !result.hasWorkspace;
        $('#database-export-backup-button').disabled = !result.hasWorkspace;
        $('#database-online-backup-button').disabled = !result.hasWorkspace;
        $('#database-restore-button').textContent = databaseRecoveryRequired ? 'Review database recovery' : 'Restore from SQLite';
        const updated = result.updatedAt
            ? new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(result.updatedAt))
            : 'No database snapshot saved yet';
        const status = restoreMarker
            ? 'Restore did not complete in this browser · automatic saves paused'
            : databaseWriteConflict
            ? 'SQLite changed elsewhere · automatic saves paused'
            : databaseRecoveryRequired
                ? 'SQLite recovery needed · automatic saves paused'
                : databaseAutoSaveEnabled
                    ? 'SQLite ready · automatic saves enabled'
                    : result.hasWorkspace ? 'SQLite ready · saved workspace found' : 'SQLite ready · no saved workspace';
        const detail = restoreMarker
            ? `A confirmed restore (phase: ${restoreMarker.phase}) did not finish replacing this browser workspace, so the browser and the SQLite workspace saved at ${updated} may differ. Automatic writes are paused so the older browser data cannot overwrite the restored server workspace. Restore from SQLite or re-import the backup to finish, or explicitly confirm replacing the server workspace with this browser workspace.`
            : databaseWriteConflict
            ? `Another browser tab or process saved a newer SQLite snapshot at ${updated}. Automatic writes are paused. Restore the latest snapshot or explicitly confirm replacing it with this browser workspace.`
            : databaseRecoveryRequired
                ? `A saved SQLite workspace exists, but this browser has no workspace data. Review the saved snapshot before editing or saving; automatic saves are paused. Last database save: ${updated}.`
                : `Local SQLite · ${updated} · ${result.payloadBytes ? number(result.payloadBytes) + ' bytes stored' : 'No workspace data stored yet'}${result.capacity ? ` · ${result.capacity.percent}% of 32 MiB capacity${result.capacity.state === 'warning' || result.capacity.state === 'over-capacity' ? ' — capacity warning (80% threshold): export a verified backup; saves refuse at 100%, never truncate' : ''}` : ''}`;
        setDatabaseStatus(status, detail);
        void refreshOpsMonitoring();
        return true;
    } catch (error) {
        $('#database-storage').hidden = false;
        $('#database-restore-button').disabled = true;
        $('#database-export-backup-button').disabled = true;
        $('#database-online-backup-button').disabled = true;
        databaseStatusChecked = true;
        updateDatabaseAutoSaveButton();
        setDatabaseStatus('SQLite unavailable', error instanceof Error
            ? error.message + ' Start the local app with pnpm dashboard:serve.'
            : 'Start the local app with pnpm dashboard:serve.');
        return false;
    }
}

async function checkDatabaseIntegrity() {
    const resultElement = $('#database-integrity-result');
    const button = $('#database-integrity-button');
    if (!isPrivateWorkspaceAllowed(window.location.hostname)) {
        resultElement.textContent = 'Database integrity checks are available only in the local private workspace.';
        return;
    }
    button.disabled = true;
    resultElement.textContent = 'Checking SQLite database integrity…';
    try {
        const response = await fetch('./api/v1/database/integrity', { headers: { Accept: 'application/json' } });
        const result = await response.json();
        if (!response.ok || result.ok !== true) {
            resultElement.textContent = 'SQLite integrity check failed. ' +
                (Array.isArray(result.messages) && result.messages.length
                    ? result.messages.join(' ')
                    : 'The check could not confirm database integrity.');
            return;
        }
        resultElement.textContent = 'SQLite integrity check passed: ' +
            (Array.isArray(result.messages) ? result.messages.join(', ') : 'database structure is valid') + '.';
    } catch {
        resultElement.textContent = 'SQLite integrity check could not complete. Confirm the local dashboard server is running, then try again.';
    } finally {
        button.disabled = false;
    }
}

async function refreshOpsMonitoring() {
    const statusElement = $('#ops-monitoring-status');
    const alertsElement = $('#ops-monitoring-alerts');
    if (!statusElement || !alertsElement) return;
    if (!isPrivateWorkspaceAllowed(window.location.hostname)) {
        statusElement.textContent = 'Monitoring is available only in the local private workspace.';
        alertsElement.replaceChildren();
        return;
    }
    try {
        const response = await fetch('./api/v1/monitoring', { headers: { Accept: 'application/json' } });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Monitoring status is unavailable.');
        const backup = result.backupVerification ?? {};
        const drill = result.rollbackDrill ?? {};
        const describe = (label, entry) => entry.state === 'ok'
            ? `${label}: ok (${entry.ageHours}h ago)`
            : `${label}: ${entry.state ?? 'unknown'}${entry.finishedAt ? ` (last ${entry.finishedAt})` : ''}`;
        statusElement.textContent = `Overall: ${result.status ?? 'unknown'} · Ready: ${result.ready ? 'yes' : 'no'} · `
            + `${describe('Backup verification', backup)} · ${describe('Rollback drill', drill)}${result.capacity ? ` · Payload capacity: ${result.capacity.percent}% of 32 MiB${result.capacity.state === 'warning' ? ' (warning)' : ''}` : ''}.`;
        const items = (Array.isArray(result.alerts) ? result.alerts : []).map((entry) => {
            const item = document.createElement('li');
            // textContent only: alert text is never interpreted as HTML.
            item.textContent = `[${entry.severity}] ${entry.message} ${entry.action ?? ''}`.trim();
            return item;
        });
        if (items.length === 0) {
            const item = document.createElement('li');
            item.textContent = 'No local alerts.';
            items.push(item);
        }
        alertsElement.replaceChildren(...items);
    } catch {
        statusElement.textContent = 'Monitoring status could not be loaded. Confirm the local dashboard server is running, then refresh.';
        alertsElement.replaceChildren();
    }
}

async function createOnlineSqliteBackup() {
    const button = $('#database-online-backup-button');
    const resultElement = $('#database-integrity-result');
    if (!isPrivateWorkspaceAllowed(window.location.hostname)) {
        resultElement.textContent = 'Online SQLite backups are available only in the local private workspace.';
        return;
    }
    button.disabled = true;
    resultElement.textContent = 'Creating and verifying an online SQLite backup…';
    try {
        const response = await fetch('./api/v1/database/backup', { method: 'POST', headers: { Accept: 'application/json' } });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'The verified SQLite backup could not be created.');
        const count = Object.values(result.collectionCounts ?? {}).reduce((sum, value) => sum + value, 0);
        const collectionCount = Object.keys(result.collectionCounts ?? {}).length;
        resultElement.textContent = `Verified SQLite backup created: ${result.filename} (${number(result.bytes)} bytes; ${count} records across ${collectionCount} collections). Location: ${result.directory}. Copy this file to separate protected storage. Backups are not automatically rotated or encrypted.`;
    } catch (error) {
        resultElement.textContent = error instanceof Error ? error.message : 'The verified SQLite backup could not be created.';
    } finally {
        button.disabled = false;
        await refreshDatabaseStatus();
    }
}

async function exportSavedDatabaseBackup() {
    if (!isPrivateWorkspaceAllowed(window.location.hostname)) {
        showToast('SQLite backup export is available only in the local private workspace.');
        return;
    }
    const button = $('#database-export-backup-button');
    let exportAvailable = false;
    button.disabled = true;
    try {
        const response = await fetch('./api/v1/workspace', {
            headers: { Accept: 'application/json' }
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'The saved SQLite workspace could not be exported.');
        const payload = result.payload;
        // Revalidate at the export boundary so the downloaded file remains a supported
        // full-workspace backup even if a future server response changes unexpectedly.
        validateBackupPayload(payload, CURRENCY);
        exportAvailable = true;
        // Compact JSON so a near-cap export stays re-importable
        // under the 32 MiB import limit (see exportData).
        const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `pfo-os-sqlite-backup-${new Date().toISOString().slice(0, 10)}.json`;
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast('Exported the saved SQLite workspace backup. It is not encrypted: keep it in a secure location, copy it to separate protected storage, and verify it with the restore drill (scripts/ops/encrypted-export.mjs) before relying on it.');
    } catch (error) {
        showToast(error instanceof Error ? error.message : 'Could not export the saved SQLite workspace.');
    } finally {
        button.disabled = !exportAvailable;
    }
}

const DATABASE_AUTO_SAVE_RETRY_DELAYS_MS = [1000, 2000, 4000];

function scheduleDatabaseAutoSaveRetry(retryAttempt) {
    if (!databaseStatusChecked || databaseRecoveryRequired || databaseWriteConflict || restoreBlocksDatabaseSave() || !databaseAutoSaveEnabled
        || workspace !== 'private' || !isPrivateWorkspaceAllowed(window.location.hostname)) return;
    const delay = DATABASE_AUTO_SAVE_RETRY_DELAYS_MS[retryAttempt];
    if (!Number.isFinite(delay)) return;
    clearTimeout(databaseAutoSaveTimer);
    setDatabaseStatus('Automatic SQLite save failed · retry scheduled',
        `Temporary persistence failure. Retry ${retryAttempt + 1} of ${DATABASE_AUTO_SAVE_RETRY_DELAYS_MS.length} in ${delay / 1000} second(s). Browser-local data remains saved.`);
    databaseAutoSaveTimer = setTimeout(() => {
        if (!databaseStatusChecked || databaseRecoveryRequired || databaseWriteConflict || restoreBlocksDatabaseSave() || !databaseAutoSaveEnabled
            || workspace !== 'private' || !isPrivateWorkspaceAllowed(window.location.hostname)) return;
        void enqueueDatabaseSave({ quiet: true, retryAttempt: retryAttempt + 1 });
    }, delay);
}

async function saveWorkspaceToDatabase(options = {}) {
    if (restoreBlocksDatabaseSave()) {
        // Never save browser mirrors over a server workspace a
        // restore may already have replaced. The explicit
        // save-over path clears the marker first, after operator
        // confirmation, so reaching here is always a pause.
        setDatabaseStatus('SQLite save paused · restore outstanding',
            'A confirmed restore has not finished in this browser, so saving could overwrite the restored server workspace. Restore from SQLite or re-import the backup, or explicitly confirm replacing the server workspace.');
        if (!options.quiet) showToast('SQLite save paused: a restore is outstanding and this browser may differ from the server workspace.');
        return false;
    }
    const generationAtStart = restoreGeneration;
    let payload;
    try {
        payload = await buildDatabaseWorkspacePayload();
    } catch (error) {
        if (!options.quiet) showToast(error instanceof Error ? error.message : 'Could not validate the current workspace for database persistence.');
        if (options.quiet) setDatabaseStatus('Automatic SQLite save paused', error instanceof Error ? error.message : 'Workspace validation failed.');
        return false;
    }
    if (restoreBlocksDatabaseSave() || restoreGeneration !== generationAtStart) {
        setDatabaseStatus('SQLite save paused · restore intervened',
            'A restore started or finished while this save was being assembled, so the assembled payload may mix pre- and post-restore data and was not saved. Retry the save once the restore outcome is shown.');
        if (!options.quiet) showToast('SQLite save paused: a restore intervened while the save was being assembled. Nothing was saved.');
        return false;
    }
    const button = $('#database-save-button');
    let retryableFailure = false;
    button.disabled = true;
    setDatabaseStatus(options.quiet ? 'Automatically saving workspace to SQLite…' : 'Saving validated workspace to SQLite…');
    try {
        const response = await fetch('./api/v1/workspace', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ payload, expectedUpdatedAt: databaseLastKnownUpdatedAt })
        });
        if (response.status === 408 || response.status === 429 || response.status >= 500) retryableFailure = true;
        const result = await response.json();
        if (!response.ok) {
            if (response.status === 409) databaseWriteConflict = true;
            throw new Error(result.error || 'SQLite save failed.');
        }
        databaseLastKnownUpdatedAt = result.updatedAt ?? null;
        if (options.enableAutoSave) {
            try {
                localStorage.setItem(DATABASE_AUTO_SAVE_KEY, 'true');
                databaseAutoSaveEnabled = true;
                updateDatabaseAutoSaveButton();
            } catch {
                setDatabaseStatus('Workspace saved; automatic saves not enabled', 'SQLite contains the snapshot, but the browser could not store the automatic-save preference.');
                showToast('Workspace saved, but automatic saves could not be enabled. Check browser storage and retry.');
                return true;
            }
        }
        $('#database-restore-button').disabled = false;
        $('#database-export-backup-button').disabled = false;
        $('#database-online-backup-button').disabled = false;
        $('#database-restore-button').textContent = 'Restore from SQLite';
        databaseRecoveryRequired = false;
        databaseWriteConflict = false;
        const savedAt = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
            .format(new Date(result.updatedAt));
        const detail = `Saved ${result.recordCount} records, ${result.goalCount} goals, ${result.cashFlowTransactionCount} transactions, ${result.budgetCount} budgets, and ${result.historicalSnapshotCount} history snapshots at ${savedAt}.`;
        if (options.quiet) {
            setDatabaseStatus('Auto-save saved to SQLite', detail);
        } else if (options.enableAutoSave) {
            setDatabaseStatus('Automatic SQLite saves enabled', detail);
            showToast('Workspace saved and automatic SQLite saves enabled.');
        } else {
            setDatabaseStatus('SQLite save complete', detail);
            showToast('Complete private workspace saved to the local SQLite database.');
        }
        return true;
    } catch (error) {
        if (error instanceof TypeError) retryableFailure = true;
        const message = error instanceof Error
            ? error.message + ' Browser-local data is still saved; the database may be ahead.'
            : 'Browser-local data is still saved; the database may be ahead.';
        if (databaseWriteConflict) {
            setDatabaseStatus('SQLite changed elsewhere · automatic saves paused', message);
            await refreshDatabaseStatus();
        } else if (options.quiet && retryableFailure && databaseAutoSaveEnabled) {
            const retryAttempt = Number.isInteger(options.retryAttempt) && options.retryAttempt >= 0 ? options.retryAttempt : 0;
            if (retryAttempt < DATABASE_AUTO_SAVE_RETRY_DELAYS_MS.length) {
                scheduleDatabaseAutoSaveRetry(retryAttempt);
            } else {
                setDatabaseStatus('Automatic SQLite save paused after retries',
                    message + ' Automatic retry limit reached. Browser-local data remains available; make another edit or retry a manual save.');
            }
        } else {
            setDatabaseStatus(options.quiet ? 'Automatic SQLite save failed' : 'SQLite save failed', message);
        }
        if (!options.quiet) showToast(databaseWriteConflict
            ? 'SQLite changed in another tab or process. Automatic saves are paused; review the latest database snapshot before continuing.'
            : 'SQLite save failed. The current browser workspace was not changed.');
        return false;
    } finally {
        button.disabled = false;
    }
}

async function restoreWorkspaceFromDatabase() {
    if (!isPrivateWorkspaceAllowed(window.location.hostname)) {
        showLocalWorkspaceRequired();
        return;
    }
    if (restoreImportInProgress) {
        showToast('A workspace restore is already in progress. Wait for its outcome before restoring from SQLite.');
        return;
    }
    const button = $('#database-restore-button');
    button.disabled = true;
    // A save still in flight would advance the server version after
    // this restore reads it, so the restore's expected-updatedAt
    // check would 409 and the restored workspace never lands.
    // Drain the save queue first; queued saves assembled before the
    // restore still complete against the pre-restore version.
    await databaseSaveQueue;
    setDatabaseStatus('Reading saved workspace from SQLite…');
    try {
        const response = await fetch('./api/v1/workspace', { headers: { Accept: 'application/json' } });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'No saved SQLite workspace is available.');
        // Reuse the existing schema-v4 preview, confirmation, validation, and atomic local restore path.
        const file = new File([JSON.stringify(result.payload)], 'pfo-os-sqlite-workspace.json', { type: 'application/json' });
        importData(file, { preserveRecordIds: true, sourceLabel: 'the local SQLite database', expectedDatabaseUpdatedAt: result.updatedAt ?? null });
        setDatabaseStatus('SQLite workspace loaded for restore preview',
            `Last database save: ${new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(result.updatedAt))}. Confirm the import preview to replace the browser workspace.`);
    } catch (error) {
        setDatabaseStatus('SQLite restore unavailable', error instanceof Error ? error.message : 'Could not read the saved workspace.');
        showToast(error instanceof Error ? error.message : 'Could not read the saved SQLite workspace.');
    } finally {
        button.disabled = false;
        await refreshDatabaseStatus();
    }
}

/**
 * Build the complete schema-v16 payload for the server restore
 * endpoint from a validated backup, or null when the backup is not a
 * complete v16 workspace (older backups restore locally and migrate;
 * the server records then reconcile on the next save).
 */
function buildServerRestorePayload(backup, validatedRecords, parsed) {
    if (!backup.includesCashFlow || !backup.includesInvestmentLedger || !backup.includesFamilyRegistry
        || !backup.includesInvestmentCorporateActions || !backup.includesAccountLinks) return null;
    const payload = {
        schemaVersion: 16, currency: CURRENCY,
        exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : new Date().toISOString(),
        records: validatedRecords, goals: backup.goals, cashFlowEntries: backup.cashFlowEntries,
        budgets: backup.budgets, historicalSnapshots: backup.historicalSnapshots,
        investmentAccounts: backup.investmentAccounts, investmentInstruments: backup.investmentInstruments,
        investmentTransactions: backup.investmentTransactions, investmentValuations: backup.investmentValuations,
        investmentCashAccounts: backup.investmentCashAccounts, investmentCashMovements: backup.investmentCashMovements,
        investmentCashTransfers: backup.investmentCashTransfers, investmentCashStatements: backup.investmentCashStatements,
        investmentAllocationPolicies: backup.investmentAllocationPolicies ?? [],
        investmentConcentrationPolicies: backup.investmentConcentrationPolicies ?? [],
        investmentExposureClassifications: backup.investmentExposureClassifications ?? [],
        investmentExposurePolicies: backup.investmentExposurePolicies ?? [],
        investmentDrawdownSnapshots: backup.investmentDrawdownSnapshots ?? [],
        investmentDrawdownCalendars: backup.investmentDrawdownCalendars ?? [],
        investmentStatementEvidence: backup.investmentStatementEvidence ?? [],
        familyMembers: backup.familyMembers, familyInstitutions: backup.familyInstitutions,
        familyAccounts: backup.familyAccounts, familyManualHoldings: backup.familyManualHoldings,
        familyLiabilities: backup.familyLiabilities,
        ledgerImportTemplates: backup.ledgerImportTemplates ?? [],
        ledgerPendingReviewQueue: backup.ledgerPendingReviewQueue ?? [],
        ledgerReconciliationHistory: backup.ledgerReconciliationHistory ?? [],
        investmentCorporateActions: backup.investmentCorporateActions,
        accountLinks: backup.accountLinks,
        ledgerCorrectionProposals: backup.ledgerCorrectionProposals,
        ledgerReconciliationFindings: backup.ledgerReconciliationFindings,
        investmentLedgerImportOutcomes: backup.investmentLedgerImportOutcomes,
    };
    for (const key of ['investmentLedgerImportSessions', 'ledgerReconciliationRuns', 'ledgerFindingEvidence', 'accountConnections', 'accountSyncHistory', 'dashboardImportHistory', 'insurancePolicies', 'estateNominations', 'familyObligations', 'illiquidAssets', 'instrumentClassifications', 'consolidatedFamilyWealthRecords', 'aiResearchRecords', 'aiProviderSelection', 'marketIntelligenceRecords', 'fireSimulationRecords', 'restoreDrillRecord', 'smallcasePpfNpsRecords', 'coverageGapInputs', 'contextPackBridgeRecords', 'excludedCollections']) {
        if (backup[key] !== undefined) payload[key] = backup[key];
    }
    return payload;
}

/**
 * Pre-validate every browser write a restore will make, against the
 * effective post-restore context, BEFORE the server restore runs
 * (wave B restore atomicity). The persist functions re-validate as
 * they write — some against collections read back from storage — so
 * without this pass a validation failure could surface only after
 * the server had already committed, leaving browser and server
 * diverged. Anything that throws here aborts the whole restore with
 * nothing changed anywhere. Quota exhaustion cannot be pre-proved;
 * that failure stays recoverable through the rollback snapshot plus
 * the divergence block in the caller.
 */
function prevalidateBrowserRestoreWrites(backup, validatedRecords) {
    calculateFinancialTotals(validatedRecords);
    JSON.stringify(validatedRecords);
    JSON.stringify(backup.goals);
    validateCashFlowEntries(backup.cashFlowEntries);
    validateCashFlowBudgets(backup.budgets);
    if (backup.includesHistoricalSnapshots) validateHistoricalSnapshots(backup.historicalSnapshots, CURRENCY);
    const effectiveLedger = backup.includesInvestmentLedger ? backup : readInvestmentLedgerCollections();
    if (backup.includesInvestmentLedger) validateInvestmentLedgerCollections(backup);
    if (backup.includesInvestmentCashLedger) {
        validateInvestmentCashCollections({ ...effectiveLedger, ...backup });
    }
    if (backup.includesInvestmentAllocationPolicies) {
        validateInvestmentAllocationCollections({ ...effectiveLedger, investmentAllocationPolicies: backup.investmentAllocationPolicies });
    }
    if (backup.includesInvestmentConcentrationPolicies) {
        validateInvestmentConcentrationCollections({ ...effectiveLedger, investmentConcentrationPolicies: backup.investmentConcentrationPolicies });
    }
    if (backup.includesInvestmentExposureClassifications) {
        validateInvestmentExposureClassifications(backup.investmentExposureClassifications,
            { instruments: effectiveLedger.investmentInstruments });
    }
    if (backup.includesInvestmentExposurePolicies) {
        const classifications = backup.includesInvestmentExposureClassifications
            ? { investmentExposureClassifications: backup.investmentExposureClassifications }
            : readInvestmentExposureClassifications();
        validateInvestmentExposurePolicyCollections({
            ...effectiveLedger, ...classifications,
            investmentExposurePolicies: backup.investmentExposurePolicies,
        });
    }
    if (backup.includesInvestmentDrawdownSnapshots) {
        validateInvestmentDrawdownSnapshots({ ...backup, investmentDrawdownSnapshots: backup.investmentDrawdownSnapshots });
    }
    if (backup.includesInvestmentDrawdownCalendars) {
        validateInvestmentDrawdownCalendars({ ...backup, investmentDrawdownCalendars: backup.investmentDrawdownCalendars });
    }
    if (backup.includesInvestmentStatementEvidence) {
        validateInvestmentStatementEvidence({ ...backup, investmentStatementEvidence: backup.investmentStatementEvidence });
    }
    if (backup.includesFamilyRegistry) validateFamilyRegistryCollections(backup);
    if (backup.includesLedgerImportTemplates) validateLedgerImportTemplates(backup);
    if (backup.includesLedgerPendingReviewQueue) validateLedgerPendingReviewQueue(backup);
    if (backup.includesLedgerReconciliationHistory) validateLedgerReconciliationHistory(backup);
    if (backup.includesInvestmentCorporateActions) validateInvestmentCorporateActions(backup);
    if (backup.includesAccountLinks) validateAccountLinkCollection(backup.accountLinks);
    if (backup.includesLedgerCorrectionProposals || backup.includesLedgerReconciliationFindings
        || backup.includesInvestmentLedgerImportOutcomes || backup.includesInvestmentLedgerImportSessions
        || backup.includesLedgerReconciliationRuns || backup.includesLedgerFindingEvidence) {
        // Dry-run the exact persist against in-memory storage: it
        // validates every carried collection before writing any.
        const scratch = new Map();
        persistLedgerWorkspaceCollections({
            getItem: (key) => scratch.get(key) ?? null,
            setItem: (key, value) => scratch.set(key, value),
            removeItem: (key) => scratch.delete(key),
        }, backup);
    }
    // Optional collections: run the exact serializers the persist
    // step will run, so a serialization failure is a preparation
    // failure, not a post-server-commit surprise.
    if (backup.includesAccountConnections) serializeAccountConnectionCollection(backup.accountConnections);
    if (backup.includesAccountSyncHistory) serializeAccountSyncHistory(backup.accountSyncHistory);
    if (backup.includesConsolidatedFamilyWealthRecords) serializeConsolidatedFamilyWealthRecords(backup.consolidatedFamilyWealthRecords);
    if (backup.includesAiResearchRecords) serializeAiResearchRecords(backup.aiResearchRecords);
    if (backup.includesMarketIntelligenceRecords) serializeLabRecords(backup.marketIntelligenceRecords);
    if (backup.includesFireSimulationRecords) serializeFireSimulationRecords(backup.fireSimulationRecords);
    if (backup.includesRestoreDrillRecord) serializeRestoreDrillRecord(backup.restoreDrillRecord);
    if (backup.includesSmallcasePpfNpsRecords) validateSmallcasePpfNpsRecords(backup.smallcasePpfNpsRecords);
    for (const key of ['dashboardImportHistory', 'insurancePolicies', 'estateNominations', 'familyObligations',
        'illiquidAssets', 'instrumentClassifications', 'aiProviderSelection']) {
        if (backup[key] !== undefined) JSON.stringify(backup[key]);
    }
    if (backup.includesCoverageGapInputs) validateCoverageGapInputs(backup.coverageGapInputs);
    if (backup.includesContextPackBridgeRecords) validateContextPackBridgeRecordsForBackup(backup.contextPackBridgeRecords);
    if (backup.includesInstrumentClassifications) {
        validateInstrumentClassifications(backup.instrumentClassifications,
            { instruments: effectiveLedger.investmentInstruments });
    }
}

/** Key-order-insensitive JSON form for divergence comparison. */
function canonicalRestoreJson(value) {
    if (Array.isArray(value)) return '[' + value.map(canonicalRestoreJson).join(',') + ']';
    if (value && typeof value === 'object') {
        return '{' + Object.keys(value).filter((key) => value[key] !== undefined).sort()
            .map((key) => JSON.stringify(key) + ':' + canonicalRestoreJson(value[key])).join(',') + '}';
    }
    return JSON.stringify(value) ?? 'null';
}

/**
 * True when the server workspace carries exactly the collections
 * this restore sent (the server may additionally carry optional
 * collections it preserved, and a different exportedAt). Used only
 * to reconcile an ambiguous restore outcome, never to assume one.
 */
function serverWorkspaceMatchesRestore(sentPayload, serverPayload) {
    if (!serverPayload || typeof serverPayload !== 'object') return false;
    for (const [key, value] of Object.entries(sentPayload)) {
        if (key === 'exportedAt') continue;
        if (canonicalRestoreJson(value) !== canonicalRestoreJson(serverPayload[key])) return false;
    }
    return true;
}

/**
 * Reconcile a restore POST whose outcome is unknown — the
 * connection dropped or the response was unreadable after the
 * request may already have committed (wave B). Three outcomes:
 * the token never moved (restore did not land; safe to retry), the
 * server now carries exactly what was sent (restore landed; proceed
 * with the browser phase and announce its token), or anything else
 * (divergence: block save-over and say so). Never guesses.
 */
async function reconcileAmbiguousServerRestore(payload, expectedUpdatedAt) {
    let workspaceResponse;
    try {
        workspaceResponse = await fetch('./api/v1/workspace', { headers: { Accept: 'application/json' } });
    } catch {
        // Unconfirmable is not a refusal: report unknown so the
        // caller keeps the durable restore marker and pauses saves
        // until the operator resolves which workspace the server
        // holds, instead of claiming nothing was imported.
        databaseWriteConflict = true;
        return { state: 'unknown' };
    }
    if (workspaceResponse.status === 404 && expectedUpdatedAt === null) {
        throw new Error('The server restore did not land (no workspace snapshot exists). Nothing was imported; retry the restore.');
    }
    if (!workspaceResponse.ok) {
        databaseWriteConflict = true;
        return { state: 'unknown' };
    }
    const current = await workspaceResponse.json().catch(() => null);
    if (!current || typeof current.updatedAt !== 'string') {
        databaseWriteConflict = true;
        return { state: 'unknown' };
    }
    if (current.updatedAt === expectedUpdatedAt) {
        throw new Error('The server restore did not land; the previous database snapshot is unchanged. Nothing was imported; retry the restore.');
    }
    if (serverWorkspaceMatchesRestore(payload, current.payload)) {
        // Do not adopt the token here: mirrors still hold the
        // pre-restore workspace until the caller's browser phase
        // lands; the caller adopts it then.
        return {
            state: 'restored',
            preRestoreBackup: null,
            updatedAt: current.updatedAt,
            reconciled: true,
        };
    }
    databaseWriteConflict = true;
    throw new Error('The SQLite workspace changed during the restore and does not match this backup. '
        + 'Nothing was imported in this browser, and database saves are paused: review the latest snapshot before restoring or saving over it.');
}

/**
 * Restore the server records (workspace snapshot, canonical family
 * record, account links) through the atomic server endpoint before
 * the browser mirrors are replaced. Returns { state: 'restored',
 * preRestoreBackup, updatedAt } on success, { state: 'unavailable' }
 * when the local server cannot be reached (explicit local-only
 * fallback), { state: 'unknown' } when the restore request may
 * have committed but its outcome could not be confirmed even after
 * reconciling against the server, and throws when the server is
 * reachable but refuses — the caller then aborts the whole restore
 * with nothing changed. A 401/403 from the status probe is a
 * refusal, not unreachability: the operator gate is on and this
 * browser is not signed in, so falling back to a browser-only
 * restore would silently diverge browser and server records. Only
 * a network-level failure (or a non-auth error such as no database
 * configured) takes the local-only fallback.
 *
 * Concurrency (wave B): the expected token is the version this
 * browser last knew, NOT a fresh status read — fetching a fresh
 * token immediately before restoring would silently overwrite a
 * snapshot another tab or process saved since this browser last
 * looked. A status token that differs from the last-known token is
 * divergence: the restore aborts, save-over is blocked, and the
 * operator refreshes/reviews before retrying. The family/links
 * side-record tokens are read fresh (this browser does not track
 * them) and checked inside the server transaction, closing the
 * race across the pre-restore backup window.
 *
 * This function deliberately does not adopt the new server
 * timestamp or clear conflict/recovery state: the browser mirrors
 * still hold the pre-restore workspace until the caller's browser
 * phase lands, and adopting the timestamp early would let an
 * autosave of the old mirrors pass the concurrency check and
 * overwrite the restored server workspace. The caller adopts it
 * only after the mirrors are replaced (and announces
 * pfo:database-updated then, never before).
 */
async function attemptServerRestore(payload, expectedDatabaseUpdatedAt = undefined) {
    let statusResponse;
    try {
        statusResponse = await fetch('./api/v1/database/status', { headers: { Accept: 'application/json' } });
    } catch {
        return { state: 'unavailable' };
    }
    if (statusResponse.status === 401 || statusResponse.status === 403) {
        throw new Error('The local server refused the restore because this browser is not signed in to the operator gate (HTTP '
            + statusResponse.status + '). Sign in and retry. Nothing was imported.');
    }
    if (!statusResponse.ok) return { state: 'unavailable' };
    const status = await statusResponse.json().catch(() => null);
    if (!status || typeof status !== 'object') return { state: 'unavailable' };
    const serverUpdatedAt = status.updatedAt ?? null;
    // A restore-from-SQLite pins the token of the snapshot it
    // fetched for preview: if the server moved after that fetch,
    // restoring the previewed (older) payload over the newer
    // snapshot is divergence, even if this browser has since
    // refreshed its last-known token.
    const pinnedUpdatedAt = expectedDatabaseUpdatedAt !== undefined
        ? expectedDatabaseUpdatedAt
        : (databaseStatusChecked ? databaseLastKnownUpdatedAt : serverUpdatedAt);
    if (serverUpdatedAt !== pinnedUpdatedAt) {
        // Pause saves and abort before the POST. Deliberately do
        // not adopt the newer server token here: with the stale
        // token retained, any save that slips past the pause still
        // conflicts instead of overwriting the newer snapshot.
        databaseWriteConflict = true;
        throw new Error('The SQLite workspace changed since this browser last read it (another tab or process saved a newer snapshot). '
            + 'Nothing was imported and database saves are paused: refresh the database status and review the latest snapshot, then retry the restore if replacing it is intended.');
    }
    const expectedUpdatedAt = pinnedUpdatedAt;
    let response;
    try {
        response = await fetch('./api/v1/database/restore', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({
                payload,
                expectedUpdatedAt,
                expectedFamilyWealthUpdatedAt: status.familyWealthUpdatedAt ?? null,
                expectedAccountLinksUpdatedAt: status.accountLinksUpdatedAt ?? null,
            })
        });
    } catch {
        // The request may have committed before the connection
        // dropped: reconcile against the server instead of assuming
        // either outcome; if reconciliation cannot confirm, the
        // outcome is unknown and the caller keeps the marker.
        return reconcileAmbiguousServerRestore(payload, expectedUpdatedAt);
    }
    const result = await response.json().catch(() => null);
    if (!response.ok) {
        if (response.status === 409) {
            databaseWriteConflict = true;
            throw new Error((result?.error || 'The server restore was refused because the database changed.')
                + (result && typeof result.preRestoreBackup === 'string'
                    ? ' The previous database was preserved as ' + result.preRestoreBackup + '.'
                    : '')
                + ' Nothing was imported, and database saves are paused until the latest snapshot is reviewed.');
        }
        if (response.status >= 500) {
            // A server error after the commit point is ambiguous in
            // the same way a dropped connection is.
            return reconcileAmbiguousServerRestore(payload, expectedUpdatedAt);
        }
        throw new Error(((result && result.error) || 'The server restore was refused.')
            + (result && typeof result.preRestoreBackup === 'string'
                ? ' The previous database was preserved as ' + result.preRestoreBackup + '.'
                : '')
            + ' Nothing was imported.');
    }
    if (!result || typeof result.updatedAt !== 'string') {
        // Success status without a usable version: reconcile —
        // the server may have committed, and only an exact match
        // proves it; otherwise the outcome is unknown, not restored.
        return reconcileAmbiguousServerRestore(payload, expectedUpdatedAt);
    }
    // Do NOT adopt the token, announce pfo:database-updated, or
    // clear conflict/recovery flags yet: the browser mirrors still
    // hold the pre-restore workspace, and listeners/autosaves
    // reacting now would render/save stale browser state against
    // the restored server workspace. The caller adopts the token,
    // clears the durable marker and announces the new version only
    // after the browser restore has landed (deterministic
    // ordering); if the browser phase fails, it blocks save-over.
    return {
        state: 'restored',
        preRestoreBackup: typeof result.preRestoreBackup === 'string' ? result.preRestoreBackup : null,
        updatedAt: result.updatedAt,
    };
}

/**
 * After a server restore, adopt any optional collections the server
 * preserved (absent from the backup) into the browser mirrors, so
 * browser and server hold the same workspace and a later automatic
 * save cannot wipe the preserved server collections with a payload
 * assembled from mirrors that never had them (wave B divergence).
 * Returns a note when adoption could not be verified; the caller
 * then blocks save-over rather than letting the two sides drift.
 */
async function adoptServerPreservedCollections(backup, serverRestoreUpdatedAt) {
    let response;
    try {
        response = await fetch('./api/v1/workspace', { headers: { Accept: 'application/json' } });
    } catch {
        return ' Preserved server collections could not be verified after the restore; database saves are paused until the server state is reviewed.';
    }
    if (!response.ok) {
        return ' Preserved server collections could not be verified after the restore (HTTP ' + response.status + '); database saves are paused until the server state is reviewed.';
    }
    const current = await response.json().catch(() => null);
    if (!current || current.updatedAt !== serverRestoreUpdatedAt || !current.payload) {
        return ' The SQLite workspace changed again immediately after the restore; database saves are paused until the latest snapshot is reviewed.';
    }
    const serverPayload = current.payload;
    const adopted = {};
    const flagByKey = {
        accountConnections: 'includesAccountConnections',
        accountSyncHistory: 'includesAccountSyncHistory',
        dashboardImportHistory: 'includesDashboardImportHistory',
        insurancePolicies: 'includesInsurancePolicies',
        estateNominations: 'includesEstateNominations',
        familyObligations: 'includesFamilyObligations',
        illiquidAssets: 'includesIlliquidAssets',
        instrumentClassifications: 'includesInstrumentClassifications',
        consolidatedFamilyWealthRecords: 'includesConsolidatedFamilyWealthRecords',
        aiResearchRecords: 'includesAiResearchRecords',
        aiProviderSelection: 'includesAiProviderSelection',
        marketIntelligenceRecords: 'includesMarketIntelligenceRecords',
        fireSimulationRecords: 'includesFireSimulationRecords',
        restoreDrillRecord: 'includesRestoreDrillRecord',
        smallcasePpfNpsRecords: 'includesSmallcasePpfNpsRecords',
        coverageGapInputs: 'includesCoverageGapInputs',
        contextPackBridgeRecords: 'includesContextPackBridgeRecords',
    };
    for (const [key, flag] of Object.entries(flagByKey)) {
        if (!backup[flag] && serverPayload[key] !== undefined) {
            adopted[flag] = true;
            adopted[key] = serverPayload[key];
        }
    }
    try {
        if (Object.keys(adopted).length > 0) persistOptionalBackupCollections(adopted);
        const ledgerAdopted = {};
        for (const [key, flag] of [['investmentLedgerImportSessions', 'includesInvestmentLedgerImportSessions'],
            ['ledgerReconciliationRuns', 'includesLedgerReconciliationRuns'],
            ['ledgerFindingEvidence', 'includesLedgerFindingEvidence']]) {
            if (!backup[flag] && serverPayload[key] !== undefined) ledgerAdopted[key] = serverPayload[key];
        }
        if (Object.keys(ledgerAdopted).length > 0) {
            persistLedgerWorkspaceCollections(localStorage, ledgerAdopted);
        }
    } catch {
        return ' Preserved server collections could not be mirrored into this browser; database saves are paused so they are not overwritten.';
    }
    return '';
}

/**
 * Every browser collection a restore (or server-preserved adoption
 * after it) may replace. Wave N1: the restore preview baselines
 * these keys and refuses if any changed while confirming, so a
 * write from another tab during the preview is never silently
 * overwritten by the confirmed replacement. Divergence predating
 * the preview is shown in the preview divergence lines (computed
 * from a fresh records read) and is replaced only as confirmed.
 */
function restoreGuardedKeys() {
    return [
        STORAGE_KEY, GOALS_STORAGE_KEY, CASH_FLOW_STORAGE_KEY, CASH_FLOW_BUDGETS_STORAGE_KEY,
        HISTORICAL_STORAGE_KEY,
        ...Object.values(INVESTMENT_STORAGE_KEYS),
        ...Object.values(INVESTMENT_CASH_STORAGE_KEYS),
        INVESTMENT_ALLOCATION_STORAGE_KEY, INVESTMENT_CONCENTRATION_STORAGE_KEY,
        INVESTMENT_EXPOSURE_STORAGE_KEY, INVESTMENT_EXPOSURE_POLICY_STORAGE_KEY,
        INVESTMENT_DRAWDOWN_SNAPSHOT_STORAGE_KEY, INVESTMENT_DRAWDOWN_CALENDAR_STORAGE_KEY,
        INVESTMENT_STATEMENT_EVIDENCE_STORAGE_KEY, FAMILY_REGISTRY_STORAGE_KEY,
        LEDGER_IMPORT_TEMPLATES_STORAGE_KEY, LEDGER_PENDING_REVIEW_STORAGE_KEY,
        LEDGER_RECONCILIATION_HISTORY_STORAGE_KEY, INVESTMENT_CORPORATE_ACTIONS_STORAGE_KEY,
        ACCOUNT_LINKS_STORAGE_KEY, LEDGER_CORRECTION_PROPOSALS_STORAGE_NAMESPACE,
        LEDGER_RECONCILIATION_FINDINGS_STORAGE_NAMESPACE,
        INVESTMENT_LEDGER_IMPORT_OUTCOMES_STORAGE_KEY,
        INVESTMENT_LEDGER_IMPORT_SESSIONS_STORAGE_KEY,
        LEDGER_RECONCILIATION_RUNS_STORAGE_NAMESPACE, LEDGER_FINDING_EVIDENCE_STORAGE_NAMESPACE,
        ACCOUNT_CONNECTIONS_STORAGE_NAMESPACE, ACCOUNT_SYNC_HISTORY_STORAGE_NAMESPACE,
        IMPORT_HISTORY_KEY, INSURANCE_POLICIES_STORAGE_NAMESPACE,
        ESTATE_NOMINATIONS_STORAGE_NAMESPACE, FAMILY_OBLIGATIONS_STORAGE_NAMESPACE,
        ILLIQUID_ASSETS_STORAGE_NAMESPACE, INSTRUMENT_CLASSIFICATIONS_STORAGE_NAMESPACE,
        CONSOLIDATED_FAMILY_WEALTH_STORAGE_NAMESPACE, AI_RESEARCH_RECORDS_STORAGE_NAMESPACE,
        AI_PROVIDER_SELECTION_KEY, MARKET_INTELLIGENCE_LAB_NAMESPACE,
        FIRE_SIMULATION_RECORDS_STORAGE_NAMESPACE, RESTORE_DRILL_RECORD_STORAGE_NAMESPACE,
        SMALLCASE_PPF_NPS_STORAGE_NAMESPACE,
        COVERAGE_GAP_INPUTS_STORAGE_NAMESPACE,
        CONTEXT_PACK_BRIDGE_STORAGE_NAMESPACE,
    ];
}

function importData(file, options = {}) {
    if (!isPrivateWorkspaceAllowed(window.location.hostname)) {
        showLocalWorkspaceRequired();
        return;
    }
    if (!file) return;
    if (/\.pfoenc$/i.test(file.name)) {
        // An encrypted export is not importable JSON; naming the
        // decrypt step beats a raw JSON parse error.
        showToast('This is an encrypted backup (.pfoenc), so it cannot be imported directly. Decrypt it first with: node scripts/ops/encrypted-export.mjs decrypt --in <file>.pfoenc --out <file>.json — then import the JSON and delete the plaintext afterwards. Nothing was imported.');
        recordDashboardImport('workspace-backup', file.name, false, 'Encrypted export selected; decrypt before importing.');
        return;
    }
    if (restoreImportInProgress) {
        // Two interleaved restores could each commit the server and
        // then replace mirrors in the opposite order, diverging
        // browser and server with both reporting success.
        showToast('A workspace restore is already in progress. Wait for its outcome before importing another backup; nothing was imported.');
        return;
    }
    // Reject before FileReader allocates/decodes the entire backup; no workspace data is touched.
    // Aligned with the 32 MiB workspace payload cap (ruling 8A).
    const maximumBackupBytes = 32 * 1024 * 1024;
    if (file.size > maximumBackupBytes) {
        showToast('Backup file exceeds the 32 MiB limit. No records were imported.');
        return;
    }
    const reader = new FileReader();
    reader.addEventListener('load', async () => {
        if (restoreImportInProgress) {
            showToast('A workspace restore is already in progress. Wait for its outcome before importing another backup; nothing was imported.');
            $('#import-file').value = '';
            return;
        }
        restoreImportInProgress = true;
        // Restore phase tracking for the outer catch: the durable
        // marker is written only after operator confirmation, and
        // is cleared there only when nothing committed anywhere.
        let restoreMarkerWritten = false;
        let restoreServerCommitted = false;
        let restoreBrowserCommitted = false;
        try {
            let parsed;
            try {
                parsed = JSON.parse(String(reader.result));
            } catch {
                throw new Error('This file is not readable as a PFO OS JSON backup: it may be truncated, an encrypted export that must be decrypted first (scripts/ops/encrypted-export.mjs decrypt), or a different file entirely. No records were imported; preserve the file for diagnosis and use another known-good export if available.');
            }
            const backup = validateBackupPayload(parsed, CURRENCY);
            if (backup.includesInvestmentLedger && !backup.includesInvestmentConcentrationPolicies) {
                const existingPolicies = sharedWorkspaceSnapshot().read(INVESTMENT_CONCENTRATION_STORAGE_KEY, []);
                if (!Array.isArray(existingPolicies)) throw new Error('Existing investment concentration policies are not a valid collection. The older backup was not imported.');
                try {
                    validateInvestmentConcentrationCollections({ ...backup, investmentConcentrationPolicies: existingPolicies });
                } catch (error) {
                    throw new Error('This older backup would invalidate existing concentration policy references. Policies were preserved and no data was imported. Review the policy references before retrying.', { cause: error });
                }
            }
            if (backup.includesInvestmentLedger && !backup.includesInvestmentAllocationPolicies) {
                const existingPolicies = sharedWorkspaceSnapshot().read(INVESTMENT_ALLOCATION_STORAGE_KEY, []);
                if (!Array.isArray(existingPolicies)) throw new Error('Existing investment allocation policies are not a valid collection. The older backup was not imported.');
                try {
                    validateInvestmentAllocationCollections({ ...backup, investmentAllocationPolicies: existingPolicies });
                } catch (error) {
                    throw new Error('This legacy backup would invalidate existing allocation policy references. Policies were preserved and no data was imported. Review the policy references before retrying.', { cause: error });
                }
            }
            if (backup.includesInvestmentLedger && !backup.includesInvestmentExposureClassifications) {
                const existingClassifications = sharedWorkspaceSnapshot().read(INVESTMENT_EXPOSURE_STORAGE_KEY, []);
                if (!Array.isArray(existingClassifications)) throw new Error('Existing investment exposure classifications are not a valid collection. The older backup was not imported.');
                try {
                    validateInvestmentExposureClassifications(existingClassifications, { instruments: backup.investmentInstruments });
                } catch (error) {
                    throw new Error('This older backup would invalidate existing exposure classification references. Classifications were preserved and no data was imported. Review the instrument references before retrying.', { cause: error });
                }
            }
            if (!backup.includesInvestmentExposurePolicies) {
                const existingPolicies = sharedWorkspaceSnapshot().read(INVESTMENT_EXPOSURE_POLICY_STORAGE_KEY, []);
                if (!Array.isArray(existingPolicies)) throw new Error('Existing investment exposure policies are not a valid collection. The older backup was not imported.');
                const targetLedger = backup.includesInvestmentLedger ? backup : readInvestmentLedgerCollections();
                const targetClassifications = backup.includesInvestmentExposureClassifications
                    ? { investmentExposureClassifications: backup.investmentExposureClassifications }
                    : readInvestmentExposureClassifications();
                if (!investmentStorageHealthy || !investmentExposureStorageHealthy) {
                    throw new Error('Current investment data could not be validated. The older backup was not imported.');
                }
                try {
                    validateInvestmentExposurePolicyCollections({
                        ...targetLedger, ...targetClassifications, investmentExposurePolicies: existingPolicies
                    });
                    investmentExposurePolicyStorageHealthy = true;
                } catch (error) {
                    throw new Error('This backup would invalidate existing exposure policy group or dimension references. Policies were preserved and no data was imported. Review the classification and policy references before retrying.', { cause: error });
                }
            }
            if (!backup.includesInvestmentDrawdownSnapshots) {
                const existingSnapshots = sharedWorkspaceSnapshot().read(INVESTMENT_DRAWDOWN_SNAPSHOT_STORAGE_KEY, []);
                if (!Array.isArray(existingSnapshots)) throw new Error('Existing investment drawdown snapshots are not a valid collection. The older backup was not imported.');
                const targetLedger = backup.includesInvestmentLedger ? backup : readInvestmentLedgerCollections();
                const targetCash = backup.includesInvestmentCashLedger ? backup : readInvestmentCashCollections();
                if (!investmentStorageHealthy || !investmentCashStorageHealthy) {
                    throw new Error('Current investment ledger or cash data could not be validated. The older backup was not imported.');
                }
                try {
                    validateInvestmentDrawdownSnapshots({ ...targetLedger, ...targetCash, investmentDrawdownSnapshots: existingSnapshots });
                    investmentDrawdownSnapshotStorageHealthy = true;
                } catch (error) {
                    throw new Error('This older backup would invalidate existing drawdown snapshot references. Snapshots were preserved and no data was imported. Review the investment ledger and cash-account references before retrying.', { cause: error });
                }
            }
            if (!backup.includesInvestmentDrawdownCalendars) {
                const existingCalendars = sharedWorkspaceSnapshot().read(INVESTMENT_DRAWDOWN_CALENDAR_STORAGE_KEY, []);
                if (!Array.isArray(existingCalendars)) throw new Error('Existing investment drawdown calendars are not a valid collection. The older backup was not imported.');
                const targetLedger = backup.includesInvestmentLedger ? backup : readInvestmentLedgerCollections();
                if (!investmentStorageHealthy) throw new Error('Current investment ledger could not be validated. The older backup was not imported.');
                try {
                    validateInvestmentDrawdownCalendars({ ...targetLedger, investmentDrawdownCalendars: existingCalendars });
                    investmentDrawdownCalendarStorageHealthy = true;
                } catch (error) {
                    throw new Error('This older backup would invalidate existing drawdown calendar account references. Calendars were preserved and no data was imported. Review the investment account references before retrying.', { cause: error });
                }
            }
            if (!backup.includesInvestmentStatementEvidence) {
                const existingEvidence = sharedWorkspaceSnapshot().read(INVESTMENT_STATEMENT_EVIDENCE_STORAGE_KEY, []);
                if (!Array.isArray(existingEvidence)) throw new Error('Existing investment statement evidence is not a valid collection. The older backup was not imported.');
                const targetLedger = backup.includesInvestmentLedger ? backup : readInvestmentLedgerCollections();
                if (!investmentStorageHealthy) throw new Error('Current investment ledger could not be validated. The older backup was not imported.');
                try {
                    validateInvestmentStatementEvidence({ ...targetLedger, investmentStatementEvidence: existingEvidence });
                    investmentStatementEvidenceStorageHealthy = true;
                } catch (error) {
                    throw new Error('This older backup would invalidate existing statement evidence account or instrument references. Evidence was preserved and no data was imported.', { cause: error });
                }
            }
            if (!backup.includesFamilyRegistry) {
                const existingRegistry = sharedWorkspaceSnapshot().read(FAMILY_REGISTRY_STORAGE_KEY,
                    { familyMembers: [], familyInstitutions: [], familyAccounts: [], familyManualHoldings: [], familyLiabilities: [] });
                try {
                    validateFamilyRegistryCollections(existingRegistry);
                    familyRegistryStorageHealthy = true;
                } catch (error) {
                    throw new Error('This older backup does not include a family registry, and the existing registry could not be validated. The registry was preserved and no data was imported.', { cause: error });
                }
            }
            if (!backup.includesLedgerImportTemplates) {
                const existingTemplates = sharedWorkspaceSnapshot().read(LEDGER_IMPORT_TEMPLATES_STORAGE_KEY, []);
                try {
                    validateLedgerImportTemplates({ ledgerImportTemplates: existingTemplates });
                    ledgerCollectionsStorageHealthy = true;
                } catch (error) {
                    throw new Error('This older backup does not include ledger import templates, and the existing templates could not be validated. The templates were preserved and no data was imported.', { cause: error });
                }
            }
            if (!backup.includesLedgerPendingReviewQueue) {
                const existingItems = sharedWorkspaceSnapshot().read(LEDGER_PENDING_REVIEW_STORAGE_KEY, []);
                try {
                    validateLedgerPendingReviewQueue({ ledgerPendingReviewQueue: existingItems });
                    ledgerCollectionsStorageHealthy = true;
                } catch (error) {
                    throw new Error('This older backup does not include a ledger pending-review queue, and the existing queue could not be validated. The queue was preserved and no data was imported.', { cause: error });
                }
            }
            if (!backup.includesLedgerReconciliationHistory) {
                const existingEntries = sharedWorkspaceSnapshot().read(LEDGER_RECONCILIATION_HISTORY_STORAGE_KEY, []);
                try {
                    validateLedgerReconciliationHistory({ ledgerReconciliationHistory: existingEntries });
                    ledgerCollectionsStorageHealthy = true;
                } catch (error) {
                    throw new Error('This older backup does not include ledger reconciliation history, and the existing history could not be validated. The history was preserved and no data was imported.', { cause: error });
                }
            }
            // Mission 9 (S1): the five v16 collections. An older backup does
            // not include them, so the existing browser values are validated
            // and preserved. The two stored logs are validated as log
            // objects (their localStorage representation); the three newer
            // keys hold plain arrays. No values are written here — C/E wire
            // the persist functions with their readers; D's persistAccountLinks
            // is wired into the restore below.
            if (!backup.includesInvestmentCorporateActions) {
                const existingActions = sharedWorkspaceSnapshot().read(INVESTMENT_CORPORATE_ACTIONS_STORAGE_KEY, []);
                if (!Array.isArray(existingActions)) throw new Error('This older backup does not include investment corporate actions, and the existing actions could not be validated. The actions were preserved and no data was imported.');
                ledgerCollectionsStorageHealthy = true;
            }
            if (!backup.includesAccountLinks) {
                if (localStorage.getItem(ACCOUNT_LINKS_STORAGE_KEY) !== null) {
                    try {
                        validateAccountLinkCollection(sharedWorkspaceSnapshot().read(ACCOUNT_LINKS_STORAGE_KEY));
                        ledgerCollectionsStorageHealthy = true;
                    } catch (error) {
                        throw new Error('This older backup does not include account links, and the existing links could not be validated. The links were preserved and no data was imported.', { cause: error });
                    }
                }
            }
            if (!backup.includesLedgerCorrectionProposals) {
                if (localStorage.getItem(LEDGER_CORRECTION_PROPOSALS_STORAGE_NAMESPACE) !== null) {
                    try {
                        validateLedgerCorrectionProposalLogData(sharedWorkspaceSnapshot().read(LEDGER_CORRECTION_PROPOSALS_STORAGE_NAMESPACE));
                        ledgerCollectionsStorageHealthy = true;
                    } catch (error) {
                        throw new Error('This older backup does not include ledger correction proposals, and the existing proposals could not be validated. The proposals were preserved and no data was imported.', { cause: error });
                    }
                }
            }
            if (!backup.includesLedgerReconciliationFindings) {
                if (localStorage.getItem(LEDGER_RECONCILIATION_FINDINGS_STORAGE_NAMESPACE) !== null) {
                    try {
                        validateLedgerReconciliationFindingsLogData(sharedWorkspaceSnapshot().read(LEDGER_RECONCILIATION_FINDINGS_STORAGE_NAMESPACE));
                        ledgerCollectionsStorageHealthy = true;
                    } catch (error) {
                        throw new Error('This older backup does not include ledger reconciliation findings, and the existing findings could not be validated. The findings were preserved and no data was imported.', { cause: error });
                    }
                }
            }
            if (!backup.includesInvestmentLedgerImportOutcomes) {
                const existingOutcomes = sharedWorkspaceSnapshot().read(INVESTMENT_LEDGER_IMPORT_OUTCOMES_STORAGE_KEY, []);
                if (!Array.isArray(existingOutcomes)) throw new Error('This older backup does not include investment ledger import outcomes, and the existing outcomes could not be validated. The outcomes were preserved and no data was imported.');
                ledgerCollectionsStorageHealthy = true;
            }
            if (!backup.includesInvestmentLedgerImportSessions) {
                const existingSessions = sharedWorkspaceSnapshot().read(INVESTMENT_LEDGER_IMPORT_SESSIONS_STORAGE_KEY, []);
                if (!Array.isArray(existingSessions)) throw new Error('This older backup does not include investment ledger import sessions, and the existing sessions could not be validated. The sessions were preserved and no data was imported.');
                ledgerCollectionsStorageHealthy = true;
            }
            if (!backup.includesLedgerReconciliationRuns) {
                const existingRuns = sharedWorkspaceSnapshot().read(LEDGER_RECONCILIATION_RUNS_STORAGE_NAMESPACE, []);
                if (!Array.isArray(existingRuns)) throw new Error('This older backup does not include ledger reconciliation runs, and the existing runs could not be validated. The runs were preserved and no data was imported.');
                ledgerCollectionsStorageHealthy = true;
            }
            if (!backup.includesLedgerFindingEvidence) {
                const existingEvidence = sharedWorkspaceSnapshot().read(LEDGER_FINDING_EVIDENCE_STORAGE_NAMESPACE, []);
                if (!Array.isArray(existingEvidence)) throw new Error('This older backup does not include ledger finding evidence, and the existing evidence could not be validated. The evidence was preserved and no data was imported.');
                ledgerCollectionsStorageHealthy = true;
            }
            const validatedRecords = backup.records.map((item) => ({
                ...item,
                id: options.preserveRecordIds && typeof item.id === 'string' && item.id.trim()
                    ? item.id
                    : crypto.randomUUID()
            }));

            const preview = summarizeValidatedBackup(backup);
            const provenance = assessBackupProvenance(backup);
            // Wave N1 preview baseline (see restoreGuardedKeys).
            const restorePreviewBaseline = new Map(
                restoreGuardedKeys().map((key) => [key, localStorage.getItem(key)]));
            const previewLines = [
                'Backup import preview',
                '',
                'Source: ' + (options.sourceLabel ?? file.name),
                'Schema: ' + (provenance.schemaVersion === null ? 'unknown' : 'v' + provenance.schemaVersion)
                    + ' · Currency: ' + (provenance.currency ?? 'unknown')
                    + ' · Exported: ' + (provenance.exportedAt === null ? 'date unknown'
                        : provenance.exportedAt.slice(0, 10)
                            + (provenance.ageDays === null ? '' : ' (' + provenance.ageDays + ' day' + (provenance.ageDays === 1 ? '' : 's') + ' ago)')),
            ];
            if (provenance.warning) previewLines.push(provenance.warning);
            if (workspace === 'private') {
                // Divergence, not just contents: what this restore
                // would change in the current private workspace.
                // (In the sample workspace the current records are
                // demo data, so a comparison would mislead.)
                const divergence = compareBackupWithCurrent(backup, readPrivateRecords({ syncBaseline: false }));
                previewLines.push('Current workspace: ' + divergence.currentRecordCount + ' financial records'
                    + (divergence.currentNetWorth === null ? '' : ', net worth ' + money(divergence.currentNetWorth))
                    + ' → backup: ' + divergence.backupRecordCount + ' records, net worth ' + money(divergence.backupNetWorth)
                    + (divergence.netWorthDelta === null ? '' : ' (net worth change ' + (divergence.netWorthDelta >= 0 ? '+' : '') + money(divergence.netWorthDelta) + ')'));
                if (divergence.warning) previewLines.push(divergence.warning);
            }
            previewLines.push(
                '',
                'Financial records: ' + preview.recordCount,
                'Assets: ' + money(preview.assets),
                'Liabilities: ' + money(preview.liabilities),
                'Net worth: ' + money(preview.netWorth)
            );
            if (preview.includesGoals) previewLines.push('Saved goals: ' + preview.goalCount);
            else previewLines.push('Saved goals: not included (existing goals will be preserved)');
            if (preview.includesFamilyRegistry) previewLines.push('Family members: ' + preview.familyMemberCount + '; institutions: ' + preview.familyInstitutionCount + '; accounts: ' + preview.familyAccountCount + '; manual holdings: ' + preview.familyManualHoldingCount + '; liabilities: ' + preview.familyLiabilityCount);
            else previewLines.push('Family registry: not included in this backup; existing registry is preserved.');
            if (preview.includesLedgerImportTemplates) previewLines.push('Ledger import templates: ' + preview.ledgerImportTemplateCount);
            else previewLines.push('Ledger import templates: not included in this backup; existing templates are preserved.');
            if (preview.includesLedgerPendingReviewQueue) previewLines.push('Ledger pending-review items: ' + preview.ledgerPendingReviewItemCount);
            else previewLines.push('Ledger pending-review queue: not included in this backup; existing queue is preserved.');
            if (preview.includesLedgerReconciliationHistory) previewLines.push('Ledger reconciliation history entries: ' + preview.ledgerReconciliationHistoryEntryCount);
            else previewLines.push('Ledger reconciliation history: not included in this backup; existing history is preserved.');
            if (preview.includesInvestmentCorporateActions) previewLines.push('Investment corporate actions: ' + preview.investmentCorporateActionCount);
            else previewLines.push('Investment corporate actions: not included in this backup; existing actions are preserved.');
            if (preview.includesAccountLinks) previewLines.push('Account links: ' + preview.accountLinkCount);
            else previewLines.push('Account links: not included in this backup; existing links are preserved.');
            if (preview.includesLedgerCorrectionProposals) previewLines.push('Ledger correction proposal logs: ' + preview.ledgerCorrectionProposalCount);
            else previewLines.push('Ledger correction proposals: not included in this backup; existing proposals are preserved.');
            if (preview.includesLedgerReconciliationFindings) previewLines.push('Ledger reconciliation findings logs: ' + preview.ledgerReconciliationFindingCount);
            else previewLines.push('Ledger reconciliation findings: not included in this backup; existing findings are preserved.');
            if (preview.includesInvestmentLedgerImportOutcomes) previewLines.push('Investment ledger import outcome reports: ' + preview.investmentLedgerImportOutcomeCount);
            else previewLines.push('Investment ledger import outcomes: not included in this backup; existing outcomes are preserved.');
            if (preview.includesInvestmentLedgerImportSessions) previewLines.push('Investment ledger import sessions: ' + preview.investmentLedgerImportSessionCount);
            else previewLines.push('Investment ledger import sessions: not included in this backup; existing sessions are preserved.');
            if (preview.includesLedgerReconciliationRuns) previewLines.push('Ledger reconciliation runs: ' + preview.ledgerReconciliationRunCount);
            else previewLines.push('Ledger reconciliation runs: not included in this backup; existing runs are preserved.');
            if (preview.includesLedgerFindingEvidence) previewLines.push('Ledger finding evidence attachments: ' + preview.ledgerFindingEvidenceCount);
            else previewLines.push('Ledger finding evidence: not included in this backup; existing evidence is preserved.');
            if (preview.includesAccountConnections) previewLines.push('Account connections: ' + preview.accountConnectionCount + ' (configuration only; no credential material)');
            else previewLines.push('Account connections: not included in this backup; existing connections are preserved.');
            if (preview.includesAccountSyncHistory) previewLines.push('Account sync history runs: ' + preview.accountSyncRunCount);
            else previewLines.push('Account sync history: not included in this backup; existing sync history is preserved.');
            if (preview.includesDashboardImportHistory) previewLines.push('Dashboard import history entries: ' + preview.dashboardImportHistoryEntryCount);
            else previewLines.push('Dashboard import history: not included in this backup; existing history is preserved.');
            if (preview.includesInsurancePolicies) previewLines.push('Insurance policies: ' + preview.insurancePolicyCount);
            else previewLines.push('Insurance policies: not included in this backup; existing policies are preserved.');
            if (preview.includesEstateNominations) previewLines.push('Estate nomination records: ' + preview.estateNominationCount);
            else previewLines.push('Estate nomination records: not included in this backup; existing records are preserved.');
            if (preview.includesFamilyObligations) previewLines.push('Family obligations: ' + preview.familyObligationCount);
            else previewLines.push('Family obligations: not included in this backup; existing obligations are preserved.');
            if (preview.includesIlliquidAssets) previewLines.push('Property & illiquid assets: ' + preview.illiquidAssetCount);
            else previewLines.push('Property & illiquid assets: not included in this backup; existing registry is preserved.');
            if (preview.includesInstrumentClassifications) previewLines.push('Instrument classifications: ' + preview.instrumentClassificationCount);
            else previewLines.push('Instrument classifications: not included in this backup; existing classifications are preserved.');
            if (preview.includesConsolidatedFamilyWealthRecords) previewLines.push('Shared-ownership records: ' + preview.sharedAssetCount + ' shared assets, ' + preview.sharedLiabilityCount + ' shared liabilities, ' + preview.interFamilyBalanceCount + ' inter-family balances');
            else previewLines.push('Shared-ownership records: not included in this backup; existing records are preserved.');
            if (preview.includesAiResearchRecords) previewLines.push('AI research records (advisory only): ' + preview.aiExplanationCount + ' explanations, ' + preview.aiRecommendationCount + ' recommendations');
            else previewLines.push('AI research records: not included in this backup; existing records are preserved.');
            if (preview.includesAiProviderSelection) previewLines.push('AI provider selection: ' + preview.aiSelectedProvider + ' selected; paid activation will be forced OFF on restore.');
            else previewLines.push('AI provider selection: not included in this backup; existing selection is preserved.');
            if (preview.includesMarketIntelligenceRecords) previewLines.push('Market Intelligence Lab records: ' + preview.marketIntelligenceRecordCount + ' total (' + preview.marketIntelligenceDocumentCount + ' documents, ' + preview.marketIntelligenceConsentCount + ' source consents of which ' + preview.marketIntelligenceRevokedConsentCount + ' revoked, ' + preview.marketIntelligenceResearchCount + ' research, ' + preview.marketIntelligenceCostEntryCount + ' cost entries); Lab paid activation will be forced OFF on restore, and revoked/expired consents stay revoked/expired.');
            else previewLines.push('Market Intelligence Lab records: not included in this backup; existing Lab records are preserved.');
            if (preview.includesFireSimulationRecords) previewLines.push('Saved FIRE simulation runs: ' + preview.fireSimulationRunCount + (preview.latestFireSimulationAsOfDate ? ' (latest valued ' + preview.latestFireSimulationAsOfDate + ')' : ''));
            else previewLines.push('Saved FIRE simulation runs: not included in this backup; existing runs are preserved.');
            if (preview.includesRestoreDrillRecord) previewLines.push('Last successful restore recorded in this backup: ' + preview.restoreDrillRestoredAt.slice(0, 10) + ' (' + (preview.restoreDrillSource === 'sqlite' ? 'from the local SQLite database' : 'from a workspace backup file') + '); a successful restore now replaces it with this restore.');
            else previewLines.push('Last successful restore record: not included in this backup; the existing record is preserved until this restore succeeds.');
            if (preview.excludedCollections) previewLines.push('Not carried by this backup: ' + preview.excludedCollections.map((entry) => entry.collection).join(', ') + '.');
            if (preview.includesHistoricalSnapshots) previewLines.push('Historical snapshots: ' + preview.historicalSnapshotCount);
            else previewLines.push('Historical snapshots: not included (existing history will be preserved)');
            if (preview.includesCashFlow) {
                previewLines.push(
                    'Cash-flow transactions: ' + preview.cashFlowTransactionCount,
                    'Recorded income: ' + money(preview.cashFlowIncome),
                    'Recorded expenses: ' + money(preview.cashFlowExpenses),
                    'Net cash flow: ' + money(preview.cashFlowNet),
                    'Category budgets: ' + preview.budgetCount
                );
            } else {
                previewLines.push('Cash flow and budgets: not included (existing data will be preserved)');
            }
            if (backup.includesInvestmentCashLedger) previewLines.push(
                'Investment cash accounts: ' + backup.investmentCashAccounts.length,
                'Investment cash movements: ' + backup.investmentCashMovements.length,
                'Investment cash transfers: ' + backup.investmentCashTransfers.length,
                'Investment cash statements: ' + backup.investmentCashStatements.length
            );
            if (backup.includesInvestmentAllocationPolicies) previewLines.push('Investment allocation policy versions: ' + backup.investmentAllocationPolicies.length);
            else if (backup.includesInvestmentLedger) previewLines.push('Investment allocation policies: not included (existing policies will be preserved)');
            if (backup.includesInvestmentConcentrationPolicies) previewLines.push('Investment concentration policy versions: ' + backup.investmentConcentrationPolicies.length);
            else if (backup.includesInvestmentLedger) previewLines.push('Investment concentration policies: not included (existing policies will be preserved)');
            if (backup.includesInvestmentExposureClassifications) previewLines.push('Investment exposure classifications: ' + backup.investmentExposureClassifications.length);
            else if (backup.includesInvestmentLedger) previewLines.push('Investment exposure classifications: not included (existing classifications will be preserved)');
            if (backup.includesInvestmentExposurePolicies) previewLines.push('Investment exposure policy versions: ' + backup.investmentExposurePolicies.length);
            else if (backup.includesInvestmentLedger) previewLines.push('Investment exposure policies: not included (existing policies will be preserved)');
            if (backup.includesInvestmentDrawdownSnapshots) previewLines.push('Investment drawdown snapshots: ' + backup.investmentDrawdownSnapshots.length);
            else previewLines.push('Investment drawdown snapshots: not included (existing snapshots will be preserved if their ledger references remain valid)');
            if (backup.includesInvestmentDrawdownCalendars) previewLines.push('Investment drawdown calendars: ' + backup.investmentDrawdownCalendars.length);
            else previewLines.push('Investment drawdown calendars: not included (existing calendars will be preserved if account references remain valid)');
            if (backup.includesInvestmentStatementEvidence) previewLines.push('Investment transaction/holdings statement evidence: ' + backup.investmentStatementEvidence.length);
            else previewLines.push('Investment statement evidence: not included (existing evidence will be preserved if account and instrument references remain valid)');
            if (backup.includesInvestmentLedger) {
                previewLines.push(
                    'Investment accounts: ' + backup.investmentAccounts.length,
                    'Investment instruments: ' + backup.investmentInstruments.length,
                    'Investment transactions: ' + backup.investmentTransactions.length,
                    'Investment valuations: ' + backup.investmentValuations.length
                );
            }
            previewLines.push(
                '',
                backup.includesHistoricalSnapshots
                    ? 'Importing replaces records, goals, cash-flow transactions, budgets, historical snapshots' + (backup.includesInvestmentLedger ? ', and all investment-ledger collections' : '') + ' in this browser.'
                    : backup.includesCashFlow
                        ? 'Importing replaces records, goals, cash-flow transactions, and budgets in this browser; existing history is preserved.'
                    : backup.includesGoals
                        ? 'Importing replaces financial records and saved goals in this browser.'
                        : 'Importing replaces financial records in this browser; saved goals, cash flow, and budgets are preserved.',
                'Export a backup first if you want to keep the current data.',
                '',
                'Import this backup now?'
            );
            const replacementConfirmed = await restorePreviewConfirmer.confirm(previewLines.join('\n'));
            if (!replacementConfirmed) {
                showToast('Import cancelled. Your existing data was not changed.');
                return;
            }
            // Wave N1: refuse if any collection the restore may
            // replace changed while the preview was open — the
            // confirmation described the workspace as previewed,
            // and proceeding would silently overwrite the newer
            // write. Nothing has committed anywhere yet.
            const changedRestoreKeys = [...restorePreviewBaseline]
                .filter(([key, raw]) => localStorage.getItem(key) !== raw)
                .map(([key]) => key);
            if (changedRestoreKeys.length > 0) {
                showToast('Workspace data changed in another tab while the restore preview was open (' + changedRestoreKeys.join(', ') + '), so nothing was imported. Reload the dashboard, review the current data, and import again if replacing it is still intended.');
                recordDashboardImport('workspace-backup', file.name, false, 'Restore refused: workspace changed in another tab while the preview was open (' + changedRestoreKeys.join(', ') + ').');
                return;
            }
            // Sync the cross-tab guard baselines to the confirmed
            // current state: the guarded writes below replace
            // exactly what was previewed and confirmed, and any
            // further divergence during the restore refuses.
            for (const key of restoreGuardedKeys()) noteCollectionBaseline(localStorage, key);

            // Durable divergence guard: from here until the browser
            // mirrors land, a marker in localStorage pauses database
            // saves in every tab and across reloads. If it cannot be
            // written, abort before anything changes — proceeding
            // server-first without it could leave the restored
            // server workspace exposed to an autosave of the older
            // mirrors with no trace of the divergence. A pending
            // autosave/retry is cancelled for the same reason.
            clearTimeout(databaseAutoSaveTimer);
            if (!markRestorePhase('prepared')) {
                showToast('Could not record the restore-in-progress marker in browser storage, so the restore was not started. Nothing was imported; check browser storage availability and retry.');
                return;
            }
            restoreMarkerWritten = true;
            setDatabaseStatus('Workspace restore in progress · automatic saves paused',
                'Do not edit or save until the restore outcome is shown; edits made now may be replaced by the restored workspace.');

            // Deterministic restore ordering (wave A2 + wave B):
            // snapshot the browser mirrors and pre-validate EVERY
            // browser write (validators and serializers, in their
            // effective post-restore context) BEFORE the server
            // restore, so a preparation failure aborts with nothing
            // changed anywhere, and the browser phase after the
            // server restore is writes-only with a rollback snapshot
            // already in hand.
            let storageKeys = [];
            let previousValues = [];
            if (backup.includesCashFlow) {
                storageKeys = [STORAGE_KEY, GOALS_STORAGE_KEY, CASH_FLOW_STORAGE_KEY, CASH_FLOW_BUDGETS_STORAGE_KEY, HISTORICAL_STORAGE_KEY, ...(backup.includesInvestmentLedger ? Object.values(INVESTMENT_STORAGE_KEYS) : []),
                    ...(backup.includesInvestmentCashLedger ? Object.values(INVESTMENT_CASH_STORAGE_KEYS) : []),
                    ...(backup.includesInvestmentAllocationPolicies ? [INVESTMENT_ALLOCATION_STORAGE_KEY] : []),
                    ...(backup.includesInvestmentConcentrationPolicies ? [INVESTMENT_CONCENTRATION_STORAGE_KEY] : []),
                    ...(backup.includesInvestmentExposureClassifications ? [INVESTMENT_EXPOSURE_STORAGE_KEY] : []),
                    ...(backup.includesInvestmentExposurePolicies ? [INVESTMENT_EXPOSURE_POLICY_STORAGE_KEY] : []),
                    ...(backup.includesInvestmentDrawdownSnapshots ? [INVESTMENT_DRAWDOWN_SNAPSHOT_STORAGE_KEY] : []),
                    ...(backup.includesInvestmentDrawdownCalendars ? [INVESTMENT_DRAWDOWN_CALENDAR_STORAGE_KEY] : []),
                    ...(backup.includesInvestmentStatementEvidence ? [INVESTMENT_STATEMENT_EVIDENCE_STORAGE_KEY] : []),
                    ...(backup.includesFamilyRegistry ? [FAMILY_REGISTRY_STORAGE_KEY] : []),
                    ...(backup.includesLedgerImportTemplates ? [LEDGER_IMPORT_TEMPLATES_STORAGE_KEY] : []),
                    ...(backup.includesLedgerPendingReviewQueue ? [LEDGER_PENDING_REVIEW_STORAGE_KEY] : []),
                    ...(backup.includesLedgerReconciliationHistory ? [LEDGER_RECONCILIATION_HISTORY_STORAGE_KEY] : []),
                    ...(backup.includesInvestmentCorporateActions ? [INVESTMENT_CORPORATE_ACTIONS_STORAGE_KEY] : []),
                    ...(backup.includesAccountLinks ? [ACCOUNT_LINKS_STORAGE_KEY] : []),
                    ...(backup.includesLedgerCorrectionProposals ? [LEDGER_CORRECTION_PROPOSALS_STORAGE_NAMESPACE] : []),
                    ...(backup.includesLedgerReconciliationFindings ? [LEDGER_RECONCILIATION_FINDINGS_STORAGE_NAMESPACE] : []),
                    ...(backup.includesInvestmentLedgerImportOutcomes ? [INVESTMENT_LEDGER_IMPORT_OUTCOMES_STORAGE_KEY] : []),
                    ...(backup.includesInvestmentLedgerImportSessions ? [INVESTMENT_LEDGER_IMPORT_SESSIONS_STORAGE_KEY] : []),
                    ...(backup.includesLedgerReconciliationRuns ? [LEDGER_RECONCILIATION_RUNS_STORAGE_NAMESPACE] : []),
                    ...(backup.includesLedgerFindingEvidence ? [LEDGER_FINDING_EVIDENCE_STORAGE_NAMESPACE] : []),
                    ...(backup.includesAccountConnections ? [ACCOUNT_CONNECTIONS_STORAGE_NAMESPACE] : []),
                    ...(backup.includesAccountSyncHistory ? [ACCOUNT_SYNC_HISTORY_STORAGE_NAMESPACE] : []),
                    ...(backup.includesDashboardImportHistory ? [IMPORT_HISTORY_KEY] : []),
                    ...(backup.includesInsurancePolicies ? [INSURANCE_POLICIES_STORAGE_NAMESPACE] : []),
                    ...(backup.includesEstateNominations ? [ESTATE_NOMINATIONS_STORAGE_NAMESPACE] : []),
                    ...(backup.includesFamilyObligations ? [FAMILY_OBLIGATIONS_STORAGE_NAMESPACE] : []),
                    ...(backup.includesIlliquidAssets ? [ILLIQUID_ASSETS_STORAGE_NAMESPACE] : []),
                    ...(backup.includesInstrumentClassifications ? [INSTRUMENT_CLASSIFICATIONS_STORAGE_NAMESPACE] : []),
                    ...(backup.includesConsolidatedFamilyWealthRecords ? [CONSOLIDATED_FAMILY_WEALTH_STORAGE_NAMESPACE] : []),
                    ...(backup.includesAiResearchRecords ? [AI_RESEARCH_RECORDS_STORAGE_NAMESPACE] : []),
                    ...(backup.includesAiProviderSelection ? [AI_PROVIDER_SELECTION_KEY] : []),
                    ...(backup.includesMarketIntelligenceRecords ? [MARKET_INTELLIGENCE_LAB_NAMESPACE] : []),
                    ...(backup.includesFireSimulationRecords ? [FIRE_SIMULATION_RECORDS_STORAGE_NAMESPACE] : []),
                    ...(backup.includesRestoreDrillRecord ? [RESTORE_DRILL_RECORD_STORAGE_NAMESPACE] : []),
                    ...(backup.includesSmallcasePpfNpsRecords ? [SMALLCASE_PPF_NPS_STORAGE_NAMESPACE] : []),
                    ...(backup.includesCoverageGapInputs ? [COVERAGE_GAP_INPUTS_STORAGE_NAMESPACE] : []),
                    ...(backup.includesContextPackBridgeRecords ? [CONTEXT_PACK_BRIDGE_STORAGE_NAMESPACE] : [])];
                try {
                    previousValues = storageKeys.map((key) => [key, localStorage.getItem(key)]);
                    prevalidateBrowserRestoreWrites(backup, validatedRecords);
                } catch (error) {
                    // Preparation failed before anything committed:
                    // clear the marker so saves are not blocked by a
                    // restore that never started.
                    if (clearRestorePhase()) restoreMarkerWritten = false;
                    else databaseWriteConflict = true;
                    showToast(error instanceof Error ? 'Could not safely prepare workspace restore: ' + error.message : 'Could not inspect current storage. Nothing was imported.');
                    return;
                }
            }
            let serverRestoreUpdatedAt = null;
            let serverRestored = false;
            // Mission 9 sequence 8: a complete v16 backup also
            // restores the canonical server records atomically before
            // the browser mirrors are replaced. A reachable server
            // refusing aborts the whole restore; an unreachable server
            // is an explicit local-only fallback named in the result.
            let serverRestoreNote = '';
            const serverPayload = buildServerRestorePayload(backup, validatedRecords, parsed);
            if (serverPayload) {
                const serverRestore = await attemptServerRestore(serverPayload, options.expectedDatabaseUpdatedAt);
                if (serverRestore.state === 'unknown') {
                    // The server may already hold the restored
                    // workspace while this browser still holds the
                    // old one. Keep the marker, pause saves, and
                    // make the operator resolve it explicitly —
                    // proceeding to replace mirrors or reporting a
                    // plain failure would both misstate the state.
                    restoreServerCommitted = true;
                    databaseWriteConflict = true;
                    databaseRecoveryRequired = true;
                    markRestorePhase('unknown');
                    setDatabaseStatus('Server restore outcome unknown · automatic saves paused',
                        'The restore request may have committed before its response was lost, so the server and this browser may differ. Automatic writes are paused. Restore from SQLite to see and adopt the server workspace, or re-import the backup.');
                    showToast('The server restore outcome could not be confirmed; the server workspace may already have been restored. This browser was not changed and automatic saves are paused. Restore from SQLite or re-import the backup before saving.');
                    recordDashboardImport('workspace-backup', file.name, false, 'Server restore outcome unknown; browser not changed, saves paused pending operator resolution.');
                    return;
                }
                serverRestored = serverRestore.state === 'restored';
                if (serverRestored) {
                    restoreServerCommitted = true;
                    // Best effort: the 'prepared' marker already
                    // blocks saves; recording the phase/timestamp
                    // only sharpens the recovery message.
                    markRestorePhase('server-restored', serverRestore.updatedAt);
                }
                serverRestoreUpdatedAt = serverRestore.updatedAt ?? null;
                serverRestoreNote = serverRestore.state === 'restored'
                    ? ' Server workspace, family record and account links were restored atomically'
                        + (serverRestore.reconciled ? ' (confirmed by reconciling with the server after the restore response was lost)' : '')
                        + (serverRestore.preRestoreBackup ? ' (previous database preserved as ' + serverRestore.preRestoreBackup + ').' : '.')
                    : ' The local server was unreachable, so only this browser was restored; server records were not updated and will reconcile on the next database save.';
            } else if (backup.includesFamilyRegistry) {
                serverRestoreNote = ' This older backup restored browser data only; server family/links records were not updated and will reconcile on the next database save.';
            }

            if (backup.includesCashFlow) {
                try {
                    if (!persistJson(localStorage, STORAGE_KEY, validatedRecords)) throw new Error('Could not save financial records.');
                    if (!saveSavedGoals(localStorage, backup.goals)) throw new Error('Could not save financial goals.');
                    if (!persistJson(localStorage, CASH_FLOW_STORAGE_KEY, backup.cashFlowEntries)) throw new Error('Could not save cash-flow transactions.');
                    if (!persistJson(localStorage, CASH_FLOW_BUDGETS_STORAGE_KEY, backup.budgets)) throw new Error('Could not save category budgets.');
                    if (backup.includesHistoricalSnapshots && !persistJson(localStorage, HISTORICAL_STORAGE_KEY, backup.historicalSnapshots)) throw new Error('Could not save historical snapshots.');
                    if (backup.includesInvestmentLedger) persistInvestmentLedgerCollections(backup);
                    if (backup.includesInvestmentCashLedger) persistInvestmentCashCollections(backup);
                    if (backup.includesInvestmentAllocationPolicies) persistInvestmentAllocationPolicies(backup.investmentAllocationPolicies);
                    if (backup.includesInvestmentConcentrationPolicies) persistInvestmentConcentrationPolicies(backup.investmentConcentrationPolicies);
                    if (backup.includesInvestmentExposureClassifications) persistInvestmentExposureClassifications(backup.investmentExposureClassifications);
                    if (backup.includesInvestmentExposurePolicies) persistInvestmentExposurePolicies(backup.investmentExposurePolicies);
                    if (backup.includesInvestmentDrawdownSnapshots) persistInvestmentDrawdownSnapshots(backup.investmentDrawdownSnapshots, backup);
                    if (backup.includesInvestmentDrawdownCalendars) persistInvestmentDrawdownCalendars(backup.investmentDrawdownCalendars, backup);
                    if (backup.includesInvestmentStatementEvidence) persistInvestmentStatementEvidence(backup.investmentStatementEvidence, backup);
                    if (backup.includesFamilyRegistry) persistFamilyRegistryCollections(backup);
                    if (backup.includesLedgerImportTemplates) persistLedgerImportTemplates(backup);
                    if (backup.includesLedgerPendingReviewQueue) persistLedgerPendingReviewQueue(backup);
                    if (backup.includesLedgerReconciliationHistory) persistLedgerReconciliationHistory(backup);
                    if (backup.includesInvestmentCorporateActions) persistInvestmentCorporateActions(backup);
                    if (backup.includesAccountLinks) persistAccountLinks(backup);
                    if (backup.includesLedgerCorrectionProposals || backup.includesLedgerReconciliationFindings || backup.includesInvestmentLedgerImportOutcomes || backup.includesInvestmentLedgerImportSessions || backup.includesLedgerReconciliationRuns || backup.includesLedgerFindingEvidence) persistLedgerWorkspaceCollections(localStorage, backup);
                    persistOptionalBackupCollections(backup);
                } catch (error) {
                    const rollback = restoreStorageSnapshot(localStorage, previousValues);
                    if (!rollback.ok) {
                        privateStorageHealthy = false;
                        goalsStorageHealthy = false;
                        historicalStorageHealthy = false;
                        investmentStorageHealthy = false;
                        investmentCashStorageHealthy = false;
                        investmentAllocationStorageHealthy = false;
                        investmentConcentrationStorageHealthy = false;
                        investmentExposureStorageHealthy = false;
                        investmentExposurePolicyStorageHealthy = false;
                        investmentDrawdownSnapshotStorageHealthy = false;
                        investmentDrawdownCalendarStorageHealthy = false;
                        investmentStatementEvidenceStorageHealthy = false;
                        familyRegistryStorageHealthy = false;
                        ledgerCollectionsStorageHealthy = false;
                        // Mixed old/new mirrors: keep the marker and
                        // pause saves until the operator recovers,
                        // whichever side of the restore the server
                        // is on.
                        databaseWriteConflict = true;
                        databaseRecoveryRequired = true;
                        if (serverRestored) databaseLastKnownUpdatedAt = serverRestoreUpdatedAt;
                        markRestorePhase('rollback-incomplete', serverRestoreUpdatedAt);
                        setDatabaseStatus('Workspace restore failed · rollback incomplete · automatic saves paused',
                            'Browser storage could not be rolled back completely (' + rollback.failedKeys.length + ' collection(s) unverified), so this browser may mix pre- and post-restore data'
                            + (serverRestored ? ' and the server workspace was already restored' : '')
                            + '. Automatic writes are paused. Preserve this browser profile, then restore from SQLite or re-import the backup.');
                        showToast('Workspace restore failed and rollback was incomplete. Stop editing and preserve this browser profile for recovery. Automatic saves are paused'
                            + (serverRestored ? '; the server workspace was already restored and differs from this browser.' : '.'));
                        recordDashboardImport('workspace-backup', file.name, false, 'Workspace restore failed; rollback incomplete, saves paused.');
                    } else if (serverRestored) {
                        // Mirrors are back to the pre-restore
                        // workspace but the server holds the restored
                        // one. Adopt the server timestamp only with
                        // saves paused by conflict + marker: adopting
                        // it unblocked (the previous behaviour) let
                        // the next autosave overwrite the restored
                        // server workspace with the older mirrors.
                        databaseWriteConflict = true;
                        databaseRecoveryRequired = true;
                        databaseLastKnownUpdatedAt = serverRestoreUpdatedAt;
                        markRestorePhase('browser-failed', serverRestoreUpdatedAt);
                        setDatabaseStatus('Server restored · browser restore failed · automatic saves paused',
                            'The server workspace, family record and account links were restored, but replacing this browser workspace failed and the previous browser data was put back. Automatic writes are paused so the older browser data cannot overwrite the restored server workspace. Restore from SQLite or re-import the backup to finish, or explicitly confirm replacing the server workspace with this browser workspace.');
                        showToast((error instanceof Error ? error.message + ' The previous workspace data was restored in this browser.' : 'Workspace restore failed; the previous data was restored in this browser.')
                            + ' WARNING: the server workspace was already restored and now differs from this browser; automatic saves are paused. Restore from SQLite or re-import the backup before saving, so the older browser data does not overwrite the restored server workspace.');
                        recordDashboardImport('workspace-backup', file.name, false, 'Server restored but browser restore failed; previous browser data restored, saves paused.');
                    } else {
                        // Nothing committed anywhere and the mirrors
                        // are verified back to the previous state:
                        // the marker has done its job.
                        if (clearRestorePhase()) restoreMarkerWritten = false;
                        else databaseWriteConflict = true;
                        showToast(error instanceof Error ? error.message + ' The previous workspace data was restored.' : 'Workspace restore failed; the previous data was restored.');
                        recordDashboardImport('workspace-backup', file.name, false, error instanceof Error ? error.message : 'Workspace restore failed; previous data restored.');
                    }
                    return;
                }
                restoreBrowserCommitted = true;
                if (serverRestored) {
                    // Only now, with mirrors replaced, adopt the
                    // restored server version — before any event
                    // that could schedule a save or announce the
                    // new version.
                    databaseLastKnownUpdatedAt = serverRestoreUpdatedAt;
                }
                // The durable marker stays until server-preserved
                // collections are adopted and verified below:
                // clearing it here would unpause saves in other
                // tabs while this browser's mirrors may still lack
                // preserved collections a save would then wipe.
                if (workspace === 'demo') switchWorkspace('private');
                records = validatedRecords;
                savedGoals = backup.goals;
                privateStorageHealthy = true;
                goalsStorageHealthy = true;
                if (backup.includesHistoricalSnapshots) historicalStorageHealthy = true;
                if (backup.includesInvestmentLedger) investmentStorageHealthy = true;
                if (backup.includesInvestmentCashLedger) investmentCashStorageHealthy = true;
                if (backup.includesInvestmentAllocationPolicies) investmentAllocationStorageHealthy = true;
                if (backup.includesInvestmentConcentrationPolicies) investmentConcentrationStorageHealthy = true;
                if (backup.includesInvestmentExposureClassifications) investmentExposureStorageHealthy = true;
                if (backup.includesInvestmentExposurePolicies) investmentExposurePolicyStorageHealthy = true;
                if (backup.includesInvestmentDrawdownSnapshots) investmentDrawdownSnapshotStorageHealthy = true;
                if (backup.includesInvestmentDrawdownCalendars) investmentDrawdownCalendarStorageHealthy = true;
                if (backup.includesInvestmentStatementEvidence) investmentStatementEvidenceStorageHealthy = true;
                if (backup.includesFamilyRegistry) familyRegistryStorageHealthy = true;
                if (backup.includesLedgerImportTemplates) ledgerCollectionsStorageHealthy = true;
                if (backup.includesLedgerPendingReviewQueue) ledgerCollectionsStorageHealthy = true;
                if (backup.includesLedgerReconciliationHistory) ledgerCollectionsStorageHealthy = true;
                if (backup.includesInvestmentCorporateActions) ledgerCollectionsStorageHealthy = true;
                let adoptionFailed = false;
                if (serverRestored && serverRestoreUpdatedAt !== null) {
                    // Adopt server-preserved optional collections
                    // into the mirrors before anything can trigger
                    // an automatic save assembled from them.
                    const adoptionNote = await adoptServerPreservedCollections(backup, serverRestoreUpdatedAt);
                    if (adoptionNote) {
                        // Mirrors landed but preserved collections
                        // could not be verified: keep the durable
                        // marker and pause saves rather than letting
                        // browser and server drift apart silently.
                        adoptionFailed = true;
                        databaseWriteConflict = true;
                        databaseRecoveryRequired = true;
                        markRestorePhase('unknown', serverRestoreUpdatedAt);
                        serverRestoreNote += adoptionNote;
                    }
                }
                // A pre-existing conflict does not block clearing:
                // the operator-chosen backup landing on both sides
                // (adoption verified) resolves that divergence.
                if (!adoptionFailed) {
                    if (clearRestorePhase()) {
                        restoreMarkerWritten = false;
                        // The browser now holds the operator-chosen
                        // backup, so any earlier divergence is
                        // resolved in its favour; the save
                        // concurrency check still protects a server
                        // that changed since.
                        databaseRecoveryRequired = false;
                        databaseWriteConflict = false;
                    } else {
                        databaseWriteConflict = true;
                        serverRestoreNote += ' The restore landed, but this browser could not clear its restore marker, so database saves stay paused until you restore from SQLite, re-import, or explicitly confirm a save.';
                    }
                }
                if (options.sourceLabel && options.sourceLabel.includes('SQLite') && !databaseWriteConflict) {
                    databaseRecoveryRequired = false;
                    databaseWriteConflict = false;
                }
                // The restore has landed on both sides (adoption
                // verified or explicitly paused): record it as the
                // last proven restore before any event that could
                // schedule a save, so that save carries the record.
                serverRestoreNote += recordSuccessfulRestoreDrill(backup, options);
                // Announce the new concurrency token before renders
                // and update events: listeners (and the automatic
                // save the cashflow event schedules) must already
                // hold the restored version, and a render failure
                // must not leave the token unannounced after both
                // sides have committed.
                if (serverRestoreUpdatedAt !== null) {
                    window.dispatchEvent(new CustomEvent('pfo:database-updated', {
                        detail: { updatedAt: serverRestoreUpdatedAt },
                    }));
                }
                renderSavedGoals();
                showGoalMessage();
                render();
                window.dispatchEvent(new Event('pfo:cashflow-restored'));
                window.dispatchEvent(new Event('pfo:cashflow-updated'));
                window.dispatchEvent(new Event('pfo:workspace-updated'));
                renderHistoricalSnapshots();
                const sourceSuffix = options.sourceLabel ? ' from ' + options.sourceLabel : '';
                showToast('Restored full workspace' + sourceSuffix + ': ' + records.length + ' records, ' + savedGoals.length
                    + ' goals, ' + backup.cashFlowEntries.length + ' cash-flow transactions, ' + backup.budgets.length + ' budgets'
                    + (backup.includesHistoricalSnapshots ? ', ' + backup.historicalSnapshots.length + ' historical snapshots' : '')
                    + (backup.includesInvestmentLedger ? ', ' + backup.investmentAccounts.length + ' investment accounts, ' + backup.investmentInstruments.length + ' instruments, ' + backup.investmentTransactions.length + ' investment transactions, and ' + backup.investmentValuations.length + ' valuations.' : '. Investment ledger data was preserved because this older backup did not include it.') + serverRestoreNote);
                recordDashboardImport('workspace-backup', file.name, true, 'Restored full workspace: ' + records.length + ' records, ' + savedGoals.length + ' goals.');
                return;
            }

            let previousGoalsRaw = null;
            if (backup.includesGoals) {
                try {
                    previousGoalsRaw = localStorage.getItem(GOALS_STORAGE_KEY);
                } catch {
                    if (clearRestorePhase()) restoreMarkerWritten = false;
                    else databaseWriteConflict = true;
                    showToast('Could not safely inspect saved goals. Nothing was imported.');
                    return;
                }
                if (!saveSavedGoals(localStorage, backup.goals)) {
                    if (clearRestorePhase()) restoreMarkerWritten = false;
                    else databaseWriteConflict = true;
                    showToast('Could not restore saved goals. Existing records and goals were left unchanged.');
                    return;
                }
            }

            if (!savePrivateRecords(validatedRecords, true)) {
                const rollback = backup.includesGoals
                    ? restoreStorageSnapshot(localStorage, [[GOALS_STORAGE_KEY, previousGoalsRaw]])
                    : { ok: true, failedKeys: [] };
                if (!rollback.ok) {
                    goalsStorageHealthy = false;
                    databaseWriteConflict = true;
                    databaseRecoveryRequired = true;
                    markRestorePhase('rollback-incomplete');
                    showGoalMessage('Restore could not complete and the previous goal storage could not be recovered. Stop editing goals and preserve this browser profile for recovery.');
                } else if (clearRestorePhase()) {
                    restoreMarkerWritten = false;
                } else {
                    databaseWriteConflict = true;
                }
                return;
            }

            restoreBrowserCommitted = true;
            if (clearRestorePhase()) {
                restoreMarkerWritten = false;
                databaseRecoveryRequired = false;
                databaseWriteConflict = false;
            } else {
                databaseWriteConflict = true;
            }
            // Legacy restore landed: record it before the autosave
            // below so the reconciling save carries the record.
            const restoreDrillNote = recordSuccessfulRestoreDrill(backup, options);
            if (workspace === 'demo') switchWorkspace('private');
            // savePrivateRecords dispatched pfo:workspace-updated
            // while the marker still paused autosave scheduling;
            // schedule now so a local-only legacy restore still
            // reconciles to the server on the next save.
            if (!restoreMarkerWritten) scheduleDatabaseAutoSave();
            records = validatedRecords;
            if (backup.includesGoals) {
                savedGoals = backup.goals;
                goalsStorageHealthy = true;
                renderSavedGoals();
                showGoalMessage();
            }
            render();
            const sourceSuffix = options.sourceLabel ? ` from ${options.sourceLabel}` : '';
            showToast((backup.includesGoals
                ? `Imported ${records.length} records and ${savedGoals.length} saved goals into your private workspace${sourceSuffix}.`
                : `Imported ${records.length} records${sourceSuffix}. This legacy backup did not contain goals; saved goals were preserved.`) + restoreDrillNote);
            recordDashboardImport('workspace-backup', file.name, true, 'Imported ' + records.length + ' records' + (backup.includesGoals ? ' and ' + savedGoals.length + ' saved goals.' : '.'));
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Could not import this backup.';
            if (restoreMarkerWritten && !restoreServerCommitted && !restoreBrowserCommitted && databaseWriteConflict) {
                // Refused for divergence (the server holds a newer
                // snapshot this browser has not reviewed): keep the
                // durable marker so saves stay paused across reloads
                // and tabs — the in-memory conflict flag alone would
                // be lost on reload and an autosave could then
                // overwrite the newer server snapshot.
                databaseRecoveryRequired = true;
                markRestorePhase('unknown');
                setDatabaseStatus('SQLite changed elsewhere · automatic saves paused',
                    'The restore was refused because the server workspace changed since this browser last read it. Automatic writes are paused. Restore the latest snapshot or explicitly confirm replacing it with this browser workspace.');
                showToast(message);
            } else if (restoreMarkerWritten && !restoreServerCommitted && !restoreBrowserCommitted) {
                // Refused or failed before anything committed: the
                // marker has done its job and must not block saves.
                // If it cannot be cleared, saves stay paused and
                // the status says so explicitly.
                if (!clearRestorePhase()) {
                    databaseWriteConflict = true;
                    setDatabaseStatus('Restore marker could not be cleared · automatic saves paused',
                        'The restore did not commit, but this browser could not clear its restore marker, so database saves stay paused. Restore from SQLite, re-import the backup, or explicitly confirm replacing the server workspace.');
                }
                showToast(message);
            } else if (restoreMarkerWritten && restoreServerCommitted && !restoreBrowserCommitted) {
                // Server committed, browser phase did not land:
                // keep the marker, pause saves, and say so — never
                // report this as a plain failed import.
                databaseWriteConflict = true;
                databaseRecoveryRequired = true;
                markRestorePhase('browser-failed');
                setDatabaseStatus('Server restored · browser restore incomplete · automatic saves paused',
                    'The server workspace was restored but this browser was not. Automatic writes are paused so the older browser data cannot overwrite the restored server workspace. Restore from SQLite or re-import the backup to finish.');
                showToast(message + ' WARNING: the server workspace was already restored and now differs from this browser; automatic saves are paused. Restore from SQLite or re-import the backup before saving.');
            } else if (restoreBrowserCommitted) {
                // Mirrors (and the server, when restored) already
                // hold the backup; only a later step such as
                // rendering failed. Never report that as a failed
                // import the operator might retry blindly.
                showToast('The workspace restore landed, but a later step failed: ' + message + ' Reload the dashboard to see the restored workspace.');
                recordDashboardImport('workspace-backup', file.name, true, 'Restore landed; later step failed: ' + message);
                return;
            } else {
                showToast(message);
            }
            recordDashboardImport('workspace-backup', file.name, false, message);
        } finally {
            restoreImportInProgress = false;
            $('#import-file').value = '';
        }
    });
    reader.addEventListener('error', () => {
        showToast('Could not read the selected file.');
        recordDashboardImport('workspace-backup', file.name, false, 'Could not read the selected file.');
        $('#import-file').value = '';
    });
    reader.readAsText(file);
}


$('#fire-planner-form').addEventListener('submit', (event) => { event.preventDefault(); calculateFire(); });
$('#fire-required-button').addEventListener('click', () => calculateFire(true));
$('#fire-download-report').addEventListener('click', () => downloadFireReport(lastFireReportScenarios, 'pfo-fire-scenario-report.html'));
$('#fire-download-comparison-report').addEventListener('click', () => downloadFireReport(lastComparisonReportScenarios, 'pfo-fire-comparison-report.html'));
$('#fire-reset-button').addEventListener('click', resetFire);
$('#fire-compare-toggle').addEventListener('click', () => {
    const panel = $('#fire-comparison');
    panel.hidden = !panel.hidden;
    $('#fire-compare-toggle').setAttribute('aria-expanded', String(!panel.hidden));
    if (!panel.hidden) {
        const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
        panel.scrollIntoView({ behavior, block: 'start' });
    }
});
$('#fire-copy-assumptions').addEventListener('click', copyFireAssumptionsToScenarios);
$('#fire-compare-run').addEventListener('click', compareFireScenarios);
$('#fire-comparison').addEventListener('input', () => { setCompareValidation(); $('#fire-compare-results').hidden = true; lastComparisonReportScenarios = []; });
$('#fire-planner-form').addEventListener('input', () => { fireError(); $('#fire-results').hidden = true; $('#fire-required-result').hidden = true; $('#fire-compare-results').hidden = true; lastFireReportScenarios = []; lastComparisonReportScenarios = []; });
$('#goal-tracker-form').addEventListener('submit', calculateGoal);
$('#goal-save-button').addEventListener('click', saveGoal);
$('#goal-cancel-edit-button').addEventListener('click', resetGoal);
$('#saved-goals-export-csv').addEventListener('click', exportSavedGoalsCsv);
$('#saved-goals-export-html').addEventListener('click', exportSavedGoalsHtml);
$('#saved-goals-export-planning').addEventListener('click', exportFinancialPlanningReport);
$('#saved-goals-list').addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.goalEdit) editSavedGoal(button.dataset.goalEdit);
    if (button.dataset.goalDelete) void deleteSavedGoal(button.dataset.goalDelete);
});
$('#goal-reset-button').addEventListener('click', resetGoal);
$('#goal-tracker-form').addEventListener('input', () => { $('#goal-results').hidden = true; $('#goal-validation').hidden = true; });
$('#add-record-button').addEventListener('click', () => openRecordDialog());
$('#quick-add-asset').addEventListener('click', () => openRecordDialog('asset'));
$('#quick-add-liability').addEventListener('click', () => openRecordDialog('liability'));
$('#empty-add-button').addEventListener('click', () => openRecordDialog());
$('#switch-private-button').addEventListener('click', () => {
    if (!isPrivateWorkspaceAllowed(window.location.hostname)) {
        showLocalWorkspaceRequired();
        return;
    }
    switchWorkspace('private');
    showToast('Private workspace ready. Your entries stay in this browser.');
});
$('#record-type').addEventListener('change', () => updateCategoryOptions());
$('#close-dialog-button').addEventListener('click', closeRecordDialog);
$('#cancel-dialog-button').addEventListener('click', closeRecordDialog);
$('#record-dialog').addEventListener('click', (event) => {
    if (event.target === $('#record-dialog')) closeRecordDialog();
});
$('#record-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const name = $('#record-name').value.trim();
    const category = $('#record-category').value;
    const type = $('#record-type').value;
    const value = Number($('#record-value').value);
    if (!name || !category || !Number.isFinite(value) || value < 0) {
        showToast('Enter a name, category and valid non-negative value.');
        return;
    }
    if (!isExactPaiseAmount(value)) {
        showToast('Value must be exact to paise; sub-paise amounts are refused, not rounded.');
        return;
    }
    const wasEditing = Boolean(editingId);
    if (wasEditing) {
        try {
            assertRecordFormUnchanged(editingRecordBaseline,
                findStoredCollectionRecord(localStorage, STORAGE_KEY, (item) => item?.id === editingId),
                'This financial record');
        } catch (error) {
            // Keep the dialog open with the typed values so nothing
            // the owner entered is lost; storage is untouched.
            showToast(error instanceof Error ? error.message : 'The record changed; nothing was saved.');
            return;
        }
    }
    const nextRecords = wasEditing
        ? records.map((item) => item.id === editingId ? { ...item, name, category, type, value } : item)
        : [...records, { id: crypto.randomUUID(), name, category, type, value }];
    if (savePrivateRecords(nextRecords)) {
        records = nextRecords;
        render();
        closeRecordDialog();
        showToast(wasEditing ? 'Record updated.' : 'Record saved in this browser.');
    }
});
$('#records-body').addEventListener('click', async (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    const editId = button.dataset.edit;
    const deleteId = button.dataset.delete;
    if (editId) {
        const record = records.find((item) => item.id === editId);
        if (record) openRecordDialog(record.type, record);
    }
    if (deleteId) {
        if (workspace === 'demo') {
            showToast('Sample records are read-only. Switch to your private workspace to manage your own records.');
            return;
        }
        const record = records.find((item) => item.id === deleteId);
        if (!record) return;
        const recordBaseline = captureRecordFormBaseline(record);
        const confirmed = await confirmDestructive(
            `Delete "${record.name}" from this workspace?`,
            { title: 'Delete record', confirmLabel: 'Delete record', armedLabel: 'Confirm delete — click again within 15 seconds' },
        );
        // Re-validate after the async confirmation before deleting.
        if (!confirmed || workspace !== 'private' || !records.some((item) => item.id === deleteId)) return;
        try {
            assertRecordFormUnchanged(recordBaseline,
                findStoredCollectionRecord(localStorage, STORAGE_KEY, (item) => item?.id === deleteId),
                'This financial record');
        } catch (error) {
            showToast(error instanceof Error ? error.message : 'The record changed; nothing was deleted.');
            return;
        }
        const nextRecords = records.filter((item) => item.id !== deleteId);
        if (savePrivateRecords(nextRecords)) {
            records = nextRecords;
            render();
            showToast('Record deleted.');
        }
    }
});
$('#record-search').addEventListener('input', renderRecords);
$('#records-type-filter').addEventListener('change', renderRecords);
$('#records-category-filter').addEventListener('change', renderRecords);
$('#records-sort-order').addEventListener('change', renderRecords);
$('#reset-record-view-button').addEventListener('click', () => {
    $('#record-search').value = '';
    $('#records-type-filter').value = 'all';
    $('#records-category-filter').value = 'all';
    $('#records-sort-order').value = 'default';
    $('#view-all-button').dataset.all = 'false';
    renderRecords();
    $('#record-search').focus();
});
$('#view-all-button').addEventListener('click', () => {
    $('#view-all-button').dataset.all = $('#view-all-button').dataset.all !== 'true' ? 'true' : 'false';
    renderRecords();
});
$('#database-save-button').addEventListener('click', async () => {
    if (restoreImportInProgress) {
        // Clearing the marker mid-restore would unpause saves in
        // every tab while this restore is still committing.
        showToast('A workspace restore is in progress. Wait for its outcome before saving; nothing was saved.');
        return;
    }
    // An explicit save supersedes a pending debounce or automatic retry.
    clearTimeout(databaseAutoSaveTimer);
    const restoreMarker = readRestoreMarker(localStorage);
    if (databaseWriteConflict || restoreMarker) {
        // The only path that may save browser mirrors over a
        // possibly-restored server workspace: explicit operator
        // confirmation naming the divergence, then clear the
        // marker. Automatic saves never take this path.
        const confirmed = await confirmDestructive(restoreMarker
            ? 'A confirmed restore did not finish in this browser, so the SQLite workspace may hold the restored data while this browser holds older data. Replace the SQLite workspace with this browser workspace anyway? Export a backup first if you need to preserve both versions.'
            : 'The SQLite database has a newer snapshot from another tab or process. Replace that newer database snapshot with this browser workspace? Export a backup first if you need to preserve both versions.',
        { title: 'Replace SQLite workspace', confirmLabel: 'Replace SQLite workspace', armedLabel: 'Confirm save-over — click again within 15 seconds' });
        if (!confirmed) return;
        if (restoreImportInProgress || (!restoreMarker && readRestoreMarker(localStorage))) {
            // The divergence changed while confirming (a restore
            // started or a restore marker appeared that the
            // confirmed text did not name): fail closed and make
            // the operator confirm the current state explicitly.
            showToast('The restore state changed while confirming, so the save-over was not attempted. Review the current state and confirm again if replacing the SQLite workspace is still intended.');
            return;
        }
        if (!await refreshDatabaseStatus()) {
            showToast('SQLite is unavailable, so the save-over was not attempted and the restore marker was kept. Retry when the local server is running.');
            return;
        }
        if (restoreMarker && !clearRestorePhase()) {
            showToast('This browser could not clear its restore marker, so the save-over was not attempted. Restore from SQLite or re-import the backup instead.');
            return;
        }
        databaseWriteConflict = false;
        databaseRecoveryRequired = false;
    }
    void enqueueDatabaseSave();
});
$('#database-auto-save-button').addEventListener('click', () => { void toggleDatabaseAutoSave(); });
$('#database-restore-button').addEventListener('click', restoreWorkspaceFromDatabase);
$('#database-export-backup-button').addEventListener('click', exportSavedDatabaseBackup);
$('#database-online-backup-button').addEventListener('click', createOnlineSqliteBackup);
$('#database-refresh-button').addEventListener('click', refreshDatabaseStatus);
$('#database-integrity-button').addEventListener('click', checkDatabaseIntegrity);
$('#ops-monitoring-refresh-button').addEventListener('click', () => { void refreshOpsMonitoring(); });
$('#export-button').addEventListener('click', exportData);
$('#switch-demo-button').addEventListener('click', () => switchWorkspace('demo'));
$('#historical-snapshot-form').addEventListener('submit', captureCurrentHistoricalSnapshot);
$('#export-historical-snapshots-csv').addEventListener('click', exportHistoricalSnapshotsCsv);
$('#export-historical-snapshots-html').addEventListener('click', exportHistoricalSnapshotsHtml);
$('#close-historical-snapshot-detail').addEventListener('click', closeHistoricalSnapshotDetails);
$('#export-report-button').addEventListener('click', exportFinancialReport);
$('#monthly-review-export-button').addEventListener('click', exportMonthlyFinancialReview);
$('#annual-review-export-button').addEventListener('click', exportAnnualFinancialReview);
$('#print-report-button').addEventListener('click', printFinancialReport);
$('#export-csv-button').addEventListener('click', exportCsv);
$('#export-financial-ratios-csv').addEventListener('click', exportFinancialRatiosCsv);
$('#export-financial-ratios-html').addEventListener('click', exportFinancialRatiosHtml);
$('#financial-health-month').addEventListener('change', () => renderFinancialHealth());
$('#export-financial-health-csv').addEventListener('click', exportFinancialHealthCsv);
$('#export-financial-health-html').addEventListener('click', exportFinancialHealthHtml);
$('#export-allocation-csv').addEventListener('click', exportAllocationCsv);
$('#export-allocation-html').addEventListener('click', exportAllocationHtml);
$('#export-view-csv-button').addEventListener('click', exportViewCsv);
$('#import-button').addEventListener('click', async () => {
    if (!isPrivateWorkspaceAllowed(window.location.hostname)) {
        showLocalWorkspaceRequired();
        return;
    }
    const preConfirmState = workspace + '|' + privateStorageHealthy + '|' + (records.length > 0);
    const preConfirmText = workspace === 'demo'
        ? 'Importing replaces the sample view with your private workspace. Continue?'
        : !privateStorageHealthy
            ? 'Saved data could not be read. Importing a valid backup will replace the unreadable saved data. Continue?'
            : records.length > 0
                ? 'Importing replaces all records in your private workspace. Export a backup first if you want to keep them. Continue?'
                : null;
    if (preConfirmText !== null && !await confirmDestructive(preConfirmText, {
        title: 'Import backup',
        confirmLabel: 'Choose backup file',
        armedLabel: 'Confirm backup import — click again within 15 seconds',
    })) return;
    // Re-validate after the async confirmation: if the workspace
    // state the message described changed while the dialog was
    // open, do not open the picker on a stale warning.
    if (workspace + '|' + privateStorageHealthy + '|' + (records.length > 0) !== preConfirmState) return;
    $('#import-file').click();
});
$('#import-file').addEventListener('change', (event) => importData(event.target.files?.[0]));
$('#import-csv-button').addEventListener('click', async () => {
    if (!isPrivateWorkspaceAllowed(window.location.hostname)) {
        showLocalWorkspaceRequired();
        return;
    }
    const preConfirmState = workspace + '|' + privateStorageHealthy + '|' + (records.length > 0);
    const preConfirmText = workspace === 'demo'
        ? 'Importing a CSV replaces the sample view with your private workspace. Continue?'
        : workspace === 'private' && !privateStorageHealthy
            ? 'Saved data could not be read. Importing a CSV will replace the unreadable financial records. Continue?'
            : workspace === 'private' && privateStorageHealthy && records.length > 0
                ? 'Importing a CSV replaces all financial records in your private workspace. Saved goals are preserved. Continue?'
                : null;
    if (preConfirmText !== null && !await confirmDestructive(preConfirmText, {
        title: 'Import records CSV',
        confirmLabel: 'Choose CSV file',
        armedLabel: 'Confirm CSV import — click again within 15 seconds',
    })) return;
    // Re-validate after the async confirmation (see import-button).
    if (workspace + '|' + privateStorageHealthy + '|' + (records.length > 0) !== preConfirmState) return;
    $('#import-csv-file').click();
});
$('#import-csv-file').addEventListener('change', (event) => importCsvData(event.target.files?.[0]));
// WP30-05B-1 IA regroup: the sidebar groups the same 60 hash routes
// under the seven IA destinations (information-architecture.js, the
// #684 registry). Active state, the destination group highlight and
// the breadcrumb (destination / route label) all resolve through
// that registry, so a route's IA home has one source of truth.
// Unknown hashes keep the pre-regroup behaviour exactly: no new
// fallback page, the overview item stays the active one.
function syncActiveNavigation() {
    const navItems = [...document.querySelectorAll('.nav-item')];
    const currentHash = window.location.hash || '#overview';
    const activeItem = navItems.find((item) => item.getAttribute('href') === currentHash)
        || navItems.find((item) => item.getAttribute('href') === '#overview');
    const activeRoute = activeItem?.getAttribute('href') ?? '#overview';
    const destination = destinationForRoute(activeRoute);

    navItems.forEach((item) => {
        const isActive = item === activeItem;
        item.classList.toggle('active', isActive);
        if (isActive) item.setAttribute('aria-current', 'page');
        else item.removeAttribute('aria-current');
    });
    document.querySelectorAll('[data-ia-destination]').forEach((group) => {
        group.classList.toggle(
            'nav-destination-active',
            destination !== null && group.dataset.iaDestination === destination.id,
        );
    });

    if (activeItem) {
        $('#page-breadcrumb').textContent = iaRouteLabel(activeRoute)
            ?? activeItem.textContent.trim().replace(/^[◫▤▥▦◷◎₹%↘↗∿↻△⌂]\s*/, '');
        const breadcrumbDestination = $('#page-breadcrumb-destination');
        if (breadcrumbDestination && destination) {
            breadcrumbDestination.textContent = destination.label;
        }
    }
}

document.querySelectorAll('.nav-item').forEach((item) => item.addEventListener('click', syncActiveNavigation));
window.addEventListener('hashchange', syncActiveNavigation);

// WP30-05B-2 mount: figure provenance workspace (#687 module),
// route #figure-provenance under Home beside Net worth. The shell
// adapter owns fetching and mount/unmount only; it computes no
// figure. Payload check at branch start (spec §6.3): the existing
// GET ./api/v1/family-wealth response carries the saved record
// (currency, as-of) but no additive provenance object yet, and
// serve.mjs is another lane's file, so until that server object
// lands this mount shows only what exists, labelled: both totals
// suppressed with the reason (never ₹0, never a manual-only sum
// relabelled as net worth), provenance "not recorded", warnings
// visible. If the response later carries a `provenance` object in
// the workspace payload shape it is mounted verbatim and validated
// by the workspace (a refused payload renders the refusal). The
// family record is private household data: in the sample workspace
// nothing is fetched or shown, and sample figures are labelled
// demo/untrusted, never presented as household figures.
let figureProvenanceGeneration = 0;
function setFigureProvenanceStatus(text) {
    const status = $('#figure-provenance-status');
    if (status) status.textContent = text;
}
function renderFigureProvenanceMessage(host, text) {
    host.replaceChildren();
    const message = document.createElement('p');
    message.className = 'form-note';
    message.textContent = text;
    host.append(message);
}
async function renderFigureProvenance() {
    const host = $('#figure-provenance-host');
    if (!host) return;
    const generation = ++figureProvenanceGeneration;
    if (window.location.hash !== '#figure-provenance') {
        // Unmount on navigate-away: no stale cards, no listeners or
        // timers were registered by the workspace, and any fetch
        // still in flight is generation-checked before rendering.
        host.replaceChildren();
        setFigureProvenanceStatus('Not loaded yet');
        return;
    }
    if (workspace !== 'private' || !isPrivateWorkspaceAllowed(window.location.hostname)) {
        setFigureProvenanceStatus('Private workspace only');
        renderFigureProvenanceMessage(host,
            'Sample workspace: demo data is untrusted and is not a household figure, '
            + 'so no provenance is shown for it and the private family record is neither '
            + 'fetched nor displayed here. Switch to your private workspace to see the '
            + 'provenance state of your recorded net-worth totals.');
        return;
    }
    setFigureProvenanceStatus('Loading…');
    renderFigureProvenanceMessage(host, 'Loading the saved family record…');
    let response;
    try {
        response = await fetch('./api/v1/family-wealth', { headers: { Accept: 'application/json' } });
    } catch {
        if (generation !== figureProvenanceGeneration) return;
        setFigureProvenanceStatus('Unavailable');
        renderFigureProvenanceMessage(host,
            'Cannot compute — the saved family record could not be read from the local '
            + 'server, so no provenance can be shown. This is missing data, not ₹0.');
        return;
    }
    if (generation !== figureProvenanceGeneration) return;
    if (response.status === 404) {
        setFigureProvenanceStatus('No family record yet');
        renderFigureProvenanceMessage(host,
            'Cannot compute — no family-wealth record has been saved yet, so there is '
            + 'no net-worth total and no provenance to show. Missing is not ₹0; add the '
            + 'household in Family setup first.');
        return;
    }
    if (!response.ok) {
        setFigureProvenanceStatus('Unavailable');
        renderFigureProvenanceMessage(host,
            'Cannot compute — the saved family record could not be read (HTTP '
            + response.status + '), so no provenance can be shown. This is missing '
            + 'data, not ₹0.');
        return;
    }
    let stored;
    try {
        stored = await response.json();
    } catch {
        if (generation !== figureProvenanceGeneration) return;
        setFigureProvenanceStatus('Unavailable');
        renderFigureProvenanceMessage(host,
            'Cannot compute — the saved family record response could not be read, so '
            + 'no provenance can be shown. This is missing data, not ₹0.');
        return;
    }
    if (generation !== figureProvenanceGeneration) return;
    const record = stored?.record;
    if (!record || typeof record.currency !== 'string' || typeof record.asOf !== 'string') {
        setFigureProvenanceStatus('Unavailable');
        renderFigureProvenanceMessage(host,
            'Cannot compute — the saved family record carries no currency/as-of to '
            + 'attach provenance to, so nothing is shown rather than guessed. '
            + 'Missing is not ₹0.');
        return;
    }
    if (stored.provenance && typeof stored.provenance === 'object') {
        setFigureProvenanceStatus('Provenance recorded');
        mountProvenanceWorkspace(host, {
            currency: record.currency,
            asOf: record.asOf,
            netWorthVerified: stored.provenance.netWorthVerified,
            netWorthIncludingEstimates: stored.provenance.netWorthIncludingEstimates,
        });
        return;
    }
    const suppressed = {
        value: null,
        unavailableReason:
            'the server does not supply a provenance object for this total yet, '
            + 'so the total is suppressed here rather than shown without provenance',
        provenanceStatus: 'not-recorded',
    };
    setFigureProvenanceStatus('Provenance not recorded — server object pending');
    mountProvenanceWorkspace(host, {
        currency: record.currency,
        asOf: record.asOf,
        netWorthVerified: suppressed,
        netWorthIncludingEstimates: suppressed,
    });
}
window.addEventListener('hashchange', renderFigureProvenance);
window.addEventListener('pfo:workspace-updated', renderFigureProvenance);
$('#figure-provenance-reload')?.addEventListener('click', renderFigureProvenance);
renderFigureProvenance();

// WP30-05B-3 mount: research screening workspace (#686 module),
// route #research-screening under Research. The existing
// POST /api/v1/research/screen-explainability route is the only
// computation path; the shell adapter mounts the workspace lazily
// on first entry to the route and then keeps that one mount, so
// criteria/figures the owner typed survive navigating away and
// back (nothing is persisted, nothing is prefilled, and the
// workspace registers no global listeners or timers to leak — its
// listeners live on elements inside the host). The builder starts
// empty: no default criteria set, threshold, version or universe
// is supplied by the shell or the workspace.
let researchScreeningMounted = false;
function renderResearchScreening() {
    if (window.location.hash !== '#research-screening' || researchScreeningMounted) return;
    const host = $('#research-screening-host');
    if (!host) return;
    mountResearchScreeningWorkspace(host);
    researchScreeningMounted = true;
    const status = $('#research-screening-status');
    if (status) status.textContent = 'Empty criteria builder — nothing prefilled, nothing saved';
}
window.addEventListener('hashchange', renderResearchScreening);
renderResearchScreening();

// WP30-05B-4 mount: goal earmarking workspace, route
// #goal-earmarking under Planning. The existing
// POST /api/v1/goals/earmarking/analyze route (#703) is the only
// computation path; the shell adapter mounts lazily on first entry
// and keeps that one mount so entered goals/assets survive
// navigating away and back. Nothing is prefilled and nothing is
// persisted (persisted earmarks are a later slice); conflicts
// render before any apply affordance, and v1 has none.
let goalEarmarkingMounted = false;
function renderGoalEarmarking() {
    if (window.location.hash !== '#goal-earmarking' || goalEarmarkingMounted) return;
    const host = $('#goal-earmarking-host');
    if (!host) return;
    mountGoalEarmarkingWorkspace(host);
    goalEarmarkingMounted = true;
    const status = $('#goal-earmarking-status');
    if (status) status.textContent = 'Empty earmarking form — nothing prefilled, nothing saved';
}
window.addEventListener('hashchange', renderGoalEarmarking);
renderGoalEarmarking();

// WP30-05B-5 mount: scenario lab workspace, route #scenario-lab
// under Planning. The existing POST /api/v1/scenarios/compare
// route (markers verified on main) is the only computation path;
// the shell mounts lazily on first entry and keeps that one mount
// so entered assumptions survive navigation. No base field is
// seeded by the shell: return/inflation/contribution start blank
// and are required, and nothing is persisted (saved scenarios are
// a later slice).
let scenarioLabMounted = false;
function renderScenarioLab() {
    if (window.location.hash !== '#scenario-lab' || scenarioLabMounted) return;
    const host = $('#scenario-lab-host');
    if (!host) return;
    mountScenarioLabWorkspace(host);
    scenarioLabMounted = true;
    const status = $('#scenario-lab-status');
    if (status) status.textContent = 'Empty scenario form — no return or inflation prefilled, nothing saved';
}
window.addEventListener('hashchange', renderScenarioLab);
renderScenarioLab();

// WP30-05B-6 mount: smallcase/PPF/NPS workspace, route
// #smallcase-ppf-nps under Wealth (nav + IA route are this
// slice's; backup wiring and saved-run persistence are 07C).
// Records are read from the optional-collection mirror when
// present and validated whole; absent storage is the empty
// record set, corrupt storage is reported and left untouched.
// Account cards join only to a recorded manual holding whose id
// and asset class match the record — an unmatched record is
// named as cannot-compute, never joined by guesswork.
let smallcaseMounted = false;
function renderSmallcasePpfNps() {
    if (window.location.hash !== '#smallcase-ppf-nps' || smallcaseMounted) return;
    const host = $('#smallcase-ppf-nps-host');
    if (!host) return;
    const status = $('#smallcase-ppf-nps-status');
    let records = emptySmallcasePpfNpsRecords();
    if (localStorage.getItem(SMALLCASE_PPF_NPS_STORAGE_NAMESPACE) !== null) {
        try {
            records = validateSmallcasePpfNpsRecords(
                sharedWorkspaceSnapshot().read(SMALLCASE_PPF_NPS_STORAGE_NAMESPACE));
        } catch (error) {
            host.replaceChildren();
            const message = document.createElement('p');
            message.className = 'form-note';
            message.textContent = 'Cannot compute — the saved basket/PPF/NPS records could not be validated ('
                + (error instanceof Error ? error.message : String(error))
                + '), so nothing is shown rather than guessed. The stored records were left untouched.';
            host.append(message);
            if (status) status.textContent = 'Saved records invalid — left untouched';
            smallcaseMounted = true;
            return;
        }
    }
    const holdings = readFamilyRegistryCollections().familyManualHoldings;
    // N6: create-basket / manual PPF/NPS entry persists through
    // the same optional collection (validated whole, guarded
    // write) as saved what-if runs, so baskets, account records,
    // and contributions join backup/restore with no new collection
    // and no serve route. Errors propagate to the form output.
    // After a basket/account/contribution save the workspace is
    // remounted from the persisted records, so the new record is
    // visible at once (and the entry forms reset blank/unchosen)
    // instead of only appearing after a reload.
    const persistSmallcaseRecords = (next, message, remount = false) => {
        const validated = validateSmallcasePpfNpsRecords(next);
        writeCollectionGuarded(localStorage, SMALLCASE_PPF_NPS_STORAGE_NAMESPACE,
            JSON.stringify(validated), 'Smallcase PPF/NPS records');
        records = validated;
        if (remount) mountSmallcaseWorkspace(message);
        else if (status) status.textContent = message;
    };
    const mountSmallcaseWorkspace = (message) => {
        const accountCards = [];
        const unmatched = [];
        for (const record of records.accountRecords) {
            const holding = holdings.find((item) => item.id === record.linkedHoldingId
                && item.assetClass === record.schemeLabel);
            if (holding) {
                accountCards.push({
                    record,
                    holding: {
                        id: holding.id,
                        assetClass: holding.assetClass,
                        valueMinorUnits: holding.valueMinorUnits,
                        valuationBasis: holding.valuationBasis,
                        valuationSource: holding.valuationSource,
                    },
                    today: new Date().toISOString().slice(0, 10),
                });
            } else {
                unmatched.push(record);
            }
        }
        mountSmallcasePpfNpsWorkspace(host, {
            baskets: records.baskets,
            accountCards,
            accountRecords: records.accountRecords,
            recordedHoldings: holdings,
            savedWhatIfRuns: records.savedWhatIfRuns,
            onSaveBasket: (basket) => persistSmallcaseRecords(
                { ...records, baskets: [...records.baskets, basket] },
                'Basket saved — grouping only, adds nothing to wealth totals', true),
            onSaveAccountRecord: (record) => {
                const existing = records.accountRecords.find(
                    (item) => item.linkedHoldingId === record.linkedHoldingId);
                if (existing) {
                    throw new Error('Holding ' + record.linkedHoldingId
                        + ' is already recorded as ' + existing.schemeLabel.toUpperCase()
                        + ' account record ' + existing.id
                        + '; a duplicate account record for the same linked holding is refused'
                        + ' so its balance is never shown twice.');
                }
                persistSmallcaseRecords(
                    { ...records, accountRecords: [...records.accountRecords, record] },
                    'PPF/NPS account record saved — manual only, no statutory rules', true);
            },
            onSaveContribution: (recordId, contribution) => {
                if (!records.accountRecords.some((record) => record.id === recordId)) {
                    throw new Error('Account record ' + recordId + ' is not recorded.');
                }
                persistSmallcaseRecords({
                    ...records,
                    accountRecords: records.accountRecords.map((record) => record.id === recordId
                        ? { ...record, contributions: [...record.contributions, contribution] }
                        : record),
                }, 'Contribution recorded — recorded balance unchanged', true);
            },
            // 07C: a completed what-if run is saved into the optional
            // collection (validated whole, guarded write) so it joins
            // backup/restore; the assumption set + owner-assumption
            // label travel with the saved run. No remount here: the
            // result stays on screen beside its assumptions.
            onSaveRun: (run) => {
                try {
                    persistSmallcaseRecords(
                        { ...records, savedWhatIfRuns: [...records.savedWhatIfRuns, run] },
                        'What-if run saved with its owner assumptions');
                } catch (error) {
                    if (status) {
                        status.textContent = 'What-if run could not be saved: '
                            + (error instanceof Error ? error.message : String(error));
                    }
                }
            },
        });
        for (const record of unmatched) {
            const note = document.createElement('p');
            note.className = 'form-note';
            note.textContent = 'Cannot compute — ' + record.schemeLabel.toUpperCase()
                + ' account record ' + record.id + ' links to holding ' + record.linkedHoldingId
                + ', which is not recorded as a ' + record.schemeLabel
                + ' manual holding, so no balance is shown for it. Missing is not ₹0.';
            host.append(note);
        }
        if (status) {
            status.textContent = message ?? (records.baskets.length + ' basket(s), '
                + records.accountRecords.length
                + ' PPF/NPS record(s) — manual only, no statutory rules');
        }
    };
    mountSmallcaseWorkspace();
    smallcaseMounted = true;
}
window.addEventListener('hashchange', renderSmallcasePpfNps);
window.addEventListener('pfo:workspace-updated', () => {
    smallcaseMounted = false;
    renderSmallcasePpfNps();
});
renderSmallcasePpfNps();

// WP30-12C shell wiring: coverage-gap workspace, route
// #coverage-gap under Protection & reports. coverageGapInputs
// plumbing: saved owner inputs are read from the optional-
// collection mirror (blank stays missing, explicit zero stays
// zero), recorded insurance policies come from the obligations
// register, and earmark options are recorded manual holdings
// echoed with basis/as-of. Selecting an asset is analyzer input
// only: it mutates nothing and creates no goal earmark. Saved
// inputs persist through onSaveInputs (guarded write) and join
// backup/restore as the optional coverageGapInputs collection.
let coverageGapMounted = false;
function renderCoverageGap() {
    if (window.location.hash !== '#coverage-gap' || coverageGapMounted) return;
    const host = $('#coverage-gap-host');
    if (!host) return;
    const status = $('#coverage-gap-status');
    let inputs;
    try {
        inputs = readCoverageGapInputs(localStorage);
    } catch (error) {
        host.replaceChildren();
        const message = document.createElement('p');
        message.className = 'form-note';
        message.textContent = 'Cannot compute — the saved coverage-gap inputs could not be validated ('
            + (error instanceof Error ? error.message : String(error))
            + '), so nothing is shown rather than guessed. The stored inputs were left untouched.';
        host.append(message);
        if (status) status.textContent = 'Saved inputs invalid — left untouched';
        coverageGapMounted = true;
        return;
    }
    const insurancePolicies = readRegisterCollection(
        localStorage, INSURANCE_POLICIES_STORAGE_NAMESPACE, validateInsurancePolicies) ?? [];
    const assetOptions = readFamilyRegistryCollections().familyManualHoldings.map((holding) => ({
        id: holding.id,
        label: holding.description,
        valuePaise: holding.valueMinorUnits,
        basis: holding.valuationBasis,
        asOf: holding.asOf,
    }));
    mountCoverageGapWorkspace(host, {
        inputs,
        insurancePolicies,
        assetOptions,
        onSaveInputs: (next) => {
            try {
                writeCollectionGuarded(localStorage, COVERAGE_GAP_INPUTS_STORAGE_NAMESPACE,
                    JSON.stringify(validateCoverageGapInputs(next)), 'Coverage-gap inputs');
                if (status) status.textContent = 'Coverage-gap inputs saved as entered';
            } catch (error) {
                if (status) {
                    status.textContent = 'Coverage-gap inputs could not be saved: '
                        + (error instanceof Error ? error.message : String(error));
                }
            }
        },
    });
    coverageGapMounted = true;
    if (status) {
        status.textContent = insurancePolicies.length
            + ' recorded policy(ies) — arithmetic only, no adequacy verdict';
    }
}
window.addEventListener('hashchange', renderCoverageGap);
window.addEventListener('pfo:workspace-updated', () => {
    coverageGapMounted = false;
    renderCoverageGap();
});
renderCoverageGap();

// WP30-15C mount: context-pack consent surface, route
// #context-pack under Family & settings, EXPORT OFF (§9.4
// 1A/2A). The shell supplies no enablement record and renders no
// enable control: the default-off recorded owner-action flag
// stays off, the separate enable action comes only after this
// mount + gate re-run, and enablement is never carried by a
// backup. Bridge records (hash-only share log + inbox, §9.4 2A)
// join backup/restore as the optional contextPackBridgeRecords
// collection. inputsProvider wires exactly one recorded
// aggregate so far — the net-worth band from private-workspace
// records, origin manual (never upgraded); other template fields
// are withheld by the redaction report until their aggregates
// are wired. Demo/sample data is never supplied, and an empty
// private record set is cannot-compute, not a zero pack.
let contextPackMounted = false;
function renderContextPack() {
    if (window.location.hash !== '#context-pack' || contextPackMounted) return;
    const host = $('#context-pack-host');
    if (!host) return;
    const status = $('#context-pack-status');
    try {
        mountContextPackWorkspace(host, {
            storage: localStorage,
            inputsProvider: () => {
                if (workspace !== 'private'
                    || !isPrivateWorkspaceAllowed(window.location.hostname)
                    || records.length === 0) return null;
                const totals = calculateFinancialTotals(records);
                return {
                    fields: {
                        netWorthBand: {
                            value: Math.round(totals.netWorth * 100),
                            origin: 'manual',
                        },
                    },
                    sensitiveTerms: records
                        .map((record) => record.name)
                        .filter((name) => typeof name === 'string' && name.trim() !== ''),
                };
            },
        });
    } catch (error) {
        host.replaceChildren();
        const message = document.createElement('p');
        message.className = 'form-note';
        message.textContent = 'Cannot compute — the saved context-pack records could not be validated ('
            + (error instanceof Error ? error.message : String(error))
            + '), so the consent surface is not shown rather than resetting the share log. '
            + 'The stored records were left untouched and export remains off.';
        host.append(message);
        if (status) status.textContent = 'Saved records invalid — left untouched, export off';
        contextPackMounted = true;
        return;
    }
    contextPackMounted = true;
    if (status) status.textContent = 'Export OFF — separate recorded owner enable action required';
}
window.addEventListener('hashchange', renderContextPack);
window.addEventListener('pfo:workspace-updated', () => {
    contextPackMounted = false;
    renderContextPack();
});
renderContextPack();







// Mobile navigation disclosure (A01-C10-01): at <=680px the toggle
// shows/hides the existing primary anchor list. Selecting a
// destination (including dynamically injected items, via delegation)
// closes it and returns focus to the toggle, because the selected
// link itself becomes hidden. Escape does the same, but only when
// focus is on the toggle or inside the disclosed list: a document-
// wide Escape handler would steal focus from unrelated controls
// (and from an open modal dialog, which owns Escape) merely
// because the disclosure happens to be open. Above 680px the
// toggle is hidden and the nav is always visible, so any open
// state is reset when the viewport crosses the breakpoint, and
// focus is moved off whichever control the crossing hides instead
// of being dropped to <body>.
const mobileNavToggle = document.querySelector('#mobile-nav-toggle');
const primaryNavigation = document.querySelector('#primary-navigation');
const mobileNavQuery = window.matchMedia('(max-width: 680px)');
function setMobileNavigationOpen(open) {
    document.querySelector('.sidebar')?.classList.toggle('mobile-nav-open', open);
    mobileNavToggle?.setAttribute('aria-expanded', String(open));
}
mobileNavToggle?.addEventListener('click', () => {
    setMobileNavigationOpen(mobileNavToggle.getAttribute('aria-expanded') !== 'true');
});
primaryNavigation?.addEventListener('click', (event) => {
    if (!mobileNavQuery.matches
        || mobileNavToggle?.getAttribute('aria-expanded') !== 'true'
        || !event.target.closest?.('a')) return;
    setMobileNavigationOpen(false);
    // The anchor's default fragment navigation runs after this
    // handler and resets focus to <body> (the destination section
    // is not focusable), so focusing the toggle synchronously here
    // is undone by the navigation itself (CI journey step 1M timed
    // out waiting for toggle focus). Defer until after navigation;
    // preventScroll keeps the destination section in view instead
    // of scrolling back to the toggle. Skip the rescue if the
    // disclosure was reopened, the viewport crossed to desktop
    // (toggle hidden; the crossing handler rescues focus), or the
    // user has already moved focus somewhere deliberate.
    requestAnimationFrame(() => {
        const active = document.activeElement;
        if (!mobileNavQuery.matches
            || mobileNavToggle?.getAttribute('aria-expanded') === 'true'
            || (active !== document.body
                && !primaryNavigation?.contains(active))) return;
        mobileNavToggle?.focus({ preventScroll: true });
    });
});
document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented || !mobileNavQuery.matches
        || mobileNavToggle?.getAttribute('aria-expanded') !== 'true') return;
    if (document.querySelector('dialog[open]')) return;
    const active = document.activeElement;
    if (active !== mobileNavToggle && !primaryNavigation?.contains(active)) return;
    setMobileNavigationOpen(false);
    mobileNavToggle?.focus();
});
// The browser may drop focus to <body> when the crossing hides the
// focused control, before the matchMedia change event fires, so the
// rescue below keys on the last control focused inside the
// disclosure, not only on document.activeElement at event time.
let lastMobileNavFocus = null;
document.addEventListener('focusin', (event) => {
    lastMobileNavFocus = (event.target === mobileNavToggle
        || primaryNavigation?.contains(event.target)) ? event.target : null;
});
// Clicking a non-focusable area outside the disclosure drops focus
// to <body> without a focusin, which would leave a stale rescue
// target for a later crossing to steal focus to. A pointerdown
// outside the disclosure means the user has moved on, so forget
// the recorded control. (focusout cannot distinguish that click
// from the browser dropping focus when a crossing hides the
// focused control, so it must not clear the record.)
document.addEventListener('pointerdown', (event) => {
    if (event.target !== mobileNavToggle
        && !primaryNavigation?.contains(event.target)) {
        lastMobileNavFocus = null;
    }
});
mobileNavQuery.addEventListener('change', (event) => {
    const focusDropped = document.activeElement === document.body;
    const active = focusDropped
        ? lastMobileNavFocus : document.activeElement;
    setMobileNavigationOpen(false);
    if (!event.matches) {
        // Crossing to desktop hides the toggle; keep focus in the
        // now always-visible nav, on the current destination.
        if (active === mobileNavToggle) {
            (primaryNavigation?.querySelector('[aria-current="page"]')
                ?? primaryNavigation?.querySelector('a'))?.focus();
        }
    } else if (primaryNavigation?.contains(active)) {
        // Crossing to mobile hides the (closed) nav list; a link
        // inside it must not keep focus while display:none.
        mobileNavToggle?.focus();
    }
    // Consume a dropped-focus record that did not move focus, so a
    // later crossing cannot rescue to a control the user left long
    // ago. When the rescue did move focus, its focusin has already
    // recorded the new control (toggle or current destination),
    // which the next crossing may still need; when focus never
    // dropped, the record still describes the focused control.
    if (focusDropped && lastMobileNavFocus === active) {
        lastMobileNavFocus = null;
    }
});
window.addEventListener('pfo:cashflow-updated', () => { renderFinancialHealth(); scheduleDatabaseAutoSave(); });
// Server-backed workspaces (ledger import sessions, reconciliation
// runs and correction proposals) advance the SQLite workspace
// version outside saveWorkspaceToDatabase. They announce the new
// version so the next workspace save does not fail its
// optimistic-concurrency check against a stale timestamp.
window.addEventListener('pfo:database-updated', (event) => {
    if (typeof event.detail?.updatedAt === 'string') {
        databaseLastKnownUpdatedAt = event.detail.updatedAt;
    }
});
// Another tab starting or finishing a restore changes the shared
// mirrors under this tab: cancel any pending autosave and bump the
// restore generation so a save assembled across the restore is
// refused instead of overwriting the restored workspace.
window.addEventListener('storage', (event) => {
    if (event.key === RESTORE_DRILL_RECORD_STORAGE_NAMESPACE) renderRestoreDrillRecord();
    if (event.key === RESTORE_IN_PROGRESS_STORAGE_KEY) {
        restoreGeneration += 1;
        clearTimeout(databaseAutoSaveTimer);
    }
});
window.addEventListener('pfo:workspace-updated', (event) => {
    // Wave P2: scope this listener like every other workspace
    // (ruling 4A). It previously reloaded goals and re-rendered
    // all four drawdown workspaces on EVERY announcement, scoped
    // or not — an unrelated goals/Lab/template save paid four
    // drawdown renders. Unscoped/malformed announcements still
    // refresh everything (shouldRefreshForEvent fail-safe), and
    // autosave scheduling below stays unconditional.
    // The planning workspace edits linked allocations directly in
    // storage; reload saved goals when they changed underneath us so a
    // later tracker edit cannot overwrite them from a stale copy.
    if (shouldRefreshForEvent(event, [GOALS_STORAGE_KEY])
        && workspace === 'private' && isPrivateWorkspaceAllowed(window.location.hostname)) {
        try { noteCollectionBaseline(localStorage, GOALS_STORAGE_KEY); } catch { /* read below fails closed */ }
        const result = readSavedGoals(localStorage);
        if (result.ok && JSON.stringify(result.records) !== JSON.stringify(savedGoals)) {
            savedGoals = result.records;
            goalsStorageHealthy = true;
            renderSavedGoals();
        } else if (!result.ok) {
            goalsStorageHealthy = false;
        }
    }
    if (shouldRefreshForEvent(event, [
        ...Object.values(INVESTMENT_STORAGE_KEYS),
        ...Object.values(INVESTMENT_CASH_STORAGE_KEYS),
        INVESTMENT_DRAWDOWN_SNAPSHOT_STORAGE_KEY,
        INVESTMENT_DRAWDOWN_CALENDAR_STORAGE_KEY,
        INVESTMENT_CORPORATE_ACTIONS_STORAGE_KEY,
    ])) {
        drawdownCalendarWorkspace?.render();
        drawdownSnapshotWorkspace?.render();
        if (workspace === 'private') {
            drawdownReportWorkspace?.invalidate();
            periodComparisonWorkspace?.render();
            periodComparisonWorkspace?.invalidate();
        } else {
            drawdownReportWorkspace?.render();
            periodComparisonWorkspace?.render();
        }
    }
    scheduleDatabaseAutoSave();
});
syncActiveNavigation();
renderRestoreDrillRecord();

refreshDatabaseStatus();
resetGoal();
renderSavedGoals();
showHostedPrivacyWarning();
if (!isPrivateWorkspaceAllowed(window.location.hostname)) {
    $('#fire-planner-hosted-notice').hidden = false;
    $('#fire-planner-form').querySelectorAll('input, select, button').forEach((control) => { control.disabled = true; });
    $('#fire-comparison').querySelectorAll('input, select, button').forEach((control) => { control.disabled = true; });
    $('#fire-results').querySelectorAll('button').forEach((control) => { control.disabled = true; });
    $('#goal-tracker-form').querySelectorAll('input, button').forEach((control) => { control.disabled = true; });
}
const reviewNow = new Date();
$('#historical-snapshot-date').value = reviewNow.getFullYear() + '-' + String(reviewNow.getMonth() + 1).padStart(2, '0') + '-' + String(reviewNow.getDate()).padStart(2, '0');
$('#monthly-review-month').value = reviewNow.getFullYear() + '-' + String(reviewNow.getMonth() + 1).padStart(2, '0');
$('#annual-review-year').value = String(reviewNow.getFullYear());
initializeCashFlowTracker();
initializeTaxEstimator();
initializeLoanAmortizationCalculator();
initializeInvestmentPerformanceCalculator();
// Consolidated performance is loaded dynamically, not statically:
// it imports the generated analytics-runtime/ConsolidatedPerformance.js,
// and a missing generated module (server started before
// prepare-calculators) must degrade this one panel to an explicit
// unavailable note instead of failing the whole app.js module graph.
import('./consolidated-performance.js')
    .then(({ initializeConsolidatedPerformance }) => initializeConsolidatedPerformance())
    .catch(() => {
        const error = $('#consolidated-performance-error');
        if (error) {
            error.hidden = false;
            error.textContent = 'Consolidated performance is unavailable: its generated runtime module could not be loaded. Run node scripts/dashboard/prepare-calculators.mjs and reload.';
        }
    });
initializeInvestmentWorkspace();
initializeGrowthProjectionCalculator();
initializeCagrCalculator();
initializeReturnRiskCalculator();
drawdownSnapshotWorkspace = initializeInvestmentDrawdownSnapshotWorkspace({
    readLedger: readInvestmentLedgerCollections,
    readCash: readInvestmentCashCollections,
    readSnapshots: readInvestmentDrawdownSnapshots,
    persistSnapshots: persistInvestmentDrawdownSnapshots,
    isPrivateWorkspace: () => workspace === 'private' && isPrivateWorkspaceAllowed(window.location.hostname),
    isLedgerHealthy: () => investmentStorageHealthy && investmentCashStorageHealthy,
    isSnapshotStorageHealthy: () => investmentDrawdownSnapshotStorageHealthy,
    notify: showToast
});
drawdownCalendarWorkspace = initializeInvestmentDrawdownCalendarWorkspace({
    readCalendars: readInvestmentDrawdownCalendars,
    persistCalendars: persistInvestmentDrawdownCalendars,
    readAccounts: readInvestmentLedgerCollections,
    isPrivateWorkspace: () => workspace === 'private' && isPrivateWorkspaceAllowed(window.location.hostname),
    isLedgerHealthy: () => investmentStorageHealthy,
    isCalendarStorageHealthy: () => investmentDrawdownCalendarStorageHealthy,
    notify: showToast
});
drawdownReportWorkspace = initializeInvestmentDrawdownReportWorkspace({
    readLedger: readInvestmentLedgerCollections,
    readCash: readInvestmentCashCollections,
    readSnapshots: readInvestmentDrawdownSnapshots,
    readCalendars: readInvestmentDrawdownCalendars,
    isPrivateWorkspace: () => workspace === 'private' && isPrivateWorkspaceAllowed(window.location.hostname),
    isLedgerHealthy: () => investmentStorageHealthy && investmentCashStorageHealthy,
    isSnapshotStorageHealthy: () => investmentDrawdownSnapshotStorageHealthy,
    isCalendarStorageHealthy: () => investmentDrawdownCalendarStorageHealthy
});
periodComparisonWorkspace = initializeInvestmentPeriodComparisonWorkspace({
    readLedger: readInvestmentLedgerCollections,
    readCash: readInvestmentCashCollections,
    readSnapshots: readInvestmentDrawdownSnapshots,
    readCalendars: readInvestmentDrawdownCalendars,
    isPrivateWorkspace: () => workspace === 'private' && isPrivateWorkspaceAllowed(window.location.hostname),
    isLedgerHealthy: () => investmentStorageHealthy && investmentCashStorageHealthy,
    isSnapshotStorageHealthy: () => investmentDrawdownSnapshotStorageHealthy,
    isCalendarStorageHealthy: () => investmentDrawdownCalendarStorageHealthy
});

// Restore the last workspace choice; private only where allowed.
switchWorkspace(
    isPrivateWorkspaceAllowed(window.location.hostname)
        && (() => { try { return localStorage.getItem(WORKSPACE_CHOICE_NAMESPACE); } catch { return null; } })() === 'private'
        ? 'private' : 'demo');
