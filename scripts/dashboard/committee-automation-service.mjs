import { dirname, isAbsolute, join } from 'node:path';
import process from 'node:process';

/**
 * Dashboard investment-committee + durable-automation service
 * (Mission R closure, slice B wiring).
 *
 * Mounts the pure route handlers from `@pfo/ai`
 * (`createInvestmentCommitteeRouteHandler`) and `@pfo/automation`
 * (`createAutomationRouteHandler`) behind the dashboard server's
 * existing loopback + operator-token gate. Both stores are
 * checksum-sealed JSON files beside the workspace database by
 * default (`investment-committee.json`, `durable-automation.json`),
 * overridable only by absolute `PFO_COMMITTEE_STORE_PATH` /
 * `PFO_AUTOMATION_STORE_PATH`. A corrupt/tampered store fails
 * startup (`ready()`) and is never silently reset.
 *
 * Committee runs execute through the same persistent workforce
 * runtime as slice A (one runtime task per role), so leases,
 * retries, cancellation and audit persist across restart. Briefs
 * are caller-supplied evidence; the decision always requires owner
 * approval and never executes trades.
 *
 * Automation observation providers read the actual saved workspace
 * payload where a real source exists:
 * - freshness: workspace save instant vs caller `maxAgeHours`;
 * - snapshot: workspace save instant, checksum never claimed
 *   verified (null), vs caller `maxAgeHours`;
 * - failed-import: latest (or `input.importId`) import session in
 *   `investmentLedgerImportSessions`; committed outcome reports
 *   mean succeeded, otherwise status is missing evidence;
 * - reconciliation-exceptions: latest `ledgerReconciliationHistory`
 *   finding count vs caller `maxExceptions` (oldest-exception age
 *   is not recorded, so it stays null and alerts when a caller
 *   `maxAgeHours` is set and exceptions are open);
 * - report: caller `sectionsRequired` (comma-separated payload
 *   collection names) checked for present non-empty collections.
 * Thresholds are never invented: a job whose input omits the
 * required threshold, and workflows with no real source here
 * (risk-monitor drift, backup-verification status), produce the
 * handlers' honest `evidence-missing` attention outcome.
 *
 * Scheduling (WP30-17B wiring, owner rulings §9.5 1A/2A): the
 * in-process timer ticks every exactly 3,600s while the server
 * runs, first tick at start + 1h with no start-up burst (missed
 * periods are reported once per job, never burst-executed), and
 * only the five allowlisted safe local templates may auto-run.
 * The snapshot template is prompt-only: no snapshot is captured
 * automatically. Pause/resume are owner controls persisted and
 * audited in the durable store, so a pause survives restart.
 * Manual `POST /api/v1/automation/tick` is retained through the
 * same serialisation guard. No host scheduler, no external
 * delivery; one server process per automation store
 * (cross-process tick safety is not claimed).
 */

export const COMMITTEE_AUTOMATION_BODY_LIMIT_BYTES = 256 * 1024;

export function resolveCommitteeStorePath(env = process.env, databasePath = null) {
    return resolveStorePath(env['PFO_COMMITTEE_STORE_PATH'], 'PFO_COMMITTEE_STORE_PATH', databasePath, 'investment-committee.json');
}

export function resolveAutomationStorePath(env = process.env, databasePath = null) {
    return resolveStorePath(env['PFO_AUTOMATION_STORE_PATH'], 'PFO_AUTOMATION_STORE_PATH', databasePath, 'durable-automation.json');
}

function resolveStorePath(configured, name, databasePath, fileName) {
    if (typeof configured === 'string' && configured.trim() !== '') {
        const path = configured.trim();
        if (!isAbsolute(path)) throw new Error(`${name} must be an absolute path.`);
        return path;
    }
    if (typeof databasePath === 'string' && databasePath.trim() !== '') {
        return join(dirname(databasePath), fileName);
    }
    return null;
}

function isPlainObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function positiveNumber(value) {
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

function nonNegativeInteger(value) {
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const RECURRENCE_MONTHS = { monthly: 1, quarterly: 3, 'half-yearly': 6, annual: 12 };

function isCalendarDate(value) {
    if (typeof value !== 'string' || !DATE_PATTERN.test(value)) return false;
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1
        && date.getUTCDate() === day;
}

function addMonthsClamped(dateText, months) {
    const [year, month, day] = dateText.split('-').map(Number);
    const total = (year * 12 + (month - 1)) + months;
    const targetYear = Math.floor(total / 12);
    const targetMonth = (total % 12) + 1;
    const lastDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
    const pad = (n) => String(n).padStart(2, '0');
    return `${targetYear}-${pad(targetMonth)}-${pad(Math.min(day, lastDay))}`;
}

function addDays(dateText, days) {
    const [year, month, day] = dateText.split('-').map(Number);
    return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/** IST (Asia/Kolkata) calendar date of an instant; null if invalid. */
export function istCalendarDate(instant) {
    const ms = typeof instant === 'string' ? Date.parse(instant) : NaN;
    if (!Number.isFinite(ms)) return null;
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(new Date(ms));
    const byType = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    return `${byType.year}-${byType.month}-${byType.day}`;
}

/**
 * Occurrences of a recorded date relevant to a lookahead: the most
 * recent occurrence before `windowFrom` (so an overdue item is
 * reported once, not once per elapsed period) plus every
 * occurrence inside [windowFrom, windowTo]. Recurrence only
 * repeats the owner-recorded date; nothing is inferred.
 */
function relevantOccurrences(firstDate, recurrence, endDate, windowFrom, windowTo) {
    const step = RECURRENCE_MONTHS[recurrence];
    if (!step) {
        return firstDate <= windowTo && (endDate === undefined || firstDate <= endDate)
            ? [firstDate] : [];
    }
    const [firstYear, firstMonth] = firstDate.split('-').map(Number);
    const [fromYear, fromMonth] = windowFrom.split('-').map(Number);
    const monthsBefore = (fromYear - firstYear) * 12 + (fromMonth - firstMonth);
    let index = Math.max(0, Math.floor(monthsBefore / step) - 1);
    const occurrences = [];
    let latestPast = null;
    for (let guard = 0; guard < 2400; guard += 1, index += 1) {
        const current = addMonthsClamped(firstDate, step * index);
        if (current > windowTo) break;
        if (endDate !== undefined && current > endDate) break;
        if (current < windowFrom) latestPast = current;
        else occurrences.push(current);
    }
    return latestPast === null ? occurrences : [latestPast, ...occurrences];
}

/**
 * Renewal-lookahead events derived read-only from the recorded
 * obligations register collections in the saved payload
 * (`familyObligations`, `insurancePolicies`). Returns null
 * (missing evidence) when neither collection is recorded or any
 * recorded entry is malformed — never a fabricated empty pass.
 * An explicitly recorded empty register is real evidence and
 * yields an empty event list.
 */
function renewalLookaheadObservation(payload, context) {
    const windowDays = context.input?.lookaheadWindowDays;
    if (!Number.isSafeInteger(windowDays) || windowDays < 1 || windowDays > 3660) return null;
    const asOfDate = istCalendarDate(context.asOf);
    if (asOfDate === null) return null;
    const obligations = payload.familyObligations;
    const policies = payload.insurancePolicies;
    if (obligations === undefined && policies === undefined) return null;
    if ((obligations !== undefined && !Array.isArray(obligations))
        || (policies !== undefined && !Array.isArray(policies))) return null;
    const windowTo = addDays(asOfDate, windowDays);
    const events = [];
    for (const obligation of obligations ?? []) {
        if (!isPlainObject(obligation) || typeof obligation.label !== 'string'
            || obligation.label.trim() === '' || !isCalendarDate(obligation.dueDate)
            || !(obligation.recurrence === 'none' || obligation.recurrence in RECURRENCE_MONTHS)
            || (obligation.endDate !== undefined && !isCalendarDate(obligation.endDate))) {
            return null;
        }
        for (const date of relevantOccurrences(
            obligation.dueDate, obligation.recurrence, obligation.endDate, asOfDate, windowTo)) {
            events.push({ date, label: obligation.label.trim(), kind: typeof obligation.kind === 'string' ? obligation.kind : 'obligation' });
        }
    }
    for (const policy of policies ?? []) {
        if (!isPlainObject(policy) || typeof policy.policyName !== 'string'
            || policy.policyName.trim() === '' || typeof policy.insurer !== 'string'
            || policy.insurer.trim() === '' || !isCalendarDate(policy.nextPremiumDate)
            || !['monthly', 'quarterly', 'half-yearly', 'annual', 'single'].includes(policy.premiumFrequency)
            || (policy.maturityDate !== undefined && !isCalendarDate(policy.maturityDate))
            || (policy.renewalDate !== undefined && !isCalendarDate(policy.renewalDate))) {
            return null;
        }
        if (policy.status !== 'active') continue;
        const recurrence = policy.premiumFrequency === 'single' ? 'none' : policy.premiumFrequency;
        for (const date of relevantOccurrences(
            policy.nextPremiumDate, recurrence, policy.maturityDate, asOfDate, windowTo)) {
            events.push({ date, label: `${policy.policyName.trim()} premium (${policy.insurer.trim()})`, kind: 'premium' });
        }
        for (const [field, kind] of [['maturityDate', 'maturity'], ['renewalDate', 'renewal']]) {
            const date = policy[field];
            if (date !== undefined && date <= windowTo) {
                events.push({ date, label: `${policy.policyName.trim()} ${kind} (${policy.insurer.trim()})`, kind });
            }
        }
    }
    if (events.length > 5000) return null;
    events.sort((a, b) => (a.date === b.date ? a.label.localeCompare(b.label) : (a.date < b.date ? -1 : 1)));
    return { asOfDate, windowDays, events };
}

/**
 * Observation providers over the saved workspace payload.
 * `payloadProvider()` returns `{ payload, updatedAt }` or null.
 * Exported for tests; every provider returns null (missing
 * evidence) rather than inventing a figure or threshold.
 */
export function createPayloadObservationProviders(payloadProvider) {
    const workspace = () => {
        const saved = payloadProvider();
        return saved && isPlainObject(saved.payload) ? saved : null;
    };
    return {
        freshness: (context) => {
            const maxAgeHours = positiveNumber(context.input?.maxAgeHours);
            if (maxAgeHours === null) return null;
            const saved = workspace();
            return {
                subject: typeof context.input?.subject === 'string' && context.input.subject.trim()
                    ? context.input.subject.trim() : 'workspace-payload',
                observedAt: typeof saved?.updatedAt === 'string' ? saved.updatedAt : null,
                maxAgeHours,
            };
        },
        snapshot: (context) => {
            const maxAgeHours = positiveNumber(context.input?.maxAgeHours);
            if (maxAgeHours === null) return null;
            const saved = workspace();
            return {
                snapshotAt: typeof saved?.updatedAt === 'string' ? saved.updatedAt : null,
                maxAgeHours,
                // No checksum verification is performed here; claiming
                // verified would be fabrication, so it stays null.
                checksumVerified: null,
            };
        },
        'failed-import': (context) => {
            const saved = workspace();
            const sessions = saved?.payload?.investmentLedgerImportSessions;
            if (!Array.isArray(sessions) || sessions.length === 0) return null;
            const wanted = typeof context.input?.importId === 'string' ? context.input.importId : null;
            const candidates = sessions.filter((s) => isPlainObject(s)
                && typeof s.sessionId === 'string' && (wanted === null || s.sessionId === wanted));
            if (candidates.length === 0) return null;
            const latest = [...candidates].sort((a, b) =>
                String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? ''))).at(-1);
            const committed = Array.isArray(latest.outcomeReports) && latest.outcomeReports.length > 0;
            return {
                importId: latest.sessionId,
                status: committed ? 'succeeded' : null,
                failedRowCount: null,
            };
        },
        'reconciliation-exceptions': (context) => {
            const maxExceptions = nonNegativeInteger(context.input?.maxExceptions);
            if (maxExceptions === null) return null;
            const saved = workspace();
            const history = saved?.payload?.ledgerReconciliationHistory;
            if (!Array.isArray(history) || history.length === 0) return null;
            const entries = history.filter((e) => isPlainObject(e)
                && Number.isSafeInteger(e.findingCount) && e.findingCount >= 0
                && typeof e.generatedAt === 'string');
            if (entries.length === 0) return null;
            const latest = [...entries].sort((a, b) => a.generatedAt.localeCompare(b.generatedAt)).at(-1);
            return {
                exceptionCount: latest.findingCount,
                maxExceptions,
                oldestExceptionAt: null,
                maxAgeHours: positiveNumber(context.input?.maxAgeHours),
            };
        },
        report: (context) => {
            const required = typeof context.input?.sectionsRequired === 'string'
                ? context.input.sectionsRequired.split(',').map((s) => s.trim()).filter(Boolean)
                : [];
            if (required.length === 0) return null;
            const saved = workspace();
            if (!saved) return null;
            return {
                periodLabel: typeof context.input?.periodLabel === 'string' && context.input.periodLabel.trim()
                    ? context.input.periodLabel.trim() : 'workspace-payload',
                sectionsPresent: required.filter((name) =>
                    Array.isArray(saved.payload[name]) && saved.payload[name].length > 0),
                sectionsRequired: required,
            };
        },
        // Renewal lookahead reads the recorded obligations
        // register (read-only) with the IST calendar date.
        'renewal-lookahead': (context) => {
            const saved = workspace();
            return saved ? renewalLookaheadObservation(saved.payload, context) : null;
        },
        // No real drift/leverage or backup-verification source is
        // wired into this server yet: honest missing evidence.
        'risk-monitor': () => null,
        'backup-verification': () => null,
    };
}

/**
 * Create the combined service. Either store path may be null, in
 * which case that half answers 503 in `serve.mjs` (never an
 * in-memory substitute presented as durable). Committee execution
 * additionally needs the workforce service (shared runtime).
 */
export function createCommitteeAutomationService({
    committeeStorePath = null,
    automationStorePath = null,
    workforceService = null,
    payloadProvider = () => null,
    now = () => new Date().toISOString(),
    loadAi = () => import('../../packages/ai/dist/index.js'),
    loadAutomation = () => import('../../packages/automation/dist/index.js'),
} = {}) {
    for (const [label, path] of [['committeeStorePath', committeeStorePath], ['automationStorePath', automationStorePath]]) {
        if (path !== null && (typeof path !== 'string' || !isAbsolute(path))) {
            throw new Error(`Committee/automation service requires an absolute ${label} or null.`);
        }
    }
    let readyPromise = null;
    let committeeHandler = null;
    let automationHandler = null;
    let automationTimer = null;
    let timerStartError = null;

    async function ready() {
        if (!readyPromise) {
            readyPromise = (async () => {
                if (committeeStorePath !== null) {
                    if (!workforceService || typeof workforceService.runtimeContext !== 'function') {
                        throw new Error('Investment committee requires the workforce runtime; it is not configured.');
                    }
                    const [{ ai, runtime }] = await Promise.all([workforceService.runtimeContext(), loadAi()]);
                    const recordStore = ai.createJsonFileCommitteeRecordStore(committeeStorePath);
                    // Load (and thereby verify) durable state before listening.
                    recordStore.load();
                    committeeHandler = ai.createInvestmentCommitteeRouteHandler({
                        runtime, recordStore, workerId: 'dashboard-operator', now,
                    });
                }
                if (automationStorePath !== null) {
                    const automationModule = await loadAutomation();
                    const store = automationModule.createJsonFileDurableAutomationStore(automationStorePath);
                    store.load();
                    const automation = automationModule.createDurableAutomation({
                        store,
                        handlers: automationModule.createBuiltinAutomationHandlers(
                            createPayloadObservationProviders(payloadProvider),
                        ),
                        now,
                        defaultActor: 'operator',
                    });
                    automationHandler = automationModule.createAutomationRouteHandler(automation);
                    // WP30-17B: the timer wraps the SAME durable
                    // automation instance the manual tick route
                    // uses, so timer and manual ticks serialise
                    // through one guard. Constructed here (a
                    // persisted pause is restored at construction);
                    // started by the host on listen, stopped on
                    // server close. First tick start + 1h (§9.5-1A).
                    automationTimer = automationModule.createAutomationTimer({
                        automation, now, actor: 'automation.timer',
                    });
                }
                return { committeeHandler, automationHandler };
            })();
            readyPromise.catch(() => {});
        }
        return readyPromise;
    }

    function timerBody() {
        return {
            timer: automationTimer ? automationTimer.status() : null,
            timerStartError,
            snapshotPromptOnly: true,
            hostScheduler: false,
            externalDelivery: false,
            oneServerPerDataDir: true,
        };
    }

    return {
        committeeStorePath,
        automationStorePath,
        committeeConfigured: committeeStorePath !== null,
        automationConfigured: automationStorePath !== null,
        ready: async () => { await ready(); },
        /**
         * Start the hourly timer (host listen). Idempotent; a
         * persisted owner pause is respected and schedules nothing
         * until resume. A start failure is recorded and returned,
         * never thrown into the host and never silently claimed
         * as running.
         */
        startAutomationTimer: async () => {
            if (automationStorePath === null) return null;
            try {
                await ready();
                const status = automationTimer.start();
                timerStartError = null;
                return status;
            } catch (error) {
                timerStartError = error instanceof Error ? error.message : String(error);
                return null;
            }
        },
        /** Stop on host shutdown; a persisted pause survives. */
        stopAutomationTimer: () => {
            try { automationTimer?.stop(); } catch { /* shutdown must not fail on timer stop */ }
        },
        /** Synchronous snapshot for the startup banner (post-ready). */
        timerStatusSnapshot: () => (automationTimer ? automationTimer.status() : null),
        handleCommittee: async (request) => {
            const { committeeHandler: handler } = await ready();
            if (!handler) return null;
            return handler(request);
        },
        handleAutomation: async (request) => {
            const { automationHandler: handler } = await ready();
            if (!handler) return null;
            // Timer status/pause/resume (WP30-17B). Exact keys:
            // pause/resume accept an empty body only; anything
            // else is refused, never ignored. Pause/resume are
            // persisted + audited by the timer/durable store.
            const path = String(request.path ?? '').split('?')[0];
            if (path === '/api/v1/automation/timer' && request.method === 'GET') {
                return { status: 200, body: timerBody() };
            }
            if ((path === '/api/v1/automation/timer/pause'
                || path === '/api/v1/automation/timer/resume') && request.method === 'POST') {
                const body = request.body;
                if (body !== undefined
                    && (!isPlainObject(body) || Object.keys(body).length > 0)) {
                    return { status: 400, body: { error: { code: 'invalid-definition', message: 'Timer pause/resume accept an empty JSON object only.' } } };
                }
                try {
                    if (path.endsWith('/pause')) automationTimer.pause();
                    else automationTimer.resume();
                } catch (error) {
                    const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
                    return {
                        status: code === 'invalid-state' ? 409 : 400,
                        body: { error: { code: code ?? 'invalid-state', message: error instanceof Error ? error.message : 'Timer state change refused.' } },
                    };
                }
                return { status: 200, body: timerBody() };
            }
            if (path === '/api/v1/automation/timer'
                || path.startsWith('/api/v1/automation/timer/')) {
                return { status: 405, body: { error: { code: 'method-not-allowed', message: 'Method not allowed.' } } };
            }
            return handler(request);
        },
    };
}
