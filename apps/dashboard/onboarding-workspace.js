/**
 * First-run onboarding checklist wiring.
 *
 * Reads actual workspace state — validated private records, cash
 * flow, goals and investment-ledger collections from browser
 * storage, and the saved family record from the loopback server —
 * and renders the pure checklist from `onboarding.js`. A collection
 * that cannot be validated counts as unknown, never as done.
 *
 * Sample vs private is explicit: in the sample workspace no private
 * collection is read and no family record is fetched, so fictional
 * sample figures can never tick a setup step (same gate as
 * family-setup.js). On a hosted (non-loopback) demo the private
 * workspace is not offered at all.
 */

import { buildOnboardingChecklist } from './onboarding.js';
import { readJsonArray } from './storage.js';
import { isExactPaiseAmount } from './exact-paise.js';
import { validateCashFlowEntries } from './cashflow-ledger.js';
import { readSavedGoals } from './goals-storage.js';
import { validateInvestmentLedgerCollections } from './investment-ledger.js';
import { isPrivateWorkspaceAllowed } from './workspace-security.js';

// Stable storage keys owned by app.js / cashflow.js (same strings
// mission6-view-data.js lists for the Settings health view).
const RECORDS_STORAGE_KEY = 'pfo-os.dashboard.private.v1';
const CASH_FLOW_STORAGE_KEY = 'pfo-os.cash-flow.v1';
const INVESTMENT_STORAGE_KEYS = {
    investmentAccounts: 'pfo-os.investment-accounts.v1',
    investmentInstruments: 'pfo-os.investment-instruments.v1',
    investmentTransactions: 'pfo-os.investment-transactions.v1',
    investmentValuations: 'pfo-os.investment-valuations.v1',
};

const $ = (selector) => document.querySelector(selector);

function privateWorkspaceActive() {
    return $('#workspace-label')?.textContent.includes('PRIVATE') === true;
}

function readRecordCount() {
    const seenIds = new Set();
    const result = readJsonArray(localStorage, RECORDS_STORAGE_KEY, (record) => {
        if (!record || typeof record.id !== 'string' || record.id.trim() === ''
            || seenIds.has(record.id)
            || typeof record.name !== 'string' || record.name.trim() === ''
            || typeof record.category !== 'string' || record.category.trim() === ''
            || !['asset', 'liability'].includes(record.type)
            || !Number.isFinite(record.value) || record.value < 0
            || !isExactPaiseAmount(record.value)) {
            return false;
        }
        seenIds.add(record.id);
        return true;
    });
    return result.ok ? result.records.length : null;
}

function readStoredCount(key, validate) {
    try {
        const raw = localStorage.getItem(key);
        if (raw === null) return 0;
        return validate(JSON.parse(raw)).length;
    } catch {
        return null;
    }
}

function readInvestmentAccountCount() {
    try {
        const collections = {};
        for (const [name, key] of Object.entries(INVESTMENT_STORAGE_KEYS)) {
            const raw = localStorage.getItem(key);
            collections[name] = raw === null ? [] : JSON.parse(raw);
        }
        return validateInvestmentLedgerCollections(collections).investmentAccounts.length;
    } catch {
        return null;
    }
}

async function readFamilyCounts() {
    let response;
    try {
        response = await fetch('/api/v1/family-wealth');
    } catch {
        return { familyMembers: null, familyAccounts: null };
    }
    if (response.status === 404) return { familyMembers: 0, familyAccounts: 0 };
    if (!response.ok) return { familyMembers: null, familyAccounts: null };
    let stored;
    try {
        stored = await response.json();
    } catch {
        return { familyMembers: null, familyAccounts: null };
    }
    const record = stored?.record;
    if (!record || !Array.isArray(record.members) || !Array.isArray(record.accounts)) {
        return { familyMembers: null, familyAccounts: null };
    }
    return { familyMembers: record.members.length, familyAccounts: record.accounts.length };
}

const STATUS_LABELS = { done: 'Done', todo: 'To do', blocked: 'Not yet', unknown: 'Unknown' };

function renderChecklist(checklist) {
    const status = $('#onboarding-status');
    const intro = $('#onboarding-intro');
    const list = $('#onboarding-steps');
    if (!status || !intro || !list) return;
    if (checklist.workspace === 'demo') {
        status.textContent = 'Sample workspace';
        intro.textContent = 'This checklist tracks your real setup, so it stays unchecked while you explore sample data. Nothing is prefilled for you — each step routes to the form or importer that records it.';
    } else if (checklist.complete) {
        status.textContent = 'Core setup complete';
        intro.textContent = 'The core setup steps are done, based on your saved records. Optional steps and the import chooser remain available whenever you need them.';
    } else {
        status.textContent = `${checklist.coreDone} of ${checklist.coreTotal} core steps done`;
        intro.textContent = 'Derived from your saved records each time it renders — a step is only ticked when the underlying data exists, and anything unreadable is shown as unknown rather than assumed.';
    }
    list.replaceChildren();
    for (const step of checklist.steps) {
        const item = document.createElement('li');
        item.className = 'onboarding-step onboarding-step-' + step.status
            + (step.id === checklist.nextStepId ? ' onboarding-step-next' : '');
        const heading = document.createElement('div');
        heading.className = 'onboarding-step-heading';
        const title = document.createElement('strong');
        title.textContent = step.title + (step.optional ? ' (optional)' : '');
        const pill = document.createElement('span');
        pill.className = 'onboarding-step-status';
        pill.textContent = STATUS_LABELS[step.status];
        heading.append(title, pill);
        const detail = document.createElement('p');
        detail.textContent = step.detail;
        item.append(heading, detail);
        if (step.actions.length > 0) {
            const actions = document.createElement('div');
            actions.className = 'onboarding-step-actions';
            for (const action of step.actions) {
                if (action.action === 'switch-private') {
                    const button = document.createElement('button');
                    button.type = 'button';
                    button.className = 'button button-primary button-small';
                    button.textContent = action.label;
                    button.addEventListener('click', () => $('#switch-private-button')?.click());
                    actions.append(button);
                } else {
                    const link = document.createElement('a');
                    link.href = action.href;
                    link.className = 'onboarding-step-link';
                    link.textContent = action.label + ' →';
                    actions.append(link);
                }
            }
            item.append(actions);
        }
        list.append(item);
    }
}

let renderGeneration = 0;

async function renderOnboarding() {
    if (!$('#onboarding-checklist')) return;
    const generation = ++renderGeneration;
    const privateAllowed = isPrivateWorkspaceAllowed(window.location.hostname);
    const workspace = privateWorkspaceActive() && privateAllowed ? 'private' : 'demo';
    if (workspace === 'demo') {
        renderChecklist(buildOnboardingChecklist({ workspace, privateAllowed }));
        return;
    }
    const family = await readFamilyCounts();
    // A workspace switch (or a newer render) while the family record
    // was in flight wins; never paint private counts over sample.
    if (generation !== renderGeneration || !privateWorkspaceActive()) return;
    const goals = readSavedGoals(localStorage);
    renderChecklist(buildOnboardingChecklist({
        workspace,
        privateAllowed,
        ...family,
        investmentAccounts: readInvestmentAccountCount(),
        recordCount: readRecordCount(),
        cashFlowCount: readStoredCount(CASH_FLOW_STORAGE_KEY, validateCashFlowEntries),
        goalCount: goals.ok ? goals.records.length : null,
    }));
}

export function initializeOnboarding() {
    if (!$('#onboarding-checklist')) return;
    void renderOnboarding();
    window.addEventListener('pfo:workspace-updated', () => { void renderOnboarding(); });
    window.addEventListener('pfo:cashflow-updated', () => { void renderOnboarding(); });
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initializeOnboarding, { once: true });
} else {
    initializeOnboarding();
}
