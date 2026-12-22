/**
 * Market Intelligence Lab dashboard surfacing (operational).
 * Permitted-source ingestion, registry management, multi-perspective
 * research with critic, ideas, virtual-portfolio simulation and the
 * provider activation gate + cost status. Records persist locally
 * and migrate into the optional marketIntelligenceRecords collection
 * on save/export. No network calls in the browser, no credential is
 * accepted, hosted AI activation is owner-gated, advisory only.
 * Synthetic fixtures remain labelled demo data.
 */
import {
    appendLabIdea, appendLabRecord, appendLabRun, attributeLabVirtualPortfolio,
    buildLabResearchDoc, createLabIdea, effectiveLabRegistry, ingestLabDocument,
    labCostStatus, readLabRecords, runSyntheticLabAnalysis, setLabProviderGate,
    MARKET_INTELLIGENCE_LAB_NAMESPACE, upsertLabRegistryEntry,
} from './market-intelligence-lab.js';
import { announceWorkspaceUpdated, onWorkspaceUpdated } from './workspace-snapshot.js';

const $ = (s) => document.querySelector(s);
const stamp = (prefix) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const rupees = (paise) => paise === null ? 'unavailable' : `₹${(paise / 100).toLocaleString('en-IN')}`;

function line(output, textContent) {
    const p = document.createElement('p');
    p.className = 'form-note';
    p.textContent = textContent;
    output.append(p);
}

function render() {
    const status = $('#market-lab-status');
    const output = $('#market-lab-output');
    if (!status || !output) return;
    output.replaceChildren();
    let records;
    try {
        records = readLabRecords(window.localStorage);
    } catch (error) {
        status.textContent = `Stored Lab records are invalid and were left untouched: ${error.message}`;
        return;
    }
    const registry = effectiveLabRegistry(records);
    const tickerSelect = $('#market-lab-ticker');
    if (tickerSelect) {
        const selected = tickerSelect.value;
        tickerSelect.replaceChildren(...registry.map((entry) => {
            const option = document.createElement('option');
            option.value = entry.ticker;
            option.textContent = `${entry.ticker} — ${entry.company}${entry.synthetic ? ' (synthetic demo)' : ''}`;
            return option;
        }));
        if (registry.some((e) => e.ticker === selected)) tickerSelect.value = selected;
    }
    const gateStatus = $('#market-lab-gate-status');
    if (gateStatus) {
        gateStatus.textContent = labCostStatus(
            records.providerGate ?? null, records.costLedger ?? [], null, new Date().toISOString(),
        ).detail;
    }
    status.textContent = `${(records.documents ?? []).length} permitted document(s), `
        + `${(records.researchDocs ?? []).length} research document(s), ${records.ideas.length} idea(s), `
        + `${records.runs.length} synthetic demo run(s) persisted locally · advisory only`;
    for (const doc of records.documents ?? []) {
        line(output, `Document [${doc.sourceKind}] ${doc.title} — ${doc.sourceLabel}`
            + `${doc.permissionEvidence ? ` · evidence: ${doc.permissionEvidence}` : ''}`
            + `${doc.synthetic ? ' · synthetic demo' : ''}`);
    }
    for (const research of records.researchDocs ?? []) {
        line(output, `Research ${research.ticker}: critic ${research.criticVerdict}`
            + `${research.syntheticOnly ? ' (synthetic demo)' : ''} · `
            + research.perspectives.map((p) => `${p.perspective}: ${p.observations.join(' ')}`).join(' | ')
            + (research.criticFindings.length ? ` Critic: ${research.criticFindings.join(' ')}` : ''));
    }
    const latest = records.runs.at(-1);
    if (latest) {
        for (const result of latest.results) {
            const mentions = result.mentions.map((m) => `${m.ticker} (${m.company})`).join(', ') || 'no registry mention';
            line(output, `Synthetic demo — ${result.title}: ${mentions} · sentiment ${result.sentiment} (${result.sentimentBasis})`
                + (result.warnings.length ? ` · WARNINGS: ${result.warnings.join(', ')}` : '')
                + ` · ${result.evidenceStatus}`);
        }
    }
    for (const idea of records.ideas) {
        line(output, `Idea ${idea.ticker}: ${idea.thesis} Sources: ${idea.sources.join('; ')}. `
            + `Assumptions: ${idea.assumptions.join('; ')}. Risks: ${idea.risks.join('; ')}. `
            + `Counterarguments: ${idea.counterarguments.join('; ')}. ${idea.syntheticOnly ? 'Synthetic demo, ' : ''}advisory only.`);
    }
    if ((records.virtualPositions ?? []).length) {
        const report = attributeLabVirtualPortfolio(records.virtualPositions);
        for (const row of report.rows) {
            line(output, `Virtual ${row.ticker}: qty ${row.quantity}, cost ${rupees(row.costPaise)}, `
                + `value ${rupees(row.valuePaise)}, gain ${rupees(row.gainPaise)} · ${row.note}`);
        }
        line(output, `Virtual portfolio (simulation): cost ${rupees(report.totalCostPaise)}, `
            + `value ${rupees(report.totalValuePaise)}, gain ${rupees(report.totalGainPaise)}. ${report.disclaimer}`);
    }
}

function act(fn) {
    try {
        fn();
    } catch (error) {
        const status = $('#market-lab-status');
        if (status) status.textContent = error.message;
        return;
    }
    // The workspace-updated listener re-renders; rendering here too
    // would double-render every Lab edit.
    announceWorkspaceUpdated(window, [MARKET_INTELLIGENCE_LAB_NAMESPACE]);
}
const value = (id) => $(id)?.value ?? '';

if (typeof document !== 'undefined') {
    document.querySelector('#market-lab-run')?.addEventListener('click', () => act(() => {
        appendLabRun(window.localStorage, runSyntheticLabAnalysis({
            id: stamp('lab-run'), createdAt: new Date().toISOString(),
        }));
    }));
    document.querySelector('#market-lab-gate-form')?.addEventListener('submit', (event) => {
        event.preventDefault();
        act(() => setLabProviderGate(window.localStorage, {
            provider: value('#market-lab-provider'),
            ownerApprovedActivation: $('#market-lab-activation')?.checked === true,
            monthlySpendLimitUsd: value('#market-lab-limit') === '' ? null : Number(value('#market-lab-limit')),
            keyEnvVar: value('#market-lab-key-env').trim() || null,
        }));
    });
    document.querySelector('#market-lab-registry-form')?.addEventListener('submit', (event) => {
        event.preventDefault();
        act(() => upsertLabRegistryEntry(window.localStorage, {
            ticker: value('#market-lab-reg-ticker'), company: value('#market-lab-reg-company'),
            aliases: value('#market-lab-reg-aliases').split(',').map((a) => a.trim()).filter(Boolean),
            synthetic: false,
        }));
    });
    document.querySelector('#market-lab-ingest-form')?.addEventListener('submit', (event) => {
        event.preventDefault();
        act(() => appendLabRecord(window.localStorage, 'documents', ingestLabDocument({
            id: stamp('lab-doc'), sourceKind: value('#market-lab-source-kind'),
            sourceLabel: value('#market-lab-source-label'),
            publishedAt: new Date().toISOString(),
            title: value('#market-lab-doc-title'), body: value('#market-lab-doc-body'),
            permissionEvidence: value('#market-lab-evidence').trim() || undefined,
        })));
    });
    document.querySelector('#market-lab-research-form')?.addEventListener('submit', (event) => {
        event.preventDefault();
        act(() => {
            const records = readLabRecords(window.localStorage);
            const documents = records.documents ?? [];
            if (documents.length === 0) throw new RangeError('Ingest a permitted document before building research.');
            appendLabRecord(window.localStorage, 'researchDocs', buildLabResearchDoc({
                id: stamp('lab-research'), createdAt: new Date().toISOString(),
                ticker: value('#market-lab-research-ticker'), documents,
                registry: effectiveLabRegistry(records),
            }));
        });
    });
    document.querySelector('#market-lab-virtual-form')?.addEventListener('submit', (event) => {
        event.preventDefault();
        act(() => appendLabRecord(window.localStorage, 'virtualPositions', {
            id: stamp('lab-virtual'), ticker: value('#market-lab-virtual-ticker'),
            quantity: Number(value('#market-lab-virtual-qty')),
            entryPricePaise: Math.round(Number(value('#market-lab-virtual-entry')) * 100),
            currentPricePaise: value('#market-lab-virtual-current') === ''
                ? null : Math.round(Number(value('#market-lab-virtual-current')) * 100),
            ideaId: null,
        }));
    });
    document.querySelector('#market-lab-idea-form')?.addEventListener('submit', (event) => {
        event.preventDefault();
        act(() => {
            const records = readLabRecords(window.localStorage);
            appendLabIdea(window.localStorage, createLabIdea({
                id: stamp('lab-idea'),
                createdAt: new Date().toISOString(),
                ticker: value('#market-lab-ticker'),
                thesis: value('#market-lab-thesis'),
                sources: [value('#market-lab-sources')],
                assumptions: [value('#market-lab-assumptions')],
                risks: [value('#market-lab-risks')],
                counterarguments: [value('#market-lab-counter')],
            }, effectiveLabRegistry(records)));
        });
    });
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', render);
    } else {
        render();
    }
    onWorkspaceUpdated([MARKET_INTELLIGENCE_LAB_NAMESPACE], render);
}
