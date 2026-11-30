import { resolveBacktestRepositoryRoot, resolveBacktestVersionedStoragePaths } from './host-storage-paths.js';
import type { ResolveBacktestStoragePathsOptions } from './host-storage-paths.js';
import type {
    CalendarVersion,
    CalendarVersionStore,
    UniverseSnapshot,
    UniverseSnapshotStore,
} from './versioned-universe-calendar.js';
import type {
    StoredCalendarVersion,
    StoredUniverseSnapshot,
    VersionedStoreIntegrityReport,
    VersionedStoreVerification,
    VersionedUniverseCalendarStorageOptions,
} from './versioned-universe-calendar-storage.js';
import { VersionedUniverseCalendarStore } from './versioned-universe-calendar-storage.js';

/**
 * Explicit host-facing workflow for the durable versioned
 * universe/calendar store. Opening this workspace initializes its
 * dedicated versioned catalog; storing, listing, loading and
 * integrity checks never touch household-ledger records, the
 * historical dataset catalog or the run catalog. There is no delete,
 * prune or expiry operation: stored versions are kept until a
 * separately approved retention policy says otherwise.
 *
 * Adoption (migration from the cycle-4 in-memory stores): the
 * in-memory API (`createUniverseSnapshotStore()` /
 * `createCalendarVersionStore()` in
 * `./versioned-universe-calendar.ts`) is unchanged and remains the
 * API run validation consumes. To adopt durable storage, store each
 * version once in version order with `storeUniverseSnapshot()` /
 * `storeCalendarVersion()` — the store enforces the same lineage
 * (versions exactly 1..N, `recordedAt` never backwards,
 * `supersedesVersion` exactly the previous version) — then rebuild
 * the in-memory store for a universe or calendar with
 * `loadUniverseSnapshotStore()` / `loadCalendarVersionStore()` and
 * pass it to run validation exactly as before. Loading re-validates
 * every version from its artifact bytes, so the rebuilt store is the
 * same lineage the caller stored, not a copy of caller memory.
 * Nothing here switches an active store: there is exactly one
 * versioned catalog per workspace, and restore activation remains a
 * proposed design, not an implemented operation.
 */
export class VersionedUniverseCalendarWorkspace {
    private constructor(private readonly store: VersionedUniverseCalendarStore) {}

    /** Explicitly initialize/open the dedicated local versioned catalog and artifact store. */
    static open(options: ResolveBacktestStoragePathsOptions = {}): VersionedUniverseCalendarWorkspace {
        const paths = resolveBacktestVersionedStoragePaths(options);
        const storeOptions: VersionedUniverseCalendarStorageOptions = {
            ...paths,
            repositoryRoot: options.repositoryRoot ?? resolveBacktestRepositoryRoot()
        };
        return new VersionedUniverseCalendarWorkspace(new VersionedUniverseCalendarStore(storeOptions));
    }

    /** Validate and durably append one universe snapshot (exactly the next version for its universe). */
    storeUniverseSnapshot(snapshot: UniverseSnapshot): Promise<StoredUniverseSnapshot> {
        return this.store.storeUniverseSnapshot(snapshot);
    }

    /** Validate and durably append one trading-calendar version (exactly the next version for its calendar). */
    storeCalendarVersion(calendar: CalendarVersion): Promise<StoredCalendarVersion> {
        return this.store.storeCalendarVersion(calendar);
    }

    /** Load one stored universe snapshot, verifying its digests. */
    loadUniverseSnapshot(id: string, version: number): Promise<UniverseSnapshot> {
        return this.store.loadUniverseSnapshot(id, version);
    }

    /** Load one stored trading-calendar version, verifying its digests. */
    loadCalendarVersion(id: string, version: number): Promise<CalendarVersion> {
        return this.store.loadCalendarVersion(id, version);
    }

    /** Rebuild the complete in-memory universe snapshot store for one universe id from disk. */
    loadUniverseSnapshotStore(id: string): Promise<UniverseSnapshotStore> {
        return this.store.loadUniverseSnapshotStore(id);
    }

    /** Rebuild the complete in-memory trading-calendar version store for one calendar id from disk. */
    loadCalendarVersionStore(id: string): Promise<CalendarVersionStore> {
        return this.store.loadCalendarVersionStore(id);
    }

    listUniverseSnapshots(): readonly StoredUniverseSnapshot[] {
        return this.store.listUniverseSnapshots();
    }

    listCalendarVersions(): readonly StoredCalendarVersion[] {
        return this.store.listCalendarVersions();
    }

    listUniverseIds(): readonly string[] {
        return this.store.listUniverseIds();
    }

    listCalendarIds(): readonly string[] {
        return this.store.listCalendarIds();
    }

    verifyUniverseSnapshot(id: string, version: number): Promise<VersionedStoreVerification> {
        return this.store.verifyUniverseSnapshot(id, version);
    }

    verifyCalendarVersion(id: string, version: number): Promise<VersionedStoreVerification> {
        return this.store.verifyCalendarVersion(id, version);
    }

    checkIntegrity(): Promise<VersionedStoreIntegrityReport> {
        return this.store.checkIntegrity();
    }

    close(): void {
        this.store.close();
    }
}
