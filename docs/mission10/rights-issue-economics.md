# Rights issue economics — owner ruling 3A (2026-12-19)

Rights issues are applicable only with complete exercise evidence:
entitlement factor (shares per 1 held), subscription price in
integer paise, the account that exercised, exercised quantity,
payment exactly equal to exercised × subscription price in whole
paise, and allotment date. Exercised shares form a new lot at
subscription cost dated the allotment date. Renunciation proceeds
count only when quantity and proceeds are both evidenced. Lapsed
entitlement carries no invented value. Fractional entitlement and
exercised-plus-renounced beyond entitlement are refused, never
rounded. Incomplete rights evidence remains explicitly unapplied.
Merger, spin-off and delisting remain unapplied (CORP-006).

Entitlement is reconstructed from holdings at the evidenced record
date (`effectiveAt`), never from the open quantity at allotment:
shares bought after the record date create no entitlement and
shares sold after it do not reduce it. A rights action without an
evidenced record date fails closed. A split or bonus between the
record date and allotment also fails closed, because record-date
entitlement and evidenced exercised quantity would be in different
share terms and no conversion is invented without evidenced
adjusted terms.

Trade amount corrections (ruling 1C) fold into their basis trade
in both FIFO engines: the basis event is processed once at its
corrected quantity, basis price and basis date, so an excess-sale
correction restores the original lots and an excess-purchase
correction shrinks the basis lot. Correction events book no
separate lot or disposal; their cash remains a ledger cash
movement. A unit-price correction remains flag-for-review.

## Drilldown (fin-intel slice B)

Every figure drills to lots, events and evidence. The tax-lot
report carries `rightsEvents` for every applied issue — including
partial exercise, renounced-only and entirely lapsed outcomes,
which create no lot but must not vanish — with record-date
holdings, ratio, entitlement, exercised/renounced/lapsed
(reconciling to entitlement), subscription cost, evidenced
renunciation proceeds, the lot created (if any) and the evidence
id. Renunciation proceeds are a separate summary figure
(`rightsRenunciationProceedsPaise`, per currency), never netted
into gains or classified; their tax treatment is unconfirmed
until the owner confirms the rule set, whose status
(`assumption-requires-owner-confirmation` by default) is shown
with every classified figure. Proceeds evidenced with zero
renounced quantity fail closed in both engines. The canonical
ledger position carries the same events as `rightsEvents`.

Dividend income likewise drills through `dividendEvents`
(corporate-action credits with shares held and amount per share;
ledger Dividend transactions with amount only), summing exactly
to the summary, and a corporate-action credit plausibly
duplicating a ledger dividend warns naming both sources.
Disposals and unrealised lots carry unit proceeds/cost, the
long-term threshold applied, and valuation unit price, date and
source. Lot history records split quantity/unit-cost before and
after, bonus/rights entitlement basis quantity and evidence id,
and transfer counterparties; a partial-transfer lot's history
reconciles to its own quantity and drills to acquisition and
corporate-action adjustments through `parentLotId`. Record-date
convention: the entitlement snapshot is taken after same-day
transactions and corporate actions, so shares bought on the
record date count and shares sold on it do not; a transfer out
between record date and allotment does not move the entitlement
from the evidenced account.
