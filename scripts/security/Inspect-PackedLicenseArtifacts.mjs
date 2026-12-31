#!/usr/bin/env node

import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import process from 'node:process';

// Pinned versions inspected by this check. Each pin MUST name a version whose
// packed tarball integrity appears in pnpm-lock.yaml, or the CI step fails.
// Both ESLint paths now resolve one patched minimatch and glob matcher.
// Include native Lightning CSS packages for both supported CI and Windows hosts.
// If a future bump
// moves any pinned version out of the lockfile, update the pin here — the
// check is deliberately fail-closed and does not derive versions from the
// lockfile (a flagged package disappearing silently would weaken it).
export const PINNED_LICENSE_PACKAGES = [
    // glob tracks the version resolved by rimraf: 15.0.12 came with the
    // rimraf 6.1.6 bump (Dependabot PR #620), which also moved minimatch
    // 11.0.13 -> 11.0.23 and path-scurry 4.1.2 -> 4.1.5.
    ['glob', '15.0.20'],
    ['@isaacs/nonrecursive-glob-match', '1.1.14'],
    ['minimatch', '11.0.31'],
    ['semver', '7.8.6'],
    ['lightningcss-win32-x64-msvc', '1.33.0'],
    ['package-json-from-dist', '1.0.1'],
    ['path-scurry', '4.1.8'],
    ['rimraf', '6.1.6'],
    ['lightningcss', '1.33.0'],
    ['lightningcss-linux-x64-gnu', '1.33.0']
];

/** The pinned set as `name@version` strings, for the inventory check. */
export const PINNED_LICENSE_PACKAGE_SPECS = new Set(
    PINNED_LICENSE_PACKAGES.map(([name, version]) => `${name}@${version}`)
);

/**
 * The exact `resolution.integrity` recorded for `name@version` in a
 * `packages:` section of pnpm-lock.yaml, or null when the lockfile has no
 * such entry. Binding the packed tarball to its own lockfile entry (rather
 * than searching the whole file for the integrity string) means an
 * integrity that merely appears under a different package cannot satisfy
 * this check. The lockfile is multi-document YAML (a pnpm environment
 * document precedes the workspace document), so every `packages:` section
 * is scanned; `snapshots:` entries carry no resolution and are ignored.
 */
export function lockfileIntegrityFor(lockfileText, name, version) {
    const spec = `${name}@${version}`;
    let inPackages = false;
    let inEntry = false;
    for (const line of lockfileText.split(/\r?\n/)) {
        if (/^packages:\s*$/.test(line)) {
            inPackages = true;
            inEntry = false;
            continue;
        }
        if (/^\S/.test(line)) {
            // Any other top-level key (snapshots:, importers:, ---, ...)
            // ends the packages section.
            inPackages = false;
            inEntry = false;
            continue;
        }
        if (!inPackages) continue;
        const entry = /^ {2}'?([^'\s][^']*?)'?:\s*$/.exec(line);
        if (entry) {
            inEntry = entry[1] === spec;
            continue;
        }
        if (inEntry) {
            const resolution = /^ {4}resolution: \{integrity: ([^,}]+)/.exec(line);
            if (resolution) return resolution[1].trim();
        }
    }
    return null;
}

const licenseNoticeFilename = /^(license|licence|notice|copying|copyright|patents)(?:[._ -].*)?$/i;

function run(command, args, options = {}) {
    const result = spawnSync(command, args, {
        encoding: 'utf8',
        maxBuffer: 4 * 1024 * 1024,
        ...options
    });

    if (result.error) {
        throw result.error;
    }
    if (result.status !== 0) {
        throw new Error(`${command} ${args.join(' ')} failed (exit ${result.status}): ${result.stderr || result.stdout}`);
    }

    return result.stdout;
}

function packMetadata(stdout) {
    const start = stdout.indexOf('[');
    if (start < 0) {
        throw new Error('npm pack did not return its expected JSON metadata.');
    }
    const parsed = JSON.parse(stdout.slice(start));
    if (!Array.isArray(parsed) || parsed.length !== 1 || typeof parsed[0].filename !== 'string'
        || typeof parsed[0].integrity !== 'string') {
        throw new Error('npm pack returned incomplete metadata.');
    }
    return parsed[0];
}

function sha256(content) {
    return createHash('sha256').update(content).digest('hex');
}

function markdownCell(value) {
    return String(value).replaceAll('|', '\\|').replaceAll('\n', ' ');
}

async function main() {
    const outputIndex = process.argv.indexOf('--output');
    if (outputIndex < 0 || !process.argv[outputIndex + 1]) {
        throw new Error('Usage: node scripts/security/Inspect-PackedLicenseArtifacts.mjs --output <path>');
    }

    const root = process.cwd();
    const outputPath = resolve(root, process.argv[outputIndex + 1]);
    const lockfile = await readFile(resolve(root, 'pnpm-lock.yaml'), 'utf8');
    const tempDirectory = await mkdtemp(join(tmpdir(), 'pfo-license-artifacts-'));
    const rows = [];
    const failures = [];

    try {
        for (const [name, version] of PINNED_LICENSE_PACKAGES) {
            const spec = `${name}@${version}`;
            const windows = process.platform === 'win32';
            const packOutput = run(windows ? process.execPath : 'npm', [
                ...(windows ? [join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js')] : []),
                'pack', spec, '--ignore-scripts', '--json', '--pack-destination', tempDirectory
            ], { cwd: tempDirectory });
            const metadata = packMetadata(packOutput);
            const lockfileIntegrity = lockfileIntegrityFor(lockfile, name, version);
            const lockfileMatch = lockfileIntegrity !== null && lockfileIntegrity === metadata.integrity;
            const tarballPath = join(tempDirectory, basename(metadata.filename));
            const files = run('tar', ['-tzf', tarballPath])
                .split(/\r?\n/)
                .filter(Boolean);
            const licensePaths = files.filter((path) => {
                if (!path.startsWith('package/')) return false;
                const relativePath = path.slice('package/'.length);
                return !relativePath.includes('/') && licenseNoticeFilename.test(relativePath);
            });

            const licenseFiles = [];
            for (const path of licensePaths) {
                const content = execFileSync('tar', ['-xOzf', tarballPath, path], { encoding: 'buffer' });
                const text = content.toString('utf8');
                licenseFiles.push({
                    name: path.slice('package/'.length),
                    bytes: content.byteLength,
                    sha256: sha256(content),
                    firstLine: text.split(/\r?\n/, 1)[0].trim().slice(0, 180)
                });
            }

            if (!lockfileMatch) {
                failures.push(lockfileIntegrity === null
                    ? `${spec}: no packages entry for this pin in pnpm-lock.yaml (pin is stale; update it deliberately)`
                    : `${spec}: packed integrity ${metadata.integrity} does not match its pnpm-lock.yaml entry (${lockfileIntegrity})`);
            }
            if (licenseFiles.length === 0) {
                failures.push(`${spec}: no root-level license/notice file found in the published tarball`);
            }

            rows.push({
                spec,
                filename: metadata.filename,
                integrity: metadata.integrity,
                lockfileMatch,
                fileCount: files.length,
                licenseFiles
            });
        }
    } finally {
        await rm(tempDirectory, { recursive: true, force: true });
    }

    const lines = [
        '# Packed Dependency License Artifact Evidence',
        '',
        `Generated: ${new Date().toISOString()}`,
        '',
        '## Scope',
        '',
        'This report inspects the exact npm tarballs returned for the pinned package versions flagged by the installed dependency inventory. It records the published tarball integrity, whether that integrity exactly matches the entry for that package version in the repository lockfile, root-level license/notice filenames, byte lengths, SHA-256 fingerprints, and first-line identifiers. The tarballs are packed with lifecycle scripts disabled. This is evidence collection, not a legal compatibility determination.',
        '',
        '| Package/version | Tarball integrity matches lockfile | Files in tarball | Root license/notice evidence |',
        '| --- | --- | ---: | --- |'
    ];

    for (const row of rows) {
        const files = row.licenseFiles.length
            ? row.licenseFiles.map((file) => `${file.name} (${file.bytes} bytes; SHA-256 ${file.sha256}; first line: ${file.firstLine || '(blank)'})`).join('<br>')
            : 'NONE FOUND';
        lines.push(`| ${row.spec} | ${row.lockfileMatch ? 'YES' : 'NO'} | ${row.fileCount} | ${markdownCell(files)} |`);
    }

    lines.push('', '## Failures', '');
    lines.push(...(failures.length ? failures.map((failure) => `- ${failure}`) : ['None detected by these mechanical checks.']));
    lines.push('', '## Limitations', '', '- Filename presence and hashes do not establish that a license is complete, applicable, compatible, or sufficient for redistribution.', '- The lockfile integrity comparison confirms that the tarball metadata fingerprint matches the value recorded for that exact package version in the lockfile; it does not decide the product distribution boundary.', '- Review complete license text and applicable attribution, notice, source-availability, and redistribution obligations before release.', '');

    await writeFile(outputPath, lines.join('\n'), 'utf8');
    process.stdout.write(`Inspected ${rows.length} pinned npm artifacts. Report: ${outputPath}\n`);
    for (const row of rows) {
        process.stdout.write(`${row.spec}: lockfile integrity ${row.lockfileMatch ? 'MATCH' : 'MISMATCH'}; root license files: ${row.licenseFiles.map((file) => `${file.name} [${file.bytes} bytes, sha256 ${file.sha256}]`).join('; ') || 'NONE FOUND'}\n`);
    }
    if (failures.length) {
        process.exitCode = 1;
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    main().catch((error) => {
        process.stderr.write(`Packed license artifact inspection failed: ${String(error)}\n`);
        process.exitCode = 1;
    });
}
