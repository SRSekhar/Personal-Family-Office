import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

const dashboardRoot = new URL('../', import.meta.url);

async function readDashboardFile(name) {
    return readFile(new URL(name, dashboardRoot), 'utf8');
}

describe('operator authentication status wiring', () => {
    it('shows the gate state from the status endpoint and never handles a token', async () => {
        const [html, module] = await Promise.all([
            readDashboardFile('index.html'),
            readDashboardFile('operator-auth.js'),
        ]);
        expect(html).toContain('id="operator-auth-status"');
        expect(html).toContain('<script type="module" src="./operator-auth.js"></script>');
        expect(module).toContain("'/api/v1/auth/status'");
        expect(module).toContain('operatorAuthEnabled');
        expect(module).not.toContain('Authorization');
        expect(module).not.toContain('PFO_DASHBOARD_OPERATOR_TOKEN');
        expect(module).not.toContain('localStorage');
        expect(module).not.toContain('sessionStorage');
        expect(module).not.toContain('password');
    });

    it('states the operator-token gate is opt-in instead of claiming there is no login at all', async () => {
        const html = await readDashboardFile('index.html');
        expect(html).toContain('PFO_DASHBOARD_OPERATOR_AUTH_ENABLED=true');
        expect(html).toContain('docs/architecture/IPM-08-AUTHENTICATED-DASHBOARD.md');
        expect(html).not.toContain('The dashboard has no login or session system');
    });
});
