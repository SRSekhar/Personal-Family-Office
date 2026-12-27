import { analyzeInvestmentPerformanceMath } from './calculators-runtime/InvestmentPerformanceMath.js';
import { validateInvestmentLedgerCollections } from './investment-ledger.js';
import { validateInvestmentCashCollections } from './investment-cash-ledger.js';
import {
    ACCOUNT_LINKS_STORAGE_KEY,
    resolveAccountLinks,
    validateAccountLinkCollection,
} from './account-linking.js';
import { validateFamilyRegistryCollections } from './family-registry.js';
import { initializeInvestmentPortfolioView } from './investment-portfolio.js';
import { initializeInvestmentPortfolioOverviewView } from './investment-portfolio-overview.js';
import { initializeInvestmentCashWorkspace } from './investment-cash-workspace.js';
import { initializeInvestmentAllocationWorkspace } from './investment-allocation-workspace.js';
import { announceWorkspaceUpdated, onWorkspaceUpdated, sharedWorkspaceSnapshot } from './workspace-snapshot.js';
import { createCollectionGuard } from './storage.js';
// Wave N1 cross-tab guard (see storage.js): baseline at
// load/render/fresh-read, refuse whole-collection saves
// over a divergence since that sync point.
const collectionGuard = createCollectionGuard(() => localStorage);
import {
    RENDER_WINDOW_LIMITS, appendRenderDisclosureRow, renderWindow, renderWindowDisclosure,
} from './render-window.js';

const keys = {
    investmentAccounts: 'pfo-os.investment-accounts.v1',
    investmentInstruments: 'pfo-os.investment-instruments.v1',
    investmentTransactions: 'pfo-os.investment-transactions.v1',
    investmentValuations: 'pfo-os.investment-valuations.v1'
};
const cashKeys = {
    investmentCashAccounts: 'pfo-os.investment-cash-accounts.v1',
    investmentCashMovements: 'pfo-os.investment-cash-movements.v1',
    investmentCashTransfers: 'pfo-os.investment-cash-transfers.v1',
    investmentCashStatements: 'pfo-os.investment-cash-statements.v1'
};
const accountTypes = ['Brokerage', 'MutualFund', 'Retirement', 'ProvidentFund', 'FixedDeposit', 'Other'];
const instrumentTypes = ['Equity', 'MutualFund', 'ETF', 'Bond', 'FixedDeposit', 'PublicProvidentFund', 'NationalPensionSystem', 'EmployeesProvidentFund', 'Gold', 'Silver', 'RealEstateInvestment', 'Cryptocurrency', 'AlternativeInvestment', 'Other'];
const transactionTypes = ['Purchase', 'Sale', 'Dividend', 'Interest', 'Fee', 'Tax', 'Transfer', 'Deposit', 'Withdrawal'];
const currencies = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'JPY', 'AUD', 'CAD', 'CHF'];
const FAMILY_REGISTRY_STORAGE_KEY = 'pfo-os.family-registry.v1';
// Intelligence drill-down filter (workstream P): when set, the
// transaction history shows only the announced transaction ids.
let drillDownFilter = null;
const $ = (selector) => document.querySelector(selector);
const escape = (value) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const moneyFormatters = new Map();
const money = (value, currency) => {
    if (!moneyFormatters.has(currency)) moneyFormatters.set(currency, new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: 2 }));
    return moneyFormatters.get(currency).format(value);
};
const RENDER_CAP = RENDER_WINDOW_LIMITS.tableRows;
const dateAtUtcStart = (date) => new Date(date + 'T00:00:00.000Z').toISOString();

function readLedger() {
    const collections = {};
    for (const [name, key] of Object.entries(keys)) {
        collectionGuard.note(key);
        const parsed = sharedWorkspaceSnapshot().read(key, []);
        if (!Array.isArray(parsed)) throw new Error('Saved ' + name + ' data is not an array.');
        collections[name] = parsed;
    }
    return validateInvestmentLedgerCollections(collections);
}
function readCashAccounts(ledger) {
    const collections = {};
    for (const [name, key] of Object.entries(cashKeys)) {
        const parsed = sharedWorkspaceSnapshot().read(key, []);
        if (!Array.isArray(parsed)) throw new Error('Saved ' + name + ' data is not an array.');
        collections[name] = parsed;
    }
    return validateInvestmentCashCollections({ ...ledger, ...collections }).investmentCashAccounts;
}
function saveCollection(name, items) {
    const current = readLedger();
    const next = validateInvestmentLedgerCollections({ ...current, [name]: items });
    collectionGuard.write(keys[name], JSON.stringify(next[name]), 'Investment ' + name);
    announceWorkspaceUpdated(window, [keys[name]]);
}
function options(items, valueKey, label) {
    return items.map((item) => '<option value="' + escape(item[valueKey]) + '">' + escape(label(item)) + '</option>').join('');
}
// Read-only link column (Mission 9, workstream D): the linked family
// account for each ledger account, from the localStorage link
// collection. A link collection that fails validation is ignored here
// (the Account linking view reports it); a missing link means
// "Not linked". The family account name comes from the localStorage
// registry mirror when present; otherwise the linked family account
// id is shown — it is exact, from the link record itself.
function readLinkedFamilyAccountIds() {
    try {
        if (localStorage.getItem(ACCOUNT_LINKS_STORAGE_KEY) === null) return new Map();
        const links = sharedWorkspaceSnapshot().read(ACCOUNT_LINKS_STORAGE_KEY, []);
        validateAccountLinkCollection(links);
        return resolveAccountLinks(links).familyAccountIdByLedgerAccountId;
    } catch {
        return new Map();
    }
}

function readFamilyAccountNames() {
    try {
        if (localStorage.getItem(FAMILY_REGISTRY_STORAGE_KEY) === null) return new Map();
        const registry = validateFamilyRegistryCollections(
            sharedWorkspaceSnapshot().read(FAMILY_REGISTRY_STORAGE_KEY));
        return new Map(registry.familyAccounts.map((account) => [account.id, account.name]));
    } catch {
        return new Map();
    }
}

function render() {
    const panel = $('#investment-ledger');
    if (!panel) return;
    const privateWorkspace = $('#workspace-label')?.textContent.includes('PRIVATE') === true;
    $('#investment-ledger-demo-note').hidden = privateWorkspace;
    if (!privateWorkspace) {
        $('#investment-ledger-error').hidden = true;
        panel.querySelectorAll('form input, form select, form button').forEach((control) => { control.disabled = true; });
        panel.querySelectorAll('form input').forEach((control) => { control.value = ''; });
        for (const id of ['investment-account-count', 'investment-instrument-count', 'investment-transaction-count', 'investment-valuation-count']) {
            $('#' + id).textContent = '0';
        }
        for (const id of ['investment-transaction-account', 'investment-transaction-cash-account', 'investment-transaction-instrument', 'investment-transaction-destination', 'investment-valuation-instrument']) {
            $('#' + id).replaceChildren();
        }
        for (const id of ['investment-account-rows', 'investment-instrument-rows', 'investment-transaction-rows', 'investment-valuation-rows']) {
            $('#' + id).replaceChildren();
        }
        return;
    }
    let ledger;
    try { ledger = readLedger(); }
    catch (error) {
        $('#investment-ledger-error').textContent = error instanceof Error ? error.message : 'Investment data could not be read.';
        $('#investment-ledger-error').hidden = false;
        for (const id of ['investment-account-rows', 'investment-instrument-rows', 'investment-transaction-rows', 'investment-valuation-rows']) {
            $('#' + id).replaceChildren();
        }
        panel.querySelectorAll('form button').forEach((button) => { button.disabled = true; });
        return;
    }
    panel.querySelectorAll('form input, form select, form button').forEach((control) => { control.disabled = false; });
    $('#investment-ledger-error').hidden = true;
    $('#investment-account-count').textContent = String(ledger.investmentAccounts.length);
    $('#investment-instrument-count').textContent = String(ledger.investmentInstruments.length);
    $('#investment-transaction-count').textContent = String(ledger.investmentTransactions.length);
    $('#investment-valuation-count').textContent = String(ledger.investmentValuations.length);
    const previousAccountId = $('#investment-transaction-account').value;
    $('#investment-transaction-account').innerHTML = options(ledger.investmentAccounts, 'id', (item) => item.name + ' · ' + item.institution);
    if (ledger.investmentAccounts.some((item) => item.id === previousAccountId)) {
        $('#investment-transaction-account').value = previousAccountId;
    }
    let cashAccounts = [];
    try { cashAccounts = readCashAccounts(ledger); }
    catch { /* the cash-ledger panel reports unreadable cash storage without blocking the rest of the ledger */ }
    const selectedInvestmentAccountId = $('#investment-transaction-account').value || ledger.investmentAccounts[0]?.id;
    const linkedCashAccounts = cashAccounts.filter((item) => item.investmentAccountId === selectedInvestmentAccountId);
    const previousCashAccountId = $('#investment-transaction-cash-account').value;
    $('#investment-transaction-cash-account').innerHTML = '<option value="">Not linked — reconciliation unavailable</option>'
        + options(linkedCashAccounts, 'id', (item) => item.name + ' · ' + item.currency).replace('<option value="">Select…</option>', '');
    if (linkedCashAccounts.some((item) => item.id === previousCashAccountId)) {
        $('#investment-transaction-cash-account').value = previousCashAccountId;
    }
    $('#investment-transaction-instrument').innerHTML = options(ledger.investmentInstruments, 'id', (item) => item.name + ' · ' + item.currency);
    const previousDestinationId = $('#investment-transaction-destination').value;
    $('#investment-transaction-destination').innerHTML = options(
        ledger.investmentAccounts.filter((item) => item.id !== selectedInvestmentAccountId),
        'id', (item) => item.name + ' · ' + item.institution);
    if (ledger.investmentAccounts.some((item) => item.id === previousDestinationId && item.id !== selectedInvestmentAccountId)) {
        $('#investment-transaction-destination').value = previousDestinationId;
    }
    $('#investment-valuation-instrument').innerHTML = options(ledger.investmentInstruments, 'id', (item) => item.name + ' · ' + item.currency);
    const linkedFamilyAccountIdByLedgerAccountId = readLinkedFamilyAccountIds();
    const familyAccountNames = readFamilyAccountNames();
    // Display windows only (Wave J1): counts above and every
    // select option still cover all accounts/instruments.
    const accountWindow = renderWindow(ledger.investmentAccounts, RENDER_CAP, 'earliest');
    $('#investment-account-rows').innerHTML = accountWindow.visible.map((item) => {
        const linkedFamilyAccountId = linkedFamilyAccountIdByLedgerAccountId.get(item.id);
        const linkedFamilyAccount = linkedFamilyAccountId === undefined
            ? 'Not linked'
            : familyAccountNames.get(linkedFamilyAccountId) ?? linkedFamilyAccountId;
        return '<tr><td>' + escape(item.name) + '</td><td>' + escape(item.institution) + '</td><td>' + escape(item.type) + '</td><td>' + escape(item.currency) + '</td><td>' + escape(linkedFamilyAccount) + '</td></tr>';
    }).join('');
    appendRenderDisclosureRow(document, $('#investment-account-rows'), 5, renderWindowDisclosure(
        accountWindow, 'investment accounts', 'further',
        'The account count above and every account select include all accounts.'));
    const instrumentWindow = renderWindow(ledger.investmentInstruments, RENDER_CAP, 'earliest');
    $('#investment-instrument-rows').innerHTML = instrumentWindow.visible.map((item) => '<tr><td>' + escape(item.name) + '</td><td>' + escape(item.type) + '</td><td>' + escape(item.symbol ?? '—') + '</td><td>' + escape(item.currency) + '</td></tr>').join('');
    appendRenderDisclosureRow(document, $('#investment-instrument-rows'), 4, renderWindowDisclosure(
        instrumentWindow, 'instruments', 'further',
        'The instrument count above and every instrument select include all instruments.'));
    const instrumentById = new Map(ledger.investmentInstruments.map((item) => [item.id, item]));
    const accountById = new Map(ledger.investmentAccounts.map((item) => [item.id, item]));
    const visibleTransactions = drillDownFilter === null
        ? ledger.investmentTransactions
        : ledger.investmentTransactions.filter((item) => drillDownFilter.transactionIds.has(item.id));
    const filterNote = $('#investment-transaction-filter-note');
    if (filterNote) {
        filterNote.hidden = drillDownFilter === null;
        filterNote.textContent = drillDownFilter === null ? ''
            : `Drill-down filter active: ${drillDownFilter.label} — showing ${visibleTransactions.length} of ${ledger.investmentTransactions.length} transactions.`;
    }
    const filterClear = $('#investment-transaction-filter-clear');
    if (filterClear) filterClear.hidden = drillDownFilter === null;
    const sortedTransactions = [...visibleTransactions].sort((a, b) => b.date.localeCompare(a.date));
    const transactionWindow = renderWindow(sortedTransactions, RENDER_CAP, 'earliest');
    if (filterNote && transactionWindow.omitted > 0) {
        // Keep the drill-down disclosure and add the cap disclosure;
        // neither may silently replace the other.
        const capNote = renderWindowDisclosure(transactionWindow, 'transactions', 'older',
            'The transaction count above includes every transaction; use drill-down filters to reach older ones.');
        filterNote.hidden = false;
        filterNote.textContent = drillDownFilter === null
            ? capNote
            : filterNote.textContent + ' ' + capNote;
    }
    $('#investment-transaction-rows').innerHTML = transactionWindow.visible.map((item) => {
        const instrument = instrumentById.get(item.instrumentId);
        const account = accountById.get(item.accountId);
        const destination = item.destinationAccountId === undefined ? null : accountById.get(item.destinationAccountId);
        const accountLabel = (account?.name ?? 'Unknown') + (destination ? ' → ' + destination.name : '');
        const instrumentLabel = item.instrumentId === '' ? '— (cash only)' : instrument?.name ?? 'Unknown';
        const source = item.provenance === undefined
            ? 'Not recorded'
            : item.provenance.source + (item.provenance.sourceId ? ' · ' + item.provenance.sourceId : '');
        return '<tr><td>' + escape(item.date.slice(0, 10)) + '</td><td>' + escape(instrumentLabel) + '</td><td>' + escape(accountLabel) + '</td><td>' + escape(item.type) + '</td><td class="align-right">' + money(item.cashAmount.amount, item.cashAmount.currency) + '</td><td>' + escape(source) + '</td></tr>';
    }).join('');
    const valuationWindow = renderWindow(
        [...ledger.investmentValuations].sort((a, b) => b.asOf.localeCompare(a.asOf)),
        RENDER_CAP, 'earliest');
    $('#investment-valuation-rows').innerHTML = valuationWindow.visible.map((item) => {
        const instrument = instrumentById.get(item.instrumentId);
        return '<tr><td>' + escape(item.asOf.slice(0, 10)) + '</td><td>' + escape(instrument?.name ?? 'Unknown') + '</td><td class="align-right">' + money(item.price.amount, item.price.currency) + '</td><td>' + escape(item.sourceName) + '</td></tr>';
    }).join('');
    appendRenderDisclosureRow(document, $('#investment-valuation-rows'), 4, renderWindowDisclosure(
        valuationWindow, 'valuations', 'older',
        'The valuation count above and every portfolio computation include all valuations.'));
    const hasAccounts = ledger.investmentAccounts.length > 0;
    const hasInstruments = ledger.investmentInstruments.length > 0;
    $('#investment-transaction-form').querySelector('button[type="submit"]').disabled = !privateWorkspace || !hasAccounts;
    $('#investment-valuation-form').querySelector('button[type="submit"]').disabled = !privateWorkspace || !hasInstruments;
    $('#investment-transaction-type').dispatchEvent(new Event('change'));
}
function message(text) {
    $('#investment-ledger-message').textContent = text;
    $('#investment-ledger-message').hidden = false;
}
function bindForm(id, handler) {
    $(id).addEventListener('submit', (event) => {
        event.preventDefault();
        try { handler(new FormData(event.currentTarget)); event.currentTarget.reset(); message('Saved locally in this browser.'); render(); }
        catch (error) { message(error instanceof Error ? error.message : 'Could not save investment data.'); }
    });
}
export function initializeInvestmentWorkspace() {
    const accountSelect = $('#investment-account-type');
    const instrumentSelect = $('#investment-instrument-type');
    const transactionSelect = $('#investment-transaction-type');
    const currencyOptions = currencies.map((currency) => '<option value="' + currency + '">' + currency + '</option>').join('');
    accountSelect.innerHTML = accountTypes.map((type) => '<option value="' + type + '">' + type + '</option>').join('');
    instrumentSelect.innerHTML = instrumentTypes.map((type) => '<option value="' + type + '">' + type + '</option>').join('');
    transactionSelect.innerHTML = transactionTypes.map((type) => '<option value="' + type + '">' + type + '</option>').join('');
    $('#investment-account-currency').innerHTML = currencyOptions;
    $('#investment-instrument-currency').innerHTML = currencyOptions;
    $('#investment-transaction-account').addEventListener('change', render);
    window.addEventListener('pfo:intelligence-drilldown-filter', (event) => {
        const detail = event.detail ?? {};
        drillDownFilter = {
            label: detail.filter?.label ?? detail.slotId ?? 'drill-down',
            transactionIds: new Set(detail.transactionIds ?? []),
        };
        render();
        document.querySelector('#investment-ledger')?.scrollIntoView({ behavior: 'smooth' });
    });
    $('#investment-transaction-filter-clear')?.addEventListener('click', () => {
        drillDownFilter = null;
        render();
    });
    $('#investment-transaction-type').addEventListener('change', () => {
        const type = transactionSelect.value;
        const trade = ['Purchase', 'Sale'].includes(type);
        const transfer = type === 'Transfer';
        const cashOnly = type === 'Deposit' || type === 'Withdrawal';
        $('#investment-trade-fields').hidden = !trade && !transfer;
        $('#investment-transaction-quantity').required = trade || transfer;
        $('#investment-transaction-unit-price').required = trade;
        $('#investment-transaction-unit-price').disabled = transfer;
        $('#investment-transaction-destination-field').hidden = !transfer;
        $('#investment-transaction-destination').required = transfer;
        $('#investment-transaction-instrument').required = !cashOnly;
        $('#investment-transaction-instrument').disabled = cashOnly;
        const cashAmountInput = $('#investment-transaction-cash-amount');
        cashAmountInput.required = !transfer;
        cashAmountInput.disabled = transfer;
        if (transfer) cashAmountInput.value = '0';
    });
    bindForm('#investment-account-form', (form) => {
        const current = readLedger();
        const next = [...current.investmentAccounts, { id: crypto.randomUUID(), name: String(form.get('name')).trim(),
            institution: String(form.get('institution')).trim(), type: String(form.get('type')), currency: String(form.get('currency')) }];
        saveCollection('investmentAccounts', next);
    });
    bindForm('#investment-instrument-form', (form) => {
        const current = readLedger();
        const symbol = String(form.get('symbol') ?? '').trim();
        const next = [...current.investmentInstruments, { id: crypto.randomUUID(), name: String(form.get('name')).trim(),
            type: String(form.get('type')), currency: String(form.get('currency')), ...(symbol ? { symbol } : {}) }];
        saveCollection('investmentInstruments', next);
    });
    bindForm('#investment-transaction-form', (form) => {
        const current = readLedger();
        const type = String(form.get('type'));
        const account = current.investmentAccounts.find((item) => item.id === form.get('accountId'));
        if (!account) throw new Error('Select an existing investment account.');
        const cashOnly = type === 'Deposit' || type === 'Withdrawal';
        const transfer = type === 'Transfer';
        const instrument = cashOnly
            ? null
            : current.investmentInstruments.find((item) => item.id === form.get('instrumentId'));
        if (!cashOnly && !instrument) throw new Error('Select an existing investment instrument.');
        if (instrument && account.currency !== instrument.currency) throw new Error('Account and instrument currencies must match. FX conversion is not supported.');
        let destination = null;
        if (transfer) {
            destination = current.investmentAccounts.find((item) => item.id === form.get('destinationAccountId'));
            if (!destination) throw new Error('Select an existing destination account for the transfer.');
            if (destination.id === account.id) throw new Error('Transfer destination account must differ from the source account.');
            if (destination.currency !== account.currency) throw new Error('Transfer source and destination accounts must share a currency. FX conversion is not supported.');
        }
        const amount = transfer ? 0 : Number(form.get('cashAmount'));
        const cashAccountId = transfer ? '' : String(form.get('cashAccountId') ?? '').trim();
        const cashAccount = cashAccountId ? readCashAccounts(current).find((item) => item.id === cashAccountId) : null;
        if (cashAccountId && (!cashAccount || cashAccount.investmentAccountId !== account.id || cashAccount.currency !== account.currency)) {
            throw new Error('Select a cash sub-account belonging to the chosen investment account and currency.');
        }
        const trade = type === 'Purchase' || type === 'Sale';
        const recordedAt = new Date().toISOString();
        const item = { id: crypto.randomUUID(), accountId: account.id, instrumentId: cashOnly ? '' : instrument.id, type,
            cashAmount: { amount, currency: account.currency }, date: dateAtUtcStart(String(form.get('date'))), recordedAt,
            provenance: { source: 'manual' } };
        if (cashAccount) { item.cashAccountId = cashAccount.id; item.cashAccountLinkedAt = recordedAt; }
        if (trade) {
            item.quantity = Number(form.get('quantity'));
            item.unitPrice = { amount: Number(form.get('unitPrice')), currency: account.currency };
        }
        if (transfer) {
            item.quantity = Number(form.get('quantity'));
            item.destinationAccountId = destination.id;
        }
        saveCollection('investmentTransactions', [...current.investmentTransactions, item]);
    });
    bindForm('#investment-valuation-form', (form) => {
        const current = readLedger();
        const instrument = current.investmentInstruments.find((item) => item.id === form.get('instrumentId'));
        if (!instrument) throw new Error('Select an existing investment instrument.');
        const observation = { instrumentId: instrument.id, price: { amount: Number(form.get('price')), currency: instrument.currency },
            asOf: dateAtUtcStart(String(form.get('asOf'))), recordedAt: new Date().toISOString(), sourceType: 'manual', sourceName: 'User-entered' };
        saveCollection('investmentValuations', [...current.investmentValuations, observation]);
    });
    onWorkspaceUpdated([
        ...Object.values(keys), ...Object.values(cashKeys),
        ACCOUNT_LINKS_STORAGE_KEY, FAMILY_REGISTRY_STORAGE_KEY,
    ], render);
    render();
    initializeInvestmentPortfolioView(analyzeInvestmentPerformanceMath);
    initializeInvestmentPortfolioOverviewView(analyzeInvestmentPerformanceMath);
    initializeInvestmentCashWorkspace();
    initializeInvestmentAllocationWorkspace();
}
