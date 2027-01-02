/**
 * =====================================================================
export {
 * PFO OS
 * Personal Family Office Operating System
 * ----------------------------------------------------------------------------
 * Package: @pfo/calculators
 * Description: Public entry point for deterministic financial calculators.
 * =====================================================================
export {
 */

export { calculateCagr } from './Cagr.js';
export type { CagrInput } from './Cagr.js';

export {
    MAX_COMPOUND_GROWTH_SCHEDULE_PERIODS,
    projectCompoundGrowth,
    projectCompoundGrowthSchedule,
} from './CompoundGrowth.js';
export type {
    CompoundGrowthInput,
    CompoundGrowthScheduleRow,
    ContributionTiming,
} from './CompoundGrowth.js';

export { calculateFireReadiness } from './FireReadiness.js';
export type { FireReadinessInput, FireReadinessResult } from './FireReadiness.js';

export { compareFireReadinessScenarios } from './FireScenarioComparison.js';
export type {
    FireReadinessScenario,
    FireReadinessScenarioResult,
} from './FireScenarioComparison.js';

export { calculateRequiredFireContribution } from './RequiredFireContribution.js';
export type {
    RequiredFireContributionInput,
    RequiredFireContributionResult,
} from './RequiredFireContribution.js';

export {
    simulateFireLifecycle,
    requiredMonthlyContributionForFire,
    fireSensitivityTable,
    compareFireSimulationScenarios,
    simulateFireMonteCarlo,
    validateFireSimulationInput,
    FIRE_SIMULATION_DISCLAIMER,
} from './FireSimulator.js';
export type {
    FireEventKind,
    FireSimulationEvent,
    FireSimulationInput,
    FireSimulationResult,
    FireSimulationYearRow,
    FireSensitivityRow,
    FireMonteCarloResult,
} from './FireSimulator.js';

export {
    MAX_SCENARIO_LAB_BASE_EVENTS,
    MAX_SCENARIO_LAB_CHANGES_PER_SCENARIO,
    MAX_SCENARIO_LAB_GENERATED_EVENTS_PER_SCENARIO,
    MAX_SCENARIO_LAB_SCENARIOS,
    SCENARIO_LAB_DISCLAIMER,
    applyScenarioLabChanges,
    compareScenarioLabScenarios,
} from './ScenarioLab.js';
export type {
    ScenarioLabAssumptionChange,
    ScenarioLabCashflowSummary,
    ScenarioLabChange,
    ScenarioLabColumn,
    ScenarioLabContributionChange,
    ScenarioLabDelta,
    ScenarioLabFireColumn,
    ScenarioLabFireSummary,
    ScenarioLabIncomeInterruptionChange,
    ScenarioLabLoanColumn,
    ScenarioLabLoanPrepaymentVsInvestChange,
    ScenarioLabMajorExpenseChange,
    ScenarioLabRequest,
    ScenarioLabResult,
    ScenarioLabRetirementAgeChange,
    ScenarioLabScenario,
    ScenarioLabUnchangedChange,
} from './ScenarioLab.js';

export { calculateXirr } from './Xirr.js';
export { analyzeInvestmentPerformanceMath } from './InvestmentPerformanceMath.js';
export type {
    InvestmentPerformanceMathInput,
    InvestmentPerformanceMathResult,
} from './InvestmentPerformanceMath.js';
export type { XirrCashFlow } from './Xirr.js';

export { calculateNetWorth } from './NetWorth.js';
export type { NetWorthInput, NetWorthResult } from './NetWorth.js';

export { calculateAssetAllocation } from './AssetAllocation.js';
export type {
    AssetAllocationCategory,
    AssetAllocationInput,
    AssetAllocationResult,
} from './AssetAllocation.js';

export type { FinancialPosition, FinancialPositionContext } from './FinancialPosition.js';

export { calculateGoalProgress } from './GoalProgress.js';
export type { GoalProgressInput, GoalProgressResult } from './GoalProgress.js';

export { GOAL_EARMARKING_ASSUMPTIONS, analyzeGoalEarmarking } from './GoalEarmarking.js';
export type {
    AssetEarmark,
    AssetEarmarkingAnalysis,
    CashflowAllocation,
    ContributionEarmark,
    EarmarkableAsset,
    EarmarkingGoal,
    GoalEarmarkDetail,
    GoalEarmarkingAnalysis,
    GoalEarmarkingConflict,
    GoalEarmarkingConflictKind,
    GoalEarmarkingInput,
    GoalFundingAnalysis,
    GoalFundingStatus,
} from './GoalEarmarking.js';

export {
    MAX_PLANNING_MONTHS,
    PLANNING_GOAL_PRIORITIES,
    analyzeEmergencyReserve,
    analyzePlanningSensitivity,
    analyzeRetirementAges,
    calculatePlanningSavingsRate,
    compareDebtVsInvesting,
    inflationAdjustedTargetPaise,
    projectPlanningGoal,
    requiredMonthlyContributionForGoal,
    wholeMonthsBetween,
} from './FinancialPlanning.js';
export type {
    DebtVsInvestingComparison,
    EmergencyReserveAnalysis,
    PlanningGoal,
    PlanningGoalPriority,
    PlanningGoalProjection,
    PlanningGoalProjectionRow,
    PlanningSavingsRate,
    PlanningSensitivityAnalysis,
    PlanningSensitivityScenario,
    RetirementAgeRow,
} from './FinancialPlanning.js';

export { calculateLoanAmortization } from './LoanAmortization.js';
export { calculateLoanAmortizationMath } from './LoanAmortizationMath.js';
export type {
    LoanAmortizationMathInput,
    LoanAmortizationMathPayment,
    LoanAmortizationMathResult,
} from './LoanAmortizationMath.js';
export type {
    LoanAmortizationInput,
    LoanAmortizationPayment,
    LoanAmortizationResult,
} from './LoanAmortization.js';

export { estimateProgressiveTax } from './ProgressiveTax.js';
export { estimateProgressiveTaxMath } from './ProgressiveTaxMath.js';
export type { ProgressiveTaxMathBracket, ProgressiveTaxMathResult } from './ProgressiveTaxMath.js';
export type {
    ProgressiveTaxBracket,
    ProgressiveTaxEstimate,
    ProgressiveTaxEstimateInput,
} from './ProgressiveTax.js';

export { analyzeInvestmentDrawdownMath } from './InvestmentDrawdownMath.js';
export type {
    InvestmentDrawdownMathInput,
    InvestmentDrawdownMathResult,
    InvestmentDrawdownExternalFlow,
    InvestmentDrawdownObservation,
    InvestmentDrawdownObservationKind,
    InvestmentDrawdownPoint,
} from './InvestmentDrawdownMath.js';

export {
    RETURN_SERIES_RISK_METHODOLOGY,
    analyzeReturnSeriesRiskMath,
    annualRateToDailyRate,
    calculateTurnoverRatio,
    sampleStandardDeviation,
} from './RiskAdjustedMetrics.js';
export type {
    ReturnSeriesRiskMathInput,
    ReturnSeriesRiskMathResult,
} from './RiskAdjustedMetrics.js';

export {
    RETIREMENT_WITHDRAWAL_SIMULATION_DISCLAIMER,
    compareRetirementWithdrawalInflationScenarios,
    simulateRetirementWithdrawal,
    validateRetirementWithdrawalInput,
} from './FireWithdrawalSimulation.js';
export type {
    FireInflationScenario,
    FireInflationScenarioResult,
    RetirementWithdrawalInput,
    RetirementWithdrawalMode,
    RetirementWithdrawalResult,
    RetirementWithdrawalTiming,
    RetirementWithdrawalYearRow,
} from './FireWithdrawalSimulation.js';

export {
    COVERAGE_GAP_ASSUMPTIONS,
    COVERAGE_GAP_DISCLAIMER,
    COVERAGE_GAP_FORMULA,
    COVERAGE_GAP_HEALTH_FORMULA,
    COVERAGE_POLICY_STATUSES,
    COVERAGE_POLICY_TYPES,
    MAX_COVERAGE_GAP_EARMARKED_ASSETS,
    MAX_COVERAGE_GAP_INCOME_REPLACEMENT_YEARS,
    MAX_COVERAGE_GAP_POLICIES,
    analyzeCoverageGap,
    validateCoverageGapInput,
} from './CoverageGap.js';
export type {
    CoverageGapEarmarkedAssetInput,
    CoverageGapEarmarkedAssetResult,
    CoverageGapHealthResult,
    CoverageGapInput,
    CoverageGapInsuredLabelCover,
    CoverageGapMissingCode,
    CoverageGapMissingInput,
    CoverageGapNeedsLineKey,
    CoverageGapNeedsLineResult,
    CoverageGapNeedsLines,
    CoverageGapPolicyInput,
    CoverageGapPolicyResult,
    CoverageGapResult,
    CoveragePolicyStatus,
    CoveragePolicyType,
} from './CoverageGap.js';

export {
    MAX_OWNER_ASSUMPTION_HORIZON_MONTHS,
    MAX_OWNER_ASSUMPTION_RATE_BASIS_POINTS,
    OWNER_ASSUMPTION_LABEL,
    projectOwnerAssumptionWhatIf,
    validateOwnerAssumptionProjectionInput,
} from './OwnerAssumptionProjection.js';
export type {
    OwnerAssumptionContributionFrequency,
    OwnerAssumptionContributionTiming,
    OwnerAssumptionCreditingConvention,
    OwnerAssumptionOpeningBasis,
    OwnerAssumptionProjectionInput,
    OwnerAssumptionProjectionResult,
    OwnerAssumptionProjectionRow,
} from './OwnerAssumptionProjection.js';
