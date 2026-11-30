#!/usr/bin/env node

/**
 * Detect stale and failing open pull requests.
 *
 * Read-only: lists open pull requests through the public GitHub API via the
 * `gh` CLI (which uses the ambient `GITHUB_TOKEN` in Actions), or reads a
 * JSON file of pull requests with `--input` for offline use and tests.
 * Never opens, closes, comments on, or otherwise mutates any pull request.
 *
 * A pull request is flagged when it is older than `--stale-days` (default
 * 30) or when its head commit has any completed check run with a failing
 * conclusion (failure, cancelled, timed_out, or action_required).
 *
 * Usage:
 *   node scripts/maintenance/check-stale-prs.mjs [--repo owner/name]
 *       [--stale-days 30] [--input prs.json] [--output report.json]
 *       [--summary report.md] [--fail-on-stale]
 *
 * Exit codes: 0 = report produced (no stale PRs, or stale PRs found without
 * --fail-on-stale); 1 = stale or failing PRs found with --fail-on-stale;
 * 2 = usage error, unreadable input, or the GitHub API could not be reached.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import process from 'node:process';

export const DEFAULT_REPO = 'SRSekhar/Personal-Family-Office';
export const DEFAULT_STALE_DAYS = 30;

/** Completed check-run conclusions that count as failing. */
export const FAILING_CONCLUSIONS = new Set([
    'failure',
    'cancelled',
    'timed_out',
    'action_required',
]);

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function parseArgs(argv) {
    const options = {
        repo: process.env['GITHUB_REPOSITORY'] || DEFAULT_REPO,
        staleDays: DEFAULT_STALE_DAYS,
        input: null,
        output: null,
        summary: null,
        failOnStale: false,
        help: false,
    };
    for (let index = 0; index < argv.length; index += 1) {
        const arg = argv[index];
        const takeValue = (flag) => {
            const value = argv[index + 1];
            if (value === undefined || value.startsWith('--')) {
                throw new Error(`${flag} requires a value.`);
            }
            index += 1;
            return value;
        };
        if (arg === '--repo') {
            options.repo = takeValue(arg);
        } else if (arg === '--stale-days') {
            const days = Number(takeValue(arg));
            if (!Number.isInteger(days) || days < 0) {
                throw new Error('--stale-days must be a non-negative integer.');
            }
            options.staleDays = days;
        } else if (arg === '--input') {
            options.input = takeValue(arg);
        } else if (arg === '--output') {
            options.output = takeValue(arg);
        } else if (arg === '--summary') {
            options.summary = takeValue(arg);
        } else if (arg === '--fail-on-stale') {
            options.failOnStale = true;
        } else if (arg === '--help' || arg === '-h') {
            options.help = true;
        } else {
            throw new Error(`Unknown argument: ${arg}.`);
        }
    }
    if (!/^[^/\s]+\/[^/\s]+$/u.test(options.repo)) {
        throw new Error('--repo must be "owner/name".');
    }
    return options;
}

/**
 * Normalise one pull request from either the GitHub API shape or the
 * compact test shape into the fields this script analyses. Returns null
 * when the record is missing the fields needed to classify it.
 */
export function normalizePr(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return null;
    }
    const number = raw.number ?? raw.id;
    const createdAt = raw.created_at ?? raw.createdAt;
    const updatedAt = raw.updated_at ?? raw.updatedAt;
    const headSha = raw.head?.sha ?? raw.headSha ?? null;
    if (
        !Number.isInteger(number) ||
        typeof createdAt !== 'string' ||
        Number.isNaN(Date.parse(createdAt))
    ) {
        return null;
    }
    const checkRuns = Array.isArray(raw.check_runs)
        ? raw.check_runs
        : Array.isArray(raw.checkRuns)
          ? raw.checkRuns
          : null;
    return {
        number,
        title: typeof raw.title === 'string' ? raw.title : '',
        url:
            typeof raw.html_url === 'string'
                ? raw.html_url
                : typeof raw.url === 'string'
                  ? raw.url
                  : '',
        author:
            typeof raw.user?.login === 'string'
                ? raw.user.login
                : typeof raw.author === 'string'
                  ? raw.author
                  : '',
        draft: raw.draft === true,
        createdAt,
        updatedAt:
            typeof updatedAt === 'string' && !Number.isNaN(Date.parse(updatedAt))
                ? updatedAt
                : createdAt,
        headSha: typeof headSha === 'string' ? headSha : null,
        // Null when check data was not supplied (for example --input JSON
        // without check runs): failing checks are then unknown, not assumed.
        checkRuns,
    };
}

export function summarizeCheckRuns(checkRuns) {
    const summary = { total: 0, completed: 0, pending: 0, failing: 0, failingNames: [] };
    if (!Array.isArray(checkRuns)) {
        return summary;
    }
    for (const run of checkRuns) {
        if (!run || typeof run !== 'object') {
            continue;
        }
        summary.total += 1;
        if (run.status === 'completed') {
            summary.completed += 1;
            if (typeof run.conclusion === 'string' && FAILING_CONCLUSIONS.has(run.conclusion)) {
                summary.failing += 1;
                if (typeof run.name === 'string') {
                    summary.failingNames.push(run.name);
                }
            }
        } else {
            summary.pending += 1;
        }
    }
    return summary;
}

export function classifyPr(pr, now, staleDays) {
    const ageDays = Math.floor((now.getTime() - Date.parse(pr.createdAt)) / MS_PER_DAY);
    const checks = summarizeCheckRuns(pr.checkRuns);
    const reasons = [];
    if (ageDays > staleDays) {
        reasons.push('stale');
    }
    if (checks.failing > 0) {
        reasons.push('failing-checks');
    }
    return {
        number: pr.number,
        title: pr.title,
        url: pr.url,
        author: pr.author,
        draft: pr.draft,
        createdAt: pr.createdAt,
        updatedAt: pr.updatedAt,
        ageDays,
        checks,
        checksUnknown: pr.checkRuns === null,
        reasons,
        flagged: reasons.length > 0,
    };
}

export function analyzePrs(
    rawPrs,
    { staleDays = DEFAULT_STALE_DAYS, now = new Date(), repo = DEFAULT_REPO } = {},
) {
    if (!Array.isArray(rawPrs)) {
        throw new Error('Pull request input must be a JSON array.');
    }
    const normalized = [];
    let skipped = 0;
    for (const raw of rawPrs) {
        const pr = normalizePr(raw);
        if (pr === null) {
            skipped += 1;
        } else {
            normalized.push(pr);
        }
    }
    const classified = normalized.map((pr) => classifyPr(pr, now, staleDays));
    const flagged = classified.filter((pr) => pr.flagged);
    return {
        generatedAt: now.toISOString(),
        repo,
        staleDays,
        totalOpen: classified.length,
        skippedRecords: skipped,
        counts: {
            stale: flagged.filter((pr) => pr.reasons.includes('stale')).length,
            failingChecks: flagged.filter((pr) => pr.reasons.includes('failing-checks')).length,
            both: flagged.filter((pr) => pr.reasons.length === 2).length,
            flagged: flagged.length,
            checksUnknown: classified.filter((pr) => pr.checksUnknown).length,
        },
        flagged,
        open: classified,
    };
}

export function formatHumanReport(report) {
    const lines = [
        `# Stale pull request report — ${report.repo}`,
        '',
        `Generated: ${report.generatedAt}`,
        `Open pull requests: ${report.totalOpen} (stale threshold: older than ${report.staleDays} days)`,
        `Flagged: ${report.counts.flagged} (${report.counts.stale} stale, ${report.counts.failingChecks} with failing checks, ${report.counts.both} both)`,
    ];
    if (report.skippedRecords > 0) {
        lines.push(
            `Skipped ${report.skippedRecords} record(s) that were missing a number or a valid created date.`,
        );
    }
    if (report.counts.checksUnknown > 0) {
        lines.push(
            `Check status unknown for ${report.counts.checksUnknown} pull request(s): no check-run data was supplied, so failing checks could not be evaluated for them.`,
        );
    }
    lines.push('');
    if (report.flagged.length === 0) {
        lines.push('No stale or failing open pull requests.');
        return lines.join('\n') + '\n';
    }
    for (const pr of report.flagged) {
        const draft = pr.draft ? ' (draft)' : '';
        const failing =
            pr.checks.failing > 0
                ? `; failing checks: ${pr.checks.failingNames.join(', ') || `${pr.checks.failing} check run(s)`}`
                : '';
        const unknown = pr.checksUnknown ? '; check status unknown' : '';
        lines.push(
            `- #${pr.number}${draft} — ${pr.title || '(no title)'} — ${pr.ageDays} day(s) old — ${pr.reasons.join(', ')}${failing}${unknown} — ${pr.url}`,
        );
    }
    return lines.join('\n') + '\n';
}

export function loadPrsFromFile(path) {
    let parsed;
    try {
        parsed = JSON.parse(readFileSync(path, 'utf8'));
    } catch (error) {
        throw new Error(
            `Could not read pull request input file ${path}: ${error instanceof Error ? error.message : String(error)}`,
            { cause: error },
        );
    }
    if (!Array.isArray(parsed)) {
        throw new Error(`Pull request input file ${path} must contain a JSON array.`);
    }
    return parsed;
}

/**
 * Fetch open pull requests plus head-commit check runs through `gh`.
 * `ghApi` is injectable for tests; by default it shells out to `gh api`.
 */
export function fetchOpenPrs(repo, ghApi = defaultGhApi) {
    const rawPrs = ghApi(`repos/${repo}/pulls?state=open&per_page=100`);
    if (!Array.isArray(rawPrs)) {
        throw new Error(`Unexpected response listing open pull requests for ${repo}.`);
    }
    return rawPrs.map((raw) => {
        const pr = normalizePr(raw);
        if (pr === null) {
            return raw;
        }
        if (pr.headSha) {
            try {
                const runs = ghApi(`repos/${repo}/commits/${pr.headSha}/check-runs?per_page=100`);
                pr.checkRuns = Array.isArray(runs?.check_runs) ? runs.check_runs : [];
            } catch {
                // A PR whose checks cannot be read is reported with unknown
                // check status rather than failing the whole report.
                pr.checkRuns = null;
            }
        } else {
            pr.checkRuns = [];
        }
        return pr;
    });
}

export function defaultGhApi(path) {
    try {
        const output = execFileSync('gh', ['api', '--paginate', path], {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        return JSON.parse(output);
    } catch (error) {
        const detail = error instanceof Error && error.stderr ? String(error.stderr).trim() : '';
        throw new Error(
            `Could not list pull requests through 'gh api ${path}'. ` +
                `Make sure the gh CLI is installed and authenticated (or pass --input).` +
                (detail ? ` gh said: ${detail}` : ''),
            { cause: error },
        );
    }
}

export function run(options, { now = new Date(), fetchPrs = fetchOpenPrs } = {}) {
    const rawPrs = options.input ? loadPrsFromFile(options.input) : fetchPrs(options.repo);
    const report = analyzePrs(rawPrs, { staleDays: options.staleDays, now, repo: options.repo });
    return { report, humanText: formatHumanReport(report) };
}

const USAGE = `Usage: node scripts/maintenance/check-stale-prs.mjs [--repo owner/name] [--stale-days 30] [--input prs.json] [--output report.json] [--summary report.md] [--fail-on-stale]

Lists open pull requests (via the gh CLI, or from --input JSON), flags
pull requests older than --stale-days or with failing checks, and prints a
human-readable summary. With --output it also writes the machine-readable
JSON report; with --summary it writes the same summary as Markdown.
Read-only: this script never opens, closes, or comments on pull requests.
`;

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    let options;
    try {
        options = parseArgs(process.argv.slice(2));
    } catch (error) {
        process.stderr.write(
            `Error: ${error instanceof Error ? error.message : String(error)}\n${USAGE}`,
        );
        process.exitCode = 2;
    }
    if (options && options.help) {
        process.stdout.write(USAGE);
    } else if (options) {
        try {
            const { report, humanText } = run(options);
            process.stdout.write(humanText);
            if (options.output) {
                writeFileSync(options.output, JSON.stringify(report, null, 2) + '\n', 'utf8');
            }
            if (options.summary) {
                writeFileSync(options.summary, humanText, 'utf8');
            }
            if (options.failOnStale && report.counts.flagged > 0) {
                process.exitCode = 1;
            }
        } catch (error) {
            process.stderr.write(
                `Error: ${error instanceof Error ? error.message : String(error)}\n`,
            );
            process.exitCode = 2;
        }
    }
}
