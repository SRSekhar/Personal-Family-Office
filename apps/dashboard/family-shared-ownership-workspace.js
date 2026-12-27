/**
 * Shared ownership workspace (Mission 10 F persistence): record shared
 * assets/liabilities (basis-point shares, named residual, illiquid
 * uncertainty) and inter-family balances, persisted in browser storage
 * and carried by every workspace backup/save as the optional v16
 * `consolidatedFamilyWealthRecords` collection. The consolidated view
 * combines these with single-member manual holdings without double
 * counting (see family-shared-ownership.js). Rendering is textContent
 * only; no HTML sinks.
 */

import {
    CONSOLIDATED_FAMILY_WEALTH_STORAGE_NAMESPACE,
    consolidateFamilyNetWorth,
    parseConsolidatedFamilyWealthRecords,
    readConsolidatedFamilyWealthRecords,
    serializeConsolidatedFamilyWealthRecords,
} from './family-shared-ownership.js';
import { formatInrPaise } from './ux-toolkit.js';
import { announceWorkspaceUpdated, onWorkspaceUpdated, sharedWorkspaceSnapshot } from './workspace-snapshot.js';
import { createCollectionGuard } from './storage.js';
// Wave N1 cross-tab guard (see storage.js): baseline at
// load/render/fresh-read, refuse whole-collection saves
// over a divergence since that sync point.
const collectionGuard = createCollectionGuard(() => localStorage);

const FAMILY_REGISTRY_STORAGE_KEY = 'pfo-os.family-registry.v1';
const $ = (selector) => document.querySelector(selector);

function registry() {
    try {
        if (localStorage.getItem(FAMILY_REGISTRY_STORAGE_KEY) === null) {
            return { familyMembers: [], familyManualHoldings: [], familyLiabilities: [] };
        }
        const parsed = sharedWorkspaceSnapshot().read(FAMILY_REGISTRY_STORAGE_KEY);
        return {
            familyMembers: Array.isArray(parsed.familyMembers) ? parsed.familyMembers : [],
            familyManualHoldings: Array.isArray(parsed.familyManualHoldings) ? parsed.familyManualHoldings : [],
            familyLiabilities: Array.isArray(parsed.familyLiabilities) ? parsed.familyLiabilities : [],
        };
    } catch {
        return { familyMembers: [], familyManualHoldings: [], familyLiabilities: [] };
    }
}

function el(tag, text) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
}

function parseShares(text) {
    // "memberId:6000, otherId:4000" — basis points, exact, never guessed.
    return text.split(',').map((part) => {
        const [memberId, basisPoints] = part.split(':').map((piece) => piece.trim());
        return { memberId, basisPoints: Number(basisPoints) };
    }).filter((share) => share.memberId);
}

function rupeesToPaise(text, label) {
    const value = Number(text);
    if (!Number.isFinite(value) || value < 0 || Math.round(value * 100) !== value * 100) {
        throw new Error(`${label} must be a non-negative amount exact to the paise.`);
    }
    return Math.round(value * 100);
}

function render() {
    const output = $('#shared-ownership-output');
    const errorBox = $('#shared-ownership-error');
    if (!output) return;
    output.replaceChildren();
    errorBox.hidden = true;
    let records;
    try {
        collectionGuard.note(CONSOLIDATED_FAMILY_WEALTH_STORAGE_NAMESPACE);
        records = readConsolidatedFamilyWealthRecords(localStorage);
    } catch (error) {
        errorBox.textContent = `Saved shared-ownership records could not be validated and were left untouched: ${error.message}`;
        errorBox.hidden = false;
        return;
    }
    const { familyMembers, familyManualHoldings, familyLiabilities } = registry();
    const memberName = new Map(familyMembers.map((m) => [m.id, m.name ?? m.id]));

    const list = el('ul');
    const addItem = (text, onDelete) => {
        const item = el('li', `${text} `);
        const button = el('button', 'Remove');
        button.type = 'button';
        button.className = 'button button-small';
        button.addEventListener('click', onDelete);
        item.append(button);
        list.append(item);
    };
    const save = (next) => {
        try {
            collectionGuard.write(CONSOLIDATED_FAMILY_WEALTH_STORAGE_NAMESPACE,
                serializeConsolidatedFamilyWealthRecords(next), 'Consolidated family wealth records');
        } catch (error) {
            errorBox.textContent = error instanceof Error ? error.message : 'The record could not be saved.';
            errorBox.hidden = false;
            return;
        }
        announceWorkspaceUpdated(window, [CONSOLIDATED_FAMILY_WEALTH_STORAGE_NAMESPACE]);
    };
    for (const asset of records.sharedAssets) {
        const shares = asset.shares.map((s) => `${memberName.get(s.memberId) ?? s.memberId} ${s.basisPoints / 100}%`).join(', ');
        const uncertainty = asset.uncertainty
            ? `; illiquid uncertainty ${formatInrPaise(asset.uncertainty.lowMinorUnits)}–${formatInrPaise(asset.uncertainty.highMinorUnits)}`
            : '';
        const residual = asset.residualOwnerLabel ? `; remainder: ${asset.residualOwnerLabel}` : '';
        addItem(`Shared asset: ${asset.description} — ${formatInrPaise(asset.valueMinorUnits)} (${asset.ownershipBasis} ownership, ${asset.valuationBasis}, ${asset.valuationSource}, as of ${asset.asOf.slice(0, 10)}); ${shares}${residual}${uncertainty}`,
            () => save({ ...records, sharedAssets: records.sharedAssets.filter((a) => a.id !== asset.id) }));
    }
    for (const liability of records.sharedLiabilities) {
        const shares = liability.shares.map((s) => `${memberName.get(s.memberId) ?? s.memberId} ${s.basisPoints / 100}%`).join(', ');
        addItem(`Shared liability: ${liability.description} — ${formatInrPaise(liability.amountMinorUnits)} (${liability.valuationBasis}); ${shares}`,
            () => save({ ...records, sharedLiabilities: records.sharedLiabilities.filter((l) => l.id !== liability.id) }));
    }
    for (const balance of records.interFamilyBalances) {
        addItem(`Inter-family: ${memberName.get(balance.lenderMemberId) ?? balance.lenderMemberId} lent ${formatInrPaise(balance.amountMinorUnits)} to ${memberName.get(balance.borrowerMemberId) ?? balance.borrowerMemberId} — ${balance.description} (${balance.evidence}); excluded from consolidated family net worth`,
            () => save({ ...records, interFamilyBalances: records.interFamilyBalances.filter((b) => b.id !== balance.id) }));
    }
    if (list.childElementCount === 0) {
        output.append(el('p', 'No shared-ownership records yet. Add a shared asset, shared liability, or inter-family balance below.'));
    } else {
        output.append(list);
    }

    if (familyMembers.length === 0) {
        output.append(el('p', 'Add family members in Family setup first; consolidated net worth needs member ids.'));
        return;
    }
    try {
        const result = consolidateFamilyNetWorth({
            memberIds: familyMembers.map((m) => m.id),
            manualHoldings: familyManualHoldings,
            liabilities: familyLiabilities,
            records,
        });
        const summary = el('div');
        summary.append(el('h3', 'Consolidated family net worth (manual holdings + shared ownership)'));
        for (const member of result.members) {
            summary.append(el('p', `${memberName.get(member.memberId) ?? member.memberId}: verified ${formatInrPaise(member.netWorthVerifiedMinorUnits)}; including estimates ${formatInrPaise(member.netWorthIncludingEstimatesMinorUnits)} (inter-family receivable ${formatInrPaise(member.receivable)}, payable ${formatInrPaise(member.payable)})`));
        }
        const family = result.family;
        summary.append(el('p', `Family: verified ${formatInrPaise(family.netWorthVerifiedMinorUnits)}; including estimates ${formatInrPaise(family.netWorthIncludingEstimatesMinorUnits)}. Inter-family ${formatInrPaise(family.interFamilyExcludedMinorUnits)} excluded from consolidation (nets to zero). External co-owner shares disclosed, not counted: assets ${formatInrPaise(family.residualAssetsMinorUnits)}, liabilities ${formatInrPaise(family.residualLiabilitiesMinorUnits)}${family.residualOwnerLabels.length ? ` (${family.residualOwnerLabels.join(', ')})` : ''}.`));
        const split = family.ownershipSplit;
        summary.append(el('p', `Ownership split (assets, verified / including estimates): legal title (actual) ${formatInrPaise(split.actual.assetsVerifiedMinorUnits)} / ${formatInrPaise(split.actual.assetsVerifiedMinorUnits + split.actual.assetsEstimatedMinorUnits)}; beneficial ${formatInrPaise(split.beneficial.assetsVerifiedMinorUnits)} / ${formatInrPaise(split.beneficial.assetsVerifiedMinorUnits + split.beneficial.assetsEstimatedMinorUnits)}; basis not recorded ${formatInrPaise(split.unspecified.assetsVerifiedMinorUnits)} / ${formatInrPaise(split.unspecified.assetsVerifiedMinorUnits + split.unspecified.assetsEstimatedMinorUnits)}. Shared liabilities ${formatInrPaise(family.liabilitiesOwnershipBasisNotRecorded.verifiedMinorUnits)} verified carry no ownership basis and are not split.`));
        if (family.illiquidUncertainty) {
            summary.append(el('p', `Illiquid uncertainty (family share): ${formatInrPaise(family.illiquidUncertainty.lowMinorUnits)}–${formatInrPaise(family.illiquidUncertainty.highMinorUnits)} around recorded ${formatInrPaise(family.illiquidUncertainty.recordedMinorUnits)}.`));
        }
        const rec = result.reconciliation;
        if (rec) {
            const identityLine = (label, identity) => `${label}: assets ${formatInrPaise(identity.assetsMinorUnits)} − liabilities ${formatInrPaise(identity.liabilitiesMinorUnits)} = net worth ${formatInrPaise(identity.netWorthMinorUnits)} (identity ${identity.identityHolds ? 'holds' : 'DOES NOT HOLD'})`;
            summary.append(el('p', `Reconciliation — ${identityLine('verified', rec.verified)}; ${identityLine('including estimates', rec.includingEstimates)}. Member net worths sum to ${formatInrPaise(rec.memberSumVerifiedMinorUnits)} verified (${rec.memberSumEqualsFamily ? 'equals family total' : 'DOES NOT EQUAL family total'}).`));
            const c = rec.components;
            summary.append(el('p', `Components: manual assets ${formatInrPaise(c.manualAssetsVerifiedMinorUnits)} verified (of which manual cash ${formatInrPaise(c.cashVerifiedMinorUnits)}), shared assets ${formatInrPaise(c.sharedAssetsVerifiedMinorUnits)} verified, shared liabilities ${formatInrPaise(c.sharedLiabilitiesVerifiedMinorUnits)} verified, registry liabilities ${formatInrPaise(c.registryLiabilitiesVerifiedMinorUnits)} verified.`));
            for (const exception of rec.exceptions) {
                summary.append(el('p', `Exception: ${exception}`));
            }
            const details = document.createElement('details');
            const summaryEl = el('summary', `Drill-down records (${result.drillDown.length})`);
            details.append(summaryEl);
            const drillList = el('ul');
            for (const line of result.drillDown) {
                const allocations = line.memberAllocations
                    .map((a) => `${memberName.get(a.memberId) ?? a.memberId} ${formatInrPaise(a.amountMinorUnits)}`)
                    .join(', ');
                drillList.append(el('li', `${line.kind}: ${line.description} — total ${formatInrPaise(line.totalMinorUnits)}, family share ${formatInrPaise(line.familyShareMinorUnits)}${line.residualMinorUnits ? `, external co-owner ${formatInrPaise(line.residualMinorUnits)}` : ''}${line.illiquid ? ' (illiquid)' : ''}${allocations ? `; ${allocations}` : ''}${line.countedInFamilyNetWorth ? '' : `; not counted: ${line.exclusionReason ?? ''}`}`));
            }
            details.append(drillList);
            summary.append(details);
        }
        for (const excluded of family.excludedSharedAssets) {
            summary.append(el('p', `Excluded to avoid double counting: ${excluded.description} — ${excluded.reason}`));
        }
        output.append(summary);
    } catch (error) {
        errorBox.textContent = `Consolidated net worth unavailable: ${error.message}`;
        errorBox.hidden = false;
    }
}

function onSubmit(event) {
    event.preventDefault();
    const errorBox = $('#shared-ownership-error');
    try {
        collectionGuard.note(CONSOLIDATED_FAMILY_WEALTH_STORAGE_NAMESPACE);
        const records = readConsolidatedFamilyWealthRecords(localStorage);
        const kind = $('#shared-ownership-kind').value;
        const description = $('#shared-ownership-description').value.trim();
        const amountPaise = rupeesToPaise($('#shared-ownership-amount').value, 'Amount');
        const asOf = new Date($('#shared-ownership-as-of').value).toISOString();
        const evidence = $('#shared-ownership-evidence').value.trim();
        const id = `shared-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
        let next;
        if (kind === 'inter-family') {
            next = {
                ...records,
                interFamilyBalances: [...records.interFamilyBalances, {
                    id,
                    lenderMemberId: $('#shared-ownership-lender').value.trim(),
                    borrowerMemberId: $('#shared-ownership-borrower').value.trim(),
                    amountMinorUnits: amountPaise, description, evidence, asOf,
                }],
            };
        } else {
            const shares = parseShares($('#shared-ownership-shares').value);
            const residualOwnerLabel = $('#shared-ownership-residual').value.trim() || undefined;
            const valuationBasis = $('#shared-ownership-basis').value;
            if (kind === 'shared-asset') {
                const illiquid = $('#shared-ownership-illiquid').checked;
                const low = $('#shared-ownership-uncertainty-low').value;
                const high = $('#shared-ownership-uncertainty-high').value;
                next = {
                    ...records,
                    sharedAssets: [...records.sharedAssets, {
                        id, description,
                        assetClass: $('#shared-ownership-asset-class').value.trim() || 'Other',
                        valueMinorUnits: amountPaise,
                        ownershipBasis: $('#shared-ownership-ownership-basis')?.value === 'beneficial' ? 'beneficial' : 'actual', valuationBasis,
                        valuationSource: evidence, asOf, recordedAt: new Date().toISOString(),
                        illiquid,
                        ...(illiquid || (low && high) ? {
                            uncertainty: {
                                lowMinorUnits: rupeesToPaise(low, 'Uncertainty low'),
                                highMinorUnits: rupeesToPaise(high, 'Uncertainty high'),
                            },
                        } : {}),
                        shares,
                        ...(residualOwnerLabel ? { residualOwnerLabel } : {}),
                    }],
                };
            } else {
                next = {
                    ...records,
                    sharedLiabilities: [...records.sharedLiabilities, {
                        id, description, amountMinorUnits: amountPaise, valuationBasis,
                        valuationSource: evidence, asOf, shares,
                        ...(residualOwnerLabel ? { residualOwnerLabel } : {}),
                    }],
                };
            }
        }
        // Strict validation before anything is stored.
        parseConsolidatedFamilyWealthRecords(next);
        collectionGuard.write(CONSOLIDATED_FAMILY_WEALTH_STORAGE_NAMESPACE,
            serializeConsolidatedFamilyWealthRecords(next), 'Consolidated family wealth records');
        event.target.reset();
        announceWorkspaceUpdated(window, [CONSOLIDATED_FAMILY_WEALTH_STORAGE_NAMESPACE]);
    } catch (error) {
        errorBox.textContent = error.message;
        errorBox.hidden = false;
    }
}

if (typeof document !== 'undefined' && document.querySelector('#shared-ownership')) {
    document.querySelector('#shared-ownership-form')?.addEventListener('submit', onSubmit);
    onWorkspaceUpdated([CONSOLIDATED_FAMILY_WEALTH_STORAGE_NAMESPACE, FAMILY_REGISTRY_STORAGE_KEY], render);
    render();
}
