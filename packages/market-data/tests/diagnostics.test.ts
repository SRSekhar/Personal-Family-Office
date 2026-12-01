import { describe, expect, it } from 'vitest';

import { createAlphaVantageProvider } from '../src/alpha-vantage.js';
import type { MarketDataProviderDescriptor } from '../src/contracts.js';
import { buildMarketDataStatus, describeProviderHealth } from '../src/diagnostics.js';
import { MarketDataProviderError } from '../src/execution.js';
import { createNseBhavcopyProvider } from '../src/nse-bhavcopy.js';
import type { MarketDataProvider, MarketDataProviderHealthStatus } from '../src/provider.js';
import { createMarketDataProviderRegistry } from '../src/registry.js';
import { createMarketDataService } from '../src/service.js';
import type { MarketDataHttpTransport } from '../src/transport.js';

// All responses are fixtures: no live call is made, no real API key
// is used, and the NSE health check performs no network at all.

const QUOTE_JSON = JSON.stringify({
    'Global Quote': {
        '01. symbol': 'RELIANCE.BSE',
        '02. open': '1382.6000',
        '03. high': '1390.0000',
        '04. low': '1375.0000',
        '05. price': '1385.2500',
        '06. volume': '1234567',
        '07. latest trading day': '2026-11-30',
        '08. previous close': '1382.6000',
        '09. change': '2.6500',
        '10. change percent': '0.1917%',
    },
});

const RATE_LIMIT_JSON = JSON.stringify({
    Note: 'Thank you for using Alpha Vantage! Our standard API rate limit is 25 requests per day.',
});

const INVALID_KEY_JSON = JSON.stringify({
    'Error Message': 'Invalid API key. Please retry or visit the documentation.',
});

function routingTransport(routes: Readonly<Record<string, string>>): MarketDataHttpTransport {
    return {
        fetchText(url: string, signal: AbortSignal): Promise<{ status: number; body: string }> {
            if (signal.aborted) {
                return Promise.reject(new MarketDataProviderError('cancelled'));
            }
            const parsed = new URL(url);
            const key = `${parsed.searchParams.get('function') ?? ''}:${parsed.searchParams.get('symbol') ?? ''}`;
            const body = routes[key];
            if (body === undefined) {
                return Promise.reject(new MarketDataProviderError('not-found'));
            }
            return Promise.resolve({ status: 200, body });
        },
    };
}

function alphaVantage(routes: Readonly<Record<string, string>>): MarketDataProvider {
    return createAlphaVantageProvider({
        transport: routingTransport(routes),
        apiKey: 'fixture-key-never-sent',
        now: () => '2026-12-01T00:00:00.000Z',
    });
}

function requireHealth(provider: MarketDataProvider): NonNullable<MarketDataProvider['checkHealth']> {
    if (provider.checkHealth === undefined) {
        throw new Error('Provider is missing checkHealth.');
    }
    return provider.checkHealth;
}

const STUB_DESCRIPTOR: MarketDataProviderDescriptor = {
    id: 'stub-provider',
    name: 'Stub Provider',
    version: '1.0.0',
    documentationUrl: 'https://example.invalid/docs',
    termsUrl: 'https://example.invalid/terms',
    licenseName: 'Stub licence',
    attributionText: 'Stub provider',
    capabilities: [],
};

function stubProvider(
    id: string,
    checkHealth?: MarketDataProvider['checkHealth'],
): MarketDataProvider {
    return {
        descriptor: { ...STUB_DESCRIPTOR, id },
        ...(checkHealth === undefined ? {} : { checkHealth }),
    };
}

describe('Alpha Vantage health check', () => {
    it('reports healthy when the probe quote returns a price', async () => {
        const health = await requireHealth(alphaVantage({ 'GLOBAL_QUOTE:RELIANCE.BSE': QUOTE_JSON }))();
        expect(health.providerId).toBe('alpha-vantage');
        expect(health.status).toBe('healthy');
        expect(health.checkedAt).toBe('2026-12-01T00:00:00.000Z');
        expect(health.latencyMs).toBeGreaterThanOrEqual(0);
        expect(health.detail).not.toContain('fixture-key');
    });

    it('reports degraded, not unavailable, when the provider rate-limits the probe', async () => {
        const health = await requireHealth(alphaVantage({ 'GLOBAL_QUOTE:RELIANCE.BSE': RATE_LIMIT_JSON }))();
        expect(health.status).toBe('degraded');
        expect(health.detail).toMatch(/rate limit/i);
    });

    it('reports unavailable and names the key when the provider rejects the API key', async () => {
        const health = await requireHealth(alphaVantage({ 'GLOBAL_QUOTE:RELIANCE.BSE': INVALID_KEY_JSON }))();
        expect(health.status).toBe('unavailable');
        expect(health.detail).toMatch(/rejected the API key/i);
        expect(health.detail).not.toContain('fixture-key');
    });

    it('reports unavailable when the probe returns no quote record, and never throws', async () => {
        const health = await requireHealth(alphaVantage({ 'GLOBAL_QUOTE:RELIANCE.BSE': '{}' }))();
        expect(health.status).toBe('unavailable');
        const failingTransport: MarketDataHttpTransport = {
            fetchText(): Promise<{ status: number; body: string }> {
                return Promise.reject(new Error('network is down'));
            },
        };
        const failing = createAlphaVantageProvider({
            transport: failingTransport,
            apiKey: 'fixture-key-never-sent',
            now: () => '2026-12-01T00:00:00.000Z',
        });
        await expect(requireHealth(failing)()).resolves.toMatchObject({ status: 'unavailable' });
    });
});

describe('NSE bhavcopy health check', () => {
    it('reports not-configured without touching the network and names the restriction', async () => {
        const transport: MarketDataHttpTransport = {
            fetchText(): Promise<{ status: number; body: string }> {
                throw new Error('NSE health check must not make a network call.');
            },
        };
        const provider = createNseBhavcopyProvider({
            transport,
            now: () => '2026-12-01T00:00:00.000Z',
        });
        const health = await requireHealth(provider)();
        expect(health.providerId).toBe('nse-bhavcopy');
        expect(health.status).toBe('not-configured');
        expect(health.detail).toContain('D-M6-MD-1');
        expect(health.detail).toMatch(/restricted/i);
    });
});

describe('service checkProviderHealth', () => {
    it('returns not-supported for a provider with no health check', async () => {
        const registry = createMarketDataProviderRegistry();
        registry.register(stubProvider('no-check'));
        const service = createMarketDataService(registry);
        const health = await service.checkProviderHealth('no-check');
        expect(health).toMatchObject({ providerId: 'no-check', status: 'not-supported' });
    });

    it('converts a throwing health check into unavailable instead of failing', async () => {
        const registry = createMarketDataProviderRegistry();
        registry.register(
            stubProvider('throwing', () => Promise.reject(new Error('boom'))),
        );
        const service = createMarketDataService(registry);
        await expect(service.checkProviderHealth('throwing')).resolves.toMatchObject({
            providerId: 'throwing',
            status: 'unavailable',
        });
    });

    it('refuses an unknown provider id', async () => {
        const service = createMarketDataService(createMarketDataProviderRegistry());
        await expect(service.checkProviderHealth('no-such-provider')).rejects.toThrow(
            /No market-data provider 'no-such-provider' is registered/,
        );
    });
});

describe('buildMarketDataStatus', () => {
    it('reports none-registered with no providers and healthy only when all are healthy', () => {
        const empty = createMarketDataService(createMarketDataProviderRegistry());
        expect(buildMarketDataStatus(empty).overall).toBe('none-registered');

        const registry = createMarketDataProviderRegistry();
        registry.register(stubProvider('a'));
        registry.register(stubProvider('b'));
        const service = createMarketDataService(registry);
        expect(buildMarketDataStatus(service).overall).toBe('not-configured');
        const healthy: MarketDataProviderHealthStatus[] = [
            { providerId: 'a', status: 'healthy', detail: 'ok', checkedAt: '2026-12-01T00:00:00.000Z' },
            { providerId: 'b', status: 'healthy', detail: 'ok', checkedAt: '2026-12-01T00:00:00.000Z' },
        ];
        expect(buildMarketDataStatus(service, healthy).overall).toBe('healthy');
        expect(buildMarketDataStatus(service, healthy).providers).toHaveLength(2);
    });

    it('reports degraded when any provider is unavailable or degraded', () => {
        const registry = createMarketDataProviderRegistry();
        registry.register(stubProvider('a'));
        registry.register(stubProvider('b'));
        const service = createMarketDataService(registry);
        const mixed: MarketDataProviderHealthStatus[] = [
            { providerId: 'a', status: 'healthy', detail: 'ok', checkedAt: '2026-12-01T00:00:00.000Z' },
            { providerId: 'b', status: 'degraded', detail: 'rate limited', checkedAt: '2026-12-01T00:00:00.000Z' },
        ];
        expect(buildMarketDataStatus(service, mixed).overall).toBe('degraded');
    });

    it('carries the provider licence and terms into the operator view', () => {
        const registry = createMarketDataProviderRegistry();
        registry.register(stubProvider('a'));
        const report = buildMarketDataStatus(createMarketDataService(registry));
        expect(report.providers[0]).toMatchObject({
            id: 'a',
            licenseName: 'Stub licence',
            termsUrl: 'https://example.invalid/terms',
        });
    });
});

describe('describeProviderHealth', () => {
    it('names the provider and its state in plain language', () => {
        expect(
            describeProviderHealth({ providerId: 'a', status: 'healthy', detail: 'ok', checkedAt: '2026-12-01T00:00:00.000Z' }),
        ).toBe("Provider 'a' is healthy: ok");
        expect(
            describeProviderHealth({ providerId: 'a', status: 'not-configured', detail: 'needs a key', checkedAt: '2026-12-01T00:00:00.000Z' }),
        ).toBe("Provider 'a' is not configured: needs a key");
    });
});
