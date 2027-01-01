# Design system & information architecture (WP30-05)

30-Day Transformation Programme, Mission 1. Baseline: main `4649cbaa`.
Status: **implemented + tested as a registry/spec slice; shell adoption pending.**
The shell files (`apps/dashboard/index.html`, `app.js`, `styles.css`) are owned
by the open mobile-nav work (PR #672) and are deliberately untouched here, so
this slice cannot conflict with it. When that ownership clears, the shell
adopts the registries below; no route hash changes and no rendered colour
changes except the one contrast correction noted.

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
  test suite enforces both. Note: until shell adoption, `styles.css` still
  hard-codes the legacy values, so no rendered pixel changes from this slice;
  320px here is a pinned token, not a rendered-overflow result.
- **Type:** Inter/system stack, 14px base, 12px small, 11px caption,
  17px heading, 30px page title; weights 550 / 700 / 750.
- **Space:** 4px base scale `0,4,8,12,16,20,24,32,40,48` (strictly
  increasing, enforced). **Radius:** 8 / 10 / 16 / pill. **Shadow:** panel
  and lift, as shipped.
- **Breakpoints:** 320px containment floor (no horizontal scrolling;
  WP30-03 journey), 680px mobile switch (bottom bar / disclosure nav),
  1024px tablet, 1280px desktop. Sidebar 242px, content max 1800px,
  minimum touch target 40px.
- **CSS adoption:** `renderDesignTokenCss()` emits `--pfo-*` custom
  properties plus the legacy aliases the shell already consumes (`--green`,
  `--green-dark`, `--ink`, `--muted`, `--line`, `--panel`, `--radius`,
  `--radius-small`, `--shadow`, `--shadow-lift`), so the shell can swap its
  hand-written `:root` for the rendered block verbatim.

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

## Information architecture — 7 destinations, 61 nav items absorbed

The shell sidebar lists 61 nav items over 60 unique hash routes
(`#import-management` appears twice). The IA maps each unique route to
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

Shell adoption (after PR #672 ownership clears), in order:

1. Replace the hand-written `:root` in `styles.css` with
   `renderDesignTokenCss()` output; replace hard-coded `#78857e` text with
   `var(--muted)`.
2. Render the sidebar from `IA_DESTINATIONS` (7 destinations, grouped
   sub-navigation, active destination from `destinationForRoute(location.hash)`);
   drop the duplicate `#import-management` nav item.
3. Mobile: bottom bar with the 7 destinations at ≤680px, disclosure for
   sub-routes; keep the WP30-03 Escape/focus journey green at 320/375px.
4. Command palette over `allIaRoutes()` + `iaRouteLabel()` (later slice).
5. Print/report pack (WP30-16) consumes the same tokens.

Out of scope here, unchanged: no financial logic, no data, no new routes,
no dark mode (P3 polish), accessibility beyond the contrast/touch-target/
containment floors above stays sequenced after correctness.
