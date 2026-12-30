import { readFile } from 'node:fs/promises';
import { URL } from 'node:url';
import { describe, expect, it } from 'vitest';

import { BACKUP_EXCLUDED_COLLECTIONS } from '../../apps/dashboard/backup.js';

/**
 * AUDIT-01 A01-C06-03 regression: the five server side stores live
 * in JSON files beside the workspace database (paper portfolios
 * beside the backtesting artifacts) and are excluded from portable backups.
 * The exclusion disclosure must name every one of them — in the
 * exported metadata and in the recovery guide — so "full workspace
 * backup" never silently omits them, and a restore is never
 * mistaken for rolling them back.
 */
const SIDE_STORES = [
    ['workforceRuntimeStore', 'workforce-runtime.json'],
    ['paperPortfoliosStore', 'paper-portfolios.json'],
    ['investmentCommitteeStore', 'investment-committee.json'],
    ['durableAutomationStore', 'durable-automation.json'],
    ['researchWatchlistStore', 'research-watchlist.json'],
];

describe('backup excluded collections disclose the side stores', () => {
    it('names every side store file with the not-carried / not-rolled-back reason', () => {
        for (const [collection, fileName] of SIDE_STORES) {
            const entry = BACKUP_EXCLUDED_COLLECTIONS.find((candidate) => candidate.collection === collection);
            expect(entry, `${collection} must be disclosed as excluded`).toBeDefined();
            expect(entry.reason).toContain(fileName);
            expect(entry.reason).toContain('verified side-store bundle');
            expect(entry.reason).toContain('portable JSON');
            expect(entry.reason).toContain('not carried by any backup');
            expect(entry.reason).toContain('not rolled back by a workspace restore');
            expect(entry.reason).toContain('while the server is stopped');
        }
    });

    it('keeps collection names unique and every reason non-empty', () => {
        const names = BACKUP_EXCLUDED_COLLECTIONS.map((entry) => entry.collection);
        expect(new Set(names).size).toBe(names.length);
        for (const entry of BACKUP_EXCLUDED_COLLECTIONS) {
            expect(entry.reason.trim().length).toBeGreaterThan(0);
        }
    });

    it('the recovery guide names every side store and the manual-copy rule', async () => {
        const guide = await readFile(
            new URL('../../docs/operations/LOCAL_BACKUP_AND_RECOVERY.md', import.meta.url),
            'utf8',
        );
        for (const [, fileName] of SIDE_STORES) {
            expect(guide, `recovery guide must name ${fileName}`).toContain(fileName);
        }
        expect(guide).toContain('neither restores nor rolls back');
    });
});
