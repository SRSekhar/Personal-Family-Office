/**
 * Family registry collections (Mission 7, portfolio management).
 *
 * The family registry — members, institutions, accounts, manually
 * valued holdings, and liabilities — is the portfolio domain's record
 * of *who owns what, where*. It carries no ledger balances and no
 * market valuations: balances come from the investment ledger,
 * valuations from valuation observations, and the snapshot builder
 * (`buildPortfolioSnapshot`) joins the two at analysis time.
 *
 * These collections persist in the same workspace snapshot as every
 * other collection (schema v15), so the registry is never a second
 * source of truth: there is one snapshot payload, validated as a whole.
 * The validator is fail-closed — unknown references, duplicate ids,
 * non-integer paise, negative amounts, and unsupported basis literals
 * all reject the payload rather than being repaired or dropped.
 *
 * Asset classes are validated structurally here (non-empty strings);
 * the canonical taxonomy (`InvestmentTaxonomy`) is enforced at
 * analysis time by `buildPortfolioSnapshot`, which is the single place
 * that maps an asset class to an investment category.
 */

const FAMILY_CURRENCIES = new Set([
    'INR',
    'USD',
    'EUR',
    'GBP',
    'AED',
    'SGD',
    'JPY',
    'AUD',
    'CAD',
    'CHF',
]);
const FAMILY_ACCOUNT_TYPES = new Set([
    'Brokerage',
    'MutualFund',
    'Retirement',
    'ProvidentFund',
    'FixedDeposit',
    'Other',
]);
const FAMILY_INSTITUTION_KINDS = new Set([
    'bank',
    'broker',
    'mutual-fund-amc',
    'registrar',
    'government',
    'other',
]);
const OWNERSHIP_BASES = new Set(['actual', 'beneficial']);
const VALUATION_BASES = new Set(['verified', 'manual-estimate']);

function requireText(value, label) {
    if (typeof value !== 'string' || value.trim() === '') {
        throw new Error(`${label} must be a non-empty string.`);
    }
    return value.trim();
}

function optionalText(value, label) {
    return value === undefined ? undefined : requireText(value, label);
}

function requireDate(value, label) {
    if (
        typeof value !== 'string' ||
        !Number.isFinite(Date.parse(value)) ||
        new Date(value).toISOString() !== value
    ) {
        throw new Error(`${label} must be a canonical ISO-8601 timestamp.`);
    }
    return value;
}

function requireNonNegativeInteger(value, label) {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
        throw new Error(`${label} must be a non-negative integer in minor units.`);
    }
    return value;
}

function unique(items, label) {
    const seen = new Set();
    for (const item of items) {
        const id = requireText(item?.id, `${label} ID`);
        if (seen.has(id)) {
            throw new Error(`${label} IDs must be unique.`);
        }
        seen.add(id);
    }
}

/** Validate and normalize the serialized family-registry collections used by full-workspace backups. */
export function validateFamilyRegistryCollections(input) {
    if (!input || typeof input !== 'object') {
        throw new Error('Family registry collections are required.');
    }
    const {
        familyMembers,
        familyInstitutions,
        familyAccounts,
        familyManualHoldings,
        familyLiabilities,
    } = input;
    for (const [items, label] of [
        [familyMembers, 'Family members'],
        [familyInstitutions, 'Family institutions'],
        [familyAccounts, 'Family accounts'],
        [familyManualHoldings, 'Family manual holdings'],
        [familyLiabilities, 'Family liabilities'],
    ]) {
        if (!Array.isArray(items)) {
            throw new Error(`${label} must be arrays.`);
        }
    }

    const members = familyMembers.map((item) => {
        const id = requireText(item?.id, 'Family member ID');
        const name = requireText(item?.name, 'Family member name');
        const relationship = optionalText(item?.relationship, 'Family member relationship');
        const description = optionalText(item?.description, 'Family member description');
        return {
            id,
            name,
            ...(relationship === undefined ? {} : { relationship }),
            ...(description === undefined ? {} : { description }),
        };
    });
    unique(members, 'Family member');

    const institutions = familyInstitutions.map((item) => {
        const id = requireText(item?.id, 'Family institution ID');
        const name = requireText(item?.name, 'Family institution name');
        if (!FAMILY_INSTITUTION_KINDS.has(item?.kind)) {
            throw new Error('Family institution kind is unsupported.');
        }
        const description = optionalText(item?.description, 'Family institution description');
        return {
            id,
            name,
            kind: item.kind,
            ...(description === undefined ? {} : { description }),
        };
    });
    unique(institutions, 'Family institution');

    const memberById = new Map(members.map((item) => [item.id, item]));
    const institutionById = new Map(institutions.map((item) => [item.id, item]));

    const accounts = familyAccounts.map((item) => {
        const id = requireText(item?.id, 'Family account ID');
        const name = requireText(item?.name, 'Family account name');
        const memberId = requireText(item?.memberId, 'Family account member ID');
        const institutionId = requireText(item?.institutionId, 'Family account institution ID');
        if (!memberById.has(memberId)) {
            throw new Error('Family account references an unknown member.');
        }
        if (!institutionById.has(institutionId)) {
            throw new Error('Family account references an unknown institution.');
        }
        if (!FAMILY_ACCOUNT_TYPES.has(item?.type)) {
            throw new Error('Family account type is unsupported.');
        }
        if (!FAMILY_CURRENCIES.has(item?.currency)) {
            throw new Error('Family account currency is unsupported.');
        }
        if (!OWNERSHIP_BASES.has(item?.ownershipBasis)) {
            throw new Error('Family account ownership basis is unsupported.');
        }
        if (typeof item?.fractionalSharesAllowed !== 'boolean') {
            throw new Error('Family account fractionalSharesAllowed must be a boolean.');
        }
        const description = optionalText(item?.description, 'Family account description');
        return {
            id,
            name,
            memberId,
            institutionId,
            type: item.type,
            currency: item.currency,
            ownershipBasis: item.ownershipBasis,
            fractionalSharesAllowed: item.fractionalSharesAllowed,
            ...(description === undefined ? {} : { description }),
        };
    });
    unique(accounts, 'Family account');

    const accountById = new Map(accounts.map((item) => [item.id, item]));

    const manualHoldings = familyManualHoldings.map((item) => {
        const id = requireText(item?.id, 'Family manual holding ID');
        const memberId = requireText(item?.memberId, 'Family manual holding member ID');
        if (!memberById.has(memberId)) {
            throw new Error('Family manual holding references an unknown member.');
        }
        const accountId = optionalText(item?.accountId, 'Family manual holding account ID');
        if (accountId !== undefined && !accountById.has(accountId)) {
            throw new Error('Family manual holding references an unknown account.');
        }
        const assetClass = requireText(item?.assetClass, 'Family manual holding asset class');
        const description = requireText(item?.description, 'Family manual holding description');
        const valueMinorUnits = requireNonNegativeInteger(
            item?.valueMinorUnits,
            'Family manual holding value',
        );
        if (!OWNERSHIP_BASES.has(item?.ownershipBasis)) {
            throw new Error('Family manual holding ownership basis is unsupported.');
        }
        if (!VALUATION_BASES.has(item?.valuationBasis)) {
            throw new Error('Family manual holding valuation basis is unsupported.');
        }
        const valuationSource = requireText(
            item?.valuationSource,
            'Family manual holding valuation source',
        );
        const asOf = requireDate(item?.asOf, 'Family manual holding as-of date');
        const recordedAt = requireDate(item?.recordedAt, 'Family manual holding recorded-at date');
        if (new Date(recordedAt).getTime() < new Date(asOf).getTime()) {
            throw new Error('Family manual holding cannot be recorded before its as-of date.');
        }
        return {
            id,
            memberId,
            ...(accountId === undefined ? {} : { accountId }),
            assetClass,
            description,
            valueMinorUnits,
            ownershipBasis: item.ownershipBasis,
            valuationBasis: item.valuationBasis,
            valuationSource,
            asOf,
            recordedAt,
        };
    });
    unique(manualHoldings, 'Family manual holding');

    // Liabilities carry no id of their own: a loan is identified by the
    // member, the description, and the amount; two identical rows are
    // two loans, not one loan recorded twice.
    const liabilities = familyLiabilities.map((item) => {
        const memberId = requireText(item?.memberId, 'Family liability member ID');
        if (!memberById.has(memberId)) {
            throw new Error('Family liability references an unknown member.');
        }
        const accountId = optionalText(item?.accountId, 'Family liability account ID');
        if (accountId !== undefined && !accountById.has(accountId)) {
            throw new Error('Family liability references an unknown account.');
        }
        const institutionId = optionalText(item?.institutionId, 'Family liability institution ID');
        if (institutionId !== undefined && !institutionById.has(institutionId)) {
            throw new Error('Family liability references an unknown institution.');
        }
        const description = requireText(item?.description, 'Family liability description');
        const amountMinorUnits = requireNonNegativeInteger(
            item?.amountMinorUnits,
            'Family liability amount',
        );
        if (!VALUATION_BASES.has(item?.basis)) {
            throw new Error('Family liability basis is unsupported.');
        }
        return {
            memberId,
            ...(accountId === undefined ? {} : { accountId }),
            ...(institutionId === undefined ? {} : { institutionId }),
            description,
            amountMinorUnits,
            basis: item.basis,
        };
    });

    return {
        familyMembers: members,
        familyInstitutions: institutions,
        familyAccounts: accounts,
        familyManualHoldings: manualHoldings,
        familyLiabilities: liabilities,
    };
}

/**
 * Build validated registry collections from the canonical server
 * family record. The server record is the source of truth for
 * members, institutions, accounts, manual holdings and — since
 * Mission 9 sequence 5 — liabilities. This matters across browser
 * origins: localStorage is origin-scoped, so a mirror written before
 * a server restart on a new port is absent on the new origin even
 * though the server record (and any links created there) are
 * present. Payload assembly must therefore resolve the registry
 * from the server record, not from the mirror alone — while keeping
 * dangling-reference validation exactly as strict.
 *
 * Liabilities: when the server record carries a `liabilities` array
 * (including an empty one) it is authoritative and the mirror is
 * ignored, so a deleted liability cannot be resurrected by a stale
 * mirror. Only a record written before liabilities entered the
 * server record (key absent) falls back to the mirrored liabilities,
 * preserving them until the next Family setup save writes them into
 * the record.
 */
export function familyRegistryCollectionsFromServerRecord(record, existingRegistry) {
    if (!record || typeof record !== 'object') {
        throw new Error('The server family record is not an object.');
    }
    return validateFamilyRegistryCollections({
        familyMembers: record.members ?? [],
        familyInstitutions: record.institutions ?? [],
        familyAccounts: record.accounts ?? [],
        familyManualHoldings: record.manualHoldings ?? [],
        familyLiabilities: Array.isArray(record.liabilities)
            ? record.liabilities
            : existingRegistry?.familyLiabilities ?? [],
    });
}
