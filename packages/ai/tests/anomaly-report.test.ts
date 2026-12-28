import { describe, expect, it } from 'vitest';

import type {
    AiReportEvidence,
    AllocationSliceInput,
    AllocationTargetInput,
    AnomalyTransactionInput,
    TransactionAnomalyThresholds,
} from '../src/anomaly-report.js';
import {
    detectAllocationAnomalies,
    detectUnusualTransactions,
    evidenceFromFindings,
    formatEvidenceMarker,
    runAnomalyScan,
    validateAiReport,
} from '../src/anomaly-report.js';
import { AiError } from '../src/contracts.js';

const THRESHOLDS: TransactionAnomalyThresholds = {
    amountMultipleOfMedian: 5,
    minimumSampleSize: 4,
    duplicateMinimumCount: 2,
    flagMissingCategory: true,
};

function txn(
    id: string,
    date: string,
    amountMinor: number,
    category: string | null = 'groceries',
): AnomalyTransactionInput {
    return { id, date, amountMinor, category };
}

describe('detectUnusualTransactions: amount multiple of median', () => {
    // Magnitudes 10000, 12000, 11000, 13000, 10000, 90000.
    // Sorted: 10000, 10000, 11000, 12000, 13000, 90000 -> median 11500.
    // 90000 / 11500 = 7.8261x.
    const transactions = [
        txn('t1', '2026-12-01', 10000),
        txn('t2', '2026-12-02', 12000),
        txn('t3', '2026-12-03', 11000),
        txn('t4', '2026-12-04', 13000),
        txn('t5', '2026-12-05', 10000),
        txn('t6', '2026-12-06', 90000),
    ];

    it('flags an amount at least the explicit multiple of the median', () => {
        const result = detectUnusualTransactions(transactions, THRESHOLDS);
        expect(result.missingDataWarnings).toEqual([]);
        expect(result.findings).toHaveLength(1);
        const finding = result.findings[0];
        expect(finding?.kind).toBe('amount-multiple-of-median');
        // 7.8261x is above the 5x trigger but below twice it.
        expect(finding?.severity).toBe('medium');
        expect(finding?.evidenceRefs).toEqual([
            { evidenceId: 't6', description: 'transaction record t6' },
        ]);
        expect(finding?.observed).toEqual({
            amountMinor: 90000,
            medianMagnitudeMinor: 11500,
            multipleOfMedian: 7.8261,
            sampleSize: 6,
        });
        expect(finding?.missingDataWarnings).toEqual([]);
    });

    it('escalates severity at twice the caller multiple, same trigger data', () => {
        const result = detectUnusualTransactions(transactions, {
            ...THRESHOLDS,
            amountMultipleOfMedian: 3,
        });
        expect(result.findings).toHaveLength(1);
        expect(result.findings[0]?.severity).toBe('high');
    });

    it('flags an amount exactly at the multiple', () => {
        // Median of 10000, 10000, 10000, 50000 is 10000; 50000 is exactly 5x.
        const result = detectUnusualTransactions(
            [
                txn('a', '2026-12-01', 10000),
                txn('b', '2026-12-02', 10000),
                txn('c', '2026-12-03', 10000),
                txn('d', '2026-12-04', 50000),
            ],
            THRESHOLDS,
        );
        expect(result.findings.map((f) => f.evidenceRefs[0]?.evidenceId)).toEqual(['d']);
    });

    it('compares magnitude, so a large negative amount is flagged', () => {
        // Magnitudes 10000, 11000, 9000, 60000 -> median 10500; 60000/10500 = 5.7143x.
        const result = detectUnusualTransactions(
            [
                txn('a', '2026-12-01', -10000),
                txn('b', '2026-12-02', -11000),
                txn('c', '2026-12-03', -9000),
                txn('d', '2026-12-04', -60000),
            ],
            THRESHOLDS,
        );
        expect(result.findings).toHaveLength(1);
        expect(result.findings[0]?.observed['amountMinor']).toBe(-60000);
        expect(result.findings[0]?.observed['multipleOfMedian']).toBe(5.7143);
    });

    it('warns and does not run the median check below the explicit sample size', () => {
        const result = detectUnusualTransactions(
            [txn('a', '2026-12-01', 10000), txn('b', '2026-12-02', 999999)],
            { ...THRESHOLDS, minimumSampleSize: 10 },
        );
        expect(result.findings).toEqual([]);
        expect(result.missingDataWarnings).toHaveLength(1);
        expect(result.missingDataWarnings[0]).toContain('minimumSampleSize 10');
    });

    it('warns instead of dividing by a zero median', () => {
        const result = detectUnusualTransactions(
            [
                txn('a', '2026-12-01', 0),
                txn('b', '2026-12-02', 0),
                txn('c', '2026-12-03', 0),
                txn('d', '2026-12-04', 50000),
            ],
            THRESHOLDS,
        );
        expect(result.findings).toEqual([]);
        expect(result.missingDataWarnings[0]).toContain('median transaction amount magnitude is 0');
    });

    it('warns on an empty set rather than reporting clean', () => {
        const result = detectUnusualTransactions([], THRESHOLDS);
        expect(result.findings).toEqual([]);
        expect(result.missingDataWarnings).toEqual([
            'No transactions were supplied; unusual-transaction checks were not run.',
        ]);
    });
});

describe('detectUnusualTransactions: duplicates and missing category', () => {
    it('flags a duplicate amount+date group with all records as evidence', () => {
        const result = detectUnusualTransactions(
            [
                txn('dup-b', '2026-12-01', 25000),
                txn('dup-a', '2026-12-01', 25000),
                txn('dup-c', '2026-12-01', 25000),
                txn('other', '2026-12-02', 25000),
            ],
            { ...THRESHOLDS, minimumSampleSize: 100 },
        );
        const duplicates = result.findings.filter((f) => f.kind === 'duplicate-amount-date');
        expect(duplicates).toHaveLength(1);
        expect(duplicates[0]?.severity).toBe('medium');
        expect(duplicates[0]?.evidenceRefs.map((r) => r.evidenceId)).toEqual([
            'dup-a',
            'dup-b',
            'dup-c',
        ]);
        expect(duplicates[0]?.observed).toEqual({
            amountMinor: 25000,
            date: '2026-12-01',
            count: 3,
        });
        expect(duplicates[0]?.missingDataWarnings[0]).toContain('amount and date only');
    });

    it('respects the explicit duplicate minimum count', () => {
        const result = detectUnusualTransactions(
            [txn('a', '2026-12-01', 7000), txn('b', '2026-12-01', 7000)],
            { ...THRESHOLDS, minimumSampleSize: 100, duplicateMinimumCount: 3 },
        );
        expect(result.findings).toEqual([]);
    });

    it('flags missing, null and blank categories as low severity when enabled', () => {
        const result = detectUnusualTransactions(
            [
                txn('a', '2026-12-01', 1000, null),
                txn('b', '2026-12-02', 2000, '   '),
                { id: 'c', date: '2026-12-03', amountMinor: 3000 },
                txn('d', '2026-12-04', 4000, 'rent'),
            ],
            { ...THRESHOLDS, minimumSampleSize: 100 },
        );
        const missing = result.findings.filter((f) => f.kind === 'missing-category');
        expect(missing.map((f) => f.evidenceRefs[0]?.evidenceId)).toEqual(['a', 'b', 'c']);
        expect(missing.every((f) => f.severity === 'low')).toBe(true);
        expect(missing[0]?.missingDataWarnings[0]).toContain('Category is missing');
    });

    it('does not flag missing categories when the caller disables it', () => {
        const result = detectUnusualTransactions([txn('a', '2026-12-01', 1000, null)], {
            ...THRESHOLDS,
            minimumSampleSize: 100,
            flagMissingCategory: false,
        });
        expect(result.findings).toEqual([]);
    });
});

describe('detectUnusualTransactions: invalid input fails closed', () => {
    it('rejects thresholds that cannot mean what they claim', () => {
        expect(() =>
            detectUnusualTransactions([], { ...THRESHOLDS, amountMultipleOfMedian: 1 }),
        ).toThrow(/must be > 1/);
        expect(() =>
            detectUnusualTransactions([], { ...THRESHOLDS, duplicateMinimumCount: 1 }),
        ).toThrow(/integer >= 2/);
        expect(() =>
            detectUnusualTransactions([], { ...THRESHOLDS, minimumSampleSize: 0 }),
        ).toThrow(/positive integer/);
        expect(() =>
            detectUnusualTransactions([], {
                ...THRESHOLDS,
                flagMissingCategory: 'yes' as unknown as boolean,
            }),
        ).toThrow(/explicit boolean/);
        expect(() =>
            detectUnusualTransactions([], {
                ...THRESHOLDS,
                typoThreshold: 3,
            } as TransactionAnomalyThresholds),
        ).toThrow(/unknown field 'typoThreshold'/);
    });

    it('rejects duplicate ids, impossible dates and fractional minor units', () => {
        expect(() =>
            detectUnusualTransactions(
                [txn('a', '2026-12-01', 100), txn('a', '2026-12-02', 200)],
                THRESHOLDS,
            ),
        ).toThrow(AiError);
        expect(() => detectUnusualTransactions([txn('a', '2026-02-30', 100)], THRESHOLDS)).toThrow(
            /real calendar date/,
        );
        expect(() =>
            detectUnusualTransactions([txn('a', '2026-12-01', 100.5)], THRESHOLDS),
        ).toThrow(/integer number of minor units/);
    });
});

const SLICES: AllocationSliceInput[] = [
    { key: 'equity', valueMinor: 70000, evidenceId: 'ev-equity' },
    { key: 'debt', valueMinor: 20000, evidenceId: 'ev-debt' },
    { key: 'gold', valueMinor: 10000, evidenceId: 'ev-gold' },
];
const TARGETS: AllocationTargetInput[] = [
    { key: 'equity', targetPercent: 60, evidenceId: 'ev-target-equity' },
    { key: 'debt', targetPercent: 30, evidenceId: 'ev-target-debt' },
    { key: 'gold', targetPercent: 10, evidenceId: 'ev-target-gold' },
];

describe('detectAllocationAnomalies', () => {
    it('flags drift beyond tolerance and concentration above the limit', () => {
        // Total 100000 -> weights 70/20/10 against targets 60/30/10.
        // Drift +10 and -10 (tolerance 5, so high); equity 70 > limit 65.
        const result = detectAllocationAnomalies(SLICES, TARGETS, {
            driftTolerancePercentagePoints: 5,
            concentrationLimitPercent: 65,
        });
        expect(result.missingDataWarnings).toEqual([]);
        expect(
            result.findings.map((f) => `${f.kind}:${String(f.observed['key'])}:${f.severity}`),
        ).toEqual([
            'allocation-drift:debt:high',
            'allocation-drift:equity:high',
            'concentration-breach:equity:high',
        ]);
        const equityDrift = result.findings[1];
        expect(equityDrift?.observed).toEqual({
            key: 'equity',
            actualPercent: 70,
            targetPercent: 60,
            driftPercentagePoints: 10,
        });
        expect(equityDrift?.evidenceRefs.map((r) => r.evidenceId)).toEqual([
            'ev-equity',
            'ev-target-equity',
        ]);
        expect(result.findings[2]?.observed['weightPercent']).toBe(70);
    });

    it('treats exactly-at-tolerance drift and exactly-at-limit weight as permitted', () => {
        // Weights 65/35, targets 60/40: drift exactly 5, weight exactly 65.
        const result = detectAllocationAnomalies(
            [
                { key: 'equity', valueMinor: 65000, evidenceId: 'ev-equity' },
                { key: 'debt', valueMinor: 35000, evidenceId: 'ev-debt' },
            ],
            [
                { key: 'equity', targetPercent: 60, evidenceId: 'ev-target-equity' },
                { key: 'debt', targetPercent: 40, evidenceId: 'ev-target-debt' },
            ],
            { driftTolerancePercentagePoints: 5, concentrationLimitPercent: 65 },
        );
        expect(result.findings).toEqual([]);
        expect(result.missingDataWarnings).toEqual([]);
    });

    it('labels drift below twice the tolerance as medium', () => {
        // Weights 67/33, targets 60/40: drift 7 points, tolerance 5.
        const result = detectAllocationAnomalies(
            [
                { key: 'equity', valueMinor: 67000, evidenceId: 'ev-equity' },
                { key: 'debt', valueMinor: 33000, evidenceId: 'ev-debt' },
            ],
            [
                { key: 'equity', targetPercent: 60, evidenceId: 'ev-target-equity' },
                { key: 'debt', targetPercent: 40, evidenceId: 'ev-target-debt' },
            ],
            { driftTolerancePercentagePoints: 5, concentrationLimitPercent: 90 },
        );
        expect(result.findings.map((f) => f.severity)).toEqual(['medium', 'medium']);
    });

    it('warns on unmatched slices/targets and non-100 target sums, without renormalising', () => {
        // Weights: equity 80, debt 20. Targets equity 70 + cash 10 = 80.
        const result = detectAllocationAnomalies(
            [
                { key: 'equity', valueMinor: 80000, evidenceId: 'ev-equity' },
                { key: 'debt', valueMinor: 20000, evidenceId: 'ev-debt' },
            ],
            [
                { key: 'equity', targetPercent: 70, evidenceId: 'ev-target-equity' },
                { key: 'cash', targetPercent: 10, evidenceId: 'ev-target-cash' },
            ],
            { driftTolerancePercentagePoints: 5, concentrationLimitPercent: 90 },
        );
        expect(result.missingDataWarnings).toHaveLength(3);
        expect(result.missingDataWarnings[0]).toContain('sum to 80%, not 100%');
        expect(result.missingDataWarnings[1]).toContain("'debt' has no explicit target");
        expect(result.missingDataWarnings[2]).toContain("'cash' has no matching slice");
        // Equity drift +10 as supplied (not renormalised to 87.5 target);
        // cash assessed at 0% against its 10% target.
        const byKey = new Map(result.findings.map((f) => [String(f.observed['key']), f]));
        expect(byKey.get('equity')?.observed['driftPercentagePoints']).toBe(10);
        const cash = byKey.get('cash');
        expect(cash?.observed['actualPercent']).toBe(0);
        expect(cash?.evidenceRefs.map((r) => r.evidenceId)).toEqual(['ev-target-cash']);
        expect(cash?.missingDataWarnings[0]).toContain('No slice was supplied');
    });

    it('warns and assesses nothing when the total value is zero', () => {
        const result = detectAllocationAnomalies(
            [{ key: 'equity', valueMinor: 0, evidenceId: 'ev-equity' }],
            [{ key: 'equity', targetPercent: 100, evidenceId: 'ev-target-equity' }],
            { driftTolerancePercentagePoints: 5, concentrationLimitPercent: 50 },
        );
        expect(result.findings).toEqual([]);
        expect(result.missingDataWarnings[0]).toContain('not assessed');
    });

    it('rejects invalid slices, targets and thresholds', () => {
        const thresholds = { driftTolerancePercentagePoints: 5, concentrationLimitPercent: 65 };
        expect(() =>
            detectAllocationAnomalies(
                [...SLICES, { key: 'equity', valueMinor: 1, evidenceId: 'ev-other' }],
                TARGETS,
                thresholds,
            ),
        ).toThrow(/duplicate key 'equity'/);
        expect(() =>
            detectAllocationAnomalies(
                [{ key: 'equity', valueMinor: -1, evidenceId: 'ev-equity' }],
                TARGETS,
                thresholds,
            ),
        ).toThrow(/non-negative/);
        expect(() =>
            detectAllocationAnomalies(
                SLICES,
                [{ key: 'equity', targetPercent: 101, evidenceId: 'ev-target-equity' }],
                thresholds,
            ),
        ).toThrow(/\[0, 100\]/);
        expect(() =>
            detectAllocationAnomalies(SLICES, TARGETS, {
                driftTolerancePercentagePoints: 5,
                concentrationLimitPercent: 0,
            }),
        ).toThrow(/\(0, 100\]/);
        expect(() =>
            detectAllocationAnomalies(
                SLICES,
                [{ key: 'equity', targetPercent: 60, evidenceId: 'ev-equity' }],
                thresholds,
            ),
        ).toThrow(/reuses evidence id 'ev-equity'/);
    });
});

describe('runAnomalyScan and evidenceFromFindings', () => {
    it('reports omitted sections as not assessed', () => {
        const result = runAnomalyScan({});
        expect(result.findings).toEqual([]);
        expect(result.missingDataWarnings).toEqual([
            'Transactions were not supplied; unusual transactions were not assessed.',
            'Allocation was not supplied; drift and concentration were not assessed.',
        ]);
    });

    it('refuses a section supplied without its explicit thresholds', () => {
        expect(() => runAnomalyScan({ transactions: [] })).toThrow(/never defaulted/);
        expect(() => runAnomalyScan({ allocationSlices: SLICES })).toThrow(/never defaulted/);
    });

    it('merges sections and deduplicates finding evidence', () => {
        const result = runAnomalyScan({
            transactions: [
                txn('dup-a', '2026-12-01', 25000, null),
                txn('dup-b', '2026-12-01', 25000),
            ],
            transactionThresholds: { ...THRESHOLDS, minimumSampleSize: 100 },
            allocationSlices: SLICES,
            allocationTargets: TARGETS,
            allocationThresholds: {
                driftTolerancePercentagePoints: 5,
                concentrationLimitPercent: 65,
            },
        });
        const kinds = result.findings.map((f) => f.kind);
        expect(kinds).toContain('duplicate-amount-date');
        expect(kinds).toContain('missing-category');
        expect(kinds).toContain('concentration-breach');
        // dup-a evidences two findings but appears once in the evidence set.
        const evidence = evidenceFromFindings(result.findings);
        const ids = evidence.map((e) => e.evidenceId);
        expect(ids.filter((id) => id === 'dup-a')).toHaveLength(1);
        expect(ids).toEqual([...ids].sort());
    });
});

const EVIDENCE: AiReportEvidence[] = [
    { evidenceId: 'ev-txn-big', description: 'transaction record t6' },
    { evidenceId: 'ev-alloc-equity', description: "allocation slice 'equity'" },
    { evidenceId: 'ev-2026-001', description: 'source record with digits in its id' },
];

function validReport(): Record<string, unknown> {
    return {
        reportId: 'report-1',
        narrative:
            'The largest transaction was 90000 [evidence:ev-txn-big] minor units.\n' +
            'Assumption: inflation stays at 6% for planning.',
        numericClaims: [
            {
                claimId: 'claim-1',
                label: 'largest transaction amount, minor units',
                value: 90000,
                evidenceIds: ['ev-txn-big'],
            },
            {
                claimId: 'claim-2',
                label: 'equity weight percent',
                value: 70,
                evidenceIds: ['ev-alloc-equity'],
            },
        ],
        assumptions: [{ assumptionId: 'a1', text: 'Assumption: amounts are integer minor units.' }],
        confidence: 0.8,
    };
}

describe('validateAiReport: valid reports', () => {
    it('accepts cited claims, cited narrative numbers and labelled assumptions', () => {
        const result = validateAiReport(validReport(), EVIDENCE);
        expect(result.valid).toBe(true);
        expect(result.issues).toEqual([]);
        expect(result.citedEvidenceIds).toEqual(['ev-alloc-equity', 'ev-txn-big']);
    });

    it('does not treat digits inside a citation marker as an uncited number', () => {
        const result = validateAiReport(
            {
                reportId: 'report-2',
                narrative: `See the source record ${formatEvidenceMarker('ev-2026-001')}.`,
                numericClaims: [],
                assumptions: [],
                confidence: 1,
            },
            EVIDENCE,
        );
        expect(result.valid).toBe(true);
        expect(result.citedEvidenceIds).toEqual(['ev-2026-001']);
    });

    it('accepts percent and comma-grouped numbers when cited', () => {
        const report = validReport();
        report['narrative'] =
            'Equity weighs 70% [evidence:ev-alloc-equity] of 1,00,000 [evidence:ev-alloc-equity] minor units.';
        expect(validateAiReport(report, EVIDENCE).valid).toBe(true);
    });
});

describe('validateAiReport: refused reports fail closed', () => {
    it('refuses a numeric claim citing no evidence', () => {
        const report = validReport();
        report['numericClaims'] = [
            { claimId: 'claim-1', label: 'amount', value: 90000, evidenceIds: [] },
        ];
        const result = validateAiReport(report, EVIDENCE);
        expect(result.valid).toBe(false);
        expect(result.issues.map((i) => i.code)).toContain('uncited-numeric-claim');
        expect(result.issues[0]?.claimId).toBe('claim-1');
    });

    it('refuses a fabricated evidence id on a claim', () => {
        const report = validReport();
        report['numericClaims'] = [
            { claimId: 'claim-1', label: 'amount', value: 90000, evidenceIds: ['ev-invented'] },
        ];
        const result = validateAiReport(report, EVIDENCE);
        expect(result.valid).toBe(false);
        const issue = result.issues.find((i) => i.code === 'unknown-evidence-id');
        expect(issue?.evidenceId).toBe('ev-invented');
        expect(result.citedEvidenceIds).not.toContain('ev-invented');
    });

    it('refuses an uncited number in the narrative', () => {
        const report = validReport();
        report['narrative'] = 'Returns grew 12% last year.';
        const result = validateAiReport(report, EVIDENCE);
        expect(result.valid).toBe(false);
        expect(result.issues.map((i) => i.code)).toContain('uncited-number-in-narrative');
    });

    it('refuses a number whose citation does not immediately follow it', () => {
        const report = validReport();
        report['narrative'] = 'The amount was 90000. [evidence:ev-txn-big]';
        const result = validateAiReport(report, EVIDENCE);
        expect(result.valid).toBe(false);
        expect(result.issues.map((i) => i.code)).toContain('uncited-number-in-narrative');
    });

    it('refuses a fabricated citation marker in the narrative', () => {
        const report = validReport();
        report['narrative'] = 'The amount was 90000 [evidence:ev-made-up] minor units.';
        const result = validateAiReport(report, EVIDENCE);
        expect(result.valid).toBe(false);
        expect(result.issues.map((i) => i.code)).toContain('unknown-evidence-id');
    });

    it('requires confidence as a fraction in 0..1', () => {
        const missing = validReport();
        delete missing['confidence'];
        expect(validateAiReport(missing, EVIDENCE).issues.map((i) => i.code)).toContain(
            'missing-confidence',
        );
        const percent = validReport();
        percent['confidence'] = 85;
        const percentResult = validateAiReport(percent, EVIDENCE);
        expect(percentResult.valid).toBe(false);
        expect(percentResult.issues.map((i) => i.code)).toContain('invalid-confidence');
        const nan = validReport();
        nan['confidence'] = Number.NaN;
        expect(validateAiReport(nan, EVIDENCE).valid).toBe(false);
    });

    it('refuses unlabelled assumptions in the list and in the narrative', () => {
        const list = validReport();
        list['assumptions'] = [{ assumptionId: 'a1', text: 'Inflation stays low.' }];
        expect(validateAiReport(list, EVIDENCE).issues.map((i) => i.code)).toContain(
            'unlabelled-assumption',
        );
        const narrative = validReport();
        narrative['narrative'] = 'We assume returns continue.';
        expect(validateAiReport(narrative, EVIDENCE).issues.map((i) => i.code)).toContain(
            'unlabelled-assumption',
        );
    });

    it('refuses malformed reports and unknown fields', () => {
        expect(validateAiReport(null, EVIDENCE).valid).toBe(false);
        expect(validateAiReport('a report', EVIDENCE).issues[0]?.code).toBe('malformed-report');
        const unknownField = validReport();
        unknownField['recommendation'] = 'buy';
        expect(validateAiReport(unknownField, EVIDENCE).valid).toBe(false);
        const noAssumptions = validReport();
        delete noAssumptions['assumptions'];
        expect(validateAiReport(noAssumptions, EVIDENCE).valid).toBe(false);
        const duplicateClaim = validReport();
        duplicateClaim['numericClaims'] = [
            { claimId: 'c', label: 'x', value: 1, evidenceIds: ['ev-txn-big'] },
            { claimId: 'c', label: 'y', value: 2, evidenceIds: ['ev-txn-big'] },
        ];
        expect(validateAiReport(duplicateClaim, EVIDENCE).valid).toBe(false);
        const infinite = validReport();
        infinite['numericClaims'] = [
            {
                claimId: 'c',
                label: 'x',
                value: Number.POSITIVE_INFINITY,
                evidenceIds: ['ev-txn-big'],
            },
        ];
        expect(validateAiReport(infinite, EVIDENCE).valid).toBe(false);
    });

    it('throws on a malformed caller-supplied evidence set', () => {
        expect(() =>
            validateAiReport(validReport(), [
                { evidenceId: 'ev-x', description: 'one' },
                { evidenceId: 'ev-x', description: 'two' },
            ]),
        ).toThrow(/duplicate evidence id 'ev-x'/);
    });
});

describe('anomaly findings feeding AI report validation', () => {
    it('accepts a report citing only finding evidence, refuses anything beyond it', () => {
        const scan = detectUnusualTransactions(
            [txn('dup-a', '2026-12-01', 25000), txn('dup-b', '2026-12-01', 25000)],
            { ...THRESHOLDS, minimumSampleSize: 100 },
        );
        const evidence = evidenceFromFindings(scan.findings);
        expect(evidence.map((e) => e.evidenceId)).toEqual(['dup-a', 'dup-b']);

        const report = {
            reportId: 'report-dup',
            narrative:
                'Two transactions of 25000 [evidence:dup-a] minor units share one date [evidence:dup-b].',
            numericClaims: [
                {
                    claimId: 'claim-1',
                    label: 'duplicate amount, minor units',
                    value: 25000,
                    evidenceIds: ['dup-a', 'dup-b'],
                },
            ],
            assumptions: [],
            confidence: 0.9,
        };
        expect(validateAiReport(report, evidence).valid).toBe(true);

        const fabricated = {
            ...report,
            numericClaims: [
                {
                    claimId: 'claim-1',
                    label: 'duplicate amount, minor units',
                    value: 25000,
                    evidenceIds: ['dup-a', 'dup-c'],
                },
            ],
        };
        const refused = validateAiReport(fabricated, evidence);
        expect(refused.valid).toBe(false);
        expect(refused.issues.map((i) => i.code)).toContain('unknown-evidence-id');
    });
});
