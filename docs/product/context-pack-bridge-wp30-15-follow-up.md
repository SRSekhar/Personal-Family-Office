# WP30-15 Chat-token context-pack bridge — L1, export gated

Status: owner ruling WP30-15 **A** (L1 aggregates maximum, per-pack
preview + consent + share log). Slices 15-0 (verification), 15-A
(canonical package) and 15-B (dashboard consent workspace module)
are implemented in `packages/reports/src/ContextPackBridge.ts` and
`apps/dashboard/context-pack-workspace.js`. Slice 15-C (shell mount,
recorded-inputs wiring, portable-backup collection wiring, journey)
is **not** in this slice, and export stays disabled until it lands.
Classification: implemented + tested, awaiting shell/backup wiring —
not complete, and no household data can leave through this surface
yet.

## 15-0 verification gate (main `e7dc23e3`, before L1 export code)

Verified on the branch base, tests run under `TZ=Asia/Kolkata`:

1. Provenance: `packages/models/src/common/FigureProvenance.ts` and
   its synthetic-input laundering regression are present;
   `FigureProvenance.test.ts` passes (14 tests). A demo/fixture
   figure, or a derived figure resting on a demo/fixture input,
   cannot carry declared confidence.
2. Backup honesty: `BACKUP_EXCLUDED_COLLECTIONS`
   (`apps/dashboard/backup.js`) names all five server side stores
   (workforce, paper, committee, automation, research watchlist)
   with the verified side-store bundle + offline restore runbook;
   `backup-exclusions.test.mjs` (3), `side-store-backup.test.mjs`
   (16) and `backup-restore-acceptance.test.mjs` (19, including
   export → wipe → restore → restart on synthetic data) pass.
3. Store decision: pack hashes, share log and import inbox live in
   a **workspace optional collection**
   (`validateContextPackBridgeRecords`, localStorage namespace
   `pfo-os.context-pack-bridge.v1`), not a side store — side stores
   are excluded from the portable export, which disqualifies them
   for the audit record of what left. Single-writer limitation: one
   server/browser profile per workspace, as elsewhere.
4. No bypass: the WP30-16 print pack remains a local
   generate-on-demand artefact; this slice adds no external
   transmission path, endpoint, or provider activation. Export, when
   enabled in 15-C, is owner-carried bytes only.

## What L1 means here

- Templates `monthly-review` and `thesis-critique` are closed field
  allowlists. Every field is a band (money, ratio, months, count,
  multiple, years) derived deterministically from an exact recorded
  input that is never emitted; dates coarsen to `YYYY-MM`.
- Missing inputs and demo/fixture-origin inputs are withheld with
  named reasons in the redaction report — never zero-filled, never
  banded from synthetic data. Explicit zero bands as zero.
- Purpose and destination labels are scanned against the
  never-leaves list (PAN/Aadhaar/account-like digit runs, email,
  IFSC, credential keywords, caller-supplied sensitive terms, exact
  input values). No free-text household field exists in v1.
- Preview text is the literal payload (byte-identity enforced);
  consent binds to the SHA-256 pack hash, so changing template,
  purpose or inputs invalidates preview and consent. The share log
  is append-only and hash-chained; tampering fails validation.
  Destination is owner-attested — PFO cannot verify it, and the
  receiving chat's account posture is the owner's to confirm.
- Imported replies: closed schema, duplicate-key/oversized/unknown
  field refusal, pack-hash binding, stale-band quarantine (bands
  recomputed from current records), every number must come from a
  cited field band, HTML/links/embedded instructions quarantine.
  Quarantine is a visible inbox state with reasons.
- Acceptance creates only note / task / scenario-draft /
  decision-entry drafts inside the bridge inbox, labelled
  `owner-attested via chat import` — never `verified`. No notes/
  tasks/decision store exists on main to write into, so acceptance
  deliberately stops at the inbox record. There is no write path to
  ledger, holdings, tax, orders or settings.

## 15-C wiring checklist (serialised behind shell/serve owners)

1. Mount `mountContextPackWorkspace` in the shell (nav per WP30-05
   IA), supplying `inputsProvider` from recorded aggregates with
   FigureProvenance origins and sensitive terms (member/institution/
   holding names) for scanning.
2. Wire `contextPackBridgeRecords` as an optional schema-v16 backup
   collection (absent preserves, present strict-validated with
   `validateContextPackBridgeRecords`), including `app.js` export/
   restore threading, workspace-database collection counts and
   smoke tripwires — then, and only then, mount with
   `exportEnabled: true`.
3. Journey step: preview → redaction report → consent → export →
   share-log entry; import → quarantine → review; 320/375px, focus
   contract. CI is the journey arbiter.
4. L2/L3 tiers, free-text notes and any external transmission
   remain separate owner rulings after share-log evidence.

## Independent-review fixes (PR #690 REQUEST CHANGES)

- Import recording re-validates the validation object and every
  item against the pack (a fabricated validation is refused, never
  recorded), and inbox ids are bound to the append-only inbox
  occurrence, so identical items or repeat recordings at one
  timestamp cannot duplicate an id or brick decide/import.
- The workspace persists records before committing them to memory:
  a storage failure leaves no phantom share-log entry and downloads
  nothing. The share log is persisted before bytes are handed over;
  a download failure after that is disclosed as a recorded entry,
  not a plain failure.
- Import freshness fails closed: if current recorded inputs are
  unavailable or band recomputation fails, the reply is quarantined
  with a named freshness reason instead of being accepted for
  review on a skipped stale check.
- Destination labels are scanned against the exact input values:
  export consent must carry them (`exactValueTerms`, scan-only,
  never logged; empty is refused), and the workspace retains them
  only in controller closure memory from preview generation.
- The redaction report is bound to the pack (tier, template,
  packHash, included/withheld accounting, band boundaries, scan
  checks) before its hash enters the share log; malformed
  sensitive-terms input is a named refusal, not a TypeError.
- Export remains disabled until 15-C shell/backup wiring.
