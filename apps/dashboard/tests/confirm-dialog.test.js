import { readFile as readTextFile } from 'node:fs/promises';

function readFile(path, encoding) {
    return readTextFile(path, encoding).then((text) => text.replace(/\r\n/g, '\n'));
}
import { describe, expect, it } from 'vitest';
import {
    CONFIRM_ARM_TIMEOUT_MS,
    confirmInPage,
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
    // Programmatic close(): the element closes and a close event
    // fires (queued as a task in a real browser).
    externalClose() {
        this.open = false;
        this.listeners.get('close')?.({});
    }
    // A queued close event delivered late, after a new request
    // has already re-opened the dialog.
    staleCloseEvent() {
        this.listeners.get('close')?.({});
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
        expect(app).toContain("import { confirmInPage } from './confirm-dialog.js';");
        // Save-over, CSV replacement, record/goal delete, snapshot
        // removal, plus the two Wave L2 file-picker pre-confirms.
        expect(app.match(/await confirmDestructive\(/g)).toHaveLength(7);
        expect(app).not.toContain("window.confirm('Delete saved goal");
        expect(app).not.toContain('window.confirm(`Delete "');
        expect(app).not.toContain('window.confirm(\n        \'Remove the historical snapshot');
        expect(app).not.toContain('window.confirm(restoreMarker');
        expect(app).not.toContain("window.confirm(\n                'Records CSV import preview:");
        // Wave L2 converted the six file-picker pre-confirms too:
        // no native confirm remains in app.js, and a new one must
        // be a deliberate, reviewed change.
        expect(app).not.toContain('window.confirm(');
        // Stacking guard: never confirm over the restore preview.
        expect(app).toContain('if (restorePreviewConfirmer.isOpen) return Promise.resolve(false);');
        // Post-confirm re-validation for the async gap.
        expect(app).toContain('restoreBlocksDatabaseSave()) {\n                // A restore became outstanding');
        expect(app).toContain('restoreImportInProgress || (!restoreMarker && readRestoreMarker(localStorage))');
    });
});

describe('shared confirmInPage helper (Wave L2)', () => {
    function makeDocument({ withDialog = true, restoreOpen = false } = {}) {
        const elements = {
            '#confirm-dialog': new StubDialog(),
            '#confirm-dialog-title': new StubElement(),
            '#confirm-dialog-text': new StubElement(),
            '#confirm-dialog-confirm-button': new StubElement(),
            '#confirm-dialog-cancel-button': new StubElement(),
            '#restore-preview-dialog': { open: restoreOpen },
        };
        return {
            elements,
            querySelector(selector) {
                if (!withDialog && selector.startsWith('#confirm-dialog')) return null;
                return elements[selector] ?? null;
            },
        };
    }

    it('fails closed when the dialog elements are missing', async () => {
        await expect(confirmInPage('Delete?', {}, makeDocument({ withDialog: false })))
            .resolves.toBe(false);
        await expect(confirmInPage('Delete?', {}, null)).resolves.toBe(false);
        await expect(confirmInPage('Delete?', {}, {})).resolves.toBe(false);
    });

    it('refuses to stack over an open restore preview', async () => {
        const documentRef = makeDocument({ restoreOpen: true });
        await expect(confirmInPage('Replace?', {}, documentRef)).resolves.toBe(false);
        expect(documentRef.elements['#confirm-dialog'].open).toBe(false);
    });

    it('shares one confirmer per document: concurrent requests fail closed', async () => {
        const documentRef = makeDocument();
        const options = {
            title: 'Delete transaction',
            confirmLabel: 'Delete transaction',
            armedLabel: 'Confirm transaction delete — click again within 15 seconds',
        };
        const pending = confirmInPage('Delete "<b>rent</b>"?', options, documentRef);
        const { elements } = documentRef;
        expect(elements['#confirm-dialog'].open).toBe(true);
        // Inert text and Cancel focused first, via the shared helper.
        expect(elements['#confirm-dialog-text'].textContent).toBe('Delete "<b>rent</b>"?');
        expect(elements['#confirm-dialog-cancel-button'].focused).toBe(true);
        await expect(confirmInPage('Delete again?', options, documentRef)).resolves.toBe(false);
        elements['#confirm-dialog-confirm-button'].click();
        elements['#confirm-dialog-confirm-button'].click();
        await expect(pending).resolves.toBe(true);
        // The same shared instance serves the next request.
        const second = confirmInPage('Delete more?', options, documentRef);
        elements['#confirm-dialog-cancel-button'].click();
        await expect(second).resolves.toBe(false);
    });
});

describe('Wave L2 ranked-remainder wiring', () => {
    const convertedModules = [
        'app.js',
        'cashflow.js',
        'family-setup.js',
        'investment-allocation-workspace.js',
        'investment-concentration-workspace.js',
        'investment-performance.js',
        'mission6-views.js',
    ];

    it('leaves no native confirm in the converted modules', async () => {
        for (const name of convertedModules) {
            const source = await readFile(new URL('../' + name, import.meta.url), 'utf8');
            expect(source, name).not.toMatch(/\b(?:window|windowRef|globalThis)\.confirm\s*\(/);
            expect(source, name).toContain('confirmInPage');
        }
    });

    it('gives every converted site a distinct confirm label', async () => {
        const labels = [];
        for (const name of convertedModules) {
            const source = await readFile(new URL('../' + name, import.meta.url), 'utf8');
            for (const match of source.matchAll(/confirmLabel: '([^']+)'/g)) {
                labels.push(match[1]);
            }
        }
        // Wave K five + Wave L2: 2 pre-confirms, 7 cash-flow sites
        // (CSV import/append count as two labels), 2 policy saves,
        // calculator CSV, import-history clear, family reload.
        expect(labels).toHaveLength(5 + 2 + 8 + 2 + 1 + 1 + 1);
        expect(new Set(labels).size).toBe(labels.length);
    });

    it('wraps long armed labels inside the dialog at 320px', async () => {
        const css = await readFile(new URL('../styles.css', import.meta.url), 'utf8');
        expect(css).toContain('.confirm-dialog .dialog-actions{flex-wrap:wrap}');
        expect(css).toContain(
            '.confirm-dialog .dialog-actions .button{max-width:100%;min-width:0;white-space:normal');
        expect(css).toContain('.restore-preview-dialog,.confirm-dialog{width:min(720px,calc(100% - 30px))}');
    });
});

describe('Wave M1 confirm-conversion audit fixes', () => {
    it('settles false on an external close instead of hanging forever', async () => {
        const { dialog, cancelButton, confirmer } = makeConfirmer();
        const pending = confirmer.confirm('Delete?', DELETE_OPTIONS);
        dialog.externalClose();
        await expect(pending).resolves.toBe(false);
        expect(confirmer.isOpen).toBe(false);
        // A later request is served normally, not refused forever
        // by the dead pending state.
        const second = confirmer.confirm('Delete?', DELETE_OPTIONS);
        expect(dialog.open).toBe(true);
        cancelButton.click();
        await expect(second).resolves.toBe(false);
    });

    it('ignores a stale close event delivered after a new request opened', async () => {
        const { dialog, confirmButton, confirmer } = makeConfirmer();
        const first = confirmer.confirm('Delete?', DELETE_OPTIONS);
        confirmButton.click();
        confirmButton.click();
        await expect(first).resolves.toBe(true);
        const second = confirmer.confirm('Replace?', DELETE_OPTIONS);
        // The queued close event from the first settle arrives now,
        // while the second dialog is open: it must not cancel it.
        dialog.staleCloseEvent();
        expect(confirmer.isOpen).toBe(true);
        confirmButton.click();
        confirmButton.click();
        await expect(second).resolves.toBe(true);
    });

    it('resets the title instead of inheriting the previous action', async () => {
        const { titleText, cancelButton, confirmer } = makeConfirmer();
        const first = confirmer.confirm('Delete?', DELETE_OPTIONS);
        expect(titleText.textContent).toBe('Delete record');
        cancelButton.click();
        await expect(first).resolves.toBe(false);
        const second = confirmer.confirm('Proceed?', {
            confirmLabel: 'Proceed',
            armedLabel: 'Confirm — click again within 15 seconds',
        });
        expect(titleText.textContent).toBe('Are you sure?');
        cancelButton.click();
        await expect(second).resolves.toBe(false);
    });

    it('fails closed and clears pending state when focus throws after opening', async () => {
        const { dialog, cancelButton, confirmer } = makeConfirmer();
        cancelButton.focus = () => { throw new Error('focus failed'); };
        await expect(confirmer.confirm('Delete?', DELETE_OPTIONS)).resolves.toBe(false);
        expect(confirmer.isOpen).toBe(false);
        expect(dialog.open).toBe(false);
        cancelButton.focus = () => { cancelButton.focused = true; };
        const second = confirmer.confirm('Delete?', DELETE_OPTIONS);
        expect(dialog.open).toBe(true);
        cancelButton.click();
        await expect(second).resolves.toBe(false);
    });

    it('confirmInPage fails closed when querySelector throws', async () => {
        const documentRef = {
            querySelector() { throw new Error('broken document'); },
        };
        await expect(confirmInPage('Delete?', {}, documentRef)).resolves.toBe(false);
    });

    it('pins the Wave M1 post-confirm baselines and guards in wiring', async () => {
        const cashflow = await readFile(new URL('../cashflow.js', import.meta.url), 'utf8');
        // Transaction delete, budget delete, budget copy and
        // duplicate-save baseline storage around the async confirm,
        // like the import previews already did.
        expect(cashflow.match(/changed in another tab while confirming/g)).toHaveLength(4);
        const family = await readFile(new URL('../family-setup.js', import.meta.url), 'utf8');
        expect(family).toContain('let saveInFlight = false;');
        expect(family).toContain('if (record === recordAtSave) dirty = false;');
        const mission6 = await readFile(new URL('../mission6-views.js', import.meta.url), 'utf8');
        expect(mission6).toContain('const historyBaseline = localStorage.getItem(IMPORT_HISTORY_KEY);');
        const app = await readFile(new URL('../app.js', import.meta.url), 'utf8');
        expect(app).toContain("isBlocked: () => $('#confirm-dialog')?.open === true,");
        for (const name of ['investment-allocation-workspace.js', 'investment-concentration-workspace.js']) {
            const source = await readFile(new URL('../' + name, import.meta.url), 'utf8');
            expect(source, name).toContain('const ledgerNow = readLedger();');
        }
    });
});
