/**
 * Protection coverage-gap print-pack section (Phase 3 N5, D-N5 A:
 * generate-on-demand, nothing persisted).
 *
 * Builds the WP30-16 print-pack section for the WP30-12 coverage-gap
 * analysis. The builder takes the canonical calculator *input* and
 * runs `analyzeCoverageGap` itself, so every printed figure is the
 * canonical analyzer's output on the echoed input — no arithmetic is
 * mirrored here, and a caller cannot hand in a fabricated result
 * object with invented figures.
 *
 * Honesty rules (arithmetic only; there is no protection advice):
 *
 * - No income-multiple, human-life-value, adequacy band or verdict
 *   exists here. A negative gap prints as arithmetic surplus under
 *   the same formula, with no sign colouring and no
 *   recommend/rank/verdict field.
 * - Blank (missing) needs lines, missing sums assured, unvalued
 *   earmarked assets and an absent health target print as
 *   cannot-compute naming the missing input — never zero-filled.
 *   An explicit owner-entered zero prints as ₹0.00 and stays
 *   distinct from missing.
 * - Only active life/term-life policies net the life gap and only
 *   active health policies count toward recorded health cover
 *   (canonical analyzer rule, echoed); excluded policies are listed
 *   with their reasons.
 * - The professional-validation banner (the analyzer disclaimer)
 *   prints with the section, and also rides in the section
 *   disclosures so the manifest carries it too.
 * - The print data label is *derived* from input provenance
 *   ({@link deriveProtectionPrintDataLabel}); there is no
 *   free-choice label input, and an unknown field such as
 *   `dataLabel` is refused. Needs lines are owner-entered
 *   (`manual`), so the section can never print as `verified`, and
 *   demo/fixture inputs print as demo/fixture (or mixed when both
 *   are present) — never confident.
 * - Section as-of is caller-supplied or prints explicitly as
 *   "as-of not recorded"; it is never invented from a clock. This
 *   module reads no clock and persists nothing.
 */

import {
    analyzeCoverageGap,
    type CoverageGapInput,
    type CoverageGapResult,
} from '@pfo/calculators';

import type { PrintReportDataLabel, PrintReportPackSectionInput } from './PrintReportPack.js';

export const PROTECTION_PRINT_SECTION_ID = 'protection-coverage-gap';
export const PROTECTION_PRINT_SECTION_TITLE = 'Protection — coverage gap (arithmetic only)';
export const PROTECTION_PRINT_SOURCE_LABEL =
    'Coverage-gap analyzer (WP30-12) over owner-entered needs and recorded policies';

export const PROTECTION_PRINT_DISCLOSURES: readonly string[] = [
    'Arithmetic only: this section shows the owner-entered needs lines, recorded cover and their difference under the stated formula. It is not insurance advice, contains no income-multiple or human-life-value view, and gives no verdict on whether cover is adequate.',
    'Missing inputs print as cannot-compute naming the missing line or record; missing is never shown as zero. An explicit owner-entered zero is shown as entered.',
    'Generated on demand for local printing or sharing by hand; nothing was persisted and nothing was transmitted.',
];

export interface ProtectionCoveragePrintSectionOptions {
    /** Canonical coverage-gap input; analysed here, never pre-computed by the caller. */
    readonly coverageGapInput: CoverageGapInput;
    /**
     * As-of date of the section figures (`YYYY-MM-DD`) when the
     * source records one. Omit to print "as-of not recorded"
     * explicitly rather than inventing a date.
     */
    readonly asOfDate?: string;
}

const OPTION_KEYS = ['coverageGapInput', 'asOfDate'] as const;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Derive the print data label from the provenance of everything the
 * section prints (needs lines, every listed policy, earmarked
 * assets). Needs lines are always owner-entered (`manual`), so the
 * result is never `verified` or bare `imported`:
 *
 * - demo and fixture inputs together → `mixed` (warnings print too);
 *   demo only → `demo`; fixture only → `fixture`;
 * - any estimated input → `estimated`;
 * - any recorded figure whose origin was not recorded → `mixed`
 *   (provenance incomplete, disclosed in the section body);
 * - manual inputs only → `estimated` (owner-entered, not verified);
 * - otherwise (manual needs beside imported/verified/external/
 *   derived recorded figures) → `mixed`.
 */
export function deriveProtectionPrintDataLabel(result: CoverageGapResult): PrintReportDataLabel {
    // Runtime guard for untyped callers: a malformed result must fail
    // with a named RangeError naming the broken field, never a bare
    // TypeError from dereferencing a missing array/entry.
    const raw: unknown = result;
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
        throw new RangeError(
            'deriveProtectionPrintDataLabel: result must be a coverage-gap analysis result object.',
        );
    }
    const origins: Array<string | null> = [];
    for (const field of ['needsLines', 'policies', 'earmarkedAssets'] as const) {
        const entries: unknown = (raw as Record<string, unknown>)[field];
        if (!Array.isArray(entries)) {
            throw new RangeError(
                `deriveProtectionPrintDataLabel: result.${field} must be an array.`,
            );
        }
        for (const entry of entries as unknown[]) {
            if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
                throw new RangeError(
                    `deriveProtectionPrintDataLabel: result.${field} entries must be objects.`,
                );
            }
            const origin: unknown = (entry as Record<string, unknown>)['origin'];
            if (origin !== null && typeof origin !== 'string') {
                throw new RangeError(
                    `deriveProtectionPrintDataLabel: result.${field} entry origin must be a string or null.`,
                );
            }
            origins.push(origin);
        }
    }
    const has = (origin: string): boolean => origins.includes(origin);
    if (has('demo') && has('fixture')) {
        return 'mixed';
    }
    if (has('demo')) {
        return 'demo';
    }
    if (has('fixture')) {
        return 'fixture';
    }
    if (has('estimated')) {
        return 'estimated';
    }
    if (origins.includes(null)) {
        return 'mixed';
    }
    if (origins.every((origin) => origin === 'manual')) {
        return 'estimated';
    }
    return 'mixed';
}

/**
 * Build the protection section input for `createPrintReportPack`.
 * The returned section is always `available` HTML: a cannot-compute
 * gap prints as cannot-compute with the missing inputs named, which
 * is the honest printed state — it is not replaced by an unavailable
 * panel and never by zeros.
 */
export function buildProtectionCoveragePrintSection(
    options: ProtectionCoveragePrintSectionOptions,
): PrintReportPackSectionInput {
    const rawOptions: unknown = options;
    if (typeof rawOptions !== 'object' || rawOptions === null || Array.isArray(rawOptions)) {
        throw new RangeError('Protection print section options must be an object.');
    }
    for (const key of Object.keys(options)) {
        if (!(OPTION_KEYS as readonly string[]).includes(key)) {
            throw new RangeError(
                `Protection print section options has unknown field "${key}". ` +
                    'The data label is derived from provenance and cannot be supplied.',
            );
        }
    }
    if ((options as unknown as Record<string, unknown>)['coverageGapInput'] === undefined) {
        throw new RangeError('coverageGapInput is required.');
    }
    const asOfDate = options.asOfDate === undefined ? undefined : requireDate(options.asOfDate);
    const result = analyzeCoverageGap(options.coverageGapInput);
    return {
        id: PROTECTION_PRINT_SECTION_ID,
        title: PROTECTION_PRINT_SECTION_TITLE,
        sourceLabel: PROTECTION_PRINT_SOURCE_LABEL,
        dataLabel: deriveProtectionPrintDataLabel(result),
        ...(asOfDate === undefined ? {} : { asOfDate }),
        html: renderProtectionCoverageHtml(result, asOfDate),
        disclosures: [result.disclaimer, ...PROTECTION_PRINT_DISCLOSURES],
    };
}

/**
 * First-party section HTML for an analyzer result. Presentation
 * only: every figure is read from `result`, nothing is recomputed.
 * Deliberately NOT exported: the only supported entry point is
 * {@link buildProtectionCoveragePrintSection}, which runs the
 * analyzer itself, so no caller can render a fabricated result.
 * The dashboard print path renders the same canonical result with
 * its own first-party renderer (it cannot import this package at
 * runtime); a figure-for-figure parity test in
 * `apps/dashboard/coverage-gap-print.test.js` pins the two
 * renderings to identical figures so they cannot drift silently.
 */
function renderProtectionCoverageHtml(result: CoverageGapResult, asOfDate?: string): string {
    const needsRows = result.needsLines
        .map((line) => {
            const detail =
                line.key === 'income-replacement'
                    ? line.annualPaise === null || line.years === null
                        ? 'annual need × years — an input is missing (blank is not zero)'
                        : `${formatPaise(line.annualPaise)} × ${String(line.years)} years`
                    : line.provenanceLabel;
            const amount =
                line.amountPaise === null
                    ? 'cannot compute — line not entered (blank, not zero)'
                    : formatPaise(line.amountPaise);
            return `<tr><td>${escapeHtml(line.label)}</td><td>${escapeHtml(detail)}</td><td>${escapeHtml(amount)}</td></tr>`;
        })
        .join('\n');
    const counted = result.policies.filter((policy) => policy.countedToward !== null);
    const excluded = result.policies.filter((policy) => policy.countedToward === null);
    const policyItem = (policy: CoverageGapResult['policies'][number], note: string): string =>
        `<li>${escapeHtml(policy.policyName ?? policy.id)} ` +
        `(${escapeHtml(policy.insurer ?? 'insurer not recorded')}, ${escapeHtml(policy.policyType)}, ` +
        `${escapeHtml(policy.status)}, insured: ${escapeHtml(policy.insuredLabel)}) — sum assured ` +
        `${policy.sumAssuredPaise === null ? 'not recorded' : formatPaise(policy.sumAssuredPaise)}; ` +
        `${escapeHtml(note)}; ${escapeHtml(policy.provenanceLabel)}</li>`;
    const assetItems = result.earmarkedAssets
        .map(
            (asset) =>
                `<li>${escapeHtml(asset.label)} — ` +
                `${asset.valuePaise === null ? 'value not recorded' : formatPaise(asset.valuePaise)} ` +
                `(${escapeHtml(asset.basis ?? 'basis not recorded')}, ` +
                `${asset.asOf === null ? 'as-of not recorded' : `as of ${escapeHtml(asset.asOf)}`}); ` +
                `${escapeHtml(asset.provenanceLabel)}</li>`,
        )
        .join('\n');
    const labelItems = result.coverByInsuredLabel
        .map(
            (group) =>
                `<li>${escapeHtml(group.insuredLabel)}: life cover ` +
                `${group.lifeCoverPaise === null ? 'cannot compute — a counted policy has no sum assured recorded' : formatPaise(group.lifeCoverPaise)}; ` +
                `health cover ` +
                `${group.healthCoverPaise === null ? 'cannot compute — a counted policy has no sum assured recorded' : formatPaise(group.healthCoverPaise)}</li>`,
        )
        .join('\n');
    const warnings = result.inputOriginWarnings
        .map((warning) => `<p role="note">${escapeHtml(warning)}</p>`)
        .join('\n');
    const gapText =
        result.gapPaise === null
            ? 'cannot compute — see the missing inputs below'
            : result.gapPaise < 0
              ? `${formatPaise(result.gapPaise)} (arithmetic surplus under the same formula; not a verdict on cover)`
              : formatPaise(result.gapPaise);
    const health = result.health;
    const asOfLine =
        asOfDate === undefined
            ? '<p>As-of: not recorded for this section.</p>'
            : `<p>As of <time datetime="${escapeHtml(asOfDate)}">${escapeHtml(asOfDate)}</time>.</p>`;

    return `<section aria-label="Protection coverage gap">
<p role="note"><strong>${escapeHtml(result.disclaimer)}</strong></p>
${warnings}
${asOfLine}
<h3>Life coverage gap</h3>
<p>Formula: ${escapeHtml(result.formula)}</p>
<div class="table-wrap"><table>
<thead><tr><th scope="col">Needs line (owner-entered)</th><th scope="col">Inputs</th><th scope="col">Amount</th></tr></thead>
<tbody>
${needsRows}
</tbody>
</table></div>
<p>Total needs: ${result.totalNeedsPaise === null ? 'cannot compute — a needs line is missing' : formatPaise(result.totalNeedsPaise)}.
Existing life cover (active life / term-life only): ${result.existingLifeCoverPaise === null ? 'cannot compute — a counted policy has no sum assured recorded' : formatPaise(result.existingLifeCoverPaise)}.
Earmarked assets: ${result.earmarkedAssetsPaise === null ? 'cannot compute — a selected asset has no recorded value' : formatPaise(result.earmarkedAssetsPaise)}.</p>
<p>Gap: ${escapeHtml(gapText)}</p>
${missingListHtml(result.lifeMissingInputs)}
<h3>Counted policies</h3>
<ul>
${counted.map((policy) => policyItem(policy, `counts toward ${String(policy.countedToward)}`)).join('\n') || '<li>No recorded policies count toward either section.</li>'}
</ul>
<h3>Excluded policies</h3>
<ul>
${excluded.map((policy) => policyItem(policy, policy.exclusionReason ?? 'excluded')).join('\n') || '<li>No recorded policies were excluded.</li>'}
</ul>
<h3>Earmarked assets</h3>
<ul>
${assetItems || '<li>None selected.</li>'}
</ul>
<h3>Cover by insured label (exactly as recorded)</h3>
<ul>
${labelItems || '<li>No counted cover recorded.</li>'}
</ul>
<h3>Health cover vs owner-set target</h3>
<p>Formula: ${escapeHtml(health.formula)}</p>
<p>Recorded health cover (active health policies only): ${health.recordedHealthCoverPaise === null ? 'cannot compute — a counted policy has no sum assured recorded' : formatPaise(health.recordedHealthCoverPaise)}.
Owner-set target: ${health.ownerHealthTargetPaise === null ? 'not set' : formatPaise(health.ownerHealthTargetPaise)} (${escapeHtml(health.targetProvenanceLabel)}).
Difference (recorded minus target, arithmetic only): ${health.differencePaise === null ? 'cannot compute — see the missing inputs below' : formatPaise(health.differencePaise)}.</p>
${missingListHtml(health.missingInputs)}
<h3>Assumptions</h3>
<ul>
${result.assumptions.map((assumption) => `<li>${escapeHtml(assumption)}</li>`).join('\n')}
</ul>
</section>`;
}

function missingListHtml(missingInputs: CoverageGapResult['lifeMissingInputs']): string {
    if (missingInputs.length === 0) {
        return '';
    }
    const items = missingInputs
        .map((missing) => `<li>cannot compute — missing ${escapeHtml(missing.label)}</li>`)
        .join('\n');
    return `<ul>\n${items}\n</ul>`;
}

/** Integer paise as ₹ with Indian digit grouping; null never reaches here. */
function formatPaise(paise: number): string {
    const sign = paise < 0 ? '-' : '';
    const absolute = Math.abs(paise);
    return (
        `${sign}₹${Math.floor(absolute / 100).toLocaleString('en-IN')}.` +
        String(absolute % 100).padStart(2, '0')
    );
}

function requireDate(value: unknown): string {
    if (typeof value !== 'string' || !DATE_PATTERN.test(value)) {
        throw new RangeError('Section as-of date must be a YYYY-MM-DD date.');
    }
    const parsed = new Date(`${value}T00:00:00.000Z`);
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
        throw new RangeError('Section as-of date must be a real calendar date.');
    }
    return value;
}

function escapeHtml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
