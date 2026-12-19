/**
 * Property and illiquid-asset registry (Mission 11, Workstream L).
 *
 * One strict record per illiquid asset: real-estate property, gold,
 * vehicles, private equity, or another caller-labelled illiquid asset.
 * The registry carries acquisition cost (purchase, registration and
 * other acquisition costs, each evidenced), capitalised improvements,
 * linked loan ids, dated rental/other income and expense events, a
 * valuation history (every valuation evidenced, dated, and carrying an
 * explicit uncertainty range that brackets the point value), optional
 * straight-line depreciation parameters, and an optional disposal.
 *
 * Compatibility with Mission 10 Workstream F (`SharedOwnership.ts`, in
 * the integration stack, not yet on this base): ownership uses the
 * identical shape — integer basis-point shares unique per member
 * summing to at most 10000, with a named `residualOwnerLabel` required
 * exactly when the sum is below 10000 — and the identical valuation
 * uncertainty shape `{ lowMinorUnits, highMinorUnits }`. When F lands,
 * the integrator should replace the local share validation/allocation
 * with F's `validateOwnershipShares`/`allocateByOwnershipShares`
 * rather than keep two implementations; the record shape needs no
 * change. A registry asset maps onto F's `SharedAssetHolding` by
 * taking its latest valuation (see IlliquidAssetAnalysis).
 *
 * No value is ever invented here: a valuation exists only where the
 * household recorded one with evidence. All money is integer minor
 * units (paise for INR). Depreciation parameters are an accounting
 * assumption supplied by the caller, labelled as such wherever a
 * depreciated book value is shown; they never alter a market value.
 */

import {
    requireOwnershipBasis,
    requireValuationBasis,
    type OwnershipBasis,
    type ValuationBasis,
} from './OwnershipBasis.js';

export const ILLIQUID_ASSET_REGISTRY_VERSION = 1;
export const ILLIQUID_OWNERSHIP_TOTAL_BASIS_POINTS = 10000;
export const ILLIQUID_RESIDUAL_OWNER_ID = '__residual__';

export const ILLIQUID_ASSET_KINDS = [
    'property',
    'gold',
    'vehicle',
    'private-equity',
    'other-illiquid',
] as const;
export type IlliquidAssetKind = (typeof ILLIQUID_ASSET_KINDS)[number];

export interface IlliquidOwnershipShare {
    readonly memberId: string;
    readonly basisPoints: number;
}

export interface IlliquidAcquisition {
    /** Canonical ISO-8601 timestamp of acquisition. */
    readonly date: string;
    readonly purchaseCostMinorUnits: number;
    readonly registrationCostMinorUnits: number;
    readonly otherAcquisitionCostMinorUnits: number;
    /** Named evidence (sale deed, invoice, contract note...). */
    readonly evidence: string;
}

export interface IlliquidImprovement {
    readonly id: string;
    readonly date: string;
    readonly amountMinorUnits: number;
    readonly description: string;
    readonly evidence: string;
    /** Capitalised improvements join cost basis; expensed ones do not. */
    readonly capitalised: boolean;
}

export interface IlliquidIncomeExpenseEvent {
    readonly id: string;
    readonly date: string;
    readonly kind: 'rental-income' | 'other-income' | 'expense';
    readonly amountMinorUnits: number;
    readonly description: string;
    readonly evidence: string;
}

export interface IlliquidValuation {
    readonly id: string;
    readonly asOf: string;
    readonly recordedAt: string;
    readonly valueMinorUnits: number;
    readonly valuationBasis: ValuationBasis;
    /** Named evidence (valuation report, assay, labelled estimate...). */
    readonly valuationSource: string;
    /** Required: illiquid point values are never carried without a range. */
    readonly uncertainty: {
        readonly lowMinorUnits: number;
        readonly highMinorUnits: number;
    };
}

export interface IlliquidDepreciation {
    readonly method: 'straight-line';
    readonly startDate: string;
    readonly usefulLifeYears: number;
    readonly salvageValueMinorUnits: number;
    /** Why these parameters were chosen; shown wherever book value appears. */
    readonly assumptionLabel: string;
}

export interface IlliquidDisposal {
    readonly date: string;
    readonly proceedsMinorUnits: number;
    readonly disposalCostMinorUnits: number;
    readonly evidence: string;
}

export interface IlliquidAsset {
    readonly id: string;
    readonly kind: IlliquidAssetKind;
    readonly name: string;
    readonly currency: string;
    /** Caller-supplied detail, e.g. property type or gold form. Never inferred. */
    readonly detailLabel?: string;
    /** Caller-supplied location label for property; descriptive only. */
    readonly locationLabel?: string;
    /** Descriptive quantity for gold/vehicles/PE units; never valued from it. */
    readonly quantityLabel?: string;
    readonly ownershipBasis: OwnershipBasis;
    readonly shares: readonly IlliquidOwnershipShare[];
    readonly residualOwnerLabel?: string;
    readonly acquisition: IlliquidAcquisition;
    readonly improvements: readonly IlliquidImprovement[];
    /** Ids of loans secured on / taken for this asset (family liabilities). */
    readonly linkedLoanIds: readonly string[];
    readonly incomeExpenseEvents: readonly IlliquidIncomeExpenseEvent[];
    readonly valuations: readonly IlliquidValuation[];
    readonly depreciation?: IlliquidDepreciation;
    readonly disposal?: IlliquidDisposal;
}

export interface IlliquidAssetRegistry {
    readonly version: typeof ILLIQUID_ASSET_REGISTRY_VERSION;
    readonly assets: readonly IlliquidAsset[];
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
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new RangeError(`${label} must be a non-empty string.`);
    }
    return value.trim();
}

function optionalText(value: unknown, label: string): string | undefined {
    return value === undefined ? undefined : requireText(value, label);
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

function validateShares(
    shares: unknown,
    residualOwnerLabel: unknown,
    label: string,
): { shares: IlliquidOwnershipShare[]; residualBasisPoints: number; residualOwnerLabel?: string } {
    if (!Array.isArray(shares) || shares.length === 0) {
        throw new RangeError(`${label} shares must be a non-empty array.`);
    }
    const seen = new Set<string>();
    const validated: IlliquidOwnershipShare[] = [];
    let total = 0;
    for (const [index, share] of shares.entries()) {
        const shareLabel = `${label} shares[${String(index)}]`;
        if (!isRecord(share)) {
            throw new RangeError(`${shareLabel} must be an object.`);
        }
        rejectUnknownKeys(share, ['memberId', 'basisPoints'], shareLabel);
        const memberId = requireText(share['memberId'], `${shareLabel}.memberId`);
        if (memberId === ILLIQUID_RESIDUAL_OWNER_ID) {
            throw new RangeError(`${shareLabel}.memberId is reserved.`);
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
            basisPoints > ILLIQUID_OWNERSHIP_TOTAL_BASIS_POINTS
        ) {
            throw new RangeError(
                `${shareLabel}.basisPoints must be an integer from 1 through 10000.`,
            );
        }
        total += basisPoints;
        validated.push({ memberId, basisPoints });
    }
    if (total > ILLIQUID_OWNERSHIP_TOTAL_BASIS_POINTS) {
        throw new RangeError(
            `${label} shares sum to ${String(total)} basis points, above 10000; ownership cannot exceed the whole.`,
        );
    }
    const residualBasisPoints = ILLIQUID_OWNERSHIP_TOTAL_BASIS_POINTS - total;
    if (residualBasisPoints > 0) {
        return {
            shares: validated,
            residualBasisPoints,
            residualOwnerLabel: requireText(
                residualOwnerLabel,
                `${label} residualOwnerLabel (shares sum to ${String(total)} of 10000; the remainder must be named)`,
            ),
        };
    }
    if (residualOwnerLabel !== undefined) {
        throw new RangeError(
            `${label} residualOwnerLabel must be absent when shares sum to 10000.`,
        );
    }
    return { shares: validated, residualBasisPoints: 0 };
}

/**
 * Allocate integer minor units across shares plus the named residual by
 * largest remainder, summing exactly. Mirrors Mission 10 F's
 * `allocateByOwnershipShares`; replace with it when F lands.
 */
export function allocateIlliquidByShares(
    valueMinorUnits: number,
    shares: readonly IlliquidOwnershipShare[],
    residualBasisPoints: number,
): ReadonlyMap<string, number> {
    requireMinorUnits(valueMinorUnits, 'Allocated value', true);
    const owners = [
        ...shares.map((share) => ({ id: share.memberId, basisPoints: share.basisPoints })),
        ...(residualBasisPoints > 0
            ? [{ id: ILLIQUID_RESIDUAL_OWNER_ID, basisPoints: residualBasisPoints }]
            : []),
    ];
    if (
        owners.reduce((sum, owner) => sum + owner.basisPoints, 0) !==
        ILLIQUID_OWNERSHIP_TOTAL_BASIS_POINTS
    ) {
        throw new RangeError('Ownership shares plus residual must sum to 10000 basis points.');
    }
    const parts = owners.map((owner) => {
        const exact = valueMinorUnits * owner.basisPoints;
        if (!Number.isSafeInteger(exact)) {
            throw new RangeError('Allocated value exceeds the supported numeric range.');
        }
        return {
            id: owner.id,
            floor: Math.floor(exact / ILLIQUID_OWNERSHIP_TOTAL_BASIS_POINTS),
            remainder: exact % ILLIQUID_OWNERSHIP_TOTAL_BASIS_POINTS,
        };
    });
    let leftover = valueMinorUnits - parts.reduce((sum, part) => sum + part.floor, 0);
    const ranked = [...parts].sort(
        (a, b) => b.remainder - a.remainder || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
    for (const part of ranked) {
        if (leftover <= 0) {
            break;
        }
        part.floor += 1;
        leftover -= 1;
    }
    return new Map(parts.map((part) => [part.id, part.floor]));
}

function validateCollection<T>(
    value: unknown,
    label: string,
    validate: (item: unknown, itemLabel: string) => T,
    idOf: (item: T) => string,
): T[] {
    if (!Array.isArray(value)) {
        throw new RangeError(`${label} must be an array.`);
    }
    const seen = new Set<string>();
    return value.map((item, index) => {
        const validated = validate(item, `${label}[${String(index)}]`);
        const id = idOf(validated);
        if (seen.has(id)) {
            throw new RangeError(`${label} has duplicate id '${id}'.`);
        }
        seen.add(id);
        return validated;
    });
}

export function validateIlliquidAsset(value: unknown, label = 'Illiquid asset'): IlliquidAsset {
    if (!isRecord(value)) {
        throw new RangeError(`${label} must be an object.`);
    }
    rejectUnknownKeys(
        value,
        [
            'id', 'kind', 'name', 'currency', 'detailLabel', 'locationLabel',
            'quantityLabel', 'ownershipBasis', 'shares', 'residualOwnerLabel',
            'acquisition', 'improvements', 'linkedLoanIds', 'incomeExpenseEvents',
            'valuations', 'depreciation', 'disposal',
        ],
        label,
    );
    const kind = value['kind'];
    if (typeof kind !== 'string' || !(ILLIQUID_ASSET_KINDS as readonly string[]).includes(kind)) {
        throw new RangeError(
            `${label} kind must be one of ${ILLIQUID_ASSET_KINDS.join(', ')}; asset kind is never inferred.`,
        );
    }
    const currency = requireText(value['currency'], `${label} currency`);
    if (!/^[A-Z]{3}$/.test(currency)) {
        throw new RangeError(`${label} currency must be a three-letter currency code.`);
    }

    if (!isRecord(value['acquisition'])) {
        throw new RangeError(`${label} acquisition must be an object.`);
    }
    const rawAcquisition = value['acquisition'];
    rejectUnknownKeys(
        rawAcquisition,
        ['date', 'purchaseCostMinorUnits', 'registrationCostMinorUnits',
            'otherAcquisitionCostMinorUnits', 'evidence'],
        `${label} acquisition`,
    );
    const acquisition: IlliquidAcquisition = {
        date: requireIsoDate(rawAcquisition['date'], `${label} acquisition.date`),
        purchaseCostMinorUnits: requireMinorUnits(
            rawAcquisition['purchaseCostMinorUnits'],
            `${label} acquisition.purchaseCostMinorUnits`,
            false,
        ),
        registrationCostMinorUnits: requireMinorUnits(
            rawAcquisition['registrationCostMinorUnits'],
            `${label} acquisition.registrationCostMinorUnits`,
            true,
        ),
        otherAcquisitionCostMinorUnits: requireMinorUnits(
            rawAcquisition['otherAcquisitionCostMinorUnits'],
            `${label} acquisition.otherAcquisitionCostMinorUnits`,
            true,
        ),
        evidence: requireText(rawAcquisition['evidence'], `${label} acquisition.evidence`),
    };

    const improvements = validateCollection(
        value['improvements'],
        `${label} improvements`,
        (item, itemLabel): IlliquidImprovement => {
            if (!isRecord(item)) {
                throw new RangeError(`${itemLabel} must be an object.`);
            }
            rejectUnknownKeys(
                item,
                ['id', 'date', 'amountMinorUnits', 'description', 'evidence', 'capitalised'],
                itemLabel,
            );
            if (typeof item['capitalised'] !== 'boolean') {
                throw new RangeError(`${itemLabel}.capitalised must be a boolean.`);
            }
            const date = requireIsoDate(item['date'], `${itemLabel}.date`);
            if (date < acquisition.date) {
                throw new RangeError(`${itemLabel} cannot predate acquisition.`);
            }
            return {
                id: requireText(item['id'], `${itemLabel}.id`),
                date,
                amountMinorUnits: requireMinorUnits(
                    item['amountMinorUnits'], `${itemLabel}.amountMinorUnits`, false),
                description: requireText(item['description'], `${itemLabel}.description`),
                evidence: requireText(item['evidence'], `${itemLabel}.evidence`),
                capitalised: item['capitalised'],
            };
        },
        (item) => item.id,
    );

    if (!Array.isArray(value['linkedLoanIds'])) {
        throw new RangeError(`${label} linkedLoanIds must be an array.`);
    }
    const linkedLoanIds = value['linkedLoanIds'].map((loanId, index) =>
        requireText(loanId, `${label} linkedLoanIds[${String(index)}]`));
    if (new Set(linkedLoanIds).size !== linkedLoanIds.length) {
        throw new RangeError(`${label} linkedLoanIds contains duplicates.`);
    }

    const incomeExpenseEvents = validateCollection(
        value['incomeExpenseEvents'],
        `${label} incomeExpenseEvents`,
        (item, itemLabel): IlliquidIncomeExpenseEvent => {
            if (!isRecord(item)) {
                throw new RangeError(`${itemLabel} must be an object.`);
            }
            rejectUnknownKeys(
                item,
                ['id', 'date', 'kind', 'amountMinorUnits', 'description', 'evidence'],
                itemLabel,
            );
            const eventKind = item['kind'];
            if (eventKind !== 'rental-income' && eventKind !== 'other-income' && eventKind !== 'expense') {
                throw new RangeError(
                    `${itemLabel}.kind must be 'rental-income', 'other-income' or 'expense'.`,
                );
            }
            const date = requireIsoDate(item['date'], `${itemLabel}.date`);
            if (date < acquisition.date) {
                throw new RangeError(`${itemLabel} cannot predate acquisition.`);
            }
            return {
                id: requireText(item['id'], `${itemLabel}.id`),
                date,
                kind: eventKind,
                amountMinorUnits: requireMinorUnits(
                    item['amountMinorUnits'], `${itemLabel}.amountMinorUnits`, false),
                description: requireText(item['description'], `${itemLabel}.description`),
                evidence: requireText(item['evidence'], `${itemLabel}.evidence`),
            };
        },
        (item) => item.id,
    );

    const valuations = validateCollection(
        value['valuations'],
        `${label} valuations`,
        (item, itemLabel): IlliquidValuation => {
            if (!isRecord(item)) {
                throw new RangeError(`${itemLabel} must be an object.`);
            }
            rejectUnknownKeys(
                item,
                ['id', 'asOf', 'recordedAt', 'valueMinorUnits', 'valuationBasis',
                    'valuationSource', 'uncertainty'],
                itemLabel,
            );
            const valueMinorUnits = requireMinorUnits(
                item['valueMinorUnits'], `${itemLabel}.valueMinorUnits`, true);
            if (!isRecord(item['uncertainty'])) {
                throw new RangeError(
                    `${itemLabel}.uncertainty is required: an illiquid point value without a disclosed range is refused.`,
                );
            }
            rejectUnknownKeys(
                item['uncertainty'], ['lowMinorUnits', 'highMinorUnits'], `${itemLabel}.uncertainty`);
            const low = requireMinorUnits(
                item['uncertainty']['lowMinorUnits'], `${itemLabel}.uncertainty.lowMinorUnits`, true);
            const high = requireMinorUnits(
                item['uncertainty']['highMinorUnits'], `${itemLabel}.uncertainty.highMinorUnits`, true);
            if (low > valueMinorUnits || high < valueMinorUnits) {
                throw new RangeError(
                    `${itemLabel}.uncertainty must bracket the recorded value (${String(low)} <= ${String(valueMinorUnits)} <= ${String(high)}).`,
                );
            }
            const asOf = requireIsoDate(item['asOf'], `${itemLabel}.asOf`);
            const recordedAt = requireIsoDate(item['recordedAt'], `${itemLabel}.recordedAt`);
            if (recordedAt < asOf) {
                throw new RangeError(`${itemLabel} cannot be recorded before its as-of date.`);
            }
            if (asOf < acquisition.date) {
                throw new RangeError(`${itemLabel} cannot predate acquisition.`);
            }
            return {
                id: requireText(item['id'], `${itemLabel}.id`),
                asOf,
                recordedAt,
                valueMinorUnits,
                valuationBasis: requireValuationBasis(
                    item['valuationBasis'], `${itemLabel}.valuationBasis`),
                valuationSource: requireText(
                    item['valuationSource'], `${itemLabel}.valuationSource`),
                uncertainty: { lowMinorUnits: low, highMinorUnits: high },
            };
        },
        (item) => item.id,
    );

    let depreciation: IlliquidDepreciation | undefined;
    if (value['depreciation'] !== undefined) {
        if (!isRecord(value['depreciation'])) {
            throw new RangeError(`${label} depreciation must be an object.`);
        }
        const raw = value['depreciation'];
        rejectUnknownKeys(
            raw,
            ['method', 'startDate', 'usefulLifeYears', 'salvageValueMinorUnits', 'assumptionLabel'],
            `${label} depreciation`,
        );
        if (raw['method'] !== 'straight-line') {
            throw new RangeError(`${label} depreciation.method must be 'straight-line'.`);
        }
        const usefulLifeYears = raw['usefulLifeYears'];
        if (
            typeof usefulLifeYears !== 'number' ||
            !Number.isFinite(usefulLifeYears) ||
            usefulLifeYears <= 0 ||
            usefulLifeYears > 200
        ) {
            throw new RangeError(
                `${label} depreciation.usefulLifeYears must be a number in (0, 200].`,
            );
        }
        const startDate = requireIsoDate(raw['startDate'], `${label} depreciation.startDate`);
        if (startDate < acquisition.date) {
            throw new RangeError(`${label} depreciation cannot start before acquisition.`);
        }
        depreciation = {
            method: 'straight-line',
            startDate,
            usefulLifeYears,
            salvageValueMinorUnits: requireMinorUnits(
                raw['salvageValueMinorUnits'],
                `${label} depreciation.salvageValueMinorUnits`,
                true,
            ),
            assumptionLabel: requireText(
                raw['assumptionLabel'], `${label} depreciation.assumptionLabel`),
        };
    }

    let disposal: IlliquidDisposal | undefined;
    if (value['disposal'] !== undefined) {
        if (!isRecord(value['disposal'])) {
            throw new RangeError(`${label} disposal must be an object.`);
        }
        const raw = value['disposal'];
        rejectUnknownKeys(
            raw,
            ['date', 'proceedsMinorUnits', 'disposalCostMinorUnits', 'evidence'],
            `${label} disposal`,
        );
        const date = requireIsoDate(raw['date'], `${label} disposal.date`);
        if (date < acquisition.date) {
            throw new RangeError(`${label} disposal cannot predate acquisition.`);
        }
        disposal = {
            date,
            proceedsMinorUnits: requireMinorUnits(
                raw['proceedsMinorUnits'], `${label} disposal.proceedsMinorUnits`, true),
            disposalCostMinorUnits: requireMinorUnits(
                raw['disposalCostMinorUnits'], `${label} disposal.disposalCostMinorUnits`, true),
            evidence: requireText(raw['evidence'], `${label} disposal.evidence`),
        };
        for (const improvement of improvements) {
            if (improvement.date > date) {
                throw new RangeError(`${label} improvement '${improvement.id}' postdates disposal.`);
            }
        }
        for (const event of incomeExpenseEvents) {
            if (event.date > date) {
                throw new RangeError(`${label} event '${event.id}' postdates disposal.`);
            }
        }
        for (const valuation of valuations) {
            if (valuation.asOf > date) {
                throw new RangeError(`${label} valuation '${valuation.id}' postdates disposal.`);
            }
        }
    }

    const { shares, residualOwnerLabel } = validateShares(
        value['shares'], value['residualOwnerLabel'], label);
    const detailLabel = optionalText(value['detailLabel'], `${label} detailLabel`);
    const locationLabel = optionalText(value['locationLabel'], `${label} locationLabel`);
    const quantityLabel = optionalText(value['quantityLabel'], `${label} quantityLabel`);

    return {
        id: requireText(value['id'], `${label} id`),
        kind: kind as IlliquidAssetKind,
        name: requireText(value['name'], `${label} name`),
        currency,
        ...(detailLabel ? { detailLabel } : {}),
        ...(locationLabel ? { locationLabel } : {}),
        ...(quantityLabel ? { quantityLabel } : {}),
        ownershipBasis: requireOwnershipBasis(value['ownershipBasis'], `${label} ownershipBasis`),
        shares,
        ...(residualOwnerLabel ? { residualOwnerLabel } : {}),
        acquisition,
        improvements,
        linkedLoanIds,
        incomeExpenseEvents,
        valuations,
        ...(depreciation ? { depreciation } : {}),
        ...(disposal ? { disposal } : {}),
    };
}

/** Strict backup/restore boundary: unknown fields/versions refused by name. */
export function parseIlliquidAssetRegistry(value: unknown): IlliquidAssetRegistry {
    if (!isRecord(value)) {
        throw new RangeError('Illiquid asset registry must be an object.');
    }
    rejectUnknownKeys(value, ['version', 'assets'], 'Illiquid asset registry');
    if (value['version'] !== ILLIQUID_ASSET_REGISTRY_VERSION) {
        throw new RangeError(
            `Illiquid asset registry version must be ${String(ILLIQUID_ASSET_REGISTRY_VERSION)}; got ${JSON.stringify(value['version'])}.`,
        );
    }
    return {
        version: ILLIQUID_ASSET_REGISTRY_VERSION,
        assets: validateCollection(value['assets'], 'assets', validateIlliquidAsset, (a) => a.id),
    };
}

export function serializeIlliquidAssetRegistry(
    registry: IlliquidAssetRegistry,
): IlliquidAssetRegistry {
    return parseIlliquidAssetRegistry(JSON.parse(JSON.stringify(registry)) as unknown);
}
