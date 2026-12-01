import { describe, expect, it } from 'vitest';

import { createAccountProviderRegistry, validateAccountProvider } from '../src/registry.js';
import { createKiteConnectProvider } from '../src/kite-connect.js';
import { createNullCredentialStore } from '../src/credentials.js';
import type { AccountConnector } from '../src/connector.js';
import type { AccountProvider } from '../src/registry.js';

function kiteProvider(): AccountProvider {
    return createKiteConnectProvider({
        apiKey: 'test-api-key',
        credentialStore: createNullCredentialStore(),
    });
}

function stubConnector(): AccountConnector {
    return {
        providerId: 'stub',
        connectionId: 'stub-connection',
        discoverAccounts: () => Promise.resolve([]),
        fetchHoldings: () => Promise.resolve([]),
        fetchTransactions: () => Promise.resolve([]),
        fetchBalances: () => Promise.resolve([]),
    };
}

describe('account provider registry', () => {
    it('registers a validated provider and lists it', () => {
        const registry = createAccountProviderRegistry();
        expect(registry.size).toBe(0);
        registry.register(kiteProvider());
        expect(registry.size).toBe(1);
        expect(registry.has('kite-connect')).toBe(true);
        expect(registry.get('kite-connect').descriptor.name).toBe('Zerodha Kite Connect');
        expect(registry.list()).toHaveLength(1);
    });

    it('rejects a duplicate provider id', () => {
        const registry = createAccountProviderRegistry();
        registry.register(kiteProvider());
        expect(() => {
            registry.register(kiteProvider());
        }).toThrow(/already registered/);
    });

    it('throws for an unknown provider id', () => {
        const registry = createAccountProviderRegistry();
        expect(() => registry.get('no-such-provider')).toThrow(/No account provider/);
    });

    it('rejects a provider whose documentation URL is not HTTPS', () => {
        const provider: AccountProvider = {
            descriptor: {
                id: 'bad-docs',
                name: 'Bad Docs',
                version: '1',
                accountKinds: ['broker'],
                capabilities: ['discover-accounts'],
                authMethod: 'api-key',
                documentationUrl: 'http://example.com/docs',
                termsUrl: 'https://example.com/terms',
                accessCost: 'unknown',
            },
            createConnector: () => stubConnector(),
        };
        expect(() => {
            validateAccountProvider(provider);
        }).toThrow(/must use HTTPS/);
    });

    it('rejects a provider that declares a capability it does not implement', () => {
        const provider: AccountProvider = {
            descriptor: {
                id: 'claims-holdings',
                name: 'Claims Holdings',
                version: '1',
                accountKinds: ['broker'],
                capabilities: ['discover-accounts', 'holdings'],
                authMethod: 'api-key',
                documentationUrl: 'https://example.com/docs',
                termsUrl: 'https://example.com/terms',
                accessCost: 'unknown',
            },
            // Deliberately no fetchHoldings port, although the descriptor
            // declares the holdings capability.
            createConnector: () => ({
                providerId: 'claims-holdings',
                connectionId: 'probe',
                discoverAccounts: () => Promise.resolve([]),
            }),
        };
        expect(() => {
            validateAccountProvider(provider);
        }).toThrow(/declares holdings without implementing/);
    });

    it('rejects a provider that implements an undeclared capability', () => {
        const connector = stubConnector() as AccountConnector & {
            fetchHoldings: AccountConnector['fetchHoldings'];
        };
        const provider: AccountProvider = {
            descriptor: {
                id: 'hides-holdings',
                name: 'Hides Holdings',
                version: '1',
                accountKinds: ['broker'],
                capabilities: ['discover-accounts'],
                authMethod: 'api-key',
                documentationUrl: 'https://example.com/docs',
                termsUrl: 'https://example.com/terms',
                accessCost: 'unknown',
            },
            createConnector: () => connector,
        };
        expect(() => {
            validateAccountProvider(provider);
        }).toThrow(/undeclared capability: holdings/);
    });

    it('rejects a provider with no account kinds', () => {
        const provider: AccountProvider = {
            descriptor: {
                id: 'no-kinds',
                name: 'No Kinds',
                version: '1',
                accountKinds: [],
                capabilities: ['discover-accounts'],
                authMethod: 'api-key',
                documentationUrl: 'https://example.com/docs',
                termsUrl: 'https://example.com/terms',
                accessCost: 'unknown',
            },
            createConnector: () => stubConnector(),
        };
        expect(() => {
            validateAccountProvider(provider);
        }).toThrow(/at least one account kind/);
    });

    it('accepts the Kite Connect provider descriptor', () => {
        expect(() => {
            validateAccountProvider(kiteProvider());
        }).not.toThrow();
    });
});
