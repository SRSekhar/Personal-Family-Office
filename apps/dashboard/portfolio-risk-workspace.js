import { analyzeInvestmentPortfolio } from './investment-portfolio.js';
import { validateInvestmentLedgerCollections } from './investment-ledger.js';
import { partitionedCorporateActions } from './investment-corporate-actions.js';
import { analyzePortfolioRisk, renderPortfolioRiskHtml } from './portfolio-risk.js';

const $ = (s) => document.querySelector(s);
const escape = (v) => String(v).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const KEYS = { investmentAccounts: 'pfo-os.investment-accounts.v1', investmentInstruments: 'pfo-os.investment-instruments.v1', investmentTransactions: 'pfo-os.investment-transactions.v1', investmentValuations: 'pfo-os.investment-valuations.v1' };

function readLedger() {
    const input = {};
    for (const [name, key] of Object.entries(KEYS)) {
        const raw = localStorage.getItem(key);
        const value = raw === null ? [] : JSON.parse(raw);
        if (!Array.isArray(value)) throw new Error('Saved ' + name + ' data is not a collection.');
        input[name] = value;
    }
    return validateInvestmentLedgerCollections(input);
}

function render() {
    const container = $('#portfolio-risk-content');
    if (!container) return;
    if (!$('#workspace-label')?.textContent.includes('PRIVATE')) {
        container.innerHTML = '<p class="form-note">Switch to the private workspace to view portfolio risk.</p>';
        return;
    }
    try {
        const ledger = readLedger();
        const asOfDate = new Date();
        const positions = analyzeInvestmentPortfolio({
            accounts: ledger.investmentAccounts, instruments: ledger.investmentInstruments,
            transactions: ledger.investmentTransactions, valuations: ledger.investmentValuations,
            asOfDate, recordedAtCutoff: asOfDate,
            ...partitionedCorporateActions(asOfDate),
        });
        const classificationsRaw = localStorage.getItem('pfo-os.instrument-classifications.v1');
        const classifications = classificationsRaw === null ? [] : JSON.parse(classificationsRaw);
        if (!Array.isArray(classifications)) throw new Error('Saved instrument classifications are not a collection.');
        const expensesRaw = $('#portfolio-risk-expenses')?.value;
        const expenses = expensesRaw ? Math.round(Number(expensesRaw) * 100) : undefined;
        const currencies = [...new Set(positions.map((p) => p.currency))].sort();
        container.innerHTML = currencies.length === 0
            ? '<p class="form-note">No open positions. Record transactions and valuations to see risk and concentration.</p>'
            : currencies.map((currency) => '<h4>' + escape(currency) + '</h4>' + renderPortfolioRiskHtml(
                analyzePortfolioRisk(positions.filter((p) => p.currency === currency), ledger.investmentInstruments, asOfDate,
                    { classifications, ...(expenses > 0 ? { monthlyExpensesMinorUnits: expenses } : {}) }), currency)).join('');
    } catch (error) {
        container.innerHTML = '<p class="validation-message" role="alert"></p>';
        container.firstChild.textContent = error.message;
    }
}

document.addEventListener('DOMContentLoaded', render);
// Workspace updates are dispatched on window (app.js switchWorkspace
// and every ledger edit); a document listener never fires for them,
// which left stale/private risk figures on screen after a switch.
window.addEventListener('pfo:workspace-updated', render);
$('#portfolio-risk-expenses')?.addEventListener('change', render);
