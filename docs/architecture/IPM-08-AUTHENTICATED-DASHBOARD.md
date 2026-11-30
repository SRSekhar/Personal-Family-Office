# IPM-08 — Authenticated dashboard routes (design, cycle 3, 2026-11-30)

## Status

**Design: Proposed** — the decisions D-1 to D-6 below need the owner's
approval before any of them is treated as settled. **Implemented
increment: operator-token gate (§6)** — loopback-only, opt-in,
fail-closed, tested; it is the only authentication mechanism in the
codebase. Everything else in this document is design or explicitly
deferred, not code. No login form, no session system, no user
accounts, no public exposure and no fake login exist anywhere in the
dashboard.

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
   browser storage, cookies or localStorage.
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

| Option                                              | How it works                                                                                                                                                                                                                                          | Pros                                                                                                                                                                                          | Cons                                                                                                                                                                                                                                                                                                          | Verdict                                                                                                                          |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| **A. Operator bearer token (implemented, §6)**      | One long random token from an environment variable; `Authorization: Bearer <token>` on every `/api/v1/` route; timing-safe compare; off by default.                                                                                                   | Tiny surface (one module, ~90 lines); no state, no sessions, no cookies, no storage; fail-closed at startup; works for curl/API clients today; no browser changes needed for the gate itself. | No per-user identity; token is bearer (whoever holds it is the operator); browser UI cannot call the API while the gate is on (no token store in the browser — by design, see §6); rotation is manual; does not stop another process running as the same OS user from reading the token from the environment. | **Adopted for this increment.** The smallest mechanism that actually verifies something.                                         |
| **B. Session cookie + login form (deferred, D-2)**  | Operator sets a password (via env or a first-run setup), logs in through a form, receives a random session cookie (HttpOnly, SameSite=Strict, loopback-only); server keeps an in-memory session table with expiry and logout; static files gated too. | Browser UI keeps working while authenticated; logout and expiry exist; the token never appears in JS.                                                                                         | Real session-state complexity: session storage, expiry, rotation, CSRF, logout, password setup/change, lockout, and a login page that must itself be reviewed. A password is weaker than a 32+ char token unless generated. Needs its own design review and browser tests.                                    | **Deferred.** The right next step if the owner wants the browser UI usable with the gate on. Not approximated in this increment. |
| **C. Client certificates / mTLS (deferred, D-3)**   | The server requires a client certificate issued by a local CA the operator controls.                                                                                                                                                                  | Strongest local authentication; no shared secret to phish from a page.                                                                                                                        | Certificate issuance, distribution to the browser, renewal and revocation are heavy for a single-user local tool; browsers make client-cert UX painful; the server would need TLS termination.                                                                                                                | **Deferred.** Revisit only if the dashboard ever needs non-browser API clients with strong identity.                             |
| **D. OS-user / reverse-proxy auth (deferred, D-4)** | Rely on the OS (Unix socket with peer credentials) or a local reverse proxy (e.g. an authenticating proxy on loopback) to identify the caller.                                                                                                        | No secret to manage in the dashboard; the OS already knows who the caller is.                                                                                                                 | Ties the dashboard to one OS/proxy setup; Unix-socket peer credentials do not work for browser fetch; adds a deployment component the operator must run and secure.                                                                                                                                           | **Deferred.** Attractive for API-only use; incompatible with the current browser UI without a proxy.                             |
| **E. Do nothing (rejected)**                        | Keep loopback-only as the sole boundary.                                                                                                                                                                                                              | Zero work, zero new risk of a broken auth implementation.                                                                                                                                     | Leaves T1 and T2 unaddressed and makes T3 catastrophic: one misconfiguration exposes everything with no credential.                                                                                                                                                                                           | **Rejected as the end state.** Loopback-only remains the foundation, but it is not authentication.                               |

## 5. Route protection (what is gated, what is not)

| Surface                                                                                                                | Gated by the operator token | Why                                                                                                                                                                                                                                                                                                    |
| ---------------------------------------------------------------------------------------------------------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/v1/auth/status`                                                                                              | No — loopback-only only     | It returns only `{ operatorAuthEnabled: true/false }`, so the UI can display the state. It reveals no data and no token.                                                                                                                                                                               |
| Every other `/api/v1/` route (workspace SQLite API, backtesting datasets/import/runs/paper-portfolios/backups/restore) | **Yes, when enabled**       | These read or mutate household data. The check runs before any data route, so an unauthenticated caller learns nothing about the workspace (401, not 404/503).                                                                                                                                         |
| Static files (`/`, `index.html`, `*.js`, `*.css`)                                                                      | **No**                      | The dashboard HTML/JS/CSS contain no household data. Gating static files without a browser session (option B) would break the UI without adding data protection: the API is the data boundary. This is a deliberate, documented limitation, not an oversight.                                          |
| Browser local storage                                                                                                  | No (cannot be)              | The workspace in `localStorage` is readable by any script running in the dashboard origin; the token gate protects the _server_ API, not the browser store. A malicious page in another origin cannot read it (same-origin policy); a script injected into the dashboard origin already owns the page. |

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
  at least 32 characters with no whitespace, otherwise the server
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

What this increment does **not** do: it does not add a login form, a
session, a user account, a password, a cookie, logout, expiry,
lockout, per-user permissions, an audit log, TLS, or any change to
the loopback binding. Browser dashboard forms (paper portfolio,
simulation runs, SQLite save) call the API without a token, so while
the gate is on those browser flows receive 401 and the operator uses
an API client with the Bearer token instead. That degradation is
intentional and stated in the UI status line; making the browser UI
work with the gate on is option B (D-2), not this increment.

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
  logs, error messages, URLs or reports.
- **No multi-user or role system** in this increment: one operator,
  one token. Roles, per-user audit and account management are a
  separate product decision.
- **No silent fallback.** If the gate is configured but broken, the
  server refuses to start or refuses API access. It never starts
  unprotected "temporarily".

## 9. Open decisions for the owner

| #   | Decision                                                                                                                       | Why the owner decides it                                                                                                                               |
| --- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| D-1 | Is the operator-token gate (§6) the accepted authentication for the local dashboard, enabled by default-off opt-in?            | It is the only auth mechanism in the code. If the owner wants it on by default, that is a behaviour change for every operator start.                   |
| D-2 | Should the browser UI work while the gate is on — i.e. build option B (session cookie + login form)?                           | Decides whether the gate is API-clients-only (current) or the normal way the dashboard is used. Needs a session design, CSRF review and browser tests. |
| D-3 | Is client-certificate (mTLS) authentication wanted for API clients?                                                            | Only relevant if strong non-browser client identity is needed; heavy operational cost.                                                                 |
| D-4 | Should OS-user / reverse-proxy authentication be supported for API-only use?                                                   | Ties the dashboard to a deployment shape; incompatible with the browser UI as built.                                                                   |
| D-5 | Token lifecycle: who generates/rotates the token, how often, and where is it kept (operator-managed file, OS keychain, other)? | The dashboard deliberately does not manage the token; the operator's storage choice is a security decision.                                            |
| D-6 | Is any non-loopback access ever acceptable (LAN, tunnel, hosted), and under what auth + TLS conditions?                        | Default answer is no. Any yes needs a separate design and review; the gate alone never justifies it.                                                   |

Until D-1 is approved, the gate stays off by default and the
dashboard's stated boundary remains loopback-only with no login.
Until D-2 is approved, no login form or session code is written.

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
  status element and module script exist, the module reads only
  `/api/v1/auth/status` and never touches a token, storage or an
  `Authorization` header.
