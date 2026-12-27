/**
 * Ledger correction proposals — dashboard-side contract.
 *
 * This is the dashboard mirror of `LedgerCorrectionProposal` in
 * `@pfo/models`. The dashboard cannot import the TypeScript packages,
 * so the strict validation lives here in plain JavaScript, with the
 * same rules: unknown fields are rejected at the log, proposal,
 * candidate-record and history levels; statuses and actions must be
 * known; the candidate is a canonical export record (integer paise,
 * canonical timestamps, trade quantity/price/cash consistency).
 * Mission 9 S7: an add-transaction candidate may be any of the nine
 * transaction types — Transfer carries a destination account, a
 * positive quantity, no unit price and exactly zero cash;
 * Deposit/Withdrawal are cash-only with an empty instrumentId — and
 * may carry provenance naming how it entered the ledger. Older
 * candidates without `destinationAccountId`/`provenance` validate
 * unchanged; candidates are passed through, never rewritten, so
 * both fields survive serialize/parse and log extension exactly.
 * The audit history must start with `created` and follow the
 * lifecycle exactly — history entries are never removed, reordered
 * or edited.
 *
 * The dashboard is a review surface, not a ledger writer. It can
 * approve, reject or withdraw a proposal — each transition appends
 * one audit entry with the reviewer and time — and it can import a
 * proposal log produced by the PFO models package. Applying a
 * proposal (committing its candidate to the ledger through the
 * import gate) happens in the ledger workflow, which then records
 * the applied proposal; this view never commits a transaction and
 * never edits a historical record. A `flag-for-review` proposal has
 * no candidate and can never be applied from here or anywhere.
 *
 * Import rule: an imported log must keep every stored proposal's
 * immutable fields (proposal, creator, source, action, reason,
 * candidate) unchanged, and its audit history must extend the stored
 * history — status may only advance along the lifecycle, never go
 * backwards and never rewrite an entry. New proposals may be added.
 * A log that drops a stored proposal or rewrites one is refused.
 */

const SOURCE_KINDS = ['reconciliation-finding', 'statement-comparison', 'import-outcome', 'provider-sync-reconciliation'];
const ACTIONS = ['add-transaction', 'flag-for-review'];
const STATUSES = ['proposed', 'approved', 'rejected', 'applied', 'withdrawn'];
const AUDIT_ACTIONS = ['created', 'approved', 'rejected', 'applied', 'withdrawn'];
const TRANSACTION_TYPES = [
    'Purchase',
    'Sale',
    'Dividend',
    'Interest',
    'Fee',
    'Tax',
    'Transfer',
    'Deposit',
    'Withdrawal',
];
const PROVENANCE_SOURCES = [
    'manual',
    'import-session',
    'reconciliation-proposal',
    'provider-sync',
    'pending-review',
];
// Sources that name an originating record, so the record's id is
// required; manual/provider-sync may name the operator/provider.
const PROVENANCE_SOURCES_REQUIRING_ID = ['import-session', 'reconciliation-proposal', 'pending-review'];
const CURRENCIES = new Set(['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'JPY', 'AUD', 'CAD', 'CHF']);
const LOG_KEYS = [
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
];
const PROPOSAL_KEYS = [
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
];
const CANDIDATE_KEYS = [
    'id',
    'accountId',
    'instrumentId',
    'type',
    'date',
    'recordedAt',
    'cashAccountId',
    'cashAccountLinkedAt',
    'quantity',
    'unitPricePaise',
    'cashAmountPaise',
    'currency',
    'externalReference',
    'notes',
    'destinationAccountId',
    'provenance',
    'provenanceSource',
    'provenanceSourceId',
    'correctionOfTransactionId',
];
const HISTORY_KEYS = ['at', 'by', 'action', 'note'];

function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonNegativeInteger(value) {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function requireNonEmptyString(value, label) {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new Error(`${label} must be a non-empty string.`);
    }
    return value;
}

function requireCanonicalTimestampString(value, label) {
    if (typeof value !== 'string') {
        throw new Error(`${label} must be a canonical ISO-8601 UTC timestamp.`);
    }
    const date = new Date(value);
    if (!Number.isFinite(date.getTime()) || date.toISOString() !== value) {
        throw new Error(`${label} must be a canonical ISO-8601 UTC timestamp.`);
    }
}

function rejectUnknownKeys(value, allowed, label) {
    const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
    if (unknown.length > 0) {
        throw new Error(`${label} has unknown field(s): ${unknown.sort().join(', ')}.`);
    }
}

function actionToStatus(action) {
    if (action === 'approved') return 'approved';
    if (action === 'rejected') return 'rejected';
    if (action === 'applied') return 'applied';
    if (action === 'withdrawn') return 'withdrawn';
    return 'proposed';
}

/**
 * Validate optional candidate provenance fail-closed. Absent
 * provenance is a legacy candidate. The candidate object itself is
 * passed through unchanged, so a valid provenance is preserved
 * exactly as supplied.
 */
function validateProvenance(value) {
    if (value === undefined) {
        return;
    }
    if (!isRecord(value)) {
        throw new Error('Correction proposal candidate provenance must be an object.');
    }
    rejectUnknownKeys(value, ['source', 'sourceId'], 'Correction proposal candidate provenance');
    if (!PROVENANCE_SOURCES.includes(value.source)) {
        throw new Error(
            `Correction proposal candidate provenance source must be one of: ${PROVENANCE_SOURCES.join(', ')}.`,
        );
    }
    if (value.sourceId !== undefined) {
        requireNonEmptyString(value.sourceId, 'Correction proposal candidate provenance sourceId');
    } else if (PROVENANCE_SOURCES_REQUIRING_ID.includes(value.source)) {
        throw new Error(
            `Correction proposal candidate provenance source "${value.source}" requires a sourceId naming the originating record.`,
        );
    }
}

function validateCandidateRecord(value) {
    if (!isRecord(value)) {
        throw new Error('Correction proposal candidate must be an object.');
    }
    rejectUnknownKeys(value, CANDIDATE_KEYS, 'Correction proposal candidate');
    requireNonEmptyString(value.id, 'Correction proposal candidate id');
    requireNonEmptyString(value.accountId, 'Correction proposal candidate accountId');
    if (!TRANSACTION_TYPES.includes(value.type)) {
        throw new Error(
            `Correction proposal candidate type must be one of: ${TRANSACTION_TYPES.join(', ')}.`,
        );
    }
    const isTransfer = value.type === 'Transfer';
    const isDepositOrWithdrawal = value.type === 'Deposit' || value.type === 'Withdrawal';
    // Deposit/Withdrawal are cash-only: the serialized instrumentId is
    // exactly the empty string, never an instrument and never absent.
    if (isDepositOrWithdrawal) {
        if (value.instrumentId !== '') {
            throw new Error(
                'Correction proposal candidate deposit and withdrawal transactions are cash-only and must have an empty instrumentId.',
            );
        }
    } else {
        requireNonEmptyString(value.instrumentId, 'Correction proposal candidate instrumentId');
    }
    // Destination account: required for Transfer (and different from
    // the source account), forbidden for every other type.
    if (isTransfer) {
        requireNonEmptyString(
            value.destinationAccountId,
            'Correction proposal candidate destinationAccountId',
        );
        if (value.destinationAccountId.trim() === value.accountId.trim()) {
            throw new Error(
                'Correction proposal candidate transfer destinationAccountId must differ from accountId.',
            );
        }
    } else if (value.destinationAccountId !== undefined) {
        throw new Error(
            'Correction proposal candidate only transfer transactions may specify destinationAccountId.',
        );
    }
    validateProvenance(value.provenance);
    // Serialized candidates carry the canonical record form
    // (provenanceSource/provenanceSourceId); live candidates may
    // carry the provenance object. Both name the same origin.
    if (value.provenanceSource !== undefined || value.provenanceSourceId !== undefined) {
        validateProvenance({
            source: value.provenanceSource,
            ...(value.provenanceSourceId === undefined
                ? {}
                : { sourceId: value.provenanceSourceId }),
        });
    }
    const candidateProvenanceSource = value.provenance?.source ?? value.provenanceSource;
    if (value.correctionOfTransactionId !== undefined) {
        requireNonEmptyString(
            value.correctionOfTransactionId,
            'Correction proposal candidate correctionOfTransactionId',
        );
        if (value.correctionOfTransactionId.trim() === value.id.trim()) {
            throw new Error('Correction proposal candidate cannot correct itself.');
        }
        if (isTransfer) {
            throw new Error('Correction proposal candidate transfer cannot be an amount correction.');
        }
        if (candidateProvenanceSource !== 'reconciliation-proposal') {
            throw new Error(
                'Correction proposal candidate correctionOfTransactionId requires reconciliation-proposal provenance naming the correction proposal.',
            );
        }
    }
    const isAmountCorrection = value.correctionOfTransactionId !== undefined;
    requireCanonicalTimestampString(value.date, 'Correction proposal candidate date');
    requireCanonicalTimestampString(value.recordedAt, 'Correction proposal candidate recordedAt');
    if (value.cashAccountLinkedAt !== undefined) {
        requireCanonicalTimestampString(
            value.cashAccountLinkedAt,
            'Correction proposal candidate cashAccountLinkedAt',
        );
    }
    if (
        typeof value.cashAmountPaise !== 'number' ||
        !Number.isSafeInteger(value.cashAmountPaise)
    ) {
        throw new Error(
            'Correction proposal candidate cashAmountPaise must be an integer number of paise.',
        );
    }
    if (isTransfer) {
        if (value.cashAmountPaise !== 0) {
            throw new Error(
                'Correction proposal candidate transfer cashAmountPaise must be exactly zero: holdings move, no cash changes hands.',
            );
        }
    } else if (value.cashAmountPaise === 0) {
        throw new Error(
            'Correction proposal candidate cashAmountPaise must be a non-zero integer number of paise.',
        );
    }
    if (!CURRENCIES.has(value.currency)) {
        throw new Error('Correction proposal candidate currency must be a supported currency.');
    }
    for (const key of ['cashAccountId', 'externalReference', 'notes']) {
        if (value[key] !== undefined) {
            requireNonEmptyString(value[key], `Correction proposal candidate ${key}`);
        }
    }
    const isTrade = value.type === 'Purchase' || value.type === 'Sale';
    if (isTrade) {
        if (
            typeof value.quantity !== 'number' ||
            !Number.isFinite(value.quantity) ||
            value.quantity <= 0
        ) {
            throw new Error(
                'Correction proposal candidate purchase and sale transactions require a positive quantity.',
            );
        }
        if (
            typeof value.unitPricePaise !== 'number' ||
            !Number.isSafeInteger(value.unitPricePaise) ||
            value.unitPricePaise <= 0
        ) {
            throw new Error(
                'Correction proposal candidate purchase and sale transactions require a positive unitPricePaise.',
            );
        }
        const expected = value.quantity * value.unitPricePaise;
        if (
            Math.abs(expected - Math.round(expected)) > 1e-6 ||
            Math.round(expected) !== Math.abs(value.cashAmountPaise)
        ) {
            throw new Error(
                'Correction proposal candidate cashAmountPaise must equal quantity multiplied by unitPricePaise exactly in paise.',
            );
        }
        if (value.type === 'Purchase' && value.cashAmountPaise >= 0) {
            throw new Error('Correction proposal candidate purchase cash amount must be negative.');
        }
        if (value.type === 'Sale' && value.cashAmountPaise <= 0) {
            throw new Error('Correction proposal candidate sale cash amount must be positive.');
        }
    } else if (isTransfer) {
        if (
            typeof value.quantity !== 'number' ||
            !Number.isFinite(value.quantity) ||
            value.quantity <= 0
        ) {
            throw new Error(
                'Correction proposal candidate transfer transactions require a positive quantity.',
            );
        }
        if (value.unitPricePaise !== undefined) {
            throw new Error(
                'Correction proposal candidate transfer transactions cannot specify unitPricePaise: lots move at their existing unit costs.',
            );
        }
    } else if (value.quantity !== undefined || value.unitPricePaise !== undefined) {
        throw new Error(
            'Correction proposal candidate non-trade transactions cannot specify quantity or unitPricePaise.',
        );
    }
    if (!isAmountCorrection && (value.type === 'Fee' || value.type === 'Tax') && value.cashAmountPaise >= 0) {
        throw new Error('Correction proposal candidate fee and tax cash amounts must be negative.');
    }
    if (!isAmountCorrection && (value.type === 'Dividend' || value.type === 'Interest') && value.cashAmountPaise <= 0) {
        throw new Error(
            'Correction proposal candidate dividend and interest cash amounts must be positive.',
        );
    }
    if (!isAmountCorrection && value.type === 'Deposit' && value.cashAmountPaise <= 0) {
        throw new Error('Correction proposal candidate deposit cash amount must be positive.');
    }
    if (!isAmountCorrection && value.type === 'Withdrawal' && value.cashAmountPaise >= 0) {
        throw new Error('Correction proposal candidate withdrawal cash amount must be negative.');
    }
}

function validateHistory(history, status, createdAt, createdBy) {
    if (!Array.isArray(history) || history.length === 0) {
        throw new Error('Correction proposal history must be a non-empty array.');
    }
    const first = history[0];
    if (
        !isRecord(first) ||
        first.action !== 'created' ||
        first.at !== createdAt ||
        first.by !== createdBy
    ) {
        throw new Error(
            'Correction proposal history must start with a created entry by the creator at the creation time.',
        );
    }
    const last = history[history.length - 1];
    if (actionToStatus(last.action) !== status) {
        throw new Error(
            'Correction proposal status does not match the last entry of its audit history.',
        );
    }
    let previousTime = '';
    let sawApproved = false;
    for (let index = 0; index < history.length; index += 1) {
        const entry = history[index];
        if (!isRecord(entry)) {
            throw new Error('Correction proposal history entries must be objects.');
        }
        rejectUnknownKeys(entry, HISTORY_KEYS, `Correction proposal history entry ${index}`);
        requireCanonicalTimestampString(entry.at, `Correction proposal history entry ${index} at`);
        requireNonEmptyString(entry.by, `Correction proposal history entry ${index} by`);
        if (!AUDIT_ACTIONS.includes(entry.action)) {
            throw new Error(
                `Correction proposal history entry ${index} has an unsupported action.`,
            );
        }
        if (entry.note !== undefined) {
            requireNonEmptyString(entry.note, `Correction proposal history entry ${index} note`);
        }
        if (previousTime !== '' && entry.at < previousTime) {
            throw new Error('Correction proposal audit history timestamps must be non-decreasing.');
        }
        previousTime = entry.at;
        if (index === 0) continue;
        const previousAction = history[index - 1].action;
        if (
            previousAction === 'rejected' ||
            previousAction === 'applied' ||
            previousAction === 'withdrawn'
        ) {
            throw new Error(
                'Correction proposal audit history has entries after a terminal action.',
            );
        }
        if (entry.action === 'created') {
            throw new Error('Correction proposal history has more than one created entry.');
        }
        if (entry.action === 'approved') {
            if (sawApproved) {
                throw new Error('Correction proposal history has more than one approved entry.');
            }
            sawApproved = true;
        }
        if (entry.action === 'applied' && !sawApproved) {
            throw new Error('Correction proposal cannot be applied before it is approved.');
        }
    }
}

export function validateLedgerCorrectionProposalData(value) {
    if (!isRecord(value)) {
        throw new Error('Correction proposal must be an object.');
    }
    rejectUnknownKeys(value, PROPOSAL_KEYS, 'Correction proposal');
    requireNonEmptyString(value.proposalId, 'Correction proposal proposalId');
    requireCanonicalTimestampString(value.createdAt, 'Correction proposal createdAt');
    requireNonEmptyString(value.createdBy, 'Correction proposal createdBy');
    if (!SOURCE_KINDS.includes(value.sourceKind)) {
        throw new Error('Correction proposal sourceKind is not supported.');
    }
    requireNonEmptyString(value.sourceReference, 'Correction proposal sourceReference');
    if (!ACTIONS.includes(value.action)) {
        throw new Error('Correction proposal action must be add-transaction or flag-for-review.');
    }
    if (!STATUSES.includes(value.status)) {
        throw new Error('Correction proposal status is not supported.');
    }
    requireNonEmptyString(value.reason, 'Correction proposal reason');
    if ((value.basisTransactionId === undefined) !== (value.basisFingerprint === undefined)) {
        throw new Error(
            'Correction proposal basisTransactionId and basisFingerprint must be provided together.',
        );
    }
    if (value.basisTransactionId !== undefined) {
        requireNonEmptyString(value.basisTransactionId, 'Correction proposal basisTransactionId');
        requireNonEmptyString(value.basisFingerprint, 'Correction proposal basisFingerprint');
    }
    if (value.action === 'add-transaction') {
        if (value.candidate === undefined) {
            throw new Error(
                'Correction proposal add-transaction requires a candidate transaction.',
            );
        }
        validateCandidateRecord(value.candidate);
        if (value.candidate.correctionOfTransactionId !== undefined
            && value.candidate.correctionOfTransactionId !== value.basisTransactionId) {
            throw new Error(
                'Correction proposal candidate correctionOfTransactionId must match the proposal basisTransactionId.',
            );
        }
    } else if (value.candidate !== undefined) {
        throw new Error(
            'Correction proposal flag-for-review must not carry a candidate transaction.',
        );
    }
    if (value.status === 'applied') {
        requireNonEmptyString(
            value.appliedTransactionId,
            'Correction proposal appliedTransactionId',
        );
        requireCanonicalTimestampString(value.appliedAt, 'Correction proposal appliedAt');
        if (value.action !== 'add-transaction') {
            throw new Error(
                'Correction proposal applied status requires an add-transaction action.',
            );
        }
    } else if (value.appliedTransactionId !== undefined || value.appliedAt !== undefined) {
        throw new Error(
            'Correction proposal appliedTransactionId and appliedAt are present only on applied proposals.',
        );
    }
    validateHistory(value.history, value.status, value.createdAt, value.createdBy);
}

export function validateLedgerCorrectionProposalLogData(value) {
    if (!isRecord(value)) {
        throw new Error('Correction proposal log must be an object.');
    }
    rejectUnknownKeys(value, LOG_KEYS, 'Correction proposal log');
    if (value.schemaVersion !== 1) {
        throw new Error('Correction proposal log schemaVersion must be 1.');
    }
    requireNonEmptyString(value.sourceName, 'Correction proposal log sourceName');
    requireCanonicalTimestampString(value.createdAt, 'Correction proposal log createdAt');
    for (const key of [
        'proposalCount',
        'proposedCount',
        'approvedCount',
        'appliedCount',
        'rejectedCount',
        'withdrawnCount',
    ]) {
        if (!isNonNegativeInteger(value[key])) {
            throw new Error(`Correction proposal log ${key} must be a non-negative integer.`);
        }
    }
    if (!Array.isArray(value.proposals)) {
        throw new Error('Correction proposal log proposals must be an array.');
    }
    const seen = new Set();
    const counts = { proposed: 0, approved: 0, applied: 0, rejected: 0, withdrawn: 0 };
    for (const proposal of value.proposals) {
        validateLedgerCorrectionProposalData(proposal);
        if (seen.has(proposal.proposalId)) {
            throw new Error(
                `Correction proposal log contains duplicate proposal id "${proposal.proposalId}".`,
            );
        }
        seen.add(proposal.proposalId);
        counts[proposal.status] += 1;
    }
    const expected = [
        ['proposalCount', value.proposals.length],
        ['proposedCount', counts.proposed],
        ['approvedCount', counts.approved],
        ['appliedCount', counts.applied],
        ['rejectedCount', counts.rejected],
        ['withdrawnCount', counts.withdrawn],
    ];
    for (const [key, count] of expected) {
        if (value[key] !== count) {
            throw new Error(`Correction proposal log ${key} does not match its proposals.`);
        }
    }
}

export function parseLedgerCorrectionProposalLogJson(text) {
    let parsed;
    try {
        parsed = JSON.parse(text);
    } catch (error) {
        throw new Error(
            `Correction proposal log is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
            { cause: error },
        );
    }
    validateLedgerCorrectionProposalLogData(parsed);
    return parsed;
}

export function serializeLedgerCorrectionProposalLogData(log) {
    validateLedgerCorrectionProposalLogData(log);
    return `${JSON.stringify(log, null, 2)}\n`;
}

export function createLedgerCorrectionProposalLogData(sourceName, createdAt) {
    requireNonEmptyString(sourceName, 'Correction proposal log sourceName');
    requireCanonicalTimestampString(createdAt, 'Correction proposal log createdAt');
    return {
        schemaVersion: 1,
        sourceName,
        createdAt,
        proposalCount: 0,
        proposedCount: 0,
        approvedCount: 0,
        appliedCount: 0,
        rejectedCount: 0,
        withdrawnCount: 0,
        proposals: [],
    };
}

function withCounts(log) {
    const counts = { proposed: 0, approved: 0, applied: 0, rejected: 0, withdrawn: 0 };
    for (const proposal of log.proposals) {
        counts[proposal.status] += 1;
    }
    return {
        ...log,
        proposalCount: log.proposals.length,
        proposedCount: counts.proposed,
        approvedCount: counts.approved,
        appliedCount: counts.applied,
        rejectedCount: counts.rejected,
        withdrawnCount: counts.withdrawn,
    };
}

/**
 * Merge an imported log into the stored one. Every stored proposal
 * must survive with its immutable fields unchanged and its audit
 * history as a prefix of the imported history; new proposals may be
 * added. The stored log's sourceName and createdAt must match.
 */
export function extendLedgerCorrectionProposalLog(stored, next) {
    validateLedgerCorrectionProposalLogData(next);
    if (stored === null) {
        return next;
    }
    validateLedgerCorrectionProposalLogData(stored);
    if (next.sourceName !== stored.sourceName || next.createdAt !== stored.createdAt) {
        throw new Error(
            'Correction proposal log import must keep the stored sourceName and createdAt.',
        );
    }
    const nextById = new Map(next.proposals.map((proposal) => [proposal.proposalId, proposal]));
    for (const storedProposal of stored.proposals) {
        const imported = nextById.get(storedProposal.proposalId);
        if (imported === undefined) {
            throw new Error(
                `Correction proposal log import drops stored proposal "${storedProposal.proposalId}"; proposals are never removed.`,
            );
        }
        for (const key of [
            'createdAt',
            'createdBy',
            'sourceKind',
            'sourceReference',
            'action',
            'reason',
            'basisTransactionId',
            'basisFingerprint',
        ]) {
            if (imported[key] !== storedProposal[key]) {
                throw new Error(
                    `Correction proposal log import rewrites stored proposal "${storedProposal.proposalId}" field "${key}".`,
                );
            }
        }
        if (
            JSON.stringify(imported.candidate ?? null) !==
            JSON.stringify(storedProposal.candidate ?? null)
        ) {
            throw new Error(
                `Correction proposal log import rewrites stored proposal "${storedProposal.proposalId}" candidate.`,
            );
        }
        if (imported.history.length < storedProposal.history.length) {
            throw new Error(
                `Correction proposal log import drops audit history of stored proposal "${storedProposal.proposalId}".`,
            );
        }
        for (let index = 0; index < storedProposal.history.length; index += 1) {
            if (
                JSON.stringify(imported.history[index]) !==
                JSON.stringify(storedProposal.history[index])
            ) {
                throw new Error(
                    `Correction proposal log import rewrites audit history of stored proposal "${storedProposal.proposalId}".`,
                );
            }
        }
    }
    return next;
}

function transitionProposal(log, proposalId, status, by, at, note) {
    validateLedgerCorrectionProposalLogData(log);
    requireNonEmptyString(by, 'Correction proposal transition by');
    requireCanonicalTimestampString(at, 'Correction proposal transition at');
    if (note !== undefined) {
        requireNonEmptyString(note, 'Correction proposal transition note');
    }
    const index = log.proposals.findIndex((proposal) => proposal.proposalId === proposalId);
    if (index === -1) {
        throw new Error(`Correction proposal log has no proposal "${proposalId}".`);
    }
    const proposal = log.proposals[index];
    if (status === 'approved' || status === 'rejected') {
        if (proposal.status !== 'proposed') {
            throw new Error(
                `Correction proposal "${proposalId}" cannot move to "${status}" from status "${proposal.status}"; only a proposed proposal can be approved or rejected.`,
            );
        }
    } else if (status === 'withdrawn') {
        if (proposal.status !== 'proposed' && proposal.status !== 'approved') {
            throw new Error(
                `Correction proposal "${proposalId}" cannot be withdrawn from status "${proposal.status}"; only a proposed or approved proposal can be withdrawn.`,
            );
        }
    }
    const updated = {
        ...proposal,
        status,
        history: [
            ...proposal.history,
            { at, by, action: status, ...(note === undefined ? {} : { note }) },
        ],
    };
    const proposals = [...log.proposals];
    proposals[index] = updated;
    return withCounts({ ...log, proposals });
}

export function approveLedgerCorrectionProposalData(log, proposalId, by, at, note) {
    return transitionProposal(log, proposalId, 'approved', by, at, note);
}

export function rejectLedgerCorrectionProposalData(log, proposalId, by, at, note) {
    return transitionProposal(log, proposalId, 'rejected', by, at, note);
}

export function withdrawLedgerCorrectionProposalData(log, proposalId, by, at, note) {
    return transitionProposal(log, proposalId, 'withdrawn', by, at, note);
}

export function summarizeLedgerCorrectionProposalLog(log) {
    validateLedgerCorrectionProposalLogData(log);
    return {
        proposalCount: log.proposalCount,
        proposedCount: log.proposedCount,
        approvedCount: log.approvedCount,
        appliedCount: log.appliedCount,
        rejectedCount: log.rejectedCount,
        withdrawnCount: log.withdrawnCount,
    };
}

function formatPaise(paise) {
    const sign = paise < 0 ? '-' : '';
    const absolute = Math.abs(paise);
    return `${sign}₹${String(Math.floor(absolute / 100))}.${String(absolute % 100).padStart(2, '0')}`;
}

export function ledgerCorrectionProposalCandidateSummary(proposal) {
    if (proposal.candidate === undefined) {
        return 'Flag for review — no candidate transaction.';
    }
    const candidate = proposal.candidate;
    const quantity = candidate.quantity === undefined ? '' : ` × ${candidate.quantity}`;
    if (candidate.type === 'Transfer') {
        return `${candidate.type} ${candidate.instrumentId}${quantity} → ${candidate.destinationAccountId} — ${formatPaise(candidate.cashAmountPaise)} (${candidate.currency})`;
    }
    if (candidate.type === 'Deposit' || candidate.type === 'Withdrawal') {
        return `${candidate.type} — ${formatPaise(candidate.cashAmountPaise)} (${candidate.currency})`;
    }
    return `${candidate.type} ${candidate.instrumentId}${quantity} — ${formatPaise(candidate.cashAmountPaise)} (${candidate.currency})`;
}

/**
 * Spreadsheet-safe CSV export of a proposal log: every text cell is
 * double-quoted and a formula-like value is prefixed with a single
 * quote, mirroring the ledger CSV exporter. Wave N: the candidate
 * destination account, provenance and remaining candidate/basis
 * fields are exported too (appended after the original columns, so
 * existing column positions are unchanged) — previously a Transfer
 * proposal's destination and every candidate's provenance were
 * visible only in the JSON export, so a CSV reviewer could not see
 * where holdings would move or where the candidate came from.
 * Absent optional fields export as empty cells, never invented.
 */
export function ledgerCorrectionProposalsToCsv(log) {
    validateLedgerCorrectionProposalLogData(log);
    const quote = (value) => {
        const safe = /^[ \t]*[=+\-@']/.test(value) ? `'${value}` : value;
        return `"${safe.replace(/"/g, '""')}"`;
    };
    const lines = [
        [
            'proposalId',
            'createdAt',
            'createdBy',
            'sourceKind',
            'sourceReference',
            'action',
            'status',
            'reason',
            'candidateType',
            'candidateInstrumentId',
            'candidateCashAmountPaise',
            'candidateExternalReference',
            'appliedTransactionId',
            'appliedAt',
            'historyCount',
            'lastHistoryAction',
            'lastHistoryAt',
            'lastHistoryBy',
            'candidateId',
            'candidateAccountId',
            'candidateDestinationAccountId',
            'candidateDate',
            'candidateRecordedAt',
            'candidateQuantity',
            'candidateUnitPricePaise',
            'candidateCurrency',
            'candidateCashAccountId',
            'candidateCashAccountLinkedAt',
            'candidateNotes',
            'candidateProvenanceSource',
            'candidateProvenanceSourceId',
            'candidateCorrectionOfTransactionId',
            'basisTransactionId',
            'basisFingerprint',
            'lastHistoryNote',
        ].join(','),
    ];
    for (const proposal of log.proposals) {
        const last = proposal.history[proposal.history.length - 1];
        lines.push(
            [
                quote(proposal.proposalId),
                quote(proposal.createdAt),
                quote(proposal.createdBy),
                quote(proposal.sourceKind),
                quote(proposal.sourceReference),
                quote(proposal.action),
                quote(proposal.status),
                quote(proposal.reason),
                quote(proposal.candidate?.type ?? ''),
                quote(proposal.candidate?.instrumentId ?? ''),
                proposal.candidate === undefined ? '' : String(proposal.candidate.cashAmountPaise),
                quote(proposal.candidate?.externalReference ?? ''),
                quote(proposal.appliedTransactionId ?? ''),
                quote(proposal.appliedAt ?? ''),
                String(proposal.history.length),
                quote(last.action),
                quote(last.at),
                quote(last.by),
                quote(proposal.candidate?.id ?? ''),
                quote(proposal.candidate?.accountId ?? ''),
                quote(proposal.candidate?.destinationAccountId ?? ''),
                quote(proposal.candidate?.date ?? ''),
                quote(proposal.candidate?.recordedAt ?? ''),
                proposal.candidate?.quantity === undefined
                    ? '' : String(proposal.candidate.quantity),
                proposal.candidate?.unitPricePaise === undefined
                    ? '' : String(proposal.candidate.unitPricePaise),
                quote(proposal.candidate?.currency ?? ''),
                quote(proposal.candidate?.cashAccountId ?? ''),
                quote(proposal.candidate?.cashAccountLinkedAt ?? ''),
                quote(proposal.candidate?.notes ?? ''),
                // Provenance arrives either as the live object or as
                // the serialized flat pair; both name the same origin.
                quote(proposal.candidate?.provenance?.source
                    ?? proposal.candidate?.provenanceSource ?? ''),
                quote(proposal.candidate?.provenance?.sourceId
                    ?? proposal.candidate?.provenanceSourceId ?? ''),
                quote(proposal.candidate?.correctionOfTransactionId ?? ''),
                quote(proposal.basisTransactionId ?? ''),
                quote(proposal.basisFingerprint ?? ''),
                quote(last.note ?? ''),
            ].join(','),
        );
    }
    return `${lines.join('\r\n')}\r\n`;
}
