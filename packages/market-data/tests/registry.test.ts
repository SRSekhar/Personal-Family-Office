import { describe, expect, it } from 'vitest';

import { createNseBhavcopyProvider } from '../src/nse-bhavcopy.js';
import type { MarketDataProvider } from '../src/provider.js';
import { createMarketDataProviderRegistry } from '../src/registry.js';

const stubTransport = {
    fetchText(): Promise<{ status: number; body: string }> {
        return Promise.resolve({ status: 200, body: '' });
    },
};

function nseProvider(): MarketDataProvider {
    return createNseBhavcopyProvider({ transport: stubTransport });
}

describe('market-data provider registry', () => {
    it('registers, lists and resolves a provider by id, with no default', () => {
        const registry = createMarketDataProviderRegistry();
        expect(registry.size).toBe(0);
        expect(registry.has('nse-bhavcopy')).toBe(false);
        expect(() => registry.get('nse-bhavcopy')).toThrow(/explicitly registered/i);
        registry.register(nseProvider());
        expect(registry.size).toBe(1);
        expect(registry.has('nse-bhavcopy')).toBe(true);
        expect(registry.get('nse-bhavcopy').descriptor.id).toBe('nse-bhavcopy');
        expect(registry.list()).toHaveLength(1);
        expect(registry.list()[0]?.name).toContain('NSE Bhavcopy');
    });

    it('rejects a duplicate provider id and an invalid provider', () => {
        const registry = createMarketDataProviderRegistry();
        registry.register(nseProvider());
        expect(() => {
            registry.register(nseProvider());
        }).toThrow(/already registered/i);
        expect(() => {
            registry.register({
                descriptor: {
                    id: 'bad-provider',
                    name: 'Bad',
                    version: '1.0.0',
                    documentationUrl: 'http://example.test/docs',
                    termsUrl: 'https://example.test/terms',
                    licenseName: 'Test',
                    attributionText: 'Test',
                    capabilities: [],
                },
            });
        }).toThrow(/HTTPS/i);
    });

    it('rejects an unknown provider id on lookup', () => {
        const registry = createMarketDataProviderRegistry();
        registry.register(nseProvider());
        expect(() => registry.get('stooq')).toThrow(/No market-data provider 'stooq'/);
    });
});
