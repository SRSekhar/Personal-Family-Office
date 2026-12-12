/**
 * Portfolio snapshot adapter (Mission 8): builds a `PortfolioSnapshotInput`
 * for `buildPortfolioSnapshot` from dashboard-local data — the investment
 * ledger, the family registry, the investment cash ledger and the
 * exposure classifications.
 *
 * The snapshot computation is the canonical one (`@pfo/analytics`); this
 * module only assembles its input and converts units. It never invents a
 * figure to fill a gap: anything that cannot be classified or linked is
 * excluded from the input and disclosed in the returned `excluded` list,
 * and the figures are labelled as covering only the included items.
 *
 * Exclusions (exclude + disclose, uniformly):
 * - A position whose instrument is a mutual fund or ETF without an
 *   explicit asset class. The fund type never determines the class:
 *   it is resolved from an exposure classification whose
 *   `dimensionId` is `'asset-class'` with a single 100% allocation to
 *   a canonical asset class; without one the position is excluded.
 * - A position whose ledger account id has no matching family-registry
 *   account. The ledger and the registry are joined on that id; the
 *   adapter never invents the link. (Product gap: the family-setup
 *   form generates account ids, so a real user has no UI today to
 *   align a ledger account id with a family account id — a future
 *   increment should add an explicit link field.)
 * - A manual holding whose free-text asset class cannot be normalized
 *   to a canonical class.
 * - A cash account with no opening-balance event, a negative computed
 *   balance, a currency other than the snapshot currency, or an
 *   investment account that is not a family account.
 * - Any account, manual holding, liability or cash entry whose
 *   currency differs from the snapshot currency (no FX conversion).
 *
 * Units: dashboard ledger amounts are rupees (major units); the
 * snapshot takes integer paise. Conversion is rupees × 100 with a
 * 0.01-paise tolerance: a value whose paise amount is more than
 * 0.01 paise from a whole paise fails the build rather than being
 * silently rounded. Cash balances are computed the same way the
 * cash-reconciliation expected balance is: movements + transfers
 * (in/out) + the cash amounts of investment transactions linked to
 * the cash account, all as of the snapshot date.
 */

import { analyzeInvestmentPortfolio } from './investment-portfolio.js';
import {
    validateFamilyRegistryCollections,
} from './family-registry.js';
import {
    validateInvestmentCashCollections,
} from './investment-cash-ledger.js';
import {
    selectInvestmentExposureClassification,
    validateInvestmentExposureClassifications,
} from './investment-exposure.js';
import { validateInvestmentLedgerCollections } from './investment-ledger.js';

/**
 * Governing conversion tolerance, in paise (Mission 9, S5): the same
 * 1e-6 paise the analytics package applies (`PortfolioSnapshot.ts:215`,
 * the simulation and paper-portfolio `toMinorUnits`,
 * `InvestmentLedger.cashTotal`, `accounts/contracts.ts`). A value
 * further than this from a whole paise is not representable and
 * fails closed, never rounded. (Was 0.01: a bug — the old comment
 * claimed to match analytics and did not.)
 */
const PAISA_TOLERANCE = 1e-6;

/**
 * @param {object} data
 * @param {string} data.currency - snapshot currency (INR).
 * @param {Date} data.asOf - snapshot as-of instant (end of the as-of day, UTC).
 * @param {object} data.ledger - investment ledger collections.
 * @param {Array} [data.corporateActions] - resolved corporate-action
 *   projection inputs (valid split/dividend only, from
 *   `resolveStoredCorporateActionsForPortfolio`); they are applied by
 *   the same mirror the portfolio view uses, so the snapshot agrees
 *   with the canonical engine. A refused action fails the build
 *   closed instead of being applied. Defaults to none.
 * @param {object} data.registry - family registry collections.
 * @param {object} data.cashLedger - investment cash ledger collections.
 * @param {Array} data.classifications - exposure classification documents.
 * @param {object} taxonomy - injected taxonomy functions, so this module
 *   stays dependency-free and unit-testable:
 *   `assetClassForInvestmentType`, `parseAssetClass`,
 *   `normalizeManualAssetClass` (from `@pfo/models`).
 * @param {object} models - injected model classes, so the input takes
 *   real entities rather than plain objects: the snapshot's
 *   `requireEntityId` check needs an Identifier id object on every
 *   member/institution/account/holding, and positions take Money
 *   instances. `Identifier`, `Money`, `Currency`, `FamilyMember`,
 *   `FamilyInstitution`, `FamilyAccount`, `ManualAssetHolding`,
 *   `InvestmentAccountType` (from `@pfo/models` / `@pfo/core`).
 * @returns {{ input: object, excluded: Array, notes: Array }}
 */
export function buildPortfolioSnapshotInput(data, taxonomy, models) {
    if (data === null || typeof data !== 'object') {
        throw new RangeError('Portfolio snapshot input data must be an object.');
    }
    if (typeof taxonomy?.assetClassForInvestmentType !== 'function'
        || typeof taxonomy?.parseAssetClass !== 'function'
        || typeof taxonomy?.normalizeManualAssetClass !== 'function') {
        throw new RangeError(
            'Portfolio snapshot taxonomy functions are required: assetClassForInvestmentType, parseAssetClass, normalizeManualAssetClass.',
        );
    }
    const MODEL_NAMES = [
        'Identifier', 'Money', 'Currency', 'FamilyMember', 'FamilyInstitution',
        'FamilyAccount', 'ManualAssetHolding', 'InvestmentAccountType',
    ];
    if (models === null || typeof models !== 'object'
        || MODEL_NAMES.some((name) => models[name] === undefined)) {
        throw new RangeError(
            'Portfolio snapshot model classes are required: '
            + 'Identifier, Money, Currency, FamilyMember, FamilyInstitution, '
            + 'FamilyAccount, ManualAssetHolding, InvestmentAccountType.',
        );
    }
    const currency = data.currency;
    if (typeof currency !== 'string' || currency.trim().length === 0) {
        throw new RangeError('Portfolio snapshot currency must be a non-empty string.');
    }
    const snapshotCurrency = models.Currency[currency];
    if (snapshotCurrency === undefined) {
        throw new RangeError(`Portfolio snapshot currency ${currency} is not a supported currency.`);
    }
    const asOf = data.asOf;
    if (!(asOf instanceof Date) || !Number.isFinite(asOf.getTime())) {
        throw new RangeError('Portfolio snapshot asOf must be a valid Date.');
    }
    const ledger = validateInvestmentLedgerCollections(data.ledger ?? {});
    const registry = validateFamilyRegistryCollections(data.registry ?? {});
    const cashLedger = validateInvestmentCashCollections({
        ...ledger,
        ...data.cashLedger,
    });
    const classifications = validateInvestmentExposureClassifications(
        data.classifications ?? [],
        { instruments: ledger.investmentInstruments },
    );
    // Resolved corporate-action projection inputs (valid split/dividend
    // only, from `resolveStoredCorporateActionsForPortfolio`); they are
    // applied by the same mirror the portfolio view uses, so the
    // snapshot agrees with the canonical engine. A refused action fails
    // the build closed instead of being applied. Defaults to none.
    // The caller resolves the stored evidence — the adapter stays pure
    // (it also runs in Node, where there is no browser storage).
    const corporateActions = data.corporateActions ?? [];
    if (!Array.isArray(corporateActions)) {
        throw new RangeError('Portfolio snapshot corporate actions must be an array.');
    }
    const asOfDay = asOf.toISOString().slice(0, 10);

    const excluded = [];
    const notes = [];

    // Included family accounts: currency must match and the account must
    // belong to a known member and institution (the registry validator
    // already enforces the member/institution links).
    const memberById = new Map(registry.familyMembers.map((member) => [member.id, member]));
    const includedAccountIds = new Set();
    const accounts = [];
    for (const account of registry.familyAccounts) {
        if (account.currency !== currency) {
            excluded.push({
                kind: 'account',
                id: account.id,
                label: account.name,
                reason: `Currency ${account.currency} does not match the snapshot currency ${currency}; no FX conversion is performed.`,
            });
            continue;
        }
        if (!memberById.has(account.memberId)) {
            excluded.push({
                kind: 'account',
                id: account.id,
                label: account.name,
                reason: `References unknown member ${account.memberId}.`,
            });
            continue;
        }
        includedAccountIds.add(account.id);
        // The snapshot input takes model entities, not the registry's
        // plain records: the registry validator already guarantees the
        // type, currency, ownership basis and fractional flag are in
        // the model's enums, so construction here cannot invent a
        // value — a mismatch fails the build instead.
        accounts.push(new models.FamilyAccount(
            models.Identifier.create(account.id),
            account.name,
            {
                memberId: account.memberId,
                institutionId: account.institutionId,
                type: models.InvestmentAccountType[account.type],
                currency: snapshotCurrency,
                ownershipBasis: account.ownershipBasis,
                fractionalSharesAllowed: account.fractionalSharesAllowed,
                ...(account.description === undefined ? {} : { description: account.description }),
            },
        ));
    }
    const institutions = registry.familyInstitutions.map((institution) => new models.FamilyInstitution(
        models.Identifier.create(institution.id),
        institution.name,
        institution.kind,
        institution.description,
    ));
    const members = registry.familyMembers.map((member) => new models.FamilyMember(
        models.Identifier.create(member.id),
        member.name,
        member.relationship,
        member.description,
    ));

    // Asset-class resolution per instrument. Mutual funds and ETFs need
    // an explicit class from an 'asset-class' exposure classification;
    // any other type resolves from the instrument type alone.
    const classByInstrumentId = new Map();
    const classlessInstrumentIds = new Set();
    for (const instrument of ledger.investmentInstruments) {
        let assetClass;
        try {
            assetClass = taxonomy.assetClassForInvestmentType(instrument.type);
        } catch {
            assetClass = undefined;
        }
        if (assetClass === undefined) {
            const classification = selectInvestmentExposureClassification(
                classifications,
                {
                    instrumentId: instrument.id,
                    dimensionId: 'asset-class',
                    asOfDate: asOf,
                    recordedAtCutoff: asOf,
                },
            );
            if (classification !== null) {
                const allocations = classification.allocations ?? [];
                if (allocations.length === 1 && allocations[0].weightPercent === 100) {
                    try {
                        assetClass = taxonomy.parseAssetClass(allocations[0].groupId);
                    } catch {
                        assetClass = undefined;
                    }
                }
            }
        }
        if (assetClass === undefined) {
            classlessInstrumentIds.add(instrument.id);
        } else {
            classByInstrumentId.set(instrument.id, assetClass);
        }
    }

    // Positions from the canonical ledger analysis. Dashboard money
    // fields are plain numbers in rupees, and Money.amount is major
    // units (rupees): the snapshot converts each Money amount to
    // integer paise exactly once (and refuses non-whole paise), so
    // the adapter must NOT pre-convert. Only the snapshot input's
    // *MinorUnits fields (cash, manual holdings) take paise directly.
    // Fees and taxes are already positive expense totals in the
    // dashboard analysis, matching the snapshot contract.
    // Corporate actions are applied by the mirror with the same
    // two-phase representability checks as the canonical engine, so
    // snapshot positions agree with the portfolio view and the
    // server preview; a refused action fails the build closed.
    const analysis = analyzeInvestmentPortfolio({
        accounts: ledger.investmentAccounts,
        instruments: ledger.investmentInstruments,
        transactions: ledger.investmentTransactions,
        valuations: ledger.investmentValuations,
        asOfDate: asOf,
        corporateActions,
    });
    const instrumentById = new Map(
        ledger.investmentInstruments.map((instrument) => [instrument.id, instrument]),
    );
    const positions = [];
    const includedInstrumentIds = new Set();
    for (const position of analysis) {
        if (classlessInstrumentIds.has(position.instrumentId)) {
            excluded.push({
                kind: 'position',
                id: position.instrumentId,
                label: position.instrumentName,
                reason: `Instrument type ${instrumentById.get(position.instrumentId)?.type ?? 'unknown'} has no asset class: no 'asset-class' exposure classification with a single 100% allocation exists for it.`,
            });
            continue;
        }
        if (!includedAccountIds.has(position.accountId)) {
            excluded.push({
                kind: 'position',
                id: position.instrumentId,
                label: position.instrumentName,
                reason: `Ledger account ${position.accountId} has no matching family-registry account; the position cannot be classified by member or institution.`,
            });
            continue;
        }
        includedInstrumentIds.add(position.instrumentId);
        positions.push({
            accountId: position.accountId,
            instrumentId: position.instrumentId,
            instrumentName: position.instrumentName,
            currency: snapshotCurrency,
            quantity: position.quantity,
            openLotCount: position.openLotCount,
            costBasis: new models.Money(
                position.costBasis,
                snapshotCurrency,
            ),
            realizedGain: new models.Money(
                position.realizedGain,
                snapshotCurrency,
            ),
            dividendIncome: new models.Money(
                position.dividendIncome,
                snapshotCurrency,
            ),
            interestIncome: new models.Money(
                position.interestIncome,
                snapshotCurrency,
            ),
            fees: new models.Money(
                position.fees,
                snapshotCurrency,
            ),
            taxes: new models.Money(
                position.taxes,
                snapshotCurrency,
            ),
            marketPrice:
                position.marketPrice === null
                    ? null
                    : new models.Money(
                        position.marketPrice,
                        snapshotCurrency,
                    ),
            marketValue:
                position.marketValue === null
                    ? null
                    : new models.Money(
                        position.marketValue,
                        snapshotCurrency,
                    ),
            unrealizedGain:
                position.unrealizedGain === null
                    ? null
                    : new models.Money(
                        position.unrealizedGain,
                        snapshotCurrency,
                    ),
            valuationAsOf: position.valuationAsOf,
            valuationSource: position.valuationSource,
            valuationSourceType: position.valuationSourceType,
        });
    }
    const instruments = ledger.investmentInstruments
        .filter((instrument) => includedInstrumentIds.has(instrument.id))
        .map((instrument) => ({
            instrumentId: instrument.id,
            instrumentName: instrument.name,
            type: instrument.type,
            assetClass: classByInstrumentId.get(instrument.id),
            currency: snapshotCurrency,
        }));

    // Manual holdings: normalize the free-text class; an unnormalizable
    // class excludes that holding and discloses the reason.
    const manualHoldings = [];
    for (const holding of registry.familyManualHoldings ?? []) {
        if (!memberById.has(holding.memberId)) {
            excluded.push({
                kind: 'manual-holding',
                id: holding.id,
                label: holding.description,
                reason: `References unknown member ${holding.memberId}.`,
            });
            continue;
        }
        if (holding.accountId !== undefined && !includedAccountIds.has(holding.accountId)) {
            excluded.push({
                kind: 'manual-holding',
                id: holding.id,
                label: holding.description,
                reason: 'Its account is not included in this snapshot (currency mismatch or unknown member).',
            });
            continue;
        }
        let assetClass;
        try {
            assetClass = taxonomy.normalizeManualAssetClass(holding.assetClass);
        } catch (error) {
            excluded.push({
                kind: 'manual-holding',
                id: holding.id,
                label: holding.description,
                reason: `Asset class "${holding.assetClass}" cannot be normalized to a canonical asset class: ${error?.message ?? 'unknown error'}.`,
            });
            continue;
        }
        manualHoldings.push(new models.ManualAssetHolding(
            models.Identifier.create(holding.id),
            {
                memberId: holding.memberId,
                ...(holding.accountId === undefined ? {} : { accountId: holding.accountId }),
                assetClass,
                description: holding.description,
                valueMinorUnits: holding.valueMinorUnits,
                ownershipBasis: holding.ownershipBasis,
                valuationBasis: holding.valuationBasis,
                valuationSource: holding.valuationSource,
                asOf: new Date(holding.asOf),
                recordedAt: new Date(holding.recordedAt),
            },
        ));
    }

    // Liabilities, from the registry only.
    const liabilities = [];
    for (const liability of registry.familyLiabilities ?? []) {
        if (!memberById.has(liability.memberId)) {
            excluded.push({
                kind: 'liability',
                id: liability.description,
                label: liability.description,
                reason: `References unknown member ${liability.memberId}.`,
            });
            continue;
        }
        if (liability.accountId !== undefined && !includedAccountIds.has(liability.accountId)) {
            excluded.push({
                kind: 'liability',
                id: liability.description,
                label: liability.description,
                reason: 'Its account is not included in this snapshot (currency mismatch or unknown member).',
            });
            continue;
        }
        liabilities.push(liability);
    }

    // Cash: balance = movements + transfers + linked investment
    // transactions, as of the snapshot date — the same formula the
    // cash-reconciliation expected balance uses, without requiring a
    // statement. A cash account with no opening-balance event, or a
    // negative computed balance, contributes no cash figure (null) and
    // is noted rather than invented.
    const cash = [];
    for (const cashAccount of cashLedger.investmentCashAccounts) {
        if (cashAccount.currency !== currency) {
            notes.push(
                `Cash account ${cashAccount.name} is in ${cashAccount.currency}, not ${currency}, so it is not included in this snapshot.`,
            );
            continue;
        }
        if (!includedAccountIds.has(cashAccount.investmentAccountId)) {
            notes.push(
                `Cash account ${cashAccount.name} is linked to investment account ${cashAccount.investmentAccountId}, which has no matching family-registry account, so it is not included in this snapshot.`,
            );
            continue;
        }
        const movements = cashLedger.investmentCashMovements.filter(
            (item) => item.cashAccountId === cashAccount.id
                && item.effectiveAt.slice(0, 10) <= asOfDay
                && item.recordedAt.slice(0, 10) <= asOfDay,
        );
        const hasOpening = movements.some((item) => item.type === 'OpeningBalance');
        if (!hasOpening) {
            cash.push({ accountId: cashAccount.investmentAccountId, cashMinorUnits: null });
            notes.push(
                `Cash account ${cashAccount.name} has no opening-balance event, so its balance is unavailable rather than estimated.`,
            );
            continue;
        }
        let balance = movements.reduce((sum, item) => sum + item.amount.amount, 0);
        for (const transfer of cashLedger.investmentCashTransfers.filter(
            (item) => (item.sourceCashAccountId === cashAccount.id
                || item.destinationCashAccountId === cashAccount.id)
                && item.effectiveAt.slice(0, 10) <= asOfDay
                && item.recordedAt.slice(0, 10) <= asOfDay,
        )) {
            balance += transfer.destinationCashAccountId === cashAccount.id
                ? transfer.amount.amount
                : -transfer.amount.amount;
        }
        for (const transaction of ledger.investmentTransactions.filter(
            (item) => item.cashAccountId === cashAccount.id
                && item.date <= asOfDay
                && item.recordedAt.slice(0, 10) <= asOfDay,
        )) {
            balance += transaction.cashAmount.amount;
        }
        if (balance < 0) {
            cash.push({ accountId: cashAccount.investmentAccountId, cashMinorUnits: null });
            notes.push(
                `Cash account ${cashAccount.name} has a negative computed balance (₹${balance.toFixed(2)}), so its balance is unavailable rather than reported.`,
            );
            continue;
        }
        cash.push({
            accountId: cashAccount.investmentAccountId,
            cashMinorUnits: rupeesToPaise(balance, `cash balance of ${cashAccount.name}`),
        });
    }

    // accountCashFlows, transactions, history and priorSnapshot are
    // left absent: the dashboard holds no verified per-account cash
    // flows or prior snapshots, and absent means "no history is
    // reported" rather than an invented one.
    const input = {
        currency: snapshotCurrency,
        asOf,
        members,
        institutions,
        accounts,
        instruments,
        positions,
        manualHoldings,
        cash,
        liabilities,
    };
    if (excluded.length > 0) {
        notes.push(
            'This snapshot covers only the included items listed above; excluded items are not part of any figure shown.',
        );
    }
    return { input, excluded, notes };
}

/**
 * Rupees (major units) → integer paise (minor units). A value more
 * than 1e-6 paise from a whole paise fails rather than being silently
 * rounded — the same tolerance the analytics package applies when it
 * derives money from lot prices.
 */
export function rupeesToPaise(amount, label) {
    if (typeof amount !== 'number' || !Number.isFinite(amount)) {
        throw new RangeError(`${label ?? 'Amount'} must be a finite number of rupees.`);
    }
    const paise = amount * 100;
    const rounded = Math.round(paise);
    if (Math.abs(paise - rounded) > PAISA_TOLERANCE) {
        throw new RangeError(
            `${label ?? 'Amount'} is ${String(amount)} rupees, which is not a whole number of paise within 1e-6 paise.`,
        );
    }
    return rounded;
}
