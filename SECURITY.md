# Security Policy

## Supported versions

PFO OS is in early development. There are no production releases or supported release branches at this time.

## Reporting a vulnerability

Do not publish exploitable vulnerability details or private financial information in a public issue or pull request. If GitHub private vulnerability reporting is enabled, use it. Otherwise, contact the repository owner privately through GitHub and provide a concise description, affected paths or versions, impact, and safe reproduction steps. Do not include account numbers, statements, or other sensitive financial data in the report.

## Data-handling rules

- Never commit real financial records, statements, account identifiers, tax documents, API keys, passwords, access tokens, private reports, or personal configuration.
- Use synthetic fixtures for tests, screenshots, examples, and documentation.
- Keep secrets out of source control; use local environment variables or an approved secret manager.
- Treat AI-generated output as untrusted input and validate it before use.
- Do not use PFO OS output as the sole basis for financial, tax, or legal decisions.

## Disclosure expectations

The project owner will assess reports in good faith. As this is an early-stage personal project, no formal response-time SLA is promised.

## Local dashboard server — security model (Mission 9, K)

The dashboard server (`scripts/dashboard/serve.mjs`) is a loopback-only
local server. Its security rests on these layers, in order:

1. **Loopback binding.** The server binds only to `127.0.0.1`
   (or `::1`); it never listens on a network interface. A remote
   caller cannot reach it at all.
2. **Operator gate (off by default).** When
   `PFO_DASHBOARD_OPERATOR_AUTH_ENABLED=true` (with
   `PFO_DASHBOARD_OPERATOR_TOKEN`, 32+ characters, no whitespace),
   every `/api/v1/*` request requires either that token as a bearer
   credential or a session cookie issued by
   `POST /api/v1/auth/login` with the same token. The flag accepts
   exactly `true`/`false` (or unset); any other non-empty value
   refuses startup instead of silently leaving the gate off, as
   does enabling without a usable token. The gate is opt-in and
   off by default,
   confirmed by owner ruling 6A (2026-12-19; loopback-only,
   D-3/D-4 not built, D-5 operator-managed — see
   `docs/architecture/IPM-08-AUTHENTICATED-DASHBOARD.md` §9B);
   with the gate off, the loopback binding is the only
   boundary, so do not run the dashboard on a shared machine or
   expose the port.
3. **Origin checks.** `isSafeLocalApiRequest` requires a loopback
   Host, a loopback Origin matching the Host when an Origin is
   present, and — for state-changing methods — a present
   `sec-fetch-site` must be exactly `same-origin`. An absent
   `sec-fetch-site` stays allowed: non-browser API clients (curl,
   scripts) send neither header, and a browser cannot send a POST
   without an Origin header, so header checks only stop cross-site
   browser CSRF; they are not an authentication substitute.
4. **Content-Security-Policy.** `style-src` carries no
   `'unsafe-inline'`: the live page has no inline style attributes
   (report previews use a CSS class; the allocation bar styles
   through the CSSOM) and the three standalone reports that render
   inside a CSP-governed context (two `srcdoc` previews, one print
   window) are authorised by exact SHA-256 style hashes, pinned by
   tests in `server-security.test.mjs`. `script-src` authorises only
   the inline import map by hash.
   Local Ollama commentary goes through the server-side loopback
   proxy (`POST /api/v1/ai/ollama/generate`, ruling 6A), so
   `connect-src 'self'` is never widened to a model port; the proxy
   is disabled unless `PFO_OLLAMA_PROXY_ENABLED=true` and forwards
   only to its server-configured loopback endpoint.
5. **Audit log.** Every authentication and state-changing action
   writes an append-only, identifier-only audit line (0600 file).
   Audit detail carries ids, counts and timestamps only — never
   payloads, bodies or tokens.
6. **Schema-version guard.** The workspace schema version is
   enforced on every entry path (open, restore-candidate
   validation, `PUT /api/v1/workspace`): a payload whose
   `schemaVersion` is not the current version is rejected and the
   committed snapshot is left untouched.

### Bounded auth-failure throttle and backup quota (not a lockout)

There is no general request rate limiting and no permanent login
lockout: `docs/architecture/IPM-08-AUTHENTICATED-DASHBOARD.md`
records availability/rate limiting as out of scope (a local caller
can already exhaust the machine) and §6A records that brute force
against a 32+ character token needs no lockout. What does exist,
to bound guessing and audit-log flooding, is a shared failure
budget: 10 failed credential presentations per rolling 5 minutes
across login and presented-but-invalid bearer credentials
on gated API routes (one budget, so switching from login to the
bearer header does not dodge it). While the budget is tripped,
login and unauthenticated API calls answer `429` with
`Retry-After` until the oldest failure leaves the window; an
already-valid session keeps working, a login success resets the
counter, and requests presenting no bearer credential (including
an expired session cookie) are refused but not counted.
Failed logins produce `auth.login.failure` audit events; the
throttle trip is audited once, throttled attempts are not audited
individually, and repeat `auth.unauthorized` / no-session
`auth.logout` events coalesce to one audit line per minute with
the suppressed count folded into the next line.

Separately, the two backup-creating endpoints
(`POST /api/v1/database/backup`,
`POST /api/v1/backtesting/backup`) share a creation quota of 10
successful backups per rolling hour; over-quota calls answer `429`
and create nothing. The restore pre-backup is exempt (blocking a
restore would trade data safety for disk space), and a stale
restore is refused on its concurrency check before any pre-backup
file is written. If the threat model changes, the owner decision
needed is: revisit the IPM-08 threat model / D-2 session design
and explicitly authorise lockout (and the failure mode when the
operator is locked out of their own local dashboard).

### Kite credentials (reviewed, Mission 9, K)

Kite (Zerodha) credentials are held only as opaque
`CredentialReference` handles; the shipped credential store is
fail-closed null — every operation throws, so no live Kite
connection is possible without a host-supplied store. The API
secret is used once to build the SHA-256 session checksum and is
never stored; the access token is resolved per request and sent
only to `https://api.kite.trade` in the `Authorization` header.
No credential material is logged anywhere in `packages/accounts`
or surfaced by the dashboard (reference only, with UI text
warning never to paste credential material). One API-mandated
exception: session invalidation sends the access token as a URL
query parameter, which is Kite's required API shape, not a
choice this project can change.
