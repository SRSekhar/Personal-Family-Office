# Mission 11 M — Auth / privacy / security hardening audit

Base: main `aa2b55d2`. Scope: non-decision hardening only. Auth
defaults D-1/D-3–D-6 were not changed by this workstream (they were
owner decisions at audit time; owner ruling 6A later on 2026-12-19
confirmed the existing shape — gate opt-in, loopback-only, D-3/D-4
not built, D-5 operator-managed; see
`docs/architecture/IPM-08-AUTHENTICATED-DASHBOARD.md` §9B):
the operator gate stays opt-in/off by default, sessions stay
30-minute in-memory HttpOnly `SameSite=Strict`, static files stay
ungated by the token, loopback-only binding unchanged, no mTLS /
OS-proxy auth / non-loopback access added.

## Audited and already sound (no change)

- Session handling: 32-byte random ids, absolute TTL, server-side
  revocation, generic 401, timing-safe token compare (SHA-256 +
  `timingSafeEqual`), fail-closed malformed config.
- CSP: `default-src 'self'`, hash-pinned inline script/style only,
  no `unsafe-inline`, `object-src 'none'`, `frame-ancestors 'none'`;
  hash pins recomputed by tests.
- CSRF: loopback Host + same-origin Origin checks; `sec-fetch-site`
  must be `same-origin` for mutations when present.
- Input validation: body size caps per route, strict JSON shapes,
  canonical base64 for dataset import, unknown backup keys refused.
- Secrets/dependencies: CI Secret Scan (gitleaks, pinned action) and
  `pnpm audit --audit-level=high` plus license-artifact pins.
- Audit log: identifier/count detail only, 0600 file sink, failure
  never fails the audited request.
- Export privacy: consolidated exports are attachment downloads with
  `Cache-Control: no-store` and the full security-header set.
- Loopback binding: `server.listen(port, '127.0.0.1')`, no host
  configuration to set wrong.

## Defects fixed in this workstream

1. **Unbounded login guessing / audit flooding.** Failed logins were
   unlimited and each appended an audit line. Added a bounded
   failure throttle: 10 failures per 5 minutes → `429` with
   `Retry-After`, reset on success, trip audited once, throttled
   attempts not individually audited. Not an account lockout.
2. **Duplicate session cookie first-wins.** Cookie tossing from
   another loopback origin could shadow the real session cookie.
   Duplicates now fail closed.
3. **Lookalike JSON media types.** `Content-Type` prefix matching
   accepted `application/jsonx`. All 29 sites now require the exact
   `application/json` media type (parameters allowed).
4. **Static DNS-rebinding + test-file serving.** Static files were
   served for any Host and included `apps/dashboard/tests/*`.
   Non-loopback Host now gets 403; `tests/` and `*.test.js` 404.
5. **Missing hardening headers.** Added `Permissions-Policy`
   (device APIs denied), `Cross-Origin-Resource-Policy: same-origin`,
   `Cross-Origin-Opener-Policy: same-origin` to every response.
6. **Implicit connection bounds.** Explicit `headersTimeout` 30s,
   `requestTimeout` 300s, `keepAliveTimeout` 5s, `maxConnections`
   128 instead of Node defaults.
7. **Log/audit field override.** Detail fields were spread after
   `ts`/`event`/`level`/`message`, so a detail key could forge them.
   Canonical fields now win.

Tests: `scripts/dashboard/security-hardening-m11.test.mjs` (6 tests).

## Decision-gated (documented, not implemented)

Resolved after this audit by owner ruling 6A (2026-12-19), which
confirmed the existing defaults with no behaviour change:

- D-1: operator gate stays opt-in / off by default — confirmed.
- D-3/D-4: mTLS / OS-user or reverse-proxy auth — not built.
- D-5: token generation/storage/rotation ownership — operator-managed.
- D-6: any non-loopback access (would require TLS + `Secure` cookie
  + separate review) — loopback-only confirmed, enforced.
- Static-file token gating (design §5): would change the login UX
  contract; needs owner/design approval.
- Audit-log retention/rotation and tamper-evidence (hash chaining):
  retention is an owner policy decision; no destructive rotation
  was added.
- Per-route rate limits beyond login: loopback single-operator
  threat model does not justify them yet; revisit if D-6 changes.
