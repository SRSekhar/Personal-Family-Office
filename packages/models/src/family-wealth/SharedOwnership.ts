/**
 * Shared (fractional) ownership, inter-family balances and illiquid
 * valuations for family wealth (Mission 10, Workstream F).
 *
 * Ownership is expressed in integer basis points (10000 = 100%). Shares
 * for one asset/liability must be unique per member, each 1..10000, and
 * sum to at most 10000. A sum below 10000 is only accepted when the
 * remainder is explicitly named (`residualOwnerLabel`, e.g. an external
 * co-owner) — an unnamed remainder is refused rather than silently
 * assigned to a member or dropped. A sum above 10000 is always refused:
 * ownership can never exceed the whole.
 *
 * All money is integer minor units (paise for INR). Allocation of a
 * value across shares uses the largest-remainder method so allocated
 * paise always sum exactly to the value; ties break deterministically
 * by owner id, with the named residual participating as its own owner.
 *
 * Inter-family balances (one member lends to another) are real for the
 * two members but net to zero for the family: consolidated family net
 * worth must exclude them, or the same money is counted twice.
 *
 * Illiquid assets (property and similar) must carry a valuation date,
 * named evidence (`valuationSource`) and an explicit uncertainty range
 * bracketing the recorded value. The range is disclosed, never used to
 * invent a different point value.
 */

import {
    requireOwnershipBasis,
    requireValuationBasis,
    type OwnershipBasis,
    type ValuationBasis,
} from './OwnershipBasis.js';

export const OWNERSHIP_TOTAL_BASIS_POINTS = 10000;
export const RESIDUAL_OWNER_ID = '__residual__';
export const CONSOLIDATED_FAMILY_WEALTH_RECORDS_VERSION = 1;

export interface OwnershipShare {
    readonly memberId: string;
    readonly basisPoints: number;
}

export interface ValuationUncertainty {
    readonly lowMinorUnits: number;
    readonly highMinorUnits: number;
}

export interface SharedAssetHolding {
    readonly id: string;
    readonly description: string;
    readonly assetClass: string;
    readonly valueMinorUnits: number;
    readonly ownershipBasis: OwnershipBasis;
    readonly valuationBasis: ValuationBasis;
    /** Named evidence for the value (statement, valuation report, or labelled estimate). */
    readonly valuationSource: string;
    readonly asOf: string;
    readonly recordedAt: string;
    readonly illiquid: boolean;
    /** Required when `illiquid` is true; must bracket `valueMinorUnits`. */
    readonly uncertainty?: ValuationUncertainty;
    readonly shares: readonly OwnershipShare[];
    /** Required exactly when shares sum below 10000; names who owns the remainder. */
    readonly residualOwnerLabel?: string;
}

export interface SharedLiability {
    readonly id: string;
    readonly description: string;
    readonly amountMinorUnits: number;
    readonly valuationBasis: ValuationBasis;
    readonly valuationSource: string;
    readonly asOf: string;
    readonly shares: readonly OwnershipShare[];
    readonly residualOwnerLabel?: string;
}

export interface InterFamilyBalance {
    readonly id: string;
    readonly lenderMemberId: string;
    readonly borrowerMemberId: string;
    readonly amountMinorUnits: number;
    readonly description: string;
    /** Named evidence (transfer record, written agreement, labelled note). */
    readonly evidence: string;
    readonly asOf: string;
}

export interface ConsolidatedFamilyWealthRecords {
    readonly version: typeof CONSOLIDATED_FAMILY_WEALTH_RECORDS_VERSION;
    readonly sharedAssets: readonly SharedAssetHolding[];
    readonly sharedLiabilities: readonly SharedLiability[];
    readonly interFamilyBalances: readonly InterFamilyBalance[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function rejectUnknownKeys(
    record: Record<string, unknown>,
    allowed: readonly string[],
    label: string,
): void {
    for (const key of Object.keys(record)) {
        if (!allowed.includes(key)) {
            throw new RangeError(
                `${label} has unknown field '${key}'; unknown fields are rejected rather than ignored.`,
            );
        }
    }
}

function requireText(value: unknown, label: string): string {
    if (typeof value !== 'string' || value['trim']().length === 0) {
        throw new RangeError(`${label} must be a non-empty string.`);
    }
    return value['trim']();
}

function requireMinorUnits(value: unknown, label: string, allowZero: boolean): number {
    if (
        typeof value !== 'number' ||
        !Number.isSafeInteger(value) ||
        value < 0 ||
        (!allowZero && value === 0)
    ) {
        throw new RangeError(
            `${label} must be a ${allowZero ? 'non-negative' : 'positive'} integer in minor units.`,
        );
    }
    return value;
}

function requireIsoDate(value: unknown, label: string): string {
    const text = requireText(value, label);
    const parsed = new Date(text);
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString() !== text) {
        throw new RangeError(`${label} must be a canonical ISO-8601 timestamp.`);
    }
    return text;
}

export function validateOwnershipShares(
    shares: unknown,
    residualOwnerLabel: unknown,
    label: string,
): { shares: OwnershipShare[]; residualBasisPoints: number; residualOwnerLabel?: string } {
    if (!Array.isArray(shares) || shares.length === 0) {
        throw new RangeError(`${label} shares must be a non-empty array.`);
    }
    const seen = new Set<string>();
    const validated: OwnershipShare[] = [];
    let total = 0;
    for (const [index, share] of shares.entries()) {
        if (!isRecord(share)) {
            throw new RangeError(`${label} shares[${String(index)}] must be an object.`);
        }
        rejectUnknownKeys(share, ['memberId', 'basisPoints'], `${label} shares[${String(index)}]`);
        const memberId = requireText(share['memberId'], `${label} shares[${String(index)}].memberId`);
        if (memberId === RESIDUAL_OWNER_ID) {
            throw new RangeError(`${label} shares[${String(index)}].memberId is reserved.`);
        }
        if (seen.has(memberId)) {
            throw new RangeError(`${label} has duplicate shares for member '${memberId}'.`);
        }
        seen.add(memberId);
        const basisPoints = share['basisPoints'];
        if (
            typeof basisPoints !== 'number' ||
            !Number.isSafeInteger(basisPoints) ||
            basisPoints < 1 ||
            basisPoints > OWNERSHIP_TOTAL_BASIS_POINTS
        ) {
            throw new RangeError(
                `${label} shares[${String(index)}].basisPoints must be an integer from 1 through 10000.`,
            );
        }
        total += basisPoints;
        validated.push({ memberId, basisPoints });
    }
    if (total > OWNERSHIP_TOTAL_BASIS_POINTS) {
        throw new RangeError(
            `${label} shares sum to ${String(total)} basis points, above 10000; ownership cannot exceed the whole.`,
        );
    }
    const residualBasisPoints = OWNERSHIP_TOTAL_BASIS_POINTS - total;
    if (residualBasisPoints > 0) {
        const labelText = requireText(
            residualOwnerLabel,
            `${label} residualOwnerLabel (shares sum to ${String(total)} of 10000; the remainder must be named)`,
        );
        return { shares: validated, residualBasisPoints, residualOwnerLabel: labelText };
    }
    if (residualOwnerLabel !== undefined) {
        throw new RangeError(
            `${label} residualOwnerLabel must be absent when shares sum to 10000.`,
        );
    }
    return { shares: validated, residualBasisPoints: 0 };
}

/**
 * Allocate integer minor units across ownership shares (plus the named
 * residual, when present) by largest remainder. Allocations always sum
 * exactly to `valueMinorUnits`.
 */
export function allocateByOwnershipShares(
    valueMinorUnits: number,
    shares: readonly OwnershipShare[],
    residualBasisPoints: number,
): ReadonlyMap<string, number> {
    requireMinorUnits(valueMinorUnits, 'Allocated value', true);
    const owners = [
        ...shares.map((share) => ({ id: share['memberId'], basisPoints: share['basisPoints'] })),
        ...(residualBasisPoints > 0
            ? [{ id: RESIDUAL_OWNER_ID, basisPoints: residualBasisPoints }]
            : []),
    ];
    const totalBasisPoints = owners.reduce((sum, owner) => sum + owner.basisPoints, 0);
    if (totalBasisPoints !== OWNERSHIP_TOTAL_BASIS_POINTS) {
        throw new RangeError('Ownership shares plus residual must sum to 10000 basis points.');
    }
    const parts = owners.map((owner) => {
        const exact = valueMinorUnits * owner.basisPoints;
        if (!Number.isSafeInteger(exact)) {
            throw new RangeError('Allocated value exceeds the supported numeric range.');
        }
        return {
            id: owner.id,
            floor: Math.floor(exact / OWNERSHIP_TOTAL_BASIS_POINTS),
            remainder: exact % OWNERSHIP_TOTAL_BASIS_POINTS,
        };
    });
    let leftover = valueMinorUnits - parts.reduce((sum, part) => sum + part.floor, 0);
    const ranked = [...parts].sort(
        (a, b) => b.remainder - a.remainder || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
    for (const part of ranked) {
        if (leftover <= 0) {break;}
        part.floor += 1;
        leftover -= 1;
    }
    return new Map(parts.map((part) => [part.id, part.floor]));
}

export function validateSharedAssetHolding(value: unknown, label = 'Shared asset holding'): SharedAssetHolding {
    if (!isRecord(value)) {throw new RangeError(`${label} must be an object.`);}
    rejectUnknownKeys(
        value,
        [
            'id', 'description', 'assetClass', 'valueMinorUnits', 'ownershipBasis',
            'valuationBasis', 'valuationSource', 'asOf', 'recordedAt', 'illiquid',
            'uncertainty', 'shares', 'residualOwnerLabel',
        ],
        label,
    );
    const valueMinorUnits = requireMinorUnits(value['valueMinorUnits'], `${label} valueMinorUnits`, true);
    if (typeof value['illiquid'] !== 'boolean') {
        throw new RangeError(`${label} illiquid must be a boolean.`);
    }
    let uncertainty: ValuationUncertainty | undefined;
    if (value['uncertainty'] !== undefined) {
        const rawUncertainty: unknown = value['uncertainty'];
        if (!isRecord(rawUncertainty)) {
            throw new RangeError(`${label} uncertainty must be an object.`);
        }
        rejectUnknownKeys(rawUncertainty, ['lowMinorUnits', 'highMinorUnits'], `${label} uncertainty`);
        const low = requireMinorUnits(rawUncertainty['lowMinorUnits'], `${label} uncertainty.lowMinorUnits`, true);
        const high = requireMinorUnits(rawUncertainty['highMinorUnits'], `${label} uncertainty.highMinorUnits`, true);
        if (low > valueMinorUnits || high < valueMinorUnits) {
            throw new RangeError(
                `${label} uncertainty range must bracket the recorded value (${String(low)} <= ${String(valueMinorUnits)} <= ${String(high)}).`,
            );
        }
        uncertainty = { lowMinorUnits: low, highMinorUnits: high };
    }
    if (value['illiquid'] && uncertainty === undefined) {
        throw new RangeError(
            `${label} is illiquid and must carry an uncertainty range; an illiquid point value without disclosed uncertainty is refused.`,
        );
    }
    const asOf = requireIsoDate(value['asOf'], `${label} asOf`);
    const recordedAt = requireIsoDate(value['recordedAt'], `${label} recordedAt`);
    if (recordedAt < asOf) {
        throw new RangeError(`${label} cannot be recorded before its as-of date.`);
    }
    const { shares, residualOwnerLabel } = validateOwnershipShares(
        value['shares'],
        value['residualOwnerLabel'],
        label,
    );
    return {
        id: requireText(value['id'], `${label} id`),
        description: requireText(value['description'], `${label} description`),
        assetClass: requireText(value['assetClass'], `${label} assetClass`),
        valueMinorUnits,
        ownershipBasis: requireOwnershipBasis(value['ownershipBasis'], `${label} ownershipBasis`),
        valuationBasis: requireValuationBasis(value['valuationBasis'], `${label} valuationBasis`),
        valuationSource: requireText(value['valuationSource'], `${label} valuationSource`),
        asOf,
        recordedAt,
        illiquid: value['illiquid'],
        ...(uncertainty ? { uncertainty } : {}),
        shares,
        ...(residualOwnerLabel ? { residualOwnerLabel } : {}),
    };
}

export function validateSharedLiability(value: unknown, label = 'Shared liability'): SharedLiability {
    if (!isRecord(value)) {throw new RangeError(`${label} must be an object.`);}
    rejectUnknownKeys(
        value,
        ['id', 'description', 'amountMinorUnits', 'valuationBasis', 'valuationSource', 'asOf', 'shares', 'residualOwnerLabel'],
        label,
    );
    const { shares, residualOwnerLabel } = validateOwnershipShares(
        value['shares'],
        value['residualOwnerLabel'],
        label,
    );
    return {
        id: requireText(value['id'], `${label} id`),
        description: requireText(value['description'], `${label} description`),
        amountMinorUnits: requireMinorUnits(value['amountMinorUnits'], `${label} amountMinorUnits`, true),
        valuationBasis: requireValuationBasis(value['valuationBasis'], `${label} valuationBasis`),
        valuationSource: requireText(value['valuationSource'], `${label} valuationSource`),
        asOf: requireIsoDate(value['asOf'], `${label} asOf`),
        shares,
        ...(residualOwnerLabel ? { residualOwnerLabel } : {}),
    };
}

export function validateInterFamilyBalance(value: unknown, label = 'Inter-family balance'): InterFamilyBalance {
    if (!isRecord(value)) {throw new RangeError(`${label} must be an object.`);}
    rejectUnknownKeys(
        value,
        ['id', 'lenderMemberId', 'borrowerMemberId', 'amountMinorUnits', 'description', 'evidence', 'asOf'],
        label,
    );
    const lenderMemberId = requireText(value['lenderMemberId'], `${label} lenderMemberId`);
    const borrowerMemberId = requireText(value['borrowerMemberId'], `${label} borrowerMemberId`);
    if (lenderMemberId === borrowerMemberId) {
        throw new RangeError(`${label} lender and borrower must be different members.`);
    }
    return {
        id: requireText(value['id'], `${label} id`),
        lenderMemberId,
        borrowerMemberId,
        amountMinorUnits: requireMinorUnits(value['amountMinorUnits'], `${label} amountMinorUnits`, false),
        description: requireText(value['description'], `${label} description`),
        evidence: requireText(value['evidence'], `${label} evidence`),
        asOf: requireIsoDate(value['asOf'], `${label} asOf`),
    };
}

function validateCollection<T>(
    value: unknown,
    label: string,
    validate: (item: unknown, itemLabel: string) => T,
    idOf: (item: T) => string,
): T[] {
    if (!Array.isArray(value)) {throw new RangeError(`${label} must be an array.`);}
    const seen = new Set<string>();
    return value['map']((item, index) => {
        const validated = validate(item, `${label}[${String(index)}]`);
        const id = idOf(validated);
        if (seen.has(id)) {throw new RangeError(`${label} has duplicate id '${id}'.`);}
        seen.add(id);
        return validated;
    });
}

/**
 * Strict backup/restore boundary for these records: unknown fields,
 * unknown versions and invalid records are refused by name; a valid
 * payload round-trips byte-stable through JSON.
 */
export function parseConsolidatedFamilyWealthRecords(value: unknown): ConsolidatedFamilyWealthRecords {
    if (!isRecord(value)) {
        throw new RangeError('Consolidated family wealth records must be an object.');
    }
    rejectUnknownKeys(
        value,
        ['version', 'sharedAssets', 'sharedLiabilities', 'interFamilyBalances'],
        'Consolidated family wealth records',
    );
    if (value['version'] !== CONSOLIDATED_FAMILY_WEALTH_RECORDS_VERSION) {
        throw new RangeError(
            `Consolidated family wealth records version must be ${String(CONSOLIDATED_FAMILY_WEALTH_RECORDS_VERSION)}; got ${JSON.stringify(value['version'])}.`,
        );
    }
    return {
        version: CONSOLIDATED_FAMILY_WEALTH_RECORDS_VERSION,
        sharedAssets: validateCollection(value['sharedAssets'], 'sharedAssets', validateSharedAssetHolding, (a) => a.id),
        sharedLiabilities: validateCollection(value['sharedLiabilities'], 'sharedLiabilities', validateSharedLiability, (l) => l.id),
        interFamilyBalances: validateCollection(value['interFamilyBalances'], 'interFamilyBalances', validateInterFamilyBalance, (b) => b.id),
    };
}

export function serializeConsolidatedFamilyWealthRecords(
    records: ConsolidatedFamilyWealthRecords,
): ConsolidatedFamilyWealthRecords {
    // Re-validate on the way out so a backup can never carry a record
    // that restore would refuse.
    return parseConsolidatedFamilyWealthRecords(JSON.parse(JSON.stringify(records)) as unknown);
}
