import type { Identifier } from '@pfo/core';
import { NamedEntity } from '../common/NamedEntity.js';

/** What kind of organisation an institution is. Caller-supplied; never inferred. */
export type FamilyInstitutionKind =
    'bank' | 'broker' | 'mutual-fund-amc' | 'registrar' | 'government' | 'other';

export const FAMILY_INSTITUTION_KINDS: readonly FamilyInstitutionKind[] = [
    'bank',
    'broker',
    'mutual-fund-amc',
    'registrar',
    'government',
    'other',
];

/**
 * One financial institution the family holds accounts with — a bank, a
 * broker, a mutual-fund AMC, a registrar, or a government body (for
 * example the PPF/NPS authorities).
 *
 * An institution is a registry entry: a name and a kind. It carries no
 * balance and no market fact. Accounts reference institutions by id so
 * the same institution is spelled one way everywhere.
 */
export class FamilyInstitution extends NamedEntity {
    public readonly kind: FamilyInstitutionKind;

    public constructor(
        id: Identifier,
        name: string,
        kind: FamilyInstitutionKind,
        description?: string,
    ) {
        super(id, name, description);
        if (!FAMILY_INSTITUTION_KINDS.includes(kind)) {
            throw new RangeError('Family institution kind is not supported.');
        }
        this.kind = kind;
    }
}
