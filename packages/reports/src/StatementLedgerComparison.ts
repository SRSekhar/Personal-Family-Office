import { Currency, InvestmentTransactionType, type InvestmentTransaction } from '@pfo/models';

/**
 * Statement-vs-ledger comparison: which statement transactions are
 * missing from the ledger, which ledger transactions have no statement
 * counterpart, and where the two disagree on amount.
 *
 * This is the transaction-level companion to the holdings/cash
 * reconciliation report (`InvestmentLedgerReconciliationReport`).
 * That report compares ledger-derived positions against expected
 * holdings and cash; this comparison answers the question an operator
 * asks first when a statement arrives — "is every row of this
 * statement already in my ledger, for the same amount?" — without
 * needing expected holdings at all.
 *
 * Matching, in priority order, for each statement transaction:
 * 1. External reference (account + reference): the strongest link.
 *    Same reference with a different cash amount in integer paise is
 *    an `amount-mismatch`, with the difference in paise stated; the
 *    same amount is `matched`.
 * 2. Exact business fingerprint (account, instrument, type, date,
 *    amount, quantity, unit price, reference): `matched` even when
 *    the statement row carries a different ledger id.
 * 3. Normalized fingerprint (reference differing only by case or
 *    surrounding whitespace): `suspected-match` — reported, never
 *    auto-matched, because the operator must decide whether it is
 *    the same event.
 * 4. Otherwise `missing-from-ledger`: the statement row has no
 *    ledger counterpart. This is the finding a correction proposal
 *    is built from (`LedgerCorrectionProposal` in `@pfo/models`).
 *
 * Ledger transactions inside the comparison window with no statement
 * row at all are `extra-in-ledger`: they may be legitimate (a manual
 * entry, a transaction the statement period excludes) or an error —
 * the report states them, it does not judge them. Ledger
 * transactions outside the window are out of scope and are not
 * reported. All money is integer paise; a statement or ledger amount
 * that is not a whole number of paise is refused, not rounded.
 *
 * Append-only amount corrections (`correctionOfTransactionId`, owner
 * ruling 1C) are netted into their basis transaction before any
 * matching, on both sides: the basis event plus every correction
 * linked to it is one comparison unit, compared at its net paise
 * amount (and, for a Purchase/Sale quantity correction, its net
 * quantity at the basis unit price). Comparing the uncorrected basis
 * instead would report a false `amount-mismatch` for exactly the
 * discrepancy the correction already resolved, and the correction
 * itself as a false `extra-in-ledger` duplicate. The row names the
 * basis transaction and lists the folded correction ids, so the
 * netting is auditable, never silent. A unit whose corrections net
 * it to exactly zero and which has no counterpart on the other side
 * is `netted-to-zero` — reported for audit, not a finding, because
 * the statement correctly omits an event that economically cancels.
 *
 * Correction links are validated fail-closed, mirroring the ledger
 * and lot-engine rules, never guessed: an in-scope correction whose
 * basis is absent from the same side, corrects another correction,
 * or mismatches the basis account, instrument, currency, event date
 * or type (Purchase/Sale quantity corrections excepted) is refused;
 * a trade correction at a different unit price than its basis (a
 * price/cost-basis correction with no approved allocation) and
 * corrections driving the net quantity negative are refused too.
 * Corrections wholly outside the window are out of scope with their
 * basis and are not examined.
 *
 * Schema version 2 carries the correction ids and netted counts.
 * Version 1 did not net corrections and could report false
 * mismatches and extras, so it is refused rather than served as
 * current truth; re-run the comparison to regenerate it.
 *
 * Nothing here mutates a ledger, deletes data, or corrects a record.
 */

export type StatementLedgerComparisonStatus = 'matched' | 'differences-found';

export type StatementLedgerComparisonRowKind =
    | 'matched'
    | 'missing-from-ledger'
    | 'extra-in-ledger'
    | 'amount-mismatch'
    | 'suspected-match'
    | 'netted-to-zero';

export interface StatementLedgerComparisonRow {
    readonly kind: StatementLedgerComparisonRowKind;
    /** Basis statement transaction; corrections folded into it are listed separately. */
    readonly statementTransactionId?: string;
    /** Basis ledger transaction; corrections folded into it are listed separately. */
    readonly ledgerTransactionId?: string;
    /** Correction transactions netted into the statement basis, when any. */
    readonly statementCorrectionTransactionIds?: readonly string[];
    /** Correction transactions netted into the ledger basis, when any. */
    readonly ledgerCorrectionTransactionIds?: readonly string[];
    readonly accountId: string;
    readonly instrumentId: string;
    readonly currency: Currency;
    /** Net statement cash amount in integer paise, when a statement row is involved. */
    readonly statementPaise?: number;
    /** Net ledger cash amount in integer paise, when a ledger transaction is involved. */
    readonly ledgerPaise?: number;
    /** `statementPaise - ledgerPaise`; present exactly for amount mismatches. */
    readonly differencePaise?: number;
    readonly reason: string;
}

export interface StatementLedgerComparisonInput {
    /** Mapped statement transactions (already ledger-shaped candidates). */
    readonly statementTransactions: readonly InvestmentTransaction[];
    readonly ledgerTransactions: readonly InvestmentTransaction[];
    /** Inclusive comparison window on transaction date. */
    readonly windowStart: Date;
    readonly windowEnd: Date;
    /** Explicit report timestamp so creation remains reproducible. */
    readonly generatedAt: Date;
    /** Provenance: where the statement and ledger came from. */
    readonly sourceName: string;
}

export interface StatementLedgerComparisonData {
    readonly schemaVersion: 2;
    readonly sourceName: string;
    readonly windowStart: string;
    readonly windowEnd: string;
    readonly generatedAt: string;
    readonly status: StatementLedgerComparisonStatus;
    /** Raw statement transactions, basis rows and folded corrections alike. */
    readonly statementCount: number;
    /** Raw in-window ledger transactions, basis rows and folded corrections alike. */
    readonly ledgerInScopeCount: number;
    readonly ledgerOutOfScopeCount: number;
    /** Statement correction transactions netted into their basis rows. */
    readonly nettedStatementCorrectionCount: number;
    /** Ledger correction transactions netted into their basis rows. */
    readonly nettedLedgerCorrectionCount: number;
    readonly matchedCount: number;
    readonly missingCount: number;
    readonly extraCount: number;
    readonly amountMismatchCount: number;
    readonly suspectedCount: number;
    /** Units netted to exactly zero with no counterpart; not findings. */
    readonly nettedToZeroCount: number;
    readonly findingCount: number;
    readonly rows: readonly StatementLedgerComparisonRow[];
}

export const STATEMENT_LEDGER_COMPARISON_ROW_KINDS: readonly StatementLedgerComparisonRowKind[] = [
    'matched',
    'missing-from-ledger',
    'extra-in-ledger',
    'amount-mismatch',
    'suspected-match',
    'netted-to-zero',
];

export function compareStatementToLedger(
    input: StatementLedgerComparisonInput,
): StatementLedgerComparisonData {
    const sourceName = requireNonEmptyString(input.sourceName, 'Statement comparison sourceName');
    const windowStart = requireValidDate(input.windowStart, 'Statement comparison windowStart');
    const windowEnd = requireValidDate(input.windowEnd, 'Statement comparison windowEnd');
    const generatedAt = requireValidDate(input.generatedAt, 'Statement comparison generatedAt');
    if (windowStart.getTime() > windowEnd.getTime()) {
        throw new RangeError('Statement comparison windowStart must not be after windowEnd.');
    }
    const statementTransactions = input.statementTransactions;
    const ledgerTransactions = input.ledgerTransactions;
    assertUniqueIds(
        statementTransactions.map((transaction) => transaction.id.toString()),
        'statement transaction',
    );
    assertUniqueIds(
        ledgerTransactions.map((transaction) => transaction.id.toString()),
        'ledger transaction',
    );

    const inWindow = (transaction: InvestmentTransaction): boolean =>
        transaction.date.getTime() >= windowStart.getTime() &&
        transaction.date.getTime() <= windowEnd.getTime();
    for (const transaction of ledgerTransactions) {
        requireValidDate(
            transaction.date,
            `Ledger transaction "${transaction.id.toString()}" date`,
        );
    }
    for (const transaction of statementTransactions) {
        requireValidDate(
            transaction.date,
            `Statement transaction "${transaction.id.toString()}" date`,
        );
        if (!inWindow(transaction)) {
            throw new RangeError(
                `Statement transaction "${transaction.id.toString()}" date is outside the comparison window; narrow the statement or widen the window instead of comparing a partial period.`,
            );
        }
    }

    // Net append-only corrections into their basis transactions first:
    // each unit is compared once, at its net amount, so a resolved
    // discrepancy is neither a false amount-mismatch nor a false
    // extra/missing duplicate. Statement units are all in scope (the
    // window check above refused any row outside it).
    const statementUnits = buildComparisonUnits(statementTransactions, 'Statement', () => true);
    const ledger = buildComparisonUnits(ledgerTransactions, 'Ledger', inWindow);
    const ledgerUnits = ledger.units;
    const ledgerOutOfScopeCount = ledger.outOfScopeCount;
    const ledgerInScopeCount = ledgerUnits.reduce(
        (total, unit) => total + 1 + unit.corrections.length,
        0,
    );

    // One-to-one matching: every ledger unit can satisfy at most one
    // statement unit. Queues (not single entries) keep duplicate
    // ledger transactions visible as extra-in-ledger, and a duplicated
    // statement row cannot re-match an already-consumed ledger entry.
    const ledgerByReference = new Map<string, ComparisonUnit[]>();
    const ledgerByFingerprint = new Map<string, ComparisonUnit[]>();
    const ledgerByNormalizedFingerprint = new Map<string, ComparisonUnit[]>();
    const enqueue = (
        map: Map<string, ComparisonUnit[]>,
        key: string,
        unit: ComparisonUnit,
    ): void => {
        const queue = map.get(key);
        if (queue === undefined) {
            map.set(key, [unit]);
        } else {
            queue.push(unit);
        }
    };
    for (const unit of ledgerUnits) {
        if (unit.basis.externalReference !== undefined) {
            enqueue(
                ledgerByReference,
                externalReferenceKey(unit.basis.accountId, unit.basis.externalReference),
                unit,
            );
        }
        enqueue(ledgerByFingerprint, comparisonUnitFingerprint(unit, false), unit);
        enqueue(ledgerByNormalizedFingerprint, comparisonUnitFingerprint(unit, true), unit);
    }

    const matchedLedgerIds = new Set<string>();
    const takeUnconsumed = (
        map: Map<string, ComparisonUnit[]>,
        key: string,
    ): ComparisonUnit | undefined =>
        map.get(key)?.find((unit) => !matchedLedgerIds.has(unit.basis.id.toString()));
    const rows: StatementLedgerComparisonRow[] = [];
    for (const statement of statementUnits.units) {
        const statementPaise = statement.paise;
        const base = {
            statementTransactionId: statement.basis.id.toString(),
            ...(statement.corrections.length === 0
                ? {}
                : {
                      statementCorrectionTransactionIds: statement.corrections.map((correction) =>
                          correction.id.toString(),
                      ),
                  }),
            accountId: statement.basis.accountId,
            instrumentId: statement.basis.instrumentId,
            currency: statement.basis.currency,
            statementPaise,
        };
        let referenceMismatchReason: string | undefined;
        if (statement.basis.externalReference !== undefined) {
            const existing = takeUnconsumed(
                ledgerByReference,
                externalReferenceKey(statement.basis.accountId, statement.basis.externalReference),
            );
            if (existing !== undefined) {
                if (
                    existing.basis.currency !== statement.basis.currency ||
                    existing.basis.instrumentId !== statement.basis.instrumentId ||
                    existing.basis.type !== statement.basis.type
                ) {
                    // A shared reference is not proof of the same event
                    // when currency, instrument or type disagree; amounts
                    // in different currencies are never compared as paise.
                    referenceMismatchReason =
                        `Statement row shares external reference "${statement.basis.externalReference}" with ledger transaction "${existing.basis.id.toString()}" ` +
                        `but they disagree on currency, instrument or type (${statement.basis.currency}/${statement.basis.instrumentId}/${statement.basis.type} vs ` +
                        `${existing.basis.currency}/${existing.basis.instrumentId}/${existing.basis.type}); it is not auto-matched and needs human review.`;
                } else {
                    const ledgerPaise = existing.paise;
                    matchedLedgerIds.add(existing.basis.id.toString());
                    const ledgerFields = {
                        ledgerTransactionId: existing.basis.id.toString(),
                        ...(existing.corrections.length === 0
                            ? {}
                            : {
                                  ledgerCorrectionTransactionIds: existing.corrections.map(
                                      (correction) => correction.id.toString(),
                                  ),
                              }),
                        ledgerPaise,
                    };
                    if (ledgerPaise === statementPaise) {
                        rows.push({
                            ...base,
                            kind: 'matched',
                            ...ledgerFields,
                            reason: `Statement row matches ledger transaction "${existing.basis.id.toString()}" by external reference "${statement.basis.externalReference}" for the same amount.${nettingNote(statement, existing)}`,
                        });
                    } else {
                        rows.push({
                            ...base,
                            kind: 'amount-mismatch',
                            ...ledgerFields,
                            differencePaise: statementPaise - ledgerPaise,
                            reason: `Statement row and ledger transaction "${existing.basis.id.toString()}" share external reference "${statement.basis.externalReference}" but differ by ${String(statementPaise - ledgerPaise)} paise.${nettingNote(statement, existing)}`,
                        });
                    }
                    continue;
                }
            }
        }
        const byFingerprint = takeUnconsumed(
            ledgerByFingerprint,
            comparisonUnitFingerprint(statement, false),
        );
        if (byFingerprint !== undefined) {
            matchedLedgerIds.add(byFingerprint.basis.id.toString());
            rows.push({
                ...base,
                kind: 'matched',
                ledgerTransactionId: byFingerprint.basis.id.toString(),
                ...(byFingerprint.corrections.length === 0
                    ? {}
                    : {
                          ledgerCorrectionTransactionIds: byFingerprint.corrections.map(
                              (correction) => correction.id.toString(),
                          ),
                      }),
                ledgerPaise: byFingerprint.paise,
                reason: `Statement row matches ledger transaction "${byFingerprint.basis.id.toString()}" on identical account, instrument, type, date, amount, quantity, unit price and external reference.${nettingNote(statement, byFingerprint)}`,
            });
            continue;
        }
        const byNormalized = takeUnconsumed(
            ledgerByNormalizedFingerprint,
            comparisonUnitFingerprint(statement, true),
        );
        if (byNormalized !== undefined) {
            matchedLedgerIds.add(byNormalized.basis.id.toString());
            rows.push({
                ...base,
                kind: 'suspected-match',
                ledgerTransactionId: byNormalized.basis.id.toString(),
                ...(byNormalized.corrections.length === 0
                    ? {}
                    : {
                          ledgerCorrectionTransactionIds: byNormalized.corrections.map(
                              (correction) => correction.id.toString(),
                          ),
                      }),
                ledgerPaise: byNormalized.paise,
                reason: `Statement row looks like ledger transaction "${byNormalized.basis.id.toString()}" but the external reference differs only by case or surrounding whitespace; confirm by hand before treating it as the same event.${nettingNote(statement, byNormalized)}`,
            });
            continue;
        }
        if (statementPaise === 0 && statement.corrections.length > 0) {
            rows.push({
                ...base,
                kind: 'netted-to-zero',
                reason:
                    `Statement row nets to exactly zero after correction transaction(s) ${quotedIds(statement.corrections)} and has no ledger counterpart; ` +
                    `an event that economically cancels is not missing from the ledger.` +
                    (referenceMismatchReason === undefined ? '' : ` ${referenceMismatchReason}`),
            });
            continue;
        }
        rows.push({
            ...base,
            kind: 'missing-from-ledger',
            reason:
                (referenceMismatchReason ??
                    `Statement row has no matching ledger transaction by external reference or business fields; it is missing from the ledger.`) +
                nettingNote(statement, undefined),
        });
    }

    for (const unit of ledgerUnits) {
        if (matchedLedgerIds.has(unit.basis.id.toString())) {
            continue;
        }
        const ledgerFields = {
            ledgerTransactionId: unit.basis.id.toString(),
            ...(unit.corrections.length === 0
                ? {}
                : {
                      ledgerCorrectionTransactionIds: unit.corrections.map((correction) =>
                          correction.id.toString(),
                      ),
                  }),
            accountId: unit.basis.accountId,
            instrumentId: unit.basis.instrumentId,
            currency: unit.basis.currency,
            ledgerPaise: unit.paise,
        };
        if (unit.paise === 0 && unit.corrections.length > 0) {
            rows.push({
                ...ledgerFields,
                kind: 'netted-to-zero',
                reason: `Ledger transaction "${unit.basis.id.toString()}" nets to exactly zero after correction transaction(s) ${quotedIds(unit.corrections)} and has no statement row; an event that economically cancels is not extra in the ledger.`,
            });
            continue;
        }
        rows.push({
            ...ledgerFields,
            kind: 'extra-in-ledger',
            reason:
                `Ledger transaction "${unit.basis.id.toString()}" has no statement row in the comparison window.` +
                nettingNote(undefined, unit),
        });
    }

    const matchedCount = rows.filter((row) => row.kind === 'matched').length;
    const missingCount = rows.filter((row) => row.kind === 'missing-from-ledger').length;
    const extraCount = rows.filter((row) => row.kind === 'extra-in-ledger').length;
    const amountMismatchCount = rows.filter((row) => row.kind === 'amount-mismatch').length;
    const suspectedCount = rows.filter((row) => row.kind === 'suspected-match').length;
    const nettedToZeroCount = rows.filter((row) => row.kind === 'netted-to-zero').length;
    const findingCount = missingCount + extraCount + amountMismatchCount + suspectedCount;
    return {
        schemaVersion: 2,
        sourceName,
        windowStart: windowStart.toISOString(),
        windowEnd: windowEnd.toISOString(),
        generatedAt: generatedAt.toISOString(),
        status: findingCount === 0 ? 'matched' : 'differences-found',
        statementCount: statementTransactions.length,
        ledgerInScopeCount,
        ledgerOutOfScopeCount,
        nettedStatementCorrectionCount: statementUnits.units.reduce(
            (total, unit) => total + unit.corrections.length,
            0,
        ),
        nettedLedgerCorrectionCount: ledgerUnits.reduce(
            (total, unit) => total + unit.corrections.length,
            0,
        ),
        matchedCount,
        missingCount,
        extraCount,
        amountMismatchCount,
        suspectedCount,
        nettedToZeroCount,
        findingCount,
        rows,
    };
}

/**
 * One basis transaction with every correction linked to it folded in:
 * compared once, at the net paise amount and (for trades) the net
 * quantity. `corrections` keeps input order for the audit listing.
 */
interface ComparisonUnit {
    readonly basis: InvestmentTransaction;
    readonly corrections: readonly InvestmentTransaction[];
    /** Net cash amount in integer paise: basis plus every correction. */
    readonly paise: number;
    /** Net quantity for a trade basis; undefined for non-trade events. */
    readonly quantity: number | undefined;
}

const QUANTITY_TOLERANCE = 1e-10;

function buildComparisonUnits(
    transactions: readonly InvestmentTransaction[],
    label: 'Statement' | 'Ledger',
    inScope: (transaction: InvestmentTransaction) => boolean,
): { readonly units: readonly ComparisonUnit[]; readonly outOfScopeCount: number } {
    const byId = new Map(
        transactions.map((transaction) => [transaction.id.toString(), transaction]),
    );
    const correctionsByBasisId = new Map<string, InvestmentTransaction[]>();
    let outOfScopeCount = 0;
    for (const transaction of transactions) {
        const basisId = transaction.correctionOfTransactionId;
        if (basisId === undefined) {
            continue;
        }
        if (!byId.has(basisId)) {
            if (inScope(transaction)) {
                throw new RangeError(
                    `${label} correction transaction "${transaction.id.toString()}" corrects unknown basis transaction "${basisId}"; ` +
                        `the correction is refused rather than compared as an ordinary transaction. Include its basis in the ${label.toLowerCase()} transactions so the two can be netted.`,
                );
            }
            // Wholly outside the window and its basis absent: out of
            // scope, counted, not examined — like any other
            // out-of-window ledger transaction.
            outOfScopeCount += 1;
            continue;
        }
        const basis = byId.get(basisId) as InvestmentTransaction;
        if (basis.correctionOfTransactionId !== undefined) {
            if (inScope(transaction) || inScope(basis)) {
                throw new RangeError(
                    `${label} correction transaction "${transaction.id.toString()}" corrects another correction "${basisId}"; correct the original basis instead.`,
                );
            }
            outOfScopeCount += 1;
            continue;
        }
        const group = correctionsByBasisId.get(basisId);
        if (group === undefined) {
            correctionsByBasisId.set(basisId, [transaction]);
        } else {
            group.push(transaction);
        }
    }

    const units: ComparisonUnit[] = [];
    for (const basis of transactions) {
        if (basis.correctionOfTransactionId !== undefined) {
            continue;
        }
        const corrections = correctionsByBasisId.get(basis.id.toString()) ?? [];
        if (!inScope(basis) && !corrections.some((correction) => inScope(correction))) {
            outOfScopeCount += 1 + corrections.length;
            continue;
        }
        // The unit touches the window, so every link is validated —
        // including a correction dated outside it, which can only mean
        // the link disagrees with the basis event date.
        let paise = toPaise(basis, label);
        let quantity = basis.quantity;
        for (const correction of corrections) {
            validateCorrectionLink(correction, basis, label);
            paise += toPaise(correction, label);
            if (!Number.isSafeInteger(paise)) {
                throw new RangeError(
                    `${label} transaction "${basis.id.toString()}" net amount after corrections is too large to represent in integer paise.`,
                );
            }
            if (quantity !== undefined && correction.quantity !== undefined) {
                // Holdings delta of the correction, restated in basis
                // terms: an excess-purchase (Sale) correction shrinks a
                // Purchase basis and grows a Sale basis back, and vice
                // versa — the same folding the lot engines apply.
                const holdingsDelta =
                    correction.type === InvestmentTransactionType.Purchase
                        ? correction.quantity
                        : -correction.quantity;
                quantity +=
                    basis.type === InvestmentTransactionType.Purchase
                        ? holdingsDelta
                        : -holdingsDelta;
            }
        }
        if (quantity !== undefined) {
            if (quantity < -QUANTITY_TOLERANCE) {
                throw new RangeError(
                    `${label} correction transaction(s) ${quotedIds(corrections)} drive basis transaction "${basis.id.toString()}" to a negative net quantity ${String(quantity)}; refused rather than inventing a position.`,
                );
            }
            // Snap float dust (0.3 - 0.1) onto the same grid the
            // statement quantity is read on, so fingerprint matching
            // compares the economic quantity, not binary residue.
            quantity = Math.round(Math.max(quantity, 0) * 1e10) / 1e10;
        }
        units.push({ basis, corrections, paise, quantity });
    }
    return { units, outOfScopeCount };
}

function validateCorrectionLink(
    correction: InvestmentTransaction,
    basis: InvestmentTransaction,
    label: 'Statement' | 'Ledger',
): void {
    const correctionId = correction.id.toString();
    const basisId = basis.id.toString();
    if (basis.correctionOfTransactionId !== undefined) {
        throw new RangeError(
            `${label} correction transaction "${correctionId}" corrects another correction "${basisId}"; correct the original basis instead.`,
        );
    }
    const isTrade = (transaction: InvestmentTransaction): boolean =>
        transaction.type === InvestmentTransactionType.Purchase ||
        transaction.type === InvestmentTransactionType.Sale;
    const tradePair = isTrade(basis) && isTrade(correction);
    if (
        correction.accountId !== basis.accountId ||
        correction.instrumentId !== basis.instrumentId ||
        correction.currency !== basis.currency ||
        correction.date.getTime() !== basis.date.getTime() ||
        (!tradePair && correction.type !== basis.type)
    ) {
        throw new RangeError(
            `${label} correction transaction "${correctionId}" correction link to "${basisId}" must match the basis account, instrument, currency, event date and type (Purchase/Sale quantity corrections excepted); the correction is refused rather than netted on a guess.`,
        );
    }
    if (tradePair) {
        const basisPrice = basis.unitPrice?.amount;
        const correctionPrice = correction.unitPrice?.amount;
        if (
            basisPrice === undefined ||
            correctionPrice === undefined ||
            Math.abs(correctionPrice - basisPrice) > 1e-9
        ) {
            throw new RangeError(
                `${label} correction transaction "${correctionId}" unit price differs from basis "${basisId}": a unit-price/cost-basis correction has no approved allocation and remains flag-for-review, so it is not netted.`,
            );
        }
    }
}

/**
 * Business fingerprint of a netted unit: the basis identity fields
 * with the net paise amount and net quantity in place of the raw
 * basis amount and quantity. Amounts enter as integer paise, never
 * as binary floats, so a netted amount fingerprints exactly like a
 * statement amount for the same paise value.
 */
function comparisonUnitFingerprint(unit: ComparisonUnit, normalizedReference: boolean): string {
    const basis = unit.basis;
    return JSON.stringify([
        basis.accountId,
        basis.instrumentId,
        basis.type,
        basis.date.toISOString(),
        basis.currency,
        unit.paise,
        unit.quantity === undefined ? null : Math.round(unit.quantity * 1e10) / 1e10,
        basis.unitPrice === undefined ? null : basis.unitPrice.amount,
        basis.externalReference === undefined
            ? null
            : normalizedReference
              ? basis.externalReference.trim().toLowerCase()
              : basis.externalReference,
        basis.destinationAccountId ?? null,
    ]);
}

function quotedIds(transactions: readonly InvestmentTransaction[]): string {
    return transactions.map((transaction) => `"${transaction.id.toString()}"`).join(', ');
}

function nettingNote(
    statement: ComparisonUnit | undefined,
    ledger: ComparisonUnit | undefined,
): string {
    const notes: string[] = [];
    if (statement !== undefined && statement.corrections.length > 0) {
        notes.push(
            `Statement amount is net of correction transaction(s) ${quotedIds(statement.corrections)} folded into basis "${statement.basis.id.toString()}".`,
        );
    }
    if (ledger !== undefined && ledger.corrections.length > 0) {
        notes.push(
            `Ledger amount is net of correction transaction(s) ${quotedIds(ledger.corrections)} folded into basis "${ledger.basis.id.toString()}".`,
        );
    }
    return notes.length === 0 ? '' : ` ${notes.join(' ')}`;
}

export function validateStatementLedgerComparison(value: unknown): void {
    if (!isRecord(value)) {
        throw new RangeError('Statement ledger comparison must be an object.');
    }
    const unknownKeys = Object.keys(value).filter(
        (key) =>
            ![
                'schemaVersion',
                'sourceName',
                'windowStart',
                'windowEnd',
                'generatedAt',
                'status',
                'statementCount',
                'ledgerInScopeCount',
                'ledgerOutOfScopeCount',
                'nettedStatementCorrectionCount',
                'nettedLedgerCorrectionCount',
                'matchedCount',
                'missingCount',
                'extraCount',
                'amountMismatchCount',
                'suspectedCount',
                'nettedToZeroCount',
                'findingCount',
                'rows',
            ].includes(key),
    );
    if (unknownKeys.length > 0) {
        throw new RangeError(
            `Statement ledger comparison has unknown field(s): ${unknownKeys.sort().join(', ')}.`,
        );
    }
    if (value['schemaVersion'] !== 2) {
        throw new RangeError(
            'Statement ledger comparison schemaVersion must be 2 (corrections netted into their basis); version 1 compared the uncorrected basis and could report false amount mismatches and extras, so it is refused — re-run the comparison.',
        );
    }
    requireNonEmptyString(value['sourceName'], 'Statement comparison sourceName');
    requireCanonicalTimestampString(value['windowStart'], 'Statement comparison windowStart');
    requireCanonicalTimestampString(value['windowEnd'], 'Statement comparison windowEnd');
    requireCanonicalTimestampString(value['generatedAt'], 'Statement comparison generatedAt');
    if (
        new Date(value['windowStart'] as string).getTime() >
        new Date(value['windowEnd'] as string).getTime()
    ) {
        throw new RangeError('Statement comparison windowStart must not be after windowEnd.');
    }
    if (value['status'] !== 'matched' && value['status'] !== 'differences-found') {
        throw new RangeError('Statement comparison status must be matched or differences-found.');
    }
    const counts: ReadonlyArray<readonly [string, unknown]> = [
        ['statementCount', value['statementCount']],
        ['ledgerInScopeCount', value['ledgerInScopeCount']],
        ['ledgerOutOfScopeCount', value['ledgerOutOfScopeCount']],
        ['nettedStatementCorrectionCount', value['nettedStatementCorrectionCount']],
        ['nettedLedgerCorrectionCount', value['nettedLedgerCorrectionCount']],
        ['matchedCount', value['matchedCount']],
        ['missingCount', value['missingCount']],
        ['extraCount', value['extraCount']],
        ['amountMismatchCount', value['amountMismatchCount']],
        ['suspectedCount', value['suspectedCount']],
        ['nettedToZeroCount', value['nettedToZeroCount']],
        ['findingCount', value['findingCount']],
    ];
    for (const [key, count] of counts) {
        if (!isNonNegativeInteger(count)) {
            throw new RangeError(`Statement comparison ${key} must be a non-negative integer.`);
        }
    }
    const rows = value['rows'];
    if (!Array.isArray(rows)) {
        throw new RangeError('Statement comparison rows must be an array.');
    }
    let matched = 0;
    let missing = 0;
    let extra = 0;
    let amountMismatch = 0;
    let suspected = 0;
    let nettedToZero = 0;
    let nettedStatementCorrections = 0;
    let nettedLedgerCorrections = 0;
    let statementRowCount = 0;
    let ledgerRowCount = 0;
    // One-to-one: each statement transaction and each ledger
    // transaction — basis or folded correction — appears in at most
    // one row, so a duplicated statement row can never be hidden by
    // re-matching the same ledger transaction, and no correction can
    // be netted into two bases at once.
    const statementIds = new Set<string>();
    const ledgerIds = new Set<string>();
    const statementBasisIds = new Set<string>();
    const ledgerBasisIds = new Set<string>();
    for (const [index, rawRow] of (rows as readonly unknown[]).entries()) {
        if (!isRecord(rawRow)) {
            throw new RangeError(`Statement comparison row ${String(index)} must be an object.`);
        }
        const rowUnknown = Object.keys(rawRow).filter(
            (key) =>
                ![
                    'kind',
                    'statementTransactionId',
                    'ledgerTransactionId',
                    'statementCorrectionTransactionIds',
                    'ledgerCorrectionTransactionIds',
                    'accountId',
                    'instrumentId',
                    'currency',
                    'statementPaise',
                    'ledgerPaise',
                    'differencePaise',
                    'reason',
                ].includes(key),
        );
        if (rowUnknown.length > 0) {
            throw new RangeError(
                `Statement comparison row ${String(index)} has unknown field(s): ${rowUnknown.sort().join(', ')}.`,
            );
        }
        const kind = rawRow['kind'];
        if (
            typeof kind !== 'string' ||
            !(STATEMENT_LEDGER_COMPARISON_ROW_KINDS as readonly string[]).includes(kind)
        ) {
            throw new RangeError(
                `Statement comparison row ${String(index)} has an unsupported kind.`,
            );
        }
        requireNonEmptyString(
            rawRow['accountId'],
            `Statement comparison row ${String(index)} accountId`,
        );
        requireNonEmptyString(
            rawRow['instrumentId'],
            `Statement comparison row ${String(index)} instrumentId`,
        );
        requireNonEmptyString(rawRow['reason'], `Statement comparison row ${String(index)} reason`);
        const statementId = rawRow['statementTransactionId'];
        const ledgerId = rawRow['ledgerTransactionId'];
        if (
            statementId !== undefined &&
            (typeof statementId !== 'string' || statementId.trim() === '')
        ) {
            throw new RangeError(
                `Statement comparison row ${String(index)} statementTransactionId must be non-empty when present.`,
            );
        }
        if (ledgerId !== undefined && (typeof ledgerId !== 'string' || ledgerId.trim() === '')) {
            throw new RangeError(
                `Statement comparison row ${String(index)} ledgerTransactionId must be non-empty when present.`,
            );
        }
        if (typeof rawRow['currency'] !== 'string' || !isCurrencyText(rawRow['currency'])) {
            throw new RangeError(
                `Statement comparison row ${String(index)} currency must be a supported currency; amounts are never shown without their currency.`,
            );
        }
        for (const key of ['statementPaise', 'ledgerPaise', 'differencePaise'] as const) {
            const amount = rawRow[key];
            if (amount !== undefined && !Number.isSafeInteger(amount)) {
                throw new RangeError(
                    `Statement comparison row ${String(index)} ${key} must be an integer number of paise when present.`,
                );
            }
        }
        const statementCorrectionIds = correctionIds(
            rawRow['statementCorrectionTransactionIds'],
            index,
            'statementCorrectionTransactionIds',
        );
        const ledgerCorrectionIds = correctionIds(
            rawRow['ledgerCorrectionTransactionIds'],
            index,
            'ledgerCorrectionTransactionIds',
        );
        if (statementId !== undefined && statementCorrectionIds.includes(statementId)) {
            throw new RangeError(
                `Statement comparison row ${String(index)} lists its statement basis transaction as its own correction.`,
            );
        }
        if (ledgerId !== undefined && ledgerCorrectionIds.includes(ledgerId)) {
            throw new RangeError(
                `Statement comparison row ${String(index)} lists its ledger basis transaction as its own correction.`,
            );
        }
        const recordStatement = (): void => {
            statementRowCount += 1;
            statementBasisIds.add(statementId as string);
            statementIds.add(statementId as string);
            for (const id of statementCorrectionIds) {
                statementIds.add(id);
            }
            nettedStatementCorrections += statementCorrectionIds.length;
        };
        const recordLedger = (): void => {
            ledgerRowCount += 1;
            ledgerBasisIds.add(ledgerId as string);
            ledgerIds.add(ledgerId as string);
            for (const id of ledgerCorrectionIds) {
                ledgerIds.add(id);
            }
            nettedLedgerCorrections += ledgerCorrectionIds.length;
        };
        if (kind === 'matched') {
            if (statementId === undefined || ledgerId === undefined) {
                throw new RangeError(
                    `Statement comparison row ${String(index)}: a matched row names both the statement and the ledger transaction.`,
                );
            }
            if (
                rawRow['statementPaise'] === undefined ||
                rawRow['ledgerPaise'] === undefined ||
                rawRow['statementPaise'] !== rawRow['ledgerPaise'] ||
                rawRow['differencePaise'] !== undefined
            ) {
                throw new RangeError(
                    `Statement comparison row ${String(index)}: a matched row carries equal statement and ledger paise amounts and no difference.`,
                );
            }
            matched += 1;
            recordStatement();
            recordLedger();
        } else if (kind === 'missing-from-ledger') {
            if (
                statementId === undefined ||
                ledgerId !== undefined ||
                ledgerCorrectionIds.length > 0
            ) {
                throw new RangeError(
                    `Statement comparison row ${String(index)}: a missing-from-ledger row names only the statement transaction.`,
                );
            }
            if (
                rawRow['statementPaise'] === undefined ||
                rawRow['statementPaise'] === 0 ||
                rawRow['ledgerPaise'] !== undefined ||
                rawRow['differencePaise'] !== undefined
            ) {
                throw new RangeError(
                    `Statement comparison row ${String(index)}: a missing-from-ledger row carries only the non-zero net statement paise amount; a unit netted to zero is netted-to-zero, not missing.`,
                );
            }
            missing += 1;
            recordStatement();
        } else if (kind === 'extra-in-ledger') {
            if (
                statementId !== undefined ||
                ledgerId === undefined ||
                statementCorrectionIds.length > 0
            ) {
                throw new RangeError(
                    `Statement comparison row ${String(index)}: an extra-in-ledger row names only the ledger transaction.`,
                );
            }
            if (
                rawRow['ledgerPaise'] === undefined ||
                rawRow['ledgerPaise'] === 0 ||
                rawRow['statementPaise'] !== undefined ||
                rawRow['differencePaise'] !== undefined
            ) {
                throw new RangeError(
                    `Statement comparison row ${String(index)}: an extra-in-ledger row carries only the non-zero net ledger paise amount; a unit netted to zero is netted-to-zero, not extra.`,
                );
            }
            extra += 1;
            recordLedger();
        } else if (kind === 'amount-mismatch') {
            if (statementId === undefined || ledgerId === undefined) {
                throw new RangeError(
                    `Statement comparison row ${String(index)}: an amount-mismatch row names both transactions.`,
                );
            }
            if (
                rawRow['statementPaise'] === undefined ||
                rawRow['ledgerPaise'] === undefined ||
                rawRow['differencePaise'] === undefined ||
                (rawRow['differencePaise'] as number) !==
                    (rawRow['statementPaise'] as number) - (rawRow['ledgerPaise'] as number) ||
                rawRow['differencePaise'] === 0
            ) {
                throw new RangeError(
                    `Statement comparison row ${String(index)}: an amount-mismatch row carries both paise amounts and their non-zero difference.`,
                );
            }
            amountMismatch += 1;
            recordStatement();
            recordLedger();
        } else if (kind === 'netted-to-zero') {
            const statementSide = statementId !== undefined;
            const ledgerSide = ledgerId !== undefined;
            if (statementSide === ledgerSide) {
                throw new RangeError(
                    `Statement comparison row ${String(index)}: a netted-to-zero row names exactly one side's basis transaction.`,
                );
            }
            if (statementSide) {
                if (
                    rawRow['statementPaise'] !== 0 ||
                    rawRow['ledgerPaise'] !== undefined ||
                    rawRow['differencePaise'] !== undefined ||
                    ledgerCorrectionIds.length > 0 ||
                    statementCorrectionIds.length === 0
                ) {
                    throw new RangeError(
                        `Statement comparison row ${String(index)}: a statement netted-to-zero row carries a zero net statement amount and the correction ids that netted it there.`,
                    );
                }
                recordStatement();
            } else {
                if (
                    rawRow['ledgerPaise'] !== 0 ||
                    rawRow['statementPaise'] !== undefined ||
                    rawRow['differencePaise'] !== undefined ||
                    statementCorrectionIds.length > 0 ||
                    ledgerCorrectionIds.length === 0
                ) {
                    throw new RangeError(
                        `Statement comparison row ${String(index)}: a ledger netted-to-zero row carries a zero net ledger amount and the correction ids that netted it there.`,
                    );
                }
                recordLedger();
            }
            nettedToZero += 1;
        } else {
            if (statementId === undefined || ledgerId === undefined) {
                throw new RangeError(
                    `Statement comparison row ${String(index)}: a suspected-match row names both transactions.`,
                );
            }
            if (
                rawRow['statementPaise'] === undefined ||
                rawRow['ledgerPaise'] === undefined ||
                rawRow['statementPaise'] !== rawRow['ledgerPaise'] ||
                rawRow['differencePaise'] !== undefined
            ) {
                throw new RangeError(
                    `Statement comparison row ${String(index)}: a suspected-match row carries equal statement and ledger paise amounts and no difference.`,
                );
            }
            suspected += 1;
            recordStatement();
            recordLedger();
        }
    }
    if (
        statementBasisIds.size !== statementRowCount ||
        statementIds.size !== statementRowCount + nettedStatementCorrections
    ) {
        throw new RangeError(
            'Statement comparison lists a statement transaction in more than one row.',
        );
    }
    if (
        ledgerBasisIds.size !== ledgerRowCount ||
        ledgerIds.size !== ledgerRowCount + nettedLedgerCorrections
    ) {
        throw new RangeError(
            'Statement comparison lists a ledger transaction in more than one row; matching is one-to-one.',
        );
    }
    const expected: ReadonlyArray<readonly [string, number]> = [
        ['statementCount', statementIds.size],
        ['ledgerInScopeCount', ledgerIds.size],
        ['nettedStatementCorrectionCount', nettedStatementCorrections],
        ['nettedLedgerCorrectionCount', nettedLedgerCorrections],
        ['matchedCount', matched],
        ['missingCount', missing],
        ['extraCount', extra],
        ['amountMismatchCount', amountMismatch],
        ['suspectedCount', suspected],
        ['nettedToZeroCount', nettedToZero],
        ['findingCount', missing + extra + amountMismatch + suspected],
    ];
    for (const [key, count] of expected) {
        if (value[key] !== count) {
            throw new RangeError(`Statement comparison ${key} does not match its rows.`);
        }
    }
    const status = value['status'];
    if ((status === 'matched') !== (missing + extra + amountMismatch + suspected === 0)) {
        throw new RangeError('Statement comparison status does not match its findings.');
    }
}

export function serializeStatementLedgerComparison(data: StatementLedgerComparisonData): string {
    validateStatementLedgerComparison(data);
    return `${JSON.stringify(data, null, 2)}\n`;
}

export function parseStatementLedgerComparison(text: string): StatementLedgerComparisonData {
    let parsed: unknown;
    try {
        parsed = JSON.parse(text) as unknown;
    } catch (error) {
        throw new RangeError(
            `Statement ledger comparison is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
            { cause: error },
        );
    }
    validateStatementLedgerComparison(parsed);
    return parsed as StatementLedgerComparisonData;
}

export function renderStatementLedgerComparisonHtml(data: StatementLedgerComparisonData): string {
    validateStatementLedgerComparison(data);
    const rows = data.rows
        .map(
            (row) =>
                `<tr><td>${escapeHtml(row.kind)}</td><td>${escapeHtml(row.statementTransactionId ?? '—')}</td><td>${escapeHtml(row.statementCorrectionTransactionIds?.join(', ') ?? '—')}</td><td>${escapeHtml(row.ledgerTransactionId ?? '—')}</td><td>${escapeHtml(row.ledgerCorrectionTransactionIds?.join(', ') ?? '—')}</td><td>${escapeHtml(row.accountId)}</td><td>${escapeHtml(row.instrumentId)}</td><td>${escapeHtml(row.currency)}</td><td>${row.statementPaise === undefined ? '—' : formatPaise(row.statementPaise, row.currency)}</td><td>${row.ledgerPaise === undefined ? '—' : formatPaise(row.ledgerPaise, row.currency)}</td><td>${row.differencePaise === undefined ? '—' : formatPaise(row.differencePaise, row.currency)}</td><td>${escapeHtml(row.reason)}</td></tr>`,
        )
        .join('\n');
    return [
        '<section class="statement-ledger-comparison">',
        '<style>.statement-ledger-comparison{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;line-height:1.5}.statement-ledger-comparison .table-wrap{overflow-x:auto}.statement-ledger-comparison table{width:100%;border-collapse:collapse}.statement-ledger-comparison th,.statement-ledger-comparison td{text-align:left;padding:.6rem;border-bottom:1px solid #dfe5eb;vertical-align:top;overflow-wrap:anywhere}.statement-ledger-comparison footer{color:#526579;font-size:.9rem}@media print{.statement-ledger-comparison .table-wrap{overflow:visible}.statement-ledger-comparison table{font-size:9pt}.statement-ledger-comparison thead{display:table-header-group}.statement-ledger-comparison tr{break-inside:avoid}}</style>',
        `<h2>Statement vs ledger comparison — ${escapeHtml(data.sourceName)}</h2>`,
        `<p>Window <time datetime="${escapeHtml(data.windowStart)}">${escapeHtml(data.windowStart)}</time> to <time datetime="${escapeHtml(data.windowEnd)}">${escapeHtml(data.windowEnd)}</time> (UTC) · generated <time datetime="${escapeHtml(data.generatedAt)}">${escapeHtml(data.generatedAt)}</time> (UTC) · status ${escapeHtml(data.status)}</p>`,
        `<p>${String(data.statementCount)} statement rows · ${String(data.ledgerInScopeCount)} ledger transactions in scope · ${String(data.ledgerOutOfScopeCount)} ledger transactions out of scope · ${String(data.matchedCount)} matched · ${String(data.missingCount)} missing from ledger · ${String(data.extraCount)} extra in ledger · ${String(data.amountMismatchCount)} amount mismatches · ${String(data.suspectedCount)} suspected matches · ${String(data.nettedToZeroCount)} netted to zero · ${String(data.nettedStatementCorrectionCount + data.nettedLedgerCorrectionCount)} corrections netted into their basis</p>`,
        '<div class="table-wrap"><table><thead><tr><th>Kind</th><th>Statement transaction</th><th>Statement corrections netted</th><th>Ledger transaction</th><th>Ledger corrections netted</th><th>Account</th><th>Instrument</th><th>Currency</th><th>Statement</th><th>Ledger</th><th>Difference</th><th>Reason</th></tr></thead>',
        `<tbody>${rows}</tbody></table></div>`,
        '<footer><strong>Methodology and limitations</strong><p>Append-only corrections are netted into their basis transaction before matching, so amounts shown are net and the folded correction ids are listed; a unit netted to exactly zero with no counterpart is reported as netted-to-zero, not as a difference. Matching is one-to-one, in priority order: external reference (same account, instrument, type and currency), exact business fingerprint, then normalized-reference suspected match for human review. Amounts are integer minor units (paise for INR) shown in major units with their currency code; no FX conversion is performed and amounts in different currencies are never compared. This comparison never mutates, deletes or corrects ledger records.</p></footer>',
        '</section>',
    ].join('\n');
}

/**
 * Spreadsheet-safe CSV export of a comparison: every text cell is
 * double-quoted and a formula-like value is prefixed with a single
 * quote, mirroring the ledger CSV exporter.
 */
export function renderStatementLedgerComparisonCsv(data: StatementLedgerComparisonData): string {
    validateStatementLedgerComparison(data);
    const quote = (value: string): string => {
        const safe = /^[ \t]*[=+\-@']/.test(value) ? `'${value}` : value;
        return `"${safe.replace(/"/g, '""')}"`;
    };
    const lines: string[] = [
        [
            'kind',
            'statementTransactionId',
            'statementCorrectionTransactionIds',
            'ledgerTransactionId',
            'ledgerCorrectionTransactionIds',
            'accountId',
            'instrumentId',
            'currency',
            'statementPaise',
            'ledgerPaise',
            'differencePaise',
            'reason',
        ].join(','),
    ];
    for (const row of data.rows) {
        lines.push(
            [
                quote(row.kind),
                quote(row.statementTransactionId ?? ''),
                quote(row.statementCorrectionTransactionIds?.join(';') ?? ''),
                quote(row.ledgerTransactionId ?? ''),
                quote(row.ledgerCorrectionTransactionIds?.join(';') ?? ''),
                quote(row.accountId),
                quote(row.instrumentId),
                quote(row.currency),
                row.statementPaise === undefined ? '' : String(row.statementPaise),
                row.ledgerPaise === undefined ? '' : String(row.ledgerPaise),
                row.differencePaise === undefined ? '' : String(row.differencePaise),
                quote(row.reason),
            ].join(','),
        );
    }
    return `${lines.join('\r\n')}\r\n`;
}

function correctionIds(value: unknown, index: number, field: string): readonly string[] {
    if (value === undefined) {
        return [];
    }
    if (
        !Array.isArray(value) ||
        value.length === 0 ||
        value.some((id) => typeof id !== 'string' || id.trim() === '') ||
        new Set(value).size !== value.length
    ) {
        throw new RangeError(
            `Statement comparison row ${String(index)} ${field} must be a non-empty array of unique non-empty correction transaction ids when present.`,
        );
    }
    return value as readonly string[];
}

function toPaise(transaction: InvestmentTransaction, label: string): number {
    const paise = transaction.cashAmount.amount * 100;
    const rounded = Math.round(paise);
    if (Math.abs(paise - rounded) > 1e-6) {
        throw new RangeError(
            `${label} transaction "${transaction.id.toString()}" cash amount is not a whole number of paise.`,
        );
    }
    if (!Number.isSafeInteger(rounded)) {
        throw new RangeError(
            `${label} transaction "${transaction.id.toString()}" cash amount is too large to represent in integer paise.`,
        );
    }
    return rounded;
}

function externalReferenceKey(accountId: string, externalReference: string): string {
    return JSON.stringify([accountId, externalReference]);
}

function formatPaise(paise: number, currency: Currency): string {
    const sign = paise < 0 ? '-' : '';
    const absolute = Math.abs(paise);
    return `${currency} ${sign}${String(Math.floor(absolute / 100))}.${String(absolute % 100).padStart(2, '0')}`;
}

function assertUniqueIds(values: readonly string[], label: string): void {
    if (new Set(values).size !== values.length) {
        throw new RangeError(`Statement comparison has a duplicate ${label} id.`);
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
    return value;
}

function requireCanonicalTimestampString(value: unknown, label: string): void {
    if (typeof value !== 'string') {
        throw new RangeError(`${label} must be a canonical ISO-8601 UTC timestamp.`);
    }
    const date = new Date(value);
    if (!Number.isFinite(date.getTime()) || date.toISOString() !== value) {
        throw new RangeError(`${label} must be a canonical ISO-8601 UTC timestamp.`);
    }
}

function isCurrencyText(value: string): value is Currency {
    return (Object.values(Currency) as readonly string[]).includes(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonNegativeInteger(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function escapeHtml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
