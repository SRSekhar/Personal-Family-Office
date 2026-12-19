/**
 * Property & illiquid assets workspace: renders the registry summary
 * with textContent only. Values are exactly the latest recorded
 * valuations with evidence and uncertainty; unvalued assets say so.
 */
import {
    ILLIQUID_ASSETS_STORAGE_NAMESPACE,
    buildIlliquidAssetRecord,
    readIlliquidAssets,
    summarizeIlliquidAssets,
    upsertIlliquidAsset,
} from './illiquid-assets.js';

function formatPaise(minorUnits) {
    if (minorUnits === null || minorUnits === undefined) return 'Unavailable';
    return `₹${(minorUnits / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

function renderIlliquidAssets() {
    const status = document.querySelector('#illiquid-assets-status');
    const error = document.querySelector('#illiquid-assets-error');
    const totals = document.querySelector('#illiquid-assets-totals');
    const rowsBody = document.querySelector('#illiquid-assets-rows');
    const empty = document.querySelector('#illiquid-assets-empty');
    if (!status || !rowsBody) return;
    const stored = readIlliquidAssets(window.localStorage);
    rowsBody.replaceChildren();
    if (!stored.ok) {
        status.textContent = 'Stored registry could not be validated';
        if (error) {
            error.hidden = false;
            error.textContent = 'The stored property & illiquid-assets registry is invalid and was left untouched. Restore a valid backup to recover.';
        }
        return;
    }
    if (error) error.hidden = true;
    const summary = summarizeIlliquidAssets(stored.assets, new Date().toISOString());
    status.textContent = summary.currentCount === 0
        ? 'No illiquid assets recorded'
        : `${summary.valuedCount} of ${summary.currentCount} valued`;
    if (totals) {
        totals.textContent = summary.currentCount === 0 ? ''
            : `Verified value ${formatPaise(summary.verifiedValueMinorUnits)} · `
                + `Including estimates ${formatPaise(summary.includingEstimatesValueMinorUnits)} · `
                + `Cost basis ${formatPaise(summary.costBasisMinorUnits)} · `
                + `Net rental/other income ${formatPaise(summary.netIncomeMinorUnits)}. `
                + 'Estimates are never counted as verified; unvalued assets contribute no value.';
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
            row.kind,
            formatPaise(row.costBasisMinorUnits),
            row.disposed ? 'Disposed' : formatPaise(row.valueMinorUnits),
            valuation
                ? `${valuation.valuationBasis} · ${valuation.asOf.slice(0, 10)} · `
                    + `${formatPaise(valuation.uncertainty.lowMinorUnits)}–${formatPaise(valuation.uncertainty.highMinorUnits)} · ${valuation.valuationSource}`
                : 'No valuation recorded',
            formatPaise(row.netIncomeMinorUnits),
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
        const stored = readIlliquidAssets(window.localStorage);
        if (!stored.ok) throw new Error('Stored registry is invalid and was left untouched.');
        const editId = textField('illiquid-asset-edit-select');
        const existing = editId
            ? stored.assets.find((asset) => asset.id === editId) ?? null : null;
        if (editId && existing === null) throw new Error('That asset is no longer recorded.');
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
        window.localStorage.setItem(ILLIQUID_ASSETS_STORAGE_NAMESPACE, JSON.stringify(next));
        event.target.reset();
        window.dispatchEvent(new Event('pfo:workspace-updated'));
    } catch (failure) {
        if (error) {
            error.hidden = false;
            error.textContent = failure instanceof Error ? failure.message : 'The asset could not be saved.';
        }
    }
}

function onEditSelect(event) {
    const stored = readIlliquidAssets(window.localStorage);
    const asset = stored.assets.find((item) => item.id === event.target.value);
    const heading = document.querySelector('#illiquid-assets-form-heading');
    if (!asset) {
        if (heading) heading.textContent = 'Add property / illiquid asset';
        return;
    }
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

if (typeof document !== 'undefined') {
    document.querySelector('#illiquid-assets-form')?.addEventListener('submit', onSubmit);
    document.querySelector('#illiquid-asset-edit-select')?.addEventListener('change', onEditSelect);
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', renderIlliquidAssets);
    } else {
        renderIlliquidAssets();
    }
    window.addEventListener('pfo:workspace-updated', renderIlliquidAssets);
    window.addEventListener('pfo:database-updated', renderIlliquidAssets);
}
