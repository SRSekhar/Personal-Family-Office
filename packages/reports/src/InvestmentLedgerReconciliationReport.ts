import {
    analyzeInvestmentLedger,
    BONUS_ZERO_COST_BASIS_DISCLOSURE,
    type InvestmentCorporateAction,
    type InvestmentLedgerPosition,
    type InvestmentValuationObservation,
} from '@pfo/analytics';
import {
    Currency,
    type InvestmentAccount,
    type InvestmentInstrument,
    type InvestmentTransaction,
    InvestmentTransactionType,
} from '@pfo/models';

/**
 * Ledger reconciliation report: compares the immutable investment ledger
 * against caller-supplied holdings and cash projections and reports every
 * difference explicitly. It never auto-corrects anything — there is no
 * corrected ledger, no balancing adjustment and no mutation of any input.
 * A report that says `reconciled` means every comparison matched; anything
 * else lists each mismatch, unmatched entry and ambiguity with the
 * evidence (ids, expected vs actual in integer paise) needed to resolve
 * it by hand, as a new ledger event if a correction is warranted.
 *
 * What is compared, all at the same as-of / recorded-at cutoff (a
 * transaction counts only when both its `date` and its `recordedAt` are
 * on or before `asOf`):
 * - Holdings: FIFO positions from `analyzeInvestmentLedger` (quantity and
 *   cost basis in integer paise) against expected holdings supplied by
 *   the caller. The report does not invent an expected holding: a ledger
 *   position with no expected holding and an expected holding with no
 *   ledger position are both findings. Corporate actions supplied via
 *   `corporateActions` are applied to the FIFO projection exactly as
 *   `analyzeInvestmentLedger` applies them; omitting them leaves
 *   positions pre-action, so a split ledger reconciles only against
 *   pre-split expectations unless the actions are supplied.
 * - Cash: per account and currency, the projected balance (explicit
 *   opening balance plus the signed ledger cash sum in integer paise)
 *   against the expected balance supplied by the caller.
 * - References: a ledger transaction naming an unknown account or
 *   instrument, and a sale that exceeds the FIFO position available at
 *   its date, are reported as unmatched / oversold findings and make
 *   the holdings comparison unavailable — the report says so instead of
 *   guessing at positions.
 * - Ambiguity: a duplicated expected holding or cash key, or an expected
 *   entry naming an unknown account/instrument or a currency that does
 *   not match its account, cannot be matched deterministically and is
 *   reported as ambiguous, never silently assigned to one candidate.
 *
 * All money is integer paise. A ledger cash amount that is not a whole
 * number of paise is a finding, not a rounding. Cost-basis comparison
 * allows a 1-paise tolerance: FIFO cost basis is computed from decimal
 * unit prices, so a 1-paise floating-point remainder is not a real
 * difference; anything larger is reported.
 */

export type LedgerReconciliationStatus = 'reconciled' | 'differences-found';

export type LedgerReconciliationFindingCategory = 'mismatch' | 'unmatched' | 'ambiguous';

export type LedgerReconciliationFindingKind =
    | 'quantity-mismatch'
    | 'cost-basis-mismatch'
    | 'missing-expected-holding'
    | 'unexpected-expected-holding'
    | 'cash-mismatch'
    | 'missing-expected-cash'
    | 'unmatched-transaction'
    | 'oversold-position'
    | 'non-whole-paise-amount'
    | 'ambiguous-expected';

export interface ExpectedLedgerHolding {
    readonly accountId: string;
    readonly instrumentId: string;
    readonly quantity: number;
    /** Expected FIFO cost basis, integer paise; omit when only quantity is projected. */
    readonly costBasisPaise?: number;
    readonly currency: Currency;
}

export interface ExpectedLedgerCash {
    readonly accountId: string;
    readonly currency: Currency;
    /** Explicit opening balance, integer paise. Never inferred. */
    readonly openingBalancePaise: number;
    readonly expectedBalancePaise: number;
}

export interface LedgerReconciliationReportInput {
    readonly transactions: readonly InvestmentTransaction[];
    readonly accounts: readonly InvestmentAccount[];
    readonly instruments: readonly InvestmentInstrument[];
    readonly valuations: readonly InvestmentValuationObservation[];
    /** Corporate actions (splits, bonuses) applied to the FIFO projection. */
    readonly corporateActions?: readonly InvestmentCorporateAction[];
    readonly asOf: Date;
    /** Explicit report timestamp so creation remains reproducible. */
    readonly generatedAt: Date;
    /** Provenance: where the ledger and projections came from. */
    readonly sourceName: string;
    readonly expectedHoldings: readonly ExpectedLedgerHolding[];
    readonly expectedCash: readonly ExpectedLedgerCash[];
}

export interface LedgerReconciliationFinding {
    readonly kind: LedgerReconciliationFindingKind;
    readonly category: LedgerReconciliationFindingCategory;
    readonly reason: string;
    readonly accountId?: string;
    readonly instrumentId?: string;
    readonly currency?: Currency;
    readonly transactionIds: readonly string[];
    readonly expectedQuantity?: number;
    readonly actualQuantity?: number;
    readonly expectedPaise?: number;
    readonly actualPaise?: number;
}

export interface LedgerReconciliationHoldingComparison {
    readonly accountId: string;
    readonly instrumentId: string;
    readonly currency: Currency;
    readonly ledgerQuantity: number;
    readonly expectedQuantity: number;
    readonly ledgerCostBasisPaise: number;
    readonly expectedCostBasisPaise: number | null;
    readonly status: 'matched' | 'mismatch' | 'missing-expected' | 'unexpected-expected';
}

export interface LedgerReconciliationCashComparison {
    readonly accountId: string;
    readonly currency: Currency;
    readonly openingBalancePaise: number;
    readonly ledgerCashPaise: number;
    readonly projectedBalancePaise: number;
    readonly expectedBalancePaise: number;
    readonly differencePaise: number;
    readonly status: 'matched' | 'mismatch' | 'missing-expected';
}

export interface InvestmentLedgerReconciliationReportData {
    readonly schemaVersion: 1;
    readonly sourceName: string;
    readonly asOf: string;
    readonly generatedAt: string;
    readonly status: LedgerReconciliationStatus;
    readonly transactionCount: number;
    readonly inScopeTransactionCount: number;
    readonly excludedAfterAsOfCount: number;
    readonly positionCount: number;
    readonly positionsAvailable: boolean;
    readonly positionsUnavailableReason?: string;
    readonly expectedHoldingCount: number;
    readonly expectedCashCount: number;
    readonly mismatchCount: number;
    readonly unmatchedCount: number;
    readonly ambiguousCount: number;
    readonly findingCount: number;
    /**
     * Labelled methodology disclosures, present only when they
     * apply to this report — currently the owner-confirmed bonus
     * zero-cost basis rule (ruling 2A) when an in-scope bonus
     * corporate action was supplied. Absent when no bonus applies.
     */
    readonly disclosures?: readonly string[];
    readonly holdings: readonly LedgerReconciliationHoldingComparison[];
    readonly cash: readonly LedgerReconciliationCashComparison[];
    readonly findings: readonly LedgerReconciliationFinding[];
}

const QUANTITY_TOLERANCE = 1e-10;
const COST_BASIS_TOLERANCE_PAISE = 1;

/**
 * Every finding kind a reconciliation report can produce. Exported so
 * the findings log — the durable home for these findings — can validate
 * a stored finding's kind against the same list instead of a copy.
 */
export const LEDGER_RECONCILIATION_FINDING_KINDS: readonly LedgerReconciliationFindingKind[] = [
    'quantity-mismatch',
    'cost-basis-mismatch',
    'missing-expected-holding',
    'unexpected-expected-holding',
    'cash-mismatch',
    'missing-expected-cash',
    'unmatched-transaction',
    'oversold-position',
    'non-whole-paise-amount',
    'ambiguous-expected',
];

export function createInvestmentLedgerReconciliationReport(
    input: LedgerReconciliationReportInput,
): InvestmentLedgerReconciliationReportData {
    const asOf = requireValidDate(input.asOf, 'Reconciliation asOf');
    const generatedAt = requireValidDate(input.generatedAt, 'Reconciliation generatedAt');
    const sourceName = requireNonEmptyString(input.sourceName, 'Reconciliation sourceName');
    const { transactions, accounts, instruments, valuations } = input;
    const expectedHoldings = input.expectedHoldings;
    const expectedCash = input.expectedCash;

    assertUniqueIds(
        accounts.map((account) => account.id.toString()),
        'account',
    );
    assertUniqueIds(
        instruments.map((instrument) => instrument.id.toString()),
        'instrument',
    );
    assertUniqueIds(
        transactions.map((transaction) => transaction.id.toString()),
        'transaction',
    );
    const accountById: ReadonlyMap<string, InvestmentAccount> = new Map(
        accounts.map((account) => [account.id.toString(), account] as const),
    );
    const instrumentById: ReadonlyMap<string, InvestmentInstrument> = new Map(
        instruments.map((instrument) => [instrument.id.toString(), instrument] as const),
    );

    const inScope: InvestmentTransaction[] = [];
    const excludedAfterAsOf: InvestmentTransaction[] = [];
    for (const transaction of transactions) {
        requireValidDate(transaction.date, `Transaction "${transaction.id.toString()}" date`);
        requireValidDate(
            transaction.recordedAt,
            `Transaction "${transaction.id.toString()}" recordedAt`,
        );
        if (
            transaction.date.getTime() > asOf.getTime() ||
            transaction.recordedAt.getTime() > asOf.getTime()
        ) {
            excludedAfterAsOf.push(transaction);
        } else {
            inScope.push(transaction);
        }
    }

    const findings: LedgerReconciliationFinding[] = [];

    // Ambiguous expected entries: duplicates and references that cannot be
    // matched deterministically. They are excluded from comparison.
    const usableHoldings = new Map<string, ExpectedLedgerHolding>();
    for (const entry of validateExpectedHoldings(expectedHoldings)) {
        const key = holdingKey(entry.accountId, entry.instrumentId);
        const account = accountById.get(entry.accountId);
        const instrument = instrumentById.get(entry.instrumentId);
        if (usableHoldings.has(key)) {
            findings.push({
                kind: 'ambiguous-expected',
                category: 'ambiguous',
                reason: `Expected holding for account "${entry.accountId}" and instrument "${entry.instrumentId}" is supplied more than once; the duplicates cannot be matched deterministically.`,
                accountId: entry.accountId,
                instrumentId: entry.instrumentId,
                currency: entry.currency,
                transactionIds: [],
            });
            continue;
        }
        if (account === undefined) {
            findings.push({
                kind: 'ambiguous-expected',
                category: 'ambiguous',
                reason: `Expected holding references unknown account "${entry.accountId}".`,
                accountId: entry.accountId,
                instrumentId: entry.instrumentId,
                currency: entry.currency,
                transactionIds: [],
            });
            continue;
        }
        if (instrument === undefined) {
            findings.push({
                kind: 'ambiguous-expected',
                category: 'ambiguous',
                reason: `Expected holding references unknown instrument "${entry.instrumentId}".`,
                accountId: entry.accountId,
                instrumentId: entry.instrumentId,
                currency: entry.currency,
                transactionIds: [],
            });
            continue;
        }
        if (account.currency !== entry.currency || instrument.currency !== entry.currency) {
            findings.push({
                kind: 'ambiguous-expected',
                category: 'ambiguous',
                reason: `Expected holding for account "${entry.accountId}" and instrument "${entry.instrumentId}" uses currency "${entry.currency}" but the account and instrument use "${account.currency}" and "${instrument.currency}"; no FX conversion is performed.`,
                accountId: entry.accountId,
                instrumentId: entry.instrumentId,
                currency: entry.currency,
                transactionIds: [],
            });
            continue;
        }
        usableHoldings.set(key, entry);
    }

    const usableCash = new Map<string, ExpectedLedgerCash>();
    for (const entry of validateExpectedCash(expectedCash)) {
        const key = cashKey(entry.accountId, entry.currency);
        const account = accountById.get(entry.accountId);
        if (usableCash.has(key)) {
            findings.push({
                kind: 'ambiguous-expected',
                category: 'ambiguous',
                reason: `Expected cash for account "${entry.accountId}" in "${entry.currency}" is supplied more than once; the duplicates cannot be matched deterministically.`,
                accountId: entry.accountId,
                currency: entry.currency,
                transactionIds: [],
            });
            continue;
        }
        if (account === undefined) {
            findings.push({
                kind: 'ambiguous-expected',
                category: 'ambiguous',
                reason: `Expected cash references unknown account "${entry.accountId}".`,
                accountId: entry.accountId,
                currency: entry.currency,
                transactionIds: [],
            });
            continue;
        }
        if (account.currency !== entry.currency) {
            findings.push({
                kind: 'ambiguous-expected',
                category: 'ambiguous',
                reason: `Expected cash for account "${entry.accountId}" uses currency "${entry.currency}" but the account uses "${account.currency}"; no FX conversion is performed.`,
                accountId: entry.accountId,
                currency: entry.currency,
                transactionIds: [],
            });
            continue;
        }
        usableCash.set(key, entry);
    }

    // Ledger-side blocking problems: unknown references and oversells.
    // Positions cannot be derived while either exists, so holdings
    // comparison is reported unavailable instead of guessed.
    for (const transaction of inScope) {
        const cashOnly =
            transaction.type === InvestmentTransactionType.Deposit ||
            transaction.type === InvestmentTransactionType.Withdrawal;
        if (!accountById.has(transaction.accountId)) {
            findings.push({
                kind: 'unmatched-transaction',
                category: 'unmatched',
                reason: `Transaction "${transaction.id.toString()}" references unknown account "${transaction.accountId}".`,
                accountId: transaction.accountId,
                ...(cashOnly ? {} : { instrumentId: transaction.instrumentId }),
                currency: transaction.currency,
                transactionIds: [transaction.id.toString()],
            });
        } else if (
            transaction.type === InvestmentTransactionType.Transfer &&
            (transaction.destinationAccountId === undefined ||
                !accountById.has(transaction.destinationAccountId))
        ) {
            findings.push({
                kind: 'unmatched-transaction',
                category: 'unmatched',
                reason: `Transfer "${transaction.id.toString()}" references unknown destination account "${String(transaction.destinationAccountId)}".`,
                accountId: transaction.accountId,
                instrumentId: transaction.instrumentId,
                currency: transaction.currency,
                transactionIds: [transaction.id.toString()],
            });
        } else if (!cashOnly && !instrumentById.has(transaction.instrumentId)) {
            findings.push({
                kind: 'unmatched-transaction',
                category: 'unmatched',
                reason: `Transaction "${transaction.id.toString()}" references unknown instrument "${transaction.instrumentId}".`,
                accountId: transaction.accountId,
                instrumentId: transaction.instrumentId,
                currency: transaction.currency,
                transactionIds: [transaction.id.toString()],
            });
        } else if (!cashOnly) {
            const account = accountById.get(transaction.accountId) as InvestmentAccount;
            const instrument = instrumentById.get(transaction.instrumentId) as InvestmentInstrument;
            if (
                account.currency !== instrument.currency ||
                transaction.currency !== instrument.currency
            ) {
                findings.push({
                    kind: 'unmatched-transaction',
                    category: 'unmatched',
                    reason: `Transaction "${transaction.id.toString()}" has mismatched currencies (account "${account.currency}", instrument "${instrument.currency}", transaction "${transaction.currency}"); no FX conversion is performed.`,
                    accountId: transaction.accountId,
                    instrumentId: transaction.instrumentId,
                    currency: transaction.currency,
                    transactionIds: [transaction.id.toString()],
                });
            }
        }
    }
    const hasUnknownReferences = findings.some(
        (finding) => finding.kind === 'unmatched-transaction',
    );

    const oversold = findOversoldTransactions(inScope, accountById, instrumentById);
    for (const oversell of oversold) {
        findings.push({
            kind: 'oversold-position',
            category: 'mismatch',
            reason: `${oversell.type} "${oversell.transactionId}" of ${String(oversell.quantity)} exceeds the FIFO position of ${String(oversell.available)} available at its date for account "${oversell.accountId}" and instrument "${oversell.instrumentId}".`,
            accountId: oversell.accountId,
            instrumentId: oversell.instrumentId,
            transactionIds: [oversell.transactionId],
            expectedQuantity: oversell.available,
            actualQuantity: oversell.quantity,
        });
    }

    // Cash comparison is independent of FIFO, so it always runs.
    const cashComparisons: LedgerReconciliationCashComparison[] = [];
    const ledgerCashPaise = new Map<string, number>();
    const cashKeysInScope = new Set<string>();
    for (const transaction of inScope) {
        const key = cashKey(transaction.accountId, transaction.currency);
        cashKeysInScope.add(key);
        const paise = transaction.cashAmount.amount * 100;
        const rounded = Math.round(paise);
        if (Math.abs(paise - rounded) > 1e-6) {
            findings.push({
                kind: 'non-whole-paise-amount',
                category: 'mismatch',
                reason: `Transaction "${transaction.id.toString()}" cash amount ${String(transaction.cashAmount.amount)} ${transaction.currency} is not a whole number of paise.`,
                accountId: transaction.accountId,
                instrumentId: transaction.instrumentId,
                currency: transaction.currency,
                transactionIds: [transaction.id.toString()],
                actualPaise: paise,
            });
            continue;
        }
        ledgerCashPaise.set(key, (ledgerCashPaise.get(key) ?? 0) + rounded);
    }
    const sortedCashKeys = [...new Set([...cashKeysInScope, ...usableCash.keys()])].sort();
    for (const key of sortedCashKeys) {
        const { accountId, currency: currencyText } = parseCashKey(key);
        if (!isCurrencyText(currencyText)) {
            throw new RangeError(
                `Ledger reconciliation cash key has an unsupported currency "${currencyText}".`,
            );
        }
        const currency = currencyText;
        const expected = usableCash.get(key);
        const ledgerPaise = ledgerCashPaise.get(key) ?? 0;
        if (expected === undefined) {
            findings.push({
                kind: 'missing-expected-cash',
                category: 'mismatch',
                reason: `Ledger cash for account "${accountId}" in "${currency}" has no expected cash entry; the projected balance cannot be checked.`,
                accountId,
                currency,
                transactionIds: inScope
                    .filter(
                        (transaction) =>
                            transaction.accountId === accountId &&
                            transaction.currency === currency,
                    )
                    .map((transaction) => transaction.id.toString())
                    .sort(),
                actualPaise: ledgerPaise,
            });
            cashComparisons.push({
                accountId,
                currency,
                openingBalancePaise: 0,
                ledgerCashPaise: ledgerPaise,
                projectedBalancePaise: ledgerPaise,
                expectedBalancePaise: 0,
                differencePaise: ledgerPaise,
                status: 'missing-expected',
            });
            continue;
        }
        const projected = expected.openingBalancePaise + ledgerPaise;
        const difference = projected - expected.expectedBalancePaise;
        if (difference !== 0) {
            findings.push({
                kind: 'cash-mismatch',
                category: 'mismatch',
                reason: `Cash for account "${accountId}" in "${currency}": opening ${String(expected.openingBalancePaise)} paise plus ledger cash ${String(ledgerPaise)} paise projects to ${String(projected)} paise, but the expected balance is ${String(expected.expectedBalancePaise)} paise.`,
                accountId,
                currency,
                transactionIds: [],
                expectedPaise: expected.expectedBalancePaise,
                actualPaise: projected,
            });
        }
        cashComparisons.push({
            accountId,
            currency,
            openingBalancePaise: expected.openingBalancePaise,
            ledgerCashPaise: ledgerPaise,
            projectedBalancePaise: projected,
            expectedBalancePaise: expected.expectedBalancePaise,
            differencePaise: difference,
            status: difference === 0 ? 'matched' : 'mismatch',
        });
    }

    // Holdings comparison, only when positions can be derived.
    let positions: readonly InvestmentLedgerPosition[] = [];
    let positionsAvailable = true;
    let positionsUnavailableReason: string | undefined;
    if (hasUnknownReferences) {
        positionsAvailable = false;
        positionsUnavailableReason =
            'Holdings comparison is unavailable: one or more in-scope transactions reference an unknown account or instrument.';
    } else if (oversold.length > 0) {
        positionsAvailable = false;
        positionsUnavailableReason =
            'Holdings comparison is unavailable: one or more sales exceed the FIFO position available at their date.';
    } else {
        try {
            positions = analyzeInvestmentLedger({
                accounts,
                instruments,
                transactions: inScope,
                valuations,
                ...(input.corporateActions === undefined
                    ? {}
                    : { corporateActions: input.corporateActions }),
                asOfDate: asOf,
            });
        } catch (error) {
            // A valuation or transaction the FIFO projection cannot accept
            // makes holdings unavailable; the report says so and still
            // carries the cash comparison instead of failing outright.
            positionsAvailable = false;
            positionsUnavailableReason = `Holdings comparison is unavailable: the FIFO projection rejected the input (${error instanceof Error ? error.message : String(error)}).`;
            positions = [];
        }
    }

    const holdingComparisons: LedgerReconciliationHoldingComparison[] = [];
    if (positionsAvailable) {
        const positionByKey = new Map(
            positions.map(
                (position) =>
                    [holdingKey(position.accountId, position.instrumentId), position] as const,
            ),
        );
        const allKeys = [...new Set([...positionByKey.keys(), ...usableHoldings.keys()])].sort();
        for (const key of allKeys) {
            const { accountId, instrumentId } = parseHoldingKey(key);
            const position = positionByKey.get(key);
            const expected = usableHoldings.get(key);
            if (position !== undefined && expected === undefined) {
                findings.push({
                    kind: 'missing-expected-holding',
                    category: 'mismatch',
                    reason: `Ledger position for account "${accountId}" and instrument "${instrumentId}" (quantity ${String(position.quantity)}) has no expected holding; the projection does not account for it.`,
                    accountId,
                    instrumentId,
                    currency: position.currency,
                    transactionIds: inScope
                        .filter(
                            (transaction) =>
                                transaction.accountId === accountId &&
                                transaction.instrumentId === instrumentId,
                        )
                        .map((transaction) => transaction.id.toString())
                        .sort(),
                    actualQuantity: position.quantity,
                    actualPaise: Math.round(position.costBasis.amount * 100),
                });
                holdingComparisons.push({
                    accountId,
                    instrumentId,
                    currency: position.currency,
                    ledgerQuantity: position.quantity,
                    expectedQuantity: 0,
                    ledgerCostBasisPaise: Math.round(position.costBasis.amount * 100),
                    expectedCostBasisPaise: null,
                    status: 'missing-expected',
                });
                continue;
            }
            if (position === undefined && expected !== undefined) {
                if (Math.abs(expected.quantity) <= QUANTITY_TOLERANCE) {
                    holdingComparisons.push({
                        accountId,
                        instrumentId,
                        currency: expected.currency,
                        ledgerQuantity: 0,
                        expectedQuantity: expected.quantity,
                        ledgerCostBasisPaise: 0,
                        expectedCostBasisPaise: expected.costBasisPaise ?? null,
                        status: 'matched',
                    });
                    continue;
                }
                findings.push({
                    kind: 'unexpected-expected-holding',
                    category: 'mismatch',
                    reason: `Expected holding for account "${accountId}" and instrument "${instrumentId}" (quantity ${String(expected.quantity)}) has no ledger position.`,
                    accountId,
                    instrumentId,
                    currency: expected.currency,
                    transactionIds: [],
                    expectedQuantity: expected.quantity,
                    ...(expected.costBasisPaise === undefined
                        ? {}
                        : { expectedPaise: expected.costBasisPaise }),
                });
                holdingComparisons.push({
                    accountId,
                    instrumentId,
                    currency: expected.currency,
                    ledgerQuantity: 0,
                    expectedQuantity: expected.quantity,
                    ledgerCostBasisPaise: 0,
                    expectedCostBasisPaise: expected.costBasisPaise ?? null,
                    status: 'unexpected-expected',
                });
                continue;
            }
            if (position !== undefined && expected !== undefined) {
                const ledgerCostBasisPaise = Math.round(position.costBasis.amount * 100);
                const quantityMatches =
                    Math.abs(position.quantity - expected.quantity) <= QUANTITY_TOLERANCE;
                const costBasisMatches =
                    expected.costBasisPaise === undefined ||
                    Math.abs(ledgerCostBasisPaise - expected.costBasisPaise) <=
                        COST_BASIS_TOLERANCE_PAISE;
                if (!quantityMatches) {
                    findings.push({
                        kind: 'quantity-mismatch',
                        category: 'mismatch',
                        reason: `Holding for account "${accountId}" and instrument "${instrumentId}": ledger FIFO quantity is ${String(position.quantity)} but the projection expects ${String(expected.quantity)}.`,
                        accountId,
                        instrumentId,
                        currency: position.currency,
                        transactionIds: [],
                        expectedQuantity: expected.quantity,
                        actualQuantity: position.quantity,
                    });
                }
                if (!costBasisMatches) {
                    findings.push({
                        kind: 'cost-basis-mismatch',
                        category: 'mismatch',
                        reason: `Holding for account "${accountId}" and instrument "${instrumentId}": ledger FIFO cost basis is ${String(ledgerCostBasisPaise)} paise but the projection expects ${String(expected.costBasisPaise)} paise.`,
                        accountId,
                        instrumentId,
                        currency: position.currency,
                        transactionIds: [],
                        expectedPaise: expected.costBasisPaise,
                        actualPaise: ledgerCostBasisPaise,
                    });
                }
                holdingComparisons.push({
                    accountId,
                    instrumentId,
                    currency: position.currency,
                    ledgerQuantity: position.quantity,
                    expectedQuantity: expected.quantity,
                    ledgerCostBasisPaise,
                    expectedCostBasisPaise: expected.costBasisPaise ?? null,
                    status: quantityMatches && costBasisMatches ? 'matched' : 'mismatch',
                });
            }
        }
    }

    const sortedFindings = [...findings].sort(
        (left, right) =>
            categoryRank(left.category) - categoryRank(right.category) ||
            left.kind.localeCompare(right.kind) ||
            (left.accountId ?? '').localeCompare(right.accountId ?? '') ||
            (left.instrumentId ?? '').localeCompare(right.instrumentId ?? '') ||
            left.reason.localeCompare(right.reason),
    );
    const mismatchCount = sortedFindings.filter(
        (finding) => finding.category === 'mismatch',
    ).length;
    const unmatchedCount = sortedFindings.filter(
        (finding) => finding.category === 'unmatched',
    ).length;
    const ambiguousCount = sortedFindings.filter(
        (finding) => finding.category === 'ambiguous',
    ).length;

    const report: InvestmentLedgerReconciliationReportData = {
        schemaVersion: 1,
        sourceName,
        asOf: asOf.toISOString(),
        generatedAt: generatedAt.toISOString(),
        status:
            sortedFindings.length === 0 && positionsAvailable ? 'reconciled' : 'differences-found',
        transactionCount: transactions.length,
        inScopeTransactionCount: inScope.length,
        excludedAfterAsOfCount: excludedAfterAsOf.length,
        positionCount: positions.length,
        positionsAvailable,
        ...(positionsUnavailableReason === undefined ? {} : { positionsUnavailableReason }),
        expectedHoldingCount: expectedHoldings.length,
        expectedCashCount: expectedCash.length,
        mismatchCount,
        unmatchedCount,
        ambiguousCount,
        findingCount: sortedFindings.length,
        ...((input.corporateActions ?? []).some(
            (action) =>
                action.kind === 'bonus' &&
                action.date.getTime() <= asOf.getTime() &&
                action.recordedAt.getTime() <= asOf.getTime(),
        )
            ? { disclosures: [BONUS_ZERO_COST_BASIS_DISCLOSURE] }
            : {}),
        holdings: holdingComparisons,
        cash: cashComparisons,
        findings: sortedFindings,
    };
    validateInvestmentLedgerReconciliationReport(report);
    return report;
}

/**
 * Renders a self-contained, script-free HTML report. All dynamic text is
 * HTML-escaped. No remote assets, scripts or tracking; it opens offline.
 * The report states explicitly that nothing was corrected.
 */
export function renderInvestmentLedgerReconciliationReportHtml(
    report: InvestmentLedgerReconciliationReportData,
): string {
    validateInvestmentLedgerReconciliationReport(report);

    const statusBanner =
        report.status === 'reconciled'
            ? '<p class="status clean">Reconciled. Every ledger position and cash projection matched its expected value at the stated cutoff, with no unmatched or ambiguous entries.</p>'
            : '<p class="status problem">Differences found — nothing was corrected. Resolve each finding below by hand; a correction, if warranted, is a new ledger event, never an edit to an existing one.</p>';

    const findingsRows =
        report.findings.length === 0
            ? '<p class="empty-state">No findings.</p>'
            : `<table>
                <caption>Findings, mismatches first</caption>
                <thead>
                    <tr>
                        <th scope="col">Kind</th>
                        <th scope="col">Category</th>
                        <th scope="col">Reason</th>
                        <th scope="col">Transactions</th>
                    </tr>
                </thead>
                <tbody>
                    ${report.findings
                        .map(
                            (finding) => `<tr>
                        <th scope="row">${escapeHtml(finding.kind)}</th>
                        <td>${escapeHtml(finding.category)}</td>
                        <td>${escapeHtml(finding.reason)}</td>
                        <td>${finding.transactionIds.map((id) => escapeHtml(id)).join('<br>') || '—'}</td>
                    </tr>`,
                        )
                        .join('')}
                </tbody>
            </table>`;

    const holdingsRows =
        report.holdings.length === 0
            ? '<p class="empty-state">No holdings compared.</p>'
            : `<table>
                <caption>Holdings comparison (FIFO ledger vs projection)</caption>
                <thead>
                    <tr>
                        <th scope="col">Account</th>
                        <th scope="col">Instrument</th>
                        <th scope="col" class="numeric">Ledger qty</th>
                        <th scope="col" class="numeric">Expected qty</th>
                        <th scope="col" class="numeric">Ledger cost (paise)</th>
                        <th scope="col" class="numeric">Expected cost (paise)</th>
                        <th scope="col">Status</th>
                    </tr>
                </thead>
                <tbody>
                    ${report.holdings
                        .map(
                            (holding) => `<tr>
                        <td>${escapeHtml(holding.accountId)}</td>
                        <td>${escapeHtml(holding.instrumentId)}</td>
                        <td class="numeric">${String(holding.ledgerQuantity)}</td>
                        <td class="numeric">${String(holding.expectedQuantity)}</td>
                        <td class="numeric">${String(holding.ledgerCostBasisPaise)}</td>
                        <td class="numeric">${holding.expectedCostBasisPaise === null ? '—' : String(holding.expectedCostBasisPaise)}</td>
                        <td>${escapeHtml(holding.status)}</td>
                    </tr>`,
                        )
                        .join('')}
                </tbody>
            </table>`;

    const cashRows =
        report.cash.length === 0
            ? '<p class="empty-state">No cash compared.</p>'
            : `<table>
                <caption>Cash comparison (opening + ledger cash vs expected balance, paise)</caption>
                <thead>
                    <tr>
                        <th scope="col">Account</th>
                        <th scope="col">Currency</th>
                        <th scope="col" class="numeric">Opening</th>
                        <th scope="col" class="numeric">Ledger cash</th>
                        <th scope="col" class="numeric">Projected</th>
                        <th scope="col" class="numeric">Expected</th>
                        <th scope="col" class="numeric">Difference</th>
                        <th scope="col">Status</th>
                    </tr>
                </thead>
                <tbody>
                    ${report.cash
                        .map(
                            (cash) => `<tr>
                        <td>${escapeHtml(cash.accountId)}</td>
                        <td>${escapeHtml(cash.currency)}</td>
                        <td class="numeric">${String(cash.openingBalancePaise)}</td>
                        <td class="numeric">${String(cash.ledgerCashPaise)}</td>
                        <td class="numeric">${String(cash.projectedBalancePaise)}</td>
                        <td class="numeric">${String(cash.expectedBalancePaise)}</td>
                        <td class="numeric">${String(cash.differencePaise)}</td>
                        <td>${escapeHtml(cash.status)}</td>
                    </tr>`,
                        )
                        .join('')}
                </tbody>
            </table>`;

    return `<!doctype html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Ledger Reconciliation — ${escapeHtml(report.sourceName)}</title>
    <style>
        :root { color-scheme: light; font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
        body { margin: 0; background: #f4f6f8; color: #17202a; line-height: 1.5; }
        main { max-width: 960px; margin: 0 auto; padding: 2rem 1.25rem 3rem; }
        header, section, footer { background: #fff; border: 1px solid #dfe5eb; border-radius: 12px; padding: 1.5rem; margin-bottom: 1.25rem; }
        .eyebrow { color: #526579; font-size: .8rem; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; }
        h1 { margin: .25rem 0 1rem; font-size: clamp(1.7rem, 4vw, 2.4rem); overflow-wrap: anywhere; }
        h2 { margin-top: 0; font-size: 1.25rem; }
        .metadata { display: flex; flex-wrap: wrap; gap: .5rem 2rem; color: #526579; font-size: .9rem; }
        .metrics { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: .75rem; }
        .metric { border: 1px solid #e4e9ef; border-radius: 8px; padding: 1rem; min-width: 0; }
        .metric-label { display: block; color: #526579; font-size: .85rem; }
        .metric-value { display: block; margin-top: .35rem; font-size: clamp(1.15rem, 2.8vw, 1.55rem); font-weight: 700; overflow-wrap: anywhere; }
        .status { border-radius: 8px; padding: 1rem; font-weight: 600; }
        .status.clean { background: #e6f4ea; border: 1px solid #a3d9b1; }
        .status.problem { background: #fce8e6; border: 1px solid #f5a9a2; }
        table { width: 100%; border-collapse: collapse; }
        caption { text-align: left; padding-bottom: .75rem; color: #526579; }
        th, td { border-bottom: 1px solid #e4e9ef; padding: .8rem .5rem; text-align: left; overflow-wrap: anywhere; vertical-align: top; }
        thead th { color: #526579; font-size: .8rem; text-transform: uppercase; letter-spacing: .04em; }
        .numeric { text-align: right; font-variant-numeric: tabular-nums; }
        .empty-state, footer { color: #526579; font-size: .9rem; }
        footer p { margin: .25rem 0; }
        @media print { body { background: #fff; } main { max-width: none; padding: 0; } header, section, footer { break-inside: avoid; border-color: #cfd6de; } }
    </style>
</head>
<body>
    <main>
        <header>
            <p class="eyebrow">PFO OS · Ledger Reconciliation</p>
            <h1 id="report-title">${escapeHtml(report.sourceName)}</h1>
            <div class="metadata">
                <span>As of <time datetime="${escapeHtml(report.asOf)}">${escapeHtml(formatTimestamp(report.asOf))}</time> (UTC)</span>
                <span>Generated <time datetime="${escapeHtml(report.generatedAt)}">${escapeHtml(formatTimestamp(report.generatedAt))}</time> (UTC)</span>
                <span>Status: ${escapeHtml(report.status)}</span>
                <span>Positions available: ${report.positionsAvailable ? 'yes' : 'no'}</span>
            </div>
        </header>
        <section aria-labelledby="summary-heading">
            <h2 id="summary-heading">Result</h2>
            ${statusBanner}
            ${report.positionsUnavailableReason === undefined ? '' : `<p>${escapeHtml(report.positionsUnavailableReason)}</p>`}
            <div class="metrics">
                <div class="metric"><span class="metric-label">Mismatches</span><span class="metric-value">${String(report.mismatchCount)}</span></div>
                <div class="metric"><span class="metric-label">Unmatched</span><span class="metric-value">${String(report.unmatchedCount)}</span></div>
                <div class="metric"><span class="metric-label">Ambiguous</span><span class="metric-value">${String(report.ambiguousCount)}</span></div>
                <div class="metric"><span class="metric-label">Transactions in scope</span><span class="metric-value">${String(report.inScopeTransactionCount)}</span></div>
                <div class="metric"><span class="metric-label">Excluded after as-of</span><span class="metric-value">${String(report.excludedAfterAsOfCount)}</span></div>
            </div>
        </section>
        <section aria-labelledby="findings-heading">
            <h2 id="findings-heading">Findings</h2>
            ${findingsRows}
        </section>
        <section aria-labelledby="holdings-heading">
            <h2 id="holdings-heading">Holdings</h2>
            ${holdingsRows}
        </section>
        <section aria-labelledby="cash-heading">
            <h2 id="cash-heading">Cash</h2>
            ${cashRows}
        </section>
        ${report.disclosures === undefined || report.disclosures.length === 0 ? '' : `<section aria-labelledby="disclosures-heading">
            <h2 id="disclosures-heading">Disclosures</h2>
            <ul>${report.disclosures.map((disclosure) => `<li>${escapeHtml(disclosure)}</li>`).join('')}</ul>
        </section>`}
        <footer>
            <p>This report compares the ledger against caller-supplied projections. It never corrects, balances or rewrites ledger entries; a correction is a new ledger event.</p>
            <p>Money is reported in integer paise. No FX conversion is performed: accounts, instruments, holdings and cash are compared within one currency only.</p>
        </footer>
    </main>
</body>
</html>`;
}

export function validateInvestmentLedgerReconciliationReport(value: unknown): void {
    if (!isRecord(value)) {
        throw new RangeError('Ledger reconciliation report must be an object.');
    }
    const report = value;
    if (report['schemaVersion'] !== 1) {
        throw new RangeError('Unsupported ledger reconciliation report schema version.');
    }
    const sourceName = report['sourceName'];
    if (typeof sourceName !== 'string' || sourceName.trim().length === 0) {
        throw new RangeError('Ledger reconciliation report requires a non-empty sourceName.');
    }
    const asOf = report['asOf'];
    const generatedAt = report['generatedAt'];
    if (typeof asOf !== 'string' || typeof generatedAt !== 'string') {
        throw new RangeError(
            'Ledger reconciliation report asOf and generatedAt must be canonical ISO-8601 UTC timestamps.',
        );
    }
    requireCanonicalTimestampString(asOf, 'Ledger reconciliation report asOf');
    requireCanonicalTimestampString(generatedAt, 'Ledger reconciliation report generatedAt');
    const counts = [
        'transactionCount',
        'inScopeTransactionCount',
        'excludedAfterAsOfCount',
        'positionCount',
        'expectedHoldingCount',
        'expectedCashCount',
        'mismatchCount',
        'unmatchedCount',
        'ambiguousCount',
        'findingCount',
    ] as const;
    for (const key of counts) {
        if (!isNonNegativeInteger(report[key])) {
            throw new RangeError(
                `Ledger reconciliation report ${key} must be a non-negative integer.`,
            );
        }
    }
    const transactionCount = report['transactionCount'] as number;
    const inScopeTransactionCount = report['inScopeTransactionCount'] as number;
    const excludedAfterAsOfCount = report['excludedAfterAsOfCount'] as number;
    if (inScopeTransactionCount + excludedAfterAsOfCount !== transactionCount) {
        throw new RangeError(
            'Ledger reconciliation report in-scope plus excluded transactions must equal the transaction count.',
        );
    }
    const status = report['status'];
    if (status !== 'reconciled' && status !== 'differences-found') {
        throw new RangeError(
            'Ledger reconciliation report status must be reconciled or differences-found.',
        );
    }
    const positionsAvailable = report['positionsAvailable'];
    if (typeof positionsAvailable !== 'boolean') {
        throw new RangeError('Ledger reconciliation report positionsAvailable must be a boolean.');
    }
    const positionsUnavailableReason = report['positionsUnavailableReason'];
    if (
        positionsUnavailableReason !== undefined &&
        (typeof positionsUnavailableReason !== 'string' ||
            positionsUnavailableReason.trim().length === 0)
    ) {
        throw new RangeError(
            'Ledger reconciliation report positionsUnavailableReason must be a non-empty string when present.',
        );
    }
    if (positionsAvailable && positionsUnavailableReason !== undefined) {
        throw new RangeError(
            'Ledger reconciliation report must not carry a positions-unavailable reason when positions are available.',
        );
    }
    if (!positionsAvailable && positionsUnavailableReason === undefined) {
        throw new RangeError(
            'Ledger reconciliation report must explain why positions are unavailable.',
        );
    }
    const disclosures = report['disclosures'];
    if (
        disclosures !== undefined &&
        (!Array.isArray(disclosures) ||
            disclosures.some(
                (disclosure) =>
                    typeof disclosure !== 'string' || disclosure.trim().length === 0,
            ))
    ) {
        throw new RangeError(
            'Ledger reconciliation report disclosures must be an array of non-empty strings when present.',
        );
    }
    const holdings = report['holdings'];
    const cash = report['cash'];
    const findings = report['findings'];
    if (!Array.isArray(holdings) || !Array.isArray(cash) || !Array.isArray(findings)) {
        throw new RangeError(
            'Ledger reconciliation report holdings, cash and findings must be arrays.',
        );
    }
    if (!positionsAvailable && holdings.length !== 0) {
        throw new RangeError(
            'Ledger reconciliation report must not list holdings when positions are unavailable.',
        );
    }
    if (!positionsAvailable && (report['positionCount'] as number) !== 0) {
        throw new RangeError(
            'Ledger reconciliation report positionCount must be zero when positions are unavailable.',
        );
    }
    let mismatchCount = 0;
    let unmatchedCount = 0;
    let ambiguousCount = 0;
    for (const rawFinding of findings as readonly unknown[]) {
        if (!isRecord(rawFinding)) {
            throw new RangeError('Ledger reconciliation report finding must be an object.');
        }
        const kind = rawFinding['kind'];
        if (
            typeof kind !== 'string' ||
            !LEDGER_RECONCILIATION_FINDING_KINDS.includes(kind as LedgerReconciliationFindingKind)
        ) {
            throw new RangeError('Ledger reconciliation report finding has an unsupported kind.');
        }
        const category = rawFinding['category'];
        if (category !== 'mismatch' && category !== 'unmatched' && category !== 'ambiguous') {
            throw new RangeError(
                'Ledger reconciliation report finding category must be mismatch, unmatched or ambiguous.',
            );
        }
        if (kind === 'ambiguous-expected' && category !== 'ambiguous') {
            throw new RangeError('Ambiguous-expected findings must use the ambiguous category.');
        }
        if (kind === 'unmatched-transaction' && category !== 'unmatched') {
            throw new RangeError('Unmatched-transaction findings must use the unmatched category.');
        }
        const reason = rawFinding['reason'];
        if (typeof reason !== 'string' || reason.trim().length === 0) {
            throw new RangeError(
                'Ledger reconciliation report finding requires a non-empty reason.',
            );
        }
        const transactionIds = rawFinding['transactionIds'];
        if (
            !Array.isArray(transactionIds) ||
            !transactionIds.every((id) => typeof id === 'string' && id.trim().length > 0)
        ) {
            throw new RangeError(
                'Ledger reconciliation report finding transactionIds must be an array of non-empty strings.',
            );
        }
        if (category === 'mismatch') {
            mismatchCount += 1;
        } else if (category === 'unmatched') {
            unmatchedCount += 1;
        } else {
            ambiguousCount += 1;
        }
    }
    if (mismatchCount !== (report['mismatchCount'] as number)) {
        throw new RangeError(
            'Ledger reconciliation report mismatchCount must equal the number of mismatch findings.',
        );
    }
    if (unmatchedCount !== (report['unmatchedCount'] as number)) {
        throw new RangeError(
            'Ledger reconciliation report unmatchedCount must equal the number of unmatched findings.',
        );
    }
    if (ambiguousCount !== (report['ambiguousCount'] as number)) {
        throw new RangeError(
            'Ledger reconciliation report ambiguousCount must equal the number of ambiguous findings.',
        );
    }
    if (mismatchCount + unmatchedCount + ambiguousCount !== (report['findingCount'] as number)) {
        throw new RangeError(
            'Ledger reconciliation report findingCount must equal the number of findings.',
        );
    }
    if (
        (report['findingCount'] as number) === 0 &&
        positionsAvailable !== (status === 'reconciled')
    ) {
        throw new RangeError(
            'Ledger reconciliation report status must be reconciled exactly when there are no findings and positions are available.',
        );
    }
    if ((report['findingCount'] as number) > 0 && status !== 'differences-found') {
        throw new RangeError(
            'Ledger reconciliation report status must be differences-found when findings exist.',
        );
    }
    for (const rawHolding of holdings as readonly unknown[]) {
        if (!isRecord(rawHolding)) {
            throw new RangeError('Ledger reconciliation report holding must be an object.');
        }
        const statusValue = rawHolding['status'];
        if (
            statusValue !== 'matched' &&
            statusValue !== 'mismatch' &&
            statusValue !== 'missing-expected' &&
            statusValue !== 'unexpected-expected'
        ) {
            throw new RangeError('Ledger reconciliation report holding has an unsupported status.');
        }
        const ledgerQuantity = rawHolding['ledgerQuantity'];
        const expectedQuantity = rawHolding['expectedQuantity'];
        if (
            typeof ledgerQuantity !== 'number' ||
            !Number.isFinite(ledgerQuantity) ||
            typeof expectedQuantity !== 'number' ||
            !Number.isFinite(expectedQuantity)
        ) {
            throw new RangeError(
                'Ledger reconciliation report holding quantities must be finite numbers.',
            );
        }
    }
    for (const rawCash of cash as readonly unknown[]) {
        if (!isRecord(rawCash)) {
            throw new RangeError('Ledger reconciliation report cash row must be an object.');
        }
        const opening = requireIntegerPaise(rawCash['openingBalancePaise']);
        const ledgerCash = requireIntegerPaise(rawCash['ledgerCashPaise']);
        const projected = requireIntegerPaise(rawCash['projectedBalancePaise']);
        const expected = requireIntegerPaise(rawCash['expectedBalancePaise']);
        const difference = requireIntegerPaise(rawCash['differencePaise']);
        if (opening + ledgerCash !== projected) {
            throw new RangeError(
                'Ledger reconciliation report projected cash must equal opening plus ledger cash.',
            );
        }
        if (projected - expected !== difference) {
            throw new RangeError(
                'Ledger reconciliation report cash difference must equal projected minus expected.',
            );
        }
    }
}

function requireIntegerPaise(value: unknown): number {
    if (typeof value !== 'number' || !Number.isInteger(value)) {
        throw new RangeError('Ledger reconciliation report cash amounts must be integer paise.');
    }
    return value;
}

function isCurrencyText(value: string): value is Currency {
    return (Object.values(Currency) as readonly string[]).includes(value);
}

function validateExpectedHoldings(
    entries: readonly ExpectedLedgerHolding[],
): readonly ExpectedLedgerHolding[] {
    for (const [index, entry] of entries.entries()) {
        if (!isRecord(entry)) {
            throw new RangeError(`Expected holding ${String(index)} must be an object.`);
        }
        if (typeof entry.accountId !== 'string' || entry.accountId.trim().length === 0) {
            throw new RangeError(
                `Expected holding ${String(index)} requires a non-empty accountId.`,
            );
        }
        if (typeof entry.instrumentId !== 'string' || entry.instrumentId.trim().length === 0) {
            throw new RangeError(
                `Expected holding ${String(index)} requires a non-empty instrumentId.`,
            );
        }
        if (
            typeof entry.quantity !== 'number' ||
            !Number.isFinite(entry.quantity) ||
            entry.quantity < 0
        ) {
            throw new RangeError(
                `Expected holding ${String(index)} quantity must be a finite non-negative number.`,
            );
        }
        if (
            entry.costBasisPaise !== undefined &&
            (!Number.isInteger(entry.costBasisPaise) || entry.costBasisPaise < 0)
        ) {
            throw new RangeError(
                `Expected holding ${String(index)} costBasisPaise must be a non-negative integer number of paise.`,
            );
        }
        if (
            typeof entry.currency !== 'string' ||
            !Object.values(Currency).includes(entry.currency)
        ) {
            throw new RangeError(`Expected holding ${String(index)} currency is not supported.`);
        }
    }
    return entries;
}

function validateExpectedCash(
    entries: readonly ExpectedLedgerCash[],
): readonly ExpectedLedgerCash[] {
    for (const [index, entry] of entries.entries()) {
        if (!isRecord(entry)) {
            throw new RangeError(`Expected cash ${String(index)} must be an object.`);
        }
        if (typeof entry.accountId !== 'string' || entry.accountId.trim().length === 0) {
            throw new RangeError(`Expected cash ${String(index)} requires a non-empty accountId.`);
        }
        if (
            typeof entry.currency !== 'string' ||
            !Object.values(Currency).includes(entry.currency)
        ) {
            throw new RangeError(`Expected cash ${String(index)} currency is not supported.`);
        }
        if (
            !Number.isInteger(entry.openingBalancePaise) ||
            !Number.isInteger(entry.expectedBalancePaise)
        ) {
            throw new RangeError(`Expected cash ${String(index)} balances must be integer paise.`);
        }
    }
    return entries;
}

interface OversoldTransaction {
    readonly type: string;
    readonly transactionId: string;
    readonly accountId: string;
    readonly instrumentId: string;
    readonly quantity: number;
    readonly available: number;
}

function findOversoldTransactions(
    inScope: readonly InvestmentTransaction[],
    accountById: ReadonlyMap<string, InvestmentAccount>,
    instrumentById: ReadonlyMap<string, InvestmentInstrument>,
): readonly OversoldTransaction[] {
    const available = new Map<string, number>();
    const oversold: OversoldTransaction[] = [];
    const ordered = inScope
        .map((transaction, index) => ({ transaction, index }))
        .sort(
            (left, right) =>
                left.transaction.date.getTime() - right.transaction.date.getTime() ||
                left.index - right.index,
        );
    for (const { transaction } of ordered) {
        if (
            !accountById.has(transaction.accountId) ||
            !instrumentById.has(transaction.instrumentId)
        ) {
            continue;
        }
        const key = holdingKey(transaction.accountId, transaction.instrumentId);
        const current = available.get(key) ?? 0;
        if (transaction.type === InvestmentTransactionType.Purchase) {
            available.set(key, current + (transaction.quantity ?? 0));
        } else if (
            transaction.type === InvestmentTransactionType.Sale ||
            transaction.type === InvestmentTransactionType.Transfer
        ) {
            const quantity = transaction.quantity ?? 0;
            if (quantity - current > QUANTITY_TOLERANCE) {
                oversold.push({
                    type: transaction.type,
                    transactionId: transaction.id.toString(),
                    accountId: transaction.accountId,
                    instrumentId: transaction.instrumentId,
                    quantity,
                    available: current,
                });
            } else {
                available.set(key, current - quantity);
                if (
                    transaction.type === InvestmentTransactionType.Transfer &&
                    transaction.destinationAccountId !== undefined &&
                    accountById.has(transaction.destinationAccountId)
                ) {
                    const destinationKey = holdingKey(
                        transaction.destinationAccountId,
                        transaction.instrumentId,
                    );
                    available.set(
                        destinationKey,
                        (available.get(destinationKey) ?? 0) + quantity,
                    );
                }
            }
        }
    }
    return oversold;
}

/**
 * Unambiguous composite keys. A separator join (for example
 * `${accountId}\n${instrumentId}`) is ambiguous: account "A" with
 * instrument "B\nC" collides with account "A\nB" and instrument "C"
 * (the F1 composite-key collision class). A JSON array encoding cannot
 * collide; the `parse*Key` helpers are its exact inverses.
 */
function holdingKey(accountId: string, instrumentId: string): string {
    return JSON.stringify([accountId, instrumentId]);
}

function parseHoldingKey(key: string): { accountId: string; instrumentId: string } {
    const parsed: unknown = JSON.parse(key);
    if (
        !Array.isArray(parsed) ||
        parsed.length !== 2 ||
        typeof parsed[0] !== 'string' ||
        typeof parsed[1] !== 'string'
    ) {
        throw new RangeError('Invalid ledger reconciliation holding key.');
    }
    return { accountId: parsed[0], instrumentId: parsed[1] };
}

function cashKey(accountId: string, currency: Currency): string {
    return JSON.stringify([accountId, currency]);
}

function parseCashKey(key: string): { accountId: string; currency: string } {
    const parsed: unknown = JSON.parse(key);
    if (
        !Array.isArray(parsed) ||
        parsed.length !== 2 ||
        typeof parsed[0] !== 'string' ||
        typeof parsed[1] !== 'string'
    ) {
        throw new RangeError('Invalid ledger reconciliation cash key.');
    }
    return { accountId: parsed[0], currency: parsed[1] };
}

function categoryRank(category: LedgerReconciliationFindingCategory): number {
    if (category === 'mismatch') {
        return 0;
    }
    if (category === 'unmatched') {
        return 1;
    }
    return 2;
}

function assertUniqueIds(values: readonly string[], label: string): void {
    if (new Set(values).size !== values.length) {
        throw new RangeError(`Ledger reconciliation contains duplicate ${label} IDs.`);
    }
}

function requireValidDate(value: Date, label: string): Date {
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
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

function requireCanonicalTimestampString(value: string, label: string): void {
    const date = new Date(value);
    if (Number.isNaN(date.getTime()) || date.toISOString() !== value) {
        throw new RangeError(`${label} must be a canonical ISO-8601 UTC timestamp.`);
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonNegativeInteger(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function formatTimestamp(value: string): string {
    return new Intl.DateTimeFormat('en-IN', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'UTC',
    }).format(new Date(value));
}

function escapeHtml(value: string): string {
    return value
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');
}
