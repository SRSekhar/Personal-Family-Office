import type { Identifier } from '@pfo/core';
import { NamedEntity } from '../common/NamedEntity.js';

/**
 * One person in the family whose wealth the office tracks.
 *
 * A member is a registry entry, not a financial fact: it carries no
 * balance, no holding and no valuation. The relationship is a free-text
 * label supplied by the household (for example `'self'`, `'spouse'`,
 * `'child'`); it is never interpreted by any calculation.
 */
export class FamilyMember extends NamedEntity {
    public readonly relationship: string | undefined;

    public constructor(id: Identifier, name: string, relationship?: string, description?: string) {
        super(id, name, description);
        if (relationship !== undefined) {
            if (typeof relationship !== 'string' || relationship.trim().length === 0) {
                throw new RangeError(
                    'Family member relationship must be a non-empty string when provided.',
                );
            }
            this.relationship = relationship.trim();
        } else {
            this.relationship = undefined;
        }
    }
}
