import { AiError } from './contracts.js';

/**
 * Deterministic anomaly detection foundations plus validation of
 * AI-written reports about those anomalies (Mission R Day 5).
 *
 * Two halves, deliberately separated:
 *
 * 1. Detection is pure, deterministic arithmetic over caller-supplied
 *    records. Every threshold is an explicit caller parameter — this
 *    module invents no default multiple, tolerance, limit or sample
 *    size, and refuses (throws `AiError` `invalid-config`) a
 *    threshold that cannot mean what it claims. A check that cannot
 *    run because data is missing does not silently pass: it records
 *    a missing-data warning on the scan result, so "no findings" is
 *    never confused with "not assessed".
 *
 * 2. `validateAiReport()` checks an AI-written report (untrusted
 *    input, hence issues are collected rather than thrown) against a
 *    caller-supplied evidence set. Every numeric claim must cite at
 *    least one evidence id present in that set; every number in the
 *    narrative must be immediately followed by an
 *    `[evidence:<id>]` marker naming a known id; assumptions must
 *    be labelled; confidence must be present. Anything else is
 *    refused fail-closed (`valid: false` with named issues). No AI
 *    provider is called here, paid or otherwise: this module only
 *    detects and validates, so a model may narrate findings but can
 *    never introduce a number the evidence does not support.
 *
 * Amounts are integer minor units (paise) throughout, matching the
 * platform convention; percents are plain numbers in `0..100` and
 * percentage-point drifts are signed differences of percents.
 */

export type AnomalySeverity = 'low' | 'medium' | 'high';

export type AnomalyKind =
    | 'amount-multiple-of-median'
    | 'duplicate-amount-date'
    | 'missing-category'
    | 'allocation-drift'
    | 'concentration-breach';

/** A reference to one caller-supplied record that evidences a finding. */
export interface AnomalyEvidenceRef {
    readonly evidenceId: string;
    readonly description: string;
}

export interface AnomalyFinding {
    readonly kind: AnomalyKind;
    readonly severity: AnomalySeverity;
    /** Deterministic one-line summary naming the measured values. */
    readonly summary: string;
    readonly evidenceRefs: readonly AnomalyEvidenceRef[];
    /** Measured values behind the finding (percents/ratios rounded to 4dp). */
    readonly observed: Readonly<Record<string, number | string>>;
    /**
     * Caveats specific to this finding: data that was absent or a
     * scope limitation of the check. Empty when nothing was missing.
     */
    readonly missingDataWarnings: readonly string[];
}

export interface AnomalyScanResult {
    /** Sorted by severity (high first), then kind, then first evidence id. */
    readonly findings: readonly AnomalyFinding[];
    /**
     * Scan-level missing-data warnings: checks that could not run or
     * inputs that could not be assessed. Non-empty warnings mean the
     * absence of a finding is not evidence of absence.
     */
    readonly missingDataWarnings: readonly string[];
}

/* ------------------------------------------------------------------ */
/* Inputs                                                              */
/* ------------------------------------------------------------------ */

export interface AnomalyTransactionInput {
    /** Unique record id; used verbatim as the evidence id. */
    readonly id: string;
    /** Calendar date, `YYYY-MM-DD`. */
    readonly date: string;
    /** Signed integer minor units (paise). Magnitude is compared. */
    readonly amountMinor: number;
    readonly category?: string | null;
}

export interface TransactionAnomalyThresholds {
    /**
     * A transaction whose amount magnitude is at least this multiple
     * of the median amount magnitude is unusual. Must be `> 1`.
     */
    readonly amountMultipleOfMedian: number;
    /**
     * Minimum number of transactions before the median check runs at
     * all; below it the check is skipped with a warning.
     */
    readonly minimumSampleSize: number;
    /**
     * How many transactions sharing one amount and date form a
     * duplicate group. Must be an integer `>= 2`.
     */
    readonly duplicateMinimumCount: number;
    /** Whether a missing/blank category is itself a finding. */
    readonly flagMissingCategory: boolean;
}

export interface AllocationSliceInput {
    /** Slice key, e.g. an asset class or holding key. Unique per scan. */
    readonly key: string;
    /** Non-negative integer minor units. */
    readonly valueMinor: number;
    readonly evidenceId: string;
}

export interface AllocationTargetInput {
    readonly key: string;
    /** Explicit target weight, percent in `0..100`. Never renormalised. */
    readonly targetPercent: number;
    readonly evidenceId: string;
}

export interface AllocationAnomalyThresholds {
    /**
     * Drift is flagged when `|actual - target|` strictly exceeds
     * this many percentage points.
     */
    readonly driftTolerancePercentagePoints: number;
    /**
     * A slice whose weight strictly exceeds this percent is a
     * concentration breach; exactly at the limit is permitted.
     */
    readonly concentrationLimitPercent: number;
}

export interface AnomalyScanInput {
    readonly transactions?: readonly AnomalyTransactionInput[];
    readonly transactionThresholds?: TransactionAnomalyThresholds;
    readonly allocationSlices?: readonly AllocationSliceInput[];
    readonly allocationTargets?: readonly AllocationTargetInput[];
    readonly allocationThresholds?: AllocationAnomalyThresholds;
}

/* ------------------------------------------------------------------ */
/* Small validation helpers (caller-supplied detector inputs)          */
/* ------------------------------------------------------------------ */

function invalid(message: string): never {
    throw new AiError('invalid-config', message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireNonEmptyString(value: unknown, field: string): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
        invalid(`${field} must be a non-empty string.`);
    }
    return value;
}

function requireFiniteNumber(value: unknown, field: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        invalid(`${field} must be a finite number.`);
    }
    return value;
}

function requireIntegerMinor(value: unknown, field: string): number {
    const amount = requireFiniteNumber(value, field);
    if (!Number.isInteger(amount)) {
        invalid(`${field} must be an integer number of minor units; got ${String(amount)}.`);
    }
    return amount;
}

function rejectUnknownFields(
    record: Record<string, unknown>,
    allowed: readonly string[],
    label: string,
): void {
    for (const key of Object.keys(record)) {
        if (!allowed.includes(key)) {
            invalid(
                `${label} has unknown field '${key}'; unknown fields are rejected rather than ignored (a mistyped threshold must not silently do nothing).`,
            );
        }
    }
}

function round4(value: number): number {
    return Math.round(value * 10000) / 10000;
}

const SEVERITY_RANK: Readonly<Record<AnomalySeverity, number>> = {
    high: 0,
    medium: 1,
    low: 2,
};

function sortFindings(findings: AnomalyFinding[]): AnomalyFinding[] {
    return [...findings].sort((a, b) => {
        const bySeverity = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
        if (bySeverity !== 0) {
            return bySeverity;
        }
        if (a.kind !== b.kind) {
            return a.kind < b.kind ? -1 : 1;
        }
        const aId = a.evidenceRefs[0]?.evidenceId ?? '';
        const bId = b.evidenceRefs[0]?.evidenceId ?? '';
        return aId < bId ? -1 : aId > bId ? 1 : 0;
    });
}

function isValidCalendarDate(value: string): boolean {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (match === null) {
        return false;
    }
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const parsed = new Date(Date.UTC(year, month - 1, day));
    return (
        parsed.getUTCFullYear() === year &&
        parsed.getUTCMonth() === month - 1 &&
        parsed.getUTCDate() === day
    );
}

/* ------------------------------------------------------------------ */
/* Unusual transactions                                                */
/* ------------------------------------------------------------------ */

function validateTransactionThresholds(
    thresholds: TransactionAnomalyThresholds,
): TransactionAnomalyThresholds {
    if (!isRecord(thresholds)) {
        invalid('transactionThresholds must be an object with explicit thresholds.');
    }
    rejectUnknownFields(
        thresholds,
        [
            'amountMultipleOfMedian',
            'minimumSampleSize',
            'duplicateMinimumCount',
            'flagMissingCategory',
        ],
        'transactionThresholds',
    );
    const multiple = requireFiniteNumber(
        thresholds['amountMultipleOfMedian'],
        'transactionThresholds.amountMultipleOfMedian',
    );
    if (multiple <= 1) {
        invalid(
            `transactionThresholds.amountMultipleOfMedian must be > 1 (a multiple at or below the median flags ordinary transactions); got ${String(multiple)}.`,
        );
    }
    const minimumSampleSize = requireFiniteNumber(
        thresholds['minimumSampleSize'],
        'transactionThresholds.minimumSampleSize',
    );
    if (!Number.isInteger(minimumSampleSize) || minimumSampleSize < 1) {
        invalid(
            `transactionThresholds.minimumSampleSize must be a positive integer; got ${String(minimumSampleSize)}.`,
        );
    }
    const duplicateMinimumCount = requireFiniteNumber(
        thresholds['duplicateMinimumCount'],
        'transactionThresholds.duplicateMinimumCount',
    );
    if (!Number.isInteger(duplicateMinimumCount) || duplicateMinimumCount < 2) {
        invalid(
            `transactionThresholds.duplicateMinimumCount must be an integer >= 2; got ${String(duplicateMinimumCount)}.`,
        );
    }
    if (typeof thresholds['flagMissingCategory'] !== 'boolean') {
        invalid(
            'transactionThresholds.flagMissingCategory must be an explicit boolean; there is no default.',
        );
    }
    return {
        amountMultipleOfMedian: multiple,
        minimumSampleSize,
        duplicateMinimumCount,
        flagMissingCategory: thresholds['flagMissingCategory'],
    };
}

function validateTransactions(
    transactions: readonly AnomalyTransactionInput[],
): AnomalyTransactionInput[] {
    if (!Array.isArray(transactions)) {
        invalid('transactions must be an array.');
    }
    const seenIds = new Set<string>();
    return transactions.map((transaction, index) => {
        if (!isRecord(transaction)) {
            invalid(`transactions[${String(index)}] must be an object.`);
        }
        const id = requireNonEmptyString(transaction['id'], `transactions[${String(index)}].id`);
        if (seenIds.has(id)) {
            invalid(
                `transactions contains duplicate id '${id}'; evidence ids must be unique or findings cannot cite them unambiguously.`,
            );
        }
        seenIds.add(id);
        const date = requireNonEmptyString(
            transaction['date'],
            `transactions[${String(index)}].date`,
        );
        if (!isValidCalendarDate(date)) {
            invalid(
                `transactions[${String(index)}].date must be a real calendar date as YYYY-MM-DD; got '${date}'.`,
            );
        }
        const amountMinor = requireIntegerMinor(
            transaction['amountMinor'],
            `transactions[${String(index)}].amountMinor`,
        );
        const category = transaction['category'];
        if (category !== undefined && category !== null && typeof category !== 'string') {
            invalid(`transactions[${String(index)}].category must be a string, null or absent.`);
        }
        return {
            id,
            date,
            amountMinor,
            ...(category !== undefined ? { category } : {}),
        };
    });
}

function medianOf(values: readonly number[]): number {
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    if (sorted.length % 2 === 1) {
        return sorted[middle] ?? 0;
    }
    return ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

/**
 * Detect unusual transactions against explicit caller thresholds:
 *
 * - amount magnitude at least `amountMultipleOfMedian` × the median
 *   amount magnitude of the supplied set (the candidate is part of
 *   that set; severity is `high` at twice the caller's multiple,
 *   otherwise `medium` — the caller's multiple is the only trigger);
 * - groups of at least `duplicateMinimumCount` transactions sharing
 *   one signed amount and one date (`medium`);
 * - missing/blank category, when `flagMissingCategory` is set (`low`).
 *
 * An empty set, a set below `minimumSampleSize`, or a zero median
 * skips the affected check with a missing-data warning instead of
 * reporting a clean result.
 */
export function detectUnusualTransactions(
    transactions: readonly AnomalyTransactionInput[],
    thresholds: TransactionAnomalyThresholds,
): AnomalyScanResult {
    const checkedThresholds = validateTransactionThresholds(thresholds);
    const checked = validateTransactions(transactions);
    const findings: AnomalyFinding[] = [];
    const warnings: string[] = [];

    if (checked.length === 0) {
        warnings.push('No transactions were supplied; unusual-transaction checks were not run.');
        return { findings, missingDataWarnings: warnings };
    }

    // Amount multiple of median.
    if (checked.length < checkedThresholds.minimumSampleSize) {
        warnings.push(
            `Only ${String(checked.length)} transaction(s) supplied, below the explicit minimumSampleSize ${String(checkedThresholds.minimumSampleSize)}; the amount-multiple-of-median check was not run.`,
        );
    } else {
        const median = medianOf(checked.map((t) => Math.abs(t.amountMinor)));
        if (median === 0) {
            warnings.push(
                'The median transaction amount magnitude is 0 minor units, so an amount multiple of the median cannot be computed; the amount check was not run.',
            );
        } else {
            for (const transaction of checked) {
                const magnitude = Math.abs(transaction.amountMinor);
                const ratio = magnitude / median;
                if (ratio >= checkedThresholds.amountMultipleOfMedian) {
                    findings.push({
                        kind: 'amount-multiple-of-median',
                        severity:
                            ratio >= 2 * checkedThresholds.amountMultipleOfMedian
                                ? 'high'
                                : 'medium',
                        summary: `Transaction ${transaction.id} amount magnitude ${String(magnitude)} minor units is ${String(round4(ratio))}x the median magnitude ${String(median)} minor units (threshold ${String(checkedThresholds.amountMultipleOfMedian)}x).`,
                        evidenceRefs: [
                            {
                                evidenceId: transaction.id,
                                description: `transaction record ${transaction.id}`,
                            },
                        ],
                        observed: {
                            amountMinor: transaction.amountMinor,
                            medianMagnitudeMinor: median,
                            multipleOfMedian: round4(ratio),
                            sampleSize: checked.length,
                        },
                        missingDataWarnings: [],
                    });
                }
            }
        }
    }

    // Duplicate amount + date groups.
    const groups = new Map<string, AnomalyTransactionInput[]>();
    for (const transaction of checked) {
        const key = `${transaction.date}|${String(transaction.amountMinor)}`;
        const group = groups.get(key);
        if (group === undefined) {
            groups.set(key, [transaction]);
        } else {
            group.push(transaction);
        }
    }
    const duplicateGroups = [...groups.values()]
        .filter((group) => group.length >= checkedThresholds.duplicateMinimumCount)
        .sort((a, b) => {
            const firstA = a[0];
            const firstB = b[0];
            if (firstA === undefined || firstB === undefined) {
                return 0;
            }
            if (firstA.date !== firstB.date) {
                return firstA.date < firstB.date ? -1 : 1;
            }
            return firstA.amountMinor - firstB.amountMinor;
        });
    for (const group of duplicateGroups) {
        const first = group[0];
        if (first === undefined) {
            continue;
        }
        const ids = group.map((t) => t.id).sort();
        findings.push({
            kind: 'duplicate-amount-date',
            severity: 'medium',
            summary: `${String(group.length)} transactions share amount ${String(first.amountMinor)} minor units on ${first.date}: ${ids.join(', ')}.`,
            evidenceRefs: ids.map((id) => ({
                evidenceId: id,
                description: `transaction record ${id}`,
            })),
            observed: {
                amountMinor: first.amountMinor,
                date: first.date,
                count: group.length,
            },
            missingDataWarnings: [
                'Duplicate detection uses signed amount and date only; counterparty and account were not supplied, so legitimate repeat payments cannot be distinguished from duplicates here.',
            ],
        });
    }

    // Missing category.
    if (checkedThresholds.flagMissingCategory) {
        for (const transaction of checked) {
            if (
                transaction.category === undefined ||
                transaction.category === null ||
                transaction.category.trim().length === 0
            ) {
                findings.push({
                    kind: 'missing-category',
                    severity: 'low',
                    summary: `Transaction ${transaction.id} on ${transaction.date} has no category.`,
                    evidenceRefs: [
                        {
                            evidenceId: transaction.id,
                            description: `transaction record ${transaction.id}`,
                        },
                    ],
                    observed: {
                        amountMinor: transaction.amountMinor,
                        date: transaction.date,
                    },
                    missingDataWarnings: [
                        'Category is missing, so this transaction cannot be included in any category-level check or total.',
                    ],
                });
            }
        }
    }

    return { findings: sortFindings(findings), missingDataWarnings: warnings };
}

/* ------------------------------------------------------------------ */
/* Allocation drift and concentration                                  */
/* ------------------------------------------------------------------ */

function validateAllocationThresholds(
    thresholds: AllocationAnomalyThresholds,
): AllocationAnomalyThresholds {
    if (!isRecord(thresholds)) {
        invalid('allocationThresholds must be an object with explicit thresholds.');
    }
    rejectUnknownFields(
        thresholds,
        ['driftTolerancePercentagePoints', 'concentrationLimitPercent'],
        'allocationThresholds',
    );
    const tolerance = requireFiniteNumber(
        thresholds['driftTolerancePercentagePoints'],
        'allocationThresholds.driftTolerancePercentagePoints',
    );
    if (tolerance < 0 || tolerance >= 100) {
        invalid(
            `allocationThresholds.driftTolerancePercentagePoints must be in [0, 100); got ${String(tolerance)}.`,
        );
    }
    const limit = requireFiniteNumber(
        thresholds['concentrationLimitPercent'],
        'allocationThresholds.concentrationLimitPercent',
    );
    if (limit <= 0 || limit > 100) {
        invalid(
            `allocationThresholds.concentrationLimitPercent must be in (0, 100]; got ${String(limit)}.`,
        );
    }
    return { driftTolerancePercentagePoints: tolerance, concentrationLimitPercent: limit };
}

/**
 * Detect allocation drift against explicit per-key targets and
 * concentration breaches against an explicit per-slice limit.
 *
 * Targets are used exactly as supplied: if they do not sum to 100
 * that is warned about, never renormalised. A slice with no target
 * is warned about and not drift-assessed (concentration still
 * applies); a target with no slice is assessed at an actual weight
 * of 0 with a missing-data warning. A zero total value means no
 * weight can be computed, so nothing is assessed and that is
 * warned about rather than reported as clean.
 */
export function detectAllocationAnomalies(
    slices: readonly AllocationSliceInput[],
    targets: readonly AllocationTargetInput[],
    thresholds: AllocationAnomalyThresholds,
): AnomalyScanResult {
    const checkedThresholds = validateAllocationThresholds(thresholds);
    if (!Array.isArray(slices)) {
        invalid('allocationSlices must be an array.');
    }
    if (!Array.isArray(targets)) {
        invalid('allocationTargets must be an array.');
    }

    const evidenceIds = new Set<string>();
    const claimEvidenceId = (evidenceId: string, field: string): string => {
        if (evidenceIds.has(evidenceId)) {
            invalid(
                `${field} reuses evidence id '${evidenceId}'; evidence ids must be unique across slices and targets.`,
            );
        }
        evidenceIds.add(evidenceId);
        return evidenceId;
    };

    const checkedSlices: AllocationSliceInput[] = [];
    const sliceByKey = new Map<string, AllocationSliceInput>();
    slices.forEach((slice, index) => {
        if (!isRecord(slice)) {
            invalid(`allocationSlices[${String(index)}] must be an object.`);
        }
        const key = requireNonEmptyString(slice['key'], `allocationSlices[${String(index)}].key`);
        if (sliceByKey.has(key)) {
            invalid(`allocationSlices contains duplicate key '${key}'; aggregate slices first.`);
        }
        const valueMinor = requireIntegerMinor(
            slice['valueMinor'],
            `allocationSlices[${String(index)}].valueMinor`,
        );
        if (valueMinor < 0) {
            invalid(
                `allocationSlices[${String(index)}].valueMinor must be non-negative; got ${String(valueMinor)}.`,
            );
        }
        const evidenceId = claimEvidenceId(
            requireNonEmptyString(
                slice['evidenceId'],
                `allocationSlices[${String(index)}].evidenceId`,
            ),
            `allocationSlices[${String(index)}].evidenceId`,
        );
        const checked = { key, valueMinor, evidenceId };
        checkedSlices.push(checked);
        sliceByKey.set(key, checked);
    });

    const checkedTargets: AllocationTargetInput[] = [];
    const targetByKey = new Map<string, AllocationTargetInput>();
    targets.forEach((target, index) => {
        if (!isRecord(target)) {
            invalid(`allocationTargets[${String(index)}] must be an object.`);
        }
        const key = requireNonEmptyString(target['key'], `allocationTargets[${String(index)}].key`);
        if (targetByKey.has(key)) {
            invalid(`allocationTargets contains duplicate key '${key}'.`);
        }
        const targetPercent = requireFiniteNumber(
            target['targetPercent'],
            `allocationTargets[${String(index)}].targetPercent`,
        );
        if (targetPercent < 0 || targetPercent > 100) {
            invalid(
                `allocationTargets[${String(index)}].targetPercent must be in [0, 100]; got ${String(targetPercent)}.`,
            );
        }
        const evidenceId = claimEvidenceId(
            requireNonEmptyString(
                target['evidenceId'],
                `allocationTargets[${String(index)}].evidenceId`,
            ),
            `allocationTargets[${String(index)}].evidenceId`,
        );
        const checked = { key, targetPercent, evidenceId };
        checkedTargets.push(checked);
        targetByKey.set(key, checked);
    });

    const findings: AnomalyFinding[] = [];
    const warnings: string[] = [];

    const totalValueMinor = checkedSlices.reduce((sum, slice) => sum + slice.valueMinor, 0);
    if (checkedSlices.length === 0 || totalValueMinor === 0) {
        warnings.push(
            'Allocation slices are empty or total 0 minor units, so no slice weight can be computed; drift and concentration were not assessed.',
        );
        return { findings, missingDataWarnings: warnings };
    }

    const targetSum = checkedTargets.reduce((sum, target) => sum + target.targetPercent, 0);
    if (checkedTargets.length > 0 && Math.abs(targetSum - 100) > 1e-6) {
        warnings.push(
            `Allocation targets sum to ${String(round4(targetSum))}%, not 100%; drift is assessed against the targets exactly as supplied, without renormalisation.`,
        );
    }
    for (const slice of checkedSlices) {
        if (!targetByKey.has(slice.key)) {
            warnings.push(
                `Allocation slice '${slice.key}' has no explicit target; its drift was not assessed (concentration still applies).`,
            );
        }
    }
    for (const target of checkedTargets) {
        if (!sliceByKey.has(target.key)) {
            warnings.push(
                `Allocation target '${target.key}' has no matching slice; it is assessed at an actual weight of 0%.`,
            );
        }
    }

    const weightPercent = (slice: AllocationSliceInput): number =>
        (slice.valueMinor / totalValueMinor) * 100;

    // Concentration breach.
    for (const slice of checkedSlices) {
        const weight = weightPercent(slice);
        if (weight > checkedThresholds.concentrationLimitPercent) {
            findings.push({
                kind: 'concentration-breach',
                severity: 'high',
                summary: `Allocation slice '${slice.key}' weighs ${String(round4(weight))}%, above the explicit concentration limit ${String(checkedThresholds.concentrationLimitPercent)}%.`,
                evidenceRefs: [
                    {
                        evidenceId: slice.evidenceId,
                        description: `allocation slice '${slice.key}'`,
                    },
                ],
                observed: {
                    key: slice.key,
                    valueMinor: slice.valueMinor,
                    totalValueMinor,
                    weightPercent: round4(weight),
                    concentrationLimitPercent: checkedThresholds.concentrationLimitPercent,
                },
                missingDataWarnings: [],
            });
        }
    }

    // Allocation drift vs explicit targets.
    for (const target of checkedTargets) {
        const slice = sliceByKey.get(target.key);
        const actualPercent = slice === undefined ? 0 : weightPercent(slice);
        const drift = actualPercent - target.targetPercent;
        if (Math.abs(drift) > checkedThresholds.driftTolerancePercentagePoints) {
            const tolerance = checkedThresholds.driftTolerancePercentagePoints;
            findings.push({
                kind: 'allocation-drift',
                severity: tolerance > 0 && Math.abs(drift) >= 2 * tolerance ? 'high' : 'medium',
                summary: `Allocation '${target.key}' weighs ${String(round4(actualPercent))}% against an explicit target of ${String(target.targetPercent)}% (drift ${String(round4(drift))} percentage points, tolerance ${String(tolerance)}).`,
                evidenceRefs: [
                    ...(slice === undefined
                        ? []
                        : [
                              {
                                  evidenceId: slice.evidenceId,
                                  description: `allocation slice '${slice.key}'`,
                              },
                          ]),
                    {
                        evidenceId: target.evidenceId,
                        description: `allocation target '${target.key}'`,
                    },
                ],
                observed: {
                    key: target.key,
                    actualPercent: round4(actualPercent),
                    targetPercent: target.targetPercent,
                    driftPercentagePoints: round4(drift),
                },
                missingDataWarnings:
                    slice === undefined
                        ? [
                              `No slice was supplied for target '${target.key}'; the actual weight is taken as 0%, which may mean the holding is missing from the data rather than genuinely absent.`,
                          ]
                        : [],
            });
        }
    }

    return { findings: sortFindings(findings), missingDataWarnings: warnings };
}

/**
 * Run whichever sections are supplied and merge the results. A
 * section supplied without its explicit thresholds (or, for
 * allocation, without all of slices/targets/thresholds) is a caller
 * error and throws — thresholds are never defaulted. A section
 * omitted entirely is reported as not assessed.
 */
export function runAnomalyScan(input: AnomalyScanInput): AnomalyScanResult {
    const rawInput: unknown = input;
    if (!isRecord(rawInput)) {
        invalid('Anomaly scan input must be an object.');
    }
    const findings: AnomalyFinding[] = [];
    const warnings: string[] = [];

    if (input.transactions === undefined && input.transactionThresholds === undefined) {
        warnings.push('Transactions were not supplied; unusual transactions were not assessed.');
    } else if (input.transactions === undefined || input.transactionThresholds === undefined) {
        invalid(
            'Transactions and transactionThresholds must be supplied together; thresholds are explicit and never defaulted.',
        );
    } else {
        const result = detectUnusualTransactions(input.transactions, input.transactionThresholds);
        findings.push(...result.findings);
        warnings.push(...result.missingDataWarnings);
    }

    const allocationParts = [
        input.allocationSlices,
        input.allocationTargets,
        input.allocationThresholds,
    ];
    if (allocationParts.every((part) => part === undefined)) {
        warnings.push('Allocation was not supplied; drift and concentration were not assessed.');
    } else if (allocationParts.some((part) => part === undefined)) {
        invalid(
            'allocationSlices, allocationTargets and allocationThresholds must be supplied together; targets and thresholds are explicit and never defaulted.',
        );
    } else {
        const result = detectAllocationAnomalies(
            input.allocationSlices as readonly AllocationSliceInput[],
            input.allocationTargets as readonly AllocationTargetInput[],
            input.allocationThresholds as AllocationAnomalyThresholds,
        );
        findings.push(...result.findings);
        warnings.push(...result.missingDataWarnings);
    }

    return { findings: sortFindings(findings), missingDataWarnings: warnings };
}

/**
 * Collect the deduplicated evidence set behind a list of findings,
 * sorted by evidence id — the set an AI report about these findings
 * may cite, and nothing beyond it.
 */
export function evidenceFromFindings(findings: readonly AnomalyFinding[]): AiReportEvidence[] {
    const byId = new Map<string, AiReportEvidence>();
    for (const finding of findings) {
        for (const ref of finding.evidenceRefs) {
            if (!byId.has(ref.evidenceId)) {
                byId.set(ref.evidenceId, {
                    evidenceId: ref.evidenceId,
                    description: ref.description,
                });
            }
        }
    }
    return [...byId.values()].sort((a, b) =>
        a.evidenceId < b.evidenceId ? -1 : a.evidenceId > b.evidenceId ? 1 : 0,
    );
}

/* ------------------------------------------------------------------ */
/* AI report validation                                                */
/* ------------------------------------------------------------------ */

export interface AiReportEvidence {
    readonly evidenceId: string;
    readonly description: string;
}

export interface AiReportNumericClaim {
    readonly claimId: string;
    readonly label: string;
    readonly value: number;
    /** At least one id, each present in the supplied evidence set. */
    readonly evidenceIds: readonly string[];
}

export interface AiReportAssumption {
    readonly assumptionId: string;
    /** Must carry the label: text starting with `Assumption:`. */
    readonly text: string;
}

/**
 * The shape an AI report must have. `validateAiReport()` accepts
 * `unknown` because model output is untrusted; this interface is
 * the contract a valid report satisfies.
 *
 * Narrative convention: every numeric token (digits, optional
 * commas/decimal/`%`) must be immediately followed — optional
 * whitespace only — by one or more `[evidence:<id>]` markers naming
 * known evidence. Numbers on a line labelled `Assumption:` are
 * exempt from citation (they are labelled assumptions, not evidence
 * claims), but markers there must still name known evidence.
 * Spelled-out numbers ("five") are not detected; structured numeric
 * claims are the auditable record.
 */
export interface AiReportInput {
    readonly reportId: string;
    readonly narrative: string;
    readonly numericClaims: readonly AiReportNumericClaim[];
    /** Explicit, possibly empty: the report must state its assumptions. */
    readonly assumptions: readonly AiReportAssumption[];
    /** Required, a fraction in `0..1`; never reinterpreted as a percent. */
    readonly confidence: number;
}

export type AiReportIssueCode =
    | 'malformed-report'
    | 'missing-confidence'
    | 'invalid-confidence'
    | 'uncited-numeric-claim'
    | 'unknown-evidence-id'
    | 'uncited-number-in-narrative'
    | 'unlabelled-assumption';

export interface AiReportIssue {
    readonly code: AiReportIssueCode;
    readonly message: string;
    readonly claimId?: string;
    readonly evidenceId?: string;
}

export interface AiReportValidationResult {
    /** True only when there are no issues at all — fail-closed. */
    readonly valid: boolean;
    readonly issues: readonly AiReportIssue[];
    /** Known evidence ids actually cited, sorted. */
    readonly citedEvidenceIds: readonly string[];
}

/** The narrative citation marker for one evidence id. */
export function formatEvidenceMarker(evidenceId: string): string {
    return `[evidence:${evidenceId}]`;
}

const ASSUMPTION_LABEL = /^\s*(?:[-*]\s*)?assumption\s*:/i;
const ASSUMPTION_WORD = /\bassum\w*/i;
const MARKER_OR_NUMBER = /\[evidence:([^\]\s]+)\]|(-?\d[\d,]*(?:\.\d+)?%?)/g;
const FOLLOWING_MARKER = /^\s*\[evidence:[^\]\s]+\]/;

/**
 * Validate an AI-written report against the supplied evidence set.
 *
 * Refused (`valid: false`) when: the report is malformed or carries
 * unknown fields; confidence is missing or outside `0..1`; a numeric
 * claim cites nothing or cites an evidence id not in the set
 * (fabricated citations are refused, never dropped silently); a
 * narrative number is not immediately followed by a citation marker
 * or a marker names unknown evidence; an assumption is not labelled
 * `Assumption:` (in the assumptions list or on its narrative line).
 *
 * The evidence set itself is caller-supplied: a malformed set
 * (duplicate or blank ids) throws `AiError` `invalid-config`,
 * because that is a caller bug, not model output.
 */
export function validateAiReport(
    report: unknown,
    evidence: readonly AiReportEvidence[],
): AiReportValidationResult {
    if (!Array.isArray(evidence)) {
        invalid('evidence must be an array of evidence records.');
    }
    const knownIds = new Set<string>();
    evidence.forEach((record, index) => {
        if (!isRecord(record)) {
            invalid(`evidence[${String(index)}] must be an object.`);
        }
        const evidenceId = requireNonEmptyString(
            record['evidenceId'],
            `evidence[${String(index)}].evidenceId`,
        );
        requireNonEmptyString(record['description'], `evidence[${String(index)}].description`);
        if (knownIds.has(evidenceId)) {
            invalid(`evidence contains duplicate evidence id '${evidenceId}'.`);
        }
        knownIds.add(evidenceId);
    });

    const issues: AiReportIssue[] = [];
    const cited = new Set<string>();
    const malformed = (message: string): void => {
        issues.push({ code: 'malformed-report', message });
    };

    if (!isRecord(report)) {
        malformed('AI report must be an object.');
        return { valid: false, issues, citedEvidenceIds: [] };
    }
    for (const key of Object.keys(report)) {
        if (
            !['reportId', 'narrative', 'numericClaims', 'assumptions', 'confidence'].includes(key)
        ) {
            malformed(
                `AI report has unknown field '${key}'; unknown fields are refused rather than ignored.`,
            );
        }
    }
    if (typeof report['reportId'] !== 'string' || report['reportId'].trim().length === 0) {
        malformed('AI report reportId must be a non-empty string.');
    }

    // Confidence: required, a fraction in 0..1.
    const confidence = report['confidence'];
    if (confidence === undefined) {
        issues.push({
            code: 'missing-confidence',
            message:
                'AI report confidence is required (a fraction in 0..1); a report without stated confidence is refused.',
        });
    } else if (
        typeof confidence !== 'number' ||
        !Number.isFinite(confidence) ||
        confidence < 0 ||
        confidence > 1
    ) {
        issues.push({
            code: 'invalid-confidence',
            message: `AI report confidence must be a finite fraction in 0..1; got ${typeof confidence === 'number' ? String(confidence) : typeof confidence}. It is never reinterpreted as a percent.`,
        });
    }

    // Structured numeric claims.
    const numericClaims = report['numericClaims'];
    if (!Array.isArray(numericClaims)) {
        malformed('AI report numericClaims must be an array (possibly empty).');
    } else {
        const claimIds = new Set<string>();
        numericClaims.forEach((claim, index) => {
            if (!isRecord(claim)) {
                malformed(`numericClaims[${String(index)}] must be an object.`);
                return;
            }
            for (const key of Object.keys(claim)) {
                if (!['claimId', 'label', 'value', 'evidenceIds'].includes(key)) {
                    malformed(`numericClaims[${String(index)}] has unknown field '${key}'.`);
                }
            }
            const claimId =
                typeof claim['claimId'] === 'string' && claim['claimId'].trim().length > 0
                    ? claim['claimId']
                    : undefined;
            if (claimId === undefined) {
                malformed(`numericClaims[${String(index)}].claimId must be a non-empty string.`);
            } else if (claimIds.has(claimId)) {
                malformed(`numericClaims contains duplicate claimId '${claimId}'.`);
            } else {
                claimIds.add(claimId);
            }
            if (typeof claim['label'] !== 'string' || claim['label'].trim().length === 0) {
                malformed(`numericClaims[${String(index)}].label must be a non-empty string.`);
            }
            if (typeof claim['value'] !== 'number' || !Number.isFinite(claim['value'])) {
                malformed(
                    `numericClaims[${String(index)}].value must be a finite number; got ${String(claim['value'])}.`,
                );
            }
            const evidenceIds = claim['evidenceIds'];
            if (!Array.isArray(evidenceIds)) {
                malformed(
                    `numericClaims[${String(index)}].evidenceIds must be an array of evidence ids.`,
                );
                return;
            }
            if (evidenceIds.length === 0) {
                issues.push({
                    code: 'uncited-numeric-claim',
                    message: `Numeric claim '${claimId ?? `numericClaims[${String(index)}]`}' cites no evidence; every numeric claim must cite at least one evidence id.`,
                    ...(claimId === undefined ? {} : { claimId }),
                });
                return;
            }
            for (const evidenceId of evidenceIds) {
                if (typeof evidenceId !== 'string' || evidenceId.trim().length === 0) {
                    malformed(
                        `numericClaims[${String(index)}].evidenceIds must contain non-empty evidence id strings.`,
                    );
                } else if (!knownIds.has(evidenceId)) {
                    issues.push({
                        code: 'unknown-evidence-id',
                        message: `Numeric claim '${claimId ?? `numericClaims[${String(index)}]`}' cites evidence id '${evidenceId}', which is not in the supplied evidence set; fabricated citations are refused.`,
                        ...(claimId === undefined ? {} : { claimId }),
                        evidenceId,
                    });
                } else {
                    cited.add(evidenceId);
                }
            }
        });
    }

    // Assumptions: explicit list, each labelled.
    const assumptions = report['assumptions'];
    if (!Array.isArray(assumptions)) {
        malformed(
            'AI report assumptions must be an array (possibly empty); the report must state its assumptions explicitly.',
        );
    } else {
        const assumptionIds = new Set<string>();
        assumptions.forEach((assumption, index) => {
            if (!isRecord(assumption)) {
                malformed(`assumptions[${String(index)}] must be an object.`);
                return;
            }
            for (const key of Object.keys(assumption)) {
                if (!['assumptionId', 'text'].includes(key)) {
                    malformed(`assumptions[${String(index)}] has unknown field '${key}'.`);
                }
            }
            const assumptionId = assumption['assumptionId'];
            if (typeof assumptionId !== 'string' || assumptionId.trim().length === 0) {
                malformed(`assumptions[${String(index)}].assumptionId must be a non-empty string.`);
            } else if (assumptionIds.has(assumptionId)) {
                malformed(`assumptions contains duplicate assumptionId '${assumptionId}'.`);
            } else {
                assumptionIds.add(assumptionId);
            }
            const text = assumption['text'];
            if (typeof text !== 'string' || text.trim().length === 0) {
                malformed(`assumptions[${String(index)}].text must be a non-empty string.`);
            } else if (!ASSUMPTION_LABEL.test(text)) {
                issues.push({
                    code: 'unlabelled-assumption',
                    message: `assumptions[${String(index)}] is not labelled; assumption text must start with 'Assumption:' so it can never be read as an evidence-backed fact.`,
                });
            }
        });
    }

    // Narrative: every number cited, every marker known, assumption
    // language only on labelled lines.
    const narrative = report['narrative'];
    if (typeof narrative !== 'string' || narrative.trim().length === 0) {
        malformed('AI report narrative must be a non-empty string.');
    } else {
        narrative.split(/\r?\n/).forEach((line, lineIndex) => {
            const labelledAssumption = ASSUMPTION_LABEL.test(line);
            if (!labelledAssumption && ASSUMPTION_WORD.test(line)) {
                issues.push({
                    code: 'unlabelled-assumption',
                    message: `Narrative line ${String(lineIndex + 1)} uses assumption language without the 'Assumption:' label at the start of the line.`,
                });
            }
            for (const match of line.matchAll(MARKER_OR_NUMBER)) {
                const markerId = match[1];
                const numberToken = match[2];
                if (markerId !== undefined) {
                    if (!knownIds.has(markerId)) {
                        issues.push({
                            code: 'unknown-evidence-id',
                            message: `Narrative line ${String(lineIndex + 1)} cites evidence id '${markerId}', which is not in the supplied evidence set; fabricated citations are refused.`,
                            evidenceId: markerId,
                        });
                    } else {
                        cited.add(markerId);
                    }
                } else if (numberToken !== undefined && !labelledAssumption) {
                    const rest = line.slice(match.index + match[0].length);
                    if (!FOLLOWING_MARKER.test(rest)) {
                        issues.push({
                            code: 'uncited-number-in-narrative',
                            message: `Narrative line ${String(lineIndex + 1)} contains number '${numberToken}' not immediately followed by an [evidence:<id>] citation marker; uncited numbers are refused.`,
                        });
                    }
                }
            }
        });
    }

    return {
        valid: issues.length === 0,
        issues,
        citedEvidenceIds: [...cited].sort(),
    };
}
