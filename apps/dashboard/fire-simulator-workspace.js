/**
 * FIRE lifecycle simulator workspace (Mission 10, Workstream D).
 * All calculation delegates to the canonical calculators runtime
 * (FireSimulator.js); this module only collects caller-supplied
 * assumptions and renders results. No return, inflation, withdrawal,
 * contribution-growth or volatility default is prefilled — the user
 * must choose and see every assumption. Liabilities are deducted from
 * investable assets by the calculator and labelled in the results, as
 * is any 1200-month truncation. Results are simulations, not guarantees.
 */
import {
    simulateFireLifecycle,
    requiredMonthlyContributionForFire,
    fireSensitivityTable,
    simulateFireMonteCarlo,
} from './calculators-runtime/FireSimulator.js';
import {
    requiredAssumptionNumber,
    requiredAssumptionPercent,
} from './fire-simulator-input.js';

const $ = (id) => document.getElementById(id);
const rupees = (paise) => '₹' + Math.round(paise / 100).toLocaleString('en-IN');
const toPaise = (id) => Math.round(Number($(id).value || 0) * 100);
// Assumption fields start blank and must be entered explicitly: a blank
// value fails closed here instead of silently becoming 0%. The
// Sensitivity / Monte Carlo buttons bypass form required-validation,
// so this guard is what enforces explicit assumptions on those paths.
const requiredPct = (id, label) => requiredAssumptionPercent($(id).value, label);
const requiredNumber = (id, label) => requiredAssumptionNumber($(id).value, label);
const requiredPaise = (id, label) => Math.round(requiredNumber(id, label) * 100);

function readInput() {
    const events = [];
    const add = (kind, label, amountId, monthId, durationId) => {
        const amount = toPaise(amountId);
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
        investableAssetsPaise: toPaise('firesim-investable'),
        illiquidAssetsPaise: toPaise('firesim-illiquid'),
        liabilitiesPaise: toPaise('firesim-liabilities'),
        monthlyContributionPaise: toPaise('firesim-monthly'),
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
        line(results, `Net worth ${rupees(result.netWorthPaise)} · investable ${rupees(result.investableAssetsPaise)} · ` +
            `liabilities deducted ${rupees(result.liabilitiesPaise)} · opening simulated balance ` +
            `${rupees(result.openingBalancePaise)} (investable − liabilities; illiquid excluded) · ` +
            `target corpus today ${rupees(result.targetCorpusTodayPaise)}`);
        for (const warning of result.warnings) {line(results, `Warning: ${warning}`);}
        line(results, result.financialIndependenceDate
            ? `Projected FI date ${result.financialIndependenceDate} at age ${result.financialIndependenceAgeYears.toFixed(1)} (${result.reachedByTargetAge ? 'by' : 'after'} target age ${input.targetAgeYears})`
            : 'FI target not reached by the target age under these assumptions; withdrawal from the target age is shown below.');
        const targetMonth = (input.targetAgeYears - input.currentAgeYears) * 12;
        line(results, result.simulatedMonths >= targetMonth
            ? `Balance at target age ${rupees(result.balanceAtTargetAgePaise)} vs target corpus ${rupees(result.targetCorpusAtTargetAgePaise)}`
            : `Ending balance at age ${result.simulationEndAgeYears.toFixed(1)} ${rupees(result.balanceAtTargetAgePaise)} ` +
                `(run ended before target age ${input.targetAgeYears}) vs target corpus at target age ${rupees(result.targetCorpusAtTargetAgePaise)}`);
        line(results, `Required starting monthly contribution for target age: ${rupees(requiredMonthlyContributionForFire(input))}`);
        line(results, result.depletionAgeYears
            ? `Withdrawal phase depletes at age ${result.depletionAgeYears.toFixed(1)} under these assumptions.`
            : result.truncated
                ? `Balance at simulation cap age ${result.simulationEndAgeYears.toFixed(1)} ${rupees(result.balanceAtLifeExpectancyPaise)} ` +
                    `(not depleted by the cap; life expectancy age ${input.lifeExpectancyAgeYears} was not simulated, so survival to it is unknown).`
                : `Balance at life expectancy ${rupees(result.balanceAtLifeExpectancyPaise)} (not depleted).`);
        if (mode === 'sensitivity') {
            const rows = fireSensitivityTable(input, { returnDelta: 0.01, inflationDelta: 0.01, contributionDeltaRate: 0.1 });
            renderTable(results, ['Scenario (your base ± delta)', 'FI age', 'Balance at target age'],
                rows.map((r) => [r.label, r.financialIndependenceAgeYears?.toFixed(1) ?? 'not reached', rupees(r.balanceAtTargetAgePaise)]));
        }
        if (mode === 'montecarlo') {
            const mc = simulateFireMonteCarlo(input, {
                trials: requiredNumber('firesim-mc-trials', 'Monte Carlo trials'),
                seed: requiredNumber('firesim-mc-seed', 'Monte Carlo seed'),
                annualVolatility: requiredPct('firesim-mc-volatility', 'Monte Carlo volatility (%)'),
            });
            line(results, `Monte Carlo (${mc.trials} seeded paths, volatility ${(mc.annualVolatility * 100).toFixed(1)}% supplied by you): ` +
                `${(mc.survivedShare * 100).toFixed(1)}% of simulated paths not depleted ` +
                (mc.truncated
                    ? `by the simulation cap at age ${mc.simulationEndAgeYears.toFixed(1)} (life expectancy age ` +
                        `${input.lifeExpectancyAgeYears} not simulated; survival to it is unknown); `
                    : 'before life expectancy; ') +
                `median ending balance ${rupees(mc.medianBalanceAtLifeExpectancyPaise)}, 10th percentile ${rupees(mc.tenthPercentileBalancePaise)}. ` +
                'A share of simulated paths, not a probability of real outcomes.');
        }
        renderTable(results, ['Age', 'Phase', 'Balance', 'Target corpus'],
            result.rows.filter((_, i) => i % 5 === 0 || i === result.rows.length - 1)
                .map((r) => [r.ageYears.toFixed(0), r.phase, rupees(r.balancePaise), rupees(r.targetCorpusPaise)]));
        window.dispatchEvent(new CustomEvent('pfo:fire-simulation-run', {
            detail: {
                investableAssetsPaise: result.investableAssetsPaise,
                targetCorpusTodayPaise: result.targetCorpusTodayPaise,
                assumptionsNote: 'FIRE simulator run this session with owner-supplied assumptions; '
                    + 'a simulation, not a guarantee.',
            },
        }));
        line(results, result.disclaimer);
        results.hidden = false;
    } catch (error) {
        showError(error);
    }
}

$('firesim-form')?.addEventListener('submit', (event) => { event.preventDefault(); run('base'); });
$('firesim-sensitivity')?.addEventListener('click', () => run('sensitivity'));
$('firesim-montecarlo')?.addEventListener('click', () => run('montecarlo'));
