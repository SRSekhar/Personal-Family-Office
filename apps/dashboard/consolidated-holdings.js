/**
 * Consolidated family holdings — browser adapter (IPM-08 multi-account reporting).
 *
 * The consolidation itself runs on the local dashboard server
 * (`POST /api/v1/backtesting/paper-portfolios/consolidated`), where
 * the `@pfo/backtesting` library validates every paper report and
 * real-ledger summary fail-closed and builds the family report. This
 * module only assembles the request body the server expects from
 * data the browser already has: the paper account ids listed by the
 * server, and the per-currency real-ledger overview summaries built
 * by `buildPortfolioOverview()` in
 * `investment-portfolio-overview.js`.
 *
 * No financial figure is computed here and nothing is rounded: the
 * real summaries travel to the server in the major units the overview
 * produces, and the server adapter converts each figure to whole
 * paise (rejecting any figure that is not representable) and
 * recomputes every total from the positions instead of trusting the
 * summary's precomputed totals. The one transformation this module
 * does make is attaching the overview's as-of date to each currency
 * summary, because the server adapter requires one (`asOfDate`) and
 * the overview carries it once, on the overview object.
 *
 * The family report the server returns is rendered by the portfolio
 * overview view (`investment-portfolio-overview.js`), which also owns
 * the HTML/CSV export downloads (re-POSTing with `format`).
 * Private workspace only: the overview view never loads the family
 * view from the demo workspace, and the server is loopback-only.
 */

function isPlainObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Build the POST body for the consolidated family holdings route
 * from the paper account ids and a portfolio overview object
 * (the return value of `buildPortfolioOverview()`).
 *
 * @param paperAccountIds array of paper account ids to include; an
 *   empty array includes no paper account (real-ledger-only family).
 * @param overview the portfolio overview object with `asOfDate` and
 *   `currencies` (one real-ledger summary per currency).
 * @returns `{ paperAccountIds, realLedgerCurrencies }` where each
 *   real entry is the overview currency summary with `asOfDate`
 *   attached. Unknown overview fields are passed through untouched:
 *   the server adapter reads only the fields it consumes and
 *   rejects unknown ones, so nothing here can smuggle a figure past
 *   it — and no figure is recomputed or rounded in this module.
 * @throws a `RangeError`/`TypeError` when the ids or the overview are
 *   not shaped as described above.
 */
export function buildConsolidatedFamilyRequest(paperAccountIds, overview) {
    if (!Array.isArray(paperAccountIds)) {
        throw new TypeError('Paper account ids must be an array.');
    }
    const seen = new Set();
    for (const id of paperAccountIds) {
        if (typeof id !== 'string' || id.trim() === '') {
            throw new RangeError('Each paper account id must be a non-empty string.');
        }
        if (seen.has(id)) {
            throw new RangeError('Paper account ids must be unique.');
        }
        seen.add(id);
    }
    if (!isPlainObject(overview)) {
        throw new TypeError('A portfolio overview object is required.');
    }
    if (
        typeof overview.asOfDate !== 'string' ||
        !Number.isFinite(Date.parse(overview.asOfDate)) ||
        new Date(overview.asOfDate).toISOString() !== overview.asOfDate
    ) {
        throw new RangeError(
            'Portfolio overview asOfDate must be a canonical UTC ISO-8601 timestamp.',
        );
    }
    if (!Array.isArray(overview.currencies)) {
        throw new TypeError('Portfolio overview currencies must be an array.');
    }
    const realLedgerCurrencies = overview.currencies.map((summary, index) => {
        if (!isPlainObject(summary)) {
            throw new TypeError(`Portfolio overview currency ${index} must be an object.`);
        }
        if (typeof summary.currency !== 'string' || !summary.currency.trim()) {
            throw new RangeError(
                `Portfolio overview currency ${index} must carry a currency code.`,
            );
        }
        return { ...summary, asOfDate: overview.asOfDate };
    });
    return { paperAccountIds: [...paperAccountIds], realLedgerCurrencies };
}

/**
 * Validate the shape of a consolidated family holdings report
 * returned by the server before the overview view renders it. This
 * is a presentation guard only — the server already validated the
 * report fail-closed (`validateConsolidatedHoldingsReport()`); the
 * view re-checks the fields it reads so a malformed response cannot
 * render as figures.
 */
export function validateConsolidatedFamilyReport(report) {
    if (!isPlainObject(report)) {
        throw new TypeError('Consolidated family holdings report must be an object.');
    }
    if (report.version !== 'consolidated-holdings-v1') {
        throw new RangeError(
            "Consolidated family holdings report version must be 'consolidated-holdings-v1'.",
        );
    }
    if (
        typeof report.asOf !== 'string' ||
        !Number.isFinite(Date.parse(report.asOf)) ||
        new Date(report.asOf).toISOString() !== report.asOf
    ) {
        throw new RangeError(
            'Consolidated family holdings report asOf must be a canonical UTC ISO-8601 timestamp.',
        );
    }
    if (!Array.isArray(report.currencies)) {
        throw new TypeError('Consolidated family holdings report currencies must be an array.');
    }
    if (!Array.isArray(report.limitations) || report.limitations.length === 0) {
        throw new TypeError(
            'Consolidated family holdings report limitations must be a non-empty array.',
        );
    }
    for (const family of report.currencies) {
        if (
            !isPlainObject(family) ||
            typeof family.currency !== 'string' ||
            !family.currency.trim()
        ) {
            throw new RangeError('Consolidated family holdings currency summaries are invalid.');
        }
        if (
            !Array.isArray(family.accounts) ||
            !Array.isArray(family.allocationByInstrument) ||
            !Array.isArray(family.allocationByAssetClass) ||
            !Array.isArray(family.allocationByAccount) ||
            !Array.isArray(family.unvaluedHoldings)
        ) {
            throw new RangeError('Consolidated family holdings currency summaries are invalid.');
        }
    }
    return report;
}
