import { describe, expect, it } from 'vitest';
import { parseNseEquityListCsv } from '@pfo/market-data';

import { createInstrumentMaster, resolveQuantityReferences } from '../src/instrument-master.js';
import { instrumentMasterEntriesFromNseEquityList } from '../src/nse-instrument-master.js';

/**
 * Securities-list excerpt: real NSE rows captured 2026-11-30 from
 * https://archives.nseindia.com/content/equities/EQUITY_L.csv
 * (RELIANCE, INFY, TCS in EQ; 21STCENMGM in BE).
 */
const EQUITY_LIST_EXCERPT = [
    'SYMBOL,NAME OF COMPANY, SERIES, DATE OF LISTING, PAID UP VALUE, MARKET LOT, ISIN NUMBER, FACE VALUE',
    'RELIANCE,Reliance Industries Limited,EQ,29-NOV-1995,10,1,INE002A01018,10',
    'INFY,Infosys Limited,EQ,08-FEB-1995,5,1,INE009A01021,5',
    'TCS,Tata Consultancy Services Limited,EQ,25-AUG-2004,1,1,INE467B01029,1',
    '21STCENMGM,21st Century Management Services Limited,BE,03-MAY-1995,10,1,INE253B01015,10',
].join('\n');

const options = {
    sourceEvidenceId: 'nse:equity-list:2026-11-30',
    recordedAt: '2026-11-30T00:00:00.000Z',
};

describe('NSE securities list to instrument master', () => {
    it('converts EQ rows with real names, ISINs and market lots, and reports non-EQ rows as skipped', () => {
        const rows = parseNseEquityListCsv(EQUITY_LIST_EXCERPT);
        const { entries, skipped } = instrumentMasterEntriesFromNseEquityList(rows, options);
        expect(entries).toHaveLength(3);
        const infy = entries.find((entry) => entry.instrumentId === 'INFY');
        expect(infy).toEqual({
            instrumentId: 'INFY',
            name: 'Infosys Limited',
            symbol: 'INFY',
            isin: 'INE009A01021',
            exchange: 'NSE',
            currency: 'INR',
            lotSize: 1,
            sourceEvidenceId: 'nse:equity-list:2026-11-30',
            sourceName: 'NSE securities list (EQUITY_L.csv)',
            recordedAt: '2026-11-30T00:00:00.000Z',
        });
        expect(skipped).toEqual([
            {
                symbol: '21STCENMGM',
                series: 'BE',
                reason: 'Series BE is out of scope; only SERIES=EQ rows are converted to instrument-master entries.',
            },
        ]);
        const master = createInstrumentMaster(entries);
        expect(master.size).toBe(3);
        expect(master.get('RELIANCE')?.name).toBe('Reliance Industries Limited');
        // The securities list carries no tick size: it stays missing, never defaulted.
        expect(resolveQuantityReferences(master, 'RELIANCE')).toEqual({
            instrumentId: 'RELIANCE',
            lotSize: 1,
            tickSizeMinorUnits: undefined,
            missing: ['tickSizeMinorUnits'],
        });
    });

    it('skips a duplicate symbol repeat instead of overwriting the first entry', () => {
        const rows = parseNseEquityListCsv(
            EQUITY_LIST_EXCERPT +
                '\nRELIANCE,Reliance Industries Limited,EQ,29-NOV-1995,10,1,INE002A01018,10',
        );
        const { entries, skipped } = instrumentMasterEntriesFromNseEquityList(rows, options);
        expect(entries).toHaveLength(3);
        expect(skipped).toHaveLength(2);
        expect(skipped[1]?.reason).toContain('Duplicate symbol RELIANCE');
    });

    it('requires provenance and refuses invalid options', () => {
        const rows = parseNseEquityListCsv(EQUITY_LIST_EXCERPT);
        expect(() =>
            instrumentMasterEntriesFromNseEquityList(rows, { ...options, sourceEvidenceId: '' }),
        ).toThrow(/sourceEvidenceId/i);
        expect(() =>
            instrumentMasterEntriesFromNseEquityList(rows, {
                ...options,
                recordedAt: 'not-a-date',
            }),
        ).toThrow(/recordedAt/i);
        expect(() =>
            instrumentMasterEntriesFromNseEquityList('not-an-array' as never, options),
        ).toThrow(/array/i);
    });
});
