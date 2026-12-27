import { describe, expect, it } from 'vitest';
import {
    RESTORE_PREVIEW_ARMED_LABEL,
    RESTORE_PREVIEW_ARM_TIMEOUT_MS,
    RESTORE_PREVIEW_CONFIRM_LABEL,
    createRestorePreviewConfirmer,
} from '../restore-preview-dialog.js';
import {
    RESTORE_DRILL_RECORD_STORAGE_NAMESPACE,
    createRestoreDrillRecord,
    describeRestoreDrillRecord,
    parseRestoreDrillRecord,
    readRestoreDrillRecord,
    serializeRestoreDrillRecord,
} from '../restore-drill-record.js';
import { validateBackupPayload } from '../backup.js';

// Wave J3: in-page restore-preview dialog (replacing window.confirm
// for the restore preview only) and the persisted last-successful-
// restore record. Synthetic data only; IST-relevant dates are fixed.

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
    const previewText = new StubElement();
    const confirmButton = new StubElement();
    const cancelButton = new StubElement();
    const timers = [];
    const confirmer = createRestorePreviewConfirmer({
        dialog,
        previewText,
        confirmButton,
        cancelButton,
        setTimeoutFn: (fn, ms) => {
            const timer = { fn, ms, cleared: false };
            timers.push(timer);
            return timer;
        },
        clearTimeoutFn: (timer) => { timer.cleared = true; },
    });
    return { dialog, previewText, confirmButton, cancelButton, timers, confirmer };
}

describe('restore preview dialog (Wave J3)', () => {
    it('shows the exact preview as inert text and focuses the safe action', async () => {
        const { dialog, previewText, cancelButton, confirmer } = makeConfirmer();
        const pending = confirmer.confirm('Backup import preview\nSource: <img src=x onerror=alert(1)>.json');
        expect(dialog.open).toBe(true);
        expect(previewText.textContent).toContain('<img src=x onerror=alert(1)>.json');
        expect(cancelButton.focused).toBe(true);
        cancelButton.click();
        await expect(pending).resolves.toBe(false);
        expect(dialog.open).toBe(false);
    });

    it('confirms only on the armed second click within the window', async () => {
        const { confirmButton, timers, confirmer } = makeConfirmer();
        const pending = confirmer.confirm('preview');
        let settled = false;
        pending.then(() => { settled = true; });
        confirmButton.click();
        await Promise.resolve();
        expect(settled).toBe(false);
        expect(confirmButton.textContent).toBe(RESTORE_PREVIEW_ARMED_LABEL);
        expect(confirmButton.attributes.get('aria-pressed')).toBe('true');
        expect(timers).toHaveLength(1);
        expect(timers[0].ms).toBe(RESTORE_PREVIEW_ARM_TIMEOUT_MS);
        expect(RESTORE_PREVIEW_ARM_TIMEOUT_MS).toBe(15000);
        confirmButton.click();
        await expect(pending).resolves.toBe(true);
        expect(confirmButton.textContent).toBe(RESTORE_PREVIEW_CONFIRM_LABEL);
        expect(timers[0].cleared).toBe(true);
    });

    it('auto-disarms after 15s so a later stray click cannot restore', async () => {
        const { confirmButton, timers, confirmer } = makeConfirmer();
        const pending = confirmer.confirm('preview');
        confirmButton.click();
        expect(confirmButton.textContent).toBe(RESTORE_PREVIEW_ARMED_LABEL);
        timers[0].fn();
        expect(confirmButton.textContent).toBe(RESTORE_PREVIEW_CONFIRM_LABEL);
        expect(confirmButton.attributes.get('aria-pressed')).toBe('false');
        // The next click only re-arms; it does not confirm.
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
        const escaped = first.confirmer.confirm('preview');
        expect(first.dialog.escape()).toBe(true);
        await expect(escaped).resolves.toBe(false);
        expect(first.dialog.open).toBe(false);

        const second = makeConfirmer();
        const backdrop = second.confirmer.confirm('preview');
        second.dialog.backdropClick();
        await expect(backdrop).resolves.toBe(false);
        expect(second.dialog.open).toBe(false);
    });

    it('refuses a second concurrent preview and a dialog that cannot open', async () => {
        const { dialog, cancelButton, confirmer } = makeConfirmer();
        const pending = confirmer.confirm('first');
        await expect(confirmer.confirm('second')).resolves.toBe(false);
        expect(confirmer.isOpen).toBe(true);
        cancelButton.click();
        await expect(pending).resolves.toBe(false);

        dialog.failShowModal = true;
        await expect(confirmer.confirm('preview')).resolves.toBe(false);
        expect(confirmer.isOpen).toBe(false);
    });

    it('reopens cleanly after a cancel, disarmed', async () => {
        const { confirmButton, cancelButton, confirmer } = makeConfirmer();
        const first = confirmer.confirm('one');
        confirmButton.click();
        cancelButton.click();
        await expect(first).resolves.toBe(false);
        const second = confirmer.confirm('two');
        expect(confirmButton.textContent).toBe(RESTORE_PREVIEW_CONFIRM_LABEL);
        cancelButton.click();
        await expect(second).resolves.toBe(false);
    });

    it('refuses to stack over a pending destructive confirmation (Wave M1)', async () => {
        const dialog = new StubDialog();
        const cancelButton = new StubElement();
        let confirmDialogOpen = true;
        const confirmer = createRestorePreviewConfirmer({
            dialog,
            previewText: new StubElement(),
            confirmButton: new StubElement(),
            cancelButton,
            isBlocked: () => confirmDialogOpen,
        });
        await expect(confirmer.confirm('preview')).resolves.toBe(false);
        expect(dialog.open).toBe(false);
        expect(confirmer.isOpen).toBe(false);
        // Once the other confirmation settles, the preview opens.
        confirmDialogOpen = false;
        const pending = confirmer.confirm('preview');
        expect(dialog.open).toBe(true);
        cancelButton.click();
        await expect(pending).resolves.toBe(false);
        // A throwing probe fails closed too.
        const broken = createRestorePreviewConfirmer({
            dialog: new StubDialog(),
            previewText: new StubElement(),
            confirmButton: new StubElement(),
            cancelButton: new StubElement(),
            isBlocked: () => { throw new Error('probe failed'); },
        });
        await expect(broken.confirm('preview')).resolves.toBe(false);
    });
});

const VALID_RECORD = {
    schemaVersion: 1,
    outcome: 'success',
    restoredAt: '2026-12-25T04:30:00.000Z',
    source: 'workspace-backup',
    backupSchemaVersion: 16,
    recordCount: 2,
};

describe('restore drill record (Wave J3)', () => {
    it('round-trips a strict record through serialize/parse', () => {
        expect(parseRestoreDrillRecord(serializeRestoreDrillRecord(VALID_RECORD)))
            .toEqual(VALID_RECORD);
        expect(createRestoreDrillRecord({
            restoredAt: new Date('2026-12-25T04:30:00.000Z'),
            source: 'sqlite',
            backupSchemaVersion: 16,
            recordCount: 0,
        })).toEqual({ ...VALID_RECORD, source: 'sqlite', recordCount: 0 });
    });

    it('refuses partial, extended, or non-success records instead of repairing them', () => {
        const { recordCount, ...partial } = VALID_RECORD;
        expect(recordCount).toBe(2);
        for (const bad of [
            null, [], 'not json', partial,
            { ...VALID_RECORD, extra: true },
            { ...VALID_RECORD, schemaVersion: 2 },
            { ...VALID_RECORD, outcome: 'failed' },
            { ...VALID_RECORD, outcome: 'cancelled' },
            { ...VALID_RECORD, restoredAt: '2026-12-25' },
            { ...VALID_RECORD, restoredAt: 'not-a-date' },
            { ...VALID_RECORD, source: 'telegram' },
            { ...VALID_RECORD, backupSchemaVersion: 17 },
            { ...VALID_RECORD, backupSchemaVersion: 1.5 },
            { ...VALID_RECORD, recordCount: -1 },
        ]) {
            expect(() => parseRestoreDrillRecord(bad)).toThrow(RangeError);
        }
    });

    it('reads absent as not recorded and corrupt as unknown, never fabricated', () => {
        const storageWith = (value) => ({
            getItem: (key) => (key === RESTORE_DRILL_RECORD_STORAGE_NAMESPACE ? value : null),
        });
        expect(readRestoreDrillRecord(storageWith(null)))
            .toEqual({ state: 'absent', record: null });
        expect(readRestoreDrillRecord(storageWith('{corrupt')))
            .toEqual({ state: 'corrupt', record: null });
        expect(readRestoreDrillRecord(storageWith('{"outcome":"success"}')))
            .toEqual({ state: 'corrupt', record: null });
        expect(readRestoreDrillRecord(storageWith(JSON.stringify(VALID_RECORD))))
            .toEqual({ state: 'recorded', record: VALID_RECORD });
        expect(readRestoreDrillRecord({ getItem: () => { throw new Error('denied'); } }))
            .toEqual({ state: 'corrupt', record: null });
    });

    it('describes absent, corrupt, future and recorded states honestly', () => {
        const now = new Date('2026-12-25T10:00:00.000Z');
        expect(describeRestoreDrillRecord({ state: 'absent', record: null }, now))
            .toMatch(/not recorded.*unproven/);
        expect(describeRestoreDrillRecord({ state: 'corrupt', record: null }, now))
            .toMatch(/unknown.*could not be validated/);
        expect(describeRestoreDrillRecord(
            { state: 'recorded', record: { ...VALID_RECORD, restoredAt: '2027-01-01T00:00:00.000Z' } }, now))
            .toMatch(/unknown.*dated in the future/);
        expect(describeRestoreDrillRecord({ state: 'recorded', record: VALID_RECORD }, now))
            .toBe('Last successful restore: 2026-12-25 (04:30 UTC) from a workspace backup file'
                + ' — schema v16, 2 financial records restored.');
    });

    it('is refused as an unknown key in a pre-v16 backup', () => {
        expect(() => validateBackupPayload({
            schemaVersion: 1, currency: 'INR', records: [],
            restoreDrillRecord: VALID_RECORD,
        }, 'INR')).toThrow(/unrecognised top-level keys \(restoreDrillRecord\)/);
    });
});
