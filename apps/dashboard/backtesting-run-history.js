// Stored simulation-run history (Mission 7, Agent 9).
//
// Lists the immutable run records the server stored after completed
// runs (see serve.mjs: POST /api/v1/backtesting/runs stores the run
// when a run workspace is configured). There is no delete, prune or
// expiry operation in the UI or the API: stored runs are kept until a
// separately approved retention policy says otherwise. Selecting two
// or more runs compares them side by side with the same descriptive
// comparison the library produces — it ranks nothing, recommends
// nothing and is not a stability verdict. Viewing one stored run
// loads its verified record (GET /api/v1/backtesting/runs/<id>) and
// shows the strategy overview, equity curve from its stored
// per-decision values and risk rows from its stored metrics; no
// figure is recomputed or interpolated in the browser.
import {
    equityCurveFigure,
    quantSection,
    runRiskRows,
    strategyOverviewRows,
} from './backtesting-quant-screen.js';
const listNode = document.getElementById('backtesting-run-history-list');
const statusNode = document.getElementById('backtesting-run-history-status');
const refreshButton = document.getElementById('backtesting-run-history-refresh');
const compareButton = document.getElementById('backtesting-run-history-compare');
const comparisonNode = document.getElementById('backtesting-run-history-comparison');

function textCell(value) {
    const cell = document.createElement('td');
    cell.textContent = value;
    return cell;
}

function formatPercent(value) {
    return value === null || value === undefined ? 'Unavailable' : (value * 100).toFixed(2) + '%';
}

// Metrics reported as proportions are shown as percentages; ratios,
// counts and minor-unit amounts are shown as plain numbers.
const PERCENT_METRICS = new Set([
    'totalReturn',
    'cagr',
    'xirr',
    'maxDrawdown',
    'winRate',
    'averageExposure',
    'maxExposure',
    'timeInMarket',
    'volatility',
    'benchmarkTotalReturn',
    'alphaVsBenchmark',
    'trackingError',
]);

function formatComparisonValue(value, metric) {
    if (value === null || value === undefined) return 'Unavailable';
    if (typeof value !== 'number') return String(value);
    if (PERCENT_METRICS.has(metric)) return formatPercent(value);
    return Number.isInteger(value) ? String(value) : value.toFixed(4);
}

function formatComparisonDelta(delta, metric) {
    if (delta === null || delta === undefined) return '—';
    const sign = delta > 0 ? '+' : '';
    if (PERCENT_METRICS.has(metric)) return sign + (delta * 100).toFixed(2) + '%';
    return sign + (Number.isInteger(delta) ? String(delta) : delta.toFixed(4));
}

function renderComparison(comparison) {
    comparisonNode.replaceChildren();
    const heading = document.createElement('h3');
    heading.textContent = 'Comparison (' + comparison.runIds.join(' vs ') + ')';
    comparisonNode.append(heading);
    if (comparison.warnings.length) {
        const warnings = document.createElement('ul');
        warnings.className = 'backtesting-run-list';
        for (const warning of comparison.warnings) {
            const item = document.createElement('li');
            item.textContent = warning;
            warnings.append(item);
        }
        comparisonNode.append(warnings);
    }
    const wrap = document.createElement('div');
    wrap.className = 'table-wrap backtesting-run-table';
    const table = document.createElement('table');
    const caption = document.createElement('caption');
    caption.textContent =
        'Descriptive comparison only: deltas are against the first run listed. Nothing here ranks, recommends or endorses a run; walk-forward stability stays the only verdict mechanism.';
    table.append(caption);
    const head = document.createElement('thead');
    const headRow = document.createElement('tr');
    const headerLabels = ['Metric', ...comparison.runIds];
    for (const label of headerLabels) {
        const cell = document.createElement('th');
        cell.textContent = label;
        headRow.append(cell);
    }
    head.append(headRow);
    const body = document.createElement('tbody');
    for (const row of comparison.rows) {
        const tableRow = document.createElement('tr');
        tableRow.append(textCell(row.label));
        row.values.forEach((value, index) => {
            const delta = index === 0 ? null : row.deltasVsFirst[index];
            const shown =
                formatComparisonValue(value, row.metric) +
                (delta === null || delta === undefined
                    ? ''
                    : ' (Δ ' + formatComparisonDelta(delta, row.metric) + ')');
            tableRow.append(textCell(shown));
        });
        body.append(tableRow);
    }
    table.append(head, body);
    wrap.append(table);
    comparisonNode.append(wrap);
}

function selectedRunIds() {
    return [...listNode.querySelectorAll('input[type="checkbox"]:checked')].map(
        (checkbox) => checkbox.value,
    );
}

function updateCompareState() {
    const count = selectedRunIds().length;
    compareButton.disabled = count < 2;
    compareButton.setAttribute(
        'aria-label',
        count < 2
            ? 'Compare selected stored runs (select at least two runs)'
            : 'Compare ' + count + ' selected stored runs',
    );
}

function renderStoredRun(record, verification) {
    comparisonNode.replaceChildren();
    const run = record.result;
    const heading = document.createElement('h3');
    heading.textContent = 'Stored run ' + record.id;
    heading.style.overflowWrap = 'anywhere';
    comparisonNode.append(heading);
    const integrity = document.createElement('p');
    integrity.className = 'financial-health-note';
    integrity.textContent =
        verification && verification.ok
            ? 'Integrity verified on load: the stored record matches its SHA-256 run ID.'
            : 'Integrity status: ' +
              (verification?.reason || 'verification result not returned by the server') +
              '. Treat the figures below as unverified.';
    comparisonNode.append(
        integrity,
        quantSection('Stored-run strategy overview', strategyOverviewRows(run)),
        equityCurveFigure(
            run.decisions,
            'Equity curve for stored run ' + record.id + ' from stored decision values',
        ),
        quantSection(
            'Stored-run risk dashboard',
            runRiskRows(run.metrics),
            'Risk figures are the metrics stored with this run. Comparing runs stays descriptive only: use the checkboxes and Compare selected, which is served by the existing compareRuns comparison.',
        ),
    );
}

async function viewStoredRun(runId, button) {
    button.disabled = true;
    statusNode.textContent = 'Loading stored run ' + runId + '…';
    try {
        const response = await fetch('/api/v1/backtesting/runs/' + encodeURIComponent(runId));
        let body;
        try {
            body = await response.json();
        } catch {
            body = { error: 'Invalid server response' };
        }
        if (!response.ok) throw new Error(body.error || 'Stored run could not be loaded');
        renderStoredRun(body.record, body.verification);
        statusNode.textContent = 'Stored run loaded';
    } catch (error) {
        statusNode.textContent = error.message;
    } finally {
        button.disabled = false;
    }
}

async function refresh() {
    statusNode.textContent = 'Loading…';
    comparisonNode.replaceChildren();
    try {
        const response = await fetch('/api/v1/backtesting/runs');
        let body;
        try {
            body = await response.json();
        } catch {
            body = { error: 'Invalid server response' };
        }
        if (!response.ok) {
            throw new Error(body.error || 'Run history could not be loaded');
        }
        listNode.replaceChildren();
        if (!body.runs.length) {
            const empty = document.createElement('p');
            empty.className = 'empty-state';
            empty.textContent =
                'No stored runs yet. Run a simulation above; completed runs are stored automatically when the server was started with backtesting enabled.';
            listNode.append(empty);
            statusNode.textContent = 'No stored runs';
            compareButton.disabled = true;
            return;
        }
        const wrap = document.createElement('div');
        wrap.className = 'table-wrap backtesting-run-table';
        const table = document.createElement('table');
        const caption = document.createElement('caption');
        caption.textContent =
            'Stored runs, newest first. The run ID is the SHA-256 digest of the canonical run-record JSON; loading a run re-verifies it.';
        table.append(caption);
        const head = document.createElement('thead');
        const headRow = document.createElement('tr');
        for (const label of [
            '',
            'Run ID',
            'Configuration',
            'Engine',
            'Currency',
            'Decisions',
            'Stored at',
            'Stored-run detail',
        ]) {
            const cell = document.createElement('th');
            cell.textContent = label;
            headRow.append(cell);
        }
        head.append(headRow);
        const tableBody = document.createElement('tbody');
        for (const run of [...body.runs].reverse()) {
            const tableRow = document.createElement('tr');
            const selectCell = document.createElement('td');
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.value = run.id;
            checkbox.setAttribute('aria-label', 'Select run ' + run.id + ' for comparison');
            checkbox.addEventListener('change', updateCompareState);
            selectCell.append(checkbox);
            const viewCell = document.createElement('td');
            const viewButton = document.createElement('button');
            viewButton.type = 'button';
            viewButton.className = 'button button-secondary button-small';
            viewButton.textContent = 'View curve & risk';
            viewButton.setAttribute(
                'aria-label',
                'View equity curve and risk for stored run ' + run.id,
            );
            viewButton.addEventListener('click', () => viewStoredRun(run.id, viewButton));
            viewCell.append(viewButton);
            tableRow.append(
                selectCell,
                textCell(run.id),
                textCell(run.configurationId),
                textCell(run.engineVersion),
                textCell(run.currency),
                textCell(String(run.decisionCount)),
                textCell(run.storedAt),
                viewCell,
            );
            tableBody.append(tableRow);
        }
        table.append(head, tableBody);
        wrap.append(table);
        listNode.append(wrap);
        statusNode.textContent =
            body.runs.length +
            ' stored run' +
            (body.runs.length === 1 ? '' : 's') +
            ' · select at least two to compare, or view one run’s curve and risk';
        updateCompareState();
    } catch (error) {
        listNode.replaceChildren();
        const message = document.createElement('p');
        message.className = 'empty-state';
        message.textContent = error.message;
        listNode.append(message);
        statusNode.textContent = 'Run history unavailable';
        compareButton.disabled = true;
    }
}

refreshButton.addEventListener('click', refresh);

compareButton.addEventListener('click', async () => {
    const selected = selectedRunIds();
    if (selected.length < 2) {
        statusNode.textContent = 'Select at least two runs to compare.';
        return;
    }
    compareButton.disabled = true;
    statusNode.textContent = 'Comparing ' + selected.length + ' runs…';
    try {
        const response = await fetch(
            '/api/v1/backtesting/runs/compare?ids=' + selected.map(encodeURIComponent).join(','),
        );
        let body;
        try {
            body = await response.json();
        } catch {
            body = { error: 'Invalid server response' };
        }
        if (!response.ok) {
            throw new Error(body.error || 'Comparison failed');
        }
        renderComparison(body.comparison);
        statusNode.textContent = 'Comparison ready';
    } catch (error) {
        statusNode.textContent = error.message;
    } finally {
        updateCompareState();
    }
});

refresh();
