# ADR-0005: Terminal valuation methodology labelling and cash disclosure (ruling 1A)

- **Status:** Accepted — owner ruling 1A, implemented in `@pfo/backtesting` and the dashboard report surfaces.
- **Decision date:** 2026-12-21
- **Scope:** Backtesting terminal (final) valuation, paper-portfolio as-of valuation, and every surface that renders either figure. No change to how any value is computed.

## Context

The simulator's final portfolio value (`SimulationMetrics.finalPortfolioValueMinorUnits`) is computed after all pending fills settle as settled cash plus holdings, where each holding is valued at the latest visible close in the final decision view, or — when no bar is visible for that holding — at its latest fill price. The paper portfolio's as-of portfolio value is computed the same way (cash plus positions at the latest visible close, or the latest fill price flagged `valuedAtFillPrice`).

That total is therefore a **hybrid, cash-adjusted valuation**: part of it is cash, and part may rest on a fill price rather than a visible close. Presented bare as "final portfolio value", it can be misread as a verified market price or a single market quotation, and the size of the cash component — often most of the total — is invisible unless the reader already knows to look for a separate cash field. Total return, XIRR and CAGR are computed from this terminal value, so they inherit its methodology.

## Decision

1. **Label the methodology everywhere the value appears.** The methodology identifier is `hybrid-cash-plus-holdings-latest-visible-close-or-latest-fill-price`, defined once in `packages/backtesting/src/terminal-valuation.ts` (`HYBRID_VALUATION_METHODOLOGY` / `TERMINAL_VALUATION_METHODOLOGY`) and mirrored, with a cross-reference comment, in the dashboard report modules that cannot import the TypeScript package.
2. **Carry a cash vs holdings breakdown in the result types.** `SimulationMetrics` gains `finalHoldingsValueMinorUnits` and `terminalValuation` (methodology, disclosure, total, cash component, holdings component, cash/holdings shares, the instruments valued at the latest visible close, the instruments valued at the latest fill price, and `isVerifiedMarketPrice: false`). `RunMetrics` and walk-forward window metrics carry the same breakdown through. `PaperPortfolioSnapshot`/`PaperPortfolioReport` gain `holdingsValueMinorUnits` and `valuationBreakdown` in the same shape.
3. **Never imply the cash-adjusted total is a verified market price.** The disclosure states this verbatim, `isVerifiedMarketPrice` is the literal type `false`, and validators (`validateCashAdjustedValuationBreakdown`, the paper-report validator, the run-record validator, and the dashboard report validators) reject a breakdown that relabels the methodology, alters the disclosure, claims `isVerifiedMarketPrice: true`, or does not reconcile cash + holdings = total in integer paise. Rendering surfaces label the figure "hybrid cash-adjusted, not a verified market price" and show the cash and holdings components separately.
4. **No computation change, no invented prices.** The terminal value, cash accounting, and every derived metric are numerically unchanged. A holding with no visible bar and no fill price still fails the run closed; no stale or later price is substituted.
5. **Legacy records stay verifiable and still render labelled.** Stored run records and paper reports produced before this ruling may lack the breakdown. Validators accept its absence (following the existing attribution-fields precedent in `run-storage.ts`), and renderers derive the breakdown arithmetically from the recorded cash/total/position figures — inventing no price — with `holdingsBasisRecorded: false` where the per-holding basis was not recorded. A breakdown that is present must reconcile exactly.

## Consequences

- Consumers can always see how much of a terminal/as-of value is cash, how much is holdings, and which holdings rest on a fill price instead of a visible close.
- New run records and paper snapshots include the breakdown in their content-addressed payloads; their digests therefore differ from pre-ruling records of the same run, which remain valid under their own digests.
- Any future valuation methodology (for example a verified closing-price-only terminal value) must be a new, explicitly labelled methodology; it must not reuse this identifier or silently change what the hybrid total means.
