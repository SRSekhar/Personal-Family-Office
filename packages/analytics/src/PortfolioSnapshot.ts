/**
 * Portfolio snapshot (Mission 7, portfolio management).
 *
 * The one function that turns the family's stored records into a
 * complete, reviewable portfolio view. It wires together what Mission 6
 * left as separate pieces:
 *
 * - ledger positions (`analyzeInvestmentLedger`: FIFO cost basis,
 *   realised gains, income, fees, taxes, market value) are classified
 *   with the canonical taxonomy and fed into `analyzeFamilyWealth`,
 *   which produces the consolidated, per-member and per-account views,
 *   asset-class allocation, concentration and performance;
 * - the same classified values are regrouped into investment-category
 *   allocation and institution-wise allocation;
 * - ledger transactions become a dated dividend/interest history and a
 *   chronological transaction history;
 * - dated prior net-worth points become a performance history.
 *
 * Nothing here fetches a price, converts currency, invents a class or
 * estimates a value. Every figure carries its valuation timestamp and
 * source through the underlying position or manual holding:
 *
 * - A ledger holding is 'verified' when it has an eligible valuation
 *   observation and suppressed (null with a reason) when it does not.
 *   An unvalued holding is never given a substitute value.
 * - A manual holding keeps the valuation basis the household recorded.
 * - Allocations are suppressed wholesale when any contributing input
 *   is incomplete — the same fail-closed rule as the family-wealth
 *   analysis. No partial allocation is ever substituted.
 * - Money amounts are major units (rupees). Position amounts arrive as
 *   `Money` values; `toMinorUnits` converts them to integer paise,
 *   accepting a value only when `amount * 100` is within 1e-6 of an
 *   integer (the tolerance the consolidated-holdings converter already
 *   uses) and rejecting anything further from a whole paise, rather
 *   than silently rounding it away.
 */

import { Currency, InvestmentTransactionType } from '@pfo/models';
import type {
    FamilyAccount,
    FamilyInstitution,
    FamilyMember,
    InvestmentType,
    ManualAssetHolding,
    OwnershipBasis,
    ValuationBasis,
} from '@pfo/models';
import {
    assetClassForInvestmentType,
    categoryForAssetClass,
    parseAssetClass,
    type AssetClass,
    type InvestmentCategory,
} from '@pfo/models';

import {
    analyzeFamilyWealth,
    type FamilyWealthAnalysis,
    type FamilyWealthAnalysisInput,
    type FamilyWealthHoldingInput,
    type FamilyWealthLiabilityInput,
    type FamilyWealthPriorSnapshot,
} from './FamilyWealthAnalysis.js';
import type { InvestmentLedgerPosition } from './InvestmentLedgerAnalysis.js';
import type { InvestmentCashFlow } from './InvestmentPerformanceAnalysis.js';
import type { InvestmentTransaction } from '@pfo/models';

export const PORTFOLIO_SNAPSHOT_VERSION = 'portfolio-snapshot-v1';

/** An instrument as the snapshot builder sees it: type plus an explicit class when the type does not determine one. */
export interface PortfolioSnapshotInstrumentInput {
    readonly instrumentId: string;
    readonly instrumentName: string;
    readonly type: InvestmentType;
    /** Explicit asset class; required for mutual funds and ETFs. */
    readonly assetClass?: AssetClass;
    readonly currency: Currency;
}

export interface PortfolioSnapshotCashInput {
    readonly accountId: string;
    /** Cash in minor units; null when the account's cash is unavailable. */
    readonly cashMinorUnits: number | null;
}

export interface PortfolioSnapshotLiabilityInput {
    readonly memberId: string;
    readonly description: string;
    readonly amountMinorUnits: number;
    readonly basis: ValuationBasis;
    readonly accountId?: string;
    readonly institutionId?: string;
}

/** One dated verified net-worth point, for the performance history. */
export interface PortfolioHistoryPoint {
    readonly asOf: Date;
    readonly verifiedNetWorthMinorUnits: number;
}

export interface PortfolioSnapshotInput {
    readonly currency: Currency;
    readonly asOf: Date;
    readonly members: readonly FamilyMember[];
    readonly institutions: readonly FamilyInstitution[];
    readonly accounts: readonly FamilyAccount[];
    readonly instruments: readonly PortfolioSnapshotInstrumentInput[];
    readonly positions: readonly InvestmentLedgerPosition[];
    readonly manualHoldings: readonly ManualAssetHolding[];
    readonly cash: readonly PortfolioSnapshotCashInput[];
    readonly liabilities?: readonly PortfolioSnapshotLiabilityInput[];
    /** Dated investor cash-flow series per account, for per-account XIRR. */
    readonly accountCashFlows?: Readonly<Record<string, readonly InvestmentCashFlow[]>>;
    /** Ledger transactions, for the income and transaction histories. Absent means no history is reported. */
    readonly transactions?: readonly InvestmentTransaction[];
    /** Dated prior verified net-worth points, oldest first, for the performance history. */
    readonly history?: readonly PortfolioHistoryPoint[];
    readonly priorSnapshot?: FamilyWealthPriorSnapshot;
}

export interface PortfolioAllocationRow {
    /** Asset class, investment category, or institution id, depending on the allocation. */
    readonly key: string;
    readonly label: string;
    readonly valueMinorUnits: number;
    /** Fraction of the allocation total, from 0 through 1. */
    readonly weight: number;
}

export interface PortfolioAllocation {
    readonly totalValueMinorUnits: number;
    readonly rows: readonly PortfolioAllocationRow[];
}

export interface PortfolioInstitutionAllocation extends PortfolioAllocation {
    /** Verified manual-asset value with no account (for example real estate): excluded from the rows, never silently assigned to an institution. */
    readonly valueWithoutInstitutionMinorUnits: number;
}

export interface PortfolioIncomeHistoryRow {
    /** Calendar month (UTC) as `YYYY-MM`. */
    readonly period: string;
    readonly dividendsMinorUnits: number;
    readonly interestMinorUnits: number;
    readonly totalMinorUnits: number;
    readonly dividendTransactionCount: number;
    readonly interestTransactionCount: number;
    readonly transactionIds: readonly string[];
}

export interface PortfolioTransactionHistoryRow {
    readonly transactionId: string;
    readonly accountId: string;
    readonly accountName: string;
    /** Null for cash-only Deposit/Withdrawal events. */
    readonly instrumentId: string | null;
    readonly instrumentName: string | null;
    /** Transfer destination; null for every other type. */
    readonly destinationAccountId: string | null;
    readonly destinationAccountName: string | null;
    readonly type: string;
    readonly date: string;
    readonly recordedAt: string;
    readonly quantity: number | null;
    readonly unitPriceMinorUnits: number | null;
    readonly cashAmountMinorUnits: number;
    readonly externalReference: string | null;
    /** Origin of record; null when not recorded (legacy events). */
    readonly provenanceSource: string | null;
    readonly provenanceSourceId: string | null;
}

export interface PortfolioPerformanceHistoryRow {
    readonly fromAsOf: string;
    readonly toAsOf: string;
    readonly fromVerifiedNetWorthMinorUnits: number;
    readonly toVerifiedNetWorthMinorUnits: number;
    readonly changeMinorUnits: number;
    /** Relative change; null with a reason when the starting net worth is zero. */
    readonly changePercent: number | null;
    readonly changePercentUnavailableReason: string | null;
}

export interface PortfolioPerformanceHistory {
    readonly rows: readonly PortfolioPerformanceHistoryRow[];
}

export interface PortfolioSnapshot {
    readonly version: typeof PORTFOLIO_SNAPSHOT_VERSION;
    readonly currency: Currency;
    readonly asOf: string;
    /** Consolidated, per-member and per-account wealth analysis (Mission 6). */
    readonly familyWealth: FamilyWealthAnalysis;
    readonly categoryAllocationVerified: PortfolioAllocation | null;
    readonly categoryAllocationVerifiedUnavailableReason: string | null;
    readonly categoryAllocationIncludingEstimates: PortfolioAllocation | null;
    readonly categoryAllocationIncludingEstimatesUnavailableReason: string | null;
    readonly institutionAllocationVerified: PortfolioInstitutionAllocation | null;
    readonly institutionAllocationVerifiedUnavailableReason: string | null;
    readonly institutionAllocationIncludingEstimates: PortfolioInstitutionAllocation | null;
    readonly institutionAllocationIncludingEstimatesUnavailableReason: string | null;
    /** Monthly dividend/interest history; null when no transactions were supplied. */
    readonly incomeHistory: readonly PortfolioIncomeHistoryRow[] | null;
    readonly incomeHistoryUnavailableReason: string | null;
    /** Chronological ledger transactions; null when no transactions were supplied. */
    readonly transactionHistory: readonly PortfolioTransactionHistoryRow[] | null;
    readonly transactionHistoryUnavailableReason: string | null;
    /** Verified net-worth history; null when the current verified net worth is suppressed. */
    readonly performanceHistory: PortfolioPerformanceHistory | null;
    readonly performanceHistoryUnavailableReason: string | null;
    readonly limitations: readonly string[];
}

const PORTFOLIO_SNAPSHOT_LIMITATIONS: readonly string[] = [
    'Portfolio snapshot (Mission 7): one per-currency view built from ledger positions, manual holdings, cash and liabilities. No price is fetched, no currency is converted, no asset class is inferred, and no value is estimated.',
    'Ledger holdings are verified when they carry an eligible valuation observation and suppressed when they do not. Manual holdings keep the valuation basis the household recorded; estimates never enter a verified total.',
    'Category allocation regroups the asset-class allocation, so the two totals always reconcile. Institution allocation groups verified holdings, manual assets linked to an account, and cash by institution; manual assets with no account are excluded and their value is reported separately.',
    'Income and transaction histories cover only ledger transactions dated on or before the as-of date. Performance history connects dated verified net-worth points only; nothing is interpolated between points.',
    'Nothing here is a forecast, a tax calculation or a recommendation.',
];

/** A major-unit amount is accepted only when it converts to a whole number of minor units. */
const MINOR_UNIT_TOLERANCE = 1e-6;

function toMinorUnits(amount: number, label: string): number {
    if (typeof amount !== 'number' || !Number.isFinite(amount)) {
        throw new RangeError(`${label} must be a finite number of major units.`);
    }
    const minorUnits = amount * 100;
    const rounded = Math.round(minorUnits);
    if (Math.abs(minorUnits - rounded) > MINOR_UNIT_TOLERANCE) {
        throw new RangeError(
            `${label} is ${String(amount)} major units (${String(minorUnits)} minor units), which is not a whole number of paise; sub-paise precision is refused rather than silently rounded.`,
        );
    }
    return rounded;
}

function requireNonNegativeSafeInteger(value: number, label: string): number {
    if (!Number.isSafeInteger(value) || value < 0) {
        throw new RangeError(`${label} must be a non-negative safe integer.`);
    }
    return value;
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

function requireValidDate(value: unknown, label: string): Date {
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
        throw new RangeError(`${label} must be a valid date.`);
    }
    return value;
}

/** Human-readable rendering of an untrusted value for an error message; objects are never stringified with Object's default format. */
function describeValue(value: unknown): string {
    if (typeof value === 'string') {
        return value;
    }
    if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
        return String(value);
    }
    return 'unknown';
}

function requireEntityId(value: unknown, label: string): string {
    if (value === null || typeof value !== 'object') {
        throw new RangeError(`${label} must be an entity with an id.`);
    }
    const id = (value as { id?: unknown }).id;
    if (
        id === null ||
        typeof id !== 'object' ||
        typeof (id as { toString?: unknown }).toString !== 'function'
    ) {
        throw new RangeError(`${label} must be an entity with an id.`);
    }
    const text = (id as { toString(): string }).toString();
    if (text.trim() === '') {
        throw new RangeError(`${label} id cannot be empty.`);
    }
    return text;
}

interface ClassifiedHolding {
    readonly accountId: string;
    readonly institutionId: string;
    readonly memberId: string;
    readonly ownershipBasis: OwnershipBasis;
    readonly assetClass: AssetClass;
    readonly category: InvestmentCategory;
    /** Verified value, or null when a verified-basis holding has no eligible valuation. */
    readonly verifiedValueMinorUnits: number | null;
    /** Estimated (manual-estimate) value, or 0 when the holding is verified. */
    readonly estimatedValueMinorUnits: number;
    /** True for manual-estimate holdings: they contribute 0 to verified totals, never null. */
    readonly isEstimate: boolean;
}

function buildAllocation(
    rows: ReadonlyArray<{ key: string; label: string; valueMinorUnits: number }>,
): PortfolioAllocation {
    const total = rows.reduce((sum, row) => sum + row.valueMinorUnits, 0);
    // Zero rows carry no information and are omitted, matching the
    // family-wealth allocation: an estimate-only category contributes 0
    // to the verified view and must not appear as a row there.
    const sorted = [...rows]
        .filter((row) => row.valueMinorUnits !== 0)
        .sort((left, right) => left.key.localeCompare(right.key));
    return {
        totalValueMinorUnits: total,
        rows: sorted.map((row) => ({
            key: row.key,
            label: row.label,
            valueMinorUnits: row.valueMinorUnits,
            weight: total === 0 ? 0 : row.valueMinorUnits / total,
        })),
    };
}

export function buildPortfolioSnapshot(input: PortfolioSnapshotInput): PortfolioSnapshot {
    return buildPortfolioSnapshotWithFamilyWealthInput(input).snapshot;
}

/**
 * Build the snapshot together with the exact family-wealth analysis
 * input its figures were computed from, so a provenance adapter can
 * annotate those figures against the same snapshot — never a second
 * read or a reconstructed input that could describe a different
 * household state (WP30-08 serve object).
 */
export function buildPortfolioSnapshotWithFamilyWealthInput(
    input: PortfolioSnapshotInput,
): {
    readonly snapshot: PortfolioSnapshot;
    readonly familyWealthInput: FamilyWealthAnalysisInput;
} {
    if (!isRecord(input)) {
        throw new RangeError('Portfolio snapshot input must be an object.');
    }
    rejectUnknownKeys(
        input,
        [
            'currency',
            'asOf',
            'members',
            'institutions',
            'accounts',
            'instruments',
            'positions',
            'manualHoldings',
            'cash',
            'liabilities',
            'accountCashFlows',
            'transactions',
            'history',
            'priorSnapshot',
        ],
        'Portfolio snapshot input',
    );
    const { currency } = input;
    if (!Object.values(Currency).includes(currency)) {
        throw new RangeError('Portfolio snapshot requires a supported currency.');
    }
    const asOf = requireValidDate(input['asOf'], 'Portfolio snapshot asOf');
    if (!Array.isArray(input['members'])) {
        throw new RangeError('Portfolio snapshot members must be an array.');
    }
    if (!Array.isArray(input['institutions'])) {
        throw new RangeError('Portfolio snapshot institutions must be an array.');
    }
    if (!Array.isArray(input['accounts'])) {
        throw new RangeError('Portfolio snapshot accounts must be an array.');
    }
    if (!Array.isArray(input['instruments'])) {
        throw new RangeError('Portfolio snapshot instruments must be an array.');
    }
    if (!Array.isArray(input['positions'])) {
        throw new RangeError('Portfolio snapshot positions must be an array.');
    }
    if (!Array.isArray(input['manualHoldings'])) {
        throw new RangeError('Portfolio snapshot manualHoldings must be an array.');
    }
    if (!Array.isArray(input['cash'])) {
        throw new RangeError('Portfolio snapshot cash must be an array.');
    }

    const memberById = new Map<string, FamilyMember>();
    for (const [index, member] of (input['members'] as readonly unknown[]).entries()) {
        const id = requireEntityId(member, `Portfolio snapshot member ${String(index)}`);
        if (memberById.has(id)) {
            throw new RangeError(`Duplicate portfolio snapshot member id '${id}'.`);
        }
        memberById.set(id, member as FamilyMember);
    }
    const institutionById = new Map<string, FamilyInstitution>();
    for (const [index, institution] of (input['institutions'] as readonly unknown[]).entries()) {
        const id = requireEntityId(institution, `Portfolio snapshot institution ${String(index)}`);
        if (institutionById.has(id)) {
            throw new RangeError(`Duplicate portfolio snapshot institution id '${id}'.`);
        }
        institutionById.set(id, institution as FamilyInstitution);
    }
    const accountById = new Map<string, FamilyAccount>();
    for (const [index, account] of (input['accounts'] as readonly unknown[]).entries()) {
        const typed = account as FamilyAccount;
        const id = requireEntityId(account, `Portfolio snapshot account ${String(index)}`);
        if (accountById.has(id)) {
            throw new RangeError(`Duplicate portfolio snapshot account id '${id}'.`);
        }
        if (typeof typed.memberId !== 'string' || !memberById.has(typed.memberId)) {
            throw new RangeError(
                `Portfolio snapshot account '${id}' references unknown member '${typed.memberId}'.`,
            );
        }
        if (typeof typed.institutionId !== 'string' || !institutionById.has(typed.institutionId)) {
            throw new RangeError(
                `Portfolio snapshot account '${id}' references unknown institution '${typed.institutionId}'.`,
            );
        }
        if (typed.currency !== currency) {
            throw new RangeError(
                `Portfolio snapshot account '${id}' currency must match the snapshot currency; FX conversion is not performed.`,
            );
        }
        accountById.set(id, typed);
    }

    const instrumentById = new Map<string, PortfolioSnapshotInstrumentInput>();
    const assetClassByInstrument = new Map<string, AssetClass>();
    for (const [index, raw] of (input['instruments'] as readonly unknown[]).entries()) {
        const label = `Portfolio snapshot instrument ${String(index)}`;
        if (!isRecord(raw)) {
            throw new RangeError(`${label} must be an object.`);
        }
        rejectUnknownKeys(
            raw,
            ['instrumentId', 'instrumentName', 'type', 'assetClass', 'currency'],
            label,
        );
        const instrumentId = raw['instrumentId'];
        if (typeof instrumentId !== 'string' || instrumentId.trim() === '') {
            throw new RangeError(`${label} instrumentId cannot be empty.`);
        }
        if (instrumentById.has(instrumentId)) {
            throw new RangeError(`Duplicate portfolio snapshot instrument id '${instrumentId}'.`);
        }
        const instrumentName = raw['instrumentName'];
        if (typeof instrumentName !== 'string' || instrumentName.trim() === '') {
            throw new RangeError(`${label} instrumentName cannot be empty.`);
        }
        if (!Object.values(Currency).includes(raw['currency'] as Currency)) {
            throw new RangeError(`${label} currency is not supported.`);
        }
        if (raw['currency'] !== currency) {
            throw new RangeError(
                `${label} currency must match the snapshot currency; FX conversion is not performed.`,
            );
        }
        const type = raw['type'];
        const explicitClass =
            raw['assetClass'] === undefined
                ? undefined
                : parseAssetClass(raw['assetClass'], `${label} assetClass`);
        const resolved = assetClassForInvestmentType(type as InvestmentType, explicitClass);
        instrumentById.set(instrumentId, {
            instrumentId,
            instrumentName: instrumentName.trim(),
            type: type as InvestmentType,
            ...(explicitClass !== undefined ? { assetClass: explicitClass } : {}),
            currency: raw['currency'],
        });
        assetClassByInstrument.set(instrumentId, resolved);
    }

    // Classify every ledger position and map it onto a family-wealth holding input.
    const holdingInputs: FamilyWealthHoldingInput[] = [];
    const classified: ClassifiedHolding[] = [];
    const seenPositions = new Set<string>();
    for (const [index, raw] of (input['positions'] as readonly unknown[]).entries()) {
        const label = `Portfolio snapshot position ${String(index)}`;
        if (!isRecord(raw)) {
            throw new RangeError(`${label} must be an object.`);
        }
        const position = raw as unknown as InvestmentLedgerPosition;
        const account = accountById.get(position.accountId);
        if (account === undefined) {
            throw new RangeError(`${label} references unknown account '${position.accountId}'.`);
        }
        const instrument = instrumentById.get(position.instrumentId);
        if (instrument === undefined) {
            throw new RangeError(
                `${label} references unknown instrument '${position.instrumentId}'.`,
            );
        }
        const key = `${position.accountId}::${position.instrumentId}`;
        if (seenPositions.has(key)) {
            throw new RangeError(
                `Duplicate portfolio snapshot position for account '${position.accountId}' and instrument '${position.instrumentId}'.`,
            );
        }
        seenPositions.add(key);
        if (position.currency !== currency) {
            throw new RangeError(`${label} currency must match the snapshot currency.`);
        }
        const assetClass = assetClassByInstrument.get(position.instrumentId);
        if (assetClass === undefined) {
            throw new RangeError(`${label} instrument has no resolved asset class.`);
        }
        const costBasis = toMinorUnits(position.costBasis.amount, `${label} costBasis`);
        const realized = toMinorUnits(position.realizedGain.amount, `${label} realizedGain`);
        const dividends = toMinorUnits(position.dividendIncome.amount, `${label} dividendIncome`);
        const interest = toMinorUnits(position.interestIncome.amount, `${label} interestIncome`);
        const fees = toMinorUnits(position.fees.amount, `${label} fees`);
        const taxes = toMinorUnits(position.taxes.amount, `${label} taxes`);
        const value =
            position.marketValue === null
                ? null
                : toMinorUnits(position.marketValue.amount, `${label} marketValue`);
        const unrealized =
            position.unrealizedGain === null
                ? null
                : toMinorUnits(position.unrealizedGain.amount, `${label} unrealizedGain`);
        if ((value === null) !== (unrealized === null)) {
            throw new RangeError(
                `${label} market value and unrealised gain must be available together or suppressed together.`,
            );
        }
        if (typeof position.quantity !== 'number' || !Number.isFinite(position.quantity)) {
            throw new RangeError(`${label} quantity must be a finite number.`);
        }
        holdingInputs.push({
            accountId: position.accountId,
            instrumentId: position.instrumentId,
            instrumentName: instrument.instrumentName,
            assetClass,
            quantity: position.quantity,
            costBasisMinorUnits: costBasis,
            valueMinorUnits: value,
            unrealizedPnlMinorUnits: unrealized,
            realizedPnlMinorUnits: realized,
            dividendIncomeMinorUnits: dividends,
            interestIncomeMinorUnits: interest,
            feesMinorUnits: fees,
            taxesMinorUnits: taxes,
            ownershipBasis: account.ownershipBasis,
            valuationBasis: 'verified',
        });
        classified.push({
            accountId: position.accountId,
            institutionId: account.institutionId,
            memberId: account.memberId,
            ownershipBasis: account.ownershipBasis,
            assetClass,
            category: categoryForAssetClass(assetClass),
            verifiedValueMinorUnits: value,
            estimatedValueMinorUnits: 0,
            isEstimate: false,
        });
    }

    // Classify manual holdings the same way. Their asset class must already
    // be canonical; legacy free-text classes are migrated with
    // normalizeManualAssetClass before they reach this builder.
    const seenManualHoldingIds = new Set<string>();
    for (const [index, raw] of (input['manualHoldings'] as readonly unknown[]).entries()) {
        const label = `Portfolio snapshot manual holding ${String(index)}`;
        if (!isRecord(raw)) {
            throw new RangeError(`${label} must be an object.`);
        }
        const holdingId = requireEntityId(raw, label);
        if (seenManualHoldingIds.has(holdingId)) {
            throw new RangeError(
                `Duplicate portfolio snapshot manual holding id '${holdingId}'; the same holding counted twice would double-count its value.`,
            );
        }
        seenManualHoldingIds.add(holdingId);
        const holding = raw as unknown as ManualAssetHolding;
        const assetClass = parseAssetClass(holding.assetClass, `${label} assetClass`);
        const memberId = holding.memberId;
        if (!memberById.has(memberId)) {
            throw new RangeError(`${label} references unknown member '${memberId}'.`);
        }
        let institutionId: string | undefined;
        if (holding.accountId !== undefined) {
            const account = accountById.get(holding.accountId);
            if (account === undefined) {
                throw new RangeError(`${label} references unknown account '${holding.accountId}'.`);
            }
            institutionId = account.institutionId;
        }
        classified.push({
            accountId: holding.accountId ?? '',
            institutionId: institutionId ?? '',
            memberId,
            ownershipBasis: holding.ownershipBasis,
            assetClass,
            category: categoryForAssetClass(assetClass),
            verifiedValueMinorUnits:
                holding.valuationBasis === 'verified' ? holding.valueMinorUnits : null,
            estimatedValueMinorUnits:
                holding.valuationBasis === 'manual-estimate' ? holding.valueMinorUnits : 0,
            isEstimate: holding.valuationBasis === 'manual-estimate',
        });
    }

    const cashByAccount = new Map<string, number | null>();
    for (const [index, raw] of (input['cash'] as readonly unknown[]).entries()) {
        const label = `Portfolio snapshot cash entry ${String(index)}`;
        if (!isRecord(raw)) {
            throw new RangeError(`${label} must be an object.`);
        }
        rejectUnknownKeys(raw, ['accountId', 'cashMinorUnits'], label);
        const accountId = raw['accountId'];
        if (typeof accountId !== 'string' || !accountById.has(accountId)) {
            throw new RangeError(`${label} references unknown account '${String(accountId)}'.`);
        }
        if (cashByAccount.has(accountId)) {
            throw new RangeError(
                `Duplicate portfolio snapshot cash entry for account '${accountId}'.`,
            );
        }
        const cash = raw['cashMinorUnits'];
        if (cash !== null) {
            if (typeof cash !== 'number') {
                throw new RangeError(`${label} cashMinorUnits must be a number or null.`);
            }
            requireNonNegativeSafeInteger(cash, `${label} cashMinorUnits`);
        }
        cashByAccount.set(accountId, cash);
    }

    const liabilities: readonly FamilyWealthLiabilityInput[] = (
        (input['liabilities'] ?? []) as readonly unknown[]
    ).map((raw, index) => {
        const label = `Portfolio snapshot liability ${String(index)}`;
        if (!isRecord(raw)) {
            throw new RangeError(`${label} must be an object.`);
        }
        rejectUnknownKeys(
            raw,
            ['memberId', 'description', 'amountMinorUnits', 'basis', 'accountId', 'institutionId'],
            label,
        );
        const memberId = raw['memberId'];
        if (typeof memberId !== 'string' || !memberById.has(memberId)) {
            throw new RangeError(
                `${label} references unknown member '${describeValue(memberId)}'.`,
            );
        }
        const accountId = raw['accountId'];
        if (
            accountId !== undefined &&
            (typeof accountId !== 'string' || !accountById.has(accountId))
        ) {
            throw new RangeError(
                `${label} references unknown account '${describeValue(accountId)}'.`,
            );
        }
        const institutionId = raw['institutionId'];
        if (
            institutionId !== undefined &&
            (typeof institutionId !== 'string' || !institutionById.has(institutionId))
        ) {
            throw new RangeError(
                `${label} references unknown institution '${describeValue(institutionId)}'.`,
            );
        }
        const amount = raw['amountMinorUnits'];
        if (typeof amount !== 'number') {
            throw new RangeError(`${label} amountMinorUnits must be a number.`);
        }
        requireNonNegativeSafeInteger(amount, `${label} amountMinorUnits`);
        const basis = raw['basis'];
        if (basis !== 'verified' && basis !== 'manual-estimate') {
            throw new RangeError(`${label} basis must be 'verified' or 'manual-estimate'.`);
        }
        const description = raw['description'];
        if (typeof description !== 'string' || description.trim() === '') {
            throw new RangeError(`${label} description cannot be empty.`);
        }
        return {
            memberId,
            description: description.trim(),
            amountMinorUnits: amount,
            ...(typeof accountId === 'string' ? { accountId } : {}),
            ...(typeof institutionId === 'string' ? { institutionId } : {}),
            // Narrowed by the check above: only 'verified' or
            // 'manual-estimate' reaches this line.
            basis: basis === 'verified' ? 'verified' : 'manual-estimate',
        };
    });

    const history = ((input['history'] ?? []) as readonly unknown[]).map((raw, index) => {
        const label = `Portfolio snapshot history point ${String(index)}`;
        if (!isRecord(raw)) {
            throw new RangeError(`${label} must be an object.`);
        }
        rejectUnknownKeys(raw, ['asOf', 'verifiedNetWorthMinorUnits'], label);
        const asOfDate = requireValidDate(raw['asOf'], `${label} asOf`);
        if (asOfDate.getTime() >= asOf.getTime()) {
            throw new RangeError(`${label} asOf must be before the snapshot as-of date.`);
        }
        const netWorth = raw['verifiedNetWorthMinorUnits'];
        if (typeof netWorth !== 'number') {
            throw new RangeError(`${label} verifiedNetWorthMinorUnits must be a number.`);
        }
        requireNonNegativeSafeInteger(netWorth, `${label} verifiedNetWorthMinorUnits`);
        return { asOf: asOfDate, verifiedNetWorthMinorUnits: netWorth };
    });
    for (let index = 1; index < history.length; index += 1) {
        const previous = history[index - 1];
        const current = history[index];
        if (
            previous !== undefined &&
            current !== undefined &&
            current.asOf.getTime() <= previous.asOf.getTime()
        ) {
            throw new RangeError(
                'Portfolio snapshot history points must be in strictly increasing as-of order.',
            );
        }
    }

    const familyWealthInput: FamilyWealthAnalysisInput = {
        currency,
        asOf,
        members: input['members'],
        accounts: input['accounts'],
        holdings: holdingInputs,
        manualHoldings: input['manualHoldings'],
        cash: [...cashByAccount.entries()].map(([accountId, cashMinorUnits]) => ({
            accountId,
            cashMinorUnits,
        })),
        liabilities,
        ...(input['accountCashFlows'] !== undefined
            ? { accountCashFlows: input['accountCashFlows'] }
            : {}),
        ...(input['priorSnapshot'] !== undefined ? { priorSnapshot: input['priorSnapshot'] } : {}),
    };
    const familyWealth = analyzeFamilyWealth(familyWealthInput);

    // Category and institution allocations regroup the same classified
    // values. They are suppressed wholesale exactly when the matching
    // family-wealth allocation is suppressed.
    const categoryAllocationVerified =
        familyWealth.allocationVerified === null
            ? null
            : buildCategoryAllocation(classified, cashByAccount, 'verified');
    const categoryAllocationIncludingEstimates =
        familyWealth.allocationIncludingEstimates === null
            ? null
            : buildCategoryAllocation(classified, cashByAccount, 'including-estimates');
    const institutionAllocationVerified =
        familyWealth.allocationVerified === null
            ? null
            : buildInstitutionAllocation(classified, cashByAccount, accountById, 'verified');
    const institutionAllocationIncludingEstimates =
        familyWealth.allocationIncludingEstimates === null
            ? null
            : buildInstitutionAllocation(
                  classified,
                  cashByAccount,
                  accountById,
                  'including-estimates',
              );

    const { incomeHistory, transactionHistory } = buildHistories(
        input['transactions'],
        accountById,
        instrumentById,
        asOf,
        currency,
    );

    const performanceHistory = buildPerformanceHistory(history, familyWealth, asOf);

    const snapshot: PortfolioSnapshot = {
        version: PORTFOLIO_SNAPSHOT_VERSION,
        currency,
        asOf: asOf.toISOString(),
        familyWealth,
        categoryAllocationVerified,
        categoryAllocationVerifiedUnavailableReason:
            categoryAllocationVerified === null
                ? (familyWealth.allocationVerifiedUnavailableReason ??
                  'Category allocation (verified) is unavailable.')
                : null,
        categoryAllocationIncludingEstimates,
        categoryAllocationIncludingEstimatesUnavailableReason:
            categoryAllocationIncludingEstimates === null
                ? (familyWealth.allocationIncludingEstimatesUnavailableReason ??
                  'Category allocation (including estimates) is unavailable.')
                : null,
        institutionAllocationVerified,
        institutionAllocationVerifiedUnavailableReason:
            institutionAllocationVerified === null
                ? (familyWealth.allocationVerifiedUnavailableReason ??
                  'Institution allocation (verified) is unavailable.')
                : null,
        institutionAllocationIncludingEstimates,
        institutionAllocationIncludingEstimatesUnavailableReason:
            institutionAllocationIncludingEstimates === null
                ? (familyWealth.allocationIncludingEstimatesUnavailableReason ??
                  'Institution allocation (including estimates) is unavailable.')
                : null,
        incomeHistory: incomeHistory.rows,
        incomeHistoryUnavailableReason: incomeHistory.reason,
        transactionHistory: transactionHistory.rows,
        transactionHistoryUnavailableReason: transactionHistory.reason,
        performanceHistory: performanceHistory.history,
        performanceHistoryUnavailableReason: performanceHistory.reason,
        limitations: PORTFOLIO_SNAPSHOT_LIMITATIONS,
    };
    return { snapshot, familyWealthInput };
}

type AllocationView = 'verified' | 'including-estimates';

function valueForView(holding: ClassifiedHolding, view: AllocationView): number | null {
    if (view === 'verified') {
        // Estimates contribute 0 to verified totals; they are excluded,
        // never treated as missing. Only a verified-basis holding with
        // no valuation is genuinely unavailable.
        if (holding.isEstimate) {
            return 0;
        }
        return holding.verifiedValueMinorUnits;
    }
    if (holding.verifiedValueMinorUnits !== null) {
        return holding.verifiedValueMinorUnits + holding.estimatedValueMinorUnits;
    }
    if (holding.isEstimate) {
        return holding.estimatedValueMinorUnits;
    }
    return null;
}

function buildCategoryAllocation(
    classified: readonly ClassifiedHolding[],
    cashByAccount: ReadonlyMap<string, number | null>,
    view: AllocationView,
): PortfolioAllocation {
    const byCategory = new Map<InvestmentCategory, number>();
    for (const holding of classified) {
        const value = valueForView(holding, view);
        if (value === null) {
            // Suppression is decided by the caller from the family-wealth
            // allocation; reaching here with a null value is a bug.
            throw new RangeError(
                'Category allocation cannot be built while a holding value is unavailable.',
            );
        }
        byCategory.set(holding.category, (byCategory.get(holding.category) ?? 0) + value);
    }
    // Account cash is its own asset class in the family allocation, so it
    // belongs in the cash category here too; otherwise the category total
    // would not reconcile to the asset-class allocation total.
    for (const cash of cashByAccount.values()) {
        if (cash === null) {
            throw new RangeError(
                'Category allocation cannot be built while an account cash value is unavailable.',
            );
        }
        byCategory.set('cash', (byCategory.get('cash') ?? 0) + cash);
    }
    return buildAllocation(
        [...byCategory.entries()].map(([category, valueMinorUnits]) => ({
            key: category,
            label: category,
            valueMinorUnits,
        })),
    );
}

function buildInstitutionAllocation(
    classified: readonly ClassifiedHolding[],
    cashByAccount: ReadonlyMap<string, number | null>,
    accountById: ReadonlyMap<string, FamilyAccount>,
    view: AllocationView,
): PortfolioInstitutionAllocation {
    const byInstitution = new Map<string, number>();
    let valueWithoutInstitution = 0;
    for (const holding of classified) {
        const value = valueForView(holding, view);
        if (value === null) {
            throw new RangeError(
                'Institution allocation cannot be built while a holding value is unavailable.',
            );
        }
        if (holding.institutionId === '') {
            valueWithoutInstitution += value;
            continue;
        }
        byInstitution.set(
            holding.institutionId,
            (byInstitution.get(holding.institutionId) ?? 0) + value,
        );
    }
    for (const [accountId, cash] of cashByAccount.entries()) {
        if (cash === null) {
            throw new RangeError(
                'Institution allocation cannot be built while an account cash value is unavailable.',
            );
        }
        const account = accountById.get(accountId);
        if (account === undefined) {
            throw new RangeError(`Cash entry references unknown account '${accountId}'.`);
        }
        byInstitution.set(
            account.institutionId,
            (byInstitution.get(account.institutionId) ?? 0) + cash,
        );
    }
    const allocation = buildAllocation(
        [...byInstitution.entries()].map(([institutionId, valueMinorUnits]) => ({
            key: institutionId,
            label: institutionId,
            valueMinorUnits,
        })),
    );
    return { ...allocation, valueWithoutInstitutionMinorUnits: valueWithoutInstitution };
}

function buildHistories(
    transactions: readonly InvestmentTransaction[] | undefined,
    accountById: ReadonlyMap<string, FamilyAccount>,
    instrumentById: ReadonlyMap<string, PortfolioSnapshotInstrumentInput>,
    asOf: Date,
    currency: Currency,
): {
    incomeHistory: {
        rows: readonly PortfolioIncomeHistoryRow[] | null;
        reason: string | null;
    };
    transactionHistory: {
        rows: readonly PortfolioTransactionHistoryRow[] | null;
        reason: string | null;
    };
} {
    if (transactions === undefined) {
        return {
            incomeHistory: {
                rows: null,
                reason: 'No ledger transactions were supplied, so no income history is reported.',
            },
            transactionHistory: {
                rows: null,
                reason: 'No ledger transactions were supplied, so no transaction history is reported.',
            },
        };
    }
    const visible: InvestmentTransaction[] = [];
    for (const [index, transaction] of transactions.entries()) {
        const label = `Portfolio snapshot transaction ${String(index)}`;
        if (!accountById.has(transaction.accountId)) {
            throw new RangeError(`${label} references unknown account '${transaction.accountId}'.`);
        }
        const cashOnly =
            transaction.type === InvestmentTransactionType.Deposit ||
            transaction.type === InvestmentTransactionType.Withdrawal;
        const instrument = cashOnly
            ? undefined
            : instrumentById.get(transaction.instrumentId);
        if (!cashOnly && instrument === undefined) {
            throw new RangeError(
                `${label} references unknown instrument '${transaction.instrumentId}'.`,
            );
        }
        if (
            transaction.type === InvestmentTransactionType.Transfer &&
            (transaction.destinationAccountId === undefined ||
                !accountById.has(transaction.destinationAccountId))
        ) {
            throw new RangeError(
                `${label} references unknown destination account '${String(transaction.destinationAccountId)}'.`,
            );
        }
        if (transaction.currency !== currency) {
            throw new RangeError(`${label} currency must match the snapshot currency.`);
        }
        if (
            transaction.date.getTime() > asOf.getTime() ||
            transaction.recordedAt.getTime() > asOf.getTime()
        ) {
            continue;
        }
        visible.push(transaction);
    }
    visible.sort(
        (left, right) =>
            left.date.getTime() - right.date.getTime() ||
            left.recordedAt.getTime() - right.recordedAt.getTime() ||
            left.id.toString().localeCompare(right.id.toString()),
    );

    const transactionHistory: PortfolioTransactionHistoryRow[] = visible.map((transaction) => {
        const account = accountById.get(transaction.accountId);
        const cashOnly =
            transaction.type === InvestmentTransactionType.Deposit ||
            transaction.type === InvestmentTransactionType.Withdrawal;
        const instrument = cashOnly
            ? undefined
            : instrumentById.get(transaction.instrumentId);
        const destination =
            transaction.destinationAccountId === undefined
                ? undefined
                : accountById.get(transaction.destinationAccountId);
        if (
            account === undefined ||
            (!cashOnly && instrument === undefined) ||
            (transaction.type === InvestmentTransactionType.Transfer &&
                destination === undefined)
        ) {
            throw new RangeError(
                'Transaction history references an unknown account or instrument.',
            );
        }
        return {
            transactionId: transaction.id.toString(),
            accountId: transaction.accountId,
            accountName: account.name,
            instrumentId: cashOnly ? null : transaction.instrumentId,
            instrumentName: instrument?.instrumentName ?? null,
            destinationAccountId: transaction.destinationAccountId ?? null,
            destinationAccountName: destination?.name ?? null,
            type: transaction.type,
            date: transaction.date.toISOString(),
            recordedAt: transaction.recordedAt.toISOString(),
            quantity: transaction.quantity ?? null,
            unitPriceMinorUnits:
                transaction.unitPrice === undefined
                    ? null
                    : toMinorUnits(transaction.unitPrice.amount, 'Transaction unit price'),
            cashAmountMinorUnits: toMinorUnits(
                transaction.cashAmount.amount,
                'Transaction cash amount',
            ),
            externalReference: transaction.externalReference ?? null,
            provenanceSource: transaction.provenance?.source ?? null,
            provenanceSourceId: transaction.provenance?.sourceId ?? null,
        };
    });

    const byPeriod = new Map<string, PortfolioIncomeHistoryRow>();
    for (const transaction of visible) {
        if (
            transaction.type !== InvestmentTransactionType.Dividend &&
            transaction.type !== InvestmentTransactionType.Interest
        ) {
            continue;
        }
        const period = transaction.date.toISOString().slice(0, 7);
        const existing = byPeriod.get(period);
        const amount = toMinorUnits(
            transaction.cashAmount.amount,
            'Income transaction cash amount',
        );
        if (existing === undefined) {
            byPeriod.set(period, {
                period,
                dividendsMinorUnits:
                    transaction.type === InvestmentTransactionType.Dividend ? amount : 0,
                interestMinorUnits:
                    transaction.type === InvestmentTransactionType.Interest ? amount : 0,
                totalMinorUnits: amount,
                dividendTransactionCount:
                    transaction.type === InvestmentTransactionType.Dividend ? 1 : 0,
                interestTransactionCount:
                    transaction.type === InvestmentTransactionType.Interest ? 1 : 0,
                transactionIds: [transaction.id.toString()],
            });
            continue;
        }
        byPeriod.set(period, {
            period,
            dividendsMinorUnits:
                existing.dividendsMinorUnits +
                (transaction.type === InvestmentTransactionType.Dividend ? amount : 0),
            interestMinorUnits:
                existing.interestMinorUnits +
                (transaction.type === InvestmentTransactionType.Interest ? amount : 0),
            totalMinorUnits: existing.totalMinorUnits + amount,
            dividendTransactionCount:
                existing.dividendTransactionCount +
                (transaction.type === InvestmentTransactionType.Dividend ? 1 : 0),
            interestTransactionCount:
                existing.interestTransactionCount +
                (transaction.type === InvestmentTransactionType.Interest ? 1 : 0),
            transactionIds: [...existing.transactionIds, transaction.id.toString()],
        });
    }
    const incomeHistory = [...byPeriod.values()].sort((left, right) =>
        left.period.localeCompare(right.period),
    );

    return {
        incomeHistory: { rows: incomeHistory, reason: null },
        transactionHistory: { rows: transactionHistory, reason: null },
    };
}

function buildPerformanceHistory(
    history: readonly PortfolioHistoryPoint[],
    familyWealth: FamilyWealthAnalysis,
    asOf: Date,
): {
    history: PortfolioPerformanceHistory | null;
    reason: string | null;
} {
    const current = familyWealth.family.netWorthVerified;
    if (current.value === null) {
        return {
            history: null,
            reason: `Performance history is unavailable: ${current.unavailableReason ?? 'the current verified net worth is suppressed.'}`,
        };
    }
    const points: ReadonlyArray<{ asOf: string; verifiedNetWorthMinorUnits: number }> = [
        ...history.map((point) => ({
            asOf: point.asOf.toISOString(),
            verifiedNetWorthMinorUnits: point.verifiedNetWorthMinorUnits,
        })),
        {
            asOf: asOf.toISOString(),
            verifiedNetWorthMinorUnits: current.value,
        },
    ];
    const rows: PortfolioPerformanceHistoryRow[] = [];
    for (let index = 1; index < points.length; index += 1) {
        const from = points[index - 1];
        const to = points[index];
        if (from === undefined || to === undefined) {
            throw new RangeError('Performance history points are missing.');
        }
        const change = to.verifiedNetWorthMinorUnits - from.verifiedNetWorthMinorUnits;
        rows.push({
            fromAsOf: from.asOf,
            toAsOf: to.asOf,
            fromVerifiedNetWorthMinorUnits: from.verifiedNetWorthMinorUnits,
            toVerifiedNetWorthMinorUnits: to.verifiedNetWorthMinorUnits,
            changeMinorUnits: change,
            changePercent:
                from.verifiedNetWorthMinorUnits === 0
                    ? null
                    : change / from.verifiedNetWorthMinorUnits,
            changePercentUnavailableReason:
                from.verifiedNetWorthMinorUnits === 0
                    ? 'Relative change is unavailable because the starting net worth is zero.'
                    : null,
        });
    }
    return { history: { rows }, reason: null };
}

/** Re-validates a portfolio snapshot fail-closed. Never repairs. */
export function validatePortfolioSnapshot(value: unknown): void {
    if (!isRecord(value)) {
        throw new RangeError('Portfolio snapshot must be an object.');
    }
    const snapshot = value as unknown as PortfolioSnapshot;
    if (value['version'] !== PORTFOLIO_SNAPSHOT_VERSION) {
        throw new RangeError(`Portfolio snapshot version must be '${PORTFOLIO_SNAPSHOT_VERSION}'.`);
    }
    if (typeof snapshot.currency !== 'string' || !/^[A-Z]{3}$/.test(snapshot.currency)) {
        throw new RangeError('Portfolio snapshot currency must be a three-letter uppercase code.');
    }
    if (typeof snapshot.asOf !== 'string') {
        throw new RangeError('Portfolio snapshot asOf must be an ISO-8601 UTC timestamp.');
    }
    const asOfDate = new Date(snapshot.asOf);
    if (Number.isNaN(asOfDate.getTime()) || asOfDate.toISOString() !== snapshot.asOf) {
        throw new RangeError('Portfolio snapshot asOf must be an ISO-8601 UTC timestamp.');
    }
    if (!Array.isArray(snapshot.limitations) || snapshot.limitations.length === 0) {
        throw new RangeError('Portfolio snapshot must carry its limitations.');
    }
    // Read the nested analysis through the raw record: the typed
    // `snapshot.familyWealth` can never be null, so the fail-closed
    // check must run on the untrusted value, not the typed view.
    const familyWealthRecord = value['familyWealth'];
    if (
        familyWealthRecord === null ||
        typeof familyWealthRecord !== 'object' ||
        Array.isArray(familyWealthRecord)
    ) {
        throw new RangeError('Portfolio snapshot requires a family-wealth analysis.');
    }
    const familyWealth = familyWealthRecord as unknown as FamilyWealthAnalysis;
    if ((familyWealthRecord as Record<string, unknown>)['version'] !== 'family-wealth-v1') {
        throw new RangeError('Family-wealth analysis version must be family-wealth-v1.');
    }
    if (familyWealth.currency !== snapshot.currency) {
        throw new RangeError('Portfolio snapshot and family-wealth currencies must match.');
    }
    if (familyWealth.asOf !== snapshot.asOf) {
        throw new RangeError('Portfolio snapshot and family-wealth as-of dates must match.');
    }

    assertAllocationPair(
        snapshot.categoryAllocationVerified,
        snapshot.categoryAllocationVerifiedUnavailableReason,
        'category allocation (verified)',
    );
    assertAllocationPair(
        snapshot.categoryAllocationIncludingEstimates,
        snapshot.categoryAllocationIncludingEstimatesUnavailableReason,
        'category allocation (including estimates)',
    );
    assertAllocationPair(
        snapshot.institutionAllocationVerified,
        snapshot.institutionAllocationVerifiedUnavailableReason,
        'institution allocation (verified)',
    );
    assertAllocationPair(
        snapshot.institutionAllocationIncludingEstimates,
        snapshot.institutionAllocationIncludingEstimatesUnavailableReason,
        'institution allocation (including estimates)',
    );

    // Category allocation regroups the asset-class allocation: totals reconcile.
    if (
        snapshot.categoryAllocationVerified !== null &&
        familyWealth.allocationVerified !== null &&
        snapshot.categoryAllocationVerified.totalValueMinorUnits !==
            familyWealth.allocationVerified.totalValueMinorUnits
    ) {
        throw new RangeError(
            'Category allocation (verified) total does not reconcile to the asset-class allocation total.',
        );
    }
    if (
        snapshot.categoryAllocationIncludingEstimates !== null &&
        familyWealth.allocationIncludingEstimates !== null &&
        snapshot.categoryAllocationIncludingEstimates.totalValueMinorUnits !==
            familyWealth.allocationIncludingEstimates.totalValueMinorUnits
    ) {
        throw new RangeError(
            'Category allocation (including estimates) total does not reconcile to the asset-class allocation total.',
        );
    }
    if (
        (snapshot.categoryAllocationVerified === null) !==
        (familyWealth.allocationVerified === null)
    ) {
        throw new RangeError(
            'Category allocation (verified) availability must match the asset-class allocation availability.',
        );
    }
    if (
        (snapshot.categoryAllocationIncludingEstimates === null) !==
        (familyWealth.allocationIncludingEstimates === null)
    ) {
        throw new RangeError(
            'Category allocation (including estimates) availability must match the asset-class allocation availability.',
        );
    }

    // Institution allocation covers holdings + manual assets linked to an
    // account + cash; manual assets with no account are reported separately.
    if (snapshot.institutionAllocationVerified !== null) {
        const family = familyWealth.family;
        if (family.holdingsVerifiedValue.value === null || family.cash.value === null) {
            throw new RangeError(
                'Institution allocation (verified) is available while family verified holdings or cash are suppressed.',
            );
        }
        const expected =
            family.holdingsVerifiedValue.value +
            family.manualAssetsVerifiedValueMinorUnits +
            family.cash.value -
            snapshot.institutionAllocationVerified.valueWithoutInstitutionMinorUnits;
        if (snapshot.institutionAllocationVerified.totalValueMinorUnits !== expected) {
            throw new RangeError(
                'Institution allocation (verified) total does not reconcile to family verified holdings + manual assets + cash, less assets without an institution.',
            );
        }
        if (snapshot.institutionAllocationVerified.valueWithoutInstitutionMinorUnits < 0) {
            throw new RangeError(
                'Institution allocation value without an institution cannot be negative.',
            );
        }
    }
    if (
        (snapshot.institutionAllocationVerified === null) !==
        (familyWealth.allocationVerified === null)
    ) {
        throw new RangeError(
            'Institution allocation (verified) availability must match the asset-class allocation availability.',
        );
    }
    if (
        (snapshot.institutionAllocationIncludingEstimates === null) !==
        (familyWealth.allocationIncludingEstimates === null)
    ) {
        throw new RangeError(
            'Institution allocation (including estimates) availability must match the asset-class allocation availability.',
        );
    }

    // Income history totals reconcile to the family income totals.
    if (snapshot.incomeHistory !== null) {
        const dividends = snapshot.incomeHistory.reduce(
            (sum, row) => sum + row.dividendsMinorUnits,
            0,
        );
        const interest = snapshot.incomeHistory.reduce(
            (sum, row) => sum + row.interestMinorUnits,
            0,
        );
        if (dividends !== familyWealth.income.dividendsMinorUnits) {
            throw new RangeError(
                'Income history dividends do not reconcile to the family income dividends.',
            );
        }
        if (interest !== familyWealth.income.interestMinorUnits) {
            throw new RangeError(
                'Income history interest does not reconcile to the family income interest.',
            );
        }
        for (const row of snapshot.incomeHistory) {
            if (
                row.totalMinorUnits !== row.dividendsMinorUnits + row.interestMinorUnits ||
                row.transactionIds.length !==
                    row.dividendTransactionCount + row.interestTransactionCount
            ) {
                throw new RangeError('Income history row does not reconcile to its components.');
            }
        }
        const periods = snapshot.incomeHistory.map((row) => row.period);
        const sorted = [...periods].sort();
        if (periods.some((period, index) => period !== sorted[index])) {
            throw new RangeError('Income history periods must be in ascending order.');
        }
    } else if (snapshot.incomeHistoryUnavailableReason === null) {
        throw new RangeError('An unavailable income history must carry an unavailable reason.');
    }

    if (snapshot.transactionHistory !== null) {
        const rows = snapshot.transactionHistory;
        for (let index = 1; index < rows.length; index += 1) {
            const previous = rows[index - 1];
            const current = rows[index];
            if (previous === undefined || current === undefined) {
                throw new RangeError('Transaction history rows are missing.');
            }
            if (
                current.date < previous.date ||
                (current.date === previous.date && current.recordedAt < previous.recordedAt) ||
                (current.date === previous.date &&
                    current.recordedAt === previous.recordedAt &&
                    current.transactionId <= previous.transactionId)
            ) {
                throw new RangeError('Transaction history must be in chronological order.');
            }
        }
    } else if (snapshot.transactionHistoryUnavailableReason === null) {
        throw new RangeError(
            'An unavailable transaction history must carry an unavailable reason.',
        );
    }

    if (snapshot.performanceHistory !== null) {
        for (const row of snapshot.performanceHistory.rows) {
            if (
                row.changeMinorUnits !==
                row.toVerifiedNetWorthMinorUnits - row.fromVerifiedNetWorthMinorUnits
            ) {
                throw new RangeError('Performance history change does not reconcile.');
            }
            if (row.fromVerifiedNetWorthMinorUnits === 0) {
                if (row.changePercent !== null) {
                    throw new RangeError(
                        'Performance history relative change must be unavailable when the starting net worth is zero.',
                    );
                }
            } else if (
                row.changePercent === null ||
                Math.abs(
                    row.changePercent - row.changeMinorUnits / row.fromVerifiedNetWorthMinorUnits,
                ) > 1e-12
            ) {
                throw new RangeError('Performance history relative change does not reconcile.');
            }
        }
    } else if (snapshot.performanceHistoryUnavailableReason === null) {
        throw new RangeError(
            'An unavailable performance history must carry an unavailable reason.',
        );
    }
}

function assertAllocationPair(
    allocation: PortfolioAllocation | PortfolioInstitutionAllocation | null,
    unavailableReason: string | null,
    label: string,
): void {
    if (allocation === null) {
        if (unavailableReason === null || unavailableReason.trim() === '') {
            throw new RangeError(`An unavailable ${label} must carry an unavailable reason.`);
        }
        return;
    }
    if (unavailableReason !== null) {
        throw new RangeError(`An available ${label} cannot carry an unavailable reason.`);
    }
    const valueTotal = allocation.rows.reduce((sum, row) => sum + row.valueMinorUnits, 0);
    if (allocation.rows.length > 0 && valueTotal !== allocation.totalValueMinorUnits) {
        throw new RangeError(`${label} row values must sum to the allocation total.`);
    }
    if (allocation.rows.length > 0) {
        const weightTotal = allocation.rows.reduce((sum, row) => sum + row.weight, 0);
        if (Math.abs(weightTotal - 1) > Number.EPSILON * allocation.rows.length * 8) {
            throw new RangeError(`${label} weights must sum to 1.`);
        }
    }
    for (const row of allocation.rows) {
        if (row.valueMinorUnits < 0 || row.weight < 0 || row.weight > 1) {
            throw new RangeError(
                `${label} rows must carry non-negative values and weights from 0 through 1.`,
            );
        }
    }
}
