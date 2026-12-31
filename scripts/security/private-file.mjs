import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { closeSync, existsSync, linkSync, lstatSync, readdirSync, openSync, unlinkSync } from 'node:fs';
import { basename, join } from 'node:path';
import process from 'node:process';

/** @type {string | undefined} */
let sid;
/** @param {string} name @param {string[]} args */
function systemTool(name, args) {
    const root = process.env['SystemRoot'];
    if (!root) throw new Error('Windows system root unavailable for private file setup.');
    return execFileSync(join(root, 'System32', name), args,
        { windowsHide: true, encoding: 'utf8' });
}

// Only strip inheritance on newly created private files. Never change
// permissions on the operator's directory or follow a symbolic link.
/** @param {string} path */
export function protectNewFile(path) {
    if (process.platform !== 'win32') return;
    if (!lstatSync(path).isFile()) throw new Error('Expected a regular private file.');
    applyAcl(path);
}

/** @param {string} path */
function applyAcl(path) {
    sid ??= systemTool('whoami.exe', ['/user', '/fo', 'csv', '/nh']).match(/S-1-[0-9-]+/u)?.[0];
    if (!sid) throw new Error('Cannot identify Windows file owner.');
    systemTool('icacls.exe', [path, '/inheritance:r', '/grant:r', '*' + sid + ':F',
        '*S-1-5-18:F', '*S-1-5-32-544:F', '/Q']);
}

/** @param {string} path */
export function prepareDatabase(path) {
    if (process.platform !== 'win32' || path === ':memory:') return;
    if (existsSync(path)) {
        const info = lstatSync(path);
        if (!info.isFile() || info.size === 0) {
            throw new Error('Unverified empty or non-regular database. Preserve it for inspection.');
        }
        return;
    }
    // Keep failed setup outside the database namespace. Never remove the
    // destination, even if another process wins publication.
    const staging = path + '.initializing-' + randomUUID();
    closeSync(openSync(staging, 'wx', 0o600));
    protectNewFile(staging);
    linkSync(staging, path);
    unlinkSync(staging);
}

// Only used inside an exclusively created, unpublished staging directory.
// No recursion. All files are empty and still held by the bundle writer.
/** @param {string} directory @param {readonly string[]} expected */
export function protectEmptyBundle(directory, expected) {
    if (process.platform !== 'win32') return;
    if (!/^\.bundle-[a-f0-9-]{36}\.tmp$/u.test(basename(directory)) ||
        !lstatSync(directory).isDirectory()) throw new Error('Expected private bundle staging.');
    const names = readdirSync(directory);
    if (!names.length || names.length !== expected.length || names.some(name => !expected.includes(name))) {
        throw new Error('Unexpected bundle staging contents.');
    }
    for (const name of names) {
        const info = lstatSync(join(directory, name));
        if (!info.isFile() || info.size !== 0 || info.nlink !== 1) {
            throw new Error('Expected newly created empty bundle files.');
        }
    }
    // Paper writers stage only two .tmp files. Keep the wildcard confined
    // to that suffix when every validated entry shares it.
    applyAcl(join(directory, names.every(name => name.endsWith('.tmp')) ? '*.tmp' : '*'));
}
