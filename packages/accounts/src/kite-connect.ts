import { createHash } from 'node:crypto';

import {
    AccountProviderError,
    classifyProviderHttpStatus,
    rupeesToPaise,
    type ProviderAccount,
    type ProviderBalance,
    type ProviderHolding,
    type ProviderOrder,
    type ProviderPosition,
    type ProviderTransaction,
} from './contracts.js';
import type { AccountConnector, FetchLike, ProviderSession } from './connector.js';
import type { CredentialReference, SecureCredentialStore } from './credentials.js';
import type { AccountProvider, AccountProviderDescriptor } from './registry.js';

/**
 * Zerodha Kite Connect, read-only.
 *
 * Implemented from the public Kite Connect 3 documentation
 * (https://kite.trade/docs/connect/v3/ — introduction, user/login flow,
 * portfolio, mutual funds, exceptions). No live credentials exist in
 * this environment, so this connector has never talked to the real API:
 * every behaviour below is covered by contract tests against a stub
 * transport fed with response fixtures shaped exactly from the
 * documented examples. A live connection still needs the owner to
 * create a Kite Connect app (api_key + api_secret), complete the login
 * flow once, and store the resulting access token in the platform
 * credential store.
 *
 * What the connector does:
 *
 * - Login URL: `https://kite.zerodha.com/connect/login?v=3&api_key=…`.
 * - Session exchange: POST `/session/token` with `api_key`,
 *   `request_token` and `checksum` = SHA-256 of
 *   `api_key + request_token + api_secret`. The returned access token is
 *   stored in the credential store immediately and the session handed
 *   back carries only the credential reference — the raw token never
 *   leaves this module. Kite access tokens expire at 06:00 IST the next
 *   day; there is no refresh token for retail sessions, so expiry means
 *   the owner logs in again.
 * - Signed requests: `X-Kite-Version: 3` and
 *   `Authorization: token <api_key>:<access_token>`.
 * - Read-only endpoints only: `GET /user/profile`,
 *   `GET /portfolio/holdings`, `GET /portfolio/positions`,
 *   `GET /user/margins`, `GET /mf/holdings`, `GET /mf/orders`,
 *   `GET /orders`, `GET /trades`. There is no order-placement method
 *   anywhere in this module — placing orders is out of scope by design,
 *   not by omission.
 * - Rate limits (documented at
 *   https://kite.trade/docs/connect/v3/exceptions/): quote 1 req/s,
 *   historical candles 3 req/s, order placement 10 req/s, all other
 *   endpoints 10 req/s, HTTP 429 on breach. This connector only calls
 *   "other" endpoints and throttles itself to at most 5 requests per
 *   second by default (200 ms minimum interval), below the documented
 *   ceiling, and honours `Retry-After` on a 429.
 * - Kite Connect pricing, per Zerodha's published pricing page: the
 *   Personal plan is free for order, GTT, alert, margin and portfolio
 *   APIs; the Connect plan (₹500/month per API key at the time of
 *   writing) adds realtime WebSocket data and historical candles. Verify
 *   pricing on Zerodha's site before paying — it can change.
 *
 * What it does not do: no scheduled polling, no background sync, no
 * order placement, no modification or cancellation, no WebSocket
 * streaming. Every call is made because the operator asked for a sync.
 */

export const KITE_CONNECT_PROVIDER_ID = 'kite-connect';
export const KITE_CONNECT_API_ROOT = 'https://api.kite.trade';
export const KITE_CONNECT_LOGIN_URL = 'https://kite.zerodha.com/connect/login';
export const KITE_CONNECT_VERSION_HEADER = '3';

/** Default minimum gap between requests: 200 ms keeps the connector at most 5 req/s, below the documented 10 req/s for non-quote endpoints. */
export const KITE_CONNECT_DEFAULT_MIN_INTERVAL_MS = 200;

export const KITE_CONNECT_DESCRIPTOR: AccountProviderDescriptor = {
    id: KITE_CONNECT_PROVIDER_ID,
    name: 'Zerodha Kite Connect',
    version: '3',
    accountKinds: ['broker', 'demat', 'mutual-fund'],
    capabilities: [
        'discover-accounts',
        'holdings',
        'positions',
        'transactions',
        'balances',
        'orders-read-only',
    ],
    authMethod: 'oauth-login',
    documentationUrl: 'https://kite.trade/docs/connect/v3/',
    termsUrl: 'https://kite.trade/docs/connect/v3/',
    accessCost: 'free',
    note: 'Read-only. Portfolio, margin and mutual-fund read APIs are on the free Personal plan; realtime data and historical candles need the paid Connect plan. No order placement is implemented.',
};

export interface KiteConnectProviderOptions {
    readonly apiKey: string;
    readonly credentialStore: SecureCredentialStore;
    readonly connectionId: string;
    readonly fetchImpl?: FetchLike;
    /** Minimum milliseconds between requests. Defaults to 200. Must be at least 100 (at most 10 req/s, the documented ceiling for these endpoints). */
    readonly minRequestIntervalMs?: number;
    /** Clock, for tests. Defaults to Date. */
    readonly now?: () => Date;
}

export interface KiteSessionExchangeInput {
    readonly requestToken: string;
    readonly apiSecret: string;
    readonly connectionId: string;
}

function requireNonEmptyString(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new RangeError(`${label} must be a non-empty string.`);
    }
    return value.trim();
}

function requireFiniteNumber(value: unknown, label: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new RangeError(`${label} must be a finite number.`);
    }
    return value;
}

function requireRecord(value: unknown, label: string): Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new RangeError(`${label} must be a JSON object.`);
    }
    return value as Record<string, unknown>;
}

function optionalString(record: Record<string, unknown>, key: string): string | undefined {
    const value = record[key];
    if (value === undefined || value === null) {
        return undefined;
    }
    if (typeof value !== 'string') {
        throw new RangeError(`Kite field "${key}" must be a string when present.`);
    }
    return value;
}

function optionalNumber(record: Record<string, unknown>, key: string): number | undefined {
    const value = record[key];
    if (value === undefined || value === null) {
        return undefined;
    }
    return requireFiniteNumber(value, `Kite field "${key}"`);
}

/** Kite timestamps look like "2021-06-30 08:33:07" (IST, no zone) or "2021-06-29" (date only). Both are converted to UTC ISO strings; a bare date is midnight UTC. A value that does not parse is refused, never guessed. */
export function parseKiteTimestamp(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new RangeError(`${label} must be a non-empty timestamp string.`);
    }
    const trimmed = value.trim();
    const dateTime = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(trimmed);
    if (dateTime !== null) {
        const [, year, month, day, hour, minute, second] = dateTime;
        const parsed = new Date(
            Date.UTC(
                Number(year),
                Number(month) - 1,
                Number(day),
                Number(hour),
                Number(minute),
                Number(second),
            ),
        );
        if (Number.isNaN(parsed.getTime())) {
            throw new RangeError(`${label} "${trimmed}" is not a valid timestamp.`);
        }
        return parsed.toISOString();
    }
    const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
    if (dateOnly !== null) {
        return `${trimmed}T00:00:00.000Z`;
    }
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) {
        throw new RangeError(`${label} "${trimmed}" is not a valid timestamp.`);
    }
    return parsed.toISOString();
}

/** The next 06:00 IST after `from`. Kite access tokens expire at 06:00 the next day. */
export function nextKiteTokenExpiry(from: Date): Date {
    const istOffsetMs = 5.5 * 60 * 60 * 1000;
    const istNow = new Date(from.getTime() + istOffsetMs);
    const expiryIst = new Date(
        Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate(), 6, 0, 0, 0),
    );
    if (expiryIst.getTime() <= istNow.getTime()) {
        expiryIst.setUTCDate(expiryIst.getUTCDate() + 1);
    }
    return new Date(expiryIst.getTime() - istOffsetMs);
}

export function kiteLoginUrl(apiKey: string, redirectParams?: string): string {
    const key = requireNonEmptyString(apiKey, 'Kite api_key');
    const url = new URL(KITE_CONNECT_LOGIN_URL);
    url.searchParams.set('v', '3');
    url.searchParams.set('api_key', key);
    if (redirectParams !== undefined) {
        url.searchParams.set('redirect_params', redirectParams);
    }
    return url.toString();
}

/** SHA-256 of `api_key + request_token + api_secret`, as the Kite login flow specifies. */
export function kiteSessionChecksum(
    apiKey: string,
    requestToken: string,
    apiSecret: string,
): string {
    return createHash('sha256')
        .update(apiKey + requestToken + apiSecret, 'utf8')
        .digest('hex');
}

type KiteEnvelope =
    | { readonly status: 'success'; readonly data: unknown }
    | { readonly status: 'error'; readonly message?: unknown; readonly error_type?: unknown };

function parseKiteEnvelope(text: string): KiteEnvelope {
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch {
        throw new AccountProviderError(
            'provider-error',
            KITE_CONNECT_PROVIDER_ID,
            'Kite Connect returned a response that is not JSON.',
        );
    }
    const record = requireRecord(parsed, 'Kite Connect response');
    if (record['status'] === 'success') {
        return { status: 'success', data: record['data'] };
    }
    if (record['status'] === 'error') {
        return {
            status: 'error',
            message: record['message'],
            error_type: record['error_type'],
        };
    }
    throw new AccountProviderError(
        'provider-error',
        KITE_CONNECT_PROVIDER_ID,
        'Kite Connect returned a response without a recognised status.',
    );
}

function providerErrorFromResponse(
    status: number,
    envelope: Extract<KiteEnvelope, { status: 'error' }>,
    retryAfterMs?: number,
): AccountProviderError {
    const errorType = typeof envelope.error_type === 'string' ? envelope.error_type : undefined;
    const message =
        typeof envelope.message === 'string' && envelope.message.trim().length > 0
            ? envelope.message
            : `Kite Connect request failed with HTTP ${String(status)}.`;
    return new AccountProviderError(
        classifyProviderHttpStatus(status, errorType),
        KITE_CONNECT_PROVIDER_ID,
        message,
        {
            ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
            httpStatus: status,
        },
    );
}

function parseRetryAfterMs(headers: { get: (name: string) => string | null }): number | undefined {
    const raw = headers.get('retry-after');
    if (raw === null) {
        return undefined;
    }
    const seconds = Number(raw.trim());
    if (!Number.isFinite(seconds) || seconds < 0) {
        return undefined;
    }
    return Math.round(seconds * 1000);
}

export class KiteConnectConnector implements AccountConnector {
    public readonly providerId = KITE_CONNECT_PROVIDER_ID;
    public readonly connectionId: string;

    private readonly apiKey: string;
    private readonly credentialStore: SecureCredentialStore;
    private readonly fetchImpl: FetchLike;
    private readonly minIntervalMs: number;
    private readonly now: () => Date;
    private lastRequestAtMs = 0;
    private throttleChain: Promise<void> = Promise.resolve();

    public constructor(options: KiteConnectProviderOptions) {
        this.apiKey = requireNonEmptyString(options.apiKey, 'Kite api_key');
        this.credentialStore = options.credentialStore;
        this.connectionId = requireNonEmptyString(options.connectionId, 'connectionId');
        this.fetchImpl =
            options.fetchImpl ??
            (async (
                url,
                init,
            ): Promise<{
                readonly status: number;
                readonly headers: { readonly get: (name: string) => string | null };
                readonly text: () => Promise<string>;
            }> => {
                const requestInit: RequestInit = {
                    method: init?.method ?? 'GET',
                    // The Authorization header carries the access
                    // token: never follow a redirect, which could
                    // carry the request (or a downgrade) to an origin
                    // other than api.kite.trade.
                    redirect: init?.redirect ?? 'error',
                };
                if (init?.headers !== undefined) {
                    requestInit.headers = init.headers;
                }
                if (init?.body !== undefined) {
                    requestInit.body = init.body;
                }
                if (init?.signal !== undefined) {
                    requestInit.signal = init.signal;
                }
                const response = await fetch(url, requestInit);
                return {
                    status: response.status,
                    headers: { get: (name: string): string | null => response.headers.get(name) },
                    text: (): Promise<string> => response.text(),
                };
            });
        const minInterval = options.minRequestIntervalMs ?? KITE_CONNECT_DEFAULT_MIN_INTERVAL_MS;
        if (!Number.isFinite(minInterval) || minInterval < 100) {
            throw new RangeError(
                'Kite minimum request interval must be at least 100 ms (at most 10 requests per second, the documented ceiling for these endpoints).',
            );
        }
        this.minIntervalMs = minInterval;
        this.now = options.now ?? ((): Date => new Date());
    }

    public loginUrl(redirectParams?: string): string {
        return kiteLoginUrl(this.apiKey, redirectParams);
    }

    /**
     * Exchange a login `request_token` for an access token. The token is
     * stored in the credential store immediately; the returned session
     * carries only the reference. The `api_secret` is used once to build
     * the checksum and is never stored by this module.
     */
    public async exchangeSession(input: KiteSessionExchangeInput): Promise<ProviderSession> {
        const requestToken = requireNonEmptyString(input.requestToken, 'Kite request_token');
        const apiSecret = requireNonEmptyString(input.apiSecret, 'Kite api_secret');
        const connectionId = requireNonEmptyString(input.connectionId, 'connectionId');
        const checksum = kiteSessionChecksum(this.apiKey, requestToken, apiSecret);
        const body = new URLSearchParams({
            api_key: this.apiKey,
            request_token: requestToken,
            checksum,
        }).toString();
        const data = await this.requestJson('/session/token', {
            method: 'POST',
            body,
            contentType: 'application/x-www-form-urlencoded',
        });
        const record = requireRecord(data, 'Kite session response');
        const accessToken = requireNonEmptyString(record['access_token'], 'Kite access_token');
        const userId = optionalString(record, 'user_id');
        const now = this.now();
        const reference = await this.credentialStore.store({
            providerId: KITE_CONNECT_PROVIDER_ID,
            connectionId,
            kind: 'kite-access-token',
            material: accessToken,
        });
        return {
            providerId: KITE_CONNECT_PROVIDER_ID,
            connectionId,
            accessTokenReference: reference,
            ...(userId === undefined ? {} : { userId }),
            // Kite access tokens expire at 06:00 IST the next day; the
            // exchange just happened, so `now` is the right basis.
            expiresAt: nextKiteTokenExpiry(now).toISOString(),
        };
    }

    public async invalidateSession(session: ProviderSession): Promise<void> {
        this.requireSession(session);
        this.currentSession = session;
        const accessToken = await this.resolveToken(session);
        try {
            const query = new URLSearchParams({
                api_key: this.apiKey,
                access_token: accessToken,
            }).toString();
            await this.requestJson(`/session/token?${query}`, { method: 'DELETE' });
        } finally {
            await this.credentialStore.revoke(session.accessTokenReference);
        }
    }

    public refreshSession(_session: ProviderSession): Promise<ProviderSession> {
        // Kite Connect retail sessions have no refresh token: a rejected
        // session can only be replaced by a fresh login. Say so plainly
        // instead of pretending to renew it.
        return Promise.reject(
            new AccountProviderError(
                'auth-expired',
                KITE_CONNECT_PROVIDER_ID,
                'Kite Connect sessions cannot be refreshed: the access token expired and the owner must log in again to obtain a new one.',
            ),
        );
    }

    public async discoverAccounts(signal: AbortSignal): Promise<readonly ProviderAccount[]> {
        const profile = requireRecord(
            await this.authenticatedGet('/user/profile', signal),
            'Kite user profile',
        );
        const userId = requireNonEmptyString(profile['user_id'], 'Kite user_id');
        const userName = optionalString(profile, 'user_name') ?? userId;
        const retrievedAt = this.now().toISOString();
        return [
            {
                providerAccountId: `kite:${userId}`,
                displayName: `Zerodha Kite — ${userName}`,
                kind: 'broker',
                currency: 'INR',
                institution: 'Zerodha',
                ownerExternalId: userId,
                provenance: {
                    providerId: KITE_CONNECT_PROVIDER_ID,
                    providerName: 'Zerodha Kite Connect',
                    retrievedAt,
                    sourceRecordId: userId,
                },
            },
            {
                providerAccountId: `kite:${userId}:mf`,
                displayName: `Zerodha Coin mutual funds — ${userName}`,
                kind: 'mutual-fund',
                currency: 'INR',
                institution: 'Zerodha',
                ownerExternalId: userId,
                provenance: {
                    providerId: KITE_CONNECT_PROVIDER_ID,
                    providerName: 'Zerodha Kite Connect',
                    retrievedAt,
                    sourceRecordId: `${userId}:mf`,
                },
            },
        ];
    }

    public async fetchHoldings(
        providerAccountId: string,
        signal: AbortSignal,
    ): Promise<readonly ProviderHolding[]> {
        const retrievedAt = this.now().toISOString();
        if (providerAccountId.endsWith(':mf')) {
            const rows = await this.authenticatedGet('/mf/holdings', signal);
            if (!Array.isArray(rows)) {
                throw new AccountProviderError(
                    'provider-error',
                    KITE_CONNECT_PROVIDER_ID,
                    'Kite /mf/holdings did not return a list.',
                );
            }
            return rows.map((row) =>
                this.mapMutualFundHolding(row, providerAccountId, retrievedAt),
            );
        }
        const rows = await this.authenticatedGet('/portfolio/holdings', signal);
        if (!Array.isArray(rows)) {
            throw new AccountProviderError(
                'provider-error',
                KITE_CONNECT_PROVIDER_ID,
                'Kite /portfolio/holdings did not return a list.',
            );
        }
        return rows.map((row) => this.mapEquityHolding(row, providerAccountId, retrievedAt));
    }

    public async fetchPositions(
        providerAccountId: string,
        signal: AbortSignal,
    ): Promise<readonly ProviderPosition[]> {
        const retrievedAt = this.now().toISOString();
        const data = requireRecord(
            await this.authenticatedGet('/portfolio/positions', signal),
            'Kite /portfolio/positions',
        );
        const net = data['net'];
        if (!Array.isArray(net)) {
            throw new AccountProviderError(
                'provider-error',
                KITE_CONNECT_PROVIDER_ID,
                'Kite /portfolio/positions did not return a net list.',
            );
        }
        return net.map((row) => this.mapPosition(row, providerAccountId, retrievedAt));
    }

    public async fetchTransactions(request: {
        readonly providerAccountId: string;
        readonly since?: string;
        readonly until?: string;
        readonly signal: AbortSignal;
    }): Promise<readonly ProviderTransaction[]> {
        const retrievedAt = this.now().toISOString();
        const since = request.since === undefined ? undefined : new Date(request.since);
        const until = request.until === undefined ? undefined : new Date(request.until);
        const rows = await this.authenticatedGet('/trades', request.signal);
        if (!Array.isArray(rows)) {
            throw new AccountProviderError(
                'provider-error',
                KITE_CONNECT_PROVIDER_ID,
                'Kite /trades did not return a list.',
            );
        }
        const transactions: ProviderTransaction[] = [];
        for (const row of rows) {
            const transaction = this.mapTrade(row, request.providerAccountId, retrievedAt);
            const tradeDate = new Date(transaction.tradeDate);
            if (since !== undefined && tradeDate.getTime() < since.getTime()) {
                continue;
            }
            if (until !== undefined && tradeDate.getTime() > until.getTime()) {
                continue;
            }
            transactions.push(transaction);
        }
        return transactions;
    }

    public async fetchBalances(
        providerAccountId: string,
        signal: AbortSignal,
    ): Promise<readonly ProviderBalance[]> {
        const retrievedAt = this.now().toISOString();
        const data = requireRecord(
            await this.authenticatedGet('/user/margins', signal),
            'Kite /user/margins',
        );
        const equity = data['equity'];
        if (equity === undefined) {
            return [];
        }
        const segment = requireRecord(equity, 'Kite equity margins');
        const available = segment['available'];
        if (available === undefined) {
            return [];
        }
        const availableRecord = requireRecord(available, 'Kite available margins');
        const cash = optionalNumber(availableRecord, 'cash');
        if (cash === undefined) {
            return [];
        }
        return [
            {
                providerAccountId,
                currency: 'INR',
                cashPaise: rupeesToPaise(cash, 'Kite available cash'),
                asOf: retrievedAt,
                provenance: {
                    providerId: KITE_CONNECT_PROVIDER_ID,
                    providerName: 'Zerodha Kite Connect',
                    retrievedAt,
                    sourceRecordId: `${providerAccountId}:margins:equity`,
                },
            },
        ];
    }

    public async fetchOrders(
        providerAccountId: string,
        signal: AbortSignal,
    ): Promise<readonly ProviderOrder[]> {
        const retrievedAt = this.now().toISOString();
        const rows = await this.authenticatedGet('/orders', signal);
        if (!Array.isArray(rows)) {
            throw new AccountProviderError(
                'provider-error',
                KITE_CONNECT_PROVIDER_ID,
                'Kite /orders did not return a list.',
            );
        }
        return rows.map((row) => this.mapOrder(row, providerAccountId, retrievedAt));
    }

    // -- session handling -------------------------------------------------

    private currentSession: ProviderSession | undefined;

    /** Attach the session a sync uses. The connector holds the reference only; the token is resolved per request. */
    public setSession(session: ProviderSession): void {
        this.requireSession(session);
        this.currentSession = session;
    }

    private requireSession(session: ProviderSession): void {
        if (session.providerId !== KITE_CONNECT_PROVIDER_ID) {
            throw new RangeError('Kite Connect session belongs to a different provider.');
        }
        requireNonEmptyString(session.connectionId, 'Kite session connectionId');
    }

    private async resolveToken(session: ProviderSession): Promise<string> {
        return this.credentialStore.resolve(session.accessTokenReference);
    }

    // -- HTTP ---------------------------------------------------------------

    private async throttle(): Promise<void> {
        const run = this.throttleChain.then(async () => {
            const nowMs = Date.now();
            const waitMs = this.minIntervalMs - (nowMs - this.lastRequestAtMs);
            if (waitMs > 0) {
                await new Promise((resolve) => setTimeout(resolve, waitMs));
            }
            this.lastRequestAtMs = Date.now();
        });
        this.throttleChain = run.then(
            () => undefined,
            () => undefined,
        );
        await run;
    }

    private async authenticatedGet(path: string, signal: AbortSignal): Promise<unknown> {
        return this.requestJson(path, { method: 'GET', signal });
    }

    private async requestJson(
        path: string,
        options: {
            readonly method: string;
            readonly body?: string;
            readonly contentType?: string;
            readonly signal?: AbortSignal;
        },
    ): Promise<unknown> {
        const session = this.currentSession;
        await this.throttle();
        let accessToken: string | undefined;
        if (session !== undefined && options.method !== 'POST') {
            accessToken = await this.resolveToken(session);
        }
        if (options.method === 'POST') {
            // Session exchange: no Authorization header; the checksum in
            // the body authenticates the request.
            const response = await this.fetchImpl(KITE_CONNECT_API_ROOT + path, {
                method: 'POST',
                redirect: 'error',
                headers: {
                    'X-Kite-Version': KITE_CONNECT_VERSION_HEADER,
                    ...(options.contentType === undefined
                        ? {}
                        : { 'Content-Type': options.contentType }),
                },
                ...(options.body === undefined ? {} : { body: options.body }),
                ...(options.signal === undefined ? {} : { signal: options.signal }),
            });
            return this.readEnvelope(response, path);
        }
        if (session === undefined || accessToken === undefined) {
            throw new RangeError(
                'Kite Connect session is not set: call setSession() with an exchanged session before reading account data.',
            );
        }
        const response = await this.fetchImpl(KITE_CONNECT_API_ROOT + path, {
            method: options.method,
            redirect: 'error',
            headers: {
                'X-Kite-Version': KITE_CONNECT_VERSION_HEADER,
                Authorization: `token ${this.apiKey}:${accessToken}`,
            },
            ...(options.signal === undefined ? {} : { signal: options.signal }),
        });
        return this.readEnvelope(response, path);
    }

    private async readEnvelope(
        response: {
            readonly status: number;
            readonly headers: { get: (name: string) => string | null };
            readonly text: () => Promise<string>;
        },
        path: string,
    ): Promise<unknown> {
        const text = await response.text();
        const envelope = parseKiteEnvelope(text);
        if (envelope.status === 'error') {
            throw providerErrorFromResponse(
                response.status,
                envelope,
                response.status === 429 ? parseRetryAfterMs(response.headers) : undefined,
            );
        }
        if (response.status < 200 || response.status >= 300) {
            throw new AccountProviderError(
                classifyProviderHttpStatus(response.status),
                KITE_CONNECT_PROVIDER_ID,
                `Kite Connect request to ${path} failed with HTTP ${String(response.status)}.`,
                { httpStatus: response.status },
            );
        }
        return envelope.data;
    }

    // -- mappers --------------------------------------------------------------

    private mapEquityHolding(
        row: unknown,
        providerAccountId: string,
        retrievedAt: string,
    ): ProviderHolding {
        const record = requireRecord(row, 'Kite holding');
        const tradingsymbol = requireNonEmptyString(
            record['tradingsymbol'],
            'Kite holding tradingsymbol',
        );
        const exchange = requireNonEmptyString(record['exchange'], 'Kite holding exchange');
        const isin = optionalString(record, 'isin');
        const quantity = requireFiniteNumber(
            record['realised_quantity'] ?? record['quantity'],
            'Kite holding quantity',
        );
        const averagePrice = requireFiniteNumber(
            record['average_price'],
            'Kite holding average_price',
        );
        const lastPrice = optionalNumber(record, 'last_price');
        return {
            providerAccountId,
            instrumentKey:
                isin !== undefined && isin.length > 0 ? isin : `${exchange}:${tradingsymbol}`,
            displayName: tradingsymbol,
            instrumentType: 'Equity',
            exchange,
            ...(isin === undefined ? {} : { isin }),
            quantity,
            averagePriceRupees: averagePrice,
            ...(lastPrice === undefined ? {} : { lastPriceRupees: lastPrice }),
            provenance: {
                providerId: KITE_CONNECT_PROVIDER_ID,
                providerName: 'Zerodha Kite Connect',
                retrievedAt,
                sourceRecordId: isin ?? `${exchange}:${tradingsymbol}`,
            },
        };
    }

    private mapMutualFundHolding(
        row: unknown,
        providerAccountId: string,
        retrievedAt: string,
    ): ProviderHolding {
        const record = requireRecord(row, 'Kite mutual fund holding');
        const isin = requireNonEmptyString(
            record['tradingsymbol'],
            'Kite mutual fund tradingsymbol (ISIN)',
        );
        const fund = requireNonEmptyString(record['fund'], 'Kite mutual fund fund');
        const quantity = requireFiniteNumber(record['quantity'], 'Kite mutual fund quantity');
        const averagePrice = requireFiniteNumber(
            record['average_price'],
            'Kite mutual fund average_price',
        );
        const lastPrice = optionalNumber(record, 'last_price');
        return {
            providerAccountId,
            instrumentKey: isin,
            displayName: fund,
            instrumentType: 'MutualFund',
            isin,
            quantity,
            averagePriceRupees: averagePrice,
            ...(lastPrice === undefined ? {} : { lastPriceRupees: lastPrice }),
            provenance: {
                providerId: KITE_CONNECT_PROVIDER_ID,
                providerName: 'Zerodha Kite Connect',
                retrievedAt,
                sourceRecordId: isin,
            },
        };
    }

    private mapPosition(
        row: unknown,
        providerAccountId: string,
        retrievedAt: string,
    ): ProviderPosition {
        const record = requireRecord(row, 'Kite position');
        const tradingsymbol = requireNonEmptyString(
            record['tradingsymbol'],
            'Kite position tradingsymbol',
        );
        const exchange = requireNonEmptyString(record['exchange'], 'Kite position exchange');
        const quantity = requireFiniteNumber(record['quantity'], 'Kite position quantity');
        const averagePrice = requireFiniteNumber(
            record['average_price'],
            'Kite position average_price',
        );
        const lastPrice = optionalNumber(record, 'last_price');
        const unrealised = optionalNumber(record, 'unrealised');
        const product = optionalString(record, 'product');
        return {
            providerAccountId,
            instrumentKey: `${exchange}:${tradingsymbol}`,
            displayName: tradingsymbol,
            exchange,
            ...(product === undefined ? {} : { product }),
            quantity,
            averagePriceRupees: averagePrice,
            ...(lastPrice === undefined ? {} : { lastPriceRupees: lastPrice }),
            ...(unrealised === undefined
                ? {}
                : {
                      unrealisedPnlPaise: rupeesToPaise(unrealised, 'Kite position unrealised P&L'),
                  }),
            provenance: {
                providerId: KITE_CONNECT_PROVIDER_ID,
                providerName: 'Zerodha Kite Connect',
                retrievedAt,
                sourceRecordId: `${exchange}:${tradingsymbol}`,
            },
        };
    }

    private mapTrade(
        row: unknown,
        providerAccountId: string,
        retrievedAt: string,
    ): ProviderTransaction {
        const record = requireRecord(row, 'Kite trade');
        const tradeId = requireNonEmptyString(record['trade_id'], 'Kite trade trade_id');
        const tradingsymbol = requireNonEmptyString(
            record['tradingsymbol'],
            'Kite trade tradingsymbol',
        );
        const exchange = requireNonEmptyString(record['exchange'], 'Kite trade exchange');
        const side = requireNonEmptyString(
            record['transaction_type'],
            'Kite trade transaction_type',
        );
        if (side !== 'BUY' && side !== 'SELL') {
            throw new RangeError(`Kite trade transaction_type "${side}" is not BUY or SELL.`);
        }
        const quantity = requireFiniteNumber(record['quantity'], 'Kite trade quantity');
        const unitPrice = requireFiniteNumber(record['average_price'], 'Kite trade average_price');
        const tradeDate = parseKiteTimestamp(record['trade_date'], 'Kite trade trade_date');
        const cashPaise = rupeesToPaise(quantity * unitPrice, `Kite trade ${tradeId} value`);
        return {
            providerAccountId,
            providerTransactionId: tradeId,
            type: side === 'BUY' ? 'buy' : 'sell',
            instrumentKey: `${exchange}:${tradingsymbol}`,
            displayName: tradingsymbol,
            quantity,
            unitPriceRupees: unitPrice,
            cashAmountPaise: side === 'BUY' ? -cashPaise : cashPaise,
            tradeDate,
            provenance: {
                providerId: KITE_CONNECT_PROVIDER_ID,
                providerName: 'Zerodha Kite Connect',
                retrievedAt,
                sourceRecordId: tradeId,
            },
        };
    }

    private mapOrder(row: unknown, providerAccountId: string, retrievedAt: string): ProviderOrder {
        const record = requireRecord(row, 'Kite order');
        const orderId = requireNonEmptyString(record['order_id'], 'Kite order order_id');
        const tradingsymbol = requireNonEmptyString(
            record['tradingsymbol'],
            'Kite order tradingsymbol',
        );
        const exchange = requireNonEmptyString(record['exchange'], 'Kite order exchange');
        const side = requireNonEmptyString(
            record['transaction_type'],
            'Kite order transaction_type',
        );
        if (side !== 'BUY' && side !== 'SELL') {
            throw new RangeError(`Kite order transaction_type "${side}" is not BUY or SELL.`);
        }
        const quantity = requireFiniteNumber(record['quantity'], 'Kite order quantity');
        const filled = requireFiniteNumber(
            record['filled_quantity'] ?? 0,
            'Kite order filled_quantity',
        );
        const status = requireNonEmptyString(record['status'], 'Kite order status');
        const placedAt = parseKiteTimestamp(
            record['order_timestamp'],
            'Kite order order_timestamp',
        );
        const price = optionalNumber(record, 'price');
        return {
            providerAccountId,
            providerOrderId: orderId,
            instrumentKey: `${exchange}:${tradingsymbol}`,
            displayName: tradingsymbol,
            side: side === 'BUY' ? 'buy' : 'sell',
            status,
            quantity,
            filledQuantity: filled,
            ...(price === undefined ? {} : { priceRupees: price }),
            placedAt,
            provenance: {
                providerId: KITE_CONNECT_PROVIDER_ID,
                providerName: 'Zerodha Kite Connect',
                retrievedAt,
                sourceRecordId: orderId,
            },
        };
    }
}

/** Build the Kite Connect provider for a registry. The api_key is a public app identifier, not a secret; the api_secret is never passed here — it is used once, by the owner, in `exchangeSession`. */
export function createKiteConnectProvider(options: KiteConnectProviderOptions): AccountProvider {
    return {
        descriptor: KITE_CONNECT_DESCRIPTOR,
        createConnector(connectorOptions: { readonly connectionId: string }): AccountConnector {
            return new KiteConnectConnector({
                ...options,
                connectionId: connectorOptions.connectionId,
            });
        },
    };
}

export type { CredentialReference };
