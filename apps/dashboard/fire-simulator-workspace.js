/**
 * FIRE lifecycle simulator workspace (Mission 10, Workstream D).
 * All calculation delegates to the canonical calculators runtime
 * (FireSimulator.js); this module only collects caller-supplied
 * assumptions and renders results. No return, inflation, withdrawal,
 * contribution-growth or volatility default is prefilled — the user
 * must choose and see every assumption. Liabilities are deducted from
 * investable assets by the calculator and labelled in the results, as
 * is any 1200-month truncation. Results are simulations, not guarantees.
 *
 * Each run is persisted (assumptions + result summary) to the
 * fireSimulationRecords workspace collection so the monthly report
 * reads the latest saved run with its valuation date instead of
 * depending on this session. A persistence failure is named in the
 * results and never hides the simulation itself.
 */
import {
    simulateFireLifecycle,
    requiredMonthlyContributionForFire,
    fireSensitivityTable,
    compareFireSimulationScenarios,
    simulateFireMonteCarlo,
} from './calculators-runtime/FireSimulator.js';
import {
    optionalAssumptionPaise,
    requiredAssumptionNumber,
    requiredAssumptionPaise,
    requiredAssumptionPercent,
} from './fire-simulator-input.js';
import {
    FIRE_RUN_MAX_AGE_DAYS,
    FIRE_SIMULATION_RECORDS_STORAGE_NAMESPACE,
    appendFireSimulationRun,
    readFireSimulationRecords,
} from './fire-simulation-records.js';
import { announceWorkspaceUpdated } from './workspace-snapshot.js';

const $ = (id) => document.getElementById(id);
const rupees = (paise) => '₹' + Math.round(paise / 100).toLocaleString('en-IN');
// Money inputs are exact to paise (ruling 5B): sub-paise values are
// refused with the field named, never Math.round-ed into the plan.
const toPaise = (id, label) => optionalAssumptionPaise($(id).value, label);
// Assumption fields start blank and must be entered explicitly: a blank
// value fails closed here instead of silently becoming 0%. The
// Sensitivity / Monte Carlo buttons bypass form required-validation,
// so this guard is what enforces explicit assumptions on those paths.
const requiredPct = (id, label) => requiredAssumptionPercent($(id).value, label);
const requiredNumber = (id, label) => requiredAssumptionNumber($(id).value, label);
const requiredPaise = (id, label) => requiredAssumptionPaise($(id).value, label);

function readInput() {
    const events = [];
    const add = (kind, label, amountId, monthId, durationId) => {
        const amount = toPaise(amountId, label + ' (₹)');
        if (amount > 0) {
            events.push({
                id: kind, label, kind,
                startMonth: Number($(monthId).value || 0),
                amountPaise: amount,
                ...(durationId ? { durationMonths: Number($(durationId).value || 0) } : {}),
            });
        }
    };
    add('loan-emi', 'Loan EMI', 'firesim-loan-emi', 'firesim-loan-start', 'firesim-loan-months');
    add('major-purchase', 'Major purchase', 'firesim-purchase', 'firesim-purchase-month');
    add('property-sale', 'Property sale', 'firesim-property-sale', 'firesim-property-month');
    add('chit-redirect', 'Chit contribution redirect', 'firesim-chit', 'firesim-chit-start', 'firesim-chit-months');
    // Local calendar date, not UTC: in IST the UTC date is still
    // yesterday until 05:30, which would date the simulation a day early.
    const now = new Date();
    const pad = (value) => String(value).padStart(2, '0');
    const asOfDate = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    return {
        asOfDate,
        currentAgeYears: requiredNumber('firesim-age', 'Current age'),
        investableAssetsPaise: toPaise('firesim-investable', 'Investable assets (₹)'),
        illiquidAssetsPaise: toPaise('firesim-illiquid', 'Illiquid assets (₹)'),
        liabilitiesPaise: toPaise('firesim-liabilities', 'Liabilities (₹)'),
        monthlyContributionPaise: toPaise('firesim-monthly', 'Monthly contribution (₹)'),
        annualContributionGrowthRate: requiredPct('firesim-growth', 'Annual contribution growth (%)'),
        expectedAnnualReturn: requiredPct('firesim-return', 'Expected annual return (%)'),
        annualInflationRate: requiredPct('firesim-inflation', 'Annual inflation (%)'),
        monthlyExpensesTodayPaise: requiredPaise('firesim-expenses', 'Monthly expenses today (₹)'),
        withdrawalRate: requiredPct('firesim-withdrawal', 'Withdrawal rate (%)'),
        targetAgeYears: requiredNumber('firesim-target-age', 'Target FI age'),
        lifeExpectancyAgeYears: requiredNumber('firesim-life-age', 'Life expectancy age'),
        events,
    };
}

function line(parent, text) {
    const p = document.createElement('p');
    p.textContent = text;
    parent.append(p);
    return p;
}

function renderTable(parent, headers, rows) {
    const table = document.createElement('table');
    const thead = document.createElement('thead');
    const headRow = document.createElement('tr');
    for (const header of headers) {
        const th = document.createElement('th');
        th.scope = 'col';
        th.textContent = header;
        headRow.append(th);
    }
    thead.append(headRow);
    const tbody = document.createElement('tbody');
    for (const row of rows) {
        const tr = document.createElement('tr');
        for (const cell of row) {
            const td = document.createElement('td');
            td.textContent = cell;
            tr.append(td);
        }
        tbody.append(tr);
    }
    table.append(thead, tbody);
    const wrap = document.createElement('div');
    wrap.className = 'table-scroll';
    wrap.append(table);
    parent.append(wrap);
}

function showError(error) {
    const box = $('firesim-validation');
    box.textContent = error instanceof Error ? error.message : String(error);
    box.hidden = false;
}

function run(mode) {
    const results = $('firesim-results');
    results.replaceChildren();
    $('firesim-validation').hidden = true;
    try {
        const input = readInput();
        const result = simulateFireLifecycle(input);
        line(results, `Simulation as of ${input.asOfDate} (not a forecast). ` +
            `Your assumptions: return ${(input.expectedAnnualReturn * 100).toFixed(2)}%, inflation ${(input.annualInflationRate * 100).toFixed(2)}% ` +
            `(return is an effective annual rate; monthly rate (1 + r)^(1/12) - 1, not r/12), ` +
            `contribution ${rupees(input.monthlyContributionPaise)}/month growing ${(input.annualContributionGrowthRate * 100).toFixed(2)}%/yr, ` +
            `expenses ${rupees(input.monthlyExpensesTodayPaise)}/month today, withdrawal rate ${(input.withdrawalRate * 100).toFixed(2)}%, ` +
            `age ${input.currentAgeYears} → target ${input.targetAgeYears} → life expectancy ${input.lifeExpectancyAgeYears}. Simulation only.`);
        line(results, `Net worth ${rupees(result.netWorthPaise)} · investable ${rupees(result.investableAssetsPaise)} · ` +
            `liabilities deducted ${rupees(result.liabilitiesPaise)} · opening simulated balance ` +
            `${rupees(result.openingBalancePaise)} (investable − liabilities; illiquid excluded) · ` +
            `target corpus today ${rupees(result.targetCorpusTodayPaise)}`);
        for (const warning of result.warnings) {line(results, `Warning: ${warning}`);}
        line(results, result.financialIndependenceDate
            ? `Simulated FI date under these assumptions ${result.financialIndependenceDate} at age ${result.financialIndependenceAgeYears.toFixed(1)} (${result.reachedByTargetAge ? 'by' : 'after'} target age ${input.targetAgeYears}); not a forecast`
            : 'FI target not reached by the target age under these assumptions; withdrawal from the target age is shown below.');
        const targetMonth = (input.targetAgeYears - input.currentAgeYears) * 12;
        line(results, result.simulatedMonths >= targetMonth
            ? `Balance at target age ${rupees(result.balanceAtTargetAgePaise)} vs target corpus ${rupees(result.targetCorpusAtTargetAgePaise)}`
            : `Ending balance at age ${result.simulationEndAgeYears.toFixed(1)} ${rupees(result.balanceAtTargetAgePaise)} ` +
                `(run ended before target age ${input.targetAgeYears}) vs target corpus at target age ${rupees(result.targetCorpusAtTargetAgePaise)}`);
        line(results, `Required starting monthly contribution for target age: ${rupees(requiredMonthlyContributionForFire(input))} (under the same assumptions; simulation only)`);
        line(results, result.depletionAgeYears
            ? `Withdrawal phase depletes at age ${result.depletionAgeYears.toFixed(1)} under these assumptions.`
            : result.truncated
                ? `Balance at simulation cap age ${result.simulationEndAgeYears.toFixed(1)} ${rupees(result.balanceAtLifeExpectancyPaise)} ` +
                    `(not depleted by the cap; life expectancy age ${input.lifeExpectancyAgeYears} was not simulated, so survival to it is unknown).`
                : `Balance at life expectancy ${rupees(result.balanceAtLifeExpectancyPaise)} (not depleted).`);
        if (mode === 'sensitivity') {
            // Deltas are fixed by this view, so they are stated before
            // the table rather than hidden in the code: return and
            // inflation ±1.00pp, contribution ±10.00%, one at a time.
            const rows = fireSensitivityTable(input, { returnDelta: 0.01, inflationDelta: 0.01, contributionDeltaRate: 0.1 });
            const omitted = rows[0]?.omittedVariations ?? [];
            line(results, 'Sensitivity: one assumption varied at a time around your base — ' +
                'return ±1.00pp, inflation ±1.00pp, contribution ±10.00%. These are directional ' +
                'variations, not adverse/best-case bounds and not a combined stress; no row ' +
                'moves two assumptions at once.' +
                (omitted.length === 0
                    ? ' No variation was omitted.'
                    : ` Omitted, not clamped: ${omitted.join(' ')} The table is asymmetric.`));
            renderTable(results,
                ['Variation (absolute assumption)', 'Return', 'Inflation', 'Contribution/month', 'Simulated FI age', 'Balance at target age', 'Depletion age'],
                rows.map((r) => [r.label,
                    `${(r.expectedAnnualReturn * 100).toFixed(2)}%`,
                    `${(r.annualInflationRate * 100).toFixed(2)}%`,
                    rupees(r.monthlyContributionPaise),
                    r.financialIndependenceAgeYears?.toFixed(1) ??
                        (r.simulationTruncated
                            ? `not reached by age ${r.simulationEndAgeYears.toFixed(1)} (simulation cap; beyond it unknown)`
                            : `not reached by life expectancy age ${input.lifeExpectancyAgeYears}`),
                    r.balanceAtTargetAgeIsEndingBalance
                        ? `${rupees(r.balanceAtTargetAgePaise)} (ending balance at age ${r.simulationEndAgeYears.toFixed(1)}; run ended before target age)`
                        : rupees(r.balanceAtTargetAgePaise),
                    r.depletionAgeYears?.toFixed(1) ??
                        (r.simulationTruncated
                            ? `not depleted by age ${r.simulationEndAgeYears.toFixed(1)} (simulation cap; survival to life expectancy age ${input.lifeExpectancyAgeYears} unknown)`
                            : 'not depleted')]));
        }
        if (mode === 'compare') {
            const scenarios = [['a', 'Scenario A'], ['b', 'Scenario B']]
                .filter(([key]) => $(`firesim-scenario-${key}-name`).value.trim() !== '')
                .map(([key, label]) => ({
                    id: key,
                    name: $(`firesim-scenario-${key}-name`).value.trim(),
                    expectedAnnualReturn: requiredPct(`firesim-scenario-${key}-return`, `${label} return (%)`),
                    annualInflationRate: requiredPct(`firesim-scenario-${key}-inflation`, `${label} inflation (%)`),
                }));
            if (scenarios.length === 0) {
                throw new Error('Name at least one scenario (A or B) with your return and inflation assumptions to compare.');
            }
            const compared = compareFireSimulationScenarios(input, scenarios);
            line(results, 'Scenario comparison — your labelled assumptions only; no scenario is ranked or recommended. Simulation only. ' +
                'Labels are yours, so a scenario is only "adverse" or "best" if you named and set it that way.');
            renderTable(results, ['Scenario', 'Return', 'Inflation', 'FI age', 'Balance at target age', 'Depletion age'],
                compared.map(({ name, result: r }, i) => [name,
                    `${(scenarios[i].expectedAnnualReturn * 100).toFixed(2)}%`,
                    `${(scenarios[i].annualInflationRate * 100).toFixed(2)}%`,
                    r.financialIndependenceAgeYears?.toFixed(1) ??
                        (r.truncated
                            ? `not reached by age ${r.simulationEndAgeYears.toFixed(1)} (simulation cap; beyond it unknown)`
                            : `not reached by life expectancy age ${input.lifeExpectancyAgeYears}`),
                    rupees(r.balanceAtTargetAgePaise),
                    r.depletionAgeYears?.toFixed(1) ??
                        (r.truncated
                            ? `not depleted by age ${r.simulationEndAgeYears.toFixed(1)} (simulation cap; survival to life expectancy age ${input.lifeExpectancyAgeYears} unknown)`
                            : 'not depleted')]));
        }
        if (mode === 'montecarlo') {
            const mc = simulateFireMonteCarlo(input, {
                trials: requiredNumber('firesim-mc-trials', 'Monte Carlo trials'),
                seed: requiredNumber('firesim-mc-seed', 'Monte Carlo seed'),
                annualVolatility: requiredPct('firesim-mc-volatility', 'Monte Carlo volatility (%)'),
            });
            line(results, `Monte Carlo (${mc.trials} seeded paths, volatility ${(mc.annualVolatility * 100).toFixed(1)}% supplied by you): ` +
                `seed ${mc.seed} (form value — same seed and assumptions reproduce this result), ` +
                `monthly draws with arithmetic mean from your effective annual return ${(mc.expectedAnnualReturn * 100).toFixed(2)}% ` +
                '(arithmetic, not geometric/compound: if that return is a CAGR-style assumption, ' +
                'volatility drag means the median path is expected to lag the deterministic path) with ' +
                `deterministic inflation ${(mc.annualInflationRate * 100).toFixed(2)}% in every path; ` +
                `${(mc.survivedShare * 100).toFixed(1)}% of simulated paths not depleted ` +
                (mc.truncated
                    ? `by the simulation cap at age ${mc.simulationEndAgeYears.toFixed(1)} (life expectancy age ` +
                        `${input.lifeExpectancyAgeYears} not simulated; survival to it is unknown); `
                    : 'before life expectancy; ') +
                `median ending balance ${rupees(mc.medianBalanceAtLifeExpectancyPaise)}, ` +
                `10th percentile (nearest-rank) ${rupees(mc.tenthPercentileBalancePaise)}. ` +
                'A share of simulated paths, not a probability of real outcomes.');
            line(results, `Monte Carlo model: ${mc.returnModel}`);
            line(results, `Percentiles: ${mc.percentileMethod}`);
            for (const warning of mc.warnings) {line(results, `Warning: ${warning}`);}
        }
        line(results, `Totals over simulated horizon: contributions ${rupees(result.totalContributionsPaise)}, withdrawals ${rupees(result.totalWithdrawalsPaise)}.`);
        renderTable(results, ['Age', 'Phase', 'Balance', 'Target corpus', 'Contributions (that year)', 'Withdrawals (that year)', 'Events net (that year)'],
            result.rows.map((r) => [r.ageYears.toFixed(0), r.phase, rupees(r.balancePaise), rupees(r.targetCorpusPaise),
                rupees(r.contributionsPaise), rupees(r.withdrawalsPaise), rupees(r.eventNetPaise)]));
        // Persist the run for the monthly report (and backup/server
        // workspace). Identical re-runs are idempotent. Failure is
        // disclosed, never silently session-only again.
        try {
            const { run: savedRun, appended } = appendFireSimulationRun(localStorage, {
                input,
                result,
                recordedAt: new Date().toISOString(),
            });
            announceWorkspaceUpdated(window, [FIRE_SIMULATION_RECORDS_STORAGE_NAMESPACE]);
            window.dispatchEvent(new CustomEvent('pfo:fire-simulation-run', {
                detail: { run: savedRun },
            }));
            line(results, appended
                ? `Run saved (valued ${savedRun.input.asOfDate}). The monthly report will read this `
                    + `saved run with its valuation date within the existing ${FIRE_RUN_MAX_AGE_DAYS}-day `
                    + 'staleness limit (threshold pending owner ruling); after that it is disclosed unavailable there.'
                : `Identical run already saved (valued ${savedRun.input.asOfDate}); no duplicate was stored.`);
            renderSavedRunStatus();
        } catch (error) {
            line(results, 'Warning: this run could not be saved, so the monthly report cannot use it: '
                + (error instanceof Error ? error.message : String(error)));
        }
        line(results, result.disclaimer);
        results.hidden = false;
    } catch (error) {
        showError(error);
    }
}

function savedRunAgeText(asOfDate) {
    const now = new Date();
    const pad = (value) => String(value).padStart(2, '0');
    const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    const ageDays = Math.round(
        (Date.parse(`${today}T00:00:00.000Z`) - Date.parse(`${asOfDate}T00:00:00.000Z`)) / 86400000,
    );
    if (ageDays < 0) return 'future-dated relative to today';
    if (ageDays > FIRE_RUN_MAX_AGE_DAYS) return `${ageDays} days old — stale under the existing limit`;
    return `${ageDays} day${ageDays === 1 ? '' : 's'} old`;
}

function renderSavedRunStatus() {
    const status = $('firesim-saved-status');
    if (!status) return;
    try {
        const latest = readFireSimulationRecords(localStorage).runs.at(-1) ?? null;
        status.textContent = latest === null
            ? 'No FIRE run saved yet. Running the simulator saves the run and your assumptions '
                + 'for the monthly report; assumption fields themselves are never prefilled.'
            : `Latest saved FIRE run: valued ${latest.input.asOfDate} (${savedRunAgeText(latest.input.asOfDate)}), `
                + `recorded ${latest.recordedAt}, simulated FI date under its assumptions `
                + `${latest.result.financialIndependenceDate ?? 'not reached under its assumptions'} (not a forecast). `
                + `The monthly report uses this run only within the existing ${FIRE_RUN_MAX_AGE_DAYS}-day ` +
                'staleness limit and discloses it unavailable after that; that threshold is the ' +
                'implemented policy and is still pending owner ruling, so it is disclosed, not changed here.';
    } catch (error) {
        status.textContent = 'Saved FIRE runs could not be read: '
            + (error instanceof Error ? error.message : String(error));
    }
}

renderSavedRunStatus();
$('firesim-form')?.addEventListener('submit', (event) => { event.preventDefault(); run('base'); });
$('firesim-sensitivity')?.addEventListener('click', () => run('sensitivity'));
$('firesim-montecarlo')?.addEventListener('click', () => run('montecarlo'));
$('firesim-compare')?.addEventListener('click', () => run('compare'));
