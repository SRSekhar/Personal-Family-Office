import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { describe, expect, it } from 'vitest';

import { resolveBacktestRepositoryRoot, resolveBacktestRunStoragePaths, resolveBacktestStoragePaths } from '../src/host-storage-paths.js';

describe('resolveBacktestStoragePaths', (): void => {
    it('uses Windows LocalAppData and sibling catalog/artifact roots', (): void => {
        expect(resolveBacktestStoragePaths({
            platform: 'win32',
            homeDirectory: 'C:\\Users\\Sekhar',
            repositoryRoot: 'C:\\work\\pfo',
            env: { LOCALAPPDATA: 'C:\\Users\\Sekhar\\AppData\\Local' }
        })).toEqual({
            catalogPath: 'C:\\Users\\Sekhar\\AppData\\Local\\PFO-OS\\backtesting-catalog\\catalog.sqlite',
            artifactDirectory: 'C:\\Users\\Sekhar\\AppData\\Local\\PFO-OS\\backtesting-artifacts'
        });
    });

    it('uses XDG_DATA_HOME on non-Windows hosts', (): void => {
        expect(resolveBacktestStoragePaths({
            platform: 'linux',
            homeDirectory: '/home/sekhar',
            repositoryRoot: '/work/pfo',
            env: { XDG_DATA_HOME: '/mnt/private-data' }
        })).toEqual({
            catalogPath: '/mnt/private-data/PFO-OS/backtesting-catalog/catalog.sqlite',
            artifactDirectory: '/mnt/private-data/PFO-OS/backtesting-artifacts'
        });
    });

    it('uses the macOS Application Support directory when XDG_DATA_HOME is absent', (): void => {
        expect(resolveBacktestStoragePaths({
            platform: 'darwin',
            homeDirectory: '/Users/sekhar',
            repositoryRoot: '/work/pfo',
            env: {}
        })).toEqual({
            catalogPath: '/Users/sekhar/Library/Application Support/PFO-OS/backtesting-catalog/catalog.sqlite',
            artifactDirectory: '/Users/sekhar/Library/Application Support/PFO-OS/backtesting-artifacts'
        });
    });

    it('falls back to the user data directory when XDG_DATA_HOME is absent', (): void => {
        expect(resolveBacktestStoragePaths({
            platform: 'linux',
            homeDirectory: '/home/sekhar',
            repositoryRoot: '/work/pfo',
            env: {}
        })).toEqual({
            catalogPath: '/home/sekhar/.local/share/PFO-OS/backtesting-catalog/catalog.sqlite',
            artifactDirectory: '/home/sekhar/.local/share/PFO-OS/backtesting-artifacts'
        });
    });

    it('requires both explicit overrides and accepts an absolute disjoint pair', (): void => {
        expect((): ReturnType<typeof resolveBacktestStoragePaths> => resolveBacktestStoragePaths({
            platform: 'linux', repositoryRoot: '/work/pfo',
            env: { PFO_BACKTEST_CATALOG_PATH: '/var/lib/pfo-catalog/catalog.sqlite' }
        })).toThrow(/set both/i);

        expect(resolveBacktestStoragePaths({
            platform: 'linux', repositoryRoot: '/work/pfo',
            env: {
                PFO_BACKTEST_CATALOG_PATH: '/var/lib/pfo-catalog/catalog.sqlite',
                PFO_BACKTEST_ARTIFACT_DIRECTORY: '/var/lib/pfo-artifacts'
            }
        })).toEqual({
            catalogPath: '/var/lib/pfo-catalog/catalog.sqlite',
            artifactDirectory: '/var/lib/pfo-artifacts'
        });
    });

    it('rejects relative platform data-root environment values', (): void => {
        expect((): ReturnType<typeof resolveBacktestStoragePaths> => resolveBacktestStoragePaths({
            platform: 'win32',
            homeDirectory: 'C:\\Users\\Sekhar',
            repositoryRoot: 'C:\\work\\pfo',
            env: { LOCALAPPDATA: 'relative-app-data' }
        })).toThrow(/LOCALAPPDATA/i);
    });

    it('rejects empty and relative overrides and relative XDG data roots', (): void => {
        expect((): ReturnType<typeof resolveBacktestStoragePaths> => resolveBacktestStoragePaths({
            platform: 'linux', repositoryRoot: '/work/pfo',
            env: { PFO_BACKTEST_CATALOG_PATH: '', PFO_BACKTEST_ARTIFACT_DIRECTORY: '/var/lib/pfo-artifacts' }
        })).toThrow(/must not be empty/i);
        expect((): ReturnType<typeof resolveBacktestStoragePaths> => resolveBacktestStoragePaths({
            platform: 'linux', repositoryRoot: '/work/pfo',
            env: { PFO_BACKTEST_CATALOG_PATH: 'catalog.sqlite', PFO_BACKTEST_ARTIFACT_DIRECTORY: '/var/lib/pfo-artifacts' }
        })).toThrow(/absolute/i);
        expect((): ReturnType<typeof resolveBacktestStoragePaths> => resolveBacktestStoragePaths({
            platform: 'linux', repositoryRoot: '/work/pfo', env: { XDG_DATA_HOME: 'relative-data' }
        })).toThrow(/XDG_DATA_HOME/i);
    });

    it('defaults the repository root to the real checkout, not the working directory', (): void => {
        const repositoryRoot = resolveBacktestRepositoryRoot();
        const previousCwd = process.cwd();
        process.chdir(tmpdir());
        try {
            expect((): ReturnType<typeof resolveBacktestStoragePaths> => resolveBacktestStoragePaths({
                platform: 'linux',
                homeDirectory: '/home/sekhar',
                env: {
                    PFO_BACKTEST_CATALOG_PATH: join(repositoryRoot, 'catalog.sqlite'),
                    PFO_BACKTEST_ARTIFACT_DIRECTORY: '/var/lib/pfo-artifacts'
                }
            })).toThrow(/outside the repository/i);
        } finally {
            process.chdir(previousCwd);
        }
    });

    it('rejects nested storage trees and any path inside the repository', (): void => {
        expect((): ReturnType<typeof resolveBacktestStoragePaths> => resolveBacktestStoragePaths({
            platform: 'linux', repositoryRoot: '/work/pfo',
            env: {
                PFO_BACKTEST_CATALOG_PATH: '/var/lib/pfo/catalog/catalog.sqlite',
                PFO_BACKTEST_ARTIFACT_DIRECTORY: '/var/lib/pfo/catalog/artifacts'
            }
        })).toThrow(/separate directory trees/i);

        expect((): ReturnType<typeof resolveBacktestStoragePaths> => resolveBacktestStoragePaths({
            platform: 'linux', repositoryRoot: '/work/pfo',
            env: {
                PFO_BACKTEST_CATALOG_PATH: '/work/pfo/data/catalog.sqlite',
                PFO_BACKTEST_ARTIFACT_DIRECTORY: '/var/lib/pfo-artifacts'
            }
        })).toThrow(/outside the repository/i);
    });
});

describe('resolveBacktestRunStoragePaths', (): void => {
    it('uses sibling run catalog/artifact roots under the same application data root', (): void => {
        expect(resolveBacktestRunStoragePaths({
            platform: 'linux',
            homeDirectory: '/home/sekhar',
            repositoryRoot: '/work/pfo',
            env: {}
        })).toEqual({
            catalogPath: '/home/sekhar/.local/share/PFO-OS/backtesting-run-catalog/runs.sqlite',
            artifactDirectory: '/home/sekhar/.local/share/PFO-OS/backtesting-run-artifacts'
        });
        expect(resolveBacktestRunStoragePaths({
            platform: 'win32',
            homeDirectory: 'C:\\Users\\Sekhar',
            repositoryRoot: 'C:\\work\\pfo',
            env: { LOCALAPPDATA: 'C:\\Users\\Sekhar\\AppData\\Local' }
        })).toEqual({
            catalogPath: 'C:\\Users\\Sekhar\\AppData\\Local\\PFO-OS\\backtesting-run-catalog\\runs.sqlite',
            artifactDirectory: 'C:\\Users\\Sekhar\\AppData\\Local\\PFO-OS\\backtesting-run-artifacts'
        });
    });

    it('requires both explicit run overrides and accepts an absolute disjoint pair', (): void => {
        expect((): ReturnType<typeof resolveBacktestRunStoragePaths> => resolveBacktestRunStoragePaths({
            platform: 'linux', repositoryRoot: '/work/pfo',
            env: { PFO_BACKTEST_RUN_CATALOG_PATH: '/var/lib/pfo-runs/runs.sqlite' }
        })).toThrow(/set both PFO_BACKTEST_RUN_CATALOG_PATH and PFO_BACKTEST_RUN_ARTIFACT_DIRECTORY/i);

        expect(resolveBacktestRunStoragePaths({
            platform: 'linux', repositoryRoot: '/work/pfo',
            env: {
                PFO_BACKTEST_RUN_CATALOG_PATH: '/var/lib/pfo-runs/runs.sqlite',
                PFO_BACKTEST_RUN_ARTIFACT_DIRECTORY: '/var/lib/pfo-run-artifacts'
            }
        })).toEqual({
            catalogPath: '/var/lib/pfo-runs/runs.sqlite',
            artifactDirectory: '/var/lib/pfo-run-artifacts'
        });
    });

    it('never resolves run paths onto the dataset catalog or artifact paths', (): void => {
        const datasetPaths = resolveBacktestStoragePaths({
            platform: 'linux', homeDirectory: '/home/sekhar', repositoryRoot: '/work/pfo', env: {}
        });
        const runPaths = resolveBacktestRunStoragePaths({
            platform: 'linux', homeDirectory: '/home/sekhar', repositoryRoot: '/work/pfo', env: {}
        });
        expect(runPaths.catalogPath).not.toBe(datasetPaths.catalogPath);
        expect(runPaths.artifactDirectory).not.toBe(datasetPaths.artifactDirectory);
    });
});
