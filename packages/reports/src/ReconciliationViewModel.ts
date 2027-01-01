import type { InvestmentCorporateAction, InvestmentValuationObservation } from '@pfo/analytics';
import {
    InvestmentTransactionType,
    type Currency,
    type InvestmentAccount,
    type InvestmentInstrument,
    type InvestmentTransaction,
} from '@pfo/models';

import { createInvestmentLedgerDuplicateReport } from './InvestmentLedgerDuplicateReport.js';
import {
    createInvestmentLedgerReconciliationReport,
    type ExpectedLedgerCash,
    type ExpectedLedgerHolding,
    type LedgerReconciliationFinding,
} from './InvestmentLedgerReconciliationReport.js';
import {
    compareStatementToLedger,
    type StatementLedgerComparisonRow,
} from './StatementLedgerComparison.js';

/**
 * WP30-09 reconciliation + duplicate-detection view-model, v1.
 *
 * One deterministic, serializable model a dashboard or API can render
 * without re-deriving reconciliation semantics. It is a presentation
 * layer over the canonical engines, never a second engine:
 *
 * - Declared-vs-calculated holdings (quantity and FIFO cost basis, per
 *   account + instrument) and cash (per account + currency, integer
 *   paise) come from `createInvestmentLedgerReconciliationReport`,
 *   which replays the ledger through `analyzeInvestmentLedger`.
 * - Statement-vs-ledger transaction matching comes from
 *   `compareStatementToLedger`, whose queues consume each ledger unit
 *   at most once (the same one-to-one consumption the dividend
 *   double-count pairing in the ledger analysis uses: an equal item
 *   can satisfy exactly one counterpart, so two legitimate equal
 *   payments with two counterparts both match and neither is flagged
 *   as an excess copy, while a third equal copy is exactly one excess
 *   duplicate candidate). An excess candidate is derived only from an
 *   exact `matched` pair whose two net units (basis plus folded
 *   corrections) share the canonical net-unit fingerprint, and only
 *   for an unmatched net unit with that same fingerprint: an
 *   amount-mismatch or suspected-match consumes a counterpart but
 *   proves no equal copy, so it never seeds an excess candidate.
 *   A suspected within-ledger group whose every transaction was
 *   consumed by exact matches is statement-corroborated: it stays
 *   visible for review but no longer drives `differences-found`,
 *   because the statement supplied exactly the evidence the
 *   suspicion lacked. An excess candidate and the within-ledger
 *   group naming the same copy cross-reference each other in
 *   `relatedCandidateIds`, so one excess is never double-counted.
 * - Within-ledger duplicate groups come from
 *   `createInvestmentLedgerDuplicateReport` /
 *   `detectDuplicateInvestmentTransactions` with their canonical
 *   classifications. Hard identity repeats (duplicate id or
 *   account-scoped external reference) are `confirmed`; identical or
 *   near-identical business fields are only `suspected`, because a
 *   household can legitimately record the same event twice. Every
 *   candidate's disposition is `review-required`: this model never
 *   removes, merges or adjusts a record, and every input item stays
 *   visible in a row, a pair or a candidate.
 *
 * Missing is never zero. A declared side that was not supplied is
 * `null` (holdings, cash and statement transactions are each
 * independently nullable), which is different from an explicitly
 * empty declared side (`[]`, a statement that declares nothing).
 * Rows whose declared value is absent carry `declared*: null` and a
 * `null` difference — never a fabricated zero — and a declared-only
 * row carries `calculated*: null`. Counts for a section that was not
 * compared are `null`, not zero. The overall status is `incomplete`
 * (not `reconciled`, not merely `differences-found`) when a declared
 * side is missing or a comparison is unavailable, so a missing
 * statement can never render as a clean reconciliation.
 *
 * Provenance and confidence are plain serializable fields, shaped to
 * sit alongside the WP30-08 unified provenance/confidence schema
 * concepts (source kind, source name/reference, as-of and recorded-at
 * instants, and a confidence label per row) without importing that
 * work package's unmerged files. When WP30-08 lands, these labels map
 * onto its schema; until then they are deliberately local types.
 *
 * Fail-closed: invalid input (missing explicit nulls, a statement
 * without its window, declared data without provenance, unknown
 * provenance kinds, invalid dates) throws `RangeError` instead of
 * producing a partial model, and the canonical engines' own refusals
 * (duplicate ids, statement rows outside the window, non-whole-paise
 * amounts as findings, oversells as findings) are preserved, never
 * swallowed. `validateReconciliationViewModel` re-checks a stored or
 * transported model — including the missing-is-not-zero invariants
 * and every summary count — before a consumer renders it.
 *
 * UI/API follow-up (deliberately not in v1, owned by the shell/serve
 * work): expose this model from the dashboard API as a read-only
 * endpoint keyed by account and as-of, render holdings/cash rows with
 * declared-vs-calculated columns and null-as-"not declared" cells,
 * list duplicate candidates with their consumed counterpart for
 * one-click owner review (which must record a reviewed decision, as
 * the import gate's `reviewedBy` override does, never delete), and
 * persist each run through the existing reconciliation history /
 * findings log so differences stay visible until resolved.
 */

export type ReconciliationProvenanceSourceKind =
    'statement' | 'ledger' | 'manual' | 'import' | 'provider-sync' | 'calculated' | 'unknown';

export interface ReconciliationProvenanceInput {
    readonly sourceKind: ReconciliationProvenanceSourceKind;
    readonly sourceName: string;
    readonly sourceReference?: string;
    readonly asOf?: Date;
    readonly recordedAt?: Date;
}

/** Plain serializable provenance label; instants are ISO-8601 UTC or null. */
export interface ReconciliationProvenanceLabel {
    readonly sourceKind: ReconciliationProvenanceSourceKind;
    readonly sourceName: string;
    readonly sourceReference: string | null;
    readonly asOf: string | null;
    readonly recordedAt: string | null;
}

export type ReconciliationConfidence =
    | 'corroborated'
    | 'conflicting'
    | 'declared-only'
    | 'calculated-only'
    | 'suspected'
    | 'confirmed'
    | 'unknown';

export interface ReconciliationViewModelInput {
    readonly asOf: Date;
    readonly generatedAt: Date;
    readonly sourceName: string;
    /** Calculated side: the immutable ledger and its reference data. */
    readonly transactions: readonly InvestmentTransaction[];
    readonly accounts: readonly InvestmentAccount[];
    readonly instruments: readonly InvestmentInstrument[];
    readonly valuations: readonly InvestmentValuationObservation[];
    readonly corporateActions?: readonly InvestmentCorporateAction[];
    /**
     * Declared holdings from a statement/projection, or explicit
     * `null` when no statement holdings were supplied. `[]` means a
     * statement was supplied and declares no holdings. Omitting the
     * field is invalid: missing must be stated, not implied.
     */
    readonly declaredHoldings: readonly ExpectedLedgerHolding[] | null;
    /** Declared cash, with the same null-vs-empty contract as holdings. */
    readonly declaredCash: readonly ExpectedLedgerCash[] | null;
    /**
     * Provenance of the declared side. Required whenever any declared
     * data is supplied; declared figures without provenance are
     * refused rather than labelled after the fact.
     */
    readonly declaredProvenance?: ReconciliationProvenanceInput | null;
    /** Provenance of the calculated side; defaults to this run. */
    readonly calculatedProvenance?: ReconciliationProvenanceInput;
    /**
     * Statement transactions for one-to-one duplicate detection:
     * omit for "section not requested", explicit `null` for "a
     * statement was expected but is missing", or supply the rows
     * together with `statementWindow`.
     */
    readonly statementTransactions?: readonly InvestmentTransaction[] | null;
    readonly statementWindow?: { readonly start: Date; readonly end: Date } | null;
}

export type ReconciliationViewStatus = 'reconciled' | 'differences-found' | 'incomplete';

export type ReconciliationSectionStatus = 'compared' | 'declared-missing' | 'unavailable';

export type ReconciliationHoldingRowStatus =
    'matched' | 'difference' | 'declared-only' | 'calculated-only' | 'declared-missing';

export interface ReconciliationHoldingRow {
    readonly accountId: string;
    readonly instrumentId: string;
    readonly currency: Currency;
    readonly status: ReconciliationHoldingRowStatus;
    /** Declared quantity, or null when nothing was declared for this key. */
    readonly declaredQuantity: number | null;
    /** Ledger-calculated quantity, or null when the ledger has no position. */
    readonly calculatedQuantity: number | null;
    /** `calculatedQuantity - declaredQuantity`; null unless both exist. */
    readonly quantityDifference: number | null;
    readonly declaredCostBasisPaise: number | null;
    readonly calculatedCostBasisPaise: number | null;
    readonly costBasisDifferencePaise: number | null;
    readonly confidence: ReconciliationConfidence;
    readonly declaredProvenance: ReconciliationProvenanceLabel | null;
    readonly calculatedProvenance: ReconciliationProvenanceLabel;
}

export type ReconciliationCashRowStatus =
    'matched' | 'difference' | 'calculated-only' | 'declared-missing';

export interface ReconciliationCashRow {
    readonly accountId: string;
    readonly currency: Currency;
    readonly status: ReconciliationCashRowStatus;
    /** Declared opening balance; null when no cash was declared. */
    readonly openingBalancePaise: number | null;
    /** Signed ledger cash movement, always visible even without a statement. */
    readonly ledgerMovementPaise: number;
    /** Opening + movement; null when the opening balance is unknown. */
    readonly calculatedBalancePaise: number | null;
    readonly declaredBalancePaise: number | null;
    /** `calculatedBalancePaise - declaredBalancePaise`; null unless both exist. */
    readonly differencePaise: number | null;
    readonly confidence: ReconciliationConfidence;
    readonly declaredProvenance: ReconciliationProvenanceLabel | null;
    readonly calculatedProvenance: ReconciliationProvenanceLabel;
}

/**
 * One canonical finding, null-normalized. `expected*` is the declared
 * side and `actual*` the calculated side, except oversell findings
 * where they are the available and attempted quantities, exactly as
 * the canonical report states them. Findings are never discarded:
 * a missing declared side relabels its findings, it does not drop
 * them.
 */
export interface ReconciliationViewFinding {
    readonly kind: string;
    readonly category: LedgerReconciliationFinding['category'];
    readonly reason: string;
    readonly accountId: string | null;
    readonly instrumentId: string | null;
    readonly currency: Currency | null;
    readonly transactionIds: readonly string[];
    readonly expectedQuantity: number | null;
    readonly actualQuantity: number | null;
    readonly expectedPaise: number | null;
    readonly actualPaise: number | null;
}

export interface ReconciliationMatchedPair {
    readonly kind: 'matched' | 'suspected-match' | 'amount-mismatch';
    readonly statementTransactionId: string;
    readonly ledgerTransactionId: string;
    readonly accountId: string;
    readonly instrumentId: string;
    readonly currency: Currency;
    readonly statementPaise: number;
    readonly ledgerPaise: number;
    /** Corrections folded into the statement basis unit, in canonical order. */
    readonly statementCorrectionTransactionIds: readonly string[];
    /** Corrections folded into the ledger basis unit, in canonical order. */
    readonly ledgerCorrectionTransactionIds: readonly string[];
    /** `statementPaise - ledgerPaise`. */
    readonly differencePaise: number;
    readonly confidence: ReconciliationConfidence;
    readonly reason: string;
}

export type DuplicateCandidateOrigin = 'ledger-excess' | 'statement-excess' | 'within-ledger';

export interface DuplicateCandidate {
    /** Deterministic id derived from the origin and transaction ids. */
    readonly candidateId: string;
    readonly origin: DuplicateCandidateOrigin;
    /** Canonical classification, or `excess-equal-copy` for cross-side excess. */
    readonly classification: string;
    readonly confidence: 'confirmed' | 'suspected';
    /** Always `review-required`: candidates are never auto-removed. */
    readonly disposition: 'review-required';
    /** Every transaction in the candidate; all of them are preserved. */
    readonly transactionIds: readonly string[];
    /**
     * For an excess copy, the already-consumed counterpart it equals:
     * proof that one-to-one consumption left this copy over. Null for
     * within-ledger groups, where no side consumed anything.
     */
    readonly consumedCounterpartTransactionId: string | null;
    /** Minimum excess events in this candidate (group size - 1, or 1). */
    readonly excessCount: number;
    readonly accountId: string | null;
    readonly instrumentId: string | null;
    readonly currency: Currency | null;
    /**
     * Net amount in integer minor units of `currency` (paise for INR),
     * or null when the amount is not a whole number of minor units —
     * never silently rounded into a stated figure.
     */
    readonly amountMinorUnits: number | null;
    /**
     * True only for a suspected within-ledger group whose every
     * transaction was consumed by an exact statement match. Such a
     * candidate stays visible but does not drive the overall status.
     */
    readonly statementCorroborated: boolean;
    /** Candidates describing the same excess copy; never double-count. */
    readonly relatedCandidateIds: readonly string[];
    readonly reason: string;
    readonly declaredProvenance: ReconciliationProvenanceLabel | null;
    readonly calculatedProvenance: ReconciliationProvenanceLabel;
}

export type StatementSectionStatus = 'compared' | 'statement-missing' | 'not-supplied';

export interface ReconciliationViewSummary {
    readonly holdingRowCount: number;
    readonly matchedHoldingCount: number;
    readonly differingHoldingCount: number;
    readonly cashRowCount: number;
    readonly matchedCashCount: number;
    readonly differingCashCount: number;
    readonly findingCount: number;
    /** Null when the statement section was not compared. */
    readonly statementMatchedPairCount: number | null;
    readonly statementDifferenceCount: number | null;
    readonly excessDuplicateCandidateCount: number | null;
    readonly withinLedgerDuplicateGroupCount: number;
    readonly confirmedDuplicateGroupCount: number;
    readonly suspectedDuplicateGroupCount: number;
}

export interface ReconciliationViewModel {
    readonly schemaVersion: 1;
    readonly status: ReconciliationViewStatus;
    readonly sourceName: string;
    readonly asOf: string;
    readonly generatedAt: string;
    readonly declaredProvenance: ReconciliationProvenanceLabel | null;
    readonly calculatedProvenance: ReconciliationProvenanceLabel;
    readonly holdingsSectionStatus: ReconciliationSectionStatus;
    readonly cashSectionStatus: ReconciliationSectionStatus;
    readonly statementSectionStatus: StatementSectionStatus;
    readonly positionsAvailable: boolean;
    readonly positionsUnavailableReason: string | null;
    readonly disclosures: readonly string[];
    readonly holdings: readonly ReconciliationHoldingRow[];
    readonly cash: readonly ReconciliationCashRow[];
    readonly findings: readonly ReconciliationViewFinding[];
    /** One-to-one consumed statement/ledger pairs; empty unless compared. */
    readonly matchedPairs: readonly ReconciliationMatchedPair[];
    /** Canonical statement rows verbatim; empty unless compared. */
    readonly statementRows: readonly StatementLedgerComparisonRow[];
    readonly duplicateCandidates: readonly DuplicateCandidate[];
    readonly summary: ReconciliationViewSummary;
}

const PROVENANCE_SOURCE_KINDS: readonly ReconciliationProvenanceSourceKind[] = [
    'statement',
    'ledger',
    'manual',
    'import',
    'provider-sync',
    'calculated',
    'unknown',
];

const QUANTITY_TOLERANCE = 1e-10;

export function createReconciliationViewModel(
    input: ReconciliationViewModelInput,
): ReconciliationViewModel {
    const asOf = requireValidDate(input.asOf, 'Reconciliation view asOf');
    const generatedAt = requireValidDate(input.generatedAt, 'Reconciliation view generatedAt');
    const sourceName = requireNonEmptyString(input.sourceName, 'Reconciliation view sourceName');
    // Runtime shape checks read through `unknown`: typed callers are
    // already constrained, untyped callers must still fail closed.
    const rawInput = input as unknown as Record<string, unknown>;
    for (const label of ['transactions', 'accounts', 'instruments', 'valuations'] as const) {
        const value = rawInput[label];
        if (!Array.isArray(value)) {
            throw new RangeError(`Reconciliation view ${label} must be an array.`);
        }
    }
    if (rawInput['declaredHoldings'] === undefined || rawInput['declaredCash'] === undefined) {
        throw new RangeError(
            'Reconciliation view declaredHoldings and declaredCash must be supplied explicitly: an array for a supplied statement (possibly empty), or null when the statement side is missing. Missing is never implied.',
        );
    }
    if (
        (rawInput['declaredHoldings'] !== null && !Array.isArray(rawInput['declaredHoldings'])) ||
        (rawInput['declaredCash'] !== null && !Array.isArray(rawInput['declaredCash']))
    ) {
        throw new RangeError(
            'Reconciliation view declaredHoldings and declaredCash must each be an array or null.',
        );
    }
    const statementSupplied = Array.isArray(input.statementTransactions);
    if (
        input.statementTransactions !== undefined &&
        input.statementTransactions !== null &&
        !statementSupplied
    ) {
        throw new RangeError(
            'Reconciliation view statementTransactions must be an array, null (statement missing), or omitted (section not requested).',
        );
    }
    if (statementSupplied) {
        if (input.statementWindow === undefined || input.statementWindow === null) {
            throw new RangeError(
                'Reconciliation view statementTransactions require an explicit statementWindow; a statement is never compared over an implied period.',
            );
        }
        const start = requireValidDate(input.statementWindow.start, 'Statement window start');
        const end = requireValidDate(input.statementWindow.end, 'Statement window end');
        if (start.getTime() > end.getTime()) {
            throw new RangeError('Statement window start must not be after its end.');
        }
    } else if (input.statementWindow !== undefined && input.statementWindow !== null) {
        throw new RangeError(
            'Reconciliation view statementWindow was supplied without statementTransactions; supply both or neither.',
        );
    }

    const hasDeclaredData =
        input.declaredHoldings !== null || input.declaredCash !== null || statementSupplied;
    if (
        hasDeclaredData &&
        (input.declaredProvenance === undefined || input.declaredProvenance === null)
    ) {
        throw new RangeError(
            'Reconciliation view declared data requires declaredProvenance; declared figures are never presented without their source.',
        );
    }
    const declaredProvenance =
        input.declaredProvenance === undefined || input.declaredProvenance === null
            ? null
            : toProvenanceLabel(input.declaredProvenance, 'declaredProvenance');
    const calculatedProvenance = toProvenanceLabel(
        input.calculatedProvenance ?? {
            sourceKind: 'calculated',
            sourceName,
            asOf,
            recordedAt: generatedAt,
        },
        'calculatedProvenance',
    );

    const report = createInvestmentLedgerReconciliationReport({
        transactions: input.transactions,
        accounts: input.accounts,
        instruments: input.instruments,
        valuations: input.valuations,
        ...(input.corporateActions === undefined
            ? {}
            : { corporateActions: input.corporateActions }),
        asOf,
        generatedAt,
        sourceName,
        expectedHoldings: input.declaredHoldings ?? [],
        expectedCash: input.declaredCash ?? [],
    });

    const holdingsDeclaredMissing = input.declaredHoldings === null;
    const cashDeclaredMissing = input.declaredCash === null;
    const disclosures = report.disclosures ?? [];
    const cashUnavailable = disclosures.some((disclosure) =>
        disclosure.startsWith('Cash comparison is unavailable'),
    );

    const holdings: ReconciliationHoldingRow[] = report.holdings.map((row) => {
        const base = {
            accountId: row.accountId,
            instrumentId: row.instrumentId,
            currency: row.currency,
            declaredProvenance,
            calculatedProvenance,
        };
        if (row.status === 'matched' || row.status === 'mismatch') {
            return {
                ...base,
                status: row.status === 'matched' ? 'matched' : 'difference',
                declaredQuantity: row.expectedQuantity,
                calculatedQuantity: row.ledgerQuantity,
                quantityDifference: normalizeDifference(row.ledgerQuantity - row.expectedQuantity),
                declaredCostBasisPaise: row.expectedCostBasisPaise,
                calculatedCostBasisPaise: row.ledgerCostBasisPaise,
                costBasisDifferencePaise:
                    row.expectedCostBasisPaise === null
                        ? null
                        : row.ledgerCostBasisPaise - row.expectedCostBasisPaise,
                confidence: row.status === 'matched' ? 'corroborated' : 'conflicting',
            } satisfies ReconciliationHoldingRow;
        }
        if (row.status === 'missing-expected') {
            return {
                ...base,
                status: holdingsDeclaredMissing ? 'declared-missing' : 'calculated-only',
                declaredQuantity: null,
                calculatedQuantity: row.ledgerQuantity,
                quantityDifference: null,
                declaredCostBasisPaise: null,
                calculatedCostBasisPaise: row.ledgerCostBasisPaise,
                costBasisDifferencePaise: null,
                confidence: holdingsDeclaredMissing ? 'unknown' : 'calculated-only',
            } satisfies ReconciliationHoldingRow;
        }
        // unexpected-expected: declared, with no ledger position. The
        // calculated side is absent, not a proven zero.
        return {
            ...base,
            status: 'declared-only',
            declaredQuantity: row.expectedQuantity,
            calculatedQuantity: null,
            quantityDifference: null,
            declaredCostBasisPaise: row.expectedCostBasisPaise,
            calculatedCostBasisPaise: null,
            costBasisDifferencePaise: null,
            confidence: 'declared-only',
        } satisfies ReconciliationHoldingRow;
    });

    const cash: ReconciliationCashRow[] = report.cash.map((row) => {
        const base = {
            accountId: row.accountId,
            currency: row.currency,
            ledgerMovementPaise: row.ledgerCashPaise,
            declaredProvenance,
            calculatedProvenance,
        };
        if (row.status === 'missing-expected') {
            return {
                ...base,
                status: cashDeclaredMissing ? 'declared-missing' : 'calculated-only',
                openingBalancePaise: null,
                calculatedBalancePaise: null,
                declaredBalancePaise: null,
                differencePaise: null,
                confidence: cashDeclaredMissing ? 'unknown' : 'calculated-only',
            } satisfies ReconciliationCashRow;
        }
        return {
            ...base,
            status: row.status === 'matched' ? 'matched' : 'difference',
            openingBalancePaise: row.openingBalancePaise,
            calculatedBalancePaise: row.projectedBalancePaise,
            declaredBalancePaise: row.expectedBalancePaise,
            differencePaise: row.projectedBalancePaise - row.expectedBalancePaise,
            confidence: row.status === 'matched' ? 'corroborated' : 'conflicting',
        } satisfies ReconciliationCashRow;
    });

    const findings: ReconciliationViewFinding[] = report.findings.map((finding) => {
        let kind: string = finding.kind;
        let reason = finding.reason;
        if (holdingsDeclaredMissing && finding.kind === 'missing-expected-holding') {
            kind = 'declared-holding-missing';
            reason = `No statement holdings were supplied, so the ledger position for account "${finding.accountId ?? ''}" and instrument "${finding.instrumentId ?? ''}" (quantity ${String(finding.actualQuantity ?? '')}) is undeclared, not declared as zero.`;
        } else if (cashDeclaredMissing && finding.kind === 'missing-expected-cash') {
            kind = 'declared-cash-missing';
            reason = `No statement cash was supplied, so the ledger cash movement for account "${finding.accountId ?? ''}" in "${finding.currency ?? ''}" cannot be checked against a declared balance; the declared balance is missing, not zero.`;
        }
        return {
            kind,
            category: finding.category,
            reason,
            accountId: finding.accountId ?? null,
            instrumentId: finding.instrumentId ?? null,
            currency: finding.currency ?? null,
            transactionIds: [...finding.transactionIds],
            expectedQuantity: finding.expectedQuantity ?? null,
            actualQuantity: finding.actualQuantity ?? null,
            expectedPaise: finding.expectedPaise ?? null,
            actualPaise: finding.actualPaise ?? null,
        };
    });

    // Within-ledger duplicate groups (canonical classifications).
    const duplicateReport = createInvestmentLedgerDuplicateReport({
        transactions: input.transactions,
        detectedAt: generatedAt,
        sourceName,
    });
    const transactionById = new Map(
        input.transactions.map((transaction) => [transaction.id.toString(), transaction] as const),
    );
    const duplicateCandidates: DuplicateCandidate[] = duplicateReport.groups.map((group) => {
        const confirmed =
            group.classification === 'duplicate-id' ||
            group.classification === 'duplicate-external-reference';
        const first = transactionById.get(group.transactionIds[0] ?? '');
        return {
            candidateId: `within-ledger:${group.classification}:${group.transactionIds.join('+')}`,
            origin: 'within-ledger',
            classification: group.classification,
            confidence: confirmed ? 'confirmed' : 'suspected',
            disposition: 'review-required',
            transactionIds: [...group.transactionIds],
            consumedCounterpartTransactionId: null,
            excessCount: group.transactionCount - 1,
            accountId: first?.accountId ?? null,
            instrumentId: first?.instrumentId ?? null,
            currency: first?.currency ?? null,
            amountMinorUnits: first === undefined ? null : wholeMinorUnits(first.cashAmount.amount),
            statementCorroborated: false,
            relatedCandidateIds: [],
            reason: confirmed
                ? `${group.reason} The same identity must never be counted twice; every record is preserved pending owner resolution.`
                : `${group.reason} This is suspicion, not proof — equal legitimate events are preserved exactly as recorded pending owner review.`,
            declaredProvenance,
            calculatedProvenance,
        } satisfies DuplicateCandidate;
    });

    // Statement-vs-ledger one-to-one consumption and excess copies.
    let statementSectionStatus: StatementSectionStatus = 'not-supplied';
    let matchedPairs: ReconciliationMatchedPair[] = [];
    let statementRows: StatementLedgerComparisonRow[] = [];
    let statementMatchedPairCount: number | null = null;
    let statementDifferenceCount: number | null = null;
    let excessDuplicateCandidateCount: number | null = null;
    if (input.statementTransactions === null) {
        statementSectionStatus = 'statement-missing';
    } else if (statementSupplied) {
        statementSectionStatus = 'compared';
        const window = input.statementWindow as { start: Date; end: Date };
        const comparison = compareStatementToLedger({
            statementTransactions: input.statementTransactions as readonly InvestmentTransaction[],
            ledgerTransactions: input.transactions,
            windowStart: window.start,
            windowEnd: window.end,
            generatedAt,
            sourceName,
        });
        statementRows = [...comparison.rows];
        matchedPairs = comparison.rows
            .filter(
                (row) =>
                    row.kind === 'matched' ||
                    row.kind === 'suspected-match' ||
                    row.kind === 'amount-mismatch',
            )
            .map((row) => ({
                kind: row.kind as ReconciliationMatchedPair['kind'],
                statementTransactionId: row.statementTransactionId as string,
                ledgerTransactionId: row.ledgerTransactionId as string,
                accountId: row.accountId,
                instrumentId: row.instrumentId,
                currency: row.currency,
                statementPaise: row.statementPaise as number,
                ledgerPaise: row.ledgerPaise as number,
                statementCorrectionTransactionIds: [
                    ...(row.statementCorrectionTransactionIds ?? []),
                ],
                ledgerCorrectionTransactionIds: [...(row.ledgerCorrectionTransactionIds ?? [])],
                differencePaise: (row.statementPaise as number) - (row.ledgerPaise as number),
                confidence:
                    row.kind === 'matched'
                        ? 'corroborated'
                        : row.kind === 'suspected-match'
                          ? 'suspected'
                          : 'conflicting',
                reason: row.reason,
            }));
        statementMatchedPairCount = matchedPairs.length;
        statementDifferenceCount = comparison.findingCount;

        // An unmatched net unit is an excess duplicate candidate only
        // when an exact `matched` pair consumed an equal net unit
        // one-to-one. Equality is the canonical net-unit fingerprint
        // (basis identity fields with the net paise amount and net
        // quantity), shared by both sides of the exact pair; an
        // amount-mismatch or suspected-match consumed a counterpart
        // that was not equal, so it seeds no excess candidate, and a
        // raw basis that merely looks identical while its net unit
        // differs is not an equal copy either.
        const statementById = new Map(
            (input.statementTransactions as readonly InvestmentTransaction[]).map(
                (transaction) => [transaction.id.toString(), transaction] as const,
            ),
        );
        const exactConsumedByFingerprint = new Map<
            string,
            { readonly ledgerBasisId: string; readonly statementBasisId: string }
        >();
        for (const row of comparison.rows) {
            if (row.kind !== 'matched') {
                continue;
            }
            const ledgerFingerprint = rowNetUnitFingerprint(row, 'ledger', transactionById);
            const statementFingerprint = rowNetUnitFingerprint(row, 'statement', statementById);
            if (
                ledgerFingerprint !== null &&
                ledgerFingerprint === statementFingerprint &&
                !exactConsumedByFingerprint.has(ledgerFingerprint)
            ) {
                exactConsumedByFingerprint.set(ledgerFingerprint, {
                    ledgerBasisId: row.ledgerTransactionId as string,
                    statementBasisId: row.statementTransactionId as string,
                });
            }
        }
        const excessCandidates: DuplicateCandidate[] = [];
        for (const row of comparison.rows) {
            if (row.kind !== 'extra-in-ledger' && row.kind !== 'missing-from-ledger') {
                continue;
            }
            const side = row.kind === 'extra-in-ledger' ? 'ledger' : 'statement';
            const fingerprint = rowNetUnitFingerprint(
                row,
                side,
                side === 'ledger' ? transactionById : statementById,
            );
            if (fingerprint === null) {
                continue;
            }
            const consumed = exactConsumedByFingerprint.get(fingerprint);
            if (consumed === undefined) {
                continue;
            }
            const excessId =
                side === 'ledger'
                    ? (row.ledgerTransactionId as string)
                    : (row.statementTransactionId as string);
            const correctionIds =
                side === 'ledger'
                    ? (row.ledgerCorrectionTransactionIds ?? [])
                    : (row.statementCorrectionTransactionIds ?? []);
            const counterpartId =
                side === 'ledger' ? consumed.ledgerBasisId : consumed.statementBasisId;
            const netting =
                correctionIds.length === 0
                    ? ''
                    : ` Its amount is net of correction transaction(s) ${correctionIds.map((id) => `"${id}"`).join(', ')} folded into the basis.`;
            excessCandidates.push({
                candidateId: `${side === 'ledger' ? 'ledger-excess' : 'statement-excess'}:${excessId}`,
                origin: side === 'ledger' ? 'ledger-excess' : 'statement-excess',
                classification: 'excess-equal-copy',
                confidence: 'suspected',
                disposition: 'review-required',
                transactionIds: [excessId, ...correctionIds],
                consumedCounterpartTransactionId: counterpartId,
                excessCount: 1,
                accountId: row.accountId,
                instrumentId: row.instrumentId,
                currency: row.currency,
                amountMinorUnits: row.ledgerPaise ?? row.statementPaise ?? null,
                statementCorroborated: false,
                relatedCandidateIds: [],
                reason:
                    side === 'ledger'
                        ? `Ledger transaction "${excessId}" is an equal net unit to ledger transaction "${counterpartId}", which an exact matched pair already consumed against the only equal statement row one-to-one; this copy is excess.${netting} It is preserved pending owner review — an equal legitimate payment the statement omitted would look the same.`
                        : `Statement row "${excessId}" is an equal net unit to statement row "${counterpartId}", which an exact matched pair already consumed against the only equal ledger transaction one-to-one; this copy is excess.${netting} It is preserved pending owner review.`,
                declaredProvenance,
                calculatedProvenance,
            });
        }
        excessDuplicateCandidateCount = excessCandidates.length;
        duplicateCandidates.push(...excessCandidates);
    }

    // Statement corroboration and double-flag cross-references. A
    // suspected within-ledger group whose every transaction an exact
    // matched pair consumed is corroborated by the statement: visible,
    // but not a difference. An excess candidate and a within-ledger
    // group naming the same excess basis describe one excess copy, so
    // each names the other in relatedCandidateIds.
    const exactConsumedLedgerIds = new Set<string>();
    for (const pair of matchedPairs) {
        if (pair.kind === 'matched') {
            exactConsumedLedgerIds.add(pair.ledgerTransactionId);
            for (const id of pair.ledgerCorrectionTransactionIds) {
                exactConsumedLedgerIds.add(id);
            }
        }
    }
    for (let index = 0; index < duplicateCandidates.length; index += 1) {
        const candidate = duplicateCandidates[index] as DuplicateCandidate;
        const corroborated =
            candidate.origin === 'within-ledger' &&
            candidate.confidence === 'suspected' &&
            candidate.transactionIds.length > 0 &&
            candidate.transactionIds.every((id) => exactConsumedLedgerIds.has(id));
        const related = duplicateCandidates
            .filter((other) => {
                if (other.candidateId === candidate.candidateId) {
                    return false;
                }
                const excess =
                    candidate.origin !== 'within-ledger'
                        ? candidate
                        : other.origin !== 'within-ledger'
                          ? other
                          : null;
                const group =
                    candidate.origin === 'within-ledger'
                        ? candidate
                        : other.origin === 'within-ledger'
                          ? other
                          : null;
                return (
                    excess !== null &&
                    group !== null &&
                    group.transactionIds.includes(excess.transactionIds[0] as string)
                );
            })
            .map((other) => other.candidateId)
            .sort();
        duplicateCandidates[index] = {
            ...candidate,
            statementCorroborated: corroborated,
            relatedCandidateIds: related,
            reason: corroborated
                ? `${candidate.reason} Every transaction in this group was consumed by an exact statement match one-to-one, so the statement corroborates each copy; the group stays visible for review but is not a reconciliation difference.`
                : candidate.reason,
        };
    }

    duplicateCandidates.sort(
        (left, right) =>
            originRank(left.origin) - originRank(right.origin) ||
            (left.accountId ?? '').localeCompare(right.accountId ?? '') ||
            (left.instrumentId ?? '').localeCompare(right.instrumentId ?? '') ||
            left.candidateId.localeCompare(right.candidateId),
    );

    const holdingsSectionStatus: ReconciliationSectionStatus = !report.positionsAvailable
        ? 'unavailable'
        : holdingsDeclaredMissing
          ? 'declared-missing'
          : 'compared';
    const cashSectionStatus: ReconciliationSectionStatus = cashUnavailable
        ? 'unavailable'
        : cashDeclaredMissing
          ? 'declared-missing'
          : 'compared';

    const incomplete =
        holdingsSectionStatus !== 'compared' ||
        cashSectionStatus !== 'compared' ||
        statementSectionStatus === 'statement-missing';
    const differences =
        findings.length > 0 ||
        holdings.some((row) => row.status !== 'matched' && row.status !== 'declared-missing') ||
        cash.some((row) => row.status !== 'matched' && row.status !== 'declared-missing') ||
        duplicateCandidates.some((candidate) => !candidate.statementCorroborated) ||
        (statementDifferenceCount !== null && statementDifferenceCount > 0);
    const status: ReconciliationViewStatus = incomplete
        ? 'incomplete'
        : differences
          ? 'differences-found'
          : 'reconciled';

    const model: ReconciliationViewModel = {
        schemaVersion: 1,
        status,
        sourceName,
        asOf: asOf.toISOString(),
        generatedAt: generatedAt.toISOString(),
        declaredProvenance,
        calculatedProvenance,
        holdingsSectionStatus,
        cashSectionStatus,
        statementSectionStatus,
        positionsAvailable: report.positionsAvailable,
        positionsUnavailableReason: report.positionsUnavailableReason ?? null,
        disclosures: [...disclosures],
        holdings,
        cash,
        findings,
        matchedPairs,
        statementRows,
        duplicateCandidates,
        summary: {
            holdingRowCount: holdings.length,
            matchedHoldingCount: holdings.filter((row) => row.status === 'matched').length,
            differingHoldingCount: holdings.filter((row) => row.status !== 'matched').length,
            cashRowCount: cash.length,
            matchedCashCount: cash.filter((row) => row.status === 'matched').length,
            differingCashCount: cash.filter((row) => row.status !== 'matched').length,
            findingCount: findings.length,
            statementMatchedPairCount,
            statementDifferenceCount,
            excessDuplicateCandidateCount,
            withinLedgerDuplicateGroupCount: duplicateReport.duplicateGroupCount,
            confirmedDuplicateGroupCount: duplicateReport.groups.filter(
                (group) =>
                    group.classification === 'duplicate-id' ||
                    group.classification === 'duplicate-external-reference',
            ).length,
            suspectedDuplicateGroupCount: duplicateReport.groups.filter(
                (group) =>
                    group.classification === 'suspected-identical-fields' ||
                    group.classification === 'suspected-near-duplicate',
            ).length,
        },
    };
    validateReconciliationViewModel(model);
    return model;
}

/**
 * Whole minor units for a major-unit amount, or null when it is not a
 * whole number of minor units. Mirrors the canonical engines'
 * refusal to round: a non-whole amount is stated as unknown, never
 * rounded into a figure it is not.
 */
function wholeMinorUnits(amount: number): number | null {
    const minor = amount * 100;
    const rounded = Math.round(minor);
    if (!Number.isFinite(minor) || Math.abs(minor - rounded) > 1e-6) {
        return null;
    }
    return Number.isSafeInteger(rounded) ? rounded : null;
}

/**
 * The canonical comparison's net-unit fingerprint for one side of a
 * statement row: basis identity fields with the net paise amount and
 * net quantity (basis plus folded corrections) in place of the raw
 * basis amount and quantity. Returns null when a named transaction
 * is absent, so an unverifiable unit seeds no excess candidate.
 */
function rowNetUnitFingerprint(
    row: StatementLedgerComparisonRow,
    side: 'ledger' | 'statement',
    byId: ReadonlyMap<string, InvestmentTransaction>,
): string | null {
    const basisId = side === 'ledger' ? row.ledgerTransactionId : row.statementTransactionId;
    const netPaise = side === 'ledger' ? row.ledgerPaise : row.statementPaise;
    const correctionIds =
        (side === 'ledger'
            ? row.ledgerCorrectionTransactionIds
            : row.statementCorrectionTransactionIds) ?? [];
    if (basisId === undefined || netPaise === undefined) {
        return null;
    }
    const basis = byId.get(basisId);
    if (basis === undefined) {
        return null;
    }
    let quantity = basis.quantity;
    for (const correctionId of correctionIds) {
        const correction = byId.get(correctionId);
        if (correction === undefined) {
            return null;
        }
        if (quantity !== undefined && correction.quantity !== undefined) {
            const holdingsDelta =
                correction.type === InvestmentTransactionType.Purchase
                    ? correction.quantity
                    : -correction.quantity;
            quantity +=
                basis.type === InvestmentTransactionType.Purchase ? holdingsDelta : -holdingsDelta;
        }
    }
    if (quantity !== undefined) {
        quantity = Math.round(Math.max(quantity, 0) * 1e10) / 1e10;
    }
    return JSON.stringify([
        basis.accountId,
        basis.instrumentId,
        basis.type,
        basis.date.toISOString(),
        basis.currency,
        netPaise,
        quantity === undefined ? null : Math.round(quantity * 1e10) / 1e10,
        basis.unitPrice === undefined ? null : basis.unitPrice.amount,
        basis.externalReference === undefined ? null : basis.externalReference,
        basis.destinationAccountId ?? null,
    ]);
}

function originRank(origin: DuplicateCandidateOrigin): number {
    return origin === 'ledger-excess' ? 0 : origin === 'statement-excess' ? 1 : 2;
}

function normalizeDifference(difference: number): number {
    return Math.abs(difference) <= QUANTITY_TOLERANCE ? 0 : difference;
}

function requireValidDate(value: unknown, label: string): Date {
    if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
        throw new RangeError(`${label} must be a valid Date.`);
    }
    return value;
}

function requireNonEmptyString(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new RangeError(`${label} must be a non-empty string.`);
    }
    return value.trim();
}

function toProvenanceLabel(
    input: ReconciliationProvenanceInput,
    label: string,
): ReconciliationProvenanceLabel {
    const raw = input as unknown as Record<string, unknown> | null;
    if (typeof raw !== 'object' || raw === null) {
        throw new RangeError(`Reconciliation view ${label} must be an object.`);
    }
    if (
        !PROVENANCE_SOURCE_KINDS.includes(raw['sourceKind'] as ReconciliationProvenanceSourceKind)
    ) {
        throw new RangeError(
            `Reconciliation view ${label}.sourceKind "${String(raw['sourceKind'])}" is not supported.`,
        );
    }
    return {
        sourceKind: input.sourceKind,
        sourceName: requireNonEmptyString(input.sourceName, `${label}.sourceName`),
        sourceReference:
            input.sourceReference === undefined
                ? null
                : requireNonEmptyString(input.sourceReference, `${label}.sourceReference`),
        asOf:
            input.asOf === undefined
                ? null
                : requireValidDate(input.asOf, `${label}.asOf`).toISOString(),
        recordedAt:
            input.recordedAt === undefined
                ? null
                : requireValidDate(input.recordedAt, `${label}.recordedAt`).toISOString(),
    };
}

/**
 * Re-check a stored or transported view-model before rendering it.
 * Recomputes every summary count and enforces the invariants a
 * hand-edited model could break: missing declared values stay null
 * (never zero), differences exist exactly when both sides exist,
 * matched pairs consume each transaction at most once, duplicate
 * candidates are always review-required, and the status agrees with
 * the sections and findings it summarizes.
 */
export function validateReconciliationViewModel(value: unknown): void {
    const fail = (message: string): never => {
        throw new RangeError(`Reconciliation view-model is invalid: ${message}`);
    };
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        fail('it must be an object.');
    }
    const model = value as ReconciliationViewModel;
    if ((value as Record<string, unknown>)['schemaVersion'] !== 1) {
        fail('schemaVersion must be 1.');
    }
    if (!['reconciled', 'differences-found', 'incomplete'].includes(model.status)) {
        fail('status is not supported.');
    }
    requireNonEmptyString(model.sourceName, 'view-model sourceName');
    for (const label of ['asOf', 'generatedAt'] as const) {
        const text = model[label];
        if (typeof text !== 'string' || Number.isNaN(Date.parse(text))) {
            fail(`${label} must be an ISO-8601 timestamp.`);
        }
    }
    for (const label of [
        'holdings',
        'cash',
        'findings',
        'matchedPairs',
        'statementRows',
        'duplicateCandidates',
        'disclosures',
    ] as const) {
        if (!Array.isArray(model[label])) {
            fail(`${label} must be an array.`);
        }
    }
    if (!['compared', 'declared-missing', 'unavailable'].includes(model.holdingsSectionStatus)) {
        fail('holdingsSectionStatus is not supported.');
    }
    if (!['compared', 'declared-missing', 'unavailable'].includes(model.cashSectionStatus)) {
        fail('cashSectionStatus is not supported.');
    }
    if (!['compared', 'statement-missing', 'not-supplied'].includes(model.statementSectionStatus)) {
        fail('statementSectionStatus is not supported.');
    }
    if (typeof model.positionsAvailable !== 'boolean') {
        fail('positionsAvailable must be a boolean.');
    }
    if (model.positionsAvailable) {
        if (model.positionsUnavailableReason !== null) {
            fail('positionsUnavailableReason must be null when positions are available.');
        }
        if (model.holdingsSectionStatus === 'unavailable') {
            fail('holdings section cannot be unavailable when positions are available.');
        }
    } else {
        if (
            typeof model.positionsUnavailableReason !== 'string' ||
            model.positionsUnavailableReason.trim().length === 0
        ) {
            fail('positionsUnavailableReason must state why positions are unavailable.');
        }
        if (model.holdingsSectionStatus !== 'unavailable') {
            fail('holdings section must be unavailable when positions are unavailable.');
        }
    }
    for (const disclosure of model.disclosures) {
        if (typeof disclosure !== 'string') {
            fail('disclosures must be strings.');
        }
    }
    validateProvenanceLabel(model.calculatedProvenance, 'calculatedProvenance', fail);
    if (model.declaredProvenance !== null) {
        validateProvenanceLabel(model.declaredProvenance, 'declaredProvenance', fail);
    }
    const provenanceMatches = (label: unknown, name: string): void => {
        if (JSON.stringify(label) !== JSON.stringify(model.declaredProvenance)) {
            fail(`${name} declaredProvenance does not agree with the model provenance.`);
        }
    };
    const calculatedMatches = (label: unknown, name: string): void => {
        validateProvenanceLabel(label, `${name} calculatedProvenance`, fail);
        if (JSON.stringify(label) !== JSON.stringify(model.calculatedProvenance)) {
            fail(`${name} calculatedProvenance does not agree with the model provenance.`);
        }
    };
    const finiteOrNull = (amount: unknown, name: string): void => {
        if (amount !== null && (typeof amount !== 'number' || !Number.isFinite(amount))) {
            fail(`${name} must be a finite number or null.`);
        }
    };
    const paiseOrNull = (amount: unknown, name: string): void => {
        if (amount !== null && !Number.isSafeInteger(amount)) {
            fail(`${name} must be a safe integer or null.`);
        }
    };
    const confidences: readonly string[] = [
        'corroborated',
        'conflicting',
        'declared-only',
        'calculated-only',
        'suspected',
        'confirmed',
        'unknown',
    ];

    for (const row of model.holdings) {
        const name = `holding ${row.accountId}/${row.instrumentId}`;
        if (
            ![
                'matched',
                'difference',
                'declared-only',
                'calculated-only',
                'declared-missing',
            ].includes(row.status)
        ) {
            fail(`${name} status is not supported.`);
        }
        if (!confidences.includes(row.confidence)) {
            fail(`${name} confidence is not supported.`);
        }
        finiteOrNull(row.declaredQuantity, `${name} declaredQuantity`);
        finiteOrNull(row.calculatedQuantity, `${name} calculatedQuantity`);
        finiteOrNull(row.quantityDifference, `${name} quantityDifference`);
        paiseOrNull(row.declaredCostBasisPaise, `${name} declaredCostBasisPaise`);
        paiseOrNull(row.calculatedCostBasisPaise, `${name} calculatedCostBasisPaise`);
        paiseOrNull(row.costBasisDifferencePaise, `${name} costBasisDifferencePaise`);
        provenanceMatches(row.declaredProvenance, name);
        calculatedMatches(row.calculatedProvenance, name);
        const bothQuantities = row.declaredQuantity !== null && row.calculatedQuantity !== null;
        if (bothQuantities !== (row.quantityDifference !== null)) {
            fail(
                `${name} quantityDifference must exist exactly when both quantities exist; missing is not zero.`,
            );
        }
        if (
            row.declaredQuantity !== null &&
            row.calculatedQuantity !== null &&
            row.quantityDifference !== null &&
            Math.abs(row.quantityDifference - (row.calculatedQuantity - row.declaredQuantity)) >
                QUANTITY_TOLERANCE
        ) {
            fail(`${name} quantityDifference does not reconcile.`);
        }
        const bothCosts =
            row.declaredCostBasisPaise !== null && row.calculatedCostBasisPaise !== null;
        if (bothCosts !== (row.costBasisDifferencePaise !== null)) {
            fail(
                `${name} costBasisDifferencePaise must exist exactly when both cost bases exist; missing is not zero.`,
            );
        }
        if (
            row.declaredCostBasisPaise !== null &&
            row.calculatedCostBasisPaise !== null &&
            row.costBasisDifferencePaise !== null &&
            row.costBasisDifferencePaise !==
                row.calculatedCostBasisPaise - row.declaredCostBasisPaise
        ) {
            fail(`${name} costBasisDifferencePaise does not reconcile.`);
        }
        if (row.status === 'matched' || row.status === 'difference') {
            if (!bothQuantities || row.calculatedCostBasisPaise === null) {
                fail(`${name} is ${row.status} but a compared side is missing.`);
            }
            const quantityAgrees =
                row.quantityDifference !== null &&
                Math.abs(row.quantityDifference) <= QUANTITY_TOLERANCE;
            const costAgrees =
                row.costBasisDifferencePaise === null || row.costBasisDifferencePaise === 0;
            if (row.status === 'matched' && (!quantityAgrees || !costAgrees)) {
                fail(`${name} is matched but its quantities or cost bases differ.`);
            }
            if (row.status === 'difference' && quantityAgrees && costAgrees) {
                fail(`${name} is a difference but its quantities and cost bases agree.`);
            }
            const expectedConfidence = row.status === 'matched' ? 'corroborated' : 'conflicting';
            if (row.confidence !== expectedConfidence) {
                fail(`${name} confidence must be ${expectedConfidence} for a ${row.status} row.`);
            }
        } else if (row.status === 'declared-only') {
            if (
                row.declaredQuantity === null ||
                row.calculatedQuantity !== null ||
                row.calculatedCostBasisPaise !== null ||
                row.confidence !== 'declared-only'
            ) {
                fail(`${name} declared-only row has the wrong null pattern or confidence.`);
            }
        } else {
            // calculated-only / declared-missing: declared side absent.
            if (
                row.declaredQuantity !== null ||
                row.declaredCostBasisPaise !== null ||
                row.calculatedQuantity === null ||
                row.calculatedCostBasisPaise === null
            ) {
                fail(`${name} ${row.status} row has the wrong null pattern.`);
            }
            const expectedConfidence =
                row.status === 'declared-missing' ? 'unknown' : 'calculated-only';
            if (row.confidence !== expectedConfidence) {
                fail(`${name} confidence must be ${expectedConfidence} for a ${row.status} row.`);
            }
        }
        if (
            model.holdingsSectionStatus === 'declared-missing' &&
            row.status !== 'declared-missing'
        ) {
            fail(`${name} cannot be ${row.status} when declared holdings are missing.`);
        }
        if (model.holdingsSectionStatus === 'compared' && row.status === 'declared-missing') {
            fail(`${name} cannot be declared-missing in a compared holdings section.`);
        }
    }
    for (const row of model.cash) {
        const name = `cash ${row.accountId}/${row.currency}`;
        if (
            !['matched', 'difference', 'calculated-only', 'declared-missing'].includes(row.status)
        ) {
            fail(`${name} status is not supported.`);
        }
        if (!confidences.includes(row.confidence)) {
            fail(`${name} confidence is not supported.`);
        }
        if (!Number.isSafeInteger(row.ledgerMovementPaise)) {
            fail(`${name} ledgerMovementPaise must be a safe integer.`);
        }
        paiseOrNull(row.openingBalancePaise, `${name} openingBalancePaise`);
        paiseOrNull(row.calculatedBalancePaise, `${name} calculatedBalancePaise`);
        paiseOrNull(row.declaredBalancePaise, `${name} declaredBalancePaise`);
        paiseOrNull(row.differencePaise, `${name} differencePaise`);
        provenanceMatches(row.declaredProvenance, name);
        calculatedMatches(row.calculatedProvenance, name);
        const bothBalances =
            row.calculatedBalancePaise !== null && row.declaredBalancePaise !== null;
        if (bothBalances !== (row.differencePaise !== null)) {
            fail(
                `${name} differencePaise must exist exactly when both balances exist; missing is not zero.`,
            );
        }
        if (
            row.calculatedBalancePaise !== null &&
            row.declaredBalancePaise !== null &&
            row.differencePaise !== null &&
            row.differencePaise !== row.calculatedBalancePaise - row.declaredBalancePaise
        ) {
            fail(`${name} differencePaise does not reconcile.`);
        }
        if (row.status === 'matched' || row.status === 'difference') {
            if (
                row.openingBalancePaise === null ||
                row.calculatedBalancePaise === null ||
                row.declaredBalancePaise === null
            ) {
                fail(`${name} is ${row.status} but a compared balance is missing.`);
            }
            if (
                row.openingBalancePaise !== null &&
                row.calculatedBalancePaise !== row.openingBalancePaise + row.ledgerMovementPaise
            ) {
                fail(`${name} calculated balance does not reconcile.`);
            }
            if (row.status === 'matched' && row.differencePaise !== 0) {
                fail(`${name} is matched but its balances differ.`);
            }
            if (row.status === 'difference' && row.differencePaise === 0) {
                fail(`${name} is a difference but its balances agree.`);
            }
            const expectedConfidence = row.status === 'matched' ? 'corroborated' : 'conflicting';
            if (row.confidence !== expectedConfidence) {
                fail(`${name} confidence must be ${expectedConfidence} for a ${row.status} row.`);
            }
        } else {
            if (
                row.openingBalancePaise !== null ||
                row.calculatedBalancePaise !== null ||
                row.declaredBalancePaise !== null ||
                row.differencePaise !== null
            ) {
                fail(`${name} ${row.status} row has the wrong null pattern.`);
            }
            const expectedConfidence =
                row.status === 'declared-missing' ? 'unknown' : 'calculated-only';
            if (row.confidence !== expectedConfidence) {
                fail(`${name} confidence must be ${expectedConfidence} for a ${row.status} row.`);
            }
        }
        if (model.cashSectionStatus === 'declared-missing' && row.status !== 'declared-missing') {
            fail(`${name} cannot be ${row.status} when declared cash is missing.`);
        }
        if (model.cashSectionStatus === 'compared' && row.status === 'declared-missing') {
            fail(`${name} cannot be declared-missing in a compared cash section.`);
        }
    }
    for (const finding of model.findings) {
        if (!['mismatch', 'unmatched', 'ambiguous'].includes(finding.category)) {
            fail(`finding "${finding.kind}" category is not supported.`);
        }
        requireNonEmptyString(finding.kind, 'finding kind');
        requireNonEmptyString(finding.reason, 'finding reason');
        if (
            !Array.isArray(finding.transactionIds) ||
            finding.transactionIds.some((id) => typeof id !== 'string')
        ) {
            fail(`finding "${finding.kind}" transactionIds must be strings.`);
        }
        finiteOrNull(finding.expectedQuantity, `finding "${finding.kind}" expectedQuantity`);
        finiteOrNull(finding.actualQuantity, `finding "${finding.kind}" actualQuantity`);
        // A non-whole-paise finding states the fractional paise it
        // found; that evidence is preserved, not rounded or refused.
        finiteOrNull(finding.expectedPaise, `finding "${finding.kind}" expectedPaise`);
        finiteOrNull(finding.actualPaise, `finding "${finding.kind}" actualPaise`);
    }

    // Statement rows and matched pairs must agree exactly: a pair is
    // the view of one canonical row, never an independent claim.
    const statementRowKinds: readonly string[] = [
        'matched',
        'missing-from-ledger',
        'extra-in-ledger',
        'amount-mismatch',
        'suspected-match',
        'netted-to-zero',
    ];
    const idList = (ids: unknown, name: string): readonly string[] => {
        if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string' || id.length === 0)) {
            fail(`${name} must be an array of transaction ids.`);
        }
        return ids as readonly string[];
    };
    if (model.statementSectionStatus !== 'compared') {
        if (model.matchedPairs.length > 0 || model.statementRows.length > 0) {
            fail(
                'matched pairs and statement rows must be empty unless the statement was compared.',
            );
        }
    }
    const pairRowKeys = new Set<string>();
    for (const row of model.statementRows) {
        if (!statementRowKinds.includes(row.kind)) {
            fail(`statement row kind "${row.kind}" is not supported.`);
        }
        requireNonEmptyString(row.reason, 'statement row reason');
        requireNonEmptyString(row.accountId, 'statement row accountId');
        requireNonEmptyString(row.instrumentId, 'statement row instrumentId');
        const hasStatement = row.statementTransactionId !== undefined;
        const hasLedger = row.ledgerTransactionId !== undefined;
        if (
            row.kind === 'matched' ||
            row.kind === 'suspected-match' ||
            row.kind === 'amount-mismatch'
        ) {
            if (!hasStatement || !hasLedger) {
                fail(`statement row ${row.kind} must name both transactions.`);
            }
            pairRowKeys.add(
                `${row.statementTransactionId as string}\u0000${row.ledgerTransactionId as string}`,
            );
        } else if (row.kind === 'missing-from-ledger') {
            if (!hasStatement || hasLedger) {
                fail('missing-from-ledger row must name only the statement transaction.');
            }
        } else if (row.kind === 'extra-in-ledger') {
            if (hasStatement || !hasLedger) {
                fail('extra-in-ledger row must name only the ledger transaction.');
            }
        } else if (hasStatement === hasLedger) {
            fail('netted-to-zero row must name exactly one side.');
        }
        if (hasStatement !== (row.statementPaise !== undefined)) {
            fail('statement row statementPaise must exist exactly with a statement transaction.');
        }
        if (hasLedger !== (row.ledgerPaise !== undefined)) {
            fail('statement row ledgerPaise must exist exactly with a ledger transaction.');
        }
        if (row.statementPaise !== undefined && !Number.isSafeInteger(row.statementPaise)) {
            fail('statement row statementPaise must be a safe integer.');
        }
        if (row.ledgerPaise !== undefined && !Number.isSafeInteger(row.ledgerPaise)) {
            fail('statement row ledgerPaise must be a safe integer.');
        }
        if (row.kind === 'amount-mismatch') {
            if (
                row.differencePaise !==
                (row.statementPaise as number) - (row.ledgerPaise as number)
            ) {
                fail('amount-mismatch row differencePaise does not reconcile.');
            }
        } else if (row.differencePaise !== undefined) {
            fail(`statement row ${row.kind} must not carry a differencePaise.`);
        }
        if (row.statementCorrectionTransactionIds !== undefined) {
            idList(row.statementCorrectionTransactionIds, 'statement correction ids');
        }
        if (row.ledgerCorrectionTransactionIds !== undefined) {
            idList(row.ledgerCorrectionTransactionIds, 'ledger correction ids');
        }
    }

    const consumedStatementIds = new Set<string>();
    const consumedLedgerIds = new Set<string>();
    const exactConsumedLedgerIds = new Set<string>();
    const exactMatchedLedgerBasisIds = new Set<string>();
    const exactMatchedStatementBasisIds = new Set<string>();
    for (const pair of model.matchedPairs) {
        if (!['matched', 'suspected-match', 'amount-mismatch'].includes(pair.kind)) {
            fail(`matched pair kind "${pair.kind}" is not supported.`);
        }
        const expectedConfidence =
            pair.kind === 'matched'
                ? 'corroborated'
                : pair.kind === 'suspected-match'
                  ? 'suspected'
                  : 'conflicting';
        if (pair.confidence !== expectedConfidence) {
            fail(`matched pair confidence must be ${expectedConfidence} for a ${pair.kind} pair.`);
        }
        if (!Number.isSafeInteger(pair.statementPaise) || !Number.isSafeInteger(pair.ledgerPaise)) {
            fail('matched pair amounts must be safe integers.');
        }
        if (pair.differencePaise !== pair.statementPaise - pair.ledgerPaise) {
            fail(
                `matched pair ${pair.statementTransactionId}/${pair.ledgerTransactionId} difference does not reconcile.`,
            );
        }
        if (pair.kind !== 'amount-mismatch' && pair.differencePaise !== 0) {
            fail(`matched pair ${pair.kind} must have a zero difference.`);
        }
        if (pair.kind === 'amount-mismatch' && pair.differencePaise === 0) {
            fail('amount-mismatch pair must have a non-zero difference.');
        }
        const statementCorrections = idList(
            pair.statementCorrectionTransactionIds,
            'matched pair statement correction ids',
        );
        const ledgerCorrections = idList(
            pair.ledgerCorrectionTransactionIds,
            'matched pair ledger correction ids',
        );
        for (const id of [pair.statementTransactionId, ...statementCorrections]) {
            if (consumedStatementIds.has(id)) {
                fail(`statement transaction "${id}" is consumed by more than one matched pair.`);
            }
            consumedStatementIds.add(id);
        }
        for (const id of [pair.ledgerTransactionId, ...ledgerCorrections]) {
            if (consumedLedgerIds.has(id)) {
                fail(`ledger transaction "${id}" is consumed by more than one matched pair.`);
            }
            consumedLedgerIds.add(id);
            if (pair.kind === 'matched') {
                exactConsumedLedgerIds.add(id);
            }
        }
        if (pair.kind === 'matched') {
            exactMatchedLedgerBasisIds.add(pair.ledgerTransactionId);
            exactMatchedStatementBasisIds.add(pair.statementTransactionId);
        }
        const row = model.statementRows.find(
            (candidate) =>
                candidate.kind === pair.kind &&
                candidate.statementTransactionId === pair.statementTransactionId &&
                candidate.ledgerTransactionId === pair.ledgerTransactionId,
        );
        if (row === undefined) {
            fail(
                `matched pair ${pair.statementTransactionId}/${pair.ledgerTransactionId} has no agreeing statement row.`,
            );
        }
        const agreedRow = row as StatementLedgerComparisonRow;
        if (
            agreedRow.accountId !== pair.accountId ||
            agreedRow.instrumentId !== pair.instrumentId ||
            agreedRow.currency !== pair.currency ||
            agreedRow.statementPaise !== pair.statementPaise ||
            agreedRow.ledgerPaise !== pair.ledgerPaise ||
            JSON.stringify(agreedRow.statementCorrectionTransactionIds ?? []) !==
                JSON.stringify(statementCorrections) ||
            JSON.stringify(agreedRow.ledgerCorrectionTransactionIds ?? []) !==
                JSON.stringify(ledgerCorrections)
        ) {
            fail(
                `matched pair ${pair.statementTransactionId}/${pair.ledgerTransactionId} disagrees with its statement row.`,
            );
        }
    }
    if (pairRowKeys.size !== model.matchedPairs.length) {
        fail('matched pairs do not agree with the statement rows.');
    }

    const candidateIds = new Set<string>();
    for (const candidate of model.duplicateCandidates) {
        if (candidateIds.has(candidate.candidateId)) {
            fail(`duplicate candidate id "${candidate.candidateId}" repeats.`);
        }
        candidateIds.add(candidate.candidateId);
        if (
            (candidate as unknown as Record<string, unknown>)['disposition'] !== 'review-required'
        ) {
            fail(
                `duplicate candidate "${candidate.candidateId}" must be review-required; candidates are never auto-removed.`,
            );
        }
        if (!['ledger-excess', 'statement-excess', 'within-ledger'].includes(candidate.origin)) {
            fail(`duplicate candidate "${candidate.candidateId}" origin is not supported.`);
        }
        if (!['confirmed', 'suspected'].includes(candidate.confidence)) {
            fail(`duplicate candidate "${candidate.candidateId}" confidence is not supported.`);
        }
        idList(candidate.transactionIds, `duplicate candidate "${candidate.candidateId}" ids`);
        idList(
            candidate.relatedCandidateIds,
            `duplicate candidate "${candidate.candidateId}" related ids`,
        );
        paiseOrNull(
            candidate.amountMinorUnits,
            `duplicate candidate "${candidate.candidateId}" amountMinorUnits`,
        );
        requireNonEmptyString(candidate.reason, 'duplicate candidate reason');
        provenanceMatches(candidate.declaredProvenance, `candidate "${candidate.candidateId}"`);
        calculatedMatches(candidate.calculatedProvenance, `candidate "${candidate.candidateId}"`);
        if (typeof candidate.statementCorroborated !== 'boolean') {
            fail(
                `duplicate candidate "${candidate.candidateId}" statementCorroborated must be a boolean.`,
            );
        }
        if (candidate.origin === 'within-ledger') {
            const confirmedClassifications = ['duplicate-id', 'duplicate-external-reference'];
            const suspectedClassifications = [
                'suspected-identical-fields',
                'suspected-near-duplicate',
            ];
            if (
                !confirmedClassifications.includes(candidate.classification) &&
                !suspectedClassifications.includes(candidate.classification)
            ) {
                fail(
                    `duplicate candidate "${candidate.candidateId}" classification is not supported.`,
                );
            }
            const expectedConfidence = confirmedClassifications.includes(candidate.classification)
                ? 'confirmed'
                : 'suspected';
            if (candidate.confidence !== expectedConfidence) {
                fail(
                    `duplicate candidate "${candidate.candidateId}" confidence must be ${expectedConfidence}.`,
                );
            }
            if (candidate.consumedCounterpartTransactionId !== null) {
                fail(
                    `within-ledger candidate "${candidate.candidateId}" must not name a consumed counterpart.`,
                );
            }
            if (
                candidate.transactionIds.length < 2 ||
                candidate.excessCount !== candidate.transactionIds.length - 1
            ) {
                fail(
                    `within-ledger candidate "${candidate.candidateId}" excess does not reconcile.`,
                );
            }
            const corroborated =
                candidate.confidence === 'suspected' &&
                model.statementSectionStatus === 'compared' &&
                candidate.transactionIds.every((id) => exactConsumedLedgerIds.has(id));
            if (candidate.statementCorroborated !== corroborated) {
                fail(
                    `duplicate candidate "${candidate.candidateId}" statementCorroborated disagrees with the exact matched pairs.`,
                );
            }
        } else {
            if (
                candidate.classification !== 'excess-equal-copy' ||
                candidate.confidence !== 'suspected'
            ) {
                fail(
                    `excess candidate "${candidate.candidateId}" must be a suspected excess-equal-copy.`,
                );
            }
            if (candidate.statementCorroborated) {
                fail(
                    `excess candidate "${candidate.candidateId}" cannot be statement-corroborated.`,
                );
            }
            if (candidate.consumedCounterpartTransactionId === null) {
                fail(
                    `excess candidate "${candidate.candidateId}" must name the consumed counterpart it equals.`,
                );
            }
            if (candidate.transactionIds.length === 0 || candidate.excessCount !== 1) {
                fail(
                    `excess candidate "${candidate.candidateId}" must name its excess unit exactly once.`,
                );
            }
            const counterpartId = candidate.consumedCounterpartTransactionId as string;
            if (candidate.transactionIds.includes(counterpartId)) {
                fail(
                    `excess candidate "${candidate.candidateId}" names itself as its counterpart.`,
                );
            }
            const basisId = candidate.transactionIds[0] as string;
            const row = model.statementRows.find((candidateRow) =>
                candidate.origin === 'ledger-excess'
                    ? candidateRow.kind === 'extra-in-ledger' &&
                      candidateRow.ledgerTransactionId === basisId
                    : candidateRow.kind === 'missing-from-ledger' &&
                      candidateRow.statementTransactionId === basisId,
            );
            if (row === undefined) {
                fail(`excess candidate "${candidate.candidateId}" has no agreeing statement row.`);
            }
            const agreedRow = row as StatementLedgerComparisonRow;
            const rowCorrections =
                (candidate.origin === 'ledger-excess'
                    ? agreedRow.ledgerCorrectionTransactionIds
                    : agreedRow.statementCorrectionTransactionIds) ?? [];
            if (
                JSON.stringify(candidate.transactionIds) !==
                    JSON.stringify([basisId, ...rowCorrections]) ||
                candidate.accountId !== agreedRow.accountId ||
                candidate.instrumentId !== agreedRow.instrumentId ||
                candidate.currency !== agreedRow.currency ||
                candidate.amountMinorUnits !==
                    (agreedRow.ledgerPaise ?? agreedRow.statementPaise ?? null)
            ) {
                fail(
                    `excess candidate "${candidate.candidateId}" disagrees with its statement row.`,
                );
            }
            const consumedBasisIds =
                candidate.origin === 'ledger-excess'
                    ? exactMatchedLedgerBasisIds
                    : exactMatchedStatementBasisIds;
            if (!consumedBasisIds.has(counterpartId)) {
                fail(
                    `excess candidate "${candidate.candidateId}" counterpart was not consumed by an exact matched pair.`,
                );
            }
        }
    }
    for (const candidate of model.duplicateCandidates) {
        const expectedRelated = model.duplicateCandidates
            .filter((other) => {
                if (other.candidateId === candidate.candidateId) {
                    return false;
                }
                const excess =
                    candidate.origin !== 'within-ledger'
                        ? candidate
                        : other.origin !== 'within-ledger'
                          ? other
                          : null;
                const group =
                    candidate.origin === 'within-ledger'
                        ? candidate
                        : other.origin === 'within-ledger'
                          ? other
                          : null;
                return (
                    excess !== null &&
                    group !== null &&
                    group.transactionIds.includes(excess.transactionIds[0] as string)
                );
            })
            .map((other) => other.candidateId)
            .sort();
        if (
            JSON.stringify([...candidate.relatedCandidateIds].sort()) !==
            JSON.stringify(expectedRelated)
        ) {
            fail(
                `duplicate candidate "${candidate.candidateId}" relatedCandidateIds do not cross-reference the same excess copy.`,
            );
        }
    }

    const summary = model.summary;
    const rawSummary = (value as Record<string, unknown>)['summary'];
    if (typeof rawSummary !== 'object' || rawSummary === null) {
        fail('summary must be an object.');
    }
    const expectedSummary: ReconciliationViewSummary = {
        holdingRowCount: model.holdings.length,
        matchedHoldingCount: model.holdings.filter((row) => row.status === 'matched').length,
        differingHoldingCount: model.holdings.filter((row) => row.status !== 'matched').length,
        cashRowCount: model.cash.length,
        matchedCashCount: model.cash.filter((row) => row.status === 'matched').length,
        differingCashCount: model.cash.filter((row) => row.status !== 'matched').length,
        findingCount: model.findings.length,
        statementMatchedPairCount:
            model.statementSectionStatus === 'compared' ? model.matchedPairs.length : null,
        statementDifferenceCount:
            model.statementSectionStatus === 'compared'
                ? model.statementRows.filter(
                      (row) =>
                          row.kind === 'missing-from-ledger' ||
                          row.kind === 'extra-in-ledger' ||
                          row.kind === 'amount-mismatch' ||
                          row.kind === 'suspected-match',
                  ).length
                : null,
        excessDuplicateCandidateCount:
            model.statementSectionStatus === 'compared'
                ? model.duplicateCandidates.filter(
                      (candidate) => candidate.origin !== 'within-ledger',
                  ).length
                : null,
        withinLedgerDuplicateGroupCount: model.duplicateCandidates.filter(
            (candidate) => candidate.origin === 'within-ledger',
        ).length,
        confirmedDuplicateGroupCount: model.duplicateCandidates.filter(
            (candidate) =>
                candidate.origin === 'within-ledger' && candidate.confidence === 'confirmed',
        ).length,
        suspectedDuplicateGroupCount: model.duplicateCandidates.filter(
            (candidate) =>
                candidate.origin === 'within-ledger' && candidate.confidence === 'suspected',
        ).length,
    };
    for (const key of Object.keys(expectedSummary) as Array<keyof ReconciliationViewSummary>) {
        if (summary[key] !== expectedSummary[key]) {
            fail(
                `summary.${key} is ${String(summary[key])} but the rows recompute to ${String(expectedSummary[key])}.`,
            );
        }
    }

    const incomplete =
        model.holdingsSectionStatus !== 'compared' ||
        model.cashSectionStatus !== 'compared' ||
        model.statementSectionStatus === 'statement-missing';
    // Row-level differences force differences-found on their own: a
    // model whose findings were deleted cannot render reconciled
    // over rows that visibly differ.
    const differences =
        model.findings.length > 0 ||
        model.holdings.some(
            (row) => row.status !== 'matched' && row.status !== 'declared-missing',
        ) ||
        model.cash.some((row) => row.status !== 'matched' && row.status !== 'declared-missing') ||
        model.duplicateCandidates.some((candidate) => !candidate.statementCorroborated) ||
        model.matchedPairs.some((pair) => pair.kind !== 'matched') ||
        (summary.statementDifferenceCount !== null && summary.statementDifferenceCount > 0);
    const expectedStatus: ReconciliationViewStatus = incomplete
        ? 'incomplete'
        : differences
          ? 'differences-found'
          : 'reconciled';
    if (model.status !== expectedStatus) {
        fail(
            `status "${model.status}" disagrees with its sections and findings ("${expectedStatus}").`,
        );
    }
}

function validateProvenanceLabel(
    value: unknown,
    name: string,
    fail: (message: string) => never,
): void {
    if (typeof value !== 'object' || value === null) {
        fail(`${name} must be an object.`);
    }
    const label = value as Record<string, unknown>;
    if (
        !PROVENANCE_SOURCE_KINDS.includes(label['sourceKind'] as ReconciliationProvenanceSourceKind)
    ) {
        fail(`${name}.sourceKind is not supported.`);
    }
    if (typeof label['sourceName'] !== 'string' || label['sourceName'].trim().length === 0) {
        fail(`${name}.sourceName must be non-empty.`);
    }
    for (const key of ['sourceReference', 'asOf', 'recordedAt'] as const) {
        const field = label[key];
        if (field !== null && (typeof field !== 'string' || field.trim().length === 0)) {
            fail(`${name}.${key} must be a non-empty string or null.`);
        }
        if (
            (key === 'asOf' || key === 'recordedAt') &&
            typeof field === 'string' &&
            Number.isNaN(Date.parse(field))
        ) {
            fail(`${name}.${key} must be an ISO-8601 timestamp or null.`);
        }
    }
}

export function serializeReconciliationViewModel(model: ReconciliationViewModel): string {
    validateReconciliationViewModel(model);
    return JSON.stringify(model);
}

export function parseReconciliationViewModel(text: string): ReconciliationViewModel {
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch {
        throw new RangeError('Reconciliation view-model text is not valid JSON.');
    }
    validateReconciliationViewModel(parsed);
    return parsed as ReconciliationViewModel;
}
