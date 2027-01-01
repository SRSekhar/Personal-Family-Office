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
 * - The analysis must correspond to the input (version, currency and
 *   as-of are checked); a mismatched pair is refused rather than
 *   annotated with the wrong inputs.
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
    const inputs: FigureInputReference[] = [...assets, ...liabilities];
    if (inputs.length === 0) {
        // An empty household still derives its (zero) total from the
        // analysis input set; reference that set explicitly instead
        // of fabricating a component.
        inputs.push({
            refId: 'family-wealth-input-set',
            role: 'empty-household-input-set',
            origin: 'derived',
            sourceLabel: FAMILY_WEALTH_ANALYSIS_VERSION,
        });
    }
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
        inputRefIds:
            steps.length > 0 ? steps.map((step) => step.stepId) : inputs.map((ref) => ref.refId),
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
