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
            return confirmer.confirm(text, {
                confirmLabel: RESTORE_PREVIEW_CONFIRM_LABEL,
                armedLabel: RESTORE_PREVIEW_ARMED_LABEL,
            });
        },
    };
}
