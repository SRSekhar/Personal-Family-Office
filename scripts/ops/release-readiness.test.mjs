import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
    checkVersionConsistency,
    createManifest,
    nodeVersionSatisfies,
    preflight,
    validateEnvironment,
    verifyManifest,
} from './release-readiness.mjs';

const dirs = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

function fixtureRoot(version = '1.2.3') {
    const root = mkdtempSync(join(tmpdir(), 'pfo-release-'));
    dirs.push(root);
    writeFileSync(join(root, 'VERSION'), `${version}\n`);
    writeFileSync(join(root, 'package.json'),
        JSON.stringify({ version, engines: { node: '>=22.16.0 <23' } }));
    writeFileSync(join(root, 'pfo.json'), JSON.stringify({ version }));
    mkdirSync(join(root, 'packages', 'core'), { recursive: true });
    writeFileSync(join(root, 'packages', 'core', 'package.json'), JSON.stringify({ version }));
    mkdirSync(join(root, 'scripts', 'dashboard'), { recursive: true });
    writeFileSync(join(root, 'scripts', 'dashboard', 'serve.mjs'), '// serve\n');
    writeFileSync(join(root, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n');
    mkdirSync(join(root, 'docs', 'operations'), { recursive: true });
    writeFileSync(join(root, 'docs', 'operations', 'LOCAL_DEPLOYMENT_AND_OPS.md'), '# ops\n');
    writeFileSync(join(root, 'docs', 'operations', 'LOCAL_BACKUP_AND_RECOVERY.md'), '# backup\n');
    return root;
}

describe('validateEnvironment', () => {
    it('accepts defaults and summarises without secrets', () => {
        const result = validateEnvironment({}, { repoRoot: '/srv/pfo' });
        expect(result.ok).toBe(true);
        expect(result.summary.port).toBe(4173);
        expect(result.summary.operatorAuthEnabled).toBe(false);
    });

    it('refuses unknown PFO_* variables in strict mode, warns otherwise', () => {
        const env = { PFO_DASHBORD_PORT: '4173' };
        expect(validateEnvironment(env, { repoRoot: '/srv/pfo' }).warnings).toHaveLength(1);
        const strict = validateEnvironment(env, { repoRoot: '/srv/pfo', strict: true });
        expect(strict.ok).toBe(false);
        expect(strict.errors[0]).toContain('PFO_DASHBORD_PORT');
    });

    it('fails closed on auth without a usable token and never echoes it', () => {
        const result = validateEnvironment(
            { PFO_DASHBOARD_OPERATOR_AUTH_ENABLED: 'true', PFO_DASHBOARD_OPERATOR_TOKEN: 'short secret' },
            { repoRoot: '/srv/pfo' },
        );
        expect(result.ok).toBe(false);
        expect(JSON.stringify(result)).not.toContain('short secret');
    });

    it('refuses data paths inside the checkout and bad booleans/ports', () => {
        const result = validateEnvironment(
            {
                PFO_DATABASE_PATH: '/srv/pfo/data.sqlite',
                PFO_BACKTESTING_ENABLED: 'yes',
                PFO_DASHBOARD_PORT: '70000',
            },
            { repoRoot: '/srv/pfo' },
        );
        expect(result.ok).toBe(false);
        expect(result.errors).toHaveLength(3);
    });

    it('accepts data paths outside the checkout', () => {
        const result = validateEnvironment(
            { PFO_DATABASE_PATH: '/home/user/.local/share/PFO-OS/pfo.sqlite' },
            { repoRoot: '/srv/pfo', strict: true },
        );
        expect(result.ok).toBe(true);
    });
});

describe('nodeVersionSatisfies', () => {
    it('enforces the repo engines range', () => {
        expect(nodeVersionSatisfies('v22.16.0', '>=22.16.0 <23')).toBe(true);
        expect(nodeVersionSatisfies('v22.15.9', '>=22.16.0 <23')).toBe(false);
        expect(nodeVersionSatisfies('v23.0.0', '>=22.16.0 <23')).toBe(false);
        expect(nodeVersionSatisfies('garbage', '>=22.16.0 <23')).toBe(false);
    });
});

describe('version consistency and preflight', () => {
    it('passes when every release file agrees', () => {
        const root = fixtureRoot();
        expect(checkVersionConsistency(root)).toMatchObject({ ok: true, version: '1.2.3' });
        const result = preflight(root, { env: {}, nodeVersion: 'v22.20.0', strict: true });
        expect(result.ok).toBe(true);
        expect(result.version).toBe('1.2.3');
    });

    it('fails on a half-bumped workspace package', () => {
        const root = fixtureRoot();
        writeFileSync(join(root, 'packages', 'core', 'package.json'),
            JSON.stringify({ version: '1.2.4' }));
        const result = checkVersionConsistency(root);
        expect(result.ok).toBe(false);
        expect(result.errors[0]).toContain('packages/core/package.json=1.2.4');
    });

    it('fails preflight on wrong Node and missing required files', () => {
        const root = fixtureRoot();
        rmSync(join(root, 'pnpm-lock.yaml'));
        const result = preflight(root, { env: {}, nodeVersion: 'v20.0.0' });
        expect(result.ok).toBe(false);
        expect(result.errors.join(' ')).toContain('pnpm-lock.yaml');
        expect(result.errors.join(' ')).toContain('engines');
    });
});

describe('release manifest', () => {
    it('round-trips and detects tampering and deletion', () => {
        const root = fixtureRoot();
        const manifest = createManifest(root, ['VERSION', 'package.json'], { version: '1.2.3' });
        expect(verifyManifest(root, manifest)).toMatchObject({ ok: true, checked: 2 });
        writeFileSync(join(root, 'VERSION'), '9.9.9\n');
        const tampered = verifyManifest(root, manifest);
        expect(tampered.ok).toBe(false);
        expect(tampered.errors).toContain('Changed file: VERSION');
        rmSync(join(root, 'package.json'));
        expect(verifyManifest(root, manifest).errors).toContain('Missing file: package.json');
    });

    it('refuses traversal in creation and verification', () => {
        const root = fixtureRoot();
        expect(() => createManifest(root, ['../outside.txt'])).toThrow(/outside/);
        const evil = {
            format: 'PFO-RELEASE-MANIFEST', version: 1,
            files: [{ path: '../outside.txt', bytes: 1, sha256: 'x' }],
        };
        expect(verifyManifest(root, evil).ok).toBe(false);
        expect(verifyManifest(root, { format: 'nope' }).ok).toBe(false);
    });
});
