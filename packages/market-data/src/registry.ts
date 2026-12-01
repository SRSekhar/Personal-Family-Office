import type { MarketDataProviderDescriptor } from './contracts.js';
import type { MarketDataProvider } from './provider.js';
import { validateMarketDataProvider } from './provider.js';

/**
 * Explicit market-data provider registry (IPM-06).
 *
 * There is no default provider and no auto-registration: a host
 * constructs a provider, registers it here by its descriptor id,
 * and looks it up by that id when it needs it. Registration
 * validates the provider (disclosure + declared capabilities match
 * implementations) and rejects a duplicate id, so two providers
 * can never silently shadow each other. Unregistering is not
 * supported — a registry is built once for a host session; a
 * different set of providers is a new registry.
 */
export interface MarketDataProviderRegistry {
    readonly size: number;
    register(provider: MarketDataProvider): void;
    has(providerId: string): boolean;
    get(providerId: string): MarketDataProvider;
    list(): readonly MarketDataProviderDescriptor[];
}

export function createMarketDataProviderRegistry(): MarketDataProviderRegistry {
    const providers = new Map<string, MarketDataProvider>();
    return {
        get size(): number {
            return providers.size;
        },
        register(provider: MarketDataProvider): void {
            validateMarketDataProvider(provider);
            if (providers.has(provider.descriptor.id)) {
                throw new RangeError(
                    `Market-data provider '${provider.descriptor.id}' is already registered; provider ids must be unique.`,
                );
            }
            providers.set(provider.descriptor.id, provider);
        },
        has(providerId: string): boolean {
            return providers.has(providerId);
        },
        get(providerId: string): MarketDataProvider {
            const provider = providers.get(providerId);
            if (provider === undefined) {
                throw new RangeError(
                    `No market-data provider '${providerId}' is registered; a provider must be explicitly registered before use.`,
                );
            }
            return provider;
        },
        list(): readonly MarketDataProviderDescriptor[] {
            return [...providers.values()].map((provider) => provider.descriptor);
        },
    };
}
