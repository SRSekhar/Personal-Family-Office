/**
 * PPF / NPS account record (WP30-07, owner ruling B).
 *
 * The account card supplements the existing `ManualAssetHolding`
 * (which carries the recorded balance, valuation basis, and source
 * note) with the two things it does not carry: a contribution
 * history and a statement-as-of date. The balance is never
 * duplicated into this record and never adjusted by it:
 * contributions do not auto-adjust the recorded balance (no
 * interest crediting is invented), and a contributions-vs-balance
 * difference is shown as arithmetic only, labelled as such.
 *
 * Out of scope by ruling, and absent from these types by design:
 * contribution limits, maturity/extension, withdrawal, annuity,
 * tier, and tax logic of any kind. No statutory rate, limit, or
 * freshness threshold appears anywhere in this module; statement
 * age is displayed for the owner to judge.
 *
 * Existing holdings validate unchanged: this record is a sibling,
 * and an absent record means "not recorded", never a default.
 */

import { requireValuationBasis, type ValuationBasis } from './OwnershipBasis.js';
import { requireCalendarDate } from './SmallcaseBasket.js';

export const MAX_PPF_NPS_CONTRIBUTIONS = 1000;

/** Scheme label as recorded by the owner; carries no rule logic. */
export type PpfNpsSchemeLabel = 'ppf' | 'nps';

export interface PpfNpsContribution {
    readonly id: string;
    /** Calendar date (YYYY-MM-DD) the owner recorded. */
    readonly date: string;
    /** Integer paise; explicit zero is honoured, absence is refused. */
    readonly amountPaise: number;
    readonly sourceNote: string;
}

export interface PpfNpsAccountRecord {
    readonly id: string;
    readonly schemeLabel: PpfNpsSchemeLabel;
    /** The `ManualAssetHolding` carrying balance/basis/source. */
    readonly linkedHoldingId: string;
    /** Statement date (YYYY-MM-DD), or `null` = as-of not recorded. */
    readonly statementAsOf: string | null;
    readonly contributions: readonly PpfNpsContribution[];
}

/** The slice of the linked holding the card reads; never mutated. */
export interface PpfNpsLinkedHolding {
    readonly id: string;
    readonly assetClass: string;
    readonly valueMinorUnits: number;
    readonly valuationBasis: ValuationBasis;
    readonly valuationSource: string;
}

export interface PpfNpsAccountCard {
    readonly recordId: string;
    readonly schemeLabel: PpfNpsSchemeLabel;
    readonly linkedHoldingId: string;
    /** Recorded balance from the linked holding, integer paise. */
    readonly balancePaise: number;
    /** Echoed from the holding; a manual estimate is never upgraded. */
    readonly valuationBasis: ValuationBasis;
    readonly valuationSource: string;
    readonly statementAsOf: string | null;
    /** `statementAsOf`, or the explicit "as-of not recorded" label. */
    readonly statementAsOfLabel: string;
    /**
     * Whole days from statement-as-of to the caller-supplied today,
     * or `null` when as-of is not recorded. No freshness threshold
     * or stale verdict is applied — the owner judges.
     */
    readonly statementAgeDays: number | null;
    readonly contributions: readonly PpfNpsContribution[];
    readonly contributionCount: number;
    readonly contributionsTotalPaise: number;
    /**
     * Balance minus recorded contributions. Arithmetic only: it is
     * not interest, growth, or a return, and contributions never
     * auto-adjust the recorded balance.
     */
    readonly balanceMinusContributionsPaise: number;
    readonly differenceNote: string;
}

const RECORD_KEYS = new Set([
    'id',
    'schemeLabel',
    'linkedHoldingId',
    'statementAsOf',
    'contributions',
]);
const CONTRIBUTION_KEYS = new Set(['id', 'date', 'amountPaise', 'sourceNote']);
const HOLDING_KEYS = new Set([
    'id',
    'assetClass',
    'valueMinorUnits',
    'valuationBasis',
    'valuationSource',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function rejectUnknownKeys(
    record: Record<string, unknown>,
    allowed: ReadonlySet<string>,
    label: string,
): void {
    for (const key of Object.keys(record)) {
        if (!allowed.has(key)) {
            throw new RangeError(
                `${label} has unknown field "${key}"; unknown fields are refused, never dropped.`,
            );
        }
    }
}

function requireText(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.trim() === '') {
        throw new RangeError(`${label} must be a non-empty string.`);
    }
    return value.trim();
}

function validateContribution(value: unknown, index: number): PpfNpsContribution {
    const label = `PPF/NPS contribution ${String(index)}`;
    if (!isRecord(value)) {
        throw new RangeError(`${label} must be an object.`);
    }
    rejectUnknownKeys(value, CONTRIBUTION_KEYS, label);
    const amountPaise = value['amountPaise'];
    if (typeof amountPaise !== 'number' || !Number.isSafeInteger(amountPaise) || amountPaise < 0) {
        throw new RangeError(
            `${label} amountPaise must be a non-negative integer paise amount; ` +
                'an explicit zero is honoured, a missing amount is refused.',
        );
    }
    return Object.freeze({
        id: requireText(value['id'], `${label} id`),
        date: requireCalendarDate(value['date'], `${label} date`),
        amountPaise,
        sourceNote: requireText(value['sourceNote'], `${label} sourceNote`),
    });
}

/** Validate untrusted account-record input fail-closed; frozen copy. */
export function validatePpfNpsAccountRecord(value: unknown): PpfNpsAccountRecord {
    if (!isRecord(value)) {
        throw new RangeError('A PPF/NPS account record must be an object.');
    }
    rejectUnknownKeys(value, RECORD_KEYS, 'PPF/NPS account record');
    const schemeLabel = value['schemeLabel'];
    if (schemeLabel !== 'ppf' && schemeLabel !== 'nps') {
        throw new RangeError(
            'PPF/NPS account record schemeLabel must be "ppf" or "nps"; it is never inferred.',
        );
    }
    if (!('statementAsOf' in value)) {
        throw new RangeError(
            'PPF/NPS account record must carry statementAsOf; not recorded is null, never absent.',
        );
    }
    const statementAsOf =
        value['statementAsOf'] === null
            ? null
            : requireCalendarDate(value['statementAsOf'], 'PPF/NPS statementAsOf');
    const raw = value['contributions'];
    if (!Array.isArray(raw)) {
        throw new RangeError('PPF/NPS account record contributions must be an array.');
    }
    if (raw.length > MAX_PPF_NPS_CONTRIBUTIONS) {
        throw new RangeError(
            `A PPF/NPS account record may carry at most ${String(MAX_PPF_NPS_CONTRIBUTIONS)} contributions.`,
        );
    }
    const contributions = raw.map((entry, index) => validateContribution(entry, index));
    const seen = new Set<string>();
    for (const contribution of contributions) {
        if (seen.has(contribution.id)) {
            throw new RangeError(`PPF/NPS contribution id "${contribution.id}" is duplicated.`);
        }
        seen.add(contribution.id);
    }
    return Object.freeze({
        id: requireText(value['id'], 'PPF/NPS account record id'),
        schemeLabel,
        linkedHoldingId: requireText(value['linkedHoldingId'], 'PPF/NPS linkedHoldingId'),
        statementAsOf,
        contributions: Object.freeze(contributions),
    });
}

function validateLinkedHolding(value: unknown, record: PpfNpsAccountRecord): PpfNpsLinkedHolding {
    if (!isRecord(value)) {
        throw new RangeError('The linked holding for a PPF/NPS account card must be an object.');
    }
    rejectUnknownKeys(value, HOLDING_KEYS, 'PPF/NPS linked holding');
    const id = requireText(value['id'], 'PPF/NPS linked holding id');
    if (id !== record.linkedHoldingId) {
        throw new RangeError(
            `Linked holding "${id}" does not match the account record's linkedHoldingId ` +
                `"${record.linkedHoldingId}"; a card is never built over a different holding.`,
        );
    }
    const assetClass = requireText(value['assetClass'], 'PPF/NPS linked holding assetClass');
    if (assetClass !== record.schemeLabel) {
        throw new RangeError(
            `Linked holding asset class "${assetClass}" does not match scheme label ` +
                `"${record.schemeLabel}"; the scheme is never relabelled.`,
        );
    }
    const valueMinorUnits = value['valueMinorUnits'];
    if (
        typeof valueMinorUnits !== 'number' ||
        !Number.isSafeInteger(valueMinorUnits) ||
        valueMinorUnits < 0
    ) {
        throw new RangeError(
            'PPF/NPS linked holding valueMinorUnits must be a non-negative integer.',
        );
    }
    return Object.freeze({
        id,
        assetClass,
        valueMinorUnits,
        valuationBasis: requireValuationBasis(
            value['valuationBasis'],
            'PPF/NPS linked holding valuationBasis',
        ),
        valuationSource: requireText(
            value['valuationSource'],
            'PPF/NPS linked holding valuationSource',
        ),
    });
}

function calendarDayNumber(date: string): number {
    const [year, month, day] = date.split('-').map(Number);
    return Math.round(Date.UTC(year ?? 0, (month ?? 1) - 1, day ?? 1) / 86_400_000);
}

/**
 * Build the account card from a record, its linked holding, and a
 * caller-supplied today (YYYY-MM-DD; the module reads no clock).
 * A statement dated after today is refused rather than aged
 * negatively.
 */
export function summarizePpfNpsAccount(
    recordValue: unknown,
    holdingValue: unknown,
    todayValue: unknown,
): PpfNpsAccountCard {
    const record = validatePpfNpsAccountRecord(recordValue);
    const holding = validateLinkedHolding(holdingValue, record);
    const today = requireCalendarDate(todayValue, 'PPF/NPS account card today');
    let statementAgeDays: number | null = null;
    if (record.statementAsOf !== null) {
        statementAgeDays = calendarDayNumber(today) - calendarDayNumber(record.statementAsOf);
        if (statementAgeDays < 0) {
            throw new RangeError(
                `Statement-as-of ${record.statementAsOf} is after today ${today}; ` +
                    'a future-dated statement is refused, not aged negatively.',
            );
        }
    }
    const contributionsTotalPaise = record.contributions.reduce(
        (sum, contribution) => sum + contribution.amountPaise,
        0,
    );
    if (!Number.isSafeInteger(contributionsTotalPaise)) {
        throw new RangeError('PPF/NPS contributions total exceeds the supported numeric range.');
    }
    return Object.freeze({
        recordId: record.id,
        schemeLabel: record.schemeLabel,
        linkedHoldingId: record.linkedHoldingId,
        balancePaise: holding.valueMinorUnits,
        valuationBasis: holding.valuationBasis,
        valuationSource: holding.valuationSource,
        statementAsOf: record.statementAsOf,
        statementAsOfLabel: record.statementAsOf ?? 'as-of not recorded',
        statementAgeDays,
        contributions: record.contributions,
        contributionCount: record.contributions.length,
        contributionsTotalPaise,
        balanceMinusContributionsPaise: holding.valueMinorUnits - contributionsTotalPaise,
        differenceNote:
            'Arithmetic only (recorded balance minus recorded contributions). ' +
            'It is not interest, growth, or a return, and contributions never ' +
            'auto-adjust the recorded balance.',
    });
}
