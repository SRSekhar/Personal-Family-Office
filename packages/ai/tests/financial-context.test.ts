import { describe, expect, it } from 'vitest';

import {
    buildFinancialContext,
    FinancialContextError,
    selectContextSections,
    type FinancialContextInput,
    type ProvenanceSourceRef,
} from '../src/financial-context.js';

// All timestamps are IST (+05:30). "Now" is Monday 2026-12-28 09:00 IST;
// the default maximum age is exactly 7 days.
const NOW = '2026-12-28T09:00:00+05:30';
const FRESH_AS_OF = '2026-12-27T09:00:00+05:30'; // exactly 1 day old
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

const ledger: ProvenanceSourceRef = { id: 'ledger-1', kind: 'ledger', label: 'Household ledger' };
const statement: ProvenanceSourceRef = {
    id: 'stmt-1',
    kind: 'statement',
    label: 'December statement',
    locator: 'stmt-2026-12',
};

function fullInput(): Required<FinancialContextInput> {
    return {
        assets: {
            asOf: FRESH_AS_OF,
            sources: [ledger],
            items: [
                {
                    id: 'bank',
                    label: 'Savings account',
                    category: 'cash',
                    valuePaise: 25_000_000, // ₹2,50,000
                    evidenceKind: 'fact',
                    sourceRefIds: ['ledger-1'],
                },
                {
                    id: 'house',
                    label: 'Home (estimated value)',
                    category: 'property',
                    valuePaise: 850_000_000, // ₹85,00,000
                    evidenceKind: 'estimate',
                    sourceRefIds: ['ledger-1'],
                },
            ],
        },
        liabilities: {
            asOf: FRESH_AS_OF,
            sources: [statement],
            items: [
                {
                    id: 'home-loan',
                    label: 'Home loan',
                    category: 'mortgage',
                    outstandingPaise: 420_000_000, // ₹42,00,000
                    dueDate: '2041-06-30',
                    evidenceKind: 'fact',
                    sourceRefIds: ['stmt-1'],
                },
            ],
        },
        investments: {
            asOf: FRESH_AS_OF,
            sources: [statement],
            items: [
                {
                    id: 'mf',
                    label: 'Index mutual fund',
                    instrument: 'mutual-fund',
                    investedPaise: 60_000_000,
                    currentValuePaise: 72_000_000,
                    evidenceKind: 'fact',
                    sourceRefIds: ['stmt-1'],
                },
                {
                    id: 'shares',
                    label: 'Direct shares',
                    instrument: 'equity',
                    investedPaise: 10_000_000,
                    // current value unknown: must stay unknown, not defaulted
                    evidenceKind: 'fact',
                    sourceRefIds: ['stmt-1'],
                },
            ],
        },
        transactions: {
            asOf: FRESH_AS_OF,
            sources: [ledger],
            items: [
                {
                    id: 't-salary',
                    label: 'Salary credit',
                    date: '2026-12-01',
                    amountPaise: 5_000_000,
                    evidenceKind: 'fact',
                    sourceRefIds: ['ledger-1'],
                },
                {
                    id: 't-groceries',
                    label: 'Groceries',
                    date: '2026-12-05',
                    amountPaise: -125_050,
                    evidenceKind: 'fact',
                    sourceRefIds: ['ledger-1'],
                },
                {
                    id: 't-subscription',
                    label: 'Subscription',
                    date: '2026-12-06',
                    amountPaise: -49_900,
                    evidenceKind: 'fact',
                    sourceRefIds: ['ledger-1'],
                },
            ],
        },
        cashflows: {
            asOf: FRESH_AS_OF,
            sources: [ledger],
            items: [
                {
                    id: 'cf-salary',
                    label: 'Monthly salary',
                    periodStart: '2026-12-01',
                    periodEnd: '2026-12-31',
                    amountPaise: 5_000_000,
                    recurring: true,
                    evidenceKind: 'fact',
                    sourceRefIds: ['ledger-1'],
                },
                {
                    id: 'cf-rent',
                    label: 'Rent',
                    periodStart: '2026-12-01',
                    periodEnd: '2026-12-31',
                    amountPaise: -1_800_000,
                    recurring: true,
                    evidenceKind: 'fact',
                    sourceRefIds: ['ledger-1'],
                },
            ],
        },
        goals: {
            asOf: FRESH_AS_OF,
            sources: [ledger],
            items: [
                {
                    id: 'retirement',
                    label: 'Retirement corpus',
                    targetPaise: 500_000_000,
                    savedPaise: 125_000_000,
                    targetDate: '2050-01-01',
                    evidenceKind: 'assumption',
                    sourceRefIds: ['ledger-1'],
                },
                {
                    id: 'education',
                    label: 'Education fund',
                    targetPaise: 10_000_000,
                    savedPaise: 12_000_000, // overfunded
                    evidenceKind: 'fact',
                    sourceRefIds: ['ledger-1'],
                },
            ],
        },
        allocation: {
            asOf: FRESH_AS_OF,
            sources: [statement],
            items: [
                {
                    id: 'alloc-equity',
                    label: 'Equity',
                    assetClass: 'equity',
                    valuePaise: 72_000_000,
                    weightBps: 6000,
                    evidenceKind: 'fact',
                    sourceRefIds: ['stmt-1'],
                },
                {
                    id: 'alloc-debt',
                    label: 'Debt',
                    assetClass: 'debt',
                    valuePaise: 48_000_000,
                    weightBps: 4000,
                    evidenceKind: 'fact',
                    sourceRefIds: ['stmt-1'],
                },
            ],
        },
    };
}

function sectionTotals(context: ReturnType<typeof buildFinancialContext>, kind: string): ReturnType<typeof buildFinancialContext>['sections'][number]['totals'] {
    const section = context.sections.find((entry) => entry.kind === kind);
    if (section === undefined) {
        throw new Error(`section ${kind} missing`);
    }
    return section.totals;
}

describe('buildFinancialContext', () => {
    it('builds all seven sections with hand-computed paise totals and full confidence', () => {
        const context = buildFinancialContext(fullInput(), { now: NOW, maxAgeMs: SEVEN_DAYS_MS });

        expect(context.sections.map((section) => section.kind)).toEqual([
            'assets',
            'liabilities',
            'investments',
            'transactions',
            'cashflows',
            'goals',
            'allocation',
        ]);
        expect(context.missingData).toEqual([]);
        expect(context.staleSections).toEqual([]);
        expect(context.emptySections).toEqual([]);
        expect(context.sections[0]?.ageMs).toBe(24 * 60 * 60 * 1000);

        expect(sectionTotals(context, 'assets')).toEqual({ totalValuePaise: 875_000_000 });
        expect(sectionTotals(context, 'liabilities')).toEqual({
            totalOutstandingPaise: 420_000_000,
        });
        // Current value is null, not a partial sum, because shares are unvalued.
        expect(sectionTotals(context, 'investments')).toEqual({
            totalInvestedPaise: 70_000_000,
            totalCurrentValuePaise: null,
            currentValueKnownCount: 1,
            itemCount: 2,
        });
        expect(sectionTotals(context, 'transactions')).toEqual({
            netPaise: 4_825_050,
            inflowPaise: 5_000_000,
            outflowPaise: 174_950,
        });
        expect(sectionTotals(context, 'cashflows')).toEqual({
            netPaise: 3_200_000,
            inflowPaise: 5_000_000,
            outflowPaise: 1_800_000,
        });
        // Overfunded education goal does not offset the retirement gap.
        expect(sectionTotals(context, 'goals')).toEqual({
            totalTargetPaise: 510_000_000,
            totalSavedPaise: 137_000_000,
            remainingPaise: 375_000_000,
        });
        expect(sectionTotals(context, 'allocation')).toEqual({
            totalValuePaise: 120_000_000,
            weightBpsTotal: 10_000,
        });
        expect(context.confidence).toEqual({
            scoreBps: 10_000,
            completenessBps: 10_000,
            freshnessBps: 10_000,
            requiredCount: 7,
            presentRequiredCount: 7,
            freshRequiredCount: 7,
        });
    });

    it('separates facts, assumptions and estimates with provenance on every reference', () => {
        const context = buildFinancialContext(fullInput(), { now: NOW, maxAgeMs: SEVEN_DAYS_MS });

        expect(context.evidence).toHaveLength(14);
        expect(context.facts).toHaveLength(12);
        expect(context.assumptions.map((entry) => entry.id)).toEqual(['ev:goals:retirement']);
        expect(context.estimates.map((entry) => entry.id)).toEqual(['ev:assets:house']);
        expect(context.estimates[0]).toMatchObject({
            section: 'assets',
            itemId: 'house',
            kind: 'estimate',
            sourceRefIds: ['ledger-1'],
            asOf: FRESH_AS_OF,
        });
    });

    it('reports missing sections as missingData and never fabricates them', () => {
        const input = fullInput();
        const partial: FinancialContextInput = {
            assets: input.assets,
            liabilities: input.liabilities,
            allocation: input.allocation,
            goals: {
                asOf: '2026-12-01T09:00:00+05:30',
                sources: input.goals.sources,
                items: input.goals.items,
            },
        };
        const context = buildFinancialContext(partial, { now: NOW, maxAgeMs: SEVEN_DAYS_MS });

        expect(context.sections.map((section) => section.kind)).toEqual([
            'assets',
            'liabilities',
            'goals',
            'allocation',
        ]);
        expect(context.missingData).toEqual([
            { section: 'investments', reason: 'not-provided' },
            { section: 'transactions', reason: 'not-provided' },
            { section: 'cashflows', reason: 'not-provided' },
        ]);
        expect(context.staleSections).toEqual(['goals']);
        // completeness floor(4*10000/7)=5714, freshness floor(3*10000/4)=7500,
        // score floor(5714*7500/10000)=4285.
        expect(context.confidence).toEqual({
            scoreBps: 4285,
            completenessBps: 5714,
            freshnessBps: 7500,
            requiredCount: 7,
            presentRequiredCount: 4,
            freshRequiredCount: 3,
        });
    });

    it('treats a present-but-empty section as asserted none, not as missing', () => {
        const context = buildFinancialContext(
            { liabilities: { asOf: FRESH_AS_OF, sources: [], items: [] } },
            { now: NOW, maxAgeMs: SEVEN_DAYS_MS, requiredSections: ['liabilities'] },
        );
        expect(context.missingData).toEqual([]);
        expect(context.emptySections).toEqual(['liabilities']);
        expect(sectionTotals(context, 'liabilities')).toEqual({ totalOutstandingPaise: 0 });
        expect(context.confidence.scoreBps).toBe(10_000);
    });

    it('scores confidence only over required sections', () => {
        const input = fullInput();
        const context = buildFinancialContext(
            { assets: input.assets },
            { now: NOW, maxAgeMs: SEVEN_DAYS_MS, requiredSections: ['goals', 'assets'] },
        );
        expect(context.requiredSections).toEqual(['assets', 'goals']); // canonical order
        expect(context.missingData).toEqual([{ section: 'goals', reason: 'not-provided' }]);
        // completeness 5000, freshness 10000, score 5000.
        expect(context.confidence).toMatchObject({
            scoreBps: 5000,
            completenessBps: 5000,
            freshnessBps: 10_000,
        });
    });

    it('flags staleness at the exact IST boundary and equates offsets', () => {
        const atBoundary = buildFinancialContext(
            { assets: { asOf: '2026-12-21T09:00:00+05:30', sources: [], items: [] } },
            { now: NOW, maxAgeMs: SEVEN_DAYS_MS, requiredSections: ['assets'] },
        );
        expect(atBoundary.sections[0]?.ageMs).toBe(SEVEN_DAYS_MS);
        expect(atBoundary.staleSections).toEqual([]);

        const oneMsOlder = buildFinancialContext(
            { assets: { asOf: '2026-12-21T08:59:59.999+05:30', sources: [], items: [] } },
            { now: NOW, maxAgeMs: SEVEN_DAYS_MS, requiredSections: ['assets'] },
        );
        expect(oneMsOlder.staleSections).toEqual(['assets']);
        // Present but all stale: freshness 0 forces score 0.
        expect(oneMsOlder.confidence).toMatchObject({
            completenessBps: 10_000,
            freshnessBps: 0,
            scoreBps: 0,
        });

        // 2026-12-21T03:30:00Z is the same instant as 09:00 IST that day.
        const utcSpelling = buildFinancialContext(
            { assets: { asOf: '2026-12-21T03:30:00Z', sources: [], items: [] } },
            { now: NOW, maxAgeMs: SEVEN_DAYS_MS, requiredSections: ['assets'] },
        );
        expect(utcSpelling.sections[0]?.ageMs).toBe(SEVEN_DAYS_MS);
        expect(utcSpelling.staleSections).toEqual([]);
    });

    it('freezes the result and copies input so later mutation cannot rewrite evidence', () => {
        const input = fullInput();
        const context = buildFinancialContext(input, { now: NOW, maxAgeMs: SEVEN_DAYS_MS });
        expect(Object.isFrozen(context)).toBe(true);
        expect(context.sections.every((section) => Object.isFrozen(section.items))).toBe(true);
        const mutableItems = input.assets.items as unknown as Array<{ valuePaise: number }>;
        const first = mutableItems[0];
        if (first !== undefined) {
            first.valuePaise = 1;
        }
        expect(sectionTotals(context, 'assets')).toEqual({ totalValuePaise: 875_000_000 });
    });

    it.each([
        [
            'fractional paise',
            (input: FinancialContextInput): void => { mutate(input, 'assets', 0, { valuePaise: 100.5 }); },
        ],
        [
            'negative asset value',
            (input: FinancialContextInput): void => { mutate(input, 'assets', 0, { valuePaise: -1 }); },
        ],
        [
            'uncited item',
            (input: FinancialContextInput): void => { mutate(input, 'assets', 0, { sourceRefIds: [] }); },
        ],
        [
            'dangling source citation',
            (input: FinancialContextInput): void => { mutate(input, 'assets', 0, { sourceRefIds: ['nope'] }); },
        ],
        [
            'duplicate item id',
            (input: FinancialContextInput): void => { mutate(input, 'assets', 1, { id: 'bank' }); },
        ],
        [
            'allocation weights not summing to 10000',
            (input: FinancialContextInput): void => { mutate(input, 'allocation', 1, { weightBps: 3999 }); },
        ],
        [
            'partial allocation weights',
            (input: FinancialContextInput): void => { mutate(input, 'allocation', 1, { weightBps: undefined }); },
        ],
        [
            'inverted cashflow period',
            (input: FinancialContextInput): void => { mutate(input, 'cashflows', 0, { periodEnd: '2026-11-30' }); },
        ],
        [
            'zero goal target',
            (input: FinancialContextInput): void => { mutate(input, 'goals', 0, { targetPaise: 0 }); },
        ],
        [
            'impossible transaction date',
            (input: FinancialContextInput): void => { mutate(input, 'transactions', 0, { date: '2026-02-30' }); },
        ],
    ])('rejects %s fail-closed', (_name, apply) => {
        const input = fullInput();
        apply(input);
        expect(() => buildFinancialContext(input, { now: NOW, maxAgeMs: SEVEN_DAYS_MS })).toThrow(
            FinancialContextError,
        );
    });

    it.each([
        ['future asOf', { assets: { asOf: '2026-12-28T09:00:01+05:30', sources: [], items: [] } }],
        [
            'impossible asOf date',
            { assets: { asOf: '2026-02-30T09:00:00+05:30', sources: [], items: [] } },
        ],
        [
            'asOf without offset',
            { assets: { asOf: '2026-12-27T09:00:00', sources: [], items: [] } },
        ],
        ['unknown section', { crypto: { asOf: FRESH_AS_OF, sources: [], items: [] } }],
        [
            'duplicate source id',
            { assets: { asOf: FRESH_AS_OF, sources: [ledger, ledger], items: [] } },
        ],
    ])('rejects %s', (_name, input) => {
        expect(() =>
            buildFinancialContext(input as FinancialContextInput, {
                now: NOW,
                maxAgeMs: SEVEN_DAYS_MS,
            }),
        ).toThrow(FinancialContextError);
    });

    it('rejects a non-positive maxAgeMs and empty requiredSections', () => {
        expect(() => buildFinancialContext({}, { now: NOW, maxAgeMs: 0 })).toThrow(
            FinancialContextError,
        );
        expect(() =>
            buildFinancialContext({}, { now: NOW, maxAgeMs: SEVEN_DAYS_MS, requiredSections: [] }),
        ).toThrow(FinancialContextError);
    });

    it('builds an empty context with zero confidence instead of inventing data', () => {
        const context = buildFinancialContext({}, { now: NOW, maxAgeMs: SEVEN_DAYS_MS });
        expect(context.sections).toEqual([]);
        expect(context.missingData).toHaveLength(7);
        expect(context.evidence).toEqual([]);
        expect(context.confidence).toMatchObject({
            scoreBps: 0,
            completenessBps: 0,
            freshnessBps: 0,
        });
    });
});

function mutate(
    input: FinancialContextInput,
    section: keyof FinancialContextInput,
    itemIndex: number,
    patch: Record<string, unknown>,
): void {
    const items = input[section]?.items as unknown as Array<Record<string, unknown>> | undefined;
    const item = items?.[itemIndex];
    if (item !== undefined) {
        Object.assign(item, patch);
    }
}

describe('selectContextSections', () => {
    it('ranks by distinct matched terms, then canonical order, deterministically', () => {
        const context = buildFinancialContext(fullInput(), { now: NOW, maxAgeMs: SEVEN_DAYS_MS });
        const selection = selectContextSections(
            context,
            'What is my debt and retirement goal allocation?',
        );
        // goals matches retirement+goal (2); liabilities (debt) and allocation tie at 1,
        // liabilities first by canonical order.
        expect(selection.selected.map((entry) => [entry.kind, entry.score])).toEqual([
            ['goals', 2],
            ['liabilities', 1],
            ['allocation', 1],
        ]);
        expect(selection.selected[0]?.matchedTerms).toEqual(['goal', 'retirement']);
        expect(selection.missingMatched).toEqual([]);
        expect(
            selectContextSections(context, 'What is my debt and retirement goal allocation?'),
        ).toEqual(selection);
    });

    it('counts duplicate query terms once and matches a term in several sections', () => {
        const context = buildFinancialContext(fullInput(), { now: NOW, maxAgeMs: SEVEN_DAYS_MS });
        const debt = selectContextSections(context, ['debt', 'debt loan']);
        expect(debt.selected.map((entry) => [entry.kind, entry.score])).toEqual([
            ['liabilities', 2],
        ]);
        // "cash" is both an asset and a cashflow keyword; canonical order breaks the tie.
        const cash = selectContextSections(context, 'cash');
        expect(cash.selected.map((entry) => entry.kind)).toEqual(['assets', 'cashflows']);
    });

    it('reports queried-but-absent sections as missingMatched and selects nothing for empty queries', () => {
        const input = fullInput();
        const context = buildFinancialContext(
            { assets: input.assets },
            { now: NOW, maxAgeMs: SEVEN_DAYS_MS },
        );
        const selection = selectContextSections(context, 'loan emi and bank balance');
        expect(selection.selected.map((entry) => entry.kind)).toEqual(['assets']);
        expect(selection.missingMatched).toEqual(['liabilities']);

        expect(selectContextSections(context, '').selected).toEqual([]);
        expect(selectContextSections(context, 'unrelated words here').selected).toEqual([]);
        expect(selectContextSections(context, '').missingMatched).toEqual([]);
    });
});
