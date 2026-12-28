import {
    AutomationError,
    requireCanonicalTimestamp,
    requireId,
    requireNonEmptyString,
    requirePayload,
    requirePositiveInteger,
    type Payload,
} from './contracts.js';

/**
 * Typed event registry.
 *
 * Event types must be registered (id + version + declared payload
 * keys) before anything can emit them. Emitting an unregistered
 * event, an undeclared payload key, or missing a required key fails
 * closed. Redefining an event id with a different shape is refused;
 * an identical re-registration is a no-op so modules can register
 * defensively at startup.
 */

export interface EventDefinition {
    readonly eventId: string;
    readonly version: number;
    readonly description: string;
    readonly requiredKeys: readonly string[];
    readonly optionalKeys: readonly string[];
}

export interface AutomationEvent {
    readonly eventId: string;
    readonly version: number;
    readonly occurredAt: string;
    readonly source: string;
    readonly payload: Payload;
}

function normalizeKeys(keys: readonly string[] | undefined, label: string): readonly string[] {
    const list = keys ?? [];
    const seen = new Set<string>();
    for (const key of list) {
        if (
            typeof key !== 'string' ||
            key.trim().length === 0 ||
            seen.has(key) ||
            // Prototype-chain keys can never be payload keys (see
            // requirePayload), so declaring one is refused up front
            // instead of creating an event that can never emit.
            ['__proto__', 'constructor', 'prototype'].includes(key)
        ) {
            throw new AutomationError(
                'invalid-definition',
                `${label} must contain unique non-empty keys.`,
            );
        }
        seen.add(key);
    }
    return Object.freeze([...list].sort());
}

export class EventRegistry {
    readonly #definitions = new Map<string, EventDefinition>();

    public register(input: {
        readonly eventId: string;
        readonly version: number;
        readonly description: string;
        readonly requiredKeys?: readonly string[];
        readonly optionalKeys?: readonly string[];
    }): EventDefinition {
        const definition: EventDefinition = Object.freeze({
            eventId: requireId(input.eventId, 'eventId'),
            version: requirePositiveInteger(input.version, 'version', 1000),
            description: requireNonEmptyString(input.description, 'description'),
            requiredKeys: normalizeKeys(input.requiredKeys, 'requiredKeys'),
            optionalKeys: normalizeKeys(input.optionalKeys, 'optionalKeys'),
        });
        const overlap = definition.requiredKeys.filter((key) =>
            definition.optionalKeys.includes(key),
        );
        if (overlap.length > 0) {
            throw new AutomationError(
                'invalid-definition',
                `Keys cannot be both required and optional: ${overlap.join(', ')}.`,
            );
        }
        const existing = this.#definitions.get(definition.eventId);
        if (existing !== undefined) {
            if (JSON.stringify(existing) === JSON.stringify(definition)) {
                return existing;
            }
            throw new AutomationError(
                'invalid-definition',
                `Event "${definition.eventId}" is already registered with a different shape; ` +
                    'register a new event id instead of redefining it.',
            );
        }
        this.#definitions.set(definition.eventId, definition);
        return definition;
    }

    public get(eventId: string): EventDefinition | undefined {
        return this.#definitions.get(eventId);
    }

    public list(): readonly EventDefinition[] {
        return Object.freeze(
            [...this.#definitions.values()].sort((a, b) => a.eventId.localeCompare(b.eventId)),
        );
    }

    public emit(input: {
        readonly eventId: string;
        readonly occurredAt: string;
        readonly source: string;
        readonly payload?: Payload;
    }): AutomationEvent {
        const definition = this.#definitions.get(input.eventId);
        if (definition === undefined) {
            throw new AutomationError(
                'unknown-event',
                `Event "${input.eventId}" is not registered; refusing to emit.`,
            );
        }
        const payload = requirePayload(input.payload ?? {}, 'payload');
        const declared = new Set([...definition.requiredKeys, ...definition.optionalKeys]);
        for (const key of Object.keys(payload)) {
            if (!declared.has(key)) {
                throw new AutomationError(
                    'invalid-payload',
                    `Event "${definition.eventId}" payload key "${key}" is not declared.`,
                );
            }
        }
        for (const key of definition.requiredKeys) {
            // Own-property only: `in` would let a required key named
            // e.g. "constructor" pass via Object.prototype.
            if (!Object.hasOwn(payload, key)) {
                throw new AutomationError(
                    'invalid-payload',
                    `Event "${definition.eventId}" is missing required payload key "${key}".`,
                );
            }
        }
        return Object.freeze({
            eventId: definition.eventId,
            version: definition.version,
            occurredAt: requireCanonicalTimestamp(input.occurredAt, 'occurredAt'),
            source: requireId(input.source, 'source'),
            payload,
        });
    }
}

/** Built-in events for the household automation surface. */
export function createDefaultEventRegistry(): EventRegistry {
    const registry = new EventRegistry();
    registry.register({
        eventId: 'import.completed',
        version: 1,
        description: 'A statement/ledger import finished.',
        requiredKeys: ['importId', 'status'],
        optionalKeys: ['rowsImported', 'rowsRejected'],
    });
    registry.register({
        eventId: 'import.failed',
        version: 1,
        description: 'A statement/ledger import failed.',
        requiredKeys: ['importId', 'reason'],
    });
    registry.register({
        eventId: 'backup.verification.completed',
        version: 1,
        description: 'Scheduled non-destructive backup verification finished.',
        requiredKeys: ['status'],
        optionalKeys: ['newestBackupAgeHours'],
    });
    registry.register({
        eventId: 'portfolio.drift.detected',
        version: 1,
        description: 'Allocation drift beyond a configured band was detected.',
        requiredKeys: ['subject', 'driftBps'],
    });
    registry.register({
        eventId: 'data.staleness.detected',
        version: 1,
        description: 'A data source exceeded its freshness budget.',
        requiredKeys: ['subject', 'ageHours'],
    });
    registry.register({
        eventId: 'workflow.run.completed',
        version: 1,
        description: 'A workflow run finished (succeeded or failed).',
        requiredKeys: ['workflowId', 'runId', 'status'],
    });
    registry.register({
        eventId: 'alert.raised',
        version: 1,
        description: 'An alert record was raised locally.',
        requiredKeys: ['alertId', 'ruleId', 'severity'],
    });
    return registry;
}
