import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { hostname } from 'node:os';
import { existsSync } from 'node:fs';
import { assertPrivateFilePermissions } from '../tests/private-file-permissions.mjs';
import { recoverPaperLock } from './paper-portfolio-persistence.mjs';
import { WorkspaceDatabase } from './workspace-database.mjs';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { URL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { createPaperPortfolioStateFile } from './paper-portfolio-persistence.mjs';

const roots = [];
afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function statePath() {
    const root = mkdtempSync(join(tmpdir(), 'pfo-paper-coordination-'));
    roots.push(root);
    return join(root, 'paper.json');
}

describe('paper state writer coordination', () => {
    it('rejects a stale process without overwriting the newer state', () => {
        const path = statePath();
        const stale = createPaperPortfolioStateFile(path);
        expect(stale.load()).toBeNull();
        const moduleUrl = new URL('./paper-portfolio-persistence.mjs', import.meta.url).href;
        execFileSync(process.execPath, [
            '--input-type=module', '-e',
            `import { createPaperPortfolioStateFile } from ${JSON.stringify(moduleUrl)};
             createPaperPortfolioStateFile(process.argv[1]).persist({ accounts: [] });`,
            path,
        ]);
        const before = readFileSync(path, 'utf8');
        expect(() => stale.persist({ accounts: [] })).toThrow(/changed.*restart/i);
        expect(readFileSync(path, 'utf8')).toBe(before);
        expect(() => stale.load()).toThrow(/changed.*restart/i);
    });

    it('never removes a lock held by another writer', () => {
        const path = statePath();
        const store = createPaperPortfolioStateFile(path);
        writeFileSync(path + '.lock', 'synthetic lock', { flag: 'wx' });
        expect(() => store.persist({ accounts: [] })).toThrow();
        expect(readFileSync(path + '.lock', 'utf8')).toBe('synthetic lock');
    });
});

it('protects the actual workspace and paper files', async () => {
    const path = statePath();
    const db = new WorkspaceDatabase(path + '.sqlite');
    try {
        await assertPrivateFilePermissions(path + '.sqlite', true);
        createPaperPortfolioStateFile(path).persist({ accounts: [] });
        await assertPrivateFilePermissions(path, true);
    } finally {
        db.close();
    }
}, 20000);

it('preserves the original bytes and refuses live or changed locks', () => {
    const path = statePath();
    createPaperPortfolioStateFile(path).persist({ accounts: [] });
    const bytes = readFileSync(path);
    const marker = { host: hostname(), pid: process.pid, token: 'test' };
    writeFileSync(path + '.lock', JSON.stringify(marker));
    expect(() => recoverPaperLock(path, 'test')).toThrow(/alive/);
    marker.pid = Number(execFileSync(process.execPath, ['-p', 'process.pid']));
    writeFileSync(path + '.lock', JSON.stringify(marker));
    expect(() => recoverPaperLock(path, 'wrong')).toThrow(/owner/);
    const archive = recoverPaperLock(path, 'test');
    expect(readFileSync(archive)).toEqual(bytes);
    expect(readFileSync(path)).toEqual(bytes);
    expect(existsSync(path + '.lock')).toBe(false);
    createPaperPortfolioStateFile(path).persist({ accounts: [] });
});

it('excludes a competing process during publication and rejects its stale retry', async () => {
    const path = statePath();
    const stale = createPaperPortfolioStateFile(path);
    const url = new URL('./paper-portfolio-persistence.mjs', import.meta.url).href;
    // Pause the child at rename, after acquiring the real production lock.
    const child = spawn(process.execPath, ['--input-type=module', '-e', `
        import fs from 'node:fs';
        import { syncBuiltinESMExports } from 'node:module';
        const rename = fs.renameSync;
        fs.renameSync = (...args) => {
            process.stdout.write('ready');
            const deadline = Date.now() + 10000;
            while (!fs.existsSync(process.argv[1] + '.go')) {
                if (Date.now() > deadline) throw Error('barrier timeout');
                Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
            }
            rename(...args);
        };
        syncBuiltinESMExports();
        const { createPaperPortfolioStateFile } = await import(process.argv[2]);
        createPaperPortfolioStateFile(process.argv[1]).persist({ accounts: [
            {createRequest: {paperAccountId: 'winner'}, actions: []}
        ] });
    `, path, url]);
    const exit = once(child, 'exit');
    try {
        await once(child.stdout, 'data');
        expect(() => stale.persist({ accounts: [] })).toThrow(/EEXIST/);
        expect(existsSync(path + '.lock')).toBe(true);
    } finally {
        writeFileSync(path + '.go', '');
        expect((await exit)[0]).toBe(0);
    }
    expect(existsSync(path + '.lock')).toBe(false);
    expect(() => stale.persist({ accounts: [] })).toThrow(/changed/);
    expect(existsSync(path + '.lock')).toBe(false);
    expect(createPaperPortfolioStateFile(path).load().accounts[0].createRequest.paperAccountId).toBe('winner');
}, 20000);

it('cleans up a failed publication and preserves the prior state', () => {
    const path = statePath();
    createPaperPortfolioStateFile(path).persist({ accounts: [] });
    const original = readFileSync(path);
    const url = new URL('./paper-portfolio-persistence.mjs', import.meta.url).href;
    execFileSync(process.execPath, ['--input-type=module', '-e', `
        import fs from 'node:fs';
        import assert from 'node:assert/strict';
        import { syncBuiltinESMExports } from 'node:module';
        fs.renameSync = () => { throw Error('synthetic publication failure'); };
        syncBuiltinESMExports();
        const { createPaperPortfolioStateFile } = await import(process.argv[2]);
        const store = createPaperPortfolioStateFile(process.argv[1]);
        assert.throws(() => store.persist({ accounts: [
            {createRequest: {paperAccountId: 'failed'}, actions: []}
        ] }), /synthetic publication failure/);
    `, path, url]);
    expect(readFileSync(path)).toEqual(original);
    expect(existsSync(path + '.lock')).toBe(false);
});
