import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
    CONFIRM_ARM_TIMEOUT_MS,
    createConfirmDialogConfirmer,
} from '../confirm-dialog.js';

// Wave K1: generic in-page confirmation for the riskiest destructive
// native confirms (SQLite save-over, records-CSV replacement,
// record/goal deletion, historical-snapshot removal), generalizing
// the Wave J3 restore-preview pattern. Synthetic data only.

class StubElement {
    constructor() {
        this.textContent = '';
        this.listeners = new Map();
        this.attributes = new Map();
        this.focused = false;
    }
    addEventListener(type, handler) {
        this.listeners.set(type, handler);
    }
    setAttribute(name, value) {
        this.attributes.set(name, value);
    }
    focus() {
        this.focused = true;
    }
    click() {
        this.listeners.get('click')?.({ target: this });
    }
}

class StubDialog extends StubElement {
    constructor() {
        super();
        this.open = false;
        this.failShowModal = false;
    }
    showModal() {
        if (this.failShowModal || this.open) throw new Error('InvalidStateError');
        this.open = true;
    }
    close() {
        this.open = false;
    }
    escape() {
        let prevented = false;
        this.listeners.get('cancel')?.({ preventDefault: () => { prevented = true; } });
        return prevented;
    }
    backdropClick() {
        this.listeners.get('click')?.({ target: this });
    }
}

function makeConfirmer() {
    const dialog = new StubDialog();
    const titleText = new StubElement();
    const messageText = new StubElement();
    const confirmButton = new StubElement();
    const cancelButton = new StubElement();
    const timers = [];
    const confirmer = createConfirmDialogConfirmer({
        dialog,
        titleText,
        messageText,
        confirmButton,
        cancelButton,
        setTimeoutFn: (fn, ms) => {
            const timer = { fn, ms, cleared: false };
            timers.push(timer);
            return timer;
        },
        clearTimeoutFn: (timer) => { timer.cleared = true; },
    });
    return { dialog, titleText, messageText, confirmButton, cancelButton, timers, confirmer };
}

const DELETE_OPTIONS = {
    title: 'Delete record',
    confirmLabel: 'Delete record',
    armedLabel: 'Confirm delete — click again within 15 seconds',
};

describe('generic confirm dialog (Wave K1)', () => {
    it('shows title and message as inert text and focuses Cancel first', async () => {
        const { dialog, titleText, messageText, cancelButton, confirmer } = makeConfirmer();
        const pending = confirmer.confirm(
            'Delete "<img src=x onerror=alert(1)>" from this workspace?', DELETE_OPTIONS);
        expect(dialog.open).toBe(true);
        expect(titleText.textContent).toBe('Delete record');
        expect(messageText.textContent).toContain('<img src=x onerror=alert(1)>');
        expect(cancelButton.focused).toBe(true);
        cancelButton.click();
        await expect(pending).resolves.toBe(false);
        expect(dialog.open).toBe(false);
    });

    it('confirms only on the armed second click within 15 seconds', async () => {
        const { confirmButton, timers, confirmer } = makeConfirmer();
        const pending = confirmer.confirm('Delete?', DELETE_OPTIONS);
        let settled = false;
        pending.then(() => { settled = true; });
        expect(confirmButton.textContent).toBe('Delete record');
        confirmButton.click();
        await Promise.resolve();
        expect(settled).toBe(false);
        expect(confirmButton.textContent).toBe(DELETE_OPTIONS.armedLabel);
        expect(confirmButton.attributes.get('aria-pressed')).toBe('true');
        expect(timers).toHaveLength(1);
        expect(timers[0].ms).toBe(CONFIRM_ARM_TIMEOUT_MS);
        expect(CONFIRM_ARM_TIMEOUT_MS).toBe(15000);
        confirmButton.click();
        await expect(pending).resolves.toBe(true);
        expect(confirmButton.textContent).toBe('Delete record');
        expect(timers[0].cleared).toBe(true);
    });

    it('auto-disarms after 15s so a later stray click only re-arms', async () => {
        const { confirmButton, timers, confirmer } = makeConfirmer();
        const pending = confirmer.confirm('Delete?', DELETE_OPTIONS);
        confirmButton.click();
        timers[0].fn();
        expect(confirmButton.textContent).toBe('Delete record');
        expect(confirmButton.attributes.get('aria-pressed')).toBe('false');
        let settled = false;
        pending.then(() => { settled = true; });
        confirmButton.click();
        await Promise.resolve();
        expect(settled).toBe(false);
        confirmButton.click();
        await expect(pending).resolves.toBe(true);
    });

    it('fails closed on Escape and backdrop click', async () => {
        const first = makeConfirmer();
        const escaped = first.confirmer.confirm('Delete?', DELETE_OPTIONS);
        expect(first.dialog.escape()).toBe(true);
        await expect(escaped).resolves.toBe(false);
        expect(first.dialog.open).toBe(false);

        const second = makeConfirmer();
        const backdrop = second.confirmer.confirm('Delete?', DELETE_OPTIONS);
        second.dialog.backdropClick();
        await expect(backdrop).resolves.toBe(false);
        expect(second.dialog.open).toBe(false);
    });

    it('fails closed when the dialog cannot open or one is already pending', async () => {
        const { dialog, cancelButton, confirmer } = makeConfirmer();
        dialog.failShowModal = true;
        await expect(confirmer.confirm('Delete?', DELETE_OPTIONS)).resolves.toBe(false);
        expect(confirmer.isOpen).toBe(false);

        dialog.failShowModal = false;
        const pending = confirmer.confirm('Delete?', DELETE_OPTIONS);
        await expect(confirmer.confirm('Delete again?', DELETE_OPTIONS)).resolves.toBe(false);
        expect(confirmer.isOpen).toBe(true);
        cancelButton.click();
        await expect(pending).resolves.toBe(false);
    });

    it('resets labels per request so one action cannot inherit another', async () => {
        const { confirmButton, cancelButton, confirmer } = makeConfirmer();
        const first = confirmer.confirm('Delete?', DELETE_OPTIONS);
        cancelButton.click();
        await expect(first).resolves.toBe(false);
        const second = confirmer.confirm('Replace?', {
            title: 'Replace SQLite workspace',
            confirmLabel: 'Replace SQLite workspace',
            armedLabel: 'Confirm save-over — click again within 15 seconds',
        });
        expect(confirmButton.textContent).toBe('Replace SQLite workspace');
        confirmButton.click();
        expect(confirmButton.textContent)
            .toBe('Confirm save-over — click again within 15 seconds');
        cancelButton.click();
        await expect(second).resolves.toBe(false);
    });
});

describe('Wave K1 app wiring', () => {
    it('confirms the five destructive actions in-page, never via window.confirm', async () => {
        const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');
        const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
        expect(html).toContain('id="confirm-dialog"');
        expect(html).toContain('id="confirm-dialog-text"');
        expect(html).toContain('id="confirm-dialog-confirm-button"');
        expect(html).toContain('id="confirm-dialog-cancel-button"');
        expect(app).toContain('createConfirmDialogConfirmer');
        // Save-over, CSV replacement, record/goal delete, snapshot removal.
        expect(app.match(/await confirmDestructive\(/g)).toHaveLength(5);
        expect(app).not.toContain("window.confirm('Delete saved goal");
        expect(app).not.toContain('window.confirm(`Delete "');
        expect(app).not.toContain('window.confirm(\n        \'Remove the historical snapshot');
        expect(app).not.toContain('window.confirm(restoreMarker');
        expect(app).not.toContain("window.confirm(\n                'Records CSV import preview:");
        // Only the six file-picker pre-confirms remain native in
        // app.js (ranked remainder in confirm-dialog.js); a new
        // native confirm here must be a deliberate, reviewed change.
        expect(app.match(/window\.confirm\(/g)).toHaveLength(6);
        // Stacking guard: never confirm over the restore preview.
        expect(app).toContain('if (restorePreviewConfirmer.isOpen) return Promise.resolve(false);');
        // Post-confirm re-validation for the async gap.
        expect(app).toContain('restoreBlocksDatabaseSave()) {\n                // A restore became outstanding');
        expect(app).toContain('restoreImportInProgress || (!restoreMarker && readRestoreMarker(localStorage))');
    });
});
