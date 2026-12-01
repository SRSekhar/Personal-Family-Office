import type { Identifier } from '@pfo/core';
import { Entity } from '@pfo/core';
import {
    requireOwnershipBasis,
    requireValuationBasis,
    type OwnershipBasis,
    type ValuationBasis,
} from './OwnershipBasis.js';

/**
 * A manually valued asset: real estate, a PPF or NPS balance, a fixed
 * deposit, cash held outside an account, or any other asset whose value
 * the household enters by hand.
 *
 * There is no market feed behind a manual holding. Its value is exactly
 * what the household recorded, as of exactly the date recorded, from
 * exactly the source recorded:
 *
 * - `valuationBasis` `'verified'` means the value is evidenced — a bank
 *   statement, a PPF passbook, an NPS statement, a deposit receipt — and
 *   `valuationSource` names that evidence (for example
 *   `'SBI PPF passbook 2026-11-15'`).
 * - `valuationBasis` `'manual-estimate'` means a person estimated the
 *   value (for example a real-estate guess) and `valuationSource` says
 *   so (for example `'owner estimate, November 2026'`). An estimate is
 *   never counted in a verified total and is labelled as an estimate in
 *   every report that includes it.
 *
 * `assetClass` is caller-supplied (for example `'real-estate'`,
 * `'ppf'`, `'nps'`, `'fixed-deposit'`, `'cash'`, `'other'`); no class is
 * ever inferred from the description. `accountId` is present when the
 * asset sits in a registered account (PPF, NPS, a deposit); it is absent
 * for assets that belong to a member directly (real estate). Values are
 * integer minor units (paise for INR) and are never negative.
 */
export class ManualAssetHolding extends Entity {
    public readonly memberId: string;
    public readonly accountId: string | undefined;
    public readonly assetClass: string;
    public readonly description: string;
    public readonly valueMinorUnits: number;
    public readonly ownershipBasis: OwnershipBasis;
    public readonly valuationBasis: ValuationBasis;
    public readonly valuationSource: string;
    public readonly asOf: Date;
    public readonly recordedAt: Date;

    public constructor(
        id: Identifier,
        input: {
            readonly memberId: string;
            readonly accountId?: string;
            readonly assetClass: string;
            readonly description: string;
            readonly valueMinorUnits: number;
            readonly ownershipBasis: OwnershipBasis;
            readonly valuationBasis: ValuationBasis;
            readonly valuationSource: string;
            readonly asOf: Date;
            readonly recordedAt: Date;
        },
    ) {
        super(id);

        if (typeof input.memberId !== 'string' || input.memberId.trim().length === 0) {
            throw new RangeError('Manual asset holding member ID cannot be empty.');
        }
        const accountId = input.accountId?.trim();
        if (input.accountId !== undefined && accountId === '') {
            throw new RangeError(
                'Manual asset holding account ID must be non-empty when provided.',
            );
        }
        if (typeof input.assetClass !== 'string' || input.assetClass.trim().length === 0) {
            throw new RangeError('Manual asset holding asset class cannot be empty.');
        }
        if (typeof input.description !== 'string' || input.description.trim().length === 0) {
            throw new RangeError('Manual asset holding description cannot be empty.');
        }
        if (
            typeof input.valueMinorUnits !== 'number' ||
            !Number.isSafeInteger(input.valueMinorUnits) ||
            input.valueMinorUnits < 0
        ) {
            throw new RangeError(
                'Manual asset holding value must be a non-negative integer in minor units.',
            );
        }
        if (
            typeof input.valuationSource !== 'string' ||
            input.valuationSource.trim().length === 0
        ) {
            throw new RangeError('Manual asset holding valuation source cannot be empty.');
        }
        if (!(input.asOf instanceof Date) || !Number.isFinite(input.asOf.getTime())) {
            throw new RangeError('Manual asset holding as-of date must be valid.');
        }
        if (!(input.recordedAt instanceof Date) || !Number.isFinite(input.recordedAt.getTime())) {
            throw new RangeError('Manual asset holding recorded-at date must be valid.');
        }
        if (input.recordedAt.getTime() < input.asOf.getTime()) {
            throw new RangeError('Manual asset holding cannot be recorded before its as-of date.');
        }

        this.memberId = input.memberId.trim();
        this.accountId = accountId;
        this.assetClass = input.assetClass.trim();
        this.description = input.description.trim();
        this.valueMinorUnits = input.valueMinorUnits;
        this.ownershipBasis = requireOwnershipBasis(
            input.ownershipBasis,
            'Manual asset holding ownershipBasis',
        );
        this.valuationBasis = requireValuationBasis(
            input.valuationBasis,
            'Manual asset holding valuationBasis',
        );
        this.valuationSource = input.valuationSource.trim();
        this.asOf = new Date(input.asOf.getTime());
        this.recordedAt = new Date(input.recordedAt.getTime());
    }
}
