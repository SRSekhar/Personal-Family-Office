/**
 * Property & illiquid assets workspace: renders the registry summary
 * with textContent only. Values are exactly the latest recorded
 * valuations with evidence and uncertainty; unvalued assets say so.
 */
import { readIlliquidAssets, summarizeIlliquidAssets } from './illiquid-assets.js';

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

if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', renderIlliquidAssets);
    } else {
        renderIlliquidAssets();
    }
    document.addEventListener('pfo:workspace-updated', renderIlliquidAssets);
    document.addEventListener('pfo:database-updated', renderIlliquidAssets);
}
