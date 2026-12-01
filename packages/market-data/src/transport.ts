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
export function createFetchTransport(fetchImpl?: typeof fetch): MarketDataHttpTransport {
    if (fetchImpl !== undefined && typeof fetchImpl !== 'function') {
        throw new RangeError('Market-data HTTP transport requires a fetch implementation.');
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
                throw mapHttpStatusToProviderError(response.status);
            }
            return { status: response.status, body: await response.text() };
        },
    };
}
