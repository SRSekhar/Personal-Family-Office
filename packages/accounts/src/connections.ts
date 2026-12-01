import type { FinancialAccountKind } from './contracts.js';
import { requireFinancialAccountKind } from './contracts.js';
import type { AccountConnectionState } from './connector.js';
import type { CredentialReference } from './credentials.js';
import { validateCredentialReference } from './credentials.js';

/**
 * A provider connection: one family account linked to one provider account.
 *
 * A connection is configuration, not a financial record: it says *where*
 * data comes from and *how* to reach it. It never carries a balance, a
 * holding or a transaction — those live in the ledger and the store.
 * It never carries credential material either: `credentialReference` is
 * the opaque handle minted by the platform credential store, or absent
 * when the connection needs no credentials (manual entry).
 *
 * `providerAccountId` is the provider's own account identifier (for
 * example `kite:AB1234`); `familyAccountId` is the PFO family-account
 * record the provider account is linked to. Both must be set before a
 * sync can run: an unlinked provider account is discovered, never
 * silently attached to a family account.
 */

export interface AccountConnection {
    readonly connectionId: string;
    readonly providerId: string;
    readonly providerName: string;
    readonly familyAccountId: string;
    readonly providerAccountId: string;
    readonly displayName: string;
    readonly kind: FinancialAccountKind;
    readonly currency: string;
    readonly state: AccountConnectionState;
    readonly credentialReference?: CredentialReference;
    /** Canonical ISO-8601 UTC timestamp the connection was created. */
    readonly createdAt: string;
    /** Canonical ISO-8601 UTC timestamp the connection record last changed. */
    readonly updatedAt: string;
    /** Canonical ISO-8601 UTC timestamp of the last completed sync, when any. */
    readonly lastSyncAt?: string;
    /** Outcome of the last completed sync run, when any. */
    readonly lastSyncStatus?: 'succeeded' | 'partial' | 'failed';
    readonly note?: string;
}

export interface CreateAccountConnectionInput {
    readonly connectionId: string;
    readonly providerId: string;
    readonly providerName: string;
    readonly familyAccountId: string;
    readonly providerAccountId: string;
    readonly displayName: string;
    readonly kind: FinancialAccountKind;
    readonly currency: string;
    readonly credentialReference?: CredentialReference;
    readonly createdAt: Date;
    readonly note?: string;
}

const CONNECTION_STATES: readonly AccountConnectionState[] = [
    'disconnected',
    'connecting',
    'connected',
    'expired',
    'error',
    'revoked',
];

/** Allowed state transitions. `revoked` is terminal; `expired` can only leave by a fresh login (`connecting`); `error` retries from `connecting`. */
const ALLOWED_TRANSITIONS: Readonly<
    Record<AccountConnectionState, readonly AccountConnectionState[]>
> = {
    disconnected: ['connecting', 'revoked'],
    connecting: ['connected', 'error', 'disconnected', 'revoked'],
    connected: ['expired', 'error', 'disconnected', 'revoked'],
    expired: ['connecting', 'revoked'],
    error: ['connecting', 'revoked'],
    revoked: [],
};

function requireNonEmptyString(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new RangeError(`${label} must be a non-empty string.`);
    }
    return value.trim();
}

function requireCanonicalTimestamp(value: unknown, label: string): string {
    if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
        throw new RangeError(`${label} must be a valid ISO-8601 timestamp.`);
    }
    const parsed = new Date(value);
    return parsed.toISOString();
}

export function createAccountConnection(input: CreateAccountConnectionInput): AccountConnection {
    const connectionId = requireNonEmptyString(input.connectionId, 'Connection connectionId');
    const providerId = requireNonEmptyString(input.providerId, 'Connection providerId');
    const providerName = requireNonEmptyString(input.providerName, 'Connection providerName');
    const familyAccountId = requireNonEmptyString(
        input.familyAccountId,
        'Connection familyAccountId',
    );
    const providerAccountId = requireNonEmptyString(
        input.providerAccountId,
        'Connection providerAccountId',
    );
    const displayName = requireNonEmptyString(input.displayName, 'Connection displayName');
    const kind = requireFinancialAccountKind(input.kind, 'Connection kind');
    const currency = requireNonEmptyString(input.currency, 'Connection currency');
    if (!(input.createdAt instanceof Date) || !Number.isFinite(input.createdAt.getTime())) {
        throw new RangeError('Connection createdAt must be a valid Date.');
    }
    const createdAt = input.createdAt.toISOString();
    let credentialReference: CredentialReference | undefined;
    if (input.credentialReference !== undefined) {
        credentialReference = validateCredentialReference(input.credentialReference);
    }
    const note = input.note?.trim();
    if (input.note !== undefined && (note === undefined || note === '')) {
        throw new RangeError('Connection note must be non-empty when provided.');
    }
    return {
        connectionId,
        providerId,
        providerName,
        familyAccountId,
        providerAccountId,
        displayName,
        kind,
        currency,
        state: 'disconnected',
        ...(credentialReference === undefined ? {} : { credentialReference }),
        createdAt,
        updatedAt: createdAt,
        ...(note === undefined ? {} : { note }),
    };
}

export function transitionAccountConnection(
    connection: AccountConnection,
    to: AccountConnectionState,
    at: Date,
): AccountConnection {
    validateAccountConnection(connection);
    if (!CONNECTION_STATES.includes(to)) {
        throw new RangeError(`Connection state "${to}" is not supported.`);
    }
    if (!ALLOWED_TRANSITIONS[connection.state].includes(to)) {
        throw new RangeError(
            `Connection "${connection.connectionId}" cannot move from "${connection.state}" to "${to}".`,
        );
    }
    if (!(at instanceof Date) || !Number.isFinite(at.getTime())) {
        throw new RangeError('Connection transition time must be a valid Date.');
    }
    return { ...connection, state: to, updatedAt: at.toISOString() };
}

/** Record a completed sync on the connection. The run itself lives in the sync history; this only carries the outcome pointer. */
export function recordConnectionSync(
    connection: AccountConnection,
    outcome: { readonly at: Date; readonly status: 'succeeded' | 'partial' | 'failed' },
): AccountConnection {
    validateAccountConnection(connection);
    if (!(outcome.at instanceof Date) || !Number.isFinite(outcome.at.getTime())) {
        throw new RangeError('Connection sync time must be a valid Date.');
    }
    return {
        ...connection,
        updatedAt: outcome.at.toISOString(),
        lastSyncAt: outcome.at.toISOString(),
        lastSyncStatus: outcome.status,
    };
}

export function validateAccountConnection(value: unknown): AccountConnection {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new RangeError('Account connection must be an object.');
    }
    const record = value as Record<string, unknown>;
    const connectionId = requireNonEmptyString(record['connectionId'], 'Connection connectionId');
    const providerId = requireNonEmptyString(record['providerId'], 'Connection providerId');
    const providerName = requireNonEmptyString(record['providerName'], 'Connection providerName');
    const familyAccountId = requireNonEmptyString(
        record['familyAccountId'],
        'Connection familyAccountId',
    );
    const providerAccountId = requireNonEmptyString(
        record['providerAccountId'],
        'Connection providerAccountId',
    );
    const displayName = requireNonEmptyString(record['displayName'], 'Connection displayName');
    const kind = requireFinancialAccountKind(record['kind'], 'Connection kind');
    const currency = requireNonEmptyString(record['currency'], 'Connection currency');
    const state = record['state'];
    if (typeof state !== 'string' || !(CONNECTION_STATES as readonly string[]).includes(state)) {
        throw new RangeError('Connection state is not supported.');
    }
    const createdAt = requireCanonicalTimestamp(record['createdAt'], 'Connection createdAt');
    const updatedAt = requireCanonicalTimestamp(record['updatedAt'], 'Connection updatedAt');
    let credentialReference: CredentialReference | undefined;
    if (record['credentialReference'] !== undefined) {
        credentialReference = validateCredentialReference(record['credentialReference']);
    }
    const lastSyncAt =
        record['lastSyncAt'] === undefined
            ? undefined
            : requireCanonicalTimestamp(record['lastSyncAt'], 'Connection lastSyncAt');
    const lastSyncStatus = record['lastSyncStatus'];
    if (
        lastSyncStatus !== undefined &&
        lastSyncStatus !== 'succeeded' &&
        lastSyncStatus !== 'partial' &&
        lastSyncStatus !== 'failed'
    ) {
        throw new RangeError('Connection lastSyncStatus is not supported.');
    }
    const note = record['note'];
    if (note !== undefined && (typeof note !== 'string' || note.trim().length === 0)) {
        throw new RangeError('Connection note must be a non-empty string when provided.');
    }
    return {
        connectionId,
        providerId,
        providerName,
        familyAccountId,
        providerAccountId,
        displayName,
        kind,
        currency,
        state: state as AccountConnectionState,
        ...(credentialReference === undefined ? {} : { credentialReference }),
        createdAt,
        updatedAt,
        ...(lastSyncAt === undefined ? {} : { lastSyncAt }),
        ...(lastSyncStatus === undefined ? {} : { lastSyncStatus: lastSyncStatus }),
        ...(note === undefined ? {} : { note: note.trim() }),
    };
}

export interface AccountConnectionCollection {
    readonly schemaVersion: 1;
    readonly createdAt: string;
    readonly connectionCount: number;
    readonly connections: readonly AccountConnection[];
}

export function createAccountConnectionCollection(
    connections: readonly AccountConnection[],
    createdAt: Date,
): AccountConnectionCollection {
    if (!(createdAt instanceof Date) || !Number.isFinite(createdAt.getTime())) {
        throw new RangeError('Connection collection createdAt must be a valid Date.');
    }
    const validated = connections.map((connection) => validateAccountConnection(connection));
    const ids = new Set<string>();
    for (const connection of validated) {
        if (ids.has(connection.connectionId)) {
            throw new RangeError(
                `Connection collection has a duplicate connection id "${connection.connectionId}".`,
            );
        }
        ids.add(connection.connectionId);
    }
    return {
        schemaVersion: 1,
        createdAt: createdAt.toISOString(),
        connectionCount: validated.length,
        connections: [...validated].sort((a, b) => a.connectionId.localeCompare(b.connectionId)),
    };
}

export function serializeAccountConnectionCollection(
    collection: AccountConnectionCollection,
): string {
    const validated = createAccountConnectionCollection(
        collection.connections,
        new Date(collection.createdAt),
    );
    if (validated.connectionCount !== collection.connectionCount) {
        throw new RangeError(
            'Connection collection connectionCount does not match its connections.',
        );
    }
    return JSON.stringify(validated);
}

export function parseAccountConnectionCollection(text: string): AccountConnectionCollection {
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch {
        throw new RangeError('Connection collection is not valid JSON.');
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        throw new RangeError('Connection collection must be a JSON object.');
    }
    const record = parsed as Record<string, unknown>;
    if (record['schemaVersion'] !== 1) {
        throw new RangeError('Connection collection schemaVersion must be 1.');
    }
    if (typeof record['createdAt'] !== 'string' || Number.isNaN(Date.parse(record['createdAt']))) {
        throw new RangeError('Connection collection createdAt must be a valid ISO-8601 timestamp.');
    }
    if (!Array.isArray(record['connections'])) {
        throw new RangeError('Connection collection connections must be an array.');
    }
    const collection = createAccountConnectionCollection(
        record['connections'] as readonly AccountConnection[],
        new Date(record['createdAt']),
    );
    if (record['connectionCount'] !== collection.connectionCount) {
        throw new RangeError(
            'Connection collection connectionCount does not match its connections.',
        );
    }
    return collection;
}
