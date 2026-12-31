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

function runFault(path, script) {
    const paper = new URL('./paper-portfolio-persistence.mjs', import.meta.url).href;
    const workspace = new URL('./workspace-database.mjs', import.meta.url).href;
    const security = new URL('../security/private-file.mjs', import.meta.url).href;
    execFileSync(process.execPath, ['--input-type=module', '-e', `
        import fs from 'node:fs';
        import cp from 'node:child_process';
        import assert from 'node:assert/strict';
        import { dirname } from 'node:path';
        import { syncBuiltinESMExports } from 'node:module';
        import { WorkspaceDatabase } from ${JSON.stringify(workspace)};
        import { prepareDatabase } from ${JSON.stringify(security)};
        import { createPaperPortfolioStateFile, recoverPaperLock } from ${JSON.stringify(paper)};
        const path = process.argv[1];
        const lock = path + '.lock';
        const guard = lock + '.recovery';
        const store = createPaperPortfolioStateFile(path);
        const sync = fs.fsyncSync;
        ${script}
    `, path]);
}

it('isolates failed ACL setup across retries and preserves incomplete evidence', () => {
    runFault(statePath(), `
        process.env.SystemRoot ||= '/windows';
        Object.defineProperty(process, 'platform', { value: 'win32' });
        cp.execFileSync = name => {
            if (name.endsWith('whoami.exe')) return 'S-1-5-18';
            throw Error('ACL failure');
        };
        syncBuiltinESMExports();
        for (let i = 1; i <= 2; i++) {
            assert.throws(() => new WorkspaceDatabase(path), /ACL failure/);
            assert(!fs.existsSync(path));
            assert.equal(fs.readdirSync(dirname(path)).length, i);
        }
        assert.throws(() => store.persist({ accounts: [] }), /ACL failure/);
        assert(!fs.existsSync(path));
        assert(!fs.existsSync(lock));
        cp.execFileSync = (_, args) => {
            if (args[0].endsWith('.tmp')) throw Error('state ACL failure');
        };
        syncBuiltinESMExports();
        assert.throws(() => store.persist({ accounts: [] }), /state ACL failure/);
        assert(!fs.existsSync(path));
        assert(!fs.existsSync(lock));
        fs.writeFileSync(path, '');
        assert.throws(() => prepareDatabase(path), /Unverified/);
        assert(fs.existsSync(path));
    `);
});

it('refuses publication and leaves a replacement lock untouched', () => {
    const path = statePath();
    runFault(path, `
        fs.fsyncSync = fd => {
            sync(fd);
            if (!fs.existsSync(lock + '.old')) {
                fs.renameSync(lock, lock + '.old');
                fs.writeFileSync(lock, 'replacement');
            }
        };
        syncBuiltinESMExports();
        assert.throws(() => store.persist({ accounts: [] }), /ownership/);
    `);
    expect(readFileSync(path + '.lock', 'utf8')).toBe('replacement');
    expect(existsSync(path)).toBe(false);
});

it('survives writer death, competing recovery and guard replacement', async () => {
    const path = statePath();
    createPaperPortfolioStateFile(path).persist({ accounts: [] });
    const bytes = readFileSync(path);
    runFault(path, `
        fs.fsyncSync = fd => { sync(fd); process.exit(0); };
        syncBuiltinESMExports();
        store.persist({ accounts: [] });
        assert.fail('did not exit');
    `);
    await assertPrivateFilePermissions(path + '.lock', true);
    const { token } = JSON.parse(readFileSync(path + '.lock', 'utf8'));
    runFault(path, `
        const token = JSON.parse(fs.readFileSync(lock)).token;
        fs.fsyncSync = fd => {
            sync(fd);
            assert.throws(() => recoverPaperLock(path, token), { code: 'EEXIST' });
            fs.renameSync(guard, guard + '.old');
            fs.writeFileSync(guard, 'replacement');
        };
        syncBuiltinESMExports();
        assert.throws(() => recoverPaperLock(path, token), /ownership/);
    `);
    await assertPrivateFilePermissions(path + '.lock.recovery.old', true);
    expect(readFileSync(path + '.lock.recovery', 'utf8')).toBe('replacement');
    expect(() => recoverPaperLock(path, token)).toThrow(/EEXIST/);
    rmSync(path + '.lock.recovery');
    const archive = recoverPaperLock(path, token);
    await assertPrivateFilePermissions(archive, true);
    expect(readFileSync(archive)).toEqual(bytes);
    expect(readFileSync(path)).toEqual(bytes);
}, 30000);

it('fails closed before reading state or releasing the writer on guard ACL failure', () => {
    const path = statePath();
    createPaperPortfolioStateFile(path).persist({ accounts: [] });
    const bytes = readFileSync(path);
    const marker = JSON.stringify({ host: hostname(), pid: process.pid, token: 'live' });
    writeFileSync(path + '.lock', marker);
    runFault(path, `
        process.env.SystemRoot ||= '/windows';
        Object.defineProperty(process, 'platform', { value: 'win32' });
        cp.execFileSync = (name, args) => {
            if (name.endsWith('whoami.exe')) return 'S-1-5-18';
            assert.equal(args[0], guard);
            throw Error('guard ACL denied');
        };
        syncBuiltinESMExports();
        assert.throws(() => recoverPaperLock(path, 'live'), /guard ACL denied/);
        assert(!fs.existsSync(guard));
        assert.equal(fs.readdirSync(dirname(path)).length, 2);
    `);
    expect(readFileSync(path)).toEqual(bytes);
    expect(readFileSync(path + '.lock', 'utf8')).toBe(marker);
});

it('blocks a writer while a recovery guard remains after lock release', () => {
    const path = statePath();
    const store = createPaperPortfolioStateFile(path);
    store.persist({ accounts: [] });
    const original = readFileSync(path);
    writeFileSync(path + '.lock.recovery', 'interrupted recovery');
    expect(() => store.persist({ accounts: [] })).toThrow(/recovery guard/);
    expect(readFileSync(path + '.lock.recovery', 'utf8')).toBe('interrupted recovery');
    expect(existsSync(path + '.lock')).toBe(false);
    expect(readFileSync(path)).toEqual(original);
});

it('keeps the lock and original state on a recovery archive ACL failure', () => {
    const path = statePath();
    createPaperPortfolioStateFile(path).persist({ accounts: [] });
    const bytes = readFileSync(path);
    const pid = Number(execFileSync(process.execPath, ['-p', 'process.pid']));
    const marker = JSON.stringify({ host: hostname(), pid, token: 'dead' });
    writeFileSync(path + '.lock', marker);
    runFault(path, `
        process.env.SystemRoot ||= '/windows';
        Object.defineProperty(process, 'platform', { value: 'win32' });
        cp.execFileSync = (name, args) => {
            if (name.endsWith('whoami.exe')) return 'S-1-5-18';
            if (args[0].includes('.recovered-')) throw Error('archive ACL denied');
        };
        syncBuiltinESMExports();
        assert.throws(() => recoverPaperLock(path, 'dead'), /archive ACL denied/);
        assert(!fs.existsSync(guard));
    `);
    expect(readFileSync(path + '.lock', 'utf8')).toBe(marker);
    expect(readFileSync(path)).toEqual(bytes);
});

it('protects both empty paper files before claiming a Windows lock in one ACL call', () => {
    runFault(statePath(), `
        process.env.SystemRoot ||= '/windows';
        Object.defineProperty(process, 'platform', { value: 'win32' });
        let calls = 0;
        cp.execFileSync = (name, args) => {
            if (name.endsWith('whoami.exe')) return 'S-1-5-18';
            assert(name.endsWith('icacls.exe'));
            calls++;
            assert(args[0].endsWith('*.tmp'));
            const dir = dirname(args[0]);
            assert.deepEqual(fs.readdirSync(dir).sort(), ['owner.tmp', 'state.tmp']);
            for (const item of fs.readdirSync(dir)) assert.equal(fs.statSync(dir + '/' + item).size, 0);
            assert(!fs.existsSync(lock));
            assert(!fs.existsSync(path));
            throw Error('injected pair denial');
        };
        syncBuiltinESMExports();
        assert.throws(() => store.persist({ accounts: [] }), /injected pair denial/);
        assert.equal(calls, 1);
        assert.deepEqual(fs.readdirSync(dirname(path)), []);
    `);
});
