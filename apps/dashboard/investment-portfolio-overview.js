import { validateInvestmentLedgerCollections } from './investment-ledger.js';
import { validateInvestmentCashCollections } from './investment-cash-ledger.js';
import { analyzeInvestmentPortfolio, analyzeInvestmentPortfolioPerformance } from './investment-portfolio.js';
import { dividendDoubleCountWarnings, partitionStoredCorporateActionsForPortfolio, readStoredCorporateActions, unappliedCorporateActionWarnings, CORPORATE_ACTIONS_STORAGE_NAMESPACE } from './investment-corporate-actions.js';
import { buildConsolidatedFamilyRequest, validateConsolidatedFamilyReport } from './consolidated-holdings.js';
import { onWorkspaceUpdated, sharedWorkspaceSnapshot } from './workspace-snapshot.js';

const EPSILON = 1e-10;
const COLORS = ['#176b4d', '#4d8b70', '#9dbb9f', '#c4a15d', '#7898b6', '#a18cb5', '#d18b70', '#7c8a82'];
const DRAWDOWN_UNAVAILABLE_REASON = 'Drawdown needs a dated series of portfolio values; the ledger records valuations only as manual observations, so no portfolio value series is computed and no drawdown is estimated. Drawdown is available for paper portfolios, which replay dated valuations.';
const $ = (selector) => document.querySelector(selector);

let latestOverview = null;
let latestConsolidated = null;
let latestConsolidatedRequest = null;

function finite(value, label, { minimum = Number.NEGATIVE_INFINITY } = {}) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum) {
        throw new RangeError(label + ' must be a finite number' + (Number.isFinite(minimum) ? ' not below ' + minimum : '') + '.');
    }
    return value;
}

/**
 * Validate the per-cash-account reconciled balances a performance
 * result may carry (`cashByAccount`, added by
 * `analyzeInvestmentPortfolioPerformance()`). Returns the entries
 * when present, or null when the result carries none — the overview
 * then reports per-account cash as unavailable rather than
 * attributing the currency total. The balances must sum exactly to
 * the reconciled currency cash balance (within 1e-6, for float
 * addition order); a mismatch is a defective result, not a rounding
 * to absorb.
 */
function validatePerAccountCash(result, cash) {
    const supplied = result?.cashByAccount;
    if (supplied === undefined) {
        return null;
    }
    if (cash.status !== 'available') {
        throw new RangeError(
            'Per-account cash balances were supplied for a currency whose reconciled cash is unavailable; the balances cannot be reconciled to an unavailable total.',
        );
    }
    if (!Array.isArray(supplied)) {
        throw new RangeError('Per-account cash balances must be an array when supplied.');
    }
    const seen = new Set();
    let total = 0;
    for (const [index, entry] of supplied.entries()) {
        const label = 'Per-account cash balance ' + (index + 1);
        if (!entry || typeof entry !== 'object') {
            throw new RangeError(label + ' must be an object.');
        }
        if (typeof entry.cashAccountId !== 'string' || !entry.cashAccountId.trim()) {
            throw new RangeError(label + ' cashAccountId must be a non-empty string.');
        }
        if (seen.has(entry.cashAccountId)) {
            throw new RangeError(
                'Duplicate per-account cash balance for cash account ' + entry.cashAccountId + '.',
            );
        }
        seen.add(entry.cashAccountId);
        if (typeof entry.investmentAccountId !== 'string' || !entry.investmentAccountId.trim()) {
            throw new RangeError(label + ' investmentAccountId must be a non-empty string.');
        }
        if (
            typeof entry.investmentAccountName !== 'string' ||
            !entry.investmentAccountName.trim()
        ) {
            throw new RangeError(label + ' investmentAccountName must be a non-empty string.');
        }
        total += finite(entry.balance, label + ' balance');
    }
    if (Math.abs(total - cash.balance) > 1e-6) {
        throw new RangeError(
            'Per-account cash balances (' +
                total +
                ') do not equal the reconciled cash balance (' +
                cash.balance +
                ') for this currency.',
        );
    }
    return supplied;
}

function validatePosition(position, index) {
    const label = 'Portfolio position ' + (index + 1);
    if (!position || typeof position !== 'object'
        || typeof position.accountId !== 'string' || !position.accountId.trim()
        || typeof position.accountName !== 'string' || !position.accountName.trim()
        || typeof position.instrumentId !== 'string' || !position.instrumentId.trim()
        || typeof position.instrumentName !== 'string' || !position.instrumentName.trim()
        || typeof position.currency !== 'string' || !position.currency.trim()) {
        throw new RangeError(label + ' has invalid identity, names or currency.');
    }
    finite(position.quantity, label + ' quantity', { minimum: 0 });
    finite(position.costBasis, label + ' cost basis', { minimum: 0 });
    finite(position.realizedGain, label + ' realized gain');
    finite(position.dividendIncome, label + ' dividend income', { minimum: 0 });
    finite(position.interestIncome, label + ' interest income', { minimum: 0 });
    finite(position.fees, label + ' fees', { minimum: 0 });
    finite(position.taxes, label + ' taxes', { minimum: 0 });
    if (position.marketValue !== null) finite(position.marketValue, label + ' market value', { minimum: 0 });
    if (position.unrealizedGain !== null) finite(position.unrealizedGain, label + ' unrealized gain');
}

/**
 * Build one cohesive per-currency portfolio overview from the existing FIFO
 * position projection and money-weighted performance results. This module
 * adds no financial formula, market-data lookup, FX conversion, or tax
 * calculation: every total is arithmetic over validated ledger figures, and
 * any figure that cannot be computed from real local data is reported as
 * unavailable with its reason instead of being estimated or invented.
 *
 * Allocation (by instrument type and by account) and total portfolio value
 * are suppressed for a currency when any open position lacks an eligible
 * valuation, or when reconciled cash is unavailable — no partial denominator
 * or partial total is ever substituted. Each currency summary also carries
 * an `accounts` breakdown (one entry per investment account, with that
 * account's positions, cost basis, gains, income, fees, taxes and
 * reconciled cash — the cash being the exact sum of the account's
 * reconciled cash-account balances from the performance result, or
 * unavailable with a reason when it cannot be attributed). The breakdown
 * is what lets the consolidated family holdings report one real entry per
 * real account instead of one per currency; it adds no figure the
 * positions and performance result do not already carry.
 */
export function buildPortfolioOverview({ positions, instruments, performance, asOfDate }) {
    if (!Array.isArray(positions) || !Array.isArray(instruments) || !Array.isArray(performance)) {
        throw new TypeError('Portfolio positions, instruments and performance results must be arrays.');
    }
    if (!(asOfDate instanceof Date) || !Number.isFinite(asOfDate.getTime())) {
        throw new RangeError('A valid portfolio as-of date is required.');
    }
    positions.forEach(validatePosition);
    const instrumentMap = new Map(instruments.map((item) => [item.id, item]));
    for (const position of positions) {
        const instrument = instrumentMap.get(position.instrumentId);
        if (!instrument) throw new RangeError('Portfolio position references an unknown instrument: ' + position.instrumentName + '.');
        if (instrument.currency !== position.currency) throw new RangeError('Portfolio position currency does not match its instrument currency.');
    }
    const performanceByCurrency = new Map();
    for (const result of performance) {
        if (!result || typeof result !== 'object' || typeof result.currency !== 'string' || !result.currency.trim()
            || !['available', 'unavailable'].includes(result.status)) {
            throw new RangeError('Portfolio performance results must carry a currency and an available/unavailable status.');
        }
        if (performanceByCurrency.has(result.currency)) throw new RangeError('Duplicate performance result for currency ' + result.currency + '.');
        performanceByCurrency.set(result.currency, result);
    }
    const currencies = [...new Set([
        ...positions.map((item) => item.currency),
        ...performance.map((item) => item.currency)
    ])].sort();
    const sum = (items, key) => items.reduce((total, item) => total + item[key], 0);
    const openValue = (item) => (item.quantity <= EPSILON ? 0 : item.marketValue);

    return {
        asOfDate: asOfDate.toISOString(),
        currencies: currencies.map((currency) => {
            const items = positions.filter((item) => item.currency === currency);
            const open = items.filter((item) => item.quantity > EPSILON);
            const missing = open
                .filter((item) => item.marketValue === null)
                .map((item) => ({
                    instrumentName: item.instrumentName,
                    accountId: item.accountId,
                    accountName: item.accountName,
                }))
                .sort(
                    (a, b) =>
                        a.instrumentName.localeCompare(b.instrumentName) ||
                        a.accountName.localeCompare(b.accountName),
                );
            const marketValue =
                missing.length > 0
                    ? null
                    : open.reduce((total, item) => total + openValue(item), 0);
            const unrealizedGain =
                missing.length > 0
                    ? null
                    : open.reduce(
                          (total, item) =>
                              total + (item.quantity <= EPSILON ? 0 : item.unrealizedGain),
                          0,
                      );
            const realizedGain = sum(items, 'realizedGain');
            const dividendIncome = sum(items, 'dividendIncome');
            const interestIncome = sum(items, 'interestIncome');
            const fees = sum(items, 'fees');
            const taxes = sum(items, 'taxes');
            const netGain = marketValue === null ? null
                : realizedGain + unrealizedGain + dividendIncome + interestIncome - fees - taxes;
            const result = performanceByCurrency.get(currency);
            const cash = !result
                ? { status: 'unavailable', balance: null, reason: 'No money-weighted performance result was produced for this currency.' }
                : result.status === 'available'
                    ? { status: 'available', balance: finite(result.cashBalance, 'Reconciled cash balance'), reason: null }
                    : { status: 'unavailable', balance: null, reason: result.reason };
            const xirr = !result
                ? { status: 'unavailable', xirr: null, reason: 'No money-weighted performance result was produced for this currency.', terminalValue: null, cashFlowCount: null }
                : result.status === 'available'
                    ? { status: 'available', xirr: finite(result.xirr, 'Portfolio XIRR'), reason: null,
                        terminalValue: finite(result.terminalValue, 'Portfolio terminal value', { minimum: 0 }),
                        cashFlowCount: result.cashFlowCount ?? null }
                    : { status: 'unavailable', xirr: null, reason: result.reason, terminalValue: null, cashFlowCount: null };
            const totalValue = marketValue === null || cash.status !== 'available' ? null : marketValue + cash.balance;
            const totalValueReason = marketValue === null
                ? 'Total portfolio value is unavailable: an open position has no eligible valuation.'
                : cash.status !== 'available'
                    ? 'Total portfolio value is unavailable: reconciled cash is unavailable — ' + cash.reason
                    : null;
            // Total return on open cost is a descriptive ratio (net gain
            // divided by open cost basis), not a time-weighted return: the
            // ledger has no opening portfolio value or dated value series
            // to support one, so no time-weighted figure is invented.
            const totalReturnOnCost = netGain === null
                ? { status: 'unavailable', value: null, reason: 'Total return on open cost is unavailable: an open position has no eligible valuation.' }
                : sum(items, 'costBasis') <= EPSILON
                    ? { status: 'unavailable', value: null, reason: 'Total return on open cost is unavailable: there is no open cost basis to divide by.' }
                    : { status: 'available', value: netGain / sum(items, 'costBasis'), reason: null };
            // Drawdown is never estimated for the real ledger: it needs a
            // dated series of portfolio values and the ledger records
            // valuations only as manual observations.
            const drawdown = { status: 'unavailable', value: null, reason: DRAWDOWN_UNAVAILABLE_REASON };
            const allocate = (keyOf, labelOf) => {
                if (missing.length > 0) {
                    return { status: 'unavailable', totalValue: null, rows: [],
                        reason: 'Allocation is unavailable: an open position has no eligible valuation; a partial allocation is not shown.' };
                }
                if (marketValue === null || marketValue <= EPSILON) {
                    return { status: 'empty', totalValue: 0, rows: [],
                        reason: 'No positively valued open positions are available for this currency.' };
                }
                const buckets = new Map();
                for (const item of open) {
                    const key = keyOf(item);
                    const bucket = buckets.get(key) ?? { key, label: labelOf(item), value: 0 };
                    bucket.value += openValue(item);
                    buckets.set(key, bucket);
                }
                const rows = [...buckets.values()]
                    .map((bucket) => ({ ...bucket, weightPercent: bucket.value / marketValue * 100 }))
                    .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
                return { status: 'available', totalValue: marketValue, rows, reason: null };
            };
            const allocationByType = allocate(
                (item) => instrumentMap.get(item.instrumentId).type,
                (item) => instrumentMap.get(item.instrumentId).type);
            const allocationByAccount = allocate((item) => item.accountId, (item) => item.accountName);
            const topHoldings = open
                .filter((item) => item.marketValue !== null)
                .map((item) => ({
                    instrumentName: item.instrumentName,
                    accountId: item.accountId,
                    accountName: item.accountName,
                    instrumentType: instrumentMap.get(item.instrumentId).type,
                    quantity: item.quantity, marketValue: item.marketValue,
                    weightPercent: marketValue !== null && marketValue > EPSILON ? item.marketValue / marketValue * 100 : null,
                    unrealizedGain: item.unrealizedGain,
                    valuationAsOf: item.valuationAsOf ?? null, valuationSource: item.valuationSource ?? null }))
                .sort((a, b) => b.marketValue - a.marketValue || a.instrumentName.localeCompare(b.instrumentName));
            // Per-investment-account breakdown, for per-real-account
            // cash splitting in the consolidated family holdings: every
            // account with positions in this currency, plus every
            // account owning a cash account in this currency (a
            // cash-only account still holds family cash). Positions are
            // grouped by accountId — account names are labels only and
            // are not assumed unique. Cash per account is the exact sum
            // of that account's reconciled cash-account balances from
            // the performance result; when the result carries no
            // per-cash-account balances (or cash is unavailable), the
            // account cash is unavailable with the currency reason and
            // the consolidator keeps the currency-level entry.
            const perAccountCash = validatePerAccountCash(result, cash);
            const accountsById = new Map();
            for (const item of items) {
                const bucket = accountsById.get(item.accountId) ?? {
                    accountId: item.accountId,
                    accountName: item.accountName,
                    items: [],
                };
                bucket.items.push(item);
                accountsById.set(item.accountId, bucket);
            }
            if (perAccountCash !== null) {
                for (const entry of perAccountCash) {
                    if (!accountsById.has(entry.investmentAccountId)) {
                        accountsById.set(entry.investmentAccountId, {
                            accountId: entry.investmentAccountId,
                            accountName: entry.investmentAccountName,
                            items: [],
                        });
                    }
                }
            }
            const accountCashFor = (accountId) => {
                if (cash.status !== 'available') {
                    return { status: 'unavailable', balance: null, reason: cash.reason };
                }
                if (perAccountCash === null) {
                    return {
                        status: 'unavailable',
                        balance: null,
                        reason: 'Per-account cash balances were not supplied with the performance result for this currency; only the currency total is known.',
                    };
                }
                const entries = perAccountCash.filter(
                    (entry) => entry.investmentAccountId === accountId,
                );
                if (entries.length === 0) {
                    return {
                        status: 'unavailable',
                        balance: null,
                        reason: 'No explicit cash account exists for this investment account.',
                    };
                }
                return {
                    status: 'available',
                    balance: entries.reduce((total, entry) => total + entry.balance, 0),
                    reason: null,
                };
            };
            const accounts = [...accountsById.values()]
                .sort((a, b) => a.accountId.localeCompare(b.accountId))
                .map((bucket) => {
                    const accountOpen = bucket.items.filter((item) => item.quantity > EPSILON);
                    const accountMissing = accountOpen.filter((item) => item.marketValue === null);
                    const accountMarketValue =
                        accountMissing.length > 0
                            ? null
                            : accountOpen.reduce((total, item) => total + openValue(item), 0);
                    const accountUnrealizedGain =
                        accountMissing.length > 0
                            ? null
                            : accountOpen.reduce(
                                  (total, item) =>
                                      total + (item.quantity <= EPSILON ? 0 : item.unrealizedGain),
                                  0,
                              );
                    return {
                        accountId: bucket.accountId,
                        accountName: bucket.accountName,
                        costBasis: sum(bucket.items, 'costBasis'),
                        marketValue: accountMarketValue,
                        realizedGain: sum(bucket.items, 'realizedGain'),
                        unrealizedGain: accountUnrealizedGain,
                        dividendIncome: sum(bucket.items, 'dividendIncome'),
                        interestIncome: sum(bucket.items, 'interestIncome'),
                        fees: sum(bucket.items, 'fees'),
                        taxes: sum(bucket.items, 'taxes'),
                        cash: accountCashFor(bucket.accountId),
                        topHoldings: topHoldings.filter(
                            (holding) => holding.accountId === bucket.accountId,
                        ),
                        unvaluedHoldings: missing.filter(
                            (holding) => holding.accountId === bucket.accountId,
                        ),
                    };
                });
            return {
                currency,
                positionCount: items.length,
                openPositionCount: open.length,
                valuedOpenPositionCount: open.length - missing.length,
                missingValuations: missing,
                costBasis: sum(items, 'costBasis'),
                marketValue,
                realizedGain,
                unrealizedGain,
                dividendIncome,
                interestIncome,
                incomeTotal: dividendIncome + interestIncome,
                fees,
                taxes,
                netGain,
                totalReturnOnCost,
                drawdown,
                cash,
                performance: xirr,
                totalValue,
                totalValueReason,
                allocationByType,
                allocationByAccount,
                topHoldings,
                unvaluedHoldings: missing,
                accounts,
            };
        })
    };
}

function csvText(value) {
    let text = String(value ?? '');
    if (/^\s*[=+\-@]/u.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
}

function csvNumber(value) {
    return value === null || value === undefined ? '' : String(finite(value, 'CSV numeric value'));
}

/** Spreadsheet-safe CSV export of the exact overview figures (no new data). */
export function portfolioOverviewToCsv(input) {
    if (!input || typeof input !== 'object' || !Array.isArray(input.currencies)
        || typeof input.asOfDate !== 'string' || !Number.isFinite(Date.parse(input.asOfDate))) {
        throw new TypeError('A validated portfolio overview with an as-of date is required.');
    }
    const header = ['RecordType', 'Currency', 'AsOfDate', 'AccountName', 'InstrumentName', 'InstrumentType',
        'Quantity', 'OpenCostBasis', 'MarketValue', 'MarketWeightPercent', 'RealizedGain', 'UnrealizedGain',
        'DividendIncome', 'InterestIncome', 'Fees', 'Taxes', 'NetGain', 'CashBalance', 'TotalPortfolioValue',
        'Xirr', 'TotalReturnOnCost', 'DrawdownStatus', 'DrawdownReason', 'Status', 'Reason'];
    const rows = [];
    for (const summary of input.currencies) {
        if (!summary || typeof summary.currency !== 'string') throw new RangeError('Portfolio overview currency summaries are invalid.');
        const status = summary.marketValue === null || summary.cash.status !== 'available' ? 'incomplete' : 'available';
        const reason = summary.marketValue === null
            ? 'An open position has no eligible valuation.'
            : summary.cash.status !== 'available' ? summary.cash.reason ?? 'Reconciled cash is unavailable.' : '';
        const totalReturnOnCost = summary.totalReturnOnCost?.status === 'available'
            ? csvNumber(summary.totalReturnOnCost.value) : '';
        const drawdownStatus = summary.drawdown?.status ?? 'unavailable';
        const drawdownReason = summary.drawdown?.reason ?? DRAWDOWN_UNAVAILABLE_REASON;
        rows.push([csvText('Summary'), csvText(summary.currency), csvText(input.asOfDate), '', '', '',
            '', csvNumber(summary.costBasis), csvNumber(summary.marketValue), '', csvNumber(summary.realizedGain),
            csvNumber(summary.unrealizedGain), csvNumber(summary.dividendIncome), csvNumber(summary.interestIncome),
            csvNumber(summary.fees), csvNumber(summary.taxes), csvNumber(summary.netGain),
            csvNumber(summary.cash.balance), csvNumber(summary.totalValue),
            summary.performance.status === 'available' ? csvNumber(summary.performance.xirr) : '',
            totalReturnOnCost, csvText(drawdownStatus), csvText(drawdownReason),
            csvText(status), csvText(reason)].join(','));
        for (const row of summary.allocationByType?.rows ?? []) {
            rows.push([csvText('AllocationByType'), csvText(summary.currency), csvText(input.asOfDate), '', '',
                csvText(row.key), '', '', csvNumber(row.value), csvNumber(row.weightPercent), '', '', '', '', '', '',
                '', '', '', '', '', '', '', csvText(summary.allocationByType.status), csvText(summary.allocationByType.reason ?? '')].join(','));
        }
        for (const row of summary.allocationByAccount?.rows ?? []) {
            rows.push([csvText('AllocationByAccount'), csvText(summary.currency), csvText(input.asOfDate),
                csvText(row.label), '', '', '', '', csvNumber(row.value), csvNumber(row.weightPercent), '', '', '', '',
                '', '', '', '', '', '', '', '', '', csvText(summary.allocationByAccount.status),
                csvText(summary.allocationByAccount.reason ?? '')].join(','));
        }
        for (const holding of summary.topHoldings ?? []) {
            rows.push([csvText('Holding'), csvText(summary.currency), csvText(input.asOfDate),
                csvText(holding.accountName), csvText(holding.instrumentName), csvText(holding.instrumentType),
                csvNumber(holding.quantity), '', csvNumber(holding.marketValue), csvNumber(holding.weightPercent),
                '', csvNumber(holding.unrealizedGain), '', '', '', '', '', '', '', '', '', '', '',
                csvText('available'), csvText('')].join(','));
        }
        for (const holding of summary.unvaluedHoldings ?? []) {
            rows.push([csvText('Holding'), csvText(summary.currency), csvText(input.asOfDate),
                csvText(holding.accountName), csvText(holding.instrumentName), '', '', '', '', '', '', '', '', '',
                '', '', '', '', '', '', '', '', csvText('incomplete'),
                csvText('Open position has no eligible valuation.')].join(','));
        }
    }
    return [header.join(','), ...rows].join('\r\n') + '\r\n';
}

const escapeHtml = (value) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

/** Render a local-only standalone (script-free) HTML report from the exact overview figures (no new data). */
export function portfolioOverviewToHtml(input, generatedAt = new Date().toISOString()) {
    if (!input || typeof input !== 'object' || !Array.isArray(input.currencies)
        || typeof input.asOfDate !== 'string' || !Number.isFinite(Date.parse(input.asOfDate))) {
        throw new TypeError('A validated portfolio overview with an as-of date is required.');
    }
    if (typeof generatedAt !== 'string' || !Number.isFinite(Date.parse(generatedAt))
        || new Date(generatedAt).toISOString() !== generatedAt) {
        throw new RangeError('Report generation timestamp must be a canonical UTC ISO-8601 timestamp.');
    }
    const dateLabel = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(input.asOfDate));
    const generatedLabel = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(new Date(generatedAt));
    const sections = input.currencies.map((summary) => {
        if (!summary || typeof summary.currency !== 'string') throw new RangeError('Portfolio overview currency summaries are invalid.');
        const metrics = [
            ['Total portfolio value', summary.totalValue === null ? 'Unavailable — ' + (summary.totalValueReason ?? 'see note below') : formatMoney(summary.totalValue, summary.currency)],
            ['Holdings market value', summary.marketValue === null ? 'Unavailable — valuation missing' : formatMoney(summary.marketValue, summary.currency)],
            ['Reconciled cash', summary.cash.status === 'available' ? formatMoney(summary.cash.balance, summary.currency) : 'Unavailable — ' + summary.cash.reason],
            ['Open cost basis', formatMoney(finite(summary.costBasis, 'Open cost basis', { minimum: 0 }), summary.currency)],
            ['Unrealised P&L', summary.unrealizedGain === null ? 'Unavailable — valuation missing' : formatMoney(summary.unrealizedGain, summary.currency)],
            ['Realised P&L', formatMoney(finite(summary.realizedGain, 'Realised P&L'), summary.currency)],
            ['Dividend income', formatMoney(finite(summary.dividendIncome, 'Dividend income', { minimum: 0 }), summary.currency)],
            ['Interest income', formatMoney(finite(summary.interestIncome, 'Interest income', { minimum: 0 }), summary.currency)],
            ['Income (dividends + interest)', formatMoney(finite(summary.incomeTotal, 'Income total', { minimum: 0 }), summary.currency)],
            ['Fees + taxes recorded', formatMoney(finite(summary.fees, 'Fees', { minimum: 0 }) + finite(summary.taxes, 'Taxes', { minimum: 0 }), summary.currency)],
            ['Net gain', summary.netGain === null ? 'Unavailable — valuation missing' : formatMoney(summary.netGain, summary.currency)],
            ['Total return on open cost', summary.totalReturnOnCost?.status === 'available' ? formatPercent(summary.totalReturnOnCost.value) : 'Unavailable — ' + (summary.totalReturnOnCost?.reason ?? 'no reason recorded')],
            ['Maximum drawdown', 'Unavailable — ' + (summary.drawdown?.reason ?? DRAWDOWN_UNAVAILABLE_REASON)],
            ['Annualised return (XIRR)', summary.performance.status === 'available' ? formatPercent(summary.performance.xirr) : 'Unavailable — ' + summary.performance.reason],
        ];
        const cards = metrics.map(([label, value]) => '<article class="metric"><span>' + escapeHtml(label) + '</span><strong>' + escapeHtml(value) + '</strong></article>').join('');
        const allocationRows = (allocation) => (allocation?.rows ?? []).map((row) => '<tr><td>' + escapeHtml(row.label)
            + '</td><td class="numeric">' + escapeHtml(formatMoney(row.value, summary.currency)) + '</td><td class="numeric">'
            + escapeHtml(row.weightPercent.toFixed(1) + '%') + '</td></tr>').join('')
            || '<tr><td colspan="3">' + escapeHtml(allocation?.reason ?? 'No allocation available.') + '</td></tr>';
        const holdingRows = (summary.topHoldings ?? []).map((holding) => '<tr><td>' + escapeHtml(holding.instrumentName)
            + '</td><td>' + escapeHtml(holding.accountName) + '</td><td>' + escapeHtml(holding.instrumentType)
            + '</td><td class="numeric">' + escapeHtml(String(holding.quantity)) + '</td><td class="numeric">'
            + escapeHtml(formatMoney(holding.marketValue, summary.currency)) + '</td><td class="numeric">'
            + escapeHtml(holding.weightPercent === null ? '—' : holding.weightPercent.toFixed(1) + '%') + '</td><td class="numeric">'
            + escapeHtml(holding.unrealizedGain === null ? 'Unavailable' : formatMoney(holding.unrealizedGain, summary.currency))
            + '</td><td>' + escapeHtml(holding.valuationAsOf ? new Date(holding.valuationAsOf).toLocaleDateString('en-IN', { timeZone: 'UTC' }) + ' · ' + (holding.valuationSource ?? '') : 'Missing') + '</td></tr>').join('')
            + (summary.unvaluedHoldings ?? []).map((holding) => '<tr><td>' + escapeHtml(holding.instrumentName)
                + '</td><td>' + escapeHtml(holding.accountName) + '</td><td>—</td><td class="numeric">—</td><td class="numeric">Unavailable</td><td class="numeric">—</td><td class="numeric">Unavailable</td><td>Missing</td></tr>').join('')
            || '<tr><td colspan="8">No open holdings at the selected as-of date.</td></tr>';
        const warnings = [
            ...(summary.totalValueReason ? [summary.currency + ': ' + summary.totalValueReason] : []),
            ...(summary.unvaluedHoldings ?? []).map((holding) => holding.instrumentName + ' in ' + holding.accountName
                + ' (' + summary.currency + ') has an open quantity but no valuation on or before ' + input.asOfDate.slice(0, 10)
                + '. Market value, unrealised P&L, allocation and total value are unavailable for this currency.'),
        ];
        return '<section><h2>Currency review — ' + escapeHtml(summary.currency) + '</h2><div class="summary">' + cards + '</div>'
            + '<p class="muted">' + summary.openPositionCount + ' open position' + (summary.openPositionCount === 1 ? '' : 's')
            + ' · ' + summary.valuedOpenPositionCount + ' valued · '
            + (summary.performance.status === 'available'
                ? summary.performance.cashFlowCount + ' dated investor cash flows'
                : 'XIRR needs reconciled cash and a complete terminal value') + '</p>'
            + (warnings.length ? '<p class="muted">' + warnings.map(escapeHtml).join('<br>') + '</p>' : '')
            + '<h3>Allocation by instrument type</h3><div class="table-wrap"><table><thead><tr><th>Type</th><th class="numeric">Market value</th><th class="numeric">Weight</th></tr></thead><tbody>' + allocationRows(summary.allocationByType) + '</tbody></table></div>'
            + '<h3>Allocation by account</h3><div class="table-wrap"><table><thead><tr><th>Account</th><th class="numeric">Market value</th><th class="numeric">Weight</th></tr></thead><tbody>' + allocationRows(summary.allocationByAccount) + '</tbody></table></div>'
            + '<h3>Holdings by market value</h3><div class="table-wrap"><table><thead><tr><th>Instrument</th><th>Account</th><th>Type</th><th class="numeric">Quantity</th><th class="numeric">Market value</th><th class="numeric">Weight</th><th class="numeric">Unrealised P&amp;L</th><th>Valuation</th></tr></thead><tbody>' + holdingRows + '</tbody></table></div></section>';
    }).join('');
    const empty = input.currencies.length === 0 ? '<section><h2>No investment performance data</h2><p>No positions or per-currency XIRR results were available at the selected as-of date.</p></section>' : '';
    return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
        + '<title>PFO OS — Portfolio overview</title><style>'
        + ':root{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color:#182b25;background:#f5f8f6}*{box-sizing:border-box}'
        + 'body{margin:0;padding:clamp(1rem,4vw,2.5rem);line-height:1.5}main{max-width:1400px;margin:0 auto}'
        + 'header,section,footer{background:#fff;border:1px solid #d6e0da;border-radius:12px;padding:clamp(1rem,3vw,1.5rem);margin-bottom:1rem}'
        + 'h1{font-size:clamp(1.5rem,4vw,2.25rem);margin:.2rem 0}h2{font-size:1.15rem;margin-top:0}.muted{color:#52645d;font-size:.9rem;overflow-wrap:anywhere}'
        + '.summary{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:.7rem;margin:1rem 0}'
        + '.metric{background:#f5f8f6;border:1px solid #e0e8e2;border-radius:8px;padding:.85rem;min-width:0}.metric span{display:block;color:#52645d;font-size:.82rem}'
        + '.metric strong{display:block;margin-top:.35rem;font-size:1.08rem;overflow-wrap:anywhere}.table-wrap{overflow-x:auto}'
        + 'table{width:100%;border-collapse:collapse;min-width:900px}th,td{text-align:left;padding:.65rem .5rem;border-bottom:1px solid #dce5df;vertical-align:top;overflow-wrap:anywhere}'
        + 'th{background:#f5f8f6;font-size:.8rem}.numeric{text-align:right;font-variant-numeric:tabular-nums}footer{font-size:.88rem;color:#52645d}'
        + '@page{margin:12mm}@media print{body{padding:0;background:#fff}header,section,footer{break-inside:avoid;border-radius:0}.table-wrap{overflow:visible}table{font-size:7pt;min-width:0}tr{break-inside:avoid}}'
        + '</style></head><body><main><header><p class="muted">PFO OS · PRIVATE LOCAL REPORT</p><h1>Portfolio overview</h1>'
        + '<p class="muted">As-of: ' + escapeHtml(dateLabel) + ' · Generated locally: ' + escapeHtml(generatedLabel)
        + ' UTC · Currencies are presented separately; no FX conversion is performed.</p></header>'
        + (sections || empty)
        + '<footer><strong>Methodology and limitations</strong><p>Holdings use FIFO cost basis; market values use recorded valuations only. Net gain combines realised and unrealised price gains, dividends and interest, less recorded fees and taxes. It is not XIRR or a tax calculation. Total return on open cost is net gain divided by open cost basis — a descriptive ratio, not a time-weighted return. XIRR is the annualised money-weighted return from explicit investor cash flows and a complete terminal value (reconciled cash plus valued holdings); when cash cannot be reconciled or a holding lacks a valuation, XIRR stays unavailable.</p>'
        + '<p>Maximum drawdown is not computed for the real ledger: it needs a dated series of portfolio values, and the ledger records valuations only as manual observations. Drawdown is available for paper portfolios, which replay dated valuations. Total portfolio value is holdings market value plus reconciled cash, shown only when both are known. No currency conversion, inferred prices, external market-data lookup, corporate-action adjustment, tax advice, risk score, recommendation or trading instruction is included. This standalone report contains no scripts, remote assets or network dependencies. It may contain sensitive household financial information; keep it private.</p></footer>'
        + '</main></body></html>';
}

function formatMoney(amount, currency) {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount);
}

function formatPercent(value) {
    return new Intl.NumberFormat('en-IN', { style: 'percent', maximumFractionDigits: 2 }).format(value);
}

const LEDGER_KEYS = { investmentAccounts: 'pfo-os.investment-accounts.v1', investmentInstruments: 'pfo-os.investment-instruments.v1',
        investmentTransactions: 'pfo-os.investment-transactions.v1', investmentValuations: 'pfo-os.investment-valuations.v1' };
function readLedgerCollections() {
    const input = {};
    for (const [name, key] of Object.entries(LEDGER_KEYS)) {
        const value = sharedWorkspaceSnapshot().read(key, []);
        if (!Array.isArray(value)) throw new Error('Saved ' + name + ' data is not an array.');
        input[name] = value;
    }
    return validateInvestmentLedgerCollections(input);
}

const CASH_KEYS = { investmentCashAccounts: 'pfo-os.investment-cash-accounts.v1',
    investmentCashMovements: 'pfo-os.investment-cash-movements.v1',
    investmentCashTransfers: 'pfo-os.investment-cash-transfers.v1',
    investmentCashStatements: 'pfo-os.investment-cash-statements.v1' };
function readCashCollections(ledger) {
    const input = {};
    for (const [name, key] of Object.entries(CASH_KEYS)) {
        const value = sharedWorkspaceSnapshot().read(key, []);
        if (!Array.isArray(value)) throw new Error('Saved ' + name + ' data is not a collection.');
        input[name] = value;
    }
    return validateInvestmentCashCollections({ ...ledger, ...input });
}

function clearOverview() {
    latestOverview = null;
    const exportHtmlButton = $('#investment-portfolio-overview-export-html');
    if (exportHtmlButton) exportHtmlButton.disabled = true;
    const exportButton = $('#investment-portfolio-overview-export-csv');
    if (exportButton) exportButton.disabled = true;
    clearConsolidatedFamily();
}

function clearConsolidatedFamily() {
    latestConsolidated = null;
    latestConsolidatedRequest = null;
    const summaries = $('#investment-consolidated-summaries');
    if (summaries) summaries.replaceChildren();
    const accounts = $('#investment-consolidated-accounts');
    if (accounts) accounts.replaceChildren();
    const error = $('#investment-consolidated-error');
    if (error) {
        error.hidden = true;
        error.textContent = '';
    }
    const exportHtmlButton = $('#investment-consolidated-export-html');
    if (exportHtmlButton) exportHtmlButton.disabled = true;
    const exportCsvButton = $('#investment-consolidated-export-csv');
    if (exportCsvButton) exportCsvButton.disabled = true;
}

function addLine(card, label, value) {
    const line = document.createElement('div');
    const name = document.createElement('span');
    name.textContent = label;
    const amount = document.createElement('strong');
    amount.textContent = value;
    line.append(name, amount);
    card.append(line);
}

function renderAllocation(container, title, allocation, currency) {
    const heading = document.createElement('h4');
    heading.textContent = title + ' · ' + currency;
    container.append(heading);
    if (allocation.status !== 'available') {
        const note = document.createElement('p');
        note.className = 'investment-reconciliation-warning';
        note.textContent = allocation.reason;
        container.append(note);
        return;
    }
    const bar = document.createElement('div');
    bar.className = 'allocation-bar';
    bar.setAttribute('role', 'img');
    bar.setAttribute('aria-label', title + ' by market value for ' + currency);
    allocation.rows.forEach((row, index) => {
        const segment = document.createElement('span');
        segment.className = 'allocation-segment';
        segment.title = row.label + ': ' + formatMoney(row.value, currency);
        segment.style.width = (row.weightPercent).toFixed(4) + '%';
        segment.style.background = COLORS[index % COLORS.length];
        bar.append(segment);
    });
    const legend = document.createElement('div');
    legend.className = 'allocation-legend';
    allocation.rows.forEach((row, index) => {
        const item = document.createElement('div');
        item.className = 'legend-item';
        const dot = document.createElement('span');
        dot.className = 'legend-dot';
        dot.style.background = COLORS[index % COLORS.length];
        const name = document.createElement('span');
        name.className = 'legend-name';
        name.title = row.label;
        name.textContent = row.label;
        const value = document.createElement('span');
        value.className = 'legend-value';
        value.textContent = row.weightPercent.toFixed(1) + '% · ' + formatMoney(row.value, currency);
        item.append(dot, name, value);
        legend.append(item);
    });
    container.append(bar, legend);
}

function renderOverview(performanceCalculator) {
    clearOverview();
    const summaries = $('#investment-portfolio-overview-summaries');
    const allocation = $('#investment-portfolio-overview-allocation');
    const holdingRows = $('#investment-portfolio-overview-holding-rows');
    const warnings = $('#investment-portfolio-overview-warnings');
    const error = $('#investment-portfolio-overview-error');
    summaries.replaceChildren();
    allocation.replaceChildren();
    holdingRows.replaceChildren();
    warnings.replaceChildren();
    error.hidden = true;
    error.textContent = '';
    const isPrivate = $('#workspace-label')?.textContent.includes('PRIVATE');
    $('#investment-portfolio-overview-demo-note').hidden = Boolean(isPrivate);
    if (!isPrivate) {
        const note = document.createElement('p');
        note.className = 'form-note';
        note.textContent = 'Switch to the private workspace to view your portfolio overview. Sample data is never mixed into portfolio figures.';
        summaries.append(note);
        return;
    }
    try {
        const date = $('#investment-portfolio-overview-as-of').value;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Select a valid portfolio as-of date.');
        const [year, month, day] = date.split('-').map(Number);
        const asOfDate = new Date(Date.UTC(year, month - 1, day, 23, 59, 59, 999));
        if (asOfDate.getUTCFullYear() !== year || asOfDate.getUTCMonth() !== month - 1 || asOfDate.getUTCDate() !== day) {
            throw new Error('Select a valid calendar date.');
        }
        const ledger = readLedgerCollections();
        const cash = readCashCollections(ledger);
        // Stored corporate-action evidence resolves through the
        // shared partition: valid split/dividend records apply, and
        // valid unmodelled records are flagged on the affected
        // positions with the reason instead of bricking the view or
        // being silently omitted (Mission 9, sequence 4).
        const { actions: corporateActions, unapplied: unappliedCorporateActions } =
            partitionStoredCorporateActionsForPortfolio(readStoredCorporateActions(), asOfDate);
        const positions = analyzeInvestmentPortfolio({ accounts: ledger.investmentAccounts,
            instruments: ledger.investmentInstruments, transactions: ledger.investmentTransactions,
            valuations: ledger.investmentValuations, asOfDate, corporateActions, unappliedCorporateActions });
        let performance = [];
        let performanceError = null;
        try {
            performance = analyzeInvestmentPortfolioPerformance({
                accounts: ledger.investmentAccounts, instruments: ledger.investmentInstruments,
                transactions: ledger.investmentTransactions, valuations: ledger.investmentValuations,
                ...cash, asOfDate, recordedAt: new Date(), performanceCalculator, corporateActions
            });
        } catch (performanceFailure) {
            performanceError = performanceFailure instanceof Error ? performanceFailure.message : 'Portfolio XIRR could not be calculated.';
        }
        const overview = buildPortfolioOverview({ positions, instruments: ledger.investmentInstruments, performance, asOfDate });
        if (performanceError) {
            const warning = document.createElement('p');
            warning.className = 'investment-reconciliation-error';
            warning.textContent = 'Portfolio XIRR unavailable: ' + performanceError;
            warnings.append(warning);
        }
        for (const line of [...unappliedCorporateActionWarnings(positions), ...dividendDoubleCountWarnings(positions)]) {
            const warning = document.createElement('p');
            warning.className = 'investment-reconciliation-warning';
            warning.textContent = line;
            warnings.append(warning);
        }
        if (!overview.currencies.length) {
            const note = document.createElement('p');
            note.className = 'form-note';
            note.textContent = 'No investment transactions are recorded on or before ' + date + '. Add accounts, instruments and transactions in the investment ledger below to see your portfolio overview.';
            summaries.append(note);
        }
        for (const summary of overview.currencies) {
            const card = document.createElement('article');
            card.className = 'investment-portfolio-card';
            const title = document.createElement('h4');
            title.textContent = 'Portfolio totals · ' + summary.currency;
            card.append(title);
            addLine(card, 'Total portfolio value', summary.totalValue === null
                ? 'Unavailable — see note below' : formatMoney(summary.totalValue, summary.currency));
            addLine(card, 'Holdings market value', summary.marketValue === null
                ? 'Unavailable — valuation missing' : formatMoney(summary.marketValue, summary.currency));
            addLine(card, 'Reconciled cash', summary.cash.status === 'available'
                ? formatMoney(summary.cash.balance, summary.currency) : 'Unavailable — ' + summary.cash.reason);
            addLine(card, 'Open cost basis', formatMoney(summary.costBasis, summary.currency));
            addLine(card, 'Unrealised P&L', summary.unrealizedGain === null
                ? 'Unavailable — valuation missing' : formatMoney(summary.unrealizedGain, summary.currency));
            addLine(card, 'Realised P&L', formatMoney(summary.realizedGain, summary.currency));
            addLine(card, 'Dividend income', formatMoney(summary.dividendIncome, summary.currency));
            addLine(card, 'Interest income', formatMoney(summary.interestIncome, summary.currency));
            addLine(card, 'Income (dividends + interest)', formatMoney(summary.incomeTotal, summary.currency));
            addLine(card, 'Fees + taxes recorded', formatMoney(summary.fees + summary.taxes, summary.currency));
            addLine(card, 'Net gain', summary.netGain === null
                ? 'Unavailable — valuation missing' : formatMoney(summary.netGain, summary.currency));
            addLine(card, 'Total return on open cost', summary.totalReturnOnCost.status === 'available'
                ? formatPercent(summary.totalReturnOnCost.value) : 'Unavailable — ' + summary.totalReturnOnCost.reason);
            addLine(card, 'Maximum drawdown', 'Unavailable — ' + summary.drawdown.reason);
            addLine(card, 'Annualised return (XIRR)', summary.performance.status === 'available'
                ? formatPercent(summary.performance.xirr) : 'Unavailable — ' + summary.performance.reason);
            const meta = document.createElement('p');
            meta.className = 'form-note';
            meta.textContent = summary.openPositionCount + ' open position' + (summary.openPositionCount === 1 ? '' : 's')
                + ' · ' + summary.valuedOpenPositionCount + ' valued · '
                + (summary.performance.status === 'available'
                    ? summary.performance.cashFlowCount + ' dated investor cash flows'
                    : 'XIRR needs reconciled cash and a complete terminal value');
            card.append(meta);
            summaries.append(card);
            if (summary.totalValueReason) {
                const warning = document.createElement('p');
                warning.className = 'investment-reconciliation-warning';
                warning.textContent = summary.currency + ': ' + summary.totalValueReason;
                warnings.append(warning);
            }
            for (const holding of summary.unvaluedHoldings) {
                const warning = document.createElement('p');
                warning.className = 'investment-reconciliation-warning';
                warning.textContent = holding.instrumentName + ' in ' + holding.accountName
                    + ' (' + summary.currency + ') has an open quantity but no valuation on or before ' + date
                    + '. Market value, unrealised P&L, allocation and total value are unavailable for this currency.';
                warnings.append(warning);
            }
            renderAllocation(allocation, 'Allocation by instrument type', summary.allocationByType, summary.currency);
            renderAllocation(allocation, 'Allocation by account', summary.allocationByAccount, summary.currency);
            for (const holding of summary.topHoldings) {
                const row = document.createElement('tr');
                const addCell = (value, align = false) => {
                    const cell = document.createElement('td');
                    cell.textContent = value;
                    if (align) cell.className = 'align-right';
                    row.append(cell);
                };
                addCell(holding.instrumentName);
                addCell(holding.accountName);
                addCell(holding.instrumentType);
                addCell(summary.currency);
                addCell(new Intl.NumberFormat('en-IN', { maximumFractionDigits: 8 }).format(holding.quantity), true);
                addCell(formatMoney(holding.marketValue, summary.currency), true);
                addCell(holding.weightPercent === null ? '—' : holding.weightPercent.toFixed(1) + '%', true);
                addCell(holding.unrealizedGain === null ? 'Unavailable' : formatMoney(holding.unrealizedGain, summary.currency), true);
                addCell(holding.valuationAsOf
                    ? new Date(holding.valuationAsOf).toLocaleDateString('en-IN', { timeZone: 'UTC' }) + ' · ' + (holding.valuationSource ?? '')
                    : 'Missing');
                holdingRows.append(row);
            }
            for (const holding of summary.unvaluedHoldings) {
                const row = document.createElement('tr');
                const addCell = (value, align = false) => {
                    const cell = document.createElement('td');
                    cell.textContent = value;
                    if (align) cell.className = 'align-right';
                    row.append(cell);
                };
                addCell(holding.instrumentName);
                addCell(holding.accountName);
                addCell('—');
                addCell(summary.currency);
                addCell('—', true);
                addCell('Unavailable', true);
                addCell('—', true);
                addCell('Unavailable', true);
                addCell('Missing');
                holdingRows.append(row);
            }
        }
        if (!holdingRows.childElementCount) {
            const row = document.createElement('tr');
            const cell = document.createElement('td');
            cell.colSpan = 9;
            cell.textContent = 'No open holdings at the selected as-of date.';
            row.append(cell);
            holdingRows.append(row);
        }
        if (!warnings.childElementCount) {
            const note = document.createElement('p');
            note.className = 'form-note';
            note.textContent = 'No missing-valuation or performance exceptions were found for this as-of date.';
            warnings.append(note);
        }
        latestOverview = overview;
        $('#investment-portfolio-overview-export-html').disabled = false;
        $('#investment-portfolio-overview-export-csv').disabled = false;
    } catch (failure) {
        error.textContent = failure instanceof Error ? failure.message : 'Portfolio overview could not be completed.';
        error.hidden = false;
    }
}

function downloadOverviewHtml() {
    if (!latestOverview || !$('#workspace-label')?.textContent.includes('PRIVATE')) return;
    const content = portfolioOverviewToHtml(latestOverview);
    const blob = new Blob([content], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'pfo-portfolio-overview-' + latestOverview.asOfDate.slice(0, 10) + '.html';
    anchor.hidden = true;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadOverviewCsv() {
    if (!latestOverview || !$('#workspace-label')?.textContent.includes('PRIVATE')) return;
    const content = portfolioOverviewToCsv(latestOverview);
    const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'pfo-portfolio-overview-' + latestOverview.asOfDate.slice(0, 10) + '.csv';
    anchor.hidden = true;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function minorToMajor(minorUnits) {
    return minorUnits / 100;
}

function renderConsolidatedFamily(report) {
    const summaries = $('#investment-consolidated-summaries');
    const accounts = $('#investment-consolidated-accounts');
    summaries.replaceChildren();
    accounts.replaceChildren();
    for (const family of report.currencies) {
        const card = document.createElement('article');
        card.className = 'investment-portfolio-card';
        const title = document.createElement('h4');
        title.textContent = 'Family totals · ' + family.currency;
        card.append(title);
        addLine(card, 'Total family value', family.totalValueMinorUnits === null
            ? 'Unavailable — see note below' : formatMoney(minorToMajor(family.totalValueMinorUnits), family.currency));
        addLine(card, 'Holdings market value', family.holdingsValueMinorUnits === null
            ? 'Unavailable — valuation missing' : formatMoney(minorToMajor(family.holdingsValueMinorUnits), family.currency));
        addLine(card, 'Cash', family.cashMinorUnits === null
            ? 'Unavailable — ' + (family.cashUnavailableReason ?? 'no reason recorded') : formatMoney(minorToMajor(family.cashMinorUnits), family.currency));
        addLine(card, 'Open cost basis', formatMoney(minorToMajor(family.costBasisMinorUnits), family.currency));
        addLine(card, 'Unrealised P&L', family.unrealizedPnlMinorUnits === null
            ? 'Unavailable — valuation missing' : formatMoney(minorToMajor(family.unrealizedPnlMinorUnits), family.currency));
        addLine(card, 'Realised P&L', formatMoney(minorToMajor(family.realizedPnlMinorUnits), family.currency));
        addLine(card, 'Income (dividends + interest)', formatMoney(minorToMajor(family.dividendIncomeMinorUnits + family.interestIncomeMinorUnits), family.currency));
        addLine(card, 'Fees + taxes recorded', formatMoney(minorToMajor(family.feesMinorUnits + family.taxesMinorUnits), family.currency));
        addLine(card, 'Net gain', family.netGainMinorUnits === null
            ? 'Unavailable — valuation missing' : formatMoney(minorToMajor(family.netGainMinorUnits), family.currency));
        addLine(card, 'Total return on open cost', family.totalReturnOnCost === null
            ? 'Unavailable — ' + (family.totalReturnOnCostUnavailableReason ?? 'no reason recorded') : formatPercent(family.totalReturnOnCost));
        addLine(card, 'Family XIRR', 'Unavailable — needs a combined dated cash-flow series (see note below)');
        addLine(card, 'Family maximum drawdown', 'Unavailable — needs a dated series of family values (see note below)');
        const meta = document.createElement('p');
        meta.className = 'form-note';
        meta.textContent = family.accountCount + ' account' + (family.accountCount === 1 ? '' : 's')
            + ' · Family as-of ' + new Date(report.asOf).toLocaleDateString('en-IN', { timeZone: 'UTC' })
            + ' · Accounts are as of their own dates where they differ.';
        card.append(meta);
        summaries.append(card);

        const accountTable = document.createElement('div');
        accountTable.className = 'table-wrap';
        const table = document.createElement('table');
        const caption = document.createElement('caption');
        caption.textContent =
            'Accounts · ' +
            family.currency +
            ' — paper accounts carry virtual cash; real-ledger entries report recorded holdings, one per real account where cash is attributable to the account (otherwise one entry per currency).';
        table.append(caption);
        const head = document.createElement('thead');
        const headRow = document.createElement('tr');
        for (const label of ['Account', 'Kind', 'As of', 'Cash', 'Holdings value', 'Cost basis', 'Realised P&L', 'Unrealised P&L', 'Net gain', 'Total value', 'Completeness']) {
            const cell = document.createElement('th');
            cell.textContent = label;
            headRow.append(cell);
        }
        head.append(headRow);
        table.append(head);
        const body = document.createElement('tbody');
        for (const account of family.accounts) {
            const row = document.createElement('tr');
            const addCell = (value, align = false) => {
                const cell = document.createElement('td');
                cell.textContent = value;
                if (align) cell.className = 'align-right';
                row.append(cell);
            };
            addCell(account.accountName);
            addCell(account.kind);
            addCell(new Date(account.asOf).toLocaleDateString('en-IN', { timeZone: 'UTC' }));
            addCell(account.cashMinorUnits === null ? 'Unavailable' : formatMoney(minorToMajor(account.cashMinorUnits), family.currency), true);
            addCell(account.holdingsValueMinorUnits === null ? 'Unavailable' : formatMoney(minorToMajor(account.holdingsValueMinorUnits), family.currency), true);
            addCell(formatMoney(minorToMajor(account.costBasisMinorUnits), family.currency), true);
            addCell(formatMoney(minorToMajor(account.realizedPnlMinorUnits), family.currency), true);
            addCell(account.unrealizedPnlMinorUnits === null ? 'Unavailable' : formatMoney(minorToMajor(account.unrealizedPnlMinorUnits), family.currency), true);
            addCell(account.netGainMinorUnits === null ? 'Unavailable' : formatMoney(minorToMajor(account.netGainMinorUnits), family.currency), true);
            addCell(account.totalValueMinorUnits === null ? 'Unavailable' : formatMoney(minorToMajor(account.totalValueMinorUnits), family.currency), true);
            addCell(account.complete ? 'Complete' : account.incompletenessReasons.join('; '));
            body.append(row);
        }
        table.append(body);
        accountTable.append(table);
        accounts.append(accountTable);

        const allocationHeading = document.createElement('h4');
        allocationHeading.textContent = 'Allocation by instrument · ' + family.currency;
        accounts.append(allocationHeading);
        const allocationWrap = document.createElement('div');
        allocationWrap.className = 'table-wrap';
        const allocationTable = document.createElement('table');
        const allocationHead = document.createElement('thead');
        const allocationHeadRow = document.createElement('tr');
        for (const label of ['Instrument', 'Asset class', 'Quantity', 'Cost basis', 'Value', 'Weight', 'Accounts']) {
            const cell = document.createElement('th');
            cell.textContent = label;
            allocationHeadRow.append(cell);
        }
        allocationHead.append(allocationHeadRow);
        allocationTable.append(allocationHead);
        const allocationBody = document.createElement('tbody');
        for (const row of family.allocationByInstrument) {
            const tableRow = document.createElement('tr');
            const addCell = (value, align = false) => {
                const cell = document.createElement('td');
                cell.textContent = value;
                if (align) cell.className = 'align-right';
                tableRow.append(cell);
            };
            addCell(row.label);
            addCell(row.assetClass ?? '—');
            addCell(row.quantity === null ? '—' : String(row.quantity), true);
            addCell(formatMoney(minorToMajor(row.costBasisMinorUnits), family.currency), true);
            addCell(row.valueMinorUnits === null ? 'Unavailable' : formatMoney(minorToMajor(row.valueMinorUnits), family.currency), true);
            addCell(row.weight === null ? '—' : (row.weight * 100).toFixed(1) + '%', true);
            addCell(String(row.accountCount), true);
            allocationBody.append(tableRow);
        }
        if (!allocationBody.childElementCount) {
            const tableRow = document.createElement('tr');
            const cell = document.createElement('td');
            cell.colSpan = 7;
            cell.textContent = 'No holdings in this currency.';
            tableRow.append(cell);
            allocationBody.append(tableRow);
        }
        allocationTable.append(allocationBody);
        allocationWrap.append(allocationTable);
        accounts.append(allocationWrap);
        for (const holding of family.unvaluedHoldings) {
            const warning = document.createElement('p');
            warning.className = 'investment-reconciliation-warning';
            warning.textContent = holding.instrumentName + ' in ' + holding.accountId
                + ' (' + family.currency + ') has no eligible valuation: ' + holding.reason;
            accounts.append(warning);
        }
        if (family.totalValueUnavailableReason) {
            const warning = document.createElement('p');
            warning.className = 'investment-reconciliation-warning';
            warning.textContent = family.currency + ': ' + family.totalValueUnavailableReason;
            accounts.append(warning);
        }
    }
    const note = document.createElement('p');
    note.className = 'form-note';
    note.textContent = 'Family XIRR is not computed: it would require one combined dated investor cash-flow series across accounts. '
        + 'Family drawdown is not computed: it would require a dated series of family portfolio values. '
        + 'Total return on open cost is family net gain divided by family open cost basis — a descriptive ratio, not a time-weighted return.';
    accounts.append(note);
}

async function loadConsolidatedFamily() {
    const error = $('#investment-consolidated-error');
    const loadButton = $('#investment-consolidated-load');
    error.hidden = true;
    error.textContent = '';
    if (!$('#workspace-label')?.textContent.includes('PRIVATE')) {
        error.textContent = 'Switch to the private workspace to view consolidated family holdings.';
        error.hidden = false;
        return;
    }
    if (!latestOverview) {
        error.textContent = 'Load the portfolio overview above first: the family view needs the real-ledger overview.';
        error.hidden = false;
        return;
    }
    loadButton.disabled = true;
    try {
        const listed = await fetch('/api/v1/backtesting/paper-portfolios');
        if (!listed.ok) {
            const detail = await listed.json().catch(() => ({}));
            throw new Error(detail.error ?? 'Paper portfolios could not be listed. Start the server with PFO_BACKTESTING_ENABLED=true.');
        }
        const paperAccountIds = (await listed.json()).paperPortfolios.map((item) => item.paperAccountId);
        const request = buildConsolidatedFamilyRequest(paperAccountIds, latestOverview);
        const response = await fetch('/api/v1/backtesting/paper-portfolios/consolidated', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(request),
        });
        if (!response.ok) {
            const detail = await response.json().catch(() => ({}));
            throw new Error(detail.error ?? 'Consolidated family holdings could not be built.');
        }
        const report = validateConsolidatedFamilyReport((await response.json()).consolidatedHoldings);
        latestConsolidated = report;
        latestConsolidatedRequest = request;
        renderConsolidatedFamily(report);
        $('#investment-consolidated-export-html').disabled = false;
        $('#investment-consolidated-export-csv').disabled = false;
    } catch (failure) {
        error.textContent = failure instanceof Error ? failure.message : 'Consolidated family holdings could not be loaded.';
        error.hidden = false;
    } finally {
        loadButton.disabled = false;
    }
}

async function downloadConsolidatedExport(format) {
    if (!latestConsolidated || !latestConsolidatedRequest) return;
    const error = $('#investment-consolidated-error');
    error.hidden = true;
    error.textContent = '';
    try {
        const response = await fetch('/api/v1/backtesting/paper-portfolios/consolidated', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...latestConsolidatedRequest, format }),
        });
        if (!response.ok) {
            const detail = await response.json().catch(() => ({}));
            throw new Error(detail.error ?? 'Consolidated family export could not be built.');
        }
        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = 'pfo-consolidated-holdings-' + latestConsolidated.asOf.slice(0, 10) + '.' + format;
        anchor.hidden = true;
        document.body.append(anchor);
        anchor.click();
        anchor.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (failure) {
        error.textContent = failure instanceof Error ? failure.message : 'Consolidated family export could not be downloaded.';
        error.hidden = false;
    }
}

export function initializeInvestmentPortfolioOverviewView(performanceCalculator) {
    if (!$('#investment-portfolio-overview')) return;
    $('#investment-portfolio-overview-as-of').value = new Date().toISOString().slice(0, 10);
    $('#investment-portfolio-overview-as-of').addEventListener('change', () => renderOverview(performanceCalculator));
    $('#investment-portfolio-overview-export-html').addEventListener('click', downloadOverviewHtml);
    $('#investment-portfolio-overview-export-csv').addEventListener('click', downloadOverviewCsv);
    $('#investment-consolidated-load').addEventListener('click', () => loadConsolidatedFamily());
    $('#investment-consolidated-export-html').addEventListener('click', () => downloadConsolidatedExport('html'));
    $('#investment-consolidated-export-csv').addEventListener('click', () => downloadConsolidatedExport('csv'));
    onWorkspaceUpdated([
        ...Object.values(LEDGER_KEYS), ...Object.values(CASH_KEYS),
        CORPORATE_ACTIONS_STORAGE_NAMESPACE,
    ], () => renderOverview(performanceCalculator));
    renderOverview(performanceCalculator);
}
