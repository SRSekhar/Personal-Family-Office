import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

const dashboardRoot = new URL('../', import.meta.url);

async function readDashboardFile(name) {
    return readFile(new URL(name, dashboardRoot), 'utf8');
}

describe('operator authentication status wiring', () => {
    it('shows the gate state and signs in through a session, never handling the token insecurely', async () => {
        const [html, module] = await Promise.all([
            readDashboardFile('index.html'),
            readDashboardFile('operator-auth.js'),
        ]);
        expect(html).toContain('id="operator-auth-status"');
        expect(html).toContain('<script type="module" src="./operator-auth.js"></script>');
        // The login form exists but stays hidden until the gate reports on.
        expect(html).toContain('<form id="operator-auth-login" hidden>');
        expect(html).toContain('<label class="field-label" for="operator-auth-token">');
        expect(html).toContain('id="operator-auth-token"');
        expect(html).toContain('type="password"');
        expect(html).toContain('autocomplete="off"');
        expect(html).toContain('id="operator-auth-error"');
        expect(html).toContain('id="operator-auth-session"');
        expect(html).toContain('id="operator-auth-logout"');
        expect(module).toContain("'/api/v1/auth/status'");
        expect(module).toContain("'/api/v1/auth/session'");
        expect(module).toContain("'/api/v1/auth/login'");
        expect(module).toContain("'/api/v1/auth/logout'");
        expect(module).toContain('operatorAuthEnabled');
        // The token is sent exactly once, as a login JSON body, and the
        // field is cleared immediately after submitting.
        expect(module).toContain('JSON.stringify({ token })');
        expect(module).toContain("tokenInput.value = ''");
        expect(module).not.toContain('Authorization');
        expect(module).not.toContain('PFO_DASHBOARD_OPERATOR_TOKEN');
        expect(module).not.toContain('localStorage');
        expect(module).not.toContain('sessionStorage');
        expect(module).not.toContain('password');
        expect(module).not.toContain('?token');
        expect(module).not.toContain('searchParams');
    });

    it('states the operator-token gate is opt-in and points at sign-in instead of claiming there is no login at all', async () => {
        const html = await readDashboardFile('index.html');
        expect(html).toContain('PFO_DASHBOARD_OPERATOR_AUTH_ENABLED=true');
        expect(html).toContain('docs/architecture/IPM-08-AUTHENTICATED-DASHBOARD.md');
        expect(html).toContain('sign in with the operator token in the local-database panel');
        expect(html).not.toContain('The dashboard has no login or session system');
        expect(html).not.toContain('By default it has no login or session system');
    });
});

describe('server restore auth refusal (audit fix B)', () => {
    it('aborts on 401/403 instead of falling back to a browser-only restore', async () => {
        const app = await readDashboardFile('app.js');
        const start = app.indexOf('async function attemptServerRestore');
        expect(start).toBeGreaterThan(-1);
        const body = app.slice(start, app.indexOf('\n}\n', start));
        // Network failure is the only unreachable fallback...
        expect(body).toContain("return { state: 'unavailable' }");
        // ...while an auth refusal throws before that fallback, so
        // the caller aborts with nothing imported.
        const authCheck = body.indexOf('statusResponse.status === 401 || statusResponse.status === 403');
        const fallback = body.indexOf('if (!statusResponse.ok) return { state:');
        expect(authCheck).toBeGreaterThan(-1);
        expect(fallback).toBeGreaterThan(authCheck);
        expect(body.slice(authCheck, fallback)).toContain('throw new Error');
        expect(body.slice(authCheck, fallback)).toContain('Nothing was imported');
    });
});
