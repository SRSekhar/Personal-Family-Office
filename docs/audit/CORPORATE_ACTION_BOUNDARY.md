# Successor lots and settlement under CORP-006

The current successor-lot contract supports **no automatic conversion**. A valid merger or delisting is evidence only. Preserve its event ID, evidence ID, predecessor identity, review history and effective instant. Never reinterpret a merger as a split, symbol change or sale. Ledger projections retain predecessor lots and explicitly report the unapplied action. An available valuation remains a mark on that instrument. Absence of a price does not imply zero or settlement. Simulation refuses unsupported in-window actions. A universe exclusion can block orders without settling holdings. The membership-gap test covers exclusion and re-entry, not exchange status inference.

A future conversion requires an approved versioned contract and source evidence for predecessor and successor identity, eligible lots and dates, exact exchange terms, cash currency and payment date, fraction entitlement or cash in lieu, cost allocation and rounding, acquisition dates, tax and gain recognition, reversals and corrections. Missing information remains unresolved. No default ratios, fractional rounding, sale proceeds, tax lots or basis transfers are authorized. A correction must append evidence and preserve earlier as-of replay.

The synthetic FIFO control consumes the first lot at cost before the event. The remaining ten units retain basis 1,200, realized gain zero and no successor. A later independent mark of 66 gives value 660 and unrealized loss 540. No figure is a merger or delisting price. See InvestmentLedgerSeries.test.ts, CorporateActionCollection.test.ts, corporate-actions.test.ts and simulation.test.ts.

## Coverage matrix

| Case | Automated evidence | Boundary |
| --- | --- | --- |
| Effective date, quantity and basis | InvestmentLedgerSeries.test.ts compares daily replay before, on and after split. Two lots retain 2200 total basis at factors 2, 5 and 10. Selling the first leaves 1200. | Factor 3 on unit cost 100 fails for a sub-paise residual. No forced rounding. |
| Bonus | Same suite checks zero-cost lots relieved after paid lots. InvestmentLedgerAnalysis.test.ts rejects fractional bonus on direct and stored paths. | No inferred cash in lieu. |
| Rights | InvestmentLedgerAnalysis.test.ts checks partitioning, fractional and excessive exercise plus renunciation. | No assumed subscription. |
| Dividends | One-to-one deterministic warning tests and matching when a later credit has only one candidate. | Review both records. No silent netting. |
| History and audit | CorporateActionCollection.test.ts validates stored evidence. Series replay exercises dated transactions and mixed actions. | Evidence linkage is tested for fixtures only. No independent reconciliation of every historical event. |
| Unsupported events | #661 tests predecessor continuity for merger and delisting. | No spin-off allocation, suspension settlement or automatic conversion. Supply the approved contract above first. |
