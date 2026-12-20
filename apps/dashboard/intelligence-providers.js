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
        return empty('No FIRE simulation has been run. Open the simulator and choose your own return and inflation assumptions — none are assumed for you.');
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
    'tax-lots': Object.freeze({ types: Object.freeze(['Buy', 'Sell', 'Transfer']), label: 'Buys, sells and transfers behind tax lots' }),
    'corporate-actions': Object.freeze({ types: Object.freeze(['Dividend']), label: 'Dividend credits; actions themselves are in the corporate-actions view' }),
    fire: Object.freeze({ types: Object.freeze(['Deposit', 'Withdrawal']), label: 'Contributions and withdrawals behind FIRE progress' }),
    risk: Object.freeze({ types: Object.freeze(['Buy', 'Sell']), label: 'Buys and sells behind current holdings' }),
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
        period: typeof period === 'string' && /^\d{4}-\d{2}$/.test(period) ? period : null,
        label: spec.label,
    };
}

export function filterTransactionsForDrillDown(transactions, filter) {
    if (!Array.isArray(transactions) || !isObject(filter)) return [];
    return transactions.filter((transaction) => {
        if (filter.types !== null && !filter.types.includes(transaction?.type)) return false;
        if (filter.period !== null) {
            const date = typeof transaction?.date === 'string' ? transaction.date.slice(0, 7) : null;
            if (date !== filter.period) return false;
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
        if (typeof item.date !== 'string' || item.date.slice(0, 7) !== period) continue;
        const amount = item.cashAmount?.amount;
        if (typeof amount !== 'number' || !Number.isFinite(amount)) return null;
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
    if (!Array.isArray(alerts)) return [];
    return alerts.slice(0, limit).map((alert, index) => ({
        id: `alert-${alert.sourceId ?? index}-${alert.type}`,
        title: `${alert.severity} · ${alert.type}${alert.date ? ` · ${alert.date}` : ''}`,
        detail: alert.label,
    }));
}

/**
 * Monthly-report FIRE progress from a simulator run this session.
 * Null unless a run supplied both figures; assumptions travel with
 * the section and it stays labelled a simulation.
 */
export function monthlyFireProgress(run) {
    if (!isObject(run)
        || !Number.isSafeInteger(run.investableAssetsPaise) || run.investableAssetsPaise < 0
        || !Number.isSafeInteger(run.targetCorpusTodayPaise) || run.targetCorpusTodayPaise <= 0
        || typeof run.assumptionsNote !== 'string' || run.assumptionsNote.trim() === '') {
        return null;
    }
    return {
        currentCorpusMinorUnits: run.investableAssetsPaise,
        targetCorpusMinorUnits: run.targetCorpusTodayPaise,
        progressFraction: run.investableAssetsPaise / run.targetCorpusTodayPaise,
        assumptionsNote: run.assumptionsNote,
    };
}
