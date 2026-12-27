/**
 * Last successful restore record (Wave J3): durable proof that a
 * workspace restore actually landed in this dashboard, so the
 * backup/restore UI can show when a restore was last proven instead
 * of leaving the operator to remember. It is written only after a
 * restore commits (browser mirrors replaced; server too when the
 * server restore ran) — never on preview, cancel, or failure, and
 * never fabricated: absent storage reads as "not recorded" and
 * corrupt storage reads as "unknown", both fail-closed.
 *
 * The record rides the schema-v16 workspace payload as the optional
 * `restoreDrillRecord` collection (absent in older backups, which
 * preserve the existing record; present is strict-validated), so it
 * survives export/import and SQLite save/restore round-trips. It
 * carries no financial data and no file name: outcome, timestamp,
 * source kind, backup schema version and restored record count.
 */
import { isCanonicalTimestamp } from './canonical-timestamp.js';

export const RESTORE_DRILL_RECORD_STORAGE_NAMESPACE = 'pfo-os.restore-drill-record.v1';
export const RESTORE_DRILL_RECORD_VERSION = 1;
export const RESTORE_DRILL_SOURCES = ['workspace-backup', 'sqlite'];

const RECORD_KEYS = [
    'schemaVersion', 'outcome', 'restoredAt', 'source',
    'backupSchemaVersion', 'recordCount',
];

function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Strict-validate a restore-drill record. Unknown or missing fields,
 * a non-success outcome, a non-canonical timestamp, or an unknown
 * source are refused rather than repaired: a record that cannot be
 * trusted must read as unknown, never as a proven restore.
 */
export function parseRestoreDrillRecord(value) {
    let parsed = value;
    if (typeof value === 'string') {
        try {
            parsed = JSON.parse(value);
        } catch (error) {
            throw new RangeError('Restore drill record is not valid JSON.', { cause: error });
        }
    }
    if (!isRecord(parsed)) {
        throw new RangeError('Restore drill record must be an object.');
    }
    for (const key of Object.keys(parsed)) {
        if (!RECORD_KEYS.includes(key)) {
            throw new RangeError(
                `Restore drill record has unknown field '${key}'; unknown fields are rejected rather than ignored.`);
        }
    }
    for (const key of RECORD_KEYS) {
        if (!(key in parsed)) {
            throw new RangeError(
                `Restore drill record is missing '${key}'; a partial record is never completed by guessing.`);
        }
    }
    if (parsed.schemaVersion !== RESTORE_DRILL_RECORD_VERSION) {
        throw new RangeError('Restore drill record schemaVersion must be 1.');
    }
    if (parsed.outcome !== 'success') {
        throw new RangeError('Restore drill record outcome must be \'success\'; only a landed restore is recorded.');
    }
    if (!isCanonicalTimestamp(parsed.restoredAt)) {
        throw new RangeError('Restore drill record restoredAt must be a canonical ISO timestamp.');
    }
    if (!RESTORE_DRILL_SOURCES.includes(parsed.source)) {
        throw new RangeError('Restore drill record source must be \'workspace-backup\' or \'sqlite\'.');
    }
    if (!Number.isInteger(parsed.backupSchemaVersion)
        || parsed.backupSchemaVersion < 1 || parsed.backupSchemaVersion > 16) {
        throw new RangeError('Restore drill record backupSchemaVersion must be an integer from 1 to 16.');
    }
    if (!Number.isInteger(parsed.recordCount) || parsed.recordCount < 0) {
        throw new RangeError('Restore drill record recordCount must be a non-negative integer.');
    }
    return {
        schemaVersion: RESTORE_DRILL_RECORD_VERSION,
        outcome: 'success',
        restoredAt: parsed.restoredAt,
        source: parsed.source,
        backupSchemaVersion: parsed.backupSchemaVersion,
        recordCount: parsed.recordCount,
    };
}

export function serializeRestoreDrillRecord(record) {
    return JSON.stringify(parseRestoreDrillRecord(record));
}

/** Build the record for a restore that has just landed. */
export function createRestoreDrillRecord({ restoredAt, source, backupSchemaVersion, recordCount }) {
    return parseRestoreDrillRecord({
        schemaVersion: RESTORE_DRILL_RECORD_VERSION,
        outcome: 'success',
        restoredAt: restoredAt instanceof Date ? restoredAt.toISOString() : restoredAt,
        source,
        backupSchemaVersion,
        recordCount,
    });
}

/**
 * Read the stored record without ever guessing: `absent` when
 * nothing was recorded, `corrupt` when something is stored but
 * cannot be validated (left untouched), `recorded` with the
 * validated record otherwise.
 */
export function readRestoreDrillRecord(storage) {
    let raw;
    try {
        raw = storage.getItem(RESTORE_DRILL_RECORD_STORAGE_NAMESPACE);
    } catch {
        return { state: 'corrupt', record: null };
    }
    if (raw === null) return { state: 'absent', record: null };
    try {
        return { state: 'recorded', record: parseRestoreDrillRecord(raw) };
    } catch {
        return { state: 'corrupt', record: null };
    }
}

/**
 * Operator-facing line for the backup/restore UI. A future-dated
 * record (clock skew or a tampered file) is reported unknown rather
 * than trusted, matching the backup-provenance rule.
 */
export function describeRestoreDrillRecord(state, now = new Date()) {
    if (!state || state.state === 'absent') {
        return 'Last successful restore: not recorded in this workspace yet. '
            + 'A restore that lands here will be recorded; until then, treat restore readiness as unproven.';
    }
    if (state.state !== 'recorded' || !state.record) {
        return 'Last successful restore: unknown — the stored restore record could not be validated '
            + 'and was left untouched. Do not assume a restore has been proven; import a valid backup to recover.';
    }
    const { record } = state;
    if (Date.parse(record.restoredAt) > now.getTime()) {
        return 'Last successful restore: unknown — the stored restore record is dated in the future ('
            + record.restoredAt + '), so it cannot be trusted. Check the device clock.';
    }
    const sourceLabel = record.source === 'sqlite'
        ? 'from the local SQLite database' : 'from a workspace backup file';
    return 'Last successful restore: ' + record.restoredAt.slice(0, 10)
        + ' (' + record.restoredAt.slice(11, 16) + ' UTC) ' + sourceLabel
        + ' — schema v' + record.backupSchemaVersion + ', ' + record.recordCount
        + ' financial record' + (record.recordCount === 1 ? '' : 's') + ' restored.';
}
