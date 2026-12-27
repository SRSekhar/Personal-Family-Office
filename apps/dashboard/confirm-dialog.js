/**
 * Generic in-page confirmation dialog (Wave K1), generalizing the
 * Wave J3 restore-preview dialog pattern to the riskiest remaining
 * native `window.confirm` sites: destructive or irreversible actions
 * whose message names exactly what will be lost (SQLite save-over,
 * records-CSV replacement preview, record/goal deletion, historical
 * snapshot removal). Native confirm truncated long previews on some
 * platforms and blocked the page event loop; this dialog shows the
 * exact same message text, scrollable, as inert text.
 *
 * Guards match the restore preview, never weakened:
 *  - Fail-closed: cancel, Escape, backdrop click, a dialog that
 *    cannot open, or a second concurrent request all resolve
 *    `false` (nothing happens).
 *  - Two-step arming: the first confirm click only arms the button,
 *    a second click within 15 seconds confirms, and an armed button
 *    auto-disarms itself so a later stray click cannot proceed.
 *  - Single: one confirmation at a time; requests never stack.
 *  - The safe action (Cancel) takes initial focus.
 *
 * Remaining native confirms, ranked for a later wave (audit Wave K1):
 *  1. Cash-flow replacement previews (cashflow.js CSV/JSON/budget
 *     restore) — destructive, but that module is injected-window
 *     based and needs confirmer plumbing plus its smoke sites.
 *  2. Import-button / CSV-button pre-confirms (app.js) — they only
 *     gate opening the file picker; the destructive step behind
 *     them already re-confirms in-page (restore preview / CSV
 *     preview), and converting them must preserve the user
 *     activation the file picker requires.
 *  3. Immutable allocation/concentration policy saves — additive,
 *     prior versions preserved.
 *  4. Cash-flow transaction/budget deletes, duplicate-save and
 *     budget-copy confirms; investment-performance calculator CSV
 *     replace (unsaved calculator state only).
 *  5. Clear import-history log (log only, no financial data) and
 *     family-setup discard-unsaved-changes reload guard.
 */

export const CONFIRM_ARM_TIMEOUT_MS = 15000;
export const CONFIRM_DEFAULT_LABEL = 'Confirm';
export const CONFIRM_DEFAULT_ARMED_LABEL = 'Confirm — click again within 15 seconds';

export function createConfirmDialogConfirmer({
    dialog,
    titleText = null,
    messageText,
    confirmButton,
    cancelButton,
    armTimeoutMs = CONFIRM_ARM_TIMEOUT_MS,
    setTimeoutFn = setTimeout,
    clearTimeoutFn = clearTimeout,
}) {
    let pendingResolve = null;
    let armed = false;
    let disarmTimer = null;
    let confirmLabel = CONFIRM_DEFAULT_LABEL;
    let armedLabel = CONFIRM_DEFAULT_ARMED_LABEL;

    function disarm() {
        if (disarmTimer !== null) clearTimeoutFn(disarmTimer);
        disarmTimer = null;
        armed = false;
        confirmButton.textContent = confirmLabel;
        confirmButton.setAttribute('aria-pressed', 'false');
    }

    function settle(confirmed) {
        if (pendingResolve === null) return;
        const resolve = pendingResolve;
        pendingResolve = null;
        disarm();
        try {
            if (dialog.open) dialog.close();
        } catch { /* already closed; the verdict stands */ }
        resolve(confirmed);
    }

    confirmButton.addEventListener('click', () => {
        if (pendingResolve === null) return;
        if (!armed) {
            // First click only arms. Re-arming resets the window;
            // expiry disarms so the next click starts over.
            armed = true;
            confirmButton.textContent = armedLabel;
            confirmButton.setAttribute('aria-pressed', 'true');
            if (disarmTimer !== null) clearTimeoutFn(disarmTimer);
            disarmTimer = setTimeoutFn(disarm, armTimeoutMs);
            return;
        }
        settle(true);
    });
    cancelButton.addEventListener('click', () => settle(false));
    // Escape: the native cancel event. Prevent the default close so
    // settle() owns closing and the verdict is always recorded.
    dialog.addEventListener('cancel', (event) => {
        event.preventDefault();
        settle(false);
    });
    // Backdrop click (the dialog element itself is the target).
    dialog.addEventListener('click', (event) => {
        if (event.target === dialog) settle(false);
    });

    return {
        get isOpen() {
            return pendingResolve !== null;
        },
        /**
         * Show the message and resolve true only on an armed second
         * confirm click. Every other path resolves false.
         */
        confirm(text, options = {}) {
            if (pendingResolve !== null || dialog.open) {
                return Promise.resolve(false);
            }
            confirmLabel = options.confirmLabel ?? CONFIRM_DEFAULT_LABEL;
            armedLabel = options.armedLabel ?? CONFIRM_DEFAULT_ARMED_LABEL;
            if (titleText && options.title !== undefined) {
                // Inert text: a record or goal name in the title can
                // never become markup.
                titleText.textContent = String(options.title);
            }
            // Inert text: a file, record or goal name in the message
            // can never become markup.
            messageText.textContent = String(text);
            disarm();
            return new Promise((resolve) => {
                pendingResolve = resolve;
                try {
                    dialog.showModal();
                } catch {
                    // No modal support or the dialog is already open:
                    // fail closed rather than proceeding unconfirmed.
                    pendingResolve = null;
                    resolve(false);
                    return;
                }
                cancelButton.focus();
            });
        },
    };
}
