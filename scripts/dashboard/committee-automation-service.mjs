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
 * Scheduling is explicit: `POST /api/v1/automation/tick` (the
 * route handler's tick) is the only driver. No uncontrolled timer
 * is started; an operator or external scheduler calls tick.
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
                }
                return { committeeHandler, automationHandler };
            })();
            readyPromise.catch(() => {});
        }
        return readyPromise;
    }

    return {
        committeeStorePath,
        automationStorePath,
        committeeConfigured: committeeStorePath !== null,
        automationConfigured: automationStorePath !== null,
        ready: async () => { await ready(); },
        handleCommittee: async (request) => {
            const { committeeHandler: handler } = await ready();
            if (!handler) return null;
            return handler(request);
        },
        handleAutomation: async (request) => {
            const { automationHandler: handler } = await ready();
            if (!handler) return null;
            return handler(request);
        },
    };
}
