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
 *    cannot open, a dialog closed externally while pending, or a
 *    second concurrent request all resolve `false` (nothing
 *    happens). Wave M1 audit: an external close previously left
 *    the pending promise unsettled forever, hanging the caller
 *    and refusing every later confirmation until reload.
 *  - Two-step arming: the first confirm click only arms the button,
 *    a second click within 15 seconds confirms, and an armed button
 *    auto-disarms itself so a later stray click cannot proceed.
 *  - Single: one confirmation at a time; requests never stack.
 *  - The safe action (Cancel) takes initial focus.
 *
 * Wave L2 converted the ranked remainder (audit Wave K1), in
 * ranked order: (1) cash-flow replacement previews (CSV/JSON/budget
 * restore), (2) import-button / CSV-button pre-confirms — the
 * second confirm click supplies the user activation the file
 * picker needs, and the destructive step behind them still
 * re-confirms in-page, (3) immutable allocation/concentration
 * policy saves, (4) cash-flow transaction/budget deletes,
 * duplicate-save and budget-copy confirms plus the
 * investment-performance calculator CSV replace, and (5) clear
 * import-history log and the family-setup discard-unsaved-changes
 * reload guard. No native `window.confirm` sites remain in the
 * dashboard; callers re-validate state that could change while
 * the dialog is open before acting on a confirmation.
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
        // A label/attribute failure must never strand the verdict:
        // the promise always settles with what the user chose.
        try { disarm(); } catch { /* the verdict stands */ }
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
    // External close (programmatic close(), a form method=dialog
    // submit, browser UI): settle false instead of hanging the
    // caller and blocking every later confirmation. The open
    // check ignores the queued close event from settle()'s own
    // close() when a new confirmation has already opened, so a
    // stale event can never cancel a fresh request.
    dialog.addEventListener('close', () => {
        if (!dialog.open) settle(false);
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
            try {
                confirmLabel = options.confirmLabel ?? CONFIRM_DEFAULT_LABEL;
                armedLabel = options.armedLabel ?? CONFIRM_DEFAULT_ARMED_LABEL;
                if (titleText) {
                    // Inert text: a record or goal name in the title
                    // can never become markup. A request without a
                    // title resets to the generic heading instead of
                    // inheriting the previous action's title, which
                    // could misname what is being confirmed.
                    titleText.textContent = options.title !== undefined
                        ? String(options.title) : 'Are you sure?';
                }
                // Inert text: a file, record or goal name in the
                // message can never become markup.
                messageText.textContent = String(text);
                disarm();
            } catch {
                // A broken dialog element fails closed, never throws
                // into a caller that may not catch (unhandled
                // rejection / page error) and never proceeds.
                return Promise.resolve(false);
            }
            return new Promise((resolve) => {
                pendingResolve = resolve;
                try {
                    dialog.showModal();
                    cancelButton.focus();
                } catch {
                    // No modal support, the dialog is already open,
                    // or focus failed after opening: fail closed
                    // rather than proceeding unconfirmed, and clear
                    // the pending state so later requests are not
                    // refused forever by a dead one.
                    pendingResolve = null;
                    try { if (dialog.open) dialog.close(); } catch { /* verdict stands */ }
                    resolve(false);
                }
            });
        },
    };
}

// One shared confirmer per document, bound to the single
// #confirm-dialog element in index.html, so every module confirms
// through the same dialog instance: requests can never stack, and
// a second concurrent request fails closed. Modules that used to
// call window.confirm/globalThis.confirm (cashflow, family-setup,
// mission6-views, the policy workspaces, the performance
// calculator) call confirmInPage instead; app.js keeps its
// confirmDestructive wrapper on top of it.
const sharedConfirmers = new WeakMap();

/**
 * Confirm in-page through the shared #confirm-dialog. Fail-closed:
 * a missing document/dialog element, an open restore preview (a
 * confirmation must never stack over it), or any path other than
 * the armed second confirm click resolves `false`.
 */
export function confirmInPage(text, options = {}, documentRef = globalThis.document) {
    try {
        if (!documentRef || typeof documentRef.querySelector !== 'function') {
            return Promise.resolve(false);
        }
        if (documentRef.querySelector('#restore-preview-dialog')?.open) {
            return Promise.resolve(false);
        }
        let confirmer = sharedConfirmers.get(documentRef);
        if (!confirmer) {
            const dialog = documentRef.querySelector('#confirm-dialog');
            const messageText = documentRef.querySelector('#confirm-dialog-text');
            const confirmButton = documentRef.querySelector('#confirm-dialog-confirm-button');
            const cancelButton = documentRef.querySelector('#confirm-dialog-cancel-button');
            if (!dialog || !messageText || !confirmButton || !cancelButton) {
                return Promise.resolve(false);
            }
            confirmer = createConfirmDialogConfirmer({
                dialog,
                titleText: documentRef.querySelector('#confirm-dialog-title'),
                messageText,
                confirmButton,
                cancelButton,
            });
            sharedConfirmers.set(documentRef, confirmer);
        }
        return confirmer.confirm(text, options);
    } catch {
        // A throwing querySelector or element binding fails closed.
        return Promise.resolve(false);
    }
}
