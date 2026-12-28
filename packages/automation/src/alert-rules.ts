import {
    AutomationError,
    requireCanonicalTimestamp,
    requireId,
    requireLocalChannel,
    requireNonNegativeFinite,
    type AlertChannel,
    type AlertRecord,
    type AlertSeverity,
} from './contracts.js';

/**
 * Deterministic alert rules: allocation drift, stale data, failed
 * import, backup verification.
 *
 * Evaluation is a pure function of (rules, observations, asOf).
 * Missing evidence is itself an alert ('evidence-missing'): a rule
 * whose observation was not supplied, is future-dated, or reports an
 * unknown status never silently passes. Thresholds come from the
 * rule definition — none are invented here. Alerts are local records
 * only; a rule naming an external channel is refused at definition
 * time (see contracts.requireLocalChannel).
 */

export type AlertRuleKind =
    'allocation-drift' | 'stale-data' | 'failed-import' | 'backup-verification';

export interface AlertRule {
    readonly ruleId: string;
    readonly kind: AlertRuleKind;
    readonly subject: string;
    readonly severity: AlertSeverity;
    readonly channel: AlertChannel;
    /** Drift band in basis points (allocation-drift). */
    readonly maxDriftBps?: number;
    /** Freshness budget in hours (stale-data, backup-verification). */
    readonly maxAgeHours?: number;
}

export interface AlertObservation {
    readonly subject: string;
    /** allocation-drift: observed absolute drift in basis points. */
    readonly driftBps?: number;
    /** stale-data / backup-verification: when the evidence was produced. */
    readonly observedAt?: string;
    /** failed-import / backup-verification: reported status. */
    readonly status?: string;
}

export function defineAlertRule(input: AlertRule): AlertRule {
    const rule: AlertRule = {
        ruleId: requireId(input.ruleId, 'ruleId'),
        kind: input.kind,
        subject: requireId(input.subject, 'subject'),
        severity: input.severity,
        channel: requireLocalChannel(input.channel, `rule ${input.ruleId}`),
        ...(input.maxDriftBps === undefined
            ? {}
            : { maxDriftBps: requireNonNegativeFinite(input.maxDriftBps, 'maxDriftBps') }),
        ...(input.maxAgeHours === undefined
            ? {}
            : { maxAgeHours: requireNonNegativeFinite(input.maxAgeHours, 'maxAgeHours') }),
    };
    if (!['info', 'warning', 'critical'].includes(rule.severity)) {
        throw new AutomationError('invalid-definition', `Unknown severity "${rule.severity}".`);
    }
    switch (rule.kind) {
        case 'allocation-drift':
            if (rule.maxDriftBps === undefined) {
                throw new AutomationError(
                    'invalid-definition',
                    `Rule ${rule.ruleId}: allocation-drift requires maxDriftBps.`,
                );
            }
            break;
        case 'stale-data':
        case 'backup-verification':
            if (rule.maxAgeHours === undefined) {
                throw new AutomationError(
                    'invalid-definition',
                    `Rule ${rule.ruleId}: ${rule.kind} requires maxAgeHours.`,
                );
            }
            break;
        case 'failed-import':
            break;
        default:
            throw new AutomationError(
                'invalid-definition',
                `Unknown alert rule kind ${JSON.stringify(rule.kind)}.`,
            );
    }
    return Object.freeze(rule);
}

function ageHours(observedAt: string, asOf: string): number {
    return (Date.parse(asOf) - Date.parse(observedAt)) / 3_600_000;
}

function makeAlert(
    rule: AlertRule,
    asOf: string,
    suffix: string,
    message: string,
    evidence: AlertRecord['evidence'],
    severity: AlertSeverity = rule.severity,
): AlertRecord {
    return Object.freeze({
        alertId: `${rule.ruleId}:${suffix}:${asOf}`,
        ruleId: rule.ruleId,
        kind: rule.kind,
        severity,
        channel: rule.channel,
        raisedAt: asOf,
        subject: rule.subject,
        message,
        evidence: Object.freeze(evidence),
    });
}

function evaluateRule(
    rule: AlertRule,
    observation: AlertObservation | undefined,
    asOf: string,
): AlertRecord | null {
    if (observation === undefined) {
        return makeAlert(
            rule,
            asOf,
            'evidence-missing',
            `No observation supplied for ${rule.kind} on ${rule.subject}; refusing to assume healthy.`,
            { reason: 'evidence-missing' },
        );
    }
    switch (rule.kind) {
        case 'allocation-drift': {
            if (observation.driftBps === undefined || !Number.isFinite(observation.driftBps)) {
                return makeAlert(rule, asOf, 'evidence-missing', 'Drift value missing.', {
                    reason: 'evidence-missing',
                });
            }
            const drift = Math.abs(observation.driftBps);
            const band = rule.maxDriftBps ?? 0;
            return drift > band
                ? makeAlert(
                      rule,
                      asOf,
                      'drift',
                      `Allocation drift ${String(drift)}bps exceeds band ${String(band)}bps for ${rule.subject}.`,
                      { driftBps: drift, maxDriftBps: band },
                  )
                : null;
        }
        case 'stale-data':
        case 'backup-verification': {
            if (rule.kind === 'backup-verification' && observation.status !== 'verified') {
                return makeAlert(
                    rule,
                    asOf,
                    'not-verified',
                    `Backup verification status is ${JSON.stringify(observation.status ?? null)}, not 'verified'.`,
                    { status: observation.status ?? null },
                    'critical',
                );
            }
            if (observation.observedAt === undefined) {
                return makeAlert(rule, asOf, 'evidence-missing', 'Observation time missing.', {
                    reason: 'evidence-missing',
                });
            }
            const observedAt = requireCanonicalTimestamp(observation.observedAt, 'observedAt');
            const age = ageHours(observedAt, asOf);
            const budget = rule.maxAgeHours ?? 0;
            if (age < 0) {
                return makeAlert(
                    rule,
                    asOf,
                    'future-dated',
                    `Evidence for ${rule.subject} is future-dated (${observedAt}); treating as stale.`,
                    { observedAt, ageHours: age },
                );
            }
            return age > budget
                ? makeAlert(
                      rule,
                      asOf,
                      'stale',
                      `${rule.subject} evidence is ${age.toFixed(2)}h old, budget ${String(budget)}h.`,
                      { observedAt, ageHours: age, maxAgeHours: budget },
                  )
                : null;
        }
        case 'failed-import': {
            if (observation.status === undefined) {
                return makeAlert(rule, asOf, 'evidence-missing', 'Import status missing.', {
                    reason: 'evidence-missing',
                });
            }
            return observation.status === 'succeeded'
                ? null
                : makeAlert(
                      rule,
                      asOf,
                      'import-not-succeeded',
                      `Latest import for ${rule.subject} status is '${observation.status}', not 'succeeded'.`,
                      { status: observation.status },
                  );
        }
    }
}

/**
 * Evaluate all rules. Observations are matched by subject; duplicate
 * rule ids or duplicate observation subjects are refused rather than
 * resolved arbitrarily. Output is sorted by ruleId (deterministic).
 */
export function evaluateAlertRules(input: {
    readonly rules: readonly AlertRule[];
    readonly observations: readonly AlertObservation[];
    readonly asOf: string;
}): readonly AlertRecord[] {
    const asOf = requireCanonicalTimestamp(input.asOf, 'asOf');
    const rules = input.rules.map((rule) => defineAlertRule(rule));
    const ruleIds = new Set<string>();
    for (const rule of rules) {
        if (ruleIds.has(rule.ruleId)) {
            throw new AutomationError('invalid-definition', `Duplicate ruleId "${rule.ruleId}".`);
        }
        ruleIds.add(rule.ruleId);
    }
    const bySubject = new Map<string, AlertObservation>();
    for (const observation of input.observations) {
        const subject = requireId(observation.subject, 'observation.subject');
        if (bySubject.has(subject)) {
            throw new AutomationError(
                'invalid-definition',
                `Duplicate observation for subject "${subject}".`,
            );
        }
        bySubject.set(subject, observation);
    }
    const alerts: AlertRecord[] = [];
    for (const rule of [...rules].sort((a, b) => a.ruleId.localeCompare(b.ruleId))) {
        const alert = evaluateRule(rule, bySubject.get(rule.subject), asOf);
        if (alert !== null) {
            alerts.push(alert);
        }
    }
    return Object.freeze(alerts);
}
