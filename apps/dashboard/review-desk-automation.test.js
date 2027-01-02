import { describe, expect, it } from 'vitest';

import {
    AUTOMATION_TEMPLATE_STATED_OUTPUT,
    automationJobLine,
    automationRunLine,
    automationTimerLines,
    deadLetterLine,
    formatInstantAge,
} from './review-desk-automation.js';

const NOW = '2027-01-02T12:00:00.000Z';

const timer = (overrides = {}) => ({
    state: 'running',
    intervalSeconds: 3600,
    templates: [
        'data-freshness-check', 'snapshot-capture-prompt', 'backup-verification',
        'reconciliation-report', 'renewal-lookahead',
    ],
    startedAt: '2027-01-02T10:00:00.000Z',
    pausedAt: null,
    lastTickAt: '2027-01-02T11:00:00.000Z',
    nextTickAt: '2027-01-02T12:55:00.000Z',
    lastError: null,
    missedReports: [],
    refusedJobs: [],
    ...overrides,
});

describe('N8 automation review desk ages (D-N8 A)', () => {
    it('formats ages as ages, in both directions, with no verdict', () => {
        expect(formatInstantAge('2027-01-02T11:00:00.000Z', NOW)).toBe('1h 0m ago');
        expect(formatInstantAge('2027-01-01T09:30:00.000Z', NOW)).toBe('1d 2h ago');
        expect(formatInstantAge('2027-01-02T12:55:00.000Z', NOW)).toBe('in 55m');
        expect(formatInstantAge('2027-01-02T11:59:30.000Z', NOW)).toBe('under 1m ago');
        expect(formatInstantAge(NOW, NOW)).toBe('at the current instant');
    });

    it('missing or invalid instants are unknown, never zero', () => {
        for (const missing of [null, undefined, '', 'not-a-date', 0]) {
            const text = formatInstantAge(missing, NOW);
            expect(text).toContain('age unknown');
            expect(text).not.toMatch(/\b0[mdh]\b/);
        }
    });

    it('timer lines show cadence, last/next ages and every stated output only', () => {
        const lines = automationTimerLines(timer(), NOW);
        const joined = lines.join('\n');
        expect(joined).toContain('Automation timer running / every 3600s');
        expect(joined).toContain('Last timer tick: 2027-01-02T11:00:00.000Z (1h 0m ago)');
        expect(joined).toContain('Next timer tick: 2027-01-02T12:55:00.000Z (in 55m)');
        expect(Object.keys(AUTOMATION_TEMPLATE_STATED_OUTPUT)).toHaveLength(5);
        for (const [id, stated] of Object.entries(AUTOMATION_TEMPLATE_STATED_OUTPUT)) {
            expect(joined).toContain('Template ' + id + ' — stated output only: ' + stated);
        }
        expect(joined).toContain('no snapshot is captured automatically');
        expect(joined).toContain('never deleted, pruned or rotated');
        expect(joined).toContain('candidates stay review-required');
        expect(joined).toContain('no freshness verdict or threshold');
        expect(joined).not.toMatch(/\bstale\b|\bfresh\b(?!ness)/i);
    });

    it('no tick yet and paused state render unknown ages, not zero or due-now', () => {
        const joined = automationTimerLines(timer({
            state: 'paused', lastTickAt: null, nextTickAt: null,
            pausedAt: '2027-01-02T09:00:00.000Z',
        }), NOW).join('\n');
        expect(joined).toContain('Last timer tick: none yet (age unknown');
        expect(joined).toContain('Timer paused since: 2027-01-02T09:00:00.000Z (3h 0m ago)');
        expect(joined).toContain('first tick 1h after resume, no catch-up burst');
        expect(joined).not.toContain('due now');
    });

    it('missed is one entry per job with ages; refused names its reasons', () => {
        const joined = automationTimerLines(timer({
            missedReports: [{
                jobId: 'job-a', templateId: 'backup-verification',
                dueSince: '2027-01-02T06:00:00.000Z',
                reportedAt: '2027-01-02T10:00:00.000Z', context: 'timer-start',
            }],
            refusedJobs: [{
                jobId: 'job-b', eligible: false, templateId: null,
                reasons: ['missing or invalid owner-entered input "maxAgeHours"'],
            }],
        }), NOW).join('\n');
        expect(joined).toContain('due since 2027-01-02T06:00:00.000Z (6h 0m ago)');
        expect(joined).toContain('one entry per job, reported once, not burst-executed');
        expect(joined).toContain('Not schedulable by timer: job-b — missing or invalid'
            + ' owner-entered input "maxAgeHours". It is never auto-run.');
    });

    it('unavailable timer fails closed with cannot-compute', () => {
        expect(automationTimerLines(null, NOW))
            .toEqual(['Automation timer: cannot compute — timer status unavailable.']);
    });

    it('dead-letter shows template, scheduled age and recorded reason', () => {
        const line = deadLetterLine({
            jobId: 'job-a', workflowKind: 'freshness',
            scheduledFor: '2027-01-02T08:00:00.000Z', status: 'dead-letter',
            attempts: [{ attempt: 1, error: 'first failure' },
                { attempt: 2, error: 'budget input missing' }],
        }, NOW);
        expect(line).toContain('job-a / freshness');
        expect(line).toContain('(4h 0m ago)');
        expect(line).toContain('reason: budget input missing');
        expect(deadLetterLine({ jobId: 'job-c' }, NOW))
            .toContain('reason: reason not recorded');
    });

    it('job due/overdue is schedule arithmetic with age; missing next cannot compute', () => {
        const overdue = automationJobLine({
            definition: { jobId: 'job-a', workflowKind: 'freshness' }, status: 'active',
            nextRunAt: '2027-01-02T10:30:00.000Z',
            lastScheduledFor: '2027-01-02T09:30:00.000Z',
        }, NOW);
        expect(overdue).toContain('(due/overdue, 1h 30m ago)');
        expect(overdue).toContain('last scheduled 2027-01-02T09:30:00.000Z (2h 30m ago)');
        const missing = automationJobLine({
            definition: { jobId: 'job-b', workflowKind: 'snapshot' }, status: 'paused',
        }, NOW);
        expect(missing).toContain('next run cannot compute — missing nextRunAt');
        expect(missing).toContain('last scheduled instant not recorded');
        expect(missing).not.toContain('due/overdue');
    });

    it('run lines carry scheduled age without a verdict', () => {
        expect(automationRunLine({
            scheduledFor: '2027-01-02T11:00:00.000Z', trigger: 'schedule', status: 'succeeded',
        }, NOW)).toBe('2027-01-02T11:00:00.000Z (1h 0m ago) / schedule / succeeded');
    });
});
