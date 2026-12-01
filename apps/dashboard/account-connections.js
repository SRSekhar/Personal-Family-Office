/**
 * Account connections & sync runs (Mission 8): dashboard-side mirror
 * of `AccountConnection` / `AccountSyncHistory` in `@pfo/accounts`.
 *
 * A connection is configuration, not a financial record: it says
 * *where* data comes from and *how* to reach it. It never carries a
 * balance, a holding or a transaction — those live in the ledger and
 * the store. It never carries credential material either: a
 * `credentialReference` is the opaque handle minted by the platform
 * credential store, or absent when the connection needs no
 * credentials (manual entry). The dashboard holds no live provider
 * credentials and runs no live sync: this view records connection
 * descriptors and sync-run outcomes produced elsewhere (the accounts
 * package, or a provider sync the operator ran) and shows them. A
 * connection whose state is `connected` here means the descriptor
 * says so; it is not proof of a live session.
 *
 * Connection states and transitions mirror the model exactly:
 * `disconnected` → `connecting`/`revoked`,
 * `connecting` → `connected`/`error`/`disconnected`/`revoked`,
 * `connected` → `expired`/`error`/`disconnected`/`revoked`,
 * `expired` → `connecting`/`revoked`, `error` → `connecting`/`revoked`,
 * `revoked` is terminal. Sync history is append-only: saving can
 * only add runs, never drop or rewrite one.
 *
 * Differences from the TypeScript model, all deliberate:
 * - Dates are canonical ISO-8601 UTC strings here (the model takes
 *   `Date` objects, except `requireCanonicalTimestamp` in the model
 *   which already normalizes to ISO strings).
 * - The credential reference is validated as an opaque handle only
 *   (`referenceId`, `kind`, `storedAt`); the dashboard never reads,
 *   stores or displays credential material.
 */

export const ACCOUNT_CONNECTION_COLLECTION_MAX_BYTES = 10 * 1024 * 1024;
export const ACCOUNT_SYNC_HISTORY_MAX_BYTES = 10 * 1024 * 1024;

const FINANCIAL_ACCOUNT_KINDS = [
    'broker',
    'mutual-fund',
    'demat',
    'bank',
    'fixed-deposit',
    'ppf',
    'nps',
    'insurance',
    'loan',
    'liability',
    'real-estate',
    'other-manual',
];

const CONNECTION_STATES = [
    'disconnected',
    'connecting',
    'connected',
    'expired',
    'error',
    'revoked',
];

const ALLOWED_TRANSITIONS = {
    disconnected: ['connecting', 'revoked'],
    connecting: ['connected', 'error', 'disconnected', 'revoked'],
    connected: ['expired', 'error', 'disconnected', 'revoked'],
    expired: ['connecting', 'revoked'],
    error: ['connecting', 'revoked'],
    revoked: [],
};

const SYNC_STATUSES = ['succeeded', 'partial', 'failed'];

export function createAccountConnection(input) {
    const connectionId = requireNonEmptyString(input?.connectionId, 'Connection connectionId');
    const providerId = requireNonEmptyString(input?.providerId, 'Connection providerId');
    const providerName = requireNonEmptyString(input?.providerName, 'Connection providerName');
    const familyAccountId = requireNonEmptyString(
        input?.familyAccountId,
        'Connection familyAccountId',
    );
    const providerAccountId = requireNonEmptyString(
        input?.providerAccountId,
        'Connection providerAccountId',
    );
    const displayName = requireNonEmptyString(input?.displayName, 'Connection displayName');
    const kind = requireFinancialAccountKind(input?.kind, 'Connection kind');
    const currency = requireNonEmptyString(input?.currency, 'Connection currency');
    const createdAt = requireCanonicalTimestampString(
        input?.createdAt,
        'Connection createdAt',
    );
    let credentialReference;
    if (input?.credentialReference !== undefined) {
        credentialReference = validateCredentialReference(input.credentialReference);
    }
    const note = input?.note?.trim();
    if (input?.note !== undefined && (note === undefined || note === '')) {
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

export function transitionAccountConnection(connection, to, at) {
    validateAccountConnection(connection);
    if (!CONNECTION_STATES.includes(to)) {
        throw new RangeError(`Connection state "${to}" is not supported.`);
    }
    if (!ALLOWED_TRANSITIONS[connection.state].includes(to)) {
        throw new RangeError(
            `Connection "${connection.connectionId}" cannot move from "${connection.state}" to "${to}".`,
        );
    }
    const updatedAt = requireCanonicalTimestampString(at, 'Connection transition time');
    return { ...connection, state: to, updatedAt };
}

/** Record a completed sync on the connection. The run itself lives in the sync history; this only carries the outcome pointer. */
export function recordConnectionSync(connection, outcome) {
    validateAccountConnection(connection);
    const at = requireCanonicalTimestampString(outcome?.at, 'Connection sync time');
    if (!SYNC_STATUSES.includes(outcome?.status)) {
        throw new RangeError('Connection sync status is not supported.');
    }
    return {
        ...connection,
        updatedAt: at,
        lastSyncAt: at,
        lastSyncStatus: outcome.status,
    };
}

export function validateAccountConnection(value) {
    if (!isRecord(value)) {
        throw new RangeError('Account connection must be an object.');
    }
    const connectionId = requireNonEmptyString(value.connectionId, 'Connection connectionId');
    const providerId = requireNonEmptyString(value.providerId, 'Connection providerId');
    const providerName = requireNonEmptyString(value.providerName, 'Connection providerName');
    const familyAccountId = requireNonEmptyString(
        value.familyAccountId,
        'Connection familyAccountId',
    );
    const providerAccountId = requireNonEmptyString(
        value.providerAccountId,
        'Connection providerAccountId',
    );
    const displayName = requireNonEmptyString(value.displayName, 'Connection displayName');
    const kind = requireFinancialAccountKind(value.kind, 'Connection kind');
    const currency = requireNonEmptyString(value.currency, 'Connection currency');
    const state = value.state;
    if (typeof state !== 'string' || !CONNECTION_STATES.includes(state)) {
        throw new RangeError('Connection state is not supported.');
    }
    const createdAt = requireCanonicalTimestamp(value.createdAt, 'Connection createdAt');
    const updatedAt = requireCanonicalTimestamp(value.updatedAt, 'Connection updatedAt');
    let credentialReference;
    if (value.credentialReference !== undefined) {
        credentialReference = validateCredentialReference(value.credentialReference);
    }
    const lastSyncAt =
        value.lastSyncAt === undefined
            ? undefined
            : requireCanonicalTimestamp(value.lastSyncAt, 'Connection lastSyncAt');
    const lastSyncStatus = value.lastSyncStatus;
    if (
        lastSyncStatus !== undefined &&
        lastSyncStatus !== 'succeeded' &&
        lastSyncStatus !== 'partial' &&
        lastSyncStatus !== 'failed'
    ) {
        throw new RangeError('Connection lastSyncStatus is not supported.');
    }
    const note = value.note;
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
        state,
        ...(credentialReference === undefined ? {} : { credentialReference }),
        createdAt,
        updatedAt,
        ...(lastSyncAt === undefined ? {} : { lastSyncAt }),
        ...(lastSyncStatus === undefined ? {} : { lastSyncStatus }),
        ...(note === undefined ? {} : { note: note.trim() }),
    };
}

export function createAccountConnectionCollection(connections, createdAt) {
    const created = requireCanonicalTimestampString(
        createdAt,
        'Connection collection createdAt',
    );
    const validated = connections.map((connection) => validateAccountConnection(connection));
    const ids = new Set();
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
        createdAt: created,
        connectionCount: validated.length,
        connections: [...validated].sort((a, b) => a.connectionId.localeCompare(b.connectionId)),
    };
}

export function serializeAccountConnectionCollection(collection) {
    const validated = createAccountConnectionCollection(
        collection?.connections ?? [],
        collection?.createdAt,
    );
    if (validated.connectionCount !== collection?.connectionCount) {
        throw new RangeError(
            'Connection collection connectionCount does not match its connections.',
        );
    }
    return JSON.stringify(validated);
}

export function parseAccountConnectionCollection(text) {
    if (
        typeof text !== 'string' ||
        new TextEncoder().encode(text).length > ACCOUNT_CONNECTION_COLLECTION_MAX_BYTES
    ) {
        throw new RangeError(
            `Account connection collection exceeds the ${String(ACCOUNT_CONNECTION_COLLECTION_MAX_BYTES / 1024 / 1024)} MiB size limit.`,
        );
    }
    let parsed;
    try {
        parsed = JSON.parse(text);
    } catch {
        throw new RangeError('Connection collection is not valid JSON.');
    }
    if (!isRecord(parsed)) {
        throw new RangeError('Connection collection must be a JSON object.');
    }
    if (parsed.schemaVersion !== 1) {
        throw new RangeError('Connection collection schemaVersion must be 1.');
    }
    if (typeof parsed.createdAt !== 'string' || Number.isNaN(Date.parse(parsed.createdAt))) {
        throw new RangeError('Connection collection createdAt must be a valid ISO-8601 timestamp.');
    }
    if (!Array.isArray(parsed.connections)) {
        throw new RangeError('Connection collection connections must be an array.');
    }
    const collection = createAccountConnectionCollection(
        parsed.connections,
        new Date(parsed.createdAt).toISOString(),
    );
    if (parsed.connectionCount !== collection.connectionCount) {
        throw new RangeError(
            'Connection collection connectionCount does not match its connections.',
        );
    }
    return collection;
}

export function validateAccountSyncRun(value) {
    if (!isRecord(value)) {
        throw new RangeError('Sync run must be an object.');
    }
    const runId = requireNonEmptyString(value.runId, 'Sync run runId');
    const connectionId = requireNonEmptyString(value.connectionId, 'Sync run connectionId');
    const providerId = requireNonEmptyString(value.providerId, 'Sync run providerId');
    const startedAt = requireCanonicalTimestamp(value.startedAt, 'Sync run startedAt');
    const finishedAt = requireCanonicalTimestamp(value.finishedAt, 'Sync run finishedAt');
    if (new Date(finishedAt).getTime() < new Date(startedAt).getTime()) {
        throw new RangeError('Sync run finishedAt cannot precede startedAt.');
    }
    const status = value.status;
    if (!SYNC_STATUSES.includes(status)) {
        throw new RangeError('Sync run status is not supported.');
    }
    const errors = value.errors;
    if (!Array.isArray(errors)) {
        throw new RangeError('Sync run errors must be an array.');
    }
    const validatedErrors = errors.map((entry) => {
        if (!isRecord(entry)) {
            throw new RangeError('Sync run error entry must be an object.');
        }
        const code = requireNonEmptyString(entry.code, 'Sync run error code');
        const message = requireNonEmptyString(entry.message, 'Sync run error message');
        const recordRef = entry.recordRef;
        if (
            recordRef !== undefined &&
            (typeof recordRef !== 'string' || recordRef.trim().length === 0)
        ) {
            throw new RangeError(
                'Sync run error recordRef must be a non-empty string when provided.',
            );
        }
        return {
            code,
            message,
            ...(recordRef === undefined ? {} : { recordRef: recordRef.trim() }),
        };
    });
    return {
        runId,
        connectionId,
        providerId,
        startedAt,
        finishedAt,
        status,
        accountsDiscovered: requireNonNegativeInteger(
            value.accountsDiscovered,
            'Sync run accountsDiscovered',
        ),
        holdingsFetched: requireNonNegativeInteger(
            value.holdingsFetched,
            'Sync run holdingsFetched',
        ),
        transactionsFetched: requireNonNegativeInteger(
            value.transactionsFetched,
            'Sync run transactionsFetched',
        ),
        transactionsImported: requireNonNegativeInteger(
            value.transactionsImported,
            'Sync run transactionsImported',
        ),
        transactionsRejected: requireNonNegativeInteger(
            value.transactionsRejected,
            'Sync run transactionsRejected',
        ),
        duplicatesSkipped: requireNonNegativeInteger(
            value.duplicatesSkipped,
            'Sync run duplicatesSkipped',
        ),
        proposalsCreated: requireNonNegativeInteger(
            value.proposalsCreated,
            'Sync run proposalsCreated',
        ),
        errors: validatedErrors,
    };
}

export function createAccountSyncRun(input) {
    return validateAccountSyncRun({
        runId: input?.runId,
        connectionId: input?.connectionId,
        providerId: input?.providerId,
        startedAt: input?.startedAt,
        finishedAt: input?.finishedAt,
        status: input?.status,
        accountsDiscovered: input?.accountsDiscovered,
        holdingsFetched: input?.holdingsFetched,
        transactionsFetched: input?.transactionsFetched,
        transactionsImported: input?.transactionsImported,
        transactionsRejected: input?.transactionsRejected,
        duplicatesSkipped: input?.duplicatesSkipped,
        proposalsCreated: input?.proposalsCreated,
        errors: input?.errors,
    });
}

export function createAccountSyncHistory(runs, createdAt) {
    const created = requireCanonicalTimestampString(createdAt, 'Sync history createdAt');
    const validated = runs.map((run) => validateAccountSyncRun(run));
    const ids = new Set();
    for (const run of validated) {
        if (ids.has(run.runId)) {
            throw new RangeError(`Sync history has a duplicate run id "${run.runId}".`);
        }
        ids.add(run.runId);
    }
    return {
        schemaVersion: 1,
        createdAt: created,
        runCount: validated.length,
        runs: [...validated].sort((a, b) => a.startedAt.localeCompare(b.startedAt)),
    };
}

export function appendAccountSyncRun(history, run) {
    const validated = validateAccountSyncRun(run);
    if (history.runs.some((existing) => existing.runId === validated.runId)) {
        throw new RangeError(`Sync history already contains run id "${validated.runId}".`);
    }
    return createAccountSyncHistory([...history.runs, validated], history.createdAt);
}

export function assertAccountSyncHistoryExtends(existing, next) {
    if (next.runs.length < existing.runs.length) {
        throw new RangeError(
            'Sync history replacement drops stored runs; saving can only append runs.',
        );
    }
    for (let index = 0; index < existing.runs.length; index += 1) {
        const before = existing.runs[index];
        const after = next.runs[index];
        if (JSON.stringify(before) !== JSON.stringify(after)) {
            throw new RangeError(
                `Sync history replacement rewrites stored run "${before?.runId ?? String(index)}"; saving can only append runs.`,
            );
        }
    }
}

export function serializeAccountSyncHistory(history) {
    const validated = createAccountSyncHistory(history?.runs ?? [], history?.createdAt);
    if (validated.runCount !== history?.runCount) {
        throw new RangeError('Sync history runCount does not match its runs.');
    }
    return JSON.stringify(validated);
}

export function parseAccountSyncHistory(text) {
    if (
        typeof text !== 'string' ||
        new TextEncoder().encode(text).length > ACCOUNT_SYNC_HISTORY_MAX_BYTES
    ) {
        throw new RangeError(
            `Account sync history exceeds the ${String(ACCOUNT_SYNC_HISTORY_MAX_BYTES / 1024 / 1024)} MiB size limit.`,
        );
    }
    let parsed;
    try {
        parsed = JSON.parse(text);
    } catch {
        throw new RangeError('Sync history is not valid JSON.');
    }
    if (!isRecord(parsed)) {
        throw new RangeError('Sync history must be a JSON object.');
    }
    if (parsed.schemaVersion !== 1) {
        throw new RangeError('Sync history schemaVersion must be 1.');
    }
    if (typeof parsed.createdAt !== 'string' || Number.isNaN(Date.parse(parsed.createdAt))) {
        throw new RangeError('Sync history createdAt must be a valid ISO-8601 timestamp.');
    }
    if (!Array.isArray(parsed.runs)) {
        throw new RangeError('Sync history runs must be an array.');
    }
    const history = createAccountSyncHistory(
        parsed.runs,
        new Date(parsed.createdAt).toISOString(),
    );
    if (parsed.runCount !== history.runCount) {
        throw new RangeError('Sync history runCount does not match its runs.');
    }
    return history;
}

/**
 * Validate an opaque credential-store handle. Only the shape is
 * checked: `referenceId` names the stored material inside the store
 * that minted it, `kind` names what kind of material it points at,
 * `storedAt` is when it was stored. The material itself is never
 * present here, never read, and never displayed.
 */
export function validateCredentialReference(value) {
    if (!isRecord(value)) {
        throw new RangeError('Credential reference must be an object.');
    }
    const referenceId = requireNonEmptyString(
        value.referenceId,
        'Credential reference referenceId',
    );
    const kind = requireNonEmptyString(value.kind, 'Credential reference kind');
    const storedAt = requireCanonicalTimestampString(
        value.storedAt,
        'Credential reference storedAt',
    );
    return { referenceId, kind, storedAt };
}

function requireFinancialAccountKind(value, label) {
    if (typeof value !== 'string' || !FINANCIAL_ACCOUNT_KINDS.includes(value)) {
        throw new RangeError(`${label} must be one of: ${FINANCIAL_ACCOUNT_KINDS.join(', ')}.`);
    }
    return value;
}

function requireNonEmptyString(value, label) {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new RangeError(`${label} must be a non-empty string.`);
    }
    return value.trim();
}

function requireCanonicalTimestamp(value, label) {
    if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
        throw new RangeError(`${label} must be a valid ISO-8601 timestamp.`);
    }
    return new Date(value).toISOString();
}

function requireCanonicalTimestampString(value, label) {
    if (typeof value !== 'string') {
        throw new RangeError(`${label} must be a canonical ISO-8601 UTC timestamp.`);
    }
    const date = new Date(value);
    if (!Number.isFinite(date.getTime()) || date.toISOString() !== value) {
        throw new RangeError(`${label} must be a canonical ISO-8601 UTC timestamp.`);
    }
    return value;
}

function requireNonNegativeInteger(value, label) {
    if (!Number.isSafeInteger(value) || value < 0) {
        throw new RangeError(`${label} must be a non-negative integer.`);
    }
    return value;
}

function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
