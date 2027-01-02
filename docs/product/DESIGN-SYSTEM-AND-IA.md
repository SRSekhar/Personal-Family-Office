# Design system & information architecture (WP30-05)

30-Day Transformation Programme, Mission 1. Baseline: main `4649cbaa`.
Status: **registry implemented + tested (WP30-05, PR #684); shell token
adoption implemented in WP30-05A; IA regroup (WP30-05B) pending.**
WP30-05A adopts the tokens in `apps/dashboard/styles.css` only — no route
hash changes, no nav regrouping, and no rendered colour changes except the
muted-text and focus-ring contrast corrections noted below. WP30-05 is
complete only when 05-A and 05-B are merged and read back on main.

## Canonical registries

| Concern                                                               | Module                                       | Tests                                             |
| --------------------------------------------------------------------- | -------------------------------------------- | ------------------------------------------------- |
| Design tokens, view states, contrast contract, CSS-variable rendering | `apps/dashboard/design-tokens.js`            | `apps/dashboard/design-tokens.test.js`            |
| Seven-destination IA absorbing all current routes                     | `apps/dashboard/information-architecture.js` | `apps/dashboard/information-architecture.test.js` |

Both modules are pure data + pure functions (no DOM), deeply frozen, and
fail closed: `validateDesignTokens()` and
`validateInformationArchitecture(navRoutes)` return problem lists rather than
accepting drift. The IA test reads the real primary nav out of `index.html`,
so a route added to the shell without an IA home fails the suite.

## Design tokens — quiet institutional

Codified from the palette the shell already ships, so adoption is a
no-visual-change refactor:

- **Colour:** ink `#172b24`, muted `#5f6f65`, background `#f5f7f4`,
  panel `#ffffff`, line `#dde5dd`, accent `#176b4d` / accent-dark `#104d39`,
  accent-soft `#eaf3ed`, focus ring `#2e7d5b` (corrected after independent review: `#7cb8a0` was 2.28:1 on white, below the 3:1 WCAG 1.4.11 focus-indicator floor; `#2e7d5b` is 5.00:1 on white / 4.64:1 on the app background and is pinned by 3:1 non-text contrast pairs); semantic success / warning /
  danger / restricted pairs for the view states below.
- **Contrast corrections (the deliberate visual changes):** the legacy muted text
  colour `#78857e`, hard-coded ~30 times in `styles.css`, measures 3.85:1 on
  white and fails WCAG AA for normal text. The canonical muted token is
  `#5f6f65` (5.32:1 on white, 4.94:1 on the app background) — the value the
  later `:root` block in `styles.css` already declares as `--muted`. Every
  text foreground/background pair in `CONTRAST_PAIRS` must meet 4.5:1 and the
  focus ring must meet 3:1 (WCAG 1.4.11) on panel/background/accent-soft; the
  test suite enforces both. WP30-05A replaces every hard-coded `#78857e`
  in `styles.css` with `var(--muted)` and the legacy `#7cb8a0` focus
  outline with `var(--pfo-color-focus-ring)`; a source-pin test asserts
  neither legacy hex remains in `styles.css`/`index.html`/`app.js`.
  320px here is a pinned token, not a rendered-overflow result — the
  mobile-nav journey (step 1M, CI-only) is the behavioural proof.
- **Type:** Inter/system stack, 14px base, 12px small, 11px caption,
  17px heading, 30px page title; weights 550 / 700 / 750.
- **Space:** 4px base scale `0,4,8,12,16,20,24,32,40,48` (strictly
  increasing, enforced). **Radius:** 8 / 10 / 16 / pill. **Shadow:** panel
  and lift, as shipped.
- **Breakpoints:** 320px containment floor (no horizontal scrolling;
  WP30-03 journey), 680px mobile switch (bottom bar / disclosure nav),
  1024px tablet, 1280px desktop. Sidebar 242px, content max 1800px,
  minimum touch target 40px.
- **CSS adoption (WP30-05A):** `renderDesignTokenCss()` emits `--pfo-*`
  custom properties plus the legacy aliases the shell already consumes
  (`--green`, `--green-dark`, `--ink`, `--muted`, `--line`, `--panel`,
  `--radius`, `--radius-small`, `--shadow`, `--shadow-lift`). The rendered
  block is checked in verbatim at the top of `styles.css` between
  `wp30-05a:design-tokens` markers (static CSS, no build step), and
  `design-tokens.test.js` asserts it byte-equals the renderer output so
  the two cannot drift. The hand-written `:root` variable declarations
  are removed. Legacy aliases are transitional for existing consumers;
  new code uses `--pfo-*` names, and alias removal is a later cleanup
  once no consumer remains. Exact-value hard-coded hexes in `styles.css`
  were replaced with token variables (no rendered change); `#fff`/`white`
  (panel vs on-accent is ambiguous by value alone), alpha-variant hexes
  and non-token palette colours were left as-is.

## View states

Every panel must render all five non-ready states (`VIEW_STATES`), each with
a tone token and a copy rule — a state says what is missing and what the
owner can do next; never a silent blank, never a fabricated zero:

- **empty** — name what would appear and the action that creates it.
- **loading** — keep frame and heading; no layout shift on arrival.
- **error** — plain-words failure, retry offered, prior data stays visible.
- **stale** — show the as-of date; stale is labelled, never silently refreshed.
- **restricted** — name the licence/permission/owner gate; fail closed,
  invent nothing.

## Information architecture — 7 destinations, 60 nav items (61 absorbed)

The shell sidebar listed 61 nav items over 60 unique hash routes
(`#import-management` appeared twice); WP30-05B-1 regrouped it under
the seven destinations and dropped the duplicate, so it now lists
60 items over the same 60 unique routes. The IA maps each unique route to
exactly one destination; hashes do not change, so deep links keep working:

| Destination              | Default route                    | Routes                                                                                                                                                                                                                             |
| ------------------------ | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Home                     | `#overview`                      | overview, onboarding-checklist, financial-intelligence, net-worth-view, historical-snapshots (5)                                                                                                                                   |
| Wealth                   | `#investment-portfolio-overview` | portfolio overview, consolidated performance, 4 asset-class views, family wealth, illiquid, shared ownership, investment + cash ledgers, allocation, risk, exposure ×3, drawdown, period comparison, returns, tax lots (20)        |
| Planning                 | `#fire-planner`                  | FIRE planner/simulator, goal tracker, planning, cash flow, loan, return-risk, growth, CAGR, tax estimator (10)                                                                                                                     |
| Research                 | `#research`                      | research, backtesting data/runs/history, paper portfolio (5)                                                                                                                                                                       |
| Records & reconciliation | `#records`                       | records, import-management, ledger import/templates/pending, statement reconciliation, findings log, correction proposals, corporate actions, snapshot, reconciliation history, finding evidence, account connections/linking (14) |
| Protection & reports     | `#monthly-report`                | obligations-register, monthly-report, reports (3)                                                                                                                                                                                  |
| Family & settings        | `#family-setup`                  | family-setup, audit-backup, settings (3)                                                                                                                                                                                           |

Shell adoption, in order:

1. **Done in WP30-05A:** replace the hand-written `:root` in `styles.css`
   with checked-in `renderDesignTokenCss()` output; replace hard-coded
   `#78857e` text with `var(--muted)` and the `#7cb8a0` focus outline
   with `var(--pfo-color-focus-ring)`.
2. **Done in WP30-05B-1:** sidebar grouped under the 7 `IA_DESTINATIONS`
   (static grouped markup pinned to the registry by the drift test,
   active destination and breadcrumb from `destinationForRoute`);
   duplicate `#import-management` nav item dropped (61 → 60 items,
   hashes unchanged). The ≤680px Menu disclosure from WP30-03 is
   retained; step 3's bottom bar remains a later slice.
3. Mobile: bottom bar with the 7 destinations at ≤680px, disclosure for
   sub-routes; keep the WP30-03 Escape/focus journey green at 320/375px.
4. Command palette over `allIaRoutes()` + `iaRouteLabel()` (later slice).
5. Print/report pack (WP30-16) consumes the same tokens.

Out of scope here, unchanged: no financial logic, no data, no new routes,
no dark mode (P3 polish), accessibility beyond the contrast/touch-target/
containment floors above stays sequenced after correctness.
