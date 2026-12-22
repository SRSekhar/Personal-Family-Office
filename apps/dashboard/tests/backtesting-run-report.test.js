import { readFile } from 'node:fs/promises';
import { beforeAll, describe, expect, it } from 'vitest';
import {
    backtestRunReportToCsv,
    renderBacktestRunReportHtml,
    validateBacktestRunReport,
} from '../backtesting-run-report.js';
import { runBacktestFromRequest } from '../../../scripts/dashboard/backtesting-run.mjs';
import {
    syntheticDataset,
    syntheticRunRequest,
} from '../../../scripts/dashboard/backtesting-run-fixture.mjs';

// The real-run cross-check below reuses the shared synthetic fixture:
// buy 10 at DEC1 (fills at the 2026-01-02 open of INR 100), sell 10 at
// DEC3 (fills at the 2026-01-04 open of INR 90), zero costs/slippage.
// Hand-calculated: final value 990,000 paise / INR 9,900, total return
// -0.01. No live market data.
// Load-sensitive timeout hardening (gap wave V): runBacktestFromRequest
// dynamically imports the built @pfo/backtesting dist graph on first
// use. Measured 2026-12-19 (IST, unloaded): the first real-run test
// took 5803ms while the remaining tests took <=13ms — module loading,
// not simulator work. Under full-suite parallel load that first-test
// load exceeded even this file's 30s per-test timeout. Warm the
// dynamic import in beforeAll so test timeouts measure the tests;
// assertions and per-test timeouts unchanged.
beforeAll(async () => {
    await import('../../../packages/backtesting/dist/index.js');
}, 60_000);

const loadDataset = async (id, version) => {
    if (id === 'dataset-1' && version === 1) {
        return syntheticDataset();
    }
    throw new RangeError('Backtest dataset version was not found.');
};

async function realRun() {
    return runBacktestFromRequest(syntheticRunRequest(), loadDataset);
}

function parseCsvLine(line) {
    const fields = [];
    let field = '';
    let quoted = false;
    for (let index = 0; index < line.length; index += 1) {
        const char = line[index];
        if (quoted) {
            if (char === '"') {
                if (line[index + 1] === '"') {
                    field += '"';
                    index += 1;
                } else {
                    quoted = false;
                }
            } else {
                field += char;
            }
        } else if (char === '"') {
            quoted = true;
        } else if (char === ',') {
            fields.push(field);
            field = '';
        } else {
            field += char;
        }
    }
    fields.push(field);
    return fields;
}

describe('backtest run report', () => {
    it('validates, renders and exports a real simulator run with its exact figures', async () => {
        const run = await realRun();
        expect(validateBacktestRunReport(run)).toBe(run);
        expect(run.runId).toBe('run-1');
        expect(run.metrics.finalPortfolioValueMinorUnits).toBe(990_000);
        expect(run.metrics.totalReturn).toBe(-0.01);

        const html = renderBacktestRunReportHtml(run, '2026-01-04T12:00:00.000Z');
        expect(html).toContain('<!doctype html>');
        expect(html).not.toContain('<script');
        expect(html).not.toContain('http://');
        expect(html).not.toContain('https://');
        expect(html).toContain('run-1');
        expect(html).toContain('simulation-v2-next-bar-open');
        expect(html).toContain('₹9,900.00');
        expect(html).toContain('₹10,000.00');
        expect(html).toContain('-1%');
        expect(html).toContain('dataset-1');
        expect(html).toContain('explicit-orders');
        expect(html).toContain('universe-1');
        expect(html).toContain('calendar-1');
        expect(html).toContain('next-bar-open');
        expect(html).toContain('PRIVATE LOCAL REPORT');
        expect(html).toContain('not a live account');
        expect(html).toContain('Run results are not persisted by the dashboard');
        expect(html).toContain('Survivorship:');
        expect(html).toContain('Corporate actions are enforced from supplied evidence');
        expect(html).toContain('No corporate-action adjustment was applied in this run.');
        // Benchmark metrics were not requested, so they stay unavailable
        // with their reasons instead of being invented.
        expect(html).toContain('Sharpe ratio');
        expect(html).toContain('Unavailable —');
        // The new research metrics are rendered with hand-checked
        // values: CAGR -65.81% (0.99 annualised over 3.42 days),
        // win rate 0% (one closed losing trade), one closed trade
        // with realised P&L of -10,000 paise.
        expect(html).toContain('CAGR');
        expect(html).toContain('Win rate');
        expect(html).toContain('Closed trades');
        expect(run.metrics.cagr).toBeCloseTo(-0.658, 3);
        expect(run.metrics.winRate).toBe(0);
        expect(run.metrics.tradeStatistics.closedTradeCount).toBe(1);
        expect(run.metrics.tradeStatistics.totalRealizedMinorUnits).toBe(-10_000);

        const csv = backtestRunReportToCsv(run);
        const lines = csv.split('\r\n').filter(Boolean);
        const header = parseCsvLine(lines[0]);
        expect(header).toHaveLength(28);
        expect(header[0]).toBe('RecordType');
        expect(header[1]).toBe('RunId');
        expect(lines[0]).toContain('RecordType,RunId,EngineVersion');
        for (const line of lines.slice(1)) expect(parseCsvLine(line)).toHaveLength(28);
        const byType = (type) => lines.filter((line) => parseCsvLine(line)[0] === type);
        expect(byType('Summary')).toHaveLength(1);
        // 5 terminal-valuation rows (ruling 1A) + 8 risk metrics + 5
        // proportions (CAGR, win rate, exposures, time in market) + 15
        // trade-statistic rows.
        expect(byType('Metric')).toHaveLength(33);
        expect(csv).toContain('CAGR');
        expect(csv).toContain('Total realised P&L (paise)');
        expect(byType('Dataset')).toHaveLength(1);
        expect(byType('Decision')).toHaveLength(4);
        expect(byType('Order')).toHaveLength(2);
        expect(byType('Holding')).toHaveLength(2);
        expect(csv).toContain('990000');
        expect(csv).toContain('-0.01');
        expect(csv).toContain('run-1');
    }, 30000);

    it('shows unavailable drawdown and XIRR with their reasons instead of inventing them', async () => {
        const run = await realRun();
        const edited = structuredClone(run);
        edited.metrics.maxDrawdown = null;
        edited.metrics.maxDrawdownUnavailableReason =
            'At least two decision valuations are required to compute maximum drawdown.';
        edited.metrics.drawdownPeakAt = null;
        edited.metrics.drawdownTroughAt = null;
        edited.metrics.drawdownRecoveryAt = null;
        edited.metrics.xirr = null;
        edited.metrics.xirrUnavailableReason =
            'XIRR requires a final valuation after the run start.';
        const html = renderBacktestRunReportHtml(edited, '2026-01-04T12:00:00.000Z');
        expect(html).toContain(
            'Unavailable — At least two decision valuations are required to compute maximum drawdown.',
        );
        expect(html).toContain(
            'Unavailable — XIRR requires a final valuation after the run start.',
        );
        const csv = backtestRunReportToCsv(edited);
        expect(csv).toContain('"Summary"');
        expect(csv).toContain('990000');
        expect(csv).toContain('-0.01');
    }, 30000);

    it('escapes instrument ids in HTML and neutralises formula text in CSV', async () => {
        const run = await realRun();
        const edited = structuredClone(run);
        const hostile = '=HYPERLINK("https://example.invalid")';
        for (const dataset of edited.datasetVersions) dataset.instrumentId = hostile;
        for (const decision of edited.decisions) {
            for (const holding of decision.holdings) holding.instrumentId = hostile;
            for (const order of decision.orders) order.instrumentId = hostile;
        }
        const html = renderBacktestRunReportHtml(edited, '2026-01-04T12:00:00.000Z');
        expect(html).not.toContain('=HYPERLINK("https://example.invalid")');
        expect(html).toContain('=HYPERLINK(&quot;https://example.invalid&quot;)');
        const csv = backtestRunReportToCsv(edited);
        expect(csv).toContain('"\'=HYPERLINK');
        expect(csv).not.toContain('"=HYPERLINK');
    }, 30000);

    it('rejects a run whose figures violate the simulator identities instead of exporting them', async () => {
        const run = await realRun();
        const edited = (mutate) => {
            const copy = structuredClone(run);
            mutate(copy);
            return copy;
        };
        expect(() =>
            validateBacktestRunReport(
                edited((copy) => {
                    copy.metrics.totalReturn = -0.02;
                }),
            ),
        ).toThrow(/total return must equal/);
        expect(() =>
            validateBacktestRunReport(
                edited((copy) => {
                    copy.currency = 'USD';
                }),
            ),
        ).toThrow(/INR/);
        expect(() =>
            validateBacktestRunReport(
                edited((copy) => {
                    copy.decisions[1].decisionAt = copy.decisions[0].decisionAt;
                }),
            ),
        ).toThrow(/strictly increasing/);
        expect(() =>
            validateBacktestRunReport(
                edited((copy) => {
                    copy.decisions[0].orders[0].shortfallQuantity = 1;
                }),
            ),
        ).toThrow(/filled plus shortfall/);
        expect(() =>
            validateBacktestRunReport(
                edited((copy) => {
                    copy.decisions[0].orders[0].executedPriceMinorUnits = null;
                }),
            ),
        ).toThrow(/executed price must be present exactly when filled/);
        expect(() =>
            validateBacktestRunReport(
                edited((copy) => {
                    copy.metrics.xirr = 0.1;
                    copy.metrics.xirrUnavailableReason = 'leftover reason';
                }),
            ),
        ).toThrow(/must carry a reason exactly when it is unavailable/);
        expect(() =>
            validateBacktestRunReport(
                edited((copy) => {
                    copy.executionTiming = 'same-bar-close';
                }),
            ),
        ).toThrow(/next-bar-open/);
        expect(() => renderBacktestRunReportHtml(run, 'not a date')).toThrow(
            /canonical UTC ISO-8601/,
        );
    }, 30000);
});

describe('backtest run report static wiring', () => {
    it('exposes the simulation-runs section, guarded exports and the corrected privacy copy', async () => {
        const dashboardRoot = new URL('../', import.meta.url);
        const [html, ui, report] = await Promise.all([
            readFile(new URL('index.html', dashboardRoot), 'utf8'),
            readFile(new URL('backtesting-run.js', dashboardRoot), 'utf8'),
            readFile(new URL('backtesting-run-report.js', dashboardRoot), 'utf8'),
        ]);
        expect(html).toContain('id="backtesting-runs"');
        expect(html).toContain('href="#backtesting-runs"');
        expect(html).toContain('id="backtesting-run-status"');
        expect(html).toContain('id="backtesting-run-detail"');
        expect(html).toContain('id="backtesting-run-request"');
        expect(html).toContain('id="backtesting-run-button"');
        expect(html).toContain('id="backtesting-run-result"');
        expect(html).toContain('id="backtesting-run-export-html"');
        expect(html).toContain('id="backtesting-run-export-csv"');
        expect(html).toContain('disabled>Download run report</button>');
        expect(html).toContain('disabled>Export run CSV</button>');
        expect(html).toContain('export the report below to keep a result');
        expect(html).toContain('<script type="module" src="./backtesting-run.js"></script>');
        expect(ui).toContain("from './backtesting-run-report.js'");
        expect(ui).toContain('renderBacktestRunReportHtml(latestRun)');
        expect(ui).toContain('backtestRunReportToCsv(latestRun)');
        expect(ui).toContain("'pfo-backtest-run-'");
        expect(ui).toContain('export the report below to keep this result');
        expect(report).toContain('export function renderBacktestRunReportHtml');
        expect(report).toContain('export function backtestRunReportToCsv');
        expect(report).toContain('export function validateBacktestRunReport');
        const ids = new Set([...html.matchAll(/\bid=["']([^"']+)["']/g)].map((match) => match[1]));
        const referencedIds = [
            ...new Set(
                [...ui.matchAll(/querySelector\(['"]#([^'"]+)['"]\)/g)].map((match) => match[1]),
            ),
        ];
        expect(
            referencedIds.filter((id) => !ids.has(id)),
            'backtesting-run selectors must exist in HTML',
        ).toEqual([]);
    });

    it('reaches the orphaned allocation and cash-ledger sections from the sidebar', async () => {
        const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
        expect(html).toContain('href="#investment-allocation-workspace"');
        expect(html).toContain('href="#investment-cash-ledger"');
        expect(html).toContain('Allocation targets');
        expect(html).toContain('Investment cash ledger');
        const navTargets = [...html.matchAll(/<a class="nav-item" href="#([^"]+)"/g)].map(
            (match) => match[1],
        );
        const ids = new Set([...html.matchAll(/\bid=["']([^"']+)["']/g)].map((match) => match[1]));
        expect(navTargets.filter((target) => !ids.has(target))).toEqual([]);
    });

    it('no longer claims the workspace stays in the browser only', async () => {
        const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
        expect(html).not.toContain('Your workspace stays in this browser.');
        expect(html).toContain('Your workspace stays on this device.');
        expect(html).toContain('Private by design');
    });
    it('ruling 1A: labels the hybrid terminal value and discloses cash, never a verified price', async () => {
        const run = await realRun();
        // Fixture sells out: terminal value is all cash (990,000 paise).
        expect(run.metrics.terminalValuation.methodology).toBe(
            'hybrid-cash-plus-holdings-latest-visible-close-or-latest-fill-price',
        );
        expect(run.metrics.terminalValuation.cashMinorUnits).toBe(990_000);
        expect(run.metrics.terminalValuation.holdingsValueMinorUnits).toBe(0);
        expect(run.metrics.finalHoldingsValueMinorUnits).toBe(0);
        expect(run.metrics.terminalValuation.isVerifiedMarketPrice).toBe(false);
        const html = renderBacktestRunReportHtml(run, '2026-01-04T12:00:00.000Z');
        expect(html).toContain('hybrid cash-adjusted, not a verified market price');
        expect(html).toContain('Final cash (cash component)');
        expect(html).toContain('Final holdings value (holdings component)');
        expect(html).toContain(
            'hybrid-cash-plus-holdings-latest-visible-close-or-latest-fill-price',
        );
        const csv = backtestRunReportToCsv(run);
        expect(csv).toContain('Terminal valuation methodology');
        expect(csv).toContain('Is verified market price: no');
        expect(csv).toContain('Final cash (paise)');
        // Tampering the breakdown into a verified-price claim is rejected.
        const tampered = structuredClone(run);
        tampered.metrics.terminalValuation.isVerifiedMarketPrice = true;
        expect(() => validateBacktestRunReport(tampered)).toThrow(/not a verified market price/i);
        const relabelled = structuredClone(run);
        relabelled.metrics.terminalValuation.methodology = 'verified-market-price';
        expect(() => validateBacktestRunReport(relabelled)).toThrow(/must not be relabelled/i);
        // Legacy run without the breakdown still renders labelled with
        // cash/holdings derived from its recorded figures.
        const legacy = structuredClone(run);
        delete legacy.metrics.terminalValuation;
        delete legacy.metrics.finalHoldingsValueMinorUnits;
        const legacyHtml = renderBacktestRunReportHtml(legacy, '2026-01-04T12:00:00.000Z');
        expect(legacyHtml).toContain('hybrid cash-adjusted, not a verified market price');
        expect(legacyHtml).toContain('Final cash (cash component)');
    });
});
