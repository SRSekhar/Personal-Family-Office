import {
    canonicalSectorIdentity,
    resolveInstrumentClassification,
    type InstrumentAssetClass,
    type InstrumentCapBand,
    type ClassificationDimension,
    type InstrumentClassification,
    type ResolvedInstrumentClassification,
} from '@pfo/models';

/**
 * Feed instrument classifications into risk/exposure analysis
 * (Mission 11, workstream R).
 *
 * The Mission 10 risk summary (`summarizePortfolioRisk`) accepts
 * caller-supplied `bucket` / `sector` / `capBand` per holding and
 * treats absence as unclassified. This adapter is the caller: it maps
 * a resolved classification onto that contract shape structurally
 * (no import of the risk module, so either side can land first) and
 * applies classifications to holdings without overwriting values a
 * caller already supplied — conflicts are reported, never resolved
 * silently, and instruments with no classification stay unclassified.
 */

export type RiskClassificationBucket = 'equity' | 'debt' | 'real-estate' | 'cash' | 'other';

export interface RiskHoldingClassification {
    readonly bucket?: RiskClassificationBucket;
    readonly sector?: string;
    readonly capBand?: InstrumentCapBand;
}

/**
 * Asset-class → risk-bucket mapping. Commodity, crypto and
 * alternative holdings are disclosed in the risk summary's `other`
 * bucket; the classification master keeps the finer class, so no
 * information is lost at the source.
 */
export const ASSET_CLASS_TO_RISK_BUCKET: Readonly<Record<InstrumentAssetClass, RiskClassificationBucket>> = {
    equity: 'equity',
    debt: 'debt',
    'real-estate': 'real-estate',
    cash: 'cash',
    commodity: 'other',
    crypto: 'other',
    alternative: 'other',
    other: 'other',
};

/** Map one resolved classification onto the risk-holding contract fields. */
export function toRiskHoldingClassification(
    resolved: ResolvedInstrumentClassification,
): RiskHoldingClassification {
    return {
        ...(resolved.assetClass ? { bucket: ASSET_CLASS_TO_RISK_BUCKET[resolved.assetClass.value] } : {}),
        ...(resolved.sector ? { sector: resolved.sector.value } : {}),
        // Cap band is only meaningful for equity in the risk summary;
        // the master already refuses cap bands on non-equity records,
        // but a per-dimension resolution can pair an older cap band
        // with a newer non-equity asset class — disclose by omission
        // here and surface it via missingDimensions/conflict reporting
        // at the call site rather than feeding a misleading band.
        ...(resolved.capBand && (resolved.assetClass === undefined || resolved.assetClass.value === 'equity')
            ? { capBand: resolved.capBand.value }
            : {}),
    };
}

export interface ClassifiableRiskHolding extends RiskHoldingClassification {
    readonly instrumentId: string;
}

export interface ClassificationConflict {
    readonly instrumentId: string;
    readonly field: 'bucket' | 'sector' | 'capBand';
    readonly holdingValue: string;
    readonly classificationValue: string;
}

export interface ClassifiedRiskHoldings<T extends ClassifiableRiskHolding> {
    readonly holdings: readonly T[];
    /** Caller-supplied values that disagree with the classification master (kept, reported). */
    readonly conflicts: readonly ClassificationConflict[];
    /** Instruments whose resolved classification supplied no risk fields at all. */
    readonly unclassifiedInstrumentIds: readonly string[];
    /** Resolved classification per instrument, for provenance display next to figures. */
    readonly resolvedByInstrumentId: ReadonlyMap<string, ResolvedInstrumentClassification>;
}

/**
 * Apply the classification master to risk holdings as of a date.
 * Only absent fields are filled; existing caller values win and any
 * disagreement is reported as a conflict.
 */
export function applyInstrumentClassificationsToRiskHoldings<T extends ClassifiableRiskHolding>(
    holdings: readonly T[],
    classifications: readonly InstrumentClassification[],
    asOf: string,
    options: { readonly recordedAtCutoff?: string } = {},
): ClassifiedRiskHoldings<T> {
    const conflicts: ClassificationConflict[] = [];
    const unclassifiedInstrumentIds: string[] = [];
    const resolvedByInstrumentId = new Map<string, ResolvedInstrumentClassification>();
    const result = holdings.map((holding) => {
        const resolved = resolveInstrumentClassification(classifications, holding.instrumentId, asOf, options);
        resolvedByInstrumentId.set(holding.instrumentId, resolved);
        const mapped = toRiskHoldingClassification(resolved);
        if (mapped.bucket === undefined && mapped.sector === undefined && mapped.capBand === undefined) {
            unclassifiedInstrumentIds.push(holding.instrumentId);
            return holding;
        }
        const filled: Record<string, unknown> = { ...(holding as Record<string, unknown>) };
        for (const field of ['bucket', 'sector', 'capBand'] as const) {
            const classificationValue = mapped[field];
            if (classificationValue === undefined) {continue;}
            const holdingValue = holding[field];
            if (holdingValue === undefined) {
                filled[field] = classificationValue;
            } else if (field === 'sector'
                // Sector comparison is canonical (WP30-02): spelling
                // variants of one sector are not a conflict, and the
                // caller's recorded label is kept exactly as supplied.
                ? canonicalSectorIdentity(holdingValue) !== canonicalSectorIdentity(classificationValue)
                : holdingValue !== classificationValue) {
                conflicts.push({ instrumentId: holding.instrumentId, field, holdingValue, classificationValue });
            }
        }
        return filled as T;
    });
    return { holdings: result, conflicts, unclassifiedInstrumentIds, resolvedByInstrumentId };
}

export interface ClassificationCoverageHolding {
    readonly instrumentId: string;
    /** Valued amount in minor units; null/undefined = unvalued (counted, never valued). */
    readonly valueMinorUnits?: number | null;
}

export interface DimensionCoverage {
    readonly dimension: ClassificationDimension;
    readonly classifiedValueMinorUnits: number;
    readonly unclassifiedValueMinorUnits: number;
    /** Classified value whose latest effective record is older than the stale threshold. */
    readonly staleValueMinorUnits: number;
    readonly classifiedShare: number | null;
    readonly unclassifiedInstrumentIds: readonly string[];
    readonly staleInstrumentIds: readonly string[];
}

export interface ClassificationCoverage {
    readonly asOf: string;
    readonly staleAfterDays: number;
    readonly valuedTotalMinorUnits: number;
    readonly unvaluedInstrumentIds: readonly string[];
    readonly dimensions: readonly DimensionCoverage[];
}

const COVERAGE_DIMENSIONS: readonly ClassificationDimension[] = [
    'assetClass', 'sector', 'capBand', 'fundCategory', 'geography',
];

/**
 * Coverage/staleness of the classification master over valued
 * holdings, per dimension. Unclassified value is reported as
 * unclassified — never redistributed over classified buckets — and
 * a dimension value effective longer ago than `staleAfterDays`
 * (default 365) is labelled stale so consumers can warn instead of
 * presenting an old classification as current fact.
 */
export function summarizeClassificationCoverage(
    holdings: readonly ClassificationCoverageHolding[],
    classifications: readonly InstrumentClassification[],
    asOf: string,
    options: { readonly staleAfterDays?: number; readonly recordedAtCutoff?: string } = {},
): ClassificationCoverage {
    const staleAfterDays = options.staleAfterDays ?? 365;
    if (!Number.isSafeInteger(staleAfterDays) || staleAfterDays < 0) {
        throw new RangeError('Classification stale threshold must be a non-negative whole number of days.');
    }
    const asOfMs = Date.parse(`${asOf}T00:00:00.000Z`);
    if (!Number.isFinite(asOfMs)) {throw new TypeError('Classification coverage as-of must be YYYY-MM-DD.');}
    const byInstrument = new Map<string, number | null>();
    for (const holding of holdings) {
        const value = holding.valueMinorUnits ?? null;
        if (value !== null && (!Number.isSafeInteger(value) || value < 0)) {
            throw new RangeError('Classification coverage values must be non-negative integer minor units or null.');
        }
        const existing = byInstrument.get(holding.instrumentId);
        byInstrument.set(holding.instrumentId,
            existing === undefined ? value : (existing === null || value === null ? null : existing + value));
    }
    let valuedTotalMinorUnits = 0;
    const unvaluedInstrumentIds: string[] = [];
    for (const [instrumentId, value] of byInstrument) {
        if (value === null) {unvaluedInstrumentIds.push(instrumentId);}
        else {valuedTotalMinorUnits += value;}
    }
    const dimensions = COVERAGE_DIMENSIONS.map((dimension) => {
        let classified = 0; let unclassified = 0; let stale = 0;
        const unclassifiedInstrumentIds: string[] = [];
        const staleInstrumentIds: string[] = [];
        for (const [instrumentId, value] of byInstrument) {
            const resolved = resolveInstrumentClassification(classifications, instrumentId, asOf, options);
            const entry = resolved[dimension];
            if (entry === undefined) {
                unclassifiedInstrumentIds.push(instrumentId);
                if (value !== null) {unclassified += value;}
                continue;
            }
            if (value !== null) {classified += value;}
            const ageDays = (asOfMs - Date.parse(`${entry.effectiveFrom}T00:00:00.000Z`)) / 86_400_000;
            if (ageDays > staleAfterDays) {
                staleInstrumentIds.push(instrumentId);
                if (value !== null) {stale += value;}
            }
        }
        return {
            dimension,
            classifiedValueMinorUnits: classified,
            unclassifiedValueMinorUnits: unclassified,
            staleValueMinorUnits: stale,
            classifiedShare: valuedTotalMinorUnits > 0 ? classified / valuedTotalMinorUnits : null,
            unclassifiedInstrumentIds, staleInstrumentIds,
        };
    });
    return { asOf, staleAfterDays, valuedTotalMinorUnits, unvaluedInstrumentIds, dimensions };
}
