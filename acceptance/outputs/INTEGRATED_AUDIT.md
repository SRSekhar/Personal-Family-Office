# Integrated audit register and handover

## Verified baseline and integration

The four CODEX reports in this directory record the original assessment of 69198be24636315e3bd3a2e07ea219b3988f807d. They remain historical evidence. The earlier statement that those files were missing is superseded.

PR #658 integrated #650 through #657 at fb7435d861b2c4faf137840d52de8cfcefa75e02. All eight heads are ancestors. GitHub marked all nine merged. The PR candidate and main share tree 3f844e621d4551393284f579eacc35c94f383fef. No financial records, data exports or SQLite files changed in Git.

- Default Windows pnpm test passed 4,570 tests in 364 files twice on 6cd1a029 and again on fb7435d8. Lint, typecheck and build passed. No worker override, test removal or increased timeout was used. The initial account restore now completes in setup before the conflicting restore. Earlier timeouts allowed asynchronous publication to overlap directory teardown. The exact cause of the 5s Windows latency spikes was not isolated.
- [Linux CI](https://github.com/SRSekhar/Personal-Family-Office/actions/runs/52753430146) passed all 4,570 tests, backup/restore, integrity, browser journeys and dependency checks on the identical tree. [Secret Scan](https://github.com/SRSekhar/Personal-Family-Office/actions/runs/52753430159) passed. Audit reported one low and two moderate advisories in minimatch and semver.
- Windows console verification used a hidden new console with a launcher and the real dashboard CLI on an isolated port and disposable SQLite path. After readiness the launcher verified the console PID list, ignored Ctrl+C itself and sent GenerateConsoleCtrlEvent(0, 0). Node exited 0 and read-only PRAGMA integrity_check returned ok. IPC coverage remains separately labelled.
- Windows DACL checks inspect the security descriptor, trusted principals and inheritance. See [offline lock recovery](../../docs/operations/PAPER_LOCK_RECOVERY.md). Use a private trusted directory. No support is claimed for hostile path replacement, network shares or unattended lock breaking.
- Follow-up tests cover interrupted recovery, archive, forced export and online backup ACL failures, preserved committed history and a universe membership gap. The four focused files passed 117 tests. Use the follow-up PR checks for the final candidate totals.

## Standing acceptance items

| ID | Disposition and next evidence |
| --- | --- |
| A01-C01-01 | Partial. TypeScript package checks pass. Browser and server JavaScript still lack complete static coverage. |
| A01-C01-02 | Partial. The root dashboard:serve command builds dependencies and prepares the generated runtime. Direct imports require that preparation. No separate server manifest. |
| A01-C02-01 | Baseline XIRR probe and regression suite passed. |
| A01-C03-01 | Unsupported mergers remain unapplied in InvestmentLedgerSeries and rejected by CORP-006 in simulation. A successor-lot economics contract and independent golden fixture remain open. |
| A01-C03-02 | Dividend and rights regressions plus #655 one-to-one duplicate matching integrated. |
| A01-C04-01 | Account ordering probe and package regressions passed. |
| A01-C04-03 | #652 integrates sector case folding across classification, aggregation and targets. |
| A01-C05-01 | Existing calculation checks and simulation regressions passed. |
| A01-C05-02 | Accepted OD-05 A excludes late settlements from headline metrics. OD-06 A excludes pending sells from configured paper buying power and reports contingent proceeds. See [decision cards](../../docs/audit/OWNER_DECISION_CARDS_OD05_OD06.md). |
| A01-C05-03 | #657 reserves projected holdings and exposure for pending and same-decision buys. See strategy-definition, simulation and paper-risk tests. |
| A01-C05-04 | Membership gaps explicitly tested. Delisting is rejected under CORP-006. No exchange suspension or delisting settlement economics certified. |
| A01-C06-03 | #651 and #654 cover side-store exclusions, verified bundles, offline restore and rollback. Run a second-device recovery drill before production acceptance. |
| A01-C09-02 | Explicit ticks only. No authorization to activate unattended jobs or paid services. |
| A01-C09-03 | Keep parallel engineering workers paused. Scheduler changes require an intentional main-branch dispatch. Verify repository-level permissions separately without running workers. |
| A01-C10-01 | #653 restores mobile disclosure navigation. |
| A01-C10-02 | Browser and HTTP journeys pass. Full committee, automation, watchlist and provenance UI parity remains open. |
| A01-C10-03 | Guided paper creation remains open. Existing JSON controls remain available. |

## Next owner actions

Supply the historical AUD-001 through AUD-086 register for cross-checking. Confirm second-device recovery, package advisory upgrades and remaining UI journeys. Do not infer production readiness, paid integration permission or live trading authorization from CI. Financial assertions use repository fixtures. Production history was never accessed.
