import { describe, expect, it } from 'vitest';
import { isCanonicalTimestamp } from '../canonical-timestamp.js';

function reference(value) {
    return typeof value === 'string'
        && Number.isFinite(Date.parse(value))
        && new Date(value).toISOString() === value;
}

describe('isCanonicalTimestamp', () => {
    it('accepts canonical timestamps including leap days and year bounds', () => {
        for (const value of [
            '2026-12-20T00:00:00.000Z',
            '2024-02-29T23:59:59.999Z',
            '2000-02-29T12:00:00.000Z',
            '0000-02-29T00:00:00.000Z',
            '0001-01-01T00:00:00.000Z',
            '9999-12-31T23:59:59.999Z',
        ]) expect(isCanonicalTimestamp(value), value).toBe(true);
    });

    it('refuses impossible components and non-canonical shapes', () => {
        for (const value of [
            '2026-02-29T00:00:00.000Z', // 2026 is not a leap year
            '1900-02-29T00:00:00.000Z', // century non-leap
            '2026-13-01T00:00:00.000Z',
            '2026-00-10T00:00:00.000Z',
            '2026-01-00T00:00:00.000Z',
            '2026-01-32T00:00:00.000Z',
            '2026-04-31T00:00:00.000Z',
            '2026-01-01T24:00:00.000Z',
            '2026-01-01T00:60:00.000Z',
            '2026-01-01T00:00:60.000Z',
            '2026-01-01T00:00:00Z', // no milliseconds
            '2026-01-01T00:00:00.000+05:30', // offset, not canonical UTC
            '2026-01-01 00:00:00.000Z',
            '2026-1-01T00:00:00.000Z',
            'not-a-date',
            '',
        ]) expect(isCanonicalTimestamp(value), value).toBe(false);
    });

    it('refuses non-strings', () => {
        for (const value of [undefined, null, 0, 1766275200000, {}, [], true]) {
            expect(isCanonicalTimestamp(value)).toBe(false);
        }
    });

    it('matches the Date round-trip reference across a deterministic sweep', () => {
        const years = [0, 1, 4, 100, 400, 1900, 1999, 2000, 2024, 2026, 2100, 9999];
        for (const year of years) {
            for (let month = 0; month <= 13; month += 1) {
                for (const day of [0, 1, 28, 29, 30, 31, 32]) {
                    for (const time of ['00:00:00.000', '23:59:59.999', '24:00:00.000', '12:60:00.000']) {
                        const value = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T${time}Z`;
                        expect(isCanonicalTimestamp(value), value).toBe(reference(value));
                    }
                }
            }
        }
        // Signed-year shapes take the fallback path and keep the
        // original verdict either way.
        for (const value of ['+010000-01-01T00:00:00.000Z', '-000001-01-01T00:00:00.000Z']) {
            expect(isCanonicalTimestamp(value), value).toBe(reference(value));
        }
    });
});
