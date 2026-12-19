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
    latestValuationAlertInputs,
    removeInsurancePolicy,
    upsertInsurancePolicy,
    readRegisterCollection,
    summarizeInsuranceRegister,
    validateEstateNominations,
    validateFamilyObligations,
    validateInsurancePolicies,
} from './obligations-register.js';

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
        state[key] = readRegisterCollection(localStorage, namespace, validate) ?? [];
    }
    return state;
}

function saveCollection(key, entries) {
    const { namespace, validate } = COLLECTIONS.find((collection) => collection.key === key);
    localStorage.setItem(namespace, JSON.stringify(validate(entries)));
    window.dispatchEvent(new Event('pfo:workspace-updated'));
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
    listInto(root.querySelector('#estate-nomination-rows'), state.estateNominations.map((nomination) =>
        `${nomination.assetLabel}${nomination.accountReference ? ` (${nomination.accountReference})` : ''} — `
        + `${nomination.nomineeName} ${(nomination.shareBasisPoints / 100).toFixed(2)}%`
        + `${nomination.willReference ? `, will reference: ${nomination.willReference}` : ''}`
        + `${nomination.nominationRecordedDate ? `, recorded ${nomination.nominationRecordedDate}` : ''}`),
    'No estate nomination records yet.');
    const asOf = todayText();
    const horizon = new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10);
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
        const valuations = JSON.parse(localStorage.getItem('pfo-os.investment-valuations.v1') ?? '[]');
        const instruments = JSON.parse(localStorage.getItem('pfo-os.investment-instruments.v1') ?? '[]');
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

function paiseField(root, id) {
    const value = Number(field(root, id));
    if (!Number.isFinite(value) || value < 0) throw new Error('Enter an amount in rupees (0 or more).');
    return Math.round(value * 100);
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
        const nomineeName = field(root, 'insurance-nominee-name');
        const state = readAll();
        const existing = editingPolicyId === null ? null
            : state.insurancePolicies.find((policy) => policy.id === editingPolicyId);
        saveCollection('insurancePolicies', upsertInsurancePolicy(state.insurancePolicies, {
            id: existing?.id ?? newId('policy'),
            policyType: field(root, 'insurance-policy-type'),
            insurer: field(root, 'insurance-insurer'),
            policyName: field(root, 'insurance-policy-name'),
            insuredLabel: field(root, 'insurance-insured-label'),
            sumAssuredPaise: paiseField(root, 'insurance-sum-assured'),
            premiumPaise: paiseField(root, 'insurance-premium'),
            premiumFrequency: field(root, 'insurance-premium-frequency'),
            nextPremiumDate: field(root, 'insurance-next-premium-date'),
            ...(field(root, 'insurance-maturity-date') ? { maturityDate: field(root, 'insurance-maturity-date') } : {}),
            ...(field(root, 'insurance-renewal-date') ? { renewalDate: field(root, 'insurance-renewal-date') } : {}),
            status: existing?.status ?? 'active',
            // Editing preserves recorded nominee shares unless a single
            // 100% nominee is re-entered in the form.
            nominees: nomineeName ? [{ name: nomineeName, shareBasisPoints: 10000 }]
                : existing?.nominees ?? [],
        }));
        editingPolicyId = null;
        root.querySelector('#insurance-policy-add').textContent = 'Add policy';
    }));
    root.querySelector('#insurance-policy-rows').addEventListener('click', guard((event) => {
        const button = event.target.closest('[data-policy-action]');
        if (!button) return;
        const state = readAll();
        const policy = state.insurancePolicies.find((item) => item.id === button.dataset.policyId);
        if (!policy) throw new Error('That policy is no longer recorded.');
        if (button.dataset.policyAction === 'delete') {
            if (editingPolicyId === policy.id) editingPolicyId = null;
            saveCollection('insurancePolicies', removeInsurancePolicy(state.insurancePolicies, policy.id));
            return;
        }
        editingPolicyId = policy.id;
        const set = (id, value) => { root.querySelector(`#${id}`).value = value ?? ''; };
        set('insurance-policy-name', policy.policyName);
        set('insurance-insurer', policy.insurer);
        set('insurance-policy-type', policy.policyType);
        set('insurance-insured-label', policy.insuredLabel);
        set('insurance-sum-assured', policy.sumAssuredPaise / 100);
        set('insurance-premium', policy.premiumPaise / 100);
        set('insurance-premium-frequency', policy.premiumFrequency);
        set('insurance-next-premium-date', policy.nextPremiumDate);
        set('insurance-maturity-date', policy.maturityDate);
        set('insurance-renewal-date', policy.renewalDate);
        set('insurance-nominee-name',
            policy.nominees.length === 1 && policy.nominees[0].shareBasisPoints === 10000
                ? policy.nominees[0].name : '');
        root.querySelector('#insurance-policy-add').textContent = 'Save policy changes';
        message.textContent = `Editing ${policy.policyName} — nominee shares are preserved unless a single 100% nominee is entered.`;
    }));
    root.querySelector('#estate-nomination-add').addEventListener('click', guard(() => {
        const state = readAll();
        saveCollection('estateNominations', [...state.estateNominations, {
            id: newId('nomination'),
            assetLabel: field(root, 'estate-asset-label'),
            ...(field(root, 'estate-account-reference') ? { accountReference: field(root, 'estate-account-reference') } : {}),
            nomineeName: field(root, 'estate-nominee-name'),
            shareBasisPoints: Math.round(Number(field(root, 'estate-share-percent')) * 100),
            ...(field(root, 'estate-will-reference') ? { willReference: field(root, 'estate-will-reference') } : {}),
            ...(field(root, 'estate-recorded-date') ? { nominationRecordedDate: field(root, 'estate-recorded-date') } : {}),
        }]);
    }));
    root.querySelector('#family-obligation-add').addEventListener('click', guard(() => {
        const amount = field(root, 'obligation-amount');
        const state = readAll();
        saveCollection('familyObligations', [...state.familyObligations, {
            id: newId('obligation'),
            kind: field(root, 'obligation-kind'),
            label: field(root, 'obligation-label'),
            amountPaise: amount === '' ? null : paiseField(root, 'obligation-amount'),
            dueDate: field(root, 'obligation-due-date'),
            recurrence: field(root, 'obligation-recurrence'),
            ...(field(root, 'obligation-end-date') ? { endDate: field(root, 'obligation-end-date') } : {}),
        }]);
    }));
}

function initialize() {
    const root = document.querySelector('#obligations-register');
    if (!root || root.dataset.obligationsRegisterReady === 'true') return;
    root.dataset.obligationsRegisterReady = 'true';
    wire(root);
    render();
    window.addEventListener('pfo:workspace-updated', render);
}

document.addEventListener('DOMContentLoaded', initialize, { once: true });
