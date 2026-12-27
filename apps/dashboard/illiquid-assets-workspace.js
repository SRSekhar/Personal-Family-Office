/**
 * Property & illiquid assets workspace: renders the registry summary
 * with textContent only. Values are exactly the latest recorded
 * valuations with evidence and uncertainty; unvalued assets say so.
 */
import {
    ILLIQUID_ASSETS_STORAGE_NAMESPACE,
    addIlliquidImprovement,
    addIlliquidIncomeExpenseEvent,
    buildIlliquidAssetRecord,
    clearIlliquidDepreciation,
    clearIlliquidDisposal,
    removeIlliquidImprovement,
    removeIlliquidIncomeExpenseEvent,
    setIlliquidDepreciation,
    setIlliquidDisposal,
    setIlliquidLinkedLoans,
    readIlliquidAssets,
    summarizeIlliquidAssets,
    upsertIlliquidAsset,
} from './illiquid-assets.js';
import { announceWorkspaceUpdated, onWorkspaceUpdated } from './workspace-snapshot.js';
import { assertRecordFormUnchanged, captureRecordFormBaseline, createCollectionGuard } from './storage.js';
// Wave N1 cross-tab guard (see storage.js): baseline at
// load/render/fresh-read, refuse whole-collection saves
// over a divergence since that sync point.
const collectionGuard = createCollectionGuard(() => window.localStorage);

// Wave O2 record-level stale-form baselines (see storage.js): the
// asset the edit form was populated from, the asset the
// subcollection form was armed for (asset/kind selection), and
// subcollection items as last rendered for remove actions. Save
// handlers fresh-read, so without these a stale form would
// overwrite a record another tab changed since it was opened.
// Append kinds (improvement/income/expense) incorporate the fresh
// asset and need no assert; replace kinds do.
let editingAssetBaseline = null;
let subcollectionAssetId = null;
let subcollectionAssetBaseline = null;
const renderedItemBaselines = new Map();
const SUBCOLLECTION_REPLACE_KINDS = ['linked-loans', 'disposal', 'clear-disposal', 'depreciation', 'clear-depreciation'];

function formatPaise(minorUnits, currency = 'INR') {
    if (minorUnits === null || minorUnits === undefined) return 'Unavailable';
    const amount = (minorUnits / 100)
        .toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    // Never label a non-INR amount with the rupee sign.
    return currency === 'INR' ? `₹${amount}` : `${currency} ${amount}`;
}

function readStoredIlliquid() {
    collectionGuard.note(ILLIQUID_ASSETS_STORAGE_NAMESPACE);
    return readIlliquidAssets(window.localStorage);
}

function renderIlliquidAssets() {
    const status = document.querySelector('#illiquid-assets-status');
    const error = document.querySelector('#illiquid-assets-error');
    const totals = document.querySelector('#illiquid-assets-totals');
    const rowsBody = document.querySelector('#illiquid-assets-rows');
    const empty = document.querySelector('#illiquid-assets-empty');
    if (!status || !rowsBody) return;
    const stored = readStoredIlliquid();
    rowsBody.replaceChildren();
    if (!stored.ok) {
        status.textContent = 'Stored registry could not be validated';
        if (totals) totals.textContent = '';
        if (empty) empty.hidden = true;
        renderSubcollections([]);
        const editSelect = document.querySelector('#illiquid-asset-edit-select');
        if (editSelect) {
            editSelect.replaceChildren();
            const fresh = document.createElement('option');
            fresh.value = '';
            fresh.textContent = 'New asset';
            editSelect.append(fresh);
        }
        if (error) {
            error.hidden = false;
            error.textContent = 'The stored property & illiquid-assets registry is invalid and was left untouched. Restore a valid backup to recover.';
        }
        return;
    }
    if (error) error.hidden = true;
    renderSubcollections(stored.assets);
    const summary = summarizeIlliquidAssets(stored.assets, new Date().toISOString());
    const disposedCount = summary.rows.length - summary.currentCount;
    status.textContent = summary.rows.length === 0
        ? 'No illiquid assets recorded'
        : `${summary.valuedCount} of ${summary.currentCount} valued`
            + (disposedCount > 0 ? ` · ${disposedCount} disposed` : '');
    if (totals) {
        const otherCurrencies = Object.entries(summary.byCurrency ?? {})
            .filter(([currency]) => currency !== 'INR')
            .map(([currency, bucket]) => `${currency} family share: verified `
                + `${formatPaise(bucket.verifiedValueMinorUnits, currency)}, including estimates `
                + `${formatPaise(bucket.includingEstimatesValueMinorUnits, currency)}, cost basis `
                + `${formatPaise(bucket.costBasisMinorUnits, currency)}, net income `
                + `${formatPaise(bucket.netIncomeMinorUnits, currency)} `
                + '(excluded from INR totals; no FX conversion)')
            .join(' · ');
        totals.textContent = summary.rows.length === 0 ? ''
            : `Verified family-share value (INR) ${formatPaise(summary.verifiedValueMinorUnits)} · `
                + `Including estimates ${formatPaise(summary.includingEstimatesValueMinorUnits)} · `
                + `Family-share cost basis ${formatPaise(summary.costBasisMinorUnits)} · `
                + `Net rental/other income (family share) ${formatPaise(summary.netIncomeMinorUnits)}. `
                + 'External co-owner (residual) shares are excluded. '
                + 'Estimates are never counted as verified; unvalued assets contribute no value.'
                + (otherCurrencies ? ` ${otherCurrencies}.` : '');
    }
    if (empty) empty.hidden = summary.rows.length !== 0;
    const editSelect = document.querySelector('#illiquid-asset-edit-select');
    if (editSelect) {
        const selected = editSelect.value;
        editSelect.replaceChildren();
        const fresh = document.createElement('option');
        fresh.value = '';
        fresh.textContent = 'New asset';
        editSelect.append(fresh);
        for (const asset of stored.assets) {
            const option = document.createElement('option');
            option.value = asset.id;
            option.textContent = asset.name;
            editSelect.append(option);
        }
        if (stored.assets.some((asset) => asset.id === selected)) editSelect.value = selected;
    }
    for (const row of summary.rows) {
        const tr = document.createElement('tr');
        const valuation = row.latestValuation;
        const cells = [
            row.name,
            row.currency === 'INR' ? row.kind : `${row.kind} · ${row.currency}`,
            formatPaise(row.costBasisMinorUnits, row.currency),
            row.disposed ? 'Disposed' : formatPaise(row.valueMinorUnits, row.currency),
            valuation
                ? `${valuation.valuationBasis} · ${valuation.asOf.slice(0, 10)} · full-asset range `
                    + `${formatPaise(valuation.uncertainty.lowMinorUnits, row.currency)}–${formatPaise(valuation.uncertainty.highMinorUnits, row.currency)} · ${valuation.valuationSource}`
                : 'No valuation recorded',
            formatPaise(row.netIncomeMinorUnits, row.currency),
            row.linkedLoanIds.length > 0 ? row.linkedLoanIds.join(', ') : '—',
        ];
        for (const [index, text] of cells.entries()) {
            const td = document.createElement('td');
            if (index >= 2 && index <= 5) td.className = 'align-right';
            td.textContent = text;
            tr.append(td);
        }
        rowsBody.append(tr);
    }
}

function paiseField(id, label, { optional = false } = {}) {
    const raw = document.querySelector(`#${id}`)?.value.trim() ?? '';
    if (raw === '') {
        if (optional) return null;
        throw new Error(`${label} is required.`);
    }
    const rupees = Number(raw);
    const paise = Math.round(rupees * 100);
    if (!Number.isFinite(rupees) || rupees < 0 || Math.abs(rupees * 100 - paise) > 1e-6) {
        throw new Error(`${label} must be an amount in rupees exact to paise.`);
    }
    return paise;
}

function textField(id) {
    return document.querySelector(`#${id}`)?.value.trim() ?? '';
}

function onSubmit(event) {
    event.preventDefault();
    const error = document.querySelector('#illiquid-assets-error');
    try {
        const stored = readStoredIlliquid();
        if (!stored.ok) throw new Error('Stored registry is invalid and was left untouched.');
        const editId = textField('illiquid-asset-edit-select');
        const existing = editId
            ? stored.assets.find((asset) => asset.id === editId) ?? null : null;
        if (editId && existing === null) throw new Error('That asset is no longer recorded.');
        if (existing !== null) {
            assertRecordFormUnchanged(editingAssetBaseline, existing, 'This illiquid asset');
        }
        const valuationValue = paiseField('illiquid-asset-valuation-value', 'Valuation value', { optional: true });
        const record = buildIlliquidAssetRecord({
            id: `illiquid-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
            name: textField('illiquid-asset-name'),
            kind: textField('illiquid-asset-kind'),
            currency: textField('illiquid-asset-currency').toUpperCase(),
            locationLabel: textField('illiquid-asset-location') || undefined,
            ownershipBasis: textField('illiquid-asset-ownership-basis'),
            sharesText: textField('illiquid-asset-shares'),
            residualOwnerLabel: textField('illiquid-asset-residual') || undefined,
            acquisitionDate: textField('illiquid-asset-acquisition-date'),
            purchaseCostMinorUnits: paiseField('illiquid-asset-purchase-cost', 'Purchase cost'),
            registrationCostMinorUnits: paiseField('illiquid-asset-registration-cost', 'Registration cost'),
            otherAcquisitionCostMinorUnits: paiseField('illiquid-asset-other-cost', 'Other acquisition cost'),
            acquisitionEvidence: textField('illiquid-asset-evidence'),
            valuationValueMinorUnits: valuationValue,
            valuationLowMinorUnits: valuationValue === null ? null
                : paiseField('illiquid-asset-valuation-low', 'Uncertainty low'),
            valuationHighMinorUnits: valuationValue === null ? null
                : paiseField('illiquid-asset-valuation-high', 'Uncertainty high'),
            valuationBasis: textField('illiquid-asset-valuation-basis'),
            valuationSource: textField('illiquid-asset-valuation-source'),
            valuationAsOfDate: textField('illiquid-asset-valuation-date'),
            valuationId: `valuation-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
            recordedAt: new Date().toISOString(),
        }, existing);
        const next = upsertIlliquidAsset(stored.assets, record);
        collectionGuard.write(ILLIQUID_ASSETS_STORAGE_NAMESPACE, JSON.stringify(next), 'Illiquid assets');
        editingAssetBaseline = null;
        event.target.reset();
        if (error) { error.hidden = true; error.textContent = ''; }
        const heading = document.querySelector('#illiquid-assets-form-heading');
        if (heading) heading.textContent = 'Add property / illiquid asset';
        announceWorkspaceUpdated(window, [ILLIQUID_ASSETS_STORAGE_NAMESPACE]);
    } catch (failure) {
        if (error) {
            error.hidden = false;
            error.textContent = failure instanceof Error ? failure.message : 'The asset could not be saved.';
        }
    }
}

function onEditSelect(event) {
    const stored = readStoredIlliquid();
    const asset = stored.assets.find((item) => item.id === event.target.value);
    const heading = document.querySelector('#illiquid-assets-form-heading');
    // A valuation typed for one asset must never be appended to another.
    for (const id of ['illiquid-asset-valuation-value', 'illiquid-asset-valuation-low',
        'illiquid-asset-valuation-high', 'illiquid-asset-valuation-source',
        'illiquid-asset-valuation-date']) {
        const field = document.querySelector(`#${id}`);
        if (field) field.value = '';
    }
    if (!asset) {
        editingAssetBaseline = null;
        document.querySelector('#illiquid-assets-form')?.reset();
        if (heading) heading.textContent = 'Add property / illiquid asset';
        return;
    }
    editingAssetBaseline = captureRecordFormBaseline(asset);
    if (heading) heading.textContent = `Edit ${asset.name}`;
    const set = (id, value) => { document.querySelector(`#${id}`).value = value ?? ''; };
    set('illiquid-asset-name', asset.name);
    set('illiquid-asset-kind', asset.kind);
    set('illiquid-asset-currency', asset.currency);
    set('illiquid-asset-location', asset.locationLabel);
    set('illiquid-asset-ownership-basis', asset.ownershipBasis);
    set('illiquid-asset-shares', asset.shares.map((share) => `${share.memberId}:${share.basisPoints}`).join(', '));
    set('illiquid-asset-residual', asset.residualOwnerLabel);
    set('illiquid-asset-acquisition-date', asset.acquisition.date.slice(0, 10));
    set('illiquid-asset-purchase-cost', asset.acquisition.purchaseCostMinorUnits / 100);
    set('illiquid-asset-registration-cost', asset.acquisition.registrationCostMinorUnits / 100);
    set('illiquid-asset-other-cost', asset.acquisition.otherAcquisitionCostMinorUnits / 100);
    set('illiquid-asset-evidence', asset.acquisition.evidence);
}

function renderSubcollections(assets) {
    const select = document.querySelector('#illiquid-sub-asset');
    const rows = document.querySelector('#illiquid-subcollection-rows');
    if (!select || !rows) return;
    const selected = select.value;
    select.replaceChildren();
    for (const asset of assets) {
        const option = document.createElement('option');
        option.value = asset.id;
        option.textContent = asset.name;
        select.append(option);
    }
    if (assets.some((asset) => asset.id === selected)) select.value = selected;
    rows.replaceChildren();
    const asset = assets.find((item) => item.id === select.value);
    if (!asset) return;
    const money = (minorUnits) => formatPaise(minorUnits, asset.currency);
    const addRow = (text, action, itemId) => {
        const row = document.createElement('p');
        row.className = 'form-note';
        row.textContent = text;
        if (action) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'button button-secondary button-small';
            button.textContent = 'Remove';
            button.dataset.subAction = action;
            button.dataset.itemId = itemId;
            row.append(' ', button);
        }
        rows.append(row);
    };
    for (const item of asset.improvements) {
        renderedItemBaselines.set(item.id, captureRecordFormBaseline(item));
        addRow(`Improvement ${item.date.slice(0, 10)} · ${money(item.amountMinorUnits)} · ${item.capitalised ? 'capitalised' : 'expensed'} · ${item.description} · ${item.evidence}`, 'improvement', item.id);
    }
    for (const item of asset.incomeExpenseEvents) {
        renderedItemBaselines.set(item.id, captureRecordFormBaseline(item));
        addRow(`${item.kind} ${item.date.slice(0, 10)} · ${money(item.amountMinorUnits)} · ${item.description} · ${item.evidence}`, 'event', item.id);
    }
    addRow(`Linked loans: ${asset.linkedLoanIds.length ? asset.linkedLoanIds.join(', ') : 'none recorded'}`);
    addRow(asset.depreciation
        ? `Depreciation (book value only, labelled assumption): straight-line from ${asset.depreciation.startDate.slice(0, 10)} over ${asset.depreciation.usefulLifeYears} years, salvage ${money(asset.depreciation.salvageValueMinorUnits)} · ${asset.depreciation.assumptionLabel}`
        : 'No depreciation assumption recorded');
    addRow(asset.disposal
        ? `Disposed ${asset.disposal.date.slice(0, 10)} · proceeds ${money(asset.disposal.proceedsMinorUnits)} · cost ${money(asset.disposal.disposalCostMinorUnits)} · ${asset.disposal.evidence}`
        : 'Not disposed');
}

function saveSubcollection(next, message) {
    collectionGuard.write(ILLIQUID_ASSETS_STORAGE_NAMESPACE, JSON.stringify(next), 'Illiquid assets');
    const status = document.querySelector('#illiquid-subcollection-status');
    if (status) status.textContent = message;
    announceWorkspaceUpdated(window, [ILLIQUID_ASSETS_STORAGE_NAMESPACE]);
}

function onSubcollectionSubmit(event) {
    event.preventDefault();
    const status = document.querySelector('#illiquid-subcollection-status');
    try {
        const stored = readStoredIlliquid();
        if (!stored.ok) throw new Error('Stored registry is invalid and was left untouched.');
        const assetId = textField('illiquid-sub-asset');
        if (!assetId) throw new Error('Record an asset first, then add subcollection records.');
        const kind = textField('illiquid-sub-kind');
        if (SUBCOLLECTION_REPLACE_KINDS.includes(kind)) {
            const current = stored.assets.find((asset) => asset.id === assetId) ?? null;
            if (current === null) throw new Error('That asset is no longer recorded.');
            // No baseline for this asset means the form was never
            // armed by an asset/kind selection in this tab; refuse
            // rather than replace a subfield sight unseen.
            if (subcollectionAssetId !== assetId || subcollectionAssetBaseline === null) {
                throw new Error('Select the asset and record kind again to review its current recorded values before replacing them; nothing was saved.');
            }
            assertRecordFormUnchanged(subcollectionAssetBaseline, current, 'This illiquid asset');
        }
        const newItemId = `illiquid-item-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
        let next;
        if (kind === 'improvement') {
            next = addIlliquidImprovement(stored.assets, assetId, {
                id: newItemId,
                date: textField('illiquid-sub-date'),
                amountMinorUnits: paiseField('illiquid-sub-amount', 'Improvement amount'),
                description: textField('illiquid-sub-description'),
                evidence: textField('illiquid-sub-evidence'),
                capitalised: document.querySelector('#illiquid-sub-capitalised')?.checked === true,
            });
        } else if (['rental-income', 'other-income', 'expense'].includes(kind)) {
            next = addIlliquidIncomeExpenseEvent(stored.assets, assetId, {
                id: newItemId,
                date: textField('illiquid-sub-date'),
                kind,
                amountMinorUnits: paiseField('illiquid-sub-amount', 'Event amount'),
                description: textField('illiquid-sub-description'),
                evidence: textField('illiquid-sub-evidence'),
            });
        } else if (kind === 'linked-loans') {
            next = setIlliquidLinkedLoans(stored.assets, assetId, textField('illiquid-sub-loans'));
        } else if (kind === 'disposal') {
            next = setIlliquidDisposal(stored.assets, assetId, {
                date: textField('illiquid-sub-date'),
                proceedsMinorUnits: paiseField('illiquid-sub-amount', 'Disposal proceeds'),
                disposalCostMinorUnits: paiseField('illiquid-sub-disposal-cost', 'Disposal cost'),
                evidence: textField('illiquid-sub-evidence'),
            });
        } else if (kind === 'clear-disposal') {
            next = clearIlliquidDisposal(stored.assets, assetId);
        } else if (kind === 'depreciation') {
            const usefulLifeYears = Number(textField('illiquid-sub-useful-life'));
            if (!Number.isFinite(usefulLifeYears) || usefulLifeYears <= 0) {
                throw new Error('Useful life (years) must be a positive number.');
            }
            next = setIlliquidDepreciation(stored.assets, assetId, {
                startDate: textField('illiquid-sub-date'),
                usefulLifeYears,
                salvageValueMinorUnits: paiseField('illiquid-sub-salvage', 'Salvage value'),
                assumptionLabel: textField('illiquid-sub-assumption'),
            });
        } else if (kind === 'clear-depreciation') {
            next = clearIlliquidDepreciation(stored.assets, assetId);
        } else {
            throw new Error(`Unknown subcollection record kind '${kind}'.`);
        }
        saveSubcollection(next, 'Record saved.');
        // Clear the entry fields so a second Save cannot duplicate the
        // record; keep the selected asset and record kind for the next entry.
        event.target.reset();
        const assetSelect = document.querySelector('#illiquid-sub-asset');
        if (assetSelect) assetSelect.value = assetId;
        const kindSelect = document.querySelector('#illiquid-sub-kind');
        if (kindSelect) kindSelect.value = kind;
        prefillSubcollectionFields();
    } catch (failure) {
        if (status) status.textContent = failure instanceof Error ? failure.message : 'The record could not be saved.';
    }
}

function prefillSubcollectionFields() {
    const stored = readStoredIlliquid();
    if (!stored.ok) return;
    const asset = stored.assets.find((item) => item.id === textField('illiquid-sub-asset'));
    if (!asset) return;
    subcollectionAssetId = asset.id;
    subcollectionAssetBaseline = captureRecordFormBaseline(asset);
    const kind = textField('illiquid-sub-kind');
    const set = (id, value) => {
        const field = document.querySelector(`#${id}`);
        if (field) field.value = value ?? '';
    };
    if (kind === 'depreciation' && asset.depreciation) {
        set('illiquid-sub-date', asset.depreciation.startDate.slice(0, 10));
        set('illiquid-sub-useful-life', asset.depreciation.usefulLifeYears);
        set('illiquid-sub-salvage', asset.depreciation.salvageValueMinorUnits / 100);
        set('illiquid-sub-assumption', asset.depreciation.assumptionLabel);
    } else if (kind === 'linked-loans') {
        set('illiquid-sub-loans', asset.linkedLoanIds.join(', '));
    }
}

function onSubcollectionRowsClick(event) {
    const button = event.target.closest?.('[data-sub-action]');
    if (!button) return;
    const status = document.querySelector('#illiquid-subcollection-status');
    try {
        const stored = readStoredIlliquid();
        if (!stored.ok) throw new Error('Stored registry is invalid and was left untouched.');
        const assetId = textField('illiquid-sub-asset');
        const owner = stored.assets.find((asset) => asset.id === assetId);
        const item = owner === undefined ? undefined
            : [...owner.improvements, ...owner.incomeExpenseEvents]
                .find((entry) => entry.id === button.dataset.itemId);
        assertRecordFormUnchanged(renderedItemBaselines.get(button.dataset.itemId), item ?? null,
            'This subcollection record');
        const next = button.dataset.subAction === 'improvement'
            ? removeIlliquidImprovement(stored.assets, assetId, button.dataset.itemId)
            : removeIlliquidIncomeExpenseEvent(stored.assets, assetId, button.dataset.itemId);
        saveSubcollection(next, 'Record removed.');
    } catch (failure) {
        if (status) status.textContent = failure instanceof Error ? failure.message : 'The record could not be removed.';
    }
}

if (typeof document !== 'undefined') {
    document.querySelector('#illiquid-assets-form')?.addEventListener('submit', onSubmit);
    document.querySelector('#illiquid-subcollection-form')?.addEventListener('submit', onSubcollectionSubmit);
    document.querySelector('#illiquid-subcollection-rows')?.addEventListener('click', onSubcollectionRowsClick);
    document.querySelector('#illiquid-sub-asset')?.addEventListener('change', () => {
        const stored = readStoredIlliquid();
        if (stored.ok) renderSubcollections(stored.assets);
        prefillSubcollectionFields();
    });
    document.querySelector('#illiquid-sub-kind')?.addEventListener('change', prefillSubcollectionFields);
    document.querySelector('#illiquid-asset-edit-select')?.addEventListener('change', onEditSelect);
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', renderIlliquidAssets);
    } else {
        renderIlliquidAssets();
    }
    onWorkspaceUpdated([ILLIQUID_ASSETS_STORAGE_NAMESPACE], renderIlliquidAssets);
    window.addEventListener('pfo:database-updated', renderIlliquidAssets);
}
