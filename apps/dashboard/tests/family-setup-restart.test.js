import process from 'node:process';

import { describe, expect, it } from 'vitest';

// Regression (Mission 9, step-28 audit of PR #512's CI failure): the same
// unhandled-rejection class as the audit-backup defect (Mission 8.1, main
// CI run 47626602557) existed in family-setup.js. loadRecord() awaited
// response.json() outside its fetch try/catch, and the save handler did
// the same. A server that closes mid-body — or a navigation aborting the
// fetch while its body is being read — makes response.json() reject with
// "Failed to fetch"; the rejection escaped unhandled, which is a page
// error that fails the browser journey's assertNoPageErrors.
//
// This test drives the REAL family-setup.js module with a stubbed DOM and
// a scripted fetch: the fetch resolves with 200 but its json() rejects,
// like a truncated body. It asserts the load degrades to the error UI
// (and the save degrades to the save-failed UI) instead of producing an
// unhandled rejection. Run without Chromium: the module only needs
// document/localStorage/fetch globals, which the test stubs.
//
// NOTE: this hardening was found by the step-28 audit; it is NOT the
// diagnosed cause of PR #512's step-28 failure (that failure is still
// undiagnosed without the CI log/artifact — see /tmp/m9-step28-diagnosis.md).
class StubElement {
    constructor() {
        this.textContent = '';
        this.hidden = true;
        this.disabled = false;
        this.value = '';
        this.children = [];
        this.listeners = {};
        this.dataset = {};
    }
    replaceChildren() { this.children = []; }
    append(...nodes) { this.children.push(...nodes); }
    addEventListener(type, listener) { this.listeners[type] = listener; }
    setAttribute() {}
    removeAttribute() {}
    reset() {}
    set innerHTML(_) {}
    get innerHTML() { return ''; }
    get classList() {
        return { add() {}, remove() {}, toggle() {}, contains: () => false };
    }
}

const elements = new Map();
const querySelector = (selector) => {
    if (!elements.has(selector)) elements.set(selector, new StubElement());
    return elements.get(selector);
};

describe('family setup survives a truncated family-wealth response body', () => {
    it('loadRecord degrades to the error UI when response.json() rejects', async () => {
        globalThis.document = {
            querySelector,
            createElement: () => new StubElement(),
            readyState: 'complete',
            addEventListener() {},
        };
        globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
        // Family setup is private-workspace only (Wave E): the stub
        // must present a private loopback workspace or loadRecord
        // correctly refuses to fetch at all.
        querySelector('#workspace-label').textContent = 'PRIVATE WORKSPACE';
        globalThis.window = { location: { hostname: '127.0.0.1' }, addEventListener() {} };
        let fetchCalls = 0;
        globalThis.fetch = async () => {
            fetchCalls += 1;
            return {
                status: 200,
                ok: true,
                json: async () => { throw new TypeError('fetch failed'); },
            };
        };
        const unhandled = [];
        const onUnhandled = (reason) => {
            unhandled.push(reason instanceof Error ? reason.message : String(reason));
        };
        process.on('unhandledRejection', onUnhandled);
        try {
            // Fresh import: the module calls loadRecord() at evaluation.
            await import('../family-setup.js?family-setup-restart');
            await new Promise((resolve) => setTimeout(resolve, 500));
        } finally {
            process.off('unhandledRejection', onUnhandled);
        }
        expect(fetchCalls).toBe(1);
        expect(unhandled).toEqual([]);
        expect(elements.get('#family-setup-error')?.textContent).toMatch(/could not be reached/);
        expect(elements.get('#family-setup-error')?.hidden).toBe(false);
        expect(elements.get('#family-setup-loading')?.hidden).toBe(true);
    });

    it('the save handler degrades to the save-failed UI when response.json() rejects', async () => {
        // The module is already imported by the previous test; its save
        // button listener was captured by the stub.
        const saveButton = elements.get('#family-setup-save');
        const clickSave = saveButton?.listeners.click;
        expect(typeof clickSave).toBe('function');
        globalThis.fetch = async () => ({
            status: 200,
            ok: true,
            json: async () => { throw new TypeError('fetch failed'); },
        });
        const unhandled = [];
        const onUnhandled = (reason) => {
            unhandled.push(reason instanceof Error ? reason.message : String(reason));
        };
        process.on('unhandledRejection', onUnhandled);
        try {
            await clickSave();
            await new Promise((resolve) => setTimeout(resolve, 100));
        } finally {
            process.off('unhandledRejection', onUnhandled);
        }
        expect(unhandled).toEqual([]);
        expect(elements.get('#family-setup-error')?.textContent).toMatch(/could not be saved/);
        expect(saveButton.disabled).toBe(false);
    });
});

describe('family setup stays gated in the sample workspace', () => {
    it('does not fetch the family record while demo is active', async () => {
        elements.clear();
        querySelector('#workspace-label').textContent = 'SAMPLE WORKSPACE';
        globalThis.window = { location: { hostname: '127.0.0.1' }, addEventListener() {} };
        let fetchCalls = 0;
        globalThis.fetch = async () => { fetchCalls += 1; throw new Error('must not fetch in demo'); };
        await import('../family-setup.js?family-setup-demo-gate');
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(fetchCalls).toBe(0);
        expect(elements.get('#family-setup-demo-note')?.hidden).toBe(false);
        expect(elements.get('#family-setup-content')?.hidden).toBe(true);
        expect(elements.get('#family-setup-status')?.textContent).toMatch(/Private workspace only/);
    });
});
