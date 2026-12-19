/**
 * Financial intelligence shell (Mission 10, workstream J).
 *
 * Hosts the eight Mission 10 decision-support views (workstreams
 * A–H) as summary cards with one presentation contract: figure +
 * basis label + data-freshness + methodology + warnings next to
 * the figure + drill-down to the underlying records. This module
 * calculates nothing; providers from the owning workstreams
 * register a finished result and the shell renders it honestly —
 * unavailable stays "Unavailable", stale/estimated/simulated
 * figures are labelled where they stand.
 *
 * Integration points for workstreams A–H (no shell edit needed):
 *   window.dispatchEvent(new CustomEvent('pfo:intelligence-provider', {
 *       detail: { slotId: 'performance', provider: { state: 'ready', ... } },
 *   }));
 * or import { registerIntelligenceProvider } from this module.
 * Slot ids and the provider shape are documented in
 * financial-intelligence.js. Provider figures are invalidated on
 * every `pfo:workspace-updated` (workspace switch or ledger edit):
 * a figure calculated from private records must never persist
 * into the sample workspace or survive the edit that changed its
 * inputs. Providers must therefore re-register after each
 * workspace update (deferring past the dispatch, e.g. a microtask,
 * so the invalidation cannot wipe the fresh figure); until they
 * do, the card shows the honest unavailable state. Rendering
 * follows the dashboard convention: render once per update, never
 * dispatch-then-render (double-render pin).
 *
 * Rendering uses DOM APIs and textContent only — no innerHTML —
 * so provider text can never become markup.
 */
import {
    buildIntelligenceCards,
    intelligenceSummaryLine,
    isIntelligenceSlotId,
} from './financial-intelligence.js';

const providers = new Map();
let rendering = false;

const $ = (selector) => document.querySelector(selector);

function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

function renderCard(card) {
    const article = element('article', `metric-card intelligence-card intelligence-card-${card.state}`);
    article.id = `intelligence-card-${card.id}`;
    article.dataset.state = card.state;

    const heading = element('div', 'metric-heading');
    heading.append(element('span', null, card.title));
    heading.append(element('span', 'intelligence-state', card.stateLabel));
    article.append(heading);
    article.append(element('p', 'intelligence-subtitle', card.subtitle));
    article.append(element('div', 'metric-value intelligence-value', card.valueText));

    if (card.basisLabel !== null) {
        article.append(element('p', 'intelligence-basis', card.basisLabel));
    }
    article.append(element('p', 'intelligence-freshness', card.freshnessLine));
    if (card.reason !== null) {
        article.append(element('p', 'intelligence-reason', card.reason));
    }
    for (const warning of card.warnings) {
        const line = element('p', 'intelligence-warning');
        line.append(element('strong', null, 'Warning: '));
        line.append(document.createTextNode(warning));
        article.append(line);
    }
    article.append(element('p', 'intelligence-methodology', card.methodology));

    const drillDown = element('a', 'intelligence-drilldown', `${card.drillDown.label} →`);
    drillDown.href = card.drillDown.href;
    drillDown.addEventListener('click', () => {
        // Drill-down pattern: announce which summary figure the
        // user is tracing so the target workspace can filter to
        // the underlying transactions/records when it supports it.
        window.dispatchEvent(new CustomEvent('pfo:intelligence-drilldown', {
            detail: { slotId: card.id, href: card.drillDown.href },
        }));
    });
    article.append(drillDown);
    return article;
}

function render() {
    if (rendering) return;
    const grid = $('#intelligence-cards');
    if (grid === null) return;
    rendering = true;
    try {
        const cards = buildIntelligenceCards(Object.fromEntries(providers));
        grid.replaceChildren(...cards.map(renderCard));
        const summary = $('#intelligence-summary');
        if (summary !== null) summary.textContent = intelligenceSummaryLine(cards);
        const demoNote = $('#intelligence-demo-note');
        if (demoNote !== null) {
            demoNote.hidden = $('#workspace-label')?.textContent.includes('PRIVATE') === true;
        }
    } finally {
        rendering = false;
    }
}

/**
 * Register (or replace) the provider for one slot and re-render.
 * Unknown slot ids are refused: a typo must fail loudly in the
 * owning workstream, not silently drop a card.
 */
export function registerIntelligenceProvider(slotId, provider) {
    if (!isIntelligenceSlotId(slotId)) {
        throw new RangeError(`Unknown financial-intelligence slot: ${String(slotId)}`);
    }
    providers.set(slotId, provider);
    render();
}

window.addEventListener('pfo:intelligence-provider', (event) => {
    const detail = event.detail ?? {};
    if (isIntelligenceSlotId(detail.slotId)) {
        providers.set(detail.slotId, detail.provider);
        render();
    }
});
window.addEventListener('pfo:workspace-updated', () => {
    providers.clear();
    render();
});
document.addEventListener('DOMContentLoaded', render);
render();
