import { describe, expect, it } from 'vitest';

import { Currency } from '@pfo/models';
import type { BacktestDataset } from '../src/contracts.js';
import type { InstrumentMasterEntry } from '../src/instrument-master.js';
import {
    checkDatasetInstrument,
    createInstrumentMaster,
    resolveQuantityReferences,
    validateInstrumentMasterEntry
} from '../src/instrument-master.js';

// Synthetic fixtures only; no live market data is used anywhere here.
// Instrument identities, lot sizes and tick sizes below are invented
// caller-supplied references for testing the registry, not NSE facts.
function makeEntry(overrides?: Partial<InstrumentMasterEntry>): InstrumentMasterEntry {
    return {
        instrumentId: 'instrument-1',
        name: 'Synthetic Instrument',
        symbol: 'SYN',
        isin: 'INSYN000001',
        exchange: 'NSE',
        currency: Currency.INR,
        lotSize: 100,
        tickSizeMinorUnits: 5,
        sourceEvidenceId: 'synthetic-evidence-1',
        sourceName: 'Synthetic register',
        recordedAt: '2026-01-01T00:00:00.000Z',
        ...overrides
    };
}

function makeDataset(overrides?: Partial<BacktestDataset['instrument']>): BacktestDataset {
    return {
        id: 'dataset-1',
        version: 1,
        instrument: {
            instrumentId: 'instrument-1',
            name: 'Synthetic Instrument',
            currency: Currency.INR,
            symbol: 'SYN',
            exchange: 'NSE',
            isin: 'INSYN000001',
            ...overrides
        },
        interval: '1d',
        adjustmentBasis: 'unadjusted',
        marketTimeZone: 'Asia/Kolkata',
        source: {
            kind: 'user-supplied',
            name: 'Synthetic fixture',
            licenseName: 'Synthetic fixture terms',
            licenseStatus: 'reviewed',
            attributionText: 'Synthetic test data; not live market data.',
            retrievedAt: '2026-01-01T00:00:00.000Z',
            contentDigest: 'a'.repeat(64),
            licenseReviewedAt: '2026-01-01T00:00:00.000Z',
            pointInTimeStatus: 'per-observation'
        },
        contentDigest: 'a'.repeat(64),
        recordedAt: '2026-01-02T12:00:00.000Z',
        coverage: {
            startAt: '2025-12-31T00:00:00.000Z',
            endAt: '2026-01-02T23:59:59.000Z',
            status: 'complete',
            expectedBarEndAt: ['2026-01-01T10:00:00.000Z', '2026-01-02T10:00:00.000Z']
        },
        bars: []
    };
}

describe('instrument-master registry', () => {
    it('accepts a valid entry and resolves it by instrument id', () => {
        const entry = makeEntry();
        expect(() => { validateInstrumentMasterEntry(entry); }).not.toThrow();
        const master = createInstrumentMaster([entry]);
        expect(master.size).toBe(1);
        expect(master.instrumentIds).toEqual(['instrument-1']);
        expect(master.has('instrument-1')).toBe(true);
        expect(master.has('instrument-9')).toBe(false);
        expect(master.get('instrument-1')).toEqual(entry);
        expect(master.get('instrument-9')).toBeUndefined();
        expect(master.entries()).toEqual([entry]);
    });

    it('lists entries sorted by instrument id regardless of input order', () => {
        const first = makeEntry({ instrumentId: 'instrument-2', name: 'Second Synthetic' });
        const second = makeEntry({ instrumentId: 'instrument-1', name: 'First Synthetic' });
        const forward = createInstrumentMaster([second, first]);
        const reversed = createInstrumentMaster([first, second]);
        expect(forward.instrumentIds).toEqual(['instrument-1', 'instrument-2']);
        expect(reversed.instrumentIds).toEqual(forward.instrumentIds);
        expect(reversed.entries()).toEqual(forward.entries());
    });

    it('accepts an entry with no lot or tick reference; references are caller-supplied only', () => {
        const { lotSize: _lotSize, tickSizeMinorUnits: _tickSizeMinorUnits, ...withoutReferences } = makeEntry();
        expect(() => { validateInstrumentMasterEntry(withoutReferences); }).not.toThrow();
        const master = createInstrumentMaster([withoutReferences]);
        expect(resolveQuantityReferences(master, 'instrument-1')).toEqual({
            instrumentId: 'instrument-1',
            lotSize: undefined,
            tickSizeMinorUnits: undefined,
            missing: ['lotSize', 'tickSizeMinorUnits']
        });
    });

    it('rejects a non-NSE exchange and a non-INR currency', () => {
        expect(() => { validateInstrumentMasterEntry(makeEntry({ exchange: 'BSE' })); }).toThrow(/NSE/i);
        expect(() => { validateInstrumentMasterEntry(makeEntry({ currency: Currency.USD })); }).toThrow(/INR/i);
    });

    it('rejects missing provenance and a malformed recordedAt', () => {
        const { sourceEvidenceId: _sourceEvidenceId, ...withoutProvenance } = makeEntry();
        expect(() => { validateInstrumentMasterEntry(withoutProvenance); }).toThrow(/sourceEvidenceId/i);
        expect(() => { validateInstrumentMasterEntry(makeEntry({ recordedAt: 'not-a-timestamp' })); }).toThrow(/recordedAt/i);
        expect(() => { validateInstrumentMasterEntry(makeEntry({ recordedAt: '2026-01-01 00:00:00' })); }).toThrow(/recordedAt/i);
    });

    it('rejects blank identity fields and unknown fields', () => {
        expect(() => { validateInstrumentMasterEntry(makeEntry({ instrumentId: '' })); }).toThrow(/instrumentId/i);
        expect(() => { validateInstrumentMasterEntry(makeEntry({ name: '   ' })); }).toThrow(/name/i);
        expect(() => { validateInstrumentMasterEntry({ ...makeEntry(), exchangeCode: 'NSE' }); }).toThrow(/unknown field/i);
        expect(() => { validateInstrumentMasterEntry(null); }).toThrow(/must be an object/i);
        expect(() => { validateInstrumentMasterEntry('instrument-1'); }).toThrow(/must be an object/i);
    });

    it('rejects non-positive, fractional and non-integer lot/tick references', () => {
        expect(() => { validateInstrumentMasterEntry(makeEntry({ lotSize: 0 })); }).toThrow(/lotSize/i);
        expect(() => { validateInstrumentMasterEntry(makeEntry({ lotSize: -10 })); }).toThrow(/lotSize/i);
        expect(() => { validateInstrumentMasterEntry(makeEntry({ lotSize: 1.5 })); }).toThrow(/lotSize/i);
        expect(() => { validateInstrumentMasterEntry(makeEntry({ tickSizeMinorUnits: 0 })); }).toThrow(/tickSizeMinorUnits/i);
        expect(() => { validateInstrumentMasterEntry(makeEntry({ tickSizeMinorUnits: Number.NaN })); }).toThrow(/tickSizeMinorUnits/i);
    });

    it('rejects duplicate instrument ids and a non-array entry list', () => {
        expect(() => createInstrumentMaster([makeEntry(), makeEntry({ name: 'Duplicate Synthetic' })]))
            .toThrow(/duplicate instrument id/i);
        expect(() => createInstrumentMaster(null as unknown as InstrumentMasterEntry[])).toThrow(/must be an array/i);
    });

    it('resolves lot/tick references and reports each missing reference, never defaulting one', () => {
        const master = createInstrumentMaster([makeEntry()]);
        expect(resolveQuantityReferences(master, 'instrument-1')).toEqual({
            instrumentId: 'instrument-1',
            lotSize: 100,
            tickSizeMinorUnits: 5,
            missing: []
        });
        const { tickSizeMinorUnits: _tick, ...lotOnlyEntry } = makeEntry({ instrumentId: 'instrument-2' });
        const lotOnlyMaster = createInstrumentMaster([lotOnlyEntry]);
        expect(resolveQuantityReferences(lotOnlyMaster, 'instrument-2')).toEqual({
            instrumentId: 'instrument-2',
            lotSize: 100,
            tickSizeMinorUnits: undefined,
            missing: ['tickSizeMinorUnits']
        });
    });

    it('refuses to resolve references for an unknown instrument', () => {
        const master = createInstrumentMaster([makeEntry()]);
        expect(() => resolveQuantityReferences(master, 'instrument-9')).toThrow(/not in the instrument master/i);
    });

    it('reports an unregistered dataset instrument as unknown', () => {
        const master = createInstrumentMaster([makeEntry()]);
        const check = checkDatasetInstrument(makeDataset({ instrumentId: 'instrument-9' }), master);
        expect(check.known).toBe(false);
        expect(check.instrumentId).toBe('instrument-9');
        expect(check.mismatches).toHaveLength(1);
        expect(check.mismatches[0]).toMatch(/not in the instrument master/iu);
    });

    it('accepts a dataset whose instrument matches the registry entry', () => {
        const master = createInstrumentMaster([makeEntry()]);
        const check = checkDatasetInstrument(makeDataset(), master);
        expect(check.known).toBe(true);
        expect(check.mismatches).toEqual([]);
    });

    it('detects exchange, currency, name, symbol and ISIN mismatches', () => {
        const master = createInstrumentMaster([makeEntry()]);
        expect(checkDatasetInstrument(makeDataset({ exchange: 'BSE' }), master).mismatches)
            .toEqual(expect.arrayContaining([expect.stringMatching(/exchange BSE/iu)]));
        expect(checkDatasetInstrument(makeDataset({ currency: Currency.USD }), master).mismatches)
            .toEqual(expect.arrayContaining([expect.stringMatching(/currency USD/iu)]));
        expect(checkDatasetInstrument(makeDataset({ name: 'Renamed Synthetic' }), master).mismatches)
            .toEqual(expect.arrayContaining([expect.stringMatching(/named 'Renamed Synthetic'/iu)]));
        expect(checkDatasetInstrument(makeDataset({ symbol: 'OTHER' }), master).mismatches)
            .toEqual(expect.arrayContaining([expect.stringMatching(/symbol OTHER/iu)]));
        expect(checkDatasetInstrument(makeDataset({ isin: 'INOTHER00001' }), master).mismatches)
            .toEqual(expect.arrayContaining([expect.stringMatching(/ISIN INOTHER00001/iu)]));
    });

    it('reports a dataset instrument with no exchange, but not a symbol present on one side only', () => {
        const master = createInstrumentMaster([makeEntry()]);
        const { exchange: _exchange, ...withoutExchange } = makeDataset().instrument;
        const dataset = makeDataset();
        const noExchangeDataset: BacktestDataset = { ...dataset, instrument: withoutExchange };
        const check = checkDatasetInstrument(noExchangeDataset, master);
        expect(check.known).toBe(true);
        expect(check.mismatches).toEqual(expect.arrayContaining([expect.stringMatching(/no exchange/iu)]));
        const { symbol: _symbol, ...withoutSymbol } = makeDataset().instrument;
        const noSymbolDataset: BacktestDataset = { ...dataset, instrument: withoutSymbol };
        expect(checkDatasetInstrument(noSymbolDataset, master).mismatches).toEqual([]);
    });
});

describe('instrument-master registry immutability', () => {
    it('freezes registered entries: later caller mutation cannot rewrite the registry', () => {
        const entry = makeEntry();
        const master = createInstrumentMaster([entry]);
        const mutableEntry = entry as unknown as { name: string; lotSize: number; tickSizeMinorUnits: number };
        mutableEntry.name = 'Rewritten after registration';
        mutableEntry.lotSize = 1;
        mutableEntry.tickSizeMinorUnits = 1;
        expect(master.get('instrument-1')?.name).toBe('Synthetic Instrument');
        expect(master.get('instrument-1')?.lotSize).toBe(100);
        expect(master.get('instrument-1')?.tickSizeMinorUnits).toBe(5);
        expect(resolveQuantityReferences(master, 'instrument-1').lotSize).toBe(100);
        expect(Object.isFrozen(master.get('instrument-1'))).toBe(true);
        expect(() => {
            (master.get('instrument-1') as unknown as { name: string }).name = 'Mutated through the registry';
        }).toThrow();
        expect(master.get('instrument-1')?.name).toBe('Synthetic Instrument');
    });

    it('reports a non-object dataset instrument as unknown instead of throwing', () => {
        const master = createInstrumentMaster([makeEntry()]);
        const dataset = makeDataset();
        const check = checkDatasetInstrument(
            { ...dataset, instrument: null } as unknown as BacktestDataset,
            master
        );
        expect(check.known).toBe(false);
        expect(check.instrumentId).toBe('unknown');
        expect(check.mismatches).toHaveLength(1);
        expect(check.mismatches[0]).toMatch(/not an object/iu);
    });
});
