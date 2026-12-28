/**
 * Shared contracts for @pfo/automation (Mission R Day 8).
 *
 * Automation here is local and deterministic: events, workflow runs,
 * scheduled-job contracts and alerts are records evaluated against
 * explicit inputs and an explicit clock. Nothing in this package
 * sends anything externally — an alert is a stored record with
 * channel 'local-record', and any other channel is refused
 * (fail closed) until an owner-approved delivery integration exists.
 */

export type AutomationErrorCode =
    | 'invalid-definition'
    | 'unknown-event'
    | 'invalid-payload'
    | 'unknown-handler'
    | 'invalid-schedule'
    | 'audit-integrity'
    | 'external-delivery-not-authorized';

export class AutomationError extends Error {
    public readonly code: AutomationErrorCode;

    public constructor(code: AutomationErrorCode, message: string) {
        super(message);
        this.name = 'AutomationError';
        this.code = code;
    }
}

/** JSON-safe scalar allowed in event/alert payloads. */
export type PayloadValue = string | number | boolean | null;
export type Payload = Readonly<Record<string, PayloadValue>>;

export type AlertSeverity = 'info' | 'warning' | 'critical';

/** The only delivery channel that exists: a local record. No sends. */
export type AlertChannel = 'local-record';

export interface AlertRecord {
    readonly alertId: string;
    readonly ruleId: string;
    readonly kind: string;
    readonly severity: AlertSeverity;
    readonly channel: AlertChannel;
    readonly raisedAt: string;
    readonly subject: string;
    readonly message: string;
    readonly evidence: Payload;
}

const ID_PATTERN = /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/;
const SECRET_KEY_PATTERN = /(password|secret|token|credential|api[-_]?key|private[-_]?key)/i;

export function requireId(value: unknown, label: string): string {
    if (typeof value !== 'string' || !ID_PATTERN.test(value)) {
        throw new AutomationError(
            'invalid-definition',
            `${label} must be a lowercase dotted identifier, got ${JSON.stringify(value)}.`,
        );
    }
    return value;
}

export function requireNonEmptyString(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new AutomationError('invalid-definition', `${label} must be a non-empty string.`);
    }
    return value.trim();
}

/** Canonical UTC ISO-8601 timestamp (exactly what Date#toISOString emits). */
export function requireCanonicalTimestamp(value: unknown, label: string): string {
    if (
        typeof value !== 'string' ||
        !Number.isFinite(Date.parse(value)) ||
        new Date(value).toISOString() !== value
    ) {
        throw new AutomationError(
            'invalid-definition',
            `${label} must be a canonical UTC ISO-8601 timestamp.`,
        );
    }
    return value;
}

export function requirePositiveInteger(value: unknown, label: string, max: number): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > max) {
        throw new AutomationError(
            'invalid-definition',
            `${label} must be an integer between 1 and ${String(max)}.`,
        );
    }
    return value;
}

export function requireNonNegativeFinite(value: unknown, label: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
        throw new AutomationError(
            'invalid-definition',
            `${label} must be a non-negative finite number.`,
        );
    }
    return value;
}

/** Payload bounds: automation records are small local evidence, never blobs. */
export const MAX_PAYLOAD_ENTRIES = 64;
export const MAX_PAYLOAD_KEY_LENGTH = 128;
export const MAX_PAYLOAD_STRING_LENGTH = 4096;
const PROTOTYPE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Validate a flat payload: scalar values only, finite numbers, bounded
 * size, no prototype-chain keys (which plain-object assignment would
 * silently drop or shadow), and no secret-looking keys — automation
 * records must never carry credentials.
 */
export function requirePayload(value: unknown, label: string): Payload {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new AutomationError('invalid-payload', `${label} must be a flat object.`);
    }
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length > MAX_PAYLOAD_ENTRIES) {
        throw new AutomationError(
            'invalid-payload',
            `${label} must contain at most ${String(MAX_PAYLOAD_ENTRIES)} entries.`,
        );
    }
    const out: Record<string, PayloadValue> = {};
    for (const [key, entry] of entries) {
        if (key.length === 0 || key.length > MAX_PAYLOAD_KEY_LENGTH || PROTOTYPE_KEYS.has(key)) {
            throw new AutomationError(
                'invalid-payload',
                `${label} key ${JSON.stringify(key)} is not an allowed payload key.`,
            );
        }
        if (typeof entry === 'string' && entry.length > MAX_PAYLOAD_STRING_LENGTH) {
            throw new AutomationError(
                'invalid-payload',
                `${label} key "${key}" exceeds the ${String(MAX_PAYLOAD_STRING_LENGTH)}-character payload string limit.`,
            );
        }
        if (SECRET_KEY_PATTERN.test(key)) {
            throw new AutomationError(
                'invalid-payload',
                `${label} key "${key}" looks like credential material and is refused.`,
            );
        }
        if (
            entry !== null &&
            typeof entry !== 'string' &&
            typeof entry !== 'boolean' &&
            !(typeof entry === 'number' && Number.isFinite(entry))
        ) {
            throw new AutomationError(
                'invalid-payload',
                `${label} key "${key}" must be a string, finite number, boolean or null.`,
            );
        }
        out[key] = entry;
    }
    return Object.freeze(out);
}

/** Deterministic JSON: object keys sorted at every level. */
export function canonicalJson(value: unknown): string {
    if (value === null || typeof value !== 'object') {
        return typeof value === 'undefined' ? 'null' : JSON.stringify(value);
    }
    if (Array.isArray(value)) {
        return `[${value.map((entry) => canonicalJson(entry)).join(',')}]`;
    }
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    return `{${keys
        .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
        .join(',')}}`;
}

export function requireLocalChannel(value: unknown, label: string): AlertChannel {
    if (value !== 'local-record') {
        throw new AutomationError(
            'external-delivery-not-authorized',
            `${label}: channel ${JSON.stringify(value)} would send externally; ` +
                `only 'local-record' exists until delivery is owner-approved.`,
        );
    }
    return value;
}
