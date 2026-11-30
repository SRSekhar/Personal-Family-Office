import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
    paperPortfolioReportToCsv,
    renderPaperPortfolioReportHtml,
    validatePaperPortfolioReport,
} from '../paper-portfolio-report.js';

// Synthetic fixture only: a complete paper report for the -1% scenario
// (buy 10 at INR 100, sell 10 at INR 90, zero fees/taxes/slippage).
// Every figure below satisfies the paper identities the renderer checks:
// value 990,000 = cash 990,000 + 0 holdings; unrealised 0 = sum over
// positions; total costs 0 = fees 0 + taxes 0; value - initial -10,000
// = realised -10,000 + unrealised 0 - fees 0 - taxes 0.
function settledReport(overrides = {}) {
    return {
        paperAccountId: 'paper-1',
        currency: 'INR',
        asOf: '2026-01-04T10:05:00.000Z',
        initialCapitalMinorUnits: 1_000_000,
        cashMinorUnits: 990_000,
        positions: [],
        portfolioValueMinorUnits: 990_000,
        openOrderIds: [],
        engineVersion: 'simulation-v2-next-bar-open',
        executionTiming: 'next-bar-open',
        realizedPnlMinorUnits: -10_000,
        unrealizedPnlMinorUnits: 0,
        totalFeesMinorUnits: 0,
        totalTaxesMinorUnits: 0,
        totalSlippageMinorUnits: 0,
        totalCostsMinorUnits: 0,
        totalReturn: -0.01,
        maxDrawdown: 0.0198,
        maxDrawdownUnavailableReason: null,
        drawdownPeakAt: '2026-01-02T10:05:00.000Z',
        drawdownTroughAt: '2026-01-04T10:05:00.000Z',
        drawdownRecoveryAt: null,
        xirr: -0.7531,
        xirrUnavailableReason: null,
        volatility: null,
        volatilityUnavailableReason:
            'No metrics configuration was supplied for this paper portfolio; no benchmark or risk-adjusted metric was requested.',
        sharpeRatio: null,
        sharpeRatioUnavailableReason:
            'No metrics configuration was supplied for this paper portfolio; no benchmark or risk-adjusted metric was requested.',
        sortinoRatio: null,
        sortinoRatioUnavailableReason:
            'No metrics configuration was supplied for this paper portfolio; no benchmark or risk-adjusted metric was requested.',
        turnover: null,
        turnoverUnavailableReason:
            'No metrics configuration was supplied for this paper portfolio; no benchmark or risk-adjusted metric was requested.',
        benchmarkTotalReturn: null,
        benchmarkTotalReturnUnavailableReason:
            'No metrics configuration was supplied for this paper portfolio; no benchmark or risk-adjusted metric was requested.',
        alphaVsBenchmark: null,
        alphaVsBenchmarkUnavailableReason:
            'No metrics configuration was supplied for this paper portfolio; no benchmark or risk-adjusted metric was requested.',
        trackingError: null,
        trackingErrorUnavailableReason:
            'No metrics configuration was supplied for this paper portfolio; no benchmark or risk-adjusted metric was requested.',
        informationRatio: null,
        informationRatioUnavailableReason:
            'No metrics configuration was supplied for this paper portfolio; no benchmark or risk-adjusted metric was requested.',
        metricsPendingFillNote: null,
        orders: [
            {
                id: 'paper-order-1',
                instrumentId: 'instrument-1',
                side: 'buy',
                requestedQuantity: 10,
                placedAt: '2026-01-01T10:05:00.000Z',
                status: 'filled',
                cancelledAt: null,
                filledQuantity: 10,
                shortfallQuantity: 0,
                shortfallReasons: [],
                executionAt: '2026-01-02T00:00:00.000Z',
                executedPriceMinorUnits: 10_000,
                grossMinorUnits: 100_000,
                fixedFeeMinorUnits: 0,
                proportionalCommissionMinorUnits: 0,
                slippageMinorUnits: 0,
                taxMinorUnits: 0,
                netCashMinorUnits: -100_000,
                paperNetCashMinorUnits: -100_000,
            },
            {
                id: 'paper-order-2',
                instrumentId: 'instrument-1',
                side: 'sell',
                requestedQuantity: 10,
                placedAt: '2026-01-03T10:05:00.000Z',
                status: 'filled',
                cancelledAt: null,
                filledQuantity: 10,
                shortfallQuantity: 0,
                shortfallReasons: [],
                executionAt: '2026-01-04T00:00:00.000Z',
                executedPriceMinorUnits: 9_000,
                grossMinorUnits: 90_000,
                fixedFeeMinorUnits: 0,
                proportionalCommissionMinorUnits: 0,
                slippageMinorUnits: 0,
                taxMinorUnits: 0,
                netCashMinorUnits: 90_000,
                paperNetCashMinorUnits: 90_000,
            },
        ],
        fills: [
            {
                orderId: 'paper-order-1',
                instrumentId: 'instrument-1',
                side: 'buy',
                filledQuantity: 10,
                executionAt: '2026-01-02T00:00:00.000Z',
                executedPriceMinorUnits: 10_000,
                grossMinorUnits: 100_000,
                fixedFeeMinorUnits: 0,
                proportionalCommissionMinorUnits: 0,
                slippageMinorUnits: 0,
                taxMinorUnits: 0,
                paperNetCashMinorUnits: -100_000,
            },
            {
                orderId: 'paper-order-2',
                instrumentId: 'instrument-1',
                side: 'sell',
                filledQuantity: 10,
                executionAt: '2026-01-04T00:00:00.000Z',
                executedPriceMinorUnits: 9_000,
                grossMinorUnits: 90_000,
                fixedFeeMinorUnits: 0,
                proportionalCommissionMinorUnits: 0,
                slippageMinorUnits: 0,
                taxMinorUnits: 0,
                paperNetCashMinorUnits: 90_000,
            },
        ],
        events: [
            {
                sequence: 0,
                kind: 'account-created',
                at: '2026-01-01T00:00:00.000Z',
                paperAccountId: 'paper-1',
                orderId: null,
                instrumentId: null,
                detail: 'Paper account paper-1 created with initial virtual capital 1000000 minor units (INR).',
                filledQuantity: null,
                executedPriceMinorUnits: null,
                grossMinorUnits: null,
                feesMinorUnits: null,
                taxMinorUnits: null,
                cashMinorUnitsAfter: 1_000_000,
            },
            {
                sequence: 1,
                kind: 'order-placed',
                at: '2026-01-01T10:05:00.000Z',
                paperAccountId: 'paper-1',
                orderId: 'paper-order-1',
                instrumentId: 'instrument-1',
                detail: 'Order paper-order-1 placed: buy 10 share(s) of instrument-1.',
                filledQuantity: null,
                executedPriceMinorUnits: null,
                grossMinorUnits: null,
                feesMinorUnits: null,
                taxMinorUnits: null,
                cashMinorUnitsAfter: 1_000_000,
            },
        ],
        limitations: [
            'Paper portfolio (IPM-08.5/IPM-08.6): an isolated in-memory simulated account. No broker connection, no live order routing, no real market data, no household-ledger mutation.',
        ],
        ...overrides,
    };
}

describe('paper portfolio report', () => {
    it('renders the exact report figures as standalone script-free HTML', () => {
        const html = renderPaperPortfolioReportHtml(settledReport(), '2026-01-04T12:00:00.000Z');
        expect(html).toContain('<!doctype html>');
        expect(html).not.toContain('<script');
        expect(html).not.toContain('http://');
        expect(html).not.toContain('https://');
        expect(html).toContain('paper-1');
        expect(html).toContain('simulation-v2-next-bar-open');
        expect(html).toContain('₹9,900.00');
        expect(html).toContain('₹10,000.00');
        expect(html).toContain('-1%');
        expect(html).toContain('1.98%');
        expect(html).toContain('-75.31%');
        expect(html).toContain('-₹100.00');
        expect(html).toContain('paper-order-1');
        expect(html).toContain('paper-order-2');
        expect(html).toContain('account-created');
        expect(html).toContain('isolated in-memory simulated account');
        expect(html).toContain('PRIVATE LOCAL REPORT');
        expect(html).toContain('restarting the dashboard server discards the paper account');
    });

    it('shows unavailable XIRR and drawdown with their reasons instead of inventing them', () => {
        const report = settledReport({
            maxDrawdown: null,
            maxDrawdownUnavailableReason:
                'At least two valuations are required to compute maximum drawdown.',
            drawdownPeakAt: null,
            drawdownTroughAt: null,
            xirr: null,
            xirrUnavailableReason:
                'No decision has been settled yet, so no simulator XIRR exists for this paper portfolio.',
            metricsPendingFillNote: 'The latest replay settled a fill after the report time.',
        });
        const html = renderPaperPortfolioReportHtml(report, '2026-01-04T12:00:00.000Z');
        expect(html).toContain(
            'Unavailable — At least two valuations are required to compute maximum drawdown.',
        );
        expect(html).toContain(
            'Unavailable — No decision has been settled yet, so no simulator XIRR exists for this paper portfolio.',
        );
        expect(html).toContain(
            'Pending fill: The latest replay settled a fill after the report time.',
        );
        const csv = paperPortfolioReportToCsv(report);
        expect(csv).toContain('"Summary"');
        expect(csv).toContain('990000');
        expect(csv).toContain('-0.01');
    });

    it('escapes instrument ids in HTML and neutralises formula text in CSV', () => {
        const report = settledReport({
            cashMinorUnits: 900_000,
            portfolioValueMinorUnits: 1_010_000,
            realizedPnlMinorUnits: 0,
            unrealizedPnlMinorUnits: 10_000,
            totalReturn: 0.01,
            positions: [
                {
                    instrumentId: '=HYPERLINK("https://example.invalid")',
                    quantity: 10,
                    costBasisMinorUnits: 100_000,
                    currentPriceMinorUnits: 11_000,
                    valuedAtFillPrice: false,
                    valueMinorUnits: 110_000,
                    unrealizedPnlMinorUnits: 10_000,
                },
            ],
            orders: [],
            fills: [],
            events: [],
        });
        const html = renderPaperPortfolioReportHtml(report, '2026-01-04T12:00:00.000Z');
        expect(html).not.toContain('=HYPERLINK("https://example.invalid")');
        expect(html).toContain('=HYPERLINK(&quot;https://example.invalid&quot;)');
        const csv = paperPortfolioReportToCsv(report);
        expect(csv).toContain('"\'=HYPERLINK');
        expect(csv).not.toContain('"=HYPERLINK');
    });

    it('rejects a report whose figures violate the paper identities instead of exporting them', () => {
        expect(() =>
            validatePaperPortfolioReport(settledReport({ cashMinorUnits: 991_000 })),
        ).toThrow(/cash plus holdings value/);
        expect(() =>
            validatePaperPortfolioReport(settledReport({ totalCostsMinorUnits: 5 })),
        ).toThrow(/fees plus taxes/);
        expect(() =>
            validatePaperPortfolioReport(settledReport({ realizedPnlMinorUnits: -9_000 })),
        ).toThrow(/identity does not hold/);
        expect(() => validatePaperPortfolioReport(settledReport({ currency: 'USD' }))).toThrow(
            /INR/,
        );
        expect(() => renderPaperPortfolioReportHtml(settledReport(), 'not a date')).toThrow(
            /canonical UTC ISO-8601/,
        );
    });

    it('exports summary, position, order, fill and event rows as formula-safe CSV with fixed columns', () => {
        const csv = paperPortfolioReportToCsv(settledReport());
        const lines = csv.split('\r\n');
        expect(lines[0].split(',')).toHaveLength(23);
        expect(lines[0]).toContain('RecordType,PaperAccountId,AsOf');
        expect(lines.filter((line) => line.startsWith('"Summary"'))).toHaveLength(1);
        expect(lines.filter((line) => line.startsWith('"Order"'))).toHaveLength(2);
        expect(lines.filter((line) => line.startsWith('"Fill"'))).toHaveLength(2);
        expect(lines.filter((line) => line.startsWith('"Event"'))).toHaveLength(2);
        for (const line of lines.slice(1).filter(Boolean)) expect(line.split(',')).toHaveLength(23);
        expect(csv).toContain('990000');
        expect(csv).toContain('-0.01');
        expect(csv).toContain('-0.7531');
    });
});

describe('paper portfolio static wiring', () => {
    it('exposes the paper portfolio section, navigation, controls and guarded exports', async () => {
        const dashboardRoot = new URL('../', import.meta.url);
        const [html, ui, report] = await Promise.all([
            readFile(new URL('index.html', dashboardRoot), 'utf8'),
            readFile(new URL('paper-portfolio.js', dashboardRoot), 'utf8'),
            readFile(new URL('paper-portfolio-report.js', dashboardRoot), 'utf8'),
        ]);
        expect(html).toContain('id="paper-portfolio"');
        expect(html).toContain('href="#paper-portfolio"');
        expect(html).toContain('Paper portfolio');
        expect(html).toContain('id="paper-portfolio-status"');
        expect(html).toContain('id="paper-portfolio-detail"');
        expect(html).toContain('id="paper-portfolio-create-request"');
        expect(html).toContain('id="paper-portfolio-create-button"');
        expect(html).toContain('id="paper-portfolio-account"');
        expect(html).toContain('id="paper-portfolio-order-instrument"');
        expect(html).toContain('id="paper-portfolio-order-side"');
        expect(html).toContain('id="paper-portfolio-order-quantity"');
        expect(html).toContain('id="paper-portfolio-order-placed-at"');
        expect(html).toContain('id="paper-portfolio-order-button"');
        expect(html).toContain('id="paper-portfolio-cancel-order"');
        expect(html).toContain('id="paper-portfolio-cancel-at"');
        expect(html).toContain('id="paper-portfolio-cancel-button"');
        expect(html).toContain('id="paper-portfolio-advance-target"');
        expect(html).toContain('id="paper-portfolio-advance-button"');
        expect(html).toContain('id="paper-portfolio-refresh-button"');
        expect(html).toContain('id="paper-portfolio-list"');
        expect(html).toContain('id="paper-portfolio-report"');
        expect(html).toContain('id="paper-portfolio-export-html"');
        expect(html).toContain('id="paper-portfolio-export-csv"');
        expect(html).toContain('<script type="module" src="./paper-portfolio.js"></script>');
        expect(html).toContain('restarting the dashboard discards them');
        expect(html).toContain('never reads or writes your real investment ledger');
        expect(ui).toContain("from './paper-portfolio-report.js'");
        expect(ui).toContain('renderPaperPortfolioReportHtml(latestReport)');
        expect(ui).toContain('paperPortfolioReportToCsv(latestReport)');
        expect(ui).toContain("'/api/v1/backtesting/paper-portfolios'");
        expect(ui).toContain("'pfo-paper-portfolio-'");
        expect(report).toContain('export function renderPaperPortfolioReportHtml');
        expect(report).toContain('export function paperPortfolioReportToCsv');
        const ids = new Set([...html.matchAll(/\bid=["']([^"']+)["']/g)].map((match) => match[1]));
        const referencedIds = [
            ...new Set(
                [...ui.matchAll(/querySelector\(['"]#([^'"]+)['"]\)/g)].map((match) => match[1]),
            ),
        ];
        expect(
            referencedIds.filter((id) => !ids.has(id)),
            'paper portfolio selectors must exist in HTML',
        ).toEqual([]);
    });

    it('no longer claims corporate actions are unsupported or unenforced in the simulation UI', async () => {
        const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
        expect(html).not.toContain('Corporate actions are not supported');
        expect(html).not.toContain('not enforced');
        expect(html).toContain('Corporate actions are enforced from supplied evidence');
        expect(html).toContain('split restatement and dividend cash credit are not modelled');
    });
});
