import { describe, expect, it } from 'vitest';

import {
    COVERAGE_GAP_DISCLAIMER,
    COVERAGE_GAP_FORMULA,
    MAX_COVERAGE_GAP_POLICIES,
    analyzeCoverageGap,
    validateCoverageGapInput,
    type CoverageGapInput,
} from '../src/index.js';

/**
 * Hand-computed base scenario (integer paise, owner-entered needs):
 * - Income replacement 1,200,000/yr x 10 years = 12,000,000
 * - Liabilities 3,000,000 + goal/education 2,000,000
 *   + final expenses 500,000 => total needs 17,500,000
 * - Active life cover: term 10,000,000 + life 2,000,000 = 12,000,000
 *   (lapsed term, matured life, vehicle, accident excluded)
 * - Earmarked assets: 1,000,000 + 500,000 = 1,500,000
 * - Gap = 17,500,000 - 12,000,000 - 1,500,000 = 4,000,000
 * - Health recorded 1,500,000 + 500,000 = 2,000,000 vs owner target
 *   2,500,000 => difference -500,000 (arithmetic only)
 */
function baseInput(overrides: Partial<CoverageGapInput> = {}): CoverageGapInput {
    return {
        needs: {
            incomeReplacementAnnualPaise: 1_200_000,
            incomeReplacementYears: 10,
            outstandingLiabilitiesPaise: 3_000_000,
            goalEducationProvisionsPaise: 2_000_000,
            finalExpensesPaise: 500_000,
        },
        policies: [
            {
                id: 'term-1',
                policyType: 'term-life',
                status: 'active',
                insuredLabel: 'Asha',
                sumAssuredPaise: 10_000_000,
                policyName: 'Term plan',
                insurer: 'Example Life',
                origin: 'verified',
            },
            {
                id: 'life-1',
                policyType: 'life',
                status: 'active',
                insuredLabel: 'Asha',
                sumAssuredPaise: 2_000_000,
            },
            {
                id: 'health-1',
                policyType: 'health',
                status: 'active',
                insuredLabel: 'Asha',
                sumAssuredPaise: 1_500_000,
            },
            {
                id: 'health-2',
                policyType: 'health',
                status: 'active',
                insuredLabel: 'Ravi',
                sumAssuredPaise: 500_000,
            },
            {
                id: 'term-lapsed',
                policyType: 'term-life',
                status: 'lapsed',
                insuredLabel: 'Asha',
                sumAssuredPaise: 5_000_000,
            },
            {
                id: 'life-matured',
                policyType: 'life',
                status: 'matured',
                insuredLabel: 'Ravi',
                sumAssuredPaise: 7_000_000,
            },
            {
                id: 'health-closed',
                policyType: 'health',
                status: 'closed',
                insuredLabel: 'Ravi',
                sumAssuredPaise: 900_000,
            },
            {
                id: 'vehicle-1',
                policyType: 'vehicle',
                status: 'active',
                insuredLabel: 'Asha',
                sumAssuredPaise: 800_000,
            },
            {
                id: 'accident-1',
                policyType: 'accident',
                status: 'active',
                insuredLabel: 'Asha',
                sumAssuredPaise: 600_000,
            },
        ],
        earmarkedAssets: [
            {
                id: 'mf-1',
                label: 'Mutual fund',
                valuePaise: 1_000_000,
                basis: 'manual-estimate',
                asOf: '2026-12-31',
            },
            { id: 'cash-1', label: 'Cash', valuePaise: 500_000, origin: 'manual' },
        ],
        ownerHealthTargetPaise: 2_500_000,
        ...overrides,
    };
}

function collectKeys(value: unknown, keys: string[] = []): string[] {
    if (Array.isArray(value)) {
        for (const entry of value) {
            collectKeys(entry, keys);
        }
    } else if (value !== null && typeof value === 'object') {
        for (const [key, entry] of Object.entries(value)) {
            keys.push(key);
            collectKeys(entry, keys);
        }
    }
    return keys;
}

function must<T>(value: T | undefined): T {
    if (value === undefined) {
        throw new Error('expected a value to be present');
    }
    return value;
}

describe('analyzeCoverageGap — golden needs-based arithmetic', () => {
    it('computes total needs, life cover, earmarked assets, and the gap', () => {
        const result = analyzeCoverageGap(baseInput());
        expect(result.advisoryOnly).toBe(true);
        expect(result.professionalValidationRequired).toBe(true);
        expect(result.disclaimer).toBe(COVERAGE_GAP_DISCLAIMER);
        expect(result.disclaimer).toContain('professional validation required');
        expect(result.formula).toBe(COVERAGE_GAP_FORMULA);
        expect(result.needsLines.map((line) => [line.key, line.amountPaise])).toEqual([
            ['income-replacement', 12_000_000],
            ['outstanding-liabilities', 3_000_000],
            ['goal-education', 2_000_000],
            ['final-expenses', 500_000],
        ]);
        const income = result.needsLines[0];
        expect(income?.annualPaise).toBe(1_200_000);
        expect(income?.years).toBe(10);
        expect(income?.origin).toBe('manual');
        expect(income?.provenanceLabel).toBe('Owner-entered needs line');
        expect(result.totalNeedsPaise).toBe(17_500_000);
        expect(result.existingLifeCoverPaise).toBe(12_000_000);
        expect(result.earmarkedAssetsPaise).toBe(1_500_000);
        expect(result.gapPaise).toBe(4_000_000);
        expect(result.canComputeLifeGap).toBe(true);
        expect(result.lifeMissingInputs).toEqual([]);
    });

    it('counts only active life/health and lists every exclusion with a reason', () => {
        const result = analyzeCoverageGap(baseInput());
        const byId = new Map(result.policies.map((policy) => [policy.id, policy]));
        expect(byId.get('term-1')?.countedToward).toBe('life');
        expect(byId.get('life-1')?.countedToward).toBe('life');
        expect(byId.get('health-1')?.countedToward).toBe('health');
        for (const id of ['term-lapsed', 'life-matured', 'health-closed']) {
            expect(byId.get(id)?.countedToward).toBeNull();
            expect(byId.get(id)?.exclusionReason).toContain('only active policies count');
        }
        for (const id of ['vehicle-1', 'accident-1']) {
            expect(byId.get(id)?.countedToward).toBeNull();
            expect(byId.get(id)?.exclusionReason).toContain('only life / term-life');
        }
        expect(result.policies).toHaveLength(9);
    });

    it('never nets health against the life gap or life against health', () => {
        const result = analyzeCoverageGap(baseInput());
        // Health 2,000,000 is not subtracted from the life gap, and
        // life 12,000,000 does not inflate recorded health cover.
        expect(result.gapPaise).toBe(4_000_000);
        expect(result.health.recordedHealthCoverPaise).toBe(2_000_000);
        expect(result.health.ownerHealthTargetPaise).toBe(2_500_000);
        expect(result.health.differencePaise).toBe(-500_000);
        expect(result.health.canComputeComparison).toBe(true);
        expect(result.health.targetProvenanceLabel).toBe('Owner-set health target');
    });

    it('groups counted cover by the recorded insuredLabel without mapping', () => {
        const result = analyzeCoverageGap(baseInput());
        expect(result.coverByInsuredLabel).toEqual([
            {
                insuredLabel: 'Asha',
                lifeCoverPaise: 12_000_000,
                healthCoverPaise: 1_500_000,
                lifePolicyIds: ['life-1', 'term-1'],
                healthPolicyIds: ['health-1'],
            },
            {
                insuredLabel: 'Ravi',
                lifeCoverPaise: 0,
                healthCoverPaise: 500_000,
                lifePolicyIds: [],
                healthPolicyIds: ['health-2'],
            },
        ]);
    });

    it('is deterministic under policy and asset reordering', () => {
        const input = baseInput();
        const reversed = baseInput({
            policies: [...input.policies].reverse(),
            earmarkedAssets: [...input.earmarkedAssets].reverse(),
        });
        expect(analyzeCoverageGap(reversed)).toEqual(analyzeCoverageGap(input));
    });

    it('shows a negative gap as arithmetic surplus with no verdict fields', () => {
        const result = analyzeCoverageGap(
            baseInput({
                needs: {
                    incomeReplacementAnnualPaise: 0,
                    incomeReplacementYears: 0,
                    outstandingLiabilitiesPaise: 0,
                    goalEducationProvisionsPaise: 0,
                    finalExpensesPaise: 100_000,
                },
            }),
        );
        expect(result.gapPaise).toBe(100_000 - 12_000_000 - 1_500_000);
        expect(result.canComputeLifeGap).toBe(true);
        const keys = collectKeys(result);
        for (const key of keys) {
            expect(key).not.toMatch(/verdict|recommend|adequate|rank|rating|multiple|humanLife/i);
        }
        expect(result.disclaimer).toContain('does not recommend a policy, insurer, or purchase');
    });
});

describe('analyzeCoverageGap — missing is not zero', () => {
    it('honours explicit zeros everywhere as a computable zero gap', () => {
        const result = analyzeCoverageGap({
            needs: {
                incomeReplacementAnnualPaise: 0,
                incomeReplacementYears: 0,
                outstandingLiabilitiesPaise: 0,
                goalEducationProvisionsPaise: 0,
                finalExpensesPaise: 0,
            },
            policies: [],
            earmarkedAssets: [],
            ownerHealthTargetPaise: 0,
        });
        expect(result.totalNeedsPaise).toBe(0);
        expect(result.existingLifeCoverPaise).toBe(0);
        expect(result.earmarkedAssetsPaise).toBe(0);
        expect(result.gapPaise).toBe(0);
        expect(result.health.recordedHealthCoverPaise).toBe(0);
        expect(result.health.differencePaise).toBe(0);
    });

    it.each([
        'incomeReplacementAnnualPaise',
        'incomeReplacementYears',
        'outstandingLiabilitiesPaise',
        'goalEducationProvisionsPaise',
        'finalExpensesPaise',
    ] as const)('blank %s makes the gap cannot-compute and names the line', (field) => {
        const input = baseInput();
        const result = analyzeCoverageGap({
            ...input,
            needs: { ...input.needs, [field]: null },
        });
        expect(result.totalNeedsPaise).toBeNull();
        expect(result.gapPaise).toBeNull();
        expect(result.canComputeLifeGap).toBe(false);
        expect(result.lifeMissingInputs).toContainEqual(
            expect.objectContaining({ code: 'needs-line-missing', field }),
        );
        // Health comparison is unaffected by a blank life needs line.
        expect(result.health.differencePaise).toBe(-500_000);
    });

    it('missing sum assured on a counted life policy blocks only the life gap', () => {
        const input = baseInput();
        const result = analyzeCoverageGap({
            ...input,
            policies: input.policies.map((policy) =>
                policy.id === 'term-1' ? { ...policy, sumAssuredPaise: null } : policy,
            ),
        });
        expect(result.existingLifeCoverPaise).toBeNull();
        expect(result.gapPaise).toBeNull();
        expect(result.lifeMissingInputs).toContainEqual(
            expect.objectContaining({ code: 'policy-sum-assured-missing', field: 'term-1' }),
        );
        expect(result.health.differencePaise).toBe(-500_000);
        const asha = result.coverByInsuredLabel.find((group) => group.insuredLabel === 'Asha');
        expect(asha?.lifeCoverPaise).toBeNull();
        expect(asha?.healthCoverPaise).toBe(1_500_000);
    });

    it('missing sum assured on a counted health policy blocks only health', () => {
        const input = baseInput();
        const result = analyzeCoverageGap({
            ...input,
            policies: input.policies.map((policy) =>
                policy.id === 'health-2' ? { ...policy, sumAssuredPaise: null } : policy,
            ),
        });
        expect(result.health.recordedHealthCoverPaise).toBeNull();
        expect(result.health.differencePaise).toBeNull();
        expect(result.health.missingInputs).toContainEqual(
            expect.objectContaining({ code: 'policy-sum-assured-missing', field: 'health-2' }),
        );
        expect(result.gapPaise).toBe(4_000_000);
    });

    it('missing sum on an excluded policy is listed but does not block', () => {
        const input = baseInput();
        const result = analyzeCoverageGap({
            ...input,
            policies: input.policies.map((policy) =>
                policy.id === 'term-lapsed' ? { ...policy, sumAssuredPaise: null } : policy,
            ),
        });
        expect(result.gapPaise).toBe(4_000_000);
        const lapsed = result.policies.find((policy) => policy.id === 'term-lapsed');
        expect(lapsed?.sumAssuredPaise).toBeNull();
        expect(lapsed?.exclusionReason).toContain('only active policies count');
    });

    it('selected-but-unvalued earmarked asset blocks the gap, named', () => {
        const input = baseInput();
        const result = analyzeCoverageGap({
            ...input,
            earmarkedAssets: input.earmarkedAssets.map((asset) =>
                asset.id === 'mf-1' ? { ...asset, valuePaise: null } : asset,
            ),
        });
        expect(result.earmarkedAssetsPaise).toBeNull();
        expect(result.gapPaise).toBeNull();
        expect(result.lifeMissingInputs).toContainEqual(
            expect.objectContaining({ code: 'earmarked-asset-value-missing', field: 'mf-1' }),
        );
    });

    it('absent health target shows recorded cover, comparison cannot-compute', () => {
        const result = analyzeCoverageGap(baseInput({ ownerHealthTargetPaise: null }));
        expect(result.health.recordedHealthCoverPaise).toBe(2_000_000);
        expect(result.health.ownerHealthTargetPaise).toBeNull();
        expect(result.health.differencePaise).toBeNull();
        expect(result.health.canComputeComparison).toBe(false);
        expect(result.health.missingInputs).toContainEqual(
            expect.objectContaining({ code: 'health-target-missing' }),
        );
        expect(result.gapPaise).toBe(4_000_000);
    });
});

describe('analyzeCoverageGap — provenance', () => {
    it('echoes recorded origins and preserves unrecorded origin as null', () => {
        const result = analyzeCoverageGap(baseInput());
        const term = result.policies.find((policy) => policy.id === 'term-1');
        expect(term?.origin).toBe('verified');
        expect(term?.provenanceLabel).toContain('verified');
        const life = result.policies.find((policy) => policy.id === 'life-1');
        expect(life?.origin).toBeNull();
        expect(life?.provenanceLabel).toBe('Recorded policy — origin not recorded');
        const mf = result.earmarkedAssets.find((asset) => asset.id === 'mf-1');
        expect(mf?.basis).toBe('manual-estimate');
        expect(mf?.asOf).toBe('2026-12-31');
        expect(mf?.origin).toBeNull();
        expect(result.containsDemoOrFixtureInputs).toBe(false);
        expect(result.inputOriginWarnings).toEqual([]);
    });

    it('flags demo/fixture counted inputs as not trustworthy', () => {
        const input = baseInput();
        const result = analyzeCoverageGap({
            ...input,
            policies: input.policies.map((policy) =>
                policy.id === 'term-1' ? { ...policy, origin: 'demo' as const } : policy,
            ),
            earmarkedAssets: input.earmarkedAssets.map((asset) =>
                asset.id === 'cash-1' ? { ...asset, origin: 'fixture' as const } : asset,
            ),
        });
        expect(result.containsDemoOrFixtureInputs).toBe(true);
        expect(result.inputOriginWarnings).toHaveLength(2);
        expect(result.inputOriginWarnings.join(' ')).toContain('not trustworthy');
    });
});

describe('validateCoverageGapInput — refusal of invalid input', () => {
    it('refuses unknown fields at every level', () => {
        const input = baseInput() as unknown as Record<string, unknown>;
        expect(() => analyzeCoverageGap({ ...input, incomeMultiple: 15 } as never)).toThrow(
            /unknown field "incomeMultiple"/,
        );
        expect(() =>
            analyzeCoverageGap({
                ...baseInput(),
                needs: { ...baseInput().needs, humanLifeValuePaise: 1 },
            } as never),
        ).toThrow(/unknown field "humanLifeValuePaise"/);
        expect(() =>
            analyzeCoverageGap({
                ...baseInput(),
                policies: [{ ...baseInput().policies[0], premiumPaise: 1 }],
            } as never),
        ).toThrow(/unknown field "premiumPaise"/);
    });

    it('refuses omitted fields instead of defaulting them', () => {
        const { ownerHealthTargetPaise: _omitted, ...withoutTarget } = baseInput();
        expect(() => analyzeCoverageGap(withoutTarget as never)).toThrow(
            /ownerHealthTargetPaise is required/,
        );
        const { finalExpensesPaise: _line, ...needsWithoutLine } = baseInput().needs;
        expect(() =>
            analyzeCoverageGap({ ...baseInput(), needs: needsWithoutLine } as never),
        ).toThrow(/finalExpensesPaise is required/);
    });

    it('refuses negative, fractional, and unsafe paise', () => {
        for (const bad of [-1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
            expect(() =>
                analyzeCoverageGap({
                    ...baseInput(),
                    needs: { ...baseInput().needs, finalExpensesPaise: bad },
                }),
            ).toThrow(/integer number of paise/);
        }
    });

    it('refuses out-of-range or fractional income-replacement years', () => {
        for (const bad of [-1, 101, 2.5]) {
            expect(() =>
                analyzeCoverageGap({
                    ...baseInput(),
                    needs: { ...baseInput().needs, incomeReplacementYears: bad },
                }),
            ).toThrow(/incomeReplacementYears/);
        }
    });

    it('refuses duplicate ids, unknown enums, bad dates, and unknown origins', () => {
        const input = baseInput();
        const firstPolicy = must(input.policies[0]);
        const firstAsset = must(input.earmarkedAssets[0]);
        expect(() =>
            analyzeCoverageGap({ ...input, policies: [...input.policies, firstPolicy] }),
        ).toThrow(/duplicate policy id/);
        expect(() =>
            analyzeCoverageGap({
                ...input,
                policies: [{ ...firstPolicy, policyType: 'pet' as never }],
            }),
        ).toThrow(/policyType must be one of/);
        expect(() =>
            analyzeCoverageGap({
                ...input,
                policies: [{ ...firstPolicy, status: 'pending' as never }],
            }),
        ).toThrow(/status must be one of/);
        expect(() =>
            analyzeCoverageGap({
                ...input,
                earmarkedAssets: [{ ...firstAsset, asOf: '2027-02-30' }],
            }),
        ).toThrow(/real calendar date/);
        expect(() =>
            analyzeCoverageGap({
                ...input,
                policies: [{ ...firstPolicy, origin: 'guessed' as never }],
            }),
        ).toThrow(/origin/);
    });

    it('refuses inputs beyond the validation caps and safe-integer overflow', () => {
        const many = Array.from({ length: MAX_COVERAGE_GAP_POLICIES + 1 }, (_, index) => ({
            id: `p-${String(index)}`,
            policyType: 'other' as const,
            status: 'closed' as const,
            insuredLabel: 'Asha',
            sumAssuredPaise: 0,
        }));
        expect(() => analyzeCoverageGap(baseInput({ policies: many }))).toThrow(/at most/);
        expect(() =>
            analyzeCoverageGap({
                ...baseInput(),
                needs: {
                    ...baseInput().needs,
                    incomeReplacementAnnualPaise: Number.MAX_SAFE_INTEGER,
                    incomeReplacementYears: 2,
                },
            }),
        ).toThrow(/safe integer/);
        expect(() =>
            analyzeCoverageGap({
                needs: {
                    incomeReplacementAnnualPaise: 0,
                    incomeReplacementYears: 0,
                    outstandingLiabilitiesPaise: 0,
                    goalEducationProvisionsPaise: 0,
                    finalExpensesPaise: 0,
                },
                policies: [
                    {
                        id: 'term-max',
                        policyType: 'term-life',
                        status: 'active',
                        insuredLabel: 'Asha',
                        sumAssuredPaise: Number.MAX_SAFE_INTEGER,
                    },
                ],
                earmarkedAssets: [
                    { id: 'asset-max', label: 'Asset', valuePaise: Number.MAX_SAFE_INTEGER },
                ],
                ownerHealthTargetPaise: null,
            }),
        ).toThrow(/safe integer/);
    });

    it('validates and trims text without mutating the caller input', () => {
        const input = baseInput({
            policies: [
                {
                    id: ' term-1 ',
                    policyType: 'term-life',
                    status: 'active',
                    insuredLabel: ' Asha ',
                    sumAssuredPaise: 1,
                },
            ],
        });
        const validated = validateCoverageGapInput(input);
        expect(validated.policies[0]?.id).toBe('term-1');
        expect(validated.policies[0]?.insuredLabel).toBe('Asha');
        expect(input.policies[0]?.id).toBe(' term-1 ');
        expect(() => validateCoverageGapInput(null)).toThrow(/required/);
        expect(() => validateCoverageGapInput([])).toThrow(/required/);
    });
});
