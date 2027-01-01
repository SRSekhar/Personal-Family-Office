/**
 * Configurable fundamental-screen explainability (WP30-13).
 *
 * A screen here is an explicit, caller-owned, versioned set of
 * criteria evaluated against caller-supplied instrument financials.
 * Nothing is fetched, no universe is invented, no threshold is
 * defaulted, and no market-cap, promoter-pledge or governance figure
 * is synthesised: the existing financial-statement model
 * (`metrics.ts`) has no field for promoter pledge or governance, so
 * criteria naming them are refused as unsupported rather than
 * answered from invented data.
 *
 * Every criterion produces one explanation row: pass, fail, or
 * missing, with the actual value (or `null` when missing — missing
 * stays missing, never zero), the caller's threshold and operator,
 * the named inputs that were not supplied, and the caller's source
 * name/timestamp/reference passed through unchanged. Boundary
 * equality passes for both operators (`at-least` is `>=`, `at-most`
 * is `<=`); that inclusivity is part of the contract, not an
 * accident of floating-point comparison.
 *
 * Ratios come only from the canonical `analyzeFinancialStatements()`
 * in `metrics.ts` — this module compares and explains, it does not
 * re-derive financial ratios. Two consequences are inherited
 * deliberately: inputs the canonical model rejects (for example a
 * negative net profit) fail closed with its `RangeError` instead of
 * being screened from a duplicate engine, and metrics whose
 * canonical form silently treats an absent input as zero
 * (free-cash-flow margin without capex, net debt without cash) are
 * not offered as screen metrics at all.
 *
 * The report is descriptive. `all-criteria-pass` means only that
 * the supplied figures satisfy the supplied criteria; it is not a
 * recommendation, rating, ranking or price target, and there is no
 * field for one. Instruments are reported in caller order, never
 * ranked by how many criteria they pass.
 */

import {
    analyzeFinancialStatements,
    type FinancialStatementInput,
    type FinancialStatementMetrics,
    type MetricResult,
} from './metrics.js';

/**
 * Screen metrics supported by the existing financial-statement
 * model. Thresholds and actual values are plain ratios/multiples in
 * the units `metrics.ts` returns (0.15 means 15%, not 15); this
 * module performs no percent conversion.
 */
export const SCREEN_METRICS = [
    'debt-to-equity',
    'return-on-capital-employed',
    'return-on-equity',
    'cash-flow-quality',
    'revenue-growth-cagr',
    'eps-growth-cagr',
    'price-to-earnings',
    'price-to-book',
    'enterprise-value-to-ebitda',
    'dividend-yield',
] as const;

export type ScreenMetric = (typeof SCREEN_METRICS)[number];

export const SCREEN_METRIC_LABELS: Readonly<Record<ScreenMetric, string>> = {
    'debt-to-equity': 'Debt / equity',
    'return-on-capital-employed': 'Return on capital employed (ROCE)',
    'return-on-equity': 'Return on equity (ROE)',
    'cash-flow-quality': 'Cash-flow quality (operating cash flow / net profit)',
    'revenue-growth-cagr': 'Revenue growth CAGR',
    'eps-growth-cagr': 'EPS growth CAGR',
    'price-to-earnings': 'Price / earnings',
    'price-to-book': 'Price / book value',
    'enterprise-value-to-ebitda': 'Enterprise value / EBITDA',
    'dividend-yield': 'Dividend yield',
};

/** Inclusive comparisons: equality with the threshold passes. */
export type ScreenOperator = 'at-least' | 'at-most';

/** Package-level count caps (the API body limit also bounds requests). */
export const MAX_SCREEN_CRITERIA = 50;
export const MAX_SCREEN_INSTRUMENTS = 100;

export interface ScreenCriterion {
    readonly id: string;
    readonly metric: ScreenMetric;
    readonly operator: ScreenOperator;
    /** Finite threshold in the metric's own ratio/multiple units. */
    readonly threshold: number;
}

/**
 * A caller-owned criteria set. `version` is the caller's own
 * version for this set: bump it whenever a threshold changes so a
 * stored report can be traced to the exact criteria that produced
 * it. This module invents no default set and no default version.
 */
export interface ScreenCriteriaSet {
    readonly id: string;
    readonly version: number;
    readonly criteria: readonly ScreenCriterion[];
}

/** Caller attribution for supplied figures, passed through verbatim. */
export interface ScreenDataSource {
    readonly sourceName: string;
    /** Canonical ISO-8601 timestamp of the source material. */
    readonly sourceTimestamp: string;
    readonly sourceReference?: string;
}

export interface ScreenInstrumentInput {
    readonly instrumentId: string;
    readonly name?: string;
    /** Canonical ISO-8601 timestamp the screen is evaluated as of. */
    readonly asOf: string;
    readonly source: ScreenDataSource;
    /**
     * Optional per-metric source override (for example a price dated
     * differently from the filing). Metrics without an override use
     * `source`.
     */
    readonly metricSources?: Readonly<Partial<Record<ScreenMetric, ScreenDataSource>>>;
    /** Caller-supplied financials, in the canonical model's shape. */
    readonly financials: FinancialStatementInput;
}

export type ScreenCriterionStatus = 'pass' | 'fail' | 'missing';

export interface ScreenCriterionExplanation {
    readonly criterionId: string;
    readonly metric: ScreenMetric;
    readonly label: string;
    readonly operator: ScreenOperator;
    readonly threshold: number;
    /** Actual ratio/multiple, or `null` when it cannot be computed. */
    readonly actualValue: number | null;
    readonly status: ScreenCriterionStatus;
    /** Inputs needed for this metric that were not supplied. */
    readonly missingInputs: readonly string[];
    /** Why the metric is unavailable, when it is; absent otherwise. */
    readonly unavailableReason?: string;
    readonly source: ScreenDataSource;
    readonly explanation: string;
}

export type ScreenOutcome = 'all-criteria-pass' | 'criteria-not-met' | 'incomplete-missing-data';

export interface ScreenExplanationReport {
    readonly schemaVersion: 1;
    readonly criteriaSetId: string;
    readonly criteriaVersion: number;
    readonly instrumentId: string;
    readonly name: string | null;
    readonly asOf: string;
    /**
     * `criteria-not-met` when any criterion fails (even if others
     * are also missing — see `counts`); otherwise
     * `incomplete-missing-data` when any criterion is missing;
     * otherwise `all-criteria-pass`. Descriptive only.
     */
    readonly outcome: ScreenOutcome;
    readonly counts: {
        readonly pass: number;
        readonly fail: number;
        readonly missing: number;
        readonly total: number;
    };
    readonly criteria: readonly ScreenCriterionExplanation[];
    readonly limitations: readonly string[];
}

const LIMITATIONS: readonly string[] = [
    'Descriptive screen explanation only: passing every criterion is not a recommendation, rating, ranking or price target.',
    'Figures are caller-supplied and are not verified against filings or any licensed data source by this module.',
    'Missing inputs stay missing: a missing criterion is neither a pass nor a fail and is never treated as zero.',
    'A batch is all-or-nothing: if the canonical model rejects one instrument, the whole request fails closed with its reason and no partial explanation is returned.',
    'Promoter pledge and governance criteria are unsupported: the existing financial-statement model has no field for them, so they are refused rather than estimated.',
];

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function rejectUnknownKeys(
    record: Record<string, unknown>,
    allowed: readonly string[],
    label: string,
): void {
    for (const key of Object.keys(record)) {
        if (!allowed.includes(key)) {
            throw new RangeError(
                `${label} has unknown field '${key}'; unknown fields are rejected rather than ignored.`,
            );
        }
    }
}

function requireText(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new RangeError(`${label} must be a non-empty string.`);
    }
    return value;
}

function requireCanonicalTimestamp(value: unknown, label: string): string {
    const text = requireText(value, label);
    let roundTrip: string;
    try {
        roundTrip = new Date(text).toISOString();
    } catch {
        throw new RangeError(`${label} must be a canonical ISO-8601 timestamp.`);
    }
    if (roundTrip !== text) {
        throw new RangeError(`${label} must be a canonical ISO-8601 timestamp.`);
    }
    return text;
}

function validateSource(value: unknown, label: string, asOf: string): ScreenDataSource {
    if (!isRecord(value)) {
        throw new RangeError(`${label} must be an object.`);
    }
    rejectUnknownKeys(value, ['sourceName', 'sourceTimestamp', 'sourceReference'], label);
    const sourceName = requireText(value['sourceName'], `${label} sourceName`);
    const sourceTimestamp = requireCanonicalTimestamp(
        value['sourceTimestamp'],
        `${label} sourceTimestamp`,
    );
    if (sourceTimestamp > asOf) {
        throw new RangeError(
            `${label} sourceTimestamp ${sourceTimestamp} is after the screen asOf ${asOf}; future-dated source material is refused rather than screened with lookahead.`,
        );
    }
    const sourceReference =
        value['sourceReference'] === undefined
            ? undefined
            : requireText(value['sourceReference'], `${label} sourceReference`);
    return sourceReference === undefined
        ? { sourceName, sourceTimestamp }
        : { sourceName, sourceTimestamp, sourceReference };
}

function validateCriteriaSet(value: unknown): ScreenCriteriaSet {
    if (!isRecord(value)) {
        throw new RangeError('Screen criteria set must be an object.');
    }
    rejectUnknownKeys(value, ['id', 'version', 'criteria'], 'Screen criteria set');
    const id = requireText(value['id'], 'Screen criteria set id');
    const version = value['version'];
    if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) {
        throw new RangeError(
            'Screen criteria set version must be a positive integer supplied by the caller.',
        );
    }
    const rawCriteria = value['criteria'];
    if (!Array.isArray(rawCriteria) || rawCriteria.length === 0) {
        throw new RangeError('Screen criteria set must contain at least one criterion.');
    }
    if (rawCriteria.length > MAX_SCREEN_CRITERIA) {
        throw new RangeError(
            `Screen criteria set has ${String(rawCriteria.length)} criteria; at most ${String(MAX_SCREEN_CRITERIA)} are supported per set.`,
        );
    }
    const seenIds = new Set<string>();
    const criteria: ScreenCriterion[] = rawCriteria.map((raw, index) => {
        const label = `Screen criterion ${String(index)}`;
        if (!isRecord(raw)) {
            throw new RangeError(`${label} must be an object.`);
        }
        rejectUnknownKeys(raw, ['id', 'metric', 'operator', 'threshold'], label);
        const criterionId = requireText(raw['id'], `${label} id`);
        if (seenIds.has(criterionId)) {
            throw new RangeError(`Screen criterion id '${criterionId}' is duplicated.`);
        }
        seenIds.add(criterionId);
        const metric = raw['metric'];
        if (typeof metric !== 'string' || !(SCREEN_METRICS as readonly string[]).includes(metric)) {
            throw new RangeError(
                `${label} metric '${String(metric)}' is not supported by the existing financial-statement model; supported metrics are: ${SCREEN_METRICS.join(', ')}. Unsupported fields (for example promoter pledge or governance) are refused rather than estimated.`,
            );
        }
        const operator = raw['operator'];
        if (operator !== 'at-least' && operator !== 'at-most') {
            throw new RangeError(`${label} operator must be 'at-least' or 'at-most'.`);
        }
        const threshold = raw['threshold'];
        if (typeof threshold !== 'number' || !Number.isFinite(threshold)) {
            throw new RangeError(`${label} threshold must be a finite number.`);
        }
        return { id: criterionId, metric: metric as ScreenMetric, operator, threshold };
    });
    return { id, version, criteria };
}

const FINANCIAL_NUMERIC_FIELDS = [
    'revenuePaise',
    'grossProfitPaise',
    'operatingProfitPaise',
    'netProfitPaise',
    'equityPaise',
    'totalAssetsPaise',
    'capitalEmployedPaise',
    'totalDebtPaise',
    'cashPaise',
    'ebitPaise',
    'interestExpensePaise',
    'ebitdaPaise',
    'operatingCashFlowPaise',
    'capitalExpenditurePaise',
    'marketPricePaise',
    'earningsPerSharePaise',
    'bookValuePerSharePaise',
    'enterpriseValuePaise',
    'dividendPerSharePaise',
    'revenueSeriesYears',
    'epsSeriesYears',
] as const;

const FINANCIAL_SERIES_FIELDS = ['revenueSeries', 'epsSeries'] as const;

function validateFinancials(value: unknown): FinancialStatementInput {
    if (!isRecord(value)) {
        throw new RangeError('Screen instrument financials must be an object.');
    }
    rejectUnknownKeys(
        value,
        [...FINANCIAL_NUMERIC_FIELDS, ...FINANCIAL_SERIES_FIELDS],
        'Screen instrument financials',
    );
    for (const field of FINANCIAL_NUMERIC_FIELDS) {
        const fieldValue = value[field];
        if (
            fieldValue !== undefined &&
            (typeof fieldValue !== 'number' || !Number.isFinite(fieldValue))
        ) {
            throw new RangeError(
                `Screen instrument financials ${field} must be a finite number when supplied; non-finite values are refused rather than screened.`,
            );
        }
    }
    for (const field of FINANCIAL_SERIES_FIELDS) {
        const series = value[field];
        if (series === undefined) {
            continue;
        }
        if (!Array.isArray(series)) {
            throw new RangeError(`Screen instrument financials ${field} must be an array.`);
        }
        series.forEach((point: unknown, index: number) => {
            const label = `Screen instrument financials ${field}[${String(index)}]`;
            if (!isRecord(point)) {
                throw new RangeError(`${label} must be an object.`);
            }
            rejectUnknownKeys(point, ['period', 'value'], label);
            requireText(point['period'], `${label} period`);
            if (typeof point['value'] !== 'number' || !Number.isFinite(point['value'])) {
                throw new RangeError(`${label} value must be a finite number.`);
            }
        });
    }
    return value;
}

interface ValidatedInstrument {
    readonly instrumentId: string;
    readonly name: string | null;
    readonly asOf: string;
    readonly source: ScreenDataSource;
    readonly metricSources: Readonly<Partial<Record<ScreenMetric, ScreenDataSource>>>;
    readonly financials: FinancialStatementInput;
}

function validateInstrument(value: unknown): ValidatedInstrument {
    if (!isRecord(value)) {
        throw new RangeError('Screen instrument must be an object.');
    }
    rejectUnknownKeys(
        value,
        ['instrumentId', 'name', 'asOf', 'source', 'metricSources', 'financials'],
        'Screen instrument',
    );
    const instrumentId = requireText(value['instrumentId'], 'Screen instrument instrumentId');
    const name =
        value['name'] === undefined ? null : requireText(value['name'], 'Screen instrument name');
    const asOf = requireCanonicalTimestamp(value['asOf'], 'Screen instrument asOf');
    const source = validateSource(value['source'], 'Screen instrument source', asOf);
    const metricSources: Partial<Record<ScreenMetric, ScreenDataSource>> = {};
    if (value['metricSources'] !== undefined) {
        if (!isRecord(value['metricSources'])) {
            throw new RangeError('Screen instrument metricSources must be an object.');
        }
        for (const [metric, metricSource] of Object.entries(value['metricSources'])) {
            if (!(SCREEN_METRICS as readonly string[]).includes(metric)) {
                throw new RangeError(
                    `Screen instrument metricSources key '${metric}' is not a supported screen metric.`,
                );
            }
            metricSources[metric as ScreenMetric] = validateSource(
                metricSource,
                `Screen instrument metricSources.${metric}`,
                asOf,
            );
        }
    }
    return {
        instrumentId,
        name,
        asOf,
        source,
        metricSources,
        financials: validateFinancials(value['financials']),
    };
}

function growthMetric(
    metrics: FinancialStatementMetrics,
    financials: FinancialStatementInput,
    seriesField: 'revenueSeries' | 'epsSeries',
    yearsField: 'revenueSeriesYears' | 'epsSeriesYears',
): MetricResult {
    const growth = seriesField === 'revenueSeries' ? metrics.revenueGrowth : metrics.epsGrowth;
    if (growth !== undefined) {
        // Series supplied but unusable (e.g. fewer than two points, or a
        // non-positive start): the canonical result names no missing
        // input, so name the insufficient series here rather than
        // reporting an empty missingInputs list.
        if (growth.cagr.value === null && growth.cagr.missingInputs.length === 0) {
            return { ...growth.cagr, missingInputs: [seriesField] };
        }
        return growth.cagr;
    }
    const missingInputs: string[] = [];
    if (financials[seriesField] === undefined) {
        missingInputs.push(seriesField);
    }
    if (financials[yearsField] === undefined) {
        missingInputs.push(yearsField);
    }
    if (missingInputs.length === 0) {
        // Defensive: canonical engine currently defines growth whenever
        // both inputs are present; never emit an empty reason.
        return {
            value: null,
            missingInputs: [seriesField, yearsField],
            reason: `Cannot compute: ${seriesField} and ${yearsField} were supplied but are not usable by the canonical model.`,
        };
    }
    return {
        value: null,
        missingInputs,
        reason: `Cannot compute: ${missingInputs.join(', ')} not supplied.`,
    };
}

function metricResult(
    metric: ScreenMetric,
    metrics: FinancialStatementMetrics,
    financials: FinancialStatementInput,
): MetricResult {
    switch (metric) {
        case 'debt-to-equity':
            return metrics.leverage.debtToEquity;
        case 'return-on-capital-employed':
            return metrics.profitability.returnOnCapitalEmployed;
        case 'return-on-equity':
            return metrics.profitability.returnOnEquity;
        case 'cash-flow-quality':
            return metrics.cashFlow.operatingCashFlowToNetIncome;
        case 'revenue-growth-cagr':
            return growthMetric(metrics, financials, 'revenueSeries', 'revenueSeriesYears');
        case 'eps-growth-cagr':
            return growthMetric(metrics, financials, 'epsSeries', 'epsSeriesYears');
        case 'price-to-earnings':
            return metrics.valuation.priceToEarnings;
        case 'price-to-book':
            return metrics.valuation.priceToBook;
        case 'enterprise-value-to-ebitda':
            return metrics.valuation.enterpriseValueToEbitda;
        case 'dividend-yield':
            return metrics.valuation.dividendYield;
    }
}

function formatNumber(value: number): string {
    return String(Number(value.toPrecision(6)));
}

/**
 * Format actual/threshold so the prose can never show them as equal
 * when they differ: if 6-significant-digit rounding would print the
 * same text for two different values, fall back to full precision.
 */
function formatPair(actual: number, threshold: number): [string, string] {
    const actualText = formatNumber(actual);
    const thresholdText = formatNumber(threshold);
    if (actual !== threshold && actualText === thresholdText) {
        return [String(actual), String(threshold)];
    }
    return [actualText, thresholdText];
}

function explainCriterion(
    criterion: ScreenCriterion,
    instrument: ValidatedInstrument,
    metrics: FinancialStatementMetrics,
): ScreenCriterionExplanation {
    const label = SCREEN_METRIC_LABELS[criterion.metric];
    const source = instrument.metricSources[criterion.metric] ?? instrument.source;
    const result = metricResult(criterion.metric, metrics, instrument.financials);
    const operatorText = criterion.operator === 'at-least' ? 'at least' : 'at most';
    const base = {
        criterionId: criterion.id,
        metric: criterion.metric,
        label,
        operator: criterion.operator,
        threshold: criterion.threshold,
        source,
    };
    if (result.value === null) {
        const reason =
            result.reason ?? `Cannot compute: ${result.missingInputs.join(', ')} not supplied.`;
        return {
            ...base,
            actualValue: null,
            status: 'missing',
            missingInputs: [...result.missingInputs],
            unavailableReason: reason,
            explanation:
                `${label}: missing — ${reason} ` +
                `The criterion (${operatorText} ${formatNumber(criterion.threshold)}) ` +
                `was not evaluated and missing data was not treated as zero ` +
                `(source: ${source.sourceName}, ${source.sourceTimestamp}).`,
        };
    }
    const actualValue = result.value;
    const passes =
        criterion.operator === 'at-least'
            ? actualValue >= criterion.threshold
            : actualValue <= criterion.threshold;
    const [actualText, thresholdText] = formatPair(actualValue, criterion.threshold);
    return {
        ...base,
        actualValue,
        status: passes ? 'pass' : 'fail',
        missingInputs: [],
        explanation:
            `${label}: actual ${actualText}, criterion ${operatorText} ` +
            `${thresholdText} — ${passes ? 'pass' : 'fail'} ` +
            `(source: ${source.sourceName}, ${source.sourceTimestamp}).`,
    };
}

/**
 * Explain one caller-supplied instrument against one versioned
 * criteria set. Deterministic: identical inputs produce an
 * identical report, and the inputs are never mutated.
 */
export function explainScreen(
    criteriaSet: ScreenCriteriaSet,
    instrument: ScreenInstrumentInput,
): ScreenExplanationReport {
    const criteria = validateCriteriaSet(criteriaSet);
    const validated = validateInstrument(instrument);
    const metrics = analyzeFinancialStatements(validated.financials);
    const explanations = criteria.criteria.map((criterion) =>
        explainCriterion(criterion, validated, metrics),
    );
    const counts = {
        pass: explanations.filter((entry) => entry.status === 'pass').length,
        fail: explanations.filter((entry) => entry.status === 'fail').length,
        missing: explanations.filter((entry) => entry.status === 'missing').length,
        total: explanations.length,
    };
    const outcome: ScreenOutcome =
        counts.fail > 0
            ? 'criteria-not-met'
            : counts.missing > 0
              ? 'incomplete-missing-data'
              : 'all-criteria-pass';
    return {
        schemaVersion: 1,
        criteriaSetId: criteria.id,
        criteriaVersion: criteria.version,
        instrumentId: validated.instrumentId,
        name: validated.name,
        asOf: validated.asOf,
        outcome,
        counts,
        criteria: explanations,
        limitations: [...LIMITATIONS],
    };
}

/**
 * Explain an explicit caller-supplied list of instruments against
 * one criteria set, in caller order (never ranked). An empty list
 * or a duplicate instrument id is refused: no universe is invented
 * and no instrument is silently dropped or merged.
 */
export function explainScreenForInstruments(
    criteriaSet: ScreenCriteriaSet,
    instruments: readonly ScreenInstrumentInput[],
): readonly ScreenExplanationReport[] {
    if (Array.isArray(instruments) && instruments.length > MAX_SCREEN_INSTRUMENTS) {
        throw new RangeError(
            `Screen explainability received ${String(instruments.length)} instruments; at most ${String(MAX_SCREEN_INSTRUMENTS)} are supported per batch.`,
        );
    }
    if (!Array.isArray(instruments) || instruments.length === 0) {
        throw new RangeError(
            'Screen explainability requires at least one caller-supplied instrument; no universe is invented.',
        );
    }
    const seen = new Set<string>();
    for (const instrument of instruments) {
        const instrumentId = isRecord(instrument) ? instrument['instrumentId'] : undefined;
        if (typeof instrumentId === 'string') {
            if (seen.has(instrumentId)) {
                throw new RangeError(
                    `Screen explainability contains duplicate instrument '${instrumentId}'; duplicates are refused rather than merged.`,
                );
            }
            seen.add(instrumentId);
        }
    }
    return instruments.map((instrument: ScreenInstrumentInput) =>
        explainScreen(criteriaSet, instrument),
    );
}
