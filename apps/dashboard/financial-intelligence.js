/**
 * Financial intelligence shell helpers (Mission 10, workstream J).
 *
 * Pure projections only. This module never calculates a financial
 * figure: workstreams A–H own every number and hand this shell a
 * finished, labelled result through a provider. The shell's job is
 * presentation discipline — a figure is always shown with its
 * valuation basis, its data-freshness, its methodology in plain
 * words, any warning that qualifies it, and a drill-down to the
 * records behind it. A missing figure is "Unavailable", never 0;
 * an estimated or stale figure is labelled as such next to the
 * number, never silently presented as verified.
 *
 * Provider contract (one per slot in INTELLIGENCE_SLOTS):
 *   {
 *     state: 'ready' | 'empty' | 'loading' | 'unavailable' | 'error',
 *     value?: { kind: 'paise' | 'percent' | 'count' | 'text',
 *               amount?: number, text?: string },
 *     basis?: 'verified' | 'user-entered' | 'estimate' | 'stale'
 *             | 'derived' | 'simulation',
 *     asOf?: string,          // ISO date/datetime the figure is as of
 *     methodology?: string,   // plain-words how-it-is-calculated
 *     warnings?: string[],    // shown next to the figure
 *     drillDown?: { href: string, label: string },
 *     reason?: string,        // why empty/unavailable/error
 *   }
 * Providers register at runtime via the
 * `pfo:intelligence-provider` window event
 * ({ detail: { slotId, provider } }) or by importing
 * `registerIntelligenceProvider` from the workspace module.
 * Until a provider registers, its card renders the explicit
 * unavailable state below — the shell invents nothing.
 */

import { formatInrPaise, formatPercent } from './ux-toolkit.js';

export const INTELLIGENCE_STATES = Object.freeze([
    'ready', 'empty', 'loading', 'unavailable', 'error',
]);

export const INTELLIGENCE_BASES = Object.freeze([
    'verified', 'user-entered', 'estimate', 'stale', 'derived', 'simulation',
]);

export const INTELLIGENCE_BASIS_LABELS = Object.freeze({
    verified: 'Verified value',
    'user-entered': 'You entered this value',
    estimate: 'Estimate — not verified',
    stale: 'Stale — may be out of date',
    derived: 'Calculated from your records',
    simulation: 'Simulation — not a guaranteed outcome',
});

export const INTELLIGENCE_STATE_LABELS = Object.freeze({
    ready: 'Ready',
    empty: 'Nothing to show yet',
    loading: 'Loading…',
    unavailable: 'Unavailable',
    error: 'Could not be calculated',
});

/**
 * The eight Mission 10 slots (workstreams A–H). Labels are written
 * for a retail investor: what the number means first, the technical
 * term second. `sourceHref` is the existing section holding the
 * underlying records, used as the default drill-down.
 */
export const INTELLIGENCE_SLOTS = Object.freeze([
    {
        id: 'performance',
        workstream: 'A',
        title: 'How your investments are doing',
        subtitle: 'Portfolio performance · XIRR and time-weighted return',
        methodology: 'Money-weighted (XIRR) and time-weighted returns from your recorded cash flows and valuations. Shown only when enough dated records exist.',
        sourceHref: '#consolidated-performance',
        sourceLabel: 'See consolidated performance',
    },
    {
        id: 'tax-lots',
        workstream: 'B',
        title: 'Tax lots and capital gains',
        subtitle: 'What you bought, what it cost, what a sale would realise',
        methodology: 'FIFO tax lots from your transactions, adjusted for corporate actions. Short/long-term rules are configurable and shown with the report.',
        sourceHref: '#tax-lots',
        sourceLabel: 'See tax lots and gains',
    },
    {
        id: 'corporate-actions',
        workstream: 'C',
        title: 'Corporate actions needing attention',
        subtitle: 'Bonus, rights, mergers, spin-offs, symbol changes',
        methodology: 'Recorded corporate actions are applied only where evidence supports the economics; anything else stays explicitly unapplied for your review.',
        sourceHref: '#investment-corporate-actions',
        sourceLabel: 'Review corporate actions',
    },
    {
        id: 'fire',
        workstream: 'D',
        title: 'Financial independence (FIRE) progress',
        subtitle: 'Target corpus, required monthly investment, projected date',
        methodology: 'A simulation from assumptions you choose — returns, inflation, contributions. It is a projection, not a guaranteed outcome.',
        sourceHref: '#fire-simulator',
        sourceLabel: 'Open the FIRE simulator',
    },
    {
        id: 'risk',
        workstream: 'E',
        title: 'Risk and concentration',
        subtitle: 'Where too much money sits in one place',
        methodology: 'Allocation and single-holding concentration from current valuations, with explainable thresholds. Missing or stale data is named, not filled in.',
        sourceHref: '#portfolio-risk',
        sourceLabel: 'See risk and concentration',
    },
    {
        id: 'family-wealth',
        workstream: 'F',
        title: 'Family net worth',
        subtitle: 'What the household owns minus what it owes',
        methodology: 'Consolidated from the family registry and linked accounts, counted once. Estimates and ownership uncertainty are disclosed.',
        sourceHref: '#family-wealth',
        sourceLabel: 'See family wealth',
    },
    {
        id: 'research',
        workstream: 'G',
        title: 'Research notes',
        subtitle: 'Advisory explanations that cite your data',
        methodology: 'AI commentary is kept separate from deterministic calculations, cites the underlying records, and never places orders.',
        sourceHref: '#research',
        sourceLabel: 'Open research',
    },
    {
        id: 'monthly-report',
        workstream: 'H',
        title: 'Monthly family-office report',
        subtitle: 'Net-worth movement, performance, alerts, decisions',
        methodology: 'A dated summary of the figures above. The valuation date and any missing data are disclosed in the report.',
        sourceHref: '#monthly-report',
        sourceLabel: 'Open the monthly report',
    },
]);

const SLOT_IDS = new Set(INTELLIGENCE_SLOTS.map((slot) => slot.id));

export function intelligenceSlot(slotId) {
    return INTELLIGENCE_SLOTS.find((slot) => slot.id === slotId) ?? null;
}

/** Whole days between an ISO as-of and `now`; null when unparseable. */
export function intelligenceAgeDays(asOf, now = new Date()) {
    if (typeof asOf !== 'string' || asOf.trim() === '') return null;
    const then = Date.parse(asOf);
    const reference = now instanceof Date ? now.getTime() : Date.parse(now);
    if (!Number.isFinite(then) || !Number.isFinite(reference)) return null;
    return Math.floor((reference - then) / 86400000);
}

/**
 * Data-freshness line for a card. A figure with no as-of date says
 * so; it never borrows today's date.
 */
export function intelligenceFreshnessLine(asOf, now = new Date()) {
    const age = intelligenceAgeDays(asOf, now);
    if (age === null) return 'Data date not recorded';
    const date = String(asOf).slice(0, 10);
    if (age < 0) return `As of ${date} (future-dated — check the record)`;
    if (age === 0) return `As of ${date} (today)`;
    if (age === 1) return `As of ${date} (1 day ago)`;
    return `As of ${date} (${age} days ago)`;
}

/**
 * A ready figure older than this is presented as stale even when
 * the provider did not flag it: freshness is a presentation
 * obligation, not provider goodwill.
 */
export const INTELLIGENCE_STALE_AFTER_DAYS = 45;

function formatValue(value) {
    if (value === null || typeof value !== 'object') return null;
    if (value.kind === 'paise') {
        return Number.isInteger(value.amount) ? formatInrPaise(value.amount) : null;
    }
    if (value.kind === 'percent') {
        return typeof value.amount === 'number' && Number.isFinite(value.amount)
            ? formatPercent(value.amount)
            : null;
    }
    if (value.kind === 'count') {
        return Number.isInteger(value.amount) && value.amount >= 0
            ? String(value.amount)
            : null;
    }
    if (value.kind === 'text') {
        return typeof value.text === 'string' && value.text.trim() !== ''
            ? value.text.trim()
            : null;
    }
    return null;
}

function cleanWarnings(warnings) {
    if (!Array.isArray(warnings)) return [];
    return warnings
        .filter((warning) => typeof warning === 'string' && warning.trim() !== '')
        .map((warning) => warning.trim());
}

/**
 * Normalise one provider result into a renderable card. Anything
 * malformed fails closed to `unavailable` with a named reason —
 * a broken provider must never render as a plausible number.
 */
export function buildIntelligenceCard(slot, provider, now = new Date()) {
    const base = {
        id: slot.id,
        workstream: slot.workstream,
        title: slot.title,
        subtitle: slot.subtitle,
        methodology: slot.methodology,
        drillDown: { href: slot.sourceHref, label: slot.sourceLabel },
    };
    if (provider === null || provider === undefined) {
        return {
            ...base,
            state: 'unavailable',
            stateLabel: INTELLIGENCE_STATE_LABELS.unavailable,
            valueText: 'Unavailable',
            basisLabel: null,
            freshnessLine: 'Data date not recorded',
            warnings: [],
            reason: 'This view is not connected yet. No figure is shown until its calculation is available and verified.',
        };
    }
    const state = INTELLIGENCE_STATES.includes(provider.state) ? provider.state : null;
    if (state === null) {
        return {
            ...base,
            state: 'unavailable',
            stateLabel: INTELLIGENCE_STATE_LABELS.unavailable,
            valueText: 'Unavailable',
            basisLabel: null,
            freshnessLine: 'Data date not recorded',
            warnings: [],
            reason: 'The provider returned an unrecognised state, so no figure is shown.',
        };
    }
    const warnings = cleanWarnings(provider.warnings);
    const methodology = typeof provider.methodology === 'string'
        && provider.methodology.trim() !== ''
        ? provider.methodology.trim()
        : slot.methodology;
    const drillDown = provider.drillDown
        && typeof provider.drillDown.href === 'string'
        && provider.drillDown.href.startsWith('#')
        && typeof provider.drillDown.label === 'string'
        && provider.drillDown.label.trim() !== ''
        ? { href: provider.drillDown.href, label: provider.drillDown.label.trim() }
        : base.drillDown;
    if (state !== 'ready') {
        return {
            ...base,
            methodology,
            drillDown,
            state,
            stateLabel: INTELLIGENCE_STATE_LABELS[state],
            valueText: state === 'loading' ? 'Loading…' : INTELLIGENCE_STATE_LABELS[state],
            basisLabel: null,
            freshnessLine: intelligenceFreshnessLine(provider.asOf, now),
            warnings,
            reason: typeof provider.reason === 'string' && provider.reason.trim() !== ''
                ? provider.reason.trim()
                : null,
        };
    }
    const valueText = formatValue(provider.value);
    if (valueText === null) {
        return {
            ...base,
            methodology,
            drillDown,
            state: 'unavailable',
            stateLabel: INTELLIGENCE_STATE_LABELS.unavailable,
            valueText: 'Unavailable',
            basisLabel: null,
            freshnessLine: intelligenceFreshnessLine(provider.asOf, now),
            warnings,
            reason: 'The provider marked this ready but supplied no valid figure, so nothing is shown.',
        };
    }
    const age = intelligenceAgeDays(provider.asOf, now);
    const basis = INTELLIGENCE_BASES.includes(provider.basis) ? provider.basis : null;
    const staleByAge = age !== null && age > INTELLIGENCE_STALE_AFTER_DAYS;
    if (basis === null) {
        warnings.push('The provider did not record the basis of this figure; treat it with caution.');
    }
    if (age !== null && age < 0) {
        warnings.push('This figure is future-dated; check the underlying record before relying on it.');
    }
    if (staleByAge && basis !== 'stale') {
        warnings.push(`This figure is ${age} days old and may be out of date.`);
    }
    return {
        ...base,
        methodology,
        drillDown,
        state,
        stateLabel: INTELLIGENCE_STATE_LABELS[state],
        valueText,
        basisLabel: staleByAge ? INTELLIGENCE_BASIS_LABELS.stale : (basis === null ? 'Basis not recorded' : INTELLIGENCE_BASIS_LABELS[basis]),
        freshnessLine: intelligenceFreshnessLine(provider.asOf, now),
        warnings,
        reason: null,
    };
}

/** All eight cards, in slot order, from a { slotId: provider } map. */
export function buildIntelligenceCards(providers = {}, now = new Date()) {
    const source = providers !== null && typeof providers === 'object' ? providers : {};
    return INTELLIGENCE_SLOTS.map((slot) => buildIntelligenceCard(slot, source[slot.id], now));
}

/** One-line shell summary: how many views are ready, named honestly. */
export function intelligenceSummaryLine(cards) {
    const ready = cards.filter((card) => card.state === 'ready').length;
    const loading = cards.filter((card) => card.state === 'loading').length;
    const parts = [`${ready} of ${cards.length} views ready`];
    if (loading > 0) parts.push(`${loading} loading`);
    const unavailable = cards.length - ready - loading;
    if (unavailable > 0) parts.push(`${unavailable} unavailable or empty — no figure is invented for them`);
    return parts.join(' · ');
}

export function isIntelligenceSlotId(slotId) {
    return SLOT_IDS.has(slotId);
}
