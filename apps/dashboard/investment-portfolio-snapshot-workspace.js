/**
 * Portfolio snapshot workspace (Mission 8): dashboard UI for the
 * canonical portfolio snapshot (`buildPortfolioSnapshot` in
 * `@pfo/analytics`) and its HTML report
 * (`PortfolioSnapshotReport` in `@pfo/reports`).
 *
 * The snapshot is computed, never fetched: the adapter in
 * `investment-portfolio-snapshot.js` assembles the input from the
 * dashboard ledger, the family registry, the investment cash ledger
 * and the exposure classifications. Anything that cannot be
 * classified or linked is excluded from the input and listed with
 * the exact reason, and the figures are labelled as covering only
 * the included items.
 *
 * Family data comes from the server family record first
 * (`GET /api/v1/family-wealth` — the live UI-managed record,
 * liabilities included since Mission 9 sequence 5); when no server
 * record exists, the localStorage family registry (populated only
 * by backup restore) is used instead, and the view states which
 * source was used. Only a server record written before liabilities
 * entered it falls back to mirrored liabilities. The two stores are
 * never merged silently.
 *
 * The analytics and reports modules are generated runtime copies
 * (see `scripts/dashboard/prepare-calculators.mjs`); they are loaded
 * with dynamic `import()` inside try/catch, so a missing runtime
 * file becomes a friendly error state, not a page error.
 *
 * Private-workspace only for the build (the snapshot reads private
 * ledger data); the as-of date and the rendered result are local.
 */
import { buildPortfolioSnapshotInput } from './investment-portfolio-snapshot.js';
import { partitionStoredCorporateActionsForPortfolio, readStoredCorporateActions, unappliedCorporateActionListWarnings } from './investment-corporate-actions.js';
import {
    ACCOUNT_LINKS_STORAGE_KEY,
    mergeAccountLinkCollections,
    validateAccountLinkCollection,
} from './account-linking.js';
import { familyRegistryCollectionsFromServerRecord } from './family-registry.js';
import { formatInrPaise, formatPercent } from './ux-toolkit.js';
import { sharedWorkspaceSnapshot } from './workspace-snapshot.js';
import { noteCollectionBaseline, writeCollectionGuarded } from './storage.js';

const LEDGER_KEYS = {
    investmentAccounts: 'pfo-os.investment-accounts.v1',
    investmentInstruments: 'pfo-os.investment-instruments.v1',
    investmentTransactions: 'pfo-os.investment-transactions.v1',
    investmentValuations: 'pfo-os.investment-valuations.v1',
};
const CASH_KEYS = {
    investmentCashAccounts: 'pfo-os.investment-cash-accounts.v1',
    investmentCashMovements: 'pfo-os.investment-cash-movements.v1',
    investmentCashTransfers: 'pfo-os.investment-cash-transfers.v1',
    investmentCashStatements: 'pfo-os.investment-cash-statements.v1',
};
const CLASSIFICATIONS_KEY = 'pfo-os.investment-exposure-classifications.v1';
const REGISTRY_KEY = 'pfo-os.family-registry.v1';
const $ = (selector) => document.querySelector(selector);
let latestSnapshot = null;
let latestAsOf = null;

function privateWorkspace() {
    return $('#workspace-label')?.textContent.includes('PRIVATE') === true;
}

function readJsonArray(key) {
    const parsed = sharedWorkspaceSnapshot().read(key, []);
    if (!Array.isArray(parsed)) throw new Error(`Saved ${key} data is not a collection.`);
    return parsed;
}

function readLedger() {
    const collections = {};
    for (const [name, key] of Object.entries(LEDGER_KEYS)) {
        collections[name] = readJsonArray(key);
    }
    return collections;
}

function readCashLedger() {
    const collections = {};
    for (const [name, key] of Object.entries(CASH_KEYS)) {
        collections[name] = readJsonArray(key);
    }
    return collections;
}

function readClassifications() {
    return readJsonArray(CLASSIFICATIONS_KEY);
}

// Links resolve from the canonical server record merged with the
// localStorage mirror (Mission 9 sequence 5): the mirror alone is
// origin-scoped, so after a server restart on a new port it is
// absent while the server record holds the links. The append-only
// merge keeps every tombstone from both sides; an unreachable
// server falls back to the mirror. An unreadable or invalid link
// collection is a friendly error, never a page error.
async function readLinks() {
    // Baseline before the async server fetch: a mirror write from
    // another tab during the fetch must not be overwritten by the
    // merged mirror refresh below.
    noteCollectionBaseline(localStorage, ACCOUNT_LINKS_STORAGE_KEY);
    let mirrored = [];
    if (localStorage.getItem(ACCOUNT_LINKS_STORAGE_KEY) !== null) {
        try {
            mirrored = sharedWorkspaceSnapshot().read(ACCOUNT_LINKS_STORAGE_KEY, []);
        } catch (error) {
            throw new Error('Saved account links are not valid JSON. Fix them in Account linking or restore a backup.', { cause: error });
        }
        try {
            validateAccountLinkCollection(mirrored);
        } catch (error) {
            throw new Error(`Saved account links are invalid: ${error instanceof Error ? error.message : 'unknown error'}. Fix them in Account linking or restore a backup.`, { cause: error });
        }
    }
    let response;
    try {
        response = await fetch('/api/v1/account-links', { headers: { Accept: 'application/json' } });
    } catch {
        return mirrored;
    }
    if (!response.ok) {
        throw new Error(`The server account links could not be read (HTTP ${response.status}); the snapshot was not built from a stale link mirror.`);
    }
    const stored = await response.json().catch(() => null);
    if (stored === null) {
        throw new Error('The server account links could not be read; the snapshot was not built from a stale link mirror.');
    }
    const merged = mergeAccountLinkCollections(mirrored, stored.accountLinks ?? []);
    try {
        writeCollectionGuarded(localStorage, ACCOUNT_LINKS_STORAGE_KEY, JSON.stringify(merged), 'Account links');
    } catch { /* mirror refresh is best effort; the merged set is used either way */ }
    return merged;
}

async function readRegistry() {
    try {
        const response = await fetch('/api/v1/family-wealth');
        if (response.ok) {
            const stored = await response.json();
            const record = stored.record;
            if (record === null || typeof record !== 'object') {
                throw new Error('The server family record is not an object.');
            }
            // Canonical resolution, same as payload assembly: the
            // server record (liabilities included) is authoritative;
            // only an older record without a liabilities key falls
            // back to the mirrored liabilities. Validation is strict
            // either way — a dangling liability fails the build with
            // its reason instead of being silently dropped.
            let mirror = null;
            try {
                mirror = sharedWorkspaceSnapshot().read(REGISTRY_KEY);
            } catch { mirror = null; }
            return {
                source: 'server family record (the live UI-managed record)',
                registry: familyRegistryCollectionsFromServerRecord(record, mirror),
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
    const stored = sharedWorkspaceSnapshot().read(REGISTRY_KEY);
    return {
        source: 'localStorage family registry (populated by backup restore; liabilities included)',
        registry: stored,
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
    $('#investment-portfolio-snapshot-error').textContent = message;
    $('#investment-portfolio-snapshot-error').hidden = false;
}

function formatMetric(metric) {
    if (metric === null || metric === undefined || metric.value === null) {
        return 'Unavailable' + (metric?.unavailableReason ? `: ${metric.unavailableReason}` : '');
    }
    return formatInrPaise(metric.value);
}

function renderAllocation(title, allocation, unavailableReason) {
    const container = document.createElement('div');
    const heading = document.createElement('h4');
    heading.textContent = title;
    container.append(heading);
    if (allocation === null) {
        const note = document.createElement('p');
        note.textContent = `Unavailable: ${unavailableReason ?? 'no reason recorded.'}`;
        container.append(note);
        return container;
    }
    const total = document.createElement('p');
    total.textContent = `Total ${formatInrPaise(allocation.totalValueMinorUnits)}`;
    container.append(total);
    const table = document.createElement('table');
    table.className = 'table';
    const head = document.createElement('tr');
    for (const label of ['Row', 'Value', 'Weight']) {
        const cell = document.createElement('th');
        cell.textContent = label;
        head.append(cell);
    }
    table.append(head);
    for (const row of allocation.rows) {
        const tr = document.createElement('tr');
        const labelCell = document.createElement('td');
        labelCell.textContent = row.label ?? row.key ?? row.assetClass;
        const valueCell = document.createElement('td');
        valueCell.textContent = formatInrPaise(row.valueMinorUnits);
        const weightCell = document.createElement('td');
        weightCell.textContent = formatPercent(row.weight);
        tr.append(labelCell, valueCell, weightCell);
        table.append(tr);
    }
    container.append(table);
    return container;
}

function renderSnapshot(snapshot, excluded, notes, source) {
    const family = snapshot.familyWealth.family;
    $('#investment-portfolio-snapshot-source').textContent =
        `Family data from the ${source}. As of ${snapshot.asOf.slice(0, 10)}. ` +
        'Figures cover only the included items listed below; excluded items are not part of any figure shown.';
    $('#investment-portfolio-snapshot-net-worth').textContent =
        `Verified net worth: ${formatMetric(family.netWorthVerified)}`;
    $('#investment-portfolio-snapshot-net-worth-estimates').textContent =
        `Net worth including estimates: ${formatMetric(family.netWorthIncludingEstimates)}`;
    $('#investment-portfolio-snapshot-holdings-value').textContent =
        `Holdings (verified): ${formatMetric(family.holdingsVerifiedValue)} · ` +
        `Manual assets (verified): ${formatInrPaise(family.manualAssetsVerifiedValueMinorUnits)} · ` +
        `Cash: ${formatMetric(family.cash)} · ` +
        `Liabilities (verified): ${formatInrPaise(family.liabilitiesVerifiedMinorUnits)} · ` +
        `Liabilities (estimated): ${formatInrPaise(family.liabilitiesEstimatedMinorUnits ?? 0)}`;
    const incomplete = family.incompleteReasons ?? [];
    $('#investment-portfolio-snapshot-incomplete').textContent =
        incomplete.length === 0
            ? ''
            : 'Incomplete: ' + incomplete.join(' ');
    $('#investment-portfolio-snapshot-incomplete').hidden = incomplete.length === 0;

    const allocations = $('#investment-portfolio-snapshot-allocations');
    allocations.replaceChildren();
    allocations.append(
        renderAllocation(
            'Asset-class allocation (verified)',
            snapshot.familyWealth.allocationVerified,
            snapshot.familyWealth.allocationVerifiedUnavailableReason,
        ),
        renderAllocation(
            'Category allocation (verified)',
            snapshot.categoryAllocationVerified,
            snapshot.categoryAllocationVerifiedUnavailableReason,
        ),
        renderAllocation(
            'Institution allocation (verified)',
            snapshot.institutionAllocationVerified,
            snapshot.institutionAllocationVerifiedUnavailableReason,
        ),
    );

    const membersBody = $('#investment-portfolio-snapshot-members-rows');
    membersBody.replaceChildren();
    if (snapshot.familyWealth.members.length === 0) {
        const row = document.createElement('tr');
        const cell = document.createElement('td');
        cell.colSpan = 6;
        cell.textContent = 'No members are included in this snapshot.';
        row.append(cell);
        membersBody.append(row);
    }
    for (const member of snapshot.familyWealth.members) {
        const row = document.createElement('tr');
        for (const value of [
            member.memberName,
            formatMetric(member.holdingsVerifiedValue),
            formatMetric(member.cash),
            formatInrPaise(member.liabilitiesVerifiedMinorUnits),
            formatInrPaise(member.liabilitiesEstimatedMinorUnits ?? 0),
            formatMetric(member.netWorthVerified),
        ]) {
            const cell = document.createElement('td');
            cell.textContent = value;
            row.append(cell);
        }
        membersBody.append(row);
    }

    const excludedBody = $('#investment-portfolio-snapshot-excluded-rows');
    excludedBody.replaceChildren();
    if (excluded.length === 0) {
        const row = document.createElement('tr');
        const cell = document.createElement('td');
        cell.colSpan = 3;
        cell.textContent = 'Nothing was excluded from this snapshot.';
        row.append(cell);
        excludedBody.append(row);
    }
    for (const item of excluded) {
        const row = document.createElement('tr');
        for (const value of [item.kind, item.label, item.reason]) {
            const cell = document.createElement('td');
            cell.textContent = value;
            row.append(cell);
        }
        excludedBody.append(row);
    }

    const notesList = $('#investment-portfolio-snapshot-notes');
    notesList.replaceChildren();
    for (const note of [...notes, ...snapshot.limitations]) {
        const item = document.createElement('li');
        item.textContent = note;
        notesList.append(item);
    }
    $('#investment-portfolio-snapshot-results').hidden = false;
    $('#investment-portfolio-snapshot-download-report').disabled = false;
}

function render() {
    const panel = $('#investment-portfolio-snapshot');
    if (!panel) return;
    const enabled = privateWorkspace();
    $('#investment-portfolio-snapshot-demo-note').hidden = enabled;
    panel.querySelectorAll('input, textarea, select, button').forEach((control) => {
        control.disabled = !enabled;
    });
    if (latestSnapshot === null) {
        $('#investment-portfolio-snapshot-download-report').disabled = true;
    }
}

async function buildSnapshot() {
    const asOfDate = $('#investment-portfolio-snapshot-as-of').value;
    if (asOfDate === '') {
        throw new Error('Enter the snapshot as-of date.');
    }
    // End-of-day in Asia/Kolkata (UTC+05:30): 23:59:59.999 IST is
    // 18:29:59.999Z on the same date. A UTC end-of-day instant is
    // already the next day/month in IST, which would shift the
    // derived valuation month.
    const asOf = new Date(asOfDate + 'T18:29:59.999Z');
    $('#investment-portfolio-snapshot-status').textContent = 'Building the snapshot…';
    $('#investment-portfolio-snapshot-error').hidden = true;
    const [analytics, models] = await Promise.all([
        import('./analytics-runtime/PortfolioSnapshot.js'),
        import('./models-runtime/index.js'),
    ]);
    const { registry, source } = await readRegistry();
    // Stored corporate-action evidence resolves through the shared
    // partition, so snapshot positions agree with the portfolio
    // view and the server preview. Valid unmodelled records are not
    // applied and are named in the snapshot notes below instead of
    // bricking the build or being silently omitted (Mission 9,
    // sequence 4); an ambiguous correction still fails closed.
    const { actions: corporateActions, unapplied: unappliedCorporateActions } =
        partitionStoredCorporateActionsForPortfolio(readStoredCorporateActions(), asOf);
    const { input, excluded, notes } = buildPortfolioSnapshotInput(
        {
            currency: 'INR',
            asOf,
            ledger: readLedger(),
            registry,
            cashLedger: readCashLedger(),
            classifications: readClassifications(),
            corporateActions,
            links: await readLinks(),
        },
        {
            assetClassForInvestmentType: models.assetClassForInvestmentType,
            parseAssetClass: models.parseAssetClass,
            normalizeManualAssetClass: models.normalizeManualAssetClass,
        },
        {
            Identifier: models.Identifier,
            Money: models.Money,
            Currency: models.Currency,
            FamilyMember: models.FamilyMember,
            FamilyInstitution: models.FamilyInstitution,
            FamilyAccount: models.FamilyAccount,
            ManualAssetHolding: models.ManualAssetHolding,
            InvestmentAccountType: models.InvestmentAccountType,
        },
    );
    notes.push(...unappliedCorporateActionListWarnings(unappliedCorporateActions));
    const snapshot = analytics.buildPortfolioSnapshot(input);
    latestSnapshot = snapshot;
    latestAsOf = asOfDate;
    window.dispatchEvent(new CustomEvent('pfo:portfolio-snapshot-built', {
        detail: { snapshot, asOf: asOfDate },
    }));
    renderSnapshot(snapshot, excluded, notes, source);
    $('#investment-portfolio-snapshot-status').textContent =
        `Snapshot built for ${asOfDate}. ` +
        (excluded.length === 0
            ? 'Nothing was excluded.'
            : `${excluded.length} item(s) excluded — see the exclusions below.`);
}

function initialize() {
    const panel = $('#investment-portfolio-snapshot');
    if (!panel) return;
    const asOfInput = $('#investment-portfolio-snapshot-as-of');
    if (asOfInput.value === '') {
        asOfInput.value = new Date().toISOString().slice(0, 10);
    }
    $('#investment-portfolio-snapshot-build').addEventListener('click', async () => {
        try {
            if (!privateWorkspace()) {
                throw new Error(
                    'The portfolio snapshot is available only in the local private workspace.',
                );
            }
            await buildSnapshot();
        } catch (error) {
            latestSnapshot = null;
            $('#investment-portfolio-snapshot-results').hidden = true;
            $('#investment-portfolio-snapshot-download-report').disabled = true;
            showError(
                error instanceof Error
                    ? error.message
                    : 'The portfolio snapshot could not be built.',
            );
        }
    });
    $('#investment-portfolio-snapshot-download-report').addEventListener('click', async () => {
        try {
            if (latestSnapshot === null) return;
            const reports = await import('./reports-runtime/PortfolioSnapshotReport.js');
            const report = reports.createPortfolioSnapshotReport({
                snapshot: latestSnapshot,
                generatedAt: new Date(),
            });
            download(
                `pfo-portfolio-snapshot-${latestAsOf}.html`,
                reports.renderPortfolioSnapshotReportHtml(report),
                'text/html;charset=utf-8',
            );
        } catch (error) {
            showError(
                error instanceof Error
                    ? error.message
                    : 'The snapshot report could not be downloaded.',
            );
        }
    });
    window.addEventListener('pfo:workspace-updated', () => {
        render();
    });
    render();
}
if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', initialize, { once: true });
else initialize();
