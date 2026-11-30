/**
 * Operator-authentication status indicator for the local dashboard.
 *
 * Read-only: it asks the server whether the optional operator-token
 * gate (`PFO_DASHBOARD_OPERATOR_AUTH_ENABLED`) is on and says so. It
 * never asks for, reads, stores or sends a token — there is no login
 * form and no session in the browser. When the gate is on, browser
 * API calls made without a token fail with 401 and the operator uses
 * an API client with a bearer token instead; see
 * `docs/architecture/IPM-08-AUTHENTICATED-DASHBOARD.md` (D-2).
 */

const statusNode = document.querySelector('#operator-auth-status');

if (statusNode) {
    fetch('/api/v1/auth/status')
        .then((response) => {
            if (!response.ok)
                throw new Error('Auth status request failed with ' + response.status + '.');
            return response.json();
        })
        .then((status) => {
            statusNode.textContent = status.operatorAuthEnabled
                ? 'Operator authentication is ON: local API requests need the operator token. The dashboard still binds to this computer only — do not expose it on a LAN or publicly.'
                : 'Operator authentication is off: the local API is loopback-only with no login. The dashboard binds to this computer only — do not expose it on a LAN or publicly.';
        })
        .catch(() => {
            statusNode.textContent =
                'Operator authentication status is unavailable — local API access may be restricted. The dashboard binds to this computer only.';
        });
}
