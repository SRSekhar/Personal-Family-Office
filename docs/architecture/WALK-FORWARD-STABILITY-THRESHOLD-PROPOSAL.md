# Proposal — Walk-forward stability threshold for parameter-set comparison

- **Status:** Proposed — **NOT approved**. This document is a proposal for the
  owner to decide on. Nothing in it authorizes a threshold, a pass/fail
  verdict, a parameter selection, or any change to how walk-forward results
  are computed.
- **Date:** 2026-11-30
- **Workstream:** 24h mission cycle 5, market data / AI (local only —
  coordinator integrates)
- **Branch:** `mission/cycle5-marketdata`, base main `adeaffbc`
- **Related:** `packages/backtesting/src/walk-forward.ts`
  (`runWalkForwardEvaluation()`, evaluation version `walk-forward-v1`),
  `packages/backtesting/src/walk-forward-ranking.ts`
  (`rankWalkForwardParameterSets()`, descriptive ranking groundwork),
  `packages/backtesting/tests/walk-forward.test.ts` (synthetic fixtures only),
  `docs/architecture/IPM-08-BACKTESTING-ACCEPTANCE.md` §L (WF-001–WF-016).
- **Scope:** walk-forward / out-of-sample evaluation of caller-supplied
  candidate parameter sets in `@pfo/backtesting` only. No provider, broker,
  live trading, household-ledger, dashboard or optimiser change is proposed.

## 1. Current state (verified, 2026-11-30)

These are facts about the code at `adeaffbc`, not proposals:

1. **No stability threshold is defined.** `runWalkForwardEvaluation()`
   reports descriptive dispersion only — arithmetic mean, population standard
   deviation (divisor N), minimum, maximum and range — of total return,
   maximum drawdown and XIRR, per window kind and, across candidate parameter
   sets, of the per-set out-of-sample means. A dispersion number is not a
   pass/fail verdict, and no threshold is invented to turn it into one
   (`walk-forward.ts` module docstring; acceptance §L).
2. **No parameter set is selected, ranked or recommended by the evaluation.**
   The evaluation evaluates caller-supplied sets side by side and reports
   them; choosing a set is an explicit owner decision. Cycle 5 adds the
   groundwork only: `rankWalkForwardParameterSets()` is a pure, deterministic
   ordering of already-computed per-kind aggregates by a metric and a
   direction the caller supplies explicitly (no default metric, no default
   direction), with unavailable metrics reported as unranked with reasons.
   The ranking is descriptive — it selects, recommends or endorses no
   parameter set — and `runWalkForwardEvaluation()` attaches it only when the
   caller requests it (`ranking` input); without that request the result is
   byte-identical to before. A ranking is not a stability verdict.
3. **The only metrics a threshold could be built on today are the three the
   simulator returns:** total return, maximum drawdown and XIRR. No other
   metric (Sharpe, Sortino, volatility, turnover, benchmark alpha) is
   available per walk-forward window; the benchmark/risk metrics in
   `benchmark-metrics.ts` are per-run, not per-window, and are not forwarded
   into walk-forward aggregates. A threshold on any other metric would first
   need that metric added to the walk-forward output under its own reviewed
   contract.
4. **No walk-forward evaluation has ever run on real data.** There is no
   provider integration, no real market data has been imported, and the only
   evaluations in the repository are the synthetic fixtures in
   `packages/backtesting/tests/walk-forward.test.ts`. The evidence base for
   any numeric threshold value is therefore **zero real evaluations**. Every
   number in §4 below comes from those synthetic fixtures and is labelled
   as such; no number in this document is evidence for a threshold value.
5. **Aggregate means are arithmetic means of per-window metrics, never
   compounded returns.** Each window restarts from the base initial capital,
   so no cash, holding or decision state carries between windows.
   Population standard deviation is divided by N, not N−1.
6. **Threshold semantics are undecided.** Nothing in the code says what a
   breached threshold would do — flag a set for owner review, exclude it from
   a ranking, reject an evaluation — and no breach behaviour is implemented.

## 2. What a threshold would decide

A stability threshold, if adopted, would answer exactly one question per
candidate parameter set: **is this set's out-of-sample behaviour stable
enough to be shown to the owner without a warning?** The proposed semantics
are flag-only: a set that breaches the threshold is reported with the breach
and its figures, and is never auto-selected, auto-rejected, or removed from
any result. The owner still makes every selection decision, now with the
breach disclosed. Any stronger semantics (automatic exclusion, automatic
rejection of an evaluation) is a separate owner decision and is NOT proposed
here.

A threshold is a pair: **(a)** a metric computed from already-existing
walk-forward aggregates, and **(b)** a numeric comparison against a value
the owner sets. Part (a) can be proposed now, from the code. Part (b) cannot
be evidenced now: with zero real evaluations, any numeric value would be
invented. §3 proposes the forms; §5 records the numeric value as an open
owner decision with the evidence bar that must be met first.

## 3. Candidate threshold forms

Each form is defined only in terms of aggregates `runWalkForwardEvaluation()`
already computes. "OOS" means out-of-sample windows; "IS" means in-sample
windows. No form is recommended over the others; the choice between them is
decision D1.

### T-1 — Out-of-sample mean total return floor

- **Definition:** flag a set when its OOS mean total return is below a
  floor F, i.e. `aggregate(kind='out-of-sample').totalReturn.mean < F`.
- **What it flags:** sets whose average out-of-sample window lost money (if
  F is 0) or under-earned (if F is higher). It says nothing about
  consistency: a set at +10% in one window and −9% in another passes the
  same floor as a set at +0.5% in both.
- **Failure mode:** with few OOS windows the mean is noisy — the current
  fixture has 2 OOS windows, so one window dominates the mean. A floor
  cannot distinguish a stable set from a lucky one.
- **Numeric value:** not proposed. Any F (including 0) is an owner decision
  (D2). A floor of 0 has no special standing: total return here is a
  per-window arithmetic mean over synthetic windows, not a portfolio return.

### T-2 — Out-of-sample total-return dispersion cap

- **Definition:** flag a set when the population standard deviation of its
  OOS total returns exceeds a cap C, i.e.
  `aggregate(kind='out-of-sample').totalReturn.standardDeviation > C`.
  A relative variant divides by the absolute OOS mean
  (`standardDeviation / |mean|`); it is undefined when the mean is 0 and
  explodes when the mean is near 0, so the absolute form is the proposed
  default shape and the relative form is listed only as an alternative the
  owner would have to justify.
- **What it flags:** sets whose out-of-sample windows disagree with each
  other — the direct stability question. It says nothing about the level:
  a set at −5% in every window has zero dispersion and passes.
- **Failure mode:** dispersion is undefined with fewer than two available
  OOS values (the summary reports `standardDeviation: null` with a reason);
  such a set cannot be judged by this form at all and must be reported as
  unjudgeable, never treated as passing. With exactly two OOS windows the
  standard deviation is determined by a single difference and is fragile.
- **Numeric value:** not proposed. Any C is an owner decision (D2).

### T-3 — Out-of-sample mean maximum-drawdown cap

- **Definition:** flag a set when its OOS mean maximum drawdown is worse
  (more negative) than a cap D, i.e.
  `aggregate(kind='out-of-sample').maxDrawdown.mean < D` (D negative, e.g.
  a cap stated as "mean drawdown worse than −x%").
- **What it flags:** sets whose out-of-sample windows typically fell far
  from their peaks — a risk-flavoured stability question rather than a
  return-flavoured one.
- **Failure mode:** maximum drawdown here is per-window (each window
  restarts from base capital), so the mean of per-window drawdowns is not
  the drawdown of any portfolio held across the windows. A cap on it must
  not be read as a portfolio-level drawdown limit.
- **Numeric value:** not proposed. Any D is an owner decision (D2).

### T-4 — Cross-set dispersion of out-of-sample means

- **Definition:** flag the _comparison_ (not a set) when the population
  standard deviation of the per-set OOS mean total returns exceeds a cap K,
  i.e. `parameterStability.outOfSampleMeanTotalReturn.standardDeviation > K`.
  This is the dispersion the evaluation already reports across candidate
  sets; it needs at least two parameter sets, otherwise the summary is
  `null` with a reason.
- **What it flags:** evaluations in which the candidate sets disagree
  strongly out of sample — i.e. the choice of set matters a lot, so any
  selection from this evaluation deserves extra scrutiny. It judges the
  evaluation, not any one set, and cannot be attached to a single set's
  ranking.
- **Failure mode:** with two sets the dispersion is half their difference;
  it says nothing about whether either set is good, only that they differ.
- **Numeric value:** not proposed. Any K is an owner decision (D2).

### What is deliberately not a candidate form

- A threshold on in-sample dispersion alone: in-sample results are not
  evidence of out-of-sample performance (stated in the evaluation
  limitations), so an in-sample-only threshold would certify the wrong
  thing. In-sample figures may be reported alongside a breach for context,
  but they do not define one.
- A threshold on XIRR dispersion: XIRR is available per window, but the
  fixture evidence (§4) contains no XIRR values at all, so no worked
  example can be given and no failure mode can be illustrated from existing
  runs. XIRR may be added as a form later, once real evaluations report it.
- A composite score (e.g. return minus a multiple of dispersion): no
  weighting is evidenced anywhere, and a composite would hide which leg
  breached. Each leg must be reported separately.

## 4. Worked example on the synthetic fixtures (illustrative only)

The numbers below are computed by the existing synthetic fixtures in
`packages/backtesting/tests/walk-forward.test.ts` (tests 3–4) and are
**not real evaluations**. They show what each candidate form would compute,
not what any threshold should be. Three windows (1 in-sample, 2
out-of-sample), two candidate parameter sets ("params-a", "params-b"):

| Figure (synthetic)             | params-a | params-b                               |
| ------------------------------ | -------- | -------------------------------------- |
| OOS window total returns       | +3%, −2% | +2%, +1%                               |
| OOS mean total return          | +0.5%    | +1.5%                                  |
| OOS total-return population SD | 2.5%     | 0.5%                                   |
| OOS mean max drawdown          | ≈ −1.49% | not reported in the fixture assertions |
| OOS max-drawdown population SD | ≈ 1.49%  | not reported in the fixture assertions |

Cross-set dispersion of the OOS mean total returns (both sets): mean +1%,
population SD 0.5%, min +0.5%, max +1.5%, range 1%.

Reading the forms against these fixtures (illustrative only — no threshold
value exists, so nothing passes or fails):

- **T-1** would compare +0.5% (a) and +1.5% (b) against a floor F.
  The two sets differ by 1 percentage point on a two-window mean.
- **T-2** would compare 2.5% (a) against 0.5% (b): set a's OOS windows
  disagree five times as much as set b's, on the same two windows.
- **T-3** would compare ≈ −1.49% (a) against an unreported value (b):
  the fixture does not evidence set b's drawdown, so T-3 cannot be worked
  for both sets from existing runs.
- **T-4** would compare the cross-set SD of 0.5% against a cap K: the
  sets' OOS means differ by 1 percentage point in total.

None of these readings supports a numeric value: two windows and two
synthetic sets cannot calibrate a threshold for real data. The example
exists only to show that the forms are computable from existing aggregates.

## 5. Open decisions for the owner

| ID  | Decision                                                                                                                                                                                                                                                                                                                                                        | Status                                                                      |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| D1  | Which candidate form(s) from §3, if any, become the threshold? More than one form may be adopted, but each is then reported and breached independently — never combined into one score.                                                                                                                                                                         | Open — owner decision. No form is recommended here.                         |
| D2  | The numeric value(s): floor F (T-1), dispersion cap C (T-2), drawdown cap D (T-3), cross-set cap K (T-4). No value is proposed in this document. A value may only be set after the evidence bar in D3 is met; until then the field stays empty and no threshold is enforced.                                                                                    | Open — owner decision. No default.                                          |
| D3  | Evidence bar before any numeric value is adopted: how many real walk-forward evaluations, over how many real OOS windows and candidate sets, must exist before a value is calibrated? (No number is proposed here; the count itself is the owner's call.) A value calibrated on the §4 synthetic fixtures would be fabricated evidence and must not be adopted. | Open — owner decision.                                                      |
| D4  | Breach semantics: flag-only as proposed in §2, or something stronger? Stronger semantics (exclusion from a ranking, rejection of an evaluation) need a separate proposal.                                                                                                                                                                                       | Open — owner decision. Flag-only proposed; stronger semantics not proposed. |
| D5  | Minimum data for a verdict: how many available OOS values must a set have before a threshold form may judge it at all (2 is the code minimum for a standard deviation; a higher minimum is the owner's call)? A set below the minimum is reported unjudgeable with its reason, never treated as passing.                                                        | Open — owner decision.                                                      |
| D6  | Where a breach is recorded: as a finding on the evaluation result, in the ranking output, or both? The ranking helper currently reports unavailability, not breaches; a threshold implementation must state where its verdicts live and must not silently change existing result shapes.                                                                        | Open — owner decision.                                                      |
| D7  | Review cadence: once adopted, when is a threshold value re-examined (after N further real evaluations, on a schedule, or never without an explicit decision)?                                                                                                                                                                                                   | Open — owner decision.                                                      |

## 6. What is NOT proposed

- No numeric threshold value, no default value, and no threshold enforced
  in code. `walk-forward-ranking.ts` orders by a caller-chosen metric only;
  it implements no threshold and must not be read as one.
- No parameter selection, optimisation, or recommendation — before or after
  any threshold is adopted. A threshold flags; the owner decides.
- No new metric. A threshold on anything other than total return, maximum
  drawdown and XIRR needs that metric added to walk-forward aggregates
  under its own reviewed contract first.
- No live data, provider, broker, dashboard or household-ledger change.
  Threshold calibration requires real evaluations, and real evaluations
  require a reviewed market-data source — which does not exist yet.
- No change to the evaluation digest: the optional ranking step does not
  enter `evaluationDigest`, because it derives only from already-computed
  aggregates and changes no window result (see `walk-forward.ts`).

## 7. Groundwork in place (cycle 5)

- `rankWalkForwardParameterSets()` in
  `packages/backtesting/src/walk-forward-ranking.ts`: pure, deterministic
  ranking over already-computed per-kind aggregates; explicit metric and
  direction supplied by the caller; no default metric or direction; ties
  broken by parameter-set id; unavailable metrics reported as unranked with
  reasons; descriptive only.
- Optional wiring in `runWalkForwardEvaluation()`: a caller-supplied
  `ranking` request attaches `parameterRanking` to the evaluation result;
  without it the result is unchanged, including the no-optimisation
  statement and the evaluation digest.
- This proposal document. What remains before any threshold can be adopted:
  real walk-forward evaluations on real data (needs a reviewed data source),
  the owner's decisions D1–D7, and a separately reviewed implementation
  that records breaches without changing existing result shapes.

## 8. Mechanism implemented (Mission 6, 2026-11-30) — status still Proposed

The configurable mechanism for forms T-1–T-4 now exists; this section
records what it is and does not change the proposal's status. **No
threshold is adopted by it: D1–D7 remain open, no numeric value is
approved, and no value in the code, tests or examples is evidence for a
value on real data.**

- `assessWalkForwardStability()` in
  `packages/backtesting/src/walk-forward-stability.ts` judges a finished
  evaluation against caller-supplied thresholds only: each threshold is a
  value plus a `sourceDescription` naming where it came from, and a value
  with no stated source is rejected. There is no default value, form or
  minimum anywhere; the caller also supplies `minimumOutOfSampleValues`
  (an integer of at least 2). Every form is judged independently and
  reported with its observed statistic, threshold and source.
- Semantics are flag-only, as §2 proposes: a breach flags a set (or, for
  T-4, the evaluation) for owner review and selects, recommends, excludes
  or rejects nothing. A set with fewer available out-of-sample values
  than the caller-supplied minimum, or with an unavailable statistic, is
  reported unjudgeable with its reason — never treated as passing.
- Optional wiring in `runWalkForwardEvaluation()` (`stability` on the
  evaluation input, validated up front): the assessment attaches as
  `stabilityAssessment`, runs over already-computed aggregates only, and
  does not enter the evaluation digest. Without the request the result is
  unchanged. When requested, the "no stability threshold is defined"
  limitation is replaced by a stability-aware variant stating the
  assessment is flag-only and endorses no value.
- Evidence tested, not calibrated: `packages/backtesting/tests/walk-forward-stability.test.ts`
  runs the assessment against the §4 synthetic fixtures through the real
  evaluation (params-a OOS +3%/−2%, params-b +2%/+1%) and verifies the
  forms compute the §4 figures and flag as the forms define. Those tests
  use illustrative threshold values labelled "illustrative test value —
  not evidence"; they demonstrate computability only. The evidence bar in
  D3 is still unmet: zero real evaluations exist, so no numeric value can
  be adopted from them.
