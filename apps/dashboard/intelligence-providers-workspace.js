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
} from './investment-corporate-actions.js';
import { buildTaxLotReport } from './investment-tax-lots.js';
import { analyzePortfolioRisk } from './portfolio-risk.js';
import { readAiResearchRecords } from './ai-research-records.js';
import {
    corporateActionsProvider,
    drillDownFilter,
    familyWealthProvider,
    filterTransactionsForDrillDown,
    fireProvider,
    monthlyCashMovements,
    monthlyFireProgress,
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
let latestFireRun = null;

function register(slotId, provider) {
    window.dispatchEvent(new CustomEvent('pfo:intelligence-provider', {
        detail: { slotId, provider },
    }));
}

function readLedger() {
    const input = {};
    for (const [name, key] of Object.entries(KEYS)) {
        const raw = localStorage.getItem(key);
        const value = raw === null ? [] : JSON.parse(raw);
        if (!Array.isArray(value)) throw new Error(`Saved ${name} data is not a collection.`);
        input[name] = value;
    }
    return validateInvestmentLedgerCollections(input);
}

function readClassifications() {
    const raw = localStorage.getItem('pfo-os.instrument-classifications.v1');
    const value = raw === null ? [] : JSON.parse(raw);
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
        register('risk', inr === undefined
            ? riskProvider({ holdingCount: 0 }, asOfDate)
            : riskProvider(
                analyzePortfolioRisk(
                    positions.filter((p) => p.currency === inr),
                    ledger.investmentInstruments, asOfDate,
                    { classifications: readClassifications() },
                ), asOfDate));
    } catch (error) {
        const reason = error instanceof Error ? error.message : 'Calculation failed.';
        for (const slotId of ['performance', 'tax-lots', 'corporate-actions', 'risk']) {
            register(slotId, { state: 'error', reason });
        }
    }
    register('fire', fireProvider(null));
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
        const period = periodInput?.value
            || valuationDate.toISOString().slice(0, 7);
        let cashMovements = null;
        let ownerDecisions = [];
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
        } catch { ownerDecisions = []; }
        latestReport = reports.createMonthlyFamilyOfficeReport({
            period,
            valuationDate,
            generatedAt: new Date(),
            analysis: latestSnapshot.familyWealth,
            cashMovements,
            fireProgress: monthlyFireProgress(latestFireRun),
            ownerDecisions,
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
    const filter = drillDownFilter(slotId, latestReport?.period ?? null);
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
    window.addEventListener('pfo:workspace-updated', refreshLedgerProviders);
    window.addEventListener('pfo:fire-simulation-run', (event) => {
        latestFireRun = event.detail ?? null;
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
