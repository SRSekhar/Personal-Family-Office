import { createHash, randomUUID } from 'node:crypto';

import type { AiPricing, AiUsageRecord } from './contracts.js';
import { AiError } from './contracts.js';

/**
 * Append-only usage and cost ledger.
 *
 * Records are immutable once added: `record()` validates and
 * appends, and there is no update or delete API. Totals are always
 * recomputed from the records, never stored and trusted.
 * `serialize()`/`parseUsageLedger()` carry a SHA-256 digest of the
 * canonical record list so a tampered ledger is refused on load.
 *
 * Cost is computed only from caller-supplied pricing (see
 * `AiPricing`): a model with no registered pricing produces a
 * record with `costKnown: false` and no cost fields, never an
 * estimate. Rates are integer minor units per million tokens, so
 * the cost is integer minor units, rounded half-up at the final
 * division — the rounding rule is stated here, not hidden.
 */

export interface UsageTotals {
    readonly records: number;
    readonly promptTokens: number;
    readonly completionTokens: number;
    readonly totalTokens: number;
    readonly costKnownRecords: number;
    readonly costUnknownRecords: number;
    readonly costByCurrency: Readonly<Record<string, number>>;
}

export interface CostComputation {
    readonly known: boolean;
    readonly amountMinor?: number;
    readonly currency?: string;
    readonly reason?: string;
}

export function computeCost(
    promptTokens: number,
    completionTokens: number,
    pricing: AiPricing | undefined,
): CostComputation {
    if (pricing === undefined) {
        return {
            known: false,
            reason: 'No pricing is registered for this model; cost is unknown, not estimated.',
        };
    }
    const numerator =
        promptTokens * pricing.inputPerMillionTokens +
        completionTokens * pricing.outputPerMillionTokens;
    return {
        known: true,
        amountMinor: Math.round(numerator / 1_000_000),
        currency: pricing.currency,
    };
}

function canonicalJson(value: unknown): string {
    return JSON.stringify(value);
}

function ledgerDigest(records: readonly AiUsageRecord[]): string {
    return createHash('sha256').update(canonicalJson(records), 'utf8').digest('hex');
}

function validateUsageRecord(record: unknown): asserts record is AiUsageRecord {
    if (typeof record !== 'object' || record === null || Array.isArray(record)) {
        throw new AiError('invalid-config', 'Usage record must be an object.');
    }
    const entry = record as unknown as AiUsageRecord;
    for (const field of ['id', 'at', 'modelId', 'purpose', 'requestDigest'] as const) {
        if (typeof entry[field] !== 'string' || entry[field].length === 0) {
            throw new AiError(
                'invalid-config',
                `Usage record ${field} must be a non-empty string.`,
            );
        }
    }
    if (Number.isNaN(Date.parse(entry.at))) {
        throw new AiError('invalid-config', 'Usage record at must be an ISO timestamp.');
    }
    for (const field of ['promptTokens', 'completionTokens'] as const) {
        if (!Number.isInteger(entry[field]) || entry[field] < 0) {
            throw new AiError(
                'invalid-config',
                `Usage record ${field} must be a non-negative integer.`,
            );
        }
    }
    if (typeof entry.costKnown !== 'boolean') {
        throw new AiError('invalid-config', 'Usage record costKnown must be a boolean.');
    }
    if (entry.costKnown) {
        if (!Number.isInteger(entry.costAmountMinor) || (entry.costAmountMinor ?? -1) < 0) {
            throw new AiError(
                'invalid-config',
                'Usage record with known cost must carry a non-negative integer costAmountMinor.',
            );
        }
        if (typeof entry.costCurrency !== 'string' || entry.costCurrency.length === 0) {
            throw new AiError(
                'invalid-config',
                'Usage record with known cost must carry a costCurrency.',
            );
        }
    } else if (entry.costAmountMinor !== undefined || entry.costCurrency !== undefined) {
        throw new AiError(
            'invalid-config',
            'Usage record with unknown cost must not carry cost fields.',
        );
    }
}

export interface AiUsageLedger {
    record(entry: Omit<AiUsageRecord, 'id'> & { id?: string }): AiUsageRecord;
    records(): readonly AiUsageRecord[];
    totals(): UsageTotals;
    serialize(): { schemaVersion: 1; records: readonly AiUsageRecord[]; digest: string };
}

export function createUsageLedger(): AiUsageLedger {
    const stored: AiUsageRecord[] = [];
    return {
        record(entry: Omit<AiUsageRecord, 'id'> & { id?: string }): AiUsageRecord {
            const record: AiUsageRecord = {
                ...entry,
                id: entry.id ?? randomUUID(),
            };
            validateUsageRecord(record);
            if (stored.some((existing) => existing.id === record.id)) {
                throw new AiError(
                    'invalid-config',
                    `Usage record id '${record.id}' already exists; records are append-only and ids must be unique.`,
                );
            }
            stored.push({ ...record });
            return { ...record };
        },
        records(): readonly AiUsageRecord[] {
            return stored.map((record) => ({ ...record }));
        },
        totals(): UsageTotals {
            const costByCurrency: Record<string, number> = {};
            let costKnownRecords = 0;
            let costUnknownRecords = 0;
            let promptTokens = 0;
            let completionTokens = 0;
            for (const record of stored) {
                promptTokens += record.promptTokens;
                completionTokens += record.completionTokens;
                if (
                    record.costKnown &&
                    record.costAmountMinor !== undefined &&
                    record.costCurrency !== undefined
                ) {
                    costKnownRecords += 1;
                    costByCurrency[record.costCurrency] =
                        (costByCurrency[record.costCurrency] ?? 0) + record.costAmountMinor;
                } else {
                    costUnknownRecords += 1;
                }
            }
            return {
                records: stored.length,
                promptTokens,
                completionTokens,
                totalTokens: promptTokens + completionTokens,
                costKnownRecords,
                costUnknownRecords,
                costByCurrency,
            };
        },
        serialize(): { schemaVersion: 1; records: readonly AiUsageRecord[]; digest: string } {
            const records = stored.map((record) => ({ ...record }));
            return { schemaVersion: 1, records, digest: ledgerDigest(records) };
        },
    };
}

export interface UsageBreakdownEntry {
    readonly modelId: string;
    readonly purpose: string;
    readonly records: number;
    readonly promptTokens: number;
    readonly completionTokens: number;
    readonly totalTokens: number;
    readonly costKnownRecords: number;
    readonly costUnknownRecords: number;
    readonly costByCurrency: Readonly<Record<string, number>>;
}

export interface UsageSummary {
    readonly totals: UsageTotals;
    /** One entry per (model, purpose) pair, sorted by model then purpose. */
    readonly byModelAndPurpose: readonly UsageBreakdownEntry[];
}

/**
 * Usage and cost visibility for the operator: ledger totals plus a
 * per-model, per-purpose breakdown, recomputed from the records.
 * Cost is shown only where pricing was registered; a model with no
 * pricing appears under `costUnknownRecords`, never with an
 * estimated cost.
 */
export function summarizeUsage(ledger: AiUsageLedger): UsageSummary {
    const byKey = new Map<string, UsageBreakdownEntry & { costByCurrency: Record<string, number> }>();
    for (const record of ledger.records()) {
        const key = `${record.modelId}\n${record.purpose}`;
        const existing = byKey.get(key);
        if (existing === undefined) {
            byKey.set(key, {
                modelId: record.modelId,
                purpose: record.purpose,
                records: 1,
                promptTokens: record.promptTokens,
                completionTokens: record.completionTokens,
                totalTokens: record.promptTokens + record.completionTokens,
                costKnownRecords: record.costKnown ? 1 : 0,
                costUnknownRecords: record.costKnown ? 0 : 1,
                costByCurrency:
                    record.costKnown && record.costAmountMinor !== undefined && record.costCurrency !== undefined
                        ? { [record.costCurrency]: record.costAmountMinor }
                        : {},
            });
            continue;
        }
        const next: UsageBreakdownEntry & { costByCurrency: Record<string, number> } = {
            ...existing,
            records: existing.records + 1,
            promptTokens: existing.promptTokens + record.promptTokens,
            completionTokens: existing.completionTokens + record.completionTokens,
            totalTokens: existing.totalTokens + record.promptTokens + record.completionTokens,
            costKnownRecords: existing.costKnownRecords + (record.costKnown ? 1 : 0),
            costUnknownRecords: existing.costUnknownRecords + (record.costKnown ? 0 : 1),
            costByCurrency: { ...existing.costByCurrency },
        };
        if (record.costKnown && record.costAmountMinor !== undefined && record.costCurrency !== undefined) {
            next.costByCurrency[record.costCurrency] =
                (next.costByCurrency[record.costCurrency] ?? 0) + record.costAmountMinor;
        }
        byKey.set(key, next);
    }
    const byModelAndPurpose = [...byKey.values()].sort(
        (a, b) => a.modelId.localeCompare(b.modelId) || a.purpose.localeCompare(b.purpose),
    );
    return { totals: ledger.totals(), byModelAndPurpose };
}

/** Parse a serialized ledger, refusing a digest mismatch or an invalid record. */
export function parseUsageLedger(value: unknown): AiUsageLedger {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new AiError('invalid-config', 'Serialized usage ledger must be an object.');
    }
    const record = value as Record<string, unknown>;
    if (
        record['schemaVersion'] !== 1 ||
        !Array.isArray(record['records']) ||
        typeof record['digest'] !== 'string'
    ) {
        throw new AiError(
            'invalid-config',
            'Serialized usage ledger must carry schemaVersion 1, a records array and a digest.',
        );
    }
    const records = record['records'] as readonly AiUsageRecord[];
    for (const entry of records) {
        validateUsageRecord(entry);
    }
    if (ledgerDigest(records) !== record['digest']) {
        throw new AiError(
            'invalid-config',
            'Serialized usage ledger digest does not match its records; the ledger may have been tampered with.',
        );
    }
    const ledger = createUsageLedger();
    for (const entry of records) {
        ledger.record(entry);
    }
    return ledger;
}
