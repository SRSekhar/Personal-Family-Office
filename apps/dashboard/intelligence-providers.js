/**
 * Intelligence provider mappers (MAX EXECUTION, workstream P).
 *
 * Pure projections from finished engine results (Mission 10 A–H)
 * into the J shell provider contract. No figure is calculated
 * here: each mapper selects an already-computed headline figure,
 * carries its basis/freshness/warnings across, and fails closed
 * to `unavailable`/`empty` with a named reason when the engine
 * result does not support a headline. Drill-down filters are
 * plain data the ledger view can apply; filtering never mutates
 * records.
 */

function unavailable(reason, warnings = []) {
    return { state: 'unavailable', reason, warnings };
}
function empty(reason) {
    return { state: 'empty', reason };
}
function isObject(value) {
    return value !== null && typeof value === 'object';
}
const IST_MONTH = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit',
});
/**
 * Household (Asia/Kolkata) month `YYYY-MM` containing a record date.
 * Plain calendar dates bucket as written; canonical UTC timestamps
 * bucket by their IST month, matching the monthly report period —
 * a deposit at 00:30 IST on 1 Dec is a December movement even
 * though its UTC timestamp falls on 30 Nov. Null when unparseable.
 */
export function householdMonthOf(value) {
    if (typeof value !== 'string') return null;
    if (/^\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(value)) return value.slice(0, 7);
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? IST_MONTH.format(new Date(ms)).slice(0, 7) : null;
}
function isoDate(value) {
    if (value instanceof Date && Number.isFinite(value.getTime())) {
        return value.toISOString().slice(0, 10);
    }
    return typeof value === 'string' && value.trim() !== '' ? value.slice(0, 10) : undefined;
}

/** A: consolidated performance -> XIRR headline (percent fraction). */
export function performanceProvider(result, asOf) {
    if (!isObject(result)) return unavailable('Consolidated performance has not been calculated yet.');
    const warnings = Array.isArray(result.assumptionsAndLimitations)
        ? [...result.assumptionsAndLimitations] : [];
    if (result.valuationQuality && result.valuationQuality !== 'actual') {
        warnings.push(`Valuation quality: ${result.valuationQuality}.`);
    }
    const xirr = result.xirr;
    if (!isObject(xirr) || xirr.value === null || xirr.value === undefined) {
        return unavailable(
            `XIRR unavailable: ${xirr?.unavailableReason ?? 'insufficient dated cash flows.'}`,
            warnings,
        );
    }
    return {
        state: 'ready',
        value: { kind: 'percent', amount: xirr.value },
        basis: result.valuationQuality === 'stale' ? 'stale'
            : result.valuationQuality === 'estimated' ? 'estimate' : 'derived',
        asOf: isoDate(asOf),
        methodology: 'Money-weighted XIRR from recorded cash flows '
            + `(${result.cashFlowBasis ?? 'disclosed'} basis), calculated by the canonical analytics engine.`,
        warnings,
        drillDown: { href: '#consolidated-performance', label: 'See consolidated performance' },
    };
}

/** B: tax lots -> realised gain headline (paise), rules disclosed. */
export function taxLotsProvider(report, asOf) {
    if (!isObject(report) || !isObject(report.summary)) {
        return unavailable('Tax lots have not been calculated yet.');
    }
    const warnings = Array.isArray(report.warnings) ? [...report.warnings] : [];
    if (report.ruleSet?.status === 'assumption-requires-owner-confirmation') {
        warnings.push('Tax rule thresholds are assumptions requiring owner confirmation — not confirmed tax law.');
    }
    if (Array.isArray(report.summaryByCurrency) && report.summaryByCurrency.length > 1) {
        return unavailable(
            'Realised gain spans multiple currencies ('
            + report.summaryByCurrency.map((entry) => entry.currency).join(', ')
            + ') and is reported per currency in the tax-lots workspace; no FX conversion is assumed.',
            warnings,
        );
    }
    if (report.summary.realizedShortTermPaise === null
        || report.summary.realizedLongTermPaise === null) {
        return unavailable('Realised gain is unavailable as a single-currency figure.', warnings);
    }
    const realised = (report.summary.realizedShortTermPaise ?? 0)
        + (report.summary.realizedLongTermPaise ?? 0);
    if (!Number.isInteger(realised)) return unavailable('Realised gain is not a whole-paise figure.', warnings);
    return {
        state: 'ready',
        value: { kind: 'paise', amount: realised },
        basis: 'derived',
        asOf: isoDate(asOf),
        methodology: 'Realised capital gain (short + long term) from FIFO tax lots adjusted for corporate actions.',
        warnings,
        drillDown: { href: '#tax-lots', label: 'See tax lots and gains' },
    };
}

/** C: corporate-action partition -> unapplied count needing review. */
export function corporateActionsProvider(partition, asOf) {
    if (!isObject(partition) || !Array.isArray(partition.unapplied)) {
        return unavailable('Corporate actions have not been resolved yet.');
    }
    const count = partition.unapplied.length;
    const warnings = partition.unapplied.map((entry) =>
        `Unapplied ${entry.type ?? entry.kind ?? 'corporate action'} event "${entry.eventId ?? 'unknown'}" needs review.`);
    return {
        state: 'ready',
        value: { kind: 'count', amount: count },
        basis: 'derived',
        asOf: isoDate(asOf),
        methodology: 'Recorded corporate actions whose economics are not evidence-supported stay explicitly unapplied.',
        warnings,
        drillDown: { href: '#investment-corporate-actions', label: 'Review corporate actions' },
    };
}

/** D: FIRE simulation result -> projected FI date text, or honest empty. */
export function fireProvider(result, asOf) {
    if (!isObject(result)) {
        return empty('No FIRE simulation run has been saved yet. Open the simulator and choose your own return and inflation assumptions — none are assumed for you.');
    }
    const warnings = ['Simulation from assumptions you chose — not a guaranteed outcome.'];
    if (result.reachedByTargetAge === false) {
        warnings.push('Target is not reached by the target age in this simulation.');
    }
    const label = result.financialIndependenceDate ?? result.fiDate ?? null;
    if (typeof label !== 'string' || label.trim() === '') {
        return unavailable('The simulation did not project a financial-independence date.', warnings);
    }
    return {
        state: 'ready',
        value: { kind: 'text', text: label },
        basis: 'simulation',
        asOf: isoDate(asOf),
        methodology: 'Monthly lifecycle simulation with your chosen return, inflation and contribution assumptions.',
        warnings,
        drillDown: { href: '#fire-simulator', label: 'Open the FIRE simulator' },
    };
}

/** E: risk summary -> warning count headline with warnings carried. */
export function riskProvider(summary, asOf) {
    if (!isObject(summary)) return unavailable('Portfolio risk has not been calculated yet.');
    if ((summary.holdingCount ?? 0) === 0) {
        return empty('No open positions. Record transactions and valuations to see risk and concentration.');
    }
    const warnings = (Array.isArray(summary.warnings) ? summary.warnings : [])
        .map((warning) => (typeof warning === 'string' ? warning : warning?.explanation ?? warning?.message))
        .filter((message) => typeof message === 'string' && message.trim() !== '');
    if ((summary.unavailableCount ?? 0) > 0) {
        warnings.push(`${summary.unavailableCount} holding(s) unvalued and excluded: ${(summary.unavailableLabels ?? []).join(', ')}.`);
    }
    if (summary.historyUnavailableReason) warnings.push(summary.historyUnavailableReason);
    for (const conflict of summary.classificationConflicts ?? []) {
        if (conflict?.explanation) warnings.push(conflict.explanation);
    }
    return {
        state: 'ready',
        value: { kind: 'count', amount: warnings.length },
        basis: summary.staleShare > 0 ? 'stale' : summary.estimatedShare > 0 ? 'estimate' : 'derived',
        asOf: isoDate(asOf),
        methodology: 'Concentration guardrails over valued holdings; thresholds are explainable policy, not advice.',
        warnings,
        drillDown: { href: '#portfolio-risk', label: 'See risk and concentration' },
    };
}

/** F: family wealth analysis -> verified net worth headline (paise). */
export function familyWealthProvider(analysis) {
    if (!isObject(analysis) || !isObject(analysis.family)) {
        return empty('Build a portfolio snapshot to consolidate family net worth from the registry and linked accounts.');
    }
    const metric = analysis.family.netWorthVerified;
    if (!isObject(metric) || metric.value === null || metric.value === undefined) {
        return unavailable(
            `Verified family net worth unavailable: ${metric?.unavailableReason ?? 'incomplete verified data.'}`,
        );
    }
    const warnings = [];
    const reconciliation = analysis.reconciliation?.family;
    if (reconciliation) {
        if (reconciliation.verified?.identityHolds === false
            || reconciliation.memberSumEqualsFamily === false) {
            return unavailable(
                'Family net-worth reconciliation identity does not hold (assets − liabilities ≠ net worth, or members do not sum to the family total), so no figure is shown.',
            );
        }
        for (const exception of reconciliation.exceptions ?? []) {
            if (typeof exception === 'string' && exception.trim() !== '') warnings.push(exception);
        }
    }
    const including = analysis.family.netWorthIncludingEstimates;
    if (isObject(including) && including.value !== metric.value) {
        warnings.push('Including estimates differs from the verified figure; estimates are disclosed separately in family wealth.');
    }
    return {
        state: 'ready',
        value: { kind: 'paise', amount: metric.value },
        basis: 'verified',
        asOf: isoDate(analysis.asOf),
        methodology: 'Consolidated family net worth, verified values only, counted once across members and linked accounts.',
        warnings,
        drillDown: { href: '#family-wealth', label: 'See family wealth' },
    };
}

/** G: research explanation -> advisory text headline, citations required. */
export function researchProvider(explanation, asOf) {
    if (!isObject(explanation)) {
        return empty('No research explanation has been generated. Commentary cites your records and never places orders.');
    }
    if (explanation.advisoryOnly !== true) {
        return unavailable('Research output was not marked advisory-only, so it is not shown.');
    }
    const text = explanation.headline ?? explanation.summary ?? explanation.commentary;
    if (typeof text !== 'string' || text.trim() === '') {
        return unavailable('Research explanation carried no headline.');
    }
    return {
        state: 'ready',
        value: { kind: 'text', text: text.trim() },
        basis: 'derived',
        asOf: isoDate(asOf),
        methodology: 'Deterministic facts are separated from AI commentary; every figure cites the underlying record.',
        warnings: [
            'Advisory only — review before acting. No orders are placed.',
            ...(explanation.providerKind === 'local'
                ? ['Generated by the local deterministic stub — no model was called.'] : []),
            ...((explanation.missingInformation ?? []).map((item) => `Missing information: ${item}`)),
        ],
        drillDown: { href: '#research', label: 'Open research' },
    };
}

/** H: monthly report -> period text headline with missing-data warnings. */
export function monthlyReportProvider(report) {
    if (!isObject(report) || typeof report.period !== 'string') {
        return empty('Build a portfolio snapshot, then generate the monthly family-office report.');
    }
    const warnings = (Array.isArray(report.missingData) ? report.missingData : [])
        .map((item) => `Missing data disclosed: ${item}.`);
    for (const alert of report.riskAlerts ?? []) {
        if (alert?.message) warnings.push(alert.message);
    }
    return {
        state: 'ready',
        value: { kind: 'text', text: `Report for ${report.period}` },
        basis: 'derived',
        asOf: isoDate(report.valuationDate),
        methodology: 'Dated composition of family wealth, performance, liabilities, FIRE progress and alerts; missing sections are disclosed, never filled in.',
        warnings,
        drillDown: { href: '#monthly-report', label: 'Open the monthly report' },
    };
}

/**
 * Drill-down filter spec per slot: which ledger transactions are
 * relevant. Plain data; `filterTransactionsForDrillDown` applies
 * it without mutating records.
 */
export const DRILL_DOWN_FILTERS = Object.freeze({
    performance: Object.freeze({ types: null, label: 'All ledger transactions behind performance' }),
    'tax-lots': Object.freeze({ types: Object.freeze(['Purchase', 'Sale', 'Transfer']), label: 'Buys, sells and transfers behind tax lots' }),
    'corporate-actions': Object.freeze({ types: Object.freeze(['Dividend']), label: 'Dividend credits; actions themselves are in the corporate-actions view' }),
    fire: Object.freeze({ types: Object.freeze(['Deposit', 'Withdrawal']), label: 'Contributions and withdrawals behind FIRE progress' }),
    risk: Object.freeze({ types: Object.freeze(['Purchase', 'Sale', 'Transfer']), label: 'Buys, sells and transfers behind current holdings' }),
    'family-wealth': Object.freeze({ types: null, label: 'All ledger transactions behind family wealth' }),
    research: Object.freeze({ types: null, label: 'All ledger transactions cited by research' }),
    'monthly-report': Object.freeze({ types: null, label: 'All ledger transactions in the report period' }),
});

export function drillDownFilter(slotId, period = null) {
    const spec = DRILL_DOWN_FILTERS[slotId];
    if (!spec) return null;
    return {
        slotId,
        types: spec.types === null ? null : [...spec.types],
        // Only the monthly-report slot is period-scoped; applying the
        // report month to other slots would silently hide the older
        // records behind their figures.
        period: slotId === 'monthly-report' && typeof period === 'string'
            && /^\d{4}-(0[1-9]|1[0-2])$/.test(period) ? period : null,
        label: spec.label,
    };
}

export function filterTransactionsForDrillDown(transactions, filter) {
    if (!Array.isArray(transactions) || !isObject(filter)) return [];
    return transactions.filter((transaction) => {
        if (filter.types !== null && !filter.types.includes(transaction?.type)) return false;
        if (filter.period !== null && householdMonthOf(transaction?.date) !== filter.period) {
            return false;
        }
        return true;
    });
}

/**
 * Monthly-report cash movements for one period from recorded ledger
 * funding events only (Deposit = contribution, Withdrawal =
 * withdrawal; integer paise, exact). Returns null when the ledger
 * cannot support the section — no funding events recorded at all —
 * so the report discloses it missing instead of showing zeros that
 * look measured. Purchases/sales are internal movements, excluded
 * and named in the scope note.
 */
export function monthlyCashMovements(transactions, period) {
    if (!Array.isArray(transactions) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(period ?? '')) return null;
    const funding = transactions.filter((item) => ['Deposit', 'Withdrawal'].includes(item.type));
    if (funding.length === 0) return null;
    let contributionsMinorUnits = 0;
    let withdrawalsMinorUnits = 0;
    for (const item of funding) {
        const month = householdMonthOf(item.date);
        if (month === null) return null;
        if (month !== period) continue;
        const amount = item.cashAmount?.amount;
        if (typeof amount !== 'number' || !Number.isFinite(amount)) return null;
        // The report is denominated in INR paise; a foreign-currency
        // funding event must never be summed as rupees (no FX assumed).
        if (item.cashAmount?.currency !== 'INR') return null;
        // Sign must agree with the event type; Math.abs would mask a
        // mis-signed record as a plausible contribution/withdrawal.
        if ((item.type === 'Deposit' && amount < 0)
            || (item.type === 'Withdrawal' && amount > 0)) return null;
        const paise = Math.round(Math.abs(amount) * 100);
        if (Math.abs(Math.abs(amount) * 100 - paise) > 1e-6) return null;
        if (item.type === 'Deposit') contributionsMinorUnits += paise;
        else withdrawalsMinorUnits += paise;
    }
    return {
        contributionsMinorUnits,
        withdrawalsMinorUnits,
        netMinorUnits: contributionsMinorUnits - withdrawalsMinorUnits,
        scopeNote: `Investment-account funding events (deposits/withdrawals) recorded in ${period}; `
            + 'purchases and sales are internal movements and are excluded.',
    };
}

/**
 * Monthly-report owner decisions from derived local alerts
 * (obligations register): each alert becomes one decision item.
 * Empty stays empty — no decision is invented.
 */
export function ownerDecisionsFromAlerts(alerts, limit = 10) {
    // A non-array is a read failure, not "no decisions": throw so
    // the caller discloses decisions unavailable instead of
    // rendering a false none.
    if (!Array.isArray(alerts)) {
        throw new TypeError('Owner-decision alerts could not be read as a list.');
    }
    const decisions = alerts.slice(0, limit).map((alert, index) => ({
        id: `alert-${alert.sourceId ?? index}-${alert.type}`,
        title: `${alert.severity} · ${alert.type}${alert.date ? ` · ${alert.date}` : ''}`,
        detail: alert.label,
    }));
    if (alerts.length > limit) {
        decisions.push({
            id: 'alert-overflow',
            title: 'More alerts not listed',
            detail: `${alerts.length - limit} further alert(s) exist beyond the ${limit} listed; `
                + 'open the obligations register for the full list.',
        });
    }
    return decisions;
}

/**
 * Monthly-report FIRE progress from the latest PERSISTED simulator
 * run (Wave C slice 2), read back with its valuation (as-of) date.
 * Null when no run is supplied, the run is future-dated relative
 * to the report valuation date, or it is stale (as-of more than
 * 45 days before the valuation — the same horizon the canonical
 * report validator enforces). Assumptions are read from the
 * persisted run itself; nothing is prefilled or invented, and the
 * section stays labelled a simulation.
 */
export const MONTHLY_FIRE_MAX_AGE_DAYS = 45;
export function monthlyFireProgress(run, valuationDate) {
    if (!isObject(run) || !isObject(run.input) || !isObject(run.result)
        || typeof run.recordedAt !== 'string' || run.recordedAt.trim() === '') {
        return null;
    }
    const { input, result } = run;
    if (!Number.isSafeInteger(result.investableAssetsPaise) || result.investableAssetsPaise < 0
        || !Number.isSafeInteger(result.targetCorpusTodayPaise) || result.targetCorpusTodayPaise <= 0
        || !Number.isSafeInteger(result.liabilitiesPaise) || result.liabilitiesPaise < 0
        || !Number.isSafeInteger(result.openingBalancePaise)
        || result.openingBalancePaise !== result.investableAssetsPaise - result.liabilitiesPaise
        || typeof input.asOfDate !== 'string'
        || !/^\d{4}-\d{2}-\d{2}$/.test(input.asOfDate)) {
        return null;
    }
    const rates = [
        input.expectedAnnualReturn, input.annualInflationRate,
        input.annualContributionGrowthRate, input.withdrawalRate,
    ];
    if (!rates.every((rate) => typeof rate === 'number' && Number.isFinite(rate))) return null;
    const valuationMs = valuationDate instanceof Date
        ? valuationDate.getTime()
        : Date.parse(valuationDate);
    if (!Number.isFinite(valuationMs)) return null;
    const ageDays = Math.floor(
        (valuationMs - Date.parse(`${input.asOfDate}T00:00:00.000Z`)) / (24 * 60 * 60 * 1000),
    );
    if (ageDays < 0 || ageDays > MONTHLY_FIRE_MAX_AGE_DAYS) return null;
    const pct = (rate) => `${(rate * 100).toFixed(2)}%`;
    return {
        currentCorpusMinorUnits: result.investableAssetsPaise,
        targetCorpusMinorUnits: result.targetCorpusTodayPaise,
        progressFraction: result.investableAssetsPaise / result.targetCorpusTodayPaise,
        valuationDate: input.asOfDate,
        recordedAt: run.recordedAt,
        liabilitiesMinorUnits: result.liabilitiesPaise,
        openingBalanceMinorUnits: result.openingBalancePaise,
        financialIndependenceDate: result.financialIndependenceDate ?? null,
        assumptionsNote: `Saved FIRE simulator run valued ${input.asOfDate}, recorded ${run.recordedAt}, `
            + `with owner-supplied assumptions: return ${pct(input.expectedAnnualReturn)}, `
            + `inflation ${pct(input.annualInflationRate)}, contribution growth `
            + `${pct(input.annualContributionGrowthRate)}, withdrawal rate ${pct(input.withdrawalRate)}. `
            + 'Liabilities are deducted from investable assets for the opening simulated balance; '
            + 'illiquid assets are excluded. A simulation, not a guarantee.',
    };
}

/**
 * Monthly-report section mappers: plain-data projections of finished
 * engine results into the canonical monthly-report section shapes.
 * No figure is calculated here beyond exact unit conversion
 * (rupees -> paise, refused when sub-paise) and identity sums the
 * report validator re-checks fail-closed. A mapper returns null
 * when its engine result cannot support the section, so the report
 * discloses it missing instead of showing invented zeros.
 */
function returnFigure(figure) {
    if (!isObject(figure)) return null;
    if (figure.value === null || figure.value === undefined) {
        return {
            value: null,
            unavailableReason: typeof figure.unavailableReason === 'string'
                && figure.unavailableReason.trim() !== ''
                ? figure.unavailableReason
                : 'Unavailable; no reason was recorded by the engine.',
        };
    }
    if (typeof figure.value !== 'number' || !Number.isFinite(figure.value)) return null;
    return { value: figure.value, unavailableReason: null };
}

export function monthlyPerformanceDetail(result) {
    if (!isObject(result)) return null;
    const xirr = returnFigure(result.xirr);
    const timeWeightedReturn = returnFigure(result.timeWeightedReturn);
    const absoluteReturn = returnFigure(result.absoluteReturn);
    if (xirr === null || timeWeightedReturn === null || absoluteReturn === null) return null;
    const integers = [
        result.investedPaise, result.withdrawnPaise, result.netInvestedPaise,
        result.unvaluedOpenPositionCount,
    ];
    if (!integers.every((value) => Number.isSafeInteger(value))) return null;
    if (result.currentValuePaise !== null && !Number.isSafeInteger(result.currentValuePaise)) {
        return null;
    }
    const warnings = [
        ...(Array.isArray(result.warnings)
            ? result.warnings.map((warning) => warning?.message ?? warning?.explanation ?? warning)
            : []),
        ...(Array.isArray(result.assumptionsAndLimitations)
            ? result.assumptionsAndLimitations : []),
    ].filter((warning) => typeof warning === 'string' && warning.trim() !== '');
    return {
        xirr,
        timeWeightedReturn,
        absoluteReturn,
        valuationQuality: String(result.valuationQuality ?? 'unknown'),
        cashFlowBasis: String(result.cashFlowBasis ?? 'disclosed'),
        investedMinorUnits: result.investedPaise,
        withdrawnMinorUnits: result.withdrawnPaise,
        netInvestedMinorUnits: result.netInvestedPaise,
        currentValueMinorUnits: result.currentValuePaise,
        unvaluedOpenPositionCount: result.unvaluedOpenPositionCount,
        warnings,
    };
}

export function monthlyCapitalGains(taxReport) {
    if (!isObject(taxReport) || !Array.isArray(taxReport.summaryByCurrency)) return null;
    const rows = [];
    for (const entry of taxReport.summaryByCurrency) {
        const amounts = [
            entry.realizedShortTermPaise, entry.realizedLongTermPaise,
            entry.unrealizedShortTermPaise, entry.unrealizedLongTermPaise,
        ];
        if (typeof entry.currency !== 'string' || entry.currency.trim() === ''
            || !amounts.every((value) => Number.isSafeInteger(value))) return null;
        rows.push({
            currency: entry.currency,
            realizedShortTermMinorUnits: entry.realizedShortTermPaise,
            realizedLongTermMinorUnits: entry.realizedLongTermPaise,
            realizedTotalMinorUnits: entry.realizedShortTermPaise + entry.realizedLongTermPaise,
            unrealizedShortTermMinorUnits: entry.unrealizedShortTermPaise,
            unrealizedLongTermMinorUnits: entry.unrealizedLongTermPaise,
        });
    }
    const status = taxReport.ruleSet?.status;
    const ruleStatusNote = status === 'assumption-requires-owner-confirmation'
        ? 'Tax rule thresholds are assumptions requiring owner confirmation — not confirmed tax law. '
            + 'Short/long-term classification follows the configured rule set only.'
        : `Tax rule set status: ${String(status ?? 'not recorded')}. `
            + 'Short/long-term classification follows the configured rule set only.';
    const warnings = (Array.isArray(taxReport.warnings) ? taxReport.warnings : [])
        .filter((warning) => typeof warning === 'string' && warning.trim() !== '');
    if ((taxReport.summary?.unvaluedLotCount ?? 0) > 0) {
        warnings.push(
            `${taxReport.summary.unvaluedLotCount} open lot(s) have no valuation and are excluded from unrealised gains.`,
        );
    }
    return { rows, ruleStatusNote, warnings };
}

function exactPaise(rupees) {
    if (typeof rupees !== 'number' || !Number.isFinite(rupees) || rupees < 0) return null;
    const paise = Math.round(rupees * 100);
    return Math.abs(rupees * 100 - paise) > 1e-6 ? null : paise;
}

/**
 * Household cash flow for one period from recorded income/expense
 * entries (amounts in rupees). Null when no entries exist at all
 * (section disclosed missing) or any period amount is sub-paise
 * (refused, never rounded into the report).
 */
export function monthlyHouseholdCashFlow(entries, period) {
    if (!Array.isArray(entries) || entries.length === 0
        || !/^\d{4}-(0[1-9]|1[0-2])$/.test(period ?? '')) return null;
    const byCategory = new Map();
    let incomeMinorUnits = 0;
    let expensesMinorUnits = 0;
    let transactionCount = 0;
    for (const entry of entries) {
        if (householdMonthOf(entry?.date) !== period) continue;
        if (!['income', 'expense'].includes(entry.type)
            || typeof entry.category !== 'string' || entry.category.trim() === '') return null;
        const paise = exactPaise(entry.amount);
        if (paise === null) return null;
        const category = entry.category.trim();
        const row = byCategory.get(category) ?? {
            category, incomeMinorUnits: 0, expensesMinorUnits: 0,
            netMinorUnits: 0, transactionCount: 0,
        };
        if (entry.type === 'income') {
            row.incomeMinorUnits += paise;
            incomeMinorUnits += paise;
        } else {
            row.expensesMinorUnits += paise;
            expensesMinorUnits += paise;
        }
        row.transactionCount += 1;
        transactionCount += 1;
        byCategory.set(category, row);
    }
    const categories = [...byCategory.values()]
        .map((row) => ({ ...row, netMinorUnits: row.incomeMinorUnits - row.expensesMinorUnits }))
        .sort((a, b) => a.category.localeCompare(b.category));
    const netMinorUnits = incomeMinorUnits - expensesMinorUnits;
    return {
        incomeMinorUnits,
        expensesMinorUnits,
        netMinorUnits,
        savingsRateFraction: incomeMinorUnits === 0 ? null : netMinorUnits / incomeMinorUnits,
        transactionCount,
        categories,
        scopeNote: `Recorded household income/expense entries dated in ${period}; `
            + 'investment funding events are reported separately under contributions and withdrawals.',
    };
}

/**
 * Liability drill-down rows per loan, from the analysis per-loan
 * drill-down (`analysis.liabilities`). Rows reconcile to the
 * verified/estimated family totals or the section is null
 * (disclosed missing) — per-member aggregates are never shown as
 * if they were loans. An analysis serialized before the
 * drill-down existed supports the section only when it records
 * no liabilities at all.
 */
export function monthlyLiabilitiesDetail(analysis) {
    if (!isObject(analysis) || !Array.isArray(analysis.members)) return null;
    let verifiedTotal = 0;
    let estimatedTotal = 0;
    for (const member of analysis.members) {
        if (!Number.isSafeInteger(member.liabilitiesVerifiedMinorUnits)
            || !Number.isSafeInteger(member.liabilitiesEstimatedMinorUnits)) return null;
        verifiedTotal += member.liabilitiesVerifiedMinorUnits;
        estimatedTotal += member.liabilitiesEstimatedMinorUnits;
    }
    if (!Array.isArray(analysis.liabilities)) {
        return verifiedTotal === 0 && estimatedTotal === 0 ? { rows: [] } : null;
    }
    const rows = [];
    let verified = 0;
    let estimated = 0;
    for (const loan of analysis.liabilities) {
        if (!isObject(loan)
            || typeof loan.description !== 'string' || loan.description.trim() === ''
            || typeof loan.memberName !== 'string' || loan.memberName.trim() === ''
            || !Number.isSafeInteger(loan.amountMinorUnits) || loan.amountMinorUnits < 0
            || !['verified', 'manual-estimate'].includes(loan.basis)) return null;
        const basis = loan.basis === 'verified' ? 'verified' : 'estimated';
        if (basis === 'verified') verified += loan.amountMinorUnits;
        else estimated += loan.amountMinorUnits;
        rows.push({
            label: `${loan.description} — ${loan.memberName}`
                + (basis === 'estimated' ? ' (estimated, labelled)' : ''),
            description: loan.description,
            memberId: loan.memberId ?? null,
            memberName: loan.memberName,
            accountId: loan.accountId ?? null,
            institutionId: loan.institutionId ?? null,
            amountMinorUnits: loan.amountMinorUnits,
            basis,
        });
    }
    if (verified !== verifiedTotal || estimated !== estimatedTotal) return null;
    return { rows };
}

export function monthlyRiskDetail(summary) {
    if (!isObject(summary) || (summary.holdingCount ?? 0) === 0) return null;
    const warnings = (Array.isArray(summary.warnings) ? summary.warnings : [])
        .map((warning) => (typeof warning === 'string' ? warning : warning?.explanation))
        .filter((warning) => typeof warning === 'string' && warning.trim() !== '');
    if ((summary.unavailableCount ?? 0) > 0) {
        warnings.push(
            `${summary.unavailableCount} holding(s) unvalued and excluded from risk shares: `
            + `${(summary.unavailableLabels ?? []).join(', ')}.`,
        );
    }
    if ((summary.valueWithoutSectorMinorUnits ?? 0) > 0) {
        warnings.push('Some valued holdings have no recorded sector; sector shares cover classified holdings only.');
    }
    if ((summary.valueWithoutCapBandMinorUnits ?? 0) > 0) {
        warnings.push('Some valued holdings have no recorded cap band; cap-band warnings need that classification.');
    }
    const share = (value) => (typeof value === 'number' && Number.isFinite(value)
        && value >= 0 && value <= 1 ? value : null);
    const staleShare = share(summary.staleShare);
    const estimatedShare = share(summary.estimatedShare);
    if (staleShare === null || estimatedShare === null) return null;
    const maximumDrawdown = summary.maximumDrawdown ?? null;
    const annualizedVolatility = summary.annualizedVolatility ?? null;
    return {
        warnings,
        staleShare,
        estimatedShare,
        maximumDrawdown,
        annualizedVolatility,
        historyUnavailableReason: maximumDrawdown === null || annualizedVolatility === null
            ? (typeof summary.historyUnavailableReason === 'string'
                && summary.historyUnavailableReason.trim() !== ''
                ? summary.historyUnavailableReason
                : 'Historical return series was not supplied for drawdown/volatility.')
            : null,
    };
}

/**
 * Data-quality exceptions for the report: unapplied corporate
 * actions, engine warnings and stale snapshot, each with a
 * drill-down anchor. Empty stays empty — nothing is invented.
 */
export function monthlyDataQualityExceptions({
    unappliedCorporateActions = [],
    performanceWarnings = [],
    taxWarnings = [],
    snapshotAsOf = null,
    generatedAt = null,
    householdCashFlowAvailable = true,
    fireAvailable = true,
    fireUnavailableReason = null,
    cashMovementsAvailable = true,
    performanceAvailable = true,
    capitalGainsAvailable = true,
    liabilitiesAvailable = true,
    riskAvailable = true,
} = {}) {
    const exceptions = [];
    for (const entry of unappliedCorporateActions) {
        exceptions.push({
            severity: 'high',
            label: `Unapplied ${entry?.type ?? entry?.kind ?? 'corporate action'}`,
            detail: `Event "${entry?.eventId ?? 'unknown'}" is recorded but its economics are not `
                + 'evidence-supported, so it stays unapplied and figures exclude it.',
            href: '#investment-corporate-actions',
        });
    }
    for (const warning of performanceWarnings) {
        const detail = typeof warning === 'string' ? warning : warning?.message ?? warning?.explanation;
        if (typeof detail === 'string' && detail.trim() !== '') {
            exceptions.push({
                severity: 'medium', label: 'Performance caveat', detail,
                href: '#consolidated-performance',
            });
        }
    }
    for (const warning of taxWarnings) {
        if (typeof warning === 'string' && warning.trim() !== '') {
            exceptions.push({
                severity: 'medium', label: 'Tax-lot caveat', detail: warning, href: '#tax-lots',
            });
        }
    }
    const asOfMs = snapshotAsOf ? Date.parse(snapshotAsOf) : Number.NaN;
    const generatedMs = generatedAt ? Date.parse(generatedAt) : Number.NaN;
    if (Number.isFinite(asOfMs) && Number.isFinite(generatedMs)
        && generatedMs - asOfMs > 45 * 24 * 60 * 60 * 1000) {
        exceptions.push({
            severity: 'medium',
            label: 'Stale valuation snapshot',
            detail: `Valuation date ${String(snapshotAsOf).slice(0, 10)} is more than 45 days before `
                + 'generation; rebuild the snapshot for current figures.',
            href: '#investment-portfolio-snapshot',
        });
    }
    if (!householdCashFlowAvailable) {
        exceptions.push({
            severity: 'low',
            label: 'Household cash flow not included',
            detail: 'No recorded household income/expense entries support the period, or an amount '
                + 'was sub-paise and refused rather than rounded.',
            href: '#cash-flow',
        });
    }
    const missingSections = [
        [!cashMovementsAvailable, 'Contributions and withdrawals not included',
            'No recorded investment funding events support the period, or a funding event was '
            + 'foreign-currency, mis-signed or sub-paise and refused rather than converted or rounded.',
            '#investment-cash-ledger'],
        [!performanceAvailable, 'Performance detail not included',
            'Consolidated performance could not support XIRR/TWR detail for this report.',
            '#consolidated-performance'],
        [!capitalGainsAvailable, 'Capital-gains detail not included',
            'Tax lots could not support per-currency capital-gains detail for this report.',
            '#tax-lots'],
        [!liabilitiesAvailable, 'Liability drill-down not included',
            'Per-loan rows do not reconcile to the family liability totals, so only totals are shown.',
            '#family-setup'],
        [!riskAvailable, 'Risk detail not included',
            'Portfolio risk could not support stale/estimated shares and history detail for this report.',
            '#portfolio-risk'],
    ];
    for (const [missing, label, detail, href] of missingSections) {
        if (missing) exceptions.push({ severity: 'low', label, detail, href });
    }
    if (!fireAvailable) {
        exceptions.push({
            severity: 'low',
            label: 'FIRE progress not included',
            detail: typeof fireUnavailableReason === 'string' && fireUnavailableReason.trim() !== ''
                ? fireUnavailableReason
                : 'No saved FIRE simulation run with owner-chosen assumptions supports this report.',
            href: '#fire-simulator',
        });
    }
    return exceptions;
}
