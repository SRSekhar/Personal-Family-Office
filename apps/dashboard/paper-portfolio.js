import {
    paperPortfolioReportToCsv,
    renderPaperPortfolioReportHtml,
} from './paper-portfolio-report.js';
import { paperAllocationRows, paperRiskRows, quantSection } from './backtesting-quant-screen.js';

const statusNode = document.querySelector('#paper-portfolio-status');
const detailNode = document.querySelector('#paper-portfolio-detail');
const createNode = document.querySelector('#paper-portfolio-create-request');
const createButton = document.querySelector('#paper-portfolio-create-button');
const accountNode = document.querySelector('#paper-portfolio-account');
const listNode = document.querySelector('#paper-portfolio-list');
const orderInstrumentNode = document.querySelector('#paper-portfolio-order-instrument');
const orderSideNode = document.querySelector('#paper-portfolio-order-side');
const orderQuantityNode = document.querySelector('#paper-portfolio-order-quantity');
const orderPlacedAtNode = document.querySelector('#paper-portfolio-order-placed-at');
const orderButton = document.querySelector('#paper-portfolio-order-button');
const cancelOrderNode = document.querySelector('#paper-portfolio-cancel-order');
const cancelAtNode = document.querySelector('#paper-portfolio-cancel-at');
const cancelButton = document.querySelector('#paper-portfolio-cancel-button');
const advanceTargetNode = document.querySelector('#paper-portfolio-advance-target');
const advanceButton = document.querySelector('#paper-portfolio-advance-button');
const refreshButton = document.querySelector('#paper-portfolio-refresh-button');
const reportNode = document.querySelector('#paper-portfolio-report');
const exportHtmlButton = document.querySelector('#paper-portfolio-export-html');
const exportCsvButton = document.querySelector('#paper-portfolio-export-csv');

let latestReport = null;

// Synthetic example request only: replace every dataset ID, instrument,
// timestamp, universe, calendar and decision time with evidence-backed
// values for a dataset you have already imported. The strategy
// descriptor is NOT part of this JSON — the server derives the
// paper-portfolio strategy from the account skeleton. Cost-model
// digests below are 64-hex placeholders; replace them with the digests
// of the cost model actually used. Tax rates are explicit zeros: no
// Indian tax rate is hardcoded or assumed.
createNode.value = JSON.stringify(
    {
        paperAccountId: 'paper-1',
        initialCapitalMinorUnits: 1000000,
        configuration: {
            id: 'run-1',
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
        executionAssumptions: {
            fixedFeeMinorUnits: 0,
            proportionalCommissionBasisPoints: 0,
            slippageBasisPoints: 0,
            partialFillPolicy: 'partial-fill',
        },
        taxConfiguration: {
            buyBasisPoints: 0,
            sellBasisPoints: 0,
            description: 'Explicit zero on buys and sells; no capital-gains tax modelled.',
        },
        // Optional explicit pre-trade risk limits (paise / bps / counts).
        // Absent means unconstrained; nothing is defaulted.
        riskLimits: { maxOrderValueMinorUnits: 500000, maxOpenOrders: 10 },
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

function textCell(value) {
    const cell = document.createElement('td');
    cell.textContent = value;
    return cell;
}

function currentAccountId() {
    const id = accountNode.value.trim();
    if (!id)
        throw new Error(
            'Enter a paper account id first — create an account below, or type the id of an existing one.',
        );
    return id;
}

async function request(path, options) {
    const response = await fetch('/api/v1/backtesting/paper-portfolios' + path, options);
    let body;
    try {
        body = await response.json();
    } catch {
        body = { error: 'Invalid server response' };
    }
    if (!response.ok) throw new Error(body.error || 'Request failed');
    return body;
}

function renderReport(report) {
    latestReport = report;
    exportHtmlButton.disabled = false;
    exportCsvButton.disabled = false;
    reportNode.replaceChildren();
    const summary = document.createElement('div');
    summary.className = 'backtesting-run-summary';
    const summaryItems = [
        ['Paper account', report.paperAccountId],
        ['Paper time', report.asOf],
        ['Cash (virtual, cash component)', formatInr(report.cashMinorUnits)],
        [
            'Holdings value (holdings component)',
            formatInr(
                report.valuationBreakdown?.holdingsValueMinorUnits ??
                    report.holdingsValueMinorUnits ??
                    report.portfolioValueMinorUnits - report.cashMinorUnits,
            ),
        ],
        [
            'Total portfolio value (hybrid cash-adjusted, not a verified market price)',
            formatInr(report.portfolioValueMinorUnits),
        ],
        [
            'Valuation methodology',
            report.valuationBreakdown?.methodology ??
                'hybrid-cash-plus-holdings-latest-visible-close-or-latest-fill-price',
        ],
        ['Total return', formatPercent(report.totalReturn)],
        ['Maximum drawdown', formatMetric(report.maxDrawdown, report.maxDrawdownUnavailableReason)],
        ['XIRR', formatMetric(report.xirr, report.xirrUnavailableReason)],
        ['Realised P&L', formatInr(report.realizedPnlMinorUnits)],
        ['Unrealised P&L', formatInr(report.unrealizedPnlMinorUnits)],
        ['Fees', formatInr(report.totalFeesMinorUnits)],
        ['Taxes', formatInr(report.totalTaxesMinorUnits)],
        ['Total costs', formatInr(report.totalCostsMinorUnits)],
        ['Slippage', formatInr(report.totalSlippageMinorUnits)],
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
    reportNode.append(summary);
    reportNode.append(
        quantSection(
            'Paper allocation (reported position values)',
            paperAllocationRows(report).length
                ? paperAllocationRows(report)
                : [['Positions', 'No open positions at the report time']],
            'Shares are presentation arithmetic on the reported paise values (hybrid cash-adjusted total, not a verified market price); no price is fetched or estimated.',
        ),
        quantSection(
            'Paper risk dashboard',
            paperRiskRows(report),
            'Exposure and concentration are descriptive shares of the reported total. Engine metrics are shown as reported; Day 4 configured limits, trading state and breach alerts are disclosed unavailable above because the dashboard paper payload does not carry them. Nothing here is a risk score or recommendation.',
        ),
    );

    if (report.metricsPendingFillNote) {
        const note = document.createElement('p');
        note.className = 'financial-health-note';
        note.textContent = 'Pending fill: ' + report.metricsPendingFillNote;
        reportNode.append(note);
    }

    const addTable = (headingText, headings, rows, emptyText) => {
        const heading = document.createElement('h3');
        heading.textContent = headingText;
        const wrap = document.createElement('div');
        wrap.className = 'table-wrap backtesting-run-table';
        const table = document.createElement('table');
        const head = document.createElement('thead');
        const headRow = document.createElement('tr');
        for (const headingCell of headings) {
            const cell = document.createElement('th');
            cell.textContent = headingCell;
            headRow.append(cell);
        }
        head.append(headRow);
        const body = document.createElement('tbody');
        if (!rows.length) {
            const row = document.createElement('tr');
            const cell = document.createElement('td');
            cell.colSpan = headings.length;
            cell.textContent = emptyText;
            row.append(cell);
            body.append(row);
        } else {
            for (const row of rows) body.append(row);
        }
        table.append(head, body);
        wrap.append(table);
        reportNode.append(heading, wrap);
    };
    const orderRow = (order) => {
        const row = document.createElement('tr');
        row.append(
            textCell(order.id),
            textCell(order.instrumentId),
            textCell(order.side),
            textCell(String(order.requestedQuantity)),
            textCell(String(order.filledQuantity)),
            textCell(String(order.shortfallQuantity)),
            textCell(order.status),
            textCell(order.executionAt ?? '—'),
            textCell(
                order.executedPriceMinorUnits === null
                    ? '—'
                    : formatInr(order.executedPriceMinorUnits),
            ),
            textCell(formatInr(order.grossMinorUnits)),
            textCell(formatInr(order.taxMinorUnits)),
            textCell(order.shortfallReasons.join(' ') || '—'),
        );
        return row;
    };
    addTable(
        'Positions',
        [
            'Instrument',
            'Quantity',
            'Cost basis',
            'Current price',
            'Value',
            'Unrealised P&L',
            'Valuation',
        ],
        report.positions.map((position) => {
            const row = document.createElement('tr');
            row.append(
                textCell(position.instrumentId),
                textCell(String(position.quantity)),
                textCell(formatInr(position.costBasisMinorUnits)),
                textCell(formatInr(position.currentPriceMinorUnits)),
                textCell(formatInr(position.valueMinorUnits)),
                textCell(formatInr(position.unrealizedPnlMinorUnits)),
                textCell(
                    position.valuedAtFillPrice
                        ? 'Latest fill price (no visible bar)'
                        : 'Latest visible close',
                ),
            );
            return row;
        }),
        'No open positions at the report time.',
    );
    addTable(
        'Orders',
        [
            'Order',
            'Instrument',
            'Side',
            'Requested',
            'Filled',
            'Shortfall',
            'Status',
            'Executed',
            'Price',
            'Gross',
            'Tax',
            'Shortfall reasons',
        ],
        report.orders.map(orderRow),
        'No orders were placed.',
    );
    addTable(
        'Fills',
        [
            'Order',
            'Instrument',
            'Side',
            'Filled',
            'Executed',
            'Price',
            'Gross',
            'Fees',
            'Slippage',
            'Tax',
            'Net cash',
        ],
        report.fills.map((fill) => {
            const row = document.createElement('tr');
            row.append(
                textCell(fill.orderId),
                textCell(fill.instrumentId),
                textCell(fill.side),
                textCell(String(fill.filledQuantity)),
                textCell(fill.executionAt),
                textCell(formatInr(fill.executedPriceMinorUnits)),
                textCell(formatInr(fill.grossMinorUnits)),
                textCell(
                    formatInr(fill.fixedFeeMinorUnits + fill.proportionalCommissionMinorUnits),
                ),
                textCell(formatInr(fill.slippageMinorUnits)),
                textCell(formatInr(fill.taxMinorUnits)),
                textCell(formatInr(fill.paperNetCashMinorUnits)),
            );
            return row;
        }),
        'No fills have settled.',
    );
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
        reportNode.append(heading, list);
    };
    addList('Limitations and disclosures', report.limitations);
}

async function refreshList() {
    try {
        const body = await request('', { method: 'GET' });
        listNode.replaceChildren();
        if (!body.paperPortfolios.length) {
            const empty = document.createElement('p');
            empty.className = 'empty-state';
            empty.textContent = 'No paper portfolios exist in this server session.';
            listNode.append(empty);
            return;
        }
        for (const item of body.paperPortfolios) {
            const article = document.createElement('article');
            article.className = 'backtesting-dataset';
            const info = document.createElement('div');
            const title = document.createElement('strong');
            title.textContent = item.paperAccountId + ' · as of ' + item.asOf;
            const meta = document.createElement('small');
            meta.textContent =
                'Value ' +
                formatInr(item.portfolioValueMinorUnits) +
                ' · cash ' +
                formatInr(item.cashMinorUnits) +
                ' · ' +
                item.positionCount +
                ' position(s) · ' +
                item.openOrderIds.length +
                ' open order(s)';
            const action = document.createElement('button');
            action.type = 'button';
            action.className = 'button button-secondary button-small';
            action.textContent = 'Show report';
            action.setAttribute(
                'aria-label',
                'Show paper report for account ' + item.paperAccountId,
            );
            action.addEventListener('click', async () => {
                try {
                    accountNode.value = item.paperAccountId;
                    const result = await request('/' + encodeURIComponent(item.paperAccountId), {
                        method: 'GET',
                    });
                    renderReport(result.paperPortfolio);
                    status(
                        'Report loaded',
                        'Paper account ' +
                            item.paperAccountId +
                            ' · value ' +
                            formatInr(result.paperPortfolio.portfolioValueMinorUnits) +
                            '.',
                    );
                } catch (error) {
                    status('Report failed', error.message);
                }
            });
            info.append(title, meta);
            article.append(info, action);
            listNode.append(article);
        }
    } catch (error) {
        listNode.replaceChildren();
        const failed = document.createElement('p');
        failed.className = 'empty-state';
        failed.textContent = 'Paper portfolios could not be listed: ' + error.message;
        listNode.append(failed);
    }
}

async function refreshReport() {
    const id = currentAccountId();
    const result = await request('/' + encodeURIComponent(id), { method: 'GET' });
    renderReport(result.paperPortfolio);
    status(
        'Report loaded',
        'Paper account ' +
            id +
            ' · value ' +
            formatInr(result.paperPortfolio.portfolioValueMinorUnits) +
            '.',
    );
}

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

createButton.addEventListener('click', async () => {
    let createRequest;
    try {
        createRequest = JSON.parse(createNode.value);
    } catch {
        status('Account rejected', 'The create request is not valid JSON.');
        return;
    }
    createButton.disabled = true;
    status(
        'Creating…',
        'The paper account is created locally against already-imported datasets only.',
    );
    try {
        const body = await request('', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(createRequest),
        });
        accountNode.value = body.paperPortfolio.paperAccountId;
        renderReport(body.paperPortfolio);
        await refreshList();
        status(
            'Account created',
            'Paper account ' +
                body.paperPortfolio.paperAccountId +
                ' · virtual capital ' +
                formatInr(body.paperPortfolio.initialCapitalMinorUnits) +
                ' · persisted locally; restored after a server restart. Live trading disabled.',
        );
    } catch (error) {
        status('Account creation failed', error.message);
    } finally {
        createButton.disabled = false;
    }
});

orderButton.addEventListener('click', async () => {
    orderButton.disabled = true;
    try {
        const quantity = Number(orderQuantityNode.value);
        if (!Number.isSafeInteger(quantity) || quantity <= 0)
            throw new Error('Order quantity must be a positive whole number of shares.');
        const id = currentAccountId();
        const body = await request('/' + encodeURIComponent(id) + '/orders', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                instrumentId: orderInstrumentNode.value.trim(),
                side: orderSideNode.value,
                quantity,
                placedAt: orderPlacedAtNode.value.trim(),
            }),
        });
        status(
            'Order placed',
            'Order ' +
                body.order.id +
                ' is open; it fills at the next eligible session open once the account is advanced past it.',
        );
        await refreshReport();
    } catch (error) {
        status('Order failed', error.message);
    } finally {
        orderButton.disabled = false;
    }
});

cancelButton.addEventListener('click', async () => {
    cancelButton.disabled = true;
    try {
        const id = currentAccountId();
        const orderId = cancelOrderNode.value.trim();
        if (!orderId) throw new Error('Enter the order id to cancel.');
        const body = await request('/' + encodeURIComponent(id) + '/cancel', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ orderId, cancelledAt: cancelAtNode.value.trim() }),
        });
        status(
            'Order cancelled',
            'Order ' +
                body.order.id +
                ' was cancelled before its fill session opened; it will never fill.',
        );
        await refreshReport();
    } catch (error) {
        status('Cancellation failed', error.message);
    } finally {
        cancelButton.disabled = false;
    }
});

advanceButton.addEventListener('click', async () => {
    advanceButton.disabled = true;
    try {
        const id = currentAccountId();
        const body = await request('/' + encodeURIComponent(id) + '/advance', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ target: advanceTargetNode.value.trim() }),
        });
        status(
            'Advanced',
            'Paper time is now ' +
                body.paperPortfolio.asOf +
                ' · value ' +
                formatInr(body.paperPortfolio.portfolioValueMinorUnits) +
                '.',
        );
        await refreshReport();
    } catch (error) {
        status('Advance failed', error.message);
    } finally {
        advanceButton.disabled = false;
    }
});

refreshButton.addEventListener('click', async () => {
    try {
        await refreshReport();
        await refreshList();
    } catch (error) {
        status('Report failed', error.message);
    }
});

exportHtmlButton.addEventListener('click', () => {
    if (!latestReport) return;
    download(
        'pfo-paper-portfolio-' +
            latestReport.paperAccountId +
            '-' +
            latestReport.asOf.slice(0, 10) +
            '.html',
        renderPaperPortfolioReportHtml(latestReport),
        'text/html;charset=utf-8',
    );
});

exportCsvButton.addEventListener('click', () => {
    if (!latestReport) return;
    download(
        'pfo-paper-portfolio-' +
            latestReport.paperAccountId +
            '-' +
            latestReport.asOf.slice(0, 10) +
            '.csv',
        paperPortfolioReportToCsv(latestReport),
        'text/csv;charset=utf-8',
    );
});

// Risk controls + strategy signals (closure P1). All paper-only:
// these routes never enable live trading or reach a broker.
const controlAtNode = document.querySelector('#paper-portfolio-control-at');
const controlReasonNode = document.querySelector('#paper-portfolio-control-reason');
const riskOutputNode = document.querySelector('#paper-portfolio-risk-output');
async function paperControl(action) {
    const id = currentAccountId();
    const body = await request('/' + encodeURIComponent(id) + '/' + action, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            at: controlAtNode.value.trim(),
            reason: controlReasonNode.value.trim(),
        }),
    });
    status(
        'Trading control applied',
        'Paper trading state: ' + body.tradingControl.tradingState + ' · live trading disabled.',
    );
    if (riskOutputNode) {
        riskOutputNode.textContent =
            'Trading state ' +
            body.tradingControl.tradingState +
            (body.tradingControl.cancelledOrderIds
                ? ' · cancelled open orders: ' +
                  (body.tradingControl.cancelledOrderIds.join(', ') || 'none')
                : '');
    }
    await refreshReport();
}
for (const [selector, action] of [
    ['#paper-portfolio-pause-button', 'pause'],
    ['#paper-portfolio-resume-button', 'resume'],
    ['#paper-portfolio-kill-button', 'kill-switch'],
    ['#paper-portfolio-reset-kill-button', 'reset-kill-switch'],
]) {
    document.querySelector(selector)?.addEventListener('click', async () => {
        try {
            await paperControl(action);
        } catch (error) {
            status('Trading control failed', error.message);
        }
    });
}
document.querySelector('#paper-portfolio-risk-button')?.addEventListener('click', async () => {
    try {
        const id = currentAccountId();
        const body = await request('/' + encodeURIComponent(id) + '/risk', { method: 'GET' });
        const a = body.paperRisk.assessment;
        if (riskOutputNode) {
            riskOutputNode.textContent =
                'State ' +
                body.paperRisk.tradingControl.tradingState +
                ' · exposure ' +
                formatInr(a.holdingsValueMinorUnits) +
                ' · open orders ' +
                a.openOrderCount +
                ' � pending sells (contingent, excluded from buying power) ' +
                (a.contingentProceedsMinorUnits == null ? 'unpriced' : formatInr(a.contingentProceedsMinorUnits)) +
                ' · breaches: ' +
                (a.breaches.map((b) => b.code).join(', ') || 'none') +
                ' · live trading disabled.';
        }
        status('Risk assessment loaded', 'Paper risk for ' + id + ' shown below the controls.');
    } catch (error) {
        status('Risk assessment failed', error.message);
    }
});
document.querySelector('#paper-portfolio-strategy-button')?.addEventListener('click', async () => {
    try {
        const id = currentAccountId();
        const definition = JSON.parse(
            document.querySelector('#paper-portfolio-strategy-definition').value,
        );
        const decisionAt = document
            .querySelector('#paper-portfolio-strategy-decision-at')
            .value.trim();
        const body = await request('/' + encodeURIComponent(id) + '/strategy-signals', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ definition, decisionAt }),
        });
        const result = body.strategySignals;
        status(
            'Strategy signals evaluated',
            result.intents.length +
                ' signal(s), ' +
                result.orders.length +
                ' paper order(s) booked, ' +
                result.rejectedIntents.length +
                ' refused by risk/controls · live trading disabled.',
        );
        await refreshReport();
    } catch (error) {
        status('Strategy signals failed', error.message);
    }
});

refreshList();
