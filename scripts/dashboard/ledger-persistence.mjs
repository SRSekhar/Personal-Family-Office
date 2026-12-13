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
import { Identifier } from '../../packages/core/dist/index.js';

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
    const { unitPricePaise, cashAmountPaise, currency, ...rest } = record;
    return {
        ...rest,
        ...(unitPricePaise === undefined
            ? {}
            : { unitPrice: { amount: unitPricePaise / 100, currency } }),
        cashAmount: { amount: cashAmountPaise / 100, currency },
    };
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
        if (
            accountIds.has(item.candidate.accountId) &&
            instrumentIds.has(item.candidate.instrumentId)
        ) {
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
 * residual, not rounded. A stored record that cannot be loaded as a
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
    let resolutionRefusal = null;
    try {
        resolved = analytics.resolveStoredCorporateActionsForAnalysis(records, asOf);
    } catch (error) {
        // An ambiguous correction fails closed: the preview still
        // returns the set report and the before positions so the
        // review surface can show what is wrong, with no after state.
        resolutionRefusal = error instanceof Error ? error.message : String(error);
        resolved = [];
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

function previewImportContent(models, payload, body) {
    const sourceName = requireNonEmptyString(body.sourceName, 'Ledger import session sourceName');
    if (typeof body.content !== 'string' || body.content.length === 0) {
        throw new RangeError('Ledger import session content must be the non-empty file text.');
    }
    const existingLedger = payloadLedger(models, payload);
    const parsedAt = new Date();
    if (body.format === 'json' || body.format === 'csv') {
        if (body.mapping !== undefined) {
            throw new RangeError('Ledger import session mapping applies only to statement-csv imports.');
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
    if (body.format === 'statement-csv') {
        if (!body.mapping || typeof body.mapping !== 'object' || Array.isArray(body.mapping)) {
            throw new RangeError('Statement import session requires a field mapping.');
        }
        const recordedAt = body.recordedAt === undefined ? parsedAt : new Date(body.recordedAt);
        if (!Number.isFinite(recordedAt.getTime())) {
            throw new RangeError('Statement import session recordedAt must be a valid timestamp.');
        }
        const result = models.previewStatementImport(body.content, body.mapping, {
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
    throw new RangeError('Ledger import session format must be json, csv or statement-csv.');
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
        if (!accountIds.has(candidate.accountId) || !instrumentIds.has(candidate.instrumentId)) {
            unknownReferenceByPreviewIndex.set(
                previewIndex,
                `Row references account "${candidate.accountId}" or instrument "${candidate.instrumentId}" that is not in the workspace ledger; create it, then resume this session to commit the row.`,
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
