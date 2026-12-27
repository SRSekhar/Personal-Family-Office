import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
    correctionCandidates,
    correctionMovementLabel,
    correctionPickerDisclosure,
    filterCorrectionCandidates,
    resolveCorrectionTarget,
} from './investment-cash-correction-picker.js';
import { CASH_RENDER_LIMITS } from './investment-cash-render-window.js';

// Wave J2: the correction picker used to offer only the newest
// 500 correctable movements per cash account, so older movements
// could not be corrected from the workspace at all. These tests
// pin the searchable replacement: every correctable movement in
// the account is searched, the rendered option count stays
// capped with exact searched/matching/omitted disclosure, and
// selection is exact and fail-closed (no auto-select, no silent
// drop or substitution, submit re-resolution).

const LIMIT = CASH_RENDER_LIMITS.correctionOptions;

function movement(index, overrides = {}) {
    const day = String((index % 28) + 1).padStart(2, '0');
    return {
        id: 'mov-' + String(index).padStart(5, '0'),
        cashAccountId: 'cash-1',
        type: index % 2 === 0 ? 'ExternalContribution' : 'ExternalWithdrawal',
        amount: { amount: index % 2 === 0 ? 1000 + index : -(500 + index), currency: 'INR' },
        effectiveAt: '2024-01-' + day + 'T00:00:00.000Z',
        recordedAt: '2024-02-' + day + 'T00:00:00.000Z',
        externalReference: 'REF-' + index,
        ...overrides,
    };
}

// 1,200 correctable movements whose effective dates increase with
// the index, so mov-00000 is the oldest — far beyond the newest
// 500 the old picker rendered.
function ledger(count = 1200) {
    return Array.from({ length: count }, (_, index) => {
        const date = new Date(Date.UTC(2020, 0, 1 + index)).toISOString();
        return movement(index, { effectiveAt: date, recordedAt: date });
    });
}

describe('correction candidates', () => {
    it('collects every correctable movement in the account, newest first', () => {
        const movements = [
            ...ledger(10),
            movement(99, { id: 'other-account', cashAccountId: 'cash-2' }),
            movement(98, { id: 'a-correction', type: 'Correction', reason: 'fix', reversesMovementId: 'mov-00000' }),
        ];
        const candidates = correctionCandidates(movements, 'cash-1');
        expect(candidates).toHaveLength(10);
        expect(candidates[0].id).toBe('mov-00009');
        expect(candidates.at(-1).id).toBe('mov-00000');
        expect(correctionCandidates(movements, '')).toEqual([]);
    });

    it('fails closed on malformed input and duplicate IDs', () => {
        expect(() => correctionCandidates(null, 'cash-1')).toThrow(/required/);
        expect(() => correctionCandidates([], null)).toThrow(/cash account ID/);
        expect(() => correctionCandidates([movement(1), movement(1)], 'cash-1')).toThrow(/unique/);
        expect(() => correctionCandidates([movement(1, { amount: { amount: Number.NaN, currency: 'INR' } })], 'cash-1'))
            .toThrow(/finite amount/);
    });

    it('does not mutate or reorder the input movements', () => {
        const movements = ledger(5).reverse();
        const before = movements.map((item) => item.id);
        correctionCandidates(movements, 'cash-1');
        expect(movements.map((item) => item.id)).toEqual(before);
    });
});

describe('search beyond the newest 500', () => {
    it('finds the oldest movement by reference, ID, amount and date', () => {
        const candidates = correctionCandidates(ledger(), 'cash-1');
        const oldest = candidates.at(-1);
        expect(oldest.id).toBe('mov-00000');
        // Sanity: the unfiltered render cap really does hide it.
        const unfiltered = filterCorrectionCandidates(candidates, { limit: LIMIT });
        expect(unfiltered.options).toHaveLength(500);
        expect(unfiltered.options.some((item) => item.id === oldest.id)).toBe(false);
        for (const query of ['REF-0', 'mov-00000', '1,000.00', '₹1,000.00', '2020-01-01', 'externalcontribution 2020-01-01']) {
            const result = filterCorrectionCandidates(candidates, { query, limit: LIMIT });
            expect(result.options.map((item) => item.id)).toContain('mov-00000');
            expect(result.total).toBe(1200);
        }
    });

    it('filters by type and inclusive effective-date range across the whole account', () => {
        const candidates = correctionCandidates(ledger(), 'cash-1');
        const byType = filterCorrectionCandidates(candidates, { type: 'ExternalWithdrawal', limit: LIMIT });
        expect(byType.matches).toBe(600);
        expect(byType.options.every((item) => item.type === 'ExternalWithdrawal')).toBe(true);
        const ranged = filterCorrectionCandidates(candidates, { from: '2020-01-01', to: '2020-01-03', limit: LIMIT });
        expect(ranged.options.map((item) => item.id)).toEqual(['mov-00002', 'mov-00001', 'mov-00000']);
        const combined = filterCorrectionCandidates(candidates, {
            query: 'ref-1', type: 'ExternalWithdrawal', from: '2020-01-01', to: '2020-12-31', limit: LIMIT,
        });
        expect(combined.options.length).toBeGreaterThan(0);
        expect(combined.options.every((item) => item.type === 'ExternalWithdrawal')).toBe(true);
    });

    it('requires every query token to match (AND), case-insensitively', () => {
        const candidates = correctionCandidates(ledger(50), 'cash-1');
        expect(filterCorrectionCandidates(candidates, { query: 'REF-3 MOV-00003', limit: LIMIT }).matches).toBe(1);
        expect(filterCorrectionCandidates(candidates, { query: 'ref-3 mov-00004', limit: LIMIT }).matches).toBe(0);
        expect(filterCorrectionCandidates(candidates, { query: '  ', limit: LIMIT }).matches).toBe(50);
    });
});

describe('no silent truncation', () => {
    it('discloses searched, matching, shown and omitted counts when capped', () => {
        const candidates = correctionCandidates(ledger(), 'cash-1');
        const result = filterCorrectionCandidates(candidates, { limit: LIMIT });
        expect(result).toMatchObject({ total: 1200, matches: 1200, shownMatches: 500, omittedMatches: 700 });
        expect(correctionPickerDisclosure(result)).toBe(
            'Showing 500 of 1200 matching movement(s); 1200 correctable movement(s) in this account were searched,'
            + ' including movements older than the newest 500. 700 matching movement(s) not rendered (render cap)'
            + ' — narrow the search to reach them; none was changed or removed.');
    });

    it('discloses zero matches and empty accounts instead of looking complete', () => {
        const candidates = correctionCandidates(ledger(10), 'cash-1');
        const none = filterCorrectionCandidates(candidates, { query: 'no-such-ref', limit: LIMIT });
        expect(none.options).toEqual([]);
        expect(correctionPickerDisclosure(none)).toContain('No matches among 10 correctable movement(s) searched');
        expect(correctionPickerDisclosure(none)).toContain('no movement was auto-selected');
        const empty = filterCorrectionCandidates([], { limit: LIMIT });
        expect(correctionPickerDisclosure(empty)).toContain('No correctable movements in this cash account yet');
    });

    it('fails closed on invalid filters instead of guessing', () => {
        const candidates = correctionCandidates(ledger(3), 'cash-1');
        for (const limit of [0, -1, 1.5, Number.NaN, '500', undefined]) {
            expect(() => filterCorrectionCandidates(candidates, { limit })).toThrow(/render limit/);
        }
        expect(() => filterCorrectionCandidates(candidates, { limit: LIMIT, type: 'Correction' })).toThrow(/type filter/);
        expect(() => filterCorrectionCandidates(candidates, { limit: LIMIT, from: '2020-02-30' })).toThrow(/real calendar date/);
        expect(() => filterCorrectionCandidates(candidates, { limit: LIMIT, to: '01/01/2020' })).toThrow(/YYYY-MM-DD/);
        expect(() => filterCorrectionCandidates(candidates, { limit: LIMIT, from: '2021-01-01', to: '2020-01-01' }))
            .toThrow(/must not be after/);
        expect(() => correctionPickerDisclosure({ options: [], total: 1, matches: 2, shownMatches: 0, omittedMatches: 2, limit: LIMIT }))
            .toThrow(/valid correction picker result/);
    });
});

describe('fail-closed exact selection', () => {
    it('never auto-selects, even when the search matches exactly one movement', () => {
        const candidates = correctionCandidates(ledger(), 'cash-1');
        const result = filterCorrectionCandidates(candidates, { query: 'mov-00000', limit: LIMIT });
        expect(result.matches).toBe(1);
        expect(result.selected).toBeNull();
        expect(result.selectionCleared).toBe(false);
    });

    it('pins an exact selection hidden behind the render cap, within the cap', () => {
        const candidates = correctionCandidates(ledger(), 'cash-1');
        const result = filterCorrectionCandidates(candidates, { limit: LIMIT, selectedId: 'mov-00000' });
        expect(result.selected.id).toBe('mov-00000');
        expect(result.selectedPinned).toBe(true);
        expect(result.options).toHaveLength(500);
        expect(result.options[0].id).toBe('mov-00000');
        expect(result.shownMatches).toBe(500);
        expect(result.omittedMatches).toBe(700);
        expect(correctionPickerDisclosure(result)).toContain('pinned first');
    });

    it('pins an exact selection excluded by the current filter, disclosing the counts', () => {
        const candidates = correctionCandidates(ledger(), 'cash-1');
        const result = filterCorrectionCandidates(candidates, {
            query: 'mov-01199', limit: LIMIT, selectedId: 'mov-00000',
        });
        expect(result.matches).toBe(1);
        expect(result.options.map((item) => item.id)).toEqual(['mov-00000', 'mov-01199']);
        expect(result.shownMatches).toBe(1);
        expect(result.omittedMatches).toBe(0);
        expect(result.selected.id).toBe('mov-00000');
    });

    it('clears a selection from another account without substituting one', () => {
        const candidates = correctionCandidates(ledger(10), 'cash-1');
        const result = filterCorrectionCandidates(candidates, { limit: LIMIT, selectedId: 'other-account-mov' });
        expect(result.selected).toBeNull();
        expect(result.selectionCleared).toBe(true);
        expect(correctionPickerDisclosure(result)).toContain('previous selection was cleared');
        expect(correctionPickerDisclosure(result)).toContain('no substitute was selected');
    });

    it('resolves the submitted target exactly, including beyond the newest 500', () => {
        const movements = ledger();
        expect(resolveCorrectionTarget(movements, 'cash-1', 'mov-00000').id).toBe('mov-00000');
        expect(() => resolveCorrectionTarget(movements, 'cash-1', '')).toThrow(/Select the exact movement/);
        expect(() => resolveCorrectionTarget(movements, 'cash-1', 'missing')).toThrow(/no longer exists/);
        expect(() => resolveCorrectionTarget(movements, 'cash-2', 'mov-00000')).toThrow(/different cash account/);
        const withCorrection = [...movements,
            movement(7, { id: 'corr-1', type: 'Correction', reason: 'fix', reversesMovementId: 'mov-00000' })];
        expect(() => resolveCorrectionTarget(withCorrection, 'cash-1', 'corr-1')).toThrow(/cannot itself be corrected/);
        expect(() => resolveCorrectionTarget([movement(1), movement(1)], 'cash-1', 'mov-00001')).toThrow(/ambiguous/);
    });

    it('labels distinguish movements sharing type, date and amount', () => {
        const a = movement(2, { id: 'aaa-111', externalReference: 'REF-A' });
        const b = movement(2, { id: 'bbb-222', externalReference: 'REF-B' });
        const labelA = correctionMovementLabel(a, '₹1,002.00');
        const labelB = correctionMovementLabel(b, '₹1,002.00');
        expect(labelA).not.toBe(labelB);
        expect(labelA).toContain('ref REF-A');
        expect(labelA).toContain('id aaa-111');
        expect(labelB).toContain('id bbb-222');
    });
});

describe('cash workspace wiring', () => {
    it('searches all candidates, discloses counts and re-resolves on submit', async () => {
        const workspace = await readFile(new URL('./investment-cash-workspace.js', import.meta.url), 'utf8');
        const html = await readFile(new URL('./index.html', import.meta.url), 'utf8');
        for (const id of ['investment-cash-correction-search', 'investment-cash-correction-type-filter',
            'investment-cash-correction-from', 'investment-cash-correction-to',
            'investment-cash-correction-clear-filters', 'investment-cash-correction-selected',
            'investment-cash-correction-cap-note']) {
            expect(html).toContain('id="' + id + '"');
            expect(workspace).toContain("$('#" + id + "')");
        }
        expect(workspace).toContain('correctionCandidates(cash.investmentCashMovements, correctionCashAccountId)');
        expect(workspace).toContain('limit: CASH_RENDER_LIMITS.correctionOptions');
        expect(workspace).toContain('correctionPickerDisclosure(result)');
        expect(workspace).toContain('resolveCorrectionTarget(');
        expect(workspace).toContain("addEventListener('input', renderCorrectionPicker)");
        // The old newest-only limitation is gone, and picker state
        // is cleared outside the private workspace / on read error.
        expect(workspace).not.toContain('Only the newest movements can be selected');
        expect(workspace).toContain('clearCorrectionPicker()');
    });
});
