# PFO paused docs — Slice B: OD-05 / OD-06 decision cards

Status: **decision cards only. No code change, no ruling assumed.** Development
remains paused; these cards exist so the owner can rule in shorthand when work
resumes. OD numbering follows `workspace/audit01/remediation-programme.md` §5
(and `workspace/parallel-mission/pfo-next-30-day-roadmap.md` §7, which adopts
it). Note: `workspace/audit01/future-roadmap.md` reuses "OD-05/OD-06" for
retention/access-model — that is a numbering collision in the audit corpus,
not these decisions. Here OD-05 = terminal timing, OD-06 = pending-sell
buying power (the paper slice of the wider OD-06; see scope note on that card).

Evidence base (read-only):

- `workspace/audit01/findings/C05-quant.md` — A01-C05-02 (P1, repro),
  A01-C05-12 (P2, static).
- `workspace/audit01/findings/V2-verify-portfolio-quant.md` — A01-C05-02
  independently confirmed, P1 stands.
- `workspace/audit01/remediation-programme.md` — OD register, WP-09, WP-12.
- `workspace/sprint1-takeover-handoff.md` (2026-12-29) — Sprint 1 merged
  #637 quant → `8ec2f596` ("C05-02 policy isolated, disclosure only, stays
  open") and #640 pending → `0a2a99f8`; residuals explicitly left for owner
  policy: "A01-C05-02 owner policy decision (terminal timing) — disclosure
  merged, distortion not cured" and "#640 residual: pending sells credit
  availableCash (flagged, policy unchanged)".
- Local tree `~/workspace/PFO-Muse-Sprint1` @ `499b65e4` (pre-Sprint-1 base,
  read-only) — `packages/backtesting/src/simulation.ts`,
  `terminal-valuation.ts`, `paper-risk.ts`, and their tests. Line references
  below are to that tree; the audit cited the same code at
  `simulation.ts:1912/1943` and `paper-risk.ts:823`.

---

## Card OD-05 — Terminal timing for post-last-decision fills (A01-C05-02, P1)

### Question for the owner

When an order decided at the **last** decision fills in a later session
(next-open execution), at what instant — and with what prices — is the run's
terminal value measured for total return / XIRR / CAGR / walk-forward ranking?

### Existing behaviour

1. After the last decision, **all pending fills settle** regardless of how far
   past the window they land (`simulation.ts`: `settleDueFills('9999-…')`,
   comment "Fills still pending after the last decision settle now … before
   metrics are computed").
2. Holdings after those fills are then valued at the **last decision view's
   latest visible close** (`valueHoldings(lastView, …)`), falling back to
   latest fill price only when no bar is visible for that holding.
3. XIRR dates the terminal proceeds at the **last decision time**
   (`calculateXirr` with `date: new Date(lastDecisionAt)`); CAGR likewise
   ends at `lastDecisionAt`. Total return uses the same hybrid terminal value.
4. Ruling 1A labelling is present and thorough: methodology string
   `hybrid-cash-plus-holdings-latest-visible-close-or-latest-fill-price`,
   cash/holdings breakdown, `isVerifiedMarketPrice: false`, limitations text
   stating return/XIRR/CAGR inherit the hybrid methodology
   (`terminal-valuation.ts`, `simulation.ts` limitations).
5. Sprint 1 #637 added terminal-timing flagging/disclosure only; per the
   takeover handoff the distortion is **not cured** and the policy decision
   was deliberately isolated for the owner.

So the terminal number mixes two instants: cash/holdings **after** a
post-window fill, priced **before** it. Disclosure cures mislabelling, not
the distortion (V2 verification).

### Impact (demonstrated)

Audit repro, independently re-verified (V2): capital ₹100,000; buy 10 at the
final decision (last visible close ₹100), fills next open at ₹200.

- Reported: final value ₹99,000 (9,900,000 paise), `totalReturn −1%`,
  `xirr −0.780`, `cagr −0.781`. No-gap control (fill ₹100): return 0,
  XIRR ≈ 0.
- The entire −1% / −78% annualised is the valuation-instant mismatch — the
  ₹1,000 gap between fill price and stale close — not a market loss. A
  gap-**down** fill flatters return symmetrically.
- Consumers of the distorted figure: total return, XIRR, CAGR, win-rate /
  trade statistics, and walk-forward aggregates, ranking and stability
  (C05-02; C05-05 notes in-sample fills spilling into out-of-sample consume
  the same mechanism at fold boundaries).
- Practical consequence: two strategies identical except for a final-decision
  order can rank far apart on a phantom gap; short windows annualise the
  phantom most violently. This is a strategy-comparison correctness defect,
  not a cosmetic one. Paper inherits the simulator via replay, so paper
  terminal/as-of values share the shape.

### Options

**A. Exclude post-last-decision fills from terminal metrics, with labelling**
(audit default). Terminal value = cash + holdings **as of the last decision
instant**, valued at that view's visible closes. Orders still pending at the
terminal instant are disclosed as pending-at-terminal (instrument, side,
quantity, decision time) and remain in the audit trail; if they later settle
in the replay they are reported as post-terminal settlements, excluded from
return/XIRR/CAGR/win-rate and walk-forward aggregates. XIRR/CAGR end date =
last decision time (unchanged, now consistent with the value's instant).

- Pros: one valuation instant; no price from outside the window is consumed;
  consistent with the OOS-embargo ruling 2A (fills that cannot complete
  within the testing window are rejected there — same principle at run end);
  no new data requirement; walk-forward fold ends become clean.
- Cons: terminal holdings/cash no longer show the "eventual" settled state —
  a final-decision buy is invisible in headline metrics (visible in the
  pending disclosure). Users expecting end-state holdings need the
  post-terminal settlement report.

**B. Extend the valuation instant to the last fill session.** Settle pending
fills, then value holdings at the fill session's close (or the latest session
in which any terminal fill landed), and date XIRR/CAGR at that instant.

- Pros: economically complete end state; real post-fill market move is
  captured; single instant.
- Cons: consumes bars **outside** the configured window — needs dataset
  coverage beyond `endAt`, fails or degrades when the fill-session close is
  missing/unlicensed, changes the effective window per run (runs stop being
  comparable over a fixed window), and conflicts with embargo logic at
  walk-forward boundaries (IS terminal would read OOS closes — exactly
  C05-05). Highest implementation and data-licensing surface.

**C. Value post-decision fills at their fill price** (pre-existing holdings
still at last visible close). Kills the phantom gap: the repro returns ≈ 0
less costs.

- Pros: small change; end-state holdings retained; no out-of-window bars
  beyond the fill itself (already consumed today).
- Cons: still mixes instants per holding (new shares at fill-session open,
  old shares at last-decision close); terminal value is neither as-of the
  decision nor as-of the fill; XIRR dating remains ambiguous; a holding
  bought and already held blends two bases. It removes the phantom but keeps
  a hybrid that is hard to explain or compare — ruling 1A labelling would
  need yet another methodology variant.

**D. Keep current behaviour, disclosure only** (status quo after #637).

- Pros: zero change; stored runs stay comparable with new runs.
- Cons: P1 stands — disclosed-but-wrong returns keep feeding ranking. V2
  explicitly rejected disclosure as a cure. Not recommended as a permanent
  ruling; acceptable only as "deferred, runs labelled" (see safe default).

### Recommendation

**Option A — exclude + label**, matching the audit/remediation default
("Exclude + label; never mix instants") and ruling 2A's embargo principle.
It is the only option that makes value, prices and XIRR/CAGR dates all refer
to one instant inside the configured window, without new data requirements.
Pair it with a post-terminal settlement disclosure so end-state information
is not lost, just kept out of headline metrics. If the owner instead wants
headline metrics to reflect the eventual settled portfolio, that is option B
and should be ruled knowingly, with its window/comparability cost — not
reached by drifting from C.

### Consequences if A is ruled

- Run results change for any run with fills pending at the last decision:
  new methodology label/version, new run IDs/digests; **stored runs are
  immutable** — never repaired or re-valued, labelled with the prior
  methodology (WP-09 migration rule). Old-vs-new comparisons must surface
  the methodology difference.
- Walk-forward: fold terminal metrics stop consuming next-fold fills;
  ranking/stability inputs change accordingly (coordinate with C05-05
  embargo work in WP-10 so IS/OOS boundaries use one rule).
- Paper: terminal/as-of reporting aligns to the same instant rule via
  replay; pending-at-terminal orders disclosed, not silently settled into
  the headline value.
- Ruling 1A is narrowed, not repealed: cash/holdings breakdown and
  `isVerifiedMarketPrice: false` stay; the methodology string changes
  because the hybrid it named no longer describes the terminal value.
- No effect on fills, costs, cash accounting during the window, licensing
  gates, or household ledger (simulation/paper only; no live trading
  implication).

### Tests required before this can be called done

1. Audit gap repro as a regression test: buy 10 at final decision, close
   ₹100, next open ₹200 → total return 0 (less configured costs only),
   XIRR ≈ 0, no −78% annualised phantom; gap-down mirror (fill ₹50) also
   ≈ 0, not flattered.
2. No-gap control unchanged; run with no pending terminal fills bit-identical
   metrics to today (except methodology label).
3. Pending-at-terminal disclosure: order named with side/quantity/decision
   time; post-terminal settlement reported separately and excluded from
   return/XIRR/CAGR/win-rate.
4. Partial terminal fill and terminal sell (proceeds after last decision)
   excluded symmetrically — a final-decision sell must not book post-window
   proceeds into terminal cash for metrics.
5. Walk-forward fold-boundary case: last IS decision fill landing in OOS
   does not enter IS terminal metrics (with WP-10 embargo).
6. Stored-run immutability: pre-change run read back unchanged, prior
   methodology label intact; new run gets new ID/digest.
7. Existing ruling-1A tests (`simulation.test.ts` "ruling 1A" suite) updated
   to the new methodology label/breakdown, not weakened.

### Safe default if deferred

Do not implement B/C by drift. Until ruled: behaviour stays as merged in
#637 (disclosure/flagging only), terminal-timing-affected runs remain
labelled as such, and no ranking/comparison surface should present
affected returns as clean. If implementation must proceed without a ruling,
use **A** (audit default) — it is the fail-closed choice: it never consumes
out-of-window prices and never mixes instants.

Owner shorthand: `OD-05 A` (exclude+label, recommended) / `B` (extend
window) / `C` (fill-price) / `defer`.

---

## Card OD-06 — Pending-sell proceeds as paper buying power (A01-C05-12, P2)

Scope note: audit OD-06 bundles three sub-decisions — volume-cap buy/sell
netting (C05-01, WP-09), paper pending-sell haircut (C05-12, WP-12), and
default-on paper risk limits (C05-12, WP-12). This card decides only the
**pending-sell cash / buying-power** slice, per the slice-B brief. The other
two remain open under OD-06 and are flagged at the end; ruling this card
does not rule them.

### Question for the owner

In paper trading, may an **unsettled** sell order's expected proceeds fund a
new buy — i.e. does buying power include money the account does not yet
have, at a price that has not yet happened?

### Existing behaviour

`paper-risk.ts` (buy branch of the pre-trade risk check):

```
availableCash = cash + pendingSellValue − pendingBuyValue   // reference prices
reject buy only if orderValue > availableCash
```

- Pending sells are credited at **full reference-price value**
  (`quantity × referencePriceMinorUnits`); pending buys are debited the
  same way. Audit repro: cash ₹0, open sell ₹10,000 → new buy ₹10,000
  allowed.
- The breach message discloses the formula and that "the fill price may
  differ, so this is a pre-trade guard, not a fill guarantee" — partial
  disclosure, per C05-12.
- If any open order is **unpriced** (`referencePriceMinorUnits === null`),
  the insufficient-cash check is **skipped entirely** (`pendingUnpriced`
  suppresses the breach) — the guard fails open, not closed.
- Sprint 1 #640 ("Retain settled exposure while paper sells are pending")
  merged, but per the takeover handoff the residual stands: "pending sells
  credit availableCash (flagged, policy unchanged)". #640 fixed exposure
  retention, not buying power.
- Adjacent, same finding: the exposure projection clamps per-instrument
  value at zero **per order**, so an oversell at a high reference price can
  erase value a later buy re-adds cheaply — reference-price projection can
  be gamed by stale prices. And no risk limits are configured by default
  (dashboard create takes optional `riskLimits`); auto-pause is opt-in.
  Those are the other OD-06/WP-12 slices, but they interact: buying-power
  policy only binds when the risk layer is actually engaged.

### Impact

- If the pending sell partial-fills or rejects (volume cap, membership,
  corporate action, kill switch/pause), the buy it funded settles against
  cash that never arrived; settlement order then decides whether the buy
  partial-fills or drives the paper account into a state the risk layer
  claimed to prevent. Exposure/cash guards are **advisory, not binding**
  (C05-12).
- Reference prices are decision-time prices, not fill prices: a sell
  referenced at ₹100 that fills at ₹80 funds a buy sized for ₹100 of
  proceeds. The shortfall is silent until settlement.
- Strategy behaviour is flattered: rotation strategies (sell A, buy B same
  decision) appear fully funded in paper in a way a real cash account —
  where proceeds settle T+1 and buying power depends on broker policy —
  may not permit. Paper results overstate what the same strategy could do
  live, which is the opposite of paper trading's purpose. (No live-trading
  implication today: broker/live remains owner-gated off; this is about
  paper fidelity.)
- The unpriced-order fail-open means the one case where buying power is
  least knowable is the case with no cash check at all.

### Options

**A. Exclude pending-sell proceeds from buying power** (audit default).
`availableCash = cash − pendingBuyValue` (pending buys still reserved
against cash). Pending sells are reported separately as contingent proceeds
(amount at reference price, clearly labelled unsettled), never as available
cash. A rotation buy must wait for the sell to settle, or be sized to
settled cash.

- Pros: buying power is money actually held; risk guard becomes binding;
  simple to explain ("paper cash means cash"); matches remediation default
  "exclude pending proceeds"; fail-closed.
- Cons: same-decision rotation is constrained — strategies that sell to fund
  buys need an extra decision cycle or a cash buffer, so paper turnover
  drops versus today. That is a fidelity feature if the target live account
  is a delivery/cash account, a fidelity loss if the owner intends to model
  a broker that grants intraday sell-proceeds credit — which is precisely
  the owner's call.

**B. Haircut pending-sell proceeds** (e.g. credit 50–80% of reference value,
owner picks the factor, recorded in paper config and result provenance).

- Pros: rotation still possible; buffer absorbs partial fills / adverse
  fill gaps up to the haircut.
- Cons: the factor is an invented parameter with no market basis; still
  advisory beyond the haircut; every paper result carries an assumption
  that must be disclosed and versioned. Audit lists haircut as acceptable
  ("haircut/exclude … or sequence-guarantee") but defaults to exclude.

**C. Sequence-guarantee**: credit pending proceeds only when settlement
order guarantees the sell settles strictly before the buy **and** the sell's
fill is guaranteed (e.g. volume/membership already validated for its fill
session) — otherwise exclude.

- Pros: economically precise where the guarantee truly holds.
- Cons: the guarantee is hard to actually provide in this simulator —
  volume caps, corporate actions and kill-switch/pause can still intervene
  between placement and fill; a "guarantee" that can be voided by a control
  action is option A with extra complexity and a false sense of bindingness.
  Only viable if implementation can prove the sell cannot partial-fill or
  reject after crediting.

**D. Keep full credit at reference price** (status quo).

- Pros: zero change; maximum rotation freedom in paper.
- Cons: guard stays advisory; cash-0-funded buys remain possible on
  unsettled, unpriced-at-fill proceeds; C05-12 stays open. Defensible only
  if the owner explicitly wants paper to model a broker granting full
  sell-proceeds buying power — and then it should be a labelled config
  choice, not the silent default.

Independently of A–D, the **unpriced-order fail-open should close**: if any
open order lacks a reference price, buying power is unknown and the buy
should be rejected (or checked against settled cash only, ignoring all
pending orders) with a named breach — never skipped. This is a correctness
fix, not a policy choice; it is listed here so it rides with whichever
option is ruled.

### Recommendation

**Option A — exclude pending-sell proceeds**, with pending sells disclosed
as contingent (not available) and the unpriced-order check made fail-closed.
It matches the audit/WP-12 default, makes the cash guard binding, and keeps
paper honest for a household cash-account context. If the owner wants to
model broker sell-proceeds credit, rule B with an explicit haircut factor
(or D as a labelled opt-in config) — but as a recorded assumption in paper
config/provenance, never as the unlabelled default.

### Consequences if A is ruled

- Some currently-accepted paper buys will be rejected `insufficient-cash`
  until the funding sell settles; existing paper accounts replayed under
  the new rule may diverge from their recorded history — replay/restore
  must either pin the policy version the account was created under or
  refuse-and-disclose divergence (coordinate with WP-12 digest pinning;
  never silently rewrite paper history).
- Risk assessment/reporting gains a contingent-proceeds figure distinct
  from available cash; UI/API consumers of `pendingSellValueMinorUnits`
  keep the number but lose the implication that it is spendable.
- Strategy/rotation paper results change (lower turnover, possible extra
  decision cycle); comparisons across the policy change must surface the
  policy version.
- No effect on settled-cash accounting, sell-side checks
  (`sell-exceeds-holdings` already nets open buys/sells by quantity), or
  any live/household money — paper only.

### Tests required before this can be called done

1. Audit repro as regression: cash ₹0, open sell ₹10,000 at reference →
   buy ₹10,000 rejected `insufficient-cash`; breach detail shows cash,
   pending buys reserved, pending sells excluded/contingent.
2. Settled-cash buy still allowed; pending **buy** reservation still
   reduces buying power (cash ₹10,000, pending buy ₹6,000 → buy ₹5,000
   rejected, ₹4,000 allowed).
3. Rotation sequence: sell settles → proceeds in cash → same buy then
   allowed. Partial sell fill credits only settled proceeds.
4. Unpriced open order: buy check fails closed with named breach (or
   settled-cash-only check), never silently skipped.
5. Reference-price gaming case from C05-12 (oversell at high reference
   erasing projected value) covered if the projection fix rides along;
   otherwise explicitly deferred with the finding left open.
6. Replay/restore: account created under old policy replays under pinned
   policy version or refuses with disclosure — no silent divergence.
7. Existing `paper-risk.test.ts` expectations updated to the ruled policy,
   not weakened; assessment still reports pending buy/sell values.

### Safe default if deferred

Until ruled: behaviour stays as merged (#640 residual flagged, policy
unchanged), and paper results funded by pending sells should be treated as
advisory-guard results, not binding-risk results. If implementation must
proceed without a ruling, use **A** (audit default: "exclude pending
proceeds") plus the unpriced fail-closed fix — the combination that never
spends money the account does not hold.

### Still open under OD-06 (not decided by this card)

- Volume-cap buy/sell netting vs gross cap (C05-01/WP-09; audit default:
  gross cap). #637 shared session volume across fills; netting policy
  remains the owner's.
- Default-on paper risk limits at the dashboard boundary, auto-pause
  default, IST trading-day boundary for daily-loss (C05-12/WP-12).

Owner shorthand: `OD-06 A` (exclude, recommended) / `B <factor>%`
(haircut) / `C` (sequence-guarantee) / `D` (full credit, labelled opt-in) /
`defer`.

---

## Combined ask

Two independent rulings; either can be deferred without blocking the other,
and neither blocks unrelated work (remediation-programme §5: decisions block
only their WP slice — OD-05 → WP-09 terminal slice, OD-06 paper slice →
WP-12).

- `OD-05 A` + `OD-06 A` = audit defaults on both; implementation can proceed
  on resume without further policy questions on these slices.
- Any other combination is workable; B/C/D on either card should be ruled
  knowingly for the reasons stated, and recorded as a versioned policy in
  run/paper provenance so old and new results are never silently compared.
