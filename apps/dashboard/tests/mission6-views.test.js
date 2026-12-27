import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
    IMPORT_ROUTES,
    buildNetWorthSummary,
    buildReportsAvailability,
    checkStorageHealth,
    summarizeDatasets,
    summarizePaperPortfolios,
} from '../mission6-view-data.js';

const dashboardRoot = new URL('../', import.meta.url);

async function readDashboardFile(name) {
    return readFile(new URL(name, dashboardRoot), 'utf8');
}

async function readRepoFile(relativePath) {
    return readFile(new URL('../../' + relativePath, dashboardRoot), 'utf8');
}

const records = [
    {
        id: 'r1',
        name: 'Savings account',
        category: 'Cash & deposits',
        type: 'asset',
        value: 425000,
    },
    {
        id: 'r2',
        name: 'Mutual fund portfolio',
        category: 'Investments',
        type: 'asset',
        value: 1850000,
    },
    { id: 'r3', name: 'Home loan', category: 'Home loan', type: 'liability', value: 1450000 },
];

const snapshots = [
    {
        date: '2024-12-31',
        currency: 'INR',
        records: [
            {
                id: 'h1',
                name: 'Savings account',
                category: 'Cash & deposits',
                type: 'asset',
                value: 320000,
            },
            {
                id: 'h2',
                name: 'Home loan',
                category: 'Home loan',
                type: 'liability',
                value: 1750000,
            },
        ],
    },
    {
        date: '2025-12-31',
        currency: 'INR',
        records: [
            {
                id: 'h3',
                name: 'Savings account',
                category: 'Cash & deposits',
                type: 'asset',
                value: 375000,
            },
            {
                id: 'h4',
                name: 'Home loan',
                category: 'Home loan',
                type: 'liability',
                value: 1580000,
            },
        ],
    },
];

function fullCounts(overrides = {}) {
    return {
        records: 6,
        goals: 2,
        snapshots: 2,
        cashFlowEntries: 12,
        investmentAccounts: 1,
        investmentTransactions: 4,
        findingsLogEntries: 1,
        backtestingEnabled: true,
        ...overrides,
    };
}

describe('net-worth summary', () => {
    it('totals assets, liabilities and net worth with per-category shares', () => {
        const summary = buildNetWorthSummary(records, snapshots);
        expect(summary.assets).toBe(2275000);
        expect(summary.liabilities).toBe(1450000);
        expect(summary.netWorth).toBe(825000);
        expect(summary.recordCount).toBe(3);
        expect(summary.assetCount).toBe(2);
        expect(summary.liabilityCount).toBe(1);
        const investments = summary.byCategory.find((entry) => entry.category === 'Investments');
        expect(investments.value).toBe(1850000);
        expect(investments.share).toBeCloseTo(1850000 / 2275000);
        const loan = summary.byCategory.find((entry) => entry.category === 'Home loan');
        expect(loan.share).toBe(1);
    });

    it('reports the latest snapshot and its change against the previous one', () => {
        const summary = buildNetWorthSummary(records, snapshots);
        expect(summary.latestSnapshot.date).toBe('2025-12-31');
        expect(summary.latestSnapshot.netWorth).toBe(375000 - 1580000);
        expect(summary.latestSnapshot.netWorthChange).toBe(375000 - 1580000 - (320000 - 1750000));
        expect(summary.previousSnapshot.date).toBe('2024-12-31');
    });

    it('handles an empty workspace and a single snapshot without a change', () => {
        const empty = buildNetWorthSummary([], []);
        expect(empty.netWorth).toBe(0);
        expect(empty.byCategory).toEqual([]);
        expect(empty.latestSnapshot).toBeNull();
        const single = buildNetWorthSummary(records, [snapshots[0]]);
        expect(single.latestSnapshot.netWorthChange).toBeNull();
        expect(single.previousSnapshot).toBeNull();
    });

    it('fails closed on invalid records or snapshots', () => {
        expect(() =>
            buildNetWorthSummary(
                [{ id: 'bad', name: 'x', category: 'y', type: 'asset', value: -1 }],
                [],
            ),
        ).toThrow(TypeError);
        expect(() =>
            buildNetWorthSummary(records, [{ date: '2025-13-01', currency: 'INR', records: [] }]),
        ).toThrow(TypeError);
        expect(() =>
            buildNetWorthSummary(records, [{ date: '2025-12-31', currency: 'USD', records: [] }]),
        ).toThrow(TypeError);
    });
});

describe('reports availability', () => {
    it('marks data-backed reports available when their data exists', () => {
        const rows = buildReportsAvailability(fullCounts());
        const byId = Object.fromEntries(rows.map((row) => [row.id, row]));
        expect(byId['financial-report'].status).toBe('available');
        expect(byId['historical-snapshots'].status).toBe('available');
        expect(byId['goal-progress'].status).toBe('available');
        expect(byId['monthly-review'].status).toBe('available');
        expect(byId['investment-portfolio-overview'].status).toBe('available');
        expect(byId['findings-log'].status).toBe('available');
        expect(byId['paper-portfolio-report'].status).toBe('needs-data');
        expect(byId['consolidated-family'].status).toBe('needs-data');
        expect(byId['fire-scenario'].status).toBe('needs-calculation');
        expect(byId['cagr'].status).toBe('needs-calculation');
        for (const row of rows) {
            expect(row.anchor).toMatch(/^#/);
            expect(row.reason.length).toBeGreaterThan(0);
        }
    });

    it('marks data-backed reports as needing data when the workspace is empty', () => {
        const rows = buildReportsAvailability(
            fullCounts({
                records: 0,
                goals: 0,
                snapshots: 0,
                cashFlowEntries: 0,
                investmentAccounts: 0,
                investmentTransactions: 0,
                findingsLogEntries: 0,
            }),
        );
        const byId = Object.fromEntries(rows.map((row) => [row.id, row]));
        expect(byId['financial-report'].status).toBe('needs-data');
        expect(byId['financial-report'].reason).toBe('Add a financial record first.');
        expect(byId['goal-progress'].status).toBe('needs-data');
        expect(byId['investment-performance'].status).toBe('needs-data');
        expect(byId['fire-scenario'].status).toBe('needs-calculation');
    });

    it('marks server-backed reports unavailable when backtesting is not enabled', () => {
        const rows = buildReportsAvailability(fullCounts({ backtestingEnabled: false }));
        const byId = Object.fromEntries(rows.map((row) => [row.id, row]));
        expect(byId['paper-portfolio-report'].status).toBe('unavailable');
        expect(byId['backtesting-run-report'].status).toBe('unavailable');
        expect(byId['consolidated-family'].status).toBe('unavailable');
        expect(byId['consolidated-family'].reason).toContain('PFO_BACKTESTING_ENABLED=true');
        expect(byId['financial-report'].status).toBe('available');
    });

    it('fails closed on invalid counts', () => {
        expect(() => buildReportsAvailability(fullCounts({ records: -1 }))).toThrow(RangeError);
        expect(() => buildReportsAvailability(fullCounts({ goals: 1.5 }))).toThrow(RangeError);
        expect(() => buildReportsAvailability(fullCounts({ backtestingEnabled: 'yes' }))).toThrow(
            TypeError,
        );
    });
});

describe('family wealth and research payloads', () => {
    it('summarizes paper portfolios in integer paise without converting anything', () => {
        const portfolios = summarizePaperPortfolios({
            paperPortfolios: [
                {
                    paperAccountId: 'paper-1',
                    asOf: '2026-01-02T10:05:00.000Z',
                    cashMinorUnits: 9500000,
                    portfolioValueMinorUnits: 10250000,
                    positionCount: 2,
                    openOrderIds: ['paper-order-1'],
                },
            ],
        });
        expect(portfolios).toEqual([
            {
                paperAccountId: 'paper-1',
                asOf: '2026-01-02T10:05:00.000Z',
                cashMinorUnits: 9500000,
                holdingsValueMinorUnits: 750000,
                portfolioValueMinorUnits: 10250000,
                valuationMethodology:
                    'hybrid-cash-plus-holdings-latest-visible-close-or-latest-fill-price',
                positionCount: 2,
                openOrderCount: 1,
            },
        ]);
        expect(summarizePaperPortfolios({ paperPortfolios: [] })).toEqual([]);
    });

    it('rejects malformed paper portfolio payloads', () => {
        expect(() => summarizePaperPortfolios({})).toThrow(TypeError);
        expect(() =>
            summarizePaperPortfolios({
                paperPortfolios: [
                    {
                        paperAccountId: 'paper-1',
                        asOf: '2026-01-02',
                        cashMinorUnits: 1,
                        portfolioValueMinorUnits: 1,
                        positionCount: 0,
                        openOrderIds: [],
                    },
                ],
            }),
        ).toThrow(RangeError);
        expect(() =>
            summarizePaperPortfolios({
                paperPortfolios: [
                    {
                        paperAccountId: 'paper-1',
                        asOf: '2026-01-02T10:05:00.000Z',
                        cashMinorUnits: 1.5,
                        portfolioValueMinorUnits: 1,
                        positionCount: 0,
                        openOrderIds: [],
                    },
                ],
            }),
        ).toThrow(RangeError);
    });

    it('summarizes datasets and rejects malformed ones', () => {
        expect(
            summarizeDatasets({
                datasets: [
                    {
                        id: 'nse-daily-1',
                        version: 2,
                        instrument: { name: 'Example equity', symbol: 'EXAMPLE' },
                        interval: '1d',
                    },
                ],
            }),
        ).toEqual([
            {
                id: 'nse-daily-1',
                version: 2,
                instrumentName: 'Example equity',
                instrumentSymbol: 'EXAMPLE',
                interval: '1d',
            },
        ]);
        expect(() =>
            summarizeDatasets({ datasets: [{ version: 1, instrument: { name: 'x' } }] }),
        ).toThrow(RangeError);
        expect(() =>
            summarizeDatasets({
                datasets: [{ id: 'x', version: 0, instrument: { name: 'x' } }],
            }),
        ).toThrow(RangeError);
    });
});

describe('storage health', () => {
    function storage(initial = {}) {
        const store = new Map(Object.entries(initial));
        return {
            getItem: (key) => (store.has(key) ? store.get(key) : null),
            setItem: (key, value) => {
                store.set(key, String(value));
            },
            removeItem: (key) => {
                store.delete(key);
            },
        };
    }

    it('reports empty, ok and corrupt states, including the object-shaped findings log', () => {
        const store = storage({
            'pfo-os.dashboard.private.v1': JSON.stringify(records),
            'pfo-os.historical-snapshots.v1': JSON.stringify([]),
            'pfo-os.investment-accounts.v1': 'not json',
            'pfo-os.ledger-reconciliation-findings-log.v1': JSON.stringify({
                schemaVersion: 1,
                entries: [{ id: 'check-1' }],
            }),
        });
        const result = checkStorageHealth(store, [
            { namespace: 'pfo-os.dashboard.private.v1', label: 'Financial records' },
            { namespace: 'pfo-os.historical-snapshots.v1', label: 'Historical snapshots' },
            { namespace: 'pfo-os.dashboard.goals.v1', label: 'Saved goals' },
            { namespace: 'pfo-os.investment-accounts.v1', label: 'Investment accounts' },
            {
                namespace: 'pfo-os.ledger-reconciliation-findings-log.v1',
                label: 'Reconciliation findings log',
                shape: 'object',
            },
        ]);
        expect(result).toEqual([
            { key: 'pfo-os.dashboard.private.v1', label: 'Financial records', status: 'ok' },
            {
                key: 'pfo-os.historical-snapshots.v1',
                label: 'Historical snapshots',
                status: 'empty',
            },
            { key: 'pfo-os.dashboard.goals.v1', label: 'Saved goals', status: 'empty' },
            {
                key: 'pfo-os.investment-accounts.v1',
                label: 'Investment accounts',
                status: 'corrupt',
            },
            {
                key: 'pfo-os.ledger-reconciliation-findings-log.v1',
                label: 'Reconciliation findings log',
                status: 'ok',
            },
        ]);
    });
});

describe('Mission 6 dashboard wiring', () => {
    it('adds the six views to the navigation, the page and the module loader', async () => {
        const html = await readDashboardFile('index.html');
        for (const section of [
            'net-worth-view',
            'family-wealth',
            'import-management',
            'research',
            'reports',
            'settings',
        ]) {
            expect(html).toContain(`href="#${section}"`);
            expect(html).toContain(`id="${section}"`);
        }
        expect(html).toContain('<script type="module" src="./mission6-views.js"></script>');
        for (const id of [
            'net-worth-status',
            'net-worth-error',
            'net-worth-empty',
            'family-wealth-status',
            'family-wealth-error',
            'import-history-status',
            'import-history-empty',
            'research-status',
            'research-integrity',
            'reports-status',
            'settings-workspace',
            'settings-database-status',
            'settings-auth-status',
        ]) {
            expect(html).toContain(`id="${id}"`);
        }
        // The settings view documents the confirmed auth ruling
        // instead of claiming a login that does not exist.
        expect(html).toContain('Authentication is settled (owner ruling 6A, 2026-12-19)');
        expect(html).not.toContain('Owner decision D-1 is still open');
        expect(html).toContain('Token lifecycle (D-5)');
        expect(html).toContain('Non-loopback access (D-6) is not available');
        expect(html).toContain('Client certificates (D-3)');
        expect(html).toContain('OS-user / reverse-proxy authentication (D-4)');
    });

    it('lists every import route with a real anchor in the page', async () => {
        const html = await readDashboardFile('index.html');
        const ids = new Set(IMPORT_ROUTES.map((route) => route.id));
        expect(ids.size).toBe(19);
        for (const route of IMPORT_ROUTES) {
            expect(html).toContain(`id="${route.anchor.slice(1)}"`);
        }
    });

    it('wires the new views to the real local API routes', async () => {
        const module = await readDashboardFile('mission6-views.js');
        for (const path of [
            '/api/v1/backtesting/paper-portfolios',
            '/api/v1/backtesting/datasets',
            '/api/v1/backtesting/integrity',
            '/api/v1/database/status',
            '/api/v1/auth/status',
            '/api/v1/auth/session',
        ]) {
            expect(module).toContain(`'${path}'`);
        }
        expect(module).toContain('pfo:workspace-updated');
        expect(module).not.toContain('Math.random');
        expect(module).not.toContain('sample data');
    });

    it('records imports from the dashboard importers into the history log', async () => {
        const app = await readDashboardFile('app.js');
        expect(app).toContain("recordDashboardImport('workspace-backup'");
        expect(app).toContain("recordDashboardImport('records-csv'");
        const investmentCsv = await readDashboardFile('investment-csv-workspace.js');
        expect(investmentCsv).toContain("kind: 'investment-csv'");
        const backtesting = await readDashboardFile('backtesting-workspace.js');
        expect(backtesting).toContain("kind: 'backtesting-dataset'");
    });

    it('keeps the server loopback-only with no non-loopback bind', async () => {
        const serve = await readRepoFile('scripts/dashboard/serve.mjs');
        expect(serve).toContain("server.listen(port, '127.0.0.1'");
        expect(serve).toContain('isLoopbackHostname');
        expect(serve).not.toContain("'0.0.0.0'");
        expect(serve).not.toContain('"0.0.0.0"');
    });

    it('records the Mission 6 secure defaults and ruling 6A for D-1 and D-3–D-6 in the auth design doc', async () => {
        const doc = await readRepoFile('docs/architecture/IPM-08-AUTHENTICATED-DASHBOARD.md');
        expect(doc).toContain('Mission 6 secure defaults');
        expect(doc).toContain('Owner ruling 6A — auth opt-in + loopback confirmed (2026-12-19)');
        expect(doc).toContain('D-1 confirmed');
        expect(doc).toContain('D-3/D-4 not built');
        expect(doc).toContain('D-5 operator-managed as existing');
        expect(doc).toContain('D-6 loopback-only confirmed');
        expect(doc).not.toContain('D-1 stays open');
        expect(doc).not.toContain('D-1 is still open');
        expect(doc).toContain('D-3 and D-4 are deferred, not built');
        expect(doc).toContain('D-5 rotation procedure');
        expect(doc).toContain('openssl rand -hex 32');
        expect(doc).toContain('D-6 default no, enforced in code');
    });
});
