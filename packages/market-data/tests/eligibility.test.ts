import { describe, expect, it } from 'vitest';

import {
    DATASET_ELIGIBILITIES,
    ELIGIBILITY_USES,
    applyLicenceReview,
    isDatasetEligibility,
    isEligibleForUse,
    requireEligibleForUse,
    resolveDatasetEligibility,
} from '../src/eligibility.js';

// Eligibility is a fail-closed permission model: every use must be
// explicitly granted, and a grant for one use never implies another.

describe('dataset eligibility', () => {
    it('grants exactly the documented uses per eligibility state', () => {
        expect(ELIGIBILITY_USES['licensed_for_display']).toEqual(['display']);
        expect(ELIGIBILITY_USES['licensed_for_analysis']).toEqual(['display', 'analysis']);
        expect(ELIGIBILITY_USES['licensed_for_backtesting']).toEqual([
            'display',
            'analysis',
            'backtesting',
        ]);
        expect(ELIGIBILITY_USES['permission_required']).toEqual([]);
        expect(ELIGIBILITY_USES['restricted']).toEqual([]);
        expect(ELIGIBILITY_USES['unknown']).toEqual([]);
        expect(DATASET_ELIGIBILITIES).toHaveLength(6);
    });

    it('never lets a display permission grant simulation eligibility', () => {
        expect(isEligibleForUse('licensed_for_display', 'display')).toBe(true);
        expect(isEligibleForUse('licensed_for_display', 'analysis')).toBe(false);
        expect(isEligibleForUse('licensed_for_display', 'backtesting')).toBe(false);
        expect(isEligibleForUse('licensed_for_analysis', 'display')).toBe(true);
        expect(isEligibleForUse('licensed_for_analysis', 'analysis')).toBe(true);
        // Analysis is not backtesting, even though both are "research".
        expect(isEligibleForUse('licensed_for_analysis', 'backtesting')).toBe(false);
        expect(isEligibleForUse('licensed_for_backtesting', 'backtesting')).toBe(true);
    });

    it('fails closed for restricted, permission-required, unknown and unrecognised values', () => {
        for (const eligibility of ['restricted', 'permission_required', 'unknown']) {
            for (const use of ['display', 'analysis', 'backtesting'] as const) {
                expect(isEligibleForUse(eligibility, use)).toBe(false);
            }
        }
        for (const bad of [undefined, null, '', 'licensed', 'all', 3, {}]) {
            expect(isEligibleForUse(bad, 'backtesting')).toBe(false);
            expect(isDatasetEligibility(bad)).toBe(false);
        }
        expect(isDatasetEligibility('licensed_for_backtesting')).toBe(true);
    });

    it('intersects an explicit eligibility with the legacy license status', () => {
        // Restored from the pre-merge HEAD test: both assertions
        // hold unchanged under the stricter contradictory-evidence
        // logic — the more restrictive evidence wins, and a
        // granting eligibility never overrides a recorded
        // restriction.
        expect(
            resolveDatasetEligibility({
                licenseStatus: 'reviewed',
                eligibility: 'licensed_for_display',
            }),
        ).toBe('licensed_for_display');
        expect(
            resolveDatasetEligibility({
                licenseStatus: 'restricted',
                eligibility: 'licensed_for_backtesting',
            }),
        ).toBe('restricted');
    });

    it('lets a reviewed explicit eligibility narrow the legacy grant, never widen past the status', () => {
        // A dataset reviewed for backtesting but later restricted
        // to display by an explicit eligibility is display-only.
        expect(
            resolveDatasetEligibility({
                licenseStatus: 'reviewed',
                eligibility: 'licensed_for_display',
            }),
        ).toBe('licensed_for_display');
        // Contradictory evidence fails closed: a granting
        // eligibility recorded against a restricted, unreviewed,
        // missing or unreadable licence status grants nothing.
        expect(
            resolveDatasetEligibility({
                licenseStatus: 'restricted',
                eligibility: 'licensed_for_backtesting',
            }),
        ).toBe('restricted');
        for (const source of [
            { licenseStatus: 'unreviewed', eligibility: 'licensed_for_analysis' },
            { licenseStatus: 'bogus', eligibility: 'licensed_for_display' },
            { eligibility: 'licensed_for_backtesting' },
        ]) {
            expect(resolveDatasetEligibility(source)).toBe('unknown');
            expect(() => requireEligibleForUse(source, 'display')).toThrow(/not eligible/);
        }
        // Non-granting explicit states are preserved as recorded.
        expect(
            resolveDatasetEligibility({
                licenseStatus: 'unreviewed',
                eligibility: 'permission_required',
            }),
        ).toBe('permission_required');
        expect(resolveDatasetEligibility({ eligibility: 'restricted' })).toBe('restricted');
    });

    it('never upgrades a non-nested permitted-uses list to a state granting an omitted use', () => {
        const reviewed = { licenseStatus: 'reviewed' as const };
        // Backtesting/analysis recorded without display establishes
        // no nested grant at all — in particular it must not leak
        // display or analysis through the hierarchy state.
        for (const permittedUses of [['backtesting'], ['analysis'], ['analysis', 'backtesting']]) {
            expect(resolveDatasetEligibility({ ...reviewed, permittedUses })).toBe(
                'permission_required',
            );
        }
        // Display+backtesting without analysis establishes display only.
        expect(
            resolveDatasetEligibility({ ...reviewed, permittedUses: ['display', 'backtesting'] }),
        ).toBe('licensed_for_display');
        // Conflicting fields intersect: neither may grant a use the
        // other omits.
        expect(
            resolveDatasetEligibility({
                ...reviewed,
                eligibility: 'licensed_for_analysis',
                permittedUses: ['backtesting'],
            }),
        ).toBe('permission_required');
        expect(
            resolveDatasetEligibility({
                ...reviewed,
                eligibility: 'licensed_for_display',
                permittedUses: ['analysis'],
            }),
        ).toBe('permission_required');
        expect(
            resolveDatasetEligibility({
                ...reviewed,
                eligibility: 'licensed_for_backtesting',
                permittedUses: ['display', 'backtesting'],
            }),
        ).toBe('licensed_for_display');
        // Nested lists keep their documented meaning.
        expect(resolveDatasetEligibility({ ...reviewed, permittedUses: ['display'] })).toBe(
            'licensed_for_display',
        );
        expect(
            resolveDatasetEligibility({ ...reviewed, permittedUses: ['display', 'analysis'] }),
        ).toBe('licensed_for_analysis');
        expect(
            resolveDatasetEligibility({
                ...reviewed,
                permittedUses: ['display', 'analysis', 'backtesting'],
            }),
        ).toBe('licensed_for_backtesting');
    });

    it('maps legacy license statuses only as documented', () => {
        expect(resolveDatasetEligibility({ licenseStatus: 'restricted' })).toBe('restricted');
        expect(resolveDatasetEligibility({ licenseStatus: 'unreviewed' })).toBe('unknown');
        // `reviewed` was a human review specifically for backtest
        // use, so it maps to backtesting eligibility — never to a
        // display-only grant.
        expect(resolveDatasetEligibility({ licenseStatus: 'reviewed' })).toBe(
            'licensed_for_backtesting',
        );
        expect(resolveDatasetEligibility({})).toBe('unknown');
        expect(resolveDatasetEligibility(undefined)).toBe('unknown');
        expect(resolveDatasetEligibility(null)).toBe('unknown');
        expect(resolveDatasetEligibility({ licenseStatus: 'bogus' })).toBe('unknown');
        expect(resolveDatasetEligibility({ eligibility: 'bogus' })).toBe('unknown');
    });

    it('records a licence review only with a valid eligibility and canonical timestamp', () => {
        const reviewed = applyLicenceReview(
            { licenseStatus: 'unreviewed' as const, eligibility: 'permission_required' as const },
            {
                eligibility: 'licensed_for_analysis',
                reviewedAt: '2026-12-01T00:00:00.000Z',
            },
        );
        expect(reviewed.licenseStatus).toBe('reviewed');
        expect(reviewed.licenseReviewedAt).toBe('2026-12-01T00:00:00.000Z');
        expect(reviewed.eligibility).toBe('licensed_for_analysis');
        expect(() =>
            applyLicenceReview(
                { licenseStatus: 'unreviewed' as const },
                { eligibility: 'all' as never, reviewedAt: '2026-12-01T00:00:00.000Z' },
            ),
        ).toThrow(/eligibility/i);
        expect(() =>
            applyLicenceReview(
                { licenseStatus: 'unreviewed' as const },
                { eligibility: 'licensed_for_display', reviewedAt: '2026-12-01' },
            ),
        ).toThrow(/reviewedAt/i);
    });

    it('never mutates the reviewed source', () => {
        const source = { licenseStatus: 'unreviewed' as const };
        const reviewed = applyLicenceReview(source, {
            eligibility: 'licensed_for_display',
            reviewedAt: '2026-12-01T00:00:00.000Z',
        });
        expect(source.licenseStatus).toBe('unreviewed');
        expect(reviewed).not.toBe(source);
    });

    it('requireEligibleForUse grants exactly the documented uses and names the refusal', () => {
        // Full 6 states x 3 uses matrix, driven by the documented
        // grant table: the gate must agree with isEligibleForUse
        // everywhere, and every refusal must name the use and the
        // resolved state so an operator can see why it stopped.
        for (const eligibility of DATASET_ELIGIBILITIES) {
            for (const use of ['display', 'analysis', 'backtesting'] as const) {
                const source = { eligibility, licenseStatus: 'reviewed' as const };
                if (isEligibleForUse(eligibility, use)) {
                    expect(requireEligibleForUse(source, use)).toBe(eligibility);
                } else {
                    expect(() => requireEligibleForUse(source, use)).toThrow(
                        new RegExp(`not eligible for ${use}.*'${eligibility}'`),
                    );
                }
            }
        }
        // Restricted and unknown datasets are refused for every use,
        // including display: a dataset with no licence position is
        // not shown either.
        expect(() => requireEligibleForUse({ eligibility: 'restricted' }, 'display')).toThrow(
            /restricted.*terms forbid/i,
        );
        expect(() => requireEligibleForUse(undefined, 'backtesting')).toThrow(
            /'unknown'.*no licence position/i,
        );
        expect(() => requireEligibleForUse(null, 'analysis')).toThrow(/'unknown'/);
    });
});

describe('malformed explicit eligibility (QA calc audit)', () => {
    it('fails closed instead of falling through to the legacy reviewed grant', () => {
        const source = {
            licenseStatus: 'reviewed',
            eligibility: 'licensed-for-everything',
            permittedUses: ['backtesting'],
        };
        expect(resolveDatasetEligibility(source)).toBe('unknown');
        expect(() => requireEligibleForUse(source, 'backtesting')).toThrow(/not eligible/);
        expect(resolveDatasetEligibility('restricted' as never)).toBe('unknown');
    });
});

describe('explicit grants intersect (Wave B eligibility audit)', () => {
    it('never lets a granting eligibility stand without a recorded review', () => {
        for (const eligibility of [
            'licensed_for_display',
            'licensed_for_analysis',
            'licensed_for_backtesting',
        ] as const) {
            for (const licenseStatus of ['unreviewed', 'bogus', undefined]) {
                expect(
                    resolveDatasetEligibility({
                        ...(licenseStatus === undefined ? {} : { licenseStatus }),
                        eligibility,
                    }),
                ).toBe('unknown');
                expect(() =>
                    requireEligibleForUse(
                        {
                            ...(licenseStatus === undefined ? {} : { licenseStatus }),
                            eligibility,
                        },
                        'display',
                    ),
                ).toThrow(/not eligible for display/);
            }
            expect(
                resolveDatasetEligibility({ licenseStatus: 'restricted', eligibility }),
            ).toBe('restricted');
            expect(resolveDatasetEligibility({ licenseStatus: 'reviewed', eligibility })).toBe(
                eligibility,
            );
        }
        // Non-granting states are never raised by a reviewed status.
        for (const eligibility of ['permission_required', 'restricted', 'unknown'] as const) {
            expect(resolveDatasetEligibility({ licenseStatus: 'reviewed', eligibility })).toBe(
                eligibility,
            );
        }
    });

    it('treats an explicit permitted-uses list as an exact grant, not a hierarchy seed', () => {
        // Stricter nested-grant semantics (wave B combine): a
        // non-nested list such as ['backtesting'] or ['analysis']
        // establishes no hierarchy state at all and grants nothing
        // — it is never upgraded to a state that would also grant
        // the omitted display/analysis uses, and the omitted uses
        // are not granted either.
        const backtestingOnly = { licenseStatus: 'reviewed', permittedUses: ['backtesting'] };
        expect(resolveDatasetEligibility(backtestingOnly)).toBe('permission_required');
        for (const use of ['backtesting', 'analysis', 'display'] as const) {
            expect(() => requireEligibleForUse(backtestingOnly, use)).toThrow(/not eligible/);
        }
        const analysisOnly = { licenseStatus: 'reviewed', permittedUses: ['analysis'] };
        expect(resolveDatasetEligibility(analysisOnly)).toBe('permission_required');
        for (const use of ['analysis', 'display', 'backtesting'] as const) {
            expect(() => requireEligibleForUse(analysisOnly, use)).toThrow(/not eligible/);
        }
        // A nested list grants exactly its recorded uses.
        const nested = { licenseStatus: 'reviewed', permittedUses: ['display', 'analysis'] };
        expect(requireEligibleForUse(nested, 'analysis')).toBe('licensed_for_analysis');
        expect(() => requireEligibleForUse(nested, 'backtesting')).toThrow(
            /not eligible for backtesting/,
        );
        // Contradictory fields intersect to nothing usable.
        const contradictory = {
            licenseStatus: 'reviewed',
            eligibility: 'licensed_for_display',
            permittedUses: ['analysis', 'backtesting'],
        };
        for (const use of ['display', 'analysis', 'backtesting'] as const) {
            expect(() => requireEligibleForUse(contradictory, use)).toThrow(/not eligible/);
        }
    });

    it('keeps every field in agreement after a licence review', () => {
        const withdrawn = applyLicenceReview(
            { licenseStatus: 'reviewed' as const, permittedUses: ['backtesting'] as const },
            { eligibility: 'restricted', reviewedAt: '2026-12-01T00:00:00.000Z' },
        );
        expect(withdrawn.permittedUses).toEqual([]);
        expect(resolveDatasetEligibility(withdrawn)).toBe('restricted');
        const display = applyLicenceReview(
            { licenseStatus: 'unreviewed' as const, permittedUses: ['backtesting'] as const },
            { eligibility: 'licensed_for_display', reviewedAt: '2026-12-01T00:00:00.000Z' },
        );
        expect(display.permittedUses).toEqual(['display']);
        expect(() => requireEligibleForUse(display, 'backtesting')).toThrow(/not eligible/);
    });
});
