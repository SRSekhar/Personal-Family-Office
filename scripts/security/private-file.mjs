import { execFileSync } from 'node:child_process';
import { closeSync, existsSync, lstatSync, openSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';

let sid;
function systemTool(name, args) {
    return execFileSync(join(process.env.SystemRoot, 'System32', name), args,
        { windowsHide: true, encoding: 'utf8' });
}

// Only strip inheritance on newly created private files. Never change
// permissions on the operator's directory or follow a symbolic link.
export function protectNewFile(path) {
    if (process.platform !== 'win32') return;
    if (!lstatSync(path).isFile()) throw new Error('Expected a regular private file.');
    sid ??= systemTool('whoami.exe', ['/user', '/fo', 'csv', '/nh']).match(/S-1-[0-9-]+/u)?.[0];
    if (!sid) throw new Error('Cannot identify Windows file owner.');
    systemTool('icacls.exe', [path, '/inheritance:r', '/grant:r', '*' + sid + ':F',
        '*S-1-5-18:F', '*S-1-5-32-544:F', '/Q']);
}

export function prepareDatabase(path) {
    if (process.platform !== 'win32' || path === ':memory:' || existsSync(path)) return;
    closeSync(openSync(path, 'wx', 0o600));
    protectNewFile(path);
}
