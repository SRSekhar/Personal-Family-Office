import { isCanonicalTimestamp } from './canonical-timestamp.js';
import { isExactPaiseAmount } from './exact-paise.js';
import { createValidationMemo } from './workspace-snapshot.js';

const CURRENCIES = new Set(['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'JPY', 'AUD', 'CAD', 'CHF']);
const ACCOUNT_TYPES = new Set(['Brokerage', 'MutualFund', 'Retirement', 'ProvidentFund', 'FixedDeposit', 'Other']);
const INSTRUMENT_TYPES = new Set(['Equity', 'MutualFund', 'ETF', 'Bond', 'FixedDeposit', 'PublicProvidentFund', 'NationalPensionSystem', 'EmployeesProvidentFund', 'Gold', 'Silver', 'RealEstateInvestment', 'Cryptocurrency', 'AlternativeInvestment', 'Other']);
// Mission 9 S7: nine types, no Other. Transfer moves lots between
// accounts at existing unit costs with zero cash; Deposit/Withdrawal
// are cash-only funding events with instrumentId ''.
const TRANSACTION_TYPES = new Set(['Purchase', 'Sale', 'Dividend', 'Interest', 'Fee', 'Tax', 'Transfer', 'Deposit', 'Withdrawal']);
const PROVENANCE_SOURCES = new Set(['manual', 'import-session', 'reconciliation-proposal', 'provider-sync', 'pending-review']);
const PROVENANCE_SOURCES_REQUIRING_ID = new Set(['import-session', 'reconciliation-proposal', 'pending-review']);

/** Validate optional transaction provenance fail-closed; absent = legacy record. */
function validateProvenance(value) {
    if (value === undefined) return undefined;
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Investment transaction provenance must be an object.');
    const unknownKeys = Object.keys(value).filter((key) => key !== 'source' && key !== 'sourceId');
    if (unknownKeys.length > 0) throw new Error('Investment transaction provenance has unknown field(s): ' + unknownKeys.sort().join(', ') + '.');
    if (!PROVENANCE_SOURCES.has(value.source)) throw new Error('Investment transaction provenance source is unsupported.');
    const sourceId = value.sourceId === undefined ? undefined : requireText(value.sourceId, 'Investment transaction provenance sourceId');
    if (sourceId === undefined && PROVENANCE_SOURCES_REQUIRING_ID.has(value.source)) {
        throw new Error('Investment transaction provenance source "' + value.source + '" requires a sourceId naming the originating record.');
    }
    return { source: value.source, ...(sourceId === undefined ? {} : { sourceId }) };
}
const SOURCE_TYPES = new Set(['manual', 'provider']);

function requireText(value, label) {
    if (typeof value !== 'string' || value.trim() === '') throw new Error(label + ' must be a non-empty string.');
    return value.trim();
}
function requireDate(value, label) {
    if (!isCanonicalTimestamp(value)) {
        throw new Error(label + ' must be a canonical ISO-8601 timestamp.');
    }
    return value;
}
// Amounts (cashAmount) must be exact to paise (ruling 5B); unit and
// valuation prices are not amounts and may carry finer precision.
function requireMoney(value, label, { exactPaise = false } = {}) {
    if (!value || typeof value !== 'object' || !Number.isFinite(value.amount)
        || typeof value.currency !== 'string' || !CURRENCIES.has(value.currency)) {
        throw new Error(label + ' must contain a finite amount and supported currency.');
    }
    if (exactPaise && !isExactPaiseAmount(value.amount)) {
        throw new Error(label + ' must be exact to paise; sub-paise amounts are refused, not rounded.');
    }
    return { amount: value.amount, currency: value.currency };
}
function unique(items, label) {
    const seen = new Set();
    for (const item of items) {
        const id = requireText(item?.id, label + ' ID');
        if (seen.has(id)) throw new Error(label + ' IDs must be unique.');
        seen.add(id);
    }
}
function optionalText(value, label) {
    return value === undefined ? undefined : requireText(value, label);
}

const ledgerValidationMemo = createValidationMemo();

/**
 * Validate and normalize the serialized investment-ledger
 * collections used by full-workspace backups. When the four
 * constituent collections are the shared snapshot's deep-frozen
 * parse (every workspace render), the validated result is memoized
 * on their exact identity (Wave L3): repeated renders reuse it
 * instead of re-validating up to 100k transactions, any edit
 * re-parses to a new identity and recomputes, and mutable inputs
 * (persist, backup, import) always validate fresh. Memoized
 * results are deep-frozen; treat them as read-only.
 */
export function validateInvestmentLedgerCollections(input) {
    return ledgerValidationMemo.run(
        [input?.investmentAccounts, input?.investmentInstruments,
            input?.investmentTransactions, input?.investmentValuations],
        () => validateInvestmentLedgerCollectionsFresh(input),
    );
}

function validateInvestmentLedgerCollectionsFresh(input) {
    if (!input || typeof input !== 'object') throw new Error('Investment ledger collections are required.');
    const { investmentAccounts, investmentInstruments, investmentTransactions, investmentValuations } = input;
    for (const [items, label] of [
        [investmentAccounts, 'Investment accounts'], [investmentInstruments, 'Investment instruments'],
        [investmentTransactions, 'Investment transactions'], [investmentValuations, 'Investment valuations']
    ]) if (!Array.isArray(items)) throw new Error(label + ' must be arrays.');

    const accounts = investmentAccounts.map((item) => {
        const id = requireText(item?.id, 'Investment account ID');
        const name = requireText(item?.name, 'Investment account name');
        const institution = requireText(item?.institution, 'Investment account institution');
        if (!ACCOUNT_TYPES.has(item.type) || !CURRENCIES.has(item.currency)) throw new Error('Investment account type or currency is unsupported.');
        if (item.description !== undefined && typeof item.description !== 'string') throw new Error('Investment account description must be text.');
        return { id, name, institution, type: item.type, currency: item.currency, ...(item.description === undefined ? {} : { description: item.description }) };
    });
    unique(accounts, 'Investment account');

    const instruments = investmentInstruments.map((item) => {
        const id = requireText(item?.id, 'Investment instrument ID');
        const name = requireText(item?.name, 'Investment instrument name');
        if (!INSTRUMENT_TYPES.has(item.type) || !CURRENCIES.has(item.currency)) throw new Error('Investment instrument type or currency is unsupported.');
        const symbol = optionalText(item.symbol, 'Investment symbol');
        const exchange = optionalText(item.exchange, 'Investment exchange');
        const isin = optionalText(item.isin, 'Investment ISIN')?.toUpperCase();
        if (isin !== undefined && !/^[A-Z]{2}[A-Z0-9]{10}$/.test(isin)) throw new Error('Investment ISIN is invalid.');
        if (item.description !== undefined && typeof item.description !== 'string') throw new Error('Investment instrument description must be text.');
        return { id, name, type: item.type, currency: item.currency,
            ...(symbol === undefined ? {} : { symbol }), ...(exchange === undefined ? {} : { exchange }),
            ...(isin === undefined ? {} : { isin }), ...(item.description === undefined ? {} : { description: item.description }) };
    });
    unique(instruments, 'Investment instrument');

    const accountById = new Map(accounts.map((item) => [item.id, item]));
    const instrumentById = new Map(instruments.map((item) => [item.id, item]));
    const transactions = investmentTransactions.map((item) => {
        const id = requireText(item?.id, 'Investment transaction ID');
        const accountId = requireText(item.accountId, 'Investment transaction account ID');
        if (!TRANSACTION_TYPES.has(item.type)) throw new Error('Investment transaction type is unsupported.');
        const account = accountById.get(accountId);
        if (!account) throw new Error('Investment transaction references an unknown account.');
        const cashOnly = item.type === 'Deposit' || item.type === 'Withdrawal';
        // Deposit/Withdrawal are cash-only: instrumentId is exactly
        // '' and there is no instrument to resolve. Every other type
        // requires a known instrument.
        let instrumentId; let instrument;
        if (cashOnly) {
            if (item.instrumentId !== '') throw new Error('Deposit and withdrawal transactions are cash-only and must have an empty instrument ID.');
            instrumentId = '';
        } else {
            instrumentId = requireText(item.instrumentId, 'Investment transaction instrument ID');
            instrument = instrumentById.get(instrumentId);
            if (!instrument) throw new Error('Investment transaction references an unknown instrument.');
        }
        const cashAmount = requireMoney(item.cashAmount, 'Investment transaction cash amount', { exactPaise: true });
        if (cashAmount.currency !== account.currency || (instrument && cashAmount.currency !== instrument.currency)) throw new Error('Investment transaction currencies must match its account and instrument.');
        let destinationAccountId;
        if (item.type === 'Transfer') {
            destinationAccountId = requireText(item.destinationAccountId, 'Investment transfer destination account ID');
            if (destinationAccountId === accountId) throw new Error('Investment transfer destination account must differ from the source account.');
            const destination = accountById.get(destinationAccountId);
            if (!destination) throw new Error('Investment transfer references an unknown destination account.');
            if (destination.currency !== cashAmount.currency) throw new Error('Investment transfer source and destination accounts must share a currency.');
        } else if (item.destinationAccountId !== undefined) {
            throw new Error('Only Transfer transactions may specify a destination account.');
        }
        const date = requireDate(item.date, 'Investment transaction date');
        const recordedAt = requireDate(item.recordedAt, 'Investment transaction recordedAt');
        const cashAccountId = optionalText(item.cashAccountId, 'Investment transaction cash account ID');
        let cashAccountLinkedAt;
        if (cashAccountId === undefined) {
            if (item.cashAccountLinkedAt !== undefined) throw new Error('A cash-account link date requires a cash account ID.');
        } else {
            cashAccountLinkedAt = item.cashAccountLinkedAt === undefined
                ? recordedAt : requireDate(item.cashAccountLinkedAt, 'Investment transaction cash-account link recordedAt');
            if (cashAccountLinkedAt < recordedAt) throw new Error('Cash-account link cannot predate the investment transaction record.');
        }
        const trade = item.type === 'Purchase' || item.type === 'Sale';
        let quantity; let unitPrice;
        if (item.type === 'Transfer') {
            if (!Number.isFinite(item.quantity) || item.quantity <= 0) throw new Error('Transfer quantity must be positive and finite.');
            quantity = item.quantity;
            if (item.unitPrice !== undefined) throw new Error('Transfer transactions cannot include a unit price: lots move at their existing unit costs.');
            if (cashAmount.amount !== 0) throw new Error('Transfer cash amount must be exactly zero: holdings move, no cash changes hands.');
        } else if (cashAmount.amount === 0) {
            throw new Error('Investment transaction cash amount must be non-zero.');
        }
        if (trade) {
            if (!Number.isFinite(item.quantity) || item.quantity <= 0) throw new Error('Trade quantity must be positive and finite.');
            quantity = item.quantity;
            unitPrice = requireMoney(item.unitPrice, 'Investment transaction unit price');
            if (unitPrice.currency !== cashAmount.currency || unitPrice.amount <= 0
                || !Number.isFinite(quantity * unitPrice.amount)
                || Math.abs(Math.abs(cashAmount.amount) - quantity * unitPrice.amount) > 0.01) {
                throw new Error('Trade cash amount must reconcile to quantity multiplied by unit price.');
            }
            if ((item.type === 'Purchase' && cashAmount.amount >= 0) || (item.type === 'Sale' && cashAmount.amount <= 0)) {
                throw new Error('Purchase cash must be negative and sale cash must be positive.');
            }
        } else if (item.type !== 'Transfer' && (item.quantity !== undefined || item.unitPrice !== undefined)) {
            throw new Error('Non-trade transactions cannot include quantity or unit price.');
        }
        const provenance = validateProvenance(item.provenance);
        const correctionOfTransactionId = optionalText(item.correctionOfTransactionId, 'Investment transaction correctionOfTransactionId');
        if (correctionOfTransactionId !== undefined) {
            if (correctionOfTransactionId === id) throw new Error('Investment transaction cannot correct itself.');
            if (item.type === 'Transfer') throw new Error('Transfer transactions cannot be amount corrections.');
            if (provenance?.source !== 'reconciliation-proposal') {
                throw new Error('Investment transaction correctionOfTransactionId requires reconciliation-proposal provenance naming the correction proposal.');
            }
        }
        const isAmountCorrection = correctionOfTransactionId !== undefined;
        if (!isAmountCorrection && (item.type === 'Fee' || item.type === 'Tax') && cashAmount.amount >= 0) throw new Error('Fee and tax cash amounts must be negative.');
        if (!isAmountCorrection && (item.type === 'Dividend' || item.type === 'Interest') && cashAmount.amount <= 0) throw new Error('Dividend and interest cash amounts must be positive.');
        if (!isAmountCorrection && item.type === 'Deposit' && cashAmount.amount <= 0) throw new Error('Deposit cash amount must be positive.');
        if (!isAmountCorrection && item.type === 'Withdrawal' && cashAmount.amount >= 0) throw new Error('Withdrawal cash amount must be negative.');
        const externalReference = optionalText(item.externalReference, 'External reference');
        if (item.notes !== undefined && typeof item.notes !== 'string') throw new Error('Investment transaction notes must be text.');
        return { id, accountId, instrumentId, type: item.type, cashAmount, date, recordedAt,
            ...(cashAccountId === undefined ? {} : { cashAccountId, cashAccountLinkedAt }),
            ...(quantity === undefined ? {} : { quantity }), ...(unitPrice === undefined ? {} : { unitPrice }),
            ...(externalReference === undefined ? {} : { externalReference }),
            ...(item.notes === undefined ? {} : { notes: item.notes }),
            ...(destinationAccountId === undefined ? {} : { destinationAccountId }),
            ...(provenance === undefined ? {} : { provenance }),
            ...(correctionOfTransactionId === undefined ? {} : { correctionOfTransactionId }) };
    });
    unique(transactions, 'Investment transaction');
    const transactionById = new Map(transactions.map((item) => [item.id, item]));
    for (const item of transactions) {
        if (item.correctionOfTransactionId === undefined) continue;
        const basis = transactionById.get(item.correctionOfTransactionId);
        if (!basis) throw new Error('Investment transaction "' + item.id + '" corrects unknown basis transaction "' + item.correctionOfTransactionId + '".');
        const tradePair = ['Purchase', 'Sale'].includes(basis.type) && ['Purchase', 'Sale'].includes(item.type);
        if (item.accountId !== basis.accountId || item.instrumentId !== basis.instrumentId
            || item.cashAmount.currency !== basis.cashAmount.currency || item.date !== basis.date
            || (!tradePair && item.type !== basis.type)) {
            throw new Error('Investment transaction "' + item.id + '" correction link must match the basis account, instrument, currency, event date and type (Purchase/Sale quantity corrections excepted).');
        }
        if (basis.correctionOfTransactionId !== undefined) {
            throw new Error('Investment transaction "' + item.id + '" cannot correct another correction transaction; correct the original basis instead.');
        }
    }

    const valuations = investmentValuations.map((item) => {
        const instrumentId = requireText(item?.instrumentId, 'Valuation instrument ID');
        const instrument = instrumentById.get(instrumentId);
        if (!instrument) throw new Error('Investment valuation references an unknown instrument.');
        const price = requireMoney(item.price, 'Investment valuation price');
        if (price.amount < 0 || price.currency !== instrument.currency) throw new Error('Investment valuation price must be non-negative and match instrument currency.');
        if (!SOURCE_TYPES.has(item.sourceType)) throw new Error('Investment valuation source type is unsupported.');
        return { instrumentId, price, asOf: requireDate(item.asOf, 'Valuation asOf'),
            recordedAt: requireDate(item.recordedAt, 'Valuation recordedAt'),
            sourceType: item.sourceType, sourceName: requireText(item.sourceName, 'Valuation source name') };
    });

    return { investmentAccounts: accounts, investmentInstruments: instruments,
        investmentTransactions: transactions, investmentValuations: valuations };
}
