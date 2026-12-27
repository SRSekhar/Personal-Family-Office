import { validateInvestmentLedgerCollections } from './investment-ledger.js';
import { buildInvestmentCashAccountTrace, reconcileInvestmentCashAccount, validateInvestmentCashCollections } from './investment-cash-ledger.js';
import { CASH_RENDER_LIMITS, cashCheckpointWindow, cashRenderWindow, cashWindowDisclosure } from './investment-cash-render-window.js';
import { correctionCandidates, correctionMovementLabel, correctionPickerDisclosure, filterCorrectionCandidates, resolveCorrectionTarget } from './investment-cash-correction-picker.js';
import { announceWorkspaceUpdated, onWorkspaceUpdated, sharedWorkspaceSnapshot } from './workspace-snapshot.js';
import { createCollectionGuard } from './storage.js';
// Wave N1 cross-tab guard (see storage.js): baseline at
// load/render/fresh-read, refuse whole-collection saves
// over a divergence since that sync point.
const collectionGuard = createCollectionGuard(() => localStorage);

const ledgerKeys = {
    investmentAccounts: 'pfo-os.investment-accounts.v1',
    investmentInstruments: 'pfo-os.investment-instruments.v1',
    investmentTransactions: 'pfo-os.investment-transactions.v1',
    investmentValuations: 'pfo-os.investment-valuations.v1'
};
const cashKeys = {
    investmentCashAccounts: 'pfo-os.investment-cash-accounts.v1',
    investmentCashMovements: 'pfo-os.investment-cash-movements.v1',
    investmentCashTransfers: 'pfo-os.investment-cash-transfers.v1',
    investmentCashStatements: 'pfo-os.investment-cash-statements.v1'
};
const movementTypes = ['OpeningBalance', 'ExternalContribution', 'ExternalWithdrawal', 'Correction'];
const $ = (selector) => document.querySelector(selector);
const escape = (value) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const money = (value, currency) => new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: 2 }).format(value);
const timestamp = (date) => new Date(date + 'T00:00:00.000Z').toISOString();

function readCollections(keys) {
    const result = {};
    for (const [name, key] of Object.entries(keys)) {
        collectionGuard.note(key);
        const value = sharedWorkspaceSnapshot().read(key, []);
        if (!Array.isArray(value)) throw new Error('Saved ' + name + ' data is not a collection.');
        result[name] = value;
    }
    return result;
}
function readData() {
    const ledger = validateInvestmentLedgerCollections(readCollections(ledgerKeys));
    const cash = validateInvestmentCashCollections({ ...ledger, ...readCollections(cashKeys) });
    return { ledger, cash };
}
function persistCash(cashCollections) {
    const ledger = validateInvestmentLedgerCollections(readCollections(ledgerKeys));
    const validated = validateInvestmentCashCollections({ ...ledger, ...cashCollections });
    const previous = Object.values(cashKeys).map((key) => [key, localStorage.getItem(key)]);
    // Assert every cash collection before writing any.
    for (const key of Object.values(cashKeys)) collectionGuard.assertUnchanged(key, 'Investment cash ledger');
    try {
        for (const [name, key] of Object.entries(cashKeys)) collectionGuard.write(key, JSON.stringify(validated[name]), 'Investment cash ledger');
    } catch (error) {
        const restored = previous.map(([key, value]) => {
            try {
                if (value === null) localStorage.removeItem(key);
                else localStorage.setItem(key, value);
                collectionGuard.note(key, value);
                return true;
            } catch { return false; }
        }).every(Boolean);
        if (!restored) throw new Error('Cash-ledger save failed and browser-storage rollback was incomplete. Stop editing and export/recover the workspace.', { cause: error });
        throw new Error(error instanceof Error ? error.message : 'Cash-ledger data could not be saved. Previous values were restored.', { cause: error });
    }
    announceWorkspaceUpdated(window, Object.values(cashKeys));
}

function linkInvestmentTransaction(transactionId, cashAccountId) {
    const ledger = validateInvestmentLedgerCollections(readCollections(ledgerKeys));
    const cash = validateInvestmentCashCollections({ ...ledger, ...readCollections(cashKeys) });
    const target = ledger.investmentTransactions.find((item) => item.id === transactionId);
    const cashAccount = cash.investmentCashAccounts.find((item) => item.id === cashAccountId);
    if (!target || target.cashAccountId !== undefined) throw new Error('The investment transaction is missing or already linked.');
    if (!cashAccount || cashAccount.investmentAccountId !== target.accountId || cashAccount.currency !== target.cashAmount.currency) {
        throw new Error('Choose a cash account belonging to this investment account and currency.');
    }
    const cashAccountLinkedAt = new Date().toISOString();
    const updatedLedger = validateInvestmentLedgerCollections({
        ...ledger,
        investmentTransactions: ledger.investmentTransactions.map((item) =>
            item.id === transactionId ? { ...item, cashAccountId, cashAccountLinkedAt } : item)
    });
    validateInvestmentCashCollections({ ...updatedLedger, ...cash, investmentTransactions: updatedLedger.investmentTransactions });
    const key = ledgerKeys.investmentTransactions;
    const previous = localStorage.getItem(key);
    try {
        collectionGuard.write(key, JSON.stringify(updatedLedger.investmentTransactions), 'Investment transactions');
    } catch (error) {
        try {
            if (previous === null) localStorage.removeItem(key);
            else localStorage.setItem(key, previous);
        } catch {
            throw new Error('Settlement link save failed and browser-storage rollback was incomplete. Stop editing and export/recover the workspace.', { cause: error });
        }
        throw new Error(error instanceof Error ? error.message : 'Settlement link could not be saved; previous transaction data was restored.', { cause: error });
    }
    announceWorkspaceUpdated(window, [ledgerKeys.investmentTransactions]);
}
function options(items, label) {
    return '<option value="">Select…</option>' + items.map((item) =>
        '<option value="' + escape(item.id) + '">' + escape(label(item)) + '</option>').join('');
}
function setOptions(selector, items, label) {
    const select = $(selector);
    const previous = select.value;
    select.innerHTML = options(items, label);
    if (items.some((item) => item.id === previous)) select.value = previous;
}
// Append a render-cap disclosure row (textContent only, never
// markup) so a capped table states exactly how much it omits.
function appendDisclosureRow(tbody, colspan, disclosure) {
    if (!disclosure) return;
    const row = document.createElement('tr'), cell = document.createElement('td');
    cell.colSpan = colspan;
    cell.textContent = disclosure;
    row.append(cell);
    tbody.append(row);
}
// Correction-picker candidates for the currently rendered cash
// account, cached so each search keystroke filters in memory
// instead of re-reading and re-validating the whole ledger. The
// cache is refreshed by every full render (including workspace
// updates), cleared outside the private workspace and on read
// errors, and never trusted at submit: the movement form
// re-resolves the selected ID against freshly read data.
let correctionPickerCandidateList = [];
function correctionPickerPlaceholder() {
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = 'Select exact movement…';
    return placeholder;
}
function clearCorrectionPicker() {
    correctionPickerCandidateList = [];
    $('#investment-cash-correction-search').value = '';
    $('#investment-cash-correction-type-filter').value = '';
    $('#investment-cash-correction-from').value = '';
    $('#investment-cash-correction-to').value = '';
    $('#investment-cash-correction-target').replaceChildren();
    const summary = $('#investment-cash-correction-selected');
    summary.textContent = '';
    summary.hidden = true;
    const capNote = $('#investment-cash-correction-cap-note');
    capNote.textContent = '';
    capNote.hidden = true;
}
function renderCorrectionPicker() {
    const target = $('#investment-cash-correction-target');
    const previous = target.value;
    const summary = $('#investment-cash-correction-selected');
    const capNote = $('#investment-cash-correction-cap-note');
    let result;
    try {
        result = filterCorrectionCandidates(correctionPickerCandidateList, {
            query: $('#investment-cash-correction-search').value,
            type: $('#investment-cash-correction-type-filter').value,
            from: $('#investment-cash-correction-from').value,
            to: $('#investment-cash-correction-to').value,
            limit: CASH_RENDER_LIMITS.correctionOptions,
            selectedId: previous,
        });
    } catch (error) {
        // Invalid filters fail closed: no options, no selection.
        target.replaceChildren(correctionPickerPlaceholder());
        target.value = '';
        summary.textContent = '';
        summary.hidden = true;
        capNote.textContent = (error instanceof Error ? error.message : 'Correction search filters are invalid.')
            + ' No movement is selected.';
        capNote.hidden = false;
        return;
    }
    target.replaceChildren(correctionPickerPlaceholder());
    for (const item of result.options) {
        const option = document.createElement('option');
        option.value = item.id;
        option.title = item.id;
        option.textContent = (result.selectedPinned && item.id === result.selected.id ? 'Selected: ' : '')
            + correctionMovementLabel(item, money(item.amount.amount, item.amount.currency));
        target.append(option);
    }
    // Exact selection only: preserved when still correctable in
    // this account (pinned if filtered/capped out), otherwise
    // cleared; a lone match is never auto-selected.
    target.value = result.selected?.id ?? '';
    summary.textContent = result.selected
        ? 'Exact movement selected: '
            + correctionMovementLabel(result.selected, money(result.selected.amount.amount, result.selected.amount.currency))
        : '';
    summary.hidden = result.selected === null;
    capNote.textContent = correctionPickerDisclosure(result);
    capNote.hidden = false;
}
function privateWorkspace() {
    return $('#workspace-label')?.textContent.includes('PRIVATE') === true;
}
function render() {
    const panel = $('#investment-cash-ledger');
    if (!panel) return;
    const isPrivate = privateWorkspace();
    $('#investment-cash-demo-note').hidden = isPrivate;
    if (!isPrivate) {
        $('#investment-cash-error').hidden = true;
        panel.querySelectorAll('form input, form select, form button').forEach((control) => { control.disabled = true; });
        panel.querySelectorAll('form input').forEach((control) => { control.value = ''; });
        for (const selector of ['#investment-cash-owner', '#investment-cash-movement-account', '#investment-cash-statement-account',
            '#investment-cash-transfer-source', '#investment-cash-transfer-destination', '#investment-cash-correction-target']) {
            $(selector).replaceChildren();
        }
        for (const id of ['investment-cash-account-count', 'investment-cash-movement-count', 'investment-cash-transfer-count', 'investment-cash-statement-count']) {
            $('#' + id).textContent = '0';
        }
        for (const id of ['investment-cash-account-rows', 'investment-cash-trace', 'investment-cash-unlinked-transaction-rows', 'investment-cash-movement-rows', 'investment-cash-transfer-rows', 'investment-cash-statement-rows']) {
            $('#' + id).replaceChildren();
        }
        // Search text, filters, options and the exact-selection
        // summary are private-workspace data: clear them all.
        clearCorrectionPicker();
        return;
    }
    let data;
    try { data = readData(); }
    catch (error) {
        $('#investment-cash-error').textContent = error instanceof Error ? error.message : 'Cash-ledger data could not be read.';
        $('#investment-cash-error').hidden = false;
        $('#investment-cash-unlinked-transaction-rows').replaceChildren();
        // Fail closed on unreadable data: no stale correction
        // options or selection survive a failed read.
        clearCorrectionPicker();
        for (const selector of ['#investment-cash-correction-search', '#investment-cash-correction-type-filter',
            '#investment-cash-correction-from', '#investment-cash-correction-to',
            '#investment-cash-correction-clear-filters', '#investment-cash-correction-target']) {
            $(selector).disabled = true;
        }
        panel.querySelectorAll('form button, button[data-link-transaction]').forEach((button) => { button.disabled = true; });
        return;
    }
    const { ledger, cash } = data;
    $('#investment-cash-error').hidden = true;
    panel.querySelectorAll('form input, form select, form button').forEach((control) => { control.disabled = false; });
    $('#investment-cash-account-count').textContent = String(cash.investmentCashAccounts.length);
    $('#investment-cash-movement-count').textContent = String(cash.investmentCashMovements.length);
    $('#investment-cash-transfer-count').textContent = String(cash.investmentCashTransfers.length);
    $('#investment-cash-statement-count').textContent = String(cash.investmentCashStatements.length);

    const accountById = new Map(ledger.investmentAccounts.map((item) => [item.id, item]));
    const cashAccountLabel = (item) => item.name + ' · ' + item.currency;
    setOptions('#investment-cash-owner', ledger.investmentAccounts, (item) => item.name + ' · ' + item.institution + ' · ' + item.currency);
    setOptions('#investment-cash-movement-account', cash.investmentCashAccounts, cashAccountLabel);
    setOptions('#investment-cash-statement-account', cash.investmentCashAccounts, cashAccountLabel);
    setOptions('#investment-cash-transfer-source', cash.investmentCashAccounts, cashAccountLabel);
    setOptions('#investment-cash-transfer-destination', cash.investmentCashAccounts, cashAccountLabel);
    const correctionCashAccountId = $('#investment-cash-movement-account').value;
    // Searchable picker (Wave J2): every correctable movement in
    // this account is searched/filtered, including movements
    // older than the newest 500; only the rendered <option> count
    // stays capped, with searched/matching/omitted counts always
    // disclosed. A selection from another account is cleared by
    // the picker, never substituted.
    correctionPickerCandidateList = correctionCandidates(cash.investmentCashMovements, correctionCashAccountId);
    renderCorrectionPicker();

    const hasOwners = ledger.investmentAccounts.length > 0;
    const hasCashAccounts = cash.investmentCashAccounts.length > 0;
    $('#investment-cash-account-form').querySelector('button[type="submit"]').disabled = !isPrivate || !hasOwners;
    for (const selector of ['#investment-cash-movement-form', '#investment-cash-statement-form']) {
        $(selector).querySelector('button[type="submit"]').disabled = !isPrivate || !hasCashAccounts;
    }
    $('#investment-cash-transfer-form').querySelector('button[type="submit"]').disabled = !isPrivate || cash.investmentCashAccounts.length < 2;

    const statusRows = cash.investmentCashAccounts.map((item) => {
        const owner = accountById.get(item.investmentAccountId);
        const result = reconcileInvestmentCashAccount({ cashAccountId: item.id, ...cash, investmentTransactions: ledger.investmentTransactions });
        const detail = result.status === 'reconciled'
            ? money(result.expectedBalance.amount, item.currency)
            : result.status === 'difference'
                ? 'Difference ' + money(result.difference.amount, item.currency)
                : result.reason;
        return '<tr><td>' + escape(item.name) + '</td><td>' + escape(owner?.name ?? 'Unknown') + '</td><td>' + escape(item.currency)
            + '</td><td>' + escape(result.status) + '</td><td>' + escape(detail ?? 'Unavailable') + '</td></tr>';
    }).join('');
    $('#investment-cash-account-rows').innerHTML = statusRows;
    renderCashTrace(cash, ledger);
    // Oldest unlinked first, capped: each row carries a select and
    // a button, so an uncapped 100k-row render froze the panel.
    // Linking the visible rows reveals the next oldest on re-render.
    const unlinkedRows = ledger.investmentTransactions.filter((item) => item.type !== 'Transfer' && item.cashAccountId === undefined)
        .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    const unlinkedWindow = cashRenderWindow(unlinkedRows, CASH_RENDER_LIMITS.unlinkedTransactionRows, 'earliest');
    const unlinkedBody = $('#investment-cash-unlinked-transaction-rows');
    unlinkedBody.replaceChildren();
    if (!unlinkedRows.length) {
        const row = document.createElement('tr'), cell = document.createElement('td');
        cell.colSpan = 7; cell.textContent = 'All recorded investment transactions have explicit cash settlement links.';
        row.append(cell); unlinkedBody.append(row);
    } else {
        const instrumentById = new Map(ledger.investmentInstruments.map((item) => [item.id, item]));
        for (const transaction of unlinkedWindow.visible) {
            const owner = accountById.get(transaction.accountId), instrument = instrumentById.get(transaction.instrumentId);
            const row = document.createElement('tr'); row.dataset.transactionId = transaction.id;
            for (const value of [transaction.date.slice(0, 10), owner?.name ?? 'Unknown', instrument?.name ?? 'Unknown', transaction.type]) {
                const cell = document.createElement('td'); cell.textContent = value; row.append(cell);
            }
            const amountCell = document.createElement('td'); amountCell.className = 'align-right';
            amountCell.textContent = money(transaction.cashAmount.amount, transaction.cashAmount.currency); row.append(amountCell);
            const linkCell = document.createElement('td'), select = document.createElement('select');
            select.className = 'investment-cash-link-select'; select.setAttribute('aria-label', 'Settlement cash account for ' + transaction.id);
            const placeholder = document.createElement('option'); placeholder.value = ''; placeholder.textContent = 'Select cash account…'; select.append(placeholder);
            const candidates = cash.investmentCashAccounts.filter((item) =>
                item.investmentAccountId === transaction.accountId && item.currency === transaction.cashAmount.currency);
            for (const candidate of candidates) {
                const option = document.createElement('option'); option.value = candidate.id;
                option.textContent = candidate.name + ' · ' + candidate.currency; select.append(option);
            }
            linkCell.append(select); row.append(linkCell);
            const actionCell = document.createElement('td'), button = document.createElement('button');
            button.type = 'button'; button.className = 'button button-secondary button-small';
            button.textContent = 'Link'; button.dataset.linkTransaction = 'true'; button.disabled = !isPrivate || candidates.length === 0;
            actionCell.append(button); row.append(actionCell); unlinkedBody.append(row);
        }
        appendDisclosureRow(unlinkedBody, 7, cashWindowDisclosure(unlinkedWindow,
            'unlinked transactions', 'later',
            'Link the visible oldest transactions to reveal the next ones; every unlinked transaction remains excluded from cash balances until linked.'));
    }
    // History tables are newest-first and capped; the counts above
    // each table always cover every record, and each capped table
    // discloses its omitted older rows in a final row.
    const cashAccountById = new Map(cash.investmentCashAccounts.map((item) => [item.id, item]));
    const movementWindow = cashRenderWindow(
        [...cash.investmentCashMovements].sort((a, b) => b.effectiveAt.localeCompare(a.effectiveAt) || b.id.localeCompare(a.id)),
        CASH_RENDER_LIMITS.historyRows, 'earliest');
    $('#investment-cash-movement-rows').innerHTML = movementWindow.visible.map((item) => {
        const account = cashAccountById.get(item.cashAccountId);
        return '<tr><td>' + escape(item.effectiveAt.slice(0, 10)) + '</td><td>' + escape(account?.name ?? 'Unknown') + '</td><td>' + escape(item.type)
            + '</td><td class="align-right">' + money(item.amount.amount, item.amount.currency) + '</td><td>' + escape(item.reason ?? item.openingBalanceSource ?? item.externalReference ?? '—') + '</td></tr>';
    }).join('');
    appendDisclosureRow($('#investment-cash-movement-rows'), 5, cashWindowDisclosure(movementWindow,
        'cash movements', 'older', 'The movement count and every balance include all movements.'));
    const transferWindow = cashRenderWindow(
        [...cash.investmentCashTransfers].sort((a, b) => b.effectiveAt.localeCompare(a.effectiveAt) || b.id.localeCompare(a.id)),
        CASH_RENDER_LIMITS.historyRows, 'earliest');
    $('#investment-cash-transfer-rows').innerHTML = transferWindow.visible.map((item) => {
        const source = cashAccountById.get(item.sourceCashAccountId);
        const destination = cashAccountById.get(item.destinationCashAccountId);
        return '<tr><td>' + escape(item.effectiveAt.slice(0, 10)) + '</td><td>' + escape(source?.name ?? 'Unknown') + '</td><td>' + escape(destination?.name ?? 'Unknown')
            + '</td><td class="align-right">' + money(item.amount.amount, item.amount.currency) + '</td></tr>';
    }).join('');
    appendDisclosureRow($('#investment-cash-transfer-rows'), 4, cashWindowDisclosure(transferWindow,
        'cash transfers', 'older', 'The transfer count and every balance include all transfers.'));
    const statementWindow = cashRenderWindow(
        [...cash.investmentCashStatements].sort((a, b) => b.statementAsOf.localeCompare(a.statementAsOf) || b.id.localeCompare(a.id)),
        CASH_RENDER_LIMITS.historyRows, 'earliest');
    $('#investment-cash-statement-rows').innerHTML = statementWindow.visible.map((item) => {
        const account = cashAccountById.get(item.cashAccountId);
        return '<tr><td>' + escape(item.statementAsOf.slice(0, 10)) + '</td><td>' + escape(account?.name ?? 'Unknown') + '</td><td class="align-right">'
            + money(item.closingBalance.amount, item.closingBalance.currency) + '</td><td>' + escape(item.sourceName) + '</td></tr>';
    }).join('');
    appendDisclosureRow($('#investment-cash-statement-rows'), 4, cashWindowDisclosure(statementWindow,
        'statements', 'older', 'The statement count and every checkpoint include all statements.'));
    updateMovementFields();
}
function message(value) {
    $('#investment-cash-message').textContent = value;
    $('#investment-cash-message').hidden = false;
}
function bindForm(selector, handler) {
    $(selector).addEventListener('submit', (event) => {
        event.preventDefault();
        try {
            handler(new FormData(event.currentTarget));
            event.currentTarget.reset();
            message('Cash-ledger event appended locally. No external bank or broker data was fetched.');
            render();
        } catch (error) {
            message(error instanceof Error ? error.message : 'Cash-ledger event could not be saved.');
        }
    });
}
function updateMovementFields() {
    const type = $('#investment-cash-movement-type').value;
    $('#investment-cash-opening-source-row').hidden = type !== 'OpeningBalance';
    $('#investment-cash-opening-source').required = type === 'OpeningBalance';
    $('#investment-cash-correction-fields').hidden = type !== 'Correction';
    $('#investment-cash-correction-reason').required = type === 'Correction';
    $('#investment-cash-correction-target').required = type === 'Correction';
}

function renderCashTrace(cash, ledger) {
    const container = $('#investment-cash-trace');
    container.replaceChildren();
    if (cash.investmentCashAccounts.length === 0) {
        const note = document.createElement('p');
        note.className = 'form-note';
        note.textContent = 'No cash accounts yet — the cash trace is unavailable, not zero.';
        container.append(note);
        return;
    }
    for (const account of cash.investmentCashAccounts) {
        const heading = document.createElement('h5');
        heading.textContent = account.name + ' · ' + account.currency;
        container.append(heading);
        let trace;
        try {
            trace = buildInvestmentCashAccountTrace({
                cashAccountId: account.id, ...cash,
                investmentTransactions: ledger.investmentTransactions,
            });
        } catch (error) {
            const warning = document.createElement('p');
            warning.className = 'investment-reconciliation-error';
            warning.textContent = 'Cash trace unavailable: '
                + (error instanceof Error ? error.message : 'trace could not be built.');
            container.append(warning);
            continue;
        }
        // Display windows only: the trace computation above always
        // covers every entry and checkpoint; the caps below bound
        // DOM nodes and each one discloses what it omits.
        const entryWindow = cashRenderWindow(trace.entries, CASH_RENDER_LIMITS.traceEntries, 'latest');
        const checkpointWindow = cashCheckpointWindow(trace.checkpoints, CASH_RENDER_LIMITS.checkpoints);
        const summary = document.createElement('p');
        summary.className = 'form-note';
        summary.textContent = trace.entries.length + ' traced entr(ies) · derived balance '
            + money(trace.derivedBalancePaise / 100, trace.currency)
            + ' · ' + trace.checkpoints.length + ' statement checkpoint(s), '
            + checkpointWindow.totalDifferences + ' with a difference'
            + ' · ' + trace.unlinked.length + ' unlinked cash-moving transaction(s) excluded'
            + ' · ' + trace.transferTransactionCount + ' transfer transaction(s) carry no cash.';
        container.append(summary);
        const entryDisclosure = cashWindowDisclosure(entryWindow, 'traced entries', 'earlier',
            'The derived balance and every running balance include all entries.');
        if (entryDisclosure) {
            const note = document.createElement('p');
            note.className = 'form-note';
            note.textContent = entryDisclosure;
            container.append(note);
        }
        const checkpointDisclosure = cashWindowDisclosure(checkpointWindow, 'statement checkpoints', 'earlier',
            checkpointWindow.omittedDifferences + ' of the omitted checkpoint(s) carry a difference; '
            + 'the checkpoint and difference counts above include all checkpoints.');
        if (checkpointDisclosure) {
            const note = document.createElement('p');
            note.className = 'investment-reconciliation-warning';
            note.textContent = checkpointDisclosure;
            container.append(note);
        }
        const tableWrap = document.createElement('div');
        tableWrap.className = 'table-wrap';
        const rows = entryWindow.visible.map((entry) =>
            '<tr><td>' + escape(entry.date.slice(0, 10)) + '</td><td>' + escape(entry.label)
            + '</td><td class="align-right">' + money(entry.amountPaise / 100, trace.currency)
            + '</td><td class="align-right">' + money(entry.runningBalancePaise / 100, trace.currency)
            + '</td></tr>').join('');
        const checkpointRows = checkpointWindow.visible.map((checkpoint) =>
            '<tr><td>' + escape(checkpoint.statementAsOf.slice(0, 10)) + '</td><td>Statement checkpoint — '
            + escape(checkpoint.status) + '</td><td class="align-right">'
            + money(checkpoint.differencePaise / 100, trace.currency)
            + '</td><td class="align-right">' + money(checkpoint.derivedBalancePaise / 100, trace.currency)
            + ' derived vs ' + money(checkpoint.statementBalancePaise / 100, trace.currency)
            + ' statement</td></tr>').join('');
        tableWrap.innerHTML = '<table><thead><tr><th>Date</th><th>Entry</th>'
            + '<th class="align-right">Cash movement</th><th class="align-right">Running balance</th></tr></thead>'
            + '<tbody>' + rows + checkpointRows + '</tbody></table>';
        container.append(tableWrap);
        if (trace.unlinked.length > 0) {
            const unlinkedWindow = cashRenderWindow(trace.unlinked, CASH_RENDER_LIMITS.unlinkedTraceEntries, 'earliest');
            const unlinked = document.createElement('p');
            unlinked.className = 'investment-reconciliation-warning';
            unlinked.textContent = 'Unlinked (excluded from running balance): '
                + unlinkedWindow.visible.map((entry) => entry.type + ' ' + entry.date.slice(0, 10)
                    + ' ' + money(entry.amountPaise / 100, trace.currency)).join('; ')
                + (unlinkedWindow.omitted > 0
                    ? '; and ' + unlinkedWindow.omitted + ' more unlinked transaction(s) not listed (render cap) — all '
                        + trace.unlinked.length + ' remain excluded from the running balance.'
                    : '');
            container.append(unlinked);
        }
    }
}

export function initializeInvestmentCashWorkspace() {
    $('#investment-cash-movement-type').innerHTML = movementTypes.map((type) => '<option value="' + type + '">' + type + '</option>').join('');
    $('#investment-cash-movement-type').addEventListener('change', updateMovementFields);
    $('#investment-cash-movement-account').addEventListener('change', render);
    // Picker-only re-renders: filtering must not rebuild the whole
    // panel (focus loss, 100k trace) on every keystroke.
    for (const selector of ['#investment-cash-correction-search', '#investment-cash-correction-from',
        '#investment-cash-correction-to']) {
        $(selector).addEventListener('input', renderCorrectionPicker);
        // Enter in a filter must search, never submit the movement.
        $(selector).addEventListener('keydown', (event) => {
            if (event.key === 'Enter') event.preventDefault();
        });
    }
    $('#investment-cash-correction-type-filter').addEventListener('change', renderCorrectionPicker);
    $('#investment-cash-correction-target').addEventListener('change', renderCorrectionPicker);
    $('#investment-cash-correction-clear-filters').addEventListener('click', () => {
        $('#investment-cash-correction-search').value = '';
        $('#investment-cash-correction-type-filter').value = '';
        $('#investment-cash-correction-from').value = '';
        $('#investment-cash-correction-to').value = '';
        renderCorrectionPicker();
        $('#investment-cash-correction-search').focus();
    });
    $('#investment-cash-unlinked-transaction-rows').addEventListener('click', (event) => {
        const button = event.target instanceof Element ? event.target.closest('button[data-link-transaction]') : null;
        if (!button) return;
        const row = button.closest('tr'), transactionId = row?.dataset.transactionId;
        const cashAccountId = row?.querySelector('select')?.value;
        if (!transactionId || !cashAccountId) {
            message('Select a settlement cash account before linking the transaction.');
            return;
        }
        try {
            linkInvestmentTransaction(transactionId, cashAccountId);
            message('Settlement account linked. The transaction financial values were not changed.');
            render();
        } catch (error) {
            message(error instanceof Error ? error.message : 'Settlement account could not be linked.');
        }
    });
    bindForm('#investment-cash-account-form', (form) => {
        const { ledger, cash } = readData();
        const owner = ledger.investmentAccounts.find((item) => item.id === form.get('investmentAccountId'));
        if (!owner) throw new Error('Select an existing investment account.');
        const account = { id: crypto.randomUUID(), investmentAccountId: owner.id, name: String(form.get('name')).trim(),
            currency: owner.currency, createdAt: new Date().toISOString() };
        persistCash({ ...cash, investmentCashAccounts: [...cash.investmentCashAccounts, account] });
    });
    bindForm('#investment-cash-movement-form', (form) => {
        const { cash } = readData();
        const account = cash.investmentCashAccounts.find((item) => item.id === form.get('cashAccountId'));
        if (!account) throw new Error('Select an existing investment cash account.');
        const type = String(form.get('type'));
        const item = { id: crypto.randomUUID(), cashAccountId: account.id, type,
            amount: { amount: Number(form.get('amount')), currency: account.currency },
            effectiveAt: timestamp(String(form.get('effectiveAt'))), recordedAt: new Date().toISOString() };
        if (type === 'OpeningBalance') item.openingBalanceSource = String(form.get('openingBalanceSource'));
        if (type === 'Correction') {
            item.reason = String(form.get('reason')).trim();
            // Fail-closed exact selection: re-resolve against the
            // freshly read movements, never the picker cache, so a
            // stale, foreign-account or correction target is
            // refused instead of persisted.
            item.reversesMovementId = resolveCorrectionTarget(
                cash.investmentCashMovements, account.id, String(form.get('reversesMovementId') ?? '')).id;
        }
        persistCash({ ...cash, investmentCashMovements: [...cash.investmentCashMovements, item] });
    });
    bindForm('#investment-cash-transfer-form', (form) => {
        const { cash } = readData();
        const item = { id: crypto.randomUUID(), sourceCashAccountId: String(form.get('sourceCashAccountId')),
            destinationCashAccountId: String(form.get('destinationCashAccountId')),
            amount: { amount: Number(form.get('amount')), currency: '' },
            effectiveAt: timestamp(String(form.get('effectiveAt'))), recordedAt: new Date().toISOString() };
        const source = cash.investmentCashAccounts.find((account) => account.id === item.sourceCashAccountId);
        if (!source) throw new Error('Select a valid source cash account.');
        item.amount.currency = source.currency;
        persistCash({ ...cash, investmentCashTransfers: [...cash.investmentCashTransfers, item] });
    });
    bindForm('#investment-cash-statement-form', (form) => {
        const { cash } = readData();
        const account = cash.investmentCashAccounts.find((item) => item.id === form.get('cashAccountId'));
        if (!account) throw new Error('Select an existing investment cash account.');
        const statement = { id: crypto.randomUUID(), cashAccountId: account.id,
            closingBalance: { amount: Number(form.get('closingBalance')), currency: account.currency },
            periodStart: timestamp(String(form.get('periodStart'))), periodEnd: timestamp(String(form.get('periodEnd'))),
            statementAsOf: timestamp(String(form.get('statementAsOf'))), recordedAt: new Date().toISOString(),
            sourceName: String(form.get('sourceName')).trim() };
        persistCash({ ...cash, investmentCashStatements: [...cash.investmentCashStatements, statement] });
    });
    updateMovementFields();
    onWorkspaceUpdated(
        [...Object.values(ledgerKeys), ...Object.values(cashKeys)], render);
    render();
}
