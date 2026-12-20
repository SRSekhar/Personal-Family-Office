/**
 * Integration boundaries: licensing matrix, consent/credential gates and
 * fixture-only adapters for read-only broker, market-data and social
 * (X / Telegram) integrations.
 *
 * Hard boundaries encoded here, fail-closed:
 * - No order placement, money movement or write scope of any kind. A
 *   descriptor or consent requesting a write/trade scope is refused.
 * - No credential material in configuration: only an environment-variable
 *   *name* may be recorded. Credential-shaped fields are refused.
 * - No paid activation without explicit owner approval AND a positive
 *   monthly spend limit.
 * - No scraping: social ingestion accepts only the permitted API shapes
 *   (X API v2 search/stream payloads, Telegram Bot API updates for chats
 *   the bot was added to) and only with recorded, unexpired, unrevoked
 *   consent for that source. Private-message scraping shapes are refused.
 * - Licensing: a dataset/provider use is permitted only when the matrix
 *   entry explicitly grants it. Display never implies analysis or
 *   backtesting/simulation (Mission 7 eligibility discipline).
 *
 * The adapters in this module are fixture adapters: they map synthetic,
 * documented-shape payloads deterministically and perform no network I/O.
 * A live adapter must pass `assertIntegrationActivation` first.
 */

import type { ProviderBalance, ProviderHolding } from './contracts.js';

/** Uses an integration's data may be put to. */
export type IntegrationDataUse = 'display' | 'analysis' | 'backtesting' | 'redistribution';

export type IntegrationKind = 'broker-read-only' | 'market-data' | 'social';

export interface LicensingMatrixEntry {
    readonly providerId: string;
    readonly kind: IntegrationKind;
    /** Explicitly granted uses; anything absent is refused. */
    readonly grantedUses: readonly IntegrationDataUse[];
    readonly status: 'fixture-only' | 'permission-required' | 'restricted' | 'licensed';
    readonly basis: string;
    readonly termsUrl: string;
}

/**
 * The licensing matrix as established by owner rulings and documented
 * terms reviews. Entries are evidence, not inference: a provider not
 * listed here is refused for every use.
 */
export const LICENSING_MATRIX: readonly LicensingMatrixEntry[] = [
    {
        providerId: 'nse-bhavcopy',
        kind: 'market-data',
        grantedUses: [],
        status: 'restricted',
        basis:
            'NSE Terms of Use (updated 29/10/2025) prohibit systematic/automated collection, ' +
            'redistribution without prior written permission, and use for gaming, virtual ' +
            'trading or simulation (D-M6-MD-1). No scheduled polling; datasets recorded restricted.',
        termsUrl: 'https://www.nseindia.com/terms-of-use',
    },
    {
        providerId: 'kite-connect',
        kind: 'broker-read-only',
        grantedUses: ['display', 'analysis'],
        status: 'fixture-only',
        basis:
            'Owner ruling: Kite remains fixture-only unless an explicitly approved integration ' +
            'is available. No credentials, no live connection, no order capability in this package.',
        termsUrl: 'https://kite.trade/docs/connect/v3/',
    },
    {
        providerId: 'alpha-vantage',
        kind: 'market-data',
        grantedUses: [],
        status: 'permission-required',
        basis:
            'Market-data provider selection deferred pending licensing/cost review (owner ruling ' +
            '2026-12-19). Adapter exists; no use granted until licence terms for the intended ' +
            'use (display/analysis/backtesting) are reviewed and recorded.',
        termsUrl: 'https://www.alphavantage.co/terms_of_service/',
    },
    {
        providerId: 'licensed-vendor-generic',
        kind: 'market-data',
        grantedUses: [],
        status: 'permission-required',
        basis:
            'Placeholder contract for a future licensed vendor. Granted uses must be copied from ' +
            'the executed licence per use; display permission never implies simulation eligibility.',
        termsUrl: '',
    },
    {
        providerId: 'x-api',
        kind: 'social',
        grantedUses: [],
        status: 'permission-required',
        basis:
            'Permitted route is the official X API under its developer agreement (paid tiers; ' +
            'no scraping, no redistribution of posts). No paid activation without owner approval ' +
            'and a spend limit. Fixture shapes only until then.',
        termsUrl: 'https://developer.x.com/en/developer-terms/agreement-and-policy',
    },
    {
        providerId: 'telegram-bot-api',
        kind: 'social',
        grantedUses: [],
        status: 'permission-required',
        basis:
            'Permitted route is the Telegram Bot API: a bot reads only chats/groups/channels it ' +
            'was added to, with the chat owner consent recorded. Scraping private messages or ' +
            'user-account automation is refused. Fixture shapes only until consent is recorded.',
        termsUrl: 'https://core.telegram.org/bots/api',
    },
];

export function licensingEntry(providerId: string): LicensingMatrixEntry | undefined {
    return LICENSING_MATRIX.find((entry) => entry.providerId === providerId);
}

/** Fail-closed: unlisted provider, or use not explicitly granted, is refused. */
export function isUsePermitted(providerId: string, use: IntegrationDataUse): boolean {
    const entry = licensingEntry(providerId);
    return entry !== undefined && entry.grantedUses.includes(use);
}

export function assertUsePermitted(providerId: string, use: IntegrationDataUse): void {
    if (!isUsePermitted(providerId, use)) {
        throw new RangeError(
            `Use '${use}' is not permitted for provider '${providerId}' under the licensing matrix; refusing (fail closed).`,
        );
    }
}

/** Scopes an integration may request. Read scopes only, by construction. */
export type IntegrationScope =
    | 'accounts:read'
    | 'holdings:read'
    | 'positions:read'
    | 'transactions:read'
    | 'balances:read'
    | 'orders:read'
    | 'quotes:read'
    | 'bars:read'
    | 'posts:read'
    | 'channel-messages:read';

export const READ_ONLY_SCOPES: readonly IntegrationScope[] = [
    'accounts:read',
    'holdings:read',
    'positions:read',
    'transactions:read',
    'balances:read',
    'orders:read',
    'quotes:read',
    'bars:read',
    'posts:read',
    'channel-messages:read',
];

const FORBIDDEN_SCOPE_PATTERN =
    /(write|trade|orders?:(place|create|modify|cancel)|transfer|pay|withdraw|deposit|admin)/i;

export interface IntegrationConsent {
    readonly providerId: string;
    readonly scopes: readonly string[];
    /** Who consented (owner, chat owner, account holder) — a label, never a credential. */
    readonly consentedBy: string;
    readonly consentedAt: string;
    readonly expiresAt?: string;
    readonly revokedAt?: string;
}

export interface IntegrationActivationRequest {
    readonly providerId: string;
    readonly kind: IntegrationKind;
    readonly scopes: readonly string[];
    readonly consent?: IntegrationConsent;
    /** Environment variable NAME holding any key; the value never enters config. */
    readonly credentialEnvVar?: string;
    readonly paid: boolean;
    readonly ownerApprovedActivation: boolean;
    readonly monthlySpendLimitUsd?: number;
    readonly now: string;
}

const CREDENTIAL_FIELD_PATTERN =
    /(api[_-]?key|secret|password|token|credential|private[_-]?key|access[_-]?key)/i;
const ENV_VAR_NAME_PATTERN = /^[A-Z][A-Z0-9_]{2,63}$/;

/**
 * Validate an activation request against every boundary. Returns the list
 * of refusal reasons; empty means activation may proceed to a live
 * adapter. Unknown fields carrying credential material are refused by
 * `assertNoCredentialFields`.
 */
export function integrationActivationRefusals(
    request: IntegrationActivationRequest,
): readonly string[] {
    const refusals: string[] = [];
    const entry = licensingEntry(request.providerId);
    if (entry === undefined) {
        refusals.push(`provider '${request.providerId}' is not in the licensing matrix`);
    } else {
        if (entry.kind !== request.kind) {
            refusals.push(`provider kind mismatch: matrix says '${entry.kind}'`);
        }
        if (entry.status === 'restricted') {
            refusals.push(`provider '${request.providerId}' is restricted under its terms`);
        }
        if (entry.status === 'fixture-only') {
            refusals.push(
                `provider '${request.providerId}' is fixture-only by owner ruling; live activation refused`,
            );
        }
    }
    for (const scope of request.scopes) {
        if (FORBIDDEN_SCOPE_PATTERN.test(scope)) {
            refusals.push(`scope '${scope}' is a write/trade scope; refused unconditionally`);
        } else if (!(READ_ONLY_SCOPES as readonly string[]).includes(scope)) {
            refusals.push(`scope '${scope}' is not a recognised read-only scope`);
        }
    }
    if (request.scopes.length === 0) {
        refusals.push('no scopes requested; nothing to activate');
    }
    const consent = request.consent;
    if (consent === undefined) {
        refusals.push('no recorded consent');
    } else {
        if (consent.providerId !== request.providerId) {
            refusals.push('consent is for a different provider');
        }
        if (consent.revokedAt !== undefined) {
            refusals.push('consent has been revoked');
        }
        if (consent.expiresAt !== undefined && consent.expiresAt <= request.now) {
            refusals.push('consent has expired');
        }
        for (const scope of request.scopes) {
            if (!consent.scopes.includes(scope)) {
                refusals.push(`scope '${scope}' is not covered by the recorded consent`);
            }
        }
    }
    if (
        request.credentialEnvVar !== undefined &&
        !ENV_VAR_NAME_PATTERN.test(request.credentialEnvVar)
    ) {
        refusals.push(
            'credentialEnvVar must be an environment variable NAME (uppercase), never a key value',
        );
    }
    if (request.paid) {
        if (!request.ownerApprovedActivation) {
            refusals.push('paid integration without explicit owner approval');
        }
        if (
            request.monthlySpendLimitUsd === undefined ||
            !Number.isFinite(request.monthlySpendLimitUsd) ||
            request.monthlySpendLimitUsd <= 0
        ) {
            refusals.push('paid integration requires a positive monthly spend limit');
        }
    }
    return refusals;
}

export function assertIntegrationActivation(request: IntegrationActivationRequest): void {
    const refusals = integrationActivationRefusals(request);
    if (refusals.length > 0) {
        throw new RangeError(`Integration activation refused: ${refusals.join('; ')}.`);
    }
}

/** Recursively refuse credential-shaped fields in any integration config object. */
export function assertNoCredentialFields(value: unknown, path = 'config'): void {
    if (Array.isArray(value)) {
        value.forEach((item, index) => {
            assertNoCredentialFields(item, `${path}[${String(index)}]`);
        });
        return;
    }
    if (value !== null && typeof value === 'object') {
        for (const [key, nested] of Object.entries(value)) {
            if (key !== 'credentialEnvVar' && CREDENTIAL_FIELD_PATTERN.test(key)) {
                throw new RangeError(
                    `Credential-shaped field '${path}.${key}' refused: keys live in the environment, never in configuration.`,
                );
            }
            assertNoCredentialFields(nested, `${path}.${key}`);
        }
    }
}

/* ------------------------------------------------------------------ */
/* Fixture adapters: deterministic mapping of synthetic payloads.     */
/* No network I/O, no credentials, labelled fixture provenance.       */
/* ------------------------------------------------------------------ */

export interface FixtureBrokerPayload {
    readonly accountId: string;
    readonly holdings: ReadonlyArray<{
        readonly instrumentKey: string;
        readonly displayName: string;
        readonly quantity: number;
        readonly averagePriceRupees: number;
        readonly lastPriceRupees?: number;
    }>;
    readonly cashPaise: number;
    readonly asOf: string;
}

export interface FixtureBrokerResult {
    readonly holdings: readonly ProviderHolding[];
    readonly balance: ProviderBalance;
    readonly fixture: true;
}

/** Map a synthetic broker fixture into provider records. Read-only by construction: there is no order method to call. */
export function mapFixtureBrokerPayload(payload: FixtureBrokerPayload): FixtureBrokerResult {
    if (!Number.isInteger(payload.cashPaise)) {
        throw new RangeError('Fixture cashPaise must be integer paise.');
    }
    const provenance = {
        providerId: 'fixture-broker',
        providerName: 'Fixture broker (synthetic)',
        retrievedAt: payload.asOf,
        sourceRecordId: payload.accountId,
    };
    const holdings = payload.holdings.map((holding) => {
        if (!Number.isFinite(holding.quantity) || holding.quantity < 0) {
            throw new RangeError(`Fixture holding ${holding.instrumentKey} has invalid quantity.`);
        }
        return {
            providerAccountId: payload.accountId,
            instrumentKey: holding.instrumentKey,
            displayName: holding.displayName,
            instrumentType: 'equity',
            quantity: holding.quantity,
            averagePriceRupees: holding.averagePriceRupees,
            ...(holding.lastPriceRupees === undefined
                ? {}
                : { lastPriceRupees: holding.lastPriceRupees }),
            provenance: { ...provenance, sourceRecordId: holding.instrumentKey },
        };
    });
    return {
        holdings,
        balance: {
            providerAccountId: payload.accountId,
            currency: 'INR',
            cashPaise: payload.cashPaise,
            asOf: payload.asOf,
            provenance,
        },
        fixture: true,
    };
}

/** A social post as the permitted APIs shape it (X API v2 / Telegram Bot API channel post). */
export interface SocialPostFixture {
    readonly source: 'x-api' | 'telegram-bot-api';
    readonly postId: string;
    readonly authorLabel: string;
    readonly text: string;
    readonly postedAt: string;
    /** Chat/channel the bot was added to (Telegram) or query id (X). Required: provenance of permission. */
    readonly consentScopeId: string;
}

export interface ExtractedClaim {
    readonly postId: string;
    readonly tickers: readonly string[];
    readonly text: string;
    /** Deterministic extraction only; sentiment/verification is a separate, labelled step. */
    readonly extraction: 'deterministic-ticker-mentions';
}

const TICKER_PATTERN = /\$([A-Z][A-Z0-9&.-]{1,19})\b/g;

/**
 * Extract ticker mentions from permitted-API fixture posts. Refuses posts
 * without a consent scope id, and any source other than the two permitted
 * API routes — there is deliberately no scraping shape accepted here.
 */
export function extractClaimsFromFixturePosts(
    posts: readonly SocialPostFixture[],
    consent: IntegrationConsent,
    now: string,
): readonly ExtractedClaim[] {
    assertIntegrationActivation({
        providerId: consent.providerId,
        kind: 'social',
        scopes: consent.scopes,
        consent,
        paid: false,
        ownerApprovedActivation: false,
        now,
    });
    return posts.map((post) => {
        if (post.source !== consent.providerId) {
            throw new RangeError(
                `Post ${post.postId} source '${post.source}' does not match consent provider '${consent.providerId}'.`,
            );
        }
        if (post.consentScopeId.trim() === '') {
            throw new RangeError(
                `Post ${post.postId} has no consent scope id; permitted-API provenance is required.`,
            );
        }
        const tickers = [...post.text.matchAll(TICKER_PATTERN)].map((match) => match[1] ?? '');
        return {
            postId: post.postId,
            tickers: [...new Set(tickers)],
            text: post.text,
            extraction: 'deterministic-ticker-mentions' as const,
        };
    });
}
