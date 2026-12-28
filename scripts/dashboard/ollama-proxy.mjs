/**
 * Server-side Ollama proxy (owner ruling 6A, 2026-12-21).
 *
 * The browser never calls Ollama directly: the dashboard CSP is
 * `connect-src 'self'`, and widening it to a loopback model port
 * would let any script on the page reach local services. Instead
 * the browser posts to this same-origin route and the loopback
 * dashboard server forwards to a server-configured loopback Ollama
 * endpoint. No CSP weakening is needed or made.
 *
 * Gates, all fail-closed:
 * - Explicit activation: `PFO_OLLAMA_PROXY_ENABLED` must be exactly
 *   `true` in the server environment (the operator who starts the
 *   server), AND each request must carry
 *   `ownerApprovedActivation: true` (the owner selecting Ollama in
 *   the UI). Either missing refuses before any network call.
 * - The endpoint comes only from server configuration
 *   (`PFO_OLLAMA_ENDPOINT`, default http://127.0.0.1:11434), must be
 *   a credential-free loopback origin, and the request's stated
 *   endpoint must match it exactly — the client can never point the
 *   proxy at another host or port (no SSRF surface).
 * - Optional model pin (`PFO_OLLAMA_MODEL`): when set, only that
 *   model may be requested.
 * - Request validation: exact field set, bounded model id, bounded
 *   system/prompt text, no credential-shaped fields.
 * - Timeout (`PFO_OLLAMA_TIMEOUT_MS`, 1s..300s, default 120s),
 *   redirects refused, response size capped, done_reason checked.
 * Prompts and commentary are never logged here.
 */
import process from 'node:process';
import { URL } from 'node:url';
import { TextDecoder } from 'node:util';

export const OLLAMA_PROXY_PATH = '/api/v1/ai/ollama/generate';
export const OLLAMA_PROXY_BODY_LIMIT_BYTES = 256 * 1024;
export const OLLAMA_RESPONSE_LIMIT_BYTES = 2_000_000;
export const OLLAMA_DEFAULT_ENDPOINT = 'http://127.0.0.1:11434';
export const OLLAMA_DEFAULT_TIMEOUT_MS = 120_000;

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const MODEL_PATTERN = /^[A-Za-z0-9._:/-]+$/u;
const REQUEST_FIELDS = ['endpoint', 'model', 'ownerApprovedActivation', 'prompt', 'system'];

export class OllamaProxyError extends Error {
    constructor(statusCode, message) {
        super(message);
        this.statusCode = statusCode;
    }
}

function fail(statusCode, message) {
    throw new OllamaProxyError(statusCode, message);
}

/** Endpoint must be an explicit credential-free loopback origin. */
export function validateOllamaProxyEndpoint(endpoint) {
    if (typeof endpoint !== 'string' || endpoint.trim() === '') {
        fail(500, 'Ollama proxy endpoint is not configured.');
    }
    let url;
    try { url = new URL(endpoint.trim()); } catch {
        fail(500, 'Ollama proxy endpoint must be a valid URL.');
    }
    if (!['http:', 'https:'].includes(url.protocol)) {
        fail(500, 'Ollama proxy endpoint must use http or https.');
    }
    if (url.username || url.password) {
        fail(500, 'Ollama proxy endpoint must not contain credentials.');
    }
    if ((url.pathname !== '/' && url.pathname !== '') || url.search || url.hash) {
        fail(500, 'Ollama proxy endpoint must be an origin only (no path, query or fragment).');
    }
    if (!LOOPBACK_HOSTS.has(url.hostname)) {
        fail(500, 'Ollama proxy endpoint host is not loopback; private financial data must not leave the host.');
    }
    return url.toString().replace(/\/$/u, '');
}

function validateModelId(model, statusCode = 400) {
    if (typeof model !== 'string' || model.trim() === '' || model.trim().length > 128
        || !MODEL_PATTERN.test(model.trim())) {
        fail(statusCode, 'Ollama model id is invalid.');
    }
    return model.trim();
}

/**
 * Resolve proxy configuration from explicit options (tests) or the
 * server environment. Invalid configuration throws at startup —
 * a misconfigured proxy never starts half-open.
 */
export function parseOllamaProxyConfig(options = undefined, env = process.env) {
    const source = options ?? {
        enabled: env['PFO_OLLAMA_PROXY_ENABLED'],
        endpoint: env['PFO_OLLAMA_ENDPOINT'],
        model: env['PFO_OLLAMA_MODEL'],
        timeoutMs: env['PFO_OLLAMA_TIMEOUT_MS'],
    };
    if (!source || typeof source !== 'object' || Array.isArray(source)) {
        fail(500, 'Ollama proxy configuration must be an object.');
    }
    for (const key of Object.keys(source)) {
        if (!['enabled', 'endpoint', 'model', 'timeoutMs', 'fetchImpl'].includes(key)) {
            fail(500, `Unknown Ollama proxy configuration field "${key}".`);
        }
    }
    let enabled;
    if (source.enabled === undefined || source.enabled === false || source.enabled === 'false') {
        enabled = false;
    } else if (source.enabled === true || source.enabled === 'true') {
        enabled = true;
    } else {
        fail(500, 'PFO_OLLAMA_PROXY_ENABLED must be exactly "true" or "false".');
    }
    const endpoint = validateOllamaProxyEndpoint(
        source.endpoint === undefined || source.endpoint === null || source.endpoint === ''
            ? OLLAMA_DEFAULT_ENDPOINT
            : source.endpoint,
    );
    const model = source.model === undefined || source.model === null || source.model === ''
        ? null
        : validateModelId(source.model, 500);
    let timeoutMs = OLLAMA_DEFAULT_TIMEOUT_MS;
    if (source.timeoutMs !== undefined && source.timeoutMs !== null && source.timeoutMs !== '') {
        const parsed = typeof source.timeoutMs === 'number'
            ? source.timeoutMs
            : (/^\d+$/u.test(String(source.timeoutMs).trim())
                ? Number(String(source.timeoutMs).trim())
                : NaN);
        if (!Number.isInteger(parsed) || parsed < 1_000 || parsed > 300_000) {
            fail(500, 'PFO_OLLAMA_TIMEOUT_MS must be an integer between 1000 and 300000.');
        }
        timeoutMs = parsed;
    }
    const fetchImpl = source.fetchImpl ?? null;
    if (fetchImpl !== null && typeof fetchImpl !== 'function') {
        fail(500, 'Ollama proxy fetch implementation must be a function.');
    }
    return Object.freeze({ enabled, endpoint, model, timeoutMs, fetchImpl });
}

/** Validate one proxy request body against the resolved config. */
export function validateOllamaProxyRequest(body, config) {
    if (!config.enabled) {
        fail(503, 'Ollama proxy is not activated. Set PFO_OLLAMA_PROXY_ENABLED=true on the dashboard server to enable local Ollama commentary.');
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
        fail(400, 'Ollama proxy request must be a JSON object.');
    }
    const fields = Object.keys(body).sort();
    if (fields.join(',') !== REQUEST_FIELDS.join(',')) {
        fail(400, `Ollama proxy request must contain exactly: ${REQUEST_FIELDS.join(', ')}.`);
    }
    if (body.ownerApprovedActivation !== true) {
        fail(403, 'Ollama commentary requires explicit owner activation for this request.');
    }
    let statedEndpoint;
    try {
        statedEndpoint = validateOllamaProxyEndpoint(body.endpoint);
    } catch {
        fail(400, 'Ollama endpoint must be an explicit credential-free loopback origin.');
    }
    if (statedEndpoint !== config.endpoint) {
        fail(403, 'Ollama endpoint does not match the server-configured loopback endpoint; the proxy never forwards to a client-chosen address.');
    }
    const model = validateModelId(body.model);
    if (config.model !== null && model !== config.model) {
        fail(403, 'Ollama model does not match the server-configured model pin.');
    }
    for (const [field, limit] of [['system', 16_384], ['prompt', 131_072]]) {
        if (typeof body[field] !== 'string' || body[field].trim() === ''
            || body[field].length > limit) {
            fail(400, `Ollama ${field} text must be a non-empty string of at most ${limit} characters.`);
        }
    }
    return { model, system: body.system, prompt: body.prompt };
}

/**
 * Forward one validated request to the configured loopback Ollama
 * server. Returns { response, doneReason, model } or throws
 * OllamaProxyError with an HTTP status. Never logs prompt content.
 */
export async function runOllamaProxy(body, config) {
    const { model, system, prompt } = validateOllamaProxyRequest(body, config);
    const doFetch = config.fetchImpl ?? globalThis.fetch;
    if (typeof doFetch !== 'function') {
        fail(503, 'No fetch implementation is available for the local Ollama server.');
    }
    let response;
    try {
        response = await doFetch(`${config.endpoint}/api/generate`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ model, system, prompt, stream: false }),
            redirect: 'error',
            signal: globalThis.AbortSignal.timeout(config.timeoutMs),
        });
    } catch (error) {
        if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
            fail(504, `Ollama server did not answer within ${config.timeoutMs} ms; no explanation is presented.`);
        }
        fail(502, 'Ollama server could not be reached. Is the local Ollama server running?');
    }
    if (!response.ok) {
        fail(502, `Ollama server answered ${response.status}; no explanation is presented.`);
    }
    // Stream under the cap: buffering the whole body first and only
    // then checking its length would let a misbehaving local server
    // force unbounded memory before the cap ever applied.
    let rawBody;
    if (response.body && typeof response.body.getReader === 'function') {
        const reader = response.body.getReader();
        const chunks = [];
        let totalBytes = 0;
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            totalBytes += value.byteLength;
            if (totalBytes > OLLAMA_RESPONSE_LIMIT_BYTES) {
                await reader.cancel().catch(() => {});
                fail(502, 'Ollama response exceeds the size cap; no explanation is presented.');
            }
            chunks.push(value);
        }
        const merged = new Uint8Array(totalBytes);
        let offset = 0;
        for (const chunk of chunks) {
            merged.set(chunk, offset);
            offset += chunk.byteLength;
        }
        rawBody = new TextDecoder().decode(merged);
    } else if (typeof response.text === 'function') {
        rawBody = await response.text();
        if (rawBody.length > OLLAMA_RESPONSE_LIMIT_BYTES) {
            fail(502, 'Ollama response exceeds the size cap; no explanation is presented.');
        }
    } else {
        rawBody = JSON.stringify(await response.json());
        if (rawBody.length > OLLAMA_RESPONSE_LIMIT_BYTES) {
            fail(502, 'Ollama response exceeds the size cap; no explanation is presented.');
        }
    }
    let parsed;
    try { parsed = JSON.parse(rawBody); } catch {
        fail(502, 'Ollama returned invalid JSON; no explanation is presented.');
    }
    if (typeof parsed?.response !== 'string' || parsed.response.trim() === '') {
        fail(502, 'Ollama server returned no commentary; no explanation is presented.');
    }
    if (parsed.done_reason !== undefined && parsed.done_reason !== 'stop') {
        fail(502, 'Ollama did not complete normally; no explanation is presented.');
    }
    if (parsed.model !== undefined && parsed.model !== model) {
        fail(502, 'Ollama answered from a different model than requested; no explanation is presented.');
    }
    // A missing done_reason is reported as null, never fabricated
    // as a normal 'stop' completion.
    return { response: parsed.response.trim(), doneReason: parsed.done_reason ?? null, model };
}
