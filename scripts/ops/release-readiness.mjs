#!/usr/bin/env node
/**
 * Release / deployment readiness for local-first PFO OS.
 *
 * One fail-closed preflight an operator (or CI) runs before install,
 * upgrade, rollback or packaging a release tarball:
 *
 * - Version consistency: VERSION, root package.json, pfo.json and every
 *   workspace package must agree on one semver, so a release can never
 *   ship half-bumped.
 * - Runtime: Node version must satisfy package.json engines.
 * - Configuration: every PFO_* environment variable is validated
 *   against the known set. Unknown PFO_* names are refused in strict
 *   mode (a typo must not silently disable a gate), boolean flags must
 *   be exactly true/false, the operator-auth gate requires a usable
 *   token, and data paths must never live inside the git checkout
 *   (household data in a public repo tree). Secret values are never
 *   echoed in any output.
 * - Release manifest: deterministic SHA-256 manifest over an explicit
 *   file list, verifiable after copying a tarball to another machine.
 *   Path traversal in a manifest is refused.
 *
 * This tool never modifies data, backups or configuration. Packaging
 * itself stays `git archive` / tar of a verified tree; no paid infra.
 *
 * CLI:
 *   node scripts/ops/release-readiness.mjs preflight [--strict] [--json]
 *   node scripts/ops/release-readiness.mjs manifest --out <file> <path...>
 *   node scripts/ops/release-readiness.mjs verify-manifest --in <file>
 *   node scripts/ops/release-readiness.mjs checklist
 * Exit codes: 0 ok; 1 check failed; 2 usage error.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import process from 'node:process';
import { URL, fileURLToPath, pathToFileURL } from 'node:url';

export const MANIFEST_FORMAT = 'PFO-RELEASE-MANIFEST';
export const MANIFEST_VERSION = 1;

export const KNOWN_ENV_VARS = new Set([
    'PFO_ACCOUNT_INTEGRATION_DIRECTORY',
    'PFO_AUDIT_LOG_PATH',
    'PFO_AUTOMATION_TOKEN',
    'PFO_BACKTESTING_ENABLED',
    'PFO_BACKTEST_ARTIFACT_DIRECTORY',
    'PFO_BACKTEST_BACKUP_DIRECTORY',
    'PFO_BACKTEST_BENCHMARK_ROWS',
    'PFO_BACKTEST_CATALOG_PATH',
    'PFO_BACKTEST_PAPER_PORTFOLIO_ARTIFACT_DIRECTORY',
    'PFO_BACKTEST_PAPER_PORTFOLIO_CATALOG_PATH',
    'PFO_BACKTEST_RUN_ARTIFACT_DIRECTORY',
    'PFO_BACKTEST_RUN_CATALOG_PATH',
    'PFO_BACKTEST_VERSIONED_ARTIFACT_DIRECTORY',
    'PFO_BACKTEST_VERSIONED_CATALOG_PATH',
    'PFO_BACKUP_VERIFICATION_STATUS_PATH',
    'PFO_DASHBOARD_OPERATOR_AUTH_ENABLED',
    'PFO_DASHBOARD_OPERATOR_TOKEN',
    'PFO_DASHBOARD_PORT',
    'PFO_DATABASE_PATH',
    'PFO_EXPORT_PASSPHRASE',
    'PFO_FAMILY_OFFICE_ARTIFACT_DIRECTORY',
    'PFO_FAMILY_OFFICE_CATALOG_PATH',
    'PFO_GATEWAY_MODEL',
    'PFO_OLLAMA_ENDPOINT',
    'PFO_OLLAMA_MODEL',
    'PFO_OLLAMA_PROXY_ENABLED',
    'PFO_OLLAMA_TIMEOUT_MS',
    'PFO_ROLLBACK_DRILL_STATUS_PATH',
]);

const PATH_VARS = [...KNOWN_ENV_VARS].filter(
    (name) => name.endsWith('_PATH') || name.endsWith('_DIRECTORY'),
);
const BOOLEAN_VARS = ['PFO_BACKTESTING_ENABLED', 'PFO_DASHBOARD_OPERATOR_AUTH_ENABLED', 'PFO_OLLAMA_PROXY_ENABLED'];
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u;

function isInside(parent, child) {
    const rel = relative(parent, child);
    return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel));
}

export function validateEnvironment(env = {}, { repoRoot = process.cwd(), strict = false } = {}) {
    const errors = [];
    const warnings = [];
    const root = resolve(repoRoot);

    for (const name of Object.keys(env)) {
        if (name.startsWith('PFO_') && !KNOWN_ENV_VARS.has(name)) {
            const message = `Unknown environment variable ${name} (typo? it has no effect).`;
            (strict ? errors : warnings).push(message);
        }
    }
    for (const name of BOOLEAN_VARS) {
        const raw = String(env[name] ?? '').trim().toLowerCase();
        if (raw !== '' && raw !== 'true' && raw !== 'false') {
            errors.push(`${name} must be exactly "true" or "false" (or unset).`);
        }
    }
    const authEnabled =
        String(env.PFO_DASHBOARD_OPERATOR_AUTH_ENABLED ?? '').trim().toLowerCase() === 'true';
    if (authEnabled) {
        const token = env.PFO_DASHBOARD_OPERATOR_TOKEN;
        if (typeof token !== 'string' || token.length < 32 || /\s/u.test(token)) {
            errors.push(
                'Operator auth is enabled but PFO_DASHBOARD_OPERATOR_TOKEN is missing, shorter than 32 characters, or contains whitespace.',
            );
        }
    }
    const portRaw = String(env.PFO_DASHBOARD_PORT ?? '').trim();
    if (portRaw !== '') {
        const port = Number(portRaw);
        if (!Number.isInteger(port) || port < 1 || port > 65535) {
            errors.push('PFO_DASHBOARD_PORT must be an integer between 1 and 65535.');
        }
    }
    for (const name of PATH_VARS) {
        const raw = String(env[name] ?? '').trim();
        if (raw === '') continue;
        if (isInside(root, resolve(root, raw))) {
            errors.push(`${name} points inside the repository checkout; household data must live outside it.`);
        }
    }
    // Ruling 6A Ollama proxy: endpoint loopback origin only, model
    // a bounded identifier, timeout bounded — same rules the proxy
    // enforces at startup, caught here before release.
    const ollamaEndpoint = String(env.PFO_OLLAMA_ENDPOINT ?? '').trim();
    if (ollamaEndpoint !== '') {
        let valid;
        try {
            const url = new URL(ollamaEndpoint);
            valid = ['http:', 'https:'].includes(url.protocol)
                && ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname)
                && !url.username && !url.password
                && (url.pathname === '/' || url.pathname === '')
                && !url.search && !url.hash;
        } catch { valid = false; }
        if (!valid) errors.push('PFO_OLLAMA_ENDPOINT must be a credential-free loopback origin (no path, query or fragment).');
    }
    const ollamaModel = String(env.PFO_OLLAMA_MODEL ?? '').trim();
    if (ollamaModel !== '' && (ollamaModel.length > 128 || /[^A-Za-z0-9._:/-]/u.test(ollamaModel))) {
        errors.push('PFO_OLLAMA_MODEL must be a bounded model identifier.');
    }
    const ollamaTimeout = String(env.PFO_OLLAMA_TIMEOUT_MS ?? '').trim();
    if (ollamaTimeout !== '' && (!/^\d+$/u.test(ollamaTimeout)
        || Number(ollamaTimeout) < 1000 || Number(ollamaTimeout) > 300000)) {
        errors.push('PFO_OLLAMA_TIMEOUT_MS must be an integer between 1000 and 300000.');
    }
    const rowsRaw = String(env.PFO_BACKTEST_BENCHMARK_ROWS ?? '').trim();
    if (rowsRaw !== '' && (!Number.isInteger(Number(rowsRaw)) || Number(rowsRaw) <= 0)) {
        errors.push('PFO_BACKTEST_BENCHMARK_ROWS must be a positive integer.');
    }
    return {
        ok: errors.length === 0,
        errors,
        warnings,
        summary: {
            operatorAuthEnabled: authEnabled,
            backtestingEnabled:
                String(env.PFO_BACKTESTING_ENABLED ?? '').trim().toLowerCase() === 'true',
            ollamaProxyEnabled:
                String(env.PFO_OLLAMA_PROXY_ENABLED ?? '').trim().toLowerCase() === 'true',
            port: portRaw === '' ? 4173 : Number(portRaw),
            configuredVars: Object.keys(env).filter((n) => KNOWN_ENV_VARS.has(n)).sort(),
        },
    };
}

function parseVersion(version) {
    const match = /^v?(\d+)\.(\d+)\.(\d+)/u.exec(String(version).trim());
    return match ? match.slice(1).map(Number) : null;
}

function compareVersions(a, b) {
    for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return a[i] - b[i];
    return 0;
}

/** Supports the engines shapes this repo uses: ">=x.y.z <w", ">=x", exact. */
export function nodeVersionSatisfies(version, range) {
    const actual = parseVersion(version);
    if (!actual || typeof range !== 'string' || range.trim() === '') return false;
    return range.trim().split(/\s+/u).every((part) => {
        const match = /^(>=|<=|>|<|=)?v?(\d+(?:\.\d+){0,2})$/u.exec(part);
        if (!match) return false;
        const wanted = match[2].split('.').map(Number);
        while (wanted.length < 3) wanted.push(0);
        const cmp = compareVersions(actual, wanted);
        switch (match[1] ?? '=') {
            case '>=': return cmp >= 0;
            case '<=': return cmp <= 0;
            case '>': return cmp > 0;
            case '<': return cmp < 0;
            default: return cmp === 0;
        }
    });
}

export function checkVersionConsistency(root) {
    const errors = [];
    const versions = new Map();
    const record = (label, version) => {
        if (typeof version !== 'string' || !SEMVER.test(version.trim())) {
            errors.push(`${label} has no valid semver version.`);
            return;
        }
        versions.set(label, version.trim());
    };
    try {
        record('VERSION', readFileSync(join(root, 'VERSION'), 'utf8'));
    } catch {
        errors.push('VERSION file is missing.');
    }
    for (const file of ['package.json', 'pfo.json']) {
        try {
            record(file, JSON.parse(readFileSync(join(root, file), 'utf8')).version);
        } catch {
            errors.push(`${file} is missing or unparseable.`);
        }
    }
    for (const area of ['packages', 'apps']) {
        const areaDir = join(root, area);
        if (!existsSync(areaDir)) continue;
        for (const entry of readdirSync(areaDir).sort()) {
            const manifestPath = join(areaDir, entry, 'package.json');
            if (!existsSync(manifestPath)) continue;
            try {
                record(`${area}/${entry}/package.json`,
                    JSON.parse(readFileSync(manifestPath, 'utf8')).version);
            } catch {
                errors.push(`${area}/${entry}/package.json is unparseable.`);
            }
        }
    }
    const distinct = [...new Set(versions.values())];
    if (distinct.length > 1) {
        const detail = [...versions.entries()].map(([k, v]) => `${k}=${v}`).join(', ');
        errors.push(`Version mismatch across release files: ${detail}.`);
    }
    return { ok: errors.length === 0, version: distinct.length === 1 ? distinct[0] : null, errors };
}

function safeRelativePath(root, file) {
    const rel = relative(root, resolve(root, file));
    if (rel === '' || rel.startsWith(`..${sep}`) || rel === '..' || isAbsolute(rel)) {
        throw new Error(`Refusing path outside the release root: ${file}`);
    }
    return rel.split(sep).join('/');
}

export function createManifest(root, files, { version = null, createdAt = new Date().toISOString() } = {}) {
    const entries = [...new Set(files.map((f) => safeRelativePath(root, f)))].sort().map((path) => {
        const bytes = readFileSync(join(root, path));
        return { path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
    });
    return { format: MANIFEST_FORMAT, version: MANIFEST_VERSION, releaseVersion: version, createdAt, files: entries };
}

export function verifyManifest(root, manifest) {
    const errors = [];
    if (!manifest || manifest.format !== MANIFEST_FORMAT || manifest.version !== MANIFEST_VERSION
        || !Array.isArray(manifest.files)) {
        return { ok: false, errors: ['Manifest format/version not recognised.'], checked: 0 };
    }
    let checked = 0;
    for (const entry of manifest.files) {
        let path;
        try {
            path = safeRelativePath(root, String(entry?.path ?? ''));
        } catch {
            errors.push(`Manifest entry escapes the release root: ${String(entry?.path)}`);
            continue;
        }
        const absolute = join(root, path);
        if (!existsSync(absolute) || !statSync(absolute).isFile()) {
            errors.push(`Missing file: ${path}`);
            continue;
        }
        const bytes = readFileSync(absolute);
        const digest = createHash('sha256').update(bytes).digest('hex');
        checked += 1;
        if (bytes.length !== entry.bytes || digest !== entry.sha256) {
            errors.push(`Changed file: ${path}`);
        }
    }
    return { ok: errors.length === 0, errors, checked };
}

export const RELEASE_CHECKLIST = [
    'Full test suite green under TZ=Asia/Calcutta on the exact release commit; CI + Secret Scan green on that SHA.',
    'release-readiness preflight --strict passes (versions agree, Node in range, config valid, data paths outside repo).',
    'Verified SQLite backup + portable JSON export taken; verify-backups drill passes; encrypted export verified if used.',
    'future-schema-rollback-drill passes (newer schema refused, rollback path proven).',
    'CHANGELOG and VERSION/package versions bumped together; release manifest generated and verified after copying.',
    'Install/upgrade on a clean checkout: pnpm install, pnpm build, prepare-calculators, start, /api/v1/ready = 200.',
    'Upgrade path: pre-upgrade backup verified before first start of the new build (migrations run at startup).',
    'Rollback path rehearsed: stop, restore pre-upgrade backup into previous build, readiness green, counts checked.',
    'No secrets, household data or database files inside the release tree (manifest file list reviewed).',
    'Post-release: fresh backup from the new build; scheduled backup verification status fresh and succeeding.',
];

const REQUIRED_FILES = [
    'VERSION', 'package.json', 'pnpm-lock.yaml', 'scripts/dashboard/serve.mjs',
    'docs/operations/LOCAL_DEPLOYMENT_AND_OPS.md',
    'docs/operations/LOCAL_BACKUP_AND_RECOVERY.md',
];

export function preflight(root, { env = process.env, nodeVersion = process.version, strict = false } = {}) {
    const errors = [];
    const warnings = [];
    for (const file of REQUIRED_FILES) {
        if (!existsSync(join(root, file))) errors.push(`Required release file missing: ${file}`);
    }
    const versions = checkVersionConsistency(root);
    errors.push(...versions.errors);
    let engines = null;
    try {
        engines = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).engines?.node ?? null;
    } catch { /* already reported */ }
    if (engines && !nodeVersionSatisfies(nodeVersion, engines)) {
        errors.push(`Node ${nodeVersion} does not satisfy engines "${engines}".`);
    }
    const config = validateEnvironment(env, { repoRoot: root, strict });
    errors.push(...config.errors);
    warnings.push(...config.warnings);
    return {
        ok: errors.length === 0,
        version: versions.version,
        nodeVersion,
        engines,
        config: config.summary,
        errors,
        warnings,
    };
}

function usageError(message) {
    const error = new Error(message);
    error.usage = true;
    return error;
}

export function main(argv = process.argv.slice(2), { root = resolve(fileURLToPath(new URL('../..', import.meta.url))), env = process.env, stdout = (line) => process.stdout.write(`${line}\n`) } = {}) {
    const [command, ...rest] = argv;
    const has = (flag) => rest.includes(flag);
    const valueOf = (flag) => {
        const index = rest.indexOf(flag);
        if (index === -1 || rest[index + 1] === undefined) throw usageError(`${flag} requires a value.`);
        return rest[index + 1];
    };
    if (command === 'preflight') {
        const result = preflight(root, { env, strict: has('--strict') });
        stdout(has('--json') ? JSON.stringify(result, null, 2)
            : [...result.errors.map((e) => `ERROR ${e}`), ...result.warnings.map((w) => `WARN ${w}`),
               result.ok ? `Preflight OK (version ${result.version}, Node ${result.nodeVersion}).` : 'Preflight FAILED.'].join('\n'));
        return result.ok ? 0 : 1;
    }
    if (command === 'manifest') {
        const out = valueOf('--out');
        const files = rest.filter((arg, i) => arg !== '--out' && rest[i - 1] !== '--out');
        if (files.length === 0) throw usageError('manifest requires at least one file path.');
        const { version } = checkVersionConsistency(root);
        const manifest = createManifest(root, files, { version });
        writeFileSync(resolve(root, out), `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
        stdout(`Manifest written: ${manifest.files.length} files, release ${version ?? 'unknown'}.`);
        return 0;
    }
    if (command === 'verify-manifest') {
        const manifest = JSON.parse(readFileSync(resolve(root, valueOf('--in')), 'utf8'));
        const result = verifyManifest(root, manifest);
        stdout(result.ok ? `Manifest OK (${result.checked} files).`
            : result.errors.map((e) => `ERROR ${e}`).join('\n'));
        return result.ok ? 0 : 1;
    }
    if (command === 'checklist') {
        stdout(RELEASE_CHECKLIST.map((step, i) => `${i + 1}. [ ] ${step}`).join('\n'));
        return 0;
    }
    throw usageError('Usage: release-readiness.mjs preflight|manifest|verify-manifest|checklist');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    try {
        process.exitCode = main();
    } catch (error) {
        process.stderr.write(`${error.message}\n`);
        process.exitCode = error.usage ? 2 : 1;
    }
}
