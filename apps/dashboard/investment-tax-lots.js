import { analyzeTaxLots, ASSUMPTION_DEFAULT_TAX_RULE_SET } from './analytics-runtime/TaxLotAnalysis.js';
import { Identifier, InvestmentTransaction, Money } from './models-runtime/index.js';

/**
 * Mission 10 B: dashboard adapter for the canonical tax-lot engine
 * (`packages/analytics/src/TaxLotAnalysis.ts`, bundled by
 * prepare-calculators). No FIFO, classification or gain logic lives
 * here — this module only maps plain dashboard collections to model
 * entities and formats integer-paise results for display.
 *
 * Tax lots are DERIVED from the ledger and corporate-action
 * evidence on every render; nothing new is persisted, so backup /
 * restore already covers the inputs and there is no new collection
 * to migrate. Rule thresholds edited in the workspace apply to the
 * current session only and are labelled assumptions until the
 * owner confirms a rule set.
 */

export { ASSUMPTION_DEFAULT_TAX_RULE_SET };

function toDate(value, label) {
    const date = value instanceof Date ? value : new Date(value);
    if (!Number.isFinite(date.getTime())) throw new RangeError(label + ' must be valid.');
    return date;
}

export function buildTaxLotReport({ accounts, instruments, transactions, valuations, asOfDate, corporateActions = [], unappliedCorporateActions = [], taxRules }) {
    if (![accounts, instruments, transactions, valuations].every(Array.isArray)) {
        throw new TypeError('All investment ledger collections must be arrays.');
    }
    const accountEntities = accounts.map((account) => ({
        id: Identifier.create(account.id), currency: account.currency,
    }));
    const instrumentEntities = instruments.map((instrument) => ({
        id: Identifier.create(instrument.id),
        name: instrument.name,
        currency: instrument.currency,
        ...(instrument.type === undefined ? {} : { assetClass: instrument.type }),
    }));
    const transactionEntities = transactions.map((transaction) => new InvestmentTransaction({
        id: Identifier.create(transaction.id),
        accountId: transaction.accountId,
        instrumentId: transaction.instrumentId,
        type: transaction.type,
        cashAmount: new Money(transaction.cashAmount.amount, transaction.cashAmount.currency),
        date: toDate(transaction.date, 'Investment transaction date'),
        recordedAt: toDate(transaction.recordedAt, 'Investment transaction recorded-at date'),
        ...(transaction.quantity === undefined ? {} : { quantity: transaction.quantity }),
        ...(transaction.unitPrice === undefined
            ? {}
            : { unitPrice: new Money(transaction.unitPrice.amount, transaction.unitPrice.currency) }),
        ...(transaction.destinationAccountId === undefined
            ? {}
            : { destinationAccountId: transaction.destinationAccountId }),
        ...(transaction.provenance === undefined ? {} : { provenance: transaction.provenance }),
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
        // Rights evidence (ruling 3A): every field the partition
        // produces must reach the engine, or a valid rights record
        // bricks the whole tax report as incomplete evidence.
        ...(action.accountId === undefined ? {} : { accountId: action.accountId }),
        ...(action.exercisedQuantity === undefined
            ? {}
            : { exercisedQuantity: action.exercisedQuantity }),
        ...(action.subscriptionPriceMinorUnits === undefined
            ? {}
            : { subscriptionPriceMinorUnits: action.subscriptionPriceMinorUnits }),
        ...(action.renouncedQuantity === undefined
            ? {}
            : { renouncedQuantity: action.renouncedQuantity }),
        ...(action.renouncedProceedsMinorUnits === undefined
            ? {}
            : { renouncedProceedsMinorUnits: action.renouncedProceedsMinorUnits }),
        ...(action.recordDate === undefined
            ? {}
            : { recordDate: toDate(action.recordDate, 'Corporate action record date') }),
        date: toDate(action.date, 'Corporate action date'),
        recordedAt: toDate(action.recordedAt, 'Corporate action recorded-at date'),
        ...(action.eventId === undefined ? {} : { eventId: action.eventId }),
        ...(action.evidenceId === undefined ? {} : { evidenceId: action.evidenceId }),
    }));
    return analyzeTaxLots({
        accounts: accountEntities,
        instruments: instrumentEntities,
        transactions: transactionEntities,
        valuations: valuationObservations,
        asOfDate: toDate(asOfDate, 'Tax report as-of date'),
        corporateActions: actions,
        unappliedCorporateActions,
        ...(taxRules === undefined ? {} : { taxRules }),
    });
}

const GROUP_FORMATTER = new Intl.NumberFormat('en-IN');
/** Exact minor units for a currency, Indian grouping, sign preserved. */
export function formatMinorUnits(minorUnits, currency) {
    if (minorUnits === null || minorUnits === undefined) return 'Unavailable';
    if (currency === undefined || currency === null || currency === 'INR') {
        return formatPaise(minorUnits);
    }
    const sign = minorUnits < 0 ? '-' : '';
    const absolute = Math.abs(minorUnits);
    const major = Math.floor(absolute / 100);
    const remainder = String(absolute % 100).padStart(2, '0');
    return sign + currency + ' ' + GROUP_FORMATTER.format(major) + '.' + remainder;
}

/** Exact rupees from integer paise, Indian grouping, sign preserved. */
export function formatPaise(paise) {
    if (paise === null || paise === undefined) return 'Unavailable';
    const sign = paise < 0 ? '-' : '';
    const absolute = Math.abs(paise);
    const rupees = Math.floor(absolute / 100);
    const remainder = String(absolute % 100).padStart(2, '0');
    return sign + '₹' + GROUP_FORMATTER.format(rupees) + '.' + remainder;
}

/**
 * Session rule set from workspace threshold inputs. Status stays
 * assumption-requires-owner-confirmation: editing a threshold in
 * the UI is configuration, not confirmation of tax law.
 */
export function sessionTaxRuleSet({ equityDays, otherDays }) {
    for (const [label, value] of [['Equity threshold', equityDays], ['Other threshold', otherDays]]) {
        if (!Number.isSafeInteger(value) || value < 0) {
            throw new RangeError(label + ' must be a non-negative whole number of days.');
        }
    }
    return {
        ...ASSUMPTION_DEFAULT_TAX_RULE_SET,
        id: 'session-configured',
        label: 'Session-configured thresholds — NOT confirmed tax law',
        holdingPeriods: [
            { assetClass: 'Equity', longTermAfterDays: equityDays },
            { assetClass: 'MutualFund', longTermAfterDays: equityDays },
            { assetClass: '*', longTermAfterDays: otherDays },
        ],
    };
}
