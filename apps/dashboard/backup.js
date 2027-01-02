import { isValidSavedGoal } from './goals-storage.js';
import { isExactPaiseAmount } from './exact-paise.js';
import { summarizeCashFlow, validateCashFlowEntries, validateCashFlowBudgets } from './cashflow-ledger.js';
import { calculateFinancialTotals } from './financial-totals.js';
import { validateHistoricalSnapshots } from './historical-snapshots.js';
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
import { validateFamilyRegistryCollections } from './family-registry.js';
import { validateLedgerImportTemplates } from './ledger-import-templates.js';
import { validateLedgerPendingReviewQueue } from './ledger-pending-review.js';
import { validateInvestmentCorporateActions } from './investment-corporate-actions.js';
import { validateLedgerReconciliationHistory } from './ledger-reconciliation-history.js';
import { validateAccountLinkCollection } from './account-linking.js';
import { validateLedgerWorkspaceCollections } from './ledger-workspace-collections.js';
import { parseAccountConnectionCollection, parseAccountSyncHistory } from './account-connections.js';
import { isValidImportEvent, MAX_IMPORT_HISTORY_ENTRIES } from './import-history.js';
import { validateEstateNominations, validateFamilyObligations, validateInsurancePolicies } from './obligations-register.js';
import { validateIlliquidAssetCollection } from './illiquid-assets.js';
import { parseConsolidatedFamilyWealthRecords } from './family-shared-ownership.js';
import { parseAiResearchRecords } from './ai-research-records.js';
import { parseAiProviderSelection, parseAiProviderSelectionForRestore } from './ai-provider-selection.js';
import { labRecordCount, parseLabRecords, parseLabRecordsForRestore } from './market-intelligence-lab.js';
import { parseFireSimulationRecords } from './fire-simulation-records.js';
import { parseRestoreDrillRecord } from './restore-drill-record.js';
import { validateSmallcasePpfNpsRecords } from './smallcase-ppf-nps.js';
import { validateContextPackBridgeRecordsForBackup } from './context-pack-bridge-records.js';
import { validateCoverageGapInputs } from './coverage-gap.js';

/**
 * Collections a workspace backup deliberately does not carry, with the
 * reason. Export writes this list into the payload metadata and names
 * it to the operator, so "full workspace backup" never silently omits
 * state. Account connections, sync history and dashboard import
 * history joined the payload as optional v16 collections in Mission 9
 * sequence 8; connection records carry only opaque credential-store
 * handles, never credential material.
 *
 * The five server side stores below (AUDIT-01 A01-C06-03) are not
 * carried by this portable export: they live in JSON files beside
 * the workspace database (paper portfolios beside the backtesting
 * artifacts). They are covered by the verified side-store bundle
 * the server creates beside every online SQLite backup and before
 * every workspace restore; restoring them is an explicit offline
 * operation (scripts/ops/side-store-backup.mjs), because in-memory
 * store caches would overwrite files restored under a running
 * server. A portable-export restore neither restores nor rolls
 * them back.
 */
export const BACKUP_EXCLUDED_COLLECTIONS = [
    { collection: 'sqliteAutoSavePreference', reason: 'browser-local preference, not workspace data' },
    { collection: 'restoreInProgressMarker', reason: 'browser-local restore divergence guard, not workspace data; a backup never carries or clears it' },
    { collection: 'operatorAuthConfiguration', reason: 'server configuration and credentials are never written into a backup file' },
    { collection: 'serverAuditLog', reason: 'append-only server audit trail stays on the server' },
    { collection: 'backtestingDatasetsAndRuns', reason: 'covered by the separate managed backtesting backup bundle' },
    { collection: 'onlineSqliteBackupFiles', reason: 'backup files themselves are not nested inside a workspace backup' },
    { collection: 'workforceRuntimeStore', reason: 'server side store workforce-runtime.json is not carried by any backup in portable JSON format and is not rolled back by a workspace restore. Restore the separate verified side-store bundle while the server is stopped' },
    { collection: 'paperPortfoliosStore', reason: 'server side store paper-portfolios.json is not carried by any backup in portable JSON format and is not rolled back by a workspace restore. Restore the separate verified side-store bundle while the server is stopped' },
    { collection: 'investmentCommitteeStore', reason: 'server side store investment-committee.json is not carried by any backup in portable JSON format and is not rolled back by a workspace restore. Restore the separate verified side-store bundle while the server is stopped' },
    { collection: 'durableAutomationStore', reason: 'server side store durable-automation.json is not carried by any backup in portable JSON format and is not rolled back by a workspace restore. Restore the separate verified side-store bundle while the server is stopped' },
    { collection: 'researchWatchlistStore', reason: 'server side store research-watchlist.json is not carried by any backup in portable JSON format and is not rolled back by a workspace restore. Restore the separate verified side-store bundle while the server is stopped' }
];

/** Every top-level key a backup payload may carry, by schema version. */
const BACKUP_BASE_KEYS = ['schemaVersion', 'currency', 'exportedAt', 'records', 'excludedCollections'];
const BACKUP_VERSION_KEYS = {
    2: ['goals'],
    3: ['cashFlowEntries', 'budgets'],
    4: ['historicalSnapshots'],
    5: ['investmentAccounts', 'investmentInstruments', 'investmentTransactions', 'investmentValuations'],
    6: ['investmentCashAccounts', 'investmentCashMovements', 'investmentCashTransfers', 'investmentCashStatements'],
    7: ['investmentAllocationPolicies', 'allocationPoliciesMigratedFromV6'],
    8: ['investmentConcentrationPolicies', 'concentrationPoliciesMigratedFromV7'],
    9: ['investmentExposureClassifications', 'exposureClassificationsMigratedFromV8'],
    10: ['investmentExposurePolicies', 'exposurePoliciesMigratedFromV9'],
    11: ['investmentDrawdownSnapshots'],
    12: ['investmentDrawdownCalendars'],
    13: ['investmentStatementEvidence'],
    14: ['familyMembers', 'familyInstitutions', 'familyAccounts', 'familyManualHoldings', 'familyLiabilities'],
    15: ['ledgerImportTemplates', 'ledgerPendingReviewQueue', 'ledgerReconciliationHistory'],
    // investmentLedgerImportSessions, ledgerReconciliationRuns and the
    // sequence-8 collections are optional in v16: backups written
    // before they existed omit them and remain valid, and restore
    // preserves the existing values instead of wiping them.
    16: ['investmentCorporateActions', 'accountLinks', 'ledgerCorrectionProposals', 'ledgerReconciliationFindings',
        'investmentLedgerImportOutcomes', 'investmentLedgerImportSessions', 'ledgerReconciliationRuns',
        'accountConnections', 'accountSyncHistory', 'dashboardImportHistory', 'ledgerFindingEvidence',
        'insurancePolicies', 'estateNominations', 'familyObligations', 'illiquidAssets',
        'instrumentClassifications', 'consolidatedFamilyWealthRecords', 'aiResearchRecords', 'aiProviderSelection',
        'marketIntelligenceRecords', 'fireSimulationRecords', 'restoreDrillRecord', 'smallcasePpfNpsRecords',
        'coverageGapInputs', 'contextPackBridgeRecords']
};

function knownBackupKeys(schemaVersion) {
    const keys = new Set(BACKUP_BASE_KEYS);
    for (let version = 2; version <= schemaVersion; version += 1) {
        for (const key of BACKUP_VERSION_KEYS[version] ?? []) keys.add(key);
    }
    return keys;
}

function validateExcludedCollectionsMetadata(value) {
    if (value === undefined) return undefined;
    if (!Array.isArray(value) || value.some((entry) => !entry || typeof entry !== 'object' || Array.isArray(entry)
        || typeof entry.collection !== 'string' || entry.collection.trim() === ''
        || typeof entry.reason !== 'string' || entry.reason.trim() === ''
        || Object.keys(entry).some((key) => !['collection', 'reason'].includes(key)))) {
        throw new Error('The backup excludedCollections metadata is invalid. No records were imported.');
    }
    return value.map((entry) => ({ collection: entry.collection, reason: entry.reason }));
}

function validateOptionalConnectionCollection(value, label, parse, allowedKeys) {
    if (value === undefined) return undefined;
    if (!value || typeof value !== 'object' || Array.isArray(value)
        || Object.keys(value).some((key) => !allowedKeys.includes(key))) {
        throw new Error(`The backup ${label} collection is invalid. No records were imported.`);
    }
    try {
        return parse(JSON.stringify(value));
    } catch (error) {
        throw new Error(`The backup ${label} collection is invalid: ${error instanceof Error ? error.message : String(error)} No records were imported.`, { cause: error });
    }
}

function validateOptionalImportHistory(value) {
    if (value === undefined) return undefined;
    if (!Array.isArray(value) || value.length > MAX_IMPORT_HISTORY_ENTRIES
        || value.some((entry) => !isValidImportEvent(entry))) {
        throw new Error('The backup dashboard import history is invalid. No records were imported.');
    }
    const ids = new Set();
    for (const entry of value) {
        if (ids.has(entry.id)) throw new Error('The backup dashboard import history contains a duplicate entry id. No records were imported.');
        ids.add(entry.id);
    }
    return value;
}

/**
 * Optional v16 collection (Mission 10 F persistence): shared-ownership,
 * inter-family and illiquid-uncertainty records. Absent in older backups
 * (restore preserves existing records); present is validated with the
 * strict mirror of the models parser, so unknown fields/versions and
 * invalid shares are refused rather than restored.
 */
function validateOptionalConsolidatedFamilyWealth(value) {
    if (value === undefined) return undefined;
    try {
        return parseConsolidatedFamilyWealthRecords(value);
    } catch (error) {
        throw new Error(`The backup consolidated family wealth records are invalid: ${error instanceof Error ? error.message : String(error)} No records were imported.`, { cause: error });
    }
}

function validateOptionalAiProviderSelection(value, forRestore = true) {
    // Present-but-null/empty must not silently default to Muse and
    // overwrite the existing selection on restore.
    if (!value || typeof value !== 'object' || Array.isArray(value) || value.selectedProvider === undefined) {
        throw new Error('The backup AI provider selection is invalid: a present selection must name selectedProvider. No records were imported.');
    }
    try {
        // A backup file is not owner approval: restore/import forces
        // paid activation off. Ordinary owner save/get preserves it.
        return forRestore ? parseAiProviderSelectionForRestore(value) : parseAiProviderSelection(value);
    } catch (error) {
        throw new Error(`The backup AI provider selection is invalid: ${error instanceof Error ? error.message : String(error)} No records were imported.`, { cause: error });
    }
}

function validateOptionalMarketIntelligenceRecords(value, forRestore = true) {
    // Present-but-null/empty must not silently wipe existing Lab
    // records on restore; absent preserves them.
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('The backup Market Intelligence Lab records are invalid: a present collection must be an object. No records were imported.');
    }
    try {
        return forRestore ? parseLabRecordsForRestore(value) : parseLabRecords(value);
    } catch (error) {
        throw new Error(`The backup Market Intelligence Lab records are invalid: ${error instanceof Error ? error.message : String(error)} No records were imported.`, { cause: error });
    }
}

function validateOptionalAiResearchRecords(value) {
    try {
        return parseAiResearchRecords(value);
    } catch (error) {
        throw new Error(`The backup AI research records are invalid: ${error instanceof Error ? error.message : String(error)} No records were imported.`, { cause: error });
    }
}

function validateOptionalFireSimulationRecords(value) {
    // Present-but-null/empty must not silently wipe saved FIRE runs
    // on restore; absent preserves them. Present runs are
    // strict-validated, including re-running the canonical
    // simulator against the persisted assumptions.
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('The backup FIRE simulation records are invalid: a present collection must be an object. No records were imported.');
    }
    try {
        return parseFireSimulationRecords(value);
    } catch (error) {
        throw new Error(`The backup FIRE simulation records are invalid: ${error instanceof Error ? error.message : String(error)} No records were imported.`, { cause: error });
    }
}

function validateOptionalRestoreDrillRecord(value) {
    // Present-but-null/partial must not silently erase the proof of
    // the last landed restore; absent preserves it. Present is
    // strict-validated (exact fields, success outcome only).
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('The backup restore drill record is invalid: a present record must be an object. No records were imported.');
    }
    try {
        return parseRestoreDrillRecord(value);
    } catch (error) {
        throw new Error(`The backup restore drill record is invalid: ${error instanceof Error ? error.message : String(error)} No records were imported.`, { cause: error });
    }
}

function validateOptionalSmallcasePpfNpsRecords(value) {
    // Present-but-null/empty must not silently wipe baskets, account
    // records, or saved what-if runs on restore; absent preserves
    // them. Present is strict-validated, including recomputing every
    // saved what-if result from its verbatim owner assumptions.
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('The backup smallcase/PPF/NPS records are invalid: a present collection must be an object. No records were imported.');
    }
    try {
        return validateSmallcasePpfNpsRecords(value);
    } catch (error) {
        throw new Error(`The backup smallcase/PPF/NPS records are invalid: ${error instanceof Error ? error.message : String(error)} No records were imported.`, { cause: error });
    }
}

function validateOptionalContextPackBridgeRecords(value) {
    // Present-but-null/empty must not silently wipe the share log or
    // inbox on restore; absent preserves them. Present is
    // strict-validated (hash-chained append-only share log, L1 only,
    // owner-attested inbox origin) by the dashboard mirror of the
    // canonical package validator. The export enablement flag is
    // not part of this collection and is never carried by a backup:
    // restoring one can never enable export.
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('The backup context pack bridge records are invalid: a present collection must be an object. No records were imported.');
    }
    try {
        return validateContextPackBridgeRecordsForBackup(value);
    } catch (error) {
        throw new Error(`The backup context pack bridge records are invalid: ${error instanceof Error ? error.message : String(error)} No records were imported.`, { cause: error });
    }
}

function validateOptionalCoverageGapInputs(value) {
    // Present-but-null/partial must not silently wipe the owner's
    // needs lines, health target, or earmark selections on restore;
    // absent preserves them. Present is strict-validated by the
    // canonical calculator validator (blank lines stay null, never
    // zero-filled).
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('The backup coverage-gap inputs are invalid: a present collection must be an object. No records were imported.');
    }
    try {
        return validateCoverageGapInputs(value);
    } catch (error) {
        throw new Error(`The backup coverage-gap inputs are invalid: ${error instanceof Error ? error.message : String(error)} No records were imported.`, { cause: error });
    }
}

// Mission 9, workstream D: validate account links against the
// family registry and investment ledger, and return the validated
// collection for the backup payload.
function validateAccountLinkCollectionWithReferences(accountLinks, familyRegistry, investmentLedger) {
    validateAccountLinkCollection(accountLinks, {
        familyAccountIds: new Set(familyRegistry.familyAccounts.map((account) => account.id)),
        investmentAccountIds: new Set(investmentLedger.investmentAccounts.map((account) => account.id)),
    });
    return accountLinks;
}

export function validateBackupPayload(payload, expectedCurrency, options = {}) {
    const forRestore = options.forRestore !== false;
    if (!payload || ![1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16].includes(payload.schemaVersion) || !Array.isArray(payload.records)
        || ([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16].includes(payload.schemaVersion) && !Array.isArray(payload.goals))
        || ([3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16].includes(payload.schemaVersion) && (!Array.isArray(payload.cashFlowEntries) || !Array.isArray(payload.budgets)))
        || ([4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16].includes(payload.schemaVersion) && !Array.isArray(payload.historicalSnapshots))
        || ([5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16].includes(payload.schemaVersion) && !['investmentAccounts', 'investmentInstruments', 'investmentTransactions', 'investmentValuations'].every((key) => Array.isArray(payload[key])))
        || ([6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16].includes(payload.schemaVersion) && !['investmentCashAccounts', 'investmentCashMovements', 'investmentCashTransfers', 'investmentCashStatements'].every((key) => Array.isArray(payload[key])))
        || ([7, 8, 9, 10, 11, 12, 13, 14, 15, 16].includes(payload.schemaVersion) && !Array.isArray(payload.investmentAllocationPolicies))
        || ([7, 8, 9, 10, 11, 12, 13, 14, 15, 16].includes(payload.schemaVersion) && payload.allocationPoliciesMigratedFromV6 !== undefined && typeof payload.allocationPoliciesMigratedFromV6 !== 'boolean')
        || ([7, 8, 9, 10, 11, 12, 13, 14, 15, 16].includes(payload.schemaVersion) && payload.allocationPoliciesMigratedFromV6 === true && payload.investmentAllocationPolicies.length !== 0)
        || ([8, 9, 10, 11, 12, 13, 14, 15, 16].includes(payload.schemaVersion) && !Array.isArray(payload.investmentConcentrationPolicies))
        || ([8, 9, 10, 11, 12, 13, 14, 15, 16].includes(payload.schemaVersion) && payload.concentrationPoliciesMigratedFromV7 !== undefined && typeof payload.concentrationPoliciesMigratedFromV7 !== 'boolean')
        || ([8, 9, 10, 11, 12, 13, 14, 15, 16].includes(payload.schemaVersion) && payload.concentrationPoliciesMigratedFromV7 === true && payload.investmentConcentrationPolicies.length !== 0)
        || ([9, 10, 11, 12, 13, 14, 15, 16].includes(payload.schemaVersion) && !Array.isArray(payload.investmentExposureClassifications))
        || ([9, 10, 11, 12, 13, 14, 15, 16].includes(payload.schemaVersion) && payload.exposureClassificationsMigratedFromV8 !== undefined && typeof payload.exposureClassificationsMigratedFromV8 !== 'boolean')
        || ([9, 10, 11, 12, 13, 14, 15, 16].includes(payload.schemaVersion) && payload.exposureClassificationsMigratedFromV8 === true && payload.investmentExposureClassifications.length !== 0)
        || ([10, 11, 12, 13, 14, 15, 16].includes(payload.schemaVersion) && !Array.isArray(payload.investmentExposurePolicies))
        || ([10, 11, 12, 13, 14, 15, 16].includes(payload.schemaVersion) && payload.exposurePoliciesMigratedFromV9 !== undefined && typeof payload.exposurePoliciesMigratedFromV9 !== 'boolean')
        || ([10, 11, 12, 13, 14, 15, 16].includes(payload.schemaVersion) && payload.exposurePoliciesMigratedFromV9 === true && payload.investmentExposurePolicies.length !== 0)
        || ([13, 14, 15, 16].includes(payload.schemaVersion) && !Array.isArray(payload.investmentStatementEvidence))
        || ([14, 15, 16].includes(payload.schemaVersion) && !['familyMembers', 'familyInstitutions', 'familyAccounts', 'familyManualHoldings', 'familyLiabilities'].every((key) => Array.isArray(payload[key])))
        || (payload.schemaVersion === 15 && !['ledgerImportTemplates', 'ledgerPendingReviewQueue', 'ledgerReconciliationHistory'].every((key) => Array.isArray(payload[key])))
        || (payload.schemaVersion === 16 && !['investmentCorporateActions', 'accountLinks', 'ledgerCorrectionProposals', 'ledgerReconciliationFindings', 'investmentLedgerImportOutcomes'].every((key) => Array.isArray(payload[key])))) {
        throw new Error('Unsupported backup format.');
    }
    if (payload.currency !== expectedCurrency) throw new Error(`Backup currency must be ${expectedCurrency}; this file uses ${String(payload.currency ?? 'no currency')}. No records were imported.`);
    // Unknown top-level keys are refused, never silently dropped: a
    // key this build does not recognise may carry collections a newer
    // build wrote, and restoring without them would lose data while
    // reporting success.
    const unknownKeys = Object.keys(payload).filter((key) => !knownBackupKeys(payload.schemaVersion).has(key));
    if (unknownKeys.length > 0) {
        throw new Error(`The backup contains unrecognised top-level keys (${unknownKeys.join(', ')}). It may have been written by a newer version. No records were imported.`);
    }
    const excludedCollections = validateExcludedCollectionsMetadata(payload.excludedCollections);
    const records = payload.records.map((item) => {
        if (!item || typeof item.name !== 'string' || item.name.trim() === '' || typeof item.category !== 'string' || item.category.trim() === ''
            || !['asset', 'liability'].includes(item.type) || !Number.isFinite(item.value) || item.value < 0
            || !isExactPaiseAmount(item.value)) throw new Error('The backup contains an invalid financial record.');
        return { name: item.name.trim(), category: item.category.trim(), type: item.type, value: item.value };
    });
    calculateFinancialTotals(records);
    const goals = [];
    const seenGoalIds = new Set();
    if ([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16].includes(payload.schemaVersion)) for (const goal of payload.goals) {
        if (!isValidSavedGoal(goal) || seenGoalIds.has(goal.id)) throw new Error('The backup contains an invalid financial goal.');
        seenGoalIds.add(goal.id);
        goals.push({ id: goal.id, name: goal.name.trim(), targetAmount: goal.targetAmount, currentAmount: goal.currentAmount,
            targetDate: goal.targetDate, createdAt: goal.createdAt, updatedAt: goal.updatedAt,
            ...(goal.priority !== undefined ? { priority: goal.priority } : {}),
            ...(goal.monthlyContributionPaise !== undefined ? { monthlyContributionPaise: goal.monthlyContributionPaise } : {}),
            ...(goal.annualContributionGrowthRate !== undefined ? { annualContributionGrowthRate: goal.annualContributionGrowthRate } : {}),
            ...(goal.ownerMemberId !== undefined ? { ownerMemberId: goal.ownerMemberId } : {}),
            ...(goal.linkedAllocations !== undefined ? { linkedAllocations: goal.linkedAllocations.map((allocation) => ({ sourceId: allocation.sourceId.trim(), label: allocation.label, allocatedPaise: allocation.allocatedPaise, ...(allocation.sourceBalancePaise !== undefined ? { sourceBalancePaise: allocation.sourceBalancePaise } : {}) })) } : {}) });
    }
    const includesCashFlow = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16].includes(payload.schemaVersion);
    const includesHistoricalSnapshots = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16].includes(payload.schemaVersion);
    const cashFlowEntries = includesCashFlow ? validateCashFlowEntries(payload.cashFlowEntries) : [];
    const budgets = includesCashFlow ? validateCashFlowBudgets(payload.budgets) : [];
    const historicalSnapshots = includesHistoricalSnapshots ? validateHistoricalSnapshots(payload.historicalSnapshots, expectedCurrency) : [];
    const investmentLedger = [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16].includes(payload.schemaVersion) ? validateInvestmentLedgerCollections(payload) : null;
    const cashLedger = [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16].includes(payload.schemaVersion) ? validateInvestmentCashCollections(payload) : null;
    const allocationPolicies = [7, 8, 9, 10, 11, 12, 13, 14, 15, 16].includes(payload.schemaVersion) ? validateInvestmentAllocationCollections(payload) : null;
    const concentrationPolicies = [8, 9, 10, 11, 12, 13, 14, 15, 16].includes(payload.schemaVersion) ? validateInvestmentConcentrationCollections(payload) : null;
    const exposureClassifications = [9, 10, 11, 12, 13, 14, 15, 16].includes(payload.schemaVersion) ? { investmentExposureClassifications: validateInvestmentExposureClassifications(payload.investmentExposureClassifications, { instruments: investmentLedger.investmentInstruments }) } : null;
    const exposurePolicies = [10, 11, 12, 13, 14, 15, 16].includes(payload.schemaVersion) ? validateInvestmentExposurePolicyCollections({ ...investmentLedger, ...exposureClassifications, investmentExposurePolicies: payload.investmentExposurePolicies }) : null;
    const drawdownSnapshots = [11, 12, 13, 14, 15, 16].includes(payload.schemaVersion) ? validateInvestmentDrawdownSnapshots({ ...investmentLedger, ...cashLedger, investmentDrawdownSnapshots: payload.investmentDrawdownSnapshots }) : null;
    const drawdownCalendars = [12, 13, 14, 15, 16].includes(payload.schemaVersion) ? validateInvestmentDrawdownCalendars({ ...investmentLedger, investmentDrawdownCalendars: payload.investmentDrawdownCalendars }) : null;
    const statementEvidence = [13, 14, 15, 16].includes(payload.schemaVersion) ? validateInvestmentStatementEvidence({ ...investmentLedger, investmentStatementEvidence: payload.investmentStatementEvidence }) : null;
    const familyRegistry = [14, 15, 16].includes(payload.schemaVersion) ? validateFamilyRegistryCollections(payload) : null;
    const ledgerTemplates = [15, 16].includes(payload.schemaVersion) ? validateLedgerImportTemplates(payload) : null;
    const ledgerPendingReview = [15, 16].includes(payload.schemaVersion) ? validateLedgerPendingReviewQueue(payload) : null;
    const ledgerReconciliationHistory = [15, 16].includes(payload.schemaVersion) ? validateLedgerReconciliationHistory(payload) : null;
    // Mission 9 scaffolding (S1): the five v16 collections are validated
    // per record below. C1 (Mission 9): corporate-action records are
    // validated per record. D1 (Mission 9, workstream D): account links
    // are validated per record, with references against the family
    // registry and investment ledger validated above, so a backup
    // carrying a dangling or duplicate link is rejected rather than
    // restored. The three ledger collections are validated per record
    // through the ledger-workspace-collections adapters (the same
    // validators storage read/persist use), so malformed correction
    // proposals, reconciliation findings, or import outcome reports are
    // rejected on every path that validates a backup payload, including
    // the SQLite workspace save.
    const corporateActions = payload.schemaVersion === 16
        ? validateInvestmentCorporateActions(payload)
        : null;
    const v16Collections = payload.schemaVersion === 16 ? {
        ...(corporateActions ?? {}),
        accountLinks: validateAccountLinkCollectionWithReferences(payload.accountLinks, familyRegistry, investmentLedger),
        ...validateLedgerWorkspaceCollections(payload)
    } : null;
    // Mission 9 sequence 8: account connections, sync history and
    // dashboard import history are optional v16 collections. Absent
    // (older backup) preserves existing values on restore; present is
    // validated per record with the same validators storage uses.
    const accountConnections = payload.schemaVersion === 16
        ? validateOptionalConnectionCollection(payload.accountConnections, 'account connections', parseAccountConnectionCollection,
            ['schemaVersion', 'createdAt', 'connectionCount', 'connections'])
        : undefined;
    const accountSyncHistory = payload.schemaVersion === 16
        ? validateOptionalConnectionCollection(payload.accountSyncHistory, 'account sync history', parseAccountSyncHistory,
            ['schemaVersion', 'createdAt', 'runCount', 'runs'])
        : undefined;
    const dashboardImportHistory = payload.schemaVersion === 16
        ? validateOptionalImportHistory(payload.dashboardImportHistory)
        : undefined;
    // Workstream Q: insurance register, estate/nomination metadata
    // and family obligations are optional v16 collections with the
    // same absent-preserves / present-validated rule.
    const insurancePolicies = payload.schemaVersion === 16 ? validateInsurancePolicies(payload.insurancePolicies) : undefined;
    const estateNominations = payload.schemaVersion === 16 ? validateEstateNominations(payload.estateNominations) : undefined;
    const familyObligations = payload.schemaVersion === 16 ? validateFamilyObligations(payload.familyObligations) : undefined;
    // Mission 11 L: property/illiquid registry is an optional v16
    // collection. Absent preserves existing values on restore;
    // present is validated per record with the storage validator.
    const illiquidAssets = payload.schemaVersion === 16 && payload.illiquidAssets !== undefined
        ? validateIlliquidAssetCollection(payload.illiquidAssets)
        : undefined;
    // Mission 11 R: instrument classification master is an optional
    // v16 collection. Absent preserves existing classifications on
    // restore; present is validated per record against the ledger
    // instruments in the same payload.
    const instrumentClassifications = payload.schemaVersion === 16 && payload.instrumentClassifications !== undefined
        ? validateInstrumentClassifications(payload.instrumentClassifications,
            { instruments: investmentLedger.investmentInstruments })
        : undefined;
    const consolidatedFamilyWealthRecords = payload.schemaVersion === 16
        ? validateOptionalConsolidatedFamilyWealth(payload.consolidatedFamilyWealthRecords)
        : undefined;
    // Gap wave T: persisted AI explanations/recommendations are an
    // optional v16 collection. Absent preserves existing records;
    // present is strict-validated (fabrication guard re-run).
    const aiResearchRecords = payload.schemaVersion === 16 && payload.aiResearchRecords !== undefined
        ? validateOptionalAiResearchRecords(payload.aiResearchRecords)
        : undefined;
    const aiProviderSelection = payload.schemaVersion === 16 && payload.aiProviderSelection !== undefined
        ? validateOptionalAiProviderSelection(payload.aiProviderSelection, forRestore)
        : undefined;
    // Lab persistence: synthetic runs/ideas are an optional v16
    // collection. Absent preserves existing records; present is
    // strict-validated (synthetic/advisory only, no credential or
    // execution fields, duplicate ids refused).
    const marketIntelligenceRecords = payload.schemaVersion === 16 && payload.marketIntelligenceRecords !== undefined
        ? validateOptionalMarketIntelligenceRecords(payload.marketIntelligenceRecords, forRestore)
        : undefined;
    // Wave C slice 2: persisted FIRE runs/assumptions are an
    // optional v16 collection. Absent preserves existing runs;
    // present is strict-validated (result recomputed from the
    // persisted owner assumptions, never trusted).
    const fireSimulationRecords = payload.schemaVersion === 16 && payload.fireSimulationRecords !== undefined
        ? validateOptionalFireSimulationRecords(payload.fireSimulationRecords)
        : undefined;
    // Wave J3: last successful restore record is an optional v16
    // collection. Absent preserves the existing record; present is
    // strict-validated so a backup cannot fabricate restore proof.
    const restoreDrillRecord = payload.schemaVersion === 16 && payload.restoreDrillRecord !== undefined
        ? validateOptionalRestoreDrillRecord(payload.restoreDrillRecord)
        : undefined;
    // WP30-07: smallcase baskets, PPF/NPS account records, and saved
    // owner-assumption what-if runs are an optional v16 collection.
    // Absent preserves existing records; present is strict-validated.
    // Shell export/restore wiring in app.js is WP30-07-C.
    const smallcasePpfNpsRecords = payload.schemaVersion === 16 && payload.smallcasePpfNpsRecords !== undefined
        ? validateOptionalSmallcasePpfNpsRecords(payload.smallcasePpfNpsRecords)
        : undefined;
    // WP30-15C prep: context-pack share log + import inbox are an
    // optional v16 collection. Absent preserves existing records;
    // present is strict-validated. Shell export/restore threading in
    // app.js is the serialised shell slice; the server workspace
    // path already stores/counts/preserve-restores it.
    const contextPackBridgeRecords = payload.schemaVersion === 16 && payload.contextPackBridgeRecords !== undefined
        ? validateOptionalContextPackBridgeRecords(payload.contextPackBridgeRecords)
        : undefined;
    // WP30-12-B: owner-entered coverage-gap inputs (needs lines,
    // health target, earmark selections) are an optional v16
    // collection. Absent preserves existing inputs; present is
    // strict-validated. Shell export/restore wiring in app.js is
    // WP30-12-C.
    const coverageGapInputs = payload.schemaVersion === 16 && payload.coverageGapInputs !== undefined
        ? validateOptionalCoverageGapInputs(payload.coverageGapInputs)
        : undefined;
    return {
        // Provenance for the restore preview/drill: which schema and
        // currency this file carries and when it was exported. A
        // missing or unparseable exportedAt is reported as null
        // (age unknown) rather than fabricated or silently dropped;
        // the financial collections above were still fully validated.
        schemaVersion: payload.schemaVersion,
        currency: payload.currency,
        exportedAt: typeof payload.exportedAt === 'string' && Number.isFinite(Date.parse(payload.exportedAt))
            ? payload.exportedAt : null,
        ...(excludedCollections === undefined ? {} : { excludedCollections }),
        ...(accountConnections === undefined ? {} : { accountConnections }),
        ...(accountSyncHistory === undefined ? {} : { accountSyncHistory }),
        ...(dashboardImportHistory === undefined ? {} : { dashboardImportHistory }),
        ...(insurancePolicies === undefined ? {} : { insurancePolicies }),
        ...(estateNominations === undefined ? {} : { estateNominations }),
        ...(familyObligations === undefined ? {} : { familyObligations }),
        ...(illiquidAssets === undefined ? {} : { illiquidAssets }),
        ...(instrumentClassifications === undefined ? {} : { instrumentClassifications }),
        ...(consolidatedFamilyWealthRecords === undefined ? {} : { consolidatedFamilyWealthRecords }),
        ...(aiResearchRecords === undefined ? {} : { aiResearchRecords }),
        ...(aiProviderSelection === undefined ? {} : { aiProviderSelection }),
        ...(marketIntelligenceRecords === undefined ? {} : { marketIntelligenceRecords }),
        ...(fireSimulationRecords === undefined ? {} : { fireSimulationRecords }),
        ...(restoreDrillRecord === undefined ? {} : { restoreDrillRecord }),
        ...(smallcasePpfNpsRecords === undefined ? {} : { smallcasePpfNpsRecords }),
        ...(contextPackBridgeRecords === undefined ? {} : { contextPackBridgeRecords }),
        ...(coverageGapInputs === undefined ? {} : { coverageGapInputs }),
        records, goals, cashFlowEntries, budgets, historicalSnapshots, ...(investmentLedger ?? {}), ...(cashLedger ?? {}), ...(allocationPolicies ?? {}), ...(concentrationPolicies ?? {}), ...(exposureClassifications ?? {}), ...(exposurePolicies ?? {}), ...(drawdownSnapshots ?? {}), ...(drawdownCalendars ?? {}), ...(statementEvidence ?? {}), ...(familyRegistry ?? {}), ...(ledgerTemplates ?? {}), ...(ledgerPendingReview ?? {}), ...(ledgerReconciliationHistory ?? {}), ...(v16Collections ?? {}),
        includesGoals: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16].includes(payload.schemaVersion), includesCashFlow, includesHistoricalSnapshots,
        ...(investmentLedger ? { includesInvestmentLedger: true } : {}),
        ...(payload.schemaVersion >= 6 ? { includesInvestmentCashLedger: true } : {}),
        ...([7, 8, 9, 10, 11, 12, 13, 14, 15, 16].includes(payload.schemaVersion) && payload.allocationPoliciesMigratedFromV6 !== true ? { includesInvestmentAllocationPolicies: true } : {}),
        ...([8, 9, 10, 11, 12, 13, 14, 15, 16].includes(payload.schemaVersion) && payload.concentrationPoliciesMigratedFromV7 !== true ? { includesInvestmentConcentrationPolicies: true } : {}),
        ...([9, 10, 11, 12, 13, 14, 15, 16].includes(payload.schemaVersion) && payload.exposureClassificationsMigratedFromV8 !== true ? { includesInvestmentExposureClassifications: true } : {}),
        ...([10, 11, 12, 13, 14, 15, 16].includes(payload.schemaVersion) && payload.exposurePoliciesMigratedFromV9 !== true ? { includesInvestmentExposurePolicies: true } : {}),
        ...(drawdownSnapshots ? { includesInvestmentDrawdownSnapshots: true } : {}),
        ...(drawdownCalendars ? { includesInvestmentDrawdownCalendars: true } : {}),
        ...(statementEvidence ? { includesInvestmentStatementEvidence: true } : {}),
        ...(familyRegistry ? { includesFamilyRegistry: true } : {}),
        ...(ledgerTemplates ? { includesLedgerImportTemplates: true } : {}),
        ...(ledgerPendingReview ? { includesLedgerPendingReviewQueue: true } : {}),
        ...(ledgerReconciliationHistory ? { includesLedgerReconciliationHistory: true } : {}),
        ...(v16Collections ? { includesInvestmentCorporateActions: true, includesAccountLinks: true, includesLedgerCorrectionProposals: true, includesLedgerReconciliationFindings: true, includesInvestmentLedgerImportOutcomes: true } : {}),
        // Import sessions joined the v16 payload after the first v16
        // backups: the flag reflects presence in the payload, so an
        // older backup preserves existing sessions instead of wiping them.
        ...(v16Collections && v16Collections.investmentLedgerImportSessions !== undefined ? { includesInvestmentLedgerImportSessions: true } : {}),
        ...(v16Collections && v16Collections.ledgerReconciliationRuns !== undefined ? { includesLedgerReconciliationRuns: true } : {}),
        ...(v16Collections && v16Collections.ledgerFindingEvidence !== undefined ? { includesLedgerFindingEvidence: true } : {}),
        ...(accountConnections !== undefined ? { includesAccountConnections: true } : {}),
        ...(accountSyncHistory !== undefined ? { includesAccountSyncHistory: true } : {}),
        ...(dashboardImportHistory !== undefined ? { includesDashboardImportHistory: true } : {}),
        ...(insurancePolicies !== undefined ? { includesInsurancePolicies: true } : {}),
        ...(estateNominations !== undefined ? { includesEstateNominations: true } : {}),
        ...(familyObligations !== undefined ? { includesFamilyObligations: true } : {}),
        ...(illiquidAssets !== undefined ? { includesIlliquidAssets: true } : {}),
        ...(instrumentClassifications !== undefined ? { includesInstrumentClassifications: true } : {}),
        ...(consolidatedFamilyWealthRecords !== undefined ? { includesConsolidatedFamilyWealthRecords: true } : {}),
        ...(aiResearchRecords !== undefined ? { includesAiResearchRecords: true } : {}),
        ...(aiProviderSelection !== undefined ? { includesAiProviderSelection: true } : {}),
        ...(marketIntelligenceRecords !== undefined ? { includesMarketIntelligenceRecords: true } : {}),
        ...(fireSimulationRecords !== undefined ? { includesFireSimulationRecords: true } : {}),
        ...(restoreDrillRecord !== undefined ? { includesRestoreDrillRecord: true } : {}),
        ...(smallcasePpfNpsRecords !== undefined ? { includesSmallcasePpfNpsRecords: true } : {}),
        ...(contextPackBridgeRecords !== undefined ? { includesContextPackBridgeRecords: true } : {}),
        ...(coverageGapInputs !== undefined ? { includesCoverageGapInputs: true } : {})
    };
}

/** Summarizes an already validated backup for a user-facing import preview. */
export function summarizeValidatedBackup(backup) {
    if (!backup || !Array.isArray(backup.records) || !Array.isArray(backup.goals) || !Array.isArray(backup.cashFlowEntries)
        || !Array.isArray(backup.budgets) || !Array.isArray(backup.historicalSnapshots)
        || typeof backup.includesHistoricalSnapshots !== 'boolean' || typeof backup.includesGoals !== 'boolean'
        || typeof backup.includesCashFlow !== 'boolean') throw new TypeError('A validated backup payload is required for preview.');
    const totals = calculateFinancialTotals(backup.records);
    const cashFlow = summarizeCashFlow(backup.cashFlowEntries);
    return {
        schemaVersion: Number.isInteger(backup.schemaVersion) ? backup.schemaVersion : null,
        currency: typeof backup.currency === 'string' ? backup.currency : null,
        exportedAt: typeof backup.exportedAt === 'string' && Number.isFinite(Date.parse(backup.exportedAt))
            ? backup.exportedAt : null,
        recordCount: backup.records.length, ...totals, includesGoals: backup.includesGoals, goalCount: backup.includesGoals ? backup.goals.length : null,
        includesCashFlow: backup.includesCashFlow, cashFlowTransactionCount: backup.includesCashFlow ? cashFlow.transactionCount : null,
        cashFlowIncome: backup.includesCashFlow ? cashFlow.income : null, cashFlowExpenses: backup.includesCashFlow ? cashFlow.expenses : null,
        cashFlowNet: backup.includesCashFlow ? cashFlow.net : null, budgetCount: backup.includesCashFlow ? backup.budgets.length : null,
        includesHistoricalSnapshots: backup.includesHistoricalSnapshots,
        historicalSnapshotCount: backup.includesHistoricalSnapshots ? backup.historicalSnapshots.length : null,
        ...(backup.includesInvestmentCashLedger === true ? {
            includesInvestmentCashLedger: true, investmentCashAccountCount: backup.investmentCashAccounts.length,
            investmentCashMovementCount: backup.investmentCashMovements.length, investmentCashTransferCount: backup.investmentCashTransfers.length,
            investmentCashStatementCount: backup.investmentCashStatements.length
        } : {}),
        ...(backup.includesInvestmentAllocationPolicies === true ? { includesInvestmentAllocationPolicies: true,
            investmentAllocationPolicyCount: backup.investmentAllocationPolicies.length
        } : {}),
        ...(backup.includesInvestmentConcentrationPolicies === true ? { includesInvestmentConcentrationPolicies: true,
            investmentConcentrationPolicyCount: backup.investmentConcentrationPolicies.length
        } : {}),
        ...(backup.includesInvestmentExposureClassifications === true ? { includesInvestmentExposureClassifications: true,
            investmentExposureClassificationCount: backup.investmentExposureClassifications.length
        } : {}),
        ...(backup.includesInvestmentExposurePolicies === true ? { includesInvestmentExposurePolicies: true,
            investmentExposurePolicyCount: backup.investmentExposurePolicies.length
        } : {}),
        ...(backup.includesInvestmentDrawdownSnapshots === true ? { includesInvestmentDrawdownSnapshots: true,
            investmentDrawdownSnapshotCount: backup.investmentDrawdownSnapshots.length
        } : {}),
        ...(backup.includesInvestmentDrawdownCalendars === true ? { includesInvestmentDrawdownCalendars: true,
            investmentDrawdownCalendarCount: backup.investmentDrawdownCalendars.length
        } : {}),
        ...(backup.includesInvestmentStatementEvidence === true ? { includesInvestmentStatementEvidence: true,
            investmentStatementEvidenceCount: backup.investmentStatementEvidence.length
        } : {}),
        ...(backup.includesFamilyRegistry === true ? { includesFamilyRegistry: true,
            familyMemberCount: backup.familyMembers.length,
            familyInstitutionCount: backup.familyInstitutions.length,
            familyAccountCount: backup.familyAccounts.length,
            familyManualHoldingCount: backup.familyManualHoldings.length,
            familyLiabilityCount: backup.familyLiabilities.length
        } : {}),
        ...(backup.includesLedgerImportTemplates === true ? { includesLedgerImportTemplates: true,
            ledgerImportTemplateCount: backup.ledgerImportTemplates.length
        } : {}),
        ...(backup.includesLedgerPendingReviewQueue === true ? { includesLedgerPendingReviewQueue: true,
            ledgerPendingReviewItemCount: backup.ledgerPendingReviewQueue.length
        } : {}),
        ...(backup.includesLedgerReconciliationHistory === true ? { includesLedgerReconciliationHistory: true,
            ledgerReconciliationHistoryEntryCount: backup.ledgerReconciliationHistory.length
        } : {}),
        ...(backup.includesInvestmentCorporateActions === true ? { includesInvestmentCorporateActions: true,
            investmentCorporateActionCount: backup.investmentCorporateActions.length
        } : {}),
        ...(backup.includesAccountLinks === true ? { includesAccountLinks: true,
            accountLinkCount: backup.accountLinks.length
        } : {}),
        ...(backup.includesLedgerCorrectionProposals === true ? { includesLedgerCorrectionProposals: true,
            ledgerCorrectionProposalCount: backup.ledgerCorrectionProposals.length
        } : {}),
        ...(backup.includesLedgerReconciliationFindings === true ? { includesLedgerReconciliationFindings: true,
            ledgerReconciliationFindingCount: backup.ledgerReconciliationFindings.length
        } : {}),
        ...(backup.includesInvestmentLedgerImportOutcomes === true ? { includesInvestmentLedgerImportOutcomes: true,
            investmentLedgerImportOutcomeCount: backup.investmentLedgerImportOutcomes.length
        } : {}),
        ...(backup.includesInvestmentLedgerImportSessions === true ? { includesInvestmentLedgerImportSessions: true,
            investmentLedgerImportSessionCount: backup.investmentLedgerImportSessions.length
        } : {}),
        ...(backup.includesLedgerReconciliationRuns === true ? { includesLedgerReconciliationRuns: true,
            ledgerReconciliationRunCount: backup.ledgerReconciliationRuns.length
        } : {}),
        ...(backup.includesLedgerFindingEvidence === true ? { includesLedgerFindingEvidence: true,
            ledgerFindingEvidenceCount: backup.ledgerFindingEvidence.length
        } : {}),
        ...(backup.includesAccountConnections === true ? { includesAccountConnections: true,
            accountConnectionCount: backup.accountConnections.connections.length
        } : {}),
        ...(backup.includesAccountSyncHistory === true ? { includesAccountSyncHistory: true,
            accountSyncRunCount: backup.accountSyncHistory.runs.length
        } : {}),
        ...(backup.includesDashboardImportHistory === true ? { includesDashboardImportHistory: true,
            dashboardImportHistoryEntryCount: backup.dashboardImportHistory.length
        } : {}),
        ...(backup.includesInsurancePolicies === true ? { includesInsurancePolicies: true,
            insurancePolicyCount: backup.insurancePolicies.length
        } : {}),
        ...(backup.includesEstateNominations === true ? { includesEstateNominations: true,
            estateNominationCount: backup.estateNominations.length
        } : {}),
        ...(backup.includesFamilyObligations === true ? { includesFamilyObligations: true,
            familyObligationCount: backup.familyObligations.length
        } : {}),
        ...(backup.includesIlliquidAssets === true ? { includesIlliquidAssets: true,
            illiquidAssetCount: backup.illiquidAssets.length
        } : {}),
        ...(backup.includesInstrumentClassifications === true ? { includesInstrumentClassifications: true,
            instrumentClassificationCount: backup.instrumentClassifications.length
        } : {}),
        ...(backup.includesConsolidatedFamilyWealthRecords === true ? { includesConsolidatedFamilyWealthRecords: true,
            sharedAssetCount: backup.consolidatedFamilyWealthRecords.sharedAssets.length,
            sharedLiabilityCount: backup.consolidatedFamilyWealthRecords.sharedLiabilities.length,
            interFamilyBalanceCount: backup.consolidatedFamilyWealthRecords.interFamilyBalances.length
        } : {}),
        ...(backup.includesAiResearchRecords === true ? { includesAiResearchRecords: true,
            aiExplanationCount: backup.aiResearchRecords.explanations.length,
            aiRecommendationCount: backup.aiResearchRecords.recommendations.length
        } : {}),
        ...(backup.includesAiProviderSelection === true ? { includesAiProviderSelection: true,
            aiSelectedProvider: backup.aiProviderSelection.selectedProvider,
            aiPaidActivationReadyProviders: Object.entries(backup.aiProviderSelection.providers ?? {})
                .filter(([, config]) => config?.ownerApprovedActivation === true
                    && typeof config?.monthlySpendLimitUsd === 'number' && config.monthlySpendLimitUsd > 0)
                .map(([kind, config]) => ({ kind, monthlySpendLimitUsd: config.monthlySpendLimitUsd }))
        } : {}),
        ...(backup.includesMarketIntelligenceRecords === true ? { includesMarketIntelligenceRecords: true,
            marketIntelligenceRunCount: backup.marketIntelligenceRecords.runs.length,
            marketIntelligenceIdeaCount: backup.marketIntelligenceRecords.ideas.length,
            marketIntelligenceRecordCount: labRecordCount(backup.marketIntelligenceRecords),
            marketIntelligenceDocumentCount: backup.marketIntelligenceRecords.documents?.length ?? 0,
            marketIntelligenceConsentCount: backup.marketIntelligenceRecords.consents?.length ?? 0,
            marketIntelligenceRevokedConsentCount: (backup.marketIntelligenceRecords.consents ?? [])
                .filter((consent) => consent.status === 'revoked').length,
            marketIntelligenceResearchCount: backup.marketIntelligenceRecords.researchDocs?.length ?? 0,
            marketIntelligenceCostEntryCount: backup.marketIntelligenceRecords.costLedger?.length ?? 0,
            marketIntelligenceProviderGate: backup.marketIntelligenceRecords.providerGate
                ? { provider: backup.marketIntelligenceRecords.providerGate.provider,
                    ownerApprovedActivation: backup.marketIntelligenceRecords.providerGate.ownerApprovedActivation,
                    monthlySpendLimitUsd: backup.marketIntelligenceRecords.providerGate.monthlySpendLimitUsd }
                : null
        } : {}),
        ...(backup.includesFireSimulationRecords === true ? { includesFireSimulationRecords: true,
            fireSimulationRunCount: backup.fireSimulationRecords.runs.length,
            latestFireSimulationAsOfDate: backup.fireSimulationRecords.runs.at(-1)?.input.asOfDate ?? null
        } : {}),
        ...(backup.includesRestoreDrillRecord === true ? { includesRestoreDrillRecord: true,
            restoreDrillRestoredAt: backup.restoreDrillRecord.restoredAt,
            restoreDrillSource: backup.restoreDrillRecord.source
        } : {}),
        ...(backup.includesSmallcasePpfNpsRecords === true ? { includesSmallcasePpfNpsRecords: true,
            smallcaseBasketCount: backup.smallcasePpfNpsRecords.baskets.length,
            ppfNpsAccountRecordCount: backup.smallcasePpfNpsRecords.accountRecords.length,
            savedWhatIfRunCount: backup.smallcasePpfNpsRecords.savedWhatIfRuns.length
        } : {}),
        ...(backup.includesContextPackBridgeRecords === true ? { includesContextPackBridgeRecords: true,
            contextPackShareLogEntryCount: backup.contextPackBridgeRecords.shareLog.length,
            contextPackInboxRecordCount: backup.contextPackBridgeRecords.inbox.length,
            contextPackQuarantinedCount: backup.contextPackBridgeRecords.inbox.filter((record) => record.status === 'quarantined').length
        } : {}),
        ...(backup.includesCoverageGapInputs === true ? { includesCoverageGapInputs: true,
            coverageGapNeedsLinesEntered: Object.values(backup.coverageGapInputs.needs)
                .filter((value) => value !== null).length,
            coverageGapEarmarkedAssetCount: backup.coverageGapInputs.earmarkedAssetIds.length,
            coverageGapHealthTargetSet: backup.coverageGapInputs.ownerHealthTargetPaise !== null
        } : {}),
        ...(Array.isArray(backup.excludedCollections) ? { excludedCollections: backup.excludedCollections } : {}),
        ...(backup.includesInvestmentLedger === true ? {
            includesInvestmentLedger: true, investmentAccountCount: backup.investmentAccounts.length,
            investmentInstrumentCount: backup.investmentInstruments.length, investmentTransactionCount: backup.investmentTransactions.length,
            investmentValuationCount: backup.investmentValuations.length
        } : {})
    };
}

/**
 * A backup older than this is flagged in the restore preview. The
 * operations guide recommends at least a weekly portable export, so
 * a month-old file is well past cadence and restoring it would roll
 * the workspace back over newer work unless that is the intent.
 */
export const BACKUP_STALE_AFTER_DAYS = 30;

/**
 * Provenance assessment for the restore preview / drill: how old the
 * backup claims to be, and whether that claim can be trusted. A
 * missing or unparseable export timestamp is "unknown", never
 * assumed fresh; a future timestamp means the exporting clock (or
 * the file) cannot be trusted for age. Pure and clock-injected so
 * the preview and tests share one rule.
 */
export function assessBackupProvenance(backup, now = new Date()) {
    // A non-canonical timestamp (e.g. a bare date or locale string
    // Date.parse happens to accept) is not trusted for age: exports
    // write canonical UTC ISO-8601, anything else is unknown age.
    const exportedAt = typeof backup?.exportedAt === 'string'
        && Number.isFinite(Date.parse(backup.exportedAt))
        && new Date(backup.exportedAt).toISOString() === backup.exportedAt
        ? backup.exportedAt : null;
    const base = {
        schemaVersion: Number.isInteger(backup?.schemaVersion) ? backup.schemaVersion : null,
        currency: typeof backup?.currency === 'string' ? backup.currency : null,
        exportedAt,
        ageDays: null,
    };
    if (exportedAt === null) {
        return { ...base, state: 'unknown',
            warning: 'This backup carries no usable export date, so its age is unknown. Confirm it is the intended recovery point before importing.' };
    }
    // An invalid clock must never read as "current": NaN comparisons
    // are all false, which would fall through to the fresh verdict.
    if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
        return { ...base, state: 'unknown',
            warning: 'The current time could not be determined, so this backup age is unknown. Confirm it is the intended recovery point before importing.' };
    }
    const ageMs = now.getTime() - Date.parse(exportedAt);
    if (ageMs < 0) {
        return { ...base, state: 'future',
            warning: 'This backup is dated in the future (' + exportedAt + '), so its age cannot be trusted. Check the exporting device clock and confirm this is the intended file.' };
    }
    const ageDays = Math.floor(ageMs / 86400000);
    if (ageDays > BACKUP_STALE_AFTER_DAYS) {
        return { ...base, ageDays, state: 'stale',
            warning: 'This backup was exported ' + ageDays + ' days ago. Importing it rolls the workspace back to that date; anything recorded since then will be replaced unless preserved in another backup.' };
    }
    return { ...base, ageDays, state: 'current', warning: null };
}

/**
 * Divergence between a validated backup and the current workspace
 * records, for the restore preview: the operator sees what the
 * restore would change, not only what the backup contains. The one
 * hard warning is an empty backup replacing a non-empty workspace —
 * the classic wrong-file / truncated-export accident. Current
 * records that cannot be totalled are reported as unknown rather
 * than guessed.
 */
export function compareBackupWithCurrent(backup, currentRecords) {
    if (!backup || !Array.isArray(backup.records)) {
        throw new TypeError('A validated backup payload is required for comparison.');
    }
    const backupTotals = calculateFinancialTotals(backup.records);
    let currentTotals = null;
    if (Array.isArray(currentRecords)) {
        try {
            currentTotals = calculateFinancialTotals(currentRecords);
        } catch {
            currentTotals = null;
        }
    }
    const currentRecordCount = Array.isArray(currentRecords) ? currentRecords.length : null;
    const replacesNonEmptyWithEmpty = backup.records.length === 0
        && currentRecordCount !== null && currentRecordCount > 0;
    return {
        backupRecordCount: backup.records.length,
        backupNetWorth: backupTotals.netWorth,
        currentRecordCount,
        currentNetWorth: currentTotals ? currentTotals.netWorth : null,
        recordCountDelta: currentRecordCount === null ? null : backup.records.length - currentRecordCount,
        netWorthDelta: currentTotals ? backupTotals.netWorth - currentTotals.netWorth : null,
        replacesNonEmptyWithEmpty,
        warning: replacesNonEmptyWithEmpty
            ? 'WARNING: this backup contains no financial records, but the current workspace has '
                + currentRecordCount + '. Importing would replace them with an empty workspace. '
                + 'Cancel unless emptying the workspace is exactly what you intend, and export the current workspace first.'
            : null,
    };
}
