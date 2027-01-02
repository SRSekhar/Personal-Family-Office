import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
    MAX_SCREEN_CRITERIA,
    MAX_SCREEN_INSTRUMENTS,
    SCREEN_METRICS,
    SCREEN_METRIC_LABELS,
    explainScreenForInstruments,
} from '@pfo/research';
import {
    MAX_RESEARCH_SCREEN_CRITERIA,
    MAX_RESEARCH_SCREEN_INSTRUMENTS,
    RESEARCH_SCREENING_COPY,
    RESEARCH_SCREENING_ENDPOINT,
    RESEARCH_SCREENING_METRICS,
    RESEARCH_SCREENING_UNSUPPORTED,
    RESEARCH_SCREENING_WORKSPACE_CSS,
    adaptOwnRecordedHoldings,
    buildOwnDataScreenRequest,
    buildResearchScreenRequest,
    formatScreenValuePair,
    mountResearchScreeningWorkspace,
    researchScreenReportView,
    runResearchScreen,
    toCanonicalTimestamp,
} from './research-screening-workspace.js';

// WP30-13 W1b: the screening workspace is a form + renderer over the
// existing explainability route. These tests pin the wiring-spec
// contracts: no default criteria/threshold/universe, missing is
// distinct from zero and from fail, caller order is preserved with
// no verdict vocabulary, limitations travel with results, the batch
// is all-or-nothing, and unsupported pledge/governance criteria are
// unavailable with a reason. Numbers shown must equal a direct
// package call on the echoed input.

const AS_OF = '2026-12-31T00:00:00.000Z';
const SOURCE_AT = '2026-12-30T00:00:00.000Z';

function form(overrides = {}) {
    return {
        criteriaSetId: 'owner-screen',
        criteriaVersion: '1',
        criteria: [
            { id: 'leverage', metric: 'debt-to-equity', operator: 'at-most', threshold: '0.5' },
            { id: 'roe', metric: 'return-on-equity', operator: 'at-least', threshold: '0.15' },
        ],
        instruments: [
            {
                instrumentId: 'synthetic-1',
                name: 'Synthetic One',
                asOf: AS_OF,
                sourceName: 'Owner filing notes',
                sourceTimestamp: SOURCE_AT,
                sourceReference: 'notes p.1',
                financials: {
                    totalDebtPaise: '100000',
                    equityPaise: '500000',
                    netProfitPaise: '100000',
                },
                metricSources: [],
            },
        ],
        ...overrides,
    };
}

function builtBody(overrides) {
    const built = buildResearchScreenRequest(form(overrides));
    expect(built.ok).toBe(true);
    return built.body;
}

describe('metric and cap parity with @pfo/research', () => {
    it('offers exactly the supported metrics with the package labels', () => {
        expect(RESEARCH_SCREENING_METRICS.map((metric) => metric.id)).toEqual([...SCREEN_METRICS]);
        for (const metric of RESEARCH_SCREENING_METRICS) {
            expect(metric.label).toBe(SCREEN_METRIC_LABELS[metric.id]);
        }
    });

    it('mirrors the package caps', () => {
        expect(MAX_RESEARCH_SCREEN_CRITERIA).toBe(MAX_SCREEN_CRITERIA);
        expect(MAX_RESEARCH_SCREEN_INSTRUMENTS).toBe(MAX_SCREEN_INSTRUMENTS);
    });

    it('shows pledge and governance as unavailable with a reason, never selectable', () => {
        expect(RESEARCH_SCREENING_UNSUPPORTED.map((entry) => entry.id)).toEqual([
            'promoter-pledge',
            'governance',
        ]);
        for (const entry of RESEARCH_SCREENING_UNSUPPORTED) {
            expect(entry.reason).toMatch(/no .* field/);
            expect(entry.reason).toMatch(/refused rather than estimated/);
            expect(RESEARCH_SCREENING_METRICS.map((metric) => metric.id)).not.toContain(entry.id);
        }
        const built = buildResearchScreenRequest(
            form({
                criteria: [
                    {
                        id: 'pledge',
                        metric: 'promoter-pledge',
                        operator: 'at-most',
                        threshold: '0.1',
                    },
                ],
            }),
        );
        expect(built.ok).toBe(false);
        expect(built.errors.join(' ')).toMatch(/refused rather than estimated/);
    });
});

describe('buildResearchScreenRequest', () => {
    it('builds the exact API body from owner-entered values only', () => {
        expect(builtBody()).toEqual({
            criteriaSet: {
                id: 'owner-screen',
                version: 1,
                criteria: [
                    {
                        id: 'leverage',
                        metric: 'debt-to-equity',
                        operator: 'at-most',
                        threshold: 0.5,
                    },
                    {
                        id: 'roe',
                        metric: 'return-on-equity',
                        operator: 'at-least',
                        threshold: 0.15,
                    },
                ],
            },
            instruments: [
                {
                    instrumentId: 'synthetic-1',
                    name: 'Synthetic One',
                    asOf: AS_OF,
                    source: {
                        sourceName: 'Owner filing notes',
                        sourceTimestamp: SOURCE_AT,
                        sourceReference: 'notes p.1',
                    },
                    financials: {
                        totalDebtPaise: 100000,
                        equityPaise: 500000,
                        netProfitPaise: 100000,
                    },
                },
            ],
        });
    });

    it('refuses an empty form with named problems and no defaults filled in', () => {
        const built = buildResearchScreenRequest({
            criteriaSetId: '',
            criteriaVersion: '',
            criteria: [],
            instruments: [],
        });
        expect(built.ok).toBe(false);
        const joined = built.errors.join(' ');
        expect(joined).toMatch(/Criteria set name is required/);
        expect(joined).toMatch(/version must be a positive whole number you choose/);
        expect(joined).toMatch(/no default criteria set is supplied/);
        expect(joined).toMatch(/no instrument list is supplied/);
    });

    it('a blank threshold is a named error, never a default', () => {
        const built = buildResearchScreenRequest(
            form({
                criteria: [
                    { id: 'roe', metric: 'return-on-equity', operator: 'at-least', threshold: '' },
                ],
            }),
        );
        expect(built.ok).toBe(false);
        expect(built.errors.join(' ')).toMatch(/no default threshold is supplied/);
    });

    it('blank financial input stays missing while an entered 0 stays an explicit zero', () => {
        const body = builtBody({
            instruments: [
                {
                    instrumentId: 'synthetic-zero',
                    name: '',
                    asOf: AS_OF,
                    sourceName: 'Owner notes',
                    sourceTimestamp: SOURCE_AT,
                    sourceReference: '',
                    financials: { totalDebtPaise: '0', equityPaise: '500000', cashPaise: '' },
                    metricSources: [],
                },
            ],
        });
        expect(body.instruments[0].financials).toEqual({
            totalDebtPaise: 0,
            equityPaise: 500000,
        });
        expect(body.instruments[0]).not.toHaveProperty('name');
        expect(body.instruments[0].source).not.toHaveProperty('sourceReference');
    });

    it('parses series lines and refuses malformed lines by name', () => {
        const body = builtBody({
            instruments: [
                {
                    instrumentId: 'synthetic-series',
                    asOf: AS_OF,
                    sourceName: 'Owner notes',
                    sourceTimestamp: SOURCE_AT,
                    financials: {
                        revenueSeries: 'FY25, 100\nFY26, 121',
                        revenueSeriesYears: '1',
                    },
                    metricSources: [],
                },
            ],
        });
        expect(body.instruments[0].financials.revenueSeries).toEqual([
            { period: 'FY25', value: 100 },
            { period: 'FY26', value: 121 },
        ]);
        const bad = buildResearchScreenRequest(
            form({
                instruments: [
                    {
                        instrumentId: 'synthetic-bad',
                        asOf: AS_OF,
                        sourceName: 'Owner notes',
                        sourceTimestamp: SOURCE_AT,
                        financials: { revenueSeries: 'FY26 without a value' },
                        metricSources: [],
                    },
                ],
            }),
        );
        expect(bad.ok).toBe(false);
        expect(bad.errors.join(' ')).toMatch(/each line must be "period, value"/);
    });

    it('passes a per-metric source override through verbatim and refuses a partial one', () => {
        const body = builtBody({
            instruments: [
                {
                    instrumentId: 'synthetic-override',
                    asOf: AS_OF,
                    sourceName: 'Filing',
                    sourceTimestamp: SOURCE_AT,
                    financials: { marketPricePaise: '1000', earningsPerSharePaise: '100' },
                    metricSources: [
                        {
                            metric: 'price-to-earnings',
                            sourceName: 'Owner price note',
                            sourceTimestamp: '2026-12-31T00:00:00.000Z',
                            sourceReference: '',
                        },
                        { metric: '', sourceName: '', sourceTimestamp: '', sourceReference: '' },
                    ],
                },
            ],
        });
        expect(body.instruments[0].metricSources).toEqual({
            'price-to-earnings': {
                sourceName: 'Owner price note',
                sourceTimestamp: '2026-12-31T00:00:00.000Z',
            },
        });
        const partial = buildResearchScreenRequest(
            form({
                instruments: [
                    {
                        instrumentId: 'synthetic-partial',
                        asOf: AS_OF,
                        sourceName: 'Filing',
                        sourceTimestamp: SOURCE_AT,
                        financials: {},
                        metricSources: [
                            {
                                metric: 'price-to-earnings',
                                sourceName: '',
                                sourceTimestamp: '',
                                sourceReference: '',
                            },
                        ],
                    },
                ],
            }),
        );
        expect(partial.ok).toBe(false);
        expect(partial.errors.join(' ')).toMatch(/source override for price-to-earnings/);
    });

    it('enforces the criteria and instrument caps before sending', () => {
        const manyCriteria = Array.from({ length: MAX_SCREEN_CRITERIA + 1 }, (_, index) => ({
            id: `c${String(index)}`,
            metric: 'return-on-equity',
            operator: 'at-least',
            threshold: '0',
        }));
        const criteriaBuilt = buildResearchScreenRequest(form({ criteria: manyCriteria }));
        expect(criteriaBuilt.ok).toBe(false);
        expect(criteriaBuilt.errors.join(' ')).toMatch(/At most 50 criteria/);
        const manyInstruments = Array.from({ length: MAX_SCREEN_INSTRUMENTS + 1 }, (_, index) => ({
            instrumentId: `synthetic-${String(index)}`,
            asOf: AS_OF,
            sourceName: 'Owner notes',
            sourceTimestamp: SOURCE_AT,
            financials: {},
            metricSources: [],
        }));
        const instrumentsBuilt = buildResearchScreenRequest(form({ instruments: manyInstruments }));
        expect(instrumentsBuilt.ok).toBe(false);
        expect(instrumentsBuilt.errors.join(' ')).toMatch(/At most 100 instruments/);
    });

    it('rejects unknown financial inputs instead of smuggling them to the API', () => {
        const built = buildResearchScreenRequest(
            form({
                instruments: [
                    {
                        instrumentId: 'synthetic-smuggle',
                        asOf: AS_OF,
                        sourceName: 'Owner notes',
                        sourceTimestamp: SOURCE_AT,
                        financials: { promoterPledgePercent: '5' },
                        metricSources: [],
                    },
                ],
            }),
        );
        expect(built.ok).toBe(false);
        expect(built.errors.join(' ')).toMatch(/promoterPledgePercent.*not part of/);
    });

    it('never defaults a timestamp to now', () => {
        expect(toCanonicalTimestamp('')).toBe('');
        expect(toCanonicalTimestamp(AS_OF)).toBe(AS_OF);
        const built = buildResearchScreenRequest(
            form({
                instruments: [
                    {
                        instrumentId: 'synthetic-undated',
                        asOf: '',
                        sourceName: 'Owner notes',
                        sourceTimestamp: '',
                        financials: {},
                        metricSources: [],
                    },
                ],
            }),
        );
        expect(built.ok).toBe(false);
        expect(built.errors.join(' ')).toMatch(/as-of timestamp is required/);
        expect(built.errors.join(' ')).toMatch(/source timestamp is required/);
    });

    it('refuses impossible timestamps instead of rolling them over to another day', () => {
        // `new Date('2027-02-30T10:00')` silently becomes 2 March;
        // a provenance timestamp must never move like that.
        for (const impossible of [
            '2027-02-30T10:00',
            '2027-02-29T10:00:00.000Z',
            '2026-04-31T10:00',
            '2026-13-01T10:00',
            '2026-12-31T24:00',
            '2026-12-31T10:60',
            '2026-12-31',
            '31 Dec 2026 10:00',
            'not-a-date',
        ]) {
            expect(toCanonicalTimestamp(impossible)).toBe(impossible);
        }
        // Real dates still convert: leap day, local wall time, offset.
        expect(toCanonicalTimestamp('2028-02-29T10:00:00.000Z')).toBe('2028-02-29T10:00:00.000Z');
        expect(toCanonicalTimestamp('2026-12-31T10:00')).toBe(
            new Date(2026, 11, 31, 10, 0).toISOString(),
        );
        expect(toCanonicalTimestamp('2026-12-31T10:00:00+05:30')).toBe('2026-12-31T04:30:00.000Z');
        const built = buildResearchScreenRequest(
            form({
                instruments: [
                    {
                        instrumentId: 'synthetic-impossible-date',
                        asOf: '2027-02-30T10:00',
                        sourceName: 'Owner notes',
                        sourceTimestamp: '2027-02-29T10:00',
                        financials: {},
                        metricSources: [],
                    },
                ],
            }),
        );
        expect(built.ok).toBe(false);
        expect(built.errors.join(' ')).toMatch(/as-of timestamp must be a valid date and time/);
        expect(built.errors.join(' ')).toMatch(/source timestamp must be a valid date and time/);
    });

    it('refuses a duplicate per-metric source override instead of overwriting the first', () => {
        const built = buildResearchScreenRequest(
            form({
                instruments: [
                    {
                        instrumentId: 'synthetic-duplicate-override',
                        asOf: AS_OF,
                        sourceName: 'Filing',
                        sourceTimestamp: SOURCE_AT,
                        financials: { marketPricePaise: '1000' },
                        metricSources: [
                            {
                                metric: 'price-to-earnings',
                                sourceName: 'First price note',
                                sourceTimestamp: SOURCE_AT,
                                sourceReference: '',
                            },
                            {
                                metric: 'price-to-earnings',
                                sourceName: 'Second price note',
                                sourceTimestamp: AS_OF,
                                sourceReference: '',
                            },
                        ],
                    },
                ],
            }),
        );
        expect(built.ok).toBe(false);
        expect(built.errors.join(' ')).toMatch(
            /per-metric source override for "price-to-earnings" is duplicated/,
        );
    });
});

describe('results view model over a direct package call', () => {
    it('pass, fail and missing rows are distinct and equal the package report', () => {
        const body = builtBody({
            criteria: [
                { id: 'leverage', metric: 'debt-to-equity', operator: 'at-most', threshold: '0.5' },
                { id: 'roe', metric: 'return-on-equity', operator: 'at-least', threshold: '0.25' },
                {
                    id: 'growth',
                    metric: 'revenue-growth-cagr',
                    operator: 'at-least',
                    threshold: '0.1',
                },
            ],
        });
        const [report] = explainScreenForInstruments(body.criteriaSet, body.instruments);
        const view = researchScreenReportView(report);
        expect(view.outcome).toBe('criteria-not-met');
        expect(view.outcomeLabel).toBe('Criteria not met');
        expect(view.criteriaVersion).toBe(1);
        expect(view.rows.map((row) => row.status)).toEqual(['pass', 'fail', 'missing']);
        expect(view.rows.map((row) => row.statusLabel)).toEqual([
            'Pass',
            'Fail',
            'Missing — not evaluated',
        ]);
        expect(view.rows[0].actualText).toBe('0.2');
        expect(view.rows[1].actualText).toBe('0.2');
        // Missing renders as missing text, never 0, with inputs named.
        expect(view.rows[2].actualText).toBe('Missing — cannot compute');
        expect(view.rows[2].missingInputs).toEqual(['revenueSeries', 'revenueSeriesYears']);
        expect(view.rows[2].unavailableReason).toMatch(/not supplied/);
        for (const [index, row] of view.rows.entries()) {
            expect(row.explanation).toBe(report.criteria[index].explanation);
            expect(row.sourceText).toContain('Owner filing notes');
            expect(row.sourceText).toContain(SOURCE_AT);
        }
        expect(view.limitations).toEqual([...report.limitations]);
        expect(view.limitations.join(' ')).toMatch(/not a recommendation/);
        expect(view.limitations.join(' ')).toMatch(/all-or-nothing/);
    });

    it('an explicit zero actual renders as 0 and passes, distinct from missing', () => {
        const body = builtBody({
            criteria: [
                { id: 'leverage', metric: 'debt-to-equity', operator: 'at-most', threshold: '0.5' },
            ],
            instruments: [
                {
                    instrumentId: 'synthetic-zero-debt',
                    asOf: AS_OF,
                    sourceName: 'Owner notes',
                    sourceTimestamp: SOURCE_AT,
                    financials: { totalDebtPaise: '0', equityPaise: '500000' },
                    metricSources: [],
                },
                {
                    instrumentId: 'synthetic-unknown-debt',
                    asOf: AS_OF,
                    sourceName: 'Owner notes',
                    sourceTimestamp: SOURCE_AT,
                    financials: { equityPaise: '500000' },
                    metricSources: [],
                },
            ],
        });
        const views = explainScreenForInstruments(body.criteriaSet, body.instruments).map(
            (report) => researchScreenReportView(report),
        );
        // Caller order preserved, never reordered by outcome.
        expect(views.map((view) => view.instrumentId)).toEqual([
            'synthetic-zero-debt',
            'synthetic-unknown-debt',
        ]);
        expect(views[0].rows[0].status).toBe('pass');
        expect(views[0].rows[0].actualText).toBe('0');
        expect(views[1].rows[0].status).toBe('missing');
        expect(views[1].rows[0].actualText).toBe('Missing — cannot compute');
        expect(views[1].outcome).toBe('incomplete-missing-data');
    });

    it('a zero denominator is missing with a reason, not zero and not fail', () => {
        const body = builtBody({
            criteria: [
                { id: 'leverage', metric: 'debt-to-equity', operator: 'at-most', threshold: '0.5' },
            ],
            instruments: [
                {
                    instrumentId: 'synthetic-zero-equity',
                    asOf: AS_OF,
                    sourceName: 'Owner notes',
                    sourceTimestamp: SOURCE_AT,
                    financials: { totalDebtPaise: '100000', equityPaise: '0' },
                    metricSources: [],
                },
            ],
        });
        const [report] = explainScreenForInstruments(body.criteriaSet, body.instruments);
        const view = researchScreenReportView(report);
        expect(view.rows[0].status).toBe('missing');
        expect(view.rows[0].actualText).toBe('Missing — cannot compute');
        expect(view.rows[0].unavailableReason).toMatch(/equityPaise is zero/);
    });

    it('flipping the owner version and threshold changes the outcome and shows the version', () => {
        const v1 = builtBody();
        const v2 = builtBody({
            criteriaVersion: '2',
            criteria: [
                { id: 'leverage', metric: 'debt-to-equity', operator: 'at-most', threshold: '0.1' },
            ],
        });
        const view1 = researchScreenReportView(
            explainScreenForInstruments(v1.criteriaSet, v1.instruments)[0],
        );
        const view2 = researchScreenReportView(
            explainScreenForInstruments(v2.criteriaSet, v2.instruments)[0],
        );
        expect(view1.outcome).toBe('all-criteria-pass');
        expect(view1.criteriaVersion).toBe(1);
        expect(view2.outcome).toBe('criteria-not-met');
        expect(view2.criteriaVersion).toBe(2);
    });

    it('near-threshold values never render as equal when they differ', () => {
        expect(formatScreenValuePair(0.2, 0.2000001)).toEqual({
            actualText: '0.2',
            thresholdText: '0.2000001',
        });
        expect(formatScreenValuePair(0.2, 0.2)).toEqual({
            actualText: '0.2',
            thresholdText: '0.2',
        });
    });
});

describe('runResearchScreen', () => {
    it('posts the exact body to the existing route and maps reports in order', async () => {
        const body = builtBody();
        const reports = explainScreenForInstruments(body.criteriaSet, body.instruments);
        const calls = [];
        const views = await runResearchScreen(body, async (url, options) => {
            calls.push([url, options]);
            return {
                ok: true,
                status: 200,
                json: async () => ({ screenReports: reports, advisoryOnly: true }),
            };
        });
        expect(calls).toHaveLength(1);
        expect(calls[0][0]).toBe(RESEARCH_SCREENING_ENDPOINT);
        expect(calls[0][1].method).toBe('POST');
        expect(JSON.parse(calls[0][1].body)).toEqual(body);
        expect(views.map((view) => view.instrumentId)).toEqual(['synthetic-1']);
    });

    it('a refused batch surfaces the server reason and the all-or-nothing honesty', async () => {
        await expect(
            runResearchScreen(builtBody(), async () => ({
                ok: false,
                status: 400,
                json: async () => ({
                    error: 'Screen instrument source sourceTimestamp is after the screen asOf.',
                }),
            })),
        ).rejects.toThrow(/after the screen asOf.*all-or-nothing.*no partial results/s);
    });

    it('refuses a response without the advisory report shape', async () => {
        await expect(
            runResearchScreen(builtBody(), async () => ({
                ok: true,
                status: 200,
                json: async () => ({ screenReports: [] }),
            })),
        ).rejects.toThrow(/advisory report shape/);
    });
});

describe('own recorded holdings adapter (N7-A, D-N7 A session criteria)', () => {
    const holding = (overrides = {}) => ({
        id: 'holding-1',
        memberId: 'member-1',
        assetClass: 'equity',
        description: 'Synthetic recorded holding',
        valueMinorUnits: 123456,
        ownershipBasis: 'actual',
        valuationBasis: 'manual-estimate',
        valuationSource: 'Owner statement note',
        asOf: AS_OF,
        recordedAt: AS_OF,
        ...overrides,
    });

    it('maps a recorded holding verbatim and invents no statement figure', () => {
        const adapted = adaptOwnRecordedHoldings([holding()], { now: '2027-01-10T00:00:00.000Z' });
        expect(adapted.ok).toBe(true);
        expect(adapted.instruments).toEqual([
            {
                instrumentId: 'holding-1',
                name: 'Synthetic recorded holding',
                asOf: AS_OF,
                source: {
                    sourceName: 'Owner statement note',
                    sourceTimestamp: AS_OF,
                    sourceReference:
                        'recorded holding holding-1; member member-1; ' +
                        'ownership basis actual; basis manual-estimate; ' +
                        `asset class equity; recorded ${AS_OF}`,
                },
                financials: {},
            },
        ]);
        expect(adapted.rows[0]).toMatchObject({
            memberId: 'member-1',
            ownershipBasis: 'actual',
            recordedValuePaise: 123456,
            valuationBasis: 'manual-estimate',
            untrusted: false,
            ageDays: 10,
            statementMetricsRecorded: false,
        });
        // The recorded value is never smuggled into a statement field.
        expect(Object.values(adapted.instruments[0].financials)).not.toContain(123456);
    });

    it('explicit recorded zero, missing value and missing metric stay distinct', () => {
        const adapted = adaptOwnRecordedHoldings([
            holding({ id: 'zero', valueMinorUnits: 0 }),
            holding({ id: 'missing-value', valueMinorUnits: null }),
        ]);
        expect(adapted.ok).toBe(true);
        expect(adapted.rows[0].recordedValuePaise).toBe(0);
        expect(adapted.rows[0].recordedValueText).toMatch(/explicit recorded zero/);
        expect(adapted.rows[1].recordedValuePaise).toBeNull();
        expect(adapted.rows[1].recordedValueText).toMatch(/missing, not zero/);
        const built = buildOwnDataScreenRequest(form(), [
            holding({ id: 'zero', valueMinorUnits: 0 }),
            holding({ id: 'missing-value', valueMinorUnits: null }),
        ]);
        expect(built.ok).toBe(true);
        const views = explainScreenForInstruments(
            built.body.criteriaSet,
            built.body.instruments,
        ).map((report) => researchScreenReportView(report));
        // Recorded order preserved; every metric missing, never fail, never 0.
        expect(views.map((view) => view.instrumentId)).toEqual(['zero', 'missing-value']);
        for (const view of views) {
            expect(view.outcome).toBe('incomplete-missing-data');
            expect(view.counts).toEqual({ pass: 0, fail: 0, missing: 2, total: 2 });
            for (const row of view.rows) {
                expect(row.status).toBe('missing');
                expect(row.actualText).toBe('Missing — cannot compute');
                expect(row.missingInputs.length).toBeGreaterThan(0);
                expect(row.sourceText).toContain('Owner statement note');
                expect(row.sourceText).toContain(AS_OF);
            }
            expect(view.limitations.join(' ')).toMatch(/not a recommendation/);
        }
        expect(JSON.stringify(views)).not.toMatch(/"rank"|"recommendation"|"score"/);
    });

    it('labels demo and fixture holdings untrusted and refuses an unknown basis', () => {
        const adapted = adaptOwnRecordedHoldings([
            holding({ id: 'demo-1', valuationBasis: 'demo' }),
            holding({ id: 'fixture-1', valuationBasis: 'fixture' }),
        ]);
        expect(adapted.ok).toBe(true);
        expect(adapted.rows.map((row) => row.untrusted)).toEqual([true, true]);
        expect(adapted.rows[0].basisLabel).toMatch(/untrusted/);
        const refused = adaptOwnRecordedHoldings([holding({ valuationBasis: 'guessed' })]);
        expect(refused.ok).toBe(false);
        expect(refused.errors.join(' ')).toMatch(/refused rather than relabelled/);
        expect(refused.instruments).toEqual([]);
        expect(refused.rows).toEqual([]);
    });

    it('refuses empty, duplicate, sub-paise, undated and over-cap batches by name', () => {
        expect(adaptOwnRecordedHoldings([]).errors.join(' ')).toMatch(/not zero holdings screened/);
        expect(adaptOwnRecordedHoldings(undefined).ok).toBe(false);
        const duplicate = adaptOwnRecordedHoldings([holding(), holding()]);
        expect(duplicate.ok).toBe(false);
        expect(duplicate.errors.join(' ')).toMatch(/duplicated/);
        const subPaise = adaptOwnRecordedHoldings([holding({ valueMinorUnits: 100.5 })]);
        expect(subPaise.ok).toBe(false);
        expect(subPaise.errors.join(' ')).toMatch(/sub-paise values are refused/);
        const undated = adaptOwnRecordedHoldings([holding({ asOf: '2026-12-31' })]);
        expect(undated.ok).toBe(false);
        expect(undated.errors.join(' ')).toMatch(/never defaulted to now/);
        const many = Array.from({ length: MAX_SCREEN_INSTRUMENTS + 1 }, (_, index) =>
            holding({ id: `holding-${String(index)}` }),
        );
        const capped = adaptOwnRecordedHoldings(many);
        expect(capped.ok).toBe(false);
        expect(capped.errors.join(' ')).toMatch(/none were dropped to fit/);
    });

    it('own-data request reuses session criteria validation with no defaults', () => {
        const built = buildOwnDataScreenRequest(
            form({ criteriaSetId: '', criteriaVersion: '', criteria: [] }),
            [holding()],
        );
        expect(built.ok).toBe(false);
        const joined = built.errors.join(' ');
        expect(joined).toMatch(/Criteria set name is required/);
        expect(joined).toMatch(/no default criteria set is supplied/);
        expect(RESEARCH_SCREENING_COPY.sessionCriteria).toMatch(/not saved/);
        expect(RESEARCH_SCREENING_COPY.ownDataMissing).toMatch(/missing is not zero/);
        expect(RESEARCH_SCREENING_COPY.ownData).toMatch(/Nothing is fetched/);
    });

    it('carries member and ownership basis verbatim and refuses unknown ownership', () => {
        const adapted = adaptOwnRecordedHoldings([
            holding({ memberId: 'member-9', ownershipBasis: 'beneficial' }),
        ]);
        expect(adapted.ok).toBe(true);
        expect(adapted.rows[0].memberId).toBe('member-9');
        expect(adapted.rows[0].ownershipBasis).toBe('beneficial');
        expect(adapted.instruments[0].source.sourceReference).toContain('member member-9');
        expect(adapted.instruments[0].source.sourceReference).toContain(
            'ownership basis beneficial',
        );
        const unknown = adaptOwnRecordedHoldings([holding({ ownershipBasis: 'guessed' })]);
        expect(unknown.ok).toBe(false);
        expect(unknown.errors.join(' ')).toMatch(/ownership basis "guessed"/);
        expect(unknown.instruments).toEqual([]);
        expect(unknown.rows).toEqual([]);
        const noMember = adaptOwnRecordedHoldings([holding({ memberId: '' })]);
        expect(noMember.ok).toBe(false);
        expect(noMember.errors.join(' ')).toMatch(/recorded member id is required/);
        expect(noMember.instruments).toEqual([]);
        expect(noMember.rows).toEqual([]);
    });

    it('future-dated as-of is labelled and refused; invalid now is flagged', () => {
        const future = adaptOwnRecordedHoldings([holding({ asOf: '2027-01-11T00:00:00.000Z' })], {
            now: '2027-01-10T00:00:00.000Z',
        });
        expect(future.ok).toBe(false);
        expect(future.errors.join(' ')).toMatch(/future-dated/);
        expect(future.instruments).toEqual([]);
        expect(future.rows).toEqual([]);
        const built = buildOwnDataScreenRequest(
            form(),
            [holding({ asOf: '2027-01-11T00:00:00.000Z' })],
            { now: '2027-01-10T00:00:00.000Z' },
        );
        expect(built.ok).toBe(false);
        expect(built.errors.join(' ')).toMatch(/future-dated/);
        for (const badNow of ['not-a-timestamp', '2027-01-10', 12345, null]) {
            const invalid = adaptOwnRecordedHoldings([holding()], { now: badNow });
            expect(invalid.ok).toBe(false);
            expect(invalid.errors.join(' ')).toMatch(/"now" timestamp is invalid/);
            expect(invalid.instruments).toEqual([]);
            expect(invalid.rows).toEqual([]);
        }
    });

    it('an invalid batch returns no rows and no instruments (all-or-nothing)', () => {
        const mixed = adaptOwnRecordedHoldings([
            holding({ id: 'good' }),
            holding({ id: 'bad', valueMinorUnits: 1.5 }),
        ]);
        expect(mixed.ok).toBe(false);
        expect(mixed.instruments).toEqual([]);
        expect(mixed.rows).toEqual([]);
        const duplicate = adaptOwnRecordedHoldings([holding(), holding()]);
        expect(duplicate.rows).toEqual([]);
        const many = Array.from({ length: MAX_SCREEN_INSTRUMENTS + 1 }, (_, index) =>
            holding({ id: `holding-${String(index)}` }),
        );
        expect(adaptOwnRecordedHoldings(many).rows).toEqual([]);
    });
});

// Minimal DOM stand-in for the behavioural mount test: just the
// surface mountResearchScreeningWorkspace uses (append, dataset,
// querySelector(All) for data-* selectors, listeners, hidden).
class FakeElement {
    constructor(tag) {
        this.tagName = tag.toUpperCase();
        this.children = [];
        this.parent = null;
        this.className = '';
        this.dataset = {};
        this.attributes = {};
        this.listeners = {};
        this.ownText = '';
        this.hidden = false;
        this.disabled = false;
        this.classList = { add: () => {} };
        this.focused = false;
        this._value = undefined;
    }

    append(...nodes) {
        for (const node of nodes) {
            node.parent = this;
            this.children.push(node);
        }
    }

    replaceChildren(...nodes) {
        this.children = [];
        this.ownText = '';
        this.append(...nodes);
    }

    remove() {
        if (this.parent) {
            this.parent.children = this.parent.children.filter((child) => child !== this);
            this.parent = null;
        }
    }

    setAttribute(name, value) {
        this.attributes[name] = value;
    }

    addEventListener(type, listener) {
        (this.listeners[type] ??= []).push(listener);
    }

    async dispatch(type) {
        for (const listener of this.listeners[type] ?? []) await listener();
    }

    focus() {
        this.focused = true;
    }

    set textContent(value) {
        this.ownText = value;
        this.children = [];
    }

    get textContent() {
        return this.ownText + this.children.map((child) => child.textContent).join('');
    }

    set value(next) {
        this._value = next;
    }

    get value() {
        if (this._value !== undefined) return this._value;
        if (this.tagName === 'SELECT') {
            const first = this.children.find((child) => child.tagName === 'OPTION');
            return first ? first.value : '';
        }
        return '';
    }

    descendants() {
        return this.children.flatMap((child) => [child, ...child.descendants()]);
    }

    matches(selector) {
        const match = /^\[data-([a-z-]+)(?:="([^"]*)")?\]$/.exec(selector);
        if (!match) throw new Error(`unsupported selector ${selector}`);
        const key = match[1].replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
        return match[2] === undefined ? key in this.dataset : this.dataset[key] === match[2];
    }

    querySelectorAll(selector) {
        return this.descendants().filter((node) => node.matches(selector));
    }

    querySelector(selector) {
        return this.querySelectorAll(selector)[0] ?? null;
    }
}

describe('mounted workspace own-data mode (behavioural)', () => {
    it('runs own mode with empty financials and clears results/status on mode switch', async () => {
        const sentBodies = [];
        const fetchImpl = async (url, init) => {
            expect(url).toBe(RESEARCH_SCREENING_ENDPOINT);
            const body = JSON.parse(init.body);
            sentBodies.push(body);
            return {
                ok: true,
                status: 200,
                json: async () => ({
                    advisoryOnly: true,
                    screenReports: explainScreenForInstruments(body.criteriaSet, body.instruments),
                }),
            };
        };
        const previousDocument = globalThis.document;
        globalThis.document = {
            createElement: (tag) => new FakeElement(tag),
            querySelector: () => null,
        };
        try {
            const root = new FakeElement('div');
            const mounted = mountResearchScreeningWorkspace(root, {
                fetchImpl,
                ownHoldings: [
                    {
                        id: 'holding-1',
                        memberId: 'member-1',
                        assetClass: 'equity',
                        description: 'Synthetic recorded holding',
                        valueMinorUnits: 123456,
                        ownershipBasis: 'actual',
                        valuationBasis: 'manual-estimate',
                        valuationSource: 'Owner statement note',
                        asOf: AS_OF,
                        recordedAt: AS_OF,
                    },
                ],
                now: '2027-01-10T00:00:00.000Z',
            });
            const all = () => root.descendants();
            const byText = (tag, text) =>
                all().find((node) => node.tagName === tag && node.textContent === text);
            const dataSource = all().find(
                (node) =>
                    node.tagName === 'SELECT' &&
                    node.children.some((option) => option.value === 'own-recorded'),
            );
            const ownPanel = all().find(
                (node) =>
                    node.tagName === 'FIELDSET' &&
                    node.children[0]?.textContent === 'Your recorded holdings',
            );
            const instrumentsPanel = all().find(
                (node) =>
                    node.tagName === 'FIELDSET' &&
                    node.children[0]?.textContent === 'Instruments and your figures',
            );
            const results = all().find(
                (node) => node.attributes['aria-label'] === 'Screening results',
            );
            const status = all().find((node) => node.attributes['aria-live'] === 'polite');
            const runButton = byText('BUTTON', 'Explain screen');
            expect(mounted.readDataSource()).toBe('caller-supplied');
            expect(ownPanel.hidden).toBe(true);
            expect(ownPanel.textContent).toContain('member-1');
            expect(ownPanel.textContent).toContain('actual');

            // Session criteria, filled once and reused across modes.
            const inputs = all().filter((node) => node.tagName === 'INPUT');
            inputs.find((node) => node.placeholder?.includes('criteria set')).value =
                'owner-screen';
            inputs.find((node) => node.placeholder?.includes('version number')).value = '1';
            const criterion = root.querySelector('[data-criterion-row]');
            criterion.querySelector('[data-field="id"]').value = 'leverage';
            criterion.querySelector('[data-field="metric"]').value = 'debt-to-equity';
            criterion.querySelector('[data-field="operator"]').value = 'at-most';
            criterion.querySelector('[data-field="threshold"]').value = '0.5';

            // Caller mode with blank instrument fields: refused locally,
            // results and status populated...
            await runButton.dispatch('click');
            expect(sentBodies).toEqual([]);
            expect(results.textContent).toContain('Not sent');
            expect(status.textContent).not.toBe('');

            // ...and switching to own mode clears both.
            dataSource.value = 'own-recorded';
            await dataSource.dispatch('change');
            expect(mounted.readDataSource()).toBe('own-recorded');
            expect(ownPanel.hidden).toBe(false);
            expect(instrumentsPanel.hidden).toBe(true);
            expect(results.textContent).toBe('');
            expect(status.textContent).toBe('');

            // Own mode run: empty financials, missing not fail/zero.
            await runButton.dispatch('click');
            expect(sentBodies).toHaveLength(1);
            expect(sentBodies[0].instruments).toHaveLength(1);
            expect(sentBodies[0].instruments[0].financials).toEqual({});
            expect(sentBodies[0].instruments[0].source.sourceReference).toContain(
                'member member-1',
            );
            expect(sentBodies[0].instruments[0].source.sourceReference).toContain(
                'ownership basis actual',
            );
            expect(results.textContent).toContain('Missing');
            expect(status.textContent).toBe('Screen explained. Nothing was saved.');

            // Switching back clears the own-mode results and status too.
            dataSource.value = 'caller-supplied';
            await dataSource.dispatch('change');
            expect(ownPanel.hidden).toBe(true);
            expect(instrumentsPanel.hidden).toBe(false);
            expect(results.textContent).toBe('');
            expect(status.textContent).toBe('');
        } finally {
            if (previousDocument === undefined) delete globalThis.document;
            else globalThis.document = previousDocument;
        }
    });
});

describe('copy and shell discipline audit', () => {
    it('copy states no defaults, caller data, batch honesty and not-a-recommendation', () => {
        expect(RESEARCH_SCREENING_COPY.emptyState).toMatch(/no default criteria set/);
        expect(RESEARCH_SCREENING_COPY.callerData).toMatch(/Nothing is fetched/);
        expect(RESEARCH_SCREENING_COPY.callerData).toMatch(/nothing you enter here is saved/);
        expect(RESEARCH_SCREENING_COPY.batchHonesty).toMatch(/all-or-nothing/);
        expect(RESEARCH_SCREENING_COPY.notRecommendation).toMatch(/not a recommendation/);
        expect(RESEARCH_SCREENING_COPY.missingNote).toMatch(/never treated as zero/);
    });

    it('module source carries no verdict vocabulary, no innerHTML sink, no hard-coded colour', async () => {
        const source = await readFile(
            new URL('./research-screening-workspace.js', import.meta.url),
            'utf8',
        );
        expect(source).not.toMatch(/innerHTML|insertAdjacentHTML|document\.write/);
        expect(source).not.toMatch(/#[0-9a-fA-F]{6}\b/);
        // Recommendation/rating words appear only inside negations:
        // every occurrence is preceded, within the same statement, by
        // a negation or the descriptive-only framing.
        const flat = source.replace(/\s+/g, ' ');
        for (const match of flat.matchAll(/\b(recommendation|rating|price target)\b/gi)) {
            const before = flat.slice(Math.max(0, match.index - 120), match.index);
            expect(before).toMatch(/not a|never|no verdict|descriptive/i);
        }
        expect(source).not.toMatch(/\b(top pick|best|buy|sell|score|winner)\b/i);
        // 320px containment and focus visibility are in the scoped CSS.
        expect(source).toContain('minmax(min(100%,220px),1fr)');
        expect(source).toContain(':focus-visible');
        expect(source).toContain('overflow-x:auto');
        // Mounting is by host element or explicit call; no shell file is read or written.
        expect(source).toContain('data-research-screening-workspace');
        // N7-A own-data mode: session criteria only, household records
        // supplied by the caller of mount, nothing persisted or fetched.
        expect(source).toContain('Own recorded holdings');
        expect(source).toContain('own-recorded');
        expect(source).not.toMatch(/localStorage|sessionStorage/);
        expect(source).not.toMatch(/app\.js|index\.html|styles\.css|serve\.mjs/);
    });

    it('mounts without an injected style element; shell CSS mirrors the scoped rules', async () => {
        // WP30-05B-3 mount defect: the shell CSP (style-src 'self',
        // no unsafe-inline) blocks dynamically inserted style
        // blocks, so the workspace must not inject one and the
        // shell stylesheet carries the scoped rules instead.
        const source = await readFile(
            new URL('./research-screening-workspace.js', import.meta.url),
            'utf8',
        );
        expect(source).not.toContain("element('style')");
        const shellCss = await readFile(new URL('./styles.css', import.meta.url), 'utf8');
        for (const rule of RESEARCH_SCREENING_WORKSPACE_CSS.split('}')
            .map((part) => part.trim())
            .filter(Boolean)) {
            const selector = rule.split('{')[0].trim();
            expect(shellCss, `shell stylesheet must carry ${selector}`).toContain(selector);
        }
        expect(shellCss).toContain('.research-screening-panel{');
    });
});
