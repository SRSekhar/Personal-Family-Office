/**
 * Coverage-gap workspace inputs, register mapping, and analysis
 * bridge (WP30-12-B, owner ruling WP30-12 A).
 *
 * The arithmetic lives in the canonical calculator
 * (`packages/calculators/src/CoverageGap.ts`, merged in #688) and
 * reaches the dashboard as the generated runtime copy; this module
 * never mirrors the formula. It owns only:
 *
 * - the persisted owner-inputs record (the four needs lines, the
 *   owner-set health target, and the earmarked-asset selections),
 *   an optional schema-v16 backup collection: absent in older
 *   backups (preserved on restore), strictly validated when
 *   present;
 * - mapping recorded insurance-register policies into calculator
 *   inputs (the register in `obligations-register.js` is the real
 *   policy record; the thin `packages/models` insurance record is
 *   not used, per the 12-A decision);
 * - strict form parsing where a blank field stays missing (`null`)
 *   and an explicitly entered zero is honoured — missing is never
 *   read as zero, and no line is prefilled from income, the
 *   liabilities register, or goals.
 *
 * Shell mounting, nav, and app.js export/restore wiring are
 * WP30-12-C; until then the shell slice mounts
 * `coverage-gap-workspace.js` and passes recorded policies and
 * recorded-asset options in.
 */
import {
    MAX_COVERAGE_GAP_EARMARKED_ASSETS,
    analyzeCoverageGap,
    validateCoverageGapInput,
} from './calculators-runtime/CoverageGap.js';
import { parseExactPaiseText } from './exact-paise.js';
import { readRegisterCollection, validateInsurancePolicies } from './obligations-register.js';

export const COVERAGE_GAP_INPUTS_STORAGE_NAMESPACE = 'pfo-os.coverage-gap-inputs.v1';

const INPUT_RECORD_KEYS = ['needs', 'ownerHealthTargetPaise', 'earmarkedAssetIds'];
const NEEDS_KEYS = [
    'incomeReplacementAnnualPaise',
    'incomeReplacementYears',
    'outstandingLiabilitiesPaise',
    'goalEducationProvisionsPaise',
    'finalExpensesPaise',
];

/** The blank owner-inputs record: every line missing, none zero. */
export function emptyCoverageGapInputs() {
    return {
        needs: {
            incomeReplacementAnnualPaise: null,
            incomeReplacementYears: null,
            outstandingLiabilitiesPaise: null,
            goalEducationProvisionsPaise: null,
            finalExpensesPaise: null,
        },
        ownerHealthTargetPaise: null,
        earmarkedAssetIds: [],
    };
}

function fail(message) {
    throw new Error(`The coverage-gap inputs collection is invalid: ${message} No records were imported.`);
}

/**
 * Validate the persisted owner-inputs record. `undefined` (absent
 * collection) stays `undefined` so restore preserves existing
 * inputs; a present record must carry exactly the three fields,
 * with needs lines and health target validated by the canonical
 * calculator validator (integer paise or explicit `null`, years
 * bound) and earmark selections as unique non-empty asset ids.
 * Nothing is defaulted: a missing field is refused, not filled.
 */
export function validateCoverageGapInputs(value) {
    if (value === undefined) return undefined;
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        fail('a present collection must be an object.');
    }
    const unknown = Object.keys(value).filter((key) => !INPUT_RECORD_KEYS.includes(key));
    if (unknown.length > 0) fail(`unrecognised fields (${unknown.join(', ')}).`);
    for (const key of INPUT_RECORD_KEYS) {
        if (value[key] === undefined) fail(`${key} is required; supply it explicitly (null for a blank line).`);
    }
    if (!Array.isArray(value.earmarkedAssetIds)) {
        fail('earmarkedAssetIds must be a list of recorded-asset ids (empty states the owner selected none).');
    }
    if (value.earmarkedAssetIds.length > MAX_COVERAGE_GAP_EARMARKED_ASSETS) {
        fail(`earmarkedAssetIds holds at most ${MAX_COVERAGE_GAP_EARMARKED_ASSETS} selections (input-validation cap).`);
    }
    const seen = new Set();
    const earmarkedAssetIds = value.earmarkedAssetIds.map((id) => {
        if (typeof id !== 'string' || id.trim() === '') {
            fail('each earmarkedAssetIds entry must be non-empty text.');
        }
        const trimmed = id.trim();
        if (seen.has(trimmed)) fail(`duplicate earmarked asset id ${trimmed}.`);
        seen.add(trimmed);
        return trimmed;
    });
    let validated;
    try {
        validated = validateCoverageGapInput({
            needs: value.needs,
            policies: [],
            earmarkedAssets: [],
            ownerHealthTargetPaise: value.ownerHealthTargetPaise,
        });
    } catch (error) {
        fail(error instanceof Error ? error.message : String(error));
    }
    const needs = {};
    for (const key of NEEDS_KEYS) needs[key] = validated.needs[key];
    return { needs, ownerHealthTargetPaise: validated.ownerHealthTargetPaise, earmarkedAssetIds };
}

/** Read saved owner inputs; absent storage is the blank record, corrupt storage throws. */
export function readCoverageGapInputs(storage) {
    return readRegisterCollection(
        storage,
        COVERAGE_GAP_INPUTS_STORAGE_NAMESPACE,
        validateCoverageGapInputs,
    ) ?? emptyCoverageGapInputs();
}

/**
 * Map recorded register policies into calculator inputs. The
 * register records no figure origin, so `origin` is omitted and the
 * calculator reports it as not recorded — never upgraded. Every
 * recorded policy is mapped, counted or excluded; the calculator
 * lists exclusions with reasons.
 */
export function mapInsurancePoliciesToCoverageGap(insurancePolicies = []) {
    const policies = validateInsurancePolicies(insurancePolicies) ?? [];
    return policies.map((policy) => ({
        id: policy.id,
        policyType: policy.policyType,
        status: policy.status,
        insuredLabel: policy.insuredLabel,
        sumAssuredPaise: policy.sumAssuredPaise,
        policyName: policy.policyName,
        insurer: policy.insurer,
    }));
}

/**
 * Split the owner's earmark selections against the recorded-asset
 * options the caller supplied. A selected id with no matching
 * recorded asset is reported, never silently dropped: the analysis
 * cannot run until the owner deselects it or the asset is recorded
 * again.
 */
export function partitionEarmarkSelections(inputs, assetOptions = []) {
    const validated = validateCoverageGapInputs(inputs);
    const byId = new Map();
    for (const option of assetOptions) {
        if (!option || typeof option.id !== 'string' || option.id.trim() === '') {
            throw new Error('Each recorded-asset option needs a non-empty id.');
        }
        if (byId.has(option.id)) throw new Error(`Duplicate recorded-asset option id "${option.id}".`);
        byId.set(option.id, option);
    }
    const selected = [];
    const missingIds = [];
    for (const id of validated.earmarkedAssetIds) {
        const option = byId.get(id);
        if (option === undefined) missingIds.push(id);
        else selected.push(option);
    }
    return { selected, missingIds };
}

/**
 * Build the canonical calculator input from owner inputs, recorded
 * policies, and recorded-asset options. Asset value/basis/as-of/
 * origin are echoed exactly as recorded; an unvalued selected asset
 * keeps `valuePaise: null` so the calculator reports cannot-compute
 * instead of reading it as zero.
 */
export function buildCoverageGapInput({ inputs, insurancePolicies = [], assetOptions = [] } = {}) {
    const validated = validateCoverageGapInputs(inputs);
    const { selected, missingIds } = partitionEarmarkSelections(validated, assetOptions);
    if (missingIds.length > 0) {
        throw new Error(
            `cannot compute — earmarked asset selection(s) ${missingIds.join(', ')} no longer match a recorded asset; ` +
            'deselect them or record the asset again. The selection was not silently dropped.',
        );
    }
    return {
        needs: validated.needs,
        policies: mapInsurancePoliciesToCoverageGap(insurancePolicies),
        earmarkedAssets: selected.map((option) => ({
            id: option.id,
            label: option.label,
            valuePaise: option.valuePaise ?? null,
            ...(option.basis === undefined ? {} : { basis: option.basis }),
            ...(option.asOf === undefined ? {} : { asOf: option.asOf }),
            ...(option.origin === undefined ? {} : { origin: option.origin }),
        })),
        ownerHealthTargetPaise: validated.ownerHealthTargetPaise,
    };
}

/** Run the canonical analyzer over workspace inputs; no mirrored arithmetic. */
export function analyzeCoverageGapForWorkspace(options) {
    return analyzeCoverageGap(buildCoverageGapInput(options));
}

const MONEY_FIELDS = [
    ['incomeReplacementAnnual', 'incomeReplacementAnnualPaise', 'Income replacement — annual need'],
    ['outstandingLiabilities', 'outstandingLiabilitiesPaise', 'Outstanding liabilities'],
    ['goalEducationProvisions', 'goalEducationProvisionsPaise', 'Goal / education provisions'],
    ['finalExpenses', 'finalExpensesPaise', 'Final expenses'],
];

/**
 * Parse raw form text into an owner-inputs record. A blank field
 * stays missing (`null`, named by the analyzer as cannot-compute);
 * an entered 0 is honoured as an explicit owner-assessed zero.
 * Money is exact paise (sub-paise refused, negatives refused);
 * years must be a whole number within the calculator's
 * input-validation bound.
 */
export function parseCoverageGapForm(raw = {}) {
    const needs = {};
    for (const [formName, field, label] of MONEY_FIELDS) {
        const text = typeof raw[formName] === 'string' ? raw[formName].trim() : '';
        if (text === '') {
            needs[field] = null;
            continue;
        }
        const paise = parseExactPaiseText(text, label);
        if (paise < 0) throw new Error(`${label} must be 0 or more; negative needs lines are refused.`);
        needs[field] = paise;
    }
    const yearsText = typeof raw.incomeReplacementYears === 'string'
        ? raw.incomeReplacementYears.trim() : '';
    if (yearsText === '') {
        needs.incomeReplacementYears = null;
    } else {
        if (!/^\d+$/.test(yearsText)) {
            throw new Error('Income replacement — years must be a whole number of years, or blank when not entered.');
        }
        needs.incomeReplacementYears = Number(yearsText);
    }
    const targetText = typeof raw.ownerHealthTarget === 'string' ? raw.ownerHealthTarget.trim() : '';
    let ownerHealthTargetPaise = null;
    if (targetText !== '') {
        ownerHealthTargetPaise = parseExactPaiseText(targetText, 'Owner-set health target');
        if (ownerHealthTargetPaise < 0) {
            throw new Error('Owner-set health target must be 0 or more; a negative target is refused.');
        }
    }
    const earmarkedAssetIds = Array.isArray(raw.earmarkedAssetIds) ? raw.earmarkedAssetIds : [];
    // The canonical validator enforces the years bound and every
    // paise rule on the assembled record before it can be saved.
    return validateCoverageGapInputs({ needs, ownerHealthTargetPaise, earmarkedAssetIds });
}
