/**
 * Account linking workspace (Mission 9, workstream D): dashboard UI
 * for the explicit join between ledger (investment) accounts and
 * family-registry accounts.
 *
 * Links persist in the canonical server record
 * (`GET/PUT /api/v1/account-links`, Mission 9 sequence 5), mirrored
 * in localStorage (`pfo-os.account-links.v1`) and carried in the
 * workspace backup (schema v16, `accountLinks`). The portfolio
 * snapshot reads the localStorage collection, so a link created
 * here changes the consolidated view immediately; the mirror and
 * the server record are reconciled on every render with the
 * append-only merge, so links survive a server restart on a new
 * port (a new browser origin) and a link recorded while the server
 * was unreachable is adopted on the next successful sync instead
 * of being overwritten. A sync failure is shown explicitly and the
 * local record is kept.
 *
 * Links are NEVER matched by similar names. The user picks both
 * accounts from the two lists and confirms the link; the form
 * refuses a pair whose currencies differ, a ledger account that is
 * already linked, and a pair that already has a record (a tombstoned
 * pair is re-linked from the table, never by creating a second
 * record). Unlink is a tombstone: the record stays, with an
 * `unlinked` history entry, so the audit trail survives. Re-linking
 * re-activates the same record.
 *
 * Family accounts come from the server family record first
 * (`GET /api/v1/family-wealth`); when no server record exists, the
 * localStorage family registry is used instead — the same source
 * rule the portfolio snapshot uses. Ledger accounts come from the
 * localStorage investment ledger.
 *
 * Private-workspace only, following the account-connections
 * workspace pattern: controls are disabled in demo mode, saves roll
 * back on failure, and every change re-renders on
 * `pfo:workspace-updated`.
 */
import {
    ACCOUNT_LINKS_STORAGE_KEY,
    createAccountLink,
    findDanglingAccountLinks,
    mergeAccountLinkCollections,
    parseAccountLinkCollection,
    relinkAccountLink,
    resolveAccountLinks,
    serializeAccountLinkCollection,
    unlinkAccountLink,
    validateAccountLinkCollection,
} from './account-linking.js';
import { validateInvestmentLedgerCollections } from './investment-ledger.js';
import { familyRegistryCollectionsFromServerRecord, validateFamilyRegistryCollections } from './family-registry.js';
import { announceWorkspaceUpdated, onWorkspaceUpdated, sharedWorkspaceSnapshot } from './workspace-snapshot.js';
import { createCollectionGuard, noteCollectionBaseline, writeCollectionGuarded } from './storage.js';
// Wave N1 cross-tab guard (see storage.js): baseline at
// load/render/fresh-read, refuse whole-collection saves
// over a divergence since that sync point.
const collectionGuard = createCollectionGuard(() => localStorage);

const LEDGER_KEYS = {
    investmentAccounts: 'pfo-os.investment-accounts.v1',
    investmentInstruments: 'pfo-os.investment-instruments.v1',
    investmentTransactions: 'pfo-os.investment-transactions.v1',
    investmentValuations: 'pfo-os.investment-valuations.v1',
};
const REGISTRY_KEY = 'pfo-os.family-registry.v1';
const $ = (selector) => document.querySelector(selector);

function privateWorkspace() {
    return $('#workspace-label')?.textContent.includes('PRIVATE') === true;
}

function readStoredLinks() {
    const raw = localStorage.getItem(ACCOUNT_LINKS_STORAGE_KEY);
    collectionGuard.note(ACCOUNT_LINKS_STORAGE_KEY, raw);
    if (raw === null) return [];
    return parseAccountLinkCollection(raw);
}

function readStoredLinksRaw() {
    return localStorage.getItem(ACCOUNT_LINKS_STORAGE_KEY);
}

function saveStoredLinks(links) {
    const previous = readStoredLinksRaw();
    try {
        collectionGuard.write(ACCOUNT_LINKS_STORAGE_KEY, serializeAccountLinkCollection(links), 'Account links');
    } catch (error) {
        try {
            if (previous === null) localStorage.removeItem(ACCOUNT_LINKS_STORAGE_KEY);
            else localStorage.setItem(ACCOUNT_LINKS_STORAGE_KEY, previous);
        } catch {
            throw new Error(
                'Account links save failed and browser-storage rollback was incomplete. Stop editing and recover the workspace.',
                { cause: error },
            );
        }
        throw error;
    }
}

/**
 * Reconcile the browser mirror with the canonical server record.
 * Returns the merged collection (also written back to the mirror)
 * and whether the server now holds it. The merge is append-only:
 * neither side can drop a tombstone or transition the other holds,
 * and divergent histories surface as an error with both records
 * left untouched. When the merged collection differs from the
 * server's, it is saved back with optimistic concurrency; a 409
 * (another tab synced first) re-reads and merges once more.
 */
async function syncLinksWithServer() {
    const mirrored = readStoredLinks();
    let response;
    try {
        response = await fetch('/api/v1/account-links', { headers: { Accept: 'application/json' } });
    } catch {
        return { links: mirrored, synced: false, syncError: 'the local server could not be reached' };
    }
    if (!response.ok) {
        return { links: mirrored, synced: false, syncError: `the server account links could not be read (HTTP ${response.status})` };
    }
    let stored;
    try {
        stored = await response.json();
    } catch {
        return { links: mirrored, synced: false, syncError: 'the server account links could not be read' };
    }
    let merged = mergeAccountLinkCollections(mirrored, stored.accountLinks ?? []);
    saveStoredLinks(merged);
    if (JSON.stringify(merged) === JSON.stringify(stored.accountLinks ?? [])) {
        return { links: merged, synced: true, syncError: null };
    }
    for (let attempt = 0; attempt < 2; attempt += 1) {
        let saveResponse;
        try {
            saveResponse = await fetch('/api/v1/account-links', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ accountLinks: merged, expectedUpdatedAt: stored.updatedAt ?? null }),
            });
        } catch {
            return { links: merged, synced: false, syncError: 'the local server could not be reached' };
        }
        if (saveResponse.ok) {
            const saved = await saveResponse.json().catch(() => null);
            if (saved && Array.isArray(saved.accountLinks)) {
                saveStoredLinks(saved.accountLinks);
                return { links: saved.accountLinks, synced: true, syncError: null };
            }
            return { links: merged, synced: true, syncError: null };
        }
        if (saveResponse.status === 409 && attempt === 0) {
            const reread = await fetch('/api/v1/account-links', { headers: { Accept: 'application/json' } })
                .then((rereadResponse) => (rereadResponse.ok ? rereadResponse.json() : null))
                .catch(() => null);
            if (reread === null) break;
            stored = reread;
            merged = mergeAccountLinkCollections(merged, stored.accountLinks ?? []);
            saveStoredLinks(merged);
            continue;
        }
        const body = await saveResponse.json().catch(() => ({}));
        return {
            links: merged,
            synced: false,
            syncError: body.error ?? `the server refused the links (HTTP ${saveResponse.status})`,
        };
    }
    return { links: merged, synced: false, syncError: 'the account-links record changed in another tab' };
}

function readJsonArray(key) {
    const parsed = sharedWorkspaceSnapshot().read(key, []);
    if (!Array.isArray(parsed)) throw new Error(`Saved ${key} data is not a collection.`);
    return parsed;
}

function readLedgerAccounts() {
    const collections = {};
    for (const [name, key] of Object.entries(LEDGER_KEYS)) {
        collections[name] = readJsonArray(key);
    }
    return validateInvestmentLedgerCollections(collections).investmentAccounts;
}

async function readFamilyAccounts() {
    try {
        const response = await fetch('/api/v1/family-wealth');
        if (response.ok) {
            const stored = await response.json();
            const record = stored.record;
            if (record === null || typeof record !== 'object') {
                throw new Error('The server family record is not an object.');
            }
            // Refresh the registry mirror on this origin: localStorage
            // is origin-scoped, so a mirror written before a server
            // restart on a new port is absent here, while links
            // created here must validate against these family
            // accounts at workspace save/export. Best effort — payload
            // assembly re-resolves canonically and fails closed.
            try {
                noteCollectionBaseline(localStorage, REGISTRY_KEY);
                const existing = sharedWorkspaceSnapshot().read(REGISTRY_KEY);
                const registry = familyRegistryCollectionsFromServerRecord(record, existing);
                writeCollectionGuarded(localStorage, REGISTRY_KEY, JSON.stringify(registry), 'Family registry');
            } catch { /* canonical payload assembly surfaces mirror failures */ }
            return {
                source: 'server family record',
                accounts: record.accounts ?? [],
                members: record.members ?? [],
            };
        }
        if (response.status !== 404) {
            throw new Error(`The server family record could not be read (HTTP ${response.status}).`);
        }
    } catch (error) {
        if (error instanceof Error && /could not be read/.test(error.message)) throw error;
        // Unreachable server: fall through to the localStorage registry.
    }
    if (localStorage.getItem(REGISTRY_KEY) === null) {
        throw new Error(
            'No family registry is available: the server has no family record and this workspace has no stored registry. Set up the family in Family setup first.',
        );
    }
    const stored = validateFamilyRegistryCollections(sharedWorkspaceSnapshot().read(REGISTRY_KEY));
    return {
        source: 'localStorage family registry',
        accounts: stored.familyAccounts,
        members: stored.familyMembers,
    };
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
    $('#account-linking-error').textContent = message;
    $('#account-linking-error').hidden = false;
}

function operatorName() {
    const name = $('#account-linking-linked-by').value.trim();
    if (name === '') {
        throw new Error('Enter your name in "Linked / unlinked by" — every link action records who made it.');
    }
    return name;
}

function accountLabel(account) {
    return `${account.name} — ${account.id} (${account.currency})`;
}

function familyAccountLabel(account, membersById) {
    const owner = membersById.get(account.memberId);
    return `${accountLabel(account)} · owner ${owner === undefined ? account.memberId : owner.name} · ${account.ownershipBasis} ownership`;
}

function fillSelect(select, accounts, emptyLabel, label = accountLabel) {
    select.replaceChildren();
    if (accounts.length === 0) {
        const option = document.createElement('option');
        option.value = '';
        option.textContent = emptyLabel;
        select.append(option);
        return;
    }
    for (const account of accounts) {
        const option = document.createElement('option');
        option.value = account.id;
        option.textContent = label(account);
        select.append(option);
    }
}

function renderLinks(links, familyAccounts, ledgerAccounts, members = []) {
    const body = $('#account-linking-rows');
    body.replaceChildren();
    const familyById = new Map(familyAccounts.map((account) => [account.id, account]));
    const ledgerById = new Map(ledgerAccounts.map((account) => [account.id, account]));
    const membersById = new Map(members.map((member) => [member.id, member]));
    if (links.length === 0) {
        const row = document.createElement('tr');
        const cell = document.createElement('td');
        cell.colSpan = 8;
        cell.textContent = 'No account links have been recorded yet. Link a ledger account to a family account above.';
        row.append(cell);
        body.append(row);
        return;
    }
    for (const link of [...links].sort((a, b) => b.linkedAt.localeCompare(a.linkedAt))) {
        const row = document.createElement('tr');
        const familyAccount = familyById.get(link.familyAccountId);
        const ledgerAccount = ledgerById.get(link.investmentAccountId);
        const owner = familyAccount === undefined ? undefined : membersById.get(familyAccount.memberId);
        for (const value of [
            familyAccount === undefined
                ? `${link.familyAccountId} (unknown family account — see below)`
                : accountLabel(familyAccount),
            familyAccount === undefined
                ? 'Unavailable — family account no longer exists'
                : owner === undefined ? familyAccount.memberId : owner.name,
            familyAccount === undefined
                ? 'Unavailable'
                : `${familyAccount.ownershipBasis} ownership (100% — fractional shares of ownership are not supported)`,
            ledgerAccount === undefined
                ? `${link.investmentAccountId} (unknown ledger account — see below)`
                : accountLabel(ledgerAccount),
            link.status,
            `${link.linkedAt.slice(0, 19).replace('T', ' ')} by ${link.linkedBy}`,
            link.history.map((entry) =>
                `${entry.action} ${entry.at.slice(0, 19).replace('T', ' ')} by ${entry.by}` +
                (entry.note === undefined ? '' : ` — ${entry.note}`)).join('; '),
        ]) {
            const cell = document.createElement('td');
            cell.textContent = value;
            row.append(cell);
        }
        const actions = document.createElement('td');
        if (link.status === 'linked') {
            const unlink = document.createElement('button');
            unlink.type = 'button';
            unlink.className = 'button button-secondary button-small';
            unlink.textContent = 'Unlink';
            unlink.addEventListener('click', () => {
                try {
                    const by = operatorName();
                    const updated = unlinkAccountLink(link, { by, at: new Date().toISOString() });
                    saveStoredLinks(links.map((item) => item.id === link.id ? updated : item));
                    announceWorkspaceUpdated(window, [ACCOUNT_LINKS_STORAGE_KEY]);
                    $('#account-linking-status').textContent =
                        `Ledger account "${link.investmentAccountId}" is unlinked from family account "${link.familyAccountId}". Its positions are excluded from the snapshot until it is linked again.`;
                } catch (error) {
                    showError(error instanceof Error ? error.message : 'The unlink failed.');
                }
            });
            actions.append(unlink);
        } else {
            const relink = document.createElement('button');
            relink.type = 'button';
            relink.className = 'button button-secondary button-small';
            relink.textContent = 'Re-link';
            relink.addEventListener('click', () => {
                try {
                    const by = operatorName();
                    const updated = relinkAccountLink(link, { by, at: new Date().toISOString() });
                    saveStoredLinks(links.map((item) => item.id === link.id ? updated : item));
                    announceWorkspaceUpdated(window, [ACCOUNT_LINKS_STORAGE_KEY]);
                    $('#account-linking-status').textContent =
                        `Ledger account "${link.investmentAccountId}" is linked to family account "${link.familyAccountId}" again.`;
                } catch (error) {
                    showError(error instanceof Error ? error.message : 'The re-link failed.');
                }
            });
            actions.append(relink);
        }
        row.append(actions);
        body.append(row);
    }
}

function renderDangling(links, familyAccounts, ledgerAccounts) {
    const section = $('#account-linking-dangling');
    const body = $('#account-linking-dangling-rows');
    body.replaceChildren();
    const dangling = findDanglingAccountLinks(links, {
        familyAccountIds: new Set(familyAccounts.map((account) => account.id)),
        investmentAccountIds: new Set(ledgerAccounts.map((account) => account.id)),
    });
    if (dangling.length === 0) {
        section.hidden = true;
        return;
    }
    section.hidden = false;
    for (const { link, reason } of dangling) {
        const row = document.createElement('tr');
        for (const value of [link.id, link.familyAccountId, link.investmentAccountId, reason]) {
            const cell = document.createElement('td');
            cell.textContent = value;
            row.append(cell);
        }
        const actions = document.createElement('td');
        if (link.status === 'linked') {
            const resolve = document.createElement('button');
            resolve.type = 'button';
            resolve.className = 'button button-secondary button-small';
            resolve.textContent = 'Unlink (resolve)';
            resolve.addEventListener('click', () => {
                try {
                    const by = operatorName();
                    const updated = unlinkAccountLink(link, {
                        by,
                        at: new Date().toISOString(),
                        note: `Resolved dangling link: ${reason}.`,
                    });
                    saveStoredLinks(links.map((item) => item.id === link.id ? updated : item));
                    announceWorkspaceUpdated(window, [ACCOUNT_LINKS_STORAGE_KEY]);
                    $('#account-linking-status').textContent =
                        `Dangling link "${link.id}" was unlinked and kept as a tombstone.`;
                } catch (error) {
                    showError(error instanceof Error ? error.message : 'The unlink failed.');
                }
            });
            actions.append(resolve);
        } else {
            actions.textContent = 'Already unlinked; the tombstone is kept for audit.';
        }
        row.append(actions);
        body.append(row);
    }
}

let renderSequence = 0;

async function render() {
    const panel = $('#account-linking');
    if (!panel) return;
    const sequence = ++renderSequence;
    const enabled = privateWorkspace();
    $('#account-linking-demo-note').hidden = enabled;
    panel.querySelectorAll('input, textarea, select, button').forEach((control) => {
        control.disabled = !enabled;
    });
    if (!enabled) {
        $('#account-linking-error').hidden = true;
        $('#account-linking-summary').textContent = '';
        fillSelect($('#account-linking-family-account'), [], 'Account linking is available only in the private workspace.');
        fillSelect($('#account-linking-ledger-account'), [], 'Account linking is available only in the private workspace.');
        renderLinks([], [], []);
        renderDangling([], [], []);
        return;
    }
    try {
        const { links, synced, syncError } = await syncLinksWithServer();
        const { accounts: familyAccounts, members, source } = await readFamilyAccounts();
        const ledgerAccounts = readLedgerAccounts();
        if (sequence !== renderSequence) return;
        const { linkedLedgerAccountIds } = resolveAccountLinks(links);
        const unlinkedLedgerAccounts = ledgerAccounts.filter(
            (account) => !linkedLedgerAccountIds.has(account.id),
        );
        const membersById = new Map(members.map((member) => [member.id, member]));
        fillSelect(
            $('#account-linking-family-account'),
            familyAccounts,
            'No family accounts yet — set up the family in Family setup first.',
            (account) => familyAccountLabel(account, membersById),
        );
        fillSelect(
            $('#account-linking-ledger-account'),
            unlinkedLedgerAccounts,
            'No unlinked ledger accounts — add one in Investment workspace, or re-link a tombstoned pair below.',
        );
        const linkedCount = links.filter((link) => link.status === 'linked').length;
        $('#account-linking-summary').textContent =
            `${linkedCount} linked account(s) · ${links.length - linkedCount} unlinked (tombstoned) · ` +
            `${familyAccounts.length} family account(s) from the ${source} · ` +
            `${ledgerAccounts.length} ledger account(s). ` +
            (synced
                ? 'Links are saved in the local database.'
                : `Links are saved in this browser only — ${syncError}; they will sync when the server accepts them.`);
        renderLinks(links, familyAccounts, ledgerAccounts, members);
        renderDangling(links, familyAccounts, ledgerAccounts);
        $('#account-linking-error').hidden = true;
    } catch (error) {
        $('#account-linking-error').textContent =
            'Account links could not be loaded: ' +
            (error instanceof Error ? error.message : 'Stored data could not be validated.') +
            ' Nothing was changed or deleted. Restore from a backup; the stored text can still be downloaded below for recovery.';
        $('#account-linking-error').hidden = false;
        $('#account-linking-summary').textContent = '';
        renderLinks([], [], []);
        renderDangling([], [], []);
    }
    $('#account-linking-export-json').disabled =
        !enabled || readStoredLinksRaw() === null;
    $('#account-linking-download-raw').disabled =
        !enabled || readStoredLinksRaw() === null;
}

function initialize() {
    const panel = $('#account-linking');
    if (!panel) return;
    $('#account-linking-form').addEventListener('submit', (event) => {
        event.preventDefault();
        try {
            if (!privateWorkspace()) {
                throw new Error(
                    'Account linking is available only in the local private workspace.',
                );
            }
            const familyAccountId = $('#account-linking-family-account').value;
            const investmentAccountId = $('#account-linking-ledger-account').value;
            if (familyAccountId === '' || investmentAccountId === '') {
                throw new Error('Pick a family account and a ledger account to link.');
            }
            const by = operatorName();
            const links = readStoredLinks();
            const existingPair = links.find(
                (link) => link.familyAccountId === familyAccountId
                    && link.investmentAccountId === investmentAccountId,
            );
            if (existingPair !== undefined) {
                if (existingPair.status === 'linked') {
                    throw new Error('These two accounts are already linked.');
                }
                throw new Error(
                    'These two accounts were linked before and unlinked on ' +
                    `${existingPair.history[existingPair.history.length - 1].at.slice(0, 10)}. ` +
                    'Use Re-link in the table below instead of creating a second record — a pair has exactly one record.',
                );
            }
            const alreadyLinked = links.find(
                (link) => link.investmentAccountId === investmentAccountId && link.status === 'linked',
            );
            if (alreadyLinked !== undefined) {
                throw new Error(
                    `Ledger account "${investmentAccountId}" is already linked to family account "${alreadyLinked.familyAccountId}". One ledger account links to at most one family account — unlink it first.`,
                );
            }
            // Currency check at link time: the two accounts must share
            // a currency, or their figures could never be consolidated.
            // The check needs the accounts themselves, so it reads them
            // fresh here rather than trusting the form labels.
            readFamilyAccounts().then(async ({ accounts: familyAccounts }) => {
                const familyAccount = familyAccounts.find((account) => account.id === familyAccountId);
                const ledgerAccounts = readLedgerAccounts();
                const ledgerAccount = ledgerAccounts.find((account) => account.id === investmentAccountId);
                if (familyAccount === undefined) {
                    throw new Error(`Family account "${familyAccountId}" no longer exists.`);
                }
                if (ledgerAccount === undefined) {
                    throw new Error(`Ledger account "${investmentAccountId}" no longer exists.`);
                }
                if (familyAccount.currency !== ledgerAccount.currency) {
                    throw new Error(
                        `Cannot link: family account "${familyAccount.name}" is ${familyAccount.currency} and ledger account "${ledgerAccount.name}" is ${ledgerAccount.currency}. Linked accounts must share a currency.`,
                    );
                }
                const note = $('#account-linking-note').value.trim();
                const link = createAccountLink({
                    id: crypto.randomUUID(),
                    familyAccountId,
                    investmentAccountId,
                    linkedAt: new Date().toISOString(),
                    linkedBy: by,
                    ...(note === '' ? {} : { note }),
                });
                validateAccountLinkCollection([...links, link], {
                    familyAccountIds: new Set(familyAccounts.map((account) => account.id)),
                    investmentAccountIds: new Set(ledgerAccounts.map((account) => account.id)),
                });
                saveStoredLinks([...links, link]);
                $('#account-linking-form').reset();
                announceWorkspaceUpdated(window, [ACCOUNT_LINKS_STORAGE_KEY]);
                $('#account-linking-status').textContent =
                    `Ledger account "${ledgerAccount.name}" is now linked to family account "${familyAccount.name}". Its positions and cash are included in the portfolio snapshot.`;
            }).catch((error) => {
                showError(error instanceof Error ? error.message : 'The link could not be saved.');
            });
        } catch (error) {
            showError(error instanceof Error ? error.message : 'The link could not be saved.');
        }
    });
    $('#account-linking-file').addEventListener('change', async (event) => {
        const file = event.currentTarget.files?.[0];
        if (!file) return;
        if (file.size > 10 * 1024 * 1024) {
            showError('Account links JSON exceeds the 10 MiB import limit.');
            return;
        }
        try {
            $('#account-linking-json').value = await file.text();
        } catch {
            showError('The selected account links file could not be read.');
        }
    });
    $('#account-linking-import-form').addEventListener('submit', (event) => {
        event.preventDefault();
        try {
            if (!privateWorkspace()) {
                throw new Error(
                    'Account linking is available only in the local private workspace.',
                );
            }
            const incoming = parseAccountLinkCollection($('#account-linking-json').value);
            const stored = readStoredLinks();
            const known = new Set(stored.map((item) => item.id));
            const fresh = incoming.filter((item) => !known.has(item.id));
            const merged = [...stored, ...fresh];
            validateAccountLinkCollection(merged);
            saveStoredLinks(merged);
            $('#account-linking-json').value = '';
            $('#account-linking-file').value = '';
            announceWorkspaceUpdated(window, [ACCOUNT_LINKS_STORAGE_KEY]);
            $('#account-linking-status').textContent =
                fresh.length === 0
                    ? 'Every link in the pasted collection is already stored; nothing new was recorded.'
                    : `${fresh.length} new account link(s) recorded. A link whose pair already has a record is rejected, so no pair is recorded twice.`;
        } catch (error) {
            showError(error instanceof Error ? error.message : 'Account links import failed.');
        }
    });
    $('#account-linking-export-json').addEventListener('click', () => {
        try {
            if (!privateWorkspace()) return;
            const links = readStoredLinks();
            download(
                'pfo-account-links.json',
                serializeAccountLinkCollection(links),
                'application/json;charset=utf-8',
            );
        } catch (error) {
            showError(error instanceof Error ? error.message : 'The account links export failed.');
        }
    });
    $('#account-linking-download-raw').addEventListener('click', () => {
        if (!privateWorkspace()) return;
        const raw = readStoredLinksRaw();
        if (raw === null) return;
        download('pfo-account-links.raw.json', raw, 'application/json;charset=utf-8');
    });
    onWorkspaceUpdated(
        [ACCOUNT_LINKS_STORAGE_KEY, ...Object.values(LEDGER_KEYS), REGISTRY_KEY], render);
    render();
}
if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', initialize, { once: true });
else initialize();
