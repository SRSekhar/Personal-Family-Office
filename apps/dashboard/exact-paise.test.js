import { describe, expect, it } from 'vitest';

import {
    amountTextExceedsPaisePrecision,
    isExactPaiseAmount,
    parseExactPaiseText,
} from './exact-paise.js';

describe('exact-paise amounts (owner ruling 5B)', () => {
    it('accepts whole-paise stored amounts despite float representation', () => {
        for (const value of [0, 100, 100.1, 100.12, 0.29, -50.25, 1234567.89]) {
            expect(isExactPaiseAmount(value)).toBe(true);
        }
    });

    it('refuses sub-paise stored amounts and non-numbers', () => {
        for (const value of [100.123, 0.001, -1.005, Number.NaN, Infinity, '100.12', null]) {
            expect(isExactPaiseAmount(value)).toBe(false);
        }
    });

    it('flags CSV amount text with more than two decimal places', () => {
        for (const text of ['100.123', '100.100', '0.001', '1e-3', '1.23456e2', '-9.999']) {
            expect(amountTextExceedsPaisePrecision(text)).toBe(true);
        }
        for (const text of ['100', '100.1', '100.12', ' 100.12 ', '.5', '1e2', '1.2e1', 'abc', '']) {
            expect(amountTextExceedsPaisePrecision(text)).toBe(false);
        }
    });

    it('parses money input text to integer paise without rounding', () => {
        expect(parseExactPaiseText('100', 'Amount')).toBe(10000);
        expect(parseExactPaiseText('100.1', 'Amount')).toBe(10010);
        expect(parseExactPaiseText(' 0.29 ', 'Amount')).toBe(29);
        expect(parseExactPaiseText('100.100', 'Amount')).toBe(10010);
        expect(parseExactPaiseText('-50.25', 'Amount')).toBe(-5025);
        expect(parseExactPaiseText('1.5e3', 'Amount')).toBe(150000);
        expect(parseExactPaiseText('0.000', 'Amount')).toBe(0);
    });

    it('refuses sub-paise money input instead of rounding it', () => {
        for (const text of ['100.123', '100.125', '0.001', '1e-3']) {
            expect(() => parseExactPaiseText(text, 'Monthly expenses'))
                .toThrow(/Monthly expenses must be exact to paise; sub-paise amounts are refused/);
        }
        expect(() => parseExactPaiseText('eight', 'Monthly expenses'))
            .toThrow(/Monthly expenses must be a number/);
        expect(() => parseExactPaiseText('', 'Monthly expenses'))
            .toThrow(/Monthly expenses must be a number/);
    });
});
