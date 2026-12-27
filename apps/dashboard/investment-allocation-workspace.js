import { analyzeInvestmentAllocation, selectInvestmentAllocationPolicy, validateInvestmentAllocationPolicies } from './investment-allocation.js';
import { analyzeInvestmentPortfolio } from './investment-portfolio.js';
import { dividendDoubleCountWarnings, partitionedCorporateActions, unappliedCorporateActionWarnings, CORPORATE_ACTIONS_STORAGE_NAMESPACE } from './investment-corporate-actions.js';
import { validateInvestmentLedgerCollections } from './investment-ledger.js';
import {
    INSTRUMENT_ASSET_CLASSES, INSTRUMENT_CAP_BANDS, INSTRUMENT_FUND_CATEGORIES, INSTRUMENT_GEOGRAPHIES,
    validateInstrumentClassifications
} from './instrument-classification.js';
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


const CLASSIFICATION_KEY = 'pfo-os.instrument-classifications.v1';
const GROUPING_LABELS = { instrumentType: 'Instrument type', instrument: 'Instrument', assetClass: 'Asset class',
    sector: 'Sector', capBand: 'Market-cap band', fundCategory: 'Fund category', geography: 'Geography' };
const GROUPING_VALUES = { assetClass: INSTRUMENT_ASSET_CLASSES, capBand: INSTRUMENT_CAP_BANDS,
    fundCategory: INSTRUMENT_FUND_CATEGORIES, geography: INSTRUMENT_GEOGRAPHIES };
function readClassifications(ledger) {
    const values = sharedWorkspaceSnapshot().read(CLASSIFICATION_KEY, []);
    if (!Array.isArray(values)) throw new Error('Saved instrument classifications are not a collection.');
    return validateInstrumentClassifications(values, { instruments: ledger.investmentInstruments });
}

const POLICY_KEY = 'pfo-os.investment-allocation-policies.v1';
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
const money = (value, currency) => new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: 2 }).format(value);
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
    if (!Array.isArray(values)) throw new Error('Saved allocation policies are not a collection.');
    return validateInvestmentAllocationPolicies(values, {
        accounts: ledger.investmentAccounts, instruments: ledger.investmentInstruments
    });
}
function privateWorkspace() {
    return $('#workspace-label')?.textContent.includes('PRIVATE') === true;
}
function message(text, isError = false) {
    const node = $('#investment-allocation-message');
    node.textContent = text;
    node.className = isError ? 'validation-message' : 'form-note';
    node.hidden = false;
}
function addTargetRow(ledger) {
    const container = $('#investment-allocation-targets');
    const row = document.createElement('div');
    row.className = 'investment-allocation-target-row';
    const keyLabel = document.createElement('label');
    keyLabel.className = 'field-label';
    keyLabel.textContent = 'Target group';
    const key = document.createElement('select');
    key.required = true;
    key.className = 'investment-allocation-target-key';
    const groupBy = $('#investment-allocation-group-by').value;
    const currency = $('#investment-allocation-currency').value;
    let options;
    if (groupBy === 'instrumentType') options = INSTRUMENT_TYPES.map((value) => ({ value, label: value }));
    else if (groupBy === 'instrument') options = ledger.investmentInstruments.filter((item) => item.currency === currency).map((item) => ({ value: item.id, label: item.name + ' · ' + item.currency }));
    else if (groupBy === 'sector') {
        const sectors = [...new Set(readClassifications(ledger).map((item) => item.sector).filter(Boolean))].sort();
        options = [...sectors.map((value) => ({ value, label: value })),
            { value: 'unclassified', label: 'Unclassified (no sector recorded)' }];
    } else options = [...GROUPING_VALUES[groupBy].map((value) => ({ value, label: value })),
        { value: 'unclassified', label: 'Unclassified (not recorded)' }];
    key.innerHTML = options.map((item) => '<option value="' + escape(item.value) + '">' + escape(item.label) + '</option>').join('');
    keyLabel.append(key);
    const weightLabel = document.createElement('label');
    weightLabel.className = 'field-label';
    weightLabel.textContent = 'Target weight (%)';
    const weight = document.createElement('input');
    weight.type = 'number'; weight.min = '0'; weight.max = '100'; weight.step = 'any'; weight.required = true; weight.value = '0';
    weight.className = 'investment-allocation-target-weight';
    weightLabel.append(weight);
    const remove = document.createElement('button');
    remove.type = 'button'; remove.className = 'button button-secondary button-small'; remove.textContent = 'Remove';
    remove.addEventListener('click', () => row.remove());
    row.append(keyLabel, weightLabel, remove);
    container.append(row);
}
function refreshTargetRows(ledger) {
    const current = [...$('#investment-allocation-targets').querySelectorAll('.investment-allocation-target-row')].map((row) => ({
        key: row.querySelector('.investment-allocation-target-key').value,
        weight: row.querySelector('.investment-allocation-target-weight').value
    }));
    $('#investment-allocation-targets').replaceChildren();
    for (const item of current) {
        addTargetRow(ledger);
        const row = $('#investment-allocation-targets').lastElementChild;
        if ([...row.querySelector('.investment-allocation-target-key').options].some((option) => option.value === item.key)) row.querySelector('.investment-allocation-target-key').value = item.key;
        row.querySelector('.investment-allocation-target-weight').value = item.weight;
    }
}
function fillAccountOptions(ledger) {
    const currency = $('#investment-allocation-currency').value;
    const select = $('#investment-allocation-account');
    const previous = select.value;
    const accounts = ledger.investmentAccounts.filter((item) => item.currency === currency);
    select.innerHTML = '<option value="">Select account</option>' + accounts.map((item) => '<option value="' + escape(item.id) + '">' + escape(item.name) + ' · ' + escape(item.institution) + '</option>').join('');
    if (accounts.some((item) => item.id === previous)) select.value = previous;
}
function fillPolicySetOptions(policies) {
    const select = $('#investment-allocation-policy-set');
    const previous = select.value;
    const sets = new Map();
    for (const policy of policies) {
        const old = sets.get(policy.policySetId);
        if (!old || policy.version > old.version) sets.set(policy.policySetId, policy);
    }
    select.innerHTML = '<option value="">Create a new policy set</option>' + [...sets.values()]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((policy) => '<option value="' + escape(policy.policySetId) + '">' + escape(policy.name) + ' · v' + policy.version + '</option>').join('');
    if (sets.has(previous)) select.value = previous;
    const analyze = $('#investment-allocation-analyze-set');
    const analyzePrevious = analyze.value;
    analyze.innerHTML = '<option value="">Choose a policy set</option>' + [...sets.values()]
        .sort((x, y) => x.name.localeCompare(y.name))
        .map((policy) => '<option value="' + escape(policy.policySetId) + '">' + escape(policy.name) + ' · v' + policy.version + '</option>').join('');
    if (sets.has(analyzePrevious)) analyze.value = analyzePrevious;
    else if (sets.size === 1) analyze.value = [...sets.keys()][0];
}
function renderPolicies(policies) {
    const body = $('#investment-allocation-policy-rows');
    body.replaceChildren();
    for (const policy of [...policies].sort((a, b) => a.policySetId.localeCompare(b.policySetId) || b.version - a.version)) {
        const row = document.createElement('tr');
        for (const value of [policy.name, policy.version, policy.currency, policy.scope === 'account' ? 'Account: ' + policy.accountId : 'Portfolio',
            GROUPING_LABELS[policy.groupBy] ?? policy.groupBy, policy.effectiveFrom,
            policy.recordedAt, policy.targets.map((target) => target.key + ' ' + percent(target.weightPercent)).join(', ')]) {
            const cell = document.createElement('td'); cell.textContent = String(value); row.append(cell);
        }
        body.append(row);
    }
    if (!policies.length) {
        const row = document.createElement('tr'), cell = document.createElement('td');
        cell.colSpan = 8; cell.textContent = 'No allocation policies have been saved.';
        row.append(cell); body.append(row);
    }
}
function renderAnalysis(ledger, policies) {
    const output = $('#investment-allocation-analysis');
    output.replaceChildren();
    if (!privateWorkspace()) return;
    const policySetId = $('#investment-allocation-analyze-set').value;
    const asOf = $('#investment-allocation-as-of').value;
    if (!policySetId || !asOf) {
        const note = document.createElement('p'); note.className = 'form-note'; note.textContent = 'Choose a policy set and as-of date to calculate allocation drift.';
        output.append(note); return;
    }
    try {
        const [year, month, day] = asOf.split('-').map(Number);
        const asOfDate = new Date(Date.UTC(year, month - 1, day, 23, 59, 59, 999));
        if (asOfDate.getUTCFullYear() !== year || asOfDate.getUTCMonth() !== month - 1 || asOfDate.getUTCDate() !== day) throw new Error('Select a valid calendar date.');
        const latest = policies.filter((item) => item.policySetId === policySetId).sort((a, b) => b.version - a.version)[0];
        if (!latest) throw new Error('The selected policy set is unavailable.');
        const recordedAtCutoff = new Date();
        const policy = selectInvestmentAllocationPolicy(policies.filter((item) => item.policySetId === policySetId), {
            asOfDate, recordedAtCutoff, scope: latest.scope, currency: latest.currency, accountId: latest.accountId
        }, { accounts: ledger.investmentAccounts, instruments: ledger.investmentInstruments });
        if (!policy || policy.policySetId !== policySetId) {
            const note = document.createElement('p'); note.className = 'form-note';
            note.textContent = 'No version of this policy was both effective and recorded by the selected cutoffs.';
            output.append(note); return;
        }
        const positions = analyzeInvestmentPortfolio({
            accounts: ledger.investmentAccounts, instruments: ledger.investmentInstruments,
            transactions: ledger.investmentTransactions, valuations: ledger.investmentValuations,
            asOfDate, recordedAtCutoff,
            ...partitionedCorporateActions(asOfDate)
        });
        const result = analyzeInvestmentAllocation({
            positions, instruments: ledger.investmentInstruments, accounts: ledger.investmentAccounts,
            policy, asOfDate, recordedAtCutoff, classifications: readClassifications(ledger)
        });
        const summary = document.createElement('p'); summary.className = 'form-note';
        if (result.status === 'unavailable') summary.textContent = result.reason;
        else if (result.status === 'empty') summary.textContent = result.message;
        else summary.textContent = 'Policy v' + result.policyVersion + ' · ' + result.currency + ' · Total valued holdings: ' + money(result.totalValue, result.currency)
            + ' · HHI: ' + result.hhi.toFixed(4) + ' · Effective categories: ' + result.effectiveCategoryCount.toFixed(2)
            + '. Drift is descriptive only; no trades or recommendations are generated.';
        output.append(summary);
        if (result.status === 'available' && result.classificationCoverage) {
            const coverage = result.classificationCoverage.dimensions
                .map((d) => d.dimension + ' ' + (d.classifiedShare === null ? 'n/a' : Math.round(d.classifiedShare * 100) + '% classified')
                    + (d.staleInstrumentIds.length ? ', stale: ' + d.staleInstrumentIds.join(', ') : '')
                    + (d.unclassifiedInstrumentIds.length ? ', unclassified: ' + d.unclassifiedInstrumentIds.join(', ') : ''))
                .join(' · ');
            const note = document.createElement('p'); note.className = 'form-note';
            note.textContent = 'Classification coverage (stale = effective over ' + result.classificationCoverage.staleAfterDays + ' days ago): ' + coverage + '. Unclassified value is shown as its own bucket, never inferred or redistributed.';
            output.append(note);
        }
        if (result.status === 'unavailable') {
            for (const line of result.exceptions ?? []) {
                const warning = document.createElement('p'); warning.className = 'investment-reconciliation-warning';
                warning.textContent = line; output.append(warning);
            }
        }
        if (result.status === 'available' && result.reconciliation) {
            const rec = result.reconciliation;
            const note = document.createElement('p'); note.className = 'form-note';
            note.textContent = 'Reconciliation: category values ' + money(rec.rowsActualValue, result.currency)
                + ' and holdings ' + money(rec.holdingsActualValue, result.currency)
                + ' against total ' + money(rec.totalValue, result.currency)
                + '; actual weights total ' + percent(rec.actualWeightPercentTotal)
                + ', target weights total ' + percent(rec.targetWeightPercentTotal)
                + ' — identity ' + (rec.identityHolds ? 'holds' : 'DOES NOT HOLD') + '. '
                + rec.exceptions.join(' ');
            output.append(note);
        }
        for (const line of [...unappliedCorporateActionWarnings(positions), ...dividendDoubleCountWarnings(positions)]) {
            const warning = document.createElement('p'); warning.className = 'investment-reconciliation-warning';
            warning.textContent = line; output.append(warning);
        }
        if (result.status !== 'available') return;
        const table = document.createElement('table');
        const head = document.createElement('thead'), header = document.createElement('tr');
        for (const label of ['Category', 'Actual value', 'Actual weight', 'Target weight', 'Drift (pp)', 'Value drift']) {
            const cell = document.createElement('th'); cell.textContent = label; header.append(cell);
        }
        head.append(header); table.append(head);
        const body = document.createElement('tbody');
        for (const item of result.rows) {
            const row = document.createElement('tr');
            const instrument = ledger.investmentInstruments.find((entry) => entry.id === item.key);
            const label = policy.groupBy === 'instrument' ? (instrument?.name ?? item.key) : item.key === 'unclassified' ? 'Unclassified (not recorded)' : item.key;
            for (const value of [label, money(item.actualValue, result.currency), percent(item.actualWeightPercent),
                percent(item.targetWeightPercent), (item.driftPercentagePoints > 0 ? '+' : '') + item.driftPercentagePoints.toFixed(2),
                money(item.driftValue, result.currency)]) {
                const cell = document.createElement('td'); cell.textContent = String(value); row.append(cell);
            }
            body.append(row);
            if (item.holdings?.length) {
                const detailRow = document.createElement('tr');
                const detailCell = document.createElement('td');
                detailCell.colSpan = 6;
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
                        + ' · ' + money(holding.marketValue, result.currency)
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
    } catch (error) {
        const note = document.createElement('p'); note.className = 'validation-message';
        note.textContent = error instanceof Error ? error.message : 'Allocation analysis could not be completed.';
        output.append(note);
    }
}
function render() {
    const panel = $('#investment-allocation-workspace');
    if (!panel) return;
    const privateMode = privateWorkspace();
    $('#investment-allocation-demo-note').hidden = privateMode;
    panel.querySelectorAll('form input, form select, form button, #investment-allocation-analyze-set, #investment-allocation-as-of').forEach((control) => { control.disabled = !privateMode; });
    if (!privateMode) {
        $('#investment-allocation-policy-rows').replaceChildren();
        $('#investment-allocation-analysis').replaceChildren();
        $('#investment-allocation-policy-count').textContent = '0';
        return;
    }
    try {
        const ledger = readLedger();
        const policies = readPolicies(ledger);
        $('#investment-allocation-policy-count').textContent = String(policies.length);
        renderPolicies(policies);
        fillPolicySetOptions(policies);
        fillAccountOptions(ledger);
        renderAnalysis(ledger, policies);
        $('#investment-allocation-error').hidden = true;
        refreshTargetRows(ledger);
    } catch (error) {
        $('#investment-allocation-error').textContent = error instanceof Error ? error.message : 'Allocation policies could not be loaded.';
        $('#investment-allocation-error').hidden = false;
        $('#investment-allocation-policy-rows').replaceChildren();
        $('#investment-allocation-analysis').replaceChildren();
        panel.querySelectorAll('form button').forEach((button) => { button.disabled = true; });
    }
}
export function initializeInvestmentAllocationWorkspace() {
    const panel = $('#investment-allocation-workspace');
    if (!panel) return;
    $('#investment-allocation-currency').innerHTML = CURRENCIES.map((value) => '<option value="' + value + '">' + value + '</option>').join('');
    $('#investment-allocation-group-by').addEventListener('change', () => {
        try { refreshTargetRows(readLedger()); } catch (error) { message(error.message, true); }
    });
    $('#investment-allocation-currency').addEventListener('change', () => {
        try { fillAccountOptions(readLedger()); refreshTargetRows(readLedger()); } catch (error) { message(error.message, true); }
    });
    $('#investment-allocation-scope').addEventListener('change', () => {
        $('#investment-allocation-account-row').hidden = $('#investment-allocation-scope').value !== 'account';
    });
    $('#investment-allocation-add-target').addEventListener('click', () => {
        try { addTargetRow(readLedger()); } catch (error) { message(error.message, true); }
    });
    $('#investment-allocation-policy-set').addEventListener('change', () => {
        try {
            const ledger = readLedger(), policies = readPolicies(ledger);
            const selected = policies.filter((item) => item.policySetId === $('#investment-allocation-policy-set').value)
                .sort((a, b) => b.version - a.version)[0];
            populatedPolicyBaseline = selected
                ? { policySetId: selected.policySetId, baseline: captureRecordFormBaseline(selected) }
                : null;
            if (selected) {
                $('#investment-allocation-analyze-set').value = selected.policySetId;
                $('#investment-allocation-name').value = selected.name;
                $('#investment-allocation-currency').value = selected.currency;
                $('#investment-allocation-scope').value = selected.scope;
                fillAccountOptions(ledger);
                $('#investment-allocation-account').value = selected.accountId ?? '';
                $('#investment-allocation-group-by').value = selected.groupBy;
                $('#investment-allocation-account-row').hidden = selected.scope !== 'account';
                refreshTargetRows(ledger);
                const container = $('#investment-allocation-targets'); container.replaceChildren();
                for (const target of selected.targets) {
                    addTargetRow(ledger);
                    const row = container.lastElementChild;
                    row.querySelector('.investment-allocation-target-key').value = target.key;
                    row.querySelector('.investment-allocation-target-weight').value = String(target.weightPercent);
                }
            } else {
                $('#investment-allocation-name').value = '';
                $('#investment-allocation-currency').value = 'INR';
                $('#investment-allocation-scope').value = 'portfolio';
                $('#investment-allocation-group-by').value = 'instrumentType';
                $('#investment-allocation-account-row').hidden = true;
                fillAccountOptions(ledger);
                $('#investment-allocation-targets').replaceChildren();
                addTargetRow(ledger); addTargetRow(ledger);
            }
            renderAnalysis(ledger, policies);
        } catch (error) { message(error.message, true); }
    });
    $('#investment-allocation-analyze-set').addEventListener('change', () => {
        try { renderAnalysis(readLedger(), readPolicies(readLedger())); } catch (error) { message(error.message, true); }
    });
    $('#investment-allocation-as-of').addEventListener('change', () => {
        try { const ledger = readLedger(); renderAnalysis(ledger, readPolicies(ledger)); } catch (error) { message(error.message, true); }
    });
    $('#investment-allocation-form').addEventListener('submit', async (event) => {
        event.preventDefault();
        try {
            if (!privateWorkspace()) throw new Error('Switch to the private workspace before saving an allocation policy.');
            const policyStorageBaseline = localStorage.getItem(POLICY_KEY);
            const ledger = readLedger(), policies = readPolicies(ledger);
            const selectedSet = $('#investment-allocation-policy-set').value;
            const existing = selectedSet ? policies.filter((item) => item.policySetId === selectedSet) : [];
            const latest = existing.sort((a, b) => b.version - a.version)[0];
            if (populatedPolicyBaseline && populatedPolicyBaseline.policySetId === selectedSet) {
                assertRecordFormUnchanged(populatedPolicyBaseline.baseline, latest ?? null,
                    'The latest allocation policy version');
            }
            const currency = $('#investment-allocation-currency').value;
            const scope = $('#investment-allocation-scope').value;
            const accountId = scope === 'account' ? $('#investment-allocation-account').value : undefined;
            const groupBy = $('#investment-allocation-group-by').value;
            if (latest && (latest.currency !== currency || latest.scope !== scope || latest.accountId !== accountId || latest.groupBy !== groupBy)) {
                throw new Error('A new version must retain its policy set currency, scope, account and grouping. Start a new policy set to change those dimensions.');
            }
            const targets = [...$('#investment-allocation-targets').querySelectorAll('.investment-allocation-target-row')].map((row) => ({
                key: row.querySelector('.investment-allocation-target-key').value,
                weightPercent: Number(row.querySelector('.investment-allocation-target-weight').value)
            }));
            const policy = {
                id: crypto.randomUUID(), policySetId: latest?.policySetId ?? crypto.randomUUID(),
                version: latest ? latest.version + 1 : 1,
                name: $('#investment-allocation-name').value.trim(), currency, scope,
                ...(accountId ? { accountId } : {}), groupBy,
                effectiveFrom: $('#investment-allocation-effective-from').value,
                recordedAt: new Date().toISOString(), targets
            };
            const validated = validateInvestmentAllocationPolicies([...policies, policy], {
                accounts: ledger.investmentAccounts, instruments: ledger.investmentInstruments
            });
            const confirmed = await confirmInPage('Save immutable allocation policy ' + policy.name + ' v' + policy.version
                + '? Existing policy versions will remain unchanged. Target weights must total 100%.', {
                title: 'Save allocation policy',
                confirmLabel: 'Save allocation policy',
                armedLabel: 'Confirm allocation policy save — click again within 15 seconds',
            });
            if (!confirmed) return;
            // Post-confirm re-validation: commitPolicyVersion below
            // refuses if the policy baseline changed while the
            // dialog was open. Wave M1: also re-check the workspace
            // gate and re-validate against the current ledger — a
            // ledger change while confirming (another tab) could
            // otherwise leave an immutable policy referencing an
            // account/instrument that no longer exists.
            if (!privateWorkspace()) throw new Error('Switch to the private workspace before saving an allocation policy.');
            const ledgerNow = readLedger();
            validateInvestmentAllocationPolicies(validated, {
                accounts: ledgerNow.investmentAccounts, instruments: ledgerNow.investmentInstruments
            });
            const commitPolicyVersion = () => {
                // Wave N1 guard, synced to the prepare-time
                // baseline: divergence predating preparation was
                // incorporated into `validated`; divergence since
                // refuses (same semantics as the prior check).
                collectionGuard.note(POLICY_KEY, policyStorageBaseline);
                try {
                    collectionGuard.write(POLICY_KEY, JSON.stringify(validated), 'Allocation policies');
                } catch (error) {
                    // Only divergence gets the cross-tab message; a
                    // storage failure (quota etc.) must surface as
                    // itself, not masquerade as a conflict.
                    if (!(error instanceof CrossTabDivergenceError)) throw error;
                    throw new Error('Allocation policies changed in another tab while this version was being prepared. Reload the policy history and retry; no changes were written.', { cause: error });
                }
            };
            if (navigator.locks?.request) await navigator.locks.request('pfo-os-investment-allocation-policy-write', commitPolicyVersion);
            else commitPolicyVersion();
            // Announce first: the listener renders once and fills
            // the policy-set options the selections below need.
            // Rendering directly as well double-rendered (P2).
            announceWorkspaceUpdated(window, [POLICY_KEY]);
            $('#investment-allocation-policy-set').value = policy.policySetId;
            $('#investment-allocation-analyze-set').value = policy.policySetId;
            $('#investment-allocation-policy-set').dispatchEvent(new Event('change', { bubbles: true }));
            message('Saved policy version ' + policy.version + '. Prior versions were preserved.');
        } catch (error) { message(error instanceof Error ? error.message : 'Allocation policy could not be saved.', true); }
    });
    onWorkspaceUpdated([
        ...Object.values(LEDGER_KEYS), CLASSIFICATION_KEY, POLICY_KEY,
        CORPORATE_ACTIONS_STORAGE_NAMESPACE,
    ], render);
    window.addEventListener('storage', (event) => { if (event.key === POLICY_KEY) render(); });
    const now = new Date();
    const today = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
    $('#investment-allocation-effective-from').value = today;
    $('#investment-allocation-as-of').value = today;
    render();
}
