/**
 * Ledger persistence repository (Mission 8, P0).
 *
 * Server-side persistence for the three ledger collections that
 * Mission 7 left in memory only: import templates, the pending-review
 * queue, and the reconciliation history. The collections live as
 * arrays in the v15 workspace payload (`scripts/dashboard/
 * workspace-database.mjs`); this module is the only server writer
 * for them, and it is a thin wrapper over the `@pfo/models` domain
 * functions — it never re-implements a domain rule.
 *
 * Envelope rule: the payload stores item arrays only. The model
 * envelopes (`schemaVersion`, `sourceName`, `createdAt`, recomputed
 * counts) are synthesized here on every read with
 * `sourceName: 'pfo-os-workspace'` and `createdAt` = the earliest
 * item timestamp (now when empty).
 *
 * Concurrency: every write goes through `WorkspaceDatabase.
 * saveWorkspace` with `expectedUpdatedAt`. A stale value throws the
 * workspace conflict (HTTP 409); there is no other locking.
 *
 * Record shapes: the payload stores ledger transactions in the
 * dashboard money-object form (`cashAmount: { amount, currency }`),
 * while the model import/export gate uses the canonical paise form
 * (`cashAmountPaise`, `unitPricePaise`, `currency`). The commit path
 * converts between the two and lets the gate re-validate every
 * record; a pre-existing ledger transaction that cannot round-trip
 * to integer paise fails the commit with a clear error and no write.
 * A queued candidate whose account or instrument does not exist in
 * the workspace is rejected at creation, and — for a candidate whose
 * reference disappeared after creation — left `approved` with a
 * reason at commit time, exactly like a gate rejection.
 */

// The built `@pfo/core` Identifier, imported by relative dist path —
// the same pattern the server uses for `@pfo/backtesting` and
// `@pfo/models` (see serve.mjs). A bare `@pfo/core` specifier does NOT
// resolve here: nothing declares it as a dependency, so a fresh
// `pnpm install` creates no `node_modules/@pfo/core` link and both the
// real server (plain node) and these tests fail with
// ERR_MODULE_NOT_FOUND (CI run 46648928300). The dist is built before
// tests run (`pnpm test` builds first), so this is never stale here.
import { createHash } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { Identifier } from '../../packages/core/dist/index.js';
import { reconcileInvestmentStatement } from '../../apps/dashboard/investment-statement-reconciliation.js';
import { partitionStoredCorporateActionsForPortfolio } from '../../apps/dashboard/investment-corporate-actions.js';
import { validateLedgerWorkspaceCollections } from '../../apps/dashboard/ledger-workspace-collections.js';
import { extendLedgerCorrectionProposalLog } from '../../apps/dashboard/ledger-correction-proposals.js';
import {
    planLedgerAmountDiscrepancy,
    validateLedgerFindingEvidenceCollection,
} from '../../apps/dashboard/ledger-finding-evidence.js';
import {
    mergeAccountLinkCollections,
    validateAccountLinkCollection,
} from '../../apps/dashboard/account-linking.js';

const WORKSPACE_SOURCE_NAME = 'pfo-os-workspace';

export class LedgerNotFoundError extends Error {
    constructor(message) {
        super(message);
        this.name = 'LedgerNotFoundError';
        this.statusCode = 404;
    }
}

async function loadModels() {
    return import('../../packages/models/dist/index.js');
}

function rejectUnknownKeys(value, allowed, label) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new RangeError(`${label} must be an object.`);
    }
    const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
    if (unknown.length > 0) {
        throw new RangeError(`${label} has unknown field(s): ${unknown.sort().join(', ')}.`);
    }
}

function requireNonEmptyString(value, label) {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new RangeError(`${label} must be a non-empty string.`);
    }
    return value;
}

/** A complete, empty schema-v16 workspace payload. Used only when no snapshot exists yet. */
function emptyWorkspacePayload() {
    return {
        schemaVersion: 16,
        currency: 'INR',
        records: [],
        goals: [],
        cashFlowEntries: [],
        budgets: [],
        historicalSnapshots: [],
        investmentAccounts: [],
        investmentInstruments: [],
        investmentTransactions: [],
        investmentValuations: [],
        investmentCashAccounts: [],
        investmentCashMovements: [],
        investmentCashTransfers: [],
        investmentCashStatements: [],
        investmentAllocationPolicies: [],
        investmentConcentrationPolicies: [],
        investmentExposureClassifications: [],
        investmentExposurePolicies: [],
        investmentDrawdownSnapshots: [],
        investmentDrawdownCalendars: [],
        investmentStatementEvidence: [],
        familyMembers: [],
        familyInstitutions: [],
        familyAccounts: [],
        familyManualHoldings: [],
        familyLiabilities: [],
        ledgerImportTemplates: [],
        ledgerPendingReviewQueue: [],
        ledgerReconciliationHistory: [],
        investmentCorporateActions: [],
        accountLinks: [],
        ledgerCorrectionProposals: [],
        ledgerReconciliationFindings: [],
        investmentLedgerImportOutcomes: [],
        investmentLedgerImportSessions: [],
        ledgerReconciliationRuns: [],
    };
}

function earliestTimestamp(items, pick) {
    if (items.length === 0) return new Date().toISOString();
    let earliest = pick(items[0]);
    for (const item of items) {
        const at = pick(item);
        if (at < earliest) earliest = at;
    }
    return earliest;
}

function templateCollection(templates) {
    return {
        schemaVersion: 1,
        sourceName: WORKSPACE_SOURCE_NAME,
        createdAt: earliestTimestamp(templates, (template) => template.createdAt),
        templateCount: templates.length,
        templates,
    };
}

function pendingReviewQueue(items) {
    const counts = { pending: 0, approved: 0, applied: 0, rejected: 0, withdrawn: 0 };
    for (const item of items) counts[item.status] += 1;
    return {
        schemaVersion: 1,
        sourceName: WORKSPACE_SOURCE_NAME,
        createdAt: earliestTimestamp(items, (item) => item.createdAt),
        itemCount: items.length,
        pendingCount: counts.pending,
        approvedCount: counts.approved,
        appliedCount: counts.applied,
        rejectedCount: counts.rejected,
        withdrawnCount: counts.withdrawn,
        items,
    };
}

function reconciliationHistory(entries) {
    let reconciledCount = 0;
    let differencesFoundCount = 0;
    let findingCount = 0;
    for (const entry of entries) {
        if (entry.status === 'reconciled') reconciledCount += 1;
        else differencesFoundCount += 1;
        findingCount += entry.findingCount;
    }
    return {
        schemaVersion: 1,
        sourceName: WORKSPACE_SOURCE_NAME,
        createdAt: earliestTimestamp(entries, (entry) => entry.generatedAt),
        entryCount: entries.length,
        reconciledCount,
        differencesFoundCount,
        findingCount,
        entries,
    };
}

function readSnapshot(database) {
    const snapshot = database.getWorkspace();
    if (!snapshot) return { payload: emptyWorkspacePayload(), updatedAt: null };
    return { payload: snapshot.payload, updatedAt: snapshot.updatedAt };
}

/** Read the ledger collections plus the corporate-action evidence collection and the snapshot version for optimistic concurrency. */
export function getLedgerCollections(database) {
    const { payload, updatedAt } = readSnapshot(database);
    return {
        templates: payload.ledgerImportTemplates,
        pendingReviewItems: payload.ledgerPendingReviewQueue,
        reconciliationEntries: payload.ledgerReconciliationHistory,
        investmentCorporateActions: payload.investmentCorporateActions,
        ledgerCorrectionProposals: payload.ledgerCorrectionProposals ?? [],
        ledgerReconciliationFindings: payload.ledgerReconciliationFindings ?? [],
        ledgerReconciliationRuns: payload.ledgerReconciliationRuns ?? [],
        // Mission 9 sequence 8 hydration parity: outcomes and sessions
        // hydrate absent browser mirrors like the other collections.
        investmentLedgerImportOutcomes: payload.investmentLedgerImportOutcomes ?? [],
        investmentLedgerImportSessions: payload.investmentLedgerImportSessions ?? [],
        updatedAt,
    };
}

function saveLedgerCollections(database, payload, expectedUpdatedAt) {
    return database.saveWorkspace(payload, expectedUpdatedAt);
}

// ---------------------------------------------------------------- templates

const TEMPLATE_BODY_KEYS = [
    'templateId',
    'name',
    'description',
    'providerId',
    'providerName',
    'mapping',
    'createdBy',
];
const TEMPLATE_UPDATE_KEYS = ['name', 'providerName', 'description', 'mapping', 'updatedBy'];

/** Create a template. `createdAt`/`updatedAt` are server time; the body must not carry them. */
export async function createLedgerTemplate(database, body, expectedUpdatedAt) {
    rejectUnknownKeys(body, TEMPLATE_BODY_KEYS, 'Ledger import template');
    const models = await loadModels();
    const { payload } = readSnapshot(database);
    const template = models.createLedgerImportTemplate({
        templateId: requireNonEmptyString(body.templateId, 'Ledger import template templateId'),
        name: requireNonEmptyString(body.name, 'Ledger import template name'),
        providerId: requireNonEmptyString(body.providerId, 'Ledger import template providerId'),
        providerName: requireNonEmptyString(
            body.providerName,
            'Ledger import template providerName',
        ),
        ...(body.description === undefined ? {} : { description: body.description }),
        mapping: body.mapping,
        createdAt: new Date(),
        createdBy: requireNonEmptyString(body.createdBy, 'Ledger import template createdBy'),
    });
    const next = models.appendLedgerImportTemplateToCollection(
        templateCollection(payload.ledgerImportTemplates),
        template,
    );
    const saved = saveLedgerCollections(
        database,
        { ...payload, ledgerImportTemplates: [...next.templates] },
        expectedUpdatedAt,
    );
    return { template, updatedAt: saved.updatedAt };
}

/** Update a template by supersede. `providerId` cannot change; `updatedAt` is server time. */
export async function updateLedgerTemplate(database, templateId, changes, expectedUpdatedAt) {
    rejectUnknownKeys(changes, TEMPLATE_UPDATE_KEYS, 'Ledger import template update');
    const models = await loadModels();
    const { payload } = readSnapshot(database);
    const collection = templateCollection(payload.ledgerImportTemplates);
    const existing = models.findLedgerImportTemplate(collection, templateId);
    if (!existing) {
        throw new LedgerNotFoundError(`Ledger import template "${templateId}" does not exist.`);
    }
    const updated = models.updateLedgerImportTemplate(existing, {
        ...changes,
        updatedAt: new Date(),
    });
    const next = models.updateLedgerImportTemplateInCollection(collection, updated);
    const saved = saveLedgerCollections(
        database,
        { ...payload, ledgerImportTemplates: [...next.templates] },
        expectedUpdatedAt,
    );
    return { template: updated, updatedAt: saved.updatedAt };
}

// ------------------------------------------------------------ pending review

const PENDING_ITEM_BODY_KEYS = [
    'itemId',
    'sourceRowIndex',
    'sourceName',
    'templateId',
    'importBatchId',
    'candidate',
    'createdBy',
    'note',
];

function assertCandidateReferences(payload, candidate) {
    if (!payload.investmentAccounts.some((account) => account.id === candidate.accountId)) {
        throw new RangeError(
            `Ledger pending-review candidate references unknown account "${candidate.accountId}".`,
        );
    }
    // Deposit/Withdrawal are cash-only (instrumentId ''), so there is
    // no instrument reference to resolve — the same rule
    // candidateReferencesKnown applies at commit time. Without this,
    // a Deposit/Withdrawal amount correction could never be
    // generated or applied.
    if (candidate.type === 'Deposit' || candidate.type === 'Withdrawal') {
        if (candidate.instrumentId !== '') {
            throw new RangeError(
                'Deposit and withdrawal candidates are cash-only and must have an empty instrument ID.',
            );
        }
        return;
    }
    if (
        !payload.investmentInstruments.some(
            (instrument) => instrument.id === candidate.instrumentId,
        )
    ) {
        throw new RangeError(
            `Ledger pending-review candidate references unknown instrument "${candidate.instrumentId}".`,
        );
    }
}

/** Create a pending-review item. The candidate is a canonical export record; creation runs it through the transaction constructor, so cash signs and cash-account link rules are enforced before anything is stored. */
export async function createPendingReviewItem(database, body, expectedUpdatedAt) {
    rejectUnknownKeys(body, PENDING_ITEM_BODY_KEYS, 'Ledger pending-review item');
    const models = await loadModels();
    const { payload } = readSnapshot(database);
    const input = models.investmentTransactionRecordToInput(body.candidate);
    assertCandidateReferences(payload, input);
    const item = models.createLedgerPendingReviewItem({
        itemId: requireNonEmptyString(body.itemId, 'Ledger pending-review itemId'),
        candidate: input,
        sourceName: requireNonEmptyString(body.sourceName, 'Ledger pending-review sourceName'),
        ...(body.sourceRowIndex === undefined ? {} : { sourceRowIndex: body.sourceRowIndex }),
        ...(body.templateId === undefined ? {} : { templateId: body.templateId }),
        ...(body.importBatchId === undefined ? {} : { importBatchId: body.importBatchId }),
        createdAt: new Date(),
        createdBy: requireNonEmptyString(body.createdBy, 'Ledger pending-review createdBy'),
        ...(body.note === undefined ? {} : { note: body.note }),
    });
    const next = models.appendLedgerPendingReviewItemToQueue(
        pendingReviewQueue(payload.ledgerPendingReviewQueue),
        item,
    );
    const saved = saveLedgerCollections(
        database,
        { ...payload, ledgerPendingReviewQueue: [...next.items] },
        expectedUpdatedAt,
    );
    return { item, updatedAt: saved.updatedAt };
}

const PENDING_TRANSITIONS = {
    approve: 'approveLedgerPendingReviewItem',
    reject: 'rejectLedgerPendingReviewItem',
    withdraw: 'withdrawLedgerPendingReviewItem',
};

/** Approve, reject or withdraw one item. Each transition appends exactly one audit entry. */
export async function transitionPendingReviewItem(
    database,
    itemId,
    action,
    options,
    expectedUpdatedAt,
) {
    if (!Object.hasOwn(PENDING_TRANSITIONS, action)) {
        throw new RangeError(`Ledger pending-review action "${action}" is not supported.`);
    }
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
        throw new RangeError('Ledger pending-review transition options are required.');
    }
    rejectUnknownKeys(options, ['by', 'note', 'at'], 'Ledger pending-review transition');
    const models = await loadModels();
    const { payload } = readSnapshot(database);
    const queue = pendingReviewQueue(payload.ledgerPendingReviewQueue);
    const existing = queue.items.find((item) => item.itemId === itemId);
    if (!existing) {
        throw new LedgerNotFoundError(`Ledger pending-review item "${itemId}" does not exist.`);
    }
    const at = options.at === undefined ? new Date() : new Date(options.at);
    if (!Number.isFinite(at.getTime())) {
        throw new RangeError('Ledger pending-review transition at must be a valid timestamp.');
    }
    const transitioned = models[PENDING_TRANSITIONS[action]](existing, {
        by: requireNonEmptyString(options.by, 'Ledger pending-review transition by'),
        at,
        ...(options.note === undefined ? {} : { note: options.note }),
    });
    const next = models.updateLedgerPendingReviewItemInQueue(queue, transitioned);
    const saved = saveLedgerCollections(
        database,
        { ...payload, ledgerPendingReviewQueue: [...next.items] },
        expectedUpdatedAt,
    );
    return { item: transitioned, updatedAt: saved.updatedAt };
}

// ------------------------------------------------------- reconciliation history

const HISTORY_ENTRY_BODY_KEYS = [
    'entryId',
    'reportKind',
    'asOf',
    'sourceName',
    'status',
    'transactionCount',
    'findingCount',
    'mismatchCount',
    'unmatchedCount',
    'ambiguousCount',
    'reportText',
];

/** Append one history entry. The server computes the SHA-256 digest from `reportText`. */
export async function appendReconciliationHistoryEntry(database, body, expectedUpdatedAt) {
    rejectUnknownKeys(body, HISTORY_ENTRY_BODY_KEYS, 'Ledger reconciliation history entry');
    const models = await loadModels();
    const { payload } = readSnapshot(database);
    const asOf = new Date(body.asOf);
    if (!Number.isFinite(asOf.getTime())) {
        throw new RangeError('Ledger reconciliation history asOf must be a valid timestamp.');
    }
    const entry = models.createLedgerReconciliationHistoryEntry({
        entryId: requireNonEmptyString(body.entryId, 'Ledger reconciliation history entryId'),
        reportKind: body.reportKind,
        asOf,
        generatedAt: new Date(),
        sourceName: requireNonEmptyString(
            body.sourceName,
            'Ledger reconciliation history sourceName',
        ),
        status: body.status,
        transactionCount: body.transactionCount,
        findingCount: body.findingCount,
        mismatchCount: body.mismatchCount,
        unmatchedCount: body.unmatchedCount,
        ambiguousCount: body.ambiguousCount,
        reportText: requireNonEmptyString(
            body.reportText,
            'Ledger reconciliation history reportText',
        ),
    });
    const next = models.appendLedgerReconciliationHistoryEntry(
        reconciliationHistory(payload.ledgerReconciliationHistory),
        entry,
    );
    const saved = saveLedgerCollections(
        database,
        { ...payload, ledgerReconciliationHistory: [...next.entries] },
        expectedUpdatedAt,
    );
    return { entry, updatedAt: saved.updatedAt };
}

// --------------------------------------------------------------------- commit

function payloadTransactionToInput(models, record) {
    let input;
    try {
        input = {
            id: Identifier.create(record.id),
            accountId: record.accountId,
            instrumentId: record.instrumentId,
            type: record.type,
            cashAmount: new models.Money(
                record.cashAmount.amount,
                record.cashAmount.currency,
            ),
            date: new Date(record.date),
            recordedAt: new Date(record.recordedAt),
            ...(record.cashAccountId === undefined ? {} : { cashAccountId: record.cashAccountId }),
            ...(record.cashAccountLinkedAt === undefined
                ? {}
                : { cashAccountLinkedAt: new Date(record.cashAccountLinkedAt) }),
            ...(record.quantity === undefined ? {} : { quantity: record.quantity }),
            ...(record.unitPrice === undefined
                ? {}
                : {
                      unitPrice: new models.Money(
                          record.unitPrice.amount,
                          record.unitPrice.currency,
                      ),
                  }),
            ...(record.externalReference === undefined
                ? {}
                : { externalReference: record.externalReference }),
            ...(record.notes === undefined ? {} : { notes: record.notes }),
            ...(record.destinationAccountId === undefined
                ? {}
                : { destinationAccountId: record.destinationAccountId }),
            ...(record.provenance === undefined ? {} : { provenance: record.provenance }),
            ...(record.correctionOfTransactionId === undefined
                ? {}
                : { correctionOfTransactionId: record.correctionOfTransactionId }),
        };
        return new models.InvestmentTransaction(input);
    } catch (error) {
        throw new RangeError(
            `Stored ledger transaction "${record.id}" cannot be loaded for commit: ${error instanceof Error ? error.message : String(error)}`,
            { cause: error },
        );
    }
}

/** Canonical paise record -> dashboard money-object record for the workspace payload. */
function paiseRecordToPayloadRecord(record) {
    const {
        unitPricePaise, cashAmountPaise, currency,
        provenanceSource, provenanceSourceId, ...rest
    } = record;
    return {
        ...rest,
        ...(unitPricePaise === undefined
            ? {}
            : { unitPrice: { amount: unitPricePaise / 100, currency } }),
        cashAmount: { amount: cashAmountPaise / 100, currency },
        ...(provenanceSource === undefined
            ? {}
            : {
                  provenance: {
                      source: provenanceSource,
                      ...(provenanceSourceId === undefined
                          ? {}
                          : { sourceId: provenanceSourceId }),
                  },
              }),
    };
}

/**
 * Whether a candidate's references exist in the workspace.
 * Deposit/Withdrawal are cash-only (instrumentId ''), so no
 * instrument reference is required; a Transfer's destination
 * account must exist (Mission 9, S7).
 */
function candidateReferencesKnown(candidate, accountIds, instrumentIds) {
    if (!accountIds.has(candidate.accountId)) return false;
    if (candidate.type === 'Deposit' || candidate.type === 'Withdrawal') return true;
    if (!instrumentIds.has(candidate.instrumentId)) return false;
    if (candidate.type === 'Transfer'
        && !accountIds.has(candidate.destinationAccountId)) return false;
    return true;
}

/**
 * Commit every approved item through the import gate. Items the gate
 * rejects — and items whose account or instrument reference is no
 * longer in the workspace — stay `approved` with the reason
 * reported. Returns `{ committed, rejected, updatedAt }`.
 */
export async function commitPendingReviewItems(database, options, expectedUpdatedAt) {
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
        throw new RangeError('Ledger pending-review commit options are required.');
    }
    rejectUnknownKeys(options, ['committedBy', 'note'], 'Ledger pending-review commit');
    const models = await loadModels();
    const { payload } = readSnapshot(database);
    const items = payload.ledgerPendingReviewQueue;
    const approved = items.filter((item) => item.status === 'approved');
    const committedBy = requireNonEmptyString(
        options.committedBy,
        'Ledger pending-review committedBy',
    );
    if (approved.length === 0) {
        return { committed: [], rejected: [], updatedAt: readSnapshot(database).updatedAt };
    }
    const accountIds = new Set(payload.investmentAccounts.map((account) => account.id));
    const instrumentIds = new Set(
        payload.investmentInstruments.map((instrument) => instrument.id),
    );
    const committable = [];
    const unreferenced = [];
    for (const item of approved) {
        if (candidateReferencesKnown(item.candidate, accountIds, instrumentIds)) {
            committable.push(item);
        } else {
            unreferenced.push(item);
        }
    }
    const nonApproved = items.filter((item) => item.status !== 'approved');
    if (committable.length === 0) {
        return {
            committed: [],
            rejected: unreferenced.map((item) => ({
                itemId: item.itemId,
                reason: `Candidate references an account or instrument that is not in the workspace ledger.`,
                classification: 'unknown-reference',
            })),
            updatedAt: readSnapshot(database).updatedAt,
        };
    }
    const ledger = new models.InvestmentLedger(
        payload.investmentTransactions.map((record) =>
            payloadTransactionToInput(models, record),
        ),
    );
    const importedAt = new Date();
    const result = models.commitApprovedPendingReviewItems(
        pendingReviewQueue([...nonApproved, ...committable]),
        ledger,
        {
            sourceName: WORKSPACE_SOURCE_NAME,
            importedAt,
            committedBy,
            ...(options.note === undefined ? {} : { note: options.note }),
        },
    );
    const committedById = new Map(
        result.queue.items.map((item) => [item.itemId, item]),
    );
    const finalItems = items.map((item) => committedById.get(item.itemId) ?? item);
    const exported = models.exportInvestmentLedgerToJson(result.ledger, {
        sourceName: WORKSPACE_SOURCE_NAME,
        exportedAt: importedAt,
    });
    const saved = saveLedgerCollections(
        database,
        {
            ...payload,
            investmentTransactions: exported.transactions.map(paiseRecordToPayloadRecord),
            ledgerPendingReviewQueue: finalItems,
        },
        expectedUpdatedAt,
    );
    return {
        committed: result.committed,
        rejected: [
            ...result.rejected,
            ...unreferenced.map((item) => ({
                itemId: item.itemId,
                reason: `Candidate references an account or instrument that is not in the workspace ledger.`,
                classification: 'unknown-reference',
            })),
        ],
        updatedAt: saved.updatedAt,
    };
}

// ------------------------------------------------------- corporate actions (Mission 9, C1)

const CORPORATE_ACTION_BODY_KEYS = [
    'id',
    'eventId',
    'instrumentId',
    'type',
    'effectiveAt',
    'availableAt',
    'sourceKind',
    'sourceEvidenceId',
    'factor',
    'amountPerShareMinorUnits',
    'previousSymbol',
    'newSymbol',
    'createdBy',
];
const CORPORATE_ACTION_TRANSITIONS = {
    confirm: 'valid',
    'mark-ambiguous': 'ambiguous',
    'mark-invalid': 'invalid',
};

async function loadAnalytics() {
    return import('../../packages/analytics/dist/index.js');
}

/** Read the corporate-action evidence collection plus the snapshot version for optimistic concurrency. */
export function getCorporateActions(database) {
    const { payload, updatedAt } = readSnapshot(database);
    return { records: payload.investmentCorporateActions, updatedAt };
}

function assertCorporateActionInstrument(payload, instrumentId) {
    if (
        !payload.investmentInstruments.some(
            (instrument) => instrument.id === instrumentId,
        )
    ) {
        throw new RangeError(
            `Corporate action references unknown instrument "${instrumentId}".`,
        );
    }
}

/**
 * Create one stored evidence record. `recordedAt` is server time;
 * the body must not carry it. The instrument must already exist in
 * the workspace ledger; the record starts `pending` and is confirmed
 * through the transition endpoint. The model validates the record
 * (type rules, timestamps, evidence derivation, history) before
 * anything is stored.
 */
export async function createCorporateAction(database, body, expectedUpdatedAt) {
    rejectUnknownKeys(body, CORPORATE_ACTION_BODY_KEYS, 'Corporate action');
    const models = await loadModels();
    const { payload } = readSnapshot(database);
    assertCorporateActionInstrument(payload, body.instrumentId);
    const record = models.createStoredCorporateAction({
        id: requireNonEmptyString(body.id, 'Corporate action id'),
        eventId: requireNonEmptyString(body.eventId, 'Corporate action eventId'),
        instrumentId: requireNonEmptyString(body.instrumentId, 'Corporate action instrumentId'),
        type: body.type,
        effectiveAt: new Date(body.effectiveAt),
        availableAt: new Date(body.availableAt),
        recordedAt: new Date(),
        sourceKind: body.sourceKind,
        sourceEvidenceId: requireNonEmptyString(
            body.sourceEvidenceId,
            'Corporate action sourceEvidenceId',
        ),
        ...(body.factor === undefined ? {} : { factor: body.factor }),
        ...(body.amountPerShareMinorUnits === undefined
            ? {}
            : { amountPerShareMinorUnits: body.amountPerShareMinorUnits }),
        ...(body.previousSymbol === undefined
            ? {}
            : { previousSymbol: body.previousSymbol }),
        ...(body.newSymbol === undefined ? {} : { newSymbol: body.newSymbol }),
        by: requireNonEmptyString(body.createdBy, 'Corporate action createdBy'),
    });
    const next = models.appendStoredCorporateAction(
        payload.investmentCorporateActions,
        record,
    );
    const saved = saveLedgerCollections(
        database,
        { ...payload, investmentCorporateActions: [...next] },
        expectedUpdatedAt,
    );
    return { record, updatedAt: saved.updatedAt };
}

/** Confirm, mark ambiguous or mark invalid one record. Each transition appends exactly one audit entry. */
export async function transitionCorporateAction(
    database,
    recordId,
    action,
    options,
    expectedUpdatedAt,
) {
    if (!Object.hasOwn(CORPORATE_ACTION_TRANSITIONS, action)) {
        throw new RangeError(`Corporate action transition "${action}" is not supported.`);
    }
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
        throw new RangeError('Corporate action transition options are required.');
    }
    rejectUnknownKeys(options, ['by', 'note', 'at'], 'Corporate action transition');
    const models = await loadModels();
    const { payload } = readSnapshot(database);
    const existing = payload.investmentCorporateActions.find((record) => record.id === recordId);
    if (!existing) {
        throw new LedgerNotFoundError(`Corporate action "${recordId}" does not exist.`);
    }
    const at = options.at === undefined ? new Date() : new Date(options.at);
    if (!Number.isFinite(at.getTime())) {
        throw new RangeError('Corporate action transition at must be a valid timestamp.');
    }
    const transitioned = models.transitionStoredCorporateAction(existing, {
        to: CORPORATE_ACTION_TRANSITIONS[action],
        by: requireNonEmptyString(options.by, 'Corporate action transition by'),
        at,
        ...(options.note === undefined ? {} : { note: options.note }),
    });
    const next = payload.investmentCorporateActions.map((record) =>
        (record.id === recordId ? transitioned : record),
    );
    models.validateStoredCorporateActionCollection(next);
    const saved = saveLedgerCollections(
        database,
        { ...payload, investmentCorporateActions: next },
        expectedUpdatedAt,
    );
    return { record: transitioned, updatedAt: saved.updatedAt };
}

/**
 * Preview what the stored evidence does to the ledger at `asOf`:
 * the evidence-set validation report, the resolved current versions
 * (one per event, point-in-time), and the before/after position
 * reconciliation — the same analysis with and without the resolved
 * actions applied. The preview never writes and never rewrites a
 * transaction; a split or dividend that cannot be represented in
 * whole shares or whole paise is reported as a refusal with its
 * residual, not rounded. Valid evidence of an unmodelled type
 * (rights, merger, spin-off, delisting) is returned
 * in `unappliedActions` and flagged on the after positions with
 * the reason — confirming one no longer refuses the whole preview
 * (Mission 9, sequence 4). A symbol-change is identity continuity
 * (Mission 10): holdings stay keyed by instrument id, quantities
 * and cost untouched, and it is returned in `symbolChanges`. A stored record that cannot be loaded as a
 * ledger transaction fails the preview with a clear error and no
 * write, exactly like the commit path.
 */
export async function previewCorporateActions(database, asOfInput) {
    const models = await loadModels();
    const analytics = await loadAnalytics();
    const { payload } = readSnapshot(database);
    const asOf = asOfInput === undefined ? new Date() : new Date(asOfInput);
    if (!Number.isFinite(asOf.getTime())) {
        throw new RangeError('Corporate-action preview asOf must be a valid timestamp.');
    }
    const setReport = models.validateStoredCorporateActionSet(
        payload.investmentCorporateActions,
        {
            knownInstrumentIds: payload.investmentInstruments.map((instrument) => instrument.id),
            asOf: asOf.toISOString(),
        },
    );
    const records = payload.investmentCorporateActions;
    // Throws on a malformed record, a duplicate id or exact
    // duplicate evidence; the set report above already lists the
    // per-record defects, so this is the collection-level gate.
    models.validateStoredCorporateActionCollection(records);
    let resolved;
    let unappliedActions;
    let symbolChanges;
    let resolutionRefusal = null;
    try {
        const partitioned = analytics.partitionStoredCorporateActionsForAnalysis(records, asOf);
        resolved = partitioned.actions;
        unappliedActions = partitioned.unapplied;
        symbolChanges = partitioned.symbolChanges;
    } catch (error) {
        // An ambiguous correction fails closed: the preview still
        // returns the set report and the before positions so the
        // review surface can show what is wrong, with no after state.
        resolutionRefusal = error instanceof Error ? error.message : String(error);
        resolved = [];
        unappliedActions = [];
        symbolChanges = [];
    }
    const accounts = payload.investmentAccounts.map((account) =>
        new models.InvestmentAccount(
            Identifier.create(account.id),
            account.name,
            account.type,
            account.currency,
            account.institution,
            account.description,
        ),
    );
    const instruments = payload.investmentInstruments.map((instrument) =>
        new models.InvestmentInstrument(
            Identifier.create(instrument.id),
            instrument.name,
            instrument.type,
            instrument.currency,
            {
                ...(instrument.symbol === undefined ? {} : { symbol: instrument.symbol }),
                ...(instrument.exchange === undefined ? {} : { exchange: instrument.exchange }),
                ...(instrument.isin === undefined ? {} : { isin: instrument.isin }),
            },
            instrument.description,
        ),
    );
    const transactions = payload.investmentTransactions.map((record) =>
        payloadTransactionToInput(models, record),
    );
    const valuations = payload.investmentValuations.map((valuation) => ({
        instrumentId: valuation.instrumentId,
        price: new models.Money(valuation.price.amount, valuation.price.currency),
        asOf: new Date(valuation.asOf),
        recordedAt: new Date(valuation.recordedAt),
        sourceType: valuation.sourceType,
        sourceName: valuation.sourceName,
    }));
    const baseInput = {
        accounts,
        instruments,
        transactions,
        valuations,
        asOfDate: asOf,
    };
    const before = analytics.analyzeInvestmentLedger(baseInput);
    let after = null;
    let refusal = resolutionRefusal;
    if (refusal === null) {
        try {
            after = analytics.analyzeInvestmentLedger({
                ...baseInput,
                corporateActions: resolved,
                unappliedCorporateActions: unappliedActions,
            });
        } catch (error) {
            refusal = error instanceof Error ? error.message : String(error);
        }
    }
    return {
        asOf: asOf.toISOString(),
        setReport,
        resolvedActions: resolved.map((action) => ({
            instrumentId: action.instrumentId,
            kind: action.kind,
            ...(action.ratio === undefined ? {} : { ratio: action.ratio }),
            ...(action.amountPerShareMinorUnits === undefined
                ? {}
                : { amountPerShareMinorUnits: action.amountPerShareMinorUnits }),
            date: action.date.toISOString(),
            recordedAt: action.recordedAt.toISOString(),
            ...(action.eventId === undefined ? {} : { eventId: action.eventId }),
            ...(action.evidenceId === undefined ? {} : { evidenceId: action.evidenceId }),
        })),
        unappliedActions,
        symbolChanges,
        before: serializePositions(before),
        after: after === null ? null : serializePositions(after),
        refusal,
    };
}

function serializeMoney(money) {
    return { amount: money.amount, currency: money.currency };
}

function serializePositions(positions) {
    return positions.map((position) => ({
        accountId: position.accountId,
        instrumentId: position.instrumentId,
        quantity: position.quantity,
        costBasis: serializeMoney(position.costBasis),
        realizedGain: serializeMoney(position.realizedGain),
        dividendIncome: serializeMoney(position.dividendIncome),
        interestIncome: serializeMoney(position.interestIncome),
        fees: serializeMoney(position.fees),
        taxes: serializeMoney(position.taxes),
        ...(position.marketValue === undefined ? {} : { marketValue: serializeMoney(position.marketValue) }),
        ...(position.unrealizedGain === undefined
            ? {}
            : { unrealizedGain: serializeMoney(position.unrealizedGain) }),
        openLotCount: position.openLotCount,
        valuationSourceType: position.valuationSourceType,
        valuationSource: position.valuationSource,
        unappliedCorporateActions: position.unappliedCorporateActions,
        possibleDividendDoubleCounts: position.possibleDividendDoubleCounts,
    }));
}

// ------------------------------------------------- import sessions (Mission 9, sequence 2)
//
// Restart-safe ledger import sessions: preview creates and persists a
// session (full preview, per-source-row states, mapping errors) in the
// workspace payload; commit/resume run the domain partial-commit and
// resume primitives against the stored preview and append the outcome
// report to investmentLedgerImportOutcomes in the same atomic save.
// The session survives browser restart because it lives in SQLite (and
// in JSON backups), not in the page. Re-uploading the identical file
// binds by content checksum; a changed file is refused explicitly.

const IMPORT_SESSION_CREATE_KEYS = ['sessionId', 'sourceName', 'format', 'content', 'mapping', 'recordedAt'];
const IMPORT_SESSION_COMMIT_KEYS = ['committedBy', 'allowSuspectedDuplicates', 'reviewedBy', 'approvedRowIndexes'];
const IMPORT_SESSION_RESUME_KEYS = [...IMPORT_SESSION_COMMIT_KEYS, 'content', 'format', 'mapping', 'recordedAt'];

function importSessionSummary(session) {
    return {
        sessionId: session.sessionId,
        format: session.format,
        sourceName: session.sourceName,
        status: session.status,
        createdAt: session.createdAt,
        updatedAt: session.updatedAt,
        sourceRowCount: session.sourceRowCount,
        sessionChecksum: session.sessionChecksum,
        counts: session.counts,
        outcomeReportCount: session.outcomeReports.length,
        resumable: session.counts.remainingEligibleCount > 0,
    };
}

function readImportSessions(models, payload) {
    const sessions = payload.investmentLedgerImportSessions ?? [];
    models.validateInvestmentLedgerImportSessionCollection(sessions);
    return sessions;
}

function findImportSession(models, payload, sessionId) {
    const session = readImportSessions(models, payload).find((entry) => entry.sessionId === sessionId);
    if (!session) {
        throw new LedgerNotFoundError(`Ledger import session "${sessionId}" does not exist.`);
    }
    return session;
}

function payloadLedger(models, payload) {
    return new models.InvestmentLedger(
        payload.investmentTransactions.map((record) => payloadTransactionToInput(models, record)),
    );
}

const LEDGER_IMPORT_MAX_FILE_BYTES = 10 * 1024 * 1024;

/**
 * Decode a statement workbook uploaded as canonical base64 (the JSON
 * transport for binary .xlsx content). Canonicality is proven by a
 * decode/re-encode round-trip, mirroring serve.mjs: Buffer's decoder
 * is lenient, so whitespace, a URL-safe alphabet, wrong padding or
 * non-zero trailing bits all fail closed. The encoded-length cap
 * runs before decoding, so the allocation is bounded by the same
 * 10 MiB file limit every other import format has.
 */
function decodeSpreadsheetWorkbook(content) {
    if (content.length % 4 !== 0
        || content.length > Math.ceil(LEDGER_IMPORT_MAX_FILE_BYTES * 4 / 3)) {
        throw new RangeError(
            'Spreadsheet (.xlsx) import content must be canonical base64 of a workbook '
            + 'no larger than 10 MiB. Nothing was imported.',
        );
    }
    const bytes = Buffer.from(content, 'base64');
    if (bytes.byteLength === 0 || bytes.byteLength > LEDGER_IMPORT_MAX_FILE_BYTES
        || bytes.toString('base64') !== content) {
        throw new RangeError(
            'Spreadsheet (.xlsx) import content is empty, oversized, or not canonical '
            + 'base64. Nothing was imported.',
        );
    }
    return bytes;
}

function previewImportContent(models, payload, body) {
    const sourceName = requireNonEmptyString(body.sourceName, 'Ledger import session sourceName');
    if (typeof body.content !== 'string' || body.content.length === 0) {
        throw new RangeError(
            body.format === 'statement-xlsx'
                ? 'Spreadsheet (.xlsx) import session content must be the non-empty '
                    + 'base64-encoded workbook.'
                : 'Ledger import session content must be the non-empty file text.',
        );
    }
    const existingLedger = payloadLedger(models, payload);
    const parsedAt = new Date();
    if (body.format === 'json' || body.format === 'csv') {
        if (body.mapping !== undefined) {
            throw new RangeError(
                'Ledger import session mapping applies only to statement-csv and '
                + 'statement-xlsx imports.',
            );
        }
        return {
            preview: models.previewInvestmentLedgerImport(body.content, body.format, {
                sourceName,
                parsedAt,
                existingLedger,
            }),
            mappingErrors: [],
            sourceRowCount: undefined,
        };
    }
    if (body.format === 'statement-csv' || body.format === 'statement-xlsx') {
        if (!body.mapping || typeof body.mapping !== 'object' || Array.isArray(body.mapping)) {
            throw new RangeError(
                'Statement import session requires a field mapping (select the import '
                + 'template used for this file).',
            );
        }
        const recordedAt = body.recordedAt === undefined ? parsedAt : new Date(body.recordedAt);
        if (!Number.isFinite(recordedAt.getTime())) {
            throw new RangeError('Statement import session recordedAt must be a valid timestamp.');
        }
        // The workbook path is the models SheetJS reader: first sheet,
        // header in row 1, Excel date cells as their calendar date,
        // then the identical mapping/preview/duplicate gate a
        // statement CSV takes. Malformed or oversized workbooks are
        // refused by that reader before any row is previewed.
        const result = body.format === 'statement-xlsx'
            ? models.previewSpreadsheetStatementImport(
                decodeSpreadsheetWorkbook(body.content),
                body.mapping,
                { sourceName, parsedAt, recordedAt, existingLedger },
            )
            : models.previewStatementImport(body.content, body.mapping, {
                sourceName,
                parsedAt,
                recordedAt,
                existingLedger,
            });
        return {
            preview: result.preview,
            mappingErrors: result.mappingErrors,
            sourceRowCount: result.sourceRowCount,
        };
    }
    throw new RangeError(
        'Ledger import session format must be json, csv, statement-csv or statement-xlsx.',
    );
}

/** Preview a file and persist the import session. Nothing is committed. */
export async function createImportSession(database, body, expectedUpdatedAt) {
    rejectUnknownKeys(body, IMPORT_SESSION_CREATE_KEYS, 'Ledger import session');
    const models = await loadModels();
    const { payload } = readSnapshot(database);
    const sessions = readImportSessions(models, payload);
    const sessionId = requireNonEmptyString(body.sessionId, 'Ledger import session sessionId');
    if (sessions.some((session) => session.sessionId === sessionId)) {
        throw new RangeError(`Ledger import session "${sessionId}" already exists.`);
    }
    const { preview, mappingErrors, sourceRowCount } = previewImportContent(models, payload, body);
    const session = models.createInvestmentLedgerImportSession(preview, {
        sessionId,
        format: body.format,
        createdAt: new Date(),
        mappingErrors,
        ...(sourceRowCount === undefined ? {} : { sourceRowCount }),
    });
    const saved = saveLedgerCollections(
        database,
        { ...payload, investmentLedgerImportSessions: [...sessions, session] },
        expectedUpdatedAt,
    );
    return { session, summary: importSessionSummary(session), updatedAt: saved.updatedAt };
}

/** List import session summaries plus the snapshot version. */
export async function listImportSessions(database) {
    const models = await loadModels();
    const { payload, updatedAt } = readSnapshot(database);
    return {
        sessions: readImportSessions(models, payload).map(importSessionSummary),
        updatedAt,
    };
}

/** Read one full import session (rows, stored preview, outcome refs). */
export async function getImportSession(database, sessionId) {
    const models = await loadModels();
    const { payload, updatedAt } = readSnapshot(database);
    const session = findImportSession(models, payload, sessionId);
    return { session, summary: importSessionSummary(session), updatedAt };
}

export class LedgerIntegrityError extends Error {
    constructor(message) {
        super(message);
        this.name = 'LedgerIntegrityError';
        this.statusCode = 409;
    }
}

/**
 * Outcome-report bodies for one import session (gap wave T): the
 * session stores only {sessionChecksum, committedAt} references; the
 * bodies live in investmentLedgerImportOutcomes. Each referenced body
 * is re-validated (row counts, checksum) and must exist exactly once —
 * a missing or duplicated body is an integrity failure, never a
 * silently shortened list. Auth is the caller's operator-token gate,
 * identical to every other /api/v1/ledger route.
 */
export async function getImportSessionOutcomeReports(database, sessionId, committedAt = null) {
    const models = await loadModels();
    const { payload, updatedAt } = readSnapshot(database);
    const session = findImportSession(models, payload, sessionId);
    const validated = validatedLedgerCollections(payload);
    const bodies = validated.investmentLedgerImportOutcomes;
    const reports = [];
    for (const ref of session.outcomeReports) {
        const matches = bodies.filter((body) =>
            body.sessionChecksum === ref.sessionChecksum && body.committedAt === ref.committedAt);
        if (matches.length !== 1) {
            throw new LedgerIntegrityError(
                `Import session "${sessionId}" references an outcome report committed at ${ref.committedAt} `
                + `but ${matches.length} matching report bodies are stored; refusing to serve a partial or ambiguous outcome history.`);
        }
        reports.push(matches[0]);
    }
    if (committedAt !== null) {
        const report = reports.find((body) => body.committedAt === committedAt);
        if (!report) {
            throw new LedgerNotFoundError(
                `Ledger import session "${sessionId}" has no outcome report committed at ${committedAt}.`);
        }
        return { sessionId, report, updatedAt };
    }
    return { sessionId, reports, updatedAt };
}

async function commitImportSessionInternal(database, sessionId, options, expectedUpdatedAt, reupload) {
    const models = await loadModels();
    const { payload } = readSnapshot(database);
    const sessions = readImportSessions(models, payload);
    const session = findImportSession(models, payload, sessionId);
    const preview = models.investmentLedgerImportSessionPreview(session);
    if (reupload !== undefined) {
        // Explicit re-upload recovery: the file must bind to the
        // session by content checksum, or the resume is refused and
        // the operator starts a new session. The stored preview stays
        // the commit authority either way.
        const { preview: reuploaded } = previewImportContent(models, payload, {
            sourceName: session.sourceName,
            format: reupload.format ?? session.format,
            content: reupload.content,
            mapping: reupload.mapping,
            recordedAt: reupload.recordedAt,
        });
        models.bindReuploadedPreviewToImportSession(session, reuploaded);
    }

    // Approval selection is expressed in source-row indexes; translate
    // to preview indexes. Rows referencing accounts/instruments that
    // are not in the workspace are excluded from the approved set with
    // an explicit reason instead of being silently accepted — create
    // the account/instrument, then resume to commit them.
    const accountIds = new Set(payload.investmentAccounts.map((account) => account.id));
    const instrumentIds = new Set(payload.investmentInstruments.map((instrument) => instrument.id));
    const candidateByPreviewIndex = new Map();
    {
        let candidatePosition = 0;
        const errorIndexes = new Set(preview.errors.map((error) => error.index));
        for (let previewIndex = 0; previewIndex < preview.candidateCount; previewIndex += 1) {
            if (errorIndexes.has(previewIndex)) continue;
            candidateByPreviewIndex.set(previewIndex, preview.candidates[candidatePosition]);
            candidatePosition += 1;
        }
    }
    const unknownReferenceByPreviewIndex = new Map();
    for (const [previewIndex, candidate] of candidateByPreviewIndex) {
        if (!candidateReferencesKnown(candidate, accountIds, instrumentIds)) {
            unknownReferenceByPreviewIndex.set(
                previewIndex,
                `Row references account "${candidate.accountId}", instrument "${candidate.instrumentId}" or destination account "${candidate.destinationAccountId ?? ''}" that is not in the workspace ledger; create it, then resume this session to commit the row.`,
            );
        }
    }
    let approvedPreviewIndexes;
    if (options.approvedRowIndexes !== undefined) {
        if (!Array.isArray(options.approvedRowIndexes)) {
            throw new RangeError('Ledger import session approvedRowIndexes must be an array of source row indexes.');
        }
        const requested = new Set(options.approvedRowIndexes);
        approvedPreviewIndexes = session.rows
            .filter((row) => row.previewIndex !== undefined && requested.has(row.index))
            .map((row) => row.previewIndex);
        if (approvedPreviewIndexes.length !== requested.size) {
            throw new RangeError(
                'Ledger import session approvedRowIndexes must name source rows of this session.',
            );
        }
    } else {
        approvedPreviewIndexes = session.rows
            .filter((row) => row.previewIndex !== undefined)
            .map((row) => row.previewIndex);
    }
    approvedPreviewIndexes = approvedPreviewIndexes.filter(
        (previewIndex) => !unknownReferenceByPreviewIndex.has(previewIndex),
    );

    const ledger = payloadLedger(models, payload);
    const importedAt = new Date();
    const importOptions = {
        sourceName: session.sourceName,
        importedAt,
        approvedRowIndexes: approvedPreviewIndexes,
        provenance: { source: 'import-session', sourceId: sessionId },
        ...(options.allowSuspectedDuplicates === true
            ? {
                  allowSuspectedDuplicates: true,
                  reviewedBy: requireNonEmptyString(
                      options.reviewedBy,
                      'Ledger import session reviewedBy',
                  ),
              }
            : {}),
    };
    let result;
    if (session.outcomeReports.length === 0) {
        result = models.commitInvestmentLedgerImportPartial(ledger, preview, importOptions);
    } else {
        const latestRef = session.outcomeReports[session.outcomeReports.length - 1];
        const priorReport = (payload.investmentLedgerImportOutcomes ?? []).find(
            (report) =>
                report.sessionChecksum === latestRef.sessionChecksum
                && report.committedAt === latestRef.committedAt,
        );
        if (!priorReport) {
            throw new RangeError(
                `Ledger import session "${sessionId}" cannot resume: its latest outcome report (${latestRef.committedAt}) is missing from the workspace. Restore a backup containing it, or start a new import session.`,
            );
        }
        result = models.resumeInvestmentLedgerImport(ledger, preview, priorReport, importOptions);
    }

    // Outcome reasons are numbered by preview position; re-base them
    // on source rows (statement mapping-error rows shift preview
    // position away from the file) so the stored report, the session
    // rows and the dashboard all name the same file row.
    const sourceIndexByPreviewIndex = new Map(
        session.rows
            .filter((row) => row.previewIndex !== undefined)
            .map((row) => [row.previewIndex, row.index]),
    );
    const report = {
        ...result.report,
        rows: result.report.rows.map((row) => ({
            ...row,
            reason: models.investmentLedgerImportSourceRowReason(
                row.reason,
                session.format,
                sourceIndexByPreviewIndex.get(row.index) ?? row.index,
            ),
        })),
    };
    models.validateInvestmentLedgerImportOutcomeReport(report);
    result = { ...result, report };
    let nextSession = models.applyImportOutcomeReportToSession(session, result.report, importedAt);
    if (unknownReferenceByPreviewIndex.size > 0) {
        nextSession = {
            ...nextSession,
            rows: nextSession.rows.map((row) =>
                row.previewIndex !== undefined
                && row.state === 'skipped-not-approved'
                && unknownReferenceByPreviewIndex.has(row.previewIndex)
                    ? { ...row, reason: unknownReferenceByPreviewIndex.get(row.previewIndex) }
                    : row,
            ),
        };
        models.validateInvestmentLedgerImportSession(nextSession);
    }
    const outcomes = payload.investmentLedgerImportOutcomes ?? [];
    const nextOutcomes = outcomes.some(
        (report) =>
            report.sessionChecksum === result.report.sessionChecksum
            && report.committedAt === result.report.committedAt,
    )
        ? outcomes
        : [...outcomes, result.report];
    const exported = models.exportInvestmentLedgerToJson(result.ledger, {
        sourceName: WORKSPACE_SOURCE_NAME,
        exportedAt: importedAt,
    });
    const saved = saveLedgerCollections(
        database,
        {
            ...payload,
            investmentTransactions: exported.transactions.map(paiseRecordToPayloadRecord),
            investmentLedgerImportOutcomes: nextOutcomes,
            investmentLedgerImportSessions: sessions.map((entry) =>
                entry.sessionId === sessionId ? nextSession : entry,
            ),
        },
        expectedUpdatedAt,
    );
    return {
        session: nextSession,
        summary: importSessionSummary(nextSession),
        report: result.report,
        updatedAt: saved.updatedAt,
    };
}

/**
 * Partial-commit a session's approved valid rows. Invalid rows never
 * commit, duplicates are never silently accepted, and the outcome
 * report covers every preview row. Repeating the commit is a resume:
 * already-committed rows are reported, never duplicated.
 */
export async function commitImportSession(database, sessionId, options, expectedUpdatedAt) {
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
        throw new RangeError('Ledger import session commit options are required.');
    }
    rejectUnknownKeys(options, IMPORT_SESSION_COMMIT_KEYS, 'Ledger import session commit');
    return commitImportSessionInternal(database, sessionId, options, expectedUpdatedAt, undefined);
}

/**
 * Resume a session's remaining eligible rows, optionally rebinding a
 * re-uploaded file by content checksum first. A changed file fails
 * closed with an explicit new-session instruction.
 */
export async function resumeImportSession(database, sessionId, options, expectedUpdatedAt) {
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
        throw new RangeError('Ledger import session resume options are required.');
    }
    rejectUnknownKeys(options, IMPORT_SESSION_RESUME_KEYS, 'Ledger import session resume');
    const reupload = options.content === undefined
        ? undefined
        : {
              content: options.content,
              format: options.format,
              mapping: options.mapping,
              recordedAt: options.recordedAt,
          };
    return commitImportSessionInternal(database, sessionId, options, expectedUpdatedAt, reupload);
}

// ------------------------------------------- reconciliation loop (Mission 9, sequence 3)
//
// Persisted statement-reconciliation runs and the correction-proposal
// lifecycle, closing the loop in-product: run -> inspectable finding
// rows -> generated proposal -> review -> apply through the import
// gate -> re-run. The server is the authority; the dashboard renders
// what these functions return and never re-derives a financial rule.
//
// Identity/idempotency: a run is identified by the statement plus the
// SHA-256 digest of its canonical result, so re-running identical
// evidence against an unchanged ledger returns the existing run
// instead of duplicating it (and its history entry). A changed
// result is a new run. A proposal is identified by its source
// reference (run + row); regenerating for the same finding returns
// the existing non-terminal proposal. Applying is terminal, so a
// repeated apply cannot duplicate the transaction.
//
// Stale guard: a proposal generated against a ledger transaction
// binds to that transaction's id and business fingerprint; apply
// refuses if the basis transaction is missing or changed. An
// add-transaction proposal additionally refuses if its candidate id,
// account-scoped external reference, or exact business fingerprint
// already exists in the ledger (the statement row was satisfied by
// another path). Refusals leave the proposal approved and the ledger
// untouched; nothing is ever auto-altered or deleted.

const RECONCILIATION_RUN_BODY_KEYS = ['statementId', 'checkedBy', 'recordedAtCutoff'];
const PROPOSAL_GENERATE_KEYS = ['createdBy', 'sourceRowId', 'transactionId', 'instrumentId', 'note'];
const PROPOSAL_TRANSITION_KEYS = ['by', 'note'];
const PROPOSAL_APPLY_KEYS = ['appliedBy', 'note', 'allowSuspectedDuplicates', 'reviewedBy'];
const PROPOSAL_IMPORT_KEYS = ['log'];
const RUN_ROW_KEYS = [
    'sourceRowId', 'transactionId', 'instrumentId', 'status', 'reason',
    'differences', 'candidateTransactionIds', 'correctionTransactionIds', 'expectedPaise', 'actualPaise',
    'expectedQuantity', 'actualQuantity', 'expectedUnitPricePaise',
    'actualUnitPricePaise', 'statementQuantity', 'ledgerQuantity', 'difference',
];

function sha256Hex(text) {
    return createHash('sha256').update(text, 'utf8').digest('hex');
}

function validatedLedgerCollections(payload) {
    return validateLedgerWorkspaceCollections({
        ledgerCorrectionProposals: payload.ledgerCorrectionProposals ?? [],
        ledgerReconciliationFindings: payload.ledgerReconciliationFindings ?? [],
        investmentLedgerImportOutcomes: payload.investmentLedgerImportOutcomes ?? [],
        ...(payload.investmentLedgerImportSessions === undefined
            ? {}
            : { investmentLedgerImportSessions: payload.investmentLedgerImportSessions }),
        ...(payload.ledgerReconciliationRuns === undefined
            ? {}
            : { ledgerReconciliationRuns: payload.ledgerReconciliationRuns }),
        ...(payload.ledgerFindingEvidence === undefined
            ? {}
            : { ledgerFindingEvidence: payload.ledgerFindingEvidence }),
    });
}

function readReconciliationRuns(payload) {
    return validatedLedgerCollections(payload).ledgerReconciliationRuns ?? [];
}

function readStoredProposalLog(payload) {
    const collection = validatedLedgerCollections(payload).ledgerCorrectionProposals;
    return collection.length === 0 ? null : collection[0];
}

function readProposalLog(models, payload) {
    const stored = readStoredProposalLog(payload);
    return stored === null ? null : models.parseLedgerCorrectionProposalLogData(stored);
}

function serializeProposalLog(models, log) {
    return JSON.parse(models.serializeLedgerCorrectionProposalLog(log));
}

function proposalLogWithProposals(models, baseLog, proposals) {
    const counts = { proposed: 0, approved: 0, applied: 0, rejected: 0, withdrawn: 0 };
    for (const proposal of proposals) counts[proposal.status] += 1;
    const log = {
        schemaVersion: 1,
        sourceName: baseLog?.sourceName ?? WORKSPACE_SOURCE_NAME,
        createdAt: baseLog?.createdAt ?? new Date().toISOString(),
        proposalCount: proposals.length,
        proposedCount: counts.proposed,
        approvedCount: counts.approved,
        appliedCount: counts.applied,
        rejectedCount: counts.rejected,
        withdrawnCount: counts.withdrawn,
        proposals,
    };
    // Round-trip through the canonical serializer so counts, candidate
    // records and lifecycle history are all re-validated before save.
    return models.parseLedgerCorrectionProposalLog(models.serializeLedgerCorrectionProposalLog(log));
}

function storedProposal(models, log, proposalId) {
    return serializeProposalLog(models, log).proposals.find(
        (proposal) => proposal.proposalId === proposalId,
    );
}

function findProposal(models, payload, proposalId) {
    const log = readProposalLog(models, payload);
    const proposal = log?.proposals.find((item) => item.proposalId === proposalId);
    if (!log || !proposal) {
        throw new LedgerNotFoundError(`Ledger correction proposal "${proposalId}" does not exist.`);
    }
    return { log, proposal };
}

/** Persisted reconciliation runs plus the correction-proposal log. */
export async function getReconciliationState(database) {
    const { payload, updatedAt } = readSnapshot(database);
    const storedLog = readStoredProposalLog(payload);
    return {
        runs: readReconciliationRuns(payload),
        proposalLog: storedLog,
        proposals: storedLog?.proposals ?? [],
        updatedAt,
    };
}

/** Correction proposals only (stored/paise form), for the review workspace. */
export async function listCorrectionProposals(database) {
    const { proposalLog, proposals, updatedAt } = await getReconciliationState(database);
    return { proposalLog, proposals, updatedAt };
}

function normalizeRunCounts(report) {
    return {
        matched: report.counts.matched ?? 0,
        unmatchedStatement: report.counts.unmatchedStatement ?? 0,
        unmatchedLedger: report.counts.unmatchedLedger ?? 0,
        mismatched: report.counts.mismatched ?? 0,
        ambiguous: report.counts.ambiguous ?? 0,
        duplicates: report.counts.duplicates ?? 0,
    };
}

function sanitizeRunRow(row) {
    const sanitized = {};
    for (const key of RUN_ROW_KEYS) {
        if (row[key] !== undefined) sanitized[key] = row[key];
    }
    return sanitized;
}

/**
 * Run one stored statement against the ledger and persist the result
 * (finding rows, counts, digest) plus its reconciliation-history
 * entry in one atomic save. Identical evidence + unchanged ledger
 * returns the existing run with `created: false` and writes nothing.
 */
export async function runStatementReconciliation(database, body, expectedUpdatedAt) {
    rejectUnknownKeys(body, RECONCILIATION_RUN_BODY_KEYS, 'Ledger reconciliation run');
    const models = await loadModels();
    const { payload, updatedAt } = readSnapshot(database);
    const statementId = requireNonEmptyString(body.statementId, 'Ledger reconciliation run statementId');
    const checkedBy = requireNonEmptyString(body.checkedBy, 'Ledger reconciliation run checkedBy');
    const statement = (payload.investmentStatementEvidence ?? []).find(
        (item) => item.id === statementId,
    );
    if (!statement) {
        throw new LedgerNotFoundError(`Statement evidence "${statementId}" does not exist.`);
    }
    let recordedAtCutoff;
    if (body.recordedAtCutoff === undefined) {
        recordedAtCutoff = new Date().toISOString();
    } else {
        const parsed = new Date(body.recordedAtCutoff);
        if (typeof body.recordedAtCutoff !== 'string' || !Number.isFinite(parsed.getTime())) {
            throw new RangeError('Ledger reconciliation run recordedAtCutoff must be a valid timestamp.');
        }
        recordedAtCutoff = parsed.toISOString();
    }
    let report;
    try {
        report = reconcileInvestmentStatement({
            statement,
            investmentAccounts: payload.investmentAccounts,
            investmentInstruments: payload.investmentInstruments,
            investmentTransactions: payload.investmentTransactions,
            investmentValuations: payload.investmentValuations,
            // Corporate actions only affect holdings projections, so
            // they are partitioned only for a holdings statement; a
            // transactions statement never consumes them. Partitioning
            // (Mission 9, sequence 4) returns unmodelled-but-valid
            // actions as explicitly unapplied instead of throwing
            // CORP-006, superseding the resolve-only path.
            ...(statement.kind === 'holdings'
                ? (() => {
                    const partitioned = partitionStoredCorporateActionsForPortfolio(
                        payload.investmentCorporateActions ?? [],
                        new Date(statement.statementAsOf),
                    );
                    return {
                        corporateActions: partitioned.actions,
                        unappliedCorporateActions: partitioned.unapplied,
                    };
                })()
                : { corporateActions: [], unappliedCorporateActions: [] }),
            recordedAtCutoff,
        });
    } catch (error) {
        throw new RangeError(
            error instanceof Error ? error.message : 'Statement reconciliation failed.',
            { cause: error },
        );
    }
    if (report.status === 'unavailable') {
        throw new RangeError(report.reason ?? 'Statement reconciliation is unavailable at the selected cutoff.');
    }
    const rows = report.rows.map(sanitizeRunRow);
    const counts = normalizeRunCounts(report);
    const canonicalResult = JSON.stringify({
        statementId: report.statementId,
        kind: report.kind,
        accountId: report.accountId,
        currency: report.currency,
        statementAsOf: report.statementAsOf,
        status: report.status,
        counts,
        rows,
    });
    const reportDigest = sha256Hex(canonicalResult);
    const runId = `recon-run-${sha256Hex(`${statementId}\n${reportDigest}`).slice(0, 24)}`;
    const runs = readReconciliationRuns(payload);
    const existing = runs.find((run) => run.runId === runId);
    if (existing) {
        return { run: existing, created: false, updatedAt };
    }
    const generatedAt = new Date();
    const run = {
        schemaVersion: 1,
        runId,
        statementId,
        kind: report.kind,
        accountId: report.accountId,
        currency: report.currency,
        sourceName: statement.sourceName,
        ...(statement.statementReference === undefined
            ? {}
            : { statementReference: statement.statementReference }),
        periodStart: statement.periodStart,
        periodEnd: statement.periodEnd,
        statementAsOf: report.statementAsOf,
        recordedAtCutoff,
        generatedAt: generatedAt.toISOString(),
        checkedBy,
        status: report.status,
        counts,
        rows,
        reportDigest,
    };
    const mismatchCount = counts.mismatched;
    const unmatchedCount = counts.unmatchedStatement + counts.unmatchedLedger;
    const ambiguousCount = counts.ambiguous + counts.duplicates;
    const entry = models.createLedgerReconciliationHistoryEntry({
        entryId: runId,
        reportKind: 'statement-comparison',
        asOf: new Date(report.statementAsOf),
        generatedAt,
        sourceName: statement.sourceName,
        status: report.status === 'reconciled' ? 'reconciled' : 'differences-found',
        transactionCount: rows.length,
        findingCount: mismatchCount + unmatchedCount + ambiguousCount,
        mismatchCount,
        unmatchedCount,
        ambiguousCount,
        reportText: canonicalResult,
    });
    const history = models.appendLedgerReconciliationHistoryEntry(
        reconciliationHistory(payload.ledgerReconciliationHistory),
        entry,
    );
    const saved = saveLedgerCollections(
        database,
        {
            ...payload,
            ledgerReconciliationRuns: [...runs, run],
            ledgerReconciliationHistory: [...history.entries],
        },
        expectedUpdatedAt,
    );
    return { run, created: true, updatedAt: saved.updatedAt };
}

function paiseText(value) {
    return value === undefined || value === null ? 'unavailable' : `${value} paise`;
}

function proposalReason(run, row) {
    const parts = [
        `Statement reconciliation run ${run.runId} (${run.sourceName}, statement ${run.statementId}) found ${row.status}`,
    ];
    if (row.sourceRowId) parts.push(`for statement row ${row.sourceRowId}`);
    if (row.transactionId) parts.push(`against ledger transaction ${row.transactionId}`);
    if (row.instrumentId) parts.push(`for instrument ${row.instrumentId}`);
    let reason = parts.join(' ') + '.';
    if (row.reason) reason += ` ${row.reason}`;
    if (row.differences?.length) reason += ` Differing fields: ${row.differences.join(', ')}.`;
    if (row.expectedPaise !== undefined || row.actualPaise !== undefined) {
        reason += ` Expected ${paiseText(row.expectedPaise)}, ledger ${paiseText(row.actualPaise)}.`;
    }
    if (row.candidateTransactionIds?.length) {
        reason += ` Candidate ledger transactions: ${row.candidateTransactionIds.join(', ')}.`;
    }
    return reason;
}

/**
 * Generate (or return the existing non-terminal) correction proposal
 * for one finding row of a persisted run. An unmatched statement
 * transaction row becomes an add-transaction proposal carrying
 * exactly the evidenced event in integer paise; every other finding
 * is flag-for-review. An amount mismatch becomes applyable only via
 * the owner-selected discrepancy path below (ruling 1C): the owner
 * chooses per case, there is no default, and no compensating amount
 * is invented beyond the evidenced statement-minus-ledger delta.
 */
export async function generateCorrectionProposal(database, runId, body, expectedUpdatedAt) {
    rejectUnknownKeys(body, PROPOSAL_GENERATE_KEYS, 'Ledger correction proposal generation');
    const models = await loadModels();
    const { payload, updatedAt } = readSnapshot(database);
    const createdBy = requireNonEmptyString(body.createdBy, 'Ledger correction proposal createdBy');
    const run = readReconciliationRuns(payload).find((item) => item.runId === runId);
    if (!run) {
        throw new LedgerNotFoundError(`Ledger reconciliation run "${runId}" does not exist.`);
    }
    const selectors = ['sourceRowId', 'transactionId', 'instrumentId'].filter(
        (key) => body[key] !== undefined,
    );
    if (selectors.length === 0) {
        throw new RangeError(
            'Ledger correction proposal generation requires sourceRowId, transactionId or instrumentId to identify the finding row.',
        );
    }
    for (const key of selectors) requireNonEmptyString(body[key], `Ledger correction proposal ${key}`);
    const matches = run.rows.filter((row) =>
        selectors.every((key) => row[key] === body[key]),
    );
    if (matches.length === 0) {
        throw new LedgerNotFoundError(
            `Ledger reconciliation run "${runId}" has no finding row matching the supplied identity.`,
        );
    }
    if (matches.length > 1) {
        throw new RangeError(
            `Ledger reconciliation run "${runId}" has ${matches.length} rows matching the supplied identity; identify the row more precisely.`,
        );
    }
    const row = matches[0];
    if (row.status === 'matched') {
        throw new RangeError('A matched reconciliation row needs no correction proposal.');
    }
    const rowIdentity = row.sourceRowId
        ? `row:${row.sourceRowId}`
        : row.transactionId
          ? `transaction:${row.transactionId}`
          : `instrument:${row.instrumentId}`;
    const sourceReference = `run:${run.runId}:${rowIdentity}`;
    const existingLog = readProposalLog(models, payload);
    const existing = existingLog?.proposals.find(
        (proposal) =>
            proposal.sourceReference === sourceReference
            && !['rejected', 'applied', 'withdrawn'].includes(proposal.status),
    );
    if (existing) {
        return {
            proposal: storedProposal(models, existingLog, existing.proposalId),
            created: false,
            updatedAt,
        };
    }
    const priorCount = (existingLog?.proposals ?? []).filter(
        (proposal) => proposal.sourceReference === sourceReference,
    ).length;
    const proposalId = `proposal-${sha256Hex(`${sourceReference}\n${priorCount}`).slice(0, 24)}`;
    const createdAt = new Date();
    let proposal;
    if (run.kind === 'transactions' && row.status === 'unmatched-statement' && row.sourceRowId) {
        const statement = (payload.investmentStatementEvidence ?? []).find(
            (item) => item.id === run.statementId,
        );
        const statementRow = statement?.rows.find((item) => item.sourceRowId === row.sourceRowId);
        if (!statement || !statementRow) {
            throw new RangeError(
                `Statement evidence for run "${run.runId}" no longer contains row "${row.sourceRowId}"; re-run reconciliation before generating a proposal.`,
            );
        }
        const candidateId = `recon-tx-${sha256Hex(`${run.statementId}\n${row.sourceRowId}`).slice(0, 24)}`;
        const record = {
            id: candidateId,
            accountId: run.accountId,
            instrumentId: statementRow.instrumentId,
            type: statementRow.type,
            date: statementRow.effectiveAt,
            recordedAt: createdAt.toISOString(),
            ...(statementRow.quantity === undefined ? {} : { quantity: statementRow.quantity }),
            ...(statementRow.unitPrice === undefined
                ? {}
                : { unitPricePaise: Math.round(statementRow.unitPrice.amount * 100) }),
            cashAmountPaise: Math.round(statementRow.cashAmount.amount * 100),
            currency: statementRow.cashAmount.currency,
            ...(statementRow.externalReference === undefined
                ? {}
                : { externalReference: statementRow.externalReference }),
            notes: `Created from statement reconciliation run ${run.runId}, statement ${run.statementId} (${run.sourceName}), source row ${row.sourceRowId}.`,
        };
        const candidate = models.investmentTransactionRecordToInput(record);
        assertCandidateReferences(payload, candidate);
        proposal = models.createLedgerCorrectionProposal({
            proposalId,
            createdAt,
            createdBy,
            sourceKind: 'reconciliation-finding',
            sourceReference,
            action: 'add-transaction',
            reason: proposalReason(run, row),
            candidate,
            ...(body.note === undefined ? {} : { note: body.note }),
        });
    } else {
        let basis = {};
        if (row.transactionId) {
            const basisRecord = payload.investmentTransactions.find(
                (item) => item.id === row.transactionId,
            );
            if (!basisRecord) {
                throw new RangeError(
                    `Ledger transaction "${row.transactionId}" from run "${run.runId}" no longer exists; re-run reconciliation before generating a proposal.`,
                );
            }
            basis = {
                basisTransactionId: row.transactionId,
                basisFingerprint: models.investmentTransactionFingerprint(
                    payloadTransactionToInput(models, basisRecord),
                ),
            };
        }
        proposal = models.createLedgerCorrectionProposal({
            proposalId,
            createdAt,
            createdBy,
            sourceKind: 'reconciliation-finding',
            sourceReference,
            action: 'flag-for-review',
            reason: proposalReason(run, row),
            ...basis,
            ...(body.note === undefined ? {} : { note: body.note }),
        });
    }
    const nextLog = proposalLogWithProposals(models, existingLog, [
        ...(existingLog?.proposals ?? []),
        proposal,
    ]);
    const saved = saveLedgerCollections(
        database,
        { ...payload, ledgerCorrectionProposals: [serializeProposalLog(models, nextLog)] },
        expectedUpdatedAt,
    );
    return {
        proposal: storedProposal(models, nextLog, proposal.proposalId),
        created: true,
        updatedAt: saved.updatedAt,
    };
}

const AMOUNT_DISCREPANCY_PROPOSAL_KEYS = ['createdBy', 'attachment', 'note'];

function paiseOfMoney(money, label) {
    const paise = Math.round(money.amount * 100);
    if (!Number.isFinite(money.amount) || Math.abs(money.amount * 100 - paise) > 1e-6) {
        throw new RangeError(`${label} must be exact to the paise; sub-paise amounts are refused.`);
    }
    return paise;
}


/**
 * Statement-evidence binding for an amount discrepancy (wave A2):
 * the expected amount must be evidenced, never operator-asserted.
 * Generation and apply both require the attachment to name the
 * reconciliation run, statement and source row, the run row to
 * still show the exact mismatch, and the stored statement-evidence
 * row to carry the exact expected paise in the discrepancy
 * currency. Anything missing or diverged fails closed.
 */
function assertDiscrepancyStatementEvidence(payload, attachment, transactionId) {
    const { findingRef, discrepancy } = attachment;
    if (findingRef.runId === undefined || findingRef.statementId === undefined
        || findingRef.sourceRowId === undefined) {
        throw new RangeError(
            'Amount discrepancy is not bound to statement evidence: it must reference the reconciliation run, statement and source row it came from (runId, statementId, sourceRowId); an operator-asserted expected amount cannot generate or apply a correction. Re-run reconciliation and record the discrepancy from the run finding.',
        );
    }
    const run = readReconciliationRuns(payload).find((item) => item.runId === findingRef.runId);
    if (!run) {
        throw new RangeError(
            `Reconciliation run "${findingRef.runId}" referenced by the amount discrepancy no longer exists; re-run reconciliation before generating a proposal.`,
        );
    }
    if (run.statementId !== findingRef.statementId) {
        throw new RangeError(
            'Amount discrepancy statement does not match its reconciliation run statement; re-run reconciliation and record a fresh discrepancy.',
        );
    }
    const row = run.rows.find(
        (item) => item.transactionId === transactionId
            && item.sourceRowId === findingRef.sourceRowId,
    );
    if (!row || row.status !== 'mismatch'
        || row.expectedPaise !== discrepancy.expectedPaise
        || row.actualPaise !== discrepancy.actualPaise) {
        throw new RangeError(
            'Reconciliation run row no longer evidences this amount discrepancy; re-run reconciliation and record a fresh discrepancy.',
        );
    }
    const statement = (payload.investmentStatementEvidence ?? []).find(
        (item) => item.id === findingRef.statementId,
    );
    const statementRow = statement?.rows.find(
        (item) => item.sourceRowId === findingRef.sourceRowId,
    );
    if (!statementRow || statementRow.cashAmount === undefined
        || statementRow.cashAmount.currency !== discrepancy.currency
        || paiseOfMoney(statementRow.cashAmount, 'Statement row cash amount')
            !== discrepancy.expectedPaise) {
        throw new RangeError(
            'Stored statement evidence row does not evidence the discrepancy expected amount; the expected amount is not operator-asserted. Re-run reconciliation and record a fresh discrepancy.',
        );
    }
    return statementRow;
}

/**
 * Ruling 1C (2026-12-19): generate the applyable correction proposal
 * for an amount discrepancy the owner explicitly selected to correct
 * to the statement. The selection is per case with no default: an
 * unselected discrepancy and the accept-ledger-with-explanation path
 * generate nothing. The candidate is an append-only event linked to
 * the basis transaction (`correctionOfTransactionId`) carrying the
 * exact signed paise delta in the basis type's classification (a
 * negative Dividend correction reduces dividend income, never a
 * generic deposit/withdrawal). Deposit/Withdrawal corrections are
 * cash-only like their basis (instrumentId ''), and the candidate
 * carries the basis cash-account link. Trade discrepancies are corrected
 * only when quantity alone differs at the same unit price; a
 * unit-price/cost-basis discrepancy fails closed rather than
 * inventing lot economics. An excess-purchase correction is allowed
 * even with earlier lots because trade corrections fold into the
 * basis lot rather than consuming earlier FIFO lots. The proposal still needs the ordinary
 * approve -> apply review gate; generating it changes no ledger
 * transaction. The evidence attachment (with the recorded selection)
 * is persisted atomically with the proposal, append-only: an
 * existing attachment may only be extended, never rewritten.
 */
export async function generateAmountDiscrepancyCorrectionProposal(
    database,
    attachmentId,
    body,
    expectedUpdatedAt,
) {
    rejectUnknownKeys(body, AMOUNT_DISCREPANCY_PROPOSAL_KEYS, 'Ledger amount discrepancy proposal generation');
    const models = await loadModels();
    const { payload, updatedAt } = readSnapshot(database);
    const createdBy = requireNonEmptyString(body.createdBy, 'Ledger amount discrepancy proposal createdBy');
    if (!body.attachment || typeof body.attachment !== 'object' || Array.isArray(body.attachment)) {
        throw new RangeError('Ledger amount discrepancy proposal generation requires the evidence attachment carrying the owner selection.');
    }
    const [attachment] = validateLedgerFindingEvidenceCollection([body.attachment]);
    if (attachment.attachmentId !== attachmentId) {
        throw new RangeError('Ledger amount discrepancy attachment id does not match the requested attachment.');
    }
    const plan = planLedgerAmountDiscrepancy(attachment);
    if (plan.status === 'owner-selection-required') {
        throw new RangeError(
            'Amount discrepancy has no owner selection: the owner must explicitly choose correct-ledger-to-statement or accept-ledger-with-explanation for this case; there is no default and no proposal was generated.',
        );
    }
    if (plan.ownerSelection === 'accept-ledger-with-explanation') {
        throw new RangeError(
            'Owner selected accept-ledger-with-explanation for this discrepancy; the ledger is accepted as recorded and no correction proposal is generated.',
        );
    }
    const discrepancy = attachment.discrepancy;
    if (createdBy !== discrepancy.selectedBy) {
        throw new RangeError(
            'Ledger amount discrepancy proposal createdBy must be the operator who recorded the owner selection.',
        );
    }
    const transactionId = attachment.findingRef.transactionId;
    if (!transactionId) {
        throw new RangeError(
            'Amount discrepancy has no basis ledger transaction; a correction candidate cannot be generated without one. Record the discrepancy against the ledger transaction it corrects.',
        );
    }
    const basisRecord = payload.investmentTransactions.find((item) => item.id === transactionId);
    if (!basisRecord) {
        throw new LedgerNotFoundError(
            `Basis ledger transaction "${transactionId}" for amount discrepancy "${attachmentId}" does not exist in the saved workspace; save the workspace and re-run reconciliation before generating a proposal.`,
        );
    }
    if (basisRecord.correctionOfTransactionId !== undefined) {
        throw new RangeError('Amount discrepancy basis is itself a correction transaction; correct the original basis transaction instead.');
    }
    const basisPaise = paiseOfMoney(basisRecord.cashAmount, 'Basis transaction cash amount');
    // A basis already corrected by applied corrections nets to the
    // corrected amount; a further discrepancy is measured against
    // that net, and the new candidate still links to the original.
    const appliedCorrections = payload.investmentTransactions.filter(
        (item) => item.correctionOfTransactionId === transactionId,
    );
    const netPaise = basisPaise + appliedCorrections.reduce(
        (sum, item) => sum + paiseOfMoney(item.cashAmount, 'Correction transaction cash amount'),
        0,
    );
    if (basisRecord.cashAmount.currency !== discrepancy.currency) {
        throw new RangeError('Amount discrepancy currency does not match the basis transaction currency.');
    }
    if (discrepancy.actualPaise !== netPaise) {
        throw new RangeError(
            `Amount discrepancy actualPaise ${discrepancy.actualPaise} does not match the current ledger amount ${netPaise} paise for basis transaction "${transactionId}"; re-run reconciliation and record a fresh discrepancy.`,
        );
    }
    // The expected amount must be bound to stored statement
    // evidence through its reconciliation run; never operator-asserted.
    const statementRow = assertDiscrepancyStatementEvidence(payload, attachment, transactionId);
    // Append-only evidence merge: extend, never rewrite.
    const storedEvidence = validatedLedgerCollections(payload).ledgerFindingEvidence ?? [];
    const storedAttachment = storedEvidence.find((item) => item.attachmentId === attachmentId);
    if (storedAttachment !== undefined) {
        const immutable = (item) => JSON.stringify({
            findingRef: item.findingRef,
            evidence: item.evidence,
            createdAt: item.createdAt,
            expectedPaise: item.discrepancy?.expectedPaise,
            actualPaise: item.discrepancy?.actualPaise,
            currency: item.discrepancy?.currency,
        });
        const historyExtends = attachment.history.length >= storedAttachment.history.length
            && storedAttachment.history.every(
                (entry, index) => JSON.stringify(entry) === JSON.stringify(attachment.history[index]),
            );
        if (immutable(storedAttachment) !== immutable(attachment) || !historyExtends) {
            throw new RangeError(
                'Stored finding evidence attachment cannot be rewritten; evidence and selection history are append-only.',
            );
        }
    }
    const nextEvidence = storedAttachment === undefined
        ? [...storedEvidence, attachment]
        : storedEvidence.map((item) => (item.attachmentId === attachmentId ? attachment : item));

    const sourceReference = `finding-evidence:${attachmentId}`;
    const existingLog = readProposalLog(models, payload);
    const existing = existingLog?.proposals.find(
        (proposal) => proposal.sourceReference === sourceReference
            && !['rejected', 'applied', 'withdrawn'].includes(proposal.status),
    );
    if (existing) {
        if (storedAttachment !== undefined
            && JSON.stringify(storedAttachment) === JSON.stringify(attachment)) {
            return {
                proposal: storedProposal(models, existingLog, existing.proposalId),
                created: false,
                updatedAt,
            };
        }
        // Persist the (possibly newly selected) attachment even when
        // the proposal already exists, so the selection is durable.
        const saved = saveLedgerCollections(
            database,
            { ...payload, ledgerFindingEvidence: nextEvidence },
            expectedUpdatedAt,
        );
        return {
            proposal: storedProposal(models, existingLog, existing.proposalId),
            created: false,
            updatedAt: saved.updatedAt,
        };
    }
    const priorCount = (existingLog?.proposals ?? []).filter(
        (proposal) => proposal.sourceReference === sourceReference,
    ).length;
    const proposalId = `proposal-${sha256Hex(`${sourceReference}\n${priorCount}`).slice(0, 24)}`;
    const createdAt = new Date();
    const deltaPaise = plan.plan.deltaPaise;
    const isTrade = basisRecord.type === 'Purchase' || basisRecord.type === 'Sale';
    let candidateFields;
    if (!isTrade) {
        if (basisRecord.type === 'Transfer') {
            throw new RangeError('Transfer amount discrepancies cannot be corrected by an amount candidate; transfers move holdings with zero cash.');
        }
        candidateFields = { type: basisRecord.type, cashAmountPaise: deltaPaise };
    } else {
        if (!statementRow || statementRow.quantity === undefined || statementRow.unitPrice === undefined) {
            throw new RangeError(
                'Trade amount discrepancy correction requires the statement row quantity and unit price from its reconciliation run; record the discrepancy from a reconciliation run finding.',
            );
        }
        const basisUnitPricePaise = paiseOfMoney(basisRecord.unitPrice, 'Basis transaction unit price');
        const statementUnitPricePaise = paiseOfMoney(statementRow.unitPrice, 'Statement row unit price');
        if (statementUnitPricePaise !== basisUnitPricePaise) {
            throw new RangeError(
                'Trade unit-price discrepancy cannot be corrected by an append-only quantity candidate without inventing cost-basis allocation; it remains flag-for-review until a cost-basis correction model is approved.',
            );
        }
        const netQuantity = Math.abs(
            (basisRecord.type === 'Purchase' ? basisRecord.quantity : -basisRecord.quantity)
            + appliedCorrections.reduce(
                (sum, item) => sum + (item.type === 'Purchase' ? item.quantity : -item.quantity),
                0,
            ),
        );
        const quantityDelta = statementRow.quantity - netQuantity;
        if (Math.abs(quantityDelta) <= 1e-8) {
            throw new RangeError('Trade quantity already matches the statement; no quantity correction candidate is needed.');
        }
        // More holdings than recorded: buy the shortfall / sell the
        // additional sale quantity. Fewer: reverse the excess with
        // the opposite trade at the same evidenced unit price.
        const increaseHoldings = (basisRecord.type === 'Purchase') === (quantityDelta > 0);
        const candidateType = increaseHoldings ? 'Purchase' : 'Sale';
        const candidateQuantity = Math.abs(quantityDelta);
        const candidateCashPaise = Math.round(candidateQuantity * basisUnitPricePaise)
            * (candidateType === 'Purchase' ? -1 : 1);
        if (candidateCashPaise !== deltaPaise) {
            throw new RangeError(
                'Trade quantity correction cash does not reconcile to the evidenced amount delta; re-run reconciliation and record a fresh discrepancy.',
            );
        }
        // An excess-purchase correction (a Sale quantity delta) is
        // allowed even when earlier lots exist: the analytics
        // engines fold trade corrections into their basis trade
        // (resolveTradeCorrections), shrinking the basis lot to the
        // corrected quantity instead of booking a disposal that
        // would consume earlier FIFO lots. The correction event is
        // skipped as a lot event; only its cash movement is real.
        candidateFields = {
            type: candidateType,
            quantity: candidateQuantity,
            unitPricePaise: basisUnitPricePaise,
            cashAmountPaise: candidateCashPaise,
        };
    }
    const record = {
        id: `correction-tx-${sha256Hex(`${sourceReference}\n${priorCount}`).slice(0, 24)}`,
        accountId: basisRecord.accountId,
        instrumentId: basisRecord.instrumentId,
        date: basisRecord.date,
        recordedAt: createdAt.toISOString(),
        // The correction settles through the same cash account as
        // its basis, so it carries the basis cash-account link.
        // The link timestamp is the correction's own recordedAt:
        // a link cannot predate the record that carries it, so the
        // basis linkedAt cannot be copied verbatim onto a
        // correction recorded later.
        ...(basisRecord.cashAccountId === undefined
            ? {}
            : {
                  cashAccountId: basisRecord.cashAccountId,
                  cashAccountLinkedAt: createdAt.toISOString(),
              }),
        ...candidateFields,
        currency: discrepancy.currency,
        externalReference: `correction:${proposalId}`,
        notes: `Amount correction for basis transaction ${transactionId} from owner-selected discrepancy ${attachmentId} (ruling 1C): statement ${discrepancy.expectedPaise} paise, ledger ${discrepancy.actualPaise} paise, delta ${deltaPaise} paise. Original transaction preserved.`,
        provenanceSource: 'reconciliation-proposal',
        provenanceSourceId: proposalId,
        correctionOfTransactionId: transactionId,
    };
    const candidate = models.investmentTransactionRecordToInput(record);
    assertCandidateReferences(payload, candidate);
    const proposal = models.createLedgerCorrectionProposal({
        proposalId,
        createdAt,
        createdBy,
        sourceKind: 'reconciliation-finding',
        sourceReference,
        action: 'add-transaction',
        reason: `Owner selected correct-ledger-to-statement for amount discrepancy ${attachmentId}: statement ${discrepancy.expectedPaise} paise vs ledger ${discrepancy.actualPaise} paise on transaction ${transactionId}; append-only delta ${deltaPaise} paise, original preserved.`,
        candidate,
        basisTransactionId: transactionId,
        basisFingerprint: models.investmentTransactionFingerprint(
            payloadTransactionToInput(models, basisRecord),
        ),
        ...(body.note === undefined ? {} : { note: body.note }),
    });
    const nextLog = proposalLogWithProposals(models, existingLog, [
        ...(existingLog?.proposals ?? []),
        proposal,
    ]);
    const saved = saveLedgerCollections(
        database,
        {
            ...payload,
            ledgerFindingEvidence: nextEvidence,
            ledgerCorrectionProposals: [serializeProposalLog(models, nextLog)],
        },
        expectedUpdatedAt,
    );
    return {
        proposal: storedProposal(models, nextLog, proposal.proposalId),
        created: true,
        updatedAt: saved.updatedAt,
    };
}

const ACKNOWLEDGED_RECONCILIATION_KEYS = ['acknowledgedBy', 'attachment'];

/**
 * Keep-ledger counterpart of generateAmountDiscrepancyCorrectionProposal:
 * persist the acknowledged reconciliation record for an amount
 * discrepancy the owner explicitly selected to accept as recorded.
 * A bare accept-ledger selection is not an acknowledged state; this
 * endpoint is what makes it one, durably, in the workspace payload
 * (and therefore in backup/restore through the finding-evidence
 * collection). Fail-closed binding mirrors the correction path: the
 * record must be present and evidence-bound on the attachment, the
 * actor must be the operator who recorded the selection, the basis
 * ledger transaction must still net to the acknowledged actualPaise
 * in the same currency, and the expected amount must be evidenced
 * by the stored reconciliation run and statement row, never
 * operator-asserted. No ledger transaction is created, changed or
 * deleted, and no correction proposal is generated. Re-recording
 * the identical record is idempotent; a different record for an
 * already acknowledged case is refused, never rewritten.
 */
export async function recordAcknowledgedKeepLedgerReconciliation(
    database,
    attachmentId,
    body,
    expectedUpdatedAt,
) {
    rejectUnknownKeys(body, ACKNOWLEDGED_RECONCILIATION_KEYS, 'Ledger acknowledged keep-ledger reconciliation');
    const { payload, updatedAt } = readSnapshot(database);
    const acknowledgedBy = requireNonEmptyString(
        body.acknowledgedBy,
        'Ledger acknowledged keep-ledger reconciliation acknowledgedBy',
    );
    if (!body.attachment || typeof body.attachment !== 'object' || Array.isArray(body.attachment)) {
        throw new RangeError('Ledger acknowledged keep-ledger reconciliation requires the evidence attachment carrying the acknowledged record.');
    }
    const [attachment] = validateLedgerFindingEvidenceCollection([body.attachment]);
    if (attachment.attachmentId !== attachmentId) {
        throw new RangeError('Ledger acknowledged keep-ledger reconciliation attachment id does not match the requested attachment.');
    }
    const plan = planLedgerAmountDiscrepancy(attachment);
    if (plan.status === 'owner-selection-required') {
        throw new RangeError(
            'Amount discrepancy has no owner selection: the owner must explicitly choose accept-ledger-with-explanation for this case before it can be acknowledged; there is no default and nothing was recorded.',
        );
    }
    if (plan.ownerSelection !== 'accept-ledger-with-explanation') {
        throw new RangeError(
            'Owner selected correct-ledger-to-statement for this discrepancy; it is resolved through a correction proposal, not an acknowledged keep-ledger reconciliation.',
        );
    }
    const record = attachment.acknowledgedReconciliation;
    if (record === undefined) {
        throw new RangeError(
            'Amount discrepancy carries an accept-ledger selection but no acknowledged reconciliation record; a selection alone is not an acknowledged state and nothing was recorded.',
        );
    }
    if (acknowledgedBy !== record.acknowledgedBy || acknowledgedBy !== attachment.discrepancy.selectedBy) {
        throw new RangeError(
            'Ledger acknowledged keep-ledger reconciliation acknowledgedBy must be the operator who recorded the owner selection.',
        );
    }
    const discrepancy = attachment.discrepancy;
    const transactionId = attachment.findingRef.transactionId;
    if (!transactionId) {
        throw new RangeError(
            'Amount discrepancy has no basis ledger transaction; an acknowledged keep-ledger reconciliation cannot be recorded without the ledger record it accepts. Record the discrepancy against the ledger transaction it accepts.',
        );
    }
    const basisRecord = payload.investmentTransactions.find((item) => item.id === transactionId);
    if (!basisRecord) {
        throw new LedgerNotFoundError(
            `Basis ledger transaction "${transactionId}" for amount discrepancy "${attachmentId}" does not exist in the saved workspace; save the workspace and re-run reconciliation before acknowledging.`,
        );
    }
    if (basisRecord.correctionOfTransactionId !== undefined) {
        throw new RangeError('Amount discrepancy basis is itself a correction transaction; acknowledge the original basis transaction instead.');
    }
    const basisPaise = paiseOfMoney(basisRecord.cashAmount, 'Basis transaction cash amount');
    const appliedCorrections = payload.investmentTransactions.filter(
        (item) => item.correctionOfTransactionId === transactionId,
    );
    const netPaise = basisPaise + appliedCorrections.reduce(
        (sum, item) => sum + paiseOfMoney(item.cashAmount, 'Correction transaction cash amount'),
        0,
    );
    if (basisRecord.cashAmount.currency !== discrepancy.currency) {
        throw new RangeError('Amount discrepancy currency does not match the basis transaction currency.');
    }
    if (discrepancy.actualPaise !== netPaise) {
        throw new RangeError(
            `Amount discrepancy actualPaise ${discrepancy.actualPaise} does not match the current ledger amount ${netPaise} paise for basis transaction "${transactionId}"; the ledger has moved since the discrepancy was recorded, so it cannot be acknowledged as-is. Re-run reconciliation and record a fresh discrepancy.`,
        );
    }
    // The expected amount must be bound to stored statement
    // evidence through its reconciliation run; never operator-asserted.
    assertDiscrepancyStatementEvidence(payload, attachment, transactionId);
    // Append-only evidence merge: extend, never rewrite.
    const storedEvidence = validatedLedgerCollections(payload).ledgerFindingEvidence ?? [];
    const storedAttachment = storedEvidence.find((item) => item.attachmentId === attachmentId);
    if (storedAttachment !== undefined) {
        if (storedAttachment.acknowledgedReconciliation !== undefined) {
            if (JSON.stringify(storedAttachment) === JSON.stringify(attachment)) {
                return {
                    acknowledgedReconciliation: storedAttachment.acknowledgedReconciliation,
                    attachment: storedAttachment,
                    created: false,
                    updatedAt,
                };
            }
            throw new RangeError(
                'Stored finding evidence attachment is already an acknowledged keep-ledger reconciliation ('
                + storedAttachment.acknowledgedReconciliation.recordId
                + '); acknowledgement is terminal for the case and cannot be rewritten.',
            );
        }
        const immutable = (item) => JSON.stringify({
            findingRef: item.findingRef,
            evidence: item.evidence,
            createdAt: item.createdAt,
            expectedPaise: item.discrepancy?.expectedPaise,
            actualPaise: item.discrepancy?.actualPaise,
            currency: item.discrepancy?.currency,
        });
        const historyExtends = attachment.history.length >= storedAttachment.history.length
            && storedAttachment.history.every(
                (entry, index) => JSON.stringify(entry) === JSON.stringify(attachment.history[index]),
            );
        if (immutable(storedAttachment) !== immutable(attachment) || !historyExtends) {
            throw new RangeError(
                'Stored finding evidence attachment cannot be rewritten; evidence and selection history are append-only.',
            );
        }
    }
    const nextEvidence = storedAttachment === undefined
        ? [...storedEvidence, attachment]
        : storedEvidence.map((item) => (item.attachmentId === attachmentId ? attachment : item));
    const saved = saveLedgerCollections(
        database,
        { ...payload, ledgerFindingEvidence: nextEvidence },
        expectedUpdatedAt,
    );
    return {
        acknowledgedReconciliation: record,
        attachment,
        created: true,
        updatedAt: saved.updatedAt,
    };
}

const PROPOSAL_TRANSITIONS = {
    approve: 'approveLedgerCorrectionProposal',
    reject: 'rejectLedgerCorrectionProposal',
    withdraw: 'withdrawLedgerCorrectionProposal',
};

/** Approve, reject or withdraw one proposal; reviewer identity is recorded in its history. */
export async function transitionCorrectionProposal(database, proposalId, action, options, expectedUpdatedAt) {
    if (!Object.hasOwn(PROPOSAL_TRANSITIONS, action)) {
        throw new RangeError(`Ledger correction proposal action "${action}" is not supported.`);
    }
    rejectUnknownKeys(options, PROPOSAL_TRANSITION_KEYS, 'Ledger correction proposal transition');
    const models = await loadModels();
    const { payload } = readSnapshot(database);
    const { log, proposal } = findProposal(models, payload, proposalId);
    const transitioned = models[PROPOSAL_TRANSITIONS[action]](proposal, {
        by: requireNonEmptyString(options.by, 'Ledger correction proposal transition by'),
        at: new Date(),
        ...(options.note === undefined ? {} : { note: options.note }),
    });
    const nextLog = proposalLogWithProposals(
        models,
        log,
        log.proposals.map((item) => (item.proposalId === proposalId ? transitioned : item)),
    );
    const saved = saveLedgerCollections(
        database,
        { ...payload, ledgerCorrectionProposals: [serializeProposalLog(models, nextLog)] },
        expectedUpdatedAt,
    );
    return {
        proposal: storedProposal(models, nextLog, proposalId),
        updatedAt: saved.updatedAt,
    };
}

function assertProposalNotStale(models, payload, proposal) {
    const ledgerTransactions = payload.investmentTransactions.map((record) =>
        payloadTransactionToInput(models, record),
    );
    if (proposal.basisTransactionId !== undefined) {
        const basis = ledgerTransactions.find(
            (item) => item.id.toString() === proposal.basisTransactionId,
        );
        if (!basis) {
            throw new RangeError(
                `Correction proposal "${proposal.proposalId}" is stale: basis transaction "${proposal.basisTransactionId}" no longer exists. The proposal remains approved and the ledger was not changed; re-run reconciliation and generate a fresh proposal.`,
            );
        }
        if (models.investmentTransactionFingerprint(basis) !== proposal.basisFingerprint) {
            throw new RangeError(
                `Correction proposal "${proposal.proposalId}" is stale: basis transaction "${proposal.basisTransactionId}" changed after the proposal was generated. The proposal remains approved and the ledger was not changed; re-run reconciliation and generate a fresh proposal.`,
            );
        }
    }
    if (proposal.candidate !== undefined) {
        const candidate = new models.InvestmentTransaction(proposal.candidate);
        const candidateId = candidate.id.toString();
        if (ledgerTransactions.some((item) => item.id.toString() === candidateId)) {
            throw new RangeError(
                `Correction proposal "${proposal.proposalId}" is stale: candidate transaction "${candidateId}" already exists in the ledger. The proposal remains approved and nothing was duplicated.`,
            );
        }
        if (
            candidate.externalReference !== undefined
            && ledgerTransactions.some(
                (item) =>
                    item.accountId === candidate.accountId
                    && item.externalReference === candidate.externalReference,
            )
        ) {
            throw new RangeError(
                `Correction proposal "${proposal.proposalId}" is stale: external reference "${candidate.externalReference}" already exists in account "${candidate.accountId}". The proposal remains approved and nothing was duplicated.`,
            );
        }
        const fingerprint = models.investmentTransactionFingerprint(candidate);
        if (
            ledgerTransactions.some(
                (item) => models.investmentTransactionFingerprint(item) === fingerprint,
            )
        ) {
            throw new RangeError(
                `Correction proposal "${proposal.proposalId}" is stale: an identical ledger transaction already satisfies this statement row. The proposal remains approved and nothing was duplicated.`,
            );
        }
    }
}

/**
 * Apply-time recheck for an owner-selected amount-discrepancy
 * correction (ruling 1C). Generation already verified the selection
 * and that the net ledger amount matched the discrepancy, but both
 * can change between generation/approval and apply:
 *
 * - the owner may withdraw the selection (or re-select
 *   accept-ledger-with-explanation) in the finding evidence, in
 *   which case the correction must not be applied on a stale
 *   selection;
 * - another correction for the same basis may already have been
 *   applied (for example a second evidence attachment for the same
 *   discrepancy generated its own proposal), in which case applying
 *   this candidate would double-correct. The net of the basis plus
 *   its already-applied corrections must still equal the
 *   discrepancy actualPaise the candidate was generated against.
 *
 * Either failure refuses the apply and leaves the proposal approved
 * and the ledger unchanged; the operator re-runs reconciliation and
 * records a fresh discrepancy. Non-correction candidates (missing
 * statement rows) carry no discrepancy and skip this recheck.
 */
function assertAmountDiscrepancyStillApplyable(payload, proposal) {
    const candidate = proposal.candidate;
    if (candidate === undefined || candidate.correctionOfTransactionId === undefined) {
        return;
    }
    const basisTransactionId = candidate.correctionOfTransactionId;
    const prefix = 'finding-evidence:';
    if (!proposal.sourceReference.startsWith(prefix)) {
        throw new RangeError(
            `Correction proposal "${proposal.proposalId}" carries an amount correction but does not reference finding evidence; the owner selection cannot be verified at apply and the correction is refused. The proposal remains approved and the ledger was not changed.`,
        );
    }
    const attachmentId = proposal.sourceReference.slice(prefix.length);
    const evidence = validatedLedgerCollections(payload).ledgerFindingEvidence ?? [];
    const attachment = evidence.find((item) => item.attachmentId === attachmentId);
    if (attachment === undefined || attachment.discrepancy === undefined) {
        throw new RangeError(
            `Correction proposal "${proposal.proposalId}" is stale: finding evidence "${attachmentId}" carrying the amount discrepancy no longer exists. The proposal remains approved and the ledger was not changed; re-run reconciliation and record a fresh discrepancy.`,
        );
    }
    const discrepancy = attachment.discrepancy;
    if (discrepancy.ownerSelection !== 'correct-ledger-to-statement') {
        throw new RangeError(
            `Correction proposal "${proposal.proposalId}" cannot be applied: the owner selection for amount discrepancy "${attachmentId}" is no longer correct-ledger-to-statement (currently ${discrepancy.ownerSelection === null ? 'unselected' : discrepancy.ownerSelection}). The proposal remains approved and the ledger was not changed.`,
        );
    }
    if (attachment.findingRef.transactionId !== basisTransactionId
        || proposal.basisTransactionId !== basisTransactionId) {
        throw new RangeError(
            `Correction proposal "${proposal.proposalId}" is stale: its basis transaction does not match the amount discrepancy "${attachmentId}" basis. The proposal remains approved and the ledger was not changed; re-run reconciliation and record a fresh discrepancy.`,
        );
    }
    const basisRecord = payload.investmentTransactions.find(
        (item) => item.id === basisTransactionId,
    );
    if (basisRecord === undefined) {
        throw new RangeError(
            `Correction proposal "${proposal.proposalId}" is stale: basis transaction "${basisTransactionId}" no longer exists. The proposal remains approved and the ledger was not changed; re-run reconciliation and record a fresh discrepancy.`,
        );
    }
    if (basisRecord.cashAmount.currency !== discrepancy.currency
        || candidate.cashAmount.currency !== discrepancy.currency) {
        throw new RangeError(
            `Correction proposal "${proposal.proposalId}" is stale: amount discrepancy "${attachmentId}" currency does not match the basis or candidate currency. The proposal remains approved and the ledger was not changed.`,
        );
    }
    assertDiscrepancyStatementEvidence(payload, attachment, basisTransactionId);
    const candidatePaise = paiseOfMoney(candidate.cashAmount, 'Correction candidate cash amount');
    if (candidatePaise !== discrepancy.expectedPaise - discrepancy.actualPaise) {
        throw new RangeError(
            `Correction proposal "${proposal.proposalId}" is stale: candidate delta ${candidatePaise} paise no longer equals the amount discrepancy "${attachmentId}" delta ${discrepancy.expectedPaise - discrepancy.actualPaise} paise. The proposal remains approved and the ledger was not changed; re-run reconciliation and record a fresh discrepancy.`,
        );
    }
    const netPaise = paiseOfMoney(basisRecord.cashAmount, 'Basis transaction cash amount')
        + payload.investmentTransactions
            .filter((item) => item.correctionOfTransactionId === basisTransactionId)
            .reduce(
                (sum, item) => sum
                    + paiseOfMoney(item.cashAmount, 'Correction transaction cash amount'),
                0,
            );
    if (netPaise !== discrepancy.actualPaise) {
        throw new RangeError(
            `Correction proposal "${proposal.proposalId}" cannot be applied: the current net ledger amount for basis transaction "${basisTransactionId}" is ${netPaise} paise, not the amount discrepancy "${attachmentId}" actualPaise ${discrepancy.actualPaise}; the discrepancy has already been corrected or the ledger changed since generation, and applying would double-correct. The proposal remains approved and the ledger was not changed; re-run reconciliation and record a fresh discrepancy.`,
        );
    }
}

/**
 * Apply an approved add-transaction proposal through the import gate,
 * saving the new transaction and the applied proposal atomically.
 * The original ledger history is preserved; apply only appends.
 */
export async function applyCorrectionProposal(database, proposalId, options, expectedUpdatedAt) {
    rejectUnknownKeys(options, PROPOSAL_APPLY_KEYS, 'Ledger correction proposal apply');
    const models = await loadModels();
    const { payload } = readSnapshot(database);
    const { log, proposal } = findProposal(models, payload, proposalId);
    const appliedBy = requireNonEmptyString(options.appliedBy, 'Ledger correction proposal appliedBy');
    if (proposal.status === 'approved') {
        assertProposalNotStale(models, payload, proposal);
        assertAmountDiscrepancyStillApplyable(payload, proposal);
        if (proposal.candidate !== undefined) assertCandidateReferences(payload, proposal.candidate);
    }
    const appliedAt = new Date();
    const result = models.applyLedgerCorrectionProposal(payloadLedger(models, payload), proposal, {
        sourceName: WORKSPACE_SOURCE_NAME,
        importedAt: appliedAt,
        appliedBy,
        ...(options.note === undefined ? {} : { note: options.note }),
        ...(options.allowSuspectedDuplicates === undefined
            ? {}
            : { allowSuspectedDuplicates: options.allowSuspectedDuplicates }),
        ...(options.reviewedBy === undefined ? {} : { reviewedBy: options.reviewedBy }),
    });
    const nextLog = proposalLogWithProposals(
        models,
        log,
        log.proposals.map((item) => (item.proposalId === proposalId ? result.proposal : item)),
    );
    const exported = models.exportInvestmentLedgerToJson(result.ledger, {
        sourceName: WORKSPACE_SOURCE_NAME,
        exportedAt: appliedAt,
    });
    const saved = saveLedgerCollections(
        database,
        {
            ...payload,
            investmentTransactions: exported.transactions.map(paiseRecordToPayloadRecord),
            ledgerCorrectionProposals: [serializeProposalLog(models, nextLog)],
        },
        expectedUpdatedAt,
    );
    return {
        proposal: storedProposal(models, nextLog, proposalId),
        appliedTransactionId: result.appliedTransactionId,
        updatedAt: saved.updatedAt,
    };
}

/**
 * Import an externally produced proposal log server-side, preserving
 * the existing extend rule: stored proposals and their history can
 * only be extended, never dropped or rewritten.
 */
export async function importCorrectionProposalLog(database, body, expectedUpdatedAt) {
    rejectUnknownKeys(body, PROPOSAL_IMPORT_KEYS, 'Ledger correction proposal import');
    const models = await loadModels();
    const { payload } = readSnapshot(database);
    if (!body.log || typeof body.log !== 'object' || Array.isArray(body.log)) {
        throw new RangeError('Ledger correction proposal import requires a proposal log object.');
    }
    // Canonical validation first (provider-sync proposals included),
    // then the dashboard extend rule against the stored log.
    models.parseLedgerCorrectionProposalLogData(body.log);
    const stored = readStoredProposalLog(payload);
    let merged;
    try {
        merged = extendLedgerCorrectionProposalLog(stored, body.log);
    } catch (error) {
        throw new RangeError(
            error instanceof Error ? error.message : 'Correction proposal log import was refused.',
            { cause: error },
        );
    }
    const added = merged.proposals.length - (stored?.proposals.length ?? 0);
    const saved = saveLedgerCollections(
        database,
        { ...payload, ledgerCorrectionProposals: [merged] },
        expectedUpdatedAt,
    );
    return { proposalLog: merged, proposals: merged.proposals, added, updatedAt: saved.updatedAt };
}

// ----------------------------------------------------------- account links

/**
 * Account links (Mission 9 sequence 5): the canonical server record
 * for the explicit family↔ledger account join. Links used to live
 * only in browser localStorage and the workspace payload, so a
 * server restart on a new port (a new browser origin) orphaned
 * them. They now persist in their own singleton table, like the
 * family-wealth record; the workspace payload keeps its copy for
 * backup portability and the two are reconciled by the append-only
 * merge, never by silent overwrite.
 *
 * Writes are extend-only: the incoming collection is merged with
 * the stored one, so a stale browser can never drop a tombstone or
 * a transition another tab recorded. Divergent histories refuse.
 * Family-account references are validated against the canonical
 * server family record when one exists; ledger-account references
 * are validated by the workspace payload validator at workspace
 * save/export (the ledger itself is browser-mirrored until then),
 * and by the linking view at link time.
 */
export function getAccountLinks(database) {
    const stored = database.getAccountLinks();
    if (!stored) return { accountLinks: [], updatedAt: null };
    validateAccountLinkCollection(stored.accountLinks);
    return stored;
}

export function saveAccountLinks(database, accountLinks, expectedUpdatedAt) {
    validateAccountLinkCollection(accountLinks);
    const family = database.getFamilyWealth();
    if (family) {
        const familyAccountIds = new Set((family.record.accounts ?? []).map((account) => account.id));
        for (const link of accountLinks) {
            if (link.status === 'linked' && !familyAccountIds.has(link.familyAccountId)) {
                throw new RangeError(
                    `Account link "${link.id}" references unknown family account "${link.familyAccountId}".`,
                );
            }
        }
    }
    const stored = database.getAccountLinks();
    let merged;
    try {
        merged = mergeAccountLinkCollections(stored?.accountLinks ?? [], accountLinks);
    } catch (error) {
        throw new RangeError(
            error instanceof Error ? error.message : 'Account links merge was refused.',
            { cause: error },
        );
    }
    const saved = database.saveAccountLinks(merged, expectedUpdatedAt);
    return { accountLinks: merged, ...saved };
}
