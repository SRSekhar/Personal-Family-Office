import { analyzeConsolidatedPerformance } from './analytics-runtime/ConsolidatedPerformance.js';
import { validateInvestmentLedgerCollections } from './investment-ledger.js';
import { sharedWorkspaceSnapshot, shouldRefreshForEvent } from './workspace-snapshot.js';
import { toLedgerAnalysisInput } from './investment-portfolio.js';
import {
    partitionStoredCorporateActionsForPortfolio,
    readStoredCorporateActions,
} from './investment-corporate-actions.js';

// Mission 10, workstream A: consolidated performance panel. All
// figures come from the canonical analytics engine
// (`analyzeConsolidatedPerformance`) over the same ledger adapter
// the portfolio view uses — no dashboard-side calculation mirror.
// Unavailable figures render their reason; nothing is estimated.

const $ = (selector) => document.querySelector(selector);

function formatPaise(paise, currency) {
    if (paise === null) return 'Unavailable';
    return new Intl.NumberFormat('en-IN', {
        style: 'currency', currency, maximumFractionDigits: 2,
    }).format(paise / 100);
}

function formatReturn(figure) {
    if (figure.value === null) return 'Unavailable — ' + figure.unavailableReason;
    return (figure.value * 100).toFixed(2) + '%';
}

export function consolidatedPerformanceLines(result) {
    return [
        ['Cash-flow basis', result.cashFlowBasis === 'account-funding'
            ? 'Account deposits/withdrawals'
            : result.cashFlowBasis === 'mixed'
                ? 'Mixed per account — deposits/withdrawals where funding is recorded, purchases as contributions elsewhere'
                : 'Purchases as contributions (no funding records)'],
        ['Invested (gross contributions)', formatPaise(result.investedPaise, result.currency)],
        ['Withdrawn / receipts', formatPaise(result.withdrawnPaise, result.currency)],
        ['Net invested', formatPaise(result.netInvestedPaise, result.currency)],
        ['Current value (holdings)', result.currentValuePaise === null
            ? 'Unavailable — ' + result.unvaluedOpenPositionCount + ' open position(s) unvalued; valued subtotal '
                + formatPaise(result.valuedCurrentValuePaise, result.currency)
            : formatPaise(result.currentValuePaise, result.currency)],
        ['Ledger cash', result.cashBalancePaise === null
            ? 'Unavailable on transaction basis'
            : formatPaise(result.cashBalancePaise, result.currency)
                + (result.cashFlowBasis === 'mixed' ? ' (funded accounts only)' : '')],
        ...(result.warnings ?? []).map((warning) => ['Warning', warning.message]),
        ['Realised gain', formatPaise(result.realizedGainPaise, result.currency)],
        ['Unrealised gain', formatPaise(result.unrealizedGainPaise, result.currency)],
        ['Dividends + interest', formatPaise(result.dividendIncomePaise + result.interestIncomePaise, result.currency)],
        ['Fees + taxes', formatPaise(result.feesPaise + result.taxesPaise, result.currency)],
        ['Absolute return', formatReturn(result.absoluteReturn)],
        ['XIRR (money-weighted, annualised)', formatReturn(result.xirr)],
        ['Time-weighted return', formatReturn(result.timeWeightedReturn)],
        ['Valuation quality', result.valuationQuality + ' (stale after ' + result.staleAfterDays + ' days)'],
        ['Contribution cadence', result.contributionCadence.contributionCount + ' contribution(s) over '
            + result.contributionCadence.distinctContributionMonths + ' month(s)'
            + (result.contributionCadence.averageMonthlyContributionPaise === null
                ? ''
                : '; average ' + formatPaise(result.contributionCadence.averageMonthlyContributionPaise, result.currency) + '/month')],
    ];
}

export function consolidatedPerformanceDrilldown(result) {
    const flows = (result.externalCashFlows ?? []).map((flow) => [
        flow.date.slice(0, 10) + ' · ' + flow.kind,
        formatPaise(flow.amountPaise, result.currency),
    ]);
    const subPeriods = (result.timeWeightedSubPeriods ?? []).map((period) => [
        period.fromDate.slice(0, 10) + ' → ' + period.toDate.slice(0, 10),
        'start ' + formatPaise(period.startValuePaise, result.currency)
            + ', end ' + formatPaise(period.endValuePaise, result.currency)
            + ', net external flow ' + formatPaise(period.netExternalFlowPaise, result.currency)
            + ', period return ' + (period.periodReturn * 100).toFixed(2) + '%',
    ]);
    return { flows, subPeriods };
}

function readLedgerCollections() {
    const keys = {
        investmentAccounts: 'pfo-os.investment-accounts.v1',
        investmentInstruments: 'pfo-os.investment-instruments.v1',
        investmentTransactions: 'pfo-os.investment-transactions.v1',
        investmentValuations: 'pfo-os.investment-valuations.v1',
    };
    const input = {};
    for (const [name, key] of Object.entries(keys)) {
        const value = sharedWorkspaceSnapshot().read(key, []);
        if (!Array.isArray(value)) throw new Error('Saved ' + name + ' data is not an array.');
        input[name] = value;
    }
    return validateInvestmentLedgerCollections(input);
}

function render() {
    const container = $('#consolidated-performance-results');
    const error = $('#consolidated-performance-error');
    if (!container) return;
    container.replaceChildren();
    error.hidden = true;
    error.textContent = '';
    const isPrivate = $('#workspace-label')?.textContent.includes('PRIVATE');
    if (!isPrivate) {
        const note = document.createElement('p');
        note.className = 'form-note';
        note.textContent = 'Switch to the private workspace to view consolidated performance. Sample data is never mixed in.';
        container.append(note);
        return;
    }
    try {
        const dateInput = $('#consolidated-performance-as-of');
        const date = dateInput.value || new Date().toISOString().slice(0, 10);
        const [year, month, day] = date.split('-').map(Number);
        const asOfDate = new Date(Date.UTC(year, month - 1, day, 23, 59, 59, 999));
        const ledger = readLedgerCollections();
        const { actions, unapplied } = partitionStoredCorporateActionsForPortfolio(
            readStoredCorporateActions(), asOfDate,
        );
        const assetClassByInstrumentId = {};
        for (const instrument of ledger.investmentInstruments) {
            if (instrument.type) assetClassByInstrumentId[instrument.id] = instrument.type;
        }
        const result = analyzeConsolidatedPerformance({
            ...toLedgerAnalysisInput({
                accounts: ledger.investmentAccounts,
                instruments: ledger.investmentInstruments,
                transactions: ledger.investmentTransactions,
                valuations: ledger.investmentValuations,
                asOfDate,
                corporateActions: actions,
                unappliedCorporateActions: unapplied,
            }),
            assetClassByInstrumentId,
        });
        const card = document.createElement('article');
        card.className = 'investment-portfolio-card';
        const title = document.createElement('h4');
        title.textContent = 'Consolidated performance · ' + result.currency + ' · as of ' + date;
        card.append(title);
        for (const [label, value] of consolidatedPerformanceLines(result)) {
            const line = document.createElement('p');
            const strong = document.createElement('strong');
            strong.textContent = label + ': ';
            line.append(strong, document.createTextNode(value));
            card.append(line);
        }
        const drilldown = consolidatedPerformanceDrilldown(result);
        for (const [heading, rows] of [
            ['External cash flows behind XIRR/absolute return (contributions negative, receipts/terminal positive)', drilldown.flows.map(([label, value]) => ({ label, text: value }))],
            ['Time-weighted sub-periods', drilldown.subPeriods.map(([label, value]) => ({ label, text: value }))],
        ]) {
            const sub = document.createElement('h5');
            sub.textContent = heading;
            card.append(sub);
            if (rows.length === 0) {
                const note = document.createElement('p');
                note.className = 'form-note';
                note.textContent = 'Unavailable — no underlying records; nothing is estimated.';
                card.append(note);
            }
            for (const row of rows) {
                const line = document.createElement('p');
                line.textContent = row.label + ' — ' + row.text;
                card.append(line);
            }
        }
        for (const [heading, rows] of [
            ['By account', result.byAccount],
            ['By asset class', result.byAssetClass],
            ['By instrument', result.byInstrument],
        ]) {
            const sub = document.createElement('h5');
            sub.textContent = heading;
            card.append(sub);
            for (const row of rows) {
                const line = document.createElement('p');
                line.textContent = row.label + ' — value '
                    + formatPaise(row.currentValuePaise, result.currency)
                    + ', realised ' + formatPaise(row.realizedGainPaise, result.currency)
                    + ', unrealised ' + formatPaise(row.unrealizedGainPaise, result.currency)
                    + ' (' + row.valuationQuality + ')';
                card.append(line);
            }
        }
        for (const limitation of result.assumptionsAndLimitations) {
            const note = document.createElement('p');
            note.className = 'form-note';
            note.textContent = limitation;
            card.append(note);
        }
        container.append(card);
    } catch (failure) {
        error.hidden = false;
        error.textContent = failure instanceof Error ? failure.message : 'Consolidated performance could not be calculated.';
    }
}

let initialized = false;

export function initializeConsolidatedPerformance() {
    const button = $('#consolidated-performance-refresh');
    if (!button || initialized) return;
    initialized = true;
    const dateInput = $('#consolidated-performance-as-of');
    if (dateInput && !dateInput.value) {
        dateInput.value = new Date().toISOString().slice(0, 10);
    }
    button.addEventListener('click', render);
    // Re-render on every workspace switch / ledger edit: without
    // this, private figures stayed on screen in the sample
    // workspace and went stale after ledger changes. render()
    // itself refuses to show figures outside the private workspace.
    window.addEventListener('pfo:workspace-updated', (event) => {
        if (shouldRefreshForEvent(event, Object.values({
            a: 'pfo-os.investment-accounts.v1', i: 'pfo-os.investment-instruments.v1',
            t: 'pfo-os.investment-transactions.v1', v: 'pfo-os.investment-valuations.v1',
        }))) render();
    });
    render();
}
