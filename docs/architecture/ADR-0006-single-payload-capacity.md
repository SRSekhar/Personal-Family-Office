# ADR-0006 — Single-payload storage retained, 80% capacity warning (ruling 5A)

Date: 2026-12-21. Status: accepted (owner ruling 5A).

## Decision
Retain the single-payload workspace architecture (one schema-v16 JSON
payload in SQLite, 32 MiB hard cap from ruling 8A). Do not split
collections into separate stored documents/tables now.

Add an early-warning threshold at **80% of cap**:
- `payloadCapacity()` in `scripts/dashboard/workspace-database.mjs`
  reports bytes, percent, threshold and state (ok/warning/over-capacity);
  `getStatus()` includes it (database status API).
- `GET /api/v1/monitoring` includes `capacity` and raises
  `payload-capacity-warning` (warning ≥80%, critical ≥95%).
- Dashboard database panel and monitoring line show percent of
  32 MiB and the warning text. Saves still refuse at 100% —
  never truncate.

## Benchmark (2026-12-21, sandbox shared CPU, synthetic)
`node scripts/ops/benchmark-scale.mjs --transactions 100000 --json`
(10,000 records + 100,000 transactions):
- payload 28,829,087 bytes = **85.9% of cap** (headroom 4,725,345 B)
  — i.e. the 100k workload already crosses the 80% warning, by design:
  warning is the signal to plan, not an error.
- validate 1715 ms, CSV export 2790 ms, CSV parse 3117 ms,
  FIFO analysis 1861 ms, save 2135 ms, read 962 ms,
  integrity 69 ms, online backup 3926 ms, restore drill 1413 ms.
Re-run on target hardware; medians are the arbiter.

## Future scaling option (not now)
Normalization: per-collection documents/tables with incremental
save/restore, collection-level caps and migration from single
payload. Trigger review when real workspaces sustain >80% or
save/read timings regress beyond budgets in
docs/operations/PERFORMANCE_AND_RELIABILITY.md.
