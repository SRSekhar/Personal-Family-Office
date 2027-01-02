/**
 * Coverage-gap workspace (WP30-12-B): needs-line editor,
 * earmarked-asset picker, and result rendering over
 * `coverage-gap.js` and the canonical calculator (12-A, #688).
 *
 * Every needs field starts blank unless the owner previously saved
 * an input; nothing is prefilled from income, liabilities, or
 * goals, and no default, multiple, or formula beyond the ruled
 * needs lines is applied. A blank line renders cannot-compute
 * naming the line; an explicitly entered zero is shown as ₹0.00
 * (owner-entered). The formula and every input render beside the
 * result, excluded policies are listed with reasons, and the
 * professional-validation banner is always present. A negative
 * gap is arithmetic surplus under the same formula — no verdict,
 * no sign colouring, no policy/insurer/purchase recommendation.
 *
 * Shell mounting (nav, app.js backup wiring, journey) is
 * WP30-12-C; until then the shell slice mounts this via
 * `mountCoverageGapWorkspace(root, options)`, passing recorded
 * insurance policies and recorded-asset options in. This module
 * stores nothing itself: saved owner inputs leave through
 * `onSaveInputs`.
 */
import {
    analyzeCoverageGapForWorkspace,
    emptyCoverageGapInputs,
    parseCoverageGapForm,
    partitionEarmarkSelections,
    validateCoverageGapInputs,
} from './coverage-gap.js';

export function escapeHtml(value) {
    return String(value)
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;');
}

export function formatPaise(paise) {
    if (paise === null || paise === undefined) return 'cannot compute — not recorded';
    const sign = paise < 0 ? '-' : '';
    const absolute = Math.abs(paise);
    return `${sign}₹${Math.floor(absolute / 100).toLocaleString('en-IN')}.${String(absolute % 100).padStart(2, '0')}`;
}

/** Rupees text for a saved paise value; blank when the line is missing. */
function rupeesText(paise) {
    if (paise === null || paise === undefined) return '';
    return `${Math.floor(paise / 100)}.${String(paise % 100).padStart(2, '0')}`;
}

const NEEDS_FIELDS = [
    ['incomeReplacementAnnual', 'incomeReplacementAnnualPaise',
        'Income replacement — annual need (₹, owner-entered)'],
    ['incomeReplacementYears', 'incomeReplacementYears',
        'Income replacement — years (owner-entered)'],
    ['outstandingLiabilities', 'outstandingLiabilitiesPaise',
        'Outstanding liabilities provision (₹, owner-entered)'],
    ['goalEducationProvisions', 'goalEducationProvisionsPaise',
        'Goal / education provisions (₹, owner-entered)'],
    ['finalExpenses', 'finalExpensesPaise',
        'Final expenses provision (₹, owner-entered)'],
];

/**
 * The needs-line editor. Saved owner inputs are shown exactly as
 * entered (an explicit zero shows as 0.00); a line never entered
 * stays blank — blank and zero are distinct states, and no field
 * is prefilled from any other record.
 */
export function renderCoverageGapFormHtml(inputs = emptyCoverageGapInputs(), assetOptions = []) {
    const validated = validateCoverageGapInputs(inputs);
    const fields = NEEDS_FIELDS.map(([name, field, label]) => {
        const value = field === 'incomeReplacementYears'
            ? (validated.needs[field] === null ? '' : String(validated.needs[field]))
            : rupeesText(validated.needs[field]);
        return `<label>${escapeHtml(label)}
            <input name="${name}" type="text" inputmode="decimal" value="${escapeHtml(value)}"></label>`;
    }).join('');
    const { missingIds } = partitionEarmarkSelections(validated, assetOptions);
    const assetRows = assetOptions.map((option) => {
        const checked = validated.earmarkedAssetIds.includes(option.id) ? ' checked' : '';
        const value = option.valuePaise === null || option.valuePaise === undefined
            ? 'value not recorded'
            : formatPaise(option.valuePaise);
        const basis = option.basis === undefined ? 'basis not recorded' : option.basis;
        const asOf = option.asOf === undefined ? 'as-of not recorded' : `as of ${option.asOf}`;
        return `<label><input type="checkbox" name="earmarkedAssetIds" value="${escapeHtml(option.id)}"${checked}>
            ${escapeHtml(option.label)} — ${escapeHtml(value)} (${escapeHtml(basis)}, ${escapeHtml(asOf)})</label>`;
    }).join('');
    const missingRows = missingIds.map((id) => `<label><input type="checkbox" name="earmarkedAssetIds" value="${escapeHtml(id)}" checked>
            ${escapeHtml(id)} — selected earlier, but no longer matches a recorded asset; uncheck to remove the selection</label>`).join('');
    return `<form data-coverage-gap-form>
        <h3>Coverage gap — owner-entered needs</h3>
        <p>Every line is entered by you for this analysis. Nothing is prefilled
        from income, liabilities, or goals, and no multiple or default is applied.
        Leave a line blank when it is not entered yet (the gap then cannot
        compute, naming the line); enter 0 when you assessed that line as zero.</p>
        ${fields}
        <label>Owner-set health target (₹, optional — blank shows recorded health cover without a comparison)
            <input name="ownerHealthTarget" type="text" inputmode="decimal" value="${escapeHtml(rupeesText(validated.ownerHealthTargetPaise))}"></label>
        <fieldset><legend>Earmarked recorded assets (analyzer input only — selecting one creates no goal earmark and changes no record)</legend>
        ${assetRows || '<p>No recorded assets supplied to pick from.</p>'}
        ${missingRows}
        </fieldset>
        <button type="submit">Analyse coverage gap</button>
        <div data-coverage-gap-output aria-live="polite"></div>
    </form>`;
}

function missingListHtml(missingInputs) {
    if (missingInputs.length === 0) return '';
    const items = missingInputs.map((missing) => `<li>cannot compute — missing ${escapeHtml(missing.label)}</li>`).join('');
    return `<ul>${items}</ul>`;
}

/**
 * Result rendering: banner, formula, every input beside the
 * figure, counted and excluded policies, per-insured-label cover,
 * and the health comparison. Figures that cannot compute say so
 * and name the missing input; nothing is zero-filled or coloured
 * as a verdict.
 */
export function renderCoverageGapResultHtml(result) {
    const needsRows = result.needsLines.map((line) => {
        const detail = line.key === 'income-replacement'
            ? (line.annualPaise === null || line.years === null
                ? 'annual need × years — an input is missing'
                : `${formatPaise(line.annualPaise)} × ${line.years} years`)
            : escapeHtml(line.provenanceLabel);
        return `<tr><td>${escapeHtml(line.label)}</td><td>${escapeHtml(detail)}</td>
            <td>${line.amountPaise === null ? 'cannot compute — line not entered' : formatPaise(line.amountPaise)}</td></tr>`;
    }).join('');
    const counted = result.policies.filter((policy) => policy.countedToward !== null);
    const excluded = result.policies.filter((policy) => policy.countedToward === null);
    const policyRow = (policy, note) => `<li>${escapeHtml(policy.policyName ?? policy.id)} (${escapeHtml(policy.insurer ?? 'insurer not recorded')},
        ${escapeHtml(policy.policyType)}, ${escapeHtml(policy.status)}, insured: ${escapeHtml(policy.insuredLabel)}) —
        sum assured ${policy.sumAssuredPaise === null ? 'not recorded' : formatPaise(policy.sumAssuredPaise)};
        ${escapeHtml(note)}; ${escapeHtml(policy.provenanceLabel)}</li>`;
    const assetRows = result.earmarkedAssets.map((asset) => `<li>${escapeHtml(asset.label)} —
        ${asset.valuePaise === null ? 'value not recorded' : formatPaise(asset.valuePaise)}
        (${escapeHtml(asset.basis ?? 'basis not recorded')}, ${escapeHtml(asset.asOf === null ? 'as-of not recorded' : `as of ${asset.asOf}`)});
        ${escapeHtml(asset.provenanceLabel)}</li>`).join('');
    const labelRows = result.coverByInsuredLabel.map((group) => `<li>${escapeHtml(group.insuredLabel)}:
        life cover ${group.lifeCoverPaise === null ? 'cannot compute — a counted policy has no sum assured recorded' : formatPaise(group.lifeCoverPaise)};
        health cover ${group.healthCoverPaise === null ? 'cannot compute — a counted policy has no sum assured recorded' : formatPaise(group.healthCoverPaise)}</li>`).join('');
    const warnings = result.inputOriginWarnings.map((warning) => `<p role="note">${escapeHtml(warning)}</p>`).join('');
    const assumptions = result.assumptions.map((assumption) => `<li>${escapeHtml(assumption)}</li>`).join('');
    const gapText = result.gapPaise === null
        ? 'cannot compute — see the missing inputs below'
        : result.gapPaise < 0
            ? `${formatPaise(result.gapPaise)} (arithmetic surplus under the same formula; not a verdict on cover)`
            : formatPaise(result.gapPaise);
    const health = result.health;
    return `<section aria-label="Coverage-gap result">
        <p role="note"><strong>${escapeHtml(result.disclaimer)}</strong></p>
        ${warnings}
        <h4>Life coverage gap</h4>
        <p>Formula: ${escapeHtml(result.formula)}</p>
        <table><thead><tr><th>Needs line (owner-entered)</th><th>Inputs</th><th>Amount</th></tr></thead>
        <tbody>${needsRows}</tbody></table>
        <p>Total needs: ${result.totalNeedsPaise === null ? 'cannot compute — a needs line is missing' : formatPaise(result.totalNeedsPaise)}.
        Existing life cover (active life / term-life only): ${result.existingLifeCoverPaise === null ? 'cannot compute — a counted policy has no sum assured recorded' : formatPaise(result.existingLifeCoverPaise)}.
        Earmarked assets: ${result.earmarkedAssetsPaise === null ? 'cannot compute — a selected asset has no recorded value' : formatPaise(result.earmarkedAssetsPaise)}.</p>
        <p>Gap: ${escapeHtml(gapText)}</p>
        ${missingListHtml(result.lifeMissingInputs)}
        <h4>Counted policies</h4>
        <ul>${counted.map((policy) => policyRow(policy, `counts toward ${policy.countedToward}`)).join('') || '<li>No recorded policies count toward either section.</li>'}</ul>
        <h4>Excluded policies</h4>
        <ul>${excluded.map((policy) => policyRow(policy, policy.exclusionReason)).join('') || '<li>No recorded policies were excluded.</li>'}</ul>
        <h4>Earmarked assets</h4>
        <ul>${assetRows || '<li>None selected.</li>'}</ul>
        <h4>Cover by insured label (exactly as recorded)</h4>
        <ul>${labelRows || '<li>No counted cover recorded.</li>'}</ul>
        <h4>Health cover vs owner-set target</h4>
        <p>Formula: ${escapeHtml(health.formula)}</p>
        <p>Recorded health cover (active health policies only): ${health.recordedHealthCoverPaise === null ? 'cannot compute — a counted policy has no sum assured recorded' : formatPaise(health.recordedHealthCoverPaise)}.
        Owner-set target: ${health.ownerHealthTargetPaise === null ? 'not set' : formatPaise(health.ownerHealthTargetPaise)}.
        Difference (recorded minus target, arithmetic only): ${health.differencePaise === null ? 'cannot compute — see the missing inputs below' : formatPaise(health.differencePaise)}.</p>
        ${missingListHtml(health.missingInputs)}
        <h4>Assumptions</h4>
        <ul>${assumptions}</ul>
    </section>`;
}

export function renderCoverageGapWorkspaceHtml({
    inputs = emptyCoverageGapInputs(),
    insurancePolicies = [],
    assetOptions = [],
} = {}) {
    let resultHtml;
    try {
        resultHtml = renderCoverageGapResultHtml(
            analyzeCoverageGapForWorkspace({ inputs, insurancePolicies, assetOptions }),
        );
    } catch (error) {
        resultHtml = `<p role="note">${escapeHtml(error instanceof Error ? error.message : 'The coverage gap could not be analysed.')}</p>`;
    }
    return `<div data-coverage-gap-workspace>
        <h2>Coverage gap</h2>
        ${renderCoverageGapFormHtml(inputs, assetOptions)}
        <div data-coverage-gap-result>${resultHtml}</div>
    </div>`;
}

/**
 * Mount into a shell-provided root element. On submit the form is
 * parsed (blank stays missing, explicit zero honoured), analysed
 * by the canonical calculator, and the validated owner inputs are
 * handed to `onSaveInputs` when supplied; this module persists
 * nothing itself.
 */
export function mountCoverageGapWorkspace(root, options = {}) {
    root.innerHTML = renderCoverageGapWorkspaceHtml(options);
    const form = root.querySelector('[data-coverage-gap-form]');
    if (!form) return;
    form.addEventListener('submit', (event) => {
        event.preventDefault();
        const output = form.querySelector('[data-coverage-gap-output]');
        const resultRoot = root.querySelector('[data-coverage-gap-result]');
        const raw = {};
        for (const [name] of NEEDS_FIELDS) raw[name] = form.elements[name]?.value ?? '';
        raw.ownerHealthTarget = form.elements.ownerHealthTarget?.value ?? '';
        raw.earmarkedAssetIds = [...form.querySelectorAll('input[name="earmarkedAssetIds"]:checked')]
            .map((checkbox) => checkbox.value);
        try {
            const inputs = parseCoverageGapForm(raw);
            const result = analyzeCoverageGapForWorkspace({
                inputs,
                insurancePolicies: options.insurancePolicies ?? [],
                assetOptions: options.assetOptions ?? [],
            });
            if (resultRoot) resultRoot.innerHTML = renderCoverageGapResultHtml(result);
            if (output) output.textContent = 'Coverage gap analysed from the inputs shown.';
            if (typeof options.onSaveInputs === 'function') options.onSaveInputs(inputs);
        } catch (error) {
            if (output) {
                output.textContent = error instanceof Error
                    ? error.message : 'The coverage gap could not be analysed.';
            }
        }
    });
}
