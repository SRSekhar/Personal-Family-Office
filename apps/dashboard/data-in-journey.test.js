import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { DATA_IN_JOURNEY_STEPS, summarizeReconciliationReview } from './data-in-journey.js';

describe('N2 data-in journey steps', () => {
    it('orders the existing import, reconcile and wealth surfaces', () => {
        expect(DATA_IN_JOURNEY_STEPS.map((step) => step.id)).toEqual(['import', 'reconcile', 'wealth']);
        expect(DATA_IN_JOURNEY_STEPS.map((step) => step.href)).toEqual([
            '#import-management',
            '#investment-statement-reconciliation',
            '#figure-provenance',
        ]);
    });

    it('cross-links each surface to the next journey step in the shell', () => {
        const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
        // Import -> reconcile -> wealth, and back-links for review.
        expect(html).toContain('id="data-in-import-next"');
        expect(html).toContain('id="data-in-reconcile-next"');
        expect(html).toContain('id="data-in-wealth-review"');
        expect(html).toContain('id="data-in-reconciliation-disclosure"');
        const importSection = html.slice(html.indexOf('id="import-management"'));
        expect(importSection).toContain('href="#investment-statement-reconciliation"');
        expect(importSection).toContain('href="#figure-provenance"');
    });

    it('offers no resolution or auto-resolve action (D-N2 A read-only)', () => {
        const source = readFileSync(new URL('./data-in-journey.js', import.meta.url), 'utf8');
        expect(source).not.toMatch(/fetch\(|method:\s*'POST'|resolveCandidate|markDuplicate/);
    });
});

describe('summarizeReconciliationReview (missing is not zero)', () => {
    it('unreadable runs are incomplete with null counts, never zero', () => {
        for (const runs of [null, undefined, 'runs', {}]) {
            const summary = summarizeReconciliationReview(runs);
            expect(summary.state).toBe('incomplete');
            expect(summary.runCount).toBeNull();
            expect(summary.unresolvedCount).toBeNull();
            expect(summary.message).toMatch(/missing, not zero/);
        }
    });

    it('no runs yet is incomplete, distinct from all-reconciled zero', () => {
        const summary = summarizeReconciliationReview([]);
        expect(summary.state).toBe('incomplete');
        expect(summary.runCount).toBe(0);
        expect(summary.unresolvedCount).toBeNull();
        expect(summary.message).toMatch(/missing evidence, not zero unresolved/);
    });

    it('a run without a readable status fails closed, never reconciled', () => {
        for (const runs of [[{}], [{ status: '' }], [{ status: 'reconciled' }, null]]) {
            const summary = summarizeReconciliationReview(runs);
            expect(summary.state).toBe('incomplete');
            expect(summary.unresolvedCount).toBeNull();
        }
    });

    it('unresolved runs stay visible and counted as review-required', () => {
        const summary = summarizeReconciliationReview([
            { status: 'reconciled' },
            { status: 'differences-found' },
            { status: 'incomplete' },
        ]);
        expect(summary.state).toBe('review-required');
        expect(summary.runCount).toBe(3);
        expect(summary.unresolvedCount).toBe(2);
        expect(summary.message).toMatch(/review-required/);
        expect(summary.message).toMatch(/not netted away/);
        expect(summary.message).toMatch(/nothing has been auto-resolved/);
    });

    it('explicit all-reconciled runs report an explicit zero', () => {
        const summary = summarizeReconciliationReview([{ status: 'reconciled' }, { status: 'reconciled' }]);
        expect(summary.state).toBe('reconciled');
        expect(summary.unresolvedCount).toBe(0);
        expect(summary.message).toMatch(/does not upgrade the provenance/);
    });
});
