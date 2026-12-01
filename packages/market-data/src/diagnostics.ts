import type { MarketDataCapabilityName, MarketDataProviderDescriptor } from './contracts.js';
import type { MarketDataProviderHealthStatus } from './provider.js';
import type { MarketDataService } from './service.js';

/**
 * Operator view of one registered provider: its descriptor (what
 * it offers and under which licence) plus the latest health check,
 * when one has been run. No credentials, keys or licence documents
 * are ever included.
 */
export interface MarketDataProviderStatus {
    readonly id: string;
    readonly name: string;
    readonly version: string;
    readonly capabilities: readonly MarketDataCapabilityName[];
    readonly licenseName: string;
    readonly documentationUrl: string;
    readonly termsUrl: string;
    readonly attributionText: string;
    readonly health?: MarketDataProviderHealthStatus;
}

export type MarketDataOverallStatus = 'healthy' | 'degraded' | 'not-configured' | 'none-registered';

export interface MarketDataStatusReport {
    readonly providers: readonly MarketDataProviderStatus[];
    readonly overall: MarketDataOverallStatus;
    readonly selectedProviderId?: string;
}

function toProviderStatus(
    descriptor: MarketDataProviderDescriptor,
    health: MarketDataProviderHealthStatus | undefined,
): MarketDataProviderStatus {
    return {
        id: descriptor.id,
        name: descriptor.name,
        version: descriptor.version,
        capabilities: descriptor.capabilities,
        licenseName: descriptor.licenseName,
        documentationUrl: descriptor.documentationUrl,
        termsUrl: descriptor.termsUrl,
        attributionText: descriptor.attributionText,
        ...(health === undefined ? {} : { health }),
    };
}

/**
 * Build the operator status report for every registered provider.
 * `health` is the latest check per provider id, when one has been
 * run; a provider with no entry has simply not been checked yet.
 * Overall is `healthy` only when every provider checked healthy;
 * any `unavailable` or `degraded` health makes the whole report
 * `degraded`; anything else is `not-configured`.
 */
export function buildMarketDataStatus(
    service: MarketDataService,
    health: readonly MarketDataProviderHealthStatus[] = [],
): MarketDataStatusReport {
    const healthById = new Map(health.map((entry) => [entry.providerId, entry]));
    const providers = service.listProviders().map((descriptor) => toProviderStatus(descriptor, healthById.get(descriptor.id)));
    let overall: MarketDataOverallStatus;
    if (providers.length === 0) {
        overall = 'none-registered';
    } else if (providers.some((provider) => provider.health?.status === 'unavailable' || provider.health?.status === 'degraded')) {
        overall = 'degraded';
    } else if (providers.every((provider) => provider.health?.status === 'healthy')) {
        overall = 'healthy';
    } else {
        overall = 'not-configured';
    }
    const selectedProviderId = service.providerId;
    return {
        providers,
        overall,
        ...(selectedProviderId === undefined ? {} : { selectedProviderId }),
    };
}

/** One plain-language line for a provider's health, safe to show to an operator. */
export function describeProviderHealth(status: MarketDataProviderHealthStatus): string {
    switch (status.status) {
        case 'healthy':
            return `Provider '${status.providerId}' is healthy: ${status.detail}`;
        case 'degraded':
            return `Provider '${status.providerId}' answered but is degraded: ${status.detail}`;
        case 'unavailable':
            return `Provider '${status.providerId}' is unavailable: ${status.detail}`;
        case 'not-configured':
            return `Provider '${status.providerId}' is not configured: ${status.detail}`;
        case 'not-supported':
            return `Provider '${status.providerId}' has no health check: ${status.detail}`;
    }
}
