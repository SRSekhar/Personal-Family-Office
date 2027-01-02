import { describe, expect, it } from 'vitest';

// Canonical source of truth for template ids, workflow kinds and
// stated outputs. The desk table is cross-checked against this
// export — never against itself.
import { AUTOMATION_TIMER_TEMPLATES } from '@pfo/automation';

import {
    AUTOMATION_TEMPLATES,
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
    templates: AUTOMATION_TIMER_TEMPLATES.map(template => template.id),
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
    it('formats ages as approximate ages, in both directions, with no verdict', () => {
        expect(formatInstantAge('2027-01-02T11:00:00.000Z', NOW)).toBe('about 1h 0m ago');
        expect(formatInstantAge('2027-01-01T09:30:00.000Z', NOW)).toBe('about 1d 3h ago');
        expect(formatInstantAge('2027-01-02T12:55:00.000Z', NOW)).toBe('in about 55m');
        expect(formatInstantAge('2027-01-02T11:59:30.000Z', NOW)).toBe('about 1m ago');
        expect(formatInstantAge('2027-01-02T11:59:45.000Z', NOW)).toBe('under 1m ago');
        expect(formatInstantAge(NOW, NOW)).toBe('at the current instant');
    });

    it('rounds to the displayed unit instead of flooring/understating', () => {
        // 58m30s rounds to 59m, not floored to 58m.
        expect(formatInstantAge('2027-01-02T11:01:30.000Z', NOW)).toBe('about 59m ago');
        // 59m40s rounds up to the hour, not "59m".
        expect(formatInstantAge('2027-01-02T11:00:20.000Z', NOW)).toBe('about 1h 0m ago');
        // 1d2h31m rounds to 1d3h at hour granularity, not floored to 1d2h.
        expect(formatInstantAge('2026-12-31T09:29:00.000Z', NOW)).toBe('about 2d 3h ago');
        expect(formatInstantAge('2027-01-01T09:29:00.000Z', NOW)).toBe('about 1d 3h ago');
        // Just under a day rounds to a day, not "23h 59m".
        expect(formatInstantAge('2027-01-01T12:00:20.000Z', NOW)).toBe('about 1d 0h ago');
        // Future ages round the same way.
        expect(formatInstantAge('2027-01-02T12:59:40.000Z', NOW)).toBe('in about 1h 0m');
    });

    it('missing instants are unknown, never zero', () => {
        for (const missing of [null, undefined, '']) {
            const text = formatInstantAge(missing, NOW);
            expect(text).toContain('age unknown — instant not recorded');
            expect(text).not.toMatch(/\b0[mdh]\b/);
        }
    });

    it('non-canonical or invalid instants are unknown, never parsed into an age', () => {
        for (const invalid of [
            '2027-01-02T11:00:00Z', // no milliseconds
            '2027-01-02T16:30:00.000+05:30', // offset form
            '2027-01-02', // date only
            '2027-02-30T11:00:00.000Z', // impossible date
            'not-a-date',
            0,
            1_767_225_600_000,
            {},
        ]) {
            const text = formatInstantAge(invalid, NOW);
            expect(text, String(invalid))
                .toContain('age unknown — recorded instant is invalid or non-canonical');
        }
    });

    it('invalid now is labelled, never a NaN or guessed age', () => {
        for (const badNow of [null, undefined, '', 'not-a-date',
            '2027-01-02T12:00:00Z', Number.NaN, Number.POSITIVE_INFINITY, {}]) {
            const text = formatInstantAge('2027-01-02T11:00:00.000Z', badNow);
            expect(text, String(badNow))
                .toBe('age unknown — current time unavailable or invalid');
            expect(text).not.toContain('NaN');
        }
        const job = automationJobLine({
            definition: { jobId: 'job-a', workflowKind: 'freshness' }, status: 'active',
            nextRunAt: '2027-01-02T10:30:00.000Z',
        }, Number.NaN);
        expect(job).toContain('current time unavailable or invalid');
        expect(job).toContain('due/overdue cannot compute');
        expect(job).not.toContain('due/overdue,');
    });

    it('desk template table matches the canonical automation export exactly', () => {
        expect(AUTOMATION_TEMPLATES.map(({ id, workflowKind, statedOutput }) => (
            { id, workflowKind, statedOutput }
        ))).toEqual(AUTOMATION_TIMER_TEMPLATES.map(({ id, workflowKind, statedOutput }) => (
            { id, workflowKind, statedOutput }
        )));
        expect(AUTOMATION_TEMPLATE_STATED_OUTPUT).toEqual(Object.fromEntries(
            AUTOMATION_TIMER_TEMPLATES.map(template => [template.id, template.statedOutput]),
        ));
    });

    it('timer lines show cadence, last/next ages and every canonical stated output only', () => {
        const lines = automationTimerLines(timer(), NOW);
        const joined = lines.join('\n');
        expect(joined).toContain('Automation timer running / every 3600s');
        expect(joined).toContain('Last timer tick: 2027-01-02T11:00:00.000Z (about 1h 0m ago)');
        expect(joined).toContain('Next timer tick: 2027-01-02T12:55:00.000Z (in about 55m)');
        for (const template of AUTOMATION_TIMER_TEMPLATES) {
            expect(joined).toContain(
                'Template ' + template.id + ' — stated output only: ' + template.statedOutput);
        }
        expect(joined).toContain('No snapshot is captured automatically');
        expect(joined).toContain('never deleted, pruned or rotated');
        expect(joined).toContain('candidates stay review-required');
        expect(joined).toContain('no freshness verdict or threshold');
        expect(joined).not.toMatch(/\bstale\b|\bfresh\b(?!ness)/i);
    });

    it('unrecognised templates get one consistent presentation, no stated output claimed', () => {
        const joined = automationTimerLines(timer({
            templates: ['mystery-template', undefined, 42, null],
        }), NOW).join('\n');
        expect(joined).toContain('Template mystery-template — not recognised by this desk;'
            + ' stated output unknown; treated as not schedulable here.');
        expect(joined).toContain('Template not recorded — not recognised by this desk;'
            + ' stated output unknown; treated as not schedulable here.');
        expect(joined).not.toContain('stated output only: not recognised');
        expect(joined).not.toMatch(/undefined|NaN|\[object/);
    });

    it('no tick yet and paused state render unknown ages, not zero or due-now', () => {
        const joined = automationTimerLines(timer({
            state: 'paused', lastTickAt: null, nextTickAt: null,
            pausedAt: '2027-01-02T09:00:00.000Z',
        }), NOW).join('\n');
        expect(joined).toContain('Last timer tick: none yet (age unknown');
        expect(joined).toContain('Timer paused since: 2027-01-02T09:00:00.000Z (about 3h 0m ago)');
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
        expect(joined).toContain('job-a (template backup-verification) due since'
            + ' 2027-01-02T06:00:00.000Z (about 6h 0m ago)');
        expect(joined).toContain('one entry per job, reported once, not burst-executed');
        expect(joined).toContain('Not schedulable by timer: job-b — missing or invalid'
            + ' owner-entered input "maxAgeHours". It is never auto-run.');
    });

    it('unavailable timer fails closed with cannot-compute', () => {
        expect(automationTimerLines(null, NOW))
            .toEqual(['Automation timer: cannot compute — timer status unavailable.']);
        expect(automationTimerLines(undefined, NOW))
            .toEqual(['Automation timer: cannot compute — timer status unavailable.']);
    });

    it('malformed timer scalars are guarded — no undefined, NaN or [object Object]', () => {
        const joined = automationTimerLines({
            state: undefined,
            intervalSeconds: undefined,
            lastTickAt: 'yesterday',
            nextTickAt: 42,
            lastError: { message: 'boom' },
            templates: [],
            missedReports: [null, {}],
            refusedJobs: [null, { jobId: 42, reasons: [undefined, 42, ''] }],
        }, NOW).join('\n');
        expect(joined).toContain('Automation timer state unknown / interval unknown');
        expect(joined).toContain('Last timer tick: age unknown — recorded instant is'
            + ' invalid or non-canonical');
        expect(joined).toContain('Next timer tick: age unknown — recorded instant is'
            + ' invalid or non-canonical');
        expect(joined).toContain('Last timer error: recorded error is not readable text');
        expect(joined).toContain('Allowlisted templates: cannot compute');
        expect(joined).toContain('job not recorded (template not recorded)');
        expect(joined).toContain('Not schedulable by timer: job not recorded'
            + ' — reason not recorded.');
        expect(joined).not.toMatch(/undefined|NaN|\[object/);
    });

    it('dead-letter uses template vocabulary, scheduled age and recorded reason', () => {
        const line = deadLetterLine({
            jobId: 'job-a', workflowKind: 'freshness',
            scheduledFor: '2027-01-02T08:00:00.000Z', status: 'dead-letter',
            attempts: [{ attempt: 1, error: 'first failure' },
                { attempt: 2, error: 'budget input missing' }],
        }, NOW);
        expect(line).toContain('job-a / template data-freshness-check');
        expect(line).not.toContain('/ freshness /');
        expect(line).toContain('(about 4h 0m ago)');
        expect(line).toContain('reason: budget input missing');
        expect(deadLetterLine({ jobId: 'job-c' }, NOW))
            .toContain('reason: reason not recorded');
        const guarded = deadLetterLine({
            jobId: undefined, workflowKind: 'risk-monitor', scheduledFor: 'soon',
            status: undefined, attempts: [null, { error: 42 }],
        }, NOW);
        expect(guarded).toContain('job not recorded / workflow kind risk-monitor'
            + ' (not an allowlisted template)');
        expect(guarded).toContain('recorded instant is invalid or non-canonical');
        expect(guarded).toContain('status not recorded');
        expect(guarded).not.toMatch(/undefined|NaN|\[object/);
    });

    it('job due/overdue is schedule arithmetic with age; missing next cannot compute', () => {
        const overdue = automationJobLine({
            definition: { jobId: 'job-a', workflowKind: 'freshness' }, status: 'active',
            nextRunAt: '2027-01-02T10:30:00.000Z',
            lastScheduledFor: '2027-01-02T09:30:00.000Z',
        }, NOW);
        expect(overdue).toContain('job-a / template data-freshness-check / active');
        expect(overdue).toContain('(due/overdue, about 1h 30m ago)');
        expect(overdue).toContain(
            'last scheduled 2027-01-02T09:30:00.000Z (about 2h 30m ago)');
        const missing = automationJobLine({
            definition: { jobId: 'job-b', workflowKind: 'snapshot' }, status: 'paused',
        }, NOW);
        expect(missing).toContain('template snapshot-capture-prompt');
        expect(missing).toContain('next run cannot compute — missing nextRunAt');
        expect(missing).toContain('last scheduled instant not recorded');
        expect(missing).not.toContain('due/overdue');
        const invalid = automationJobLine({
            definition: { jobId: 'job-c', workflowKind: 'report' }, status: 'active',
            nextRunAt: '2027-01-02T10:30:00Z', lastScheduledFor: 'earlier',
        }, NOW);
        expect(invalid).toContain('workflow kind report (not an allowlisted template)');
        expect(invalid).toContain('next run cannot compute — nextRunAt is invalid'
            + ' or non-canonical');
        expect(invalid).not.toMatch(/undefined|NaN|\[object/);
        expect(automationJobLine(null, NOW)).not.toMatch(/undefined|NaN|\[object/);
        expect(automationJobLine(undefined, undefined))
            .not.toMatch(/undefined|NaN|\[object/);
    });

    it('run lines carry scheduled age without a verdict, scalars guarded', () => {
        expect(automationRunLine({
            scheduledFor: '2027-01-02T11:00:00.000Z', trigger: 'schedule', status: 'succeeded',
        }, NOW)).toBe('2027-01-02T11:00:00.000Z (about 1h 0m ago) / schedule / succeeded');
        const guarded = automationRunLine(
            { scheduledFor: undefined, trigger: undefined, status: 42 }, NOW);
        expect(guarded).toContain('instant not recorded (age unknown');
        expect(guarded).toContain('trigger not recorded / status not recorded');
        expect(guarded).not.toMatch(/undefined|NaN|\[object/);
    });
});
