import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
    AI_ANOMALY_KINDS, AI_CONTEXT_SECTIONS, AI_EVIDENCE_KINDS, AI_PROVENANCE_KINDS,
    buildAiCommandCentreView,
} from './ai-command-centre.js';
import { parseAiResearchRecords } from './ai-research-records.js';

const emptyRecords = { version: 1, explanations: [], recommendations: [] };
const defaultSelection = { selectedProvider: 'muse', providers: {} };

function explanationFixture(overrides = {}) {
    return {
        id: 'explanation-1',
        createdAt: '2026-12-28T04:30:00.000Z',
        portfolioLabel: 'Household portfolio',
        asOf: '2026-12-28',
        deterministicSection: 'unused-by-view-builder',
        commentary: 'Cited [fact:fact-1].',
        citations: ['fact-1'],
        facts: [
            {
                id: 'fact-1', label: 'Invested', displayValue: '₹1,000', numericValues: [1000],
                sourceName: 'Investment ledger', asOf: '2026-12-28', freshness: 'actual',
            },
            {
                id: 'fact-2', label: 'Current value', displayValue: 'Unavailable',
                numericValues: [], sourceName: 'Investment ledger', asOf: '2026-12-28',
                freshness: 'unavailable',
            },
        ],
        assumptions: [{ id: 'assumption-1', text: 'No return assumed', sourceName: 'Owner' }],
        missingInformation: ['No valuation for one holding'],
        providerKind: 'local',
        modelId: 'local-stub',
        promptVersion: 'v1',
        advisoryOnly: true,
        ...overrides,
    };
}

describe('AI command centre view (Day 9 slice C)', () => {
    it('mirrors the Day 5 context sections, evidence kinds and provenance', async () => {
        const source = await readFile(
            new URL('../../packages/ai/src/financial-context.ts', import.meta.url), 'utf8',
        );
        expect(AI_CONTEXT_SECTIONS.map((section) => section.kind)).toEqual([
            'assets', 'liabilities', 'investments', 'transactions',
            'cashflows', 'goals', 'allocation',
        ]);
        for (const section of AI_CONTEXT_SECTIONS) {
            expect(source).toContain(`'${section.kind}'`);
        }
        expect(AI_EVIDENCE_KINDS.map((kind) => kind.kind))
            .toEqual(['fact', 'assumption', 'estimate']);
        for (const kind of [...AI_EVIDENCE_KINDS.map((entry) => entry.kind), ...AI_PROVENANCE_KINDS]) {
            expect(source).toContain(`'${kind}'`);
        }
        const anomalySource = await readFile(
            new URL('../../packages/ai/src/anomaly-report.ts', import.meta.url), 'utf8',
        );
        for (const kind of AI_ANOMALY_KINDS) {
            expect(anomalySource).toContain(`'${kind}'`);
        }
    });

    it('discloses paid providers gated off and never claims activation', () => {
        const view = buildAiCommandCentreView({
            records: emptyRecords, selection: defaultSelection, isPrivate: true,
        });
        expect(view.disclosure).toContain('Paid AI providers remain gated off');
        expect(view.disclosure).toContain('same-origin');
        expect(view.disclosure).toContain('loopback workforce context/workflows API');
        const muse = view.providers.find((row) => row.kind === 'muse');
        expect(muse.selected).toBe('Selected');
        expect(muse.gate).toBe('Paid activation off — gated');
        for (const row of view.providers.filter((entry) => entry.access === 'Hosted (paid)')) {
            expect(row.gate).toContain('gated');
            expect(row.detail).toContain('paid activation NOT approved');
        }
        const local = view.providers.find((row) => row.kind === 'local');
        expect(local.gate).toBe('No paid activation');
    });

    it('labels every context section missing instead of fabricating values', () => {
        const view = buildAiCommandCentreView({
            records: emptyRecords, selection: defaultSelection, isPrivate: true,
        });
        expect(view.contextSections).toHaveLength(7);
        for (const section of view.contextSections) {
            expect(section.status).toContain('Missing');
            expect(section.detail).toContain('never defaulted to zero or an estimate');
        }
        expect(view.missingData).toHaveLength(7);
        expect(view.confidence.label).toBe('Unavailable');
        expect(view.confidence.detail).toContain('none is invented');
        expect(view.confidence.detail).toContain('live');
        expect(view.latestExplanation).toBeNull();
    });

    it('derives labelled confidence and evidence separation from persisted records', () => {
        const records = {
            version: 1,
            explanations: [explanationFixture()],
            recommendations: [{
                id: 'recommendation-1', createdAt: '2026-12-28T04:30:00.000Z',
                expiresAt: '2027-01-28T04:30:00.000Z', title: 'Review allocation',
                action: 'review', rationale: 'Drift recorded', factIds: ['fact-1'],
                assumptions: ['No return assumed'], risks: ['Stale valuation'],
                status: 'draft', execution: 'none-advisory-only',
            }],
        };
        const view = buildAiCommandCentreView({
            records, selection: defaultSelection, isPrivate: true,
        });
        expect(view.confidence.label).toBe('Limited');
        expect(view.confidence.detail).toContain('1 cited fact(s) of 2 fact(s)');
        expect(view.confidence.detail).toContain('No numeric Day 5 confidence');
        expect(view.latestExplanation.facts[0].evidenceLabel).toBe('Fact');
        expect(view.latestExplanation.facts[0].cited).toBe(true);
        expect(view.latestExplanation.facts[1].cited).toBe(false);
        expect(view.latestExplanation.assumptions[0].evidenceLabel).toBe('Assumption');
        expect(view.missingData.at(-1)).toEqual({
            item: 'No valuation for one holding',
            source: 'Latest explanation 2026-12-28',
        });
        expect(view.recommendations[0].execution).toBe('none-advisory-only');
        expect(view.explanationCount).toBe(1);
    });

    it('does not read evidence in the sample workspace', () => {
        const view = buildAiCommandCentreView({
            records: { version: 1, explanations: [explanationFixture()], recommendations: [] },
            selection: defaultSelection, isPrivate: false,
        });
        expect(view.latestExplanation).toBeNull();
        expect(view.explanationCount).toBeNull();
        expect(view.recommendations).toEqual([]);
        expect(view.confidence.label).toBe('Unavailable');
        expect(view.missingData).toHaveLength(7);
    });

    it('fails closed on malformed records and selection', () => {
        expect(() => buildAiCommandCentreView({
            records: {}, selection: defaultSelection, isPrivate: true,
        })).toThrow(/explanations and recommendations/);
        expect(() => buildAiCommandCentreView({
            records: emptyRecords,
            selection: { selectedProvider: 'unknown-provider', providers: {} },
            isPrivate: true,
        })).toThrow(/fails closed/);
        expect(() => parseAiResearchRecords(emptyRecords)).not.toThrow();
    });

    it('mounts with distinct names, compact nav and no HTML sinks; live load is loopback-only', async () => {
        const source = await readFile(new URL('./ai-command-centre.js', import.meta.url), 'utf8');
        expect(source).not.toMatch(/innerHTML|insertAdjacentHTML|document\.write|XMLHttpRequest/);
        // The only fetch is the same-origin loopback workforce API.
        const fetchTargets = [...source.matchAll(/fetch\('([^']+)'/g)].map((match) => match[1]);
        expect(fetchTargets).toEqual(['/api/v1/workforce/workflows']);
        expect(source).toContain("'Load live context and workflows'");
        expect(source).toContain("section.id = 'ai-command-centre'");
        expect(source).toContain("'AI command centre'");
        expect(source).toContain("'Refresh AI command centre'");
        expect(source).toContain('research.after(section)');
        expect(source).toContain("'.nav-item[href=\"#research\"]'");
        // Compact nav label and 320px-safe wrapping without styles.css edits.
        expect(source).toContain("document.createTextNode(' AI command centre')");
        expect(source).toContain("section.style.overflowWrap = 'anywhere'");
        expect(source).toContain("td.style.whiteSpace = 'normal'");
        const ids = [...source.matchAll(/\.id = '([^']+)'/g)].map((match) => match[1]);
        expect(new Set(ids).size).toBe(ids.length);
    });
});
