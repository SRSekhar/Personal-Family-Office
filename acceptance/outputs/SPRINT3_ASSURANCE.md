> **Refresh head (2027-01-01, WP30-04):** evidence below stands as
> recorded for Sprint 3, integrated through #671 to baseline main
> `4649cbaa8a7dd53b98404a1261dfa7c584269e60` (merge of PR #671). Two limits are restated so they are not lost: #671's
> 4,590 tests are PR-body evidence (Windows and Linux CI),
> reported not re-run in this refresh; and no physical two-device
> drill was performed. The "Reporting and mobile" row's limit also
> stands at this baseline — Chromium at 375px exercised the review
> desk, but the ≤680px navigation disclosure has no behavioural
> journey test at 320/375px in this baseline (WP30-03 prepares it
> separately). The AUD-001…AUD-086 absence claim below remains
> scoped to the searches it lists. Current summary:
> [REMAINING_GAPS.md](REMAINING_GAPS.md).

# Sprint 3 assurance evidence

## Dashboard journeys

| Journey | Evidence | Remaining limits |
| --- | --- | --- |
| Committee | Local Chromium submits a synthetic brief and checks deferral and history. | Structured brief required. No paid AI or trading. |
| Thesis and watchlist | review-desk.js creates and revises unverified assumptions, shows revision history and archives with a reason. paper-research-closure.test.mjs checks retention and refusal of post-archive edits. | Prior attributed claims are carried forward. No claim editor, concurrent editor reconciliation or promotion to verified fact. |
| Provenance | e2e-product-journey.mjs submits a local assessment and checks results. | Structured owner evidence required. |
| Paper | Reviewed INR configuration plus explicit account and capital prepares an editable request. | Dataset, calendar, fees and tax authoring remain advanced. |
| Automation | POST /api/v1/automation/validate checks definitions using the durable job validator. API tests assert no registration after valid and invalid drafts. Chromium checks empty state, validated draft, pause via fixture and permission refusal. Service tests exercise the real pause endpoint. | Definition JSON required. Validation does not establish data availability or authority to activate. |
| Reporting and mobile | Chromium at 375 px exercises the review desk. Existing journey covers report downloads. paper-portfolio-report.js implements HTML and CSV. | No physical handset or exhaustive viewport verification. |

Loading and error feedback use the live result region and form status. A successful local browser journey does not establish usability on every device.

## Historical evidence

The Sprint 2 baseline had 650 remote-tracking entries. Searches of tracked references, git log --all -G AUD-086 over Markdown, indexed PR bodies and comments, and local synced sources returned no original corpus. The project sources directory contained zero files. Unindexed attachments and private links remain unverified. Supply the original date-stamped AUD-001 through AUD-086 register with unaltered identifiers, evidence, reproduction steps, baseline revision, provenance and any companion attachments. Until supplied all 86 historical comparisons are blocked. No replacement findings were invented.

## Windows reliability

Used the normal Vitest worker settings and existing timeouts. A local Node preload measured elapsed milliseconds for disposable test operations without retaining file paths or contents. The focused selection was ledger-persistence.test, workspace-database.test and side-store-backup.test (both dashboard and ops). JSON reporter output supplied per-test durations. The process boundary includes workers and spawned helpers. Timings are wall time and may include descheduling.

| Measurement | Result |
| --- | --- |
| Initial focused pass | 106 passed. The DACL inspection took 4853 ms. |
| Load reproduction | 102 passed and 4 timeouts while Chromium and lint ran. Bundling and v4, v6 and v9 migrations exceeded 5000 ms. A repeat during package checks also had 4 failures. Worker traces were incomplete. |
| Synchronous trace | 103 passed and 3 timeouts (rollback, v4 and v5 migration). 222 sync child calls up to 841 ms. Per-event logging itself adds work. |
| Buffered trace | 106 passed. 107 temporary directory creations up to 15 ms. 131 async removal calls up to 103 ms. SQLite close up to 70 ms. Five processes emitted both exit events with lifetime measurements within 1 ms of each other. Forced worker exit prevents complete process teardown attribution. |
| Publication | 60 sync renames up to 58 ms, one async rename and 71 links. No overlapping calls across processes observed at millisecond resolution. This does not prove mutual exclusion. |
| SQLite and filesystem | No busy or locked result surfaced. A constraint error (1811), EPERM on fsync and missing or existing path results occurred during tests including negative cases. Internal wait time cannot be inferred from result codes. |
| Child processes | 216 icacls launches up to 679 ms. The busiest worker spent 22073 ms in 101 calls across a 35792 ms observation window. Four whoami launches up to 246 ms. |
| Outliers | Buffered permission verification 7955 ms, online backup 2850 ms, five-store recovery 2582 ms and v9 migration 2537 ms. A separate full run passed 4587 of 4589. Ledger scale and import history each exceeded five seconds. |

The v4 to v16 workspace upgrade writes protected recovery artifacts at successive boundaries. workspace-database.mjs calls protectNewFile, which starts icacls for each new file. This cost is measurable and adds to lock, disk, CPU and scheduling costs. It cannot explain all failures, particularly the independent in-memory replay. No causal conclusion for each earlier timeout. Do not drop migration artifacts, bypass DACL checks or change timeouts. Capture a Windows scheduler and disk trace on the same synthetic workload before attributing kernel waits. No production tracing authorized.

A second full Windows run on e1c1f525 passed 4586 of 4589. The 20k case, paper restart and side-store CLI timed out. Focused replay passed in 2230 ms and later 4769 ms. The broader focused run passed 176 of 179 including all 53 dataset checks. Paper restart, risk endpoints and concurrent rollback timed out. Tests used the original limits. The six-file 105 count excludes dataset storage because the project-relative filter did not select it. Corrected selection uses tests/storage.test.ts.

## Strict coverage

Strict checking covers 11 of 186 inventoried modules. The new boundaries are backup envelope validation, explicit FIRE assumptions, spreadsheet-safe CSV output, sort and filter records, local host authorization and timestamp parsing. The six browser modules passed 43 focused tests. The inventory explicitly tracks the remaining 175. Full persistence, API and UI typing remains incomplete.

## Paper replay follow-up

Head d0792f60 passed all 179 focused tests, including 53 dataset tests. Full Windows regression passed 4588 of 4589. The restart test exceeded 5000 ms. The production path made two synchronous ACL launches for every state publication, including risk refusals. This is an identified source of repeated cost. It does not establish the sole cause of historical timeouts.

The updated Windows writer protects an empty pair together, verifies file identities, claims the normal writer lock exclusively and retains commit checks. The focused selection paper-state-coordination, paper-research-closure and side-store-backup passed 36 tests twice. Coverage includes denial before publishing either file, real lock DACL inspection, stale writes, replacement, process death and failed publication. [Recovery guidance](../../docs/operations/PAPER_LOCK_RECOVERY.md) covers surviving staging artifacts. No automatic recovery, test concurrency or timeout changes.
