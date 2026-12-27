import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
    CASH_RENDER_LIMITS,
    cashCheckpointWindow,
    cashRenderWindow,
    cashWindowDisclosure,
} from './investment-cash-render-window.js';

// Wave I2: the cash workspace rendered every traced entry,
// checkpoint, unlinked row, history row and correction option
// into the DOM (Wave H residual: "cash-trace DOM uncapped").
// These tests pin the windowing contract: bounded visible slice,
// exact omitted count, honest disclosure, fail-closed inputs,
// and checkpoint differences never hidden silently.

const range = (count) => Array.from({ length: count }, (_, index) => index);

describe('cash render window', () => {
    it('keeps the latest entries of an ascending list and counts the omitted earlier ones', () => {
        const window = cashRenderWindow(range(100_000), CASH_RENDER_LIMITS.traceEntries);
        expect(window.visible).toHaveLength(200);
        expect(window.visible[0]).toBe(99_800);
        expect(window.visible.at(-1)).toBe(99_999);
        expect(window.total).toBe(100_000);
        expect(window.omitted).toBe(99_800);
    });

    it('keeps the earliest entries for actionable lists', () => {
        const window = cashRenderWindow(range(250), CASH_RENDER_LIMITS.unlinkedTransactionRows, 'earliest');
        expect(window.visible).toHaveLength(100);
        expect(window.visible[0]).toBe(0);
        expect(window.visible.at(-1)).toBe(99);
        expect(window.omitted).toBe(150);
    });

    it('renders lists at or under the limit in full, with no disclosure', () => {
        for (const count of [0, 1, 199, 200]) {
            const items = range(count);
            const window = cashRenderWindow(items, 200);
            expect(window.visible).toEqual(items);
            expect(window.omitted).toBe(0);
            expect(cashWindowDisclosure(window, 'traced entries', 'earlier', 'Balances include all.')).toBe('');
        }
    });

    it('discloses shown, total and omitted counts when capped', () => {
        const window = cashRenderWindow(range(201), 200);
        expect(cashWindowDisclosure(window, 'traced entries', 'earlier',
            'The derived balance and running balances include every entry.'))
            .toBe('Showing 200 of 201 traced entries (render cap): 1 earlier traced entries'
                + ' not rendered. The derived balance and running balances include every entry.');
    });

    it('fails closed on invalid input instead of rendering uncapped or hiding records', () => {
        expect(() => cashRenderWindow(null, 200)).toThrow(/list is required/);
        expect(() => cashRenderWindow('entries', 200)).toThrow(/list is required/);
        for (const limit of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '200', undefined]) {
            expect(() => cashRenderWindow(range(3), limit)).toThrow(/render limit/);
        }
        expect(() => cashRenderWindow(range(3), 200, 'middle')).toThrow(/latest or the earliest/);
        expect(() => cashWindowDisclosure(null, 'rows', 'earlier', 'x')).toThrow(/valid render window/);
        expect(() => cashWindowDisclosure({ visible: [], total: 1, omitted: 2 }, 'rows', 'earlier', 'x'))
            .toThrow(/valid render window/);
    });

    it('does not mutate the input list', () => {
        const items = range(300);
        cashRenderWindow(items, 200);
        cashRenderWindow(items, 200, 'earliest');
        expect(items).toEqual(range(300));
    });
});

describe('cash checkpoint window', () => {
    const checkpoint = (index, status) => ({ statementId: 's' + index, status });

    it('counts differences overall and among omitted checkpoints', () => {
        const checkpoints = [
            ...range(250).map((index) => checkpoint(index, index < 3 ? 'difference' : 'reconciled')),
            checkpoint(250, 'difference'),
        ];
        const window = cashCheckpointWindow(checkpoints, CASH_RENDER_LIMITS.checkpoints);
        expect(window.visible).toHaveLength(200);
        expect(window.omitted).toBe(51);
        expect(window.totalDifferences).toBe(4);
        // The three oldest differences fall behind the cap and must
        // be reported, never silently hidden.
        expect(window.omittedDifferences).toBe(3);
    });

    it('reports zero omitted differences when nothing is capped', () => {
        const window = cashCheckpointWindow([checkpoint(0, 'difference')], 200);
        expect(window.omitted).toBe(0);
        expect(window.totalDifferences).toBe(1);
        expect(window.omittedDifferences).toBe(0);
    });
});

describe('cash workspace wiring', () => {
    it('caps every unbounded cash list and discloses each cap in the workspace', async () => {
        const workspace = await readFile(new URL('./investment-cash-workspace.js', import.meta.url), 'utf8');
        const html = await readFile(new URL('./index.html', import.meta.url), 'utf8');
        // Every list that grows with ledger size goes through the window.
        for (const limit of ['traceEntries', 'checkpoints', 'unlinkedTraceEntries',
            'unlinkedTransactionRows', 'historyRows', 'correctionOptions']) {
            expect(workspace).toContain('CASH_RENDER_LIMITS.' + limit);
        }
        expect(workspace).toContain('cashCheckpointWindow(trace.checkpoints');
        expect(workspace).toContain('omittedDifferences');
        // No uncapped full-list row rendering remains in the panel.
        expect(workspace).not.toContain('trace.entries.map(');
        expect(workspace).not.toContain('trace.checkpoints.map(');
        expect(workspace).not.toContain('trace.unlinked.map(');
        expect(workspace).not.toContain('for (const transaction of unlinkedRows)');
        // Correction-option cap disclosure element exists and is
        // cleared outside the private workspace.
        expect(html).toContain('id="investment-cash-correction-cap-note"');
        expect(workspace).toContain("$('#investment-cash-correction-cap-note')");
    });
});
