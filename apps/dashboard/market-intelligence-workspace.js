/**
 * Market Intelligence Lab dashboard surfacing (synthetic only).
 * Runs deterministic analysis over labelled synthetic fixtures and
 * persists runs/ideas locally and announces workspace updates so
 * they migrate into the optional marketIntelligenceRecords
 * collection on save/export. No network calls, no live ingestion,
 * no paid provider activation, advisory only.
 */
import {
    appendLabIdea, appendLabRun, createLabIdea, readLabRecords, runSyntheticLabAnalysis,
} from './market-intelligence-lab.js';

const $ = (s) => document.querySelector(s);
const stamp = (prefix) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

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
    status.textContent = records.runs.length === 0
        ? 'Synthetic fixtures only — no live feed, no scraping, no paid provider. Run the synthetic analysis to see extraction, sentiment and manipulation warnings.'
        : `${records.runs.length} synthetic run(s), ${records.ideas.length} idea(s) persisted locally · advisory only`;
    const latest = records.runs.at(-1);
    if (latest) {
        for (const result of latest.results) {
            const p = document.createElement('p');
            p.className = 'form-note';
            const mentions = result.mentions.map((m) => `${m.ticker} (${m.company})`).join(', ') || 'no registry mention';
            p.textContent = `${result.title}: ${mentions} · sentiment ${result.sentiment} (${result.sentimentBasis})`
                + (result.warnings.length ? ` · WARNINGS: ${result.warnings.join(', ')}` : '')
                + ` · ${result.evidenceStatus}`;
            output.append(p);
        }
    }
    for (const idea of records.ideas) {
        const p = document.createElement('p');
        p.className = 'form-note';
        p.textContent = `Idea ${idea.ticker}: ${idea.thesis} Sources: ${idea.sources.join('; ')}. `
            + `Assumptions: ${idea.assumptions.join('; ')}. Risks: ${idea.risks.join('; ')}. `
            + `Counterarguments: ${idea.counterarguments.join('; ')}. Synthetic, advisory only.`;
        output.append(p);
    }
}

if (typeof document !== 'undefined') {
    document.querySelector('#market-lab-run')?.addEventListener('click', () => {
        try {
            appendLabRun(window.localStorage, runSyntheticLabAnalysis({
                id: stamp('lab-run'), createdAt: new Date().toISOString(),
            }));
        } catch (error) {
            const status = $('#market-lab-status');
            if (status) status.textContent = error.message;
            return;
        }
        render();
        window.dispatchEvent(new Event('pfo:workspace-updated'));
    });
    document.querySelector('#market-lab-idea-form')?.addEventListener('submit', (event) => {
        event.preventDefault();
        try {
            appendLabIdea(window.localStorage, createLabIdea({
                id: stamp('lab-idea'),
                createdAt: new Date().toISOString(),
                ticker: $('#market-lab-ticker')?.value ?? '',
                thesis: $('#market-lab-thesis')?.value ?? '',
                sources: [$('#market-lab-sources')?.value ?? ''],
                assumptions: [$('#market-lab-assumptions')?.value ?? ''],
                risks: [$('#market-lab-risks')?.value ?? ''],
                counterarguments: [$('#market-lab-counter')?.value ?? ''],
            }));
        } catch (error) {
            const status = $('#market-lab-status');
            if (status) status.textContent = error.message;
            return;
        }
        render();
        window.dispatchEvent(new Event('pfo:workspace-updated'));
    });
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', render);
    } else {
        render();
    }
    window.addEventListener('pfo:workspace-updated', render);
}
