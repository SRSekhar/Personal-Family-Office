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
    listInto(root.querySelector('#insurance-policy-rows'), state.insurancePolicies.map((policy) =>
        `${policy.policyName} (${policy.insurer}, ${policy.policyType}, ${policy.status}) — cover ${rupees(policy.sumAssuredPaise)}, `
        + `premium ${rupees(policy.premiumPaise)} ${policy.premiumFrequency}, next ${policy.nextPremiumDate}`
        + `${policy.maturityDate ? `, matures ${policy.maturityDate}` : ''}${policy.renewalDate ? `, renews ${policy.renewalDate}` : ''}`
        + `, nominees: ${policy.nominees.length ? policy.nominees.map((n) => `${n.name} ${(n.shareBasisPoints / 100).toFixed(2)}%`).join(', ') : 'none recorded'}`),
    'No insurance policies recorded yet.');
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
    const alerts = deriveLocalAlerts(state, { asOfDate: asOf });
    listInto(root.querySelector('#obligations-alert-rows'), alerts.map((alert) =>
        `${alert.severity.toUpperCase()} · ${alert.type}${alert.date ? ` · ${alert.date}` : ''} · ${alert.label}`
        + `${alert.amountPaise ? ` · ${rupees(alert.amountPaise)}` : ''}`),
    'No local alerts from recorded dates.');
    message.textContent = ESTATE_METADATA_DISCLAIMER;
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
    const guard = (action) => () => {
        try {
            action();
        } catch (error) {
            message.textContent = error instanceof Error ? error.message : 'The record could not be saved.';
        }
    };
    root.querySelector('#insurance-policy-add').addEventListener('click', guard(() => {
        const nomineeName = field(root, 'insurance-nominee-name');
        const state = readAll();
        saveCollection('insurancePolicies', [...state.insurancePolicies, {
            id: newId('policy'),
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
            status: 'active',
            nominees: nomineeName ? [{ name: nomineeName, shareBasisPoints: 10000 }] : [],
        }]);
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
