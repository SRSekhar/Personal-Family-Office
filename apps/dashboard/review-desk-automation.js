// N8 automation review desk — pure presentation helpers.
//
// D-N8 ruling A: ages only, view + pause/resume + manual tick.
// Freshness is displayed as an age, never as a stale/fresh verdict:
// no threshold is invented here, and a missing instant renders as
// unknown, never as zero. Ages are rounded to the displayed unit
// and labelled approximate ("about …"), never floored in a way that
// understates them. Only canonical ISO-8601 UTC instants (the
// `toISOString()` shape the server records) are trusted for an age;
// anything else present is labelled invalid/non-canonical, not
// silently parsed. The five allowlisted templates (WP30-17B, 3600s
// cadence) each show their stated output only; the snapshot
// template is prompt-only and captures nothing automatically.
// One vocabulary: allowlisted work is named by template id
// everywhere (timer, missed, job and dead-letter lines); a
// workflow kind with no allowlisted template is named as a
// workflow kind, never dressed up as a template. Template ids,
// workflow kinds and stated outputs mirror the canonical
// AUTOMATION_TIMER_TEMPLATES export in @pfo/automation — the desk
// cannot import that package in the browser, so the test suite
// cross-checks this table against the canonical export.
// This module performs no fetch and mutates nothing; the desk in
// review-desk.js owns the API calls (existing routes only — no new
// serve route was needed for N8).

import { isCanonicalTimestamp } from './canonical-timestamp.js';

/**
 * Allowlisted templates: id, workflow kind and stated output,
 * mirroring AUTOMATION_TIMER_TEMPLATES in @pfo/automation.
 */
export const AUTOMATION_TEMPLATES = Object.freeze([
    Object.freeze({
        id: 'data-freshness-check',
        workflowKind: 'freshness',
        statedOutput:
            'Freshness report run record (ages vs owner budget); local alert on attention.',
    }),
    Object.freeze({
        id: 'snapshot-capture-prompt',
        workflowKind: 'snapshot',
        statedOutput:
            'Prompt record only (run/alert in the review desk). '
            + 'No snapshot is captured automatically.',
    }),
    Object.freeze({
        id: 'backup-verification',
        workflowKind: 'backup-verification',
        statedOutput:
            'Non-destructive verification report run record. '
            + 'Backups are never deleted, pruned or rotated.',
    }),
    Object.freeze({
        id: 'reconciliation-report',
        workflowKind: 'reconciliation-exceptions',
        statedOutput:
            'Reconciliation report run record; candidates stay '
            + 'review-required, nothing auto-resolved.',
    }),
    Object.freeze({
        id: 'renewal-lookahead',
        workflowKind: 'renewal-lookahead',
        statedOutput:
            'Local renewal lookahead report run record; no external notification.',
    }),
]);

/** Stated output per allowlisted template id (timer status surface). */
export const AUTOMATION_TEMPLATE_STATED_OUTPUT = Object.freeze(Object.fromEntries(
    AUTOMATION_TEMPLATES.map(template => [template.id, template.statedOutput]),
));

const TEMPLATE_BY_ID = new Map(AUTOMATION_TEMPLATES.map(template => [template.id, template]));
const TEMPLATE_BY_KIND = new Map(
    AUTOMATION_TEMPLATES.map(template => [template.workflowKind, template]),
);

/** Non-empty string scalar, else the fallback — never "undefined". */
function text(value, fallback) {
    return typeof value === 'string' && value.trim().length > 0 ? value : fallback;
}

function isRecord(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Epoch ms for a canonical instant only. A present but
 * non-canonical/invalid value (offset form, date-only, impossible
 * date, free text) is unknown, never parsed into a guessed age.
 */
function parseInstant(value) {
    return isCanonicalTimestamp(value) ? Date.parse(value) : null;
}

function isMissing(value) {
    return value === null || value === undefined || value === '';
}

/** Epoch ms for `now` (canonical string or finite epoch ms), else null. */
function parseNow(now) {
    if (typeof now === 'number') {
        return Number.isFinite(now) && Math.abs(now) <= 8_640_000_000_000_000 ? now : null;
    }
    return parseInstant(now);
}

/**
 * Rounded duration at the displayed granularity: nearest hour at
 * day scale, nearest minute below it. Rounding (not flooring) plus
 * the "about" label keeps the age from understating the interval.
 */
function durationText(absMs) {
    if (absMs >= 86_400_000) {
        const totalHours = Math.round(absMs / 3_600_000);
        return Math.floor(totalHours / 24) + 'd ' + (totalHours % 24) + 'h';
    }
    const totalMinutes = Math.round(absMs / 60_000);
    if (totalMinutes === 0) return null;
    if (totalMinutes >= 1440) return '1d 0h';
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    return hours > 0 ? hours + 'h ' + minutes + 'm' : minutes + 'm';
}

/**
 * Age of an instant relative to `now` (canonical ISO string or
 * epoch ms). Missing/invalid/non-canonical instants and an
 * invalid `now` are labelled unknown — never rendered as 0.
 */
export function formatInstantAge(instant, now) {
    const at = parseInstant(instant);
    const nowMs = parseNow(now);
    const problems = [];
    if (at === null) {
        problems.push(isMissing(instant)
            ? 'instant not recorded'
            : 'recorded instant is invalid or non-canonical');
    }
    if (nowMs === null) problems.push('current time unavailable or invalid');
    if (problems.length) return 'age unknown — ' + problems.join('; ');
    const delta = nowMs - at;
    if (delta === 0) return 'at the current instant';
    const duration = durationText(Math.abs(delta));
    if (duration === null) return delta > 0 ? 'under 1m ago' : 'in under 1m';
    return delta > 0 ? 'about ' + duration + ' ago' : 'in about ' + duration;
}

function instantWithAge(label, instant, now, missingText) {
    if (parseInstant(instant) !== null) {
        return label + ': ' + instant + ' (' + formatInstantAge(instant, now) + ')';
    }
    if (isMissing(instant)) return label + ': ' + missingText;
    return label + ': ' + formatInstantAge(instant, now);
}

/** Inline instant with age; only a canonical instant is echoed. */
function instantText(instant, now) {
    if (parseInstant(instant) !== null) {
        return instant + ' (' + formatInstantAge(instant, now) + ')';
    }
    return (isMissing(instant)
        ? 'instant not recorded'
        : 'recorded instant is invalid or non-canonical')
        + ' (' + formatInstantAge(instant, now) + ')';
}

/** Template-id presentation: recognised, unrecognised, or absent. */
function templateIdText(templateId) {
    const id = text(templateId, null);
    if (id === null) return 'template not recorded';
    return TEMPLATE_BY_ID.has(id)
        ? 'template ' + id
        : 'template ' + id + ' — not recognised by this desk';
}

/**
 * Workflow-kind presentation in the one vocabulary: an allowlisted
 * kind is named by its template id; any other kind is named as a
 * workflow kind that is not an allowlisted template.
 */
function workflowKindText(workflowKind) {
    const kind = text(workflowKind, null);
    if (kind === null) return 'template not recorded';
    const template = TEMPLATE_BY_KIND.get(kind);
    return template
        ? 'template ' + template.id
        : 'workflow kind ' + kind + ' (not an allowlisted template)';
}

/** Timer status lines: state, cadence, last/next ages, templates. */
export function automationTimerLines(timer, now) {
    if (!isRecord(timer)) {
        return ['Automation timer: cannot compute — timer status unavailable.'];
    }
    const state = ['running', 'paused', 'stopped'].includes(timer.state)
        ? timer.state : 'state unknown';
    const interval = typeof timer.intervalSeconds === 'number'
        && Number.isFinite(timer.intervalSeconds) && timer.intervalSeconds > 0
        ? 'every ' + timer.intervalSeconds + 's'
        : 'interval unknown — cannot compute';
    const lines = [
        'Automation timer ' + state + ' / ' + interval
            + ' / allowlisted local templates only'
            + ' / snapshot prompt-only, no automatic capture / no host scheduler, '
            + 'no external delivery, one server per data dir.',
        instantWithAge('Last timer tick', timer.lastTickAt, now,
            'none yet (age unknown — no tick recorded, not zero)'),
    ];
    if (state === 'paused') {
        lines.push(instantWithAge('Timer paused since', timer.pausedAt, now,
            'unknown (pause persists across restart)')
            + ' / next timer tick: none while paused; first tick 1h after resume, no catch-up burst.');
    } else if (state === 'stopped') {
        lines.push('Next timer tick: none while stopped.');
    } else {
        lines.push(instantWithAge('Next timer tick', timer.nextTickAt, now,
            'unknown — cannot compute from recorded state'));
    }
    if (!isMissing(timer.lastError)) {
        lines.push('Last timer error: '
            + text(timer.lastError, 'recorded error is not readable text'));
    }
    const templates = Array.isArray(timer.templates) ? timer.templates : [];
    if (!templates.length) {
        lines.push('Allowlisted templates: cannot compute — none reported by the timer.');
    }
    for (const templateId of templates) {
        const template = TEMPLATE_BY_ID.get(text(templateId, ''));
        if (template) {
            lines.push('Template ' + template.id + ' — stated output only: '
                + template.statedOutput);
        } else {
            // Same shape for every unrecognised entry: no stated
            // output is claimed for a template this desk cannot name.
            lines.push('Template ' + text(templateId, 'not recorded')
                + ' — not recognised by this desk; stated output unknown;'
                + ' treated as not schedulable here.');
        }
    }
    const missed = Array.isArray(timer.missedReports) ? timer.missedReports : [];
    if (!missed.length) lines.push('Missed while off or paused: none reported.');
    for (const entry of missed) {
        const report = isRecord(entry) ? entry : {};
        lines.push('Missed while off or paused: ' + text(report.jobId, 'job not recorded')
            + ' (' + templateIdText(report.templateId) + ') due since '
            + instantText(report.dueSince, now)
            + ', reported ' + instantText(report.reportedAt, now)
            + ' — one entry per job, reported once, not burst-executed.');
    }
    const refused = Array.isArray(timer.refusedJobs) ? timer.refusedJobs : [];
    for (const entry of refused) {
        const job = isRecord(entry) ? entry : {};
        const reasons = (Array.isArray(job.reasons) ? job.reasons : [])
            .map(reason => text(reason, null)).filter(Boolean);
        lines.push('Not schedulable by timer: ' + text(job.jobId, 'job not recorded')
            + ' — ' + (reasons.length ? reasons.join('; ') : 'reason not recorded')
            + '. It is never auto-run.');
    }
    lines.push('Ages are shown as ages only; no freshness verdict or threshold is applied here.');
    return lines;
}

/** Dead-letter line with template, scheduled age and recorded reason. */
export function deadLetterLine(run, now) {
    const record = isRecord(run) ? run : {};
    const attempts = Array.isArray(record.attempts) ? record.attempts : [];
    const lastError = [...attempts].reverse()
        .map(attempt => text(isRecord(attempt) ? attempt.error : null, null))
        .find(Boolean);
    const reason = lastError
        ?? text(isRecord(record.failureAlert) ? record.failureAlert.message : null, null)
        ?? text(record.cancelReason, null)
        ?? 'reason not recorded';
    return 'Dead-letter: ' + [text(record.jobId, 'job not recorded'),
        workflowKindText(record.workflowKind),
        'scheduled for ' + instantText(record.scheduledFor, now),
        text(record.status, 'status not recorded'),
        'reason: ' + reason,
    ].join(' / ');
}

/**
 * Job line: due/overdue is schedule arithmetic with its age; a
 * missing/invalid next run or an invalid `now` is cannot-compute,
 * never zero or "due now".
 */
export function automationJobLine(entry, now) {
    const record = isRecord(entry) ? entry : {};
    const definition = isRecord(record.definition) ? record.definition : {};
    const status = text(record.status, 'status not recorded');
    const nextRunAt = record.nextRunAt ?? null;
    const nextMs = parseInstant(nextRunAt);
    const nowMs = parseNow(now);
    let schedule;
    if (nextMs === null) {
        schedule = isMissing(nextRunAt)
            ? 'next run cannot compute — missing nextRunAt'
            : 'next run cannot compute — nextRunAt is invalid or non-canonical'
                + ' (' + formatInstantAge(nextRunAt, now) + ')';
    } else if (nowMs === null) {
        schedule = 'next run ' + nextRunAt + ' (' + formatInstantAge(nextRunAt, now)
            + (status === 'active' ? '; due/overdue cannot compute' : '') + ')';
    } else if (status === 'active' && nextMs <= nowMs) {
        schedule = 'next run ' + nextRunAt + ' (due/overdue, '
            + formatInstantAge(nextRunAt, now) + ')';
    } else {
        schedule = 'next run ' + nextRunAt + ' (' + formatInstantAge(nextRunAt, now) + ')';
    }
    const last = parseInstant(record.lastScheduledFor) !== null
        ? 'last scheduled ' + instantText(record.lastScheduledFor, now)
        : isMissing(record.lastScheduledFor)
            ? 'last scheduled instant not recorded'
            : 'last scheduled ' + formatInstantAge(record.lastScheduledFor, now);
    return [text(definition.jobId, 'job not recorded'),
        workflowKindText(definition.workflowKind), status, schedule, last].join(' / ');
}

/** Run line with scheduled age; no verdict is derived from the age. */
export function automationRunLine(run, now) {
    const record = isRecord(run) ? run : {};
    return [instantText(record.scheduledFor, now),
        text(record.trigger, 'trigger not recorded'),
        text(record.status, 'status not recorded')].join(' / ');
}
