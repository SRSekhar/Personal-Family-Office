import { readdir, readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

const dashboardRoot = new URL('../', import.meta.url);

async function readDashboardFile(name) {
    return readFile(new URL(name, dashboardRoot), 'utf8');
}

describe('asset allocation CSV export contract', () => {
    it('exports category weights and concentration metrics through a local-only action', async () => {
        const [html, app] = await Promise.all([readDashboardFile('index.html'), readDashboardFile('app.js')]);
        expect(html).toContain('id="export-allocation-csv"');
        expect(app).toContain("$('#export-allocation-csv').addEventListener('click', exportAllocationCsv)");
        expect(app).toContain('function exportAllocationCsv()');
        expect(app).toContain('isPrivateWorkspaceAllowed(window.location.hostname)');
        expect(app).toContain("'pfo-os-asset-allocation.csv'");
        expect(app).toContain("'concentration_index_hhi'");
        expect(app).toContain("'effective_category_count'");
        expect(app).toContain("'largest_category_share_percent'");
        expect(app).toContain("text.trimStart()" );
    });
});
describe('balance-sheet ratio CSV export contract', () => {
    it('exports the three shared ratios with explicit numerator, denominator, and unavailable states', async () => {
        const [html, app] = await Promise.all([readDashboardFile('index.html'), readDashboardFile('app.js')]);
        expect(html).toContain('id="export-financial-ratios-csv"');
        expect(app).toContain("addEventListener('click', exportFinancialRatiosCsv)");
        expect(app).toContain("'pfo-os-balance-sheet-ratios.csv'");
        expect(app).toContain("'liabilities_to_assets'");
        expect(app).toContain("'net_worth_to_assets'");
        expect(app).toContain("'assets_to_liabilities'");
        expect(app).toContain("'Unavailable: zero assets'");
        expect(app).toContain("'Unavailable: zero liabilities'");
        expect(app).toContain('isPrivateWorkspaceAllowed(window.location.hostname)');
    });
});
describe('dashboard static integrity', () => {
    it('provides every HTML id referenced by the dashboard controller', async () => {
        const [html, app] = await Promise.all([
            readDashboardFile('index.html'),
            readDashboardFile('app.js')
        ]);
        const ids = [...html.matchAll(/\bid=["']([^"']+)["']/g)].map((match) => match[1]);
        const idSet = new Set(ids);
        const referencedIds = [...new Set(
            [...app.matchAll(/\$\(['"]#([^'"]+)['"]\)/g)].map((match) => match[1])
        )];

        expect(ids.length, 'HTML must not contain duplicate ids').toBe(idSet.size);
        expect(referencedIds.filter((id) => !idSet.has(id)), 'controller selectors must exist in HTML').toEqual([]);
    });

    it('loads its local stylesheet and module entry point', async () => {
        const html = await readDashboardFile('index.html');
        expect(html).toMatch(/<link\b[^>]*\brel=["']stylesheet["'][^>]*\bhref=["']\.\/styles\.css["']/i);
        expect(html).toMatch(/<script\b[^>]*\btype=["']module["'][^>]*\bsrc=["']\.\/app\.js["']/i);
        await expect(readDashboardFile('styles.css')).resolves.toBeTruthy();
        await expect(readDashboardFile('app.js')).resolves.toBeTruthy();
    });

    it('resolves every relative module import from the controller', async () => {
        const [app, html] = await Promise.all([readDashboardFile('app.js'), readDashboardFile('index.html')]);
        const imports = [...app.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)]
            .map((match) => match[1])
            .filter((specifier) => specifier.startsWith('.') && !specifier.startsWith('./calculators-runtime/') && !specifier.startsWith('./reports-runtime/'));

        expect(imports.length).toBeGreaterThan(0);
        expect(app).toContain("'./calculators-runtime/FireReadiness.js'");
        expect(app).toContain("'./calculators-runtime/RequiredFireContribution.js'");
        expect(app).toContain("'./calculators-runtime/FireScenarioComparison.js'");
        expect(app).toContain("'./reports-runtime/FireScenarioReport.js'");
        expect(app).toContain("'./calculators-runtime/GoalProgress.js'");
        expect(html).toContain('id="goal-tracker"');
        expect(html).toContain('id="goal-progress-bar"');
        const preparation = await readFile(new URL('../../../scripts/dashboard/prepare-calculators.mjs', import.meta.url), 'utf8');
        expect(preparation).toContain('FireReadiness.js');
        expect(preparation).toContain('RequiredFireContribution.js');
        expect(preparation).toContain('FireScenarioComparison.js');
        expect(preparation).toContain('FireScenarioReport.js');
        expect(preparation).toContain('GoalProgress.js');
        await Promise.all(imports.map((specifier) =>
            readFile(new URL(specifier, new URL('app.js', dashboardRoot)), 'utf8')
        ));
    });

    it('provides a keyboard-visible skip link targeting the main content landmark', async () => {
        const [html, css] = await Promise.all([
            readDashboardFile('index.html'),
            readDashboardFile('styles.css')
        ]);

        expect(html).toMatch(/<a\b[^>]*class=["']skip-link["'][^>]*href=["']#main-content["'][^>]*>\s*Skip to main content\s*<\/a>/i);
        expect(html).toMatch(/<main\b[^>]*id=["']main-content["'][^>]*tabindex=["']-1["']/i);
        expect(css).toMatch(/\.skip-link:focus\s*\{[^}]*transform:\s*translateY\(0\)/);
    });

});


describe('FIRE planner interaction contracts', () => {
    it('validates required form fields before solving for an annual contribution', async () => {
        const app = await readDashboardFile('app.js');
        const calculateFire = app.slice(
            app.indexOf('function calculateFire('),
            app.indexOf('function downloadFireReport(')
        );

        expect(calculateFire).toContain("if (solve && !$('#fire-planner-form').reportValidity()) {");
        expect(calculateFire).toContain("$('#fire-results').hidden = true;");
        expect(calculateFire).toContain("lastFireReportScenarios = [];");
        expect(app).toContain("$('#fire-required-button').addEventListener('click', () => calculateFire(true));");
    });

    it('never prefills return, inflation or withdrawal assumptions (ruling 7A)', async () => {
        const [html, app] = await Promise.all([
            readDashboardFile('index.html'),
            readDashboardFile('app.js')
        ]);
        for (const id of ['fire-return', 'fire-inflation', 'fire-withdrawal']) {
            const tag = html.match(new RegExp(`<input id="${id}"[^>]*>`))?.[0] ?? '';
            expect(tag).toContain('required');
            expect(tag).not.toContain('value=');
        }
        // Compare scenarios: every per-scenario contribution, return,
        // inflation and withdrawal field is likewise required and
        // blank; only the explicit copy action or typing fills them.
        for (const key of ['a', 'b', 'c']) {
            for (const field of ['contribution', 'return', 'inflation', 'withdrawal']) {
                const id = `fire-compare-${key}-${field}`;
                const tag = html.match(new RegExp(`<input id="${id}"[^>]*>`))?.[0] ?? '';
                expect(tag, id).toContain('required');
                expect(tag, id).not.toContain('value=');
            }
        }
        // Reset clears compare assumptions back to blank.
        expect(app).toContain("for (const field of ['contribution', 'return', 'inflation', 'withdrawal']) $(`#fire-compare-${key}-${field}`).value = '';");
        expect(app).toContain("expectedAnnualReturn:'',annualInflationRate:''");
        expect(app).toContain("withdrawalRate:''");
        expect(app).toContain('not assumed for you');
    });

    it('respects reduced-motion preferences when revealing the scenario comparison', async () => {
        const app = await readDashboardFile('app.js');
        expect(app).toContain("window.matchMedia('(prefers-reduced-motion: reduce)').matches");
        expect(app).toContain("panel.scrollIntoView({ behavior, block: 'start' });");
    });

});

describe('recurring-tagged cash-flow export contract', () => {
    it('exports only recurring-tagged entries in the selected reporting period using the standard safe CSV schema', async () => {
        const [html, cashFlow] = await Promise.all([
            readDashboardFile('index.html'),
            readDashboardFile('cashflow.js')
        ]);
        expect(html).toContain('id="cash-flow-export-recurring-csv"');
        expect(cashFlow).toContain("$('#cash-flow-export-recurring-csv').addEventListener('click'");
        expect(cashFlow).toContain('const recurringEntries = entries.filter((entry) => entry.recurring');
        expect(cashFlow).toContain("cashFlowToCsv(recurringEntries)");
        expect(cashFlow).toContain("const periodLabel = period === 'all' ? 'all-periods' : period;");
        expect(cashFlow).toContain('No recurring-tagged transactions exist in the selected reporting period.');
    });
});

describe('recurring-tagged cash-flow summary contract', () => {
    it('summarizes explicitly recurring-tagged recorded transactions without forecasting', async () => {
        const [html, cashFlow] = await Promise.all([
            readDashboardFile('index.html'),
            readDashboardFile('cashflow.js')
        ]);
        expect(html).toContain('id="cash-flow-recurring-summary-heading"');
        expect(html).toContain('id="cash-flow-recurring-income"');
        expect(html).toContain('id="cash-flow-recurring-expenses"');
        expect(html).toContain('id="cash-flow-recurring-net"');
        expect(html).toContain('id="cash-flow-recurring-count"');
        expect(html).toContain('do not estimate future payments, timing, or expected income');
        expect(cashFlow).toContain('const recurringEntries = entries.filter((entry) => entry.recurring');
        expect(cashFlow).toContain("(period === 'all' || entry.date.startsWith(period))");
    });
});

describe('monthly budget export contract', () => {
    it('provides a budget export action and builds a formula-safe selected-month comparison CSV', async () => {
        const [html, cashFlow] = await Promise.all([
            readDashboardFile('index.html'),
            readDashboardFile('cashflow.js')
        ]);
        expect(html).toContain('id="cash-flow-budget-export-csv"');
        expect(cashFlow).toContain("$('#cash-flow-budget-export-csv').addEventListener('click'");
        expect(cashFlow).toContain("budgetSummaryToCsv(month)");
        expect(cashFlow).toContain("'actual_expenses'");
        expect(cashFlow).toContain(String.raw`if (textField && /^[=+\-@\t\r]/u.test(field)) field = "'" + field;`);
        expect(cashFlow).toContain("pfo-monthly-category-budgets-' + month + '.csv'");
        expect(cashFlow).toContain("if (!isLoopback(windowRef.location.hostname))");
    });
});

describe('all-period budget history export contract', () => {
    it('exports recorded budgets and expense-only categories in deterministic order with formula-safe category text', async () => {
        const [html, cashFlow] = await Promise.all([readDashboardFile('index.html'), readDashboardFile('cashflow.js')]);
        expect(html).toContain('id="cash-flow-budget-export-history-csv"');
        expect(html).toContain('id="cash-flow-budget-history-toggle"');
        expect(html).toContain('id="cash-flow-budget-history-panel"');
        expect(html).toContain('id="cash-flow-budget-history-rows"');
        expect(html).toContain('id="cash-flow-budget-history-year-filter"');
        expect(html).toContain('id="cash-flow-budget-history-category-filter"');
        expect(html).toContain('id="cash-flow-budget-history-reset-filters"');
        expect(html).toContain('id="cash-flow-budget-history-count"');
        expect(cashFlow).toContain("$('#cash-flow-budget-export-history-csv').addEventListener('click'");
        expect(cashFlow).toContain("$('#cash-flow-budget-history-toggle').addEventListener('click'");
        expect(cashFlow).toContain('function budgetHistoryRows()');
        expect(cashFlow).toContain('function renderBudgetHistory()');
        expect(cashFlow).toContain("const years = [...new Set(rows.map((item) => item.month.slice(0, 4)))]");
        expect(cashFlow).toContain("const visibleRows = rows.filter((item) =>");
        expect(cashFlow).toContain("Showing ' + visibleRows.length + ' of ' + rows.length + ' rows");
        expect(cashFlow).toContain("$('#cash-flow-budget-history-reset-filters').addEventListener('click'");
        expect(cashFlow).toContain('function budgetHistoryToCsv()');
        expect(cashFlow).toContain("entry.type !== 'expense'");
        expect(cashFlow).toContain('a.month.localeCompare(b.month)');
        expect(cashFlow).toContain('pfo-category-budget-history.csv');
        expect(cashFlow.toLowerCase()).toContain('budget history is unavailable');
        expect(cashFlow).toContain('textField && /^[=+');
    });
});

describe('return risk cumulative return contract', () => {
    it('shows the compounded return metric and includes it in the metrics CSV', async () => {
        const [html, risk] = await Promise.all([readDashboardFile('index.html'), readDashboardFile('return-risk.js')]);
        expect(html).toContain('id="return-risk-cumulative-return"');
        expect(html).toContain('Compounded return across supplied observations');
        expect(risk).toContain("$('#return-risk-cumulative-return').textContent = percent(result.cumulativeReturn)");
        expect(risk).toContain("['cumulative_return', result.cumulativeReturn ?? '']");
    });
});
describe('return risk observation CSV export contract', () => {
    it('exports the validated dated return observations in a re-importable CSV and invalidates stale exports', async () => {
        const [html, risk] = await Promise.all([readDashboardFile('index.html'), readDashboardFile('return-risk.js')]);
        expect(html).toContain('id="return-risk-export-observations-csv"');
        expect(html).toContain('date,return_percent');
        expect(risk).toContain("const observationsExportButton = $('#return-risk-export-observations-csv')");
        expect(risk).toContain("observationsExportButton.disabled = true");
        expect(risk).toContain("observationsExportButton.disabled = false");
        expect(risk).toContain("downloadCsv('pfo-return-risk-observations.csv'");
        expect(risk).toContain("['date', 'return_percent']");
        expect(risk).toContain("rawLines[0]?.toLocaleLowerCase('en-US') === 'date,return_percent'");
    });
});
describe('copy previous-month budgets contract', () => {
    it('offers an explicit copy action and preserves existing target-month limits', async () => {
        const [html, cashFlow] = await Promise.all([
            readDashboardFile('index.html'),
            readDashboardFile('cashflow.js')
        ]);
        expect(html).toContain('id="cash-flow-budget-copy-previous"');
        expect(cashFlow).toContain("$('#cash-flow-budget-copy-previous').addEventListener('click'");
        expect(cashFlow).toContain("const previousMonth = previousDate.getUTCFullYear()");
        expect(cashFlow).toContain("const toCopy = sourceBudgets.filter((budget) => !existingCategories.has");
        expect(cashFlow).toContain("if (toCopy.length === 0)");
        expect(cashFlow).toContain("const confirmed = await confirmInPage(preview, {");
        expect(cashFlow).toContain("title: 'Copy previous-month budgets'");
        expect(cashFlow).toContain("saveBudgets([...budgets, ...copied])");
        expect(cashFlow).toContain("Transactions will not be changed.");
        expect(cashFlow).toContain("if (!budgetStorageHealthy)");
    });
});

describe('monthly budget backup contract', () => {
    it('provides a separate local JSON budget backup with validated, confirmed restore', async () => {
        const [html, cashFlow] = await Promise.all([
            readDashboardFile('index.html'),
            readDashboardFile('cashflow.js')
        ]);
        expect(html).toContain('id="cash-flow-budget-export-json"');
        expect(html).toContain('id="cash-flow-budget-import-json"');
        expect(cashFlow).toContain("schemaVersion: 1, currency: CURRENCY, exportedAt: new Date().toISOString(), budgets");
        expect(cashFlow).toContain("payload.schemaVersion !== 1");
        expect(cashFlow).toContain("const imported = validateCashFlowBudgets(payload.budgets);");
        expect(cashFlow).toContain("const confirmed = await confirmInPage(preview, {");
        expect(cashFlow).toContain("title: 'Budget backup restore preview'");
        expect(cashFlow).toContain("Cash-flow transactions will not be changed.");
        expect(cashFlow).toContain("if (!isLoopback(windowRef.location.hostname))");
    });
});

describe('monthly budget overview contract', () => {
    it('summarizes only explicitly budgeted categories and explains the aggregation boundary', async () => {
        const [html, cashFlow] = await Promise.all([
            readDashboardFile('index.html'),
            readDashboardFile('cashflow.js')
        ]);
        expect(html).toContain('id="cash-flow-budget-total"');
        expect(html).toContain('id="cash-flow-budget-actual"');
        expect(html).toContain('id="cash-flow-budget-remaining"');
        expect(html).toContain('id="cash-flow-budget-utilization"');
        expect(html).toContain('id="cash-flow-budget-overrun-count"');
        expect(html).toContain('id="cash-flow-budget-overrun-total"');
        expect(html).toContain('Positive category overruns only');
        expect(cashFlow).toContain('const overBudgetRows = budgetedRows.filter((item) => item.actual > item.budget)');
        expect(cashFlow).toContain('const totalOverrun = overBudgetRows.reduce((total, item) => total + (item.actual - item.budget), 0)');
        expect(cashFlow).toContain('overrunIsFinite ? money(totalOverrun) :');

        expect(html).toContain('expenses in categories without a budget');
        expect(cashFlow).toContain("const budgetedRows = [...combined.values()].filter((item) => item.budget !== null);");
        expect(cashFlow).toContain("Number.isFinite(remainingAgainstBudget)");
        expect(cashFlow).toContain("const overallUtilization = totalBudget > 0");
    });
});

describe('annual cash-flow category breakdown contract', () => {
    it('renders selected-year category totals and provides a guarded CSV export', async () => {
        const [html, app] = await Promise.all([
            readDashboardFile('index.html'),
            readDashboardFile('cashflow.js')
        ]);
        expect(html).toContain('id="cash-flow-annual-category-heading"');
        expect(html).toContain('id="cash-flow-annual-category-year"');
        expect(html).toContain('id="cash-flow-annual-category-rows"');
        expect(html).toContain('id="cash-flow-annual-category-empty"');
        expect(html).toContain('id="cash-flow-export-annual-categories-csv"');
        expect(app).toContain("const annualCategoryEntries = entries.filter((entry) => entry.date.startsWith(annualCategoryYearFilter.value))");
        expect(app).toContain('const annualCategories = summarizeCashFlowByCategory(annualCategoryEntries, \'all\')');
        expect(app).toContain("$('#cash-flow-export-annual-categories-csv').addEventListener('click'");
        expect(app).toContain('isLoopback(windowRef.location.hostname)');
        expect(app).toContain('cashFlowCategorySummaryToCsv(yearEntries, \'all\')');
        expect(app).toContain('!Number.isFinite(annualCategoryExpenses) || annualCategoryExpenses === 0');
        expect(app).toContain('if (!Number.isFinite(annualExpenses))');
        expect(app).toContain('Annual expense totals exceed the supported numeric range; export is unavailable.');
    });
});

describe('monthly cash-flow category breakdown contract', () => {
    it('renders a selected recorded month independently of transaction filters and guards the local CSV export', async () => {
        const [html, app, ledger] = await Promise.all([
            readDashboardFile('index.html'),
            readDashboardFile('cashflow.js'),
            readDashboardFile('cashflow-ledger.js')
        ]);
        expect(html).toContain('id="cash-flow-monthly-category-heading"');
        expect(html).toContain('id="cash-flow-monthly-category-month"');
        expect(html).toContain('id="cash-flow-monthly-category-rows"');
        expect(html).toContain('id="cash-flow-monthly-category-empty"');
        expect(html).toContain('id="cash-flow-export-monthly-categories-csv"');
        expect(app).toContain("const categoryMonths = [...new Set(entries.map((entry) => entry.date.slice(0, 7)))].sort((a, b) => b.localeCompare(a))");
        expect(app).toContain("const monthlyCategoryEntries = entries.filter((entry) => entry.date.startsWith(monthlyCategoryMonthFilter.value))");
        expect(app).toContain("summarizeCashFlowByCategory(monthlyCategoryEntries, 'all')");
        expect(app).toContain("$('#cash-flow-monthly-category-month').addEventListener('change', render)");
        expect(app).toContain("$('#cash-flow-export-monthly-categories-csv').addEventListener('click'");
        expect(app).toContain('Monthly category export is unavailable because saved cash-flow data could not be validated.');
        expect(app).toContain("cashFlowCategorySummaryToCsv(monthEntries, 'all')");
        expect(app).toContain('if (!Number.isFinite(monthExpenses))');
        expect(app).toContain('Monthly expense totals exceed the supported numeric range; export is unavailable.');
        expect(ledger).toContain("['category', 'income', 'expenses', 'expense_share_percent', 'net', 'transaction_count']");
    });
});

describe('recurring cash-flow category breakdown contract', () => {
    it('groups explicitly recurring transactions by category and exports a guarded selected-period CSV', async () => {
        const [html, app, ledger] = await Promise.all([
            readDashboardFile('index.html'),
            readDashboardFile('cashflow.js'),
            readDashboardFile('cashflow-ledger.js')
        ]);
        expect(html).toContain('id="cash-flow-recurring-category-heading"');
        expect(html).toContain('id="cash-flow-recurring-category-rows"');
        expect(html).toContain('id="cash-flow-recurring-category-empty"');
        expect(html).toContain('id="cash-flow-export-recurring-category-csv"');
        expect(app).toContain("const recurringCategories = summarizeCashFlowByCategory(recurringEntries, 'all')");
        expect(app).toContain("$('#cash-flow-export-recurring-category-csv').addEventListener('click'");
        expect(app).toContain('Recurring category export is unavailable because saved cash-flow data could not be validated.');
        expect(app).toContain("cashFlowCategorySummaryToCsv(recurringEntries, 'all')");
        expect(app).toContain('if (!Number.isFinite(recurringExpenses))');
        expect(app).toContain('Recurring expense totals exceed the supported numeric range; export is unavailable.');
        expect(ledger).toContain("['category', 'income', 'expenses', 'expense_share_percent', 'net', 'transaction_count']");
    });
});

describe('monthly cash-flow comparison contract', () => {
    it('compares two explicitly selected recorded months and guards a local-only CSV export', async () => {
        const [html, app] = await Promise.all([
            readDashboardFile('index.html'),
            readDashboardFile('cashflow.js')
        ]);
        expect(html).toContain('id="cash-flow-monthly-comparison-heading"');
        expect(html).toContain('id="cash-flow-comparison-current-month"');
        expect(html).toContain('id="cash-flow-comparison-base-month"');
        expect(html).toContain('id="cash-flow-monthly-comparison-rows"');
        expect(html).toContain('Difference means selected month minus comparison month.');
        expect(html).toContain('id="cash-flow-export-monthly-comparison-csv"');
        expect(app).toContain('const comparisonMonths = monthlySummaries.map((item) => item.month)');
        expect(app).toContain("calculateCashFlowSavingsRate(currentComparison.income, currentComparison.expenses)");
        expect(app).toContain("$('#cash-flow-comparison-current-month').addEventListener('change', render)");
        expect(app).toContain("$('#cash-flow-comparison-base-month').addEventListener('change', render)");
        expect(app).toContain("$('#cash-flow-export-monthly-comparison-csv').addEventListener('click'");
        expect(app).toContain('Monthly comparison export is unavailable because saved cash-flow data could not be validated.');
        expect(app).toContain("['metric', 'selected_month', 'selected_value', 'comparison_month', 'comparison_value', 'difference']");
        expect(app).toContain('Monthly comparison contains a numeric difference outside the supported range; export is unavailable.');
    });
});

describe('annual cash-flow category comparison contract', () => {
    it('compares category income and expenses across selected years and includes category rows in local CSV export', async () => {
        const [html, app] = await Promise.all([
            readDashboardFile('index.html'),
            readDashboardFile('cashflow.js')
        ]);
        expect(html).toContain('Category drivers');
        expect(html).toContain('id="cash-flow-annual-category-comparison-rows"');
        expect(html).toContain('id="cash-flow-annual-category-comparison-empty"');
        expect(html).toContain('Expense difference is selected year minus comparison year');
        expect(app).toContain("summarizeCashFlowByCategory(entries.filter((entry) => entry.date.startsWith(currentYearComparison.year)), 'all')");
        expect(app).toContain("summarizeCashFlowByCategory(entries.filter((entry) => entry.date.startsWith(baseYearComparison.year)), 'all')");
        expect(app).toContain("['record_type', 'metric', 'category', 'selected_year', 'selected_value', 'comparison_year', 'comparison_value', 'difference']");
        expect(app).toContain("csvRows.push(['category', 'expenses', item.category");
        expect(app).toContain("'pfo-cash-flow-annual-comparison.csv'");
        // Formula-safe: annual-comparison rows render through the
        // shared cash-flow CSV cell, never hand-rolled quoting.
        expect(app).toContain('csvRows.map((row) => row.map(cashFlowCsvCell).join(\',\'))');
    });
});

describe('annual cash-flow comparison contract', () => {
    it('compares recorded years, shows percentage-point savings-rate changes, and restricts CSV export to the local workspace', async () => {
        const [html, app] = await Promise.all([
            readDashboardFile('index.html'),
            readDashboardFile('cashflow.js')
        ]);
        expect(html).toContain('id="cash-flow-annual-comparison-heading"');
        expect(html).toContain('id="cash-flow-comparison-current-year"');
        expect(html).toContain('id="cash-flow-comparison-base-year"');
        expect(html).toContain('id="cash-flow-annual-comparison-rows"');
        expect(html).toContain('Difference means selected year minus comparison year.');
        expect(html).toContain('id="cash-flow-export-annual-comparison-csv"');
        expect(app).toContain('const comparisonYears = annualSummaries.map((item) => item.year)');
        expect(app).toContain("calculateCashFlowSavingsRate(currentYearComparison.income, currentYearComparison.expenses)");
        expect(app).toContain("differenceLabel = label === 'Savings rate'");
        expect(app).toContain("$('#cash-flow-export-annual-comparison-csv').addEventListener('click'");
        expect(app).toContain('Annual comparison export is unavailable because saved cash-flow data could not be validated.');
        expect(app).toContain("['record_type', 'metric', 'category', 'selected_year', 'selected_value', 'comparison_year', 'comparison_value', 'difference']");
        expect(app).toContain('Annual comparison contains a numeric difference outside the supported range; export is unavailable.');
        expect(app).toContain("'pfo-cash-flow-annual-comparison.csv'");
    });
});

describe('annual cash-flow summary export contract', () => {
    it('exposes an annual summary export backed by validated recorded transactions and local-only controls', async () => {
        const [html, app, ledger] = await Promise.all([
            readDashboardFile('index.html'),
            readDashboardFile('cashflow.js'),
            readDashboardFile('cashflow-ledger.js')
        ]);
        expect(html).toContain('id="cash-flow-export-annual-csv"');
        expect(app).toContain("$('#cash-flow-export-annual-csv').addEventListener('click'");
        expect(app).toContain("cashFlowAnnualSummaryToCsv(entries)");
        expect(app).toContain("isLoopback(windowRef.location.hostname)");
        expect(app).toContain("'pfo-cash-flow-annual-summary.csv'");
        expect(ledger).toContain("['year', 'income', 'expenses', 'net', 'savings_rate_percent', 'transaction_count']");
        expect(ledger).toContain('Annual cash flow totals exceed the supported numeric range.');
    });
});

describe('annual cash-flow trend table contract', () => {
    it('renders annual totals from the shared annual aggregator with explicit empty state and historical-only wording', async () => {
        const [html, app, ledger] = await Promise.all([
            readDashboardFile('index.html'),
            readDashboardFile('cashflow.js'),
            readDashboardFile('cashflow-ledger.js')
        ]);
        expect(html).toContain('id="cash-flow-annual-heading"');
        expect(html).toContain('id="cash-flow-annual-rows"');
        expect(html).toContain('id="cash-flow-annual-empty"');
        expect(html).toContain('This is a historical summary, not a forecast.');
        expect(app).toContain("const annualSummaries = summarizeCashFlowByYear(entries)");
        expect(app).toContain("$('#cash-flow-annual-empty').hidden = annualSummaries.length !== 0");
        expect(ledger).toContain('export function summarizeCashFlowByYear(entries)');
    });
});

describe('budget performance trend contract', () => {
    it('wires the monthly budget performance table to the trend renderer', async () => {
        const [html, cashFlow] = await Promise.all([readDashboardFile('index.html'), readDashboardFile('cashflow.js')]);
        expect(html).toContain('id="cash-flow-budget-performance-rows"');
        expect(html).toContain('id="cash-flow-budget-performance-empty"');
        expect(cashFlow).toContain('function budgetPerformanceTrendRows()');
        expect(cashFlow).toContain('function renderBudgetPerformanceTrend()');
        expect(cashFlow).toContain('renderBudgetPerformanceTrend();');
        expect(cashFlow).toContain('function budgetPerformanceTrendToCsv()');
        expect(cashFlow).toContain("addEventListener('click', () => {");
        expect(cashFlow).toContain("'pfo-monthly-budget-performance.csv'");
        expect(cashFlow).toContain("'budget_used_percent'");
        expect(cashFlow).toContain('isLoopback(windowRef.location.hostname)');
        expect(html).toContain('id="cash-flow-budget-performance-export-csv"');
        expect(html).toContain('Months with saved budgets');
    });
});

describe('monthly budget utilization contract', () => {
    it('shows budget-used percentage and exports the same metric without inventing a budget', async () => {
        const [html, cashFlow] = await Promise.all([
            readDashboardFile('index.html'),
            readDashboardFile('cashflow.js')
        ]);
        expect(html).toContain('<th scope="col">Budget used</th>');
        expect(cashFlow).toContain('function budgetUtilizationPercent(budget, actual)');
        expect(cashFlow).toContain("utilization === null ? '—' : utilization.toFixed(1) + '%'");
        expect(cashFlow).toContain("'budget_used_percent'");
        expect(cashFlow).toContain('budgetUtilizationPercent(item.budget, item.actual) ??');
        expect(cashFlow).toContain('if (budget === null) return null;');
        expect(cashFlow).toContain('Number.isFinite(percentage)');
    });
});

describe('dashboard export reliability', () => {
    it('keeps the JSON backup object URL alive briefly after initiating download', async () => {
        const app = await readDashboardFile('app.js');
        const exportData = app.slice(app.indexOf('function exportData()'), app.indexOf('function exportCsv()'));

        expect(exportData).toContain("link.download = 'pfo-os-full-workspace-backup-' + localDate + '.json';");
        // Compact JSON: pretty-printing can push a near-cap workspace
        // past the 32 MiB import limit, so the export would not
        // re-import. Both backup exports stay compact.
        expect(exportData).toContain('new Blob([JSON.stringify(payload)]');
        const sqliteExport = app.slice(app.indexOf('async function exportSavedDatabaseBackup()'),
            app.indexOf('const DATABASE_AUTO_SAVE_RETRY_DELAYS_MS'));
        expect(sqliteExport).toContain('new Blob([JSON.stringify(payload)]');
        expect(app).not.toContain('JSON.stringify(payload, null, 2)');
        expect(exportData).toContain('document.body.append(link);');
        expect(exportData).toContain('link.remove();');
        expect(exportData).toMatch(/setTimeout\(\(\) => URL\.revokeObjectURL\(url\), 1000\)/);
        expect(exportData).not.toMatch(/link\.click\(\);\s*URL\.revokeObjectURL\(url\)/);
    });
});



describe('dashboard accessibility contracts', () => {
    it('associates labels with FIRE and goal tracker form controls', async () => {
        const html = await readDashboardFile('index.html');
        const fireSection = html.slice(html.indexOf('id="fire-planner"'), html.indexOf('id="goal-tracker"'));
        const goalSection = html.slice(html.indexOf('id="goal-tracker"'), html.indexOf('id="records"'));

        for (const [sectionName, section] of [['FIRE planner', fireSection], ['Goal tracker', goalSection]]) {
            const controlIds = [...section.matchAll(/<(?:input|select|textarea)\b[^>]*\bid=["']([^"']+)["'][^>]*>/gi)]
                .map((match) => match[1])
                .filter((id) => !['import-file'].includes(id));

            expect(
                controlIds,
                sectionName + ' section must expose controls for label validation'
            ).not.toHaveLength(0);

            for (const id of controlIds) {
                expect(
                    section,
                    sectionName + ' control #' + id + ' must have an explicitly associated label'
                ).toMatch(new RegExp("<label\\b[^>]*\\bfor=[\"']" + id + "[\"']"));
            }
        }
    });

    it('exposes result announcements, validation alerts, and a named native progress indicator', async () => {
        const html = await readDashboardFile('index.html');
        const fireSection = html.slice(html.indexOf('id="fire-planner"'), html.indexOf('id="goal-tracker"'));
        const goalSection = html.slice(html.indexOf('id="goal-tracker"'), html.indexOf('id="records"'));

        expect(fireSection).toMatch(/id=["']fire-validation["'][^>]*role=["']alert["']/);
        expect(fireSection).toMatch(/id=["']fire-results["'][^>]*aria-live=["']polite["']/);
        expect(fireSection).toMatch(/id=["']fire-comparison["'][^>]*aria-labelledby=["']fire-comparison-heading["']/);
        expect(goalSection).toMatch(/id=["']goal-validation["'][^>]*role=["']alert["']/);
        expect(goalSection).toMatch(/id=["']goal-results["'][^>]*aria-live=["']polite["']/);
        expect(goalSection).toMatch(/<progress\b[^>]*id=["']goal-progress-bar["'][^>]*aria-label=["']Goal completion percentage["']/);
        const app = await readDashboardFile('app.js');
        expect(app).toContain("number(goal.result.progressPercent) + ' percent of target'");
        expect(html).toMatch(/<section\b[^>]*id=["']goal-tracker["'][^>]*aria-labelledby=["']goal-tracker-heading["']/);
    });
});

describe('budget history status filter contract', () => {
    it('filters historical budget comparisons by the recorded budget status and resets all filters', async () => {
        const [html, cashFlow] = await Promise.all([
            readDashboardFile('index.html'),
            readDashboardFile('cashflow.js')
        ]);
        expect(html).toContain('id="cash-flow-budget-history-status-filter"');
        expect(html).toContain('<option value="Over budget">Over budget</option>');
        expect(html).toContain('<option value="Within budget">Within budget</option>');
        expect(html).toContain('<option value="Not spent">Not spent</option>');
        expect(html).toContain('<option value="No budget set">No budget set</option>');
        expect(cashFlow).toContain("&& (!statusFilter.value || item.status === statusFilter.value)");
        expect(cashFlow).toContain("'cash-flow-budget-history-status-filter'])");
        expect(cashFlow).toContain("$('#cash-flow-budget-history-status-filter').value = '';");
        expect(cashFlow).toContain("'No budget set'");
    });
});

describe('cash-flow CSV import duplicate preview', () => {
    it('warns about exact duplicate rows within the selected CSV before replacement or append', async () => {
        const cashFlow = await readDashboardFile('cashflow.js');
        expect(cashFlow).toContain('const seenImported = [];');
        expect(cashFlow).toContain('let duplicateInFileCount = 0;');
        expect(cashFlow).toContain('findPotentialDuplicateCashFlowEntry(seenImported, candidate)');
        expect(cashFlow).toContain("'Potential exact duplicates within the selected CSV: ' + duplicateInFileCount");
        expect(cashFlow).toContain("'Potential exact duplicates against the existing ledger: ' + duplicateCount");
        expect(cashFlow).toContain('They will be retained if you continue.');
    });
});

describe('cash-flow CSV import preview detail', () => {
    it('shows imported income and expense counts and the imported date range before confirmation', async () => {
        const cashFlow = await readDashboardFile('cashflow.js');
        expect(cashFlow).toContain("const importedIncomeCount = imported.filter((item) => item.type === 'income').length;");
        expect(cashFlow).toContain('const importedExpenseCount = imported.length - importedIncomeCount;');
        expect(cashFlow).toContain("const importedDates = imported.map((item) => item.date).sort();");
        expect(cashFlow).toContain("'Imported income transactions: ' + importedIncomeCount");
        expect(cashFlow).toContain("'Imported expense transactions: ' + importedExpenseCount");
        expect(cashFlow).toContain("'Imported transaction date range: ' + importedDateRange");
        expect(cashFlow).toContain("'Total transactions after import: ' + next.length");
    });
});

describe('cash-flow amount range filter contract', () => {
    it('exposes minimum and maximum amount filters and applies them to visible transactions and exports', async () => {
        const [html, cashFlow, ledger] = await Promise.all([
            readDashboardFile('index.html'),
            readDashboardFile('cashflow.js'),
            readDashboardFile('cashflow-ledger.js')
        ]);
        expect(html).toContain('id="cash-flow-amount-min"');
        expect(html).toContain('id="cash-flow-amount-max"');
        expect(cashFlow).toContain("minAmount: $('#cash-flow-amount-min').value === '' ? null : Number($('#cash-flow-amount-min').value)");
        expect(cashFlow).toContain("maxAmount: $('#cash-flow-amount-max').value === '' ? null : Number($('#cash-flow-amount-max').value)");
        expect(cashFlow).toContain('const invalidAmountRange =');
        expect(cashFlow).toContain("$('#cash-flow-export-filtered-csv').disabled = invalidFilterRange;");
        expect(cashFlow).toContain("$('#cash-flow-amount-min').value = '';");
        expect(ledger).toContain('(minAmount === null || entry.amount >= minAmount)');
        expect(ledger).toContain('(maxAmount === null || entry.amount <= maxAmount)');
    });
});


describe('monthly category cash-flow comparison contract', () => {
    it('compares selected months by category and offers a guarded formula-safe CSV export', async () => {
        const [html, cashFlow] = await Promise.all([
            readDashboardFile('index.html'),
            readDashboardFile('cashflow.js')
        ]);
        expect(html).toContain('id="cash-flow-monthly-category-comparison-heading"');
        expect(html).toContain('id="cash-flow-monthly-category-comparison-rows"');
        expect(html).toContain('id="cash-flow-monthly-category-comparison-empty"');
        expect(html).toContain('id="cash-flow-export-monthly-category-comparison-csv"');
        expect(cashFlow).toContain("$('#cash-flow-export-monthly-category-comparison-csv').addEventListener('click'");
        expect(cashFlow).toContain('const currentMonthCategories = currentComparison');
        expect(cashFlow).toContain('const baseMonthCategories = baseComparison');
        expect(cashFlow).toContain("item.category.toLocaleLowerCase('en-US')");
        expect(cashFlow).toContain('isLoopback(windowRef.location.hostname)');
        expect(cashFlow).toContain('pfo-cash-flow-monthly-category-comparison-');
        expect(cashFlow).toContain('Monthly category comparison export is unavailable because saved cash-flow data could not be validated.');
    });
});


describe('financial health dashboard contract', () => {
    it('surfaces the combined overview and refreshes it after cash-flow and budget changes', async () => {
        const [html, app, cashFlow] = await Promise.all([
            readDashboardFile('index.html'),
            readDashboardFile('app.js'),
            readDashboardFile('cashflow.js')
        ]);
        expect(html).toContain('id="financial-health-dashboard"');
        expect(html).toContain('id="financial-health-metrics"');
        expect(html).toContain('id="financial-health-status"');
        expect(app).toContain("calculateFinancialHealth({ records, cashFlowEntries: entries, budgets, goals: savedGoals, month })");
        expect(app).toContain("isPrivateWorkspaceAllowed(window.location.hostname)");
        expect(app).toContain("workspace !== 'private'");
        expect(cashFlow).toContain("dispatchEvent(new Event('pfo:cashflow-updated'))");
        expect(app).toContain("window.addEventListener('pfo:cashflow-updated', () => { renderFinancialHealth(); scheduleDatabaseAutoSave(); })");
    });
});


describe('FIRE goal gap analysis contract', () => {
    it('renders funding coverage, corpus gap, required contribution, and monthly equivalent', async () => {
        const [html, app, css] = await Promise.all([
            readDashboardFile('index.html'),
            readDashboardFile('app.js'),
            readDashboardFile('styles.css')
        ]);
        expect(html).toContain('id="fire-gap-analysis-heading"');
        expect(html).toContain('id="fire-gap-analysis-metrics"');
        expect(html).toContain('id="fire-gap-analysis-note"');
        expect(app).toContain('function renderFireGapAnalysis(result, input, requiredAnnualContribution = null)');
        expect(app).toContain("['Target corpus funded'");
        expect(app).toContain("['Required annual contribution'");
        expect(app).toContain("['Additional contribution equivalent'");
        expect(app).toContain('Math.max(0, required - input.annualContribution)');
        expect(app).toContain('const additionalAnnual = required === null ? null : Math.max(0, required - input.annualContribution)');
        expect(app).toContain('renderFireGapAnalysis(result, input, required)');
        expect(css).toContain('.fire-gap-grid');
        expect(css).toContain('@media(max-width:680px){.fire-gap-grid{grid-template-columns:minmax(0,1fr)}}');
    });
});


describe('monthly financial review report contract', () => {
    it('connects an explicitly selected month to a guarded, offline report using validated local records', async () => {
        const [html, app, report, css] = await Promise.all([
            readDashboardFile('index.html'),
            readDashboardFile('app.js'),
            readDashboardFile('monthly-financial-review.js'),
            readDashboardFile('styles.css')
        ]);
        expect(html).toContain('id="monthly-review-month"');
        expect(html).toContain('id="monthly-review-export-button"');
        expect(app).toContain("$('#monthly-review-export-button').addEventListener('click', exportMonthlyFinancialReview)");
        expect(app).toContain("workspace !== 'private'");
        expect(app).toContain("isPrivateWorkspaceAllowed(window.location.hostname)");
        expect(app).toContain("validateCashFlowEntries(sharedWorkspaceSnapshot().read(CASH_FLOW_STORAGE_KEY, []))");
        expect(app).toContain("buildMonthlyFinancialReview({ entries, budgets, goals: savedGoals, month, generatedAt: new Date() })");
        expect(app).toContain("pfo-os-monthly-financial-review-' + month + '.html'");
        expect(report).toContain('function buildMonthlyFinancialReview');
        expect(report).toContain('function renderMonthlyFinancialReviewHtml');
        expect(report).toContain('No forecasts, inferred transactions, or recommendations.');
        expect(report).toContain('categoryComparison');
        expect(report).toContain('Category changes vs prior month');
        expect(report).toContain('Income change');
        expect(report).toContain('Expense change');
        expect(css).toContain('.monthly-review-launcher');
        expect(css).toContain('@media(max-width:700px){.monthly-review-launcher{grid-template-columns:1fr}');
    });
});


describe('full workspace backup contract', () => {
    it('exports and restores validated records, goals, cash-flow transactions, and budgets as one local backup', async () => {
        const [app, backup, cashflow, calendarWorkspace, html] = await Promise.all([
            readDashboardFile('app.js'),
            readDashboardFile('backup.js'),
            readDashboardFile('cashflow.js'),
            readDashboardFile('investment-drawdown-calendar-workspace.js'),
            readDashboardFile('index.html')
        ]);
        expect(app).toContain('schemaVersion: isPrivateExport ? 16 : 1');
        expect(app).toContain('payload.cashFlowEntries = validateCashFlowEntries(sharedWorkspaceSnapshot().read(CASH_FLOW_STORAGE_KEY, []))');
        expect(app).toContain('payload.budgets = validateCashFlowBudgets(sharedWorkspaceSnapshot().read(CASH_FLOW_BUDGETS_STORAGE_KEY, []))');
        expect(app).toContain('payload.historicalSnapshots = historicalSnapshots');
        expect(app).toContain('investmentAccounts:');
        expect(app).toContain('const investmentCollections = readInvestmentLedgerCollections()');
        expect(app).toContain('...investmentCollections');
        expect(app).toContain('Object.assign(payload, readInvestmentAllocationPolicies())');
        expect(app).toContain('Object.assign(payload, readInvestmentConcentrationPolicies())');
        expect(app).toContain('Object.assign(payload, readInvestmentExposurePolicies())');
        expect(app).toContain('Object.assign(payload, readInvestmentDrawdownSnapshots())');
        expect(app).toContain('persistInvestmentDrawdownSnapshots(backup.investmentDrawdownSnapshots, backup)');
        expect(app).toContain('persistInvestmentDrawdownCalendars(backup.investmentDrawdownCalendars, backup)');
        expect(app).toContain('Object.assign(payload, await resolveCanonicalFamilyRegistryCollections())');
        expect(app).toContain('const familyRegistry = await resolveCanonicalFamilyRegistryCollections()');
        expect(app).toContain("fetch('./api/v1/family-wealth'");
        expect(app).toContain('persistFamilyRegistryCollections(backup)');
        expect(app).toContain('FAMILY_REGISTRY_STORAGE_KEY');
        expect(app).toContain('familyRegistryStorageHealthy');
        expect(app).toContain('backup.includesFamilyRegistry');
        expect(app).toContain('includesFamilyRegistry');
        expect(app).toContain('validateFamilyRegistryCollections');
        expect(app).toContain('Object.assign(payload, readLedgerImportTemplates())');
        expect(app).toContain('Object.assign(payload, readLedgerPendingReviewQueue())');
        expect(app).toContain('Object.assign(payload, readLedgerReconciliationHistory())');
        expect(app).toContain('persistLedgerImportTemplates(backup)');
        expect(app).toContain('persistLedgerPendingReviewQueue(backup)');
        expect(app).toContain('persistLedgerReconciliationHistory(backup)');
        expect(app).toContain('corporateActions: localStorage.getItem(INVESTMENT_CORPORATE_ACTIONS_STORAGE_KEY) === null');
        expect(app).toContain('result.investmentCorporateActions ?? []');
        expect(app).toContain('LEDGER_IMPORT_TEMPLATES_STORAGE_KEY');
        expect(app).toContain('LEDGER_PENDING_REVIEW_STORAGE_KEY');
        expect(app).toContain('LEDGER_RECONCILIATION_HISTORY_STORAGE_KEY');
        expect(app).toContain('ledgerCollectionsStorageHealthy');
        expect(app).toContain('backup.includesLedgerImportTemplates');
        expect(app).toContain('backup.includesLedgerPendingReviewQueue');
        expect(app).toContain('backup.includesLedgerReconciliationHistory');
        expect(app).toContain('includesLedgerImportTemplates');
        expect(app).toContain('validateLedgerImportTemplates');
        expect(app).toContain('validateLedgerPendingReviewQueue');
        expect(app).toContain('validateLedgerReconciliationHistory');
        expect(app).toContain('initializeInvestmentDrawdownCalendarWorkspace');
        expect(app).toContain('investmentDrawdownCalendars');
        expect(calendarWorkspace).toContain('expectedDailyCloseAt');
        expect(calendarWorkspace).toContain('supersedesCalendarId');
        expect(calendarWorkspace).toContain('dependencies.isPrivateWorkspace()');
        expect(html).toContain('id="investment-drawdown-calendar"');
        expect(html).toContain('id="investment-drawdown-calendar-history"');
        expect(app).toContain('INVESTMENT_DRAWDOWN_SNAPSHOT_STORAGE_KEY');
        expect(app).toContain('persistInvestmentExposurePolicies(backup.investmentExposurePolicies)');
        expect(app).toContain('INVESTMENT_EXPOSURE_POLICY_STORAGE_KEY');
        expect(app).toContain('INVESTMENT_CONCENTRATION_STORAGE_KEY');
        expect(app).toContain('persistInvestmentConcentrationPolicies(backup.investmentConcentrationPolicies)');
        expect(app).toContain('INVESTMENT_ALLOCATION_STORAGE_KEY');
        expect(app).toContain('persistInvestmentAllocationPolicies(backup.investmentAllocationPolicies)');
        expect(app).toContain('backup.includesHistoricalSnapshots && !persistJson(localStorage, HISTORICAL_STORAGE_KEY, backup.historicalSnapshots)');
        expect(app).toContain("'pfo-os-full-workspace-backup-' + localDate + '.json'");
        expect(app).toContain("window.dispatchEvent(new Event('pfo:cashflow-restored'))");
        expect(backup).toContain('includesCashFlow');
        expect(backup).toContain('includesHistoricalSnapshots');
        expect(backup).toContain('includesInvestmentLedger');
        expect(backup).toContain('includesInvestmentDrawdownSnapshots');
        expect(backup).toContain('includesInvestmentAllocationPolicies');
        expect(backup).toContain('includesInvestmentConcentrationPolicies');
        expect(backup).toContain('includesInvestmentExposurePolicies');
        expect(backup).toContain('validateInvestmentExposurePolicyCollections');
        expect(backup).toContain('validateInvestmentConcentrationCollections(payload)');
        expect(backup).toContain('validateInvestmentAllocationCollections(payload)');
        expect(backup).toContain('validateInvestmentLedgerCollections(payload)');
        expect(backup).toContain('validateHistoricalSnapshots(payload.historicalSnapshots, expectedCurrency)');
        expect(backup).toContain('validateCashFlowEntries(payload.cashFlowEntries)');
        expect(backup).toContain('validateCashFlowBudgets(payload.budgets)');
        expect(cashflow).toContain("windowRef.addEventListener('pfo:cashflow-restored'");
    });
});

describe('cash-flow and budget import size guards', () => {
    it('rejects oversized files before FileReader allocates or decodes their contents', async () => {
        const cashFlow = await readDashboardFile('cashflow.js');
        expect(cashFlow).toContain('const MAX_IMPORT_FILE_BYTES = 10 * 1024 * 1024;');
        expect(cashFlow).toContain('function rejectOversizedImport(file, reportError, resetInput)');
        expect(cashFlow).toContain('file.size <= MAX_IMPORT_FILE_BYTES');
        expect(cashFlow).toContain('The selected file exceeds the 10 MiB import limit. Existing financial data was not changed.');
        expect(cashFlow).toContain("rejectOversizedImport(file, (text) => message(text, true)");
        expect(cashFlow).toContain("rejectOversizedImport(file, (text) => budgetMessage(text, true)");
        expect(cashFlow).toContain("$('#cash-flow-import-json').value = ''");
        expect(cashFlow).toContain("$('#cash-flow-budget-import-json').value = ''");
    });
});

describe('investment cash-flow CSV import size guard', () => {
    it('rejects oversized investment cash-flow files before FileReader decoding', async () => {
        const source = await readDashboardFile('investment-performance.js');
        expect(source).toContain('const MAX_IMPORT_FILE_BYTES = 10 * 1024 * 1024;');
        expect(source).toContain('file.size > MAX_IMPORT_FILE_BYTES');
        expect(source).toContain('The selected file exceeds the 10 MiB import limit. Existing cash flows were not changed.');
        expect(source).toContain("$('#investment-import-csv').value = ''");
        expect(source.indexOf('file.size > MAX_IMPORT_FILE_BYTES')).toBeLessThan(source.indexOf('const reader = new FileReader();'));
    });
});

describe('weighted investment exposure workspace integrity', () => {
    it('loads the private exposure workspace and resolves every referenced dashboard control', async () => {
        const [html, workspace, domain] = await Promise.all([
            readDashboardFile('index.html'),
            readDashboardFile('investment-exposure-workspace.js'),
            readDashboardFile('investment-exposure.js')
        ]);
        expect(html).toContain('id="investment-exposure-workspace"');
        expect(html).toContain('<script type="module" src="./investment-exposure-workspace.js"></script>');
        expect(workspace).toContain("from './investment-exposure.js'");
        expect(workspace).toContain("from './investment-portfolio.js'");
        expect(domain).toContain('export function analyzeInvestmentExposurePositions');
        const ids = new Set([...html.matchAll(/\bid=["']([^"']+)["']/g)].map((match) => match[1]));
        const referencedIds = [...new Set(
            [...workspace.matchAll(/\$\(['"]#([^'"]+)['"]\)/g)].map((match) => match[1])
        )];
        expect(referencedIds.filter((id) => !ids.has(id)), 'exposure workspace selectors must exist in HTML').toEqual([]);
    });

    it('keeps exposure authoring and analysis disabled outside the private workspace', async () => {
        const workspace = await readDashboardFile('investment-exposure-workspace.js');
        expect(workspace).toContain("function privateWorkspace()");
        expect(workspace).toContain("$('#investment-exposure-demo-note').hidden = enabled");
        expect(workspace).toContain("if (!enabled)");
        expect(workspace).toContain("panel.querySelectorAll('form input, form select, form button");
        expect(workspace).toContain("collectionGuard.write(CLASSIFICATION_KEY, JSON.stringify(validated), 'Investment exposure classifications')");
    });
});


describe('user-defined investment exposure policy workspace integrity', () => {
    it('loads the policy module and resolves every referenced dashboard control', async () => {
        const [html, workspace, domain, exposure] = await Promise.all([
            readDashboardFile('index.html'),
            readDashboardFile('investment-exposure-policy-workspace.js'),
            readDashboardFile('investment-exposure-policy.js'),
            readDashboardFile('investment-exposure.js')
        ]);
        expect(html).toContain('id="investment-exposure-policy-workspace"');
        expect(html).toContain('<script type="module" src="./investment-exposure-policy-workspace.js"></script>');
        expect(workspace).toContain("from './investment-exposure-policy.js'");
        expect(workspace).toContain("from './investment-exposure.js'");
        expect(domain).toContain('export function validateInvestmentExposurePolicy');
        expect(domain).toContain('export function evaluateInvestmentExposurePolicy');
        const ids = new Set([...html.matchAll(/\bid=["']([^"']+)["']/g)].map((match) => match[1]));
        const referencedIds = [...new Set(
            [...workspace.matchAll(/\$\\(['"]#([^'"]+)['"]\\)/g)].map((match) => match[1])
        )];
        expect(referencedIds.filter((id) => !ids.has(id)), 'exposure policy workspace selectors must exist in HTML').toEqual([]);
        expect(exposure).toContain('export function analyzeInvestmentExposurePositions');
    });

    it('keeps exposure policy authoring and evaluation disabled outside the private workspace', async () => {
        const workspace = await readDashboardFile('investment-exposure-policy-workspace.js');
        expect(workspace).toContain("function isPrivateWorkspace()");
        expect(workspace).toContain("$('#investment-exposure-policy-demo-note').hidden = enabled");
        expect(workspace).toContain("if (!enabled)");
        expect(workspace).toContain("panel.querySelectorAll('form input, form select, form button");
        expect(workspace).toContain("collectionGuard.write(POLICY_KEY, JSON.stringify(validated.investmentExposurePolicies), 'Investment exposure policies')");
    });
});


describe('account linking workspace integrity', () => {
    it('loads the linking module and resolves every referenced dashboard control', async () => {
        const [html, workspace, domain] = await Promise.all([
            readDashboardFile('index.html'),
            readDashboardFile('account-linking-workspace.js'),
            readDashboardFile('account-linking.js')
        ]);
        expect(html).toContain('id="account-linking"');
        expect(html).toContain('<script type="module" src="./account-linking-workspace.js"></script>');
        expect(html).toContain('href="#account-linking"');
        expect(workspace).toContain("from './account-linking.js'");
        expect(workspace).toContain("from './investment-ledger.js'");
        expect(workspace).toContain("from './family-registry.js'");
        expect(domain).toContain('export function validateAccountLinkCollection');
        expect(domain).toContain('export function createAccountLink');
        expect(domain).toContain('export function unlinkAccountLink');
        expect(domain).toContain('export function relinkAccountLink');
        const ids = new Set([...html.matchAll(/\bid=["']([^"']+)["']/g)].map((match) => match[1]));
        const referencedIds = [...new Set(
            [...workspace.matchAll(/\$\\(['"]#([^'"]+)['"]\\)/g)].map((match) => match[1])
        )];
        expect(referencedIds.filter((id) => !ids.has(id)), 'account linking workspace selectors must exist in HTML').toEqual([]);
    });

    it('keeps link authoring disabled outside the private workspace', async () => {
        const workspace = await readDashboardFile('account-linking-workspace.js');
        expect(workspace).toContain("function privateWorkspace()");
        expect(workspace).toContain("$('#account-linking-demo-note').hidden = enabled");
        expect(workspace).toContain("if (!enabled)");
        expect(workspace).toContain("panel.querySelectorAll('input, textarea, select, button'");
        expect(workspace).toContain("collectionGuard.write(ACCOUNT_LINKS_STORAGE_KEY, serializeAccountLinkCollection(links), 'Account links')");
        expect(workspace).toContain('Linked accounts must share a currency');
        expect(workspace).toContain('NEVER matched by similar names');
    });

    it('renders exactly once per link action, through the workspace-updated listener', async () => {
        // Regression pin: handlers used to dispatch pfo:workspace-updated
        // (whose listener renders) AND call render() directly, racing two
        // async renders; the later fillSelect could reset the select
        // values mid-flow and cross-link a wrong pair. Each action must
        // render once, via the listener.
        const workspace = await readDashboardFile('account-linking-workspace.js');
        // Targeted listener (ruling 4A migration): link actions
        // announce ACCOUNT_LINKS_STORAGE_KEY, which is a declared
        // dependency, so the listener still renders exactly once;
        // unscoped announcements (workspace switch) always render.
        expect(workspace).toContain('onWorkspaceUpdated(');
        expect(workspace).toContain('ACCOUNT_LINKS_STORAGE_KEY, ...Object.values(LEDGER_KEYS), REGISTRY_KEY], render)');
        expect(workspace).not.toMatch(
            /(?:dispatchEvent\(new Event\('pfo:workspace-updated'\)|announceWorkspaceUpdated\(window,.*\));\s*\n\s*render\(\);/,
        );
    });

    it('never dispatches workspace-updated and then renders directly, in any dashboard module', async () => {
        // Generalized double-render pin (owner-approved sweep,
        // 2026-12-18): every workspace re-renders on
        // pfo:workspace-updated, so a handler that also calls
        // render() directly renders twice and the second render can
        // clobber status or form state set after dispatch. Status
        // text is set after dispatch; renders never write it.
        const names = (await readdir(dashboardRoot)).filter((name) => name.endsWith('.js'));
        const offenders = [];
        for (const name of names) {
            const source = await readDashboardFile(name);
            if (/(?:dispatchEvent\(new Event\('pfo:workspace-updated'\)|announceWorkspaceUpdated\(window,.*\));\s*\n\s*render\(\);/.test(source)) {
                offenders.push(name);
            }
        }
        expect(offenders, 'dispatch-then-direct-render sites').toEqual([]);
    });

    it('never renders directly within three lines of an announcement (Wave P2 sweep)', async () => {
        // The adjacency pin above missed the remaining doubles:
        // render() separated from the announcement by a form reset
        // or selection lines, render() before the announcement,
        // and cross-function announce-then-render. Wave P2 removed
        // those in ai-explanation, allocation, concentration
        // (triple render), exposure-policy, instrument
        // classification and the drawdown calendar/snapshot
        // workspaces, and scoped app.js's own listener (goals +
        // drawdown dependencies, autosave unconditional) instead
        // of re-rendering four drawdown workspaces per announce.
        // app.js is allowlisted: its restore render() is the main
        // dashboard render, which no listener performs.
        const names = (await readdir(dashboardRoot)).filter(
            (name) => name.endsWith('.js') && name !== 'app.js');
        const offenders = [];
        for (const name of names) {
            const lines = (await readDashboardFile(name)).split('\n');
            lines.forEach((line, index) => {
                if (!line.includes('announceWorkspaceUpdated(window')
                    && !line.includes("dispatchEvent(new Event('pfo:workspace-updated'))")) return;
                for (let offset = -3; offset <= 3; offset += 1) {
                    if (offset === 0) continue;
                    if (/^\s*(await\s+)?render\(\);\s*$/.test(lines[index + offset] ?? '')) {
                        offenders.push(name + ':' + (index + 1));
                    }
                }
            });
        }
        expect(offenders, 'announce-adjacent direct render sites').toEqual([]);
        const app = await readDashboardFile('app.js');
        expect(app).toContain('shouldRefreshForEvent(event, [GOALS_STORAGE_KEY])');
        expect(app).toContain('INVESTMENT_DRAWDOWN_CALENDAR_STORAGE_KEY');
        expect(app).toContain("if (workspace === 'private') drawdownReportWorkspace?.render();");
    });

    it('wires the snapshot to resolve links from the server record merged with localStorage', async () => {
        const workspace = await readDashboardFile('investment-portfolio-snapshot-workspace.js');
        expect(workspace).toContain("from './account-linking.js'");
        expect(workspace).toContain('links: await readLinks()');
        expect(workspace).toContain("fetch('/api/v1/account-links'");
        expect(workspace).toContain("localStorage.getItem(ACCOUNT_LINKS_STORAGE_KEY)");
    });

    it('shows the linked family account on the investment accounts table', async () => {
        const html = await readDashboardFile('index.html');
        expect(html).toContain('<th>Linked family account</th>');
        const workspace = await readDashboardFile('investment-workspace.js');
        expect(workspace).toContain('readLinkedFamilyAccountIds');
        expect(workspace).toContain("'Not linked'");
        const familySetup = await readDashboardFile('family-setup.js');
        expect(familySetup).toContain('Linked ledger account: ');
        expect(familySetup).toContain('linkedLedgerAccountNames');
    });

    it('syncs links with the canonical server record and shows owner and basis', async () => {
        // Mission 9 sequence 5: links persist server-side; the
        // mirror/server reconciliation is the append-only merge,
        // and the operator sees whose account is being linked.
        const [html, workspace, app] = await Promise.all([
            readDashboardFile('index.html'),
            readDashboardFile('account-linking-workspace.js'),
            readDashboardFile('app.js'),
        ]);
        expect(workspace).toContain("fetch('/api/v1/account-links'");
        expect(workspace).toContain('mergeAccountLinkCollections');
        expect(workspace).toContain('familyAccountLabel');
        expect(html).toContain('<th>Owner</th><th>Ownership basis</th>');
        expect(html).toContain('fractional or joint ownership shares are not supported');
        expect(app).toContain('resolveCanonicalAccountLinks');
    });
});


describe('historical investment period comparison workspace', () => {
    it('wires a private-only comparison form, report exports, and controller modules', async () => {
        const [html, app, workspace, report] = await Promise.all([
            readDashboardFile('index.html'),
            readDashboardFile('app.js'),
            readDashboardFile('investment-period-comparison-workspace.js'),
            readDashboardFile('investment-period-comparison-report.js')
        ]);
        expect(html).toContain('id="investment-period-comparison-form"');
        expect(html).toContain('id="investment-period-comparison-download-html"');
        expect(html).toContain('id="investment-period-comparison-download-csv"');
        expect(html).toContain('label | startAt | endAt');
        expect(app).toContain("import { initializeInvestmentPeriodComparisonWorkspace } from './investment-period-comparison-workspace.js'");
        expect(app).toContain('periodComparisonWorkspace = initializeInvestmentPeriodComparisonWorkspace({');
        expect(app).toContain('periodComparisonWorkspace?.invalidate()');
        expect(workspace).toContain('compareInvestmentPerformancePeriods({ periods: analyses })');
        expect(workspace).toContain('latestReport.signature !== fingerprint(dependencies, form)');
        expect(workspace).toContain("form.addEventListener('input', invalidateChangedParameters)");
        expect(workspace).toContain('dependencies.isPrivateWorkspace()');
        expect(report).toContain('renderInvestmentPeriodComparisonHtml');
        expect(report).toContain('investmentPeriodComparisonToCsv');
        expect(report).not.toMatch(/<script\b/i);
    });
});

describe('v16 ledger workspace collections restore wiring', () => {
    it('persists the three ledger collections on restore gated on the validated includes flags', async () => {
        // Regression (#526 restore defect): validateBackupPayload returns
        // includes* flags, never schemaVersion, so gating restore on
        // backup.schemaVersion silently skipped persisting these three
        // collections while reporting success.
        const app = await readDashboardFile('app.js');
        expect(app).not.toContain('backup.schemaVersion === 16');
        expect(app).toContain('backup.includesLedgerCorrectionProposals');
        expect(app).toContain('persistLedgerWorkspaceCollections(localStorage, backup)');
    });

    it('shows the restore preview in an in-page dialog with last-drill state (Wave J3)', async () => {
        const app = await readDashboardFile('app.js');
        const html = await readDashboardFile('index.html');
        expect(html).toContain('id="restore-preview-dialog"');
        expect(html).toContain('id="restore-preview-text"');
        expect(html).toContain('id="restore-preview-confirm-button"');
        expect(html).toContain('id="restore-preview-cancel-button"');
        expect(html).toContain('id="audit-backup-last-drill"');
        expect(html).toContain('id="database-last-restore-drill"');
        expect(app).toContain('createRestorePreviewConfirmer');
        expect(app).toContain('preview.restoreDrillRestoredAt');
        expect(app).not.toContain('window.confirm(previewLines');
    });

    it('shows the v16 collection counts in the restore preview', async () => {
        const app = await readDashboardFile('app.js');
        expect(app).toContain('preview.investmentCorporateActionCount');
        expect(app).toContain('preview.accountLinkCount');
        expect(app).toContain('preview.ledgerCorrectionProposalCount');
        expect(app).toContain('preview.ledgerReconciliationFindingCount');
        expect(app).toContain('preview.investmentLedgerImportOutcomeCount');
    });
});

describe('dashboard FIFO delegation contract (Mission 9, sequence 6/7)', () => {
    it('delegates the projection to the canonical analytics engine with no JS mirror', async () => {
        const portfolio = await readDashboardFile('investment-portfolio.js');
        expect(portfolio).toContain(
            "import { analyzeInvestmentLedger } from './analytics-runtime/InvestmentLedgerAnalysis.js';",
        );
        expect(portfolio).toContain('analyzeInvestmentLedger({');
        // The deleted mirror's entry points must not return: a second
        // FIFO/corporate-action implementation in dashboard JS is the
        // drift risk sequence 6/7 removed.
        expect(portfolio).not.toContain('function applyCorporateAction');
        expect(portfolio).not.toContain('function possibleDividendDoubleCounts');
        expect(portfolio).not.toMatch(/lots\.push\(/);
        expect(portfolio).not.toMatch(/openLots/);
        const preparation = await readFile(
            new URL('../../../scripts/dashboard/prepare-calculators.mjs', import.meta.url),
            'utf8',
        );
        expect(preparation).toContain('InvestmentLedgerAnalysis.js');
        expect(preparation).toContain('InvestmentTransaction.js');
    });
});

describe('financial intelligence shell contract (Mission 10, J)', () => {
    it('wires nav, section and workspace script, rendering without innerHTML', async () => {
        const html = await readDashboardFile('index.html');
        expect(html).toContain('href="#financial-intelligence"');
        expect(html).toContain('id="financial-intelligence"');
        expect(html).toContain('id="intelligence-cards"');
        expect(html).toContain('src="./financial-intelligence-workspace.js"');
        const workspace = await readDashboardFile('financial-intelligence-workspace.js');
        // Provider text must never become markup.
        expect(workspace).not.toMatch(/\.innerHTML\s*=/);
        expect(workspace).toContain("window.addEventListener('pfo:intelligence-provider'");
        const helpers = await readDashboardFile('financial-intelligence.js');
        // The shell calculates nothing: no analytics imports.
        expect(helpers).not.toContain('analytics-runtime');
        expect(helpers).not.toMatch(/from '@pfo\//);
    });

    it('invalidates provider figures on workspace switch / ledger edit', async () => {
        // Regression pin (Mission 10 review): figures registered
        // from private records persisted into the sample workspace
        // because pfo:workspace-updated only re-rendered them.
        const workspace = await readDashboardFile('financial-intelligence-workspace.js');
        expect(workspace).toMatch(
            /window\.addEventListener\('pfo:workspace-updated', \(\) => \{\s*providers\.clear\(\);\s*render\(\);\s*\}\);/,
        );
    });

    it('listens for workspace updates on window in risk and performance panels', async () => {
        // Regression pins (Mission 10 review): portfolio-risk
        // listened on document while every dispatch is on window
        // (dead listener), and consolidated performance had no
        // update listener at all, so both kept stale/private
        // figures after a workspace switch or ledger edit.
        const risk = await readDashboardFile('portfolio-risk-workspace.js');
        // onWorkspaceUpdated registers on window (globalThis) with
        // declared dependencies; unscoped announcements refresh all.
        expect(risk).toContain('onWorkspaceUpdated([...Object.values(KEYS)');
        expect(risk).not.toContain("document.addEventListener('pfo:workspace-updated'");
        const performance = await readDashboardFile('consolidated-performance.js');
        // Ruling 4A: targeted invalidation — refresh only when a
        // ledger/corporate-action dependency changed; unknown
        // scope refreshes all.
        expect(performance).toContain('onWorkspaceUpdated([');
        expect(performance).toContain('CORPORATE_ACTIONS_STORAGE_NAMESPACE');
    });

    it('loads consolidated performance dynamically so a missing runtime module cannot kill app.js', async () => {
        // consolidated-performance.js statically imports the
        // generated analytics-runtime/ConsolidatedPerformance.js;
        // as a static app.js import, one missing generated file
        // failed the entire dashboard module graph.
        const app = await readDashboardFile('app.js');
        expect(app).not.toContain("from './consolidated-performance.js'");
        expect(app).toContain("import('./consolidated-performance.js')");
        expect(app).toContain('consolidated-performance-error');
    });
});

describe('shared snapshot migration: finding evidence + app payload readers (ruling 4A)', () => {
    it('finding-evidence workspace reads through the snapshot with targeted invalidation', async () => {
        const workspace = await readDashboardFile('ledger-finding-evidence-workspace.js');
        expect(workspace).toContain("from './workspace-snapshot.js'");
        expect(workspace).toContain('sharedWorkspaceSnapshot().read(LEDGER_FINDING_EVIDENCE_STORAGE_NAMESPACE, [])');
        expect(workspace).toContain('announceWorkspaceUpdated(window, [LEDGER_FINDING_EVIDENCE_STORAGE_NAMESPACE])');
        expect(workspace).toContain('onWorkspaceUpdated([');
        for (const dep of ['TRANSACTIONS_NAMESPACE', 'RUNS_NAMESPACE', 'SESSIONS_NAMESPACE',
            'PROPOSALS_NAMESPACE', 'FINDINGS_NAMESPACE']) {
            expect(workspace).toContain(dep + ',');
        }
        // Corrupt JSON must throw, never silently read as an empty
        // collection (the old readJson fallback swallow).
        expect(workspace).not.toContain('JSON.parse');
        expect(workspace).not.toContain("window.addEventListener('pfo:workspace-updated', render)");
    });

    it('app.js payload readers use the shared snapshot; only file/rollback parses remain', async () => {
        const app = await readDashboardFile('app.js');
        expect(app).toContain("from './workspace-snapshot.js'");
        expect(app).toContain('const parsed = sharedWorkspaceSnapshot().read(key, []);');
        expect(app).toContain('readLedgerWorkspaceCollections(localStorage)');
        // No stored-collection JSON.parse remains in app.js: the only
        // parses left are the imported backup file and a composite
        // in-memory map key. Presence checks, the size-guarded raw
        // account-connection parsers and rollback baselines keep
        // their raw getItem reads deliberately.
        const parses = app.split('\n').filter((line) => line.includes('JSON.parse'));
        expect(parses).toHaveLength(2);
        expect(parses[0]).toContain('JSON.parse(key)');
        expect(parses[1]).toContain('JSON.parse(String(reader.result))');
        // Scoped announcements for single-collection writes; the
        // workspace switch and full restore stay unscoped so every
        // listener refreshes and private figures never survive.
        expect(app).toContain('announceWorkspaceUpdated(window, [STORAGE_KEY])');
        expect(app).toContain('announceWorkspaceUpdated(window, [GOALS_STORAGE_KEY])');
        expect(app).toContain('announceWorkspaceUpdated(window, [HISTORICAL_STORAGE_KEY])');
        expect(app.split("window.dispatchEvent(new Event('pfo:workspace-updated'))")).toHaveLength(3);
    });

    it('ledger workspace collections read through readStoredJson with labelled corrupt-JSON failure', async () => {
        const collections = await readDashboardFile('ledger-workspace-collections.js');
        expect(collections).toContain("import { readStoredJson } from './workspace-snapshot.js';");
        expect(collections).toContain('readStoredJson(storage, key, null)');
        expect(collections).not.toContain('JSON.parse');
    });
});
