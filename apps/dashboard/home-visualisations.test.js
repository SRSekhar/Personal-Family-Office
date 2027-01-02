import { describe, expect, it } from 'vitest';
import { buildAllocationShares, buildWealthTrajectory } from './home-visualisations.js';

describe('buildWealthTrajectory', () => {
    it('reports empty for no recorded snapshots instead of inventing a series', () => {
        expect(buildWealthTrajectory([])).toEqual({ state: 'empty', points: [] });
    });

    it('fails closed on invalid, non-finite or duplicate-dated points', () => {
        expect(buildWealthTrajectory(null).state).toBe('unavailable');
        expect(buildWealthTrajectory([{ date: '31-12-2025', netWorth: 1 }]).state).toBe('unavailable');
        expect(buildWealthTrajectory([{ date: '2025-12-31', netWorth: Number.NaN }]).state).toBe('unavailable');
        expect(buildWealthTrajectory([
            { date: '2025-12-31', netWorth: 1 },
            { date: '2025-12-31', netWorth: 2 }
        ]).state).toBe('unavailable');
    });

    it('does not draw a trajectory from a single recorded snapshot', () => {
        const result = buildWealthTrajectory([{ date: '2025-12-31', netWorth: 4475000 }]);
        expect(result.state).toBe('single');
        expect(result.latest).toMatchObject({ date: '2025-12-31', netWorth: 4475000, x: 50 });
        expect(result.polyline).toBeUndefined();
    });

    it('sorts recorded points and computes exact change from first to latest', () => {
        const result = buildWealthTrajectory([
            { date: '2025-12-31', netWorth: 4475000 },
            { date: '2022-12-31', netWorth: 2420000 },
            { date: '2024-12-31', netWorth: 3720000 }
        ]);
        expect(result.state).toBe('ready');
        expect(result.points.map((point) => point.date))
            .toEqual(['2022-12-31', '2024-12-31', '2025-12-31']);
        expect(result.change).toBe(2055000);
        expect(result.changePercent).toBeCloseTo((2055000 / 2420000) * 100, 10);
        expect(result.minNetWorth).toBe(2420000);
        expect(result.maxNetWorth).toBe(4475000);
        // Geometry stays inside the padded 0–100 plot and rises
        // (smaller y) as net worth grows.
        for (const point of result.points) {
            expect(point.x).toBeGreaterThanOrEqual(0);
            expect(point.x).toBeLessThanOrEqual(100);
            expect(point.y).toBeGreaterThanOrEqual(0);
            expect(point.y).toBeLessThanOrEqual(100);
        }
        expect(result.points[2].y).toBeLessThan(result.points[0].y);
        expect(result.polyline.split(' ')).toHaveLength(3);
    });

    it('keeps a flat or negative series finite and discloses undefined percent change', () => {
        const flat = buildWealthTrajectory([
            { date: '2024-12-31', netWorth: 0 },
            { date: '2025-12-31', netWorth: 0 }
        ]);
        expect(flat.state).toBe('ready');
        expect(flat.change).toBe(0);
        expect(flat.changePercent).toBeNull();
        expect(flat.points.every((point) => Number.isFinite(point.y))).toBe(true);

        const negative = buildWealthTrajectory([
            { date: '2024-12-31', netWorth: -100000 },
            { date: '2025-12-31', netWorth: -50000 }
        ]);
        expect(negative.change).toBe(50000);
        expect(negative.changePercent).toBe(50);
        expect(negative.points[1].y).toBeLessThan(negative.points[0].y);
        expect(negative.zeroY).toBeNull();
        const crossing = buildWealthTrajectory([
            { date: '2024-12-31', netWorth: -100000 },
            { date: '2025-12-31', netWorth: 100000 }
        ]);
        expect(crossing.zeroY).toBeCloseTo(50, 10);
    });
});

describe('buildAllocationShares', () => {
    it('computes exact shares and cumulative starts', () => {
        const result = buildAllocationShares(
            [['Property', 4200000], ['Investments', 2235000], ['Cash & deposits', 425000]],
            6860000
        );
        expect(result.state).toBe('ready');
        expect(result.shares[0].share).toBeCloseTo(4200000 / 6860000, 12);
        expect(result.shares[0].start).toBe(0);
        expect(result.shares[1].start).toBeCloseTo(4200000 / 6860000, 12);
        expect(result.shares.reduce((sum, item) => sum + item.share, 0)).toBeCloseTo(1, 12);
    });

    it('fails closed on empty entries, non-positive totals and invalid values', () => {
        expect(buildAllocationShares([], 100).state).toBe('unavailable');
        expect(buildAllocationShares([['Cash', 100]], 0).state).toBe('unavailable');
        expect(buildAllocationShares([['Cash', -1]], 100).state).toBe('unavailable');
        expect(buildAllocationShares([['Cash', Number.POSITIVE_INFINITY]], 100).state).toBe('unavailable');
        expect(buildAllocationShares([['', 100]], 100).state).toBe('unavailable');
    });
});

describe('home visualisation wiring (Mission R Day 9 slice A)', () => {
    it('renders trajectory from validated history with disclosed source states', async () => {
        const { readFile } = await import('node:fs/promises');
        const [html, app, css] = await Promise.all([
            readFile(new URL('./index.html', import.meta.url), 'utf8'),
            readFile(new URL('./app.js', import.meta.url), 'utf8'),
            readFile(new URL('./styles.css', import.meta.url), 'utf8')
        ]);
        // Distinct accessible names: one trajectory heading, one
        // history link, and the pre-existing allocation names intact.
        expect(html.split('id="wealth-trajectory-heading"')).toHaveLength(2);
        expect(html).toContain('>Wealth trajectory</h2>');
        expect(html.split('>Open recorded history</a>')).toHaveLength(2);
        expect(html).toContain('id="allocation-heading">Asset allocation</h2>');
        expect(html).toContain('aria-label="Financial summary"');
        // Trajectory is fed only the validated snapshot summary and
        // discloses sample/unavailable sources instead of charting.
        expect(app).toContain('renderWealthTrajectory(summary,');
        expect(app).toContain("sourceLabel: 'Fictional sample history · not saved'");
        expect(app).toContain('buildWealthTrajectory(summary)');
        expect(app).toContain('buildAllocationShares(entries, totalAssets)');
        // Compact single-scroll nav + 320px containment for new panels.
        expect(css).toContain('.sidebar nav{flex:1;min-height:0;overflow-y:auto');
        expect(css).toContain('.wealth-trajectory-stats{grid-template-columns:minmax(0,1fr)}');
        expect(css).toContain('.allocation-visual{flex-direction:column;align-items:center}');
        // Long panel-tag status text wraps at 320px instead of
        // forcing panel/document horizontal overflow in the
        // browser smokes (Day 9 CI regression).
        expect(css).not.toContain('.panel-tag{color:#5c6d61;border-radius:6px;white-space:nowrap}');
        expect(css).toContain('.panel-tag{color:#5c6d61;border-radius:6px;min-width:0;overflow-wrap:anywhere}');
        expect(css).toContain('.panel-header{flex-wrap:wrap}');
        // Every pre-existing nav destination is preserved.
        // WP30-05B-1 IA regroup: 61 items / 60 unique routes
        // became 60 / 60 when the duplicate #import-management
        // item was dropped; no route hash changed. WP30-05B-2
        // provenance mount: 61 / 61 (one new route, asserted);
        // WP30-05B-3 screening mount: 62 / 62;
        // WP30-05B-4 goal earmarking mount: 63 / 63;
        // WP30-05B-5 scenario lab mount: 64 / 64;
        // WP30-05B-6 smallcase mount: 65 / 65;
        // WP30-12C coverage-gap wiring: 66 / 66;
        // WP30-15C context-pack mount: 67 / 67.
        const navHrefs = [...html.matchAll(/class="nav-item[^"]*" href="([^"]+)"/g)]
            .map((match) => match[1]);
        expect(navHrefs).toHaveLength(67);
        expect(new Set(navHrefs).size).toBe(67);
        expect(navHrefs).toContain('#research-screening');
        expect(navHrefs).toContain('#figure-provenance');
        expect(navHrefs).toContain('#goal-earmarking');
        expect(navHrefs).toContain('#scenario-lab');
        expect(navHrefs).toContain('#smallcase-ppf-nps');
        expect(navHrefs).toContain('#coverage-gap');
        expect(navHrefs).toContain('#context-pack');
    });
});
