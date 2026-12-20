import { describe, expect, it } from 'vitest';

import { parseAiResearchRecords as parseCanonical } from '@pfo/research';

import {
    appendAiResearchExplanation,
    appendAiResearchRecommendation,
    emptyAiResearchRecords,
    parseAiResearchRecords,
    readAiResearchRecords,
    serializeAiResearchRecords,
} from '../ai-research-records.js';
import { summarizeValidatedBackup, validateBackupPayload } from '../backup.js';

const explanation = {
    id: 'explanation-1',
    createdAt: '2026-12-19T01:00:00.000Z',
    portfolioLabel: 'Family portfolio (synthetic)',
    asOf: '2026-12-19T00:00:00.000Z',
    deterministicSection: [
        'Family portfolio (synthetic) — deterministic figures as of 2026-12-19T00:00:00.000Z',
        '- Net worth: ₹10,00,000.00 [fact:net-worth] (actual, source: canonical analytics (synthetic), as of 2026-12-19T00:00:00.000Z)',
        'Missing information:',
        '- Sector classification not recorded',
    ].join('\n'),
    commentary: 'Stub commentary (no model was called): the deterministic figures above are the complete basis for review [fact:net-worth].',
    citations: ['net-worth'],
    facts: [{
        id: 'net-worth', label: 'Net worth', displayValue: '₹10,00,000.00',
        numericValues: [1000000], sourceName: 'canonical analytics (synthetic)',
        asOf: '2026-12-19T00:00:00.000Z', freshness: 'actual',
    }],
    assumptions: [],
    missingInformation: ['Sector classification not recorded'],
    providerKind: 'local',
    modelId: 'local-deterministic-stub',
    promptVersion: 'portfolio-explanation-v1',
    advisoryOnly: true,
};

const recommendation = {
    id: 'recommendation-1',
    createdAt: '2026-12-19T02:00:00.000Z',
    expiresAt: '2027-01-19T02:00:00.000Z',
    title: 'Review concentration (synthetic)',
    action: 'review',
    rationale: 'Net worth rests on one recorded figure.',
    factIds: ['net-worth'],
    assumptions: ['Figures are as recorded'],
    risks: ['Classification missing'],
    status: 'draft',
    execution: 'none-advisory-only',
};

const REQUIRED = ['records', 'goals', 'cashFlowEntries', 'budgets', 'historicalSnapshots',
    'investmentAccounts', 'investmentInstruments', 'investmentTransactions', 'investmentValuations',
    'investmentCashAccounts', 'investmentCashMovements', 'investmentCashTransfers', 'investmentCashStatements',
    'investmentAllocationPolicies', 'investmentConcentrationPolicies', 'investmentExposureClassifications',
    'investmentExposurePolicies', 'investmentDrawdownSnapshots', 'investmentDrawdownCalendars',
    'investmentStatementEvidence', 'familyMembers', 'familyInstitutions', 'familyAccounts',
    'familyManualHoldings', 'familyLiabilities', 'ledgerImportTemplates', 'ledgerPendingReviewQueue',
    'ledgerReconciliationHistory', 'investmentCorporateActions', 'accountLinks',
    'ledgerCorrectionProposals', 'ledgerReconciliationFindings', 'investmentLedgerImportOutcomes'];

function minimalV16(extra = {}) {
    const payload = { schemaVersion: 16, currency: 'INR', exportedAt: '2026-12-19T00:00:00.000Z', ...extra };
    for (const key of REQUIRED) payload[key] = [];
    return payload;
}

function memoryStorage() {
    const map = new Map();
    return {
        getItem: (key) => map.get(key) ?? null,
        setItem: (key, value) => map.set(key, value),
    };
}

describe('AI research records mirror (gap wave T)', () => {
    it('parses identically to the canonical research parser', () => {
        const records = { version: 1, explanations: [explanation], recommendations: [recommendation] };
        expect(parseAiResearchRecords(records)).toEqual(parseCanonical(records));
        expect(parseAiResearchRecords(emptyAiResearchRecords()))
            .toEqual(parseCanonical(emptyAiResearchRecords()));
    });

    it('refuses tampered, inventing and execution-carrying records', () => {
        expect(() => parseAiResearchRecords({
            version: 1,
            explanations: [{ ...explanation, deterministicSection: 'Higher.' }],
            recommendations: [],
        })).toThrow(/tampered/);
        expect(() => parseAiResearchRecords({
            version: 1,
            explanations: [{ ...explanation, commentary: 'Returns 42 percent [fact:net-worth].' }],
            recommendations: [],
        })).toThrow(/not in the supplied facts/);
        expect(() => parseAiResearchRecords({
            version: 1, explanations: [],
            recommendations: [{ ...recommendation, order: 'buy' }],
        })).toThrow(/forbidden execution field/);
    });

    it('binds numbers to same-sentence citations and rejects spelled-out numbers', () => {
        const withCommentary = (commentary) => ({
            version: 1,
            explanations: [{ ...explanation, commentary }],
            recommendations: [],
        });
        expect(() => parseAiResearchRecords(
            withCommentary('Net worth is 1000000. Recorded figure [fact:net-worth].')
        )).toThrow(/without a citation in the same sentence/);
        expect(() => parseAiResearchRecords(
            withCommentary('Returns of ten percent are expected [fact:net-worth].')
        )).toThrow(/spells out a number/);
        expect(() => parseAiResearchRecords(
            withCommentary('Growth from 1000000 [fact:net-worth] is guaranteed.')
        )).toThrow(/guaranteed/);
        expect(parseAiResearchRecords(
            withCommentary('Net worth is 1000000 [fact:net-worth] and returns are not guaranteed.')
        ).explanations).toHaveLength(1);
        // Canonical parser agrees on the tightened guard.
        expect(() => parseCanonical(
            withCommentary('Returns of ten percent are expected [fact:net-worth].')
        )).toThrow(/spells out a number/);
    });

    it('appends through storage and preserves absence in backups', () => {
        const storage = memoryStorage();
        expect(readAiResearchRecords(storage)).toEqual(emptyAiResearchRecords());
        appendAiResearchExplanation(storage, explanation);
        const records = appendAiResearchRecommendation(storage, recommendation);
        expect(readAiResearchRecords(storage)).toEqual(records);
        expect(serializeAiResearchRecords(records)).toContain('explanation-1');

        const absent = validateBackupPayload(minimalV16(), 'INR');
        expect(absent.aiResearchRecords).toBeUndefined();
        expect(absent.includesAiResearchRecords).toBeUndefined();

        const present = validateBackupPayload(minimalV16({ aiResearchRecords: records }), 'INR');
        expect(present.includesAiResearchRecords).toBe(true);
        const preview = summarizeValidatedBackup(present);
        expect(preview.aiExplanationCount).toBe(1);
        expect(preview.aiRecommendationCount).toBe(1);

        expect(() => validateBackupPayload(minimalV16({
            aiResearchRecords: { version: 1, explanations: [{ ...explanation, advisoryOnly: false }], recommendations: [] },
        }), 'INR')).toThrow(/AI research records are invalid/);
    });
});
