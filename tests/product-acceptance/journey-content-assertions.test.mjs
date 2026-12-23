/**
 * Wave C slice 4 — journey content assertions (static integrity).
 *
 * The browser journey itself runs only in CI (step 28; Chromium is
 * unavailable in the development sandbox), so this suite pins the
 * contract statically:
 *  - every browser/HTTP journey script is syntactically valid;
 *  - the product journey asserts rendered content (dynamic empty,
 *    gated and generated states), not just section anchors, for
 *    planning, obligations, monthly report, Market Intelligence Lab,
 *    FIRE compare/simulator and monitoring;
 *  - the controls those assertions address by accessible name have
 *    distinct names in the dashboard HTML (FIRE Scenario A/B/C fields
 *    and the three obligations notes fields previously collided);
 *  - small-viewport (320px) wrapping is asserted in the journey and
 *    the containment CSS it relies on stays in place.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const readRepo = (path) => readFileSync(join(repoRoot, path), 'utf8');

const BROWSER_SCRIPTS = [
    'scripts/dashboard/e2e-product-journey.mjs',
    'scripts/dashboard/e2e-http-journey.mjs',
    'scripts/dashboard/fire-planner-browser-smoke.mjs',
    'scripts/dashboard/statement-reconciliation-browser-smoke.mjs',
    'scripts/dashboard/backtesting-backup-browser-smoke.mjs',
];

describe('journey script validity', () => {
    it('every browser/HTTP journey script passes node --check', () => {
        for (const script of BROWSER_SCRIPTS) {
            expect(
                () => execFileSync(process.execPath, ['--check', join(repoRoot, script)],
                    { encoding: 'utf8' }),
                script,
            ).not.toThrow();
        }
    });
});

describe('product journey asserts content, not just anchors', () => {
    const journey = readRepo('scripts/dashboard/e2e-product-journey.mjs');

    const CONTENT_MARKERS = {
        planning: [
            'available only in the loopback-only private workspace',
            'Goals: none recorded yet',
            'no budgets recorded for this month',
            'Cash-flow forecast: unavailable',
            'planning forms stay disabled in the sample workspace',
            'planning forms enable in the private workspace',
        ],
        obligations: [
            '0 active policies',
            'No local alerts from recorded dates',
            'No obligations due in the next 90 days',
            'No insurance policies recorded yet',
            'No estate nomination records yet',
            'No obligations recorded yet',
            'not legal advice and do not create, change or validate',
        ],
        'monthly report': [
            'sections without data are disclosed as missing, never filled in',
            'Build a portfolio snapshot first',
            'no monthly summary is invented before a snapshot exists',
            'Report month must be 2026-11',
            'Monthly report for 2026-11 generated',
            'Verified net worth at the valuation date',
            'monthly HTML download enables after generation',
        ],
        lab: [
            'Permitted sources only',
            'no scraping, no private messages, no orders',
            'Paid activation off',
            'Selection alone never activates',
            '0 synthetic demo run\\(s\\) persisted locally',
            'No source consent recorded',
            'Record source consent',
            'Revoke selected consent',
        ],
        monitoring: [
            'Unknown means not recorded — never assume healthy',
            'Backup verification:',
            'Rollback drill:',
            'monitoring refresh must render',
        ],
        'FIRE compare/simulator': [
            'Scenarios are not ranked or recommended',
            'deterministic illustrations, not forecasts or guarantees',
            'under assumptions',
            'illiquid excluded',
            'Totals over simulated horizon',
            'no scenario is ranked or recommended\\. Simulation only',
        ],
    };

    for (const [area, markers] of Object.entries(CONTENT_MARKERS)) {
        it(`asserts ${area} content`, () => {
            for (const marker of markers) {
                expect(journey, `${area}: ${marker}`).toContain(marker);
            }
        });
    }

    it('asserts 320px wrapping for every content panel', () => {
        expect(journey).toContain('setViewportSize({ width: 320, height: 900 })');
        for (const selector of ['#planning', '#obligations-register', '#monthly-report',
            '#market-intelligence-lab', '#ops-monitoring', '#fire-planner', '#fire-simulator']) {
            expect(journey, selector).toContain(`'${selector}'`);
        }
        expect(journey).toContain('should contain its content at 320px');
        expect(journey).toContain('document horizontal overflow at 320px');
        // The viewport is restored so later steps run at desktop size.
        expect(journey).toContain('setViewportSize({ width: 1280, height: 900 })');
    });
});

describe('distinct accessible names', () => {
    const html = readRepo('apps/dashboard/index.html');
    const journey = readRepo('scripts/dashboard/e2e-product-journey.mjs');

    it('FIRE compare Scenario A/B/C fields each carry a unique aria-label', () => {
        const labels = [...html.matchAll(/aria-label="(Scenario [ABC] [^"]+)"/g)]
            .map((match) => match[1]);
        expect(labels).toHaveLength(18);
        expect(new Set(labels).size).toBe(18);
        for (const key of ['A', 'B', 'C']) {
            for (const field of ['scenario name', 'annual contribution (₹)',
                'expected return (%)', 'inflation (%)', 'withdrawal rate (%)',
                'contribution timing']) {
                expect(labels).toContain(`Scenario ${key} ${field}`);
            }
        }
    });

    it('the FIRE compare toggle and run button do not share a name', () => {
        expect(html).toContain('aria-label="Compare three FIRE scenarios"');
        expect(journey).toContain("name: 'Compare three FIRE scenarios', exact: true");
        expect(journey).toContain("name: 'Compare scenarios', exact: true");
    });

    it('the three obligations notes fields are distinguishable', () => {
        for (const label of ['Insurance policy notes', 'Estate nomination notes',
            'Obligation notes']) {
            expect(html.split(`aria-label="${label}"`)).toHaveLength(2);
            expect(journey).toContain(`'${label}'`);
        }
    });

    it('every exact accessible name the journey queries exists in the HTML', () => {
        const queried = [...journey.matchAll(/name: '([^']+)', exact: true/g)]
            .map((match) => match[1]);
        expect(queried.length).toBeGreaterThanOrEqual(8);
        for (const name of queried) {
            const inHtml = html.includes(`aria-label="${name}"`)
                || html.includes(`>${name}</button>`)
                || html.includes(`>${name}<`);
            expect(inHtml, `accessible name in HTML: ${name}`).toBe(true);
        }
    });
});

describe('small-viewport containment CSS', () => {
    const css = readRepo('apps/dashboard/styles.css');

    it('generic content panels get padding, min-width:0 and wrapping', () => {
        expect(css).toContain(
            '#planning,#obligations-register,#monthly-report,#research'
            + '{margin-top:17px;padding:20px 21px;min-width:0;overflow-wrap:anywhere}',
        );
        expect(css).toContain('#research .field-label textarea{width:100%}');
        expect(css).toContain('@media(max-width:680px){#planning,#obligations-register,'
            + '#monthly-report,#research{padding:16px}}');
    });

    it('controls inside those panels cannot exceed the panel width', () => {
        for (const selector of ['#planning input', '#obligations-register select',
            '#monthly-report button', '#research textarea', '#ops-monitoring button']) {
            expect(css, selector).toContain(selector);
        }
        expect(css).toContain('{max-width:100%;min-width:0}');
    });
});
