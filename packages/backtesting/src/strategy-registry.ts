import {
    strategyDescriptorForDefinition,
    validateStrategyDefinition,
    type StrategyDefinition,
} from './strategy-definition.js';

/**
 * Append-only strategy registry (Mission R, Day 1-2).
 *
 * The strategy-definition contract already gives every definition a
 * digest-addressed identity; what was missing is the record of which
 * definitions exist, in which version, superseding what, and in
 * which lifecycle state. This registry is that record, and it is
 * append-only by construction:
 *
 * - Registering a definition appends an immutable entry. There is
 *   no update and no delete API; a changed definition is a new
 *   version with a new digest, never an edit of an existing entry.
 * - Lifecycle changes (`draft` -> `active`, `draft` -> `retired`,
 *   `active` -> `retired`; `retired` is terminal) are appended as
 *   events. An entry's current lifecycle is derived by replaying
 *   its events, so the full history is always inspectable.
 * - `(id, version)` is unique and the parameters digest is unique:
 *   re-registering the same definition, or a different definition
 *   under an existing id+version, is rejected rather than silently
 *   deduplicated or overwritten.
 * - A new version may declare `supersedesDigest` pointing at an
 *   existing entry with the SAME id. The chain is linear: an entry
 *   can be superseded by at most one successor, and an entry cannot
 *   supersede itself or an entry of another strategy.
 * - At most one version of a strategy id may be `active` at a time.
 *   Activating a successor while its predecessor is still active is
 *   rejected; retire the predecessor first, explicitly.
 *
 * Persistence is a validated JSON document
 * (`strategy-registry-v1`): `serializeStrategyRegistry()` writes
 * entries and events in append order, and
 * `deserializeStrategyRegistry()` replays them through the same
 * validation as live registration — digests are recomputed from the
 * definitions, sequence numbers must be contiguous, supersedes
 * chains and lifecycle transitions must be legal. A tampered or
 * truncated document fails closed with `RangeError`; it is never
 * repaired, partially loaded or trusted on its own say-so. Where
 * the document is stored (host storage, backup/restore) is the
 * caller's existing persistence boundary, unchanged.
 *
 * The registry records and governs definitions; it does not run,
 * rank, recommend or authorise anything. An `active` entry is a
 * candidate input to a run the owner chooses, exactly as a compiled
 * definition was before this module existed.
 */

export const STRATEGY_REGISTRY_FORMAT = 'strategy-registry-v1' as const;

export type StrategyLifecycle = 'draft' | 'active' | 'retired';

export interface StrategyRegistryEntry {
    /** 1-based append order within the registry. */
    readonly sequence: number;
    readonly definition: StrategyDefinition;
    /** Parameters digest from `strategyDescriptorForDefinition()`. */
    readonly digest: string;
    /** Digest of the same-id entry this version supersedes, when declared. */
    readonly supersedesDigest?: string;
    readonly registeredAt: string;
}

export interface StrategyLifecycleEvent {
    /** 1-based append order within the registry's event log. */
    readonly sequence: number;
    readonly digest: string;
    readonly from: StrategyLifecycle;
    readonly to: StrategyLifecycle;
    readonly at: string;
}

export interface RegisterStrategyOptions {
    readonly registeredAt: string;
    readonly supersedesDigest?: string;
}

const LEGAL_TRANSITIONS: Readonly<Record<StrategyLifecycle, readonly StrategyLifecycle[]>> = {
    draft: ['active', 'retired'],
    active: ['retired'],
    retired: [],
};

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireTimestamp(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.trim() === '' || Number.isNaN(Date.parse(value))) {
        throw new RangeError(`${label} must be a valid ISO timestamp string.`);
    }
    return value;
}

function deepFreeze<T>(value: T): T {
    if (typeof value === 'object' && value !== null) {
        for (const nested of Object.values(value)) {
            deepFreeze(nested);
        }
        Object.freeze(value);
    }
    return value;
}

export class StrategyRegistry {
    readonly #entries: StrategyRegistryEntry[] = [];
    readonly #events: StrategyLifecycleEvent[] = [];

    register(
        definition: StrategyDefinition,
        options: RegisterStrategyOptions,
    ): StrategyRegistryEntry {
        const validated = validateStrategyDefinition(definition);
        if (!isRecord(options)) {
            throw new RangeError('Strategy registration options must be an object.');
        }
        for (const key of Object.keys(options)) {
            if (key !== 'registeredAt' && key !== 'supersedesDigest') {
                throw new RangeError(
                    `Strategy registration options have unknown field '${key}'; unknown fields are rejected rather than ignored.`,
                );
            }
        }
        const registeredAt = requireTimestamp(options.registeredAt, 'registeredAt');
        const digest = strategyDescriptorForDefinition(validated).parametersDigest;
        if (this.#entries.some((entry) => entry.digest === digest)) {
            throw new RangeError(
                `Strategy definition digest ${digest} is already registered; the registry is append-only and a definition is registered once.`,
            );
        }
        if (
            this.#entries.some(
                (entry) =>
                    entry.definition.id === validated.id &&
                    entry.definition.version === validated.version,
            )
        ) {
            throw new RangeError(
                `Strategy ${validated.id} version ${validated.version} is already registered with different content; id+version is unique and existing entries are never overwritten.`,
            );
        }
        let supersedesDigest: string | undefined;
        if (options.supersedesDigest !== undefined) {
            supersedesDigest = options.supersedesDigest;
            const predecessor = this.#entries.find((entry) => entry.digest === supersedesDigest);
            if (predecessor === undefined) {
                throw new RangeError(
                    `supersedesDigest ${supersedesDigest} does not identify a registered entry.`,
                );
            }
            if (predecessor.definition.id !== validated.id) {
                throw new RangeError(
                    `Strategy ${validated.id} cannot supersede an entry of strategy ${predecessor.definition.id}; supersedes chains stay within one strategy id.`,
                );
            }
            if (this.#entries.some((entry) => entry.supersedesDigest === supersedesDigest)) {
                throw new RangeError(
                    `Entry ${supersedesDigest} already has a successor; supersedes chains are linear.`,
                );
            }
        }
        const entry: StrategyRegistryEntry = deepFreeze({
            sequence: this.#entries.length + 1,
            definition: validated,
            digest,
            ...(supersedesDigest === undefined ? {} : { supersedesDigest }),
            registeredAt,
        });
        this.#entries.push(entry);
        return entry;
    }

    transition(
        digest: string,
        to: StrategyLifecycle,
        options: { readonly at: string },
    ): StrategyLifecycleEvent {
        const entry = this.#entries.find((candidate) => candidate.digest === digest);
        if (entry === undefined) {
            throw new RangeError(`Digest ${digest} does not identify a registered entry.`);
        }
        const requested: string = to;
        if (requested !== 'draft' && requested !== 'active' && requested !== 'retired') {
            throw new RangeError("Strategy lifecycle must be 'draft', 'active' or 'retired'.");
        }
        const at = requireTimestamp(isRecord(options) ? options.at : undefined, 'at');
        const from = this.lifecycleOf(digest);
        if (!LEGAL_TRANSITIONS[from].includes(to)) {
            throw new RangeError(
                `Strategy ${entry.definition.id} version ${entry.definition.version} cannot move from ${from} to ${to}; legal transitions are draft->active, draft->retired and active->retired, and retired is terminal.`,
            );
        }
        if (to === 'active') {
            const otherActive = this.#entries.find(
                (candidate) =>
                    candidate.definition.id === entry.definition.id &&
                    candidate.digest !== digest &&
                    this.lifecycleOf(candidate.digest) === 'active',
            );
            if (otherActive !== undefined) {
                throw new RangeError(
                    `Strategy ${entry.definition.id} version ${otherActive.definition.version} is already active; retire it explicitly before activating version ${entry.definition.version}.`,
                );
            }
        }
        const event: StrategyLifecycleEvent = deepFreeze({
            sequence: this.#events.length + 1,
            digest,
            from,
            to,
            at,
        });
        this.#events.push(event);
        return event;
    }

    lifecycleOf(digest: string): StrategyLifecycle {
        if (!this.#entries.some((entry) => entry.digest === digest)) {
            throw new RangeError(`Digest ${digest} does not identify a registered entry.`);
        }
        let lifecycle: StrategyLifecycle = 'draft';
        for (const event of this.#events) {
            if (event.digest === digest) {
                lifecycle = event.to;
            }
        }
        return lifecycle;
    }

    entryByDigest(digest: string): StrategyRegistryEntry | undefined {
        return this.#entries.find((entry) => entry.digest === digest);
    }

    entries(): readonly StrategyRegistryEntry[] {
        return [...this.#entries];
    }

    events(): readonly StrategyLifecycleEvent[] {
        return [...this.#events];
    }

    activeEntry(id: string): StrategyRegistryEntry | undefined {
        return this.#entries.find(
            (entry) => entry.definition.id === id && this.lifecycleOf(entry.digest) === 'active',
        );
    }
}

export function serializeStrategyRegistry(registry: StrategyRegistry): string {
    return JSON.stringify({
        format: STRATEGY_REGISTRY_FORMAT,
        entries: registry.entries().map((entry) => ({
            sequence: entry.sequence,
            definition: entry.definition,
            digest: entry.digest,
            ...(entry.supersedesDigest === undefined
                ? {}
                : { supersedesDigest: entry.supersedesDigest }),
            registeredAt: entry.registeredAt,
        })),
        events: registry.events().map((event) => ({
            sequence: event.sequence,
            digest: event.digest,
            from: event.from,
            to: event.to,
            at: event.at,
        })),
    });
}

export function deserializeStrategyRegistry(serialized: string): StrategyRegistry {
    let parsed: unknown;
    try {
        parsed = JSON.parse(serialized);
    } catch {
        throw new RangeError('Strategy registry document is not valid JSON.');
    }
    if (!isRecord(parsed)) {
        throw new RangeError('Strategy registry document must be a JSON object.');
    }
    for (const key of Object.keys(parsed)) {
        if (key !== 'format' && key !== 'entries' && key !== 'events') {
            throw new RangeError(
                `Strategy registry document has unknown field '${key}'; unknown fields are rejected rather than ignored.`,
            );
        }
    }
    if (parsed['format'] !== STRATEGY_REGISTRY_FORMAT) {
        throw new RangeError(
            `Strategy registry document format must be '${STRATEGY_REGISTRY_FORMAT}'.`,
        );
    }
    if (!Array.isArray(parsed['entries']) || !Array.isArray(parsed['events'])) {
        throw new RangeError('Strategy registry document entries and events must be arrays.');
    }
    const registry = new StrategyRegistry();
    parsed['entries'].forEach((rawEntry, index) => {
        if (!isRecord(rawEntry)) {
            throw new RangeError(`Strategy registry entry ${String(index + 1)} must be an object.`);
        }
        for (const key of Object.keys(rawEntry)) {
            if (
                key !== 'sequence' &&
                key !== 'definition' &&
                key !== 'digest' &&
                key !== 'supersedesDigest' &&
                key !== 'registeredAt'
            ) {
                throw new RangeError(
                    `Strategy registry entry ${String(index + 1)} has unknown field '${key}'.`,
                );
            }
        }
        if (rawEntry['sequence'] !== index + 1) {
            throw new RangeError(
                `Strategy registry entry sequence must be contiguous from 1; entry ${String(index + 1)} declares ${String(rawEntry['sequence'])}.`,
            );
        }
        const entry = registry.register(rawEntry['definition'] as StrategyDefinition, {
            registeredAt: rawEntry['registeredAt'] as string,
            ...(rawEntry['supersedesDigest'] === undefined
                ? {}
                : { supersedesDigest: rawEntry['supersedesDigest'] as string }),
        });
        if (entry.digest !== rawEntry['digest']) {
            throw new RangeError(
                `Strategy registry entry ${String(index + 1)} digest does not match its definition; the document is rejected, not repaired.`,
            );
        }
    });
    parsed['events'].forEach((rawEvent, index) => {
        if (!isRecord(rawEvent)) {
            throw new RangeError(`Strategy registry event ${String(index + 1)} must be an object.`);
        }
        for (const key of Object.keys(rawEvent)) {
            if (
                key !== 'sequence' &&
                key !== 'digest' &&
                key !== 'from' &&
                key !== 'to' &&
                key !== 'at'
            ) {
                throw new RangeError(
                    `Strategy registry event ${String(index + 1)} has unknown field '${key}'.`,
                );
            }
        }
        if (rawEvent['sequence'] !== index + 1) {
            throw new RangeError(
                `Strategy registry event sequence must be contiguous from 1; event ${String(index + 1)} declares ${String(rawEvent['sequence'])}.`,
            );
        }
        const digest = rawEvent['digest'];
        if (typeof digest !== 'string' || registry.entryByDigest(digest) === undefined) {
            throw new RangeError(
                `Strategy registry event ${String(index + 1)} references an unregistered digest.`,
            );
        }
        if (registry.lifecycleOf(digest) !== rawEvent['from']) {
            throw new RangeError(
                `Strategy registry event ${String(index + 1)} 'from' does not match the replayed lifecycle; the document is rejected, not repaired.`,
            );
        }
        registry.transition(digest, rawEvent['to'] as StrategyLifecycle, {
            at: rawEvent['at'] as string,
        });
    });
    return registry;
}
