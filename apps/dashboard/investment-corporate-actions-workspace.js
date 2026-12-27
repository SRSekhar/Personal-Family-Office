/**
 * Corporate-action evidence workspace (Mission 9, C1): dashboard UI
 * for stored corporate-action evidence.
 *
 * Evidence is stored as a record array under
 * `pfo-os.investment-corporate-actions.v1` (Mission 9 v16 contract:
 * the payload stores record arrays, exactly like the other
 * collections). A record unifies the backtesting evidence contract
 * with a stored validation status and an append-only audit history:
 * it starts `pending`, is confirmed (or marked ambiguous/invalid)
 * by a named reviewer, and is never rewritten — a correction is a
 * new record with the same `eventId` and a later `recordedAt`.
 *
 * Applying evidence never rewrites the ledger: the preview below
 * shows the before/after positions the resolved, valid, applicable
 * actions (split, dividend, bonus) would produce, and runs the
 * action-site representability guards (whole shares, whole paise,
 * 1e-6 tolerance) before the mirror applies anything. A bonus
 * factor is additional shares per 1 held (1 for a 1:1 bonus),
 * applied as a zero-cost lot (owner-confirmed rule, ruling 2A,
 * 2026-12-19): the original lots keep their cost basis and total
 * cost basis is unchanged; fractional entitlements are refused. A valid symbol-change
 * is shown as identity continuity applied — holdings stay keyed
 * by instrument, so nothing is renamed or moved — never as an
 * unapplied warning; rights, merger, spin-off and delisting keep
 * the unapplied review behaviour. A refused action is reported
 * with its residual; nothing is rounded. The authoritative
 * application is the analytics engine on the server
 * (`previewCorporateActions`); this preview works on the
 * browser's own ledger.
 *
 * Private-workspace only, following the pending-review workspace
 * pattern: controls are disabled in demo mode, saves roll back on
 * failure, and every change re-renders on `pfo:workspace-updated`.
 */
import {
    checkDividendCredit,
    checkSplitRepresentability,
    corporateActionApplicationState,
    corporateActionEvidenceLabel,
    createStoredCorporateAction,
    dividendDoubleCountWarnings,
    openLotsForInstrument,
    partitionStoredCorporateActionsForPortfolio,
    resolveCorporateActionEvents,
    transitionStoredCorporateAction,
    unappliedCorporateActionListWarnings,
    validateInvestmentCorporateActions,
    validateStoredCorporateActionSet,
} from './investment-corporate-actions.js';
import { validateInvestmentLedgerCollections } from './investment-ledger.js';
import { analyzeInvestmentPortfolio } from './investment-portfolio.js';
import { announceWorkspaceUpdated, onWorkspaceUpdated, sharedWorkspaceSnapshot } from './workspace-snapshot.js';
import { createCollectionGuard } from './storage.js';
// Wave N1 cross-tab guard (see storage.js): baseline at
// load/render/fresh-read, refuse whole-collection saves
// over a divergence since that sync point.
const collectionGuard = createCollectionGuard(() => localStorage);

const STORAGE_KEY = 'pfo-os.investment-corporate-actions.v1';
const LEDGER_KEYS = {
    investmentAccounts: 'pfo-os.investment-accounts.v1',
    investmentInstruments: 'pfo-os.investment-instruments.v1',
    investmentTransactions: 'pfo-os.investment-transactions.v1',
    investmentValuations: 'pfo-os.investment-valuations.v1',
};
const $ = (selector) => document.querySelector(selector);

function privateWorkspace() {
    return $('#workspace-label')?.textContent.includes('PRIVATE') === true;
}

function readStoredRecords() {
    collectionGuard.note(STORAGE_KEY);
    return validateInvestmentCorporateActions({
        investmentCorporateActions: sharedWorkspaceSnapshot().read(STORAGE_KEY, []),
    }).investmentCorporateActions;
}

function readStoredRaw() {
    return localStorage.getItem(STORAGE_KEY);
}

function saveStoredRecords(records) {
    const validated = validateInvestmentCorporateActions({
        investmentCorporateActions: records,
    });
    const previous = readStoredRaw();
    try {
        collectionGuard.write(STORAGE_KEY, JSON.stringify(validated.investmentCorporateActions), 'Investment corporate actions');
    } catch (error) {
        try {
            if (previous === null) localStorage.removeItem(STORAGE_KEY);
            else localStorage.setItem(STORAGE_KEY, previous);
        } catch {
            throw new Error(
                'Corporate-action evidence save failed and browser-storage rollback was incomplete. Stop editing and recover the workspace.',
                { cause: error },
            );
        }
        throw error;
    }
}

function readLedgerCollections() {
    const input = {};
    for (const [name, key] of Object.entries(LEDGER_KEYS)) {
        input[name] = sharedWorkspaceSnapshot().read(key, []);
    }
    return validateInvestmentLedgerCollections(input);
}

function download(filename, text, type) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function showError(message) {
    $('#investment-corporate-actions-error').textContent = message;
    $('#investment-corporate-actions-error').hidden = false;
}

function formatMoney(amount, currency) {
    return new Intl.NumberFormat('en-IN', {
        style: 'currency',
        currency,
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    }).format(amount);
}

function recordDetail(record) {
    if (record.type === 'split') return `× ${String(record.factor)}`;
    if (record.type === 'bonus') {
        return `+${String(record.factor)} additional share(s) per 1 held (zero-cost lot)`;
    }
    if (record.type === 'dividend') {
        return `${formatMoney(record.amountPerShareMinorUnits / 100, 'INR')} / share`;
    }
    if (record.type === 'symbol-change') {
        return `${record.previousSymbol} → ${record.newSymbol}`;
    }
    if (record.type === 'rights') {
        return record.exercisedQuantity === undefined
            ? 'Rights — incomplete exercise evidence, unapplied'
            : `Rights: exercised ${String(record.exercisedQuantity)} @ ${formatMoney(record.subscriptionPriceMinorUnits / 100, 'INR')}`
                + (record.renouncedQuantity ? `, renounced ${String(record.renouncedQuantity)}` : '');
    }
    return '—';
}

function applicationLabel(record) {
    const state = corporateActionApplicationState(record);
    if (state === 'applicable') return 'Applied';
    if (state === 'identity-continuity') {
        return 'Applied — identity continuity (holdings keyed by instrument)';
    }
    if (state === 'unapplied-unmodelled') return record.type === 'rights' ? 'Unapplied — incomplete rights evidence' : 'Unapplied — not modelled';
    return `Not applied — ${record.validationStatus}`;
}

function renderRecords(records) {
    const body = $('#investment-corporate-actions-rows');
    body.replaceChildren();
    if (records.length === 0) {
        const row = document.createElement('tr');
        const cell = document.createElement('td');
        cell.colSpan = 10;
        cell.textContent = 'No corporate-action evidence has been recorded yet.';
        row.append(cell);
        body.append(row);
        return;
    }
    const reviewer = () => $('#investment-corporate-actions-reviewer')?.value.trim() ?? '';
    const reason = () => $('#investment-corporate-actions-reason')?.value.trim() ?? '';
    for (const record of records) {
        const row = document.createElement('tr');
        for (const value of [
            record.eventId,
            record.instrumentId,
            record.type,
            record.effectiveAt.slice(0, 10),
            recordDetail(record),
            record.validationStatus,
            corporateActionEvidenceLabel(record),
            applicationLabel(record),
            record.history[record.history.length - 1]?.note ?? '',
        ]) {
            const cell = document.createElement('td');
            cell.textContent = value;
            row.append(cell);
        }
        const actions = document.createElement('td');
        const transitions = [];
        if (record.validationStatus === 'pending' || record.validationStatus === 'ambiguous') {
            transitions.push(['Confirm', 'valid', false]);
        }
        if (record.validationStatus === 'pending' || record.validationStatus === 'valid') {
            transitions.push(['Mark ambiguous', 'ambiguous', true]);
        }
        if (record.validationStatus !== 'invalid') {
            transitions.push(['Mark invalid', 'invalid', true]);
        }
        if (transitions.length === 0) {
            actions.textContent = '—';
        }
        for (const [label, to, needsReason] of transitions) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'button button-secondary button-small';
            button.textContent = label;
            button.addEventListener('click', () => {
                try {
                    if (reviewer() === '') {
                        showError(
                            'Enter your name in “Reviewed by” before confirming, marking ambiguous or marking invalid.',
                        );
                        return;
                    }
                    if (needsReason && reason() === '') {
                        showError(`Enter a reason in “Reason” before ${label.toLowerCase()}.`);
                        return;
                    }
                    const updated = transitionStoredCorporateAction(record, {
                        to,
                        by: reviewer(),
                        ...(needsReason ? { note: reason() } : {}),
                        at: new Date().toISOString(),
                    });
                    const stored = readStoredRecords();
                    saveStoredRecords(
                        stored.map((entry) => (entry.id === record.id ? updated : entry)),
                    );
                    announceWorkspaceUpdated(window, [STORAGE_KEY]);
                    $('#investment-corporate-actions-status').textContent =
                        `Evidence "${record.id}" is now ${updated.validationStatus}. No ledger record was changed.`;
                } catch (error) {
                    showError(error instanceof Error ? error.message : 'The review failed.');
                }
            });
            actions.append(button);
        }
        row.append(actions);
        body.append(row);
    }
}

function renderPreview() {
    const results = $('#investment-corporate-actions-preview-results');
    results.replaceChildren();
    const asOfValue = $('#investment-corporate-actions-preview-as-of').value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(asOfValue)) {
        showError('Select a valid preview as-of date.');
        return;
    }
    try {
        const asOf = new Date(`${asOfValue}T23:59:59.999Z`);
        const records = readStoredRecords();
        const ledger = readLedgerCollections();
        const knownInstrumentIds = ledger.investmentInstruments.map((item) => item.id);
        const setReport = validateStoredCorporateActionSet(records, {
            knownInstrumentIds,
            asOf: asOf.toISOString(),
        });
        const summary = document.createElement('p');
        summary.className = 'form-note';
        summary.textContent = setReport.summary;
        results.append(summary);
        for (const defect of setReport.defects) {
            const line = document.createElement('p');
            line.className = 'form-note';
            line.textContent = `[${defect.severity}] ${defect.code}: ${defect.message}`;
            results.append(line);
        }
        const { unapplied, symbolChanges } =
            partitionStoredCorporateActionsForPortfolio(records, asOf);
        for (const line of unappliedCorporateActionListWarnings(unapplied)) {
            const warning = document.createElement('p');
            warning.className = 'form-note';
            warning.textContent = line;
            results.append(warning);
        }
        for (const change of symbolChanges) {
            const line = document.createElement('p');
            line.className = 'form-note';
            line.textContent =
                `Symbol change applied as identity continuity: ${change.previousSymbol} → ${change.newSymbol} `
                + `event "${change.eventId}" for instrument "${change.instrumentId}", `
                + `effective ${change.effectiveAt.slice(0, 10)}. Holdings remain keyed by `
                + 'instrument, so no position is renamed or moved.';
            results.append(line);
        }
        const resolved = resolveCorporateActionEvents(records, {
            asOf: asOf.toISOString(),
        });
        const applicable = [...resolved.values()].filter(
            (record) => corporateActionApplicationState(record) === 'applicable',
        );
        if (applicable.length === 0) {
            const line = document.createElement('p');
            line.className = 'form-note';
            line.textContent =
                'No valid, applicable evidence resolves at this as-of date: pending, ambiguous, invalid and unmodelled records are never applied.';
            results.append(line);
            return;
        }
        const before = analyzeInvestmentPortfolio({
            accounts: ledger.investmentAccounts,
            instruments: ledger.investmentInstruments,
            transactions: ledger.investmentTransactions,
            valuations: ledger.investmentValuations,
            asOfDate: asOf,
        });
        for (const record of applicable) {
            const heading = document.createElement('h4');
            const headingKind = record.type === 'split'
                ? 'Split'
                : record.type === 'bonus'
                    ? 'Bonus'
                    : record.type === 'rights'
                        ? 'Rights'
                        : 'Dividend';
            heading.textContent = `${headingKind} ${record.eventId} — ${record.instrumentId}`;
            results.append(heading);
            const positions = before.filter(
                (position) => position.instrumentId === record.instrumentId,
            );
            if (positions.length === 0) {
                const line = document.createElement('p');
                line.className = 'form-note';
                line.textContent = 'No open position in this instrument at the as-of date; the action is a no-op.';
                results.append(line);
                continue;
            }
            if (record.type === 'split') {
                const lots = openLotsForInstrument(
                    ledger.investmentTransactions,
                    record.instrumentId,
                    asOf,
                );
                const guard = checkSplitRepresentability(lots, record.factor);
                if (!guard.ok) {
                    const line = document.createElement('p');
                    line.className = 'form-note';
                    line.textContent =
                        `Refused: ${guard.refusals.join('; ')}. The split is not applied; the residual settlement policy is undecided, so the action fails closed.`;
                    results.append(line);
                    continue;
                }
                const after = analyzeInvestmentPortfolio({
                    accounts: ledger.investmentAccounts,
                    instruments: ledger.investmentInstruments,
                    transactions: ledger.investmentTransactions,
                    valuations: ledger.investmentValuations,
                    asOfDate: asOf,
                    corporateActions: [{
                        instrumentId: record.instrumentId,
                        kind: 'split',
                        ratio: record.factor,
                        // The mirror validates action dates as canonical
                        // ISO strings; Date instances are refused.
                        date: record.effectiveAt,
                        recordedAt: record.recordedAt,
                    }],
                });
                for (const position of positions) {
                    const afterPosition = after.find(
                        (entry) => entry.accountId === position.accountId
                            && entry.instrumentId === position.instrumentId,
                    );
                    const line = document.createElement('p');
                    line.className = 'form-note';
                    line.textContent =
                        `${position.accountName}: ${String(position.quantity)} shares, cost basis ${formatMoney(position.costBasis, position.currency)}`
                        + ` → ${String(afterPosition?.quantity ?? 0)} shares, cost basis ${formatMoney(afterPosition?.costBasis ?? 0, position.currency)}.`
                        + ' Cost basis is preserved exactly; no ledger transaction was changed.';
                    results.append(line);
                }
            } else if (record.type === 'bonus') {
                let after = null;
                try {
                    after = analyzeInvestmentPortfolio({
                        accounts: ledger.investmentAccounts,
                        instruments: ledger.investmentInstruments,
                        transactions: ledger.investmentTransactions,
                        valuations: ledger.investmentValuations,
                        asOfDate: asOf,
                        corporateActions: [{
                            instrumentId: record.instrumentId,
                            kind: 'bonus',
                            ratio: record.factor,
                            // The mirror validates action dates as
                            // canonical ISO strings; Date instances
                            // are refused.
                            date: record.effectiveAt,
                            recordedAt: record.recordedAt,
                        }],
                    });
                } catch (error) {
                    const line = document.createElement('p');
                    line.className = 'form-note';
                    line.textContent =
                        `Refused: ${error instanceof Error ? error.message : 'the bonus could not be applied.'} `
                        + 'The bonus is not applied; nothing is rounded.';
                    results.append(line);
                }
                if (after !== null) {
                    for (const position of positions) {
                        const afterPosition = after.find(
                            (entry) => entry.accountId === position.accountId
                                && entry.instrumentId === position.instrumentId,
                        );
                        const line = document.createElement('p');
                        line.className = 'form-note';
                        line.textContent =
                            `${position.accountName}: ${String(position.quantity)} shares, cost basis ${formatMoney(position.costBasis, position.currency)}`
                            + ` → ${String(afterPosition?.quantity ?? 0)} shares, cost basis ${formatMoney(afterPosition?.costBasis ?? 0, position.currency)}.`
                            + ' Bonus shares are a zero-cost lot (owner-confirmed rule 2A): the original lots keep their cost basis,'
                            + ' so total cost basis is unchanged and average cost per share falls.'
                            + ' No ledger transaction was changed.';
                        results.append(line);
                    }
                }
            } else if (record.type === 'rights') {
                try {
                    const after = analyzeInvestmentPortfolio({
                        accounts: ledger.investmentAccounts,
                        instruments: ledger.investmentInstruments,
                        transactions: ledger.investmentTransactions,
                        valuations: ledger.investmentValuations,
                        asOfDate: asOf,
                        corporateActions: [{
                            instrumentId: record.instrumentId,
                            kind: 'rights',
                            ratio: record.factor,
                            accountId: record.rightsAccountId,
                            exercisedQuantity: record.exercisedQuantity,
                            subscriptionPriceMinorUnits: record.subscriptionPriceMinorUnits,
                            ...(record.renouncedQuantity === undefined ? {} : {
                                renouncedQuantity: record.renouncedQuantity,
                                renouncedProceedsMinorUnits: record.renouncedProceedsMinorUnits,
                            }),
                            recordDate: record.effectiveAt,
                            date: record.allotmentAt,
                            recordedAt: record.recordedAt,
                        }],
                    });
                    for (const position of positions) {
                        const afterPosition = after.find(
                            (entry) => entry.accountId === position.accountId
                                && entry.instrumentId === position.instrumentId,
                        );
                        const line = document.createElement('p');
                        line.className = 'form-note';
                        line.textContent =
                            `${position.accountName}: ${String(position.quantity)} shares, cost basis ${formatMoney(position.costBasis, position.currency)}`
                            + ` → ${String(afterPosition?.quantity ?? 0)} shares, cost basis ${formatMoney(afterPosition?.costBasis ?? 0, position.currency)}.`
                            + ' Exercised rights are a subscription-cost lot; lapsed entitlement carries no invented value.'
                            + ' No ledger transaction was changed.';
                        results.append(line);
                    }
                } catch (error) {
                    const line = document.createElement('p');
                    line.className = 'form-note';
                    line.textContent =
                        `Refused: ${error instanceof Error ? error.message : 'the rights issue could not be applied.'} `
                        + 'Nothing is rounded or invented.';
                    results.append(line);
                }
            } else {
                for (const position of positions) {
                    const credit = checkDividendCredit(
                        position.quantity,
                        record.amountPerShareMinorUnits,
                    );
                    const line = document.createElement('p');
                    line.className = 'form-note';
                    if (!credit.ok) {
                        line.textContent =
                            `${position.accountName}: refused — dividend credit for ${String(position.quantity)} shares is not a whole number of paise (residual ${String(credit.residualPaise)} paise). Nothing is credited.`;
                    } else {
                        line.textContent =
                            `${position.accountName}: ${String(position.quantity)} shares → dividend income ${formatMoney(credit.creditPaise / 100, position.currency)}`
                            + ` (was ${formatMoney(position.dividendIncome, position.currency)}). No ledger transaction was changed.`;
                    }
                    results.append(line);
                }
            }
        }
        const note = document.createElement('p');
        note.className = 'form-note';
        note.textContent =
            'Note: the portfolio mirror enforces the same representability guards, so a preview refusal is authoritative over the portfolio view and the snapshot — a refused action is never applied there either.';
        results.append(note);
        const { actions: previewActions, unapplied: previewUnapplied } =
            partitionStoredCorporateActionsForPortfolio(records, asOf);
        // A refused applicable action (non-representable split or
        // dividend) is already reported per record above; the
        // double-count check needs a successful projection, so it
        // is skipped — not faked — when the projection refuses.
        let projected = [];
        try {
            projected = analyzeInvestmentPortfolio({
                accounts: ledger.investmentAccounts,
                instruments: ledger.investmentInstruments,
                transactions: ledger.investmentTransactions,
                valuations: ledger.investmentValuations,
                asOfDate: asOf,
                corporateActions: previewActions,
                unappliedCorporateActions: previewUnapplied,
            });
        } catch {
            projected = [];
        }
        for (const line of dividendDoubleCountWarnings(projected)) {
            const warning = document.createElement('p');
            warning.className = 'form-note';
            warning.textContent = line;
            results.append(warning);
        }
    } catch (error) {
        showError(error instanceof Error ? error.message : 'The preview failed.');
    }
}

function render() {
    const panel = $('#investment-corporate-actions');
    if (!panel) return;
    const enabled = privateWorkspace();
    $('#investment-corporate-actions-demo-note').hidden = enabled;
    panel.querySelectorAll('input, textarea, select, button').forEach((control) => {
        control.disabled = !enabled;
    });
    if (!enabled) {
        $('#investment-corporate-actions-error').hidden = true;
        $('#investment-corporate-actions-summary').textContent = '';
        renderRecords([]);
        return;
    }
    try {
        const records = readStoredRecords();
        const counts = { pending: 0, valid: 0, ambiguous: 0, invalid: 0 };
        for (const record of records) counts[record.validationStatus] += 1;
        $('#investment-corporate-actions-summary').textContent =
            records.length === 0
                ? 'No corporate-action evidence is stored in this workspace yet.'
                : `${String(records.length)} evidence record(s): ${String(counts.pending)} pending · ${String(counts.valid)} valid · ${String(counts.ambiguous)} ambiguous · ${String(counts.invalid)} invalid`;
        // Instrument picker for the manual form.
        const ledger = readLedgerCollections();
        const select = $('#investment-corporate-actions-instrument');
        const current = select.value;
        select.replaceChildren();
        for (const instrument of ledger.investmentInstruments) {
            const option = document.createElement('option');
            option.value = instrument.id;
            option.textContent = `${instrument.name} (${instrument.id})`;
            select.append(option);
        }
        if ([...select.options].some((option) => option.value === current)) {
            select.value = current;
        }
        renderRecords(records);
        $('#investment-corporate-actions-error').hidden = true;
    } catch (error) {
        $('#investment-corporate-actions-error').textContent =
            'The stored corporate-action evidence failed validation: ' +
            (error instanceof Error
                ? error.message
                : 'Stored corporate-action evidence could not be validated.') +
            ' Nothing was changed or deleted. Restore the evidence from a backup; the stored text can still be downloaded below for recovery.';
        $('#investment-corporate-actions-error').hidden = false;
        $('#investment-corporate-actions-summary').textContent = '';
        renderRecords([]);
    }
    // An empty stored array (written by workspace hydration) is no
    // evidence: both downloads stay disabled. Non-empty or invalid
    // stored text keeps the raw download available for recovery.
    const raw = readStoredRaw();
    let hasStored = raw !== null;
    if (hasStored) {
        try {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed) && parsed.length === 0) hasStored = false;
        } catch { /* invalid stored text: keep raw download for recovery */ }
    }
    $('#investment-corporate-actions-export-json').disabled = !enabled || !hasStored;
    $('#investment-corporate-actions-download-raw').disabled = !enabled || !hasStored;
}

const STALE_NOTE_REPLACEMENTS = [
    [
        'Stored evidence for splits and dividends',
        'Stored evidence for splits, dividends and bonuses',
    ],
    [
        'Bonus is projection-only and is not a stored type.',
        'A bonus factor is additional shares per 1 held (1 for a 1:1 bonus), applied as a zero-cost lot (owner-confirmed rule 2A): the original lots keep their cost basis and total cost basis is unchanged. A symbol change is applied as identity continuity — holdings stay keyed by instrument, so nothing is renamed or moved.',
    ],
    [
        'Only splits and dividends are applied to holdings: rights, merger, spin-off, delisting and symbol-change records are kept as reviewed evidence and shown as explicitly unapplied on the affected position — their economics and identity treatment are owner decisions, so nothing is invented. Bonus issues cannot be recorded yet (projection-only) until the owner adds the type.',
        'Splits, dividends and bonuses are applied to holdings. A bonus factor is additional shares per 1 held (e.g. 1 for a 1:1 bonus), applied as a zero-cost lot (owner-confirmed rule 2A): the original lots keep their cost basis and total cost basis is unchanged. A symbol change is applied as identity continuity — holdings stay keyed by instrument, so nothing is renamed or moved. Rights apply only with complete exercise evidence (entitlement, subscription price, account, exercised quantity, payment, allotment date); incomplete rights, merger, spin-off and delisting records are shown as explicitly unapplied — nothing is invented.',
    ],
];

function initialize() {
    const panel = $('#investment-corporate-actions');
    if (!panel) return;
    // The static panel text predates stored bonus / identity
    // continuity; replace the stale notes in place (idempotent —
    // once the static text is updated these no longer match).
    for (const note of panel.querySelectorAll('.form-note')) {
        for (const [stale, current] of STALE_NOTE_REPLACEMENTS) {
            if (note.textContent.includes(stale)) {
                note.textContent = note.textContent.replace(stale, current);
            }
        }
    }
    const typeSelect = $('#investment-corporate-actions-type');
    if (![...typeSelect.options].some((option) => option.value === 'bonus')) {
        const bonusOption = document.createElement('option');
        bonusOption.value = 'bonus';
        bonusOption.textContent = 'Bonus';
        const dividendOption = [...typeSelect.options]
            .find((option) => option.value === 'dividend');
        if (dividendOption === undefined) typeSelect.append(bonusOption);
        else dividendOption.after(bonusOption);
    }
    const addForm = $('#investment-corporate-actions-add-form');
    if (addForm && !$('#investment-corporate-actions-bonus-note')) {
        const bonusNote = document.createElement('p');
        bonusNote.className = 'form-note';
        bonusNote.id = 'investment-corporate-actions-bonus-note';
        bonusNote.textContent =
            'Bonus basis (owner-confirmed rule 2A): bonus shares are added as a zero-cost lot. '
            + 'The factor is additional shares per 1 held (e.g. 1 for a 1:1 bonus); '
            + 'the original lots keep their cost basis, so total cost basis is '
            + 'unchanged and average cost per share falls.';
        const buttonRow = addForm.querySelector('.button-row');
        if (buttonRow === null) addForm.append(bonusNote);
        else buttonRow.before(bonusNote);
    }
    const syncNumericFields = () => {
        const factorInput = $('#investment-corporate-actions-factor');
        factorInput.disabled = typeSelect.value !== 'split' && typeSelect.value !== 'bonus' && typeSelect.value !== 'rights';
        const factorLabel = factorInput.closest('label');
        if (factorLabel !== null && factorLabel.firstChild !== null) {
            factorLabel.firstChild.textContent = typeSelect.value === 'bonus'
                ? 'Bonus factor (additional shares per 1 held; e.g. 1 for a 1:1 bonus)'
                : typeSelect.value === 'rights'
                    ? 'Rights entitlement (shares per 1 held; e.g. 0.5 for 1-for-2)'
                    : 'Split factor (splits only; new shares per 1 held)';
        }
        factorInput.placeholder = typeSelect.value === 'bonus'
            ? 'e.g. 1 for a 1:1 bonus (one additional share per share held)'
            : 'e.g. 2 for a 2-for-1 split';
        $('#investment-corporate-actions-amount').disabled = typeSelect.value !== 'dividend';
        const isSymbolChange = typeSelect.value === 'symbol-change';
        $('#investment-corporate-actions-previous-symbol').disabled = !isSymbolChange;
        $('#investment-corporate-actions-new-symbol').disabled = !isSymbolChange;
    };
    typeSelect.addEventListener('change', syncNumericFields);
    syncNumericFields();
    $('#investment-corporate-actions-file').addEventListener('change', async (event) => {
        const file = event.currentTarget.files?.[0];
        if (!file) return;
        if (file.size > 10 * 1024 * 1024) {
            showError('Corporate-action evidence JSON exceeds the 10 MiB import limit.');
            return;
        }
        try {
            $('#investment-corporate-actions-json').value = await file.text();
        } catch {
            showError('The selected corporate-action evidence file could not be read.');
        }
    });
    $('#investment-corporate-actions-import-form').addEventListener('submit', (event) => {
        event.preventDefault();
        try {
            if (!privateWorkspace()) {
                throw new Error(
                    'Corporate-action evidence is available only in the local private workspace.',
                );
            }
            const parsed = JSON.parse($('#investment-corporate-actions-json').value);
            const incoming = validateInvestmentCorporateActions(
                Array.isArray(parsed) ? { investmentCorporateActions: parsed } : parsed,
            ).investmentCorporateActions;
            const stored = readStoredRecords();
            const known = new Set(stored.map((record) => record.id));
            const fresh = incoming.filter((record) => !known.has(record.id));
            // Saving validates the whole collection, so identical
            // evidence re-imported under a new id is refused here
            // instead of being stored twice.
            saveStoredRecords([...stored, ...fresh]);
            const added = fresh.length;
            $('#investment-corporate-actions-json').value = '';
            $('#investment-corporate-actions-file').value = '';
            announceWorkspaceUpdated(window, [STORAGE_KEY]);
            $('#investment-corporate-actions-status').textContent =
                added === 0
                    ? 'Every record in the pasted evidence is already stored; nothing new was recorded.'
                    : `${String(added)} new corporate-action evidence record(s) recorded. No ledger record was changed.`;
        } catch (error) {
            showError(
                error instanceof Error ? error.message : 'Corporate-action evidence import failed.',
            );
        }
    });
    $('#investment-corporate-actions-add-form').addEventListener('submit', (event) => {
        event.preventDefault();
        try {
            if (!privateWorkspace()) {
                throw new Error(
                    'Corporate-action evidence is available only in the local private workspace.',
                );
            }
            const createdBy = $('#investment-corporate-actions-created-by').value.trim();
            if (createdBy === '') {
                throw new Error('Enter your name in “Recorded by” before adding evidence.');
            }
            const type = typeSelect.value;
            const id = $('#investment-corporate-actions-id').value.trim()
                || `evidence-${crypto.randomUUID()}`;
            const eventId = $('#investment-corporate-actions-event').value.trim()
                || `event-${crypto.randomUUID()}`;
            const now = new Date().toISOString();
            const record = createStoredCorporateAction({
                id,
                eventId,
                instrumentId: $('#investment-corporate-actions-instrument').value,
                type,
                effectiveAt: new Date(
                    `${$('#investment-corporate-actions-effective').value}T00:00:00.000Z`,
                ).toISOString(),
                availableAt: new Date(
                    `${$('#investment-corporate-actions-available').value}T00:00:00.000Z`,
                ).toISOString(),
                recordedAt: now,
                sourceKind: $('#investment-corporate-actions-source-kind').value,
                sourceEvidenceId: $('#investment-corporate-actions-source-evidence').value.trim(),
                ...(type === 'split' || type === 'bonus' || type === 'rights'
                    ? { factor: Number($('#investment-corporate-actions-factor').value) }
                    : {}),
                ...(type === 'rights'
                    ? {
                          subscriptionPriceMinorUnits: Number($('#investment-corporate-actions-rights-price').value),
                          rightsAccountId: $('#investment-corporate-actions-rights-account').value.trim(),
                          exercisedQuantity: Number($('#investment-corporate-actions-rights-exercised').value),
                          paymentMinorUnits: Number($('#investment-corporate-actions-rights-payment').value),
                          allotmentAt: new Date(
                              `${$('#investment-corporate-actions-rights-allotment').value}T00:00:00.000Z`,
                          ).toISOString(),
                          ...($('#investment-corporate-actions-rights-renounced').value === ''
                              ? {}
                              : {
                                    renouncedQuantity: Number($('#investment-corporate-actions-rights-renounced').value),
                                    renouncedProceedsMinorUnits: Number($('#investment-corporate-actions-rights-proceeds').value),
                                }),
                      }
                    : {}),
                ...(type === 'dividend'
                    ? {
                          amountPerShareMinorUnits: Number(
                              $('#investment-corporate-actions-amount').value,
                          ),
                      }
                    : {}),
                ...(type === 'symbol-change'
                    ? {
                          previousSymbol:
                              $('#investment-corporate-actions-previous-symbol').value.trim(),
                          newSymbol:
                              $('#investment-corporate-actions-new-symbol').value.trim(),
                      }
                    : {}),
                by: createdBy,
            });
            const stored = readStoredRecords();
            // Saving validates the whole collection, so a duplicate id
            // or identical evidence is refused here instead of stored.
            saveStoredRecords([...stored, record]);
            announceWorkspaceUpdated(window, [STORAGE_KEY]);
            $('#investment-corporate-actions-status').textContent =
                `Evidence "${record.id}" recorded for event "${record.eventId}" and awaiting review. No ledger record was changed.`;
        } catch (error) {
            showError(
                error instanceof Error ? error.message : 'Corporate-action evidence could not be recorded.',
            );
        }
    });
    $('#investment-corporate-actions-preview').addEventListener('click', () => {
        if (!privateWorkspace()) return;
        renderPreview();
    });
    $('#investment-corporate-actions-export-json').addEventListener('click', () => {
        try {
            if (!privateWorkspace()) return;
            const records = readStoredRecords();
            download(
                'pfo-investment-corporate-actions.json',
                JSON.stringify(records, null, 2) + '\n',
                'application/json;charset=utf-8',
            );
        } catch (error) {
            showError(
                error instanceof Error ? error.message : 'The corporate-action export failed.',
            );
        }
    });
    $('#investment-corporate-actions-download-raw').addEventListener('click', () => {
        if (!privateWorkspace()) return;
        const raw = readStoredRaw();
        if (raw === null) return;
        download(
            'pfo-investment-corporate-actions.raw.json',
            raw,
            'application/json;charset=utf-8',
        );
    });
    onWorkspaceUpdated([...Object.values(LEDGER_KEYS), STORAGE_KEY], render);
    render();
}
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initialize, { once: true });
} else initialize();
