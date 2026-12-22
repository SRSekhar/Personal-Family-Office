/**
 * Shared ownership / inter-family / illiquid-uncertainty records
 * (Mission 10 F, persistence wiring).
 *
 * Plain-JS mirror of `packages/models/src/family-wealth/SharedOwnership.ts`
 * and the consolidation rules in
 * `packages/analytics/src/ConsolidatedFamilyWealthAnalysis.ts`, following
 * the dashboard mirror convention (see account-linking.js). A dashboard
 * test pins this mirror against the canonical packages so the two cannot
 * drift silently.
 *
 * Rules: ownership in integer basis points summing to at most 10000, a
 * remainder only when named (`residualOwnerLabel`); integer paise;
 * largest-remainder allocation summing exactly; illiquid assets must
 * carry an uncertainty range bracketing the value; inter-family balances
 * count individually and are excluded from consolidation (they net to
 * zero); a shared asset whose id also exists in `familyManualHoldings`
 * is the same asset recorded twice — it is excluded from the combined
 * net worth and disclosed, never counted twice.
 */
import { readStoredJson } from './workspace-snapshot.js';

export const CONSOLIDATED_FAMILY_WEALTH_STORAGE_NAMESPACE = 'pfo-os.consolidated-family-wealth.v1';
export const CONSOLIDATED_FAMILY_WEALTH_RECORDS_VERSION = 1;
const RESIDUAL_OWNER_ID = '__residual__';
const OWNERSHIP_BASES = new Set(['actual', 'beneficial']);
const VALUATION_BASES = new Set(['verified', 'manual-estimate']);

export function emptyConsolidatedFamilyWealthRecords() {
    return { version: CONSOLIDATED_FAMILY_WEALTH_RECORDS_VERSION, sharedAssets: [], sharedLiabilities: [], interFamilyBalances: [] };
}

function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function rejectUnknownKeys(record, allowed, label) {
    for (const key of Object.keys(record)) {
        if (!allowed.includes(key)) {
            throw new RangeError(`${label} has unknown field '${key}'; unknown fields are rejected rather than ignored.`);
        }
    }
}

function requireText(value, label) {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new RangeError(`${label} must be a non-empty string.`);
    }
    return value.trim();
}

function requireMinorUnits(value, label, allowZero) {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || (!allowZero && value === 0)) {
        throw new RangeError(`${label} must be a ${allowZero ? 'non-negative' : 'positive'} integer in minor units.`);
    }
    return value;
}

function requireIsoDate(value, label) {
    const text = requireText(value, label);
    const parsed = new Date(text);
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString() !== text) {
        throw new RangeError(`${label} must be a canonical ISO-8601 timestamp.`);
    }
    return text;
}

function requireBasis(value, allowed, label) {
    if (!allowed.has(value)) throw new RangeError(`${label} is unsupported; basis is never defaulted.`);
    return value;
}

function validateOwnershipShares(shares, residualOwnerLabel, label) {
    if (!Array.isArray(shares) || shares.length === 0) {
        throw new RangeError(`${label} shares must be a non-empty array.`);
    }
    const seen = new Set();
    const validated = [];
    let total = 0;
    shares.forEach((share, index) => {
        if (!isRecord(share)) throw new RangeError(`${label} shares[${index}] must be an object.`);
        rejectUnknownKeys(share, ['memberId', 'basisPoints'], `${label} shares[${index}]`);
        const memberId = requireText(share.memberId, `${label} shares[${index}].memberId`);
        if (memberId === RESIDUAL_OWNER_ID) throw new RangeError(`${label} shares[${index}].memberId is reserved.`);
        if (seen.has(memberId)) throw new RangeError(`${label} has duplicate shares for member '${memberId}'.`);
        seen.add(memberId);
        const { basisPoints } = share;
        if (!Number.isSafeInteger(basisPoints) || basisPoints < 1 || basisPoints > 10000) {
            throw new RangeError(`${label} shares[${index}].basisPoints must be an integer from 1 through 10000.`);
        }
        total += basisPoints;
        validated.push({ memberId, basisPoints });
    });
    if (total > 10000) {
        throw new RangeError(`${label} shares sum to ${total} basis points, above 10000; ownership cannot exceed the whole.`);
    }
    const residualBasisPoints = 10000 - total;
    if (residualBasisPoints > 0) {
        const labelText = requireText(
            residualOwnerLabel,
            `${label} residualOwnerLabel (shares sum to ${total} of 10000; the remainder must be named)`,
        );
        return { shares: validated, residualBasisPoints, residualOwnerLabel: labelText };
    }
    if (residualOwnerLabel !== undefined) {
        throw new RangeError(`${label} residualOwnerLabel must be absent when shares sum to 10000.`);
    }
    return { shares: validated, residualBasisPoints: 0 };
}

export function allocateByOwnershipShares(valueMinorUnits, shares, residualBasisPoints) {
    requireMinorUnits(valueMinorUnits, 'Allocated value', true);
    const owners = [
        ...shares.map((share) => ({ id: share.memberId, basisPoints: share.basisPoints })),
        ...(residualBasisPoints > 0 ? [{ id: RESIDUAL_OWNER_ID, basisPoints: residualBasisPoints }] : []),
    ];
    if (owners.reduce((sum, owner) => sum + owner.basisPoints, 0) !== 10000) {
        throw new RangeError('Ownership shares plus residual must sum to 10000 basis points.');
    }
    const parts = owners.map((owner) => {
        const exact = valueMinorUnits * owner.basisPoints;
        if (!Number.isSafeInteger(exact)) throw new RangeError('Allocated value exceeds the supported numeric range.');
        return { id: owner.id, floor: Math.floor(exact / 10000), remainder: exact % 10000 };
    });
    let leftover = valueMinorUnits - parts.reduce((sum, part) => sum + part.floor, 0);
    const ranked = [...parts].sort((a, b) => b.remainder - a.remainder || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    for (const part of ranked) {
        if (leftover <= 0) break;
        part.floor += 1;
        leftover -= 1;
    }
    return new Map(parts.map((part) => [part.id, part.floor]));
}

function validateSharedAsset(value, label) {
    if (!isRecord(value)) throw new RangeError(`${label} must be an object.`);
    rejectUnknownKeys(value, ['id', 'description', 'assetClass', 'valueMinorUnits', 'ownershipBasis',
        'valuationBasis', 'valuationSource', 'asOf', 'recordedAt', 'illiquid', 'uncertainty', 'shares',
        'residualOwnerLabel'], label);
    const valueMinorUnits = requireMinorUnits(value.valueMinorUnits, `${label} valueMinorUnits`, true);
    if (typeof value.illiquid !== 'boolean') throw new RangeError(`${label} illiquid must be a boolean.`);
    let uncertainty;
    if (value.uncertainty !== undefined) {
        if (!isRecord(value.uncertainty)) throw new RangeError(`${label} uncertainty must be an object.`);
        rejectUnknownKeys(value.uncertainty, ['lowMinorUnits', 'highMinorUnits'], `${label} uncertainty`);
        const low = requireMinorUnits(value.uncertainty.lowMinorUnits, `${label} uncertainty.lowMinorUnits`, true);
        const high = requireMinorUnits(value.uncertainty.highMinorUnits, `${label} uncertainty.highMinorUnits`, true);
        if (low > valueMinorUnits || high < valueMinorUnits) {
            throw new RangeError(`${label} uncertainty range must bracket the recorded value (${low} <= ${valueMinorUnits} <= ${high}).`);
        }
        uncertainty = { lowMinorUnits: low, highMinorUnits: high };
    }
    if (value.illiquid && uncertainty === undefined) {
        throw new RangeError(`${label} is illiquid and must carry an uncertainty range; an illiquid point value without disclosed uncertainty is refused.`);
    }
    const asOf = requireIsoDate(value.asOf, `${label} asOf`);
    const recordedAt = requireIsoDate(value.recordedAt, `${label} recordedAt`);
    if (recordedAt < asOf) throw new RangeError(`${label} cannot be recorded before its as-of date.`);
    const { shares, residualOwnerLabel } = validateOwnershipShares(value.shares, value.residualOwnerLabel, label);
    return {
        id: requireText(value.id, `${label} id`),
        description: requireText(value.description, `${label} description`),
        assetClass: requireText(value.assetClass, `${label} assetClass`),
        valueMinorUnits,
        ownershipBasis: requireBasis(value.ownershipBasis, OWNERSHIP_BASES, `${label} ownershipBasis`),
        valuationBasis: requireBasis(value.valuationBasis, VALUATION_BASES, `${label} valuationBasis`),
        valuationSource: requireText(value.valuationSource, `${label} valuationSource`),
        asOf, recordedAt, illiquid: value.illiquid,
        ...(uncertainty ? { uncertainty } : {}),
        shares,
        ...(residualOwnerLabel ? { residualOwnerLabel } : {}),
    };
}

function validateSharedLiability(value, label) {
    if (!isRecord(value)) throw new RangeError(`${label} must be an object.`);
    rejectUnknownKeys(value, ['id', 'description', 'amountMinorUnits', 'valuationBasis',
        'valuationSource', 'asOf', 'shares', 'residualOwnerLabel'], label);
    const { shares, residualOwnerLabel } = validateOwnershipShares(value.shares, value.residualOwnerLabel, label);
    return {
        id: requireText(value.id, `${label} id`),
        description: requireText(value.description, `${label} description`),
        amountMinorUnits: requireMinorUnits(value.amountMinorUnits, `${label} amountMinorUnits`, true),
        valuationBasis: requireBasis(value.valuationBasis, VALUATION_BASES, `${label} valuationBasis`),
        valuationSource: requireText(value.valuationSource, `${label} valuationSource`),
        asOf: requireIsoDate(value.asOf, `${label} asOf`),
        shares,
        ...(residualOwnerLabel ? { residualOwnerLabel } : {}),
    };
}

function validateInterFamilyBalance(value, label) {
    if (!isRecord(value)) throw new RangeError(`${label} must be an object.`);
    rejectUnknownKeys(value, ['id', 'lenderMemberId', 'borrowerMemberId', 'amountMinorUnits',
        'description', 'evidence', 'asOf'], label);
    const lenderMemberId = requireText(value.lenderMemberId, `${label} lenderMemberId`);
    const borrowerMemberId = requireText(value.borrowerMemberId, `${label} borrowerMemberId`);
    if (lenderMemberId === borrowerMemberId) {
        throw new RangeError(`${label} lender and borrower must be different members.`);
    }
    return {
        id: requireText(value.id, `${label} id`),
        lenderMemberId, borrowerMemberId,
        amountMinorUnits: requireMinorUnits(value.amountMinorUnits, `${label} amountMinorUnits`, false),
        description: requireText(value.description, `${label} description`),
        evidence: requireText(value.evidence, `${label} evidence`),
        asOf: requireIsoDate(value.asOf, `${label} asOf`),
    };
}

function validateCollection(value, label, validate) {
    if (!Array.isArray(value)) throw new RangeError(`${label} must be an array.`);
    const seen = new Set();
    return value.map((item, index) => {
        const validated = validate(item, `${label}[${index}]`);
        if (seen.has(validated.id)) throw new RangeError(`${label} has duplicate id '${validated.id}'.`);
        seen.add(validated.id);
        return validated;
    });
}

/** Strict boundary: unknown fields/versions/records refused by name. */
export function parseConsolidatedFamilyWealthRecords(value) {
    if (!isRecord(value)) throw new RangeError('Consolidated family wealth records must be an object.');
    rejectUnknownKeys(value, ['version', 'sharedAssets', 'sharedLiabilities', 'interFamilyBalances'],
        'Consolidated family wealth records');
    if (value.version !== CONSOLIDATED_FAMILY_WEALTH_RECORDS_VERSION) {
        throw new RangeError(`Consolidated family wealth records version must be ${CONSOLIDATED_FAMILY_WEALTH_RECORDS_VERSION}; got ${JSON.stringify(value.version)}.`);
    }
    return {
        version: CONSOLIDATED_FAMILY_WEALTH_RECORDS_VERSION,
        sharedAssets: validateCollection(value.sharedAssets, 'sharedAssets', validateSharedAsset),
        sharedLiabilities: validateCollection(value.sharedLiabilities, 'sharedLiabilities', validateSharedLiability),
        interFamilyBalances: validateCollection(value.interFamilyBalances, 'interFamilyBalances', validateInterFamilyBalance),
    };
}

export function serializeConsolidatedFamilyWealthRecords(records) {
    return JSON.stringify(parseConsolidatedFamilyWealthRecords(records));
}

export function readConsolidatedFamilyWealthRecords(storage) {
    if (storage.getItem(CONSOLIDATED_FAMILY_WEALTH_STORAGE_NAMESPACE) === null) {
        return emptyConsolidatedFamilyWealthRecords();
    }
    return parseConsolidatedFamilyWealthRecords(
        readStoredJson(storage, CONSOLIDATED_FAMILY_WEALTH_STORAGE_NAMESPACE));
}

/**
 * Consolidated net worth combining single-member manual holdings with
 * shared-ownership records, without double counting:
 * - manual holdings count once, for their member, by valuation basis;
 * - a shared asset reusing a manual holding's id is excluded and
 *   disclosed (same asset recorded in both places);
 * - named-residual (external co-owner) shares are disclosed, not counted;
 * - inter-family balances count per member, excluded from the family
 *   total, so member net worths sum to the family total exactly.
 */
export function consolidateFamilyNetWorth({ memberIds, manualHoldings = [], liabilities = [], records }) {
    if (!Array.isArray(manualHoldings) || !Array.isArray(liabilities)) {
        throw new RangeError('Manual holdings and liabilities must be arrays.');
    }
    if (!Array.isArray(memberIds) || memberIds.length === 0) {
        throw new RangeError('At least one family member id is required.');
    }
    const members = new Map();
    for (const memberId of memberIds) {
        const id = requireText(memberId, 'Family member id');
        if (members.has(id)) throw new RangeError(`Duplicate family member id '${id}'.`);
        members.set(id, {
            memberId: id, manualVerified: 0, manualEstimated: 0,
            sharedAssetsVerified: 0, sharedAssetsEstimated: 0, receivable: 0,
            // Beneficial-vs-legal-title split (gap wave T): actual is
            // legal title; beneficial is never merged into it. Manual
            // holdings without a recorded basis stay unspecified.
            actualAssetsVerified: 0, actualAssetsEstimated: 0,
            beneficialAssetsVerified: 0, beneficialAssetsEstimated: 0,
            unspecifiedAssetsVerified: 0, unspecifiedAssetsEstimated: 0,
            sharedLiabilitiesVerified: 0, sharedLiabilitiesEstimated: 0, payable: 0,
            cashVerified: 0, cashEstimated: 0,
            registryLiabilitiesVerified: 0, registryLiabilitiesEstimated: 0,
        });
    }
    const requireMember = (memberId, label) => {
        const acc = members.get(memberId);
        if (!acc) throw new RangeError(`${label} references unknown family member '${memberId}'.`);
        return acc;
    };
    const parsed = parseConsolidatedFamilyWealthRecords(records);
    const drillDown = [];
    const manualIds = new Set();
    for (const holding of manualHoldings) {
        const manualId = typeof holding.id === 'string' ? holding.id.trim() : '';
        if (manualId === '') throw new RangeError('Manual holding requires a non-empty id.');
        if (manualIds.has(manualId)) {
            throw new RangeError(
                `Duplicate manual holding id '${manualId}'; refusing to double-count it.`);
        }
        if (!Number.isSafeInteger(holding.valueMinorUnits) || holding.valueMinorUnits < 0) {
            throw new RangeError(
                `Manual holding '${manualId}' value must be a non-negative integer in minor units.`);
        }
        if (!['verified', 'manual-estimate'].includes(holding.valuationBasis)) {
            throw new RangeError(
                `Manual holding '${manualId}' valuationBasis must be 'verified' or 'manual-estimate'.`);
        }
        const acc = requireMember(holding.memberId, `Manual holding '${manualId}'`);
        manualIds.add(manualId);
        if (holding.valuationBasis === 'verified') acc.manualVerified += holding.valueMinorUnits;
        else acc.manualEstimated += holding.valueMinorUnits;
        if (holding.ownershipBasis !== undefined
            && !['actual', 'beneficial'].includes(holding.ownershipBasis)) {
            throw new RangeError(
                `Manual holding '${manualId}' ownershipBasis is unsupported; it is never silently reclassified.`);
        }
        const bucket = holding.ownershipBasis === 'actual' ? 'actual'
            : holding.ownershipBasis === 'beneficial' ? 'beneficial' : 'unspecified';
        const isCash = typeof holding.assetClass === 'string'
            && holding.assetClass.trim().toLowerCase() === 'cash';
        if (isCash) {
            if (holding.valuationBasis === 'verified') acc.cashVerified += holding.valueMinorUnits;
            else acc.cashEstimated += holding.valueMinorUnits;
        }
        drillDown.push({
            kind: isCash ? 'cash' : 'manual-asset', id: manualId,
            description: holding.description ?? manualId,
            assetClass: holding.assetClass ?? null,
            totalMinorUnits: holding.valueMinorUnits,
            familyShareMinorUnits: holding.valueMinorUnits, residualMinorUnits: 0,
            valuationBasis: holding.valuationBasis, ownershipBasis: holding.ownershipBasis ?? null,
            memberAllocations: [{ memberId: holding.memberId, amountMinorUnits: holding.valueMinorUnits }],
            countedInFamilyNetWorth: true,
        });
        if (holding.valuationBasis === 'verified') acc[`${bucket}AssetsVerified`] += holding.valueMinorUnits;
        else acc[`${bucket}AssetsEstimated`] += holding.valueMinorUnits;
    }
    for (const [index, liability] of liabilities.entries()) {
        if (!isRecord(liability)) throw new RangeError(`Liabilities[${index}] must be an object.`);
        const memberId = requireText(liability.memberId, `Liabilities[${index}] memberId`);
        const amount = requireMinorUnits(liability.amountMinorUnits, `Liabilities[${index}] amountMinorUnits`, true);
        if (!['verified', 'manual-estimate'].includes(liability.basis)) {
            throw new RangeError(`Liabilities[${index}] basis must be 'verified' or 'manual-estimate'; basis is never defaulted.`);
        }
        const acc = requireMember(memberId, `Liability '${liability.description ?? index}'`);
        if (liability.basis === 'verified') acc.registryLiabilitiesVerified += amount;
        else acc.registryLiabilitiesEstimated += amount;
        drillDown.push({
            kind: 'liability', id: liability.id ?? `registry-liability-${index}`,
            description: liability.description ?? 'Liability',
            totalMinorUnits: amount, familyShareMinorUnits: amount, residualMinorUnits: 0,
            valuationBasis: liability.basis, ownershipBasis: null,
            memberAllocations: [{ memberId, amountMinorUnits: amount }],
            countedInFamilyNetWorth: true,
        });
    }
    const excludedSharedAssets = [];
    let residualAssets = 0;
    let residualLiabilities = 0;
    const residualLabels = new Set();
    let illiquid = null;
    for (const asset of parsed.sharedAssets) {
        if (manualIds.has(asset.id)) {
            excludedSharedAssets.push({
                id: asset.id, description: asset.description,
                reason: 'Also recorded as a family manual holding with the same id; counted once there, excluded here to avoid double counting.',
            });
            drillDown.push({
                kind: 'shared-asset', id: asset.id, description: asset.description,
                assetClass: asset.assetClass, totalMinorUnits: asset.valueMinorUnits,
                familyShareMinorUnits: 0, residualMinorUnits: 0,
                valuationBasis: asset.valuationBasis, ownershipBasis: asset.ownershipBasis,
                illiquid: asset.illiquid,
                ...(asset.uncertainty ? { uncertainty: asset.uncertainty } : {}),
                memberAllocations: [], countedInFamilyNetWorth: false,
                exclusionReason: 'Duplicate of a manual holding with the same id; counted once there.',
            });
            continue;
        }
        const residualBasisPoints = 10000 - asset.shares.reduce((sum, s) => sum + s.basisPoints, 0);
        if (asset.residualOwnerLabel) residualLabels.add(asset.residualOwnerLabel);
        const assetAllocations = [];
        let assetResidual = 0;
        for (const [ownerId, amount] of allocateByOwnershipShares(asset.valueMinorUnits, asset.shares, residualBasisPoints)) {
            if (ownerId === RESIDUAL_OWNER_ID) assetResidual = amount;
            else assetAllocations.push({ memberId: ownerId, amountMinorUnits: amount });
            if (ownerId === RESIDUAL_OWNER_ID) residualAssets += amount;
            else {
                const acc = requireMember(ownerId, `Shared asset '${asset.id}'`);
                if (asset.valuationBasis === 'verified') acc.sharedAssetsVerified += amount;
                else acc.sharedAssetsEstimated += amount;
                const bucket = asset.ownershipBasis === 'beneficial' ? 'beneficial' : 'actual';
                if (asset.valuationBasis === 'verified') acc[`${bucket}AssetsVerified`] += amount;
                else acc[`${bucket}AssetsEstimated`] += amount;
            }
        }
        if (asset.illiquid && asset.uncertainty) {
            const familyShare = (v) => v - (allocateByOwnershipShares(v, asset.shares, residualBasisPoints).get(RESIDUAL_OWNER_ID) ?? 0);
            illiquid = illiquid ?? { lowMinorUnits: 0, recordedMinorUnits: 0, highMinorUnits: 0 };
            illiquid.lowMinorUnits += familyShare(asset.uncertainty.lowMinorUnits);
            illiquid.recordedMinorUnits += familyShare(asset.valueMinorUnits);
            illiquid.highMinorUnits += familyShare(asset.uncertainty.highMinorUnits);
        }
        drillDown.push({
            kind: 'shared-asset', id: asset.id, description: asset.description,
            assetClass: asset.assetClass, totalMinorUnits: asset.valueMinorUnits,
            familyShareMinorUnits: assetAllocations.reduce((sum, a) => sum + a.amountMinorUnits, 0),
            residualMinorUnits: assetResidual,
            ...(asset.residualOwnerLabel ? { residualOwnerLabel: asset.residualOwnerLabel } : {}),
            valuationBasis: asset.valuationBasis, ownershipBasis: asset.ownershipBasis,
            illiquid: asset.illiquid,
            ...(asset.uncertainty ? { uncertainty: asset.uncertainty } : {}),
            memberAllocations: assetAllocations, countedInFamilyNetWorth: true,
        });
    }
    for (const liability of parsed.sharedLiabilities) {
        const residualBasisPoints = 10000 - liability.shares.reduce((sum, s) => sum + s.basisPoints, 0);
        if (liability.residualOwnerLabel) residualLabels.add(liability.residualOwnerLabel);
        const liabilityAllocations = [];
        let liabilityResidual = 0;
        for (const [ownerId, amount] of allocateByOwnershipShares(liability.amountMinorUnits, liability.shares, residualBasisPoints)) {
            if (ownerId === RESIDUAL_OWNER_ID) liabilityResidual = amount;
            else liabilityAllocations.push({ memberId: ownerId, amountMinorUnits: amount });
            if (ownerId === RESIDUAL_OWNER_ID) residualLiabilities += amount;
            else {
                const acc = requireMember(ownerId, `Shared liability '${liability.id}'`);
                if (liability.valuationBasis === 'verified') acc.sharedLiabilitiesVerified += amount;
                else acc.sharedLiabilitiesEstimated += amount;
            }
        }
        drillDown.push({
            kind: 'shared-liability', id: liability.id, description: liability.description,
            totalMinorUnits: liability.amountMinorUnits,
            familyShareMinorUnits: liabilityAllocations.reduce((sum, a) => sum + a.amountMinorUnits, 0),
            residualMinorUnits: liabilityResidual,
            ...(liability.residualOwnerLabel ? { residualOwnerLabel: liability.residualOwnerLabel } : {}),
            valuationBasis: liability.valuationBasis, ownershipBasis: null,
            memberAllocations: liabilityAllocations, countedInFamilyNetWorth: true,
        });
    }
    let interFamilyExcluded = 0;
    for (const balance of parsed.interFamilyBalances) {
        requireMember(balance.lenderMemberId, `Inter-family balance '${balance.id}'`).receivable += balance.amountMinorUnits;
        requireMember(balance.borrowerMemberId, `Inter-family balance '${balance.id}'`).payable += balance.amountMinorUnits;
        interFamilyExcluded += balance.amountMinorUnits;
        drillDown.push({
            kind: 'inter-family', id: balance.id, description: balance.description,
            totalMinorUnits: balance.amountMinorUnits, familyShareMinorUnits: 0, residualMinorUnits: 0,
            valuationBasis: null, ownershipBasis: null,
            memberAllocations: [
                { memberId: balance.lenderMemberId, amountMinorUnits: balance.amountMinorUnits },
                { memberId: balance.borrowerMemberId, amountMinorUnits: -balance.amountMinorUnits },
            ],
            countedInFamilyNetWorth: false,
            exclusionReason: 'Inter-family balance: counted for each member, excluded from consolidated family net worth where it nets to zero.',
        });
    }
    const memberResults = [...members.values()].map((acc) => {
        const netWorthVerified = acc.manualVerified + acc.sharedAssetsVerified + acc.receivable
            - acc.sharedLiabilitiesVerified - acc.registryLiabilitiesVerified - acc.payable;
        return {
            ...acc,
            ownershipSplit: {
                actual: { assetsVerifiedMinorUnits: acc.actualAssetsVerified, assetsEstimatedMinorUnits: acc.actualAssetsEstimated },
                beneficial: { assetsVerifiedMinorUnits: acc.beneficialAssetsVerified, assetsEstimatedMinorUnits: acc.beneficialAssetsEstimated },
                unspecified: { assetsVerifiedMinorUnits: acc.unspecifiedAssetsVerified, assetsEstimatedMinorUnits: acc.unspecifiedAssetsEstimated },
            },
            netWorthVerifiedMinorUnits: netWorthVerified,
            netWorthIncludingEstimatesMinorUnits: netWorthVerified
                + acc.manualEstimated + acc.sharedAssetsEstimated
                - acc.sharedLiabilitiesEstimated - acc.registryLiabilitiesEstimated,
        };
    });
    const sum = (pick) => memberResults.reduce((total, m) => total + pick(m), 0);
    const identity = (assets, liabilitiesTotal, netWorth) => ({
        assetsMinorUnits: assets, liabilitiesMinorUnits: liabilitiesTotal,
        netWorthMinorUnits: netWorth,
        differenceMinorUnits: assets - liabilitiesTotal - netWorth,
        identityHolds: assets - liabilitiesTotal === netWorth,
    });
    const familyAssetsVerified = sum((m) => m.manualVerified + m.sharedAssetsVerified);
    const familyAssetsIncluding = familyAssetsVerified
        + sum((m) => m.manualEstimated + m.sharedAssetsEstimated);
    const familyLiabilitiesVerified = sum((m) => m.sharedLiabilitiesVerified + m.registryLiabilitiesVerified);
    const familyLiabilitiesIncluding = familyLiabilitiesVerified
        + sum((m) => m.sharedLiabilitiesEstimated + m.registryLiabilitiesEstimated);
    const familyNetWorthVerified = familyAssetsVerified - familyLiabilitiesVerified;
    const familyNetWorthIncluding = familyAssetsIncluding - familyLiabilitiesIncluding;
    const exceptions = [
        ...excludedSharedAssets.map((item) => `Excluded to avoid double counting: ${item.description} — ${item.reason}`),
        ...(interFamilyExcluded > 0
            ? ['Inter-family balances count per member and are excluded from consolidated family net worth, where they net to zero.'] : []),
        ...(residualAssets > 0 || residualLiabilities > 0
            ? ['Named residual (external co-owner) shares are disclosed and never counted as family wealth.'] : []),
        'Verified net worth excludes manual estimates; including-estimates adds them and is labelled as such.',
        ...(illiquid ? ['Illiquid shared assets carry a disclosed uncertainty band; the recorded value is not adjusted by the band.'] : []),
        'Scope: manual holdings (including manual cash), shared ownership and registry liabilities supplied to this view. Ledger holdings and account cash are reconciled in family wealth / portfolio snapshot, not added here, to avoid double counting.',
    ];
    const reconciliation = {
        verified: identity(familyAssetsVerified, familyLiabilitiesVerified, familyNetWorthVerified),
        includingEstimates: identity(familyAssetsIncluding, familyLiabilitiesIncluding, familyNetWorthIncluding),
        memberSumVerifiedMinorUnits: sum((m) => m.netWorthVerifiedMinorUnits),
        memberSumIncludingEstimatesMinorUnits: sum((m) => m.netWorthIncludingEstimatesMinorUnits),
        memberSumEqualsFamily: sum((m) => m.netWorthVerifiedMinorUnits) === familyNetWorthVerified
            && sum((m) => m.netWorthIncludingEstimatesMinorUnits) === familyNetWorthIncluding,
        components: {
            manualAssetsVerifiedMinorUnits: sum((m) => m.manualVerified),
            manualAssetsEstimatedMinorUnits: sum((m) => m.manualEstimated),
            cashVerifiedMinorUnits: sum((m) => m.cashVerified),
            cashEstimatedMinorUnits: sum((m) => m.cashEstimated),
            sharedAssetsVerifiedMinorUnits: sum((m) => m.sharedAssetsVerified),
            sharedAssetsEstimatedMinorUnits: sum((m) => m.sharedAssetsEstimated),
            sharedLiabilitiesVerifiedMinorUnits: sum((m) => m.sharedLiabilitiesVerified),
            sharedLiabilitiesEstimatedMinorUnits: sum((m) => m.sharedLiabilitiesEstimated),
            registryLiabilitiesVerifiedMinorUnits: sum((m) => m.registryLiabilitiesVerified),
            registryLiabilitiesEstimatedMinorUnits: sum((m) => m.registryLiabilitiesEstimated),
            interFamilyExcludedMinorUnits: interFamilyExcluded,
            residualAssetsMinorUnits: residualAssets,
            residualLiabilitiesMinorUnits: residualLiabilities,
        },
        exceptions,
    };
    return {
        members: memberResults,
        drillDown,
        reconciliation,
        family: {
            manualVerifiedMinorUnits: sum((m) => m.manualVerified),
            manualEstimatedMinorUnits: sum((m) => m.manualEstimated),
            sharedAssetsVerifiedMinorUnits: sum((m) => m.sharedAssetsVerified),
            sharedAssetsEstimatedMinorUnits: sum((m) => m.sharedAssetsEstimated),
            sharedLiabilitiesVerifiedMinorUnits: sum((m) => m.sharedLiabilitiesVerified),
            sharedLiabilitiesEstimatedMinorUnits: sum((m) => m.sharedLiabilitiesEstimated),
            // Receivables/payables cancel across members: excluded here.
            cashVerifiedMinorUnits: sum((m) => m.cashVerified),
            cashEstimatedMinorUnits: sum((m) => m.cashEstimated),
            registryLiabilitiesVerifiedMinorUnits: sum((m) => m.registryLiabilitiesVerified),
            registryLiabilitiesEstimatedMinorUnits: sum((m) => m.registryLiabilitiesEstimated),
            netWorthVerifiedMinorUnits: familyNetWorthVerified,
            netWorthIncludingEstimatesMinorUnits: familyNetWorthIncluding,
            interFamilyExcludedMinorUnits: interFamilyExcluded,
            residualAssetsMinorUnits: residualAssets,
            residualLiabilitiesMinorUnits: residualLiabilities,
            residualOwnerLabels: [...residualLabels],
            illiquidUncertainty: illiquid,
            excludedSharedAssets,
            ownershipSplit: {
                actual: {
                    assetsVerifiedMinorUnits: sum((m) => m.ownershipSplit.actual.assetsVerifiedMinorUnits),
                    assetsEstimatedMinorUnits: sum((m) => m.ownershipSplit.actual.assetsEstimatedMinorUnits),
                },
                beneficial: {
                    assetsVerifiedMinorUnits: sum((m) => m.ownershipSplit.beneficial.assetsVerifiedMinorUnits),
                    assetsEstimatedMinorUnits: sum((m) => m.ownershipSplit.beneficial.assetsEstimatedMinorUnits),
                },
                unspecified: {
                    assetsVerifiedMinorUnits: sum((m) => m.ownershipSplit.unspecified.assetsVerifiedMinorUnits),
                    assetsEstimatedMinorUnits: sum((m) => m.ownershipSplit.unspecified.assetsEstimatedMinorUnits),
                },
            },
            // Shared liabilities carry no ownership basis: disclosed
            // un-split rather than assigned legal/beneficial.
            liabilitiesOwnershipBasisNotRecorded: {
                verifiedMinorUnits: sum((m) => m.sharedLiabilitiesVerified),
                estimatedMinorUnits: sum((m) => m.sharedLiabilitiesEstimated),
            },
        },
    };
}
