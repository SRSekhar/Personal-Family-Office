import { describe, expect, it } from 'vitest';
import {
    BACKUP_STALE_AFTER_DAYS,
    assessBackupProvenance,
    compareBackupWithCurrent,
    summarizeValidatedBackup,
    validateBackupPayload,
} from '../backup.js';

// Wave H1 backup/restore drill UX: the restore preview must show
// provenance (which file, how old) and divergence (what changes),
// not only backup contents. Synthetic data only.
const records = [
    { name: 'Savings', category: 'Cash & deposits', type: 'asset', value: 1250 },
    { name: 'Home loan', category: 'Home loan', type: 'liability', value: 500 },
];
const NOW = new Date('2026-12-25T10:00:00.000Z');

describe('backup provenance in validation and preview', () => {
    it('preserves schema, currency and a valid exportedAt through validation and summary', () => {
        const validated = validateBackupPayload({
            schemaVersion: 1, currency: 'INR', exportedAt: '2026-12-20T00:00:00.000Z', records,
        }, 'INR');
        expect(validated).toMatchObject({
            schemaVersion: 1, currency: 'INR', exportedAt: '2026-12-20T00:00:00.000Z',
        });
        expect(summarizeValidatedBackup(validated)).toMatchObject({
            schemaVersion: 1, currency: 'INR', exportedAt: '2026-12-20T00:00:00.000Z',
        });
    });

    it('reports a missing or unparseable exportedAt as unknown, never fabricated', () => {
        for (const exportedAt of [undefined, 'not-a-date', 42, null]) {
            const validated = validateBackupPayload(
                { schemaVersion: 1, currency: 'INR', exportedAt, records }, 'INR');
            expect(validated.exportedAt).toBeNull();
            const provenance = assessBackupProvenance(validated, NOW);
            expect(provenance.state).toBe('unknown');
            expect(provenance.ageDays).toBeNull();
            expect(provenance.warning).toMatch(/age is unknown/);
        }
    });

    it('flags a future-dated backup as untrustworthy for age', () => {
        const provenance = assessBackupProvenance(
            { schemaVersion: 16, currency: 'INR', exportedAt: '2027-01-01T00:00:00.000Z' }, NOW);
        expect(provenance.state).toBe('future');
        expect(provenance.ageDays).toBeNull();
        expect(provenance.warning).toMatch(/dated in the future/);
    });

    it('flags a backup older than the stale threshold and accepts a recent one', () => {
        const stale = assessBackupProvenance(
            { schemaVersion: 16, currency: 'INR', exportedAt: '2026-11-01T10:00:00.000Z' }, NOW);
        expect(stale.state).toBe('stale');
        expect(stale.ageDays).toBe(54);
        expect(stale.ageDays).toBeGreaterThan(BACKUP_STALE_AFTER_DAYS);
        expect(stale.warning).toMatch(/rolls the workspace back/);

        const recent = assessBackupProvenance(
            { schemaVersion: 16, currency: 'INR', exportedAt: '2026-12-24T10:00:00.000Z' }, NOW);
        expect(recent).toMatchObject({ state: 'current', ageDays: 1, warning: null });
    });
});

describe('backup divergence against the current workspace', () => {
    it('reports record and net-worth deltas', () => {
        const backup = validateBackupPayload({ schemaVersion: 1, currency: 'INR', records }, 'INR');
        const current = [{ name: 'Cash', category: 'Cash & deposits', type: 'asset', value: 2000 }];
        expect(compareBackupWithCurrent(backup, current)).toEqual({
            backupRecordCount: 2,
            backupNetWorth: 750,
            currentRecordCount: 1,
            currentNetWorth: 2000,
            recordCountDelta: 1,
            netWorthDelta: -1250,
            replacesNonEmptyWithEmpty: false,
            warning: null,
        });
    });

    it('hard-warns when an empty backup would replace a non-empty workspace', () => {
        const backup = validateBackupPayload({ schemaVersion: 1, currency: 'INR', records: [] }, 'INR');
        const divergence = compareBackupWithCurrent(backup, records);
        expect(divergence.replacesNonEmptyWithEmpty).toBe(true);
        expect(divergence.warning).toMatch(/WARNING: this backup contains no financial records/);
        // Empty over empty is not an accident and does not warn.
        expect(compareBackupWithCurrent(backup, []).warning).toBeNull();
    });

    it('reports unknown current totals instead of guessing when current records are invalid', () => {
        const backup = validateBackupPayload({ schemaVersion: 1, currency: 'INR', records }, 'INR');
        const divergence = compareBackupWithCurrent(backup, [{ type: 'asset', value: -1 }]);
        expect(divergence.currentNetWorth).toBeNull();
        expect(divergence.netWorthDelta).toBeNull();
    });
});

// Audit & backup panel: success confirmations were written into a
// permanently hidden element, and a corrupt audit trail read as
// "0 findings". Drive the real module with a stubbed DOM/fetch.
class StubElement {
    constructor() {
        this.textContent = '';
        this.hidden = true;
        this.disabled = false;
        this.children = [];
        this.className = '';
        this.listeners = {};
    }
    replaceChildren() { this.children = []; }
    append(...nodes) { this.children.push(...nodes); }
    addEventListener(type, handler) { this.listeners[type] = handler; }
    querySelectorAll() { return []; }
    setAttribute() {}
}

describe('audit & backup drill feedback', () => {
    it('shows the success message and reports a corrupt trail as unreadable, not zero', async () => {
        const elements = new Map();
        const querySelector = (selector) => {
            if (!elements.has(selector)) elements.set(selector, new StubElement());
            return elements.get(selector);
        };
        globalThis.document = {
            querySelector,
            createElement: () => new StubElement(),
            readyState: 'complete',
            addEventListener() {},
        };
        globalThis.localStorage = {
            getItem: (key) => (key.includes('findings') ? '{corrupt' : null),
            setItem: () => {},
            removeItem: () => {},
        };
        globalThis.fetch = async (path, options) => {
            const url = String(path);
            if (url.includes('/api/v1/database/status')) {
                return { status: 200, ok: true, json: async () => ({ hasWorkspace: true, schemaVersion: 16, currency: 'INR', updatedAt: '2026-12-25T00:00:00.000Z' }) };
            }
            if (url.includes('/api/v1/database/integrity')) {
                return { status: 200, ok: true, json: async () => ({ ok: true }) };
            }
            if (url.includes('/api/v1/database/backup') && options?.method === 'POST') {
                return { status: 200, ok: true, json: async () => ({ filename: 'pfo-os-sqlite-synthetic.sqlite' }) };
            }
            if (url.includes('/api/v1/backtesting/backups')) {
                return { status: 200, ok: true, json: async () => ({ backups: [] }) };
            }
            throw new TypeError('fetch failed');
        };
        await import('../audit-backup.js?drill-ux');
        await new Promise((resolve) => setTimeout(resolve, 50));

        expect(elements.get('#audit-backup-findings')?.textContent).toMatch(/unreadable/);
        expect(elements.get('#audit-backup-findings')?.textContent).not.toMatch(/^0 /);
        expect(elements.get('#audit-backup-integrity')?.textContent).toMatch(/does not prove a backup can be restored/);

        const button = elements.get('#audit-backup-workspace-button');
        await button.listeners.click();
        const message = elements.get('#audit-backup-message');
        expect(message.textContent).toMatch(/Verified SQLite backup created/);
        expect(message.hidden).toBe(false);
    });
});

describe('Day 10 hardening: backup provenance fail-closed', () => {
    it('an invalid clock never reads as a current backup', () => {
        const provenance = assessBackupProvenance(
            { schemaVersion: 16, currency: 'INR', exportedAt: '2026-12-24T10:00:00.000Z' },
            new Date('not-a-date'),
        );
        expect(provenance.state).toBe('unknown');
        expect(provenance.ageDays).toBeNull();
        expect(provenance.warning).toMatch(/age is unknown/);
    });

    it('a non-canonical exportedAt is unknown age, not trusted', () => {
        for (const exportedAt of ['2026-12-24', 'Dec 24, 2026', '2026-12-24T10:00:00+05:30']) {
            const provenance = assessBackupProvenance(
                { schemaVersion: 16, currency: 'INR', exportedAt },
                new Date('2026-12-25T10:00:00.000Z'),
            );
            expect(provenance.state).toBe('unknown');
            expect(provenance.exportedAt).toBeNull();
        }
    });
});
