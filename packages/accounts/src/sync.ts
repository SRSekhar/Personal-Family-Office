import { Identifier } from '@pfo/core';
import type { InvestmentLedger } from '@pfo/models';
import {
    Currency,
    InvestmentTransactionType,
    Money,
    createLedgerCorrectionProposal,
    importInvestmentTransactions,
    proposeMissingSyncTransaction,
    type InvestmentTransactionInput,
    type LedgerCorrectionProposal,
} from '@pfo/models';

import type { AccountConnector, ProviderSession } from './connector.js';
import type { AccountConnection } from './connections.js';
import type { ProviderHolding, ProviderTransaction } from './contracts.js';
import type { AccountSyncErrorEntry, AccountSyncRun } from './history.js';
import { createAccountSyncRun } from './history.js';

/**
 * Sync engine: provider records → ledger, idempotently, with provenance.
 *
 * Rules the engine enforces, so no caller can accidentally break them:
 *
 * - Every synced transaction gets a deterministic id and external
 *   reference, `sync:<providerId>:<providerAccountId>:<providerTxId>`.
 *   Re-running a sync replays the same ids through the ledger's
 *   duplicate gate, so the second run imports nothing — idempotency is
 *   a property of the ids, not of the caller remembering what it did.
 * - Import goes through `importInvestmentTransactions`, so the ledger's
 *   duplicate, suspected-duplicate and sign/consistency checks all
 *   apply unchanged. The engine never writes to a ledger directly.
 * - Incremental sync is a `since` cursor: the connector only returns
 *   events on or after it, and the caller stores the run's `finishedAt`
 *   as the next cursor. A sync with no cursor is a full sync.
 * - A record that cannot be mapped (fractional paise, unparseable date,
 *   unknown side) is reported as a mapping error and excluded — the
 *   rest of the batch still syncs, and the error names the provider
 *   record so the operator can fix or flag it. Nothing is guessed.
 * - Holdings reconciliation never invents a transaction. When the
 *   provider's own trades explain a shortfall, the engine proposes the
 *   exact trade as an `add-transaction` correction proposal; when
 *   nothing explains it, it proposes `flag-for-review` with the
 *   difference stated. Both go through the existing correction-proposal
 *   flow with append-only audit history — the ledger itself is never
 *   edited by reconciliation.
 */

export type InstrumentResolver = (instrumentKey: string) => string;

const DEFAULT_RESOLVER: InstrumentResolver = (instrumentKey) => instrumentKey;

export function syncTransactionId(
    providerId: string,
    providerAccountId: string,
    providerTransactionId: string,
): string {
    return `sync:${providerId}:${providerAccountId}:${providerTransactionId}`;
}

export function providerTransactionToLedgerInput(
    transaction: ProviderTransaction,
    options: {
        readonly familyAccountId: string;
        readonly recordedAt: Date;
        readonly resolveInstrumentId?: InstrumentResolver;
    },
): InvestmentTransactionInput {
    const resolve = options.resolveInstrumentId ?? DEFAULT_RESOLVER;
    const typeMap: Record<ProviderTransaction['type'], InvestmentTransactionType> = {
        buy: InvestmentTransactionType.Purchase,
        sell: InvestmentTransactionType.Sale,
        dividend: InvestmentTransactionType.Dividend,
        interest: InvestmentTransactionType.Interest,
        fee: InvestmentTransactionType.Fee,
        tax: InvestmentTransactionType.Tax,
    };
    const type = typeMap[transaction.type];
    const id = syncTransactionId(
        transaction.provenance.providerId,
        transaction.providerAccountId,
        transaction.providerTransactionId,
    );
    const date = new Date(transaction.tradeDate);
    if (Number.isNaN(date.getTime())) {
        throw new RangeError(
            `Provider transaction "${transaction.providerTransactionId}" trade date "${transaction.tradeDate}" is not a valid timestamp.`,
        );
    }
    if (!Number.isInteger(transaction.cashAmountPaise)) {
        throw new RangeError(
            `Provider transaction "${transaction.providerTransactionId}" cash amount is not integer paise.`,
        );
    }
    if (transaction.cashAmountPaise === 0) {
        throw new RangeError(
            `Provider transaction "${transaction.providerTransactionId}" has a zero cash amount; a ledger event must move money.`,
        );
    }
    const expectedSign =
        transaction.type === 'buy' || transaction.type === 'fee' || transaction.type === 'tax'
            ? -1
            : 1;
    if (Math.sign(transaction.cashAmountPaise) !== expectedSign) {
        throw new RangeError(
            `Provider transaction "${transaction.providerTransactionId}" has the wrong cash sign for a ${transaction.type}; refusing instead of flipping it.`,
        );
    }
    return {
        id: Identifier.create(id),
        accountId: options.familyAccountId,
        instrumentId: resolve(transaction.instrumentKey),
        type,
        cashAmount: new Money(transaction.cashAmountPaise / 100, Currency.INR),
        date,
        recordedAt: options.recordedAt,
        ...(transaction.quantity === undefined ? {} : { quantity: transaction.quantity }),
        ...(transaction.unitPriceRupees === undefined
            ? {}
            : { unitPrice: new Money(transaction.unitPriceRupees, Currency.INR) }),
        externalReference: id,
        provenance: {
            source: 'provider-sync' as const,
            sourceId: transaction.provenance.providerId,
        },
        notes: `Provider sync ${transaction.provenance.providerId}, source record ${transaction.provenance.sourceRecordId}, retrieved ${transaction.provenance.retrievedAt}.`,
    };
}

/** Net settled quantity per ledger instrument, from Purchase/Sale/Transfer transactions. */
export function ledgerNetQuantities(
    ledger: InvestmentLedger,
    accountId: string,
): ReadonlyMap<string, number> {
    const quantities = new Map<string, number>();
    for (const transaction of ledger.transactions) {
        if (transaction.quantity === undefined) {
            continue;
        }
        // A Transfer moves quantity between accounts: out of the
        // source, into the destination (Mission 9, S7).
        let signed: number | undefined;
        if (transaction.type === InvestmentTransactionType.Purchase
            && transaction.accountId === accountId) {
            signed = transaction.quantity;
        } else if (transaction.type === InvestmentTransactionType.Sale
            && transaction.accountId === accountId) {
            signed = -transaction.quantity;
        } else if (transaction.type === InvestmentTransactionType.Transfer) {
            if (transaction.accountId === accountId) {
                signed = -transaction.quantity;
            } else if (transaction.destinationAccountId === accountId) {
                signed = transaction.quantity;
            }
        }
        if (signed === undefined) {
            continue;
        }
        quantities.set(
            transaction.instrumentId,
            (quantities.get(transaction.instrumentId) ?? 0) + signed,
        );
    }
    return quantities;
}

export interface SyncAccountTransactionsInput {
    readonly connector: AccountConnector;
    readonly session: ProviderSession;
    readonly connection: AccountConnection;
    readonly ledger: InvestmentLedger;
    readonly runId: string;
    readonly now: Date;
    readonly since?: Date;
    readonly until?: Date;
    readonly resolveInstrumentId?: InstrumentResolver;
}

export interface SyncAccountTransactionsResult {
    readonly ledger: InvestmentLedger;
    readonly run: AccountSyncRun;
    readonly imported: readonly InvestmentTransactionInput[];
    readonly mappingErrors: readonly AccountSyncErrorEntry[];
}

export async function syncAccountTransactions(
    input: SyncAccountTransactionsInput,
): Promise<SyncAccountTransactionsResult> {
    const startedAt = input.now;
    const providerTransactions = await input.connector.fetchTransactions({
        providerAccountId: input.connection.providerAccountId,
        ...(input.since === undefined ? {} : { since: input.since.toISOString() }),
        ...(input.until === undefined ? {} : { until: input.until.toISOString() }),
        signal: AbortSignal.timeout(120_000),
    });
    const candidates: InvestmentTransactionInput[] = [];
    const mappingErrors: AccountSyncErrorEntry[] = [];
    for (const transaction of providerTransactions) {
        try {
            candidates.push(
                providerTransactionToLedgerInput(transaction, {
                    familyAccountId: input.connection.familyAccountId,
                    recordedAt: input.now,
                    ...(input.resolveInstrumentId === undefined
                        ? {}
                        : { resolveInstrumentId: input.resolveInstrumentId }),
                }),
            );
        } catch (error) {
            mappingErrors.push({
                code: 'mapping-failed',
                message:
                    error instanceof Error
                        ? error.message
                        : 'Provider transaction could not be mapped.',
                recordRef: transaction.providerTransactionId,
            });
        }
    }
    const result = importInvestmentTransactions(input.ledger, candidates, {
        sourceName: `provider-sync:${input.connection.providerId}:${input.connection.connectionId}`,
        importedAt: input.now,
    });
    let duplicatesSkipped = 0;
    let transactionsRejected = 0;
    for (const rejection of result.rejected) {
        if (
            rejection.classification === 'duplicate-id' ||
            rejection.classification === 'duplicate-external-reference'
        ) {
            duplicatesSkipped += 1;
        } else {
            transactionsRejected += 1;
        }
    }
    transactionsRejected += mappingErrors.length;
    const status =
        mappingErrors.length === 0 && transactionsRejected === 0 ? 'succeeded' : 'partial';
    const run = createAccountSyncRun({
        runId: input.runId,
        connectionId: input.connection.connectionId,
        providerId: input.connection.providerId,
        startedAt,
        finishedAt: input.now,
        status,
        accountsDiscovered: 0,
        holdingsFetched: 0,
        transactionsFetched: providerTransactions.length,
        transactionsImported: result.accepted.length,
        transactionsRejected,
        duplicatesSkipped,
        proposalsCreated: 0,
        errors: [
            ...mappingErrors,
            ...result.rejected.map((rejection) => ({
                code: `import-${rejection.classification}`,
                message: rejection.reason,
                ...(rejection.transactionId === undefined
                    ? {}
                    : { recordRef: rejection.transactionId }),
            })),
        ],
    });
    return {
        ledger: result.ledger,
        run,
        imported: result.accepted.map((transaction) => ({
            id: transaction.id,
            accountId: transaction.accountId,
            instrumentId: transaction.instrumentId,
            type: transaction.type,
            cashAmount: transaction.cashAmount,
            date: transaction.date,
            recordedAt: transaction.recordedAt,
        })),
        mappingErrors,
    };
}

/** Build the run record for a sync that failed before any import (provider unreachable, session expired, …). The caller records it so the failure is visible in history. */
export function createFailedSyncRun(input: {
    readonly runId: string;
    readonly connectionId: string;
    readonly providerId: string;
    readonly startedAt: Date;
    readonly finishedAt: Date;
    readonly error: AccountSyncErrorEntry;
}): AccountSyncRun {
    return createAccountSyncRun({
        runId: input.runId,
        connectionId: input.connectionId,
        providerId: input.providerId,
        startedAt: input.startedAt,
        finishedAt: input.finishedAt,
        status: 'failed',
        accountsDiscovered: 0,
        holdingsFetched: 0,
        transactionsFetched: 0,
        transactionsImported: 0,
        transactionsRejected: 0,
        duplicatesSkipped: 0,
        proposalsCreated: 0,
        errors: [input.error],
    });
}

export type HoldingReconciliationFindingKind =
    'missing-from-ledger' | 'quantity-mismatch' | 'extra-in-ledger';

export interface HoldingReconciliationFinding {
    readonly kind: HoldingReconciliationFindingKind;
    readonly instrumentKey: string;
    readonly instrumentId: string;
    readonly providerQuantity?: number;
    readonly ledgerQuantity: number;
    /** Signed difference, provider minus ledger, in units. */
    readonly difference: number;
}

export interface ReconcileHoldingsInput {
    readonly ledger: InvestmentLedger;
    readonly familyAccountId: string;
    readonly holdings: readonly ProviderHolding[];
    /** Trades fetched in the same sync, so a shortfall the provider's own trades explain can be proposed exactly instead of flagged. */
    readonly fetchedTrades?: readonly ProviderTransaction[];
    readonly connection: AccountConnection;
    readonly createdBy: string;
    readonly createdAt: Date;
    readonly resolveInstrumentId?: InstrumentResolver;
}

export interface ReconcileHoldingsResult {
    readonly findings: readonly HoldingReconciliationFinding[];
    readonly proposals: readonly LedgerCorrectionProposal[];
}

/**
 * Compare provider holdings with ledger-derived quantities.
 *
 * - Provider quantity with no ledger quantity: if a fetched trade for
 *   the instrument was never imported, propose that exact trade as an
 *   `add-transaction` correction; otherwise flag for review — the
 *   shortfall is real but its cause is unknown, and inventing a
 *   purchase would be a financial assumption.
 * - Quantity mismatch: flag for review with the difference stated.
 * - Ledger quantity with no provider holding: flag for review
 *   (`extra-in-ledger`) — the holding may have been sold outside the
 *   synced window, or the provider data may be incomplete.
 *
 * Proposals are created, not applied: the operator reviews and applies
 * them through the existing correction-proposal flow.
 */
export function reconcileHoldings(input: ReconcileHoldingsInput): ReconcileHoldingsResult {
    const resolve = input.resolveInstrumentId ?? DEFAULT_RESOLVER;
    const ledgerQuantities = ledgerNetQuantities(input.ledger, input.familyAccountId);
    const findings: HoldingReconciliationFinding[] = [];
    const proposals: LedgerCorrectionProposal[] = [];
    let proposalIndex = 0;
    const nextProposalId = (): string => {
        proposalIndex += 1;
        return `sync-reconcile:${input.connection.connectionId}:${input.createdAt.toISOString()}:${String(proposalIndex)}`;
    };
    const seenInstruments = new Set<string>();
    for (const holding of input.holdings) {
        const instrumentId = resolve(holding.instrumentKey);
        seenInstruments.add(instrumentId);
        const ledgerQuantity = ledgerQuantities.get(instrumentId) ?? 0;
        const difference = holding.quantity - ledgerQuantity;
        if (ledgerQuantity === 0 && holding.quantity !== 0) {
            findings.push({
                kind: 'missing-from-ledger',
                instrumentKey: holding.instrumentKey,
                instrumentId,
                providerQuantity: holding.quantity,
                ledgerQuantity,
                difference,
            });
            const explainingTrade = input.fetchedTrades?.find(
                (trade) =>
                    resolve(trade.instrumentKey) === instrumentId &&
                    trade.type === 'buy' &&
                    input.ledger.findByExternalReference(
                        input.familyAccountId,
                        syncTransactionId(
                            trade.provenance.providerId,
                            trade.providerAccountId,
                            trade.providerTransactionId,
                        ),
                    ) === undefined,
            );
            if (explainingTrade !== undefined) {
                const candidate = providerTransactionToLedgerInput(explainingTrade, {
                    familyAccountId: input.familyAccountId,
                    recordedAt: input.createdAt,
                    resolveInstrumentId: resolve,
                });
                proposals.push(
                    proposeMissingSyncTransaction({
                        proposalId: nextProposalId(),
                        createdAt: input.createdAt,
                        createdBy: input.createdBy,
                        candidate,
                        providerId: input.connection.providerId,
                        reason:
                            `Provider reports holding ${holding.displayName} (${String(holding.quantity)} units) with no ledger quantity, ` +
                            `and the provider trade ${explainingTrade.providerTransactionId} explains it; proposing that exact trade.`,
                    }),
                );
            } else {
                proposals.push(
                    createLedgerCorrectionProposal({
                        proposalId: nextProposalId(),
                        createdAt: input.createdAt,
                        createdBy: input.createdBy,
                        sourceKind: 'provider-sync-reconciliation',
                        sourceReference: `missing-from-ledger:${instrumentId}@${input.connection.providerId}`,
                        action: 'flag-for-review',
                        reason:
                            `Provider reports holding ${holding.displayName} (${String(holding.quantity)} units) with no matching ledger quantity, ` +
                            `and no fetched provider trade explains it; needs a human decision, not an invented purchase.`,
                    }),
                );
            }
        } else if (difference !== 0) {
            findings.push({
                kind: 'quantity-mismatch',
                instrumentKey: holding.instrumentKey,
                instrumentId,
                providerQuantity: holding.quantity,
                ledgerQuantity,
                difference,
            });
            proposals.push(
                createLedgerCorrectionProposal({
                    proposalId: nextProposalId(),
                    createdAt: input.createdAt,
                    createdBy: input.createdBy,
                    sourceKind: 'provider-sync-reconciliation',
                    sourceReference: `quantity-mismatch:${instrumentId}@${input.connection.providerId}`,
                    action: 'flag-for-review',
                    reason:
                        `Provider reports ${String(holding.quantity)} units of ${holding.displayName} but the ledger holds ${String(ledgerQuantity)} ` +
                        `(difference ${String(difference)}); needs a human decision, not an adjusted quantity.`,
                }),
            );
        }
    }
    for (const [instrumentId, ledgerQuantity] of ledgerQuantities) {
        if (seenInstruments.has(instrumentId) || ledgerQuantity === 0) {
            continue;
        }
        findings.push({
            kind: 'extra-in-ledger',
            instrumentKey: instrumentId,
            instrumentId,
            ledgerQuantity,
            difference: -ledgerQuantity,
        });
        proposals.push(
            createLedgerCorrectionProposal({
                proposalId: nextProposalId(),
                createdAt: input.createdAt,
                createdBy: input.createdBy,
                sourceKind: 'provider-sync-reconciliation',
                sourceReference: `extra-in-ledger:${instrumentId}@${input.connection.providerId}`,
                action: 'flag-for-review',
                reason:
                    `Ledger holds ${String(ledgerQuantity)} units of ${instrumentId} that the provider does not report; ` +
                    `the holding may have been sold outside the synced window, or the provider data may be incomplete.`,
            }),
        );
    }
    return { findings, proposals };
}
