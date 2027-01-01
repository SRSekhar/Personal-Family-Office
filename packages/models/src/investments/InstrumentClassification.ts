/**
 * Instrument classification master (Mission 11, workstream R).
 *
 * Single-value classification dimensions for ledger instruments —
 * asset class, sector, market-cap band, fund category and geography —
 * recorded as immutable, effective-dated, provenance-carrying records.
 * This complements (does not replace) the weighted look-through
 * exposure classifications: a fund's sector look-through remains an
 * allocation snapshot, while this master records what the instrument
 * itself is classified as, so risk/exposure analysis can consume
 * sector/cap/asset-class without inferring anything from an
 * instrument id, name, symbol or type.
 *
 * Nothing here infers a classification. Every dimension value comes
 * from a record whose provenance is user-entered, imported (named
 * source required) or derived (derivation note required, so a
 * derivation rule is always disclosed next to the value it produced).
 * Resolution is bitemporal and per-dimension: for an as-of date (and
 * optional recorded-at cutoff) each dimension takes the value from
 * the latest effective record that carries it; dimensions with no
 * applicable record are reported missing, never defaulted.
 */

export type InstrumentAssetClass =
    | 'equity' | 'debt' | 'real-estate' | 'cash'
    | 'commodity' | 'crypto' | 'alternative' | 'other';
export type InstrumentCapBand = 'large' | 'mid' | 'small' | 'micro';
export type InstrumentFundCategory =
    | 'index' | 'large-cap' | 'mid-cap' | 'small-cap' | 'flexi-cap' | 'multi-cap'
    | 'hybrid' | 'debt' | 'liquid' | 'elss' | 'international' | 'sectoral' | 'other';
export type InstrumentGeography = 'india' | 'us' | 'developed-ex-us' | 'emerging' | 'global' | 'other';
export type ClassificationProvenance = 'user-entered' | 'imported' | 'derived';
export type ClassificationDimension = 'assetClass' | 'sector' | 'capBand' | 'fundCategory' | 'geography';

export const INSTRUMENT_ASSET_CLASSES: readonly InstrumentAssetClass[] = [
    'equity', 'debt', 'real-estate', 'cash', 'commodity', 'crypto', 'alternative', 'other',
];
export const INSTRUMENT_CAP_BANDS: readonly InstrumentCapBand[] = ['large', 'mid', 'small', 'micro'];
export const INSTRUMENT_FUND_CATEGORIES: readonly InstrumentFundCategory[] = [
    'index', 'large-cap', 'mid-cap', 'small-cap', 'flexi-cap', 'multi-cap',
    'hybrid', 'debt', 'liquid', 'elss', 'international', 'sectoral', 'other',
];
export const INSTRUMENT_GEOGRAPHIES: readonly InstrumentGeography[] = [
    'india', 'us', 'developed-ex-us', 'emerging', 'global', 'other',
];
export const CLASSIFICATION_PROVENANCES: readonly ClassificationProvenance[] = ['user-entered', 'imported', 'derived'];
export const CLASSIFICATION_DIMENSIONS: readonly ClassificationDimension[] = [
    'assetClass', 'sector', 'capBand', 'fundCategory', 'geography',
];

export interface InstrumentClassification {
    readonly id: string;
    readonly instrumentId: string;
    readonly assetClass?: InstrumentAssetClass;
    /**
     * Free-text sector label, preserved exactly as recorded; no
     * taxonomy is invented and validation never rewrites the
     * historical spelling. Sector identity is case-folded (see
     * canonicalSectorIdentity) for comparison and grouping only:
     * spelling variants of one sector are one sector everywhere,
     * never separate exposures, but each record keeps its own label.
     */
    readonly sector?: string;
    readonly capBand?: InstrumentCapBand;
    readonly fundCategory?: InstrumentFundCategory;
    readonly geography?: InstrumentGeography;
    readonly provenance: ClassificationProvenance;
    /** Required for imported/derived provenance; optional label for user-entered. */
    readonly sourceName?: string;
    /** Required for derived provenance: the rule that produced these values. */
    readonly derivationNote?: string;
    readonly evidenceReference?: string;
    /** First date (YYYY-MM-DD) this classification applies to. */
    readonly effectiveFrom: string;
    /** Canonical ISO-8601 timestamp the record was recorded (bitemporal axis). */
    readonly recordedAt: string;
}

export interface ClassifiedDimension<T> {
    readonly value: T;
    readonly provenance: ClassificationProvenance;
    readonly sourceName?: string;
    readonly derivationNote?: string;
    readonly effectiveFrom: string;
    readonly recordedAt: string;
    readonly classificationId: string;
}

export interface ResolvedInstrumentClassification {
    readonly instrumentId: string;
    readonly asOf: string;
    readonly assetClass?: ClassifiedDimension<InstrumentAssetClass>;
    readonly sector?: ClassifiedDimension<string>;
    readonly capBand?: ClassifiedDimension<InstrumentCapBand>;
    readonly fundCategory?: ClassifiedDimension<InstrumentFundCategory>;
    readonly geography?: ClassifiedDimension<InstrumentGeography>;
    /** Dimensions with no applicable record — explicitly missing, never defaulted. */
    readonly missingDimensions: readonly ClassificationDimension[];
}

const RECORD_KEYS = new Set([
    'id', 'instrumentId', 'assetClass', 'sector', 'capBand', 'fundCategory', 'geography',
    'provenance', 'sourceName', 'derivationNote', 'evidenceReference', 'effectiveFrom', 'recordedAt',
]);

function requireText(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.trim() === '') {
        throw new TypeError(`${label} must be a non-empty string.`);
    }
    return value.trim();
}

function optionalText(value: unknown, label: string): string | undefined {
    return value === undefined ? undefined : requireText(value, label);
}

function requireEnum<T extends string>(value: unknown, allowed: readonly T[], label: string): T {
    if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
        throw new RangeError(`${label} must be one of: ${allowed.join(', ')}.`);
    }
    return value as T;
}

function optionalEnum<T extends string>(value: unknown, allowed: readonly T[], label: string): T | undefined {
    return value === undefined ? undefined : requireEnum(value, allowed, label);
}

export function requireClassificationDate(value: unknown, label: string): string {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)
        || new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) !== value) {
        throw new TypeError(`${label} must be a real YYYY-MM-DD calendar date.`);
    }
    return value;
}

function requireTimestamp(value: unknown, label: string): string {
    if (typeof value !== 'string' || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) {
        throw new TypeError(`${label} must be a canonical ISO-8601 timestamp.`);
    }
    return value;
}

function requireSectorLabel(label: unknown): string {
    if (typeof label !== 'string' || label.trim() === '') {
        throw new TypeError('Sector must be a non-empty string.');
    }
    return label;
}

/**
 * Canonical sector identity: trimmed, single-spaced and case-folded.
 * 'Banking', ' banking ' and 'BANKING' are the same sector for
 * classification, grouping and allocation targets, so a
 * capitalisation difference can never split concentration or evade
 * a guardrail/target (A01-C04-03). The identity is for comparison
 * and grouping only: it is never written back over a recorded
 * label, so historical classification spelling survives validation
 * and persistence exactly as recorded (WP30-02).
 */
export function canonicalSectorIdentity(label: string): string {
    return requireSectorLabel(label).trim().replace(/\s+/gu, ' ').toLowerCase();
}

/**
 * Deterministic display spelling for one sector identity: a
 * mixed-case spelling ('Banking') wins over all-upper/all-lower
 * variants, then lexicographic order — independent of input order.
 * Aggregation/display use only; the chosen spelling is never
 * persisted back over any recorded label.
 */
export function preferredSectorLabel(a: string, b: string): string {
    requireSectorLabel(a);
    requireSectorLabel(b);
    const mixed = (label: string): boolean =>
        /\p{Lu}/u.test(label) && /\p{Ll}/u.test(label);
    if (mixed(a) !== mixed(b)) {return mixed(a) ? a : b;}
    return a < b ? a : b;
}

/**
 * Validate one classification record. When `instrumentIds` is given,
 * the record must reference a known instrument. Unknown keys are
 * refused so a newer record shape is never silently truncated.
 */
export function validateInstrumentClassification(
    value: unknown,
    options: { readonly instrumentIds?: ReadonlySet<string> } = {},
): InstrumentClassification {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new TypeError('An instrument classification record is required.');
    }
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record)) {
        if (!RECORD_KEYS.has(key)) {throw new RangeError(`Instrument classification contains an unrecognised key "${key}".`);}
    }
    const id = requireText(record['id'], 'Classification ID');
    const instrumentId = requireText(record['instrumentId'], 'Classification instrument ID');
    if (options.instrumentIds && !options.instrumentIds.has(instrumentId)) {
        throw new RangeError(`Classification references unknown instrument "${instrumentId}".`);
    }
    const assetClass = optionalEnum(record['assetClass'], INSTRUMENT_ASSET_CLASSES, 'Asset class');
    // Preserve the recorded sector label exactly (WP30-02): reject
    // non-string/blank input gracefully, and keep the historical
    // 100-character acceptance rule on the trimmed, single-spaced
    // form, but never return a rewritten spelling for persistence.
    const sector = record['sector'] === undefined ? undefined : requireSectorLabel(record['sector']);
    if (sector !== undefined
        && sector.trim().replace(/\s+/gu, ' ').length > 100) {
        throw new RangeError('Sector must be at most 100 characters.');
    }
    // Raw recorded label is also bounded (review fix): preserving
    // history does not require unbounded whitespace padding.
    if (sector !== undefined && sector.length > 256) {
        throw new RangeError('Sector must be at most 256 characters as recorded.');
    }
    const capBand = optionalEnum(record['capBand'], INSTRUMENT_CAP_BANDS, 'Cap band');
    const fundCategory = optionalEnum(record['fundCategory'], INSTRUMENT_FUND_CATEGORIES, 'Fund category');
    const geography = optionalEnum(record['geography'], INSTRUMENT_GEOGRAPHIES, 'Geography');
    if (assetClass === undefined && sector === undefined && capBand === undefined
        && fundCategory === undefined && geography === undefined) {
        throw new RangeError('A classification record must carry at least one dimension value.');
    }
    // Cross-dimension consistency: refuse combinations that would
    // mislead downstream exposure rather than guessing which is wrong.
    if (capBand !== undefined && assetClass !== undefined && assetClass !== 'equity') {
        throw new RangeError('A market-cap band applies only to equity classifications.');
    }
    if (fundCategory !== undefined && assetClass !== undefined
        && !['equity', 'debt', 'cash', 'alternative', 'other'].includes(assetClass)) {
        throw new RangeError(`A fund category does not apply to a ${assetClass} classification.`);
    }
    const provenance = requireEnum(record['provenance'], CLASSIFICATION_PROVENANCES, 'Classification provenance');
    const sourceName = optionalText(record['sourceName'], 'Classification source name');
    const derivationNote = optionalText(record['derivationNote'], 'Classification derivation note');
    if (provenance === 'imported' && sourceName === undefined) {
        throw new RangeError('An imported classification must name its source.');
    }
    if (provenance === 'derived' && derivationNote === undefined) {
        throw new RangeError('A derived classification must disclose its derivation rule.');
    }
    const evidenceReference = optionalText(record['evidenceReference'], 'Classification evidence reference');
    const effectiveFrom = requireClassificationDate(record['effectiveFrom'], 'Classification effective date');
    const recordedAt = requireTimestamp(record['recordedAt'], 'Classification recorded-at timestamp');
    return {
        id, instrumentId, provenance, effectiveFrom, recordedAt,
        ...(assetClass === undefined ? {} : { assetClass }),
        ...(sector === undefined ? {} : { sector }),
        ...(capBand === undefined ? {} : { capBand }),
        ...(fundCategory === undefined ? {} : { fundCategory }),
        ...(geography === undefined ? {} : { geography }),
        ...(sourceName === undefined ? {} : { sourceName }),
        ...(derivationNote === undefined ? {} : { derivationNote }),
        ...(evidenceReference === undefined ? {} : { evidenceReference }),
    };
}

/** Validate a whole collection: unique ids, no duplicate bitemporal snapshot per instrument. */
export function validateInstrumentClassifications(
    value: unknown,
    options: { readonly instrumentIds?: ReadonlySet<string> } = {},
): InstrumentClassification[] {
    if (!Array.isArray(value)) {throw new TypeError('Instrument classifications must be an array.');}
    const validated = value.map((item) => validateInstrumentClassification(item, options));
    const ids = new Set<string>();
    const snapshots = new Set<string>();
    for (const item of validated) {
        if (ids.has(item.id)) {throw new RangeError('Classification IDs must be unique.');}
        ids.add(item.id);
        const snapshot = `${item.instrumentId}|${item.effectiveFrom}|${item.recordedAt}`;
        if (snapshots.has(snapshot)) {
            throw new RangeError(`Duplicate classification snapshot for instrument "${item.instrumentId}" effective ${item.effectiveFrom} recorded ${item.recordedAt}.`);
        }
        snapshots.add(snapshot);
    }
    // Sector spelling variants are deliberately NOT canonicalised
    // here (WP30-02): each record keeps its recorded label exactly,
    // including the explicit missing-sector marker, so validation
    // can never silently relabel history before persistence.
    // Grouping, concentration and target matching compare sectors
    // by canonicalSectorIdentity and choose one deterministic
    // display spelling at aggregation time only.
    return validated;
}

/**
 * Resolve the classification of one instrument as of a date.
 * Per dimension, the applicable record is the one with the latest
 * effectiveFrom on/before `asOf` (and recordedAt on/before the
 * optional cutoff, for as-known-then reproducibility), tie-broken by
 * latest recordedAt — so a later-recorded correction supersedes.
 */
export function resolveInstrumentClassification(
    classifications: readonly InstrumentClassification[],
    instrumentId: string,
    asOf: string,
    options: { readonly recordedAtCutoff?: string } = {},
): ResolvedInstrumentClassification {
    requireClassificationDate(asOf, 'Classification as-of date');
    const cutoff = options.recordedAtCutoff === undefined
        ? undefined : requireTimestamp(options.recordedAtCutoff, 'Classification recorded-at cutoff');
    const applicable = classifications
        .filter((item) => item.instrumentId === instrumentId
            && item.effectiveFrom <= asOf
            && (cutoff === undefined || item.recordedAt <= cutoff))
        .sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom)
            || a.recordedAt.localeCompare(b.recordedAt)
            || a.id.localeCompare(b.id));
    const resolved: Record<string, ClassifiedDimension<never>> = {};
    for (const record of applicable) {
        for (const dimension of CLASSIFICATION_DIMENSIONS) {
            const dimensionValue = record[dimension];
            if (dimensionValue === undefined) {continue;}
            // An explicit missing-sector marker supersedes earlier labels at
            // this cutoff. Keep the source record unchanged for historical replay.
            if (dimension === 'sector' && canonicalSectorIdentity(dimensionValue) === 'unclassified') {
                delete resolved['sector'];
                continue;
            }
            resolved[dimension] = {
                value: dimensionValue as never,
                provenance: record['provenance'],
                ...(record['sourceName'] === undefined ? {} : { sourceName: record['sourceName'] }),
                ...(record['derivationNote'] === undefined ? {} : { derivationNote: record['derivationNote'] }),
                effectiveFrom: record['effectiveFrom'],
                recordedAt: record['recordedAt'],
                classificationId: record['id'],
            };
        }
    }
    const missingDimensions = CLASSIFICATION_DIMENSIONS.filter((dimension) => resolved[dimension] === undefined);
    return {
        instrumentId, asOf, missingDimensions,
        ...(resolved['assetClass'] ? { assetClass: resolved['assetClass'] } : {}),
        ...(resolved['sector'] ? { sector: resolved['sector'] } : {}),
        ...(resolved['capBand'] ? { capBand: resolved['capBand'] } : {}),
        ...(resolved['fundCategory'] ? { fundCategory: resolved['fundCategory'] } : {}),
        ...(resolved['geography'] ? { geography: resolved['geography'] } : {}),
    };
}

export interface BulkClassificationAssignment {
    readonly instrumentIds: readonly string[];
    readonly assetClass?: InstrumentAssetClass;
    readonly sector?: string;
    readonly capBand?: InstrumentCapBand;
    readonly fundCategory?: InstrumentFundCategory;
    readonly geography?: InstrumentGeography;
    readonly provenance: ClassificationProvenance;
    readonly sourceName?: string;
    readonly derivationNote?: string;
    readonly evidenceReference?: string;
    readonly effectiveFrom: string;
    readonly recordedAt: string;
    /** Deterministic id factory; defaults to `classification-<instrumentId>-<effectiveFrom>`. */
    readonly idFor?: (instrumentId: string) => string;
}

/**
 * Build one validated record per instrument for a bulk assignment.
 * The same explicit values are applied to each named instrument —
 * bulk assignment never widens to instruments the caller did not list.
 */
export function buildBulkInstrumentClassifications(
    assignment: BulkClassificationAssignment,
    options: { readonly instrumentIds?: ReadonlySet<string> } = {},
): InstrumentClassification[] {
    if (!Array.isArray(assignment.instrumentIds) || assignment.instrumentIds.length === 0) {
        throw new RangeError('Bulk classification requires at least one instrument.');
    }
    const seen = new Set<string>();
    const records = assignment.instrumentIds.map((instrumentId) => {
        const id = requireText(instrumentId, 'Bulk classification instrument ID');
        if (seen.has(id)) {throw new RangeError(`Bulk classification lists instrument "${id}" more than once.`);}
        seen.add(id);
        return validateInstrumentClassification({
            id: assignment.idFor ? assignment.idFor(id) : `classification-${id}-${assignment.effectiveFrom}`,
            instrumentId: id,
            assetClass: assignment.assetClass,
            sector: assignment.sector,
            capBand: assignment.capBand,
            fundCategory: assignment.fundCategory,
            geography: assignment.geography,
            provenance: assignment.provenance,
            sourceName: assignment.sourceName,
            derivationNote: assignment.derivationNote,
            evidenceReference: assignment.evidenceReference,
            effectiveFrom: assignment.effectiveFrom,
            recordedAt: assignment.recordedAt,
        }, options);
    });
    return validateInstrumentClassifications(records, options);
}
