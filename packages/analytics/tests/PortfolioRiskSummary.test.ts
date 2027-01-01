import { describe, expect, it } from 'vitest';
import {
    preferredSectorLabel,
    sectorIdentity,
    summarizePortfolioRisk,
    type PortfolioRiskHolding,
} from '../src/PortfolioRiskSummary.js';

// Synthetic fixture, paise. Total valued = 1,000,000 (₹10,000).
const holdings: PortfolioRiskHolding[] = [
    {
        instrumentId: 'stk-a',
        label: 'Stock A',
        kind: 'stock',
        bucket: 'equity',
        sector: 'Banking',
        capBand: 'large',
        valueMinorUnits: 300_000,
        valuationStatus: 'verified',
    },
    {
        instrumentId: 'stk-b',
        label: 'Stock B',
        kind: 'stock',
        bucket: 'equity',
        sector: 'Banking',
        capBand: 'small',
        valueMinorUnits: 200_000,
        valuationStatus: 'stale',
    },
    {
        instrumentId: 'fund-c',
        label: 'Fund C',
        kind: 'fund',
        bucket: 'equity',
        valueMinorUnits: 200_000,
        valuationStatus: 'verified',
    },
    {
        instrumentId: 'bond-d',
        label: 'Bond D',
        kind: 'other',
        bucket: 'debt',
        valueMinorUnits: 150_000,
        valuationStatus: 'estimated',
    },
    {
        instrumentId: 'prop-e',
        label: 'Property E',
        kind: 'other',
        bucket: 'real-estate',
        valueMinorUnits: 100_000,
        valuationStatus: 'estimated',
    },
    {
        instrumentId: 'cash-f',
        label: 'Savings F',
        kind: 'other',
        bucket: 'cash',
        valueMinorUnits: 50_000,
        valuationStatus: 'verified',
        liquid: true,
    },
    {
        instrumentId: 'unk-g',
        label: 'Mystery G',
        kind: 'other',
        valueMinorUnits: null,
        valuationStatus: 'unavailable',
    },
];

describe('summarizePortfolioRisk', () => {
    it('distributes equity/debt/real-estate/cash and discloses quality', () => {
        const r = summarizePortfolioRisk({ holdings, monthlyExpensesMinorUnits: 25_000 });
        expect(r.valuedTotalMinorUnits).toBe(1_000_000);
        expect(r.distribution.map((d) => [d.key, d.share])).toEqual([
            ['equity', 0.7],
            ['debt', 0.15],
            ['real-estate', 0.1],
            ['cash', 0.05],
        ]);
        expect(r.unavailableLabels).toEqual(['Mystery G']);
        expect(r.staleShare).toBeCloseTo(0.2);
        expect(r.estimatedShare).toBeCloseTo(0.25);
        expect(r.emergencyCoverMonths).toBe(2);
        expect(r.concentrationIndex).toBeCloseTo(0.09 + 0.04 + 0.04 + 0.0225 + 0.01 + 0.0025);
    });

    it('warns with explainable thresholds; sector fails closed on unclassified value', () => {
        const r = summarizePortfolioRisk({ holdings, monthlyExpensesMinorUnits: 25_000 });
        const codes = r.warnings.map((w) => w.code);
        expect(codes).toContain('single-stock'); // A 30%, B 20% > 10%
        // Fund/bond/property/cash carry no sector: sector exposure and
        // its warning are suppressed, not reported over the classified
        // subset (Banking would read as 100%).
        expect(codes).not.toContain('sector');
        expect(r.sectorExposure).toEqual([]);
        expect(r.sectorExposureUnavailableReason).toMatch(
            /Sector exposure unavailable: 500000 minor units/,
        );
        expect(r.sectorExposureUnavailableReason).toMatch(/Fund C/);
        expect(r.sectorClassifiedValueMinorUnits).toBe(500_000);
        expect(r.sectorCoverageShare).toBeCloseTo(0.5, 12);
        expect(r.unclassifiedSectorLabels).toEqual(['Fund C', 'Bond D', 'Property E', 'Savings F']);
        expect(codes).toContain('small-micro-cap'); // 200k/500k = 40% > 20%
        expect(codes).toContain('emergency-fund'); // 2 < 3 months
        expect(codes).not.toContain('single-fund'); // 20% <= 25%
        expect(codes).not.toContain('equity-share'); // 70% <= 90%
        for (const w of r.warnings) {
            expect(w.explanation.length).toBeGreaterThan(20);
        }
        expect(r.valueWithoutSectorMinorUnits).toBe(500_000);
        expect(r.valueWithoutCapBandMinorUnits).toBe(200_000);
    });

    it('combines sector aliases before testing concentration regardless of holding order', () => {
        const sample = ['Banking', '  banking ', 'Energy'].map((sector, index) => ({
            ...(holdings[0] as PortfolioRiskHolding), instrumentId: String(index),
            sector, valueMinorUnits: index === 2 ? 500 : 250,
        }));
        for (const order of [sample, [...sample].reverse()]) {
            const summary = summarizePortfolioRisk({ holdings: order });
            expect(summary.sectorExposure).toEqual([
                { key: 'Banking', valueMinorUnits: 500, share: 0.5 },
                { key: 'Energy', valueMinorUnits: 500, share: 0.5 },
            ]);
            expect(summary.warnings.filter((warning) => warning.code === 'sector')).toHaveLength(2);
        }
        // Grouping/display canonicalisation never rewrites the
        // supplied historical labels (WP30-02).
        expect(sample.map((holding) => holding.sector)).toEqual(['Banking', '  banking ', 'Energy']);
    });

    it('rejects non-string sector input gracefully (WP30-02)', () => {
        for (const sector of [42, null, true, {}, []]) {
            expect(() => sectorIdentity(sector as unknown as string))
                .toThrow(new TypeError('Sector must be a non-empty string.'));
            expect(() => preferredSectorLabel('Banking', sector as unknown as string))
                .toThrow(new TypeError('Sector must be a non-empty string.'));
            expect(() => summarizePortfolioRisk({ holdings: [{
                ...(holdings[0] as PortfolioRiskHolding),
                sector: sector as unknown as string,
            }] })).toThrow(/sector must be a non-empty string when supplied/);
        }
    });

    it('rejects stale or estimated subtotals outside the holding value', () => {
        for (const amount of [-1, 0.25, 300_001]) {
            expect(() => summarizePortfolioRisk({ holdings: [{
                ...(holdings[0] as PortfolioRiskHolding),
                valuationQuality: { staleMinorUnits: amount, estimatedMinorUnits: 0 },
            }] })).toThrow(/quality amounts/);
        }
    });

    it('rejects contradictory valuation quality even when each subtotal is in range', () => {
        const sample = holdings[0] as PortfolioRiskHolding;
        for (const [valuationStatus, staleMinorUnits, estimatedMinorUnits] of [
            ['stale', 0, 0], ['stale', 0, 10], ['estimated', 0, 0],
            ['estimated', 10, 10], ['verified', 0, 10], ['verified', 10, 0],
        ] as const) {
            expect(() => summarizePortfolioRisk({ holdings: [{
                ...sample, valuationStatus, valuationQuality: { staleMinorUnits, estimatedMinorUnits },
            }] })).toThrow(/status disagrees/);
        }
        expect(() => summarizePortfolioRisk({ holdings: [{
            ...sample, valuationStatus: 'unavailable', valueMinorUnits: null,
            valuationQuality: { staleMinorUnits: 0, estimatedMinorUnits: 0 },
        }] })).toThrow(/Unavailable holdings/);
    });

    it('treats the reserved unclassified label as missing in direct risk analysis', () => {
        const summary = summarizePortfolioRisk({ holdings: [
            { ...(holdings[0] as PortfolioRiskHolding), sector: ' Unclassified ' },
            holdings[1] as PortfolioRiskHolding,
        ] });
        expect(summary.valueWithoutSectorMinorUnits).toBe(300_000);
        expect(summary.sectorExposure).toEqual([]);
        expect(summary.warnings.some((warning) => warning.code === 'sector')).toBe(false);
    });

    it('sector exposure available when unclassified holdings are explicitly sector-not-applicable', () => {
        const classified = holdings.map((h) =>
            h.sector || h.valuationStatus === 'unavailable'
                ? h
                : { ...h, sectorNotApplicable: true },
        );
        const r = summarizePortfolioRisk({ holdings: classified });
        expect(r.sectorExposureUnavailableReason).toBeNull();
        expect(r.sectorExposure).toEqual([{ key: 'Banking', valueMinorUnits: 500_000, share: 1 }]);
        expect(r.warnings.map((w) => w.code)).toContain('sector');
        expect(r.valueWithoutSectorMinorUnits).toBe(0);
        // Ambiguous classification refuses rather than guessing.
        expect(() =>
            summarizePortfolioRisk({
                holdings: [{ ...(holdings[0] as PortfolioRiskHolding), sectorNotApplicable: true }],
            }),
        ).toThrow(/ambiguous/);
        // A zero-value unclassified holding blocks nothing.
        const zeroValue = summarizePortfolioRisk({
            holdings: [
                holdings[0] as PortfolioRiskHolding,
                {
                    instrumentId: 'zero',
                    label: 'Zero',
                    kind: 'other',
                    valueMinorUnits: 0,
                    valuationStatus: 'verified',
                },
            ],
        });
        expect(zeroValue.sectorExposure.map((row) => row.key)).toEqual(['Banking']);
    });

    it('thresholds are configurable and can silence warnings', () => {
        const r = summarizePortfolioRisk({
            holdings,
            thresholds: { singleStockShare: 0.5, sectorShare: 1, smallMicroCapShare: 0.5 },
        });
        expect(r.warnings).toEqual([]);
        expect(r.emergencyCoverMonths).toBeNull();
        expect(r.emergencyCoverUnavailableReason).toMatch(/not supplied/);
    });

    it('drawdown/volatility from dated history; unavailable when short', () => {
        const history = [
            { date: '2026-01-31', valueMinorUnits: 100_000 },
            { date: '2026-02-28', valueMinorUnits: 120_000, netExternalFlowMinorUnits: 0 },
            { date: '2026-03-31', valueMinorUnits: 90_000, netExternalFlowMinorUnits: 0 },
            { date: '2026-04-30', valueMinorUnits: 99_000, netExternalFlowMinorUnits: 0 },
        ];
        const r = summarizePortfolioRisk({ holdings, valueHistory: history });
        expect(r.maximumDrawdown).toBeCloseTo(0.25); // 120k -> 90k
        expect(r.annualizedVolatility).toBeGreaterThan(0);
        const short = summarizePortfolioRisk({ holdings, valueHistory: history.slice(0, 2) });
        expect(short.maximumDrawdown).toBeNull();
        expect(short.historyUnavailableReason).toMatch(/at least 3/);
    });

    it('flow-adjusts history: contributions/withdrawals are not market returns', () => {
        // Flat market: +100k contribution doubles the value, then a
        // 100k withdrawal halves it. Raw values would report 50%
        // drawdown and large volatility; flow-adjusted returns are
        // 0% and 0%.
        const flat = summarizePortfolioRisk({
            holdings,
            valueHistory: [
                { date: '2026-01-31', valueMinorUnits: 100_000 },
                {
                    date: '2026-02-28',
                    valueMinorUnits: 200_000,
                    netExternalFlowMinorUnits: 100_000,
                },
                {
                    date: '2026-03-31',
                    valueMinorUnits: 100_000,
                    netExternalFlowMinorUnits: -100_000,
                },
            ],
        });
        expect(flat.maximumDrawdown).toBe(0);
        expect(flat.annualizedVolatility).toBe(0);
        // Hand-derived: (220-100)/100-1 = +20%, then market -10%
        // (220 -> 198 pre-flow) less a 99 withdrawal = 99:
        // (99+99)/220-1 = -10%. Wealth 1.2 -> 1.08, drawdown 10%.
        // Sample SD of [+.2,-.1] is sqrt(.045); annualised x sqrt(12).
        const mixed = summarizePortfolioRisk({
            holdings,
            valueHistory: [
                { date: '2026-01-31', valueMinorUnits: 100_000 },
                {
                    date: '2026-02-28',
                    valueMinorUnits: 220_000,
                    netExternalFlowMinorUnits: 100_000,
                },
                { date: '2026-03-31', valueMinorUnits: 99_000, netExternalFlowMinorUnits: -99_000 },
            ],
        });
        expect(mixed.maximumDrawdown).toBeCloseTo(0.1, 12);
        expect(mixed.annualizedVolatility).toBeCloseTo(Math.sqrt(0.045) * Math.sqrt(12), 12);
    });

    it('refuses contaminated or invalid history as unavailable, never raw', () => {
        const noFlows = summarizePortfolioRisk({
            holdings,
            valueHistory: [
                { date: '2026-01-31', valueMinorUnits: 100_000 },
                { date: '2026-02-28', valueMinorUnits: 200_000 },
                { date: '2026-03-31', valueMinorUnits: 100_000 },
            ],
        });
        expect(noFlows.maximumDrawdown).toBeNull();
        expect(noFlows.annualizedVolatility).toBeNull();
        expect(noFlows.historyUnavailableReason).toMatch(/no net external flow/);
        const bogusFirstDate = summarizePortfolioRisk({
            holdings,
            valueHistory: [
                { date: 'bogus', valueMinorUnits: 100_000 },
                { date: '2026-02-28', valueMinorUnits: 110_000, netExternalFlowMinorUnits: 0 },
                { date: '2026-03-31', valueMinorUnits: 99_000, netExternalFlowMinorUnits: 0 },
            ],
        });
        expect(bogusFirstDate.maximumDrawdown).toBeNull();
        expect(bogusFirstDate.historyUnavailableReason).toMatch(/not a valid/);
        const zeroIntermediate = summarizePortfolioRisk({
            holdings,
            valueHistory: [
                { date: '2026-01-31', valueMinorUnits: 100_000 },
                { date: '2026-02-28', valueMinorUnits: 0, netExternalFlowMinorUnits: 0 },
                { date: '2026-03-31', valueMinorUnits: 50_000, netExternalFlowMinorUnits: 50_000 },
            ],
        });
        expect(zeroIntermediate.maximumDrawdown).toBeNull();
        expect(zeroIntermediate.historyUnavailableReason).toMatch(/value is zero/);
        // Ending 10k after a 50k contribution implies pre-flow -40k.
        const impossible = summarizePortfolioRisk({
            holdings,
            valueHistory: [
                { date: '2026-01-31', valueMinorUnits: 100_000 },
                { date: '2026-02-28', valueMinorUnits: 110_000, netExternalFlowMinorUnits: 0 },
                { date: '2026-03-31', valueMinorUnits: 10_000, netExternalFlowMinorUnits: 50_000 },
            ],
        });
        expect(impossible.maximumDrawdown).toBeNull();
        expect(impossible.historyUnavailableReason).toMatch(/below -100%/);
    });

    it('fails closed on duplicates, fractional paise, unavailable-with-value', () => {
        expect(() =>
            summarizePortfolioRisk({
                holdings: [
                    holdings[0] as PortfolioRiskHolding,
                    holdings[0] as PortfolioRiskHolding,
                ],
            }),
        ).toThrow(/Duplicate/);
        expect(() =>
            summarizePortfolioRisk({
                holdings: [{ ...(holdings[0] as PortfolioRiskHolding), valueMinorUnits: 1.5 }],
            }),
        ).toThrow(/integer minor/);
        expect(() =>
            summarizePortfolioRisk({
                holdings: [{ ...(holdings[6] as PortfolioRiskHolding), valueMinorUnits: 5 }],
            }),
        ).toThrow(/unavailable/);
    });

    it('same-name instruments stay distinct exposures keyed by instrumentId (HHI not merged)', () => {
        const r = summarizePortfolioRisk({
            holdings: [
                {
                    instrumentId: 'fund-1',
                    label: 'Index Fund',
                    kind: 'fund',
                    valueMinorUnits: 500_000,
                    valuationStatus: 'verified',
                },
                {
                    instrumentId: 'fund-2',
                    label: 'Index Fund',
                    kind: 'fund',
                    valueMinorUnits: 500_000,
                    valuationStatus: 'verified',
                },
            ],
        });
        expect(r.instrumentExposure).toEqual([
            { key: 'fund-1', label: 'Index Fund', valueMinorUnits: 500_000, share: 0.5 },
            { key: 'fund-2', label: 'Index Fund', valueMinorUnits: 500_000, share: 0.5 },
        ]);
        // Two 50% positions: HHI 0.5, not one merged 100% position (1).
        expect(r.concentrationIndex).toBeCloseTo(0.5);
        expect(r.effectiveInstrumentCount).toBeCloseTo(2);
        // Each fund breaches the 25% guardrail under its own id.
        expect(r.warnings.filter((w) => w.code === 'single-fund').map((w) => w.subject)).toEqual([
            'fund-1',
            'fund-2',
        ]);
    });

    it('keeps locked cash in wealth but excludes it from emergency cover', () => {
        const locked: PortfolioRiskHolding = {
            instrumentId: 'locked', label: 'Locked cash', kind: 'other', bucket: 'cash',
            valueMinorUnits: 300_000, valuationStatus: 'verified', liquid: false,
        };
        const input = { holdings: [locked], monthlyExpensesMinorUnits: 100_000 };
        const summary = summarizePortfolioRisk(input);
        expect(summary.valuedTotalMinorUnits).toBe(300_000);
        expect(summary.liquidMinorUnits).toBe(0);
        expect(summary.emergencyCoverMonths).toBe(0);
        expect(summary.warnings.find((w) => w.code === 'emergency-fund')).toMatchObject({
            actual: 0, threshold: 3,
        });
        const missing = summarizePortfolioRisk({ ...input, liquidityRecorded: false });
        expect(missing.liquidMinorUnits).toBeNull();
        expect(missing.emergencyCoverMonths).toBeNull();
        expect(missing.warnings.map((w) => w.code)).not.toContain('emergency-fund');
    });

    it('defaults only cash to liquid and counts explicitly liquid non-cash holdings', () => {
        const cash: PortfolioRiskHolding = {
            instrumentId: 'cash', label: 'Cash', kind: 'other', bucket: 'cash',
            valueMinorUnits: 200_000, valuationStatus: 'verified',
        };
        const summary = summarizePortfolioRisk({
            holdings: [
                cash,
                { ...cash, instrumentId: 'bond', bucket: 'debt' },
                { ...cash, instrumentId: 'fund', bucket: 'debt', liquid: true, valueMinorUnits: 100_000 },
            ],
            monthlyExpensesMinorUnits: 100_000,
        });
        expect(summary.liquidMinorUnits).toBe(300_000);
        expect(summary.emergencyCoverMonths).toBe(3);
        expect(summary.warnings.map((w) => w.code)).not.toContain('emergency-fund');
    });

    it('liquidity not recorded is unavailable, never a ₹0 emergency warning', () => {
        const r = summarizePortfolioRisk({
            holdings: [
                {
                    instrumentId: 'stk-a',
                    label: 'Stock A',
                    kind: 'stock',
                    bucket: 'equity',
                    valueMinorUnits: 500_000,
                    valuationStatus: 'verified',
                },
            ],
            liquidityRecorded: false,
            monthlyExpensesMinorUnits: 25_000,
        });
        expect(r.liquidMinorUnits).toBeNull();
        expect(r.emergencyCoverMonths).toBeNull();
        expect(r.emergencyCoverUnavailableReason).toMatch(/not recorded/);
        expect(r.warnings.map((w) => w.code)).not.toContain('emergency-fund');
        // A recorded zero still warns: complete holdings, no liquid holding.
        const recordedZero = summarizePortfolioRisk({
            holdings: [
                {
                    instrumentId: 'stk-a',
                    label: 'Stock A',
                    kind: 'stock',
                    bucket: 'equity',
                    valueMinorUnits: 500_000,
                    valuationStatus: 'verified',
                },
            ],
            monthlyExpensesMinorUnits: 25_000,
        });
        expect(recordedZero.liquidMinorUnits).toBe(0);
        expect(recordedZero.emergencyCoverMonths).toBe(0);
        expect(recordedZero.warnings.map((w) => w.code)).toContain('emergency-fund');
    });

    it('empty portfolio yields explicit zeros, no manufactured metrics', () => {
        const r = summarizePortfolioRisk({ holdings: [] });
        expect(r.valuedTotalMinorUnits).toBe(0);
        expect(r.concentrationIndex).toBeNull();
        expect(r.warnings).toEqual([]);
        expect(r.distribution).toEqual([]);
    });
});
