import { describe, expect, it } from 'vitest';
import {
    addMonthsClamped,
    deriveLocalAlerts,
    deriveObligationsCalendar,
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
    summarizeInsuranceRegister,
    validateEstateNominations,
    validateFamilyObligations,
    validateInsurancePolicies,
} from './obligations-register.js';

const policy = {
    id: 'pol-1', policyType: 'term-life', insurer: 'Example Life', policyName: 'Term cover',
    insuredLabel: 'Self', sumAssuredPaise: 1000000000, premiumPaise: 1200000,
    premiumFrequency: 'annual', nextPremiumDate: '2027-01-15', maturityDate: '2047-01-15',
    status: 'active', nominees: [{ name: 'Spouse', shareBasisPoints: 10000 }],
};

describe('obligations register validation', () => {
    it('accepts a complete policy and preserves optional absence', () => {
        expect(validateInsurancePolicies([policy])).toEqual([policy]);
        expect(validateInsurancePolicies(undefined)).toBeUndefined();
        expect(validateEstateNominations(undefined)).toBeUndefined();
        expect(validateFamilyObligations(undefined)).toBeUndefined();
    });

    it('refuses invented or impossible dates and sub-paise amounts', () => {
        expect(() => validateInsurancePolicies([{ ...policy, nextPremiumDate: '2027-02-30' }])).toThrow(/nextPremiumDate/);
        expect(() => validateInsurancePolicies([{ ...policy, premiumPaise: 100.5 }])).toThrow(/premiumPaise/);
        expect(() => validateFamilyObligations([{
            id: 'o1', kind: 'tax', label: 'Advance tax', dueDate: '15-03-2027', recurrence: 'none',
        }])).toThrow(/dueDate/);
    });

    it('refuses nominee shares over 100% and unknown fields', () => {
        expect(() => validateInsurancePolicies([{
            ...policy,
            nominees: [{ name: 'A', shareBasisPoints: 6000 }, { name: 'B', shareBasisPoints: 5000 }],
        }])).toThrow(/more than 10000/);
        expect(() => validateEstateNominations([{
            id: 'n1', assetLabel: 'Demat', nomineeName: 'Spouse', shareBasisPoints: 10000, legalOpinion: 'x',
        }])).toThrow(/legalOpinion/);
    });

    it('refuses duplicate ids and end before start', () => {
        expect(() => validateFamilyObligations([
            { id: 'o1', kind: 'sip', label: 'SIP', dueDate: '2027-01-05', recurrence: 'monthly' },
            { id: 'o1', kind: 'emi', label: 'EMI', dueDate: '2027-01-07', recurrence: 'monthly' },
        ])).toThrow(/duplicate id/);
        expect(() => validateFamilyObligations([{
            id: 'o2', kind: 'emi', label: 'EMI', dueDate: '2027-06-01', recurrence: 'monthly', endDate: '2027-01-01',
        }])).toThrow(/endDate/);
    });
});

describe('obligations calendar', () => {
    it('merges obligations with policy premium, maturity and renewal dates', () => {
        const events = deriveObligationsCalendar({
            insurancePolicies: [{ ...policy, renewalDate: '2027-01-20' }],
            familyObligations: [
                { id: 'sip', kind: 'sip', label: 'Index SIP', amountPaise: 5000000, dueDate: '2027-01-05', recurrence: 'monthly', endDate: '2027-03-05' },
                { id: 'tax', kind: 'tax', label: 'Advance tax (user-entered)', amountPaise: null, dueDate: '2027-03-15', recurrence: 'none' },
            ],
        }, '2027-01-01', '2027-03-31');
        expect(events.map((event) => [event.date, event.kind])).toEqual([
            ['2027-01-05', 'sip'], ['2027-01-15', 'premium'], ['2027-01-20', 'renewal'],
            ['2027-02-05', 'sip'], ['2027-03-05', 'sip'], ['2027-03-15', 'tax'],
        ]);
        expect(events[1].amountPaise).toBe(1200000);
        expect(events[5].amountPaise).toBeNull();
    });

    it('clamps month-end recurrence and excludes inactive policies', () => {
        expect(addMonthsClamped('2027-01-31', 1)).toBe('2027-02-28');
        const events = deriveObligationsCalendar({
            insurancePolicies: [{ ...policy, status: 'lapsed' }],
            familyObligations: [{ id: 'emi', kind: 'emi', label: 'Home EMI', dueDate: '2027-01-31', recurrence: 'monthly' }],
        }, '2027-01-01', '2027-03-31');
        expect(events.map((event) => event.date)).toEqual(['2027-01-31', '2027-02-28', '2027-03-31']);
    });
});

describe('local alerts', () => {
    it('flags overdue, due-soon, stale valuation and incomplete nominations', () => {
        const alerts = deriveLocalAlerts({
            insurancePolicies: [{ ...policy, nominees: [{ name: 'Spouse', shareBasisPoints: 5000 }] }],
            estateNominations: [
                { id: 'n1', assetLabel: 'Demat account', nomineeName: 'Spouse', shareBasisPoints: 6000 },
                { id: 'n2', assetLabel: 'Bank account', nomineeName: 'Spouse', shareBasisPoints: 6000 },
                { id: 'n3', assetLabel: 'Bank account', nomineeName: 'Child', shareBasisPoints: 6000 },
            ],
            familyObligations: [
                { id: 'emi', kind: 'emi', label: 'Home EMI', amountPaise: 1500000, dueDate: '2026-12-10', recurrence: 'none' },
                { id: 'sip', kind: 'sip', label: 'Index SIP', amountPaise: 5000000, dueDate: '2027-01-05', recurrence: 'none' },
            ],
            valuations: [{ label: 'Property', asOfDate: '2026-09-01' }, { label: 'Gold', asOfDate: '2026-12-15' }],
        }, { asOfDate: '2026-12-19', horizonDays: 30, staleValuationDays: 45 });
        const types = alerts.map((alert) => alert.type);
        expect(types).toContain('overdue');
        expect(types).toContain('due-soon');
        expect(types.filter((type) => type === 'stale-valuation')).toHaveLength(1);
        expect(types).toContain('nomination-over-allocated');
        expect(types.filter((type) => type === 'nomination-incomplete')).toHaveLength(2);
        expect(alerts[0].severity).toBe('high');
    });

    it('summarizes active cover and annualised premium in paise', () => {
        expect(summarizeInsuranceRegister([
            policy,
            { ...policy, id: 'pol-2', policyType: 'health', premiumFrequency: 'monthly', premiumPaise: 100000, nominees: [] },
            { ...policy, id: 'pol-3', status: 'closed' },
        ])).toEqual({
            policyCount: 3, activePolicyCount: 2, totalSumAssuredPaise: 2000000000,
            annualPremiumPaise: 1200000 + 1200000, policiesWithoutNominee: 1,
        });
    });

    it('edits and deletes policies by id, refusing unknown ids', () => {
        const edited = upsertInsurancePolicy([policy], { ...policy, premiumPaise: 1500000 });
        expect(edited).toHaveLength(1);
        expect(edited[0].premiumPaise).toBe(1500000);
        const added = upsertInsurancePolicy(edited, { ...policy, id: 'pol-9' });
        expect(added.map((item) => item.id)).toEqual(['pol-1', 'pol-9']);
        expect(removeInsurancePolicy(added, 'pol-1').map((item) => item.id)).toEqual(['pol-9']);
        expect(() => removeInsurancePolicy(added, 'nope')).toThrow(/No insurance policy/);
    });

    it('feeds latest ledger valuations into stale alerts', () => {
        const inputs = latestValuationAlertInputs([
            { instrumentId: 'a', asOf: '2026-01-01T00:00:00.000Z', recordedAt: '2026-01-02T00:00:00.000Z' },
            { instrumentId: 'a', asOf: '2026-10-01T00:00:00.000Z', recordedAt: '2026-10-02T00:00:00.000Z' },
            { instrumentId: 'b', asOf: '2026-12-15T00:00:00.000Z', recordedAt: '2026-12-16T00:00:00.000Z' },
            { instrumentId: 'c', asOf: 'not-a-date' },
        ], [{ id: 'a', name: 'Stock A' }, { id: 'b', name: 'Fund B' }]);
        expect(inputs).toEqual([
            { label: 'Fund B', asOfDate: '2026-12-15' },
            { label: 'Stock A', asOfDate: '2026-10-01' },
        ]);
        const alerts = deriveLocalAlerts({ valuations: inputs }, { asOfDate: '2026-12-19' });
        expect(alerts.filter((alert) => alert.type === 'stale-valuation')
            .map((alert) => alert.label)).toEqual(['Stock A valuation is 79 days old']);
    });
});

describe('register editors (estate/obligations CRUD and strict inputs)', () => {
    it('edits and deletes estate nominations and obligations by id', () => {
        const nomination = { id: 'n1', assetLabel: 'Demat', nomineeName: 'Spouse', shareBasisPoints: 6000, notes: 'recorded at broker' };
        const edited = upsertEstateNomination([nomination], { ...nomination, shareBasisPoints: 10000 });
        expect(edited).toEqual([{ ...nomination, shareBasisPoints: 10000 }]);
        expect(removeEstateNomination(edited, 'n1')).toEqual([]);
        expect(() => removeEstateNomination(edited, 'nope')).toThrow(/No estate nomination/);

        const obligation = { id: 'o1', kind: 'emi', label: 'Home EMI', amountPaise: 1500000, dueDate: '2027-01-31', recurrence: 'monthly', sourceLabel: 'Bank', notes: 'floating' };
        const moved = upsertFamilyObligation([obligation], { ...obligation, dueDate: '2027-02-15' });
        expect(moved[0]).toEqual({ ...obligation, dueDate: '2027-02-15' });
        expect(upsertFamilyObligation(moved, { ...obligation, id: 'o2' }).map((item) => item.id)).toEqual(['o1', 'o2']);
        expect(removeFamilyObligation(moved, 'o1')).toEqual([]);
        expect(() => removeFamilyObligation(moved, 'nope')).toThrow(/No family obligation/);
    });

    it('keeps current occurrences of a decades-old monthly obligation', () => {
        const events = deriveObligationsCalendar({
            familyObligations: [{ id: 'emi', kind: 'emi', label: 'Home EMI', dueDate: '2005-01-31', recurrence: 'monthly' }],
        }, '2026-12-01', '2027-02-28');
        expect(events.map((event) => event.date)).toEqual(['2026-12-31', '2027-01-31', '2027-02-28']);
    });

    it('refuses sub-paise, empty and exponent rupee input instead of rounding', () => {
        expect(parseRupeesToPaise('1234.5')).toBe(123450);
        expect(parseRupeesToPaise('0')).toBe(0);
        for (const bad of ['', '10.005', '-5', '1e3', '1,000', '.5']) {
            expect(() => parseRupeesToPaise(bad)).toThrow(/sub-paise/);
        }
        expect(parseSharePercentToBasisPoints('33.33')).toBe(3333);
        expect(() => parseSharePercentToBasisPoints('33.333')).toThrow(/2 decimal/);
        expect(() => parseSharePercentToBasisPoints('0')).toThrow(/above 0/);
        expect(() => parseSharePercentToBasisPoints('100.01')).toThrow(/at most 100/);
    });

    it('refuses nominee lines with extra fields instead of truncating', () => {
        expect(() => parseNomineesText('A | 5000 | spouse | extra')).toThrow(/must look like/);
    });
});
