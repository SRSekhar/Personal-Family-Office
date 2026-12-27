import { validateInvestmentLedgerCollections } from './investment-ledger.js';
import {
    buildBulkInstrumentClassifications,
    CLASSIFICATION_DIMENSIONS,
    INSTRUMENT_ASSET_CLASSES,
    INSTRUMENT_CAP_BANDS,
    INSTRUMENT_FUND_CATEGORIES,
    INSTRUMENT_GEOGRAPHIES,
    resolveInstrumentClassification,
    validateInstrumentClassifications
} from './instrument-classification.js';
import { announceWorkspaceUpdated, onWorkspaceUpdated, sharedWorkspaceSnapshot } from './workspace-snapshot.js';
import { createCollectionGuard } from './storage.js';
// Wave N1 cross-tab guard (see storage.js): baseline at
// load/render/fresh-read, refuse whole-collection saves
// over a divergence since that sync point.
const collectionGuard = createCollectionGuard(() => localStorage);

/**
 * Instrument classification master editor (Mission 11, workstream R).
 * Records are immutable and effective-dated; correcting a value means
 * recording a newer record. Nothing is inferred from instrument
 * name/symbol/type — unclassified dimensions stay visibly missing.
 * Rendering is textContent-only.
 */

const CLASSIFICATION_NAMESPACE = 'pfo-os.instrument-classifications.v1';
const LEDGER_KEYS = {
    investmentAccounts: 'pfo-os.investment-accounts.v1',
    investmentInstruments: 'pfo-os.investment-instruments.v1',
    investmentTransactions: 'pfo-os.investment-transactions.v1',
    investmentValuations: 'pfo-os.investment-valuations.v1'
};
const $ = (selector) => document.querySelector(selector);

function readLedger() {
    const collections = {};
    for (const [name, key] of Object.entries(LEDGER_KEYS)) {
        const value = sharedWorkspaceSnapshot().read(key, []);
        if (!Array.isArray(value)) throw new Error('Saved ' + name + ' data is not a collection.');
        collections[name] = value;
    }
    return validateInvestmentLedgerCollections(collections);
}
function readClassifications(ledger) {
    collectionGuard.note(CLASSIFICATION_NAMESPACE);
    const values = sharedWorkspaceSnapshot().read(CLASSIFICATION_NAMESPACE, []);
    if (!Array.isArray(values)) throw new Error('Saved instrument classifications are not a collection.');
    return validateInstrumentClassifications(values, { instruments: ledger.investmentInstruments });
}
function privateWorkspace() {
    return $('#workspace-label')?.textContent.includes('PRIVATE') === true;
}
function showMessage(text, isError = false) {
    const node = $('#instrument-classification-message');
    node.textContent = text;
    node.className = isError ? 'validation-message' : 'form-note';
    node.hidden = false;
}
function fillSelect(select, values, placeholder) {
    const previous = select.value;
    select.replaceChildren(new Option(placeholder, ''));
    for (const value of values) select.append(new Option(value.label, value.value));
    if (values.some((item) => item.value === previous)) select.value = previous;
}
function todayLocal() {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate());
}
function dimensionText(resolved, dimension, asOf) {
    const entry = resolved[dimension];
    if (!entry) return '— missing (unclassified)';
    const ageDays = (Date.parse(asOf + 'T00:00:00.000Z') - Date.parse(entry.effectiveFrom + 'T00:00:00.000Z')) / 86400000;
    const stale = ageDays > 365 ? ', ⚠ stale — effective over 365 days ago, re-confirm' : '';
    return entry.value + ' (' + entry.provenance + ', from ' + entry.effectiveFrom + stale + ')';
}

function render() {
    const section = $('#instrument-classification-workspace');
    if (!section) return;
    try {
        const ledger = readLedger();
        const classifications = readClassifications(ledger);
        const instruments = ledger.investmentInstruments;
        $('#instrument-classification-count').textContent = String(classifications.length);
        const instrumentOptions = instruments.map((item) => ({
            value: item.id, label: item.name + ' · ' + item.type + ' · ' + item.currency
        }));
        fillSelect($('#instrument-classification-instrument'), instrumentOptions, 'Select an instrument');
        const bulk = $('#instrument-classification-bulk-instruments');
        const checked = new Set([...bulk.querySelectorAll('input:checked')].map((input) => input.value));
        bulk.replaceChildren();
        for (const instrument of instruments) {
            const label = document.createElement('label');
            label.className = 'field-label';
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.value = instrument.id;
            checkbox.checked = checked.has(instrument.id);
            label.append(checkbox, document.createTextNode(' ' + instrument.name + ' · ' + instrument.type));
            bulk.append(label);
        }
        const asOf = $('#instrument-classification-as-of').value || todayLocal();
        const body = $('#instrument-classification-current');
        body.replaceChildren();
        for (const instrument of instruments) {
            const resolved = resolveInstrumentClassification(classifications, instrument.id, asOf);
            const row = document.createElement('tr');
            const cells = [instrument.name,
                ...CLASSIFICATION_DIMENSIONS.map((dimension) => dimensionText(resolved, dimension, asOf))];
            for (const text of cells) {
                const cell = document.createElement('td');
                cell.textContent = text;
                row.append(cell);
            }
            body.append(row);
        }
        if (instruments.length === 0) {
            const row = document.createElement('tr');
            const cell = document.createElement('td');
            cell.colSpan = 6;
            cell.textContent = 'No ledger instruments yet. Add instruments in the investment ledger first.';
            row.append(cell);
            body.append(row);
        }
        const history = $('#instrument-classification-history');
        history.replaceChildren();
        const nameById = new Map(instruments.map((item) => [item.id, item.name]));
        for (const record of [...classifications].sort((a, b) => b.recordedAt.localeCompare(a.recordedAt))) {
            const row = document.createElement('tr');
            const values = CLASSIFICATION_DIMENSIONS
                .filter((dimension) => record[dimension] !== undefined)
                .map((dimension) => dimension + ': ' + record[dimension]).join('; ');
            const cells = [nameById.get(record.instrumentId) ?? record.instrumentId, values,
                record.effectiveFrom, record.recordedAt, record.provenance,
                record.sourceName ?? record.derivationNote ?? '—'];
            for (const text of cells) {
                const cell = document.createElement('td');
                cell.textContent = text;
                row.append(cell);
            }
            history.append(row);
        }
    } catch (error) {
        showMessage(error instanceof Error ? error.message : 'Instrument classifications could not be read.', true);
    }
}

function assignmentFromForm(form) {
    const data = new FormData(form);
    const text = (name) => {
        const value = String(data.get(name) ?? '').trim();
        return value === '' ? undefined : value;
    };
    return {
        assetClass: text('assetClass'),
        sector: text('sector'),
        capBand: text('capBand'),
        fundCategory: text('fundCategory'),
        geography: text('geography'),
        provenance: text('provenance'),
        sourceName: text('sourceName'),
        derivationNote: text('derivationNote'),
        evidenceReference: text('evidenceReference'),
        effectiveFrom: text('effectiveFrom'),
        recordedAt: new Date().toISOString()
    };
}

function persist(records, ledger) {
    const existing = readClassifications(ledger);
    const validated = validateInstrumentClassifications([...existing, ...records],
        { instruments: ledger.investmentInstruments });
    collectionGuard.write(CLASSIFICATION_NAMESPACE, JSON.stringify(validated), 'Instrument classifications');
    announceWorkspaceUpdated(window, [CLASSIFICATION_NAMESPACE]);
}

function initialize() {
    const section = $('#instrument-classification-workspace');
    if (!section || section.dataset.initialized === 'true') return;
    section.dataset.initialized = 'true';
    const enums = [
        ['assetClass', INSTRUMENT_ASSET_CLASSES], ['capBand', INSTRUMENT_CAP_BANDS],
        ['fundCategory', INSTRUMENT_FUND_CATEGORIES], ['geography', INSTRUMENT_GEOGRAPHIES]
    ];
    for (const formId of ['#instrument-classification-form', '#instrument-classification-bulk-form']) {
        const form = $(formId);
        for (const [name, values] of enums) {
            fillSelect(form.querySelector('[name="' + name + '"]'),
                values.map((value) => ({ value, label: value })), 'Not recorded');
        }
        form.querySelector('[name="effectiveFrom"]').value = todayLocal();
    }
    $('#instrument-classification-as-of').value = todayLocal();
    $('#instrument-classification-as-of').addEventListener('change', render);
    $('#instrument-classification-form').addEventListener('submit', (event) => {
        event.preventDefault();
        try {
            if (!privateWorkspace()) throw new Error('Switch to the local private workspace to record classifications.');
            const ledger = readLedger();
            const instrumentId = $('#instrument-classification-instrument').value;
            if (!instrumentId) throw new Error('Select an instrument.');
            const assignment = assignmentFromForm(event.currentTarget);
            const records = buildBulkInstrumentClassifications(
                { ...assignment, instrumentIds: [instrumentId],
                    idFor: (id) => 'classification-' + id + '-' + assignment.effectiveFrom + '-' + Date.now() },
                { instruments: ledger.investmentInstruments });
            persist(records, ledger);
            showMessage('Classification recorded for ' + instrumentId + ' effective ' + assignment.effectiveFrom + '.');
            // persist() announced; the listener rendered (P2).
        } catch (error) {
            showMessage(error instanceof Error ? error.message : 'Classification could not be recorded.', true);
        }
    });
    $('#instrument-classification-bulk-form').addEventListener('submit', (event) => {
        event.preventDefault();
        try {
            if (!privateWorkspace()) throw new Error('Switch to the local private workspace to record classifications.');
            const ledger = readLedger();
            const instrumentIds = [...$('#instrument-classification-bulk-instruments')
                .querySelectorAll('input:checked')].map((input) => input.value);
            const assignment = assignmentFromForm(event.currentTarget);
            const stamp = Date.now();
            const records = buildBulkInstrumentClassifications(
                { ...assignment, instrumentIds,
                    idFor: (id) => 'classification-' + id + '-' + assignment.effectiveFrom + '-' + stamp },
                { instruments: ledger.investmentInstruments });
            persist(records, ledger);
            showMessage('Classification recorded for ' + records.length + ' instrument(s) effective ' + assignment.effectiveFrom + '.');
            // persist() announced; the listener rendered (P2).
        } catch (error) {
            showMessage(error instanceof Error ? error.message : 'Bulk classification could not be recorded.', true);
        }
    });
    onWorkspaceUpdated([...Object.values(LEDGER_KEYS), CLASSIFICATION_NAMESPACE], render);
    render();
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initialize);
} else {
    initialize();
}
