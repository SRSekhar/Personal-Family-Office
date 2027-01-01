/**
 * Instrument classification master — dashboard mirror of
 * packages/models InstrumentClassification (Mission 11, workstream R).
 * Keep the validation/resolution contract identical to the canonical
 * model: effective-dated, provenance-carrying, per-dimension
 * bitemporal resolution, missing dimensions reported never defaulted,
 * nothing inferred from instrument id/name/symbol/type.
 */

export const INSTRUMENT_ASSET_CLASSES = ['equity', 'debt', 'real-estate', 'cash', 'commodity', 'crypto', 'alternative', 'other'];
export const INSTRUMENT_CAP_BANDS = ['large', 'mid', 'small', 'micro'];
export const INSTRUMENT_FUND_CATEGORIES = ['index', 'large-cap', 'mid-cap', 'small-cap', 'flexi-cap', 'multi-cap', 'hybrid', 'debt', 'liquid', 'elss', 'international', 'sectoral', 'other'];
export const INSTRUMENT_GEOGRAPHIES = ['india', 'us', 'developed-ex-us', 'emerging', 'global', 'other'];
export const CLASSIFICATION_PROVENANCES = ['user-entered', 'imported', 'derived'];
export const CLASSIFICATION_DIMENSIONS = ['assetClass', 'sector', 'capBand', 'fundCategory', 'geography'];

const RECORD_KEYS = new Set(['id', 'instrumentId', 'assetClass', 'sector', 'capBand', 'fundCategory', 'geography',
    'provenance', 'sourceName', 'derivationNote', 'evidenceReference', 'effectiveFrom', 'recordedAt']);

function requireText(value, label) {
    if (typeof value !== 'string' || value.trim() === '') throw new TypeError(label + ' must be a non-empty string.');
    return value.trim();
}
function optionalText(value, label) {
    return value === undefined ? undefined : requireText(value, label);
}
function requireEnum(value, allowed, label) {
    if (typeof value !== 'string' || !allowed.includes(value)) {
        throw new RangeError(label + ' must be one of: ' + allowed.join(', ') + '.');
    }
    return value;
}
function optionalEnum(value, allowed, label) {
    return value === undefined ? undefined : requireEnum(value, allowed, label);
}
function requireDate(value, label) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)
        || new Date(value + 'T00:00:00.000Z').toISOString().slice(0, 10) !== value) {
        throw new TypeError(label + ' must be a real YYYY-MM-DD calendar date.');
    }
    return value;
}
function requireTimestamp(value, label) {
    if (typeof value !== 'string' || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) {
        throw new TypeError(label + ' must be a canonical ISO-8601 timestamp.');
    }
    return value;
}

function requireSectorLabel(label) {
    if (typeof label !== 'string' || label.trim() === '') {
        throw new TypeError('Sector must be a non-empty string.');
    }
    return label;
}

/**
 * Canonical sector identity: trimmed, single-spaced and case-folded.
 * Spelling variants of one sector are one sector for classification,
 * grouping and allocation targets (A01-C04-03). The identity is for
 * comparison and grouping only: it is never written back over a
 * recorded label, so historical classification spelling survives
 * validation and persistence exactly as recorded (WP30-02).
 */
export function canonicalSectorIdentity(label) {
    return requireSectorLabel(label).trim().replace(/\s+/gu, ' ').toLowerCase();
}

/**
 * Deterministic display spelling for one sector identity: a
 * mixed-case spelling ('Banking') wins over all-upper/all-lower
 * variants, then lexicographic order — independent of input order.
 * Aggregation/display use only; never persisted back over a label.
 */
export function preferredSectorLabel(a, b) {
    requireSectorLabel(a);
    requireSectorLabel(b);
    const mixed = (label) => /\p{Lu}/u.test(label) && /\p{Ll}/u.test(label);
    if (mixed(a) !== mixed(b)) return mixed(a) ? a : b;
    return a < b ? a : b;
}

export function validateInstrumentClassification(record, { instruments } = {}) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
        throw new TypeError('An instrument classification record is required.');
    }
    for (const key of Object.keys(record)) {
        if (!RECORD_KEYS.has(key)) throw new RangeError('Instrument classification contains an unrecognised key "' + key + '".');
    }
    const id = requireText(record.id, 'Classification ID');
    const instrumentId = requireText(record.instrumentId, 'Classification instrument ID');
    if (instruments !== undefined) {
        if (!Array.isArray(instruments)) throw new TypeError('Investment instruments are required for classification validation.');
        if (!instruments.some((item) => item.id === instrumentId)) {
            throw new RangeError('Classification references unknown instrument "' + instrumentId + '".');
        }
    }
    const assetClass = optionalEnum(record.assetClass, INSTRUMENT_ASSET_CLASSES, 'Asset class');
    // Preserve the recorded sector label exactly (WP30-02): reject
    // non-string/blank input gracefully, keep the 100-character
    // acceptance rule on the trimmed single-spaced form, but never
    // return a rewritten spelling for persistence.
    const sector = record.sector === undefined ? undefined : requireSectorLabel(record.sector);
    if (sector !== undefined && sector.trim().replace(/\s+/gu, ' ').length > 100) {
        throw new RangeError('Sector must be at most 100 characters.');
    }
    if (sector !== undefined && sector.length > 256) {
        throw new RangeError('Sector must be at most 256 characters as recorded.');
    }
    const capBand = optionalEnum(record.capBand, INSTRUMENT_CAP_BANDS, 'Cap band');
    const fundCategory = optionalEnum(record.fundCategory, INSTRUMENT_FUND_CATEGORIES, 'Fund category');
    const geography = optionalEnum(record.geography, INSTRUMENT_GEOGRAPHIES, 'Geography');
    if (assetClass === undefined && sector === undefined && capBand === undefined
        && fundCategory === undefined && geography === undefined) {
        throw new RangeError('A classification record must carry at least one dimension value.');
    }
    if (capBand !== undefined && assetClass !== undefined && assetClass !== 'equity') {
        throw new RangeError('A market-cap band applies only to equity classifications.');
    }
    if (fundCategory !== undefined && assetClass !== undefined
        && !['equity', 'debt', 'cash', 'alternative', 'other'].includes(assetClass)) {
        throw new RangeError('A fund category does not apply to a ' + assetClass + ' classification.');
    }
    const provenance = requireEnum(record.provenance, CLASSIFICATION_PROVENANCES, 'Classification provenance');
    const sourceName = optionalText(record.sourceName, 'Classification source name');
    const derivationNote = optionalText(record.derivationNote, 'Classification derivation note');
    if (provenance === 'imported' && sourceName === undefined) {
        throw new RangeError('An imported classification must name its source.');
    }
    if (provenance === 'derived' && derivationNote === undefined) {
        throw new RangeError('A derived classification must disclose its derivation rule.');
    }
    const evidenceReference = optionalText(record.evidenceReference, 'Classification evidence reference');
    const effectiveFrom = requireDate(record.effectiveFrom, 'Classification effective date');
    const recordedAt = requireTimestamp(record.recordedAt, 'Classification recorded-at timestamp');
    return {
        id, instrumentId, provenance, effectiveFrom, recordedAt,
        ...(assetClass === undefined ? {} : { assetClass }),
        ...(sector === undefined ? {} : { sector }),
        ...(capBand === undefined ? {} : { capBand }),
        ...(fundCategory === undefined ? {} : { fundCategory }),
        ...(geography === undefined ? {} : { geography }),
        ...(sourceName === undefined ? {} : { sourceName }),
        ...(derivationNote === undefined ? {} : { derivationNote }),
        ...(evidenceReference === undefined ? {} : { evidenceReference })
    };
}

export function validateInstrumentClassifications(classifications, context = {}) {
    if (!Array.isArray(classifications)) throw new TypeError('Instrument classifications must be an array.');
    const validated = classifications.map((item) => validateInstrumentClassification(item, context));
    const ids = new Set();
    const snapshots = new Set();
    for (const item of validated) {
        if (ids.has(item.id)) throw new RangeError('Classification IDs must be unique.');
        ids.add(item.id);
        const snapshot = item.instrumentId + '|' + item.effectiveFrom + '|' + item.recordedAt;
        if (snapshots.has(snapshot)) {
            throw new RangeError('Duplicate classification snapshot for instrument "' + item.instrumentId
                + '" effective ' + item.effectiveFrom + ' recorded ' + item.recordedAt + '.');
        }
        snapshots.add(snapshot);
    }
    // Sector spelling variants are deliberately NOT canonicalised
    // here (WP30-02): each record keeps its recorded label exactly,
    // including the missing-sector marker, so validation can never
    // silently relabel history before persistence. Grouping,
    // concentration and target matching compare by
    // canonicalSectorIdentity and pick a display spelling only at
    // aggregation time.
    return validated;
}

/** Per-dimension bitemporal resolution; missing dimensions are named, never defaulted. */
export function resolveInstrumentClassification(classifications, instrumentId, asOf, { recordedAtCutoff } = {}) {
    requireDate(asOf, 'Classification as-of date');
    const cutoff = recordedAtCutoff === undefined
        ? undefined : requireTimestamp(recordedAtCutoff, 'Classification recorded-at cutoff');
    const applicable = classifications
        .filter((item) => item.instrumentId === instrumentId
            && item.effectiveFrom <= asOf
            && (cutoff === undefined || item.recordedAt <= cutoff))
        .sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom)
            || a.recordedAt.localeCompare(b.recordedAt)
            || a.id.localeCompare(b.id));
    const resolved = {};
    for (const record of applicable) {
        for (const dimension of CLASSIFICATION_DIMENSIONS) {
            if (record[dimension] === undefined) continue;
            // Resolve the missing-sector marker without reviving an older label
            // or modifying the recorded classification history.
            if (dimension === 'sector' && canonicalSectorIdentity(record.sector) === 'unclassified') {
                delete resolved.sector;
                continue;
            }
            resolved[dimension] = {
                value: record[dimension],
                provenance: record.provenance,
                ...(record.sourceName === undefined ? {} : { sourceName: record.sourceName }),
                ...(record.derivationNote === undefined ? {} : { derivationNote: record.derivationNote }),
                effectiveFrom: record.effectiveFrom,
                recordedAt: record.recordedAt,
                classificationId: record.id
            };
        }
    }
    return {
        instrumentId, asOf, ...resolved,
        missingDimensions: CLASSIFICATION_DIMENSIONS.filter((dimension) => resolved[dimension] === undefined)
    };
}

/** Build one validated record per listed instrument; never widens beyond the list. */
export function buildBulkInstrumentClassifications(assignment, context = {}) {
    if (!assignment || !Array.isArray(assignment.instrumentIds) || assignment.instrumentIds.length === 0) {
        throw new RangeError('Bulk classification requires at least one instrument.');
    }
    const seen = new Set();
    const records = assignment.instrumentIds.map((instrumentId) => {
        const id = requireText(instrumentId, 'Bulk classification instrument ID');
        if (seen.has(id)) throw new RangeError('Bulk classification lists instrument "' + id + '" more than once.');
        seen.add(id);
        return validateInstrumentClassification({
            id: assignment.idFor ? assignment.idFor(id) : 'classification-' + id + '-' + assignment.effectiveFrom,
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
            recordedAt: assignment.recordedAt
        }, context);
    });
    return validateInstrumentClassifications(records, context);
}

const ASSET_CLASS_TO_RISK_BUCKET = {
    equity: 'equity', debt: 'debt', 'real-estate': 'real-estate', cash: 'cash',
    commodity: 'other', crypto: 'other', alternative: 'other', other: 'other'
};

/**
 * Map a resolved classification onto the Mission 10 risk-summary
 * holding contract ({ bucket, sector, capBand }); absent dimensions
 * stay absent so the holding remains honestly unclassified.
 */
export function toRiskHoldingClassification(resolved) {
    return {
        ...(resolved.assetClass ? { bucket: ASSET_CLASS_TO_RISK_BUCKET[resolved.assetClass.value] } : {}),
        ...(resolved.sector ? { sector: resolved.sector.value } : {}),
        ...(resolved.capBand && (resolved.assetClass === undefined || resolved.assetClass.value === 'equity')
            ? { capBand: resolved.capBand.value } : {})
    };
}

/**
 * Coverage/staleness per dimension over valued holdings (mirror of
 * analytics summarizeClassificationCoverage). Unclassified value is
 * reported, never redistributed; values effective longer ago than
 * staleAfterDays (default 365) are labelled stale.
 */
export function summarizeClassificationCoverage(holdings, classifications, asOf, { staleAfterDays = 365, recordedAtCutoff } = {}) {
    if (!Number.isSafeInteger(staleAfterDays) || staleAfterDays < 0) {
        throw new RangeError('Classification stale threshold must be a non-negative whole number of days.');
    }
    requireDate(asOf, 'Classification coverage as-of date');
    const asOfMs = Date.parse(asOf + 'T00:00:00.000Z');
    const byInstrument = new Map();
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
    const unvaluedInstrumentIds = [];
    for (const [instrumentId, value] of byInstrument) {
        if (value === null) unvaluedInstrumentIds.push(instrumentId);
        else valuedTotalMinorUnits += value;
    }
    const dimensions = CLASSIFICATION_DIMENSIONS.map((dimension) => {
        let classified = 0, unclassified = 0, stale = 0;
        const unclassifiedInstrumentIds = [], staleInstrumentIds = [];
        for (const [instrumentId, value] of byInstrument) {
            const entry = resolveInstrumentClassification(classifications, instrumentId, asOf, { recordedAtCutoff })[dimension];
            if (entry === undefined) {
                unclassifiedInstrumentIds.push(instrumentId);
                if (value !== null) unclassified += value;
                continue;
            }
            if (value !== null) classified += value;
            if ((asOfMs - Date.parse(entry.effectiveFrom + 'T00:00:00.000Z')) / 86400000 > staleAfterDays) {
                staleInstrumentIds.push(instrumentId);
                if (value !== null) stale += value;
            }
        }
        return { dimension, classifiedValueMinorUnits: classified, unclassifiedValueMinorUnits: unclassified,
            staleValueMinorUnits: stale,
            classifiedShare: valuedTotalMinorUnits > 0 ? classified / valuedTotalMinorUnits : null,
            unclassifiedInstrumentIds, staleInstrumentIds };
    });
    return { asOf, staleAfterDays, valuedTotalMinorUnits, unvaluedInstrumentIds, dimensions };
}
