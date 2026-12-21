import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

import {
    optionalAssumptionPaise,
    requiredAssumptionNumber,
    requiredAssumptionPaise,
    requiredAssumptionPercent,
} from './fire-simulator-input.js';

describe('FIRE simulator explicit assumptions', () => {
    it('blank assumptions fail closed instead of silently becoming 0%', () => {
        // Regression: the Sensitivity / Monte Carlo buttons bypass form
        // required-validation, and Number('') === 0 turned blank return,
        // inflation, withdrawal and volatility fields into 0%.
        for (const blank of ['', '   ', null, undefined]) {
            expect(() => requiredAssumptionPercent(blank, 'Expected annual return (%)')).toThrow(
                /Expected annual return \(%\) is required/,
            );
            expect(() => requiredAssumptionNumber(blank, 'Current age')).toThrow(
                /Current age is required/,
            );
        }
        expect(() => requiredAssumptionPercent('', 'Monte Carlo volatility (%)')).toThrow(
            /no default is assumed/,
        );
    });

    it('explicit values, including an explicit 0, are honoured', () => {
        expect(requiredAssumptionPercent('8', 'Expected annual return (%)')).toBe(0.08);
        expect(requiredAssumptionPercent('0', 'Annual inflation (%)')).toBe(0);
        expect(requiredAssumptionPercent(' -2.5 ', 'Expected annual return (%)')).toBe(-0.025);
        expect(requiredAssumptionNumber('50', 'Target FI age')).toBe(50);
    });

    it('contribution growth is not prefilled with a silent 0% assumption', async () => {
        // Regression (owner ruling 7A): the growth field carried
        // value="0", silently assuming 0% contribution growth while
        // every other assumption started blank.
        const html = await readFile(new URL('./index.html', import.meta.url), 'utf8');
        const growthInput = /<input id="firesim-growth"[^>]*>/.exec(html)?.[0] ?? '';
        expect(growthInput).not.toBe('');
        expect(growthInput).not.toContain('value=');
        expect(growthInput).toContain('required');
        expect(growthInput).toContain('placeholder="Choose explicitly"');
        expect(() => requiredAssumptionPercent('', 'Annual contribution growth (%)')).toThrow(
            /Annual contribution growth \(%\) is required/,
        );
        // An explicit 0 chosen by the user is still honoured.
        expect(requiredAssumptionPercent('0', 'Annual contribution growth (%)')).toBe(0);
    });

    it('every required and explicit-only simulator field starts blank (ruling 7A)', async () => {
        const html = await readFile(new URL('./index.html', import.meta.url), 'utf8');
        const tagFor = (id) => new RegExp(`<input id="${id}"[^>]*>`).exec(html)?.[0] ?? '';
        // Required: age, contribution growth, return, inflation,
        // expenses, withdrawal and both ages must be chosen explicitly.
        for (const id of [
            'firesim-age', 'firesim-growth', 'firesim-return', 'firesim-inflation',
            'firesim-expenses', 'firesim-withdrawal', 'firesim-target-age', 'firesim-life-age',
        ]) {
            expect(tagFor(id), id).not.toBe('');
            expect(tagFor(id), id).toContain('required');
            expect(tagFor(id), id).not.toContain('value=');
        }
        // Explicit-only when used: Monte Carlo volatility and the
        // scenario-compare return/inflation assumptions (and labels).
        for (const id of [
            'firesim-mc-volatility',
            'firesim-scenario-a-name', 'firesim-scenario-a-return', 'firesim-scenario-a-inflation',
            'firesim-scenario-b-name', 'firesim-scenario-b-return', 'firesim-scenario-b-inflation',
        ]) {
            expect(tagFor(id), id).not.toBe('');
            expect(tagFor(id), id).not.toContain('value=');
        }
    });

    it('non-numeric assumptions are refused with the field named', () => {
        expect(() => requiredAssumptionPercent('eight', 'Expected annual return (%)')).toThrow(
            /Expected annual return \(%\) must be a number/,
        );
    });
});

describe('FIRE simulator money inputs (ruling 5B)', () => {
    it('converts rupees to paise exactly', () => {
        expect(requiredAssumptionPaise('50000.50', 'Monthly expenses today (₹)')).toBe(5000050);
        expect(optionalAssumptionPaise('', 'Loan EMI (₹)')).toBe(0);
        expect(optionalAssumptionPaise('0', 'Loan EMI (₹)')).toBe(0);
    });

    it('refuses sub-paise money instead of rounding it', () => {
        expect(() => requiredAssumptionPaise('50000.505', 'Monthly expenses today (₹)'))
            .toThrow(/Monthly expenses today \(₹\) must be exact to paise; sub-paise amounts are refused/);
        expect(() => optionalAssumptionPaise('100.001', 'Investable assets (₹)'))
            .toThrow(/sub-paise amounts are refused, not rounded/);
        expect(() => requiredAssumptionPaise('', 'Monthly expenses today (₹)'))
            .toThrow(/is required/);
    });
});
