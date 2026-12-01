import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { posix, win32 } from 'node:path';

export interface BacktestStoragePaths {
    readonly catalogPath: string;
    readonly artifactDirectory: string;
}

export interface ResolveBacktestStoragePathsOptions {
    readonly env?: NodeJS.ProcessEnv;
    readonly homeDirectory?: string;
    readonly platform?: NodeJS.Platform;
    /** Override only for deterministic host tests; production defaults to the repository anchor. */
    readonly repositoryRoot?: string;
}

/**
 * Locate the repository root by walking up from this module looking for an
 * ancestor containing `pnpm-workspace.yaml`. Works for both the `src/` and
 * built `dist/` layouts. Falls back to `process.cwd()` when no marker is
 * found (for example, a standalone install outside a checkout). The walk
 * always uses the real filesystem path of this module, never a caller-supplied
 * fake platform path API, so win32-platform test cases are unaffected.
 */
export function resolveBacktestRepositoryRoot(): string {
    let directory = dirname(fileURLToPath(import.meta.url));
    for (;;) {
        if (existsSync(join(directory, 'pnpm-workspace.yaml'))) { return directory; }
        const parent = dirname(directory);
        if (parent === directory) { return resolve(process.cwd()); }
        directory = parent;
    }
}

type PathApi = typeof posix;

function isWithin(pathApi: PathApi, parent: string, candidate: string): boolean {
    const rel = pathApi.relative(parent, candidate);
    return rel === '' || (!rel.startsWith('..' + pathApi.sep) && rel !== '..' && !pathApi.isAbsolute(rel));
}

/**
 * Resolve separate local paths for the historical backtesting catalog and immutable
 * source artifacts. This function does not create directories or initialize storage.
 */
export function resolveBacktestStoragePaths(
    options: ResolveBacktestStoragePathsOptions = {}
): BacktestStoragePaths {
    return resolveBacktestStoragePathsWithNames(options, {
        catalogOverrideEnv: 'PFO_BACKTEST_CATALOG_PATH',
        artifactOverrideEnv: 'PFO_BACKTEST_ARTIFACT_DIRECTORY',
        catalogDirectory: 'backtesting-catalog',
        catalogFile: 'catalog.sqlite',
        artifactDirectory: 'backtesting-artifacts'
    });
}

export interface AccountIntegrationStoragePaths {
    readonly directory: string;
}

/**
 * Resolve the local directory for the account-integration documents
 * (`account-connections.json`, `account-sync-runs.json`). Env override
 * `PFO_ACCOUNT_INTEGRATION_DIRECTORY`; otherwise a sibling of the
 * backtesting storage directories under the same application data root,
 * never inside the repository. This function does not create the
 * directory or initialize storage.
 */
export function resolveAccountIntegrationPaths(
    options: ResolveBacktestStoragePathsOptions = {}
): AccountIntegrationStoragePaths {
    const platform = options.platform ?? process.platform;
    const pathApi: PathApi = platform === 'win32' ? win32 : posix;
    const env = options.env ?? process.env;
    const home = options.homeDirectory ?? homedir();
    const repositoryRootInput = options.repositoryRoot ?? resolveBacktestRepositoryRoot();

    let directory: string;
    const override = env['PFO_ACCOUNT_INTEGRATION_DIRECTORY'];
    if (override !== undefined) {
        if (!override) {
            throw new RangeError('Account integration directory override must not be empty.');
        }
        directory = override;
    } else {
        let dataRoot: string;
        if (platform === 'win32') {
            if (env['LOCALAPPDATA'] !== undefined && !pathApi.isAbsolute(env['LOCALAPPDATA'])) {
                throw new RangeError('LOCALAPPDATA must be an absolute path when set.');
            }
            dataRoot = env['LOCALAPPDATA'] || pathApi.join(home, 'AppData', 'Local');
        } else if (env['XDG_DATA_HOME'] !== undefined) {
            if (!pathApi.isAbsolute(env['XDG_DATA_HOME'])) {
                throw new RangeError('XDG_DATA_HOME must be an absolute path when set.');
            }
            dataRoot = env['XDG_DATA_HOME'];
        } else if (platform === 'darwin') {
            dataRoot = pathApi.join(home, 'Library', 'Application Support');
        } else {
            dataRoot = pathApi.join(home, '.local', 'share');
        }
        directory = pathApi.join(dataRoot, 'PFO-OS', 'account-integration');
    }

    if (!pathApi.isAbsolute(directory)) {
        throw new RangeError('Account integration directory override must be absolute.');
    }
    if (!pathApi.isAbsolute(repositoryRootInput)) {
        throw new RangeError('Repository root must be an absolute path.');
    }

    directory = pathApi.resolve(directory);
    const repositoryRoot = pathApi.resolve(repositoryRootInput);

    if (isWithin(pathApi, repositoryRoot, directory)) {
        throw new RangeError('Account integration documents must be stored outside the repository.');
    }

    return Object.freeze({ directory });
}

export interface BacktestRunStoragePaths {
    readonly catalogPath: string;
    readonly artifactDirectory: string;
}

/**
 * Resolve separate local paths for the backtesting run-result catalog and
 * immutable run artifacts. The run paths are siblings of the dataset paths
 * under the same application data root, never the same files or directories:
 * the run catalog is a separate SQLite database, so no dataset-catalog
 * schema migration is involved. This function does not create directories
 * or initialize storage.
 */
export function resolveBacktestRunStoragePaths(
    options: ResolveBacktestStoragePathsOptions = {}
): BacktestRunStoragePaths {
    return resolveBacktestStoragePathsWithNames(options, {
        catalogOverrideEnv: 'PFO_BACKTEST_RUN_CATALOG_PATH',
        artifactOverrideEnv: 'PFO_BACKTEST_RUN_ARTIFACT_DIRECTORY',
        catalogDirectory: 'backtesting-run-catalog',
        catalogFile: 'runs.sqlite',
        artifactDirectory: 'backtesting-run-artifacts'
    });
}

export interface BacktestVersionedStoragePaths {
    readonly catalogPath: string;
    readonly artifactDirectory: string;
}

/**
 * Resolve separate local paths for the versioned universe/calendar
 * catalog and immutable version artifacts. The versioned paths are
 * siblings of the dataset and run paths under the same application
 * data root, never the same files or directories: the versioned
 * catalog is a separate SQLite database, so no dataset- or run-
 * catalog schema migration is involved. This function does not create
 * directories or initialize storage.
 */
export function resolveBacktestVersionedStoragePaths(
    options: ResolveBacktestStoragePathsOptions = {}
): BacktestVersionedStoragePaths {
    return resolveBacktestStoragePathsWithNames(options, {
        catalogOverrideEnv: 'PFO_BACKTEST_VERSIONED_CATALOG_PATH',
        artifactOverrideEnv: 'PFO_BACKTEST_VERSIONED_ARTIFACT_DIRECTORY',
        catalogDirectory: 'versioned-store-catalog',
        catalogFile: 'versioned-store.sqlite',
        artifactDirectory: 'versioned-store-artifacts'
    });
}

export interface FamilyOfficeStoragePaths {
    readonly catalogPath: string;
    readonly artifactDirectory: string;
}

/**
 * Resolve separate local paths for the family-office catalog and
 * immutable snapshot/research artifacts. The family-office paths are
 * siblings of the dataset, run and versioned paths under the same
 * application data root, never the same files or directories: the
 * family-office catalog is a separate SQLite database, so no other
 * catalog's schema migration is involved. This function does not
 * create directories or initialize storage.
 */
export function resolveFamilyOfficeStoragePaths(
    options: ResolveBacktestStoragePathsOptions = {},
): FamilyOfficeStoragePaths {
    return resolveBacktestStoragePathsWithNames(options, {
        catalogOverrideEnv: 'PFO_FAMILY_OFFICE_CATALOG_PATH',
        artifactOverrideEnv: 'PFO_FAMILY_OFFICE_ARTIFACT_DIRECTORY',
        catalogDirectory: 'family-office-catalog',
        catalogFile: 'family-office.sqlite',
        artifactDirectory: 'family-office-artifacts',
        label: 'Family-office',
    });
}

interface BacktestStoragePathNames {
    readonly catalogOverrideEnv: string;
    readonly artifactOverrideEnv: string;
    readonly catalogDirectory: string;
    readonly catalogFile: string;
    readonly artifactDirectory: string;
    /** Human label used in error messages; defaults to 'Backtest'. */
    readonly label?: string;
}

function resolveBacktestStoragePathsWithNames(
    options: ResolveBacktestStoragePathsOptions,
    names: BacktestStoragePathNames
): BacktestStoragePaths {
    const label = names.label ?? 'Backtest';
    const platform = options.platform ?? process.platform;
    const pathApi: PathApi = platform === 'win32' ? win32 : posix;
    const env = options.env ?? process.env;
    const home = options.homeDirectory ?? homedir();
    const repositoryRootInput = options.repositoryRoot ?? resolveBacktestRepositoryRoot();

    const catalogOverride = env[names.catalogOverrideEnv];
    const artifactOverride = env[names.artifactOverrideEnv];
    const hasCatalogOverride = catalogOverride !== undefined;
    const hasArtifactOverride = artifactOverride !== undefined;

    let catalogPath: string;
    let artifactDirectory: string;
    if (hasCatalogOverride || hasArtifactOverride) {
        if (!hasCatalogOverride || !hasArtifactOverride) {
            throw new RangeError(
                'Set both ' + names.catalogOverrideEnv + ' and ' + names.artifactOverrideEnv + ', or neither.'
            );
        }
        if (!catalogOverride || !artifactOverride) {
            throw new RangeError(label + ' storage path overrides must not be empty.');
        }
        catalogPath = catalogOverride;
        artifactDirectory = artifactOverride;
    } else {
        let dataRoot: string;
        if (platform === 'win32') {
            if (env['LOCALAPPDATA'] !== undefined && !pathApi.isAbsolute(env['LOCALAPPDATA'])) {
                throw new RangeError('LOCALAPPDATA must be an absolute path when set.');
            }
            dataRoot = env['LOCALAPPDATA'] || pathApi.join(home, 'AppData', 'Local');
        } else if (env['XDG_DATA_HOME'] !== undefined) {
            if (!pathApi.isAbsolute(env['XDG_DATA_HOME'])) {
                throw new RangeError('XDG_DATA_HOME must be an absolute path when set.');
            }
            dataRoot = env['XDG_DATA_HOME'];
        } else if (platform === 'darwin') {
            dataRoot = pathApi.join(home, 'Library', 'Application Support');
        } else {
            dataRoot = pathApi.join(home, '.local', 'share');
        }
        const appDataRoot = pathApi.join(dataRoot, 'PFO-OS');
        catalogPath = pathApi.join(appDataRoot, names.catalogDirectory, names.catalogFile);
        artifactDirectory = pathApi.join(appDataRoot, names.artifactDirectory);
    }

    if (!pathApi.isAbsolute(catalogPath) || !pathApi.isAbsolute(artifactDirectory)) {
        throw new RangeError(label + ' storage path overrides must both be absolute.');
    }
    if (!pathApi.isAbsolute(repositoryRootInput)) {
        throw new RangeError('Repository root must be an absolute path.');
    }

    catalogPath = pathApi.resolve(catalogPath);
    artifactDirectory = pathApi.resolve(artifactDirectory);
    const repositoryRoot = pathApi.resolve(repositoryRootInput);

    if (isWithin(pathApi, repositoryRoot, catalogPath) || isWithin(pathApi, repositoryRoot, artifactDirectory)) {
        throw new RangeError(label + ' catalog and artifacts must be stored outside the repository.');
    }
    const catalogDirectory = pathApi.dirname(catalogPath);
    if (isWithin(pathApi, catalogDirectory, artifactDirectory)
        || isWithin(pathApi, artifactDirectory, catalogDirectory)) {
        throw new RangeError(label + ' catalog and artifact directories must have separate directory trees.');
    }

    return Object.freeze({ catalogPath, artifactDirectory });
}
