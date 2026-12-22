/**
 * Property and illiquid assets — dashboard collection (Mission 11 L).
 *
 * Browser mirror of the canonical registry in
 * `packages/models/src/family-wealth/IlliquidAssetRegistry.ts`: same
 * record shape, same fail-closed rules (evidenced acquisition,
 * bracketed valuation uncertainty, basis-point shares with named
 * residual, no events before acquisition or after disposal). The
 * backup payload carries the assets array as the optional v16
 * collection `illiquidAssets`; absent in older backups, preserved on
 * restore. Analysis of record is `analyzeIlliquidAssets` in
 * `@pfo/analytics`; `summarizeIlliquidAssets` here is presentation
 * arithmetic only (latest recorded valuation, cost basis, net income)
 * and never substitutes cost for a missing valuation. Summary totals
 * are the family's ownership share only (named residual excluded,
 * largest-remainder allocation matching the canonical engine) and are
 * separated by currency: the headline totals are INR only, other
 * currencies are reported per-currency and never summed into INR
 * (audit S4 finding 2).
 */

import { allocateByOwnershipShares } from './family-shared-ownership.js';
import { readStoredJson } from './workspace-snapshot.js';

export const ILLIQUID_ASSETS_STORAGE_NAMESPACE = 'pfo-os.illiquid-assets.v1';
export const ILLIQUID_ASSET_KINDS = ['property', 'gold', 'vehicle', 'private-equity', 'other-illiquid'];

const ASSET_KEYS = ['id', 'kind', 'name', 'currency', 'detailLabel', 'locationLabel',
    'quantityLabel', 'ownershipBasis', 'shares', 'residualOwnerLabel', 'acquisition',
    'improvements', 'linkedLoanIds', 'incomeExpenseEvents', 'valuations', 'depreciation', 'disposal'];

function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fail(message) {
    throw new Error(`The illiquid-assets collection is invalid: ${message} No records were imported.`);
}

function requireText(value, label) {
    if (typeof value !== 'string' || value.trim() === '') fail(`${label} must be a non-empty string.`);
    return value.trim();
}

function requireMinorUnits(value, label, allowZero) {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0
        || (!allowZero && value === 0)) {
        fail(`${label} must be a ${allowZero ? 'non-negative' : 'positive'} integer in minor units.`);
    }
    return value;
}

function requireIsoDate(value, label) {
    const text = requireText(value, label);
    if (!Number.isFinite(Date.parse(text)) || new Date(text).toISOString() !== text) {
        fail(`${label} must be a canonical ISO-8601 timestamp.`);
    }
    return text;
}

function rejectUnknownKeys(record, allowed, label) {
    for (const key of Object.keys(record)) {
        if (!allowed.includes(key)) fail(`${label} has unknown field '${key}'.`);
    }
}

function validateShares(asset, label) {
    if (!Array.isArray(asset.shares) || asset.shares.length === 0) {
        fail(`${label} shares must be a non-empty array.`);
    }
    const seen = new Set();
    let total = 0;
    for (const [index, share] of asset.shares.entries()) {
        const shareLabel = `${label} shares[${index}]`;
        if (!isRecord(share)) fail(`${shareLabel} must be an object.`);
        rejectUnknownKeys(share, ['memberId', 'basisPoints'], shareLabel);
        const memberId = requireText(share.memberId, `${shareLabel}.memberId`);
        if (memberId === '__residual__') fail(`${shareLabel}.memberId is reserved.`);
        if (seen.has(memberId)) fail(`${label} has duplicate shares for member '${memberId}'.`);
        seen.add(memberId);
        if (!Number.isSafeInteger(share.basisPoints) || share.basisPoints < 1
            || share.basisPoints > 10000) {
            fail(`${shareLabel}.basisPoints must be an integer from 1 through 10000.`);
        }
        total += share.basisPoints;
    }
    if (total > 10000) fail(`${label} shares sum to ${total} basis points, above 10000.`);
    if (total < 10000) requireText(asset.residualOwnerLabel, `${label} residualOwnerLabel`);
    else if (asset.residualOwnerLabel !== undefined) {
        fail(`${label} residualOwnerLabel must be absent when shares sum to 10000.`);
    }
}

function validateDatedCollection(items, label, acquisitionDate, disposalDate, validateItem) {
    if (!Array.isArray(items)) fail(`${label} must be an array.`);
    const seen = new Set();
    for (const [index, item] of items.entries()) {
        const itemLabel = `${label}[${index}]`;
        if (!isRecord(item)) fail(`${itemLabel} must be an object.`);
        const id = requireText(item.id, `${itemLabel}.id`);
        if (seen.has(id)) fail(`${label} has duplicate id '${id}'.`);
        seen.add(id);
        validateItem(item, itemLabel);
        const date = item.date ?? item.asOf;
        if (date < acquisitionDate) fail(`${itemLabel} cannot predate acquisition.`);
        if (disposalDate && date > disposalDate) fail(`${itemLabel} postdates disposal.`);
    }
}

export function validateIlliquidAssetCollection(assets) {
    if (!Array.isArray(assets)) fail('illiquidAssets must be an array.');
    const seen = new Set();
    const normalizedAssets = [];
    for (const [index, asset] of assets.entries()) {
        const label = `illiquidAssets[${index}]`;
        if (!isRecord(asset)) fail(`${label} must be an object.`);
        rejectUnknownKeys(asset, ASSET_KEYS, label);
        const id = requireText(asset.id, `${label}.id`);
        if (seen.has(id)) fail(`illiquidAssets has duplicate id '${id}'.`);
        seen.add(id);
        if (!ILLIQUID_ASSET_KINDS.includes(asset.kind)) {
            fail(`${label}.kind must be one of ${ILLIQUID_ASSET_KINDS.join(', ')}.`);
        }
        requireText(asset.name, `${label}.name`);
        const currency = typeof asset.currency === 'string' ? asset.currency.trim() : '';
        if (!/^[A-Z]{3}$/.test(currency)) {
            fail(`${label}.currency must be a three-letter currency code.`);
        }
        for (const key of ['detailLabel', 'locationLabel', 'quantityLabel']) {
            if (asset[key] !== undefined) requireText(asset[key], `${label}.${key}`);
        }
        if (!['actual', 'beneficial'].includes(asset.ownershipBasis)) {
            fail(`${label}.ownershipBasis must be 'actual' or 'beneficial'.`);
        }
        validateShares(asset, label);
        if (!isRecord(asset.acquisition)) fail(`${label}.acquisition must be an object.`);
        rejectUnknownKeys(asset.acquisition,
            ['date', 'purchaseCostMinorUnits', 'registrationCostMinorUnits',
                'otherAcquisitionCostMinorUnits', 'evidence'], `${label}.acquisition`);
        const acquisitionDate = requireIsoDate(asset.acquisition.date, `${label}.acquisition.date`);
        requireMinorUnits(asset.acquisition.purchaseCostMinorUnits,
            `${label}.acquisition.purchaseCostMinorUnits`, false);
        requireMinorUnits(asset.acquisition.registrationCostMinorUnits,
            `${label}.acquisition.registrationCostMinorUnits`, true);
        requireMinorUnits(asset.acquisition.otherAcquisitionCostMinorUnits,
            `${label}.acquisition.otherAcquisitionCostMinorUnits`, true);
        requireText(asset.acquisition.evidence, `${label}.acquisition.evidence`);

        let disposalDate = null;
        if (asset.disposal !== undefined) {
            if (!isRecord(asset.disposal)) fail(`${label}.disposal must be an object.`);
            rejectUnknownKeys(asset.disposal,
                ['date', 'proceedsMinorUnits', 'disposalCostMinorUnits', 'evidence'],
                `${label}.disposal`);
            disposalDate = requireIsoDate(asset.disposal.date, `${label}.disposal.date`);
            if (disposalDate < acquisitionDate) fail(`${label}.disposal cannot predate acquisition.`);
            requireMinorUnits(asset.disposal.proceedsMinorUnits, `${label}.disposal.proceedsMinorUnits`, true);
            requireMinorUnits(asset.disposal.disposalCostMinorUnits, `${label}.disposal.disposalCostMinorUnits`, true);
            requireText(asset.disposal.evidence, `${label}.disposal.evidence`);
        }

        validateDatedCollection(asset.improvements, `${label}.improvements`,
            acquisitionDate, disposalDate, (item, itemLabel) => {
                rejectUnknownKeys(item,
                    ['id', 'date', 'amountMinorUnits', 'description', 'evidence', 'capitalised'],
                    itemLabel);
                requireIsoDate(item.date, `${itemLabel}.date`);
                requireMinorUnits(item.amountMinorUnits, `${itemLabel}.amountMinorUnits`, false);
                requireText(item.description, `${itemLabel}.description`);
                requireText(item.evidence, `${itemLabel}.evidence`);
                if (typeof item.capitalised !== 'boolean') {
                    fail(`${itemLabel}.capitalised must be a boolean.`);
                }
            });
        if (!Array.isArray(asset.linkedLoanIds)
            || asset.linkedLoanIds.some((loanId) => typeof loanId !== 'string' || loanId.trim() === '')
            || new Set(asset.linkedLoanIds.map((loanId) => loanId.trim())).size
                !== asset.linkedLoanIds.length) {
            fail(`${label}.linkedLoanIds must be an array of unique non-empty ids.`);
        }
        validateDatedCollection(asset.incomeExpenseEvents, `${label}.incomeExpenseEvents`,
            acquisitionDate, disposalDate, (item, itemLabel) => {
                rejectUnknownKeys(item,
                    ['id', 'date', 'kind', 'amountMinorUnits', 'description', 'evidence'], itemLabel);
                requireIsoDate(item.date, `${itemLabel}.date`);
                if (!['rental-income', 'other-income', 'expense'].includes(item.kind)) {
                    fail(`${itemLabel}.kind must be 'rental-income', 'other-income' or 'expense'.`);
                }
                requireMinorUnits(item.amountMinorUnits, `${itemLabel}.amountMinorUnits`, false);
                requireText(item.description, `${itemLabel}.description`);
                requireText(item.evidence, `${itemLabel}.evidence`);
            });
        validateDatedCollection(asset.valuations, `${label}.valuations`,
            acquisitionDate, disposalDate, (item, itemLabel) => {
                rejectUnknownKeys(item,
                    ['id', 'asOf', 'recordedAt', 'valueMinorUnits', 'valuationBasis',
                        'valuationSource', 'uncertainty'], itemLabel);
                requireIsoDate(item.asOf, `${itemLabel}.asOf`);
                const recordedAt = requireIsoDate(item.recordedAt, `${itemLabel}.recordedAt`);
                if (recordedAt < item.asOf) {
                    fail(`${itemLabel} cannot be recorded before its as-of date.`);
                }
                requireMinorUnits(item.valueMinorUnits, `${itemLabel}.valueMinorUnits`, true);
                if (!['verified', 'manual-estimate'].includes(item.valuationBasis)) {
                    fail(`${itemLabel}.valuationBasis must be 'verified' or 'manual-estimate'.`);
                }
                requireText(item.valuationSource, `${itemLabel}.valuationSource`);
                if (!isRecord(item.uncertainty)) {
                    fail(`${itemLabel}.uncertainty is required for illiquid valuations.`);
                }
                rejectUnknownKeys(item.uncertainty, ['lowMinorUnits', 'highMinorUnits'],
                    `${itemLabel}.uncertainty`);
                const low = requireMinorUnits(item.uncertainty.lowMinorUnits,
                    `${itemLabel}.uncertainty.lowMinorUnits`, true);
                const high = requireMinorUnits(item.uncertainty.highMinorUnits,
                    `${itemLabel}.uncertainty.highMinorUnits`, true);
                if (low > item.valueMinorUnits || high < item.valueMinorUnits) {
                    fail(`${itemLabel}.uncertainty must bracket the recorded value.`);
                }
            });
        if (asset.depreciation !== undefined) {
            if (!isRecord(asset.depreciation)) fail(`${label}.depreciation must be an object.`);
            rejectUnknownKeys(asset.depreciation,
                ['method', 'startDate', 'usefulLifeYears', 'salvageValueMinorUnits', 'assumptionLabel'],
                `${label}.depreciation`);
            if (asset.depreciation.method !== 'straight-line') {
                fail(`${label}.depreciation.method must be 'straight-line'.`);
            }
            const startDate = requireIsoDate(asset.depreciation.startDate,
                `${label}.depreciation.startDate`);
            if (startDate < acquisitionDate) {
                fail(`${label}.depreciation cannot start before acquisition.`);
            }
            if (typeof asset.depreciation.usefulLifeYears !== 'number'
                || !Number.isFinite(asset.depreciation.usefulLifeYears)
                || asset.depreciation.usefulLifeYears <= 0
                || asset.depreciation.usefulLifeYears > 200) {
                fail(`${label}.depreciation.usefulLifeYears must be a number in (0, 200].`);
            }
            requireMinorUnits(asset.depreciation.salvageValueMinorUnits,
                `${label}.depreciation.salvageValueMinorUnits`, true);
            requireText(asset.depreciation.assumptionLabel, `${label}.depreciation.assumptionLabel`);
        }
        // Return a normalized copy (text trimmed, absent optionals
        // dropped), matching the canonical registry parser, so stored
        // and restored records never carry padded ids or labels that
        // would split identity (e.g. ' loan-1 ' vs 'loan-1').
        const normalized = structuredClone(asset);
        normalized.id = normalized.id.trim();
        normalized.name = normalized.name.trim();
        normalized.currency = currency;
        if (normalized.detailLabel === undefined) delete normalized.detailLabel;
        else normalized.detailLabel = normalized.detailLabel.trim();
        if (normalized.locationLabel === undefined) delete normalized.locationLabel;
        else normalized.locationLabel = normalized.locationLabel.trim();
        if (normalized.quantityLabel === undefined) delete normalized.quantityLabel;
        else normalized.quantityLabel = normalized.quantityLabel.trim();
        if (normalized.residualOwnerLabel === undefined) delete normalized.residualOwnerLabel;
        else normalized.residualOwnerLabel = normalized.residualOwnerLabel.trim();
        normalized.shares = normalized.shares.map((share) => ({
            memberId: share.memberId.trim(), basisPoints: share.basisPoints,
        }));
        normalized.acquisition.evidence = normalized.acquisition.evidence.trim();
        for (const item of [...normalized.improvements, ...normalized.incomeExpenseEvents]) {
            item.id = item.id.trim();
            item.description = item.description.trim();
            item.evidence = item.evidence.trim();
        }
        normalized.linkedLoanIds = normalized.linkedLoanIds.map((loanId) => loanId.trim());
        for (const item of normalized.valuations) {
            item.id = item.id.trim();
            item.valuationSource = item.valuationSource.trim();
        }
        if (normalized.depreciation === undefined) delete normalized.depreciation;
        else normalized.depreciation.assumptionLabel =
            normalized.depreciation.assumptionLabel.trim();
        if (normalized.disposal === undefined) delete normalized.disposal;
        else normalized.disposal.evidence = normalized.disposal.evidence.trim();
        normalizedAssets.push(normalized);
    }
    return normalizedAssets;
}

export function readIlliquidAssets(storage) {
    if (storage.getItem(ILLIQUID_ASSETS_STORAGE_NAMESPACE) === null) {
        return { ok: true, present: false, assets: [] };
    }
    try {
        return {
            ok: true, present: true,
            assets: validateIlliquidAssetCollection(
                readStoredJson(storage, ILLIQUID_ASSETS_STORAGE_NAMESPACE, [])),
        };
    } catch {
        return { ok: false, present: true, assets: [] };
    }
}

/** Presentation summary; canonical analysis lives in @pfo/analytics. */
export function summarizeIlliquidAssets(assets, asOfIso) {
    requireIsoDate(asOfIso, 'Illiquid summary asOf');
    assets = validateIlliquidAssetCollection(assets);
    const familyShare = (asset, amountMinorUnits) => {
        if (amountMinorUnits === null) return null;
        const residualBasisPoints = 10000
            - asset.shares.reduce((sum, share) => sum + share.basisPoints, 0);
        const sign = amountMinorUnits < 0 ? -1 : 1;
        const parts = allocateByOwnershipShares(
            Math.abs(amountMinorUnits), asset.shares, residualBasisPoints);
        let family = 0;
        for (const [ownerId, amount] of parts) {
            if (ownerId !== '__residual__') family += amount;
        }
        return sign * family;
    };
    const rows = assets.map((asset) => {
        const disposed = asset.disposal !== undefined && asset.disposal.date <= asOfIso;
        const cutoff = disposed ? asset.disposal.date : asOfIso;
        const fullCostBasisMinorUnits = asset.acquisition.purchaseCostMinorUnits
            + asset.acquisition.registrationCostMinorUnits
            + asset.acquisition.otherAcquisitionCostMinorUnits
            + asset.improvements
                .filter((item) => item.capitalised && item.date <= cutoff)
                .reduce((sum, item) => sum + item.amountMinorUnits, 0);
        const latestValuation = asset.valuations
            .filter((valuation) => valuation.asOf <= cutoff)
            .sort((a, b) => (a.asOf < b.asOf ? -1 : a.asOf > b.asOf ? 1
                : a.recordedAt < b.recordedAt ? -1 : a.recordedAt > b.recordedAt ? 1 : 0))
            .at(-1) ?? null;
        const fullNetIncomeMinorUnits = asset.incomeExpenseEvents
            .filter((event) => event.date <= cutoff)
            .reduce((sum, event) => sum + (event.kind === 'expense'
                ? -event.amountMinorUnits : event.amountMinorUnits), 0);
        const fullValueMinorUnits = disposed ? null : latestValuation?.valueMinorUnits ?? null;
        return {
            id: asset.id, kind: asset.kind, name: asset.name, currency: asset.currency,
            disposed,
            // Headline row figures are the family ownership share; the
            // full-asset figures are kept alongside, never summed in.
            costBasisMinorUnits: familyShare(asset, fullCostBasisMinorUnits),
            fullCostBasisMinorUnits,
            latestValuation,
            valueMinorUnits: familyShare(asset, fullValueMinorUnits),
            fullValueMinorUnits,
            netIncomeMinorUnits: familyShare(asset, fullNetIncomeMinorUnits),
            fullNetIncomeMinorUnits,
            residualOwnerLabel: asset.residualOwnerLabel ?? null,
            linkedLoanIds: asset.linkedLoanIds,
        };
    });
    const current = rows.filter((row) => !row.disposed);
    const byCurrency = {};
    for (const row of rows) {
        byCurrency[row.currency] ??= {
            verifiedValueMinorUnits: 0, includingEstimatesValueMinorUnits: 0,
            costBasisMinorUnits: 0, netIncomeMinorUnits: 0,
        };
        const bucket = byCurrency[row.currency];
        bucket.netIncomeMinorUnits += row.netIncomeMinorUnits;
        if (!row.disposed) {
            bucket.costBasisMinorUnits += row.costBasisMinorUnits;
            bucket.includingEstimatesValueMinorUnits += row.valueMinorUnits ?? 0;
            if (row.latestValuation?.valuationBasis === 'verified') {
                bucket.verifiedValueMinorUnits += row.valueMinorUnits ?? 0;
            }
        }
    }
    const inr = byCurrency.INR ?? {
        verifiedValueMinorUnits: 0, includingEstimatesValueMinorUnits: 0,
        costBasisMinorUnits: 0, netIncomeMinorUnits: 0,
    };
    return {
        rows,
        currentCount: current.length,
        valuedCount: current.filter((row) => row.valueMinorUnits !== null).length,
        // Headline totals: INR family share only. Other currencies live
        // in byCurrency and are never converted or summed into INR.
        verifiedValueMinorUnits: inr.verifiedValueMinorUnits,
        includingEstimatesValueMinorUnits: inr.includingEstimatesValueMinorUnits,
        costBasisMinorUnits: inr.costBasisMinorUnits,
        netIncomeMinorUnits: inr.netIncomeMinorUnits,
        byCurrency,
    };
}

/**
 * Build one validated registry record from create/edit form input.
 * Amounts arrive in integer paise (the form converts rupees exactly);
 * editing preserves improvements, income/expense events, linked
 * loans, depreciation and disposal, and appends a valuation only
 * when the form supplies one. Nothing is defaulted or invented:
 * shares, evidence and uncertainty must be entered explicitly.
 */
export function buildIlliquidAssetRecord(input, existing = null) {
    const shares = String(input.sharesText ?? '').split(',').map((part) => part.trim())
        .filter(Boolean).map((part) => {
            const pieces = part.split(':').map((piece) => piece.trim());
            const [memberId, basisPoints] = pieces.length === 2 ? pieces : [];
            if (!memberId || !/^\d+$/.test(basisPoints ?? '')) {
                fail(`shares entry '${part}' must look like memberId:basisPoints.`);
            }
            return { memberId, basisPoints: Number(basisPoints) };
        });
    const acquisitionDate = `${input.acquisitionDate}T00:00:00.000Z`;
    const valuations = [...(existing?.valuations ?? [])];
    if (input.valuationValueMinorUnits !== null && input.valuationValueMinorUnits !== undefined) {
        valuations.push({
            id: input.valuationId,
            asOf: `${input.valuationAsOfDate}T00:00:00.000Z`,
            recordedAt: input.recordedAt,
            valueMinorUnits: input.valuationValueMinorUnits,
            valuationBasis: input.valuationBasis,
            valuationSource: input.valuationSource,
            uncertainty: {
                lowMinorUnits: input.valuationLowMinorUnits,
                highMinorUnits: input.valuationHighMinorUnits,
            },
        });
    }
    const record = {
        id: existing?.id ?? input.id,
        kind: input.kind,
        name: input.name,
        currency: input.currency,
        // The form has no detail/quantity fields; editing must not
        // silently drop labels recorded via backup import.
        ...((input.detailLabel ?? existing?.detailLabel)
            ? { detailLabel: input.detailLabel ?? existing.detailLabel } : {}),
        ...(input.locationLabel ? { locationLabel: input.locationLabel } : {}),
        ...((input.quantityLabel ?? existing?.quantityLabel)
            ? { quantityLabel: input.quantityLabel ?? existing.quantityLabel } : {}),
        ownershipBasis: input.ownershipBasis,
        shares,
        ...(input.residualOwnerLabel ? { residualOwnerLabel: input.residualOwnerLabel } : {}),
        acquisition: {
            date: acquisitionDate,
            purchaseCostMinorUnits: input.purchaseCostMinorUnits,
            registrationCostMinorUnits: input.registrationCostMinorUnits,
            otherAcquisitionCostMinorUnits: input.otherAcquisitionCostMinorUnits,
            evidence: input.acquisitionEvidence,
        },
        improvements: existing?.improvements ?? [],
        linkedLoanIds: existing?.linkedLoanIds ?? [],
        incomeExpenseEvents: existing?.incomeExpenseEvents ?? [],
        valuations,
        ...(existing?.depreciation ? { depreciation: existing.depreciation } : {}),
        ...(existing?.disposal ? { disposal: existing.disposal } : {}),
    };
    return validateIlliquidAssetCollection([record])[0];
}

/** Insert or replace one asset by id; the whole registry revalidates. */
export function upsertIlliquidAsset(assets, record) {
    const validated = validateIlliquidAssetCollection(assets);
    const [checked] = validateIlliquidAssetCollection([record]);
    const next = validated.some((item) => item.id === checked.id)
        ? validated.map((item) => (item.id === checked.id ? checked : item))
        : [...validated, checked];
    return validateIlliquidAssetCollection(next);
}

/**
 * Subcollection editing (gap wave U): improvements, income/expense
 * events, linked loans and disposal are editable in the UI. Every
 * mutation revalidates the whole registry (dates within
 * acquisition..disposal, evidence required, duplicates refused);
 * unknown asset/item ids fail closed. Nothing is defaulted.
 */
function mutateIlliquidAsset(assets, assetId, mutate) {
    const validated = validateIlliquidAssetCollection(assets);
    const asset = validated.find((item) => item.id === assetId);
    if (!asset) fail(`Illiquid asset '${assetId}' is not recorded.`);
    const next = mutate(structuredClone(asset));
    return validateIlliquidAssetCollection(
        validated.map((item) => (item.id === assetId ? next : item)),
    );
}

export function addIlliquidImprovement(assets, assetId, improvement) {
    return mutateIlliquidAsset(assets, assetId, (asset) => ({
        ...asset,
        improvements: [...asset.improvements, {
            id: improvement.id,
            date: `${improvement.date}T00:00:00.000Z`,
            amountMinorUnits: improvement.amountMinorUnits,
            description: improvement.description,
            evidence: improvement.evidence,
            capitalised: improvement.capitalised === true,
        }],
    }));
}

export function removeIlliquidImprovement(assets, assetId, improvementId) {
    return mutateIlliquidAsset(assets, assetId, (asset) => {
        if (!asset.improvements.some((item) => item.id === improvementId)) {
            fail(`Improvement '${improvementId}' is not recorded on this asset.`);
        }
        return { ...asset, improvements: asset.improvements.filter((item) => item.id !== improvementId) };
    });
}

export function addIlliquidIncomeExpenseEvent(assets, assetId, event) {
    return mutateIlliquidAsset(assets, assetId, (asset) => ({
        ...asset,
        incomeExpenseEvents: [...asset.incomeExpenseEvents, {
            id: event.id,
            date: `${event.date}T00:00:00.000Z`,
            kind: event.kind,
            amountMinorUnits: event.amountMinorUnits,
            description: event.description,
            evidence: event.evidence,
        }],
    }));
}

export function removeIlliquidIncomeExpenseEvent(assets, assetId, eventId) {
    return mutateIlliquidAsset(assets, assetId, (asset) => {
        if (!asset.incomeExpenseEvents.some((item) => item.id === eventId)) {
            fail(`Income/expense event '${eventId}' is not recorded on this asset.`);
        }
        return { ...asset, incomeExpenseEvents: asset.incomeExpenseEvents.filter((item) => item.id !== eventId) };
    });
}

/** Replace linked loan ids from comma-separated text; empty clears. */
export function setIlliquidLinkedLoans(assets, assetId, loanIdsText) {
    const linkedLoanIds = String(loanIdsText ?? '').split(',')
        .map((part) => part.trim()).filter(Boolean);
    return mutateIlliquidAsset(assets, assetId, (asset) => ({ ...asset, linkedLoanIds }));
}

/** Record (or replace) disposal; validated against all dated items. */
export function setIlliquidDisposal(assets, assetId, disposal) {
    return mutateIlliquidAsset(assets, assetId, (asset) => ({
        ...asset,
        disposal: {
            date: `${disposal.date}T00:00:00.000Z`,
            proceedsMinorUnits: disposal.proceedsMinorUnits,
            disposalCostMinorUnits: disposal.disposalCostMinorUnits,
            evidence: disposal.evidence,
        },
    }));
}

export function clearIlliquidDisposal(assets, assetId) {
    return mutateIlliquidAsset(assets, assetId, (asset) => {
        const rest = { ...asset };
        delete rest.disposal;
        return rest;
    });
}

/**
 * Record (or replace) straight-line depreciation parameters. This is
 * a labelled owner assumption for book value only: it never changes
 * recorded valuations or net worth, and no tax depreciation is
 * computed. Validation (start not before acquisition, useful life
 * in (0, 200], salvage non-negative integer paise, assumption label
 * required) is the registry validator's; nothing is defaulted.
 */
export function setIlliquidDepreciation(assets, assetId, depreciation) {
    return mutateIlliquidAsset(assets, assetId, (asset) => {
        if (asset.disposal
            && `${depreciation.startDate}T00:00:00.000Z` > asset.disposal.date) {
            fail('Depreciation cannot start after disposal.');
        }
        return {
        ...asset,
        depreciation: {
            method: 'straight-line',
            startDate: `${depreciation.startDate}T00:00:00.000Z`,
            usefulLifeYears: depreciation.usefulLifeYears,
            salvageValueMinorUnits: depreciation.salvageValueMinorUnits,
            assumptionLabel: depreciation.assumptionLabel,
        },
        };
    });
}

export function clearIlliquidDepreciation(assets, assetId) {
    return mutateIlliquidAsset(assets, assetId, (asset) => {
        const rest = { ...asset };
        delete rest.depreciation;
        return rest;
    });
}
