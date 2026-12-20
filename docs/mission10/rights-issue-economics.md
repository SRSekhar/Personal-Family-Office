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
