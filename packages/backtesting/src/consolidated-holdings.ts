import type { PaperPortfolioReport } from './paper-portfolio.js';
import { validatePaperPortfolioReport } from './paper-reporting.js';

/**
 * Consolidated family holdings (IPM-08 / Epic 6 multi-account reporting).
 *
 * One consolidated view over several accounts of different kinds:
 * any number of in-memory paper portfolios (kind `'paper'`) plus the
 * real investment ledger (kind `'real'`, one entry per real account
 * where the overview summary evidences reconciled cash for that
 * account — see `realLedgerCurrencyToConsolidatedAccounts()` — and
 * one entry per currency where it does not, see
 * `realLedgerCurrencyToConsolidatedAccount()`). The consolidator
 * takes already-computed per-account figures as plain data and adds
 * no financial formula of its own beyond addition: every figure in
 * the report is arithmetic over validated account inputs, and any
 * figure that cannot be computed from the inputs is reported as
 * unavailable with its reason instead of being estimated.
 *
 * Separation. The consolidator never reads the real household ledger
 * and never reads a paper portfolio object: callers supply plain
 * account inputs. A paper account and a real account are never
 * merged into one entry, paper cash never mixes with real cash except
 * through the per-currency family sums (which keep currencies
 * separate — no FX conversion is ever performed), and paper activity
 * cannot reference a real account. The two adapters below are the
 * only bridges, and both are pure data mappings over already-validated
 * reports/summaries: `paperReportToConsolidatedAccount()` validates
 * the paper report fail-closed first, and
 * `realLedgerCurrencyToConsolidatedAccount()` recomputes every total
 * from the summary's positions and cash instead of trusting the
 * summary's precomputed totals.
 *
 * Money. All consolidated figures are integer minor units (paise for
 * INR). Paper reports already carry paise. Real-ledger summaries
 * carry major units (as `buildPortfolioOverview()` produces them);
 * the real adapter converts each figure to whole paise and rejects
 * any figure that is not representable in whole paise — it never
 * rounds a real household figure to fit.
 *
 * Completeness (fail-closed suppression, mirroring the real-ledger
 * overview). A family holdings value, unrealised P&L, net gain or
 * total value is suppressed (null with a reason) for a currency when
 * any contributing account in that currency is incomplete: an open
 * holding without an eligible valuation, or an account whose cash is
 * unavailable. Figures that do not depend on valuation — cost basis,
 * realised P&L, dividends, interest, fees, taxes — are still summed.
 * No partial denominator or partial total is ever substituted.
 *
 * Not computed (explicitly unavailable, never invented):
 * - Family XIRR: it would require one combined dated investor
 *   cash-flow series across accounts, which the per-account inputs do
 *   not carry. Per-account XIRR values are shown in the account
 *   table where the account supplies them.
 * - Family drawdown: it would require a dated series of family
 *   portfolio values; neither the real ledger (manual valuations
 *   only) nor a set of paper accounts supplies one.
 * - Time-weighted return: the inputs carry no opening family value
 *   or dated value series. Total return on open cost (family net
 *   gain divided by family open cost basis) is reported instead and
 *   is labelled a descriptive ratio, not a time-weighted return.
 *
 * Asset class. Allocation by asset class uses only caller-supplied
 * classes: a holding with no supplied class falls in the
 * `unclassified` bucket and the report says so. No classification is
 * inferred from an instrument id, name or type.
 *
 * As-of dates. Accounts may be as of different dates (a paper report
 * is as of its paper time; the real ledger is as of its selected
 * date). The family as-of is the latest account as-of, every account
 * row carries its own as-of, and the limitations state that family
 * totals combine accounts as of different dates.
 */

export const CONSOLIDATED_HOLDINGS_VERSION = 'consolidated-holdings-v1';
export const CONSOLIDATED_UNCLASSIFIED_ASSET_CLASS = 'unclassified';
export const CONSOLIDATED_MIXED_ASSET_CLASS = 'mixed';

export const FAMILY_XIRR_UNAVAILABLE_REASON =
    'Family XIRR is not computed: it would require one combined dated investor cash-flow series across accounts, which the per-account inputs do not carry. Per-account XIRR values are shown in the account table where the account supplies them.';
export const FAMILY_DRAWDOWN_UNAVAILABLE_REASON =
    'Family drawdown is not computed: it would require a dated series of family portfolio values; neither the real ledger (manual valuations only) nor a set of paper accounts supplies one.';
export const FAMILY_TOTAL_RETURN_ON_COST_NOTE =
    'Total return on open cost is family net gain divided by family open cost basis — a descriptive ratio, not a time-weighted return: the inputs carry no opening family value or dated value series.';

const CONSOLIDATED_LIMITATIONS: readonly string[] = [
    'Consolidated family holdings (IPM-08 multi-account reporting): one per-currency view over several accounts. Currencies are kept separate; no FX conversion is performed and no price is fetched or inferred.',
    'Paper accounts are isolated simulated accounts with virtual cash; real-ledger entries report recorded household holdings — one entry per real account where the overview summary evidences reconciled cash for that account, otherwise one entry per currency. Paper and real figures are never merged into one account entry, and paper activity never reads or writes the real ledger.',
    'A family holdings value, unrealised P&L, net gain or total value is suppressed for a currency when any contributing account is incomplete (an open holding without an eligible valuation, or unavailable cash). Cost basis, realised P&L, dividends, interest, fees and taxes are summed regardless, because they do not depend on valuation.',
    `${FAMILY_XIRR_UNAVAILABLE_REASON} ${FAMILY_DRAWDOWN_UNAVAILABLE_REASON} ${FAMILY_TOTAL_RETURN_ON_COST_NOTE}`,
    'Paper accounts do not report dividend or interest income separately: a dividend cash credit enabled under CORP-008 lands in paper cash and portfolio value and is reflected through the paper P&L identity, not as a separate income line. Paper income is therefore reported as zero with this note, never estimated.',
    'Asset-class allocation uses only caller-supplied classes. A holding with no supplied class is reported under "unclassified"; an instrument held under different classes in different accounts is reported under "mixed". No class is inferred from an instrument id, name or type.',
    'Family totals combine accounts as of different dates where the accounts differ; each account row carries its own as-of date and the family as-of is the latest of them. Nothing here is a forecast, a tax calculation or a recommendation.',
];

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

function requireCanonicalTimestamp(value: unknown, label: string): string {
    if (
        typeof value !== 'string' ||
        !Number.isFinite(Date.parse(value)) ||
        new Date(value).toISOString() !== value
    ) {
        throw new RangeError(`${label} must be a canonical UTC ISO-8601 timestamp.`);
    }
    return value;
}

function requireSafeInteger(value: unknown, label: string): number {
    if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
        throw new RangeError(`${label} must be a safe integer.`);
    }
    return value;
}

function requireNonNegativeInteger(value: unknown, label: string): number {
    const checked = requireSafeInteger(value, label);
    if (checked < 0) {
        throw new RangeError(`${label} must not be negative.`);
    }
    return checked;
}

function requireNonEmptyString(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.trim() === '') {
        throw new RangeError(`${label} must be a non-empty string.`);
    }
    return value;
}

function requireNullableNonEmptyString(value: unknown, label: string): string | null {
    if (value === null || value === undefined) {
        return null;
    }
    return requireNonEmptyString(value, label);
}

function requireFiniteNumber(value: unknown, label: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new RangeError(`${label} must be a finite number.`);
    }
    return value;
}

function requireCurrency(value: unknown, label: string): string {
    const checked = requireNonEmptyString(value, label);
    if (!/^[A-Z]{3}$/u.test(checked)) {
        throw new RangeError(`${label} must be a three-letter ISO currency code.`);
    }
    return checked;
}

/** Convert a major-unit amount to integer minor units; reject amounts not representable in whole minor units. */
function toMinorUnits(amount: number, label: string): number {
    const minor = Math.round(amount * 100);
    if (Math.abs(amount * 100 - minor) > 1e-6 || !Number.isSafeInteger(minor)) {
        throw new RangeError(
            `${label} (${String(amount)}) is not representable in whole minor units; real household figures are never rounded to fit.`,
        );
    }
    return minor;
}

/** A metric value and its unavailable reason must agree: present exactly when no reason is recorded. */
function requireMetricPair(value: unknown, reason: unknown, label: string): number | null {
    if (value === null || value === undefined) {
        if (typeof reason !== 'string' || reason.trim() === '') {
            throw new RangeError(
                `${label} is unavailable but carries no unavailable reason; an unavailable metric must explain why.`,
            );
        }
        return null;
    }
    if (reason !== null && reason !== undefined) {
        throw new RangeError(
            `${label} has a value but also carries an unavailable reason; a metric cannot be both available and unavailable.`,
        );
    }
    return requireFiniteNumber(value, label);
}

/** One open holding as supplied for one account. Quantities may be fractional for real-ledger holdings (for example mutual-fund units); paper holdings are whole shares. */
export interface ConsolidatedHoldingInput {
    readonly instrumentId: string;
    readonly instrumentName?: string;
    /** Caller-supplied asset class; absent means the holding is reported under "unclassified". Never inferred. */
    readonly assetClass?: string;
    readonly quantity: number;
    readonly costBasisMinorUnits: number;
    /** Current price in minor units per share/unit; null when the holding has no eligible valuation. */
    readonly currentPriceMinorUnits: number | null;
    /** Holding value in minor units; null exactly when the holding has no eligible valuation. */
    readonly valueMinorUnits: number | null;
    /** Unrealised P&L in minor units; null exactly when the holding has no eligible valuation. */
    readonly unrealizedPnlMinorUnits: number | null;
    /** True when the holding was valued at its latest fill price because no visible bar existed (paper only). */
    readonly valuedAtFillPrice?: boolean;
}

export type ConsolidatedAccountKind = 'paper' | 'real';

export interface ConsolidatedAccountInput {
    /** Unique within the consolidated input, across kinds. Paper ids are the paper account ids; the real ledger uses `real-ledger:<currency>`. */
    readonly accountId: string;
    readonly accountName?: string;
    readonly kind: ConsolidatedAccountKind;
    readonly currency: string;
    readonly asOf: string;
    /** Paper initial virtual capital in minor units; null for the real ledger, which has no single initial-capital figure. */
    readonly initialCapitalMinorUnits?: number | null;
    /** Cash in minor units; null when reconciled cash is unavailable, with `cashUnavailableReason`. */
    readonly cashMinorUnits: number | null;
    readonly cashUnavailableReason?: string | null;
    readonly holdings: readonly ConsolidatedHoldingInput[];
    /**
     * Open cost basis in minor units, supplied explicitly by the
     * adapter (paper: sum of position cost bases; real: the ledger
     * cost basis). It is NOT derived from `holdings` here, because an
     * unvalued real holding still has a cost basis that the overview
     * summary does not itemise per holding: when every holding is
     * valued it must equal the holdings cost-basis sum, and otherwise
     * it must exceed it by exactly the unvalued holdings' cost.
     */
    readonly costBasisMinorUnits: number;
    readonly realizedPnlMinorUnits: number;
    readonly dividendIncomeMinorUnits: number;
    readonly interestIncomeMinorUnits: number;
    readonly feesMinorUnits: number;
    readonly taxesMinorUnits: number;
    readonly xirr: number | null;
    readonly xirrUnavailableReason: string | null;
    readonly maxDrawdown: number | null;
    readonly maxDrawdownUnavailableReason: string | null;
    /** Free-form notes carried into the family limitations (for example that paper interest income is always zero). */
    readonly notes?: readonly string[];
}

export interface ConsolidatedHoldingsInput {
    /** Family as-of; defaults to the latest account as-of. Must not precede any account as-of. */
    readonly asOf?: string;
    readonly accounts: readonly ConsolidatedAccountInput[];
}

export interface ConsolidatedAccountSummary {
    readonly accountId: string;
    readonly accountName: string;
    readonly kind: ConsolidatedAccountKind;
    readonly currency: string;
    readonly asOf: string;
    readonly initialCapitalMinorUnits: number | null;
    readonly cashMinorUnits: number | null;
    readonly cashUnavailableReason: string | null;
    readonly holdingsValueMinorUnits: number | null;
    readonly costBasisMinorUnits: number;
    readonly realizedPnlMinorUnits: number;
    readonly unrealizedPnlMinorUnits: number | null;
    readonly dividendIncomeMinorUnits: number;
    readonly interestIncomeMinorUnits: number;
    readonly feesMinorUnits: number;
    readonly taxesMinorUnits: number;
    readonly netGainMinorUnits: number | null;
    readonly totalValueMinorUnits: number | null;
    readonly totalValueUnavailableReason: string | null;
    readonly totalReturnOnCost: number | null;
    readonly totalReturnOnCostUnavailableReason: string | null;
    readonly xirr: number | null;
    readonly xirrUnavailableReason: string | null;
    readonly maxDrawdown: number | null;
    readonly maxDrawdownUnavailableReason: string | null;
    readonly holdingCount: number;
    readonly valuedHoldingCount: number;
    readonly unvaluedHoldingCount: number;
    readonly complete: boolean;
    readonly incompletenessReasons: readonly string[];
}

export interface ConsolidatedAllocationRow {
    /** Instrument id, asset class, or account id, depending on the table. */
    readonly key: string;
    readonly label: string;
    /** Asset class for instrument rows (or "unclassified"/"mixed"); null for account rows. */
    readonly assetClass: string | null;
    /** Summed quantity for instrument rows; null for asset-class and account rows (quantities of different instruments do not sum). */
    readonly quantity: number | null;
    readonly costBasisMinorUnits: number;
    readonly valueMinorUnits: number | null;
    /** Weight as a fraction of the family holdings value (instrument/asset-class rows) or family total value (account rows); null when the denominator is unavailable. */
    readonly weight: number | null;
    /** Number of family accounts contributing to this row. */
    readonly accountCount: number;
}

export interface ConsolidatedUnvaluedHolding {
    readonly accountId: string;
    readonly instrumentId: string;
    readonly instrumentName: string;
    readonly reason: string;
}

export interface ConsolidatedCurrencyFamily {
    readonly currency: string;
    readonly accountCount: number;
    readonly accounts: readonly ConsolidatedAccountSummary[];
    readonly cashMinorUnits: number | null;
    readonly cashUnavailableReason: string | null;
    readonly holdingsValueMinorUnits: number | null;
    readonly costBasisMinorUnits: number;
    readonly realizedPnlMinorUnits: number;
    readonly unrealizedPnlMinorUnits: number | null;
    readonly dividendIncomeMinorUnits: number;
    readonly interestIncomeMinorUnits: number;
    readonly feesMinorUnits: number;
    readonly taxesMinorUnits: number;
    readonly netGainMinorUnits: number | null;
    readonly totalValueMinorUnits: number | null;
    readonly totalValueUnavailableReason: string | null;
    readonly totalReturnOnCost: number | null;
    readonly totalReturnOnCostUnavailableReason: string | null;
    readonly xirr: null;
    readonly xirrUnavailableReason: string;
    readonly maxDrawdown: null;
    readonly maxDrawdownUnavailableReason: string;
    readonly allocationByInstrument: readonly ConsolidatedAllocationRow[];
    readonly allocationByAssetClass: readonly ConsolidatedAllocationRow[];
    readonly allocationByAccount: readonly ConsolidatedAllocationRow[];
    readonly unvaluedHoldings: readonly ConsolidatedUnvaluedHolding[];
}

export interface ConsolidatedHoldingsReport {
    readonly version: string;
    readonly asOf: string;
    readonly currencies: readonly ConsolidatedCurrencyFamily[];
    readonly limitations: readonly string[];
}

const ACCOUNT_KEYS: readonly string[] = [
    'accountId',
    'accountName',
    'kind',
    'currency',
    'asOf',
    'initialCapitalMinorUnits',
    'cashMinorUnits',
    'cashUnavailableReason',
    'holdings',
    'costBasisMinorUnits',
    'realizedPnlMinorUnits',
    'dividendIncomeMinorUnits',
    'interestIncomeMinorUnits',
    'feesMinorUnits',
    'taxesMinorUnits',
    'xirr',
    'xirrUnavailableReason',
    'maxDrawdown',
    'maxDrawdownUnavailableReason',
    'notes',
];

const HOLDING_KEYS: readonly string[] = [
    'instrumentId',
    'instrumentName',
    'assetClass',
    'quantity',
    'costBasisMinorUnits',
    'currentPriceMinorUnits',
    'valueMinorUnits',
    'unrealizedPnlMinorUnits',
    'valuedAtFillPrice',
];

function validateHoldingInput(holding: unknown, index: number): ConsolidatedHoldingInput {
    const label = `Holding ${String(index)}`;
    if (!isRecord(holding)) {
        throw new RangeError(`${label} must be an object.`);
    }
    rejectUnknownKeys(holding, HOLDING_KEYS, label);
    requireNonEmptyString(holding['instrumentId'], `${label} instrumentId`);
    if (holding['instrumentName'] !== undefined) {
        requireNonEmptyString(holding['instrumentName'], `${label} instrumentName`);
    }
    if (holding['assetClass'] !== undefined) {
        requireNonEmptyString(holding['assetClass'], `${label} assetClass`);
    }
    const quantity = requireFiniteNumber(holding['quantity'], `${label} quantity`);
    if (quantity < 0) {
        throw new RangeError(`${label} quantity must not be negative.`);
    }
    const costBasisMinorUnits = requireNonNegativeInteger(
        holding['costBasisMinorUnits'],
        `${label} costBasisMinorUnits`,
    );
    const currentPriceMinorUnits =
        holding['currentPriceMinorUnits'] === null
            ? null
            : requireNonNegativeInteger(
                  holding['currentPriceMinorUnits'],
                  `${label} currentPriceMinorUnits`,
              );
    const valueMinorUnits =
        holding['valueMinorUnits'] === null
            ? null
            : requireNonNegativeInteger(holding['valueMinorUnits'], `${label} valueMinorUnits`);
    const unrealizedPnlMinorUnits =
        holding['unrealizedPnlMinorUnits'] === null
            ? null
            : requireSafeInteger(
                  holding['unrealizedPnlMinorUnits'],
                  `${label} unrealizedPnlMinorUnits`,
              );
    // Value, price and unrealised P&L must agree: all present or all
    // absent, and a present value must equal quantity x price with
    // unrealised P&L equal to value minus cost basis. A holding with
    // no eligible valuation carries nulls, never a zero or a stale
    // price.
    if (
        (valueMinorUnits === null) !== (currentPriceMinorUnits === null) ||
        (valueMinorUnits === null) !== (unrealizedPnlMinorUnits === null)
    ) {
        throw new RangeError(
            `${label} value, current price and unrealised P&L must be present together or absent together; a holding without an eligible valuation carries nulls.`,
        );
    }
    if (valueMinorUnits !== null && currentPriceMinorUnits !== null) {
        if (currentPriceMinorUnits === 0) {
            throw new RangeError(`${label} currentPriceMinorUnits must be positive when valued.`);
        }
        const expectedValue = quantity * currentPriceMinorUnits;
        if (Math.abs(valueMinorUnits - expectedValue) > 1e-6) {
            throw new RangeError(
                `${label} value (${String(valueMinorUnits)} minor units) does not equal quantity x current price ` +
                    `(${String(quantity)} x ${String(currentPriceMinorUnits)} minor units).`,
            );
        }
        if (unrealizedPnlMinorUnits !== valueMinorUnits - costBasisMinorUnits) {
            throw new RangeError(
                `${label} unrealised P&L (${String(unrealizedPnlMinorUnits)} minor units) does not equal value minus cost basis ` +
                    `(${String(valueMinorUnits)} - ${String(costBasisMinorUnits)} minor units).`,
            );
        }
    }
    if (
        holding['valuedAtFillPrice'] !== undefined &&
        typeof holding['valuedAtFillPrice'] !== 'boolean'
    ) {
        throw new RangeError(`${label} valuedAtFillPrice must be a boolean when supplied.`);
    }
    return holding as unknown as ConsolidatedHoldingInput;
}

function validateAccountInput(account: unknown, index: number): ConsolidatedAccountInput {
    const label = `Account ${String(index)}`;
    if (!isRecord(account)) {
        throw new RangeError(`${label} must be an object.`);
    }
    rejectUnknownKeys(account, ACCOUNT_KEYS, label);
    requireNonEmptyString(account['accountId'], `${label} accountId`);
    if (account['accountName'] !== undefined) {
        requireNonEmptyString(account['accountName'], `${label} accountName`);
    }
    if (account['kind'] !== 'paper' && account['kind'] !== 'real') {
        throw new RangeError(`${label} kind must be 'paper' or 'real'.`);
    }
    requireCurrency(account['currency'], `${label} currency`);
    requireCanonicalTimestamp(account['asOf'], `${label} asOf`);
    if (
        account['initialCapitalMinorUnits'] !== undefined &&
        account['initialCapitalMinorUnits'] !== null
    ) {
        requireNonNegativeInteger(
            account['initialCapitalMinorUnits'],
            `${label} initialCapitalMinorUnits`,
        );
        if (account['initialCapitalMinorUnits'] === 0) {
            throw new RangeError(
                `${label} initialCapitalMinorUnits must be positive when supplied.`,
            );
        }
    }
    const cashMinorUnits =
        account['cashMinorUnits'] === null
            ? null
            : requireNonNegativeInteger(account['cashMinorUnits'], `${label} cashMinorUnits`);
    const cashUnavailableReason = requireNullableNonEmptyString(
        account['cashUnavailableReason'],
        `${label} cashUnavailableReason`,
    );
    if ((cashMinorUnits === null) !== (cashUnavailableReason !== null)) {
        throw new RangeError(
            `${label} cashUnavailableReason must be present exactly when cash is unavailable.`,
        );
    }
    if (!Array.isArray(account['holdings'])) {
        throw new RangeError(`${label} holdings must be an array.`);
    }
    const holdings = (account['holdings'] as unknown[]).map((holding, holdingIndex) =>
        validateHoldingInput(holding, holdingIndex),
    );
    const seenInstruments = new Set<string>();
    for (const holding of holdings) {
        if (seenInstruments.has(holding.instrumentId)) {
            throw new RangeError(
                `${label} has duplicate holdings for instrument ${holding.instrumentId}; one holding per instrument per account is reported.`,
            );
        }
        seenInstruments.add(holding.instrumentId);
    }
    const costBasisMinorUnits = requireNonNegativeInteger(
        account['costBasisMinorUnits'],
        `${label} costBasisMinorUnits`,
    );
    const holdingsCostBasis = holdings.reduce(
        (sum, holding) => sum + holding.costBasisMinorUnits,
        0,
    );
    if (costBasisMinorUnits < holdingsCostBasis) {
        throw new RangeError(
            `${label} cost basis (${String(costBasisMinorUnits)} minor units) is less than the holdings cost-basis sum (${String(holdingsCostBasis)} minor units); an account cost basis cannot be below its holdings.`,
        );
    }
    if (
        !holdings.some((holding) => holding.valueMinorUnits === null) &&
        costBasisMinorUnits !== holdingsCostBasis
    ) {
        throw new RangeError(
            `${label} cost basis (${String(costBasisMinorUnits)} minor units) does not equal the holdings cost-basis sum (${String(holdingsCostBasis)} minor units) although every holding is valued; the difference would be unexplained cost.`,
        );
    }
    requireSafeInteger(account['realizedPnlMinorUnits'], `${label} realizedPnlMinorUnits`);
    requireNonNegativeInteger(
        account['dividendIncomeMinorUnits'],
        `${label} dividendIncomeMinorUnits`,
    );
    requireNonNegativeInteger(
        account['interestIncomeMinorUnits'],
        `${label} interestIncomeMinorUnits`,
    );
    requireNonNegativeInteger(account['feesMinorUnits'], `${label} feesMinorUnits`);
    requireNonNegativeInteger(account['taxesMinorUnits'], `${label} taxesMinorUnits`);
    requireMetricPair(account['xirr'], account['xirrUnavailableReason'], `${label} XIRR`);
    const maxDrawdown = requireMetricPair(
        account['maxDrawdown'],
        account['maxDrawdownUnavailableReason'],
        `${label} maximum drawdown`,
    );
    if (maxDrawdown !== null && (maxDrawdown > 0 || maxDrawdown <= -1)) {
        throw new RangeError(`${label} maximum drawdown must be greater than -1 and at most 0.`);
    }
    if (account['notes'] !== undefined) {
        if (!Array.isArray(account['notes'])) {
            throw new RangeError(`${label} notes must be an array when supplied.`);
        }
        for (const note of account['notes'] as unknown[]) {
            requireNonEmptyString(note, `${label} note`);
        }
    }
    return account as unknown as ConsolidatedAccountInput;
}

/**
 * Map a validated paper portfolio report to one consolidated account
 * input. The report is validated fail-closed first
 * (`validatePaperPortfolioReport()`), so a report whose arithmetic
 * does not reconcile can never enter a family total. `assetClassOf`
 * supplies caller-known asset classes per instrument id; an
 * instrument it does not classify is reported under "unclassified"
 * (see the module docs — no class is ever inferred).
 */
export function paperReportToConsolidatedAccount(
    report: PaperPortfolioReport,
    assetClassOf?: (instrumentId: string) => string | undefined,
): ConsolidatedAccountInput {
    validatePaperPortfolioReport(report);
    if (assetClassOf !== undefined && typeof assetClassOf !== 'function') {
        throw new RangeError('assetClassOf must be a function when supplied.');
    }
    const holdings: ConsolidatedHoldingInput[] = report.positions.map((position) => {
        const assetClass =
            assetClassOf === undefined ? undefined : assetClassOf(position.instrumentId);
        if (assetClass !== undefined && assetClass.trim() === '') {
            throw new RangeError(
                `assetClassOf returned an empty asset class for instrument ${position.instrumentId}; an empty class is rejected rather than recorded as unclassified.`,
            );
        }
        return {
            instrumentId: position.instrumentId,
            ...(assetClass !== undefined ? { assetClass } : {}),
            quantity: position.quantity,
            costBasisMinorUnits: position.costBasisMinorUnits,
            currentPriceMinorUnits: position.currentPriceMinorUnits,
            valueMinorUnits: position.valueMinorUnits,
            unrealizedPnlMinorUnits: position.unrealizedPnlMinorUnits,
            valuedAtFillPrice: position.valuedAtFillPrice,
        };
    });
    return {
        accountId: report.paperAccountId,
        accountName: `Paper portfolio ${report.paperAccountId}`,
        kind: 'paper',
        currency: report.currency,
        asOf: report.asOf,
        initialCapitalMinorUnits: report.initialCapitalMinorUnits,
        cashMinorUnits: report.cashMinorUnits,
        holdings,
        costBasisMinorUnits: holdings.reduce(
            (sum, holding) => sum + holding.costBasisMinorUnits,
            0,
        ),
        realizedPnlMinorUnits: report.realizedPnlMinorUnits,
        dividendIncomeMinorUnits: report.totalDividendIncomeMinorUnits,
        interestIncomeMinorUnits: report.totalInterestIncomeMinorUnits,
        feesMinorUnits: report.totalFeesMinorUnits,
        taxesMinorUnits: report.totalTaxesMinorUnits,
        xirr: report.xirr,
        xirrUnavailableReason: report.xirrUnavailableReason,
        maxDrawdown: report.maxDrawdown,
        maxDrawdownUnavailableReason: report.maxDrawdownUnavailableReason,
        notes: [
            'Paper account: dividend income is the CORP-008 dividend cash credit from the paper report (zero when the opt-in is disabled or no dividend was held through); interest income is always zero (no interest-bearing cash balance is modelled); fees are the fixed fee plus proportional commission on applied fills.',
        ],
    };
}

/**
 * The per-currency summary shape `buildPortfolioOverview()` produces
 * (see `apps/dashboard/investment-portfolio-overview.js`), in major
 * units. The adapter consumes only the fields listed here and
 * recomputes every consolidated figure from the positions and cash
 * instead of trusting the summary's precomputed totals
 * (`marketValue`, `netGain`, `totalValue`, allocation rows): a
 * summary whose positions do not support its totals is rejected by
 * the per-account validation in `buildConsolidatedHoldingsReport()`
 * when the recomputed figures disagree with the account identity.
 * Extra summary fields (position counts, allocation rows, drawdown
 * objects) are ignored — they are presentation of the same data, not
 * inputs to the consolidation.
 *
 * Per-real-account cash splitting. When the summary carries the
 * per-account breakdown (`accounts`, one entry per investment account
 * as `buildPortfolioOverview()` produces it) and every breakdown
 * account carries an available reconciled cash balance,
 * `realLedgerCurrencyToConsolidatedAccounts()` contributes ONE
 * account per real investment account
 * (`real-ledger:<currency>:<investmentAccountId>`), with that
 * account's own holdings, cost basis, gains, income, fees, taxes and
 * cash. The cash is the exact sum of the account's reconciled
 * cash-account balances — each cash account belongs to exactly one
 * investment account, so no allocation is invented and no currency
 * total is ever split by proportion. The currency XIRR is NOT
 * attributed to the split accounts: it is computed from the combined
 * dated cash flows of all accounts in the currency, and the summary
 * carries no per-account dated cash-flow series.
 *
 * When the summary carries no breakdown, or when any breakdown
 * account's cash is unavailable, the real ledger contributes ONE
 * account per currency (`real-ledger:<currency>`) through
 * `realLedgerCurrencyToConsolidatedAccount()`, and the currency-level
 * reconciled cash figure is kept as-is with the limitation stated —
 * splitting an unattributable cash balance across accounts would
 * invent an allocation. A family never contains both the unsplit
 * entry and split entries for the same currency: both would claim
 * the same reconciled cash, and the report validator rejects that
 * combination.
 *
 * Holdings are aggregated per instrument (by instrument name and
 * type — the overview summary carries no instrument id, so holdings
 * with the same name and type held in several real accounts are
 * aggregated within each entry and the family limitations say so);
 * the instrument type is used as the caller-supplied asset class for
 * real holdings.
 */
/** One valued real holding as the overview summary carries it. `accountId` is the owning investment account id; account names are labels only and are not assumed unique, so attribution is by id. */
export interface RealLedgerHoldingSummaryInput {
    readonly instrumentName: string;
    readonly accountId?: string;
    readonly accountName: string;
    readonly instrumentType: string;
    readonly quantity: number;
    readonly marketValue: number | null;
    readonly unrealizedGain: number | null;
    readonly valuationAsOf?: string | null;
    readonly valuationSource?: string | null;
}

export interface RealLedgerUnvaluedHoldingSummaryInput {
    readonly instrumentName: string;
    readonly accountId?: string;
    readonly accountName: string;
}

/**
 * One investment account's figures within a per-currency real-ledger
 * summary, as `buildPortfolioOverview()` produces it. Every figure is
 * that account's own (positions grouped by investment account id,
 * cash the exact sum of the account's reconciled cash-account
 * balances); the totals must reconcile to the currency-level summary
 * figures — the adapter cross-checks every sum and rejects a
 * breakdown that disagrees with its currency summary.
 */
export interface RealLedgerAccountSummaryInput {
    readonly accountId: string;
    readonly accountName: string;
    readonly costBasis: number;
    readonly marketValue: number | null;
    readonly realizedGain: number;
    readonly unrealizedGain: number | null;
    readonly dividendIncome: number;
    readonly interestIncome: number;
    readonly fees: number;
    readonly taxes: number;
    readonly cash: {
        readonly status: 'available' | 'unavailable';
        readonly balance: number | null;
        readonly reason: string | null;
    };
    readonly topHoldings: readonly RealLedgerHoldingSummaryInput[];
    readonly unvaluedHoldings: readonly RealLedgerUnvaluedHoldingSummaryInput[];
}

export interface RealLedgerCurrencySummaryInput {
    readonly currency: string;
    readonly asOfDate: string;
    readonly costBasis: number;
    readonly marketValue: number | null;
    readonly realizedGain: number;
    readonly unrealizedGain: number | null;
    readonly dividendIncome: number;
    readonly interestIncome: number;
    readonly fees: number;
    readonly taxes: number;
    readonly cash: {
        readonly status: 'available' | 'unavailable';
        readonly balance: number | null;
        readonly reason: string | null;
    };
    readonly performance: {
        readonly status: 'available' | 'unavailable';
        readonly xirr: number | null;
        readonly reason: string | null;
    };
    readonly topHoldings: readonly RealLedgerHoldingSummaryInput[];
    readonly unvaluedHoldings: readonly RealLedgerUnvaluedHoldingSummaryInput[];
    /**
     * Per-investment-account breakdown, when the caller supplies it.
     * Absent means the summary evidences cash only per currency, and
     * the adapter contributes one entry per currency. Present with
     * every account's cash available means the adapter contributes
     * one entry per real account; present with any account's cash
     * unavailable means the adapter keeps the currency-level entry.
     */
    readonly accounts?: readonly RealLedgerAccountSummaryInput[];
}

const REAL_SUMMARY_KEYS: readonly string[] = [
    'currency',
    'asOfDate',
    'costBasis',
    'marketValue',
    'realizedGain',
    'unrealizedGain',
    'dividendIncome',
    'interestIncome',
    'incomeTotal',
    'fees',
    'taxes',
    'netGain',
    'totalReturnOnCost',
    'drawdown',
    'cash',
    'performance',
    'totalValue',
    'totalValueReason',
    'allocationByType',
    'allocationByAccount',
    'topHoldings',
    'unvaluedHoldings',
    'accounts',
    'positionCount',
    'openPositionCount',
    'valuedOpenPositionCount',
    'missingValuations',
];

export const REAL_ACCOUNT_XIRR_UNAVAILABLE_REASON =
    'XIRR is computed per currency from the combined dated investor cash flows of all accounts in the currency; the overview summary carries no per-account dated cash-flow series, so a per-account XIRR is not computed.';
export const REAL_DRAWDOWN_UNAVAILABLE_REASON =
    'Drawdown needs a dated series of portfolio values; the ledger records valuations only as manual observations, so no portfolio value series is computed and no drawdown is estimated. Drawdown is available for paper portfolios, which replay dated valuations.';

const REAL_HOLDING_KEYS: readonly string[] = [
    'instrumentName',
    'accountId',
    'accountName',
    'instrumentType',
    'quantity',
    'marketValue',
    'weightPercent',
    'unrealizedGain',
    'valuationAsOf',
    'valuationSource',
];

const REAL_UNVALUED_HOLDING_KEYS: readonly string[] = [
    'instrumentName',
    'accountId',
    'accountName',
];

/**
 * Build consolidated holdings from one real-ledger holding list
 * (one currency's list, or one breakdown account's list). Valued
 * holdings aggregate per (instrument name, instrument type): the
 * overview summary carries no instrument id, so the name+type pair
 * is the identity. Two different instruments sharing a name and type
 * would aggregate — the family limitations say so, and the
 * quantity-weighted price check below rejects inconsistent
 * aggregations instead of silently averaging them. When
 * `expectedAccount` is supplied, every holding must be attributed to
 * that investment account by id and name; a holding placed under the
 * wrong account is rejected rather than re-attributed. Unvalued
 * holdings carry quantity 0: the overview summary does not itemise
 * their quantities.
 */
function buildRealHoldings(
    topHoldings: readonly unknown[],
    unvaluedHoldings: readonly unknown[],
    label: string,
    expectedAccount?: { readonly accountId: string; readonly accountName: string },
): ConsolidatedHoldingInput[] {
    interface AggregatedHolding {
        instrumentName: string;
        instrumentType: string;
        quantity: number;
        costBasisMinorUnits: number;
        valueMinorUnits: number;
        unrealizedPnlMinorUnits: number;
        pricesMinorUnits: number[];
    }
    const aggregated = new Map<string, AggregatedHolding>();
    for (const [index, holding] of topHoldings.entries()) {
        const holdingLabel = `${label} holding ${String(index)}`;
        if (!isRecord(holding)) {
            throw new RangeError(`${holdingLabel} must be an object.`);
        }
        rejectUnknownKeys(holding, REAL_HOLDING_KEYS, holdingLabel);
        const instrumentName = requireNonEmptyString(
            holding['instrumentName'],
            `${holdingLabel} instrumentName`,
        );
        const accountName = requireNonEmptyString(
            holding['accountName'],
            `${holdingLabel} accountName`,
        );
        if (expectedAccount !== undefined) {
            const accountId = requireNonEmptyString(
                holding['accountId'],
                `${holdingLabel} accountId`,
            );
            if (accountId !== expectedAccount.accountId) {
                throw new RangeError(
                    `${holdingLabel} (${instrumentName}) is attributed to investment account ${accountId}, not to ${expectedAccount.accountId}; a holding placed under the wrong account is rejected rather than re-attributed.`,
                );
            }
            if (accountName !== expectedAccount.accountName) {
                throw new RangeError(
                    `${holdingLabel} (${instrumentName}) carries account name ${accountName}, not ${expectedAccount.accountName}.`,
                );
            }
        }
        const instrumentType = requireNonEmptyString(
            holding['instrumentType'],
            `${holdingLabel} instrumentType`,
        );
        const quantity = requireFiniteNumber(holding['quantity'], `${holdingLabel} quantity`);
        if (quantity < 0) {
            throw new RangeError(`${holdingLabel} quantity must not be negative.`);
        }
        if (holding['marketValue'] === null || holding['marketValue'] === undefined) {
            throw new RangeError(
                `${holdingLabel} (${instrumentName}) is listed as a valued holding but carries no market value; unvalued holdings belong in unvaluedHoldings.`,
            );
        }
        const valueMinorUnits = toMinorUnits(
            requireFiniteNumber(holding['marketValue'], `${holdingLabel} market value`),
            `${holdingLabel} market value`,
        );
        if (holding['unrealizedGain'] === null || holding['unrealizedGain'] === undefined) {
            throw new RangeError(
                `${holdingLabel} (${instrumentName}) is listed as a valued holding but carries no unrealised gain.`,
            );
        }
        const unrealizedPnlMinorUnits = toMinorUnits(
            requireFiniteNumber(holding['unrealizedGain'], `${holdingLabel} unrealised gain`),
            `${holdingLabel} unrealised gain`,
        );
        if (quantity === 0) {
            throw new RangeError(
                `${holdingLabel} (${instrumentName}) quantity must be positive; a zero-quantity holding is not reported.`,
            );
        }
        const priceMinorUnits = valueMinorUnits / quantity;
        // The aggregation key is the JSON encoding of the
        // [instrumentName, instrumentType] pair: a separator-joined
        // key would collide when a name or type itself contains the
        // separator (the F1 separator-collision class — e.g. a NUL
        // inside a caller-supplied name), silently merging two
        // different instruments. JSON-array keys cannot collide for
        // distinct pairs (C5-1).
        const key = JSON.stringify([instrumentName, instrumentType]);
        const existing = aggregated.get(key);
        if (existing === undefined) {
            aggregated.set(key, {
                instrumentName,
                instrumentType,
                quantity,
                costBasisMinorUnits: valueMinorUnits - unrealizedPnlMinorUnits,
                valueMinorUnits,
                unrealizedPnlMinorUnits,
                pricesMinorUnits: [priceMinorUnits],
            });
        } else {
            existing.quantity += quantity;
            existing.costBasisMinorUnits += valueMinorUnits - unrealizedPnlMinorUnits;
            existing.valueMinorUnits += valueMinorUnits;
            existing.unrealizedPnlMinorUnits += unrealizedPnlMinorUnits;
            existing.pricesMinorUnits.push(priceMinorUnits);
        }
    }
    const holdings: ConsolidatedHoldingInput[] = [];
    for (const entry of [...aggregated.values()].sort(
        (a, b) =>
            a.instrumentName.localeCompare(b.instrumentName) ||
            a.instrumentType.localeCompare(b.instrumentType),
    )) {
        // The aggregated price must be one price: holdings of the same
        // instrument at different per-unit prices would make the
        // consolidated current price ambiguous, so the aggregation is
        // rejected rather than averaged.
        const firstPrice = entry.pricesMinorUnits[0];
        if (
            firstPrice === undefined ||
            entry.pricesMinorUnits.some((price) => Math.abs(price - firstPrice) > 1e-6)
        ) {
            throw new RangeError(
                `${label} holdings for ${entry.instrumentName} (${entry.instrumentType}) carry different per-unit prices across accounts; the consolidated current price would be ambiguous, so the aggregation is rejected rather than averaged.`,
            );
        }
        // The per-unit price is already in minor units; it must be a
        // whole number of paise — a fractional-paise price would make
        // the consolidated holding value unrepresentable.
        if (Math.abs(firstPrice - Math.round(firstPrice)) > 1e-6) {
            throw new RangeError(
                `${label} holding ${entry.instrumentName} (${entry.instrumentType}) has a per-unit price of ${String(firstPrice)} minor units, which is not a whole number of paise; real household figures are never rounded to fit.`,
            );
        }
        const priceMinorUnits = Math.round(firstPrice);
        if (Math.abs(entry.quantity * priceMinorUnits - entry.valueMinorUnits) > 1e-6) {
            throw new RangeError(
                `${label} holding ${entry.instrumentName} (${entry.instrumentType}) value (${String(entry.valueMinorUnits)} minor units) does not equal quantity x current price (${String(entry.quantity)} x ${String(priceMinorUnits)} minor units) in whole paise.`,
            );
        }
        holdings.push({
            instrumentId: `${entry.instrumentName} (${entry.instrumentType})`,
            instrumentName: entry.instrumentName,
            assetClass: entry.instrumentType,
            quantity: entry.quantity,
            costBasisMinorUnits: entry.costBasisMinorUnits,
            currentPriceMinorUnits: priceMinorUnits,
            valueMinorUnits: entry.valueMinorUnits,
            unrealizedPnlMinorUnits: entry.unrealizedPnlMinorUnits,
        });
    }
    for (const [index, holding] of unvaluedHoldings.entries()) {
        const holdingLabel = `${label} unvalued holding ${String(index)}`;
        if (!isRecord(holding)) {
            throw new RangeError(`${holdingLabel} must be an object.`);
        }
        rejectUnknownKeys(holding, REAL_UNVALUED_HOLDING_KEYS, holdingLabel);
        const instrumentName = requireNonEmptyString(
            holding['instrumentName'],
            `${holdingLabel} instrumentName`,
        );
        const accountName = requireNonEmptyString(
            holding['accountName'],
            `${holdingLabel} accountName`,
        );
        if (expectedAccount !== undefined) {
            const accountId = requireNonEmptyString(
                holding['accountId'],
                `${holdingLabel} accountId`,
            );
            if (accountId !== expectedAccount.accountId) {
                throw new RangeError(
                    `${holdingLabel} (${instrumentName}) is attributed to investment account ${accountId}, not to ${expectedAccount.accountId}; a holding placed under the wrong account is rejected rather than re-attributed.`,
                );
            }
            if (accountName !== expectedAccount.accountName) {
                throw new RangeError(
                    `${holdingLabel} (${instrumentName}) carries account name ${accountName}, not ${expectedAccount.accountName}.`,
                );
            }
        }
        holdings.push({
            instrumentId: `${instrumentName} (unvalued holding)`,
            instrumentName,
            quantity: 0,
            costBasisMinorUnits: 0,
            currentPriceMinorUnits: null,
            valueMinorUnits: null,
            unrealizedPnlMinorUnits: null,
        });
    }
    holdings.sort((a, b) => a.instrumentId.localeCompare(b.instrumentId));
    return holdings;
}

/**
 * The summary's unrealised gain and market value must agree with the
 * recomputed valued holdings: the adapter recomputes, it does not
 * trust precomputed totals. `marketValue`/`unrealizedGain` are null
 * exactly when a holding is unvalued; that is the expected shape.
 */
function checkRealHoldingTotals(
    label: string,
    marketValue: number | null,
    unrealizedGain: number | null,
    holdings: readonly ConsolidatedHoldingInput[],
): void {
    const valuedHoldings = holdings.filter((holding) => holding.valueMinorUnits !== null);
    const holdingsUnrealized = valuedHoldings.reduce(
        (sum, holding) => sum + (holding.unrealizedPnlMinorUnits ?? 0),
        0,
    );
    if (unrealizedGain !== null) {
        const unrealizedMinorUnits = toMinorUnits(
            requireFiniteNumber(unrealizedGain, `${label} unrealised gain`),
            `${label} unrealised gain`,
        );
        if (unrealizedMinorUnits !== holdingsUnrealized) {
            throw new RangeError(
                `${label} unrealised gain (${String(unrealizedMinorUnits)} minor units) does not equal the holdings unrealised gain recomputed from positions (${String(holdingsUnrealized)} minor units).`,
            );
        }
    } else if (holdings.some((holding) => holding.valueMinorUnits === null)) {
        // Unrealised gain is null exactly when a holding is unvalued;
        // that is the expected shape, so no check is needed here.
    } else {
        throw new RangeError(
            `${label} unrealised gain is null but every holding is valued; an unavailable total must be explained by an unvalued holding.`,
        );
    }
    if (marketValue !== null) {
        const marketValueMinorUnits = toMinorUnits(
            requireFiniteNumber(marketValue, `${label} market value`),
            `${label} market value`,
        );
        const holdingsValue = valuedHoldings.reduce(
            (sum, holding) => sum + (holding.valueMinorUnits ?? 0),
            0,
        );
        if (marketValueMinorUnits !== holdingsValue) {
            throw new RangeError(
                `${label} market value (${String(marketValueMinorUnits)} minor units) does not equal the holdings value recomputed from positions (${String(holdingsValue)} minor units).`,
            );
        }
    } else if (!holdings.some((holding) => holding.valueMinorUnits === null)) {
        throw new RangeError(
            `${label} market value is null but every holding is valued; an unavailable total must be explained by an unvalued holding.`,
        );
    }
}

export function realLedgerCurrencyToConsolidatedAccount(
    summary: RealLedgerCurrencySummaryInput,
): ConsolidatedAccountInput {
    const raw: unknown = summary;
    if (!isRecord(raw)) {
        throw new RangeError('Real-ledger currency summary must be an object.');
    }
    rejectUnknownKeys(raw, REAL_SUMMARY_KEYS, 'Real-ledger currency summary');
    const currency = requireCurrency(summary.currency, 'Real-ledger currency');
    const asOf = requireCanonicalTimestamp(summary.asOfDate, 'Real-ledger asOfDate');
    const costBasisMinorUnits = toMinorUnits(
        requireFiniteNumber(summary.costBasis, 'Real-ledger cost basis'),
        'Real-ledger cost basis',
    );
    if (costBasisMinorUnits < 0) {
        throw new RangeError('Real-ledger cost basis must not be negative.');
    }
    const realizedPnlMinorUnits = toMinorUnits(
        requireFiniteNumber(summary.realizedGain, 'Real-ledger realised gain'),
        'Real-ledger realised gain',
    );
    const dividendIncomeMinorUnits = toMinorUnits(
        requireFiniteNumber(summary.dividendIncome, 'Real-ledger dividend income'),
        'Real-ledger dividend income',
    );
    const interestIncomeMinorUnits = toMinorUnits(
        requireFiniteNumber(summary.interestIncome, 'Real-ledger interest income'),
        'Real-ledger interest income',
    );
    const feesMinorUnits = toMinorUnits(
        requireFiniteNumber(summary.fees, 'Real-ledger fees'),
        'Real-ledger fees',
    );
    const taxesMinorUnits = toMinorUnits(
        requireFiniteNumber(summary.taxes, 'Real-ledger taxes'),
        'Real-ledger taxes',
    );
    for (const [label, value] of [
        ['dividend income', dividendIncomeMinorUnits],
        ['interest income', interestIncomeMinorUnits],
        ['fees', feesMinorUnits],
        ['taxes', taxesMinorUnits],
    ] as const) {
        if (value < 0) {
            throw new RangeError(`Real-ledger ${label} must not be negative.`);
        }
    }
    if (!isRecord(summary.cash)) {
        throw new RangeError(
            'Real-ledger cash must be an object with a status, balance and reason.',
        );
    }
    rejectUnknownKeys(summary.cash, ['status', 'balance', 'reason'], 'Real-ledger cash');
    // Read through unknown: a JavaScript caller may supply any value,
    // and the typed union would otherwise make the second comparison
    // look unreachable.
    const cashStatus: unknown = summary.cash.status;
    if (cashStatus !== 'available' && cashStatus !== 'unavailable') {
        throw new RangeError("Real-ledger cash status must be 'available' or 'unavailable'.");
    }
    const cashMinorUnits =
        summary.cash.status === 'available'
            ? toMinorUnits(
                  requireFiniteNumber(summary.cash.balance, 'Real-ledger cash balance'),
                  'Real-ledger cash balance',
              )
            : null;
    if (cashMinorUnits !== null && cashMinorUnits < 0) {
        throw new RangeError('Real-ledger cash balance must not be negative.');
    }
    const cashUnavailableReason =
        summary.cash.status === 'available'
            ? null
            : requireNonEmptyString(summary.cash.reason, 'Real-ledger cash unavailable reason');
    if (!isRecord(summary.performance)) {
        throw new RangeError(
            'Real-ledger performance must be an object with a status, XIRR and reason.',
        );
    }
    rejectUnknownKeys(
        summary.performance,
        ['status', 'xirr', 'reason', 'terminalValue', 'cashFlowCount'],
        'Real-ledger performance',
    );
    const performanceStatus: unknown = summary.performance.status;
    if (performanceStatus !== 'available' && performanceStatus !== 'unavailable') {
        throw new RangeError(
            "Real-ledger performance status must be 'available' or 'unavailable'.",
        );
    }
    const xirr =
        summary.performance.status === 'available'
            ? requireFiniteNumber(summary.performance.xirr, 'Real-ledger XIRR')
            : null;
    const xirrUnavailableReason =
        summary.performance.status === 'available'
            ? null
            : requireNonEmptyString(
                  summary.performance.reason,
                  'Real-ledger XIRR unavailable reason',
              );
    if (!Array.isArray(summary.topHoldings) || !Array.isArray(summary.unvaluedHoldings)) {
        throw new RangeError('Real-ledger holdings must be arrays.');
    }

    const holdings = buildRealHoldings(
        summary.topHoldings,
        summary.unvaluedHoldings,
        'Real-ledger',
    );
    // The summary's unrealised gain and market value must agree with
    // the recomputed valued holdings: the adapter recomputes, it does
    // not trust precomputed totals. The cost basis is NOT checked
    // against the holdings sum here — unvalued holdings carry cost
    // basis the summary does not itemise per holding, so the account
    // cost basis is the summary figure and `buildConsolidatedHoldingsReport()`
    // enforces that it is at least the valued holdings' cost sum and
    // exactly equal to it when nothing is unvalued.
    checkRealHoldingTotals('Real-ledger', summary.marketValue, summary.unrealizedGain, holdings);

    return {
        accountId: `real-ledger:${currency}`,
        accountName: `Real investment ledger (${currency})`,
        kind: 'real',
        currency,
        asOf,
        initialCapitalMinorUnits: null,
        cashMinorUnits,
        ...(cashUnavailableReason !== null ? { cashUnavailableReason } : {}),
        holdings,
        costBasisMinorUnits,
        realizedPnlMinorUnits,
        dividendIncomeMinorUnits,
        interestIncomeMinorUnits,
        feesMinorUnits,
        taxesMinorUnits,
        xirr,
        xirrUnavailableReason,
        maxDrawdown: null,
        maxDrawdownUnavailableReason: REAL_DRAWDOWN_UNAVAILABLE_REASON,
        notes: [
            'Real-ledger entry: one entry per currency, because reconciled cash is known per currency, not per real account. Holdings are aggregated per instrument name and type across real accounts.',
            ...(summary.unvaluedHoldings.length > 0
                ? [
                      'Unvalued real holdings carry quantity 0 in this entry: the overview summary does not itemise their quantities. Their cost basis is included in the account cost basis; their quantities are listed in the investment ledger, not in this report.',
                  ]
                : []),
        ],
    };
}

const REAL_ACCOUNT_BREAKDOWN_KEYS: readonly string[] = [
    'accountId',
    'accountName',
    'costBasis',
    'marketValue',
    'realizedGain',
    'unrealizedGain',
    'dividendIncome',
    'interestIncome',
    'fees',
    'taxes',
    'cash',
    'topHoldings',
    'unvaluedHoldings',
];

/**
 * Map one per-currency real-ledger summary to one consolidated
 * account input per real investment account, where the summary
 * evidences per-account cash — and to the single currency-level
 * entry where it does not.
 *
 * Split (one entry per real investment account, id
 * `real-ledger:<currency>:<investmentAccountId>`): only when the
 * summary carries a per-account breakdown (`accounts`) and every
 * breakdown account carries an available reconciled cash balance.
 * Each split entry carries that account's own holdings (attributed by
 * investment account id — a holding placed under the wrong account
 * is rejected), cost basis, gains, income, fees and taxes. The cash
 * is the exact sum of the account's reconciled cash-account balances;
 * no currency total is ever split by proportion. The breakdown must
 * reconcile exactly to the currency-level summary (every figure sum,
 * and the per-account holdings re-aggregated must reproduce the
 * currency-level holdings); a breakdown that disagrees with its
 * currency summary is rejected, never silently preferred.
 *
 * Fallback (one entry per currency, id `real-ledger:<currency>`):
 * when the summary carries no breakdown, or when any breakdown
 * account's cash is unavailable, or when the currency cash itself is
 * unavailable. The currency-level entry is then reported as-is and
 * the limitation is stated in the entry notes: no cash is allocated
 * between accounts. An inconsistent breakdown is NOT a fallback
 * trigger — it is rejected.
 *
 * The currency XIRR is never attributed to a split account: it is
 * computed from the combined dated cash flows of all accounts in the
 * currency, and the summary carries no per-account dated cash-flow
 * series. Split accounts therefore carry XIRR unavailable with the
 * per-account reason. Drawdown is unavailable for real accounts for
 * the same reason as the unsplit entry.
 */
export function realLedgerCurrencyToConsolidatedAccounts(
    summary: RealLedgerCurrencySummaryInput,
): ConsolidatedAccountInput[] {
    // The currency-level figures are validated first, exactly as the
    // unsplit adapter validates them; the returned account is the
    // fallback when the summary does not evidence per-account cash,
    // and its figures are the cross-check baseline for the breakdown.
    const fallback = realLedgerCurrencyToConsolidatedAccount(summary);
    const breakdown = summary.accounts;
    if (breakdown === undefined) {
        return [fallback];
    }
    if (!Array.isArray(breakdown) || breakdown.length === 0) {
        throw new RangeError(
            'Real-ledger account breakdown must be a non-empty array when supplied; an empty breakdown evidences no account.',
        );
    }
    const currency = fallback.currency;
    const asOf = fallback.asOf;

    interface ValidatedBreakdownAccount {
        accountId: string;
        accountName: string;
        holdings: ConsolidatedHoldingInput[];
        costBasisMinorUnits: number;
        realizedPnlMinorUnits: number;
        dividendIncomeMinorUnits: number;
        interestIncomeMinorUnits: number;
        feesMinorUnits: number;
        taxesMinorUnits: number;
        cashMinorUnits: number | null;
        cashUnavailableReason: string | null;
    }
    const seenAccountIds = new Set<string>();
    const validated: ValidatedBreakdownAccount[] = [];
    for (const [index, entry] of breakdown.entries()) {
        const label = `Real-ledger account ${String(index)}`;
        if (!isRecord(entry)) {
            throw new RangeError(`${label} must be an object.`);
        }
        rejectUnknownKeys(entry, REAL_ACCOUNT_BREAKDOWN_KEYS, label);
        const accountId = requireNonEmptyString(entry['accountId'], `${label} accountId`);
        if (seenAccountIds.has(accountId)) {
            throw new RangeError(
                `${label} duplicates investment account ${accountId}; each real account may appear once in a breakdown.`,
            );
        }
        seenAccountIds.add(accountId);
        const accountName = requireNonEmptyString(entry['accountName'], `${label} accountName`);
        const costBasisMinorUnits = toMinorUnits(
            requireFiniteNumber(entry['costBasis'], `${label} cost basis`),
            `${label} cost basis`,
        );
        if (costBasisMinorUnits < 0) {
            throw new RangeError(`${label} cost basis must not be negative.`);
        }
        const realizedPnlMinorUnits = toMinorUnits(
            requireFiniteNumber(entry['realizedGain'], `${label} realised gain`),
            `${label} realised gain`,
        );
        const dividendIncomeMinorUnits = toMinorUnits(
            requireFiniteNumber(entry['dividendIncome'], `${label} dividend income`),
            `${label} dividend income`,
        );
        const interestIncomeMinorUnits = toMinorUnits(
            requireFiniteNumber(entry['interestIncome'], `${label} interest income`),
            `${label} interest income`,
        );
        const feesMinorUnits = toMinorUnits(
            requireFiniteNumber(entry['fees'], `${label} fees`),
            `${label} fees`,
        );
        const taxesMinorUnits = toMinorUnits(
            requireFiniteNumber(entry['taxes'], `${label} taxes`),
            `${label} taxes`,
        );
        for (const [fieldLabel, value] of [
            ['dividend income', dividendIncomeMinorUnits],
            ['interest income', interestIncomeMinorUnits],
            ['fees', feesMinorUnits],
            ['taxes', taxesMinorUnits],
        ] as const) {
            if (value < 0) {
                throw new RangeError(`${label} ${fieldLabel} must not be negative.`);
            }
        }
        if (!isRecord(entry['cash'])) {
            throw new RangeError(
                `${label} cash must be an object with a status, balance and reason.`,
            );
        }
        rejectUnknownKeys(entry['cash'], ['status', 'balance', 'reason'], `${label} cash`);
        const cashStatus: unknown = entry['cash']['status'];
        if (cashStatus !== 'available' && cashStatus !== 'unavailable') {
            throw new RangeError(`${label} cash status must be 'available' or 'unavailable'.`);
        }
        const cashMinorUnits =
            cashStatus === 'available'
                ? toMinorUnits(
                      requireFiniteNumber(entry['cash']['balance'], `${label} cash balance`),
                      `${label} cash balance`,
                  )
                : null;
        if (cashMinorUnits !== null && cashMinorUnits < 0) {
            throw new RangeError(`${label} cash balance must not be negative.`);
        }
        const cashUnavailableReason =
            cashStatus === 'available'
                ? null
                : requireNonEmptyString(
                      entry['cash']['reason'],
                      `${label} cash unavailable reason`,
                  );
        if (!Array.isArray(entry['topHoldings']) || !Array.isArray(entry['unvaluedHoldings'])) {
            throw new RangeError(`${label} holdings must be arrays.`);
        }
        const holdings = buildRealHoldings(entry['topHoldings'], entry['unvaluedHoldings'], label, {
            accountId,
            accountName,
        });
        checkRealHoldingTotals(
            label,
            entry['marketValue'] as number | null,
            entry['unrealizedGain'] as number | null,
            holdings,
        );
        validated.push({
            accountId,
            accountName,
            holdings,
            costBasisMinorUnits,
            realizedPnlMinorUnits,
            dividendIncomeMinorUnits,
            interestIncomeMinorUnits,
            feesMinorUnits,
            taxesMinorUnits,
            cashMinorUnits,
            cashUnavailableReason,
        });
    }

    // Cross-checks against the currency-level figures: the breakdown
    // must reconcile exactly to the summary it refines. Any
    // disagreement is a defective summary and is rejected — the
    // adapter never silently prefers one level over the other.
    const sumOf = (pick: (account: ValidatedBreakdownAccount) => number): number =>
        validated.reduce((total, account) => total + pick(account), 0);
    const checkSum = (label: string, actual: number, expected: number): void => {
        if (actual !== expected) {
            throw new RangeError(
                `Real-ledger account breakdown ${label} (${String(actual)} minor units) does not equal the currency summary figure (${String(expected)} minor units).`,
            );
        }
    };
    checkSum(
        'cost basis',
        sumOf((account) => account.costBasisMinorUnits),
        fallback.costBasisMinorUnits,
    );
    checkSum(
        'realised gain',
        sumOf((account) => account.realizedPnlMinorUnits),
        fallback.realizedPnlMinorUnits,
    );
    checkSum(
        'dividend income',
        sumOf((account) => account.dividendIncomeMinorUnits),
        fallback.dividendIncomeMinorUnits,
    );
    checkSum(
        'interest income',
        sumOf((account) => account.interestIncomeMinorUnits),
        fallback.interestIncomeMinorUnits,
    );
    checkSum(
        'fees',
        sumOf((account) => account.feesMinorUnits),
        fallback.feesMinorUnits,
    );
    checkSum(
        'taxes',
        sumOf((account) => account.taxesMinorUnits),
        fallback.taxesMinorUnits,
    );
    // Holdings coverage: re-aggregating the per-account valued
    // holdings per instrument must reproduce the currency-level
    // holdings exactly, and the unvalued instrument names must match
    // as a multiset. A holding missing, duplicated or moved between
    // accounts changes a sum here. (A swap of identical holdings
    // between two same-named accounts would not change any figure;
    // the overview builds both levels from the same positions list,
    // so the levels agree by construction there.)
    const currencyValued = new Map(
        fallback.holdings
            .filter((holding) => holding.valueMinorUnits !== null)
            .map((holding) => [holding.instrumentId, holding]),
    );
    interface NestedValued {
        quantity: number;
        costBasisMinorUnits: number;
        valueMinorUnits: number;
        unrealizedPnlMinorUnits: number;
    }
    const nestedValued = new Map<string, NestedValued>();
    const nestedUnvaluedNames: string[] = [];
    for (const account of validated) {
        for (const holding of account.holdings) {
            if (holding.valueMinorUnits === null) {
                nestedUnvaluedNames.push(holding.instrumentName ?? holding.instrumentId);
                continue;
            }
            const existing = nestedValued.get(holding.instrumentId);
            if (existing === undefined) {
                nestedValued.set(holding.instrumentId, {
                    quantity: holding.quantity,
                    costBasisMinorUnits: holding.costBasisMinorUnits,
                    valueMinorUnits: holding.valueMinorUnits,
                    unrealizedPnlMinorUnits: holding.unrealizedPnlMinorUnits ?? 0,
                });
            } else {
                existing.quantity += holding.quantity;
                existing.costBasisMinorUnits += holding.costBasisMinorUnits;
                existing.valueMinorUnits += holding.valueMinorUnits;
                existing.unrealizedPnlMinorUnits += holding.unrealizedPnlMinorUnits ?? 0;
            }
        }
    }
    if (nestedValued.size !== currencyValued.size) {
        throw new RangeError(
            'Real-ledger account breakdown valued holdings do not cover the currency summary holdings; a holding is missing or extra.',
        );
    }
    for (const [instrumentId, nested] of nestedValued) {
        const currencyHolding = currencyValued.get(instrumentId);
        if (
            currencyHolding === undefined ||
            nested.quantity !== currencyHolding.quantity ||
            nested.costBasisMinorUnits !== currencyHolding.costBasisMinorUnits ||
            nested.valueMinorUnits !== currencyHolding.valueMinorUnits ||
            nested.unrealizedPnlMinorUnits !== (currencyHolding.unrealizedPnlMinorUnits ?? 0)
        ) {
            throw new RangeError(
                `Real-ledger account breakdown holdings for ${instrumentId} do not equal the currency summary holding.`,
            );
        }
    }
    const currencyUnvaluedNames = fallback.holdings
        .filter((holding) => holding.valueMinorUnits === null)
        .map((holding) => holding.instrumentName ?? holding.instrumentId)
        .sort();
    nestedUnvaluedNames.sort();
    if (JSON.stringify(nestedUnvaluedNames) !== JSON.stringify(currencyUnvaluedNames)) {
        throw new RangeError(
            'Real-ledger account breakdown unvalued holdings do not match the currency summary unvalued holdings.',
        );
    }

    // Split only what the source data evidences: every breakdown
    // account must carry an available reconciled cash balance, and
    // the currency cash must be available too. When any account's
    // cash is unavailable, the currency-level entry is kept instead
    // — with the reason stated — and no cash is allocated between
    // accounts.
    const unattributed = validated.filter((account) => account.cashMinorUnits === null);
    const fallbackCashMinorUnits = fallback.cashMinorUnits;
    if (unattributed.length > 0 || fallbackCashMinorUnits === null) {
        const reasons = unattributed.map(
            (account) =>
                `${account.accountId}: ${account.cashUnavailableReason ?? 'cash unavailable'}`,
        );
        if (fallbackCashMinorUnits === null) {
            reasons.push('currency reconciled cash is unavailable');
        }
        return [
            {
                ...fallback,
                notes: [
                    ...(fallback.notes ?? []),
                    `Per-account cash splitting was not applied: cash cannot be attributed to an account (${reasons.join('; ')}); the currency-level reconciled cash figure is reported instead and no cash was allocated between accounts.`,
                ],
            },
        ];
    }
    checkSum(
        'cash',
        sumOf((account) => account.cashMinorUnits ?? 0),
        fallbackCashMinorUnits,
    );

    return validated.map((account) => {
        const hasUnvalued = account.holdings.some((holding) => holding.valueMinorUnits === null);
        return {
            accountId: `real-ledger:${currency}:${account.accountId}`,
            accountName: account.accountName,
            kind: 'real' as const,
            currency,
            asOf,
            initialCapitalMinorUnits: null,
            cashMinorUnits: account.cashMinorUnits as number,
            holdings: account.holdings,
            costBasisMinorUnits: account.costBasisMinorUnits,
            realizedPnlMinorUnits: account.realizedPnlMinorUnits,
            dividendIncomeMinorUnits: account.dividendIncomeMinorUnits,
            interestIncomeMinorUnits: account.interestIncomeMinorUnits,
            feesMinorUnits: account.feesMinorUnits,
            taxesMinorUnits: account.taxesMinorUnits,
            xirr: null,
            xirrUnavailableReason: REAL_ACCOUNT_XIRR_UNAVAILABLE_REASON,
            maxDrawdown: null,
            maxDrawdownUnavailableReason: REAL_DRAWDOWN_UNAVAILABLE_REASON,
            notes: [
                'Real-ledger entry for one investment account: cash is the reconciled balance of the cash accounts belonging to this account; holdings, cost basis, realised and unrealised gains, income, fees and taxes are the figures for this account from the portfolio overview. The currency XIRR is not attributed to this account.',
                ...(hasUnvalued
                    ? [
                          'Unvalued real holdings carry quantity 0 in this entry: the overview summary does not itemise their quantities. Their cost basis is included in the account cost basis; their quantities are listed in the investment ledger, not in this report.',
                      ]
                    : []),
            ],
        };
    });
}

function summarizeAccount(account: ConsolidatedAccountInput): ConsolidatedAccountSummary {
    const valued = account.holdings.filter((holding) => holding.valueMinorUnits !== null);
    const unvalued = account.holdings.filter((holding) => holding.valueMinorUnits === null);
    const holdingsValueMinorUnits =
        unvalued.length > 0
            ? null
            : valued.reduce((sum, holding) => sum + (holding.valueMinorUnits ?? 0), 0);
    const unrealizedPnlMinorUnits =
        unvalued.length > 0
            ? null
            : valued.reduce((sum, holding) => sum + (holding.unrealizedPnlMinorUnits ?? 0), 0);
    const incompletenessReasons: string[] = [];
    for (const holding of unvalued) {
        incompletenessReasons.push(
            `Holding ${holding.instrumentName ?? holding.instrumentId} has no eligible valuation on or before ${account.asOf.slice(0, 10)}.`,
        );
    }
    if (account.cashMinorUnits === null) {
        incompletenessReasons.push(
            `Cash is unavailable: ${account.cashUnavailableReason ?? 'no reason recorded'}`,
        );
    }
    const complete = incompletenessReasons.length === 0;
    const netGainMinorUnits =
        unrealizedPnlMinorUnits === null
            ? null
            : account.realizedPnlMinorUnits +
              unrealizedPnlMinorUnits +
              account.dividendIncomeMinorUnits +
              account.interestIncomeMinorUnits -
              account.feesMinorUnits -
              account.taxesMinorUnits;
    const totalValueMinorUnits =
        holdingsValueMinorUnits === null || account.cashMinorUnits === null
            ? null
            : holdingsValueMinorUnits + account.cashMinorUnits;
    const totalValueUnavailableReason =
        totalValueMinorUnits !== null
            ? null
            : holdingsValueMinorUnits === null
              ? 'Total value is unavailable: an open holding has no eligible valuation.'
              : `Total value is unavailable: reconciled cash is unavailable — ${account.cashUnavailableReason ?? 'no reason recorded'}`;
    const totalReturnOnCost =
        netGainMinorUnits === null || account.costBasisMinorUnits <= 0
            ? null
            : netGainMinorUnits / account.costBasisMinorUnits;
    const totalReturnOnCostUnavailableReason =
        totalReturnOnCost !== null
            ? null
            : netGainMinorUnits === null
              ? 'Total return on open cost is unavailable: an open holding has no eligible valuation.'
              : 'Total return on open cost is unavailable: there is no open cost basis to divide by.';
    return {
        accountId: account.accountId,
        accountName: account.accountName ?? account.accountId,
        kind: account.kind,
        currency: account.currency,
        asOf: account.asOf,
        initialCapitalMinorUnits: account.initialCapitalMinorUnits ?? null,
        cashMinorUnits: account.cashMinorUnits,
        cashUnavailableReason: account.cashUnavailableReason ?? null,
        holdingsValueMinorUnits,
        costBasisMinorUnits: account.costBasisMinorUnits,
        realizedPnlMinorUnits: account.realizedPnlMinorUnits,
        unrealizedPnlMinorUnits,
        dividendIncomeMinorUnits: account.dividendIncomeMinorUnits,
        interestIncomeMinorUnits: account.interestIncomeMinorUnits,
        feesMinorUnits: account.feesMinorUnits,
        taxesMinorUnits: account.taxesMinorUnits,
        netGainMinorUnits,
        totalValueMinorUnits,
        totalValueUnavailableReason,
        totalReturnOnCost,
        totalReturnOnCostUnavailableReason,
        xirr: account.xirr,
        xirrUnavailableReason: account.xirrUnavailableReason,
        maxDrawdown: account.maxDrawdown,
        maxDrawdownUnavailableReason: account.maxDrawdownUnavailableReason,
        holdingCount: account.holdings.length,
        valuedHoldingCount: valued.length,
        unvaluedHoldingCount: unvalued.length,
        complete,
        incompletenessReasons,
    };
}

/**
 * Build one consolidated family holdings report from validated
 * per-account inputs. Accounts are grouped by currency; every family
 * figure is a sum over the accounts in that currency, with
 * valuation-dependent totals suppressed when any account in the
 * currency is incomplete (see the module docs). The input accounts
 * are validated fail-closed first; unknown fields, duplicate account
 * ids, duplicate holdings within an account, non-integer paise and
 * metric value/reason disagreements are all rejected.
 */
export function buildConsolidatedHoldingsReport(
    input: ConsolidatedHoldingsInput,
): ConsolidatedHoldingsReport {
    const raw: unknown = input;
    if (!isRecord(raw)) {
        throw new RangeError('Consolidated holdings input must be an object.');
    }
    rejectUnknownKeys(raw, ['asOf', 'accounts'], 'Consolidated holdings input');
    if (!Array.isArray(input.accounts) || input.accounts.length === 0) {
        throw new RangeError('A consolidated holdings report requires at least one account.');
    }
    const accounts = input.accounts.map((account, index) => validateAccountInput(account, index));
    const seenAccountIds = new Set<string>();
    for (const account of accounts) {
        if (seenAccountIds.has(account.accountId)) {
            throw new RangeError(
                `Duplicate account id ${account.accountId}; each account may appear once in a consolidated report.`,
            );
        }
        seenAccountIds.add(account.accountId);
    }
    const sortedAccounts = [...accounts].sort((a, b) =>
        a.accountId < b.accountId ? -1 : a.accountId > b.accountId ? 1 : 0,
    );
    const latestAsOf = sortedAccounts
        .map((account) => account.asOf)
        .sort()
        .at(-1) as string;
    const asOf =
        input.asOf === undefined
            ? latestAsOf
            : requireCanonicalTimestamp(input.asOf, 'Family asOf');
    if (asOf < latestAsOf) {
        throw new RangeError(
            `Family as-of ${asOf} precedes the latest account as-of ${latestAsOf}; a family as-of before an account's figures would be incoherent.`,
        );
    }

    const limitations: string[] = [...CONSOLIDATED_LIMITATIONS];
    const distinctAsOf = [...new Set(sortedAccounts.map((account) => account.asOf))].sort();
    if (distinctAsOf.length > 1) {
        limitations.push(
            `Family totals combine accounts as of different dates (${distinctAsOf.join(', ')}); the family as-of is the latest, ${asOf}.`,
        );
    }
    for (const account of sortedAccounts) {
        for (const note of account.notes ?? []) {
            limitations.push(`${account.accountId}: ${note}`);
        }
    }

    const currencies = [...new Set(sortedAccounts.map((account) => account.currency))].sort();
    const families: ConsolidatedCurrencyFamily[] = currencies.map((currency) => {
        const currencyAccounts = sortedAccounts.filter((account) => account.currency === currency);
        const summaries = currencyAccounts.map((account) => summarizeAccount(account));
        const unvaluedHoldings: ConsolidatedUnvaluedHolding[] = [];
        for (const account of currencyAccounts) {
            for (const holding of account.holdings) {
                if (holding.valueMinorUnits === null) {
                    unvaluedHoldings.push({
                        accountId: account.accountId,
                        instrumentId: holding.instrumentId,
                        instrumentName: holding.instrumentName ?? holding.instrumentId,
                        reason: `Open holding has no eligible valuation on or before ${account.asOf.slice(0, 10)}.`,
                    });
                }
            }
        }
        unvaluedHoldings.sort(
            (a, b) =>
                a.instrumentName.localeCompare(b.instrumentName) ||
                a.accountId.localeCompare(b.accountId),
        );
        const cashUnavailable = summaries.filter((summary) => summary.cashMinorUnits === null);
        const cashMinorUnits =
            cashUnavailable.length > 0
                ? null
                : summaries.reduce((sum, summary) => sum + (summary.cashMinorUnits ?? 0), 0);
        const cashUnavailableReason =
            cashMinorUnits !== null
                ? null
                : cashUnavailable
                      .map(
                          (summary) =>
                              `${summary.accountId}: ${summary.cashUnavailableReason ?? 'cash unavailable'}`,
                      )
                      .join('; ');
        const holdingsValueMinorUnits =
            unvaluedHoldings.length > 0
                ? null
                : summaries.reduce(
                      (sum, summary) => sum + (summary.holdingsValueMinorUnits ?? 0),
                      0,
                  );
        const costBasisMinorUnits = summaries.reduce(
            (sum, summary) => sum + summary.costBasisMinorUnits,
            0,
        );
        const realizedPnlMinorUnits = summaries.reduce(
            (sum, summary) => sum + summary.realizedPnlMinorUnits,
            0,
        );
        const unrealizedPnlMinorUnits =
            holdingsValueMinorUnits === null
                ? null
                : summaries.reduce(
                      (sum, summary) => sum + (summary.unrealizedPnlMinorUnits ?? 0),
                      0,
                  );
        const dividendIncomeMinorUnits = summaries.reduce(
            (sum, summary) => sum + summary.dividendIncomeMinorUnits,
            0,
        );
        const interestIncomeMinorUnits = summaries.reduce(
            (sum, summary) => sum + summary.interestIncomeMinorUnits,
            0,
        );
        const feesMinorUnits = summaries.reduce((sum, summary) => sum + summary.feesMinorUnits, 0);
        const taxesMinorUnits = summaries.reduce(
            (sum, summary) => sum + summary.taxesMinorUnits,
            0,
        );
        const netGainMinorUnits =
            unrealizedPnlMinorUnits === null
                ? null
                : realizedPnlMinorUnits +
                  unrealizedPnlMinorUnits +
                  dividendIncomeMinorUnits +
                  interestIncomeMinorUnits -
                  feesMinorUnits -
                  taxesMinorUnits;
        const totalValueMinorUnits =
            holdingsValueMinorUnits === null || cashMinorUnits === null
                ? null
                : holdingsValueMinorUnits + cashMinorUnits;
        const totalValueUnavailableReason =
            totalValueMinorUnits !== null
                ? null
                : holdingsValueMinorUnits === null
                  ? 'Total value is unavailable: an open holding has no eligible valuation.'
                  : `Total value is unavailable: reconciled cash is unavailable — ${cashUnavailableReason ?? 'no reason recorded'}`;
        const totalReturnOnCost =
            netGainMinorUnits === null || costBasisMinorUnits <= 0
                ? null
                : netGainMinorUnits / costBasisMinorUnits;
        const totalReturnOnCostUnavailableReason =
            totalReturnOnCost !== null
                ? null
                : netGainMinorUnits === null
                  ? 'Total return on open cost is unavailable: an open holding has no eligible valuation.'
                  : 'Total return on open cost is unavailable: there is no open cost basis to divide by.';

        // Allocation by instrument: aggregate holdings across accounts.
        interface InstrumentBucket {
            key: string;
            label: string;
            assetClasses: Set<string>;
            quantity: number;
            costBasisMinorUnits: number;
            valueMinorUnits: number | null;
            accountIds: Set<string>;
        }
        const byInstrument = new Map<string, InstrumentBucket>();
        for (const account of currencyAccounts) {
            for (const holding of account.holdings) {
                if (holding.quantity === 0 && holding.valueMinorUnits === null) {
                    continue;
                }
                const existing = byInstrument.get(holding.instrumentId);
                if (existing === undefined) {
                    byInstrument.set(holding.instrumentId, {
                        key: holding.instrumentId,
                        label: holding.instrumentName ?? holding.instrumentId,
                        assetClasses: new Set(
                            holding.assetClass === undefined ? [] : [holding.assetClass],
                        ),
                        quantity: holding.quantity,
                        costBasisMinorUnits: holding.costBasisMinorUnits,
                        valueMinorUnits: holding.valueMinorUnits,
                        accountIds: new Set([account.accountId]),
                    });
                } else {
                    if (holding.assetClass !== undefined) {
                        existing.assetClasses.add(holding.assetClass);
                    }
                    existing.quantity += holding.quantity;
                    existing.costBasisMinorUnits += holding.costBasisMinorUnits;
                    existing.valueMinorUnits =
                        existing.valueMinorUnits === null || holding.valueMinorUnits === null
                            ? null
                            : existing.valueMinorUnits + holding.valueMinorUnits;
                    existing.accountIds.add(account.accountId);
                }
            }
        }
        const allocationByInstrument: ConsolidatedAllocationRow[] = [...byInstrument.values()]
            .map((bucket) => {
                const assetClass =
                    bucket.assetClasses.size === 0
                        ? CONSOLIDATED_UNCLASSIFIED_ASSET_CLASS
                        : bucket.assetClasses.size === 1
                          ? ([...bucket.assetClasses][0] as string)
                          : CONSOLIDATED_MIXED_ASSET_CLASS;
                return {
                    key: bucket.key,
                    label: bucket.label,
                    assetClass,
                    quantity: bucket.quantity,
                    costBasisMinorUnits: bucket.costBasisMinorUnits,
                    valueMinorUnits: bucket.valueMinorUnits,
                    weight:
                        bucket.valueMinorUnits === null ||
                        holdingsValueMinorUnits === null ||
                        holdingsValueMinorUnits <= 0
                            ? null
                            : bucket.valueMinorUnits / holdingsValueMinorUnits,
                    accountCount: bucket.accountIds.size,
                };
            })
            .sort(
                (a, b) =>
                    (b.valueMinorUnits ?? -1) - (a.valueMinorUnits ?? -1) ||
                    a.label.localeCompare(b.label),
            );

        // Allocation by asset class: holdings with no supplied class
        // fall in "unclassified"; an instrument held under different
        // classes appears under "mixed" in the instrument table and
        // contributes its value to each class it was actually held
        // under — so the class rows are built from holdings, not from
        // instrument rows, and their values sum to the family holdings
        // value exactly when every holding is valued.
        interface ClassBucket {
            valueMinorUnits: number | null;
            costBasisMinorUnits: number;
            accountIds: Set<string>;
        }
        const byClass = new Map<string, ClassBucket>();
        for (const account of currencyAccounts) {
            for (const holding of account.holdings) {
                if (holding.quantity === 0 && holding.valueMinorUnits === null) {
                    continue;
                }
                const className = holding.assetClass ?? CONSOLIDATED_UNCLASSIFIED_ASSET_CLASS;
                const existing = byClass.get(className);
                if (existing === undefined) {
                    byClass.set(className, {
                        valueMinorUnits: holding.valueMinorUnits,
                        costBasisMinorUnits: holding.costBasisMinorUnits,
                        accountIds: new Set([account.accountId]),
                    });
                } else {
                    existing.valueMinorUnits =
                        existing.valueMinorUnits === null || holding.valueMinorUnits === null
                            ? null
                            : existing.valueMinorUnits + holding.valueMinorUnits;
                    existing.costBasisMinorUnits += holding.costBasisMinorUnits;
                    existing.accountIds.add(account.accountId);
                }
            }
        }
        const allocationByAssetClass: ConsolidatedAllocationRow[] = [...byClass.entries()]
            .map(([className, bucket]) => ({
                key: className,
                label: className,
                assetClass: className,
                quantity: null,
                costBasisMinorUnits: bucket.costBasisMinorUnits,
                valueMinorUnits: bucket.valueMinorUnits,
                weight:
                    bucket.valueMinorUnits === null ||
                    holdingsValueMinorUnits === null ||
                    holdingsValueMinorUnits <= 0
                        ? null
                        : bucket.valueMinorUnits / holdingsValueMinorUnits,
                accountCount: bucket.accountIds.size,
            }))
            .sort(
                (a, b) =>
                    (b.valueMinorUnits ?? -1) - (a.valueMinorUnits ?? -1) ||
                    a.label.localeCompare(b.label),
            );

        const allocationByAccount: ConsolidatedAllocationRow[] = summaries
            .map((summary) => ({
                key: summary.accountId,
                label: summary.accountName,
                assetClass: null,
                quantity: null,
                costBasisMinorUnits: summary.costBasisMinorUnits,
                valueMinorUnits: summary.totalValueMinorUnits,
                weight:
                    summary.totalValueMinorUnits === null ||
                    totalValueMinorUnits === null ||
                    totalValueMinorUnits <= 0
                        ? null
                        : summary.totalValueMinorUnits / totalValueMinorUnits,
                accountCount: 1,
            }))
            .sort(
                (a, b) =>
                    (b.valueMinorUnits ?? -1) - (a.valueMinorUnits ?? -1) ||
                    a.label.localeCompare(b.label),
            );

        return {
            currency,
            accountCount: summaries.length,
            accounts: summaries,
            cashMinorUnits,
            cashUnavailableReason,
            holdingsValueMinorUnits,
            costBasisMinorUnits,
            realizedPnlMinorUnits,
            unrealizedPnlMinorUnits,
            dividendIncomeMinorUnits,
            interestIncomeMinorUnits,
            feesMinorUnits,
            taxesMinorUnits,
            netGainMinorUnits,
            totalValueMinorUnits,
            totalValueUnavailableReason,
            totalReturnOnCost,
            totalReturnOnCostUnavailableReason,
            xirr: null,
            xirrUnavailableReason: FAMILY_XIRR_UNAVAILABLE_REASON,
            maxDrawdown: null,
            maxDrawdownUnavailableReason: FAMILY_DRAWDOWN_UNAVAILABLE_REASON,
            allocationByInstrument,
            allocationByAssetClass,
            allocationByAccount,
            unvaluedHoldings,
        };
    });

    const unclassified = families.some((family) =>
        family.allocationByAssetClass.some(
            (row) => row.key === CONSOLIDATED_UNCLASSIFIED_ASSET_CLASS,
        ),
    );
    if (unclassified) {
        limitations.push(
            'Some holdings have no caller-supplied asset class and are reported under "unclassified"; supply an asset class per instrument to classify them.',
        );
    }
    const mixed = families.some((family) =>
        family.allocationByInstrument.some(
            (row) => row.assetClass === CONSOLIDATED_MIXED_ASSET_CLASS,
        ),
    );
    if (mixed) {
        limitations.push(
            'Some instruments are held under different asset classes in different accounts and are reported under "mixed" in the instrument allocation; the asset-class allocation attributes each holding to the class it was supplied under.',
        );
    }

    return { version: CONSOLIDATED_HOLDINGS_VERSION, asOf, currencies: families, limitations };
}

const REPORT_KEYS: readonly string[] = ['version', 'asOf', 'currencies', 'limitations'];
const FAMILY_KEYS: readonly string[] = [
    'currency',
    'accountCount',
    'accounts',
    'cashMinorUnits',
    'cashUnavailableReason',
    'holdingsValueMinorUnits',
    'costBasisMinorUnits',
    'realizedPnlMinorUnits',
    'unrealizedPnlMinorUnits',
    'dividendIncomeMinorUnits',
    'interestIncomeMinorUnits',
    'feesMinorUnits',
    'taxesMinorUnits',
    'netGainMinorUnits',
    'totalValueMinorUnits',
    'totalValueUnavailableReason',
    'totalReturnOnCost',
    'totalReturnOnCostUnavailableReason',
    'xirr',
    'xirrUnavailableReason',
    'maxDrawdown',
    'maxDrawdownUnavailableReason',
    'allocationByInstrument',
    'allocationByAssetClass',
    'allocationByAccount',
    'unvaluedHoldings',
];
const ACCOUNT_SUMMARY_KEYS: readonly string[] = [
    'accountId',
    'accountName',
    'kind',
    'currency',
    'asOf',
    'initialCapitalMinorUnits',
    'cashMinorUnits',
    'cashUnavailableReason',
    'holdingsValueMinorUnits',
    'costBasisMinorUnits',
    'realizedPnlMinorUnits',
    'unrealizedPnlMinorUnits',
    'dividendIncomeMinorUnits',
    'interestIncomeMinorUnits',
    'feesMinorUnits',
    'taxesMinorUnits',
    'netGainMinorUnits',
    'totalValueMinorUnits',
    'totalValueUnavailableReason',
    'totalReturnOnCost',
    'totalReturnOnCostUnavailableReason',
    'xirr',
    'xirrUnavailableReason',
    'maxDrawdown',
    'maxDrawdownUnavailableReason',
    'holdingCount',
    'valuedHoldingCount',
    'unvaluedHoldingCount',
    'complete',
    'incompletenessReasons',
];
const ALLOCATION_KEYS: readonly string[] = [
    'key',
    'label',
    'assetClass',
    'quantity',
    'costBasisMinorUnits',
    'valueMinorUnits',
    'weight',
    'accountCount',
];
const UNVALUED_KEYS: readonly string[] = ['accountId', 'instrumentId', 'instrumentName', 'reason'];

function requireNullableInteger(value: unknown, label: string): number | null {
    if (value === null || value === undefined) {
        return null;
    }
    return requireSafeInteger(value, label);
}

function validateAllocationRow(
    row: unknown,
    index: number,
    label: string,
): ConsolidatedAllocationRow {
    if (!isRecord(row)) {
        throw new RangeError(`${label} row ${String(index)} must be an object.`);
    }
    rejectUnknownKeys(row, ALLOCATION_KEYS, `${label} row ${String(index)}`);
    requireNonEmptyString(row['key'], `${label} row ${String(index)} key`);
    requireNonEmptyString(row['label'], `${label} row ${String(index)} label`);
    if (row['assetClass'] !== null && row['assetClass'] !== undefined) {
        requireNonEmptyString(row['assetClass'], `${label} row ${String(index)} assetClass`);
    }
    if (row['quantity'] !== null && row['quantity'] !== undefined) {
        const quantity = requireFiniteNumber(
            row['quantity'],
            `${label} row ${String(index)} quantity`,
        );
        if (quantity < 0) {
            throw new RangeError(`${label} row ${String(index)} quantity must not be negative.`);
        }
    }
    requireNonNegativeInteger(
        row['costBasisMinorUnits'],
        `${label} row ${String(index)} costBasisMinorUnits`,
    );
    requireNullableInteger(row['valueMinorUnits'], `${label} row ${String(index)} valueMinorUnits`);
    if (row['weight'] !== null && row['weight'] !== undefined) {
        const weight = requireFiniteNumber(row['weight'], `${label} row ${String(index)} weight`);
        if (weight < 0 || weight > 1) {
            throw new RangeError(`${label} row ${String(index)} weight must be between 0 and 1.`);
        }
    }
    const accountCount = requireNonNegativeInteger(
        row['accountCount'],
        `${label} row ${String(index)} accountCount`,
    );
    if (accountCount === 0) {
        throw new RangeError(`${label} row ${String(index)} accountCount must be positive.`);
    }
    return row as unknown as ConsolidatedAllocationRow;
}

function validateAccountSummary(summary: unknown, index: number): ConsolidatedAccountSummary {
    const label = `Account summary ${String(index)}`;
    if (!isRecord(summary)) {
        throw new RangeError(`${label} must be an object.`);
    }
    rejectUnknownKeys(summary, ACCOUNT_SUMMARY_KEYS, label);
    requireNonEmptyString(summary['accountId'], `${label} accountId`);
    requireNonEmptyString(summary['accountName'], `${label} accountName`);
    if (summary['kind'] !== 'paper' && summary['kind'] !== 'real') {
        throw new RangeError(`${label} kind must be 'paper' or 'real'.`);
    }
    requireCurrency(summary['currency'], `${label} currency`);
    requireCanonicalTimestamp(summary['asOf'], `${label} asOf`);
    requireNullableInteger(
        summary['initialCapitalMinorUnits'],
        `${label} initialCapitalMinorUnits`,
    );
    const cashMinorUnits = requireNullableInteger(
        summary['cashMinorUnits'],
        `${label} cashMinorUnits`,
    );
    if (cashMinorUnits !== null && cashMinorUnits < 0) {
        throw new RangeError(`${label} cashMinorUnits must not be negative.`);
    }
    const cashUnavailableReason = requireNullableNonEmptyString(
        summary['cashUnavailableReason'],
        `${label} cashUnavailableReason`,
    );
    if ((cashMinorUnits === null) !== (cashUnavailableReason !== null)) {
        throw new RangeError(
            `${label} cashUnavailableReason must be present exactly when cash is unavailable.`,
        );
    }
    const holdingsValueMinorUnits = requireNullableInteger(
        summary['holdingsValueMinorUnits'],
        `${label} holdingsValueMinorUnits`,
    );
    const costBasisMinorUnits = requireNonNegativeInteger(
        summary['costBasisMinorUnits'],
        `${label} costBasisMinorUnits`,
    );
    const realizedPnlMinorUnits = requireSafeInteger(
        summary['realizedPnlMinorUnits'],
        `${label} realizedPnlMinorUnits`,
    );
    const unrealizedPnlMinorUnits = requireNullableInteger(
        summary['unrealizedPnlMinorUnits'],
        `${label} unrealizedPnlMinorUnits`,
    );
    if ((holdingsValueMinorUnits === null) !== (unrealizedPnlMinorUnits === null)) {
        throw new RangeError(
            `${label} holdings value and unrealised P&L must be present together or absent together.`,
        );
    }
    const dividendIncomeMinorUnits = requireNonNegativeInteger(
        summary['dividendIncomeMinorUnits'],
        `${label} dividendIncomeMinorUnits`,
    );
    const interestIncomeMinorUnits = requireNonNegativeInteger(
        summary['interestIncomeMinorUnits'],
        `${label} interestIncomeMinorUnits`,
    );
    const feesMinorUnits = requireNonNegativeInteger(
        summary['feesMinorUnits'],
        `${label} feesMinorUnits`,
    );
    const taxesMinorUnits = requireNonNegativeInteger(
        summary['taxesMinorUnits'],
        `${label} taxesMinorUnits`,
    );
    const netGainMinorUnits = requireNullableInteger(
        summary['netGainMinorUnits'],
        `${label} netGainMinorUnits`,
    );
    if ((netGainMinorUnits === null) !== (unrealizedPnlMinorUnits === null)) {
        throw new RangeError(
            `${label} net gain must be present exactly when unrealised P&L is present.`,
        );
    }
    if (
        netGainMinorUnits !== null &&
        unrealizedPnlMinorUnits !== null &&
        netGainMinorUnits !==
            realizedPnlMinorUnits +
                unrealizedPnlMinorUnits +
                dividendIncomeMinorUnits +
                interestIncomeMinorUnits -
                feesMinorUnits -
                taxesMinorUnits
    ) {
        throw new RangeError(
            `${label} net gain does not equal realised + unrealised + dividends + interest - fees - taxes.`,
        );
    }
    const totalValueMinorUnits = requireNullableInteger(
        summary['totalValueMinorUnits'],
        `${label} totalValueMinorUnits`,
    );
    const totalValueUnavailableReason = requireNullableNonEmptyString(
        summary['totalValueUnavailableReason'],
        `${label} totalValueUnavailableReason`,
    );
    if ((totalValueMinorUnits === null) !== (totalValueUnavailableReason !== null)) {
        throw new RangeError(
            `${label} totalValueUnavailableReason must be present exactly when total value is unavailable.`,
        );
    }
    if (
        totalValueMinorUnits !== null &&
        (holdingsValueMinorUnits === null ||
            cashMinorUnits === null ||
            totalValueMinorUnits !== holdingsValueMinorUnits + cashMinorUnits)
    ) {
        throw new RangeError(`${label} total value does not equal holdings value plus cash.`);
    }
    requireMetricPair(
        summary['totalReturnOnCost'],
        summary['totalReturnOnCostUnavailableReason'],
        `${label} total return on open cost`,
    );
    if (
        summary['totalReturnOnCost'] !== null &&
        costBasisMinorUnits <= 0 &&
        summary['totalReturnOnCost'] !== 0
    ) {
        throw new RangeError(`${label} total return on open cost requires a positive cost basis.`);
    }
    if (
        summary['totalReturnOnCost'] !== null &&
        netGainMinorUnits !== null &&
        Math.abs(
            (summary['totalReturnOnCost'] as number) - netGainMinorUnits / costBasisMinorUnits,
        ) > 1e-12
    ) {
        throw new RangeError(
            `${label} total return on open cost does not equal net gain divided by cost basis.`,
        );
    }
    requireMetricPair(summary['xirr'], summary['xirrUnavailableReason'], `${label} XIRR`);
    const maxDrawdown = requireMetricPair(
        summary['maxDrawdown'],
        summary['maxDrawdownUnavailableReason'],
        `${label} maximum drawdown`,
    );
    if (maxDrawdown !== null && (maxDrawdown > 0 || maxDrawdown <= -1)) {
        throw new RangeError(`${label} maximum drawdown must be greater than -1 and at most 0.`);
    }
    const holdingCount = requireNonNegativeInteger(
        summary['holdingCount'],
        `${label} holdingCount`,
    );
    const valuedHoldingCount = requireNonNegativeInteger(
        summary['valuedHoldingCount'],
        `${label} valuedHoldingCount`,
    );
    const unvaluedHoldingCount = requireNonNegativeInteger(
        summary['unvaluedHoldingCount'],
        `${label} unvaluedHoldingCount`,
    );
    if (valuedHoldingCount + unvaluedHoldingCount !== holdingCount) {
        throw new RangeError(
            `${label} valued plus unvalued holdings do not equal the holding count.`,
        );
    }
    if (typeof summary['complete'] !== 'boolean') {
        throw new RangeError(`${label} complete must be a boolean.`);
    }
    if (!Array.isArray(summary['incompletenessReasons'])) {
        throw new RangeError(`${label} incompletenessReasons must be an array.`);
    }
    for (const reason of summary['incompletenessReasons'] as unknown[]) {
        requireNonEmptyString(reason, `${label} incompleteness reason`);
    }
    if (summary['complete'] && (summary['incompletenessReasons'] as unknown[]).length > 0) {
        throw new RangeError(`${label} is marked complete but carries incompleteness reasons.`);
    }
    if (!summary['complete'] && (summary['incompletenessReasons'] as unknown[]).length === 0) {
        throw new RangeError(`${label} is marked incomplete but carries no incompleteness reason.`);
    }
    if (unvaluedHoldingCount === 0 && holdingsValueMinorUnits === null) {
        throw new RangeError(`${label} holdings value is unavailable but no holding is unvalued.`);
    }
    if (unvaluedHoldingCount > 0 && holdingsValueMinorUnits !== null) {
        throw new RangeError(`${label} has unvalued holdings but reports a holdings value.`);
    }
    return summary as unknown as ConsolidatedAccountSummary;
}

/**
 * Fail-closed validation of a consolidated holdings report. Rejects
 * unknown fields, a non-canonical as-of, non-integer paise, broken
 * arithmetic (per-account and family net-gain/total-value identities,
 * family sums over accounts, allocation value/weight agreement), a
 * family that mixes the unsplit real-ledger entry with per-account
 * real-ledger entries for the same currency (both would claim the same
 * reconciled cash), and any metric whose value and unavailable reason
 * disagree. Family XIRR and drawdown must be unavailable with the
 * documented reasons: a consolidated report never invents them.
 */
export function validateConsolidatedHoldingsReport(
    report: unknown,
): asserts report is ConsolidatedHoldingsReport {
    if (!isRecord(report)) {
        throw new RangeError('Consolidated holdings report must be an object.');
    }
    rejectUnknownKeys(report, REPORT_KEYS, 'Consolidated holdings report');
    if (report['version'] !== CONSOLIDATED_HOLDINGS_VERSION) {
        throw new RangeError(
            `Consolidated holdings report version must be '${CONSOLIDATED_HOLDINGS_VERSION}'.`,
        );
    }
    requireCanonicalTimestamp(report['asOf'], 'Family asOf');
    if (!Array.isArray(report['currencies']) || report['currencies'].length === 0) {
        throw new RangeError('Consolidated holdings report requires at least one currency family.');
    }
    if (!Array.isArray(report['limitations']) || report['limitations'].length === 0) {
        throw new RangeError('Consolidated holdings report limitations must be a non-empty array.');
    }
    for (const limitation of report['limitations'] as unknown[]) {
        requireNonEmptyString(limitation, 'Report limitation');
    }
    const seenCurrencies = new Set<string>();
    for (const [familyIndex, family] of (report['currencies'] as unknown[]).entries()) {
        const label = `Currency family ${String(familyIndex)}`;
        if (!isRecord(family)) {
            throw new RangeError(`${label} must be an object.`);
        }
        rejectUnknownKeys(family, FAMILY_KEYS, label);
        const currency = requireCurrency(family['currency'], `${label} currency`);
        if (seenCurrencies.has(currency)) {
            throw new RangeError(`Duplicate currency family ${currency}.`);
        }
        seenCurrencies.add(currency);
        if (!Array.isArray(family['accounts']) || family['accounts'].length === 0) {
            throw new RangeError(`${label} requires at least one account.`);
        }
        const accounts = (family['accounts'] as unknown[]).map((account, index) =>
            validateAccountSummary(account, index),
        );
        // A currency family must not contain both the unsplit
        // real-ledger entry (`real-ledger:<currency>`) and per-account
        // real-ledger entries (`real-ledger:<currency>:<id>`): both
        // would claim the same reconciled cash — the unsplit entry's
        // cash is the sum of the split entries' cash — so the family
        // cash would double-count it. The adapter never produces this
        // combination; the validator rejects it here so a hand-built
        // report cannot smuggle it past the family sums.
        const hasUnsplitReal = accounts.some(
            (account) => account.kind === 'real' && account.accountId === `real-ledger:${currency}`,
        );
        const splitRealIds = accounts
            .filter(
                (account) =>
                    account.kind === 'real' &&
                    account.accountId.startsWith(`real-ledger:${currency}:`),
            )
            .map((account) => account.accountId);
        if (hasUnsplitReal && splitRealIds.length > 0) {
            throw new RangeError(
                `${label} contains both the unsplit real-ledger entry (real-ledger:${currency}) and per-account real-ledger entries (${splitRealIds.join(', ')}); both would claim the same reconciled cash.`,
            );
        }
        const accountCount = requireNonNegativeInteger(
            family['accountCount'],
            `${label} accountCount`,
        );
        if (accountCount !== accounts.length) {
            throw new RangeError(`${label} accountCount does not equal the number of accounts.`);
        }
        for (const account of accounts) {
            if (account.currency !== currency) {
                throw new RangeError(
                    `${label} account ${account.accountId} has currency ${account.currency}, not ${currency}.`,
                );
            }
            if (account.asOf > (report['asOf'] as string)) {
                throw new RangeError(
                    `${label} account ${account.accountId} is as of ${account.asOf}, after the family as-of ${String(report['asOf'])}.`,
                );
            }
        }
        const sum = (pick: (account: ConsolidatedAccountSummary) => number): number =>
            accounts.reduce((total, account) => total + pick(account), 0);
        const cashMinorUnits = requireNullableInteger(family['cashMinorUnits'], `${label} cash`);
        const cashUnavailableReason = requireNullableNonEmptyString(
            family['cashUnavailableReason'],
            `${label} cashUnavailableReason`,
        );
        if ((cashMinorUnits === null) !== (cashUnavailableReason !== null)) {
            throw new RangeError(
                `${label} cashUnavailableReason must be present exactly when family cash is unavailable.`,
            );
        }
        if (
            cashMinorUnits !== null &&
            cashMinorUnits !== sum((account) => account.cashMinorUnits ?? 0)
        ) {
            throw new RangeError(`${label} cash does not equal the sum of account cash.`);
        }
        if (
            cashMinorUnits === null &&
            accounts.every((account) => account.cashMinorUnits !== null)
        ) {
            throw new RangeError(`${label} cash is unavailable but every account reports cash.`);
        }
        const holdingsValueMinorUnits = requireNullableInteger(
            family['holdingsValueMinorUnits'],
            `${label} holdings value`,
        );
        if (
            holdingsValueMinorUnits !== null &&
            holdingsValueMinorUnits !== sum((account) => account.holdingsValueMinorUnits ?? 0)
        ) {
            throw new RangeError(
                `${label} holdings value does not equal the sum of account holdings values.`,
            );
        }
        if (
            holdingsValueMinorUnits === null &&
            accounts.every((account) => account.holdingsValueMinorUnits !== null)
        ) {
            throw new RangeError(
                `${label} holdings value is unavailable but every account reports one.`,
            );
        }
        const costBasisMinorUnits = requireNonNegativeInteger(
            family['costBasisMinorUnits'],
            `${label} cost basis`,
        );
        if (costBasisMinorUnits !== sum((account) => account.costBasisMinorUnits)) {
            throw new RangeError(
                `${label} cost basis does not equal the sum of account cost bases.`,
            );
        }
        const realizedPnlMinorUnits = requireSafeInteger(
            family['realizedPnlMinorUnits'],
            `${label} realised P&L`,
        );
        if (realizedPnlMinorUnits !== sum((account) => account.realizedPnlMinorUnits)) {
            throw new RangeError(
                `${label} realised P&L does not equal the sum of account realised P&L.`,
            );
        }
        const unrealizedPnlMinorUnits = requireNullableInteger(
            family['unrealizedPnlMinorUnits'],
            `${label} unrealised P&L`,
        );
        if ((unrealizedPnlMinorUnits === null) !== (holdingsValueMinorUnits === null)) {
            throw new RangeError(
                `${label} unrealised P&L and holdings value must be present together or absent together.`,
            );
        }
        if (
            unrealizedPnlMinorUnits !== null &&
            unrealizedPnlMinorUnits !== sum((account) => account.unrealizedPnlMinorUnits ?? 0)
        ) {
            throw new RangeError(
                `${label} unrealised P&L does not equal the sum of account unrealised P&L.`,
            );
        }
        const dividendIncomeMinorUnits = requireNonNegativeInteger(
            family['dividendIncomeMinorUnits'],
            `${label} dividend income`,
        );
        if (dividendIncomeMinorUnits !== sum((account) => account.dividendIncomeMinorUnits)) {
            throw new RangeError(
                `${label} dividend income does not equal the sum of account dividend income.`,
            );
        }
        const interestIncomeMinorUnits = requireNonNegativeInteger(
            family['interestIncomeMinorUnits'],
            `${label} interest income`,
        );
        if (interestIncomeMinorUnits !== sum((account) => account.interestIncomeMinorUnits)) {
            throw new RangeError(
                `${label} interest income does not equal the sum of account interest income.`,
            );
        }
        const feesMinorUnits = requireNonNegativeInteger(family['feesMinorUnits'], `${label} fees`);
        if (feesMinorUnits !== sum((account) => account.feesMinorUnits)) {
            throw new RangeError(`${label} fees do not equal the sum of account fees.`);
        }
        const taxesMinorUnits = requireNonNegativeInteger(
            family['taxesMinorUnits'],
            `${label} taxes`,
        );
        if (taxesMinorUnits !== sum((account) => account.taxesMinorUnits)) {
            throw new RangeError(`${label} taxes do not equal the sum of account taxes.`);
        }
        const netGainMinorUnits = requireNullableInteger(
            family['netGainMinorUnits'],
            `${label} net gain`,
        );
        if ((netGainMinorUnits === null) !== (unrealizedPnlMinorUnits === null)) {
            throw new RangeError(
                `${label} net gain must be present exactly when unrealised P&L is present.`,
            );
        }
        if (
            netGainMinorUnits !== null &&
            unrealizedPnlMinorUnits !== null &&
            netGainMinorUnits !==
                realizedPnlMinorUnits +
                    unrealizedPnlMinorUnits +
                    dividendIncomeMinorUnits +
                    interestIncomeMinorUnits -
                    feesMinorUnits -
                    taxesMinorUnits
        ) {
            throw new RangeError(
                `${label} net gain does not equal realised + unrealised + dividends + interest - fees - taxes.`,
            );
        }
        const totalValueMinorUnits = requireNullableInteger(
            family['totalValueMinorUnits'],
            `${label} total value`,
        );
        const totalValueUnavailableReason = requireNullableNonEmptyString(
            family['totalValueUnavailableReason'],
            `${label} totalValueUnavailableReason`,
        );
        if ((totalValueMinorUnits === null) !== (totalValueUnavailableReason !== null)) {
            throw new RangeError(
                `${label} totalValueUnavailableReason must be present exactly when total value is unavailable.`,
            );
        }
        if (
            totalValueMinorUnits !== null &&
            (holdingsValueMinorUnits === null ||
                cashMinorUnits === null ||
                totalValueMinorUnits !== holdingsValueMinorUnits + cashMinorUnits)
        ) {
            throw new RangeError(`${label} total value does not equal holdings value plus cash.`);
        }
        requireMetricPair(
            family['totalReturnOnCost'],
            family['totalReturnOnCostUnavailableReason'],
            `${label} total return on open cost`,
        );
        if (
            family['totalReturnOnCost'] !== null &&
            netGainMinorUnits !== null &&
            costBasisMinorUnits > 0 &&
            Math.abs(
                (family['totalReturnOnCost'] as number) - netGainMinorUnits / costBasisMinorUnits,
            ) > 1e-12
        ) {
            throw new RangeError(
                `${label} total return on open cost does not equal net gain divided by cost basis.`,
            );
        }
        if (
            family['xirr'] !== null ||
            family['xirrUnavailableReason'] !== FAMILY_XIRR_UNAVAILABLE_REASON
        ) {
            throw new RangeError(
                `${label} family XIRR must be unavailable with the documented reason; a consolidated report never computes a family XIRR.`,
            );
        }
        if (
            family['maxDrawdown'] !== null ||
            family['maxDrawdownUnavailableReason'] !== FAMILY_DRAWDOWN_UNAVAILABLE_REASON
        ) {
            throw new RangeError(
                `${label} family drawdown must be unavailable with the documented reason; a consolidated report never computes a family drawdown.`,
            );
        }
        if (
            !Array.isArray(family['allocationByInstrument']) ||
            !Array.isArray(family['allocationByAssetClass']) ||
            !Array.isArray(family['allocationByAccount'])
        ) {
            throw new RangeError(`${label} allocation tables must be arrays.`);
        }
        const allocationByInstrument = (family['allocationByInstrument'] as unknown[]).map(
            (row, index) => validateAllocationRow(row, index, `${label} instrument allocation`),
        );
        const allocationByAssetClass = (family['allocationByAssetClass'] as unknown[]).map(
            (row, index) => validateAllocationRow(row, index, `${label} asset-class allocation`),
        );
        const allocationByAccount = (family['allocationByAccount'] as unknown[]).map((row, index) =>
            validateAllocationRow(row, index, `${label} account allocation`),
        );
        if (allocationByAccount.length !== accounts.length) {
            throw new RangeError(`${label} account allocation must have one row per account.`);
        }
        for (const row of allocationByAccount) {
            const account = accounts.find((candidate) => candidate.accountId === row.key);
            if (account === undefined) {
                throw new RangeError(
                    `${label} account allocation references unknown account ${row.key}.`,
                );
            }
            if (row.valueMinorUnits !== account.totalValueMinorUnits) {
                throw new RangeError(
                    `${label} account allocation value for ${row.key} does not equal the account total value.`,
                );
            }
            if (row.costBasisMinorUnits !== account.costBasisMinorUnits) {
                throw new RangeError(
                    `${label} account allocation cost basis for ${row.key} does not equal the account cost basis.`,
                );
            }
        }
        // Weights are fractions of one family denominator (holdings
        // value for instrument/asset-class rows, total value for
        // account rows). When that denominator is unavailable or zero,
        // every weight in the table must be null — including valued
        // rows, whose weight cannot be computed without the family
        // total. When it is available, every weight must be present
        // and the weights must sum to 1.
        const checkWeights = (
            rows: readonly ConsolidatedAllocationRow[],
            tableLabel: string,
            denominatorMinorUnits: number | null,
        ): void => {
            if (
                rows.some((row) => row.valueMinorUnits === null) &&
                rows.some((row) => row.weight !== null)
            ) {
                throw new RangeError(
                    `${label} ${tableLabel} has an unvalued row but a present weight.`,
                );
            }
            if (denominatorMinorUnits === null || denominatorMinorUnits <= 0) {
                if (rows.some((row) => row.weight !== null)) {
                    throw new RangeError(
                        `${label} ${tableLabel} has a weight although the family denominator is unavailable or zero.`,
                    );
                }
                return;
            }
            if (rows.length === 0) {
                return;
            }
            if (rows.some((row) => row.weight === null)) {
                throw new RangeError(
                    `${label} ${tableLabel} has a missing weight although the family denominator is available.`,
                );
            }
            const total = rows.reduce((sum, row) => sum + (row.weight ?? 0), 0);
            if (Math.abs(total - 1) > 1e-9) {
                throw new RangeError(
                    `${label} ${tableLabel} weights sum to ${String(total)}, not 1.`,
                );
            }
        };
        checkWeights(allocationByInstrument, 'instrument allocation', holdingsValueMinorUnits);
        checkWeights(allocationByAssetClass, 'asset-class allocation', holdingsValueMinorUnits);
        checkWeights(allocationByAccount, 'account allocation', totalValueMinorUnits);
        if (!Array.isArray(family['unvaluedHoldings'])) {
            throw new RangeError(`${label} unvaluedHoldings must be an array.`);
        }
        const unvaluedCount = accounts.reduce(
            (sum, account) => sum + account.unvaluedHoldingCount,
            0,
        );
        if ((family['unvaluedHoldings'] as unknown[]).length !== unvaluedCount) {
            throw new RangeError(
                `${label} unvalued holdings (${String((family['unvaluedHoldings'] as unknown[]).length)}) do not equal the accounts' unvalued holding count (${String(unvaluedCount)}).`,
            );
        }
        for (const [index, entry] of (family['unvaluedHoldings'] as unknown[]).entries()) {
            if (!isRecord(entry)) {
                throw new RangeError(
                    `${label} unvalued holding ${String(index)} must be an object.`,
                );
            }
            rejectUnknownKeys(entry, UNVALUED_KEYS, `${label} unvalued holding ${String(index)}`);
            requireNonEmptyString(
                entry['accountId'],
                `${label} unvalued holding ${String(index)} accountId`,
            );
            requireNonEmptyString(
                entry['instrumentId'],
                `${label} unvalued holding ${String(index)} instrumentId`,
            );
            requireNonEmptyString(
                entry['instrumentName'],
                `${label} unvalued holding ${String(index)} instrumentName`,
            );
            requireNonEmptyString(
                entry['reason'],
                `${label} unvalued holding ${String(index)} reason`,
            );
        }
    }
}

function escapeHtml(value: string): string {
    return value
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');
}

function formatMoney(minorUnits: number): string {
    const formatted = new Intl.NumberFormat('en-IN', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    }).format(minorUnits / 100);
    return `INR ${formatted}`;
}

function formatSignedMoney(minorUnits: number): string {
    const sign = minorUnits < 0 ? '−' : minorUnits > 0 ? '+' : '';
    return `${sign}${formatMoney(Math.abs(minorUnits))}`;
}

function formatPercentage(value: number): string {
    return new Intl.NumberFormat('en-IN', {
        style: 'percent',
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    }).format(value);
}

function formatTimestamp(value: string): string {
    return new Intl.DateTimeFormat('en-IN', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'UTC',
    }).format(new Date(value));
}

function metricCell(
    value: number | null,
    reason: string | null,
    format: (value: number) => string,
): string {
    if (value === null) {
        return `Unavailable — ${escapeHtml(reason ?? 'no reason recorded')}`;
    }
    return escapeHtml(format(value));
}

function allocationTable(
    caption: string,
    columns: readonly string[],
    rows: readonly ConsolidatedAllocationRow[],
    showQuantity: boolean,
    showAssetClass: boolean,
): string {
    if (rows.length === 0) {
        return '<p class="empty-state">No allocation rows.</p>';
    }
    const body = rows
        .map(
            (row) => `<tr>
                <th scope="row">${escapeHtml(row.label)}</th>
                ${showAssetClass ? `<td>${escapeHtml(row.assetClass ?? '—')}</td>` : ''}
                ${showQuantity ? `<td class="numeric">${row.quantity === null ? '—' : escapeHtml(String(row.quantity))}</td>` : ''}
                <td class="numeric">${escapeHtml(formatMoney(row.costBasisMinorUnits))}</td>
                <td class="numeric">${row.valueMinorUnits === null ? 'Unavailable' : escapeHtml(formatMoney(row.valueMinorUnits))}</td>
                <td class="numeric">${row.weight === null ? '—' : escapeHtml(formatPercentage(row.weight))}</td>
                <td class="numeric">${String(row.accountCount)}</td>
            </tr>`,
        )
        .join('');
    return `<table>
        <caption>${escapeHtml(caption)}</caption>
        <thead><tr>${columns.map((column) => `<th scope="col"${column === 'Cost basis' || column === 'Value' || column === 'Weight' || column === 'Quantity' || column === 'Accounts' ? ' class="numeric"' : ''}>${escapeHtml(column)}</th>`).join('')}</tr></thead>
        <tbody>${body}</tbody>
    </table>`;
}

/**
 * Renders a self-contained, script-free HTML consolidated holdings
 * report. All dynamic text is HTML-escaped; the document contains no
 * scripts, no external assets and no links. Private-only: the
 * document states on its face that it may contain real household
 * holdings alongside paper (virtual) accounts.
 */
export function renderConsolidatedHoldingsHtml(report: ConsolidatedHoldingsReport): string {
    validateConsolidatedHoldingsReport(report);
    const sections = report.currencies
        .map((family) => {
            const metrics: ReadonlyArray<readonly [string, string]> = [
                [
                    'Total family value',
                    metricCell(
                        family.totalValueMinorUnits,
                        family.totalValueUnavailableReason,
                        formatMoney,
                    ),
                ],
                [
                    'Holdings market value',
                    metricCell(
                        family.holdingsValueMinorUnits,
                        family.totalValueUnavailableReason,
                        formatMoney,
                    ),
                ],
                [
                    'Cash',
                    metricCell(family.cashMinorUnits, family.cashUnavailableReason, formatMoney),
                ],
                ['Open cost basis', formatMoney(family.costBasisMinorUnits)],
                [
                    'Unrealised P&L',
                    metricCell(
                        family.unrealizedPnlMinorUnits,
                        family.totalValueUnavailableReason,
                        formatSignedMoney,
                    ),
                ],
                ['Realised P&L', formatSignedMoney(family.realizedPnlMinorUnits)],
                [
                    'Income (dividends + interest)',
                    formatMoney(family.dividendIncomeMinorUnits + family.interestIncomeMinorUnits),
                ],
                [
                    'Fees + taxes recorded',
                    formatMoney(family.feesMinorUnits + family.taxesMinorUnits),
                ],
                [
                    'Net gain',
                    metricCell(
                        family.netGainMinorUnits,
                        family.totalValueUnavailableReason,
                        formatSignedMoney,
                    ),
                ],
                [
                    'Total return on open cost',
                    metricCell(
                        family.totalReturnOnCost,
                        family.totalReturnOnCostUnavailableReason,
                        formatPercentage,
                    ),
                ],
                ['Family XIRR', `Unavailable — ${escapeHtml(family.xirrUnavailableReason)}`],
                [
                    'Family maximum drawdown',
                    `Unavailable — ${escapeHtml(family.maxDrawdownUnavailableReason)}`,
                ],
            ];
            const cards = metrics
                .map(
                    ([label, value]) =>
                        `<article class="metric"><span>${escapeHtml(label)}</span><strong>${value}</strong></article>`,
                )
                .join('');
            const accountRows = family.accounts
                .map(
                    (account) => `<tr>
                        <th scope="row">${escapeHtml(account.accountName)} <span class="flag">(${escapeHtml(account.kind)})</span></th>
                        <td>${escapeHtml(formatTimestamp(account.asOf))}</td>
                        <td class="numeric">${account.cashMinorUnits === null ? 'Unavailable' : escapeHtml(formatMoney(account.cashMinorUnits))}</td>
                        <td class="numeric">${account.holdingsValueMinorUnits === null ? 'Unavailable' : escapeHtml(formatMoney(account.holdingsValueMinorUnits))}</td>
                        <td class="numeric">${escapeHtml(formatMoney(account.costBasisMinorUnits))}</td>
                        <td class="numeric">${escapeHtml(formatSignedMoney(account.realizedPnlMinorUnits))}</td>
                        <td class="numeric">${account.unrealizedPnlMinorUnits === null ? 'Unavailable' : escapeHtml(formatSignedMoney(account.unrealizedPnlMinorUnits))}</td>
                        <td class="numeric">${account.netGainMinorUnits === null ? 'Unavailable' : escapeHtml(formatSignedMoney(account.netGainMinorUnits))}</td>
                        <td class="numeric">${account.totalValueMinorUnits === null ? 'Unavailable' : escapeHtml(formatMoney(account.totalValueMinorUnits))}</td>
                        <td>${account.complete ? 'Complete' : escapeHtml(account.incompletenessReasons.join('; '))}</td>
                    </tr>`,
                )
                .join('');
            const unvalued =
                family.unvaluedHoldings.length === 0
                    ? '<p class="empty-state">No unvalued holdings in this currency.</p>'
                    : `<ul>${family.unvaluedHoldings.map((holding) => `<li>${escapeHtml(holding.instrumentName)} — ${escapeHtml(holding.accountId)}: ${escapeHtml(holding.reason)}</li>`).join('')}</ul>`;
            return `<section>
                <h2>Family totals — ${escapeHtml(family.currency)}</h2>
                <p class="muted">${String(family.accountCount)} account${family.accountCount === 1 ? '' : 's'} · Currencies are kept separate; no FX conversion is performed.</p>
                <div class="metrics">${cards}</div>
                <h3>Accounts</h3>
                <table>
                    <caption>Per-account figures. Paper accounts carry virtual cash; real-ledger entries report recorded holdings — one entry per real account where cash is attributable to the account, otherwise one entry per currency.</caption>
                    <thead><tr><th scope="col">Account</th><th scope="col">As of</th><th scope="col" class="numeric">Cash</th><th scope="col" class="numeric">Holdings value</th><th scope="col" class="numeric">Cost basis</th><th scope="col" class="numeric">Realised P&amp;L</th><th scope="col" class="numeric">Unrealised P&amp;L</th><th scope="col" class="numeric">Net gain</th><th scope="col" class="numeric">Total value</th><th scope="col">Completeness</th></tr></thead>
                    <tbody>${accountRows}</tbody>
                </table>
                <h3>Allocation by instrument</h3>
                ${allocationTable('Holdings aggregated across accounts, by instrument. Weights are fractions of the family holdings value.', ['Instrument', 'Asset class', 'Quantity', 'Cost basis', 'Value', 'Weight', 'Accounts'], family.allocationByInstrument, true, true)}
                <h3>Allocation by asset class</h3>
                ${allocationTable('Holdings aggregated by caller-supplied asset class. "unclassified" holds instruments with no supplied class.', ['Asset class', 'Cost basis', 'Value', 'Weight', 'Accounts'], family.allocationByAssetClass, false, false)}
                <h3>Allocation by account</h3>
                ${allocationTable('Total value per account. Weights are fractions of the family total value.', ['Account', 'Cost basis', 'Value', 'Weight', 'Accounts'], family.allocationByAccount, false, false)}
                <h3>Unvalued holdings</h3>
                ${unvalued}
            </section>`;
        })
        .join('');
    return `<!doctype html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Consolidated family holdings — ${escapeHtml(report.asOf.slice(0, 10))}</title>
    <style>
        :root { color-scheme: light; font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
        body { margin: 0; background: #f4f6f8; color: #17202a; line-height: 1.5; }
        main { max-width: 1080px; margin: 0 auto; padding: 2rem 1.25rem 3rem; }
        header, section, footer { background: #fff; border: 1px solid #dfe5eb; border-radius: 12px; padding: 1.5rem; margin-bottom: 1.25rem; }
        .eyebrow { color: #526579; font-size: .8rem; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; }
        h1 { margin: .25rem 0 1rem; font-size: clamp(1.7rem, 4vw, 2.4rem); overflow-wrap: anywhere; }
        h2 { margin-top: 0; font-size: 1.25rem; }
        h3 { margin-top: 1.5rem; }
        .metadata { display: flex; flex-wrap: wrap; gap: .5rem 2rem; color: #526579; font-size: .9rem; }
        .private { margin-top: 1rem; padding: .75rem 1rem; border: 1px solid #b7791f; border-radius: 8px; background: #fef9e7; color: #7d6608; font-size: .9rem; }
        .muted { color: #526579; font-size: .9rem; }
        .metrics { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: .75rem; }
        .metric { border: 1px solid #e4e9ef; border-radius: 8px; padding: 1rem; min-width: 0; }
        .metric span { display: block; color: #526579; font-size: .85rem; }
        .metric strong { display: block; margin-top: .35rem; font-size: clamp(1.05rem, 2.5vw, 1.4rem); font-weight: 700; overflow-wrap: anywhere; }
        table { width: 100%; border-collapse: collapse; }
        caption { text-align: left; padding-bottom: .75rem; color: #526579; }
        th, td { border-bottom: 1px solid #e4e9ef; padding: .8rem .5rem; text-align: left; overflow-wrap: anywhere; }
        thead th { color: #526579; font-size: .8rem; text-transform: uppercase; letter-spacing: .04em; }
        .numeric { text-align: right; font-variant-numeric: tabular-nums; }
        .flag { color: #526579; font-size: .85rem; }
        .empty-state, footer { color: #526579; font-size: .9rem; }
        footer p, section ul li { margin: .25rem 0; }
        @media print { body { background: #fff; } main { max-width: none; padding: 0; } header, section, footer { break-inside: avoid; border-color: #cfd6de; } }
    </style>
</head>
<body>
    <main>
        <header>
            <p class="eyebrow">PFO OS · Consolidated family holdings</p>
            <h1>Consolidated family holdings</h1>
            <div class="metadata">
                <span>As of <time datetime="${escapeHtml(report.asOf)}">${escapeHtml(formatTimestamp(report.asOf))}</time> UTC</span>
                <span>Currencies: ${escapeHtml(report.currencies.map((family) => family.currency).join(', '))}</span>
            </div>
            <p class="private">Private consolidated report. It combines paper (virtual-money) accounts with the real investment ledger where supplied; the real figures are recorded household holdings. Paper and real entries are kept separate in the account table. Do not share this report.</p>
        </header>
        ${sections}
        <footer>
            <strong>Methodology and limitations</strong>
            <ul>${report.limitations.map((limitation) => `<li>${escapeHtml(limitation)}</li>`).join('')}</ul>
        </footer>
    </main>
</body>
</html>`;
}

const FORMULA_PREFIX = /^\s*[=+@-]/u;

function csvText(value: string): string {
    let text = value;
    if (FORMULA_PREFIX.test(text)) {
        text = `'${text}`;
    }
    return `"${text.replaceAll('"', '""')}"`;
}

function csvNumber(value: number | null | undefined): string {
    return value === null || value === undefined ? '' : String(value);
}

/**
 * Spreadsheet-safe CSV export of the consolidated report. Money is
 * integer minor units; ratios are raw decimal fractions, never
 * percentages. Every text cell is quoted and formula-like text is
 * neutralized with a leading apostrophe.
 */
export function renderConsolidatedHoldingsCsv(report: ConsolidatedHoldingsReport): string {
    validateConsolidatedHoldingsReport(report);
    const header = [
        'RecordType',
        'Currency',
        'AsOf',
        'AccountId',
        'AccountKind',
        'AccountName',
        'Instrument',
        'AssetClass',
        'Quantity',
        'CostBasisMinorUnits',
        'HoldingsValueMinorUnits',
        'CashMinorUnits',
        'TotalValueMinorUnits',
        'RealizedPnlMinorUnits',
        'UnrealizedPnlMinorUnits',
        'DividendIncomeMinorUnits',
        'InterestIncomeMinorUnits',
        'FeesMinorUnits',
        'TaxesMinorUnits',
        'NetGainMinorUnits',
        'Weight',
        'TotalReturnOnCost',
        'Xirr',
        'Status',
        'Reason',
    ];
    const rows: string[] = [header.join(',')];
    for (const family of report.currencies) {
        rows.push(
            [
                csvText('FamilySummary'),
                csvText(family.currency),
                csvText(report.asOf),
                '',
                '',
                '',
                '',
                '',
                '',
                csvNumber(family.costBasisMinorUnits),
                csvNumber(family.holdingsValueMinorUnits),
                csvNumber(family.cashMinorUnits),
                csvNumber(family.totalValueMinorUnits),
                csvNumber(family.realizedPnlMinorUnits),
                csvNumber(family.unrealizedPnlMinorUnits),
                csvNumber(family.dividendIncomeMinorUnits),
                csvNumber(family.interestIncomeMinorUnits),
                csvNumber(family.feesMinorUnits),
                csvNumber(family.taxesMinorUnits),
                csvNumber(family.netGainMinorUnits),
                '',
                csvNumber(family.totalReturnOnCost),
                '',
                csvText(family.totalValueMinorUnits === null ? 'incomplete' : 'available'),
                csvText(family.totalValueUnavailableReason ?? ''),
            ].join(','),
        );
        for (const account of family.accounts) {
            rows.push(
                [
                    csvText('Account'),
                    csvText(family.currency),
                    csvText(account.asOf),
                    csvText(account.accountId),
                    csvText(account.kind),
                    csvText(account.accountName),
                    '',
                    '',
                    '',
                    csvNumber(account.costBasisMinorUnits),
                    csvNumber(account.holdingsValueMinorUnits),
                    csvNumber(account.cashMinorUnits),
                    csvNumber(account.totalValueMinorUnits),
                    csvNumber(account.realizedPnlMinorUnits),
                    csvNumber(account.unrealizedPnlMinorUnits),
                    csvNumber(account.dividendIncomeMinorUnits),
                    csvNumber(account.interestIncomeMinorUnits),
                    csvNumber(account.feesMinorUnits),
                    csvNumber(account.taxesMinorUnits),
                    csvNumber(account.netGainMinorUnits),
                    '',
                    csvNumber(account.totalReturnOnCost),
                    csvNumber(account.xirr),
                    csvText(account.complete ? 'available' : 'incomplete'),
                    csvText(account.incompletenessReasons.join('; ')),
                ].join(','),
            );
        }
        for (const row of family.allocationByInstrument) {
            rows.push(
                [
                    csvText('AllocationByInstrument'),
                    csvText(family.currency),
                    csvText(report.asOf),
                    '',
                    '',
                    '',
                    csvText(row.key),
                    csvText(row.assetClass ?? ''),
                    csvNumber(row.quantity),
                    csvNumber(row.costBasisMinorUnits),
                    csvNumber(row.valueMinorUnits),
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    csvNumber(row.weight),
                    '',
                    '',
                    csvText(row.valueMinorUnits === null ? 'incomplete' : 'available'),
                    csvText(''),
                ].join(','),
            );
        }
        for (const row of family.allocationByAssetClass) {
            rows.push(
                [
                    csvText('AllocationByAssetClass'),
                    csvText(family.currency),
                    csvText(report.asOf),
                    '',
                    '',
                    '',
                    '',
                    csvText(row.key),
                    '',
                    csvNumber(row.costBasisMinorUnits),
                    csvNumber(row.valueMinorUnits),
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    csvNumber(row.weight),
                    '',
                    '',
                    csvText(row.valueMinorUnits === null ? 'incomplete' : 'available'),
                    csvText(''),
                ].join(','),
            );
        }
        for (const row of family.allocationByAccount) {
            rows.push(
                [
                    csvText('AllocationByAccount'),
                    csvText(family.currency),
                    csvText(report.asOf),
                    csvText(row.key),
                    '',
                    csvText(row.label),
                    '',
                    '',
                    '',
                    csvNumber(row.costBasisMinorUnits),
                    '',
                    '',
                    csvNumber(row.valueMinorUnits),
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    csvNumber(row.weight),
                    '',
                    '',
                    csvText(row.valueMinorUnits === null ? 'incomplete' : 'available'),
                    csvText(''),
                ].join(','),
            );
        }
        for (const holding of family.unvaluedHoldings) {
            rows.push(
                [
                    csvText('UnvaluedHolding'),
                    csvText(family.currency),
                    csvText(report.asOf),
                    csvText(holding.accountId),
                    '',
                    '',
                    csvText(holding.instrumentId),
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    csvText('incomplete'),
                    csvText(holding.reason),
                ].join(','),
            );
        }
    }
    for (const limitation of report.limitations) {
        rows.push(
            [
                csvText('Limitation'),
                '',
                csvText(report.asOf),
                '',
                '',
                '',
                '',
                '',
                '',
                '',
                '',
                '',
                '',
                '',
                '',
                '',
                '',
                '',
                '',
                '',
                '',
                '',
                '',
                '',
                csvText(limitation),
            ].join(','),
        );
    }
    return `${rows.join('\r\n')}\r\n`;
}
