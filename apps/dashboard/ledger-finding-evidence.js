/**
 * Ledger finding evidence, amount-discrepancy workflow, duplicate
 * detection and audit trail (Mission 11, workstream O).
 *
 * Statement evidence already exists as a first-class collection
 * (`investmentStatementEvidence`) and reconciliation findings/runs
 * record what differed. What was missing is the operator's evidence
 * entry against a specific finding: which statement document, page
 * and row support the finding, recorded by whom and when — without
 * mutating the finding, the run, or the ledger. Attachments here are
 * append-only metadata records referencing a finding; they never
 * edit history and never commit a transaction.
 *
 * Amount discrepancies: owner ruling 1C (2026-12-19) chose a
 * per-case UI choice. This module therefore prepares BOTH paths and
 * chooses neither by default:
 *   - 'correct-ledger-to-statement': plan a correction proposal
 *     carrying the exact paise delta (statement − ledger);
 *   - 'accept-ledger-with-explanation': record the owner's
 *     explanation and change nothing.
 * The default is no selection, and planning without an explicit
 * owner selection fails closed. A selection can be withdrawn (the
 * withdrawal is itself an audit entry) before another is made; a
 * selection is never silently replaced.
 *
 * Keep-ledger acknowledgement: selecting
 * 'accept-ledger-with-explanation' alone is only a local-first
 * selection, not a reconciled state. The case becomes an
 * acknowledged reconciliation only when an explicit
 * `acknowledgedReconciliation` record is recorded against the
 * attachment — per case, bound to the finding reference, the exact
 * statement/ledger paise, currency and owner explanation, and
 * attributed to the operator who recorded the selection. The
 * record rides the existing finding-evidence collection, so it is
 * carried by the workspace payload and backup/restore with the
 * same strict validation; the server endpoint additionally binds
 * it to stored statement evidence and the current net ledger
 * amount before persisting. Acknowledgement is terminal for the
 * case: the selection can no longer be withdrawn, and a changed
 * mind is a fresh discrepancy case, never a rewrite. Until the
 * record exists the discrepancy stays visibly unacknowledged.
 *
 * Duplicate detection strengthens import classification after the
 * fact: exact fingerprint groups, external-reference collisions
 * (same reference, different amount), and near duplicates (same
 * account/instrument/type/amount within a small date window with
 * different references). Detection only reports; it never deletes,
 * merges or edits a transaction.
 *
 * The audit trail viewer data merges the append-only records the
 * product already keeps — import sessions, reconciliation runs,
 * findings-log checks, correction-proposal history and evidence
 * attachments — into one chronological, filterable event list.
 * It is derived on read; nothing new is persisted for the trail.
 */

export const LEDGER_FINDING_EVIDENCE_STORAGE_NAMESPACE = 'pfo-os.ledger-finding-evidence.v1';

export const DISCREPANCY_PATHS = ['correct-ledger-to-statement', 'accept-ledger-with-explanation'];

const CURRENCIES = new Set(['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'JPY', 'AUD', 'CAD', 'CHF']);
const ATTACHMENT_KEYS = [
    'schemaVersion', 'attachmentId', 'createdAt', 'findingRef', 'evidence', 'discrepancy',
    'acknowledgedReconciliation', 'history',
];
const ACKNOWLEDGED_RECONCILIATION_KEYS = [
    'schemaVersion', 'recordId', 'status', 'path', 'attachmentId', 'findingRef',
    'expectedPaise', 'actualPaise', 'deltaPaise', 'currency', 'explanation',
    'acknowledgedBy', 'acknowledgedAt',
];
const FINDING_REF_KEYS = ['checkId', 'runId', 'statementId', 'sourceRowId', 'transactionId', 'findingKind'];
const EVIDENCE_KEYS = [
    'sourceName', 'statementReference', 'documentLabel', 'page', 'rowLabel', 'capturedAt', 'recordedBy', 'note',
];
const DISCREPANCY_KEYS = [
    'expectedPaise', 'actualPaise', 'currency', 'ownerSelection', 'selectedBy', 'selectedAt', 'explanation',
];
const HISTORY_KEYS = ['at', 'by', 'action', 'note'];
const HISTORY_ACTIONS = [
    'attached', 'owner-selected', 'selection-withdrawn', 'reconciliation-acknowledged',
];

function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function rejectUnknownKeys(value, allowed, label) {
    const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
    if (unknown.length > 0) {
        throw new Error(label + ' has unknown field(s): ' + unknown.sort().join(', ') + '.');
    }
}
function nonEmptyText(value, label) {
    if (typeof value !== 'string' || value.trim() === '') {
        throw new Error(label + ' must be a non-empty string.');
    }
    return value.trim();
}
function optionalText(value, label) {
    return value === undefined ? undefined : nonEmptyText(value, label);
}
function canonicalTimestamp(value, label) {
    if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))
        || new Date(value).toISOString() !== value) {
        throw new Error(label + ' must be a canonical ISO-8601 UTC timestamp.');
    }
    return value;
}
function integerPaise(value, label) {
    if (!Number.isSafeInteger(value)) {
        throw new Error(label + ' must be an integer number of paise.');
    }
    return value;
}

function validateFindingRef(value) {
    if (!isRecord(value)) throw new Error('Finding evidence findingRef must be an object.');
    rejectUnknownKeys(value, FINDING_REF_KEYS, 'Finding evidence findingRef');
    const ref = {};
    for (const key of FINDING_REF_KEYS) {
        const text = optionalText(value[key], 'Finding evidence findingRef ' + key);
        if (text !== undefined) ref[key] = text;
    }
    if (ref.checkId === undefined && ref.runId === undefined && ref.statementId === undefined) {
        throw new Error('Finding evidence must reference a check, a reconciliation run or a statement.');
    }
    return ref;
}

function validateEvidence(value) {
    if (!isRecord(value)) throw new Error('Finding evidence metadata must be an object.');
    rejectUnknownKeys(value, EVIDENCE_KEYS, 'Finding evidence metadata');
    const evidence = {
        sourceName: nonEmptyText(value.sourceName, 'Finding evidence sourceName'),
        documentLabel: nonEmptyText(value.documentLabel, 'Finding evidence documentLabel'),
        capturedAt: canonicalTimestamp(value.capturedAt, 'Finding evidence capturedAt'),
        recordedBy: nonEmptyText(value.recordedBy, 'Finding evidence recordedBy'),
    };
    const statementReference = optionalText(value.statementReference, 'Finding evidence statementReference');
    if (statementReference !== undefined) evidence.statementReference = statementReference;
    if (value.page !== undefined) {
        if (!Number.isSafeInteger(value.page) || value.page < 1) {
            throw new Error('Finding evidence page must be a positive integer when present.');
        }
        evidence.page = value.page;
    }
    const rowLabel = optionalText(value.rowLabel, 'Finding evidence rowLabel');
    if (rowLabel !== undefined) evidence.rowLabel = rowLabel;
    const note = optionalText(value.note, 'Finding evidence note');
    if (note !== undefined) evidence.note = note;
    return evidence;
}

function validateDiscrepancy(value) {
    if (value === undefined) return undefined;
    if (!isRecord(value)) throw new Error('Finding evidence discrepancy must be an object.');
    rejectUnknownKeys(value, DISCREPANCY_KEYS, 'Finding evidence discrepancy');
    const expectedPaise = integerPaise(value.expectedPaise, 'Finding evidence discrepancy expectedPaise');
    const actualPaise = integerPaise(value.actualPaise, 'Finding evidence discrepancy actualPaise');
    if (expectedPaise === actualPaise) {
        throw new Error('Finding evidence discrepancy expectedPaise and actualPaise must differ; equal amounts are not a discrepancy.');
    }
    if (!CURRENCIES.has(value.currency)) {
        throw new Error('Finding evidence discrepancy currency must be a supported currency.');
    }
    const discrepancy = { expectedPaise, actualPaise, currency: value.currency, ownerSelection: null };
    if (value.ownerSelection !== undefined && value.ownerSelection !== null) {
        if (!DISCREPANCY_PATHS.includes(value.ownerSelection)) {
            throw new Error('Finding evidence discrepancy ownerSelection must be one of: ' + DISCREPANCY_PATHS.join(', ') + ', or null.');
        }
        discrepancy.ownerSelection = value.ownerSelection;
        discrepancy.selectedBy = nonEmptyText(value.selectedBy, 'Finding evidence discrepancy selectedBy');
        discrepancy.selectedAt = canonicalTimestamp(value.selectedAt, 'Finding evidence discrepancy selectedAt');
        if (value.ownerSelection === 'accept-ledger-with-explanation') {
            discrepancy.explanation = nonEmptyText(
                value.explanation,
                'Finding evidence discrepancy explanation (required when accepting the ledger amount)',
            );
        } else {
            const explanation = optionalText(value.explanation, 'Finding evidence discrepancy explanation');
            if (explanation !== undefined) discrepancy.explanation = explanation;
        }
    } else if (value.selectedBy !== undefined || value.selectedAt !== undefined || value.explanation !== undefined) {
        throw new Error('Finding evidence discrepancy selection fields require an ownerSelection; the unselected state carries none.');
    }
    return discrepancy;
}

function validateHistory(value, createdAt) {
    if (!Array.isArray(value) || value.length === 0) {
        throw new Error('Finding evidence history must be a non-empty array starting with the attached entry.');
    }
    let previousAt = null;
    let selectionOpen = false;
    let acknowledged = false;
    const history = value.map((entry, index) => {
        if (!isRecord(entry)) throw new Error('Finding evidence history entry must be an object.');
        rejectUnknownKeys(entry, HISTORY_KEYS, 'Finding evidence history entry');
        const at = canonicalTimestamp(entry.at, 'Finding evidence history at');
        const by = nonEmptyText(entry.by, 'Finding evidence history by');
        if (!HISTORY_ACTIONS.includes(entry.action)) {
            throw new Error('Finding evidence history action is unsupported.');
        }
        if (index === 0 && (entry.action !== 'attached' || at !== createdAt)) {
            throw new Error('Finding evidence history must start with the attached entry at createdAt.');
        }
        if (index > 0 && entry.action === 'attached') {
            throw new Error('Finding evidence history may contain exactly one attached entry.');
        }
        if (previousAt !== null && at < previousAt) {
            throw new Error('Finding evidence history entries must be chronological.');
        }
        if (entry.action === 'owner-selected') {
            if (selectionOpen) {
                throw new Error('Finding evidence history cannot select again before the previous selection is withdrawn.');
            }
            selectionOpen = true;
        }
        if (entry.action === 'selection-withdrawn') {
            if (!selectionOpen) {
                throw new Error('Finding evidence history cannot withdraw a selection that was never made.');
            }
            if (acknowledged) {
                throw new Error('Finding evidence history cannot withdraw a selection after the reconciliation was acknowledged; acknowledgement is terminal for the case.');
            }
            selectionOpen = false;
        }
        if (entry.action === 'reconciliation-acknowledged') {
            if (!selectionOpen) {
                throw new Error('Finding evidence history cannot acknowledge a reconciliation without an open owner selection.');
            }
            if (acknowledged) {
                throw new Error('Finding evidence history may contain exactly one reconciliation-acknowledged entry.');
            }
            acknowledged = true;
        }
        previousAt = at;
        const note = optionalText(entry.note, 'Finding evidence history note');
        return { at, by, action: entry.action, ...(note === undefined ? {} : { note }) };
    });
    return { history, selectionOpen, acknowledged };
}

function validateAcknowledgedReconciliation(value, attachment) {
    if (value === undefined) return undefined;
    if (!isRecord(value)) throw new Error('Acknowledged reconciliation record must be an object.');
    rejectUnknownKeys(value, ACKNOWLEDGED_RECONCILIATION_KEYS, 'Acknowledged reconciliation record');
    if (value.schemaVersion !== 1) {
        throw new Error('Unsupported acknowledged reconciliation record schema version.');
    }
    if (value.status !== 'acknowledged') {
        throw new Error('Acknowledged reconciliation record status must be acknowledged.');
    }
    if (value.path !== 'accept-ledger-with-explanation') {
        throw new Error('Acknowledged reconciliation record path must be accept-ledger-with-explanation; only the keep-ledger path is acknowledged this way.');
    }
    const record = {
        schemaVersion: 1,
        recordId: nonEmptyText(value.recordId, 'Acknowledged reconciliation recordId'),
        status: 'acknowledged',
        path: 'accept-ledger-with-explanation',
        attachmentId: nonEmptyText(value.attachmentId, 'Acknowledged reconciliation attachmentId'),
        findingRef: validateFindingRef(value.findingRef),
        expectedPaise: integerPaise(value.expectedPaise, 'Acknowledged reconciliation expectedPaise'),
        actualPaise: integerPaise(value.actualPaise, 'Acknowledged reconciliation actualPaise'),
        deltaPaise: integerPaise(value.deltaPaise, 'Acknowledged reconciliation deltaPaise'),
        currency: value.currency,
        explanation: nonEmptyText(value.explanation, 'Acknowledged reconciliation explanation'),
        acknowledgedBy: nonEmptyText(value.acknowledgedBy, 'Acknowledged reconciliation acknowledgedBy'),
        acknowledgedAt: canonicalTimestamp(value.acknowledgedAt, 'Acknowledged reconciliation acknowledgedAt'),
    };
    if (!CURRENCIES.has(record.currency)) {
        throw new Error('Acknowledged reconciliation currency must be a supported currency.');
    }
    if (record.deltaPaise !== record.expectedPaise - record.actualPaise || record.deltaPaise === 0) {
        throw new Error('Acknowledged reconciliation deltaPaise must be the non-zero statement-minus-ledger difference.');
    }
    // Evidence binding: the record must name this exact case — same
    // attachment, same finding reference, same amounts, currency and
    // explanation as the discrepancy the owner accepted. Anything
    // diverged fails closed instead of acknowledging another case.
    const { discrepancy } = attachment;
    if (discrepancy === undefined
        || discrepancy.ownerSelection !== 'accept-ledger-with-explanation') {
        throw new Error('Acknowledged reconciliation requires the accept-ledger-with-explanation owner selection on the same attachment.');
    }
    if (record.attachmentId !== attachment.attachmentId
        || JSON.stringify(record.findingRef) !== JSON.stringify(attachment.findingRef)
        || record.expectedPaise !== discrepancy.expectedPaise
        || record.actualPaise !== discrepancy.actualPaise
        || record.currency !== discrepancy.currency
        || record.explanation !== discrepancy.explanation) {
        throw new Error('Acknowledged reconciliation record does not match the evidence-bound discrepancy case it claims to acknowledge.');
    }
    if (record.acknowledgedBy !== discrepancy.selectedBy) {
        throw new Error('Acknowledged reconciliation acknowledgedBy must be the operator who recorded the owner selection.');
    }
    if (record.acknowledgedAt < discrepancy.selectedAt) {
        throw new Error('Acknowledged reconciliation cannot predate the owner selection it acknowledges.');
    }
    return record;
}

/** Validate one evidence attachment record, returning a normalized copy. */
export function validateLedgerFindingEvidenceAttachment(value) {
    if (!isRecord(value)) throw new Error('Finding evidence attachment must be an object.');
    rejectUnknownKeys(value, ATTACHMENT_KEYS, 'Finding evidence attachment');
    if (value.schemaVersion !== 1) {
        throw new Error('Unsupported finding evidence attachment schema version.');
    }
    const attachmentId = nonEmptyText(value.attachmentId, 'Finding evidence attachmentId');
    const createdAt = canonicalTimestamp(value.createdAt, 'Finding evidence createdAt');
    const findingRef = validateFindingRef(value.findingRef);
    const evidence = validateEvidence(value.evidence);
    if (evidence.capturedAt > createdAt) {
        throw new Error('Finding evidence cannot be captured after the attachment was created.');
    }
    const discrepancy = validateDiscrepancy(value.discrepancy);
    const acknowledgedReconciliation = validateAcknowledgedReconciliation(
        value.acknowledgedReconciliation,
        { attachmentId, findingRef, discrepancy },
    );
    const { history, selectionOpen, acknowledged } = validateHistory(value.history, createdAt);
    const hasSelection = discrepancy !== undefined && discrepancy.ownerSelection !== null;
    if (selectionOpen !== hasSelection) {
        throw new Error('Finding evidence history selection state must match the discrepancy ownerSelection.');
    }
    if (acknowledged !== (acknowledgedReconciliation !== undefined)) {
        throw new Error('Finding evidence history acknowledgement state must match the acknowledgedReconciliation record.');
    }
    if (acknowledgedReconciliation !== undefined) {
        const entry = history.find((item) => item.action === 'reconciliation-acknowledged');
        if (entry.at !== acknowledgedReconciliation.acknowledgedAt
            || entry.by !== acknowledgedReconciliation.acknowledgedBy
            || entry.note !== acknowledgedReconciliation.recordId) {
            throw new Error('Finding evidence acknowledgement history entry must carry the record id, actor and timestamp of the acknowledgedReconciliation record.');
        }
    }
    if (hasSelection && discrepancy.selectedAt < createdAt) {
        throw new Error('Finding evidence discrepancy cannot be selected before the attachment was created.');
    }
    return {
        schemaVersion: 1,
        attachmentId,
        createdAt,
        findingRef,
        evidence,
        ...(discrepancy === undefined ? {} : { discrepancy }),
        ...(acknowledgedReconciliation === undefined ? {} : { acknowledgedReconciliation }),
        history,
    };
}

/** Validate the whole optional collection; duplicate ids and duplicate evidence are refused. */
export function validateLedgerFindingEvidenceCollection(collection) {
    if (!Array.isArray(collection)) {
        throw new Error('Ledger finding evidence backup must be an array.');
    }
    const validated = collection.map(validateLedgerFindingEvidenceAttachment);
    const ids = new Set();
    const evidenceKeys = new Set();
    const acknowledgementIds = new Set();
    for (const attachment of validated) {
        if (ids.has(attachment.attachmentId)) {
            throw new Error('Ledger finding evidence collection contains duplicate attachment "' + attachment.attachmentId + '".');
        }
        ids.add(attachment.attachmentId);
        const recordId = attachment.acknowledgedReconciliation?.recordId;
        if (recordId !== undefined) {
            if (acknowledgementIds.has(recordId)) {
                throw new Error('Ledger finding evidence collection contains duplicate acknowledged reconciliation record "' + recordId + '".');
            }
            acknowledgementIds.add(recordId);
        }
        const key = JSON.stringify([
            attachment.findingRef,
            attachment.evidence.sourceName,
            attachment.evidence.documentLabel,
            attachment.evidence.page ?? null,
            attachment.evidence.rowLabel ?? null,
        ]);
        if (evidenceKeys.has(key)) {
            throw new Error('Ledger finding evidence collection attaches the same document location to the same finding twice.');
        }
        evidenceKeys.add(key);
    }
    return validated;
}

/**
 * Append one evidence attachment. The collection is append-only:
 * existing attachments are returned unchanged and a duplicate id or
 * duplicate document location for the same finding is refused.
 */
export function attachLedgerFindingEvidence(collection, input) {
    const existing = validateLedgerFindingEvidenceCollection(collection ?? []);
    if (!isRecord(input)) throw new Error('Finding evidence input must be an object.');
    const createdAt = canonicalTimestamp(input.createdAt, 'Finding evidence createdAt');
    const attachment = validateLedgerFindingEvidenceAttachment({
        schemaVersion: 1,
        attachmentId: input.attachmentId,
        createdAt,
        findingRef: input.findingRef,
        evidence: input.evidence,
        ...(input.discrepancy === undefined ? {} : {
            discrepancy: { ...input.discrepancy, ownerSelection: null },
        }),
        history: [{ at: createdAt, by: input.evidence?.recordedBy, action: 'attached' }],
    });
    return validateLedgerFindingEvidenceCollection([...existing, attachment]);
}

function replaceAttachment(collection, attachmentId, update) {
    const existing = validateLedgerFindingEvidenceCollection(collection ?? []);
    const index = existing.findIndex((item) => item.attachmentId === attachmentId);
    if (index < 0) throw new Error('Finding evidence attachment "' + attachmentId + '" was not found.');
    const next = existing.map((item, position) => (position === index ? update(item) : item));
    return validateLedgerFindingEvidenceCollection(next);
}

/**
 * Record the owner's explicit discrepancy-path selection. There is
 * no default: until this is called the discrepancy stays unselected
 * and planning fails closed. Selecting over an open selection is
 * refused — withdraw first, so the audit history shows both.
 */
export function selectLedgerDiscrepancyPath(collection, attachmentId, selection, by, at, explanation) {
    if (!DISCREPANCY_PATHS.includes(selection)) {
        throw new Error('Discrepancy selection must be one of: ' + DISCREPANCY_PATHS.join(', ') + '.');
    }
    const selectedBy = nonEmptyText(by, 'Discrepancy selectedBy');
    const selectedAt = canonicalTimestamp(at, 'Discrepancy selectedAt');
    return replaceAttachment(collection, attachmentId, (attachment) => {
        if (attachment.discrepancy === undefined) {
            throw new Error('Finding evidence attachment "' + attachmentId + '" carries no amount discrepancy to resolve.');
        }
        if (attachment.discrepancy.ownerSelection !== null) {
            throw new Error('A discrepancy path is already selected; withdraw it before selecting another.');
        }
        return {
            ...attachment,
            discrepancy: {
                ...attachment.discrepancy,
                ownerSelection: selection,
                selectedBy,
                selectedAt,
                ...(explanation === undefined ? {} : { explanation }),
            },
            history: [...attachment.history, { at: selectedAt, by: selectedBy, action: 'owner-selected', note: selection }],
        };
    });
}

/** Withdraw an open selection, returning the discrepancy to the fail-closed unselected state. */
export function withdrawLedgerDiscrepancySelection(collection, attachmentId, by, at, note) {
    const withdrawnBy = nonEmptyText(by, 'Discrepancy withdrawnBy');
    const withdrawnAt = canonicalTimestamp(at, 'Discrepancy withdrawnAt');
    return replaceAttachment(collection, attachmentId, (attachment) => {
        if (attachment.discrepancy === undefined || attachment.discrepancy.ownerSelection === null) {
            throw new Error('Finding evidence attachment "' + attachmentId + '" has no open selection to withdraw.');
        }
        if (attachment.acknowledgedReconciliation !== undefined) {
            throw new Error('Finding evidence attachment "' + attachmentId + '" is an acknowledged keep-ledger reconciliation ('
                + attachment.acknowledgedReconciliation.recordId
                + '); acknowledgement is terminal for the case and its selection cannot be withdrawn. Record a fresh discrepancy case instead.');
        }
        const { ownerSelection, selectedBy, selectedAt, explanation, ...rest } = attachment.discrepancy;
        void ownerSelection; void selectedBy; void selectedAt; void explanation;
        return {
            ...attachment,
            discrepancy: { ...rest, ownerSelection: null },
            history: [...attachment.history, {
                at: withdrawnAt, by: withdrawnBy, action: 'selection-withdrawn',
                ...(note === undefined ? {} : { note }),
            }],
        };
    });
}

/**
 * Record the acknowledged keep-ledger reconciliation for one case.
 * Requires the explicit accept-ledger-with-explanation selection
 * (with its explanation) already recorded by the same operator;
 * unselected and correct-ledger cases fail closed, and an already
 * acknowledged case cannot be acknowledged again or rewritten.
 * The record snapshots the evidence-bound case (finding reference,
 * exact paise, currency, explanation) so later reads never have to
 * infer the acknowledged state from the selection alone. Nothing
 * is applied to the ledger.
 */
export function acknowledgeLedgerKeepReconciliation(collection, attachmentId, recordId, by, at) {
    const acknowledgedRecordId = nonEmptyText(recordId, 'Acknowledged reconciliation recordId');
    const acknowledgedBy = nonEmptyText(by, 'Acknowledged reconciliation acknowledgedBy');
    const acknowledgedAt = canonicalTimestamp(at, 'Acknowledged reconciliation acknowledgedAt');
    return replaceAttachment(collection, attachmentId, (attachment) => {
        if (attachment.discrepancy === undefined) {
            throw new Error('Finding evidence attachment "' + attachmentId + '" carries no amount discrepancy to acknowledge.');
        }
        if (attachment.acknowledgedReconciliation !== undefined) {
            throw new Error('Finding evidence attachment "' + attachmentId + '" is already an acknowledged keep-ledger reconciliation ('
                + attachment.acknowledgedReconciliation.recordId + '); it cannot be acknowledged again.');
        }
        if (attachment.discrepancy.ownerSelection !== 'accept-ledger-with-explanation') {
            throw new Error('Only an explicit accept-ledger-with-explanation selection can be acknowledged as a keep-ledger reconciliation; the owner selection for this case is '
                + (attachment.discrepancy.ownerSelection === null ? 'not recorded' : attachment.discrepancy.ownerSelection) + '.');
        }
        const { discrepancy } = attachment;
        return {
            ...attachment,
            acknowledgedReconciliation: {
                schemaVersion: 1,
                recordId: acknowledgedRecordId,
                status: 'acknowledged',
                path: 'accept-ledger-with-explanation',
                attachmentId: attachment.attachmentId,
                findingRef: attachment.findingRef,
                expectedPaise: discrepancy.expectedPaise,
                actualPaise: discrepancy.actualPaise,
                deltaPaise: discrepancy.expectedPaise - discrepancy.actualPaise,
                currency: discrepancy.currency,
                explanation: discrepancy.explanation,
                acknowledgedBy,
                acknowledgedAt,
            },
            history: [...attachment.history, {
                at: acknowledgedAt,
                by: acknowledgedBy,
                action: 'reconciliation-acknowledged',
                note: acknowledgedRecordId,
            }],
        };
    });
}

/**
 * Plan what an amount discrepancy would do under the owner's
 * selected path — without doing it. Unselected fails closed with
 * both prepared paths described, so the UI can present the choice
 * without a default. The correction path yields the exact paise
 * delta a correction proposal must carry; applying it stays with
 * the correction-proposal workflow and its own review gate.
 */
export function planLedgerAmountDiscrepancy(attachment) {
    const validated = validateLedgerFindingEvidenceAttachment(attachment);
    if (validated.discrepancy === undefined) {
        throw new Error('Finding evidence attachment "' + validated.attachmentId + '" carries no amount discrepancy.');
    }
    const { expectedPaise, actualPaise, currency, ownerSelection } = validated.discrepancy;
    const deltaPaise = expectedPaise - actualPaise;
    const preparedPaths = [
        {
            path: 'correct-ledger-to-statement',
            effect: 'Propose a correction moving the ledger amount by ' + deltaPaise
                + ' paise to the statement amount; the proposal still passes correction review before anything is applied.',
            deltaPaise,
            correctedPaise: expectedPaise,
        },
        {
            path: 'accept-ledger-with-explanation',
            effect: 'Keep the ledger amount unchanged and record the owner explanation against the finding.',
            deltaPaise: 0,
            correctedPaise: actualPaise,
        },
    ];
    if (ownerSelection === null) {
        return {
            attachmentId: validated.attachmentId,
            status: 'owner-selection-required',
            currency,
            expectedPaise,
            actualPaise,
            deltaPaise,
            preparedPaths,
            reason: 'Owner ruling 1C (2026-12-19): the discrepancy path is chosen per case with no default; nothing is planned for application until the owner chooses for this discrepancy.',
        };
    }
    const chosen = preparedPaths.find((item) => item.path === ownerSelection);
    const acknowledged = validated.acknowledgedReconciliation;
    return {
        attachmentId: validated.attachmentId,
        // Keep-ledger is only an acknowledged reconciliation once
        // the explicit record exists; a bare accept selection is
        // still pending acknowledgement, never silently reconciled.
        status: acknowledged === undefined ? 'owner-selected' : 'acknowledged-keep-ledger',
        acknowledgementStatus: ownerSelection !== 'accept-ledger-with-explanation'
            ? 'not-applicable'
            : acknowledged === undefined ? 'pending' : 'acknowledged',
        currency,
        expectedPaise,
        actualPaise,
        deltaPaise,
        ownerSelection,
        selectedBy: validated.discrepancy.selectedBy,
        selectedAt: validated.discrepancy.selectedAt,
        ...(validated.discrepancy.explanation === undefined
            ? {} : { explanation: validated.discrepancy.explanation }),
        ...(acknowledged === undefined ? {} : { acknowledgedReconciliation: acknowledged }),
        plan: chosen,
        preparedPaths,
    };
}

function transactionFingerprint(transaction) {
    return JSON.stringify([
        transaction.accountId, transaction.instrumentId, transaction.type, transaction.date,
        transaction.cashAmount?.currency,
        Number.isFinite(transaction.cashAmount?.amount)
            ? Math.round(transaction.cashAmount.amount * 100) : null,
        transaction.quantity ?? null,
        transaction.externalReference ?? null,
    ]);
}

/**
 * Strengthened duplicate detection over ledger transactions.
 * Reports three deterministic group kinds and changes nothing:
 * exact fingerprints, external-reference collisions (same
 * reference, different amount — a statement/broker id reused for a
 * different movement), and near duplicates (same account,
 * instrument, type and amount within `windowDays`, different
 * references — the classic double-import with shifted dates).
 */
export function detectLedgerDuplicateTransactions(transactions, options = {}) {
    if (!Array.isArray(transactions)) throw new Error('Duplicate detection requires a transaction array.');
    const windowDays = options.windowDays ?? 3;
    if (!Number.isSafeInteger(windowDays) || windowDays < 0 || windowDays > 31) {
        throw new Error('Duplicate detection windowDays must be an integer between 0 and 31.');
    }
    const rows = transactions.map((transaction) => {
        if (!isRecord(transaction)) throw new Error('Duplicate detection transaction must be an object.');
        return {
            id: nonEmptyText(transaction.id, 'Duplicate detection transaction id'),
            accountId: nonEmptyText(transaction.accountId, 'Duplicate detection transaction accountId'),
            instrumentId: typeof transaction.instrumentId === 'string' ? transaction.instrumentId : '',
            type: nonEmptyText(transaction.type, 'Duplicate detection transaction type'),
            date: canonicalTimestamp(transaction.date, 'Duplicate detection transaction date'),
            currency: transaction.cashAmount?.currency,
            paise: Number.isFinite(transaction.cashAmount?.amount)
                ? Math.round(transaction.cashAmount.amount * 100) : null,
            externalReference: typeof transaction.externalReference === 'string'
                && transaction.externalReference.trim() !== ''
                ? transaction.externalReference.trim() : null,
            fingerprint: transactionFingerprint(transaction),
        };
    });
    const groups = [];
    const groupBy = (keyOf, kind, reasonOf) => {
        const buckets = new Map();
        for (const row of rows) {
            const key = keyOf(row);
            if (key === null) continue;
            if (!buckets.has(key)) buckets.set(key, []);
            buckets.get(key).push(row);
        }
        for (const bucket of buckets.values()) {
            if (bucket.length < 2) continue;
            const reason = reasonOf(bucket);
            if (reason === null) continue;
            groups.push({
                kind,
                transactionIds: bucket.map((row) => row.id).sort(),
                reason,
            });
        }
    };
    groupBy((row) => row.fingerprint, 'exact-duplicate',
        () => 'Identical account, instrument, type, date, amount, quantity and reference.');
    groupBy(
        (row) => (row.externalReference === null ? null
            : JSON.stringify([row.accountId, row.externalReference])),
        'reference-collision',
        (bucket) => (new Set(bucket.map((row) => row.paise)).size > 1
            ? 'The same external reference names different amounts in one account.'
            : null),
    );
    // Near duplicates: pairwise within the same economic identity,
    // merged into connected groups so a triple import is one group.
    const nearBuckets = new Map();
    for (const row of rows) {
        if (row.paise === null) continue;
        const key = JSON.stringify([row.accountId, row.instrumentId, row.type, row.currency, row.paise]);
        if (!nearBuckets.has(key)) nearBuckets.set(key, []);
        nearBuckets.get(key).push(row);
    }
    const windowMs = windowDays * 24 * 60 * 60 * 1000;
    for (const bucket of nearBuckets.values()) {
        if (bucket.length < 2) continue;
        const parent = bucket.map((_, index) => index);
        const find = (index) => (parent[index] === index ? index : (parent[index] = find(parent[index])));
        let linked = false;
        for (let left = 0; left < bucket.length; left += 1) {
            for (let right = left + 1; right < bucket.length; right += 1) {
                const a = bucket[left];
                const b = bucket[right];
                if (a.fingerprint === b.fingerprint) continue;
                if (Math.abs(Date.parse(a.date) - Date.parse(b.date)) <= windowMs) {
                    parent[find(left)] = find(right);
                    linked = true;
                }
            }
        }
        if (!linked) continue;
        const components = new Map();
        bucket.forEach((row, index) => {
            const root = find(index);
            if (!components.has(root)) components.set(root, []);
            components.get(root).push(row);
        });
        for (const component of components.values()) {
            if (component.length < 2) continue;
            groups.push({
                kind: 'near-duplicate',
                transactionIds: component.map((row) => row.id).sort(),
                reason: 'Same account, instrument, type and amount within ' + windowDays
                    + ' day(s) but not identical — review for a double import.',
            });
        }
    }
    const kindOrder = { 'exact-duplicate': 0, 'reference-collision': 1, 'near-duplicate': 2 };
    groups.sort((a, b) => kindOrder[a.kind] - kindOrder[b.kind]
        || a.transactionIds.join(',').localeCompare(b.transactionIds.join(',')));
    return {
        windowDays,
        scannedTransactions: rows.length,
        groups,
        counts: {
            exactDuplicates: groups.filter((group) => group.kind === 'exact-duplicate').length,
            referenceCollisions: groups.filter((group) => group.kind === 'reference-collision').length,
            nearDuplicates: groups.filter((group) => group.kind === 'near-duplicate').length,
        },
    };
}

/**
 * Merge the append-only audit records into one chronological trail
 * for the viewer. Every source is optional; absent sources simply
 * contribute no events (never invented ones). Events carry their
 * source kind and record id so the viewer can drill back.
 */
export function buildLedgerAuditTrail({
    findingEvidence = [],
    reconciliationRuns = [],
    importSessions = [],
    correctionProposalLog = null,
    findingsLog = null,
} = {}) {
    const events = [];
    for (const attachment of validateLedgerFindingEvidenceCollection(findingEvidence)) {
        for (const entry of attachment.history) {
            events.push({
                at: entry.at,
                by: entry.by,
                source: 'finding-evidence',
                recordId: attachment.attachmentId,
                action: entry.action,
                detail: entry.action === 'attached'
                    ? 'Evidence attached: ' + attachment.evidence.documentLabel
                        + ' (' + attachment.evidence.sourceName + ')'
                    : entry.action === 'reconciliation-acknowledged'
                        ? 'Acknowledged keep-ledger reconciliation ' + entry.note
                            + ': ledger amount accepted unchanged against the statement evidence'
                        : entry.action + (entry.note ? ': ' + entry.note : ''),
            });
        }
    }
    for (const run of reconciliationRuns) {
        if (!isRecord(run)) continue;
        events.push({
            at: run.generatedAt,
            by: run.checkedBy ?? null,
            source: 'reconciliation-run',
            recordId: run.runId,
            action: 'checked',
            detail: 'Statement ' + run.statementId + ' reconciled: ' + run.status
                + ' (' + (run.counts?.matched ?? 0) + ' matched, '
                + (run.counts?.mismatched ?? 0) + ' mismatched)',
        });
    }
    for (const session of importSessions) {
        if (!isRecord(session)) continue;
        events.push({
            at: session.createdAt,
            by: null,
            source: 'import-session',
            recordId: session.sessionId,
            action: 'previewed',
            detail: 'Import previewed from ' + session.sourceName
                + ' (' + (session.counts?.totalRows ?? session.sourceRowCount ?? 0) + ' rows)',
        });
        for (const ref of session.outcomeReports ?? []) {
            events.push({
                at: ref.committedAt,
                by: null,
                source: 'import-session',
                recordId: session.sessionId,
                action: 'committed',
                detail: 'Import commit recorded for ' + session.sourceName,
            });
        }
    }
    for (const proposal of correctionProposalLog?.proposals ?? []) {
        for (const entry of proposal.history ?? []) {
            events.push({
                at: entry.at,
                by: entry.by,
                source: 'correction-proposal',
                recordId: proposal.proposalId,
                action: entry.action,
                detail: 'Correction proposal ' + entry.action + ': ' + proposal.reason,
            });
        }
    }
    for (const entry of findingsLog?.entries ?? []) {
        events.push({
            at: entry.checkedAt,
            by: entry.checkedBy ?? null,
            source: 'findings-log',
            recordId: entry.checkId,
            action: 'checked',
            detail: 'Reconciliation check ' + entry.status
                + ' (' + entry.findingCount + ' finding(s)) as of ' + entry.asOf,
        });
    }
    const valid = events.filter((event) => typeof event.at === 'string'
        && Number.isFinite(Date.parse(event.at)));
    valid.sort((a, b) => a.at.localeCompare(b.at)
        || a.source.localeCompare(b.source)
        || String(a.recordId).localeCompare(String(b.recordId))
        || a.action.localeCompare(b.action));
    return { events: valid, eventCount: valid.length };
}

/** Spreadsheet-safe CSV of the evidence collection, one row per attachment. */
export function ledgerFindingEvidenceToCsv(collection) {
    const validated = validateLedgerFindingEvidenceCollection(collection);
    const quote = (value) => {
        const text = value === undefined || value === null ? '' : String(value);
        const safe = /^[\s]*[=+\-@]/u.test(text) ? "'" + text : text;
        return '"' + safe.replaceAll('"', '""') + '"';
    };
    const rows = [[
        'attachmentId', 'createdAt', 'checkId', 'runId', 'statementId', 'sourceRowId',
        'transactionId', 'findingKind', 'sourceName', 'statementReference', 'documentLabel',
        'page', 'rowLabel', 'recordedBy', 'expectedPaise', 'actualPaise', 'deltaPaise',
        'currency', 'ownerSelection', 'selectedBy', 'selectedAt',
        'acknowledgedRecordId', 'acknowledgedBy', 'acknowledgedAt',
    ]];
    for (const attachment of validated) {
        const discrepancy = attachment.discrepancy;
        rows.push([
            attachment.attachmentId, attachment.createdAt,
            attachment.findingRef.checkId, attachment.findingRef.runId,
            attachment.findingRef.statementId, attachment.findingRef.sourceRowId,
            attachment.findingRef.transactionId, attachment.findingRef.findingKind,
            attachment.evidence.sourceName, attachment.evidence.statementReference,
            attachment.evidence.documentLabel, attachment.evidence.page,
            attachment.evidence.rowLabel, attachment.evidence.recordedBy,
            discrepancy?.expectedPaise, discrepancy?.actualPaise,
            discrepancy === undefined ? '' : discrepancy.expectedPaise - discrepancy.actualPaise,
            discrepancy?.currency, discrepancy?.ownerSelection ?? '',
            discrepancy?.selectedBy, discrepancy?.selectedAt,
            attachment.acknowledgedReconciliation?.recordId,
            attachment.acknowledgedReconciliation?.acknowledgedBy,
            attachment.acknowledgedReconciliation?.acknowledgedAt,
        ]);
    }
    return rows.map((row) => row.map(quote).join(',')).join('\r\n') + '\r\n';
}
