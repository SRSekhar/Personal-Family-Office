#!/usr/bin/env node

import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import process from 'node:process';

import { PINNED_LICENSE_PACKAGE_SPECS } from './Inspect-PackedLicenseArtifacts.mjs';

const rootDirectory = process.cwd();
const licenseNoticeFilename = /^(license|licence|notice|copying|copyright|patents)(?:[._ -].*)?$/i;

async function findRootLicenseFiles(packageDirectory) {
    const entries = await readdir(packageDirectory, { withFileTypes: true });
    const filenames = entries
        .filter((entry) => entry.isFile() && licenseNoticeFilename.test(entry.name))
        .map((entry) => entry.name)
        .sort((left, right) => left.localeCompare(right));

    return Promise.all(filenames.map(async (name) => {
        const content = await readFile(join(packageDirectory, name));
        return {
            name,
            bytes: content.byteLength,
            sha256: createHash('sha256').update(content).digest('hex')
        };
    }));
}

/**
 * Builds a Markdown inventory from the pnpm virtual store.
 * @param {string} pnpmStoreDirectory
 * @returns {Promise<string>}
 */
export async function generateLicenseInventory(pnpmStoreDirectory) {
    return (await generateLicenseInventoryReport(pnpmStoreDirectory)).markdown;
}

/**
 * Inventory plus the review-required accounting the CLI gate needs:
 * every installed package version whose license metadata is not a common
 * permissive license must be pinned in Inspect-PackedLicenseArtifacts.mjs
 * (where its packed tarball is inspected), or it is reported here as
 * unpinned and the CLI exits non-zero. A flagged package must never drift
 * into the tree unnoticed merely because the inventory still prints.
 * @param {string} pnpmStoreDirectory
 * @returns {Promise<{markdown: string, reviewRequired: string[], unpinnedFlagged: string[]}>}
 */
export async function generateLicenseInventoryReport(pnpmStoreDirectory) {
    const snapshotEntries = await readdir(pnpmStoreDirectory, { withFileTypes: true });
    const packages = new Map();

    async function addPackage(packageJsonPath, packageDirectory) {
        let packageMetadata;

        try {
            packageMetadata = JSON.parse(await readFile(packageJsonPath, 'utf8'));
        } catch (error) {
            if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
                return;
            }
            throw new Error(`Unable to read package metadata at ${packageJsonPath}: ${String(error)}`, { cause: error });
        }

        if (typeof packageMetadata.name !== 'string' ||
            typeof packageMetadata.version !== 'string') {
            return;
        }

        const license = normalizeLicense(packageMetadata.license ?? packageMetadata.licenses);
        const key = `${packageMetadata.name}@${packageMetadata.version}`;
        const packagePath = relative(rootDirectory, packageDirectory).split('\\').join('/');
        const licenseFiles = await findRootLicenseFiles(packageDirectory);
        const existing = packages.get(key);

        if (existing) {
            existing.licenses.add(license);
            licenseFiles.forEach((file) => existing.licenseFiles.set(`${file.name}\0${file.sha256}`, file));
            return;
        }

        packages.set(key, {
            name: packageMetadata.name,
            version: packageMetadata.version,
            licenses: new Set([license]),
            licenseFiles: new Map(licenseFiles.map((file) => [`${file.name}\0${file.sha256}`, file])),
            path: packagePath
        });
    }

    for (const snapshot of snapshotEntries) {
        if (!snapshot.isDirectory() || snapshot.name === 'node_modules') {
            continue;
        }

        const snapshotNodeModules = join(pnpmStoreDirectory, snapshot.name, 'node_modules');
        let entries;

        try {
            entries = await readdir(snapshotNodeModules, { withFileTypes: true });
        } catch (error) {
            if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
                continue;
            }
            throw error;
        }

        for (const entry of entries) {
            if ((!entry.isDirectory() && !entry.isSymbolicLink()) || entry.name === '.bin') {
                continue;
            }

            if (entry.name.startsWith('@')) {
                const scopeDirectory = join(snapshotNodeModules, entry.name);
                const scopedPackages = await readdir(scopeDirectory, { withFileTypes: true });

                for (const scopedPackage of scopedPackages) {
                    if (!scopedPackage.isDirectory() && !scopedPackage.isSymbolicLink()) {
                        continue;
                    }

                    await addPackage(
                        join(scopeDirectory, scopedPackage.name, 'package.json'),
                        join(snapshotNodeModules, entry.name, scopedPackage.name)
                    );
                }
            } else {
                await addPackage(
                    join(snapshotNodeModules, entry.name, 'package.json'),
                    join(snapshotNodeModules, entry.name)
                );
            }
        }
    }

    const rows = [...packages.values()].map((item) => {
        const licenses = [...item.licenses].sort();

        return {
            name: item.name,
            version: item.version,
            license: licenses.length > 1
                ? `CONFLICTING LICENSE METADATA: ${licenses.join(' / ')}`
                : licenses[0],
            licenseFiles: [...item.licenseFiles.values()].sort((left, right) => {
                const byName = left.name.localeCompare(right.name);
                return byName !== 0 ? byName : left.sha256.localeCompare(right.sha256);
            }),
            path: item.path
        };
    }).sort((left, right) => {
        const byName = left.name.localeCompare(right.name);
        return byName !== 0 ? byName : left.version.localeCompare(right.version);
    });

    const licenseCounts = new Map();
    for (const item of rows) {
        licenseCounts.set(item.license, (licenseCounts.get(item.license) ?? 0) + 1);
    }

    const summaryRows = [...licenseCounts.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([license, count]) => `| ${escapeMarkdown(license)} | ${count} |`);

    const packageRows = rows.map((item) => {
        const licenseEvidence = item.licenseFiles.length > 0
            ? item.licenseFiles.map((file) =>
                `${file.name} (${file.bytes} bytes, SHA-256: ${file.sha256})`
            ).join(', ')
            : 'NONE FOUND';

        return `| ${escapeMarkdown(item.name)} | ${escapeMarkdown(item.version)} | ${escapeMarkdown(item.license)} | ${escapeMarkdown(licenseEvidence)} | ${escapeMarkdown(item.path)} |`;
    });

    const commonPermissiveLicenses = new Set([
        'MIT',
        'Apache-2.0',
        'BSD-2-Clause',
        'BSD-3-Clause',
        'ISC'
    ]);
    const reviewRequired = rows.filter((item) =>
        !commonPermissiveLicenses.has(item.license) ||
        item.license === 'UNKNOWN' ||
        item.license === 'UNLICENSED' ||
        item.license.startsWith('SEE LICENSE IN')
    ).map((item) => `${item.name}@${item.version}`);
    const reviewRequiredCount = reviewRequired.length;
    const unpinnedFlagged = reviewRequired.filter(
        (spec) => !PINNED_LICENSE_PACKAGE_SPECS.has(spec)
    );

    const markdown = `# Third-Party Dependency License Inventory

Generated: ${new Date().toISOString()}

## Scope and limitations

This inventory reads package metadata from the installed pnpm dependency store, which is resolved from the repository lockfile in CI. It records each unique npm package name and version, declared license metadata, and matching root-level license/notice filenames with byte lengths and SHA-256 fingerprints of their installed contents. These fingerprints make evidence changes detectable but do not establish that a file is complete, applicable, or sufficient for redistribution.

This is **not a legal compatibility determination**. License metadata may be missing, incomplete, inaccurate, dual-licensed, or require a separate license/NOTICE file. This inventory does not include the repository's own license decision, GitHub Actions, Node.js, the pnpm executable, operating-system components, or non-npm assets. Review package license texts and notice obligations before redistribution or commercial release.

## Summary

- Unique third-party package versions: **${rows.length}**
- Package versions requiring manual license review: **${reviewRequiredCount}**

| License metadata | Package versions |
| --- | ---: |
${summaryRows.join('\n')}

## Package inventory

| Package | Version | License metadata | Root license/notice evidence (name, bytes, SHA-256) | Installed package path |
| --- | --- | --- | --- | --- |
${packageRows.join('\n')}
`;

    return { markdown, reviewRequired, unpinnedFlagged };
}

function normalizeLicense(value) {
    if (typeof value === 'string' && value.trim().length > 0) {
        return value.trim().replaceAll(/\s+/g, ' ');
    }

    if (Array.isArray(value)) {
        const licenses = value.map(normalizeLicense).filter((license) => license !== 'UNKNOWN');
        return licenses.length > 0 ? licenses.join(' OR ') : 'UNKNOWN';
    }

    if (value && typeof value === 'object') {
        if (typeof value.type === 'string' && value.type.trim().length > 0) {
            return value.type.trim();
        }

        if (Array.isArray(value)) {
            return normalizeLicense(value);
        }
    }

    return 'UNKNOWN';
}

function escapeMarkdown(value) {
    return String(value).replaceAll('|', '\\|').replaceAll('\n', ' ');
}

async function main() {
    const pnpmStoreDirectory = resolve(rootDirectory, 'node_modules/.pnpm');
    const outputIndex = process.argv.indexOf('--output');
    const outputPath = outputIndex >= 0
        ? resolve(rootDirectory, process.argv[outputIndex + 1] ?? '')
        : null;

    if (outputIndex >= 0 && !process.argv[outputIndex + 1]) {
        throw new Error('The --output option requires a file path.');
    }

    const { markdown, unpinnedFlagged } = await generateLicenseInventoryReport(pnpmStoreDirectory);

    if (outputPath) {
        await writeFile(outputPath, markdown, 'utf8');
        process.stdout.write(`License inventory written to ${outputPath}\n`);
    } else {
        process.stdout.write(markdown);
    }

    if (unpinnedFlagged.length > 0) {
        process.stderr.write(
            'License inventory gate failed: installed package version(s) require manual '
            + 'license review but are not pinned in Inspect-PackedLicenseArtifacts.mjs: '
            + `${unpinnedFlagged.join(', ')}. Pin and inspect each one deliberately, `
            + 'or remove the dependency; do not silence this by widening the permissive list.\n'
        );
        process.exitCode = 1;
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    main().catch((error) => {
        process.stderr.write(`License inventory generation failed: ${String(error)}\n`);
        process.exitCode = 1;
    });
}
