import type { Identifier } from '@pfo/core';

import type { Currency } from '../common/Currency.js';
import { Money } from '../common/Money.js';
import { InvestmentTransaction, type InvestmentTransactionInput } from './InvestmentTransaction.js';
import { InvestmentTransactionType } from './InvestmentTransactionType.js';

/**
 * Duplicate detection for the immutable investment ledger.
 *
 * There is no tolerance anywhere in identity: two transactions are the same
 * business event only when every business field matches exactly. A one-paise
 * difference is a different event. This is deliberate — the 0.01 comparison
 * tolerance in IPM-05 statement reconciliation is for matching external
 * statement rows, not for deciding whether two ledger events are one event.
 *
 * Classifications, strongest first:
 * - `duplicate-id`: the same ledger id appears more than once. A ledger id
 *   is unique by construction; a repeat is always an error.
 * - `duplicate-external-reference`: the same non-empty external reference
 *   appears more than once within one account. Broker/statement references
 *   identify one event; a repeat within an account is always an error.
 *   The same reference in a different account is not a duplicate.
 * - `suspected-identical-fields`: every business field matches (account,
 *   instrument, type, date, currency, cash amount, quantity, unit price and
 *   external reference) but the ids differ and no reference is shared.
 *   This is suspicion, not proof: a household can legitimately buy the same
 *   quantity at the same price on the same day twice. Suspected candidates
 *   are reported and rejected by default on import; accepting one requires
 *   an explicit `reviewedBy` provenance override.
 * - `suspected-near-duplicate`: every business field matches except the
 *   external reference, which differs only by case or surrounding
 *   whitespace (for example `REF-1` vs `ref-1`). Broker re-exports
 *   commonly change reference casing, so an exact-match gate alone would
 *   let the same event through twice. This is suspicion, not proof, and
 *   follows the same default-reject / reviewed-override rule as
 *   `suspected-identical-fields`. A reference that differs by more than
 *   case or whitespace is not a near-duplicate: it may be a distinct
 *   event.
 *
 * A transaction belongs to at most one reported group, assigned by the
 * strongest classification that applies to it, so group counts never
 * double-count a transaction.
 */
export type DuplicateInvestmentTransactionClassification =
    | 'duplicate-id'
    | 'duplicate-external-reference'
    | 'suspected-identical-fields'
    | 'suspected-near-duplicate';

export interface DuplicateInvestmentTransactionGroup {
    readonly classification: DuplicateInvestmentTransactionClassification;
    /** Human-readable reason naming the shared key. */
    readonly reason: string;
    /** Shared key: ledger id, account-scoped external reference, or business fingerprint. */
    readonly fingerprint: string;
    readonly transactionIds: readonly string[];
    readonly transactionCount: number;
}

/**
 * Deterministic fingerprint of a transaction's business fields. The ledger
 * id, recordedAt, cash-account linkage and notes are provenance, not
 * identity, and are excluded: a re-imported row gets a fresh id and a fresh
 * recordedAt but keeps the same fingerprint.
 */
export function investmentTransactionFingerprint(transaction: InvestmentTransaction): string {
    return JSON.stringify([
        transaction.accountId,
        transaction.instrumentId,
        transaction.type,
        transaction.date.toISOString(),
        transaction.currency,
        transaction.cashAmount.amount,
        transaction.quantity ?? null,
        transaction.unitPrice === undefined ? null : transaction.unitPrice.amount,
        transaction.externalReference ?? null,
        // Mission 9 S7: a Transfer's destination is part of its
        // identity — two transfers to different destinations are
        // different events, not suspected duplicates of each other.
        transaction.destinationAccountId ?? null,
    ]);
}

const classificationRank: Record<DuplicateInvestmentTransactionClassification, number> = {
    'duplicate-id': 0,
    'duplicate-external-reference': 1,
    'suspected-identical-fields': 2,
    'suspected-near-duplicate': 3,
};

/**
 * Normalized fingerprint: the business fingerprint with the external
 * reference case-folded (and trimmed, although `InvestmentTransaction`
 * already trims it). Two transactions share a normalized fingerprint
 * exactly when their business fields agree up to reference casing, so a
 * shared normalized fingerprint with different exact fingerprints means
 * the references differ only by case or whitespace. Case-folding is
 * ASCII-safe for broker references and is used only for suspicion, never
 * to declare two events identical.
 */
export function investmentTransactionNormalizedFingerprint(
    transaction: InvestmentTransaction,
): string {
    return JSON.stringify([
        transaction.accountId,
        transaction.instrumentId,
        transaction.type,
        transaction.date.toISOString(),
        transaction.currency,
        transaction.cashAmount.amount,
        transaction.quantity ?? null,
        transaction.unitPrice === undefined ? null : transaction.unitPrice.amount,
        transaction.externalReference === undefined
            ? null
            : transaction.externalReference.trim().toLowerCase(),
        transaction.destinationAccountId ?? null,
    ]);
}

/**
 * Unambiguous composite key for an account-scoped external reference.
 * A plain separator join (for example `${accountId}\n${externalReference}`)
 * is ambiguous: account "A" with reference "B\nC" collides with account
 * "A\nB" with reference "C", because account ids and references are
 * trimmed non-empty strings that may themselves contain newlines. A
 * JSON array encoding cannot collide: two different pairs never encode
 * to the same key. `parseExternalReferenceKey` is its exact inverse.
 */
function externalReferenceKey(accountId: string, externalReference: string): string {
    return JSON.stringify([accountId, externalReference]);
}

function parseExternalReferenceKey(key: string): { accountId: string; reference: string } {
    const parsed: unknown = JSON.parse(key);
    if (
        !Array.isArray(parsed) ||
        parsed.length !== 2 ||
        typeof parsed[0] !== 'string' ||
        typeof parsed[1] !== 'string'
    ) {
        throw new RangeError('Invalid account-scoped external-reference key.');
    }
    return { accountId: parsed[0], reference: parsed[1] };
}

export function detectDuplicateInvestmentTransactions(
    transactions: readonly InvestmentTransaction[],
): readonly DuplicateInvestmentTransactionGroup[] {
    const assigned = new Set<string>();
    const groups: DuplicateInvestmentTransactionGroup[] = [];

    const collect = (
        keyOf: (transaction: InvestmentTransaction) => string | undefined,
        classification: DuplicateInvestmentTransactionClassification,
        reasonOf: (key: string) => string,
    ): void => {
        const byKey = new Map<string, InvestmentTransaction[]>();
        for (const transaction of transactions) {
            const key = keyOf(transaction);
            if (key === undefined) {
                continue;
            }
            const existing = byKey.get(key);
            if (existing === undefined) {
                byKey.set(key, [transaction]);
            } else {
                existing.push(transaction);
            }
        }
        for (const [key, members] of [...byKey.entries()].sort((left, right) =>
            left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0,
        )) {
            const unassigned = members.filter((member) => !assigned.has(member.id.toString()));
            if (unassigned.length < 2) {
                continue;
            }
            for (const member of unassigned) {
                assigned.add(member.id.toString());
            }
            groups.push({
                classification,
                reason: reasonOf(key),
                fingerprint: key,
                transactionIds: unassigned.map((member) => member.id.toString()).sort(),
                transactionCount: unassigned.length,
            });
        }
    };

    collect(
        (transaction) => transaction.id.toString(),
        'duplicate-id',
        (key) => `Ledger id "${key}" appears more than once.`,
    );
    collect(
        (transaction) =>
            transaction.externalReference === undefined
                ? undefined
                : externalReferenceKey(transaction.accountId, transaction.externalReference),
        'duplicate-external-reference',
        (key) => {
            const { accountId, reference } = parseExternalReferenceKey(key);
            return `External reference "${reference}" appears more than once for account "${accountId}".`;
        },
    );
    collect(
        (transaction) => investmentTransactionFingerprint(transaction),
        'suspected-identical-fields',
        () =>
            'Transactions share identical account, instrument, type, date, amount, quantity, unit price and external reference but have different ids.',
    );
    // Near-duplicates: same normalized fingerprint (business fields agree
    // up to reference casing) but different exact fingerprints. Members
    // already assigned to a stronger group are excluded, so a pair whose
    // exact fields already matched is reported once, as identical-fields.
    // Two unassigned members sharing a normalized key necessarily have
    // different exact fingerprints (identical exact fingerprints were
    // grouped by the pass above), so a near group needs at least two
    // distinct exact fingerprints among the unassigned members.
    {
        const byKey = new Map<string, InvestmentTransaction[]>();
        for (const transaction of transactions) {
            const key = investmentTransactionNormalizedFingerprint(transaction);
            const existing = byKey.get(key);
            if (existing === undefined) {
                byKey.set(key, [transaction]);
            } else {
                existing.push(transaction);
            }
        }
        for (const [key, members] of [...byKey.entries()].sort((left, right) =>
            left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0,
        )) {
            const unassigned = members.filter((member) => !assigned.has(member.id.toString()));
            const distinctExactFingerprints = new Set(
                unassigned.map((member) => investmentTransactionFingerprint(member)),
            );
            if (unassigned.length < 2 || distinctExactFingerprints.size < 2) {
                continue;
            }
            for (const member of unassigned) {
                assigned.add(member.id.toString());
            }
            const references = [
                ...new Set(
                    unassigned.map(
                        (member) => member.externalReference ?? '(no external reference)',
                    ),
                ),
            ].sort();
            groups.push({
                classification: 'suspected-near-duplicate',
                reason: `Transactions share identical account, instrument, type, date, amount, quantity and unit price, but their external references differ only by case or surrounding whitespace (${references.map((reference) => `"${reference}"`).join(', ')}).`,
                fingerprint: key,
                transactionIds: unassigned.map((member) => member.id.toString()).sort(),
                transactionCount: unassigned.length,
            });
        }
    }

    return groups.sort(
        (left, right) =>
            classificationRank[left.classification] - classificationRank[right.classification] ||
            (left.fingerprint < right.fingerprint
                ? -1
                : left.fingerprint > right.fingerprint
                  ? 1
                  : 0),
    );
}

function assertNoHardDuplicates(transactions: readonly InvestmentTransaction[]): void {
    const seenIds = new Set<string>();
    for (const transaction of transactions) {
        const id = transaction.id.toString();
        if (seenIds.has(id)) {
            throw new RangeError(`Investment ledger already contains transaction id "${id}".`);
        }
        seenIds.add(id);
    }
    const seenReferences = new Set<string>();
    for (const transaction of transactions) {
        if (transaction.externalReference === undefined) {
            continue;
        }
        const key = externalReferenceKey(transaction.accountId, transaction.externalReference);
        if (seenReferences.has(key)) {
            throw new RangeError(
                `Investment ledger already contains external reference "${transaction.externalReference}" for account "${transaction.accountId}".`,
            );
        }
        seenReferences.add(key);
    }
}

function assertCorrectionLinks(transactions: readonly InvestmentTransaction[]): void {
    const byId = new Map(
        transactions.map((transaction) => [transaction.id.toString(), transaction]),
    );
    for (const transaction of transactions) {
        const basisId = transaction.correctionOfTransactionId;
        if (basisId === undefined) {
            continue;
        }
        const basis = byId.get(basisId);
        if (basis === undefined) {
            throw new RangeError(
                `Investment transaction "${transaction.id.toString()}" corrects unknown basis transaction "${basisId}".`,
            );
        }
        const tradePair =
            (basis.type === InvestmentTransactionType.Purchase ||
                basis.type === InvestmentTransactionType.Sale) &&
            (transaction.type === InvestmentTransactionType.Purchase ||
                transaction.type === InvestmentTransactionType.Sale);
        if (
            transaction.accountId !== basis.accountId ||
            transaction.instrumentId !== basis.instrumentId ||
            transaction.currency !== basis.currency ||
            transaction.date.getTime() !== basis.date.getTime() ||
            (!tradePair && transaction.type !== basis.type)
        ) {
            throw new RangeError(
                `Investment transaction "${transaction.id.toString()}" correction link to "${basisId}" must match the basis account, instrument, currency, event date and type (Purchase/Sale quantity corrections excepted).`,
            );
        }
        if (basis.correctionOfTransactionId !== undefined) {
            throw new RangeError(
                `Investment transaction "${transaction.id.toString()}" cannot correct another correction transaction "${basisId}"; correct the original basis instead.`,
            );
        }
    }
}

/**
 * Immutable, append-only collection of investment ledger events.
 *
 * Appending returns a new ledger; the original is never mutated and there is
 * no delete or update API — a correction is a new event, never a rewrite.
 * Construction and append reject hard duplicates (repeated id or repeated
 * account-scoped external reference) with an explicit reason. Suspected
 * identical-field pairs are allowed here on purpose: legitimate repeated
 * trades exist, and the ledger must be able to hold history that was
 * reviewed and accepted. Detection and the import gate report them.
 */
export class InvestmentLedger {
    public readonly transactions: readonly InvestmentTransaction[];

    public constructor(transactions: readonly InvestmentTransaction[] = []) {
        assertNoHardDuplicates(transactions);
        assertCorrectionLinks(transactions);
        this.transactions = [...transactions];
    }

    public static empty(): InvestmentLedger {
        return new InvestmentLedger([]);
    }

    public get size(): number {
        return this.transactions.length;
    }

    public has(id: Identifier | string): boolean {
        const value = typeof id === 'string' ? id : id.toString();
        return this.transactions.some((transaction) => transaction.id.toString() === value);
    }

    public findByExternalReference(
        accountId: string,
        externalReference: string,
    ): InvestmentTransaction | undefined {
        return this.transactions.find(
            (transaction) =>
                transaction.accountId === accountId &&
                transaction.externalReference === externalReference,
        );
    }

    public append(transaction: InvestmentTransaction): InvestmentLedger {
        if (this.has(transaction.id)) {
            throw new RangeError(
                `Investment ledger already contains transaction id "${transaction.id.toString()}".`,
            );
        }
        if (
            transaction.externalReference !== undefined &&
            this.findByExternalReference(transaction.accountId, transaction.externalReference) !==
                undefined
        ) {
            throw new RangeError(
                `Investment ledger already contains external reference "${transaction.externalReference}" for account "${transaction.accountId}".`,
            );
        }
        return new InvestmentLedger([...this.transactions, transaction]);
    }

    /**
     * Signed cash total for one currency, summed in integer minor units
     * (paise for INR) so the total is exact. Fails closed instead of
     * silently rounding: any amount that is not a whole minor unit throws
     * naming the offending transaction. Amounts in other currencies are
     * ignored; no FX conversion is performed.
     */
    public cashTotal(currency: Currency): Money {
        let minorUnits = 0;
        for (const transaction of this.transactions) {
            if (transaction.currency !== currency) {
                continue;
            }
            const minor = transaction.cashAmount.amount * 100;
            const rounded = Math.round(minor);
            if (Math.abs(minor - rounded) > 1e-6) {
                throw new RangeError(
                    `Investment transaction "${transaction.id.toString()}" cash amount ${String(transaction.cashAmount.amount)} ${currency} is not a whole minor unit (paise); ledger totals require whole minor units.`,
                );
            }
            minorUnits += rounded;
        }
        return new Money(minorUnits / 100, currency);
    }
}

export interface InvestmentTransactionImportOptions {
    /** Provenance: where the candidates came from, e.g. a broker export file name. */
    readonly sourceName: string;
    /** Explicit import timestamp so the result is reproducible. */
    readonly importedAt: Date;
    /**
     * When true, suspected identical-field candidates are accepted instead of
     * rejected. Requires `reviewedBy`: a human reviewed the suspected
     * duplicates and confirmed they are distinct events.
     */
    readonly allowSuspectedDuplicates?: boolean;
    /** Person or process that reviewed suspected duplicates; required when allowing them. */
    readonly reviewedBy?: string;
}

export interface InvestmentTransactionImportRejection {
    /** Position of the candidate in the submitted batch. */
    readonly index: number;
    readonly reason: string;
    readonly classification:
        | 'invalid-transaction'
        | 'duplicate-id'
        | 'duplicate-external-reference'
        | 'suspected-identical-fields'
        | 'suspected-near-duplicate';
    readonly fingerprint?: string;
    readonly transactionId?: string;
}

export interface InvestmentTransactionImportSuspected {
    readonly index: number;
    readonly transactionId: string;
    readonly fingerprint: string;
    readonly disposition: 'rejected' | 'accepted-with-review';
    readonly reason: string;
}

export interface InvestmentTransactionImportResult {
    readonly ledger: InvestmentLedger;
    readonly accepted: readonly InvestmentTransaction[];
    /** Suspected duplicates accepted only via the reviewedBy override. */
    readonly acceptedWithReview: readonly InvestmentTransaction[];
    readonly rejected: readonly InvestmentTransactionImportRejection[];
    readonly suspected: readonly InvestmentTransactionImportSuspected[];
    readonly sourceName: string;
    readonly importedAt: string;
    readonly reviewedBy?: string;
}

/**
 * Imports candidate transactions into a ledger without ever silently
 * double-counting. Candidates are validated one by one; a malformed
 * candidate is reported as a rejection and does not abort the rest of the
 * batch. Hard duplicates (repeated id or account-scoped external reference)
 * and, by default, suspected identical-field and near-duplicates are
 * rejected with an explicit reason. The input ledger is never mutated.
 */
export function importInvestmentTransactions(
    existingLedger: InvestmentLedger,
    candidates: readonly InvestmentTransactionInput[],
    options: InvestmentTransactionImportOptions,
): InvestmentTransactionImportResult {
    if (typeof options.sourceName !== 'string' || options.sourceName.trim().length === 0) {
        throw new RangeError(
            'Investment transaction import sourceName must be a non-empty string.',
        );
    }
    if (!(options.importedAt instanceof Date) || !Number.isFinite(options.importedAt.getTime())) {
        throw new RangeError('Investment transaction import importedAt must be a valid Date.');
    }
    const reviewedBy = options.reviewedBy?.trim();
    if (options.reviewedBy !== undefined && reviewedBy === '') {
        throw new RangeError(
            'Investment transaction import reviewedBy must be non-empty when provided.',
        );
    }
    if (options.allowSuspectedDuplicates === true && reviewedBy === undefined) {
        throw new RangeError(
            'Investment transaction import allowSuspectedDuplicates requires reviewedBy provenance for the override.',
        );
    }

    let ledger = existingLedger;
    const accepted: InvestmentTransaction[] = [];
    const acceptedWithReview: InvestmentTransaction[] = [];
    const rejected: InvestmentTransactionImportRejection[] = [];
    const suspected: InvestmentTransactionImportSuspected[] = [];
    const fingerprints = new Set(
        ledger.transactions.map((transaction) => investmentTransactionFingerprint(transaction)),
    );
    const normalizedFingerprints = new Set(
        ledger.transactions.map((transaction) =>
            investmentTransactionNormalizedFingerprint(transaction),
        ),
    );

    candidates.forEach((candidate, index) => {
        let transaction: InvestmentTransaction;
        try {
            transaction = new InvestmentTransaction(candidate);
        } catch (error) {
            rejected.push({
                index,
                reason: error instanceof Error ? error.message : String(error),
                classification: 'invalid-transaction',
            });
            return;
        }

        const fingerprint = investmentTransactionFingerprint(transaction);
        const normalizedFingerprint = investmentTransactionNormalizedFingerprint(transaction);
        const transactionId = transaction.id.toString();
        if (ledger.has(transaction.id)) {
            rejected.push({
                index,
                reason: `Investment ledger already contains transaction id "${transactionId}".`,
                classification: 'duplicate-id',
                fingerprint,
                transactionId,
            });
            return;
        }
        if (
            transaction.externalReference !== undefined &&
            ledger.findByExternalReference(transaction.accountId, transaction.externalReference) !==
                undefined
        ) {
            rejected.push({
                index,
                reason: `Investment ledger already contains external reference "${transaction.externalReference}" for account "${transaction.accountId}".`,
                classification: 'duplicate-external-reference',
                fingerprint,
                transactionId,
            });
            return;
        }
        if (fingerprints.has(fingerprint)) {
            const reason =
                'Candidate shares identical account, instrument, type, date, amount, quantity, unit price and external reference with a transaction already in the ledger but has a different id.';
            if (options.allowSuspectedDuplicates === true) {
                ledger = ledger.append(transaction);
                fingerprints.add(fingerprint);
                normalizedFingerprints.add(normalizedFingerprint);
                acceptedWithReview.push(transaction);
                suspected.push({
                    index,
                    transactionId,
                    fingerprint,
                    disposition: 'accepted-with-review',
                    reason,
                });
            } else {
                rejected.push({
                    index,
                    reason,
                    classification: 'suspected-identical-fields',
                    fingerprint,
                    transactionId,
                });
                suspected.push({
                    index,
                    transactionId,
                    fingerprint,
                    disposition: 'rejected',
                    reason,
                });
            }
            return;
        }
        // Near-duplicate: every business field matches except the external
        // reference, which differs only by case or whitespace. Checked
        // after the exact fingerprint so an identical-fields twin is
        // never reported as merely near. Same default-reject /
        // reviewed-override rule as identical-fields.
        if (normalizedFingerprints.has(normalizedFingerprint)) {
            const reason =
                'Candidate shares identical account, instrument, type, date, amount, quantity and unit price with a transaction already in the ledger, but its external reference differs only by case or surrounding whitespace.';
            if (options.allowSuspectedDuplicates === true) {
                ledger = ledger.append(transaction);
                fingerprints.add(fingerprint);
                normalizedFingerprints.add(normalizedFingerprint);
                acceptedWithReview.push(transaction);
                suspected.push({
                    index,
                    transactionId,
                    fingerprint,
                    disposition: 'accepted-with-review',
                    reason,
                });
            } else {
                rejected.push({
                    index,
                    reason,
                    classification: 'suspected-near-duplicate',
                    fingerprint,
                    transactionId,
                });
                suspected.push({
                    index,
                    transactionId,
                    fingerprint,
                    disposition: 'rejected',
                    reason,
                });
            }
            return;
        }

        ledger = ledger.append(transaction);
        fingerprints.add(fingerprint);
        normalizedFingerprints.add(normalizedFingerprint);
        accepted.push(transaction);
    });

    const result: InvestmentTransactionImportResult = {
        ledger,
        accepted,
        acceptedWithReview,
        rejected,
        suspected,
        sourceName: options.sourceName.trim(),
        importedAt: options.importedAt.toISOString(),
        ...(reviewedBy === undefined ? {} : { reviewedBy }),
    };
    return result;
}
