/**
 * Append-only sync history.
 *
 * Every sync — provider or manual — writes exactly one run record when it
 * finishes (or fails). Runs are never edited, deleted or reordered: a
 * later run that corrects an earlier one is a new run, and the history
 * shows both. Counts are recomputed on every parse, so a stored history
 * that invents a count or drops a run is refused, never repaired.
 */

export interface AccountSyncErrorEntry {
    readonly code: string;
    readonly message: string;
    /** Provider record the error concerns, when known. Never credential material. */
    readonly recordRef?: string;
}

export interface AccountSyncRun {
    readonly runId: string;
    readonly connectionId: string;
    readonly providerId: string;
    readonly startedAt: string;
    readonly finishedAt: string;
    readonly status: 'succeeded' | 'partial' | 'failed';
    readonly accountsDiscovered: number;
    readonly holdingsFetched: number;
    readonly transactionsFetched: number;
    readonly transactionsImported: number;
    readonly transactionsRejected: number;
    readonly duplicatesSkipped: number;
    readonly proposalsCreated: number;
    readonly errors: readonly AccountSyncErrorEntry[];
}

export interface AccountSyncHistory {
    readonly schemaVersion: 1;
    readonly createdAt: string;
    readonly runCount: number;
    readonly runs: readonly AccountSyncRun[];
}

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
    return new Date(value).toISOString();
}

function requireNonNegativeInteger(value: unknown, label: string): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
        throw new RangeError(`${label} must be a non-negative integer.`);
    }
    return value;
}

export function validateAccountSyncRun(value: unknown): AccountSyncRun {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new RangeError('Sync run must be an object.');
    }
    const record = value as Record<string, unknown>;
    const runId = requireNonEmptyString(record['runId'], 'Sync run runId');
    const connectionId = requireNonEmptyString(record['connectionId'], 'Sync run connectionId');
    const providerId = requireNonEmptyString(record['providerId'], 'Sync run providerId');
    const startedAt = requireCanonicalTimestamp(record['startedAt'], 'Sync run startedAt');
    const finishedAt = requireCanonicalTimestamp(record['finishedAt'], 'Sync run finishedAt');
    if (new Date(finishedAt).getTime() < new Date(startedAt).getTime()) {
        throw new RangeError('Sync run finishedAt cannot precede startedAt.');
    }
    const status = record['status'];
    if (status !== 'succeeded' && status !== 'partial' && status !== 'failed') {
        throw new RangeError('Sync run status is not supported.');
    }
    const errors = record['errors'];
    if (!Array.isArray(errors)) {
        throw new RangeError('Sync run errors must be an array.');
    }
    const validatedErrors: AccountSyncErrorEntry[] = errors.map((entry) => {
        if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
            throw new RangeError('Sync run error entry must be an object.');
        }
        const errorRecord = entry as Record<string, unknown>;
        const code = requireNonEmptyString(errorRecord['code'], 'Sync run error code');
        const message = requireNonEmptyString(errorRecord['message'], 'Sync run error message');
        const recordRef = errorRecord['recordRef'];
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
        status: status,
        accountsDiscovered: requireNonNegativeInteger(
            record['accountsDiscovered'],
            'Sync run accountsDiscovered',
        ),
        holdingsFetched: requireNonNegativeInteger(
            record['holdingsFetched'],
            'Sync run holdingsFetched',
        ),
        transactionsFetched: requireNonNegativeInteger(
            record['transactionsFetched'],
            'Sync run transactionsFetched',
        ),
        transactionsImported: requireNonNegativeInteger(
            record['transactionsImported'],
            'Sync run transactionsImported',
        ),
        transactionsRejected: requireNonNegativeInteger(
            record['transactionsRejected'],
            'Sync run transactionsRejected',
        ),
        duplicatesSkipped: requireNonNegativeInteger(
            record['duplicatesSkipped'],
            'Sync run duplicatesSkipped',
        ),
        proposalsCreated: requireNonNegativeInteger(
            record['proposalsCreated'],
            'Sync run proposalsCreated',
        ),
        errors: validatedErrors,
    };
}

export function createAccountSyncRun(input: {
    readonly runId: string;
    readonly connectionId: string;
    readonly providerId: string;
    readonly startedAt: Date;
    readonly finishedAt: Date;
    readonly status: 'succeeded' | 'partial' | 'failed';
    readonly accountsDiscovered: number;
    readonly holdingsFetched: number;
    readonly transactionsFetched: number;
    readonly transactionsImported: number;
    readonly transactionsRejected: number;
    readonly duplicatesSkipped: number;
    readonly proposalsCreated: number;
    readonly errors: readonly AccountSyncErrorEntry[];
}): AccountSyncRun {
    return validateAccountSyncRun({
        runId: input.runId,
        connectionId: input.connectionId,
        providerId: input.providerId,
        startedAt: input.startedAt.toISOString(),
        finishedAt: input.finishedAt.toISOString(),
        status: input.status,
        accountsDiscovered: input.accountsDiscovered,
        holdingsFetched: input.holdingsFetched,
        transactionsFetched: input.transactionsFetched,
        transactionsImported: input.transactionsImported,
        transactionsRejected: input.transactionsRejected,
        duplicatesSkipped: input.duplicatesSkipped,
        proposalsCreated: input.proposalsCreated,
        errors: input.errors,
    });
}

export function createAccountSyncHistory(
    runs: readonly AccountSyncRun[],
    createdAt: Date,
): AccountSyncHistory {
    if (!(createdAt instanceof Date) || !Number.isFinite(createdAt.getTime())) {
        throw new RangeError('Sync history createdAt must be a valid Date.');
    }
    const validated = runs.map((run) => validateAccountSyncRun(run));
    const ids = new Set<string>();
    for (const run of validated) {
        if (ids.has(run.runId)) {
            throw new RangeError(`Sync history has a duplicate run id "${run.runId}".`);
        }
        ids.add(run.runId);
    }
    return {
        schemaVersion: 1,
        createdAt: createdAt.toISOString(),
        runCount: validated.length,
        runs: [...validated].sort((a, b) => a.startedAt.localeCompare(b.startedAt)),
    };
}

/** Append one run. The new history must extend the old one — same runs, same order, plus the new run — so a save can only add history, never drop or rewrite it. */
export function appendAccountSyncRun(
    history: AccountSyncHistory,
    run: AccountSyncRun,
): AccountSyncHistory {
    const validated = validateAccountSyncRun(run);
    if (history.runs.some((existing) => existing.runId === validated.runId)) {
        throw new RangeError(`Sync history already contains run id "${validated.runId}".`);
    }
    return createAccountSyncHistory([...history.runs, validated], new Date(history.createdAt));
}

export function assertAccountSyncHistoryExtends(
    existing: AccountSyncHistory,
    next: AccountSyncHistory,
): void {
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

export function serializeAccountSyncHistory(history: AccountSyncHistory): string {
    const validated = createAccountSyncHistory(history.runs, new Date(history.createdAt));
    if (validated.runCount !== history.runCount) {
        throw new RangeError('Sync history runCount does not match its runs.');
    }
    return JSON.stringify(validated);
}

export function parseAccountSyncHistory(text: string): AccountSyncHistory {
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch {
        throw new RangeError('Sync history is not valid JSON.');
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        throw new RangeError('Sync history must be a JSON object.');
    }
    const record = parsed as Record<string, unknown>;
    if (record['schemaVersion'] !== 1) {
        throw new RangeError('Sync history schemaVersion must be 1.');
    }
    if (typeof record['createdAt'] !== 'string' || Number.isNaN(Date.parse(record['createdAt']))) {
        throw new RangeError('Sync history createdAt must be a valid ISO-8601 timestamp.');
    }
    if (!Array.isArray(record['runs'])) {
        throw new RangeError('Sync history runs must be an array.');
    }
    const history = createAccountSyncHistory(
        record['runs'] as readonly AccountSyncRun[],
        new Date(record['createdAt']),
    );
    if (record['runCount'] !== history.runCount) {
        throw new RangeError('Sync history runCount does not match its runs.');
    }
    return history;
}
