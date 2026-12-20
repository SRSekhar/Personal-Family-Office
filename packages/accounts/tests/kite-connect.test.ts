import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { AccountProviderError } from '../src/contracts.js';
import type { FetchLike } from '../src/connector.js';
import type { CredentialReference, SecureCredentialStore } from '../src/credentials.js';
import {
    KITE_CONNECT_API_ROOT,
    KiteConnectConnector,
    createKiteConnectProvider,
    kiteLoginUrl,
    kiteSessionChecksum,
    nextKiteTokenExpiry,
    parseKiteTimestamp,
} from '../src/kite-connect.js';

/**
 * Contract fixtures shaped exactly from the documented Kite Connect 3
 * examples (https://kite.trade/docs/connect/v3/ — portfolio holdings,
 * positions, mutual funds, user/margins). These are NOT live responses:
 * no live credentials exist in this environment, and this connector has
 * never called api.kite.trade. The fixtures prove the connector maps
 * the documented shapes correctly; a live connection still needs the
 * owner to create a Kite Connect app and complete the login flow.
 */

const HOLDINGS_FIXTURE = {
    status: 'success',
    data: [
        {
            tradingsymbol: 'AARON',
            exchange: 'NSE',
            instrument_token: 263681,
            isin: 'INE721Z01010',
            product: 'CNC',
            price: 0,
            quantity: 1,
            used_quantity: 0,
            t1_quantity: 0,
            realised_quantity: 1,
            authorised_quantity: 0,
            authorised_date: '2025-01-17 00:00:00',
            authorisation: {},
            opening_quantity: 1,
            short_quantity: 0,
            collateral_quantity: 0,
            collateral_type: '',
            discrepancy: false,
            average_price: 161,
            last_price: 352.95,
            close_price: 352.35,
            pnl: 191.95,
            day_change: 0.6,
            day_change_percentage: 0.17,
            mtf: {
                quantity: 1000,
                used_quantity: 0,
                average_price: 100,
                value: 100000,
                initial_margin: 0,
            },
        },
        {
            tradingsymbol: 'SBIN',
            exchange: 'BSE',
            instrument_token: 128028676,
            isin: 'INE062A01020',
            product: 'CNC',
            price: 0,
            quantity: 16,
            used_quantity: 0,
            t1_quantity: 0,
            realised_quantity: 16,
            authorised_quantity: 0,
            authorised_date: '2025-01-17 00:00:00',
            authorisation: {},
            opening_quantity: 16,
            short_quantity: 0,
            collateral_quantity: 0,
            collateral_type: '',
            discrepancy: false,
            average_price: 801.78125,
            last_price: 762.45,
            close_price: 766.4,
            pnl: -629.3,
            day_change: -3.95,
            day_change_percentage: -0.52,
            mtf: { quantity: 0, used_quantity: 0, average_price: 0, value: 0, initial_margin: 0 },
        },
    ],
};

const MF_HOLDINGS_FIXTURE = {
    status: 'success',
    data: [
        {
            folio: '3108290884',
            average_price: 78.43,
            last_price: 84.86,
            last_price_date: '',
            pledged_quantity: 0,
            fund: 'INVESCO INDIA TAX PLAN - DIRECT PLAN',
            tradingsymbol: 'INF205K01NT8',
            pnl: 0,
            quantity: 382.488,
        },
    ],
};

const TRADES_FIXTURE = {
    status: 'success',
    data: [
        {
            trade_id: 'T-1001',
            order_id: 'O-1001',
            exchange: 'NSE',
            tradingsymbol: 'SBIN',
            instrument_token: 779521,
            product: 'CNC',
            average_price: 750.5,
            quantity: 10,
            trade_date: '2026-11-20 10:15:30',
            order_timestamp: '2026-11-20 10:15:28',
            exchange_timestamp: '2026-11-20 10:15:30',
            exchange_order_id: 'E-1',
            order_type: 'MARKET',
            transaction_type: 'BUY',
        },
        {
            trade_id: 'T-1002',
            order_id: 'O-1002',
            exchange: 'NSE',
            tradingsymbol: 'INFY',
            instrument_token: 408065,
            product: 'CNC',
            average_price: 1500,
            quantity: 5,
            trade_date: '2026-11-21 11:00:00',
            order_timestamp: '2026-11-21 11:00:00',
            exchange_timestamp: '2026-11-21 11:00:00',
            exchange_order_id: 'E-2',
            order_type: 'LIMIT',
            transaction_type: 'SELL',
        },
    ],
};

const MARGINS_FIXTURE = {
    status: 'success',
    data: {
        equity: {
            enabled: true,
            net: 99725.05,
            available: {
                adhoc_margin: 0,
                cash: 245431.6,
                opening_balance: 245431.6,
                live_balance: 99725.05,
                collateral: 0,
                intraday_payin: 0,
            },
            utilised: {
                debits: 145706.55,
                exposure: 38981.25,
                m2m_realised: 761.7,
                m2m_unrealised: 0,
            },
        },
        commodity: { enabled: true, net: 100661.7, available: { cash: 100661.7 }, utilised: {} },
    },
};

const PROFILE_FIXTURE = {
    status: 'success',
    data: {
        user_id: 'AB1234',
        user_type: 'individual',
        email: 'test@example.invalid',
        user_name: 'Test User',
        user_shortname: 'Test',
        broker: 'ZERODHA',
        exchanges: ['NSE', 'BSE'],
        products: ['CNC'],
        order_types: ['MARKET', 'LIMIT'],
        avatar_url: null,
        meta: { demat_consent: 'physical' },
    },
};

const SESSION_FIXTURE = {
    status: 'success',
    data: {
        user_type: 'individual',
        email: 'test@example.invalid',
        user_name: 'Test User',
        user_shortname: 'Test',
        broker: 'ZERODHA',
        exchanges: ['NSE', 'BSE'],
        products: ['CNC'],
        order_types: ['MARKET', 'LIMIT'],
        avatar_url: null,
        user_id: 'AB1234',
        api_key: 'test-api-key',
        access_token: 'fixture-access-token',
        public_token: 'fixture-public-token',
        enctoken: 'fixture-enctoken',
        refresh_token: '',
        silo: '',
        login_time: '2026-12-01 09:15:14',
        meta: { demat_consent: 'physical' },
    },
};

interface RecordedRequest {
    readonly url: string;
    readonly method: string;
    readonly redirect: string | undefined;
    readonly authorization: string | undefined;
    readonly atMs: number;
}

/** In-memory credential store for tests ONLY. Production must use a platform secure store. */
function createTestCredentialStore(): SecureCredentialStore & {
    readonly stored: Map<string, string>;
} {
    const stored = new Map<string, string>();
    let counter = 0;
    return {
        stored,
        store(input): Promise<CredentialReference> {
            counter += 1;
            const reference: CredentialReference = {
                referenceId: `test-ref-${String(counter)}`,
                kind: input.kind,
                storedAt: new Date().toISOString(),
            };
            stored.set(reference.referenceId, input.material);
            return Promise.resolve(reference);
        },
        resolve(reference): Promise<string> {
            const material = stored.get(reference.referenceId);
            if (material === undefined) {
                return Promise.reject(new RangeError('Unknown test credential reference.'));
            }
            return Promise.resolve(material);
        },
        revoke(reference): Promise<void> {
            stored.delete(reference.referenceId);
            return Promise.resolve(undefined);
        },
    };
}

function createStubFetch(
    routes: Record<
        string,
        { readonly status: number; readonly body: unknown; readonly retryAfter?: string }
    >,
    recorded: RecordedRequest[],
): FetchLike {
    return (url, init) => {
        recorded.push({
            url,
            method: init?.method ?? 'GET',
            redirect: init?.redirect,
            authorization: init?.headers?.['Authorization'],
            atMs: Date.now(),
        });
        const path = url.startsWith(KITE_CONNECT_API_ROOT)
            ? url.slice(KITE_CONNECT_API_ROOT.length)
            : url;
        const route = routes[path] ?? routes['*'];
        if (route === undefined) {
            return Promise.resolve({
                status: 404,
                headers: { get: (): string | null => null },
                text: (): Promise<string> =>
                    Promise.resolve(
                        JSON.stringify({
                            status: 'error',
                            message: 'Not found',
                            error_type: 'GeneralException',
                        }),
                    ),
            });
        }
        return Promise.resolve({
            status: route.status,
            headers: {
                get: (name: string): string | null =>
                    name.toLowerCase() === 'retry-after' ? (route.retryAfter ?? null) : null,
            },
            text: (): Promise<string> => Promise.resolve(JSON.stringify(route.body)),
        });
    };
}

/** A transport that answers every request with a non-JSON body. */
function createNonJsonFetch(): FetchLike {
    return () =>
        Promise.resolve({
            status: 200,
            headers: { get: (): string | null => null },
            text: (): Promise<string> => Promise.resolve('<html>not json</html>'),
        });
}

function connectorWithRoutes(
    routes: Record<
        string,
        { readonly status: number; readonly body: unknown; readonly retryAfter?: string }
    >,
    options: { readonly minRequestIntervalMs?: number } = {},
): {
    readonly connector: KiteConnectConnector;
    readonly recorded: RecordedRequest[];
    readonly store: ReturnType<typeof createTestCredentialStore>;
} {
    const recorded: RecordedRequest[] = [];
    const store = createTestCredentialStore();
    const connector = new KiteConnectConnector({
        apiKey: 'test-api-key',
        connectionId: 'conn-1',
        credentialStore: store,
        fetchImpl: createStubFetch(routes, recorded),
        minRequestIntervalMs: options.minRequestIntervalMs ?? 100,
        now: (): Date => new Date('2026-12-01T10:00:00.000Z'),
    });
    connector.setSession({
        providerId: 'kite-connect',
        connectionId: 'conn-1',
        accessTokenReference: {
            referenceId: 'preset-ref',
            kind: 'kite-access-token',
            storedAt: '2026-12-01T09:00:00.000Z',
        },
        userId: 'AB1234',
    });
    store.stored.set('preset-ref', 'preset-access-token');
    return { connector, recorded, store };
}

describe('Kite Connect login flow', () => {
    it('builds the documented login URL', () => {
        expect(kiteLoginUrl('test-api-key')).toBe(
            'https://kite.zerodha.com/connect/login?v=3&api_key=test-api-key',
        );
        expect(kiteLoginUrl('test-api-key', 'some=X&more=Y')).toContain(
            'redirect_params=some%3DX%26more%3DY',
        );
    });

    it('computes the session checksum exactly as documented', () => {
        const expected = createHash('sha256')
            .update('test-api-key' + 'test-request-token' + 'test-api-secret', 'utf8')
            .digest('hex');
        expect(kiteSessionChecksum('test-api-key', 'test-request-token', 'test-api-secret')).toBe(
            expected,
        );
        expect(expected).toHaveLength(64);
    });

    it('exchanges a request token and stores the access token only by reference', async () => {
        const recorded: RecordedRequest[] = [];
        const store = createTestCredentialStore();
        const connector = new KiteConnectConnector({
            apiKey: 'test-api-key',
            connectionId: 'conn-1',
            credentialStore: store,
            fetchImpl: createStubFetch(
                { '/session/token': { status: 200, body: SESSION_FIXTURE } },
                recorded,
            ),
            minRequestIntervalMs: 100,
            now: (): Date => new Date('2026-12-01T09:15:14.000Z'),
        });
        const session = await connector.exchangeSession({
            requestToken: 'test-request-token',
            apiSecret: 'test-api-secret',
            connectionId: 'conn-1',
        });
        expect(session.providerId).toBe('kite-connect');
        expect(session.userId).toBe('AB1234');
        expect(session.accessTokenReference.kind).toBe('kite-access-token');
        expect(JSON.stringify(session)).not.toContain('fixture-access-token');
        expect(store.stored.get(session.accessTokenReference.referenceId)).toBe(
            'fixture-access-token',
        );
        expect(recorded[0]?.url).toBe('https://api.kite.trade/session/token');
        expect(recorded[0]?.method).toBe('POST');
        // Credentialed calls never follow redirects.
        expect(recorded[0]?.redirect).toBe('error');
        // The session expires at 06:00 IST the next day.
        expect(session.expiresAt).toBe('2026-12-02T00:30:00.000Z');
    });

    it('computes the next 06:00 IST expiry', () => {
        // 09:15 IST on 1 Dec -> 06:00 IST on 2 Dec == 00:30 UTC on 2 Dec.
        expect(nextKiteTokenExpiry(new Date('2026-12-01T03:45:14.000Z')).toISOString()).toBe(
            '2026-12-02T00:30:00.000Z',
        );
        // 07:00 IST on 1 Dec (after 06:00) -> 06:00 IST on 2 Dec.
        expect(nextKiteTokenExpiry(new Date('2026-12-01T01:30:00.000Z')).toISOString()).toBe(
            '2026-12-02T00:30:00.000Z',
        );
    });

    it('refuses to refresh a session and says the owner must log in again', async () => {
        const { connector } = connectorWithRoutes({});
        await expect(
            connector.refreshSession({
                providerId: 'kite-connect',
                connectionId: 'conn-1',
                accessTokenReference: {
                    referenceId: 'preset-ref',
                    kind: 'kite-access-token',
                    storedAt: '2026-12-01T09:00:00.000Z',
                },
            }),
        ).rejects.toThrow(/cannot be refreshed/);
    });

    it('has no order-placement capability of any kind', () => {
        const { connector } = connectorWithRoutes({});
        expect('placeOrder' in connector).toBe(false);
        expect('modifyOrder' in connector).toBe(false);
        expect('cancelOrder' in connector).toBe(false);
    });
});

describe('Kite Connect read-only endpoints', () => {
    it('discovers the brokerage and mutual-fund accounts from the profile', async () => {
        const { connector, recorded } = connectorWithRoutes({
            '/user/profile': { status: 200, body: PROFILE_FIXTURE },
        });
        const accounts = await connector.discoverAccounts(AbortSignal.timeout(5000));
        expect(accounts).toHaveLength(2);
        expect(accounts[0]?.providerAccountId).toBe('kite:AB1234');
        expect(accounts[0]?.kind).toBe('broker');
        expect(accounts[1]?.providerAccountId).toBe('kite:AB1234:mf');
        expect(accounts[1]?.kind).toBe('mutual-fund');
        expect(recorded[0]?.authorization).toBe('token test-api-key:preset-access-token');
        expect(recorded[0]?.url).toBe('https://api.kite.trade/user/profile');
        expect(recorded[0]?.redirect).toBe('error');
    });

    it('maps equity holdings from the documented shape', async () => {
        const { connector } = connectorWithRoutes({
            '/portfolio/holdings': { status: 200, body: HOLDINGS_FIXTURE },
        });
        const holdings = await connector.fetchHoldings('kite:AB1234', AbortSignal.timeout(5000));
        expect(holdings).toHaveLength(2);
        expect(holdings[0]).toMatchObject({
            instrumentKey: 'INE721Z01010',
            displayName: 'AARON',
            instrumentType: 'Equity',
            exchange: 'NSE',
            quantity: 1,
            averagePriceRupees: 161,
            lastPriceRupees: 352.95,
        });
        expect(holdings[1]).toMatchObject({
            instrumentKey: 'INE062A01020',
            displayName: 'SBIN',
            quantity: 16,
            averagePriceRupees: 801.78125,
        });
        expect(holdings[0]?.provenance.providerId).toBe('kite-connect');
        expect(holdings[0]?.provenance.sourceRecordId).toBe('INE721Z01010');
    });

    it('maps mutual-fund holdings with fractional units', async () => {
        const { connector } = connectorWithRoutes({
            '/mf/holdings': { status: 200, body: MF_HOLDINGS_FIXTURE },
        });
        const holdings = await connector.fetchHoldings('kite:AB1234:mf', AbortSignal.timeout(5000));
        expect(holdings).toHaveLength(1);
        expect(holdings[0]).toMatchObject({
            instrumentKey: 'INF205K01NT8',
            displayName: 'INVESCO INDIA TAX PLAN - DIRECT PLAN',
            instrumentType: 'MutualFund',
            quantity: 382.488,
            averagePriceRupees: 78.43,
            lastPriceRupees: 84.86,
        });
    });

    it('maps trades to signed paise transactions and honours the since cursor', async () => {
        const { connector } = connectorWithRoutes({
            '/trades': { status: 200, body: TRADES_FIXTURE },
        });
        const all = await connector.fetchTransactions({
            providerAccountId: 'kite:AB1234',
            signal: AbortSignal.timeout(5000),
        });
        expect(all).toHaveLength(2);
        expect(all[0]).toMatchObject({
            providerTransactionId: 'T-1001',
            type: 'buy',
            instrumentKey: 'NSE:SBIN',
            quantity: 10,
            unitPriceRupees: 750.5,
            cashAmountPaise: -750500,
        });
        expect(all[0]?.tradeDate).toBe('2026-11-20T10:15:30.000Z');
        expect(all[1]).toMatchObject({
            providerTransactionId: 'T-1002',
            type: 'sell',
            cashAmountPaise: 750000,
        });
        const since = await connector.fetchTransactions({
            providerAccountId: 'kite:AB1234',
            since: '2026-11-21T00:00:00.000Z',
            signal: AbortSignal.timeout(5000),
        });
        expect(since).toHaveLength(1);
        expect(since[0]?.providerTransactionId).toBe('T-1002');
    });

    it('maps equity margins to an integer-paise cash balance', async () => {
        const { connector } = connectorWithRoutes({
            '/user/margins': { status: 200, body: MARGINS_FIXTURE },
        });
        const balances = await connector.fetchBalances('kite:AB1234', AbortSignal.timeout(5000));
        expect(balances).toHaveLength(1);
        expect(balances[0]).toMatchObject({ currency: 'INR', cashPaise: 24543160 });
    });

    it('classifies a 429 as rate-limited with Retry-After', async () => {
        const { connector } = connectorWithRoutes({
            '/portfolio/holdings': {
                status: 429,
                body: {
                    status: 'error',
                    message: 'Too many requests',
                    error_type: 'GeneralException',
                },
                retryAfter: '2',
            },
        });
        const error = await connector
            .fetchHoldings('kite:AB1234', AbortSignal.timeout(5000))
            .catch((caught: unknown) => caught);
        expect(error).toBeInstanceOf(AccountProviderError);
        const providerError = error as AccountProviderError;
        expect(providerError.code).toBe('rate-limited');
        expect(providerError.retryable).toBe(true);
        expect(providerError.retryAfterMs).toBe(2000);
        expect(providerError.httpStatus).toBe(429);
    });

    it('classifies a token failure as an expired session', async () => {
        const { connector } = connectorWithRoutes({
            '/portfolio/holdings': {
                status: 403,
                body: { status: 'error', message: 'Invalid token', error_type: 'TokenException' },
            },
        });
        const error = await connector
            .fetchHoldings('kite:AB1234', AbortSignal.timeout(5000))
            .catch((caught: unknown) => caught);
        expect(error).toBeInstanceOf(AccountProviderError);
        expect((error as AccountProviderError).code).toBe('auth-expired');
        expect((error as AccountProviderError).retryable).toBe(false);
    });

    it('refuses a non-JSON response instead of guessing', async () => {
        const store = createTestCredentialStore();
        store.stored.set('preset-ref', 'preset-access-token');
        const connector = new KiteConnectConnector({
            apiKey: 'test-api-key',
            connectionId: 'conn-1',
            credentialStore: store,
            fetchImpl: createNonJsonFetch(),
            minRequestIntervalMs: 100,
            now: (): Date => new Date('2026-12-01T10:00:00.000Z'),
        });
        connector.setSession({
            providerId: 'kite-connect',
            connectionId: 'conn-1',
            accessTokenReference: {
                referenceId: 'preset-ref',
                kind: 'kite-access-token',
                storedAt: '2026-12-01T09:00:00.000Z',
            },
        });
        await expect(
            connector.fetchHoldings('kite:AB1234', AbortSignal.timeout(5000)),
        ).rejects.toThrow(/not JSON/);
    });

    it('throttles requests below the documented ceiling', async () => {
        const { connector, recorded } = connectorWithRoutes(
            { '/user/profile': { status: 200, body: PROFILE_FIXTURE } },
            { minRequestIntervalMs: 150 },
        );
        await connector.discoverAccounts(AbortSignal.timeout(5000));
        await connector.discoverAccounts(AbortSignal.timeout(5000));
        expect(recorded).toHaveLength(2);
        const gap = (recorded[1]?.atMs ?? 0) - (recorded[0]?.atMs ?? 0);
        expect(gap).toBeGreaterThanOrEqual(140);
    });

    it('parses Kite timestamps and refuses unparseable ones', () => {
        expect(parseKiteTimestamp('2021-06-30 08:33:07', 'test')).toBe('2021-06-30T08:33:07.000Z');
        expect(parseKiteTimestamp('2021-06-29', 'test')).toBe('2021-06-29T00:00:00.000Z');
        expect(() => parseKiteTimestamp('yesterday', 'test')).toThrow(/not a valid timestamp/);
    });

    it('rejects a connector built with an interval below the documented ceiling', () => {
        expect(
            () =>
                new KiteConnectConnector({
                    apiKey: 'test-api-key',
                    credentialStore: createTestCredentialStore(),
                    minRequestIntervalMs: 50,
                    connectionId: 'conn-1',
                }),
        ).toThrow(/at least 100 ms/);
    });

    it('registers in the provider registry', () => {
        const provider = createKiteConnectProvider({
            apiKey: 'test-api-key',
            credentialStore: createTestCredentialStore(),
        });
        expect(provider.descriptor.id).toBe('kite-connect');
        expect(provider.descriptor.capabilities).toContain('holdings');
        expect(provider.descriptor.capabilities).not.toContain('manual-entry');
    });
});
