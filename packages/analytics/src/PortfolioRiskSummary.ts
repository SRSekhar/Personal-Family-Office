import { analyzeDiversification } from './DiversificationAnalysis.js';
import { analyzeReturnSeries } from './RiskAnalysis.js';

/**
 * Mission 10 Workstream E — portfolio risk & concentration summary.
 *
 * One explainable summary over caller-supplied holdings. Asset class,
 * sector and market-cap band are caller-supplied only; nothing is
 * inferred from an instrument id, name or type. Holdings without a
 * supplied classification are reported as unclassified / without-sector
 * / without-cap-band, never silently bucketed. Sector exposure fails
 * closed on unclassified value: if any valued holding with value > 0
 * has no caller-supplied sector (and is not explicitly marked
 * sectorNotApplicable by the caller), sector rows and sector warnings
 * are suppressed with a reason naming the unclassified value — shares
 * over the classified subset alone would overstate every sector. Valuations carry an
 * explicit status; unavailable values are excluded from every weight
 * and named, stale/estimated shares are disclosed next to the figures
 * they affect. Thresholds are configurable; the defaults below are
 * illustrative guardrails, not investment advice. Drawdown/volatility
 * reuse the canonical return-series engine and are unavailable (with a
 * reason) when dated history is insufficient. Money is integer minor
 * units (paise for INR); weights are decimal fractions.
 */

export type RiskAssetBucket = 'equity' | 'debt' | 'real-estate' | 'cash' | 'other' | 'unclassified';
export type RiskCapBand = 'large' | 'mid' | 'small' | 'micro';
export type RiskInstrumentKind = 'stock' | 'fund' | 'other';
export type RiskValuationStatus = 'verified' | 'estimated' | 'stale' | 'unavailable';

export interface PortfolioRiskHolding {
    readonly instrumentId: string;
    readonly label: string;
    readonly kind: RiskInstrumentKind;
    /** Caller-supplied bucket; absent means unclassified. */
    readonly bucket?: Exclude<RiskAssetBucket, 'unclassified'>;
    /** Caller-supplied sector; absent means sector-unclassified (see sectorNotApplicable). */
    readonly sector?: string;
    /**
     * Caller explicitly states sector does not apply to this holding
     * (e.g. cash, a government security the caller does not sector).
     * Never inferred from bucket/kind: absent sector without this flag
     * is unclassified and suppresses sector exposure (fail closed).
     * Must not be combined with a supplied sector.
     */
    readonly sectorNotApplicable?: boolean;
    /** Caller-supplied market-cap band; absent means unknown, never inferred. */
    readonly capBand?: RiskCapBand;
    /** Integer minor units; null only when valuationStatus is 'unavailable'. */
    readonly valueMinorUnits: number | null;
    readonly valuationStatus: RiskValuationStatus;
    /** For consolidated instruments, stale and manual amounts can overlap. */
    readonly valuationQuality?: {
        readonly staleMinorUnits: number;
        readonly estimatedMinorUnits: number;
    };
    /** Explicit availability overrides the cash default, including false for locked cash. */
    readonly liquid?: boolean;
}

export interface PortfolioRiskThresholds {
    /** Warn when one stock exceeds this share of valued holdings. Default 0.10. */
    readonly singleStockShare?: number;
    /** Warn when one fund exceeds this share. Default 0.25. */
    readonly singleFundShare?: number;
    /** Warn when one sector exceeds this share of sector-classified value (only when sector exposure is available). Default 0.30. */
    readonly sectorShare?: number;
    /** Warn when small+micro cap exceeds this share of cap-classified equity. Default 0.20. */
    readonly smallMicroCapShare?: number;
    /** Warn when equity exceeds this share of valued holdings. Default 0.90. */
    readonly equityShare?: number;
    /** Warn when liquid cover is below this many months of expenses. Default 3. */
    readonly emergencyFundMonths?: number;
}

export const DEFAULT_PORTFOLIO_RISK_THRESHOLDS: Required<PortfolioRiskThresholds> = {
    singleStockShare: 0.1,
    singleFundShare: 0.25,
    sectorShare: 0.3,
    smallMicroCapShare: 0.2,
    equityShare: 0.9,
    emergencyFundMonths: 3,
};

export interface PortfolioRiskInput {
    readonly holdings: readonly PortfolioRiskHolding[];
    readonly thresholds?: PortfolioRiskThresholds;
    /**
     * Whether cash/liquid balances are recorded among `holdings`.
     * Default true (the caller supplies complete holdings, so no
     * liquid holding means a recorded zero). Set false when the
     * holdings source cannot carry cash (e.g. open positions only):
     * liquidity and emergency cover are then unavailable, never a
     * fabricated ₹0 with a false emergency-fund warning.
     */
    readonly liquidityRecorded?: boolean;
    /** Monthly household expenses, integer minor units; absent → emergency cover unavailable. */
    readonly monthlyExpensesMinorUnits?: number;
    /**
     * Dated total portfolio values for drawdown/volatility;
     * absent/short → unavailable with reason. Each entry after the
     * first must carry `netExternalFlowMinorUnits`: net external
     * flow (contributions positive, withdrawals negative) after the
     * previous entry and on or before this one. Period returns are
     * flow-adjusted, (value - flow) / previousValue - 1 (flow at
     * period end, as in consolidated TWR), so a contribution or
     * withdrawal is never read as market gain/loss. An entry
     * without its flow makes the history unavailable — raw values
     * alone cannot separate market movement from money moved, and
     * no figure is formed from contaminated returns. Supply an
     * explicit 0 for a flow-free period. Dates must be valid
     * YYYY-MM-DD, strictly increasing, at the regular spacing
     * `historyPeriodsPerYear` describes.
     */
    readonly valueHistory?: ReadonlyArray<{
        readonly date: string;
        readonly valueMinorUnits: number;
        readonly netExternalFlowMinorUnits?: number;
    }>;
    /** Periods per year for volatility annualisation. Default 12 (monthly history). */
    readonly historyPeriodsPerYear?: number;
}

export interface RiskExposureRow {
    /** Identity key: instrumentId for instrument rows, bucket/sector/cap band otherwise. */
    readonly key: string;
    /** Display label when it differs from the key (instrument rows); same-name instruments stay distinct rows. */
    readonly label?: string;
    readonly valueMinorUnits: number;
    readonly share: number;
}

export interface PortfolioRiskWarning {
    readonly code:
        | 'single-stock'
        | 'single-fund'
        | 'sector'
        | 'small-micro-cap'
        | 'equity-share'
        | 'emergency-fund';
    readonly subject: string;
    readonly actual: number;
    readonly threshold: number;
    readonly explanation: string;
}

export interface PortfolioRiskSummary {
    readonly valuedTotalMinorUnits: number;
    readonly holdingCount: number;
    readonly unavailableCount: number;
    readonly unavailableLabels: readonly string[];
    /** Share of valued total whose valuation is stale / estimated. */
    readonly staleShare: number;
    readonly estimatedShare: number;
    readonly distribution: readonly RiskExposureRow[];
    readonly instrumentExposure: readonly RiskExposureRow[];
    /**
     * Sector rows over sector-classified value. Empty when sector
     * exposure is unavailable (fail closed on unclassified value, or
     * nothing classified); see sectorExposureUnavailableReason.
     */
    readonly sectorExposure: readonly RiskExposureRow[];
    readonly sectorExposureUnavailableReason: string | null;
    readonly sectorClassifiedValueMinorUnits: number;
    /** Valued minor units with no sector and not marked sectorNotApplicable. */
    readonly valueWithoutSectorMinorUnits: number;
    /** Labels of valued holdings blocking sector exposure (unclassified, value > 0). */
    readonly unclassifiedSectorLabels: readonly string[];
    /** sectorClassified / valued total; null when valued total is zero. */
    readonly sectorCoverageShare: number | null;
    readonly capExposure: readonly RiskExposureRow[];
    readonly valueWithoutCapBandMinorUnits: number;
    readonly concentrationIndex: number | null;
    readonly effectiveInstrumentCount: number | null;
    /** Liquid total; null when cash/liquid balances are not recorded (liquidityRecorded: false), not zero. */
    readonly liquidMinorUnits: number | null;
    /** Months of expenses covered by liquid holdings; null when expenses or liquidity not supplied. */
    readonly emergencyCoverMonths: number | null;
    readonly emergencyCoverUnavailableReason: string | null;
    readonly maximumDrawdown: number | null;
    readonly annualizedVolatility: number | null;
    readonly historyUnavailableReason: string | null;
    /** Flow-adjusted history drill-down behind drawdown/volatility; empty when unavailable. */
    readonly historySeries: ReadonlyArray<{
        date: string;
        valueMinorUnits: number;
        netExternalFlowMinorUnits: number;
        periodReturn: number;
        wealthIndex: number;
        drawdown: number;
    }>;
    readonly maximumDrawdownPeakDate: string | null;
    readonly maximumDrawdownTroughDate: string | null;
    readonly maximumDrawdownRecoveryDate: string | null;
    readonly warnings: readonly PortfolioRiskWarning[];
    readonly thresholds: Required<PortfolioRiskThresholds>;
    readonly notes: readonly string[];
}

const BUCKETS: readonly RiskAssetBucket[] = [
    'equity',
    'debt',
    'real-estate',
    'cash',
    'other',
    'unclassified',
];

function requireSectorLabel(label: unknown): string {
    if (typeof label !== 'string' || label.trim() === '') {
        throw new TypeError('Sector must be a non-empty string.');
    }
    return label;
}

/**
 * Use one identity for sector comparisons/grouping only; the
 * supplied label itself is never rewritten (WP30-02).
 */
export function sectorIdentity(label: string): string {
    return requireSectorLabel(label).trim().replace(/\s+/gu, ' ').toLowerCase();
}

/**
 * Deterministic display spelling for one sector identity: a
 * mixed-case spelling ('Banking') wins over all-upper/all-lower
 * variants, then lexicographic order — independent of input order.
 * Aggregation/display use only; never persisted back over a label.
 */
export function preferredSectorLabel(a: string, b: string): string {
    requireSectorLabel(a);
    requireSectorLabel(b);
    const mixed = (label: string): boolean =>
        /\p{Lu}/u.test(label) && /\p{Ll}/u.test(label);
    if (mixed(a) !== mixed(b)) {return mixed(a) ? a : b;}
    return a < b ? a : b;
}

export function summarizePortfolioRisk(input: PortfolioRiskInput): PortfolioRiskSummary {
    if (!Array.isArray(input.holdings)) {
        throw new TypeError('Holdings are required.');
    }
    const thresholds = { ...DEFAULT_PORTFOLIO_RISK_THRESHOLDS, ...(input.thresholds ?? {}) };
    for (const [key, value] of Object.entries(thresholds)) {
        if (!Number.isFinite(value) || value < 0) {
            throw new RangeError(`Threshold ${key} must be finite and non-negative.`);
        }
    }
    const seen = new Set<string>();
    let total = 0,
        stale = 0,
        estimated = 0,
        liquid = 0;
    const unavailableLabels: string[] = [];
    const byBucket = new Map<string, number>();
    // Keyed by instrumentId, never label: two distinct funds that
    // share a display name are two exposures, and the HHI must not
    // merge them into one 100% position.
    const byInstrument = new Map<string, { label: string; valueMinorUnits: number }>();
    const sectorLabels = new Map<string, string>();
    const bySector = new Map<string, number>(),
        byCap = new Map<string, number>();
    let withoutSector = 0,
        sectorClassified = 0,
        withoutCap = 0,
        capClassified = 0,
        smallMicro = 0;
    const unclassifiedSectorLabels: string[] = [];
    const warnings: PortfolioRiskWarning[] = [];
    const valued: PortfolioRiskHolding[] = [];

    for (const h of input.holdings as readonly PortfolioRiskHolding[]) {
        if (typeof h.instrumentId !== 'string' || h.instrumentId.trim() === '') {
            throw new TypeError('Every holding needs an instrument id.');
        }
        if (seen.has(h.instrumentId)) {
            throw new RangeError(
                `Duplicate holding "${h.instrumentId}"; consolidate before summarising.`,
            );
        }
        seen.add(h.instrumentId);
        if (h.valuationStatus === 'unavailable') {
            if (h.valueMinorUnits !== null) {
                throw new RangeError(
                    `Holding "${h.instrumentId}" is unavailable but carries a value.`,
                );
            }
            if (h.valuationQuality !== undefined) {
                throw new RangeError('Unavailable holdings cannot carry valuation quality amounts.');
            }
            unavailableLabels.push(h.label);
            continue;
        }
        if (!Number.isSafeInteger(h.valueMinorUnits) || (h.valueMinorUnits as number) < 0) {
            throw new RangeError(
                `Holding "${h.instrumentId}" value must be non-negative integer minor units.`,
            );
        }
        const v = h.valueMinorUnits as number;
        valued.push(h);
        total += v;
        const quality = h.valuationQuality;
        if (quality !== undefined) {
            for (const amount of [quality.staleMinorUnits, quality.estimatedMinorUnits]) {
                if (!Number.isSafeInteger(amount) || amount < 0 || amount > v) {
                    throw new RangeError('Valuation quality amounts must be whole minor units within the holding value.');
                }
            }
            // The label describes the worst positive-value slice. Manual valuations
            // can also be stale, so the two amounts need not sum to the holding.
            const status = quality.staleMinorUnits > 0 ? 'stale'
                : quality.estimatedMinorUnits > 0 ? 'estimated' : 'verified';
            if (v > 0 && h.valuationStatus !== status) {
                throw new RangeError('Valuation status disagrees with the supplied quality amounts.');
            }
        }
        stale += quality?.staleMinorUnits ?? (h.valuationStatus === 'stale' ? v : 0);
        estimated += quality?.estimatedMinorUnits ?? (h.valuationStatus === 'estimated' ? v : 0);
        if (h.liquid === true || (h.liquid === undefined && h.bucket === 'cash')) {
            liquid += v;
        }
        const bucket = h.bucket ?? 'unclassified';
        byBucket.set(bucket, (byBucket.get(bucket) ?? 0) + v);
        const instrumentRow = byInstrument.get(h.instrumentId);
        if (instrumentRow) {
            instrumentRow.valueMinorUnits += v;
        } else {
            byInstrument.set(h.instrumentId, { label: h.label, valueMinorUnits: v });
        }
        if (h.sector !== undefined && (typeof h.sector !== 'string' || h.sector.trim() === '')) {
            throw new TypeError(
                `Holding "${h.instrumentId}" sector must be a non-empty string when supplied.`,
            );
        }
        if (h.sector && h.sectorNotApplicable === true) {
            throw new RangeError(
                `Holding "${h.instrumentId}" supplies both a sector and sectorNotApplicable; the classification is ambiguous.`,
            );
        }
        if (h.sector && sectorIdentity(h.sector) !== 'unclassified') {
            const label = h.sector.trim().replace(/\s+/gu, ' ');
            const key = sectorIdentity(label);
            const prior = sectorLabels.get(key);
            sectorLabels.set(key, prior === undefined ? label : preferredSectorLabel(prior, label));
            bySector.set(key, (bySector.get(key) ?? 0) + v);
            sectorClassified += v;
        } else if (h.sectorNotApplicable !== true) {
            withoutSector += v;
            // A zero-value unclassified holding distorts no share, so
            // only value-bearing unclassified holdings block exposure.
            if (v > 0) {
                unclassifiedSectorLabels.push(h.label);
            }
        }
        if (h.bucket === 'equity') {
            if (h.capBand) {
                byCap.set(h.capBand, (byCap.get(h.capBand) ?? 0) + v);
                capClassified += v;
                if (h.capBand === 'small' || h.capBand === 'micro') {
                    smallMicro += v;
                }
            } else {
                withoutCap += v;
            }
        }
    }

    const share = (v: number): number => (total > 0 ? v / total : 0);
    const rows = (m: Map<string, number>, denom: number): RiskExposureRow[] =>
        [...m.entries()]
            .map(([key, valueMinorUnits]) => ({
                key,
                valueMinorUnits,
                share: denom > 0 ? valueMinorUnits / denom : 0,
            }))
            .sort((a, b) => b.valueMinorUnits - a.valueMinorUnits || a.key.localeCompare(b.key));

    const distribution = BUCKETS.flatMap((b) => {
        const v = byBucket.get(b);
        return v === undefined ? [] : [{ key: b, valueMinorUnits: v, share: share(v) }];
    });
    const instrumentExposure: RiskExposureRow[] = [...byInstrument.entries()]
        .map(([key, row]): RiskExposureRow => ({
            key,
            label: row.label,
            valueMinorUnits: row.valueMinorUnits,
            share: share(row.valueMinorUnits),
        }))
        .sort(
            (a, b) =>
                b.valueMinorUnits - a.valueMinorUnits ||
                (a.label ?? a.key).localeCompare(b.label ?? b.key) ||
                a.key.localeCompare(b.key),
        );
    // Fail closed: any value-bearing unclassified holding suppresses
    // sector exposure entirely. Classified-subset shares would read
    // as portfolio shares and overstate concentration (or hide it).
    let sectorExposureUnavailableReason: string | null = null;
    if (unclassifiedSectorLabels.length > 0) {
        sectorExposureUnavailableReason =
            `Sector exposure unavailable: ${String(withoutSector)} minor units across ` +
            `${String(unclassifiedSectorLabels.length)} holding(s) (${unclassifiedSectorLabels.join(', ')}) ` +
            'have no caller-supplied sector and are not marked sector-not-applicable. ' +
            'Sector shares over the classified subset alone would overstate every sector, ' +
            'so no sector figure or warning is formed; classify the holding(s) or mark ' +
            'sector not applicable explicitly. Nothing is inferred.';
    } else if (sectorClassified === 0) {
        sectorExposureUnavailableReason =
            'Sector exposure unavailable: no valued holding carries a caller-supplied sector.';
    }
    const sectorExposure =
        sectorExposureUnavailableReason === null
            ? rows(bySector, sectorClassified).map((row) => ({
                  ...row,
                  key: sectorLabels.get(row.key) ?? row.key,
              }))
            : [];
    const capExposure = rows(byCap, capClassified);

    // Concentration via the canonical diversification engine.
    let concentrationIndex: number | null = null,
        effectiveInstrumentCount: number | null = null;
    if (total > 0 && instrumentExposure.length > 0) {
        const d = analyzeDiversification({
            currency: 'INR',
            totalValue: { amount: total, currency: 'INR' },
            allocations: instrumentExposure.map((r) => ({
                category: r.key,
                value: { amount: r.valueMinorUnits, currency: 'INR' },
                weight: r.share,
            })),
        } as unknown as Parameters<typeof analyzeDiversification>[0]); // structural Money shape; analyzeDiversification validates it
        concentrationIndex = d.concentrationIndex;
        effectiveInstrumentCount = d.effectiveCategoryCount;
    }

    const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;
    for (const h of valued) {
        const s = share(h.valueMinorUnits as number);
        // Subject is the instrumentId so same-name instruments do not
        // share each other's warnings; the label stays in the text.
        if (h.kind === 'stock' && s > thresholds.singleStockShare) {
            warnings.push({
                code: 'single-stock',
                subject: h.instrumentId,
                actual: s,
                threshold: thresholds.singleStockShare,
                explanation: `${h.label} is ${pct(s)} of valued holdings, above the ${pct(thresholds.singleStockShare)} single-stock guardrail.`,
            });
        }
        if (h.kind === 'fund' && s > thresholds.singleFundShare) {
            warnings.push({
                code: 'single-fund',
                subject: h.instrumentId,
                actual: s,
                threshold: thresholds.singleFundShare,
                explanation: `${h.label} is ${pct(s)} of valued holdings, above the ${pct(thresholds.singleFundShare)} single-fund guardrail.`,
            });
        }
    }
    for (const r of sectorExposure) {
        if (r.share > thresholds.sectorShare) {
            warnings.push({
                code: 'sector',
                subject: r.key,
                actual: r.share,
                threshold: thresholds.sectorShare,
                explanation: `${r.key} sector is ${pct(r.share)} of sector-classified value, above the ${pct(thresholds.sectorShare)} guardrail.`,
            });
        }
    }
    if (capClassified > 0 && smallMicro / capClassified > thresholds.smallMicroCapShare) {
        warnings.push({
            code: 'small-micro-cap',
            subject: 'small+micro cap',
            actual: smallMicro / capClassified,
            threshold: thresholds.smallMicroCapShare,
            explanation: `Small/micro-cap is ${pct(smallMicro / capClassified)} of cap-classified equity, above the ${pct(thresholds.smallMicroCapShare)} guardrail.`,
        });
    }
    const equityShare = share(byBucket.get('equity') ?? 0);
    if (total > 0 && equityShare > thresholds.equityShare) {
        warnings.push({
            code: 'equity-share',
            subject: 'equity',
            actual: equityShare,
            threshold: thresholds.equityShare,
            explanation: `Equity is ${pct(equityShare)} of valued holdings, above the ${pct(thresholds.equityShare)} guardrail.`,
        });
    }

    let emergencyCoverMonths: number | null = null,
        emergencyCoverUnavailableReason: string | null = null;
    const liquidityRecorded = input.liquidityRecorded !== false;
    if (
        input.monthlyExpensesMinorUnits !== undefined &&
        (!Number.isSafeInteger(input.monthlyExpensesMinorUnits) ||
            input.monthlyExpensesMinorUnits <= 0)
    ) {
        throw new RangeError('Monthly expenses must be positive integer minor units.');
    }
    if (!liquidityRecorded) {
        // Cash is not in the supplied holdings: unavailable, not a
        // recorded zero, and never an emergency-fund warning.
        emergencyCoverUnavailableReason =
            'Cash/liquid balances are not recorded in the supplied holdings; liquidity and emergency-fund cover are unavailable, not zero.';
    } else if (input.monthlyExpensesMinorUnits === undefined) {
        emergencyCoverUnavailableReason =
            'Monthly expenses not supplied; emergency-fund cover cannot be computed.';
    } else {
        emergencyCoverMonths = liquid / input.monthlyExpensesMinorUnits;
        if (emergencyCoverMonths < thresholds.emergencyFundMonths) {
            warnings.push({
                code: 'emergency-fund',
                subject: 'liquid cover',
                actual: emergencyCoverMonths,
                threshold: thresholds.emergencyFundMonths,
                explanation: `Liquid holdings cover ${emergencyCoverMonths.toFixed(1)} months of expenses, below the ${String(thresholds.emergencyFundMonths)}-month guardrail.`,
            });
        }
    }

    let maximumDrawdown: number | null = null,
        annualizedVolatility: number | null = null,
        historyUnavailableReason: string | null = null;
    let historySeries: PortfolioRiskSummary['historySeries'] = [];
    let maximumDrawdownPeakDate: string | null = null,
        maximumDrawdownTroughDate: string | null = null,
        maximumDrawdownRecoveryDate: string | null = null;
    const history = input.valueHistory ?? [];
    if (history.length < 3) {
        historyUnavailableReason = `Drawdown/volatility need at least 3 dated portfolio values; ${String(history.length)} supplied.`;
    } else {
        // Flow-adjusted period returns only. Any defect in the
        // supplied history degrades drawdown/volatility to
        // unavailable with a reason; it never throws away the rest
        // of the summary and never emits a contaminated figure.
        const observations: Array<{ date: string; returnRate: number }> = [];
        const validDate = (date: string): boolean => {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
                return false;
            }
            const parsed = new Date(`${date}T00:00:00.000Z`);
            return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
        };
        for (let i = 0; i < history.length && historyUnavailableReason === null; i++) {
            const entry = history[i] as {
                date: string;
                valueMinorUnits: number;
                netExternalFlowMinorUnits?: number;
            };
            if (!validDate(entry.date)) {
                historyUnavailableReason = `Drawdown/volatility unavailable: history date "${entry.date}" is not a valid YYYY-MM-DD date.`;
            } else if (i > 0 && entry.date <= (history[i - 1] as { date: string }).date) {
                historyUnavailableReason =
                    'Drawdown/volatility unavailable: history dates must be strictly increasing.';
            } else if (!Number.isSafeInteger(entry.valueMinorUnits) || entry.valueMinorUnits < 0) {
                historyUnavailableReason =
                    'Drawdown/volatility unavailable: history values must be non-negative integer minor units.';
            } else if (
                i === 0 &&
                entry.netExternalFlowMinorUnits !== undefined &&
                entry.netExternalFlowMinorUnits !== 0
            ) {
                historyUnavailableReason =
                    'Drawdown/volatility unavailable: the first history entry has no preceding period, so its net external flow cannot be placed; omit it or start the history earlier.';
            } else if (i > 0) {
                const prev = (history[i - 1] as { valueMinorUnits: number }).valueMinorUnits;
                const flow = entry.netExternalFlowMinorUnits;
                if (flow === undefined) {
                    historyUnavailableReason = `Drawdown/volatility unavailable: the ${entry.date} history entry carries no net external flow, so market movement cannot be separated from contributions/withdrawals. Supply netExternalFlowMinorUnits (0 for a flow-free period).`;
                } else if (!Number.isSafeInteger(flow)) {
                    historyUnavailableReason =
                        'Drawdown/volatility unavailable: net external flows must be integer minor units.';
                } else if (prev <= 0) {
                    historyUnavailableReason =
                        'Drawdown/volatility unavailable: a history value is zero, so no period return can be formed from it.';
                } else if (entry.valueMinorUnits - flow < 0) {
                    historyUnavailableReason =
                        'Drawdown/volatility unavailable: a history entry implies a negative pre-flow portfolio value (a period return below -100%), so the values or flows are inconsistent.';
                } else {
                    observations.push({
                        date: entry.date,
                        returnRate: (entry.valueMinorUnits - flow) / prev - 1,
                    });
                }
            }
        }
        if (historyUnavailableReason === null) {
            const risk = analyzeReturnSeries({
                observations,
                periodsPerYear: input.historyPeriodsPerYear ?? 12,
            });
            maximumDrawdown = risk.maximumDrawdown;
            annualizedVolatility = risk.annualizedVolatility;
            maximumDrawdownPeakDate = risk.maximumDrawdownPeakDate;
            maximumDrawdownTroughDate = risk.maximumDrawdownTroughDate;
            maximumDrawdownRecoveryDate = risk.maximumDrawdownRecoveryDate;
            historySeries = risk.series.map((point, index) => {
                const entry = history[index + 1] as {
                    valueMinorUnits: number;
                    netExternalFlowMinorUnits?: number;
                };
                return {
                    date: point.date,
                    valueMinorUnits: entry.valueMinorUnits,
                    netExternalFlowMinorUnits: entry.netExternalFlowMinorUnits ?? 0,
                    periodReturn: point.returnRate,
                    wealthIndex: point.wealthIndex,
                    drawdown: point.drawdown,
                };
            });
            if (annualizedVolatility === null) {
                historyUnavailableReason = 'Volatility needs at least 2 return observations.';
            }
        }
    }

    return {
        valuedTotalMinorUnits: total,
        holdingCount: input.holdings.length,
        unavailableCount: unavailableLabels.length,
        unavailableLabels,
        staleShare: share(stale),
        estimatedShare: share(estimated),
        distribution,
        instrumentExposure,
        sectorExposure,
        sectorExposureUnavailableReason,
        sectorClassifiedValueMinorUnits: sectorClassified,
        valueWithoutSectorMinorUnits: withoutSector,
        unclassifiedSectorLabels,
        sectorCoverageShare: total > 0 ? sectorClassified / total : null,
        capExposure,
        valueWithoutCapBandMinorUnits: withoutCap,
        concentrationIndex,
        effectiveInstrumentCount,
        liquidMinorUnits: liquidityRecorded ? liquid : null,
        emergencyCoverMonths,
        emergencyCoverUnavailableReason,
        maximumDrawdown,
        annualizedVolatility,
        historyUnavailableReason,
        historySeries,
        maximumDrawdownPeakDate,
        maximumDrawdownTroughDate,
        maximumDrawdownRecoveryDate,
        warnings,
        thresholds,
        notes: [
            'Asset class, sector and cap band are caller-supplied only; unclassified value is shown, never inferred.',
            'Sector exposure fails closed: value-bearing holdings without a sector (and not explicitly sector-not-applicable) suppress sector rows and warnings with a reason, rather than reporting classified-subset shares.',
            'Unavailable valuations are excluded from all weights and named; stale and estimated shares can overlap for stale manual valuations.',
            'Thresholds are configurable guardrails, not investment advice. Drawdown/volatility describe supplied history only, from flow-adjusted period returns (net external flow removed at period end); history without per-period flows is unavailable, never read raw.',
        ],
    };
}
