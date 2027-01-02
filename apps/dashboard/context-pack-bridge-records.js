/**
 * WP30-15C prep — dashboard mirror of the context-pack bridge
 * records validator, for the portable backup path only.
 *
 * The canonical validator is `validateContextPackBridgeRecords` in
 * `packages/reports/src/ContextPackBridge.ts`, consumed by the
 * consent workspace through the generated reports runtime. The
 * backup module (`backup.js`) is also imported by the server
 * workspace database and by ops backup-verification tooling, which
 * must keep working when the generated runtime has not been
 * prepared (serve warns and 404s runtime modules instead of
 * failing to start; backup verification must not depend on a
 * browser bundle). It therefore cannot statically import the
 * generated runtime, so — following the established dashboard
 * mirror pattern (`account-linking.js`, `family-registry.js`) —
 * this file mirrors the records validation rules in plain JS.
 * Keep it in lock-step with the canonical validator:
 * `context-pack-bridge-records.test.js` cross-checks the mirror
 * against the canonical runtime on generated records and on
 * tampered variants, so drift fails tests instead of silently
 * accepting or refusing a backup.
 *
 * Scope is exactly the backup collection: share log (append-only,
 * hash-chained, tier L1 only) + import inbox. The export
 * enablement flag is deliberately not part of this collection and
 * is never carried by a backup — a backup file is not owner
 * approval, so restoring one can never enable export.
 */

export const CONTEXT_PACK_BRIDGE_RECORDS_SCHEMA_VERSION = 'context-pack-bridge-records-v1';

const SHARE_LOG_SCHEMA_VERSION = 'context-pack-share-log-v1';
const IMPORT_ORIGIN = 'owner-attested via chat import';
const MAX_SHARE_LOG_ENTRIES = 1000;
const MAX_INBOX_RECORDS = 500;
const TEMPLATE_IDS = ['monthly-review', 'thesis-critique'];
const IMPORT_ITEM_KINDS = ['note', 'task', 'scenario-draft', 'decision-entry'];

// SHA-256 (browser-safe; same auditable implementation as the
// canonical package, cross-checked against it in tests).
const SHA256_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function rotr(value, bits) {
    return (value >>> bits) | (value << (32 - bits));
}

function sha256Hex(text) {
    const bytes = new TextEncoder().encode(text);
    const bitLength = bytes.length * 8;
    const paddedLength = Math.ceil((bytes.length + 9) / 64) * 64;
    const padded = new Uint8Array(paddedLength);
    padded.set(bytes);
    padded[bytes.length] = 0x80;
    const view = new DataView(padded.buffer);
    view.setUint32(paddedLength - 4, bitLength >>> 0);
    view.setUint32(paddedLength - 8, Math.floor(bitLength / 0x100000000));

    const hash = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
        0x5be0cd19,
    ];
    const w = new Uint32Array(64);
    for (let chunk = 0; chunk < paddedLength; chunk += 64) {
        for (let i = 0; i < 16; i += 1) {
            w[i] = view.getUint32(chunk + i * 4);
        }
        for (let i = 16; i < 64; i += 1) {
            const s0 =
                rotr(w[i - 15] ?? 0, 7) ^ rotr(w[i - 15] ?? 0, 18) ^ ((w[i - 15] ?? 0) >>> 3);
            const s1 = rotr(w[i - 2] ?? 0, 17) ^ rotr(w[i - 2] ?? 0, 19) ^ ((w[i - 2] ?? 0) >>> 10);
            w[i] = ((w[i - 16] ?? 0) + s0 + (w[i - 7] ?? 0) + s1) >>> 0;
        }
        let [a, b, c, d, e, f, g, h] = hash;
        for (let i = 0; i < 64; i += 1) {
            const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
            const ch = (e & f) ^ (~e & g);
            const temp1 = (h + s1 + ch + (SHA256_K[i] ?? 0) + (w[i] ?? 0)) >>> 0;
            const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
            const maj = (a & b) ^ (a & c) ^ (b & c);
            const temp2 = (s0 + maj) >>> 0;
            h = g;
            g = f;
            f = e;
            e = (d + temp1) >>> 0;
            d = c;
            c = b;
            b = a;
            a = (temp1 + temp2) >>> 0;
        }
        hash[0] = ((hash[0] ?? 0) + a) >>> 0;
        hash[1] = ((hash[1] ?? 0) + b) >>> 0;
        hash[2] = ((hash[2] ?? 0) + c) >>> 0;
        hash[3] = ((hash[3] ?? 0) + d) >>> 0;
        hash[4] = ((hash[4] ?? 0) + e) >>> 0;
        hash[5] = ((hash[5] ?? 0) + f) >>> 0;
        hash[6] = ((hash[6] ?? 0) + g) >>> 0;
        hash[7] = ((hash[7] ?? 0) + h) >>> 0;
    }
    return hash.map((word) => word.toString(16).padStart(8, '0')).join('');
}

/** Canonical JSON: sorted keys, no whitespace (mirrors the package). */
function canonicalJson(value) {
    if (value === null || typeof value !== 'object') {
        return typeof value === 'undefined' ? 'null' : JSON.stringify(value);
    }
    if (Array.isArray(value)) {
        return `[${value.map((entry) => canonicalJson(entry)).join(',')}]`;
    }
    const keys = Object.keys(value).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
}

function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function rejectUnknownKeys(record, allowed, label) {
    for (const key of Object.keys(record)) {
        if (!allowed.includes(key)) {
            throw new RangeError(
                `${label} has unknown field "${key}"; unknown fields are refused, never dropped.`,
            );
        }
    }
}

function requireText(value, label, maxLength) {
    if (typeof value !== 'string' || value.trim() === '' || value.trim().length > maxLength) {
        throw new RangeError(
            `${label} must be a non-empty string of at most ${String(maxLength)} characters.`,
        );
    }
    return value.trim();
}

function requireTimestamp(value, label) {
    if (
        typeof value !== 'string' ||
        !Number.isFinite(Date.parse(value)) ||
        new Date(value).toISOString() !== value
    ) {
        throw new RangeError(`${label} must be a canonical ISO-8601 timestamp.`);
    }
    return value;
}

function requireHash(value, label) {
    if (typeof value !== 'string' || !/^[0-9a-f]{64}$/u.test(value)) {
        throw new RangeError(`${label} must be a SHA-256 hex digest.`);
    }
    return value;
}

// Mirror of the canonical never-leaves patterns. A restored share
// log whose purpose/destination carries an identifier is refused,
// exactly as the canonical validator refuses it.
const NEVER_LEAVES_PATTERNS = [
    { name: 'PAN-like identifier', pattern: /\b[A-Z]{5}[0-9]{4}[A-Z]\b/u },
    { name: 'Aadhaar-like identifier', pattern: /\b[0-9]{4}[\s-][0-9]{4}[\s-][0-9]{4}\b/u },
    { name: 'long digit run (account/card-like)', pattern: /[0-9]{9,}/u },
    { name: 'email address', pattern: /[^\s@]+@[^\s@]+\.[^\s@]+/u },
    { name: 'IFSC-like code', pattern: /\b[A-Z]{4}0[A-Z0-9]{6}\b/u },
    {
        name: 'credential keyword',
        pattern: /\b(password|passwd|otp|pin|cvv|secret|api[- ]?key)\b/iu,
    },
];

function assertNeverLeaves(text, label) {
    const findings = NEVER_LEAVES_PATTERNS.filter(({ pattern }) => pattern.test(text)).map(
        ({ name }) => name,
    );
    if (findings.length > 0) {
        throw new RangeError(
            `${label} failed the never-leaves scan (${findings.join(', ')}); ` +
                'identifiers and exact figures must not leave at tier L1.',
        );
    }
}

function validateShareLog(value) {
    if (!Array.isArray(value) || value.length > MAX_SHARE_LOG_ENTRIES) {
        throw new RangeError('Context pack share log must be an array within its cap.');
    }
    const entries = [];
    let previousEntryHash = null;
    value.forEach((raw, index) => {
        if (!isRecord(raw)) {
            throw new RangeError(`Share log entry ${String(index)} must be an object.`);
        }
        rejectUnknownKeys(
            raw,
            [
                'schemaVersion',
                'sequence',
                'exportedAt',
                'tier',
                'templateId',
                'purpose',
                'packHash',
                'redactionReportHash',
                'destinationLabel',
                'destinationAttestation',
                'previousEntryHash',
                'entryHash',
            ],
            `Share log entry ${String(index)}`,
        );
        if (raw.schemaVersion !== SHARE_LOG_SCHEMA_VERSION) {
            throw new RangeError('Share log entry schema version is not recognised.');
        }
        if (raw.tier !== 'L1') {
            throw new RangeError('Share log entry tier must be L1.');
        }
        if (!TEMPLATE_IDS.includes(raw.templateId)) {
            throw new RangeError(
                'Context pack templateId must be "monthly-review" or "thesis-critique"; ' +
                    'unknown templates are refused.',
            );
        }
        if (raw.sequence !== index + 1) {
            throw new RangeError('Share log sequence is not contiguous; the log may be tampered.');
        }
        if (raw.previousEntryHash !== previousEntryHash) {
            throw new RangeError('Share log hash chain is broken; the log may be tampered.');
        }
        if (raw.destinationAttestation !== 'owner-attested — PFO cannot verify destination') {
            throw new RangeError('Share log destination attestation was altered.');
        }
        const entryWithoutHash = {
            schemaVersion: SHARE_LOG_SCHEMA_VERSION,
            sequence: index + 1,
            exportedAt: requireTimestamp(raw.exportedAt, 'Share log exportedAt'),
            tier: 'L1',
            templateId: raw.templateId,
            purpose: requireText(raw.purpose, 'Share log purpose', 80),
            packHash: requireHash(raw.packHash, 'Share log packHash'),
            redactionReportHash: requireHash(
                raw.redactionReportHash,
                'Share log redactionReportHash',
            ),
            destinationLabel: requireText(raw.destinationLabel, 'Share log destination', 80),
            destinationAttestation: 'owner-attested — PFO cannot verify destination',
            previousEntryHash,
        };
        assertNeverLeaves(entryWithoutHash.purpose, 'Share log purpose');
        assertNeverLeaves(entryWithoutHash.destinationLabel, 'Share log destination');
        const entryHash = requireHash(raw.entryHash, 'Share log entryHash');
        if (sha256Hex(canonicalJson(entryWithoutHash)) !== entryHash) {
            throw new RangeError('Share log entry hash does not match; the log may be tampered.');
        }
        entries.push({ ...entryWithoutHash, entryHash });
        previousEntryHash = entryHash;
    });
    return entries;
}

function validateInboxRecord(raw, index) {
    if (!isRecord(raw)) {
        throw new RangeError(`Inbox record ${String(index)} must be an object.`);
    }
    rejectUnknownKeys(
        raw,
        ['id', 'status', 'packHash', 'item', 'reasons', 'origin', 'recordedAt', 'decidedAt'],
        `Inbox record ${String(index)}`,
    );
    const status = raw.status;
    if (!['review', 'quarantined', 'accepted', 'rejected'].includes(status)) {
        throw new RangeError(`Inbox record ${String(index)} status is not recognised.`);
    }
    if (raw.origin !== IMPORT_ORIGIN) {
        throw new RangeError(
            'Inbox record origin must be "owner-attested via chat import"; imported items are never verified.',
        );
    }
    if (!Array.isArray(raw.reasons) || raw.reasons.some((entry) => typeof entry !== 'string')) {
        throw new RangeError(`Inbox record ${String(index)} reasons must be strings.`);
    }
    let item = null;
    if (raw.item !== null) {
        if (!isRecord(raw.item)) {
            throw new RangeError(`Inbox record ${String(index)} item must be an object or null.`);
        }
        rejectUnknownKeys(
            raw.item,
            ['kind', 'title', 'body', 'citedFields'],
            `Inbox record ${String(index)} item`,
        );
        if (!IMPORT_ITEM_KINDS.includes(raw.item.kind)) {
            throw new RangeError(`Inbox record ${String(index)} item kind is not representable.`);
        }
        if (
            !Array.isArray(raw.item.citedFields) ||
            raw.item.citedFields.some((entry) => typeof entry !== 'string')
        ) {
            throw new RangeError(`Inbox record ${String(index)} citedFields must be strings.`);
        }
        item = {
            kind: raw.item.kind,
            title: requireText(raw.item.title, 'Inbox item title', 120),
            body: requireText(raw.item.body, 'Inbox item body', 2000),
            citedFields: [...raw.item.citedFields],
        };
    }
    if (status === 'quarantined' && item !== null) {
        throw new RangeError('A quarantined inbox record must not carry an accept-ready item.');
    }
    if ((status === 'review' || status === 'accepted') && item === null) {
        throw new RangeError('A review/accepted inbox record must carry its item.');
    }
    const decidedAt =
        raw.decidedAt === null ? null : requireTimestamp(raw.decidedAt, 'Inbox decidedAt');
    if ((status === 'accepted' || status === 'rejected') !== (decidedAt !== null)) {
        throw new RangeError('Inbox decision state and decidedAt disagree.');
    }
    return {
        id: requireText(raw.id, 'Inbox record id', 64),
        status,
        packHash: requireHash(raw.packHash, 'Inbox packHash'),
        item,
        reasons: [...raw.reasons],
        origin: IMPORT_ORIGIN,
        recordedAt: requireTimestamp(raw.recordedAt, 'Inbox recordedAt'),
        decidedAt,
    };
}

/**
 * Validate the `contextPackBridgeRecords` optional backup
 * collection. Present-but-invalid (including a tampered share log
 * or a relabelled inbox origin) is refused whole; absence is the
 * caller's preserve-existing case and never reaches here.
 */
export function validateContextPackBridgeRecordsForBackup(value) {
    if (!isRecord(value)) {
        throw new RangeError('Context pack bridge records must be an object.');
    }
    rejectUnknownKeys(value, ['schemaVersion', 'shareLog', 'inbox'], 'Bridge records');
    if (value.schemaVersion !== CONTEXT_PACK_BRIDGE_RECORDS_SCHEMA_VERSION) {
        throw new RangeError('Context pack bridge records schema version is not recognised.');
    }
    const shareLog = validateShareLog(value.shareLog);
    if (!Array.isArray(value.inbox) || value.inbox.length > MAX_INBOX_RECORDS) {
        throw new RangeError('Context pack inbox must be an array within its cap.');
    }
    const inbox = value.inbox.map((entry, index) => validateInboxRecord(entry, index));
    const ids = new Set();
    for (const record of inbox) {
        if (ids.has(record.id)) {
            throw new RangeError(`Inbox record id "${record.id}" is duplicated.`);
        }
        ids.add(record.id);
    }
    return {
        schemaVersion: CONTEXT_PACK_BRIDGE_RECORDS_SCHEMA_VERSION,
        shareLog,
        inbox,
    };
}
