import { describe, expect, it } from 'vitest';

import {
    formatInr,
    formatInrPaise,
    formatPercent,
    escapeHtml,
    paginate,
    pageList,
    parseRupeesToPaise,
    validateIsoDate,
    validateRequiredString,
    validateSelect,
} from './ux-toolkit.js';

describe('ux-toolkit formatting', () => {
    it('formats whole rupees and integer paise in Indian notation', () => {
        expect(formatInr(1234567)).toBe('₹12,34,567');
        expect(formatInrPaise(123456700)).toBe('₹12,34,567.00');
        expect(formatInrPaise(50)).toBe('₹0.50');
        expect(formatPercent(0.123)).toBe('12.3%');
        expect(() => formatInrPaise(1.5)).toThrow('integer number of paise');
    });

    it('escapes HTML in user-supplied text', () => {
        expect(escapeHtml('<a href="x">&\'')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&#39;');
    });
});

describe('ux-toolkit pagination', () => {
    it('pages a list and clamps out-of-range pages', () => {
        const items = Array.from({ length: 25 }, (_, index) => index + 1);
        expect(paginate(items, 2, 10)).toEqual({
            pageItems: [11, 12, 13, 14, 15, 16, 17, 18, 19, 20],
            page: 2, pageCount: 3, total: 25, firstItem: 11, lastItem: 20,
        });
        expect(paginate(items, 99, 10).page).toBe(3);
        expect(paginate([], 1, 10)).toEqual({
            pageItems: [], page: 1, pageCount: 1, total: 0, firstItem: 0, lastItem: 0,
        });
        expect(() => paginate(items, 1, 0)).toThrow('positive integer');
    });

    it('builds compact page lists with ellipses', () => {
        expect(pageList(1, 1)).toEqual([1]);
        expect(pageList(1, 7)).toEqual([1, 2, 3, 4, 5, 6, 7]);
        expect(pageList(5, 12)).toEqual([1, 2, '…', 4, 5, 6, '…', 11, 12]);
        expect(pageList(11, 12)).toEqual([1, 2, '…', 10, 11, 12]);
    });
});

describe('ux-toolkit form validation', () => {
    it('converts decimal rupees to integer paise without rounding', () => {
        expect(parseRupeesToPaise('₹1,23,456.78', 'Value')).toEqual({ paise: 12345678 });
        expect(parseRupeesToPaise('0.50', 'Value')).toEqual({ paise: 50 });
        expect(parseRupeesToPaise('10.005', 'Value').error).toMatch('at most two decimal places');
        expect(parseRupeesToPaise('-5', 'Value').error).toMatch('must not be negative');
        expect(parseRupeesToPaise('-5.50', 'Value', { allowNegative: true })).toEqual({ paise: -550 });
        expect(parseRupeesToPaise('0', 'Value').error).toMatch('greater than zero');
        expect(parseRupeesToPaise('abc', 'Value').error).toMatch('must be a rupee amount');
        expect(parseRupeesToPaise('', 'Value').error).toMatch('is required');
    });

    it('validates dates, required text and select values', () => {
        expect(validateIsoDate('2026-02-29', 'As-of date')).toMatch('real calendar date');
        expect(validateIsoDate('2026-11-30', 'As-of date')).toBeNull();
        expect(validateIsoDate('30/11/2026', 'As-of date')).toMatch('YYYY-MM-DD');
        expect(validateRequiredString('  ', 'Name')).toMatch('is required');
        expect(validateRequiredString('Self', 'Name')).toBeNull();
        expect(validateSelect('bank', ['bank', 'broker'], 'Kind')).toBeNull();
        expect(validateSelect('x', ['bank', 'broker'], 'Kind')).toMatch('must be one of');
    });
});
