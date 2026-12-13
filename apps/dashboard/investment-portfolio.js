import { validateInvestmentLedgerCollections } from './investment-ledger.js';
import { reconcileInvestmentCashAccount, validateInvestmentCashCollections } from './investment-cash-ledger.js';
import { renderInvestmentPortfolioReportHtml, investmentPortfolioReportToCsv } from './investment-portfolio-report.js';
import {
    dividendDoubleCountWarnings,
    partitionStoredCorporateActionsForPortfolio,
    readStoredCorporateActions,
    unappliedCorporateActionWarnings,
} from './investment-corporate-actions.js';

const EPSILON = 1e-10;
// Mission 9 S5: the representability tolerance shared with the
// analytics engine — a restated quantity must be whole shares and a
// restated unit cost / dividend credit whole paise, each within
// 1e-6 of the respective unit. Anything further out is refused,
// never rounded.
const MINOR_UNIT_TOLERANCE_PAISE = 1e-6;
const tradeTypes = new Set(['Purchase', 'Sale']);
const cashTypes = new Set(['Dividend', 'Interest', 'Fee', 'Tax']);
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

function validTime(value, label) {
    const time = typeof value === 'string' ? Date.parse(value) : NaN;
    if (!Number.isFinite(time)) throw new RangeError(label + ' must be valid.');
    return time;
}

/**
 * Applies one corporate action to every open position in the instrument,
 * with the same two-phase semantics as `applyCorporateAction` in
 * `InvestmentLedgerAnalysis`: phase 1 checks every affected lot or
 * position before mutating any of them, and phase 2 applies only when
 * every check passes. A split is refused when any affected lot's
 * restated quantity is not a whole number of shares or its restated
 * unit cost is not a whole number of paise (both within 1e-6); a
 * dividend is refused when any affected position's credit is not a
 * whole number of paise (within 1e-6 paise). A refusal names the
 * action and exposes the residual; nothing is rounded, dropped or
 * partially applied. A bonus adds a zero-cost lot for the additional
 * quantity. An action on a position with no open quantity is a no-op
 * and never creates a position. What happens to a residual — who
 * absorbs it — is an open owner decision (sub-paise settlement
 * policy); the product fails closed until it is decided.
 */
function applyCorporateAction(action, positions) {
    const label = action.eventId === undefined
        ? `instrument "${action.instrumentId}"`
        : `event "${action.eventId}" for instrument "${action.instrumentId}"`;
    if (action.kind === 'split') {
        // Phase 1: check every affected lot before mutating any of them.
        const refusals = [];
        for (const p of positions.values()) {
            if (p.instrumentId !== action.instrumentId) continue;
            const openQuantity = p.lots.reduce((sum, lot) => sum + lot.quantity, 0);
            if (openQuantity <= EPSILON) continue;
            for (const lot of p.lots) {
                if (lot.quantity <= EPSILON) continue;
                const restatedQuantity = lot.quantity * action.ratio;
                const quantityResidual = restatedQuantity - Math.round(restatedQuantity);
                if (Math.abs(quantityResidual) > 1e-6) {
                    refusals.push(
                        `restated quantity ${String(restatedQuantity)} shares leaves a residual of ${String(quantityResidual)} shares`,
                    );
                }
                const restatedUnitCostPaise = (lot.unitCost / action.ratio) * 100;
                const paiseResidual = restatedUnitCostPaise - Math.round(restatedUnitCostPaise);
                if (Math.abs(paiseResidual) > MINOR_UNIT_TOLERANCE_PAISE) {
                    refusals.push(
                        `restated unit cost ₹${(lot.unitCost / action.ratio).toFixed(2)} leaves a residual of ${String(paiseResidual)} paise`,
                    );
                }
            }
        }
        if (refusals.length > 0) {
            throw new RangeError(
                `Corporate action ${label} cannot be applied: ${refusals.join('; ')}. `
                + 'The action is refused rather than rounding a holding or a cost basis to fit the split.',
            );
        }
        // Phase 2: all lots representable; restate them.
        for (const p of positions.values()) {
            if (p.instrumentId !== action.instrumentId) continue;
            const openQuantity = p.lots.reduce((sum, lot) => sum + lot.quantity, 0);
            if (openQuantity <= EPSILON) continue;
            for (const lot of p.lots) { lot.quantity *= action.ratio; lot.unitCost /= action.ratio; }
        }
        return;
    }
    if (action.kind === 'dividend') {
        // Phase 1: check every affected position's credit before crediting any of them.
        const credits = [];
        const refusals = [];
        for (const p of positions.values()) {
            if (p.instrumentId !== action.instrumentId) continue;
            const openQuantity = p.lots.reduce((sum, lot) => sum + lot.quantity, 0);
            if (openQuantity <= EPSILON) continue;
            const creditPaise = openQuantity * action.amountPerShareMinorUnits;
            const paiseResidual = creditPaise - Math.round(creditPaise);
            if (Math.abs(paiseResidual) > MINOR_UNIT_TOLERANCE_PAISE) {
                refusals.push(
                    `dividend credit for ${String(openQuantity)} shares at ${String(action.amountPerShareMinorUnits)} paise per share `
                    + `is ${String(creditPaise)} paise, leaving a residual of ${String(paiseResidual)} paise`,
                );
            } else {
                credits.push({ position: p, creditPaise: Math.round(creditPaise) });
            }
        }
        if (refusals.length > 0) {
            throw new RangeError(
                `Corporate action ${label} cannot be applied: ${refusals.join('; ')}. `
                + 'The action is refused rather than rounding the dividend credit to fit whole paise.',
            );
        }
        // Phase 2: credit each position in whole paise.
        for (const { position, creditPaise } of credits) {
            position.dividendIncome += creditPaise / 100;
            position.dividendCredits.push({
                eventId: action.eventId ?? '',
                ...(action.evidenceId === undefined ? {} : { evidenceId: action.evidenceId }),
                dateMs: validTime(action.date, 'Corporate action date'),
                creditPaise,
            });
        }
        return;
    }
    // Bonus: zero-cost lot for the additional quantity, which must
    // be a whole number of shares (checked for every affected
    // position before any lot is added). A fractional entitlement
    // is refused with its residual, exactly like a split —
    // fractional settlement is an open owner decision.
    const bonusRefusals = [];
    const bonusLots = [];
    for (const p of positions.values()) {
        if (p.instrumentId !== action.instrumentId) continue;
        const openQuantity = p.lots.reduce((sum, lot) => sum + lot.quantity, 0);
        if (openQuantity <= EPSILON) continue;
        const additionalQuantity = openQuantity * action.ratio;
        const quantityResidual = additionalQuantity - Math.round(additionalQuantity);
        if (Math.abs(quantityResidual) > 1e-6) {
            bonusRefusals.push(
                `bonus quantity ${String(additionalQuantity)} shares leaves a residual of ${String(quantityResidual)} shares`,
            );
        } else {
            bonusLots.push({ position: p, quantity: Math.round(additionalQuantity) });
        }
    }
    if (bonusRefusals.length > 0) {
        throw new RangeError(
            `Corporate action ${label} cannot be applied: ${bonusRefusals.join('; ')}. `
            + 'The action is refused rather than rounding a fractional bonus entitlement.',
        );
    }
    for (const { position, quantity } of bonusLots) {
        position.lots.push({ quantity, unitCost: 0 });
    }
}

/**
 * Dividend double-count guard (Mission 9, sequence 4), mirroring
 * `analyzeInvestmentLedger`: a corporate-action dividend credit
 * and a ledger Dividend transaction in the same position with
 * exactly equal whole-paise amounts, the transaction dated within
 * 7 days before to 45 days after the action's effective date
 * (ex-date vs payment/credit date), plausibly record the same
 * payment. Warning only — neither record is removed.
 */
function possibleDividendDoubleCounts(position) {
    const warnings = [];
    for (const credit of position.dividendCredits) {
        if (credit.eventId === '') continue;
        for (const ledgerDividend of position.ledgerDividends) {
            if (ledgerDividend.amountPaise === null
                || ledgerDividend.amountPaise !== credit.creditPaise) continue;
            const deltaMs = ledgerDividend.dateMs - credit.dateMs;
            if (deltaMs < -7 * 24 * 60 * 60 * 1000
                || deltaMs > 45 * 24 * 60 * 60 * 1000) continue;
            warnings.push({
                eventId: credit.eventId,
                ...(credit.evidenceId === undefined ? {} : { evidenceId: credit.evidenceId }),
                transactionId: ledgerDividend.transactionId,
                amountPaise: credit.creditPaise,
                corporateActionDate: new Date(credit.dateMs).toISOString(),
                transactionDate: new Date(ledgerDividend.dateMs).toISOString(),
            });
        }
    }
    return warnings;
}

/** Deterministic FIFO projection from immutable schema-v5 ledger events. No FX or market-data lookup.
 * Corporate actions (optional `corporateActions`) are applied with the same
 * semantics as `analyzeInvestmentLedger`: events sort by (date, recordedAt),
 * transactions before actions, then input order; a split scales every open
 * lot (quantity × ratio, unit cost ÷ ratio) so the cost basis is preserved,
 * a bonus adds a zero-cost lot, and a dividend credits dividend income on
 * the open quantity at the action date. The ledger is never rewritten.
 * Every action is checked before anything is mutated (two-phase
 * check-then-apply): a split is refused when any affected lot's restated
 * quantity is not a whole number of shares or its restated unit cost is
 * not a whole number of paise, and a dividend is refused when any
 * affected position's credit is not a whole number of paise; refusals
 * name the action and expose the residual, and nothing is rounded,
 * dropped or partially applied. An action dated after the as-of date,
 * or on a position with no open quantity, is a no-op and never creates
 * a position. Corporate-action evidence is resolved through
 * `partitionStoredCorporateActionsForPortfolio` (investment-corporate-actions.js),
 * the dashboard mirror of the analytics resolver: valid split/dividend
 * records apply, and valid unmodelled records (rights, merger,
 * spin-off, delisting, symbol-change) are passed as
 * `unappliedCorporateActions` and flagged on the affected positions
 * with the reason — never applied, never silently omitted, and
 * confirming one no longer bricks the view (Mission 9, sequence 4).
 * Positions also carry `possibleDividendDoubleCounts` warnings when
 * a corporate-action dividend credit exactly matches a ledger
 * Dividend transaction in amount and plausible date window.
 * This mirror is kept in lock-step with `analyzeInvestmentLedger` by
 * construction (same event order, same lot rules, same refusals) and pinned
 * by shared acceptance values in the analytics and dashboard test suites;
 * the dashboard cannot import the TypeScript packages, so the duplication
 * is deliberate — see the module note in `investment-ledger.js`. */
export function analyzeInvestmentPortfolio({ accounts, instruments, transactions, valuations, asOfDate, recordedAtCutoff = asOfDate, corporateActions = [], unappliedCorporateActions = [] }) {
    if (![accounts, instruments, transactions, valuations].every(Array.isArray)) throw new TypeError('All investment ledger collections must be arrays.');
    if (!Array.isArray(corporateActions)) throw new TypeError('Corporate actions must be an array.');
    if (!Array.isArray(unappliedCorporateActions)) throw new TypeError('Unapplied corporate actions must be an array.');
    for (const [index, unapplied] of unappliedCorporateActions.entries()) {
        if (typeof unapplied?.eventId !== 'string' || !unapplied.eventId.trim()
            || typeof unapplied?.evidenceId !== 'string' || !unapplied.evidenceId.trim()
            || typeof unapplied?.instrumentId !== 'string' || !unapplied.instrumentId.trim()
            || typeof unapplied?.type !== 'string' || !unapplied.type.trim()
            || typeof unapplied?.reason !== 'string' || !unapplied.reason.trim()
            || !Number.isFinite(Date.parse(unapplied?.effectiveAt))) {
            throw new RangeError(`Unapplied corporate action ${String(index)} must carry eventId, evidenceId, instrumentId, type, a valid effectiveAt and a reason.`);
        }
        if (unapplied.type === 'split' || unapplied.type === 'dividend') {
            throw new RangeError(`Unapplied corporate action ${String(index)} has applicable type "${unapplied.type}": an applicable action must be applied or refused, never parked as unapplied.`);
        }
    }
    if (!(asOfDate instanceof Date) || !Number.isFinite(asOfDate.getTime())) throw new RangeError('A valid portfolio as-of date is required.');
    if (!(recordedAtCutoff instanceof Date) || !Number.isFinite(recordedAtCutoff.getTime())) throw new RangeError('A valid portfolio recorded-at cutoff is required.');
    const accountMap = new Map(accounts.map((item) => [item.id, item]));
    const instrumentMap = new Map(instruments.map((item) => [item.id, item]));
    if (accountMap.size !== accounts.length || instrumentMap.size !== instruments.length
        || new Set(transactions.map((item) => item.id)).size !== transactions.length) throw new RangeError('Investment ledger identifiers must be unique.');
    // Validation mirrors `analyzeInvestmentLedger`: field exclusivity by
    // kind, positive integer paise for dividends, positive finite ratio
    // for splits/bonuses, non-empty identifiers when present, and an
    // exact-duplicate refusal so one action is never applied twice.
    const seenCorporateActions = new Set();
    for (const [index, action] of corporateActions.entries()) {
        if (!instrumentMap.has(action.instrumentId)) throw new RangeError(`Corporate action ${String(index)} references unknown instrument "${action.instrumentId}".`);
        if (action.kind !== 'split' && action.kind !== 'bonus' && action.kind !== 'dividend') throw new RangeError(`Corporate action ${String(index)} kind must be 'split', 'bonus' or 'dividend'.`);
        if (action.kind === 'dividend') {
            if (action.ratio !== undefined) throw new RangeError(`Corporate action ${String(index)} of kind dividend must not carry ratio.`);
            if (typeof action.amountPerShareMinorUnits !== 'number' || !Number.isSafeInteger(action.amountPerShareMinorUnits) || action.amountPerShareMinorUnits <= 0) throw new RangeError(`Corporate action ${String(index)} amountPerShareMinorUnits must be a positive integer number of paise.`);
        } else {
            if (typeof action.ratio !== 'number' || !Number.isFinite(action.ratio) || action.ratio <= 0) throw new RangeError(`Corporate action ${String(index)} ratio must be a positive finite number.`);
            if (action.amountPerShareMinorUnits !== undefined) throw new RangeError(`Corporate action ${String(index)} of kind ${action.kind} must not carry amountPerShareMinorUnits.`);
        }
        validTime(action.date, 'Corporate action date');
        validTime(action.recordedAt, 'Corporate action recorded-at date');
        if (action.eventId !== undefined && (typeof action.eventId !== 'string' || !action.eventId.trim())) throw new RangeError(`Corporate action ${String(index)} eventId must be a non-empty string.`);
        if (action.evidenceId !== undefined && (typeof action.evidenceId !== 'string' || !action.evidenceId.trim())) throw new RangeError(`Corporate action ${String(index)} evidenceId must be a non-empty string.`);
        const duplicateKey = JSON.stringify([
            action.instrumentId,
            action.kind,
            validTime(action.date, 'Corporate action date'),
            validTime(action.recordedAt, 'Corporate action recorded-at date'),
            action.ratio ?? null,
            action.amountPerShareMinorUnits ?? null,
        ]);
        if (seenCorporateActions.has(duplicateKey)) throw new RangeError(`Corporate action ${String(index)} duplicates an earlier ${action.kind} action for instrument "${action.instrumentId}" on the same date; identical corporate-action arguments must not be applied twice.`);
        seenCorporateActions.add(duplicateKey);
    }
    const positions = new Map();
    const events = [
        ...transactions.map((transaction, index) => ({ kind: 'transaction', transaction, index,
            date: validTime(transaction.date, 'Investment transaction date'),
            recordedAt: validTime(transaction.recordedAt, 'Investment transaction recorded-at date') })),
        ...corporateActions.map((action, index) => ({ kind: 'action', action, index,
            date: validTime(action.date, 'Corporate action date'),
            recordedAt: validTime(action.recordedAt, 'Corporate action recorded-at date') })),
    ].sort((a, b) => a.date - b.date || a.recordedAt - b.recordedAt
        || (a.kind === b.kind ? 0 : a.kind === 'transaction' ? -1 : 1) || a.index - b.index);
    for (const event of events) {
        if (event.kind === 'action') {
            const action = event.action;
            if (event.date > asOfDate.getTime() || event.recordedAt > recordedAtCutoff.getTime()) continue;
            applyCorporateAction(action, positions);
            continue;
        }
        const tx = event.transaction;
        const account = accountMap.get(tx.accountId), instrument = instrumentMap.get(tx.instrumentId);
        if (!account || !instrument) throw new RangeError('Investment transaction references an unknown account or instrument.');
        if (account.currency !== instrument.currency || tx.cashAmount?.currency !== instrument.currency) throw new RangeError('Investment account, instrument and transaction currencies must match; FX conversion is not performed.');
        const effective = validTime(tx.date, 'Investment transaction date'), recorded = validTime(tx.recordedAt, 'Investment transaction recorded-at date');
        const cash = tx.cashAmount.amount;
        if (!Number.isFinite(cash) || cash === 0) throw new RangeError('Investment cash amount must be non-zero and finite.');
        if (effective > asOfDate.getTime() || recorded > recordedAtCutoff.getTime()) continue;
        const key = JSON.stringify([tx.accountId, tx.instrumentId]);
        let p = positions.get(key);
        if (!p) {
            p = { accountId: account.id, accountName: account.name, instrumentId: instrument.id, instrumentName: instrument.name,
                currency: instrument.currency, lots: [], realizedGain: 0, dividendIncome: 0, interestIncome: 0, fees: 0, taxes: 0,
                dividendCredits: [], ledgerDividends: [] };
            positions.set(key, p);
        }
        if (tradeTypes.has(tx.type)) {
            const quantity = tx.quantity, price = tx.unitPrice?.amount;
            if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(price) || price <= 0
                || tx.unitPrice.currency !== instrument.currency || !Number.isFinite(quantity * price)
                || Math.abs(Math.abs(cash) - quantity * price) > 0.01) throw new RangeError('Investment trade quantity, unit price and cash amount do not reconcile.');
            if (tx.type === 'Purchase') {
                if (cash >= 0) throw new RangeError('Purchase cash movement must be negative.');
                p.lots.push({ quantity, unitCost: price });
            } else {
                if (cash <= 0) throw new RangeError('Sale cash movement must be positive.');
                const available = p.lots.reduce((sum, lot) => sum + lot.quantity, 0);
                if (quantity - available > EPSILON) throw new RangeError('Sale quantity exceeds the available FIFO position for ' + instrument.name + ' in ' + account.name + '.');
                let remaining = quantity, cost = 0;
                for (const lot of p.lots) {
                    if (remaining <= EPSILON) break;
                    const used = Math.min(lot.quantity, remaining);
                    cost += used * lot.unitCost; lot.quantity -= used; remaining -= used;
                }
                p.realizedGain += cash - cost;
            }
        } else if (cashTypes.has(tx.type)) {
            if (tx.quantity !== undefined || tx.unitPrice !== undefined) throw new RangeError('Non-trade investment transactions cannot contain quantity or unit price.');
            if ((tx.type === 'Dividend' || tx.type === 'Interest') && cash <= 0) throw new RangeError(tx.type + ' cash movement must be positive.');
            if ((tx.type === 'Fee' || tx.type === 'Tax') && cash >= 0) throw new RangeError(tx.type + ' cash movement must be negative.');
            if (tx.type === 'Dividend') {
                p.dividendIncome += cash;
                const amountPaise = cash * 100;
                p.ledgerDividends.push({
                    transactionId: tx.id,
                    dateMs: effective,
                    amountPaise: Math.abs(amountPaise - Math.round(amountPaise)) <= MINOR_UNIT_TOLERANCE_PAISE
                        ? Math.round(amountPaise)
                        : null,
                });
            }
            if (tx.type === 'Interest') p.interestIncome += cash;
            if (tx.type === 'Fee') p.fees -= cash;
            if (tx.type === 'Tax') p.taxes -= cash;
        } else throw new RangeError('Unsupported investment transaction type: ' + String(tx.type));
    }
    const latest = new Map();
    for (const item of valuations) {
        const instrument = instrumentMap.get(item.instrumentId);
        if (!instrument) throw new RangeError('Investment valuation references an unknown instrument.');
        const price = item.price?.amount;
        if (!Number.isFinite(price) || price < 0 || item.price.currency !== instrument.currency) throw new RangeError('Investment valuation price must be non-negative and match instrument currency.');
        const effective = validTime(item.asOf, 'Investment valuation date'), recorded = validTime(item.recordedAt, 'Investment valuation recorded-at date');
        if (!['manual', 'provider'].includes(item.sourceType) || typeof item.sourceName !== 'string' || !item.sourceName.trim()) throw new RangeError('Investment valuation provenance is invalid.');
        if (effective > asOfDate.getTime() || recorded > recordedAtCutoff.getTime()) continue;
        const old = latest.get(item.instrumentId);
        if (!old || effective > old.effective || (effective === old.effective && recorded > old.recorded)) {
            latest.set(item.instrumentId, { effective, recorded, price, asOf: item.asOf, sourceName: item.sourceName, sourceType: item.sourceType });
        }
    }
    return [...positions.values()].map((p) => {
        const quantity = p.lots.reduce((sum, lot) => sum + lot.quantity, 0);
        const costBasis = p.lots.reduce((sum, lot) => sum + lot.quantity * lot.unitCost, 0);
        const valuation = latest.get(p.instrumentId), marketValue = valuation ? quantity * valuation.price : null;
        const unrealizedGain = marketValue === null ? null : marketValue - costBasis;
        return { accountId: p.accountId, accountName: p.accountName, instrumentId: p.instrumentId, instrumentName: p.instrumentName,
            currency: p.currency, quantity: Math.abs(quantity) <= EPSILON ? 0 : quantity,
            openLotCount: p.lots.filter((lot) => lot.quantity > EPSILON).length, costBasis, realizedGain: p.realizedGain,
            dividendIncome: p.dividendIncome, interestIncome: p.interestIncome, fees: p.fees, taxes: p.taxes,
            marketPrice: valuation?.price ?? null, marketValue, unrealizedGain,
            netGain: unrealizedGain === null ? null : p.realizedGain + unrealizedGain + p.dividendIncome + p.interestIncome - p.fees - p.taxes,
            valuationAsOf: valuation?.asOf ?? null, valuationSource: valuation?.sourceName ?? null, valuationSourceType: valuation?.sourceType ?? null,
            unappliedCorporateActions: unappliedCorporateActions.filter((unapplied) => unapplied.instrumentId === p.instrumentId),
            possibleDividendDoubleCounts: possibleDividendDoubleCounts(p) };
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
    window.addEventListener('pfo:investment-updated', () => renderPortfolio(performanceCalculator));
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
        const unlinkedTransactions = visibleTransactions.filter((item) => (item.cashAccountId === undefined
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
