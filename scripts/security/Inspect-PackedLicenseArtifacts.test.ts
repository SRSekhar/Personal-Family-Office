import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
    PINNED_LICENSE_PACKAGES,
    PINNED_LICENSE_PACKAGE_SPECS,
    lockfileIntegrityFor,
} from './Inspect-PackedLicenseArtifacts.mjs';

const LOCKFILE = `---
lockfileVersion: '9.0'

packages:

  '@pnpm/exe@11.25.0':
    resolution: {integrity: sha512-ENV}

snapshots:

  '@pnpm/exe@11.25.0':
    dependencies:
      detect-libc: 2.1.2

---
lockfileVersion: '9.0'

importers:

  .:
    devDependencies:
      minimatch:
        specifier: 11.0.13
        version: 11.0.13

packages:

  glob@15.0.5:
    resolution: {integrity: sha512-GLOB}
    engines: {node: 20 || >=22}

  minimatch@11.0.9:
    resolution: {integrity: sha512-MINIMATCH-OLD}
    engines: {node: 20 || >=22}

  minimatch@11.0.13:
    resolution: {integrity: sha512-MINIMATCH-NEW}
    engines: {node: 20 || >=22}

  '@scope/pkg@2.0.0':
    resolution: {integrity: sha512-SCOPED}

snapshots:

  minimatch@11.0.13: {}
`;

describe('lockfileIntegrityFor', () => {
    it('binds integrity to the exact packages entry, across documents', () => {
        expect(lockfileIntegrityFor(LOCKFILE, 'minimatch', '11.0.13')).toBe('sha512-MINIMATCH-NEW');
        expect(lockfileIntegrityFor(LOCKFILE, 'minimatch', '11.0.9')).toBe('sha512-MINIMATCH-OLD');
        expect(lockfileIntegrityFor(LOCKFILE, '@scope/pkg', '2.0.0')).toBe('sha512-SCOPED');
        expect(lockfileIntegrityFor(LOCKFILE, '@pnpm/exe', '11.25.0')).toBe('sha512-ENV');
    });

    it('returns null for a version with no packages entry (stale pin)', () => {
        expect(lockfileIntegrityFor(LOCKFILE, 'minimatch', '11.0.10')).toBeNull();
        expect(lockfileIntegrityFor(LOCKFILE, 'detect-libc', '2.1.2')).toBeNull();
    });

    it('does not let an integrity recorded under another package satisfy a pin', () => {
        // sha512-GLOB appears in the lockfile, but not under minimatch.
        expect(lockfileIntegrityFor(LOCKFILE, 'minimatch', '11.0.13')).not.toBe('sha512-GLOB');
    });
});

describe('pinned license packages', () => {
    it('pins the patched matcher, its helper and Windows license artifact', () => {
        expect(PINNED_LICENSE_PACKAGE_SPECS.has('minimatch@11.0.31')).toBe(true);
        expect(PINNED_LICENSE_PACKAGE_SPECS.has('@isaacs/nonrecursive-glob-match@1.1.14')).toBe(true);
        expect(PINNED_LICENSE_PACKAGE_SPECS.has('lightningcss-win32-x64-msvc@1.33.0')).toBe(true);
    });

    it('every pin resolves to an integrity in the repository lockfile', async () => {
        const lockfile = await readFile(join(process.cwd(), 'pnpm-lock.yaml'), 'utf8');
        for (const [name, version] of PINNED_LICENSE_PACKAGES) {
            expect(
                lockfileIntegrityFor(lockfile, name, version),
                `${name}@${version} must have a packages entry in pnpm-lock.yaml`,
            ).toMatch(/^sha512-/);
        }
    });
});
