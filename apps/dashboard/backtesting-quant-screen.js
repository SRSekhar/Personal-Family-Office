// Quantitative trading screen helpers (Mission R, Day 9 slice B).
//
// Presentation only, over data the server already stored or returned:
// a completed/stored run's per-decision portfolio values and metrics,
// and a paper report's positions, orders and metrics. Nothing here
// recomputes a simulator metric, interpolates a missing point, or
// invents a price, limit or breach. Where the Day 4 paper-risk engine
// concepts (configured limits, trading state, breach alerts, daily
// P&L versus a day-start valuation, peak valuation) are not present
// in the dashboard payload, the rows below disclose them as
// unavailable instead of deriving a substitute verdict. Descriptive
// shares (holdings/cash/largest position as a share of the reported
// total) are labelled as presentation arithmetic on reported paise.
//
// All rendering uses DOM APIs and textContent — no innerHTML sink —
// and inline containment styles so the new sections cannot overflow
// a 320px panel (styles.css is outside this slice's ownership).

export function formatInrMinor(minorUnits) {
    if (!Number.isSafeInteger(minorUnits)) return 'Unavailable';
    return (
        '₹' +
        (minorUnits / 100).toLocaleString('en-IN', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
        })
    );
}

export function formatPercentValue(value) {
    return typeof value !== 'number' || !Number.isFinite(value)
        ? 'Unavailable'
        : (value * 100).toFixed(2) + '%';
}

export function formatRatioValue(value) {
    return typeof value !== 'number' || !Number.isFinite(value)
        ? 'Unavailable'
        : Number(value).toFixed(2);
}

function metricText(value, unavailableReason, format) {
    return typeof value !== 'number' || !Number.isFinite(value)
        ? 'Unavailable — ' + (unavailableReason || 'no reason recorded')
        : format(value);
}

const percentMetric = (value, reason) => metricText(value, reason, formatPercentValue);
const ratioMetric = (value, reason) => metricText(value, reason, formatRatioValue);

/**
 * Equity points from a run's stored per-decision audit trail, in the
 * order the run recorded them. A decision contributes a point only
 * when it carries a decision timestamp and a safe-integer portfolio
 * value; anything else is counted as excluded and disclosed by the
 * caller, never interpolated or carried forward.
 */
export function equityPointsFromDecisions(decisions) {
    const points = [];
    let excluded = 0;
    if (!Array.isArray(decisions)) return { points, excluded };
    for (const decision of decisions) {
        if (
            decision &&
            typeof decision.decisionAt === 'string' &&
            decision.decisionAt.trim() &&
            Number.isSafeInteger(decision.portfolioValueMinorUnits)
        ) {
            points.push({
                at: decision.decisionAt,
                valueMinorUnits: decision.portfolioValueMinorUnits,
                cashMinorUnits: Number.isSafeInteger(decision.cashMinorUnits)
                    ? decision.cashMinorUnits
                    : null,
            });
        } else {
            excluded += 1;
        }
    }
    return { points, excluded };
}

/**
 * SVG polyline geometry for equity points. Pure scaling of the
 * recorded values into the viewBox; a flat series renders at mid
 * height rather than dividing by a zero range.
 */
export function equityCurveGeometry(points, width = 320, height = 120, padding = 8) {
    if (!Array.isArray(points) || points.length < 2) return null;
    const values = points.map((point) => point.valueMinorUnits);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const range = max - min;
    const innerWidth = width - padding * 2;
    const innerHeight = height - padding * 2;
    const coordinates = points.map((point, index) => {
        const x = padding + (innerWidth * index) / (points.length - 1);
        const y =
            range === 0
                ? height / 2
                : padding + innerHeight * (1 - (point.valueMinorUnits - min) / range);
        return x.toFixed(2) + ',' + y.toFixed(2);
    });
    return {
        polylinePoints: coordinates.join(' '),
        minMinorUnits: min,
        maxMinorUnits: max,
        startMinorUnits: values[0],
        endMinorUnits: values[values.length - 1],
        startAt: points[0].at,
        endAt: points[points.length - 1].at,
        pointCount: points.length,
    };
}

/** Strategy identity rows from a run result; absent fields disclose. */
export function strategyOverviewRows(run) {
    const strategy = run && typeof run.strategy === 'object' ? run.strategy : null;
    const decisions = Array.isArray(run?.decisions) ? run.decisions : [];
    const { points } = equityPointsFromDecisions(decisions);
    const text = (value) =>
        typeof value === 'string' && value.trim() ? value : 'Unavailable — not in run payload';
    return [
        ['Strategy', text(strategy?.id)],
        ['Strategy version', text(strategy?.version)],
        ['Configuration', text(run?.configurationId)],
        ['Engine', text(run?.engineVersion)],
        ['Execution timing', text(run?.executionTiming)],
        ['Decisions recorded', String(decisions.length)],
        [
            'Decision period',
            points.length
                ? points[0].at + ' → ' + points[points.length - 1].at
                : 'Unavailable — no dated decision values in run payload',
        ],
        ['Strategy implementation digest', text(strategy?.implementationDigest)],
        ['Strategy parameters digest', text(strategy?.parametersDigest)],
    ];
}

function drawdownDetail(metrics) {
    if (typeof metrics?.maxDrawdown !== 'number' || !Number.isFinite(metrics.maxDrawdown)) {
        return 'Unavailable — ' + (metrics?.maxDrawdownUnavailableReason || 'no reason recorded');
    }
    const at = (value) => (typeof value === 'string' && value ? value : '—');
    return (
        formatPercentValue(metrics.maxDrawdown) +
        ' · peak ' +
        at(metrics.drawdownPeakAt) +
        ' · trough ' +
        at(metrics.drawdownTroughAt) +
        ' · recovery ' +
        at(metrics.drawdownRecoveryAt)
    );
}

/** Risk rows for a backtest run, straight from its stored metrics. */
export function runRiskRows(metrics) {
    const m = metrics && typeof metrics === 'object' ? metrics : {};
    return [
        ['Maximum drawdown (peak → trough → recovery)', drawdownDetail(m)],
        ['Volatility', percentMetric(m.volatility, m.volatilityUnavailableReason)],
        ['Sharpe ratio', ratioMetric(m.sharpeRatio, m.sharpeRatioUnavailableReason)],
        ['Sortino ratio', ratioMetric(m.sortinoRatio, m.sortinoRatioUnavailableReason)],
        ['Average exposure', percentMetric(m.averageExposure, m.averageExposureUnavailableReason)],
        ['Maximum exposure', percentMetric(m.maxExposure, m.maxExposureUnavailableReason)],
        ['Time in market', percentMetric(m.timeInMarket, m.timeInMarketUnavailableReason)],
        ['Turnover', ratioMetric(m.turnover, m.turnoverUnavailableReason)],
        [
            'Benchmark return',
            percentMetric(m.benchmarkTotalReturn, m.benchmarkTotalReturnUnavailableReason),
        ],
        [
            'Alpha vs benchmark',
            percentMetric(m.alphaVsBenchmark, m.alphaVsBenchmarkUnavailableReason),
        ],
        ['Tracking error', percentMetric(m.trackingError, m.trackingErrorUnavailableReason)],
        ['Information ratio', ratioMetric(m.informationRatio, m.informationRatioUnavailableReason)],
        ['Win rate', percentMetric(m.winRate, m.winRateUnavailableReason)],
        [
            'Configured risk limits, trading state and breach alerts',
            'Unavailable — Day 4 paper-risk limits/state are not part of a stored run payload; no limit or breach is inferred here',
        ],
    ];
}

function shareText(partMinorUnits, totalMinorUnits) {
    if (
        !Number.isSafeInteger(partMinorUnits) ||
        !Number.isSafeInteger(totalMinorUnits) ||
        totalMinorUnits <= 0
    ) {
        return 'Unavailable — reported total is not a positive paise amount';
    }
    return formatPercentValue(partMinorUnits / totalMinorUnits);
}

/**
 * Risk rows for a paper report. Exposure/concentration shares are
 * presentation arithmetic on the reported paise values; engine
 * metrics are shown as reported with their unavailable reasons.
 * Day 4 limits, trading state, breaches, day-start and peak
 * valuations are not in the dashboard paper payload, so they are
 * disclosed unavailable rather than reconstructed.
 */
export function paperRiskRows(report) {
    const r = report && typeof report === 'object' ? report : {};
    const positions = Array.isArray(r.positions) ? r.positions : [];
    const holdings = positions.reduce(
        (total, position) =>
            total +
            (Number.isSafeInteger(position?.valueMinorUnits) ? position.valueMinorUnits : 0),
        0,
    );
    const largest = positions.reduce(
        (best, position) =>
            Number.isSafeInteger(position?.valueMinorUnits) &&
            (best === null || position.valueMinorUnits > best.valueMinorUnits)
                ? position
                : best,
        null,
    );
    const openOrders = Array.isArray(r.openOrderIds) ? r.openOrderIds.length : null;
    return [
        [
            'Holdings exposure (share of reported total)',
            formatInrMinor(holdings) + ' · ' + shareText(holdings, r.portfolioValueMinorUnits),
        ],
        [
            'Cash share of reported total',
            formatInrMinor(r.cashMinorUnits) +
                ' · ' +
                shareText(r.cashMinorUnits, r.portfolioValueMinorUnits),
        ],
        [
            'Largest position concentration',
            largest
                ? String(largest.instrumentId) +
                  ' · ' +
                  formatInrMinor(largest.valueMinorUnits) +
                  ' · ' +
                  shareText(largest.valueMinorUnits, r.portfolioValueMinorUnits) +
                  ' of reported total'
                : 'No open positions at the report time',
        ],
        ['Open positions', String(positions.length)],
        [
            'Open (unsettled) orders',
            openOrders === null ? 'Unavailable — not in paper payload' : String(openOrders),
        ],
        ['Maximum drawdown (peak → trough → recovery)', drawdownDetail(r)],
        ['Volatility', percentMetric(r.volatility, r.volatilityUnavailableReason)],
        ['Sharpe ratio', ratioMetric(r.sharpeRatio, r.sharpeRatioUnavailableReason)],
        ['Sortino ratio', ratioMetric(r.sortinoRatio, r.sortinoRatioUnavailableReason)],
        ['Turnover', ratioMetric(r.turnover, r.turnoverUnavailableReason)],
        [
            'Benchmark return',
            percentMetric(r.benchmarkTotalReturn, r.benchmarkTotalReturnUnavailableReason),
        ],
        [
            'Alpha vs benchmark',
            percentMetric(r.alphaVsBenchmark, r.alphaVsBenchmarkUnavailableReason),
        ],
        ['Tracking error', percentMetric(r.trackingError, r.trackingErrorUnavailableReason)],
        ['Information ratio', ratioMetric(r.informationRatio, r.informationRatioUnavailableReason)],
        [
            'Configured risk limits, trading state and breach alerts',
            'Unavailable — Day 4 paper-risk limits, pause/kill-switch state and breach alerts are not exposed in the dashboard paper payload; nothing is inferred from positions or orders',
        ],
        [
            'Daily P&L vs day-start valuation and peak valuation',
            'Unavailable — day-start and peak valuations are not in the dashboard paper payload',
        ],
        [
            'Equity curve',
            'Unavailable — the paper report carries no dated portfolio-valuation series; cash movements are not plotted as equity',
        ],
    ];
}

/** Position allocation rows (value + share) for a paper report. */
export function paperAllocationRows(report) {
    const r = report && typeof report === 'object' ? report : {};
    const positions = Array.isArray(r.positions) ? r.positions : [];
    return positions.map((position) => [
        String(position?.instrumentId ?? 'Unavailable'),
        formatInrMinor(position?.valueMinorUnits) +
            ' · ' +
            shareText(position?.valueMinorUnits, r.portfolioValueMinorUnits) +
            ' of reported total',
    ]);
}

function summaryGrid(rows) {
    const grid = document.createElement('div');
    grid.className = 'backtesting-run-summary';
    grid.style.minWidth = '0';
    grid.style.maxWidth = '100%';
    for (const [label, value] of rows) {
        const item = document.createElement('div');
        item.style.minWidth = '0';
        const heading = document.createElement('strong');
        heading.textContent = label;
        const text = document.createElement('span');
        text.textContent = value;
        text.style.overflowWrap = 'anywhere';
        item.append(heading, text);
        grid.append(item);
    }
    return grid;
}

/** A headed quant-screen section; heading text must stay distinct. */
export function quantSection(headingText, rows, noteText) {
    const section = document.createElement('section');
    section.style.minWidth = '0';
    section.style.maxWidth = '100%';
    const heading = document.createElement('h3');
    heading.textContent = headingText;
    section.append(heading, summaryGrid(rows));
    if (noteText) {
        const note = document.createElement('p');
        note.className = 'financial-health-note';
        note.textContent = noteText;
        note.style.overflowWrap = 'anywhere';
        section.append(note);
    }
    return section;
}

/**
 * Equity-curve figure from stored decision values. `label` is the
 * distinct accessible name for the chart. Fewer than two recorded
 * points renders a disclosed unavailable note, never a drawn line.
 */
export function equityCurveFigure(decisions, label) {
    const { points, excluded } = equityPointsFromDecisions(decisions);
    const figure = document.createElement('figure');
    figure.style.margin = '0 0 1rem';
    figure.style.minWidth = '0';
    figure.style.maxWidth = '100%';
    const heading = document.createElement('h3');
    heading.textContent = 'Equity curve (stored decision values)';
    figure.append(heading);
    const geometry = equityCurveGeometry(points);
    if (!geometry) {
        const note = document.createElement('p');
        note.className = 'financial-health-note';
        note.textContent =
            'Equity curve unavailable — fewer than two dated decision portfolio values are recorded (' +
            points.length +
            ' recorded' +
            (excluded ? ', ' + excluded + ' excluded as undated or non-integer' : '') +
            '); no line is interpolated.';
        figure.append(note);
        return figure;
    }
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 320 120');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', label);
    svg.style.display = 'block';
    svg.style.width = '100%';
    svg.style.maxWidth = '100%';
    svg.style.height = 'auto';
    const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
    title.textContent = label;
    const polyline = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
    polyline.setAttribute('points', geometry.polylinePoints);
    polyline.setAttribute('fill', 'none');
    polyline.setAttribute('stroke', '#176b4d');
    polyline.setAttribute('stroke-width', '2');
    polyline.setAttribute('stroke-linejoin', 'round');
    polyline.setAttribute('stroke-linecap', 'round');
    svg.append(title, polyline);
    const caption = document.createElement('figcaption');
    caption.className = 'financial-health-note';
    caption.style.overflowWrap = 'anywhere';
    caption.textContent =
        geometry.pointCount +
        ' recorded decision values, ' +
        geometry.startAt +
        ' (' +
        formatInrMinor(geometry.startMinorUnits) +
        ') → ' +
        geometry.endAt +
        ' (' +
        formatInrMinor(geometry.endMinorUnits) +
        '); recorded range ' +
        formatInrMinor(geometry.minMinorUnits) +
        ' to ' +
        formatInrMinor(geometry.maxMinorUnits) +
        '. Each point is the hybrid cash-adjusted portfolio value recorded at that decision (a decision’s own orders are pending until their fill session opens); points are joined for display only — no value between decisions is recorded or implied, and this is not a verified market price.' +
        (excluded ? ' ' + excluded + ' decision(s) excluded as undated or non-integer.' : '');
    figure.append(svg, caption);
    return figure;
}
