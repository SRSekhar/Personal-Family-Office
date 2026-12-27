import { analyzeInvestmentPortfolio } from './investment-portfolio.js';
import { partitionedCorporateActions } from './investment-corporate-actions.js';
import { validateInvestmentLedgerCollections } from './investment-ledger.js';
import { isCanonicalTimestamp } from './canonical-timestamp.js';
const CURRENCIES = new Set(['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'JPY', 'AUD', 'CAD', 'CHF']);
const TRANSACTION_TYPES = new Set(['Purchase', 'Sale', 'Dividend', 'Interest', 'Fee', 'Tax', 'Transfer', 'Deposit', 'Withdrawal']);
const EPSILON = 1e-8;
// Money is integer minor units (paise for INR): statement amounts
// must be exact to the paise, never sub-paise float approximations.
function minorUnits(amount) { return Math.round(amount * 100); }
function isWholeMinorUnits(amount) {
    return Number.isFinite(amount) && Math.abs(amount * 100 - minorUnits(amount)) <= 1e-6;
}

function text(value, label) {
    if (typeof value !== 'string' || value.trim() === '') throw new Error(label + ' must be a non-empty string.');
    return value.trim();
}
function timestamp(value, label) {
    if (!isCanonicalTimestamp(value)) {
        throw new Error(label + ' must be a canonical UTC ISO-8601 timestamp.');
    }
    return value;
}
function unique(items, label) {
    const seen = new Set();
    for (const item of items) {
        const id = text(item?.id, label + ' ID');
        if (seen.has(id)) throw new Error(label + ' IDs must be unique.');
        seen.add(id);
    }
}
function money(value, label) {
    rejectUnknownFields(value, ['amount', 'currency'], label);
    if (!Number.isFinite(value.amount)
        || typeof value.currency !== 'string' || !CURRENCIES.has(value.currency)) {
        throw new Error(label + ' must contain a finite amount and supported currency.');
    }
    if (!isWholeMinorUnits(value.amount)) {
        throw new Error(label + ' must be exact to the minor unit (integer paise); sub-paise amounts are refused.');
    }
    return { amount: value.amount, currency: value.currency };
}
// Statement evidence is hand-authored JSON (the known limitation
// carried in the backlog): a misspelled field name must refuse
// loudly, never be silently dropped by normalization — a dropped
// externalReference or statementReference would degrade matching
// and provenance with no signal. Same strict-boundary rule as the
// other evidence collections (correction proposals, findings log,
// import templates): unknown fields are rejected by name. Stored
// evidence is already normalized to exactly these fields, so
// existing collections and backups are unaffected.
function rejectUnknownFields(value, allowed, label) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error(label + ' must be an object.');
    }
    const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
    if (unknown.length > 0) {
        throw new Error(label + ' has unknown field(s): ' + unknown.sort().join(', ')
            + '; unknown fields are rejected rather than ignored.');
    }
}
function optionalText(value, label) {
    return value === undefined || value === null || value === '' ? undefined : text(value, label);
}
function normalizeTransactionRow(row, statement, instrumentById, accountById, index) {
    const label = 'Transaction statement row ' + (index + 1);
    rejectUnknownFields(row, ['sourceRowId', 'effectiveAt', 'instrumentId', 'type',
        'cashAmount', 'quantity', 'unitPrice', 'destinationAccountId', 'externalReference'], label);
    const sourceRowId = text(row?.sourceRowId, label + ' sourceRowId');
    const effectiveAt = timestamp(row.effectiveAt, label + ' effectiveAt');
    if (effectiveAt < statement.periodStart || effectiveAt > statement.periodEnd) throw new Error(label + ' effectiveAt must fall inside the statement period.');
    if (!TRANSACTION_TYPES.has(row.type)) throw new Error(label + ' transaction type is unsupported.');
    const isTransfer = row.type === 'Transfer';
    const isDepositOrWithdrawal = row.type === 'Deposit' || row.type === 'Withdrawal';
    // Mission 9 S7 shapes, adapted to the statement row: Deposit and
    // Withdrawal are cash-only, so instrumentId is exactly '' and no
    // instrument lookup applies; every other type names a known
    // instrument in the statement currency. Transfer additionally
    // names a destination account different from the statement
    // account; no other type may carry one.
    let instrumentId;
    if (isDepositOrWithdrawal) {
        if (row.instrumentId !== '') throw new Error(label + ' deposit and withdrawal rows are cash-only and must have an empty instrumentId.');
        instrumentId = '';
    } else {
        instrumentId = text(row.instrumentId, label + ' instrumentId');
        const instrument = instrumentById.get(instrumentId);
        if (!instrument || instrument.currency !== statement.currency) throw new Error(label + ' must reference a known instrument in the statement currency.');
    }
    let destinationAccountId;
    if (isTransfer) {
        destinationAccountId = text(row.destinationAccountId, label + ' destinationAccountId');
        if (destinationAccountId === statement.accountId) throw new Error(label + ' transfer destinationAccountId must differ from the statement account.');
        // Same completeness rule as a ledger Transfer: the
        // destination must be a known account in the statement
        // currency. An unknown destination could never match a
        // ledger transfer and would sit as permanent unexplained
        // evidence instead of refusing at import.
        const destination = accountById.get(destinationAccountId);
        if (!destination) throw new Error(label + ' transfer destinationAccountId references an unknown investment account.');
        if (destination.currency !== statement.currency) throw new Error(label + ' transfer destination account currency must match the statement currency.');
    } else if (row.destinationAccountId !== undefined) {
        throw new Error(label + ' only transfer rows may contain destinationAccountId.');
    }
    const cashAmount = money(row.cashAmount, label + ' cashAmount');
    if (cashAmount.currency !== statement.currency) throw new Error(label + ' currency must match the statement.');
    const trade = row.type === 'Purchase' || row.type === 'Sale';
    let quantity;
    let unitPrice;
    if (trade) {
        if (!Number.isFinite(row.quantity) || row.quantity <= 0) throw new Error(label + ' trade quantity must be positive and finite.');
        quantity = row.quantity;
        unitPrice = money(row.unitPrice, label + ' unitPrice');
        if (unitPrice.currency !== statement.currency || unitPrice.amount <= 0
            || !Number.isFinite(quantity * unitPrice.amount)
            || Math.abs(minorUnits(cashAmount.amount)) !== Math.round(quantity * minorUnits(unitPrice.amount))
            || Math.abs(quantity * minorUnits(unitPrice.amount) - Math.round(quantity * minorUnits(unitPrice.amount))) > 1e-6) {
            throw new Error(label + ' trade cash amount must reconcile to quantity multiplied by unit price.');
        }
        if ((row.type === 'Purchase' && cashAmount.amount >= 0) || (row.type === 'Sale' && cashAmount.amount <= 0)) {
            throw new Error(label + ' purchase/sale cash direction is invalid.');
        }
    } else if (isTransfer) {
        if (!Number.isFinite(row.quantity) || row.quantity <= 0) throw new Error(label + ' transfer quantity must be positive and finite.');
        quantity = row.quantity;
        if (row.unitPrice !== undefined) throw new Error(label + ' transfer rows cannot contain unitPrice: lots move at their existing unit costs.');
        if (minorUnits(cashAmount.amount) !== 0) throw new Error(label + ' transfer cash amount must be exactly zero: holdings move, no cash changes hands.');
    } else {
        if (row.quantity !== undefined || row.unitPrice !== undefined) throw new Error(label + ' non-trade rows cannot contain quantity or unitPrice.');
        if ((row.type === 'Fee' || row.type === 'Tax') && cashAmount.amount >= 0) throw new Error(label + ' fee and tax amounts must be negative.');
        if ((row.type === 'Dividend' || row.type === 'Interest') && cashAmount.amount <= 0) throw new Error(label + ' dividend and interest amounts must be positive.');
        if (row.type === 'Deposit' && cashAmount.amount <= 0) throw new Error(label + ' deposit amount must be positive.');
        if (row.type === 'Withdrawal' && cashAmount.amount >= 0) throw new Error(label + ' withdrawal amount must be negative.');
    }
    const externalReference = optionalText(row.externalReference, label + ' externalReference');
    return { sourceRowId, effectiveAt, instrumentId, type: row.type, cashAmount,
        ...(quantity === undefined ? {} : { quantity }),
        ...(unitPrice === undefined ? {} : { unitPrice }),
        ...(destinationAccountId === undefined ? {} : { destinationAccountId }),
        ...(externalReference === undefined ? {} : { externalReference }) };
}
function normalizeHoldingRow(row, statement, instrumentById, index) {
    const label = 'Holdings statement row ' + (index + 1);
    rejectUnknownFields(row, ['sourceRowId', 'instrumentId', 'quantity'], label);
    const sourceRowId = text(row?.sourceRowId, label + ' sourceRowId');
    const instrumentId = text(row.instrumentId, label + ' instrumentId');
    const instrument = instrumentById.get(instrumentId);
    if (!instrument || instrument.currency !== statement.currency) throw new Error(label + ' must reference a known instrument in the statement currency.');
    if (!Number.isFinite(row.quantity) || row.quantity < 0) throw new Error(label + ' quantity must be finite and non-negative.');
    return { sourceRowId, instrumentId, quantity: row.quantity };
}

/** Validate immutable, source-backed transaction and holdings statement evidence. */
export function validateInvestmentStatementEvidence(input) {
    if (!input || typeof input !== 'object' || !Array.isArray(input.investmentAccounts)
        || !Array.isArray(input.investmentInstruments) || !Array.isArray(input.investmentStatementEvidence)) {
        throw new Error('Investment accounts, instruments and statement evidence collections are required.');
    }
    const accountById = new Map(input.investmentAccounts.map((item) => [text(item?.id, 'Investment account ID'), item]));
    const instrumentById = new Map(input.investmentInstruments.map((item) => [text(item?.id, 'Investment instrument ID'), item]));
    if (accountById.size !== input.investmentAccounts.length || instrumentById.size !== input.investmentInstruments.length) {
        throw new Error('Investment account and instrument IDs must be unique.');
    }
    const evidence = input.investmentStatementEvidence.map((item) => {
        rejectUnknownFields(item, ['id', 'kind', 'accountId', 'currency', 'periodStart',
            'periodEnd', 'statementAsOf', 'recordedAt', 'sourceName', 'statementReference', 'rows'],
        'Statement evidence');
        const id = text(item?.id, 'Statement evidence ID');
        const kind = item.kind;
        if (!['transactions', 'holdings'].includes(kind)) throw new Error('Statement evidence kind must be transactions or holdings.');
        const accountId = text(item.accountId, 'Statement account ID');
        const account = accountById.get(accountId);
        if (!account) throw new Error('Statement evidence references an unknown investment account.');
        const currency = text(item.currency, 'Statement currency');
        if (!CURRENCIES.has(currency) || currency !== account.currency) throw new Error('Statement currency must match its investment account.');
        const periodStart = timestamp(item.periodStart, 'Statement periodStart');
        const periodEnd = timestamp(item.periodEnd, 'Statement periodEnd');
        const statementAsOf = timestamp(item.statementAsOf, 'Statement statementAsOf');
        const recordedAt = timestamp(item.recordedAt, 'Statement recordedAt');
        if (periodStart > periodEnd || statementAsOf < periodStart || statementAsOf > periodEnd) throw new Error('Statement period and as-of timestamps are inconsistent.');
        if (recordedAt < statementAsOf) throw new Error('Statement evidence cannot be recorded before its statement as-of timestamp.');
        if (!Array.isArray(item.rows) || item.rows.length === 0) throw new Error('Statement evidence must contain at least one source row.');
        const rows = kind === 'transactions'
            ? item.rows.map((row, index) => normalizeTransactionRow(row, { periodStart, periodEnd, currency, accountId }, instrumentById, accountById, index))
            : item.rows.map((row, index) => normalizeHoldingRow(row, { currency }, instrumentById, index));
        const rowIds = new Set();
        for (const row of rows) {
            if (rowIds.has(row.sourceRowId)) throw new Error('Statement source row IDs must be unique within a statement.');
            rowIds.add(row.sourceRowId);
        }
        if (kind === 'holdings' && new Set(rows.map((row) => row.instrumentId)).size !== rows.length) {
            throw new Error('A holdings statement may contain only one row per instrument and account.');
        }
        const sourceName = text(item.sourceName, 'Statement source name');
        const statementReference = optionalText(item.statementReference, 'Statement reference');
        return { id, kind, accountId, currency, periodStart, periodEnd, statementAsOf, recordedAt,
            sourceName, ...(statementReference === undefined ? {} : { statementReference }), rows };
    });
    unique(evidence, 'Statement evidence');
    return { investmentStatementEvidence: evidence };
}

function transactionDetailsMatch(row, transaction) {
    const instrumentMatches = row.instrumentId === transaction.instrumentId;
    const typeMatches = row.type === transaction.type;
    const dateMatches = row.effectiveAt === transaction.date;
    const amountMatches = row.cashAmount.currency === transaction.cashAmount.currency
        && isWholeMinorUnits(transaction.cashAmount.amount)
        && minorUnits(row.cashAmount.amount) === minorUnits(transaction.cashAmount.amount);
    const quantityMatches = row.quantity === undefined
        ? transaction.quantity === undefined
        : Number.isFinite(transaction.quantity) && Math.abs(row.quantity - transaction.quantity) <= EPSILON;
    const unitPriceMatches = row.unitPrice === undefined
        ? transaction.unitPrice === undefined
        : Number.isFinite(transaction.unitPrice?.amount) && row.unitPrice.currency === transaction.unitPrice.currency
            && isWholeMinorUnits(transaction.unitPrice.amount)
            && minorUnits(row.unitPrice.amount) === minorUnits(transaction.unitPrice.amount);
    // Transfer rows reconcile only to a ledger Transfer naming the
    // same destination account; every other row requires the ledger
    // transaction to carry no destination. Deposit/Withdrawal rows
    // carry instrumentId '' on both sides, so instrumentMatches is
    // the cash-only check and amount/type/date decide the match.
    const destinationMatches = (row.destinationAccountId ?? undefined) === (transaction.destinationAccountId ?? undefined);
    return { instrumentMatches, typeMatches, dateMatches, amountMatches, quantityMatches, unitPriceMatches, destinationMatches,
        matches: instrumentMatches && typeMatches && dateMatches && amountMatches && quantityMatches && unitPriceMatches && destinationMatches };
}
/**
 * Candidate index for one statement, built in a single pass over the
 * effective ledger. The previous per-row scan re-filtered the whole
 * ledger twice for every statement row — O(rows × ledger), ~10 s for
 * 1,000 rows against a 100k-transaction ledger — while a statement
 * import is exactly the large-rows × large-ledger case. Lists keep
 * ledger order, so candidate order (and therefore the deterministic
 * claim/ambiguity behaviour) is unchanged.
 */
function buildTransactionCandidateIndex(transactions) {
    const byReference = new Map();
    const byInstrumentTypeDate = new Map();
    for (const item of transactions) {
        if (item.externalReference !== undefined) {
            const list = byReference.get(item.externalReference) ?? [];
            list.push(item);
            byReference.set(item.externalReference, list);
        }
        const key = JSON.stringify([item.instrumentId, item.type, item.date]);
        const list = byInstrumentTypeDate.get(key) ?? [];
        list.push(item);
        byInstrumentTypeDate.set(key, list);
    }
    return { byReference, byInstrumentTypeDate };
}
function transactionCandidates(row, index, statement, recordedAtCutoff) {
    const indexed = row.externalReference
        ? index.byReference.get(row.externalReference) ?? []
        : index.byInstrumentTypeDate.get(JSON.stringify([row.instrumentId, row.type, row.effectiveAt])) ?? [];
    // The index spans the whole ledger so a batch of statements can
    // share it; eligibility (account, period, recorded-at cutoff) is
    // applied to the usually-tiny candidate list, in ledger order.
    return indexed.filter((item) => item.accountId === statement.accountId
        && item.recordedAt <= recordedAtCutoff
        && item.date >= statement.periodStart && item.date <= statement.periodEnd);
}

/**
 * Ruling 1C: an applied amount correction is an append-only event
 * linked to its basis transaction. For statement comparison the
 * basis and its correction(s) net to the corrected amount/quantity,
 * so a rerun after applying a correction reports matched instead of
 * leaving the basis mismatched and the correction unmatched. The
 * underlying ledger events are unchanged; only this comparison view
 * nets them, and the correction ids stay visible on the result.
 */
function effectiveLedgerTransactions(transactions, recordedAtCutoff) {
    const correctionsByBasis = new Map();
    for (const item of transactions) {
        if (item.correctionOfTransactionId === undefined || item.recordedAt > recordedAtCutoff) continue;
        const list = correctionsByBasis.get(item.correctionOfTransactionId) ?? [];
        list.push(item);
        correctionsByBasis.set(item.correctionOfTransactionId, list);
    }
    return transactions
        .filter((item) => item.correctionOfTransactionId === undefined)
        .map((basis) => {
            const corrections = correctionsByBasis.get(basis.id) ?? [];
            if (corrections.length === 0) return basis;
            const cashPaise = minorUnits(basis.cashAmount.amount)
                + corrections.reduce((sum, item) => sum + minorUnits(item.cashAmount.amount), 0);
            const effective = { ...basis,
                cashAmount: { amount: cashPaise / 100, currency: basis.cashAmount.currency },
                correctionTransactionIds: corrections.map((item) => item.id) };
            if (basis.type === 'Purchase' || basis.type === 'Sale') {
                const holdingsDelta = (item) => (item.type === 'Purchase' ? item.quantity : -item.quantity);
                const netDelta = holdingsDelta(basis)
                    + corrections.reduce((sum, item) => sum + holdingsDelta(item), 0);
                effective.quantity = Math.abs(netDelta);
            }
            return effective;
        });
}

/** Reconcile one evidence document without changing, creating or deleting ledger transactions. */
export function reconcileInvestmentStatement({ statement, investmentAccounts, investmentInstruments, investmentTransactions,
    investmentValuations, corporateActions, unappliedCorporateActions, recordedAtCutoff = new Date().toISOString() }) {
    timestamp(recordedAtCutoff, 'Reconciliation recorded-at cutoff');
    const ledger = validateInvestmentLedgerCollections({ investmentAccounts, investmentInstruments, investmentTransactions, investmentValuations });
    const validated = validateInvestmentStatementEvidence({
        ...ledger, investmentStatementEvidence: [statement]
    }).investmentStatementEvidence[0];
    return reconcileValidatedStatement({ ledger, validated, corporateActions, unappliedCorporateActions, recordedAtCutoff });
}

/**
 * Core reconciliation over an already-validated ledger and statement,
 * so reconciling many statements validates the (potentially
 * 100k-transaction) ledger once instead of once per statement.
 */
function reconcileValidatedStatement({ ledger, validated, corporateActions, unappliedCorporateActions, recordedAtCutoff, sharedTransactions = null }) {
    if (validated.recordedAt > recordedAtCutoff) {
        return { statementId: validated.id, kind: validated.kind, status: 'unavailable',
            reason: 'The selected recorded-at cutoff predates this statement evidence.', recordedAtCutoff, rows: [] };
    }
    if (validated.kind === 'transactions') {
        const effectiveTransactions = sharedTransactions?.effectiveTransactions
            ?? effectiveLedgerTransactions(ledger.investmentTransactions, recordedAtCutoff);
        const candidateIndex = sharedTransactions?.candidateIndex
            ?? buildTransactionCandidateIndex(effectiveTransactions);
        const matchedLedgerIds = new Set();
        const ambiguousLedgerIds = new Set();
        const seenReferences = new Set();
        const rows = validated.rows.map((row) => {
            const expected = { expectedPaise: minorUnits(row.cashAmount.amount),
                ...(row.quantity === undefined ? {} : { expectedQuantity: row.quantity }),
                ...(row.unitPrice === undefined ? {} : { expectedUnitPricePaise: minorUnits(row.unitPrice.amount) }),
                ...(row.destinationAccountId === undefined ? {} : { expectedDestinationAccountId: row.destinationAccountId }) };
            if (row.externalReference && seenReferences.has(row.externalReference)) {
                return { sourceRowId: row.sourceRowId, status: 'duplicate-statement', ...expected, reason: 'The statement repeats an external reference.' };
            }
            if (row.externalReference) seenReferences.add(row.externalReference);
            // One ledger transaction reconciles at most one statement
            // row: rows are processed in statement order and a claimed
            // transaction is never a candidate again (deterministic).
            const allCandidates = transactionCandidates(row, candidateIndex, validated, recordedAtCutoff);
            const candidates = allCandidates.filter((item) => !matchedLedgerIds.has(item.id) && !ambiguousLedgerIds.has(item.id));
            if (candidates.length === 0) return { sourceRowId: row.sourceRowId, status: 'unmatched-statement', ...expected,
                ...(allCandidates.length === 0 ? {} : { candidateTransactionIds: allCandidates.map((item) => item.id) }),
                reason: allCandidates.length === 0
                    ? 'No ledger transaction matches the statement reference or exact account, instrument, type and timestamp.'
                    : 'Every matching ledger transaction is already reconciled to an earlier statement row.' };
            let candidate = candidates[0];
            if (candidates.length > 1) {
                const exact = candidates.filter((item) => transactionDetailsMatch(row, item).matches);
                if (exact.length === 1) candidate = exact[0];
                else {
                    for (const item of candidates) ambiguousLedgerIds.add(item.id);
                    return { sourceRowId: row.sourceRowId, status: 'ambiguous', candidateTransactionIds: candidates.map((item) => item.id), ...expected,
                        reason: 'More than one ledger transaction could match this statement row.' };
                }
            }
            matchedLedgerIds.add(candidate.id);
            const details = transactionDetailsMatch(row, candidate);
            const actual = { actualPaise: isWholeMinorUnits(candidate.cashAmount.amount) ? minorUnits(candidate.cashAmount.amount) : null,
                ...(candidate.quantity === undefined ? {} : { actualQuantity: candidate.quantity }),
                ...(candidate.unitPrice === undefined ? {} : { actualUnitPricePaise: isWholeMinorUnits(candidate.unitPrice.amount) ? minorUnits(candidate.unitPrice.amount) : null }),
                ...(candidate.destinationAccountId === undefined ? {} : { actualDestinationAccountId: candidate.destinationAccountId }) };
            const correctionIds = candidate.correctionTransactionIds === undefined
                ? {} : { correctionTransactionIds: candidate.correctionTransactionIds };
            if (!details.matches) return { sourceRowId: row.sourceRowId, transactionId: candidate.id, ...correctionIds, status: 'mismatch',
                differences: Object.entries(details).filter(([key, value]) => key !== 'matches' && !value).map(([key]) => key),
                ...expected, ...actual,
                reason: 'A reference/date candidate exists, but amount, quantity, unit price or destination account differs.' };
            return { sourceRowId: row.sourceRowId, transactionId: candidate.id, ...correctionIds, status: 'matched', ...expected, ...actual };
        });
        const ledgerRows = effectiveTransactions.filter((item) => item.accountId === validated.accountId
            && item.date >= validated.periodStart && item.date <= validated.periodEnd && item.recordedAt <= recordedAtCutoff
            && !matchedLedgerIds.has(item.id) && !ambiguousLedgerIds.has(item.id)).map((item) => ({ transactionId: item.id, status: 'unmatched-ledger',
                actualPaise: isWholeMinorUnits(item.cashAmount.amount) ? minorUnits(item.cashAmount.amount) : null,
                reason: 'No statement row reconciles to this ledger transaction.' }));
        const allRows = [...rows, ...ledgerRows];
        const status = allRows.every((item) => item.status === 'matched') ? 'reconciled'
            : allRows.some((item) => item.status === 'mismatch') ? 'difference' : 'incomplete';
        return { statementId: validated.id, kind: validated.kind, accountId: validated.accountId, currency: validated.currency,
            periodStart: validated.periodStart, periodEnd: validated.periodEnd, statementAsOf: validated.statementAsOf,
            recordedAtCutoff, status, rows: allRows,
            counts: { matched: rows.filter((item) => item.status === 'matched').length,
                unmatchedStatement: rows.filter((item) => item.status === 'unmatched-statement').length,
                unmatchedLedger: ledgerRows.length, mismatched: rows.filter((item) => item.status === 'mismatch').length,
                ambiguous: rows.filter((item) => item.status === 'ambiguous').length,
                duplicates: rows.filter((item) => item.status === 'duplicate-statement').length } };
    }

    // Holdings projection resolves stored evidence through the
    // shared partition unless the caller supplied both halves:
    // valid unmodelled actions flag the affected positions instead
    // of bricking reconciliation (Mission 9, sequence 4).
    const partitioned = corporateActions === undefined
        ? partitionedCorporateActions(new Date(validated.statementAsOf))
        : { corporateActions, unappliedCorporateActions: unappliedCorporateActions ?? [] };
    const positions = analyzeInvestmentPortfolio({
        accounts: ledger.investmentAccounts, instruments: ledger.investmentInstruments, transactions: ledger.investmentTransactions,
        valuations: ledger.investmentValuations, asOfDate: new Date(validated.statementAsOf), recordedAtCutoff: new Date(recordedAtCutoff),
        ...partitioned
    }).filter((item) => item.accountId === validated.accountId && item.quantity > EPSILON);
    const positionByInstrument = new Map(positions.map((item) => [item.instrumentId, item]));
    const rows = [];
    for (const holding of validated.rows) {
        const position = positionByInstrument.get(holding.instrumentId);
        if (!position) {
            rows.push({ sourceRowId: holding.sourceRowId, instrumentId: holding.instrumentId,
                statementQuantity: holding.quantity, ledgerQuantity: 0, status: holding.quantity <= EPSILON ? 'matched' : 'unmatched-statement',
                ...(holding.quantity <= EPSILON ? {} : { reason: 'The statement reports a holding that has no open FIFO ledger position.' }) });
        } else {
            const difference = holding.quantity - position.quantity;
            rows.push({ sourceRowId: holding.sourceRowId, instrumentId: holding.instrumentId,
                statementQuantity: holding.quantity, ledgerQuantity: position.quantity, difference,
                status: Math.abs(difference) <= EPSILON ? 'matched' : 'quantity-mismatch',
                ...(Math.abs(difference) <= EPSILON ? {} : { reason: 'Statement quantity differs from the FIFO-projected ledger quantity.' }) });
            positionByInstrument.delete(holding.instrumentId);
        }
    }
    for (const position of positionByInstrument.values()) rows.push({
        instrumentId: position.instrumentId, statementQuantity: null, ledgerQuantity: position.quantity,
        status: 'unmatched-ledger', reason: 'An open FIFO ledger position is absent from the holdings statement.'
    });
    const status = rows.every((item) => item.status === 'matched') ? 'reconciled'
        : rows.some((item) => item.status === 'quantity-mismatch') ? 'difference' : 'incomplete';
    return { statementId: validated.id, kind: validated.kind, accountId: validated.accountId, currency: validated.currency,
        statementAsOf: validated.statementAsOf, recordedAtCutoff, status, rows,
        counts: { matched: rows.filter((item) => item.status === 'matched').length,
            unmatchedStatement: rows.filter((item) => item.status === 'unmatched-statement').length,
            unmatchedLedger: rows.filter((item) => item.status === 'unmatched-ledger').length,
            mismatched: rows.filter((item) => item.status === 'quantity-mismatch').length } };
}

/** Reconcile every eligible statement and keep transaction and holdings results separate. */
export function reconcileInvestmentStatementEvidence(input) {
    const validated = validateInvestmentStatementEvidence(input).investmentStatementEvidence;
    const cutoff = timestamp(input.recordedAtCutoff, 'Reconciliation recorded-at cutoff');
    const eligible = validated.filter((item) => item.recordedAt <= cutoff);
    // Validate the ledger once for the whole batch (previously once
    // per statement — O(statements × ledger)). With no eligible
    // statement the ledger is not validated, as before.
    const ledger = eligible.length === 0 ? null : validateInvestmentLedgerCollections({
        investmentAccounts: input.investmentAccounts,
        investmentInstruments: input.investmentInstruments,
        investmentTransactions: input.investmentTransactions,
        investmentValuations: input.investmentValuations
    });
    // The correction-netted ledger view and candidate index are also
    // built once and shared by every transaction statement in the
    // batch; per statement only its rows and its unmatched-ledger
    // listing remain.
    let sharedTransactions = null;
    if (eligible.some((statement) => statement.kind === 'transactions')) {
        const effectiveTransactions = effectiveLedgerTransactions(ledger.investmentTransactions, cutoff);
        sharedTransactions = {
            effectiveTransactions,
            candidateIndex: buildTransactionCandidateIndex(effectiveTransactions)
        };
    }
    const reports = eligible.map((statement) => reconcileValidatedStatement({
        ledger, validated: statement,
        corporateActions: input.corporateActions,
        unappliedCorporateActions: input.unappliedCorporateActions,
        recordedAtCutoff: cutoff,
        sharedTransactions
    }));
    return { recordedAtCutoff: cutoff, reports,
        summary: { statementCount: reports.length,
            reconciled: reports.filter((item) => item.status === 'reconciled').length,
            differences: reports.filter((item) => item.status === 'difference').length,
            incomplete: reports.filter((item) => item.status === 'incomplete' || item.status === 'unavailable').length } };
}

/**
 * Serialize a statement reconciliation report to its canonical CSV
 * text: one row per statement row, deterministic header, CRLF line
 * endings, CSV quoting with formula-injection guard. The same text
 * is downloaded by the statement workspace and digested by the
 * reconciliation history, so a recorded run always refers to exactly
 * the text the operator could download.
 */
export function investmentStatementReconciliationReportToCsv(report) {
    const quote = (value) => '"' + String(value ?? '').replaceAll('"', '""') + '"';
    const rows = [['statementId', 'kind', 'accountId', 'currency', 'statementAsOf', 'status', 'sourceRowId', 'transactionId', 'instrumentId', 'statementQuantity', 'ledgerQuantity', 'difference', 'rowStatus', 'reason']];
    for (const item of report.reports) {
        for (const row of item.rows) rows.push([
            item.statementId, item.kind, item.accountId, item.currency, item.statementAsOf, item.status,
            row.sourceRowId, row.transactionId, row.instrumentId, row.statementQuantity, row.ledgerQuantity,
            row.difference, row.status, row.reason
        ]);
    }
    return rows.map((row) => row.map((value) => {
        const text = String(value ?? '');
        const safe = /^[\s]*[=+\-@]/u.test(text) ? "'" + text : text;
        return quote(safe);
    }).join(',')).join('\r\n') + '\r\n';
}
