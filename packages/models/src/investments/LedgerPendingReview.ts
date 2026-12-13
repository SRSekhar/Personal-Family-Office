import type { InvestmentLedger } from './InvestmentLedger.js';
import {
    importInvestmentTransactions,
    type InvestmentTransactionImportOptions,
} from './InvestmentLedger.js';
import {
    investmentTransactionInputToRecord,
    investmentTransactionRecordToInput,
    type InvestmentLedgerTransactionRecord,
    type InvestmentLedgerImportPreview,
} from './InvestmentLedgerImportExport.js';
import type { InvestmentTransactionInput } from './InvestmentTransaction.js';

/**
 * Pending transaction review: the holding pen between an import
 * preview and the ledger.
 *
 * An import preview validates candidates but commits them all at
 * once; there was no durable place to hold candidates for a human
 * decision. This queue is that place. Each item carries one
 * candidate transaction (as a canonical ledger record, re-validated
 * on every read), its provenance (source file, template, import
 * batch, source row) and an append-only audit history.
 *
 * Lifecycle, enforced by every transition and by validation:
 * `pending` → `approved` → `applied`, with `rejected` and
 * `withdrawn` as terminal exits. Committing is a batch operation
 * over the approved items only, and it goes through the same
 * `importInvestmentTransactions` gate a direct import uses — hard
 * duplicates and suspected duplicates are rejected with explicit
 * reasons, and a rejected item stays `approved` so the operator can
 * resolve the conflict and commit again. Nothing here edits a
 * historical transaction: approval only ever adds a new ledger
 * event, and rejection only ever records that the candidate was
 * refused.
 *
 * The queue is a JSON document with recomputed counts, like the
 * correction-proposal log. There is no delete operation: a queue
 * that is no longer needed is left with its items withdrawn or
 * rejected, and its history stays auditable.
 */

export type LedgerPendingReviewStatus =
    'pending' | 'approved' | 'rejected' | 'applied' | 'withdrawn';

export type LedgerPendingReviewAuditAction =
    'created' | 'approved' | 'rejected' | 'applied' | 'withdrawn';

export interface LedgerPendingReviewAuditEntry {
    /** Canonical ISO-8601 UTC timestamp of the action. */
    readonly at: string;
    /** Person or process that took the action. */
    readonly by: string;
    readonly action: LedgerPendingReviewAuditAction;
    readonly note?: string;
}

export interface LedgerPendingReviewItem {
    readonly itemId: string;
    /** Candidate ledger event, stored as a canonical export record. */
    readonly candidate: InvestmentLedgerTransactionRecord;
    readonly sourceName: string;
    /** Zero-based data-row position in the source file, when known. */
    readonly sourceRowIndex?: number;
    readonly templateId?: string;
    readonly importBatchId?: string;
    readonly status: LedgerPendingReviewStatus;
    readonly createdAt: string;
    readonly createdBy: string;
    /** Ledger transaction id created by committing this item. */
    readonly appliedTransactionId?: string;
    /** Canonical timestamp of the commit. */
    readonly appliedAt?: string;
    /** Append-only audit history; first entry is always `created`. */
    readonly history: readonly LedgerPendingReviewAuditEntry[];
}

export interface LedgerPendingReviewQueue {
    readonly schemaVersion: 1;
    readonly sourceName: string;
    readonly createdAt: string;
    readonly itemCount: number;
    readonly pendingCount: number;
    readonly approvedCount: number;
    readonly appliedCount: number;
    readonly rejectedCount: number;
    readonly withdrawnCount: number;
    readonly items: readonly LedgerPendingReviewItem[];
}

export interface CreateLedgerPendingReviewItemInput {
    readonly itemId: string;
    readonly candidate: InvestmentTransactionInput;
    readonly sourceName: string;
    readonly sourceRowIndex?: number;
    readonly templateId?: string;
    readonly importBatchId?: string;
    readonly createdAt: Date;
    readonly createdBy: string;
    readonly note?: string;
}

export interface LedgerPendingReviewCommitResult {
    readonly ledger: InvestmentLedger;
    readonly queue: LedgerPendingReviewQueue;
    readonly committed: ReadonlyArray<{ readonly itemId: string; readonly transactionId: string }>;
    readonly rejected: ReadonlyArray<{
        readonly itemId: string;
        readonly reason: string;
        readonly classification: string;
    }>;
    readonly committedCount: number;
    readonly rejectedCount: number;
}

const STATUSES: readonly LedgerPendingReviewStatus[] = [
    'pending',
    'approved',
    'rejected',
    'applied',
    'withdrawn',
];

const ITEM_FIELDS = [
    'itemId',
    'candidate',
    'sourceName',
    'sourceRowIndex',
    'templateId',
    'importBatchId',
    'status',
    'createdAt',
    'createdBy',
    'appliedTransactionId',
    'appliedAt',
    'history',
] as const;

export function createLedgerPendingReviewItem(
    input: CreateLedgerPendingReviewItemInput,
): LedgerPendingReviewItem {
    const itemId = requireNonEmptyString(input.itemId, 'Pending review item itemId');
    const sourceName = requireNonEmptyString(input.sourceName, 'Pending review item sourceName');
    const createdBy = requireNonEmptyString(input.createdBy, 'Pending review item createdBy');
    const createdAt = requireValidDate(input.createdAt, 'Pending review item createdAt');
    if (
        input.sourceRowIndex !== undefined &&
        (!Number.isSafeInteger(input.sourceRowIndex) || input.sourceRowIndex < 0)
    ) {
        throw new RangeError('Pending review item sourceRowIndex must be a non-negative integer.');
    }
    if (input.templateId !== undefined && input.templateId.trim().length === 0) {
        throw new RangeError('Pending review item templateId must be non-empty when provided.');
    }
    if (input.importBatchId !== undefined && input.importBatchId.trim().length === 0) {
        throw new RangeError('Pending review item importBatchId must be non-empty when provided.');
    }
    const note = input.note?.trim();
    if (input.note !== undefined && note === '') {
        throw new RangeError('Pending review item note must be non-empty when provided.');
    }
    const candidate = investmentTransactionInputToRecord(input.candidate);
    const at = createdAt.toISOString();
    return {
        itemId,
        candidate,
        sourceName,
        ...(input.sourceRowIndex === undefined ? {} : { sourceRowIndex: input.sourceRowIndex }),
        ...(input.templateId === undefined ? {} : { templateId: input.templateId }),
        ...(input.importBatchId === undefined ? {} : { importBatchId: input.importBatchId }),
        status: 'pending',
        createdAt: at,
        createdBy,
        history: [
            {
                at,
                by: createdBy,
                action: 'created',
                ...(note === undefined ? {} : { note }),
            },
        ],
    };
}

export function createLedgerPendingReviewQueue(options: {
    readonly sourceName: string;
    readonly createdAt: Date;
}): LedgerPendingReviewQueue {
    if (typeof options.sourceName !== 'string' || options.sourceName.trim().length === 0) {
        throw new RangeError('Pending review queue requires a non-empty sourceName.');
    }
    if (!(options.createdAt instanceof Date) || !Number.isFinite(options.createdAt.getTime())) {
        throw new RangeError('Pending review queue createdAt must be a valid Date.');
    }
    return {
        schemaVersion: 1,
        sourceName: options.sourceName,
        createdAt: options.createdAt.toISOString(),
        itemCount: 0,
        pendingCount: 0,
        approvedCount: 0,
        appliedCount: 0,
        rejectedCount: 0,
        withdrawnCount: 0,
        items: [],
    };
}

/**
 * Build a queue from an import preview: every valid candidate becomes
 * a pending item in preview order. Preview errors are not candidates
 * and are never queued — they stay in the preview's rejection report.
 * The preview checksum is not carried: the queue re-validates each
 * candidate record on read, and the commit gate re-checks duplicates
 * against the ledger at commit time.
 */
export function createPendingReviewQueueFromPreview(
    preview: InvestmentLedgerImportPreview,
    options: {
        readonly sourceName: string;
        readonly createdAt: Date;
        readonly createdBy: string;
        readonly templateId?: string;
        readonly importBatchId?: string;
    },
): LedgerPendingReviewQueue {
    if (typeof options.sourceName !== 'string' || options.sourceName.trim().length === 0) {
        throw new RangeError('Pending review queue requires a non-empty sourceName.');
    }
    if (preview.sourceName !== options.sourceName) {
        throw new RangeError(
            `Pending review queue sourceName "${options.sourceName}" does not match preview sourceName "${preview.sourceName}".`,
        );
    }
    let queue = createLedgerPendingReviewQueue({
        sourceName: options.sourceName,
        createdAt: options.createdAt,
    });
    preview.candidates.forEach((candidate, index) => {
        const item = createLedgerPendingReviewItem({
            itemId: `review-${String(index + 1).padStart(4, '0')}`,
            candidate,
            sourceName: options.sourceName,
            ...(options.templateId === undefined ? {} : { templateId: options.templateId }),
            ...(options.importBatchId === undefined
                ? {}
                : { importBatchId: options.importBatchId }),
            createdAt: options.createdAt,
            createdBy: options.createdBy,
        });
        queue = appendLedgerPendingReviewItemToQueue(queue, item);
    });
    return queue;
}

export function appendLedgerPendingReviewItemToQueue(
    queue: LedgerPendingReviewQueue,
    item: LedgerPendingReviewItem,
): LedgerPendingReviewQueue {
    validateLedgerPendingReviewQueue(queue);
    validateLedgerPendingReviewItem(item);
    if (queue.items.some((existing) => existing.itemId === item.itemId)) {
        throw new RangeError(
            `Pending review queue already contains item "${item.itemId}"; an item id is recorded once.`,
        );
    }
    return withCounts({ ...queue, items: [...queue.items, item] });
}

export function approveLedgerPendingReviewItem(
    item: LedgerPendingReviewItem,
    options: { readonly by: string; readonly at: Date; readonly note?: string },
): LedgerPendingReviewItem {
    validateLedgerPendingReviewItem(item);
    if (item.status !== 'pending') {
        throw new RangeError(
            `Pending review item "${item.itemId}" cannot be approved from status "${item.status}"; only a pending item can be approved.`,
        );
    }
    return transition(item, 'approved', options);
}

export function rejectLedgerPendingReviewItem(
    item: LedgerPendingReviewItem,
    options: { readonly by: string; readonly at: Date; readonly note?: string },
): LedgerPendingReviewItem {
    validateLedgerPendingReviewItem(item);
    if (item.status !== 'pending') {
        throw new RangeError(
            `Pending review item "${item.itemId}" cannot be rejected from status "${item.status}"; only a pending item can be rejected.`,
        );
    }
    return transition(item, 'rejected', options);
}

export function withdrawLedgerPendingReviewItem(
    item: LedgerPendingReviewItem,
    options: { readonly by: string; readonly at: Date; readonly note?: string },
): LedgerPendingReviewItem {
    validateLedgerPendingReviewItem(item);
    if (item.status !== 'pending' && item.status !== 'approved') {
        throw new RangeError(
            `Pending review item "${item.itemId}" cannot be withdrawn from status "${item.status}"; only a pending or approved item can be withdrawn.`,
        );
    }
    return transition(item, 'withdrawn', options);
}

export function updateLedgerPendingReviewItemInQueue(
    queue: LedgerPendingReviewQueue,
    item: LedgerPendingReviewItem,
): LedgerPendingReviewQueue {
    validateLedgerPendingReviewQueue(queue);
    validateLedgerPendingReviewItem(item);
    const index = queue.items.findIndex((existing) => existing.itemId === item.itemId);
    if (index === -1) {
        throw new RangeError(`Pending review queue has no item "${item.itemId}" to update.`);
    }
    const items = [...queue.items];
    items[index] = item;
    return withCounts({ ...queue, items });
}

/**
 * Commit every approved item through the import gate. The input
 * queue and ledger are never mutated. An item the gate rejects stays
 * `approved` — with the rejection reason reported, never swallowed —
 * so the operator can resolve the conflict and commit again.
 * Suspected duplicates accepted only via the reviewedBy override
 * land in the ledger and count as committed.
 */
export function commitApprovedPendingReviewItems(
    queue: LedgerPendingReviewQueue,
    ledger: InvestmentLedger,
    options: InvestmentTransactionImportOptions & {
        readonly committedBy: string;
        readonly note?: string;
    },
): LedgerPendingReviewCommitResult {
    validateLedgerPendingReviewQueue(queue);
    const committedBy = requireNonEmptyString(options.committedBy, 'Pending review committedBy');
    if (!(options.importedAt instanceof Date) || !Number.isFinite(options.importedAt.getTime())) {
        throw new RangeError('Pending review commit importedAt must be a valid Date.');
    }
    const approved = queue.items.filter((item) => item.status === 'approved');
    if (approved.length === 0) {
        return {
            ledger,
            queue,
            committed: [],
            rejected: [],
            committedCount: 0,
            rejectedCount: 0,
        };
    }
    // Each committed transaction records the pending-review item it
    // came from (Mission 9, sequence 6/7); provenance is not part
    // of the business fingerprint.
    const candidates = approved.map((item) => ({
        ...investmentTransactionRecordToInput(item.candidate),
        provenance: { source: 'pending-review' as const, sourceId: item.itemId },
    }));
    const result = importInvestmentTransactions(ledger, candidates, {
        sourceName: options.sourceName,
        importedAt: options.importedAt,
        ...(options.allowSuspectedDuplicates === undefined
            ? {}
            : { allowSuspectedDuplicates: options.allowSuspectedDuplicates }),
        ...(options.reviewedBy === undefined ? {} : { reviewedBy: options.reviewedBy }),
    });
    const acceptedIds = new Set([
        ...result.accepted.map((transaction) => transaction.id.toString()),
        ...result.acceptedWithReview.map((transaction) => transaction.id.toString()),
    ]);
    const rejectedByIndex = new Map(
        result.rejected.map((rejection) => [rejection.index, rejection] as const),
    );
    const note = options.note?.trim();
    const appliedAt = options.importedAt.toISOString();
    const committed: Array<{ itemId: string; transactionId: string }> = [];
    const rejected: Array<{ itemId: string; reason: string; classification: string }> = [];
    let nextQueue = queue;
    approved.forEach((item, index) => {
        const candidate = candidates[index] as InvestmentTransactionInput;
        const transactionId = candidate.id.toString();
        if (acceptedIds.has(transactionId)) {
            const applied: LedgerPendingReviewItem = {
                ...item,
                status: 'applied',
                appliedTransactionId: transactionId,
                appliedAt,
                history: [
                    ...item.history,
                    {
                        at: appliedAt,
                        by: committedBy,
                        action: 'applied',
                        ...(note === undefined || note === '' ? {} : { note }),
                    },
                ],
            };
            committed.push({ itemId: item.itemId, transactionId });
            nextQueue = updateLedgerPendingReviewItemInQueue(nextQueue, applied);
            return;
        }
        const rejection = rejectedByIndex.get(index);
        rejected.push({
            itemId: item.itemId,
            reason: rejection?.reason ?? 'Candidate was not accepted by the ledger import gate.',
            classification: rejection?.classification ?? 'invalid-transaction',
        });
    });
    return {
        ledger: result.ledger,
        queue: nextQueue,
        committed,
        rejected,
        committedCount: committed.length,
        rejectedCount: rejected.length,
    };
}

export function validateLedgerPendingReviewItem(value: unknown): void {
    if (!isRecord(value)) {
        throw new RangeError('Pending review item must be an object.');
    }
    const unknownKeys = Object.keys(value).filter(
        (key) => !(ITEM_FIELDS as readonly string[]).includes(key),
    );
    if (unknownKeys.length > 0) {
        throw new RangeError(
            `Pending review item has unknown field(s): ${unknownKeys.sort().join(', ')}.`,
        );
    }
    requireNonEmptyString(value['itemId'], 'Pending review item itemId');
    requireNonEmptyString(value['sourceName'], 'Pending review item sourceName');
    requireNonEmptyString(value['createdBy'], 'Pending review item createdBy');
    requireCanonicalTimestampString(value['createdAt'], 'Pending review item createdAt');
    if (
        typeof value['status'] !== 'string' ||
        !(STATUSES as readonly string[]).includes(value['status'])
    ) {
        throw new RangeError('Pending review item status is not supported.');
    }
    if (
        value['sourceRowIndex'] !== undefined &&
        (!Number.isSafeInteger(value['sourceRowIndex']) || (value['sourceRowIndex'] as number) < 0)
    ) {
        throw new RangeError('Pending review item sourceRowIndex must be a non-negative integer.');
    }
    for (const key of ['templateId', 'importBatchId'] as const) {
        if (
            value[key] !== undefined &&
            (typeof value[key] !== 'string' || value[key].trim().length === 0)
        ) {
            throw new RangeError(`Pending review item ${key} must be non-empty when provided.`);
        }
    }
    // Re-validating the candidate record proves it is still a valid
    // ledger event; a hand-edited candidate fails here, not at commit.
    investmentTransactionRecordToInput(value['candidate']);
    if (value['status'] === 'applied') {
        requireNonEmptyString(
            value['appliedTransactionId'],
            'Pending review item appliedTransactionId',
        );
        requireCanonicalTimestampString(value['appliedAt'], 'Pending review item appliedAt');
    } else {
        if (value['appliedTransactionId'] !== undefined || value['appliedAt'] !== undefined) {
            throw new RangeError(
                'Pending review item appliedTransactionId and appliedAt belong only to applied items.',
            );
        }
    }
    validateHistory(value['history'], value as unknown as LedgerPendingReviewItem);
}

export function validateLedgerPendingReviewQueue(value: unknown): void {
    if (!isRecord(value)) {
        throw new RangeError('Pending review queue must be an object.');
    }
    const unknownKeys = Object.keys(value).filter(
        (key) =>
            ![
                'schemaVersion',
                'sourceName',
                'createdAt',
                'itemCount',
                'pendingCount',
                'approvedCount',
                'appliedCount',
                'rejectedCount',
                'withdrawnCount',
                'items',
            ].includes(key),
    );
    if (unknownKeys.length > 0) {
        throw new RangeError(
            `Pending review queue has unknown field(s): ${unknownKeys.sort().join(', ')}.`,
        );
    }
    if (value['schemaVersion'] !== 1) {
        throw new RangeError('Pending review queue schemaVersion must be 1.');
    }
    if (typeof value['sourceName'] !== 'string' || value['sourceName'].trim().length === 0) {
        throw new RangeError('Pending review queue requires a non-empty sourceName.');
    }
    requireCanonicalTimestampString(value['createdAt'], 'Pending review queue createdAt');
    for (const key of [
        'itemCount',
        'pendingCount',
        'approvedCount',
        'appliedCount',
        'rejectedCount',
        'withdrawnCount',
    ] as const) {
        if (!isNonNegativeInteger(value[key])) {
            throw new RangeError(`Pending review queue ${key} must be a non-negative integer.`);
        }
    }
    const items = value['items'];
    if (!Array.isArray(items)) {
        throw new RangeError('Pending review queue items must be an array.');
    }
    const seen = new Set<string>();
    const counts = { pending: 0, approved: 0, applied: 0, rejected: 0, withdrawn: 0 };
    for (const raw of items as readonly unknown[]) {
        validateLedgerPendingReviewItem(raw);
        const item = raw as LedgerPendingReviewItem;
        if (seen.has(item.itemId)) {
            throw new RangeError(
                `Pending review queue contains item "${item.itemId}" more than once.`,
            );
        }
        seen.add(item.itemId);
        counts[item.status] += 1;
    }
    if (value['itemCount'] !== items.length) {
        throw new RangeError('Pending review queue itemCount does not match its items.');
    }
    if (
        value['pendingCount'] !== counts.pending ||
        value['approvedCount'] !== counts.approved ||
        value['appliedCount'] !== counts.applied ||
        value['rejectedCount'] !== counts.rejected ||
        value['withdrawnCount'] !== counts.withdrawn
    ) {
        throw new RangeError('Pending review queue status counts do not match its items.');
    }
}

export function serializeLedgerPendingReviewQueue(queue: LedgerPendingReviewQueue): string {
    validateLedgerPendingReviewQueue(queue);
    return `${JSON.stringify(queue, null, 2)}\n`;
}

export function parseLedgerPendingReviewQueue(text: string): LedgerPendingReviewQueue {
    if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > 10 * 1024 * 1024) {
        throw new RangeError('Pending review queue exceeds the 10 MiB size limit.');
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(text) as unknown;
    } catch (error) {
        throw new RangeError(
            `Pending review queue is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
            { cause: error },
        );
    }
    validateLedgerPendingReviewQueue(parsed);
    return parsed as LedgerPendingReviewQueue;
}

function transition(
    item: LedgerPendingReviewItem,
    status: LedgerPendingReviewStatus,
    options: { readonly by: string; readonly at: Date; readonly note?: string },
): LedgerPendingReviewItem {
    const by = requireNonEmptyString(options.by, 'Pending review transition by');
    const at = requireValidDate(options.at, 'Pending review transition at');
    const last = item.history[item.history.length - 1];
    if (last !== undefined && new Date(last.at).getTime() > at.getTime()) {
        throw new RangeError(
            'Pending review transition timestamp cannot precede the last history entry.',
        );
    }
    const note = options.note?.trim();
    if (options.note !== undefined && note === '') {
        throw new RangeError('Pending review transition note must be non-empty when provided.');
    }
    return {
        ...item,
        status,
        history: [
            ...item.history,
            {
                at: at.toISOString(),
                by,
                action: status as LedgerPendingReviewAuditAction,
                ...(note === undefined ? {} : { note }),
            },
        ],
    };
}

function validateHistory(value: unknown, item: LedgerPendingReviewItem): void {
    if (!Array.isArray(value) || value.length === 0) {
        throw new RangeError('Pending review item history must be a non-empty array.');
    }
    const first = value[0] as LedgerPendingReviewAuditEntry;
    if (first.action !== 'created' || first.at !== item.createdAt || first.by !== item.createdBy) {
        throw new RangeError(
            'Pending review item history must start with a created entry matching createdAt and createdBy.',
        );
    }
    let status: LedgerPendingReviewStatus = 'pending';
    let previousAt = new Date(item.createdAt).getTime();
    for (const raw of value as readonly unknown[]) {
        if (!isRecord(raw)) {
            throw new RangeError('Pending review item history entries must be objects.');
        }
        const entry = raw as unknown as LedgerPendingReviewAuditEntry;
        const unknownKeys = Object.keys(raw).filter(
            (key) => !['at', 'by', 'action', 'note'].includes(key),
        );
        if (unknownKeys.length > 0) {
            throw new RangeError(
                `Pending review item history has unknown field(s): ${unknownKeys.sort().join(', ')}.`,
            );
        }
        requireCanonicalTimestampString(entry.at, 'Pending review item history at');
        requireNonEmptyString(entry.by, 'Pending review item history by');
        if (!['created', 'approved', 'rejected', 'applied', 'withdrawn'].includes(entry.action)) {
            throw new RangeError('Pending review item history action is not supported.');
        }
        if (
            entry.note !== undefined &&
            (typeof entry.note !== 'string' || entry.note.trim().length === 0)
        ) {
            throw new RangeError(
                'Pending review item history note must be non-empty when provided.',
            );
        }
        const at = new Date(entry.at).getTime();
        if (at < previousAt) {
            throw new RangeError('Pending review item history timestamps must not go backwards.');
        }
        previousAt = at;
        switch (entry.action) {
            case 'created':
                if (status !== 'pending' || entry !== first) {
                    throw new RangeError(
                        'Pending review item history has more than one created entry.',
                    );
                }
                break;
            case 'approved':
                if (status !== 'pending') {
                    throw new RangeError(
                        'Pending review item cannot be approved from its current status.',
                    );
                }
                status = 'approved';
                break;
            case 'rejected':
                if (status !== 'pending') {
                    throw new RangeError(
                        'Pending review item cannot be rejected from its current status.',
                    );
                }
                status = 'rejected';
                break;
            case 'applied':
                if (status !== 'approved') {
                    throw new RangeError('Pending review item cannot be applied before approval.');
                }
                status = 'applied';
                break;
            case 'withdrawn':
                if (status !== 'pending' && status !== 'approved') {
                    throw new RangeError(
                        'Pending review item cannot be withdrawn from its current status.',
                    );
                }
                status = 'withdrawn';
                break;
        }
    }
    if (status !== item.status) {
        throw new RangeError('Pending review item status does not match its history.');
    }
    if (status === 'applied') {
        const appliedEntry = (value as readonly LedgerPendingReviewAuditEntry[]).find(
            (entry) => entry.action === 'applied',
        );
        if (appliedEntry === undefined || appliedEntry.at !== item.appliedAt) {
            throw new RangeError(
                'Pending review item appliedAt must match its applied history entry.',
            );
        }
    }
}

function withCounts(queue: LedgerPendingReviewQueue): LedgerPendingReviewQueue {
    const counts = { pending: 0, approved: 0, applied: 0, rejected: 0, withdrawn: 0 };
    for (const item of queue.items) {
        counts[item.status] += 1;
    }
    return {
        ...queue,
        itemCount: queue.items.length,
        pendingCount: counts.pending,
        approvedCount: counts.approved,
        appliedCount: counts.applied,
        rejectedCount: counts.rejected,
        withdrawnCount: counts.withdrawn,
    };
}

function requireNonEmptyString(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new RangeError(`${label} must be a non-empty string.`);
    }
    return value;
}

function requireValidDate(value: unknown, label: string): Date {
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
        throw new RangeError(`${label} must be a valid Date.`);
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

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonNegativeInteger(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}
