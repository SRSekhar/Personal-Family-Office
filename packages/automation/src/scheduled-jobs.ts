import {
    AutomationError,
    requireCanonicalTimestamp,
    requireId,
    requirePositiveInteger,
} from './contracts.js';

/**
 * Scheduled-job contracts.
 *
 * A job binds a workflow to a schedule: either a fixed interval
 * anchored at an explicit instant, or a daily wall-clock time at an
 * explicit fixed UTC offset (minutes). The offset is part of the
 * contract — no timezone database is consulted and no local timezone
 * is assumed, so next-run computation is a pure function. This
 * module computes due/missed state only; actually firing a job is
 * the host scheduler's job (cron/systemd), and overlap/misfire
 * policies state what the host must do.
 */

export type JobSchedule =
    | {
          readonly kind: 'interval';
          readonly everyMinutes: number;
          /** Anchor instant; runs fall on anchor + k*everyMinutes. */
          readonly anchorAt: string;
      }
    | {
          readonly kind: 'daily-at';
          /** "HH:MM" 24-hour wall time at utcOffsetMinutes. */
          readonly timeOfDay: string;
          readonly utcOffsetMinutes: number;
      };

export interface ScheduledJob {
    readonly jobId: string;
    readonly workflowId: string;
    readonly schedule: JobSchedule;
    readonly enabled: boolean;
    /** What the host must do if the previous run is still running. */
    readonly overlapPolicy: 'skip' | 'fail';
    /** What the host must do when a scheduled instant was missed. */
    readonly misfirePolicy: 'run-once' | 'skip';
}

const TIME_OF_DAY = /^([01]\d|2[0-3]):([0-5]\d)$/;
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

export function defineScheduledJob(input: ScheduledJob): ScheduledJob {
    const jobId = requireId(input.jobId, 'jobId');
    const workflowId = requireId(input.workflowId, 'workflowId');
    const overlapPolicy: unknown = input.overlapPolicy;
    const misfirePolicy: unknown = input.misfirePolicy;
    if (overlapPolicy !== 'skip' && overlapPolicy !== 'fail') {
        throw new AutomationError('invalid-schedule', `Job ${jobId}: unknown overlapPolicy.`);
    }
    if (misfirePolicy !== 'run-once' && misfirePolicy !== 'skip') {
        throw new AutomationError('invalid-schedule', `Job ${jobId}: unknown misfirePolicy.`);
    }
    let schedule: JobSchedule;
    if (input.schedule.kind === 'interval') {
        schedule = Object.freeze({
            kind: 'interval' as const,
            everyMinutes: requirePositiveInteger(
                input.schedule.everyMinutes,
                'everyMinutes',
                60 * 24 * 366,
            ),
            anchorAt: requireCanonicalTimestamp(input.schedule.anchorAt, 'anchorAt'),
        });
    } else if ((input.schedule as { kind: unknown }).kind === 'daily-at') {
        if (!TIME_OF_DAY.test(input.schedule.timeOfDay)) {
            throw new AutomationError(
                'invalid-schedule',
                `Job ${jobId}: timeOfDay must be "HH:MM" (24-hour).`,
            );
        }
        const offset = input.schedule.utcOffsetMinutes;
        if (!Number.isInteger(offset) || offset < -720 || offset > 840) {
            throw new AutomationError(
                'invalid-schedule',
                `Job ${jobId}: utcOffsetMinutes must be an integer in [-720, 840].`,
            );
        }
        schedule = Object.freeze({
            kind: 'daily-at' as const,
            timeOfDay: input.schedule.timeOfDay,
            utcOffsetMinutes: offset,
        });
    } else {
        throw new AutomationError(
            'invalid-schedule',
            `Job ${jobId}: unknown schedule kind ${JSON.stringify(input.schedule)}.`,
        );
    }
    return Object.freeze({
        jobId,
        workflowId,
        schedule,
        enabled: (input.enabled as unknown) === true,
        overlapPolicy: input.overlapPolicy,
        misfirePolicy: input.misfirePolicy,
    });
}

/** First scheduled instant strictly after `after`. */
export function nextRunAfter(job: ScheduledJob, after: string): string {
    const defined = defineScheduledJob(job);
    const afterMs = Date.parse(requireCanonicalTimestamp(after, 'after'));
    const schedule = defined.schedule;
    if (schedule.kind === 'interval') {
        const anchorMs = Date.parse(schedule.anchorAt);
        const stepMs = schedule.everyMinutes * MINUTE_MS;
        const k = Math.max(0, Math.floor((afterMs - anchorMs) / stepMs) + 1);
        return new Date(anchorMs + k * stepMs).toISOString();
    }
    const match = TIME_OF_DAY.exec(schedule.timeOfDay) as RegExpExecArray;
    const localMinutes = Number(match[1]) * 60 + Number(match[2]);
    // UTC instant of today's wall time: shift into the fixed offset,
    // take that calendar day, then shift back.
    const shifted = new Date(afterMs + schedule.utcOffsetMinutes * MINUTE_MS);
    const dayStartUtcMs =
        Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) -
        schedule.utcOffsetMinutes * MINUTE_MS;
    let candidate = dayStartUtcMs + localMinutes * MINUTE_MS;
    if (candidate <= afterMs) {
        candidate += DAY_MS;
    }
    return new Date(candidate).toISOString();
}

export interface JobDueState {
    readonly jobId: string;
    readonly due: boolean;
    /** Most recent scheduled instant at or before asOf, if any has passed since lastRunAt. */
    readonly missedRunAt: string | null;
    readonly nextRunAt: string;
    /** Host action implied by the policies; 'none' when not due/disabled. */
    readonly action: 'run' | 'run-once-after-misfire' | 'skip-misfire' | 'none';
}

/**
 * Due state as of an explicit instant. `lastRunAt` is the last
 * scheduled instant the host actually fired (null = never). A job
 * is due when a scheduled instant falls in (lastRunAt, asOf].
 * Disabled jobs are never due. A lastRunAt in the future relative
 * to asOf is refused (clock/evidence inconsistency, fail closed).
 */
export function jobDueState(
    job: ScheduledJob,
    input: { readonly asOf: string; readonly lastRunAt: string | null },
): JobDueState {
    const defined = defineScheduledJob(job);
    const asOf = requireCanonicalTimestamp(input.asOf, 'asOf');
    const nextRunAt = nextRunAfter(defined, asOf);
    if (!defined.enabled) {
        return Object.freeze({
            jobId: defined.jobId,
            due: false,
            missedRunAt: null,
            nextRunAt,
            action: 'none' as const,
        });
    }
    let missedRunAt: string | null;
    if (input.lastRunAt === null) {
        // Never fired: due only if at least one instant is already past.
        // Interval jobs have a first instant (the anchor); daily jobs
        // always have a past instant.
        const firstInstant =
            defined.schedule.kind === 'interval' ? defined.schedule.anchorAt : null;
        missedRunAt =
            firstInstant !== null && firstInstant > asOf
                ? null
                : latestInstantAtOrBefore(defined, asOf);
    } else {
        const lastRunAt = requireCanonicalTimestamp(input.lastRunAt, 'lastRunAt');
        if (lastRunAt > asOf) {
            throw new AutomationError(
                'invalid-schedule',
                `Job ${defined.jobId}: lastRunAt ${lastRunAt} is after asOf ${asOf}.`,
            );
        }
        const candidate = nextRunAfter(defined, lastRunAt);
        missedRunAt = candidate <= asOf ? latestInstantAtOrBefore(defined, asOf) : null;
    }
    if (missedRunAt === null) {
        return Object.freeze({
            jobId: defined.jobId,
            due: false,
            missedRunAt: null,
            nextRunAt,
            action: 'none' as const,
        });
    }
    // Exactly-on-time (missed instant == asOf) is a normal run; an
    // instant strictly in the past is a misfire governed by policy.
    const action =
        missedRunAt === asOf
            ? ('run' as const)
            : defined.misfirePolicy === 'run-once'
              ? ('run-once-after-misfire' as const)
              : ('skip-misfire' as const);
    return Object.freeze({
        jobId: defined.jobId,
        due: action !== 'skip-misfire',
        missedRunAt,
        nextRunAt,
        action,
    });
}

function latestInstantAtOrBefore(job: ScheduledJob, asOf: string): string {
    // nextRunAfter is strictly-after, so step back one period from the
    // next run: for interval that is everyMinutes; for daily, one day.
    const next = Date.parse(nextRunAfter(job, asOf));
    const periodMs =
        job.schedule.kind === 'interval' ? job.schedule.everyMinutes * MINUTE_MS : DAY_MS;
    return new Date(next - periodMs).toISOString();
}

/** Due states for many jobs, sorted by jobId; duplicate ids refused. */
export function evaluateScheduledJobs(
    jobs: readonly ScheduledJob[],
    input: {
        readonly asOf: string;
        readonly lastRunAtByJobId: Readonly<Record<string, string | null>>;
    },
): readonly JobDueState[] {
    const seen = new Set<string>();
    const states: JobDueState[] = [];
    for (const job of [...jobs].sort((a, b) => a.jobId.localeCompare(b.jobId))) {
        if (seen.has(job.jobId)) {
            throw new AutomationError('invalid-schedule', `Duplicate jobId "${job.jobId}".`);
        }
        seen.add(job.jobId);
        states.push(
            jobDueState(job, {
                asOf: input.asOf,
                lastRunAt: input.lastRunAtByJobId[job.jobId] ?? null,
            }),
        );
    }
    return Object.freeze(states);
}
