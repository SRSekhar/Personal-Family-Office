/**
 * In-page restore-preview confirmation (Wave J3), replacing
 * `window.confirm` for the workspace-restore preview only. The
 * native confirm truncated the long preview (provenance, divergence
 * and per-collection counts) on some platforms and blocked the page
 * event loop; this dialog shows the exact same preview text,
 * scrollable, as inert text.
 *
 * Guards are preserved and strengthened, never weakened:
 *  - Fail-closed: cancel, Escape, backdrop click, a dialog that
 *    cannot open, or a second concurrent request all resolve
 *    `false` (nothing is imported).
 *  - Two-step arming, the Wave H audit-backup pattern: the first
 *    confirm click only arms the button, a second click within
 *    15 seconds confirms, and an armed button auto-disarms itself
 *    so a later stray click cannot start a restore.
 *  - Single: one preview at a time; the restore path already
 *    refuses interleaved restores, and this refuses to stack.
 *  - The safe action (Cancel) takes initial focus.
 */

export const RESTORE_PREVIEW_ARM_TIMEOUT_MS = 15000;
export const RESTORE_PREVIEW_CONFIRM_LABEL = 'Import this backup';
export const RESTORE_PREVIEW_ARMED_LABEL = 'Confirm restore — click again within 15 seconds';

export function createRestorePreviewConfirmer({
    dialog,
    previewText,
    confirmButton,
    cancelButton,
    armTimeoutMs = RESTORE_PREVIEW_ARM_TIMEOUT_MS,
    setTimeoutFn = setTimeout,
    clearTimeoutFn = clearTimeout,
}) {
    let pendingResolve = null;
    let armed = false;
    let disarmTimer = null;

    function disarm() {
        if (disarmTimer !== null) clearTimeoutFn(disarmTimer);
        disarmTimer = null;
        armed = false;
        confirmButton.textContent = RESTORE_PREVIEW_CONFIRM_LABEL;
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
            confirmButton.textContent = RESTORE_PREVIEW_ARMED_LABEL;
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
         * Show the preview and resolve true only on an armed second
         * confirm click. Every other path resolves false.
         */
        confirm(text) {
            if (pendingResolve !== null || dialog.open) {
                return Promise.resolve(false);
            }
            // Inert text: a backup file name or collection label in
            // the preview can never become markup.
            previewText.textContent = String(text);
            disarm();
            return new Promise((resolve) => {
                pendingResolve = resolve;
                try {
                    dialog.showModal();
                } catch {
                    // No modal support or the dialog is already open:
                    // fail closed rather than importing unconfirmed.
                    pendingResolve = null;
                    resolve(false);
                    return;
                }
                cancelButton.focus();
            });
        },
    };
}
