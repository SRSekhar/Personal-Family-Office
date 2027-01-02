#!/usr/bin/env node

import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { realpathSync, existsSync } from 'node:fs';
import { readFile, readdir, realpath, stat } from 'node:fs/promises';
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL, URL, URLSearchParams } from 'node:url';
import process from 'node:process';
import { WORKSPACE_PAYLOAD_MAX_BYTES, WorkspaceConflictError, WorkspaceDatabase, WorkspaceValidationError, deriveFamilyWealthRecord, resolveDatabasePath, validateRestoreCandidate, validatedRestorePayload } from './workspace-database.mjs';
import {
    appendReconciliationHistoryEntry,
    commitPendingReviewItems,
    createCorporateAction,
    createLedgerTemplate,
    createPendingReviewItem,
    getCorporateActions,
    getLedgerCollections,
    previewCorporateActions,
    transitionCorporateAction,
    commitImportSession,
    createImportSession,
    getImportSession,
    getImportSessionOutcomeReports,
    listImportSessions,
    resumeImportSession,
    transitionPendingReviewItem,
    updateLedgerTemplate,
    applyCorrectionProposal,
    generateAmountDiscrepancyCorrectionProposal,
    generateCorrectionProposal,
    recordAcknowledgedKeepLedgerReconciliation,
    getAccountLinks,
    getReconciliationState,
    importCorrectionProposalLog,
    listCorrectionProposals,
    runStatementReconciliation,
    saveAccountLinks,
    transitionCorrectionProposal,
} from './ledger-persistence.mjs';
import { BACKTEST_RUN_BODY_LIMIT_BYTES, buildBacktestRunInput } from './backtesting-run.mjs';
import {
    OPERATOR_AUTH_STATUS_PATH,
    isOperatorAuthorized,
    operatorAuthStatus,
    parseOperatorAuthConfig,
    resolveOperatorAuthConfig,
    verifyOperatorToken,
} from './operator-auth.mjs';
import {
    OPERATOR_SESSION_LOGIN_PATH,
    OPERATOR_SESSION_LOGOUT_PATH,
    OPERATOR_SESSION_PATH,
    OPERATOR_SESSION_TTL_MS,
    buildOperatorSessionCookie,
    clearOperatorSessionCookie,
    clearOperatorSessionCookies,
    createLoginFailureThrottle,
    createOperatorSessionStore,
    hasDuplicateOperatorSessionCookie,
    isSessionAuthorized,
    operatorSessionCookieValues,
    parseOperatorSessionCookie,
} from './operator-session.mjs';
import {
    PAPER_PORTFOLIO_ACTION_BODY_LIMIT_BYTES,
    PAPER_PORTFOLIO_BODY_LIMIT_BYTES,
    buildPaperPortfolioConfiguration,
    createPaperPortfolioStore,
    validateConsolidatedExportFormat,
    validateConsolidatedFamilyRequest,
    restorePaperPortfolios,
    validatePaperAdvanceInput,
    validatePaperCancelInput,
    validatePaperControlInput,
    validatePaperOrderInput,
    validatePaperStrategySignalsInput,
} from './paper-portfolio.mjs';
import { createPaperPortfolioStateFile } from './paper-portfolio-persistence.mjs';
import {
    RESEARCH_BODY_LIMIT_BYTES,
    assessResearchProvenance,
    createResearchWatchlistStore,
    ingestResearchSourceDocuments,
} from './research-provenance.mjs';
import { explainResearchScreen } from './research-screening.mjs';
import { PRINT_REPORT_PACK_BODY_LIMIT_BYTES, composePrintReportPack } from './print-report-pack.mjs';
import { SCENARIO_COMPARE_BODY_LIMIT_BYTES, compareScenarios } from './scenario-compare.mjs';
import { GOAL_EARMARKING_BODY_LIMIT_BYTES, analyzeGoalEarmarkingRequest } from './goal-earmarking.mjs';
import { buildFamilyWealthProvenance } from './family-wealth-provenance.mjs';
import { REQUEST_ID_HEADER, createServerLogger, logRequest, newRequestId } from './server-log.mjs';
import { createGracefulShutdown } from './graceful-shutdown.mjs';
import { HEALTH_PATH, READINESS_PATH, buildHealthProbeStatus, buildHealthStatus, buildReadinessProbeStatus, buildReadinessStatus, verifyDatabaseStartup } from './server-health.mjs';
import { createRequestMetrics } from './server-metrics.mjs';
import {
    MONITORING_PATH,
    buildMonitoringStatus,
    readStatusFile,
    summarizeBackupVerificationStatus,
    summarizeRollbackDrillStatus,
} from './server-monitoring.mjs';
import { INTEGRATIONS_STATUS_PATH, buildIntegrationsStatus } from './server-integrations.mjs';
import { AUDIT_EVENTS, createAuditCoalescer, createAuditLogger, resolveAuditLogPath } from './server-audit.mjs';
import {
    OLLAMA_PROXY_BODY_LIMIT_BYTES,
    OLLAMA_PROXY_PATH,
    OllamaProxyError,
    parseOllamaProxyConfig,
    runOllamaProxy,
} from './ollama-proxy.mjs';
import {
    WORKFORCE_BODY_LIMIT_BYTES,
    createWorkforceService,
    parseAuditLimit,
    parseMaxAgeDays,
    parseTaskStateFilter,
    resolveWorkforceStorePath,
} from './workforce-service.mjs';
import { SideStoreBackupError, createSideStoreBackup, listSideStoreBackups } from './side-store-backup.mjs';
import {
    COMMITTEE_AUTOMATION_BODY_LIMIT_BYTES,
    createCommitteeAutomationService,
    resolveAutomationStorePath,
    resolveCommitteeStorePath,
} from './committee-automation-service.mjs';

const dashboardRoot = realpathSync(new URL('../../apps/dashboard/', import.meta.url));

// Browser modules copied from built package output by
// `scripts/dashboard/prepare-calculators.mjs`. They are generated, not
// committed: a preview server started before `pnpm build` and the
// preparation step serves 404 for exactly these paths. The server names the
// missing files on startup and in the 404 body instead of failing silently.
// Every file `prepare-calculators.mjs` generates must be listed
// here (a serve.test.mjs completeness pin cross-checks the two):
// an unlisted module 404s silently, and a statically imported one
// (ConsolidatedPerformance, via consolidated-performance.js) used
// to take the whole app.js module graph down with it.
export const EXPECTED_RUNTIME_MODULES = {
    'calculators-runtime': ['CompoundGrowth.js', 'Cagr.js', 'FireReadiness.js', 'FireScenarioComparison.js', 'RequiredFireContribution.js', 'FireSimulator.js', 'FireWithdrawalSimulation.js', 'GoalProgress.js', 'FinancialPlanning.js', 'ProgressiveTaxMath.js', 'LoanAmortizationMath.js', 'Xirr.js', 'InvestmentPerformanceMath.js', 'InvestmentDrawdownMath.js', 'CoverageGap.js'],
    'analytics-runtime': ['RiskAnalysis.js', 'DiversificationAnalysis.js', 'FinancialRatios.js', 'PortfolioRiskSummary.js', 'PortfolioOverlapAnalysis.js', 'PortfolioSnapshot.js', 'FamilyWealthAnalysis.js', 'InvestmentPerformanceAnalysis.js', 'InvestmentLedgerAnalysis.js', 'ConsolidatedPerformance.js', 'TaxLotAnalysis.js', 'PlanningAnalysis.js'],
    'reports-runtime': ['FireScenarioReport.js', 'PortfolioSnapshotReport.js', 'FinancialPlanningReport.js', 'MonthlyFamilyOfficeReport.js', 'FamilyWealthReport.js', 'ContextPackBridge.js'],
    'models-runtime': ['index.js', 'common/FigureProvenance.js', 'common/Currency.js', 'common/Money.js', 'common/NamedEntity.js', 'family-wealth/InvestmentTaxonomy.js', 'family-wealth/FamilyMember.js', 'family-wealth/FamilyInstitution.js', 'family-wealth/FamilyAccount.js', 'family-wealth/ManualAssetHolding.js', 'family-wealth/OwnershipBasis.js', 'investments/InvestmentType.js', 'investments/InvestmentTransactionType.js', 'investments/InvestmentAccountType.js', 'investments/InvestmentTransaction.js', 'investments/CorporateActionCollection.js'],
    'core-runtime': ['index.js', 'domain/ValueObject.js', 'domain/Entity.js', 'domain/Identifier.js', 'guard/Guard.js', 'result/Result.js', 'errors/DomainError.js']
};

export function findMissingRuntimeModules(rootDirectory = dashboardRoot) {
    const missing = [];
    for (const [directory, names] of Object.entries(EXPECTED_RUNTIME_MODULES)) {
        for (const name of names) {
            if (!existsSync(join(resolve(rootDirectory), directory, name))) {
                missing.push(`${directory}/${name}`);
            }
        }
    }
    return missing;
}

function isGeneratedRuntimePath(relativePath) {
    const [directory] = relativePath.split(/[/\\]+/);
    return Object.hasOwn(EXPECTED_RUNTIME_MODULES, directory);
}

const contentTypes = new Map([
    ['.html', 'text/html; charset=utf-8'],
    ['.css', 'text/css; charset=utf-8'],
    ['.js', 'text/javascript; charset=utf-8'],
    ['.json', 'application/json; charset=utf-8'],
    ['.svg', 'image/svg+xml']
]);

// SHA-256 (base64) of the constant <style> blocks in the three
// standalone reports that render inside a CSP-governed context.
// Exported so the hash-pinning test can recompute them from the
// rendered output; see the securityHeaders comment below.
export const DASHBOARD_STYLE_HASHES = Object.freeze({
    investmentDrawdownReport: '+2olsgnCPaUO68zUp7h35NnCQTDO7XVSRFTjM7iht4A=',
    investmentPeriodComparison: 'pCzkYzlXaW/+nGTheWk60mnYAXJXHS0s9qjPIpAO1no=',
    financialReport: 'PFrbCxHdCWlGyyyotGW6z/QiMylttqypLhVis1pO65A=',
});

export const CONTENT_SECURITY_POLICY =
    "default-src 'self'; "
    + "script-src 'self' 'sha256-CVgZw6EK9/ZpRgQJlBP5qK0YKcYRn9Oo17GAyLVDIWo='; "
    + `style-src 'self' 'sha256-${DASHBOARD_STYLE_HASHES.investmentDrawdownReport}' `
    + `'sha256-${DASHBOARD_STYLE_HASHES.investmentPeriodComparison}' `
    + `'sha256-${DASHBOARD_STYLE_HASHES.financialReport}'; `
    + "img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";

const securityHeaders = {
    'Cache-Control': 'no-store',
    // The static import map in index.html is inline. Authorize only its exact
    // SHA-256 content rather than weakening script-src with unsafe-inline.
    // style-src carries no 'unsafe-inline' either: inline style attributes
    // were removed from the live page (see index.html and the allocation
    // bar in apps/dashboard/app.js, which styles through the CSSOM). The
    // three hashes above authorize the constant <style> blocks of the
    // standalone reports that render inside a CSP-governed context: the
    // two srcdoc previews (investment drawdown report, investment period
    // comparison) and the print window (financial report). srcdoc and
    // about:blank windows inherit this page's CSP, so without the hashes
    // those previews would render unstyled. Every other standalone report
    // is a download (Blob or attachment) and opens from disk with no
    // server CSP. The blocks are constant strings in their builders; the
    // hash-pinning test in server-security.test.mjs recomputes them from
    // the rendered output, so editing the CSS fails loudly instead of
    // silently un-styling a preview.
    'Content-Security-Policy': CONTENT_SECURITY_POLICY,
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    // The dashboard needs no device APIs; deny them outright, and keep
    // responses/opener relationships same-origin (defense in depth
    // alongside frame-ancestors and the loopback binding).
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Cross-Origin-Opener-Policy': 'same-origin'
};

export function parsePort(value = process.env['PFO_DASHBOARD_PORT']) {
    if (value === undefined || value.trim() === '') {
        return 4173;
    }

    const port = Number(value);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error('PFO_DASHBOARD_PORT must be an integer between 1 and 65535.');
    }

    return port;
}

function sendJson(response, status, value, extraHeaders = {}) {
    const body = JSON.stringify(value);
    response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), ...extraHeaders });
    response.end(body);
}

/**
 * Send a consolidated family holdings export document (standalone
 * script-free HTML or spreadsheet-safe CSV, rendered by the library
 * from the validated report). The filename carries the family as-of
 * date; the document itself states it is private.
 */
async function sendConsolidatedExport(response, report, format) {
    const backtesting = await import('../../packages/backtesting/dist/index.js');
    const document = format === 'html'
        ? backtesting.renderConsolidatedHoldingsHtml(report)
        : backtesting.renderConsolidatedHoldingsCsv(report);
    const extension = format === 'html' ? 'html' : 'csv';
    const contentType = format === 'html' ? 'text/html; charset=utf-8' : 'text/csv; charset=utf-8';
    response.writeHead(200, {
        'Content-Type': contentType,
        'Content-Length': Buffer.byteLength(document),
        'Content-Disposition': `attachment; filename="pfo-consolidated-holdings-${report.asOf.slice(0, 10)}.${extension}"`,
    });
    response.end(document);
}

function isLoopbackHostname(hostname) {
    const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
    return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

function isSafeLocalApiRequest(request) {
    const hostHeader = request.headers.host;
    if (typeof hostHeader !== 'string') return false;
    let host;
    try { host = new URL('http://' + hostHeader); } catch { return false; }
    if (!isLoopbackHostname(host.hostname)) return false;
    const origin = request.headers.origin;
    if (origin !== undefined) {
        try {
            const parsedOrigin = new URL(origin);
            if (!['http:', 'https:'].includes(parsedOrigin.protocol)
                || !isLoopbackHostname(parsedOrigin.hostname)
                || parsedOrigin.host !== host.host) return false;
        } catch { return false; }
    }
    // Mission 9, K: sec-fetch-site is the only CSRF signal for browser
    // callers, and it is absent for non-browser API clients (curl,
    // scripts), which must keep working — absence alone is not a
    // rejection. A cross-site value is rejected for every method. For
    // state-changing methods a present value must be exactly
    // 'same-origin': the dashboard itself is always same-origin, a
    // same-site value names a different loopback origin (another local
    // app), and a browser cannot send a POST without an Origin header,
    // so a mutating request with no Origin and no sec-fetch-site is a
    // non-browser caller governed by the loopback binding plus the
    // operator gate instead. An unknown value fails closed for
    // mutations. GET/HEAD keep the previous rule: safe methods are
    // not a CSRF vector, and the Origin check above still applies
    // whenever an Origin is present.
    const fetchSite = request.headers['sec-fetch-site'];
    if (fetchSite === 'cross-site') return false;
    const method = typeof request.method === 'string' ? request.method.toUpperCase() : 'GET';
    if (method !== 'GET' && method !== 'HEAD' && fetchSite !== undefined && fetchSite !== 'same-origin') return false;
    return true;
}

// Exact JSON media type, optionally with parameters (charset etc.).
// A prefix check would also accept lookalikes such as
// `application/jsonx`; those are not JSON requests and fail closed.
function hasJsonContentType(request) {
    return /^application\/json(?:\s*;.*)?$/iu.test(String(request.headers['content-type'] || '').trim());
}

// Ruling 8A: only workspace-scale endpoints get the raised cap
// (payload cap + a small JSON envelope allowance); every other
// endpoint keeps the 10 MiB default body bound.
const WORKSPACE_BODY_LIMIT_BYTES = WORKSPACE_PAYLOAD_MAX_BYTES + 64 * 1024;
// A COMMIT error alone cannot prove rollback. Clients must refresh the
// snapshot and its concurrency token before deciding whether to retry.
const WORKSPACE_SAVE_UNCONFIRMED = 'The workspace save could not be confirmed. Reload the workspace and check the latest records before retrying.';
// Ledger import preview/resume carry the file itself: text formats
// are capped at 10 MiB by the import gate, and a statement workbook
// (.xlsx) travels as canonical base64, which inflates a 10 MiB file
// by 4/3. These two endpoints get exactly that envelope; every
// other endpoint keeps the 10 MiB default.
const LEDGER_IMPORT_BODY_LIMIT_BYTES = Math.ceil((10 * 1024 * 1024) * 4 / 3) + 1024 * 1024;
async function readJsonRequest(request, limit = 10 * 1024 * 1024) {
    const chunks = [];
    let length = 0;
    for await (const chunk of request) {
        length += chunk.length;
        if (length > limit) {
            const error = new Error(`Request body exceeds the ${limit % (1024*1024) === 0 ? limit/(1024*1024) : (limit/(1024*1024)).toFixed(2)} MiB limit. Nothing was written.`);
            error.statusCode = 413;
            throw error;
        }
        chunks.push(chunk);
    }
    try {
        return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
        const error = new Error('Request body must contain valid JSON.');
        error.statusCode = 400;
        throw error;
    }
}

const BACKTEST_IMPORT_BODY_LIMIT = Math.ceil((64 * 1024 * 1024) * 4 / 3) + 1024 * 1024;
function decodeCanonicalBase64(value) {
    // Canonicality is proven by decode/re-encode round-trip, not by a
    // regular expression: the previous grouped-quantifier pattern ran
    // over up to ~85M attacker-controlled characters (super-linear
    // backtracking risk) and still could not reject non-canonical
    // trailing bits. Buffer's decoder is lenient (it skips invalid
    // characters and tolerates missing padding), so any deviation —
    // whitespace, URL-safe alphabet, wrong padding, non-zero trailing
    // bits — makes the re-encoding differ from the input and fails
    // closed. The length cap and multiple-of-4 check run first, so
    // the decode allocation is bounded by the 64 MiB limit.
    if (typeof value !== 'string' || value.length === 0 || value.length % 4 !== 0
        || value.length > Math.ceil((64 * 1024 * 1024) * 4 / 3)) throw new Error('CSV must be canonical base64 and at most 64 MiB.');
    const bytes = Buffer.from(value, 'base64');
    if (!bytes.byteLength || bytes.byteLength > 64 * 1024 * 1024 || bytes.toString('base64') !== value) throw new Error('CSV upload is empty, oversized, or not canonical base64.');
    return bytes;
}
const BACKTEST_BACKUP_ID = /^backup-[0-9]{13}-[0-9a-f-]{36}$/u;
// Managed-backup manifest versions the server lists as restore candidates.
// This must stay in step with the library's supported range in
// packages/backtesting/src/storage.ts (BACKUP_FORMAT_VERSION_MIN ..
// BACKUP_FORMAT_VERSION, currently 1..4): the library writes the current
// version and the server must accept every version the library can restore.
// Listing used to require formatVersion === 1, so server-created backups
// (v2, then v3) were created successfully but never listed or restorable.
const BACKTEST_BACKUP_FORMAT = 'PFO-BACKTEST-BACKUP';
const BACKTEST_BACKUP_FORMAT_VERSION_MIN = 1;
const BACKTEST_BACKUP_FORMAT_VERSION_CURRENT = 4;
async function listManagedBackups(directory) {
    if (!directory) return [];
    let entries;
    try { entries = await readdir(directory, { withFileTypes: true }); }
    catch (error) { if (error?.code === 'ENOENT') return []; throw error; }
    const backups = [];
    for (const entry of entries) {
        if (!entry.isDirectory() || !BACKTEST_BACKUP_ID.test(entry.name)) continue;
        try {
            const manifestPath = join(directory, entry.name, 'manifest.json');
            const details = await stat(manifestPath);
            if (!details.isFile() || details.size > 16 * 1024 * 1024) continue;
            const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
            if (manifest.format !== BACKTEST_BACKUP_FORMAT || !Number.isInteger(manifest.formatVersion) || manifest.formatVersion < BACKTEST_BACKUP_FORMAT_VERSION_MIN || manifest.formatVersion > BACKTEST_BACKUP_FORMAT_VERSION_CURRENT || typeof manifest.createdAt !== 'string' || !Array.isArray(manifest.datasetVersions) || !Array.isArray(manifest.artifacts)) continue;
            backups.push({ id: entry.name, createdAt: manifest.createdAt, datasetVersions: manifest.datasetVersions.length, artifacts: manifest.artifacts.length });
        } catch { /* Incomplete or malformed bundles are not offered as restore candidates. */ }
    }
    return backups.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/**
 * Backup-creation quota (audit fix B): the database-backup and
 * backtest-backup endpoints each write a new file/bundle per call,
 * so an authenticated (or gate-off local) caller looping them fills
 * the disk. One shared quota across both endpoints — alternating
 * endpoints must not double the budget — bounds creations to
 * `maxCreations` per rolling `windowMs`; over-quota calls answer
 * 429 with `Retry-After` and create nothing. A slot is reserved
 * before creation (concurrent bursts count) and released when
 * creation fails, so a refused backup (e.g. no workspace yet) does
 * not consume quota. The restore pre-backup is deliberately exempt:
 * it is operator-confirmed, replaces the workspace, and blocking a
 * restore to save disk would trade data safety for space; stale
 * restores create no backup at all (concurrency is checked first).
 */
export const BACKUP_CREATION_MAX_PER_WINDOW = 10;
export const BACKUP_CREATION_WINDOW_MS = 60 * 60 * 1000;
export function createBackupCreationQuota({
    maxCreations = BACKUP_CREATION_MAX_PER_WINDOW,
    windowMs = BACKUP_CREATION_WINDOW_MS,
    now = () => Date.now(),
} = {}) {
    if (!Number.isInteger(maxCreations) || maxCreations < 1
        || !Number.isFinite(windowMs) || windowMs < 1) {
        throw new Error('Backup creation quota requires a positive maxCreations and windowMs.');
    }
    let creations = [];
    let inFlight = 0;
    return {
        tryAcquire() {
            const cutoff = now() - windowMs;
            creations = creations.filter((at) => at > cutoff);
            if (creations.length + inFlight >= maxCreations) {
                return {
                    allowed: false,
                    retryAfterSeconds: creations.length
                        ? Math.max(1, Math.ceil((creations[0] + windowMs - now()) / 1000))
                        : 1,
                };
            }
            inFlight += 1;
            let settled = false;
            const settle = (commit) => {
                if (settled) return;
                settled = true;
                inFlight -= 1;
                if (commit) creations.push(now());
            };
            return { allowed: true, commit: () => settle(true), rollback: () => settle(false) };
        },
    };
}

/**
 * Static exclusions (test files/fixtures, dotfiles) are matched
 * case-insensitively on the resolved real path, not just the
 * requested name: a symlink `innocent.js -> tests/fixture.test.js`,
 * a symlinked directory into `tests/`, or a `TESTS/`/`Fixture.TEST.JS`
 * spelling on a case-insensitive filesystem must not smuggle an
 * excluded file past the check.
 */
function isExcludedStaticRelativePath(relativePath) {
    if (!relativePath) return false;
    const segments = relativePath.split(/[/\\]+/).filter(Boolean);
    return segments.some((segment) => {
        const lower = segment.toLowerCase();
        return lower === 'tests' || lower.startsWith('.');
    }) || relativePath.toLowerCase().endsWith('.test.js');
}

export function createDashboardServer(rootDirectory = dashboardRoot, options = {}) {
    // Match fs.promises.realpath below. On Windows the non-native
    // sync resolver can retain an 8.3 alias that the file lookup expands.
    const root = realpathSync.native(resolve(rootDirectory));
    const serverStartedAt = Date.now();
    const database = options.databasePath ? new WorkspaceDatabase(options.databasePath) : null;
    // Structured request logging (JSON lines) and audit events. Both
    // default to the process stdout logger; tests inject captures.
    // Bodies, headers, tokens and financial payloads are never logged.
    const logger = options.logger ?? createServerLogger();
    const requestMetrics = createRequestMetrics();
    const rawAudit = options.auditLogger ?? createAuditLogger({
        output: logger,
        filePath: options.auditLogPath ?? resolveAuditLogPath(),
    });
    // Audit coalescing (audit fix B): unauthorized calls and
    // no-session logouts record at most once per window (repeats are
    // counted into the next recorded line), so a local process
    // cannot flood the append-only sink. Callers pass
    // `{ coalesceKey }` for those events and `{ force: true }` for
    // the throttle-trip line, which must never fold away. Every
    // other event records exactly as before.
    const auditCoalescer = createAuditCoalescer(options.auditCoalesce ?? {});
    const audit = {
        record(event, detail = {}, requestId = null, { coalesceKey = null, force = false } = {}) {
            if (coalesceKey && !force) {
                const decision = auditCoalescer.check(coalesceKey);
                if (!decision.record) return;
                if (decision.suppressed > 0) {
                    detail = { ...detail, coalescedSuppressed: decision.suppressed };
                }
            }
            rawAudit.record(event, detail, requestId);
        },
    };
    // Keep the production audit sink's no-throw contract even when a custom
    // sink fails after a workspace or ledger save has already committed.
    function recordWorkspaceCommit(event, detail, requestId) {
        try { audit.record(event, detail, requestId); }
        catch { /* The save receipt remains authoritative. */ }
    }
    const backupQuota = createBackupCreationQuota(options.backupQuota ?? {});
    // Startup check: a database that fails its integrity check must
    // fail closed before the server listens, with a recovery pointer,
    // instead of serving reads from a damaged workspace. The
    // constructor already runs the v4..v14 migrations; this verifies
    // the resulting file, it does not re-run them.
    if (database) {
        try { verifyDatabaseStartup(database, logger); }
        catch (error) { database.close(); throw error; }
    }
    // Optional operator-token gate (disabled by default). Resolving the
    // config throws fail-closed when enabled without a usable token, so
    // a misconfigured server never starts unprotected.
    const operatorAuth = options.operatorAuth === undefined
        ? parseOperatorAuthConfig()
        : resolveOperatorAuthConfig(options.operatorAuth);
    // Browser sessions for the operator-token gate (D-2): in-memory
    // only, one store per server instance. `operatorSessionTtlMs` is a
    // test hook; production servers use the 30-minute default.
    const operatorSessionTtlMs = options.operatorSessionTtlMs ?? OPERATOR_SESSION_TTL_MS;
    const operatorSessions = createOperatorSessionStore({ ttlMs: operatorSessionTtlMs });
    // One shared auth-failure budget for login and presented-but-
    // invalid bearer credentials (see operator-session.mjs).
    // `loginThrottle` remains accepted as the option name.
    const authFailureThrottle = createLoginFailureThrottle(
        options.authFailureThrottle ?? options.loginThrottle ?? {},
    );
    let backtestWorkspace = options.backtestWorkspace ?? null;
    const backtestBackupDirectory = options.backtestBackupDirectory ?? null;
    const runBacktest = options.runBacktest ?? null;
    // Operator integration status (Mission 8, Agent F). An object is
    // validated once at startup and served as-is; a function is called
    // per request so a live status can be assembled from real checks.
    // When nothing is injected, every integration reports
    // `not-configured`: the endpoint never claims a live connection
    // and never calls a provider itself.
    const integrationsStatusOption = options.integrationsStatus ?? null;
    if (integrationsStatusOption !== null && typeof integrationsStatusOption !== 'function') {
        buildIntegrationsStatus(integrationsStatusOption);
    }
    // Local monitoring status files (backup verification + rollback
    // drill). Optional: unset means the monitoring endpoint reports
    // those checks as unknown with an alert, never as healthy.
    const backupVerificationStatusFile = options.backupVerificationStatusFile
        ?? process.env['PFO_BACKUP_VERIFICATION_STATUS_PATH'] ?? null;
    const rollbackDrillStatusFile = options.rollbackDrillStatusFile
        ?? process.env['PFO_ROLLBACK_DRILL_STATUS_PATH'] ?? null;
    const monitoringThresholds = options.monitoringThresholds ?? {};
    // Server-side Ollama proxy (ruling 6A): disabled unless the
    // operator explicitly activates it in the server environment.
    // Invalid configuration throws here, before listening.
    const ollamaProxy = parseOllamaProxyConfig(options.ollamaProxy);
    // Immutable run history: stores completed runs (configuration,
    // result and dataset provenance) in the dedicated run catalog.
    // There is no delete, prune or expiry operation. When no run
    // workspace is configured, POST /runs still returns the result
    // without persisting it and the history routes answer 503.
    const runWorkspace = options.runWorkspace ?? null;
    const paperPortfolioStore = options.paperPortfolioStore
        ?? (backtestWorkspace
            ? createPaperPortfolioStore(
                async (configuration) =>
                    (await import('../../packages/backtesting/dist/index.js')).createPaperPortfolio(configuration),
                options.paperPortfolioStateFile
                    ? { persist: (state) => options.paperPortfolioStateFile.persist(state) }
                    : {},
            )
            : null);
    // Research thesis/watchlist store (advisory only). Configured
    // explicitly or by startDashboardServer with a state file;
    // absent means the research routes answer 503, never a
    // silently in-memory substitute presented as durable.
    const researchWatchlistStore = options.researchWatchlistStore ?? null;
    const createBacktestBackup = options.createBacktestBackup ?? ((destination) => backtestWorkspace.createBackup(destination));
    const restoreBacktestBackup = options.restoreBacktestBackup ?? null;
    // Persistent AI workforce runtime + financial context (closure
    // slice A). Enabled only when a service or an explicit store path
    // is injected (startDashboardServer always injects one, beside
    // the workspace database); otherwise the workforce routes answer
    // 503 like unconfigured backtesting storage. The context is
    // rebuilt per request from the actual saved workspace payload;
    // the payload provider is the SQLite workspace, never browser
    // input. Deterministic local handlers only: no paid provider is
    // called and paid/trade execution stays owner-gated off inside
    // the service.
    const workforceService = options.workforceService
        ?? (options.workforceStorePath
            ? createWorkforceService({
                storePath: options.workforceStorePath,
                payloadProvider: options.workforcePayloadProvider
                    ?? (() => (database ? database.getWorkspace() : null)),
                ...(options.workforceNow ? { now: options.workforceNow } : {}),
            })
            : null);
    // Investment committee + durable automation (closure slice B).
    // Enabled only when a service or explicit store paths are
    // injected (startDashboardServer always injects both, beside
    // the workspace database); otherwise those routes answer 503.
    // Committee runs share the workforce runtime above; automation
    // observations come from the saved workspace payload where a
    // real source exists, else honest evidence-missing. WP30-17B:
    // the hourly allowlist timer starts on listen (first tick
    // start + 1h, §9.5-1A; snapshot prompt-only, §9.5-2A) and
    // stops on server close; manual tick is retained.
    const committeeAutomationService = options.committeeAutomationService
        ?? ((options.committeeStorePath || options.automationStorePath)
            ? createCommitteeAutomationService({
                committeeStorePath: options.committeeStorePath ?? null,
                automationStorePath: options.automationStorePath ?? null,
                workforceService,
                payloadProvider: options.workforcePayloadProvider
                    ?? (() => (database ? database.getWorkspace() : null)),
                ...(options.workforceNow ? { now: options.workforceNow } : {}),
            })
            : null);
    // The five server side stores (A01-C06-03) and their backup
    // bundles. Paths come from the same options that configure the
    // stores themselves; a store with no configured path is
    // recorded as not-configured in the bundle manifest, never
    // silently omitted. Bundles live beside the online SQLite
    // backups. Restore is offline-only (scripts/ops/
    // side-store-backup.mjs): in-memory paper/watchlist caches
    // would overwrite files restored under a running server.
    const sideStorePaths = options.sideStorePaths ?? {
        workforceRuntime: options.workforceStorePath ?? null,
        paperPortfolios: options.paperPortfolioStorePath ?? options.paperPortfolioStateFile?.filePath ?? null,
        investmentCommittee: options.committeeStorePath ?? null,
        durableAutomation: options.automationStorePath ?? null,
        researchWatchlist: options.researchWatchlistStorePath ?? null,
    };
    const sideStoreBackupDirectory = options.databasePath ? `${options.databasePath}.backups` : null;
    const handleRequest = async (request, response, requestId) => {
        for (const [name, value] of Object.entries(securityHeaders)) {
            response.setHeader(name, value);
        }

        let pathname;
        try {
            pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://127.0.0.1').pathname);
        } catch {
            response.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
            response.end(request.method === 'HEAD' ? undefined : 'Bad request\n');
            return;
        }

        // The auth-status endpoint is intentionally ungated by the token:
        // it reveals only whether the gate is on, so the dashboard UI can
        // say so. It is still loopback-only like every other API route.
        // Every other /api/v1/ route requires the operator token when the
        // gate is enabled; the token check runs before any data route so
        // an unauthenticated caller learns nothing about the workspace.
        if (pathname === OPERATOR_AUTH_STATUS_PATH) {
            if (request.method !== 'GET') {
                sendJson(response, 405, { error: 'Method not allowed.' });
                return;
            }
            if (!isSafeLocalApiRequest(request)) {
                sendJson(response, 403, { error: 'Auth status accepts requests only from this local dashboard origin.' });
                return;
            }
            sendJson(response, 200, operatorAuthStatus(operatorAuth));
            return;
        }
        // Liveness and readiness probes (Mission 7, operations). Both
        // are loopback-only like every other API route and ungated by
        // the operator token, like the auth-status endpoint: a probe
        // must work before any credential exists. Because they are
        // ungated, their payloads are minimal by construction
        // (Wave K2): health is exactly { status: 'ok' } and readiness
        // exactly { ready: boolean } (200/503 carries the verdict).
        // Health never touches the database; readiness still runs the
        // full detailed checks internally (database integrity,
        // runtime modules, backtesting) but projects them through an
        // allowlist, so uptime, request-metric aggregates, workspace
        // existence, schema version, missing module paths and
        // per-component reasons never reach an unauthenticated
        // caller. That detail lives on the monitoring aggregate
        // below (with backup counts/ages and payload capacity),
        // behind the operator gate (Wave H auth audit), so enabling
        // the gate actually closes it. Authenticated callers get the
        // same minimal probe bodies — one shape, no dual-surface
        // leak; detail is monitoring's job. Responses carry the
        // global no-store/nosniff security headers set above.
        if (pathname === HEALTH_PATH || pathname === READINESS_PATH) {
            if (request.method !== 'GET') {
                sendJson(response, 405, { error: 'Method not allowed.' });
                return;
            }
            if (!isSafeLocalApiRequest(request)) {
                sendJson(response, 403, { error: 'Health probes accept requests only from this local dashboard origin.' });
                return;
            }
            if (pathname === HEALTH_PATH) {
                sendJson(response, 200, buildHealthProbeStatus());
                return;
            }
            const readiness = buildReadinessStatus({
                database,
                backtestWorkspace,
                missingRuntimeModules: findMissingRuntimeModules(root),
            });
            sendJson(response, readiness.ready ? 200 : 503, buildReadinessProbeStatus(readiness));
            return;
        }
        // Browser session endpoints (D-2). They exist only while the
        // operator-token gate is enabled: while the gate is off there
        // is no login form and these paths answer 404, exactly like an
        // unknown endpoint. Login verifies the operator token itself
        // (no password, no second secret) with the same timing-safe
        // compare as the bearer check and issues a short-lived random
        // session id in an HttpOnly cookie; the token is never stored,
        // logged or echoed. Every failed login — missing, malformed or
        // wrong credential, unreadable body — receives the same
        // generic 401 as the bearer gate, and sets no cookie.
        if (pathname === OPERATOR_SESSION_LOGIN_PATH
            || pathname === OPERATOR_SESSION_LOGOUT_PATH
            || pathname === OPERATOR_SESSION_PATH) {
            if (!operatorAuth.enabled) {
                sendJson(response, 404, { error: 'Unknown local auth endpoint.' });
                return;
            }
            if (!isSafeLocalApiRequest(request)) {
                sendJson(response, 403, { error: 'Auth session accepts requests only from this local dashboard origin.' });
                return;
            }
            if (pathname === OPERATOR_SESSION_LOGIN_PATH) {
                if (request.method !== 'POST') {
                    sendJson(response, 405, { error: 'Method not allowed.' });
                    return;
                }
                const retryAfter = authFailureThrottle.retryAfterSeconds();
                if (retryAfter > 0) {
                    // Throttled attempts are not audited individually:
                    // the trip was audited once, and per-attempt lines
                    // would let a local process flood the audit sink.
                    sendJson(response, 429,
                        { error: 'Too many failed sign-in attempts. Wait and try again.' },
                        { 'Retry-After': String(retryAfter) });
                    return;
                }
                let presented;
                try {
                    if (!hasJsonContentType(request)) {
                        throw new Error('Login requires a JSON body.');
                    }
                    const body = await readJsonRequest(request, 4 * 1024);
                    if (!body || typeof body !== 'object' || Array.isArray(body)
                        || Object.keys(body).join(',') !== 'token' || typeof body.token !== 'string') {
                        throw new Error('Login requires exactly one token field.');
                    }
                    presented = body.token;
                } catch {
                    if (authFailureThrottle.recordFailure()) {
                        audit.record(AUDIT_EVENTS.LOGIN_FAILURE, { reason: 'throttle tripped' }, requestId);
                    } else {
                        audit.record(AUDIT_EVENTS.LOGIN_FAILURE, { reason: 'invalid credential' }, requestId);
                    }
                    sendJson(response, 401, { error: 'Operator authentication is required for this local API.' });
                    return;
                }
                if (!verifyOperatorToken(presented, operatorAuth)) {
                    if (authFailureThrottle.recordFailure()) {
                        audit.record(AUDIT_EVENTS.LOGIN_FAILURE, { reason: 'throttle tripped' }, requestId);
                    } else {
                        audit.record(AUDIT_EVENTS.LOGIN_FAILURE, { reason: 'invalid credential' }, requestId);
                    }
                    sendJson(response, 401, { error: 'Operator authentication is required for this local API.' });
                    return;
                }
                authFailureThrottle.recordSuccess();
                // A duplicate cookie on login means a narrower-path
                // cookie was tossed: revoke every existing session
                // (the real one cannot be told from the planted one),
                // then issue fresh and clear the narrower paths.
                if (hasDuplicateOperatorSessionCookie(request)) {
                    operatorSessions.revokeAll();
                } else {
                    // Session rotation: a session presented at login
                    // is revoked before the fresh one is issued, so a
                    // pre-login session id never survives sign-in.
                    operatorSessions.revoke(parseOperatorSessionCookie(request));
                }
                const session = operatorSessions.create();
                audit.record(AUDIT_EVENTS.LOGIN_SUCCESS, { method: 'session' }, requestId);
                sendJson(response, 200,
                    { authenticated: true, expiresAt: new Date(session.expiresAt).toISOString() },
                    { 'Set-Cookie': [
                        buildOperatorSessionCookie(session, operatorSessionTtlMs),
                        clearOperatorSessionCookie('/api/v1'),
                        clearOperatorSessionCookie('/api/v1/auth'),
                    ] });
                return;
            }
            if (pathname === OPERATOR_SESSION_LOGOUT_PATH) {
                if (request.method !== 'POST') {
                    sendJson(response, 405, { error: 'Method not allowed.' });
                    return;
                }
                // Duplicate cookies (tossing): the real session id
                // cannot be told apart from the planted one, so a
                // logout carrying a live session among the duplicates
                // must revoke every session — revoking only the
                // parsed id (null on duplicates) would leave the real
                // session alive after the operator signed out. But
                // revoke-all is gated on the caller actually
                // presenting a valid session: duplicates alone prove
                // nothing, and an unauthenticated caller must not be
                // able to force-logout every session by sending two
                // forged cookies.
                let revoked;
                if (hasDuplicateOperatorSessionCookie(request)) {
                    const presentsValidSession = operatorSessionCookieValues(request)
                        .some((id) => operatorSessions.validate(id) !== null);
                    if (presentsValidSession) {
                        operatorSessions.revokeAll();
                        revoked = 'all';
                    } else {
                        revoked = false;
                    }
                } else {
                    revoked = operatorSessions.revoke(parseOperatorSessionCookie(request));
                }
                if (revoked) {
                    audit.record(AUDIT_EVENTS.LOGOUT, { revoked }, requestId);
                } else {
                    audit.record(AUDIT_EVENTS.LOGOUT, { revoked: false }, requestId,
                        { coalesceKey: 'logout-no-session' });
                }
                sendJson(response, 200, { authenticated: false },
                    { 'Set-Cookie': clearOperatorSessionCookies() });
                return;
            }
            if (request.method !== 'GET') {
                sendJson(response, 405, { error: 'Method not allowed.' });
                return;
            }
            const expiresAt = operatorSessions.validate(parseOperatorSessionCookie(request));
            sendJson(response, 200, {
                authenticated: expiresAt !== null,
                expiresAt: expiresAt === null ? null : new Date(expiresAt).toISOString(),
            });
            return;
        }
        if (pathname.startsWith('/api/v1/') && operatorAuth.enabled
            && !isSessionAuthorized(request, operatorSessions)) {
            // Loopback/origin check before the bearer budget: a
            // cross-origin or non-loopback-Host caller is refused
            // here (403, the same message the route below would
            // give) and must neither consume the shared auth-failure
            // budget nor be answered from it — otherwise any local
            // web page could trip the throttle and lock the
            // operator's next login out with forged bearer headers
            // the origin check would have rejected anyway.
            if (!isSafeLocalApiRequest(request)) {
                sendJson(response, 403, {
                    error: pathname.startsWith('/api/v1/backtesting/')
                        ? 'Backtesting API accepts requests only from this local dashboard origin.'
                        : 'Database API accepts requests only from this local dashboard origin.',
                });
                return;
            }
            // Shared failure budget: while tripped, unauthenticated
            // API calls answer 429 exactly like login (a valid
            // session above still works; a correct bearer does not
            // bypass a tripped budget, mirroring login). Throttled
            // attempts are not audited individually — the trip was
            // audited once, forced past coalescing.
            const retryAfter = authFailureThrottle.retryAfterSeconds();
            if (retryAfter > 0) {
                sendJson(response, 429,
                    { error: 'Too many failed sign-in attempts. Wait and try again.' },
                    { 'Retry-After': String(retryAfter) });
                return;
            }
            if (!isOperatorAuthorized(request, operatorAuth)) {
                // Only a presented-but-invalid bearer credential
                // consumes the budget: it guesses at the same token
                // login checks. Credential-less probes (the dashboard
                // before sign-in) and invalid/expired session cookies
                // (a 43-char random id, not the token — and an expired
                // cookie polling must not lock the operator's next
                // login out) are 401 + coalesced audit only.
                const presentedCredential =
                    typeof request.headers.authorization === 'string'
                    && request.headers.authorization.length > 0;
                if (presentedCredential) {
                    const tripped = authFailureThrottle.recordFailure();
                    audit.record(AUDIT_EVENTS.UNAUTHORIZED,
                        { path: pathname, ...(tripped ? { reason: 'throttle tripped' } : {}) },
                        requestId, { coalesceKey: 'unauthorized', force: tripped });
                } else {
                    audit.record(AUDIT_EVENTS.UNAUTHORIZED, { path: pathname }, requestId,
                        { coalesceKey: 'unauthorized' });
                }
                sendJson(response, 401, { error: 'Operator authentication is required for this local API.' });
                return;
            }
        }

        // Aggregated local monitoring (behind the operator gate
        // above when enabled; see the probe comment). Backup
        // counts/ages and payload capacity are operator detail.
        if (pathname === MONITORING_PATH) {
            if (request.method !== 'GET') {
                sendJson(response, 405, { error: 'Method not allowed.' });
                return;
            }
            if (!isSafeLocalApiRequest(request)) {
                sendJson(response, 403, { error: 'Health probes accept requests only from this local dashboard origin.' });
                return;
            }
            const readiness = buildReadinessStatus({
                database,
                backtestWorkspace,
                missingRuntimeModules: findMissingRuntimeModules(root),
            });
            // Aggregated local monitoring: detailed readiness +
            // uptime + aggregate metrics + backup-verification /
            // rollback-drill status summaries + deterministic
            // alerts. This is where the detail removed from the
            // ungated probes lives (Wave K2). Status files are
            // size-capped and summarized; missing or malformed
            // reads as unknown, never healthy. Always 200: the
            // payload status field carries severity so the
            // dashboard can render degraded state.
            sendJson(response, 200, buildMonitoringStatus({
                readiness,
                uptimeMs: buildHealthStatus({ startedAt: serverStartedAt }).uptimeMs,
                metrics: requestMetrics.snapshot(),
                backupVerification: summarizeBackupVerificationStatus(
                    readStatusFile(backupVerificationStatusFile)),
                rollbackDrill: summarizeRollbackDrillStatus(
                    readStatusFile(rollbackDrillStatusFile)),
                capacity: typeof database?.getStatus === 'function' ? database.getStatus().capacity ?? null : null,
                thresholds: monitoringThresholds,
            }));
            return;
        }
        // Operator integration status (Mission 8, Agent F). Read-only,
        // never activates or calls any provider, and defaults to
        // not-configured for every integration when nothing is
        // injected. Behind the operator gate above when the gate is
        // enabled (Wave H auth audit): which providers are configured
        // is operator detail, not probe material.
        if (pathname === INTEGRATIONS_STATUS_PATH) {
            if (request.method !== 'GET') {
                sendJson(response, 405, { error: 'Method not allowed.' });
                return;
            }
            if (!isSafeLocalApiRequest(request)) {
                sendJson(response, 403, { error: 'Integration status accepts requests only from this local dashboard origin.' });
                return;
            }
            const status = typeof integrationsStatusOption === 'function'
                ? buildIntegrationsStatus(integrationsStatusOption())
                : buildIntegrationsStatus(integrationsStatusOption ?? {});
            sendJson(response, 200, status);
            return;
        }
        // Server-side Ollama proxy (ruling 6A). The browser posts
        // same-origin (CSP connect-src 'self' unchanged); this
        // loopback server forwards only to its configured loopback
        // Ollama endpoint, only when explicitly activated in the
        // server environment and per request. The operator-auth
        // gate above already applied. Prompt content is never
        // logged; the audit line carries outcome only.
        if (pathname === OLLAMA_PROXY_PATH) {
            if (request.method !== 'POST') {
                sendJson(response, 405, { error: 'Method not allowed.' });
                return;
            }
            if (!isSafeLocalApiRequest(request)) {
                sendJson(response, 403, { error: 'Ollama proxy accepts requests only from this local dashboard origin.' });
                return;
            }
            if (!hasJsonContentType(request)) {
                sendJson(response, 415, { error: 'Content-Type must be application/json.' });
                return;
            }
            try {
                const body = await readJsonRequest(request, OLLAMA_PROXY_BODY_LIMIT_BYTES);
                const result = await runOllamaProxy(body, ollamaProxy);
                audit.record(AUDIT_EVENTS.OLLAMA_PROXY, { outcome: 'completed', model: result.model }, requestId);
                sendJson(response, 200, result);
            } catch (error) {
                const status = error instanceof OllamaProxyError
                    ? error.statusCode
                    : (Number.isInteger(error?.statusCode) ? error.statusCode : 400);
                audit.record(AUDIT_EVENTS.OLLAMA_PROXY, { outcome: 'refused', status }, requestId,
                    { coalesceKey: 'ollama-proxy-refused' });
                sendJson(response, status, {
                    error: error instanceof Error ? error.message : 'Ollama proxy request failed validation.',
                });
            }
            return;
        }

        // AI workforce runtime + financial context (closure slice A).
        // Behind the operator gate above when enabled, loopback-only
        // like every API route. State persists in the server-side
        // store file (survives restart); the financial context is
        // rebuilt from the actual saved workspace payload per request
        // and is never persisted or fabricated.
        if (pathname === '/api/v1/workforce' || pathname.startsWith('/api/v1/workforce/')) {
            if (!workforceService) { sendJson(response, 503, { error: 'Workforce runtime storage is not configured for this server instance.' }); return; }
            if (!isSafeLocalApiRequest(request)) { sendJson(response, 403, { error: 'Workforce API accepts requests only from this local dashboard origin.' }); return; }
            const subPath = pathname.slice('/api/v1/workforce'.length);
            let query;
            try { query = new URL(request.url ?? '/', 'http://127.0.0.1').searchParams; }
            catch { query = new URLSearchParams(); }
            const readWorkforceBody = async (required) => {
                if (!hasJsonContentType(request)) {
                    const error = new Error('Content-Type must be application/json.');
                    error.statusCode = 415;
                    throw error;
                }
                if (!required && request.headers['content-length'] === '0') return undefined;
                return readJsonRequest(request, WORKFORCE_BODY_LIMIT_BYTES);
            };
            const taskMatch = subPath.match(/^\/tasks\/([^/]+)$/u);
            const taskActionMatch = subPath.match(/^\/tasks\/([^/]+)\/(run|cancel|approvals)$/u);
            const workflowMatch = subPath.match(/^\/workflows\/([^/]+)$/u);
            try {
                if (request.method === 'GET' && (subPath === '' || subPath === '/status')) {
                    sendJson(response, 200, await workforceService.status());
                } else if (request.method === 'GET' && subPath === '/agents') {
                    sendJson(response, 200, await workforceService.agents());
                } else if (request.method === 'GET' && subPath === '/tasks') {
                    sendJson(response, 200, await workforceService.listTasks(parseTaskStateFilter(query.get('state'))));
                } else if (request.method === 'POST' && subPath === '/tasks') {
                    const { task, replayed } = await workforceService.submitTask(await readWorkforceBody(true));
                    audit.record(AUDIT_EVENTS.WORKFORCE, { action: 'task-submit', taskId: task.id, specialist: task.specialist, actionClass: task.actionClass, replayed }, requestId);
                    sendJson(response, replayed ? 200 : 201, { task, replayed });
                } else if (request.method === 'POST' && subPath === '/tasks/run-next') {
                    const result = await workforceService.runNext(await readWorkforceBody(false), parseMaxAgeDays(query.get('maxAgeDays')));
                    audit.record(AUDIT_EVENTS.WORKFORCE, { action: 'task-run-next', taskId: result.task?.id ?? null, state: result.task?.state ?? null }, requestId);
                    sendJson(response, 200, result);
                } else if (request.method === 'GET' && taskMatch) {
                    sendJson(response, 200, await workforceService.getTask(decodeURIComponent(taskMatch[1])));
                } else if (request.method === 'POST' && taskActionMatch) {
                    const taskId = decodeURIComponent(taskActionMatch[1]);
                    const action = taskActionMatch[2];
                    if (action === 'run') {
                        const result = await workforceService.runTask(taskId, parseMaxAgeDays(query.get('maxAgeDays')));
                        audit.record(AUDIT_EVENTS.WORKFORCE, { action: 'task-run', taskId, state: result.task.state }, requestId);
                        sendJson(response, 200, result);
                    } else if (action === 'cancel') {
                        const result = await workforceService.cancelTask(taskId, await readWorkforceBody(false));
                        audit.record(AUDIT_EVENTS.WORKFORCE, { action: 'task-cancel', taskId, state: result.task.state }, requestId);
                        sendJson(response, 200, result);
                    } else {
                        const result = await workforceService.recordApproval(taskId, await readWorkforceBody(true));
                        audit.record(AUDIT_EVENTS.WORKFORCE, { action: 'approval-record', taskId, actionClass: result.approval.actionClass }, requestId);
                        sendJson(response, 201, result);
                    }
                } else if (request.method === 'GET' && subPath === '/results') {
                    sendJson(response, 200, await workforceService.listResults());
                } else if (request.method === 'GET' && subPath === '/approvals') {
                    sendJson(response, 200, await workforceService.listApprovals(query.get('taskId') ?? undefined));
                } else if (request.method === 'GET' && subPath === '/audit') {
                    sendJson(response, 200, await workforceService.audit(parseAuditLimit(query.get('limit'))));
                } else if (request.method === 'GET' && subPath === '/context') {
                    sendJson(response, 200, await workforceService.context(parseMaxAgeDays(query.get('maxAgeDays'))));
                } else if (request.method === 'GET' && subPath === '/workflows') {
                    sendJson(response, 200, await workforceService.workflows(parseMaxAgeDays(query.get('maxAgeDays'))));
                } else if (request.method === 'GET' && workflowMatch) {
                    sendJson(response, 200, await workforceService.workflow(decodeURIComponent(workflowMatch[1]), parseMaxAgeDays(query.get('maxAgeDays'))));
                } else if (['', '/status', '/agents', '/tasks', '/tasks/run-next', '/results', '/approvals', '/audit', '/context', '/workflows'].includes(subPath)
                    || taskMatch || taskActionMatch || workflowMatch) {
                    sendJson(response, 405, { error: 'Method not allowed.' });
                } else {
                    sendJson(response, 404, { error: 'Unknown local workforce endpoint.' });
                }
            } catch (error) {
                const status = Number.isInteger(error?.statusCode) ? error.statusCode : 500;
                if (status >= 500) {
                    audit.record(AUDIT_EVENTS.WORKFORCE, { action: 'request-failed', path: pathname, status }, requestId, { coalesceKey: 'workforce-failed' });
                }
                sendJson(response, status, {
                    error: status >= 500 && !(error instanceof Error && error.statusCode)
                        ? 'The workforce request could not be completed safely; persisted state was not reset.'
                        : (error instanceof Error ? error.message : 'Workforce request failed validation.'),
                });
            }
            return;
        }

        // Investment committee + durable automation (closure slice
        // B; timer WP30-17B). Behind the operator gate above when
        // enabled, loopback-only like every API route. Stores
        // persist beside the workspace database; the hourly
        // allowlist timer and the manual tick route share one
        // serialisation guard.
        if (pathname === '/api/v1/investment-committee' || pathname.startsWith('/api/v1/investment-committee/')
            || pathname === '/api/v1/automation' || pathname.startsWith('/api/v1/automation/')) {
            const isCommittee = pathname.startsWith('/api/v1/investment-committee');
            const configured = committeeAutomationService
                && (isCommittee ? committeeAutomationService.committeeConfigured
                    : committeeAutomationService.automationConfigured);
            if (!configured) {
                sendJson(response, 503, { error: isCommittee
                    ? 'Investment committee storage is not configured for this server instance.'
                    : 'Durable automation storage is not configured for this server instance.' });
                return;
            }
            if (!isSafeLocalApiRequest(request)) {
                sendJson(response, 403, { error: 'Committee/automation API accepts requests only from this local dashboard origin.' });
                return;
            }
            try {
                let body;
                if (request.method === 'POST') {
                    if (!hasJsonContentType(request)) {
                        sendJson(response, 415, { error: 'Content-Type must be application/json.' });
                        return;
                    }
                    body = request.headers['content-length'] === '0'
                        ? undefined
                        : await readJsonRequest(request, COMMITTEE_AUTOMATION_BODY_LIMIT_BYTES);
                }
                const result = isCommittee
                    ? await committeeAutomationService.handleCommittee({ method: request.method, path: pathname, body })
                    : await committeeAutomationService.handleAutomation({ method: request.method, path: pathname, body });
                if (result === null) {
                    sendJson(response, 503, { error: 'Committee/automation storage is not configured for this server instance.' });
                    return;
                }
                if (request.method === 'POST') {
                    audit.record(isCommittee ? AUDIT_EVENTS.COMMITTEE : AUDIT_EVENTS.AUTOMATION,
                        { action: pathname, status: result.status }, requestId);
                }
                sendJson(response, result.status, result.body);
            } catch (error) {
                const status = Number.isInteger(error?.statusCode) ? error.statusCode : 500;
                audit.record(isCommittee ? AUDIT_EVENTS.COMMITTEE : AUDIT_EVENTS.AUTOMATION,
                    { action: 'request-failed', path: pathname, status }, requestId,
                    { coalesceKey: isCommittee ? 'committee-failed' : 'automation-failed' });
                sendJson(response, status, {
                    error: status >= 500
                        ? 'The committee/automation request could not be completed safely; persisted state was not reset.'
                        : (error instanceof Error ? error.message : 'Committee/automation request failed validation.'),
                });
            }
            return;
        }

        if (pathname.startsWith('/api/v1/backtesting/')) {
            if (!backtestWorkspace) { sendJson(response, 503, { error: 'Backtesting storage is not explicitly enabled.' }); return; }
            if (!isSafeLocalApiRequest(request)) { sendJson(response, 403, { error: 'Backtesting API accepts requests only from this local dashboard origin.' }); return; }
            if (pathname === '/api/v1/backtesting/datasets' && request.method === 'GET') {
                try { sendJson(response, 200, { datasets: backtestWorkspace.listDatasets() }); }
                catch { sendJson(response, 500, { error: 'Datasets could not be listed.' }); }
                return;
            }
            if (pathname === '/api/v1/backtesting/integrity' && request.method === 'GET') {
                try { const result = await backtestWorkspace.checkIntegrity(); sendJson(response, result.ok ? 200 : 500, result); }
                catch { sendJson(response, 500, { error: 'Integrity check could not complete.' }); }
                return;
            }
            if (pathname === '/api/v1/backtesting/import' && request.method === 'POST') {
                if (!hasJsonContentType(request)) { sendJson(response, 415, { error: 'Content-Type must be application/json.' }); return; }
                try {
                    const body = await readJsonRequest(request, BACKTEST_IMPORT_BODY_LIMIT);
                    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).sort().join(',') !== 'csvBase64,metadata'
                        || !body.metadata || typeof body.metadata !== 'object' || Array.isArray(body.metadata)) {
                        sendJson(response, 400, { error: 'Request must contain only csvBase64 and explicit metadata fields.' }); return;
                    }
                    sendJson(response, 201, { dataset: await backtestWorkspace.importCsv(decodeCanonicalBase64(body.csvBase64), body.metadata) });
                } catch (error) {
                    sendJson(response, Number.isInteger(error?.statusCode) ? error.statusCode : 400, { error: error instanceof Error ? error.message : 'CSV import failed validation.' });
                }
                return;
            }
            if (pathname === '/api/v1/backtesting/runs' && request.method === 'POST') {
                if (!runBacktest) { sendJson(response, 503, { error: 'Simulation runs are not configured for this server instance.' }); return; }
                if (!hasJsonContentType(request)) { sendJson(response, 415, { error: 'Content-Type must be application/json.' }); return; }
                try {
                    const body = await readJsonRequest(request, BACKTEST_RUN_BODY_LIMIT_BYTES);
                    const input = await buildBacktestRunInput(body, (id, version) => backtestWorkspace.loadDataset(id, version));
                    const run = await runBacktest(input);
                    if (!runWorkspace) {
                        sendJson(response, 201, { run, runStored: false });
                        return;
                    }
                    try {
                        const datasetProvenance = input.context.datasets.map((dataset) => ({
                            id: dataset.id,
                            version: dataset.version,
                            contentDigest: dataset.contentDigest,
                        }));
                        const stored = await runWorkspace.storeRun(run, input.configuration, datasetProvenance);
                        sendJson(response, 201, { run, runStored: true, runId: stored.id });
                    } catch (storageError) {
                        // The run itself is valid; a storage failure must
                        // not lose the result. Report it explicitly so
                        // the caller knows the run was not persisted.
                        sendJson(response, 201, {
                            run,
                            runStored: false,
                            runStorageError: storageError instanceof Error ? storageError.message : 'Run could not be stored.',
                        });
                    }
                } catch (error) {
                    const status = Number.isInteger(error?.statusCode) ? error.statusCode : 400;
                    sendJson(response, status, { error: error instanceof Error ? error.message : 'Simulation run failed validation.' });
                }
                return;
            }
            if (pathname === '/api/v1/backtesting/runs' && request.method === 'GET') {
                if (!runWorkspace) { sendJson(response, 503, { error: 'Run history is not configured for this server instance.' }); return; }
                try { sendJson(response, 200, { runs: runWorkspace.listRuns() }); }
                catch { sendJson(response, 500, { error: 'Runs could not be listed.' }); }
                return;
            }
            if (pathname === '/api/v1/backtesting/runs/compare' && request.method === 'GET') {
                if (!runWorkspace) { sendJson(response, 503, { error: 'Run history is not configured for this server instance.' }); return; }
                try {
                    const ids = new URL(request.url ?? '/', 'http://127.0.0.1').searchParams.get('ids');
                    const idList = (ids ?? '').split(',').map((id) => id.trim()).filter((id) => id.length > 0);
                    if (idList.length < 2 || idList.length > 10) {
                        sendJson(response, 400, { error: 'compare requires between 2 and 10 run ids in the ids query parameter.' });
                        return;
                    }
                    if (new Set(idList).size !== idList.length) {
                        sendJson(response, 400, { error: 'compare requires distinct run ids; the same run cannot be compared with itself.' });
                        return;
                    }
                    const records = [];
                    for (const id of idList) {
                        try {
                            records.push(await runWorkspace.loadRun(id));
                        } catch (error) {
                            // A corrupt/tampered record is refused, but
                            // it is not "not found": masking integrity
                            // failure as 404 would hide tampering.
                            if (error instanceof Error && (/was not found/.test(error.message) || /lowercase SHA-256/.test(error.message))) {
                                sendJson(response, 404, { error: `Stored run ${id} was not found.` });
                            } else {
                                sendJson(response, 500, { error: `Stored run ${id} failed integrity verification and was not served.` });
                            }
                            return;
                        }
                    }
                    const { compareRuns } = await import('../../packages/backtesting/dist/index.js');
                    sendJson(response, 200, { comparison: compareRuns(records.map((record) => record.result)) });
                } catch {
                    sendJson(response, 500, { error: 'Runs could not be compared.' });
                }
                return;
            }
            if (pathname.startsWith('/api/v1/backtesting/runs/') && request.method === 'GET') {
                if (!runWorkspace) { sendJson(response, 503, { error: 'Run history is not configured for this server instance.' }); return; }
                const runId = pathname.slice('/api/v1/backtesting/runs/'.length);
                if (!runId || runId.includes('/')) { sendJson(response, 404, { error: 'Unknown backtesting run endpoint.' }); return; }
                try {
                    const record = await runWorkspace.loadRun(runId);
                    const verification = await runWorkspace.verifyRun(runId);
                    sendJson(response, 200, { record, verification });
                } catch (error) {
                    if (error instanceof Error && (/was not found/.test(error.message) || /lowercase SHA-256/.test(error.message))) {
                        sendJson(response, 404, { error: `Stored run ${runId} was not found.` });
                    } else {
                        sendJson(response, 500, { error: `Stored run ${runId} failed integrity verification and was not served.` });
                    }
                }
                return;
            }
            if (pathname === '/api/v1/backtesting/paper-portfolios' && request.method === 'POST') {
                if (!paperPortfolioStore) { sendJson(response, 503, { error: 'Paper portfolios are not configured for this server instance.' }); return; }
                if (!hasJsonContentType(request)) { sendJson(response, 415, { error: 'Content-Type must be application/json.' }); return; }
                try {
                    const body = await readJsonRequest(request, PAPER_PORTFOLIO_BODY_LIMIT_BYTES);
                    const configuration = await buildPaperPortfolioConfiguration(body, (id, version) => backtestWorkspace.loadDataset(id, version));
                    const portfolio = await paperPortfolioStore.create(configuration, body);
                    sendJson(response, 201, { paperPortfolio: portfolio.getReport() });
                } catch (error) {
                    const status = Number.isInteger(error?.statusCode) ? error.statusCode : 400;
                    sendJson(response, status, { error: error instanceof Error ? error.message : 'Paper portfolio could not be created.' });
                }
                return;
            }
            if (pathname === '/api/v1/backtesting/paper-portfolios' && request.method === 'GET') {
                if (!paperPortfolioStore) { sendJson(response, 503, { error: 'Paper portfolios are not configured for this server instance.' }); return; }
                try { sendJson(response, 200, { paperPortfolios: paperPortfolioStore.list() }); }
                catch { sendJson(response, 500, { error: 'Paper portfolios could not be listed.' }); }
                return;
            }
            // Consolidated family holdings. This exact path must be
            // checked before the generic `/paper-portfolios/<id>`
            // branch below, or `consolidated` would be read as a
            // paper account id. GET consolidates every in-memory paper
            // account (paper-only — the real ledger lives in the
            // browser); POST consolidates selected paper accounts plus
            // caller-supplied per-currency real-ledger overview
            // summaries. `?format=html|csv` (GET) or `format` in the
            // POST body returns the standalone export document instead
            // of JSON. Nothing is persisted and no real ledger record
            // is read or written by the server.
            if (pathname === '/api/v1/backtesting/paper-portfolios/consolidated') {
                if (!paperPortfolioStore) { sendJson(response, 503, { error: 'Paper portfolios are not configured for this server instance.' }); return; }
                if (request.method === 'GET') {
                    try {
                        const format = new URL(request.url ?? '/', 'http://127.0.0.1').searchParams.get('format');
                        const report = await paperPortfolioStore.consolidated();
                        if (format === null || format === 'json') { sendJson(response, 200, { consolidatedHoldings: report }); return; }
                        await sendConsolidatedExport(response, report, validateConsolidatedExportFormat(format));
                    } catch (error) {
                        const status = Number.isInteger(error?.statusCode) ? error.statusCode : 400;
                        sendJson(response, status, { error: error instanceof Error ? error.message : 'Consolidated family holdings could not be built.' });
                    }
                    return;
                }
                if (request.method === 'POST') {
                    if (!hasJsonContentType(request)) { sendJson(response, 415, { error: 'Content-Type must be application/json.' }); return; }
                    try {
                        const body = await readJsonRequest(request, PAPER_PORTFOLIO_BODY_LIMIT_BYTES);
                        const { paperAccountIds, realLedgerCurrencies, format } = validateConsolidatedFamilyRequest(body);
                        const report = await paperPortfolioStore.consolidatedWithReal(paperAccountIds, realLedgerCurrencies);
                        if (format === 'json') { sendJson(response, 200, { consolidatedHoldings: report }); return; }
                        await sendConsolidatedExport(response, report, format);
                    } catch (error) {
                        const status = Number.isInteger(error?.statusCode) ? error.statusCode : 400;
                        sendJson(response, status, { error: error instanceof Error ? error.message : 'Consolidated family holdings could not be built.' });
                    }
                    return;
                }
                sendJson(response, 404, { error: 'Unknown local backtesting endpoint.' }); return;
            }
            if (pathname.startsWith('/api/v1/backtesting/paper-portfolios/')) {
                if (!paperPortfolioStore) { sendJson(response, 503, { error: 'Paper portfolios are not configured for this server instance.' }); return; }
                const segments = pathname.slice('/api/v1/backtesting/paper-portfolios/'.length).split('/');
                const [paperAccountId, action] = segments;
                if (!paperAccountId || segments.length > 2) { sendJson(response, 404, { error: 'Unknown local backtesting endpoint.' }); return; }
                if (action === undefined && request.method === 'GET') {
                    try { sendJson(response, 200, { paperPortfolio: paperPortfolioStore.report(paperAccountId) }); }
                    catch (error) {
                        const status = Number.isInteger(error?.statusCode) ? error.statusCode : 400;
                        sendJson(response, status, { error: error instanceof Error ? error.message : 'Paper portfolio report could not be read.' });
                    }
                    return;
                }
                if (action === 'orders' && request.method === 'POST') {
                    if (!hasJsonContentType(request)) { sendJson(response, 415, { error: 'Content-Type must be application/json.' }); return; }
                    try {
                        const body = await readJsonRequest(request, PAPER_PORTFOLIO_ACTION_BODY_LIMIT_BYTES);
                        const order = paperPortfolioStore.placeOrder(paperAccountId, validatePaperOrderInput(body));
                        sendJson(response, 201, { order });
                    } catch (error) {
                        const status = Number.isInteger(error?.statusCode) ? error.statusCode : 400;
                        sendJson(response, status, { error: error instanceof Error ? error.message : 'Paper order could not be placed.' });
                    }
                    return;
                }
                if (action === 'cancel' && request.method === 'POST') {
                    if (!hasJsonContentType(request)) { sendJson(response, 415, { error: 'Content-Type must be application/json.' }); return; }
                    try {
                        const body = await readJsonRequest(request, PAPER_PORTFOLIO_ACTION_BODY_LIMIT_BYTES);
                        const { orderId, cancelledAt } = validatePaperCancelInput(body);
                        const order = paperPortfolioStore.cancelOrder(paperAccountId, orderId, cancelledAt);
                        sendJson(response, 200, { order });
                    } catch (error) {
                        const status = Number.isInteger(error?.statusCode) ? error.statusCode : 400;
                        sendJson(response, status, { error: error instanceof Error ? error.message : 'Paper order could not be cancelled.' });
                    }
                    return;
                }
                if (action === 'risk' && request.method === 'GET') {
                    try { sendJson(response, 200, { paperRisk: paperPortfolioStore.risk(paperAccountId) }); }
                    catch (error) {
                        const status = Number.isInteger(error?.statusCode) ? error.statusCode : 400;
                        sendJson(response, status, { error: error instanceof Error ? error.message : 'Paper risk assessment could not be read.' });
                    }
                    return;
                }
                if (['pause', 'resume', 'kill-switch', 'reset-kill-switch'].includes(action) && request.method === 'POST') {
                    if (!hasJsonContentType(request)) { sendJson(response, 415, { error: 'Content-Type must be application/json.' }); return; }
                    try {
                        const body = await readJsonRequest(request, PAPER_PORTFOLIO_ACTION_BODY_LIMIT_BYTES);
                        const { at, reason } = validatePaperControlInput(body);
                        const control = action === 'pause'
                            ? paperPortfolioStore.pause(paperAccountId, at, reason)
                            : action === 'resume'
                                ? paperPortfolioStore.resume(paperAccountId, at, reason)
                                : action === 'kill-switch'
                                    ? paperPortfolioStore.killSwitch(paperAccountId, at, reason)
                                    : paperPortfolioStore.resetKillSwitch(paperAccountId, at, reason);
                        sendJson(response, 200, { tradingControl: control, liveTradingEnabled: false });
                    } catch (error) {
                        const status = Number.isInteger(error?.statusCode) ? error.statusCode : 400;
                        sendJson(response, status, { error: error instanceof Error ? error.message : 'Paper trading control could not be applied.' });
                    }
                    return;
                }
                if (action === 'strategy-signals' && request.method === 'POST') {
                    if (!hasJsonContentType(request)) { sendJson(response, 415, { error: 'Content-Type must be application/json.' }); return; }
                    try {
                        const body = await readJsonRequest(request, PAPER_PORTFOLIO_BODY_LIMIT_BYTES);
                        const { definition, decisionAt } = validatePaperStrategySignalsInput(body);
                        const result = paperPortfolioStore.strategySignals(paperAccountId, definition, decisionAt);
                        sendJson(response, 201, { strategySignals: result, liveTradingEnabled: false });
                    } catch (error) {
                        const status = Number.isInteger(error?.statusCode) ? error.statusCode : 400;
                        sendJson(response, status, { error: error instanceof Error ? error.message : 'Strategy signals could not be evaluated.' });
                    }
                    return;
                }
                if (action === 'advance' && request.method === 'POST') {
                    if (!hasJsonContentType(request)) { sendJson(response, 415, { error: 'Content-Type must be application/json.' }); return; }
                    try {
                        const body = await readJsonRequest(request, PAPER_PORTFOLIO_ACTION_BODY_LIMIT_BYTES);
                        const { target } = validatePaperAdvanceInput(body);
                        const snapshot = paperPortfolioStore.advanceTo(paperAccountId, target);
                        sendJson(response, 200, { paperPortfolio: snapshot });
                    } catch (error) {
                        const status = Number.isInteger(error?.statusCode) ? error.statusCode : 400;
                        sendJson(response, status, { error: error instanceof Error ? error.message : 'Paper portfolio could not be advanced.' });
                    }
                    return;
                }
                sendJson(response, 404, { error: 'Unknown local backtesting endpoint.' }); return;
            }
            if (pathname === '/api/v1/backtesting/backups' && request.method === 'GET') {
                try { sendJson(response, 200, { backups: await listManagedBackups(backtestBackupDirectory) }); }
                catch { sendJson(response, 500, { error: 'Managed backup catalog could not be read.' }); }
                return;
            }
            if (pathname === '/api/v1/backtesting/backup' && request.method === 'POST') {
                if (!backtestBackupDirectory) { sendJson(response, 503, { error: 'Managed backup storage is not configured.' }); return; }
                if (!isAbsolute(backtestBackupDirectory)) { sendJson(response, 500, { error: 'Managed backup directory must be absolute.' }); return; }
                const quota = backupQuota.tryAcquire();
                if (!quota.allowed) {
                    sendJson(response, 429,
                        { error: 'Backup creation quota exceeded for this hour. Wait and try again; no backup was created.' },
                        { 'Retry-After': String(quota.retryAfterSeconds) });
                    return;
                }
                try {
                    const id = 'backup-' + Date.now() + '-' + randomUUID();
                    const result = await createBacktestBackup(join(backtestBackupDirectory, id));
                    quota.commit();
                    audit.record(AUDIT_EVENTS.BACKTEST_BACKUP, { backupId: id, datasetVersions: result.datasetVersions, artifacts: result.artifacts }, requestId);
                    sendJson(response, 201, { backup: { id, createdAt: new Date().toISOString(), datasetVersions: result.datasetVersions, artifacts: result.artifacts, artifactBytes: result.artifactBytes, catalogSha256: result.catalogSha256 } });
                } catch {
                    quota.rollback();
                    sendJson(response, 500, { error: 'A verified, non-overwriting historical dataset backup could not be created.' });
                }
                return;
            }
            if (pathname === '/api/v1/backtesting/restore' && request.method === 'POST') {
                if (!backtestBackupDirectory || !restoreBacktestBackup) { sendJson(response, 503, { error: 'Safe managed restore is not configured.' }); return; }
                if (!hasJsonContentType(request)) { sendJson(response, 415, { error: 'Content-Type must be application/json.' }); return; }
                try {
                    const body = await readJsonRequest(request, 16 * 1024);
                    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).join(',') !== 'backupId' || typeof body.backupId !== 'string' || !BACKTEST_BACKUP_ID.test(body.backupId)) {
                        sendJson(response, 400, { error: 'Restore requires one valid managed backup ID.' }); return;
                    }
                    const available = await listManagedBackups(backtestBackupDirectory);
                    if (!available.some((item) => item.id === body.backupId)) { sendJson(response, 404, { error: 'Managed backup was not found or is incomplete.' }); return; }
                    const restored = await restoreBacktestBackup(body.backupId);
                    audit.record(AUDIT_EVENTS.BACKTEST_RESTORE, { backupId: body.backupId, verified: true }, requestId);
                    sendJson(response, 201, { restore: restored });
                } catch (error) {
                    // Preserve a body-size rejection (413) like every
                    // other JSON route; a failed restore stays a 400.
                    const status = Number.isInteger(error?.statusCode) ? error.statusCode : 400;
                    sendJson(response, status, { error: status === 413 ? error.message : 'Backup validation or non-overwriting restore failed. Existing datasets were not overwritten.' });
                }
                return;
            }
            sendJson(response, 404, { error: 'Unknown local backtesting endpoint.' }); return;
        }

        if (pathname.startsWith('/api/v1/reports/')) {
            if (!isSafeLocalApiRequest(request)) { sendJson(response, 403, { error: 'Reports API accepts requests only from this local dashboard origin.' }); return; }
            if (pathname === '/api/v1/reports/print-pack' && request.method === 'POST') {
                if (!hasJsonContentType(request)) { sendJson(response, 415, { error: 'Content-Type must be application/json.' }); return; }
                try {
                    const body = await readJsonRequest(request, PRINT_REPORT_PACK_BODY_LIMIT_BYTES);
                    sendJson(response, 200, await composePrintReportPack(body));
                } catch (error) {
                    const status = Number.isInteger(error?.statusCode) ? error.statusCode : 400;
                    sendJson(response, status, { error: error instanceof Error ? error.message : 'Print report pack could not be composed.' });
                }
                return;
            }
            sendJson(response, 404, { error: 'Unknown local reports endpoint.' }); return;
        }

        if (pathname.startsWith('/api/v1/scenarios/')) {
            if (!isSafeLocalApiRequest(request)) { sendJson(response, 403, { error: 'Scenarios API accepts requests only from this local dashboard origin.' }); return; }
            if (pathname === '/api/v1/scenarios/compare' && request.method === 'POST') {
                if (!hasJsonContentType(request)) { sendJson(response, 415, { error: 'Content-Type must be application/json.' }); return; }
                try {
                    const body = await readJsonRequest(request, SCENARIO_COMPARE_BODY_LIMIT_BYTES);
                    sendJson(response, 200, await compareScenarios(body));
                } catch (error) {
                    const status = Number.isInteger(error?.statusCode) ? error.statusCode : 400;
                    sendJson(response, status, { error: error instanceof Error ? error.message : 'Scenarios could not be compared.' });
                }
                return;
            }
            sendJson(response, 404, { error: 'Unknown local scenarios endpoint.' }); return;
        }

        if (pathname.startsWith('/api/v1/goals/')) {
            if (!isSafeLocalApiRequest(request)) { sendJson(response, 403, { error: 'Goals API accepts requests only from this local dashboard origin.' }); return; }
            if (pathname === '/api/v1/goals/earmarking/analyze' && request.method === 'POST') {
                if (!hasJsonContentType(request)) { sendJson(response, 415, { error: 'Content-Type must be application/json.' }); return; }
                try {
                    const body = await readJsonRequest(request, GOAL_EARMARKING_BODY_LIMIT_BYTES);
                    sendJson(response, 200, await analyzeGoalEarmarkingRequest(body, {
                        // Stored goals/asset values load from the saved
                        // workspace payload only, never browser input;
                        // a caller-supplied body needs no database.
                        loadStoredPayload: () => (database ? database.getWorkspace()?.payload ?? null : null),
                    }));
                } catch (error) {
                    const status = Number.isInteger(error?.statusCode) ? error.statusCode : 400;
                    sendJson(response, status, { error: error instanceof Error ? error.message : 'Goal earmarking could not be analyzed.' });
                }
                return;
            }
            sendJson(response, 404, { error: 'Unknown local goals endpoint.' }); return;
        }

        if (pathname.startsWith('/api/v1/research/')) {
            if (!isSafeLocalApiRequest(request)) { sendJson(response, 403, { error: 'Research API accepts requests only from this local dashboard origin.' }); return; }
            const sendResearchError = (error, fallback) => {
                const status = Number.isInteger(error?.statusCode) ? error.statusCode : 400;
                sendJson(response, status, { error: error instanceof Error ? error.message : fallback });
            };
            if (pathname === '/api/v1/research/source-documents' && request.method === 'POST') {
                if (!hasJsonContentType(request)) { sendJson(response, 415, { error: 'Content-Type must be application/json.' }); return; }
                try {
                    const body = await readJsonRequest(request, RESEARCH_BODY_LIMIT_BYTES);
                    sendJson(response, 201, await ingestResearchSourceDocuments(body));
                } catch (error) { sendResearchError(error, 'Research source documents could not be ingested.'); }
                return;
            }
            if (pathname === '/api/v1/research/provenance-assessment' && request.method === 'POST') {
                if (!hasJsonContentType(request)) { sendJson(response, 415, { error: 'Content-Type must be application/json.' }); return; }
                try {
                    const body = await readJsonRequest(request, RESEARCH_BODY_LIMIT_BYTES);
                    sendJson(response, 200, { provenanceAssessment: await assessResearchProvenance(body) });
                } catch (error) { sendResearchError(error, 'Research provenance could not be assessed.'); }
                return;
            }
            if (pathname === '/api/v1/research/screen-explainability' && request.method === 'POST') {
                if (!hasJsonContentType(request)) { sendJson(response, 415, { error: 'Content-Type must be application/json.' }); return; }
                try {
                    const body = await readJsonRequest(request, RESEARCH_BODY_LIMIT_BYTES);
                    sendJson(response, 200, await explainResearchScreen(body));
                } catch (error) { sendResearchError(error, 'Research screen could not be explained.'); }
                return;
            }
            if (pathname === '/api/v1/research/watchlist' && request.method === 'GET') {
                if (!researchWatchlistStore) { sendJson(response, 503, { error: 'Research watchlist storage is not configured for this server instance.' }); return; }
                try { sendJson(response, 200, { watchlist: await researchWatchlistStore.get(), advisoryOnly: true }); }
                catch (error) { sendResearchError(error, 'Research watchlist could not be read.'); }
                return;
            }
            if (pathname === '/api/v1/research/watchlist/entries' && request.method === 'POST') {
                if (!researchWatchlistStore) { sendJson(response, 503, { error: 'Research watchlist storage is not configured for this server instance.' }); return; }
                if (!hasJsonContentType(request)) { sendJson(response, 415, { error: 'Content-Type must be application/json.' }); return; }
                try {
                    const body = await readJsonRequest(request, RESEARCH_BODY_LIMIT_BYTES);
                    sendJson(response, 201, { watchlist: await researchWatchlistStore.addEntry(body), advisoryOnly: true });
                } catch (error) { sendResearchError(error, 'Watchlist entry could not be added.'); }
                return;
            }
            if (pathname === '/api/v1/research/watchlist/summary' && request.method === 'POST') {
                if (!researchWatchlistStore) { sendJson(response, 503, { error: 'Research watchlist storage is not configured for this server instance.' }); return; }
                if (!hasJsonContentType(request)) { sendJson(response, 415, { error: 'Content-Type must be application/json.' }); return; }
                try {
                    const body = await readJsonRequest(request, PAPER_PORTFOLIO_ACTION_BODY_LIMIT_BYTES);
                    sendJson(response, 200, { watchlistSummary: await researchWatchlistStore.summary(body), advisoryOnly: true });
                } catch (error) { sendResearchError(error, 'Watchlist summary could not be built.'); }
                return;
            }
            if (pathname.startsWith('/api/v1/research/watchlist/entries/')) {
                if (!researchWatchlistStore) { sendJson(response, 503, { error: 'Research watchlist storage is not configured for this server instance.' }); return; }
                const segments = pathname.slice('/api/v1/research/watchlist/entries/'.length).split('/');
                const [entryId, action] = segments;
                if (!entryId || segments.length !== 2 || request.method !== 'POST'
                    || !['thesis-revisions', 'archive'].includes(action)) {
                    sendJson(response, 404, { error: 'Unknown local research endpoint.' }); return;
                }
                if (!hasJsonContentType(request)) { sendJson(response, 415, { error: 'Content-Type must be application/json.' }); return; }
                try {
                    const body = await readJsonRequest(request, RESEARCH_BODY_LIMIT_BYTES);
                    const watchlist = action === 'thesis-revisions'
                        ? await researchWatchlistStore.appendThesis(entryId, body)
                        : await researchWatchlistStore.archive(entryId, body);
                    sendJson(response, 201, { watchlist, advisoryOnly: true });
                } catch (error) { sendResearchError(error, 'Watchlist update could not be applied.'); }
                return;
            }
            sendJson(response, 404, { error: 'Unknown local research endpoint.' }); return;
        }

        if (pathname.startsWith('/api/v1/')) {
            if (!database) {
                sendJson(response, 503, { error: 'SQLite database support is not configured for this server instance.' });
                return;
            }
            if (!isSafeLocalApiRequest(request)) {
                sendJson(response, 403, { error: 'Database API accepts requests only from this local dashboard origin.' });
                return;
            }
            if (pathname === '/api/v1/database/status' && request.method === 'GET') {
                try {
                    sendJson(response, 200, database.getStatus());
                } catch {
                    // A damaged or externally modified database must fail
                    // closed with a 500: an uncaught throw here rejects
                    // the async request handler and takes the whole local
                    // server down instead of answering this one request.
                    sendJson(response, 500, { error: 'The database status could not be read.' });
                }
                return;
            }
            if (pathname === '/api/v1/database/integrity' && request.method === 'GET') {
                try {
                    const result = database.checkIntegrity();
                    sendJson(response, result.ok ? 200 : 500, result);
                } catch {
                    sendJson(response, 500, { ok: false, messages: ['SQLite integrity check could not complete.'] });
                }
                return;
            }
            if (pathname === '/api/v1/database/backup' && request.method === 'POST') {
                const quota = backupQuota.tryAcquire();
                if (!quota.allowed) {
                    sendJson(response, 429,
                        { error: 'Backup creation quota exceeded for this hour. Wait and try again; no backup was created.' },
                        { 'Retry-After': String(quota.retryAfterSeconds) });
                    return;
                }
                let backup = null;
                try {
                    backup = await database.createOnlineBackup();
                    // Symmetry (A01-C06-03): the five side stores are
                    // bundled beside the SQLite backup, verified
                    // before the response claims a backup exists. A
                    // bundle failure is reported with the SQLite
                    // backup named, never as silent partial coverage.
                    const sideStoreBackup = createSideStoreBackup({
                        storePaths: sideStorePaths,
                        backupDirectory: sideStoreBackupDirectory,
                    });
                    quota.commit();
                    audit.record(AUDIT_EVENTS.WORKSPACE_BACKUP, { filename: backup.filename, bytes: backup.bytes, schemaVersion: backup.schemaVersion, sideStoreBackupId: sideStoreBackup.id }, requestId);
                    sendJson(response, 201, { ...backup, sideStoreBackup });
                } catch (error) {
                    if (backup) {
                        quota.commit();
                        audit.record(AUDIT_EVENTS.WORKSPACE_BACKUP, { filename: backup.filename, bytes: backup.bytes, schemaVersion: backup.schemaVersion, sideStoreBackupFailed: true }, requestId);
                        sendJson(response, 500, {
                            error: 'The verified online SQLite backup was created, but the side-store bundle failed, so the five server side stores are not covered by this backup point. '
                                + (error instanceof Error ? error.message : 'Side-store backup failed.'),
                            backup: { filename: backup.filename },
                        });
                    } else {
                        quota.rollback();
                        sendJson(response, 500, { error: 'A verified online SQLite backup could not be created. The committed workspace was not modified.' });
                    }
                }
                return;
            }
            if (pathname === '/api/v1/database/side-store-backups' && request.method === 'GET') {
                try {
                    sendJson(response, 200, listSideStoreBackups(sideStoreBackupDirectory));
                } catch {
                    sendJson(response, 500, { error: 'The side-store backup catalog could not be read.' });
                }
                return;
            }
            if (pathname === '/api/v1/workspace' && request.method === 'GET') {
                try {
                    const workspace = database.getWorkspace();
                    if (!workspace) {
                        sendJson(response, 404, { error: 'No workspace has been saved to the local SQLite database yet.' });
                        return;
                    }
                    sendJson(response, 200, workspace);
                } catch {
                    sendJson(response, 500, { error: 'The saved database workspace could not be validated. No database data was changed.' });
                }
                return;
            }
            if (pathname === '/api/v1/workspace' && request.method === 'PUT') {
                if (!hasJsonContentType(request)) {
                    sendJson(response, 415, { error: 'Content-Type must be application/json.' });
                    return;
                }
                try {
                    const body = await readJsonRequest(request, WORKSPACE_BODY_LIMIT_BYTES);
                    if (!body || typeof body !== 'object' || !Object.hasOwn(body, 'payload')
                        || !Object.hasOwn(body, 'expectedUpdatedAt')
                        || !(body.expectedUpdatedAt === null || (typeof body.expectedUpdatedAt === 'string' && Number.isFinite(Date.parse(body.expectedUpdatedAt))))) {
                        sendJson(response, 400, { error: 'Request must include a complete workspace payload and its last-read database timestamp (or null when no snapshot exists).' });
                        return;
                    }
                    // Preserve server-side ledger collections a
                    // browser snapshot cannot see: a browser-built
                    // payload carries empty arrays for collections it
                    // never loaded, and saving those would wipe them.
                    // The merge runs only when the write is not stale
                    // (the save below still enforces the 409 check);
                    // a non-empty incoming array always wins.
                    try {
                        const stored = database.getWorkspace();
                        if (stored && body.expectedUpdatedAt === stored.updatedAt) {
                            // Mission 9 sequence 5 adds the family
                            // registry collections and account links:
                            // a browser on a new origin assembles
                            // empty mirrors, and saving those would
                            // wipe liabilities/links the server
                            // record holds. A non-empty incoming
                            // array always wins; preserved links
                            // still face strict reference validation
                            // in the save below.
                            // Mission 9 sequence 8 parity audit: every
                            // server-authoritative collection (written
                            // by server endpoints or resolved from
                            // server records) is preserve-merged the
                            // same way — corporate actions and import
                            // outcomes joined here, plus the optional
                            // connection/sync/import-history documents.
                            // The remaining collections (records, goals,
                            // cash flow, budgets, snapshots, investment
                            // ledger/cash, policies, classifications,
                            // drawdown, statement evidence) are
                            // browser-authored with the mirror as
                            // source, so an empty array is a legitimate
                            // user state and replace semantics apply;
                            // the recovery-required guard pauses saves
                            // when the browser is empty and the server
                            // is not.
                            for (const key of ['ledgerImportTemplates', 'ledgerPendingReviewQueue', 'ledgerReconciliationHistory', 'investmentLedgerImportSessions', 'ledgerCorrectionProposals', 'ledgerReconciliationFindings', 'ledgerReconciliationRuns', 'ledgerFindingEvidence', 'familyMembers', 'familyInstitutions', 'familyAccounts', 'familyManualHoldings', 'familyLiabilities', 'accountLinks', 'investmentCorporateActions', 'investmentLedgerImportOutcomes']) {
                                if ((body.payload[key] === undefined || (Array.isArray(body.payload[key]) && body.payload[key].length === 0))
                                    && Array.isArray(stored.payload[key]) && stored.payload[key].length > 0) {
                                    body.payload[key] = stored.payload[key];
                                }
                            }
                            for (const key of ['accountConnections', 'accountSyncHistory', 'dashboardImportHistory', 'insurancePolicies', 'estateNominations', 'familyObligations', 'illiquidAssets', 'instrumentClassifications', 'consolidatedFamilyWealthRecords', 'aiResearchRecords', 'aiProviderSelection', 'marketIntelligenceRecords', 'fireSimulationRecords', 'restoreDrillRecord', 'excludedCollections']) {
                                const incoming = body.payload[key];
                                const incomingEmpty = incoming === undefined
                                    || (Array.isArray(incoming) && incoming.length === 0)
                                    || (Array.isArray(incoming?.connections) && incoming.connections.length === 0)
                                    || (Array.isArray(incoming?.runs) && incoming.runs.length === 0
                                        && (incoming?.ideas === undefined || incoming.ideas.length === 0)
                                        && ['documents', 'registry', 'researchDocs', 'virtualPositions', 'costLedger']
                                            .every((k) => incoming?.[k] === undefined || incoming[k].length === 0)
                                        && !incoming?.providerGate)
                                    || (Array.isArray(incoming?.sharedAssets) && incoming.sharedAssets.length === 0
                                        && (incoming.sharedLiabilities?.length ?? 0) === 0
                                        && (incoming.interFamilyBalances?.length ?? 0) === 0)
                                    || (Array.isArray(incoming?.explanations) && incoming.explanations.length === 0
                                        && (incoming.recommendations?.length ?? 0) === 0);
                                if (incomingEmpty && stored.payload[key] !== undefined) {
                                    body.payload[key] = stored.payload[key];
                                }
                            }
                        }
                    } catch { /* Stored snapshot unreadable: the save below validates the incoming payload on its own. */ }
                    const saved = database.saveWorkspace(body.payload, body.expectedUpdatedAt);
                    recordWorkspaceCommit(AUDIT_EVENTS.WORKSPACE_SAVE, { updatedAt: saved.updatedAt, recordCount: saved.recordCount }, requestId);
                    sendJson(response, 200, saved);
                } catch (error) {
                    const status = error instanceof WorkspaceConflictError ? 409
                        : error instanceof WorkspaceValidationError ? 400
                            : Number.isInteger(error?.statusCode) ? error.statusCode : 500;
                    sendJson(response, status, {
                        error: status === 500
                            ? WORKSPACE_SAVE_UNCONFIRMED
                            : error instanceof Error ? error.message : 'The workspace request is invalid.'
                    });
                }
                return;
            }
            if (pathname === '/api/v1/database/restore/validate' && request.method === 'POST') {
                if (!hasJsonContentType(request)) {
                    sendJson(response, 415, { error: 'Content-Type must be application/json.' });
                    return;
                }
                try {
                    const body = await readJsonRequest(request, WORKSPACE_BODY_LIMIT_BYTES);
                    if (!body || typeof body !== 'object' || !Object.hasOwn(body, 'payload')) {
                        sendJson(response, 400, { error: 'Request must include a restore candidate workspace payload.' });
                        return;
                    }
                    sendJson(response, 200, validateRestoreCandidate(body.payload, database.getWorkspace()?.payload ?? null));
                } catch (error) {
                    const status = Number.isInteger(error?.statusCode) ? error.statusCode : 500;
                    sendJson(response, status, { error: status === 500 ? 'The restore candidate could not be validated.' : error.message });
                }
                return;
            }
            if (pathname === '/api/v1/database/restore' && request.method === 'POST') {
                if (!hasJsonContentType(request)) {
                    sendJson(response, 415, { error: 'Content-Type must be application/json.' });
                    return;
                }
                // Hoisted so a failure after the pre-restore backup
                // was written can name it in the error response: an
                // unnamed orphan backup is not recoverable evidence.
                let preRestoreBackup = null;
                let sideStorePreRestoreBackup = null;
                try {
                    const body = await readJsonRequest(request, WORKSPACE_BODY_LIMIT_BYTES);
                    const validToken = (value) => value === null
                        || (typeof value === 'string' && Number.isFinite(Date.parse(value)));
                    if (!body || typeof body !== 'object' || !Object.hasOwn(body, 'payload')
                        || !Object.hasOwn(body, 'expectedUpdatedAt')
                        || !validToken(body.expectedUpdatedAt)
                        || (Object.hasOwn(body, 'expectedFamilyWealthUpdatedAt') && !validToken(body.expectedFamilyWealthUpdatedAt))
                        || (Object.hasOwn(body, 'expectedAccountLinksUpdatedAt') && !validToken(body.expectedAccountLinksUpdatedAt))) {
                        sendJson(response, 400, { error: 'Request must include a complete workspace backup payload and its last-read database timestamp (or null when no snapshot exists).' });
                        return;
                    }
                    const storedWorkspace = database.getWorkspace();
                    const candidate = validateRestoreCandidate(body.payload, storedWorkspace?.payload ?? null);
                    if (!candidate.ok) {
                        sendJson(response, 400, { error: candidate.failures.join(' '), failures: candidate.failures });
                        return;
                    }
                    // Derive and strict-validate the canonical family
                    // record before anything is written: a backup whose
                    // registry cannot become a valid server record is
                    // refused whole, never partially restored. Derive
                    // from the VALIDATED payload (the exact form the
                    // snapshot will store), never the raw body: raw
                    // collections can carry stripped fields or
                    // untrimmed text, so the family record could
                    // diverge from — or be refused beside — the
                    // snapshot it is written with (wave B).
                    const { parseFamilyWealthRecord } = await import('../../packages/models/dist/index.js');
                    const existingFamily = database.getFamilyWealth();
                    const existingLinks = database.getAccountLinks();
                    const familyRecord = parseFamilyWealthRecord(JSON.stringify(
                        deriveFamilyWealthRecord(
                            validatedRestorePayload(body.payload, storedWorkspace?.payload ?? null),
                            existingFamily?.record ?? null)));
                    // Concurrency first: a stale restore must create
                    // nothing — checking only inside restoreWorkspace
                    // meant every stale attempt still wrote a verified
                    // pre-restore backup file before the 409. The
                    // transaction in restoreWorkspace re-checks every
                    // token, so a write racing in after this point
                    // (including a family/links save during the
                    // pre-restore backup) still fails closed, with at
                    // most that one verified backup written.
                    const currentWorkspace = database.getWorkspace();
                    if ((currentWorkspace?.updatedAt ?? null) !== body.expectedUpdatedAt) {
                        throw new WorkspaceConflictError('The SQLite workspace changed since this browser last read it. Review the latest snapshot before restoring over it.');
                    }
                    const statusBefore = database.getStatus();
                    if (Object.hasOwn(body, 'expectedFamilyWealthUpdatedAt')
                        && statusBefore.familyWealthUpdatedAt !== body.expectedFamilyWealthUpdatedAt) {
                        throw new WorkspaceConflictError('The family-wealth record changed since this browser last read it. Review the latest registry before restoring over it.');
                    }
                    if (Object.hasOwn(body, 'expectedAccountLinksUpdatedAt')
                        && statusBefore.accountLinksUpdatedAt !== body.expectedAccountLinksUpdatedAt) {
                        throw new WorkspaceConflictError('The account-links record changed since this browser last read it. Review the latest links before restoring over them.');
                    }
                    if ((existingFamily?.updatedAt ?? null) !== statusBefore.familyWealthUpdatedAt
                        || (existingLinks?.updatedAt ?? null) !== statusBefore.accountLinksUpdatedAt) {
                        throw new WorkspaceConflictError('The family-wealth or account-links record changed while the restore was being prepared. Nothing was restored; review the latest records and retry.');
                    }
                    // Pin both side-record tokens for the restore
                    // transaction: the client's expected tokens when
                    // supplied, otherwise the server tokens read
                    // here, before the pre-restore backup — a
                    // family/links save landing during that
                    // asynchronous backup must refuse the restore,
                    // not be silently overwritten by it (and
                    // possibly absent from that backup).
                    const expectedSideRecords = {
                        familyWealthUpdatedAt: Object.hasOwn(body, 'expectedFamilyWealthUpdatedAt')
                            ? body.expectedFamilyWealthUpdatedAt : statusBefore.familyWealthUpdatedAt,
                        accountLinksUpdatedAt: Object.hasOwn(body, 'expectedAccountLinksUpdatedAt')
                            ? body.expectedAccountLinksUpdatedAt : statusBefore.accountLinksUpdatedAt,
                    };
                    // Preserve the current database as a verified online
                    // backup before replacing it; if that fails the
                    // restore is cancelled with nothing changed. Exempt
                    // from the backup-creation quota (see
                    // createBackupCreationQuota).
                    // A standalone registry or link record can predate the first
                    // snapshot. Online backup requires that snapshot, so replacing
                    // either record here would leave no verified recovery copy.
                    if (!currentWorkspace && (existingFamily || existingLinks)) {
                        throw new WorkspaceConflictError(
                            'Restore cancelled. Save the current workspace with the existing family and account links first so a verified backup can be created.'
                        );
                    }
                    if (currentWorkspace) {
                        const backup = await database.createOnlineBackup();
                        preRestoreBackup = backup.filename;
                    }
                    // Snapshot the five side stores at the same
                    // pre-restore point (A01-C06-03). The workspace
                    // restore does not roll them back — that stays
                    // an explicit offline restore from this bundle —
                    // but the matching recovery point now exists and
                    // is named in the response. Verbatim even if a
                    // current store is corrupt (flagged in its
                    // manifest); a snapshot failure cancels the
                    // restore with nothing changed.
                    sideStorePreRestoreBackup = createSideStoreBackup({
                        storePaths: sideStorePaths,
                        backupDirectory: sideStoreBackupDirectory,
                        kind: 'pre-restore',
                        allowInvalidStores: true,
                    }).id;
                    const restored = database.restoreWorkspace(
                        body.payload, familyRecord, body.expectedUpdatedAt, expectedSideRecords);
                    // The restore has committed: an audit-sink failure
                    // must never turn it into a 500 claiming the
                    // previous snapshot was preserved (wave B).
                    try {
                        audit.record(AUDIT_EVENTS.WORKSPACE_RESTORE, {
                            schemaVersion: restored.schemaVersion,
                            recordCount: restored.collectionCounts.records,
                            accountLinkCount: restored.accountLinkCount,
                            familyLiabilityCount: restored.familyLiabilityCount,
                            updatedAt: restored.updatedAt,
                            preRestoreBackup,
                            sideStorePreRestoreBackup,
                        }, requestId);
                    } catch { /* committed restore stands; audit loss is logged by the sink */ }
                    sendJson(response, 200, {
                        ...restored,
                        preRestoreBackup,
                        sideStorePreRestoreBackup,
                        sideStoresRolledBack: false,
                    });
                } catch (error) {
                    const status = error instanceof WorkspaceConflictError ? 409
                        : error instanceof SideStoreBackupError ? 409
                        : error instanceof WorkspaceValidationError ? 400
                            : error instanceof RangeError ? 400
                                : Number.isInteger(error?.statusCode) ? error.statusCode : 500;
                    sendJson(response, status, {
                        error: status === 500
                            ? 'The workspace could not be restored. The previous database snapshot was preserved.'
                            : error instanceof Error ? error.message : 'The restore request is invalid.',
                        ...(preRestoreBackup ? { preRestoreBackup } : {}),
                        ...(sideStorePreRestoreBackup ? { sideStorePreRestoreBackup } : {}),
                    });
                }
                return;
            }
            if (pathname === '/api/v1/family-wealth' && request.method === 'GET') {
                try {
                    const stored = database.getFamilyWealth();
                    if (!stored) {
                        sendJson(response, 404, { error: 'No family-wealth record has been saved to the local SQLite database yet.' });
                        return;
                    }
                    // Additive provenance object (WP30-08): present
                    // totals with provenance, or suppressed totals
                    // with a named reason — never ₹0 for missing.
                    // Built read-only from the same stored records;
                    // existing fields keep their names and values.
                    let accountLinks;
                    try {
                        accountLinks = getAccountLinks(database).accountLinks;
                    } catch (error) {
                        // Invalid links suppress provenance (named),
                        // they never hide the saved record itself.
                        accountLinks = error instanceof Error ? error : new Error('Saved account links are invalid.');
                    }
                    let workspacePayload;
                    try {
                        workspacePayload = database.getWorkspace()?.payload ?? null;
                    } catch (error) {
                        // A workspace read failure likewise suppresses
                        // provenance with its named cause; it never
                        // turns this read into a 500 hiding the
                        // saved family-wealth record itself.
                        workspacePayload = error instanceof Error ? error : new Error('Saved workspace snapshot could not be read.');
                    }
                    const provenance = await buildFamilyWealthProvenance({
                        stored,
                        workspacePayload,
                        accountLinks,
                    });
                    sendJson(response, 200, { ...stored, provenance });
                } catch {
                    sendJson(response, 500, { error: 'The saved family-wealth record could not be validated. No database data was changed.' });
                }
                return;
            }
            if (pathname === '/api/v1/family-wealth' && request.method === 'PUT') {
                if (!hasJsonContentType(request)) {
                    sendJson(response, 415, { error: 'Content-Type must be application/json.' });
                    return;
                }
                try {
                    const body = await readJsonRequest(request, WORKSPACE_BODY_LIMIT_BYTES);
                    if (!body || typeof body !== 'object' || !Object.hasOwn(body, 'record')
                        || !Object.hasOwn(body, 'expectedUpdatedAt')
                        || !(body.expectedUpdatedAt === null || (typeof body.expectedUpdatedAt === 'string' && Number.isFinite(Date.parse(body.expectedUpdatedAt))))) {
                        sendJson(response, 400, { error: 'Request must include a family-wealth record and its last-read database timestamp (or null when no record exists).' });
                        return;
                    }
                    // Strict model validation: the record is parsed from
                    // its JSON form and never repaired. The models dist is
                    // loaded lazily like the backtesting dist so a missing
                    // build fails this route, not server startup.
                    const { parseFamilyWealthRecord } = await import('../../packages/models/dist/index.js');
                    const record = parseFamilyWealthRecord(JSON.stringify(body.record));
                    const saved = database.saveFamilyWealth(record, body.expectedUpdatedAt);
                    audit.record(AUDIT_EVENTS.FAMILY_WEALTH_SAVE, {
                        updatedAt: saved.updatedAt, memberCount: saved.memberCount,
                        accountCount: saved.accountCount, liabilityCount: saved.liabilityCount,
                    }, requestId);
                    sendJson(response, 200, saved);
                } catch (error) {
                    const status = error instanceof WorkspaceConflictError ? 409
                        : error instanceof WorkspaceValidationError ? 400
                            : error instanceof RangeError ? 400
                            : Number.isInteger(error?.statusCode) ? error.statusCode : 500;
                    sendJson(response, status, {
                        error: status === 500
                            ? 'The family-wealth record could not be saved to SQLite. The previous database record was preserved.'
                            : error instanceof Error ? error.message : 'The family-wealth request is invalid.'
                    });
                }
                return;
            }
            if (pathname === '/api/v1/account-links' && request.method === 'GET') {
                try {
                    sendJson(response, 200, getAccountLinks(database));
                } catch {
                    sendJson(response, 500, { error: 'The saved account links could not be validated. No database data was changed.' });
                }
                return;
            }
            if (pathname === '/api/v1/account-links' && request.method === 'PUT') {
                if (!hasJsonContentType(request)) {
                    sendJson(response, 415, { error: 'Content-Type must be application/json.' });
                    return;
                }
                try {
                    const body = await readJsonRequest(request, WORKSPACE_BODY_LIMIT_BYTES);
                    if (!body || typeof body !== 'object' || !Object.hasOwn(body, 'accountLinks')
                        || !Object.hasOwn(body, 'expectedUpdatedAt')
                        || !(body.expectedUpdatedAt === null || (typeof body.expectedUpdatedAt === 'string' && Number.isFinite(Date.parse(body.expectedUpdatedAt))))) {
                        sendJson(response, 400, { error: 'Request must include the account link collection and its last-read database timestamp (or null when no record exists).' });
                        return;
                    }
                    // Strict collection validation + extend-only merge
                    // in the repository; a stale browser cannot drop
                    // a tombstone another tab recorded.
                    const saved = saveAccountLinks(database, body.accountLinks, body.expectedUpdatedAt);
                    audit.record(AUDIT_EVENTS.ACCOUNT_LINKS_SAVE, {
                        updatedAt: saved.updatedAt, accountLinkCount: saved.accountLinkCount,
                        linkedCount: saved.linkedCount,
                    }, requestId);
                    sendJson(response, 200, saved);
                } catch (error) {
                    const status = error instanceof WorkspaceConflictError ? 409
                        : error instanceof WorkspaceValidationError ? 400
                            : error instanceof RangeError ? 400
                                : Number.isInteger(error?.statusCode) ? error.statusCode : 500;
                    sendJson(response, status, {
                        error: status === 500
                            ? 'The account links could not be saved to SQLite. The previous database record was preserved.'
                            : error instanceof Error ? error.message : 'The account-links request is invalid.'
                    });
                }
                return;
            }
            if (pathname.startsWith('/api/v1/ledger/')) {
                // Ledger collections (Mission 8, P0): import templates,
                // the pending-review queue and the reconciliation
                // history. All writes go through the repository in
                // `ledger-persistence.mjs` and the workspace's
                // optimistic-concurrency contract (`expectedUpdatedAt`
                // -> 409 on a stale write). Reads return empty
                // collections with `updatedAt: null` before the first
                // workspace save, so the browser can hydrate from them.
                const ledgerError = (error, fallback = WORKSPACE_SAVE_UNCONFIRMED) => {
                    const status = error instanceof WorkspaceConflictError ? 409
                        : error instanceof WorkspaceValidationError ? 400
                            : error instanceof RangeError ? 400
                            : Number.isInteger(error?.statusCode) ? error.statusCode : 500;
                    sendJson(response, status, {
                        error: status === 500 ? fallback : error instanceof Error ? error.message : 'The ledger request is invalid.',
                    });
                };
                const validExpectedUpdatedAt = (body) => body && typeof body === 'object'
                    && Object.hasOwn(body, 'expectedUpdatedAt')
                    && (body.expectedUpdatedAt === null || (typeof body.expectedUpdatedAt === 'string' && Number.isFinite(Date.parse(body.expectedUpdatedAt))));
                if (request.method === 'GET' && pathname === '/api/v1/ledger/collections') {
                    try {
                        sendJson(response, 200, getLedgerCollections(database));
                    } catch {
                        sendJson(response, 500, { error: 'The saved ledger collections could not be read. No database data was changed.' });
                    }
                    return;
                }
                if (request.method === 'GET' && pathname === '/api/v1/ledger/templates') {
                    try {
                        const { templates, updatedAt } = getLedgerCollections(database);
                        sendJson(response, 200, { templates, updatedAt });
                    } catch {
                        sendJson(response, 500, { error: 'The saved ledger templates could not be read. No database data was changed.' });
                    }
                    return;
                }
                if (request.method === 'GET' && pathname === '/api/v1/ledger/pending-review') {
                    try {
                        const { pendingReviewItems, updatedAt } = getLedgerCollections(database);
                        sendJson(response, 200, { items: pendingReviewItems, updatedAt });
                    } catch {
                        sendJson(response, 500, { error: 'The saved pending-review queue could not be read. No database data was changed.' });
                    }
                    return;
                }
                if (request.method === 'GET' && pathname === '/api/v1/ledger/reconciliation-history') {
                    try {
                        const { reconciliationEntries, updatedAt } = getLedgerCollections(database);
                        sendJson(response, 200, { entries: reconciliationEntries, updatedAt });
                    } catch {
                        sendJson(response, 500, { error: 'The saved reconciliation history could not be read. No database data was changed.' });
                    }
                    return;
                }
                if (request.method === 'POST' && pathname === '/api/v1/ledger/templates') {
                    if (!hasJsonContentType(request)) {
                        sendJson(response, 415, { error: 'Content-Type must be application/json.' });
                        return;
                    }
                    try {
                        const body = await readJsonRequest(request);
                        if (!validExpectedUpdatedAt(body) || !Object.hasOwn(body, 'template')) {
                            sendJson(response, 400, { error: 'Request must include a ledger import template and its last-read database timestamp (or null when no snapshot exists).' });
                            return;
                        }
                        const saved = await createLedgerTemplate(database, body.template, body.expectedUpdatedAt);
                        recordWorkspaceCommit(AUDIT_EVENTS.LEDGER_TEMPLATE_CREATE, { templateId: saved.template.templateId, updatedAt: saved.updatedAt }, requestId);
                        sendJson(response, 200, saved);
                    } catch (error) {
                        ledgerError(error);
                    }
                    return;
                }
                const templateUpdate = pathname.match(/^\/api\/v1\/ledger\/templates\/([^/]+)$/);
                if (request.method === 'PUT' && templateUpdate) {
                    if (!hasJsonContentType(request)) {
                        sendJson(response, 415, { error: 'Content-Type must be application/json.' });
                        return;
                    }
                    try {
                        const body = await readJsonRequest(request);
                        if (!validExpectedUpdatedAt(body) || !Object.hasOwn(body, 'changes')) {
                            sendJson(response, 400, { error: 'Request must include template changes and its last-read database timestamp (or null when no snapshot exists).' });
                            return;
                        }
                        const saved = await updateLedgerTemplate(database, decodeURIComponent(templateUpdate[1]), body.changes, body.expectedUpdatedAt);
                        recordWorkspaceCommit(AUDIT_EVENTS.LEDGER_TEMPLATE_UPDATE, { templateId: saved.template.templateId, updatedAt: saved.updatedAt }, requestId);
                        sendJson(response, 200, saved);
                    } catch (error) {
                        ledgerError(error);
                    }
                    return;
                }
                if (request.method === 'POST' && pathname === '/api/v1/ledger/pending-review') {
                    if (!hasJsonContentType(request)) {
                        sendJson(response, 415, { error: 'Content-Type must be application/json.' });
                        return;
                    }
                    try {
                        const body = await readJsonRequest(request);
                        if (!validExpectedUpdatedAt(body) || !Object.hasOwn(body, 'item')) {
                            sendJson(response, 400, { error: 'Request must include a pending-review item and its last-read database timestamp (or null when no snapshot exists).' });
                            return;
                        }
                        const saved = await createPendingReviewItem(database, body.item, body.expectedUpdatedAt);
                        recordWorkspaceCommit(AUDIT_EVENTS.LEDGER_PENDING_REVIEW_CREATE, { itemId: saved.item.itemId, updatedAt: saved.updatedAt }, requestId);
                        sendJson(response, 200, saved);
                    } catch (error) {
                        ledgerError(error);
                    }
                    return;
                }
                const pendingTransition = pathname.match(/^\/api\/v1\/ledger\/pending-review\/([^/]+)\/(approve|reject|withdraw)$/);
                if (request.method === 'POST' && pendingTransition) {
                    if (!hasJsonContentType(request)) {
                        sendJson(response, 415, { error: 'Content-Type must be application/json.' });
                        return;
                    }
                    try {
                        const body = await readJsonRequest(request);
                        if (!validExpectedUpdatedAt(body) || typeof body.by !== 'string') {
                            sendJson(response, 400, { error: 'Request must include the reviewer and the last-read database timestamp (or null when no snapshot exists).' });
                            return;
                        }
                        const saved = await transitionPendingReviewItem(database, decodeURIComponent(pendingTransition[1]), pendingTransition[2], { by: body.by, note: body.note, at: body.at }, body.expectedUpdatedAt);
                        recordWorkspaceCommit(AUDIT_EVENTS.LEDGER_PENDING_REVIEW_TRANSITION, { itemId: saved.item.itemId, action: pendingTransition[2], status: saved.item.status, updatedAt: saved.updatedAt }, requestId);
                        sendJson(response, 200, saved);
                    } catch (error) {
                        ledgerError(error);
                    }
                    return;
                }
                if (request.method === 'POST' && pathname === '/api/v1/ledger/pending-review/commit') {
                    if (!hasJsonContentType(request)) {
                        sendJson(response, 415, { error: 'Content-Type must be application/json.' });
                        return;
                    }
                    try {
                        const body = await readJsonRequest(request);
                        if (!validExpectedUpdatedAt(body) || typeof body.committedBy !== 'string') {
                            sendJson(response, 400, { error: 'Request must include the committer and the last-read database timestamp (or null when no snapshot exists).' });
                            return;
                        }
                        const saved = await commitPendingReviewItems(database, { committedBy: body.committedBy, note: body.note }, body.expectedUpdatedAt);
                        recordWorkspaceCommit(AUDIT_EVENTS.LEDGER_PENDING_REVIEW_COMMIT, { committedCount: saved.committed.length, rejectedCount: saved.rejected.length, updatedAt: saved.updatedAt }, requestId);
                        sendJson(response, 200, saved);
                    } catch (error) {
                        ledgerError(error);
                    }
                    return;
                }
                if (request.method === 'GET' && pathname === '/api/v1/ledger/corporate-actions') {
                    try {
                        const { records, updatedAt } = getCorporateActions(database);
                        sendJson(response, 200, { records, updatedAt });
                    } catch {
                        sendJson(response, 500, { error: 'The saved corporate-action evidence could not be read. No database data was changed.' });
                    }
                    return;
                }
                if (request.method === 'GET' && pathname === '/api/v1/ledger/corporate-actions/preview') {
                    try {
                        const asOf = new URL(request.url ?? '/', 'http://127.0.0.1').searchParams.get('asOf') ?? undefined;
                        const preview = await previewCorporateActions(database, asOf);
                        sendJson(response, 200, preview);
                    } catch (error) {
                        ledgerError(error, 'The corporate-action preview could not be computed. No database data was changed.');
                    }
                    return;
                }
                if (request.method === 'POST' && pathname === '/api/v1/ledger/corporate-actions') {
                    if (!hasJsonContentType(request)) {
                        sendJson(response, 415, { error: 'Content-Type must be application/json.' });
                        return;
                    }
                    try {
                        const body = await readJsonRequest(request);
                        if (!validExpectedUpdatedAt(body) || !Object.hasOwn(body, 'record')) {
                            sendJson(response, 400, { error: 'Request must include a corporate-action evidence record and its last-read database timestamp (or null when no snapshot exists).' });
                            return;
                        }
                        const saved = await createCorporateAction(database, body.record, body.expectedUpdatedAt);
                        recordWorkspaceCommit(AUDIT_EVENTS.LEDGER_CORPORATE_ACTION_CREATE, { recordId: saved.record.id, eventId: saved.record.eventId, updatedAt: saved.updatedAt }, requestId);
                        sendJson(response, 200, saved);
                    } catch (error) {
                        ledgerError(error);
                    }
                    return;
                }
                const corporateActionTransition = pathname.match(/^\/api\/v1\/ledger\/corporate-actions\/([^/]+)\/(confirm|mark-ambiguous|mark-invalid)$/);
                if (request.method === 'POST' && corporateActionTransition) {
                    if (!hasJsonContentType(request)) {
                        sendJson(response, 415, { error: 'Content-Type must be application/json.' });
                        return;
                    }
                    try {
                        const body = await readJsonRequest(request);
                        if (!validExpectedUpdatedAt(body) || typeof body.by !== 'string') {
                            sendJson(response, 400, { error: 'Request must include the reviewer and the last-read database timestamp (or null when no snapshot exists).' });
                            return;
                        }
                        const saved = await transitionCorporateAction(database, decodeURIComponent(corporateActionTransition[1]), corporateActionTransition[2], { by: body.by, note: body.note, at: body.at }, body.expectedUpdatedAt);
                        recordWorkspaceCommit(AUDIT_EVENTS.LEDGER_CORPORATE_ACTION_TRANSITION, { recordId: saved.record.id, action: corporateActionTransition[2], status: saved.record.validationStatus, updatedAt: saved.updatedAt }, requestId);
                        sendJson(response, 200, saved);
                    } catch (error) {
                        ledgerError(error);
                    }
                    return;
                }
                if (request.method === 'POST' && pathname === '/api/v1/ledger/reconciliation-history') {
                    if (!hasJsonContentType(request)) {
                        sendJson(response, 415, { error: 'Content-Type must be application/json.' });
                        return;
                    }
                    try {
                        const body = await readJsonRequest(request);
                        if (!validExpectedUpdatedAt(body) || !Object.hasOwn(body, 'entry')) {
                            sendJson(response, 400, { error: 'Request must include a reconciliation history entry and its last-read database timestamp (or null when no snapshot exists).' });
                            return;
                        }
                        const saved = await appendReconciliationHistoryEntry(database, body.entry, body.expectedUpdatedAt);
                        recordWorkspaceCommit(AUDIT_EVENTS.LEDGER_RECONCILIATION_HISTORY_APPEND, { entryId: saved.entry.entryId, updatedAt: saved.updatedAt }, requestId);
                        sendJson(response, 200, saved);
                    } catch (error) {
                        ledgerError(error);
                    }
                    return;
                }

                if (request.method === 'GET' && pathname === '/api/v1/ledger/import-sessions') {
                    try {
                        sendJson(response, 200, await listImportSessions(database));
                    } catch (error) {
                        ledgerError(error, 'The saved ledger import sessions could not be read. No database data was changed.');
                    }
                    return;
                }
                if (request.method === 'POST' && pathname === '/api/v1/ledger/import-sessions/preview') {
                    if (!hasJsonContentType(request)) {
                        sendJson(response, 415, { error: 'Content-Type must be application/json.' });
                        return;
                    }
                    try {
                        const body = await readJsonRequest(request, LEDGER_IMPORT_BODY_LIMIT_BYTES);
                        if (!validExpectedUpdatedAt(body) || typeof body.sessionId !== 'string') {
                            sendJson(response, 400, { error: 'Request must include an import session id, source name, format, file content and the last-read database timestamp (or null when no snapshot exists).' });
                            return;
                        }
                        const { expectedUpdatedAt, ...sessionBody } = body;
                        const saved = await createImportSession(database, sessionBody, expectedUpdatedAt);
                        recordWorkspaceCommit(AUDIT_EVENTS.LEDGER_IMPORT_SESSION_CREATE, { sessionId: saved.session.sessionId, format: saved.session.format, sourceRowCount: saved.session.sourceRowCount, updatedAt: saved.updatedAt }, requestId);
                        sendJson(response, 200, saved);
                    } catch (error) {
                        ledgerError(error);
                    }
                    return;
                }
                const outcomeReportsRead = pathname.match(/^\/api\/v1\/ledger\/import-sessions\/([^/]+)\/outcome-reports(?:\/([^/]+))?$/);
                if (request.method === 'GET' && outcomeReportsRead) {
                    try {
                        sendJson(response, 200, await getImportSessionOutcomeReports(
                            database,
                            decodeURIComponent(outcomeReportsRead[1]),
                            outcomeReportsRead[2] === undefined ? null : decodeURIComponent(outcomeReportsRead[2]),
                        ));
                    } catch (error) {
                        ledgerError(error, 'The saved import outcome reports could not be read. No database data was changed.');
                    }
                    return;
                }
                const importSessionRead = pathname.match(/^\/api\/v1\/ledger\/import-sessions\/([^/]+)$/);
                if (request.method === 'GET' && importSessionRead) {
                    try {
                        sendJson(response, 200, await getImportSession(database, decodeURIComponent(importSessionRead[1])));
                    } catch (error) {
                        ledgerError(error, 'The saved ledger import session could not be read. No database data was changed.');
                    }
                    return;
                }
                const importSessionAction = pathname.match(/^\/api\/v1\/ledger\/import-sessions\/([^/]+)\/(commit|resume)$/);
                if (request.method === 'POST' && importSessionAction) {
                    if (!hasJsonContentType(request)) {
                        sendJson(response, 415, { error: 'Content-Type must be application/json.' });
                        return;
                    }
                    try {
                        const body = await readJsonRequest(request, LEDGER_IMPORT_BODY_LIMIT_BYTES);
                        if (!validExpectedUpdatedAt(body)) {
                            sendJson(response, 400, { error: 'Request must include the last-read database timestamp (or null when no snapshot exists).' });
                            return;
                        }
                        const { expectedUpdatedAt, ...options } = body;
                        const sessionId = decodeURIComponent(importSessionAction[1]);
                        const action = importSessionAction[2];
                        const saved = action === 'commit'
                            ? await commitImportSession(database, sessionId, options, expectedUpdatedAt)
                            : await resumeImportSession(database, sessionId, options, expectedUpdatedAt);
                        recordWorkspaceCommit(
                            action === 'commit' ? AUDIT_EVENTS.LEDGER_IMPORT_SESSION_COMMIT : AUDIT_EVENTS.LEDGER_IMPORT_SESSION_RESUME,
                            { sessionId, status: saved.session.status, committedCount: saved.report.committedCount, alreadyCommittedCount: saved.report.alreadyCommittedCount, remainingEligibleCount: saved.session.counts.remainingEligibleCount, updatedAt: saved.updatedAt },
                            requestId,
                        );
                        sendJson(response, 200, saved);
                    } catch (error) {
                        ledgerError(error);
                    }
                    return;
                }

                if (request.method === 'GET' && pathname === '/api/v1/ledger/reconciliation') {
                    try {
                        sendJson(response, 200, await getReconciliationState(database));
                    } catch (error) {
                        ledgerError(error, 'The saved reconciliation runs and correction proposals could not be read. No database data was changed.');
                    }
                    return;
                }
                if (request.method === 'POST' && pathname === '/api/v1/ledger/reconciliation/run') {
                    if (!hasJsonContentType(request)) {
                        sendJson(response, 415, { error: 'Content-Type must be application/json.' });
                        return;
                    }
                    try {
                        const body = await readJsonRequest(request);
                        if (!validExpectedUpdatedAt(body) || typeof body.statementId !== 'string' || typeof body.checkedBy !== 'string') {
                            sendJson(response, 400, { error: 'Request must include the statement id, who checked it, and the last-read database timestamp (or null when no snapshot exists).' });
                            return;
                        }
                        const { expectedUpdatedAt, ...runBody } = body;
                        const saved = await runStatementReconciliation(database, runBody, expectedUpdatedAt);
                        recordWorkspaceCommit(AUDIT_EVENTS.LEDGER_RECONCILIATION_RUN, { runId: saved.run.runId, statementId: saved.run.statementId, status: saved.run.status, created: saved.created, matchedCount: saved.run.counts.matched, findingCount: saved.run.rows.length - saved.run.counts.matched, updatedAt: saved.updatedAt }, requestId);
                        sendJson(response, 200, saved);
                    } catch (error) {
                        ledgerError(error);
                    }
                    return;
                }
                const reconciliationProposal = pathname.match(/^\/api\/v1\/ledger\/reconciliation\/runs\/([^/]+)\/proposals$/);
                if (request.method === 'POST' && reconciliationProposal) {
                    if (!hasJsonContentType(request)) {
                        sendJson(response, 415, { error: 'Content-Type must be application/json.' });
                        return;
                    }
                    try {
                        const body = await readJsonRequest(request);
                        if (!validExpectedUpdatedAt(body) || typeof body.createdBy !== 'string') {
                            sendJson(response, 400, { error: 'Request must include who generated the proposal, the finding row identity, and the last-read database timestamp (or null when no snapshot exists).' });
                            return;
                        }
                        const { expectedUpdatedAt, ...proposalBody } = body;
                        const runId = decodeURIComponent(reconciliationProposal[1]);
                        const saved = await generateCorrectionProposal(database, runId, proposalBody, expectedUpdatedAt);
                        recordWorkspaceCommit(AUDIT_EVENTS.LEDGER_CORRECTION_PROPOSAL_GENERATE, { runId, proposalId: saved.proposal.proposalId, action: saved.proposal.action, status: saved.proposal.status, created: saved.created, updatedAt: saved.updatedAt }, requestId);
                        sendJson(response, 200, saved);
                    } catch (error) {
                        ledgerError(error);
                    }
                    return;
                }

                const amountDiscrepancyProposal = pathname.match(/^\/api\/v1\/ledger\/finding-evidence\/([^/]+)\/correction-proposal$/);
                if (request.method === 'POST' && amountDiscrepancyProposal) {
                    if (!hasJsonContentType(request)) {
                        sendJson(response, 415, { error: 'Content-Type must be application/json.' });
                        return;
                    }
                    try {
                        const body = await readJsonRequest(request);
                        if (!validExpectedUpdatedAt(body) || typeof body.createdBy !== 'string' || !body.attachment) {
                            sendJson(response, 400, { error: 'Request must include who recorded the owner selection, the evidence attachment carrying it, and the last-read database timestamp (or null when no snapshot exists).' });
                            return;
                        }
                        const { expectedUpdatedAt, ...proposalBody } = body;
                        const attachmentId = decodeURIComponent(amountDiscrepancyProposal[1]);
                        const saved = await generateAmountDiscrepancyCorrectionProposal(database, attachmentId, proposalBody, expectedUpdatedAt);
                        recordWorkspaceCommit(AUDIT_EVENTS.LEDGER_CORRECTION_PROPOSAL_GENERATE, { attachmentId, proposalId: saved.proposal.proposalId, action: saved.proposal.action, status: saved.proposal.status, created: saved.created, updatedAt: saved.updatedAt }, requestId);
                        sendJson(response, 200, saved);
                    } catch (error) {
                        ledgerError(error);
                    }
                    return;
                }
                const acknowledgedReconciliation = pathname.match(/^\/api\/v1\/ledger\/finding-evidence\/([^/]+)\/acknowledged-reconciliation$/);
                if (request.method === 'POST' && acknowledgedReconciliation) {
                    if (!hasJsonContentType(request)) {
                        sendJson(response, 415, { error: 'Content-Type must be application/json.' });
                        return;
                    }
                    try {
                        const body = await readJsonRequest(request);
                        if (!validExpectedUpdatedAt(body) || typeof body.acknowledgedBy !== 'string' || !body.attachment) {
                            sendJson(response, 400, { error: 'Request must include who recorded the owner selection, the evidence attachment carrying the acknowledged record, and the last-read database timestamp (or null when no snapshot exists).' });
                            return;
                        }
                        const { expectedUpdatedAt, ...acknowledgementBody } = body;
                        const attachmentId = decodeURIComponent(acknowledgedReconciliation[1]);
                        const saved = await recordAcknowledgedKeepLedgerReconciliation(database, attachmentId, acknowledgementBody, expectedUpdatedAt);
                        recordWorkspaceCommit(AUDIT_EVENTS.LEDGER_ACKNOWLEDGED_RECONCILIATION, { attachmentId, recordId: saved.acknowledgedReconciliation.recordId, created: saved.created, updatedAt: saved.updatedAt }, requestId);
                        sendJson(response, 200, saved);
                    } catch (error) {
                        ledgerError(error);
                    }
                    return;
                }
                if (request.method === 'GET' && pathname === '/api/v1/ledger/correction-proposals') {
                    try {
                        sendJson(response, 200, await listCorrectionProposals(database));
                    } catch (error) {
                        ledgerError(error, 'The saved correction proposals could not be read. No database data was changed.');
                    }
                    return;
                }
                if (request.method === 'POST' && pathname === '/api/v1/ledger/correction-proposals/import') {
                    if (!hasJsonContentType(request)) {
                        sendJson(response, 415, { error: 'Content-Type must be application/json.' });
                        return;
                    }
                    try {
                        const body = await readJsonRequest(request);
                        if (!validExpectedUpdatedAt(body) || !Object.hasOwn(body, 'log')) {
                            sendJson(response, 400, { error: 'Request must include a correction proposal log and the last-read database timestamp (or null when no snapshot exists).' });
                            return;
                        }
                        const saved = await importCorrectionProposalLog(database, { log: body.log }, body.expectedUpdatedAt);
                        recordWorkspaceCommit(AUDIT_EVENTS.LEDGER_CORRECTION_PROPOSAL_IMPORT, { addedCount: saved.added, proposalCount: saved.proposals.length, updatedAt: saved.updatedAt }, requestId);
                        sendJson(response, 200, saved);
                    } catch (error) {
                        ledgerError(error);
                    }
                    return;
                }
                const correctionProposalTransition = pathname.match(/^\/api\/v1\/ledger\/correction-proposals\/([^/]+)\/(approve|reject|withdraw)$/);
                if (request.method === 'POST' && correctionProposalTransition) {
                    if (!hasJsonContentType(request)) {
                        sendJson(response, 415, { error: 'Content-Type must be application/json.' });
                        return;
                    }
                    try {
                        const body = await readJsonRequest(request);
                        if (!validExpectedUpdatedAt(body) || typeof body.by !== 'string') {
                            sendJson(response, 400, { error: 'Request must include the reviewer and the last-read database timestamp (or null when no snapshot exists).' });
                            return;
                        }
                        const proposalId = decodeURIComponent(correctionProposalTransition[1]);
                        const saved = await transitionCorrectionProposal(database, proposalId, correctionProposalTransition[2], { by: body.by, note: body.note }, body.expectedUpdatedAt);
                        recordWorkspaceCommit(AUDIT_EVENTS.LEDGER_CORRECTION_PROPOSAL_TRANSITION, { proposalId, action: correctionProposalTransition[2], status: saved.proposal.status, updatedAt: saved.updatedAt }, requestId);
                        sendJson(response, 200, saved);
                    } catch (error) {
                        ledgerError(error);
                    }
                    return;
                }
                const correctionProposalApply = pathname.match(/^\/api\/v1\/ledger\/correction-proposals\/([^/]+)\/apply$/);
                if (request.method === 'POST' && correctionProposalApply) {
                    if (!hasJsonContentType(request)) {
                        sendJson(response, 415, { error: 'Content-Type must be application/json.' });
                        return;
                    }
                    try {
                        const body = await readJsonRequest(request);
                        if (!validExpectedUpdatedAt(body) || typeof body.appliedBy !== 'string') {
                            sendJson(response, 400, { error: 'Request must include who applied the proposal and the last-read database timestamp (or null when no snapshot exists).' });
                            return;
                        }
                        const { expectedUpdatedAt, ...options } = body;
                        const proposalId = decodeURIComponent(correctionProposalApply[1]);
                        const saved = await applyCorrectionProposal(database, proposalId, options, expectedUpdatedAt);
                        recordWorkspaceCommit(AUDIT_EVENTS.LEDGER_CORRECTION_PROPOSAL_APPLY, { proposalId, appliedTransactionId: saved.appliedTransactionId, status: saved.proposal.status, updatedAt: saved.updatedAt }, requestId);
                        sendJson(response, 200, saved);
                    } catch (error) {
                        ledgerError(error);
                    }
                    return;
                }
                sendJson(response, 404, { error: 'Unknown ledger endpoint.' });
                return;
            }
            sendJson(response, 404, { error: 'Unknown local database endpoint.' });
            return;
        }

        if (request.method !== 'GET' && request.method !== 'HEAD') {
            response.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
            response.end(request.method === 'HEAD' ? undefined : 'Method not allowed\n');
            return;
        }

        // Static files carry no household data and stay ungated by the
        // operator token (design §5), but a non-loopback Host means a
        // DNS-rebinding name resolved to this server; refuse it the
        // same way API routes do instead of serving the dashboard.
        const staticHost = request.headers.host;
        let staticHostname;
        try { staticHostname = new URL('http://' + staticHost).hostname; } catch { staticHostname = ''; }
        if (!isLoopbackHostname(staticHostname)) {
            response.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
            response.end(request.method === 'HEAD' ? undefined : 'Forbidden\n');
            return;
        }

        const relativePath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
        const requestedPath = resolve(root, relativePath);
        if (requestedPath !== root && !requestedPath.startsWith(`${root}${sep}`)) {
            response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            response.end(request.method === 'HEAD' ? undefined : 'Not found\n');
            return;
        }

        // Test files, fixtures and dotfiles are never dashboard
        // assets; do not serve them even though they sit under the
        // dashboard root. Matched case-insensitively here and again
        // on the resolved real path below (symlinks).
        if (isExcludedStaticRelativePath(relativePath)) {
            response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            response.end(request.method === 'HEAD' ? undefined : 'Not found\n');
            return;
        }

        let contentType = contentTypes.get(extname(requestedPath).toLowerCase());
        if (!contentType) {
            response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            response.end(request.method === 'HEAD' ? undefined : 'Not found\n');
            return;
        }

        try {
            const actualPath = await realpath(requestedPath);
            if (actualPath !== root && !actualPath.startsWith(`${root}${sep}`)) {
                response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
                response.end(request.method === 'HEAD' ? undefined : 'Not found\n');
                return;
            }
            // The exclusion follows the file, not the requested
            // name: symlinks into tests/, to a *.test.js file or to
            // a dotfile resolve to an excluded real path.
            if (isExcludedStaticRelativePath(relative(root, actualPath))) {
                response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
                response.end(request.method === 'HEAD' ? undefined : 'Not found\n');
                return;
            }
            // Content type follows the real file too, so a symlink
            // cannot relabel one asset type as another.
            contentType = contentTypes.get(extname(actualPath).toLowerCase());
            if (!contentType) {
                response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
                response.end(request.method === 'HEAD' ? undefined : 'Not found\n');
                return;
            }

            const metadata = await stat(actualPath);
            if (!metadata.isFile()) {
                response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
                response.end(request.method === 'HEAD' ? undefined : 'Not found\n');
                return;
            }

            const body = await readFile(actualPath);
            response.writeHead(200, {
                'Content-Length': body.byteLength,
                'Content-Type': contentType
            });
            response.end(request.method === 'HEAD' ? undefined : body);
        } catch (error) {
            const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
            const status = code === 'ENOENT' || code === 'ENOTDIR' ? 404 : 500;
            response.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
            const body = status === 404
                ? (isGeneratedRuntimePath(relativePath)
                    ? 'Not found: generated dashboard runtime module is missing. Run `pnpm build` and then `node scripts/dashboard/prepare-calculators.mjs` to regenerate it.\n'
                    : 'Not found\n')
                : 'Internal server error\n';
            response.end(request.method === 'HEAD' ? undefined : body);
        }
    };
    // Correlation-id + request-logging wrapper. The id is set on every
    // response (success or error) so an operator can match a reported
    // failure to the server log; error bodies are unchanged. An
    // uncaught throw in a route handler answers a generic 500 instead
    // of rejecting the request listener and taking the server down.
    const server = createServer((request, response) => {
        const requestId = newRequestId(request);
        response.setHeader(REQUEST_ID_HEADER, requestId);
        const startedAt = Date.now();
        let path = '/';
        try { path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname; } catch { path = '/'; }
        handleRequest(request, response, requestId).then(() => {
            const durationMs = Date.now() - startedAt;
            requestMetrics.record({ status: response.statusCode, durationMs });
            logRequest(logger, {
                requestId, method: request.method, path,
                status: response.statusCode, durationMs,
            });
        }).catch(() => {
            logger.error('http.uncaught', { requestId, method: request.method, path });
            if (!response.headersSent) {
                sendJson(response, 500, { error: 'Internal server error' });
            }
        });
    });
    // Explicit connection bounds instead of Node defaults: headers
    // must complete promptly (slow-loris), idle keep-alive sockets
    // close quickly, and total request time stays bounded while
    // still allowing the largest local import/backup bodies.
    server.headersTimeout = 30_000;
    server.requestTimeout = 300_000;
    server.keepAliveTimeout = 5_000;
    server.maxConnections = 128;
    if (database || backtestWorkspace || runWorkspace) server.once('close', () => { database?.close(); backtestWorkspace?.close(); runWorkspace?.close(); });
    // WP30-17B timer lifecycle: start when listening (first tick
    // start + 1h, no start-up burst; a persisted owner pause
    // schedules nothing), stop when the server closes — graceful
    // shutdown drains through server.close(), so the timer stops
    // with it and its unrefed handle never holds the process past
    // drain. stop() never clears a persisted pause.
    if (committeeAutomationService?.automationConfigured
        && typeof committeeAutomationService.startAutomationTimer === 'function') {
        server.once('listening', () => { void committeeAutomationService.startAutomationTimer(); });
        server.once('close', () => { committeeAutomationService.stopAutomationTimer?.(); });
    }
    // Exposed for startDashboardServer's eager fail-closed init and
    // for tests; null when workforce storage is not configured.
    server.workforceService = workforceService;
    server.committeeAutomationService = committeeAutomationService;
    return server;
}

export async function startDashboardServer(options = {}) {
    const port = options.port ?? parsePort();
    const rootDirectory = options.rootDirectory ?? dashboardRoot;
    const databasePath = options.databasePath ?? resolveDatabasePath();
    const output = options.output ?? process.stdout;
    let backtestWorkspace = options.backtestWorkspace ?? null;
    let backtestBackupDirectory = options.backtestBackupDirectory ?? null;
    let createBacktestBackup = options.createBacktestBackup ?? null;
    let restoreBacktestBackup = options.restoreBacktestBackup ?? null;
    let runBacktest = options.runBacktest ?? null;
    let runWorkspace = options.runWorkspace ?? null;
    let paperPortfolioStore = options.paperPortfolioStore ?? null;
    let paperPortfolioStateFile = options.paperPortfolioStateFile ?? null;
    let researchWatchlistStore = options.researchWatchlistStore ?? null;
    if (!backtestWorkspace && process.env['PFO_BACKTESTING_ENABLED'] === 'true') {
        const { BacktestDatasetWorkspace, BacktestRunWorkspace, resolveBacktestStoragePaths, runSimulation } = await import('../../packages/backtesting/dist/index.js');
        runBacktest = runBacktest ?? ((input) => runSimulation(input));
        const storagePaths = resolveBacktestStoragePaths();
        backtestWorkspace = BacktestDatasetWorkspace.open();
        runWorkspace = runWorkspace ?? BacktestRunWorkspace.open();
        const configuredBackupDirectory = process.env['PFO_BACKTEST_BACKUP_DIRECTORY'];
        if (configuredBackupDirectory !== undefined && !isAbsolute(configuredBackupDirectory)) { backtestWorkspace.close(); throw new Error('PFO_BACKTEST_BACKUP_DIRECTORY must be an absolute path.'); }
        backtestBackupDirectory = backtestBackupDirectory ?? configuredBackupDirectory ?? join(dirname(storagePaths.artifactDirectory), 'backtesting-backups');
        createBacktestBackup = createBacktestBackup ?? ((destination) => backtestWorkspace.createBackup(destination));
        restoreBacktestBackup = restoreBacktestBackup ?? (async (backupId) => {
            const generationId = randomUUID();
            const catalogPath = join(dirname(storagePaths.catalogPath), '..', 'backtesting-catalog-restores', generationId, 'catalog.sqlite');
            const artifactDirectory = join(dirname(storagePaths.artifactDirectory), 'backtesting-artifact-restores', generationId);
            const accountIntegrationDirectory = join(dirname(storagePaths.artifactDirectory), 'account-integration-restores', generationId);
            const restored = await BacktestDatasetWorkspace.restoreBackup(join(backtestBackupDirectory, backupId), { env: { ...process.env, PFO_BACKTEST_CATALOG_PATH: catalogPath, PFO_BACKTEST_ARTIFACT_DIRECTORY: artifactDirectory, PFO_ACCOUNT_INTEGRATION_DIRECTORY: accountIntegrationDirectory } });
            let accountDocsRestored;
            try { const integrity = await restored.checkIntegrity(); if (!integrity.ok) throw new Error('Restored candidate failed its final integrity check.'); accountDocsRestored = integrity.accountIntegration.present; } finally { restored.close(); }
            const quotePowerShell = (value) => "'" + value.replaceAll("'", "''") + "'";
            const quoteBash = (value) => "'" + value.replaceAll("'", "'\\''") + "'";
            return { backupId, catalogPath, artifactDirectory, verified: true,
                ...(accountDocsRestored ? { accountIntegrationDirectory } : {}),
                powershell: '$env:PFO_BACKTEST_CATALOG_PATH = ' + quotePowerShell(catalogPath) + '; $env:PFO_BACKTEST_ARTIFACT_DIRECTORY = ' + quotePowerShell(artifactDirectory) + '; ' + (accountDocsRestored ? '$env:PFO_ACCOUNT_INTEGRATION_DIRECTORY = ' + quotePowerShell(accountIntegrationDirectory) + '; ' : '') + '$env:PFO_BACKTEST_BACKUP_DIRECTORY = ' + quotePowerShell(backtestBackupDirectory) + '; $env:PFO_BACKTESTING_ENABLED = "true"; pnpm dashboard:serve',
                bash: 'export PFO_BACKTEST_CATALOG_PATH=' + quoteBash(catalogPath) + ' PFO_BACKTEST_ARTIFACT_DIRECTORY=' + quoteBash(artifactDirectory) + (accountDocsRestored ? ' PFO_ACCOUNT_INTEGRATION_DIRECTORY=' + quoteBash(accountIntegrationDirectory) : '') + ' PFO_BACKTEST_BACKUP_DIRECTORY=' + quoteBash(backtestBackupDirectory) + ' PFO_BACKTESTING_ENABLED=true && pnpm dashboard:serve' };
        });
    }
    // Paper persistence + research watchlist (Mission R closure).
    // Paper accounts survive restart when backtesting is enabled:
    // state defaults beside the backtest artifacts, overridable by
    // PFO_PAPER_PORTFOLIO_STATE_PATH (absolute). Restore replays the
    // checksummed action log and fails startup closed on any
    // corruption or missing dataset. The research watchlist is
    // durable beside the workspace database, overridable by
    // PFO_RESEARCH_WATCHLIST_PATH (absolute).
    if (backtestWorkspace && !paperPortfolioStore) {
        const configuredPaperState = process.env['PFO_PAPER_PORTFOLIO_STATE_PATH'];
        if (configuredPaperState !== undefined && !isAbsolute(configuredPaperState)) {
            throw new Error('PFO_PAPER_PORTFOLIO_STATE_PATH must be an absolute path.');
        }
        if (!paperPortfolioStateFile) {
            const { resolveBacktestStoragePaths } = await import('../../packages/backtesting/dist/index.js');
            const storagePaths = resolveBacktestStoragePaths();
            paperPortfolioStateFile = createPaperPortfolioStateFile(
                configuredPaperState ?? join(dirname(storagePaths.artifactDirectory), 'paper-portfolios.json'),
            );
        }
        paperPortfolioStore = createPaperPortfolioStore(
            async (configuration) =>
                (await import('../../packages/backtesting/dist/index.js')).createPaperPortfolio(configuration),
            { persist: (state) => paperPortfolioStateFile.persist(state) },
        );
        const persistedPaperState = paperPortfolioStateFile.load();
        if (persistedPaperState !== null) {
            await restorePaperPortfolios(
                paperPortfolioStore,
                persistedPaperState,
                (id, version) => backtestWorkspace.loadDataset(id, version),
            );
        }
    }
    if (!researchWatchlistStore) {
        const configuredWatchlist = process.env['PFO_RESEARCH_WATCHLIST_PATH'];
        if (configuredWatchlist !== undefined && !isAbsolute(configuredWatchlist)) {
            throw new Error('PFO_RESEARCH_WATCHLIST_PATH must be an absolute path.');
        }
        researchWatchlistStore = createResearchWatchlistStore(
            configuredWatchlist ?? join(dirname(databasePath), 'research-watchlist.json'),
        );
        // Load (and thereby verify) durable state before listening.
        await researchWatchlistStore.get();
    }
    // Fail-closed: throws before listening when the operator-token gate
    // is enabled without a usable token (see operator-auth.mjs).
    const operatorAuth = parseOperatorAuthConfig();
    const ollamaProxy = parseOllamaProxyConfig();
    const logger = createServerLogger({ output });
    // Workforce store beside the workspace database unless
    // PFO_WORKFORCE_STORE_PATH (absolute) or an explicit option says
    // otherwise. Eagerly initialised below so a missing @pfo/ai build
    // or a corrupt/tampered store fails startup loudly instead of
    // silently resetting persisted workforce state.
    const workforceStorePath = options.workforceStorePath
        ?? resolveWorkforceStorePath(process.env, databasePath);
    const committeeStorePath = options.committeeStorePath
        ?? resolveCommitteeStorePath(process.env, databasePath);
    const automationStorePath = options.automationStorePath
        ?? resolveAutomationStorePath(process.env, databasePath);
    const configuredWatchlistPath = process.env['PFO_RESEARCH_WATCHLIST_PATH'];
    if (configuredWatchlistPath !== undefined && !isAbsolute(configuredWatchlistPath)) {
        throw new Error('PFO_RESEARCH_WATCHLIST_PATH must be an absolute path.');
    }
    const researchWatchlistStorePath = options.researchWatchlistStorePath
        ?? configuredWatchlistPath
        ?? join(dirname(databasePath), 'research-watchlist.json');
    // Paper store path for side-store bundles even when backtesting
    // is disabled this run: a paper-portfolios.json left by an
    // earlier enabled run is still operator state a backup should
    // carry. Resolution mirrors the enabled path (env override,
    // else beside the backtesting artifacts); when the backtesting
    // build is unavailable it stays null and the bundle manifest
    // records it not-configured rather than guessing.
    let paperPortfolioStorePath = options.paperPortfolioStorePath
        ?? paperPortfolioStateFile?.filePath ?? null;
    if (!paperPortfolioStorePath) {
        const configuredPaperPath = process.env['PFO_PAPER_PORTFOLIO_STATE_PATH'];
        if (configuredPaperPath !== undefined && !isAbsolute(configuredPaperPath)) {
            throw new Error('PFO_PAPER_PORTFOLIO_STATE_PATH must be an absolute path.');
        }
        if (configuredPaperPath !== undefined) {
            paperPortfolioStorePath = configuredPaperPath;
        } else {
            try {
                const { resolveBacktestStoragePaths } = await import('../../packages/backtesting/dist/index.js');
                paperPortfolioStorePath = join(
                    dirname(resolveBacktestStoragePaths().artifactDirectory),
                    'paper-portfolios.json',
                );
            } catch {
                paperPortfolioStorePath = null;
            }
        }
    }
    const server = createDashboardServer(rootDirectory, { databasePath, backtestWorkspace, backtestBackupDirectory, createBacktestBackup, restoreBacktestBackup, runBacktest, runWorkspace, paperPortfolioStore, paperPortfolioStateFile, paperPortfolioStorePath, researchWatchlistStore, researchWatchlistStorePath, operatorAuth, ollamaProxy, logger, workforceStorePath, workforceService: options.workforceService ?? null, workforcePayloadProvider: options.workforcePayloadProvider ?? null, workforceNow: options.workforceNow ?? null, committeeStorePath, automationStorePath, committeeAutomationService: options.committeeAutomationService ?? null });

    if (server.workforceService) {
        try {
            await server.workforceService.ready();
        } catch (error) {
            server.close();
            throw new Error(
                `Workforce runtime could not initialise from ${workforceStorePath}: `
                + `${error instanceof Error ? error.message : String(error)} `
                + 'Persisted workforce state was not reset; run `pnpm --filter @pfo/ai build` '
                + 'if the build is missing, or inspect the store file.',
                { cause: error },
            );
        }
    }

    if (server.committeeAutomationService) {
        try {
            await server.committeeAutomationService.ready();
        } catch (error) {
            server.close();
            throw new Error(
                `Investment committee / durable automation could not initialise from ${committeeStorePath} / ${automationStorePath}: `
                + `${error instanceof Error ? error.message : String(error)} `
                + 'Persisted state was not reset; run `pnpm --filter @pfo/ai build && pnpm --filter @pfo/automation build` '
                + 'if a build is missing, or inspect the store files.',
                { cause: error },
            );
        }
    }

    // Start the automation timer before listening so the banner
    // states its true state (running with first tick start + 1h,
    // or a persisted owner pause). The listening hook in
    // createDashboardServer is then an idempotent no-op.
    if (server.committeeAutomationService?.automationConfigured) {
        await server.committeeAutomationService.startAutomationTimer();
    }

    const missingRuntimeModules = findMissingRuntimeModules(rootDirectory);
    if (missingRuntimeModules.length > 0) {
        output.write(`PFO dashboard warning: generated runtime modules are missing (${missingRuntimeModules.join(', ')}). Run 'pnpm build' and then 'node scripts/dashboard/prepare-calculators.mjs' to regenerate them; dashboard calculator and analytics features will return 404 until then.\n`);
    }

    server.on('error', (error) => {
        output.write(`PFO dashboard server failed: ${error instanceof Error ? error.message : String(error)}\n`);
        process.exitCode = 1;
    });
    server.listen(port, '127.0.0.1', () => {
        output.write(`PFO dashboard: http://127.0.0.1:${port}/\nBacktesting dataset storage: ${backtestWorkspace ? 'enabled' : 'disabled'}\nAI workforce runtime: ${server.workforceService ? `enabled (persisted store ${workforceStorePath}; deterministic local handlers, paid AI gated off)` : 'disabled'}\nInvestment committee: ${server.committeeAutomationService?.committeeConfigured ? `enabled (persisted store ${committeeStorePath}; owner approval always required, no trades executed)` : 'disabled'}\nDurable automation: ${server.committeeAutomationService?.automationConfigured ? `enabled (persisted store ${automationStorePath}; hourly timer, 3600s, allowlisted local templates only, snapshot prompt-only, ${server.committeeAutomationService.timerStatusSnapshot?.()?.state === 'paused' ? 'timer PAUSED (persisted owner pause; resume in the review desk, first tick 1h after resume)' : 'first tick 1h after start, no start-up burst'}; manual POST /api/v1/automation/tick retained; no host scheduler, no external delivery, one server per data dir)` : 'disabled'}\nOperator authentication: ${operatorAuth.enabled ? 'enabled (local API requires the operator token; browser sign-in available, sessions last 30 minutes)' : 'disabled (loopback-only, no login)'}\nOllama proxy: ${ollamaProxy.enabled ? `enabled (loopback ${ollamaProxy.endpoint}${ollamaProxy.model ? `, model ${ollamaProxy.model}` : ''})` : 'disabled (set PFO_OLLAMA_PROXY_ENABLED=true to enable local Ollama commentary)'}\nPress Ctrl+C to stop.\n`);
        logger.info('server.listening', { port, backtestingEnabled: Boolean(backtestWorkspace), operatorAuthEnabled: operatorAuth.enabled });
    });

    return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    const server = await startDashboardServer();
    // Bounded drain: idle keep-alive sockets close at once, in-flight
    // requests get a bounded window, and a second signal (or the
    // drain timeout) force-closes the rest so the database close on
    // the server 'close' event still runs. A forced drain is named
    // on stderr and exits non-zero — it is not a clean stop.
    // signalTarget installs the SIGINT/SIGTERM handlers and removes
    // exactly those handlers when the server closes or shutdown
    // completes, so a later Ctrl+C is not swallowed by a finished
    // shutdown if this process stays alive for other work.
    createGracefulShutdown(server, {
        signalTarget: process,
        onDrained: () => { process.exitCode = 0; },
        onForced: (reason) => {
            process.stderr.write(`PFO dashboard shutdown forced (${reason}): remaining connections were closed without draining.\n`);
            process.exitCode = 1;
        },
    });
}
