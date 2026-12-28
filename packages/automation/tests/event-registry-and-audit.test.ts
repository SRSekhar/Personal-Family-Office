import { describe, expect, it } from 'vitest';

import {
    AuditLog,
    createDefaultEventRegistry,
    EventRegistry,
    parseAuditHistory,
    serializeAuditHistory,
} from '../src/index.js';

const T0 = '2026-12-28T04:00:00.000Z';
const T1 = '2026-12-28T04:05:00.000Z';

describe('event registry', () => {
    it('emits registered events and refuses unknown ones', () => {
        const registry = createDefaultEventRegistry();
        const event = registry.emit({
            eventId: 'import.failed',
            occurredAt: T0,
            source: 'imports.ledger',
            payload: { importId: 'imp-1', reason: 'bad rows' },
        });
        expect(event.version).toBe(1);
        expect(() =>
            registry.emit({ eventId: 'nope.nope', occurredAt: T0, source: 'x.y' }),
        ).toThrow(/not registered/);
    });

    it('refuses undeclared/missing/secret payload keys', () => {
        const registry = createDefaultEventRegistry();
        expect(() =>
            registry.emit({
                eventId: 'import.failed',
                occurredAt: T0,
                source: 'imports.ledger',
                payload: { importId: 'imp-1' },
            }),
        ).toThrow(/missing required/);
        expect(() =>
            registry.emit({
                eventId: 'import.failed',
                occurredAt: T0,
                source: 'imports.ledger',
                payload: { importId: 'imp-1', reason: 'x', extra: 1 },
            }),
        ).toThrow(/not declared/);
        const custom = new EventRegistry();
        custom.register({
            eventId: 'custom.event',
            version: 1,
            description: 'd',
            requiredKeys: ['apiToken'],
        });
        expect(() =>
            custom.emit({
                eventId: 'custom.event',
                occurredAt: T0,
                source: 'x.y',
                payload: { apiToken: 'nope' },
            }),
        ).toThrow(/credential/);
    });

    it('identical re-registration is a no-op, redefinition is refused', () => {
        const registry = new EventRegistry();
        const def = { eventId: 'a.b', version: 1, description: 'd', requiredKeys: ['x'] };
        registry.register(def);
        expect(registry.register(def)).toBe(registry.get('a.b'));
        expect(() => registry.register({ ...def, version: 2 })).toThrow(/different shape/);
        expect(registry.list().map((d) => d.eventId)).toEqual(['a.b']);
    });
});

describe('audit history', () => {
    it('hash-chains entries and round-trips through serialization', () => {
        const log = new AuditLog();
        log.append({ recordedAt: T0, actor: 'automation.workflow', action: 'a.b', subject: 's' });
        log.append({
            recordedAt: T1,
            actor: 'automation.workflow',
            action: 'a.c',
            subject: 's',
            detail: { runId: 'r1' },
        });
        const history = log.history();
        expect(history.entryCount).toBe(2);
        expect(history.entries[1]?.previousDigest).toBe(history.entries[0]?.digest);
        expect(parseAuditHistory(serializeAuditHistory(history))).toEqual(history);
        // Resuming from a verified history continues the chain.
        const resumed = new AuditLog(history);
        expect(
            resumed.append({
                recordedAt: T1,
                actor: 'automation.workflow',
                action: 'a.d',
                subject: 's',
            }).sequence,
        ).toBe(3);
    });

    it('refuses tampered, reordered and backwards histories', () => {
        const log = new AuditLog();
        log.append({ recordedAt: T1, actor: 'a.b', action: 'a.b', subject: 's' });
        expect(() =>
            log.append({ recordedAt: T0, actor: 'a.b', action: 'a.b', subject: 's' }),
        ).toThrow(/backwards/);
        const history = log.history();
        const tampered = {
            ...history,
            entries: history.entries.map((e) => ({ ...e, subject: 'forged' })),
        };
        expect(() => parseAuditHistory(JSON.stringify(tampered))).toThrow(/digest mismatch/);
        expect(() => parseAuditHistory('not json')).toThrow(/not valid JSON/);
        expect(() => parseAuditHistory(JSON.stringify({ ...history, entryCount: 99 }))).toThrow(
            /entryCount/,
        );
    });
});

describe('Day 10 hardening: payload bounds and audit revalidation', () => {
    it('refuses prototype keys, oversized payloads and prototype-satisfied required keys', () => {
        const registry = new EventRegistry();
        expect(() =>
            registry.register({
                eventId: 'probe.event',
                version: 1,
                description: 'Probe.',
                requiredKeys: ['constructor'],
            }),
        ).toThrow(/unique non-empty keys/);
        const defaults = createDefaultEventRegistry();
        expect(() =>
            defaults.emit({
                eventId: 'import.failed',
                occurredAt: T0,
                source: 'imports.ledger',
                payload: { importId: 'i', reason: 'r', ['__proto__']: 'x' },
            }),
        ).toThrow(/not declared|not an allowed/);
        expect(() =>
            defaults.emit({
                eventId: 'import.failed',
                occurredAt: T0,
                source: 'imports.ledger',
                payload: { importId: 'i', reason: 'x'.repeat(4097) },
            }),
        ).toThrow(/payload string limit/);
    });

    it('refuses a crafted audit history whose fields append would have refused', async () => {
        const { createHash } = await import('node:crypto');
        const { canonicalJson } = await import('../src/index.js');
        const base = {
            sequence: 1,
            recordedAt: T0,
            actor: 'a.b',
            action: 'a.b',
            subject: 's',
            detail: { apiToken: 'should-never-be-stored' },
            previousDigest: '0'.repeat(64),
        };
        const digest = createHash('sha256').update(canonicalJson(base), 'utf8').digest('hex');
        const crafted = {
            schemaVersion: 1,
            entryCount: 1,
            headDigest: digest,
            entries: [{ ...base, digest }],
        };
        expect(() => parseAuditHistory(JSON.stringify(crafted))).toThrow(
            /fields append would have refused/,
        );
    });
});
