import { describe, expect, it } from 'vitest';

import {
    ASSET_CLASSES,
    ASSET_CLASS_CATEGORIES,
    assetClassForInvestmentType,
    categoryForAssetClass,
    INVESTMENT_CATEGORIES,
    InvestmentType,
    normalizeManualAssetClass,
    parseAssetClass,
} from '../src/index.js';

describe('InvestmentTaxonomy', () => {
    it('maps every asset class to exactly one category', () => {
        expect(Object.keys(ASSET_CLASS_CATEGORIES).sort()).toEqual([...ASSET_CLASSES].sort());
        for (const assetClass of ASSET_CLASSES) {
            expect(INVESTMENT_CATEGORIES).toContain(categoryForAssetClass(assetClass));
        }
        // Spot-check the regrouping: equity classes land in equity, retirement in debt.
        expect(categoryForAssetClass('listed-equity')).toBe('equity');
        expect(categoryForAssetClass('equity-mutual-fund')).toBe('equity');
        expect(categoryForAssetClass('equity-etf')).toBe('equity');
        expect(categoryForAssetClass('debt-mutual-fund')).toBe('debt');
        expect(categoryForAssetClass('hybrid-mutual-fund')).toBe('hybrid');
        expect(categoryForAssetClass('gold-etf')).toBe('gold-and-precious-metals');
        expect(categoryForAssetClass('gold')).toBe('gold-and-precious-metals');
        expect(categoryForAssetClass('ppf')).toBe('debt');
        expect(categoryForAssetClass('nps')).toBe('debt');
        expect(categoryForAssetClass('fixed-deposit')).toBe('debt');
        expect(categoryForAssetClass('real-estate')).toBe('real-estate');
        expect(categoryForAssetClass('cash')).toBe('cash');
        expect(categoryForAssetClass('cryptocurrency')).toBe('other');
    });

    it('parses canonical classes and rejects anything else', () => {
        expect(parseAssetClass('listed-equity')).toBe('listed-equity');
        expect(() => parseAssetClass('equity')).toThrow(/never inferred or defaulted/);
        expect(() => parseAssetClass('mutual-fund')).toThrow(/never inferred or defaulted/);
        expect(() => parseAssetClass(undefined)).toThrow(/never inferred or defaulted/);
    });

    it('determines the class from the instrument type when the type is unambiguous', () => {
        expect(assetClassForInvestmentType(InvestmentType.Equity)).toBe('listed-equity');
        expect(assetClassForInvestmentType(InvestmentType.Bond)).toBe('bond');
        expect(assetClassForInvestmentType(InvestmentType.FixedDeposit)).toBe('fixed-deposit');
        expect(assetClassForInvestmentType(InvestmentType.PublicProvidentFund)).toBe('ppf');
        expect(assetClassForInvestmentType(InvestmentType.NationalPensionSystem)).toBe('nps');
        expect(assetClassForInvestmentType(InvestmentType.Gold)).toBe('gold');
        expect(assetClassForInvestmentType(InvestmentType.RealEstateInvestment)).toBe(
            'real-estate',
        );
    });

    it('requires an explicit class for mutual funds and ETFs, and refuses a wrong one', () => {
        expect(() => assetClassForInvestmentType(InvestmentType.MutualFund)).toThrow(
            /requires an explicit asset class/,
        );
        expect(() => assetClassForInvestmentType(InvestmentType.ETF)).toThrow(
            /requires an explicit asset class/,
        );
        expect(assetClassForInvestmentType(InvestmentType.MutualFund, 'debt-mutual-fund')).toBe(
            'debt-mutual-fund',
        );
        expect(assetClassForInvestmentType(InvestmentType.ETF, 'gold-etf')).toBe('gold-etf');
        expect(() =>
            assetClassForInvestmentType(InvestmentType.MutualFund, 'listed-equity'),
        ).toThrow(/cannot be classified as 'listed-equity'/);
        expect(() => assetClassForInvestmentType(InvestmentType.ETF, 'bond')).toThrow(
            /cannot be classified as 'bond'/,
        );
    });

    it('refuses an explicit class that disagrees with the type-determined class', () => {
        expect(() =>
            assetClassForInvestmentType(InvestmentType.Equity, 'debt-mutual-fund'),
        ).toThrow(/disagrees with the class 'listed-equity'/);
        expect(assetClassForInvestmentType(InvestmentType.Equity, 'listed-equity')).toBe(
            'listed-equity',
        );
    });

    it('normalizes unambiguous legacy manual-holding classes and rejects ambiguous ones', () => {
        expect(normalizeManualAssetClass('equity')).toBe('listed-equity');
        expect(normalizeManualAssetClass('real-estate')).toBe('real-estate');
        expect(normalizeManualAssetClass('ppf')).toBe('ppf');
        expect(normalizeManualAssetClass('fixed-deposit')).toBe('fixed-deposit');
        expect(normalizeManualAssetClass('cash')).toBe('cash');
        expect(normalizeManualAssetClass('listed-equity')).toBe('listed-equity');
        expect(() => normalizeManualAssetClass('mutual-fund')).toThrow(
            /reclassify the holding explicitly as 'equity-mutual-fund'/,
        );
        expect(() => normalizeManualAssetClass('etf')).toThrow(
            /reclassify the holding explicitly as 'equity-etf'/,
        );
        expect(() => normalizeManualAssetClass('mystery-asset')).toThrow(
            /not a canonical asset class/,
        );
    });
});
