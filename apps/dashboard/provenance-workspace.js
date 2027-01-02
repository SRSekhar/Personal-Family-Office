/**
 * Figure provenance workspace (WP30-08, W1a UI slice).
 *
 * Reusable provenance badge + drill-down, and the family net-worth
 * cards, over the canonical `ProvenancedFigure` records landed in
 * `@pfo/models` (schema) and `@pfo/analytics`
 * `annotateFamilyNetWorth` (net-worth adapter). This module renders
 * only: it computes no figure, invents no origin/confidence, persists
 * nothing and fetches nothing. The provenance API field and the shell
 * host element are other owners' serialised slices (`serve.mjs` /
 * shell); until they land, the shell supplies the payload to
 * `mountProvenanceWorkspace(root, payload)` and the pure view-model
 * functions below are the tested contract.
 *
 * Contracts carried from the wiring spec (§1, §3):
 * - Missing is not zero. A suppressed total (`value: null`) renders
 *   "cannot compute" with its reason, never ₹0; an explicit zero
 *   renders as a present ₹0.00 and is distinguishable in the model.
 * - Provenance is visible, not tooltip-only: origin + confidence
 *   badge beside the figure, every warning (estimated inputs,
 *   incomplete input provenance, demo/fixture chain, legacy
 *   not-recorded) rendered visibly with the badge — never only
 *   inside the collapsed drill-down — and a keyboard-focusable
 *   drill-down (`<details>`) listing source, as-of, inputs with
 *   per-input origin, excluded estimates named as excluded, and
 *   the calculation path in order.
 * - Demo/fixture data anywhere in the chain renders the figure
 *   untrusted-labelled; it can never carry declared confidence
 *   (the #677 laundering rule is re-checked here, fail-closed, so a
 *   tampered payload is refused rather than rendered trustworthy).
 * - Legacy figures with no provenance render "provenance not
 *   recorded", never a guessed origin; a status claim that
 *   disagrees with the payload is refused.
 * - Unknown fields / origins / dangling calculation references are
 *   refused at this boundary, mirroring `validateFigureProvenance`;
 *   the mirrored constants are pinned equal to `@pfo/models` by test
 *   so the UI vocabulary cannot drift from the canonical schema.
 *
 * Styling is scoped under `.provenance-workspace`, uses only
 * design-token variables (no hard-coded colours), contains at
 * 320px, and keeps a visible focus ring. No HTML-string sinks:
 * every caller-supplied string reaches the DOM via `textContent`.
 */

import { renderDesignTokenCss } from './design-tokens.js';

/** Mirrors `FIGURE_PROVENANCE_SCHEMA_VERSION` in `@pfo/models` (pinned by test). */
export const FIGURE_PROVENANCE_SCHEMA_VERSION = 'figure-provenance-v1';

/** Mirrors `FIGURE_ORIGIN_CHANNELS` in `@pfo/models` (pinned by test). */
export const PROVENANCE_ORIGIN_CHANNELS = Object.freeze([
    'manual',
    'imported',
    'derived',
    'estimated',
    'demo',
    'fixture',
    'verified',
    'external',
]);

/** Mirrors `FIGURE_ORIGIN_LABELS` in `@pfo/models` (pinned by test). */
export const PROVENANCE_ORIGIN_LABELS = Object.freeze({
    manual: 'Manual entry',
    imported: 'Imported',
    derived: 'Derived (calculated)',
    estimated: 'Estimate — not a verified figure',
    demo: 'Demo data — not a household figure',
    fixture: 'Test fixture — not a household figure',
    verified: 'Verified against evidence',
    external: 'External source',
});

const SYNTHETIC_ORIGINS = new Set(['demo', 'fixture']);

/**
 * Human labels for the input roles the net-worth adapter emits.
 * Unknown roles render verbatim — never renamed into a guess.
 * The `excluded` roles are the adapter's explicit stated-zero sides:
 * estimates excluded from the verified view are named as excluded,
 * never mislabelled as an empty household.
 */
const INPUT_ROLE_LABELS = Object.freeze({
    'verified-holding': { label: 'Verified holding', excluded: false },
    'estimated-holding': { label: 'Estimated holding', excluded: false },
    'verified-manual-asset': { label: 'Verified manual asset', excluded: false },
    'estimated-manual-asset': { label: 'Estimated manual asset', excluded: false },
    cash: { label: 'Cash', excluded: false },
    'verified-liability': { label: 'Verified liability', excluded: false },
    'estimated-liability': { label: 'Estimated liability', excluded: false },
    'empty-household-input-set': {
        label: 'No assets recorded (empty household input set)',
        excluded: false,
    },
    'no-assets-recorded': { label: 'No assets recorded', excluded: false },
    'no-verified-assets-estimates-excluded': {
        label: 'Estimated assets excluded from the verified total',
        excluded: true,
    },
    'empty-household-liabilities': {
        label: 'No liabilities recorded (empty household)',
        excluded: false,
    },
    'no-liabilities-recorded': { label: 'No liabilities recorded', excluded: false },
    'no-verified-liabilities-estimates-excluded': {
        label: 'Estimated liabilities excluded from the verified total',
        excluded: true,
    },
});

function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function rejectUnknownKeys(record, allowed, label) {
    for (const key of Object.keys(record)) {
        if (!allowed.has(key)) {
            throw new RangeError(
                `${label} has unknown field "${key}"; unknown fields are refused, never dropped.`,
            );
        }
    }
}

function requireText(value, label) {
    if (typeof value !== 'string' || value.trim() === '') {
        throw new RangeError(`${label} must be a non-empty string.`);
    }
    return value.trim();
}

function optionalText(value, label) {
    return value === undefined ? undefined : requireText(value, label);
}

function requireTimestamp(value, label) {
    if (
        typeof value !== 'string' ||
        !Number.isFinite(Date.parse(value)) ||
        new Date(value).toISOString() !== value
    ) {
        throw new RangeError(`${label} must be a canonical ISO-8601 timestamp.`);
    }
    return value;
}

function requireOrigin(value, label) {
    if (typeof value !== 'string' || !PROVENANCE_ORIGIN_CHANNELS.includes(value)) {
        throw new RangeError(
            `${label} must be one of: ${PROVENANCE_ORIGIN_CHANNELS.join(', ')}; ` +
                'an unrecognised origin is refused, never defaulted.',
        );
    }
    return value;
}

function validateConfidence(value) {
    if (!isRecord(value)) {
        throw new RangeError(
            'Figure confidence must be an object; use { kind: "unknown" } when no basis exists.',
        );
    }
    if (value.kind === 'unknown') {
        rejectUnknownKeys(value, new Set(['kind']), 'Figure confidence');
        return Object.freeze({ kind: 'unknown' });
    }
    if (value.kind === 'declared') {
        rejectUnknownKeys(value, new Set(['kind', 'basisPoints', 'basis']), 'Figure confidence');
        if (
            typeof value.basisPoints !== 'number' ||
            !Number.isSafeInteger(value.basisPoints) ||
            value.basisPoints < 0 ||
            value.basisPoints > 10_000
        ) {
            throw new RangeError(
                'Declared figure confidence basisPoints must be an integer from 0 to 10000.',
            );
        }
        return Object.freeze({
            kind: 'declared',
            basisPoints: value.basisPoints,
            basis: requireText(value.basis, 'Declared figure confidence basis'),
        });
    }
    throw new RangeError('Figure confidence kind must be "unknown" or "declared".');
}

function validateSource(value) {
    if (!isRecord(value)) {
        throw new RangeError(
            'Figure provenance source must be an object naming where the figure came from.',
        );
    }
    rejectUnknownKeys(value, new Set(['id', 'label', 'locator']), 'Figure provenance source');
    const locator = optionalText(value.locator, 'Figure provenance source locator');
    return Object.freeze({
        id: requireText(value.id, 'Figure provenance source id'),
        label: requireText(value.label, 'Figure provenance source label'),
        ...(locator === undefined ? {} : { locator }),
    });
}

function validateInputs(value) {
    if (!Array.isArray(value)) {
        throw new RangeError('Figure provenance inputs must be an array of input references.');
    }
    const seen = new Set();
    return Object.freeze(
        value.map((entry, index) => {
            const label = `Figure provenance input ${String(index)}`;
            if (!isRecord(entry)) {
                throw new RangeError(`${label} must be an object.`);
            }
            rejectUnknownKeys(entry, new Set(['refId', 'role', 'origin', 'sourceLabel']), label);
            const refId = requireText(entry.refId, `${label} refId`);
            if (seen.has(refId)) {
                throw new RangeError(`Figure provenance input refId "${refId}" is duplicated.`);
            }
            seen.add(refId);
            const origin =
                entry.origin === undefined
                    ? undefined
                    : requireOrigin(entry.origin, `${label} origin`);
            const sourceLabel = optionalText(entry.sourceLabel, `${label} sourceLabel`);
            return Object.freeze({
                refId,
                role: requireText(entry.role, `${label} role`),
                ...(origin === undefined ? {} : { origin }),
                ...(sourceLabel === undefined ? {} : { sourceLabel }),
            });
        }),
    );
}

function validateCalculationPath(value, inputRefIds) {
    if (!Array.isArray(value)) {
        throw new RangeError('Figure provenance calculationPath must be an array of steps.');
    }
    const stepIds = new Set();
    const steps = value.map((entry, index) => {
        const label = `Figure provenance calculation step ${String(index)}`;
        if (!isRecord(entry)) {
            throw new RangeError(`${label} must be an object.`);
        }
        rejectUnknownKeys(entry, new Set(['stepId', 'label', 'inputRefIds']), label);
        const stepId = requireText(entry.stepId, `${label} stepId`);
        if (stepIds.has(stepId)) {
            throw new RangeError(`Figure provenance calculation stepId "${stepId}" is duplicated.`);
        }
        if (inputRefIds.has(stepId)) {
            throw new RangeError(
                `Figure provenance calculation stepId "${stepId}" collides with an input refId.`,
            );
        }
        if (!Array.isArray(entry.inputRefIds) || entry.inputRefIds.length === 0) {
            throw new RangeError(`${label} must reference at least one input or prior step.`);
        }
        const refs = entry.inputRefIds.map((ref, refIndex) => {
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
            label: requireText(entry.label, `${label} label`),
            inputRefIds: Object.freeze(refs),
        });
    });
    // Exact accounting, as in the canonical validator: every input
    // and every non-final step is consumed exactly once.
    const consumption = new Map();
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

/**
 * Validate an untrusted provenance record fail-closed, mirroring
 * `validateFigureProvenance` in `@pfo/models`. Returns a frozen,
 * normalized copy; `inputProvenanceComplete` is derived from the
 * inputs and a disagreeing supplied value is refused as tampering.
 */
export function validateProvenancePayload(value) {
    if (!isRecord(value)) {
        throw new RangeError('Figure provenance must be an object.');
    }
    rejectUnknownKeys(value, PROVENANCE_KEYS, 'Figure provenance');
    if (value.schemaVersion !== FIGURE_PROVENANCE_SCHEMA_VERSION) {
        throw new RangeError(
            `Figure provenance schemaVersion must be "${FIGURE_PROVENANCE_SCHEMA_VERSION}".`,
        );
    }
    const origin = requireOrigin(value.origin, 'Figure provenance origin');
    const source = validateSource(value.source);
    const asOf = requireTimestamp(value.asOf, 'Figure provenance asOf');
    const recordedAt = requireTimestamp(value.recordedAt, 'Figure provenance recordedAt');
    const confidence = validateConfidence(value.confidence);
    const inputs = value.inputs === undefined ? undefined : validateInputs(value.inputs);
    const inputRefIds = new Set((inputs ?? []).map((input) => input.refId));
    const calculationPath =
        value.calculationPath === undefined
            ? undefined
            : validateCalculationPath(value.calculationPath, inputRefIds);
    const evidenceReference = optionalText(
        value.evidenceReference,
        'Figure provenance evidenceReference',
    );
    const basisNote = optionalText(value.basisNote, 'Figure provenance basisNote');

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
    if (SYNTHETIC_ORIGINS.has(origin) && confidence.kind === 'declared') {
        throw new RangeError(`A ${origin} figure may not carry declared confidence.`);
    }
    // Synthetic inputs cannot be laundered into a confident derived
    // figure (#677 P1): any demo/fixture input forces unknown
    // confidence, exactly as a demo/fixture figure itself does.
    const syntheticInput = (inputs ?? []).find((input) => SYNTHETIC_ORIGINS.has(input.origin));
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
        value.inputProvenanceComplete !== undefined &&
        value.inputProvenanceComplete !== inputProvenanceComplete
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
 * Read a figure payload, preserving legacy figures exactly (mirrors
 * `readProvenancedFigure`): no provenance ⇒ `not-recorded`, value
 * untouched (`0` present, `null` missing with its reason); a status
 * claim that disagrees with the payload is refused.
 */
export function readProvenancedFigurePayload(value) {
    if (!isRecord(value)) {
        throw new RangeError('A figure payload must be an object.');
    }
    rejectUnknownKeys(
        value,
        new Set(['value', 'unavailableReason', 'provenance', 'provenanceStatus']),
        'Figure payload',
    );
    if (!('value' in value)) {
        throw new RangeError(
            'A figure payload must carry a value field; missing is null, never absent.',
        );
    }
    const figureValue = value.value;
    if (
        figureValue !== null &&
        (typeof figureValue !== 'number' || !Number.isFinite(figureValue))
    ) {
        throw new RangeError('A figure value must be a finite number or null (missing).');
    }
    const rawReason = value.unavailableReason;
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
    const provenance =
        value.provenance === undefined || value.provenance === null
            ? null
            : validateProvenancePayload(value.provenance);
    const provenanceStatus = provenance === null ? 'not-recorded' : 'recorded';
    if (value.provenanceStatus !== undefined && value.provenanceStatus !== provenanceStatus) {
        throw new RangeError(
            'Figure provenanceStatus disagrees with ' +
                `${provenance === null ? 'absent' : 'present'} provenance.`,
        );
    }
    return Object.freeze({ value: figureValue, unavailableReason, provenance, provenanceStatus });
}

/**
 * Exact minor-units formatting (integer paise/cents): grouped major
 * units with exactly two minor digits, computed with BigInt so no
 * float rounding can move a paise. `null` is refused here — missing
 * is rendered by the caller as missing, never formatted as zero.
 */
export function formatMinorUnits(valueMinorUnits, currency) {
    if (!Number.isSafeInteger(valueMinorUnits)) {
        throw new RangeError(
            'A minor-units figure value must be a safe integer; sub-paise and ' +
                'missing values are refused, never rounded or zeroed.',
        );
    }
    const code = requireText(currency, 'Figure currency');
    const negative = valueMinorUnits < 0;
    const absolute = BigInt(negative ? -valueMinorUnits : valueMinorUnits);
    const major = absolute / 100n;
    const minor = absolute % 100n;
    const grouped = new Intl.NumberFormat('en-IN').format(major);
    const prefix = code === 'INR' ? '₹' : `${code} `;
    return `${negative ? '−' : ''}${prefix}${grouped}.${String(minor).padStart(2, '0')}`;
}

function confidenceLabel(confidence) {
    if (confidence.kind === 'unknown') {
        return 'Confidence unknown — no basis recorded';
    }
    // Basis points to percent without float artefacts: 8250 bp = 82.5%.
    const whole = Math.floor(confidence.basisPoints / 100);
    const fraction = confidence.basisPoints % 100;
    const percent =
        fraction === 0
            ? String(whole)
            : `${String(whole)}.${String(fraction).padStart(2, '0').replace(/0$/, '')}`;
    return `Declared confidence ${percent}%`;
}

/**
 * Badge view model for one figure: what sits beside the number.
 * `trust` is `untrusted-synthetic` whenever the figure or any input
 * is demo/fixture, `not-recorded` for legacy figures, else
 * `recorded`. Warnings name estimated inputs and incomplete input
 * provenance in plain words; nothing is hidden in a tooltip.
 */
export function provenanceBadgeViewModel(figurePayload) {
    const figure = readProvenancedFigurePayload(figurePayload);
    if (figure.provenance === null) {
        return Object.freeze({
            provenanceStatus: 'not-recorded',
            trust: 'not-recorded',
            origin: null,
            originLabel: 'Provenance not recorded',
            confidenceLabel: 'Confidence unknown — provenance not recorded',
            confidenceBasis: null,
            asOf: null,
            sourceLabel: null,
            inputProvenanceComplete: false,
            warnings: Object.freeze([
                'This figure predates provenance recording; its origin is not recorded and is not guessed.',
            ]),
        });
    }
    const provenance = figure.provenance;
    const inputs = provenance.inputs ?? [];
    const synthetic =
        SYNTHETIC_ORIGINS.has(provenance.origin) ||
        inputs.some((input) => SYNTHETIC_ORIGINS.has(input.origin));
    const estimatedInputs = inputs.filter((input) => input.origin === 'estimated');
    const warnings = [];
    if (synthetic) {
        warnings.push(
            'Untrusted: demo/fixture data is in this figure’s chain — it is not a household figure.',
        );
    }
    if (estimatedInputs.length > 0) {
        warnings.push(
            `Includes estimated input${estimatedInputs.length === 1 ? '' : 's'}: ` +
                estimatedInputs.map((input) => input.refId).join(', ') +
                '. Estimates are not verified figures.',
        );
    }
    if (!provenance.inputProvenanceComplete) {
        warnings.push(
            'Input provenance is incomplete (at least one input has no recorded origin), ' +
                'so confidence is unknown.',
        );
    }
    return Object.freeze({
        provenanceStatus: 'recorded',
        trust: synthetic ? 'untrusted-synthetic' : 'recorded',
        origin: provenance.origin,
        originLabel: PROVENANCE_ORIGIN_LABELS[provenance.origin],
        confidenceLabel: confidenceLabel(provenance.confidence),
        confidenceBasis:
            provenance.confidence.kind === 'declared' ? provenance.confidence.basis : null,
        asOf: provenance.asOf,
        sourceLabel: provenance.source.label,
        inputProvenanceComplete: provenance.inputProvenanceComplete,
        warnings: Object.freeze(warnings),
    });
}

/**
 * Drill-down view model: badge facts plus source, evidence/basis,
 * per-input origin (absent origin stays "not recorded"), excluded
 * estimates named as excluded, and the calculation path in order.
 */
export function provenanceDrillDownViewModel(figurePayload) {
    const figure = readProvenancedFigurePayload(figurePayload);
    const badge = provenanceBadgeViewModel(figure);
    if (figure.provenance === null) {
        return Object.freeze({
            ...badge,
            valueState: figure.value === null ? 'missing' : 'present',
            unavailableReason: figure.unavailableReason,
            source: null,
            recordedAt: null,
            evidenceReference: null,
            basisNote: null,
            inputs: Object.freeze([]),
            calculationPath: Object.freeze([]),
        });
    }
    const provenance = figure.provenance;
    const inputs = (provenance.inputs ?? []).map((input) => {
        const role = INPUT_ROLE_LABELS[input.role];
        return Object.freeze({
            refId: input.refId,
            role: input.role,
            roleLabel: role === undefined ? input.role : role.label,
            excluded: role === undefined ? false : role.excluded,
            origin: input.origin ?? null,
            originLabel:
                input.origin === undefined
                    ? 'Origin not recorded'
                    : PROVENANCE_ORIGIN_LABELS[input.origin],
            sourceLabel: input.sourceLabel ?? null,
        });
    });
    return Object.freeze({
        ...badge,
        valueState: figure.value === null ? 'missing' : 'present',
        unavailableReason: figure.unavailableReason,
        source: provenance.source,
        recordedAt: provenance.recordedAt,
        evidenceReference: provenance.evidenceReference ?? null,
        basisNote: provenance.basisNote ?? null,
        inputs: Object.freeze(inputs),
        calculationPath: Object.freeze(
            (provenance.calculationPath ?? []).map((step) =>
                Object.freeze({
                    stepId: step.stepId,
                    label: step.label,
                    inputRefIds: step.inputRefIds,
                }),
            ),
        ),
    });
}

function netWorthCard(id, title, figurePayload, currency) {
    const figure = readProvenancedFigurePayload(figurePayload);
    if (figure.value !== null && !Number.isSafeInteger(figure.value)) {
        throw new RangeError(
            `${title} value must be integer minor units; sub-paise values are refused.`,
        );
    }
    return Object.freeze({
        id,
        title,
        valueMinorUnits: figure.value,
        // Missing stays missing with its reason; explicit zero is a
        // present ₹0.00. The two states never share a label.
        valueLabel:
            figure.value === null
                ? `Cannot compute — ${figure.unavailableReason}`
                : formatMinorUnits(figure.value, currency),
        missing: figure.value === null,
        unavailableReason: figure.unavailableReason,
        badge: provenanceBadgeViewModel(figure),
        drillDown: provenanceDrillDownViewModel(figure),
    });
}

/**
 * Net-worth cards view model over the adapter payload
 * (`FamilyNetWorthProvenance`): verified total and
 * including-estimates total, values copied exactly, each with its
 * badge and drill-down. Unknown payload fields are refused; the
 * as-of must be canonical and each figure's provenance as-of, when
 * recorded, must agree with it — a mismatched pair is not rendered.
 */
export function netWorthProvenanceViewModel(payload) {
    if (!isRecord(payload)) {
        throw new RangeError('A net-worth provenance payload must be an object.');
    }
    rejectUnknownKeys(
        payload,
        new Set(['currency', 'asOf', 'netWorthVerified', 'netWorthIncludingEstimates']),
        'Net-worth provenance payload',
    );
    const currency = requireText(payload.currency, 'Net-worth currency');
    const asOf = requireTimestamp(payload.asOf, 'Net-worth as-of');
    const cards = [
        netWorthCard(
            'net-worth-verified',
            'Net worth (verified)',
            payload.netWorthVerified,
            currency,
        ),
        netWorthCard(
            'net-worth-including-estimates',
            'Net worth (including estimates)',
            payload.netWorthIncludingEstimates,
            currency,
        ),
    ];
    for (const card of cards) {
        if (card.badge.asOf !== null && card.badge.asOf !== asOf) {
            throw new RangeError(
                `${card.title} provenance as-of does not match the payload as-of; ` +
                    'a mismatched figure is refused rather than rendered.',
            );
        }
    }
    return Object.freeze({ currency, asOf, cards: Object.freeze(cards) });
}

/** Scoped stylesheet: design tokens only, 320px containment, focus ring. */
export function provenanceWorkspaceCss() {
    return (
        renderDesignTokenCss('.provenance-workspace') +
        `
.provenance-workspace { color: var(--pfo-color-ink); font-family: var(--pfo-font-family); max-width: 100%; box-sizing: border-box; }
.provenance-workspace *, .provenance-workspace *::before, .provenance-workspace *::after { box-sizing: border-box; }
.provenance-workspace .provenance-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr)); gap: 12px; }
.provenance-workspace .provenance-card { background: var(--pfo-color-panel); border: 1px solid var(--pfo-color-line); border-radius: var(--pfo-radius-large); padding: 16px; min-width: 0; overflow-wrap: anywhere; }
.provenance-workspace .provenance-card h3 { margin: 0 0 8px; }
.provenance-workspace .provenance-value { font-size: 1.4rem; font-weight: 700; margin: 0 0 8px; }
.provenance-workspace .provenance-value-missing { color: var(--pfo-color-warning); }
.provenance-workspace .provenance-badge { display: inline-block; border: 1px solid var(--pfo-color-line-strong); border-radius: var(--pfo-radius-pill); padding: 2px 10px; margin: 0 6px 6px 0; background: var(--pfo-color-accent-soft); color: var(--pfo-color-ink); }
.provenance-workspace .provenance-badge-untrusted { background: var(--pfo-color-danger-soft); color: var(--pfo-color-danger); border-color: var(--pfo-color-danger); }
.provenance-workspace .provenance-badge-not-recorded { background: var(--pfo-color-warning-soft); color: var(--pfo-color-warning); border-color: var(--pfo-color-warning); }
.provenance-workspace .provenance-warnings { color: var(--pfo-color-warning); margin: 8px 0; padding-left: 20px; }
.provenance-workspace .provenance-drilldown summary { cursor: pointer; min-height: 40px; padding: 8px 0; }
.provenance-workspace .provenance-drilldown summary:focus-visible, .provenance-workspace :focus-visible { outline: 3px solid var(--pfo-color-focus-ring); outline-offset: 2px; }
.provenance-workspace .provenance-inputs { margin: 8px 0; padding-left: 20px; }
.provenance-workspace .provenance-input-excluded { color: var(--pfo-color-muted); }
.provenance-workspace .provenance-steps { margin: 8px 0; padding-left: 20px; }
`
    );
}

function element(documentRef, tag, className, text) {
    const node = documentRef.createElement(tag);
    if (className !== undefined) {
        node.className = className;
    }
    if (text !== undefined) {
        node.textContent = text;
    }
    return node;
}

/**
 * Render the origin + confidence badge for one figure, with every
 * warning visible beside the figure. Warnings (estimated inputs,
 * incomplete input provenance, demo/fixture chain, legacy
 * not-recorded) must never live only inside the collapsed
 * drill-down: a reader who never expands it still sees them.
 */
export function renderProvenanceBadge(documentRef, figurePayload) {
    const badge = provenanceBadgeViewModel(figurePayload);
    const wrap = element(documentRef, 'div', 'provenance-badges');
    const originClass =
        badge.trust === 'untrusted-synthetic'
            ? 'provenance-badge provenance-badge-untrusted'
            : badge.trust === 'not-recorded'
              ? 'provenance-badge provenance-badge-not-recorded'
              : 'provenance-badge';
    wrap.append(element(documentRef, 'span', originClass, badge.originLabel));
    wrap.append(element(documentRef, 'span', 'provenance-badge', badge.confidenceLabel));
    if (badge.asOf !== null) {
        wrap.append(element(documentRef, 'span', 'provenance-badge', `As of ${badge.asOf}`));
    }
    if (badge.warnings.length > 0) {
        const list = element(documentRef, 'ul', 'provenance-warnings');
        for (const warning of badge.warnings) {
            list.append(element(documentRef, 'li', undefined, warning));
        }
        wrap.append(list);
    }
    return wrap;
}

/**
 * Render the drill-down (`<details>`, natively keyboard-focusable).
 * Warnings are deliberately not repeated here: they render visibly
 * with the badge (`renderProvenanceBadge`), outside this collapsed
 * element, so they are seen without expanding it.
 */
export function renderProvenanceDrillDown(documentRef, figurePayload) {
    const model = provenanceDrillDownViewModel(figurePayload);
    const details = element(documentRef, 'details', 'provenance-drilldown');
    details.append(element(documentRef, 'summary', undefined, 'Where this figure came from'));
    if (model.source !== null) {
        details.append(
            element(
                documentRef,
                'p',
                undefined,
                `Source: ${model.source.label}` +
                    (model.source.locator === undefined ? '' : ` (${model.source.locator})`),
            ),
        );
    }
    if (model.confidenceBasis !== null) {
        details.append(
            element(documentRef, 'p', undefined, `Confidence basis: ${model.confidenceBasis}`),
        );
    }
    if (model.evidenceReference !== null) {
        details.append(
            element(documentRef, 'p', undefined, `Evidence: ${model.evidenceReference}`),
        );
    }
    if (model.basisNote !== null) {
        details.append(element(documentRef, 'p', undefined, `Basis: ${model.basisNote}`));
    }
    if (model.inputs.length > 0) {
        details.append(element(documentRef, 'h4', undefined, 'Inputs'));
        const list = element(documentRef, 'ul', 'provenance-inputs');
        for (const input of model.inputs) {
            list.append(
                element(
                    documentRef,
                    'li',
                    input.excluded ? 'provenance-input-excluded' : undefined,
                    `${input.roleLabel} — ${input.refId} — ${input.originLabel}` +
                        (input.sourceLabel === null ? '' : ` — ${input.sourceLabel}`) +
                        (input.excluded ? ' (excluded from this total)' : ''),
                ),
            );
        }
        details.append(list);
    }
    if (model.calculationPath.length > 0) {
        details.append(element(documentRef, 'h4', undefined, 'Calculation path'));
        const list = element(documentRef, 'ol', 'provenance-steps');
        for (const step of model.calculationPath) {
            list.append(
                element(
                    documentRef,
                    'li',
                    undefined,
                    `${step.label} (from: ${step.inputRefIds.join(', ')})`,
                ),
            );
        }
        details.append(list);
    }
    return details;
}

/** Render both net-worth cards (verified + including estimates). */
export function renderNetWorthProvenanceCards(documentRef, payload) {
    const model = netWorthProvenanceViewModel(payload);
    const section = element(documentRef, 'section', 'provenance-workspace');
    // No injected <style> element: the shell CSP (style-src 'self',
    // no unsafe-inline) blocks dynamically inserted style blocks, so
    // the scoped rules live in the shell stylesheet (styles.css,
    // mirroring provenanceWorkspaceCss(), pinned by test). Recorded
    // mount defect, WP30-05B-2.
    section.append(element(documentRef, 'p', undefined, `Family net worth as of ${model.asOf}`));
    const cards = element(documentRef, 'div', 'provenance-cards');
    // Re-read the raw figures for badge/drill-down rendering; the
    // view model above already validated the whole payload.
    const rawFigures = [payload.netWorthVerified, payload.netWorthIncludingEstimates];
    model.cards.forEach((card, index) => {
        const article = element(documentRef, 'article', 'provenance-card');
        article.append(element(documentRef, 'h3', undefined, card.title));
        article.append(
            element(
                documentRef,
                'p',
                card.missing ? 'provenance-value provenance-value-missing' : 'provenance-value',
                card.valueLabel,
            ),
        );
        article.append(renderProvenanceBadge(documentRef, rawFigures[index]));
        article.append(renderProvenanceDrillDown(documentRef, rawFigures[index]));
        cards.append(article);
    });
    section.append(cards);
    return section;
}

/**
 * Mount the net-worth provenance cards into a shell-provided host.
 * The shell/API slice owns fetching the payload; this module never
 * fetches, persists, or invents a figure. A refused payload renders
 * the refusal, never a partial or zeroed card.
 */
export function mountProvenanceWorkspace(root, payload) {
    const documentRef = root.ownerDocument ?? globalThis.document;
    root.replaceChildren();
    try {
        root.append(renderNetWorthProvenanceCards(documentRef, payload));
    } catch (error) {
        const section = element(documentRef, 'section', 'provenance-workspace');
        section.append(
            element(
                documentRef,
                'p',
                'provenance-value-missing',
                'Net-worth provenance unavailable — ' +
                    (error instanceof Error ? error.message : 'the payload failed validation.'),
            ),
        );
        root.append(section);
    }
}
