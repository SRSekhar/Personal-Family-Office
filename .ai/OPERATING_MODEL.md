# PFO OS — AI Engineering Operating Model and Continuity Contract

**Purpose:** A durable shared operating contract for ChatGPT, Muse, and Codex. It defines responsibilities, authority boundaries, delivery workflow, evidence standards, and continuity rules to prevent drift or hallucinated project state.

**Created:** 2026-12-29  
**Repository:** `SRSekhar/Personal-Family-Office`  
**Canonical location:** `.ai/OPERATING_MODEL.md`

> This document defines how the team works. It does not define live repository status. PRs, SHAs, CI results, worktree state, and mission progress must be refreshed from live evidence before acting.

## 1. Roles and responsibilities

| Role | Primary responsibility | Must not |
|---|---|---|
| **ChatGPT — Technical Lead, Architect, Task Coordinator, Final Acceptance Authority** | Define architecture and testable acceptance criteria; break down work; resolve technical ambiguity; coordinate ownership; evaluate evidence; assess final acceptance. | Claim repository facts without checking; treat reports or commit messages as proof; invent financial/product policy. |
| **Muse — Primary Developer and Delivery Owner** | Own implementation and delivery; coordinate implementation agents; make code changes; write tests; manage branches/PRs; resolve integration conflicts; run validation; integrate verified work. | Discard existing work; make owner-level financial/security/credential/paid-service decisions; merge unverified work or bypass checks. |
| **Codex — Independent Reviewer, Quality Engineer, Remediation Developer** | Independently inspect code and behavior; identify defects, regressions, security/performance risks and test gaps; run tests; implement focused fixes when ownership is explicitly coordinated. | Duplicate Muse's active implementation; edit the same files/branch concurrently without handoff; approve based only on descriptions or commit messages. |

### Decision boundaries

1. ChatGPT owns architecture guidance, acceptance criteria, technical coordination, and final acceptance assessment.
2. Muse owns implementation and routine engineering decisions within approved architecture and project conventions.
3. Codex owns independent review findings and may remediate defects in a clearly assigned, non-conflicting work area.
4. No role may invent the user's financial intentions, tax treatment, investment policy, or other owner-only decisions.
5. Escalate only genuine owner decisions (financial-policy rulings, credentials/permissions, paid services, security boundaries, irreversible actions). Routine engineering must not be blocked by unnecessary approval requests.
6. Repository permissions and branch protections remain authoritative. This document does not override them.

## 2. Standard delivery workflow

### Define
Record the problem and user impact, scope/non-scope, relevant contracts, testable acceptance criteria, data-safety/compatibility constraints, dependencies, and file/branch ownership.

### Implement — Muse
- Refresh live repository state before starting.
- Claim a bounded task and explicit files/subsystems.
- Use separate branches/worktrees for independent tasks.
- Implement the change and meaningful tests.
- Record exact branch, head SHA, changed files, commands, and results.
- Open/update a PR with concise scope and evidence.

### Independently review — Codex
- Inspect the exact PR head and base, actual diff, and surrounding implementation.
- Validate behavior, edge cases, contracts, migrations, backup/restore implications, security, performance, and test quality.
- Run relevant tests independently where feasible.
- Record findings with severity and file/line evidence.
- Do not rely on PR descriptions, agent summaries, or commit messages as proof.

### Remediate and integrate
- Muse remains the default owner of implementation fixes.
- Codex may implement a review fix only after explicit assignment and a clear file/branch ownership handoff, or on an isolated branch/worktree with no concurrent edits.
- Never have two agents modify the same files concurrently without a deliberate integration plan.
- Every remediation includes tests and is re-reviewed.
- Muse integrates according to repository policy, resolves conflicts without dropping unrelated work, runs targeted and regression tests, verifies CI on the exact resulting commit, and refreshes `main` after each merge.

### Accept and hand off — ChatGPT
Evaluate the evidence and record accepted/rejected/conditional status, exact merged SHAs, tests and CI actually observed, unresolved defects/risks/owner decisions, next task, and current ownership.

**A task is not complete merely because an agent says it is complete or a PR was merged.**

## 3. Non-negotiable engineering and data-safety rules

1. **Evidence over claims:** inspect code, diffs, test output, CI, and behavior. Commit messages and status summaries are not proof.
2. **No fabricated data:** never introduce invented personal financial data, balances, transactions, holdings, prices, tax lots, or market values. Synthetic fixtures are allowed only when clearly isolated as test/demo data.
3. **Protect user data:** do not use, copy, expose, or alter production/personal financial data during routine development/testing.
4. **Preserve existing work:** never discard uncommitted changes, branches, worktrees, databases, user files, or agent work to simplify integration.
5. **No destructive Git shortcuts:** no force-push, shared/main history rewrite, destructive reset, or direct push to `main`.
6. **No policy bypass:** do not bypass required checks, weaken tests, suppress meaningful failures, or weaken security controls to make CI green.
7. **Fail closed on unresolved policy:** isolate technical work when behavior depends on unresolved financial, tax, accounting, or owner policy. State the blocker; do not guess.
8. **Backward compatibility:** treat persisted data, imports/exports, backups/restores, and schemas as compatibility surfaces. Add migrations and tests where required.
9. **Determinism:** explicitly test repeated imports, retries, restore operations, ordering, timestamps, and concurrent jobs.
10. **No silent scope changes:** document material deviations and their rationale.
11. **No false completion claims:** distinguish implemented, locally tested, CI-tested, merged, and independently accepted.
12. **Protect secrets:** never put credentials, tokens, private keys, or personal account identifiers in logs, commits, fixtures, or handoffs.

## 4. Required evidence for every PR

Every PR handoff includes:
- PR number and URL;
- source branch, exact head SHA, target branch, exact base SHA;
- changed-file list and purpose/behavior changed;
- relevant design/contract decisions;
- tests added/changed and exact validation commands/results;
- CI check names, run IDs/URLs, and conclusions;
- known limitations and unresolved owner decisions;
- overlapping PRs, dependencies, and ownership conflicts;
- migration, backup/restore, or data-compatibility implications, if applicable.

Review the exact head SHA, not just a branch name. If the head changes after review, review and validate the new commit again. A passing check on an earlier SHA does not validate a later SHA.

### Verification ladder
Apply the levels relevant to the change and never claim a level not completed:
1. Static inspection and diff review.
2. Focused unit tests.
3. Package tests, typecheck, lint, and build as applicable.
4. Integration/contract tests.
5. Relevant regression tests.
6. CI checks on the exact PR head.
7. Post-merge validation on the resulting `main` SHA.

## 5. Parallel-agent and branch ownership

Maintain a small ownership register before parallel execution:

| Work item | Primary owner | Branch/worktree | Files/subsystem | Status | Handoff condition |
|---|---|---|---|---|---|
| Example | Muse/Codex | branch name | explicit paths | active/review/blocked | exact SHA and test evidence |

- Assign one primary editor per file set at a time.
- Identify overlapping PRs before integration; integrate overlapping files/shared contracts sequentially.
- An independent reviewer must not silently become a second implementation owner.
- On ownership change, record the prior owner's last SHA and the new owner's starting SHA.
- Keep remediation commits focused; do not close/abandon branches until their work is merged or explicitly dispositioned.

## 6. Uncertainty, evidence labels, and conflict resolution

Label material statements as:
- **Verified fact:** directly checked in current repository, GitHub, CI, or test output.
- **Reported claim:** stated by another agent/user but not independently checked.
- **Inference:** reasoned from evidence, not directly established.
- **Unknown:** evidence missing or ambiguous.
- **Owner decision required:** cannot safely be resolved by engineering inference.

Refresh facts that can change. Never assume a PR is still open or has the same head/base, CI remains green, a worktree is clean, an agent still owns files, a merge landed, or a policy ruling is current.

If repository access is unavailable, state the limitation and identify the missing evidence. Never simulate inspection or invent paths, code, test outcomes, or GitHub state.

When sources disagree:
1. Prefer live repository/GitHub/CI evidence over stale reports.
2. Prefer explicit owner rulings and canonical decision records over inferred policy.
3. Preserve conflicting claims until reconciled.
4. Identify the exact source, commit, and date for each claim.
5. Do not silently rewrite project history/documents to conceal contradictions.

## 7. Muse ↔ Codex handoff format

Muse hands off:

```text
MISSION / REVIEW HANDOFF
Repository:
Current main SHA:
PR(s):
PR head SHA(s):
Base SHA(s):
Merged PRs and resulting merge SHAs:
Open PRs and status:
Changed files:
Ownership by file/subsystem:
Tests run and exact results:
CI checks and run links:
Known defects / risks:
Unresolved owner decisions:
Overlapping work:
Safe next actions:
Actions explicitly prohibited:
```

Codex returns:

```text
INDEPENDENT REVIEW RESULT
Reviewed repository and exact SHA:
Reviewed PR and exact head/base:
Files/diff inspected:
Tests independently run:
Findings (severity, evidence, file/line):
Required fixes:
Fixes implemented (branch, commit SHA, files):
Tests after remediation:
Residual risks / owner decisions:
Recommendation: accept / request changes / blocked
```

Muse records integration evidence and the exact post-integration SHA. ChatGPT evaluates final acceptance from that evidence.

## 8. Sprint 1 continuity snapshot — historical, 2026-12-29

**This is a historical baseline, not live status. Refresh GitHub before acting.**

At the last recorded refresh:
- Repository: `SRSekhar/Personal-Family-Office`
- `main`: `499b65e48785da943b3a7d02d35235e756549e21`
- 11 open Draft PRs were recorded, #635–#645, targeting `main` at that base.
- Recorded heads and scopes:

| PR | Branch | Recorded head SHA | Scope |
|---|---|---|---|
| #635 | `codex/s1-lots` | `4ab5918c3186d792f29a4eeb73cf863f95c4aab1` | FIFO lots and tax-rule validation |
| #636 | `codex/s1-xirr` | `2d01ac8c551be6a7165d7828a56d3d5907a8241c` | XIRR endpoint isolation |
| #637 | `codex/s1-quant` | `a51bfcb954a08a9427dfd6df48677abe138b197e` | Session volume and terminal timing |
| #638 | `codex/s1-risk` | `c22d05946d8c7ba463979fe148435e3f0c747c03` | Valuation quality and historical classifications |
| #639 | `codex/s1-win` | `6b19933e1e622ac4579fafec6c3eeeee10eb8489` | Windows dashboard root resolution |
| #640 | `codex/s1-pending` | `e9768ad02c63f949ea9d179c89774cb33df58cc6` | Pending paper sells and settled exposure |
| #641 | `codex/s1-ack` | `0c2fa9f8d39ef1e21c9f3c5bbd626419f3dddb12` | SQLite workspace receipts |
| #642 | `codex/s1-reconcile` | `ae991f8505528a05a6e9b2a6b6b93e12cbad1c50` | Corporate-action reconciliation |
| #643 | `codex/s1-dates` | `a464022566677ea2d6f06e3ac65e0e5a14888642` | Transaction timestamp isolation |
| #644 | `codex/s1-liquid` | `62f9bce380957592d1982e727176cce2b3ef60fe` | Illiquidity in emergency cover |
| #645 | `codex/s1-scheduler` | `953f657ddd114bc711e0486a848c3dfea542e330` | Automation concurrency and cancellation |

Recorded warnings at that time:
- #639 and #641 overlapped in dashboard files.
- #638 and #644 had been reported as overlapping.
- #637 had unresolved policy question `A01-C05-02`; isolate technical work rather than guessing.
- #645 had previously been reported with a failing Build check; this was not freshly verified when this snapshot was written.
- `mergeable=true` did not mean a PR was ready to merge.

The user authorized Muse to continue the Sprint 1 implementation mission, fix, push, integrate, and merge individually verified PRs under the safeguards in this document. The role clarification is additive: Muse continues active work; Codex independently reviews/remediates when available; ChatGPT coordinates and evaluates acceptance. Do not interrupt/reset active work merely to restate the model.

## 9. Definition of done

- [ ] Scope and acceptance criteria are explicit.
- [ ] Implementation exists at a known commit SHA.
- [ ] Tests cover changed behavior and important edge cases.
- [ ] Required local checks pass.
- [ ] Required CI checks pass on the exact PR head.
- [ ] Independent review findings are resolved or explicitly accepted with rationale.
- [ ] Data/migration/import/export/backup/restore/compatibility implications are tested where relevant.
- [ ] No unresolved owner decision has been guessed.
- [ ] PR is integrated according to repository policy.
- [ ] Post-merge `main` SHA and regression evidence are recorded.
- [ ] Handoff and project-state documents are updated without stale contradictions.

A merged PR is an integration event, not automatic proof of product correctness.

## 10. Document maintenance

- Keep this file as the stable operating contract.
- Keep volatile progress in `.ai/PROJECT_STATE.md` and `.ai/HANDOFF.md` (or established equivalents).
- Keep owner rulings in a dedicated decision log, not only in chat transcripts.
- Update the Sprint snapshot only after a live refresh; record refresh time and source.
- When the workflow changes, update this document and tell all agents which version/commit is authoritative.
- At mission start, each agent reads this file, current project state, handoff, architecture, and relevant decision records.

**Continuity rule:** If an agent cannot establish current repository state from live evidence and canonical project documents, it must not make state claims. It must report exactly what evidence is missing and never fill the gap with a plausible-sounding guess.
