import { MarketDataProviderError } from './execution.js';

/**
 * Market-data HTTP transport (IPM-06 provider integration seam).
 *
 * A provider never calls the network directly. It receives a
 * `MarketDataHttpTransport` from its host, so tests run against
 * fixtures, no request happens at import/startup, and the host
 * controls headers, credentials (none are used by the providers in
 * this package) and the underlying fetch implementation. The
 * transport returns the response body as text; binary payloads
 * (notably ZIP bhavcopies) are deliberately out of scope — the
 * providers implemented here use plain-CSV public files only, so no
 * archive dependency is introduced.
 *
 * No transport in this package performs scheduled polling or
 * automatic refresh. A host invokes a provider explicitly; how often
 * it does so is the host's decision, and for NSE files it is
 * constrained by NSE's Terms of Use — see
 * `docs/architecture/IPM-06-PROVIDER-REVIEW-NSE-BHAVCOPY.md`.
 */

export interface MarketDataHttpResponse {
    readonly status: number;
    readonly body: string;
}

export interface MarketDataHttpTransport {
    fetchText(url: string, signal: AbortSignal): Promise<MarketDataHttpResponse>;
}

/**
 * Hard cap on a provider response body, enforced while streaming:
 * the reader is cancelled as soon as the cap is exceeded, so a
 * hostile or broken endpoint cannot exhaust memory with an unbounded
 * body. 32 MiB is far above a daily bhavcopy/equity-list CSV or an
 * Alpha Vantage daily series.
 */
export const MARKET_DATA_MAX_BODY_BYTES = 32 * 1024 * 1024;

/** Map an HTTP status to the provider error code for that failure. No URL or body is ever surfaced. */
export function mapHttpStatusToProviderError(status: number): MarketDataProviderError {
    if (status === 404) {
        return new MarketDataProviderError('not-found');
    }
    if (status === 429) {
        return new MarketDataProviderError('rate-limited');
    }
    if (status === 401) {
        return new MarketDataProviderError('unauthorized');
    }
    if (status === 403) {
        return new MarketDataProviderError('forbidden');
    }
    if (status >= 400 && status < 500) {
        return new MarketDataProviderError('invalid-request');
    }
    if (status >= 500) {
        return new MarketDataProviderError('unavailable');
    }
    return new MarketDataProviderError('unknown');
}

/**
 * Build a transport over the platform `fetch` (Node 18+ / browsers).
 * `fetchImpl` defaults to `globalThis.fetch`; a host may supply its
 * own implementation (for example one that adds a proxy). The
 * transport identifies the client honestly in User-Agent so the
 * provider can see who is retrieving its public files, and accepts
 * CSV or plain text only.
 */
export function createFetchTransport(
    fetchImpl?: typeof fetch,
    maxBodyBytes: number = MARKET_DATA_MAX_BODY_BYTES,
): MarketDataHttpTransport {
    if (fetchImpl !== undefined && typeof fetchImpl !== 'function') {
        throw new RangeError('Market-data HTTP transport requires a fetch implementation.');
    }
    if (!Number.isSafeInteger(maxBodyBytes) || maxBodyBytes < 1) {
        throw new RangeError('Market-data HTTP transport body cap must be a positive integer.');
    }
    const resolved = fetchImpl ?? globalThis.fetch;
    if (typeof resolved !== 'function') {
        throw new RangeError('Market-data HTTP transport requires a fetch implementation.');
    }
    const impl = resolved;
    return {
        async fetchText(url: string, signal: AbortSignal): Promise<MarketDataHttpResponse> {
            let response: Response;
            try {
                response = await impl(url, {
                    method: 'GET',
                    signal,
                    // Never follow a redirect: provider files live at
                    // fixed URLs, and silently following one would
                    // fetch from an origin the host never approved
                    // (and could downgrade or loop). A redirect is a
                    // provider failure, surfaced as such.
                    redirect: 'error',
                    headers: {
                        Accept: 'text/csv,text/plain,*/*',
                        'User-Agent': 'PFO-OS market-data (explicit owner-invoked retrieval)',
                    },
                });
            } catch (error) {
                if (error instanceof MarketDataProviderError) {
                    throw error;
                }
                if (error instanceof Error && error.name === 'AbortError') {
                    throw new MarketDataProviderError('cancelled');
                }
                throw new MarketDataProviderError('unavailable');
            }
            if (!response.ok) {
                // Release the connection; the error body is never read.
                await response.body?.cancel().catch(() => undefined);
                throw mapHttpStatusToProviderError(response.status);
            }
            return { status: response.status, body: await readBodyCapped(response, maxBodyBytes) };
        },
    };
}

/**
 * Read a response body as UTF-8 text under a byte cap, streaming:
 * chunks are counted as they arrive and the stream is cancelled the
 * moment the cap is exceeded, so memory stays bounded by the cap
 * plus one chunk regardless of what the endpoint sends. A declared
 * Content-Length over the cap is refused before reading. Bodies
 * without a readable stream (test doubles) fall back to `text()`
 * with the same cap applied to the encoded length.
 */
async function readBodyCapped(response: Response, maxBodyBytes: number): Promise<string> {
    // Host-supplied fetch doubles may omit headers entirely.
    const headers = response.headers as Headers | undefined;
    const declared = headers?.get('content-length');
    if (declared !== null && declared !== undefined) {
        const declaredBytes = Number(declared);
        if (Number.isSafeInteger(declaredBytes) && declaredBytes > maxBodyBytes) {
            await response.body?.cancel().catch(() => undefined);
            throw new MarketDataProviderError('unknown');
        }
    }
    const stream = response.body;
    if (!stream || typeof stream.getReader !== 'function') {
        const text = await response.text();
        if (new TextEncoder().encode(text).byteLength > maxBodyBytes) {
            throw new MarketDataProviderError('unknown');
        }
        return text;
    }
    const reader: ReadableStreamDefaultReader<Uint8Array> = stream.getReader();
    const decoder = new TextDecoder('utf-8');
    let total = 0;
    let body = '';
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) {
                break;
            }
            total += value.byteLength;
            if (total > maxBodyBytes) {
                await reader.cancel().catch(() => undefined);
                throw new MarketDataProviderError('unknown');
            }
            body += decoder.decode(value, { stream: true });
        }
    } catch (error) {
        if (error instanceof MarketDataProviderError) {
            throw error;
        }
        if (error instanceof Error && error.name === 'AbortError') {
            throw new MarketDataProviderError('cancelled');
        }
        throw new MarketDataProviderError('unavailable');
    } finally {
        reader.releaseLock();
    }
    body += decoder.decode();
    return body;
}
