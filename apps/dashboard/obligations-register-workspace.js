/**
 * Insurance, nominations & obligations workspace (workstream Q):
 * local register UI over obligations-register.js. Records persist
 * in localStorage mirrors and ride the workspace backup as optional
 * v16 collections. All dates/amounts are owner-entered; alerts are
 * derived locally and never sent anywhere. Estate entries are
 * metadata only — see ESTATE_METADATA_DISCLAIMER.
 */
import {
    ESTATE_METADATA_DISCLAIMER,
    ESTATE_NOMINATIONS_STORAGE_NAMESPACE,
    FAMILY_OBLIGATIONS_STORAGE_NAMESPACE,
    INSURANCE_POLICIES_STORAGE_NAMESPACE,
    deriveLocalAlerts,
    deriveObligationsCalendar,
    formatNomineesText,
    latestValuationAlertInputs,
    parseNomineesText,
    parseRupeesToPaise,
    parseSharePercentToBasisPoints,
    removeEstateNomination,
    removeFamilyObligation,
    removeInsurancePolicy,
    upsertEstateNomination,
    upsertFamilyObligation,
    upsertInsurancePolicy,
    readRegisterCollection,
    summarizeInsuranceRegister,
    validateEstateNominations,
    validateFamilyObligations,
    validateInsurancePolicies,
} from './obligations-register.js';
import { announceWorkspaceUpdated, onWorkspaceUpdated, sharedWorkspaceSnapshot } from './workspace-snapshot.js';
import { assertRecordFormUnchanged, captureRecordFormBaseline, createCollectionGuard } from './storage.js';
// Wave N1 cross-tab guard (see storage.js): baseline at
// load/render/fresh-read, refuse whole-collection saves
// over a divergence since that sync point.
const collectionGuard = createCollectionGuard(() => localStorage);

const COLLECTIONS = [
    { key: 'insurancePolicies', namespace: INSURANCE_POLICIES_STORAGE_NAMESPACE, validate: validateInsurancePolicies },
    { key: 'estateNominations', namespace: ESTATE_NOMINATIONS_STORAGE_NAMESPACE, validate: validateEstateNominations },
    { key: 'familyObligations', namespace: FAMILY_OBLIGATIONS_STORAGE_NAMESPACE, validate: validateFamilyObligations },
];

function rupees(paise) {
    return paise === null || paise === undefined ? 'amount not recorded' : `₹${(paise / 100).toLocaleString('en-IN')}`;
}

function todayText() {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function readAll() {
    const state = {};
    for (const { key, namespace, validate } of COLLECTIONS) {
        collectionGuard.note(namespace);
        state[key] = readRegisterCollection(localStorage, namespace, validate) ?? [];
    }
    return state;
}

function saveCollection(key, entries) {
    const { namespace, validate } = COLLECTIONS.find((collection) => collection.key === key);
    collectionGuard.write(namespace, JSON.stringify(validate(entries)), key);
    announceWorkspaceUpdated(window, [namespace]);
}

function listInto(element, lines, emptyText) {
    element.replaceChildren();
    const items = lines.length > 0 ? lines : [emptyText];
    for (const line of items) {
        const item = document.createElement('li');
        item.textContent = line;
        element.append(item);
    }
}

function render() {
    const root = document.querySelector('#obligations-register');
    if (!root) return;
    const message = root.querySelector('#obligations-register-message');
    let state;
    try {
        state = readAll();
    } catch (error) {
        message.textContent = error instanceof Error ? error.message : 'Saved register data could not be read.';
        return;
    }
    const summary = summarizeInsuranceRegister(state.insurancePolicies);
    root.querySelector('#obligations-register-summary').textContent =
        `${summary.activePolicyCount} active policies · cover ${rupees(summary.totalSumAssuredPaise)} · `
        + `annualised premium ${rupees(summary.annualPremiumPaise)} · ${summary.policiesWithoutNominee} without a nominee recorded`;
    renderPolicyRows(root, state.insurancePolicies);
    renderEditableRows(root.querySelector('#estate-nomination-rows'), state.estateNominations,
        'nomination', 'No estate nomination records yet.', (nomination) =>
            `${nomination.assetLabel}${nomination.accountReference ? ` (${nomination.accountReference})` : ''} — `
            + `${nomination.nomineeName} ${(nomination.shareBasisPoints / 100).toFixed(2)}%`
            + `${nomination.willReference ? `, will reference: ${nomination.willReference}` : ''}`
            + `${nomination.nominationRecordedDate ? `, recorded ${nomination.nominationRecordedDate}` : ''}`
            + `${nomination.notes ? `, notes: ${nomination.notes}` : ''} `);
    renderEditableRows(root.querySelector('#family-obligation-rows'), state.familyObligations,
        'obligation', 'No obligations recorded yet.', (obligation) =>
            `${obligation.label} (${obligation.kind}) — ${rupees(obligation.amountPaise)}, due ${obligation.dueDate}`
            + `${obligation.recurrence !== 'none' ? `, repeats ${obligation.recurrence}` : ''}`
            + `${obligation.endDate ? ` until ${obligation.endDate}` : ''}`
            + `${obligation.sourceLabel ? `, source: ${obligation.sourceLabel}` : ''}`
            + `${obligation.notes ? `, notes: ${obligation.notes}` : ''} `);
    const asOf = todayText();
    const horizonDate = new Date();
    horizonDate.setDate(horizonDate.getDate() + 90);
    const pad = (n) => String(n).padStart(2, '0');
    const horizon = `${horizonDate.getFullYear()}-${pad(horizonDate.getMonth() + 1)}-${pad(horizonDate.getDate())}`;
    const calendar = deriveObligationsCalendar(state, asOf, horizon);
    listInto(root.querySelector('#obligations-calendar-rows'), calendar.map((event) =>
        `${event.date} · ${event.kind} · ${event.label} · ${rupees(event.amountPaise)}`),
    'No obligations due in the next 90 days from recorded dates.');
    const alerts = deriveLocalAlerts({ ...state, valuations: ledgerValuationAlertInputs() }, { asOfDate: asOf });
    listInto(root.querySelector('#obligations-alert-rows'), alerts.map((alert) =>
        `${alert.severity.toUpperCase()} · ${alert.type}${alert.date ? ` · ${alert.date}` : ''} · ${alert.label}`
        + `${alert.amountPaise ? ` · ${rupees(alert.amountPaise)}` : ''}`),
    'No local alerts from recorded dates.');
    message.textContent = ESTATE_METADATA_DISCLAIMER;
}

let editingPolicyId = null;
let editingNominationId = null;
let editingObligationId = null;
// Wave O2: exact record each edit form was populated from, plus
// the records as last rendered for delete actions. Save/delete
// handlers fresh-read (re-baselining the collection guard), so
// without these a stale form or row would silently overwrite or
// remove a record another tab changed since it was opened.
let editingPolicyBaseline = null;
let editingNominationBaseline = null;
let editingObligationBaseline = null;
const renderedBaselines = new Map();

function renderEditableRows(host, entries, kind, emptyText, describe) {
    if (!host) return;
    host.replaceChildren();
    if (entries.length === 0) {
        const item = document.createElement('li');
        item.textContent = emptyText;
        host.append(item);
        return;
    }
    for (const entry of entries) {
        renderedBaselines.set(kind + ':' + entry.id, captureRecordFormBaseline(entry));
        const item = document.createElement('li');
        const text = document.createElement('span');
        text.textContent = describe(entry);
        item.append(text);
        for (const [action, label] of [['edit', 'Edit'], ['delete', 'Delete']]) {
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = label;
            button.dataset.registerKind = kind;
            button.dataset.registerAction = action;
            button.dataset.registerId = entry.id;
            item.append(button);
        }
        host.append(item);
    }
}

function renderPolicyRows(root, policies) {
    const host = root.querySelector('#insurance-policy-rows');
    host.replaceChildren();
    if (policies.length === 0) {
        const item = document.createElement('li');
        item.textContent = 'No insurance policies recorded yet.';
        host.append(item);
        return;
    }
    for (const policy of policies) {
        renderedBaselines.set('policy:' + policy.id, captureRecordFormBaseline(policy));
        const item = document.createElement('li');
        const text = document.createElement('span');
        text.textContent = `${policy.policyName} (${policy.insurer}, ${policy.policyType}, ${policy.status}) — cover ${rupees(policy.sumAssuredPaise)}, `
            + `premium ${rupees(policy.premiumPaise)} ${policy.premiumFrequency}, next ${policy.nextPremiumDate}`
            + `${policy.maturityDate ? `, matures ${policy.maturityDate}` : ''}${policy.renewalDate ? `, renews ${policy.renewalDate}` : ''}`
            + `, nominees: ${policy.nominees.length ? policy.nominees.map((n) => `${n.name} ${(n.shareBasisPoints / 100).toFixed(2)}%`).join(', ') : 'none recorded'} `;
        item.append(text);
        for (const [action, label] of [['edit', 'Edit'], ['delete', 'Delete']]) {
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = label;
            button.dataset.policyAction = action;
            button.dataset.policyId = policy.id;
            item.append(button);
        }
        host.append(item);
    }
}

function ledgerValuationAlertInputs() {
    try {
        const valuations = sharedWorkspaceSnapshot()
            .read('pfo-os.investment-valuations.v1', []);
        const instruments = sharedWorkspaceSnapshot()
            .read('pfo-os.investment-instruments.v1', []);
        return latestValuationAlertInputs(
            Array.isArray(valuations) ? valuations : [],
            Array.isArray(instruments) ? instruments : []);
    } catch {
        return [];
    }
}

function field(root, id) {
    return root.querySelector(`#${id}`)?.value.trim() ?? '';
}

function paiseField(root, id, label) {
    return parseRupeesToPaise(field(root, id), label);
}

function clearFields(root, ids) {
    for (const id of ids) {
        const control = root.querySelector(`#${id}`);
        if (control) control.value = '';
    }
}

function setField(root, id, value) {
    const control = root.querySelector(`#${id}`);
    if (control) control.value = value ?? '';
}

/** The entry being edited, or null for a new one; stale edits refuse. */
function editingEntry(entries, editingId, label, baseline = null) {
    if (editingId === null) return null;
    const existing = entries.find((entry) => entry.id === editingId);
    if (!existing) throw new Error(`That ${label} is no longer recorded; nothing was saved.`);
    assertRecordFormUnchanged(baseline, existing, 'This ' + label);
    return existing;
}

function newId(prefix) {
    return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function wire(root) {
    const message = root.querySelector('#obligations-register-message');
    const guard = (action) => (event) => {
        try {
            action(event);
        } catch (error) {
            message.textContent = error instanceof Error ? error.message : 'The record could not be saved.';
        }
    };
    root.querySelector('#insurance-policy-add').addEventListener('click', guard(() => {
        const state = readAll();
        const existing = editingEntry(state.insurancePolicies, editingPolicyId, 'policy', editingPolicyBaseline);
        saveCollection('insurancePolicies', upsertInsurancePolicy(state.insurancePolicies, {
            id: existing?.id ?? newId('policy'),
            policyType: field(root, 'insurance-policy-type'),
            insurer: field(root, 'insurance-insurer'),
            policyName: field(root, 'insurance-policy-name'),
            insuredLabel: field(root, 'insurance-insured-label'),
            sumAssuredPaise: paiseField(root, 'insurance-sum-assured', 'the sum assured'),
            premiumPaise: paiseField(root, 'insurance-premium', 'the premium'),
            premiumFrequency: field(root, 'insurance-premium-frequency'),
            nextPremiumDate: field(root, 'insurance-next-premium-date'),
            ...(field(root, 'insurance-maturity-date') ? { maturityDate: field(root, 'insurance-maturity-date') } : {}),
            ...(field(root, 'insurance-renewal-date') ? { renewalDate: field(root, 'insurance-renewal-date') } : {}),
            status: field(root, 'insurance-policy-status') || existing?.status || 'active',
            // The textarea is populated on edit, so blank means the
            // owner removed every nominee — never silently preserved.
            nominees: parseNomineesText(field(root, 'insurance-nominees')),
            ...(field(root, 'insurance-notes') ? { notes: field(root, 'insurance-notes') } : {}),
        }));
        editingPolicyId = null;
        editingPolicyBaseline = null;
        root.querySelector('#insurance-policy-add').textContent = 'Add policy';
        clearFields(root, ['insurance-policy-name', 'insurance-insurer', 'insurance-insured-label',
            'insurance-sum-assured', 'insurance-premium', 'insurance-next-premium-date',
            'insurance-maturity-date', 'insurance-renewal-date', 'insurance-nominees', 'insurance-notes']);
        setField(root, 'insurance-policy-status', 'active');
        message.textContent = existing ? 'Policy changes saved.' : 'Policy added.';
    }));
    root.querySelector('#insurance-policy-rows').addEventListener('click', guard((event) => {
        const button = event.target.closest('[data-policy-action]');
        if (!button) return;
        const state = readAll();
        const policy = state.insurancePolicies.find((item) => item.id === button.dataset.policyId);
        if (!policy) throw new Error('That policy is no longer recorded.');
        if (button.dataset.policyAction === 'delete') {
            assertRecordFormUnchanged(renderedBaselines.get('policy:' + policy.id), policy, 'This policy');
            if (editingPolicyId === policy.id) {
                editingPolicyId = null;
                editingPolicyBaseline = null;
                root.querySelector('#insurance-policy-add').textContent = 'Add policy';
            }
            saveCollection('insurancePolicies', removeInsurancePolicy(state.insurancePolicies, policy.id));
            message.textContent = `Deleted policy ${policy.policyName}.`;
            return;
        }
        editingPolicyId = policy.id;
        editingPolicyBaseline = captureRecordFormBaseline(policy);
        setField(root, 'insurance-policy-name', policy.policyName);
        setField(root, 'insurance-insurer', policy.insurer);
        setField(root, 'insurance-policy-type', policy.policyType);
        setField(root, 'insurance-insured-label', policy.insuredLabel);
        setField(root, 'insurance-sum-assured', policy.sumAssuredPaise / 100);
        setField(root, 'insurance-premium', policy.premiumPaise / 100);
        setField(root, 'insurance-premium-frequency', policy.premiumFrequency);
        setField(root, 'insurance-next-premium-date', policy.nextPremiumDate);
        setField(root, 'insurance-maturity-date', policy.maturityDate);
        setField(root, 'insurance-renewal-date', policy.renewalDate);
        setField(root, 'insurance-policy-status', policy.status);
        setField(root, 'insurance-nominees', formatNomineesText(policy.nominees));
        setField(root, 'insurance-notes', policy.notes);
        root.querySelector('#insurance-policy-add').textContent = 'Save policy changes';
        message.textContent = `Editing ${policy.policyName} — nominee shares are shown for editing (Name | basisPoints | relationship per line; blank removes all nominees).`;
    }));
    root.querySelector('#estate-nomination-add').addEventListener('click', guard(() => {
        const state = readAll();
        const existing = editingEntry(state.estateNominations, editingNominationId, 'nomination record', editingNominationBaseline);
        saveCollection('estateNominations', upsertEstateNomination(state.estateNominations, {
            id: existing?.id ?? newId('nomination'),
            assetLabel: field(root, 'estate-asset-label'),
            ...(field(root, 'estate-account-reference') ? { accountReference: field(root, 'estate-account-reference') } : {}),
            nomineeName: field(root, 'estate-nominee-name'),
            shareBasisPoints: parseSharePercentToBasisPoints(field(root, 'estate-share-percent')),
            ...(field(root, 'estate-will-reference') ? { willReference: field(root, 'estate-will-reference') } : {}),
            ...(field(root, 'estate-recorded-date') ? { nominationRecordedDate: field(root, 'estate-recorded-date') } : {}),
            ...(field(root, 'estate-notes') ? { notes: field(root, 'estate-notes') } : {}),
        }));
        editingNominationId = null;
        editingNominationBaseline = null;
        root.querySelector('#estate-nomination-add').textContent = 'Add nomination record';
        clearFields(root, ['estate-asset-label', 'estate-account-reference', 'estate-nominee-name',
            'estate-share-percent', 'estate-will-reference', 'estate-recorded-date', 'estate-notes']);
        message.textContent = existing ? 'Nomination record changes saved.' : 'Nomination record added.';
    }));
    root.querySelector('#family-obligation-add').addEventListener('click', guard(() => {
        const amount = field(root, 'obligation-amount');
        const state = readAll();
        const existing = editingEntry(state.familyObligations, editingObligationId, 'obligation', editingObligationBaseline);
        saveCollection('familyObligations', upsertFamilyObligation(state.familyObligations, {
            id: existing?.id ?? newId('obligation'),
            kind: field(root, 'obligation-kind'),
            label: field(root, 'obligation-label'),
            amountPaise: amount === '' ? null : paiseField(root, 'obligation-amount', 'the amount'),
            dueDate: field(root, 'obligation-due-date'),
            recurrence: field(root, 'obligation-recurrence'),
            ...(field(root, 'obligation-end-date') ? { endDate: field(root, 'obligation-end-date') } : {}),
            ...(field(root, 'obligation-source-label') ? { sourceLabel: field(root, 'obligation-source-label') } : {}),
            ...(field(root, 'obligation-notes') ? { notes: field(root, 'obligation-notes') } : {}),
        }));
        editingObligationId = null;
        editingObligationBaseline = null;
        root.querySelector('#family-obligation-add').textContent = 'Add obligation';
        clearFields(root, ['obligation-label', 'obligation-amount', 'obligation-due-date',
            'obligation-end-date', 'obligation-source-label', 'obligation-notes']);
        message.textContent = existing ? 'Obligation changes saved.' : 'Obligation added.';
    }));
    for (const [rowsId, kind] of [['#estate-nomination-rows', 'nomination'], ['#family-obligation-rows', 'obligation']]) {
        root.querySelector(rowsId)?.addEventListener('click', guard((event) => {
            const button = event.target.closest('[data-register-action]');
            if (!button || button.dataset.registerKind !== kind) return;
            const state = readAll();
            if (kind === 'nomination') {
                const nomination = state.estateNominations.find((item) => item.id === button.dataset.registerId);
                if (!nomination) throw new Error('That nomination record is no longer recorded.');
                if (button.dataset.registerAction === 'delete') {
                    assertRecordFormUnchanged(renderedBaselines.get('nomination:' + nomination.id), nomination, 'This nomination record');
                    if (editingNominationId === nomination.id) {
                        editingNominationId = null;
                        editingNominationBaseline = null;
                        root.querySelector('#estate-nomination-add').textContent = 'Add nomination record';
                    }
                    saveCollection('estateNominations', removeEstateNomination(state.estateNominations, nomination.id));
                    message.textContent = 'Deleted nomination record.';
                    return;
                }
                editingNominationId = nomination.id;
                editingNominationBaseline = captureRecordFormBaseline(nomination);
                setField(root, 'estate-asset-label', nomination.assetLabel);
                setField(root, 'estate-account-reference', nomination.accountReference);
                setField(root, 'estate-nominee-name', nomination.nomineeName);
                setField(root, 'estate-share-percent', nomination.shareBasisPoints / 100);
                setField(root, 'estate-will-reference', nomination.willReference);
                setField(root, 'estate-recorded-date', nomination.nominationRecordedDate);
                setField(root, 'estate-notes', nomination.notes);
                root.querySelector('#estate-nomination-add').textContent = 'Save nomination changes';
                message.textContent = `Editing nomination for ${nomination.assetLabel}.`;
            } else {
                const obligation = state.familyObligations.find((item) => item.id === button.dataset.registerId);
                if (!obligation) throw new Error('That obligation is no longer recorded.');
                if (button.dataset.registerAction === 'delete') {
                    assertRecordFormUnchanged(renderedBaselines.get('obligation:' + obligation.id), obligation, 'This obligation');
                    if (editingObligationId === obligation.id) {
                        editingObligationId = null;
                        editingObligationBaseline = null;
                        root.querySelector('#family-obligation-add').textContent = 'Add obligation';
                    }
                    saveCollection('familyObligations', removeFamilyObligation(state.familyObligations, obligation.id));
                    message.textContent = `Deleted obligation ${obligation.label}.`;
                    return;
                }
                editingObligationId = obligation.id;
                editingObligationBaseline = captureRecordFormBaseline(obligation);
                setField(root, 'obligation-kind', obligation.kind);
                setField(root, 'obligation-label', obligation.label);
                setField(root, 'obligation-amount', obligation.amountPaise === null ? '' : obligation.amountPaise / 100);
                setField(root, 'obligation-due-date', obligation.dueDate);
                setField(root, 'obligation-recurrence', obligation.recurrence);
                setField(root, 'obligation-end-date', obligation.endDate);
                setField(root, 'obligation-source-label', obligation.sourceLabel);
                setField(root, 'obligation-notes', obligation.notes);
                root.querySelector('#family-obligation-add').textContent = 'Save obligation changes';
                message.textContent = `Editing obligation ${obligation.label}.`;
            }
        }));
    }
}

function initialize() {
    const root = document.querySelector('#obligations-register');
    if (!root || root.dataset.obligationsRegisterReady === 'true') return;
    root.dataset.obligationsRegisterReady = 'true';
    wire(root);
    render();
    onWorkspaceUpdated([...COLLECTIONS.map((c) => c.namespace), 'pfo-os.investment-valuations.v1', 'pfo-os.investment-instruments.v1'], render);
}

document.addEventListener('DOMContentLoaded', initialize, { once: true });
