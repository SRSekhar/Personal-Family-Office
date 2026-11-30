import { describe, expect, it } from 'vitest';

import type { SimulationQuantityPolicies } from '../src/quantity-policies.js';
import {
    describeSimulationQuantityPolicies,
    fromScaledQuantity,
    greatestCommonDivisor,
    largestRepresentableQuantity,
    representabilityStep,
    resolveSimulationQuantityPolicies,
    roundToNearestTick,
    toScaledQuantity
} from '../src/quantity-policies.js';

// Synthetic fixtures only; no live market data is used anywhere here.
// These tests cover validation of the caller-supplied lot-size,
// tick-size, fractional-share and short-position policies (Workstream H).
// No NSE lot size, tick size or short-sale rule is asserted here: the
// module under test deliberately hardcodes none of them.
const known = new Set(['instrument-1', 'instrument-2']);

describe('simulation quantity policies (lot size, tick size, fractional shares, short positions)', () => {
    it('(1) resolves absent policies to the safe defaults: whole shares, no lot/tick rules, no fractional shares, shorts rejected', () => {
        const resolved = resolveSimulationQuantityPolicies(undefined, known);
        expect(resolved.lotSizeRules).toEqual([]);
        expect(resolved.tickSizeRules).toEqual([]);
        expect(resolved.fractionalSharesEnabled).toBe(false);
        expect(resolved.fractionalMaxDecimalPlaces).toBeNull();
        expect(resolved.quantityScale).toBe(1);
        expect(resolved.shortPositionsMode).toBe('rejected');
        const limitation = describeSimulationQuantityPolicies(resolved);
        expect(limitation).toMatch(/no lot-size rule was configured/i);
        expect(limitation).toMatch(/no tick-size rule was configured/i);
        expect(limitation).toMatch(/fractional shares are rejected/i);
        expect(limitation).toMatch(/short selling is NOT supported/i);
        expect(limitation).toMatch(/borrow cost/i);
        expect(limitation).toMatch(/open decisions/i);
    });

    it('(2) resolves explicit per-instrument lot and tick rules, sorted by instrumentId regardless of caller order', () => {
        const resolved = resolveSimulationQuantityPolicies({
            tickSizeRules: [
                { instrumentId: 'instrument-2', tickSizeMinorUnits: 5, offGridPolicy: 'round-to-nearest-tick' },
                { instrumentId: 'instrument-1', tickSizeMinorUnits: 50, offGridPolicy: 'reject-order' }
            ],
            lotSizeRules: [
                { instrumentId: 'instrument-2', lotSize: 15, nonMultiplePolicy: 'round-down-to-lot' },
                { instrumentId: 'instrument-1', lotSize: 25, nonMultiplePolicy: 'reject-order' }
            ]
        }, known);
        expect(resolved.lotSizeRules).toEqual([
            { instrumentId: 'instrument-1', lotSize: 25, nonMultiplePolicy: 'reject-order' },
            { instrumentId: 'instrument-2', lotSize: 15, nonMultiplePolicy: 'round-down-to-lot' }
        ]);
        expect(resolved.tickSizeRules).toEqual([
            { instrumentId: 'instrument-1', tickSizeMinorUnits: 50, offGridPolicy: 'reject-order' },
            { instrumentId: 'instrument-2', tickSizeMinorUnits: 5, offGridPolicy: 'round-to-nearest-tick' }
        ]);
        expect(resolved.lotSizeByInstrument.get('instrument-1')).toEqual(
            { instrumentId: 'instrument-1', lotSize: 25, nonMultiplePolicy: 'reject-order' }
        );
        const limitation = describeSimulationQuantityPolicies(resolved);
        expect(limitation).toMatch(/instrument-1: 25 shares, reject-order/i);
        expect(limitation).toMatch(/instrument-2: 15 shares, round-down-to-lot/i);
        expect(limitation).toMatch(/instrument-1: 50 minor units \(paise\), reject-order/i);
        expect(limitation).toMatch(/no NSE lot size is hardcoded/i);
        expect(limitation).toMatch(/no NSE tick size is hardcoded/i);
    });

    it('(3) rejects invalid lot-size rules fail-closed: bad lot size, bad policy, duplicate or unknown instrument', () => {
        const base: SimulationQuantityPolicies = {
            lotSizeRules: [{ instrumentId: 'instrument-1', lotSize: 25, nonMultiplePolicy: 'reject-order' }]
        };
        expect(() => resolveSimulationQuantityPolicies({
            lotSizeRules: [{ instrumentId: 'instrument-1', lotSize: 0, nonMultiplePolicy: 'reject-order' }]
        }, known)).toThrow(/lotSize must be a positive safe integer/i);
        expect(() => resolveSimulationQuantityPolicies({
            lotSizeRules: [{ instrumentId: 'instrument-1', lotSize: 2.5, nonMultiplePolicy: 'reject-order' }]
        }, known)).toThrow(/lotSize must be a positive safe integer/i);
        expect(() => resolveSimulationQuantityPolicies({
            lotSizeRules: [{ instrumentId: 'instrument-1', lotSize: 25, nonMultiplePolicy: 'round-up' as never }]
        }, known)).toThrow(/nonMultiplePolicy must be 'reject-order' or 'round-down-to-lot'/i);
        expect(() => resolveSimulationQuantityPolicies({
            lotSizeRules: [
                { instrumentId: 'instrument-1', lotSize: 25, nonMultiplePolicy: 'reject-order' },
                { instrumentId: 'instrument-1', lotSize: 50, nonMultiplePolicy: 'reject-order' }
            ]
        }, known)).toThrow(/duplicates the lot-size rule/i);
        expect(() => resolveSimulationQuantityPolicies({
            lotSizeRules: [{ instrumentId: 'instrument-unknown', lotSize: 25, nonMultiplePolicy: 'reject-order' }]
        }, known)).toThrow(/unknown instrument/i);
        expect(() => resolveSimulationQuantityPolicies({
            lotSizeRules: 'not-an-array' as never
        }, known)).toThrow(/lotSizeRules must be an array/i);
        expect(resolveSimulationQuantityPolicies(base, known).lotSizeRules).toHaveLength(1);
    });

    it('(4) rejects invalid tick-size rules fail-closed: bad tick size, bad policy, duplicate or unknown instrument', () => {
        expect(() => resolveSimulationQuantityPolicies({
            tickSizeRules: [{ instrumentId: 'instrument-1', tickSizeMinorUnits: 0, offGridPolicy: 'reject-order' }]
        }, known)).toThrow(/tickSizeMinorUnits must be a positive safe integer/i);
        expect(() => resolveSimulationQuantityPolicies({
            tickSizeRules: [{ instrumentId: 'instrument-1', tickSizeMinorUnits: -5, offGridPolicy: 'reject-order' }]
        }, known)).toThrow(/tickSizeMinorUnits must be a positive safe integer/i);
        expect(() => resolveSimulationQuantityPolicies({
            tickSizeRules: [{ instrumentId: 'instrument-1', tickSizeMinorUnits: 5, offGridPolicy: 'round-down' as never }]
        }, known)).toThrow(/offGridPolicy must be 'reject-order' or 'round-to-nearest-tick'/i);
        expect(() => resolveSimulationQuantityPolicies({
            tickSizeRules: [
                { instrumentId: 'instrument-1', tickSizeMinorUnits: 5, offGridPolicy: 'reject-order' },
                { instrumentId: 'instrument-1', tickSizeMinorUnits: 10, offGridPolicy: 'reject-order' }
            ]
        }, known)).toThrow(/duplicates the tick-size rule/i);
        expect(() => resolveSimulationQuantityPolicies({
            tickSizeRules: [{ instrumentId: 'instrument-unknown', tickSizeMinorUnits: 5, offGridPolicy: 'reject-order' }]
        }, known)).toThrow(/unknown instrument/i);
    });

    it('(5) rejects unknown fields anywhere in the policies rather than ignoring them', () => {
        expect(() => resolveSimulationQuantityPolicies({
            defaultLotSize: 25
        } as unknown as SimulationQuantityPolicies, known)).toThrow(/unknown field 'defaultLotSize'/i);
        expect(() => resolveSimulationQuantityPolicies({
            lotSizeRules: [{ instrumentId: 'instrument-1', lotSize: 25, nonMultiplePolicy: 'reject-order', exchange: 'NSE' } as never]
        }, known)).toThrow(/unknown field 'exchange'/i);
        expect(() => resolveSimulationQuantityPolicies({
            fractionalShares: { enabled: true, maxDecimalPlaces: 2, venue: 'NSE' } as never
        }, known)).toThrow(/unknown field 'venue'/i);
        expect(() => resolveSimulationQuantityPolicies('policies' as unknown as SimulationQuantityPolicies, known))
            .toThrow(/must be an object/i);
    });

    it('(6) fractional shares require an explicit opt-in with a valid precision; disabled must not carry a precision', () => {
        const enabled = resolveSimulationQuantityPolicies({ fractionalShares: { enabled: true, maxDecimalPlaces: 2 } }, known);
        expect(enabled.fractionalSharesEnabled).toBe(true);
        expect(enabled.fractionalMaxDecimalPlaces).toBe(2);
        expect(enabled.quantityScale).toBe(100);
        expect(describeSimulationQuantityPolicies(enabled)).toMatch(/fractional shares are ENABLED as an explicit caller assumption/i);
        expect(() => resolveSimulationQuantityPolicies({
            fractionalShares: { enabled: true } as never
        }, known)).toThrow(/maxDecimalPlaces is required/i);
        expect(() => resolveSimulationQuantityPolicies({
            fractionalShares: { enabled: true, maxDecimalPlaces: 0 }
        }, known)).toThrow(/must be a safe integer from 1 to 6/i);
        expect(() => resolveSimulationQuantityPolicies({
            fractionalShares: { enabled: true, maxDecimalPlaces: 7 }
        }, known)).toThrow(/must be a safe integer from 1 to 6/i);
        expect(() => resolveSimulationQuantityPolicies({
            fractionalShares: { enabled: 'yes' as never }
        }, known)).toThrow(/enabled must be a boolean/i);
        expect(() => resolveSimulationQuantityPolicies({
            fractionalShares: { enabled: false, maxDecimalPlaces: 2 }
        }, known)).toThrow(/must be absent when fractional shares are disabled/i);
        expect(resolveSimulationQuantityPolicies({ fractionalShares: { enabled: false } }, known).fractionalSharesEnabled).toBe(false);
    });

    it('(7) short positions accept only mode rejected; any other mode fails closed with the open decision named', () => {
        expect(resolveSimulationQuantityPolicies({ shortPositions: { mode: 'rejected' } }, known).shortPositionsMode).toBe('rejected');
        expect(() => resolveSimulationQuantityPolicies({
            shortPositions: { mode: 'allowed' as never }
        }, known)).toThrow(/not supported/i);
        expect(() => resolveSimulationQuantityPolicies({
            shortPositions: { mode: 'allowed' as never }
        }, known)).toThrow(/borrow cost/i);
        expect(() => resolveSimulationQuantityPolicies({
            shortPositions: {} as never
        }, known)).toThrow(/not supported/i);
    });

    it('(8) converts quantities to scaled integers exactly and rejects over-precise or non-positive quantities', () => {
        expect(toScaledQuantity(10, 1, null)).toBe(10);
        expect(toScaledQuantity(10.5, 100, 2)).toBe(1050);
        expect(fromScaledQuantity(1050, 100)).toBe(10.5);
        expect(() => toScaledQuantity(1.5, 1, null)).toThrow(/positive safe integer number of whole shares/i);
        expect(() => toScaledQuantity(0, 1, null)).toThrow(/positive safe integer/i);
        expect(() => toScaledQuantity(10.005, 100, 2)).toThrow(/at most 2 decimal place/i);
        expect(() => toScaledQuantity(-3, 100, 2)).toThrow(/positive finite number/i);
        expect(() => toScaledQuantity(Number.NaN, 100, 2)).toThrow(/positive finite number/i);
    });

    it('(9) computes the paise-representability step and rounds prices to the nearest tick', () => {
        expect(greatestCommonDivisor(10005, 100)).toBe(5);
        expect(greatestCommonDivisor(10000, 100)).toBe(100);
        // Whole shares: step is always 1.
        expect(representabilityStep([10005, 10000], 1)).toBe(1);
        // 0.5 shares at INR 100.05 (10005 paise) with 2 decimal places:
        // quantities must be multiples of 20 scaled units (0.20 shares).
        expect(representabilityStep([10005], 100)).toBe(20);
        expect(largestRepresentableQuantity(50, 20)).toBe(40);
        expect(largestRepresentableQuantity(40, 20)).toBe(40);
        expect(largestRepresentableQuantity(19, 20)).toBe(0);
        // INR 100.00 at 2 decimal places: every 0.01-share step is representable.
        expect(representabilityStep([10000], 100)).toBe(1);
        expect(roundToNearestTick(10003, 50)).toBe(10000);
        expect(roundToNearestTick(10003, 5)).toBe(10005);
        expect(roundToNearestTick(10002, 5)).toBe(10000);
        expect(roundToNearestTick(10000, 5)).toBe(10000);
    });
});
