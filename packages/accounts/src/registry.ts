import type { AccountProviderCapability, FinancialAccountKind } from './contracts.js';
import { ACCOUNT_PROVIDER_CAPABILITIES, FINANCIAL_ACCOUNT_KINDS } from './contracts.js';
import type { AccountConnector } from './connector.js';

/**
 * What a provider discloses about itself before anyone connects to it.
 * A provider that cannot say where its documentation and terms live, what
 * it can do, and how it authenticates cannot be registered.
 */
export interface AccountProviderDescriptor {
    readonly id: string;
    readonly name: string;
    readonly version: string;
    readonly accountKinds: readonly FinancialAccountKind[];
    readonly capabilities: readonly AccountProviderCapability[];
    readonly authMethod: 'oauth-login' | 'api-key' | 'manual';
    readonly documentationUrl: string;
    readonly termsUrl: string;
    /** Whether the provider's read access is free, paid, or unknown — never a price claim; see the provider review doc for the evidence. */
    readonly accessCost: 'free' | 'paid' | 'unknown';
    /** Short, plain-language note on what the provider can and cannot do in this product. */
    readonly note?: string;
}

export interface AccountProvider {
    readonly descriptor: AccountProviderDescriptor;
    createConnector(options: AccountProviderConnectorOptions): AccountConnector;
}

export interface AccountProviderConnectorOptions {
    readonly connectionId: string;
}

const capabilityMethods: ReadonlyArray<{
    readonly name: AccountProviderCapability;
    readonly property:
        | 'discoverAccounts'
        | 'fetchHoldings'
        | 'fetchPositions'
        | 'fetchTransactions'
        | 'fetchBalances'
        | 'fetchOrders';
}> = [
    { name: 'discover-accounts', property: 'discoverAccounts' },
    { name: 'holdings', property: 'fetchHoldings' },
    { name: 'positions', property: 'fetchPositions' },
    { name: 'transactions', property: 'fetchTransactions' },
    { name: 'balances', property: 'fetchBalances' },
    { name: 'orders-read-only', property: 'fetchOrders' },
];

function requireText(value: unknown, label: string): asserts value is string {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new RangeError(`${label} must be a non-empty string.`);
    }
}

function requireHttpsUrl(value: string, label: string): void {
    let parsed: URL;
    try {
        parsed = new URL(value);
    } catch {
        throw new RangeError(`${label} must be a valid HTTPS URL.`);
    }
    if (parsed.protocol !== 'https:') {
        throw new RangeError(`${label} must use HTTPS.`);
    }
}

/** Validate provider disclosure and ensure each declared capability has exactly one implementation port. */
export function validateAccountProvider(provider: AccountProvider): void {
    const descriptor = provider.descriptor;
    requireText(descriptor.id, 'Provider ID');
    requireText(descriptor.name, 'Provider name');
    requireText(descriptor.version, 'Provider version');
    requireText(descriptor.documentationUrl, 'Provider documentation URL');
    requireText(descriptor.termsUrl, 'Provider terms URL');
    requireHttpsUrl(descriptor.documentationUrl, 'Provider documentation URL');
    requireHttpsUrl(descriptor.termsUrl, 'Provider terms URL');

    if (descriptor.accountKinds.length === 0) {
        throw new RangeError('Provider must support at least one account kind.');
    }
    for (const kind of descriptor.accountKinds) {
        if (!(FINANCIAL_ACCOUNT_KINDS as readonly string[]).includes(kind)) {
            throw new RangeError(`Provider declares an unsupported account kind: ${kind}.`);
        }
    }
    if (new Set(descriptor.capabilities).size !== descriptor.capabilities.length) {
        throw new RangeError('Provider capabilities must be a unique array.');
    }
    if (!['oauth-login', 'api-key', 'manual'].includes(descriptor.authMethod)) {
        throw new RangeError('Provider auth method is not supported.');
    }
    if (!['free', 'paid', 'unknown'].includes(descriptor.accessCost)) {
        throw new RangeError('Provider access cost must be free, paid or unknown.');
    }
    // A connector is built per connection, so capability ports are checked
    // on the prototype the factory returns for a probe connection.
    const probe = provider.createConnector({ connectionId: '__probe__' });
    for (const capability of descriptor.capabilities) {
        const mapping = capabilityMethods.find((item) => item.name === capability);
        if (mapping === undefined) {
            // 'manual-entry' has no connector port: it is a host-side path.
            if (capability !== 'manual-entry') {
                throw new RangeError(`Provider declares an unsupported capability: ${capability}.`);
            }
            continue;
        }
        if (typeof probe[mapping.property] !== 'function') {
            throw new RangeError(
                `Provider declares ${capability} without implementing its capability port.`,
            );
        }
    }
    for (const mapping of capabilityMethods) {
        if (
            typeof probe[mapping.property] === 'function' &&
            !descriptor.capabilities.includes(mapping.name)
        ) {
            throw new RangeError(`Provider implements an undeclared capability: ${mapping.name}.`);
        }
    }
    if (!ACCOUNT_PROVIDER_CAPABILITIES.includes('manual-entry')) {
        throw new RangeError('Capability list is incomplete.');
    }
}

/**
 * Explicit account-provider registry.
 *
 * There is no default provider and no auto-registration: a host constructs
 * a provider, registers it here by its descriptor id, and looks it up by
 * that id when it needs it. Registration validates the provider
 * (disclosure + declared capabilities match implementations) and rejects
 * a duplicate id, so two providers can never silently shadow each other.
 * Unregistering is not supported — a registry is built once for a host
 * session; a different set of providers is a new registry.
 */
export interface AccountProviderRegistry {
    readonly size: number;
    register(provider: AccountProvider): void;
    has(providerId: string): boolean;
    get(providerId: string): AccountProvider;
    list(): readonly AccountProviderDescriptor[];
}

export function createAccountProviderRegistry(): AccountProviderRegistry {
    const providers = new Map<string, AccountProvider>();
    return {
        get size(): number {
            return providers.size;
        },
        register(provider: AccountProvider): void {
            validateAccountProvider(provider);
            if (providers.has(provider.descriptor.id)) {
                throw new RangeError(
                    `Account provider '${provider.descriptor.id}' is already registered; provider ids must be unique.`,
                );
            }
            providers.set(provider.descriptor.id, provider);
        },
        has(providerId: string): boolean {
            return providers.has(providerId);
        },
        get(providerId: string): AccountProvider {
            const provider = providers.get(providerId);
            if (provider === undefined) {
                throw new RangeError(
                    `No account provider '${providerId}' is registered; a provider must be explicitly registered before use.`,
                );
            }
            return provider;
        },
        list(): readonly AccountProviderDescriptor[] {
            return [...providers.values()].map((provider) => provider.descriptor);
        },
    };
}
