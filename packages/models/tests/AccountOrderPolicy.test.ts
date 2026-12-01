import { describe, expect, it } from 'vitest';

import { Identifier } from '@pfo/core';

import {
    Currency,
    FamilyAccount,
    InvestmentAccountType,
    validateFamilyAccountOrder,
} from '../src/index.js';

function account(fractionalSharesAllowed: boolean): FamilyAccount {
    return new FamilyAccount(Identifier.create('acct-1'), 'Asha brokerage', {
        memberId: 'member-1',
        institutionId: 'inst-1',
        type: InvestmentAccountType.Brokerage,
        currency: Currency.INR,
        ownershipBasis: 'actual',
        fractionalSharesAllowed,
    });
}

const ORDER_DATE = new Date('2026-11-30T00:00:00.000Z');

describe('validateFamilyAccountOrder', () => {
    it('accepts a whole-share buy with no rules supplied', () => {
        const result = validateFamilyAccountOrder({
            account: account(false),
            instrumentId: 'RELIANCE',
            side: 'buy',
            quantity: 10,
            priceMinorUnits: 250_000,
            heldQuantity: 0,
            orderDate: ORDER_DATE,
        });
        expect(result.accepted).toBe(true);
        if (result.accepted) {
            expect(result.quantity).toBe(10);
            expect(result.priceMinorUnits).toBe(250_000);
            expect(result.adjustments).toEqual([]);
            expect(result.appliedLotSizeRule).toBeNull();
            expect(result.appliedTickSizeRule).toBeNull();
            expect(result.limitations.length).toBeGreaterThan(0);
        }
    });

    it('rejects a fractional quantity when the account does not allow fractional shares', () => {
        const result = validateFamilyAccountOrder({
            account: account(false),
            instrumentId: 'RELIANCE',
            side: 'buy',
            quantity: 2.5,
            priceMinorUnits: 250_000,
            heldQuantity: 0,
            orderDate: ORDER_DATE,
            fractionalCapabilities: [
                { instrumentId: 'RELIANCE', enabled: true, maxDecimalPlaces: 2 },
            ],
        });
        expect(result.accepted).toBe(false);
        if (!result.accepted) {
            expect(result.reasons.join(' ')).toMatch(/does not allow fractional shares/);
        }
    });

    it('rejects a fractional quantity when no per-instrument capability is evidenced', () => {
        const result = validateFamilyAccountOrder({
            account: account(true),
            instrumentId: 'RELIANCE',
            side: 'buy',
            quantity: 2.5,
            priceMinorUnits: 250_000,
            heldQuantity: 0,
            orderDate: ORDER_DATE,
        });
        expect(result.accepted).toBe(false);
        if (!result.accepted) {
            expect(result.reasons.join(' ')).toMatch(/no fractional-share capability is evidenced/);
        }
    });

    it('accepts a fractional quantity only when account and instrument capabilities agree', () => {
        const result = validateFamilyAccountOrder({
            account: account(true),
            instrumentId: 'MF-UNITS',
            side: 'buy',
            quantity: 12.345,
            priceMinorUnits: 10_000,
            heldQuantity: 0,
            orderDate: ORDER_DATE,
            fractionalCapabilities: [
                { instrumentId: 'MF-UNITS', enabled: true, maxDecimalPlaces: 3 },
            ],
        });
        expect(result.accepted).toBe(true);
        if (result.accepted) {
            expect(result.quantity).toBe(12.345);
            const capability = result.appliedFractionalCapability;
            expect(capability?.enabled).toBe(true);
            if (capability?.enabled) {
                expect(capability.maxDecimalPlaces).toBe(3);
            }
        }
    });

    it('rejects a fractional quantity beyond the stated precision', () => {
        const result = validateFamilyAccountOrder({
            account: account(true),
            instrumentId: 'MF-UNITS',
            side: 'buy',
            quantity: 12.3456,
            priceMinorUnits: 10_000,
            heldQuantity: 0,
            orderDate: ORDER_DATE,
            fractionalCapabilities: [
                { instrumentId: 'MF-UNITS', enabled: true, maxDecimalPlaces: 3 },
            ],
        });
        expect(result.accepted).toBe(false);
        if (!result.accepted) {
            expect(result.reasons.join(' ')).toMatch(
                /not exactly representable at 3 decimal places/,
            );
        }
    });

    it('rejects a lot-size violation and rounds down under round-down-to-lot', () => {
        const lotRule = {
            instrumentId: 'NIFTY-FUT',
            lotSize: 25,
            nonMultiplePolicy: 'reject-order' as const,
            effectiveFrom: '2026-01-01',
            source: 'NSE circular 2026-01-01 (fixture)',
        };
        const rejected = validateFamilyAccountOrder({
            account: account(false),
            instrumentId: 'NIFTY-FUT',
            side: 'buy',
            quantity: 30,
            priceMinorUnits: 100_000,
            heldQuantity: 0,
            orderDate: ORDER_DATE,
            lotSizeRules: [lotRule],
        });
        expect(rejected.accepted).toBe(false);
        if (!rejected.accepted) {
            expect(rejected.reasons.join(' ')).toMatch(/not a whole multiple of the lot size 25/);
        }

        const rounded = validateFamilyAccountOrder({
            account: account(false),
            instrumentId: 'NIFTY-FUT',
            side: 'buy',
            quantity: 30,
            priceMinorUnits: 100_000,
            heldQuantity: 0,
            orderDate: ORDER_DATE,
            lotSizeRules: [{ ...lotRule, nonMultiplePolicy: 'round-down-to-lot' }],
        });
        expect(rounded.accepted).toBe(true);
        if (rounded.accepted) {
            expect(rounded.quantity).toBe(25);
            expect(rounded.adjustments).toHaveLength(1);
            expect(rounded.appliedLotSizeRule?.source).toBe('NSE circular 2026-01-01 (fixture)');
        }
    });

    it('does not apply a rule whose effective date is after the order date', () => {
        const result = validateFamilyAccountOrder({
            account: account(false),
            instrumentId: 'NIFTY-FUT',
            side: 'buy',
            quantity: 30,
            priceMinorUnits: 100_000,
            heldQuantity: 0,
            orderDate: ORDER_DATE,
            lotSizeRules: [
                {
                    instrumentId: 'NIFTY-FUT',
                    lotSize: 25,
                    nonMultiplePolicy: 'reject-order',
                    effectiveFrom: '2026-12-01',
                    source: 'NSE circular 2026-12-01 (fixture)',
                },
            ],
        });
        expect(result.accepted).toBe(true);
        if (result.accepted) {
            expect(result.appliedLotSizeRule).toBeNull();
            expect(result.inactiveRules).toHaveLength(1);
            expect(result.inactiveRules[0]).toMatch(/not yet effective/);
        }
    });

    it('rejects an off-tick price and rounds to the nearest tick under round-to-nearest-tick', () => {
        const tickRule = {
            instrumentId: 'RELIANCE',
            tickSizeMinorUnits: 5,
            offGridPolicy: 'reject-order' as const,
            effectiveFrom: '2026-01-01',
            source: 'NSE circular 2026-01-01 (fixture)',
        };
        const rejected = validateFamilyAccountOrder({
            account: account(false),
            instrumentId: 'RELIANCE',
            side: 'buy',
            quantity: 10,
            priceMinorUnits: 250_003,
            heldQuantity: 0,
            orderDate: ORDER_DATE,
            tickSizeRules: [tickRule],
        });
        expect(rejected.accepted).toBe(false);
        if (!rejected.accepted) {
            expect(rejected.reasons.join(' ')).toMatch(/not on the 5-paise tick grid/);
        }

        const rounded = validateFamilyAccountOrder({
            account: account(false),
            instrumentId: 'RELIANCE',
            side: 'buy',
            quantity: 10,
            priceMinorUnits: 250_003,
            heldQuantity: 0,
            orderDate: ORDER_DATE,
            tickSizeRules: [{ ...tickRule, offGridPolicy: 'round-to-nearest-tick' }],
        });
        expect(rounded.accepted).toBe(true);
        if (rounded.accepted) {
            expect(rounded.priceMinorUnits).toBe(250_005);
            expect(rounded.adjustments).toHaveLength(1);
        }
    });

    it('rejects a sell larger than the settled holding: no shorts, no partial fill', () => {
        const result = validateFamilyAccountOrder({
            account: account(false),
            instrumentId: 'RELIANCE',
            side: 'sell',
            quantity: 11,
            priceMinorUnits: 250_000,
            heldQuantity: 10,
            orderDate: ORDER_DATE,
        });
        expect(result.accepted).toBe(false);
        if (!result.accepted) {
            expect(result.reasons.join(' ')).toMatch(/short positions are not supported/);
            expect(result.limitations.join(' ')).toMatch(/Short selling is NOT supported/);
        }
    });

    it('accepts a sell up to the settled holding', () => {
        const result = validateFamilyAccountOrder({
            account: account(false),
            instrumentId: 'RELIANCE',
            side: 'sell',
            quantity: 10,
            priceMinorUnits: 250_000,
            heldQuantity: 10,
            orderDate: ORDER_DATE,
        });
        expect(result.accepted).toBe(true);
    });

    it('rejects a fill value that is not representable in whole paise', () => {
        const result = validateFamilyAccountOrder({
            account: account(true),
            instrumentId: 'MF-UNITS',
            side: 'buy',
            quantity: 0.001,
            priceMinorUnits: 333,
            heldQuantity: 0,
            orderDate: ORDER_DATE,
            fractionalCapabilities: [
                { instrumentId: 'MF-UNITS', enabled: true, maxDecimalPlaces: 3 },
            ],
        });
        expect(result.accepted).toBe(false);
        if (!result.accepted) {
            expect(result.reasons.join(' ')).toMatch(/not representable in whole paise/);
        }
    });

    it('throws for malformed input: unknown fields, duplicate rules, bad effective dates', () => {
        expect(() =>
            validateFamilyAccountOrder({
                account: account(false),
                instrumentId: 'RELIANCE',
                side: 'buy',
                quantity: 10,
                priceMinorUnits: 250_000,
                heldQuantity: 0,
                orderDate: ORDER_DATE,
                surprise: true,
            }),
        ).toThrow(/unknown field/);
        expect(() =>
            validateFamilyAccountOrder({
                account: account(false),
                instrumentId: 'RELIANCE',
                side: 'buy',
                quantity: 10,
                priceMinorUnits: 250_000,
                heldQuantity: 0,
                orderDate: ORDER_DATE,
                lotSizeRules: [
                    {
                        instrumentId: 'RELIANCE',
                        lotSize: 1,
                        nonMultiplePolicy: 'reject-order',
                        effectiveFrom: '2026-01-01',
                        source: 'S',
                    },
                    {
                        instrumentId: 'RELIANCE',
                        lotSize: 2,
                        nonMultiplePolicy: 'reject-order',
                        effectiveFrom: '2026-01-01',
                        source: 'S',
                    },
                ],
            }),
        ).toThrow(/Duplicate lot size rule/);
        expect(() =>
            validateFamilyAccountOrder({
                account: account(false),
                instrumentId: 'RELIANCE',
                side: 'buy',
                quantity: 10,
                priceMinorUnits: 250_000,
                heldQuantity: 0,
                orderDate: ORDER_DATE,
                lotSizeRules: [
                    {
                        instrumentId: 'RELIANCE',
                        lotSize: 1,
                        nonMultiplePolicy: 'reject-order',
                        effectiveFrom: '2026-02-30',
                        source: 'S',
                    },
                ],
            }),
        ).toThrow(/real calendar date/);
        expect(() =>
            validateFamilyAccountOrder({
                account: account(false),
                instrumentId: 'RELIANCE',
                side: 'buy',
                quantity: 10,
                priceMinorUnits: 250_000,
                heldQuantity: 0,
                orderDate: ORDER_DATE,
                lotSizeRules: [
                    {
                        instrumentId: 'RELIANCE',
                        lotSize: 1,
                        nonMultiplePolicy: 'reject-order',
                        effectiveFrom: '2026-01-01',
                        source: ' ',
                    },
                ],
            }),
        ).toThrow(/source must be a non-empty string/);
    });
});
