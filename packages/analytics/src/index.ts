/**
 * ============================================================================
 * PFO OS
 * Personal Family Office Operating System
 * ----------------------------------------------------------------------------
 * Package: @pfo/analytics
 * Description: Public entry point for the Financial Analytics package.
 * ============================================================================
 */

export {};
export {
    allocateBonusQuantityProRata,
    analyzeInvestmentLedger,
    analyzeInvestmentLedgerSeries,
    BONUS_DATE_INHERITANCE_ASSUMPTION,
    BONUS_ZERO_COST_BASIS_DISCLOSURE,
    InvestmentLedgerOversellError,
    partitionStoredCorporateActionsForAnalysis,
    resolveTradeCorrections,
    storedCorporateActionToLedgerAction,
} from './InvestmentLedgerAnalysis.js';
export type {
    CorporateActionDividendCredit,
    CorporateActionRightsEvent,
    CorporateActionRightsCashFlow,
    InvestmentCorporateAction,
    InvestmentLedgerAnalysisInput,
    InvestmentLedgerPosition,
    InvestmentLedgerSeriesInput,
    InvestmentValuationObservation,
    InvestmentValuationSourceType,
    PossibleDividendDoubleCount,
    ResolvedTradeCorrection,
    SymbolChangeContinuityEntry,
    UnappliedCorporateAction,
} from './InvestmentLedgerAnalysis.js';
export { analyzePortfolio } from './PortfolioAnalysis.js';
export type { PortfolioAnalysis, PortfolioAnalysisInput } from './PortfolioAnalysis.js';

export { calculateFinancialRatios } from './FinancialRatios.js';
export type { FinancialRatiosResult } from './FinancialRatios.js';

export { analyzeDiversification } from './DiversificationAnalysis.js';
export type { DiversificationAnalysisResult } from './DiversificationAnalysis.js';

export { analyzeReturnSeries } from './RiskAnalysis.js';
export {
    summarizePortfolioRisk,
    DEFAULT_PORTFOLIO_RISK_THRESHOLDS,
} from './PortfolioRiskSummary.js';
export type {
    PortfolioRiskHolding,
    PortfolioRiskInput,
    PortfolioRiskSummary,
    PortfolioRiskThresholds,
    PortfolioRiskWarning,
    RiskExposureRow,
} from './PortfolioRiskSummary.js';
export type { PeriodReturn, RiskAnalysisInput, RiskAnalysisResult } from './RiskAnalysis.js';

export { analyzeCashFlow } from './CashFlowAnalysis.js';
export type {
    CashFlowAnalysis,
    CashFlowAnalysisInput,
    CashFlowCategorySummary,
    CashFlowPeriodSummary,
    CashFlowTransaction,
    CashFlowTransactionType,
} from './CashFlowAnalysis.js';

export { analyzeGoalProgress } from './GoalProgressAnalysis.js';
export { analyzeBudgetVsActual, analyzeGoalPlans, forecastCashFlow } from './PlanningAnalysis.js';
export type {
    BudgetVsActualResult,
    CashFlowForecastResult,
    CashFlowRule,
    GoalPlan,
    GoalPlansResult,
} from './PlanningAnalysis.js';
export type { GoalProgressAnalysis, GoalProgressInput } from './GoalProgressAnalysis.js';

export { analyzeInvestmentPerformance } from './InvestmentPerformanceAnalysis.js';
export type {
    InvestmentCashFlow,
    InvestmentPerformanceAnalysis,
    InvestmentPerformanceInput,
} from './InvestmentPerformanceAnalysis.js';

export {
    analyzeFamilyWealth,
    FAMILY_WEALTH_ANALYSIS_VERSION,
    FAMILY_WEALTH_CASH_ASSET_CLASS,
    FAMILY_WEALTH_CHANGE_SINCE_PRIOR_NOTE,
    FAMILY_WEALTH_TOP_INSTRUMENT_COUNT,
    FAMILY_WEALTH_TOTAL_RETURN_ON_COST_NOTE,
    FAMILY_WEALTH_UNCLASSIFIED_ASSET_CLASS,
    FAMILY_WEALTH_XIRR_UNAVAILABLE_REASON,
} from './FamilyWealthAnalysis.js';
export type {
    FamilyWealthAccountResult,
    FamilyWealthAllocation,
    FamilyWealthAllocationRow,
    FamilyWealthAnalysis,
    FamilyWealthAnalysisInput,
    FamilyWealthCashInput,
    FamilyWealthChangeSincePrior,
    FamilyWealthDrillDownHolding,
    FamilyWealthFamilyResult,
    FamilyWealthHoldingInput,
    FamilyWealthInstrumentConcentration,
    FamilyWealthLiabilityInput,
    FamilyWealthLiabilityRow,
    FamilyWealthMemberResult,
    FamilyWealthMetric,
    FamilyWealthOwnershipSplit,
    FamilyWealthPerformance,
    FamilyWealthReconciliation,
    FamilyWealthReconciliationIdentity,
    FamilyWealthPriorSnapshot,
    FamilyWealthSectorConcentration,
} from './FamilyWealthAnalysis.js';
export {
    annotateFamilyNetWorth,
    annotatePortfolioSnapshotNetWorth,
    suppressedFamilyNetWorthProvenance,
} from './FamilyWealthProvenance.js';
export type { FamilyNetWorthProvenance } from './FamilyWealthProvenance.js';
export {
    analyzeConsolidatedFamilyWealth,
    summarizeLoanRepayment,
    CONSOLIDATED_FAMILY_WEALTH_VERSION,
} from './ConsolidatedFamilyWealthAnalysis.js';
export type {
    ConsolidatedDrillDownLine,
    ConsolidatedFamilyResult,
    ConsolidatedFamilyWealthAnalysis,
    ConsolidatedReconciliation,
    ConsolidatedReconciliationIdentity,
    ConsolidatedMemberResult,
    ConsolidatedOwnershipSplit,
    ConsolidatedOwnershipSplitEntry,
    LoanRepaymentSummary,
} from './ConsolidatedFamilyWealthAnalysis.js';

export { compareToBenchmark } from './BenchmarkComparison.js';
export type { BenchmarkComparison, BenchmarkComparisonInput } from './BenchmarkComparison.js';

export {
    buildPortfolioSnapshot,
    buildPortfolioSnapshotWithFamilyWealthInput,
    PORTFOLIO_SNAPSHOT_VERSION,
    validatePortfolioSnapshot,
} from './PortfolioSnapshot.js';
export type {
    PortfolioAllocation,
    PortfolioAllocationRow,
    PortfolioHistoryPoint,
    PortfolioIncomeHistoryRow,
    PortfolioInstitutionAllocation,
    PortfolioPerformanceHistory,
    PortfolioPerformanceHistoryRow,
    PortfolioSnapshot,
    PortfolioSnapshotCashInput,
    PortfolioSnapshotInput,
    PortfolioSnapshotInstrumentInput,
    PortfolioSnapshotLiabilityInput,
    PortfolioTransactionHistoryRow,
} from './PortfolioSnapshot.js';

export { analyzePortfolioPerformance } from './PortfolioPerformance.js';
export type {
    PortfolioPerformanceAnalysis,
    PortfolioPerformanceInput,
    PortfolioValuationEndpoints,
} from './PortfolioPerformance.js';

export { analyzeConsolidatedPerformance } from './ConsolidatedPerformance.js';
export type {
    CashFlowBasis,
    ConsolidatedPerformance,
    ConsolidatedPerformanceInput,
    ConsolidatedPerformanceWarning,
    ConsolidatedSnapshot,
    ExternalCashFlow,
    HistoricalValuationSnapshot,
    PerformanceBreakdownRow,
    ReturnFigure,
    ValuationQuality,
} from './ConsolidatedPerformance.js';

export { mapPortfolioPositions } from './PortfolioPositionMapper.js';
export type {
    PortfolioPositionSelection,
    PortfolioPositionSource,
} from './PortfolioPositionMapper.js';
export { analyzeTaxLots, ASSUMPTION_DEFAULT_TAX_RULE_SET } from './TaxLotAnalysis.js';
export type {
    TaxCurrencyGainsSummary,
    TaxDisposal,
    TaxGainsSummary,
    TaxHoldingClassification,
    TaxHoldingPeriodRule,
    TaxLot,
    TaxLotAnalysisInput,
    TaxLotHistoryEvent,
    TaxLotInstrumentRef,
    TaxDividendEvent,
    TaxLotReport,
    TaxLotSourceKind,
    TaxRightsEvent,
    TaxRuleSet,
    TaxUnrealizedLot,
} from './TaxLotAnalysis.js';

export {
    analyzeIlliquidAssets,
    ILLIQUID_ANALYSIS_VERSION,
    ILLIQUID_DEFAULT_STALE_AFTER_DAYS,
} from './IlliquidAssetAnalysis.js';
export type {
    IlliquidAnalysis,
    IlliquidAnalysisOptions,
    IlliquidAssetResult,
    IlliquidKindTotal,
    IlliquidLoanBalanceInput,
} from './IlliquidAssetAnalysis.js';

export {
    applyInstrumentClassificationsToRiskHoldings,
    ASSET_CLASS_TO_RISK_BUCKET,
    summarizeClassificationCoverage,
    toRiskHoldingClassification,
} from './InstrumentClassificationRisk.js';
export type {
    ClassifiableRiskHolding,
    ClassifiedRiskHoldings,
    ClassificationConflict,
    ClassificationCoverage,
    ClassificationCoverageHolding,
    DimensionCoverage,
    RiskClassificationBucket,
    RiskHoldingClassification,
} from './InstrumentClassificationRisk.js';

export { analyzePortfolioOverlap } from './PortfolioOverlapAnalysis.js';
export type {
    MultiPortfolioInstrument,
    OverlapCommonInstrument,
    OverlapHoldingInput,
    OverlapPortfolioInput,
    PortfolioOverlapAnalysis,
    PortfolioOverlapInput,
    PortfolioOverlapPair,
    PortfolioOverlapWarning,
} from './PortfolioOverlapAnalysis.js';
