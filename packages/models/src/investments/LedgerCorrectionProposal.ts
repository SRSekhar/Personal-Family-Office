import { Identifier } from '@pfo/core';

import {
    importInvestmentTransactions,
    type InvestmentLedger,
    type InvestmentTransactionImportOptions,
} from './InvestmentLedger.js';
import {
    investmentTransactionInputToRecord,
    investmentTransactionRecordToInput,
    type InvestmentLedgerTransactionRecord,
} from './InvestmentLedgerImportExport.js';
import { InvestmentTransaction, type InvestmentTransactionInput } from './InvestmentTransaction.js';

/**
 * Ledger correction proposals with append-only audit history.
 *
 * The ledger is immutable: a wrong or missing record is never edited,
 * deleted or silently overwritten. When reconciliation or a
 * statement-vs-ledger comparison finds a discrepancy, the operator
 * records a *proposal* for the correction, reviews it, and only then
 * applies it — and applying it adds a new ledger event through the
 * existing import gate, it never mutates the original event.
 *
 * - Actions: `add-transaction` carries a full candidate transaction
 *   (for example the missing statement row a comparison identified);
 *   `flag-for-review` carries no candidate and only records that a
 *   finding needs a human decision. Only `add-transaction` proposals
 *   can be applied. An owner-selected amount discrepancy (ruling 1C)
 *   is an add-transaction candidate linked to its basis transaction
 *   via `correctionOfTransactionId`, carrying the exact signed paise
 *   delta; the original event is preserved.
 * - Lifecycle, enforced by every transition function and by the
 *   validator: `proposed` → `approved` → `applied`, with `rejected`
 *   and `withdrawn` as terminal exits from `proposed` (or from
 *   `approved` for withdrawal). No transition out of a terminal state
 *   exists, and a proposal's fields — candidate, reason, source —
 *   are immutable once created; only status and history change.
 * - Audit history is append-only *inside* a proposal: every status
 *   change appends an entry (`at`, `by`, `action`, optional `note`)
 *   and the validator requires the history to start with `created`
 *   and to follow the lifecycle exactly. History entries are never
 *   removed, reordered or edited — a proposal whose history was
 *   rewritten fails validation even if its status looks plausible.
 * - Applying a proposal commits its candidate through
 *   `importInvestmentTransactions`, so the duplicate gate, the
 *   suspected-duplicate review rule and the sign/consistency checks
 *   all apply. A candidate the ledger rejects (duplicate id or
 *   reference) leaves the proposal untouched and the apply call
 *   throws — the operator resolves the conflict by hand and proposes
 *   again. The applied proposal records the new transaction id and
 *   the application time; the original transaction, if one existed,
 *   is untouched.
 * - Proposals live in a `LedgerCorrectionProposalLog`: a plain-JSON
 *   collection with recomputed counts, so proposals can be stored
 *   beside the findings log and exported. The log validator rejects
 *   duplicate proposal ids, invented statuses or actions, and any
 *   proposal whose history does not follow the lifecycle.
 */

export type LedgerCorrectionProposalAction = 'add-transaction' | 'flag-for-review';

export type LedgerCorrectionProposalStatus =
    'proposed' | 'approved' | 'rejected' | 'applied' | 'withdrawn';

export type LedgerCorrectionProposalSourceKind =
    | 'reconciliation-finding'
    | 'statement-comparison'
    | 'import-outcome'
    | 'provider-sync-reconciliation';

export type LedgerCorrectionProposalAuditAction =
    'created' | 'approved' | 'rejected' | 'applied' | 'withdrawn';

export interface LedgerCorrectionProposalAuditEntry {
    /** Canonical ISO-8601 UTC timestamp of the action. */
    readonly at: string;
    /** Person or process that took the action. */
    readonly by: string;
    readonly action: LedgerCorrectionProposalAuditAction;
    readonly note?: string;
}

export interface LedgerCorrectionProposal {
    readonly proposalId: string;
    readonly createdAt: string;
    readonly createdBy: string;
    readonly sourceKind: LedgerCorrectionProposalSourceKind;
    /** Finding kind, comparison row kind, or outcome session the proposal answers. */
    readonly sourceReference: string;
    readonly action: LedgerCorrectionProposalAction;
    readonly status: LedgerCorrectionProposalStatus;
    readonly reason: string;
    /**
     * Candidate ledger event for `add-transaction` proposals.
     * Absent exactly for `flag-for-review` proposals.
     */
    readonly candidate?: InvestmentTransactionInput;
    /**
     * Ledger transaction the proposal was generated against (the
     * mismatched/flagged transaction), when one exists. Immutable:
     * apply refuses if this transaction is missing or its fingerprint
     * no longer matches `basisFingerprint` (stale proposal guard).
     */
    readonly basisTransactionId?: string;
    /** Fingerprint of the basis transaction at generation time. */
    readonly basisFingerprint?: string;
    /** Ledger transaction id created by applying this proposal. */
    readonly appliedTransactionId?: string;
    /** Canonical timestamp of the application. */
    readonly appliedAt?: string;
    /** Append-only audit history; first entry is always `created`. */
    readonly history: readonly LedgerCorrectionProposalAuditEntry[];
}

export interface CreateLedgerCorrectionProposalInput {
    readonly proposalId: string;
    readonly createdAt: Date;
    readonly createdBy: string;
    readonly sourceKind: LedgerCorrectionProposalSourceKind;
    readonly sourceReference: string;
    readonly action: LedgerCorrectionProposalAction;
    readonly reason: string;
    readonly candidate?: InvestmentTransactionInput;
    readonly basisTransactionId?: string;
    readonly basisFingerprint?: string;
    readonly note?: string;
}

export interface LedgerCorrectionProposalLog {
    readonly schemaVersion: 1;
    readonly sourceName: string;
    readonly createdAt: string;
    readonly proposalCount: number;
    readonly proposedCount: number;
    readonly approvedCount: number;
    readonly appliedCount: number;
    readonly rejectedCount: number;
    readonly withdrawnCount: number;
    readonly proposals: readonly LedgerCorrectionProposal[];
}

export interface LedgerCorrectionProposalApplyResult {
    readonly ledger: InvestmentLedger;
    readonly proposal: LedgerCorrectionProposal;
    readonly appliedTransactionId: string;
}

const SOURCE_KINDS: readonly LedgerCorrectionProposalSourceKind[] = [
    'reconciliation-finding',
    'statement-comparison',
    'import-outcome',
    'provider-sync-reconciliation',
];

const STATUSES: readonly LedgerCorrectionProposalStatus[] = [
    'proposed',
    'approved',
    'rejected',
    'applied',
    'withdrawn',
];

export function createLedgerCorrectionProposal(
    input: CreateLedgerCorrectionProposalInput,
): LedgerCorrectionProposal {
    const proposalId = requireNonEmptyString(input.proposalId, 'Correction proposal proposalId');
    const createdAt = requireCanonicalTimestamp(input.createdAt, 'Correction proposal createdAt');
    const createdBy = requireNonEmptyString(input.createdBy, 'Correction proposal createdBy');
    if (!SOURCE_KINDS.includes(input.sourceKind)) {
        throw new RangeError('Correction proposal sourceKind is not supported.');
    }
    const sourceReference = requireNonEmptyString(
        input.sourceReference,
        'Correction proposal sourceReference',
    );
    const action = input.action as string;
    if (action !== 'add-transaction' && action !== 'flag-for-review') {
        throw new RangeError(
            'Correction proposal action must be add-transaction or flag-for-review.',
        );
    }
    const reason = requireNonEmptyString(input.reason, 'Correction proposal reason');
    const note = input.note?.trim();
    if (input.note !== undefined && (note === undefined || note === '')) {
        throw new RangeError('Correction proposal note must be non-empty when provided.');
    }
    let candidate: InvestmentTransactionInput | undefined;
    if (input.action === 'add-transaction') {
        if (input.candidate === undefined) {
            throw new RangeError(
                'Correction proposal add-transaction requires a candidate transaction.',
            );
        }
        // Constructing proves the candidate is a valid ledger event now,
        // not only when someone later tries to apply it.
        new InvestmentTransaction(input.candidate);
        candidate = input.candidate;
    } else if (input.candidate !== undefined) {
        throw new RangeError(
            'Correction proposal flag-for-review must not carry a candidate transaction.',
        );
    }
    const basisTransactionId = input.basisTransactionId === undefined
        ? undefined
        : requireNonEmptyString(input.basisTransactionId, 'Correction proposal basisTransactionId');
    const basisFingerprint = input.basisFingerprint === undefined
        ? undefined
        : requireNonEmptyString(input.basisFingerprint, 'Correction proposal basisFingerprint');
    if ((basisTransactionId === undefined) !== (basisFingerprint === undefined)) {
        throw new RangeError(
            'Correction proposal basisTransactionId and basisFingerprint must be provided together.',
        );
    }
    if (candidate?.correctionOfTransactionId !== undefined
        && candidate.correctionOfTransactionId !== basisTransactionId) {
        throw new RangeError(
            'Correction proposal candidate correctionOfTransactionId must match the proposal basisTransactionId.',
        );
    }
    return {
        proposalId,
        createdAt,
        createdBy,
        sourceKind: input.sourceKind,
        sourceReference,
        action: input.action,
        status: 'proposed',
        reason,
        ...(candidate === undefined ? {} : { candidate }),
        ...(basisTransactionId === undefined ? {} : { basisTransactionId, basisFingerprint: basisFingerprint as string }),
        history: [
            {
                at: createdAt,
                by: createdBy,
                action: 'created',
                ...(note === undefined ? {} : { note }),
            },
        ],
    };
}

/**
 * Build an `add-transaction` proposal for a statement row the
 * statement-vs-ledger comparison found missing from the ledger. The
 * statement transaction itself is the candidate: the proposal adds
 * exactly the event the statement evidences, nothing adjusted.
 */
export function proposeMissingStatementTransaction(options: {
    readonly proposalId: string;
    readonly createdAt: Date;
    readonly createdBy: string;
    readonly statementTransaction: InvestmentTransaction;
    readonly comparisonSourceName: string;
    readonly reason: string;
    readonly note?: string;
}): LedgerCorrectionProposal {
    return createLedgerCorrectionProposal({
        proposalId: options.proposalId,
        createdAt: options.createdAt,
        createdBy: options.createdBy,
        sourceKind: 'statement-comparison',
        sourceReference: `missing-from-ledger:${options.statementTransaction.id.toString()}@${options.comparisonSourceName}`,
        action: 'add-transaction',
        reason: options.reason,
        candidate: {
            id: Identifier.create(options.statementTransaction.id.toString()),
            accountId: options.statementTransaction.accountId,
            instrumentId: options.statementTransaction.instrumentId,
            type: options.statementTransaction.type,
            cashAmount: options.statementTransaction.cashAmount,
            date: options.statementTransaction.date,
            recordedAt: options.statementTransaction.recordedAt,
            ...(options.statementTransaction.cashAccountId === undefined
                ? {}
                : { cashAccountId: options.statementTransaction.cashAccountId }),
            ...(options.statementTransaction.cashAccountLinkedAt === undefined
                ? {}
                : { cashAccountLinkedAt: options.statementTransaction.cashAccountLinkedAt }),
            ...(options.statementTransaction.quantity === undefined
                ? {}
                : { quantity: options.statementTransaction.quantity }),
            ...(options.statementTransaction.unitPrice === undefined
                ? {}
                : { unitPrice: options.statementTransaction.unitPrice }),
            ...(options.statementTransaction.externalReference === undefined
                ? {}
                : { externalReference: options.statementTransaction.externalReference }),
            ...(options.statementTransaction.notes === undefined
                ? {}
                : { notes: options.statementTransaction.notes }),
        },
        ...(options.note === undefined ? {} : { note: options.note }),
    });
}

/**
 * Build an `add-transaction` proposal for a provider trade a holdings
 * reconciliation found missing from the ledger. The provider trade
 * itself is the candidate: the proposal adds exactly the event the
 * provider evidences, nothing adjusted. Used only when the provider's
 * own trades explain a holding shortfall; an unexplained shortfall is
 * flagged for review instead, never given an invented candidate.
 */
export function proposeMissingSyncTransaction(options: {
    readonly proposalId: string;
    readonly createdAt: Date;
    readonly createdBy: string;
    readonly candidate: InvestmentTransactionInput;
    readonly providerId: string;
    readonly reason: string;
    readonly note?: string;
}): LedgerCorrectionProposal {
    return createLedgerCorrectionProposal({
        proposalId: options.proposalId,
        createdAt: options.createdAt,
        createdBy: options.createdBy,
        sourceKind: 'provider-sync-reconciliation',
        sourceReference: `missing-from-ledger:${options.candidate.id.toString()}@${options.providerId}`,
        action: 'add-transaction',
        reason: options.reason,
        candidate: options.candidate,
        ...(options.note === undefined ? {} : { note: options.note }),
    });
}

export function approveLedgerCorrectionProposal(
    proposal: LedgerCorrectionProposal,
    options: { readonly by: string; readonly at: Date; readonly note?: string },
): LedgerCorrectionProposal {
    validateLedgerCorrectionProposal(proposal);
    if (proposal.status !== 'proposed') {
        throw new RangeError(
            `Correction proposal "${proposal.proposalId}" cannot be approved from status "${proposal.status}"; only a proposed proposal can be approved.`,
        );
    }
    return transition(proposal, 'approved', options);
}

export function rejectLedgerCorrectionProposal(
    proposal: LedgerCorrectionProposal,
    options: { readonly by: string; readonly at: Date; readonly note?: string },
): LedgerCorrectionProposal {
    validateLedgerCorrectionProposal(proposal);
    if (proposal.status !== 'proposed') {
        throw new RangeError(
            `Correction proposal "${proposal.proposalId}" cannot be rejected from status "${proposal.status}"; only a proposed proposal can be rejected.`,
        );
    }
    return transition(proposal, 'rejected', options);
}

export function withdrawLedgerCorrectionProposal(
    proposal: LedgerCorrectionProposal,
    options: { readonly by: string; readonly at: Date; readonly note?: string },
): LedgerCorrectionProposal {
    validateLedgerCorrectionProposal(proposal);
    if (proposal.status !== 'proposed' && proposal.status !== 'approved') {
        throw new RangeError(
            `Correction proposal "${proposal.proposalId}" cannot be withdrawn from status "${proposal.status}"; only a proposed or approved proposal can be withdrawn.`,
        );
    }
    return transition(proposal, 'withdrawn', options);
}

/**
 * Apply an approved `add-transaction` proposal: commit its candidate
 * through the import gate and record the new transaction id. The
 * input proposal and ledger are never mutated; a rejected candidate
 * throws and the proposal stays approved, so the operator can resolve
 * the conflict and apply again.
 */
export function applyLedgerCorrectionProposal(
    ledger: InvestmentLedger,
    proposal: LedgerCorrectionProposal,
    options: InvestmentTransactionImportOptions & {
        readonly appliedBy: string;
        readonly note?: string;
    },
): LedgerCorrectionProposalApplyResult {
    validateLedgerCorrectionProposal(proposal);
    if (proposal.status !== 'approved') {
        throw new RangeError(
            `Correction proposal "${proposal.proposalId}" cannot be applied from status "${proposal.status}"; only an approved proposal can be applied.`,
        );
    }
    if (proposal.action !== 'add-transaction' || proposal.candidate === undefined) {
        throw new RangeError(
            `Correction proposal "${proposal.proposalId}" is a flag-for-review proposal and has no candidate to apply; resolve it by hand instead.`,
        );
    }
    if (!(options.importedAt instanceof Date) || !Number.isFinite(options.importedAt.getTime())) {
        throw new RangeError('Correction proposal apply importedAt must be a valid Date.');
    }
    const appliedBy = requireNonEmptyString(options.appliedBy, 'Correction proposal appliedBy');
    // The applied transaction records where it came from: this
    // proposal (Mission 9, sequence 6/7). Provenance overrides any
    // the candidate carried; it is not part of the fingerprint.
    const result = importInvestmentTransactions(
        ledger,
        [{
            ...proposal.candidate,
            provenance: {
                source: 'reconciliation-proposal' as const,
                sourceId: proposal.proposalId,
            },
        }],
        {
            sourceName: options.sourceName,
            importedAt: options.importedAt,
            ...(options.allowSuspectedDuplicates === undefined
                ? {}
                : { allowSuspectedDuplicates: options.allowSuspectedDuplicates }),
            ...(options.reviewedBy === undefined ? {} : { reviewedBy: options.reviewedBy }),
        },
    );
    const acceptedAll = [...result.accepted, ...result.acceptedWithReview];
    if (acceptedAll.length !== 1 || result.rejected.length !== 0) {
        throw new RangeError(
            `Correction proposal "${proposal.proposalId}" candidate was not accepted by the ledger import gate: ${result.rejected[0]?.reason ?? 'unknown reason'}.`,
        );
    }
    const accepted = acceptedAll[0] as InvestmentTransaction;
    const appliedAt = requireCanonicalTimestamp(
        options.importedAt,
        'Correction proposal appliedAt',
    );
    const note = options.note?.trim();
    const applied: LedgerCorrectionProposal = {
        ...proposal,
        status: 'applied',
        appliedTransactionId: accepted.id.toString(),
        appliedAt,
        history: [
            ...proposal.history,
            {
                at: appliedAt,
                by: appliedBy,
                action: 'applied',
                ...(note === undefined || note === '' ? {} : { note }),
            },
        ],
    };
    return {
        ledger: result.ledger,
        proposal: applied,
        appliedTransactionId: accepted.id.toString(),
    };
}

export function createLedgerCorrectionProposalLog(options: {
    readonly sourceName: string;
    readonly createdAt: Date;
}): LedgerCorrectionProposalLog {
    return {
        schemaVersion: 1,
        sourceName: requireNonEmptyString(options.sourceName, 'Correction proposal log sourceName'),
        createdAt: requireCanonicalTimestamp(
            options.createdAt,
            'Correction proposal log createdAt',
        ),
        proposalCount: 0,
        proposedCount: 0,
        approvedCount: 0,
        appliedCount: 0,
        rejectedCount: 0,
        withdrawnCount: 0,
        proposals: [],
    };
}

export function appendLedgerCorrectionProposalToLog(
    log: LedgerCorrectionProposalLog,
    proposal: LedgerCorrectionProposal,
): LedgerCorrectionProposalLog {
    validateLedgerCorrectionProposalLog(log);
    validateLedgerCorrectionProposal(proposal);
    if (log.proposals.some((existing) => existing.proposalId === proposal.proposalId)) {
        throw new RangeError(
            `Correction proposal log already contains proposal "${proposal.proposalId}"; proposal ids are unique and proposals are never overwritten.`,
        );
    }
    return withCounts({ ...log, proposals: [...log.proposals, proposal] });
}

export function validateLedgerCorrectionProposal(value: unknown): void {
    if (!isRecord(value)) {
        throw new RangeError('Correction proposal must be an object.');
    }
    const unknownKeys = Object.keys(value).filter(
        (key) =>
            ![
                'proposalId',
                'createdAt',
                'createdBy',
                'sourceKind',
                'sourceReference',
                'action',
                'status',
                'reason',
                'candidate',
                'basisTransactionId',
                'basisFingerprint',
                'appliedTransactionId',
                'appliedAt',
                'history',
            ].includes(key),
    );
    if (unknownKeys.length > 0) {
        throw new RangeError(
            `Correction proposal has unknown field(s): ${unknownKeys.sort().join(', ')}.`,
        );
    }
    requireNonEmptyString(value['proposalId'], 'Correction proposal proposalId');
    requireCanonicalTimestampString(value['createdAt'], 'Correction proposal createdAt');
    requireNonEmptyString(value['createdBy'], 'Correction proposal createdBy');
    if (
        typeof value['sourceKind'] !== 'string' ||
        !(SOURCE_KINDS as readonly string[]).includes(value['sourceKind'])
    ) {
        throw new RangeError('Correction proposal sourceKind is not supported.');
    }
    requireNonEmptyString(value['sourceReference'], 'Correction proposal sourceReference');
    if (value['action'] !== 'add-transaction' && value['action'] !== 'flag-for-review') {
        throw new RangeError(
            'Correction proposal action must be add-transaction or flag-for-review.',
        );
    }
    if (
        typeof value['status'] !== 'string' ||
        !(STATUSES as readonly string[]).includes(value['status'])
    ) {
        throw new RangeError('Correction proposal status is not supported.');
    }
    requireNonEmptyString(value['reason'], 'Correction proposal reason');
    if ((value['basisTransactionId'] === undefined) !== (value['basisFingerprint'] === undefined)) {
        throw new RangeError(
            'Correction proposal basisTransactionId and basisFingerprint must be provided together.',
        );
    }
    if (value['basisTransactionId'] !== undefined) {
        requireNonEmptyString(value['basisTransactionId'], 'Correction proposal basisTransactionId');
        requireNonEmptyString(value['basisFingerprint'], 'Correction proposal basisFingerprint');
    }
    const candidate = value['candidate'];
    if (value['action'] === 'add-transaction') {
        if (candidate === undefined) {
            throw new RangeError(
                'Correction proposal add-transaction requires a candidate transaction.',
            );
        }
        const input = parseCandidate(candidate);
        new InvestmentTransaction(input);
        if (input.correctionOfTransactionId !== undefined
            && input.correctionOfTransactionId !== value['basisTransactionId']) {
            throw new RangeError(
                'Correction proposal candidate correctionOfTransactionId must match the proposal basisTransactionId.',
            );
        }
    } else if (candidate !== undefined) {
        throw new RangeError(
            'Correction proposal flag-for-review must not carry a candidate transaction.',
        );
    }
    const appliedTransactionId = value['appliedTransactionId'];
    const appliedAt = value['appliedAt'];
    if (value['status'] === 'applied') {
        if (typeof appliedTransactionId !== 'string' || appliedTransactionId.trim() === '') {
            throw new RangeError(
                'Correction proposal applied status requires an appliedTransactionId.',
            );
        }
        requireCanonicalTimestampString(appliedAt, 'Correction proposal appliedAt');
        if (value['action'] !== 'add-transaction') {
            throw new RangeError(
                'Correction proposal applied status requires an add-transaction action.',
            );
        }
    } else {
        if (appliedTransactionId !== undefined || appliedAt !== undefined) {
            throw new RangeError(
                'Correction proposal appliedTransactionId and appliedAt are present only on applied proposals.',
            );
        }
    }
    const history = value['history'];
    if (!Array.isArray(history) || history.length === 0) {
        throw new RangeError('Correction proposal history must be a non-empty array.');
    }
    validateHistory(
        history as readonly unknown[],
        value['status'] as LedgerCorrectionProposalStatus,
        value['createdAt'] as string,
        value['createdBy'] as string,
    );
}

export function validateLedgerCorrectionProposalLog(value: unknown): void {
    if (!isRecord(value)) {
        throw new RangeError('Correction proposal log must be an object.');
    }
    const unknownKeys = Object.keys(value).filter(
        (key) =>
            ![
                'schemaVersion',
                'sourceName',
                'createdAt',
                'proposalCount',
                'proposedCount',
                'approvedCount',
                'appliedCount',
                'rejectedCount',
                'withdrawnCount',
                'proposals',
            ].includes(key),
    );
    if (unknownKeys.length > 0) {
        throw new RangeError(
            `Correction proposal log has unknown field(s): ${unknownKeys.sort().join(', ')}.`,
        );
    }
    if (value['schemaVersion'] !== 1) {
        throw new RangeError('Correction proposal log schemaVersion must be 1.');
    }
    requireNonEmptyString(value['sourceName'], 'Correction proposal log sourceName');
    requireCanonicalTimestampString(value['createdAt'], 'Correction proposal log createdAt');
    for (const key of [
        'proposalCount',
        'proposedCount',
        'approvedCount',
        'appliedCount',
        'rejectedCount',
        'withdrawnCount',
    ] as const) {
        if (!isNonNegativeInteger(value[key])) {
            throw new RangeError(`Correction proposal log ${key} must be a non-negative integer.`);
        }
    }
    const proposals = value['proposals'];
    if (!Array.isArray(proposals)) {
        throw new RangeError('Correction proposal log proposals must be an array.');
    }
    const seen = new Set<string>();
    const counts: Record<string, number> = {
        proposed: 0,
        approved: 0,
        applied: 0,
        rejected: 0,
        withdrawn: 0,
    };
    for (const raw of proposals as readonly unknown[]) {
        validateLedgerCorrectionProposal(raw);
        const proposal = raw as LedgerCorrectionProposal;
        if (seen.has(proposal.proposalId)) {
            throw new RangeError(
                `Correction proposal log contains duplicate proposal id "${proposal.proposalId}".`,
            );
        }
        seen.add(proposal.proposalId);
        counts[proposal.status] = (counts[proposal.status] ?? 0) + 1;
    }
    const expected: ReadonlyArray<readonly [string, number]> = [
        ['proposalCount', proposals.length],
        ['proposedCount', counts['proposed'] as number],
        ['approvedCount', counts['approved'] as number],
        ['appliedCount', counts['applied'] as number],
        ['rejectedCount', counts['rejected'] as number],
        ['withdrawnCount', counts['withdrawn'] as number],
    ];
    for (const [key, count] of expected) {
        if (value[key] !== count) {
            throw new RangeError(`Correction proposal log ${key} does not match its proposals.`);
        }
    }
}

export function serializeLedgerCorrectionProposalLog(log: LedgerCorrectionProposalLog): string {
    validateLedgerCorrectionProposalLog(log);
    return `${JSON.stringify(serializeLog(log), null, 2)}\n`;
}

export function parseLedgerCorrectionProposalLog(text: string): LedgerCorrectionProposalLog {
    let parsed: unknown;
    try {
        parsed = JSON.parse(text) as unknown;
    } catch (error) {
        throw new RangeError(
            `Correction proposal log is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
            { cause: error },
        );
    }
    return parseLedgerCorrectionProposalLogData(parsed);
}

/** Validate a parsed (already JSON-shaped) log and rebuild live candidates. */
export function parseLedgerCorrectionProposalLogData(value: unknown): LedgerCorrectionProposalLog {
    if (!isRecord(value)) {
        throw new RangeError('Correction proposal log must be an object.');
    }
    const proposals = value['proposals'];
    if (!Array.isArray(proposals)) {
        throw new RangeError('Correction proposal log proposals must be an array.');
    }
    const rebuilt: LedgerCorrectionProposal[] = [];
    for (const raw of proposals as readonly unknown[]) {
        if (!isRecord(raw)) {
            throw new RangeError('Correction proposal must be an object.');
        }
        const candidate = raw['candidate'];
        if (candidate !== undefined) {
            // Stored as a canonical export record; rebuild the live
            // input so the in-memory proposal carries a real candidate.
            const input = investmentTransactionRecordToInput(candidate);
            rebuilt.push({ ...(raw as unknown as LedgerCorrectionProposal), candidate: input });
        } else {
            rebuilt.push(raw as unknown as LedgerCorrectionProposal);
        }
    }
    const log: LedgerCorrectionProposalLog = {
        ...(value as unknown as LedgerCorrectionProposalLog),
        proposals: rebuilt,
    };
    validateLedgerCorrectionProposalLog(log);
    return log;
}

function serializeLog(log: LedgerCorrectionProposalLog): Record<string, unknown> {
    return {
        ...log,
        proposals: log.proposals.map((proposal) => {
            if (proposal.candidate === undefined) {
                return proposal;
            }
            const record: InvestmentLedgerTransactionRecord = investmentTransactionInputToRecord(
                proposal.candidate,
            );
            return { ...proposal, candidate: record };
        }),
    };
}

function withCounts(log: LedgerCorrectionProposalLog): LedgerCorrectionProposalLog {
    const counts: Record<string, number> = {
        proposed: 0,
        approved: 0,
        applied: 0,
        rejected: 0,
        withdrawn: 0,
    };
    for (const proposal of log.proposals) {
        counts[proposal.status] = (counts[proposal.status] ?? 0) + 1;
    }
    return {
        ...log,
        proposalCount: log.proposals.length,
        proposedCount: counts['proposed'] as number,
        approvedCount: counts['approved'] as number,
        appliedCount: counts['applied'] as number,
        rejectedCount: counts['rejected'] as number,
        withdrawnCount: counts['withdrawn'] as number,
    };
}

function transition(
    proposal: LedgerCorrectionProposal,
    status: LedgerCorrectionProposalStatus,
    options: { readonly by: string; readonly at: Date; readonly note?: string },
): LedgerCorrectionProposal {
    const by = requireNonEmptyString(options.by, 'Correction proposal transition by');
    const at = requireCanonicalTimestamp(options.at, 'Correction proposal transition at');
    const note = options.note?.trim();
    if (options.note !== undefined && (note === undefined || note === '')) {
        throw new RangeError(
            'Correction proposal transition note must be non-empty when provided.',
        );
    }
    const action: LedgerCorrectionProposalAuditAction =
        status === 'approved'
            ? 'approved'
            : status === 'rejected'
              ? 'rejected'
              : status === 'applied'
                ? 'applied'
                : 'withdrawn';
    return {
        ...proposal,
        status,
        history: [...proposal.history, { at, by, action, ...(note === undefined ? {} : { note }) }],
    };
}

/**
 * A proposal's history must start with `created` (by the creator, at
 * creation time) and then follow the lifecycle exactly: at most one
 * `approved`, then at most one `applied`; `rejected` and `withdrawn`
 * end the history; nothing follows a terminal action; timestamps are
 * non-decreasing.
 */
function validateHistory(
    history: readonly unknown[],
    status: LedgerCorrectionProposalStatus,
    createdAt: string,
    createdBy: string,
): void {
    const first = history[0] as Record<string, unknown> | undefined;
    if (!isRecord(first)) {
        throw new RangeError('Correction proposal history entries must be objects.');
    }
    if (first['action'] !== 'created' || first['at'] !== createdAt || first['by'] !== createdBy) {
        throw new RangeError(
            'Correction proposal history must start with a created entry by the creator at the creation time.',
        );
    }
    const expectedStatus: LedgerCorrectionProposalStatus =
        history.length === 1
            ? 'proposed'
            : history[history.length - 1] !== undefined && isRecord(history[history.length - 1])
              ? actionToStatus((history[history.length - 1] as Record<string, unknown>)['action'])
              : 'proposed';
    if (expectedStatus !== status) {
        throw new RangeError(
            'Correction proposal status does not match the last entry of its audit history.',
        );
    }
    let previousTime = '';
    let sawApproved = false;
    for (const [index, raw] of history.entries()) {
        if (!isRecord(raw)) {
            throw new RangeError('Correction proposal history entries must be objects.');
        }
        const unknownKeys = Object.keys(raw).filter(
            (key) => !['at', 'by', 'action', 'note'].includes(key),
        );
        if (unknownKeys.length > 0) {
            throw new RangeError(
                `Correction proposal history entry ${String(index)} has unknown field(s): ${unknownKeys.sort().join(', ')}.`,
            );
        }
        requireCanonicalTimestampString(
            raw['at'],
            `Correction proposal history entry ${String(index)} at`,
        );
        requireNonEmptyString(raw['by'], `Correction proposal history entry ${String(index)} by`);
        const action = raw['action'];
        if (
            action !== 'created' &&
            action !== 'approved' &&
            action !== 'rejected' &&
            action !== 'applied' &&
            action !== 'withdrawn'
        ) {
            throw new RangeError(
                `Correction proposal history entry ${String(index)} has an unsupported action.`,
            );
        }
        const note = raw['note'];
        if (note !== undefined && (typeof note !== 'string' || note.trim() === '')) {
            throw new RangeError(
                `Correction proposal history entry ${String(index)} note must be non-empty when present.`,
            );
        }
        const at = raw['at'] as string;
        if (previousTime !== '' && at < previousTime) {
            throw new RangeError(
                'Correction proposal audit history timestamps must be non-decreasing.',
            );
        }
        previousTime = at;
        if (index === 0) {
            if (action !== 'created') {
                throw new RangeError('Correction proposal history must start with created.');
            }
            continue;
        }
        if (index > 0) {
            const previous = history[index - 1] as Record<string, unknown>;
            const previousAction = previous['action'];
            if (
                previousAction === 'rejected' ||
                previousAction === 'applied' ||
                previousAction === 'withdrawn'
            ) {
                throw new RangeError(
                    'Correction proposal audit history has entries after a terminal action.',
                );
            }
        }
        if (action === 'created') {
            throw new RangeError('Correction proposal history has more than one created entry.');
        }
        if (action === 'approved') {
            if (sawApproved) {
                throw new RangeError(
                    'Correction proposal history has more than one approved entry.',
                );
            }
            sawApproved = true;
        }
        if (action === 'applied' && !sawApproved) {
            throw new RangeError('Correction proposal cannot be applied before it is approved.');
        }
    }
}

function actionToStatus(action: unknown): LedgerCorrectionProposalStatus {
    if (action === 'approved') {
        return 'approved';
    }
    if (action === 'rejected') {
        return 'rejected';
    }
    if (action === 'applied') {
        return 'applied';
    }
    if (action === 'withdrawn') {
        return 'withdrawn';
    }
    return 'proposed';
}

/**
 * Parse a stored candidate: either a canonical export record (the
 * serialized form) or a live input (already rebuilt). The record form
 * is validated by the strict record parser; a live input is validated
 * by constructing the transaction.
 */
function parseCandidate(value: unknown): InvestmentTransactionInput {
    if (!isRecord(value)) {
        throw new RangeError('Correction proposal candidate must be an object.');
    }
    if ('cashAmountPaise' in value) {
        return investmentTransactionRecordToInput(value);
    }
    // Live input form (in-memory proposals): validate by construction.
    const candidate = value as unknown as InvestmentTransactionInput;
    new InvestmentTransaction(candidate);
    return candidate;
}

function requireNonEmptyString(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new RangeError(`${label} must be a non-empty string.`);
    }
    return value;
}

function requireCanonicalTimestamp(value: Date, label: string): string {
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
        throw new RangeError(`${label} must be a valid Date.`);
    }
    return value.toISOString();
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
