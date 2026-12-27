import process from 'node:process';

import { describe, expect, it } from 'vitest';

// Regression (Mission 8.1, main CI run 47626602557, step 28): the browser
// journey's step-2 restart stops the server while the dashboard page is
// still live. The audit & backup view refreshes in the background on every
// page load (refreshStatus runs at module evaluation); when the server went
// away mid-refresh, its integrity/backups fetches rejected with "Failed to
// fetch" and the rejection escaped unhandled — a page error that failed
// assertNoPageErrors(pageErrors, 'family setup') at line 378.
//
// This test drives the REAL audit-backup.js module with a stubbed DOM and a
// scripted fetch: the first fetch (database/status) resolves, then the
// server "dies" and every later fetch rejects like a refused connection.
// It asserts the refresh degrades to the unavailable UI instead of
// producing an unhandled rejection. Run without Chromium: the module only
// needs document/localStorage/fetch globals, which the test stubs.
class StubElement {
    constructor() {
        this.textContent = '';
        this.hidden = true;
        this.disabled = false;
        this.children = [];
    }
    replaceChildren() { this.children = []; }
    append(...nodes) { this.children.push(...nodes); }
    addEventListener() {}
    setAttribute() {}
}

describe('audit & backup refresh survives the server going away mid-refresh', () => {
    it('handles a refused connection during refresh without an unhandled rejection', async () => {
        const elements = new Map();
        const querySelector = (selector) => {
            if (!elements.has(selector)) elements.set(selector, new StubElement());
            return elements.get(selector);
        };
        globalThis.document = { querySelector, readyState: 'complete', addEventListener() {} };
        globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
        let fetchCalls = 0;
        globalThis.fetch = async (path) => {
            fetchCalls += 1;
            if (String(path).includes('/api/v1/database/status')) {
                return { status: 200, ok: true, json: async () => ({ hasWorkspace: false, schemaVersion: 16, currency: 'INR' }) };
            }
            throw new TypeError('fetch failed');
        };
        const unhandled = [];
        const onUnhandled = (reason) => {
            unhandled.push(reason instanceof Error ? reason.message : String(reason));
        };
        process.on('unhandledRejection', onUnhandled);
        try {
            // Fresh import per run: the module refreshes at evaluation.
            await import('../audit-backup.js?restart-regression');
            await new Promise((resolve) => setTimeout(resolve, 500));
        } finally {
            process.off('unhandledRejection', onUnhandled);
        }
        // The refresh attempted all three fetches instead of dying on the
        // second one, and nothing escaped as an unhandled rejection.
        expect(fetchCalls).toBe(3);
        expect(unhandled).toEqual([]);
        expect(elements.get('#audit-backup-status')?.textContent).toBe('No workspace yet');
        expect(elements.get('#audit-backup-integrity')?.textContent).toMatch(/Integrity unknown/);
    });
});
