/**
 * Stored corporate-action evidence (Mission 9, workstream C).
 *
 * ONE stored record type, unified on the backtesting
 * `CorporateActionEvidence` contract
 * (`packages/backtesting/src/contracts.ts:112-178`): one record is one
 * piece of evidence about one corporate action, never an adjustment
 * applied to a price. The action itself is identified by `eventId`:
 * a retroactive correction is a further record with the same
 * `eventId` and a later `recordedAt`; the earlier record is
 * preserved, never rewritten.
 *
 * The ledger adopts the backtesting rules wholesale:
 * - `availableAt` is REQUIRED — evidence without a knowability time
 *   cannot be placed point-in-time, so it is rejected, never
 *   inferred. `availableAt <= recordedAt`.
 * - Per-type numerics: a split requires `factor` (finite, positive,
 *   not 1); a bonus requires `factor` as additional shares per 1
 *   share held (finite, positive; 1 is allowed for a 1:1 bonus); a
 *   dividend requires `amountPerShareMinorUnits` (integer paise);
 *   any other numeric field for any type is rejected. `merger` /
 *   `spin-off` / `delisting` carry no numeric field and no policy
 *   may "apply" them — they fail closed (CORP-006). `rights`
 *   (owner ruling 3A, 2026-12-19) is applicable only with complete
 *   exercise evidence: entitlement `factor`, subscription price,
 *   account, exercised quantity, payment equal to exercised ×
 *   price, and allotment date. Incomplete rights evidence stays
 *   explicitly unapplied; lapsed entitlement carries no invented
 *   value and renounced proceeds count only when evidenced.
 *   `symbol-change` records the previous and new trading symbols
 *   with the same evidence and review discipline. Since Mission 10
 *   a confirmed symbol-change is identity continuity: holdings stay
 *   keyed by `instrumentId` (continuity is inherent — nothing is
 *   renamed or re-keyed), and only the symbol displayed for an
 *   instrument resolves as-of a date (`resolveInstrumentSymbolAsOf`
 *   / `instrumentSymbolHistory`). It is therefore neither applied
 *   to quantities nor surfaced as unapplied.
 * - Bonus cost basis (Mission 10) is the owner-confirmed rule
 *   (ruling 2A, 2026-12-19), not an invented market value: applying
 *   a bonus adds a zero-cost lot for the additional shares, so total
 *   cost basis is unchanged and average cost per share dilutes. A
 *   fractional bonus entitlement is refused by the analytics
 *   projection, never rounded.
 * - `validationStatus` is stored, not recomputed-only. `pending` is
 *   the initial state for an imported candidate; `valid` means the
 *   evidence set passed validation at confirmation time;
 *   `ambiguous` means the record participates in an ambiguous event;
 *   `invalid` means a defect was found and the record is never
 *   applied. Status changes are append-only audited in `history[]`.
 * - `evidenceKind` records provenance. `verified` only when
 *   `sourceKind` is `provider` | `exchange` | `issuer` and a
 *   `sourceEvidenceId` is present; anything `user-supplied` |
 *   `other`, or hand-created without external evidence, is
 *   `caller-assumption`. A record is fully verified only when
 *   `evidenceKind` is `verified` AND `validationStatus` is `valid`:
 *   applying a caller-assumption record is allowed, but every output
 *   that uses it must label it.
 *
 * The workspace payload stores the records as a plain array
 * (`investmentCorporateActions`); there is no envelope object. The
 * per-record validator wires into the dashboard backup validator
 * (`apps/dashboard/backup.js`); the evidence-set validator reports
 * every defect in one pass so an operator can see a malformed
 * record, an ambiguous correction, an unknown instrument and a
 * duplicate in one place instead of fixing them one throw at a
 * time. Nothing here adjusts a price, a holding quantity or cash:
 * application lives in the analytics engine
 * (`packages/analytics/src/InvestmentLedgerAnalysis.ts`), which
 * restates lots in the projection only — the ledger stays
 * append-only.
 */

/** Corporate-action types that may be stored as evidence. */
export type StoredCorporateActionType =
    | 'split'
    | 'dividend'
    | 'bonus'
    | 'rights'
    | 'merger'
    | 'spin-off'
    | 'delisting'
    | 'symbol-change';

export type CorporateActionValidationStatus =
    | 'pending'
    | 'valid'
    | 'ambiguous'
    | 'invalid';

export type CorporateActionEvidenceKind = 'verified' | 'caller-assumption';

export type CorporateActionAuditAction =
    | 'created'
    | 'confirmed'
    | 'marked-ambiguous'
    | 'marked-invalid';

export interface CorporateActionAuditEntry {
    /** Canonical ISO-8601 UTC timestamp of the action. */
    readonly at: string;
    /** Person or process that took the action. */
    readonly by: string;
    readonly action: CorporateActionAuditAction;
    readonly note?: string;
}

/**
 * One stored corporate-action evidence record: the backtesting
 * `CorporateActionEvidence` fields verbatim, plus the two
 * ledger-lifecycle fields and the append-only audit history.
 */
export interface StoredCorporateAction {
    /** Unique id of this evidence record (a correction has a different id, the same `eventId`). */
    readonly id: string;
    /** Identity of the corporate action itself; corrections share it. */
    readonly eventId: string;
    readonly instrumentId: string;
    readonly type: StoredCorporateActionType;
    /** ISO; ex-date / effective date. */
    readonly effectiveAt: string;
    /** ISO; REQUIRED, never inferred. */
    readonly availableAt: string;
    /** ISO; availableAt <= recordedAt. */
    readonly recordedAt: string;
    readonly sourceKind: 'provider' | 'exchange' | 'issuer' | 'user-supplied' | 'other';
    readonly sourceEvidenceId: string;
    /**
     * Split: new shares per old share (finite, positive, != 1).
     * Bonus: additional shares per 1 share held (finite, positive;
     * 1 allowed for a 1:1 bonus).
     */
    readonly factor?: number;
    /** Dividend only: evidenced dividend per share, in integer paise. */
    readonly amountPerShareMinorUnits?: number;
    /** Symbol-change only: trading symbol before the change. */
    readonly previousSymbol?: string;
    /** Symbol-change only: trading symbol after the change; must differ from `previousSymbol`. */
    readonly newSymbol?: string;
    /** Rights only: subscription price per share, integer paise. */
    readonly subscriptionPriceMinorUnits?: number;
    /** Rights only: account that exercised/renounced. */
    readonly rightsAccountId?: string;
    /** Rights only: whole shares subscribed. */
    readonly exercisedQuantity?: number;
    /** Rights only: total payment, integer paise = exercised × price. */
    readonly paymentMinorUnits?: number;
    /** Rights only: ISO allotment/payment-evidence date; new lot date. */
    readonly allotmentAt?: string;
    /** Rights only: whole entitlement shares renounced. */
    readonly renouncedQuantity?: number;
    /** Rights only: evidenced renunciation proceeds, integer paise. */
    readonly renouncedProceedsMinorUnits?: number;
    readonly validationStatus: CorporateActionValidationStatus;
    readonly evidenceKind: CorporateActionEvidenceKind;
    /** Append-only audit history; first entry is always `created`. */
    readonly history: readonly CorporateActionAuditEntry[];
}

export type CorporateActionDefectCode =
    | 'malformed-evidence'
    | 'duplicate-evidence-id'
    | 'duplicate-evidence'
    | 'ambiguous-correction'
    | 'unknown-instrument'
    | 'future-dated-data'
    | 'event-outside-window';

export type CorporateActionDefectSeverity = 'error' | 'warning';

export interface CorporateActionDefect {
    readonly code: CorporateActionDefectCode;
    readonly severity: CorporateActionDefectSeverity;
    /** Human-readable reason. No defect is ever reported without one. */
    readonly message: string;
    readonly eventId?: string;
    readonly evidenceId?: string;
    readonly instrumentId?: string;
    readonly effectiveAt?: string;
    readonly detail?: string;
}

export interface StoredCorporateActionSetValidationOptions {
    /**
     * Reference time for future-dated checks. Must be a canonical UTC
     * ISO-8601 timestamp when supplied; defaults to now.
     */
    readonly asOf?: string;
    /** Instruments the evidence is expected to refer to; other instruments are reported unknown. */
    readonly knownInstrumentIds?: readonly string[];
    /** Window the events are expected to fall in; events effective outside it are warnings. */
    readonly window?: {
        readonly startAt: string;
        readonly endAt: string;
    };
}

export interface StoredCorporateActionSetValidationReport {
    /** True when the report contains no `error` defect. Warnings do not affect it. */
    readonly valid: boolean;
    readonly checkedAt: string;
    readonly evidenceRecords: number;
    readonly distinctEvents: number;
    /** Records superseded by a later correction of the same event. */
    readonly supersededRecords: number;
    /** Event ids with an ambiguous correction (tied timestamps, differing content). */
    readonly ambiguousEvents: readonly string[];
    readonly defects: readonly CorporateActionDefect[];
    /** One-line human summary; always states that nothing was adjusted. */
    readonly summary: string;
}

const STORED_TYPES: ReadonlySet<string> = new Set([
    'split',
    'dividend',
    'bonus',
    'rights',
    'merger',
    'spin-off',
    'delisting',
    'symbol-change',
]);

/**
 * Types that may be applied to ledger holdings. `symbol-change` is
 * identity continuity, not an application; the remaining stored
 * types fail closed on application (CORP-006).
 */
export const APPLICABLE_CORPORATE_ACTION_TYPES: ReadonlySet<StoredCorporateActionType> = new Set([
    'split',
    'dividend',
    'bonus',
]);

const SOURCE_KINDS: ReadonlySet<string> = new Set([
    'provider',
    'exchange',
    'issuer',
    'user-supplied',
    'other',
]);

const VALIDATION_STATUSES: ReadonlySet<string> = new Set([
    'pending',
    'valid',
    'ambiguous',
    'invalid',
]);

const EVIDENCE_KINDS: ReadonlySet<string> = new Set(['verified', 'caller-assumption']);

const AUDIT_ACTIONS: ReadonlySet<string> = new Set([
    'created',
    'confirmed',
    'marked-ambiguous',
    'marked-invalid',
]);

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

const HISTORY_KEYS = ['at', 'by', 'action', 'note'];

/** Status transitions. `invalid` is terminal; every other move is audited. */
const ALLOWED_TRANSITIONS: Readonly<Record<
    CorporateActionValidationStatus,
    Readonly<Partial<Record<CorporateActionValidationStatus, CorporateActionAuditAction>>>
>> = {
    pending: {
        valid: 'confirmed',
        ambiguous: 'marked-ambiguous',
        invalid: 'marked-invalid',
    },
    ambiguous: {
        valid: 'confirmed',
        invalid: 'marked-invalid',
    },
    valid: {
        ambiguous: 'marked-ambiguous',
        invalid: 'marked-invalid',
    },
    invalid: {},
};

/**
 * Provenance of one record's evidence, from its source alone.
 * `verified` here is necessary but not sufficient for a fully
 * verified record: a record is fully verified only when this is
 * `verified` AND `validationStatus` is `valid` (see
 * `corporateActionEvidenceLabel`).
 */
export function deriveEvidenceKind(
    sourceKind: StoredCorporateAction['sourceKind'],
    sourceEvidenceId: string,
): CorporateActionEvidenceKind {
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
 * passed validation; a caller-assumption record is always labelled as
 * such when it is applied; anything not yet confirmed is labelled
 * pending validation and is never applied.
 */
export function corporateActionEvidenceLabel(
    record: StoredCorporateAction,
): 'verified' | 'caller-assumption' | 'pending-validation' {
    if (record.validationStatus !== 'valid') {
        return 'pending-validation';
    }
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
export function corporateActionFingerprint(record: StoredCorporateAction): string {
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

const RIGHTS_FIELDS = [
    'subscriptionPriceMinorUnits', 'rightsAccountId', 'exercisedQuantity',
    'paymentMinorUnits', 'allotmentAt', 'renouncedQuantity',
    'renouncedProceedsMinorUnits',
] as const;

function rejectRightsFields(
    value: Record<string, unknown>,
    type: StoredCorporateActionType,
): void {
    if (RIGHTS_FIELDS.some((field) => value[field] !== undefined)) {
        throw new RangeError(
            `Stored corporate action of type ${type} must not carry rights exercise fields: they belong to rights records only.`,
        );
    }
}

function rejectSymbolFields(
    value: Record<string, unknown>,
    type: StoredCorporateActionType,
): void {
    if (value['previousSymbol'] !== undefined || value['newSymbol'] !== undefined) {
        throw new RangeError(
            `Stored corporate action of type ${type} must not carry previousSymbol or newSymbol: symbol fields belong to symbol-change records only.`,
        );
    }
}

/**
 * How one stored record stands with respect to application.
 * `applicable` records are the only ones a projection may apply to
 * holdings. A `valid` symbol-change is `identity-continuity`
 * (Mission 10): holdings stay keyed by `instrumentId`, so nothing
 * is applied or renamed — only the displayed symbol resolves
 * as-of. A `valid` record of an unmodelled type is
 * `unapplied-unmodelled`: it is real, reviewed evidence whose
 * economics are not modelled, so projections must surface it as
 * explicitly unapplied on the affected instrument — never throw the
 * whole projection away, and never silently omit it. Anything not
 * `valid` is `not-valid` and is never applied or surfaced as
 * unapplied; the evidence-set validator reports it instead.
 */
/** Missing complete-evidence fields for a rights record (ruling 3A). */
export function rightsEvidenceMissingFields(record: StoredCorporateAction): string[] {
    if (record.type !== 'rights') {return [];}
    const missing: string[] = [];
    if (record.factor === undefined) {missing.push('factor (entitlement per share held)');}
    if (record.subscriptionPriceMinorUnits === undefined) {missing.push('subscriptionPriceMinorUnits');}
    if (record.rightsAccountId === undefined) {missing.push('rightsAccountId');}
    if (record.exercisedQuantity === undefined) {missing.push('exercisedQuantity');}
    if (record.paymentMinorUnits === undefined) {missing.push('paymentMinorUnits');}
    if (record.allotmentAt === undefined) {missing.push('allotmentAt');}
    return missing;
}

export function hasCompleteRightsEvidence(record: StoredCorporateAction): boolean {
    return record.type === 'rights' && rightsEvidenceMissingFields(record).length === 0;
}

export type CorporateActionApplicationState =
    | 'applicable'
    | 'identity-continuity'
    | 'unapplied-unmodelled'
    | 'not-valid';

export function corporateActionApplicationState(
    record: StoredCorporateAction,
): CorporateActionApplicationState {
    if (record.validationStatus !== 'valid') {
        return 'not-valid';
    }
    if (record.type === 'symbol-change') {
        return 'identity-continuity';
    }
    if (record.type === 'rights') {
        return hasCompleteRightsEvidence(record) ? 'applicable' : 'unapplied-unmodelled';
    }
    return APPLICABLE_CORPORATE_ACTION_TYPES.has(record.type)
        ? 'applicable'
        : 'unapplied-unmodelled';
}

/**
 * Why a valid record of this type is not applied to holdings, in
 * operator language. A symbol-change is not unapplied: it is
 * identity continuity, described here so callers never park it as
 * unapplied by mistake.
 */
export function unappliedCorporateActionReason(
    type: StoredCorporateActionType,
): string {
    if (type === 'symbol-change') {
        return 'a symbol change is identity continuity: holdings stay keyed by instrumentId and only the displayed symbol resolves as-of the effective date, so it is neither applied to quantities nor unapplied';
    }
    if (type === 'rights') {
        return 'rights economics require complete exercise evidence (entitlement factor, subscription price, account, exercised quantity, payment and allotment date; owner ruling 3A); this record is incomplete, so it is shown explicitly unapplied and no value is invented';
    }
    return `the economics of a ${type} are not modelled, so no policy may apply it (CORP-006); the position is shown without this action until the owner decides how it is modelled`;
}

export function validateStoredCorporateAction(value: unknown): void {
    if (!isRecord(value)) {
        throw new RangeError('Stored corporate action must be an object.');
    }
    const unknownKeys = Object.keys(value).filter((key) => !RECORD_KEYS.includes(key));
    if (unknownKeys.length > 0) {
        throw new RangeError(
            `Stored corporate action has unknown field(s): ${unknownKeys.sort().join(', ')}.`,
        );
    }
    requireNonEmptyString(value['id'], 'Stored corporate action id');
    requireNonEmptyString(value['eventId'], 'Stored corporate action eventId');
    requireNonEmptyString(value['instrumentId'], 'Stored corporate action instrumentId');
    if (typeof value['type'] !== 'string' || !STORED_TYPES.has(value['type'])) {
        throw new RangeError(
            'Stored corporate action type must be one of split, dividend, bonus, rights, merger, spin-off, delisting, symbol-change.',
        );
    }
    const type = value['type'] as StoredCorporateActionType;
    requireCanonicalTimestampString(value['effectiveAt'], 'Stored corporate action effectiveAt');
    requireCanonicalTimestampString(value['availableAt'], 'Stored corporate action availableAt');
    requireCanonicalTimestampString(value['recordedAt'], 'Stored corporate action recordedAt');
    if ((value['availableAt'] as string) > (value['recordedAt'] as string)) {
        throw new RangeError(
            'Stored corporate action availableAt must not be later than recordedAt: a record cannot be recorded before its evidenced availability.',
        );
    }
    if (typeof value['sourceKind'] !== 'string' || !SOURCE_KINDS.has(value['sourceKind'])) {
        throw new RangeError(
            'Stored corporate action sourceKind must be one of provider, exchange, issuer, user-supplied, other.',
        );
    }
    requireNonEmptyString(value['sourceEvidenceId'], 'Stored corporate action sourceEvidenceId');
    if (type === 'split') {
        if (
            typeof value['factor'] !== 'number'
            || !Number.isFinite(value['factor'])
            || value['factor'] <= 0
            || value['factor'] === 1
        ) {
            throw new RangeError(
                'Stored corporate action of type split requires factor: a finite positive number, not 1.',
            );
        }
        if (value['amountPerShareMinorUnits'] !== undefined) {
            throw new RangeError(
                'Stored corporate action of type split must not carry amountPerShareMinorUnits.',
            );
        }
        rejectSymbolFields(value, type);
        rejectRightsFields(value, type);
    } else if (type === 'dividend') {
        if (
            typeof value['amountPerShareMinorUnits'] !== 'number'
            || !Number.isSafeInteger(value['amountPerShareMinorUnits'])
            || value['amountPerShareMinorUnits'] <= 0
        ) {
            throw new RangeError(
                'Stored corporate action of type dividend requires amountPerShareMinorUnits: a positive integer number of paise.',
            );
        }
        if (value['factor'] !== undefined) {
            throw new RangeError(
                'Stored corporate action of type dividend must not carry factor.',
            );
        }
        rejectSymbolFields(value, type);
        rejectRightsFields(value, type);
    } else if (type === 'bonus') {
        if (
            typeof value['factor'] !== 'number'
            || !Number.isFinite(value['factor'])
            || value['factor'] <= 0
        ) {
            throw new RangeError(
                'Stored corporate action of type bonus requires factor: additional shares per 1 share held, a finite positive number (1 for a 1:1 bonus).',
            );
        }
        if (value['amountPerShareMinorUnits'] !== undefined) {
            throw new RangeError(
                'Stored corporate action of type bonus must not carry amountPerShareMinorUnits.',
            );
        }
        rejectSymbolFields(value, type);
        rejectRightsFields(value, type);
    } else if (type === 'rights') {
        rejectSymbolFields(value, type);
        if (value['amountPerShareMinorUnits'] !== undefined) {
            throw new RangeError('Stored corporate action of type rights must not carry amountPerShareMinorUnits.');
        }
        if (value['factor'] !== undefined
            && (typeof value['factor'] !== 'number' || !Number.isFinite(value['factor']) || value['factor'] <= 0)) {
            throw new RangeError('Stored corporate action of type rights factor must be entitlement shares per 1 held: a finite positive number.');
        }
        const intField = (field: string, min: number): void => {
            const v = value[field];
            if (v !== undefined && (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min)) {
                throw new RangeError(`Stored corporate action of type rights ${field} must be an integer >= ${String(min)}.`);
            }
        };
        intField('subscriptionPriceMinorUnits', 1);
        intField('exercisedQuantity', 0);
        intField('paymentMinorUnits', 0);
        intField('renouncedQuantity', 0);
        intField('renouncedProceedsMinorUnits', 0);
        if (value['rightsAccountId'] !== undefined) {
            requireNonEmptyString(value['rightsAccountId'], 'Stored corporate action rightsAccountId');
        }
        if (value['allotmentAt'] !== undefined) {
            requireCanonicalTimestampString(value['allotmentAt'], 'Stored corporate action allotmentAt');
            if ((value['allotmentAt'] as string) < (value['effectiveAt'] as string)) {
                throw new RangeError('Stored corporate action allotmentAt must not be earlier than effectiveAt.');
            }
        }
        if ((value['renouncedQuantity'] === undefined) !== (value['renouncedProceedsMinorUnits'] === undefined)) {
            throw new RangeError('Stored corporate action of type rights renouncedQuantity and renouncedProceedsMinorUnits must be supplied together: renunciation proceeds count only when evidenced.');
        }
        if (value['renouncedQuantity'] === 0 && (value['renouncedProceedsMinorUnits'] as number) !== 0) {
            throw new RangeError('Stored corporate action of type rights renounced proceeds must be 0 when no entitlement was renounced.');
        }
        if (value['exercisedQuantity'] !== undefined
            && value['subscriptionPriceMinorUnits'] !== undefined
            && value['paymentMinorUnits'] !== undefined
            && (value['exercisedQuantity'] as number) * (value['subscriptionPriceMinorUnits'] as number)
                !== (value['paymentMinorUnits'] as number)) {
            throw new RangeError('Stored corporate action of type rights paymentMinorUnits must equal exercisedQuantity × subscriptionPriceMinorUnits exactly, in whole paise.');
        }
    } else if (type === 'symbol-change') {
        if (
            value['factor'] !== undefined
            || value['amountPerShareMinorUnits'] !== undefined
        ) {
            throw new RangeError(
                'Stored corporate action of type symbol-change must not carry a numeric field: a symbol change has no modelled economics, so no factor or amount may be supplied.',
            );
        }
        rejectRightsFields(value, type);
        requireNonEmptyString(
            value['previousSymbol'],
            'Stored corporate action previousSymbol',
        );
        requireNonEmptyString(value['newSymbol'], 'Stored corporate action newSymbol');
        if (value['previousSymbol'] === value['newSymbol']) {
            throw new RangeError(
                'Stored corporate action of type symbol-change requires newSymbol to differ from previousSymbol.',
            );
        }
    } else if (
        value['factor'] !== undefined
        || value['amountPerShareMinorUnits'] !== undefined
    ) {
        throw new RangeError(
            `Stored corporate action of type ${type} must not carry a numeric field: its economics are not modelled, so no factor or amount may be supplied.`,
        );
    } else {
        rejectSymbolFields(value, type);
        rejectRightsFields(value, type);
    }
    if (
        typeof value['validationStatus'] !== 'string'
        || !VALIDATION_STATUSES.has(value['validationStatus'])
    ) {
        throw new RangeError(
            'Stored corporate action validationStatus must be one of pending, valid, ambiguous, invalid.',
        );
    }
    if (typeof value['evidenceKind'] !== 'string' || !EVIDENCE_KINDS.has(value['evidenceKind'])) {
        throw new RangeError(
            'Stored corporate action evidenceKind must be verified or caller-assumption.',
        );
    }
    const expectedKind = deriveEvidenceKind(
        value['sourceKind'] as StoredCorporateAction['sourceKind'],
        value['sourceEvidenceId'] as string,
    );
    if (value['evidenceKind'] !== expectedKind) {
        throw new RangeError(
            `Stored corporate action evidenceKind must be ${expectedKind} for its sourceKind and sourceEvidenceId.`,
        );
    }
    validateCorporateActionHistory(
        value['history'],
        value['recordedAt'] as string,
        value['validationStatus'] as CorporateActionValidationStatus,
    );
}

function validateCorporateActionHistory(
    value: unknown,
    recordedAt: string,
    status: CorporateActionValidationStatus,
): void {
    if (!Array.isArray(value) || value.length === 0) {
        throw new RangeError(
            'Stored corporate action history must be a non-empty array starting with created.',
        );
    }
    let running: CorporateActionValidationStatus = 'pending';
    let previousAt: string | null = null;
    for (const [index, raw] of (value as readonly unknown[]).entries()) {
        if (!isRecord(raw)) {
            throw new RangeError(
                `Stored corporate action history entry ${String(index)} must be an object.`,
            );
        }
        const unknownKeys = Object.keys(raw).filter((key) => !HISTORY_KEYS.includes(key));
        if (unknownKeys.length > 0) {
            throw new RangeError(
                `Stored corporate action history entry ${String(index)} has unknown field(s): ${unknownKeys.sort().join(', ')}.`,
            );
        }
        requireCanonicalTimestampString(
            raw['at'],
            `Stored corporate action history entry ${String(index)} at`,
        );
        requireNonEmptyString(
            raw['by'],
            `Stored corporate action history entry ${String(index)} by`,
        );
        if (typeof raw['action'] !== 'string' || !AUDIT_ACTIONS.has(raw['action'])) {
            throw new RangeError(
                `Stored corporate action history entry ${String(index)} action must be one of created, confirmed, marked-ambiguous, marked-invalid.`,
            );
        }
        if (raw['note'] !== undefined && typeof raw['note'] !== 'string') {
            throw new RangeError(
                `Stored corporate action history entry ${String(index)} note must be a string.`,
            );
        }
        const at = raw['at'] as string;
        if (previousAt !== null && at < previousAt) {
            throw new RangeError(
                'Stored corporate action history entries must not go backwards in time.',
            );
        }
        previousAt = at;
        if (index === 0) {
            if (raw['action'] !== 'created' || at !== recordedAt) {
                throw new RangeError(
                    'Stored corporate action history must start with created at recordedAt.',
                );
            }
        } else {
            const action = raw['action'] as CorporateActionAuditAction;
            const next = transitionForAction(running, action);
            if (next === null) {
                throw new RangeError(
                    `Stored corporate action history entry ${String(index)} action ${action} is not a legal transition from ${running}.`,
                );
            }
            running = next;
        }
    }
    if (running !== status) {
        throw new RangeError(
            `Stored corporate action history ends in ${running} but validationStatus is ${status}.`,
        );
    }
}

function transitionForAction(
    from: CorporateActionValidationStatus,
    action: CorporateActionAuditAction,
): CorporateActionValidationStatus | null {
    if (action === 'created') {
        return null;
    }
    for (const [to, mapped] of Object.entries(ALLOWED_TRANSITIONS[from])) {
        if (mapped === action) {
            return to as CorporateActionValidationStatus;
        }
    }
    return null;
}

/**
 * Create one stored corporate-action evidence record. Every record
 * starts `pending`: confirmation is a separate, audited transition
 * that runs the evidence-set validation. `recordedAt` is server
 * time at creation; the caller supplies the evidence timestamps.
 */
export function createStoredCorporateAction(input: {
    readonly id: string;
    readonly eventId: string;
    readonly instrumentId: string;
    readonly type: StoredCorporateActionType;
    readonly effectiveAt: Date;
    readonly availableAt: Date;
    readonly recordedAt: Date;
    readonly sourceKind: StoredCorporateAction['sourceKind'];
    readonly sourceEvidenceId: string;
    readonly factor?: number;
    readonly amountPerShareMinorUnits?: number;
    /** Symbol-change only: trading symbol before the change. */
    readonly previousSymbol?: string;
    /** Symbol-change only: trading symbol after the change. */
    readonly newSymbol?: string;
    readonly subscriptionPriceMinorUnits?: number;
    readonly rightsAccountId?: string;
    readonly exercisedQuantity?: number;
    readonly paymentMinorUnits?: number;
    readonly allotmentAt?: Date;
    readonly renouncedQuantity?: number;
    readonly renouncedProceedsMinorUnits?: number;
    /** Person or process creating the record; recorded in history. */
    readonly by: string;
}): StoredCorporateAction {
    requireNonEmptyString(input.id, 'Stored corporate action id');
    requireNonEmptyString(input.eventId, 'Stored corporate action eventId');
    requireNonEmptyString(input.instrumentId, 'Stored corporate action instrumentId');
    requireNonEmptyString(input.by, 'Stored corporate action created by');
    for (const [key, label] of [
        ['effectiveAt', 'effectiveAt'],
        ['availableAt', 'availableAt'],
        ['recordedAt', 'recordedAt'],
    ] as const) {
        const date = input[key];
        if (!(date instanceof Date) || !Number.isFinite(date.getTime())) {
            throw new RangeError(`Stored corporate action ${label} must be a valid Date.`);
        }
    }
    const record: StoredCorporateAction = {
        id: input.id,
        eventId: input.eventId,
        instrumentId: input.instrumentId,
        type: input.type,
        effectiveAt: input.effectiveAt.toISOString(),
        availableAt: input.availableAt.toISOString(),
        recordedAt: input.recordedAt.toISOString(),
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
        ...(input.subscriptionPriceMinorUnits === undefined ? {} : { subscriptionPriceMinorUnits: input.subscriptionPriceMinorUnits }),
        ...(input.rightsAccountId === undefined ? {} : { rightsAccountId: input.rightsAccountId }),
        ...(input.exercisedQuantity === undefined ? {} : { exercisedQuantity: input.exercisedQuantity }),
        ...(input.paymentMinorUnits === undefined ? {} : { paymentMinorUnits: input.paymentMinorUnits }),
        ...(input.allotmentAt === undefined ? {} : { allotmentAt: input.allotmentAt.toISOString() }),
        ...(input.renouncedQuantity === undefined ? {} : { renouncedQuantity: input.renouncedQuantity }),
        ...(input.renouncedProceedsMinorUnits === undefined ? {} : { renouncedProceedsMinorUnits: input.renouncedProceedsMinorUnits }),
        validationStatus: 'pending',
        evidenceKind: deriveEvidenceKind(input.sourceKind, input.sourceEvidenceId),
        history: [
            {
                action: 'created',
                at: input.recordedAt.toISOString(),
                by: input.by,
            },
        ],
    };
    validateStoredCorporateAction(record);
    return record;
}

/**
 * Append one status transition to a record's audit history. The
 * record itself is never rewritten: a new record object is returned
 * with the transition appended. `invalid` is terminal.
 */
export function transitionStoredCorporateAction(
    record: StoredCorporateAction,
    options: {
        readonly to: CorporateActionValidationStatus;
        readonly by: string;
        readonly at: Date;
        readonly note?: string;
    },
): StoredCorporateAction {
    validateStoredCorporateAction(record);
    requireNonEmptyString(options.by, 'Stored corporate action transition by');
    if (!(options.at instanceof Date) || !Number.isFinite(options.at.getTime())) {
        throw new RangeError('Stored corporate action transition at must be a valid Date.');
    }
    const action = ALLOWED_TRANSITIONS[record.validationStatus][options.to];
    if (action === undefined) {
        throw new RangeError(
            `Stored corporate action cannot move from ${record.validationStatus} to ${options.to}.`,
        );
    }
    const at = options.at.toISOString();
    const last = record.history[record.history.length - 1];
    if (last !== undefined && at < last.at) {
        throw new RangeError(
            'Stored corporate action transition at must not be earlier than the last history entry.',
        );
    }
    const next: StoredCorporateAction = {
        ...record,
        validationStatus: options.to,
        history: [
            ...record.history,
            {
                action,
                at,
                by: options.by,
                ...(options.note === undefined ? {} : { note: options.note }),
            },
        ],
    };
    validateStoredCorporateAction(next);
    return next;
}

/**
 * Validate a stored corporate-action collection (the workspace
 * payload array): every record valid, ids unique, no exact
 * duplicate evidence. Throws on the first defect.
 */
export function validateStoredCorporateActionCollection(value: unknown): void {
    if (!Array.isArray(value)) {
        throw new RangeError('Stored corporate action collection must be an array.');
    }
    const seenIds = new Set<string>();
    const seenEvidence = new Set<string>();
    for (const [index, raw] of (value as readonly unknown[]).entries()) {
        try {
            validateStoredCorporateAction(raw);
        } catch (error) {
            throw new RangeError(
                `Stored corporate action ${String(index)} is invalid: ${error instanceof Error ? error.message : String(error)}`,
                { cause: error },
            );
        }
        const record = raw as StoredCorporateAction;
        if (seenIds.has(record.id)) {
            throw new RangeError(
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
            throw new RangeError(
                `Stored corporate action collection contains the same evidence twice for event "${record.eventId}" recorded at ${record.recordedAt}.`,
            );
        }
        seenEvidence.add(evidenceKey);
    }
}

/**
 * Append one record to a collection. Duplicate ids and exact
 * duplicate evidence are refused instead of stored twice —
 * re-importing the same evidence must not double-count its action.
 * Returns a new array; the input is never mutated.
 */
export function appendStoredCorporateAction(
    records: readonly StoredCorporateAction[],
    record: StoredCorporateAction,
): StoredCorporateAction[] {
    validateStoredCorporateAction(record);
    validateStoredCorporateActionCollection(records);
    const next = [...records, record];
    validateStoredCorporateActionCollection(next);
    return next;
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
export function resolveCorporateActionEvents(
    records: readonly StoredCorporateAction[],
    options: { readonly asOf?: string } = {},
): Map<string, StoredCorporateAction> {
    validateStoredCorporateActionCollection(records);
    if (options.asOf !== undefined) {
        requireCanonicalTimestampString(options.asOf, 'resolveCorporateActionEvents asOf');
    }
    const visible =
        options.asOf === undefined
            ? records
            : records.filter((record) => record.recordedAt <= (options.asOf as string));
    const byEvent = new Map<string, StoredCorporateAction[]>();
    for (const record of visible) {
        const group = byEvent.get(record.eventId) ?? [];
        group.push(record);
        byEvent.set(record.eventId, group);
    }
    const resolved = new Map<string, StoredCorporateAction>();
    for (const [eventId, group] of byEvent) {
        const sorted = [...group].sort(
            (left, right) =>
                left.recordedAt.localeCompare(right.recordedAt)
                || left.availableAt.localeCompare(right.availableAt),
        );
        const latest = sorted[sorted.length - 1];
        if (latest === undefined) {
            continue;
        }
        const tied = sorted.filter(
            (candidate) =>
                candidate.recordedAt === latest.recordedAt
                && candidate.availableAt === latest.availableAt,
        );
        const fingerprints = new Set(tied.map((candidate) => corporateActionFingerprint(candidate)));
        if (fingerprints.size > 1) {
            throw new RangeError(
                `Corporate action event "${eventId}" has an ambiguous correction: ${String(tied.length)} records share recordedAt ${latest.recordedAt} and availableAt ${latest.availableAt} with differing content; no version can be chosen.`,
            );
        }
        resolved.set(eventId, latest);
    }
    return resolved;
}

/**
 * Non-throwing reporting counterpart to the strict validators: inspects
 * a whole evidence set and returns a report listing every
 * inconsistency it can evidence, so an operator can see a malformed
 * record, an ambiguous correction, an unknown instrument and a
 * duplicate in one pass instead of fixing them one throw at a time.
 * It reports; it never repairs, restates or applies anything.
 */
export function validateStoredCorporateActionSet(
    records: readonly unknown[],
    options: StoredCorporateActionSetValidationOptions = {},
): StoredCorporateActionSetValidationReport {
    const asOf = options.asOf ?? new Date().toISOString();
    const defects: CorporateActionDefect[] = [];
    const validRecords: StoredCorporateAction[] = [];
    const seenIds = new Set<string>();
    const seenEvidence = new Set<string>();
    for (const [index, raw] of records.entries()) {
        try {
            validateStoredCorporateAction(raw);
        } catch (error) {
            const evidenceId = isRecord(raw) && typeof raw['id'] === 'string' ? raw['id'] : undefined;
            const eventId = isRecord(raw) && typeof raw['eventId'] === 'string' ? raw['eventId'] : undefined;
            defects.push({
                code: 'malformed-evidence',
                severity: 'error',
                message: `Record ${String(index)} is malformed: ${error instanceof Error ? error.message : String(error)}`,
                ...(evidenceId === undefined ? {} : { evidenceId }),
                ...(eventId === undefined ? {} : { eventId }),
            });
            continue;
        }
        const record = raw as StoredCorporateAction;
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
    const byEvent = new Map<string, StoredCorporateAction[]>();
    for (const record of validRecords) {
        const group = byEvent.get(record.eventId) ?? [];
        group.push(record);
        byEvent.set(record.eventId, group);
    }
    let supersededRecords = 0;
    const ambiguousEvents: string[] = [];
    for (const [eventId, group] of byEvent) {
        const sorted = [...group].sort(
            (left, right) =>
                left.recordedAt.localeCompare(right.recordedAt)
                || left.availableAt.localeCompare(right.availableAt),
        );
        supersededRecords += Math.max(0, sorted.length - 1);
        const latest = sorted[sorted.length - 1];
        if (latest === undefined) {
            continue;
        }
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

/**
 * One valid symbol-change in an instrument's history (Mission 10):
 * the resolved (correction-superseded) record, flattened for
 * display and continuity reporting.
 */
export interface InstrumentSymbolChange {
    readonly eventId: string;
    readonly evidenceId: string;
    readonly instrumentId: string;
    /** ISO effective date of the change. */
    readonly effectiveAt: string;
    readonly previousSymbol: string;
    readonly newSymbol: string;
}

/** Result of `resolveInstrumentSymbolAsOf`. */
export interface ResolvedInstrumentSymbol {
    /** Symbol in force at the as-of time, or `null` when unknown. */
    readonly symbol: string | null;
    /** Event that set the symbol; absent when `baseSymbol`/null stands. */
    readonly eventId?: string;
    /** Effective date of that event; absent with `eventId`. */
    readonly effectiveAt?: string;
}

function toInstrumentSymbolChange(record: StoredCorporateAction): InstrumentSymbolChange {
    return {
        eventId: record.eventId,
        evidenceId: record.id,
        instrumentId: record.instrumentId,
        effectiveAt: record.effectiveAt,
        previousSymbol: record.previousSymbol as string,
        newSymbol: record.newSymbol as string,
    };
}

function compareSymbolChanges(
    left: StoredCorporateAction,
    right: StoredCorporateAction,
): number {
    return left.effectiveAt.localeCompare(right.effectiveAt)
        || left.eventId.localeCompare(right.eventId);
}

/**
 * The instrument's valid symbol-change history (Mission 10):
 * resolved events only (a correction supersedes the earlier record
 * of the same event; an ambiguous correction throws fail-closed
 * via `resolveCorporateActionEvents`), `valid` records for this
 * instrument only, sorted by `effectiveAt` then `eventId`.
 * Holdings are unaffected: they stay keyed by `instrumentId`.
 */
export function instrumentSymbolHistory(
    records: readonly StoredCorporateAction[],
    instrumentId: string,
): InstrumentSymbolChange[] {
    requireNonEmptyString(instrumentId, 'instrumentSymbolHistory instrumentId');
    return [...resolveCorporateActionEvents(records).values()]
        .filter(
            (record) =>
                record.instrumentId === instrumentId
                && corporateActionApplicationState(record) === 'identity-continuity',
        )
        .sort(compareSymbolChanges)
        .map(toInstrumentSymbolChange);
}

/**
 * The symbol in force for an instrument at `asOfISO` (Mission 10
 * identity continuity). Only records recorded at or before
 * `asOfISO` are visible (resolved point-in-time, so a correction
 * recorded later does not rewrite an earlier as-of view), and only
 * valid symbol-changes effective at or before `asOfISO` count. The
 * latest `effectiveAt` wins; ties break by later `recordedAt`,
 * then `eventId` for determinism. With no such change the symbol
 * is `baseSymbol`, or `null` when no base symbol is known.
 */
export function resolveInstrumentSymbolAsOf(
    records: readonly StoredCorporateAction[],
    instrumentId: string,
    asOfISO: string,
    baseSymbol?: string,
): ResolvedInstrumentSymbol {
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
                left.effectiveAt.localeCompare(right.effectiveAt)
                || left.recordedAt.localeCompare(right.recordedAt)
                || left.eventId.localeCompare(right.eventId),
        );
    const latest = candidates[candidates.length - 1];
    if (latest === undefined) {
        return { symbol: baseSymbol ?? null };
    }
    return {
        symbol: latest.newSymbol as string,
        eventId: latest.eventId,
        effectiveAt: latest.effectiveAt,
    };
}

function requireNonEmptyString(value: unknown, label: string): void {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new RangeError(`${label} must be a non-empty string.`);
    }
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
