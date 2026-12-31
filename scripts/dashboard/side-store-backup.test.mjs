import { execFileSync } from 'node:child_process';
import process from 'node:process';
import { URL } from 'node:url';
import { readdirSync } from 'node:fs';
import { assertPrivateFilePermissions } from '../tests/private-file-permissions.mjs';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { canonicalJson } from './backtesting-run.mjs';
import {
    SIDE_STORE_DEFINITIONS,
    createSideStoreBackup,
    listSideStoreBackups,
    restoreSideStoreBackup,
    verifySideStoreBackup,
    verifySideStoreDocument,
} from './side-store-backup.mjs';

const directories = [];

afterEach(async () => {
    await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

function checksum(payload) {
    return createHash('sha256').update(canonicalJson(payload), 'utf8').digest('hex');
}

/** Synthetic checksum-sealed store documents in each real envelope shape. */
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
    return JSON.stringify({ version: 1, checksum: checksum(payload), state: payload }, null, 2);
}

async function fixture({ present = SIDE_STORE_DEFINITIONS.map((d) => d.id), marker = 'original' } = {}) {
    const directory = await mkdtemp(join(tmpdir(), 'pfo-side-store-'));
    directories.push(directory);
    const storeDirectory = join(directory, 'stores');
    const paperDirectory = join(directory, 'backtesting');
    mkdirSync(storeDirectory, { recursive: true });
    mkdirSync(paperDirectory, { recursive: true });
    const storePaths = {};
    for (const definition of SIDE_STORE_DEFINITIONS) {
        const base = definition.id === 'paperPortfolios' ? paperDirectory : storeDirectory;
        storePaths[definition.id] = join(base, definition.fileName);
        if (present.includes(definition.id)) {
            writeFileSync(storePaths[definition.id], storeDocument(definition.id, `${marker}-${definition.id}`));
        }
    }
    return { directory, storePaths, backupDirectory: join(directory, 'workspace.sqlite.backups') };
}

function rewriteAll(storePaths, marker) {
    for (const definition of SIDE_STORE_DEFINITIONS) {
        writeFileSync(storePaths[definition.id], storeDocument(definition.id, `${marker}-${definition.id}`));
    }
}

describe('side-store backup bundles', () => {
    it('bundles all five stores, verifies, and restores them byte-for-byte', async () => {
        const { storePaths, backupDirectory } = await fixture();
        const bundle = createSideStoreBackup({ storePaths, backupDirectory });
        expect(bundle.stores).toHaveLength(5);
        expect(bundle.stores.every((store) => store.status === 'present' && store.internalChecksumValid)).toBe(true);
        expect(verifySideStoreBackup(bundle.directory).id).toBe(bundle.id);

        rewriteAll(storePaths, 'newer');
        const result = restoreSideStoreBackup({ bundleDirectory: bundle.directory, storePaths, backupDirectory });
        expect(result.restored).toEqual(SIDE_STORE_DEFINITIONS.map((d) => d.id));
        expect(result.preserved).toEqual([]);
        expect(result.restartRequired).toBe(true);
        for (const definition of SIDE_STORE_DEFINITIONS) {
            expect(readFileSync(storePaths[definition.id], 'utf8'))
                .toBe(storeDocument(definition.id, `original-${definition.id}`));
        }
        // The pre-restore snapshot holds the newer state it replaced.
        const listed = listSideStoreBackups(backupDirectory);
        expect(listed.invalid).toEqual([]);
        expect(listed.backups.map((entry) => entry.kind).sort()).toEqual(['backup', 'pre-restore']);
        const preRestore = listed.backups.find((entry) => entry.id === result.preRestoreBackupId);
        expect(readFileSync(join(preRestore.directory, 'workforce-runtime.json'), 'utf8'))
            .toBe(storeDocument('workforceRuntime', 'newer-workforceRuntime'));
    });

    it('records absent and not-configured stores and preserves current state for them on restore', async () => {
        const { storePaths, backupDirectory } = await fixture({ present: ['workforceRuntime'] });
        const paths = { ...storePaths, paperPortfolios: null };
        const bundle = createSideStoreBackup({ storePaths: paths, backupDirectory });
        expect(bundle.stores.find((s) => s.id === 'paperPortfolios').status).toBe('not-configured');
        expect(bundle.stores.find((s) => s.id === 'durableAutomation').status).toBe('absent');

        // Newer state appears after the backup; restore must not delete it.
        rewriteAll(storePaths, 'newer');
        const result = restoreSideStoreBackup({ bundleDirectory: bundle.directory, storePaths, backupDirectory });
        expect(result.restored).toEqual(['workforceRuntime']);
        expect(result.preserved.map((entry) => entry.id).sort())
            .toEqual(['durableAutomation', 'investmentCommittee', 'paperPortfolios', 'researchWatchlist']);
        expect(readFileSync(storePaths.durableAutomation, 'utf8'))
            .toBe(storeDocument('durableAutomation', 'newer-durableAutomation'));
        expect(readFileSync(storePaths.workforceRuntime, 'utf8'))
            .toBe(storeDocument('workforceRuntime', 'original-workforceRuntime'));
    });

    it('refuses to bundle a store whose internal checksum is corrupt', async () => {
        const { storePaths, backupDirectory } = await fixture();
        writeFileSync(storePaths.investmentCommittee, '{"version":1,"checksum":"' + '0'.repeat(64) + '","state":{}}');
        expect(() => createSideStoreBackup({ storePaths, backupDirectory }))
            .toThrow(/investmentCommittee failed its internal checksum/u);
        expect(existsSync(backupDirectory)).toBe(false);
    });

    it('detects tampering with a bundled store file and restores nothing', async () => {
        const { storePaths, backupDirectory } = await fixture();
        const bundle = createSideStoreBackup({ storePaths, backupDirectory });
        writeFileSync(join(bundle.directory, 'durable-automation.json'),
            storeDocument('durableAutomation', 'original-durableAutomation').replace('original', 'tampered'));
        rewriteAll(storePaths, 'newer');
        expect(() => verifySideStoreBackup(bundle.directory)).toThrow(/digest mismatch/u);
        expect(() => restoreSideStoreBackup({ bundleDirectory: bundle.directory, storePaths, backupDirectory }))
            .toThrow(/digest mismatch/u);
        expect(readFileSync(storePaths.durableAutomation, 'utf8'))
            .toBe(storeDocument('durableAutomation', 'newer-durableAutomation'));
        expect(listSideStoreBackups(backupDirectory).invalid.map((entry) => entry.id)).toEqual([bundle.id]);
    });

    it('detects tampering with the manifest even when file digests are recomputed', async () => {
        const { storePaths, backupDirectory } = await fixture();
        const bundle = createSideStoreBackup({ storePaths, backupDirectory });
        const tampered = storeDocument('researchWatchlist', 'tampered');
        writeFileSync(join(bundle.directory, 'research-watchlist.json'), tampered);
        const manifestPath = join(bundle.directory, 'manifest.json');
        const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
        const entry = manifest.stores.find((s) => s.id === 'researchWatchlist');
        entry.bytes = Buffer.byteLength(tampered);
        entry.sha256 = createHash('sha256').update(tampered).digest('hex');
        writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
        expect(() => verifySideStoreBackup(bundle.directory)).toThrow(/manifest checksum mismatch/u);
    });

    it('refuses extra files, symlinks and legacy manifest-less directories', async () => {
        const { directory, storePaths, backupDirectory } = await fixture();
        const bundle = createSideStoreBackup({ storePaths, backupDirectory });
        writeFileSync(join(bundle.directory, 'extra.json'), '{}');
        expect(() => verifySideStoreBackup(bundle.directory)).toThrow(/file set does not match/u);
        rmSync(join(bundle.directory, 'extra.json'));
        symlinkSync(storePaths.workforceRuntime, join(bundle.directory, 'linked.json'));
        expect(() => verifySideStoreBackup(bundle.directory)).toThrow(/non-regular entry/u);

        const legacy = join(directory, 'legacy-backups');
        mkdirSync(legacy, { recursive: true });
        writeFileSync(join(legacy, 'pfo-os-sqlite-2026-01-01.sqlite'), 'legacy');
        expect(() => verifySideStoreBackup(legacy)).toThrow(/legacy backups predate side-store coverage/u);
        expect(() => restoreSideStoreBackup({ bundleDirectory: legacy, storePaths, backupDirectory }))
            .toThrow(/legacy backups predate/u);
    });

    it('rolls every store back when a failure interrupts the rename sequence', async () => {
        const { storePaths, backupDirectory } = await fixture();
        const bundle = createSideStoreBackup({ storePaths, backupDirectory });
        rewriteAll(storePaths, 'newer');
        expect(() => restoreSideStoreBackup({
            bundleDirectory: bundle.directory,
            storePaths,
            backupDirectory,
            hooks: {
                beforeRename(id) {
                    if (id === 'durableAutomation') throw new Error('synthetic rename failure');
                },
            },
        })).toThrow(/synthetic rename failure/u);
        for (const definition of SIDE_STORE_DEFINITIONS) {
            expect(readFileSync(storePaths[definition.id], 'utf8'))
                .toBe(storeDocument(definition.id, `newer-${definition.id}`));
        }
    });

    it('aborts and rolls back when a store changes concurrently during restore', async () => {
        const { storePaths, backupDirectory } = await fixture();
        const bundle = createSideStoreBackup({ storePaths, backupDirectory });
        rewriteAll(storePaths, 'newer');
        expect(() => restoreSideStoreBackup({
            bundleDirectory: bundle.directory,
            storePaths,
            backupDirectory,
            hooks: {
                beforeRename(id) {
                    if (id === 'investmentCommittee') {
                        writeFileSync(storePaths.investmentCommittee, storeDocument('investmentCommittee', 'concurrent'));
                    }
                },
            },
        })).toThrow(/changed during restore/u);
        // Earlier renames rolled back; the concurrent write itself stands.
        expect(readFileSync(storePaths.workforceRuntime, 'utf8'))
            .toBe(storeDocument('workforceRuntime', 'newer-workforceRuntime'));
        expect(readFileSync(storePaths.investmentCommittee, 'utf8'))
            .toBe(storeDocument('investmentCommittee', 'concurrent'));
    });

    it('retries the snapshot when a store changes mid-backup, then bundles the stable state', async () => {
        const { storePaths, backupDirectory } = await fixture();
        let mutated = false;
        const bundle = createSideStoreBackup({
            storePaths,
            backupDirectory,
            hooks: {
                afterSnapshotRead() {
                    if (!mutated) {
                        mutated = true;
                        writeFileSync(storePaths.workforceRuntime, storeDocument('workforceRuntime', 'concurrent'));
                    }
                },
            },
        });
        expect(readFileSync(join(bundle.directory, 'workforce-runtime.json'), 'utf8'))
            .toBe(storeDocument('workforceRuntime', 'concurrent'));
    });

    it('refuses a partial restore when a bundled store has no configured target', async () => {
        const { storePaths, backupDirectory } = await fixture();
        const bundle = createSideStoreBackup({ storePaths, backupDirectory });
        rewriteAll(storePaths, 'newer');
        expect(() => restoreSideStoreBackup({
            bundleDirectory: bundle.directory,
            storePaths: { ...storePaths, paperPortfolios: null },
            backupDirectory,
        })).toThrow(/no target path is configured/u);
        expect(readFileSync(storePaths.workforceRuntime, 'utf8'))
            .toBe(storeDocument('workforceRuntime', 'newer-workforceRuntime'));
    });

    it('preserves a corrupt current store in the pre-restore snapshot but refuses to restore it back', async () => {
        const { storePaths, backupDirectory } = await fixture();
        const bundle = createSideStoreBackup({ storePaths, backupDirectory });
        writeFileSync(storePaths.researchWatchlist, 'not json at all');
        const result = restoreSideStoreBackup({ bundleDirectory: bundle.directory, storePaths, backupDirectory });
        const preRestore = listSideStoreBackups(backupDirectory).backups
            .find((entry) => entry.id === result.preRestoreBackupId);
        expect(preRestore.stores.find((s) => s.id === 'researchWatchlist').internalChecksumValid).toBe(false);
        expect(readFileSync(join(preRestore.directory, 'research-watchlist.json'), 'utf8')).toBe('not json at all');
        expect(() => restoreSideStoreBackup({ bundleDirectory: preRestore.directory, storePaths, backupDirectory }))
            .toThrow(/internally corrupt/u);
    });

    it('verifySideStoreDocument accepts only the real envelope shapes', () => {
        for (const definition of SIDE_STORE_DEFINITIONS) {
            expect(verifySideStoreDocument(definition.id, Buffer.from(storeDocument(definition.id, 'x')))).toBe(true);
            expect(verifySideStoreDocument(definition.id, Buffer.from('{"version":1}'))).toBe(false);
        }
    });
});

it('protects the bundled and restored paper portfolio files', async () => {
    const { storePaths, backupDirectory } = await fixture({ present: ['paperPortfolios'] });
    const bundle = createSideStoreBackup({ storePaths, backupDirectory });
    await assertPrivateFilePermissions(join(bundle.directory, 'manifest.json'), true);
    await assertPrivateFilePermissions(join(bundle.directory, 'paper-portfolios.json'), true);
    restoreSideStoreBackup({ bundleDirectory: bundle.directory, storePaths, backupDirectory });
    await assertPrivateFilePermissions(storePaths.paperPortfolios, true);
}, 20000);

it('preserves a newer commit to a published store when a later rename fails', async () => {
    const { storePaths, backupDirectory } = await fixture();
    const bundle = createSideStoreBackup({ storePaths, backupDirectory });
    rewriteAll(storePaths, 'before');
    const first = SIDE_STORE_DEFINITIONS[0].id;
    const newer = storeDocument(first, 'independently-committed');
    expect(() => restoreSideStoreBackup({
        bundleDirectory: bundle.directory, storePaths, backupDirectory,
        hooks: {
            beforeRename(_, index) {
                if (index === 1) {
                    writeFileSync(storePaths[first], newer);
                    throw new Error('interrupted');
                }
            },
        },
    })).toThrow(/Concurrent change after publication.*pre-restore snapshot/);
    expect(readFileSync(storePaths[first], 'utf8')).toBe(newer);
    const snapshot = listSideStoreBackups(backupDirectory).backups.find(item => item.id !== bundle.id);
    expect(verifySideStoreBackup(snapshot.directory).id).toBe(snapshot.id);
    expect(readFileSync(join(snapshot.directory, SIDE_STORE_DEFINITIONS[0].fileName), 'utf8'))
        .toBe(storeDocument(first, 'before-' + first));
});

it('recovers every configured store into a separate disposable installation', async () => {
    const source = await fixture();
    const destination = await fixture({ present: [] });
    const bundle = createSideStoreBackup(source);
    const restored = restoreSideStoreBackup({ ...destination, bundleDirectory: bundle.directory });
    expect(restored.restored.sort()).toEqual(Object.keys(source.storePaths).sort());
    for (const key of restored.restored) {
        expect(readFileSync(destination.storePaths[key])).toEqual(readFileSync(source.storePaths[key]));
    }
    expect(verifySideStoreBackup(bundle.directory).id).toBe(bundle.id);
});

it('writes no bundle bytes before ACL success and publishes nothing on denial', async () => {
    const { storePaths, backupDirectory } = await fixture();
    const url = new URL('./side-store-backup.mjs', import.meta.url).href;
    execFileSync(process.execPath, ['--input-type=module', '-e', `
        import { createSideStoreBackup } from ${JSON.stringify(url)};
        import cp from 'node:child_process';
        import { syncBuiltinESMExports } from 'node:module';
        import assert from 'node:assert/strict';
        import { dirname, join } from 'node:path';
        import { readdirSync, statSync } from 'node:fs';
        process.env.SystemRoot ||= '/windows';
        Object.defineProperty(process, 'platform', { value: 'win32' });
        cp.execFileSync = (command, args) => {
            if (command.endsWith('whoami.exe')) return 'S-1-5-18';
            const stage = dirname(args[0]);
            const names = readdirSync(stage);
            assert.equal(names.length, 6);
            for (const name of names) assert.equal(statSync(join(stage, name)).size, 0);
            throw Error('denied before write');
        };
        syncBuiltinESMExports();
        assert.throws(() => createSideStoreBackup(JSON.parse(process.argv[1])), /denied before write/);
    `, JSON.stringify({ storePaths, backupDirectory })]);
    expect(readdirSync(backupDirectory)).toEqual([]);
});
