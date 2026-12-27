import { partitionedCorporateActions, CORPORATE_ACTIONS_STORAGE_NAMESPACE } from './investment-corporate-actions.js';
import { validateInvestmentLedgerCollections } from './investment-ledger.js';
import { buildTaxLotReport, formatMinorUnits, sessionTaxRuleSet } from './investment-tax-lots.js';
import { onWorkspaceUpdated, sharedWorkspaceSnapshot } from './workspace-snapshot.js';
import {
    RENDER_WINDOW_LIMITS, renderWindow, renderWindowDisclosure,
} from './render-window.js';

/**
 * Mission 10 B: tax lots & capital gains workspace. Read-only
 * derived view over the private ledger; renders with textContent
 * only (no innerHTML sinks). Demo workspace is inert.
 */

const LEDGER_KEYS = {
    investmentAccounts: 'pfo-os.investment-accounts.v1',
    investmentInstruments: 'pfo-os.investment-instruments.v1',
    investmentTransactions: 'pfo-os.investment-transactions.v1',
    investmentValuations: 'pfo-os.investment-valuations.v1',
};
const $ = (selector) => document.querySelector(selector);

function privateWorkspace() {
    return $('#workspace-label')?.textContent.includes('PRIVATE') === true;
}

function readLedger() {
    const collections = {};
    for (const [name, key] of Object.entries(LEDGER_KEYS)) {
        const value = sharedWorkspaceSnapshot().read(key, []);
        if (!Array.isArray(value)) throw new Error('Saved ' + name + ' data is not a collection.');
        collections[name] = value;
    }
    return validateInvestmentLedgerCollections(collections);
}

function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className !== undefined) node.className = className;
    return node;
}

function table(headers, rows) {
    const wrap = element('div', undefined, 'table-wrap');
    const tbl = element('table');
    const thead = element('thead');
    const headRow = element('tr');
    for (const header of headers) headRow.append(element('th', header));
    thead.append(headRow);
    const tbody = element('tbody');
    for (const row of rows) {
        const tr = element('tr');
        for (const cell of row) tr.append(element('td', cell));
        tbody.append(tr);
    }
    tbl.append(thead, tbody);
    wrap.append(tbl);
    return wrap;
}

/**
 * Append a render-capped table (Wave J1): only the visible rows
 * are mapped and rendered, and any omitted rows are disclosed
 * with their exact count. Summary figures always cover every
 * record; previously only the lot/disposal tables disclosed
 * their 500-row slice and the drilldowns capped silently.
 */
function appendCappedTable(output, headers, items, noun, toRow) {
    const window = renderWindow(items, RENDER_WINDOW_LIMITS.tableRows, 'earliest');
    const disclosure = renderWindowDisclosure(window, noun, 'further',
        'Summary figures above include every record; no record was changed.');
    if (disclosure) output.append(element('p', disclosure, 'form-note'));
    output.append(table(headers, window.visible.map(toRow)));
}

function render() {
    const output = $('#tax-lots-output');
    const errorNode = $('#tax-lots-error');
    if (!output) return;
    output.replaceChildren();
    errorNode.hidden = true;
    if (!privateWorkspace()) {
        output.append(element('p', 'Tax lots are derived from your private ledger. Switch to the private workspace to view them; sample mode shows no tax figures.', 'form-note'));
        return;
    }
    try {
        const ledger = readLedger();
        const asOfValue = $('#tax-lots-as-of').value;
        const asOfDate = asOfValue ? new Date(asOfValue + 'T00:00:00.000Z') : new Date();
        const { corporateActions, unappliedCorporateActions } = partitionedCorporateActions(asOfDate);
        const taxRules = sessionTaxRuleSet({
            equityDays: Number($('#tax-lots-equity-days').value),
            otherDays: Number($('#tax-lots-other-days').value),
        });
        const report = buildTaxLotReport({
            accounts: ledger.investmentAccounts,
            instruments: ledger.investmentInstruments,
            transactions: ledger.investmentTransactions,
            valuations: ledger.investmentValuations,
            asOfDate,
            corporateActions,
            unappliedCorporateActions,
            taxRules,
        });

        output.append(element('p',
            'Rule set: ' + report.ruleSet.label + ' (' + report.ruleSet.id + ' v' + report.ruleSet.version
            + ', status: ' + report.ruleSet.status + '). Classification only — no tax payable is computed.',
            'form-note'));

        const stats = element('div', undefined, 'investment-ledger-stats');
        // Totals are per currency and never added across currencies;
        // a multi-currency report shows one labelled set per currency.
        const currencySummaries = Array.isArray(report.summaryByCurrency)
            && report.summaryByCurrency.length > 0
            ? report.summaryByCurrency
            : [report.summary];
        const statRows = [];
        for (const entry of currencySummaries) {
            const prefix = currencySummaries.length > 1 ? entry.currency + ' ' : '';
            statRows.push(
                [prefix + 'Realised short-term', formatMinorUnits(entry.realizedShortTermPaise, entry.currency)],
                [prefix + 'Realised long-term', formatMinorUnits(entry.realizedLongTermPaise, entry.currency)],
                [prefix + 'Unrealised short-term', formatMinorUnits(entry.unrealizedShortTermPaise, entry.currency)],
                [prefix + 'Unrealised long-term', formatMinorUnits(entry.unrealizedLongTermPaise, entry.currency)],
                [prefix + 'Dividend income', formatMinorUnits(entry.dividendIncomePaise, entry.currency)],
                // Evidenced renunciation proceeds: disclosed
                // separately, never classified as a gain (tax
                // treatment unconfirmed until rules are confirmed).
                [prefix + 'Rights renunciation proceeds (unclassified)',
                    formatMinorUnits(entry.rightsRenunciationProceedsPaise ?? 0, entry.currency)],
            );
        }
        statRows.push(['Unvalued lots', String(report.summary.unvaluedLotCount)]);
        for (const [label, value] of statRows) {
            const cell = element('div');
            cell.append(element('strong', value), element('span', label));
            stats.append(cell);
        }
        output.append(stats);

        output.append(element('h4', 'Open tax lots'));
        if (report.unrealized.length === 0) {
            output.append(element('p', 'No open lots as of this date.', 'form-note'));
        } else {
            appendCappedTable(output,
                ['Instrument', 'Lot', 'Account', 'Acquired', 'Qty', 'Unit cost', 'Cost basis', 'Market value', 'Unrealised gain', 'Valuation', 'Holding', 'Class if sold'],
                report.unrealized, 'open tax lots', (lot) => [
                    lot.instrumentName, lot.lotId, lot.accountId, lot.acquisitionDate.slice(0, 10), String(lot.quantity),
                    formatMinorUnits(lot.unitCostPaise, lot.currency),
                    formatMinorUnits(lot.costBasisPaise, lot.currency), formatMinorUnits(lot.marketValuePaise, lot.currency),
                    formatMinorUnits(lot.unrealizedGainPaise, lot.currency),
                    lot.valuationAsOf === null
                        ? 'Unavailable — no valuation'
                        : formatMinorUnits(lot.valuationUnitPricePaise, lot.currency) + ' @ ' + lot.valuationAsOf.slice(0, 10)
                            + ' (' + lot.valuationSourceType + ': ' + lot.valuationSourceName + ')',
                    String(lot.holdingDays) + ' days (long-term after ' + String(lot.longTermAfterDays) + ')', lot.classification,
                ]);
        }

        output.append(element('h4', 'Realised disposals (FIFO)'));
        if (report.disposals.length === 0) {
            output.append(element('p', 'No disposals recorded as of this date.', 'form-note'));
        } else {
            appendCappedTable(output,
                ['Instrument', 'Lot', 'Sale transaction', 'Acquired', 'Disposed', 'Qty', 'Unit proceeds', 'Unit cost', 'Proceeds', 'Cost basis', 'Gain', 'Holding', 'Class'],
                report.disposals, 'realised disposals', (d) => [
                    d.instrumentName, d.lotId, d.saleTransactionId, d.acquisitionDate.slice(0, 10), d.disposalDate.slice(0, 10),
                    String(d.quantity),
                    formatMinorUnits(d.unitProceedsPaise, d.currency), formatMinorUnits(d.unitCostPaise, d.currency),
                    formatMinorUnits(d.proceedsPaise, d.currency), formatMinorUnits(d.costBasisPaise, d.currency),
                    formatMinorUnits(d.gainPaise, d.currency),
                    String(d.holdingDays) + ' days (long-term after ' + String(d.longTermAfterDays) + ')', d.classification,
                ]);
        }

        // Every summary figure drills to its events/evidence below:
        // dividend income to ledger/corporate-action sources, rights
        // outcomes to record-date entitlement, and each lot's
        // corporate-action-adjusted cost basis to its history.
        const dividendEvents = Array.isArray(report.dividendEvents) ? report.dividendEvents : [];
        output.append(element('h4', 'Dividend income drilldown'));
        if (dividendEvents.length === 0) {
            output.append(element('p', 'No dividend income recorded as of this date.', 'form-note'));
        } else {
            appendCappedTable(output,
                ['Instrument', 'Account', 'Date', 'Source', 'Evidence', 'Shares held', 'Per share', 'Amount'],
                dividendEvents, 'dividend events', (event) => [
                    event.instrumentName, event.accountId, event.date.slice(0, 10),
                    event.sourceKind + ' ' + event.sourceId, event.evidenceId ?? '—',
                    event.quantity === null ? '—' : String(event.quantity),
                    event.amountPerSharePaise === null ? '—' : formatMinorUnits(event.amountPerSharePaise, event.currency),
                    formatMinorUnits(event.amountPaise, event.currency),
                ]);
        }

        const rightsEvents = Array.isArray(report.rightsEvents) ? report.rightsEvents : [];
        output.append(element('h4', 'Rights issues drilldown'));
        if (rightsEvents.length === 0) {
            output.append(element('p', 'No rights issues applied as of this date.', 'form-note'));
        } else {
            appendCappedTable(output,
                ['Instrument', 'Account', 'Record date', 'Allotment', 'Record holdings', 'Ratio', 'Entitled', 'Exercised', 'Renounced', 'Lapsed', 'Subscription cost', 'Renunciation proceeds', 'Lot', 'Evidence'],
                rightsEvents, 'rights events', (event) => [
                    event.instrumentName, event.accountId, event.recordDate.slice(0, 10), event.allotmentDate.slice(0, 10),
                    String(event.recordQuantity), String(event.ratio), String(event.entitlementQuantity),
                    String(event.exercisedQuantity), String(event.renouncedQuantity), String(event.lapsedQuantity),
                    formatMinorUnits(event.subscriptionCostPaise, event.currency),
                    formatMinorUnits(event.renouncedProceedsPaise, event.currency),
                    event.lotId ?? '— (nothing exercised)', event.evidenceId ?? event.eventId,
                ]);
        }

        output.append(element('h4', 'Lot history (corporate-action-adjusted cost basis)'));
        // Count every history event for the disclosure, but only
        // materialize the rendered rows (Wave J1).
        const historyItems = [];
        for (const lot of report.lots) {
            for (const event of lot.history) historyItems.push({ lot, event });
        }
        if (historyItems.length === 0) {
            output.append(element('p', 'No lots as of this date.', 'form-note'));
        } else {
            appendCappedTable(output,
                ['Instrument', 'Lot', 'Lot source', 'Event', 'Date', 'Qty delta', 'Unit cost after', 'Event source', 'Detail'],
                historyItems, 'lot history events', ({ lot, event }) => [
                    lot.instrumentName, lot.lotId,
                    lot.sourceKind + ' ' + lot.sourceTransactionId
                        + (lot.evidenceId ? ' · evidence ' + lot.evidenceId : '')
                        + (lot.parentLotId ? ' · parent lot ' + lot.parentLotId : ''),
                    event.type, event.date.slice(0, 10), String(event.quantityDelta),
                    formatMinorUnits(event.unitCostPaise, lot.currency),
                    event.sourceId + (event.evidenceId ? ' · evidence ' + event.evidenceId : ''),
                    event.note,
                ]);
        }
        const disclosures = Array.isArray(report.disclosures) ? report.disclosures : [];
        if (disclosures.length > 0) {
            output.append(element('h4', 'Disclosures (owner-confirmed rules)'));
            const disclosureList = element('ul');
            for (const line of disclosures) disclosureList.append(element('li', line));
            output.append(disclosureList);
        }

        output.append(element('h4', 'Assumptions'));
        const assumptions = element('ul');
        for (const line of report.assumptions) assumptions.append(element('li', line));
        output.append(assumptions);

        if (report.warnings.length > 0) {
            output.append(element('h4', 'Data-quality warnings'));
            const warnings = element('ul');
            for (const line of report.warnings) warnings.append(element('li', line));
            output.append(warnings);
        }
    } catch (error) {
        errorNode.textContent = error instanceof Error ? error.message : 'Tax lot report could not be built.';
        errorNode.hidden = false;
    }
}

export function initializeTaxLotsWorkspace() {
    if (!$('#tax-lots-output')) return;
    const now = new Date();
    const today = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
    const asOf = $('#tax-lots-as-of');
    if (asOf && !asOf.value) asOf.value = today;
    for (const selector of ['#tax-lots-as-of', '#tax-lots-equity-days', '#tax-lots-other-days']) {
        $(selector)?.addEventListener('change', render);
    }
    onWorkspaceUpdated(
        [...Object.values(LEDGER_KEYS), CORPORATE_ACTIONS_STORAGE_NAMESPACE], render);
    render();
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initializeTaxLotsWorkspace, { once: true });
} else {
    initializeTaxLotsWorkspace();
}
