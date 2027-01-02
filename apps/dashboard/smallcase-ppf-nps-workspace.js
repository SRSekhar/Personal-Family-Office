/**
 * Smallcase basket + PPF/NPS what-if workspace (WP30-07-B).
 *
 * Renders basket drift, PPF/NPS account cards, and the
 * owner-assumption what-if form over `smallcase-ppf-nps.js`.
 * Every assumption field starts empty and no frequency, timing,
 * basis, or crediting option is preselected: a blank field blocks
 * the run with the missing inputs named (missing is not zero),
 * and an entered zero is honoured. Results always show the full
 * assumption set beside the figures with the label
 * "owner assumption — not a statutory rate/rule".
 *
 * Shell mounting (nav, app.js backup wiring, journey) is
 * WP30-07-C after WP30-05-A/16-A; until then the shell slice
 * mounts this via `mountSmallcasePpfNpsWorkspace(root, options)`.
 * This module stores nothing itself: callers pass records and
 * receive saved-run objects through `onSaveRun`.
 */
import {
    OWNER_ASSUMPTION_LABEL,
    analyzeSmallcaseBasket,
    projectOwnerAssumptionWhatIf,
    summarizePpfNpsAccount,
    validatePpfNpsAccountRecord,
    validateSmallcaseBasket,
} from './smallcase-ppf-nps.js';
import { parseExactPaiseText } from './exact-paise.js';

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

function formatBasisPoints(bp) {
    return bp === null || bp === undefined
        ? 'cannot compute'
        : `${(bp / 100).toFixed(2)}% (${bp} bp)`;
}

export function renderBasketHtml(basket) {
    const analysis = analyzeSmallcaseBasket(basket);
    const rows = analysis.constituents
        .map(
            (c) => `<tr>
        <td>${escapeHtml(c.label)}</td>
        <td>${escapeHtml(c.sourceKind)}</td>
        <td>${formatBasisPoints(c.targetWeightBasisPoints)}</td>
        <td>${c.currentValuePaise === null ? 'not recorded' : formatPaise(c.currentValuePaise)}</td>
        <td>${escapeHtml(c.valueAsOf ?? 'as-of not recorded')}</td>
        <td>${escapeHtml(c.valuationBasis)}</td>
        <td>${formatBasisPoints(c.currentWeightBasisPoints)}</td>
        <td>${c.driftBasisPoints === null ? 'cannot compute' : `${c.driftBasisPoints > 0 ? '+' : ''}${c.driftBasisPoints} bp`}</td>
        <td>${escapeHtml(c.wealthTotalsNote)}</td>
    </tr>`,
        )
        .join('');
    return `<section aria-label="Smallcase basket ${escapeHtml(analysis.name)}">
        <h3>${escapeHtml(analysis.name)}</h3>
        <p>Target status: ${escapeHtml(analysis.targetStatus)} (targets sum to ${analysis.targetTotalBasisPoints} bp).
        Basket total: ${analysis.totalCurrentValuePaise === null ? 'cannot compute' : formatPaise(analysis.totalCurrentValuePaise)}.
        A basket is a grouping over existing holdings and adds ${formatPaise(analysis.additionalWealthTotalsPaise)} to wealth totals;
        manual constituents (${analysis.manualExcludedValuePaise === null ? 'cannot compute' : formatPaise(analysis.manualExcludedValuePaise)})
        are excluded from wealth totals until also recorded as holdings.</p>
        ${analysis.unavailableReason ? `<p role="note">${escapeHtml(analysis.unavailableReason)}</p>` : ''}
        <table><thead><tr><th>Constituent</th><th>Source</th><th>Target</th><th>Value</th>
        <th>As of</th><th>Basis</th><th>Current weight</th><th>Drift</th><th>Wealth totals</th></tr></thead>
        <tbody>${rows}</tbody></table>
    </section>`;
}

export function renderAccountCardHtml(record, holding, today) {
    const card = summarizePpfNpsAccount(record, holding, today);
    const contributions =
        card.contributions.length === 0
            ? '<li>No contributions recorded.</li>'
            : card.contributions
                  .map(
                      (c) =>
                          `<li>${escapeHtml(c.date)} — ${formatPaise(c.amountPaise)} (${escapeHtml(c.sourceNote)})</li>`,
                  )
                  .join('');
    return `<section aria-label="${escapeHtml(card.schemeLabel.toUpperCase())} account card">
        <h3>${escapeHtml(card.schemeLabel.toUpperCase())} account</h3>
        <p>Recorded balance: ${formatPaise(card.balancePaise)}
        <span>(${escapeHtml(card.valuationBasis)} — ${escapeHtml(card.valuationSource)})</span></p>
        <p>Statement as of: ${escapeHtml(card.statementAsOfLabel)}${card.statementAgeDays === null ? '' : ` (${card.statementAgeDays} days before today; no freshness threshold is applied — judge for yourself)`}</p>
        <p>Contributions recorded: ${card.contributionCount}, totalling ${formatPaise(card.contributionsTotalPaise)}.
        Balance minus contributions: ${formatPaise(card.balanceMinusContributionsPaise)}. ${escapeHtml(card.differenceNote)}</p>
        <ul>${contributions}</ul>
    </section>`;
}

const WHAT_IF_FIELDS = [
    ['openingBalance', 'Opening balance (₹)', 'text'],
    [
        'openingBalanceBasis',
        'Opening balance basis',
        'select:verified,manual-estimate,owner-entered',
    ],
    ['openingBalanceAsOf', 'Opening balance as of (YYYY-MM-DD)', 'text'],
    ['contributionAmount', 'Contribution amount (₹)', 'text'],
    ['contributionFrequency', 'Contribution frequency', 'select:monthly,quarterly,annual,one-off'],
    ['contributionTiming', 'Contribution timing', 'select:period-start,period-end'],
    ['startDate', 'Start date (YYYY-MM-DD)', 'text'],
    ['horizonMonths', 'Horizon (months)', 'text'],
    ['assumedAnnualRatePercent', 'Assumed annual rate (%) — owner assumption', 'text'],
    [
        'creditingConvention',
        'Compounding / crediting convention',
        'select:monthly,quarterly,annual',
    ],
];

/**
 * The what-if form. Every field is empty and every select's only
 * selected option is the empty placeholder: no rate, frequency,
 * timing, basis, or convention is prefilled or preselected.
 */
export function renderWhatIfFormHtml() {
    const fields = WHAT_IF_FIELDS.map(([name, label, kind]) => {
        if (kind.startsWith('select:')) {
            const options = kind
                .slice('select:'.length)
                .split(',')
                .map((option) => `<option value="${option}">${option}</option>`)
                .join('');
            return `<label>${escapeHtml(label)}
                <select name="${name}" required><option value="" selected>Choose…</option>${options}</select></label>`;
        }
        return `<label>${escapeHtml(label)}
            <input name="${name}" type="text" inputmode="decimal" value="" required></label>`;
    }).join('');
    return `<form data-smallcase-ppf-nps-what-if>
        <h3>PPF / NPS what-if — ${escapeHtml(OWNER_ASSUMPTION_LABEL)}</h3>
        <p>Every parameter is owner-entered for this run. Nothing is prefilled with a
        claimed current rate, and no statutory limit, maturity, withdrawal, annuity,
        or tax rule is applied.</p>
        ${fields}
        <button type="submit">Run what-if</button>
        <div data-what-if-output aria-live="polite"></div>
    </form>`;
}

/**
 * Parse raw form text into a what-if input, naming every missing
 * field. Blank is missing (never zero); an entered 0 is honoured.
 * Money is exact paise (sub-paise refused); the rate percent is
 * converted once to integer basis points, refusing finer precision.
 */
export function parseWhatIfForm(raw) {
    const missing = [];
    const text = (name) => {
        const value = typeof raw?.[name] === 'string' ? raw[name].trim() : '';
        if (value === '') missing.push(name);
        return value;
    };
    const values = {};
    for (const [name] of WHAT_IF_FIELDS) values[name] = text(name);
    if (missing.length > 0) {
        throw new Error(
            `cannot compute — missing ${missing.join(', ')}; every assumption is ` +
                'owner-entered, none is defaulted. An explicit zero is honoured.',
        );
    }
    const ratePercent = values.assumedAnnualRatePercent;
    if (!/^-?\d+(\.\d{1,2})?$/.test(ratePercent)) {
        throw new Error(
            'assumedAnnualRatePercent must be a percent with at most two decimal places ' +
                '(converted once to integer basis points; finer precision is refused, not rounded).',
        );
    }
    const horizonMonths = Number(values.horizonMonths);
    if (!Number.isSafeInteger(horizonMonths)) {
        throw new Error('horizonMonths must be a whole number of months.');
    }
    return {
        openingBalancePaise: parseExactPaiseText(values.openingBalance, 'Opening balance'),
        openingBalanceBasis: values.openingBalanceBasis,
        openingBalanceAsOf: values.openingBalanceAsOf,
        contributionAmountPaise: parseExactPaiseText(
            values.contributionAmount,
            'Contribution amount',
        ),
        contributionFrequency: values.contributionFrequency,
        contributionTiming: values.contributionTiming,
        startDate: values.startDate,
        horizonMonths,
        assumedAnnualRateBasisPoints: Math.round(Number(ratePercent) * 100),
        creditingConvention: values.creditingConvention,
    };
}

export function renderWhatIfResultHtml(result) {
    const a = result.assumptions;
    const rows = result.periods
        .map(
            (row) => `<tr><td>${row.periodIndex}</td>
        <td>${escapeHtml(row.periodEndDate)}</td><td>${formatPaise(row.contributionPaise)}</td>
        <td>${formatPaise(row.interestCreditedPaise)}</td>
        <td>${formatPaise(row.closingBalancePaise)}</td></tr>`,
        )
        .join('');
    return `<section aria-label="What-if result">
        <p><strong>${escapeHtml(result.assumptionLabel)}</strong>. Advisory only.</p>
        <p>Assumptions (owner-entered, saved verbatim with this run): opening
        ${formatPaise(a.openingBalancePaise)} (${escapeHtml(a.openingBalanceBasis)}, as of
        ${escapeHtml(a.openingBalanceAsOf)}); contribution ${formatPaise(a.contributionAmountPaise)}
        ${escapeHtml(a.contributionFrequency)} at ${escapeHtml(a.contributionTiming)} from
        ${escapeHtml(a.startDate)} for ${a.horizonMonths} months; assumed annual rate
        ${(a.assumedAnnualRateBasisPoints / 100).toFixed(2)}% (${a.assumedAnnualRateBasisPoints} bp);
        crediting ${escapeHtml(a.creditingConvention)}.</p>
        <p>Final value ${formatPaise(result.finalValuePaise)} on ${escapeHtml(result.endDate)};
        contributions ${formatPaise(result.totalContributionsPaise)};
        interest credited under the assumption ${formatPaise(result.totalInterestCreditedPaise)}.</p>
        <table><thead><tr><th>Period</th><th>Ends</th><th>Contribution</th>
        <th>Interest credited</th><th>Closing balance</th></tr></thead><tbody>${rows}</tbody></table>
    </section>`;
}

export function renderSavedRunsHtml(runs) {
    if (!runs || runs.length === 0) return '<p>No saved what-if runs.</p>';
    return `<ul>${runs
        .map(
            (run) => `<li>${escapeHtml(run.label)}
        (${escapeHtml(run.schemeLabel)}, saved ${escapeHtml(run.savedAt)}):
        final ${formatPaise(run.result.finalValuePaise)} on ${escapeHtml(run.result.endDate)}
        — ${escapeHtml(run.result.assumptionLabel)}; assumed rate
        ${(run.input.assumedAnnualRateBasisPoints / 100).toFixed(2)}%,
        contribution ${formatPaise(run.input.contributionAmountPaise)}
        ${escapeHtml(run.input.contributionFrequency)}.</li>`,
        )
        .join('')}</ul>`;
}

/**
 * N6 create-basket + manual PPF/NPS entry (Phase 3).
 *
 * A basket is created only from constituents the owner picks or
 * enters here: recorded holdings (value, as-of, and basis echoed
 * from the recorded holding, never re-typed or upgraded) and/or
 * manual constituents (label, owner value, as-of, basis). Target
 * weights are integer basis points: exactly 10,000 bp is
 * `complete`, anything else is saved explicitly as
 * `incomplete-targets` with drift cannot-compute — targets are
 * never normalised. A blank target is missing (refused by name),
 * an entered 0 bp is honoured. A manual constituent with a blank
 * value is saved as not recorded (`null`, never zero) and makes
 * weights/drift cannot-compute with the constituent named; manual
 * constituents are excluded from wealth totals until recorded as
 * holdings, and a basket adds nothing to wealth totals, so
 * underlying holdings are never double-counted. No statutory
 * PPF/NPS rule, external sync, or smallcase API exists here.
 */

function normalizeRecordedHoldings(recordedHoldings) {
    if (!Array.isArray(recordedHoldings)) return [];
    return recordedHoldings.map((holding) => ({
        id: String(holding?.id ?? ''),
        label: String(holding?.label ?? holding?.description ?? holding?.id ?? ''),
        assetClass: typeof holding?.assetClass === 'string' ? holding.assetClass : null,
        valuePaise: holding?.valuePaise ?? holding?.valueMinorUnits ?? null,
        valueAsOf: holding?.valueAsOf ?? holding?.asOf ?? null,
        valuationBasis: holding?.valuationBasis ?? null,
    }));
}

function holdingOptionLabel(holding) {
    const value =
        holding.valuePaise === null ? 'value not recorded' : formatPaise(holding.valuePaise);
    const asOf = holding.valueAsOf ?? 'as-of not recorded';
    const basis = holding.valuationBasis ?? 'basis not recorded';
    const assetClass = holding.assetClass ? `, ${holding.assetClass}` : '';
    return `${holding.label} (${value}, as of ${asOf}, ${basis}${assetClass})`;
}

export function renderConstituentRowHtml(recordedHoldings = [], index = 0) {
    const holdings = normalizeRecordedHoldings(recordedHoldings);
    const n = index + 1;
    const holdingOptions = holdings
        .map(
            (holding) =>
                `<option value="${escapeHtml(holding.id)}">${escapeHtml(holdingOptionLabel(holding))}</option>`,
        )
        .join('');
    return `<fieldset data-constituent-row>
        <legend>Constituent ${n}</legend>
        <label>Constituent ${n} source
            <select data-field="sourceKind" required>
                <option value="" selected>Choose…</option>
                <option value="recorded-holding">Recorded holding</option>
                <option value="manual">Manual constituent</option>
            </select></label>
        <label>Constituent ${n} recorded holding
            <select data-field="holdingId">
                <option value="" selected>Choose…</option>${holdingOptions}
            </select></label>
        <p>Recorded holdings contribute their recorded value, as-of, and basis exactly as
        recorded; the basket adds nothing to wealth totals, so a holding is counted once,
        where it sits.</p>
        <label>Constituent ${n} manual label
            <input data-field="label" type="text" value=""></label>
        <label>Constituent ${n} manual value (₹, blank = not recorded)
            <input data-field="value" type="text" inputmode="decimal" value=""></label>
        <label>Constituent ${n} manual value as of (YYYY-MM-DD)
            <input data-field="valueAsOf" type="text" value=""></label>
        <label>Constituent ${n} manual valuation basis
            <select data-field="valuationBasis">
                <option value="" selected>Choose…</option>
                <option value="verified">verified</option>
                <option value="manual-estimate">manual-estimate</option>
            </select></label>
        <p>Manual constituents are excluded from wealth totals until also recorded as holdings.</p>
        <label>Constituent ${n} target weight (basis points, 10000 bp = 100%)
            <input data-field="targetWeightBasisPoints" type="text" inputmode="numeric" value="" required></label>
        <button type="button" data-remove-constituent>Remove constituent ${n}</button>
    </fieldset>`;
}

export function renderCreateBasketFormHtml(recordedHoldings = []) {
    const holdings = normalizeRecordedHoldings(recordedHoldings);
    return `<form data-create-basket>
        <h3>Create basket</h3>
        <p>Pick recorded holdings and/or enter manual constituents, with owner-entered
        target weights in basis points. Targets summing to exactly 10000 bp are complete;
        any other sum is saved explicitly as incomplete-targets and drift cannot compute —
        targets are never normalised silently. A blank target is missing, not zero; an
        entered 0 bp is honoured.</p>
        ${holdings.length === 0 ? '<p>No recorded holdings are available to pick; manual constituents can still be entered, and they stay excluded from wealth totals until recorded as holdings.</p>' : ''}
        <label>Basket name
            <input name="basketName" type="text" value="" required></label>
        <div data-constituent-rows>${renderConstituentRowHtml(holdings, 0)}</div>
        <template data-constituent-row-template>${renderConstituentRowHtml(holdings, 0)}</template>
        <p data-target-sum aria-live="polite">Entered targets sum to 0 bp so far;
        status: incomplete-targets (10000 bp is complete).</p>
        <button type="button" data-add-constituent>Add constituent</button>
        <button type="submit">Create basket</button>
        <div data-create-basket-output aria-live="polite"></div>
    </form>`;
}

function rawText(value) {
    return typeof value === 'string' ? value.trim() : '';
}

function parseTargetBasisPoints(value, label) {
    const text = rawText(value);
    if (text === '') {
        throw new Error(
            `cannot compute — missing ${label} target weight; a blank target is missing, ` +
                'not zero. An explicit 0 bp is honoured.',
        );
    }
    if (!/^\d+$/.test(text)) {
        throw new Error(`${label} target weight must be a whole number of basis points.`);
    }
    return Number(text);
}

/**
 * Parse raw create-basket form text into a validated basket.
 * `raw.constituents[]` rows carry the data-field names above.
 * Recorded-holding rows take label/value/as-of/basis from the
 * recorded holding itself; caller-typed values for them are
 * ignored, so a basis can never be upgraded by re-typing.
 */
export function parseCreateBasketForm(raw, recordedHoldings = [], basketId) {
    const name = rawText(raw?.basketName);
    if (name === '') throw new Error('cannot compute — missing basket name.');
    const rows = Array.isArray(raw?.constituents) ? raw.constituents : [];
    if (rows.length === 0) {
        throw new Error('cannot compute — a basket needs at least one constituent.');
    }
    const holdings = normalizeRecordedHoldings(recordedHoldings);
    const constituents = rows.map((row, index) => {
        const label = `constituent ${index + 1}`;
        const targetWeightBasisPoints = parseTargetBasisPoints(row?.targetWeightBasisPoints, label);
        const sourceKind = rawText(row?.sourceKind);
        if (sourceKind === 'recorded-holding') {
            const holdingId = rawText(row?.holdingId);
            if (holdingId === '') {
                throw new Error(`cannot compute — missing ${label} recorded holding.`);
            }
            const holding = holdings.find((item) => item.id === holdingId);
            if (!holding) {
                throw new Error(
                    `cannot compute — ${label} holding '${holdingId}' is not a recorded holding.`,
                );
            }
            if (holding.valuePaise !== null && !holding.valueAsOf) {
                throw new Error(
                    `cannot compute — ${label} "${holding.label}" (holding '${holding.id}') ` +
                        'carries a recorded value with no as-of date; an undated value ' +
                        'cannot support weights or drift.',
                );
            }
            if (
                holding.valuationBasis !== 'verified' &&
                holding.valuationBasis !== 'manual-estimate'
            ) {
                throw new Error(
                    `cannot compute — ${label} "${holding.label}" (holding '${holding.id}') ` +
                        'has no recorded valuation basis; basis is never defaulted or upgraded.',
                );
            }
            return {
                id: `${basketId}-c${index + 1}`,
                label: holding.label,
                targetWeightBasisPoints,
                sourceKind,
                holdingId: holding.id,
                currentValuePaise: holding.valuePaise,
                valueAsOf: holding.valueAsOf,
                valuationBasis: holding.valuationBasis,
            };
        }
        if (sourceKind === 'manual') {
            const manualLabel = rawText(row?.label);
            if (manualLabel === '') {
                throw new Error(`cannot compute — missing ${label} manual label.`);
            }
            const valuationBasis = rawText(row?.valuationBasis);
            if (valuationBasis === '') {
                throw new Error(
                    `cannot compute — missing ${label} "${manualLabel}" manual valuation basis; ` +
                        'basis is never defaulted.',
                );
            }
            const valueText = rawText(row?.value);
            const valueAsOfText = rawText(row?.valueAsOf);
            if (valueText !== '' && valueAsOfText === '') {
                throw new Error(
                    `cannot compute — ${label} "${manualLabel}" carries a manual value with no as-of date; ` +
                        'an undated value cannot support weights or drift.',
                );
            }
            if (valueText === '' && valueAsOfText !== '') {
                throw new Error(
                    `cannot compute — ${label} "${manualLabel}" carries an as-of date but no manual value; ` +
                        'leave both blank for not recorded (missing is not zero).',
                );
            }
            return {
                id: `${basketId}-c${index + 1}`,
                label: manualLabel,
                targetWeightBasisPoints,
                sourceKind,
                currentValuePaise:
                    valueText === ''
                        ? null
                        : parseExactPaiseText(valueText, `${label} manual value`),
                valueAsOf: valueAsOfText === '' ? null : valueAsOfText,
                valuationBasis,
            };
        }
        throw new Error(
            `cannot compute — missing ${label} source; choose recorded holding or manual.`,
        );
    });
    return validateSmallcaseBasket({ id: basketId, name, constituents });
}

export function renderCreateAccountRecordFormHtml(recordedHoldings = [], accountRecords = []) {
    const holdings = normalizeRecordedHoldings(recordedHoldings);
    const recordedByHoldingId = new Map(
        (Array.isArray(accountRecords) ? accountRecords : []).map((record) => [
            record.linkedHoldingId,
            record,
        ]),
    );
    const holdingOptions = holdings
        .map((holding) => {
            const existing = recordedByHoldingId.get(holding.id);
            return existing
                ? `<option value="${escapeHtml(holding.id)}" disabled>${escapeHtml(holdingOptionLabel(holding))} — already recorded as ${escapeHtml(String(existing.schemeLabel).toUpperCase())} account record ${escapeHtml(existing.id)}</option>`
                : `<option value="${escapeHtml(holding.id)}">${escapeHtml(holdingOptionLabel(holding))}</option>`;
        })
        .join('');
    return `<form data-create-account-record>
        <h3>Record PPF / NPS account (manual)</h3>
        <p>The balance is the linked recorded holding's recorded balance, with its basis
        and source; nothing is fetched and no statutory rule is applied. Leave the
        statement as-of blank for “as-of not recorded” — its age is shown with no
        invented freshness threshold. An optional first contribution may be recorded
        with it; contributions never auto-adjust the recorded balance.</p>
        <label>Scheme
            <select name="schemeLabel" required>
                <option value="" selected>Choose…</option>
                <option value="ppf">PPF</option>
                <option value="nps">NPS</option>
            </select></label>
        <label>Linked recorded holding
            <select name="linkedHoldingId" required>
                <option value="" selected>Choose…</option>${holdingOptions}
            </select></label>
        ${recordedByHoldingId.size > 0 ? '<p>Holdings already linked to a PPF/NPS account record are disabled above: one account record per linked holding, so its balance is never shown twice. Add contributions to the existing record instead.</p>' : ''}
        <label>Statement as of (YYYY-MM-DD, blank = as-of not recorded)
            <input name="statementAsOf" type="text" value=""></label>
        <label>First contribution date (YYYY-MM-DD, optional)
            <input name="firstContributionDate" type="text" value=""></label>
        <label>First contribution amount (₹, optional)
            <input name="firstContributionAmount" type="text" inputmode="decimal" value=""></label>
        <label>First contribution source note (optional)
            <input name="firstContributionSourceNote" type="text" value=""></label>
        <button type="submit">Record PPF / NPS account</button>
        <div data-create-account-output aria-live="polite"></div>
    </form>`;
}

function parseOptionalContribution(date, amount, sourceNote, contributionId, label) {
    const fields = [date, amount, sourceNote];
    if (fields.every((field) => field === '')) return null;
    if (fields.some((field) => field === '')) {
        throw new Error(
            `cannot compute — ${label} needs date, amount, and source note together; ` +
                'a partial contribution is never completed by guessing.',
        );
    }
    return {
        id: contributionId,
        date,
        amountPaise: parseExactPaiseText(amount, `${label} amount`),
        sourceNote,
    };
}

export function parseCreateAccountRecordForm(
    raw,
    recordedHoldings = [],
    recordId,
    contributionId,
    existingAccountRecords = [],
) {
    const schemeLabel = rawText(raw?.schemeLabel);
    if (schemeLabel === '') {
        throw new Error('cannot compute — missing scheme; it is never inferred.');
    }
    const linkedHoldingId = rawText(raw?.linkedHoldingId);
    if (linkedHoldingId === '') {
        throw new Error('cannot compute — missing linked recorded holding.');
    }
    const holding = normalizeRecordedHoldings(recordedHoldings).find(
        (item) => item.id === linkedHoldingId,
    );
    if (!holding) {
        throw new Error(`cannot compute — holding '${linkedHoldingId}' is not a recorded holding.`);
    }
    if (holding.assetClass !== schemeLabel) {
        throw new Error(
            `cannot compute — linked holding "${holding.label}" (holding '${holding.id}') ` +
                (holding.assetClass === null
                    ? 'has no recorded asset class, so it cannot be shown to match '
                    : `asset class '${holding.assetClass}' does not match `) +
                `scheme '${schemeLabel}'; no balance is shown for an unproven link ` +
                '(fail closed — class is never inferred).',
        );
    }
    const existing = (Array.isArray(existingAccountRecords) ? existingAccountRecords : []).find(
        (record) => record.linkedHoldingId === linkedHoldingId,
    );
    if (existing) {
        throw new Error(
            `cannot compute — holding "${holding.label}" (holding '${holding.id}') is already ` +
                `recorded as ${String(existing.schemeLabel).toUpperCase()} account record ` +
                `'${existing.id}'; a duplicate account record for the same linked holding ` +
                'is refused so its balance is never shown twice. Add contributions to the ' +
                'existing record instead.',
        );
    }
    const contribution = parseOptionalContribution(
        rawText(raw?.firstContributionDate),
        rawText(raw?.firstContributionAmount),
        rawText(raw?.firstContributionSourceNote),
        contributionId,
        'first contribution',
    );
    const statementAsOf = rawText(raw?.statementAsOf);
    return validatePpfNpsAccountRecord({
        id: recordId,
        schemeLabel,
        linkedHoldingId,
        statementAsOf: statementAsOf === '' ? null : statementAsOf,
        contributions: contribution === null ? [] : [contribution],
    });
}

export function renderAddContributionFormHtml(accountRecords = []) {
    if (!Array.isArray(accountRecords) || accountRecords.length === 0) return '';
    const options = accountRecords
        .map(
            (record) =>
                `<option value="${escapeHtml(record.id)}">${escapeHtml(String(record.schemeLabel).toUpperCase())} account ${escapeHtml(record.id)} (linked holding ${escapeHtml(record.linkedHoldingId)})</option>`,
        )
        .join('');
    return `<form data-add-contribution>
        <h3>Add PPF / NPS contribution (manual)</h3>
        <p>Contributions are recorded history only; they never auto-adjust the recorded
        balance, and no statutory limit or rule is applied.</p>
        <label>Account record
            <select name="accountRecordId" required>
                <option value="" selected>Choose…</option>${options}
            </select></label>
        <label>Added contribution date (YYYY-MM-DD)
            <input name="addedContributionDate" type="text" value="" required></label>
        <label>Added contribution amount (₹)
            <input name="addedContributionAmount" type="text" inputmode="decimal" value="" required></label>
        <label>Added contribution source note
            <input name="addedContributionSourceNote" type="text" value="" required></label>
        <button type="submit">Add contribution</button>
        <div data-add-contribution-output aria-live="polite"></div>
    </form>`;
}

export function parseAddContributionForm(raw, contributionId) {
    const accountRecordId = rawText(raw?.accountRecordId);
    if (accountRecordId === '') {
        throw new Error('cannot compute — missing account record.');
    }
    const contribution = parseOptionalContribution(
        rawText(raw?.addedContributionDate),
        rawText(raw?.addedContributionAmount),
        rawText(raw?.addedContributionSourceNote),
        contributionId,
        'contribution',
    );
    if (contribution === null) {
        throw new Error('cannot compute — missing contribution date, amount, and source note.');
    }
    // Validate through the account-record validator so date and
    // amount rules are the canonical ones, never a second copy.
    const validated = validatePpfNpsAccountRecord({
        id: accountRecordId,
        schemeLabel: 'ppf',
        linkedHoldingId: 'contribution-validation',
        statementAsOf: null,
        contributions: [contribution],
    });
    return { accountRecordId, contribution: validated.contributions[0] };
}

export function renderSmallcasePpfNpsWorkspaceHtml({
    baskets = [],
    accountCards = [],
    accountRecords = [],
    recordedHoldings = [],
    savedWhatIfRuns = [],
} = {}) {
    return `<div data-smallcase-ppf-nps-workspace>
        <h2>Smallcase baskets, PPF &amp; NPS</h2>
        ${baskets.map((basket) => renderBasketHtml(basket)).join('') || '<p>No baskets recorded.</p>'}
        ${renderCreateBasketFormHtml(recordedHoldings)}
        ${accountCards.map(({ record, holding, today }) => renderAccountCardHtml(record, holding, today)).join('')}
        ${renderCreateAccountRecordFormHtml(recordedHoldings, accountRecords)}
        ${renderAddContributionFormHtml(accountRecords)}
        ${renderWhatIfFormHtml()}
        <h3>Saved what-if runs</h3>
        ${renderSavedRunsHtml(savedWhatIfRuns)}
    </div>`;
}

export function summarizeTargetWeightInputs(values) {
    let sum = 0;
    let missing = 0;
    let invalid = 0;
    for (const value of values) {
        const text = typeof value === 'string' ? value.trim() : '';
        if (text === '') missing += 1;
        else if (/^\d+$/.test(text)) sum += Number(text);
        else invalid += 1;
    }
    const status =
        missing === 0 && invalid === 0 && sum === 10000 ? 'complete' : 'incomplete-targets';
    return { sum, missing, invalid, status };
}

function updateTargetSum(form) {
    const summary = form.querySelector('[data-target-sum]');
    if (!summary) return;
    const { sum, missing, invalid, status } = summarizeTargetWeightInputs(
        [...form.querySelectorAll('[data-field="targetWeightBasisPoints"]')].map(
            (input) => input.value,
        ),
    );
    summary.textContent =
        `Entered targets sum to ${sum} bp` +
        (missing > 0 ? ` with ${missing} blank target(s) missing (not zero)` : '') +
        (invalid > 0
            ? ` with ${invalid} invalid target(s) (whole basis points only; invalid text ` +
              'is never ignored or counted toward completeness)'
            : '') +
        `; status: ${status} (10000 bp is complete).` +
        (status === 'complete'
            ? ''
            : ' Saving as incomplete-targets is allowed; drift then cannot compute.');
}

function wireCreateBasketForm(root, options) {
    const form = root.querySelector('[data-create-basket]');
    if (!form) return;
    const rowsHost = form.querySelector('[data-constituent-rows]');
    form.addEventListener('input', () => updateTargetSum(form));
    const renumberRows = () => {
        rowsHost.querySelectorAll('[data-constituent-row]').forEach((row, index) => {
            const n = index + 1;
            const legend = row.querySelector('legend');
            if (legend) legend.textContent = `Constituent ${n}`;
            for (const label of row.querySelectorAll('label')) {
                const first = label.firstChild;
                if (first && first.nodeType === 3) {
                    first.textContent = first.textContent.replace(
                        /Constituent \d+/,
                        `Constituent ${n}`,
                    );
                }
            }
            const remove = row.querySelector('[data-remove-constituent]');
            if (remove) remove.textContent = `Remove constituent ${n}`;
        });
    };
    form.querySelector('[data-add-constituent]')?.addEventListener('click', () => {
        const template = form.querySelector('[data-constituent-row-template]');
        if (!template) return;
        rowsHost.append(template.content.firstElementChild.cloneNode(true));
        renumberRows();
        updateTargetSum(form);
    });
    rowsHost.addEventListener('click', (event) => {
        const button = event.target.closest('[data-remove-constituent]');
        if (!button) return;
        const rows = rowsHost.querySelectorAll('[data-constituent-row]');
        if (rows.length <= 1) return;
        button.closest('[data-constituent-row]')?.remove();
        renumberRows();
        updateTargetSum(form);
    });
    form.addEventListener('submit', (event) => {
        event.preventDefault();
        const output = form.querySelector('[data-create-basket-output]');
        const raw = {
            basketName: form.elements.basketName?.value ?? '',
            constituents: [...rowsHost.querySelectorAll('[data-constituent-row]')].map((row) => {
                const entry = {};
                for (const field of row.querySelectorAll('[data-field]')) {
                    entry[field.dataset.field] = field.value;
                }
                return entry;
            }),
        };
        try {
            const basketId = options.makeBasketId ? options.makeBasketId() : `basket-${Date.now()}`;
            const basket = parseCreateBasketForm(raw, options.recordedHoldings ?? [], basketId);
            if (typeof options.onSaveBasket !== 'function') {
                throw new Error('Basket saving is not wired in this surface; nothing was saved.');
            }
            options.onSaveBasket(basket);
            const analysis = analyzeSmallcaseBasket(basket);
            output.textContent =
                `Basket saved with target status ${analysis.targetStatus} ` +
                `(${analysis.targetTotalBasisPoints} bp). It adds ${formatPaise(analysis.additionalWealthTotalsPaise)} ` +
                'to wealth totals; manual constituents stay excluded from wealth totals ' +
                'until recorded as holdings.' +
                (analysis.unavailableReason ? ` ${analysis.unavailableReason}` : '');
        } catch (error) {
            output.textContent =
                error instanceof Error ? error.message : 'The basket could not be created.';
        }
    });
}

function wireCreateAccountRecordForm(root, options) {
    const form = root.querySelector('[data-create-account-record]');
    if (!form) return;
    form.addEventListener('submit', (event) => {
        event.preventDefault();
        const output = form.querySelector('[data-create-account-output]');
        const raw = {};
        for (const name of [
            'schemeLabel',
            'linkedHoldingId',
            'statementAsOf',
            'firstContributionDate',
            'firstContributionAmount',
            'firstContributionSourceNote',
        ]) {
            raw[name] = form.elements[name]?.value ?? '';
        }
        try {
            const stamp = Date.now();
            const record = parseCreateAccountRecordForm(
                raw,
                options.recordedHoldings ?? [],
                options.makeAccountRecordId ? options.makeAccountRecordId() : `account-${stamp}`,
                `contribution-${stamp}`,
                options.accountRecords ?? [],
            );
            if (typeof options.onSaveAccountRecord !== 'function') {
                throw new Error(
                    'PPF/NPS account saving is not wired in this surface; nothing was saved.',
                );
            }
            options.onSaveAccountRecord(record);
            output.textContent =
                `${record.schemeLabel.toUpperCase()} account record saved (statement ` +
                `${record.statementAsOf ?? 'as-of not recorded'}). Contributions never ` +
                'auto-adjust the recorded balance.';
        } catch (error) {
            output.textContent =
                error instanceof Error ? error.message : 'The account could not be recorded.';
        }
    });
}

function wireAddContributionForm(root, options) {
    const form = root.querySelector('[data-add-contribution]');
    if (!form) return;
    form.addEventListener('submit', (event) => {
        event.preventDefault();
        const output = form.querySelector('[data-add-contribution-output]');
        const raw = {};
        for (const name of [
            'accountRecordId',
            'addedContributionDate',
            'addedContributionAmount',
            'addedContributionSourceNote',
        ]) {
            raw[name] = form.elements[name]?.value ?? '';
        }
        try {
            const parsed = parseAddContributionForm(raw, `contribution-${Date.now()}`);
            if (typeof options.onSaveContribution !== 'function') {
                throw new Error(
                    'Contribution saving is not wired in this surface; nothing was saved.',
                );
            }
            options.onSaveContribution(parsed.accountRecordId, parsed.contribution);
            output.textContent =
                'Contribution recorded. It does not auto-adjust the recorded balance.';
        } catch (error) {
            output.textContent =
                error instanceof Error ? error.message : 'The contribution could not be added.';
        }
    });
}

/**
 * Mount into a shell-provided root element. `onSaveRun(run)`,
 * `onSaveBasket(basket)`, `onSaveAccountRecord(record)`, and
 * `onSaveContribution(recordId, contribution)` receive validated
 * objects; this module persists nothing itself.
 */
export function mountSmallcasePpfNpsWorkspace(root, options = {}) {
    root.innerHTML = renderSmallcasePpfNpsWorkspaceHtml(options);
    wireCreateBasketForm(root, options);
    wireCreateAccountRecordForm(root, options);
    wireAddContributionForm(root, options);
    const form = root.querySelector('[data-smallcase-ppf-nps-what-if]');
    if (!form) return;
    form.addEventListener('submit', (event) => {
        event.preventDefault();
        const output = form.querySelector('[data-what-if-output]');
        const raw = {};
        for (const [name] of WHAT_IF_FIELDS) raw[name] = form.elements[name]?.value ?? '';
        try {
            const result = projectOwnerAssumptionWhatIf(parseWhatIfForm(raw));
            output.innerHTML = renderWhatIfResultHtml(result);
            if (typeof options.onSaveRun === 'function') {
                options.onSaveRun({
                    id: options.makeRunId ? options.makeRunId() : `what-if-${Date.now()}`,
                    label: options.runLabel ?? 'Owner what-if run',
                    schemeLabel: options.schemeLabel ?? 'owner-labelled',
                    savedAt: new Date().toISOString(),
                    input: result.assumptions,
                    result: {
                        finalValuePaise: result.finalValuePaise,
                        totalContributionsPaise: result.totalContributionsPaise,
                        totalInterestCreditedPaise: result.totalInterestCreditedPaise,
                        endDate: result.endDate,
                        assumptionLabel: result.assumptionLabel,
                    },
                });
            }
        } catch (error) {
            output.textContent =
                error instanceof Error ? error.message : 'The what-if could not run.';
        }
    });
}
