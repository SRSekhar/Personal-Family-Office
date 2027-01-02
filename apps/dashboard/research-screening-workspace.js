/**
 * Research screening workspace (WP30-13, W1b).
 *
 * UI over the existing stateless
 * `POST /api/v1/research/screen-explainability` route, which wraps
 * `@pfo/research` `explainScreenForInstruments`. This module is a
 * form + renderer only: it computes no ratio, invents no criteria,
 * threshold, universe or figure, persists nothing, and shows the
 * server's explanation verbatim beside the actual/threshold pair.
 *
 * Contracts carried from the wiring spec (§1, §6):
 * - No shipped default criteria set, threshold, version or universe.
 *   Every field starts blank; a blank threshold is a named error,
 *   never a silent default, and a blank financial input is omitted
 *   (missing), while an entered `0` is sent as an explicit zero.
 * - Missing is distinct from zero and from fail in the request, the
 *   view model and the rendered rows.
 * - Instruments render in caller order. There is no sorting by
 *   outcome and no verdict vocabulary; the limitations and the
 *   not-a-recommendation note render with the results.
 * - The batch is all-or-nothing: one rejected instrument refuses the
 *   whole request, and the UI says so before and after a refusal.
 * - Promoter pledge and governance are shown as unavailable with
 *   the reason (no field in the existing financial-statement
 *   model); they are never estimated and cannot be selected.
 * - Live market/fundamental data stays gated (WP30-18): figures are
 *   caller-supplied with source name, timestamp and reference, and
 *   per-metric source overrides pass through verbatim.
 * - Own-data mode (Phase 3 N7-A, ruling D-N7 A): recorded household
 *   holdings are adapted into the same instrument shape with their
 *   recorded source, basis and as-of carried verbatim. A recorded
 *   holding carries a recorded value, not financial-statement
 *   inputs, so no statement figure is derived from it: every
 *   screened metric stays missing with its inputs named, distinct
 *   from zero and from fail. Criteria are session-only in both
 *   modes — nothing is saved, and no criteria set is persisted.
 *
 * Shell discipline: this module touches no shell file. The shell
 * slice mounts it by adding a host element carrying
 * `data-research-screening-workspace` plus this module script, or by
 * calling `mountResearchScreeningWorkspace(root)`; until then the
 * pure builder/view-model functions below are the tested contract.
 * Styling is scoped under `.research-screening-workspace` and uses
 * only design-token variables (no hard-coded colours), with 320px
 * containment and a visible focus ring.
 */

export const RESEARCH_SCREENING_ENDPOINT = '/api/v1/research/screen-explainability';

/** Mirrors `MAX_SCREEN_CRITERIA` / `MAX_SCREEN_INSTRUMENTS` in `@pfo/research`. */
export const MAX_RESEARCH_SCREEN_CRITERIA = 50;
export const MAX_RESEARCH_SCREEN_INSTRUMENTS = 100;

/**
 * Supported metrics, mirroring `SCREEN_METRICS` /
 * `SCREEN_METRIC_LABELS` in `@pfo/research` (pinned equal by test).
 * Thresholds are plain ratios/multiples in the metric's own units
 * (0.15 means 15%, not 15); the UI performs no percent conversion.
 */
export const RESEARCH_SCREENING_METRICS = Object.freeze([
    { id: 'debt-to-equity', label: 'Debt / equity' },
    { id: 'return-on-capital-employed', label: 'Return on capital employed (ROCE)' },
    { id: 'return-on-equity', label: 'Return on equity (ROE)' },
    {
        id: 'cash-flow-quality',
        label: 'Cash-flow quality (operating cash flow / net profit)',
    },
    { id: 'revenue-growth-cagr', label: 'Revenue growth CAGR' },
    { id: 'eps-growth-cagr', label: 'EPS growth CAGR' },
    { id: 'price-to-earnings', label: 'Price / earnings' },
    { id: 'price-to-book', label: 'Price / book value' },
    { id: 'enterprise-value-to-ebitda', label: 'Enterprise value / EBITDA' },
    { id: 'dividend-yield', label: 'Dividend yield' },
]);

/** Criteria the existing model cannot answer; shown, never selectable. */
export const RESEARCH_SCREENING_UNSUPPORTED = Object.freeze([
    {
        id: 'promoter-pledge',
        label: 'Promoter pledge',
        reason: 'Unavailable: the existing financial-statement model has no promoter-pledge field, so this criterion is refused rather than estimated.',
    },
    {
        id: 'governance',
        label: 'Governance',
        reason: 'Unavailable: the existing financial-statement model has no governance field, so this criterion is refused rather than estimated.',
    },
]);

/**
 * Caller-supplied financial inputs, mirroring the canonical model's
 * field names. Money fields are integer paise as entered; blank
 * means not supplied (missing), an entered 0 is an explicit zero.
 */
export const RESEARCH_SCREENING_FINANCIAL_FIELDS = Object.freeze([
    { id: 'revenuePaise', label: 'Revenue (paise)', kind: 'number' },
    { id: 'grossProfitPaise', label: 'Gross profit (paise)', kind: 'number' },
    { id: 'operatingProfitPaise', label: 'Operating profit (paise)', kind: 'number' },
    { id: 'netProfitPaise', label: 'Net profit (paise)', kind: 'number' },
    { id: 'equityPaise', label: 'Equity (paise)', kind: 'number' },
    { id: 'totalAssetsPaise', label: 'Total assets (paise)', kind: 'number' },
    { id: 'capitalEmployedPaise', label: 'Capital employed (paise)', kind: 'number' },
    { id: 'totalDebtPaise', label: 'Total debt (paise)', kind: 'number' },
    { id: 'cashPaise', label: 'Cash (paise)', kind: 'number' },
    { id: 'ebitPaise', label: 'EBIT (paise)', kind: 'number' },
    { id: 'interestExpensePaise', label: 'Interest expense (paise)', kind: 'number' },
    { id: 'ebitdaPaise', label: 'EBITDA (paise)', kind: 'number' },
    { id: 'operatingCashFlowPaise', label: 'Operating cash flow (paise)', kind: 'number' },
    {
        id: 'capitalExpenditurePaise',
        label: 'Capital expenditure (paise)',
        kind: 'number',
    },
    { id: 'marketPricePaise', label: 'Market price (paise)', kind: 'number' },
    { id: 'earningsPerSharePaise', label: 'Earnings per share (paise)', kind: 'number' },
    { id: 'bookValuePerSharePaise', label: 'Book value per share (paise)', kind: 'number' },
    { id: 'enterpriseValuePaise', label: 'Enterprise value (paise)', kind: 'number' },
    { id: 'dividendPerSharePaise', label: 'Dividend per share (paise)', kind: 'number' },
    { id: 'revenueSeriesYears', label: 'Revenue series span (years)', kind: 'number' },
    { id: 'epsSeriesYears', label: 'EPS series span (years)', kind: 'number' },
    {
        id: 'revenueSeries',
        label: 'Revenue series (one "period, value" per line)',
        kind: 'series',
    },
    { id: 'epsSeries', label: 'EPS series (one "period, value" per line)', kind: 'series' },
]);

export const RESEARCH_SCREENING_COPY = Object.freeze({
    heading: 'Research screening',
    emptyState:
        'No criteria are defined yet. Screening uses only criteria you define here — ' +
        'no default criteria set, threshold or instrument list is supplied for you. ' +
        'Name your criteria set, give it your own version number, and add at least one criterion.',
    callerData:
        'Figures are entered by you from your own sources, with the source name and ' +
        'timestamp recorded beside them. Nothing is fetched from a market or ' +
        'fundamentals feed, and nothing you enter here is saved.',
    batchHonesty:
        'A batch is all-or-nothing: if one instrument is rejected, the whole request ' +
        'is refused with the reason and no partial results are produced.',
    notRecommendation:
        'Descriptive explanation only: meeting every criterion you set is not a ' +
        'recommendation, rating or price target, and instruments stay in the order you entered them.',
    missingNote:
        'Leave a financial input blank when you do not have it: blank stays missing ' +
        'and is never treated as zero. Enter 0 only when the figure is actually zero.',
    ownData:
        'Own recorded holdings mode screens the holdings recorded in your household ' +
        'records, in the order they are recorded, with each recorded source, basis ' +
        'and as-of shown beside it. Nothing is fetched and no recorded value is ' +
        'turned into a financial-statement figure.',
    ownDataMissing:
        'Your household records do not record financial-statement inputs for these ' +
        'holdings, so every screened metric is missing with its inputs named — ' +
        'missing is not zero and not a fail. Use caller-supplied figures mode to ' +
        'enter statement figures from your own sources.',
    sessionCriteria:
        'Criteria live in this session only: they are not saved, and reopening this ' +
        'screen starts from an empty builder again.',
});

const METRIC_IDS = new Set(RESEARCH_SCREENING_METRICS.map((metric) => metric.id));
const FINANCIAL_FIELD_IDS = new Set(RESEARCH_SCREENING_FINANCIAL_FIELDS.map((field) => field.id));

function text(value) {
    return typeof value === 'string' ? value.trim() : '';
}

function parseFiniteNumber(raw, label, errors) {
    const trimmed = text(raw);
    if (trimmed === '') return undefined;
    const value = Number(trimmed);
    if (!Number.isFinite(value)) {
        errors.push(`${label} must be a finite number; "${trimmed}" was not sent.`);
        return undefined;
    }
    return value;
}

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/**
 * Strict timestamp shape: a `datetime-local` value
 * (`YYYY-MM-DDTHH:mm`, optional `:ss` and fractional seconds) read
 * in the owner's local timezone, or the same with an explicit `Z`
 * / `±HH:mm` offset (the canonical form the API requires). Nothing
 * else is accepted — in particular no date-only or free-text
 * strings for `Date` to reinterpret.
 */
const TIMESTAMP_PATTERN =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2})?$/;

/**
 * Convert an owner-entered timestamp to the canonical ISO-8601 form
 * the API requires. A `datetime-local` value is read in the owner's
 * local timezone; an already-canonical value passes through. Blank
 * stays blank so the builder can name it as missing — no timestamp
 * is ever defaulted to "now".
 *
 * Fail-closed on impossible dates: components are validated against
 * the real calendar (leap years included) before any `Date` is
 * built, because `new Date('2027-02-30T10:00')` silently rolls
 * over to 2 March — moving a source/as-of provenance timestamp by
 * days. An invalid value is returned unchanged so the builder's
 * canonical check refuses it by name instead of sending a moved
 * date. A local wall time that does not exist (a daylight-saving
 * gap) is refused the same way rather than shifted.
 */
export function toCanonicalTimestamp(raw) {
    const trimmed = text(raw);
    if (trimmed === '') return '';
    const match = TIMESTAMP_PATTERN.exec(trimmed);
    if (match === null) return trimmed;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const hour = Number(match[4]);
    const minute = Number(match[5]);
    const second = match[6] === undefined ? 0 : Number(match[6]);
    const millisecond = match[7] === undefined ? 0 : Number(match[7].padEnd(3, '0'));
    const zone = match[8];
    const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const maxDay = month === 2 && leapYear ? 29 : DAYS_IN_MONTH[month - 1];
    if (
        month < 1 ||
        month > 12 ||
        day < 1 ||
        maxDay === undefined ||
        day > maxDay ||
        hour > 23 ||
        minute > 59 ||
        second > 59
    ) {
        return trimmed;
    }
    if (zone !== undefined && zone !== 'Z') {
        const offsetHour = Number(zone.slice(1, 3));
        const offsetMinute = Number(zone.slice(4, 6));
        if (offsetHour > 23 || offsetMinute > 59) return trimmed;
    }
    if (zone !== undefined) {
        // Components are real, so parsing cannot roll over.
        const parsed = new Date(trimmed);
        if (Number.isNaN(parsed.getTime())) return trimmed;
        return parsed.toISOString();
    }
    const parsed = new Date(year, month - 1, day, hour, minute, second, millisecond);
    if (year < 100) parsed.setFullYear(year);
    if (
        parsed.getFullYear() !== year ||
        parsed.getMonth() !== month - 1 ||
        parsed.getDate() !== day ||
        parsed.getHours() !== hour ||
        parsed.getMinutes() !== minute ||
        parsed.getSeconds() !== second ||
        parsed.getMilliseconds() !== millisecond
    ) {
        return trimmed;
    }
    return parsed.toISOString();
}

function isCanonicalTimestamp(value) {
    const parsed = new Date(value);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString() === value;
}

function buildSource(raw, label, errors) {
    const sourceName = text(raw?.sourceName);
    const sourceTimestamp = toCanonicalTimestamp(raw?.sourceTimestamp);
    const sourceReference = text(raw?.sourceReference);
    if (sourceName === '') errors.push(`${label}: source name is required.`);
    if (sourceTimestamp === '') {
        errors.push(`${label}: source timestamp is required.`);
    } else if (!isCanonicalTimestamp(sourceTimestamp)) {
        errors.push(`${label}: source timestamp must be a valid date and time.`);
    }
    if (sourceName === '' || sourceTimestamp === '') return undefined;
    return sourceReference === ''
        ? { sourceName, sourceTimestamp }
        : { sourceName, sourceTimestamp, sourceReference };
}

function buildSeries(raw, label, errors) {
    const trimmed = text(raw);
    if (trimmed === '') return undefined;
    const points = [];
    for (const line of trimmed.split('\n')) {
        const entry = line.trim();
        if (entry === '') continue;
        const comma = entry.lastIndexOf(',');
        const period = comma === -1 ? '' : entry.slice(0, comma).trim();
        const valueText = comma === -1 ? '' : entry.slice(comma + 1).trim();
        const value = valueText === '' ? Number.NaN : Number(valueText);
        if (period === '' || !Number.isFinite(value)) {
            errors.push(`${label}: each line must be "period, value"; "${entry}" was not sent.`);
            return undefined;
        }
        points.push({ period, value });
    }
    return points.length === 0 ? undefined : points;
}

/**
 * Build the exact API body from form state, or collect every named
 * problem. Pure: no defaults are filled in, blank financial inputs
 * are omitted (missing), explicit zeros are kept, caller order is
 * preserved, and unsupported metrics are refused here as well as by
 * the server.
 */
function buildCriteriaSet(form, errors) {
    const criteriaSetId = text(form?.criteriaSetId);
    if (criteriaSetId === '') errors.push('Criteria set name is required.');
    const versionText = text(form?.criteriaVersion);
    const version = versionText === '' ? Number.NaN : Number(versionText);
    if (!Number.isSafeInteger(version) || version < 1) {
        errors.push(
            'Criteria set version must be a positive whole number you choose; bump it whenever a threshold changes.',
        );
    }
    const rawCriteria = Array.isArray(form?.criteria) ? form.criteria : [];
    if (rawCriteria.length === 0) {
        errors.push('Add at least one criterion; no default criteria set is supplied.');
    }
    if (rawCriteria.length > MAX_RESEARCH_SCREEN_CRITERIA) {
        errors.push(
            `At most ${String(MAX_RESEARCH_SCREEN_CRITERIA)} criteria are supported per set.`,
        );
    }
    const seenCriterionIds = new Set();
    const criteria = rawCriteria.map((raw, index) => {
        const label = `Criterion ${String(index + 1)}`;
        const id = text(raw?.id);
        if (id === '') errors.push(`${label}: criterion id is required.`);
        if (id !== '' && seenCriterionIds.has(id)) {
            errors.push(`${label}: criterion id "${id}" is duplicated.`);
        }
        seenCriterionIds.add(id);
        const metric = text(raw?.metric);
        if (!METRIC_IDS.has(metric)) {
            errors.push(
                `${label}: metric "${metric}" is not supported by the existing financial-statement model and is refused rather than estimated.`,
            );
        }
        const operator = text(raw?.operator);
        if (operator !== 'at-least' && operator !== 'at-most') {
            errors.push(`${label}: operator must be "at least" or "at most".`);
        }
        const threshold = parseFiniteNumber(raw?.threshold, `${label} threshold`, errors);
        if (threshold === undefined && text(raw?.threshold) === '') {
            errors.push(
                `${label}: threshold is required; no default threshold is supplied. ` +
                    "Use the metric's own units (0.15 means 15%, not 15).",
            );
        }
        return { id, metric, operator, threshold };
    });
    return { id: criteriaSetId, version, criteria };
}

export function buildResearchScreenRequest(form) {
    const errors = [];
    const criteriaSet = buildCriteriaSet(form, errors);

    const rawInstruments = Array.isArray(form?.instruments) ? form.instruments : [];
    if (rawInstruments.length === 0) {
        errors.push('Add at least one instrument; no instrument list is supplied for you.');
    }
    if (rawInstruments.length > MAX_RESEARCH_SCREEN_INSTRUMENTS) {
        errors.push(
            `At most ${String(MAX_RESEARCH_SCREEN_INSTRUMENTS)} instruments are supported per batch.`,
        );
    }
    const seenInstrumentIds = new Set();
    const instruments = rawInstruments.map((raw, index) => {
        const label = `Instrument ${String(index + 1)}`;
        const instrumentId = text(raw?.instrumentId);
        if (instrumentId === '') errors.push(`${label}: instrument id is required.`);
        if (instrumentId !== '' && seenInstrumentIds.has(instrumentId)) {
            errors.push(`${label}: instrument id "${instrumentId}" is duplicated.`);
        }
        seenInstrumentIds.add(instrumentId);
        const name = text(raw?.name);
        const asOf = toCanonicalTimestamp(raw?.asOf);
        if (asOf === '') {
            errors.push(`${label}: as-of timestamp is required.`);
        } else if (!isCanonicalTimestamp(asOf)) {
            errors.push(`${label}: as-of timestamp must be a valid date and time.`);
        }
        const source = buildSource(raw, label, errors);
        const financials = {};
        const rawFinancials =
            raw?.financials !== null && typeof raw?.financials === 'object' ? raw.financials : {};
        for (const [field, value] of Object.entries(rawFinancials)) {
            if (!FINANCIAL_FIELD_IDS.has(field)) {
                errors.push(
                    `${label}: financial input "${field}" is not part of the existing model and was not sent.`,
                );
                continue;
            }
            const definition = RESEARCH_SCREENING_FINANCIAL_FIELDS.find(
                (entry) => entry.id === field,
            );
            const parsed =
                definition.kind === 'series'
                    ? buildSeries(value, `${label} ${definition.label}`, errors)
                    : parseFiniteNumber(value, `${label} ${definition.label}`, errors);
            if (parsed !== undefined) financials[field] = parsed;
        }
        const metricSources = {};
        const seenOverrideMetrics = new Set();
        const rawOverrides = Array.isArray(raw?.metricSources) ? raw.metricSources : [];
        for (const override of rawOverrides) {
            const metric = text(override?.metric);
            const touched =
                metric !== '' ||
                text(override?.sourceName) !== '' ||
                text(override?.sourceTimestamp) !== '' ||
                text(override?.sourceReference) !== '';
            if (!touched) continue;
            if (!METRIC_IDS.has(metric)) {
                errors.push(
                    `${label}: per-metric source override names unsupported metric "${metric}".`,
                );
                continue;
            }
            if (seenOverrideMetrics.has(metric)) {
                errors.push(
                    `${label}: per-metric source override for "${metric}" is duplicated; ` +
                        'keep one override per metric so no source is silently dropped.',
                );
                continue;
            }
            seenOverrideMetrics.add(metric);
            const overrideSource = buildSource(
                override,
                `${label} source override for ${metric}`,
                errors,
            );
            if (overrideSource !== undefined) metricSources[metric] = overrideSource;
        }
        const instrument = { instrumentId, asOf, source, financials };
        if (name !== '') instrument.name = name;
        if (Object.keys(metricSources).length > 0) instrument.metricSources = metricSources;
        return instrument;
    });

    if (errors.length > 0) return { ok: false, errors };
    return {
        ok: true,
        body: {
            criteriaSet,
            instruments,
        },
    };
}

const OWN_HOLDING_BASES = new Set(['verified', 'manual-estimate', 'demo', 'fixture']);
const OWN_HOLDING_OWNERSHIP_BASES = new Set(['actual', 'beneficial']);
const OWN_HOLDING_UNTRUSTED_BASES = new Set(['demo', 'fixture']);

/**
 * Adapt recorded household holdings (the family-registry manual
 * holding shape) into screen instruments, plus one display row per
 * holding. Adapter only: it computes no metric and invents no
 * figure. A recorded value is shown as recorded and is never mapped
 * into a financial-statement field, so `financials` stays empty and
 * every screened metric reports missing with its inputs named —
 * missing, never zero, never fail. An explicit recorded zero stays
 * zero and distinct from a value that was not recorded (`null`).
 * Demo/fixture holdings are labelled untrusted. Recorded order is
 * preserved; nothing is sorted. Member id and ownership basis are
 * carried verbatim into the display row and the source reference.
 * A future-dated as-of (against a supplied `now`) is labelled
 * future-dated and refused, and an invalid supplied `now` is
 * flagged rather than silently ignored. Any invalid holding
 * refuses the whole batch by name (all-or-nothing, like the screen
 * itself): a refused batch returns no instruments and no rows, so
 * no partial batch can be rendered or screened.
 */
export function adaptOwnRecordedHoldings(holdings, { now } = {}) {
    const errors = [];
    if (!Array.isArray(holdings) || holdings.length === 0) {
        return {
            ok: false,
            errors: [
                'No recorded holdings were supplied, so there is nothing to screen. ' +
                    'Missing recorded holdings are not zero holdings screened.',
            ],
            instruments: [],
            rows: [],
        };
    }
    if (holdings.length > MAX_RESEARCH_SCREEN_INSTRUMENTS) {
        errors.push(
            `At most ${String(MAX_RESEARCH_SCREEN_INSTRUMENTS)} recorded holdings are ` +
                'supported per batch; none were dropped to fit.',
        );
    }
    let nowMs = null;
    if (now !== undefined) {
        if (typeof now === 'string' && isCanonicalTimestamp(now)) {
            nowMs = new Date(now).getTime();
        } else {
            errors.push(
                'The supplied "now" timestamp is invalid, so holding ages and ' +
                    'future-dated as-of values cannot be checked; the batch is refused ' +
                    'rather than checked against a guessed time.',
            );
        }
    }
    const seenIds = new Set();
    const instruments = [];
    const rows = [];
    holdings.forEach((holding, index) => {
        const label = `Recorded holding ${String(index + 1)}`;
        const instrumentId = text(holding?.id);
        if (instrumentId === '') errors.push(`${label}: recorded holding id is required.`);
        if (instrumentId !== '' && seenIds.has(instrumentId)) {
            errors.push(`${label}: recorded holding id "${instrumentId}" is duplicated.`);
        }
        seenIds.add(instrumentId);
        const memberId = text(holding?.memberId);
        if (memberId === '') errors.push(`${label}: recorded member id is required.`);
        const ownershipBasis = text(holding?.ownershipBasis);
        if (!OWN_HOLDING_OWNERSHIP_BASES.has(ownershipBasis)) {
            errors.push(
                `${label}: ownership basis "${ownershipBasis}" is not a recorded ` +
                    'ownership basis this screen can label, so the holding is refused ' +
                    'rather than relabelled.',
            );
        }
        const name = text(holding?.description);
        const assetClass = text(holding?.assetClass);
        const valuationBasis = text(holding?.valuationBasis);
        if (!OWN_HOLDING_BASES.has(valuationBasis)) {
            errors.push(
                `${label}: valuation basis "${valuationBasis}" is not a recorded basis ` +
                    'this screen can label, so the holding is refused rather than relabelled.',
            );
        }
        const valuationSource = text(holding?.valuationSource);
        if (valuationSource === '') {
            errors.push(`${label}: recorded valuation source is required.`);
        }
        const asOf = text(holding?.asOf);
        if (asOf === '' || !isCanonicalTimestamp(asOf)) {
            errors.push(
                `${label}: recorded as-of must be a canonical timestamp; ` +
                    'it is never defaulted to now.',
            );
        }
        if (nowMs !== null && isCanonicalTimestamp(asOf) && new Date(asOf).getTime() > nowMs) {
            errors.push(
                `${label}: recorded as-of ${asOf} is future-dated against now ${now}; ` +
                    'a future-dated holding is refused, never screened as current.',
            );
        }
        const recordedAt = text(holding?.recordedAt);
        if (recordedAt !== '' && !isCanonicalTimestamp(recordedAt)) {
            errors.push(`${label}: recorded-at must be a canonical timestamp when present.`);
        }
        let recordedValuePaise = null;
        if (holding?.valueMinorUnits !== undefined && holding?.valueMinorUnits !== null) {
            if (!Number.isSafeInteger(holding.valueMinorUnits) || holding.valueMinorUnits < 0) {
                errors.push(
                    `${label}: recorded value must be a non-negative whole number of paise; ` +
                        'sub-paise values are refused, never rounded.',
                );
            } else {
                recordedValuePaise = holding.valueMinorUnits;
            }
        }
        const untrusted = OWN_HOLDING_UNTRUSTED_BASES.has(valuationBasis);
        const ageDays =
            nowMs !== null && isCanonicalTimestamp(asOf) && nowMs >= new Date(asOf).getTime()
                ? Math.floor((nowMs - new Date(asOf).getTime()) / 86400000)
                : null;
        rows.push({
            instrumentId,
            memberId,
            ownershipBasis,
            name: name === '' ? null : name,
            assetClass: assetClass === '' ? null : assetClass,
            recordedValuePaise,
            recordedValueText:
                recordedValuePaise === null
                    ? 'Not recorded — missing, not zero'
                    : recordedValuePaise === 0
                      ? '0 paise (explicit recorded zero)'
                      : `${String(recordedValuePaise)} paise (recorded value)`,
            valuationBasis,
            basisLabel: untrusted
                ? `${valuationBasis} — untrusted, not a household record to rely on`
                : valuationBasis,
            untrusted,
            valuationSource,
            asOf,
            recordedAt: recordedAt === '' ? null : recordedAt,
            ageDays,
            statementMetricsRecorded: false,
        });
        const referenceParts = [
            `recorded holding ${instrumentId}`,
            `member ${memberId}`,
            `ownership basis ${ownershipBasis}`,
            `basis ${valuationBasis}`,
            ...(assetClass === '' ? [] : [`asset class ${assetClass}`]),
            ...(recordedAt === '' ? [] : [`recorded ${recordedAt}`]),
        ];
        const instrument = {
            instrumentId,
            asOf,
            source: {
                sourceName: valuationSource,
                sourceTimestamp: asOf,
                sourceReference: referenceParts.join('; '),
            },
            financials: {},
        };
        if (name !== '') instrument.name = name;
        instruments.push(instrument);
    });
    if (errors.length > 0) return { ok: false, errors, instruments: [], rows: [] };
    return { ok: true, errors: [], instruments, rows };
}

/**
 * Build the exact API body for own-data mode: the owner's
 * session-only criteria over their recorded holdings. Same route,
 * same body shape, nothing persisted.
 */
export function buildOwnDataScreenRequest(form, holdings, { now } = {}) {
    const errors = [];
    const criteriaSet = buildCriteriaSet(form, errors);
    const adapted = adaptOwnRecordedHoldings(holdings, { now });
    errors.push(...adapted.errors);
    if (errors.length > 0) return { ok: false, errors };
    return { ok: true, body: { criteriaSet, instruments: adapted.instruments } };
}

/**
 * Format an actual/threshold pair so the rendered text can never
 * show them as equal when they differ (same rule as the package
 * explanation): 6 significant digits, full precision when that
 * rounding would collide.
 */
export function formatScreenValuePair(actual, threshold) {
    const short = (value) => String(Number(value.toPrecision(6)));
    const actualText = short(actual);
    const thresholdText = short(threshold);
    if (actual !== threshold && actualText === thresholdText) {
        return { actualText: String(actual), thresholdText: String(threshold) };
    }
    return { actualText, thresholdText };
}

const OUTCOME_LABELS = Object.freeze({
    'all-criteria-pass': 'All criteria met',
    'criteria-not-met': 'Criteria not met',
    'incomplete-missing-data': 'Incomplete — missing data',
});

const STATUS_LABELS = Object.freeze({
    pass: 'Pass',
    fail: 'Fail',
    missing: 'Missing — not evaluated',
});

/**
 * View model for one server report. Caller order is the report's
 * order; a missing criterion's actual value renders as missing
 * text, never 0, and the server explanation/limitations pass
 * through verbatim.
 */
export function researchScreenReportView(report) {
    return {
        instrumentId: report.instrumentId,
        name: report.name ?? null,
        asOf: report.asOf,
        criteriaSetId: report.criteriaSetId,
        criteriaVersion: report.criteriaVersion,
        outcome: report.outcome,
        outcomeLabel: OUTCOME_LABELS[report.outcome] ?? report.outcome,
        counts: report.counts,
        limitations: [...report.limitations],
        rows: report.criteria.map((criterion) => {
            const missing = criterion.status === 'missing' || criterion.actualValue === null;
            const pair = missing
                ? null
                : formatScreenValuePair(criterion.actualValue, criterion.threshold);
            return {
                criterionId: criterion.criterionId,
                metric: criterion.metric,
                label: criterion.label,
                status: criterion.status,
                statusLabel: STATUS_LABELS[criterion.status] ?? criterion.status,
                operatorText: criterion.operator === 'at-least' ? 'at least' : 'at most',
                actualText: missing ? 'Missing — cannot compute' : pair.actualText,
                thresholdText: missing
                    ? String(Number(criterion.threshold.toPrecision(6)))
                    : pair.thresholdText,
                missingInputs: [...criterion.missingInputs],
                unavailableReason: criterion.unavailableReason ?? null,
                sourceText:
                    `${criterion.source.sourceName} · ${criterion.source.sourceTimestamp}` +
                    (criterion.source.sourceReference
                        ? ` · ${criterion.source.sourceReference}`
                        : ''),
                explanation: criterion.explanation,
            };
        }),
    };
}

/**
 * POST the built body to the existing route. A refusal surfaces the
 * server's reason unchanged plus the all-or-nothing statement; a
 * response that is not the advisory report shape is refused rather
 * than rendered.
 */
export async function runResearchScreen(body, fetchImpl = globalThis.fetch) {
    let response;
    try {
        response = await fetchImpl(RESEARCH_SCREENING_ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });
    } catch (error) {
        throw new Error(
            `Screening request could not be sent (${error.message}). ${RESEARCH_SCREENING_COPY.batchHonesty}`,
            { cause: error },
        );
    }
    let payload;
    try {
        payload = await response.json();
    } catch {
        throw new Error(
            `Screening response was not readable JSON. ${RESEARCH_SCREENING_COPY.batchHonesty}`,
        );
    }
    if (!response.ok) {
        const reason =
            typeof payload?.error === 'string' && payload.error !== ''
                ? payload.error
                : `Request refused (HTTP ${String(response.status)}).`;
        throw new Error(`${reason} ${RESEARCH_SCREENING_COPY.batchHonesty}`);
    }
    if (payload?.advisoryOnly !== true || !Array.isArray(payload?.screenReports)) {
        throw new Error(
            'Screening response did not carry the expected advisory report shape and was not rendered.',
        );
    }
    return payload.screenReports.map((report) => researchScreenReportView(report));
}

export const RESEARCH_SCREENING_WORKSPACE_CSS = `
.research-screening-workspace{box-sizing:border-box;max-width:100%;color:var(--pfo-color-ink);font-family:var(--pfo-font-family);overflow-wrap:anywhere}
.research-screening-workspace *{box-sizing:border-box}
.research-screening-workspace .rs-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));gap:12px}
.research-screening-workspace label{display:grid;gap:4px;font-size:12px;color:var(--pfo-color-muted)}
.research-screening-workspace input,.research-screening-workspace select,.research-screening-workspace textarea{width:100%;max-width:100%;min-height:40px;padding:8px;border:1px solid var(--pfo-color-line-strong);border-radius:var(--pfo-radius-medium);background:var(--pfo-color-panel);color:var(--pfo-color-ink);font:inherit}
.research-screening-workspace :focus-visible{outline:3px solid var(--pfo-color-focus-ring);outline-offset:2px}
.research-screening-workspace button{min-height:40px;padding:8px 16px;border:1px solid var(--pfo-color-accent);border-radius:var(--pfo-radius-medium);background:var(--pfo-color-accent-soft);color:var(--pfo-color-ink);font:inherit;cursor:pointer}
.research-screening-workspace fieldset{border:1px solid var(--pfo-color-line);border-radius:var(--pfo-radius-large);padding:16px;margin:16px 0;min-width:0}
.research-screening-workspace .rs-note{color:var(--pfo-color-muted)}
.research-screening-workspace .rs-status{display:inline-block;padding:2px 8px;border:1px solid var(--pfo-color-line-strong);border-radius:var(--pfo-radius-medium);font-weight:700}
.research-screening-workspace .rs-status-pass{background:var(--pfo-color-success-soft)}
.research-screening-workspace .rs-status-fail{background:var(--pfo-color-danger-soft)}
.research-screening-workspace .rs-status-missing{background:var(--pfo-color-warning-soft);border-style:dotted}
.research-screening-workspace .rs-table-wrap{overflow-x:auto;max-width:100%}
.research-screening-workspace table{border-collapse:collapse;width:100%}
.research-screening-workspace th,.research-screening-workspace td{border-bottom:1px solid var(--pfo-color-line);padding:8px;text-align:left;vertical-align:top}
.research-screening-workspace .rs-error{color:var(--pfo-color-danger)}
`;

function element(tag, className, textContent) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (textContent !== undefined) node.textContent = textContent;
    return node;
}

function labelledInput(labelText, input) {
    const label = element('label', null, labelText);
    label.append(input);
    return label;
}

function textInput(placeholder) {
    const input = element('input');
    input.type = 'text';
    if (placeholder) input.placeholder = placeholder;
    return input;
}

function metricSelect() {
    const select = element('select');
    const blank = element('option', null, 'Choose a metric you want to screen on');
    blank.value = '';
    select.append(blank);
    for (const metric of RESEARCH_SCREENING_METRICS) {
        const option = element('option', null, metric.label);
        option.value = metric.id;
        select.append(option);
    }
    return select;
}

/**
 * Mount the screening workspace into `root`. All state lives in the
 * form controls; nothing is persisted and no figure is prefilled.
 * Results focus moves to the results region so keyboard and screen
 * reader users land on the outcome of a run.
 */
export function mountResearchScreeningWorkspace(root, { fetchImpl, ownHoldings, now } = {}) {
    // The live mount checks ages and future-dated holdings against
    // today unless the caller pins `now` (tests do). An invalid
    // pinned `now` is passed through so the adapter flags it.
    const effectiveNow = now === undefined ? new Date().toISOString() : now;
    root.classList.add('research-screening-workspace');
    root.replaceChildren();
    // No injected style element: the shell content-security policy
    // (style-src 'self', no unsafe-inline) blocks dynamically
    // inserted style blocks, so the scoped rules live in the shell
    // stylesheet, mirroring RESEARCH_SCREENING_WORKSPACE_CSS and
    // pinned by test. Recorded mount defect, WP30-05B-3.

    root.append(element('h2', null, RESEARCH_SCREENING_COPY.heading));
    root.append(element('p', 'rs-note', RESEARCH_SCREENING_COPY.emptyState));
    root.append(element('p', 'rs-note', RESEARCH_SCREENING_COPY.callerData));
    root.append(element('p', 'rs-note', RESEARCH_SCREENING_COPY.missingNote));
    root.append(element('p', 'rs-note', RESEARCH_SCREENING_COPY.batchHonesty));
    root.append(element('p', 'rs-note', RESEARCH_SCREENING_COPY.notRecommendation));
    root.append(element('p', 'rs-note', RESEARCH_SCREENING_COPY.sessionCriteria));

    const unsupported = element('fieldset');
    unsupported.append(element('legend', null, 'Criteria that are unavailable'));
    for (const entry of RESEARCH_SCREENING_UNSUPPORTED) {
        unsupported.append(element('p', 'rs-note', `${entry.label}: ${entry.reason}`));
    }
    root.append(unsupported);

    const setFieldset = element('fieldset');
    setFieldset.append(element('legend', null, 'Your criteria set'));
    const setGrid = element('div', 'rs-grid');
    const setIdInput = textInput('Your name for this criteria set');
    const setVersionInput = textInput('Your version number, e.g. 1');
    setVersionInput.inputMode = 'numeric';
    setGrid.append(
        labelledInput('Criteria set name', setIdInput),
        labelledInput('Criteria set version (yours)', setVersionInput),
    );
    setFieldset.append(setGrid);
    const criteriaList = element('div');
    setFieldset.append(criteriaList);
    const addCriterionButton = element('button', null, 'Add criterion');
    addCriterionButton.type = 'button';
    setFieldset.append(addCriterionButton);
    root.append(setFieldset);

    function addCriterionRow() {
        const row = element('div', 'rs-grid');
        row.dataset.criterionRow = 'true';
        const idInput = textInput('Your id for this criterion');
        idInput.dataset.field = 'id';
        const metric = metricSelect();
        metric.dataset.field = 'metric';
        const operator = element('select');
        operator.dataset.field = 'operator';
        for (const [value, label] of [
            ['', 'Choose at least / at most'],
            ['at-least', 'At least'],
            ['at-most', 'At most'],
        ]) {
            const option = element('option', null, label);
            option.value = value;
            operator.append(option);
        }
        const threshold = textInput('Your threshold, e.g. 0.15 for 15%');
        threshold.dataset.field = 'threshold';
        threshold.inputMode = 'decimal';
        const remove = element('button', null, 'Remove criterion');
        remove.type = 'button';
        remove.addEventListener('click', () => row.remove());
        row.append(
            labelledInput('Criterion id', idInput),
            labelledInput('Metric', metric),
            labelledInput('Operator', operator),
            labelledInput('Threshold (metric units)', threshold),
            remove,
        );
        criteriaList.append(row);
    }
    addCriterionButton.addEventListener('click', addCriterionRow);
    addCriterionRow();

    let dataSourceSelect = null;
    let ownPanel = null;
    if (Array.isArray(ownHoldings)) {
        const sourceFieldset = element('fieldset');
        sourceFieldset.append(element('legend', null, 'Data source'));
        dataSourceSelect = element('select');
        for (const [value, label] of [
            ['caller-supplied', 'Caller-supplied figures'],
            ['own-recorded', 'Own recorded holdings'],
        ]) {
            const option = element('option', null, label);
            option.value = value;
            dataSourceSelect.append(option);
        }
        sourceFieldset.append(labelledInput('Data source', dataSourceSelect));
        sourceFieldset.append(element('p', 'rs-note', RESEARCH_SCREENING_COPY.ownData));
        sourceFieldset.append(element('p', 'rs-note', RESEARCH_SCREENING_COPY.ownDataMissing));
        root.append(sourceFieldset);

        ownPanel = element('fieldset');
        ownPanel.append(element('legend', null, 'Your recorded holdings'));
        const adapted = adaptOwnRecordedHoldings(ownHoldings, { now: effectiveNow });
        if (ownHoldings.length === 0) {
            ownPanel.append(
                element(
                    'p',
                    'rs-note',
                    'Cannot compute — no recorded holdings were supplied, so there is ' +
                        'nothing to screen. Missing recorded holdings are not zero.',
                ),
            );
        } else if (!adapted.ok) {
            const list = element('ul', 'rs-error');
            for (const error of adapted.errors) list.append(element('li', null, error));
            ownPanel.append(list);
        } else {
            const wrap = element('div', 'rs-table-wrap');
            const table = element('table');
            const head = element('tr');
            for (const heading of [
                'Recorded holding',
                'Member',
                'Ownership basis',
                'Asset class',
                'Recorded value',
                'Basis',
                'Source',
                'As of',
                'Statement metrics',
            ]) {
                head.append(element('th', null, heading));
            }
            table.append(head);
            for (const row of adapted.rows) {
                const tr = element('tr');
                tr.append(
                    element(
                        'td',
                        null,
                        row.name ? `${row.name} (${row.instrumentId})` : row.instrumentId,
                    ),
                );
                tr.append(element('td', null, row.memberId));
                tr.append(element('td', null, row.ownershipBasis));
                tr.append(element('td', null, row.assetClass ?? 'Not recorded'));
                tr.append(element('td', null, row.recordedValueText));
                tr.append(element('td', null, row.basisLabel));
                tr.append(element('td', null, row.valuationSource));
                tr.append(
                    element(
                        'td',
                        null,
                        row.ageDays === null
                            ? row.asOf
                            : `${row.asOf} (${String(row.ageDays)} days before today)`,
                    ),
                );
                tr.append(element('td', null, 'Not recorded — missing, not zero, not a fail'));
                table.append(tr);
            }
            wrap.append(table);
            ownPanel.append(wrap);
        }
        ownPanel.hidden = true;
        root.append(ownPanel);
    }

    const instrumentsFieldset = element('fieldset');
    instrumentsFieldset.append(element('legend', null, 'Instruments and your figures'));
    const instrumentsList = element('div');
    instrumentsFieldset.append(instrumentsList);
    const addInstrumentButton = element('button', null, 'Add instrument');
    addInstrumentButton.type = 'button';
    instrumentsFieldset.append(addInstrumentButton);
    root.append(instrumentsFieldset);

    function addInstrumentCard() {
        const card = element('fieldset');
        card.dataset.instrumentCard = 'true';
        card.append(element('legend', null, 'Instrument'));
        const grid = element('div', 'rs-grid');
        const fields = {};
        const definitions = [
            ['instrumentId', 'Instrument id (yours)', 'text'],
            ['name', 'Instrument name (optional)', 'text'],
            ['asOf', 'As-of date and time', 'datetime-local'],
            ['sourceName', 'Source name for these figures', 'text'],
            ['sourceTimestamp', 'Source date and time', 'datetime-local'],
            ['sourceReference', 'Source reference (optional)', 'text'],
        ];
        for (const [field, label, type] of definitions) {
            const input = element('input');
            input.type = type;
            input.dataset.field = field;
            fields[field] = input;
            grid.append(labelledInput(label, input));
        }
        card.append(grid);
        const financialGrid = element('div', 'rs-grid');
        for (const definition of RESEARCH_SCREENING_FINANCIAL_FIELDS) {
            const input =
                definition.kind === 'series' ? element('textarea') : textInput('Blank = missing');
            if (definition.kind !== 'series') input.inputMode = 'decimal';
            input.dataset.financial = definition.id;
            financialGrid.append(labelledInput(definition.label, input));
        }
        card.append(financialGrid);
        const overrides = element('div');
        card.append(
            element(
                'p',
                'rs-note',
                'Optional per-metric source override, for a figure dated differently ' +
                    'from the rest (for example a price). Metrics without an override use the source above.',
            ),
        );
        card.append(overrides);
        const addOverride = element('button', null, 'Add per-metric source override');
        addOverride.type = 'button';
        addOverride.addEventListener('click', () => {
            const row = element('div', 'rs-grid');
            row.dataset.overrideRow = 'true';
            const metric = metricSelect();
            metric.dataset.field = 'metric';
            row.append(labelledInput('Metric', metric));
            for (const [field, label, type] of [
                ['sourceName', 'Override source name', 'text'],
                ['sourceTimestamp', 'Override source date and time', 'datetime-local'],
                ['sourceReference', 'Override source reference (optional)', 'text'],
            ]) {
                const input = element('input');
                input.type = type;
                input.dataset.field = field;
                row.append(labelledInput(label, input));
            }
            const remove = element('button', null, 'Remove override');
            remove.type = 'button';
            remove.addEventListener('click', () => row.remove());
            row.append(remove);
            overrides.append(row);
        });
        card.append(addOverride);
        const removeInstrument = element('button', null, 'Remove instrument');
        removeInstrument.type = 'button';
        removeInstrument.addEventListener('click', () => card.remove());
        card.append(removeInstrument);
        instrumentsList.append(card);
    }
    addInstrumentButton.addEventListener('click', addInstrumentCard);
    addInstrumentCard();
    const runButton = element('button', null, 'Explain screen');
    runButton.type = 'button';
    const status = element('p', 'rs-note');
    status.setAttribute('aria-live', 'polite');
    const results = element('section');
    results.tabIndex = -1;
    results.setAttribute('aria-label', 'Screening results');
    root.append(runButton, status, results);

    // Switching the data source invalidates any earlier run: results
    // and status from the other mode must never sit beside this
    // mode's inputs as if they described them. The generation guard
    // also stops an in-flight run from repainting stale results
    // after a switch.
    let runGeneration = 0;
    if (dataSourceSelect !== null && ownPanel !== null) {
        dataSourceSelect.addEventListener('change', () => {
            const own = dataSourceSelect.value === 'own-recorded';
            ownPanel.hidden = !own;
            instrumentsFieldset.hidden = own;
            runGeneration += 1;
            results.replaceChildren();
            status.textContent = '';
        });
    }

    function readForm() {
        const criteria = [...criteriaList.querySelectorAll('[data-criterion-row]')].map((row) => ({
            id: row.querySelector('[data-field="id"]').value,
            metric: row.querySelector('[data-field="metric"]').value,
            operator: row.querySelector('[data-field="operator"]').value,
            threshold: row.querySelector('[data-field="threshold"]').value,
        }));
        const instruments = [...instrumentsList.querySelectorAll('[data-instrument-card]')].map(
            (card) => {
                const value = (field) => card.querySelector(`[data-field="${field}"]`).value;
                const financials = {};
                for (const input of card.querySelectorAll('[data-financial]')) {
                    financials[input.dataset.financial] = input.value;
                }
                const metricSources = [...card.querySelectorAll('[data-override-row]')].map(
                    (row) => ({
                        metric: row.querySelector('[data-field="metric"]').value,
                        sourceName: row.querySelector('[data-field="sourceName"]').value,
                        sourceTimestamp: row.querySelector('[data-field="sourceTimestamp"]').value,
                        sourceReference: row.querySelector('[data-field="sourceReference"]').value,
                    }),
                );
                return {
                    instrumentId: value('instrumentId'),
                    name: value('name'),
                    asOf: value('asOf'),
                    sourceName: value('sourceName'),
                    sourceTimestamp: value('sourceTimestamp'),
                    sourceReference: value('sourceReference'),
                    financials,
                    metricSources,
                };
            },
        );
        return {
            criteriaSetId: setIdInput.value,
            criteriaVersion: setVersionInput.value,
            criteria,
            instruments,
        };
    }

    function renderResults(views) {
        results.replaceChildren();
        results.append(element('h3', null, 'Results, in the order you entered them'));
        results.append(element('p', 'rs-note', RESEARCH_SCREENING_COPY.notRecommendation));
        for (const view of views) {
            const section = element('section');
            const title = view.name ? `${view.name} (${view.instrumentId})` : view.instrumentId;
            section.append(element('h4', null, title));
            section.append(
                element(
                    'p',
                    null,
                    `${view.outcomeLabel} · criteria set "${view.criteriaSetId}" ` +
                        `version ${String(view.criteriaVersion)} · as of ${view.asOf} · ` +
                        `${String(view.counts.pass)} pass, ${String(view.counts.fail)} fail, ` +
                        `${String(view.counts.missing)} missing of ${String(view.counts.total)}`,
                ),
            );
            const wrap = element('div', 'rs-table-wrap');
            const table = element('table');
            const head = element('tr');
            for (const heading of [
                'Criterion',
                'Status',
                'Actual',
                'Your criterion',
                'Missing inputs',
                'Source',
                'Explanation',
            ]) {
                head.append(element('th', null, heading));
            }
            table.append(head);
            for (const row of view.rows) {
                const tr = element('tr');
                tr.append(element('td', null, `${row.label} (${row.criterionId})`));
                const statusCell = element('td');
                statusCell.append(
                    element('span', `rs-status rs-status-${row.status}`, row.statusLabel),
                );
                tr.append(statusCell);
                tr.append(element('td', null, row.actualText));
                tr.append(element('td', null, `${row.operatorText} ${row.thresholdText}`));
                tr.append(
                    element(
                        'td',
                        null,
                        row.missingInputs.length > 0
                            ? row.missingInputs.join(', ')
                            : 'None missing',
                    ),
                );
                tr.append(element('td', null, row.sourceText));
                tr.append(element('td', null, row.explanation));
                table.append(tr);
            }
            wrap.append(table);
            section.append(wrap);
            const limitations = element('ul');
            for (const limitation of view.limitations) {
                limitations.append(element('li', null, limitation));
            }
            section.append(element('p', null, 'Limitations'), limitations);
            results.append(section);
        }
        results.focus();
    }

    runButton.addEventListener('click', async () => {
        const generation = runGeneration;
        const built =
            dataSourceSelect?.value === 'own-recorded'
                ? buildOwnDataScreenRequest(readForm(), ownHoldings, { now: effectiveNow })
                : buildResearchScreenRequest(readForm());
        if (!built.ok) {
            results.replaceChildren();
            const list = element('ul', 'rs-error');
            for (const error of built.errors) list.append(element('li', null, error));
            results.append(element('h3', null, 'Not sent — fix these first'), list);
            status.textContent = 'Nothing was sent; the problems above name what is missing.';
            results.focus();
            return;
        }
        runButton.disabled = true;
        status.textContent = 'Explaining your screen against your criteria…';
        try {
            const views = await runResearchScreen(built.body, fetchImpl);
            if (generation !== runGeneration) return;
            renderResults(views);
            status.textContent = 'Screen explained. Nothing was saved.';
        } catch (error) {
            if (generation !== runGeneration) return;
            results.replaceChildren();
            results.append(
                element('h3', null, 'Batch refused'),
                element('p', 'rs-error', error.message),
            );
            status.textContent = 'The batch was refused; no partial results were produced.';
            results.focus();
        } finally {
            runButton.disabled = false;
        }
    });

    return {
        readForm,
        readDataSource: () => dataSourceSelect?.value ?? 'caller-supplied',
    };
}

if (typeof document !== 'undefined') {
    const host = document.querySelector('[data-research-screening-workspace]');
    if (host) mountResearchScreeningWorkspace(host);
}
