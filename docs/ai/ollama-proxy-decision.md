# Ollama proxy decision (owner ruling 6A, 2026-12-21)

## Decision

Local Ollama commentary goes through a **server-side proxy** on the
loopback dashboard server (`POST /api/v1/ai/ollama/generate`,
`scripts/dashboard/ollama-proxy.mjs`). The browser never calls
Ollama directly.

## Why

The dashboard Content-Security-Policy is `connect-src 'self'`.
Calling `http://127.0.0.1:11434` from the page would require
widening CSP to a local model port, letting any script on the page
reach local services. The proxy keeps CSP unchanged: the browser
posts same-origin, the server forwards.

## Gates (all fail-closed)

1. **Server activation:** `PFO_OLLAMA_PROXY_ENABLED` must be exactly
   `true` in the dashboard server environment. Default off; the
   route answers 503 and makes zero upstream calls.
2. **Per-request owner activation:** each request must carry
   `ownerApprovedActivation: true` (the owner selecting Ollama and
   generating in the UI).
3. **Endpoint pinning:** the upstream endpoint comes only from
   server configuration (`PFO_OLLAMA_ENDPOINT`, default
   `http://127.0.0.1:11434`), must be a credential-free loopback
   origin, and the request's stated endpoint must match it exactly.
   The client can never point the proxy at another host/port — no
   SSRF surface, no external exposure.
4. **Optional model pin:** `PFO_OLLAMA_MODEL`, when set, is the only
   model that may be requested.
5. **Request validation:** exact field set, bounded model id,
   bounded system/prompt text, 256 KiB body cap, JSON only,
   same-origin + loopback-Host checks, operator-auth gate when
   enabled.
6. **Upstream bounds:** timeout `PFO_OLLAMA_TIMEOUT_MS`
   (1000–300000, default 120000), redirects refused, 2 MB response
   cap, `done_reason` must be `stop`, streaming off.
7. **No prompt logging:** audit records outcome/model/status only.

## Operator setup

```bash
export PFO_OLLAMA_PROXY_ENABLED=true
export PFO_OLLAMA_ENDPOINT=http://127.0.0.1:11434   # optional, this is the default
export PFO_OLLAMA_MODEL=llama3.1                     # optional pin
export PFO_OLLAMA_TIMEOUT_MS=120000                  # optional
pnpm dashboard:serve
```

The startup banner states whether the proxy is enabled. In the
dashboard, select Ollama, enter the same endpoint and model, and
generate. A mismatch is refused with the reason, never silently
rerouted.

## Non-goals

- No hosted-provider traffic through this route; Gemini/Muse/Claude
  remain separately gated and are not activated by this ruling.
- No credentials: Ollama local servers take none, and
  credential-shaped request fields are refused by the exact-field
  validation.
- Commentary remains advisory only and passes the existing
  fabrication guard before persistence.
