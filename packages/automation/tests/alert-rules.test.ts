import { describe, expect, it } from 'vitest';

import { defineAlertRule, evaluateAlertRules, type AlertRule } from '../src/index.js';

const AS_OF = '2026-12-28T04:00:00.000Z'; // 09:30 IST

const rules: AlertRule[] = [
    {
        ruleId: 'drift.equity',
        kind: 'allocation-drift',
        subject: 'portfolio.equity',
        severity: 'warning',
        channel: 'local-record',
        maxDriftBps: 500,
    },
    {
        ruleId: 'stale.prices',
        kind: 'stale-data',
        subject: 'data.prices',
        severity: 'warning',
        channel: 'local-record',
        maxAgeHours: 48,
    },
    {
        ruleId: 'import.ledger',
        kind: 'failed-import',
        subject: 'imports.ledger',
        severity: 'critical',
        channel: 'local-record',
    },
    {
        ruleId: 'backup.verify',
        kind: 'backup-verification',
        subject: 'backup.sqlite',
        severity: 'critical',
        channel: 'local-record',
        maxAgeHours: 36,
    },
];

describe('alert rules', () => {
    it('healthy observations raise nothing', () => {
        const alerts = evaluateAlertRules({
            rules,
            asOf: AS_OF,
            observations: [
                { subject: 'portfolio.equity', driftBps: -500 },
                { subject: 'data.prices', observedAt: '2026-12-27T04:00:00.000Z' },
                { subject: 'imports.ledger', status: 'succeeded' },
                {
                    subject: 'backup.sqlite',
                    status: 'verified',
                    observedAt: '2026-12-28T00:00:00.000Z',
                },
            ],
        });
        expect(alerts).toEqual([]);
    });

    it('drift, staleness, failed import and unverified backup each alert', () => {
        const alerts = evaluateAlertRules({
            rules,
            asOf: AS_OF,
            observations: [
                { subject: 'portfolio.equity', driftBps: 750 },
                { subject: 'data.prices', observedAt: '2026-12-20T04:00:00.000Z' },
                { subject: 'imports.ledger', status: 'failed' },
                {
                    subject: 'backup.sqlite',
                    status: 'failed',
                    observedAt: '2026-12-28T00:00:00.000Z',
                },
            ],
        });
        expect(alerts.map((a) => a.ruleId)).toEqual([
            'backup.verify',
            'drift.equity',
            'import.ledger',
            'stale.prices',
        ]);
        expect(alerts.every((a) => (a.channel as string) === 'local-record')).toBe(true);
        expect(alerts.find((a) => a.ruleId === 'drift.equity')?.evidence).toEqual({
            driftBps: 750,
            maxDriftBps: 500,
        });
    });

    it('missing, future-dated and unknown-status evidence fails closed', () => {
        const alerts = evaluateAlertRules({
            rules,
            asOf: AS_OF,
            observations: [
                { subject: 'data.prices', observedAt: '2026-12-29T04:00:00.000Z' },
                { subject: 'backup.sqlite', observedAt: '2026-12-28T00:00:00.000Z' },
            ],
        });
        // drift + import missing, prices future-dated, backup status unknown
        expect(alerts).toHaveLength(4);
        expect(alerts.find((a) => a.ruleId === 'stale.prices')?.alertId).toContain('future-dated');
        expect(alerts.find((a) => a.ruleId === 'backup.verify')?.severity).toBe('critical');
    });

    it('refuses external channels and missing thresholds at definition time', () => {
        expect(() =>
            defineAlertRule({
                ...(rules[0] as AlertRule),
                channel: 'email' as AlertRule['channel'],
            }),
        ).toThrow(/send externally/);
        expect(() =>
            defineAlertRule({
                ruleId: 'x.y',
                kind: 'allocation-drift',
                subject: 'a.b',
                severity: 'warning',
                channel: 'local-record',
            }),
        ).toThrow(/requires maxDriftBps/);
    });

    it('refuses duplicate rules and observations', () => {
        expect(() =>
            evaluateAlertRules({
                rules: [...rules, rules[0] as AlertRule],
                observations: [],
                asOf: AS_OF,
            }),
        ).toThrow(/Duplicate ruleId/);
        expect(() =>
            evaluateAlertRules({
                rules,
                observations: [{ subject: 'data.prices' }, { subject: 'data.prices' }],
                asOf: AS_OF,
            }),
        ).toThrow(/Duplicate observation/);
    });
});
