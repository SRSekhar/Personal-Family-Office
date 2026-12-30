import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { canonicalJson } from '../dashboard/backtesting-run.mjs';
import { SIDE_STORE_DEFINITIONS } from '../dashboard/side-store-backup.mjs';
import { parseSideStoreArgs, runSideStoreBackupCli } from './side-store-backup.mjs';

const directories = [];

afterEach(async () => {
    await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

const ENV_NAMES = {
    workforceRuntime: 'PFO_WORKFORCE_STORE_PATH',
    paperPortfolios: 'PFO_PAPER_PORTFOLIO_STATE_PATH',
    investmentCommittee: 'PFO_COMMITTEE_STORE_PATH',
    durableAutomation: 'PFO_AUTOMATION_STORE_PATH',
    researchWatchlist: 'PFO_RESEARCH_WATCHLIST_PATH',
};

function checksum(payload) {
    return createHash('sha256').update(canonicalJson(payload), 'utf8').digest('hex');
}

function storeDocument(id, marker) {
    if (id === 'paperPortfolios') {
        const payload = { version: 1, accounts: [{ createRequest: { paperAccountId: marker }, actions: [] }] };
        return JSON.stringify({ ...payload, checksum: checksum(payload) });
    }
    if (id === 'researchWatchlist') {
        const payload = { version: 1, watchlist: { marker, entries: [] } };
        return JSON.stringify({ ...payload, checksum: checksum(payload) });
    }
    const payload = { marker, records: [] };
    return JSON.stringify({ version: 1, checksum: checksum(payload), state: payload });
}

async function fixture() {
    const directory = await mkdtemp(join(tmpdir(), 'pfo-side-store-cli-'));
    directories.push(directory);
    mkdirSync(join(directory, 'stores'), { recursive: true });
    const env = {};
    const storePaths = {};
    for (const definition of SIDE_STORE_DEFINITIONS) {
        storePaths[definition.id] = join(directory, 'stores', definition.fileName);
        env[ENV_NAMES[definition.id]] = storePaths[definition.id];
        writeFileSync(storePaths[definition.id], storeDocument(definition.id, 'original'));
    }
    const databasePath = join(directory, 'workspace.sqlite');
    const capture = () => {
        const chunks = [];
        return { output: { write: (chunk) => chunks.push(chunk) }, text: () => chunks.join('') };
    };
    return { directory, env, storePaths, databasePath, capture };
}

describe('side-store backup CLI', () => {
    it('refuses restore without explicit server-stopped confirmation', () => {
        expect(() => parseSideStoreArgs(['restore', 'side-stores-2026-12-29T00-00-00-000Z-00000000-0000-4000-8000-000000000000']))
            .toThrow(/offline-only/u);
        expect(() => parseSideStoreArgs(['restore', '../../etc/passwd', '--confirm-server-stopped']))
            .toThrow(/not a side-store bundle id/u);
    });

    it('creates, lists, verifies and restores a bundle through the CLI surface', async () => {
        const { env, storePaths, databasePath, capture } = await fixture();
        const created = capture();
        const { sideStoreBackup } = await runSideStoreBackupCli(
            ['create', '--database-path', databasePath],
            { env, output: created.output },
        );
        expect(JSON.parse(created.text()).sideStoreBackup.id).toBe(sideStoreBackup.id);
        expect(sideStoreBackup.stores.every((store) => store.status === 'present')).toBe(true);

        const listed = await runSideStoreBackupCli(
            ['list', '--database-path', databasePath],
            { env, output: capture().output },
        );
        expect(listed.backups.map((entry) => entry.id)).toEqual([sideStoreBackup.id]);

        const verified = await runSideStoreBackupCli(
            ['verify', sideStoreBackup.id, '--database-path', databasePath],
            { env, output: capture().output },
        );
        expect(verified.verified).toBe(true);

        for (const definition of SIDE_STORE_DEFINITIONS) {
            writeFileSync(storePaths[definition.id], storeDocument(definition.id, 'newer'));
        }
        const restored = await runSideStoreBackupCli(
            ['restore', sideStoreBackup.id, '--confirm-server-stopped', '--database-path', databasePath],
            { env, output: capture().output },
        );
        expect(restored.restartRequired).toBe(true);
        expect(restored.restored).toHaveLength(5);
        for (const definition of SIDE_STORE_DEFINITIONS) {
            expect(readFileSync(storePaths[definition.id], 'utf8')).toBe(storeDocument(definition.id, 'original'));
        }
    });
});
