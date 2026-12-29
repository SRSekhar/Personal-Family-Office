import { readFile as readTextFile } from 'node:fs/promises';

function readFile(path, encoding) {
    return readTextFile(path, encoding).then((text) => text.replace(/\r\n/g, '\n'));
}
import { describe, expect, it } from 'vitest';
import {
    RENDER_WINDOW_LIMITS,
    appendRenderDisclosureRow,
    prioritizedRenderWindow,
    renderWindow,
    renderWindowDisclosure,
} from './render-window.js';

// Wave J1: the Wave I2 cash render cap generalized to the other
// transaction-scale dashboard workspaces. These tests pin the
// shared contract — bounded visible slice, exact omitted count,
// honest disclosure, fail-closed inputs, priority (actionable)
// records never hidden silently — and the wiring of each fixed
// workspace, so an uncapped list cannot creep back in.

const range = (count) => Array.from({ length: count }, (_, index) => index);
const read = (name) => readFile(new URL('./' + name, import.meta.url), 'utf8');

describe('render window', () => {
    it('bounds a 100k list to the row limit and counts the omitted records', () => {
        const window = renderWindow(range(100_000), RENDER_WINDOW_LIMITS.rows, 'earliest');
        expect(window.visible).toHaveLength(200);
        expect(window.total).toBe(100_000);
        expect(window.omitted).toBe(99_800);
        const latest = renderWindow(range(100_000), RENDER_WINDOW_LIMITS.rows);
        expect(latest.visible[0]).toBe(99_800);
        expect(latest.visible.at(-1)).toBe(99_999);
    });

    it('renders lists at or under the limit in full, with no disclosure', () => {
        for (const count of [0, 1, 199, 200]) {
            const window = renderWindow(range(count), RENDER_WINDOW_LIMITS.rows, 'earliest');
            expect(window.visible).toEqual(range(count));
            expect(window.omitted).toBe(0);
            expect(renderWindowDisclosure(window, 'rows', 'further', 'Totals include all.')).toBe('');
        }
    });

    it('discloses shown, total and omitted counts when capped', () => {
        const window = renderWindow(range(201), 200, 'earliest');
        expect(renderWindowDisclosure(window, 'matching transactions', 'further',
            'Totals include every matching transaction.'))
            .toBe('Showing 200 of 201 matching transactions (render cap): 1 further '
                + 'matching transactions not rendered. Totals include every matching transaction.');
    });

    it('fails closed on invalid input instead of rendering uncapped or hiding records', () => {
        expect(() => renderWindow(null, 200)).toThrow(/list is required/);
        for (const limit of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '200', undefined]) {
            expect(() => renderWindow(range(3), limit)).toThrow(/render limit/);
        }
        expect(() => renderWindow(range(3), 200, 'middle')).toThrow(/latest or the earliest/);
        expect(() => renderWindowDisclosure(null, 'rows', 'further', 'x'))
            .toThrow(/valid render window/);
        expect(() => renderWindowDisclosure(
            { visible: [1], total: 3, omitted: 1 }, 'rows', 'further', 'x'))
            .toThrow(/valid render window/);
        const capped = renderWindow(range(300), 200, 'earliest');
        for (const args of [['', 'further', 'x'], ['rows', '', 'x'], ['rows', 'further', '']]) {
            expect(() => renderWindowDisclosure(capped, ...args)).toThrow(/silent cap/);
        }
        expect(() => prioritizedRenderWindow(range(3), 200, null))
            .toThrow(/priority predicate/);
        expect(() => appendRenderDisclosureRow(null, {}, 4, 'note'))
            .toThrow(/disclosure row/);
    });

    it('does not mutate the input list', () => {
        const items = range(300);
        renderWindow(items, 200);
        prioritizedRenderWindow(items, 200, (item) => item % 2 === 0);
        expect(items).toEqual(range(300));
    });
});

describe('prioritized render window', () => {
    it('renders actionable records first, preserving order within each group', () => {
        const items = range(1000).map((index) => ({
            index, status: index % 10 === 0 ? 'pending' : 'settled',
        }));
        const window = prioritizedRenderWindow(
            items, RENDER_WINDOW_LIMITS.rows, (item) => item.status === 'pending');
        expect(window.visible).toHaveLength(200);
        // All 100 pending render first, in queue order, then settled.
        expect(window.visible.slice(0, 100).map((item) => item.index))
            .toEqual(range(100).map((index) => index * 10));
        expect(window.priorityTotal).toBe(100);
        expect(window.visiblePriority).toBe(100);
        expect(window.omittedPriority).toBe(0);
        expect(window.omitted).toBe(800);
    });

    it('reports exactly how many actionable records fall behind the cap', () => {
        const items = range(100_000).map((index) => ({ index, attention: index >= 99_000 }));
        const window = prioritizedRenderWindow(
            items, RENDER_WINDOW_LIMITS.rows, (item) => item.attention);
        // The 1,000 attention rows sit at the tail of the raw list;
        // none may hide behind settled rows without being counted.
        expect(window.visible.every((item) => item.attention)).toBe(true);
        expect(window.priorityTotal).toBe(1000);
        expect(window.omittedPriority).toBe(800);
    });

    it('resolving visible actionable records reveals the next batch', () => {
        let items = range(450).map((index) => ({ index, pending: true }));
        const first = prioritizedRenderWindow(items, 200, (item) => item.pending);
        expect(first.visible.at(-1).index).toBe(199);
        items = items.map((item) => (item.index < 200 ? { ...item, pending: false } : item));
        const second = prioritizedRenderWindow(items, 200, (item) => item.pending);
        expect(second.visible[0].index).toBe(200);
        expect(second.omittedPriority).toBe(50);
    });
});

describe('workspace wiring', () => {
    it('caps cash-flow entry rows while totals and exports stay full', async () => {
        const cashflow = await read('cashflow.js');
        expect(cashflow).toContain('renderWindow(shown, RENDER_WINDOW_LIMITS.rows');
        expect(cashflow).toContain('for (const entry of entryWindow.visible)');
        expect(cashflow).not.toContain('for (const entry of shown)');
        expect(cashflow).toContain('entryWindow.omitted');
        // Computation/export paths still receive every matching entry.
        expect(cashflow).toContain('summarizeCashFlow(shown)');
        expect(cashflow).toContain('exportCsv(visibleEntries()');
    });

    it('caps ledger-import rows actionable-first and never approves unrendered rows', async () => {
        const workspace = await read('ledger-import-workspace.js');
        expect(workspace).toContain('prioritizedRenderWindow(\n        session.rows');
        expect(workspace).toContain('for (const row of rowWindow.visible)');
        expect(workspace).not.toContain('for (const row of session.rows)');
        expect(workspace).toContain('for (const row of outcomeWindow.visible)');
        expect(workspace).not.toContain('for (const row of report.rows)');
        expect(workspace).toContain('for (const summary of historyWindow.visible)');
        expect(workspace).toContain('omittedPriority');
        expect(workspace).toContain('unrendered eligible rows are not approved');
        // Quadratic per-row lookups replaced with Maps.
        expect(workspace).not.toContain('session?.rows.find(');
        expect(workspace).not.toContain('currentSession?.rows.find(');
    });

    it('caps statement-reconciliation rows attention-first with a linear proposal lookup', async () => {
        const workspace = await read('investment-statement-reconciliation-workspace.js');
        expect(workspace).toContain('for (const { run, rowData } of resultWindow.visible)');
        expect(workspace).not.toContain('for (const rowData of run.rows)');
        expect(workspace).toContain("rowData.status !== 'matched'");
        expect(workspace).toContain('resultWindow.omittedPriority');
        expect(workspace).toContain('for (const item of evidenceWindow.visible)');
        expect(workspace).toContain('for (const run of historyWindow.visible)');
        expect(workspace).not.toContain('proposals.find(');
    });

    it('caps pending-review and correction-proposal queues undecided-first', async () => {
        const pending = await read('ledger-pending-review-workspace.js');
        expect(pending).toContain('for (const item of queueWindow.visible)');
        expect(pending).not.toContain('for (const item of items) {\n        const candidate');
        expect(pending).toContain('queueWindow.omittedPriority');
        const proposals = await read('ledger-correction-proposals-workspace.js');
        expect(proposals).toContain('for (const proposal of proposalWindow.visible)');
        expect(proposals).not.toContain('for (const proposal of log.proposals)');
        expect(proposals).toContain('proposalWindow.omittedPriority');
    });

    it('caps findings-log checks and findings with disclosure', async () => {
        const workspace = await read('ledger-reconciliation-findings-log-workspace.js');
        expect(workspace).toContain('for (const entry of entryWindow.visible)');
        expect(workspace).not.toContain('for (const entry of log.entries)');
        expect(workspace).toContain('for (const { checkId, finding } of findingWindow.visible)');
        expect(workspace).not.toContain('for (const { checkId, finding } of findings)');
    });

    it('discloses every tax-lot table cap, including the drilldowns', async () => {
        const workspace = await read('investment-tax-lots-workspace.js');
        expect(workspace).not.toContain('.slice(0, 500)');
        for (const noun of ['open tax lots', 'realised disposals', 'dividend events',
            'rights events', 'lot history events']) {
            expect(workspace).toContain("'" + noun + "'");
        }
        expect(workspace).toContain('appendCappedTable');
    });

    it('discloses investment account, instrument, transaction and valuation caps', async () => {
        const workspace = await read('investment-workspace.js');
        expect(workspace).not.toContain('.slice(0, RENDER_CAP)');
        for (const windowName of ['accountWindow', 'instrumentWindow',
            'transactionWindow', 'valuationWindow']) {
            expect(workspace).toContain(windowName + '.visible');
        }
        // Drill-down and cap disclosures compose instead of overwriting.
        expect(workspace).toContain("filterNote.textContent + ' ' + capNote");
    });

    it('keeps the cash workspace on the shared pattern', async () => {
        const cash = await read('investment-cash-render-window.js');
        expect(cash).toContain("from './render-window.js'");
        expect(cash).toContain('export const cashRenderWindow = renderWindow');
    });
});
