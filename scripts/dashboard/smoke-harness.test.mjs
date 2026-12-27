/**
 * Wave D slice 1 — unit tests for the shared smoke harness.
 * The browser scripts themselves run only in CI; these tests pin the
 * harness semantics they rely on: fresh-text waits clear before the
 * trigger, dialogs are always handled and never leak, failure
 * annotations name the step, and cleanup never masks a failure.
 */
/* global setTimeout */
import { describe, expect, it } from 'vitest';

import {
    armConfirmDialog,
    armDialog,
    armRestorePreview,
    clearToast,
    createSmokeTracker,
    expectElementText,
    expectToast,
} from './smoke-harness.mjs';

function fakeStreams(env = {}) {
    const out = [];
    const err = [];
    return {
        out,
        err,
        streams: {
            stdout: { write: (chunk) => out.push(chunk) },
            stderr: { write: (chunk) => err.push(chunk) },
            env,
        },
    };
}

// Minimal page double: records the order of clear/trigger/wait and
// simulates the dashboard toast retaining its previous text.
function fakePage(initialText) {
    const calls = [];
    const element = { textContent: initialText, classList: { remove: () => {} } };
    globalThis.document = { querySelector: () => element };
    return {
        calls,
        element,
        async evaluate(fn, arg) {
            calls.push('clear');
            fn(arg);
        },
        async waitForFunction(fn, arg) {
            calls.push('wait');
            if (!fn(arg)) throw new Error('waitForFunction predicate never became true');
        },
    };
}

describe('smoke tracker', () => {
    it('prints PASS segments and names the failing segment in the annotation', () => {
        const { out, err, streams } = fakeStreams({ GITHUB_ACTIONS: 'true' });
        const tracker = createSmokeTracker('FIRE planner browser smoke', streams);
        tracker.pass('first segment done.');
        tracker.fail(new Error('boom: 100% broken\nsecond line'));
        expect(out.join('')).toBe('PASS: first segment done.\n');
        const stderr = err.join('');
        expect(stderr).toContain('failed during [segment after: first segment done.]');
        expect(stderr).toContain('last completed segment: first segment done.');
        // GitHub annotation: single line, % and newline escaped.
        const annotation = stderr.split('\n').find((line) => line.startsWith('::error'));
        expect(annotation).toContain('title=FIRE planner browser smoke smoke failure');
        expect(annotation).toContain('boom: 100%25 broken');
        // Wave P2: the bounded excerpt includes following lines
        // (Playwright call log), newline-escaped, plus elapsed.
        expect(annotation).toContain('second line');
        expect(annotation).toContain('elapsed');
        expect(annotation).not.toContain('\nsecond');
        expect(tracker.failed).toBe(true);
    });

    it('includes registered diagnostics and a bounded call-log excerpt in the annotation', () => {
        const { err, streams } = fakeStreams({ GITHUB_ACTIONS: 'true' });
        const tracker = createSmokeTracker('FIRE planner browser smoke', streams);
        tracker.pass('restore segment done.');
        tracker.diagnostics(() => [
            'url: http://127.0.0.1:1234/#fire',
            'pageerror: TypeError: boom',
            '',
            ...Array.from({ length: 20 }, (_, i) => 'extra-' + i + 'x'.repeat(400)),
        ]);
        const timeout = new Error('locator.click: Timeout 30000ms exceeded.\nCall log:\n  - waiting for locator("#restore")');
        tracker.fail(timeout);
        const stderr = err.join('');
        expect(stderr).toContain('Diagnostics:');
        expect(stderr).toContain('pageerror: TypeError: boom');
        const annotation = stderr.split('\n').find((line) => line.startsWith('::error'));
        expect(annotation).toContain('waiting for locator');
        expect(annotation).toContain('pageerror: TypeError: boom');
        expect(annotation.length).toBeLessThan(2000);
    });

    it('a throwing diagnostics provider never masks the original failure', () => {
        const { err, streams } = fakeStreams({ GITHUB_ACTIONS: 'true' });
        const tracker = createSmokeTracker('statement smoke', streams);
        tracker.diagnostics(() => { throw new Error('page already closed'); });
        tracker.fail(new Error('root cause timeout'));
        const stderr = err.join('');
        expect(stderr).toContain('root cause timeout');
        expect(stderr).toContain('diagnostics provider failed: page already closed');
        expect(tracker.failed).toBe(true);
    });

    it('uses the explicit step and skips the annotation outside GitHub Actions', () => {
        const { err, streams } = fakeStreams({});
        const tracker = createSmokeTracker('HTTP journey', streams);
        tracker.step('6. restart readiness');
        tracker.fail(new Error('nope'));
        expect(err.join('')).toContain('failed during [6. restart readiness]');
        expect(err.join('')).toContain('no segment completed');
        expect(err.join('')).not.toContain('::error');
    });

    it('watchdog fails a hung script naming the current step', async () => {
        const { err, streams } = fakeStreams({ GITHUB_ACTIONS: 'true' });
        let expired = false;
        const tracker = createSmokeTracker('FIRE planner browser smoke', {
            ...streams,
            watchdogMs: 10,
            onWatchdogExpire: () => { expired = true; },
        });
        tracker.pass('first segment done.');
        tracker.step('restore dialog segment');
        await new Promise((resolve) => { setTimeout(resolve, 40); });
        expect(expired).toBe(true);
        expect(tracker.failed).toBe(true);
        const stderr = err.join('');
        expect(stderr).toContain('Watchdog: script exceeded 10ms');
        expect(stderr).toContain('failed during [restore dialog segment]');
        expect(stderr).toContain('last completed segment: first segment done.');
        expect(stderr).toContain('::error');
    });

    it('cleanup failure never masks the original failure but fails a passing run', async () => {
        const { err, streams } = fakeStreams({});
        const failedTracker = createSmokeTracker('statement smoke', streams);
        failedTracker.fail(new Error('root cause'));
        await expect(failedTracker.cleanup(async () => { throw new Error('close failed'); }))
            .resolves.toBeUndefined();
        expect(err.join('')).toContain('Cleanup after statement smoke failed: close failed');

        const passingTracker = createSmokeTracker('statement smoke', streams);
        await expect(passingTracker.cleanup(async () => { throw new Error('close failed'); }))
            .rejects.toThrow('close failed');
        await expect(passingTracker.cleanup(async () => {})).resolves.toBeUndefined();
    });
});

describe('fresh-text waits', () => {
    it('clears the stale toast before the trigger, then waits for the new text', async () => {
        const page = fakePage('Complete private workspace saved to the local SQLite database.');
        const result = await expectToast(page, 'Complete private workspace saved', async () => {
            page.calls.push('trigger');
            // The stale text was cleared, so this wait can only be
            // satisfied by text the trigger itself produces.
            expect(page.element.textContent).toBe('');
            page.element.textContent = 'Complete private workspace saved to the local SQLite database.';
            return 'trigger-result';
        });
        expect(result).toBe('trigger-result');
        expect(page.calls).toEqual(['clear', 'trigger', 'wait']);
    });

    it('preCleared skips the clear evaluate that would deadlock on an open dialog', async () => {
        const page = fakePage('Restored full workspace');
        await clearToast(page);
        expect(page.element.textContent).toBe('');
        page.calls.length = 0;
        await expectToast(page, 'Restored full workspace', async () => {
            page.calls.push('trigger');
            page.element.textContent = 'Restored full workspace from backup.';
        }, { preCleared: true });
        // No second clear: with a modal dialog open, page.evaluate
        // never returns (PR #600 step 24 hang).
        expect(page.calls).toEqual(['trigger', 'wait']);
    });

    it('a trigger that produces no text fails the wait instead of passing stale', async () => {
        const page = fakePage('Preview validated');
        await expect(expectElementText(page, '#investment-csv-status', 'Preview validated',
            async () => { /* trigger produced nothing */ }))
            .rejects.toThrow('predicate never became true');
    });
});

describe('armDialog', () => {
    function fakeDialogPage() {
        const handlers = new Map();
        return {
            handlers,
            once(event, handler) { handlers.set(event, handler); },
            off(event, handler) {
                if (handlers.get(event) === handler) handlers.delete(event);
            },
            async emitDialog(message) {
                const handler = handlers.get('dialog');
                handlers.delete('dialog');
                const dialog = {
                    message: () => message,
                    accepted: false,
                    dismissed: false,
                    async accept() { this.accepted = true; },
                    async dismiss() { this.dismissed = true; },
                };
                await handler(dialog);
                return dialog;
            },
        };
    }

    it('always accepts and resolves with the message for later assertions', async () => {
        const page = fakeDialogPage();
        const armed = armDialog(page, 'accept');
        const dialog = await page.emitDialog('Delete saved goal "x"?');
        await expect(armed).resolves.toBe('Delete saved goal "x"?');
        expect(dialog.accepted).toBe(true);
    });

    it('dismisses when asked', async () => {
        const page = fakeDialogPage();
        const armed = armDialog(page, 'dismiss');
        const dialog = await page.emitDialog('Import cancelled?');
        await expect(armed).resolves.toBe('Import cancelled?');
        expect(dialog.dismissed).toBe(true);
    });

    it('rejects and removes the handler when no dialog arrives, so it cannot leak', async () => {
        const page = fakeDialogPage();
        const armed = armDialog(page, 'accept', { timeout: 10 });
        await expect(armed).rejects.toThrow('No dialog arrived within 10ms');
        expect(page.handlers.has('dialog')).toBe(false);
    });
});

describe('armRestorePreview', () => {
    function fakePreviewPage() {
        const clicks = [];
        const waits = [];
        return {
            clicks,
            waits,
            locator(selector) {
                return {
                    async waitFor(options) { waits.push([selector, options]); },
                    async textContent() { return 'Backup import preview\nFinancial records: 1'; },
                    async click() { clicks.push(selector); },
                };
            },
        };
    }

    it('accept arms then confirms (two clicks) and resolves the preview text', async () => {
        const page = fakePreviewPage();
        await expect(armRestorePreview(page, 'accept'))
            .resolves.toBe('Backup import preview\nFinancial records: 1');
        expect(page.waits[0][0]).toBe('#restore-preview-dialog');
        expect(page.clicks).toEqual([
            '#restore-preview-confirm-button', '#restore-preview-confirm-button',
        ]);
    });

    it('dismiss cancels with a single click', async () => {
        const page = fakePreviewPage();
        await expect(armRestorePreview(page, 'dismiss'))
            .resolves.toMatch(/Backup import preview/);
        expect(page.clicks).toEqual(['#restore-preview-cancel-button']);
    });

    it('a preview that never opens fails naming the toast and dialog state', async () => {
        const page = {
            locator() {
                return {
                    async waitFor() { throw new Error('locator.waitFor: Timeout 30000ms exceeded.'); },
                };
            },
            async evaluate() {
                return 'toast="Import cancelled." confirmOpen=true confirmText="Delete?"'
                    + ' restoreOpen=false restoreText=""';
            },
        };
        await expect(armRestorePreview(page, 'accept'))
            .rejects.toThrow(/did not become visible.*toast="Import cancelled\." confirmOpen=true/);
    });
});

describe('armConfirmDialog', () => {
    function fakeConfirmPage() {
        const clicks = [];
        const waits = [];
        return {
            clicks,
            waits,
            locator(selector) {
                return {
                    async waitFor(options) { waits.push([selector, options]); },
                    async textContent() { return 'Delete saved goal "x"? This cannot be undone.'; },
                    async click() { clicks.push(selector); },
                };
            },
        };
    }

    it('accept arms then confirms (two clicks) and resolves the message text', async () => {
        const page = fakeConfirmPage();
        await expect(armConfirmDialog(page, 'accept'))
            .resolves.toBe('Delete saved goal "x"? This cannot be undone.');
        expect(page.waits[0][0]).toBe('#confirm-dialog');
        expect(page.clicks).toEqual([
            '#confirm-dialog-confirm-button', '#confirm-dialog-confirm-button',
        ]);
    });

    it('dismiss cancels with a single click', async () => {
        const page = fakeConfirmPage();
        await expect(armConfirmDialog(page, 'dismiss'))
            .resolves.toMatch(/Delete saved goal/);
        expect(page.clicks).toEqual(['#confirm-dialog-cancel-button']);
    });
});
