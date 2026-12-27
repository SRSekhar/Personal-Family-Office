# IPM-08 — Authenticated dashboard routes (design, cycle 3, 2026-11-30)

## Status

**Design: Accepted — owner ruling 6A confirmed 2026-12-19** (see
§9B). The operator-token gate stays opt-in and off by default, the
dashboard stays loopback-only, D-3/D-4 are not built, and D-5 remains
operator-managed as existing. **Implemented increments:
operator-token gate (§6) and browser session + login form (§6A)** —
both loopback-only, opt-in, fail-closed, tested. Everything else in
this document is design or explicitly deferred, not code. No user
accounts, no public exposure and no fake login exist anywhere in the
dashboard. The gate and the session stay off by default, and the
session only activates when the gate is enabled. Ruling 6A records
the decision; it changes no auth behaviour or default.

## 1. Where the dashboard stands today

The dashboard is a single-user, local-first application by design:

- The preview server binds `127.0.0.1` only (`scripts/dashboard/serve.mjs`,
  `server.listen(port, '127.0.0.1')`) and never listens on a LAN or
  public interface.
- API routes reject non-loopback hosts, cross-site fetch sites and
  mismatched origins (`isSafeLocalApiRequest`); static files are
  served from the dashboard root only, with `realpath` containment,
  no dot-segments and a restrictive Content-Security-Policy.
- The household workspace lives in browser local storage and an
  optional local SQLite file; backtesting datasets live in a local
  SQLite catalog plus immutable artifacts. Nothing is uploaded
  anywhere and there is no cloud, broker or provider call.
- There is **no authentication at all**: any process, browser tab or
  script that can reach `http://127.0.0.1:<port>/` on this machine can
  read the saved workspace, list datasets, start simulation runs and
  create paper portfolios. The only thing standing between the API
  and a caller is "are you on this machine, from this origin".

That boundary was a deliberate, documented choice for a local tool
(see `docs/architecture/IPM-08-SIMULATION-DASHBOARD.md` §Security and
`docs/architecture/IPM-08-PAPER-PORTFOLIO-DASHBOARD.md` §Security),
and it was correct while the dashboard was used only by its operator
on a machine they control. It stops being sufficient as soon as any
of these become true: another local user or process on the same
machine is untrusted, a browser extension or malicious page can make
loopback requests, the operator runs the dashboard on a shared or
managed machine, or the dashboard is ever reachable beyond loopback
(it must not be — see §8).

## 2. Threat model

### In scope

| Threat                                   | What it means here                                                                                                                                                                                                                                                                          |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T1 — Another local user/process          | A second account or a compromised/untrusted program on the same machine calls the API directly (curl, a script, another app) and reads or overwrites the household workspace, datasets or paper portfolios. Loopback-only does nothing against this: loopback is per-machine, not per-user. |
| T2 — Malicious web page / extension      | A page the operator visits (or a browser extension) issues requests to `127.0.0.1:<port>`. The existing origin/`sec-fetch-site` checks block cross-origin API calls from a _browser_, but they do not block a non-browser caller, and they rely on the browser sending honest headers.      |
| T3 — Accidental exposure                 | The operator (or a future deployment) binds the server to `0.0.0.0`, puts it behind a proxy, or forwards the port, and the household API becomes reachable on a LAN or the internet with no credential at all.                                                                              |
| T4 — Credential or token leakage         | An operator token written into a shell history file, a script, a screenshot, a shared terminal or the repository gives whoever holds it the same access as the operator.                                                                                                                    |
| T5 — Confused or malicious browser input | Browser-supplied values that reach the filesystem (paths, backup IDs, file uploads) escape the intended directory or overwrite data. The existing boundary is ID-only references and validated uploads (§7); any new route must preserve it.                                                |

### Out of scope

- Protecting the machine itself (disk encryption, OS user separation,
  malware on the operator's account): the dashboard cannot defend
  against an attacker who already runs as the operator or can read
  the operator's files, including the SQLite database and any token
  stored next to it. The token gate raises the bar for T1/T2; it does
  not create a security boundary inside one OS account.
- Multi-user access, roles, permissions or audit of _who_ did what:
  there is one operator and one token; the gate answers "is this the
  operator", not "which user".
- Network transport security beyond loopback: loopback traffic is not
  encrypted (plain HTTP on 127.0.0.1) and does not need TLS while the
  server binds loopback only. TLS becomes mandatory the moment any
  non-loopback listener is contemplated — which is out of scope.
- Availability (denial of service from localhost) and rate limiting:
  a local caller can already exhaust the machine; the gate does not
  change that.

### Assets at risk

The household workspace (records, goals, cash flow, budgets,
investment ledger, cash ledger, valuations), backtesting datasets and
their source evidence, simulation runs and paper portfolios. All are
private household financial data in a public repository's local
workspace; none of it may leave the machine except through the
operator's own explicit export actions.

## 3. Requirements for any authentication

1. **Fail closed.** A misconfigured server must not start, or must
   refuse API access — never silently run unprotected.
2. **No fake login.** A login form that does not verify anything, a
   hardcoded password, a "password" stored in the browser bundle or
   the repository, or a client-side-only check is worse than no login:
   it teaches the operator they are protected when they are not.
3. **No new persistence of secrets.** Tokens and passwords must never
   be written to disk by the dashboard, committed, or stored in
   browser storage, cookies or localStorage. (A random session id in
   an HttpOnly cookie is not a token or password — see §6A.)
4. **Loopback-only stays.** Authentication is an additional layer, not
   a reason to bind a wider interface or to accept non-loopback
   traffic.
5. **No arbitrary filesystem paths from the browser.** Unchanged by
   authentication: the upload/file-selection boundary (§7) is
   independent of who is calling.
6. **Observable.** The operator can tell, from the UI and the server
   log, whether authentication is on, and a failed attempt is a plain
   401 with no information about what was wrong.

## 4. Options considered

| Option                                                       | How it works                                                                                                                                                                                                                                                      | Pros                                                                                                                                                                                          | Cons                                                                                                                                                                                                                                                                                                                                           | Verdict                                                                                                                                                  |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A. Operator bearer token (implemented, §6)**               | One long random token from an environment variable; `Authorization: Bearer <token>` on every `/api/v1/` route; timing-safe compare; off by default.                                                                                                               | Tiny surface (one module, ~90 lines); no state, no sessions, no cookies, no storage; fail-closed at startup; works for curl/API clients today; no browser changes needed for the gate itself. | No per-user identity; token is bearer (whoever holds it is the operator); browser UI cannot call the API while the gate is on (no token store in the browser — by design, see §6); rotation is manual; does not stop another process running as the same OS user from reading the token from the environment.                                  | **Adopted for this increment.** The smallest mechanism that actually verifies something.                                                                 |
| **B. Session cookie + login form (implemented as §6A, D-2)** | The operator signs in through a form with the operator token itself (no separate password), receives a random session cookie (HttpOnly, SameSite=Strict, loopback-only); the server keeps an in-memory session table with a 30-minute absolute expiry and logout. | Browser UI keeps working while authenticated; logout and expiry exist; the token never appears in JS, storage or a URL.                                                                       | Sessions are server state (in-memory only, lost on restart); a session is bearer-equivalent while it lasts, so expiry must stay short; static files stay ungated by design (§5) since they carry no household data. A separate password would be weaker than the 32+ char token and add setup/change/lockout complexity, so none was invented. | **Implemented in cycle 5 (D-2 next step), opt-in on the gate.** The full option-B shape minus a separate password and minus static-file gating; see §6A. |
| **C. Client certificates / mTLS (deferred, D-3)**            | The server requires a client certificate issued by a local CA the operator controls.                                                                                                                                                                              | Strongest local authentication; no shared secret to phish from a page.                                                                                                                        | Certificate issuance, distribution to the browser, renewal and revocation are heavy for a single-user local tool; browsers make client-cert UX painful; the server would need TLS termination.                                                                                                                                                 | **Deferred.** Revisit only if the dashboard ever needs non-browser API clients with strong identity.                                                     |
| **D. OS-user / reverse-proxy auth (deferred, D-4)**          | Rely on the OS (Unix socket with peer credentials) or a local reverse proxy (e.g. an authenticating proxy on loopback) to identify the caller.                                                                                                                    | No secret to manage in the dashboard; the OS already knows who the caller is.                                                                                                                 | Ties the dashboard to one OS/proxy setup; Unix-socket peer credentials do not work for browser fetch; adds a deployment component the operator must run and secure.                                                                                                                                                                            | **Deferred.** Attractive for API-only use; incompatible with the current browser UI without a proxy.                                                     |
| **E. Do nothing (rejected)**                                 | Keep loopback-only as the sole boundary.                                                                                                                                                                                                                          | Zero work, zero new risk of a broken auth implementation.                                                                                                                                     | Leaves T1 and T2 unaddressed and makes T3 catastrophic: one misconfiguration exposes everything with no credential.                                                                                                                                                                                                                            | **Rejected as the end state.** Loopback-only remains the foundation, but it is not authentication.                                                       |

## 5. Route protection (what is gated, what is not)

| Surface                                                                                                                | Gated by the operator token                            | Why                                                                                                                                                                                                                                                                                                                           |
| ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/auth/status`                                                                                              | No — loopback-only only                                | It returns only `{ operatorAuthEnabled: true/false }`, so the UI can display the state. It reveals no data and no token.                                                                                                                                                                                                      |
| `POST /api/v1/auth/login`, `POST /api/v1/auth/logout`, `GET /api/v1/auth/session`                                      | No — loopback-only only, and 404 while the gate is off | The login endpoint is how the operator obtains a session, so it cannot require a bearer token first; it verifies the token itself and issues a session cookie. All three are loopback-only with the same origin/`sec-fetch-site` checks as every other API route, and they do not exist (404) while the gate is off. See §6A. |
| Every other `/api/v1/` route (workspace SQLite API, backtesting datasets/import/runs/paper-portfolios/backups/restore) | **Yes, when enabled**                                  | These read or mutate household data. The check runs before any data route, so an unauthenticated caller learns nothing about the workspace (401, not 404/503). A live session cookie authorizes exactly like the bearer token.                                                                                                |
| `GET /api/v1/health`, `GET /api/v1/ready` | No — loopback-only only | Liveness/readiness probes must work before any credential exists. Their payloads are minimal by construction (Wave K2): health is exactly `{ status: 'ok' }`, readiness exactly `{ ready: boolean }` with 200/503 carrying the verdict — no uptime, request-metric aggregates, workspace existence, schema version, missing-module paths or component reasons. That detail is on gated monitoring. |
| `GET /api/v1/monitoring`, `GET /api/v1/integrations/status` | **Yes, when enabled** | Monitoring carries detailed readiness checks, uptime, backup counts/ages, payload capacity and request metrics, and integrations status says which providers are configured — operator detail, not probe material (Wave H auth audit). Behind the same gate (session cookie or bearer) as every other data route. |
| Static files (`/`, `index.html`, `*.js`, `*.css`)                                                                      | **No**                                                 | The dashboard HTML/JS/CSS contain no household data. Gating static files without a browser session (option B) would break the UI without adding data protection: the API is the data boundary. This is a deliberate, documented limitation, not an oversight.                                                                 |
| Browser local storage                                                                                                  | No (cannot be)                                         | The workspace in `localStorage` is readable by any script running in the dashboard origin; the token gate protects the _server_ API, not the browser store. A malicious page in another origin cannot read it (same-origin policy); a script injected into the dashboard origin already owns the page.                        |

Response contract when the gate is on: missing, malformed
(non-`Bearer`, wrong scheme, extra whitespace) and wrong credentials
all receive the same `401 { "error": "Operator authentication is
required for this local API." }`. The server never distinguishes
"no token" from "wrong token", never echoes the presented value, and
never logs a token or a presented credential.

## 6. Implemented increment — operator-token gate

Enabled only by explicit environment opt-in:

```sh
PFO_DASHBOARD_OPERATOR_AUTH_ENABLED=true \
PFO_DASHBOARD_OPERATOR_TOKEN=<at least 32 characters, no whitespace> \
pnpm dashboard:serve
```

Generate a token with, for example:

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Implementation (`scripts/dashboard/operator-auth.mjs`, wired in
`scripts/dashboard/serve.mjs`):

- `parseOperatorAuthConfig(env)` / `resolveOperatorAuthConfig(config)`:
  the gate is off unless the enabled flag is exactly `true`
  (case-insensitive, whitespace-tolerant); when on, the token must be
  at least 32 characters with no whitespace and at least 8 distinct
  characters (a repetitive token is guessable however long it is),
  otherwise the server
  **throws at startup** and never listens. When off, any supplied
  token is dropped, not stored.
- `isOperatorAuthorized(request, config)`: requires the exact
  `Authorization: Bearer <token>` form and compares SHA-256 digests
  with `timingSafeEqual`. Disabled gate authorizes everything (the
  loopback check still applies).
- `operatorAuthStatus(config)`: `{ operatorAuthEnabled }` only.
- The server logs `Operator authentication: enabled …` or `disabled
(loopback-only, no login)` on startup, and the dashboard shows the
  state in the SQLite panel (`#operator-auth-status`,
  `apps/dashboard/operator-auth.js`), which only reads
  `/api/v1/auth/status` and never handles a token.
- The paper-portfolio note in `apps/dashboard/index.html` no longer
  says unconditionally that the dashboard has no login; it now says
  the gate is opt-in and points at this document.

Operator guidance: keep the token out of shell history (prefix the
command with a space where the shell supports `HISTCONTROL=ignorespace`,
or export it from a file only the operator can read, e.g.
`export PFO_DASHBOARD_OPERATOR_TOKEN="$(cat ~/.config/pfo/operator-token)"`
with `0600` permissions), rotate it by restarting the server with a
new token (there is no session to invalidate — changing the token
invalidates every caller at once), and never put it in the
repository, a script, a screenshot or a shared terminal. If the token
is suspected leaked, generate a new one and restart: the old token
stops working immediately because the server holds it only in memory.

What this increment does **not** do: it does not add a user account, a
password, a cookie, logout, expiry, lockout, per-user permissions, an
audit log, TLS, or any change to the loopback binding. Browser
dashboard forms (paper portfolio, simulation runs, SQLite save) call
the API without a token, so while the gate is on those browser flows
receive 401 and the operator uses an API client with the Bearer token
instead. That degradation is intentional and stated in the UI status
line; making the browser UI work with the gate on is option B (D-2),
implemented in §6A (cycle 5) — the gate increment itself still adds no
login form or session.

## 6A. Implemented increment — browser session + login form (D-2, cycle 5)

Built as the D-2 next step in the 24h mission's cycle 5, as an opt-in
capability that only activates when the operator-token gate (§6) is
enabled. Owner ruling 6A (2026-12-19, §9B) confirms this shape: the
gate stays opt-in and off by default, and with it off there is no
login form, no session endpoint and no session cookie anywhere.

Implementation (`scripts/dashboard/operator-session.mjs`, wired in
`scripts/dashboard/serve.mjs`, UI in `apps/dashboard/operator-auth.js`

- `index.html`):

* **Credential: the operator token itself.** The login form takes the
  same token the bearer gate checks — no separate password, no
  password setup, change or lockout, and no second secret to manage.
  A password would be weaker than a 32+ character random token and
  would add exactly the setup/change/lockout surface option B warned
  about, so none was invented. The server verifies the presented
  token with the same timing-safe compare as the bearer check
  (`verifyOperatorToken`, one shared function in
  `operator-auth.mjs`); the login endpoint rejects a missing,
  malformed or wrong credential with the same generic 401 as the
  bearer gate, and sets no cookie on failure. Brute force against a
  32+ character random token is not a practical threat, so there is
  no account lockout. Mission 11 (workstream M) added a bounded
  login-failure throttle (10 failures / 5 minutes → 429 with
  Retry-After, reset on success, trip audited once) to bound online
  guessing and audit-log flooding; it is not a lockout and changes
  no auth default (confirmed by owner ruling 6A, 2026-12-19).
* **Session: a random id, server-side only.** On a successful login
  the server creates a session id of 32 random bytes (base64url) in
  an in-memory store and returns it in a cookie:
  `pfo-operator-session=<id>; HttpOnly; Path=/; SameSite=Strict;
Max-Age=1800`. The id is not derived from the token and reveals
  nothing about it. Sessions live only in server memory — restarting
  the server (including rotating the token) ends every session.
  There is no session persistence, no refresh endpoint and no
  sliding renewal: a session lasts 30 minutes absolute from login
  (`OPERATOR_SESSION_TTL_MS`), then is rejected exactly like no
  session. `POST /api/v1/auth/logout` revokes the session
  server-side and clears the cookie; logout is idempotent.
* **Cookie flags.** `HttpOnly` (no script can read the id),
  `SameSite=Strict` (never sent cross-site), `Path=/`. There is no
  `Secure` flag: the server binds loopback-only plain HTTP and TLS
  is out of scope while that binding holds; the cookie is host-bound
  to `127.0.0.1` and is never sent anywhere else. If a non-loopback
  listener were ever contemplated, TLS and `Secure` would be
  mandatory first (D-6, default no). CSRF is covered at two layers:
  `SameSite=Strict` plus the server's existing loopback + origin /
  `sec-fetch-site` checks, which the login, logout and session
  endpoints enforce like every other API route.
* **Endpoints, all 404 while the gate is off:**
  `POST /api/v1/auth/login` (`{ token }` JSON only, 4 KiB body
  limit; `200 { authenticated: true, expiresAt }` on success),
  `POST /api/v1/auth/logout` (`200 { authenticated: false }`),
  `GET /api/v1/auth/session`
  (`200 { authenticated, expiresAt }`, `expiresAt` null when signed
  out). A gated API route accepts either the bearer token or a live
  session cookie; API clients are unaffected.
* **UI.** The dashboard asks `/api/v1/auth/status` first. Gate off:
  the login form and the signed-in block stay hidden and the status
  line says the API is loopback-only with no login — exactly as
  before. Gate on and signed out: the login form is shown and the
  status line says to sign in; gate on and signed in: the form hides
  and the status line shows the session expiry with a sign-out
  button. The form sends the token once as a JSON login body and the
  field is cleared immediately after submitting, success or failure;
  the token is never written to browser storage or a cookie, never
  put in a URL, never sent as a bearer header, and never logged or
  displayed. A successful sign-in or sign-out reloads the page so
  every dashboard module initializes with (or without) the session;
  an expired session surfaces as the login form again on the next
  load. The two dashboard notes that used to say the dashboard has
  no login now point at the sign-in form when the gate is on.

What this increment does **not** do: it does not gate static files
(they contain no household data — §5, unchanged), add a user
account, a password, per-user permissions, an audit log, lockout,
TLS, or any change to the loopback binding, and it does not change
the gate default. A session is bearer-equivalent while it lasts, so
its 30-minute absolute expiry is the deliberate counterweight; a
longer or sliding session would need its own review.

## 7. Safe browser upload / file-selection boundary

Authentication does not change the file boundary, and no route may
use it as an excuse to weaken it:

- **No arbitrary filesystem path is ever accepted from browser
  input.** Datasets are referenced by `{ id, version }` to
  already-imported immutable datasets; restores take a managed backup
  ID matching `backup-<ms>-<uuid>` and must match a listed backup;
  the backup directory itself comes from server-side environment
  configuration, never from a request.
- **The only upload path is the dataset CSV import**: canonical
  base64 in a JSON body, at most 64 MiB, validated server-side
  (`decodeCanonicalBase64` in `serve.mjs`), with explicit metadata
  and no filename or path. The workspace SQLite API takes a JSON
  payload, not a file.
- **File selection in the browser stays a browser file picker.**
  Any future "choose a file on the server" feature must be designed
  separately: the browser must never be able to name a server path,
  and a server-side picker must be confined to an explicit,
  operator-configured directory with `realpath` containment, exactly
  as the static-file handler and the restore path already do.
- **Exports stay local downloads.** HTML/CSV reports are generated
  in the browser or returned by the API and downloaded by the
  operator; no export writes a server-side file at a
  browser-chosen path.

## 8. What must NOT be built

- **No fake login.** No login form, button or "password" field that
  does not verify a credential server-side; no client-side-only
  gate; no hardcoded or default password; no password in the
  repository or the browser bundle.
- **No public or LAN exposure.** The server must keep binding
  `127.0.0.1`. Authentication is never a justification for
  `0.0.0.0`, a port forward, a tunnel or a hosted deployment. If
  remote access is ever wanted, it needs its own design (TLS,
  session auth, hosting review) and the owner's explicit approval.
- **No credential storage.** No token or password written to disk by
  the dashboard, no cookie or browser-storage token, no token in
  logs, error messages, URLs or reports. (A random session id in an
  HttpOnly cookie is not the token — §6A.)
- **No multi-user or role system** in this increment: one operator,
  one token. Roles, per-user audit and account management are a
  separate product decision.
- **No silent fallback.** If the gate is configured but broken, the
  server refuses to start or refuses API access. It never starts
  unprotected "temporarily".

## 9. Owner decisions (resolved by ruling 6A, 2026-12-19)

| #   | Decision                                                                                                                       | Why the owner decides it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| --- | ------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D-1 | Is the operator-token gate (§6) the accepted authentication for the local dashboard, enabled by default-off opt-in?            | It is the only auth mechanism in the code. If the owner wants it on by default, that is a behaviour change for every operator start. **Mission 6 (2026-11-30): still open — nothing in Mission 6 changes the default. The gate stays off by default.** **Owner ruling 6A (2026-12-19): confirmed — the gate is accepted as opt-in, off by default; this is no longer pending.**                                                                                                                                                                           |
| D-2 | Should the browser UI work while the gate is on — i.e. build option B (session cookie + login form)?                           | **Implemented in cycle 5 (§6A)** as an opt-in capability that only activates when the gate is enabled: the login form takes the operator token itself (no separate password), sessions are 30-minute, in-memory, HttpOnly `SameSite=Strict` cookies. Static files stay ungated by design (§5). D-1 confirmed opt-in by ruling 6A (2026-12-19).                                                                                                                                                                                                            |
| D-3 | Is client-certificate (mTLS) authentication wanted for API clients?                                                            | Only relevant if strong non-browser client identity is needed; heavy operational cost. **Mission 6 (2026-11-30): deferred, with the secure default of not building it.** The dashboard has only one client (the local browser UI) and one operator; mTLS would add certificate issuance, distribution, renewal and revocation for no current threat-model gain, and the server would need TLS termination it does not have. Revisit only if the dashboard ever needs non-browser API clients with strong identity. **Ruling 6A (2026-12-19): not built.** |
| D-4 | Should OS-user / reverse-proxy authentication be supported for API-only use?                                                   | Ties the dashboard to a deployment shape; incompatible with the browser UI as built. **Mission 6 (2026-11-30): deferred, with the secure default of not building it.** Unix-socket peer credentials do not work for browser fetch, and a reverse proxy adds a deployment component the operator must run and secure. Attractive for API-only use only; the browser UI is the supported client. **Ruling 6A (2026-12-19): not built.**                                                                                                                     |
| D-5 | Token lifecycle: who generates/rotates the token, how often, and where is it kept (operator-managed file, OS keychain, other)? | The dashboard deliberately does not manage the token; the operator's storage choice is a security decision. **Mission 6 (2026-11-30): settled as operator-managed by design, with a documented rotation procedure (see §9A).** The dashboard never generates, stores or rotates the token; rotation is a server restart with a new token, which ends all browser sessions immediately because sessions live only in server memory. **Ruling 6A (2026-12-19): operator-managed as existing.**                                                              |
| D-6 | Is any non-loopback access ever acceptable (LAN, tunnel, hosted), and under what auth + TLS conditions?                        | Default answer is no. Any yes needs a separate design and review; the gate alone never justifies it. **Mission 6 (2026-11-30): default no, enforced in code.** The server binds `127.0.0.1` only (`scripts/dashboard/serve.mjs`, `server.listen(port, '127.0.0.1', …)`), and every API request is checked against a loopback-only host and a same-origin loopback origin. There is no host configuration to set wrong. **Ruling 6A (2026-12-19): loopback-only confirmed.**                                                                               |

Owner ruling 6A (2026-12-19, §9B) settles D-1: the gate stays
opt-in and off by default, and the dashboard's stated boundary
remains loopback-only with no login until the operator enables the
gate. D-2 was built in cycle 5 as an opt-in capability only: with
the gate off there is no login form and no session, so building it
changed nothing about the default behaviour.

## 9A. Mission 6 secure defaults (2026-11-30)

Mission 6 did not ask the owner to decide D-1 or D-6, and did not
build the deferred mechanisms. What it did settle, using secure
defaults where possible. (Historical record; D-1/D-6 were later
confirmed by owner ruling 6A on 2026-12-19 — see §9B.)

- **D-1 stayed open at Mission 6.** The gate remained off by
  default. The dashboard said so in the Settings & data view, next
  to the live gate and session state, instead of leaving the
  decision visible only in this document.
- **D-3 and D-4 are deferred, not built.** No mTLS, no OS-user or
  reverse-proxy authentication. The reasons in the table above are
  the decision record; either can be reopened if a non-browser API
  client with strong identity is ever needed.
- **D-5 rotation procedure.** To rotate the operator token: stop the
  server, set a new `PFO_DASHBOARD_OPERATOR_TOKEN` (at least 32
  characters, no whitespace — generate one with, for example,
  `openssl rand -hex 32`), and start the server again. Restarting
  ends all browser sessions immediately, because sessions live only
  in server memory and there is no refresh endpoint. Keep the token
  in an operator-managed file or OS keychain — never in the
  repository, never in a URL, and never in browser storage. The
  dashboard never sees the token except as the one-time JSON body of
  `POST /api/v1/auth/login`, and the login form clears the field
  immediately after submitting.
- **D-6 default no, enforced in code.** The loopback-only bind is
  hardcoded, not configurable, and the host/origin checks reject
  anything that is not loopback. A static test asserts the
  production bind (`apps/dashboard/tests/mission6-views.test.js`
  checks `serve.mjs` binds `127.0.0.1` and rejects non-loopback
  hosts and origins).

## 9B. Owner ruling 6A — auth opt-in + loopback confirmed (2026-12-19)

On 2026-12-19 the owner ruled (ruling 6A): **keep the
operator-token gate opt-in, loopback-only — confirmed.** In terms
of the decisions above:

- **D-1 confirmed:** the operator-token gate (§6) plus browser
  session (§6A) is the accepted authentication, enabled only by
  explicit operator opt-in and off by default. It is not made
  mandatory and the default does not change.
- **D-3/D-4 not built:** no client-certificate (mTLS) and no
  OS-user / reverse-proxy authentication.
- **D-5 operator-managed as existing:** the dashboard still never
  generates, stores or rotates the token; the §9A rotation
  procedure stands.
- **D-6 loopback-only confirmed:** no LAN, tunnel or hosted
  access; the hardcoded `127.0.0.1` bind and loopback host/origin
  checks stand, and the gate alone never justifies non-loopback
  exposure.

This ruling is a decision record only: it changes no auth
behaviour, default, session lifetime or cookie flag. Authentication
is therefore no longer a pending owner decision; reopening any part
of it (mandatory gate, non-loopback access, mTLS/OS-proxy auth)
needs a new explicit owner ruling and, for non-loopback access, a
separate design and review.

## 10. Tests

- `scripts/dashboard/operator-auth.test.mjs` (7 tests): disabled by
  default (including non-`true` flag values), enabled only with a
  usable token, fail-closed on missing/short/whitespace tokens,
  token never in a thrown error, exact-Bearer authorization only,
  identical rejection of missing/malformed/wrong credentials.
- `scripts/dashboard/serve.test.mjs` (+4 HTTP tests): fail-closed
  server construction, status endpoint without a token, 401 for
  missing/wrong/malformed credentials on workspace and backtesting
  routes, 200 with the correct token, static files ungated with the
  gate both on and off.
- `apps/dashboard/tests/operator-auth.test.js` (static wiring):
  status element and module script exist, the login form is hidden by
  default with a labelled `type="password"` token input and
  `autocomplete="off"`, the module reads only
  `/api/v1/auth/status` and `/api/v1/auth/session` and posts to
  `/api/v1/auth/login` and `/api/v1/auth/logout`, sends the token
  exactly once as a login JSON body and clears the field immediately,
  and never touches a bearer header, a token environment name, browser
  storage, or a token in a URL.
- `scripts/dashboard/operator-session.test.mjs` (8 tests): random
  43-character session ids expiring after the TTL, identical
  rejection of unknown/malformed/expired ids, revoke and revoke-all,
  the 30-minute production TTL, cookie parsing from a `Cookie`
  header, authorization only with a live session, and the
  `HttpOnly; Path=/; SameSite=Strict; Max-Age=1800` issue cookie
  (no `Secure`, no token) and the `Max-Age=0` clear cookie.
- `scripts/dashboard/serve.test.mjs` (+5 HTTP tests): login with the
  correct token issues the session cookie and authorizes a gated
  route (forged cookie 401), wrong/missing/malformed login bodies
  share the generic 401 with no cookie, cross-origin login is 403,
  login/logout/session are 404 while the gate is off, logout revokes
  server-side and clears the cookie (idempotent), and an expired
  session is rejected exactly like no session.
- `scripts/dashboard/operator-auth.test.mjs` (+1 test):
  `verifyOperatorToken` shares the bearer compare and never accepts
  a token while the gate is off.
