/**
 * Unified provenance / confidence schema for household figures (WP30-08).
 *
 * Before this module, origin labelling was fragmented per subsystem:
 * family-wealth holdings carry a valuation basis (`verified` /
 * `manual-estimate`, see OwnershipBasis), ledger transactions carry a
 * provenance source (`manual` / `import-session` / ...), instrument
 * classifications carry `user-entered` / `imported` / `derived`, and the
 * AI financial-context layer carries evidence kinds (`fact` /
 * `assumption` / `estimate`) with its own source references. None of
 * those vocabularies could describe an arbitrary household figure —
 * a net-worth total, a portfolio summary value, a goal balance — in
 * one place, so a consumer could not tell, uniformly, where a figure
 * came from, when, how much it should be trusted, or how it was
 * calculated.
 *
 * This module is that one canonical record. It deliberately does not
 * replace the subsystem vocabularies (they carry domain meaning the
 * canonical record must not flatten); adapters map them onto the
 * origin channels below, and the mapping is explicit at each adapter.
 *
 * Rules, all fail-closed:
 *
 * - Origin is one of {@link FIGURE_ORIGIN_CHANNELS}. An unknown origin
 *   string is refused, never coerced to a default channel: a figure
 *   whose origin cannot be named must not acquire a plausible label.
 * - Confidence is never invented. It is either explicitly
 *   `{ kind: 'unknown' }`, or `declared` by a caller who must state
 *   the basis for the number. There is no default score, and a
 *   declared score without a basis is refused.
 * - Missing is not zero. A figure is `{ value: number }` or
 *   `{ value: null, unavailableReason }`; `0` is a real, present
 *   value, and a missing figure must say why it is missing. A present
 *   value carrying an unavailable reason (or a missing value without
 *   one) is contradictory and refused.
 * - A `derived` figure must name its calculation path and its input
 *   references, so every derived total can be drilled back to the
 *   records it was computed from. A `verified` figure must name its
 *   evidence; an `external` figure must name where it came from
 *   (`source.locator`); an `estimated` figure must state its basis.
 * - `demo` and `fixture` figures may not carry declared confidence,
 *   and neither may a figure resting on a demo/fixture input:
 *   synthetic data must never be presented as trustworthy, including
 *   laundered through a derived total. Full (10000 bp) declared
 *   confidence is likewise refused when the figure or any input is
 *   `estimated`.
 * - A calculation path must account for its inputs exactly: every
 *   input is consumed exactly once, every non-final step is consumed
 *   exactly once, and the final step is the result. An unconsumed
 *   input or a double-counted reference is refused.
 * - If any input reference has no recorded origin, the record is
 *   marked `inputProvenanceComplete: false` and confidence must be
 *   `unknown` — partial provenance cannot support a confidence claim.
 * - Unknown fields are refused at every level, so a tampered or
 *   future-shaped record is never silently truncated into a valid one.
 *
 * Legacy payloads: figures serialized before this schema existed have
 * no provenance at all. {@link readProvenancedFigure} preserves them
 * exactly — value (including `0` and `null`) untouched — with
 * `provenance: null` / `provenanceStatus: 'not-recorded'`. Absent
 * provenance is reported as not recorded, never guessed; but a record
 * that *claims* `provenanceStatus: 'recorded'` without a provenance
 * record (or vice versa) is tampering and is refused.
 *
 * This module performs no I/O, reads no clock, and transmits nothing:
 * timestamps are caller-supplied canonical ISO-8601 strings.
 */

export const FIGURE_PROVENANCE_SCHEMA_VERSION = 'figure-provenance-v1';

/**
 * Canonical origin channel for a household figure.
 *
 * - `manual` — entered by a person, no external evidence claimed.
 * - `imported` — brought in from a file/session the source names.
 * - `derived` — computed from other figures; calculation path required.
 * - `estimated` — an approximation; basis note required.
 * - `demo` / `fixture` — synthetic data, never a household fact.
 * - `verified` — evidenced by a named source document/record.
 * - `external` — obtained from an outside system; locator required.
 */
export type FigureOriginChannel =
    'manual' | 'imported' | 'derived' | 'estimated' | 'demo' | 'fixture' | 'verified' | 'external';

export const FIGURE_ORIGIN_CHANNELS: readonly FigureOriginChannel[] = [
    'manual',
    'imported',
    'derived',
    'estimated',
    'demo',
    'fixture',
    'verified',
    'external',
];

export const FIGURE_ORIGIN_LABELS: Readonly<Record<FigureOriginChannel, string>> = {
    manual: 'Manual entry',
    imported: 'Imported',
    derived: 'Derived (calculated)',
    estimated: 'Estimate — not a verified figure',
    demo: 'Demo data — not a household figure',
    fixture: 'Test fixture — not a household figure',
    verified: 'Verified against evidence',
    external: 'External source',
};

/** Where a figure came from. `id` names the source; never a credential. */
export interface FigureProvenanceSource {
    readonly id: string;
    readonly label: string;
    /** Pointer into the source (record id, file name, page, endpoint name). */
    readonly locator?: string;
}

/**
 * Confidence in a figure. `unknown` is the honest default and the only
 * value this package ever assigns on a caller's behalf. `declared`
 * exists for a caller who has a stated basis (e.g. a reconciliation
 * coverage ratio); the basis is mandatory so the number is auditable.
 */
export type FigureConfidence =
    | { readonly kind: 'unknown' }
    | {
          readonly kind: 'declared';
          /** Integer basis points, 0–10000 (10000 = full confidence). */
          readonly basisPoints: number;
          /** Why this number; required, never boilerplate-invented here. */
          readonly basis: string;
      };

export const UNKNOWN_FIGURE_CONFIDENCE: FigureConfidence = Object.freeze({ kind: 'unknown' });

/** One step of a derived figure's calculation, referencing its inputs. */
export interface FigureCalculationStep {
    readonly stepId: string;
    readonly label: string;
    /** Ids of {@link FigureInputReference}s (or prior steps) this step consumes. */
    readonly inputRefIds: readonly string[];
}

/**
 * A record a figure was computed from (or otherwise rests on).
 * `origin` is absent when the input's origin was not recorded — that
 * absence is preserved, and it forces `inputProvenanceComplete: false`
 * with unknown confidence on the owning record.
 */
export interface FigureInputReference {
    readonly refId: string;
    /** Role in the figure, e.g. `verified-holding`, `cash`, `liability`. */
    readonly role: string;
    readonly origin?: FigureOriginChannel;
    /** Source label/id for this input when recorded (e.g. a statement name). */
    readonly sourceLabel?: string;
}

export interface FigureProvenance {
    readonly schemaVersion: typeof FIGURE_PROVENANCE_SCHEMA_VERSION;
    readonly origin: FigureOriginChannel;
    readonly source: FigureProvenanceSource;
    /** Canonical ISO-8601 timestamp the figure is as of. */
    readonly asOf: string;
    /** Canonical ISO-8601 timestamp this provenance was recorded. */
    readonly recordedAt: string;
    readonly confidence: FigureConfidence;
    /** Required (non-empty) for `derived`; validated whenever present. */
    readonly calculationPath?: readonly FigureCalculationStep[];
    /** Inputs the figure rests on; required (non-empty) for `derived`. */
    readonly inputs?: readonly FigureInputReference[];
    /** Required for `verified`: the evidence the figure was checked against. */
    readonly evidenceReference?: string;
    /** Required for `estimated`: what the estimate rests on. */
    readonly basisNote?: string;
    /**
     * False when at least one input reference has no recorded origin.
     * Derived by the validator from `inputs`; a supplied value that
     * disagrees with the inputs is refused as tampering.
     */
    readonly inputProvenanceComplete: boolean;
}

export type FigureProvenanceStatus = 'recorded' | 'not-recorded';

/**
 * A household figure with its provenance. `value: null` means missing
 * (with a reason) and is never interchangeable with `value: 0`.
 * `provenance: null` means a legacy figure whose origin was not
 * recorded; it is preserved, not upgraded.
 */
export interface ProvenancedFigure {
    readonly value: number | null;
    readonly unavailableReason: string | null;
    readonly provenance: FigureProvenance | null;
    readonly provenanceStatus: FigureProvenanceStatus;
}

const PROVENANCE_KEYS = new Set([
    'schemaVersion',
    'origin',
    'source',
    'asOf',
    'recordedAt',
    'confidence',
    'calculationPath',
    'inputs',
    'evidenceReference',
    'basisNote',
    'inputProvenanceComplete',
]);
const SOURCE_KEYS = new Set(['id', 'label', 'locator']);
const STEP_KEYS = new Set(['stepId', 'label', 'inputRefIds']);
const INPUT_KEYS = new Set(['refId', 'role', 'origin', 'sourceLabel']);
const FIGURE_KEYS = new Set(['value', 'unavailableReason', 'provenance', 'provenanceStatus']);

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function rejectUnknownKeys(
    record: Record<string, unknown>,
    allowed: ReadonlySet<string>,
    label: string,
): void {
    for (const key of Object.keys(record)) {
        if (!allowed.has(key)) {
            throw new RangeError(
                `${label} has unknown field "${key}"; unknown fields are refused, never dropped.`,
            );
        }
    }
}

function requireText(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.trim() === '') {
        throw new RangeError(`${label} must be a non-empty string.`);
    }
    return value.trim();
}

function optionalText(value: unknown, label: string): string | undefined {
    return value === undefined ? undefined : requireText(value, label);
}

function requireTimestamp(value: unknown, label: string): string {
    if (
        typeof value !== 'string' ||
        !Number.isFinite(Date.parse(value)) ||
        new Date(value).toISOString() !== value
    ) {
        throw new RangeError(`${label} must be a canonical ISO-8601 timestamp.`);
    }
    return value;
}

export function isFigureOriginChannel(value: unknown): value is FigureOriginChannel {
    return (
        typeof value === 'string' && (FIGURE_ORIGIN_CHANNELS as readonly string[]).includes(value)
    );
}

function requireOrigin(value: unknown, label: string): FigureOriginChannel {
    if (!isFigureOriginChannel(value)) {
        throw new RangeError(
            `${label} must be one of: ${FIGURE_ORIGIN_CHANNELS.join(', ')}; ` +
                'an unrecognised origin is refused, never defaulted.',
        );
    }
    return value;
}

function validateConfidence(value: unknown): FigureConfidence {
    if (!isRecord(value)) {
        throw new RangeError(
            'Figure confidence must be an object; use { kind: "unknown" } when no basis exists.',
        );
    }
    if (value['kind'] === 'unknown') {
        rejectUnknownKeys(value, new Set(['kind']), 'Figure confidence');
        return UNKNOWN_FIGURE_CONFIDENCE;
    }
    if (value['kind'] === 'declared') {
        rejectUnknownKeys(value, new Set(['kind', 'basisPoints', 'basis']), 'Figure confidence');
        const basisPoints = value['basisPoints'];
        if (
            typeof basisPoints !== 'number' ||
            !Number.isSafeInteger(basisPoints) ||
            basisPoints < 0 ||
            basisPoints > 10_000
        ) {
            throw new RangeError(
                'Declared figure confidence basisPoints must be an integer from 0 to 10000.',
            );
        }
        return Object.freeze({
            kind: 'declared',
            basisPoints,
            basis: requireText(value['basis'], 'Declared figure confidence basis'),
        });
    }
    throw new RangeError('Figure confidence kind must be "unknown" or "declared".');
}

function validateSource(value: unknown): FigureProvenanceSource {
    if (!isRecord(value)) {
        throw new RangeError(
            'Figure provenance source must be an object naming where the figure came from.',
        );
    }
    rejectUnknownKeys(value, SOURCE_KEYS, 'Figure provenance source');
    const locator = optionalText(value['locator'], 'Figure provenance source locator');
    return Object.freeze({
        id: requireText(value['id'], 'Figure provenance source id'),
        label: requireText(value['label'], 'Figure provenance source label'),
        ...(locator === undefined ? {} : { locator }),
    });
}

function validateInputs(value: unknown): readonly FigureInputReference[] {
    if (!Array.isArray(value)) {
        throw new RangeError('Figure provenance inputs must be an array of input references.');
    }
    const seen = new Set<string>();
    const inputs = value.map((entry, index) => {
        const label = `Figure provenance input ${String(index)}`;
        if (!isRecord(entry)) {
            throw new RangeError(`${label} must be an object.`);
        }
        rejectUnknownKeys(entry, INPUT_KEYS, label);
        const refId = requireText(entry['refId'], `${label} refId`);
        if (seen.has(refId)) {
            throw new RangeError(`Figure provenance input refId "${refId}" is duplicated.`);
        }
        seen.add(refId);
        const origin =
            entry['origin'] === undefined
                ? undefined
                : requireOrigin(entry['origin'], `${label} origin`);
        const sourceLabel = optionalText(entry['sourceLabel'], `${label} sourceLabel`);
        return Object.freeze({
            refId,
            role: requireText(entry['role'], `${label} role`),
            ...(origin === undefined ? {} : { origin }),
            ...(sourceLabel === undefined ? {} : { sourceLabel }),
        });
    });
    return Object.freeze(inputs);
}

function validateCalculationPath(
    value: unknown,
    inputRefIds: ReadonlySet<string>,
): readonly FigureCalculationStep[] {
    if (!Array.isArray(value)) {
        throw new RangeError('Figure provenance calculationPath must be an array of steps.');
    }
    const stepIds = new Set<string>();
    const steps = value.map((entry, index) => {
        const label = `Figure provenance calculation step ${String(index)}`;
        if (!isRecord(entry)) {
            throw new RangeError(`${label} must be an object.`);
        }
        rejectUnknownKeys(entry, STEP_KEYS, label);
        const stepId = requireText(entry['stepId'], `${label} stepId`);
        if (stepIds.has(stepId)) {
            throw new RangeError(`Figure provenance calculation stepId "${stepId}" is duplicated.`);
        }
        if (inputRefIds.has(stepId)) {
            throw new RangeError(
                `Figure provenance calculation stepId "${stepId}" collides with an input refId.`,
            );
        }
        const rawRefs = entry['inputRefIds'];
        if (!Array.isArray(rawRefs) || rawRefs.length === 0) {
            throw new RangeError(`${label} must reference at least one input or prior step.`);
        }
        const refs = rawRefs.map((ref, refIndex) => {
            const refId = requireText(ref, `${label} inputRefIds[${String(refIndex)}]`);
            if (!inputRefIds.has(refId) && !stepIds.has(refId)) {
                throw new RangeError(
                    `${label} references unknown input or prior step "${refId}"; ` +
                        'dangling calculation references are refused.',
                );
            }
            return refId;
        });
        stepIds.add(stepId);
        return Object.freeze({
            stepId,
            label: requireText(entry['label'], `${label} label`),
            inputRefIds: Object.freeze(refs),
        });
    });
    // Exact accounting (review fix): the path must consume every
    // input exactly once and every non-final step exactly once, so
    // the described arithmetic neither omits nor double-counts a
    // component. The final step is the figure itself.
    const consumption = new Map<string, number>();
    for (const step of steps) {
        for (const refId of step.inputRefIds) {
            consumption.set(refId, (consumption.get(refId) ?? 0) + 1);
        }
    }
    for (const refId of inputRefIds) {
        const count = consumption.get(refId) ?? 0;
        if (count !== 1) {
            throw new RangeError(
                `Figure provenance calculation path must consume input "${refId}" exactly once; ` +
                    `it is consumed ${String(count)} times.`,
            );
        }
    }
    steps.forEach((step, index) => {
        const count = consumption.get(step.stepId) ?? 0;
        const expected = index === steps.length - 1 ? 0 : 1;
        if (count !== expected) {
            throw new RangeError(
                `Figure provenance calculation path must consume step "${step.stepId}" ` +
                    `exactly ${String(expected)} time(s); it is consumed ${String(count)} times.`,
            );
        }
    });
    return Object.freeze(steps);
}

/**
 * Validate untrusted provenance input fail-closed and return a frozen,
 * normalized copy. `inputProvenanceComplete` is derived from the
 * inputs; a supplied value that disagrees is refused.
 */
export function validateFigureProvenance(value: unknown): FigureProvenance {
    if (!isRecord(value)) {
        throw new RangeError('Figure provenance must be an object.');
    }
    rejectUnknownKeys(value, PROVENANCE_KEYS, 'Figure provenance');
    if (value['schemaVersion'] !== FIGURE_PROVENANCE_SCHEMA_VERSION) {
        throw new RangeError(
            `Figure provenance schemaVersion must be "${FIGURE_PROVENANCE_SCHEMA_VERSION}".`,
        );
    }
    const origin = requireOrigin(value['origin'], 'Figure provenance origin');
    const source = validateSource(value['source']);
    const asOf = requireTimestamp(value['asOf'], 'Figure provenance asOf');
    const recordedAt = requireTimestamp(value['recordedAt'], 'Figure provenance recordedAt');
    const confidence = validateConfidence(value['confidence']);
    const inputs = value['inputs'] === undefined ? undefined : validateInputs(value['inputs']);
    const inputRefIds = new Set((inputs ?? []).map((input) => input.refId));
    const calculationPath =
        value['calculationPath'] === undefined
            ? undefined
            : validateCalculationPath(value['calculationPath'], inputRefIds);
    const evidenceReference = optionalText(
        value['evidenceReference'],
        'Figure provenance evidenceReference',
    );
    const basisNote = optionalText(value['basisNote'], 'Figure provenance basisNote');

    if (origin === 'derived') {
        if (inputs === undefined || inputs.length === 0) {
            throw new RangeError(
                'A derived figure must reference the inputs it was computed from.',
            );
        }
        if (calculationPath === undefined || calculationPath.length === 0) {
            throw new RangeError('A derived figure must carry its calculation path.');
        }
    }
    if (origin === 'verified' && evidenceReference === undefined) {
        throw new RangeError('A verified figure must name the evidence it was verified against.');
    }
    if (origin === 'external' && source.locator === undefined) {
        throw new RangeError('An external figure must name where it came from (source.locator).');
    }
    if (origin === 'estimated' && basisNote === undefined) {
        throw new RangeError('An estimated figure must state the basis of the estimate.');
    }
    if ((origin === 'demo' || origin === 'fixture') && confidence.kind === 'declared') {
        throw new RangeError(`A ${origin} figure may not carry declared confidence.`);
    }
    // Synthetic inputs cannot be laundered into a confident derived
    // figure (review P1): any demo/fixture input forces unknown
    // confidence, exactly as a demo/fixture figure itself does.
    const syntheticInput = (inputs ?? []).find(
        (input) => input.origin === 'demo' || input.origin === 'fixture',
    );
    if (syntheticInput !== undefined && confidence.kind === 'declared') {
        throw new RangeError(
            `A figure resting on a ${String(syntheticInput.origin)} input ` +
                `("${syntheticInput.refId}") may not carry declared confidence; ` +
                'synthetic data must never be presented as trustworthy.',
        );
    }
    if (
        confidence.kind === 'declared' &&
        confidence.basisPoints === 10_000 &&
        (origin === 'estimated' || (inputs ?? []).some((input) => input.origin === 'estimated'))
    ) {
        throw new RangeError(
            'Full declared confidence (10000 basis points) is refused when the figure ' +
                'or any input is estimated.',
        );
    }

    const inputProvenanceComplete = (inputs ?? []).every((input) => input.origin !== undefined);
    if (
        value['inputProvenanceComplete'] !== undefined &&
        value['inputProvenanceComplete'] !== inputProvenanceComplete
    ) {
        throw new RangeError(
            'Figure provenance inputProvenanceComplete disagrees with its input references.',
        );
    }
    if (!inputProvenanceComplete && confidence.kind === 'declared') {
        throw new RangeError(
            'Declared confidence requires complete input provenance; ' +
                'an input with no recorded origin forces unknown confidence.',
        );
    }

    return Object.freeze({
        schemaVersion: FIGURE_PROVENANCE_SCHEMA_VERSION,
        origin,
        source,
        asOf,
        recordedAt,
        confidence,
        ...(calculationPath === undefined ? {} : { calculationPath }),
        ...(inputs === undefined ? {} : { inputs }),
        ...(evidenceReference === undefined ? {} : { evidenceReference }),
        ...(basisNote === undefined ? {} : { basisNote }),
        inputProvenanceComplete,
    });
}

/**
 * Read a figure payload, preserving legacy figures exactly.
 *
 * A payload with no `provenance` field (serialized before WP30-08) is
 * returned with its value untouched — `0` stays a present zero, `null`
 * stays missing with its reason — and provenance reported as
 * `not-recorded`. A payload that carries provenance is validated
 * strictly. Contradictions (a status claim that disagrees with the
 * presence of provenance, a present value with an unavailable reason,
 * a missing value with no reason) are refused.
 */
export function readProvenancedFigure(value: unknown): ProvenancedFigure {
    if (!isRecord(value)) {
        throw new RangeError('A figure payload must be an object.');
    }
    rejectUnknownKeys(value, FIGURE_KEYS, 'Figure payload');
    if (!('value' in value)) {
        throw new RangeError(
            'A figure payload must carry a value field; missing is null, never absent.',
        );
    }
    const figureValue = value['value'];
    if (
        figureValue !== null &&
        (typeof figureValue !== 'number' || !Number.isFinite(figureValue))
    ) {
        throw new RangeError('A figure value must be a finite number or null (missing).');
    }
    const rawReason = value['unavailableReason'];
    if (rawReason !== undefined && rawReason !== null && typeof rawReason !== 'string') {
        throw new RangeError('A figure unavailableReason must be a string or null.');
    }
    const unavailableReason =
        typeof rawReason === 'string' && rawReason.trim() !== '' ? rawReason.trim() : null;
    if (figureValue === null && unavailableReason === null) {
        throw new RangeError(
            'A missing figure (value null) must state why it is unavailable; missing is not zero.',
        );
    }
    if (figureValue !== null && unavailableReason !== null) {
        throw new RangeError('A present figure must not carry an unavailableReason.');
    }

    const rawProvenance = value['provenance'];
    const provenance =
        rawProvenance === undefined || rawProvenance === null
            ? null
            : validateFigureProvenance(rawProvenance);
    const provenanceStatus: FigureProvenanceStatus =
        provenance === null ? 'not-recorded' : 'recorded';
    if (value['provenanceStatus'] !== undefined && value['provenanceStatus'] !== provenanceStatus) {
        throw new RangeError(
            'Figure provenanceStatus disagrees with ' +
                `${provenance === null ? 'absent' : 'present'} provenance.`,
        );
    }
    return Object.freeze({
        value: figureValue,
        unavailableReason,
        provenance,
        provenanceStatus,
    });
}

/** A present figure with validated provenance. The value is carried unchanged. */
export function provenancedFigure(value: number, provenance: FigureProvenance): ProvenancedFigure {
    return readProvenancedFigure({
        value,
        unavailableReason: null,
        provenance: validateFigureProvenance(provenance),
        provenanceStatus: 'recorded',
    });
}

/** A missing figure: value null with a reason — never a substituted zero. */
export function missingFigure(
    unavailableReason: string,
    provenance?: FigureProvenance,
): ProvenancedFigure {
    return readProvenancedFigure({
        value: null,
        unavailableReason,
        ...(provenance === undefined
            ? {}
            : { provenance: validateFigureProvenance(provenance), provenanceStatus: 'recorded' }),
    });
}
