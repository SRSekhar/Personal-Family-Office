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
 * - Anything excluded or omitted while assembling the snapshot
 *   (unlinked positions, unclassifiable holdings, omitted cash,
 *   unapplied corporate actions) suppresses both totals with the
 *   exclusions named; an included-items sum is never presented as
 *   a complete household total.
 * - A suppressed analysis total (unvalued holding, unavailable
 *   cash) stays missing with the analysis reason verbatim.
 * - Any failure building the object fails closed to suppressed
 *   totals with the failure named — never a partial or guessed
 *   figure, and never an error that hides the saved record itself.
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
 * Build the additive provenance object for a stored family-wealth
 * record. `stored` is `{ record, updatedAt }` as the database
 * returns it; `workspacePayload` is the saved schema-v16 payload or
 * null; `accountLinks` is the server account-link record's links.
 * Always resolves to a provenance payload: present totals with
 * provenance, or suppressed totals with a named reason.
 */
export async function buildFamilyWealthProvenance({ stored, workspacePayload, accountLinks }) {
    const record = stored?.record ?? {};
    const currency = typeof record.currency === 'string' && record.currency.trim() !== ''
        ? record.currency
        : 'INR';
    const asOf = canonicalTimestamp(record.asOf);
    // Provenance is recorded when the record was recorded/saved,
    // never at a wall-clock "generated at" masquerading as as-of.
    const recordedCandidates = [record.recordedAt, stored?.updatedAt]
        .map(canonicalTimestamp)
        .filter((value) => value !== null && (asOf === null || value >= asOf))
        .sort();
    const recordedAt = recordedCandidates[recordedCandidates.length - 1] ?? asOf;

    let analytics;
    try {
        // Narrow module, not the analytics index: the index graph
        // is seconds of import work this route does not need.
        analytics = await import('../../packages/analytics/dist/FamilyWealthProvenance.js');
    } catch {
        // Missing build: totals stay suppressed with the reason,
        // in the legacy not-recorded figure shape the workspace
        // already renders; the saved record is still returned.
        const figure = {
            value: null,
            unavailableReason:
                'cannot compute — the analytics build is unavailable on this '
                + 'server, so no provenanced net-worth total can be supplied. '
                + 'Missing is not ₹0.',
            provenance: null,
            provenanceStatus: 'not-recorded',
        };
        return {
            currency,
            asOf: asOf ?? recordedAt ?? '1970-01-01T00:00:00.000Z',
            netWorthVerified: figure,
            netWorthIncludingEstimates: figure,
        };
    }
    const suppressed = (reason) => analytics.suppressedFamilyNetWorthProvenance({
        currency,
        // A record without a canonical as-of cannot anchor a figure;
        // the recorded timestamp is the only honest anchor left, and
        // the reason names the defect. With neither, epoch is used
        // only so the suppressed payload stays well-formed — the
        // totals are missing either way, never zero.
        asOf: asOf ?? recordedAt ?? '1970-01-01T00:00:00.000Z',
        recordedAt: recordedAt ?? asOf ?? '1970-01-01T00:00:00.000Z',
        reason,
    });

    if (asOf === null) {
        return suppressed(
            'cannot compute — the saved family-wealth record carries no canonical '
            + 'as-of timestamp to attach provenance to, so no net-worth total is '
            + 'shown rather than guessed. Missing is not ₹0.',
        );
    }
    if (!workspacePayload || typeof workspacePayload !== 'object') {
        return suppressed(
            'cannot compute — ledger holdings and cash are not recorded in the '
            + 'family-wealth record and no saved workspace snapshot is available '
            + 'to supply them, so a manual-holdings-only sum is not presented as '
            + 'net worth. Missing is not ₹0.',
        );
    }

    try {
        if (accountLinks instanceof Error) throw accountLinks;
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
            partitionStoredCorporateActionsForPortfolio,
            unappliedCorporateActionListWarnings,
        } = corporateActionsModule;
        const registry = familyRegistryCollectionsFromServerRecord(record, {
            familyLiabilities: Array.isArray(workspacePayload.familyLiabilities)
                ? workspacePayload.familyLiabilities
                : [],
        });
        const links = mergeAccountLinkCollections(
            Array.isArray(workspacePayload.accountLinks) ? workspacePayload.accountLinks : [],
            Array.isArray(accountLinks) ? accountLinks : [],
        );
        const asOfDate = new Date(asOf);
        const { actions: corporateActions, unapplied } =
            partitionStoredCorporateActionsForPortfolio(
                Array.isArray(workspacePayload.investmentCorporateActions)
                    ? workspacePayload.investmentCorporateActions
                    : [],
                asOfDate,
            );
        const { input, excluded, omissions } = buildPortfolioSnapshotInput(
            {
                currency,
                asOf: asOfDate,
                ledger: {
                    investmentAccounts: workspacePayload.investmentAccounts ?? [],
                    investmentInstruments: workspacePayload.investmentInstruments ?? [],
                    investmentTransactions: workspacePayload.investmentTransactions ?? [],
                    investmentValuations: workspacePayload.investmentValuations ?? [],
                },
                registry,
                cashLedger: {
                    investmentCashAccounts: workspacePayload.investmentCashAccounts ?? [],
                    investmentCashMovements: workspacePayload.investmentCashMovements ?? [],
                    investmentCashTransfers: workspacePayload.investmentCashTransfers ?? [],
                    investmentCashStatements: workspacePayload.investmentCashStatements ?? [],
                },
                classifications: workspacePayload.investmentExposureClassifications ?? [],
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
            ...unappliedCorporateActionListWarnings(unapplied),
        ];
        return analytics.annotatePortfolioSnapshotNetWorth(input, {
            recordedAt,
            excludedReasons,
        });
    } catch (error) {
        return suppressed(
            'cannot compute — the saved records could not be assembled into a '
            + 'provenanced net-worth total ('
            + (error instanceof Error ? error.message : 'unknown error')
            + '), so the total is suppressed rather than guessed. Missing is not ₹0.',
        );
    }
}
