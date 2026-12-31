import { createHash } from 'node:crypto';
import { copyFileSync, constants, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect } from 'vitest';

// Test-only. Both directories are exclusively allocated under the synthetic fixture.
export function rehearseOfflineCopy(root: string, database: string): string {
    const archive = join(root, 'transfer');
    const destination = join(root, 'restored');
    function inventory(directory: string, prefix = ''): Record<string, string> {
        const hashes: Record<string, string> = {};
        for (const item of readdirSync(join(directory, prefix), { withFileTypes: true })) {
            const name = join(prefix, item.name);
            if (item.isDirectory()) {Object.assign(hashes, inventory(directory, name));}
            else {
                if (!item.isFile() || /-(wal|shm|journal)$/u.test(name)) {throw new Error('Unsafe offline fixture');}
                hashes[name] = createHash('sha256').update(readFileSync(join(directory, name))).digest('hex');
            }
        }
        return hashes;
    }
    const expected = inventory(root);
    for (const [from, to] of [[root, archive], [archive, destination]] as const) {
        mkdirSync(to);
        for (const name of Object.keys(expected)) {
            mkdirSync(dirname(join(to, name)), { recursive: true });
            copyFileSync(join(from, name), join(to, name), constants.COPYFILE_EXCL);
        }
        expect(inventory(to)).toEqual(expected);
    }
    const db = new DatabaseSync(join(destination, database), { readOnly: true });
    try {
        expect(db.prepare('PRAGMA integrity_check').all()).toEqual([{ integrity_check: 'ok' }]);
    } finally {
        db.close();
    }
    return destination;
}
