import { analyzeInvestmentPortfolio } from './investment-portfolio.js';
import { validateInstrumentClassifications } from './instrument-classification.js';
import { dividendDoubleCountWarnings, partitionedCorporateActions, unappliedCorporateActionWarnings, CORPORATE_ACTIONS_STORAGE_NAMESPACE } from './investment-corporate-actions.js';
import { validateInvestmentLedgerCollections } from './investment-ledger.js';
import {
    analyzeInvestmentConcentrationPositions,
    evaluateInvestmentConcentrationPolicy,
    selectInvestmentConcentrationPolicy,
    validateInvestmentConcentrationPolicies
} from './investment-concentration.js';
import { announceWorkspaceUpdated, onWorkspaceUpdated, sharedWorkspaceSnapshot } from './workspace-snapshot.js';
import { confirmInPage } from './confirm-dialog.js';
import { CrossTabDivergenceError, assertRecordFormUnchanged, captureRecordFormBaseline, createCollectionGuard } from './storage.js';
const collectionGuard = createCollectionGuard(() => localStorage);
// Wave P2 stale-latest guard: this form is populated from the
// latest immutable policy version, and saving appends the next
// version — so a version saved in another tab since the form was
// populated would be silently superseded by stale fields becoming
// the new latest. Capture the latest record at populate time and
// refuse at save if the latest has moved (storage.js O2 guard).
let populatedPolicyBaseline = null;


const POLICY_KEY = 'pfo-os.' + 'investment-concentration-policies.v1';
const LEDGER_KEYS = {
    investmentAccounts: 'pfo-os.investment-accounts.v1',
    investmentInstruments: 'pfo-os.investment-instruments.v1',
    investmentTransactions: 'pfo-os.investment-transactions.v1',
    investmentValuations: 'pfo-os.investment-valuations.v1'
};
const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'JPY', 'AUD', 'CAD', 'CHF'];
const INSTRUMENT_TYPES = ['Equity', 'MutualFund', 'ETF', 'Bond', 'FixedDeposit', 'PublicProvidentFund', 'NationalPensionSystem', 'EmployeesProvidentFund', 'Gold', 'Silver', 'RealEstateInvestment', 'Cryptocurrency', 'AlternativeInvestment', 'Other'];
const $ = (selector) => document.querySelector(selector);
const escape = (value) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const percent = (value) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(value) + '%';

function readLedger() {
    const collections = {};
    for (const [name, key] of Object.entries(LEDGER_KEYS)) {
        const value = sharedWorkspaceSnapshot().read(key, []);
        if (!Array.isArray(value)) throw new Error('Saved ' + name + ' data is not a collection.');
        collections[name] = value;
    }
    return validateInvestmentLedgerCollections(collections);
}
function readPolicies(ledger) {
    const values = sharedWorkspaceSnapshot().read(POLICY_KEY, []);
    if (!Array.isArray(values)) throw new Error('Saved concentration policies are not a collection.');
    return validateInvestmentConcentrationPolicies(values, {
        accounts: ledger.investmentAccounts, instruments: ledger.investmentInstruments
    });
}
function privateWorkspace() {
    return $('#workspace-label')?.textContent.includes('PRIVATE') === true;
}
function message(text, isError = false) {
    const node = $('#investment-concentration-message');
    node.textContent = text;
    node.className = isError ? 'validation-message' : 'form-note';
    node.hidden = false;
}
function fillAccountOptions(ledger) {
    const currency = $('#investment-concentration-currency').value;
    const select = $('#investment-concentration-account');
    const previous = select.value;
    const accounts = ledger.investmentAccounts.filter((item) => item.currency === currency);
    select.innerHTML = '<option value="">Select account</option>' + accounts.map((item) =>
        '<option value="' + escape(item.id) + '">' + escape(item.name) + ' · ' + escape(item.institution) + '</option>').join('');
    if (accounts.some((item) => item.id === previous)) select.value = previous;
}
function addRuleRow(ledger, value = {}) {
    const container = $('#investment-concentration-rules');
    const row = document.createElement('div');
    row.className = 'investment-concentration-rule-row';
    const key = document.createElement('select');
    key.className = 'investment-concentration-rule-key';
    key.required = true;
    const grouping = $('#investment-concentration-group-by').value;
    const currency = $('#investment-concentration-currency').value;
    const options = grouping === 'instrumentType'
        ? INSTRUMENT_TYPES.map((item) => ({ value: item, label: item }))
        : ledger.investmentInstruments.filter((item) => item.currency === currency).map((item) => ({ value: item.id, label: item.name + ' · ' + item.currency }));
    key.innerHTML = options.map((item) => '<option value="' + escape(item.value) + '">' + escape(item.label) + '</option>').join('');
    if (value.key && options.some((item) => item.value === value.key)) key.value = value.key;
    const limit = document.createElement('input');
    limit.type = 'number'; limit.min = '0'; limit.max = '100'; limit.step = 'any'; limit.required = true;
    limit.className = 'investment-concentration-rule-limit'; limit.value = value.maxWeightPercent ?? '';
    limit.setAttribute('aria-label', 'Maximum concentration percentage');
    const operator = document.createElement('select');
    operator.className = 'investment-concentration-rule-operator';
    operator.innerHTML = '<option value=">">Greater than (&gt;)</option><option value=">=">Greater than or equal to (&gt;=)</option>';
    operator.value = value.operator ?? '>';
    const remove = document.createElement('button');
    remove.type = 'button'; remove.className = 'button button-secondary button-small'; remove.textContent = 'Remove';
    remove.addEventListener('click', () => row.remove());
    const keyLabel = document.createElement('label'); keyLabel.className = 'field-label'; keyLabel.textContent = 'Group'; keyLabel.append(key);
    const limitLabel = document.createElement('label'); limitLabel.className = 'field-label'; limitLabel.textContent = 'Your maximum (%)'; limitLabel.append(limit);
    const operatorLabel = document.createElement('label'); operatorLabel.className = 'field-label'; operatorLabel.textContent = 'Breach when'; operatorLabel.append(operator);
    row.append(keyLabel, limitLabel, operatorLabel, remove);
    container.append(row);
}
function refreshRuleRows(ledger) {
    const container = $('#investment-concentration-rules');
    const current = [...container.querySelectorAll('.investment-concentration-rule-row')].map((row) => ({
        key: row.querySelector('.investment-concentration-rule-key').value,
        maxWeightPercent: row.querySelector('.investment-concentration-rule-limit').value,
        operator: row.querySelector('.investment-concentration-rule-operator').value
    }));
    container.replaceChildren();
    current.forEach((rule) => addRuleRow(ledger, rule));
}
function fillPolicySets(policies) {
    const sets = new Map();
    for (const policy of policies) {
        const current = sets.get(policy.policySetId);
        if (!current || policy.version > current.version) sets.set(policy.policySetId, policy);
    }
    const ordered = [...sets.values()].sort((a, b) => a.name.localeCompare(b.name));
    const options = '<option value="">Choose a policy set</option>' + ordered.map((item) =>
        '<option value="' + escape(item.policySetId) + '">' + escape(item.name) + ' · v' + item.version + '</option>').join('');
    const edit = $('#investment-concentration-policy-set'), analyze = $('#investment-concentration-analyze-set');
    const oldEdit = edit.value, oldAnalyze = analyze.value;
    edit.innerHTML = '<option value="">Create a new policy set</option>' + ordered.map((item) =>
        '<option value="' + escape(item.policySetId) + '">' + escape(item.name) + ' · v' + item.version + '</option>').join('');
    analyze.innerHTML = options;
    if (sets.has(oldEdit)) edit.value = oldEdit;
    if (sets.has(oldAnalyze)) analyze.value = oldAnalyze;
    else if (ordered.length === 1) analyze.value = ordered[0].policySetId;
}
function renderHistory(policies) {
    const body = $('#investment-concentration-history');
    body.replaceChildren();
    for (const policy of [...policies].sort((a, b) => a.policySetId.localeCompare(b.policySetId) || b.version - a.version)) {
        const row = document.createElement('tr');
        const values = [policy.name, policy.version, policy.currency, policy.scope === 'account' ? 'Account: ' + policy.accountId : 'Portfolio',
            policy.groupBy === 'instrumentType' ? 'Instrument type' : 'Instrument', policy.effectiveFrom,
            policy.recordedAt, policy.rules.map((rule) => rule.key + ' ' + rule.operator + ' ' + percent(rule.maxWeightPercent)).join('; ')];
        for (const value of values) { const cell = document.createElement('td'); cell.textContent = String(value); row.append(cell); }
        body.append(row);
    }
    if (!policies.length) {
        const row = document.createElement('tr'), cell = document.createElement('td');
        cell.colSpan = 8; cell.textContent = 'No user-defined concentration limits have been saved.';
        row.append(cell); body.append(row);
    }
}
function renderAnalysis(ledger, policies) {
    const output = $('#investment-concentration-analysis');
    output.replaceChildren();
    const policySetId = $('#investment-concentration-analyze-set').value;
    const asOf = $('#investment-concentration-as-of').value;
    if (!policySetId || !asOf) {
        const note = document.createElement('p'); note.className = 'form-note';
        note.textContent = 'Choose a saved policy set and as-of date to evaluate your concentration limits.';
        output.append(note); return;
    }
    try {
        const [year, month, day] = asOf.split('-').map(Number);
        const asOfDate = new Date(Date.UTC(year, month - 1, day, 23, 59, 59, 999));
        if (asOfDate.getUTCFullYear() !== year || asOfDate.getUTCMonth() !== month - 1 || asOfDate.getUTCDate() !== day) throw new Error('Select a valid calendar date.');
        const versions = policies.filter((item) => item.policySetId === policySetId);
        const latest = [...versions].sort((a, b) => b.version - a.version)[0];
        if (!latest) throw new Error('The selected concentration policy set is unavailable.');
        const recordedAtCutoff = new Date();
        const policy = selectInvestmentConcentrationPolicy(versions, {
            asOfDate, recordedAtCutoff, scope: latest.scope, currency: latest.currency, accountId: latest.accountId
        }, { accounts: ledger.investmentAccounts, instruments: ledger.investmentInstruments });
        if (!policy) {
            const note = document.createElement('p'); note.className = 'form-note';
            note.textContent = 'No policy version was both effective and recorded by the selected cutoffs.';
            output.append(note); return;
        }
        const positions = analyzeInvestmentPortfolio({
            accounts: ledger.investmentAccounts, instruments: ledger.investmentInstruments,
            transactions: ledger.investmentTransactions, valuations: ledger.investmentValuations,
            asOfDate, recordedAtCutoff,
            ...partitionedCorporateActions(asOfDate)
        });
        const classifications = validateInstrumentClassifications(
            sharedWorkspaceSnapshot().read('pfo-os.instrument-classifications.v1', []),
            { instruments: ledger.investmentInstruments });
        const allocation = analyzeInvestmentConcentrationPositions({
            positions, instruments: ledger.investmentInstruments, accounts: ledger.investmentAccounts,
            policy, asOfDate, recordedAtCutoff, classifications
        });
        const result = evaluateInvestmentConcentrationPolicy({
            allocation, policy, asOfDate, recordedAtCutoff,
            accounts: ledger.investmentAccounts, instruments: ledger.investmentInstruments
        });
        const summary = document.createElement('p'); summary.className = result.status === 'breach' ? 'validation-message' : 'form-note';
        if (result.status === 'unavailable') summary.textContent = result.reason;
        else if (result.status === 'empty') summary.textContent = result.message;
        else summary.textContent = result.status === 'breach'
            ? result.breachCount + ' of ' + result.evaluatedRuleCount + ' user-defined concentration limits are breached.'
            : 'All ' + result.evaluatedRuleCount + ' user-defined concentration limits are within their configured boundaries.';
        output.append(summary);
        if (result.status === 'unavailable') {
            for (const line of result.exceptions ?? []) {
                const warning = document.createElement('p'); warning.className = 'investment-reconciliation-warning';
                warning.textContent = line; output.append(warning);
            }
        }
        if (result.reconciliation) {
            const rec = result.reconciliation;
            const note = document.createElement('p'); note.className = 'form-note';
            const moneyFmt = (value) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: result.currency, maximumFractionDigits: 2 }).format(value);
            note.textContent = 'Reconciliation: group values ' + moneyFmt(rec.rowsActualValue)
                + ' against total ' + moneyFmt(rec.totalValue)
                + '; actual weights total ' + percent(rec.actualWeightPercentTotal)
                + ' — identity ' + (rec.identityHolds ? 'holds' : 'DOES NOT HOLD') + '. '
                + (rec.exceptions ?? []).join(' ');
            output.append(note);
        }
        if (result.classificationCoverage) {
            const coverage = result.classificationCoverage.dimensions
                .map((d) => d.dimension + ' ' + (d.classifiedShare === null ? 'n/a' : Math.round(d.classifiedShare * 100) + '% classified')
                    + (d.unclassifiedInstrumentIds.length ? ', unclassified: ' + d.unclassifiedInstrumentIds.join(', ') : ''))
                .join(' · ');
            const note = document.createElement('p'); note.className = 'form-note';
            note.textContent = 'Classification coverage: ' + coverage + '. Unclassified value is never inferred or redistributed.';
            output.append(note);
        }
        for (const line of [...unappliedCorporateActionWarnings(positions), ...dividendDoubleCountWarnings(positions)]) {
            const warning = document.createElement('p'); warning.className = 'investment-reconciliation-warning';
            warning.textContent = line; output.append(warning);
        }
        if (!['breach', 'withinLimits'].includes(result.status)) return;
        const table = document.createElement('table');
        const head = document.createElement('thead'), header = document.createElement('tr');
        for (const label of ['Group', 'Actual value', 'Actual weight', 'Your limit', 'Result']) { const cell = document.createElement('th'); cell.textContent = label; header.append(cell); }
        head.append(header); table.append(head);
        const body = document.createElement('tbody');
        for (const item of result.results) {
            const row = document.createElement('tr');
            const instrument = ledger.investmentInstruments.find((entry) => entry.id === item.key);
            const label = policy.groupBy === 'instrument' ? (instrument?.name ?? item.key) : item.key;
            const moneyFmt = (value) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: result.currency, maximumFractionDigits: 2 }).format(value);
            for (const value of [label, moneyFmt(item.actualValue ?? 0), percent(item.actualWeightPercent), item.operator + ' ' + percent(item.maxWeightPercent),
                item.status === 'breach' ? 'Limit breached' : 'Within limit']) {
                const cell = document.createElement('td'); cell.textContent = String(value); row.append(cell);
            }
            body.append(row);
            if (item.holdings?.length) {
                const detailRow = document.createElement('tr');
                const detailCell = document.createElement('td');
                detailCell.colSpan = 5;
                const details = document.createElement('details');
                const summaryEl = document.createElement('summary');
                summaryEl.textContent = 'Holdings behind ' + label + ' (' + item.holdings.length + ')';
                details.append(summaryEl);
                const list = document.createElement('ul');
                for (const holding of item.holdings) {
                    const classification = Object.entries(holding.classification ?? {})
                        .map(([dimension, entry]) => dimension + ': ' + (entry ? entry.value + ' (' + entry.provenance + ', effective ' + entry.effectiveFrom + ')' : 'not recorded'))
                        .join(' · ');
                    const li = document.createElement('li');
                    li.textContent = (holding.instrumentName ?? holding.instrumentId) + ' · ' + holding.instrumentType
                        + ' · account ' + holding.accountId + ' · qty ' + holding.quantity
                        + ' · ' + moneyFmt(holding.marketValue)
                        + ' (' + percent(holding.weightPercent) + ' of total) · ' + classification;
                    list.append(li);
                }
                details.append(list);
                detailCell.append(details);
                detailRow.append(detailCell);
                body.append(detailRow);
            }
        }
        table.append(body);
        const wrapper = document.createElement('div'); wrapper.className = 'table-wrap'; wrapper.append(table); output.append(wrapper);
        const footnote = document.createElement('p'); footnote.className = 'form-note';
        footnote.textContent = 'Results are descriptive calculations against limits you configured. They are not investment advice or instructions to trade.';
        output.append(footnote);
    } catch (error) {
        const note = document.createElement('p'); note.className = 'validation-message';
        note.textContent = error instanceof Error ? error.message : 'Concentration analysis could not be completed.';
        output.append(note);
    }
}
function render() {
    const panel = $('#investment-concentration-workspace');
    if (!panel) return;
    const enabled = privateWorkspace();
    $('#investment-concentration-demo-note').hidden = enabled;
    panel.querySelectorAll('form input, form select, form button, #investment-concentration-analyze-set, #investment-concentration-as-of')
        .forEach((control) => { control.disabled = !enabled; });
    if (!enabled) {
        $('#investment-concentration-history').replaceChildren();
        $('#investment-concentration-analysis').replaceChildren();
        $('#investment-concentration-policy-count').textContent = '0';
        return;
    }
    try {
        const ledger = readLedger(), policies = readPolicies(ledger);
        $('#investment-concentration-policy-count').textContent = String(policies.length);
        renderHistory(policies); fillPolicySets(policies); fillAccountOptions(ledger);
        renderAnalysis(ledger, policies);
        $('#investment-concentration-error').hidden = true;
    } catch (error) {
        $('#investment-concentration-error').textContent = error instanceof Error ? error.message : 'Concentration policies could not be loaded.';
        $('#investment-concentration-error').hidden = false;
        $('#investment-concentration-history').replaceChildren();
        $('#investment-concentration-analysis').replaceChildren();
        panel.querySelectorAll('form button').forEach((button) => { button.disabled = true; });
    }
}
export function initializeInvestmentConcentrationWorkspace() {
    const panel = $('#investment-concentration-workspace');
    if (!panel) return;
    $('#investment-concentration-currency').innerHTML = CURRENCIES.map((value) => '<option value="' + value + '">' + value + '</option>').join('');
    $('#investment-concentration-add-rule').addEventListener('click', () => {
        try { addRuleRow(readLedger()); } catch (error) { message(error.message, true); }
    });
    $('#investment-concentration-group-by').addEventListener('change', () => {
        try { refreshRuleRows(readLedger()); } catch (error) { message(error.message, true); }
    });
    $('#investment-concentration-currency').addEventListener('change', () => {
        try { const ledger = readLedger(); fillAccountOptions(ledger); refreshRuleRows(ledger); } catch (error) { message(error.message, true); }
    });
    $('#investment-concentration-scope').addEventListener('change', () => {
        $('#investment-concentration-account-row').hidden = $('#investment-concentration-scope').value !== 'account';
    });
    $('#investment-concentration-policy-set').addEventListener('change', () => {
        try {
            const ledger = readLedger(), policies = readPolicies(ledger);
            const selected = policies.filter((item) => item.policySetId === $('#investment-concentration-policy-set').value)
                .sort((a, b) => b.version - a.version)[0];
            populatedPolicyBaseline = selected
                ? { policySetId: selected.policySetId, baseline: captureRecordFormBaseline(selected) }
                : null;
            $('#investment-concentration-name').value = selected?.name ?? '';
            $('#investment-concentration-currency').value = selected?.currency ?? 'INR';
            $('#investment-concentration-scope').value = selected?.scope ?? 'portfolio';
            $('#investment-concentration-group-by').value = selected?.groupBy ?? 'instrumentType';
            $('#investment-concentration-account-row').hidden = !selected || selected.scope !== 'account';
            fillAccountOptions(ledger);
            $('#investment-concentration-account').value = selected?.accountId ?? '';
            $('#investment-concentration-rules').replaceChildren();
            if (selected) selected.rules.forEach((rule) => addRuleRow(ledger, rule));
            else addRuleRow(ledger);
        } catch (error) { message(error.message, true); }
    });
    $('#investment-concentration-analyze-set').addEventListener('change', () => {
        try { const ledger = readLedger(); renderAnalysis(ledger, readPolicies(ledger)); } catch (error) { message(error.message, true); }
    });
    $('#investment-concentration-as-of').addEventListener('change', () => {
        try { const ledger = readLedger(); renderAnalysis(ledger, readPolicies(ledger)); } catch (error) { message(error.message, true); }
    });
    $('#investment-concentration-form').addEventListener('submit', async (event) => {
        event.preventDefault();
        try {
            if (!privateWorkspace()) throw new Error('Switch to the private workspace before saving concentration limits.');
            const baseline = localStorage.getItem(POLICY_KEY);
            const ledger = readLedger(), policies = readPolicies(ledger);
            const selectedSet = $('#investment-concentration-policy-set').value;
            const existing = selectedSet ? policies.filter((item) => item.policySetId === selectedSet) : [];
            const latest = [...existing].sort((a, b) => b.version - a.version)[0];
            if (populatedPolicyBaseline && populatedPolicyBaseline.policySetId === selectedSet) {
                assertRecordFormUnchanged(populatedPolicyBaseline.baseline, latest ?? null,
                    'The latest concentration policy version');
            }
            const currency = $('#investment-concentration-currency').value;
            const scope = $('#investment-concentration-scope').value;
            const accountId = scope === 'account' ? $('#investment-concentration-account').value : undefined;
            const groupBy = $('#investment-concentration-group-by').value;
            if (latest && (latest.currency !== currency || latest.scope !== scope || latest.accountId !== accountId || latest.groupBy !== groupBy)) {
                throw new Error('A new version must retain its policy set currency, scope, account and grouping. Start a new policy set to change those dimensions.');
            }
            const rules = [...$('#investment-concentration-rules').querySelectorAll('.investment-concentration-rule-row')].map((row) => ({
                key: row.querySelector('.investment-concentration-rule-key').value,
                maxWeightPercent: Number(row.querySelector('.investment-concentration-rule-limit').value),
                operator: row.querySelector('.investment-concentration-rule-operator').value
            }));
            const policy = {
                id: crypto.randomUUID(), policySetId: latest?.policySetId ?? crypto.randomUUID(),
                version: latest ? latest.version + 1 : 1, name: $('#investment-concentration-name').value.trim(),
                currency, scope, ...(accountId ? { accountId } : {}), groupBy,
                effectiveFrom: $('#investment-concentration-effective-from').value,
                recordedAt: new Date().toISOString(), rules
            };
            const validated = validateInvestmentConcentrationPolicies([...policies, policy], {
                accounts: ledger.investmentAccounts, instruments: ledger.investmentInstruments
            });
            const confirmed = await confirmInPage('Save immutable concentration policy ' + policy.name + ' v' + policy.version
                + '? Each maximum and comparison boundary is user-defined. Existing versions will remain unchanged.', {
                title: 'Save concentration policy',
                confirmLabel: 'Save concentration policy',
                armedLabel: 'Confirm concentration policy save — click again within 15 seconds',
            });
            if (!confirmed) return;
            // Post-confirm re-validation: commit below refuses if
            // the policy baseline changed while the dialog was open.
            // Wave M1: also re-check the workspace gate and
            // re-validate against the current ledger (see the
            // allocation workspace).
            if (!privateWorkspace()) throw new Error('Switch to the private workspace before saving concentration limits.');
            const ledgerNow = readLedger();
            validateInvestmentConcentrationPolicies(validated, {
                accounts: ledgerNow.investmentAccounts, instruments: ledgerNow.investmentInstruments
            });
            const commit = () => {
                collectionGuard.note(POLICY_KEY, baseline);
                try {
                    collectionGuard.write(POLICY_KEY, JSON.stringify(validated), 'Concentration policies');
                } catch (error) {
                    // Only divergence gets the cross-tab message; a
                    // storage failure (quota etc.) must surface as
                    // itself, not masquerade as a conflict.
                    if (!(error instanceof CrossTabDivergenceError)) throw error;
                    throw new Error('Concentration policies changed in another tab. Reload policy history and retry; no changes were written.', { cause: error });
                }
            };
            if (navigator.locks?.request) await navigator.locks.request('pfo-os-investment-concentration-policy-write', commit);
            else commit();
            // Announce first: the listener renders once and fills
            // the policy-set options. Direct render + the custom
            // event's listener + announce triple-rendered (P2).
            announceWorkspaceUpdated(window, [POLICY_KEY]);
            $('#investment-concentration-policy-set').value = policy.policySetId;
            $('#investment-concentration-analyze-set').value = policy.policySetId;
            $('#investment-concentration-policy-set').dispatchEvent(new Event('change', { bubbles: true }));
            message('Saved user-defined concentration policy version ' + policy.version + '.');
        } catch (error) { message(error instanceof Error ? error.message : 'Concentration policy could not be saved.', true); }
    });
    onWorkspaceUpdated([
        ...Object.values(LEDGER_KEYS), POLICY_KEY,
        'pfo-os.instrument-classifications.v1', CORPORATE_ACTIONS_STORAGE_NAMESPACE,
    ], render);
    window.addEventListener('storage', (event) => { if (event.key === POLICY_KEY) render(); });
    const now = new Date();
    const today = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
    $('#investment-concentration-effective-from').value = today;
    $('#investment-concentration-as-of').value = today;
    render();
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initializeInvestmentConcentrationWorkspace, { once: true });
else initializeInvestmentConcentrationWorkspace();
