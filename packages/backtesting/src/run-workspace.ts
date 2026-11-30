import type { BacktestRunConfiguration } from './contracts.js';
import { resolveBacktestRepositoryRoot, resolveBacktestRunStoragePaths } from './host-storage-paths.js';
import type { ResolveBacktestStoragePathsOptions } from './host-storage-paths.js';
import type { SimulationRunResult } from './simulation.js';
import type {
    BacktestRunDatasetProvenance,
    BacktestRunIntegrityReport,
    BacktestRunRecord,
    BacktestRunStorageOptions,
    BacktestRunVerification,
    StoredBacktestRun
} from './run-storage.js';
import { BacktestRunStore } from './run-storage.js';

/**
 * Explicit host-facing workflow for managing persisted backtest run
 * results. Opening this workspace initializes its dedicated run catalog;
 * storing, listing, loading and integrity checks never touch household-
 * ledger records or the historical dataset catalog. There is no delete,
 * prune or expiry operation: stored runs are kept until a separately
 * approved retention policy says otherwise.
 */
export class BacktestRunWorkspace {
    private constructor(private readonly store: BacktestRunStore) {}

    /** Explicitly initialize/open the dedicated local run catalog and artifact store. */
    static open(options: ResolveBacktestStoragePathsOptions = {}): BacktestRunWorkspace {
        const paths = resolveBacktestRunStoragePaths(options);
        const storeOptions: BacktestRunStorageOptions = {
            ...paths,
            repositoryRoot: options.repositoryRoot ?? resolveBacktestRepositoryRoot()
        };
        return new BacktestRunWorkspace(new BacktestRunStore(storeOptions));
    }

    /**
     * Validate and persist a complete run result with its configuration
     * and the dataset provenance loaded for the run. The run-record id is
     * the SHA-256 digest of the canonical run-record JSON. Storing the
     * identical run again returns the original record; a re-run with a
     * different result is a new record.
     */
    storeRun(
        result: SimulationRunResult,
        configuration: BacktestRunConfiguration,
        datasetProvenance: readonly BacktestRunDatasetProvenance[]
    ): Promise<StoredBacktestRun> {
        return this.store.storeRun(result, configuration, datasetProvenance);
    }

    /** Load a stored run record by its content-addressed id, verifying its digest. */
    loadRun(id: string): Promise<BacktestRunRecord> {
        return this.store.loadRun(id);
    }

    /** Read the verified canonical JSON bytes of a stored run record, exactly as written. */
    loadRunJson(id: string): Promise<string> {
        return this.store.loadRunJson(id);
    }

    listRuns(): readonly StoredBacktestRun[] {
        return this.store.listRuns();
    }

    verifyRun(id: string): Promise<BacktestRunVerification> {
        return this.store.verifyRun(id);
    }

    checkIntegrity(): Promise<BacktestRunIntegrityReport> {
        return this.store.checkIntegrity();
    }

    close(): void {
        this.store.close();
    }
}
