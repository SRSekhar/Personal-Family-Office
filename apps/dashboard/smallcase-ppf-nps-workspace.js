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

export function renderSmallcasePpfNpsWorkspaceHtml({
    baskets = [],
    accountCards = [],
    savedWhatIfRuns = [],
} = {}) {
    return `<div data-smallcase-ppf-nps-workspace>
        <h2>Smallcase baskets, PPF &amp; NPS</h2>
        ${baskets.map((basket) => renderBasketHtml(basket)).join('') || '<p>No baskets recorded.</p>'}
        ${accountCards.map(({ record, holding, today }) => renderAccountCardHtml(record, holding, today)).join('')}
        ${renderWhatIfFormHtml()}
        <h3>Saved what-if runs</h3>
        ${renderSavedRunsHtml(savedWhatIfRuns)}
    </div>`;
}

/**
 * Mount into a shell-provided root element. `onSaveRun(run)` is
 * called with a validated-shape saved run when the owner chooses
 * to save; this module persists nothing itself.
 */
export function mountSmallcasePpfNpsWorkspace(root, options = {}) {
    root.innerHTML = renderSmallcasePpfNpsWorkspaceHtml(options);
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
