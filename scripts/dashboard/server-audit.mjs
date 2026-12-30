/**
 * Append-only audit logging for security-relevant dashboard events.
 *
 * Events are one JSON object per line: `{ ts, event, requestId?,
 * ...detail }`. The audit trail answers "who did what, when" for
 * the events that change security or financial state — logins,
 * logouts, authorization failures, workspace saves, and backup /
 * restore operations — without recording the data itself.
 *
 * Privacy rules, pinned by tests:
 * - Never record tokens, session ids, request bodies, or financial
 *   payloads. Detail carries only identifiers an operator needs to
 *   trace an event (backup id, schema version, record counts).
 * - The sink is chosen by the operator, never by the application:
 *   when `PFO_AUDIT_LOG_PATH` is set, events append to that file
 *   (parent directory 0700, file 0600 on non-Windows platforms);
 *   otherwise events go through the structured server logger with
 *   `audit: true` so they stay visible in the server log.
 * - A failed audit write never fails the request it audits: the
 *   failure is reported once to the server logger and the request
 *   continues. Losing an audit line is bad; failing a legitimate
 *   save because the audit sink is full is worse.
 */

import { appendFileSync, mkdirSync, openSync, fstatSync, fchmodSync, closeSync } from 'node:fs';
import { dirname } from 'node:path';
import process from 'node:process';

export const AUDIT_EVENTS = Object.freeze({
    LOGIN_SUCCESS: 'auth.login.success',
    LOGIN_FAILURE: 'auth.login.failure',
    LOGOUT: 'auth.logout',
    UNAUTHORIZED: 'auth.unauthorized',
    WORKSPACE_SAVE: 'workspace.save',
    WORKSPACE_BACKUP: 'workspace.backup',
    // Mission 9, sequence 8: server restore (counts only).
    WORKSPACE_RESTORE: 'workspace.restore',
    LEDGER_TEMPLATE_CREATE: 'ledger.template.create',
    LEDGER_TEMPLATE_UPDATE: 'ledger.template.update',
    LEDGER_PENDING_REVIEW_CREATE: 'ledger.pending-review.create',
    LEDGER_PENDING_REVIEW_TRANSITION: 'ledger.pending-review.transition',
    LEDGER_PENDING_REVIEW_COMMIT: 'ledger.pending-review.commit',
    LEDGER_RECONCILIATION_HISTORY_APPEND: 'ledger.reconciliation-history.append',
    // Mission 9, C1: corporate-action evidence (K reviews the audit
    // surface; detail carries identifiers only, never payloads).
    LEDGER_CORPORATE_ACTION_CREATE: 'ledger.corporate-action.create',
    LEDGER_CORPORATE_ACTION_TRANSITION: 'ledger.corporate-action.transition',
    // Mission 9, sequence 2: import sessions (identifiers/counts only).
    LEDGER_IMPORT_SESSION_CREATE: 'ledger.import-session.create',
    LEDGER_IMPORT_SESSION_COMMIT: 'ledger.import-session.commit',
    LEDGER_IMPORT_SESSION_RESUME: 'ledger.import-session.resume',
    // Mission 9, sequence 3: reconciliation loop (identifiers/counts only).
    LEDGER_RECONCILIATION_RUN: 'ledger.reconciliation.run',
    LEDGER_CORRECTION_PROPOSAL_GENERATE: 'ledger.correction-proposal.generate',
    LEDGER_CORRECTION_PROPOSAL_TRANSITION: 'ledger.correction-proposal.transition',
    LEDGER_CORRECTION_PROPOSAL_APPLY: 'ledger.correction-proposal.apply',
    LEDGER_CORRECTION_PROPOSAL_IMPORT: 'ledger.correction-proposal.import',
    LEDGER_ACKNOWLEDGED_RECONCILIATION: 'ledger.acknowledged-reconciliation.record',
    // Mission 9, sequence 5: family wealth + account links
    // (identifiers/counts only, never payloads).
    FAMILY_WEALTH_SAVE: 'family-wealth.save',
    ACCOUNT_LINKS_SAVE: 'account-links.save',
    BACKTEST_BACKUP: 'backtest.backup',
    BACKTEST_RESTORE: 'backtest.restore',
    // Ruling 6A: Ollama proxy outcome/model only, never prompt text.
    OLLAMA_PROXY: 'ai.ollama-proxy',
    // Closure slice A: workforce outcome/identifiers only, never payloads or results.
    WORKFORCE: 'ai.workforce',
    // Closure slice B: committee/automation outcome/identifiers only.
    COMMITTEE: 'ai.investment-committee',
    AUTOMATION: 'automation.durable',
});

/**
 * Create an audit logger. `output` is the fallback structured-log
 * writer (a server logger); `filePath` selects the file sink;
 * `now` is injectable for tests.
 */
export function createAuditLogger({
    output = null,
    filePath = null,
    now = () => new Date().toISOString(),
} = {}) {
    let fileReady = false;
    if (typeof filePath === 'string' && filePath.trim() !== '') {
        try {
            mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 });
            // An empty append can succeed for a directory on Windows.
            // Verify the opened object before declaring the sink ready or
            // changing permissions. Use the descriptor for the mode change.
            const descriptor = openSync(filePath, 'a', 0o600);
            try {
                if (!fstatSync(descriptor).isFile()) throw new Error('Audit sink must be a regular file.');
                if (process.platform !== 'win32') fchmodSync(descriptor, 0o600);
                fileReady = true;
            } finally {
                closeSync(descriptor);
            }
        } catch {
            fileReady = false;
        }
    }

    function record(event, detail = {}, requestId = null) {
        // Never throws (see the module contract): callers record
        // after the audited operation commits — a restore, for
        // example — so a throwing audit sink would turn a committed
        // operation into a false failure response and invite a
        // retry against state that already changed.
        try {
            const line =
                JSON.stringify({
                    ...detail,
                    ts: now(),
                    event,
                    ...(requestId ? { requestId } : {}),
                }) + '\n';
            if (fileReady) {
                try {
                    appendFileSync(filePath, line);
                    return;
                } catch {
                    // Fall through to the logger: the event must not be
                    // silently dropped when the file sink fails.
                }
            }
            if (output && typeof output.info === 'function') {
                output.info('audit.event', {
                    ...detail,
                    audit: true,
                    event,
                    ...(requestId ? { requestId } : {}),
                });
            }
        } catch {
            // Losing the audit line is reported nowhere else by
            // design; failing the audited request would be worse.
        }
    }

    return { record, fileReady };
}

/** Default window over which repeat audit events coalesce. */
export const AUDIT_COALESCE_WINDOW_MS = 60 * 1000;

/**
 * Coalescing for high-volume, low-information audit events
 * (unauthorized API calls, no-session logouts): a local process
 * hammering the server must not be able to flood the append-only
 * audit sink one line per request. The first event for a key in a
 * window is recorded; repeats inside the window are suppressed and
 * counted, and the count rides on the next recorded event for that
 * key as `coalescedSuppressed` so the volume stays visible instead
 * of silently vanishing. `now` is injectable for tests. Keys are
 * caller-chosen and must never carry credentials or payloads.
 */
export function createAuditCoalescer({
    windowMs = AUDIT_COALESCE_WINDOW_MS,
    now = () => Date.now(),
} = {}) {
    const windows = new Map();
    return {
        /**
         * Decide one event: `{ record: true, suppressed }` when it
         * should be written (suppressed = repeats folded into it),
         * `{ record: false, suppressed }` when it folds into the
         * current window instead.
         */
        check(key) {
            const current = now();
            const entry = windows.get(key);
            if (!entry || current - entry.windowStart >= windowMs) {
                const suppressed = entry?.suppressed ?? 0;
                windows.set(key, { windowStart: current, suppressed: 0 });
                return { record: true, suppressed };
            }
            entry.suppressed += 1;
            return { record: false, suppressed: entry.suppressed };
        },
    };
}

/** Resolve the audit file sink from the environment. Empty means "log only". */
export function resolveAuditLogPath(env = process.env) {
    const value = env?.['PFO_AUDIT_LOG_PATH'];
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}
