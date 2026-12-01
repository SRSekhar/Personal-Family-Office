import type {
    CorporateActionObservation,
    CorporateActionsRequest,
    FundamentalObservation,
    FundamentalsRequest,
    HistoricalBar,
    HistoricalBarsRequest,
    InstrumentIdentityCandidate,
    MarketDataProviderDescriptor,
    MarketDataResult,
    QuoteObservation,
    QuoteRequest,
    ResolveInstrumentRequest,
} from './contracts.js';
import { MarketDataProviderError, sanitizeMarketDataError } from './execution.js';
import type { MarketDataProviderErrorCode } from './execution.js';
import type { ProviderBarsFreshnessAssessment } from './freshness.js';
import { assessProviderBarsFreshness } from './freshness.js';
import type { ProviderBarQualityReport } from './price-quality.js';
import { checkProviderBars } from './price-quality.js';
import type { MarketDataProvider } from './provider.js';
import type { MarketDataProviderHealthStatus } from './provider.js';
import type { MarketDataProviderRegistry } from './registry.js';

/**
 * Provider-neutral market-data service (Mission 7, Agent 3).
 *
 * Portfolio and analytics code calls this service, never a
 * provider directly. The service holds a registry of explicitly
 * registered providers and one selected provider; switching
 * provider is a single `useProvider` call and changes nothing in
 * the calling code — the capability requests, result shapes and
 * provenance metadata are identical whatever provider answers.
 *
 * Switching is immutable: `useProvider` returns a new service
 * bound to the requested provider, so a caller holding the old
 * service keeps seeing the old provider. An unknown provider id
 * is refused (the registry throws), and a capability the selected
 * provider does not implement is refused with `unsupported`
 * rather than silently falling back to another provider — silent
 * fallback would mix provenance and licence positions.
 *
 * The service never invents data and never schedules retrieval:
 * every call is an explicit invocation by the caller.
 */

export interface InstrumentSearchCandidate extends InstrumentIdentityCandidate {
    readonly providerId: string;
}

export interface InstrumentSearchFailure {
    readonly providerId: string;
    readonly code: MarketDataProviderErrorCode;
}

export interface InstrumentSearchResult {
    readonly candidates: readonly InstrumentSearchCandidate[];
    /** Providers whose identity lookup failed; their candidates are absent, never guessed. */
    readonly failures: readonly InstrumentSearchFailure[];
}

export interface HistoricalBarsWithChecks {
    readonly result: MarketDataResult<readonly HistoricalBar[]>;
    /** Bar-level quality report: gaps are reported by the freshness assessment, defects here. */
    readonly quality: ProviderBarQualityReport;
    /** Present only when the caller supplied an expected session schedule. */
    readonly freshness?: ProviderBarsFreshnessAssessment;
}

export interface HistoricalBarsWithChecksOptions {
    /** Explicit expected session ends from a reviewed calendar; never inferred. */
    readonly expectedSessionEnds?: readonly string[];
    /** Reference time for the freshness assessment; defaults to now. */
    readonly asOf?: string;
}

export interface MarketDataService {
    /** The selected provider id, or undefined when none is selected. */
    readonly providerId: string | undefined;
    /** Descriptors of every registered provider. */
    listProviders(): readonly MarketDataProviderDescriptor[];
    /**
     * Health of one registered provider. Never throws for a
     * provider problem: a provider without a health check reports
     * `not-supported`, and a check that itself fails reports
     * `unavailable` with the safe error message. An unknown
     * provider id is refused (the registry throws).
     */
    checkProviderHealth(
        providerId: string,
        signal?: AbortSignal,
    ): Promise<MarketDataProviderHealthStatus>;
    /** A new service bound to the requested provider. Throws when the id is not registered. */
    useProvider(providerId: string): MarketDataService;
    /** The selected provider. Throws when none is selected. */
    selectedProvider(): MarketDataProvider;
    resolveInstrument(
        request: ResolveInstrumentRequest,
        signal: AbortSignal,
    ): Promise<MarketDataResult<readonly InstrumentIdentityCandidate[]>>;
    /** Identity search across every registered provider with that capability. */
    searchInstruments(
        request: ResolveInstrumentRequest,
        signal: AbortSignal,
    ): Promise<InstrumentSearchResult>;
    getQuote(
        request: QuoteRequest,
        signal: AbortSignal,
    ): Promise<MarketDataResult<QuoteObservation>>;
    getHistoricalBars(
        request: HistoricalBarsRequest,
        signal: AbortSignal,
    ): Promise<MarketDataResult<readonly HistoricalBar[]>>;
    /**
     * Historical bars plus the platform's quality checks on the
     * returned bars: OHLC/window/volume/duplicate/sorting defects
     * and, when an expected schedule is supplied, gap detection
     * against it. Defects are reported, never repaired or filled.
     */
    getHistoricalBarsWithChecks(
        request: HistoricalBarsRequest,
        signal: AbortSignal,
        options?: HistoricalBarsWithChecksOptions,
    ): Promise<HistoricalBarsWithChecks>;
    getFundamentals(
        request: FundamentalsRequest,
        signal: AbortSignal,
    ): Promise<MarketDataResult<readonly FundamentalObservation[]>>;
    getCorporateActions(
        request: CorporateActionsRequest,
        signal: AbortSignal,
    ): Promise<MarketDataResult<readonly CorporateActionObservation[]>>;
}

export interface MarketDataServiceOptions {
    /** Provider selected at construction; must be registered. */
    readonly defaultProviderId?: string;
}

function createService(
    registry: MarketDataProviderRegistry,
    providerId: string | undefined,
): MarketDataService {
    function selectedProvider(): MarketDataProvider {
        if (providerId === undefined) {
            throw new RangeError(
                'No market-data provider is selected; call useProvider with a registered provider id first.',
            );
        }
        return registry.get(providerId);
    }

    function requireCapability<K extends keyof MarketDataProvider>(
        capability: K,
    ): NonNullable<MarketDataProvider[K]> {
        const provider = selectedProvider();
        const implementation = provider[capability];
        if (implementation === undefined) {
            throw new MarketDataProviderError('unsupported');
        }
        return implementation;
    }

    return {
        get providerId(): string | undefined {
            return providerId;
        },
        listProviders(): readonly MarketDataProviderDescriptor[] {
            return registry.list();
        },
        async checkProviderHealth(
            providerId: string,
            signal?: AbortSignal,
        ): Promise<MarketDataProviderHealthStatus> {
            const provider = registry.get(providerId);
            const checkedAt = new Date().toISOString();
            if (provider.checkHealth === undefined) {
                return {
                    providerId,
                    status: 'not-supported',
                    detail: `Provider '${providerId}' implements no health check; its availability is unknown until a capability is called.`,
                    checkedAt,
                };
            }
            try {
                return await provider.checkHealth(signal);
            } catch (error) {
                return {
                    providerId,
                    status: 'unavailable',
                    detail: `Health check failed: ${sanitizeMarketDataError(error).message}`,
                    checkedAt,
                };
            }
        },
        useProvider(nextProviderId: string): MarketDataService {
            if (typeof nextProviderId !== 'string' || nextProviderId.trim().length === 0) {
                throw new RangeError('Market-data provider id must be a non-empty string.');
            }
            // Throws when the id is not registered — switching to an
            // unknown provider is refused, never a silent no-op.
            registry.get(nextProviderId);
            return createService(registry, nextProviderId);
        },
        selectedProvider,
        async resolveInstrument(
            request: ResolveInstrumentRequest,
            signal: AbortSignal,
        ): Promise<MarketDataResult<readonly InstrumentIdentityCandidate[]>> {
            return requireCapability('instrumentIdentity').resolveInstrument(request, signal);
        },
        async searchInstruments(
            request: ResolveInstrumentRequest,
            signal: AbortSignal,
        ): Promise<InstrumentSearchResult> {
            const candidates: InstrumentSearchCandidate[] = [];
            const failures: InstrumentSearchFailure[] = [];
            for (const descriptor of registry.list()) {
                const provider = registry.get(descriptor.id);
                if (provider.instrumentIdentity === undefined) {
                    continue;
                }
                try {
                    const found = await provider.instrumentIdentity.resolveInstrument(
                        request,
                        signal,
                    );
                    for (const candidate of found.data) {
                        candidates.push({ ...candidate, providerId: descriptor.id });
                    }
                } catch (error) {
                    failures.push({
                        providerId: descriptor.id,
                        code: sanitizeMarketDataError(error).code,
                    });
                }
            }
            candidates.sort((a, b) =>
                (a.symbol ?? a.providerInstrumentId).localeCompare(
                    b.symbol ?? b.providerInstrumentId,
                ),
            );
            return { candidates, failures };
        },
        async getQuote(
            request: QuoteRequest,
            signal: AbortSignal,
        ): Promise<MarketDataResult<QuoteObservation>> {
            return requireCapability('quotes').getQuote(request, signal);
        },
        async getHistoricalBars(
            request: HistoricalBarsRequest,
            signal: AbortSignal,
        ): Promise<MarketDataResult<readonly HistoricalBar[]>> {
            return requireCapability('historicalBars').getHistoricalBars(request, signal);
        },
        async getHistoricalBarsWithChecks(
            request: HistoricalBarsRequest,
            signal: AbortSignal,
            options?: HistoricalBarsWithChecksOptions,
        ): Promise<HistoricalBarsWithChecks> {
            const result = await requireCapability('historicalBars').getHistoricalBars(
                request,
                signal,
            );
            const quality = checkProviderBars(result.data, {
                from: request.from,
                to: request.to,
            });
            if (options?.expectedSessionEnds === undefined) {
                return { result, quality };
            }
            const freshness = assessProviderBarsFreshness({
                bars: result.data,
                expectedSessionEnds: options.expectedSessionEnds,
                ...(options.asOf === undefined ? {} : { asOf: options.asOf }),
            });
            return { result, quality, freshness };
        },
        async getFundamentals(
            request: FundamentalsRequest,
            signal: AbortSignal,
        ): Promise<MarketDataResult<readonly FundamentalObservation[]>> {
            return requireCapability('fundamentals').getFundamentals(request, signal);
        },
        async getCorporateActions(
            request: CorporateActionsRequest,
            signal: AbortSignal,
        ): Promise<MarketDataResult<readonly CorporateActionObservation[]>> {
            return requireCapability('corporateActions').getCorporateActions(request, signal);
        },
    };
}

/** Build a service over a registry. No provider is selected unless `defaultProviderId` names one. */
export function createMarketDataService(
    registry: MarketDataProviderRegistry,
    options?: MarketDataServiceOptions,
): MarketDataService {
    if (options?.defaultProviderId !== undefined) {
        // Throws when the id is not registered.
        registry.get(options.defaultProviderId);
        return createService(registry, options.defaultProviderId);
    }
    return createService(registry, undefined);
}
