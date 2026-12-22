/**
 * Corporate-action evidence — dashboard-side contract (Mission 9, C1).
 *
 * This is the dashboard mirror of `StoredCorporateAction` in
 * `@pfo/models` (`packages/models/src/investments/CorporateActionCollection.ts`).
 * The dashboard cannot import the TypeScript packages, so the strict
 * validation lives here in plain JavaScript, with the same rules:
 * unknown fields are rejected; a record unifies the backtesting
 * `CorporateActionEvidence` contract (id, eventId, instrumentId,
 * type, effectiveAt, availableAt, recordedAt, sourceKind,
 * sourceEvidenceId, factor for splits and bonuses only,
 * amountPerShareMinorUnits for dividends only) with a stored
 * `validationStatus`
 * (pending|valid|ambiguous|invalid, append-only audited) and an
 * `evidenceKind` (verified|caller-assumption) derived from its
 * source. A correction is a new record with the same `eventId` and
 * a later `recordedAt`; the earlier record is preserved.
 *
 * Applied types are split, dividend and bonus (Mission 10,
 * workstream C). A bonus `factor` is the additional shares per 1
 * held (1 for a 1:1 bonus, so factor 1 is allowed, unlike a
 * split); bonus shares are applied as a zero-cost lot — the
 * owner-confirmed basis rule (ruling 2A, 2026-12-19) is that the
 * original lots keep their cost basis and total cost basis is
 * unchanged; a fractional entitlement is refused, never rounded. rights,
 * merger, spin-off and delisting are valid stored evidence but
 * their economics are not modelled, so they fail closed on
 * application (CORP-006). symbol-change records the previous and
 * new trading symbols under the same evidence and review
 * discipline and is applied as identity continuity (Mission 10):
 * holdings are keyed by `instrumentId`, so a confirmed
 * symbol-change renames nothing and moves no position; it is
 * partitioned separately (`symbolChanges`) so callers can resolve
 * the symbol in force as of a date. `availableAt` is required and
 * never inferred; it must not be later than `recordedAt`.
 *
 * The dashboard is a review surface for the evidence; applying
 * actions (restating lots, crediting dividends) happens through
 * the projection in `InvestmentLedgerAnalysis` on the server and
 * through the preview/confirm path in
 * `investment-corporate-actions-workspace.js`, which runs the same
 * action-site representability guards before anything is applied.
 * The ledger itself is never rewritten by a corporate action.
 */
import { sharedWorkspaceSnapshot } from './workspace-snapshot.js';

const RECORD_KEYS = [
    'id',
    'eventId',
    'instrumentId',
    'type',
    'effectiveAt',
    'availableAt',
    'recordedAt',
    'sourceKind',
    'sourceEvidenceId',
    'factor',
    'amountPerShareMinorUnits',
    'previousSymbol',
    'newSymbol',
    'subscriptionPriceMinorUnits',
    'rightsAccountId',
    'exercisedQuantity',
    'paymentMinorUnits',
    'allotmentAt',
    'renouncedQuantity',
    'renouncedProceedsMinorUnits',
    'validationStatus',
    'evidenceKind',
    'history',
];
const HISTORY_KEYS = ['action', 'at', 'by', 'note'];
const STORED_TYPES = ['split', 'dividend', 'bonus', 'rights', 'merger', 'spin-off', 'delisting', 'symbol-change'];
const APPLICABLE_TYPES = ['split', 'dividend', 'bonus'];
const SOURCE_KINDS = ['provider', 'exchange', 'issuer', 'user-supplied', 'other'];
const VALIDATION_STATUSES = ['pending', 'valid', 'ambiguous', 'invalid'];
const EVIDENCE_KINDS = ['verified', 'caller-assumption'];
const AUDIT_ACTIONS = ['created', 'confirmed', 'marked-ambiguous', 'marked-invalid'];
const ALLOWED_TRANSITIONS = {
    pending: { valid: 'confirmed', ambiguous: 'marked-ambiguous', invalid: 'marked-invalid' },
    ambiguous: { valid: 'confirmed', invalid: 'marked-invalid' },
    valid: { ambiguous: 'marked-ambiguous', invalid: 'marked-invalid' },
    invalid: {},
};
const MINOR_UNIT_TOLERANCE_PAISE = 1e-6;

function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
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
    return value;
}

function optionalNonEmptyString(value, label) {
    return value === undefined ? undefined : requireNonEmptyString(value, label);
}

function rejectUnknownKeys(value, allowed, label) {
    const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
    if (unknown.length > 0) {
        throw new Error(`${label} has unknown field(s): ${unknown.sort().join(', ')}.`);
    }
}

/**
 * Provenance of one record's evidence, from its source alone.
 * `verified` is necessary but not sufficient for a fully verified
 * record: a record is fully verified only when this is `verified`
 * AND `validationStatus` is `valid` (see
 * `corporateActionEvidenceLabel`).
 */
export function deriveEvidenceKind(sourceKind, sourceEvidenceId) {
    if (
        (sourceKind === 'provider' || sourceKind === 'exchange' || sourceKind === 'issuer')
        && sourceEvidenceId.trim().length > 0
    ) {
        return 'verified';
    }
    return 'caller-assumption';
}

/**
 * The label an output may carry for one record. A record is labelled
 * `verified` only when its evidence is externally sourced AND it has
 * passed validation; a caller-assumption record is always labelled
 * as such when it is applied; anything not yet confirmed is labelled
 * pending validation and is never applied.
 */
export function corporateActionEvidenceLabel(record) {
    if (record.validationStatus !== 'valid') return 'pending-validation';
    return record.evidenceKind;
}

/**
 * Content fingerprint of one record's evidence, excluding its id and
 * its recording timestamps: two records with the same event, the
 * same recording time and the same fingerprint are the same evidence
 * recorded twice; two records with the same event and the same
 * recording time but different fingerprints are an ambiguous
 * correction with no principled winner.
 */
export function corporateActionFingerprint(record) {
    return JSON.stringify([
        record.eventId,
        record.instrumentId,
        record.type,
        record.effectiveAt,
        record.sourceKind,
        record.sourceEvidenceId,
        record.factor ?? null,
        record.amountPerShareMinorUnits ?? null,
        record.previousSymbol ?? null,
        record.newSymbol ?? null,
        record.subscriptionPriceMinorUnits ?? null,
        record.rightsAccountId ?? null,
        record.exercisedQuantity ?? null,
        record.paymentMinorUnits ?? null,
        record.allotmentAt ?? null,
        record.renouncedQuantity ?? null,
        record.renouncedProceedsMinorUnits ?? null,
    ]);
}

function transitionForAction(from, action) {
    if (action === 'created') return null;
    const allowed = ALLOWED_TRANSITIONS[from] ?? {};
    for (const [to, mapped] of Object.entries(allowed)) {
        if (mapped === action) return to;
    }
    return null;
}

function validateCorporateActionHistory(history, recordedAt, status) {
    if (!Array.isArray(history) || history.length === 0) {
        throw new Error(
            'Stored corporate action history must be a non-empty array starting with created.',
        );
    }
    const normalized = history.map((entry, index) => {
        if (!isRecord(entry)) {
            throw new Error(`Stored corporate action history entry ${String(index)} must be an object.`);
        }
        rejectUnknownKeys(entry, HISTORY_KEYS, `Stored corporate action history entry ${String(index)}`);
        const at = requireCanonicalTimestampString(
            entry.at,
            `Stored corporate action history entry ${String(index)} at`,
        );
        const by = requireNonEmptyString(
            entry.by,
            `Stored corporate action history entry ${String(index)} by`,
        );
        if (!AUDIT_ACTIONS.includes(entry.action)) {
            throw new Error(
                `Stored corporate action history entry ${String(index)} action must be one of created, confirmed, marked-ambiguous, marked-invalid.`,
            );
        }
        const note = entry.note === undefined ? undefined : optionalNonEmptyString(entry.note, `Stored corporate action history entry ${String(index)} note`);
        if (entry.note !== undefined && typeof entry.note !== 'string') {
            throw new Error(`Stored corporate action history entry ${String(index)} note must be a string.`);
        }
        return {
            action: entry.action,
            at,
            by,
            ...(note === undefined ? {} : { note }),
        };
    });
    let running = 'pending';
    let previousAt = null;
    for (let index = 0; index < normalized.length; index += 1) {
        const entry = normalized[index];
        if (previousAt !== null && entry.at < previousAt) {
            throw new Error('Stored corporate action history entries must not go backwards in time.');
        }
        previousAt = entry.at;
        if (index === 0) {
            if (entry.action !== 'created' || entry.at !== recordedAt) {
                throw new Error('Stored corporate action history must start with created at recordedAt.');
            }
        } else {
            const next = transitionForAction(running, entry.action);
            if (next === null) {
                throw new Error(
                    `Stored corporate action history entry ${String(index)} action ${entry.action} is not a legal transition from ${running}.`,
                );
            }
            running = next;
        }
    }
    if (running !== status) {
        throw new Error(
            `Stored corporate action history ends in ${running} but validationStatus is ${status}.`,
        );
    }
    return normalized;
}

const RIGHTS_FIELDS = [
    'subscriptionPriceMinorUnits', 'rightsAccountId', 'exercisedQuantity',
    'paymentMinorUnits', 'allotmentAt', 'renouncedQuantity',
    'renouncedProceedsMinorUnits',
];

function rejectRightsFields(value, type) {
    if (RIGHTS_FIELDS.some((field) => value[field] !== undefined)) {
        throw new Error(
            `Stored corporate action of type ${type} must not carry rights exercise fields: they belong to rights records only.`,
        );
    }
}

function rejectSymbolFields(value, type) {
    if (value.previousSymbol !== undefined || value.newSymbol !== undefined) {
        throw new Error(
            `Stored corporate action of type ${type} must not carry previousSymbol or newSymbol: symbol fields belong to symbol-change records only.`,
        );
    }
}

/**
 * How one stored record stands with respect to application,
 * mirroring `corporateActionApplicationState` in `@pfo/models`:
 * `applicable` (valid split/dividend/bonus),
 * `identity-continuity` (valid symbol-change: applied as identity
 * continuity, holdings keyed by instrument, never an unapplied
 * warning), `unapplied-unmodelled` (valid evidence whose
 * economics are not modelled — projections surface it explicitly
 * on the affected instrument, never throw the whole view away and
 * never silently omit it), or `not-valid` (never applied; the
 * evidence-set validator reports it).
 */
export function rightsEvidenceMissingFields(record) {
    if (record.type !== 'rights') return [];
    const missing = [];
    if (record.factor === undefined) missing.push('factor (entitlement per share held)');
    if (record.subscriptionPriceMinorUnits === undefined) missing.push('subscriptionPriceMinorUnits');
    if (record.rightsAccountId === undefined) missing.push('rightsAccountId');
    if (record.exercisedQuantity === undefined) missing.push('exercisedQuantity');
    if (record.paymentMinorUnits === undefined) missing.push('paymentMinorUnits');
    if (record.allotmentAt === undefined) missing.push('allotmentAt');
    return missing;
}

export function hasCompleteRightsEvidence(record) {
    return record.type === 'rights' && rightsEvidenceMissingFields(record).length === 0;
}

export function corporateActionApplicationState(record) {
    if (record.validationStatus !== 'valid') return 'not-valid';
    if (record.type === 'symbol-change') return 'identity-continuity';
    if (record.type === 'rights') {
        return hasCompleteRightsEvidence(record) ? 'applicable' : 'unapplied-unmodelled';
    }
    return APPLICABLE_TYPES.includes(record.type) ? 'applicable' : 'unapplied-unmodelled';
}

/** Why a valid record of this type is not applied, in operator language. */
export function unappliedCorporateActionReason(type) {
    if (type === 'symbol-change') {
        return 'a symbol change is applied as identity continuity (holdings are keyed by instrument), so it is never an unapplied action';
    }
    if (type === 'rights') {
        return 'rights economics require complete exercise evidence (entitlement factor, subscription price, account, exercised quantity, payment and allotment date; owner ruling 3A); this record is incomplete, so it is shown explicitly unapplied and no value is invented';
    }
    return `the economics of a ${type} are not modelled, so no policy may apply it (CORP-006); the position is shown without this action until the owner decides how it is modelled`;
}

/** Validate and normalize one stored corporate-action evidence record. */
export function validateStoredCorporateAction(value) {
    if (!isRecord(value)) {
        throw new Error('Stored corporate action must be an object.');
    }
    rejectUnknownKeys(value, RECORD_KEYS, 'Stored corporate action');
    const id = requireNonEmptyString(value.id, 'Stored corporate action id');
    const eventId = requireNonEmptyString(value.eventId, 'Stored corporate action eventId');
    const instrumentId = requireNonEmptyString(
        value.instrumentId,
        'Stored corporate action instrumentId',
    );
    if (typeof value.type !== 'string' || !STORED_TYPES.includes(value.type)) {
        throw new Error(
            'Stored corporate action type must be one of split, dividend, bonus, rights, merger, spin-off, delisting, symbol-change.',
        );
    }
    const type = value.type;
    const effectiveAt = requireCanonicalTimestampString(
        value.effectiveAt,
        'Stored corporate action effectiveAt',
    );
    const availableAt = requireCanonicalTimestampString(
        value.availableAt,
        'Stored corporate action availableAt',
    );
    const recordedAt = requireCanonicalTimestampString(
        value.recordedAt,
        'Stored corporate action recordedAt',
    );
    if (availableAt > recordedAt) {
        throw new Error(
            'Stored corporate action availableAt must not be later than recordedAt: a record cannot be recorded before its evidenced availability.',
        );
    }
    if (typeof value.sourceKind !== 'string' || !SOURCE_KINDS.includes(value.sourceKind)) {
        throw new Error(
            'Stored corporate action sourceKind must be one of provider, exchange, issuer, user-supplied, other.',
        );
    }
    const sourceEvidenceId = requireNonEmptyString(
        value.sourceEvidenceId,
        'Stored corporate action sourceEvidenceId',
    );
    let factor;
    let amountPerShareMinorUnits;
    let previousSymbol;
    let newSymbol;
    let rightsFields = {};
    if (type === 'split') {
        if (
            typeof value.factor !== 'number'
            || !Number.isFinite(value.factor)
            || value.factor <= 0
            || value.factor === 1
        ) {
            throw new Error(
                'Stored corporate action of type split requires factor: a finite positive number, not 1.',
            );
        }
        if (value.amountPerShareMinorUnits !== undefined) {
            throw new Error(
                'Stored corporate action of type split must not carry amountPerShareMinorUnits.',
            );
        }
        rejectSymbolFields(value, type);
        rejectRightsFields(value, type);
        factor = value.factor;
    } else if (type === 'dividend') {
        if (
            typeof value.amountPerShareMinorUnits !== 'number'
            || !Number.isSafeInteger(value.amountPerShareMinorUnits)
            || value.amountPerShareMinorUnits <= 0
        ) {
            throw new Error(
                'Stored corporate action of type dividend requires amountPerShareMinorUnits: a positive integer number of paise.',
            );
        }
        if (value.factor !== undefined) {
            throw new Error('Stored corporate action of type dividend must not carry factor.');
        }
        rejectSymbolFields(value, type);
        rejectRightsFields(value, type);
        amountPerShareMinorUnits = value.amountPerShareMinorUnits;
    } else if (type === 'bonus') {
        // factor is additional shares per 1 held: 1 is a 1:1 bonus,
        // so unlike a split, factor 1 is allowed.
        if (
            typeof value.factor !== 'number'
            || !Number.isFinite(value.factor)
            || value.factor <= 0
        ) {
            throw new Error(
                'Stored corporate action of type bonus requires factor: additional shares per 1 share held, a finite positive number (1 for a 1:1 bonus).',
            );
        }
        if (value.amountPerShareMinorUnits !== undefined) {
            throw new Error(
                'Stored corporate action of type bonus must not carry amountPerShareMinorUnits.',
            );
        }
        rejectSymbolFields(value, type);
        rejectRightsFields(value, type);
        factor = value.factor;
    } else if (type === 'rights') {
        rejectSymbolFields(value, type);
        if (value.amountPerShareMinorUnits !== undefined) {
            throw new Error('Stored corporate action of type rights must not carry amountPerShareMinorUnits.');
        }
        if (value.factor !== undefined
            && (typeof value.factor !== 'number' || !Number.isFinite(value.factor) || value.factor <= 0)) {
            throw new Error('Stored corporate action of type rights factor must be entitlement shares per 1 held: a finite positive number.');
        }
        factor = value.factor;
        const intField = (field, min) => {
            const v = value[field];
            if (v !== undefined && (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min)) {
                throw new Error(`Stored corporate action of type rights ${field} must be an integer >= ${String(min)}.`);
            }
            return v;
        };
        rightsFields = {
            subscriptionPriceMinorUnits: intField('subscriptionPriceMinorUnits', 1),
            rightsAccountId: value.rightsAccountId === undefined
                ? undefined
                : requireNonEmptyString(value.rightsAccountId, 'Stored corporate action rightsAccountId'),
            exercisedQuantity: intField('exercisedQuantity', 0),
            paymentMinorUnits: intField('paymentMinorUnits', 0),
            allotmentAt: value.allotmentAt === undefined
                ? undefined
                : requireCanonicalTimestampString(value.allotmentAt, 'Stored corporate action allotmentAt'),
            renouncedQuantity: intField('renouncedQuantity', 0),
            renouncedProceedsMinorUnits: intField('renouncedProceedsMinorUnits', 0),
        };
        if (rightsFields.allotmentAt !== undefined && rightsFields.allotmentAt < effectiveAt) {
            throw new Error('Stored corporate action allotmentAt must not be earlier than effectiveAt.');
        }
        if ((rightsFields.renouncedQuantity === undefined)
            !== (rightsFields.renouncedProceedsMinorUnits === undefined)) {
            throw new Error('Stored corporate action of type rights renouncedQuantity and renouncedProceedsMinorUnits must be supplied together: renunciation proceeds count only when evidenced.');
        }
        if (rightsFields.renouncedQuantity === 0 && rightsFields.renouncedProceedsMinorUnits !== 0) {
            throw new Error('Stored corporate action of type rights renounced proceeds must be 0 when no entitlement was renounced.');
        }
        if (rightsFields.exercisedQuantity !== undefined
            && rightsFields.subscriptionPriceMinorUnits !== undefined
            && rightsFields.paymentMinorUnits !== undefined
            && rightsFields.exercisedQuantity * rightsFields.subscriptionPriceMinorUnits
                !== rightsFields.paymentMinorUnits) {
            throw new Error('Stored corporate action of type rights paymentMinorUnits must equal exercisedQuantity × subscriptionPriceMinorUnits exactly, in whole paise.');
        }
    } else if (type === 'symbol-change') {
        if (value.factor !== undefined || value.amountPerShareMinorUnits !== undefined) {
            throw new Error(
                'Stored corporate action of type symbol-change must not carry a numeric field: a symbol change has no modelled economics, so no factor or amount may be supplied.',
            );
        }
        rejectRightsFields(value, type);
        previousSymbol = requireNonEmptyString(
            value.previousSymbol,
            'Stored corporate action previousSymbol',
        );
        newSymbol = requireNonEmptyString(value.newSymbol, 'Stored corporate action newSymbol');
        if (previousSymbol === newSymbol) {
            throw new Error(
                'Stored corporate action of type symbol-change requires newSymbol to differ from previousSymbol.',
            );
        }
    } else if (value.factor !== undefined || value.amountPerShareMinorUnits !== undefined) {
        throw new Error(
            `Stored corporate action of type ${type} must not carry a numeric field: its economics are not modelled, so no factor or amount may be supplied.`,
        );
    } else {
        rejectSymbolFields(value, type);
        rejectRightsFields(value, type);
    }
    if (typeof value.validationStatus !== 'string' || !VALIDATION_STATUSES.includes(value.validationStatus)) {
        throw new Error(
            'Stored corporate action validationStatus must be one of pending, valid, ambiguous, invalid.',
        );
    }
    if (typeof value.evidenceKind !== 'string' || !EVIDENCE_KINDS.includes(value.evidenceKind)) {
        throw new Error('Stored corporate action evidenceKind must be verified or caller-assumption.');
    }
    const expectedKind = deriveEvidenceKind(value.sourceKind, value.sourceEvidenceId);
    if (value.evidenceKind !== expectedKind) {
        throw new Error(
            `Stored corporate action evidenceKind must be ${expectedKind} for its sourceKind and sourceEvidenceId.`,
        );
    }
    const history = validateCorporateActionHistory(value.history, recordedAt, value.validationStatus);
    return {
        id,
        eventId,
        instrumentId,
        type,
        effectiveAt,
        availableAt,
        recordedAt,
        sourceKind: value.sourceKind,
        sourceEvidenceId,
        ...(factor === undefined ? {} : { factor }),
        ...(amountPerShareMinorUnits === undefined ? {} : { amountPerShareMinorUnits }),
        ...(previousSymbol === undefined ? {} : { previousSymbol }),
        ...(newSymbol === undefined ? {} : { newSymbol }),
        ...Object.fromEntries(Object.entries(rightsFields).filter(([, v]) => v !== undefined)),
        validationStatus: value.validationStatus,
        evidenceKind: value.evidenceKind,
        history,
    };
}

/**
 * Create one stored corporate-action evidence record. Every record
 * starts `pending`: confirmation is a separate, audited transition.
 * Dates are canonical ISO-8601 UTC strings; `by` is the person or
 * process creating the record and is recorded in history.
 */
export function createStoredCorporateAction(input) {
    const id = requireNonEmptyString(input.id, 'Stored corporate action id');
    const eventId = requireNonEmptyString(input.eventId, 'Stored corporate action eventId');
    const instrumentId = requireNonEmptyString(
        input.instrumentId,
        'Stored corporate action instrumentId',
    );
    const by = requireNonEmptyString(input.by, 'Stored corporate action created by');
    const effectiveAt = requireCanonicalTimestampString(
        input.effectiveAt,
        'Stored corporate action effectiveAt',
    );
    const availableAt = requireCanonicalTimestampString(
        input.availableAt,
        'Stored corporate action availableAt',
    );
    const recordedAt = requireCanonicalTimestampString(
        input.recordedAt,
        'Stored corporate action recordedAt',
    );
    const record = {
        id,
        eventId,
        instrumentId,
        type: input.type,
        effectiveAt,
        availableAt,
        recordedAt,
        sourceKind: input.sourceKind,
        sourceEvidenceId: input.sourceEvidenceId,
        ...(input.factor === undefined ? {} : { factor: input.factor }),
        ...(input.amountPerShareMinorUnits === undefined
            ? {}
            : { amountPerShareMinorUnits: input.amountPerShareMinorUnits }),
        ...(input.previousSymbol === undefined
            ? {}
            : { previousSymbol: input.previousSymbol }),
        ...(input.newSymbol === undefined ? {} : { newSymbol: input.newSymbol }),
        ...Object.fromEntries(RIGHTS_FIELDS
            .filter((field) => input[field] !== undefined)
            .map((field) => [field, input[field]])),
        validationStatus: 'pending',
        evidenceKind: deriveEvidenceKind(input.sourceKind, input.sourceEvidenceId),
        history: [{ action: 'created', at: recordedAt, by }],
    };
    return validateStoredCorporateAction(record);
}

/**
 * Append one status transition to a record's audit history. The
 * record itself is never rewritten: a new record object is returned
 * with the transition appended. `invalid` is terminal.
 */
export function transitionStoredCorporateAction(record, options) {
    const normalized = validateStoredCorporateAction(record);
    const by = requireNonEmptyString(options.by, 'Stored corporate action transition by');
    const at = requireCanonicalTimestampString(options.at, 'Stored corporate action transition at');
    const action = (ALLOWED_TRANSITIONS[normalized.validationStatus] ?? {})[options.to];
    if (action === undefined) {
        throw new Error(
            `Stored corporate action cannot move from ${normalized.validationStatus} to ${options.to}.`,
        );
    }
    const last = normalized.history[normalized.history.length - 1];
    if (last !== undefined && at < last.at) {
        throw new Error(
            'Stored corporate action transition at must not be earlier than the last history entry.',
        );
    }
    const next = {
        ...normalized,
        validationStatus: options.to,
        history: [
            ...normalized.history,
            {
                action,
                at,
                by,
                ...(options.note === undefined ? {} : { note: options.note }),
            },
        ],
    };
    return validateStoredCorporateAction(next);
}

/**
 * Validate a stored corporate-action collection (the workspace
 * payload array): every record valid, ids unique, no exact
 * duplicate evidence. Throws on the first defect.
 */
export function validateStoredCorporateActionCollection(value) {
    if (!Array.isArray(value)) {
        throw new Error('Stored corporate action collection must be an array.');
    }
    const seenIds = new Set();
    const seenEvidence = new Set();
    for (let index = 0; index < value.length; index += 1) {
        let record;
        try {
            record = validateStoredCorporateAction(value[index]);
        } catch (error) {
            throw new Error(
                `Stored corporate action ${String(index)} is invalid: ${error instanceof Error ? error.message : String(error)}`,
                { cause: error },
            );
        }
        if (seenIds.has(record.id)) {
            throw new Error(
                `Stored corporate action collection contains duplicate evidence id "${record.id}".`,
            );
        }
        seenIds.add(record.id);
        const evidenceKey = JSON.stringify([
            corporateActionFingerprint(record),
            record.recordedAt,
            record.availableAt,
        ]);
        if (seenEvidence.has(evidenceKey)) {
            throw new Error(
                `Stored corporate action collection contains the same evidence twice for event "${record.eventId}" recorded at ${record.recordedAt}.`,
            );
        }
        seenEvidence.add(evidenceKey);
    }
    return value.map((raw) => validateStoredCorporateAction(raw));
}

/**
 * Append one record to a collection. Duplicate ids and exact
 * duplicate evidence are refused instead of stored twice —
 * re-importing the same evidence must not double-count its action.
 * Returns a new array; the input is never mutated.
 */
export function appendStoredCorporateAction(records, record) {
    validateStoredCorporateAction(record);
    const next = [...validateStoredCorporateActionCollection(records), record];
    return validateStoredCorporateActionCollection(next);
}

/**
 * Resolve one current version per event: among records sharing an
 * `eventId` the latest `recordedAt` wins, then the latest
 * `availableAt`. Two records tied on both timestamps with
 * differing content are an ambiguous correction — there is no
 * principled winner, so resolution throws fail-closed naming the
 * event instead of guessing.
 *
 * With `asOf`, only records recorded at or before that time are
 * visible (the decision-time projection: a correction recorded
 * after `asOf` does not exist yet for a decision at `asOf`); an
 * event with no visible version is absent from the result, not an
 * error.
 */
export function resolveCorporateActionEvents(records, options = {}) {
    const normalized = validateStoredCorporateActionCollection(records);
    if (options.asOf !== undefined) {
        requireCanonicalTimestampString(options.asOf, 'resolveCorporateActionEvents asOf');
    }
    const visible = options.asOf === undefined
        ? normalized
        : normalized.filter((record) => record.recordedAt <= options.asOf);
    const byEvent = new Map();
    for (const record of visible) {
        const group = byEvent.get(record.eventId) ?? [];
        group.push(record);
        byEvent.set(record.eventId, group);
    }
    const resolved = new Map();
    for (const [eventId, group] of byEvent) {
        const sorted = [...group].sort(
            (left, right) =>
                (left.recordedAt < right.recordedAt ? -1 : left.recordedAt > right.recordedAt ? 1 : 0)
                || (left.availableAt < right.availableAt ? -1 : left.availableAt > right.availableAt ? 1 : 0),
        );
        const latest = sorted[sorted.length - 1];
        const tied = sorted.filter(
            (candidate) =>
                candidate.recordedAt === latest.recordedAt
                && candidate.availableAt === latest.availableAt,
        );
        const fingerprints = new Set(tied.map((candidate) => corporateActionFingerprint(candidate)));
        if (fingerprints.size > 1) {
            throw new Error(
                `Corporate action event "${eventId}" has an ambiguous correction: ${String(tied.length)} records share recordedAt ${latest.recordedAt} and availableAt ${latest.availableAt} with differing content; no version can be chosen.`,
            );
        }
        resolved.set(eventId, latest);
    }
    return resolved;
}

/**
 * Adapt one stored corporate-action evidence record to a portfolio
 * projection input (Mission 9, S2), mirroring
 * `storedCorporateActionToLedgerAction` in `InvestmentLedgerAnalysis`.
 * A split maps to `{kind: 'split', ratio: factor}`; a bonus maps to
 * `{kind: 'bonus', ratio: factor}` (additional shares per 1 held,
 * applied as a zero-cost lot); a dividend maps to the dividend
 * credit input. Only a `valid` record may be applied; any other
 * status is refused, and a stored type that cannot be applied
 * (`rights`, `merger`, `spin-off`, `delisting`) fails closed
 * (CORP-006) naming the event instead of being approximated. A
 * symbol-change is not a portfolio action at all: it is applied as
 * identity continuity through the partition's `symbolChanges`.
 *
 * Unlike the canonical mapping, dates stay canonical ISO strings:
 * the dashboard mirror validates action dates as strings (its inputs
 * are JSON), so Date instances would be refused as invalid.
 *
 * The projection never rewrites transactions: actions restate lots or
 * credit dividend income in the projection only; the ledger stays
 * append-only.
 */
export function storedCorporateActionToPortfolioAction(record) {
    if (record.type === 'symbol-change') {
        throw new RangeError(
            `Corporate action event "${record.eventId}" of type symbol-change is applied as identity continuity `
            + '(holdings are keyed by instrument), not as a portfolio action.',
        );
    }
    if (record.type === 'rights' && !hasCompleteRightsEvidence(record)) {
        throw new RangeError(
            `Corporate action event "${record.eventId}" of type rights cannot be applied: complete exercise evidence is required (owner ruling 3A). Incomplete rights evidence stays explicitly unapplied.`,
        );
    }
    if (record.type !== 'rights' && !isApplicableCorporateActionType(record.type)) {
        throw new RangeError(
            `Corporate action event "${record.eventId}" of type ${record.type} cannot be applied to ledger holdings: `
            + 'its economics are not modelled, so no policy may apply it (CORP-006).',
        );
    }
    if (record.validationStatus !== 'valid') {
        throw new RangeError(
            `Corporate action event "${record.eventId}" cannot be applied while its validation status is ${record.validationStatus}: `
            + 'only valid evidence is applied; confirm the record first.',
        );
    }
    if (record.type === 'split' || record.type === 'bonus') {
        return {
            instrumentId: record.instrumentId,
            kind: record.type,
            ratio: record.factor,
            date: record.effectiveAt,
            recordedAt: record.recordedAt,
            eventId: record.eventId,
            evidenceId: record.id,
        };
    }
    if (record.type === 'rights') {
        return {
            instrumentId: record.instrumentId,
            kind: 'rights',
            ratio: record.factor,
            accountId: record.rightsAccountId,
            exercisedQuantity: record.exercisedQuantity,
            subscriptionPriceMinorUnits: record.subscriptionPriceMinorUnits,
            ...(record.renouncedQuantity === undefined ? {} : {
                renouncedQuantity: record.renouncedQuantity,
                renouncedProceedsMinorUnits: record.renouncedProceedsMinorUnits,
            }),
            recordDate: record.effectiveAt,
            date: record.allotmentAt,
            recordedAt: record.recordedAt,
            eventId: record.eventId,
            evidenceId: record.id,
        };
    }
    return {
        instrumentId: record.instrumentId,
        kind: 'dividend',
        amountPerShareMinorUnits: record.amountPerShareMinorUnits,
        date: record.effectiveAt,
        recordedAt: record.recordedAt,
        eventId: record.eventId,
        evidenceId: record.id,
    };
}

/**
 * Resolve stored corporate-action evidence for a portfolio analysis
 * at `asOf` (an ISO timestamp or Date), partitioned by application
 * state: one current version per event (latest `recordedAt` at or
 * before the as-of date wins, then the latest `availableAt`);
 * `valid` split/dividend/bonus records become projection `actions`
 * in timeline order; `valid` symbol-change records effective at or
 * before `asOf` become `symbolChanges` entries (identity
 * continuity applied — holdings keyed by instrument, never an
 * unapplied warning), sorted by effective date; `valid` records of
 * an unmodelled type (rights, merger, spin-off, delisting) become
 * `unapplied` entries the caller must surface on the affected
 * positions — confirming one no longer bricks the whole view, and
 * it is never silently omitted either. Mirrors
 * `partitionStoredCorporateActionsForAnalysis` in
 * `InvestmentLedgerAnalysis`. Records that are pending, ambiguous
 * or invalid are in no list; the evidence-set validator reports
 * them. An ambiguous correction still throws fail-closed (see
 * `resolveCorporateActionEvents`).
 */
export function partitionStoredCorporateActionsForPortfolio(records, asOf) {
    const asOfDate = asOf instanceof Date ? asOf : new Date(asOf);
    if (!Number.isFinite(asOfDate.getTime())) {
        throw new RangeError('Corporate-action resolution requires a valid as-of date.');
    }
    const asOfIso = asOfDate.toISOString();
    const resolved = resolveCorporateActionEvents(records, { asOf: asOfIso });
    const actions = [];
    const unapplied = [];
    const symbolChanges = [];
    for (const record of resolved.values()) {
        const state = corporateActionApplicationState(record);
        if (state === 'applicable') {
            actions.push(storedCorporateActionToPortfolioAction(record));
        } else if (state === 'identity-continuity') {
            if (record.effectiveAt <= asOfIso) {
                symbolChanges.push({
                    eventId: record.eventId,
                    evidenceId: record.id,
                    instrumentId: record.instrumentId,
                    effectiveAt: record.effectiveAt,
                    previousSymbol: record.previousSymbol,
                    newSymbol: record.newSymbol,
                });
            }
        } else if (state === 'unapplied-unmodelled') {
            unapplied.push({
                eventId: record.eventId,
                evidenceId: record.id,
                instrumentId: record.instrumentId,
                type: record.type,
                effectiveAt: record.effectiveAt,
                reason: unappliedCorporateActionReason(record.type),
            });
        }
    }
    actions.sort(
        (left, right) =>
            Date.parse(left.date) - Date.parse(right.date)
            || Date.parse(left.recordedAt) - Date.parse(right.recordedAt),
    );
    unapplied.sort(
        (left, right) =>
            (left.effectiveAt < right.effectiveAt ? -1 : left.effectiveAt > right.effectiveAt ? 1 : 0)
            || (left.eventId < right.eventId ? -1 : left.eventId > right.eventId ? 1 : 0),
    );
    symbolChanges.sort(
        (left, right) =>
            (left.effectiveAt < right.effectiveAt ? -1 : left.effectiveAt > right.effectiveAt ? 1 : 0)
            || (left.eventId < right.eventId ? -1 : left.eventId > right.eventId ? 1 : 0),
    );
    return { actions, unapplied, symbolChanges };
}

/**
 * The instrument's valid symbol-change history (Mission 10),
 * mirroring `instrumentSymbolHistory` in `@pfo/models`: resolved
 * events only (a correction supersedes the earlier record of the
 * same event; an ambiguous correction throws fail-closed via
 * `resolveCorporateActionEvents`), `valid` records for this
 * instrument only, sorted by `effectiveAt` then `eventId`, as
 * flattened `{eventId, evidenceId, instrumentId, effectiveAt,
 * previousSymbol, newSymbol}` entries. Holdings are unaffected:
 * they stay keyed by `instrumentId`.
 */
export function instrumentSymbolHistory(records, instrumentId) {
    requireNonEmptyString(instrumentId, 'instrumentSymbolHistory instrumentId');
    return [...resolveCorporateActionEvents(records).values()]
        .filter(
            (record) =>
                record.instrumentId === instrumentId
                && corporateActionApplicationState(record) === 'identity-continuity',
        )
        .sort(
            (left, right) =>
                (left.effectiveAt < right.effectiveAt ? -1 : left.effectiveAt > right.effectiveAt ? 1 : 0)
                || (left.eventId < right.eventId ? -1 : left.eventId > right.eventId ? 1 : 0),
        )
        .map((record) => ({
            eventId: record.eventId,
            evidenceId: record.id,
            instrumentId: record.instrumentId,
            effectiveAt: record.effectiveAt,
            previousSymbol: record.previousSymbol,
            newSymbol: record.newSymbol,
        }));
}

/**
 * The symbol in force for an instrument at `asOfISO` (Mission 10
 * identity continuity), mirroring `resolveInstrumentSymbolAsOf` in
 * `@pfo/models`. Only records recorded at or before `asOfISO` are
 * visible (resolved point-in-time, so a correction recorded later
 * does not rewrite an earlier as-of view), and only valid
 * symbol-changes effective at or before `asOfISO` count. The
 * latest `effectiveAt` wins; ties break by later `recordedAt`,
 * then `eventId` for determinism. Returns `{symbol, eventId,
 * effectiveAt}` for the change that set the symbol; with no such
 * change the symbol is `baseSymbol`, or `null` when no base symbol
 * is known, and the event fields are absent.
 */
export function resolveInstrumentSymbolAsOf(records, instrumentId, asOfISO, baseSymbol = undefined) {
    requireNonEmptyString(instrumentId, 'resolveInstrumentSymbolAsOf instrumentId');
    requireCanonicalTimestampString(asOfISO, 'resolveInstrumentSymbolAsOf asOf');
    if (baseSymbol !== undefined) {
        requireNonEmptyString(baseSymbol, 'resolveInstrumentSymbolAsOf baseSymbol');
    }
    const candidates = [...resolveCorporateActionEvents(records, { asOf: asOfISO }).values()]
        .filter(
            (record) =>
                record.instrumentId === instrumentId
                && corporateActionApplicationState(record) === 'identity-continuity'
                && record.effectiveAt <= asOfISO,
        )
        .sort(
            (left, right) =>
                (left.effectiveAt < right.effectiveAt ? -1 : left.effectiveAt > right.effectiveAt ? 1 : 0)
                || (left.recordedAt < right.recordedAt ? -1 : left.recordedAt > right.recordedAt ? 1 : 0)
                || (left.eventId < right.eventId ? -1 : left.eventId > right.eventId ? 1 : 0),
        );
    const latest = candidates[candidates.length - 1];
    if (latest === undefined) {
        return { symbol: baseSymbol ?? null };
    }
    return {
        symbol: latest.newSymbol,
        eventId: latest.eventId,
        effectiveAt: latest.effectiveAt,
    };
}

/**
 * Partition the stored evidence in browser storage into the
 * `{corporateActions, unappliedCorporateActions, symbolChanges}`
 * triple `analyzeInvestmentPortfolio` call sites resolve inline;
 * `symbolChanges` carries the identity-continuity entries for
 * symbol resolution as of a date.
 */
export function partitionedCorporateActions(asOf) {
    const { actions, unapplied, symbolChanges } = partitionStoredCorporateActionsForPortfolio(
        readStoredCorporateActions(),
        asOf,
    );
    return {
        corporateActions: actions,
        unappliedCorporateActions: unapplied,
        symbolChanges,
    };
}

/** One operator-language line per unapplied action in a partition list. */
export function unappliedCorporateActionListWarnings(unapplied) {
    return unapplied.map((entry) => {
        return `Unapplied corporate action: ${entry.type} event "${entry.eventId}" `
            + `for instrument "${entry.instrumentId}", effective ${entry.effectiveAt.slice(0, 10)} `
            + `— not applied because ${entry.reason}.`;
    });
}

/**
 * Operator-language warning lines for the unapplied corporate
 * actions flagged on portfolio positions, deduplicated by event:
 * one line per unapplied action naming the instrument, the
 * effective date and why it was not applied. Positions come from
 * `analyzeInvestmentPortfolio`; an action affecting several
 * accounts is named once with every affected account.
 */
export function unappliedCorporateActionWarnings(positions) {
    const byEvent = new Map();
    for (const position of positions) {
        for (const unapplied of position.unappliedCorporateActions ?? []) {
            const entry = byEvent.get(unapplied.eventId) ?? { unapplied, accounts: [] };
            entry.accounts.push(position.accountName);
            byEvent.set(unapplied.eventId, entry);
        }
    }
    return [...byEvent.values()].map(({ unapplied, accounts }) => {
        return `Unapplied corporate action: ${unapplied.type} event "${unapplied.eventId}" `
            + `for instrument "${unapplied.instrumentId}", effective ${unapplied.effectiveAt.slice(0, 10)}, `
            + `affecting ${accounts.join(', ')} — not applied because ${unapplied.reason}.`;
    });
}

/**
 * Operator-language warning lines for possible dividend
 * double-counts flagged on portfolio positions: a dividend
 * credited by a corporate action and a ledger Dividend transaction
 * of exactly the same whole-paise amount within the documented
 * window. Neither record is removed automatically.
 */
export function dividendDoubleCountWarnings(positions) {
    const lines = [];
    for (const position of positions) {
        for (const warning of position.possibleDividendDoubleCounts ?? []) {
            lines.push(
                `Possible dividend double-count: corporate action event "${warning.eventId}" `
                + `(effective ${warning.corporateActionDate.slice(0, 10)}) credited `
                + `₹${(warning.amountPaise / 100).toFixed(2)} to ${position.instrumentName} in ${position.accountName}, `
                + `and ledger Dividend transaction "${warning.transactionId}" dated ${warning.transactionDate.slice(0, 10)} `
                + 'records exactly the same amount. Both are included in dividend income; '
                + 'if they are the same payment, remove one — nothing was adjusted automatically.',
            );
        }
    }
    return lines;
}

/**
 * Non-throwing validation of an evidence set, mirroring the
 * backtesting set report: per-record defects (`malformed-evidence`,
 * `duplicate-evidence-id`, `duplicate-evidence`,
 * `ambiguous-correction`, `unknown-instrument`,
 * `future-dated-data`, `event-outside-window` — the last is a
 * warning only), plus counts. Nothing is adjusted; the summary
 * always says so.
 */
export function validateStoredCorporateActionSet(records, options = {}) {
    const asOf = options.asOf ?? new Date().toISOString();
    const defects = [];
    const validRecords = [];
    const seenIds = new Set();
    const seenEvidence = new Set();
    for (let index = 0; index < records.length; index += 1) {
        const raw = records[index];
        let record;
        try {
            record = validateStoredCorporateAction(raw);
        } catch (error) {
            const evidenceId = isRecord(raw) && typeof raw.id === 'string' ? raw.id : undefined;
            const eventId = isRecord(raw) && typeof raw.eventId === 'string' ? raw.eventId : undefined;
            defects.push({
                code: 'malformed-evidence',
                severity: 'error',
                message: `Record ${String(index)} is malformed: ${error instanceof Error ? error.message : String(error)}`,
                ...(evidenceId === undefined ? {} : { evidenceId }),
                ...(eventId === undefined ? {} : { eventId }),
            });
            continue;
        }
        if (seenIds.has(record.id)) {
            defects.push({
                code: 'duplicate-evidence-id',
                severity: 'error',
                message: `Evidence id "${record.id}" is used by more than one record.`,
                eventId: record.eventId,
                evidenceId: record.id,
                instrumentId: record.instrumentId,
            });
            continue;
        }
        seenIds.add(record.id);
        const evidenceKey = JSON.stringify([
            corporateActionFingerprint(record),
            record.recordedAt,
            record.availableAt,
        ]);
        if (seenEvidence.has(evidenceKey)) {
            defects.push({
                code: 'duplicate-evidence',
                severity: 'error',
                message: `Event "${record.eventId}" is recorded twice with identical evidence at ${record.recordedAt}; applying it twice would double-count the action.`,
                eventId: record.eventId,
                evidenceId: record.id,
                instrumentId: record.instrumentId,
                effectiveAt: record.effectiveAt,
            });
            continue;
        }
        seenEvidence.add(evidenceKey);
        if (
            options.knownInstrumentIds !== undefined
            && !options.knownInstrumentIds.includes(record.instrumentId)
        ) {
            defects.push({
                code: 'unknown-instrument',
                severity: 'error',
                message: `Event "${record.eventId}" references unknown instrument "${record.instrumentId}".`,
                eventId: record.eventId,
                evidenceId: record.id,
                instrumentId: record.instrumentId,
                effectiveAt: record.effectiveAt,
            });
        }
        if (record.recordedAt > asOf) {
            defects.push({
                code: 'future-dated-data',
                severity: 'error',
                message: `Event "${record.eventId}" was recorded at ${record.recordedAt}, after the reference time ${asOf}.`,
                eventId: record.eventId,
                evidenceId: record.id,
                instrumentId: record.instrumentId,
                effectiveAt: record.effectiveAt,
            });
        }
        if (options.window !== undefined) {
            if (
                record.effectiveAt < options.window.startAt
                || record.effectiveAt > options.window.endAt
            ) {
                defects.push({
                    code: 'event-outside-window',
                    severity: 'warning',
                    message: `Event "${record.eventId}" is effective at ${record.effectiveAt}, outside the window ${options.window.startAt} to ${options.window.endAt}; it cannot affect that window.`,
                    eventId: record.eventId,
                    evidenceId: record.id,
                    instrumentId: record.instrumentId,
                    effectiveAt: record.effectiveAt,
                });
            }
        }
        validRecords.push(record);
    }
    const byEvent = new Map();
    for (const record of validRecords) {
        const group = byEvent.get(record.eventId) ?? [];
        group.push(record);
        byEvent.set(record.eventId, group);
    }
    let supersededRecords = 0;
    const ambiguousEvents = [];
    for (const [eventId, group] of byEvent) {
        const sorted = [...group].sort(
            (left, right) =>
                (left.recordedAt < right.recordedAt ? -1 : left.recordedAt > right.recordedAt ? 1 : 0)
                || (left.availableAt < right.availableAt ? -1 : left.availableAt > right.availableAt ? 1 : 0),
        );
        supersededRecords += Math.max(0, sorted.length - 1);
        const latest = sorted[sorted.length - 1];
        if (latest === undefined) continue;
        const tied = sorted.filter(
            (candidate) =>
                candidate.recordedAt === latest.recordedAt
                && candidate.availableAt === latest.availableAt,
        );
        const fingerprints = new Set(tied.map((candidate) => corporateActionFingerprint(candidate)));
        if (fingerprints.size > 1) {
            ambiguousEvents.push(eventId);
            defects.push({
                code: 'ambiguous-correction',
                severity: 'error',
                message: `Event "${eventId}" has an ambiguous correction: ${String(tied.length)} records share recordedAt ${latest.recordedAt} and availableAt ${latest.availableAt} with differing content; no version can be chosen.`,
                eventId,
                instrumentId: latest.instrumentId,
                effectiveAt: latest.effectiveAt,
            });
        }
    }
    const valid = defects.every((defect) => defect.severity !== 'error');
    const summary = valid
        ? `Checked ${String(validRecords.length)} corporate-action evidence record(s) across ${String(byEvent.size)} event(s); no errors. Nothing was adjusted.`
        : `Checked ${String(validRecords.length)} corporate-action evidence record(s) across ${String(byEvent.size)} event(s); ${String(defects.filter((defect) => defect.severity === 'error').length)} error(s) found. Nothing was adjusted.`;
    return {
        valid,
        checkedAt: new Date().toISOString(),
        evidenceRecords: validRecords.length,
        distinctEvents: byEvent.size,
        supersededRecords,
        ambiguousEvents,
        defects,
        summary,
    };
}

/** Validate the corporate-action collection in a backup payload (v16). */
export function validateInvestmentCorporateActions(input) {
    if (!input || typeof input !== 'object') {
        throw new Error('Corporate-action collections are required.');
    }
    if (!Array.isArray(input.investmentCorporateActions)) {
        throw new Error('Corporate-action collection must be an array.');
    }
    return {
        investmentCorporateActions: validateStoredCorporateActionCollection(
            input.investmentCorporateActions,
        ),
    };
}

/**
 * Action-site representability guard for a split (Mission 9, S5).
 * `lots` are the open cost lots of one position, each
 * `{quantity, unitCost}` in rupees. Every restated quantity must
 * be a whole number of shares and every restated unit cost a whole
 * number of paise, both within 1e-6 — the same tolerance the
 * analytics engine applies. Returns `{ok, refusals}`; a refusal
 * names the residual so the operator sees what would be lost.
 * Nothing here mutates a lot; the caller refuses the action when
 * `ok` is false.
 */
export function checkSplitRepresentability(lots, factor) {
    const refusals = [];
    for (const lot of lots) {
        if (!(lot.quantity > 0)) continue;
        const restatedQuantity = lot.quantity * factor;
        const quantityResidual = restatedQuantity - Math.round(restatedQuantity);
        if (Math.abs(quantityResidual) > 1e-6) {
            refusals.push(
                `restated quantity ${String(restatedQuantity)} shares leaves a residual of ${String(quantityResidual)} shares`,
            );
        }
        const restatedUnitCostPaise = (lot.unitCost / factor) * 100;
        const paiseResidual = restatedUnitCostPaise - Math.round(restatedUnitCostPaise);
        if (Math.abs(paiseResidual) > MINOR_UNIT_TOLERANCE_PAISE) {
            refusals.push(
                `restated unit cost ₹${(lot.unitCost / factor).toFixed(2)} leaves a residual of ${String(paiseResidual)} paise`,
            );
        }
    }
    return { ok: refusals.length === 0, refusals };
}

/**
 * Action-site guard for a dividend credit (Mission 9, S5): the
 * credit `quantity x amountPerShareMinorUnits` must be a whole
 * number of paise within 1e-6, computed on the integer path, never
 * from a float total. Returns `{ok, creditPaise, residualPaise}`;
 * `creditPaise` is the rounded whole-paise credit when `ok`.
 */
export function checkDividendCredit(quantity, amountPerShareMinorUnits) {
    const creditPaise = quantity * amountPerShareMinorUnits;
    const residualPaise = creditPaise - Math.round(creditPaise);
    if (Math.abs(residualPaise) > MINOR_UNIT_TOLERANCE_PAISE) {
        return { ok: false, creditPaise: null, residualPaise };
    }
    return { ok: true, creditPaise: Math.round(creditPaise), residualPaise: 0 };
}

/** Whether a stored type may be applied to ledger holdings (split, dividend, bonus). */
export function isApplicableCorporateActionType(type) {
    return APPLICABLE_TYPES.includes(type);
}

// The storage namespace for the evidence collection. Named
// `_STORAGE_NAMESPACE` (not `_STORAGE_KEY`) so the secret scanner
// does not mistake the namespace string for a credential — the
// value is identical to the one the workspace module and app.js use.
export const CORPORATE_ACTIONS_STORAGE_NAMESPACE = 'pfo-os.investment-corporate-actions.v1';

/**
 * Read the stored corporate-action evidence from browser storage,
 * validated exactly as the workspace module reads it. Absent storage
 * reads as an empty collection; malformed or invalid stored evidence
 * throws fail-closed so a portfolio view never silently ignores
 * evidence it cannot validate — the caller renders the error.
 */
export function readStoredCorporateActions() {
    // The snapshot adapter also runs in Node (unit tests, CLI), where
    // there is no browser storage and therefore no stored evidence;
    // there, an empty collection is the honest answer, not a failure.
    if (typeof localStorage === 'undefined') return [];
    return validateInvestmentCorporateActions({
        investmentCorporateActions: sharedWorkspaceSnapshot()
            .read(CORPORATE_ACTIONS_STORAGE_NAMESPACE, []),
    }).investmentCorporateActions;
}

/**
 * Open cost lots for one instrument at an as-of date, by replaying
 * its purchases and sales in timeline order (FIFO consumption).
 * This is a preview-only replay of the FIFO handling in
 * `analyzeInvestmentPortfolio` (`investment-portfolio.js`): it
 * exists so the split guard can check every lot before the mirror
 * applies the action. The authoritative position computation stays
 * in the mirror; this helper only feeds the guard. Non-trade
 * transactions do not touch lots. Throws on a sale that exceeds
 * the open position, exactly as the mirror does.
 */
export function openLotsForInstrument(transactions, instrumentId, asOfDate) {
    const asOf = asOfDate instanceof Date ? asOfDate : new Date(asOfDate);
    if (!Number.isFinite(asOf.getTime())) {
        throw new Error('Corporate-action lot replay requires a valid as-of date.');
    }
    const events = transactions
        .filter((transaction) => transaction.instrumentId === instrumentId)
        .map((transaction, index) => ({
            transaction,
            index,
            date: new Date(transaction.date).getTime(),
            recordedAt: new Date(transaction.recordedAt).getTime(),
        }))
        .sort((a, b) => a.date - b.date || a.recordedAt - b.recordedAt || a.index - b.index);
    const lots = [];
    for (const { transaction } of events) {
        const date = new Date(transaction.date).getTime();
        const recordedAt = new Date(transaction.recordedAt).getTime();
        if (date > asOf.getTime() || recordedAt > asOf.getTime()) continue;
        if (transaction.type === 'Purchase') {
            lots.push({
                quantity: transaction.quantity,
                unitCost: transaction.unitPrice.amount,
            });
        } else if (transaction.type === 'Sale') {
            let remaining = transaction.quantity;
            for (const lot of lots) {
                if (remaining <= 0) break;
                const used = Math.min(lot.quantity, remaining);
                lot.quantity -= used;
                remaining -= used;
            }
            if (remaining > 1e-10) {
                throw new Error(
                    `Sale quantity exceeds the available FIFO position for instrument "${instrumentId}".`,
                );
            }
        }
    }
    return lots.filter((lot) => lot.quantity > 1e-10);
}
