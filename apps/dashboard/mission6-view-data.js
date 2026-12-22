/**
 * Mission 6 dashboard views — pure data helpers (no DOM access).
 *
 * The browser wiring lives in `mission6-views.js`; everything in this
 * module is a pure function over data the caller already has, so it
 * is unit-testable without a browser. No figure is computed from
 * anything but validated local data or a validated server response,
 * and anything that cannot be computed is reported as unavailable
 * with the reason — never estimated.
 */

import { calculateFinancialTotals } from './financial-totals.js';
import { summarizeHistoricalSnapshots } from './historical-snapshots.js';

/**
 * Local-storage keys the Settings view reports health for. The key
 * strings are the same stable keys the owning modules use
 * (`app.js`, `cashflow.js`, `investment-ledger` and friends).
 */
export const MISSION6_STORAGE_KEYS = [
    { namespace: 'pfo-os.dashboard.private.v1', label: 'Financial records' },
    { namespace: 'pfo-os.historical-snapshots.v1', label: 'Historical snapshots' },
    { namespace: 'pfo-os.dashboard.goals.v1', label: 'Saved goals' },
    { namespace: 'pfo-os.cash-flow.v1', label: 'Cash-flow entries' },
    { namespace: 'pfo-os.cash-flow-budgets.v1', label: 'Cash-flow budgets' },
    { namespace: 'pfo-os.investment-accounts.v1', label: 'Investment accounts' },
    { namespace: 'pfo-os.investment-instruments.v1', label: 'Investment instruments' },
    { namespace: 'pfo-os.investment-transactions.v1', label: 'Investment transactions' },
    { namespace: 'pfo-os.investment-valuations.v1', label: 'Investment valuations' },
    { namespace: 'pfo-os.investment-cash-accounts.v1', label: 'Investment cash accounts' },
    { namespace: 'pfo-os.investment-cash-movements.v1', label: 'Investment cash movements' },
    { namespace: 'pfo-os.investment-cash-transfers.v1', label: 'Investment cash transfers' },
    { namespace: 'pfo-os.investment-cash-statements.v1', label: 'Investment cash statements' },
    { namespace: 'pfo-os.investment-allocation-policies.v1', label: 'Investment allocation policies' },
    {
        namespace: 'pfo-os.investment-concentration-policies.v1',
        label: 'Investment concentration policies',
    },
    {
        namespace: 'pfo-os.investment-exposure-classifications.v1',
        label: 'Investment exposure classifications',
    },
    { namespace: 'pfo-os.investment-exposure-policies.v1', label: 'Investment exposure policies' },
    { namespace: 'pfo-os.investment-drawdown-snapshots.v1', label: 'Investment drawdown snapshots' },
    { namespace: 'pfo-os.investment-drawdown-calendars.v1', label: 'Investment drawdown calendars' },
    { namespace: 'pfo-os.investment-statement-evidence.v1', label: 'Statement evidence' },
    {
        namespace: 'pfo-os.ledger-reconciliation-findings-log.v1',
        label: 'Reconciliation findings log',
        shape: 'object',
    },
    { namespace: 'pfo-os.import-history.v1', label: 'Import history' },
];

/**
 * Every import route the dashboard offers, in one place, so the
 * Import management view can list them with their format, their
 * destination and the section that owns the importer. Nothing here
 * imports anything — each row links to the existing importer.
 */
export const IMPORT_ROUTES = [
    {
        id: 'workspace-backup',
        name: 'Workspace backup (JSON)',
        format: 'PFO OS JSON backup (.json, at most 32 MiB)',
        destination: 'Financial records, saved goals, cash flow, budgets, snapshots',
        anchor: '#overview',
        note: 'Replaces financial records; goals are preserved unless the backup includes them.',
    },
    {
        id: 'records-csv',
        name: 'Financial records (CSV)',
        format: 'Records CSV (.csv, at most 10 MiB)',
        destination: 'Financial records',
        anchor: '#overview',
        note: 'Replaces all financial records after confirmation; goals, cash flow and snapshots are preserved.',
    },
    {
        id: 'cash-flow-csv',
        name: 'Cash-flow entries (CSV)',
        format: 'Cash-flow CSV (.csv)',
        destination: 'Cash-flow entries',
        anchor: '#cash-flow',
        note: 'Appends validated entries; invalid rows are reported, not guessed.',
    },
    {
        id: 'investment-csv',
        name: 'Investment collections (CSV)',
        format: 'PFO-native collection CSVs (.csv, at most 10 MiB each)',
        destination: 'Investment and cash collections',
        anchor: '#investment-csv-interchange',
        note: 'Validated together and previewed before anything is saved; replace or append per collection.',
    },
    {
        id: 'statement-evidence',
        name: 'Broker statement evidence (JSON)',
        format: 'Normalized statement evidence JSON',
        destination: 'Statement evidence (immutable)',
        anchor: '#investment-statement-reconciliation',
        note: 'Evidence only — reconciliation never creates, edits or deletes ledger transactions.',
    },
    {
        id: 'findings-log',
        name: 'Reconciliation findings log (JSON)',
        format: 'Findings log JSON (schemaVersion 1)',
        destination: 'Reconciliation findings log (append-only)',
        anchor: '#ledger-reconciliation-findings-log',
        note: 'The pasted log must extend the stored log; a log that drops or rewrites a stored check is refused.',
    },
    {
        id: 'backtesting-dataset',
        name: 'Backtesting dataset (CSV + metadata)',
        format: 'NSE daily OHLCV CSV (at most 64 MiB) with explicit metadata JSON',
        destination: 'Separate historical dataset catalog (SQLite)',
        anchor: '#backtesting-datasets',
        note: 'Requires the server started with PFO_BACKTESTING_ENABLED=true. Importing alone never runs a strategy.',
    },
];

/**
 * Net-worth summary from validated records and validated historical
 * snapshots. Category shares are computed against the matching total
 * (assets or liabilities); a share is null when its total is zero.
 * The latest snapshot is the last validated snapshot, with its change
 * against the previous one when one exists.
 */
export function buildNetWorthSummary(records, snapshots) {
    if (!Array.isArray(records)) throw new TypeError('Financial records must be an array.');
    if (!Array.isArray(snapshots)) throw new TypeError('Historical snapshots must be an array.');
    const totals = calculateFinancialTotals(records);
    const summaries = summarizeHistoricalSnapshots(snapshots, 'INR');
    const byCategory = new Map();
    for (const record of records) {
        const key = record.type + ':' + record.category;
        const existing = byCategory.get(key) ?? {
            type: record.type,
            category: record.category,
            value: 0,
        };
        existing.value += record.value;
        byCategory.set(key, existing);
    }
    const categories = [...byCategory.values()]
        .map((entry) => {
            const total = entry.type === 'asset' ? totals.assets : totals.liabilities;
            return {
                ...entry,
                share: total === 0 ? null : entry.value / total,
            };
        })
        .sort((a, b) => b.value - a.value);
    const latestSnapshot = summaries.length > 0 ? summaries[summaries.length - 1] : null;
    const previousSnapshot = summaries.length > 1 ? summaries[summaries.length - 2] : null;
    return {
        assets: totals.assets,
        liabilities: totals.liabilities,
        netWorth: totals.netWorth,
        recordCount: records.length,
        assetCount: records.filter((record) => record.type === 'asset').length,
        liabilityCount: records.filter((record) => record.type === 'liability').length,
        byCategory: categories,
        latestSnapshot,
        previousSnapshot,
    };
}

/**
 * Availability of every downloadable report in the dashboard, from
 * the counts of the data each report needs. A report is `available`
 * only when its source data exists right now; `needs-data` when the
 * operator must record data first; `needs-calculation` when the
 * report is produced from an in-session calculation that has not
 * been run (results are not saved); and `unavailable` when the
 * server capability it needs is not enabled. No row ever claims a
 * download exists that cannot be produced.
 */
export function buildReportsAvailability(counts) {
    if (!counts || typeof counts !== 'object' || Array.isArray(counts)) {
        throw new TypeError('Report availability counts must be an object.');
    }
    const fields = [
        'records',
        'goals',
        'snapshots',
        'cashFlowEntries',
        'investmentAccounts',
        'investmentTransactions',
        'findingsLogEntries',
    ];
    for (const field of fields) {
        if (!Number.isInteger(counts[field]) || counts[field] < 0) {
            throw new RangeError(
                `Report availability count ${field} must be a non-negative integer.`,
            );
        }
    }
    if (typeof counts.backtestingEnabled !== 'boolean') {
        throw new TypeError('Report availability backtestingEnabled must be a boolean.');
    }
    const has = (field) => counts[field] > 0;
    const dataRow = (id, name, description, anchor, available, availableReason, missingReason) => ({
        id,
        name,
        description,
        anchor,
        status: available ? 'available' : 'needs-data',
        reason: available ? availableReason : missingReason,
    });
    const calcRow = (id, name, description, anchor) => ({
        id,
        name,
        description,
        anchor,
        status: 'needs-calculation',
        reason: 'Run the calculator in its section first — results are calculated in session and are not saved.',
    });
    const serverRow = (id, name, description, anchor, needsDataReason) => ({
        id,
        name,
        description,
        anchor,
        status: counts.backtestingEnabled ? 'needs-data' : 'unavailable',
        reason: counts.backtestingEnabled
            ? needsDataReason
            : 'Unavailable: start the local server with PFO_BACKTESTING_ENABLED=true.',
    });
    return [
        dataRow(
            'financial-report',
            'Financial report (HTML)',
            'Offline HTML summary of all financial records.',
            '#overview',
            has('records'),
            'Ready to download from the overview quick actions.',
            'Add a financial record first.',
        ),
        dataRow(
            'financial-ratios',
            'Balance-sheet ratios (CSV / HTML)',
            'Recorded balance-sheet ratios.',
            '#overview',
            has('records'),
            'Ready to download from the overview ratios panel.',
            'Add a financial record first.',
        ),
        dataRow(
            'financial-health',
            'Financial health report (CSV / HTML)',
            'Balance sheet, selected-month cash flow, budget performance and goal progress.',
            '#financial-health-dashboard',
            has('records'),
            'Ready to download from the financial health panel.',
            'Add a financial record first.',
        ),
        dataRow(
            'historical-snapshots',
            'Historical snapshots (CSV / HTML)',
            'Summary totals for every captured valuation date.',
            '#historical-snapshots',
            has('snapshots'),
            'Ready to download from the historical snapshots panel.',
            'Capture a historical snapshot first.',
        ),
        dataRow(
            'goal-progress',
            'Saved goal progress (CSV / HTML)',
            'Progress, remaining amount and monthly pace for each saved goal.',
            '#goal-tracker',
            has('goals'),
            'Ready to download from the goal tracker.',
            'Save a goal first.',
        ),
        dataRow(
            'monthly-review',
            'Monthly financial review (HTML)',
            'One month of recorded cash flow against budgets.',
            '#cash-flow',
            has('cashFlowEntries'),
            'Ready to download from the cash-flow section.',
            'Record a cash-flow entry first.',
        ),
        dataRow(
            'annual-review',
            'Annual financial review (HTML)',
            'One year of recorded cash flow against budgets.',
            '#cash-flow',
            has('cashFlowEntries'),
            'Ready to download from the cash-flow section.',
            'Record a cash-flow entry first.',
        ),
        dataRow(
            'investment-portfolio-overview',
            'Portfolio overview (CSV / HTML)',
            'Holdings, cash, income and allocation from the recorded investment ledger.',
            '#investment-portfolio-overview',
            has('investmentAccounts') || has('investmentTransactions'),
            'Ready to download from the portfolio overview.',
            'Add an investment account and record a transaction first.',
        ),
        dataRow(
            'investment-performance',
            'Portfolio performance report (CSV / HTML)',
            'FIFO positions, realised and unrealised P&L, and money-weighted performance.',
            '#investment-portfolio-analysis',
            has('investmentTransactions'),
            'Ready to download from the portfolio positions section.',
            'Record an investment transaction first.',
        ),
        dataRow(
            'findings-log',
            'Reconciliation findings log (JSON / CSV)',
            'The stored append-only log of ledger reconciliation checks.',
            '#ledger-reconciliation-findings-log',
            has('findingsLogEntries'),
            'Ready to download from the findings log.',
            'Record a findings log first.',
        ),
        serverRow(
            'paper-portfolio-report',
            'Paper portfolio report (CSV / HTML)',
            'Virtual-cash account: positions, fills, costs, taxes and event history.',
            '#paper-portfolio',
            'Create a paper account first, then download its report.',
        ),
        serverRow(
            'backtesting-run-report',
            'Simulation run report (CSV / HTML)',
            'Per-decision audit trail, fills, costs and metrics for one run.',
            '#backtesting-runs',
            'Run a simulation first, then download its report.',
        ),
        serverRow(
            'consolidated-family',
            'Consolidated family holdings (CSV / HTML)',
            'One per-currency view over the real ledger and every paper portfolio.',
            '#investment-portfolio-overview',
            'Load the family view in the portfolio overview first, then download it.',
        ),
        calcRow(
            'fire-scenario',
            'FIRE scenario report (HTML)',
            'Retirement scenario and three-way comparison under explicit assumptions.',
            '#fire-planner',
        ),
        calcRow(
            'cagr',
            'CAGR report (CSV / HTML)',
            'Compound annual growth rate between two values over a stated period.',
            '#cagr-calculator',
        ),
        calcRow(
            'growth-projection',
            'Compound growth projection (CSV / HTML)',
            'Year-by-year projected value under explicit return assumptions.',
            '#growth-projection',
        ),
        calcRow(
            'investment-xirr',
            'Investment performance (CSV / HTML)',
            'XIRR and simple return from dated cash flows the operator enters.',
            '#investment-performance',
        ),
        calcRow(
            'return-risk',
            'Return risk report (CSV / HTML)',
            'Volatility, drawdown and risk ratios from pasted dated returns.',
            '#return-risk-analysis',
        ),
        calcRow(
            'loan-amortization',
            'Loan amortization schedule (CSV / HTML)',
            'Monthly repayment schedule for a fixed payment.',
            '#loan-calculator',
        ),
        calcRow(
            'tax-estimate',
            'Tax estimate (CSV / HTML)',
            'Estimated tax from entered income and deductions.',
            '#tax-estimator',
        ),
    ];
}

/**
 * Validate the paper-portfolio list returned by
 * `GET /api/v1/backtesting/paper-portfolios` before the Family
 * wealth view renders it. Values are integer paise as the server
 * reports them; this module converts nothing and estimates nothing.
 */
export function summarizePaperPortfolios(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new TypeError('Paper portfolio list response must be an object.');
    }
    if (!Array.isArray(payload.paperPortfolios)) {
        throw new TypeError('Paper portfolio list response must carry a paperPortfolios array.');
    }
    return payload.paperPortfolios.map((portfolio, index) => {
        if (!portfolio || typeof portfolio !== 'object' || Array.isArray(portfolio)) {
            throw new TypeError(`Paper portfolio ${index} must be an object.`);
        }
        if (
            typeof portfolio.paperAccountId !== 'string' ||
            portfolio.paperAccountId.trim() === ''
        ) {
            throw new RangeError(`Paper portfolio ${index} must carry a paper account id.`);
        }
        if (
            typeof portfolio.asOf !== 'string' ||
            !Number.isFinite(Date.parse(portfolio.asOf)) ||
            new Date(portfolio.asOf).toISOString() !== portfolio.asOf
        ) {
            throw new RangeError(
                `Paper portfolio ${index} asOf must be a canonical UTC ISO-8601 timestamp.`,
            );
        }
        for (const field of ['cashMinorUnits', 'portfolioValueMinorUnits']) {
            if (!Number.isInteger(portfolio[field])) {
                throw new RangeError(
                    `Paper portfolio ${index} ${field} must be an integer number of paise.`,
                );
            }
        }
        if (!Number.isInteger(portfolio.positionCount) || portfolio.positionCount < 0) {
            throw new RangeError(
                `Paper portfolio ${index} positionCount must be a non-negative integer.`,
            );
        }
        if (
            !Array.isArray(portfolio.openOrderIds) ||
            !portfolio.openOrderIds.every((id) => typeof id === 'string')
        ) {
            throw new TypeError(
                `Paper portfolio ${index} openOrderIds must be an array of strings.`,
            );
        }
        return {
            paperAccountId: portfolio.paperAccountId,
            asOf: portfolio.asOf,
            cashMinorUnits: portfolio.cashMinorUnits,
            holdingsValueMinorUnits:
                portfolio.holdingsValueMinorUnits ??
                portfolio.portfolioValueMinorUnits - portfolio.cashMinorUnits,
            portfolioValueMinorUnits: portfolio.portfolioValueMinorUnits,
            valuationMethodology:
                portfolio.valuationBreakdown?.methodology ??
                'hybrid-cash-plus-holdings-latest-visible-close-or-latest-fill-price',
            positionCount: portfolio.positionCount,
            openOrderCount: portfolio.openOrderIds.length,
        };
    });
}

/**
 * Validate the dataset list returned by
 * `GET /api/v1/backtesting/datasets` before the Research view
 * renders it. Only the identifying fields are kept; coverage and
 * licensing detail stay in the dataset library view.
 */
export function summarizeDatasets(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new TypeError('Dataset list response must be an object.');
    }
    if (!Array.isArray(payload.datasets)) {
        throw new TypeError('Dataset list response must carry a datasets array.');
    }
    return payload.datasets.map((dataset, index) => {
        if (!dataset || typeof dataset !== 'object' || Array.isArray(dataset)) {
            throw new TypeError(`Dataset ${index} must be an object.`);
        }
        if (typeof dataset.id !== 'string' || dataset.id.trim() === '') {
            throw new RangeError(`Dataset ${index} must carry an id.`);
        }
        if (!Number.isInteger(dataset.version) || dataset.version < 1) {
            throw new RangeError(`Dataset ${index} version must be a positive integer.`);
        }
        if (!dataset.instrument || typeof dataset.instrument !== 'object') {
            throw new TypeError(`Dataset ${index} must carry an instrument.`);
        }
        if (typeof dataset.instrument.name !== 'string' || dataset.instrument.name.trim() === '') {
            throw new RangeError(`Dataset ${index} instrument must carry a name.`);
        }
        return {
            id: dataset.id,
            version: dataset.version,
            instrumentName: dataset.instrument.name,
            instrumentSymbol:
                typeof dataset.instrument.symbol === 'string' ? dataset.instrument.symbol : '',
            interval: typeof dataset.interval === 'string' ? dataset.interval : 'unknown',
        };
    });
}

/**
 * Report local-storage health for the Settings view: `empty` when
 * the key is absent or holds an empty array (or an object with no
 * entries, for the findings log), `ok` when it holds a non-empty
 * JSON value of the expected shape, `corrupt` when it cannot be
 * parsed or is not the expected shape. This checks shape only — the
 * owning modules validate contents when they read the data.
 */
export function checkStorageHealth(storage, keys = MISSION6_STORAGE_KEYS) {
    if (!Array.isArray(keys)) throw new TypeError('Storage health keys must be an array.');
    return keys.map(({ namespace: key, label, shape = 'array' }) => {
        let status = 'ok';
        try {
            const raw = storage.getItem(key);
            if (raw === null) {
                status = 'empty';
            } else {
                const parsed = JSON.parse(raw);
                if (shape === 'object') {
                    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                        status = 'corrupt';
                    } else if (Array.isArray(parsed.entries) && parsed.entries.length === 0) {
                        status = 'empty';
                    }
                } else if (!Array.isArray(parsed)) {
                    status = 'corrupt';
                } else if (parsed.length === 0) {
                    status = 'empty';
                }
            }
        } catch {
            status = 'corrupt';
        }
        return { key, label, status };
    });
}
