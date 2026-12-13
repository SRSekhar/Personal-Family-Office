/**
 * Ledger review operations (Mission 8): importable, DOM-free logic
 * shared by the pending-review and reconciliation-history workspaces.
 *
 * - `commitApprovedItems`: commit approved pending-review items into
 *   the dashboard ledger through the import gate, with the duplicate
 *   classification (hard duplicates always rejected, suspected
 *   duplicates only with an explicit reviewer override). Candidates
 *   are canonical export records (integer paise) and are converted to
 *   dashboard ledger records (rupees) here; the whole next ledger is
 *   validated before anything is returned.
 * - `ledgerReconciliationReportDigest` / `createLedgerReconciliationHistoryEntry`:
 *   SHA-256 (Web Crypto) digest of the canonical report text, and
 *   entry construction validated against the mirror.
 * - `reconciliationRunCountsFromStatementReport`: map a statement
 *   reconciliation report's row statuses onto history counts.
 *
 * Validation lives in the dashboard mirrors (Agent A's canonical
 * mirrors); this module only composes them.
 */
import { validateLedgerPendingReviewQueue } from './ledger-pending-review.js';
import { validateLedgerReconciliationHistory } from './ledger-reconciliation-history.js';
import { validateInvestmentLedgerCollections } from './investment-ledger.js';

export function candidateToLedgerRecord(candidate) {
    const isTrade = candidate.type === 'Purchase' || candidate.type === 'Sale';
    const isTransfer = candidate.type === 'Transfer';
    return {
        id: candidate.id,
        accountId: candidate.accountId,
        instrumentId: candidate.instrumentId,
        type: candidate.type,
        cashAmount: { amount: candidate.cashAmountPaise / 100, currency: candidate.currency },
        date: candidate.date,
        recordedAt: candidate.recordedAt,
        ...(candidate.cashAccountId === undefined
            ? {}
            : {
                cashAccountId: candidate.cashAccountId,
                cashAccountLinkedAt:
                    candidate.cashAccountLinkedAt ?? candidate.recordedAt,
            }),
        ...(isTrade
            ? {
                quantity: candidate.quantity,
                unitPrice: {
                    amount: candidate.unitPricePaise / 100,
                    currency: candidate.currency,
                },
            }
            : isTransfer
              ? {
                    quantity: candidate.quantity,
                    destinationAccountId: candidate.destinationAccountId,
                }
              : {}),
        ...(candidate.provenance === undefined
            ? {}
            : { provenance: { ...candidate.provenance } }),
        ...(candidate.externalReference === undefined
            ? {}
            : { externalReference: candidate.externalReference }),
        ...(candidate.notes === undefined ? {} : { notes: candidate.notes }),
    };
}

function fingerprintOf(record) {
    return JSON.stringify([
        record.accountId,
        record.instrumentId,
        record.type,
        record.date,
        record.cashAmount.currency,
        record.cashAmount.amount,
        record.quantity ?? null,
        record.destinationAccountId ?? null,
        record.unitPrice?.amount ?? null,
        record.externalReference ?? null,
    ]);
}

function referenceKey(reference) {
    return reference === undefined ? null : reference.trim().toLowerCase();
}

function normalizedFingerprintOf(record) {
    return JSON.stringify([
        record.accountId,
        record.instrumentId,
        record.type,
        record.date,
        record.cashAmount.currency,
        record.cashAmount.amount,
        record.quantity ?? null,
        record.destinationAccountId ?? null,
        record.unitPrice?.amount ?? null,
        referenceKey(record.externalReference),
    ]);
}

export function classifyCandidateAgainstLedger(record, transactions) {
    if (transactions.some((transaction) => transaction.id === record.id)) {
        return 'duplicate-id';
    }
    if (
        record.externalReference !== undefined &&
        transactions.some(
            (transaction) =>
                transaction.accountId === record.accountId &&
                transaction.externalReference !== undefined &&
                transaction.externalReference === record.externalReference,
        )
    ) {
        return 'duplicate-external-reference';
    }
    if (transactions.some((transaction) => fingerprintOf(transaction) === fingerprintOf(record))) {
        return 'suspected-identical-fields';
    }
    if (
        transactions.some(
            (transaction) =>
                normalizedFingerprintOf(transaction) === normalizedFingerprintOf(record) &&
                fingerprintOf(transaction) !== fingerprintOf(record),
        )
    ) {
        return 'suspected-near-duplicate';
    }
    return null;
}

export function commitApprovedItems(items, ledger, { allowSuspectedDuplicates, reviewedBy, at }) {
    const approved = items.filter((item) => item.status === 'approved');
    const committed = [];
    const rejected = [];
    let nextTransactions = [...ledger.investmentTransactions];
    const nextItems = items.map((item) => ({ ...item, history: [...item.history] }));
    for (const item of approved) {
        const record = {
            ...candidateToLedgerRecord(item.candidate),
            // The committing queue item is the origin of record,
            // whatever provenance the candidate arrived with.
            provenance: { source: 'pending-review', sourceId: item.itemId },
        };
        const cashOnly = record.type === 'Deposit' || record.type === 'Withdrawal';
        if (
            !ledger.investmentAccounts.some((account) => account.id === record.accountId) ||
            (record.type === 'Transfer' &&
                !ledger.investmentAccounts.some(
                    (account) => account.id === record.destinationAccountId,
                )) ||
            (!cashOnly &&
                !ledger.investmentInstruments.some(
                    (instrument) => instrument.id === record.instrumentId,
                ))
        ) {
            rejected.push({
                itemId: item.itemId,
                classification: 'unknown-account-or-instrument',
                reason: 'The candidate references an account or instrument that is not in the ledger.',
            });
            continue;
        }
        const classification = classifyCandidateAgainstLedger(record, nextTransactions);
        if (
            classification === 'duplicate-id' ||
            classification === 'duplicate-external-reference' ||
            (classification !== null && !allowSuspectedDuplicates)
        ) {
            rejected.push({
                itemId: item.itemId,
                classification,
                reason:
                    classification === 'duplicate-id'
                        ? 'A ledger transaction already has this id.'
                        : classification === 'duplicate-external-reference'
                            ? 'A ledger transaction in the same account already has this external reference.'
                            : 'The candidate looks like a duplicate of a ledger transaction; accept it only with the suspected-duplicate override.',
            });
            continue;
        }
        const nextLedger = {
            ...ledger,
            investmentTransactions: [...nextTransactions, record],
        };
        try {
            validateInvestmentLedgerCollections(nextLedger);
        } catch (error) {
            rejected.push({
                itemId: item.itemId,
                classification: 'invalid-ledger-record',
                reason: error instanceof Error ? error.message : 'The candidate is not a valid ledger record.',
            });
            continue;
        }
        nextTransactions = [...nextTransactions, record];
        committed.push(item.itemId);
        const index = nextItems.findIndex((entry) => entry.itemId === item.itemId);
        nextItems[index] = {
            ...item,
            status: 'applied',
            appliedTransactionId: record.id,
            appliedAt: at,
            history: [...item.history, { action: 'applied', at, by: reviewedBy }],
        };
    }
    const validatedItems = validateLedgerPendingReviewQueue({
        ledgerPendingReviewQueue: nextItems,
    }).ledgerPendingReviewQueue;
    const validatedLedger = validateInvestmentLedgerCollections({
        ...ledger,
        investmentTransactions: nextTransactions,
    });
    return { committed, rejected, items: validatedItems, ledger: validatedLedger };
}

export async function ledgerReconciliationReportDigest(reportText) {
    if (typeof globalThis.crypto?.subtle?.digest !== 'function') {
        throw new Error(
            'This browser cannot compute a SHA-256 digest (Web Crypto is unavailable); the run was not recorded.',
        );
    }
    const bytes = await globalThis.crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(reportText),
    );
    return [...new Uint8Array(bytes)]
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('');
}

export async function createLedgerReconciliationHistoryEntry(fields, reportText) {
    const reportDigest = await ledgerReconciliationReportDigest(reportText);
    const entry = { ...fields, reportDigest };
    return validateLedgerReconciliationHistory({
        ledgerReconciliationHistory: [entry],
    }).ledgerReconciliationHistory[0];
}

export function reconciliationRunCountsFromStatementReport(report) {
    let mismatchCount = 0;
    let unmatchedCount = 0;
    let ambiguousCount = 0;
    let transactionCount = 0;
    for (const item of report.reports) {
        for (const row of item.rows) {
            transactionCount += 1;
            if (row.status === 'mismatch' || row.status === 'quantity-mismatch') {
                mismatchCount += 1;
            } else if (
                row.status === 'unmatched-statement' ||
                row.status === 'unmatched-ledger'
            ) {
                unmatchedCount += 1;
            } else if (row.status === 'ambiguous' || row.status === 'duplicate-statement') {
                ambiguousCount += 1;
            }
        }
    }
    const findingCount = mismatchCount + unmatchedCount + ambiguousCount;
    return {
        transactionCount,
        mismatchCount,
        unmatchedCount,
        ambiguousCount,
        findingCount,
        status: findingCount === 0 ? 'reconciled' : 'differences-found',
    };
}
