/**
 * In-page restore-preview confirmation (Wave J3), replacing
 * `window.confirm` for the workspace-restore preview. The native
 * confirm truncated the long preview (provenance, divergence and
 * per-collection counts) on some platforms and blocked the page
 * event loop; this dialog shows the exact same preview text,
 * scrollable, as inert text.
 *
 * Wave K1 generalized the pattern into confirm-dialog.js; this
 * module is the restore-specific wrapper preserving the J3 labels
 * and API. Guards (fail-closed, two-step 15s arming, single,
 * Cancel focused first) live in the generic confirmer.
 *
 * Wave M1 audit: stacking was refused only one way (a confirm
 * over the restore preview). The reverse was open — an async
 * backup read could finish while a destructive confirmation was
 * pending and stack the restore preview over it; after the
 * restore landed, the stale confirmation underneath could still
 * act on the restored workspace. `isBlocked` closes that
 * direction: the preview refuses to open over a pending confirm.
 */

import { CONFIRM_ARM_TIMEOUT_MS, createConfirmDialogConfirmer } from './confirm-dialog.js';

export const RESTORE_PREVIEW_ARM_TIMEOUT_MS = CONFIRM_ARM_TIMEOUT_MS;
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
    isBlocked = null,
}) {
    const confirmer = createConfirmDialogConfirmer({
        dialog,
        messageText: previewText,
        confirmButton,
        cancelButton,
        armTimeoutMs,
        setTimeoutFn,
        clearTimeoutFn,
    });
    return {
        get isOpen() {
            return confirmer.isOpen;
        },
        confirm(text) {
            // Fail closed rather than stack over a pending
            // destructive confirmation (see header). A throwing
            // probe also fails closed.
            try {
                if (isBlocked && isBlocked()) return Promise.resolve(false);
            } catch {
                return Promise.resolve(false);
            }
            return confirmer.confirm(text, {
                confirmLabel: RESTORE_PREVIEW_CONFIRM_LABEL,
                armedLabel: RESTORE_PREVIEW_ARMED_LABEL,
            });
        },
    };
}
