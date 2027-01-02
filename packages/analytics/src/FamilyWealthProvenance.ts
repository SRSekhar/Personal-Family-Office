/**
 * WP30-08 adapter: canonical figure provenance for family net worth.
 *
 * `analyzeFamilyWealth` already computes verified and
 * including-estimates net worth with ownership/valuation provenance
 * carried through its inputs, but the resulting totals themselves had
 * no uniform origin record a consumer (dashboard, report, AI context)
 * could read. This adapter wraps those two totals — values copied
 * exactly, never recomputed or adjusted here — in the canonical
 * {@link ProvenancedFigure} schema from `@pfo/models`.
 *
 * Honesty rules:
 *
 * - The totals are `derived` figures (they are sums), even the
 *   verified total: labelling the sum itself `verified` would claim
 *   an evidence check that never happened. The verified/estimated
 *   distinction lives on the input references, mapped from each
 *   holding's valuation basis (`verified` → `verified`,
 *   `manual-estimate` → `estimated`).
 * - Cash inputs carry no recorded origin in the analysis input, so
 *   their references omit `origin`. That makes
 *   `inputProvenanceComplete` false and forces confidence to the
 *   explicit `unknown` — no confidence value is invented here.
 * - A suppressed total (`value: null` with a reason) stays missing
 *   with its reason; it is never rendered as zero.
 * - The caller must supply `recordedAt`; this module reads no clock.
 * - The analysis must correspond to the input: version, currency and
 *   as-of are checked, member/account id sets must match, and the
 *   input's component sums (verified/estimated holdings, manual
 *   assets, cash, liabilities) must reconcile exactly with the
 *   analysis family totals, including suppressed (null) totals. A
 *   mismatched pair is refused rather than annotated with the wrong
 *   inputs. Residual limit, stated plainly: two different households
 *   with identical member/account ids and identical component sums
 *   are indistinguishable to this check; record-level identity beyond
 *   those ids and sums remains the caller's responsibility.
 * - An empty side is explicit, never omitted and never mislabelled:
 *   a verified view with only estimated components records
 *   `no-verified-assets-estimates-excluded` (not "empty household"),
 *   and a side with nothing recorded records that stated zero side
 *   in the calculation path.
 *
 * Follow-up (not in this slice, to avoid overlapping the dashboard
 * shell work): surface these records in the dashboard/API payloads
 * and map the remaining household figures (portfolio summary, goal
 * balances, AI financial-context items) onto the same schema.
 */

import {
    FIGURE_PROVENANCE_SCHEMA_VERSION,
    UNKNOWN_FIGURE_CONFIDENCE,
    readProvenancedFigure,
    validateFigureProvenance,
    type FigureCalculationStep,
    type FigureInputReference,
    type FigureProvenance,
    type ProvenancedFigure,
    type ValuationBasis,
} from '@pfo/models';

import {
    FAMILY_WEALTH_ANALYSIS_VERSION,
    type FamilyWealthAnalysis,
    type FamilyWealthAnalysisInput,
    type FamilyWealthMetric,
} from './FamilyWealthAnalysis.js';
import {
    buildPortfolioSnapshotWithFamilyWealthInput,
    type PortfolioSnapshotInput,
} from './PortfolioSnapshot.js';

export interface FamilyNetWorthProvenance {
    readonly currency: FamilyWealthAnalysis['currency'];
    readonly asOf: string;
    /** Family verified net worth in minor units, exactly as analysed. */
    readonly netWorthVerified: ProvenancedFigure;
    /** Family net worth including manual estimates, exactly as analysed. */
    readonly netWorthIncludingEstimates: ProvenancedFigure;
}

function originForBasis(basis: ValuationBasis): 'verified' | 'estimated' {
    return basis === 'verified' ? 'verified' : 'estimated';
}

interface ComponentRefs {
    readonly assets: FigureInputReference[];
    readonly liabilities: FigureInputReference[];
}

function componentRefs(input: FamilyWealthAnalysisInput, includeEstimates: boolean): ComponentRefs {
    const assets: FigureInputReference[] = [];
    const liabilities: FigureInputReference[] = [];
    input.holdings.forEach((holding, index) => {
        if (!includeEstimates && holding.valuationBasis !== 'verified') {
            return;
        }
        assets.push({
            refId: `holding:${String(index)}:${holding.accountId}:${holding.instrumentId}`,
            role: holding.valuationBasis === 'verified' ? 'verified-holding' : 'estimated-holding',
            origin: originForBasis(holding.valuationBasis),
        });
    });
    for (const manual of input.manualHoldings) {
        if (!includeEstimates && manual.valuationBasis !== 'verified') {
            continue;
        }
        assets.push({
            refId: `manual:${manual.id.toString()}`,
            role:
                manual.valuationBasis === 'verified'
                    ? 'verified-manual-asset'
                    : 'estimated-manual-asset',
            origin: originForBasis(manual.valuationBasis),
            sourceLabel: manual.valuationSource,
        });
    }
    for (const cash of input.cash) {
        // Cash origin is not recorded on the analysis input; the
        // absence is preserved (no origin) rather than guessed.
        assets.push({ refId: `cash:${cash.accountId}`, role: 'cash' });
    }
    (input.liabilities ?? []).forEach((liability, index) => {
        if (!includeEstimates && liability.basis !== 'verified') {
            return;
        }
        liabilities.push({
            refId: `liability:${String(index)}:${liability.memberId}`,
            role: liability.basis === 'verified' ? 'verified-liability' : 'estimated-liability',
            origin: originForBasis(liability.basis),
        });
    });
    return { assets, liabilities };
}

function netWorthProvenance(
    analysis: FamilyWealthAnalysis,
    input: FamilyWealthAnalysisInput,
    recordedAt: string,
    includeEstimates: boolean,
): FigureProvenance {
    const { assets, liabilities } = componentRefs(input, includeEstimates);
    // Empty sides are explicit stated zeros with the actual reason
    // (review fix): only-estimated components excluded from the
    // verified view are not an "empty household", and a zero side is
    // never omitted from the calculation path.
    const householdEmpty =
        input.holdings.length === 0 &&
        input.manualHoldings.length === 0 &&
        input.cash.length === 0 &&
        (input.liabilities ?? []).length === 0;
    if (assets.length === 0) {
        assets.push({
            refId: 'no-assets-included',
            role: householdEmpty
                ? 'empty-household-input-set'
                : includeEstimates
                  ? 'no-assets-recorded'
                  : 'no-verified-assets-estimates-excluded',
            origin: 'derived',
            sourceLabel: FAMILY_WEALTH_ANALYSIS_VERSION,
        });
    }
    if (liabilities.length === 0) {
        liabilities.push({
            refId: 'no-liabilities-included',
            role: householdEmpty
                ? 'empty-household-liabilities'
                : includeEstimates
                  ? 'no-liabilities-recorded'
                  : 'no-verified-liabilities-estimates-excluded',
            origin: 'derived',
            sourceLabel: FAMILY_WEALTH_ANALYSIS_VERSION,
        });
    }
    const inputs: FigureInputReference[] = [...assets, ...liabilities];
    const steps: FigureCalculationStep[] = [];
    if (assets.length > 0) {
        steps.push({
            stepId: 'total-assets',
            label: includeEstimates
                ? 'Sum verified and estimated holdings, manual assets and cash'
                : 'Sum verified holdings, verified manual assets and cash (estimates excluded)',
            inputRefIds: assets.map((ref) => ref.refId),
        });
    }
    if (liabilities.length > 0) {
        steps.push({
            stepId: 'total-liabilities',
            label: includeEstimates
                ? 'Sum verified and estimated liabilities'
                : 'Sum verified liabilities (estimates excluded)',
            inputRefIds: liabilities.map((ref) => ref.refId),
        });
    }
    steps.push({
        stepId: 'net-worth',
        label: 'Total assets minus total liabilities',
        inputRefIds: steps.map((step) => step.stepId),
    });
    return validateFigureProvenance({
        schemaVersion: FIGURE_PROVENANCE_SCHEMA_VERSION,
        origin: 'derived',
        source: {
            id: 'family-wealth-analysis',
            label: 'Family wealth analysis net worth',
            locator: FAMILY_WEALTH_ANALYSIS_VERSION,
        },
        asOf: analysis.asOf,
        recordedAt,
        confidence: UNKNOWN_FIGURE_CONFIDENCE,
        calculationPath: steps,
        inputs,
        ...(includeEstimates
            ? {
                  basisNote:
                      'Includes manual estimates; estimated inputs are labelled ' +
                      'estimated and are never part of the verified total.',
              }
            : {}),
    });
}

function annotateMetric(
    metric: FamilyWealthMetric,
    provenance: FigureProvenance,
): ProvenancedFigure {
    // Value and unavailable reason are copied exactly; the schema
    // validator refuses any present/missing contradiction.
    return readProvenancedFigure({
        value: metric.value,
        unavailableReason: metric.unavailableReason,
        provenance,
        provenanceStatus: 'recorded',
    });
}

function refuseMismatch(detail: string): never {
    throw new RangeError(
        `Family net-worth provenance input does not correspond to the analysis: ${detail}.`,
    );
}

/**
 * Stronger correspondence (review fix): member/account id sets and
 * every family component sum recomputed from the input must match
 * the analysis exactly, including which totals are suppressed.
 */
function verifyCorrespondence(
    analysis: FamilyWealthAnalysis,
    input: FamilyWealthAnalysisInput,
): void {
    const sorted = (values: readonly string[]): string[] => [...values].sort();
    const sameIds = (left: readonly string[], right: readonly string[]): boolean =>
        JSON.stringify(sorted(left)) === JSON.stringify(sorted(right));
    if (
        !sameIds(
            input.members.map((member) => member.id.toString()),
            analysis.members.map((member) => member.memberId),
        )
    ) {
        refuseMismatch('member id sets differ');
    }
    if (
        !sameIds(
            input.accounts.map((account) => account.id.toString()),
            analysis.accounts.map((account) => account.accountId),
        )
    ) {
        refuseMismatch('account id sets differ');
    }
    const family = analysis.family;
    const sumOrNull = (values: ReadonlyArray<number | null>): number | null =>
        values.some((value) => value === null)
            ? null
            : values.reduce<number>((sum, value) => sum + (value ?? 0), 0);
    const checkMetric = (label: string, expected: number | null, actual: number | null): void => {
        if (expected !== actual) {
            refuseMismatch(
                `${label} is ${String(actual)} in the analysis but ` +
                    `${String(expected)} from the input`,
            );
        }
    };
    const checkValue = (label: string, expected: number, actual: number): void => {
        checkMetric(label, expected, actual);
    };

    checkMetric(
        'verified holdings value',
        sumOrNull(
            input.holdings
                .filter((holding) => holding.valuationBasis === 'verified')
                .map((holding) => holding.valueMinorUnits),
        ),
        family.holdingsVerifiedValue.value,
    );
    const estimatedHoldings = input.holdings.filter(
        (holding) => holding.valuationBasis !== 'verified',
    );
    checkValue(
        'estimated holdings value',
        estimatedHoldings.reduce((sum, holding) => sum + (holding.valueMinorUnits ?? 0), 0),
        family.holdingsEstimatedValueMinorUnits,
    );
    if (
        estimatedHoldings.every((holding) => holding.valueMinorUnits !== null) !==
        family.holdingsEstimatedComplete
    ) {
        refuseMismatch('estimated holdings completeness differs');
    }
    checkValue(
        'verified manual assets',
        input.manualHoldings
            .filter((holding) => holding.valuationBasis === 'verified')
            .reduce((sum, holding) => sum + holding.valueMinorUnits, 0),
        family.manualAssetsVerifiedValueMinorUnits,
    );
    checkValue(
        'estimated manual assets',
        input.manualHoldings
            .filter((holding) => holding.valuationBasis !== 'verified')
            .reduce((sum, holding) => sum + holding.valueMinorUnits, 0),
        family.manualAssetsEstimatedValueMinorUnits,
    );
    const cashByAccount = new Map(input.cash.map((cash) => [cash.accountId, cash.cashMinorUnits]));
    checkMetric(
        'cash',
        sumOrNull(
            input.accounts.map((account) =>
                cashByAccount.has(account.id.toString())
                    ? (cashByAccount.get(account.id.toString()) ?? null)
                    : null,
            ),
        ),
        family.cash.value,
    );
    checkValue(
        'verified liabilities',
        (input.liabilities ?? [])
            .filter((liability) => liability.basis === 'verified')
            .reduce((sum, liability) => sum + liability.amountMinorUnits, 0),
        family.liabilitiesVerifiedMinorUnits,
    );
    checkValue(
        'estimated liabilities',
        (input.liabilities ?? [])
            .filter((liability) => liability.basis !== 'verified')
            .reduce((sum, liability) => sum + liability.amountMinorUnits, 0),
        family.liabilitiesEstimatedMinorUnits,
    );
}

/**
 * Annotate the family net-worth totals of an analysis with canonical
 * provenance. Figures are unchanged; only origin metadata is added.
 */
export function annotateFamilyNetWorth(
    analysis: FamilyWealthAnalysis,
    input: FamilyWealthAnalysisInput,
    options: { readonly recordedAt: string },
): FamilyNetWorthProvenance {
    if ((analysis.version as string) !== FAMILY_WEALTH_ANALYSIS_VERSION) {
        throw new RangeError(
            `Family net-worth provenance requires analysis version "${FAMILY_WEALTH_ANALYSIS_VERSION}".`,
        );
    }
    if (analysis.currency !== input.currency) {
        throw new RangeError(
            'Family net-worth provenance input currency does not match the analysis.',
        );
    }
    if (!(input.asOf instanceof Date) || analysis.asOf !== input.asOf.toISOString()) {
        throw new RangeError(
            'Family net-worth provenance input as-of does not match the analysis.',
        );
    }
    verifyCorrespondence(analysis, input);
    return Object.freeze({
        currency: analysis.currency,
        asOf: analysis.asOf,
        netWorthVerified: annotateMetric(
            analysis.family.netWorthVerified,
            netWorthProvenance(analysis, input, options.recordedAt, false),
        ),
        netWorthIncludingEstimates: annotateMetric(
            analysis.family.netWorthIncludingEstimates,
            netWorthProvenance(analysis, input, options.recordedAt, true),
        ),
    });
}

function requireReason(reason: string, label: string): string {
    if (typeof reason !== 'string' || reason.trim() === '') {
        throw new RangeError(`${label} must be a non-empty string.`);
    }
    return reason.trim();
}

/**
 * Suppress an annotated figure without discarding its provenance:
 * the value becomes missing with the named reason (never zero), and
 * the basis note records why a total over the included inputs is
 * not presented as the household total. Used when part of the
 * household was excluded from the snapshot input, so presenting the
 * included-items sum as net worth would silently omit wealth.
 */
function suppressFigure(figure: ProvenancedFigure, reason: string): ProvenancedFigure {
    if (figure.provenance === null) {
        throw new RangeError('Only a recorded-provenance figure can be suppressed with provenance.');
    }
    const basisNote =
        figure.provenance.basisNote === undefined
            ? reason
            : `${figure.provenance.basisNote} ${reason}`;
    return readProvenancedFigure({
        value: null,
        unavailableReason: reason,
        provenance: validateFigureProvenance({ ...figure.provenance, basisNote }),
        provenanceStatus: 'recorded',
    });
}

/**
 * Annotate the net-worth totals of a portfolio snapshot input,
 * built from the same snapshot the figures come from. When the
 * caller excluded part of the household while assembling the input
 * (unlinked positions, unclassifiable holdings, omitted cash), it
 * passes those exclusions as `excludedReasons`: both totals are
 * then suppressed with the exclusions named, rather than presenting
 * an included-items sum as household net worth. Excluded items are
 * named, never vanished, and a suppressed total is never zero.
 */
export function annotatePortfolioSnapshotNetWorth(
    input: PortfolioSnapshotInput,
    options: {
        readonly recordedAt: string;
        readonly excludedReasons?: readonly string[];
    },
): FamilyNetWorthProvenance {
    const { snapshot, familyWealthInput } =
        buildPortfolioSnapshotWithFamilyWealthInput(input);
    const annotated = annotateFamilyNetWorth(snapshot.familyWealth, familyWealthInput, {
        recordedAt: options.recordedAt,
    });
    const excluded = (options.excludedReasons ?? []).map((reason, index) =>
        requireReason(reason, `Excluded reason ${String(index)}`),
    );
    if (excluded.length === 0) {
        return annotated;
    }
    const reason =
        'cannot compute a complete household net worth — part of the household ' +
        `was excluded from this snapshot: ${excluded.join(' ')}`;
    return Object.freeze({
        currency: annotated.currency,
        asOf: annotated.asOf,
        netWorthVerified: suppressFigure(annotated.netWorthVerified, reason),
        netWorthIncludingEstimates: suppressFigure(
            annotated.netWorthIncludingEstimates,
            reason,
        ),
    });
}

/**
 * Both net-worth totals suppressed with a named reason and recorded
 * provenance, for when no snapshot can be built at all (for example
 * the saved workspace snapshot that holds ledger holdings and cash
 * is absent, so a manual-holdings-only sum must not be relabelled
 * as net worth). Missing stays missing with its reason, never
 * zero, and the provenance states plainly that no figure was
 * computed rather than claiming a legacy not-recorded origin.
 */
export function suppressedFamilyNetWorthProvenance(options: {
    readonly currency: FamilyWealthAnalysis['currency'];
    readonly asOf: string;
    readonly recordedAt: string;
    readonly reason: string;
}): FamilyNetWorthProvenance {
    const reason = requireReason(options.reason, 'Suppressed net-worth reason');
    const provenance = validateFigureProvenance({
        schemaVersion: FIGURE_PROVENANCE_SCHEMA_VERSION,
        origin: 'derived',
        source: {
            id: 'family-wealth-analysis',
            label: 'Family wealth analysis net worth',
            locator: FAMILY_WEALTH_ANALYSIS_VERSION,
        },
        asOf: options.asOf,
        recordedAt: options.recordedAt,
        confidence: UNKNOWN_FIGURE_CONFIDENCE,
        calculationPath: [
            {
                stepId: 'net-worth',
                label: 'Net worth not computed — inputs unavailable',
                inputRefIds: ['net-worth-inputs-unavailable'],
            },
        ],
        inputs: [
            {
                refId: 'net-worth-inputs-unavailable',
                role: 'inputs-unavailable',
                origin: 'derived',
                sourceLabel: FAMILY_WEALTH_ANALYSIS_VERSION,
            },
        ],
        basisNote: reason,
    });
    const figure = readProvenancedFigure({
        value: null,
        unavailableReason: reason,
        provenance,
        provenanceStatus: 'recorded',
    });
    return Object.freeze({
        currency: options.currency,
        asOf: options.asOf,
        netWorthVerified: figure,
        netWorthIncludingEstimates: figure,
    });
}
