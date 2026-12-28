/**
 * AI explanation generation UI (gap wave U): private workspace only.
 * Commentary comes from the local stub or a loopback Ollama server;
 * the record persists via the T append helpers (fabrication guard
 * re-run on save) and the intelligence research slot is refreshed.
 */
import { analyzeInvestmentPortfolio } from './investment-portfolio.js';
import { validateInvestmentLedgerCollections } from './investment-ledger.js';
import { partitionedCorporateActions } from './investment-corporate-actions.js';
import { AI_RESEARCH_RECORDS_STORAGE_NAMESPACE, readAiResearchRecords } from './ai-research-records.js';
import { generateAndPersistExplanation } from './ai-explanation-producer.js';
import {
    aiProviderGateStatuses, readAiProviderSelection, switchAiProvider, writeAiProviderSelection,
} from './ai-provider-selection.js';
import { announceWorkspaceUpdated, onWorkspaceUpdated, sharedWorkspaceSnapshot } from './workspace-snapshot.js';
import { mountAiCommandCentre } from './ai-command-centre.js';
import { mountWorkforceCommandCentre } from './workforce-command-centre.js';

const $ = (selector) => document.querySelector(selector);
const KEYS = {
    investmentAccounts: 'pfo-os.investment-accounts.v1',
    investmentInstruments: 'pfo-os.investment-instruments.v1',
    investmentTransactions: 'pfo-os.investment-transactions.v1',
    investmentValuations: 'pfo-os.investment-valuations.v1',
};

function isPrivate() {
    return $('#workspace-label')?.textContent.includes('PRIVATE') ?? false;
}

function renderLatest() {
    const output = $('#ai-explanation-output');
    const status = $('#ai-explanation-status');
    if (!output || !status) return;
    output.replaceChildren();
    if (!isPrivate()) {
        status.textContent = 'Switch to the private workspace to generate an explanation.';
        return;
    }
    let records;
    try {
        records = readAiResearchRecords(window.localStorage);
    } catch (error) {
        status.textContent = `Stored AI research records are invalid and were left untouched: ${error.message}`;
        return;
    }
    const latest = records.explanations.at(-1);
    if (!latest) {
        status.textContent = 'No explanation generated yet. Commentary cites your records and never places orders.';
        return;
    }
    status.textContent = `Latest explanation ${latest.createdAt.slice(0, 10)} · provider ${latest.providerKind} · model ${latest.modelId} · advisory only`;
    const history = $('#ai-explanation-history');
    if (history) {
        history.replaceChildren();
        const heading = document.createElement('p');
        heading.className = 'form-note';
        heading.textContent = `Persisted explanations: ${records.explanations.length} (newest last; stored locally, included in backup)`;
        history.append(heading);
        for (const record of records.explanations.slice(-5)) {
            const line = document.createElement('p');
            line.className = 'form-note';
            line.textContent = `${record.createdAt.slice(0, 10)} · ${record.providerKind}/${record.modelId} · ${record.citations.length} cited fact(s) · ${record.promptVersion}`;
            history.append(line);
        }
    }
    for (const text of [latest.deterministicSection, latest.commentary]) {
        const paragraph = document.createElement('p');
        paragraph.className = 'form-note';
        paragraph.textContent = text;
        output.append(paragraph);
    }
}

async function onGenerate(event) {
    event.preventDefault();
    const status = $('#ai-explanation-status');
    try {
        if (!isPrivate()) throw new Error('Switch to the private workspace first.');
        const input = {};
        for (const [name, key] of Object.entries(KEYS)) {
            const value = sharedWorkspaceSnapshot().read(key, []);
            if (!Array.isArray(value)) throw new Error(`Saved ${name} data is not a collection.`);
            input[name] = value;
        }
        const ledger = validateInvestmentLedgerCollections(input);
        const asOfDate = new Date();
        const positions = analyzeInvestmentPortfolio({
            accounts: ledger.investmentAccounts,
            instruments: ledger.investmentInstruments,
            transactions: ledger.investmentTransactions,
            valuations: ledger.investmentValuations,
            asOfDate,
            recordedAtCutoff: asOfDate,
            ...partitionedCorporateActions(asOfDate),
        });
        const kind = $('#ai-explanation-provider')?.value ?? 'muse';
        if (kind !== 'local' && kind !== 'ollama') {
            throw new Error(`${kind} is selected but paid activation is not approved (owner approval + spend limit + env key required); zero network calls made. Switch to local stub or Ollama to generate now.`);
        }
        const provider = kind === 'ollama'
            ? {
                kind,
                endpoint: $('#ai-explanation-endpoint')?.value.trim(),
                modelId: $('#ai-explanation-model')?.value.trim(),
            }
            : { kind: 'local' };
        if (status) status.textContent = 'Generating…';
        await generateAndPersistExplanation(window.localStorage, {
            positions,
            provider,
            id: `explanation-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
            createdAt: new Date().toISOString(),
        });
        // The workspace-updated listener re-renders; rendering here
        // too would double-render (Wave P2 sweep).
        announceWorkspaceUpdated(window, [AI_RESEARCH_RECORDS_STORAGE_NAMESPACE]);
    } catch (error) {
        if (status) {
            status.textContent = error instanceof Error ? error.message : 'Explanation could not be generated.';
        }
    }
}

function renderProviderSelection() {
    const select = $('#ai-explanation-provider');
    const gate = $('#ai-provider-gate-status');
    if (!select) return;
    try {
        const selection = readAiProviderSelection(window.localStorage);
        select.value = selection.selectedProvider;
        const ollama = selection.selectedProvider === 'ollama';
        for (const id of ['#ai-explanation-endpoint', '#ai-explanation-model']) {
            const field = $(id);
            if (field) field.disabled = !ollama;
        }
        if (gate) {
            gate.textContent = `Selected: ${selection.selectedProvider}. Switching never activates a paid provider and makes zero network calls. `
                + aiProviderGateStatuses(selection)
                .filter((s) => ['muse', 'gemini', 'claude'].includes(s.kind))
                .map((s) => `${s.kind}${s.selected ? ' (selected)' : ''}: ${s.detail}`)
                .join(' ');
        }
    } catch (error) {
        if (gate) gate.textContent = `Stored AI provider selection is invalid and was left untouched: ${error.message}`;
    }
}

if (typeof document !== 'undefined') {
    document.querySelector('#ai-explanation-form')?.addEventListener('submit', onGenerate);
    document.querySelector('#ai-explanation-provider')?.addEventListener('change', (event) => {
        try {
            const current = readAiProviderSelection(window.localStorage);
            writeAiProviderSelection(window.localStorage, switchAiProvider(current, event.target.value));
        } catch { /* invalid stored selection left untouched; status shows it */ }
        renderProviderSelection();
    });
    renderProviderSelection();
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', renderLatest);
    } else {
        renderLatest();
    }
    onWorkspaceUpdated([AI_RESEARCH_RECORDS_STORAGE_NAMESPACE], renderLatest);
    // Mission R Day 9 slice C: AI intelligence + workforce command
    // centres mount themselves after Research (panels + compact nav
    // items); no index.html/app.js wiring, destinations preserved.
    mountAiCommandCentre();
    mountWorkforceCommandCentre();
}
