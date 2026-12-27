/**
 * Wave D slice 1 — smoke intermittency hardening (static integrity).
 *
 * The browser journeys run only in CI (steps 24-28; Chromium is
 * unavailable in the development sandbox), so this suite pins the
 * hardened patterns the PR #599 audit established, so a future edit
 * cannot silently reintroduce the races:
 *
 *  - Toast/status waits go through expectToast/expectElementText,
 *    which clear the retained text before the trigger. A bare
 *    `#toast` wait passes stale on the previous step's message
 *    (the toast keeps its text after fading), letting later steps
 *    race the operation they meant to wait for.
 *  - Dialogs go through armDialog: always handled, message asserted
 *    afterwards, never leaked into the next step. Asserting inside
 *    a page.once('dialog') handler leaves the dialog open on
 *    failure and the next locator timeout masks the root cause.
 *  - Every script records its segment/step and reports failures
 *    through the tracker (step + GitHub ::error annotation), and
 *    teardown runs through tracker.cleanup so it cannot mask the
 *    original failure.
 *  - No networkidle readiness waits, and exactly one fixed
 *    waitForTimeout (the drawdown wall-clock window, with its
 *    rationale) across the browser scripts.
 *  - The HTTP journey bounds every fetch, so a hung request fails
 *    its step instead of the whole CI job.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const readRepo = (path) => readFileSync(join(repoRoot, path), 'utf8');

const BROWSER_SCRIPTS = [
    'scripts/dashboard/fire-planner-browser-smoke.mjs',
    'scripts/dashboard/statement-reconciliation-browser-smoke.mjs',
    'scripts/dashboard/backtesting-backup-browser-smoke.mjs',
    'scripts/dashboard/e2e-product-journey.mjs',
];
const ALL_SCRIPTS = [...BROWSER_SCRIPTS, 'scripts/dashboard/e2e-http-journey.mjs'];
const HARNESS = 'scripts/dashboard/smoke-harness.mjs';

describe('smoke harness wiring', () => {
    it('harness and every smoke/journey script pass node --check', () => {
        for (const script of [HARNESS, ...ALL_SCRIPTS]) {
            expect(
                () => execFileSync(process.execPath, ['--check', join(repoRoot, script)],
                    { encoding: 'utf8' }),
                script,
            ).not.toThrow();
        }
    });

    it('every script reports failures and cleanup through the tracker', () => {
        for (const script of ALL_SCRIPTS) {
            const source = readRepo(script);
            expect(source, script).toContain("from './smoke-harness.mjs'");
            expect(source, script).toContain('createSmokeTracker(');
            expect(source, script).toContain('tracker.fail(error)');
            expect(source, script).toContain('tracker.cleanup(');
            // PASS lines go through the tracker so the last completed
            // segment is known when a later segment fails.
            expect(source, script).not.toContain("process.stdout.write('PASS:");
            expect(source, script).toContain('tracker.pass(');
        }
    });

    it('long single-segment journeys name their current step', () => {
        for (const script of ['scripts/dashboard/e2e-product-journey.mjs',
            'scripts/dashboard/e2e-http-journey.mjs']) {
            const steps = readRepo(script).match(/tracker\.step\(/g) ?? [];
            expect(steps.length, script).toBeGreaterThanOrEqual(10);
        }
    });

    it('the harness emits a GitHub error annotation naming the step', () => {
        const harness = readRepo(HARNESS);
        expect(harness).toContain("'::error title='");
        expect(harness).toContain('GITHUB_ACTIONS');
        expect(harness).toContain('last completed segment');
    });
});

describe('fresh-text waits, not stale toast/status waits', () => {
    it('no browser script waits on or reads #toast directly', () => {
        for (const script of BROWSER_SCRIPTS) {
            expect(readRepo(script), script).not.toContain('#toast');
        }
        // The only #toast reference lives in the harness helper.
        expect(readRepo(HARNESS)).toContain("expectElementText(page, '#toast'");
    });

    it('expectToast clears the element before running the trigger', () => {
        const harness = readRepo(HARNESS);
        const clearAt = harness.indexOf("element.textContent = ''");
        const triggerAt = harness.indexOf('const result = await trigger()');
        const waitAt = harness.indexOf('await page.waitForFunction(');
        expect(clearAt).toBeGreaterThan(-1);
        expect(triggerAt).toBeGreaterThan(clearAt);
        expect(waitAt).toBeGreaterThan(triggerAt);
    });

    it('repeated status waits use expectElementText', () => {
        const fire = readRepo('scripts/dashboard/fire-planner-browser-smoke.mjs');
        // CSV preview/commit and budget-saved messages repeat verbatim.
        expect(fire).toContain("expectElementText(page, '#investment-csv-status', 'Preview validated'");
        expect(fire).toContain("expectElementText(page, '#investment-csv-status', 'Import committed'");
        expect(fire).toContain("expectElementText(page, '#cash-flow-budget-message', 'Monthly category budget saved'");
        const journey = readRepo('scripts/dashboard/e2e-product-journey.mjs');
        // Corporate-action preview results repeat ('Checked 5 ...',
        // 'dividend income ₹90.00') across preview clicks.
        expect(journey).toContain(
            "expectElementText(page, '#investment-corporate-actions-preview-results'");
        // Database saves wait for a fresh toast, not retained text.
        expect(journey).toContain("expectToast(page, 'Complete private workspace saved'");
        const statement = readRepo('scripts/dashboard/statement-reconciliation-browser-smoke.mjs');
        expect(statement).toContain("expectToast(page, 'Complete private workspace saved'");
        // The statement save still also waits for its own PUT.
        expect(statement).toContain('page.waitForResponse(');
    });
});

describe('dialog handling', () => {
    it('no browser script registers a raw dialog handler', () => {
        for (const script of BROWSER_SCRIPTS) {
            expect(readRepo(script), script).not.toContain("page.once('dialog'");
            expect(readRepo(script), script).not.toContain('once(\'dialog\'');
        }
    });

    it('restore previews go through armRestorePreview, not a native dialog', () => {
        const harness = readRepo(HARNESS);
        expect(harness).toContain('export function armRestorePreview');
        expect(harness).toContain('#restore-preview-confirm-button');
        // Wave K1: destructive confirms use the generic in-page dialog.
        expect(harness).toContain('export function armConfirmDialog');
        expect(harness).toContain('#confirm-dialog-confirm-button');
        for (const script of BROWSER_SCRIPTS) {
            const source = readRepo(script);
            // No restore site may wait on a native confirm for the
            // preview; allocation/concentration confirms still do.
            expect(source, script).not.toMatch(/restore\w* = page\.waitForEvent\('dialog'\)/i);
        }
        const fire = readRepo('scripts/dashboard/fire-planner-browser-smoke.mjs');
        expect(fire).toContain('armRestorePreview(page');
        expect(fire).toContain('#database-last-restore-drill');
        const journey = readRepo('scripts/dashboard/e2e-product-journey.mjs');
        expect(journey).toContain('armRestorePreview(page');
        expect(journey).toContain('#audit-backup-last-drill');
    });

    it('armDialog always handles the dialog and cannot leak', () => {
        const harness = readRepo(HARNESS);
        expect(harness).toContain("page.off('dialog', handler)");
        expect(harness).toContain('No dialog arrived within');
        expect(harness).toContain('SMOKE_DEFAULT_TIMEOUT_MS = 30_000');
    });
});

describe('readiness and timeout discipline', () => {
    it('no networkidle readiness waits', () => {
        for (const script of ALL_SCRIPTS) {
            const source = readRepo(script);
            expect(source, script).not.toContain("waitUntil: 'networkidle'");
            expect(source, script).not.toContain("waitForLoadState('networkidle')");
        }
    });

    it('exactly one fixed waitForTimeout, with its wall-clock rationale', () => {
        let total = 0;
        for (const script of BROWSER_SCRIPTS) {
            total += (readRepo(script).match(/waitForTimeout\(/g) ?? []).length;
        }
        expect(total).toBe(1);
        const fire = readRepo('scripts/dashboard/fire-planner-browser-smoke.mjs');
        expect(fire).toContain('The one intentional fixed wait in this script');
        expect(fire).toContain('not a readiness sleep');
    });

    it('the HTTP journey bounds its fetches', () => {
        const http = readRepo('scripts/dashboard/e2e-http-journey.mjs');
        expect(http).toContain('AbortSignal.timeout(30000)');
        // call() is the single fetch path for journey requests.
        expect(http).toContain('signal: AbortSignal.timeout(30000), ...init');
    });

    it('product journey selects family options by label, not position', () => {
        const journey = readRepo('scripts/dashboard/e2e-product-journey.mjs');
        expect(journey).not.toContain('selectOption({ index:');
        expect(journey).toContain("selectOption({ label: 'E2E Self' })");
        expect(journey).toContain("selectOption({ label: 'Synthetic Bank' })");
    });

    it('audit restore is selected by backup id, not list position', () => {
        const journey = readRepo('scripts/dashboard/e2e-product-journey.mjs');
        expect(journey).not.toContain("locator('#audit-backup-list .family-row button').first()");
        expect(journey).toContain('createdBackupId');
    });
});
