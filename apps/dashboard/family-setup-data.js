/**
 * Family setup (Mission 7): pure data layer for the family-wealth
 * registry — members, institutions, accounts and manually valued
 * holdings.
 *
 * Every function is pure: it validates first and returns either
 * `{ record }` with a new record (the input is never mutated) or
 * `{ error }` with a human-readable message. Nothing here touches
 * the network or storage; `family-setup.js` owns the server calls.
 * The rules mirror `FamilyWealthStore` in `@pfo/models`, so a record
 * built here passes strict server validation — but the server still
 * re-validates and never repairs.
 */

import { parseRupeesToPaise, validateIsoDate, validateOptionalString, validateRequiredString, validateSelect } from './ux-toolkit.js';

export const INSTITUTION_KINDS = ['bank', 'broker', 'mutual-fund-amc', 'registrar', 'government', 'other'];
export const ACCOUNT_TYPES = ['Brokerage', 'MutualFund', 'Retirement', 'ProvidentFund', 'FixedDeposit', 'Other'];
export const OWNERSHIP_BASES = ['actual', 'beneficial'];
export const VALUATION_BASES = ['verified', 'manual-estimate'];
export const FAMILY_WEALTH_CURRENCY = 'INR';

export function emptyFamilyWealthRecord({ recordId, asOf }) {
    const dateError = validateIsoDate(asOf, 'As-of date');
    if (dateError) throw new RangeError(dateError);
    if (typeof recordId !== 'string' || recordId.trim() === '') {
        throw new RangeError('Family-wealth record id is required.');
    }
    return {
        format: 'pfo-family-wealth-record-v1',
        version: 1,
        recordId: recordId.trim(),
        recordedAt: new Date().toISOString(),
        asOf: new Date(asOf + 'T00:00:00.000Z').toISOString(),
        currency: FAMILY_WEALTH_CURRENCY,
        members: [],
        institutions: [],
        accounts: [],
        manualHoldings: [],
    };
}

function clone(record) {
    return JSON.parse(JSON.stringify(record));
}

function fail(error) {
    return { error };
}

export function addMember(record, { id, name, relationship, description }) {
    const nameError = validateRequiredString(name, 'Member name');
    if (nameError) return fail(nameError);
    const relationshipError = relationship === undefined || relationship === ''
        ? null : validateRequiredString(relationship, 'Relationship');
    if (relationshipError) return fail(relationshipError);
    const descriptionError = validateOptionalString(description, 'Description');
    if (descriptionError) return fail(descriptionError);
    if (typeof id !== 'string' || id.trim() === '') return fail('Member id is required.');
    if (record.members.some((member) => member.id === id)) return fail('A member with this id already exists.');
    const next = clone(record);
    next.members.push({
        id: id.trim(), name: name.trim(),
        ...(relationship ? { relationship: relationship.trim() } : {}),
        ...(description ? { description: description.trim() } : {}),
    });
    return { record: next };
}

export function addInstitution(record, { id, name, kind, description }) {
    const nameError = validateRequiredString(name, 'Institution name');
    if (nameError) return fail(nameError);
    const kindError = validateSelect(kind, INSTITUTION_KINDS, 'Institution kind');
    if (kindError) return fail(kindError);
    const descriptionError = validateOptionalString(description, 'Description');
    if (descriptionError) return fail(descriptionError);
    if (typeof id !== 'string' || id.trim() === '') return fail('Institution id is required.');
    if (record.institutions.some((institution) => institution.id === id)) return fail('An institution with this id already exists.');
    const next = clone(record);
    next.institutions.push({
        id: id.trim(), name: name.trim(), kind,
        ...(description ? { description: description.trim() } : {}),
    });
    return { record: next };
}

export function addAccount(record, { id, name, memberId, institutionId, type, ownershipBasis, fractionalSharesAllowed, description }) {
    const nameError = validateRequiredString(name, 'Account name');
    if (nameError) return fail(nameError);
    const typeError = validateSelect(type, ACCOUNT_TYPES, 'Account type');
    if (typeError) return fail(typeError);
    const ownershipError = validateSelect(ownershipBasis, OWNERSHIP_BASES, 'Ownership basis');
    if (ownershipError) return fail(ownershipError);
    if (fractionalSharesAllowed !== true && fractionalSharesAllowed !== false) {
        return fail('Fractional shares must be explicitly allowed or not allowed.');
    }
    const descriptionError = validateOptionalString(description, 'Description');
    if (descriptionError) return fail(descriptionError);
    if (typeof id !== 'string' || id.trim() === '') return fail('Account id is required.');
    if (record.accounts.some((account) => account.id === id)) return fail('An account with this id already exists.');
    if (!record.members.some((member) => member.id === memberId)) return fail('Account owner must be a member of the family.');
    if (!record.institutions.some((institution) => institution.id === institutionId)) {
        return fail('Account institution must be one of the family institutions.');
    }
    const next = clone(record);
    next.accounts.push({
        id: id.trim(), name: name.trim(), memberId, institutionId, type,
        currency: FAMILY_WEALTH_CURRENCY, ownershipBasis, fractionalSharesAllowed,
        ...(description ? { description: description.trim() } : {}),
    });
    return { record: next };
}

export function addManualHolding(record, { id, memberId, accountId, assetClass, description, valueRupees, ownershipBasis, valuationBasis, valuationSource, asOf }) {
    const classError = validateRequiredString(assetClass, 'Asset class');
    if (classError) return fail(classError);
    const descriptionError = validateRequiredString(description, 'Holding description');
    if (descriptionError) return fail(descriptionError);
    const { paise, error: valueError } = parseRupeesToPaise(valueRupees, 'Holding value');
    if (valueError) return fail(valueError);
    const ownershipError = validateSelect(ownershipBasis, OWNERSHIP_BASES, 'Ownership basis');
    if (ownershipError) return fail(ownershipError);
    const valuationError = validateSelect(valuationBasis, VALUATION_BASES, 'Valuation basis');
    if (valuationError) return fail(valuationError);
    const sourceError = validateRequiredString(valuationSource, 'Valuation source');
    if (sourceError) return fail(sourceError);
    const dateError = validateIsoDate(asOf, 'Valuation date');
    if (dateError) return fail(dateError);
    if (typeof id !== 'string' || id.trim() === '') return fail('Holding id is required.');
    if (record.manualHoldings.some((holding) => holding.id === id)) return fail('A holding with this id already exists.');
    if (!record.members.some((member) => member.id === memberId)) return fail('Holding owner must be a member of the family.');
    if (accountId !== undefined && accountId !== '' && !record.accounts.some((account) => account.id === accountId)) {
        return fail('Holding account must be one of the family accounts.');
    }
    if (asOf > record.asOf.slice(0, 10)) return fail('Holding valuation date must not be after the registry as-of date.');
    const next = clone(record);
    next.manualHoldings.push({
        id: id.trim(), memberId,
        ...(accountId ? { accountId } : {}),
        assetClass: assetClass.trim(), description: description.trim(),
        valueMinorUnits: paise, ownershipBasis, valuationBasis,
        valuationSource: valuationSource.trim(),
        asOf: new Date(asOf + 'T00:00:00.000Z').toISOString(),
        recordedAt: new Date().toISOString(),
    });
    return { record: next };
}

export function removeMember(record, memberId) {
    if (record.accounts.some((account) => account.memberId === memberId)) {
        return fail('This member still owns accounts. Remove or reassign those accounts first.');
    }
    if (record.manualHoldings.some((holding) => holding.memberId === memberId)) {
        return fail('This member still has manual holdings. Remove those holdings first.');
    }
    if (!record.members.some((member) => member.id === memberId)) return fail('Unknown member.');
    const next = clone(record);
    next.members = next.members.filter((member) => member.id !== memberId);
    return { record: next };
}

export function removeInstitution(record, institutionId) {
    if (record.accounts.some((account) => account.institutionId === institutionId)) {
        return fail('This institution still has accounts. Remove those accounts first.');
    }
    if (!record.institutions.some((institution) => institution.id === institutionId)) return fail('Unknown institution.');
    const next = clone(record);
    next.institutions = next.institutions.filter((institution) => institution.id !== institutionId);
    return { record: next };
}

export function removeAccount(record, accountId) {
    if (record.manualHoldings.some((holding) => holding.accountId === accountId)) {
        return fail('This account still has manual holdings. Remove those holdings first.');
    }
    if (!record.accounts.some((account) => account.id === accountId)) return fail('Unknown account.');
    const next = clone(record);
    next.accounts = next.accounts.filter((account) => account.id !== accountId);
    return { record: next };
}

export function removeManualHolding(record, holdingId) {
    if (!record.manualHoldings.some((holding) => holding.id === holdingId)) return fail('Unknown holding.');
    const next = clone(record);
    next.manualHoldings = next.manualHoldings.filter((holding) => holding.id !== holdingId);
    return { record: next };
}

export function setRegistryAsOf(record, asOf) {
    const dateError = validateIsoDate(asOf, 'As-of date');
    if (dateError) return { error: dateError };
    const today = new Date().toISOString().slice(0, 10);
    if (asOf > today) return { error: 'As-of date must not be in the future.' };
    for (const holding of record.manualHoldings) {
        if (asOf < holding.asOf.slice(0, 10)) {
            return { error: 'As-of date must not be before an existing holding valuation date (' + holding.asOf.slice(0, 10) + ').' };
        }
    }
    const next = clone(record);
    next.asOf = new Date(asOf + 'T00:00:00.000Z').toISOString();
    return { record: next };
}

/** Counts and manual-holding totals, split verified vs estimate. */
export function summarizeFamilyWealth(record) {
    if (!record || typeof record !== 'object') throw new TypeError('Family-wealth record is required.');
    let verifiedPaise = 0;
    let estimatePaise = 0;
    for (const holding of record.manualHoldings ?? []) {
        if (holding.valuationBasis === 'verified') verifiedPaise += holding.valueMinorUnits;
        else estimatePaise += holding.valueMinorUnits;
    }
    return {
        memberCount: record.members.length,
        institutionCount: record.institutions.length,
        accountCount: record.accounts.length,
        manualHoldingCount: record.manualHoldings.length,
        verifiedPaise,
        estimatePaise,
        manualTotalPaise: verifiedPaise + estimatePaise,
        asOf: record.asOf,
        currency: record.currency,
    };
}
