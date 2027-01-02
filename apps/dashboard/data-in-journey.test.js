import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { DATA_IN_JOURNEY_STEPS, summarizeReconciliationReview } from './data-in-journey.js';

const zeroCounts = {
    matched: 1, mismatched: 0, unmatchedStatement: 0, unmatchedLedger: 0, ambiguous: 0, duplicates: 0,
};
function run(overrides = {}) {
    return {
        statementId: 'stmt-1',
        status: 'reconciled',
        generatedAt: '2027-01-02T00:00:00.000Z',
        recordedAtCutoff: '2027-01-02T00:00:00.000Z',
        counts: { ...zeroCounts },
        ...overrides,
    };
}
function elementHtml(html, id) {
    const start = html.indexOf('id="' + id + '"');
    expect(start, id).toBeGreaterThan(-1);
    return html.slice(start, html.indexOf('</p>', start));
}
function hrefs(fragment) {
    return [...fragment.matchAll(/href="([^"]+)"/g)].map((match) => match[1]);
}

describe('N2 data-in journey steps', () => {
    it('orders the existing import, reconcile and wealth surfaces', () => {
        expect(DATA_IN_JOURNEY_STEPS.map((step) => step.id)).toEqual(['import', 'reconcile', 'wealth']);
        expect(DATA_IN_JOURNEY_STEPS.map((step) => step.href)).toEqual([
            '#import-management',
            '#investment-statement-reconciliation',
            '#figure-provenance',
        ]);
    });

    it('shell cross-links match the exported steps exactly, scoped per element', () => {
        const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
        const [importStep, reconcileStep, wealthStep] = DATA_IN_JOURNEY_STEPS;
        // Each cross-link element links exactly the other journey
        // steps, in journey order — no drift from DATA_IN_JOURNEY_STEPS.
        expect(hrefs(elementHtml(html, 'data-in-import-next')))
            .toEqual([reconcileStep.href, wealthStep.href]);
        expect(hrefs(elementHtml(html, 'data-in-reconcile-next')))
            .toEqual([importStep.href, wealthStep.href]);
        expect(hrefs(elementHtml(html, 'data-in-wealth-review')))
            .toEqual([importStep.href, reconcileStep.href]);
        expect(html).toContain('id="data-in-reconciliation-disclosure"');
    });

    it('offers no resolution or auto-resolve action (D-N2 A read-only)', () => {
        const source = readFileSync(new URL('./data-in-journey.js', import.meta.url), 'utf8');
        expect(source).not.toMatch(/fetch\(|method:\s*'POST'|resolveCandidate|markDuplicate/);
    });

    it('clears the disclosure to incomplete before any await in a private render', () => {
        const app = readFileSync(new URL('./app.js', import.meta.url), 'utf8');
        const render = app.slice(app.indexOf('async function renderFigureProvenance()'));
        const privateBranch = render.slice(render.indexOf("workspace !== 'private'"));
        const clearAt = privateBranch.indexOf('clearDataInReconciliationDisclosure(');
        const firstAwait = privateBranch.indexOf('await fetch');
        expect(clearAt).toBeGreaterThan(-1);
        expect(firstAwait).toBeGreaterThan(clearAt);
        // The runs read itself also resets to incomplete before awaiting,
        // so reload/404/failure/in-flight never keep a stale disclosure.
        const disclosure = app.slice(
            app.indexOf('async function renderDataInReconciliationDisclosure'),
            app.indexOf('function clearDataInReconciliationDisclosure'));
        expect(disclosure.indexOf('clearDataInReconciliationDisclosure('))
            .toBeLessThan(disclosure.indexOf('await fetch'));
        expect(app).toContain("disclosure.dataset.state = 'incomplete'");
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

    it('a run lacking statementId or timestamps is incomplete (latest indeterminable)', () => {
        for (const runs of [
            [run({ statementId: '' })],
            [run({ statementId: undefined })],
            [run({ generatedAt: undefined })],
            [run({ recordedAtCutoff: 'not-a-date' })],
            [run(), null],
        ]) {
            const summary = summarizeReconciliationReview(runs);
            expect(summary.state).toBe('incomplete');
            expect(summary.unresolvedCount).toBeNull();
        }
    });

    it('a latest run without readable status or counts fails closed, never clean', () => {
        for (const runs of [
            [run({ status: '' })],
            [run({ counts: undefined })],
            [run({ counts: { matched: 1 } })],
            [run({ counts: { ...zeroCounts, ambiguous: -1 } })],
            [run({ counts: { ...zeroCounts, duplicates: 0.5 } })],
        ]) {
            const summary = summarizeReconciliationReview(runs);
            expect(summary.state).toBe('incomplete');
            expect(summary.unresolvedCount).toBeNull();
        }
    });

    it('counts findings from counts across latest runs, not unresolved runs', () => {
        const summary = summarizeReconciliationReview([
            run({ statementId: 'stmt-1' }),
            run({
                statementId: 'stmt-2',
                status: 'difference',
                counts: {
                    matched: 2, mismatched: 1, unmatchedStatement: 2,
                    unmatchedLedger: 3, ambiguous: 1, duplicates: 1,
                },
            }),
            run({
                statementId: 'stmt-3',
                status: 'incomplete',
                counts: { ...zeroCounts, unmatchedLedger: 1 },
            }),
        ]);
        expect(summary.state).toBe('review-required');
        expect(summary.runCount).toBe(3);
        expect(summary.unresolvedRunCount).toBe(2);
        expect(summary.unresolvedCount).toBe(9);
        expect(summary.message).toMatch(/9 unresolved finding/);
        expect(summary.message).toMatch(/review-required/);
        expect(summary.message).toMatch(/not netted away/);
        expect(summary.message).toMatch(/nothing has been auto-resolved/);
        expect(summary.message).toMatch(/Coverage unknown/);
        expect(summary.message).toMatch(/Freshness unknown/);
    });

    it('only the latest run per statement counts; superseded findings do not block', () => {
        const summary = summarizeReconciliationReview([
            run({
                status: 'difference',
                generatedAt: '2027-01-01T00:00:00.000Z',
                recordedAtCutoff: '2027-01-01T00:00:00.000Z',
                counts: { ...zeroCounts, mismatched: 4 },
            }),
            run({ generatedAt: '2027-01-02T00:00:00.000Z' }),
        ]);
        expect(summary.state).toBe('persisted-runs-reconciled');
        expect(summary.runCount).toBe(1);
        expect(summary.persistedRunCount).toBe(2);
        expect(summary.supersededCount).toBe(1);
        expect(summary.unresolvedCount).toBe(0);
    });

    it('a superseded clean run does not clear the latest unresolved run', () => {
        const summary = summarizeReconciliationReview([
            run({ generatedAt: '2027-01-01T00:00:00.000Z', recordedAtCutoff: '2027-01-01T00:00:00.000Z' }),
            run({
                status: 'difference',
                counts: { ...zeroCounts, duplicates: 2 },
            }),
        ]);
        expect(summary.state).toBe('review-required');
        expect(summary.unresolvedCount).toBe(2);
        expect(summary.supersededCount).toBe(1);
    });

    it('recordedAtCutoff breaks a generatedAt tie for latest', () => {
        const summary = summarizeReconciliationReview([
            run({
                status: 'difference',
                recordedAtCutoff: '2027-01-01T00:00:00.000Z',
                counts: { ...zeroCounts, mismatched: 1 },
            }),
            run({ recordedAtCutoff: '2027-01-02T00:00:00.000Z' }),
        ]);
        expect(summary.state).toBe('persisted-runs-reconciled');
    });

    it('an exact latest tie is incomplete, never guessed', () => {
        const summary = summarizeReconciliationReview([
            run(),
            run({ status: 'difference', counts: { ...zeroCounts, mismatched: 1 } }),
        ]);
        expect(summary.state).toBe('incomplete');
        expect(summary.unresolvedCount).toBeNull();
    });

    it('clean state is persisted-runs-reconciled with coverage/freshness unknown, not household-clean', () => {
        const summary = summarizeReconciliationReview([
            run({ statementId: 'stmt-1' }),
            run({ statementId: 'stmt-2' }),
        ]);
        expect(summary.state).toBe('persisted-runs-reconciled');
        expect(summary.state).not.toBe('reconciled');
        expect(summary.unresolvedCount).toBe(0);
        expect(summary.message).toMatch(/not a household-wide clean claim/);
        expect(summary.message).toMatch(/Coverage unknown/);
        expect(summary.message).toMatch(/Freshness unknown/);
        expect(summary.message).toMatch(/does not upgrade the provenance/);
    });

    it('findings in counts prevail over a reconciled status label', () => {
        const summary = summarizeReconciliationReview([
            run({ counts: { ...zeroCounts, ambiguous: 1 } }),
        ]);
        expect(summary.state).toBe('review-required');
        expect(summary.unresolvedCount).toBe(1);
    });
});
