/**
 * Insurance register, estate/nomination metadata, obligations
 * calendar and local alerts (MAX EXECUTION workstream Q).
 *
 * Everything here is user-entered metadata: dates, amounts and
 * nominees are exactly what the owner recorded — nothing is
 * inferred, no tax/premium/renewal date is ever invented, and no
 * legal advice is given or implied. Estate entries record where a
 * nomination/will reference exists; they do not create or validate
 * any legal instrument. Amounts are integer paise. Collections are
 * optional schema-v16 backup collections: absent in older backups
 * (preserved on restore), strictly validated when present.
 */
import { readStoredJson } from './workspace-snapshot.js';

export const INSURANCE_POLICIES_STORAGE_NAMESPACE = 'pfo-os.insurance-policies.v1';
export const ESTATE_NOMINATIONS_STORAGE_NAMESPACE = 'pfo-os.estate-nominations.v1';
export const FAMILY_OBLIGATIONS_STORAGE_NAMESPACE = 'pfo-os.family-obligations.v1';

export const ESTATE_METADATA_DISCLAIMER =
    'Nomination and will entries are metadata you recorded for reference only. '
    + 'They are not legal advice and do not create, change or validate any legal instrument.';

export const INSURANCE_POLICY_TYPES = ['health', 'life', 'term-life', 'vehicle', 'home', 'travel', 'accident', 'disability', 'business', 'other'];
export const INSURANCE_POLICY_STATUSES = ['active', 'lapsed', 'matured', 'closed'];
export const PREMIUM_FREQUENCIES = ['monthly', 'quarterly', 'half-yearly', 'annual', 'single'];
export const OBLIGATION_KINDS = ['premium', 'emi', 'sip', 'tax', 'renewal', 'other'];
export const RECURRENCES = ['none', 'monthly', 'quarterly', 'half-yearly', 'annual'];

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function isValidCalendarDate(value) {
    if (typeof value !== 'string' || !DATE_PATTERN.test(value)) return false;
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function fail(label, message) {
    throw new Error(`The ${label} collection is invalid: ${message} No records were imported.`);
}

function requireRecord(value, label, allowedKeys) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail(label, 'each entry must be an object.');
    const unknown = Object.keys(value).filter((key) => !allowedKeys.includes(key));
    if (unknown.length > 0) fail(label, `unrecognised fields (${unknown.join(', ')}).`);
}

function requireText(value, label, field) {
    if (typeof value !== 'string' || value.trim() === '') fail(label, `${field} must be non-empty text.`);
    return value.trim();
}

function optionalText(value, label, field) {
    return value === undefined ? undefined : requireText(value, label, field);
}

function requirePaise(value, label, field, { allowZero = true } = {}) {
    if (!Number.isSafeInteger(value) || value < 0 || (!allowZero && value === 0)) {
        fail(label, `${field} must be ${allowZero ? 'a non-negative' : 'a positive'} integer number of paise.`);
    }
    return value;
}

function requireDate(value, label, field) {
    if (!isValidCalendarDate(value)) fail(label, `${field} must be a real calendar date (YYYY-MM-DD) you supplied.`);
    return value;
}

function optionalDate(value, label, field) {
    return value === undefined ? undefined : requireDate(value, label, field);
}

function requireEnum(value, label, field, allowed) {
    if (!allowed.includes(value)) fail(label, `${field} must be one of ${allowed.join(', ')}.`);
    return value;
}

function requireShareBasisPoints(value, label, field) {
    if (!Number.isSafeInteger(value) || value < 1 || value > 10000) {
        fail(label, `${field} must be an integer share in basis points between 1 and 10000.`);
    }
    return value;
}

function validateNominees(value, label) {
    if (!Array.isArray(value)) fail(label, 'nominees must be a list (possibly empty).');
    const nominees = value.map((nominee) => {
        requireRecord(nominee, label, ['name', 'shareBasisPoints', 'relationship']);
        return {
            name: requireText(nominee.name, label, 'nominee name'),
            shareBasisPoints: requireShareBasisPoints(nominee.shareBasisPoints, label, 'nominee shareBasisPoints'),
            ...(optionalText(nominee.relationship, label, 'nominee relationship') === undefined
                ? {} : { relationship: nominee.relationship.trim() }),
        };
    });
    const total = nominees.reduce((sum, nominee) => sum + nominee.shareBasisPoints, 0);
    if (total > 10000) fail(label, `nominee shares total ${total} basis points, more than 10000 (100%).`);
    return nominees;
}

function validateCollection(value, label, validateEntry) {
    if (value === undefined) return undefined;
    if (!Array.isArray(value)) fail(label, 'it must be a list of records.');
    const entries = value.map(validateEntry);
    const ids = new Set();
    for (const entry of entries) {
        if (ids.has(entry.id)) fail(label, `duplicate id ${entry.id}.`);
        ids.add(entry.id);
    }
    return entries;
}

const POLICY_KEYS = ['id', 'policyType', 'insurer', 'policyName', 'insuredLabel', 'sumAssuredPaise',
    'premiumPaise', 'premiumFrequency', 'nextPremiumDate', 'maturityDate', 'renewalDate', 'status', 'nominees', 'notes'];

export function validateInsurancePolicies(value) {
    return validateCollection(value, 'insurance policies', (policy) => {
        requireRecord(policy, 'insurance policies', POLICY_KEYS);
        const entry = {
            id: requireText(policy.id, 'insurance policies', 'id'),
            policyType: requireEnum(policy.policyType, 'insurance policies', 'policyType', INSURANCE_POLICY_TYPES),
            insurer: requireText(policy.insurer, 'insurance policies', 'insurer'),
            policyName: requireText(policy.policyName, 'insurance policies', 'policyName'),
            insuredLabel: requireText(policy.insuredLabel, 'insurance policies', 'insuredLabel'),
            sumAssuredPaise: requirePaise(policy.sumAssuredPaise, 'insurance policies', 'sumAssuredPaise'),
            premiumPaise: requirePaise(policy.premiumPaise, 'insurance policies', 'premiumPaise'),
            premiumFrequency: requireEnum(policy.premiumFrequency, 'insurance policies', 'premiumFrequency', PREMIUM_FREQUENCIES),
            nextPremiumDate: requireDate(policy.nextPremiumDate, 'insurance policies', 'nextPremiumDate'),
            status: requireEnum(policy.status, 'insurance policies', 'status', INSURANCE_POLICY_STATUSES),
            nominees: validateNominees(policy.nominees, 'insurance policies'),
        };
        for (const field of ['maturityDate', 'renewalDate']) {
            const date = optionalDate(policy[field], 'insurance policies', field);
            if (date !== undefined) entry[field] = date;
        }
        const notes = optionalText(policy.notes, 'insurance policies', 'notes');
        if (notes !== undefined) entry.notes = notes;
        return entry;
    });
}

const NOMINATION_KEYS = ['id', 'assetLabel', 'accountReference', 'nomineeName', 'shareBasisPoints',
    'willReference', 'nominationRecordedDate', 'notes'];

export function validateEstateNominations(value) {
    return validateCollection(value, 'estate nominations', (nomination) => {
        requireRecord(nomination, 'estate nominations', NOMINATION_KEYS);
        const entry = {
            id: requireText(nomination.id, 'estate nominations', 'id'),
            assetLabel: requireText(nomination.assetLabel, 'estate nominations', 'assetLabel'),
            nomineeName: requireText(nomination.nomineeName, 'estate nominations', 'nomineeName'),
            shareBasisPoints: requireShareBasisPoints(nomination.shareBasisPoints, 'estate nominations', 'shareBasisPoints'),
        };
        for (const field of ['accountReference', 'willReference', 'notes']) {
            const text = optionalText(nomination[field], 'estate nominations', field);
            if (text !== undefined) entry[field] = text;
        }
        const recorded = optionalDate(nomination.nominationRecordedDate, 'estate nominations', 'nominationRecordedDate');
        if (recorded !== undefined) entry.nominationRecordedDate = recorded;
        return entry;
    });
}

const OBLIGATION_KEYS = ['id', 'kind', 'label', 'amountPaise', 'dueDate', 'recurrence', 'endDate', 'sourceLabel', 'notes'];

export function validateFamilyObligations(value) {
    return validateCollection(value, 'family obligations', (obligation) => {
        requireRecord(obligation, 'family obligations', OBLIGATION_KEYS);
        const entry = {
            id: requireText(obligation.id, 'family obligations', 'id'),
            kind: requireEnum(obligation.kind, 'family obligations', 'kind', OBLIGATION_KINDS),
            label: requireText(obligation.label, 'family obligations', 'label'),
            dueDate: requireDate(obligation.dueDate, 'family obligations', 'dueDate'),
            recurrence: requireEnum(obligation.recurrence, 'family obligations', 'recurrence', RECURRENCES),
        };
        if (obligation.amountPaise !== undefined && obligation.amountPaise !== null) {
            entry.amountPaise = requirePaise(obligation.amountPaise, 'family obligations', 'amountPaise');
        } else {
            entry.amountPaise = null;
        }
        const endDate = optionalDate(obligation.endDate, 'family obligations', 'endDate');
        if (endDate !== undefined) {
            if (endDate < entry.dueDate) fail('family obligations', 'endDate must not be before dueDate.');
            entry.endDate = endDate;
        }
        for (const field of ['sourceLabel', 'notes']) {
            const text = optionalText(obligation[field], 'family obligations', field);
            if (text !== undefined) entry[field] = text;
        }
        return entry;
    });
}

/** Read one register collection from storage; corrupt storage throws. */
export function readRegisterCollection(storage, namespace, validate) {
    if (storage.getItem(namespace) === null) return undefined;
    let parsed;
    try {
        parsed = readStoredJson(storage, namespace);
    } catch {
        throw new Error(`Saved ${namespace} data could not be read; it was left untouched.`);
    }
    return validate(parsed);
}

const RECURRENCE_MONTHS = { monthly: 1, quarterly: 3, 'half-yearly': 6, annual: 12 };

/** Add whole months, clamping the day to the target month's length. */
export function addMonthsClamped(dateText, months) {
    const [year, month, day] = dateText.split('-').map(Number);
    const total = (year * 12 + (month - 1)) + months;
    const targetYear = Math.floor(total / 12);
    const targetMonth = (total % 12) + 1;
    const lastDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
    const pad = (n) => String(n).padStart(2, '0');
    return `${targetYear}-${pad(targetMonth)}-${pad(Math.min(day, lastDay))}`;
}

function expandOccurrences(firstDate, recurrence, endDate, windowFrom, windowTo) {
    const occurrences = [];
    const step = RECURRENCE_MONTHS[recurrence];
    if (!step) {
        return firstDate >= windowFrom && firstDate <= windowTo
            && (endDate === undefined || firstDate <= endDate) ? [firstDate] : [];
    }
    // Skip arithmetically to the window: a monthly obligation that
    // started decades ago must still show its current occurrences
    // (iterating from the start date exhausted any fixed guard).
    const [firstYear, firstMonth] = firstDate.split('-').map(Number);
    const [fromYear, fromMonth] = windowFrom.split('-').map(Number);
    const monthsBeforeWindow = (fromYear - firstYear) * 12 + (fromMonth - firstMonth);
    let index = Math.max(0, Math.floor(monthsBeforeWindow / step) - 1);
    // Bounded by the window itself (callers use <= ~1 year windows);
    // the guard only stops pathological multi-century windows.
    for (let guard = 0; guard < 2400; guard += 1, index += 1) {
        const current = addMonthsClamped(firstDate, step * index);
        if (current > windowTo) break;
        if (endDate !== undefined && current > endDate) break;
        if (current >= windowFrom) occurrences.push(current);
    }
    return occurrences;
}

/**
 * Unified obligations calendar over [windowFrom, windowTo]:
 * user-entered obligations (premiums, EMIs, SIPs, tax dates,
 * renewals) plus insurance premium/maturity/renewal dates derived
 * from the policy register. Every date originates from a record
 * the owner supplied; recurrence only repeats that supplied date.
 */
export function deriveObligationsCalendar({ insurancePolicies = [], familyObligations = [] } = {}, windowFrom, windowTo) {
    if (!isValidCalendarDate(windowFrom) || !isValidCalendarDate(windowTo) || windowTo < windowFrom) {
        throw new Error('Calendar window must be real dates with windowTo on or after windowFrom.');
    }
    const policies = validateInsurancePolicies(insurancePolicies) ?? [];
    const obligations = validateFamilyObligations(familyObligations) ?? [];
    const events = [];
    for (const obligation of obligations) {
        for (const date of expandOccurrences(obligation.dueDate, obligation.recurrence, obligation.endDate, windowFrom, windowTo)) {
            events.push({
                date, kind: obligation.kind, label: obligation.label,
                amountPaise: obligation.amountPaise, source: 'obligation', sourceId: obligation.id,
            });
        }
    }
    for (const policy of policies) {
        if (policy.status !== 'active') continue;
        const premiumRecurrence = policy.premiumFrequency === 'single' ? 'none' : policy.premiumFrequency;
        for (const date of expandOccurrences(policy.nextPremiumDate, premiumRecurrence, policy.maturityDate, windowFrom, windowTo)) {
            events.push({
                date, kind: 'premium',
                label: `${policy.policyName} premium (${policy.insurer})`,
                amountPaise: policy.premiumPaise, source: 'insurance-policy', sourceId: policy.id,
            });
        }
        for (const [field, kind] of [['maturityDate', 'maturity'], ['renewalDate', 'renewal']]) {
            const date = policy[field];
            if (date !== undefined && date >= windowFrom && date <= windowTo) {
                events.push({
                    date, kind, label: `${policy.policyName} ${kind} (${policy.insurer})`,
                    amountPaise: kind === 'maturity' ? policy.sumAssuredPaise : null,
                    source: 'insurance-policy', sourceId: policy.id,
                });
            }
        }
    }
    events.sort((a, b) => (a.date === b.date
        ? (a.label < b.label ? -1 : a.label > b.label ? 1 : 0)
        : (a.date < b.date ? -1 : 1)));
    return events;
}

function daysBetween(fromDate, toDate) {
    const parse = (text) => {
        const [year, month, day] = text.split('-').map(Number);
        return Date.UTC(year, month - 1, day);
    };
    return Math.round((parse(toDate) - parse(fromDate)) / 86400000);
}

/**
 * Local alerts as of a supplied date: overdue and due-soon calendar
 * events, stale valuations (caller-supplied label + as-of date),
 * policies with no nominee or incomplete nominee shares, and
 * estate nominations whose shares for one asset total under 100%.
 * Nothing is sent anywhere; the dashboard renders these locally.
 */
export function deriveLocalAlerts({
    insurancePolicies = [], estateNominations = [], familyObligations = [], valuations = [],
} = {}, { asOfDate, horizonDays = 30, staleValuationDays = 45, overdueLookbackDays = 90 } = {}) {
    if (!isValidCalendarDate(asOfDate)) throw new Error('asOfDate must be a real calendar date (YYYY-MM-DD).');
    for (const [field, value] of [['horizonDays', horizonDays], ['staleValuationDays', staleValuationDays], ['overdueLookbackDays', overdueLookbackDays]]) {
        if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${field} must be a non-negative integer.`);
    }
    const policies = validateInsurancePolicies(insurancePolicies) ?? [];
    const nominations = validateEstateNominations(estateNominations) ?? [];
    const alerts = [];
    const windowFrom = addMonthsClamped(asOfDate, 0) && (() => {
        const [year, month, day] = asOfDate.split('-').map(Number);
        return new Date(Date.UTC(year, month - 1, day - overdueLookbackDays)).toISOString().slice(0, 10);
    })();
    const windowTo = (() => {
        const [year, month, day] = asOfDate.split('-').map(Number);
        return new Date(Date.UTC(year, month - 1, day + horizonDays)).toISOString().slice(0, 10);
    })();
    for (const event of deriveObligationsCalendar({ insurancePolicies: policies, familyObligations }, windowFrom, windowTo)) {
        const delta = daysBetween(asOfDate, event.date);
        alerts.push({
            type: delta < 0 ? 'overdue' : 'due-soon',
            severity: delta < 0 ? 'high' : 'medium',
            date: event.date, daysFromAsOf: delta, kind: event.kind,
            label: event.label, amountPaise: event.amountPaise,
            source: event.source, sourceId: event.sourceId,
        });
    }
    for (const valuation of valuations) {
        if (!valuation || typeof valuation.label !== 'string' || valuation.label.trim() === ''
            || !isValidCalendarDate(valuation.asOfDate)) {
            throw new Error('Each valuation alert input needs a label and a real asOfDate.');
        }
        const ageDays = daysBetween(valuation.asOfDate, asOfDate);
        if (ageDays > staleValuationDays) {
            alerts.push({
                type: 'stale-valuation', severity: 'medium', date: valuation.asOfDate,
                daysFromAsOf: -ageDays, kind: 'valuation',
                label: `${valuation.label} valuation is ${ageDays} days old`,
                amountPaise: null, source: 'valuation', sourceId: valuation.label,
            });
        }
    }
    for (const policy of policies) {
        if (policy.status !== 'active') continue;
        const total = policy.nominees.reduce((sum, nominee) => sum + nominee.shareBasisPoints, 0);
        if (total < 10000) {
            alerts.push({
                type: 'nomination-incomplete', severity: 'low', date: null, daysFromAsOf: null,
                kind: 'nomination',
                label: total === 0
                    ? `${policy.policyName} (${policy.insurer}) has no nominee recorded`
                    : `${policy.policyName} (${policy.insurer}) nominee shares total ${(total / 100).toFixed(2)}%, under 100%`,
                amountPaise: null, source: 'insurance-policy', sourceId: policy.id,
            });
        }
    }
    const byAsset = new Map();
    for (const nomination of nominations) {
        byAsset.set(nomination.assetLabel, (byAsset.get(nomination.assetLabel) ?? 0) + nomination.shareBasisPoints);
    }
    for (const [assetLabel, total] of [...byAsset.entries()].sort()) {
        if (total > 10000) {
            alerts.push({
                type: 'nomination-over-allocated', severity: 'high', date: null, daysFromAsOf: null,
                kind: 'nomination',
                label: `${assetLabel} nomination shares total ${(total / 100).toFixed(2)}%, over 100% — check the records`,
                amountPaise: null, source: 'estate-nomination', sourceId: assetLabel,
            });
        } else if (total < 10000) {
            alerts.push({
                type: 'nomination-incomplete', severity: 'low', date: null, daysFromAsOf: null,
                kind: 'nomination',
                label: `${assetLabel} nomination shares total ${(total / 100).toFixed(2)}%, under 100%`,
                amountPaise: null, source: 'estate-nomination', sourceId: assetLabel,
            });
        }
    }
    const severityRank = { high: 0, medium: 1, low: 2 };
    alerts.sort((a, b) => severityRank[a.severity] - severityRank[b.severity]
        || ((a.date ?? '9999') < (b.date ?? '9999') ? -1 : (a.date ?? '9999') > (b.date ?? '9999') ? 1 : 0)
        || (a.label < b.label ? -1 : 1));
    return alerts;
}

export function summarizeInsuranceRegister(insurancePolicies = []) {
    const policies = validateInsurancePolicies(insurancePolicies) ?? [];
    const active = policies.filter((policy) => policy.status === 'active');
    const annualPremiumPaise = active.reduce((sum, policy) => {
        const perYear = { monthly: 12, quarterly: 4, 'half-yearly': 2, annual: 1, single: 0 }[policy.premiumFrequency];
        return sum + policy.premiumPaise * perYear;
    }, 0);
    return {
        policyCount: policies.length,
        activePolicyCount: active.length,
        totalSumAssuredPaise: active.reduce((sum, policy) => sum + policy.sumAssuredPaise, 0),
        annualPremiumPaise,
        policiesWithoutNominee: active.filter((policy) => policy.nominees.length === 0).length,
    };
}

/** Insert or replace one policy by id; the whole collection revalidates. */
export function upsertInsurancePolicy(insurancePolicies, policy) {
    const policies = validateInsurancePolicies(insurancePolicies) ?? [];
    const [validated] = validateInsurancePolicies([policy]);
    const next = policies.some((item) => item.id === validated.id)
        ? policies.map((item) => (item.id === validated.id ? validated : item))
        : [...policies, validated];
    return validateInsurancePolicies(next);
}

/** Remove one policy by id; an unknown id is refused, never a silent no-op. */
export function removeInsurancePolicy(insurancePolicies, policyId) {
    const policies = validateInsurancePolicies(insurancePolicies) ?? [];
    if (!policies.some((item) => item.id === policyId)) {
        throw new Error(`No insurance policy with id '${policyId}' is recorded.`);
    }
    return validateInsurancePolicies(policies.filter((item) => item.id !== policyId));
}

function upsertEntry(entries, entry, validate) {
    const existing = validate(entries) ?? [];
    const [validated] = validate([entry]);
    const next = existing.some((item) => item.id === validated.id)
        ? existing.map((item) => (item.id === validated.id ? validated : item))
        : [...existing, validated];
    return validate(next);
}

function removeEntry(entries, entryId, validate, label) {
    const existing = validate(entries) ?? [];
    if (!existing.some((item) => item.id === entryId)) {
        throw new Error(`No ${label} with id '${entryId}' is recorded.`);
    }
    return validate(existing.filter((item) => item.id !== entryId));
}

/** Insert or replace one estate nomination by id; revalidates. */
export function upsertEstateNomination(estateNominations, nomination) {
    return upsertEntry(estateNominations, nomination, validateEstateNominations);
}

/** Remove one estate nomination by id; unknown id is refused. */
export function removeEstateNomination(estateNominations, nominationId) {
    return removeEntry(estateNominations, nominationId, validateEstateNominations, 'estate nomination');
}

/** Insert or replace one family obligation by id; revalidates. */
export function upsertFamilyObligation(familyObligations, obligation) {
    return upsertEntry(familyObligations, obligation, validateFamilyObligations);
}

/** Remove one family obligation by id; unknown id is refused. */
export function removeFamilyObligation(familyObligations, obligationId) {
    return removeEntry(familyObligations, obligationId, validateFamilyObligations, 'family obligation');
}

/**
 * Strict editor amount parsing: rupees text to integer paise.
 * Empty, negative, exponent or sub-paise (more than 2 decimal
 * places) input is refused, never rounded or read as zero
 * (owner sub-paise ruling).
 */
export function parseRupeesToPaise(text, label = 'amount') {
    const value = String(text ?? '').trim();
    if (!/^\d+(\.\d{1,2})?$/.test(value)) {
        throw new Error(`Enter ${label} in rupees with at most 2 decimal places (0 or more); sub-paise amounts are refused, not rounded.`);
    }
    const [rupees, fraction = ''] = value.split('.');
    const paise = Number(rupees) * 100 + Number(fraction.padEnd(2, '0'));
    if (!Number.isSafeInteger(paise)) throw new Error(`Enter ${label} as a smaller rupee amount.`);
    return paise;
}

/** Strict share-percent text (at most 2 decimals) to basis points. */
export function parseSharePercentToBasisPoints(text) {
    const value = String(text ?? '').trim();
    if (!/^\d+(\.\d{1,2})?$/.test(value)) {
        throw new Error('Enter the share as a percentage with at most 2 decimal places.');
    }
    const basisPoints = parseRupeesToPaise(value, 'the share percentage');
    if (basisPoints < 1 || basisPoints > 10000) {
        throw new Error('Enter the share as a percentage above 0 and at most 100.');
    }
    return basisPoints;
}

/**
 * Latest recorded valuation per ledger instrument, shaped for
 * deriveLocalAlerts' stale-valuation input. Instruments with no
 * valuation are absent (nothing is dated by guesswork); the label
 * carries the instrument name when known.
 */
export function latestValuationAlertInputs(valuations = [], instruments = []) {
    const nameById = new Map(instruments.map((item) => [item.id, item.name]));
    const latestByInstrument = new Map();
    for (const valuation of valuations) {
        if (!valuation || typeof valuation.instrumentId !== 'string'
            || typeof valuation.asOf !== 'string') continue;
        const asOfDate = valuation.asOf.slice(0, 10);
        if (!isValidCalendarDate(asOfDate)) continue;
        const existing = latestByInstrument.get(valuation.instrumentId);
        if (!existing || asOfDate > existing.asOfDate
            || (asOfDate === existing.asOfDate
                && String(valuation.recordedAt ?? '') > existing.recordedAt)) {
            latestByInstrument.set(valuation.instrumentId, {
                label: nameById.get(valuation.instrumentId) ?? valuation.instrumentId,
                asOfDate,
                recordedAt: String(valuation.recordedAt ?? ''),
            });
        }
    }
    return [...latestByInstrument.values()]
        .map(({ label, asOfDate }) => ({ label, asOfDate }))
        .sort((a, b) => a.label.localeCompare(b.label));
}

/**
 * Multi-nominee share editing (gap wave U): one nominee per line as
 * `Name | shareBasisPoints | relationship (optional)`. Shares are
 * explicit basis points (10000 = 100%); the collection validator
 * refuses totals over 10000. Empty text means no nominees recorded.
 */
export function parseNomineesText(text) {
    const lines = String(text ?? '').split('\n').map((line) => line.trim()).filter(Boolean);
    const nominees = lines.map((line) => {
        const parts = line.split('|').map((part) => part.trim());
        const [name, share, relationship] = parts;
        if (parts.length > 3 || !name || !/^\d+$/.test(share ?? '')) {
            throw new Error(`Nominee line '${line}' must look like Name | shareBasisPoints | relationship.`);
        }
        return {
            name,
            shareBasisPoints: Number(share),
            ...(relationship ? { relationship } : {}),
        };
    });
    return validateNominees(nominees, 'insurance policies');
}

export function formatNomineesText(nominees) {
    return (nominees ?? []).map((nominee) => [nominee.name, nominee.shareBasisPoints,
        ...(nominee.relationship ? [nominee.relationship] : [])].join(' | ')).join('\n');
}
