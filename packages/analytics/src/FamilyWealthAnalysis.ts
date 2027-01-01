/**
 * Family-wealth analysis (Mission 6, Workflow C).
 *
 * One per-currency view over the whole family: members, institutions,
 * accounts, ledger-derived holdings, manually valued assets (PPF, NPS,
 * deposits, real estate), cash and liabilities — with ownership and
 * valuation provenance carried through every figure.
 *
 * The analysis takes already-computed per-holding figures as plain data
 * and adds no financial formula of its own beyond addition, the
 * net-gain identity and descriptive ratios. It performs no market-data
 * lookup, no FX conversion (one currency per analysis), no tax
 * calculation and no recommendation. Every figure that depends on a
 * valuation is suppressed (null with a reason) when any contributing
 * holding is unvalued or any account's cash is unavailable — no partial
 * total is ever substituted.
 *
 * Ownership and valuation are never merged into one unlabeled number:
 *
 * - Verified totals exclude manual estimates entirely. A separate
 *   "including estimates" total adds them and is labelled as including
 *   estimates in every view that carries it.
 * - Actual and beneficial ownership are reported as separate subtotals
 *   under `family.ownershipSplit`. A beneficial holding is real
 *   ownership, but it is never reported as if the member held legal
 *   title.
 * - Cost basis, realised P&L, dividends, interest, fees and taxes are
 *   transaction facts: they do not depend on a current valuation, so
 *   they are summed over all holdings regardless of basis. Unrealised
 *   P&L, net gain and total return on open cost do depend on valuation,
 *   so they are reported in a verified view and an including-estimates
 *   view, each suppressed when its inputs are incomplete.
 *
 * Not computed (explicitly unavailable, never invented):
 * - Family XIRR: it would require one combined dated investor
 *   cash-flow series across accounts, which the inputs do not carry.
 *   Per-account XIRR is computed where the caller supplies that
 *   account's dated cash-flow series.
 * - Family drawdown / time-weighted return: the inputs carry no dated
 *   series of family portfolio values. Total return on open cost (net
 *   gain divided by open cost basis) is reported instead and is
 *   labelled a descriptive ratio, not a time-weighted return.
 * - Change over time is a two-point comparison against an optional
 *   prior snapshot (prior as-of date and prior verified net worth), not
 *   a time series.
 *
 * Asset class and sector come only from the caller: a holding with no
 * supplied class falls in the `unclassified` bucket. Sector
 * concentration fails closed on unclassified value: a verified
 * holding with value > 0, no supplied sector and no explicit
 * sectorNotApplicable flag suppresses sector concentration with a
 * reason naming the unclassified value — shares over the classified
 * subset alone would overstate every sector. No class or sector is
 * inferred from an instrument id, name or type.
 */

import { Currency, Money } from '@pfo/models';
import type { FamilyAccount } from '@pfo/models';
import type { FamilyMember } from '@pfo/models';
import type { ManualAssetHolding } from '@pfo/models';
import type { OwnershipBasis, ValuationBasis } from '@pfo/models';

import { analyzeDiversification } from './DiversificationAnalysis.js';
import {
    analyzeInvestmentPerformance,
    type InvestmentCashFlow,
} from './InvestmentPerformanceAnalysis.js';
import { preferredSectorLabel, sectorIdentity } from './PortfolioRiskSummary.js';

export const FAMILY_WEALTH_ANALYSIS_VERSION = 'family-wealth-v1';
export const FAMILY_WEALTH_UNCLASSIFIED_ASSET_CLASS = 'unclassified';
export const FAMILY_WEALTH_CASH_ASSET_CLASS = 'cash';
export const FAMILY_WEALTH_TOP_INSTRUMENT_COUNT = 5;

export const FAMILY_WEALTH_XIRR_UNAVAILABLE_REASON =
    "Family XIRR is not computed: it would require one combined dated investor cash-flow series across accounts, which the inputs do not carry. Per-account XIRR values are shown in the account table where the caller supplies that account's dated cash-flow series.";
export const FAMILY_WEALTH_TOTAL_RETURN_ON_COST_NOTE =
    'Total return on open cost is net gain divided by open cost basis — a descriptive ratio, not a time-weighted return: the inputs carry no opening family value or dated value series.';
export const FAMILY_WEALTH_CHANGE_SINCE_PRIOR_NOTE =
    'Change since prior is a two-point comparison between the prior snapshot and this analysis; it is not a time series and says nothing about movement between the two dates.';

const FAMILY_WEALTH_LIMITATIONS: readonly string[] = [
    'Family wealth (Mission 6, Workflow C): one per-currency view over members, institutions, accounts, holdings, manually valued assets, cash and liabilities. Currencies are kept separate; no FX conversion is performed and no price is fetched or inferred.',
    'Verified totals exclude manual estimates entirely. "Including estimates" totals add manually estimated values and are labelled as including estimates wherever they appear; an estimate is never presented as a verified holding. Actual and beneficial ownership are reported as separate subtotals; a beneficial holding is never reported as if the member held legal title.',
    "A value-dependent figure (holdings value, unrealised P&L, net gain, total value, net worth, allocation, concentration) is suppressed for a member when any of that member's accounts is incomplete — an open holding without an eligible valuation, or cash that is unavailable or not supplied — and for the family when any member is incomplete. Cost basis, realised P&L, dividends, interest, fees and taxes are summed regardless, because they do not depend on valuation.",
    `${FAMILY_WEALTH_XIRR_UNAVAILABLE_REASON} ${FAMILY_WEALTH_TOTAL_RETURN_ON_COST_NOTE}`,
    'Asset-class allocation uses only caller-supplied classes. A holding with no supplied class is reported under "unclassified"; cash is reported under "cash". Sector concentration uses only caller-supplied sectors and fails closed: a verified value-bearing holding with no sector and no explicit sector-not-applicable flag suppresses it with a reason, rather than reporting classified-subset shares. No class or sector is inferred from an instrument id, name or type.',
    'Change since prior, when a prior snapshot is supplied, compares two as-of points only. Nothing here is a forecast, a tax calculation or a recommendation.',
];

/** A value-dependent metric: present exactly when no reason is recorded. */
export interface FamilyWealthMetric {
    readonly value: number | null;
    readonly unavailableReason: string | null;
}

export interface FamilyWealthHoldingInput {
    readonly accountId: string;
    readonly instrumentId: string;
    readonly instrumentName?: string;
    /** Caller-supplied asset class; absent means the holding is reported under "unclassified". Never inferred. */
    readonly assetClass?: string;
    /** Caller-supplied sector; absent means sector-unclassified. Never inferred. */
    readonly sector?: string;
    /**
     * Caller explicitly states sector does not apply (e.g. PPF, cash-like).
     * Never inferred: absent sector without this flag suppresses sector
     * concentration when the verified value is > 0. Not combinable with sector.
     */
    readonly sectorNotApplicable?: boolean;
    readonly quantity: number;
    readonly costBasisMinorUnits: number;
    /** Current value in minor units; null when the holding has no eligible valuation. */
    readonly valueMinorUnits: number | null;
    /** Unrealised P&L in minor units; null exactly when the holding has no eligible valuation. */
    readonly unrealizedPnlMinorUnits: number | null;
    readonly realizedPnlMinorUnits: number;
    readonly dividendIncomeMinorUnits: number;
    readonly interestIncomeMinorUnits: number;
    readonly feesMinorUnits: number;
    readonly taxesMinorUnits: number;
    readonly ownershipBasis: OwnershipBasis;
    readonly valuationBasis: ValuationBasis;
    /** True when the holding was valued at its latest fill price because no visible bar existed (paper only). */
    readonly valuedAtFillPrice?: boolean;
}

export interface FamilyWealthCashInput {
    readonly accountId: string;
    /** Cash in minor units; null when the account's cash is unavailable. */
    readonly cashMinorUnits: number | null;
}

export interface FamilyWealthLiabilityInput {
    readonly memberId: string;
    readonly description: string;
    readonly amountMinorUnits: number;
    readonly basis: ValuationBasis;
    /** Account the loan is recorded against, when known. Must reference a supplied account. */
    readonly accountId?: string;
    /** Institution the loan is with, when known (carried as recorded; no registry to check here). */
    readonly institutionId?: string;
}

/**
 * One recorded liability (loan) in the analysis drill-down. Rows
 * are carried unchanged from the liability inputs — identical rows
 * are two loans, never merged — and verified rows sum to
 * `family.liabilitiesVerifiedMinorUnits`, manual-estimate rows to
 * `family.liabilitiesEstimatedMinorUnits`, per member and family.
 */
export interface FamilyWealthLiabilityRow {
    readonly memberId: string;
    readonly memberName: string;
    readonly description: string;
    readonly amountMinorUnits: number;
    readonly basis: ValuationBasis;
    readonly accountId: string | null;
    readonly institutionId: string | null;
}

export interface FamilyWealthPriorSnapshot {
    readonly asOf: Date;
    readonly verifiedNetWorthMinorUnits: number;
}

export interface FamilyWealthAnalysisInput {
    readonly currency: Currency;
    readonly asOf: Date;
    readonly members: readonly FamilyMember[];
    readonly accounts: readonly FamilyAccount[];
    readonly holdings: readonly FamilyWealthHoldingInput[];
    readonly manualHoldings: readonly ManualAssetHolding[];
    /** One entry per account; an account with no entry has unavailable cash and suppresses value-dependent figures. */
    readonly cash: readonly FamilyWealthCashInput[];
    readonly liabilities?: readonly FamilyWealthLiabilityInput[];
    /** Dated investor cash-flow series per account, for per-account XIRR. Absent for an account means its XIRR is unavailable. */
    readonly accountCashFlows?: Readonly<Record<string, readonly InvestmentCashFlow[]>>;
    readonly priorSnapshot?: FamilyWealthPriorSnapshot;
}

export interface FamilyWealthMemberResult {
    readonly memberId: string;
    readonly memberName: string;
    readonly accountIds: readonly string[];
    readonly holdingsVerifiedValue: FamilyWealthMetric;
    readonly holdingsEstimatedValueMinorUnits: number;
    readonly holdingsEstimatedComplete: boolean;
    readonly holdingsEstimatedIncompleteReason: string | null;
    readonly manualAssetsVerifiedValueMinorUnits: number;
    readonly manualAssetsEstimatedValueMinorUnits: number;
    readonly cash: FamilyWealthMetric;
    readonly liabilitiesVerifiedMinorUnits: number;
    readonly liabilitiesEstimatedMinorUnits: number;
    readonly netWorthVerified: FamilyWealthMetric;
    readonly netWorthIncludingEstimates: FamilyWealthMetric;
    readonly dividendsMinorUnits: number;
    readonly interestMinorUnits: number;
    readonly costBasisMinorUnits: number;
    readonly realizedPnlMinorUnits: number;
    readonly incompleteReasons: readonly string[];
}

export interface FamilyWealthAccountResult {
    readonly accountId: string;
    readonly accountName: string;
    readonly memberId: string;
    readonly memberName: string;
    readonly institutionId: string;
    readonly ownershipBasis: OwnershipBasis;
    readonly holdingsVerifiedValue: FamilyWealthMetric;
    readonly holdingsEstimatedValueMinorUnits: number;
    readonly cash: FamilyWealthMetric;
    readonly costBasisMinorUnits: number;
    readonly realizedPnlMinorUnits: number;
    readonly unrealizedPnlVerified: FamilyWealthMetric;
    readonly dividendsMinorUnits: number;
    readonly interestMinorUnits: number;
    readonly feesMinorUnits: number;
    readonly taxesMinorUnits: number;
    /** Annualized money-weighted return as a decimal fraction; null with a reason when no dated cash-flow series was supplied. */
    readonly xirr: FamilyWealthMetric;
    readonly incompleteReasons: readonly string[];
}

export interface FamilyWealthOwnershipSplit {
    readonly holdingsVerifiedValue: FamilyWealthMetric;
    readonly manualAssetsVerifiedValueMinorUnits: number;
    readonly cash: FamilyWealthMetric;
    readonly assetsVerifiedTotal: FamilyWealthMetric;
    readonly holdingsEstimatedValueMinorUnits: number;
    readonly manualAssetsEstimatedValueMinorUnits: number;
}

export interface FamilyWealthFamilyResult {
    readonly holdingsVerifiedValue: FamilyWealthMetric;
    readonly holdingsEstimatedValueMinorUnits: number;
    readonly holdingsEstimatedComplete: boolean;
    readonly holdingsEstimatedIncompleteReason: string | null;
    readonly manualAssetsVerifiedValueMinorUnits: number;
    readonly manualAssetsEstimatedValueMinorUnits: number;
    readonly cash: FamilyWealthMetric;
    readonly liabilitiesVerifiedMinorUnits: number;
    readonly liabilitiesEstimatedMinorUnits: number;
    readonly netWorthVerified: FamilyWealthMetric;
    readonly netWorthIncludingEstimates: FamilyWealthMetric;
    readonly ownershipSplit: {
        readonly actual: FamilyWealthOwnershipSplit;
        readonly beneficial: FamilyWealthOwnershipSplit;
    };
    readonly incompleteReasons: readonly string[];
}

export interface FamilyWealthDrillDownHolding {
    readonly source: 'holding' | 'manual' | 'cash';
    readonly id: string;
    readonly label: string;
    readonly memberId: string | null;
    readonly accountId: string | null;
    readonly instrumentId: string | null;
    readonly assetClass: string;
    readonly sector: string | null;
    readonly valueMinorUnits: number;
    readonly valuationBasis: ValuationBasis;
    readonly ownershipBasis: OwnershipBasis | null;
}

export interface FamilyWealthAllocationRow {
    readonly assetClass: string;
    readonly valueMinorUnits: number;
    /** Fraction of the allocation total, from 0 through 1. */
    readonly weight: number;
    /** Holdings composing this row; their values sum to valueMinorUnits. */
    readonly holdings: readonly FamilyWealthDrillDownHolding[];
}

export interface FamilyWealthAllocation {
    readonly totalValueMinorUnits: number;
    readonly rows: readonly FamilyWealthAllocationRow[];
    readonly reconciliation: {
        readonly rowsValueMinorUnits: number;
        readonly holdingsValueMinorUnits: number;
        readonly differenceMinorUnits: number;
        readonly weightsSum: number;
        readonly identityHolds: boolean;
        /** Classification coverage: caller-supplied class vs unclassified bucket. */
        readonly classifiedValueMinorUnits: number;
        readonly unclassifiedValueMinorUnits: number;
        readonly unclassifiedShare: number;
    };
}

export interface FamilyWealthSectorConcentration {
    readonly sectors: readonly FamilyWealthAllocationRow[];
    /** Verified value with no sector (sector-not-applicable, plus zero-value unclassified). */
    readonly valueWithoutSectorMinorUnits: number;
    readonly sectorCount: number;
    /** Herfindahl–Hirschman Index over sector weights. */
    readonly concentrationIndex: number;
    readonly effectiveSectorCount: number;
    readonly largestSectorShare: number;
    readonly largestSector: string;
    /** Sector value + value without sector = verified holdings value. */
    readonly reconciliation: {
        readonly sectorValueMinorUnits: number;
        readonly valueWithoutSectorMinorUnits: number;
        readonly verifiedHoldingsValueMinorUnits: number;
        readonly differenceMinorUnits: number;
        readonly identityHolds: boolean;
    };
}

export interface FamilyWealthInstrumentConcentration {
    readonly topInstruments: ReadonlyArray<{
        readonly instrumentId: string;
        readonly instrumentName: string | null;
        readonly valueMinorUnits: number;
        readonly share: number;
        /** Per-account holdings composing this instrument total. */
        readonly holdings: readonly FamilyWealthDrillDownHolding[];
    }>;
    readonly instrumentCount: number;
    /** Sum of verified values over all instruments; the denominator of every top-instrument share. */
    readonly totalValueMinorUnits: number;
    /** Herfindahl–Hirschman Index over instrument weights. */
    readonly concentrationIndex: number;
    readonly effectiveInstrumentCount: number;
    readonly largestInstrumentShare: number;
}

export interface FamilyWealthPerformance {
    /** Open cost basis over all holdings (a transaction fact, not valuation-dependent). */
    readonly costBasisMinorUnits: number;
    readonly costBasisVerifiedMinorUnits: number;
    readonly realizedPnlMinorUnits: number;
    readonly unrealizedPnlVerified: FamilyWealthMetric;
    readonly unrealizedPnlIncludingEstimates: FamilyWealthMetric;
    readonly dividendsMinorUnits: number;
    readonly interestMinorUnits: number;
    readonly feesMinorUnits: number;
    readonly taxesMinorUnits: number;
    /** Realised + unrealised + dividends + interest − fees − taxes, over verified holdings for the unrealised part. */
    readonly netGainVerified: FamilyWealthMetric;
    readonly netGainIncludingEstimates: FamilyWealthMetric;
    /** Net gain divided by open cost basis — a descriptive ratio, not a time-weighted return. */
    readonly totalReturnOnOpenCostVerified: FamilyWealthMetric;
    readonly totalReturnOnOpenCostIncludingEstimates: FamilyWealthMetric;
    /** Always unavailable; see FAMILY_WEALTH_XIRR_UNAVAILABLE_REASON. */
    readonly xirr: FamilyWealthMetric;
}

export interface FamilyWealthChangeSincePrior {
    readonly priorAsOf: string;
    readonly priorVerifiedNetWorthMinorUnits: number;
    readonly verifiedNetWorthChangeMinorUnits: number;
    readonly verifiedNetWorthChangePercent: number | null;
    readonly verifiedNetWorthChangePercentUnavailableReason: string | null;
    readonly note: string;
}

export interface FamilyWealthReconciliationIdentity {
    readonly assetsMinorUnits: number | null;
    readonly liabilitiesMinorUnits: number;
    readonly netWorthMinorUnits: number | null;
    readonly differenceMinorUnits: number | null;
    /** Null when a component is unavailable; never asserted on partial data. */
    readonly identityHolds: boolean | null;
    readonly components: {
        readonly holdingsMinorUnits: number | null;
        readonly manualAssetsMinorUnits: number;
        readonly cashMinorUnits: number | null;
        readonly liabilitiesMinorUnits: number;
    };
}

export interface FamilyWealthReconciliation {
    readonly members: ReadonlyArray<{
        readonly memberId: string;
        readonly verified: FamilyWealthReconciliationIdentity;
        readonly includingEstimates: FamilyWealthReconciliationIdentity;
        readonly exceptions: readonly string[];
    }>;
    readonly family: {
        readonly verified: FamilyWealthReconciliationIdentity;
        readonly includingEstimates: FamilyWealthReconciliationIdentity;
        readonly memberSumVerifiedMinorUnits: number | null;
        readonly memberSumIncludingEstimatesMinorUnits: number | null;
        readonly memberSumEqualsFamily: boolean | null;
        readonly exceptions: readonly string[];
    };
}

export interface FamilyWealthAnalysis {
    readonly version: typeof FAMILY_WEALTH_ANALYSIS_VERSION;
    readonly currency: Currency;
    readonly asOf: string;
    readonly members: readonly FamilyWealthMemberResult[];
    readonly accounts: readonly FamilyWealthAccountResult[];
    /**
     * Per-loan liability drill-down reconciling to the member and
     * family liability totals. Optional only so analyses serialized
     * before the drill-down existed stay readable; analyses built
     * by `analyzeFamilyWealth` always carry it (empty when no
     * liabilities are recorded).
     */
    readonly liabilities?: readonly FamilyWealthLiabilityRow[];
    readonly family: FamilyWealthFamilyResult;
    readonly allocationVerified: FamilyWealthAllocation | null;
    readonly allocationVerifiedUnavailableReason: string | null;
    readonly allocationIncludingEstimates: FamilyWealthAllocation | null;
    readonly allocationIncludingEstimatesUnavailableReason: string | null;
    readonly sectorConcentration: FamilyWealthSectorConcentration | null;
    readonly sectorConcentrationUnavailableReason: string | null;
    readonly instrumentConcentration: FamilyWealthInstrumentConcentration | null;
    readonly instrumentConcentrationUnavailableReason: string | null;
    readonly reconciliation: FamilyWealthReconciliation;
    readonly performance: FamilyWealthPerformance;
    readonly income: {
        readonly dividendsMinorUnits: number;
        readonly interestMinorUnits: number;
        readonly totalMinorUnits: number;
    };
    readonly changeSincePrior: FamilyWealthChangeSincePrior | null;
    readonly changeSincePriorUnavailableReason: string | null;
    readonly limitations: readonly string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function rejectUnknownKeys(
    record: Record<string, unknown>,
    allowed: readonly string[],
    label: string,
): void {
    for (const key of Object.keys(record)) {
        if (!allowed.includes(key)) {
            throw new RangeError(
                `${label} has unknown field '${key}'; unknown fields are rejected rather than ignored.`,
            );
        }
    }
}

function requireNonEmptyString(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.trim() === '') {
        throw new RangeError(`${label} must be a non-empty string.`);
    }
    return value.trim();
}

function requireOptionalNonEmptyString(value: unknown, label: string): string | undefined {
    if (value === undefined) {
        return undefined;
    }
    return requireNonEmptyString(value, label);
}

/**
 * Sector labels are preserved exactly as supplied (WP30-02):
 * canonical identity is used for grouping/concentration only, and
 * validation must not rewrite the recorded spelling. Non-string or
 * blank input is rejected in this module's existing error style.
 */
function requireOptionalSectorLabel(value: unknown, label: string): string | undefined {
    if (value === undefined) {
        return undefined;
    }
    if (typeof value !== 'string' || value.trim() === '') {
        throw new RangeError(`${label} must be a non-empty string.`);
    }
    return value;
}

function requireOptionalBoolean(value: unknown, label: string): boolean | undefined {
    if (value === undefined) {
        return undefined;
    }
    if (typeof value !== 'boolean') {
        throw new RangeError(`${label} must be a boolean when provided.`);
    }
    return value;
}

function requireSafeInteger(value: unknown, label: string): number {
    if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
        throw new RangeError(`${label} must be a safe integer.`);
    }
    return value;
}

function requireNonNegativeSafeInteger(value: unknown, label: string): number {
    const checked = requireSafeInteger(value, label);
    if (checked < 0) {
        throw new RangeError(`${label} must not be negative.`);
    }
    return checked;
}

function requirePositiveFiniteNumber(value: unknown, label: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
        throw new RangeError(`${label} must be a positive finite number.`);
    }
    return value;
}

/** Reads an entity id string from untrusted input: an `Identifier` carries its id in `value`, and anything else is rejected. */
function requireEntityId(value: unknown, label: string): string {
    if (value === null || typeof value !== 'object') {
        throw new RangeError(`${label} must be an object.`);
    }
    const id = (value as Record<string, unknown>)['id'];
    if (id === null || typeof id !== 'object') {
        throw new RangeError(`${label} requires an id.`);
    }
    const text = (id as Record<string, unknown>)['value'];
    if (typeof text !== 'string' || text.trim() === '') {
        throw new RangeError(`${label} requires a non-empty id.`);
    }
    return text;
}

function requireValidDate(value: unknown, label: string): Date {
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
        throw new RangeError(`${label} must be a valid date.`);
    }
    return value;
}

function requireOwnership(value: unknown, label: string): OwnershipBasis {
    if (value !== 'actual' && value !== 'beneficial') {
        throw new RangeError(
            `${label} must be 'actual' or 'beneficial'; ownership basis is never defaulted.`,
        );
    }
    return value;
}

function requireValuation(value: unknown, label: string): ValuationBasis {
    if (value !== 'verified' && value !== 'manual-estimate') {
        throw new RangeError(
            `${label} must be 'verified' or 'manual-estimate'; valuation basis is never defaulted.`,
        );
    }
    return value;
}

function available(value: number): FamilyWealthMetric {
    return { value, unavailableReason: null };
}

function unavailable(reason: string): FamilyWealthMetric {
    return { value: null, unavailableReason: reason };
}

/** Sums metrics that must all be available; returns null with the joined reasons when any is not. */
function sumMetrics(metrics: readonly FamilyWealthMetric[], label: string): FamilyWealthMetric {
    const reasons: string[] = [];
    let total = 0;
    for (const item of metrics) {
        if (item.value === null) {
            reasons.push(item.unavailableReason ?? `${label} is unavailable.`);
        } else {
            total += item.value;
        }
    }
    if (reasons.length > 0) {
        return unavailable(`${label} is suppressed: ${reasons.join(' ')}`);
    }
    return available(total);
}

interface ValidatedHolding extends FamilyWealthHoldingInput {
    readonly accountId: string;
    readonly instrumentId: string;
}

function validateHolding(raw: unknown, index: number): ValidatedHolding {
    const label = `Holding ${String(index)}`;
    if (!isRecord(raw)) {
        throw new RangeError(`${label} must be an object.`);
    }
    rejectUnknownKeys(
        raw,
        [
            'accountId',
            'instrumentId',
            'instrumentName',
            'assetClass',
            'sector',
            'sectorNotApplicable',
            'quantity',
            'costBasisMinorUnits',
            'valueMinorUnits',
            'unrealizedPnlMinorUnits',
            'realizedPnlMinorUnits',
            'dividendIncomeMinorUnits',
            'interestIncomeMinorUnits',
            'feesMinorUnits',
            'taxesMinorUnits',
            'ownershipBasis',
            'valuationBasis',
            'valuedAtFillPrice',
        ],
        label,
    );
    const accountId = requireNonEmptyString(raw['accountId'], `${label} accountId`);
    const instrumentId = requireNonEmptyString(raw['instrumentId'], `${label} instrumentId`);
    const valueMinorUnits = raw['valueMinorUnits'];
    const unrealizedPnlMinorUnits = raw['unrealizedPnlMinorUnits'];
    if ((valueMinorUnits === null) !== (unrealizedPnlMinorUnits === null)) {
        throw new RangeError(
            `${label} value and unrealised P&L must agree: both present or both null (a holding without an eligible valuation has no unrealised P&L).`,
        );
    }
    if (valueMinorUnits !== null) {
        // A holding value is never negative (audit S4 finding 3); cash,
        // manual holdings and liabilities already refuse negatives.
        requireNonNegativeSafeInteger(valueMinorUnits, `${label} valueMinorUnits`);
    }
    if (unrealizedPnlMinorUnits !== null) {
        requireSafeInteger(unrealizedPnlMinorUnits, `${label} unrealizedPnlMinorUnits`);
    }
    const costBasisMinorUnits = requireNonNegativeSafeInteger(
        raw['costBasisMinorUnits'],
        `${label} costBasisMinorUnits`,
    );
    if (valueMinorUnits !== null && unrealizedPnlMinorUnits !== null) {
        const unrealizedPnl = unrealizedPnlMinorUnits as number;
        const expectedUnrealized = (valueMinorUnits as number) - costBasisMinorUnits;
        if (unrealizedPnl !== expectedUnrealized) {
            throw new RangeError(
                `${label} unrealised P&L (${String(unrealizedPnl)}) does not equal ` +
                    `value minus cost basis (${String(expectedUnrealized)}); ` +
                    'refusing an unreconciled holding.',
            );
        }
    }
    const instrumentName = requireOptionalNonEmptyString(
        raw['instrumentName'],
        `${label} instrumentName`,
    );
    const assetClass = requireOptionalNonEmptyString(raw['assetClass'], `${label} assetClass`);
    const sector = requireOptionalSectorLabel(raw['sector'], `${label} sector`);
    const sectorNotApplicable = requireOptionalBoolean(
        raw['sectorNotApplicable'],
        `${label} sectorNotApplicable`,
    );
    if (sector !== undefined && sectorNotApplicable === true) {
        throw new RangeError(
            `${label} supplies both a sector and sectorNotApplicable; the classification is ambiguous.`,
        );
    }
    const valuedAtFillPrice = requireOptionalBoolean(
        raw['valuedAtFillPrice'],
        `${label} valuedAtFillPrice`,
    );
    return {
        accountId,
        instrumentId,
        ...(instrumentName !== undefined ? { instrumentName } : {}),
        ...(assetClass !== undefined ? { assetClass } : {}),
        ...(sector !== undefined ? { sector } : {}),
        ...(sectorNotApplicable !== undefined ? { sectorNotApplicable } : {}),
        quantity: requirePositiveFiniteNumber(raw['quantity'], `${label} quantity`),
        costBasisMinorUnits,
        valueMinorUnits: valueMinorUnits as number | null,
        unrealizedPnlMinorUnits: unrealizedPnlMinorUnits as number | null,
        realizedPnlMinorUnits: requireSafeInteger(
            raw['realizedPnlMinorUnits'],
            `${label} realizedPnlMinorUnits`,
        ),
        dividendIncomeMinorUnits: requireNonNegativeSafeInteger(
            raw['dividendIncomeMinorUnits'],
            `${label} dividendIncomeMinorUnits`,
        ),
        interestIncomeMinorUnits: requireNonNegativeSafeInteger(
            raw['interestIncomeMinorUnits'],
            `${label} interestIncomeMinorUnits`,
        ),
        feesMinorUnits: requireNonNegativeSafeInteger(
            raw['feesMinorUnits'],
            `${label} feesMinorUnits`,
        ),
        taxesMinorUnits: requireNonNegativeSafeInteger(
            raw['taxesMinorUnits'],
            `${label} taxesMinorUnits`,
        ),
        ownershipBasis: requireOwnership(raw['ownershipBasis'], `${label} ownershipBasis`),
        valuationBasis: requireValuation(raw['valuationBasis'], `${label} valuationBasis`),
        ...(valuedAtFillPrice !== undefined ? { valuedAtFillPrice } : {}),
    };
}

function buildAllocation(
    entries: ReadonlyArray<{
        readonly assetClass: string;
        readonly valueMinorUnits: number;
        readonly holding: FamilyWealthDrillDownHolding;
    }>,
): FamilyWealthAllocation | null {
    let total = 0;
    const byClass = new Map<string, { value: number; holdings: FamilyWealthDrillDownHolding[] }>();
    for (const entry of entries) {
        total += entry.valueMinorUnits;
        const bucket = byClass.get(entry.assetClass) ?? { value: 0, holdings: [] };
        bucket.value += entry.valueMinorUnits;
        bucket.holdings.push(entry.holding);
        byClass.set(entry.assetClass, bucket);
    }
    if (total <= 0) {
        return null;
    }
    const rows = [...byClass.entries()]
        .filter(([, bucket]) => bucket.value !== 0)
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([assetClass, bucket]) => ({
            assetClass,
            valueMinorUnits: bucket.value,
            weight: bucket.value / total,
            holdings: [...bucket.holdings].sort(
                (a, b) => b.valueMinorUnits - a.valueMinorUnits || a.id.localeCompare(b.id),
            ),
        }));
    const rowsValue = rows.reduce((sum, row) => sum + row.valueMinorUnits, 0);
    const holdingsValue = rows.reduce(
        (sum, row) => sum + row.holdings.reduce((inner, h) => inner + h.valueMinorUnits, 0),
        0,
    );
    const weightsSum = rows.reduce((sum, row) => sum + row.weight, 0);
    const unclassifiedValue = byClass.get(FAMILY_WEALTH_UNCLASSIFIED_ASSET_CLASS)?.value ?? 0;
    return {
        totalValueMinorUnits: total,
        rows,
        reconciliation: {
            rowsValueMinorUnits: rowsValue,
            holdingsValueMinorUnits: holdingsValue,
            differenceMinorUnits: rowsValue - total,
            weightsSum,
            identityHolds:
                rowsValue === total && holdingsValue === total && Math.abs(weightsSum - 1) <= 1e-9,
            classifiedValueMinorUnits: total - unclassifiedValue,
            unclassifiedValueMinorUnits: unclassifiedValue,
            unclassifiedShare: unclassifiedValue / total,
        },
    };
}

/**
 * Herfindahl–Hirschman concentration over caller-supplied category
 * values, via the same `analyzeDiversification` used for asset
 * allocation. Amounts are converted from minor units to major units
 * for the `Money` values; the weights are the exact minor-unit
 * fractions, so the conversion cannot change the result.
 */
function concentrationFor(
    currency: Currency,
    entries: ReadonlyArray<{ readonly category: string; readonly valueMinorUnits: number }>,
): {
    readonly concentrationIndex: number;
    readonly effectiveCount: number;
    readonly largestShare: number;
} | null {
    const total = entries.reduce((sum, entry) => sum + entry.valueMinorUnits, 0);
    if (entries.length === 0 || total <= 0) {
        return null;
    }
    const allocation = {
        currency,
        totalValue: new Money(total / 100, currency),
        allocations: entries.map((entry) => ({
            category: entry.category,
            value: new Money(entry.valueMinorUnits / 100, currency),
            weight: entry.valueMinorUnits / total,
        })),
    };
    const result = analyzeDiversification(allocation);
    if (
        result.concentrationIndex === null ||
        result.effectiveCategoryCount === null ||
        result.largestCategoryShare === null
    ) {
        return null;
    }
    return {
        concentrationIndex: result.concentrationIndex,
        effectiveCount: result.effectiveCategoryCount,
        largestShare: result.largestCategoryShare,
    };
}

/**
 * Builds the family-wealth view. Throws `RangeError` for malformed
 * input; value-dependent figures are suppressed with reasons, never
 * estimated, when inputs are incomplete.
 */
export function analyzeFamilyWealth(input: FamilyWealthAnalysisInput): FamilyWealthAnalysis {
    if (!isRecord(input)) {
        throw new RangeError('Family wealth analysis input must be an object.');
    }
    rejectUnknownKeys(
        input,
        [
            'currency',
            'asOf',
            'members',
            'accounts',
            'holdings',
            'manualHoldings',
            'cash',
            'liabilities',
            'accountCashFlows',
            'priorSnapshot',
        ],
        'Family wealth analysis input',
    );
    const { currency } = input;
    if (!Object.values(Currency).includes(currency)) {
        throw new RangeError('Family wealth analysis requires a supported currency.');
    }
    const asOf = requireValidDate(input['asOf'], 'Family wealth analysis asOf');
    if (!Array.isArray(input['members'])) {
        throw new RangeError('Family wealth analysis members must be an array.');
    }
    if (!Array.isArray(input['accounts'])) {
        throw new RangeError('Family wealth analysis accounts must be an array.');
    }
    if (!Array.isArray(input['holdings'])) {
        throw new RangeError('Family wealth analysis holdings must be an array.');
    }
    if (!Array.isArray(input['manualHoldings'])) {
        throw new RangeError('Family wealth analysis manualHoldings must be an array.');
    }
    if (!Array.isArray(input['cash'])) {
        throw new RangeError('Family wealth analysis cash must be an array.');
    }

    // Members and accounts: registry identity, no balances here.
    const memberById = new Map<string, FamilyMember>();
    for (const [index, member] of input['members'].entries()) {
        if (member === null || typeof member !== 'object') {
            throw new RangeError(`Family wealth member ${String(index)} must be an object.`);
        }
        const id = requireEntityId(member, `Family wealth member ${String(index)}`);
        if (memberById.has(id)) {
            throw new RangeError(`Duplicate family member id '${id}'.`);
        }
        memberById.set(id, member as FamilyMember);
    }
    const accountById = new Map<string, FamilyAccount>();
    for (const [index, account] of input['accounts'].entries()) {
        if (account === null || typeof account !== 'object') {
            throw new RangeError(`Family wealth account ${String(index)} must be an object.`);
        }
        const typed = account as FamilyAccount;
        const id = requireEntityId(account, `Family wealth account ${String(index)}`);
        if (accountById.has(id)) {
            throw new RangeError(`Duplicate family account id '${id}'.`);
        }
        if (typeof typed.memberId !== 'string' || !memberById.has(typed.memberId)) {
            throw new RangeError(
                `Family wealth account '${id}' references unknown member '${typed.memberId}'.`,
            );
        }
        if (typeof typed.institutionId !== 'string' || typed.institutionId.trim() === '') {
            throw new RangeError(`Family wealth account '${id}' requires an institution id.`);
        }
        if (typed.currency !== currency) {
            throw new RangeError(
                `Family wealth account '${id}' currency must match the analysis currency; FX conversion is not performed.`,
            );
        }
        requireOwnership(typed.ownershipBasis, `Family wealth account '${id}' ownershipBasis`);
        if (typeof typed.fractionalSharesAllowed !== 'boolean') {
            throw new RangeError(
                `Family wealth account '${id}' fractionalSharesAllowed must be a boolean.`,
            );
        }
        accountById.set(id, typed);
    }

    const holdings = (input['holdings'] as readonly unknown[]).map((raw, index) =>
        validateHolding(raw, index),
    );
    for (const holding of holdings) {
        if (!accountById.has(holding.accountId)) {
            throw new RangeError(
                `Holding for instrument '${holding.instrumentId}' references unknown account '${holding.accountId}'.`,
            );
        }
    }

    const seenManualHoldingIds = new Set<string>();
    const manualHoldings: Array<{
        readonly id: string;
        readonly memberId: string;
        readonly accountId: string | undefined;
        readonly assetClass: string;
        readonly valueMinorUnits: number;
        readonly ownershipBasis: OwnershipBasis;
        readonly valuationBasis: ValuationBasis;
        readonly asOf: Date;
    }> = (input['manualHoldings'] as readonly unknown[]).map((raw, index) => {
        const label = `Manual holding ${String(index)}`;
        if (raw === null || typeof raw !== 'object') {
            throw new RangeError(`${label} must be an object.`);
        }
        const typed = raw as ManualAssetHolding;
        const manualId =
            typeof (typed.id as unknown) === 'string'
                ? (typed.id as unknown as string).trim()
                : typeof typed.id.toString === 'function'
                  ? typed.id.toString().trim()
                  : '';
        if (manualId === '') {
            throw new RangeError(`${label} requires a non-empty id.`);
        }
        if (seenManualHoldingIds.has(manualId)) {
            throw new RangeError(
                `Duplicate manual holding id '${manualId}'; refusing to double-count it.`,
            );
        }
        seenManualHoldingIds.add(manualId);
        if (typeof typed.memberId !== 'string' || !memberById.has(typed.memberId)) {
            throw new RangeError(`${label} references unknown member '${typed.memberId}'.`);
        }
        if (typed.accountId !== undefined && !accountById.has(typed.accountId)) {
            throw new RangeError(`${label} references unknown account '${typed.accountId}'.`);
        }
        const asOfDate = requireValidDate(typed.asOf, `${label} asOf`);
        if (asOfDate.getTime() > asOf.getTime()) {
            throw new RangeError(`${label} is valued after the analysis as-of date.`);
        }
        return {
            id: manualId,
            memberId: typed.memberId,
            accountId: typed.accountId,
            assetClass: requireNonEmptyString(typed.assetClass, `${label} assetClass`),
            valueMinorUnits: requireNonNegativeSafeInteger(
                typed.valueMinorUnits,
                `${label} valueMinorUnits`,
            ),
            ownershipBasis: requireOwnership(typed.ownershipBasis, `${label} ownershipBasis`),
            valuationBasis: requireValuation(typed.valuationBasis, `${label} valuationBasis`),
            asOf: asOfDate,
        };
    });

    const cashByAccount = new Map<string, number | null>();
    for (const [index, raw] of (input['cash'] as readonly unknown[]).entries()) {
        const label = `Cash entry ${String(index)}`;
        if (!isRecord(raw)) {
            throw new RangeError(`${label} must be an object.`);
        }
        rejectUnknownKeys(raw, ['accountId', 'cashMinorUnits'], label);
        const accountId = requireNonEmptyString(raw['accountId'], `${label} accountId`);
        if (!accountById.has(accountId)) {
            throw new RangeError(`${label} references unknown account '${accountId}'.`);
        }
        if (cashByAccount.has(accountId)) {
            throw new RangeError(`Duplicate cash entry for account '${accountId}'.`);
        }
        const cash = raw['cashMinorUnits'];
        if (cash !== null) {
            requireNonNegativeSafeInteger(cash, `${label} cashMinorUnits`);
        }
        cashByAccount.set(accountId, cash as number | null);
    }

    const liabilities = ((input['liabilities'] ?? []) as readonly unknown[]).map((raw, index) => {
        const label = `Liability ${String(index)}`;
        if (!isRecord(raw)) {
            throw new RangeError(`${label} must be an object.`);
        }
        rejectUnknownKeys(
            raw,
            ['memberId', 'description', 'amountMinorUnits', 'basis', 'accountId', 'institutionId'],
            label,
        );
        const memberId = requireNonEmptyString(raw['memberId'], `${label} memberId`);
        if (!memberById.has(memberId)) {
            throw new RangeError(`${label} references unknown member '${memberId}'.`);
        }
        const accountId = requireOptionalNonEmptyString(raw['accountId'], `${label} accountId`);
        if (accountId !== undefined && !accountById.has(accountId)) {
            throw new RangeError(`${label} references unknown account '${accountId}'.`);
        }
        const institutionId = requireOptionalNonEmptyString(
            raw['institutionId'],
            `${label} institutionId`,
        );
        return {
            memberId,
            description: requireNonEmptyString(raw['description'], `${label} description`),
            amountMinorUnits: requireNonNegativeSafeInteger(
                raw['amountMinorUnits'],
                `${label} amountMinorUnits`,
            ),
            basis: requireValuation(raw['basis'], `${label} basis`),
            ...(accountId === undefined ? {} : { accountId }),
            ...(institutionId === undefined ? {} : { institutionId }),
        };
    });

    let priorSnapshot: FamilyWealthPriorSnapshot | undefined;
    if (input['priorSnapshot'] !== undefined) {
        const raw = input['priorSnapshot'];
        if (!isRecord(raw)) {
            throw new RangeError('Family wealth prior snapshot must be an object.');
        }
        rejectUnknownKeys(
            raw,
            ['asOf', 'verifiedNetWorthMinorUnits'],
            'Family wealth prior snapshot',
        );
        const priorAsOf = requireValidDate(raw['asOf'], 'Family wealth prior snapshot asOf');
        if (priorAsOf.getTime() >= asOf.getTime()) {
            throw new RangeError(
                'Family wealth prior snapshot as-of must be before the analysis as-of date.',
            );
        }
        priorSnapshot = {
            asOf: priorAsOf,
            verifiedNetWorthMinorUnits: requireSafeInteger(
                raw['verifiedNetWorthMinorUnits'],
                'Family wealth prior snapshot verifiedNetWorthMinorUnits',
            ),
        };
    }

    const accountCashFlows = input['accountCashFlows'];
    if (accountCashFlows !== undefined) {
        if (!isRecord(accountCashFlows)) {
            throw new RangeError(
                'Family wealth accountCashFlows must be an object keyed by account id.',
            );
        }
        for (const accountId of Object.keys(accountCashFlows)) {
            if (!accountById.has(accountId)) {
                throw new RangeError(
                    `Family wealth accountCashFlows references unknown account '${accountId}'.`,
                );
            }
            if (!Array.isArray(accountCashFlows[accountId])) {
                throw new RangeError(
                    `Family wealth accountCashFlows for account '${accountId}' must be an array.`,
                );
            }
        }
    }

    // Per-account aggregation.
    const holdingsByAccount = new Map<string, ValidatedHolding[]>();
    for (const holding of holdings) {
        const list = holdingsByAccount.get(holding.accountId) ?? [];
        list.push(holding);
        holdingsByAccount.set(holding.accountId, list);
    }

    interface AccountAggregate {
        readonly holdingsVerifiedValue: FamilyWealthMetric;
        readonly holdingsEstimatedValueMinorUnits: number;
        readonly holdingsEstimatedComplete: boolean;
        readonly holdingsEstimatedIncompleteReason: string | null;
        readonly cash: FamilyWealthMetric;
        readonly costBasisMinorUnits: number;
        readonly costBasisVerifiedMinorUnits: number;
        readonly realizedPnlMinorUnits: number;
        readonly unrealizedPnlVerified: FamilyWealthMetric;
        readonly unrealizedPnlIncludingEstimates: FamilyWealthMetric;
        readonly dividendsMinorUnits: number;
        readonly interestMinorUnits: number;
        readonly feesMinorUnits: number;
        readonly taxesMinorUnits: number;
        readonly xirr: FamilyWealthMetric;
        readonly incompleteReasons: readonly string[];
    }

    const accountAggregates = new Map<string, AccountAggregate>();
    for (const account of accountById.values()) {
        const accountId = account.id.toString();
        const accountHoldings = holdingsByAccount.get(accountId) ?? [];
        const reasons: string[] = [];

        let verifiedValue = 0;
        let verifiedUnrealized = 0;
        let estimatedValue = 0;
        let estimatedComplete = true;
        let estimatedIncompleteReason: string | null = null;
        let verifiedComplete = true;
        const unvaluedVerifiedInstruments: string[] = [];
        let costBasis = 0;
        let costBasisVerified = 0;
        let realized = 0;
        let unrealizedAll = 0;
        let allValued = true;
        let dividends = 0;
        let interest = 0;
        let fees = 0;
        let taxes = 0;

        for (const holding of accountHoldings) {
            costBasis += holding.costBasisMinorUnits;
            realized += holding.realizedPnlMinorUnits;
            dividends += holding.dividendIncomeMinorUnits;
            interest += holding.interestIncomeMinorUnits;
            fees += holding.feesMinorUnits;
            taxes += holding.taxesMinorUnits;
            if (holding.valueMinorUnits === null || holding.unrealizedPnlMinorUnits === null) {
                allValued = false;
                if (holding.valuationBasis === 'verified') {
                    verifiedComplete = false;
                    unvaluedVerifiedInstruments.push(holding.instrumentId);
                    reasons.push(
                        `Holding '${holding.instrumentId}' in account '${accountId}' has no eligible valuation, so verified value-dependent figures are suppressed for this account.`,
                    );
                } else {
                    estimatedComplete = false;
                    estimatedIncompleteReason = `An estimated holding '${holding.instrumentId}' in account '${accountId}' has no value, so estimated totals for this account are incomplete.`;
                }
                continue;
            }
            unrealizedAll += holding.unrealizedPnlMinorUnits;
            if (holding.valuationBasis === 'verified') {
                verifiedValue += holding.valueMinorUnits;
                verifiedUnrealized += holding.unrealizedPnlMinorUnits;
                costBasisVerified += holding.costBasisMinorUnits;
            } else {
                estimatedValue += holding.valueMinorUnits;
            }
        }

        let cash: FamilyWealthMetric;
        if (!cashByAccount.has(accountId)) {
            cash = unavailable(
                `Account '${accountId}' has no cash entry, so cash is unavailable and value-dependent figures are suppressed for this account.`,
            );
            reasons.push(`Account '${accountId}' has no cash entry, so its cash is unavailable.`);
        } else {
            const cashValue = cashByAccount.get(accountId);
            if (cashValue === undefined) {
                throw new RangeError(`Account '${accountId}' has no cash entry.`);
            }
            cash =
                cashValue === null
                    ? unavailable(
                          `Account '${accountId}' cash is unavailable, so value-dependent figures are suppressed for this account.`,
                      )
                    : available(cashValue);
            if (cashValue === null) {
                reasons.push(`Account '${accountId}' cash is unavailable.`);
            }
        }

        const holdingsVerifiedValue = verifiedComplete
            ? available(verifiedValue)
            : unavailable(
                  `Verified holdings value for account '${accountId}' is suppressed: ${unvaluedVerifiedInstruments.map((instrumentId) => `holding '${instrumentId}' has no eligible valuation`).join('; ')}.`,
              );
        const unrealizedPnlVerified = verifiedComplete
            ? available(verifiedUnrealized)
            : unavailable(
                  `Unrealised P&L for account '${accountId}' is suppressed: a verified holding has no eligible valuation.`,
              );
        const unrealizedPnlIncludingEstimates = allValued
            ? available(unrealizedAll)
            : unavailable(
                  `Unrealised P&L for account '${accountId}' is suppressed: an open holding has no eligible valuation.`,
              );

        let xirr: FamilyWealthMetric;
        const flows = accountCashFlows?.[accountId];
        if (flows === undefined) {
            xirr = unavailable(
                `No dated cash-flow series was supplied for account '${accountId}', so its XIRR is not computed.`,
            );
        } else {
            try {
                const result = analyzeInvestmentPerformance({ currency, cashFlows: flows });
                xirr = available(result.annualizedMoneyWeightedReturn);
            } catch (error) {
                xirr = unavailable(
                    `XIRR could not be computed for account '${accountId}': ${error instanceof Error ? error.message : 'unknown error'}.`,
                );
            }
        }

        accountAggregates.set(accountId, {
            holdingsVerifiedValue,
            holdingsEstimatedValueMinorUnits: estimatedValue,
            holdingsEstimatedComplete: estimatedComplete,
            holdingsEstimatedIncompleteReason: estimatedIncompleteReason,
            cash,
            costBasisMinorUnits: costBasis,
            costBasisVerifiedMinorUnits: costBasisVerified,
            realizedPnlMinorUnits: realized,
            unrealizedPnlVerified,
            unrealizedPnlIncludingEstimates,
            dividendsMinorUnits: dividends,
            interestMinorUnits: interest,
            feesMinorUnits: fees,
            taxesMinorUnits: taxes,
            xirr,
            incompleteReasons: reasons,
        });
    }

    // Per-account results.
    const accountResults: FamilyWealthAccountResult[] = [...accountById.values()]
        .sort((left, right) => left.id.toString().localeCompare(right.id.toString()))
        .map((account) => {
            const accountId = account.id.toString();
            const aggregate = accountAggregates.get(accountId) as AccountAggregate;
            const member = memberById.get(account.memberId) as FamilyMember;
            return {
                accountId,
                accountName: account.name,
                memberId: account.memberId,
                memberName: member.name,
                institutionId: account.institutionId,
                ownershipBasis: account.ownershipBasis,
                holdingsVerifiedValue: aggregate.holdingsVerifiedValue,
                holdingsEstimatedValueMinorUnits: aggregate.holdingsEstimatedValueMinorUnits,
                cash: aggregate.cash,
                costBasisMinorUnits: aggregate.costBasisMinorUnits,
                realizedPnlMinorUnits: aggregate.realizedPnlMinorUnits,
                unrealizedPnlVerified: aggregate.unrealizedPnlVerified,
                dividendsMinorUnits: aggregate.dividendsMinorUnits,
                interestMinorUnits: aggregate.interestMinorUnits,
                feesMinorUnits: aggregate.feesMinorUnits,
                taxesMinorUnits: aggregate.taxesMinorUnits,
                xirr: aggregate.xirr,
                incompleteReasons: aggregate.incompleteReasons,
            };
        });

    // Per-member aggregation.
    const manualByMember = new Map<string, typeof manualHoldings>();
    for (const holding of manualHoldings) {
        const list = manualByMember.get(holding.memberId) ?? [];
        list.push(holding);
        manualByMember.set(holding.memberId, list);
    }
    const liabilitiesByMember = new Map<string, typeof liabilities>();
    for (const liability of liabilities) {
        const list = liabilitiesByMember.get(liability.memberId) ?? [];
        list.push(liability);
        liabilitiesByMember.set(liability.memberId, list);
    }
    const accountsByMember = new Map<string, FamilyAccount[]>();
    for (const account of accountById.values()) {
        const list = accountsByMember.get(account.memberId) ?? [];
        list.push(account);
        accountsByMember.set(account.memberId, list);
    }

    const memberResults: FamilyWealthMemberResult[] = [...memberById.values()]
        .sort((left, right) => left.id.toString().localeCompare(right.id.toString()))
        .map((member) => {
            const memberId = member.id.toString();
            const memberAccounts = accountsByMember.get(memberId) ?? [];
            const aggregates = memberAccounts.map(
                (account) => accountAggregates.get(account.id.toString()) as AccountAggregate,
            );
            const reasons = aggregates.flatMap((aggregate) => aggregate.incompleteReasons);

            const holdingsVerifiedValue = sumMetrics(
                aggregates.map((aggregate) => aggregate.holdingsVerifiedValue),
                `Verified holdings value for member '${memberId}'`,
            );
            const cash = sumMetrics(
                aggregates.map((aggregate) => aggregate.cash),
                `Cash for member '${memberId}'`,
            );

            let manualVerified = 0;
            let manualEstimated = 0;
            for (const holding of manualByMember.get(memberId) ?? []) {
                if (holding.valuationBasis === 'verified') {
                    manualVerified += holding.valueMinorUnits;
                } else {
                    manualEstimated += holding.valueMinorUnits;
                }
            }
            let liabilitiesVerified = 0;
            let liabilitiesEstimated = 0;
            for (const liability of liabilitiesByMember.get(memberId) ?? []) {
                if (liability.basis === 'verified') {
                    liabilitiesVerified += liability.amountMinorUnits;
                } else {
                    liabilitiesEstimated += liability.amountMinorUnits;
                }
            }
            const holdingsEstimatedValueMinorUnits = aggregates.reduce(
                (sum, aggregate) => sum + aggregate.holdingsEstimatedValueMinorUnits,
                0,
            );
            const holdingsEstimatedComplete = aggregates.every(
                (aggregate) => aggregate.holdingsEstimatedComplete,
            );
            const holdingsEstimatedIncompleteReason =
                aggregates
                    .map((aggregate) => aggregate.holdingsEstimatedIncompleteReason)
                    .find((reason) => reason !== null) ?? null;

            const netWorthVerified = sumMetrics(
                [
                    holdingsVerifiedValue,
                    available(manualVerified),
                    cash,
                    available(-liabilitiesVerified),
                ],
                `Verified net worth for member '${memberId}'`,
            );
            const netWorthIncludingEstimates =
                netWorthVerified.value === null
                    ? unavailable(
                          `Net worth including estimates for member '${memberId}' is suppressed: ${netWorthVerified.unavailableReason ?? 'the verified net worth is unavailable.'}`,
                      )
                    : !holdingsEstimatedComplete
                      ? unavailable(
                            `Net worth including estimates for member '${memberId}' is suppressed: ${holdingsEstimatedIncompleteReason ?? 'an estimated holding has no value.'}`,
                        )
                      : available(
                            netWorthVerified.value +
                                holdingsEstimatedValueMinorUnits +
                                manualEstimated -
                                liabilitiesEstimated,
                        );

            return {
                memberId,
                memberName: member.name,
                accountIds: memberAccounts.map((account) => account.id.toString()).sort(),
                holdingsVerifiedValue,
                holdingsEstimatedValueMinorUnits,
                holdingsEstimatedComplete,
                holdingsEstimatedIncompleteReason,
                manualAssetsVerifiedValueMinorUnits: manualVerified,
                manualAssetsEstimatedValueMinorUnits: manualEstimated,
                cash,
                liabilitiesVerifiedMinorUnits: liabilitiesVerified,
                liabilitiesEstimatedMinorUnits: liabilitiesEstimated,
                netWorthVerified,
                netWorthIncludingEstimates,
                dividendsMinorUnits: aggregates.reduce(
                    (sum, aggregate) => sum + aggregate.dividendsMinorUnits,
                    0,
                ),
                interestMinorUnits: aggregates.reduce(
                    (sum, aggregate) => sum + aggregate.interestMinorUnits,
                    0,
                ),
                costBasisMinorUnits: aggregates.reduce(
                    (sum, aggregate) => sum + aggregate.costBasisMinorUnits,
                    0,
                ),
                realizedPnlMinorUnits: aggregates.reduce(
                    (sum, aggregate) => sum + aggregate.realizedPnlMinorUnits,
                    0,
                ),
                incompleteReasons: reasons,
            };
        });

    // Family aggregation.
    const familyHoldingsVerifiedValue = sumMetrics(
        memberResults.map((member) => member.holdingsVerifiedValue),
        'Family verified holdings value',
    );
    const familyCash = sumMetrics(
        memberResults.map((member) => member.cash),
        'Family cash',
    );
    const familyManualVerified = memberResults.reduce(
        (sum, member) => sum + member.manualAssetsVerifiedValueMinorUnits,
        0,
    );
    const familyManualEstimated = memberResults.reduce(
        (sum, member) => sum + member.manualAssetsEstimatedValueMinorUnits,
        0,
    );
    const familyHoldingsEstimated = memberResults.reduce(
        (sum, member) => sum + member.holdingsEstimatedValueMinorUnits,
        0,
    );
    const familyHoldingsEstimatedComplete = memberResults.every(
        (member) => member.holdingsEstimatedComplete,
    );
    const familyHoldingsEstimatedIncompleteReason =
        memberResults
            .map((member) => member.holdingsEstimatedIncompleteReason)
            .find((reason) => reason !== null) ?? null;
    const familyLiabilitiesVerified = memberResults.reduce(
        (sum, member) => sum + member.liabilitiesVerifiedMinorUnits,
        0,
    );
    const familyLiabilitiesEstimated = memberResults.reduce(
        (sum, member) => sum + member.liabilitiesEstimatedMinorUnits,
        0,
    );
    const familyNetWorthVerified = sumMetrics(
        [
            familyHoldingsVerifiedValue,
            available(familyManualVerified),
            familyCash,
            available(-familyLiabilitiesVerified),
        ],
        'Family verified net worth',
    );
    const familyNetWorthIncludingEstimates =
        familyNetWorthVerified.value === null
            ? unavailable(
                  `Family net worth including estimates is suppressed: ${familyNetWorthVerified.unavailableReason ?? 'the verified net worth is unavailable.'}`,
              )
            : !familyHoldingsEstimatedComplete
              ? unavailable(
                    `Family net worth including estimates is suppressed: ${familyHoldingsEstimatedIncompleteReason ?? 'an estimated holding has no value.'}`,
                )
              : available(
                    familyNetWorthVerified.value +
                        familyHoldingsEstimated +
                        familyManualEstimated -
                        familyLiabilitiesEstimated,
                );
    const familyIncompleteReasons = memberResults.flatMap((member) => member.incompleteReasons);

    // Ownership split: holdings by the holding's basis, manual assets by
    // the holding's basis, cash by the account's basis.
    function ownershipSplitFor(basis: OwnershipBasis): FamilyWealthOwnershipSplit {
        const holdingsMetrics: FamilyWealthMetric[] = [];
        const cashMetrics: FamilyWealthMetric[] = [];
        let manualVerified = 0;
        let manualEstimated = 0;
        let holdingsEstimated = 0;
        for (const account of accountById.values()) {
            const aggregate = accountAggregates.get(account.id.toString()) as AccountAggregate;
            const accountHoldings = holdingsByAccount.get(account.id.toString()) ?? [];
            const basisHoldings = accountHoldings.filter(
                (holding) => holding.ownershipBasis === basis,
            );
            if (basisHoldings.length > 0) {
                const verifiedSum = basisHoldings
                    .filter((holding) => holding.valuationBasis === 'verified')
                    .reduce((sum, holding) => sum + (holding.valueMinorUnits ?? 0), 0);
                const verifiedComplete = basisHoldings
                    .filter((holding) => holding.valuationBasis === 'verified')
                    .every((holding) => holding.valueMinorUnits !== null);
                holdingsMetrics.push(
                    verifiedComplete
                        ? available(verifiedSum)
                        : unavailable(
                              `Verified holdings value for ${basis} ownership is suppressed: a verified holding held ${basis} has no eligible valuation.`,
                          ),
                );
                holdingsEstimated += basisHoldings
                    .filter(
                        (holding) =>
                            holding.valuationBasis === 'manual-estimate' &&
                            holding.valueMinorUnits !== null,
                    )
                    .reduce((sum, holding) => sum + (holding.valueMinorUnits ?? 0), 0);
            }
            if (account.ownershipBasis === basis) {
                cashMetrics.push(aggregate.cash);
            }
        }
        for (const holding of manualHoldings) {
            if (holding.ownershipBasis === basis) {
                if (holding.valuationBasis === 'verified') {
                    manualVerified += holding.valueMinorUnits;
                } else {
                    manualEstimated += holding.valueMinorUnits;
                }
            }
        }
        const holdingsVerifiedValue = sumMetrics(
            holdingsMetrics,
            `Verified holdings value for ${basis} ownership`,
        );
        const cash = sumMetrics(cashMetrics, `Cash for ${basis} ownership`);
        const assetsVerifiedTotal = sumMetrics(
            [holdingsVerifiedValue, available(manualVerified), cash],
            `Verified assets total for ${basis} ownership`,
        );
        return {
            holdingsVerifiedValue,
            manualAssetsVerifiedValueMinorUnits: manualVerified,
            cash,
            assetsVerifiedTotal,
            holdingsEstimatedValueMinorUnits: holdingsEstimated,
            manualAssetsEstimatedValueMinorUnits: manualEstimated,
        };
    }

    const family: FamilyWealthFamilyResult = {
        holdingsVerifiedValue: familyHoldingsVerifiedValue,
        holdingsEstimatedValueMinorUnits: familyHoldingsEstimated,
        holdingsEstimatedComplete: familyHoldingsEstimatedComplete,
        holdingsEstimatedIncompleteReason: familyHoldingsEstimatedIncompleteReason,
        manualAssetsVerifiedValueMinorUnits: familyManualVerified,
        manualAssetsEstimatedValueMinorUnits: familyManualEstimated,
        cash: familyCash,
        liabilitiesVerifiedMinorUnits: familyLiabilitiesVerified,
        liabilitiesEstimatedMinorUnits: familyLiabilitiesEstimated,
        netWorthVerified: familyNetWorthVerified,
        netWorthIncludingEstimates: familyNetWorthIncludingEstimates,
        ownershipSplit: {
            actual: ownershipSplitFor('actual'),
            beneficial: ownershipSplitFor('beneficial'),
        },
        incompleteReasons: familyIncompleteReasons,
    };

    const memberIdForAccount = (accountId: string): string | null =>
        accountById.get(accountId)?.memberId ?? null;
    const holdingLine = (
        holding: (typeof holdings)[number],
        assetClass: string,
    ): FamilyWealthDrillDownHolding => ({
        source: 'holding',
        id: `${holding.accountId}|${holding.instrumentId}`,
        label: holding.instrumentName ?? holding.instrumentId,
        memberId: memberIdForAccount(holding.accountId),
        accountId: holding.accountId,
        instrumentId: holding.instrumentId,
        assetClass,
        sector: holding.sector ?? null,
        valueMinorUnits: holding.valueMinorUnits ?? 0,
        valuationBasis: holding.valuationBasis,
        ownershipBasis: holding.ownershipBasis,
    });

    // Asset allocation: verified view over verified holdings + verified
    // manual assets + cash; including-estimates view adds the estimates.
    let allocationVerified: FamilyWealthAllocation | null = null;
    let allocationVerifiedUnavailableReason: string | null = null;
    let allocationIncludingEstimates: FamilyWealthAllocation | null = null;
    let allocationIncludingEstimatesUnavailableReason: string | null = null;
    if (familyHoldingsVerifiedValue.value === null || familyCash.value === null) {
        const reason = `Asset allocation is suppressed: ${
            [familyHoldingsVerifiedValue.unavailableReason, familyCash.unavailableReason]
                .filter((part) => part !== null)
                .join(' ') || 'a contributing account is incomplete.'
        }`;
        allocationVerifiedUnavailableReason = reason;
        allocationIncludingEstimatesUnavailableReason = reason;
    } else {
        const verifiedEntries: Array<{
            assetClass: string;
            valueMinorUnits: number;
            holding: FamilyWealthDrillDownHolding;
        }> = [];
        for (const holding of holdings) {
            if (holding.valuationBasis === 'verified' && holding.valueMinorUnits !== null) {
                const assetClass = holding.assetClass ?? FAMILY_WEALTH_UNCLASSIFIED_ASSET_CLASS;
                verifiedEntries.push({
                    assetClass,
                    valueMinorUnits: holding.valueMinorUnits,
                    holding: holdingLine(holding, assetClass),
                });
            }
        }
        for (const holding of manualHoldings) {
            if (holding.valuationBasis === 'verified') {
                verifiedEntries.push({
                    assetClass: holding.assetClass,
                    valueMinorUnits: holding.valueMinorUnits,
                    holding: {
                        source: 'manual',
                        id: holding.id,
                        label: holding.id,
                        memberId: holding.memberId,
                        accountId: holding.accountId ?? null,
                        instrumentId: null,
                        assetClass: holding.assetClass,
                        sector: null,
                        valueMinorUnits: holding.valueMinorUnits,
                        valuationBasis: holding.valuationBasis,
                        ownershipBasis: holding.ownershipBasis,
                    },
                });
            }
        }
        for (const account of accountById.values()) {
            const accountId = account.id.toString();
            const cashValue = cashByAccount.get(accountId);
            if (cashValue === null || cashValue === undefined) {
                throw new RangeError(`Account '${accountId}' cash is unavailable.`);
            }
            verifiedEntries.push({
                assetClass: FAMILY_WEALTH_CASH_ASSET_CLASS,
                valueMinorUnits: cashValue,
                holding: {
                    source: 'cash',
                    id: `cash|${accountId}`,
                    label: `Cash · ${accountId}`,
                    memberId: memberIdForAccount(accountId),
                    accountId,
                    instrumentId: null,
                    assetClass: FAMILY_WEALTH_CASH_ASSET_CLASS,
                    sector: null,
                    valueMinorUnits: cashValue,
                    valuationBasis: 'verified',
                    ownershipBasis: account.ownershipBasis,
                },
            });
        }
        allocationVerified = buildAllocation(verifiedEntries);
        if (allocationVerified === null) {
            allocationVerifiedUnavailableReason =
                'Asset allocation is unavailable: the verified asset total is zero, so no weights can be computed.';
        }
        if (!familyHoldingsEstimatedComplete) {
            allocationIncludingEstimatesUnavailableReason = `Asset allocation including estimates is suppressed: ${familyHoldingsEstimatedIncompleteReason ?? 'an estimated holding has no value.'}`;
        } else {
            const includingEntries = [...verifiedEntries];
            for (const holding of holdings) {
                if (
                    holding.valuationBasis === 'manual-estimate' &&
                    holding.valueMinorUnits !== null
                ) {
                    const assetClass = holding.assetClass ?? FAMILY_WEALTH_UNCLASSIFIED_ASSET_CLASS;
                    includingEntries.push({
                        assetClass,
                        valueMinorUnits: holding.valueMinorUnits,
                        holding: holdingLine(holding, assetClass),
                    });
                }
            }
            for (const holding of manualHoldings) {
                if (holding.valuationBasis === 'manual-estimate') {
                    includingEntries.push({
                        assetClass: holding.assetClass,
                        valueMinorUnits: holding.valueMinorUnits,
                        holding: {
                            source: 'manual',
                            id: holding.id,
                            label: holding.id,
                            memberId: holding.memberId,
                            accountId: holding.accountId ?? null,
                            instrumentId: null,
                            assetClass: holding.assetClass,
                            sector: null,
                            valueMinorUnits: holding.valueMinorUnits,
                            valuationBasis: holding.valuationBasis,
                            ownershipBasis: holding.ownershipBasis,
                        },
                    });
                }
            }
            allocationIncludingEstimates = buildAllocation(includingEntries);
            if (allocationIncludingEstimates === null) {
                allocationIncludingEstimatesUnavailableReason =
                    'Asset allocation including estimates is unavailable: the asset total is zero, so no weights can be computed.';
            }
        }
    }

    // Sector concentration over verified holdings, fail-closed on
    // unclassified value (see header).
    let sectorConcentration: FamilyWealthSectorConcentration | null = null;
    let sectorConcentrationUnavailableReason: string | null = null;
    if (familyHoldingsVerifiedValue.value === null) {
        sectorConcentrationUnavailableReason = `Sector concentration is suppressed: ${familyHoldingsVerifiedValue.unavailableReason ?? 'verified holdings are incomplete.'}`;
    } else {
        // Sector identity is case-folded (A01-C04-03): 'Banking' and
        // ' banking ' are one sector, grouped under one deterministic
        // display spelling, so capitalisation cannot split
        // concentration. The explicit 'unclassified' marker (any
        // spelling) is unclassified, never a sector of its own.
        const bySector = new Map<string, number>();
        const sectorLabels = new Map<string, string>();
        const sectorHoldings = new Map<string, FamilyWealthDrillDownHolding[]>();
        let unclassifiedSectorValue = 0;
        let sectorNotApplicableValue = 0;
        const unclassifiedSectorInstruments: string[] = [];
        for (const holding of holdings) {
            if (holding.valuationBasis !== 'verified' || holding.valueMinorUnits === null) {
                continue;
            }
            const identity = holding.sector === undefined
                ? undefined
                : sectorIdentity(holding.sector);
            if (identity === undefined || identity === 'unclassified') {
                if (identity === undefined && holding.sectorNotApplicable === true) {
                    sectorNotApplicableValue += holding.valueMinorUnits;
                } else {
                    unclassifiedSectorValue += holding.valueMinorUnits;
                    if (holding.valueMinorUnits > 0) {
                        unclassifiedSectorInstruments.push(holding.instrumentId);
                    }
                }
            } else {
                const label = (holding.sector as string).trim().replace(/\s+/gu, ' ');
                const prior = sectorLabels.get(identity);
                sectorLabels.set(
                    identity,
                    prior === undefined ? label : preferredSectorLabel(prior, label),
                );
                bySector.set(
                    identity,
                    (bySector.get(identity) ?? 0) + holding.valueMinorUnits,
                );
                const lines = sectorHoldings.get(identity) ?? [];
                lines.push(
                    holdingLine(
                        holding,
                        holding.assetClass ?? FAMILY_WEALTH_UNCLASSIFIED_ASSET_CLASS,
                    ),
                );
                sectorHoldings.set(identity, lines);
            }
        }
        if (unclassifiedSectorInstruments.length > 0) {
            sectorConcentrationUnavailableReason =
                `Sector concentration is suppressed: ${String(unclassifiedSectorValue)} minor units ` +
                `across ${String(unclassifiedSectorInstruments.length)} verified holding(s) ` +
                `(${unclassifiedSectorInstruments.join(', ')}) have no caller-supplied sector ` +
                'and are not marked sector-not-applicable. Sector shares over the classified ' +
                'subset alone would overstate every sector, so no sector figure is formed; ' +
                'classify the holding(s) or mark sector not applicable explicitly.';
        } else if (bySector.size === 0) {
            sectorConcentrationUnavailableReason =
                'Sector concentration is not computed: no holding carries a sector.';
        } else {
            const entries = [...bySector.entries()].map(([identity, valueMinorUnits]) => ({
                category: sectorLabels.get(identity) ?? identity,
                identity,
                valueMinorUnits,
            }));
            const concentration = concentrationFor(currency, entries);
            if (concentration === null) {
                sectorConcentrationUnavailableReason =
                    'Sector concentration is unavailable: the sector-valued total is zero, so no weights can be computed.';
            } else {
                const total = entries.reduce((sum, entry) => sum + entry.valueMinorUnits, 0);
                const sectors = entries
                    .map((entry) => ({
                        assetClass: entry.category,
                        valueMinorUnits: entry.valueMinorUnits,
                        weight: entry.valueMinorUnits / total,
                        holdings: [...(sectorHoldings.get(entry.identity) ?? [])].sort(
                            (a, b) =>
                                b.valueMinorUnits - a.valueMinorUnits || a.id.localeCompare(b.id),
                        ),
                    }))
                    .sort(
                        (left, right) =>
                            right.valueMinorUnits - left.valueMinorUnits ||
                            left.assetClass.localeCompare(right.assetClass),
                    );
                const largestSectorRow = sectors[0];
                if (largestSectorRow === undefined) {
                    throw new RangeError('Sector concentration requires at least one sector.');
                }
                // Reconciliation keeps the identity sector + without
                // = verified total; "without" here is sector-not-
                // applicable value (plus any zero-value unclassified),
                // since value-bearing unclassified suppresses above.
                const valueWithoutSector = unclassifiedSectorValue + sectorNotApplicableValue;
                sectorConcentration = {
                    sectors,
                    valueWithoutSectorMinorUnits: valueWithoutSector,
                    sectorCount: entries.length,
                    concentrationIndex: concentration.concentrationIndex,
                    effectiveSectorCount: concentration.effectiveCount,
                    largestSectorShare: concentration.largestShare,
                    largestSector: largestSectorRow.assetClass,
                    reconciliation: {
                        sectorValueMinorUnits: total,
                        valueWithoutSectorMinorUnits: valueWithoutSector,
                        verifiedHoldingsValueMinorUnits: familyHoldingsVerifiedValue.value,
                        differenceMinorUnits:
                            total + valueWithoutSector - familyHoldingsVerifiedValue.value,
                        identityHolds:
                            total + valueWithoutSector === familyHoldingsVerifiedValue.value,
                    },
                };
            }
        }
    }

    // Instrument concentration over verified holdings, grouped by instrument.
    let instrumentConcentration: FamilyWealthInstrumentConcentration | null = null;
    let instrumentConcentrationUnavailableReason: string | null = null;
    if (familyHoldingsVerifiedValue.value === null) {
        instrumentConcentrationUnavailableReason = `Instrument concentration is suppressed: ${familyHoldingsVerifiedValue.unavailableReason ?? 'verified holdings are incomplete.'}`;
    } else {
        const byInstrument = new Map<
            string,
            { name: string | null; value: number; holdings: FamilyWealthDrillDownHolding[] }
        >();
        for (const holding of [...holdings].sort(
            (left, right) =>
                left.accountId.localeCompare(right.accountId) ||
                left.instrumentId.localeCompare(right.instrumentId),
        )) {
            if (holding.valuationBasis !== 'verified' || holding.valueMinorUnits === null) {
                continue;
            }
            const existing = byInstrument.get(holding.instrumentId);
            if (existing === undefined) {
                byInstrument.set(holding.instrumentId, {
                    name: holding.instrumentName ?? null,
                    value: holding.valueMinorUnits,
                    holdings: [
                        holdingLine(
                            holding,
                            holding.assetClass ?? FAMILY_WEALTH_UNCLASSIFIED_ASSET_CLASS,
                        ),
                    ],
                });
            } else {
                existing.value += holding.valueMinorUnits;
                existing.holdings.push(
                    holdingLine(
                        holding,
                        holding.assetClass ?? FAMILY_WEALTH_UNCLASSIFIED_ASSET_CLASS,
                    ),
                );
                if (existing.name === null && holding.instrumentName !== undefined) {
                    existing.name = holding.instrumentName;
                }
            }
        }
        if (byInstrument.size === 0) {
            instrumentConcentrationUnavailableReason =
                'Instrument concentration is not computed: there are no verified holdings with a value.';
        } else {
            const entries = [...byInstrument.entries()].map(([instrumentId, item]) => ({
                category: instrumentId,
                valueMinorUnits: item.value,
            }));
            const concentration = concentrationFor(currency, entries);
            if (concentration === null) {
                instrumentConcentrationUnavailableReason =
                    'Instrument concentration is unavailable: the instrument-valued total is zero, so no weights can be computed.';
            } else {
                const total = entries.reduce((sum, entry) => sum + entry.valueMinorUnits, 0);
                const sorted = [...byInstrument.entries()]
                    .map(([instrumentId, item]) => ({
                        instrumentId,
                        instrumentName: item.name,
                        valueMinorUnits: item.value,
                        share: item.value / total,
                        holdings: [...item.holdings].sort(
                            (a, b) =>
                                b.valueMinorUnits - a.valueMinorUnits || a.id.localeCompare(b.id),
                        ),
                    }))
                    .sort(
                        (left, right) =>
                            right.valueMinorUnits - left.valueMinorUnits ||
                            left.instrumentId.localeCompare(right.instrumentId),
                    );
                instrumentConcentration = {
                    topInstruments: sorted.slice(0, FAMILY_WEALTH_TOP_INSTRUMENT_COUNT),
                    instrumentCount: byInstrument.size,
                    totalValueMinorUnits: total,
                    concentrationIndex: concentration.concentrationIndex,
                    effectiveInstrumentCount: concentration.effectiveCount,
                    largestInstrumentShare: concentration.largestShare,
                };
            }
        }
    }

    // Performance: transaction facts over all holdings; valuation-dependent
    // figures in a verified view and an including-estimates view.
    const costBasisMinorUnits = holdings.reduce(
        (sum, holding) => sum + holding.costBasisMinorUnits,
        0,
    );
    const costBasisVerifiedMinorUnits = holdings
        .filter((holding) => holding.valuationBasis === 'verified')
        .reduce((sum, holding) => sum + holding.costBasisMinorUnits, 0);
    const realizedPnlMinorUnits = holdings.reduce(
        (sum, holding) => sum + holding.realizedPnlMinorUnits,
        0,
    );
    const dividendsMinorUnits = holdings.reduce(
        (sum, holding) => sum + holding.dividendIncomeMinorUnits,
        0,
    );
    const interestMinorUnits = holdings.reduce(
        (sum, holding) => sum + holding.interestIncomeMinorUnits,
        0,
    );
    const feesMinorUnits = holdings.reduce((sum, holding) => sum + holding.feesMinorUnits, 0);
    const taxesMinorUnits = holdings.reduce((sum, holding) => sum + holding.taxesMinorUnits, 0);

    const verifiedUnrealizedValues = holdings.filter(
        (holding) => holding.valuationBasis === 'verified',
    );
    const unrealizedPnlVerified = verifiedUnrealizedValues.every(
        (holding) => holding.unrealizedPnlMinorUnits !== null,
    )
        ? available(
              verifiedUnrealizedValues.reduce(
                  (sum, holding) => sum + (holding.unrealizedPnlMinorUnits ?? 0),
                  0,
              ),
          )
        : unavailable(
              'Unrealised P&L (verified) is suppressed: a verified holding has no eligible valuation.',
          );
    const unrealizedPnlIncludingEstimates = holdings.every(
        (holding) => holding.unrealizedPnlMinorUnits !== null,
    )
        ? available(
              holdings.reduce((sum, holding) => sum + (holding.unrealizedPnlMinorUnits ?? 0), 0),
          )
        : unavailable(
              'Unrealised P&L (including estimates) is suppressed: an open holding has no eligible valuation.',
          );

    const netGain = (unrealized: FamilyWealthMetric): FamilyWealthMetric =>
        unrealized.value === null
            ? unavailable(
                  `Net gain is suppressed: ${unrealized.unavailableReason ?? 'unrealised P&L is unavailable.'}`,
              )
            : available(
                  realizedPnlMinorUnits +
                      unrealized.value +
                      dividendsMinorUnits +
                      interestMinorUnits -
                      feesMinorUnits -
                      taxesMinorUnits,
              );
    const netGainVerified = netGain(unrealizedPnlVerified);
    const netGainIncludingEstimates = netGain(unrealizedPnlIncludingEstimates);

    const returnOnCost = (
        gain: FamilyWealthMetric,
        basis: number,
        label: string,
    ): FamilyWealthMetric => {
        if (gain.value === null) {
            return unavailable(
                `Total return on open cost (${label}) is suppressed: ${gain.unavailableReason ?? 'net gain is unavailable.'}`,
            );
        }
        if (basis === 0) {
            return unavailable(
                `Total return on open cost (${label}) is unavailable: the open cost basis is zero, so the ratio is undefined.`,
            );
        }
        return available(gain.value / basis);
    };
    const performance: FamilyWealthPerformance = {
        costBasisMinorUnits,
        costBasisVerifiedMinorUnits,
        realizedPnlMinorUnits,
        unrealizedPnlVerified,
        unrealizedPnlIncludingEstimates,
        dividendsMinorUnits,
        interestMinorUnits,
        feesMinorUnits,
        taxesMinorUnits,
        netGainVerified,
        netGainIncludingEstimates,
        totalReturnOnOpenCostVerified: returnOnCost(
            netGainVerified,
            costBasisVerifiedMinorUnits,
            'verified',
        ),
        totalReturnOnOpenCostIncludingEstimates: returnOnCost(
            netGainIncludingEstimates,
            costBasisMinorUnits,
            'including estimates',
        ),
        xirr: unavailable(FAMILY_WEALTH_XIRR_UNAVAILABLE_REASON),
    };

    // Change since prior: a two-point comparison on verified net worth.
    let changeSincePrior: FamilyWealthChangeSincePrior | null = null;
    let changeSincePriorUnavailableReason: string | null = null;
    if (priorSnapshot !== undefined) {
        if (familyNetWorthVerified.value === null) {
            changeSincePriorUnavailableReason = `Change since prior is suppressed: ${familyNetWorthVerified.unavailableReason ?? 'the verified net worth is unavailable.'}`;
        } else {
            const change = familyNetWorthVerified.value - priorSnapshot.verifiedNetWorthMinorUnits;
            changeSincePrior = {
                priorAsOf: priorSnapshot.asOf.toISOString(),
                priorVerifiedNetWorthMinorUnits: priorSnapshot.verifiedNetWorthMinorUnits,
                verifiedNetWorthChangeMinorUnits: change,
                verifiedNetWorthChangePercent:
                    priorSnapshot.verifiedNetWorthMinorUnits === 0
                        ? null
                        : change / priorSnapshot.verifiedNetWorthMinorUnits,
                verifiedNetWorthChangePercentUnavailableReason:
                    priorSnapshot.verifiedNetWorthMinorUnits === 0
                        ? 'Change percent is unavailable: the prior verified net worth is zero, so the percent change is undefined.'
                        : null,
                note: FAMILY_WEALTH_CHANGE_SINCE_PRIOR_NOTE,
            };
        }
    }

    // Reconciliation proof: assets (holdings + manual + cash) minus
    // liabilities equals net worth, per member and for the family, in
    // the verified view and the including-estimates view. When a
    // component is unavailable the identity is null, never asserted
    // on partial data, and the exception is named.
    const identityFor = (input: {
        holdings: number | null;
        manual: number;
        cash: number | null;
        liabilities: number;
        netWorth: number | null;
    }): FamilyWealthReconciliationIdentity => {
        const assets =
            input.holdings === null || input.cash === null
                ? null
                : input.holdings + input.manual + input.cash;
        const difference =
            assets === null || input.netWorth === null
                ? null
                : assets - input.liabilities - input.netWorth;
        return {
            assetsMinorUnits: assets,
            liabilitiesMinorUnits: input.liabilities,
            netWorthMinorUnits: input.netWorth,
            differenceMinorUnits: difference,
            identityHolds: difference === null ? null : difference === 0,
            components: {
                holdingsMinorUnits: input.holdings,
                manualAssetsMinorUnits: input.manual,
                cashMinorUnits: input.cash,
                liabilitiesMinorUnits: input.liabilities,
            },
        };
    };
    const memberReconciliations = memberResults.map((member) => ({
        memberId: member.memberId,
        verified: identityFor({
            holdings: member.holdingsVerifiedValue.value,
            manual: member.manualAssetsVerifiedValueMinorUnits,
            cash: member.cash.value,
            liabilities: member.liabilitiesVerifiedMinorUnits,
            netWorth: member.netWorthVerified.value,
        }),
        includingEstimates: identityFor({
            holdings:
                member.holdingsVerifiedValue.value === null || !member.holdingsEstimatedComplete
                    ? null
                    : member.holdingsVerifiedValue.value + member.holdingsEstimatedValueMinorUnits,
            manual:
                member.manualAssetsVerifiedValueMinorUnits +
                member.manualAssetsEstimatedValueMinorUnits,
            cash: member.cash.value,
            liabilities:
                member.liabilitiesVerifiedMinorUnits + member.liabilitiesEstimatedMinorUnits,
            netWorth: member.netWorthIncludingEstimates.value,
        }),
        exceptions: [
            ...member.incompleteReasons,
            ...(member.holdingsEstimatedValueMinorUnits > 0 ||
            member.manualAssetsEstimatedValueMinorUnits > 0 ||
            member.liabilitiesEstimatedMinorUnits > 0
                ? [
                      'Manual estimates are excluded from the verified identity and included only in the including-estimates identity.',
                  ]
                : []),
            ...(member.cash.value === null
                ? [
                      'Cash is unavailable for at least one account, so the identity cannot be asserted.',
                  ]
                : []),
        ],
    }));
    const memberSum = (
        pick: (member: FamilyWealthMemberResult) => number | null,
    ): number | null => {
        let total = 0;
        for (const member of memberResults) {
            const value = pick(member);
            if (value === null) {
                return null;
            }
            total += value;
        }
        return total;
    };
    const memberSumVerified = memberSum((m) => m.netWorthVerified.value);
    const memberSumIncluding = memberSum((m) => m.netWorthIncludingEstimates.value);
    const reconciliation: FamilyWealthReconciliation = {
        members: memberReconciliations,
        family: {
            verified: identityFor({
                holdings: familyHoldingsVerifiedValue.value,
                manual: familyManualVerified,
                cash: familyCash.value,
                liabilities: familyLiabilitiesVerified,
                netWorth: familyNetWorthVerified.value,
            }),
            includingEstimates: identityFor({
                holdings:
                    familyHoldingsVerifiedValue.value === null || !familyHoldingsEstimatedComplete
                        ? null
                        : familyHoldingsVerifiedValue.value + familyHoldingsEstimated,
                manual: familyManualVerified + familyManualEstimated,
                cash: familyCash.value,
                liabilities: familyLiabilitiesVerified + familyLiabilitiesEstimated,
                netWorth: familyNetWorthIncludingEstimates.value,
            }),
            memberSumVerifiedMinorUnits: memberSumVerified,
            memberSumIncludingEstimatesMinorUnits: memberSumIncluding,
            memberSumEqualsFamily:
                memberSumVerified === null ||
                familyNetWorthVerified.value === null ||
                memberSumIncluding === null ||
                familyNetWorthIncludingEstimates.value === null
                    ? null
                    : memberSumVerified === familyNetWorthVerified.value &&
                      memberSumIncluding === familyNetWorthIncludingEstimates.value,
            exceptions: [
                ...familyIncompleteReasons,
                'Verified identity excludes manual estimates; including-estimates identity adds estimated holdings/manual assets and estimated liabilities.',
                ...(allocationVerified?.reconciliation.unclassifiedValueMinorUnits
                    ? [
                          'Allocation includes an unclassified bucket (no caller-supplied asset class); it is never inferred or redistributed.',
                      ]
                    : []),
                ...(sectorConcentration
                    ? [
                          'Sector concentration excludes holdings without a caller-supplied sector; that value is reconciled separately.',
                      ]
                    : []),
                'Shared-ownership residual (external co-owner) shares and inter-family balances are reconciled in analyzeConsolidatedFamilyWealth and are not added here, to avoid double counting.',
            ],
        },
    };

    return {
        version: FAMILY_WEALTH_ANALYSIS_VERSION,
        currency,
        asOf: asOf.toISOString(),
        members: memberResults,
        accounts: accountResults,
        liabilities: liabilities.map((liability) => ({
            memberId: liability.memberId,
            memberName: memberById.get(liability.memberId)?.name ?? liability.memberId,
            description: liability.description,
            amountMinorUnits: liability.amountMinorUnits,
            basis: liability.basis,
            accountId: liability.accountId ?? null,
            institutionId: liability.institutionId ?? null,
        })),
        family,
        allocationVerified,
        allocationVerifiedUnavailableReason,
        allocationIncludingEstimates,
        allocationIncludingEstimatesUnavailableReason,
        sectorConcentration,
        sectorConcentrationUnavailableReason,
        instrumentConcentration,
        instrumentConcentrationUnavailableReason,
        reconciliation,
        performance,
        income: {
            dividendsMinorUnits,
            interestMinorUnits,
            totalMinorUnits: dividendsMinorUnits + interestMinorUnits,
        },
        changeSincePrior,
        changeSincePriorUnavailableReason,
        limitations: FAMILY_WEALTH_LIMITATIONS,
    };
}
