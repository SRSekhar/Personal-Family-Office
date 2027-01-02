/**
 * =====================================================================
export {
 * PFO OS
 * Personal Family Office Operating System
 * ----------------------------------------------------------------------------
 * Package: @pfo/reports
 * Description: Deterministic financial report models and renderers.
 * =====================================================================
export {
 */

export { createPortfolioReport, renderPortfolioReportHtml } from './PortfolioReport.js';

export {
    createPortfolioSnapshotReport,
    renderPortfolioSnapshotReportHtml,
    validatePortfolioSnapshotReport,
} from './PortfolioSnapshotReport.js';
export type {
    PortfolioSnapshotReportData,
    PortfolioSnapshotReportInput,
} from './PortfolioSnapshotReport.js';

export {
    createFamilyWealthReport,
    renderFamilyWealthReportHtml,
    validateFamilyWealthReport,
} from './FamilyWealthReport.js';
export type { FamilyWealthReportData, FamilyWealthReportInput } from './FamilyWealthReport.js';

export type {
    PortfolioReportAllocation,
    PortfolioReportData,
    PortfolioReportInput,
} from './PortfolioReport.js';

export { createFireScenarioReport, renderFireScenarioReportHtml } from './FireScenarioReport.js';
export type {
    FireScenarioReportAssumptions,
    FireScenarioReportData,
    FireScenarioReportInput,
    FireScenarioReportResult,
    FireScenarioReportScenarioInput,
} from './FireScenarioReport.js';

export {
    createFinancialPlanningReport,
    parseFinancialPlanningReport,
    renderFinancialPlanningReportHtml,
    serializeFinancialPlanningReport,
} from './FinancialPlanningReport.js';
export type {
    FinancialPlanningGoalPriority,
    FinancialPlanningReportData,
    FinancialPlanningReportDebtComparison,
    FinancialPlanningReportFireAge,
    FinancialPlanningReportGoal,
    FinancialPlanningReportInput,
    FinancialPlanningReportPosition,
    FinancialPlanningReportReserve,
    FinancialPlanningReportSensitivity,
} from './FinancialPlanningReport.js';

export { createDecisionSupportReport, renderDecisionSupportReportHtml } from './DecisionSupportReport.js';
export type {
    DecisionSupportBacktestingSummary,
    DecisionSupportFireScenario,
    DecisionSupportReportData,
    DecisionSupportReportInput,
    DecisionSupportRequiredContribution
} from './DecisionSupportReport.js';

export {
    createInvestmentLedgerDuplicateReport,
    renderInvestmentLedgerDuplicateReportHtml,
} from './InvestmentLedgerDuplicateReport.js';
export type {
    InvestmentLedgerDuplicateReportData,
    InvestmentLedgerDuplicateReportGroup,
    InvestmentLedgerDuplicateReportInput,
} from './InvestmentLedgerDuplicateReport.js';

export {
    createInvestmentLedgerReconciliationReport,
    LEDGER_RECONCILIATION_FINDING_KINDS,
    renderInvestmentLedgerReconciliationReportHtml,
    validateInvestmentLedgerReconciliationReport,
} from './InvestmentLedgerReconciliationReport.js';
export type {
    ExpectedLedgerCash,
    ExpectedLedgerHolding,
    InvestmentLedgerReconciliationReportData,
    LedgerReconciliationCashComparison,
    LedgerReconciliationFinding,
    LedgerReconciliationFindingCategory,
    LedgerReconciliationFindingKind,
    LedgerReconciliationHoldingComparison,
    LedgerReconciliationReportInput,
    LedgerReconciliationStatus,
} from './InvestmentLedgerReconciliationReport.js';

export {
    appendReconciliationCheckToLog,
    createLedgerReconciliationFindingsLog,
    isReconciliationCheckDue,
    latestReconciliationCheck,
    LEDGER_RECONCILIATION_FINDINGS_LOG_MAX_BYTES,
    nextScheduledReconciliationCheck,
    parseLedgerReconciliationFindingsLog,
    planReconciliationChecks,
    renderLedgerReconciliationFindingsLogHtml,
    serializeLedgerReconciliationFindingsLog,
    validateLedgerReconciliationFindingsLog,
} from './LedgerReconciliationFindingsLog.js';
export type {
    AppendReconciliationCheckOptions,
    LedgerReconciliationFindingsLog,
    LedgerReconciliationFindingsLogEntry,
    LedgerReconciliationSchedule,
} from './LedgerReconciliationFindingsLog.js';

export {
    createLedgerIncomeReconciliationReport,
    LEDGER_INCOME_RECONCILIATION_FINDING_KINDS,
    parseLedgerIncomeReconciliationReport,
    renderLedgerIncomeReconciliationReportCsv,
    renderLedgerIncomeReconciliationReportHtml,
    serializeLedgerIncomeReconciliationReport,
    validateLedgerIncomeReconciliationReport,
} from './LedgerIncomeReconciliationReport.js';
export type {
    ExpectedLedgerIncome,
    LedgerIncomeReconciliationComparison,
    LedgerIncomeReconciliationFinding,
    LedgerIncomeReconciliationFindingCategory,
    LedgerIncomeCurrencyTotal,
    LedgerIncomeReconciliationFindingKind,
    LedgerIncomeReconciliationReportData,
    LedgerIncomeReconciliationReportInput,
    LedgerIncomeReconciliationStatus,
    LedgerIncomeType,
} from './LedgerIncomeReconciliationReport.js';

export {
    compareStatementToLedger,
    parseStatementLedgerComparison,
    renderStatementLedgerComparisonCsv,
    renderStatementLedgerComparisonHtml,
    serializeStatementLedgerComparison,
    STATEMENT_LEDGER_COMPARISON_ROW_KINDS,
    validateStatementLedgerComparison
} from './StatementLedgerComparison.js';
export type {
    StatementLedgerComparisonData,
    StatementLedgerComparisonInput,
    StatementLedgerComparisonRow,
    StatementLedgerComparisonRowKind,
    StatementLedgerComparisonStatus
} from './StatementLedgerComparison.js';

export {
    createMonthlyFamilyOfficeReport,
    FIRE_PROGRESS_MAX_AGE_DAYS,
    MONTHLY_REPORT_DEFAULT_DRILL_DOWNS,
    MONTHLY_REPORT_DEFAULT_RISK_POLICY,
    renderMonthlyFamilyOfficeReportCsv,
    renderMonthlyFamilyOfficeReportHtml,
    validateMonthlyFamilyOfficeReport,
} from './MonthlyFamilyOfficeReport.js';
export type {
    MonthlyFamilyOfficeReportData,
    MonthlyFamilyOfficeReportInput,
    MonthlyReportCapitalGains,
    MonthlyReportCapitalGainsRow,
    MonthlyReportCashFlowCategory,
    MonthlyReportCashMovements,
    MonthlyReportDataQualityException,
    MonthlyReportFireProgress,
    MonthlyReportHouseholdCashFlow,
    MonthlyReportLiabilitiesDetail,
    MonthlyReportLiabilityRow,
    MonthlyReportOwnerDecision,
    MonthlyReportPerformanceDetail,
    MonthlyReportReturnFigure,
    MonthlyReportRiskAlert,
    MonthlyReportRiskDetail,
    MonthlyReportRiskPolicy,
} from './MonthlyFamilyOfficeReport.js';

export {
    createReconciliationViewModel,
    parseReconciliationViewModel,
    serializeReconciliationViewModel,
    validateReconciliationViewModel,
} from './ReconciliationViewModel.js';
export type {
    DuplicateCandidate,
    DuplicateCandidateOrigin,
    ReconciliationCashRow,
    ReconciliationCashRowStatus,
    ReconciliationConfidence,
    ReconciliationHoldingRow,
    ReconciliationHoldingRowStatus,
    ReconciliationMatchedPair,
    ReconciliationProvenanceInput,
    ReconciliationProvenanceLabel,
    ReconciliationProvenanceSourceKind,
    ReconciliationSectionStatus,
    ReconciliationViewFinding,
    ReconciliationViewModel,
    ReconciliationViewModelInput,
    ReconciliationViewStatus,
    ReconciliationViewSummary,
    StatementSectionStatus,
} from './ReconciliationViewModel.js';

export {
    PRINT_REPORT_DATA_LABELS,
    PRINT_REPORT_PACK_CSS,
    PRINT_REPORT_PACK_VERSION,
    createPrintReportPack,
    createPrintReportPackManifest,
    renderPrintReportPackHtml,
    validatePrintReportPack,
} from './PrintReportPack.js';
export type {
    PrintReportDataLabel,
    PrintReportPack,
    PrintReportPackInput,
    PrintReportPackManifest,
    PrintReportPackSection,
    PrintReportPackSectionInput,
} from './PrintReportPack.js';

export {
    PROTECTION_PRINT_DISCLOSURES,
    PROTECTION_PRINT_SECTION_ID,
    PROTECTION_PRINT_SECTION_TITLE,
    PROTECTION_PRINT_SOURCE_LABEL,
    buildProtectionCoveragePrintSection,
    deriveProtectionPrintDataLabel,
    renderProtectionCoverageHtml,
} from './ProtectionCoveragePrintSection.js';
export type { ProtectionCoveragePrintSectionOptions } from './ProtectionCoveragePrintSection.js';

export {
    CONTEXT_PACK_BRIDGE_RECORDS_SCHEMA_VERSION,
    CONTEXT_PACK_EXPORT_DISABLED_MESSAGE,
    CONTEXT_PACK_EXPORT_ENABLEMENT_SCHEMA_VERSION,
    CONTEXT_PACK_DISCLOSURES,
    CONTEXT_PACK_IMPORT_ITEM_KINDS,
    CONTEXT_PACK_IMPORT_ORIGIN,
    CONTEXT_PACK_REPLY_INSTRUCTIONS,
    CONTEXT_PACK_SCHEMA_VERSION,
    CONTEXT_PACK_SHARE_LOG_SCHEMA_VERSION,
    CONTEXT_PACK_TEMPLATES,
    CONTEXT_PACK_TIER,
    MAX_CONTEXT_PACK_ENABLEMENT_ACTIONS,
    MAX_CONTEXT_PACK_IMPORT_ITEMS,
    MAX_CONTEXT_PACK_INBOX_RECORDS,
    MAX_CONTEXT_PACK_REPLY_BYTES,
    MAX_CONTEXT_PACK_SHARE_LOG_ENTRIES,
    assertContextPackExportEnabled,
    contextPackBandLabels,
    contextPackCanonicalJson,
    contextPackJsonHasDuplicateKeys,
    contextPackSha256Hex,
    createContextPackPreview,
    decideContextPackInboxRecord,
    emptyContextPackBridgeRecords,
    emptyContextPackExportEnablement,
    exportContextPackPreview,
    isContextPackExportEnabled,
    recordContextPackExportEnablementAction,
    recordContextPackImport,
    scanContextPackNeverLeaves,
    validateContextPack,
    validateContextPackBridgeRecords,
    validateContextPackExportEnablement,
    validateContextPackReply,
    validateContextPackShareLog,
} from './ContextPackBridge.js';
export type {
    ContextPack,
    ContextPackBridgeRecords,
    ContextPackExportConsent,
    ContextPackExportEnablement,
    ContextPackExportEnablementAction,
    ContextPackExportEnablementActionKind,
    ContextPackField,
    ContextPackFieldDefinition,
    ContextPackFieldInput,
    ContextPackFieldKind,
    ContextPackGenerationInput,
    ContextPackImportItem,
    ContextPackImportItemKind,
    ContextPackImportValidation,
    ContextPackInboxRecord,
    ContextPackPreview,
    ContextPackRedactionReport,
    ContextPackShareLogEntry,
    ContextPackTemplate,
    ContextPackTemplateId,
    ContextPackWithheldField,
} from './ContextPackBridge.js';
