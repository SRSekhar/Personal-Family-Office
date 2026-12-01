import type { Identifier } from '@pfo/core';
import { NamedEntity } from '../common/NamedEntity.js';
import { Currency } from '../common/Currency.js';
import { InvestmentAccountType } from '../investments/InvestmentAccountType.js';
import { requireOwnershipBasis, type OwnershipBasis } from './OwnershipBasis.js';

/**
 * One investment account in the family registry.
 *
 * A registry entry links exactly one member (the owner, actually or
 * beneficially — see `ownershipBasis`) to exactly one institution, in
 * exactly one currency. It carries no balance, no holding and no
 * valuation: balances come from the ledger, valuations from valuation
 * observations, and manually valued assets from `ManualAssetHolding`.
 *
 * `fractionalSharesAllowed` is an explicit account capability, stated
 * by the household — never assumed. A fractional quantity in an account
 * whose flag is false is rejected by order validation even when an
 * instrument-level capability exists, and a fractional quantity is
 * equally rejected when the flag is true but no per-instrument
 * capability is evidenced (see `AccountOrderPolicy`). The flag says
 * what the account permits; it is not evidence that fractional trading
 * is available for any particular instrument.
 */
export class FamilyAccount extends NamedEntity {
    public readonly memberId: string;
    public readonly institutionId: string;
    public readonly type: InvestmentAccountType;
    public readonly currency: Currency;
    public readonly ownershipBasis: OwnershipBasis;
    public readonly fractionalSharesAllowed: boolean;

    public constructor(
        id: Identifier,
        name: string,
        input: {
            readonly memberId: string;
            readonly institutionId: string;
            readonly type: InvestmentAccountType;
            readonly currency: Currency;
            readonly ownershipBasis: OwnershipBasis;
            readonly fractionalSharesAllowed: boolean;
            readonly description?: string;
        },
    ) {
        super(id, name, input.description);

        if (!Object.values(InvestmentAccountType).includes(input.type)) {
            throw new RangeError('Family account type is not supported.');
        }
        if (!Object.values(Currency).includes(input.currency)) {
            throw new RangeError('Family account currency is not supported.');
        }
        if (typeof input.memberId !== 'string' || input.memberId.trim().length === 0) {
            throw new RangeError('Family account member ID cannot be empty.');
        }
        if (typeof input.institutionId !== 'string' || input.institutionId.trim().length === 0) {
            throw new RangeError('Family account institution ID cannot be empty.');
        }
        if (typeof input.fractionalSharesAllowed !== 'boolean') {
            throw new RangeError('Family account fractionalSharesAllowed must be a boolean.');
        }

        this.memberId = input.memberId.trim();
        this.institutionId = input.institutionId.trim();
        this.type = input.type;
        this.currency = input.currency;
        this.ownershipBasis = requireOwnershipBasis(
            input.ownershipBasis,
            'Family account ownershipBasis',
        );
        this.fractionalSharesAllowed = input.fractionalSharesAllowed;
    }
}
