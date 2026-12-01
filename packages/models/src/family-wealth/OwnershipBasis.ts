/**
 * Ownership and valuation provenance for family-wealth records.
 *
 * Two independent axes, never conflated:
 *
 * - Ownership basis — who owns the holding. `'actual'` means the member
 *   holds legal title. `'beneficial'` means the member is the beneficial
 *   owner while legal title sits elsewhere (for example a minor child's
 *   account operated by a guardian, or an asset held in another member's
 *   name for the member's benefit). A beneficial holding is real
 *   ownership, but it must never be reported as if the member held legal
 *   title: family totals keep actual and beneficial subtotals separate.
 * - Valuation basis — how the value was established. `'verified'` means
 *   the value comes from an evidenced source (a broker/AMC/bank
 *   statement, a ledger valuation observation, or a provider price as of
 *   the stated date). `'manual-estimate'` means a person typed the value
 *   in by hand with no statement behind it. A manual estimate is never
 *   presented as a verified holding: verified totals exclude estimates
 *   entirely, and every view that includes estimates is labelled as
 *   including estimates.
 *
 * Both axes are required on every holding that carries a value. There is
 * no default: a caller that does not state the basis has not stated a
 * fact, and the analysis refuses the input rather than guessing.
 */

/** Legal title (`'actual'`) versus beneficial ownership (`'beneficial'`). */
export type OwnershipBasis = 'actual' | 'beneficial';

/** Evidenced value (`'verified'`) versus a hand-entered value (`'manual-estimate'`). */
export type ValuationBasis = 'verified' | 'manual-estimate';

export const OWNERSHIP_BASES: readonly OwnershipBasis[] = ['actual', 'beneficial'];
export const VALUATION_BASES: readonly ValuationBasis[] = ['verified', 'manual-estimate'];

export const OWNERSHIP_BASIS_LABELS: Readonly<Record<OwnershipBasis, string>> = {
    actual: 'Actual ownership (legal title)',
    beneficial: 'Beneficial ownership (legal title held elsewhere)',
};

export const VALUATION_BASIS_LABELS: Readonly<Record<ValuationBasis, string>> = {
    verified: 'Verified valuation',
    'manual-estimate': 'Manual estimate — NOT a verified holding',
};

export function isOwnershipBasis(value: unknown): value is OwnershipBasis {
    return value === 'actual' || value === 'beneficial';
}

export function isValuationBasis(value: unknown): value is ValuationBasis {
    return value === 'verified' || value === 'manual-estimate';
}

export function requireOwnershipBasis(value: unknown, label: string): OwnershipBasis {
    if (!isOwnershipBasis(value)) {
        throw new RangeError(
            `${label} must be 'actual' or 'beneficial'; ownership basis is never defaulted.`,
        );
    }
    return value;
}

export function requireValuationBasis(value: unknown, label: string): ValuationBasis {
    if (!isValuationBasis(value)) {
        throw new RangeError(
            `${label} must be 'verified' or 'manual-estimate'; valuation basis is never defaulted.`,
        );
    }
    return value;
}
