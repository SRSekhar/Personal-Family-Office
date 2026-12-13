/**
 * Storage seam for the family-wealth registry.
 *
 * The Database agent owns durable persistence; no disk store for family
 * wealth exists yet. This module defines the storage interface the
 * durable store must implement, the canonical serializable record, and
 * an in-memory adapter so the registry, the analysis and the report can
 * be built and tested end to end today.
 *
 * The seam:
 *
 * - `FamilyWealthRecord` is the whole registry as plain JSON: members,
 *   institutions, accounts, manual holdings and (since Mission 9
 *   sequence 5) liabilities, plus the as-of date and currency.
 *   Liabilities are an optional field: records written before they
 *   moved into the canonical server record carry no `liabilities`
 *   key, parse unchanged, and re-serialize byte-identically; when the
 *   key is present — even as an empty array — it is authoritative and
 *   every entry is validated strictly. `serializeFamilyWealthRecord()`
 *   / `parseFamilyWealthRecord()` are the only way in and out of that
 *   shape, and both validate fail-closed (unknown fields rejected,
 *   duplicate ids rejected, every reference checked, ownership/
 *   valuation basis required).
 * - `FamilyWealthStore` is the interface: `save`, `load`, `listIds`,
 *   `verify`. A store is append-only in spirit — there is no update,
 *   delete, prune or expire API. Saving a record under an id that
 *   already holds a different record is a conflict and is refused;
 *   saving the identical record is idempotent.
 * - `verify` re-serializes the stored canonical JSON and compares it
 *   with the stored text, so a hand-edited or corrupted record fails
 *   verification instead of being served. It is a consistency check,
 *   not a cryptographic digest: the durable store should add a
 *   content digest (see the design doc) when it lands.
 * - `createInMemoryFamilyWealthStore()` is the adapter used until the
 *   durable store exists. It keeps records only for the life of the
 *   process and must never be mistaken for durable storage.
 */

import { Currency } from '../common/Currency.js';
import { FamilyAccount } from './FamilyAccount.js';
import { FamilyInstitution } from './FamilyInstitution.js';
import { FamilyMember } from './FamilyMember.js';
import { ManualAssetHolding } from './ManualAssetHolding.js';
import { isOwnershipBasis, isValuationBasis } from './OwnershipBasis.js';
import { InvestmentAccountType } from '../investments/InvestmentAccountType.js';
import { Identifier } from '@pfo/core';

export const FAMILY_WEALTH_RECORD_VERSION = 1;
export const FAMILY_WEALTH_RECORD_FORMAT = 'pfo-family-wealth-record-v1';
/** Conservative first-release ceiling; deliberately fail closed rather than truncate. */
export const FAMILY_WEALTH_RECORD_MAX_BYTES = 10 * 1024 * 1024;

export interface FamilyWealthRecordMember {
    readonly id: string;
    readonly name: string;
    readonly relationship?: string | undefined;
    readonly description?: string | undefined;
}

export interface FamilyWealthRecordInstitution {
    readonly id: string;
    readonly name: string;
    readonly kind: string;
    readonly description?: string | undefined;
}

export interface FamilyWealthRecordAccount {
    readonly id: string;
    readonly name: string;
    readonly memberId: string;
    readonly institutionId: string;
    readonly type: string;
    readonly currency: string;
    readonly ownershipBasis: string;
    readonly fractionalSharesAllowed: boolean;
    readonly description?: string | undefined;
}

export interface FamilyWealthRecordManualHolding {
    readonly id: string;
    readonly memberId: string;
    readonly accountId?: string | undefined;
    readonly assetClass: string;
    readonly description: string;
    readonly valueMinorUnits: number;
    readonly ownershipBasis: string;
    readonly valuationBasis: string;
    readonly valuationSource: string;
    readonly asOf: string;
    readonly recordedAt: string;
}

export interface FamilyWealthRecordLiability {
    readonly memberId: string;
    readonly accountId?: string | undefined;
    readonly institutionId?: string | undefined;
    readonly description: string;
    readonly amountMinorUnits: number;
    readonly basis: string;
}

export interface FamilyWealthRecord {
    readonly format: typeof FAMILY_WEALTH_RECORD_FORMAT;
    readonly version: typeof FAMILY_WEALTH_RECORD_VERSION;
    readonly recordId: string;
    readonly recordedAt: string;
    readonly asOf: string;
    readonly currency: string;
    readonly members: readonly FamilyWealthRecordMember[];
    readonly institutions: readonly FamilyWealthRecordInstitution[];
    readonly accounts: readonly FamilyWealthRecordAccount[];
    readonly manualHoldings: readonly FamilyWealthRecordManualHolding[];
    /**
     * Optional for backward compatibility: absent in records written
     * before liabilities entered the canonical server record. Absence
     * means "not recorded here" (callers may fall back to a legacy
     * mirror); a present array — including an empty one — is the
     * authoritative liability list.
     */
    readonly liabilities?: readonly FamilyWealthRecordLiability[] | undefined;
}

export interface FamilyWealthStoreVerification {
    readonly ok: boolean;
    readonly reason?: string;
}

export interface FamilyWealthStore {
    /**
     * Stores a record once. Returns the record id. Saving the identical
     * record again is idempotent; saving a different record under the
     * same id throws.
     */
    save(record: FamilyWealthRecord): string;
    /** Returns the stored record, or null when no record has that id. */
    load(recordId: string): FamilyWealthRecord | null;
    /** Ids of stored records, in save order. */
    listIds(): readonly string[];
    /** Re-serializes the stored record and compares it with the stored text. */
    verify(recordId: string): FamilyWealthStoreVerification;
}

/** The in-memory registry as live objects, for building a record. */
export interface FamilyWealthRegistry {
    readonly members: readonly FamilyMember[];
    readonly institutions: readonly FamilyInstitution[];
    readonly accounts: readonly FamilyAccount[];
    readonly manualHoldings: readonly ManualAssetHolding[];
    /** Plain liability records; absent means "not recorded here", as on the record. */
    readonly liabilities?: readonly FamilyWealthRecordLiability[] | undefined;
    readonly asOf: Date;
    readonly currency: Currency;
}

/** The same registry rebuilt from a stored record. */
export interface ParsedFamilyWealthRegistry extends FamilyWealthRegistry {
    readonly recordId: string;
    readonly recordedAt: Date;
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

function requireNonEmptyString(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.trim() === '') {
        throw new RangeError(`${label} must be a non-empty string.`);
    }
    return value;
}

function requireOptionalNonEmptyString(value: unknown, label: string): string | undefined {
    if (value === undefined) {
        return undefined;
    }
    return requireNonEmptyString(value, label);
}

function requireCanonicalTimestamp(value: unknown, label: string): string {
    if (
        typeof value !== 'string' ||
        !Number.isFinite(Date.parse(value)) ||
        new Date(value).toISOString() !== value
    ) {
        throw new RangeError(`${label} must be a canonical UTC ISO-8601 timestamp.`);
    }
    return value;
}

function requireNonNegativeSafeInteger(value: unknown, label: string): number {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
        throw new RangeError(`${label} must be a non-negative safe integer.`);
    }
    return value;
}

function requireStringArray(value: unknown, label: string): readonly unknown[] {
    if (!Array.isArray(value)) {
        throw new RangeError(`${label} must be an array.`);
    }
    return value;
}

function assertUniqueIds(ids: readonly string[], label: string): void {
    const seen = new Set<string>();
    for (const id of ids) {
        if (seen.has(id)) {
            throw new RangeError(`Duplicate ${label} id '${id}'.`);
        }
        seen.add(id);
    }
}

/** Canonical JSON: sorted object keys, `undefined` properties omitted (as `JSON.stringify` omits them), so the same record always serializes to the same text. */
export function canonicalizeFamilyWealthJson(value: unknown): string {
    if (value === null || typeof value !== 'object') {
        if (typeof value === 'function' || typeof value === 'symbol' || typeof value === 'bigint') {
            throw new RangeError('Value is not canonicalizable JSON.');
        }
        return JSON.stringify(value === undefined ? null : value);
    }
    if (Array.isArray(value)) {
        return `[${value.map((item) => canonicalizeFamilyWealthJson(item === undefined ? null : item)).join(',')}]`;
    }
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record)
        .filter((key) => record[key] !== undefined)
        .sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalizeFamilyWealthJson(record[key])}`).join(',')}}`;
}

function isCurrencyValue(value: string): value is Currency {
    return (Object.values(Currency) as readonly string[]).includes(value);
}

function isInvestmentAccountTypeValue(value: string): value is InvestmentAccountType {
    return (Object.values(InvestmentAccountType) as readonly string[]).includes(value);
}

export function buildFamilyWealthRecord(
    registry: FamilyWealthRegistry,
    recordId: string,
    recordedAt: Date,
): FamilyWealthRecord {
    if (!(recordedAt instanceof Date) || !Number.isFinite(recordedAt.getTime())) {
        throw new RangeError('Family wealth record recordedAt must be a valid date.');
    }
    if (!(registry.asOf instanceof Date) || !Number.isFinite(registry.asOf.getTime())) {
        throw new RangeError('Family wealth registry asOf must be a valid date.');
    }
    if (!Object.values(Currency).includes(registry.currency)) {
        throw new RangeError('Family wealth registry currency is not supported.');
    }
    const memberIds = registry.members.map((member) => member.id.toString());
    const institutionIds = registry.institutions.map((institution) => institution.id.toString());
    const accountIds = registry.accounts.map((account) => account.id.toString());
    assertUniqueIds(memberIds, 'member');
    assertUniqueIds(institutionIds, 'institution');
    assertUniqueIds(accountIds, 'account');
    assertUniqueIds(
        registry.manualHoldings.map((holding) => holding.id.toString()),
        'manual holding',
    );

    const memberIdSet = new Set(memberIds);
    const institutionIdSet = new Set(institutionIds);
    const accountIdSet = new Set(accountIds);
    for (const account of registry.accounts) {
        if (!memberIdSet.has(account.memberId)) {
            throw new RangeError(
                `Family account '${account.id.toString()}' references unknown member '${account.memberId}'.`,
            );
        }
        if (!institutionIdSet.has(account.institutionId)) {
            throw new RangeError(
                `Family account '${account.id.toString()}' references unknown institution '${account.institutionId}'.`,
            );
        }
        if (account.currency !== registry.currency) {
            throw new RangeError(
                'Family account currency must match the registry currency; FX conversion is not performed.',
            );
        }
    }
    for (const holding of registry.manualHoldings) {
        if (!memberIdSet.has(holding.memberId)) {
            throw new RangeError(
                `Manual holding '${holding.id.toString()}' references unknown member '${holding.memberId}'.`,
            );
        }
        if (holding.accountId !== undefined && !accountIdSet.has(holding.accountId)) {
            throw new RangeError(
                `Manual holding '${holding.id.toString()}' references unknown account '${holding.accountId}'.`,
            );
        }
        if (holding.asOf.getTime() > registry.asOf.getTime()) {
            throw new RangeError(
                `Manual holding '${holding.id.toString()}' is valued after the registry as-of date.`,
            );
        }
    }
    // Liabilities carry no id of their own (a loan is identified by
    // member, description and amount; two identical rows are two
    // loans), so there is no uniqueness check — references and basis
    // are still strict, exactly as in the dashboard registry mirror.
    const liabilities = registry.liabilities?.map((liability, index) => {
        const label = `Family liability ${String(index)}`;
        const memberId = requireNonEmptyString(liability.memberId, `${label} memberId`);
        if (!memberIdSet.has(memberId)) {
            throw new RangeError(`${label} references unknown member '${memberId}'.`);
        }
        const accountId = requireOptionalNonEmptyString(liability.accountId, `${label} accountId`);
        if (accountId !== undefined && !accountIdSet.has(accountId)) {
            throw new RangeError(`${label} references unknown account '${accountId}'.`);
        }
        const institutionId = requireOptionalNonEmptyString(
            liability.institutionId,
            `${label} institutionId`,
        );
        if (institutionId !== undefined && !institutionIdSet.has(institutionId)) {
            throw new RangeError(`${label} references unknown institution '${institutionId}'.`);
        }
        const basis = requireNonEmptyString(liability.basis, `${label} basis`);
        if (!isValuationBasis(basis)) {
            throw new RangeError(`${label} basis is not supported.`);
        }
        return {
            memberId,
            ...(accountId !== undefined ? { accountId } : {}),
            ...(institutionId !== undefined ? { institutionId } : {}),
            description: requireNonEmptyString(liability.description, `${label} description`),
            amountMinorUnits: requireNonNegativeSafeInteger(
                liability.amountMinorUnits,
                `${label} amountMinorUnits`,
            ),
            basis,
        };
    });

    return {
        format: FAMILY_WEALTH_RECORD_FORMAT,
        version: FAMILY_WEALTH_RECORD_VERSION,
        recordId: requireNonEmptyString(recordId, 'Family wealth recordId'),
        recordedAt: recordedAt.toISOString(),
        asOf: registry.asOf.toISOString(),
        currency: registry.currency,
        members: registry.members.map((member) => ({
            id: member.id.toString(),
            name: member.name,
            ...(member.relationship !== undefined ? { relationship: member.relationship } : {}),
            ...(member.description !== undefined ? { description: member.description } : {}),
        })),
        institutions: registry.institutions.map((institution) => ({
            id: institution.id.toString(),
            name: institution.name,
            kind: institution.kind,
            ...(institution.description !== undefined
                ? { description: institution.description }
                : {}),
        })),
        accounts: registry.accounts.map((account) => ({
            id: account.id.toString(),
            name: account.name,
            memberId: account.memberId,
            institutionId: account.institutionId,
            type: account.type,
            currency: account.currency,
            ownershipBasis: account.ownershipBasis,
            fractionalSharesAllowed: account.fractionalSharesAllowed,
            ...(account.description !== undefined ? { description: account.description } : {}),
        })),
        manualHoldings: registry.manualHoldings.map((holding) => ({
            id: holding.id.toString(),
            memberId: holding.memberId,
            ...(holding.accountId !== undefined ? { accountId: holding.accountId } : {}),
            assetClass: holding.assetClass,
            description: holding.description,
            valueMinorUnits: holding.valueMinorUnits,
            ownershipBasis: holding.ownershipBasis,
            valuationBasis: holding.valuationBasis,
            valuationSource: holding.valuationSource,
            asOf: holding.asOf.toISOString(),
            recordedAt: holding.recordedAt.toISOString(),
        })),
        ...(liabilities !== undefined ? { liabilities } : {}),
    };
}

export function serializeFamilyWealthRecord(record: FamilyWealthRecord): string {
    const parsed = parseFamilyWealthRecord(canonicalizeFamilyWealthJson(record));
    const text = canonicalizeFamilyWealthJson(parsed);
    if (text.length > FAMILY_WEALTH_RECORD_MAX_BYTES) {
        throw new RangeError(
            `Family wealth record exceeds the ${String(FAMILY_WEALTH_RECORD_MAX_BYTES)}-byte limit; it is refused rather than truncated.`,
        );
    }
    return text;
}

/** Parses and strictly validates a serialized family-wealth record. Never repairs. */
export function parseFamilyWealthRecord(text: string): FamilyWealthRecord {
    if (typeof text !== 'string' || text.length === 0) {
        throw new RangeError('Family wealth record text must be a non-empty string.');
    }
    if (text.length > FAMILY_WEALTH_RECORD_MAX_BYTES) {
        throw new RangeError('Family wealth record exceeds the size limit.');
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(text) as unknown;
    } catch {
        throw new RangeError('Family wealth record is not valid JSON.');
    }
    if (!isRecord(parsed)) {
        throw new RangeError('Family wealth record must be a JSON object.');
    }
    rejectUnknownKeys(
        parsed,
        [
            'format',
            'version',
            'recordId',
            'recordedAt',
            'asOf',
            'currency',
            'members',
            'institutions',
            'accounts',
            'manualHoldings',
            'liabilities',
        ],
        'Family wealth record',
    );
    if (parsed['format'] !== FAMILY_WEALTH_RECORD_FORMAT) {
        throw new RangeError(
            `Family wealth record format must be '${FAMILY_WEALTH_RECORD_FORMAT}'.`,
        );
    }
    if (parsed['version'] !== FAMILY_WEALTH_RECORD_VERSION) {
        throw new RangeError(
            `Family wealth record version must be ${String(FAMILY_WEALTH_RECORD_VERSION)}.`,
        );
    }
    const recordId = requireNonEmptyString(parsed['recordId'], 'Family wealth record recordId');
    const recordedAt = requireCanonicalTimestamp(
        parsed['recordedAt'],
        'Family wealth record recordedAt',
    );
    const asOf = requireCanonicalTimestamp(parsed['asOf'], 'Family wealth record asOf');
    const currency = requireNonEmptyString(parsed['currency'], 'Family wealth record currency');
    if (!isCurrencyValue(currency)) {
        throw new RangeError('Family wealth record currency is not supported.');
    }
    if (new Date(recordedAt).getTime() < new Date(asOf).getTime()) {
        throw new RangeError('Family wealth record cannot be recorded before its as-of date.');
    }

    const members = requireStringArray(parsed['members'], 'Family wealth record members').map(
        (raw, index) => {
            if (!isRecord(raw)) {
                throw new RangeError(
                    `Family wealth record member ${String(index)} must be an object.`,
                );
            }
            rejectUnknownKeys(
                raw,
                ['id', 'name', 'relationship', 'description'],
                `Family wealth record member ${String(index)}`,
            );
            return {
                id: requireNonEmptyString(
                    raw['id'],
                    `Family wealth record member ${String(index)} id`,
                ),
                name: requireNonEmptyString(
                    raw['name'],
                    `Family wealth record member ${String(index)} name`,
                ),
                relationship: requireOptionalNonEmptyString(
                    raw['relationship'],
                    `Family wealth record member ${String(index)} relationship`,
                ),
                description: requireOptionalNonEmptyString(
                    raw['description'],
                    `Family wealth record member ${String(index)} description`,
                ),
            };
        },
    );
    const institutions = requireStringArray(
        parsed['institutions'],
        'Family wealth record institutions',
    ).map((raw, index) => {
        if (!isRecord(raw)) {
            throw new RangeError(
                `Family wealth record institution ${String(index)} must be an object.`,
            );
        }
        rejectUnknownKeys(
            raw,
            ['id', 'name', 'kind', 'description'],
            `Family wealth record institution ${String(index)}`,
        );
        const kind = requireNonEmptyString(
            raw['kind'],
            `Family wealth record institution ${String(index)} kind`,
        );
        if (
            !['bank', 'broker', 'mutual-fund-amc', 'registrar', 'government', 'other'].includes(
                kind,
            )
        ) {
            throw new RangeError(
                `Family wealth record institution ${String(index)} kind is not supported.`,
            );
        }
        return {
            id: requireNonEmptyString(
                raw['id'],
                `Family wealth record institution ${String(index)} id`,
            ),
            name: requireNonEmptyString(
                raw['name'],
                `Family wealth record institution ${String(index)} name`,
            ),
            kind,
            description: requireOptionalNonEmptyString(
                raw['description'],
                `Family wealth record institution ${String(index)} description`,
            ),
        };
    });
    const accounts = requireStringArray(parsed['accounts'], 'Family wealth record accounts').map(
        (raw, index) => {
            if (!isRecord(raw)) {
                throw new RangeError(
                    `Family wealth record account ${String(index)} must be an object.`,
                );
            }
            rejectUnknownKeys(
                raw,
                [
                    'id',
                    'name',
                    'memberId',
                    'institutionId',
                    'type',
                    'currency',
                    'ownershipBasis',
                    'fractionalSharesAllowed',
                    'description',
                ],
                `Family wealth record account ${String(index)}`,
            );
            const type = requireNonEmptyString(
                raw['type'],
                `Family wealth record account ${String(index)} type`,
            );
            if (!isInvestmentAccountTypeValue(type)) {
                throw new RangeError(
                    `Family wealth record account ${String(index)} type is not supported.`,
                );
            }
            const accountCurrency = requireNonEmptyString(
                raw['currency'],
                `Family wealth record account ${String(index)} currency`,
            );
            if (!isCurrencyValue(accountCurrency) || accountCurrency !== currency) {
                throw new RangeError(
                    `Family wealth record account ${String(index)} currency must match the record currency.`,
                );
            }
            const ownershipBasis = requireNonEmptyString(
                raw['ownershipBasis'],
                `Family wealth record account ${String(index)} ownershipBasis`,
            );
            if (!isOwnershipBasis(ownershipBasis)) {
                throw new RangeError(
                    `Family wealth record account ${String(index)} ownershipBasis is not supported.`,
                );
            }
            if (typeof raw['fractionalSharesAllowed'] !== 'boolean') {
                throw new RangeError(
                    `Family wealth record account ${String(index)} fractionalSharesAllowed must be a boolean.`,
                );
            }
            return {
                id: requireNonEmptyString(
                    raw['id'],
                    `Family wealth record account ${String(index)} id`,
                ),
                name: requireNonEmptyString(
                    raw['name'],
                    `Family wealth record account ${String(index)} name`,
                ),
                memberId: requireNonEmptyString(
                    raw['memberId'],
                    `Family wealth record account ${String(index)} memberId`,
                ),
                institutionId: requireNonEmptyString(
                    raw['institutionId'],
                    `Family wealth record account ${String(index)} institutionId`,
                ),
                type,
                currency: accountCurrency,
                ownershipBasis,
                fractionalSharesAllowed: raw['fractionalSharesAllowed'],
                description: requireOptionalNonEmptyString(
                    raw['description'],
                    `Family wealth record account ${String(index)} description`,
                ),
            };
        },
    );
    const manualHoldings = requireStringArray(
        parsed['manualHoldings'],
        'Family wealth record manualHoldings',
    ).map((raw, index) => {
        if (!isRecord(raw)) {
            throw new RangeError(
                `Family wealth record manual holding ${String(index)} must be an object.`,
            );
        }
        rejectUnknownKeys(
            raw,
            [
                'id',
                'memberId',
                'accountId',
                'assetClass',
                'description',
                'valueMinorUnits',
                'ownershipBasis',
                'valuationBasis',
                'valuationSource',
                'asOf',
                'recordedAt',
            ],
            `Family wealth record manual holding ${String(index)}`,
        );
        const ownershipBasis = requireNonEmptyString(
            raw['ownershipBasis'],
            `Family wealth record manual holding ${String(index)} ownershipBasis`,
        );
        if (!isOwnershipBasis(ownershipBasis)) {
            throw new RangeError(
                `Family wealth record manual holding ${String(index)} ownershipBasis is not supported.`,
            );
        }
        const valuationBasis = requireNonEmptyString(
            raw['valuationBasis'],
            `Family wealth record manual holding ${String(index)} valuationBasis`,
        );
        if (!isValuationBasis(valuationBasis)) {
            throw new RangeError(
                `Family wealth record manual holding ${String(index)} valuationBasis is not supported.`,
            );
        }
        const holdingAsOf = requireCanonicalTimestamp(
            raw['asOf'],
            `Family wealth record manual holding ${String(index)} asOf`,
        );
        const holdingRecordedAt = requireCanonicalTimestamp(
            raw['recordedAt'],
            `Family wealth record manual holding ${String(index)} recordedAt`,
        );
        if (new Date(holdingRecordedAt).getTime() < new Date(holdingAsOf).getTime()) {
            throw new RangeError(
                `Family wealth record manual holding ${String(index)} cannot be recorded before its as-of date.`,
            );
        }
        if (new Date(holdingAsOf).getTime() > new Date(asOf).getTime()) {
            throw new RangeError(
                `Family wealth record manual holding ${String(index)} is valued after the record as-of date.`,
            );
        }
        return {
            id: requireNonEmptyString(
                raw['id'],
                `Family wealth record manual holding ${String(index)} id`,
            ),
            memberId: requireNonEmptyString(
                raw['memberId'],
                `Family wealth record manual holding ${String(index)} memberId`,
            ),
            accountId: requireOptionalNonEmptyString(
                raw['accountId'],
                `Family wealth record manual holding ${String(index)} accountId`,
            ),
            assetClass: requireNonEmptyString(
                raw['assetClass'],
                `Family wealth record manual holding ${String(index)} assetClass`,
            ),
            description: requireNonEmptyString(
                raw['description'],
                `Family wealth record manual holding ${String(index)} description`,
            ),
            valueMinorUnits: requireNonNegativeSafeInteger(
                raw['valueMinorUnits'],
                `Family wealth record manual holding ${String(index)} valueMinorUnits`,
            ),
            ownershipBasis,
            valuationBasis,
            valuationSource: requireNonEmptyString(
                raw['valuationSource'],
                `Family wealth record manual holding ${String(index)} valuationSource`,
            ),
            asOf: holdingAsOf,
            recordedAt: holdingRecordedAt,
        };
    });

    // Liabilities are optional (absent in older records); when the
    // key is present it must be a strictly validated array — a
    // malformed liability list is refused, never dropped or repaired.
    const liabilities =
        parsed['liabilities'] === undefined
            ? undefined
            : requireStringArray(parsed['liabilities'], 'Family wealth record liabilities').map(
                  (raw, index) => {
                      if (!isRecord(raw)) {
                          throw new RangeError(
                              `Family wealth record liability ${String(index)} must be an object.`,
                          );
                      }
                      rejectUnknownKeys(
                          raw,
                          [
                              'memberId',
                              'accountId',
                              'institutionId',
                              'description',
                              'amountMinorUnits',
                              'basis',
                          ],
                          `Family wealth record liability ${String(index)}`,
                      );
                      const basis = requireNonEmptyString(
                          raw['basis'],
                          `Family wealth record liability ${String(index)} basis`,
                      );
                      if (!isValuationBasis(basis)) {
                          throw new RangeError(
                              `Family wealth record liability ${String(index)} basis is not supported.`,
                          );
                      }
                      return {
                          memberId: requireNonEmptyString(
                              raw['memberId'],
                              `Family wealth record liability ${String(index)} memberId`,
                          ),
                          accountId: requireOptionalNonEmptyString(
                              raw['accountId'],
                              `Family wealth record liability ${String(index)} accountId`,
                          ),
                          institutionId: requireOptionalNonEmptyString(
                              raw['institutionId'],
                              `Family wealth record liability ${String(index)} institutionId`,
                          ),
                          description: requireNonEmptyString(
                              raw['description'],
                              `Family wealth record liability ${String(index)} description`,
                          ),
                          amountMinorUnits: requireNonNegativeSafeInteger(
                              raw['amountMinorUnits'],
                              `Family wealth record liability ${String(index)} amountMinorUnits`,
                          ),
                          basis,
                      };
                  },
              );

    assertUniqueIds(
        members.map((member) => member.id),
        'member',
    );
    assertUniqueIds(
        institutions.map((institution) => institution.id),
        'institution',
    );
    assertUniqueIds(
        accounts.map((account) => account.id),
        'account',
    );
    assertUniqueIds(
        manualHoldings.map((holding) => holding.id),
        'manual holding',
    );
    const memberIds = new Set(members.map((member) => member.id));
    const institutionIds = new Set(institutions.map((institution) => institution.id));
    const accountIds = new Set(accounts.map((account) => account.id));
    for (const account of accounts) {
        if (!memberIds.has(account.memberId)) {
            throw new RangeError(
                `Family wealth record account '${account.id}' references unknown member '${account.memberId}'.`,
            );
        }
        if (!institutionIds.has(account.institutionId)) {
            throw new RangeError(
                `Family wealth record account '${account.id}' references unknown institution '${account.institutionId}'.`,
            );
        }
    }
    for (const holding of manualHoldings) {
        if (!memberIds.has(holding.memberId)) {
            throw new RangeError(
                `Family wealth record manual holding '${holding.id}' references unknown member '${holding.memberId}'.`,
            );
        }
        if (holding.accountId !== undefined && !accountIds.has(holding.accountId)) {
            throw new RangeError(
                `Family wealth record manual holding '${holding.id}' references unknown account '${holding.accountId}'.`,
            );
        }
    }
    for (const [index, liability] of (liabilities ?? []).entries()) {
        if (!memberIds.has(liability.memberId)) {
            throw new RangeError(
                `Family wealth record liability ${String(index)} references unknown member '${liability.memberId}'.`,
            );
        }
        if (liability.accountId !== undefined && !accountIds.has(liability.accountId)) {
            throw new RangeError(
                `Family wealth record liability ${String(index)} references unknown account '${liability.accountId}'.`,
            );
        }
        if (liability.institutionId !== undefined && !institutionIds.has(liability.institutionId)) {
            throw new RangeError(
                `Family wealth record liability ${String(index)} references unknown institution '${liability.institutionId}'.`,
            );
        }
    }

    return {
        format: FAMILY_WEALTH_RECORD_FORMAT,
        version: FAMILY_WEALTH_RECORD_VERSION,
        recordId,
        recordedAt,
        asOf,
        currency,
        members,
        institutions,
        accounts,
        manualHoldings,
        ...(liabilities !== undefined ? { liabilities } : {}),
    };
}

/** Rebuilds live registry objects from a parsed record. */
export function registryFromFamilyWealthRecord(
    record: FamilyWealthRecord,
): ParsedFamilyWealthRegistry {
    const parsed = parseFamilyWealthRecord(canonicalizeFamilyWealthJson(record));
    if (!isCurrencyValue(parsed.currency)) {
        throw new RangeError('Family wealth record currency is not supported.');
    }
    const currency = parsed.currency;
    return {
        recordId: parsed.recordId,
        recordedAt: new Date(parsed.recordedAt),
        asOf: new Date(parsed.asOf),
        currency,
        members: parsed.members.map(
            (member) =>
                new FamilyMember(
                    new Identifier(member.id),
                    member.name,
                    member.relationship,
                    member.description,
                ),
        ),
        institutions: parsed.institutions.map(
            (institution) =>
                new FamilyInstitution(
                    new Identifier(institution.id),
                    institution.name,
                    institution.kind as FamilyInstitution['kind'],
                    institution.description,
                ),
        ),
        accounts: parsed.accounts.map((account) => {
            if (!isInvestmentAccountTypeValue(account.type)) {
                throw new RangeError(
                    `Family wealth record account '${account.id}' type is not supported.`,
                );
            }
            if (!isOwnershipBasis(account.ownershipBasis)) {
                throw new RangeError(
                    `Family wealth record account '${account.id}' ownershipBasis is not supported.`,
                );
            }
            return new FamilyAccount(new Identifier(account.id), account.name, {
                memberId: account.memberId,
                institutionId: account.institutionId,
                type: account.type,
                currency,
                ownershipBasis: account.ownershipBasis,
                fractionalSharesAllowed: account.fractionalSharesAllowed,
                ...(account.description !== undefined ? { description: account.description } : {}),
            });
        }),
        manualHoldings: parsed.manualHoldings.map((holding) => {
            if (!isOwnershipBasis(holding.ownershipBasis)) {
                throw new RangeError(
                    `Family wealth record manual holding '${holding.id}' ownershipBasis is not supported.`,
                );
            }
            if (!isValuationBasis(holding.valuationBasis)) {
                throw new RangeError(
                    `Family wealth record manual holding '${holding.id}' valuationBasis is not supported.`,
                );
            }
            return new ManualAssetHolding(new Identifier(holding.id), {
                memberId: holding.memberId,
                ...(holding.accountId !== undefined ? { accountId: holding.accountId } : {}),
                assetClass: holding.assetClass,
                description: holding.description,
                valueMinorUnits: holding.valueMinorUnits,
                ownershipBasis: holding.ownershipBasis,
                valuationBasis: holding.valuationBasis,
                valuationSource: holding.valuationSource,
                asOf: new Date(holding.asOf),
                recordedAt: new Date(holding.recordedAt),
            });
        }),
        ...(parsed.liabilities !== undefined ? { liabilities: parsed.liabilities } : {}),
    };
}

/**
 * In-memory family-wealth store. Holds records only for the life of the
 * process; it is the seam the durable store plugs into, not durable
 * storage itself.
 */
export function createInMemoryFamilyWealthStore(): FamilyWealthStore {
    const stored = new Map<string, string>();

    return {
        save(record: FamilyWealthRecord): string {
            const text = serializeFamilyWealthRecord(record);
            const existing = stored.get(record.recordId);
            if (existing !== undefined) {
                if (existing !== text) {
                    throw new RangeError(
                        `Family wealth record id '${record.recordId}' already holds a different record; records are never overwritten.`,
                    );
                }
                return record.recordId;
            }
            stored.set(record.recordId, text);
            return record.recordId;
        },

        load(recordId: string): FamilyWealthRecord | null {
            const text = stored.get(requireNonEmptyString(recordId, 'Family wealth recordId'));
            if (text === undefined) {
                return null;
            }
            return parseFamilyWealthRecord(text);
        },

        listIds(): readonly string[] {
            return [...stored.keys()];
        },

        verify(recordId: string): FamilyWealthStoreVerification {
            const text = stored.get(requireNonEmptyString(recordId, 'Family wealth recordId'));
            if (text === undefined) {
                return { ok: false, reason: `No family wealth record has id '${recordId}'.` };
            }
            try {
                const reparsed = parseFamilyWealthRecord(text);
                const reserialized = canonicalizeFamilyWealthJson(reparsed);
                if (reserialized !== text) {
                    return {
                        ok: false,
                        reason: `Family wealth record '${recordId}' fails verification: re-serialization does not match the stored text.`,
                    };
                }
                return { ok: true };
            } catch (error) {
                return {
                    ok: false,
                    reason: `Family wealth record '${recordId}' fails verification: ${error instanceof Error ? error.message : 'unknown error'}.`,
                };
            }
        },
    };
}
