/**
 * Family setup (Mission 7): the family-wealth registry UI.
 *
 * Members, institutions, accounts, manually valued holdings and
 * liabilities are edited locally with the validated rules in
 * `family-setup-data.js` and saved as one record to the loopback
 * server (`PUT /api/v1/family-wealth`). Nothing is saved until the
 * operator presses Save; a 409 means another tab saved first, so the
 * view reloads the latest record instead of overwriting it. The
 * record survives server restart — it lives in the same SQLite
 * database as the workspace snapshot.
 */

import {
    addAccount,
    addInstitution,
    addLiability,
    addManualHolding,
    addMember,
    emptyFamilyWealthRecord,
    removeAccount,
    removeInstitution,
    removeLiability,
    removeManualHolding,
    removeMember,
    setRegistryAsOf,
    summarizeFamilyWealth,
} from './family-setup-data.js';
import { escapeHtml, formatInrPaise, setViewState } from './ux-toolkit.js';
import {
    ACCOUNT_LINKS_STORAGE_KEY,
    resolveAccountLinks,
    validateAccountLinkCollection,
} from './account-linking.js';
import { validateInvestmentLedgerCollections } from './investment-ledger.js';
import { familyRegistryCollectionsFromServerRecord } from './family-registry.js';
import { isPrivateWorkspaceAllowed } from './workspace-security.js';
import { announceWorkspaceUpdated } from './workspace-snapshot.js';
import { confirmInPage } from './confirm-dialog.js';
import { noteCollectionBaseline, writeCollectionGuarded } from './storage.js';

const INVESTMENT_ACCOUNTS_STORAGE_KEY = 'pfo-os.investment-accounts.v1';

const $ = (selector) => document.querySelector(selector);

let record = null;
let expectedUpdatedAt = null;
let dirty = false;
// Wave M1: a save PUT in flight must exclude the discard-reload
// path (and a second save). Reloading mid-save could fetch the
// pre-save record, after which the save handler would stamp the
// new expectedUpdatedAt/dirty=false onto that stale record — the
// next save would then overwrite the just-saved record.
let saveInFlight = false;

// Private-workspace only, like sibling workspaces: the family record
// is real household data, so it is neither fetched nor shown while
// the sample workspace is active or on the hosted demo. Switching to
// the private workspace loads it; switching back hides it again
// (unsaved edits stay in memory, never displayed as sample data).
function privateWorkspace() {
    return $('#workspace-label')?.textContent.includes('PRIVATE') === true
        && isPrivateWorkspaceAllowed(globalThis.window?.location?.hostname);
}

function applyWorkspaceGate() {
    const enabled = privateWorkspace();
    const note = $('#family-setup-demo-note');
    if (note) note.hidden = enabled;
    const panel = $('#family-setup');
    panel?.querySelectorAll?.('input, textarea, select, button').forEach((control) => {
        control.disabled = !enabled;
    });
    if (!enabled) {
        const content = $('#family-setup-content');
        if (content) content.hidden = true;
        const loading = $('#family-setup-loading');
        if (loading) loading.hidden = true;
        const error = $('#family-setup-error');
        if (error) error.hidden = true;
        const status = $('#family-setup-status');
        if (status) status.textContent = 'Private workspace only';
    } else if (record !== null) {
        const content = $('#family-setup-content');
        if (content) content.hidden = false;
        renderAll();
    }
    return enabled;
}

// Read-only link column (Mission 9, workstream D): the ledger accounts
// linked to each family account, from the localStorage link
// collection. A link collection that fails validation is ignored here
// (the Account linking view reports it); a missing link means
// "Not linked". Ledger account names come from the localStorage
// ledger; an unknown id is shown as-is — it is exact, from the link
// record itself.
function linkedLedgerAccountNames(familyAccountId) {
    try {
        const raw = localStorage.getItem(ACCOUNT_LINKS_STORAGE_KEY);
        if (raw === null) return 'Not linked';
        const links = JSON.parse(raw);
        validateAccountLinkCollection(links);
        const ledgerAccountIds = resolveAccountLinks(links)
            .ledgerAccountIdsByFamilyAccountId.get(familyAccountId) ?? [];
        if (ledgerAccountIds.length === 0) return 'Not linked';
        let namesById = new Map();
        try {
            const accountsRaw = localStorage.getItem(INVESTMENT_ACCOUNTS_STORAGE_KEY);
            if (accountsRaw !== null) {
                const ledger = validateInvestmentLedgerCollections({
                    investmentAccounts: JSON.parse(accountsRaw),
                    investmentInstruments: [],
                    investmentTransactions: [],
                    investmentValuations: [],
                });
                namesById = new Map(ledger.investmentAccounts.map((account) => [account.id, account.name]));
            }
        } catch {
            namesById = new Map();
        }
        return ledgerAccountIds.map((id) => namesById.get(id) ?? id).join(', ');
    } catch {
        return 'Not linked';
    }
}

function showError(message) {
    const error = $('#family-setup-error');
    if (!error) return;
    error.textContent = message;
    error.hidden = !message;
}

function showMessage(message) {
    const note = $('#family-setup-message');
    if (!note) return;
    note.textContent = message;
    note.hidden = !message;
}

function markDirty() {
    dirty = true;
    const save = $('#family-setup-save');
    if (save) save.disabled = false;
    showMessage('');
}

function memberName(id) {
    return record.members.find((member) => member.id === id)?.name ?? id;
}

function institutionName(id) {
    return record.institutions.find((institution) => institution.id === id)?.name ?? id;
}

function accountName(id) {
    return record.accounts.find((account) => account.id === id)?.name ?? id;
}

function fillSelect(select, options, placeholder) {
    if (!select) return;
    select.innerHTML = '<option value="">' + escapeHtml(placeholder) + '</option>'
        + options.map((option) => '<option value="' + escapeHtml(option.value) + '">' + escapeHtml(option.label) + '</option>').join('');
}

function renderSummary() {
    const summary = summarizeFamilyWealth(record);
    const setText = (id, text) => { const node = $(id); if (node) node.textContent = text; };
    setText('#family-setup-members', String(summary.memberCount));
    setText('#family-setup-institutions', String(summary.institutionCount));
    setText('#family-setup-accounts', String(summary.accountCount));
    setText('#family-setup-holdings', String(summary.manualHoldingCount));
    setText('#family-setup-verified', formatInrPaise(summary.verifiedPaise));
    setText('#family-setup-estimate', formatInrPaise(summary.estimatePaise));
    setText('#family-setup-liabilities', summary.liabilitiesRecorded ? String(summary.liabilityCount) : 'Not recorded');
    setText('#family-setup-liabilities-verified', summary.liabilitiesRecorded ? formatInrPaise(summary.liabilitiesVerifiedPaise) : 'Unavailable');
    setText('#family-setup-liabilities-estimate', summary.liabilitiesRecorded ? formatInrPaise(summary.liabilitiesEstimatePaise) : 'Unavailable');
    const liabilitiesNote = $('#family-setup-liabilities-note');
    if (liabilitiesNote) {
        liabilitiesNote.hidden = summary.liabilitiesRecorded;
        liabilitiesNote.textContent = summary.liabilitiesRecorded ? ''
            : 'This saved record predates liabilities in the family record, so no liability total is shown rather than a false zero. Add a liability below (or save) to record liabilities in the database; any liabilities held only in this browser are listed below for review first.';
    }
    setText('#family-setup-as-of', summary.asOf.slice(0, 10));
    const asOfInput = $('#family-setup-asof');
    if (asOfInput && document.activeElement !== asOfInput) asOfInput.value = summary.asOf.slice(0, 10);
    const status = $('#family-setup-status');
    if (status) {
        status.textContent = dirty
            ? 'Unsaved changes — press Save to store them in the local database.'
            : expectedUpdatedAt === null
                ? 'Not saved yet — press Save to store this family in the local database.'
                : 'Saved to the local database.';
    }
    const save = $('#family-setup-save');
    if (save) save.disabled = !dirty;
}

function renderList(containerId, emptyId, items, renderRow, onRemove) {
    const container = $(containerId);
    const empty = $(emptyId);
    if (!container) return;
    container.replaceChildren();
    if (items.length === 0) {
        if (empty) empty.hidden = false;
        return;
    }
    if (empty) empty.hidden = true;
    for (const item of items) {
        const row = document.createElement('div');
        row.className = 'family-row';
        row.innerHTML = renderRow(item);
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'button button-secondary button-small';
        remove.textContent = 'Remove';
        remove.addEventListener('click', () => {
            const result = onRemove(item.id);
            if (result.error) { showError(result.error); return; }
            record = result.record;
            markDirty();
            renderAll();
        });
        row.append(remove);
        container.append(row);
    }
}

function renderAll() {
    if (!record) return;
    renderSummary();
    fillSelect($('#family-account-member'), record.members.map((member) => ({ value: member.id, label: member.name })), 'Choose a member');
    fillSelect($('#family-account-institution'), record.institutions.map((institution) => ({ value: institution.id, label: institution.name })), 'Choose an institution');
    fillSelect($('#family-holding-member'), record.members.map((member) => ({ value: member.id, label: member.name })), 'Choose a member');
    fillSelect($('#family-holding-account'), [{ value: '', label: 'No account — held directly' }, ...record.accounts.map((account) => ({ value: account.id, label: account.name }))], 'Choose an account');
    fillSelect($('#family-liability-member'), record.members.map((member) => ({ value: member.id, label: member.name })), 'Choose a member');
    fillSelect($('#family-liability-account'), [{ value: '', label: 'No account' }, ...record.accounts.map((account) => ({ value: account.id, label: account.name }))], 'Choose an account');
    fillSelect($('#family-liability-institution'), [{ value: '', label: 'No institution' }, ...record.institutions.map((institution) => ({ value: institution.id, label: institution.name }))], 'Choose an institution');
    renderList('#family-members-list', '#family-members-empty', record.members,
        (member) => '<div><strong>' + escapeHtml(member.name) + '</strong>'
            + (member.relationship ? ' <span>' + escapeHtml(member.relationship) + '</span>' : '')
            + (member.description ? '<p>' + escapeHtml(member.description) + '</p>' : '') + '</div>',
        (id) => removeMember(record, id));
    renderList('#family-institutions-list', '#family-institutions-empty', record.institutions,
        (institution) => '<div><strong>' + escapeHtml(institution.name) + '</strong> <span>' + escapeHtml(institution.kind) + '</span>'
            + (institution.description ? '<p>' + escapeHtml(institution.description) + '</p>' : '') + '</div>',
        (id) => removeInstitution(record, id));
    renderList('#family-accounts-list', '#family-accounts-empty', record.accounts,
        (account) => '<div><strong>' + escapeHtml(account.name) + '</strong> <span>' + escapeHtml(account.type) + '</span>'
            + '<p>Owner: ' + escapeHtml(memberName(account.memberId)) + ' · ' + escapeHtml(institutionName(account.institutionId))
            + ' · ' + escapeHtml(account.ownershipBasis) + ' ownership'
            + (account.fractionalSharesAllowed ? ' · fractional shares allowed' : '')
            + ' · Linked ledger account: ' + escapeHtml(linkedLedgerAccountNames(account.id)) + '</p></div>',
        (id) => removeAccount(record, id));
    renderList('#family-holdings-list', '#family-holdings-empty', record.manualHoldings,
        (holding) => '<div><strong>' + escapeHtml(holding.description) + '</strong> <span>' + escapeHtml(holding.assetClass) + '</span>'
            + '<p>' + formatInrPaise(holding.valueMinorUnits) + ' · ' + escapeHtml(holding.valuationBasis)
            + ' · ' + escapeHtml(holding.valuationSource) + ' · as of ' + escapeHtml(holding.asOf.slice(0, 10))
            + ' · Owner: ' + escapeHtml(memberName(holding.memberId))
            + (holding.accountId ? ' · ' + escapeHtml(accountName(holding.accountId)) : '') + '</p></div>',
        (id) => removeManualHolding(record, id));
    // Liabilities have no id; the list position is the removal key.
    renderList('#family-liabilities-list', '#family-liabilities-empty',
        (record.liabilities ?? []).map((liability, index) => ({ ...liability, id: index })),
        (liability) => '<div><strong>' + escapeHtml(liability.description) + '</strong>'
            + '<p>' + formatInrPaise(liability.amountMinorUnits) + ' · ' + escapeHtml(liability.basis)
            + ' · Owner: ' + escapeHtml(memberName(liability.memberId))
            + (liability.accountId ? ' · ' + escapeHtml(accountName(liability.accountId)) : '')
            + (liability.institutionId ? ' · ' + escapeHtml(institutionName(liability.institutionId)) : '')
            + '</p></div>',
        (index) => removeLiability(record, index));
}

function bindForm(formId, handler) {
    const form = $(formId);
    if (!form) return;
    form.addEventListener('submit', (event) => {
        event.preventDefault();
        showError('');
        const data = new FormData(form);
        const result = handler(data);
        if (result.error) { showError(result.error); return; }
        record = result.record;
        markDirty();
        form.reset();
        renderAll();
    });
}

function newId(prefix) {
    return prefix + '-' + globalThis.crypto.randomUUID();
}

async function loadRecord() {
    if (!applyWorkspaceGate()) return;
    setViewState({
        loading: $('#family-setup-loading'), empty: null,
        error: $('#family-setup-error'), content: $('#family-setup-content'), state: 'loading',
    });
    let response;
    try {
        response = await fetch('/api/v1/family-wealth');
    } catch {
        setViewState({
            loading: $('#family-setup-loading'), empty: null,
            error: $('#family-setup-error'), content: $('#family-setup-content'), state: 'error',
        });
        showError('The local server could not be reached. Start the dashboard server and refresh.');
        return;
    }
    if (response.status === 404) {
        record = emptyFamilyWealthRecord({ recordId: 'family-' + globalThis.crypto.randomUUID(), asOf: new Date().toISOString().slice(0, 10) });
        expectedUpdatedAt = null;
        dirty = false;
    } else if (response.ok) {
        // The body read can fail even after the headers arrive — a server
        // that closes mid-body (or a navigation aborting the fetch) makes
        // response.json() reject. That rejection must degrade to the same
        // "unavailable" UI as a refused connection, never escape unhandled:
        // an unhandled "Failed to fetch" is a page error and fails the
        // browser journey's assertNoPageErrors (same class as the
        // audit-backup refreshStatus defect, main CI run 47626602557).
        let stored;
        try {
            stored = await response.json();
        } catch {
            setViewState({
                loading: $('#family-setup-loading'), empty: null,
                error: $('#family-setup-error'), content: $('#family-setup-content'), state: 'error',
            });
            showError('The local server could not be reached. Start the dashboard server and refresh.');
            return;
        }
        record = stored.record;
        expectedUpdatedAt = stored.updatedAt;
        dirty = false;
        // Migration (Mission 9 sequence 5): a record saved before
        // liabilities entered the server record has no liabilities
        // key, and any liabilities exist only in this browser's
        // registry mirror. Seed them into the record for review and
        // mark it dirty, so the next Save writes them into the
        // canonical record instead of leaving them origin-scoped.
        // Mirror liabilities that no longer resolve against this
        // record are not seeded; payload assembly fails closed on
        // them until they are resolved, exactly as before.
        if (!Array.isArray(record.liabilities)) {
            try {
                const mirror = JSON.parse(localStorage.getItem('pfo-os.family-registry.v1') ?? 'null');
                const mirrored = mirror?.familyLiabilities;
                if (Array.isArray(mirrored) && mirrored.length > 0) {
                    const candidate = { ...record, liabilities: mirrored };
                    familyRegistryCollectionsFromServerRecord(candidate, null);
                    record = candidate;
                    dirty = true;
                }
            } catch { /* unresolvable mirror liabilities stay unseeded */ }
        }
    } else {
        setViewState({
            loading: $('#family-setup-loading'), empty: null,
            error: $('#family-setup-error'), content: $('#family-setup-content'), state: 'error',
        });
        showError('The saved family record could not be read. The database was not changed.');
        return;
    }
    setViewState({
        loading: $('#family-setup-loading'), empty: null,
        error: $('#family-setup-error'), content: $('#family-setup-content'), state: 'ready',
    });
    renderAll();
}

bindForm('#family-member-form', (data) => addMember(record, {
    id: newId('member'), name: data.get('name'), relationship: data.get('relationship') || undefined,
    description: data.get('description') || undefined,
}));
bindForm('#family-institution-form', (data) => addInstitution(record, {
    id: newId('institution'), name: data.get('name'), kind: data.get('kind'),
    description: data.get('description') || undefined,
}));
bindForm('#family-account-form', (data) => addAccount(record, {
    id: newId('account'), name: data.get('name'), memberId: data.get('memberId'),
    institutionId: data.get('institutionId'), type: data.get('type'),
    ownershipBasis: data.get('ownershipBasis'), fractionalSharesAllowed: data.get('fractionalSharesAllowed') === 'on',
    description: data.get('description') || undefined,
}));
bindForm('#family-holding-form', (data) => addManualHolding(record, {
    id: newId('holding'), memberId: data.get('memberId'),
    accountId: data.get('accountId') || undefined,
    assetClass: data.get('assetClass'), description: data.get('description'),
    valueRupees: data.get('valueRupees'), ownershipBasis: data.get('ownershipBasis'),
    valuationBasis: data.get('valuationBasis'), valuationSource: data.get('valuationSource'),
    asOf: data.get('asOf'),
}));
bindForm('#family-liability-form', (data) => addLiability(record, {
    memberId: data.get('memberId'),
    accountId: data.get('accountId') || undefined,
    institutionId: data.get('institutionId') || undefined,
    description: data.get('description'),
    amountRupees: data.get('amountRupees'),
    basis: data.get('basis'),
}));

const asOfInput = $('#family-setup-asof');
if (asOfInput) {
    asOfInput.addEventListener('change', () => {
        const result = setRegistryAsOf(record, asOfInput.value);
        if (result.error) { showError(result.error); renderSummary(); return; }
        record = result.record;
        markDirty();
        renderAll();
    });
}

const saveButton = $('#family-setup-save');
if (saveButton) {
    saveButton.addEventListener('click', async () => {
        if (saveInFlight) return;
        saveInFlight = true;
        try { await saveFamilyRecord(); } finally { saveInFlight = false; }
    });
}

async function saveFamilyRecord() {
    if (saveButton) {
        if (!privateWorkspace()) return;
        showError('');
        saveButton.disabled = true;
        // Wave M1: edits replace `record` immutably, so identity
        // tells whether edits landed while this save was in
        // flight; those edits were not in the PUT body and must
        // stay dirty (otherwise a later reload would discard
        // them without the discard confirmation).
        const recordAtSave = record;
        let response;
        try {
            response = await fetch('/api/v1/family-wealth', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ record: recordAtSave, expectedUpdatedAt }),
            });
        } catch {
            showError('The local server could not be reached. Nothing was saved.');
            saveButton.disabled = false;
            return;
        }
        if (response.status === 409) {
            showError('Another tab saved this family first. The latest record has been reloaded — review it and save again.');
            await loadRecord();
            return;
        }
        if (!response.ok) {
            const body = await response.json().catch(() => ({}));
            showError(body.error ?? 'The family record could not be saved.');
            saveButton.disabled = false;
            return;
        }
        // As in loadRecord above, the body read can fail after the headers
        // arrive; degrade to the save-failed UI instead of an unhandled
        // rejection. The record may already be saved server-side, but the
        // UI must not claim success it did not confirm — the next save
        // re-reads on a 409.
        let saved;
        try {
            saved = await response.json();
        } catch {
            showError('The family record could not be saved.');
            saveButton.disabled = false;
            return;
        }
        expectedUpdatedAt = saved.updatedAt;
        if (record === recordAtSave) dirty = false;
        // Mirror the registry collections into browser storage: the
        // workspace backup payload is assembled from localStorage mirrors
        // and validates account-link references against the mirrored
        // family accounts, so the mirror must carry the accounts the
        // server record holds. Liabilities are part of the server
        // record now; only a record that still has no liabilities key
        // falls back to preserving mirrored liabilities.
        try {
            noteCollectionBaseline(localStorage, 'pfo-os.family-registry.v1');
            const existing = JSON.parse(localStorage.getItem('pfo-os.family-registry.v1') ?? 'null');
            const registry = familyRegistryCollectionsFromServerRecord(recordAtSave, existing);
            writeCollectionGuarded(localStorage, 'pfo-os.family-registry.v1', JSON.stringify(registry), 'Family registry');
        } catch {
            showError('The family record was saved to the local database, but the browser registry mirror could not be updated. Saving the workspace to SQLite may fail until Family setup is saved again.');
        }
        renderSummary();
        showMessage(dirty
            ? 'Saved to the local database. Edits made while saving are still unsaved — press Save again.'
            : 'Saved to the local database.');
        // The registry mirror changed: let derived views (onboarding
        // checklist, family wealth) refresh from the saved record
        // instead of waiting for a reload or workspace switch.
        if (globalThis.window) announceWorkspaceUpdated(globalThis.window, ['pfo-os.family-registry.v1']);
    }
}

const refreshButton = $('#family-setup-refresh');
if (refreshButton) refreshButton.addEventListener('click', async () => {
    // Wave M1: never discard-reload while a save is in flight
    // (see saveInFlight above) — before the confirmation and
    // again after it, in case a save started meanwhile.
    if (saveInFlight) {
        showError('A save is in progress. Wait for its outcome before reloading; nothing was discarded.');
        return;
    }
    if (dirty && !await confirmInPage('Reloading discards unsaved family changes. Continue?', {
        title: 'Discard unsaved family changes',
        confirmLabel: 'Discard and reload',
        armedLabel: 'Confirm discard — click again within 15 seconds',
    })) return;
    if (saveInFlight) {
        showError('A save started while confirming. Wait for its outcome before reloading; nothing was discarded.');
        return;
    }
    // loadRecord re-checks the private-workspace gate, and if the
    // record stopped being dirty while confirming (a save landed)
    // reloading the saved record discards nothing.
    loadRecord();
});

// Unsaved family edits are memory-only until Save; warn before the
// page goes away so a refresh cannot silently discard them.
globalThis.window?.addEventListener?.('beforeunload', (event) => {
    if (!dirty) return;
    event.preventDefault();
    event.returnValue = '';
});

globalThis.window?.addEventListener?.('pfo:workspace-updated', () => {
    if (!privateWorkspace()) { applyWorkspaceGate(); return; }
    if (record === null) loadRecord();
    else applyWorkspaceGate();
});

loadRecord();
