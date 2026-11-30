import { describe, expect, it } from 'vitest';

import type { BacktestActivationPreconditions, BacktestGenerationManifest } from '../src/generation-manifest.js';
import {
    isGenerationId,
    parseGenerationManifest,
    validateActivationPreconditions
} from '../src/generation-manifest.js';
import * as generationManifestModule from '../src/generation-manifest.js';

const VALID: BacktestGenerationManifest = {
    format: 'PFO-BACKTEST-GENERATION',
    formatVersion: 1,
    generationId: '11111111-2222-4333-8444-555555555555',
    createdAt: '2026-11-29T21:00:00.000Z',
    sourceBackupId: 'backup-1764440000000-66666666-7777-4888-9999-aaaaaaaaaaaa',
    catalogSha256: 'a'.repeat(64),
    catalogPath: '/tmp/pfo-test/catalog.sqlite',
    artifactDirectory: '/tmp/pfo-test/artifacts',
    datasetVersions: 2,
    artifacts: 2,
    artifactBytes: 1234,
    parentGenerationId: '00000000-1111-4222-8333-444444444444',
    status: 'candidate',
    integrity: { ok: true, referencedArtifacts: 2, verifiedArtifacts: 2 }
};

function withOverrides(overrides: Record<string, unknown>): Record<string, unknown> {
    return { ...VALID, ...overrides };
}

describe('parseGenerationManifest', () => {
    it('accepts a complete valid manifest and freezes it', () => {
        const parsed = parseGenerationManifest(VALID);
        expect(parsed).toEqual(VALID);
        expect(Object.isFrozen(parsed)).toBe(true);
    });

    it('accepts a null parent generation id for a first generation', () => {
        expect(parseGenerationManifest(withOverrides({ parentGenerationId: null })).parentGenerationId).toBeNull();
    });

    it('rejects a non-object, wrong format and wrong format version', () => {
        expect(() => parseGenerationManifest(null)).toThrow(TypeError);
        expect(() => parseGenerationManifest('x')).toThrow(TypeError);
        expect(() => parseGenerationManifest(withOverrides({ format: 'PFO-BACKTEST-BACKUP' }))).toThrow(RangeError);
        expect(() => parseGenerationManifest(withOverrides({ formatVersion: 2 }))).toThrow(RangeError);
    });

    it('rejects unknown top-level and integrity fields rather than ignoring them', () => {
        expect(() => parseGenerationManifest(withOverrides({ activateNow: true }))).toThrow(/unknown field/u);
        expect(() => parseGenerationManifest(withOverrides({
            integrity: { ok: true, referencedArtifacts: 2, verifiedArtifacts: 2, extra: 1 }
        }))).toThrow(/unknown field/u);
    });

    it('rejects malformed generation, parent and backup ids', () => {
        expect(() => parseGenerationManifest(withOverrides({ generationId: 'not-a-uuid' }))).toThrow(RangeError);
        expect(() => parseGenerationManifest(withOverrides({ generationId: VALID.generationId, parentGenerationId: VALID.generationId }))).toThrow(/differ/u);
        expect(() => parseGenerationManifest(withOverrides({ parentGenerationId: 'nope' }))).toThrow(RangeError);
        expect(() => parseGenerationManifest(withOverrides({ sourceBackupId: 'backup-1' }))).toThrow(RangeError);
    });

    it('rejects a bad catalog digest, relative paths, bad timestamps and negative counts', () => {
        expect(() => parseGenerationManifest(withOverrides({ catalogSha256: 'zz'.repeat(32) }))).toThrow(RangeError);
        expect(() => parseGenerationManifest(withOverrides({ catalogPath: 'relative/catalog.sqlite' }))).toThrow(RangeError);
        expect(() => parseGenerationManifest(withOverrides({ artifactDirectory: '' }))).toThrow(RangeError);
        expect(() => parseGenerationManifest(withOverrides({ createdAt: 'not-a-date' }))).toThrow(RangeError);
        expect(() => parseGenerationManifest(withOverrides({ datasetVersions: -1 }))).toThrow(RangeError);
        expect(() => parseGenerationManifest(withOverrides({ artifacts: 1.5 }))).toThrow(RangeError);
    });

    it('rejects inconsistent integrity records', () => {
        expect(() => parseGenerationManifest(withOverrides({
            integrity: { ok: true, referencedArtifacts: 1, verifiedArtifacts: 2 }
        }))).toThrow(/must not exceed/u);
        expect(() => parseGenerationManifest(withOverrides({
            integrity: { ok: 'yes', referencedArtifacts: 0, verifiedArtifacts: 0 }
        }))).toThrow(RangeError);
    });

    it('rejects every non-candidate status value', () => {
        for (const status of ['pending', 'ACTIVE', 'deleted', '']) {
            expect(() => parseGenerationManifest(withOverrides({ status }))).toThrow(RangeError);
        }
    });

    it('isGenerationId accepts UUIDs and rejects anything else', () => {
        expect(isGenerationId(VALID.generationId)).toBe(true);
        expect(isGenerationId('not-a-uuid')).toBe(false);
        expect(isGenerationId(null)).toBe(false);
        expect(isGenerationId(42)).toBe(false);
    });
});

describe('validateActivationPreconditions', () => {
    function preconditions(overrides: Record<string, unknown> = {}): BacktestActivationPreconditions {
        return {
            candidate: VALID,
            activeGenerationId: '00000000-1111-4222-8333-444444444444',
            ownerConfirmed: true,
            activeStoreClosed: true,
            noConcurrentActivation: true,
            ...overrides
        };
    }

    it('passes only when every precondition holds', () => {
        const result = validateActivationPreconditions(preconditions());
        expect(result.ok).toBe(true);
        expect(result.reasons).toEqual([]);
    });

    it('fails closed on each missing precondition, naming the reason', () => {
        const cases: Array<[Record<string, unknown>, RegExp]> = [
            [{ candidate: { ...VALID, status: 'active' } }, /not 'candidate'/u],
            [{ candidate: { ...VALID, integrity: { ok: false, referencedArtifacts: 2, verifiedArtifacts: 2 } } }, /integrity/u],
            [{ candidate: { ...VALID, integrity: { ok: true, referencedArtifacts: 2, verifiedArtifacts: 1 } } }, /unverified/u],
            [{ activeGenerationId: null }, /unknown/u],
            [{ activeGenerationId: VALID.generationId }, /already the active/u],
            [{ ownerConfirmed: false }, /Owner confirmation/u],
            [{ activeStoreClosed: false }, /not closed/u],
            [{ noConcurrentActivation: false }, /in progress/u]
        ];
        for (const [overrides, pattern] of cases) {
            const result = validateActivationPreconditions(preconditions(overrides));
            expect(result.ok).toBe(false);
            expect(result.reasons.some((reason) => pattern.test(reason))).toBe(true);
        }
    });

    it('accumulates all failures instead of stopping at the first', () => {
        const result = validateActivationPreconditions(preconditions({
            ownerConfirmed: false, activeStoreClosed: false, noConcurrentActivation: false
        }));
        expect(result.ok).toBe(false);
        expect(result.reasons).toHaveLength(3);
    });

    it('exposes no activation/switching function: validation only, no side effects', () => {
        const names = Object.keys(generationManifestModule);
        expect(names).not.toContain('activateGeneration');
        expect(names).not.toContain('switchActiveStore');
        expect(names).not.toContain('activate');
        expect(names).not.toContain('switchStore');
        expect(names.sort()).toEqual([
            'isGenerationId', 'parseGenerationManifest', 'validateActivationPreconditions'
        ]);
    });
});
