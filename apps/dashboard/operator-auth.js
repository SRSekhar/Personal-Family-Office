/**
 * Operator-authentication status, sign-in and sign-out for the local dashboard.
 *
 * When the optional operator-token gate
 * (`PFO_DASHBOARD_OPERATOR_AUTH_ENABLED`) is off, this module only
 * says so and shows nothing else: there is no login form and no
 * session. When the gate is on, it shows a sign-in form that takes the
 * operator token once and a signed-in state while the server session
 * lasts (30 minutes, HttpOnly cookie, server-side only).
 *
 * The token is sent exactly once, as the JSON body of a same-origin
 * `POST /api/v1/auth/login`, and the field is cleared immediately
 * after submitting — success or failure. It is never written to
 * browser storage or a cookie, never put in a URL, never sent as a
 * bearer header, and never logged or displayed.
 * The browser never sees the token again: later API calls are
 * authorized by the HttpOnly session cookie, which JavaScript cannot
 * read. See `docs/architecture/IPM-08-AUTHENTICATED-DASHBOARD.md`
 * (§6A, D-2).
 */

const statusNode = document.querySelector('#operator-auth-status');
const loginForm = document.querySelector('#operator-auth-login');
const tokenInput = document.querySelector('#operator-auth-token');
const loginError = document.querySelector('#operator-auth-error');
const sessionBlock = document.querySelector('#operator-auth-session');
const sessionDetail = document.querySelector('#operator-auth-session-detail');
const logoutButton = document.querySelector('#operator-auth-logout');

function showSignedOut() {
    if (loginForm) loginForm.hidden = false;
    if (sessionBlock) sessionBlock.hidden = true;
}

function showSignedIn(expiresAt) {
    if (loginForm) loginForm.hidden = true;
    if (sessionBlock) sessionBlock.hidden = false;
    if (sessionDetail) {
        sessionDetail.textContent = expiresAt
            ? 'Signed in to the local API. The session expires at ' +
              new Date(expiresAt).toLocaleString() +
              ' — sign in again after that.'
            : 'Signed in to the local API.';
    }
}

function setStatus(text) {
    if (statusNode) statusNode.textContent = text;
}

async function readJson(response) {
    try {
        return await response.json();
    } catch {
        return null;
    }
}

async function refreshSessionState() {
    const response = await fetch('/api/v1/auth/session', { credentials: 'same-origin' });
    if (!response.ok) throw new Error('Session request failed with ' + response.status + '.');
    const session = await readJson(response);
    if (!session || typeof session.authenticated !== 'boolean') {
        throw new Error('Session response was not usable.');
    }
    if (session.authenticated) {
        setStatus(
            'Operator authentication is ON: you are signed in, so the dashboard can use the local API. The dashboard still binds to this computer only — do not expose it on a LAN or publicly.',
        );
        showSignedIn(session.expiresAt);
    } else {
        setStatus(
            'Operator authentication is ON: sign in below with the operator token to use the local API from this dashboard. The dashboard still binds to this computer only — do not expose it on a LAN or publicly.',
        );
        showSignedOut();
    }
}

if (statusNode) {
    fetch('/api/v1/auth/status', { credentials: 'same-origin' })
        .then((response) => {
            if (!response.ok) {
                throw new Error('Auth status request failed with ' + response.status + '.');
            }
            return response.json();
        })
        .then((status) => {
            if (!status.operatorAuthEnabled) {
                setStatus(
                    'Operator authentication is off: the local API is loopback-only with no login. The dashboard binds to this computer only — do not expose it on a LAN or publicly.',
                );
                return;
            }
            return refreshSessionState();
        })
        .catch(() => {
            setStatus(
                'Operator authentication status is unavailable — local API access may be restricted. The dashboard binds to this computer only.',
            );
        });
}

if (loginForm && tokenInput) {
    loginForm.addEventListener('submit', (event) => {
        event.preventDefault();
        const token = tokenInput.value;
        tokenInput.value = '';
        if (loginError) {
            loginError.textContent = '';
            loginError.hidden = true;
        }
        if (token.length === 0) {
            if (loginError) {
                loginError.textContent = 'Enter the operator token to sign in.';
                loginError.hidden = false;
            }
            return;
        }
        fetch('/api/v1/auth/login', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token }),
        })
            .then((response) => {
                if (response.ok) {
                    window.location.reload();
                    return;
                }
                if (loginError) {
                    loginError.textContent =
                        response.status === 401
                            ? 'The operator token was not accepted. Check the token and try again.'
                            : 'Sign-in is unavailable right now. Try again.';
                    loginError.hidden = false;
                }
            })
            .catch(() => {
                if (loginError) {
                    loginError.textContent = 'Sign-in is unavailable right now. Try again.';
                    loginError.hidden = false;
                }
            });
    });
}

if (logoutButton) {
    logoutButton.addEventListener('click', () => {
        fetch('/api/v1/auth/logout', { method: 'POST', credentials: 'same-origin' }).finally(() => {
            window.location.reload();
        });
    });
}
