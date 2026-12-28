import { describe, expect, it } from 'vitest';

import type { StrategyDefinition } from '../src/strategy-definition.js';
import {
    deserializeStrategyRegistry,
    serializeStrategyRegistry,
    StrategyRegistry,
} from '../src/strategy-registry.js';

// Synthetic definitions only; the registry records definitions, it
// never runs or authorises them.
function definition(version: string, windowBars = 20): StrategyDefinition {
    return {
        id: 'momentum-example',
        version,
        interval: '1d',
        rules: [{ instrumentId: 'EXAMPLE', kind: 'close-above-moving-average', windowBars }],
        sizing: { mode: 'fixed-quantity', quantity: 1 },
        exitOnRuleFalse: 'sell-all',
    };
}

const at = (day: string): string => `2026-12-${day}T10:00:00.000Z`;

describe('strategy registry: append-only registration', () => {
    it('registers entries with contiguous sequence and digest identity', () => {
        const registry = new StrategyRegistry();
        const first = registry.register(definition('1'), { registeredAt: at('01') });
        const second = registry.register(definition('2', 30), {
            registeredAt: at('02'),
            supersedesDigest: first.digest,
        });
        expect(first.sequence).toBe(1);
        expect(second.sequence).toBe(2);
        expect(second.supersedesDigest).toBe(first.digest);
        expect(first.digest).toMatch(/^[0-9a-f]{64}$/);
        expect(second.digest).not.toBe(first.digest);
        expect(registry.entries()).toHaveLength(2);
        expect(registry.lifecycleOf(first.digest)).toBe('draft');
        expect(Object.isFrozen(first)).toBe(true);
        expect(Object.isFrozen(first.definition)).toBe(true);
    });

    it('rejects duplicate digest and duplicate id+version with different content', () => {
        const registry = new StrategyRegistry();
        registry.register(definition('1'), { registeredAt: at('01') });
        expect(() => registry.register(definition('1'), { registeredAt: at('02') })).toThrow(
            /already registered/,
        );
        expect(() => registry.register(definition('1', 30), { registeredAt: at('02') })).toThrow(
            /id\+version is unique/,
        );
        expect(registry.entries()).toHaveLength(1);
    });

    it('enforces a linear same-id supersedes chain', () => {
        const registry = new StrategyRegistry();
        const first = registry.register(definition('1'), { registeredAt: at('01') });
        registry.register(definition('2', 30), {
            registeredAt: at('02'),
            supersedesDigest: first.digest,
        });
        expect(() =>
            registry.register(definition('3', 40), {
                registeredAt: at('03'),
                supersedesDigest: first.digest,
            }),
        ).toThrow(/linear/);
        expect(() =>
            registry.register(definition('3', 40), {
                registeredAt: at('03'),
                supersedesDigest: 'f'.repeat(64),
            }),
        ).toThrow(/does not identify/);
        const other = registry.register(
            { ...definition('1'), id: 'other-strategy' },
            { registeredAt: at('03') },
        );
        expect(() =>
            registry.register(definition('3', 40), {
                registeredAt: at('04'),
                supersedesDigest: other.digest,
            }),
        ).toThrow(/within one strategy id/);
    });
});

describe('strategy registry: lifecycle', () => {
    it('draft->active->retired appends events; retired is terminal', () => {
        const registry = new StrategyRegistry();
        const entry = registry.register(definition('1'), { registeredAt: at('01') });
        const activated = registry.transition(entry.digest, 'active', { at: at('02') });
        expect(activated).toMatchObject({ sequence: 1, from: 'draft', to: 'active' });
        expect(registry.activeEntry('momentum-example')?.digest).toBe(entry.digest);
        expect(() => registry.transition(entry.digest, 'draft', { at: at('03') })).toThrow(
            /cannot move from active to draft/,
        );
        registry.transition(entry.digest, 'retired', { at: at('03') });
        expect(registry.lifecycleOf(entry.digest)).toBe('retired');
        expect(registry.activeEntry('momentum-example')).toBeUndefined();
        expect(() => registry.transition(entry.digest, 'active', { at: at('04') })).toThrow(
            /retired is terminal/,
        );
        expect(registry.events()).toHaveLength(2);
    });

    it('allows draft->retired and refuses a second active version of one id', () => {
        const registry = new StrategyRegistry();
        const first = registry.register(definition('1'), { registeredAt: at('01') });
        const second = registry.register(definition('2', 30), {
            registeredAt: at('02'),
            supersedesDigest: first.digest,
        });
        registry.transition(first.digest, 'active', { at: at('03') });
        expect(() => registry.transition(second.digest, 'active', { at: at('04') })).toThrow(
            /already active/,
        );
        registry.transition(first.digest, 'retired', { at: at('05') });
        registry.transition(second.digest, 'active', { at: at('06') });
        expect(registry.activeEntry('momentum-example')?.definition.version).toBe('2');

        const draft = registry.register(definition('3', 40), {
            registeredAt: at('07'),
            supersedesDigest: second.digest,
        });
        registry.transition(draft.digest, 'retired', { at: at('08') });
        expect(registry.lifecycleOf(draft.digest)).toBe('retired');
    });

    it('rejects unknown digests, lifecycles and timestamps', () => {
        const registry = new StrategyRegistry();
        const entry = registry.register(definition('1'), { registeredAt: at('01') });
        expect(() => registry.transition('f'.repeat(64), 'active', { at: at('02') })).toThrow(
            /does not identify/,
        );
        expect(() =>
            registry.transition(entry.digest, 'paused' as never, { at: at('02') }),
        ).toThrow(/must be 'draft', 'active' or 'retired'/);
        expect(() => registry.transition(entry.digest, 'active', { at: 'not-a-date' })).toThrow(
            /ISO timestamp/,
        );
        expect(() => registry.register(definition('2'), { registeredAt: '' })).toThrow(
            /ISO timestamp/,
        );
    });
});

describe('strategy registry: persistence', () => {
    function populated(): StrategyRegistry {
        const registry = new StrategyRegistry();
        const first = registry.register(definition('1'), { registeredAt: at('01') });
        const second = registry.register(definition('2', 30), {
            registeredAt: at('02'),
            supersedesDigest: first.digest,
        });
        registry.transition(first.digest, 'active', { at: at('03') });
        registry.transition(first.digest, 'retired', { at: at('04') });
        registry.transition(second.digest, 'active', { at: at('05') });
        return registry;
    }

    it('round-trips entries, supersedes chain, events and lifecycle', () => {
        const registry = populated();
        const restored = deserializeStrategyRegistry(serializeStrategyRegistry(registry));
        expect(restored.entries()).toEqual(registry.entries());
        expect(restored.events()).toEqual(registry.events());
        expect(restored.activeEntry('momentum-example')?.definition.version).toBe('2');
        expect(serializeStrategyRegistry(restored)).toBe(serializeStrategyRegistry(registry));
    });

    it('rejects tampered digests, definitions, sequences and event history', () => {
        const serialized = serializeStrategyRegistry(populated());

        const tamperedDigest = JSON.parse(serialized) as {
            entries: Array<{ digest: string }>;
        };
        (tamperedDigest.entries[0] as { digest: string }).digest = 'f'.repeat(64);
        expect(() => deserializeStrategyRegistry(JSON.stringify(tamperedDigest))).toThrow(
            /does not match its definition/,
        );

        const tamperedDefinition = JSON.parse(serialized) as {
            entries: Array<{ definition: { rules: Array<{ windowBars: number }> } }>;
        };
        const firstEntry = tamperedDefinition.entries[0] as {
            definition: { rules: Array<{ windowBars: number }> };
        };
        (firstEntry.definition.rules[0] as { windowBars: number }).windowBars = 99;
        expect(() => deserializeStrategyRegistry(JSON.stringify(tamperedDefinition))).toThrow(
            /does not match its definition|does not identify/,
        );

        const tamperedSequence = JSON.parse(serialized) as { entries: Array<{ sequence: number }> };
        (tamperedSequence.entries[1] as { sequence: number }).sequence = 7;
        expect(() => deserializeStrategyRegistry(JSON.stringify(tamperedSequence))).toThrow(
            /contiguous/,
        );

        const tamperedEvent = JSON.parse(serialized) as { events: Array<{ from: string }> };
        (tamperedEvent.events[0] as { from: string }).from = 'active';
        expect(() => deserializeStrategyRegistry(JSON.stringify(tamperedEvent))).toThrow(
            /replayed lifecycle/,
        );

        const illegalEvent = JSON.parse(serialized) as {
            events: Array<{ to: string }>;
        };
        (illegalEvent.events[0] as { to: string }).to = 'draft';
        expect(() => deserializeStrategyRegistry(JSON.stringify(illegalEvent))).toThrow(
            /cannot move/,
        );
    });

    it('rejects malformed documents fail-closed', () => {
        expect(() => deserializeStrategyRegistry('not json')).toThrow(/not valid JSON/);
        expect(() =>
            deserializeStrategyRegistry('{"format":"other","entries":[],"events":[]}'),
        ).toThrow(/format must be/);
        expect(() =>
            deserializeStrategyRegistry(
                '{"format":"strategy-registry-v1","entries":[],"events":[],"extra":1}',
            ),
        ).toThrow(/unknown field/);
        const empty = deserializeStrategyRegistry(
            '{"format":"strategy-registry-v1","entries":[],"events":[]}',
        );
        expect(empty.entries()).toHaveLength(0);
    });
});
