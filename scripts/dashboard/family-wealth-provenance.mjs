/**
 * Family-wealth provenance serve object (WP30-08, Phase 3 N1).
 *
 * `GET /api/v1/family-wealth` gains one additive top-level
 * `provenance` object: the canonical `FamilyNetWorthProvenance`
 * payload (currency, as-of, verified total, including-estimates
 * total, each a provenanced figure) that the mounted figure-
 * provenance workspace already validates and renders. Existing
 * response fields are unchanged; an older shell ignores the new
 * field and keeps suppressing totals.
 *
 * Construction, from the same stored records the figures describe:
 *
 * - The family registry comes from the saved family-wealth record
 *   (authoritative; only a record written before liabilities
 *   entered it falls back to the workspace payload's mirrored
 *   liabilities — the same resolution the portfolio snapshot view
 *   uses, never a silent merge of two registries).
 * - Ledger holdings, cash, classifications and corporate-action
 *   evidence come from the saved workspace payload, joined to
 *   family accounts only through explicit account links (the
 *   server link record merged with the payload mirror, append-only,
 *   as the snapshot view merges them).
 * - Input assembly reuses the existing snapshot adapter
 *   (`buildPortfolioSnapshotInput`); figures and provenance are
 *   computed by the canonical analytics adapter
 *   (`annotatePortfolioSnapshotNetWorth`) from that one snapshot.
 *   This module computes no figure and invents no provenance
 *   vocabulary of its own.
 *
 * Honesty rules (missing is never zero):
 *
 * - No saved workspace payload: ledger holdings and cash are not
 *   recorded in the family-wealth record, so both totals are
 *   suppressed with that named reason. A manual-holdings-only sum
 *   is never relabelled as net worth.
 * - Anything excluded, omitted or warned about while assembling
 *   the snapshot (unlinked positions, unclassifiable holdings,
 *   omitted cash, unavailable cash, a possible manual/ledger
 *   double-count, unapplied corporate actions, and corporate
 *   actions whose validation is not `valid` effective at or
 *   before the as-of) suppresses both totals with the cause named
 *   in the reason and basis note; an included-items sum is never
 *   presented as a complete household total, and no adapter note
 *   is silently dropped.
 * - A suppressed analysis total (unvalued holding, unavailable
 *   cash) stays missing with the analysis reason verbatim.
 * - Anchors are never invented: a record with no recorded
 *   currency, no canonical as-of, or no recorded timestamp at or
 *   after the as-of fails closed to `not-recorded` figures with
 *   the missing anchor `null` — never a default currency and
 *   never an epoch as-of.
 * - Collections are never silently defaulted: a missing or
 *   non-array collection in the saved records fails closed to
 *   suppressed totals naming the collection, rather than being
 *   treated as an empty household.
 * - Any failure building the object fails closed to suppressed
 *   totals with a named, generic reason — raw error text from
 *   stored records is never echoed into the response — and never
 *   an error that hides the saved record itself. A workspace or
 *   account-links read failure likewise suppresses with its named
 *   cause.
 * - Read-only: this module persists nothing, reads no clock (the
 *   record's as-of/recorded timestamps are used, so the same
 *   stored state yields the same object), and transmits nothing.
 *   Context-pack export is untouched and stays off.
 */

// Dashboard adapter modules are imported dynamically inside the
// build (below), never statically: they reach generated runtime
// modules, and a server started before the build/preparation step
// must still start and serve the saved record with totals
// suppressed, not fail at import time.

function canonicalTimestamp(value) {
    return typeof value === 'string'
        && Number.isFinite(Date.parse(value))
        && new Date(value).toISOString() === value
        ? value
        : null;
}

/**
 * An assembly failure whose reason is safe to name in the response
 * (it carries only schema labels this module wrote, never raw
 * stored-record content or a raw error message).
 */
class SafeSuppressionError extends Error {
    constructor(reason) {
        super(reason);
        this.safeReason = reason;
    }
}

function requireArray(value, label) {
    if (!Array.isArray(value)) {
        throw new SafeSuppressionError(
            `cannot compute — the ${label} collection is missing or is not an `
            + 'array in the saved records, so it is not treated as empty and '
            + 'no net-worth total is shown rather than guessed. Missing is not ₹0.',
        );
    }
    return value;
}

/**
 * Build the additive provenance object for a stored family-wealth
 * record. `stored` is `{ record, updatedAt }` as the database
 * returns it; `workspacePayload` is the saved schema-v16 payload,
 * null when none is saved, or an `Error` when reading it failed;
 * `accountLinks` is the server account-link record's links, or an
 * `Error` when reading them failed. Always resolves to a
 * provenance payload: present totals with provenance, suppressed
 * totals with a named reason, or `not-recorded` figures when a
 * currency/as-of/recorded anchor is itself not recorded (the
 * missing anchor is `null`, never invented).
 */
export async function buildFamilyWealthProvenance({ stored, workspacePayload, accountLinks }) {
    const record = stored?.record !== null && typeof stored?.record === 'object'
        ? stored.record
        : {};
    // Anchors exactly as recorded; a missing anchor stays null.
    const currency = typeof record.currency === 'string' && record.currency.trim() !== ''
        ? record.currency.trim()
        : null;
    const asOf = canonicalTimestamp(record.asOf);
    // Provenance is recorded when the record was recorded/saved,
    // never at a wall-clock "generated at" masquerading as as-of,
    // and never back-dated to the as-of when no recorded timestamp
    // at or after it exists.
    const recordedCandidates = [record.recordedAt, stored?.updatedAt]
        .map(canonicalTimestamp)
        .filter((value) => value !== null && (asOf === null || value >= asOf))
        .sort();
    const recordedAt = recordedCandidates[recordedCandidates.length - 1] ?? null;

    const notRecorded = (reason) => {
        const figure = {
            value: null,
            unavailableReason: reason,
            provenance: null,
            provenanceStatus: 'not-recorded',
        };
        return {
            currency,
            asOf,
            netWorthVerified: figure,
            netWorthIncludingEstimates: figure,
        };
    };

    if (currency === null || asOf === null || recordedAt === null) {
        const missing = [
            ...(currency === null ? ['currency'] : []),
            ...(asOf === null ? ['canonical as-of timestamp'] : []),
            ...(recordedAt === null && asOf !== null
                ? ['recorded timestamp at or after the as-of']
                : []),
        ].join(' and ');
        return notRecorded(
            `cannot compute — the saved family-wealth record carries no ${missing} `
            + 'to attach provenance to, so no net-worth total is shown rather '
            + 'than guessed and no anchor is invented. Missing is not ₹0.',
        );
    }

    let analytics;
    try {
        // Narrow module, not the analytics index: the index graph
        // is seconds of import work this route does not need.
        analytics = await import('../../packages/analytics/dist/FamilyWealthProvenance.js');
    } catch {
        // Missing build: totals stay suppressed with the reason,
        // in the legacy not-recorded figure shape the workspace
        // already renders; the saved record is still returned.
        return notRecorded(
            'cannot compute — the analytics build is unavailable on this '
            + 'server, so no provenanced net-worth total can be supplied. '
            + 'Missing is not ₹0.',
        );
    }
    const suppressed = (reason) => analytics.suppressedFamilyNetWorthProvenance({
        currency,
        asOf,
        recordedAt,
        reason,
    });

    if (workspacePayload instanceof Error) {
        return suppressed(
            'cannot compute — the saved workspace snapshot could not be read, '
            + 'so ledger holdings and cash are unavailable and no net-worth '
            + 'total is shown rather than guessed. Missing is not ₹0.',
        );
    }
    if (accountLinks instanceof Error) {
        return suppressed(
            'cannot compute — the saved account links could not be read, so '
            + 'ledger holdings and cash cannot be joined to family accounts '
            + 'and no net-worth total is shown rather than guessed. '
            + 'Missing is not ₹0.',
        );
    }
    if (workspacePayload === null || workspacePayload === undefined) {
        return suppressed(
            'cannot compute — ledger holdings and cash are not recorded in the '
            + 'family-wealth record and no saved workspace snapshot is available '
            + 'to supply them, so a manual-holdings-only sum is not presented as '
            + 'net worth. Missing is not ₹0.',
        );
    }

    try {
        if (typeof workspacePayload !== 'object' || Array.isArray(workspacePayload)) {
            throw new SafeSuppressionError(
                'cannot compute — the saved workspace snapshot is not an object, '
                + 'so ledger holdings and cash are unavailable and no net-worth '
                + 'total is shown rather than guessed. Missing is not ₹0.',
            );
        }
        // Every collection the assembly reads must be present as an
        // array; a missing collection is corrupt/incomplete stored
        // state, never an empty household.
        const payloadCollections = {};
        for (const key of [
            'investmentAccounts',
            'investmentInstruments',
            'investmentTransactions',
            'investmentValuations',
            'investmentCashAccounts',
            'investmentCashMovements',
            'investmentCashTransfers',
            'investmentCashStatements',
            'investmentExposureClassifications',
            'investmentCorporateActions',
            'accountLinks',
        ]) {
            payloadCollections[key] = requireArray(
                workspacePayload[key],
                `saved workspace ${key}`,
            );
        }
        const serverAccountLinks = requireArray(accountLinks, 'saved account-links');
        for (const key of ['members', 'institutions', 'accounts', 'manualHoldings']) {
            requireArray(record[key], `saved family-wealth record ${key}`);
        }
        // Liabilities: the record's own collection when present
        // (it must then be an array); only a pre-liabilities record
        // falls back to the workspace mirror, which must then be
        // present as an array.
        let mirroredLiabilities = [];
        if (record.liabilities === undefined) {
            mirroredLiabilities = requireArray(
                workspacePayload.familyLiabilities,
                'saved workspace familyLiabilities',
            );
        } else {
            requireArray(record.liabilities, 'saved family-wealth record liabilities');
        }

        const [models, core, snapshotAdapter, familyRegistry, accountLinking, corporateActionsModule] =
            await Promise.all([
                import('../../packages/models/dist/index.js'),
                import('../../packages/core/dist/index.js'),
                import('../../apps/dashboard/investment-portfolio-snapshot.js'),
                import('../../apps/dashboard/family-registry.js'),
                import('../../apps/dashboard/account-linking.js'),
                import('../../apps/dashboard/investment-corporate-actions.js'),
            ]);
        const { buildPortfolioSnapshotInput } = snapshotAdapter;
        const { familyRegistryCollectionsFromServerRecord } = familyRegistry;
        const { mergeAccountLinkCollections } = accountLinking;
        const {
            corporateActionApplicationState,
            partitionStoredCorporateActionsForPortfolio,
            resolveCorporateActionEvents,
            unappliedCorporateActionListWarnings,
        } = corporateActionsModule;
        const registry = familyRegistryCollectionsFromServerRecord(record, {
            familyLiabilities: mirroredLiabilities,
        });
        const links = mergeAccountLinkCollections(
            payloadCollections.accountLinks,
            serverAccountLinks,
        );
        const asOfDate = new Date(asOf);
        const { actions: corporateActions, unapplied } =
            partitionStoredCorporateActionsForPortfolio(
                payloadCollections.investmentCorporateActions,
                asOfDate,
            );
        // The partition silently drops records whose validation is
        // not `valid` (pending/ambiguous/invalid). One effective at
        // or before the as-of may change the household's holdings,
        // so it is surfaced as an exclusion naming the event,
        // status and effective date — never omitted while a total
        // over the remaining items is presented as complete. A
        // not-valid record effective after the as-of does not
        // affect this snapshot and does not suppress it.
        const notValidCorporateActions = [
            ...resolveCorporateActionEvents(
                payloadCollections.investmentCorporateActions,
                { asOf },
            ).values(),
        ]
            .filter((action) => corporateActionApplicationState(action) === 'not-valid'
                && action.effectiveAt <= asOf)
            .sort((left, right) => (left.effectiveAt < right.effectiveAt ? -1
                : left.effectiveAt > right.effectiveAt ? 1
                    : left.eventId < right.eventId ? -1
                        : left.eventId > right.eventId ? 1 : 0))
            .map((action) => `Corporate action ${action.type} event "${action.eventId}" `
                + `for instrument "${action.instrumentId}", effective `
                + `${action.effectiveAt.slice(0, 10)}, is not applied because its `
                + `validation status is ${action.validationStatus}, not valid.`);
        const { input, excluded, omissions, warnings } = buildPortfolioSnapshotInput(
            {
                currency,
                asOf: asOfDate,
                ledger: {
                    investmentAccounts: payloadCollections.investmentAccounts,
                    investmentInstruments: payloadCollections.investmentInstruments,
                    investmentTransactions: payloadCollections.investmentTransactions,
                    investmentValuations: payloadCollections.investmentValuations,
                },
                registry,
                cashLedger: {
                    investmentCashAccounts: payloadCollections.investmentCashAccounts,
                    investmentCashMovements: payloadCollections.investmentCashMovements,
                    investmentCashTransfers: payloadCollections.investmentCashTransfers,
                    investmentCashStatements: payloadCollections.investmentCashStatements,
                },
                classifications: payloadCollections.investmentExposureClassifications,
                corporateActions,
                links,
            },
            {
                assetClassForInvestmentType: models.assetClassForInvestmentType,
                parseAssetClass: models.parseAssetClass,
                normalizeManualAssetClass: models.normalizeManualAssetClass,
            },
            {
                Identifier: core.Identifier,
                Money: models.Money,
                Currency: models.Currency,
                FamilyMember: models.FamilyMember,
                FamilyInstitution: models.FamilyInstitution,
                FamilyAccount: models.FamilyAccount,
                ManualAssetHolding: models.ManualAssetHolding,
                InvestmentAccountType: models.InvestmentAccountType,
            },
        );
        const excludedReasons = [
            ...excluded.map((item) => `${item.kind} "${item.label}": ${item.reason}`),
            ...omissions,
            ...warnings,
            ...unappliedCorporateActionListWarnings(unapplied),
            ...notValidCorporateActions,
        ];
        return analytics.annotatePortfolioSnapshotNetWorth(input, {
            recordedAt,
            excludedReasons,
        });
    } catch (error) {
        // Genericise: raw error text can carry stored-record
        // content and is never echoed. Only this module's own
        // schema-label reasons are named.
        return suppressed(
            error instanceof SafeSuppressionError
                ? error.safeReason
                : 'cannot compute — the saved records could not be assembled into a '
                    + 'provenanced net-worth total, so the total is suppressed '
                    + 'rather than guessed. Missing is not ₹0.',
        );
    }
}
