import { isValidSavedGoal } from './goals-storage.js';
import { summarizeCashFlow, validateCashFlowEntries, validateCashFlowBudgets } from './cashflow-ledger.js';
import { calculateFinancialTotals } from './financial-totals.js';
import { validateHistoricalSnapshots } from './historical-snapshots.js';
import { validateInvestmentLedgerCollections } from './investment-ledger.js';
import { validateInvestmentCashCollections } from './investment-cash-ledger.js';
import { validateInvestmentAllocationCollections } from './investment-allocation.js';
import { validateInvestmentConcentrationCollections } from './investment-concentration.js';
import { validateInvestmentExposureClassifications } from './investment-exposure.js';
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

export function validateBackupPayload(payload, expectedCurrency) {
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
    const records = payload.records.map((item) => {
        if (!item || typeof item.name !== 'string' || item.name.trim() === '' || typeof item.category !== 'string' || item.category.trim() === ''
            || !['asset', 'liability'].includes(item.type) || !Number.isFinite(item.value) || item.value < 0) throw new Error('The backup contains an invalid financial record.');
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
            ...(goal.ownerMemberId !== undefined ? { ownerMemberId: goal.ownerMemberId } : {}) });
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
    return {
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
        ...(v16Collections && v16Collections.ledgerReconciliationRuns !== undefined ? { includesLedgerReconciliationRuns: true } : {})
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
        ...(backup.includesInvestmentLedger === true ? {
            includesInvestmentLedger: true, investmentAccountCount: backup.investmentAccounts.length,
            investmentInstrumentCount: backup.investmentInstruments.length, investmentTransactionCount: backup.investmentTransactions.length,
            investmentValuationCount: backup.investmentValuations.length
        } : {})
    };
}
