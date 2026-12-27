/**
 * Mission 6 dashboard views — browser wiring for the Net worth,
 * Family wealth, Import management, Research, Reports and Settings
 * sections.
 *
 * Every view renders from validated local data or a validated server
 * response, and every view has explicit loading, empty, success and
 * error states. Local-data views read browser storage; server-backed
 * views fetch same-origin from the loopback-only dashboard server.
 * Anything that cannot be computed or reached is shown as
 * unavailable with the reason — never estimated and never faked.
 * The dashboard still binds to this computer only (127.0.0.1).
 */

import {
    IMPORT_ROUTES,
    MISSION6_STORAGE_KEYS,
    groupImportRoutes,
    buildNetWorthSummary,
    buildReportsAvailability,
    checkStorageHealth,
    summarizeDatasets,
    summarizePaperPortfolios,
} from './mission6-view-data.js';
import { IMPORT_HISTORY_KEY, clearImportHistory, readImportHistory } from './import-history.js';
import { noteCollectionBaseline, readJsonArray } from './storage.js';
import { readSavedGoals } from './goals-storage.js';
import { validateHistoricalSnapshots } from './historical-snapshots.js';
import { sharedWorkspaceSnapshot } from './workspace-snapshot.js';
import { confirmInPage } from './confirm-dialog.js';

const RECORDS_STORAGE_KEY = 'pfo-os.dashboard.private.v1';
const SNAPSHOTS_STORAGE_KEY = 'pfo-os.historical-snapshots.v1';
const INVESTMENT_STORAGE_KEYS = {
    investmentAccounts: 'pfo-os.investment-accounts.v1',
    investmentInstruments: 'pfo-os.investment-instruments.v1',
    investmentTransactions: 'pfo-os.investment-transactions.v1',
    investmentValuations: 'pfo-os.investment-valuations.v1',
};

const $ = (selector) => document.querySelector(selector);
const money = (value) =>
    new Intl.NumberFormat('en-IN', {
        style: 'currency',
        currency: 'INR',
        maximumFractionDigits: 0,
    }).format(value);
const moneyPaise = (minorUnits) =>
    new Intl.NumberFormat('en-IN', {
        style: 'currency',
        currency: 'INR',
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    }).format(minorUnits / 100);
const percent = (value) =>
    new Intl.NumberFormat('en-IN', {
        maximumFractionDigits: 1,
    }).format(value * 100) + '%';
const escapeHtml = (value) =>
    String(value)
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');

function setText(node, text) {
    if (node) node.textContent = text;
}

function show(node, visible) {
    if (node) node.hidden = !visible;
}

function countStoredArray(key) {
    try {
        if (localStorage.getItem(key) === null) return { ok: true, count: 0 };
        const parsed = sharedWorkspaceSnapshot().read(key, []);
        if (!Array.isArray(parsed)) return { ok: false, count: 0 };
        return { ok: true, count: parsed.length };
    } catch {
        return { ok: false, count: 0 };
    }
}

function readPrivateRecords() {
    const seenIds = new Set();
    const result = readJsonArray(localStorage, RECORDS_STORAGE_KEY, (record) => {
        if (
            !record ||
            typeof record.id !== 'string' ||
            record.id.trim() === '' ||
            seenIds.has(record.id) ||
            typeof record.name !== 'string' ||
            record.name.trim() === '' ||
            typeof record.category !== 'string' ||
            record.category.trim() === '' ||
            !['asset', 'liability'].includes(record.type) ||
            !Number.isFinite(record.value) ||
            record.value < 0
        ) {
            return false;
        }
        seenIds.add(record.id);
        return true;
    });
    return result;
}

function readSnapshots() {
    const result = readJsonArray(localStorage, SNAPSHOTS_STORAGE_KEY, () => true);
    if (!result.ok) return { ok: false, snapshots: [] };
    try {
        return { ok: true, snapshots: validateHistoricalSnapshots(result.records, 'INR') };
    } catch {
        return { ok: false, snapshots: [] };
    }
}

async function fetchJson(path) {
    let response;
    try {
        response = await fetch(path, { credentials: 'same-origin' });
    } catch {
        throw new Error(
            'The local dashboard server could not be reached. Check that it is running.',
        );
    }
    let payload = null;
    try {
        payload = await response.json();
    } catch {
        // A non-JSON error body carries no usable detail.
    }
    if (!response.ok) {
        if (response.status === 401) {
            throw new Error(
                'The operator-token gate is on and this browser is not signed in. Sign in with the operator token in the local-database panel.',
            );
        }
        if (response.status === 503) {
            throw new Error(payload?.error ?? 'This server capability is not enabled.');
        }
        throw new Error(payload?.error ?? 'Request failed with status ' + response.status + '.');
    }
    if (!payload || typeof payload !== 'object') {
        throw new Error('The local server returned a response that could not be used.');
    }
    return payload;
}

function renderNetWorth() {
    const status = $('#net-worth-status');
    const error = $('#net-worth-error');
    const empty = $('#net-worth-empty');
    const content = $('#net-worth-content');
    if (!status || !content) return;
    setText(status, 'Loading net worth…');
    show(error, false);
    show(empty, false);
    show(content, false);
    const recordsResult = readPrivateRecords();
    const snapshotsResult = readSnapshots();
    if (!recordsResult.ok || !snapshotsResult.ok) {
        setText(status, 'Unavailable');
        setText(
            error,
            'Saved workspace data could not be safely read. It has been left untouched — import a valid backup to recover this workspace before editing.',
        );
        show(error, true);
        return;
    }
    let summary;
    try {
        summary = buildNetWorthSummary(recordsResult.records, snapshotsResult.snapshots);
    } catch (failure) {
        setText(status, 'Unavailable');
        setText(
            error,
            failure instanceof Error
                ? failure.message
                : 'Net worth could not be calculated from the saved records.',
        );
        show(error, true);
        return;
    }
    if (summary.recordCount === 0) {
        setText(status, 'No records yet');
        show(empty, true);
        return;
    }
    setText(status, summary.recordCount + (summary.recordCount === 1 ? ' record' : ' records'));
    setText($('#net-worth-total'), money(summary.netWorth));
    setText($('#net-worth-assets'), money(summary.assets));
    setText($('#net-worth-liabilities'), money(summary.liabilities));
    setText(
        $('#net-worth-asset-count'),
        summary.assetCount + (summary.assetCount === 1 ? ' asset' : ' assets'),
    );
    setText(
        $('#net-worth-liability-count'),
        summary.liabilityCount + (summary.liabilityCount === 1 ? ' liability' : ' liabilities'),
    );
    const trend = $('#net-worth-trend');
    if (summary.latestSnapshot) {
        const latest = summary.latestSnapshot;
        const date = new Intl.DateTimeFormat('en-IN', {
            dateStyle: 'medium',
            timeZone: 'UTC',
        }).format(new Date(latest.date + 'T00:00:00Z'));
        let text =
            'Latest captured snapshot: ' + date + ' — net worth ' + money(latest.netWorth) + '.';
        if (latest.netWorthChange !== null && latest.netWorthChangePercent !== null) {
            text +=
                ' Change since the previous snapshot: ' +
                (latest.netWorthChange < 0 ? '−' : '+') +
                money(Math.abs(latest.netWorthChange)) +
                ' (' +
                (latest.netWorthChangePercent < 0 ? '−' : '+') +
                percent(Math.abs(latest.netWorthChangePercent) / 100).replace('%', '') +
                '%).';
        } else {
            text += ' No earlier snapshot to compare against — gaps are never interpolated.';
        }
        setText(trend, text);
    } else {
        setText(
            trend,
            'No historical snapshot captured yet. Capture one in the History section to track net worth over time; missing years are never estimated.',
        );
    }
    const rows = $('#net-worth-category-rows');
    const categoriesEmpty = $('#net-worth-categories-empty');
    if (rows) {
        rows.replaceChildren();
        for (const entry of summary.byCategory) {
            const row = document.createElement('tr');
            const type = document.createElement('td');
            type.textContent = entry.type === 'asset' ? 'Asset' : 'Liability';
            const category = document.createElement('td');
            category.textContent = entry.category;
            const value = document.createElement('td');
            value.className = 'align-right';
            value.textContent = money(entry.value);
            const share = document.createElement('td');
            share.className = 'align-right';
            share.textContent = entry.share === null ? '—' : percent(entry.share);
            row.append(type, category, value, share);
            rows.append(row);
        }
        show(categoriesEmpty, summary.byCategory.length === 0);
    }
    show(content, true);
}

function renderFamilyWealthRealCounts() {
    const counts = {};
    for (const [collection, key] of Object.entries(INVESTMENT_STORAGE_KEYS)) {
        counts[collection] = countStoredArray(key);
    }
    const setCount = (id, result, singular, plural) => {
        const node = $(id);
        if (!node) return;
        node.textContent = result.ok
            ? result.count + ' ' + (result.count === 1 ? singular : plural)
            : 'Unavailable — saved data could not be read';
    };
    setCount('#family-wealth-accounts', counts.investmentAccounts, 'account', 'accounts');
    setCount(
        '#family-wealth-instruments',
        counts.investmentInstruments,
        'instrument',
        'instruments',
    );
    setCount(
        '#family-wealth-transactions',
        counts.investmentTransactions,
        'transaction',
        'transactions',
    );
    setCount('#family-wealth-valuations', counts.investmentValuations, 'valuation', 'valuations');
    return counts;
}

async function renderFamilyWealth() {
    const status = $('#family-wealth-status');
    const error = $('#family-wealth-error');
    const list = $('#family-wealth-paper');
    const empty = $('#family-wealth-paper-empty');
    if (!status || !list) return;
    renderFamilyWealthRealCounts();
    setText(status, 'Loading paper portfolios…');
    show(error, false);
    show(empty, false);
    list.replaceChildren();
    try {
        const portfolios = summarizePaperPortfolios(
            await fetchJson('/api/v1/backtesting/paper-portfolios'),
        );
        if (portfolios.length === 0) {
            setText(status, 'No paper portfolios');
            show(empty, true);
            return;
        }
        setText(
            status,
            portfolios.length +
                (portfolios.length === 1 ? ' paper portfolio' : ' paper portfolios'),
        );
        for (const portfolio of portfolios) {
            const card = document.createElement('article');
            card.className = 'saved-goal-card';
            const asOf = new Intl.DateTimeFormat('en-IN', {
                dateStyle: 'medium',
                timeStyle: 'short',
            }).format(new Date(portfolio.asOf));
            card.innerHTML =
                '<div class="saved-goal-heading"><div><h4>' +
                escapeHtml(portfolio.paperAccountId) +
                '</h4><p class="saved-goal-meta">As of ' +
                escapeHtml(asOf) +
                '</p></div></div>' +
                '<div class="saved-goal-progress"><span>Portfolio value (hybrid cash-adjusted: virtual cash + holdings; not a verified market price)</span><strong>' +
                escapeHtml(moneyPaise(portfolio.portfolioValueMinorUnits)) +
                '</strong></div>' +
                '<p class="saved-goal-meta">Virtual cash (cash component) ' +
                escapeHtml(moneyPaise(portfolio.cashMinorUnits)) +
                ' · Holdings (holdings component) ' +
                escapeHtml(moneyPaise(portfolio.holdingsValueMinorUnits)) +
                ' · ' +
                portfolio.positionCount +
                (portfolio.positionCount === 1 ? ' position' : ' positions') +
                ' · ' +
                portfolio.openOrderCount +
                (portfolio.openOrderCount === 1 ? ' open order' : ' open orders') +
                '</p>';
            list.append(card);
        }
    } catch (failure) {
        setText(status, 'Unavailable');
        setText(
            error,
            failure instanceof Error ? failure.message : 'Paper portfolios could not be listed.',
        );
        show(error, true);
    }
}

function renderImportChooser() {
    const chooser = $('#import-chooser-groups');
    if (!chooser) return;
    chooser.replaceChildren();
    for (const group of groupImportRoutes()) {
        const section = document.createElement('section');
        section.className = 'import-chooser-group';
        section.setAttribute('aria-labelledby', 'import-chooser-' + group.id + '-heading');
        const heading = document.createElement('h4');
        heading.id = 'import-chooser-' + group.id + '-heading';
        heading.textContent = group.title;
        const prompt = document.createElement('p');
        prompt.className = 'import-chooser-prompt';
        prompt.textContent = group.prompt;
        const cards = document.createElement('div');
        cards.className = 'import-chooser-cards';
        for (const route of group.routes) {
            const card = document.createElement('article');
            card.className = 'import-chooser-card';
            const name = document.createElement('strong');
            name.textContent = route.name;
            const format = document.createElement('p');
            format.textContent = route.format + ' → ' + route.destination;
            const note = document.createElement('p');
            note.textContent = route.note;
            const link = document.createElement('a');
            link.href = route.anchor;
            link.className = 'import-chooser-link';
            // Distinct accessible name per route: a screen-reader
            // link list must not be eighteen identical entries.
            link.textContent = 'Open importer: ' + route.name + ' →';
            card.append(name, format, note, link);
            cards.append(card);
        }
        section.append(heading, prompt, cards);
        chooser.append(section);
    }
}

function renderImportManagement() {
    renderImportChooser();
    const rows = $('#import-routes-rows');
    if (rows) {
        rows.replaceChildren();
        for (const route of IMPORT_ROUTES) {
            const row = document.createElement('tr');
            const name = document.createElement('td');
            const strong = document.createElement('strong');
            strong.textContent = route.name;
            name.append(strong);
            const format = document.createElement('td');
            format.textContent = route.format;
            const destination = document.createElement('td');
            destination.textContent = route.destination;
            const action = document.createElement('td');
            const link = document.createElement('a');
            link.href = route.anchor;
            link.textContent = 'Open importer: ' + route.name;
            action.append(link);
            const note = document.createElement('td');
            note.textContent = route.note;
            row.append(name, format, destination, action, note);
            rows.append(row);
        }
    }
    renderImportHistory();
}

function renderImportHistory() {
    const status = $('#import-history-status');
    const list = $('#import-history-list');
    const empty = $('#import-history-empty');
    const clearButton = $('#import-history-clear');
    if (!list) return;
    const result = readImportHistory(localStorage);
    list.replaceChildren();
    if (!result.ok) {
        setText(
            status,
            'Import history is unreadable — the stored log is corrupt. It has been left untouched; clear it to start a fresh log.',
        );
        show(empty, false);
        if (clearButton) clearButton.disabled = false;
        return;
    }
    if (result.entries.length === 0) {
        setText(status, 'No imports recorded yet');
        show(empty, true);
        if (clearButton) clearButton.disabled = true;
        return;
    }
    setText(
        status,
        result.entries.length +
            (result.entries.length === 1 ? ' import recorded' : ' imports recorded'),
    );
    show(empty, false);
    if (clearButton) clearButton.disabled = false;
    for (const entry of result.entries) {
        const item = document.createElement('article');
        item.className = 'saved-goal-card';
        const when = new Intl.DateTimeFormat('en-IN', {
            dateStyle: 'medium',
            timeStyle: 'short',
        }).format(new Date(entry.recordedAt));
        item.innerHTML =
            '<div class="saved-goal-heading"><div><h4>' +
            escapeHtml(entry.label) +
            '</h4><p class="saved-goal-meta">' +
            escapeHtml(entry.kind) +
            ' · ' +
            escapeHtml(when) +
            '</p></div>' +
            '<span class="saved-goal-status ' +
            (entry.status === 'success' ? 'complete' : 'overdue') +
            '">' +
            (entry.status === 'success' ? 'Imported' : 'Failed') +
            '</span></div>' +
            (entry.detail ? '<p class="saved-goal-meta">' + escapeHtml(entry.detail) + '</p>' : '');
        list.append(item);
    }
}

async function renderResearch() {
    const status = $('#research-status');
    const detail = $('#research-detail');
    const list = $('#research-datasets');
    const empty = $('#research-empty');
    if (!status || !list) return;
    setText(status, 'Loading datasets…');
    setText(detail, 'Checking the local historical dataset catalog.');
    show(empty, false);
    list.replaceChildren();
    try {
        const datasets = summarizeDatasets(await fetchJson('/api/v1/backtesting/datasets'));
        if (datasets.length === 0) {
            setText(status, 'No datasets');
            setText(
                detail,
                'The catalog is empty. Import an NSE daily OHLCV CSV in the Backtesting data section to begin research.',
            );
            show(empty, true);
            return;
        }
        setText(status, datasets.length + (datasets.length === 1 ? ' dataset' : ' datasets'));
        setText(
            detail,
            'Immutable dataset versions catalogued locally. Simulations run from these datasets in the Simulation runs section; importing alone never runs a strategy.',
        );
        for (const dataset of datasets) {
            const card = document.createElement('article');
            card.className = 'saved-goal-card';
            card.innerHTML =
                '<div class="saved-goal-heading"><div><h4>' +
                escapeHtml(dataset.instrumentName) +
                '</h4><p class="saved-goal-meta">' +
                escapeHtml(dataset.id) +
                ' · version ' +
                dataset.version +
                ' · interval ' +
                escapeHtml(dataset.interval) +
                '</p></div></div>' +
                (dataset.instrumentSymbol
                    ? '<p class="saved-goal-meta">Symbol ' +
                      escapeHtml(dataset.instrumentSymbol) +
                      '</p>'
                    : '');
            list.append(card);
        }
    } catch (failure) {
        setText(status, 'Unavailable');
        setText(
            detail,
            failure instanceof Error ? failure.message : 'Dataset catalog could not be listed.',
        );
    }
}

async function checkResearchIntegrity() {
    const result = $('#research-integrity-result');
    const button = $('#research-integrity');
    if (!result) return;
    if (button) button.disabled = true;
    setText(result, 'Checking storage integrity…');
    try {
        const payload = await fetchJson('/api/v1/backtesting/integrity');
        const messages = Array.isArray(payload.messages) ? payload.messages.join(' · ') : '';
        setText(
            result,
            payload.ok
                ? 'Integrity verified.' + (messages ? ' ' + messages : '')
                : 'Integrity issues detected.' + (messages ? ' ' + messages : ''),
        );
    } catch (failure) {
        setText(
            result,
            failure instanceof Error ? failure.message : 'Integrity check could not complete.',
        );
    } finally {
        if (button) button.disabled = false;
    }
}

function countFindingsLogEntries() {
    // The findings log is stored as one JSON object with an `entries`
    // array, not as an array of records.
    try {
        if (localStorage.getItem('pfo-os.ledger-reconciliation-findings-log.v1') === null) return 0;
        const parsed = sharedWorkspaceSnapshot()
            .read('pfo-os.ledger-reconciliation-findings-log.v1');
        return Array.isArray(parsed?.entries) ? parsed.entries.length : 0;
    } catch {
        return 0;
    }
}

function reportCounts() {
    const goals = readSavedGoals(localStorage);
    return {
        records: countStoredArray(RECORDS_STORAGE_KEY).count,
        goals: goals.ok ? goals.records.length : 0,
        snapshots: countStoredArray(SNAPSHOTS_STORAGE_KEY).count,
        cashFlowEntries: countStoredArray('pfo-os.cash-flow.v1').count,
        investmentAccounts: countStoredArray(INVESTMENT_STORAGE_KEYS.investmentAccounts).count,
        investmentTransactions: countStoredArray(INVESTMENT_STORAGE_KEYS.investmentTransactions)
            .count,
        findingsLogEntries: countFindingsLogEntries(),
        backtestingEnabled: null,
    };
}

async function renderReports() {
    const status = $('#reports-status');
    const rows = $('#reports-rows');
    if (!rows) return;
    const counts = reportCounts();
    setText(status, 'Checking report availability…');
    try {
        const payload = await fetchJson('/api/v1/backtesting/datasets');
        counts.backtestingEnabled = Array.isArray(payload.datasets);
    } catch {
        // A 503 means backtesting storage is not enabled; a 401 means
        // the gate is on and this browser is not signed in. Either
        // way the server-backed reports are unavailable, and the
        // local reports below are unaffected.
        counts.backtestingEnabled = false;
    }
    let availability;
    try {
        availability = buildReportsAvailability(counts);
    } catch {
        setText(status, 'Unavailable');
        rows.replaceChildren();
        return;
    }
    const available = availability.filter((row) => row.status === 'available').length;
    setText(status, available + ' of ' + availability.length + ' reports ready to download');
    rows.replaceChildren();
    for (const row of availability) {
        const tr = document.createElement('tr');
        const name = document.createElement('td');
        const strong = document.createElement('strong');
        strong.textContent = row.name;
        name.append(strong);
        const description = document.createElement('td');
        description.textContent = row.description;
        const state = document.createElement('td');
        state.textContent =
            row.status === 'available'
                ? 'Available'
                : row.status === 'needs-data'
                  ? 'Needs data'
                  : row.status === 'needs-calculation'
                    ? 'Needs calculation'
                    : 'Unavailable';
        const reason = document.createElement('td');
        reason.textContent = row.reason;
        const action = document.createElement('td');
        const link = document.createElement('a');
        link.href = row.anchor;
        link.textContent = 'Open section';
        action.append(link);
        tr.append(name, description, state, reason, action);
        rows.append(tr);
    }
}

async function renderSettings() {
    const workspace = $('#settings-workspace');
    if (workspace) {
        const label = $('#workspace-label');
        const isPrivate = label?.textContent.includes('PRIVATE') === true;
        workspace.textContent = isPrivate
            ? 'Private workspace: records are stored in this browser on this computer only.'
            : 'Sample workspace: the figures shown are fictional examples. Switch to your private workspace from the overview to enter your own records.';
    }
    const storageRows = $('#settings-storage-rows');
    if (storageRows) {
        storageRows.replaceChildren();
        for (const entry of checkStorageHealth(localStorage, MISSION6_STORAGE_KEYS)) {
            const row = document.createElement('tr');
            const label = document.createElement('td');
            label.textContent = entry.label;
            const state = document.createElement('td');
            state.textContent =
                entry.status === 'ok'
                    ? 'Saved data present'
                    : entry.status === 'empty'
                      ? 'Empty'
                      : 'Corrupt — left untouched';
            row.append(label, state);
            storageRows.append(row);
        }
    }
    const databaseStatus = $('#settings-database-status');
    if (databaseStatus) {
        setText(databaseStatus, 'Checking local database…');
        try {
            const payload = await fetchJson('/api/v1/database/status');
            const detail =
                typeof payload === 'object' && payload !== null
                    ? Object.entries(payload)
                          .map(([key, value]) => key + ': ' + String(value))
                          .join(' · ')
                    : '';
            setText(
                databaseStatus,
                detail
                    ? 'Local database: ' + detail
                    : 'Local database status is available in the local-database panel.',
            );
        } catch (failure) {
            setText(
                databaseStatus,
                failure instanceof Error
                    ? failure.message
                    : 'Local database status is unavailable.',
            );
        }
    }
    const authStatus = $('#settings-auth-status');
    if (authStatus) {
        setText(authStatus, 'Checking operator authentication…');
        try {
            const status = await fetchJson('/api/v1/auth/status');
            if (!status.operatorAuthEnabled) {
                setText(
                    authStatus,
                    'Operator authentication is off (opt-in, confirmed by owner ruling 6A on 2026-12-19): the local API is loopback-only with no login until the operator enables the gate — see docs/architecture/IPM-08-AUTHENTICATED-DASHBOARD.md.',
                );
            } else {
                try {
                    const session = await fetchJson('/api/v1/auth/session');
                    setText(
                        authStatus,
                        session.authenticated
                            ? 'Operator authentication is ON and this browser is signed in' +
                                  (session.expiresAt
                                      ? ' — the session expires at ' +
                                        new Date(session.expiresAt).toLocaleString() +
                                        '.'
                                      : '.') +
                                  ' Sign out from the local-database panel.'
                            : 'Operator authentication is ON and this browser is not signed in. Sign in with the operator token in the local-database panel.',
                    );
                } catch (failure) {
                    setText(
                        authStatus,
                        failure instanceof Error
                            ? failure.message
                            : 'Operator session state is unavailable.',
                    );
                }
            }
        } catch {
            setText(
                authStatus,
                'Operator authentication status is unavailable — local API access may be restricted.',
            );
        }
    }
}

export function initializeMission6Views() {
    if (
        !$('#net-worth-view') &&
        !$('#family-wealth') &&
        !$('#import-management') &&
        !$('#research') &&
        !$('#reports') &&
        !$('#settings')
    ) {
        return;
    }
    renderNetWorth();
    renderFamilyWealth();
    renderImportManagement();
    renderResearch();
    renderReports();
    renderSettings();
    const emptyAdd = $('#net-worth-empty-add');
    if (emptyAdd) {
        emptyAdd.addEventListener('click', () => {
            $('#add-record-button')?.click();
        });
    }
    const openConsolidated = $('#family-wealth-open-consolidated');
    if (openConsolidated) {
        openConsolidated.addEventListener('click', () => {
            const target = $('#investment-portfolio-overview');
            const loadButton = $('#investment-consolidated-load');
            if (target) target.scrollIntoView({ behavior: 'auto', block: 'start' });
            if (loadButton) loadButton.click();
        });
    }
    const clearHistory = $('#import-history-clear');
    if (clearHistory) {
        clearHistory.addEventListener('click', async () => {
            // Wave M1: baseline the log so entries recorded while
            // the dialog is open (an import completing, another
            // tab) are not cleared unseen; re-render instead so
            // the operator confirms against the current log.
            const historyBaseline = localStorage.getItem(IMPORT_HISTORY_KEY);
            const confirmed = await confirmInPage(
                'Clear the import history log? This removes only the log of past imports, never any financial data.',
                {
                    title: 'Clear import history',
                    confirmLabel: 'Clear import history',
                    armedLabel: 'Confirm history clear — click again within 15 seconds',
                },
            );
            if (!confirmed) return;
            if (localStorage.getItem(IMPORT_HISTORY_KEY) !== historyBaseline) {
                renderImportHistory();
                return;
            }
            // Wave O1: the confirmed log is exactly historyBaseline,
            // so sync the guard baseline to it before clearing. The
            // render-time baseline may predate an entry recorded
            // since (own import or another tab, both seen and
            // confirmed against above); without this the guarded
            // removal refused silently and the clear did nothing.
            // Divergence after this point still refuses.
            noteCollectionBaseline(localStorage, IMPORT_HISTORY_KEY, historyBaseline);
            if (clearImportHistory(localStorage)) renderImportHistory();
        });
    }
    const integrityButton = $('#research-integrity');
    if (integrityButton) {
        integrityButton.addEventListener('click', () => {
            void checkResearchIntegrity();
        });
    }
    const refreshSettings = $('#settings-refresh');
    if (refreshSettings) {
        refreshSettings.addEventListener('click', () => {
            void renderSettings();
        });
    }
    window.addEventListener('pfo:workspace-updated', () => {
        renderNetWorth();
        renderFamilyWealthRealCounts();
        renderImportHistory();
        void renderReports();
    });
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initializeMission6Views, { once: true });
} else {
    initializeMission6Views();
}
