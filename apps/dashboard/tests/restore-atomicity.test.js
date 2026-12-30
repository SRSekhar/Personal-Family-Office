import { readFile as readTextFile } from 'node:fs/promises';

function readFile(path, encoding) {
    return readTextFile(path, encoding).then((text) => text.replace(/\r\n/g, '\n'));
}
import { describe, expect, it } from 'vitest';

const dashboardRoot = new URL('../', import.meta.url);

async function readApp() {
    return readFile(new URL('app.js', dashboardRoot), 'utf8');
}

function sliceFunction(app, signature) {
    const start = app.indexOf(signature);
    expect(start).toBeGreaterThan(-1);
    return app.slice(start, app.indexOf('\n}\n', start));
}

describe('browser/server restore atomicity (wave B)', () => {
    it('pre-validates every browser write before the server restore is attempted', async () => {
        const app = await readApp();
        const prevalidate = sliceFunction(app, 'function prevalidateBrowserRestoreWrites');
        // Validators and serializers for the persist steps, not just
        // the financial-records total the preparation used to check.
        for (const marker of [
            'validateInvestmentCashCollections',
            'validateInvestmentExposurePolicyCollections',
            'validateFamilyRegistryCollections',
            'persistLedgerWorkspaceCollections({',
            'serializeAccountConnectionCollection',
            'serializeLabRecords',
        ]) {
            expect(prevalidate).toContain(marker);
        }
        const importData = app.slice(app.indexOf('function importData(file'));
        expect(importData.indexOf('prevalidateBrowserRestoreWrites(backup, validatedRecords)'))
            .toBeLessThan(importData.indexOf('await attemptServerRestore'));
    });

    it('uses the last-known concurrency token, never a fresh status token, and blocks save-over on divergence', async () => {
        const app = await readApp();
        const attempt = sliceFunction(app, 'async function attemptServerRestore');
        expect(attempt).not.toContain('expectedUpdatedAt: status.updatedAt');
        expect(attempt).toContain('databaseLastKnownUpdatedAt');
        expect(attempt).toContain('expectedFamilyWealthUpdatedAt: status.familyWealthUpdatedAt ?? null');
        expect(attempt).toContain('expectedAccountLinksUpdatedAt: status.accountLinksUpdatedAt ?? null');
        // Divergence is detected before the POST and pauses saves.
        const divergence = attempt.indexOf('serverUpdatedAt !== pinnedUpdatedAt');
        const post = attempt.indexOf("fetch('./api/v1/database/restore'");
        expect(divergence).toBeGreaterThan(-1);
        expect(post).toBeGreaterThan(divergence);
        expect(attempt.slice(divergence, post)).toContain('databaseWriteConflict = true');
        expect(attempt.slice(divergence, post)).toContain('Nothing was imported');
        // A 409 from the server also pauses saves.
        expect(attempt).toContain('response.status === 409');
    });

    it('reconciles an ambiguous restore outcome instead of assuming it', async () => {
        const app = await readApp();
        const attempt = sliceFunction(app, 'async function attemptServerRestore');
        // Dropped connection and post-commit 5xx both reconcile.
        expect(attempt).toContain('return reconcileAmbiguousServerRestore(payload, expectedUpdatedAt)');
        expect(attempt).toContain('response.status >= 500');
        const reconcile = sliceFunction(app, 'async function reconcileAmbiguousServerRestore');
        expect(reconcile).toContain('serverWorkspaceMatchesRestore(payload, current.payload)');
        expect(reconcile).toContain('did not land');
        expect(reconcile).toContain('databaseWriteConflict = true');
        expect(reconcile).toContain('reconciled: true');
    });

    it('blocks save-over when the browser phase fails after the server restored', async () => {
        const app = await readApp();
        const importData = app.slice(app.indexOf('function importData(file'));
        const failure = importData.slice(
            importData.indexOf('const rollback = restoreStorageSnapshot(localStorage, previousValues)'),
            importData.indexOf("if (workspace === 'demo') switchWorkspace('private');"),
        );
        expect(failure).toContain('serverRestored');
        expect(failure).toContain('databaseWriteConflict = true');
        expect(failure).toContain('automatic saves are paused');
        expect(failure).toContain("markRestorePhase('browser-failed', serverRestoreUpdatedAt)");
    });

    it('adopts server-preserved collections and announces the token before renders and update events', async () => {
        const app = await readApp();
        expect(app).toContain('async function adoptServerPreservedCollections');
        const importData = app.slice(app.indexOf('function importData(file'));
        const adopt = importData.indexOf('await adoptServerPreservedCollections');
        const announce = importData.indexOf("new CustomEvent('pfo:database-updated'");
        const render = importData.indexOf('renderSavedGoals();', announce);
        const cashflowUpdated = importData.indexOf("new Event('pfo:cashflow-updated')");
        expect(adopt).toBeGreaterThan(-1);
        expect(announce).toBeGreaterThan(adopt);
        expect(render).toBeGreaterThan(announce);
        expect(cashflowUpdated).toBeGreaterThan(announce);
    });

    it('pins the restore-from-SQLite token to the previewed snapshot', async () => {
        const app = await readApp();
        expect(app).toContain('expectedDatabaseUpdatedAt: result.updatedAt ?? null');
        expect(app).toContain('attemptServerRestore(serverPayload, options.expectedDatabaseUpdatedAt)');
    });
});

function functionBody(app, signature) {
    const start = app.indexOf(signature);
    expect(start, signature).toBeGreaterThan(-1);
    return app.slice(start, app.indexOf('\n}\n', start));
}

/**
 * Restore atomicity invariants (wave B2): the server commits before
 * the browser mirrors, so every window between those commits must
 * be explicit and recoverable, and no save may overwrite the
 * restored server workspace with pre-restore mirrors.
 */
describe('restore atomicity wiring', () => {
    it('writes the durable restore marker after confirmation and before the server restore', async () => {
        const app = await readApp();
        const importData = app.slice(app.indexOf('function importData'));
        const confirm = importData.indexOf('const replacementConfirmed = await restorePreviewConfirmer.confirm');
        const marker = importData.indexOf("markRestorePhase('prepared')");
        const serverRestore = importData.indexOf('await attemptServerRestore(serverPayload,');
        const mirrorWrite = importData.indexOf('persistJson(localStorage, STORAGE_KEY, validatedRecords)');
        expect(confirm).toBeGreaterThan(-1);
        expect(marker).toBeGreaterThan(confirm);
        expect(serverRestore).toBeGreaterThan(marker);
        expect(mirrorWrite).toBeGreaterThan(serverRestore);
        // A marker that cannot be written aborts before committing.
        expect(importData).toContain('the restore was not started. Nothing was imported');
    });

    it('does not adopt the restored server timestamp inside attemptServerRestore', async () => {
        const app = await readApp();
        const body = functionBody(app, 'async function attemptServerRestore');
        // Adopting it while mirrors still hold the old workspace
        // would let an autosave pass the concurrency check and
        // overwrite the restored server workspace.
        expect(body).not.toContain('databaseLastKnownUpdatedAt =');
        expect(body).not.toContain('databaseWriteConflict = false');
        expect(body).not.toContain('databaseRecoveryRequired = false');
        // A lost response is reconciled against the server; only
        // an exact match proves it landed, and an unconfirmable
        // outcome is unknown, never a refusal or an assumption.
        expect(body).toContain('return reconcileAmbiguousServerRestore(payload, expectedUpdatedAt)');
        expect(functionBody(app, 'async function reconcileAmbiguousServerRestore'))
            .toContain("return { state: 'unknown' }");
    });

    it('keeps the marker and pauses saves on unknown outcome and on browser-phase failure', async () => {
        const app = await readApp();
        const importData = app.slice(app.indexOf('function importData'));
        const unknown = importData.slice(importData.indexOf("serverRestore.state === 'unknown'"));
        expect(unknown).toContain("markRestorePhase('unknown')");
        expect(unknown).toContain('databaseWriteConflict = true');
        expect(unknown).toContain('automatic saves are paused');
        const browserFailed = importData.slice(importData.indexOf("markRestorePhase('browser-failed'"));
        expect(browserFailed).toContain('databaseWriteConflict = true');
        expect(browserFailed).toContain('databaseRecoveryRequired = true');
        // Rollback is verified multi-pass, not assumed.
        expect(importData).toContain('restoreStorageSnapshot(localStorage, previousValues)');
        expect(importData).toContain("markRestorePhase('rollback-incomplete'");
    });

    it('clears the marker and adopts the timestamp only after mirrors land, before announcing', async () => {
        const app = await readApp();
        const importData = app.slice(app.indexOf('function importData'));
        const mirrorsLanded = importData.indexOf('restoreBrowserCommitted = true');
        const adopt = importData.indexOf('databaseLastKnownUpdatedAt = serverRestoreUpdatedAt', mirrorsLanded);
        const clear = importData.indexOf('clearRestorePhase()', mirrorsLanded);
        const announce = importData.indexOf("new CustomEvent('pfo:database-updated'");
        expect(mirrorsLanded).toBeGreaterThan(-1);
        expect(adopt).toBeGreaterThan(mirrorsLanded);
        expect(clear).toBeGreaterThan(mirrorsLanded);
        expect(announce).toBeGreaterThan(clear);
    });

    it('pauses automatic and manual saves while a restore is outstanding', async () => {
        const app = await readApp();
        expect(functionBody(app, 'function scheduleDatabaseAutoSave')).toContain('restoreBlocksDatabaseSave()');
        const save = functionBody(app, 'async function saveWorkspaceToDatabase');
        expect(save).toContain('restoreBlocksDatabaseSave()');
        // A payload assembled across a restore is refused, not saved.
        expect(save).toContain('restoreGeneration !== generationAtStart');
        // Refreshing status with a marker present blocks saves and
        // does not hydrate mirrors from the diverged server.
        const refresh = functionBody(app, 'async function refreshDatabaseStatus');
        expect(refresh).toContain('readRestoreMarker(localStorage)');
        expect(refresh).toContain('if (!restoreMarker) await hydrateLedgerCollectionsFromDatabase()');
    });

    it('clears the marker for a save-over only after explicit operator confirmation', async () => {
        const app = await readApp();
        const handler = app.slice(app.indexOf("$('#database-save-button').addEventListener"));
        const confirm = handler.indexOf('await confirmDestructive(');
        const clear = handler.indexOf('clearRestorePhase()');
        const enqueue = handler.indexOf('enqueueDatabaseSave()');
        expect(confirm).toBeGreaterThan(-1);
        expect(clear).toBeGreaterThan(confirm);
        expect(enqueue).toBeGreaterThan(clear);
        expect(handler).toContain('did not finish in this browser');
    });

    it('refuses interleaved restores and CSV imports during an outstanding restore', async () => {
        const app = await readApp();
        expect(functionBody(app, 'function importData')).toContain('restoreImportInProgress');
        expect(functionBody(app, 'function importCsvData')).toContain('restoreBlocksDatabaseSave()');
        expect(functionBody(app, 'async function restoreWorkspaceFromDatabase')).toContain('restoreImportInProgress');
    });

    it('keeps the durable marker on divergence refusal and until preserved-collection adoption verifies', async () => {
        const app = await readApp();
        const importData = app.slice(app.indexOf('function importData'));
        // A divergence refusal keeps the marker: the in-memory
        // conflict flag alone would not survive a reload.
        const divergenceCatch = importData.slice(
            importData.indexOf('!restoreServerCommitted && !restoreBrowserCommitted && databaseWriteConflict'));
        expect(divergenceCatch).toContain("markRestorePhase('unknown')");
        expect(divergenceCatch).toContain('databaseRecoveryRequired = true');
        // Marker clears only after adoption verification, and a
        // failed adoption re-marks unknown with saves paused.
        const adopt = importData.indexOf('await adoptServerPreservedCollections');
        const clearAfterAdopt = importData.indexOf('if (!adoptionFailed)', adopt);
        const announce = importData.indexOf("new CustomEvent('pfo:database-updated'", adopt);
        expect(adopt).toBeGreaterThan(-1);
        expect(clearAfterAdopt).toBeGreaterThan(adopt);
        expect(announce).toBeGreaterThan(clearAfterAdopt);
        expect(importData.slice(adopt, clearAfterAdopt)).toContain("markRestorePhase('unknown', serverRestoreUpdatedAt)");
        // An unconfirmable reconcile outcome is unknown, never a
        // claim that nothing was imported.
        const reconcile = functionBody(app, 'async function reconcileAmbiguousServerRestore');
        expect(reconcile).toContain("return { state: 'unknown' }");
        expect(reconcile).not.toContain('databaseLastKnownUpdatedAt =');
    });
});

describe('restore preview dialog + last-drill record (Wave J3)', () => {
    it('confirms the restore preview in-page, never via window.confirm', async () => {
        const app = await readApp();
        const importData = app.slice(app.indexOf('function importData'));
        expect(importData).toContain('await restorePreviewConfirmer.confirm(previewLines.join');
        expect(importData).not.toContain('window.confirm(previewLines');
        // Divergence/provenance warnings still feed the same preview.
        expect(importData).toContain('compareBackupWithCurrent(backup, readPrivateRecords({ syncBaseline: false }))');
        expect(importData).toContain('assessBackupProvenance(backup)');
        expect(importData).toContain('preview.includesRestoreDrillRecord');
    });

    it('records the last successful restore only after the restore lands', async () => {
        const app = await readApp();
        const importData = app.slice(app.indexOf('function importData'));
        const mirrorsLanded = importData.indexOf('restoreBrowserCommitted = true');
        const record = importData.indexOf('recordSuccessfulRestoreDrill(backup, options)');
        const announce = importData.indexOf("new CustomEvent('pfo:database-updated'");
        expect(mirrorsLanded).toBeGreaterThan(-1);
        expect(record).toBeGreaterThan(mirrorsLanded);
        expect(announce).toBeGreaterThan(record);
        // The drill record rides every optional-collection path:
        // export/save read, restore persist, server payload, adoption,
        // pre-validation and the rollback snapshot.
        expect(app).toContain('collections.restoreDrillRecord = parseRestoreDrillRecord(');
        expect(app).toContain('backup.includesRestoreDrillRecord');
        expect(app).toContain("restoreDrillRecord: 'includesRestoreDrillRecord'");
        expect(app).toContain('serializeRestoreDrillRecord(backup.restoreDrillRecord)');
        expect(app).toContain('RESTORE_DRILL_RECORD_STORAGE_NAMESPACE');
    });
});
