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
