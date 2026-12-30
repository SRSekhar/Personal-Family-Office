import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { closeSync, existsSync, linkSync, lstatSync, openSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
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
