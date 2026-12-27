/**
 * Intelligence providers workspace (MAX EXECUTION, workstream P).
 *
 * Computes Mission 10 engine results from the private ledger and
 * registers them into the J shell slots. A/B/C/E compute directly
 * from ledger collections; F/H register when a portfolio snapshot
 * is built (`pfo:portfolio-snapshot-built`); D/G register honest
 * empty states until a simulation/explanation exists — no figure
 * is invented. Monthly report generation/download lives here:
 * HTML (print/PDF) and CSV from the canonical reports runtime.
 */
import { analyzeConsolidatedPerformance } from './analytics-runtime/ConsolidatedPerformance.js';
import { validateInvestmentLedgerCollections } from './investment-ledger.js';
import { analyzeInvestmentPortfolio, toLedgerAnalysisInput } from './investment-portfolio.js';
import {
    partitionStoredCorporateActionsForPortfolio,
    partitionedCorporateActions,
    readStoredCorporateActions,
    CORPORATE_ACTIONS_STORAGE_NAMESPACE,
} from './investment-corporate-actions.js';
import { buildTaxLotReport } from './investment-tax-lots.js';
import { analyzePortfolioRisk } from './portfolio-risk.js';
import { AI_RESEARCH_RECORDS_STORAGE_NAMESPACE, readAiResearchRecords } from './ai-research-records.js';
import {
    FIRE_SIMULATION_RECORDS_STORAGE_NAMESPACE,
    latestUsableFireRun,
    readFireSimulationRecords,
} from './fire-simulation-records.js';
import { onWorkspaceUpdated, sharedWorkspaceSnapshot } from './workspace-snapshot.js';
import {
    corporateActionsProvider,
    drillDownFilter,
    familyWealthProvider,
    filterTransactionsForDrillDown,
    fireProvider,
    monthlyCapitalGains,
    monthlyCashMovements,
    monthlyDataQualityExceptions,
    monthlyFireProgress,
    monthlyHouseholdCashFlow,
    monthlyLiabilitiesDetail,
    monthlyPerformanceDetail,
    monthlyRiskDetail,
    monthlyReportProvider,
    ownerDecisionsFromAlerts,
    performanceProvider,
    researchProvider,
    riskProvider,
    taxLotsProvider,
} from './intelligence-providers.js';

const $ = (selector) => document.querySelector(selector);
const KEYS = {
    investmentAccounts: 'pfo-os.investment-accounts.v1',
    investmentInstruments: 'pfo-os.investment-instruments.v1',
    investmentTransactions: 'pfo-os.investment-transactions.v1',
    investmentValuations: 'pfo-os.investment-valuations.v1',
};

let latestSnapshot = null;
let latestReport = null;
let latestPerformance = null;
let latestTaxReport = null;
let latestRiskSummary = null;
let latestUnappliedCorporateActions = [];

function register(slotId, provider) {
    window.dispatchEvent(new CustomEvent('pfo:intelligence-provider', {
        detail: { slotId, provider },
    }));
}

function readLedger() {
    const input = {};
    for (const [name, key] of Object.entries(KEYS)) {
        const value = sharedWorkspaceSnapshot().read(key, []);
        if (!Array.isArray(value)) throw new Error(`Saved ${name} data is not a collection.`);
        input[name] = value;
    }
    return validateInvestmentLedgerCollections(input);
}

function readClassifications() {
    const value = sharedWorkspaceSnapshot().read('pfo-os.instrument-classifications.v1', []);
    if (!Array.isArray(value)) throw new Error('Saved instrument classifications are not a collection.');
    return value;
}

function isPrivate() {
    return $('#workspace-label')?.textContent.includes('PRIVATE') ?? false;
}

function refreshLedgerProviders() {
    if (!isPrivate()) return;
    const asOfDate = new Date();
    try {
        const ledger = readLedger();
        const partition = partitionStoredCorporateActionsForPortfolio(
            readStoredCorporateActions(), asOfDate,
        );
        latestUnappliedCorporateActions = partition.unapplied;
        register('corporate-actions', corporateActionsProvider(partition, asOfDate));
        const assetClassByInstrumentId = {};
        for (const instrument of ledger.investmentInstruments) {
            if (instrument.type) assetClassByInstrumentId[instrument.id] = instrument.type;
        }
        const performance = analyzeConsolidatedPerformance({
            ...toLedgerAnalysisInput({
                accounts: ledger.investmentAccounts,
                instruments: ledger.investmentInstruments,
                transactions: ledger.investmentTransactions,
                valuations: ledger.investmentValuations,
                asOfDate,
                corporateActions: partition.actions,
                unappliedCorporateActions: partition.unapplied,
            }),
            assetClassByInstrumentId,
        });
        latestPerformance = performance;
        register('performance', performanceProvider(performance, asOfDate));
        const taxReport = buildTaxLotReport({
            accounts: ledger.investmentAccounts,
            instruments: ledger.investmentInstruments,
            transactions: ledger.investmentTransactions,
            valuations: ledger.investmentValuations,
            asOfDate,
            corporateActions: partition.actions,
            unappliedCorporateActions: partition.unapplied,
        });
        latestTaxReport = taxReport;
        register('tax-lots', taxLotsProvider(taxReport, asOfDate));
        const positions = analyzeInvestmentPortfolio({
            accounts: ledger.investmentAccounts,
            instruments: ledger.investmentInstruments,
            transactions: ledger.investmentTransactions,
            valuations: ledger.investmentValuations,
            asOfDate,
            recordedAtCutoff: asOfDate,
            ...partitionedCorporateActions(asOfDate),
        });
        const currencies = [...new Set(positions.map((p) => p.currency))].sort();
        const inr = currencies.includes('INR') ? 'INR' : currencies[0];
        latestRiskSummary = inr === undefined ? null : analyzePortfolioRisk(
            positions.filter((p) => p.currency === inr),
            ledger.investmentInstruments, asOfDate,
            { classifications: readClassifications() },
        );
        register('risk', latestRiskSummary === null
            ? riskProvider({ holdingCount: 0 }, asOfDate)
            : riskProvider(latestRiskSummary, asOfDate));
    } catch (error) {
        const reason = error instanceof Error ? error.message : 'Calculation failed.';
        for (const slotId of ['performance', 'tax-lots', 'corporate-actions', 'risk']) {
            register(slotId, { state: 'error', reason });
        }
    }
    // D slot: latest persisted FIRE run, honestly empty until one
    // is saved; corrupt records surface as an error, never a
    // silently session-only figure.
    try {
        const latestRun = readFireSimulationRecords(localStorage).runs.at(-1) ?? null;
        register('fire', latestRun === null
            ? fireProvider(null)
            : fireProvider(
                { ...latestRun.result, reachedByTargetAge: latestRun.result.reachedByTargetAge },
                latestRun.input.asOfDate,
            ));
    } catch (error) {
        register('fire', {
            state: 'error',
            reason: error instanceof Error ? error.message : 'Saved FIRE simulation records are invalid.',
        });
    }
    // G slot: latest persisted explanation, honestly empty until the
    // producer appends one; corrupt records surface as an error.
    try {
        const latest = readAiResearchRecords(localStorage).explanations.at(-1) ?? null;
        register('research', researchProvider(latest, latest?.asOf));
    } catch (error) {
        register('research', {
            state: 'error',
            reason: error instanceof Error ? error.message : 'Stored AI research records are invalid.',
        });
    }
    if (latestSnapshot === null) {
        register('family-wealth', familyWealthProvider(null));
        register('monthly-report', monthlyReportProvider(null));
    }
}

function download(filename, content, type) {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
}

function setMonthlyStatus(text) {
    const status = $('#monthly-report-status');
    if (status) status.textContent = text;
}

async function generateMonthlyReport() {
    if (latestSnapshot === null) {
        setMonthlyStatus('Build a portfolio snapshot first — the monthly report composes its family-wealth analysis.');
        return;
    }
    try {
        const reports = await import('./reports-runtime/MonthlyFamilyOfficeReport.js');
        const periodInput = $('#monthly-report-period');
        const valuationDate = new Date(latestSnapshot.familyWealth.asOf);
        // The report period is the Asia/Kolkata month containing the
        // valuation date; a different month would mislabel figures.
        const valuationPeriod = new Intl.DateTimeFormat('en-CA', {
            timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit',
        }).format(valuationDate).slice(0, 7);
        const period = periodInput?.value || valuationPeriod;
        if (period !== valuationPeriod) {
            setMonthlyStatus(
                `Report month must be ${valuationPeriod}, the month of the valuation date `
                + `${latestSnapshot.familyWealth.asOf.slice(0, 10)}. Rebuild the snapshot `
                + 'for a different month, or clear the month to use the valuation month.',
            );
            return;
        }
        let cashMovements = null;
        let ownerDecisions = [];
        let ownerDecisionsUnavailableReason = null;
        try {
            cashMovements = monthlyCashMovements(readLedger().investmentTransactions, period);
        } catch { cashMovements = null; }
        try {
            const register = await import('./obligations-register.js');
            const read = (namespace, validate) =>
                register.readRegisterCollection(localStorage, namespace, validate) ?? [];
            const state = {
                insurancePolicies: read(register.INSURANCE_POLICIES_STORAGE_NAMESPACE,
                    register.validateInsurancePolicies),
                estateNominations: read(register.ESTATE_NOMINATIONS_STORAGE_NAMESPACE,
                    register.validateEstateNominations),
                familyObligations: read(register.FAMILY_OBLIGATIONS_STORAGE_NAMESPACE,
                    register.validateFamilyObligations),
            };
            const alerts = register.deriveLocalAlerts(state, {
                asOfDate: new Date().toISOString().slice(0, 10),
            });
            ownerDecisions = ownerDecisionsFromAlerts(alerts);
        } catch (error) {
            // A failed obligations-register read is disclosed as
            // decisions unavailable, never rendered as a false
            // "no owner decisions were recorded".
            ownerDecisions = [];
            ownerDecisionsUnavailableReason = 'Obligations register could not be read: '
                + (error instanceof Error ? error.message : String(error));
        }
        const generatedAt = new Date();
        // FIRE progress reads the latest persisted run with its
        // valuation date; absent/stale/future-dated runs are
        // disclosed unavailable with the reason, never filled in.
        let fireProgress = null;
        let fireUnavailableReason = null;
        try {
            const usable = latestUsableFireRun(
                readFireSimulationRecords(localStorage), valuationDate,
            );
            fireUnavailableReason = usable.unavailableReason;
            fireProgress = usable.run === null
                ? null
                : monthlyFireProgress(usable.run, valuationDate);
            if (usable.run !== null && fireProgress === null) {
                fireUnavailableReason = 'The latest saved FIRE run could not support the monthly '
                    + 'report section; re-run the FIRE simulator with your own assumptions.';
            }
        } catch (error) {
            fireUnavailableReason = 'Saved FIRE simulation records are invalid: '
                + (error instanceof Error ? error.message : String(error));
        }
        let householdCashFlow = null;
        try {
            householdCashFlow = monthlyHouseholdCashFlow(
                sharedWorkspaceSnapshot().read('pfo-os.cash-flow.v1', []), period,
            );
        } catch { householdCashFlow = null; }
        const performanceDetail = monthlyPerformanceDetail(latestPerformance);
        const capitalGains = monthlyCapitalGains(latestTaxReport);
        const liabilitiesDetail = monthlyLiabilitiesDetail(latestSnapshot.familyWealth);
        const riskDetail = monthlyRiskDetail(latestRiskSummary);
        latestReport = reports.createMonthlyFamilyOfficeReport({
            period,
            valuationDate,
            generatedAt,
            analysis: latestSnapshot.familyWealth,
            cashMovements,
            fireProgress,
            ownerDecisions,
            ownerDecisionsUnavailableReason,
            performanceDetail,
            capitalGains,
            householdCashFlow,
            liabilitiesDetail,
            riskDetail,
            dataQualityExceptions: monthlyDataQualityExceptions({
                unappliedCorporateActions: latestUnappliedCorporateActions,
                performanceWarnings: latestPerformance?.warnings ?? [],
                taxWarnings: latestTaxReport?.warnings ?? [],
                snapshotAsOf: latestSnapshot.familyWealth.asOf,
                generatedAt: generatedAt.toISOString(),
                householdCashFlowAvailable: householdCashFlow !== null,
                cashMovementsAvailable: cashMovements !== null,
                performanceAvailable: performanceDetail !== null,
                capitalGainsAvailable: capitalGains !== null,
                liabilitiesAvailable: liabilitiesDetail !== null,
                riskAvailable: riskDetail !== null,
                fireAvailable: fireProgress !== null,
                fireUnavailableReason,
            }),
        });
        register('monthly-report', monthlyReportProvider(latestReport));
        const summary = $('#monthly-report-summary');
        if (summary) {
            summary.replaceChildren();
            for (const line of latestReport.executiveSummary) {
                const item = document.createElement('li');
                item.textContent = line;
                summary.append(item);
            }
            for (const missing of latestReport.missingData) {
                const item = document.createElement('li');
                item.textContent = `Missing data disclosed: ${missing}.`;
                summary.append(item);
            }
            for (const exception of latestReport.dataQualityExceptions ?? []) {
                const item = document.createElement('li');
                item.textContent = `Data-quality ${exception.severity}: ${exception.label} — ${exception.detail}`;
                if (exception.href) {
                    const link = document.createElement('a');
                    link.href = exception.href;
                    link.textContent = ' Review';
                    item.append(link);
                }
                summary.append(item);
            }
            const drillItem = document.createElement('li');
            drillItem.textContent = 'Drill down: ';
            const drillLabels = {
                'net-worth': 'Net worth', performance: 'Performance',
                'capital-gains': 'Capital gains', allocation: 'Allocation',
                movements: 'Contributions/withdrawals',
                'household-cash-flow': 'Cash flow',
                liabilities: 'Liabilities', fire: 'FIRE', risk: 'Risk',
                'data-quality': 'Data quality', decisions: 'Decisions',
            };
            for (const [sectionId, label] of Object.entries(drillLabels)) {
                const href = latestReport.drillDowns?.[sectionId];
                if (!href) continue;
                const link = document.createElement('a');
                link.href = href;
                link.textContent = label;
                drillItem.append(link, document.createTextNode(' · '));
            }
            summary.append(drillItem);
        }
        $('#monthly-report-download-html').disabled = false;
        $('#monthly-report-download-csv').disabled = false;
        setMonthlyStatus(`Monthly report for ${period} generated. Valuation date ${latestReport.valuationDate.slice(0, 10)}.`);
    } catch (error) {
        setMonthlyStatus(error instanceof Error ? error.message : 'Monthly report could not be generated.');
    }
}

async function downloadMonthlyReport(kind) {
    if (latestReport === null) return;
    const reports = await import('./reports-runtime/MonthlyFamilyOfficeReport.js');
    if (kind === 'csv') {
        download(`pfo-monthly-report-${latestReport.period}.csv`,
            reports.renderMonthlyFamilyOfficeReportCsv(latestReport), 'text/csv;charset=utf-8');
    } else {
        download(`pfo-monthly-report-${latestReport.period}.html`,
            reports.renderMonthlyFamilyOfficeReportHtml(latestReport), 'text/html;charset=utf-8');
    }
}

/** Drill-down: announce the filtered transaction set for the ledger view. */
function handleDrillDown(event) {
    const slotId = event.detail?.slotId;
    const filter = drillDownFilter(slotId, slotId === 'monthly-report' ? latestReport?.period ?? null : null);
    if (filter === null || !isPrivate()) return;
    try {
        const ledger = readLedger();
        const transactions = filterTransactionsForDrillDown(ledger.investmentTransactions, filter);
        window.dispatchEvent(new CustomEvent('pfo:intelligence-drilldown-filter', {
            detail: { slotId, filter, transactionIds: transactions.map((t) => t.id), count: transactions.length },
        }));
        const note = $('#intelligence-drilldown-note');
        if (note) {
            note.textContent = `${filter.label}: ${transactions.length} transaction(s).`;
        }
    } catch {
        // Drill-down is advisory navigation; a read failure must not break the shell.
    }
}

function initialize() {
    onWorkspaceUpdated([
        ...Object.values(KEYS), 'pfo-os.instrument-classifications.v1',
        CORPORATE_ACTIONS_STORAGE_NAMESPACE, AI_RESEARCH_RECORDS_STORAGE_NAMESPACE,
        FIRE_SIMULATION_RECORDS_STORAGE_NAMESPACE,
    ], refreshLedgerProviders);
    window.addEventListener('pfo:fire-simulation-run', () => {
        refreshLedgerProviders();
    });
    window.addEventListener('pfo:intelligence-drilldown', handleDrillDown);
    window.addEventListener('pfo:portfolio-snapshot-built', (event) => {
        latestSnapshot = event.detail?.snapshot ?? null;
        if (latestSnapshot !== null) {
            register('family-wealth', familyWealthProvider(latestSnapshot.familyWealth));
            setMonthlyStatus('Snapshot ready — generate the monthly report.');
        }
    });
    $('#monthly-report-generate')?.addEventListener('click', generateMonthlyReport);
    $('#monthly-report-download-html')?.addEventListener('click', () => downloadMonthlyReport('html'));
    $('#monthly-report-download-csv')?.addEventListener('click', () => downloadMonthlyReport('csv'));
    refreshLedgerProviders();
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initialize, { once: true });
} else initialize();
