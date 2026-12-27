/**
 * Asset-class views (Mission 7): Mutual funds, Indian equities, Fixed
 * income & retirement, and Real estate.
 *
 * Each view renders the same validated investment ledger the
 * portfolio overview uses — positions from
 * `analyzeInvestmentPortfolio()`, grouped by instrument type in
 * `asset-class-views-data.js`. Market values come only from recorded
 * valuations; a holding without one is shown as unavailable, never
 * priced by guesswork. Real estate additionally shows manually
 * valued property from the family record, labelled verified or
 * estimate. Search, sort and pagination state lives per class.
 */

import { validateInvestmentLedgerCollections } from './investment-ledger.js';
import { analyzeInvestmentPortfolio } from './investment-portfolio.js';
import {
    dividendDoubleCountWarnings,
    partitionedCorporateActions,
    unappliedCorporateActionWarnings,
    CORPORATE_ACTIONS_STORAGE_NAMESPACE,
} from './investment-corporate-actions.js';
import {
    ASSET_CLASSES,
    filterAndSortAssetClassRows,
    groupPositionsByAssetClass,
    realEstateManualHoldings,
    summarizeAssetClassRows,
} from './asset-class-views-data.js';
import { escapeHtml, formatInr, formatInrPaise, paginate, renderPager, setViewState } from './ux-toolkit.js';
import { onWorkspaceUpdated, sharedWorkspaceSnapshot } from './workspace-snapshot.js';

const $ = (selector) => document.querySelector(selector);

const INVESTMENT_STORAGE_KEYS = {
    investmentAccounts: 'pfo-os.investment-accounts.v1',
    investmentInstruments: 'pfo-os.investment-instruments.v1',
    investmentTransactions: 'pfo-os.investment-transactions.v1',
    investmentValuations: 'pfo-os.investment-valuations.v1',
};

const PAGE_SIZE = 10;
const state = new Map(ASSET_CLASSES.map((assetClass) => [assetClass.id, { query: '', sort: 'value-desc', page: 1 }]));
const cachedRows = new Map(ASSET_CLASSES.map((assetClass) => [assetClass.id, []]));

function rerenderClass(assetClass) {
    renderClass(assetClass, cachedRows.get(assetClass.id));
}

function readLedgerCollections() {
    const input = {};
    for (const [name, key] of Object.entries(INVESTMENT_STORAGE_KEYS)) {
        const value = sharedWorkspaceSnapshot().read(key, []);
        if (!Array.isArray(value)) throw new Error('Saved ' + name + ' data is not a collection.');
        input[name] = value;
    }
    return validateInvestmentLedgerCollections(input);
}

function money(amount, currency) {
    if (amount === null || amount === undefined) return 'Unavailable';
    return currency === 'INR' ? formatInrPaise(Math.round(amount * 100)) : formatInr(amount);
}

function renderClass(assetClass, rows) {
    const classState = state.get(assetClass.id);
    const filtered = filterAndSortAssetClassRows(rows, { query: classState.query, sort: classState.sort });
    const page = paginate(filtered, classState.page, PAGE_SIZE);
    classState.page = page.page;
    const summary = summarizeAssetClassRows(rows);
    const totals = $('#asset-class-' + assetClass.id + '-totals');
    if (totals) {
        totals.textContent = summary.length === 0
            ? 'No holdings recorded.'
            : summary.map((entry) => entry.currency + ' · ' + entry.holdings + ' holding' + (entry.holdings === 1 ? '' : 's')
                + ' · cost ' + money(entry.costBasis, entry.currency)
                + ' · market value ' + (entry.marketValueKnown ? money(entry.marketValue, entry.currency) : 'unavailable — ' + entry.missingValuation + ' without a valuation')
                + ' · realised ' + money(entry.realizedGain, entry.currency)).join(' | ');
    }
    const body = $('#asset-class-' + assetClass.id + '-rows');
    if (body) {
        body.replaceChildren();
        for (const row of page.pageItems) {
            const tr = document.createElement('tr');
            const cells = [
                row.instrumentName + (row.instrumentType ? ' · ' + row.instrumentType : ''),
                row.accountName ?? '—',
                row.quantity === null ? '—' : new Intl.NumberFormat('en-IN', { maximumFractionDigits: 8 }).format(row.quantity),
                row.costBasis === null ? '—' : money(row.costBasis, row.currency),
                money(row.marketValue, row.currency),
                money(row.unrealizedGain, row.currency),
                row.latestValuationDate ? row.latestValuationDate.slice(0, 10) : '—',
            ];
            for (const [index, text] of cells.entries()) {
                const cell = document.createElement('td');
                cell.textContent = text;
                if (index >= 2) cell.classList.add('align-right');
                tr.append(cell);
            }
            if (row.kind === 'manual') {
                const note = document.createElement('tr');
                const cell = document.createElement('td');
                cell.colSpan = 7;
                cell.textContent = 'Manual holding · ' + row.valuationBasis + ' · source: ' + row.valuationSource;
                note.append(cell);
                body.append(tr, note);
            } else {
                body.append(tr);
            }
        }
        // Wave N: unapplied corporate actions (and possible dividend
        // double-counts) flagged on this class's positions get the
        // same warning lines every other portfolio view shows.
        // Computed over all rows in the class, not just the visible
        // page/search result, so a warning cannot hide behind
        // pagination; inert text only.
        for (const line of [
            ...unappliedCorporateActionWarnings(rows),
            ...dividendDoubleCountWarnings(rows),
        ]) {
            const note = document.createElement('tr');
            const cell = document.createElement('td');
            cell.colSpan = 7;
            cell.textContent = 'Warning: ' + line;
            note.append(cell);
            body.append(note);
        }
    }
    renderPager($('#asset-class-' + assetClass.id + '-pager'), {
        page: page.page, pageCount: page.pageCount, total: page.total, pageSize: PAGE_SIZE,
        onPage: (next) => { classState.page = next; renderClass(assetClass, rows); },
    });
    setViewState({
        loading: null,
        empty: $('#asset-class-' + assetClass.id + '-empty'),
        error: null,
        content: $('#asset-class-' + assetClass.id + '-table'),
        state: rows.length === 0 ? 'empty' : filtered.length === 0 ? 'empty' : 'ready',
    });
    const empty = $('#asset-class-' + assetClass.id + '-empty');
    if (empty && rows.length > 0 && filtered.length === 0) {
        empty.innerHTML = '<strong>No holdings match this search</strong><p>Clear the search to see all '
            + escapeHtml(String(rows.length)) + ' holdings in this class.</p>';
    }
}

async function loadFamilyManualHoldings() {
    try {
        const response = await fetch('/api/v1/family-wealth');
        if (!response.ok) return [];
        const stored = await response.json();
        return realEstateManualHoldings(stored.record.manualHoldings ?? []);
    } catch {
        return [];
    }
}

async function loadAll() {
    for (const assetClass of ASSET_CLASSES) {
        const status = $('#asset-class-' + assetClass.id + '-status');
        if (status) status.textContent = 'Loading…';
    }
    let ledger;
    try {
        ledger = readLedgerCollections();
    } catch (error) {
        for (const assetClass of ASSET_CLASSES) {
            const status = $('#asset-class-' + assetClass.id + '-status');
            if (status) status.textContent = 'Unavailable';
            const errorNode = $('#asset-class-' + assetClass.id + '-error');
            if (errorNode) {
                errorNode.textContent = 'The investment ledger could not be read: ' + (error instanceof Error ? error.message : 'invalid data')
                    + ' Fix it in the Investment ledger section; nothing is estimated here.';
                errorNode.hidden = false;
            }
        }
        return;
    }
    const today = new Date();
    const asOfDate = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate(), 23, 59, 59, 999));
    let positions;
    try {
        positions = analyzeInvestmentPortfolio({
            accounts: ledger.investmentAccounts, instruments: ledger.investmentInstruments,
            transactions: ledger.investmentTransactions, valuations: ledger.investmentValuations, asOfDate,
            ...partitionedCorporateActions(asOfDate),
        });
    } catch (error) {
        for (const assetClass of ASSET_CLASSES) {
            const errorNode = $('#asset-class-' + assetClass.id + '-error');
            if (errorNode) {
                errorNode.textContent = 'Portfolio positions could not be computed: ' + (error instanceof Error ? error.message : 'invalid data');
                errorNode.hidden = false;
            }
        }
        return;
    }
    const { grouped } = groupPositionsByAssetClass(positions, ledger.investmentInstruments, ledger.investmentValuations);
    const manualRealEstate = await loadFamilyManualHoldings();
    for (const assetClass of ASSET_CLASSES) {
        const rows = [...grouped.get(assetClass.id)];
        if (assetClass.id === 'real-estate') rows.push(...manualRealEstate);
        cachedRows.set(assetClass.id, rows);
        const status = $('#asset-class-' + assetClass.id + '-status');
        if (status) status.textContent = rows.length + ' holding' + (rows.length === 1 ? '' : 's');
        renderClass(assetClass, rows);
    }
}

for (const assetClass of ASSET_CLASSES) {
    const search = $('#asset-class-' + assetClass.id + '-search');
    if (search) {
        search.addEventListener('input', () => {
            state.get(assetClass.id).query = search.value;
            state.get(assetClass.id).page = 1;
            rerenderClass(assetClass);
        });
    }
    const sort = $('#asset-class-' + assetClass.id + '-sort');
    if (sort) {
        sort.addEventListener('change', () => {
            state.get(assetClass.id).sort = sort.value;
            rerenderClass(assetClass);
        });
    }
}

// Re-render on ledger/corporate-action/registry changes (and on
// every unscoped workspace switch); previously this view loaded
// once and went stale after ledger edits.
onWorkspaceUpdated([
    ...Object.values(INVESTMENT_STORAGE_KEYS),
    CORPORATE_ACTIONS_STORAGE_NAMESPACE, 'pfo-os.family-registry.v1',
], () => { void loadAll(); });
loadAll();
