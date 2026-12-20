import { describe, expect, it } from 'vitest';

import {
    assertIntegrationActivation,
    assertNoCredentialFields,
    assertUsePermitted,
    extractClaimsFromFixturePosts,
    integrationActivationRefusals,
    isUsePermitted,
    mapFixtureBrokerPayload,
} from '../src/integration-boundaries.js';
import type { IntegrationActivationRequest } from '../src/integration-boundaries.js';

const NOW = '2026-12-20T00:00:00.000Z';

function request(
    overrides: Partial<IntegrationActivationRequest> = {},
): IntegrationActivationRequest {
    return {
        providerId: 'telegram-bot-api',
        kind: 'social',
        scopes: ['channel-messages:read'],
        consent: {
            providerId: 'telegram-bot-api',
            scopes: ['channel-messages:read'],
            consentedBy: 'channel owner',
            consentedAt: '2026-12-01T00:00:00.000Z',
        },
        paid: false,
        ownerApprovedActivation: false,
        now: NOW,
        ...overrides,
    };
}

describe('licensing matrix', () => {
    it('refuses every use for restricted NSE bhavcopy', () => {
        for (const use of ['display', 'analysis', 'backtesting', 'redistribution'] as const) {
            expect(isUsePermitted('nse-bhavcopy', use)).toBe(false);
        }
        expect(() => {
            assertUsePermitted('nse-bhavcopy', 'backtesting');
        }).toThrow(/not permitted/);
    });

    it('display permission never implies backtesting', () => {
        expect(isUsePermitted('kite-connect', 'display')).toBe(true);
        expect(isUsePermitted('kite-connect', 'backtesting')).toBe(false);
        expect(isUsePermitted('kite-connect', 'redistribution')).toBe(false);
    });

    it('unlisted providers are refused for all uses', () => {
        expect(isUsePermitted('some-scraper', 'display')).toBe(false);
    });
});

describe('activation boundaries', () => {
    it('accepts a consented read-only unpaid activation', () => {
        expect(integrationActivationRefusals(request())).toEqual([]);
        expect(() => {
            assertIntegrationActivation(request());
        }).not.toThrow();
    });

    it('refuses write/trade scopes unconditionally', () => {
        const refusals = integrationActivationRefusals(
            request({ scopes: ['orders:place'], consent: undefined }),
        );
        expect(refusals.join(' ')).toMatch(/write\/trade scope/);
    });

    it('refuses fixture-only Kite live activation', () => {
        const refusals = integrationActivationRefusals(
            request({
                providerId: 'kite-connect',
                kind: 'broker-read-only',
                scopes: ['holdings:read'],
                consent: {
                    providerId: 'kite-connect',
                    scopes: ['holdings:read'],
                    consentedBy: 'owner',
                    consentedAt: NOW,
                },
            }),
        );
        expect(refusals.join(' ')).toMatch(/fixture-only/);
    });

    it('refuses missing, expired and revoked consent', () => {
        expect(integrationActivationRefusals(request({ consent: undefined })).join(' ')).toMatch(
            /no recorded consent/,
        );
        expect(
            integrationActivationRefusals(
                request({
                    consent: {
                        providerId: 'telegram-bot-api',
                        scopes: ['channel-messages:read'],
                        consentedBy: 'channel owner',
                        consentedAt: '2026-01-01T00:00:00.000Z',
                        expiresAt: '2026-06-01T00:00:00.000Z',
                    },
                }),
            ).join(' '),
        ).toMatch(/expired/);
        expect(
            integrationActivationRefusals(
                request({
                    consent: {
                        providerId: 'telegram-bot-api',
                        scopes: ['channel-messages:read'],
                        consentedBy: 'channel owner',
                        consentedAt: '2026-01-01T00:00:00.000Z',
                        revokedAt: '2026-12-19T00:00:00.000Z',
                    },
                }),
            ).join(' '),
        ).toMatch(/revoked/);
    });

    it('paid activation needs owner approval and a positive spend limit', () => {
        expect(integrationActivationRefusals(request({ paid: true })).join(' ')).toMatch(
            /owner approval/,
        );
        expect(
            integrationActivationRefusals(
                request({ paid: true, ownerApprovedActivation: true }),
            ).join(' '),
        ).toMatch(/spend limit/);
        expect(
            integrationActivationRefusals(
                request({ paid: true, ownerApprovedActivation: true, monthlySpendLimitUsd: 5 }),
            ),
        ).toEqual([]);
    });

    it('credential env var must be a name, never a value', () => {
        expect(
            integrationActivationRefusals(request({ credentialEnvVar: 'llm_secret_value' })).join(
                ' ',
            ),
        ).toMatch(/environment variable NAME/);
        expect(
            integrationActivationRefusals(request({ credentialEnvVar: 'TELEGRAM_BOT_TOKEN' })),
        ).toEqual([]);
    });

    it('refuses credential-shaped config fields recursively', () => {
        expect(() => {
            assertNoCredentialFields({ nested: { apiKey: 'x' } });
        }).toThrow(/Credential-shaped/);
        expect(() => {
            assertNoCredentialFields({ credentialEnvVar: 'X_API_KEY' });
        }).not.toThrow();
    });
});

describe('fixture adapters', () => {
    it('maps a synthetic broker fixture with fixture provenance', () => {
        const result = mapFixtureBrokerPayload({
            accountId: 'FIXTURE-1',
            holdings: [
                {
                    instrumentKey: 'NSE:EXAMPLE',
                    displayName: 'Example Ltd',
                    quantity: 10,
                    averagePriceRupees: 100,
                    lastPriceRupees: 110,
                },
            ],
            cashPaise: 500000,
            asOf: NOW,
        });
        expect(result.fixture).toBe(true);
        expect(result.holdings[0]?.provenance.providerId).toBe('fixture-broker');
        expect(result.balance.cashPaise).toBe(500000);
    });

    it('refuses fractional-paise fixture cash', () => {
        expect(() =>
            mapFixtureBrokerPayload({ accountId: 'F', holdings: [], cashPaise: 1.5, asOf: NOW }),
        ).toThrow(/integer paise/);
    });

    it('extracts ticker mentions only with consent and provenance', () => {
        const consent = {
            providerId: 'telegram-bot-api',
            scopes: ['channel-messages:read'],
            consentedBy: 'channel owner',
            consentedAt: '2026-12-01T00:00:00.000Z',
        };
        const claims = extractClaimsFromFixturePosts(
            [
                {
                    source: 'telegram-bot-api',
                    postId: 'p1',
                    authorLabel: 'channel',
                    text: 'Watching $RELIANCE and $TCS, also $RELIANCE again',
                    postedAt: NOW,
                    consentScopeId: 'chat-123',
                },
            ],
            consent,
            NOW,
        );
        expect(claims[0]?.tickers).toEqual(['RELIANCE', 'TCS']);
        expect(() =>
            extractClaimsFromFixturePosts(
                [
                    {
                        source: 'telegram-bot-api',
                        postId: 'p2',
                        authorLabel: 'channel',
                        text: '$TCS',
                        postedAt: NOW,
                        consentScopeId: ' ',
                    },
                ],
                consent,
                NOW,
            ),
        ).toThrow(/consent scope/);
    });
});
