import type { FinancialAccountKind } from './contracts.js';
import type { AccountConnection } from './connections.js';
import { createAccountConnection, transitionAccountConnection } from './connections.js';
import type { AccountSyncRun } from './history.js';
import { createAccountSyncRun } from './history.js';
import type { AccountProviderDescriptor } from './registry.js';

/**
 * Manual entry, as a first-class provider.
 *
 * Accounts no provider can supply — a bank account, a fixed deposit, a
 * PPF/NPS balance, an insurance policy, a loan, real estate — are
 * entered by hand, and that path must stay complete: the household
 * already has `FamilyAccount` (the registry entry),
 * `ManualAssetHolding` (the valued asset, with valuation basis and
 * source) and the ledger import gate (transactions, with duplicate
 * detection). This module does not duplicate any of that. It only gives
 * manual entry the same bookkeeping every provider sync gets: a
 * connection record in the registry and a run in the sync history, so
 * an operator can see, in one place, which accounts came from a
 * provider and which were entered by hand, and when each was last
 * reviewed.
 *
 * The manual provider never talks to a network, needs no credentials,
 * and has no discovery: the operator creates the connection explicitly
 * for a family account that already exists.
 */

export const MANUAL_ENTRY_PROVIDER_ID = 'manual-entry';

export const MANUAL_ENTRY_DESCRIPTOR: AccountProviderDescriptor = {
    id: MANUAL_ENTRY_PROVIDER_ID,
    name: 'Manual entry',
    version: '1',
    accountKinds: [
        'bank',
        'fixed-deposit',
        'ppf',
        'nps',
        'insurance',
        'loan',
        'liability',
        'real-estate',
        'other-manual',
        'broker',
        'mutual-fund',
        'demat',
    ],
    capabilities: ['manual-entry', 'discover-accounts'],
    authMethod: 'manual',
    documentationUrl:
        'https://github.com/SRSekhar/Personal-Family-Office/blob/main/docs/operations/account-integrations.md',
    termsUrl:
        'https://github.com/SRSekhar/Personal-Family-Office/blob/main/docs/operations/account-integrations.md',
    accessCost: 'free',
    note: 'Hand-entered accounts. Values come from the household, with valuation basis and source recorded on each holding; nothing is fetched and nothing is inferred.',
};

/** Create the connection record for a manually entered family account. The connection starts `connected`: there is no session to establish and no credential to store. */
export function createManualAccountConnection(input: {
    readonly connectionId: string;
    readonly familyAccountId: string;
    readonly displayName: string;
    readonly kind: FinancialAccountKind;
    readonly currency: string;
    readonly createdAt: Date;
    readonly note?: string;
}): AccountConnection {
    const created = createAccountConnection({
        connectionId: input.connectionId,
        providerId: MANUAL_ENTRY_PROVIDER_ID,
        providerName: 'Manual entry',
        familyAccountId: input.familyAccountId,
        providerAccountId: `manual:${input.familyAccountId}`,
        displayName: input.displayName,
        kind: input.kind,
        currency: input.currency,
        createdAt: input.createdAt,
        ...(input.note === undefined ? {} : { note: input.note }),
    });
    const connecting = transitionAccountConnection(created, 'connecting', input.createdAt);
    return transitionAccountConnection(connecting, 'connected', input.createdAt);
}

/** Record a manual review as a sync run: the operator verified `holdingsReviewed` manual holdings for the connection. Failures to verify are recorded as errors, and the run is `partial` when any were recorded. */
export function recordManualReviewRun(input: {
    readonly runId: string;
    readonly connectionId: string;
    readonly startedAt: Date;
    readonly finishedAt: Date;
    readonly holdingsReviewed: number;
    readonly errors?: ReadonlyArray<{
        readonly code: string;
        readonly message: string;
        readonly recordRef?: string;
    }>;
}): AccountSyncRun {
    const errors = input.errors ?? [];
    return createAccountSyncRun({
        runId: input.runId,
        connectionId: input.connectionId,
        providerId: MANUAL_ENTRY_PROVIDER_ID,
        startedAt: input.startedAt,
        finishedAt: input.finishedAt,
        status: errors.length === 0 ? 'succeeded' : 'partial',
        accountsDiscovered: 1,
        holdingsFetched: input.holdingsReviewed,
        transactionsFetched: 0,
        transactionsImported: 0,
        transactionsRejected: 0,
        duplicatesSkipped: 0,
        proposalsCreated: 0,
        errors,
    });
}
