/**
 * Shared hardening for the CI browser/HTTP smoke and journey scripts
 * (CI steps 24-28). Wave D slice 1: the PR #599 intermittency audit
 * found that the remaining races were mostly in the scripts, not the
 * product:
 *
 *  - Stale text waits. The dashboard toast keeps its text after it
 *    fades (app.js only removes the `visible` class), and status
 *    elements keep their last message, so waiting for a text that an
 *    earlier step already produced passes instantly while the real
 *    operation is still in flight. `expectToast` /
 *    `expectElementText` clear the element BEFORE running the
 *    trigger, so the waited-for text can only be produced by this
 *    trigger. The assertions are unchanged; only freshness is added.
 *  - The restore preview is an in-page dialog (Wave J3):
 *    armRestorePreview is its armDialog equivalent. Wave K1 moved
 *    the riskiest destructive confirms (save-over, records-CSV
 *    replacement, record/goal deletion, snapshot removal) to a
 *    generic in-page confirm dialog, and Wave L2 converted the
 *    ranked remainder (cash-flow previews/deletes, file-picker
 *    pre-confirms, policy saves, calculator CSV replace, import
 *    history, family reload): armConfirmDialog is theirs. No
 *    native confirm remains in the dashboard; armDialog stays for
 *    any future native dialog (alert/beforeunload).
 *  - Dialog handlers that assert before accept/dismiss. A failed
 *    assert inside a `page.once('dialog')` handler leaves the dialog
 *    open, blocks the page, and the next locator timeout masks the
 *    real failure; a handler that is never consumed leaks into the
 *    next step's dialog. `armDialog` always handles the dialog,
 *    resolves with its message for assertions afterwards, and
 *    rejects if no dialog arrives within the Playwright default
 *    timeout instead of leaking.
 *  - Uncapturable failures. Each script records its last completed
 *    PASS segment (and explicit steps where a script has one long
 *    segment); on failure `tracker.fail` prints the step, the error
 *    and, under GitHub Actions, a `::error` annotation naming the
 *    script and step, so the failing segment is visible in the CI
 *    summary without downloading logs or artifacts. Wave P2: the
 *    annotation also carries elapsed time, a bounded excerpt of
 *    the error beyond its first line (Playwright timeouts put the
 *    locator/call-log there — the first line alone was generic,
 *    which is why intermittent smoke root causes stayed
 *    uncaptured when CI logs were inaccessible), and any
 *    diagnostics a script registers via `tracker.diagnostics`
 *    (accumulated page errors, console errors, failed requests,
 *    current URL). Diagnostics are bounded and best-effort: a
 *    throwing provider is reported, never masks the failure.
 *  - Cleanup masking. `tracker.cleanup` runs finally-block teardown
 *    so a close/remove failure is reported but never replaces the
 *    original failure; on an otherwise passing run a cleanup failure
 *    still fails the script.
 *
 * Nothing here weakens an assertion, raises a timeout, or retries an
 * operation: waits keep the Playwright default timeout unless the
 * call site already specified a shorter one.
 */
/* global clearTimeout, setTimeout */
import process from 'node:process';

// Playwright's default action/wait timeout. armDialog uses the same
// bound so a missing dialog fails in the same time a waitForEvent
// would, instead of hanging until the CI job timeout.
export const SMOKE_DEFAULT_TIMEOUT_MS = 30_000;

// Whole-script watchdog. PR #600's Build job was cancelled by the
// 20-minute job timeout twice with no annotation naming the step, so
// a hang anywhere in a smoke/journey script was indistinguishable
// from a hung Chromium install. Every script using the tracker now
// fails itself, with the current step in a ::error annotation, well
// before the job timeout: normal scripts finish in tens of seconds,
// so five minutes is a hang, not a slow pass. This only converts a
// silent cancellation into an annotated failure; it does not retry,
// skip, or weaken any assertion.
export const SMOKE_WATCHDOG_MS = 300_000;

function escapeAnnotationData(value) {
    return String(value)
        .replaceAll('%', '%25')
        .replaceAll('\r', '%0D')
        .replaceAll('\n', '%0A');
}

function escapeAnnotationProperty(value) {
    return escapeAnnotationData(value)
        .replaceAll(':', '%3A')
        .replaceAll(',', '%2C');
}

/**
 * One tracker per smoke/journey script. `pass` records (and prints)
 * a completed segment; `step` names the segment currently running
 * for scripts whose PASS line only comes at the end; `fail` prints
 * the failure with the step context and the GitHub annotation.
 */
export function createSmokeTracker(name, streams = {}) {
    const stdout = streams.stdout ?? process.stdout;
    const stderr = streams.stderr ?? process.stderr;
    const env = streams.env ?? process.env;
    let currentStep = 'startup';
    let lastPass = null;
    let failed = false;
    let diagnosticsProvider = null;
    const startedAt = Date.now();
    let lastPassAt = null;

    const watchdogMs = streams.watchdogMs ?? SMOKE_WATCHDOG_MS;
    const onWatchdogExpire = streams.onWatchdogExpire
        ?? (() => process.exit(1));
    const watchdog = setTimeout(() => {
        tracker.fail(new Error(
            'Watchdog: script exceeded ' + watchdogMs + 'ms during ['
            + currentStep + ']; treating the hang as a failure so the '
            + 'step is named instead of the job timing out silently.',
        ));
        onWatchdogExpire();
    }, watchdogMs);
    // Never keep a finished script alive for the watchdog; a genuine
    // hang keeps the event loop busy via browser/server handles, so
    // the timer still fires then.
    watchdog.unref?.();

    const tracker = {
        get failed() { return failed; },
        get currentStep() { return currentStep; },
        get lastPass() { return lastPass; },

        step(label) {
            currentStep = label;
        },

        /** Register a best-effort failure-evidence provider: () => string[]. */
        diagnostics(provider) {
            diagnosticsProvider = provider;
        },

        pass(message) {
            lastPass = message;
            lastPassAt = Date.now();
            currentStep = 'segment after: ' + message;
            stdout.write('PASS: ' + message + '\n');
        },

        fail(error) {
            failed = true;
            const detail = error instanceof Error ? error.stack ?? error.message : String(error);
            const context = lastPass
                ? 'last completed segment: ' + lastPass
                : 'no segment completed';
            const elapsedMs = Date.now() - startedAt;
            const sincePass = lastPassAt === null
                ? 'no PASS yet'
                : (Date.now() - lastPassAt) + 'ms since last PASS';
            // Bounded error excerpt: first line plus the following
            // lines (Playwright call log / locator), capped so the
            // annotation stays readable.
            const excerpt = detail.split('\n').slice(0, 8).join(' | ').slice(0, 900);
            let diagnostics = [];
            if (diagnosticsProvider) {
                try {
                    const provided = diagnosticsProvider();
                    diagnostics = (Array.isArray(provided) ? provided : [provided])
                        .filter((entry) => entry !== null && entry !== undefined && String(entry) !== '')
                        .slice(0, 10)
                        .map((entry) => String(entry).slice(0, 300));
                } catch (providerError) {
                    diagnostics = ['diagnostics provider failed: '
                        + (providerError instanceof Error ? providerError.message : String(providerError))];
                }
            }
            stderr.write(
                'FAIL: ' + name + ' — failed during [' + currentStep + '] (' + context
                + '; elapsed ' + elapsedMs + 'ms, ' + sincePass + ')\n'
                + detail + '\n'
                + (diagnostics.length > 0
                    ? 'Diagnostics:\n' + diagnostics.map((entry) => '  - ' + entry).join('\n') + '\n'
                    : ''),
            );
            if (env.GITHUB_ACTIONS === 'true') {
                const annotation = ('Failed during [' + currentStep + '] (' + context
                    + '; elapsed ' + elapsedMs + 'ms, ' + sincePass + '): ' + excerpt
                    + (diagnostics.length > 0 ? ' || Diagnostics: ' + diagnostics.join(' | ') : ''))
                    .slice(0, 1800);
                stderr.write(
                    '::error title=' + escapeAnnotationProperty(name + ' smoke failure')
                    + '::' + escapeAnnotationData(annotation) + '\n',
                );
            }
        },

        /**
         * Run finally-block teardown. A teardown failure is always
         * reported; it only fails the script when the script itself
         * had not already failed, so it never masks the root cause.
         */
        async cleanup(teardown) {
            try {
                await teardown();
            } catch (error) {
                const detail = error instanceof Error ? error.message : String(error);
                stderr.write('Cleanup after ' + name + ' failed: ' + detail + '\n');
                if (!failed) throw error;
            }
        },
    };
    return tracker;
}

/**
 * Clear an element's text, run the trigger, then wait for the
 * element to contain `text`. Clearing first is what makes the wait
 * proof that THIS trigger produced the text: status/toast elements
 * otherwise retain the previous step's identical message and the
 * wait passes stale (the statement-smoke save race fixed in Wave C,
 * generalised). Returns the trigger's result.
 */
export async function clearElementText(page, selector) {
    await page.evaluate((target) => {
        const element = globalThis.document.querySelector(target);
        if (element) {
            element.textContent = '';
            element.classList.remove('visible');
        }
    }, selector);
}

/** clearElementText for the dashboard toast (`#toast`). */
export function clearToast(page) {
    return clearElementText(page, '#toast');
}


/**
 * Best-effort page-state detail for timeout annotations: toast,
 * dialog states, workspace message/error texts, invalid controls
 * and disabled submits, capped so the annotation stays readable.
 * A refused operation usually reports in one of those elements;
 * without this the annotation is a generic locator/wait timeout
 * and the cause stays uncaptured (PR #617).
 */
export async function pageStateDetail(page) {
    try {
        return await page.evaluate(() => {
            const text = (selector) => globalThis.document.querySelector(selector)?.textContent?.trim().slice(0, 200) ?? '';
            const open = (selector) => globalThis.document.querySelector(selector)?.open === true;
            const messages = [...globalThis.document.querySelectorAll('[id$="-message"], [id$="-error"], [id$="-status"]')]
                .filter((node) => !node.hidden && node.textContent.trim())
                .slice(0, 5)
                .map((node) => node.id + '="' + node.textContent.trim().slice(0, 160) + '"')
                .join(' ');
            const invalid = [...globalThis.document.querySelectorAll('form :invalid')]
                .slice(0, 4)
                .map((node) => node.id || node.name || node.className)
                .join(',');
            const disabledSubmits = globalThis.document
                .querySelectorAll('form button[type="submit"]:disabled').length;
            return 'toast="' + text('#toast') + '" confirmOpen=' + open('#confirm-dialog')
                + ' confirmText="' + text('#confirm-dialog-text') + '"'
                + ' restoreOpen=' + open('#restore-preview-dialog')
                + ' restoreText="' + text('#restore-preview-text') + '"'
                + ' messages=[' + messages + '] invalid=[' + invalid + ']'
                + ' disabledSubmits=' + disabledSubmits;
        });
    } catch {
        return 'page state unavailable';
    }
}

export async function expectElementText(page, selector, text, trigger, options = {}) {
    // A modal dialog blocks page.evaluate, so when the trigger is
    // accepting/dismissing an already-open dialog the caller must
    // clear BEFORE opening that dialog (clearToast) and pass
    // preCleared; clearing here would deadlock until the watchdog.
    // That deadlock is exactly what hung PR #600 step 24 at startup.
    if (!options.preCleared) await clearElementText(page, selector);
    const result = await trigger();
    try {
        await page.waitForFunction(
            ({ target, expected }) => globalThis.document.querySelector(target)?.textContent.includes(expected),
            { target: selector, expected: text },
            options.timeout === undefined ? undefined : { timeout: options.timeout },
        );
    } catch (error) {
        throw new Error(
            'Element ' + selector + ' did not contain "' + text + '"; '
            + await pageStateDetail(page) + ' (original: '
            + (error instanceof Error ? error.message.split('\n')[0] : String(error)) + ')',
            { cause: error },
        );
    }
    return result;
}

/** expectElementText for the dashboard toast (`#toast`). */
export function expectToast(page, text, trigger, options = {}) {
    return expectElementText(page, '#toast', text, trigger, options);
}

/**
 * Arm a one-shot dialog handler BEFORE the trigger runs. The dialog
 * is always accepted/dismissed (assertions on the message happen on
 * the resolved value afterwards, never inside the handler), and the
 * promise rejects after the Playwright default timeout if no dialog
 * arrives, removing the listener so it cannot consume a later
 * step's dialog.
 */
export function armDialog(page, action = 'accept', options = {}) {
    const timeout = options.timeout ?? SMOKE_DEFAULT_TIMEOUT_MS;
    return new Promise((resolve, reject) => {
        const handler = async (dialog) => {
            clearTimeout(timer);
            const message = dialog.message();
            try {
                if (action === 'dismiss') await dialog.dismiss();
                else await dialog.accept();
                resolve(message);
            } catch (error) {
                reject(error);
            }
        };
        const timer = setTimeout(() => {
            page.off('dialog', handler);
            reject(new Error(
                'No dialog arrived within ' + timeout + 'ms; the armed handler was removed '
                + 'so it cannot consume a later dialog.',
            ));
        }, timeout);
        timer.unref?.();
        page.once('dialog', handler);
    });
}

/**
 * Wave J3: the workspace-restore preview is an in-page dialog, not a
 * native confirm, so armDialog cannot handle it. Arm this BEFORE the
 * trigger (file selection / restore click), exactly like armDialog:
 * it waits for the preview dialog, captures the exact preview text
 * for assertions afterwards, then cancels ('dismiss') or arms and
 * confirms ('accept' — two clicks, the product's two-step guard).
 * A preview that never arrives rejects after the Playwright default
 * timeout instead of hanging the script.
 */
async function armInPageDialog(page, action, options, selectors) {
    const timeout = options.timeout ?? SMOKE_DEFAULT_TIMEOUT_MS;
    const dialog = page.locator(selectors.dialog);
    try {
        await dialog.waitFor({ state: 'visible', timeout });
    } catch (error) {
        // A dialog that never opens is otherwise an uncapturable
        // locator timeout (PR #617): name what the page showed
        // instead — toast (a refusal/failure message), either
        // dialog's open state and text — in the first line, so the
        // CI annotation carries the cause. Diagnostics only; the
        // failure itself is unchanged.
        const detail = await pageStateDetail(page);
        throw new Error(
            'In-page dialog ' + selectors.dialog + ' did not become visible within '
            + timeout + 'ms; ' + detail + ' (original: '
            + (error instanceof Error ? error.message.split('\n')[0] : String(error)) + ')',
            { cause: error },
        );
    }
    const message = await page.locator(selectors.text).textContent();
    if (action === 'dismiss') {
        await page.locator(selectors.cancel).click();
    } else {
        const confirm = page.locator(selectors.confirm);
        await confirm.click();
        await confirm.click();
    }
    return message ?? '';
}

export function armRestorePreview(page, action = 'accept', options = {}) {
    return armInPageDialog(page, action, options, {
        dialog: '#restore-preview-dialog',
        text: '#restore-preview-text',
        cancel: '#restore-preview-cancel-button',
        confirm: '#restore-preview-confirm-button',
    });
}

/**
 * Wave K1/L2: destructive-action confirmations (SQLite save-over,
 * records-CSV replacement preview, record/goal deletion, historical
 * snapshot removal, cash-flow replacement previews and deletes,
 * file-picker pre-confirms, policy saves, calculator CSV replace,
 * import-history clear, family reload guard) are an in-page
 * dialog, not a native confirm. Same contract as
 * armRestorePreview: arm BEFORE the trigger, the exact message
 * text resolves for assertions afterwards, 'accept' arms then
 * confirms (two clicks), 'dismiss' cancels, and a dialog that
 * never arrives rejects after the Playwright default timeout.
 */
export function armConfirmDialog(page, action = 'accept', options = {}) {
    return armInPageDialog(page, action, options, {
        dialog: '#confirm-dialog',
        text: '#confirm-dialog-text',
        cancel: '#confirm-dialog-cancel-button',
        confirm: '#confirm-dialog-confirm-button',
    });
}
