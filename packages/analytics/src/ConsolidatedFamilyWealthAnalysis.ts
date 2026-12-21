/**
 * Consolidated family net worth with shared ownership, external shared
 * liabilities and inter-family balances (Mission 10, Workstream F).
 *
 * Rules that prevent double counting:
 * - A shared asset/liability contributes only the members' allocated
 *   shares to consolidated family totals. A named residual (external
 *   co-owner) is disclosed separately and never counted as family wealth.
 * - Inter-family balances count for the two members individually
 *   (receivable for the lender, payable for the borrower) and are
 *   excluded from consolidated family totals, where they net to zero.
 *   Consequently the sum of individual net worths equals consolidated
 *   net worth exactly, in integer minor units.
 * - Verified and manual-estimate values are kept in separate subtotals;
 *   estimates are never presented as verified.
 * - Illiquid uncertainty ranges are allocated by the same shares and
 *   disclosed as a family low/high band around the recorded value.
 *
 * Loan repayment schedules reuse the canonical calculators package
 * (`calculateLoanAmortization`); this module only summarises them.
 */

import { calculateLoanAmortization } from '@pfo/calculators';
import {
    allocateByOwnershipShares,
    parseConsolidatedFamilyWealthRecords,
    RESIDUAL_OWNER_ID,
    type ConsolidatedFamilyWealthRecords,
    type Loan,
    type ValuationBasis,
} from '@pfo/models';

export const CONSOLIDATED_FAMILY_WEALTH_VERSION = 'consolidated-family-wealth-v1';

export interface ConsolidatedOwnershipSplitEntry {
    /** Family/member share of shared assets held on this ownership basis. */
    readonly sharedAssetsVerifiedMinorUnits: number;
    readonly sharedAssetsEstimatedMinorUnits: number;
}

/**
 * Beneficial-vs-legal-title split (gap wave T). `actual` is legal
 * title; `beneficial` is beneficial ownership. The two are never
 * merged into one headline: each basis subtotal is reported
 * separately and actual + beneficial equals the shared-asset total.
 * Shared liabilities carry no ownership basis in the record model, so
 * they are disclosed un-split rather than assigned a basis.
 */
export interface ConsolidatedOwnershipSplit {
    readonly actual: ConsolidatedOwnershipSplitEntry;
    readonly beneficial: ConsolidatedOwnershipSplitEntry;
}

export interface ConsolidatedMemberResult {
    readonly memberId: string;
    readonly sharedAssetsVerifiedMinorUnits: number;
    readonly sharedAssetsEstimatedMinorUnits: number;
    readonly interFamilyReceivableMinorUnits: number;
    readonly sharedLiabilitiesVerifiedMinorUnits: number;
    readonly sharedLiabilitiesEstimatedMinorUnits: number;
    readonly interFamilyPayableMinorUnits: number;
    /** Verified shared assets + receivables − verified shared liabilities − payables. */
    readonly netWorthVerifiedMinorUnits: number;
    /** Verified net worth plus estimated shared assets minus estimated shared liabilities. */
    readonly netWorthIncludingEstimatesMinorUnits: number;
    readonly ownershipSplit: ConsolidatedOwnershipSplit;
}

export interface ConsolidatedFamilyResult {
    readonly sharedAssetsVerifiedMinorUnits: number;
    readonly sharedAssetsEstimatedMinorUnits: number;
    readonly sharedLiabilitiesVerifiedMinorUnits: number;
    readonly sharedLiabilitiesEstimatedMinorUnits: number;
    readonly netWorthVerifiedMinorUnits: number;
    readonly netWorthIncludingEstimatesMinorUnits: number;
    /** Inter-family total excluded from consolidation (nets to zero across members). */
    readonly interFamilyExcludedMinorUnits: number;
    /** Named-residual (external co-owner) shares, disclosed, never counted. */
    readonly residualAssetsMinorUnits: number;
    readonly residualLiabilitiesMinorUnits: number;
    readonly residualOwnerLabels: readonly string[];
    /** Family share of illiquid uncertainty band; null when no illiquid asset is present. */
    readonly ownershipSplit: ConsolidatedOwnershipSplit;
    /** Shared liabilities have no recorded ownership basis; disclosed un-split. */
    readonly liabilitiesOwnershipBasisNotRecorded: {
        readonly verifiedMinorUnits: number;
        readonly estimatedMinorUnits: number;
    };
    readonly illiquidUncertainty: {
        readonly lowMinorUnits: number;
        readonly recordedMinorUnits: number;
        readonly highMinorUnits: number;
    } | null;
}

export interface ConsolidatedDrillDownLine {
    readonly kind: 'shared-asset' | 'shared-liability' | 'inter-family';
    readonly id: string;
    readonly description: string;
    readonly assetClass: string | null;
    readonly totalMinorUnits: number;
    /** Members' allocated share counted in consolidated family totals. */
    readonly familyShareMinorUnits: number;
    /** Named external co-owner share, disclosed, never counted. */
    readonly residualMinorUnits: number;
    readonly residualOwnerLabel: string | null;
    readonly valuationBasis: ValuationBasis | null;
    readonly ownershipBasis: 'actual' | 'beneficial' | null;
    readonly illiquid: boolean;
    readonly uncertainty: { readonly lowMinorUnits: number; readonly highMinorUnits: number } | null;
    readonly memberAllocations: ReadonlyArray<{
        readonly memberId: string;
        readonly amountMinorUnits: number;
    }>;
    readonly countedInFamilyNetWorth: boolean;
    readonly exclusionReason: string | null;
}

export interface ConsolidatedReconciliationIdentity {
    readonly assetsMinorUnits: number;
    readonly liabilitiesMinorUnits: number;
    readonly netWorthMinorUnits: number;
    readonly differenceMinorUnits: number;
    readonly identityHolds: boolean;
}

/**
 * Reconciliation proof: assets − liabilities = net worth for the
 * verified view and the including-estimates view, member net worths
 * summing to the family figure, and every exception that qualifies
 * the identity (residual, inter-family, estimates, illiquid band).
 */
export interface ConsolidatedReconciliation {
    readonly verified: ConsolidatedReconciliationIdentity;
    readonly includingEstimates: ConsolidatedReconciliationIdentity;
    readonly memberSumVerifiedMinorUnits: number;
    readonly memberSumIncludingEstimatesMinorUnits: number;
    readonly memberSumEqualsFamily: boolean;
    readonly exceptions: readonly string[];
}

export interface ConsolidatedFamilyWealthAnalysis {
    readonly version: typeof CONSOLIDATED_FAMILY_WEALTH_VERSION;
    readonly members: readonly ConsolidatedMemberResult[];
    readonly family: ConsolidatedFamilyResult;
    readonly drillDown: readonly ConsolidatedDrillDownLine[];
    readonly reconciliation: ConsolidatedReconciliation;
    readonly limitations: readonly string[];
}

export interface LoanRepaymentSummary {
    readonly loanId: string;
    readonly currency: string;
    readonly paidOff: boolean;
    readonly paymentCount: number;
    readonly totalInterest: number;
    readonly totalPayments: number;
    readonly remainingBalance: number;
    readonly firstDueDate: string | null;
    readonly lastDueDate: string | null;
    readonly assumptions: string;
}

/** Summarise a loan's repayment schedule via the canonical amortization calculator. */
export function summarizeLoanRepayment(loan: Loan, firstPaymentDate: Date): LoanRepaymentSummary {
    const result = calculateLoanAmortization({ loan, firstPaymentDate });
    return {
        loanId: String(loan.id),
        currency: result.currency,
        paidOff: result.paidOff,
        paymentCount: result.schedule.length,
        totalInterest: result.totalInterest.amount,
        totalPayments: result.totalPayments.amount,
        remainingBalance: result.remainingBalance.amount,
        firstDueDate: result.schedule[0]?.dueDate ?? null,
        lastDueDate: result.schedule[result.schedule.length - 1]?.dueDate ?? null,
        assumptions:
            'Fixed-payment monthly amortization estimate: nominal annual rate divided by 12, interest on opening balance, payment at period end, no fees, taxes or rate changes. Not a lender statement.',
    };
}

interface MemberAccumulator {
    sharedAssetsVerified: number;
    sharedAssetsEstimated: number;
    actualAssetsVerified: number;
    actualAssetsEstimated: number;
    beneficialAssetsVerified: number;
    beneficialAssetsEstimated: number;
    receivable: number;
    sharedLiabilitiesVerified: number;
    sharedLiabilitiesEstimated: number;
    payable: number;
}

function addByBasis(acc: MemberAccumulator, kind: 'asset' | 'liability', basis: ValuationBasis, amount: number): void {
    if (kind === 'asset') {
        if (basis === 'verified') {acc.sharedAssetsVerified += amount;}
        else {acc.sharedAssetsEstimated += amount;}
    } else if (basis === 'verified') {
        acc.sharedLiabilitiesVerified += amount;
    } else {
        acc.sharedLiabilitiesEstimated += amount;
    }
}

export function analyzeConsolidatedFamilyWealth(
    memberIds: readonly string[],
    recordsInput: ConsolidatedFamilyWealthRecords,
): ConsolidatedFamilyWealthAnalysis {
    if (!Array.isArray(memberIds) || memberIds.length === 0) {
        throw new RangeError('At least one family member id is required.');
    }
    const members = new Map<string, MemberAccumulator>();
    for (const memberId of memberIds) {
        if (typeof memberId !== 'string' || memberId.trim().length === 0) {
            throw new RangeError('Family member ids must be non-empty strings.');
        }
        const id = memberId.trim();
        if (members.has(id)) {throw new RangeError(`Duplicate family member id '${id}'.`);}
        members.set(id, {
            sharedAssetsVerified: 0,
            sharedAssetsEstimated: 0,
            actualAssetsVerified: 0,
            actualAssetsEstimated: 0,
            beneficialAssetsVerified: 0,
            beneficialAssetsEstimated: 0,
            receivable: 0,
            sharedLiabilitiesVerified: 0,
            sharedLiabilitiesEstimated: 0,
            payable: 0,
        });
    }
    // Re-validate at the analysis boundary: invalid records fail closed.
    const records = parseConsolidatedFamilyWealthRecords(recordsInput);

    const requireMember = (memberId: string, label: string): MemberAccumulator => {
        const acc = members.get(memberId);
        if (!acc) {
            throw new RangeError(`${label} references unknown family member '${memberId}'.`);
        }
        return acc;
    };

    let residualAssets = 0;
    let residualLiabilities = 0;
    const residualLabels = new Set<string>();
    let illiquidLow = 0;
    let illiquidRecorded = 0;
    let illiquidHigh = 0;
    let hasIlliquid = false;
    const drillDown: ConsolidatedDrillDownLine[] = [];

    for (const asset of records.sharedAssets) {
        const residualBasisPoints =
            10000 - asset.shares.reduce((sum, share) => sum + share.basisPoints, 0);
        if (asset.residualOwnerLabel) {residualLabels.add(asset.residualOwnerLabel);}
        const allocation = allocateByOwnershipShares(
            asset.valueMinorUnits,
            asset.shares,
            residualBasisPoints,
        );
        const assetAllocations: Array<{ memberId: string; amountMinorUnits: number }> = [];
        let assetResidual = 0;
        for (const [ownerId, amount] of allocation) {
            if (ownerId === RESIDUAL_OWNER_ID) {
                residualAssets += amount;
                assetResidual = amount;
            } else {
                assetAllocations.push({ memberId: ownerId, amountMinorUnits: amount });
                const acc = requireMember(ownerId, `Shared asset '${asset.id}'`);
                addByBasis(acc, 'asset', asset.valuationBasis, amount);
                if (asset.ownershipBasis === 'actual') {
                    if (asset.valuationBasis === 'verified') {acc.actualAssetsVerified += amount;}
                    else {acc.actualAssetsEstimated += amount;}
                } else if (asset.valuationBasis === 'verified') {acc.beneficialAssetsVerified += amount;}
                else {acc.beneficialAssetsEstimated += amount;}
            }
        }
        if (asset.illiquid && asset.uncertainty) {
            hasIlliquid = true;
            const familyShare = (value: number): number => {
                const parts = allocateByOwnershipShares(value, asset.shares, residualBasisPoints);
                return value - (parts.get(RESIDUAL_OWNER_ID) ?? 0);
            };
            illiquidLow += familyShare(asset.uncertainty.lowMinorUnits);
            illiquidRecorded += familyShare(asset.valueMinorUnits);
            illiquidHigh += familyShare(asset.uncertainty.highMinorUnits);
        }
        drillDown.push({
            kind: 'shared-asset',
            id: asset.id,
            description: asset.description,
            assetClass: asset.assetClass,
            totalMinorUnits: asset.valueMinorUnits,
            familyShareMinorUnits: assetAllocations.reduce((sum, a) => sum + a.amountMinorUnits, 0),
            residualMinorUnits: assetResidual,
            residualOwnerLabel: asset.residualOwnerLabel ?? null,
            valuationBasis: asset.valuationBasis,
            ownershipBasis: asset.ownershipBasis,
            illiquid: asset.illiquid,
            uncertainty: asset.uncertainty ?? null,
            memberAllocations: assetAllocations,
            countedInFamilyNetWorth: true,
            exclusionReason: null,
        });
    }

    for (const liability of records.sharedLiabilities) {
        const residualBasisPoints =
            10000 - liability.shares.reduce((sum, share) => sum + share.basisPoints, 0);
        if (liability.residualOwnerLabel) {residualLabels.add(liability.residualOwnerLabel);}
        const allocation = allocateByOwnershipShares(
            liability.amountMinorUnits,
            liability.shares,
            residualBasisPoints,
        );
        const liabilityAllocations: Array<{ memberId: string; amountMinorUnits: number }> = [];
        let liabilityResidual = 0;
        for (const [ownerId, amount] of allocation) {
            if (ownerId === RESIDUAL_OWNER_ID) {
                residualLiabilities += amount;
                liabilityResidual = amount;
            } else {
                liabilityAllocations.push({ memberId: ownerId, amountMinorUnits: amount });
                addByBasis(
                    requireMember(ownerId, `Shared liability '${liability.id}'`),
                    'liability',
                    liability.valuationBasis,
                    amount,
                );
            }
        }
        drillDown.push({
            kind: 'shared-liability',
            id: liability.id,
            description: liability.description,
            assetClass: null,
            totalMinorUnits: liability.amountMinorUnits,
            familyShareMinorUnits: liabilityAllocations.reduce((sum, a) => sum + a.amountMinorUnits, 0),
            residualMinorUnits: liabilityResidual,
            residualOwnerLabel: liability.residualOwnerLabel ?? null,
            valuationBasis: liability.valuationBasis,
            ownershipBasis: null,
            illiquid: false,
            uncertainty: null,
            memberAllocations: liabilityAllocations,
            countedInFamilyNetWorth: true,
            exclusionReason: null,
        });
    }

    let interFamilyExcluded = 0;
    for (const balance of records.interFamilyBalances) {
        requireMember(balance.lenderMemberId, `Inter-family balance '${balance.id}'`).receivable +=
            balance.amountMinorUnits;
        requireMember(balance.borrowerMemberId, `Inter-family balance '${balance.id}'`).payable +=
            balance.amountMinorUnits;
        interFamilyExcluded += balance.amountMinorUnits;
        drillDown.push({
            kind: 'inter-family',
            id: balance.id,
            description: balance.description,
            assetClass: null,
            totalMinorUnits: balance.amountMinorUnits,
            familyShareMinorUnits: 0,
            residualMinorUnits: 0,
            residualOwnerLabel: null,
            valuationBasis: null,
            ownershipBasis: null,
            illiquid: false,
            uncertainty: null,
            memberAllocations: [
                { memberId: balance.lenderMemberId, amountMinorUnits: balance.amountMinorUnits },
                { memberId: balance.borrowerMemberId, amountMinorUnits: -balance.amountMinorUnits },
            ],
            countedInFamilyNetWorth: false,
            exclusionReason:
                'Inter-family balance: counted for each member, excluded from consolidated family net worth where it nets to zero.',
        });
    }

    const memberResults: ConsolidatedMemberResult[] = [...members.entries()].map(([memberId, acc]) => {
        const netWorthVerified =
            acc.sharedAssetsVerified + acc.receivable - acc.sharedLiabilitiesVerified - acc.payable;
        return {
            memberId,
            sharedAssetsVerifiedMinorUnits: acc.sharedAssetsVerified,
            sharedAssetsEstimatedMinorUnits: acc.sharedAssetsEstimated,
            interFamilyReceivableMinorUnits: acc.receivable,
            sharedLiabilitiesVerifiedMinorUnits: acc.sharedLiabilitiesVerified,
            sharedLiabilitiesEstimatedMinorUnits: acc.sharedLiabilitiesEstimated,
            interFamilyPayableMinorUnits: acc.payable,
            netWorthVerifiedMinorUnits: netWorthVerified,
            netWorthIncludingEstimatesMinorUnits:
                netWorthVerified + acc.sharedAssetsEstimated - acc.sharedLiabilitiesEstimated,
            ownershipSplit: {
                actual: {
                    sharedAssetsVerifiedMinorUnits: acc.actualAssetsVerified,
                    sharedAssetsEstimatedMinorUnits: acc.actualAssetsEstimated,
                },
                beneficial: {
                    sharedAssetsVerifiedMinorUnits: acc.beneficialAssetsVerified,
                    sharedAssetsEstimatedMinorUnits: acc.beneficialAssetsEstimated,
                },
            },
        };
    });

    const sum = (pick: (member: ConsolidatedMemberResult) => number): number =>
        memberResults.reduce((total, member) => total + pick(member), 0);

    const familyAssetsVerified = sum((m) => m.sharedAssetsVerifiedMinorUnits);
    const familyAssetsEstimated = sum((m) => m.sharedAssetsEstimatedMinorUnits);
    const familyLiabilitiesVerified = sum((m) => m.sharedLiabilitiesVerifiedMinorUnits);
    const familyLiabilitiesEstimated = sum((m) => m.sharedLiabilitiesEstimatedMinorUnits);
    // Inter-family receivables/payables cancel across members, so the
    // consolidated figure excludes them by construction.
    const netWorthVerified = familyAssetsVerified - familyLiabilitiesVerified;

    const identity = (
        assets: number,
        liabilities: number,
        netWorth: number,
    ): ConsolidatedReconciliationIdentity => ({
        assetsMinorUnits: assets,
        liabilitiesMinorUnits: liabilities,
        netWorthMinorUnits: netWorth,
        differenceMinorUnits: assets - liabilities - netWorth,
        identityHolds: assets - liabilities === netWorth,
    });
    const memberSumVerified = sum((m) => m.netWorthVerifiedMinorUnits);
    const memberSumIncluding = sum((m) => m.netWorthIncludingEstimatesMinorUnits);
    const reconciliation: ConsolidatedReconciliation = {
        verified: identity(familyAssetsVerified, familyLiabilitiesVerified, netWorthVerified),
        includingEstimates: identity(
            familyAssetsVerified + familyAssetsEstimated,
            familyLiabilitiesVerified + familyLiabilitiesEstimated,
            netWorthVerified + familyAssetsEstimated - familyLiabilitiesEstimated,
        ),
        memberSumVerifiedMinorUnits: memberSumVerified,
        memberSumIncludingEstimatesMinorUnits: memberSumIncluding,
        memberSumEqualsFamily:
            memberSumVerified === netWorthVerified
            && memberSumIncluding
                === netWorthVerified + familyAssetsEstimated - familyLiabilitiesEstimated,
        exceptions: [
            ...(interFamilyExcluded > 0
                ? ['Inter-family balances count per member and are excluded from consolidated family net worth, where they net to zero.']
                : []),
            ...(residualAssets > 0 || residualLiabilities > 0
                ? ['Named residual (external co-owner) shares are disclosed and never counted as family wealth.']
                : []),
            'Verified net worth excludes manual estimates; including-estimates adds them and is labelled as such.',
            ...(hasIlliquid
                ? ['Illiquid shared assets carry a disclosed uncertainty band; the recorded value is not adjusted by the band.']
                : []),
            'Scope: shared assets/liabilities and inter-family balances only; ledger holdings, cash and manual assets are reconciled in analyzeFamilyWealth, not added here, to avoid double counting.',
        ],
    };

    return {
        version: CONSOLIDATED_FAMILY_WEALTH_VERSION,
        members: memberResults,
        drillDown,
        reconciliation,
        family: {
            sharedAssetsVerifiedMinorUnits: familyAssetsVerified,
            sharedAssetsEstimatedMinorUnits: familyAssetsEstimated,
            sharedLiabilitiesVerifiedMinorUnits: familyLiabilitiesVerified,
            sharedLiabilitiesEstimatedMinorUnits: familyLiabilitiesEstimated,
            netWorthVerifiedMinorUnits: netWorthVerified,
            netWorthIncludingEstimatesMinorUnits:
                netWorthVerified + familyAssetsEstimated - familyLiabilitiesEstimated,
            interFamilyExcludedMinorUnits: interFamilyExcluded,
            residualAssetsMinorUnits: residualAssets,
            residualLiabilitiesMinorUnits: residualLiabilities,
            residualOwnerLabels: [...residualLabels].sort(),
            ownershipSplit: {
                actual: {
                    sharedAssetsVerifiedMinorUnits: sum((m) => m.ownershipSplit.actual.sharedAssetsVerifiedMinorUnits),
                    sharedAssetsEstimatedMinorUnits: sum((m) => m.ownershipSplit.actual.sharedAssetsEstimatedMinorUnits),
                },
                beneficial: {
                    sharedAssetsVerifiedMinorUnits: sum((m) => m.ownershipSplit.beneficial.sharedAssetsVerifiedMinorUnits),
                    sharedAssetsEstimatedMinorUnits: sum((m) => m.ownershipSplit.beneficial.sharedAssetsEstimatedMinorUnits),
                },
            },
            liabilitiesOwnershipBasisNotRecorded: {
                verifiedMinorUnits: familyLiabilitiesVerified,
                estimatedMinorUnits: familyLiabilitiesEstimated,
            },
            illiquidUncertainty: hasIlliquid
                ? {
                      lowMinorUnits: illiquidLow,
                      recordedMinorUnits: illiquidRecorded,
                      highMinorUnits: illiquidHigh,
                  }
                : null,
        },
        limitations: [
            'Consolidated family net worth counts only members\' allocated shares of shared assets and liabilities; named residual (external co-owner) shares are disclosed separately and never counted.',
            'Inter-family balances are included in individual member net worth and excluded from consolidated family net worth, where they net to zero; the sum of individual net worths therefore equals consolidated net worth exactly.',
            'Verified totals exclude manual estimates. Illiquid values carry a disclosed uncertainty band; the recorded value is not adjusted by the band.',
            'Ownership split: actual is legal title and beneficial is beneficial ownership; the two bases are reported separately and never merged. Shared liabilities carry no ownership basis and are disclosed un-split.',
            'This view covers shared assets/liabilities and inter-family balances only; combine with analyzeFamilyWealth for ledger holdings, cash and manual assets. No FX conversion is performed.',
        ],
    };
}
