import { backtestRunReportToCsv, renderBacktestRunReportHtml } from './backtesting-run-report.js';
import {
    equityCurveFigure,
    quantSection,
    runRiskRows,
    strategyOverviewRows,
} from './backtesting-quant-screen.js';

const statusNode = document.querySelector('#backtesting-run-status');
const detailNode = document.querySelector('#backtesting-run-detail');
const requestNode = document.querySelector('#backtesting-run-request');
const runButton = document.querySelector('#backtesting-run-button');
const resultNode = document.querySelector('#backtesting-run-result');
const exportHtmlButton = document.querySelector('#backtesting-run-export-html');
const exportCsvButton = document.querySelector('#backtesting-run-export-csv');

let latestRun = null;

// Synthetic example request only: replace every dataset ID, instrument,
// timestamp, universe, calendar and order with evidence-backed values for
// an already-imported dataset. The strategy descriptor is NOT part of
// this JSON — the server derives the explicit-orders strategy from the
// `orders` below, so a caller-supplied descriptor could never disagree
// with what ran. Cost-model digests below are 64-hex placeholders;
// replace them with the digests of the cost model actually used.
requestNode.value = JSON.stringify(
    {
        configuration: {
            id: 'synthetic-run-1',
            startAt: '2026-01-01T00:00:00.000Z',
            endAt: '2026-01-04T23:59:59.000Z',
            recordedAtCutoff: '2026-01-10T00:00:00.000Z',
            currency: 'INR',
            initialCapital: { amount: 10000, currency: 'INR' },
            datasetIds: ['dataset-1'],
            universeId: 'universe-1',
            universeVersion: 1,
            universeSelection: 'point-in-time',
            survivorshipBiasAcknowledged: false,
            calendarId: 'calendar-1',
            calendarVersion: 1,
            execution: {
                signalTiming: 'bar-close',
                fillTiming: 'next-bar-open',
                orderType: 'market',
                slippageBasisPoints: 0,
                maxVolumeParticipation: 1,
                missingVolumePolicy: 'reject-order',
                insufficientVolumePolicy: 'partial-fill',
                unfilledRemainderPolicy: 'expire',
            },
            costModel: {
                id: 'costs-1',
                version: '1',
                currency: 'INR',
                implementationDigest: 'a'.repeat(64),
                parametersDigest: 'a'.repeat(64),
            },
            pointInTimeRequired: false,
            corporateActionPolicy: 'reject-any-action',
        },
        universe: {
            id: 'universe-1',
            version: 1,
            name: 'Synthetic universe',
            pointInTimeComplete: true,
            recordedAt: '2026-01-01T00:00:00.000Z',
            memberships: [
                {
                    id: 'membership-1',
                    instrumentId: 'instrument-1',
                    status: 'included',
                    effectiveFrom: '2025-01-01T00:00:00.000Z',
                    availableAt: '2025-01-01T00:00:00.000Z',
                    recordedAt: '2026-01-01T00:00:00.000Z',
                    sourceEvidenceId: 'synthetic-evidence-1',
                },
            ],
        },
        calendar: {
            id: 'calendar-1',
            version: 1,
            exchange: 'NSE',
            interval: '1d',
            marketTimeZone: 'Asia/Kolkata',
            sourceName: 'Synthetic calendar',
            sourceEvidenceId: 'synthetic-calendar-evidence',
            recordedAt: '2026-01-01T00:00:00.000Z',
            coverage: {
                startAt: '2025-12-31T00:00:00.000Z',
                endAt: '2026-01-04T23:59:59.000Z',
                expectedBarEndAt: [
                    '2026-01-01T10:00:00.000Z',
                    '2026-01-02T10:00:00.000Z',
                    '2026-01-03T10:00:00.000Z',
                    '2026-01-04T10:00:00.000Z',
                ],
            },
        },
        datasetSelections: [{ id: 'dataset-1', version: 1 }],
        decisionTimes: [
            '2026-01-01T10:05:00.000Z',
            '2026-01-02T10:05:00.000Z',
            '2026-01-03T10:05:00.000Z',
            '2026-01-04T10:05:00.000Z',
        ],
        orders: {
            '2026-01-01T10:05:00.000Z': [
                { instrumentId: 'instrument-1', side: 'buy', quantity: 10 },
            ],
            '2026-01-03T10:05:00.000Z': [
                { instrumentId: 'instrument-1', side: 'sell', quantity: 10 },
            ],
        },
        executionAssumptions: {
            fixedFeeMinorUnits: 0,
            proportionalCommissionBasisPoints: 0,
            slippageBasisPoints: 0,
            partialFillPolicy: 'partial-fill',
        },
    },
    null,
    2,
);

function status(text, detail) {
    statusNode.textContent = text;
    detailNode.textContent = detail;
}

function formatInr(minorUnits) {
    return (
        '₹' +
        (minorUnits / 100).toLocaleString('en-IN', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
        })
    );
}

function formatPercent(value) {
    return value === null || value === undefined ? 'Unavailable' : (value * 100).toFixed(2) + '%';
}

function formatMetric(value, unavailableReason) {
    return value === null || value === undefined
        ? 'Unavailable — ' + (unavailableReason || 'no reason recorded')
        : formatPercent(value);
}

function formatRatio(value, unavailableReason) {
    return value === null || value === undefined
        ? 'Unavailable — ' + (unavailableReason || 'no reason recorded')
        : Number(value).toFixed(2);
}

function textCell(value) {
    const cell = document.createElement('td');
    cell.textContent = value;
    return cell;
}

function renderRun(run) {
    latestRun = run;
    exportHtmlButton.disabled = false;
    exportCsvButton.disabled = false;
    resultNode.replaceChildren();
    const summary = document.createElement('div');
    summary.className = 'backtesting-run-summary';
    const metrics = run.metrics;
    const summaryItems = [
        ['Engine', run.engineVersion + ' · ' + run.executionTiming],
        ['Run ID', run.runId],
        [
            'Final portfolio value (hybrid cash-adjusted, not a verified market price)',
            formatInr(metrics.finalPortfolioValueMinorUnits),
        ],
        ['Final cash (cash component)', formatInr(metrics.finalCashMinorUnits)],
        [
            'Final holdings value (holdings component)',
            formatInr(
                metrics.terminalValuation?.holdingsValueMinorUnits ??
                    metrics.finalHoldingsValueMinorUnits ??
                    metrics.finalPortfolioValueMinorUnits - metrics.finalCashMinorUnits,
            ),
        ],
        [
            'Terminal valuation methodology',
            metrics.terminalValuation?.methodology ??
                'hybrid-cash-plus-holdings-latest-visible-close-or-latest-fill-price',
        ],
        ['Total return', formatMetric(metrics.totalReturn, metrics.totalReturnUnavailableReason)],
        [
            'Maximum drawdown',
            formatMetric(metrics.maxDrawdown, metrics.maxDrawdownUnavailableReason),
        ],
        ['XIRR', formatMetric(metrics.xirr, metrics.xirrUnavailableReason)],
        [
            'CAGR (annualised from run start to last decision)',
            formatMetric(metrics.cagr, metrics.cagrUnavailableReason),
        ],
        ['Win rate', formatMetric(metrics.winRate, metrics.winRateUnavailableReason)],
        [
            'Average exposure',
            formatMetric(metrics.averageExposure, metrics.averageExposureUnavailableReason),
        ],
        [
            'Maximum exposure',
            formatMetric(metrics.maxExposure, metrics.maxExposureUnavailableReason),
        ],
        [
            'Time in market',
            formatMetric(metrics.timeInMarket, metrics.timeInMarketUnavailableReason),
        ],
        ['Volatility', formatMetric(metrics.volatility, metrics.volatilityUnavailableReason)],
        ['Sharpe ratio', formatRatio(metrics.sharpeRatio, metrics.sharpeRatioUnavailableReason)],
        ['Sortino ratio', formatRatio(metrics.sortinoRatio, metrics.sortinoRatioUnavailableReason)],
        ['Turnover', formatRatio(metrics.turnover, metrics.turnoverUnavailableReason)],
        [
            'Benchmark return',
            formatMetric(
                metrics.benchmarkTotalReturn,
                metrics.benchmarkTotalReturnUnavailableReason,
            ),
        ],
        [
            'Alpha vs benchmark',
            formatMetric(metrics.alphaVsBenchmark, metrics.alphaVsBenchmarkUnavailableReason),
        ],
        [
            'Tracking error',
            formatMetric(metrics.trackingError, metrics.trackingErrorUnavailableReason),
        ],
        ['Closed trades', String(metrics.tradeStatistics.closedTradeCount)],
        [
            'Total realised P&L',
            formatInr(metrics.tradeStatistics.totalRealizedMinorUnits) +
                ' (' +
                metrics.tradeStatistics.winningTradeCount +
                ' wins, ' +
                metrics.tradeStatistics.losingTradeCount +
                ' losses, ' +
                metrics.tradeStatistics.breakevenTradeCount +
                ' breakeven)',
        ],
        ['Total costs', formatInr(metrics.totalCostsMinorUnits)],
        ['Total slippage', formatInr(metrics.totalSlippageMinorUnits)],
    ];
    for (const [label, value] of summaryItems) {
        const item = document.createElement('div');
        const heading = document.createElement('strong');
        heading.textContent = label;
        const text = document.createElement('span');
        text.textContent = value;
        item.append(heading, text);
        summary.append(item);
    }
    resultNode.append(summary);
    resultNode.append(
        quantSection(
            'Strategy overview',
            strategyOverviewRows(run),
            'Strategy identity is the descriptor the server derived for this run; digests identify the implementation and parameters that produced the result below.',
        ),
        equityCurveFigure(
            run.decisions,
            'Equity curve for simulation run ' + run.runId + ' from stored decision values',
        ),
        quantSection(
            'Risk dashboard (stored run metrics)',
            runRiskRows(metrics),
            'Risk figures are the metrics stored with this run, with their recorded unavailable reasons. Nothing here is a risk score, ranking or recommendation.',
        ),
    );

    const tableWrap = document.createElement('div');
    tableWrap.className = 'table-wrap backtesting-run-table';
    const table = document.createElement('table');
    const caption = document.createElement('caption');
    caption.textContent =
        'Per-decision audit trail. A decision’s own orders are pending until their fill session opens, so cash and holdings at that decision reflect earlier fills only.';
    table.append(caption);
    const head = document.createElement('thead');
    const headRow = document.createElement('tr');
    for (const heading of ['Decision', 'Cash', 'Holdings', 'Portfolio value', 'Orders']) {
        const cell = document.createElement('th');
        cell.textContent = heading;
        headRow.append(cell);
    }
    head.append(headRow);
    const body = document.createElement('tbody');
    for (const decision of run.decisions) {
        const row = document.createElement('tr');
        const holdings = decision.holdings.length
            ? decision.holdings
                  .map((holding) => holding.instrumentId + ' × ' + holding.quantity)
                  .join(', ')
            : '—';
        const orders = decision.orders.length
            ? decision.orders
                  .map(
                      (order) =>
                          order.side +
                          ' ' +
                          order.instrumentId +
                          ' ' +
                          order.filledQuantity +
                          '/' +
                          order.requestedQuantity +
                          ' · ' +
                          order.status +
                          (order.executionAt ? ' · filled ' + order.executionAt : ' · unfilled') +
                          (order.executedPriceMinorUnits === null
                              ? ''
                              : ' @ ' + formatInr(order.executedPriceMinorUnits)) +
                          (order.shortfallReasons.length
                              ? ' · ' + order.shortfallReasons.join(' ')
                              : ''),
                  )
                  .join(' | ')
            : 'No orders';
        row.append(
            textCell(decision.decisionAt),
            textCell(formatInr(decision.cashMinorUnits)),
            textCell(holdings),
            textCell(formatInr(decision.portfolioValueMinorUnits)),
            textCell(orders),
        );
        body.append(row);
    }
    table.append(head, body);
    tableWrap.append(table);
    resultNode.append(tableWrap);

    const addList = (headingText, items) => {
        if (!items.length) return;
        const heading = document.createElement('h3');
        heading.textContent = headingText;
        const list = document.createElement('ul');
        list.className = 'backtesting-run-list';
        for (const item of items) {
            const entry = document.createElement('li');
            entry.textContent = item;
            list.append(entry);
        }
        resultNode.append(heading, list);
    };
    const survivorship = document.createElement('p');
    survivorship.className = 'financial-health-note';
    survivorship.textContent = 'Survivorship: ' + run.survivorshipBiasStatement;
    resultNode.append(survivorship);
    addList('Limitations and disclosures', [...run.limitations, ...run.disclosures]);
    const corporate = document.createElement('p');
    corporate.className = 'financial-health-note';
    corporate.textContent = run.corporateActionLimitation;
    resultNode.append(corporate);
    const timing = document.createElement('p');
    timing.className = 'financial-health-note';
    timing.textContent = run.executionTimingLimitation;
    resultNode.append(timing);
}

runButton.addEventListener('click', async () => {
    let request;
    try {
        request = JSON.parse(requestNode.value);
    } catch {
        status('Run rejected', 'The run request is not valid JSON.');
        return;
    }
    runButton.disabled = true;
    status('Running…', 'The simulation runs locally against already-imported datasets only.');
    try {
        const response = await fetch('/api/v1/backtesting/runs', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(request),
        });
        let body;
        try {
            body = await response.json();
        } catch {
            body = { error: 'Invalid server response' };
        }
        if (!response.ok) throw new Error(body.error || 'Run failed');
        renderRun(body.run);
        status(
            'Run complete',
            'Engine ' +
                body.run.engineVersion +
                ' · final hybrid cash-adjusted value (cash ' +
                formatInr(body.run.metrics.finalCashMinorUnits) +
                ' + holdings; not a verified market price) ' +
                formatInr(body.run.metrics.finalPortfolioValueMinorUnits) +
                (body.runStored
                    ? ' · stored in run history as ' + body.runId + '.'
                    : body.runStorageError
                      ? ' · NOT stored: ' + body.runStorageError
                      : ' · run results are not persisted; export the report below to keep this result.'),
        );
    } catch (error) {
        resultNode.replaceChildren();
        latestRun = null;
        exportHtmlButton.disabled = true;
        exportCsvButton.disabled = true;
        status('Run failed', error.message);
    } finally {
        runButton.disabled = false;
    }
});

function download(filename, content, type) {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.hidden = true;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

exportHtmlButton.addEventListener('click', () => {
    if (!latestRun) return;
    download(
        'pfo-backtest-run-' + latestRun.runId + '.html',
        renderBacktestRunReportHtml(latestRun),
        'text/html;charset=utf-8',
    );
});

exportCsvButton.addEventListener('click', () => {
    if (!latestRun) return;
    download(
        'pfo-backtest-run-' + latestRun.runId + '.csv',
        backtestRunReportToCsv(latestRun),
        'text/csv;charset=utf-8',
    );
});
