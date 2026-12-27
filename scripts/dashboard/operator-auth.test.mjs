import { describe, expect, it } from 'vitest';

import {
    MIN_OPERATOR_TOKEN_LENGTH,
    isOperatorAuthorized,
    operatorAuthStatus,
    parseOperatorAuthConfig,
    resolveOperatorAuthConfig,
    verifyOperatorToken,
} from './operator-auth.mjs';

const TOKEN = 'operator-token-that-is-long-enough-0123456789';
const OTHER_TOKEN = 'a-different-operator-token-that-is-long-0123456789';

function requestWith(authorization) {
    return { headers: authorization === undefined ? {} : { authorization } };
}

describe('operator token gate configuration', () => {
    it('is disabled by default and drops any token supplied while disabled', () => {
        expect(parseOperatorAuthConfig({})).toEqual({ enabled: false, token: null });
        expect(
            parseOperatorAuthConfig({
                PFO_DASHBOARD_OPERATOR_AUTH_ENABLED: 'false',
                PFO_DASHBOARD_OPERATOR_TOKEN: TOKEN,
            }),
        ).toEqual({ enabled: false, token: null });
        expect(
            parseOperatorAuthConfig({
                PFO_DASHBOARD_OPERATOR_AUTH_ENABLED: ' FALSE ',
                PFO_DASHBOARD_OPERATOR_TOKEN: TOKEN,
            }),
        ).toEqual({ enabled: false, token: null });
        expect(parseOperatorAuthConfig({ PFO_DASHBOARD_OPERATOR_AUTH_ENABLED: '  ' })).toEqual({
            enabled: false,
            token: null,
        });
        expect(resolveOperatorAuthConfig({ enabled: false, token: TOKEN })).toEqual({
            enabled: false,
            token: null,
        });
        expect(operatorAuthStatus({ enabled: false, token: TOKEN })).toEqual({
            operatorAuthEnabled: false,
        });
    });

    it('enables only on an exact true flag with a usable token', () => {
        expect(
            parseOperatorAuthConfig({
                PFO_DASHBOARD_OPERATOR_AUTH_ENABLED: 'true',
                PFO_DASHBOARD_OPERATOR_TOKEN: TOKEN,
            }),
        ).toEqual({ enabled: true, token: TOKEN });
        expect(
            parseOperatorAuthConfig({
                PFO_DASHBOARD_OPERATOR_AUTH_ENABLED: ' true ',
                PFO_DASHBOARD_OPERATOR_TOKEN: TOKEN,
            }).enabled,
        ).toBe(true);
        expect(operatorAuthStatus({ enabled: true, token: TOKEN })).toEqual({
            operatorAuthEnabled: true,
        });
    });

    it('refuses startup on an unrecognised enable flag instead of failing open', () => {
        for (const value of ['yes', '1', 'on', 'enabled', 'tru', 'falsee']) {
            expect(
                () =>
                    parseOperatorAuthConfig({
                        PFO_DASHBOARD_OPERATOR_AUTH_ENABLED: value,
                        PFO_DASHBOARD_OPERATOR_TOKEN: TOKEN,
                    }),
                value,
            ).toThrow(/must be exactly "true" or "false"/);
        }
    });

    it('throws on a non-boolean enabled instead of silently disabling the gate', () => {
        for (const enabled of ['true', 'false', 'yes', 1, 0, null, {}, []]) {
            expect(
                () => resolveOperatorAuthConfig({ enabled, token: TOKEN }),
                JSON.stringify(enabled),
            ).toThrow(/"enabled" must be a boolean/);
            // On the request path the same malformed config denies
            // (never throws, never authorizes as if disabled).
            expect(isOperatorAuthorized(requestWith(undefined), { enabled, token: TOKEN })).toBe(false);
            expect(verifyOperatorToken(TOKEN, { enabled, token: TOKEN })).toBe(false);
        }
        // Absent/undefined keeps the disabled-by-default meaning.
        expect(resolveOperatorAuthConfig({})).toEqual({ enabled: false, token: null });
        expect(resolveOperatorAuthConfig({ enabled: undefined, token: TOKEN })).toEqual({
            enabled: false,
            token: null,
        });
        expect(resolveOperatorAuthConfig()).toEqual({ enabled: false, token: null });
    });

    it('fails closed when enabled without a usable token', () => {
        expect(() =>
            parseOperatorAuthConfig({ PFO_DASHBOARD_OPERATOR_AUTH_ENABLED: 'true' }),
        ).toThrow(/missing or shorter than 32/);
        expect(() =>
            parseOperatorAuthConfig({
                PFO_DASHBOARD_OPERATOR_AUTH_ENABLED: 'true',
                PFO_DASHBOARD_OPERATOR_TOKEN: 'too-short',
            }),
        ).toThrow(/shorter than 32/);
        expect(() =>
            parseOperatorAuthConfig({
                PFO_DASHBOARD_OPERATOR_AUTH_ENABLED: 'true',
                PFO_DASHBOARD_OPERATOR_TOKEN: 'a token with spaces that is long enough 0123456789',
            }),
        ).toThrow(/whitespace/);
        expect(() => resolveOperatorAuthConfig({ enabled: true })).toThrow(
            /missing or shorter than 32/,
        );
        expect(() =>
            resolveOperatorAuthConfig({
                enabled: true,
                token: 'x'.repeat(MIN_OPERATOR_TOKEN_LENGTH - 1),
            }),
        ).toThrow(/shorter than 32/);
        expect(
            resolveOperatorAuthConfig({
                enabled: true,
                token: 'aB3dEf7h'.repeat(MIN_OPERATOR_TOKEN_LENGTH / 8),
            }).enabled,
        ).toBe(true);
    });

    it('refuses a long but trivially repetitive token at startup', () => {
        for (const token of ['x'.repeat(32), 'ab'.repeat(20), 'password'.repeat(5)]) {
            expect(() => resolveOperatorAuthConfig({ enabled: true, token }))
                .toThrow(/distinct characters/);
            expect(() => parseOperatorAuthConfig({
                PFO_DASHBOARD_OPERATOR_AUTH_ENABLED: 'true',
                PFO_DASHBOARD_OPERATOR_TOKEN: token,
            })).toThrow(/distinct characters/);
        }
        // The documented generation shape (random, many distinct
        // characters) and an 8-distinct-character token both pass.
        expect(resolveOperatorAuthConfig({
            enabled: true, token: 'aB3dEf7h'.repeat(4),
        }).enabled).toBe(true);
    });

    it('never includes the token in a thrown configuration error', () => {
        let message = '';
        try {
            parseOperatorAuthConfig({
                PFO_DASHBOARD_OPERATOR_AUTH_ENABLED: 'true',
                PFO_DASHBOARD_OPERATOR_TOKEN: 'short-secret-token',
            });
        } catch (error) {
            message = error.message;
        }
        expect(message).not.toContain('short-secret-token');
    });
});

describe('operator token verification', () => {
    it('authorizes every request while the gate is disabled', () => {
        expect(isOperatorAuthorized(requestWith(undefined), { enabled: false })).toBe(true);
        expect(isOperatorAuthorized(requestWith('Bearer wrong'), undefined)).toBe(true);
    });

    it('authorizes only the exact Bearer token while the gate is enabled', () => {
        const config = { enabled: true, token: TOKEN };
        expect(isOperatorAuthorized(requestWith('Bearer ' + TOKEN), config)).toBe(true);
        expect(isOperatorAuthorized(requestWith('Bearer ' + OTHER_TOKEN), config)).toBe(false);
        expect(isOperatorAuthorized(requestWith('Bearer ' + TOKEN.slice(0, -1)), config)).toBe(
            false,
        );
        expect(isOperatorAuthorized(requestWith('Bearer ' + TOKEN + 'x'), config)).toBe(false);
    });

    it('rejects missing, malformed and non-Bearer credentials identically', () => {
        const config = { enabled: true, token: TOKEN };
        for (const authorization of [
            undefined,
            '',
            'Bearer',
            'Bearer ',
            'bearer ' + TOKEN,
            'Basic ' + TOKEN,
            TOKEN,
            'Bearer  ' + TOKEN,
        ]) {
            expect(
                isOperatorAuthorized(requestWith(authorization), config),
                JSON.stringify(authorization),
            ).toBe(false);
        }
        expect(isOperatorAuthorized({}, config)).toBe(false);
        expect(isOperatorAuthorized({ headers: { authorization: 42 } }, config)).toBe(false);
    });

    it('verifies a bare presented token for the session login, using the same compare', () => {
        const config = { enabled: true, token: TOKEN };
        expect(verifyOperatorToken(TOKEN, config)).toBe(true);
        expect(verifyOperatorToken(OTHER_TOKEN, config)).toBe(false);
        expect(verifyOperatorToken(TOKEN.slice(0, -1), config)).toBe(false);
        expect(verifyOperatorToken('', config)).toBe(false);
        expect(
            verifyOperatorToken('a token with spaces that is long enough 0123456789', config),
        ).toBe(false);
        expect(verifyOperatorToken(42, config)).toBe(false);
        expect(verifyOperatorToken(undefined, config)).toBe(false);
        // A login must never succeed while the gate is off.
        expect(verifyOperatorToken(TOKEN, { enabled: false })).toBe(false);
        expect(verifyOperatorToken(TOKEN, undefined)).toBe(false);
    });
});
