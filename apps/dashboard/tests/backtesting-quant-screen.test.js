import { describe, expect, it } from 'vitest';
import {
    equityCurveGeometry,
    equityPointsFromDecisions,
    paperAllocationRows,
    paperRiskRows,
    runRiskRows,
    strategyOverviewRows,
} from '../backtesting-quant-screen.js';

// Day 9 slice B: the quant screen is presentation over stored /
// returned data only. These tests pin that no point is invented,
// unavailable metrics keep their reasons, and Day 4 paper-risk
// concepts absent from the dashboard payload are disclosed
// unavailable rather than reconstructed.

const decisions = [
    {
        decisionAt: '2026-01-01T10:05:00.000Z',
        portfolioValueMinorUnits: 1000000,
        cashMinorUnits: 1000000,
    },
    { decisionAt: '2026-01-02T10:05:00.000Z', portfolioValueMinorUnits: 900000, cashMinorUnits: 0 },
    {
        decisionAt: '2026-01-03T10:05:00.000Z',
        portfolioValueMinorUnits: 990000,
        cashMinorUnits: 990000,
    },
];

describe('equityPointsFromDecisions', () => {
    it('keeps recorded points in order and counts exclusions', () => {
        const { points, excluded } = equityPointsFromDecisions([
            ...decisions,
            { decisionAt: '', portfolioValueMinorUnits: 1 },
            { decisionAt: '2026-01-04T10:05:00.000Z', portfolioValueMinorUnits: 1.5 },
            null,
        ]);
        expect(points.map((point) => point.valueMinorUnits)).toEqual([1000000, 900000, 990000]);
        expect(excluded).toBe(3);
    });

    it('returns no points for a non-array payload', () => {
        expect(equityPointsFromDecisions(undefined)).toEqual({ points: [], excluded: 0 });
    });
});

describe('equityCurveGeometry', () => {
    it('scales recorded values and reports start/end/range', () => {
        const { points } = equityPointsFromDecisions(decisions);
        const geometry = equityCurveGeometry(points);
        expect(geometry.pointCount).toBe(3);
        expect(geometry.minMinorUnits).toBe(900000);
        expect(geometry.maxMinorUnits).toBe(1000000);
        expect(geometry.startMinorUnits).toBe(1000000);
        expect(geometry.endMinorUnits).toBe(990000);
        expect(geometry.polylinePoints.split(' ')).toHaveLength(3);
    });

    it('renders a flat series without dividing by zero and refuses <2 points', () => {
        const flat = equityCurveGeometry([
            { at: 'a', valueMinorUnits: 500 },
            { at: 'b', valueMinorUnits: 500 },
        ]);
        expect(flat.polylinePoints).toContain(',60.00');
        expect(equityCurveGeometry([{ at: 'a', valueMinorUnits: 500 }])).toBeNull();
        expect(equityCurveGeometry([])).toBeNull();
    });
});

describe('strategyOverviewRows', () => {
    it('shows strategy identity and discloses missing fields', () => {
        const rows = Object.fromEntries(
            strategyOverviewRows({
                configurationId: 'cfg-1',
                engineVersion: 'simulation-v2-next-bar-open',
                executionTiming: 'next-bar-open',
                strategy: { id: 'explicit-orders', version: '1' },
                decisions,
            }),
        );
        expect(rows.Strategy).toBe('explicit-orders');
        expect(rows['Decisions recorded']).toBe('3');
        expect(rows['Decision period']).toContain('2026-01-01');
        expect(rows['Strategy implementation digest']).toContain('Unavailable');
    });
});

describe('runRiskRows', () => {
    it('preserves unavailable reasons and discloses absent Day 4 state', () => {
        const rows = Object.fromEntries(
            runRiskRows({
                maxDrawdown: null,
                maxDrawdownUnavailableReason: 'fewer than two valuations',
                volatility: 0.12,
                sharpeRatio: null,
                sharpeRatioUnavailableReason: 'not requested',
            }),
        );
        expect(rows['Maximum drawdown (peak → trough → recovery)']).toContain(
            'fewer than two valuations',
        );
        expect(rows.Volatility).toBe('12.00%');
        expect(rows['Sharpe ratio']).toContain('not requested');
        expect(rows['Configured risk limits, trading state and breach alerts']).toContain(
            'Unavailable',
        );
    });
});

describe('paperRiskRows / paperAllocationRows', () => {
    const report = {
        portfolioValueMinorUnits: 1000000,
        cashMinorUnits: 400000,
        positions: [
            { instrumentId: 'instrument-1', valueMinorUnits: 450000 },
            { instrumentId: 'instrument-2', valueMinorUnits: 150000 },
        ],
        openOrderIds: ['paper-order-1'],
        maxDrawdown: -0.05,
        drawdownPeakAt: '2026-01-01T10:05:00.000Z',
        drawdownTroughAt: '2026-01-02T10:05:00.000Z',
        drawdownRecoveryAt: null,
        volatility: null,
        volatilityUnavailableReason: 'not requested',
    };

    it('derives only descriptive shares from reported paise', () => {
        const rows = Object.fromEntries(paperRiskRows(report));
        expect(rows['Holdings exposure (share of reported total)']).toContain('60.00%');
        expect(rows['Cash share of reported total']).toContain('40.00%');
        expect(rows['Largest position concentration']).toContain('instrument-1');
        expect(rows['Largest position concentration']).toContain('45.00%');
        expect(rows['Open (unsettled) orders']).toBe('1');
        expect(rows.Volatility).toContain('not requested');
    });

    it('discloses limits/state/breaches, day-start/peak and equity curve as unavailable', () => {
        const rows = Object.fromEntries(paperRiskRows(report));
        expect(rows['Configured risk limits, trading state and breach alerts']).toContain(
            'Unavailable',
        );
        expect(rows['Daily P&L vs day-start valuation and peak valuation']).toContain(
            'Unavailable',
        );
        expect(rows['Equity curve']).toContain('no dated portfolio-valuation series');
    });

    it('allocation rows carry value and share per position', () => {
        expect(paperAllocationRows(report)).toEqual([
            ['instrument-1', '₹4,500.00 · 45.00% of reported total'],
            ['instrument-2', '₹1,500.00 · 15.00% of reported total'],
        ]);
        expect(paperAllocationRows({ positions: [] })).toEqual([]);
    });
});
