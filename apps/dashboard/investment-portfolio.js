import { validateInvestmentLedgerCollections } from './investment-ledger.js';
import { reconcileInvestmentCashAccount, validateInvestmentCashCollections } from './investment-cash-ledger.js';
import { renderInvestmentPortfolioReportHtml, investmentPortfolioReportToCsv } from './investment-portfolio-report.js';
import {
    dividendDoubleCountWarnings,
    partitionStoredCorporateActionsForPortfolio,
    readStoredCorporateActions,
    unappliedCorporateActionWarnings,
} from './investment-corporate-actions.js';
// Mission 9, sequence 6/7: the FIFO / corporate-action projection is
// the canonical analytics engine, bundled by prepare-calculators.mjs.
// This module used to mirror it in dashboard JS (two FIFO
// implementations that could drift); it now only adapts plain
// dashboard collections to model entities and maps the result back
// to the dashboard position shape.
import { analyzeInvestmentLedger } from './analytics-runtime/InvestmentLedgerAnalysis.js';
import {
    Identifier,
    InvestmentTransaction,
    Money,
} from './models-runtime/index.js';

const EPSILON = 1e-10;
const $ = (selector) => document.querySelector(selector);

let latestPortfolioReport = null;

function clearPortfolioReport() {
    latestPortfolioReport = null;
    const htmlButton = $('#investment-portfolio-export-html');
    const csvButton = $('#investment-portfolio-export-csv');
    if (htmlButton) htmlButton.disabled = true;
    if (csvButton) csvButton.disabled = true;
}

function downloadPortfolioReport(content, contentType, filename) {
    const blob = new Blob([content], { type: contentType });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.hidden = true;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function toDate(value, label) {
    const date = value instanceof Date ? value : new Date(value);
    if (!Number.isFinite(date.getTime())) throw new RangeError(label + ' must be valid.');
    return date;
}

/**
 * Deterministic FIFO projection from immutable ledger events,
 * delegated to `analyzeInvestmentLedger` in the analytics package
 * (Mission 9, sequence 6/7). Semantics are the package's: events
 * sort by (date, recordedAt), transactions before corporate
 * actions; a split scales every open lot (quantity x ratio, unit
 * cost / ratio) preserving cost basis, a bonus adds a zero-cost
 * lot (owner-confirmed rule 2A; fractional entitlements and
 * sub-paise amounts are refused, ruling 5B), a dividend credits income on the open quantity, a Transfer
 * moves lots oldest-first between accounts at existing unit costs
 * booking no realised gain, and Deposit/Withdrawal are cash-only
 * funding events with no position. Representability refusals
 * (whole shares / whole paise, two-phase) and the dividend
 * double-count guard are the package's, unchanged. Unmodelled
 * corporate actions arrive as `unappliedCorporateActions` and are
 * flagged on the affected positions, never silently omitted.
 *
 * The result keeps the dashboard position shape (accountName,
 * plain-number amounts, netGain) so existing views and reports are
 * unchanged. One deliberate correction versus the old dashboard
 * mirror: realised gain on a sale is quantity x unit price minus
 * FIFO cost (the canonical package rule), where the mirror used
 * cash received minus cost; the two agree exactly whenever the
 * trade cash reconciles exactly, and differ by at most the
 * one-paisa reconciliation tolerance otherwise.
 */
/**
 * Adapt plain dashboard ledger collections to the canonical
 * analytics ledger-analysis input (Mission 10, workstream A:
 * shared by the portfolio view and consolidated performance so
 * both engines see identical entities). Structural refs: the
 * engine reads only identity, name and currency for
 * accounts/instruments, so no entity fields are invented here.
 * Transactions are constructed as model entities so their
 * invariants are enforced by the model.
 */
export function toLedgerAnalysisInput({ accounts, instruments, transactions, valuations, asOfDate, recordedAtCutoff = asOfDate, corporateActions = [], unappliedCorporateActions = [] }) {
    const accountEntities = accounts.map((account) => ({
        id: Identifier.create(account.id), currency: account.currency,
    }));
    const instrumentEntities = instruments.map((instrument) => ({
        id: Identifier.create(instrument.id), name: instrument.name, currency: instrument.currency,
    }));
    const transactionEntities = transactions.map((transaction) => new InvestmentTransaction({
        id: Identifier.create(transaction.id),
        accountId: transaction.accountId,
        instrumentId: transaction.instrumentId,
        type: transaction.type,
        cashAmount: new Money(transaction.cashAmount.amount, transaction.cashAmount.currency),
        date: toDate(transaction.date, 'Investment transaction date'),
        recordedAt: toDate(transaction.recordedAt, 'Investment transaction recorded-at date'),
        ...(transaction.cashAccountId === undefined ? {} : { cashAccountId: transaction.cashAccountId }),
        ...(transaction.cashAccountLinkedAt === undefined
            ? {}
            : { cashAccountLinkedAt: toDate(transaction.cashAccountLinkedAt, 'Investment transaction cash-account link date') }),
        ...(transaction.quantity === undefined ? {} : { quantity: transaction.quantity }),
        ...(transaction.unitPrice === undefined
            ? {}
            : { unitPrice: new Money(transaction.unitPrice.amount, transaction.unitPrice.currency) }),
        ...(transaction.destinationAccountId === undefined
            ? {}
            : { destinationAccountId: transaction.destinationAccountId }),
        ...(transaction.externalReference === undefined
            ? {}
            : { externalReference: transaction.externalReference }),
        ...(transaction.notes === undefined ? {} : { notes: transaction.notes }),
        ...(transaction.provenance === undefined ? {} : { provenance: transaction.provenance }),
        // The correction link must reach the engine: dropping it
        // turns a folded quantity correction into an ordinary trade
        // with spurious FIFO economics.
        ...(transaction.correctionOfTransactionId === undefined
            ? {}
            : { correctionOfTransactionId: transaction.correctionOfTransactionId }),
    }));
    const valuationObservations = valuations.map((valuation) => ({
        instrumentId: valuation.instrumentId,
        price: new Money(valuation.price.amount, valuation.price.currency),
        asOf: toDate(valuation.asOf, 'Investment valuation date'),
        recordedAt: toDate(valuation.recordedAt, 'Investment valuation recorded-at date'),
        sourceType: valuation.sourceType,
        sourceName: valuation.sourceName,
    }));
    const actions = corporateActions.map((action) => ({
        instrumentId: action.instrumentId,
        kind: action.kind,
        ...(action.ratio === undefined ? {} : { ratio: action.ratio }),
        ...(action.amountPerShareMinorUnits === undefined
            ? {}
            : { amountPerShareMinorUnits: action.amountPerShareMinorUnits }),
        ...(action.accountId === undefined ? {} : { accountId: action.accountId }),
        ...(action.exercisedQuantity === undefined ? {} : { exercisedQuantity: action.exercisedQuantity }),
        ...(action.subscriptionPriceMinorUnits === undefined
            ? {}
            : { subscriptionPriceMinorUnits: action.subscriptionPriceMinorUnits }),
        ...(action.renouncedQuantity === undefined ? {} : { renouncedQuantity: action.renouncedQuantity }),
        ...(action.renouncedProceedsMinorUnits === undefined
            ? {}
            : { renouncedProceedsMinorUnits: action.renouncedProceedsMinorUnits }),
        // Rights entitlement is measured at the record date: dropping
        // it makes every valid rights action fail closed in the
        // portfolio/consolidated views.
        ...(action.recordDate === undefined
            ? {}
            : { recordDate: toDate(action.recordDate, 'Corporate action record date') }),
        date: toDate(action.date, 'Corporate action date'),
        recordedAt: toDate(action.recordedAt, 'Corporate action recorded-at date'),
        ...(action.eventId === undefined ? {} : { eventId: action.eventId }),
        ...(action.evidenceId === undefined ? {} : { evidenceId: action.evidenceId }),
    }));

    return {
        accounts: accountEntities,
        instruments: instrumentEntities,
        transactions: transactionEntities,
        valuations: valuationObservations,
        asOfDate,
        recordedAtCutoff,
        corporateActions: actions,
        unappliedCorporateActions,
    };
}

export function analyzeInvestmentPortfolio({ accounts, instruments, transactions, valuations, asOfDate, recordedAtCutoff = asOfDate, corporateActions = [], unappliedCorporateActions = [] }) {
    if (![accounts, instruments, transactions, valuations].every(Array.isArray)) throw new TypeError('All investment ledger collections must be arrays.');
    if (!Array.isArray(corporateActions)) throw new TypeError('Corporate actions must be an array.');
    if (!Array.isArray(unappliedCorporateActions)) throw new TypeError('Unapplied corporate actions must be an array.');
    if (!(asOfDate instanceof Date) || !Number.isFinite(asOfDate.getTime())) throw new RangeError('A valid portfolio as-of date is required.');
    if (!(recordedAtCutoff instanceof Date) || !Number.isFinite(recordedAtCutoff.getTime())) throw new RangeError('A valid portfolio recorded-at cutoff is required.');

    const positions = analyzeInvestmentLedger({
        ...toLedgerAnalysisInput({
            accounts, instruments, transactions, valuations, asOfDate, recordedAtCutoff,
            corporateActions, unappliedCorporateActions,
        }),
    });
    const accountNameById = new Map(accounts.map((account) => [account.id, account.name]));
    return positions.map((position) => {
        const marketValue = position.marketValue === null ? null : position.marketValue.amount;
        const unrealizedGain = position.unrealizedGain === null ? null : position.unrealizedGain.amount;
        return {
            accountId: position.accountId,
            accountName: accountNameById.get(position.accountId),
            instrumentId: position.instrumentId,
            instrumentName: position.instrumentName,
            currency: position.currency,
            quantity: position.quantity,
            openLotCount: position.openLotCount,
            costBasis: position.costBasis.amount,
            realizedGain: position.realizedGain.amount,
            dividendIncome: position.dividendIncome.amount,
            interestIncome: position.interestIncome.amount,
            fees: position.fees.amount,
            taxes: position.taxes.amount,
            marketPrice: position.marketPrice === null ? null : position.marketPrice.amount,
            marketValue,
            unrealizedGain,
            rightsRenunciationProceedsPaise: position.rightsRenunciationProceedsPaise,
            netGain: unrealizedGain === null
                ? null
                : position.realizedGain.amount + unrealizedGain + position.dividendIncome.amount
                    + position.interestIncome.amount - position.fees.amount - position.taxes.amount
                    + position.rightsRenunciationProceedsPaise / 100,
            valuationAsOf: position.valuationAsOf,
            valuationSource: position.valuationSource,
            valuationSourceType: position.valuationSourceType,
            unappliedCorporateActions: position.unappliedCorporateActions,
            possibleDividendDoubleCounts: position.possibleDividendDoubleCounts,
        };
    }).sort((a, b) => a.instrumentName.localeCompare(b.instrumentName) || a.accountName.localeCompare(b.accountName));
}

function readLedger() {
    const keys = { investmentAccounts: 'pfo-os.investment-accounts.v1', investmentInstruments: 'pfo-os.investment-instruments.v1',
        investmentTransactions: 'pfo-os.investment-transactions.v1', investmentValuations: 'pfo-os.investment-valuations.v1' };
    const input = {};
    for (const [name, key] of Object.entries(keys)) {
        const raw = localStorage.getItem(key), value = raw === null ? [] : JSON.parse(raw);
        if (!Array.isArray(value)) throw new Error('Saved ' + name + ' data is not an array.');
        input[name] = value;
    }
    return validateInvestmentLedgerCollections(input);
}
function addCell(row, value, align = false) {
    const cell = document.createElement('td'); cell.textContent = value;
    if (align) cell.className = 'align-right';
    row.append(cell);
}
function formatMoney(amount, currency) {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount);
}
function renderPortfolio(performanceCalculator) {
    clearPortfolioReport();
    const rows = $('#investment-position-rows'), warnings = $('#investment-reconciliation-warnings'), summaries = $('#investment-portfolio-summaries'), performanceSummary = $('#investment-portfolio-performance');
    rows.replaceChildren(); warnings.replaceChildren(); summaries.replaceChildren(); performanceSummary.replaceChildren();
    const isPrivate = $('#workspace-label')?.textContent.includes('PRIVATE');
    $('#investment-portfolio-demo-note').hidden = Boolean(isPrivate);
    if (!isPrivate) { const row = document.createElement('tr'); addCell(row, 'Switch to the private workspace to view portfolio positions.'); rows.append(row); return; }
    try {
        const date = $('#investment-portfolio-as-of').value;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Select a valid portfolio as-of date.');
        const [year, month, day] = date.split('-').map(Number), asOfDate = new Date(Date.UTC(year, month - 1, day, 23, 59, 59, 999));
        if (asOfDate.getUTCFullYear() !== year || asOfDate.getUTCMonth() !== month - 1 || asOfDate.getUTCDate() !== day) throw new Error('Select a valid calendar date.');
        const ledger = readLedger();
        // Stored corporate-action evidence resolves through the
        // shared partition: valid split/dividend records apply, and
        // valid unmodelled records (rights, merger, spin-off,
        // delisting, symbol-change) are flagged on the affected
        // positions with the reason instead of bricking the view or
        // being silently omitted (Mission 9, sequence 4). An
        // ambiguous correction still fails the view closed.
        const { actions: corporateActions, unapplied: unappliedCorporateActions } =
            partitionStoredCorporateActionsForPortfolio(readStoredCorporateActions(), asOfDate);
        const positions = analyzeInvestmentPortfolio({ accounts: ledger.investmentAccounts, instruments: ledger.investmentInstruments,
            transactions: ledger.investmentTransactions, valuations: ledger.investmentValuations, asOfDate, corporateActions, unappliedCorporateActions });
        let performanceResults = [];
        let performanceError = null;
        try {
            const cashKeys = {
                investmentCashAccounts: 'pfo-os.investment-cash-accounts.v1',
                investmentCashMovements: 'pfo-os.investment-cash-movements.v1',
                investmentCashTransfers: 'pfo-os.investment-cash-transfers.v1',
                investmentCashStatements: 'pfo-os.investment-cash-statements.v1'
            };
            const cashCollections = {};
            for (const [name, key] of Object.entries(cashKeys)) {
                const raw = localStorage.getItem(key), value = raw === null ? [] : JSON.parse(raw);
                if (!Array.isArray(value)) throw new Error('Saved ' + name + ' data is not a collection.');
                cashCollections[name] = value;
            }
            performanceResults = analyzeInvestmentPortfolioPerformance({
                accounts: ledger.investmentAccounts, instruments: ledger.investmentInstruments,
                transactions: ledger.investmentTransactions, valuations: ledger.investmentValuations,
                ...cashCollections, asOfDate, recordedAt: new Date(), performanceCalculator, corporateActions
            });
            if (!performanceResults.length) {
                const note = document.createElement('p'); note.className = 'form-note';
                note.textContent = 'Portfolio XIRR will appear when explicit cash accounts, external cash flows and a complete terminal value are recorded.';
                performanceSummary.append(note);
            }
            for (const result of performanceResults) {
                const card = document.createElement('article'); card.className = 'investment-portfolio-card';
                const title = document.createElement('h4'); title.textContent = 'Portfolio XIRR · ' + result.currency; card.append(title);
                const status = document.createElement('p'); status.className = result.status === 'available' ? 'investment-performance-available' : 'investment-reconciliation-warning';
                status.textContent = result.status === 'available'
                    ? new Intl.NumberFormat('en-IN', { style: 'percent', maximumFractionDigits: 2 }).format(result.xirr) + ' annualized money-weighted return'
                    : 'Unavailable — ' + result.reason;
                card.append(status);
                if (result.status === 'available') {
                    for (const [label, amount] of [['Terminal value', result.terminalValue], ['Reconciled cash', result.cashBalance], ['Valued holdings', result.holdingsValue]]) {
                        const line = document.createElement('div'), name = document.createElement('span'), value = document.createElement('strong');
                        name.textContent = label; value.textContent = formatMoney(amount, result.currency); line.append(name, value); card.append(line);
                    }
                    const count = document.createElement('p'); count.className = 'form-note';
                    count.textContent = result.cashFlowCount + ' dated investor cash flows, including terminal value.';
                    card.append(count);
                }
                performanceSummary.append(card);
            }
        } catch (error) {
            performanceError = error instanceof Error ? error.message : 'Portfolio XIRR could not be calculated.';
            const warning = document.createElement('p'); warning.className = 'investment-reconciliation-error';
            warning.textContent = 'Portfolio XIRR unavailable: ' + performanceError;
            performanceSummary.append(warning);
        }
        for (const currency of [...new Set(positions.map((p) => p.currency))].sort()) {
            const items = positions.filter((p) => p.currency === currency), missing = items.some((p) => p.quantity > 0 && p.marketValue === null);
            const total = (field) => items.reduce((sum, p) => sum + p[field], 0);
            const card = document.createElement('article'); card.className = 'investment-portfolio-card';
            const title = document.createElement('h4'); title.textContent = 'Portfolio totals · ' + currency; card.append(title);
            const metrics = [['Open cost basis', formatMoney(total('costBasis'), currency)],
                ['Market value', missing ? 'Unavailable — valuation missing' : formatMoney(total('marketValue'), currency)],
                ['Realised P&L', formatMoney(total('realizedGain'), currency)],
                ['Unrealised P&L', missing ? 'Unavailable — valuation missing' : formatMoney(total('unrealizedGain'), currency)],
                ['Dividends + interest', formatMoney(total('dividendIncome') + total('interestIncome'), currency)],
                ['Fees + taxes', formatMoney(total('fees') + total('taxes'), currency)]];
            for (const [label, value] of metrics) { const line = document.createElement('div'), name = document.createElement('span'), amount = document.createElement('strong'); name.textContent = label; amount.textContent = value; line.append(name, amount); card.append(line); }
            summaries.append(card);
        }
        for (const p of positions) {
            const row = document.createElement('tr');
            addCell(row, p.instrumentName); addCell(row, p.accountName); addCell(row, p.currency);
            addCell(row, new Intl.NumberFormat('en-IN', { maximumFractionDigits: 8 }).format(p.quantity), true);
            addCell(row, formatMoney(p.costBasis, p.currency), true);
            addCell(row, p.marketValue === null ? 'Unavailable' : formatMoney(p.marketValue, p.currency), true);
            addCell(row, formatMoney(p.realizedGain, p.currency), true);
            addCell(row, p.unrealizedGain === null ? 'Unavailable' : formatMoney(p.unrealizedGain, p.currency), true);
            addCell(row, p.netGain === null ? 'Unavailable' : formatMoney(p.netGain, p.currency), true);
            addCell(row, p.valuationAsOf ? new Date(p.valuationAsOf).toLocaleDateString('en-IN', { timeZone: 'UTC' }) + ' · ' + p.valuationSource : p.quantity > 0 ? 'Missing' : '—');
            rows.append(row);
            if (p.quantity > 0 && p.marketValue === null) { const warning = document.createElement('p'); warning.className = 'investment-reconciliation-warning';
                warning.textContent = p.instrumentName + ' in ' + p.accountName + ' has an open quantity but no valuation on or before ' + date + '. Market value and unrealised P&L are unavailable.'; warnings.append(warning); }
        }
        for (const line of [...unappliedCorporateActionWarnings(positions), ...dividendDoubleCountWarnings(positions)]) {
            const warning = document.createElement('p'); warning.className = 'investment-reconciliation-warning';
            warning.textContent = line; warnings.append(warning);
        }
        if (!positions.length) { const row = document.createElement('tr'); addCell(row, 'No investment transactions are recorded on or before ' + date + '.'); rows.append(row); }
        if (!warnings.childElementCount) { const note = document.createElement('p'); note.className = 'form-note'; note.textContent = 'No missing-valuation or FIFO quantity exceptions were found for this as-of date.'; warnings.append(note); }
        latestPortfolioReport = {
            positions,
            performance: performanceResults,
            ...(performanceError ? { performanceError } : {}),
            asOfAt: asOfDate.toISOString(),
            recordedAtCutoff: asOfDate.toISOString(),
            generatedAt: new Date().toISOString()
        };
        const htmlButton = $('#investment-portfolio-export-html');
        const csvButton = $('#investment-portfolio-export-csv');
        if (htmlButton) htmlButton.disabled = false;
        if (csvButton) csvButton.disabled = false;
    } catch (error) {
        const warning = document.createElement('p'); warning.className = 'investment-reconciliation-error';
        warning.textContent = error instanceof Error ? error.message : 'Investment portfolio analysis could not be completed.'; warnings.append(warning);
    }
}
export function initializeInvestmentPortfolioView(performanceCalculator) {
    if (!$('#investment-portfolio-analysis')) return;
    $('#investment-portfolio-as-of').value = new Date().toISOString().slice(0, 10);
    $('#investment-portfolio-as-of').addEventListener('change', () => renderPortfolio(performanceCalculator));
    $('#investment-portfolio-export-html').addEventListener('click', () => {
        if (!latestPortfolioReport || !$('#workspace-label')?.textContent.includes('PRIVATE')) return;
        const report = renderInvestmentPortfolioReportHtml(latestPortfolioReport);
        const filename = 'pfo-investment-portfolio-review-' + latestPortfolioReport.asOfAt.slice(0, 10) + '.html';
        downloadPortfolioReport(report, 'text/html;charset=utf-8', filename);
    });
    $('#investment-portfolio-export-csv').addEventListener('click', () => {
        if (!latestPortfolioReport || !$('#workspace-label')?.textContent.includes('PRIVATE')) return;
        const report = investmentPortfolioReportToCsv(latestPortfolioReport);
        const filename = 'pfo-investment-portfolio-review-' + latestPortfolioReport.asOfAt.slice(0, 10) + '.csv';
        downloadPortfolioReport(report, 'text/csv;charset=utf-8', filename);
    });
    window.addEventListener('pfo:workspace-updated', () => renderPortfolio(performanceCalculator));
    window.addEventListener('pfo:workspace-updated', () => renderPortfolio(performanceCalculator));
    renderPortfolio(performanceCalculator);
}


/**
 * Calculate a per-currency portfolio XIRR from explicit investor cash flows
 * and a complete terminal value (reconciled cash + valued open positions).
 * Missing cash evidence or missing position valuations makes that currency
 * unavailable; this function never returns a partial performance result.
 */
export function analyzeInvestmentPortfolioPerformance({
    accounts, instruments, transactions, valuations,
    investmentCashAccounts, investmentCashMovements, investmentCashTransfers, investmentCashStatements,
    asOfDate, recordedAt, performanceCalculator, corporateActions = []
}) {
    if (typeof performanceCalculator !== 'function') throw new TypeError('A supported investment performance calculator is required.');
    if (!(asOfDate instanceof Date) || !Number.isFinite(asOfDate.getTime())
        || !(recordedAt instanceof Date) || !Number.isFinite(recordedAt.getTime())) {
        throw new RangeError('Portfolio performance requires valid as-of and recorded-at dates.');
    }
    if (asOfDate.toISOString().slice(0, 10) > recordedAt.toISOString().slice(0, 10)) {
        throw new RangeError('Portfolio XIRR cannot use a future as-of date.');
    }
    const ledger = validateInvestmentLedgerCollections({ investmentAccounts: accounts, investmentInstruments: instruments,
        investmentTransactions: transactions, investmentValuations: valuations });
    const cash = validateInvestmentCashCollections({ ...ledger, investmentCashAccounts, investmentCashMovements,
        investmentCashTransfers, investmentCashStatements });
    // Match the FIFO portfolio's bitemporal rule: both effective and recorded dates must be visible at the selected as-of point.
    const recordedCutoff = new Date(Math.min(recordedAt.getTime(), asOfDate.getTime()));
    const cutoff = recordedCutoff.toISOString();
    const asOf = asOfDate.toISOString();
    const visibleTransactions = cash.investmentTransactions.filter((item) =>
        Date.parse(item.date) <= asOfDate.getTime() && Date.parse(item.recordedAt) <= recordedCutoff.getTime());
    const accountById = new Map(ledger.investmentAccounts.map((item) => [item.id, item]));
    const positions = analyzeInvestmentPortfolio({ accounts: ledger.investmentAccounts, instruments: ledger.investmentInstruments,
        transactions: ledger.investmentTransactions, valuations: ledger.investmentValuations, asOfDate, recordedAtCutoff: recordedCutoff, corporateActions });
    const currencies = [...new Set([
        ...cash.investmentCashAccounts.map((item) => item.currency),
        ...positions.map((item) => item.currency)
    ])].sort();

    return currencies.map((currency) => {
        const cashAccounts = cash.investmentCashAccounts.filter((item) => item.currency === currency);
        const currencyPositions = positions.filter((item) => item.currency === currency);
        const unavailable = (reason) => ({ currency, status: 'unavailable', reason, xirr: null, terminalValue: null,
            cashBalance: null, holdingsValue: null, cashFlowCount: 0 });
        if (cashAccounts.length === 0) return unavailable('No explicit cash accounts exist for this currency.');
        // A Transfer carries no cash, so cash-account linkage is
        // meaningless for it and never blocks performance. Every
        // cash-moving transaction, including Deposit/Withdrawal
        // funding events, must be linked so the cash evidence is
        // complete.
        const unlinkedTransactions = visibleTransactions.filter((item) => item.type !== 'Transfer'
            && (item.cashAccountId === undefined
            || (item.cashAccountLinkedAt ?? item.recordedAt) > cutoff)
            && accountById.get(item.accountId)?.currency === currency);
        if (unlinkedTransactions.length > 0) return unavailable('One or more investment transactions are not linked to an explicit cash account.');

        let cashBalance = 0;
        const cashByAccount = [];
        const externalFlows = [];
        for (const account of cashAccounts) {
            const statement = cash.investmentCashStatements
                .filter((item) => item.cashAccountId === account.id && item.statementAsOf <= asOf && item.recordedAt <= cutoff)
                .sort((a, b) => b.statementAsOf.localeCompare(a.statementAsOf) || b.recordedAt.localeCompare(a.recordedAt))[0];
            if (!statement) return unavailable('Cash account "' + account.name + '" has no statement on or before the selected as-of date.');
            const reconciliation = reconcileInvestmentCashAccount({
                cashAccountId: account.id, ...cash, investmentTransactions: ledger.investmentTransactions,
                statementId: statement.id, recordedAt: cutoff
            });
            if (reconciliation.status !== 'reconciled') {
                return unavailable('Cash account "' + account.name + '" is ' + reconciliation.status + ': ' + (reconciliation.reason ?? 'statement difference exists') + '.');
            }

            let currentBalance = statement.closingBalance.amount;
            for (const movement of cash.investmentCashMovements) {
                if (movement.cashAccountId === account.id && movement.effectiveAt > statement.statementAsOf
                    && movement.effectiveAt <= asOf && movement.recordedAt <= cutoff) currentBalance += movement.amount.amount;
            }
            for (const transfer of cash.investmentCashTransfers) {
                if (transfer.effectiveAt > statement.statementAsOf && transfer.effectiveAt <= asOf && transfer.recordedAt <= cutoff) {
                    if (transfer.sourceCashAccountId === account.id) currentBalance -= transfer.amount.amount;
                    if (transfer.destinationCashAccountId === account.id) currentBalance += transfer.amount.amount;
                }
            }
            for (const transaction of ledger.investmentTransactions) {
                if (transaction.cashAccountId === account.id && (transaction.cashAccountLinkedAt ?? transaction.recordedAt) <= cutoff
                    && transaction.date > statement.statementAsOf && transaction.date <= asOf && transaction.recordedAt <= cutoff) {
                    currentBalance += transaction.cashAmount.amount;
                }
            }
            cashBalance += currentBalance;
            // Per-cash-account reconciled balances, kept individually:
            // each cash account belongs to exactly one investment
            // account (`investmentAccountId`, validated in
            // `validateInvestmentCashCollections()`), so the per-account
            // balances below are the evidence for per-real-account cash
            // splitting downstream (portfolio overview breakdown,
            // consolidated family holdings). They are exact reconciled
            // balances, never an allocation of the currency total.
            const owner = accountById.get(account.investmentAccountId);
            if (!owner)
                throw new RangeError(
                    'Cash account "' + account.name + '" references an unknown investment account.',
                );
            cashByAccount.push({
                cashAccountId: account.id,
                cashAccountName: account.name,
                investmentAccountId: account.investmentAccountId,
                investmentAccountName: owner.name,
                balance: currentBalance,
            });

            for (const movement of cash.investmentCashMovements) {
                if (movement.cashAccountId === account.id && movement.effectiveAt <= asOf && movement.recordedAt <= cutoff
                    && ['OpeningBalance', 'ExternalContribution', 'ExternalWithdrawal', 'Correction'].includes(movement.type)) {
                    if (movement.amount.amount !== 0) externalFlows.push({ date: new Date(movement.effectiveAt), amount: -movement.amount.amount });
                }
            }
            // Deposit/Withdrawal ledger events linked to this cash
            // account are investor funding flows, exactly like
            // ExternalContribution/ExternalWithdrawal movements:
            // a deposit is money in (negative investor flow), a
            // withdrawal is money out (positive). They are never
            // income or expense. Recording the same funding as
            // both a Deposit and an ExternalContribution breaks
            // statement reconciliation above, so XIRR fails closed
            // instead of double-counting the flow.
            for (const transaction of visibleTransactions) {
                if ((transaction.type === 'Deposit' || transaction.type === 'Withdrawal')
                    && transaction.cashAccountId === account.id
                    && (transaction.cashAccountLinkedAt ?? transaction.recordedAt) <= cutoff) {
                    externalFlows.push({ date: new Date(transaction.date), amount: -transaction.cashAmount.amount });
                }
            }
        }

        if (!Number.isFinite(cashBalance)) return unavailable('Reconciled cash balance exceeds the supported numeric range.');
        const missingValuation = currencyPositions.find((item) => item.quantity > EPSILON && item.marketValue === null);
        if (missingValuation) return unavailable('Open position "' + missingValuation.instrumentName + '" has no eligible valuation.');
        const holdingsValue = currencyPositions.reduce((sum, item) => sum + (item.marketValue ?? 0), 0);
        const terminalValue = cashBalance + holdingsValue;
        if (!Number.isFinite(terminalValue) || terminalValue <= 0) {
            return unavailable('The complete terminal portfolio value must be positive to calculate XIRR.');
        }
        externalFlows.push({ date: asOfDate, amount: terminalValue });
        try {
            const result = performanceCalculator({ cashFlows: externalFlows });
            return {
                currency,
                status: 'available',
                reason: null,
                xirr: result.annualizedMoneyWeightedReturn,
                terminalValue,
                cashBalance,
                holdingsValue,
                cashFlowCount: result.cashFlowCount,
                cashByAccount: [...cashByAccount].sort((a, b) =>
                    a.cashAccountId.localeCompare(b.cashAccountId),
                ),
                grossContributions: result.grossContributions,
                grossProceeds: result.grossProceeds,
                netGain: result.netGain,
                startDate: result.startDate,
                endDate: result.endDate,
            };
        } catch (error) {
            return unavailable(error instanceof Error ? error.message : 'XIRR could not be calculated for this cash-flow series.');
        }
    });
}
