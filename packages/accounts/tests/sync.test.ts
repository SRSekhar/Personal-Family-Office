import { describe, expect, it } from 'vitest';

import {
    Currency,
    InvestmentLedger,
    createLedgerCorrectionProposal,
    importInvestmentTransactions,
} from '@pfo/models';

import type { AccountConnector, ProviderSession } from '../src/connector.js';
import { createAccountConnection, type AccountConnection } from '../src/connections.js';
import type { ProviderHolding, ProviderTransaction } from '../src/contracts.js';
import {
    createFailedSyncRun,
    ledgerNetQuantities,
    providerTransactionToLedgerInput,
    reconcileHoldings,
    syncAccountTransactions,
    syncTransactionId,
} from '../src/sync.js';

const NOW = new Date('2026-12-01T10:00:00.000Z');

function connection(): AccountConnection {
    return createAccountConnection({
        connectionId: 'conn-1',
        providerId: 'kite-connect',
        providerName: 'Zerodha Kite Connect',
        familyAccountId: 'family-acc-1',
        providerAccountId: 'kite:AB1234',
        displayName: 'Zerodha Kite — Test User',
        kind: 'broker',
        currency: 'INR',
        createdAt: NOW,
    });
}

function session(): ProviderSession {
    return {
        providerId: 'kite-connect',
        connectionId: 'conn-1',
        accessTokenReference: {
            referenceId: 'ref-1',
            kind: 'kite-access-token',
            storedAt: '2026-12-01T09:00:00.000Z',
        },
        userId: 'AB1234',
    };
}

function trade(overrides: Partial<ProviderTransaction> = {}): ProviderTransaction {
    return {
        providerAccountId: 'kite:AB1234',
        providerTransactionId: 'T-1001',
        type: 'buy',
        instrumentKey: 'NSE:SBIN',
        displayName: 'SBIN',
        quantity: 10,
        unitPriceRupees: 750.5,
        cashAmountPaise: -750500,
        tradeDate: '2026-11-20T10:15:30.000Z',
        provenance: {
            providerId: 'kite-connect',
            providerName: 'Zerodha Kite Connect',
            retrievedAt: '2026-12-01T10:00:00.000Z',
            sourceRecordId: 'T-1001',
        },
        ...overrides,
    };
}

function holding(overrides: Partial<ProviderHolding> = {}): ProviderHolding {
    return {
        providerAccountId: 'kite:AB1234',
        instrumentKey: 'NSE:SBIN',
        displayName: 'SBIN',
        instrumentType: 'Equity',
        exchange: 'NSE',
        quantity: 10,
        averagePriceRupees: 750.5,
        provenance: {
            providerId: 'kite-connect',
            providerName: 'Zerodha Kite Connect',
            retrievedAt: '2026-12-01T10:00:00.000Z',
            sourceRecordId: 'NSE:SBIN',
        },
        ...overrides,
    };
}

function fakeConnector(transactions: readonly ProviderTransaction[]): AccountConnector {
    return {
        providerId: 'kite-connect',
        connectionId: 'conn-1',
        discoverAccounts: () => Promise.resolve([]),
        fetchHoldings: () => Promise.resolve([]),
        fetchTransactions: (request): Promise<readonly ProviderTransaction[]> => {
            const since = request.since === undefined ? undefined : new Date(request.since);
            return Promise.resolve(
                transactions.filter(
                    (item) =>
                        since === undefined ||
                        new Date(item.tradeDate).getTime() >= since.getTime(),
                ),
            );
        },
        fetchBalances: () => Promise.resolve([]),
    };
}

function ledgerWithBuy(): InvestmentLedger {
    const input = providerTransactionToLedgerInput(trade(), {
        familyAccountId: 'family-acc-1',
        recordedAt: NOW,
    });
    const result = importInvestmentTransactions(InvestmentLedger.empty(), [input], {
        sourceName: 'test-fixture',
        importedAt: NOW,
    });
    if (result.accepted.length !== 1) {
        throw new Error('Test fixture ledger could not be built.');
    }
    return result.ledger;
}

describe('provider transaction mapping', () => {
    it('maps a buy to a negative-cash ledger input with a deterministic id', () => {
        const input = providerTransactionToLedgerInput(trade(), {
            familyAccountId: 'family-acc-1',
            recordedAt: NOW,
        });
        expect(input.id.toString()).toBe('sync:kite-connect:kite:AB1234:T-1001');
        expect(input.externalReference).toBe('sync:kite-connect:kite:AB1234:T-1001');
        expect(input.type).toBe('Purchase');
        expect(input.cashAmount.amount).toBe(-7505);
        expect(input.cashAmount.currency).toBe(Currency.INR);
        expect(input.quantity).toBe(10);
        expect(input.unitPrice?.amount).toBe(750.5);
    });

    it('maps a sell to positive cash', () => {
        const input = providerTransactionToLedgerInput(
            trade({ providerTransactionId: 'T-1002', type: 'sell', cashAmountPaise: 750000 }),
            { familyAccountId: 'family-acc-1', recordedAt: NOW },
        );
        expect(input.type).toBe('Sale');
        expect(input.cashAmount.amount).toBe(7500);
    });

    it('refuses a buy with positive cash instead of flipping the sign', () => {
        expect(() =>
            providerTransactionToLedgerInput(trade({ cashAmountPaise: 750500 }), {
                familyAccountId: 'family-acc-1',
                recordedAt: NOW,
            }),
        ).toThrow(/wrong cash sign/);
    });

    it('refuses a zero cash amount and a non-integer paise amount', () => {
        expect(() =>
            providerTransactionToLedgerInput(trade({ cashAmountPaise: 0 }), {
                familyAccountId: 'family-acc-1',
                recordedAt: NOW,
            }),
        ).toThrow(/zero cash amount/);
        expect(() =>
            providerTransactionToLedgerInput(trade({ cashAmountPaise: 10.5 }), {
                familyAccountId: 'family-acc-1',
                recordedAt: NOW,
            }),
        ).toThrow(/not integer paise/);
    });

    it('builds deterministic sync ids', () => {
        expect(syncTransactionId('kite-connect', 'kite:AB1234', 'T-1')).toBe(
            'sync:kite-connect:kite:AB1234:T-1',
        );
    });
});

describe('syncAccountTransactions', () => {
    it('imports trades through the ledger gate and is idempotent on re-run', async () => {
        const trades = [
            trade(),
            trade({
                providerTransactionId: 'T-1002',
                type: 'sell',
                instrumentKey: 'NSE:INFY',
                displayName: 'INFY',
                quantity: 5,
                unitPriceRupees: 1500,
                cashAmountPaise: 750000,
                tradeDate: '2026-11-21T11:00:00.000Z',
            }),
        ];
        const connector = fakeConnector(trades);
        const first = await syncAccountTransactions({
            connector,
            session: session(),
            connection: connection(),
            ledger: InvestmentLedger.empty(),
            runId: 'run-1',
            now: NOW,
        });
        expect(first.ledger.size).toBe(2);
        expect(first.run.status).toBe('succeeded');
        expect(first.run.transactionsImported).toBe(2);
        expect(first.run.duplicatesSkipped).toBe(0);
        const second = await syncAccountTransactions({
            connector,
            session: session(),
            connection: connection(),
            ledger: first.ledger,
            runId: 'run-2',
            now: NOW,
        });
        expect(second.ledger.size).toBe(2);
        expect(second.run.transactionsImported).toBe(0);
        expect(second.run.duplicatesSkipped).toBe(2);
        expect(second.run.status).toBe('succeeded');
    });

    it('applies the since cursor for incremental sync', async () => {
        const trades = [
            trade(),
            trade({
                providerTransactionId: 'T-1002',
                type: 'sell',
                instrumentKey: 'NSE:INFY',
                displayName: 'INFY',
                quantity: 5,
                unitPriceRupees: 1500,
                cashAmountPaise: 750000,
                tradeDate: '2026-11-21T11:00:00.000Z',
            }),
        ];
        const result = await syncAccountTransactions({
            connector: fakeConnector(trades),
            session: session(),
            connection: connection(),
            ledger: InvestmentLedger.empty(),
            runId: 'run-1',
            now: NOW,
            since: new Date('2026-11-21T00:00:00.000Z'),
        });
        expect(result.ledger.size).toBe(1);
        expect(result.run.transactionsFetched).toBe(1);
    });

    it('reports an unmappable record and still imports the rest', async () => {
        const trades = [trade(), trade({ providerTransactionId: 'T-BAD', cashAmountPaise: 10.5 })];
        const result = await syncAccountTransactions({
            connector: fakeConnector(trades),
            session: session(),
            connection: connection(),
            ledger: InvestmentLedger.empty(),
            runId: 'run-1',
            now: NOW,
        });
        expect(result.ledger.size).toBe(1);
        expect(result.run.status).toBe('partial');
        expect(result.run.transactionsRejected).toBe(1);
        expect(result.mappingErrors).toHaveLength(1);
        expect(result.mappingErrors[0]?.recordRef).toBe('T-BAD');
    });

    it('builds a failed run record for a provider failure', () => {
        const run = createFailedSyncRun({
            runId: 'run-9',
            connectionId: 'conn-1',
            providerId: 'kite-connect',
            startedAt: NOW,
            finishedAt: NOW,
            error: { code: 'auth-expired', message: 'Session expired.' },
        });
        expect(run.status).toBe('failed');
        expect(run.errors).toHaveLength(1);
    });
});

describe('ledgerNetQuantities', () => {
    it('nets purchases against sales per instrument', () => {
        const ledger = ledgerWithBuy();
        expect(ledgerNetQuantities(ledger, 'family-acc-1').get('NSE:SBIN')).toBe(10);
        expect(ledgerNetQuantities(ledger, 'other-account').size).toBe(0);
    });
});

describe('reconcileHoldings', () => {
    it('passes when provider holdings match the ledger', () => {
        const result = reconcileHoldings({
            ledger: ledgerWithBuy(),
            familyAccountId: 'family-acc-1',
            holdings: [holding()],
            connection: connection(),
            createdBy: 'operator',
            createdAt: NOW,
        });
        expect(result.findings).toHaveLength(0);
        expect(result.proposals).toHaveLength(0);
    });

    it('proposes the exact explaining trade when a holding is missing from the ledger', () => {
        const result = reconcileHoldings({
            ledger: InvestmentLedger.empty(),
            familyAccountId: 'family-acc-1',
            holdings: [holding()],
            fetchedTrades: [trade()],
            connection: connection(),
            createdBy: 'operator',
            createdAt: NOW,
        });
        expect(result.findings).toHaveLength(1);
        expect(result.findings[0]?.kind).toBe('missing-from-ledger');
        expect(result.proposals).toHaveLength(1);
        expect(result.proposals[0]?.action).toBe('add-transaction');
        expect(result.proposals[0]?.sourceKind).toBe('provider-sync-reconciliation');
        expect(result.proposals[0]?.candidate?.id.toString()).toBe(
            'sync:kite-connect:kite:AB1234:T-1001',
        );
    });

    it('flags for review when no trade explains a missing holding', () => {
        const result = reconcileHoldings({
            ledger: InvestmentLedger.empty(),
            familyAccountId: 'family-acc-1',
            holdings: [holding()],
            fetchedTrades: [],
            connection: connection(),
            createdBy: 'operator',
            createdAt: NOW,
        });
        expect(result.findings[0]?.kind).toBe('missing-from-ledger');
        expect(result.proposals).toHaveLength(1);
        expect(result.proposals[0]?.action).toBe('flag-for-review');
        expect(result.proposals[0]?.candidate).toBeUndefined();
    });

    it('flags a quantity mismatch with the difference stated', () => {
        const result = reconcileHoldings({
            ledger: ledgerWithBuy(),
            familyAccountId: 'family-acc-1',
            holdings: [holding({ quantity: 16 })],
            connection: connection(),
            createdBy: 'operator',
            createdAt: NOW,
        });
        expect(result.findings[0]).toMatchObject({
            kind: 'quantity-mismatch',
            providerQuantity: 16,
            ledgerQuantity: 10,
            difference: 6,
        });
        expect(result.proposals[0]?.action).toBe('flag-for-review');
        expect(result.proposals[0]?.reason).toContain('difference 6');
    });

    it('flags a ledger holding the provider does not report', () => {
        const result = reconcileHoldings({
            ledger: ledgerWithBuy(),
            familyAccountId: 'family-acc-1',
            holdings: [],
            connection: connection(),
            createdBy: 'operator',
            createdAt: NOW,
        });
        expect(result.findings[0]?.kind).toBe('extra-in-ledger');
        expect(result.proposals[0]?.action).toBe('flag-for-review');
    });

    it('creates a valid correction proposal through the existing flow', () => {
        const proposal = createLedgerCorrectionProposal({
            proposalId: 'prop-1',
            createdAt: NOW,
            createdBy: 'operator',
            sourceKind: 'provider-sync-reconciliation',
            sourceReference: 'missing-from-ledger:NSE:SBIN@kite-connect',
            action: 'flag-for-review',
            reason: 'Provider reports a holding the ledger does not have.',
        });
        expect(proposal.status).toBe('proposed');
        expect(proposal.history).toHaveLength(1);
        expect(proposal.history[0]?.action).toBe('created');
    });

    it('never counts a holding twice across accounts', () => {
        const ledger = ledgerWithBuy();
        const quantities = ledgerNetQuantities(ledger, 'family-acc-1');
        expect(quantities.get('NSE:SBIN')).toBe(10);
        expect(ledgerNetQuantities(ledger, 'family-acc-2').get('NSE:SBIN')).toBeUndefined();
    });

    it('maps cash amounts in INR', () => {
        expect(Currency.INR).toBe('INR');
    });
});
