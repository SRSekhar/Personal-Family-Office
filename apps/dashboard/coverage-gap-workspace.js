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
 *
 * Phase 3 N5 adds the print-pack panel: the analysed result is
 * composed into the WP30-16 print pack through the existing
 * generate-on-demand route (`coverage-gap-print.js`), previewed as
 * the literal generated document, and printed by hand. Nothing is
 * persisted and no external transmission is added.
 */
import {
    analyzeCoverageGapForWorkspace,
    emptyCoverageGapInputs,
    parseCoverageGapForm,
    partitionEarmarkSelections,
    validateCoverageGapInputs,
} from './coverage-gap.js';
import {
    buildProtectionPrintPackRequest,
    generateProtectionPrintPack,
    todayIstDate,
} from './coverage-gap-print.js';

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

/**
 * Print-pack panel (Phase 3 N5, generate-on-demand): section
 * selection for the protection section, the explicit unavailable
 * panel for other report sections, household-label entry for the
 * cover (no invented default), preview of the literal generated
 * pack, and print. The data label is derived from provenance in
 * `coverage-gap-print.js`; there is no label choice here.
 */
export function renderCoverageGapPrintPanelHtml(asOfDate = todayIstDate()) {
    return `<section aria-label="Protection print pack" data-coverage-gap-print>
        <h3>Print pack — protection section</h3>
        <p>Generate a print pack containing the coverage-gap section above:
        formula, every input, counted and excluded policies, the
        professional-validation banner, provenance label and disclosures.
        The pack is generated on demand and nothing is persisted; print or
        share it by hand. A cannot-compute gap prints as cannot-compute
        naming the missing inputs, never as zero.</p>
        <label><input type="checkbox" name="protectionPrintSection" checked disabled>
            Protection — coverage gap (arithmetic only)</label>
        <p role="note">Other report sections: unavailable in this print
        action yet. They are included in the pack as an explicit
        unavailable section with that reason, never omitted.</p>
        <label>Household label for the pack cover (owner-entered)
            <input name="protectionPrintHouseholdLabel" type="text" value=""></label>
        <p>Pack as-of date: ${escapeHtml(asOfDate)} (today, IST). The
        protection section prints its as-of as not recorded unless the
        source records one.</p>
        <button type="button" data-coverage-gap-print-generate>Generate print pack preview</button>
        <button type="button" data-coverage-gap-print-print disabled>Print generated pack</button>
        <p data-coverage-gap-print-status aria-live="polite"></p>
        <iframe class="report-preview" title="Protection print pack preview"
            sandbox="" hidden data-coverage-gap-print-preview></iframe>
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
        ${renderCoverageGapPrintPanelHtml()}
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
    // The print pack always reflects the latest analysed result.
    // ANY form input (needs lines, health target, earmark picks,
    // household label) and any re-analysis invalidate a previously
    // generated pack, so a stale preview can never be printed as
    // current. A generation token additionally supersedes an
    // in-flight generate: its late response is discarded when the
    // inputs moved on while it was pending.
    let currentResult = null;
    let packGeneration = 0;
    try {
        currentResult = analyzeCoverageGapForWorkspace({
            inputs: options.inputs ?? emptyCoverageGapInputs(),
            insurancePolicies: options.insurancePolicies ?? [],
            assetOptions: options.assetOptions ?? [],
        });
    } catch {
        currentResult = null;
    }
    let generatedPackHtml = null;
    const printStatus = root.querySelector('[data-coverage-gap-print-status]');
    const printPreview = root.querySelector('[data-coverage-gap-print-preview]');
    const printButton = root.querySelector('[data-coverage-gap-print-print]');
    const invalidatePack = (message) => {
        packGeneration += 1;
        generatedPackHtml = null;
        if (printPreview) {
            printPreview.srcdoc = '';
            printPreview.hidden = true;
        }
        if (printButton) printButton.disabled = true;
        if (printStatus && message) printStatus.textContent = message;
    };
    const onFormInput = () => {
        invalidatePack('Inputs changed; generate the print pack again for the current result.');
    };
    form.addEventListener('input', onFormInput);
    form.addEventListener('change', onFormInput);
    const householdLabelInput = root.querySelector(
        'input[name="protectionPrintHouseholdLabel"]',
    );
    if (householdLabelInput) householdLabelInput.addEventListener('input', onFormInput);
    const generateButton = root.querySelector('[data-coverage-gap-print-generate]');
    if (generateButton) {
        generateButton.addEventListener('click', async () => {
            // Capture the generation and result this request is for;
            // if either is superseded while the request is in
            // flight, the late response (or error) is discarded and
            // the invalidation message stands.
            packGeneration += 1;
            const generation = packGeneration;
            const capturedResult = currentResult;
            const superseded = () =>
                generation !== packGeneration || capturedResult !== currentResult;
            try {
                if (capturedResult === null) {
                    throw new Error(
                        'Analyse the coverage gap first; there is no result to print yet.',
                    );
                }
                const householdLabel =
                    root.querySelector('input[name="protectionPrintHouseholdLabel"]')?.value ?? '';
                const request = buildProtectionPrintPackRequest({
                    result: capturedResult,
                    sectionHtml: renderCoverageGapResultHtml(capturedResult),
                    householdLabel,
                    asOfDate: todayIstDate(),
                });
                const pack = await generateProtectionPrintPack(
                    request,
                    options.fetchImpl ?? fetch,
                );
                if (superseded()) return;
                generatedPackHtml = pack.html;
                if (printPreview) {
                    // Preview is the literal generated pack document,
                    // byte-identical to what Print sends to the printer.
                    printPreview.srcdoc = pack.html;
                    printPreview.hidden = false;
                }
                if (printButton) printButton.disabled = false;
                if (printStatus) {
                    printStatus.textContent =
                        'Print pack generated on demand; nothing was persisted. ' +
                        'Preview below is exactly what prints.';
                }
            } catch (error) {
                if (superseded()) return;
                invalidatePack(
                    error instanceof Error
                        ? error.message
                        : 'The print pack could not be generated.',
                );
            }
        });
    }
    if (printButton) {
        printButton.addEventListener('click', () => {
            if (generatedPackHtml === null) return;
            const printWindow = window.open('', '_blank');
            if (!printWindow) {
                if (printStatus) {
                    printStatus.textContent =
                        'Allow pop-ups for this local dashboard to print the generated pack.';
                }
                return;
            }
            printWindow.opener = null;
            printWindow.document.open();
            printWindow.document.write(generatedPackHtml);
            printWindow.document.close();
            printWindow.setTimeout(() => {
                if (!printWindow.closed) {
                    printWindow.focus();
                    printWindow.print();
                }
            }, 250);
        });
    }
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
            currentResult = result;
            invalidatePack('Inputs changed; generate the print pack again for the current result.');
            if (resultRoot) resultRoot.innerHTML = renderCoverageGapResultHtml(result);
            if (output) output.textContent = 'Coverage gap analysed from the inputs shown.';
            if (typeof options.onSaveInputs === 'function') options.onSaveInputs(inputs);
        } catch (error) {
            // A failed re-analysis means the form no longer matches
            // the analysed result; any generated pack is stale.
            invalidatePack('Inputs changed; generate the print pack again for the current result.');
            if (output) {
                output.textContent = error instanceof Error
                    ? error.message : 'The coverage gap could not be analysed.';
            }
        }
    });
}
