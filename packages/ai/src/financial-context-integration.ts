/**
 * Integration adapter: real PFO workspace payload -> financial context,
 * plus the deterministic workflows computed from that context.
 *
 * The shapes consumed here mirror the dashboard workspace payload
 * (schema v16, `apps/dashboard/backup.js` and its collection
 * validators) and the analytics position projection
 * (`InvestmentLedgerPosition` in `@pfo/analytics`). They are declared
 * structurally, not imported: `@pfo/ai` carries no package
 * dependencies, and the dashboard itself mirrors package contracts the
 * same way. Only the fields actually read are declared; every
 * collection is optional because older payloads legitimately omit
 * newer collections.
 *
 * Fail-closed rules, on top of {@link buildFinancialContext}:
 *
 * - An absent collection is missing data, never an empty one. A
 *   present-but-empty collection is the caller asserting "none" and
 *   stays present. Payload collections this adapter does not consume
 *   are named in `unconsumedCollections` (known) or
 *   `unrecognisedCollections` (unknown), never silently dropped.
 * - Recorded amounts (balance-sheet records, goals, cash-flow
 *   entries, ledger cash amounts) must be exact to the paise, per
 *   owner ruling 5B; sub-paise recorded amounts reject. Derived
 *   amounts (quantity x valuation price, analytics cost basis) may
 *   carry finer precision and are rounded to the nearest paise —
 *   the same conversion the dashboard allocation/concentration
 *   analyses use — with `roundedToPaise` set in provenance whenever
 *   rounding actually changed the value.
 * - Nothing is converted between currencies. Records in a currency
 *   other than the workspace currency are excluded and listed in
 *   `excludedForeignCurrency`; no exchange rate is ever assumed.
 * - Every mapped item carries provenance: source collection and
 *   record, effective date (null when the record is undated — never
 *   replaced by "now"), currency, and a quality grade
 *   (`verified` / `estimated` / `unverified`) taken from the basis
 *   the household recorded. Undated items report `stale: null`
 *   (unknown), not fresh.
 * - Future-dated holdings, valuations, transactions and cash-flow
 *   entries are not yet effective: they are excluded with a warning.
 *   Future metadata timestamps (export/recorded/updated) reject the
 *   payload as corrupt rather than being clamped.
 * - Investments come from analytics positions when the caller
 *   supplies them (canonical FIFO cost basis — this adapter does not
 *   reimplement that engine). Without positions, invested amount is
 *   net cash deployed from ledger purchases/sales and is labelled as
 *   such; it is never presented as cost basis.
 *
 * The workflows are deterministic arithmetic over the built context
 * and its provenance. They make no AI call and activate no provider;
 * provider selection and paid-activation gating live elsewhere. A
 * metric that cannot be computed from present data is `null`
 * (unknown), never zero, and the workflow says what is missing.
 */

import {
    buildFinancialContext,
    type AllocationItem,
    type AssetItem,
    type CashflowItem,
    type EvidenceKind,
    type FinancialContext,
    type FinancialContextInput,
    type FinancialContextSectionInput,
    type FinancialContextSectionKind,
    type GoalItem,
    type InvestmentItem,
    type LiabilityItem,
    type ProvenanceSourceRef,
    type TransactionItem,
} from './financial-context.js';

/* ------------------------------------------------------------------ */
/* Payload shapes (structural mirrors of the dashboard collections)    */
/* ------------------------------------------------------------------ */

/** Balance-sheet record (`records`): `value` is rupees, exact to paise. */
export interface PfoPayloadRecord {
    readonly name: string;
    readonly category: string;
    readonly type: 'asset' | 'liability';
    readonly value: number;
}

/** Saved goal (`goals`): amounts are rupees, exact to paise. */
export interface PfoPayloadGoal {
    readonly id: string;
    readonly name: string;
    readonly targetAmount: number;
    readonly currentAmount: number;
    readonly targetDate: string;
    readonly createdAt: string;
    readonly updatedAt: string;
    readonly monthlyContributionPaise?: number;
}

/** Cash-flow ledger entry (`cashFlowEntries`): `amount` is positive rupees. */
export interface PfoPayloadCashFlowEntry {
    readonly id: string;
    readonly date: string;
    readonly type: 'income' | 'expense';
    readonly category: string;
    readonly description: string;
    readonly amount: number;
    readonly recurring: boolean;
}

export interface PfoFamilyAccount {
    readonly id: string;
    readonly name: string;
    readonly currency: string;
    readonly type?: string;
}

/**
 * Manually valued holding (`familyManualHoldings`).
 * `valueMinorUnits` is integer minor units of the linked account's
 * currency, or of the workspace currency when no account is linked
 * (the registry records no currency of its own).
 */
export interface PfoFamilyManualHolding {
    readonly id: string;
    readonly memberId: string;
    readonly accountId?: string;
    readonly assetClass: string;
    readonly description: string;
    readonly valueMinorUnits: number;
    readonly valuationBasis: 'verified' | 'manual-estimate';
    readonly valuationSource: string;
    readonly asOf: string;
    readonly recordedAt: string;
}

/** Family liability (`familyLiabilities`); carries no id of its own. */
export interface PfoFamilyLiability {
    readonly memberId: string;
    readonly accountId?: string;
    readonly institutionId?: string;
    readonly description: string;
    readonly amountMinorUnits: number;
    readonly basis: 'verified' | 'manual-estimate';
}

export interface PfoInvestmentAccount {
    readonly id: string;
    readonly name: string;
    readonly currency: string;
    readonly type?: string;
}

export interface PfoInvestmentInstrument {
    readonly id: string;
    readonly name: string;
    readonly type: string;
    readonly currency: string;
    readonly symbol?: string;
}

export interface PfoMoneyAmount {
    readonly amount: number;
    readonly currency: string;
}

/** Investment ledger transaction (`investmentTransactions`). */
export interface PfoInvestmentTransaction {
    readonly id: string;
    readonly accountId: string;
    readonly instrumentId: string;
    readonly type: string;
    readonly cashAmount: PfoMoneyAmount;
    readonly date: string;
    readonly recordedAt: string;
    readonly quantity?: number;
    readonly provenance?: {
        readonly source: string;
        readonly sourceId?: string;
    };
}

/** Valuation observation (`investmentValuations`); price may be sub-paise. */
export interface PfoInvestmentValuation {
    readonly instrumentId: string;
    readonly price: PfoMoneyAmount;
    readonly asOf: string;
    readonly recordedAt: string;
    readonly sourceType: 'manual' | 'provider';
    readonly sourceName: string;
}

export interface PfoAllocationTarget {
    readonly key: string;
    readonly weightPercent: number;
}

/** Allocation policy version (`investmentAllocationPolicies`). */
export interface PfoAllocationPolicy {
    readonly id: string;
    readonly policySetId: string;
    readonly version: number;
    readonly name: string;
    readonly currency: string;
    readonly scope: 'portfolio' | 'account';
    readonly accountId?: string;
    readonly groupBy: string;
    readonly effectiveFrom: string;
    readonly recordedAt: string;
    readonly targets: readonly PfoAllocationTarget[];
}

export interface PfoConcentrationRule {
    readonly key: string;
    readonly maxWeightPercent: number;
    readonly operator: '>' | '>=';
}

/** Concentration policy version (`investmentConcentrationPolicies`). */
export interface PfoConcentrationPolicy {
    readonly id: string;
    readonly policySetId: string;
    readonly version: number;
    readonly name: string;
    readonly currency: string;
    readonly scope: 'portfolio' | 'account';
    readonly accountId?: string;
    readonly groupBy: string;
    readonly effectiveFrom: string;
    readonly recordedAt: string;
    readonly rules: readonly PfoConcentrationRule[];
}

/**
 * Persisted FIRE run (`fireSimulationRecords.runs[]`). Only the
 * fields the readiness workflow reads are declared; the dashboard
 * revalidates the full record (including recomputing the result from
 * the assumptions) before it can enter a payload.
 */
export interface PfoFireSimulationRun {
    readonly id: string;
    readonly recordedAt: string;
    readonly input: {
        readonly asOfDate: string;
        readonly investableAssetsPaise: number;
        readonly liabilitiesPaise: number;
        readonly monthlyContributionPaise: number;
        readonly monthlyExpensesTodayPaise: number;
        readonly targetAgeYears: number;
        readonly currentAgeYears: number;
    };
    readonly result: {
        readonly targetCorpusTodayPaise: number;
        readonly monthsToFinancialIndependence: number | null;
        readonly financialIndependenceDate: string | null;
        readonly reachedByTargetAge: boolean;
        readonly warnings: readonly string[];
    };
}

export interface PfoFireSimulationRecords {
    readonly version: number;
    readonly runs: readonly PfoFireSimulationRun[];
}

/** Reconciliation history entry (`ledgerReconciliationHistory`). */
export interface PfoLedgerReconciliationHistoryEntry {
    readonly entryId: string;
    readonly reportKind: string;
    readonly asOf: string;
    readonly generatedAt: string;
    readonly sourceName: string;
    readonly status: 'reconciled' | 'differences-found';
    readonly transactionCount: number;
    readonly mismatchCount: number;
    readonly unmatchedCount: number;
    readonly ambiguousCount: number;
    readonly findingCount: number;
}

/** Pending-review queue item (`ledgerPendingReviewQueue`), subset read. */
export interface PfoLedgerPendingReviewItem {
    readonly itemId: string;
    readonly status: string;
    readonly createdAt: string;
    readonly sourceName?: string;
}

/**
 * The workspace payload collections this adapter reads. Every field
 * is optional: absent means the payload does not carry that
 * collection (older schema, or not yet recorded), which is reported
 * as missing data rather than treated as empty.
 */
export interface PfoWorkspacePayload {
    readonly schemaVersion?: number;
    readonly currency?: string;
    readonly exportedAt?: string;
    readonly records?: readonly PfoPayloadRecord[];
    readonly goals?: readonly PfoPayloadGoal[];
    readonly cashFlowEntries?: readonly PfoPayloadCashFlowEntry[];
    readonly familyAccounts?: readonly PfoFamilyAccount[];
    readonly familyManualHoldings?: readonly PfoFamilyManualHolding[];
    readonly familyLiabilities?: readonly PfoFamilyLiability[];
    readonly investmentAccounts?: readonly PfoInvestmentAccount[];
    readonly investmentInstruments?: readonly PfoInvestmentInstrument[];
    readonly investmentTransactions?: readonly PfoInvestmentTransaction[];
    readonly investmentValuations?: readonly PfoInvestmentValuation[];
    readonly investmentAllocationPolicies?: readonly PfoAllocationPolicy[];
    readonly investmentConcentrationPolicies?: readonly PfoConcentrationPolicy[];
    readonly fireSimulationRecords?: PfoFireSimulationRecords;
    readonly ledgerReconciliationHistory?: readonly PfoLedgerReconciliationHistoryEntry[];
    readonly ledgerPendingReviewQueue?: readonly PfoLedgerPendingReviewItem[];
    /** Other payload collections may be present; they are reported, not read. */
    readonly [collection: string]: unknown;
}

/**
 * Analytics position projection (mirror of `InvestmentLedgerPosition`
 * fields read here). Money amounts are rupees and may be sub-paise.
 * Supplying positions is how the caller provides canonical FIFO cost
 * basis; without them the adapter falls back to net cash deployed.
 */
export interface PfoInvestmentPosition {
    readonly accountId: string;
    readonly instrumentId: string;
    readonly instrumentName: string;
    readonly currency: string;
    readonly quantity: number;
    readonly costBasis: PfoMoneyAmount;
    readonly marketValue: PfoMoneyAmount | null;
    readonly valuationAsOf: string | null;
    readonly valuationSource: string | null;
    readonly valuationSourceType: 'manual' | 'provider' | null;
}

/* ------------------------------------------------------------------ */
/* Provenance, warnings, options                                       */
/* ------------------------------------------------------------------ */

/**
 * Quality grade from the basis the household recorded:
 * `verified` (statement/provider/verified basis), `estimated`
 * (manual estimate), `unverified` (recorded with no basis stated).
 */
export type FinancialDataQuality = 'verified' | 'estimated' | 'unverified';

/** Per-item provenance sidecar, aligned with context evidence ids. */
export interface ItemProvenance {
    readonly section: FinancialContextSectionKind;
    readonly itemId: string;
    /** `ev:<section>:<itemId>`, matching the built context. */
    readonly evidenceId: string;
    /** Payload collection the item came from, e.g. `familyManualHoldings`. */
    readonly collection: string;
    /** Source record id, or null when the collection carries none. */
    readonly sourceRecordId: string | null;
    /** Human-readable source, e.g. the valuation source name. */
    readonly source: string;
    /** ISO timestamp the value is effective as of; null when undated. */
    readonly effectiveDate: string | null;
    readonly currency: string;
    readonly quality: FinancialDataQuality;
    /** True/false against `maxAgeMs`; null when undated (unknown). */
    readonly stale: boolean | null;
    /** True when a derived amount was rounded to the nearest paise. */
    readonly roundedToPaise: boolean;
}

export type IntegrationWarningCode =
    | 'missing-collection'
    | 'section-omitted-undated'
    | 'stale-section'
    | 'stale-item'
    | 'undated-item'
    | 'estimated-item'
    | 'unverified-item'
    | 'foreign-currency-excluded'
    | 'future-dated-item-excluded'
    | 'unvalued-investment'
    | 'sub-paise-rounded'
    | 'positions-not-supplied'
    | 'negative-net-deployed'
    | 'allocation-unavailable'
    | 'no-allocation-policy'
    | 'no-concentration-policy'
    | 'no-fire-run'
    | 'stale-fire-run'
    | 'open-reconciliation-exceptions'
    | 'pending-review-items'
    | 'unconsumed-collection'
    | 'unrecognised-collection';

export interface IntegrationWarning {
    readonly code: IntegrationWarningCode;
    readonly message: string;
    readonly section?: FinancialContextSectionKind;
    readonly collection?: string;
    readonly itemId?: string;
}

export interface ExcludedForeignCurrencyRecord {
    readonly collection: string;
    readonly recordId: string | null;
    readonly label: string;
    readonly currency: string;
}

/** The policy version selected for drift/concentration comparison. */
export interface SelectedPolicyRef {
    readonly id: string;
    readonly policySetId: string;
    readonly version: number;
    readonly name: string;
    readonly groupBy: string;
    readonly effectiveFrom: string;
    readonly recordedAt: string;
}

export interface SelectedAllocationPolicy extends SelectedPolicyRef {
    readonly targets: PfoAllocationPolicy['targets'];
}

export interface SelectedConcentrationPolicy extends SelectedPolicyRef {
    readonly rules: PfoConcentrationPolicy['rules'];
}

export interface ReconciliationSummary {
    readonly historyPresent: boolean;
    readonly latestEntryId: string | null;
    readonly latestStatus: 'reconciled' | 'differences-found' | null;
    readonly latestAsOf: string | null;
    readonly latestFindingCount: number | null;
    readonly mismatchCount: number | null;
    readonly unmatchedCount: number | null;
    readonly ambiguousCount: number | null;
    readonly pendingReviewCount: number | null;
    readonly pendingReviewPresent: boolean;
}

export interface IntegratedFinancialContext {
    readonly context: FinancialContext;
    /** Workspace currency every figure is denominated in. */
    readonly currency: string;
    readonly provenance: readonly ItemProvenance[];
    readonly warnings: readonly IntegrationWarning[];
    readonly excludedForeignCurrency: readonly ExcludedForeignCurrencyRecord[];
    /** Known payload collections present but not consumed by this adapter. */
    readonly unconsumedCollections: readonly string[];
    /** Payload keys this adapter does not recognise at all. */
    readonly unrecognisedCollections: readonly string[];
    readonly allocationPolicy: SelectedAllocationPolicy | null;
    readonly concentrationPolicy: SelectedConcentrationPolicy | null;
    /** Latest FIRE run by recorded-at, or null when none is persisted. */
    readonly fireRun: PfoFireSimulationRun | null;
    readonly reconciliation: ReconciliationSummary;
}

export interface AdaptPfoPayloadOptions {
    /** Explicit "now" (ISO-8601 with offset). The wall clock is never read. */
    readonly now: string;
    /** Maximum acceptable section age in milliseconds; must be positive. */
    readonly maxAgeMs: number;
    /**
     * Workspace currency. Defaults to the payload's own `currency`;
     * when neither is present the adapter refuses rather than
     * assuming INR.
     */
    readonly currency?: string;
    /**
     * Effective date for undated collections (balance-sheet records,
     * family liabilities) when the payload carries no `exportedAt`.
     * Without either, undated sections are omitted with a warning
     * instead of being dated "now".
     */
    readonly payloadAsOf?: string;
    /** Analytics positions with canonical cost basis, when available. */
    readonly positions?: readonly PfoInvestmentPosition[];
    readonly requiredSections?: readonly FinancialContextSectionKind[];
}

export class FinancialContextIntegrationError extends Error {
    public readonly code = 'invalid-pfo-payload' as const;

    public constructor(message: string) {
        super(message);
        this.name = 'FinancialContextIntegrationError';
    }
}

function fail(message: string): never {
    throw new FinancialContextIntegrationError(message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireText(value: unknown, what: string): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
        fail(`${what} must be a non-empty string`);
    }
    return value.trim();
}

/** Parse a timestamp to epoch ms; rejects anything unparseable. */
function parseMs(value: unknown, what: string): number {
    const text = requireText(value, what);
    const ms = Date.parse(text);
    if (!Number.isFinite(ms)) {
        fail(`${what} must be an ISO-8601 timestamp`);
    }
    return ms;
}

// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- typed collection accessor; callers name the element type
function requireCollection<T>(
    payload: Record<string, unknown>,
    key: string,
): readonly T[] | undefined {
    const value = payload[key];
    if (value === undefined) {
        return undefined;
    }
    if (!Array.isArray(value)) {
        fail(`payload.${key} must be an array when present`);
    }
    return value as readonly T[];
}

// Same float tolerance the dashboard exact-paise check uses: far
// below half a paise, so a genuinely sub-paise amount still fails.
const PAISE_TOLERANCE = 1e-6;

/** Recorded rupees -> integer paise, refusing sub-paise (ruling 5B). */
function exactPaise(rupees: unknown, what: string): number {
    if (typeof rupees !== 'number' || !Number.isFinite(rupees)) {
        fail(`${what} must be a finite amount`);
    }
    const paise = rupees * 100;
    if (!Number.isSafeInteger(Math.round(paise))) {
        fail(`${what} exceeds the safe integer paise range`);
    }
    if (Math.abs(paise - Math.round(paise)) > PAISE_TOLERANCE) {
        fail(`${what} must be exact to paise; sub-paise amounts are refused, not rounded`);
    }
    return Math.round(paise);
}

/** Derived rupees -> integer paise, rounding and reporting that it did. */
function derivedPaise(
    rupees: number,
    what: string,
): { readonly paise: number; readonly rounded: boolean } {
    if (!Number.isFinite(rupees)) {
        fail(`${what} must be a finite amount`);
    }
    const paise = rupees * 100;
    const roundedPaise = Math.round(paise);
    if (!Number.isSafeInteger(roundedPaise)) {
        fail(`${what} exceeds the safe integer paise range`);
    }
    return { paise: roundedPaise, rounded: Math.abs(paise - roundedPaise) > PAISE_TOLERANCE };
}

function requireMinorUnits(value: unknown, what: string): number {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
        fail(`${what} must be a non-negative integer in minor units`);
    }
    return value;
}

function evidenceKindFor(quality: FinancialDataQuality): EvidenceKind {
    return quality === 'estimated' ? 'estimate' : 'fact';
}

/** Every top-level key a schema-v16 workspace payload may carry. */
const KNOWN_PAYLOAD_KEYS: ReadonlySet<string> = new Set([
    'schemaVersion',
    'currency',
    'exportedAt',
    'excludedCollections',
    'records',
    'goals',
    'cashFlowEntries',
    'budgets',
    'historicalSnapshots',
    'investmentAccounts',
    'investmentInstruments',
    'investmentTransactions',
    'investmentValuations',
    'investmentCashAccounts',
    'investmentCashMovements',
    'investmentCashTransfers',
    'investmentCashStatements',
    'investmentAllocationPolicies',
    'allocationPoliciesMigratedFromV6',
    'investmentConcentrationPolicies',
    'concentrationPoliciesMigratedFromV7',
    'investmentExposureClassifications',
    'exposureClassificationsMigratedFromV8',
    'investmentExposurePolicies',
    'exposurePoliciesMigratedFromV9',
    'investmentDrawdownSnapshots',
    'investmentDrawdownCalendars',
    'investmentStatementEvidence',
    'familyMembers',
    'familyInstitutions',
    'familyAccounts',
    'familyManualHoldings',
    'familyLiabilities',
    'ledgerImportTemplates',
    'ledgerPendingReviewQueue',
    'ledgerReconciliationHistory',
    'investmentCorporateActions',
    'accountLinks',
    'ledgerCorrectionProposals',
    'ledgerReconciliationFindings',
    'investmentLedgerImportOutcomes',
    'investmentLedgerImportSessions',
    'ledgerReconciliationRuns',
    'accountConnections',
    'accountSyncHistory',
    'dashboardImportHistory',
    'ledgerFindingEvidence',
    'insurancePolicies',
    'estateNominations',
    'familyObligations',
    'illiquidAssets',
    'instrumentClassifications',
    'consolidatedFamilyWealthRecords',
    'aiResearchRecords',
    'aiProviderSelection',
    'marketIntelligenceRecords',
    'fireSimulationRecords',
    'restoreDrillRecord',
]);

const CONSUMED_KEYS: ReadonlySet<string> = new Set([
    'schemaVersion',
    'currency',
    'exportedAt',
    'records',
    'goals',
    'cashFlowEntries',
    'familyAccounts',
    'familyManualHoldings',
    'familyLiabilities',
    'investmentAccounts',
    'investmentInstruments',
    'investmentTransactions',
    'investmentValuations',
    'investmentAllocationPolicies',
    'investmentConcentrationPolicies',
    'fireSimulationRecords',
    'ledgerReconciliationHistory',
    'ledgerPendingReviewQueue',
]);

interface Collector {
    readonly warnings: IntegrationWarning[];
    readonly provenance: ItemProvenance[];
    readonly excludedForeignCurrency: ExcludedForeignCurrencyRecord[];
    readonly nowMs: number;
    readonly maxAgeMs: number;
    readonly currency: string;
    /** Effective date for undated collections; null when unknown. */
    readonly undatedAsOf: string | null;
}

function warn(collector: Collector, warning: IntegrationWarning): void {
    collector.warnings.push(warning);
}

function makeProvenance(
    collector: Collector,
    entry: Omit<ItemProvenance, 'evidenceId' | 'stale'>,
): ItemProvenance {
    const stale =
        entry.effectiveDate === null
            ? null
            : collector.nowMs - Date.parse(entry.effectiveDate) > collector.maxAgeMs;
    return { ...entry, evidenceId: `ev:${entry.section}:${entry.itemId}`, stale };
}

/**
 * Commit provenance drafts for a section that is actually included,
 * emitting the per-item warnings. Drafts for an omitted section are
 * discarded so provenance never dangles outside the built context.
 */
function commitProvenance(collector: Collector, drafts: readonly ItemProvenance[]): void {
    for (const entry of drafts) {
        collector.provenance.push(entry);
        warnForProvenance(collector, entry);
    }
}

function warnForProvenance(collector: Collector, entry: ItemProvenance): void {
    const stale = entry.stale;
    if (entry.effectiveDate === null) {
        warn(collector, {
            code: 'undated-item',
            message: `${entry.collection} item "${entry.itemId}" carries no effective date; its freshness is unknown, not fresh.`,
            section: entry.section,
            collection: entry.collection,
            itemId: entry.itemId,
        });
    } else if (stale === true) {
        warn(collector, {
            code: 'stale-item',
            message: `${entry.collection} item "${entry.itemId}" is effective ${entry.effectiveDate}, older than the maximum age.`,
            section: entry.section,
            collection: entry.collection,
            itemId: entry.itemId,
        });
    }
    if (entry.quality === 'estimated') {
        warn(collector, {
            code: 'estimated-item',
            message: `${entry.collection} item "${entry.itemId}" is a manual estimate, not a verified value.`,
            section: entry.section,
            collection: entry.collection,
            itemId: entry.itemId,
        });
    } else if (entry.quality === 'unverified') {
        warn(collector, {
            code: 'unverified-item',
            message: `${entry.collection} item "${entry.itemId}" was recorded with no verification basis.`,
            section: entry.section,
            collection: entry.collection,
            itemId: entry.itemId,
        });
    }
    if (entry.roundedToPaise) {
        warn(collector, {
            code: 'sub-paise-rounded',
            message: `${entry.collection} item "${entry.itemId}" is a derived amount rounded to the nearest paise.`,
            section: entry.section,
            collection: entry.collection,
            itemId: entry.itemId,
        });
    }
}

function excludeForeign(
    collector: Collector,
    collection: string,
    recordId: string | null,
    label: string,
    currency: string,
): void {
    collector.excludedForeignCurrency.push({ collection, recordId, label, currency });
    warn(collector, {
        code: 'foreign-currency-excluded',
        message: `${collection} record "${label}" is denominated in ${currency}, not the workspace currency ${collector.currency}; excluded without conversion.`,
        collection,
        ...(recordId === null ? {} : { itemId: recordId }),
    });
}

/**
 * Section as-of: the latest known effective date among its items, or
 * the undated-collections date when items are undated. Returns null
 * when no honest date exists; the caller then omits the section.
 */
function sectionAsOf(
    collector: Collector,
    effectiveDates: ReadonlyArray<string | null>,
): string | null {
    let latest: string | null = null;
    let latestMs = Number.NEGATIVE_INFINITY;
    for (const date of effectiveDates) {
        if (date !== null) {
            const ms = Date.parse(date);
            if (ms > latestMs) {
                latestMs = ms;
                latest = date;
            }
        }
    }
    if (latest !== null) {
        return latest;
    }
    return collector.undatedAsOf;
}

function omitUndatedSection(
    collector: Collector,
    section: FinancialContextSectionKind,
    collection: string,
): void {
    warn(collector, {
        code: 'section-omitted-undated',
        message: `${collection} carries no effective date and the payload has no exportedAt/payloadAsOf; the ${section} section is reported missing rather than dated "now".`,
        section,
        collection,
    });
}

function missingCollection(
    collector: Collector,
    collection: string,
    section?: FinancialContextSectionKind,
): void {
    warn(collector, {
        code: 'missing-collection',
        message: `Payload does not carry ${collection}; treated as missing data, not as empty.`,
        collection,
        ...(section === undefined ? {} : { section }),
    });
}

const SOURCE_RECORDS: ProvenanceSourceRef = {
    id: 'src:records',
    kind: 'manual-entry',
    label: 'Balance-sheet records',
};
const SOURCE_MANUAL_HOLDINGS: ProvenanceSourceRef = {
    id: 'src:familyManualHoldings',
    kind: 'manual-entry',
    label: 'Family manual holdings',
};
const SOURCE_FAMILY_LIABILITIES: ProvenanceSourceRef = {
    id: 'src:familyLiabilities',
    kind: 'manual-entry',
    label: 'Family liabilities',
};
const SOURCE_GOALS: ProvenanceSourceRef = {
    id: 'src:goals',
    kind: 'manual-entry',
    label: 'Saved goals',
};
const SOURCE_CASHFLOW: ProvenanceSourceRef = {
    id: 'src:cashFlowEntries',
    kind: 'ledger',
    label: 'Cash-flow ledger',
};
const SOURCE_LEDGER: ProvenanceSourceRef = {
    id: 'src:investmentTransactions',
    kind: 'ledger',
    label: 'Investment ledger',
};
const SOURCE_POSITIONS: ProvenanceSourceRef = {
    id: 'src:positions',
    kind: 'calculation',
    label: 'Analytics positions (canonical cost basis)',
};
const SOURCE_ALLOCATION: ProvenanceSourceRef = {
    id: 'src:allocation',
    kind: 'calculation',
    label: 'Allocation derived from valued investments',
};

interface SectionDraft<K extends FinancialContextSectionKind> {
    readonly sources: ProvenanceSourceRef[];
    readonly items: NonNullable<FinancialContextInput[K]>['items'];
    readonly provenance: ItemProvenance[];
}

type MutableFinancialContextInput = {
    -readonly [K in FinancialContextSectionKind]?: FinancialContextSectionInput<K>;
};

function commitSection<K extends FinancialContextSectionKind>(
    collector: Collector,
    input: MutableFinancialContextInput,
    kind: K,
    collection: string,
    draft: SectionDraft<K>,
    options: { readonly partialEmptyMeansMissing?: boolean } = {},
): void {
    // A section fed by several collections asserts "none" only when
    // every source collection was present; with a source absent and
    // no items from the rest, the section is missing, not empty.
    if (options.partialEmptyMeansMissing === true && draft.items.length === 0) {
        return;
    }
    const asOf = sectionAsOf(
        collector,
        draft.provenance.map((entry) => entry.effectiveDate),
    );
    if (asOf === null) {
        omitUndatedSection(collector, kind, collection);
        return;
    }
    // The generic key makes the mapped-type assignment unprovable to
    // the compiler; draft items are typed per-section by SectionDraft.
    (input as Record<string, unknown>)[kind] = {
        asOf,
        sources: draft.sources,
        items: draft.items,
    };
    commitProvenance(collector, draft.provenance);
}

/** Latest policy version effective on/before now, portfolio scope, workspace currency. */
function selectPolicy<T extends PfoAllocationPolicy | PfoConcentrationPolicy>(
    policies: readonly T[] | undefined,
    collector: Collector,
    collection: string,
    missingCode: 'no-allocation-policy' | 'no-concentration-policy',
): { readonly policy: T; readonly ref: SelectedPolicyRef } | null {
    if (policies === undefined) {
        missingCollection(collector, collection);
        return null;
    }
    const nowDate = new Date(collector.nowMs).toISOString().slice(0, 10);
    const eligible = policies.filter((policy) => {
        if (!isRecord(policy)) {
            fail(`${collection} entries must be objects`);
        }
        requireText(policy.id, `${collection}.id`);
        requireText(policy.effectiveFrom, `${collection}.effectiveFrom`);
        const recordedMs = parseMs(policy.recordedAt, `${collection}.recordedAt`);
        if (recordedMs > collector.nowMs) {
            fail(`${collection} policy "${policy.id}" was recorded in the future`);
        }
        return (
            policy.scope === 'portfolio' &&
            policy.currency === collector.currency &&
            policy.effectiveFrom <= nowDate
        );
    });
    if (eligible.length === 0) {
        warn(collector, {
            code: missingCode,
            message: `No portfolio-scope ${collection} policy in ${collector.currency} is effective yet; drift/breach judgement is unavailable, not assumed.`,
            collection,
        });
        return null;
    }
    const sorted = [...eligible].sort(
        (a, b) =>
            a.effectiveFrom.localeCompare(b.effectiveFrom) ||
            a.recordedAt.localeCompare(b.recordedAt) ||
            a.version - b.version ||
            a.id.localeCompare(b.id),
    );
    const policy = sorted[sorted.length - 1] as T;
    return {
        policy,
        ref: {
            id: policy.id,
            policySetId: policy.policySetId,
            version: policy.version,
            name: policy.name,
            groupBy: policy.groupBy,
            effectiveFrom: policy.effectiveFrom,
            recordedAt: policy.recordedAt,
        },
    };
}

/**
 * Map a PFO workspace payload (plus optional analytics positions) to
 * a built financial context with provenance. Throws
 * {@link FinancialContextIntegrationError} on malformed records,
 * sub-paise recorded amounts, future metadata timestamps, or a
 * missing workspace currency; absent collections and stale/estimated
 * data are reported, never thrown and never filled in.
 */
export function buildFinancialContextFromPfoPayload(
    payload: PfoWorkspacePayload,
    options: AdaptPfoPayloadOptions,
): IntegratedFinancialContext {
    if (!isRecord(payload)) {
        fail('payload must be an object');
    }
    if (!isRecord(options)) {
        fail('options must be an object');
    }
    const nowMs = parseMs(options.now, 'options.now');
    if (!Number.isSafeInteger(options.maxAgeMs) || options.maxAgeMs <= 0) {
        fail('options.maxAgeMs must be a positive integer number of milliseconds');
    }
    const currency = requireText(
        options.currency ?? payload.currency,
        'workspace currency (options.currency or payload.currency)',
    );
    if (!/^[A-Z]{3}$/.test(currency)) {
        fail(`workspace currency "${currency}" must be a three-letter code`);
    }
    let undatedAsOf: string | null = null;
    const undatedRaw = payload.exportedAt ?? options.payloadAsOf;
    if (undatedRaw !== undefined) {
        const undatedMs = parseMs(undatedRaw, 'payload.exportedAt/payloadAsOf');
        if (undatedMs > nowMs) {
            fail('payload exportedAt/payloadAsOf is in the future relative to now');
        }
        undatedAsOf = requireText(undatedRaw, 'payload.exportedAt/payloadAsOf');
    }

    const collector: Collector = {
        warnings: [],
        provenance: [],
        excludedForeignCurrency: [],
        nowMs,
        maxAgeMs: options.maxAgeMs,
        currency,
        undatedAsOf,
    };
    const raw = payload as Record<string, unknown>;
    const records = requireCollection<PfoPayloadRecord>(raw, 'records');
    const goals = requireCollection<PfoPayloadGoal>(raw, 'goals');
    const cashFlowEntries = requireCollection<PfoPayloadCashFlowEntry>(raw, 'cashFlowEntries');
    const familyAccounts = requireCollection<PfoFamilyAccount>(raw, 'familyAccounts');
    const manualHoldings = requireCollection<PfoFamilyManualHolding>(raw, 'familyManualHoldings');
    const familyLiabilities = requireCollection<PfoFamilyLiability>(raw, 'familyLiabilities');
    const investmentAccounts = requireCollection<PfoInvestmentAccount>(raw, 'investmentAccounts');
    const instruments = requireCollection<PfoInvestmentInstrument>(raw, 'investmentInstruments');
    const investmentTransactions = requireCollection<PfoInvestmentTransaction>(
        raw,
        'investmentTransactions',
    );
    const valuations = requireCollection<PfoInvestmentValuation>(raw, 'investmentValuations');
    const allocationPolicies = requireCollection<PfoAllocationPolicy>(
        raw,
        'investmentAllocationPolicies',
    );
    const concentrationPolicies = requireCollection<PfoConcentrationPolicy>(
        raw,
        'investmentConcentrationPolicies',
    );
    const reconciliationHistory = requireCollection<PfoLedgerReconciliationHistoryEntry>(
        raw,
        'ledgerReconciliationHistory',
    );
    const pendingReview = requireCollection<PfoLedgerPendingReviewItem>(
        raw,
        'ledgerPendingReviewQueue',
    );

    const familyAccountById = new Map<string, PfoFamilyAccount>();
    for (const account of familyAccounts ?? []) {
        if (!isRecord(account)) {
            fail('familyAccounts entries must be objects');
        }
        familyAccountById.set(requireText(account.id, 'familyAccounts.id'), account);
    }
    const investmentAccountById = new Map<string, PfoInvestmentAccount>();
    for (const account of investmentAccounts ?? []) {
        if (!isRecord(account)) {
            fail('investmentAccounts entries must be objects');
        }
        investmentAccountById.set(requireText(account.id, 'investmentAccounts.id'), account);
    }
    const instrumentById = new Map<string, PfoInvestmentInstrument>();
    for (const instrument of instruments ?? []) {
        if (!isRecord(instrument)) {
            fail('investmentInstruments entries must be objects');
        }
        instrumentById.set(requireText(instrument.id, 'investmentInstruments.id'), instrument);
    }

    const input: MutableFinancialContextInput = {};

    /* Assets: balance-sheet records + family manual holdings. The two
       collections are kept distinct in provenance; totals that mix
       them are labelled as such by the workflows, because the same
       holding could legitimately appear in both. */
    if (records === undefined && manualHoldings === undefined) {
        missingCollection(collector, 'records', 'assets');
        missingCollection(collector, 'familyManualHoldings', 'assets');
    } else {
        const items: AssetItem[] = [];
        const drafts: ItemProvenance[] = [];
        const sources: ProvenanceSourceRef[] = [];
        if (records !== undefined) {
            sources.push(SOURCE_RECORDS);
            records.forEach((record, index) => {
                if (!isRecord(record)) {
                    fail(`records[${String(index)}] must be an object`);
                }
                if (record.type !== 'asset') {
                    return;
                }
                const name = requireText(record.name, `records[${String(index)}].name`);
                const itemId = `record-asset-${String(index)}`;
                items.push({
                    id: itemId,
                    label: name,
                    category: requireText(record.category, `records[${String(index)}].category`),
                    valuePaise: exactPaise(record.value, `records[${String(index)}].value`),
                    evidenceKind: 'fact',
                    sourceRefIds: [SOURCE_RECORDS.id],
                    note: 'Balance-sheet record; no valuation basis or date recorded.',
                });
                drafts.push(
                    makeProvenance(collector, {
                        section: 'assets',
                        itemId,
                        collection: 'records',
                        sourceRecordId: null,
                        source: 'Balance-sheet records',
                        effectiveDate: null,
                        currency,
                        quality: 'unverified',
                        roundedToPaise: false,
                    }),
                );
            });
        } else {
            missingCollection(collector, 'records', 'assets');
        }
        if (manualHoldings !== undefined) {
            sources.push(SOURCE_MANUAL_HOLDINGS);
            for (const holding of manualHoldings) {
                if (!isRecord(holding)) {
                    fail('familyManualHoldings entries must be objects');
                }
                const id = requireText(holding.id, 'familyManualHoldings.id');
                const account =
                    holding.accountId === undefined
                        ? undefined
                        : familyAccountById.get(holding.accountId);
                if (holding.accountId !== undefined && account === undefined) {
                    fail(`familyManualHoldings "${id}" references an unknown account`);
                }
                const holdingCurrency = account?.currency ?? currency;
                const description = requireText(
                    holding.description,
                    'familyManualHoldings.description',
                );
                if (holdingCurrency !== currency) {
                    excludeForeign(
                        collector,
                        'familyManualHoldings',
                        id,
                        description,
                        holdingCurrency,
                    );
                    continue;
                }
                const valuationBasis: unknown = holding.valuationBasis;
                if (valuationBasis !== 'verified' && valuationBasis !== 'manual-estimate') {
                    fail(`familyManualHoldings "${id}" valuationBasis is unsupported`);
                }
                const asOfMs = parseMs(holding.asOf, 'familyManualHoldings.asOf');
                const recordedMs = parseMs(holding.recordedAt, 'familyManualHoldings.recordedAt');
                if (recordedMs > nowMs) {
                    fail(`familyManualHoldings "${id}" was recorded in the future`);
                }
                if (asOfMs > nowMs) {
                    warn(collector, {
                        code: 'future-dated-item-excluded',
                        message: `familyManualHoldings "${id}" is effective ${holding.asOf}, in the future; excluded until effective.`,
                        section: 'assets',
                        collection: 'familyManualHoldings',
                        itemId: id,
                    });
                    continue;
                }
                const quality: FinancialDataQuality =
                    holding.valuationBasis === 'verified' ? 'verified' : 'estimated';
                const itemId = `manual-holding-${id}`;
                items.push({
                    id: itemId,
                    label: description,
                    category: requireText(holding.assetClass, 'familyManualHoldings.assetClass'),
                    valuePaise: requireMinorUnits(
                        holding.valueMinorUnits,
                        'familyManualHoldings.valueMinorUnits',
                    ),
                    evidenceKind: evidenceKindFor(quality),
                    sourceRefIds: [SOURCE_MANUAL_HOLDINGS.id],
                    note: `Valuation basis ${holding.valuationBasis}; source ${requireText(holding.valuationSource, 'familyManualHoldings.valuationSource')}.`,
                });
                drafts.push(
                    makeProvenance(collector, {
                        section: 'assets',
                        itemId,
                        collection: 'familyManualHoldings',
                        sourceRecordId: id,
                        source: holding.valuationSource,
                        effectiveDate: holding.asOf,
                        currency,
                        quality,
                        roundedToPaise: false,
                    }),
                );
            }
        } else {
            missingCollection(collector, 'familyManualHoldings', 'assets');
        }
        commitSection(
            collector,
            input,
            'assets',
            'records/familyManualHoldings',
            { sources, items, provenance: drafts },
            { partialEmptyMeansMissing: records === undefined || manualHoldings === undefined },
        );
    }

    /* Liabilities: balance-sheet records + family liabilities. */
    if (records === undefined && familyLiabilities === undefined) {
        missingCollection(collector, 'familyLiabilities', 'liabilities');
    } else {
        const items: LiabilityItem[] = [];
        const drafts: ItemProvenance[] = [];
        const sources: ProvenanceSourceRef[] = [];
        if (records !== undefined) {
            sources.push(SOURCE_RECORDS);
            records.forEach((record, index) => {
                if (record.type !== 'liability') {
                    return;
                }
                const name = requireText(record.name, `records[${String(index)}].name`);
                const itemId = `record-liability-${String(index)}`;
                items.push({
                    id: itemId,
                    label: name,
                    category: requireText(record.category, `records[${String(index)}].category`),
                    outstandingPaise: exactPaise(record.value, `records[${String(index)}].value`),
                    evidenceKind: 'fact',
                    sourceRefIds: [SOURCE_RECORDS.id],
                    note: 'Balance-sheet record; no basis, due date or date recorded.',
                });
                drafts.push(
                    makeProvenance(collector, {
                        section: 'liabilities',
                        itemId,
                        collection: 'records',
                        sourceRecordId: null,
                        source: 'Balance-sheet records',
                        effectiveDate: null,
                        currency,
                        quality: 'unverified',
                        roundedToPaise: false,
                    }),
                );
            });
        }
        if (familyLiabilities !== undefined) {
            sources.push(SOURCE_FAMILY_LIABILITIES);
            familyLiabilities.forEach((liability, index) => {
                if (!isRecord(liability)) {
                    fail(`familyLiabilities[${String(index)}] must be an object`);
                }
                const account =
                    liability.accountId === undefined
                        ? undefined
                        : familyAccountById.get(liability.accountId);
                if (liability.accountId !== undefined && account === undefined) {
                    fail(`familyLiabilities[${String(index)}] references an unknown account`);
                }
                const liabilityCurrency = account?.currency ?? currency;
                const description = requireText(
                    liability.description,
                    'familyLiabilities.description',
                );
                if (liabilityCurrency !== currency) {
                    excludeForeign(
                        collector,
                        'familyLiabilities',
                        null,
                        description,
                        liabilityCurrency,
                    );
                    return;
                }
                const liabilityBasis: unknown = liability.basis;
                if (liabilityBasis !== 'verified' && liabilityBasis !== 'manual-estimate') {
                    fail(`familyLiabilities[${String(index)}] basis is unsupported`);
                }
                const quality: FinancialDataQuality =
                    liability.basis === 'verified' ? 'verified' : 'estimated';
                const itemId = `family-liability-${String(index)}`;
                items.push({
                    id: itemId,
                    label: description,
                    category: 'family-liability',
                    outstandingPaise: requireMinorUnits(
                        liability.amountMinorUnits,
                        'familyLiabilities.amountMinorUnits',
                    ),
                    evidenceKind: evidenceKindFor(quality),
                    sourceRefIds: [SOURCE_FAMILY_LIABILITIES.id],
                    note: `Basis ${liability.basis}; no due date or effective date recorded.`,
                });
                drafts.push(
                    makeProvenance(collector, {
                        section: 'liabilities',
                        itemId,
                        collection: 'familyLiabilities',
                        sourceRecordId: null,
                        source: 'Family liabilities',
                        effectiveDate: null,
                        currency,
                        quality,
                        roundedToPaise: false,
                    }),
                );
            });
        } else {
            missingCollection(collector, 'familyLiabilities', 'liabilities');
        }
        commitSection(
            collector,
            input,
            'liabilities',
            'records/familyLiabilities',
            { sources, items, provenance: drafts },
            {
                partialEmptyMeansMissing: records === undefined || familyLiabilities === undefined,
            },
        );
    }

    /* Investments: analytics positions when supplied, otherwise net
       cash deployed per instrument from the ledger. Current value
       comes only from an eligible valuation; absent valuation means
       unknown, never invested amount. */
    interface InvestmentDraft {
        item: InvestmentItem;
        provenance: ItemProvenance;
        instrumentType: string;
    }
    const investmentDrafts: InvestmentDraft[] = [];
    let investmentsPresent = false;
    if (options.positions !== undefined) {
        investmentsPresent = true;
        interface PositionGroup {
            name: string;
            costRupees: number;
            marketRupees: number | null;
            valuationAsOf: string | null;
            valuationSource: string | null;
            valuationSourceType: 'manual' | 'provider' | null;
            quantity: number;
        }
        const groups = new Map<string, PositionGroup>();
        for (const position of options.positions) {
            if (!isRecord(position)) {
                fail('positions entries must be objects');
            }
            const instrumentId = requireText(position.instrumentId, 'positions.instrumentId');
            if (position.currency !== currency) {
                excludeForeign(
                    collector,
                    'positions',
                    instrumentId,
                    position.instrumentName,
                    requireText(position.currency, 'positions.currency'),
                );
                continue;
            }
            if (!Number.isFinite(position.quantity) || position.quantity < 0) {
                fail(`positions "${instrumentId}" quantity must be non-negative and finite`);
            }
            if (position.quantity === 0) {
                continue;
            }
            const group = groups.get(instrumentId) ?? {
                name: requireText(position.instrumentName, 'positions.instrumentName'),
                costRupees: 0,
                marketRupees: 0,
                valuationAsOf: null,
                valuationSource: null,
                valuationSourceType: null,
                quantity: 0,
            };
            group.quantity += position.quantity;
            group.costRupees += position.costBasis.amount;
            if (position.marketValue === null) {
                group.marketRupees = null;
            } else if (group.marketRupees !== null) {
                group.marketRupees += position.marketValue.amount;
            }
            if (position.valuationAsOf !== null) {
                const valuationMs = parseMs(position.valuationAsOf, 'positions.valuationAsOf');
                if (valuationMs > nowMs) {
                    fail(`positions "${instrumentId}" valuation is dated in the future`);
                }
                // Earliest valuation governs freshness of the group.
                if (group.valuationAsOf === null || position.valuationAsOf < group.valuationAsOf) {
                    group.valuationAsOf = position.valuationAsOf;
                    group.valuationSource = position.valuationSource;
                    group.valuationSourceType = position.valuationSourceType;
                }
            }
            groups.set(instrumentId, group);
        }
        for (const [instrumentId, group] of groups) {
            const invested = derivedPaise(
                group.costRupees,
                `positions "${instrumentId}" cost basis`,
            );
            const current =
                group.marketRupees === null
                    ? null
                    : derivedPaise(group.marketRupees, `positions "${instrumentId}" market value`);
            if (invested.paise < 0 || (current !== null && current.paise < 0)) {
                fail(`positions "${instrumentId}" amounts must not be negative`);
            }
            const quality: FinancialDataQuality =
                current === null
                    ? 'unverified'
                    : group.valuationSourceType === 'provider'
                      ? 'verified'
                      : 'unverified';
            const itemId = `investment-${instrumentId}`;
            if (current === null) {
                warn(collector, {
                    code: 'unvalued-investment',
                    message: `Investment "${group.name}" has no eligible valuation; current value is unknown, not its cost basis.`,
                    section: 'investments',
                    collection: 'positions',
                    itemId,
                });
            }
            investmentDrafts.push({
                item: {
                    id: itemId,
                    label: group.name,
                    instrument: instrumentById.get(instrumentId)?.type ?? 'unclassified',
                    investedPaise: invested.paise,
                    ...(current === null ? {} : { currentValuePaise: current.paise }),
                    evidenceKind: 'fact',
                    sourceRefIds: [SOURCE_POSITIONS.id],
                    note: 'Invested amount is canonical FIFO cost basis from analytics positions.',
                },
                provenance: makeProvenance(collector, {
                    section: 'investments',
                    itemId,
                    collection: 'positions',
                    sourceRecordId: instrumentId,
                    source: group.valuationSource ?? 'Analytics positions',
                    effectiveDate: group.valuationAsOf,
                    currency,
                    quality,
                    roundedToPaise: invested.rounded || (current?.rounded ?? false),
                }),
                instrumentType: instrumentById.get(instrumentId)?.type ?? 'unclassified',
            });
        }
    } else if (investmentTransactions !== undefined) {
        investmentsPresent = true;
        warn(collector, {
            code: 'positions-not-supplied',
            message:
                'Analytics positions were not supplied; invested amounts are net cash deployed from ledger purchases/sales, not FIFO cost basis.',
            section: 'investments',
            collection: 'investmentTransactions',
        });
        interface LedgerGroup {
            netDeployedPaise: number;
            quantity: number;
            latestDate: string | null;
        }
        const groups = new Map<string, LedgerGroup>();
        for (const transaction of investmentTransactions) {
            if (!isRecord(transaction)) {
                fail('investmentTransactions entries must be objects');
            }
            const id = requireText(transaction.id, 'investmentTransactions.id');
            const dateMs = parseMs(transaction.date, 'investmentTransactions.date');
            const recordedMs = parseMs(transaction.recordedAt, 'investmentTransactions.recordedAt');
            if (recordedMs > nowMs) {
                fail(`investmentTransactions "${id}" was recorded in the future`);
            }
            if (transaction.type !== 'Purchase' && transaction.type !== 'Sale') {
                continue;
            }
            const instrumentId = requireText(
                transaction.instrumentId,
                'investmentTransactions.instrumentId',
            );
            if (transaction.cashAmount.currency !== currency) {
                excludeForeign(
                    collector,
                    'investmentTransactions',
                    id,
                    instrumentById.get(instrumentId)?.name ?? instrumentId,
                    requireText(
                        transaction.cashAmount.currency,
                        'investmentTransactions.cashAmount.currency',
                    ),
                );
                continue;
            }
            if (dateMs > nowMs) {
                warn(collector, {
                    code: 'future-dated-item-excluded',
                    message: `investmentTransactions "${id}" is dated ${transaction.date}, in the future; excluded until effective.`,
                    section: 'investments',
                    collection: 'investmentTransactions',
                    itemId: id,
                });
                continue;
            }
            const cashPaise = exactPaise(
                transaction.cashAmount.amount,
                'investmentTransactions.cashAmount.amount',
            );
            const quantity = transaction.quantity;
            if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity <= 0) {
                fail(`investmentTransactions "${id}" quantity must be positive and finite`);
            }
            const group = groups.get(instrumentId) ?? {
                netDeployedPaise: 0,
                quantity: 0,
                latestDate: null,
            };
            // Purchase cash is negative, sale cash positive (ledger rule).
            group.netDeployedPaise += -cashPaise;
            group.quantity += transaction.type === 'Purchase' ? quantity : -quantity;
            if (group.latestDate === null || transaction.date > group.latestDate) {
                group.latestDate = transaction.date;
            }
            groups.set(instrumentId, group);
        }
        // Latest eligible valuation per instrument.
        const latestValuation = new Map<string, PfoInvestmentValuation>();
        for (const valuation of valuations ?? []) {
            if (!isRecord(valuation)) {
                fail('investmentValuations entries must be objects');
            }
            const asOfMs = parseMs(valuation.asOf, 'investmentValuations.asOf');
            const recordedMs = parseMs(valuation.recordedAt, 'investmentValuations.recordedAt');
            if (recordedMs > nowMs) {
                fail('investmentValuations entry was recorded in the future');
            }
            if (asOfMs > nowMs || valuation.price.currency !== currency) {
                continue;
            }
            const existing = latestValuation.get(valuation.instrumentId);
            if (
                existing === undefined ||
                valuation.asOf > existing.asOf ||
                (valuation.asOf === existing.asOf && valuation.recordedAt > existing.recordedAt)
            ) {
                latestValuation.set(valuation.instrumentId, valuation);
            }
        }
        if (valuations === undefined) {
            missingCollection(collector, 'investmentValuations', 'investments');
        }
        for (const [instrumentId, group] of groups) {
            if (group.quantity <= 0) {
                continue;
            }
            const instrument = instrumentById.get(instrumentId);
            const name = instrument?.name ?? instrumentId;
            const valuation = latestValuation.get(instrumentId);
            const current =
                valuation === undefined
                    ? null
                    : derivedPaise(
                          group.quantity * valuation.price.amount,
                          `investmentValuations "${instrumentId}" current value`,
                      );
            if (current !== null && current.paise < 0) {
                fail(`investmentValuations "${instrumentId}" price must not be negative`);
            }
            const quality: FinancialDataQuality =
                valuation === undefined
                    ? 'unverified'
                    : valuation.sourceType === 'provider'
                      ? 'verified'
                      : 'unverified';
            const itemId = `investment-${instrumentId}`;
            if (current === null) {
                warn(collector, {
                    code: 'unvalued-investment',
                    message: `Investment "${name}" has no eligible valuation; current value is unknown, not its net cash deployed.`,
                    section: 'investments',
                    collection: 'investmentValuations',
                    itemId,
                });
            }
            if (group.netDeployedPaise < 0) {
                warn(collector, {
                    code: 'negative-net-deployed',
                    message: `Investment "${name}" has negative net cash deployed (sales exceed purchases); invested amount is shown as zero and must not be read as cost basis.`,
                    section: 'investments',
                    collection: 'investmentTransactions',
                    itemId,
                });
            }
            investmentDrafts.push({
                item: {
                    id: itemId,
                    label: name,
                    instrument: instrument?.type ?? 'unclassified',
                    investedPaise: Math.max(group.netDeployedPaise, 0),
                    ...(current === null ? {} : { currentValuePaise: current.paise }),
                    evidenceKind: 'fact',
                    sourceRefIds: [SOURCE_LEDGER.id],
                    note: 'Invested amount is net cash deployed (purchases less sales), not FIFO cost basis; supply analytics positions for cost basis.',
                },
                provenance: makeProvenance(collector, {
                    section: 'investments',
                    itemId,
                    collection: 'investmentTransactions',
                    sourceRecordId: instrumentId,
                    source: valuation?.sourceName ?? 'Investment ledger',
                    effectiveDate: valuation?.asOf ?? group.latestDate,
                    currency,
                    quality,
                    roundedToPaise: current?.rounded ?? false,
                }),
                instrumentType: instrument?.type ?? 'unclassified',
            });
        }
    } else {
        missingCollection(collector, 'investmentTransactions', 'investments');
    }
    if (investmentsPresent) {
        commitSection(collector, input, 'investments', 'investmentTransactions/positions', {
            sources: [options.positions !== undefined ? SOURCE_POSITIONS : SOURCE_LEDGER],
            items: investmentDrafts.map((draft) => draft.item),
            provenance: investmentDrafts.map((draft) => draft.provenance),
        });
    }

    /* Allocation: valued investments only, weights by largest
       remainder so they sum to exactly 10000 bps. Unvalued holdings
       suppress the section rather than renormalising over a subset. */
    const valuedDrafts = investmentDrafts.filter(
        (draft) => draft.item.currentValuePaise !== undefined,
    );
    if (!investmentsPresent || investmentDrafts.length === 0) {
        warn(collector, {
            code: 'allocation-unavailable',
            message: 'Allocation is unavailable: no investments are present to allocate.',
            section: 'allocation',
        });
    } else if (valuedDrafts.length !== investmentDrafts.length) {
        warn(collector, {
            code: 'allocation-unavailable',
            message:
                'Allocation is unavailable: at least one open investment has no valuation, and partial allocation is not renormalised.',
            section: 'allocation',
        });
    } else {
        const totalPaise = valuedDrafts.reduce(
            (sum, draft) => sum + (draft.item.currentValuePaise as number),
            0,
        );
        if (totalPaise <= 0) {
            warn(collector, {
                code: 'allocation-unavailable',
                message: 'Allocation is unavailable: valued investments total zero.',
                section: 'allocation',
            });
        } else {
            const exactWeights = valuedDrafts.map(
                (draft) => ((draft.item.currentValuePaise as number) * 10_000) / totalPaise,
            );
            const weights = exactWeights.map((weight) => Math.floor(weight));
            let remainder = 10_000 - weights.reduce((sum, weight) => sum + weight, 0);
            const byFraction = exactWeights
                .map((weight, index) => ({ index, fraction: weight - Math.floor(weight) }))
                .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
            for (const entry of byFraction) {
                if (remainder <= 0) {
                    break;
                }
                weights[entry.index] = (weights[entry.index] as number) + 1;
                remainder -= 1;
            }
            const items: AllocationItem[] = [];
            const drafts: ItemProvenance[] = [];
            valuedDrafts.forEach((draft, index) => {
                const itemId = `allocation-${draft.item.id.replace(/^investment-/, '')}`;
                items.push({
                    id: itemId,
                    label: draft.item.label,
                    assetClass: draft.instrumentType,
                    valuePaise: draft.item.currentValuePaise as number,
                    weightBps: weights[index] as number,
                    evidenceKind: evidenceKindFor(draft.provenance.quality),
                    sourceRefIds: [SOURCE_ALLOCATION.id],
                    note: 'Derived from valued investments; weight by largest remainder.',
                });
                drafts.push(
                    makeProvenance(collector, {
                        section: 'allocation',
                        itemId,
                        collection: draft.provenance.collection,
                        sourceRecordId: draft.provenance.sourceRecordId,
                        source: 'Derived from valued investments',
                        effectiveDate: draft.provenance.effectiveDate,
                        currency,
                        quality: draft.provenance.quality,
                        roundedToPaise: draft.provenance.roundedToPaise,
                    }),
                );
            });
            commitSection(collector, input, 'allocation', 'investmentValuations', {
                sources: [SOURCE_ALLOCATION],
                items,
                provenance: drafts,
            });
        }
    }

    /* Transactions: the investment ledger, cash amounts as recorded. */
    if (investmentTransactions === undefined) {
        missingCollection(collector, 'investmentTransactions', 'transactions');
    } else {
        const items: TransactionItem[] = [];
        const drafts: ItemProvenance[] = [];
        for (const transaction of investmentTransactions) {
            const id = requireText(transaction.id, 'investmentTransactions.id');
            const dateMs = parseMs(transaction.date, 'investmentTransactions.date');
            if (transaction.cashAmount.currency !== currency) {
                excludeForeign(
                    collector,
                    'investmentTransactions',
                    id,
                    `${transaction.type} ${id}`,
                    requireText(
                        transaction.cashAmount.currency,
                        'investmentTransactions.cashAmount.currency',
                    ),
                );
                continue;
            }
            if (dateMs > nowMs) {
                warn(collector, {
                    code: 'future-dated-item-excluded',
                    message: `investmentTransactions "${id}" is dated ${transaction.date}, in the future; excluded until effective.`,
                    section: 'transactions',
                    collection: 'investmentTransactions',
                    itemId: id,
                });
                continue;
            }
            const instrument =
                transaction.instrumentId === ''
                    ? undefined
                    : instrumentById.get(transaction.instrumentId);
            const account = investmentAccountById.get(transaction.accountId);
            const provenanceSource = transaction.provenance?.source;
            const quality: FinancialDataQuality =
                provenanceSource === 'import-session' || provenanceSource === 'provider-sync'
                    ? 'verified'
                    : 'unverified';
            const itemId = `transaction-${id}`;
            items.push({
                id: itemId,
                label: `${transaction.type}${instrument === undefined ? '' : ` ${instrument.name}`}`,
                date: transaction.date.slice(0, 10),
                amountPaise: exactPaise(
                    transaction.cashAmount.amount,
                    'investmentTransactions.cashAmount.amount',
                ),
                ...(account === undefined ? {} : { accountLabel: account.name }),
                evidenceKind: 'fact',
                sourceRefIds: [SOURCE_LEDGER.id],
                ...(provenanceSource === undefined
                    ? {}
                    : { note: `Ledger provenance: ${provenanceSource}.` }),
            });
            drafts.push(
                makeProvenance(collector, {
                    section: 'transactions',
                    itemId,
                    collection: 'investmentTransactions',
                    sourceRecordId: id,
                    source:
                        provenanceSource === undefined
                            ? 'Investment ledger'
                            : `Investment ledger (${provenanceSource})`,
                    effectiveDate: transaction.date,
                    currency,
                    quality,
                    roundedToPaise: false,
                }),
            );
        }
        commitSection(collector, input, 'transactions', 'investmentTransactions', {
            sources: [SOURCE_LEDGER],
            items,
            provenance: drafts,
        });
    }

    /* Cashflows: household income/expense ledger entries. */
    if (cashFlowEntries === undefined) {
        missingCollection(collector, 'cashFlowEntries', 'cashflows');
    } else {
        const items: CashflowItem[] = [];
        const drafts: ItemProvenance[] = [];
        for (const entry of cashFlowEntries) {
            if (!isRecord(entry)) {
                fail('cashFlowEntries entries must be objects');
            }
            const id = requireText(entry.id, 'cashFlowEntries.id');
            const date = requireText(entry.date, 'cashFlowEntries.date');
            const dateMs = parseMs(`${date}T00:00:00Z`, 'cashFlowEntries.date');
            const entryType: unknown = entry.type;
            if (entryType !== 'income' && entryType !== 'expense') {
                fail(`cashFlowEntries "${id}" type is unsupported`);
            }
            if (typeof entry.recurring !== 'boolean') {
                fail(`cashFlowEntries "${id}" recurring must be a boolean`);
            }
            if (dateMs > nowMs) {
                warn(collector, {
                    code: 'future-dated-item-excluded',
                    message: `cashFlowEntries "${id}" is dated ${date}, in the future; excluded until effective.`,
                    section: 'cashflows',
                    collection: 'cashFlowEntries',
                    itemId: id,
                });
                continue;
            }
            const amountPaise = exactPaise(entry.amount, 'cashFlowEntries.amount');
            if (amountPaise <= 0) {
                fail(`cashFlowEntries "${id}" amount must be positive`);
            }
            const itemId = `cashflow-${id}`;
            items.push({
                id: itemId,
                label: requireText(entry.description, 'cashFlowEntries.description'),
                periodStart: date,
                periodEnd: date,
                amountPaise: entry.type === 'income' ? amountPaise : -amountPaise,
                recurring: entry.recurring,
                evidenceKind: 'fact',
                sourceRefIds: [SOURCE_CASHFLOW.id],
                note: `Category ${requireText(entry.category, 'cashFlowEntries.category')}.`,
            });
            drafts.push(
                makeProvenance(collector, {
                    section: 'cashflows',
                    itemId,
                    collection: 'cashFlowEntries',
                    sourceRecordId: id,
                    source: 'Cash-flow ledger',
                    effectiveDate: `${date}T00:00:00Z`,
                    currency,
                    quality: 'unverified',
                    roundedToPaise: false,
                }),
            );
        }
        commitSection(collector, input, 'cashflows', 'cashFlowEntries', {
            sources: [SOURCE_CASHFLOW],
            items,
            provenance: drafts,
        });
    }

    /* Goals: owner-declared targets, recorded saved amounts. */
    if (goals === undefined) {
        missingCollection(collector, 'goals', 'goals');
    } else {
        const items: GoalItem[] = [];
        const drafts: ItemProvenance[] = [];
        for (const goal of goals) {
            if (!isRecord(goal)) {
                fail('goals entries must be objects');
            }
            const id = requireText(goal.id, 'goals.id');
            const updatedMs = parseMs(goal.updatedAt, 'goals.updatedAt');
            parseMs(goal.createdAt, 'goals.createdAt');
            if (updatedMs > nowMs) {
                fail(`goals "${id}" was updated in the future`);
            }
            const targetPaise = exactPaise(goal.targetAmount, 'goals.targetAmount');
            const savedPaise = exactPaise(goal.currentAmount, 'goals.currentAmount');
            if (targetPaise <= 0 || savedPaise < 0) {
                fail(`goals "${id}" target must be positive and saved non-negative`);
            }
            const itemId = `goal-${id}`;
            items.push({
                id: itemId,
                label: requireText(goal.name, 'goals.name'),
                targetPaise,
                savedPaise,
                targetDate: requireText(goal.targetDate, 'goals.targetDate'),
                evidenceKind: 'fact',
                sourceRefIds: [SOURCE_GOALS.id],
                note: 'Target is owner-declared; saved amount as recorded.',
            });
            drafts.push(
                makeProvenance(collector, {
                    section: 'goals',
                    itemId,
                    collection: 'goals',
                    sourceRecordId: id,
                    source: 'Saved goals',
                    effectiveDate: goal.updatedAt,
                    currency,
                    quality: 'unverified',
                    roundedToPaise: false,
                }),
            );
        }
        commitSection(collector, input, 'goals', 'goals', {
            sources: [SOURCE_GOALS],
            items,
            provenance: drafts,
        });
    }

    const allocationSelection = selectPolicy(
        allocationPolicies,
        collector,
        'investmentAllocationPolicies',
        'no-allocation-policy',
    );
    const concentrationSelection = selectPolicy(
        concentrationPolicies,
        collector,
        'investmentConcentrationPolicies',
        'no-concentration-policy',
    );

    /* FIRE: latest persisted run; assumptions stay the owner's. */
    let fireRun: PfoFireSimulationRun | null = null;
    const fireRecords = raw['fireSimulationRecords'];
    if (fireRecords === undefined) {
        missingCollection(collector, 'fireSimulationRecords');
        warn(collector, {
            code: 'no-fire-run',
            message: 'No persisted FIRE simulation run; readiness is unavailable, not assumed.',
            collection: 'fireSimulationRecords',
        });
    } else {
        if (!isRecord(fireRecords) || !Array.isArray(fireRecords['runs'])) {
            fail('fireSimulationRecords must be an object with a runs array');
        }
        const runs = fireRecords['runs'] as PfoFireSimulationRun[];
        for (const run of runs) {
            if (!isRecord(run) || !isRecord(run.input) || !isRecord(run.result)) {
                fail('fireSimulationRecords runs must carry input and result objects');
            }
            requireText(run.id, 'fireSimulationRecords.runs.id');
            const recordedMs = parseMs(run.recordedAt, 'fireSimulationRecords.runs.recordedAt');
            if (recordedMs > nowMs) {
                fail(`FIRE run "${run.id}" was recorded in the future`);
            }
            parseMs(run.input.asOfDate, 'fireSimulationRecords.runs.input.asOfDate');
            if (fireRun === null || run.recordedAt > fireRun.recordedAt) {
                fireRun = run;
            }
        }
        if (fireRun === null) {
            warn(collector, {
                code: 'no-fire-run',
                message:
                    'FIRE simulation records are present but empty; readiness is unavailable, not assumed.',
                collection: 'fireSimulationRecords',
            });
        }
    }

    /* Reconciliation: latest history entry + pending-review depth. */
    let latestEntry: PfoLedgerReconciliationHistoryEntry | null = null;
    if (reconciliationHistory === undefined) {
        missingCollection(collector, 'ledgerReconciliationHistory');
    } else {
        for (const entry of reconciliationHistory) {
            if (!isRecord(entry)) {
                fail('ledgerReconciliationHistory entries must be objects');
            }
            requireText(entry.entryId, 'ledgerReconciliationHistory.entryId');
            const generatedMs = parseMs(
                entry.generatedAt,
                'ledgerReconciliationHistory.generatedAt',
            );
            parseMs(entry.asOf, 'ledgerReconciliationHistory.asOf');
            if (generatedMs > nowMs) {
                fail(`ledgerReconciliationHistory "${entry.entryId}" was generated in the future`);
            }
            const entryStatus: unknown = entry.status;
            if (entryStatus !== 'reconciled' && entryStatus !== 'differences-found') {
                fail(`ledgerReconciliationHistory "${entry.entryId}" status is unsupported`);
            }
            for (const field of [
                'transactionCount',
                'mismatchCount',
                'unmatchedCount',
                'ambiguousCount',
                'findingCount',
            ] as const) {
                const value = entry[field];
                if (!Number.isSafeInteger(value) || value < 0) {
                    fail(`ledgerReconciliationHistory "${entry.entryId}" ${field} is invalid`);
                }
            }
            if (latestEntry === null || entry.generatedAt > latestEntry.generatedAt) {
                latestEntry = entry;
            }
        }
    }
    let pendingReviewCount: number | null = null;
    if (pendingReview === undefined) {
        missingCollection(collector, 'ledgerPendingReviewQueue');
    } else {
        pendingReviewCount = 0;
        for (const item of pendingReview) {
            if (!isRecord(item)) {
                fail('ledgerPendingReviewQueue entries must be objects');
            }
            requireText(item.itemId, 'ledgerPendingReviewQueue.itemId');
            if (item.status === 'pending' || item.status === 'approved') {
                pendingReviewCount += 1;
            }
        }
    }
    const reconciliation: ReconciliationSummary = {
        historyPresent: reconciliationHistory !== undefined,
        latestEntryId: latestEntry?.entryId ?? null,
        latestStatus: latestEntry?.status ?? null,
        latestAsOf: latestEntry?.asOf ?? null,
        latestFindingCount: latestEntry?.findingCount ?? null,
        mismatchCount: latestEntry?.mismatchCount ?? null,
        unmatchedCount: latestEntry?.unmatchedCount ?? null,
        ambiguousCount: latestEntry?.ambiguousCount ?? null,
        pendingReviewCount,
        pendingReviewPresent: pendingReview !== undefined,
    };
    if (latestEntry !== null && latestEntry.status === 'differences-found') {
        warn(collector, {
            code: 'open-reconciliation-exceptions',
            message: `Latest reconciliation (${latestEntry.reportKind}, as of ${latestEntry.asOf}) found ${String(latestEntry.findingCount)} exception(s).`,
            collection: 'ledgerReconciliationHistory',
            itemId: latestEntry.entryId,
        });
    }
    if (pendingReviewCount !== null && pendingReviewCount > 0) {
        warn(collector, {
            code: 'pending-review-items',
            message: `${String(pendingReviewCount)} ledger item(s) await review or application.`,
            collection: 'ledgerPendingReviewQueue',
        });
    }

    const unconsumedCollections: string[] = [];
    const unrecognisedCollections: string[] = [];
    for (const key of Object.keys(raw).sort()) {
        if (CONSUMED_KEYS.has(key)) {
            continue;
        }
        if (KNOWN_PAYLOAD_KEYS.has(key)) {
            unconsumedCollections.push(key);
            warn(collector, {
                code: 'unconsumed-collection',
                message: `Payload collection ${key} is present but not consumed by this adapter.`,
                collection: key,
            });
        } else {
            unrecognisedCollections.push(key);
            warn(collector, {
                code: 'unrecognised-collection',
                message: `Payload key ${key} is not a recognised workspace collection; ignored and reported.`,
                collection: key,
            });
        }
    }

    const context = buildFinancialContext(input, {
        now: options.now,
        maxAgeMs: options.maxAgeMs,
        ...(options.requiredSections === undefined
            ? {}
            : { requiredSections: options.requiredSections }),
    });
    for (const section of context.sections) {
        if (section.stale) {
            warn(collector, {
                code: 'stale-section',
                message: `Section ${section.kind} is as of ${section.asOf}, older than the maximum age; flagged stale, not refreshed.`,
                section: section.kind,
            });
        }
    }

    return deepFreeze({
        context,
        currency,
        provenance: collector.provenance,
        warnings: collector.warnings,
        excludedForeignCurrency: collector.excludedForeignCurrency,
        unconsumedCollections,
        unrecognisedCollections,
        allocationPolicy:
            allocationSelection === null
                ? null
                : { ...allocationSelection.ref, targets: allocationSelection.policy.targets },
        concentrationPolicy:
            concentrationSelection === null
                ? null
                : {
                      ...concentrationSelection.ref,
                      rules: concentrationSelection.policy.rules,
                  },
        fireRun,
        reconciliation,
    });
}

function deepFreeze<T>(value: T): T {
    if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
        for (const child of Object.values(value)) {
            deepFreeze(child);
        }
        Object.freeze(value);
    }
    return value;
}

/* ------------------------------------------------------------------ */
/* Deterministic workflows                                             */
/* ------------------------------------------------------------------ */

export type FinancialWorkflowKind =
    | 'portfolio-health'
    | 'allocation-drift'
    | 'concentration'
    | 'fire-readiness'
    | 'goal-progress'
    | 'data-quality'
    | 'reconciliation-exceptions';

export const FINANCIAL_WORKFLOW_KINDS: readonly FinancialWorkflowKind[] = [
    'portfolio-health',
    'allocation-drift',
    'concentration',
    'fire-readiness',
    'goal-progress',
    'data-quality',
    'reconciliation-exceptions',
] as const;

export interface WorkflowFinding {
    readonly code: string;
    readonly severity: 'info' | 'attention' | 'critical';
    readonly message: string;
    readonly evidenceRefIds: readonly string[];
    readonly valuePaise?: number;
    readonly valueBps?: number;
}

export interface FinancialWorkflowResult {
    readonly kind: FinancialWorkflowKind;
    /**
     * `ok`: computed, nothing needs attention. `attention`: computed,
     * with findings to act on. `unavailable`: required data is
     * missing; metrics that could not be computed are null.
     */
    readonly status: 'ok' | 'attention' | 'unavailable';
    readonly summary: string;
    /** Null means unknown — never a substituted zero. */
    readonly metrics: Readonly<Record<string, number | null>>;
    readonly findings: readonly WorkflowFinding[];
    readonly evidenceRefIds: readonly string[];
    /** What is missing, in plain language. Empty when nothing is. */
    readonly missingData: readonly string[];
    readonly warnings: readonly string[];
}

export interface FinancialWorkflowOptions {
    /**
     * Allocation drift beyond this many basis points needs attention.
     * Disclosed in the result metrics; the household's own policy
     * targets are never altered by it.
     */
    readonly driftToleranceBps?: number;
    /**
     * A FIRE run supports readiness only while its valuation date is
     * within this many days of now — the same 45-day horizon the
     * monthly report applies (`FIRE_RUN_MAX_AGE_DAYS`).
     */
    readonly fireMaxAgeDays?: number;
}

export const DEFAULT_DRIFT_TOLERANCE_BPS = 500;
export const DEFAULT_FIRE_MAX_AGE_DAYS = 45;

function sectionOf<K extends FinancialContextSectionKind>(
    integrated: IntegratedFinancialContext,
    kind: K,
): Extract<IntegratedFinancialContext['context']['sections'][number], { kind: K }> | undefined {
    return integrated.context.sections.find(
        (section): section is Extract<typeof section, { kind: K }> => section.kind === kind,
    );
}

function provenanceOf(
    integrated: IntegratedFinancialContext,
    section: FinancialContextSectionKind,
): ItemProvenance[] {
    return integrated.provenance.filter((entry) => entry.section === section);
}

function evidenceIds(entries: readonly ItemProvenance[]): string[] {
    return entries.map((entry) => entry.evidenceId);
}

function bpsOf(part: number, whole: number): number | null {
    if (whole === 0) {
        return null;
    }
    return Math.round((part * 10_000) / whole);
}

function staleWarnings(
    integrated: IntegratedFinancialContext,
    kinds: readonly FinancialContextSectionKind[],
): string[] {
    return integrated.context.staleSections
        .filter((kind) => kinds.includes(kind))
        .map((kind) => `Section ${kind} is stale; figures may no longer be current.`);
}

function portfolioHealthWorkflow(integrated: IntegratedFinancialContext): FinancialWorkflowResult {
    const assets = sectionOf(integrated, 'assets');
    const liabilities = sectionOf(integrated, 'liabilities');
    const investments = sectionOf(integrated, 'investments');
    const missingData: string[] = [];
    const findings: WorkflowFinding[] = [];

    // Components are reported per collection, never summed across
    // collections that may describe the same holding twice.
    const assetProvenance = provenanceOf(integrated, 'assets');
    const recordedAssetIds = new Set(
        assetProvenance.filter((e) => e.collection === 'records').map((e) => e.itemId),
    );
    const manualIds = new Set(
        assetProvenance.filter((e) => e.collection === 'familyManualHoldings').map((e) => e.itemId),
    );
    const recordedAssetsPaise =
        assets === undefined
            ? null
            : assets.items
                  .filter((item) => recordedAssetIds.has(item.id))
                  .reduce((sum, item) => sum + item.valuePaise, 0);
    const manualHoldingsPaise =
        assets === undefined
            ? null
            : assets.items
                  .filter((item) => manualIds.has(item.id))
                  .reduce((sum, item) => sum + item.valuePaise, 0);
    const liabilityProvenance = provenanceOf(integrated, 'liabilities');
    const recordedLiabilityIds = new Set(
        liabilityProvenance.filter((e) => e.collection === 'records').map((e) => e.itemId),
    );
    const recordedLiabilitiesPaise =
        liabilities === undefined
            ? null
            : liabilities.items
                  .filter((item) => recordedLiabilityIds.has(item.id))
                  .reduce((sum, item) => sum + item.outstandingPaise, 0);
    const totalLiabilitiesPaise = liabilities?.totals.totalOutstandingPaise ?? null;

    if (assets === undefined) {
        missingData.push('Assets section is missing.');
    }
    if (liabilities === undefined) {
        missingData.push('Liabilities section is missing.');
    }
    if (investments === undefined) {
        missingData.push('Investments section is missing.');
    }

    const recordedNetWorthPaise =
        recordedAssetsPaise === null || recordedLiabilitiesPaise === null
            ? null
            : recordedAssetsPaise - recordedLiabilitiesPaise;
    const investedPaise = investments?.totals.totalInvestedPaise ?? null;
    const currentValuePaise = investments?.totals.totalCurrentValuePaise ?? null;
    const unrealisedGainPaise =
        investedPaise === null || currentValuePaise === null
            ? null
            : currentValuePaise - investedPaise;

    if (recordedNetWorthPaise !== null && recordedNetWorthPaise < 0) {
        findings.push({
            code: 'negative-recorded-net-worth',
            severity: 'critical',
            message: 'Recorded liabilities exceed recorded assets.',
            evidenceRefIds: evidenceIds([
                ...assetProvenance.filter((e) => e.collection === 'records'),
                ...liabilityProvenance.filter((e) => e.collection === 'records'),
            ]),
            valuePaise: recordedNetWorthPaise,
        });
    }
    if (investments !== undefined && currentValuePaise === null && investments.items.length > 0) {
        findings.push({
            code: 'investments-unvalued',
            severity: 'attention',
            message: `${String(investments.totals.itemCount - investments.totals.currentValueKnownCount)} investment(s) have no valuation; current value and gain are unknown.`,
            evidenceRefIds: evidenceIds(provenanceOf(integrated, 'investments')),
        });
    }
    const estimatedPaise = (assets?.items ?? [])
        .filter((item) => item.evidenceKind === 'estimate')
        .reduce((sum, item) => sum + item.valuePaise, 0);
    if (estimatedPaise > 0) {
        findings.push({
            code: 'estimated-assets',
            severity: 'info',
            message: 'Part of the asset total is manual estimates, not verified values.',
            evidenceRefIds: evidenceIds(assetProvenance.filter((e) => e.quality === 'estimated')),
            valuePaise: estimatedPaise,
        });
    }

    const unavailable =
        assets === undefined && liabilities === undefined && investments === undefined;
    return {
        kind: 'portfolio-health',
        status: unavailable
            ? 'unavailable'
            : findings.some((finding) => finding.severity !== 'info') || missingData.length > 0
              ? 'attention'
              : 'ok',
        summary: unavailable
            ? 'Portfolio health is unavailable: no asset, liability or investment data is present.'
            : 'Portfolio health computed per collection; overlapping collections are not summed, so no single net-worth figure is fabricated.',
        metrics: {
            recordedAssetsPaise,
            manualHoldingsPaise,
            recordedLiabilitiesPaise,
            totalLiabilitiesPaise,
            recordedNetWorthPaise,
            liabilitiesToRecordedAssetsBps:
                recordedAssetsPaise === null || totalLiabilitiesPaise === null
                    ? null
                    : bpsOf(totalLiabilitiesPaise, recordedAssetsPaise),
            investmentsInvestedPaise: investedPaise,
            investmentsCurrentValuePaise: currentValuePaise,
            investmentsUnrealisedGainPaise: unrealisedGainPaise,
            investmentsGainBps:
                unrealisedGainPaise === null || investedPaise === null
                    ? null
                    : bpsOf(unrealisedGainPaise, investedPaise),
            estimatedAssetsPaise: assets === undefined ? null : estimatedPaise,
        },
        findings,
        evidenceRefIds: evidenceIds([
            ...assetProvenance,
            ...liabilityProvenance,
            ...provenanceOf(integrated, 'investments'),
        ]),
        missingData,
        warnings: staleWarnings(integrated, ['assets', 'liabilities', 'investments']),
    };
}

/** Actual weights in bps by policy key, from the allocation section. */
function actualWeightsByKey(
    integrated: IntegratedFinancialContext,
    groupBy: string,
): Map<string, { weightBps: number; evidenceRefIds: string[] }> | null {
    const allocation = sectionOf(integrated, 'allocation');
    if (allocation === undefined) {
        return null;
    }
    const provenance = provenanceOf(integrated, 'allocation');
    const byItemId = new Map(provenance.map((entry) => [entry.itemId, entry]));
    const result = new Map<string, { weightBps: number; evidenceRefIds: string[] }>();
    for (const item of allocation.items) {
        const key =
            groupBy === 'instrumentType'
                ? item.assetClass
                : groupBy === 'instrument'
                  ? (byItemId.get(item.id)?.sourceRecordId ?? item.id)
                  : null;
        if (key === null) {
            return null;
        }
        const entry = result.get(key) ?? { weightBps: 0, evidenceRefIds: [] };
        entry.weightBps += item.weightBps ?? 0;
        entry.evidenceRefIds.push(`ev:allocation:${item.id}`);
        result.set(key, entry);
    }
    return result;
}

function allocationDriftWorkflow(
    integrated: IntegratedFinancialContext,
    options: FinancialWorkflowOptions,
): FinancialWorkflowResult {
    const toleranceBps = options.driftToleranceBps ?? DEFAULT_DRIFT_TOLERANCE_BPS;
    if (!Number.isSafeInteger(toleranceBps) || toleranceBps < 0) {
        fail('options.driftToleranceBps must be a non-negative integer');
    }
    const policy = integrated.allocationPolicy;
    const missingData: string[] = [];
    if (policy === null) {
        missingData.push('No effective portfolio allocation policy is present.');
    }
    const actual = policy === null ? null : actualWeightsByKey(integrated, policy.groupBy);
    if (policy !== null && actual === null) {
        missingData.push(
            sectionOf(integrated, 'allocation') === undefined
                ? 'Allocation section is unavailable (unvalued or absent investments).'
                : `Allocation policy grouping "${policy.groupBy}" needs classification data this adapter does not map.`,
        );
    }
    if (policy === null || actual === null) {
        return {
            kind: 'allocation-drift',
            status: 'unavailable',
            summary:
                'Allocation drift is unavailable; no target or no valued allocation to compare.',
            metrics: { toleranceBps, maxAbsDriftBps: null, bucketsBeyondTolerance: null },
            findings: [],
            evidenceRefIds: evidenceIds(provenanceOf(integrated, 'allocation')),
            missingData,
            warnings: staleWarnings(integrated, ['allocation', 'investments']),
        };
    }
    const findings: WorkflowFinding[] = [];
    let maxAbsDriftBps = 0;
    let beyond = 0;
    const targetKeys = new Set<string>();
    for (const target of policy.targets) {
        targetKeys.add(target.key);
        const targetBps = Math.round(target.weightPercent * 100);
        const actualEntry = actual.get(target.key);
        const actualBps = actualEntry?.weightBps ?? 0;
        const driftBps = actualBps - targetBps;
        maxAbsDriftBps = Math.max(maxAbsDriftBps, Math.abs(driftBps));
        if (Math.abs(driftBps) > toleranceBps) {
            beyond += 1;
            findings.push({
                code: 'allocation-drift',
                severity: 'attention',
                message: `${target.key} is ${String(Math.abs(driftBps))} bps ${driftBps > 0 ? 'over' : 'under'} its ${String(targetBps)} bps target.`,
                evidenceRefIds: actualEntry?.evidenceRefIds ?? [],
                valueBps: driftBps,
            });
        }
    }
    for (const [key, entry] of actual) {
        if (!targetKeys.has(key) && entry.weightBps > toleranceBps) {
            beyond += 1;
            maxAbsDriftBps = Math.max(maxAbsDriftBps, entry.weightBps);
            findings.push({
                code: 'allocation-untargeted',
                severity: 'attention',
                message: `${key} holds ${String(entry.weightBps)} bps with no policy target.`,
                evidenceRefIds: entry.evidenceRefIds,
                valueBps: entry.weightBps,
            });
        }
    }
    return {
        kind: 'allocation-drift',
        status: beyond > 0 ? 'attention' : 'ok',
        summary: `Compared valued allocation with policy "${policy.name}" v${String(policy.version)} (effective ${policy.effectiveFrom}); tolerance ${String(toleranceBps)} bps.`,
        metrics: { toleranceBps, maxAbsDriftBps, bucketsBeyondTolerance: beyond },
        findings,
        evidenceRefIds: evidenceIds(provenanceOf(integrated, 'allocation')),
        missingData,
        warnings: staleWarnings(integrated, ['allocation', 'investments']),
    };
}

function concentrationWorkflow(integrated: IntegratedFinancialContext): FinancialWorkflowResult {
    const allocation = sectionOf(integrated, 'allocation');
    if (allocation === undefined || allocation.items.length === 0) {
        return {
            kind: 'concentration',
            status: 'unavailable',
            summary: 'Concentration is unavailable: no valued allocation is present.',
            metrics: {
                holdingCount: null,
                topHoldingBps: null,
                topThreeBps: null,
                herfindahlBps: null,
                policyBreaches: null,
            },
            findings: [],
            evidenceRefIds: [],
            missingData: ['Valued allocation section is missing.'],
            warnings: staleWarnings(integrated, ['allocation', 'investments']),
        };
    }
    const weights = allocation.items
        .map((item) => ({ item, weightBps: item.weightBps ?? 0 }))
        .sort((a, b) => b.weightBps - a.weightBps || a.item.id.localeCompare(b.item.id));
    const top = weights[0] as (typeof weights)[number];
    const topThreeBps = weights.slice(0, 3).reduce((sum, entry) => sum + entry.weightBps, 0);
    const herfindahlBps = Math.round(
        weights.reduce((sum, entry) => sum + entry.weightBps * entry.weightBps, 0) / 10_000,
    );
    const findings: WorkflowFinding[] = [
        {
            code: 'largest-holding',
            severity: 'info',
            message: `Largest holding is ${top.item.label} at ${String(top.weightBps)} bps of valued investments.`,
            evidenceRefIds: [`ev:allocation:${top.item.id}`],
            valueBps: top.weightBps,
            valuePaise: top.item.valuePaise,
        },
    ];
    const warnings = staleWarnings(integrated, ['allocation', 'investments']);
    const policy = integrated.concentrationPolicy;
    let breaches: number | null = null;
    if (policy === null) {
        warnings.push(
            'No concentration policy is present; weights are reported without judgement — this adapter supplies no threshold of its own.',
        );
    } else {
        const actual = actualWeightsByKey(integrated, policy.groupBy);
        if (actual === null) {
            warnings.push(
                `Concentration policy grouping "${policy.groupBy}" cannot be evaluated from the allocation section.`,
            );
        } else {
            breaches = 0;
            for (const rule of policy.rules) {
                const actualEntry = actual.get(rule.key);
                const actualBps = actualEntry?.weightBps ?? 0;
                const limitBps = Math.round(rule.maxWeightPercent * 100);
                const breached =
                    rule.operator === '>' ? actualBps > limitBps : actualBps >= limitBps;
                if (breached) {
                    breaches += 1;
                    findings.push({
                        code: 'concentration-breach',
                        severity: 'attention',
                        message: `${rule.key} is ${String(actualBps)} bps, breaching the policy limit ${rule.operator} ${String(limitBps)} bps.`,
                        evidenceRefIds: actualEntry?.evidenceRefIds ?? [],
                        valueBps: actualBps,
                    });
                }
            }
        }
    }
    return {
        kind: 'concentration',
        status: breaches !== null && breaches > 0 ? 'attention' : 'ok',
        summary: `Concentration over ${String(weights.length)} valued holding(s)${policy === null ? ' (no policy to judge against)' : ` against policy "${policy.name}" v${String(policy.version)}`}.`,
        metrics: {
            holdingCount: weights.length,
            topHoldingBps: top.weightBps,
            topThreeBps,
            herfindahlBps,
            policyBreaches: breaches,
        },
        findings,
        evidenceRefIds: evidenceIds(provenanceOf(integrated, 'allocation')),
        missingData: [],
        warnings,
    };
}

function fireReadinessWorkflow(
    integrated: IntegratedFinancialContext,
    options: FinancialWorkflowOptions,
): FinancialWorkflowResult {
    const maxAgeDays = options.fireMaxAgeDays ?? DEFAULT_FIRE_MAX_AGE_DAYS;
    if (!Number.isSafeInteger(maxAgeDays) || maxAgeDays <= 0) {
        fail('options.fireMaxAgeDays must be a positive integer');
    }
    const run = integrated.fireRun;
    if (run === null) {
        return {
            kind: 'fire-readiness',
            status: 'unavailable',
            summary:
                'FIRE readiness is unavailable: no persisted simulation run with owner assumptions exists. No return or expense assumption is supplied by this adapter.',
            metrics: {
                runAgeDays: null,
                targetCorpusTodayPaise: null,
                investableAssetsPaise: null,
                corpusCoverageBps: null,
                monthsToFinancialIndependence: null,
                reachedByTargetAge: null,
            },
            findings: [],
            evidenceRefIds: [],
            missingData: ['Persisted FIRE simulation run is missing.'],
            warnings: [],
        };
    }
    const nowMs = Date.parse(integrated.context.generatedAt);
    const asOfMs = Date.parse(run.input.asOfDate);
    const ageDays = Math.floor((nowMs - asOfMs) / 86_400_000);
    const stale = ageDays > maxAgeDays || ageDays < 0;
    const findings: WorkflowFinding[] = [];
    const warnings: string[] = [
        'FIRE figures are a simulation from owner-declared assumptions, not a forecast or a verified balance.',
    ];
    if (stale) {
        findings.push({
            code: 'stale-fire-run',
            severity: 'attention',
            message: `Latest FIRE run is valued as of ${run.input.asOfDate} (${String(ageDays)} days old, horizon ${String(maxAgeDays)}); re-run before relying on it.`,
            evidenceRefIds: [],
        });
    }
    if (!run.result.reachedByTargetAge) {
        findings.push({
            code: 'fire-not-reached-by-target-age',
            severity: 'attention',
            message: `Simulation does not reach financial independence by target age ${String(run.input.targetAgeYears)} under the owner's assumptions.`,
            evidenceRefIds: [],
        });
    }
    for (const warning of run.result.warnings) {
        warnings.push(`FIRE run warning: ${warning}`);
    }
    return {
        kind: 'fire-readiness',
        status: findings.length > 0 ? 'attention' : 'ok',
        summary: `Latest FIRE run recorded ${run.recordedAt}, valued as of ${run.input.asOfDate}; corpus coverage is investable assets against today's target corpus.`,
        metrics: {
            runAgeDays: ageDays,
            targetCorpusTodayPaise: run.result.targetCorpusTodayPaise,
            investableAssetsPaise: run.input.investableAssetsPaise,
            corpusCoverageBps: bpsOf(
                run.input.investableAssetsPaise,
                run.result.targetCorpusTodayPaise,
            ),
            monthsToFinancialIndependence: run.result.monthsToFinancialIndependence,
            reachedByTargetAge: run.result.reachedByTargetAge ? 1 : 0,
        },
        findings,
        evidenceRefIds: evidenceIds(provenanceOf(integrated, 'goals')),
        missingData: [],
        warnings,
    };
}

function goalProgressWorkflow(integrated: IntegratedFinancialContext): FinancialWorkflowResult {
    const goals = sectionOf(integrated, 'goals');
    if (goals === undefined) {
        return {
            kind: 'goal-progress',
            status: 'unavailable',
            summary: 'Goal progress is unavailable: no goals section is present.',
            metrics: {
                goalCount: null,
                totalTargetPaise: null,
                totalSavedPaise: null,
                remainingPaise: null,
                overallProgressBps: null,
                goalsFunded: null,
                goalsPastTargetDate: null,
            },
            findings: [],
            evidenceRefIds: [],
            missingData: ['Goals section is missing.'],
            warnings: [],
        };
    }
    const nowDate = integrated.context.generatedAt.slice(0, 10);
    const findings: WorkflowFinding[] = [];
    let funded = 0;
    let pastDate = 0;
    for (const goal of goals.items) {
        const progressBps = bpsOf(goal.savedPaise, goal.targetPaise);
        if (goal.savedPaise >= goal.targetPaise) {
            funded += 1;
            findings.push({
                code: 'goal-funded',
                severity: 'info',
                message: `Goal "${goal.label}" is fully funded.`,
                evidenceRefIds: [`ev:goals:${goal.id}`],
                ...(progressBps === null ? {} : { valueBps: progressBps }),
                valuePaise: goal.savedPaise,
            });
        } else if (goal.targetDate !== undefined && goal.targetDate < nowDate) {
            pastDate += 1;
            findings.push({
                code: 'goal-past-target-date',
                severity: 'attention',
                message: `Goal "${goal.label}" passed its target date ${goal.targetDate} at ${String(progressBps ?? 0)} bps funded.`,
                evidenceRefIds: [`ev:goals:${goal.id}`],
                ...(progressBps === null ? {} : { valueBps: progressBps }),
                valuePaise: goal.targetPaise - goal.savedPaise,
            });
        }
    }
    return {
        kind: 'goal-progress',
        status: pastDate > 0 ? 'attention' : 'ok',
        summary:
            goals.items.length === 0
                ? 'No goals are recorded (present-but-empty collection).'
                : `Progress over ${String(goals.items.length)} goal(s); remaining sums per-goal shortfalls without offsetting overfunding.`,
        metrics: {
            goalCount: goals.items.length,
            totalTargetPaise: goals.totals.totalTargetPaise,
            totalSavedPaise: goals.totals.totalSavedPaise,
            remainingPaise: goals.totals.remainingPaise,
            overallProgressBps: bpsOf(goals.totals.totalSavedPaise, goals.totals.totalTargetPaise),
            goalsFunded: funded,
            goalsPastTargetDate: pastDate,
        },
        findings,
        evidenceRefIds: evidenceIds(provenanceOf(integrated, 'goals')),
        missingData: [],
        warnings: staleWarnings(integrated, ['goals']),
    };
}

function dataQualityWorkflow(integrated: IntegratedFinancialContext): FinancialWorkflowResult {
    const context = integrated.context;
    const provenance = integrated.provenance;
    const count = (predicate: (entry: ItemProvenance) => boolean): number =>
        provenance.filter(predicate).length;
    const findings: WorkflowFinding[] = [];
    for (const missing of context.missingData) {
        findings.push({
            code: 'missing-section',
            severity: 'attention',
            message: `Section ${missing.section} is missing (${missing.reason}); it is reported, never zero-filled.`,
            evidenceRefIds: [],
        });
    }
    for (const kind of context.staleSections) {
        findings.push({
            code: 'stale-section',
            severity: 'attention',
            message: `Section ${kind} is stale against the maximum age.`,
            evidenceRefIds: evidenceIds(provenanceOf(integrated, kind)),
        });
    }
    const undated = provenance.filter((entry) => entry.effectiveDate === null);
    if (undated.length > 0) {
        findings.push({
            code: 'undated-items',
            severity: 'attention',
            message: `${String(undated.length)} item(s) carry no effective date; freshness is unknown.`,
            evidenceRefIds: evidenceIds(undated),
        });
    }
    const estimated = provenance.filter((entry) => entry.quality === 'estimated');
    if (estimated.length > 0) {
        findings.push({
            code: 'estimated-items',
            severity: 'info',
            message: `${String(estimated.length)} item(s) are manual estimates.`,
            evidenceRefIds: evidenceIds(estimated),
        });
    }
    if (integrated.excludedForeignCurrency.length > 0) {
        findings.push({
            code: 'foreign-currency-excluded',
            severity: 'attention',
            message: `${String(integrated.excludedForeignCurrency.length)} record(s) in other currencies were excluded without conversion.`,
            evidenceRefIds: [],
        });
    }
    if (integrated.unrecognisedCollections.length > 0) {
        findings.push({
            code: 'unrecognised-collections',
            severity: 'attention',
            message: `Unrecognised payload key(s): ${integrated.unrecognisedCollections.join(', ')}.`,
            evidenceRefIds: [],
        });
    }
    return {
        kind: 'data-quality',
        status: findings.some((finding) => finding.severity === 'attention') ? 'attention' : 'ok',
        summary: `Confidence ${String(context.confidence.scoreBps)} bps (completeness ${String(context.confidence.completenessBps)}, freshness ${String(context.confidence.freshnessBps)}); confidence reflects completeness/freshness only, not correctness.`,
        metrics: {
            confidenceBps: context.confidence.scoreBps,
            completenessBps: context.confidence.completenessBps,
            freshnessBps: context.confidence.freshnessBps,
            presentSections: context.sections.length,
            missingSections: context.missingData.length,
            staleSections: context.staleSections.length,
            emptySections: context.emptySections.length,
            itemCount: provenance.length,
            verifiedItems: count((entry) => entry.quality === 'verified'),
            estimatedItems: estimated.length,
            unverifiedItems: count((entry) => entry.quality === 'unverified'),
            undatedItems: undated.length,
            staleItems: count((entry) => entry.stale === true),
            foreignCurrencyExcluded: integrated.excludedForeignCurrency.length,
            unconsumedCollections: integrated.unconsumedCollections.length,
            warningCount: integrated.warnings.length,
        },
        findings,
        evidenceRefIds: evidenceIds(provenance),
        missingData: context.missingData.map((missing) => `Section ${missing.section}`),
        warnings: [],
    };
}

function reconciliationWorkflow(integrated: IntegratedFinancialContext): FinancialWorkflowResult {
    const summary = integrated.reconciliation;
    const missingData: string[] = [];
    if (!summary.historyPresent) {
        missingData.push('Reconciliation history collection is missing.');
    } else if (summary.latestEntryId === null) {
        missingData.push('Reconciliation history is present but empty; no run has been recorded.');
    }
    if (!summary.pendingReviewPresent) {
        missingData.push('Pending-review queue collection is missing.');
    }
    const findings: WorkflowFinding[] = [];
    if (summary.latestStatus === 'differences-found') {
        findings.push({
            code: 'reconciliation-differences',
            severity: 'attention',
            message: `Latest reconciliation as of ${summary.latestAsOf ?? 'unknown'} found ${String(summary.latestFindingCount ?? 0)} exception(s): ${String(summary.mismatchCount ?? 0)} mismatch, ${String(summary.unmatchedCount ?? 0)} unmatched, ${String(summary.ambiguousCount ?? 0)} ambiguous.`,
            evidenceRefIds: [],
        });
    }
    if (summary.pendingReviewCount !== null && summary.pendingReviewCount > 0) {
        findings.push({
            code: 'pending-review',
            severity: 'attention',
            message: `${String(summary.pendingReviewCount)} ledger item(s) await review or application; ledger figures may change when they land.`,
            evidenceRefIds: [],
        });
    }
    const unavailable = summary.latestEntryId === null && summary.pendingReviewCount === null;
    return {
        kind: 'reconciliation-exceptions',
        status: unavailable ? 'unavailable' : findings.length > 0 ? 'attention' : 'ok',
        summary: unavailable
            ? 'Reconciliation state is unavailable: neither history nor pending-review data is present.'
            : summary.latestStatus === 'reconciled'
              ? `Latest reconciliation as of ${summary.latestAsOf ?? 'unknown'} reconciled cleanly.`
              : 'Reconciliation exceptions need attention; see findings.',
        metrics: {
            latestFindingCount: summary.latestFindingCount,
            mismatchCount: summary.mismatchCount,
            unmatchedCount: summary.unmatchedCount,
            ambiguousCount: summary.ambiguousCount,
            pendingReviewCount: summary.pendingReviewCount,
        },
        findings,
        evidenceRefIds: evidenceIds(provenanceOf(integrated, 'transactions')),
        missingData,
        warnings: [],
    };
}

/** Run one deterministic workflow over an integrated context. No AI call is made. */
export function runFinancialWorkflow(
    integrated: IntegratedFinancialContext,
    kind: FinancialWorkflowKind,
    options: FinancialWorkflowOptions = {},
): FinancialWorkflowResult {
    let result: FinancialWorkflowResult;
    switch (kind) {
        case 'portfolio-health':
            result = portfolioHealthWorkflow(integrated);
            break;
        case 'allocation-drift':
            result = allocationDriftWorkflow(integrated, options);
            break;
        case 'concentration':
            result = concentrationWorkflow(integrated);
            break;
        case 'fire-readiness':
            result = fireReadinessWorkflow(integrated, options);
            break;
        case 'goal-progress':
            result = goalProgressWorkflow(integrated);
            break;
        case 'data-quality':
            result = dataQualityWorkflow(integrated);
            break;
        case 'reconciliation-exceptions':
            result = reconciliationWorkflow(integrated);
            break;
        default:
            fail(`unknown financial workflow "${String(kind)}"`);
    }
    return deepFreeze(result);
}

/** Run every deterministic workflow, in canonical order. No AI call is made. */
export function runDeterministicFinancialWorkflows(
    integrated: IntegratedFinancialContext,
    options: FinancialWorkflowOptions = {},
): readonly FinancialWorkflowResult[] {
    return deepFreeze(
        FINANCIAL_WORKFLOW_KINDS.map((kind) => runFinancialWorkflow(integrated, kind, options)),
    );
}
