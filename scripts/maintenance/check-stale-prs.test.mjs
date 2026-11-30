import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import {
    analyzePrs,
    classifyPr,
    fetchOpenPrs,
    formatHumanReport,
    loadPrsFromFile,
    normalizePr,
    parseArgs,
    run,
    summarizeCheckRuns,
} from './check-stale-prs.mjs';

const scriptPath = join(dirname(fileURLToPath(import.meta.url)), 'check-stale-prs.mjs');
const NOW = new Date('2026-11-30T08:00:00.000Z');
const daysAgo = (days) => new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000).toISOString();

const temporaryDirectories = [];
afterEach(async () => {
    while (temporaryDirectories.length > 0) {
        await rm(temporaryDirectories.pop(), { recursive: true, force: true });
    }
});

async function createTempDir() {
    const directory = await mkdtemp(join(tmpdir(), 'pfo-stale-prs-test-'));
    temporaryDirectories.push(directory);
    return directory;
}

function ghPr(overrides = {}) {
    return {
        number: 458,
        title: 'Feature branch',
        html_url: 'https://github.com/SRSekhar/Personal-Family-Office/pull/458',
        user: { login: 'SRSekhar' },
        draft: false,
        created_at: daysAgo(10),
        updated_at: daysAgo(1),
        head: { sha: 'abc123' },
        ...overrides,
    };
}

describe('parseArgs', () => {
    it('defaults to the repository and a 30-day threshold', () => {
        const options = parseArgs([]);
        expect(options.repo).toBe('SRSekhar/Personal-Family-Office');
        expect(options.staleDays).toBe(30);
        expect(options.failOnStale).toBe(false);
    });

    it('accepts --repo, --stale-days, --input, --output, --summary, and --fail-on-stale', () => {
        const options = parseArgs([
            '--repo',
            'owner/repo',
            '--stale-days',
            '7',
            '--input',
            'prs.json',
            '--output',
            'report.json',
            '--summary',
            'report.md',
            '--fail-on-stale',
        ]);
        expect(options).toMatchObject({
            repo: 'owner/repo',
            staleDays: 7,
            input: 'prs.json',
            output: 'report.json',
            summary: 'report.md',
            failOnStale: true,
        });
    });

    it('rejects unknown arguments, bad repos, and non-integer thresholds', () => {
        expect(() => parseArgs(['--nope'])).toThrow('Unknown argument');
        expect(() => parseArgs(['--repo', 'not-a-repo'])).toThrow('--repo must be "owner/name"');
        expect(() => parseArgs(['--stale-days', 'soon'])).toThrow('--stale-days');
        expect(() => parseArgs(['--stale-days', '-1'])).toThrow('--stale-days');
        expect(() => parseArgs(['--input'])).toThrow('requires a value');
    });
});

describe('normalizePr', () => {
    it('normalises the GitHub API shape', () => {
        expect(normalizePr(ghPr())).toMatchObject({
            number: 458,
            title: 'Feature branch',
            url: 'https://github.com/SRSekhar/Personal-Family-Office/pull/458',
            author: 'SRSekhar',
            draft: false,
            headSha: 'abc123',
            checkRuns: null,
        });
    });

    it('accepts the compact shape used by --input fixtures', () => {
        expect(
            normalizePr({
                number: 12,
                title: 'Old PR',
                url: 'https://example.invalid/12',
                author: 'someone',
                createdAt: daysAgo(40),
                checkRuns: [],
            }),
        ).toMatchObject({ number: 12, author: 'someone', checkRuns: [] });
    });

    it('returns null for records missing a number or a valid created date', () => {
        expect(normalizePr(null)).toBeNull();
        expect(normalizePr({ title: 'no number', created_at: daysAgo(1) })).toBeNull();
        expect(normalizePr({ number: 1, created_at: 'not-a-date' })).toBeNull();
    });
});

describe('summarizeCheckRuns', () => {
    it('counts failing, completed, and pending runs', () => {
        const summary = summarizeCheckRuns([
            { name: 'CI', status: 'completed', conclusion: 'success' },
            { name: 'Lint', status: 'completed', conclusion: 'failure' },
            { name: 'Deploy', status: 'completed', conclusion: 'cancelled' },
            { name: 'Slow', status: 'in_progress', conclusion: null },
        ]);
        expect(summary).toMatchObject({ total: 4, completed: 3, pending: 1, failing: 2 });
        expect(summary.failingNames).toEqual(['Lint', 'Deploy']);
    });

    it('treats missing check data as zero runs, not as failing', () => {
        expect(summarizeCheckRuns(null)).toMatchObject({ total: 0, failing: 0 });
        expect(summarizeCheckRuns(undefined)).toMatchObject({ total: 0, failing: 0 });
    });

    it('does not treat neutral, skipped, or successful runs as failing', () => {
        const summary = summarizeCheckRuns([
            { name: 'A', status: 'completed', conclusion: 'neutral' },
            { name: 'B', status: 'completed', conclusion: 'skipped' },
            { name: 'C', status: 'completed', conclusion: 'success' },
        ]);
        expect(summary.failing).toBe(0);
    });
});

describe('classifyPr', () => {
    it('flags a pull request older than the threshold as stale', () => {
        const classified = classifyPr(normalizePr(ghPr({ created_at: daysAgo(31) })), NOW, 30);
        expect(classified.flagged).toBe(true);
        expect(classified.reasons).toEqual(['stale']);
        expect(classified.ageDays).toBe(31);
    });

    it('does not flag a pull request exactly at the threshold', () => {
        const classified = classifyPr(normalizePr(ghPr({ created_at: daysAgo(30) })), NOW, 30);
        expect(classified.flagged).toBe(false);
        expect(classified.reasons).toEqual([]);
    });

    it('flags failing checks on a fresh pull request', () => {
        const pr = normalizePr(
            ghPr({ check_runs: [{ name: 'CI', status: 'completed', conclusion: 'failure' }] }),
        );
        const classified = classifyPr(pr, NOW, 30);
        expect(classified.flagged).toBe(true);
        expect(classified.reasons).toEqual(['failing-checks']);
    });

    it('keeps draft status visible but still classifies the pull request', () => {
        const classified = classifyPr(
            normalizePr(ghPr({ draft: true, created_at: daysAgo(45) })),
            NOW,
            30,
        );
        expect(classified.draft).toBe(true);
        expect(classified.flagged).toBe(true);
    });
});

describe('analyzePrs', () => {
    it('counts stale, failing, both, flagged, unknown checks, and skipped records', () => {
        const report = analyzePrs(
            [
                ghPr({ number: 1, created_at: daysAgo(45) }),
                ghPr({
                    number: 2,
                    created_at: daysAgo(5),
                    check_runs: [{ name: 'CI', status: 'completed', conclusion: 'timed_out' }],
                }),
                ghPr({
                    number: 3,
                    created_at: daysAgo(60),
                    check_runs: [{ name: 'CI', status: 'completed', conclusion: 'failure' }],
                }),
                ghPr({ number: 4, created_at: daysAgo(2) }),
                { title: 'unusable record' },
            ],
            { staleDays: 30, now: NOW, repo: 'owner/repo' },
        );
        expect(report.totalOpen).toBe(4);
        expect(report.skippedRecords).toBe(1);
        expect(report.counts).toMatchObject({
            stale: 2,
            failingChecks: 2,
            both: 1,
            flagged: 3,
            checksUnknown: 2,
        });
        expect(report.flagged.map((pr) => pr.number)).toEqual([1, 2, 3]);
        expect(report.generatedAt).toBe(NOW.toISOString());
    });

    it('rejects non-array input', () => {
        expect(() => analyzePrs({})).toThrow('must be a JSON array');
    });
});

describe('formatHumanReport', () => {
    it('lists flagged pull requests with age, reasons, and failing check names', () => {
        const report = analyzePrs(
            [ghPr({ check_runs: [{ name: 'CI', status: 'completed', conclusion: 'failure' }] })],
            { staleDays: 30, now: NOW },
        );
        const text = formatHumanReport(report);
        expect(text).toContain('#458');
        expect(text).toContain('failing-checks');
        expect(text).toContain('CI');
    });

    it('says so explicitly when nothing is flagged', () => {
        const report = analyzePrs([ghPr()], { staleDays: 30, now: NOW });
        expect(formatHumanReport(report)).toContain('No stale or failing open pull requests.');
    });
});

describe('loadPrsFromFile', () => {
    it('reads a JSON array and rejects a non-array document', async () => {
        const directory = await createTempDir();
        const good = join(directory, 'prs.json');
        await writeFile(good, JSON.stringify([ghPr()]), 'utf8');
        expect(loadPrsFromFile(good)).toHaveLength(1);

        const bad = join(directory, 'bad.json');
        await writeFile(bad, JSON.stringify({ number: 1 }), 'utf8');
        expect(() => loadPrsFromFile(bad)).toThrow('must contain a JSON array');
        expect(() => loadPrsFromFile(join(directory, 'missing.json'))).toThrow('Could not read');
    });
});

describe('fetchOpenPrs', () => {
    it('attaches check runs and marks unreadable checks as unknown', () => {
        const ghApi = (path) => {
            if (path.includes('/pulls?')) {
                return [
                    ghPr({ number: 1, head: { sha: 'sha1' } }),
                    ghPr({ number: 2, head: { sha: 'sha2' } }),
                ];
            }
            if (path.includes('sha1')) {
                return { check_runs: [{ name: 'CI', status: 'completed', conclusion: 'success' }] };
            }
            throw new Error('check-runs unavailable');
        };
        const prs = fetchOpenPrs('owner/repo', ghApi);
        expect(prs).toHaveLength(2);
        expect(prs[0].checkRuns).toHaveLength(1);
        expect(prs[1].checkRuns).toBeNull();
    });
});

describe('run', () => {
    it('produces a report from injected pull requests without touching the network', () => {
        const { report, humanText } = run(
            { repo: 'owner/repo', staleDays: 30, input: null },
            { now: NOW, fetchPrs: () => [ghPr({ number: 9, created_at: daysAgo(90) })] },
        );
        expect(report.counts.flagged).toBe(1);
        expect(report.flagged[0].number).toBe(9);
        expect(humanText).toContain('#9');
    });

    it('reads --input JSON through the same path as the CLI', async () => {
        const directory = await createTempDir();
        const input = join(directory, 'prs.json');
        await writeFile(input, JSON.stringify([ghPr({ created_at: daysAgo(3) })]), 'utf8');
        const { report } = run(
            { repo: 'owner/repo', staleDays: 30, input },
            {
                now: NOW,
                fetchPrs: () => {
                    throw new Error('network must not be used');
                },
            },
        );
        expect(report.totalOpen).toBe(1);
        expect(report.counts.flagged).toBe(0);
    });
});

describe('CLI', () => {
    it('writes the JSON report and exits 0 without --fail-on-stale', async () => {
        const directory = await createTempDir();
        const input = join(directory, 'prs.json');
        const output = join(directory, 'report.json');
        await writeFile(
            input,
            JSON.stringify([ghPr({ number: 7, created_at: daysAgo(40) })]),
            'utf8',
        );
        const stdout = execFileSync(
            process.execPath,
            [scriptPath, '--input', input, '--output', output],
            { encoding: 'utf8', cwd: directory },
        );
        expect(stdout).toContain('#7');
        expect(JSON.parse(await readFile(output, 'utf8')).counts.flagged).toBe(1);
    });

    it('exits 1 with --fail-on-stale when a stale pull request is found', async () => {
        const directory = await createTempDir();
        const input = join(directory, 'prs.json');
        await writeFile(input, JSON.stringify([ghPr({ created_at: daysAgo(40) })]), 'utf8');
        let caught;
        try {
            execFileSync(process.execPath, [scriptPath, '--input', input, '--fail-on-stale'], {
                encoding: 'utf8',
                cwd: directory,
            });
        } catch (error) {
            caught = error;
        }
        expect(caught?.status).toBe(1);
    });

    it('exits 2 on a usage error', () => {
        let caught;
        try {
            execFileSync(process.execPath, [scriptPath, '--stale-days', 'soon'], {
                encoding: 'utf8',
            });
        } catch (error) {
            caught = error;
        }
        expect(caught?.status).toBe(2);
        expect(String(caught?.stderr)).toContain('--stale-days must be a non-negative integer.');
    });
});
