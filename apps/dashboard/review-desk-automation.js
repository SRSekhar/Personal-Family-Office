// N8 automation review desk — pure presentation helpers.
//
// D-N8 ruling A: ages only, view + pause/resume + manual tick.
// Freshness is displayed as an age, never as a stale/fresh verdict:
// no threshold is invented here, and a missing instant renders as
// unknown, never as zero. The five allowlisted templates (WP30-17B,
// 3600s cadence) each show their stated output only; the snapshot
// template is prompt-only and captures nothing automatically.
// This module performs no fetch and mutates nothing; the desk in
// review-desk.js owns the API calls (existing routes only — no new
// serve route was needed for N8).

/** Stated output per allowlisted template id (timer status surface). */
export const AUTOMATION_TEMPLATE_STATED_OUTPUT = Object.freeze({
    'data-freshness-check':
        'freshness report run record (ages vs owner-entered budget); local alert on attention',
    'snapshot-capture-prompt':
        'prompt record only — no snapshot is captured automatically',
    'backup-verification':
        'non-destructive verification report run record; backups are never deleted, pruned or rotated',
    'reconciliation-report':
        'reconciliation report run record; candidates stay review-required, nothing auto-resolved',
    'renewal-lookahead':
        'local renewal lookahead report run record; no external notification',
});

function parseInstant(value) {
    if (typeof value !== 'string' || value.length === 0) return null;
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : null;
}

function durationText(absMs) {
    const totalSeconds = Math.floor(absMs / 1000);
    if (totalSeconds < 60) return 'under 1m';
    const days = Math.floor(totalSeconds / 86400);
    const hours = Math.floor((totalSeconds % 86400) / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    if (days > 0) return days + 'd ' + hours + 'h';
    if (hours > 0) return hours + 'h ' + minutes + 'm';
    return minutes + 'm';
}

/**
 * Age of an instant relative to `now` (ISO string or epoch ms).
 * Missing/invalid instants are unknown — never rendered as 0.
 */
export function formatInstantAge(instant, now) {
    const at = parseInstant(instant);
    const nowMs = typeof now === 'number' ? now : parseInstant(now);
    if (at === null) return 'age unknown — instant not recorded';
    if (nowMs === null) return 'age unknown — current time unavailable';
    const delta = nowMs - at;
    if (delta === 0) return 'at the current instant';
    return delta > 0
        ? durationText(delta) + ' ago'
        : 'in ' + durationText(-delta);
}

function instantWithAge(label, instant, now, missingText) {
    if (parseInstant(instant) === null) return label + ': ' + missingText;
    return label + ': ' + instant + ' (' + formatInstantAge(instant, now) + ')';
}

/** Timer status lines: state, cadence, last/next ages, templates. */
export function automationTimerLines(timer, now) {
    if (!timer || typeof timer !== 'object') {
        return ['Automation timer: cannot compute — timer status unavailable.'];
    }
    const lines = [
        'Automation timer ' + timer.state + ' / every ' + timer.intervalSeconds
            + 's / allowlisted local templates only'
            + ' / snapshot prompt-only, no automatic capture / no host scheduler, '
            + 'no external delivery, one server per data dir.',
        instantWithAge('Last timer tick', timer.lastTickAt, now,
            'none yet (age unknown — no tick recorded, not zero)'),
    ];
    if (timer.state === 'paused') {
        lines.push(instantWithAge('Timer paused since', timer.pausedAt, now,
            'unknown (pause persists across restart)')
            + ' / next timer tick: none while paused; first tick 1h after resume, no catch-up burst.');
    } else {
        lines.push(instantWithAge('Next timer tick', timer.nextTickAt, now,
            'unknown — cannot compute from recorded state'));
    }
    if (timer.lastError) lines.push('Last timer error: ' + timer.lastError);
    const templates = Array.isArray(timer.templates) ? timer.templates : [];
    if (!templates.length) {
        lines.push('Allowlisted templates: cannot compute — none reported by the timer.');
    }
    for (const templateId of templates) {
        const stated = AUTOMATION_TEMPLATE_STATED_OUTPUT[templateId];
        lines.push('Template ' + templateId + ' — stated output only: '
            + (stated ?? 'not recognised by this desk; treated as not schedulable here') + '.');
    }
    const missed = Array.isArray(timer.missedReports) ? timer.missedReports : [];
    if (!missed.length) lines.push('Missed while off or paused: none reported.');
    for (const report of missed) {
        lines.push('Missed while off or paused: ' + report.jobId + ' (' + report.templateId
            + ') due since ' + report.dueSince + ' (' + formatInstantAge(report.dueSince, now)
            + '), reported ' + report.reportedAt + ' (' + formatInstantAge(report.reportedAt, now)
            + ') — one entry per job, reported once, not burst-executed.');
    }
    const refused = Array.isArray(timer.refusedJobs) ? timer.refusedJobs : [];
    for (const job of refused) {
        const reasons = Array.isArray(job.reasons) && job.reasons.length
            ? job.reasons.join('; ') : 'reason not recorded';
        lines.push('Not schedulable by timer: ' + job.jobId + ' — ' + reasons
            + '. It is never auto-run.');
    }
    lines.push('Ages are shown as ages only; no freshness verdict or threshold is applied here.');
    return lines;
}

/** Dead-letter line with template, scheduled age and recorded reason. */
export function deadLetterLine(run, now) {
    const attempts = Array.isArray(run?.attempts) ? run.attempts : [];
    const lastError = [...attempts].reverse()
        .find(attempt => typeof attempt?.error === 'string' && attempt.error.length > 0)?.error;
    const reason = lastError
        ?? (typeof run?.failureAlert?.message === 'string' && run.failureAlert.message.length > 0
            ? run.failureAlert.message : null)
        ?? (typeof run?.cancelReason === 'string' && run.cancelReason.length > 0
            ? run.cancelReason : null)
        ?? 'reason not recorded';
    return 'Dead-letter: ' + [run?.jobId ?? 'job not recorded',
        run?.workflowKind ?? 'template not recorded',
        'scheduled for ' + (run?.scheduledFor ?? 'instant not recorded')
            + ' (' + formatInstantAge(run?.scheduledFor, now) + ')',
        run?.status ?? 'status not recorded',
        'reason: ' + reason,
    ].join(' / ');
}

/**
 * Job line: due/overdue is schedule arithmetic with its age; a
 * missing next run is cannot-compute, never zero or "due now".
 */
export function automationJobLine(entry, now) {
    const definition = entry?.definition ?? {};
    const status = entry?.status ?? 'status not recorded';
    const nextRunAt = entry?.nextRunAt ?? null;
    let schedule;
    if (parseInstant(nextRunAt) === null) {
        schedule = 'next run cannot compute — missing nextRunAt';
    } else if (status === 'active' && parseInstant(nextRunAt) <= (typeof now === 'number' ? now : parseInstant(now))) {
        schedule = 'next run ' + nextRunAt + ' (due/overdue, '
            + formatInstantAge(nextRunAt, now) + ')';
    } else {
        schedule = 'next run ' + nextRunAt + ' (' + formatInstantAge(nextRunAt, now) + ')';
    }
    const last = parseInstant(entry?.lastScheduledFor) === null
        ? 'last scheduled instant not recorded'
        : 'last scheduled ' + entry.lastScheduledFor
            + ' (' + formatInstantAge(entry.lastScheduledFor, now) + ')';
    return [definition.jobId ?? 'job not recorded',
        definition.workflowKind ?? 'template not recorded', status, schedule, last].join(' / ');
}

/** Run line with scheduled age; no verdict is derived from the age. */
export function automationRunLine(run, now) {
    return [(run?.scheduledFor ?? 'instant not recorded')
        + ' (' + formatInstantAge(run?.scheduledFor, now) + ')',
        run?.trigger ?? 'trigger not recorded',
        run?.status ?? 'status not recorded'].join(' / ');
}
