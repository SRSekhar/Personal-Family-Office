import { describe, expect, it } from 'vitest';

import {
    INTELLIGENCE_SLOTS,
    buildIntelligenceCard,
    buildIntelligenceCards,
    intelligenceAgeDays,
    intelligenceFreshnessLine,
    intelligenceSlot,
    intelligenceSummaryLine,
    isIntelligenceSlotId,
} from '../financial-intelligence.js';

const NOW = new Date('2026-12-19T00:00:00.000Z');

describe('financial intelligence shell (Mission 10 J)', () => {
    it('defines one slot per workstream A–H with retail labels and drill-downs', () => {
        expect(INTELLIGENCE_SLOTS.map((slot) => slot.workstream))
            .toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']);
        for (const slot of INTELLIGENCE_SLOTS) {
            expect(slot.title.length).toBeGreaterThan(0);
            expect(slot.methodology.length).toBeGreaterThan(0);
            expect(slot.sourceHref.startsWith('#')).toBe(true);
            expect(isIntelligenceSlotId(slot.id)).toBe(true);
        }
        expect(isIntelligenceSlotId('nope')).toBe(false);
        expect(intelligenceSlot('fire').title).toMatch(/FIRE/);
    });

    it('renders an unconnected slot as explicit unavailable, never zero', () => {
        const card = buildIntelligenceCard(intelligenceSlot('performance'), undefined, NOW);
        expect(card.state).toBe('unavailable');
        expect(card.valueText).toBe('Unavailable');
        expect(card.reason).toMatch(/not connected yet/);
        expect(card.drillDown.href).toBe('#consolidated-performance');
    });

    it('formats paise and percent figures with basis and freshness', () => {
        const money = buildIntelligenceCard(intelligenceSlot('family-wealth'), {
            state: 'ready',
            value: { kind: 'paise', amount: 8500000 },
            basis: 'derived',
            asOf: '2026-12-18',
        }, NOW);
        expect(money.valueText).toContain('85,000');
        expect(money.basisLabel).toBe('Calculated from your records');
        expect(money.freshnessLine).toBe('As of 2026-12-18 (1 day ago)');

        const percent = buildIntelligenceCard(intelligenceSlot('performance'), {
            state: 'ready',
            value: { kind: 'percent', amount: 0.123 },
            basis: 'derived',
            asOf: '2026-12-19',
        }, NOW);
        expect(percent.valueText).toBe('12.3%');
        expect(percent.freshnessLine).toContain('(today)');
    });

    it('labels estimates and simulations next to the figure', () => {
        const estimate = buildIntelligenceCard(intelligenceSlot('family-wealth'), {
            state: 'ready', value: { kind: 'paise', amount: 100 }, basis: 'estimate', asOf: '2026-12-19',
        }, NOW);
        expect(estimate.basisLabel).toMatch(/Estimate/);
        const simulation = buildIntelligenceCard(intelligenceSlot('fire'), {
            state: 'ready', value: { kind: 'text', text: '2041' }, basis: 'simulation', asOf: '2026-12-19',
        }, NOW);
        expect(simulation.basisLabel).toMatch(/not a guaranteed outcome/);
    });

    it('flags an old figure stale even when the provider did not', () => {
        const card = buildIntelligenceCard(intelligenceSlot('risk'), {
            state: 'ready', value: { kind: 'percent', amount: 0.4 }, basis: 'verified', asOf: '2026-09-01',
        }, NOW);
        expect(card.basisLabel).toMatch(/Stale/);
        expect(card.warnings.join(' ')).toMatch(/days old/);
    });

    it('fails closed on malformed providers instead of rendering a number', () => {
        const slot = intelligenceSlot('tax-lots');
        for (const provider of [
            { state: 'bogus', value: { kind: 'paise', amount: 100 } },
            { state: 'ready' },
            { state: 'ready', value: { kind: 'paise', amount: 10.5 } },
            { state: 'ready', value: { kind: 'percent', amount: Number.NaN } },
            { state: 'ready', value: { kind: 'count', amount: -1 } },
        ]) {
            const card = buildIntelligenceCard(slot, provider, NOW);
            expect(card.state).toBe('unavailable');
            expect(card.valueText).toBe('Unavailable');
        }
    });

    it('keeps empty/loading/error distinct with the provider reason', () => {
        const slot = intelligenceSlot('research');
        const empty = buildIntelligenceCard(slot, { state: 'empty', reason: 'No notes yet.' }, NOW);
        expect(empty.valueText).toBe('Nothing to show yet');
        expect(empty.reason).toBe('No notes yet.');
        const loading = buildIntelligenceCard(slot, { state: 'loading' }, NOW);
        expect(loading.valueText).toBe('Loading…');
        const error = buildIntelligenceCard(slot, { state: 'error', reason: 'Provider offline.' }, NOW);
        expect(error.stateLabel).toBe('Could not be calculated');
        expect(error.reason).toBe('Provider offline.');
    });

    it('only accepts in-page drill-down hrefs from providers', () => {
        const slot = intelligenceSlot('performance');
        const external = buildIntelligenceCard(slot, {
            state: 'ready',
            value: { kind: 'count', amount: 3 },
            drillDown: { href: 'https://example.invalid', label: 'Elsewhere' },
        }, NOW);
        expect(external.drillDown.href).toBe('#consolidated-performance');
        const internal = buildIntelligenceCard(slot, {
            state: 'ready',
            value: { kind: 'count', amount: 3 },
            drillDown: { href: '#investment-ledger', label: 'Transactions' },
        }, NOW);
        expect(internal.drillDown).toEqual({ href: '#investment-ledger', label: 'Transactions' });
    });

    it('summarises readiness honestly across all eight cards', () => {
        const cards = buildIntelligenceCards({
            performance: { state: 'ready', value: { kind: 'percent', amount: 0.1 }, asOf: '2026-12-19' },
            fire: { state: 'loading' },
        }, NOW);
        expect(cards).toHaveLength(8);
        expect(intelligenceSummaryLine(cards))
            .toBe('1 of 8 views ready · 1 loading · 6 unavailable or empty — no figure is invented for them');
    });

    it('computes freshness without borrowing today for missing dates', () => {
        expect(intelligenceAgeDays(undefined, NOW)).toBeNull();
        expect(intelligenceAgeDays('not-a-date', NOW)).toBeNull();
        expect(intelligenceFreshnessLine(undefined, NOW)).toBe('Data date not recorded');
        expect(intelligenceFreshnessLine('2027-01-01', NOW)).toMatch(/future-dated/);
    });

    it('never invents a basis and warns on future-dated figures (UX audit)', () => {
        const noBasis = buildIntelligenceCard(intelligenceSlot('risk'), {
            state: 'ready', value: { kind: 'count', amount: 2 }, asOf: '2026-12-19',
        }, NOW);
        expect(noBasis.basisLabel).toBe('Basis not recorded');
        expect(noBasis.warnings.join(' ')).toMatch(/did not record the basis/);
        const future = buildIntelligenceCard(intelligenceSlot('risk'), {
            state: 'ready', value: { kind: 'count', amount: 2 }, basis: 'verified', asOf: '2027-01-01',
        }, NOW);
        expect(future.warnings.join(' ')).toMatch(/future-dated/);
        expect(intelligenceSlot('monthly-report').sourceHref).toBe('#monthly-report');
    });
});
