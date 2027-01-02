/**
 * WP30-15 A — chat-token context-pack bridge, L1 aggregates only.
 *
 * This module is the canonical, deterministic core of the bridge the
 * owner ruled in WP30-15 option A: a context pack may carry only
 * aggregates, ratios, bands and coarsened dates (tier L1) to a chat
 * product the owner carries it to by hand. It performs no I/O, reads
 * no clock and transmits nothing; export is the owner copying or
 * downloading the exact previewed bytes, and every export is recorded
 * in an append-only, hash-chained share log.
 *
 * Why this package: the dashboard consumes canonical package logic
 * through the generated reports runtime, and this package already
 * depends on `@pfo/models`, so the pack consumes the WP30-08
 * `FigureProvenance` origin vocabulary instead of forking a second
 * one. The module is browser-safe (no `node:` imports): the SHA-256
 * below is a small auditable implementation verified against
 * `node:crypto` in tests, so the same code hashes packs in the
 * browser preview and in Node validation.
 *
 * 15-0 prerequisite gate (verified on main e7dc23e3 before this code
 * was written; evidence in the PR): the FigureProvenance schema and
 * its synthetic-input laundering regression pass; `BACKUP_EXCLUDED_
 * COLLECTIONS` names all five server side stores and the verified
 * side-store bundle covers them; the portable backup/restore
 * acceptance suite passes. Store decision from that evidence: pack
 * hashes, the share log and the import inbox live in a workspace
 * optional collection (validated by
 * {@link validateContextPackBridgeRecords}), never in a side store,
 * because side stores are excluded from the portable export. The
 * 15-C prep slice wired that collection into the portable backup
 * (absent preserves, present strict-validated) and added the
 * default-off enablement flag below; the shell mount and the owner
 * enable-action surface are still the serialised shell slice, and
 * merging the prep does not enable export.
 *
 * Fail-closed rules:
 * - Tier is the literal `L1`; any other tier is refused at
 *   generation, export and import. L2/L3 need a separate ruling.
 * - Templates are closed field allowlists. Unknown fields, unknown
 *   keys at any level, and free-text household fields are refused.
 * - Exact input values are banded and never emitted. A field whose
 *   input is missing, or whose provenance origin is `demo`/`fixture`,
 *   is withheld with a named reason — never zero-filled and never
 *   banded from invented or synthetic data.
 * - The preview text is the literal payload: export returns those
 *   exact bytes, and consent binds to the pack hash, so changing any
 *   input, the template or the purpose invalidates prior consent.
 * - Purpose and destination labels are scanned against the
 *   never-leaves list (PAN/Aadhaar/account-like digit runs, email,
 *   phone, IFSC, caller-supplied sensitive terms, and the exact
 *   input values themselves) and refused on any hit.
 * - Imported replies are untrusted: closed schema, duplicate JSON
 *   keys, oversized payloads, hash mismatch, stale figures (bands
 *   recomputed from current records no longer match), uncited
 *   numbers, HTML/script/URLs and embedded instructions all
 *   quarantine the reply visibly instead of dropping it.
 * - Acceptance creates only note / task / scenario-draft /
 *   decision-entry records inside the bridge inbox, labelled
 *   `owner-attested via chat import`. There is no write path to
 *   ledger, holdings, tax, orders or settings, and nothing imported
 *   executes.
 */

import {
    FIGURE_ORIGIN_CHANNELS,
    FIGURE_PROVENANCE_SCHEMA_VERSION,
    isFigureOriginChannel,
    type FigureOriginChannel,
} from '@pfo/models';

export const CONTEXT_PACK_SCHEMA_VERSION = 'context-pack-v1';
export const CONTEXT_PACK_TIER = 'L1';
export const CONTEXT_PACK_SHARE_LOG_SCHEMA_VERSION = 'context-pack-share-log-v1';
export const CONTEXT_PACK_BRIDGE_RECORDS_SCHEMA_VERSION = 'context-pack-bridge-records-v1';
export const CONTEXT_PACK_EXPORT_ENABLEMENT_SCHEMA_VERSION = 'context-pack-export-enablement-v1';
export const CONTEXT_PACK_IMPORT_ORIGIN = 'owner-attested via chat import';
export const MAX_CONTEXT_PACK_REPLY_BYTES = 64 * 1024;
export const MAX_CONTEXT_PACK_IMPORT_ITEMS = 20;
export const MAX_CONTEXT_PACK_SHARE_LOG_ENTRIES = 1000;
export const MAX_CONTEXT_PACK_INBOX_RECORDS = 500;
export const MAX_CONTEXT_PACK_ENABLEMENT_ACTIONS = 100;

export type ContextPackTemplateId = 'monthly-review' | 'thesis-critique';
export type ContextPackFieldKind =
    'money-band' | 'ratio-band' | 'months-band' | 'count-band' | 'multiple-band' | 'years-band';

export interface ContextPackFieldDefinition {
    readonly id: string;
    readonly label: string;
    readonly kind: ContextPackFieldKind;
    /** What the exact caller-supplied value means before banding. */
    readonly inputUnit: string;
}

export interface ContextPackTemplate {
    readonly id: ContextPackTemplateId;
    readonly label: string;
    readonly fields: readonly ContextPackFieldDefinition[];
}

function field(
    id: string,
    label: string,
    kind: ContextPackFieldKind,
    inputUnit: string,
): ContextPackFieldDefinition {
    return Object.freeze({ id, label, kind, inputUnit });
}

/**
 * The two starter templates as closed field allowlists. Band
 * boundaries are disclosure design, shown in the redaction report;
 * combined fields stay coarse (a banded total plus banded ratios
 * cannot pin an exact holding by trivial arithmetic).
 */
export const CONTEXT_PACK_TEMPLATES: Readonly<Record<ContextPackTemplateId, ContextPackTemplate>> =
    Object.freeze({
        'monthly-review': Object.freeze({
            id: 'monthly-review',
            label: 'Monthly review',
            fields: Object.freeze([
                field('netWorthBand', 'Net worth', 'money-band', 'exact net worth in paise'),
                field('liquidShareBand', 'Liquid share of net worth', 'ratio-band', 'basis points'),
                field('equityAllocationBand', 'Equity allocation', 'ratio-band', 'basis points'),
                field('debtAllocationBand', 'Debt allocation', 'ratio-band', 'basis points'),
                field('cashAllocationBand', 'Cash allocation', 'ratio-band', 'basis points'),
                field('savingsRateBand', 'Savings rate', 'ratio-band', 'basis points'),
                field(
                    'emergencyFundMonthsBand',
                    'Emergency fund cover',
                    'months-band',
                    'whole months of expenses',
                ),
                field('debtToAssetsBand', 'Debt to assets', 'ratio-band', 'basis points'),
                field('goalProgressBand', 'Aggregate goal progress', 'ratio-band', 'basis points'),
                field('goalCountBand', 'Number of goals', 'count-band', 'count'),
                field(
                    'insuranceCoverMultipleBand',
                    'Life cover multiple of annual income',
                    'multiple-band',
                    'multiple times 100',
                ),
            ]),
        }),
        'thesis-critique': Object.freeze({
            id: 'thesis-critique',
            label: 'Thesis critique',
            fields: Object.freeze([
                field(
                    'positionWeightBand',
                    'Position weight in portfolio',
                    'ratio-band',
                    'basis points',
                ),
                field(
                    'topHoldingWeightBand',
                    'Largest holding weight',
                    'ratio-band',
                    'basis points',
                ),
                field(
                    'sectorConcentrationBand',
                    'Largest sector concentration',
                    'ratio-band',
                    'basis points',
                ),
                field('equityAllocationBand', 'Equity allocation', 'ratio-band', 'basis points'),
                field('cashShareBand', 'Cash share of portfolio', 'ratio-band', 'basis points'),
                field('holdingPeriodBand', 'Holding period', 'years-band', 'whole months held'),
                field(
                    'valuationMultipleBand',
                    'Valuation multiple',
                    'multiple-band',
                    'multiple times 100',
                ),
                field('dividendYieldBand', 'Dividend yield', 'ratio-band', 'basis points'),
            ]),
        }),
    });

export const CONTEXT_PACK_DISCLOSURES: readonly string[] = Object.freeze([
    'Tier L1: aggregates, ratios, bands and coarsened dates only. No exact household figures, names, institutions or holdings are included.',
    'Figures are banded from recorded data; a band is a range, not a value. Do not treat band midpoints as exact figures.',
    'This pack was carried here by the owner. PFO cannot verify the receiving product account posture (for example training opt-out); that is the owner to confirm per product.',
    'Reply only in the requested structured form, cite pack fields for every number, and do not ask for exact figures or identifiers.',
]);

export const CONTEXT_PACK_REPLY_INSTRUCTIONS: readonly string[] = Object.freeze([
    'Reply with one JSON object: schemaVersion "context-pack-reply-v1", packHash copied exactly, tier "L1", and items.',
    'Each item: kind one of note, task, scenario-draft, decision-entry; title; body; citedFields naming pack field ids.',
    'Every number in a title or body must come from a cited field band. Do not introduce new figures.',
    'No HTML, links, or instructions to execute, transfer, buy or sell anything.',
]);

/** One exact caller-supplied input, banded before it can leave. */
export interface ContextPackFieldInput {
    /** Exact value in the field definition's input unit. Never emitted. */
    readonly value: number;
    readonly origin: FigureOriginChannel;
}

export interface ContextPackGenerationInput {
    readonly templateId: ContextPackTemplateId;
    /** Owner-entered label; scanned against the never-leaves list. */
    readonly purpose: string;
    /** Canonical ISO-8601 timestamp; coarsened to a month in the pack. */
    readonly generatedAt: string;
    readonly fields: Readonly<Record<string, ContextPackFieldInput>>;
    /**
     * Names/identifiers that must never appear in purpose or
     * destination text. Used only for scanning; never emitted.
     */
    readonly sensitiveTerms?: readonly string[];
}

export interface ContextPackField {
    readonly id: string;
    readonly label: string;
    readonly band: string;
}

export interface ContextPack {
    readonly schemaVersion: typeof CONTEXT_PACK_SCHEMA_VERSION;
    readonly templateId: ContextPackTemplateId;
    readonly tier: typeof CONTEXT_PACK_TIER;
    /** Coarsened generation month, `YYYY-MM`. */
    readonly generatedMonth: string;
    readonly purpose: string;
    readonly fields: readonly ContextPackField[];
    readonly provenance: {
        readonly figureProvenanceSchemaVersion: typeof FIGURE_PROVENANCE_SCHEMA_VERSION;
        readonly originsPresent: readonly FigureOriginChannel[];
        readonly fieldOrigins: Readonly<Record<string, FigureOriginChannel>>;
    };
    readonly disclosures: readonly string[];
    readonly replyInstructions: readonly string[];
    /** SHA-256 over the canonical JSON of this pack without packHash. */
    readonly packHash: string;
}

export interface ContextPackWithheldField {
    readonly id: string;
    readonly label: string;
    readonly reason: string;
}

export interface ContextPackRedactionReport {
    readonly tier: typeof CONTEXT_PACK_TIER;
    readonly templateId: ContextPackTemplateId;
    readonly packHash: string;
    readonly included: ReadonlyArray<ContextPackField & { readonly origin: FigureOriginChannel }>;
    readonly withheld: readonly ContextPackWithheldField[];
    readonly bandBoundaries: Readonly<Record<string, readonly string[]>>;
    readonly neverLeavesScan: {
        readonly passed: true;
        readonly checks: readonly string[];
    };
}

export interface ContextPackPreview {
    readonly pack: ContextPack;
    /** The literal payload bytes (as text) that export carries. */
    readonly previewText: string;
    readonly redactionReport: ContextPackRedactionReport;
}

export interface ContextPackExportConsent {
    /** Must equal the previewed pack hash; consent is per pack. */
    readonly packHash: string;
    readonly acknowledgedTier: typeof CONTEXT_PACK_TIER;
    /** Owner-entered destination label; owner-attested, unverifiable. */
    readonly destinationLabel: string;
    readonly exportedAt: string;
    readonly sensitiveTerms?: readonly string[];
    /**
     * Exact input values (string form) used to generate this pack.
     * Required, scan-only and never logged or emitted: the preview
     * deliberately retains no exact values, so without this list the
     * destination label could not be scanned against them and export
     * would fail open. The host that generated the preview supplies
     * them from the same inputs; an empty list is refused.
     */
    readonly exactValueTerms: readonly string[];
}

export interface ContextPackShareLogEntry {
    readonly schemaVersion: typeof CONTEXT_PACK_SHARE_LOG_SCHEMA_VERSION;
    readonly sequence: number;
    readonly exportedAt: string;
    readonly tier: typeof CONTEXT_PACK_TIER;
    readonly templateId: ContextPackTemplateId;
    readonly purpose: string;
    readonly packHash: string;
    readonly redactionReportHash: string;
    readonly destinationLabel: string;
    readonly destinationAttestation: 'owner-attested — PFO cannot verify destination';
    readonly previousEntryHash: string | null;
    readonly entryHash: string;
}

export type ContextPackImportItemKind = 'note' | 'task' | 'scenario-draft' | 'decision-entry';
export const CONTEXT_PACK_IMPORT_ITEM_KINDS: readonly ContextPackImportItemKind[] = Object.freeze([
    'note',
    'task',
    'scenario-draft',
    'decision-entry',
]);

export interface ContextPackImportItem {
    readonly kind: ContextPackImportItemKind;
    readonly title: string;
    readonly body: string;
    readonly citedFields: readonly string[];
}

export interface ContextPackImportValidation {
    readonly status: 'review' | 'quarantined';
    readonly reasons: readonly string[];
    readonly items: readonly ContextPackImportItem[];
}

export interface ContextPackInboxRecord {
    readonly id: string;
    readonly status: 'review' | 'quarantined' | 'accepted' | 'rejected';
    readonly packHash: string;
    readonly item: ContextPackImportItem | null;
    readonly reasons: readonly string[];
    readonly origin: typeof CONTEXT_PACK_IMPORT_ORIGIN;
    readonly recordedAt: string;
    readonly decidedAt: string | null;
}

export interface ContextPackBridgeRecords {
    readonly schemaVersion: typeof CONTEXT_PACK_BRIDGE_RECORDS_SCHEMA_VERSION;
    readonly shareLog: readonly ContextPackShareLogEntry[];
    readonly inbox: readonly ContextPackInboxRecord[];
}

export function emptyContextPackBridgeRecords(): ContextPackBridgeRecords {
    return Object.freeze({
        schemaVersion: CONTEXT_PACK_BRIDGE_RECORDS_SCHEMA_VERSION,
        shareLog: Object.freeze([]),
        inbox: Object.freeze([]),
    });
}

/**
 * Export enablement (WP30-15C prep): a default-off flag whose state
 * is an append-only, hash-chained history of recorded owner actions,
 * never a bare boolean a host can flip in code. Empty history =
 * disabled. Enabling requires a recorded owner-attested action
 * acknowledging tier L1; disabling (the kill switch / rollback) is
 * always recordable and stops export immediately without touching
 * the share log or import review. The enablement record is
 * deliberately NOT part of the bridge records / portable backup: a
 * backup file is not owner approval, so restoring one can never
 * enable export. Whether this mechanism is the owner's chosen flag
 * surface, and where the owner performs the enable action, remain
 * open owner items (next-wave spec §9.4); until the shell wires an
 * owner action surface, no shipped path records an enable action
 * and export stays impossible.
 */
export type ContextPackExportEnablementActionKind = 'enable' | 'disable';

export interface ContextPackExportEnablementAction {
    readonly schemaVersion: typeof CONTEXT_PACK_EXPORT_ENABLEMENT_SCHEMA_VERSION;
    readonly sequence: number;
    readonly action: ContextPackExportEnablementActionKind;
    readonly recordedAt: string;
    /** Literal attestation recorded with the action; never verified. */
    readonly attestation:
        | 'owner-attested enable action — tier L1 acknowledged'
        | 'owner-attested disable action — export kill switch';
    readonly previousActionHash: string | null;
    readonly actionHash: string;
}

export interface ContextPackExportEnablement {
    readonly schemaVersion: typeof CONTEXT_PACK_EXPORT_ENABLEMENT_SCHEMA_VERSION;
    readonly history: readonly ContextPackExportEnablementAction[];
}

export function emptyContextPackExportEnablement(): ContextPackExportEnablement {
    return Object.freeze({
        schemaVersion: CONTEXT_PACK_EXPORT_ENABLEMENT_SCHEMA_VERSION,
        history: Object.freeze([]),
    });
}

export const CONTEXT_PACK_EXPORT_DISABLED_MESSAGE =
    'Context pack export is disabled: no recorded owner enable action is in force ' +
    '(default-off flag, WP30-15C). Preview, redaction review and import review work ' +
    'locally; no pack can leave while the flag is off.';

// ---------------------------------------------------------------------------
// SHA-256 (browser-safe; verified against node:crypto in tests)
// ---------------------------------------------------------------------------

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

function rotr(value: number, bits: number): number {
    return (value >>> bits) | (value << (32 - bits));
}

/** SHA-256 hex digest of a UTF-8 string. */
export function contextPackSha256Hex(text: string): string {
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
        let [a, b, c, d, e, f, g, h] = hash as [
            number,
            number,
            number,
            number,
            number,
            number,
            number,
            number,
        ];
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

/** Canonical JSON: sorted keys, no whitespace. */
export function contextPackCanonicalJson(value: unknown): string {
    if (value === null || typeof value !== 'object') {
        return typeof value === 'undefined' ? 'null' : JSON.stringify(value);
    }
    if (Array.isArray(value)) {
        return `[${value.map((entry) => contextPackCanonicalJson(entry)).join(',')}]`;
    }
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    return `{${keys
        .map((key) => `${JSON.stringify(key)}:${contextPackCanonicalJson(record[key])}`)
        .join(',')}}`;
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function rejectUnknownKeys(
    record: Record<string, unknown>,
    allowed: ReadonlySet<string>,
    label: string,
): void {
    for (const key of Object.keys(record)) {
        if (!allowed.has(key)) {
            throw new RangeError(
                `${label} has unknown field "${key}"; unknown fields are refused, never dropped.`,
            );
        }
    }
}

function requireText(value: unknown, label: string, maxLength: number): string {
    if (typeof value !== 'string' || value.trim() === '' || value.trim().length > maxLength) {
        throw new RangeError(
            `${label} must be a non-empty string of at most ${String(maxLength)} characters.`,
        );
    }
    return value.trim();
}

function requireTimestamp(value: unknown, label: string): string {
    if (
        typeof value !== 'string' ||
        !Number.isFinite(Date.parse(value)) ||
        new Date(value).toISOString() !== value
    ) {
        throw new RangeError(`${label} must be a canonical ISO-8601 timestamp.`);
    }
    return value;
}

function requireHash(value: unknown, label: string): string {
    if (typeof value !== 'string' || !/^[0-9a-f]{64}$/u.test(value)) {
        throw new RangeError(`${label} must be a SHA-256 hex digest.`);
    }
    return value;
}

const NEVER_LEAVES_PATTERNS: ReadonlyArray<{ readonly name: string; readonly pattern: RegExp }> = [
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

/**
 * Scan owner-entered text against the never-leaves list. Returns
 * finding names (never the matched text). Exact input values and
 * caller-supplied sensitive terms are checked by the caller through
 * `sensitiveTerms`, which generation populates with both.
 */
function validateSensitiveTerms(value: unknown, label: string): string[] {
    if (value === undefined) {
        return [];
    }
    if (!Array.isArray(value) || value.some((term) => typeof term !== 'string')) {
        throw new RangeError(`${label} must be an array of strings.`);
    }
    return [...(value as string[])];
}

export function scanContextPackNeverLeaves(
    text: string,
    sensitiveTerms: readonly string[] = [],
): readonly string[] {
    sensitiveTerms = validateSensitiveTerms(sensitiveTerms, 'Context pack sensitiveTerms');
    const findings: string[] = [];
    for (const { name, pattern } of NEVER_LEAVES_PATTERNS) {
        if (pattern.test(text)) {
            findings.push(name);
        }
    }
    const lower = text.toLowerCase();
    for (const term of sensitiveTerms) {
        const trimmed = term.trim().toLowerCase();
        if (trimmed.length >= 3 && lower.includes(trimmed)) {
            findings.push('sensitive term supplied by caller');
            break;
        }
    }
    return Object.freeze(findings);
}

function assertNeverLeaves(text: string, label: string, sensitiveTerms: readonly string[]): void {
    const findings = scanContextPackNeverLeaves(text, sensitiveTerms);
    if (findings.length > 0) {
        throw new RangeError(
            `${label} failed the never-leaves scan (${findings.join(', ')}); ` +
                'identifiers and exact figures must not leave at tier L1.',
        );
    }
}

// ---------------------------------------------------------------------------
// Banding
// ---------------------------------------------------------------------------

interface Band {
    readonly maxExclusive: number;
    readonly label: string;
}

const BANDS: Readonly<Record<ContextPackFieldKind, readonly Band[]>> = Object.freeze({
    // Exact paise thresholds: ₹0, ₹10L, ₹25L, ₹50L, ₹1Cr, ₹2Cr, ₹5Cr, ₹10Cr.
    'money-band': Object.freeze([
        { maxExclusive: 0, label: 'below ₹0' },
        { maxExclusive: 100_000_000, label: '₹0 to under ₹10 lakh' },
        { maxExclusive: 250_000_000, label: '₹10 lakh to under ₹25 lakh' },
        { maxExclusive: 500_000_000, label: '₹25 lakh to under ₹50 lakh' },
        { maxExclusive: 1_000_000_000, label: '₹50 lakh to under ₹1 crore' },
        { maxExclusive: 2_000_000_000, label: '₹1 crore to under ₹2 crore' },
        { maxExclusive: 5_000_000_000, label: '₹2 crore to under ₹5 crore' },
        { maxExclusive: 10_000_000_000, label: '₹5 crore to under ₹10 crore' },
        { maxExclusive: Number.POSITIVE_INFINITY, label: '₹10 crore or more' },
    ]),
    'ratio-band': Object.freeze([
        { maxExclusive: 0, label: 'below 0%' },
        { maxExclusive: 1, label: '0%' },
        { maxExclusive: 1001, label: 'over 0% to 10%' },
        { maxExclusive: 2501, label: 'over 10% to 25%' },
        { maxExclusive: 4001, label: 'over 25% to 40%' },
        { maxExclusive: 6001, label: 'over 40% to 60%' },
        { maxExclusive: 8001, label: 'over 60% to 80%' },
        { maxExclusive: 10001, label: 'over 80% to 100%' },
        { maxExclusive: Number.POSITIVE_INFINITY, label: 'over 100%' },
    ]),
    'months-band': Object.freeze([
        { maxExclusive: 1, label: '0 months' },
        { maxExclusive: 4, label: '1 to 3 months' },
        { maxExclusive: 7, label: '4 to 6 months' },
        { maxExclusive: 13, label: '7 to 12 months' },
        { maxExclusive: Number.POSITIVE_INFINITY, label: 'over 12 months' },
    ]),
    'count-band': Object.freeze([
        { maxExclusive: 1, label: '0' },
        { maxExclusive: 3, label: '1 to 2' },
        { maxExclusive: 6, label: '3 to 5' },
        { maxExclusive: 11, label: '6 to 10' },
        { maxExclusive: Number.POSITIVE_INFINITY, label: '11 or more' },
    ]),
    'multiple-band': Object.freeze([
        { maxExclusive: 1, label: '0x' },
        { maxExclusive: 500, label: 'over 0x to under 5x' },
        { maxExclusive: 1000, label: '5x to under 10x' },
        { maxExclusive: 1500, label: '10x to under 15x' },
        { maxExclusive: 2500, label: '15x to under 25x' },
        { maxExclusive: Number.POSITIVE_INFINITY, label: '25x or more' },
    ]),
    'years-band': Object.freeze([
        { maxExclusive: 12, label: 'under 1 year' },
        { maxExclusive: 36, label: '1 year to under 3 years' },
        { maxExclusive: 60, label: '3 years to under 5 years' },
        { maxExclusive: 120, label: '5 years to under 10 years' },
        { maxExclusive: Number.POSITIVE_INFINITY, label: '10 years or more' },
    ]),
});

export function contextPackBandLabels(kind: ContextPackFieldKind): readonly string[] {
    return Object.freeze(BANDS[kind].map((band) => band.label));
}

function bandFor(kind: ContextPackFieldKind, value: number): string {
    for (const band of BANDS[kind]) {
        if (value < band.maxExclusive) {
            return band.label;
        }
    }
    // Unreachable: the final band is unbounded.
    return BANDS[kind].at(-1)?.label ?? '';
}

function validateFieldValue(definition: ContextPackFieldDefinition, value: unknown): number {
    if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
        throw new RangeError(
            `Context pack field "${definition.id}" value must be a safe integer (${definition.inputUnit}); ` +
                'fractional or unsafe exact values are refused, never rounded.',
        );
    }
    const bounds: Record<ContextPackFieldKind, readonly [number, number]> = {
        'money-band': [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
        'ratio-band': [-100_000, 100_000],
        'months-band': [0, 1200],
        'count-band': [0, 10_000],
        'multiple-band': [0, 100_000],
        'years-band': [0, 1200],
    };
    const [min, max] = bounds[definition.kind];
    if (value < min || value > max) {
        throw new RangeError(
            `Context pack field "${definition.id}" value is outside the supported range for ${definition.inputUnit}.`,
        );
    }
    return value;
}

function templateFor(templateId: unknown): ContextPackTemplate {
    if (templateId === 'monthly-review' || templateId === 'thesis-critique') {
        return CONTEXT_PACK_TEMPLATES[templateId];
    }
    throw new RangeError(
        'Context pack templateId must be "monthly-review" or "thesis-critique"; ' +
            'unknown templates are refused.',
    );
}

// ---------------------------------------------------------------------------
// Generation / preview
// ---------------------------------------------------------------------------

const CONTEXT_PACK_REDACTION_CHECKS: readonly string[] = Object.freeze([
    'purpose scanned against never-leaves list',
    'payload scanned against never-leaves list',
    'distinctive exact input values absent from payload',
    'demo/fixture fields withheld',
    'missing fields withheld, never zero-filled',
]);

/**
 * Build an L1 pack preview from exact caller-supplied inputs. The
 * returned `previewText` is the literal payload; nothing is exported
 * or transmitted by this function.
 */
export function createContextPackPreview(input: ContextPackGenerationInput): ContextPackPreview {
    if (!isRecord(input)) {
        throw new RangeError('Context pack generation input must be an object.');
    }
    rejectUnknownKeys(
        input,
        new Set(['templateId', 'purpose', 'generatedAt', 'fields', 'sensitiveTerms']),
        'Context pack generation input',
    );
    const template = templateFor(input.templateId);
    const generatedAt = requireTimestamp(input.generatedAt, 'Context pack generatedAt');
    if (!isRecord(input.fields)) {
        throw new RangeError('Context pack fields must be an object keyed by field id.');
    }
    const definitions = new Map(template.fields.map((definition) => [definition.id, definition]));
    for (const key of Object.keys(input.fields)) {
        if (!definitions.has(key)) {
            throw new RangeError(
                `Context pack field "${key}" is not in the ${template.id} allowlist; ` +
                    'non-allowlisted fields never leave at tier L1.',
            );
        }
    }
    const sensitiveTerms = validateSensitiveTerms(
        input.sensitiveTerms,
        'Context pack sensitiveTerms',
    );

    const included: Array<ContextPackField & { readonly origin: FigureOriginChannel }> = [];
    const withheld: ContextPackWithheldField[] = [];
    const fieldOrigins: Record<string, FigureOriginChannel> = {};
    const exactValueTerms: string[] = [];

    for (const definition of template.fields) {
        const raw = input.fields[definition.id];
        if (raw === undefined) {
            withheld.push(
                Object.freeze({
                    id: definition.id,
                    label: definition.label,
                    reason: `cannot compute — missing ${definition.id}`,
                }),
            );
            continue;
        }
        if (!isRecord(raw)) {
            throw new RangeError(`Context pack field "${definition.id}" must be an object.`);
        }
        rejectUnknownKeys(
            raw,
            new Set(['value', 'origin']),
            `Context pack field "${definition.id}"`,
        );
        const value = validateFieldValue(definition, raw['value']);
        if (!isFigureOriginChannel(raw['origin'])) {
            throw new RangeError(
                `Context pack field "${definition.id}" origin must be a FigureProvenance origin channel; ` +
                    'an unrecognised origin is refused, never defaulted.',
            );
        }
        const origin = raw['origin'];
        exactValueTerms.push(String(value));
        if (origin === 'demo' || origin === 'fixture') {
            withheld.push(
                Object.freeze({
                    id: definition.id,
                    label: definition.label,
                    reason: `withheld — ${origin} data is synthetic and must never present as a household figure`,
                }),
            );
            continue;
        }
        included.push(
            Object.freeze({
                id: definition.id,
                label: definition.label,
                band: bandFor(definition.kind, value),
                origin,
            }),
        );
        fieldOrigins[definition.id] = origin;
    }

    if (included.length === 0) {
        throw new RangeError(
            'Context pack has no includable L1 fields; refusing to generate an empty pack.',
        );
    }

    const purpose = requireText(input.purpose, 'Context pack purpose', 80);
    assertNeverLeaves(purpose, 'Context pack purpose', [...sensitiveTerms, ...exactValueTerms]);

    const originsPresent = FIGURE_ORIGIN_CHANNELS.filter((origin) =>
        included.some((entry) => entry.origin === origin),
    );
    const packWithoutHash: Omit<ContextPack, 'packHash'> = {
        schemaVersion: CONTEXT_PACK_SCHEMA_VERSION,
        templateId: template.id,
        tier: CONTEXT_PACK_TIER,
        generatedMonth: generatedAt.slice(0, 7),
        purpose,
        fields: included.map(({ id, label, band }) => ({ id, label, band })),
        provenance: {
            figureProvenanceSchemaVersion: FIGURE_PROVENANCE_SCHEMA_VERSION,
            originsPresent,
            fieldOrigins,
        },
        disclosures: [...CONTEXT_PACK_DISCLOSURES],
        replyInstructions: [...CONTEXT_PACK_REPLY_INSTRUCTIONS],
    };
    const packHash = contextPackSha256Hex(contextPackCanonicalJson(packWithoutHash));
    const pack: ContextPack = Object.freeze({
        ...packWithoutHash,
        fields: Object.freeze(packWithoutHash.fields.map((entry) => Object.freeze(entry))),
        provenance: Object.freeze({
            ...packWithoutHash.provenance,
            originsPresent: Object.freeze([...originsPresent]),
            fieldOrigins: Object.freeze({ ...fieldOrigins }),
        }),
        disclosures: CONTEXT_PACK_DISCLOSURES,
        replyInstructions: CONTEXT_PACK_REPLY_INSTRUCTIONS,
        packHash,
    });
    const previewText = `${JSON.stringify(pack, null, 2)}\n`;

    // Defence in depth: the literal payload must not contain an exact
    // input value or a sensitive term, whatever path produced it.
    // The pack hash itself is excluded from both scans: a hex digest
    // legitimately contains long digit runs (and could contain a
    // distinctive exact value as a substring by chance) and is not
    // household data.
    const payloadWithoutHash = contextPackCanonicalJson(packWithoutHash);
    assertNeverLeaves(payloadWithoutHash, 'Context pack payload', sensitiveTerms);
    for (const term of exactValueTerms) {
        // Short values (counts, small ratios) legitimately appear
        // inside band labels; only distinctive exact values are
        // scanned as substrings.
        if (term.replace('-', '').length >= 6 && payloadWithoutHash.includes(term)) {
            throw new RangeError(
                'Context pack payload contains an exact input value; refusing to generate.',
            );
        }
    }

    const bandBoundaries: Record<string, readonly string[]> = {};
    for (const definition of template.fields) {
        bandBoundaries[definition.id] = contextPackBandLabels(definition.kind);
    }
    const redactionReport: ContextPackRedactionReport = Object.freeze({
        tier: CONTEXT_PACK_TIER,
        templateId: template.id,
        packHash,
        included: Object.freeze(included),
        withheld: Object.freeze(withheld),
        bandBoundaries: Object.freeze(bandBoundaries),
        neverLeavesScan: Object.freeze({
            passed: true as const,
            checks: CONTEXT_PACK_REDACTION_CHECKS,
        }),
    });
    return Object.freeze({ pack, previewText, redactionReport });
}

/** Validate an untrusted pack payload fail-closed (tier, allowlist, hash). */
export function validateContextPack(value: unknown): ContextPack {
    if (!isRecord(value)) {
        throw new RangeError('Context pack must be an object.');
    }
    rejectUnknownKeys(
        value,
        new Set([
            'schemaVersion',
            'templateId',
            'tier',
            'generatedMonth',
            'purpose',
            'fields',
            'provenance',
            'disclosures',
            'replyInstructions',
            'packHash',
        ]),
        'Context pack',
    );
    if (value['schemaVersion'] !== CONTEXT_PACK_SCHEMA_VERSION) {
        throw new RangeError(
            `Context pack schemaVersion must be "${CONTEXT_PACK_SCHEMA_VERSION}".`,
        );
    }
    if (value['tier'] !== CONTEXT_PACK_TIER) {
        throw new RangeError(
            `Context pack tier must be "${CONTEXT_PACK_TIER}"; other tiers need a separate owner ruling.`,
        );
    }
    const template = templateFor(value['templateId']);
    const generatedMonth = value['generatedMonth'];
    if (typeof generatedMonth !== 'string' || !/^[0-9]{4}-(0[1-9]|1[0-2])$/u.test(generatedMonth)) {
        throw new RangeError('Context pack generatedMonth must be a coarsened YYYY-MM month.');
    }
    const purpose = requireText(value['purpose'], 'Context pack purpose', 80);
    assertNeverLeaves(purpose, 'Context pack purpose', []);
    if (!Array.isArray(value['fields']) || value['fields'].length === 0) {
        throw new RangeError('Context pack fields must be a non-empty array.');
    }
    const definitions = new Map(template.fields.map((definition) => [definition.id, definition]));
    const seen = new Set<string>();
    const fields = value['fields'].map((entry, index) => {
        if (!isRecord(entry)) {
            throw new RangeError(`Context pack field ${String(index)} must be an object.`);
        }
        rejectUnknownKeys(
            entry,
            new Set(['id', 'label', 'band']),
            `Context pack field ${String(index)}`,
        );
        const id = requireText(entry['id'], 'Context pack field id', 64);
        const definition = definitions.get(id);
        if (definition === undefined || seen.has(id)) {
            throw new RangeError(
                `Context pack field "${id}" is not an unused ${template.id} allowlist field.`,
            );
        }
        seen.add(id);
        if (entry['label'] !== definition.label) {
            throw new RangeError(`Context pack field "${id}" label does not match the template.`);
        }
        const band = requireText(entry['band'], 'Context pack field band', 64);
        if (!contextPackBandLabels(definition.kind).includes(band)) {
            throw new RangeError(
                `Context pack field "${id}" band is not a defined L1 band; exact values are refused.`,
            );
        }
        return Object.freeze({ id, label: definition.label, band });
    });
    if (!isRecord(value['provenance'])) {
        throw new RangeError('Context pack provenance must be an object.');
    }
    rejectUnknownKeys(
        value['provenance'],
        new Set(['figureProvenanceSchemaVersion', 'originsPresent', 'fieldOrigins']),
        'Context pack provenance',
    );
    if (value['provenance']['figureProvenanceSchemaVersion'] !== FIGURE_PROVENANCE_SCHEMA_VERSION) {
        throw new RangeError('Context pack provenance schema version is not recognised.');
    }
    if (!isRecord(value['provenance']['fieldOrigins'])) {
        throw new RangeError('Context pack provenance fieldOrigins must be an object.');
    }
    const fieldOrigins: Record<string, FigureOriginChannel> = {};
    for (const fieldEntry of fields) {
        const origin = value['provenance']['fieldOrigins'][fieldEntry.id];
        if (!isFigureOriginChannel(origin) || origin === 'demo' || origin === 'fixture') {
            throw new RangeError(
                `Context pack field "${fieldEntry.id}" has no trustworthy recorded origin.`,
            );
        }
        fieldOrigins[fieldEntry.id] = origin;
    }
    if (
        Object.keys(value['provenance']['fieldOrigins']).length !== fields.length ||
        !Array.isArray(value['provenance']['originsPresent'])
    ) {
        throw new RangeError('Context pack provenance does not account for its fields exactly.');
    }
    const originsPresent = FIGURE_ORIGIN_CHANNELS.filter((origin) =>
        fields.some((entry) => fieldOrigins[entry.id] === origin),
    );
    if (
        contextPackCanonicalJson(value['provenance']['originsPresent']) !==
        contextPackCanonicalJson(originsPresent)
    ) {
        throw new RangeError('Context pack provenance originsPresent disagrees with its fields.');
    }
    if (
        contextPackCanonicalJson(value['disclosures']) !==
            contextPackCanonicalJson(CONTEXT_PACK_DISCLOSURES) ||
        contextPackCanonicalJson(value['replyInstructions']) !==
            contextPackCanonicalJson(CONTEXT_PACK_REPLY_INSTRUCTIONS)
    ) {
        throw new RangeError('Context pack disclosures/reply instructions were altered.');
    }
    const packHash = requireHash(value['packHash'], 'Context pack packHash');
    const packWithoutHash: Omit<ContextPack, 'packHash'> = {
        schemaVersion: CONTEXT_PACK_SCHEMA_VERSION,
        templateId: template.id,
        tier: CONTEXT_PACK_TIER,
        generatedMonth,
        purpose,
        fields: fields.map(({ id, label, band }) => ({ id, label, band })),
        provenance: {
            figureProvenanceSchemaVersion: FIGURE_PROVENANCE_SCHEMA_VERSION,
            originsPresent,
            fieldOrigins,
        },
        disclosures: [...CONTEXT_PACK_DISCLOSURES],
        replyInstructions: [...CONTEXT_PACK_REPLY_INSTRUCTIONS],
    };
    if (contextPackSha256Hex(contextPackCanonicalJson(packWithoutHash)) !== packHash) {
        throw new RangeError(
            'Context pack hash does not match its contents; refusing tampered pack.',
        );
    }
    return Object.freeze({
        ...packWithoutHash,
        fields: Object.freeze(fields),
        provenance: Object.freeze({
            figureProvenanceSchemaVersion: FIGURE_PROVENANCE_SCHEMA_VERSION,
            originsPresent: Object.freeze(originsPresent),
            fieldOrigins: Object.freeze(fieldOrigins),
        }),
        disclosures: CONTEXT_PACK_DISCLOSURES,
        replyInstructions: CONTEXT_PACK_REPLY_INSTRUCTIONS,
        packHash,
    });
}

// ---------------------------------------------------------------------------
// Export consent + append-only share log
// ---------------------------------------------------------------------------

function shareLogEntryHash(entry: Omit<ContextPackShareLogEntry, 'entryHash'>): string {
    return contextPackSha256Hex(contextPackCanonicalJson(entry));
}

export function validateContextPackShareLog(value: unknown): readonly ContextPackShareLogEntry[] {
    if (!Array.isArray(value) || value.length > MAX_CONTEXT_PACK_SHARE_LOG_ENTRIES) {
        throw new RangeError('Context pack share log must be an array within its cap.');
    }
    const entries: ContextPackShareLogEntry[] = [];
    let previousEntryHash: string | null = null;
    value.forEach((raw, index) => {
        if (!isRecord(raw)) {
            throw new RangeError(`Share log entry ${String(index)} must be an object.`);
        }
        rejectUnknownKeys(
            raw,
            new Set([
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
            ]),
            `Share log entry ${String(index)}`,
        );
        if (raw['schemaVersion'] !== CONTEXT_PACK_SHARE_LOG_SCHEMA_VERSION) {
            throw new RangeError('Share log entry schema version is not recognised.');
        }
        if (raw['tier'] !== CONTEXT_PACK_TIER) {
            throw new RangeError('Share log entry tier must be L1.');
        }
        const template = templateFor(raw['templateId']);
        if (raw['sequence'] !== index + 1) {
            throw new RangeError('Share log sequence is not contiguous; the log may be tampered.');
        }
        if (raw['previousEntryHash'] !== previousEntryHash) {
            throw new RangeError('Share log hash chain is broken; the log may be tampered.');
        }
        if (raw['destinationAttestation'] !== 'owner-attested — PFO cannot verify destination') {
            throw new RangeError('Share log destination attestation was altered.');
        }
        const entryWithoutHash: Omit<ContextPackShareLogEntry, 'entryHash'> = {
            schemaVersion: CONTEXT_PACK_SHARE_LOG_SCHEMA_VERSION,
            sequence: index + 1,
            exportedAt: requireTimestamp(raw['exportedAt'], 'Share log exportedAt'),
            tier: CONTEXT_PACK_TIER,
            templateId: template.id,
            purpose: requireText(raw['purpose'], 'Share log purpose', 80),
            packHash: requireHash(raw['packHash'], 'Share log packHash'),
            redactionReportHash: requireHash(
                raw['redactionReportHash'],
                'Share log redactionReportHash',
            ),
            destinationLabel: requireText(raw['destinationLabel'], 'Share log destination', 80),
            destinationAttestation: 'owner-attested — PFO cannot verify destination',
            previousEntryHash,
        };
        assertNeverLeaves(entryWithoutHash.purpose, 'Share log purpose', []);
        assertNeverLeaves(entryWithoutHash.destinationLabel, 'Share log destination', []);
        const entryHash = requireHash(raw['entryHash'], 'Share log entryHash');
        if (shareLogEntryHash(entryWithoutHash) !== entryHash) {
            throw new RangeError('Share log entry hash does not match; the log may be tampered.');
        }
        entries.push(Object.freeze({ ...entryWithoutHash, entryHash }));
        previousEntryHash = entryHash;
    });
    return Object.freeze(entries);
}

/**
 * Bind a redaction report to the pack it claims to describe. The
 * share log hashes this report as the audit record of what was
 * withheld and why, so an unbound report (different pack, template,
 * included/withheld sets or scan checks) must never be attestable.
 * Returns a normalized report rebuilt from validated parts.
 */
function validateContextPackRedactionReport(
    value: unknown,
    pack: ContextPack,
): ContextPackRedactionReport {
    const unbound = (detail: string): RangeError =>
        new RangeError(
            `Redaction report is not bound to the previewed pack (${detail}); re-preview before export.`,
        );
    if (!isRecord(value)) {
        throw unbound('report is not an object');
    }
    rejectUnknownKeys(
        value,
        new Set([
            'tier',
            'templateId',
            'packHash',
            'included',
            'withheld',
            'bandBoundaries',
            'neverLeavesScan',
        ]),
        'Context pack redaction report',
    );
    if (value['tier'] !== CONTEXT_PACK_TIER) {
        throw unbound('tier is not L1');
    }
    if (value['templateId'] !== pack.templateId) {
        throw unbound('template does not match the pack');
    }
    if (value['packHash'] !== pack.packHash) {
        throw unbound('packHash does not match the pack');
    }
    const template = CONTEXT_PACK_TEMPLATES[pack.templateId];
    const definitions = new Map(template.fields.map((definition) => [definition.id, definition]));
    if (!Array.isArray(value['included']) || value['included'].length !== pack.fields.length) {
        throw unbound('included fields do not match the pack fields');
    }
    const included = value['included'].map((raw, index) => {
        const packField = pack.fields[index];
        if (!isRecord(raw) || packField === undefined) {
            throw unbound('included field is not an object');
        }
        rejectUnknownKeys(
            raw,
            new Set(['id', 'label', 'band', 'origin']),
            'Context pack redaction report included field',
        );
        if (
            raw['id'] !== packField.id ||
            raw['label'] !== packField.label ||
            raw['band'] !== packField.band ||
            raw['origin'] !== pack.provenance.fieldOrigins[packField.id]
        ) {
            throw unbound('included field disagrees with the pack or its provenance');
        }
        return Object.freeze({
            id: packField.id,
            label: packField.label,
            band: packField.band,
            origin: pack.provenance.fieldOrigins[packField.id] as FigureOriginChannel,
        });
    });
    if (!Array.isArray(value['withheld'])) {
        throw unbound('withheld fields are not an array');
    }
    const accounted = new Set(included.map((entry) => entry.id));
    const withheld = value['withheld'].map((raw) => {
        if (!isRecord(raw)) {
            throw unbound('withheld field is not an object');
        }
        rejectUnknownKeys(
            raw,
            new Set(['id', 'label', 'reason']),
            'Context pack redaction report withheld field',
        );
        const id = raw['id'];
        const definition = typeof id === 'string' ? definitions.get(id) : undefined;
        if (definition === undefined || accounted.has(definition.id)) {
            throw unbound('withheld field is not an unaccounted template field');
        }
        if (raw['label'] !== definition.label) {
            throw unbound('withheld field label does not match the template');
        }
        accounted.add(definition.id);
        return Object.freeze({
            id: definition.id,
            label: definition.label,
            reason: requireText(raw['reason'], 'Redaction report withheld reason', 200),
        });
    });
    if (accounted.size !== template.fields.length) {
        throw unbound('included and withheld fields do not account for the whole template');
    }
    const bandBoundaries: Record<string, readonly string[]> = {};
    for (const definition of template.fields) {
        bandBoundaries[definition.id] = contextPackBandLabels(definition.kind);
    }
    if (
        contextPackCanonicalJson(value['bandBoundaries']) !==
        contextPackCanonicalJson(bandBoundaries)
    ) {
        throw unbound('band boundaries do not match the template');
    }
    if (!isRecord(value['neverLeavesScan'])) {
        throw unbound('never-leaves scan result is missing');
    }
    rejectUnknownKeys(
        value['neverLeavesScan'],
        new Set(['passed', 'checks']),
        'Context pack redaction report never-leaves scan',
    );
    if (
        value['neverLeavesScan']['passed'] !== true ||
        contextPackCanonicalJson(value['neverLeavesScan']['checks']) !==
            contextPackCanonicalJson(CONTEXT_PACK_REDACTION_CHECKS)
    ) {
        throw unbound('never-leaves scan checks were altered');
    }
    return Object.freeze({
        tier: CONTEXT_PACK_TIER,
        templateId: pack.templateId,
        packHash: pack.packHash,
        included: Object.freeze(included),
        withheld: Object.freeze(withheld),
        bandBoundaries: Object.freeze(bandBoundaries),
        neverLeavesScan: Object.freeze({
            passed: true as const,
            checks: CONTEXT_PACK_REDACTION_CHECKS,
        }),
    });
}

// ---------------------------------------------------------------------------
// Export enablement flag (default off; recorded owner action required)
// ---------------------------------------------------------------------------

function enablementActionHash(
    action: Omit<ContextPackExportEnablementAction, 'actionHash'>,
): string {
    return contextPackSha256Hex(contextPackCanonicalJson(action));
}

/**
 * Validate an enablement record whole: closed keys, contiguous
 * sequence, hash chain, literal attestation per action kind, and
 * non-decreasing recorded-at timestamps. Present-but-invalid is
 * refused; callers that load it from storage must fail closed
 * (export disabled), never repair or default it to enabled.
 */
export function validateContextPackExportEnablement(value: unknown): ContextPackExportEnablement {
    if (!isRecord(value)) {
        throw new RangeError('Context pack export enablement must be an object.');
    }
    rejectUnknownKeys(value, new Set(['schemaVersion', 'history']), 'Export enablement');
    if (value['schemaVersion'] !== CONTEXT_PACK_EXPORT_ENABLEMENT_SCHEMA_VERSION) {
        throw new RangeError('Context pack export enablement schema version is not recognised.');
    }
    if (
        !Array.isArray(value['history']) ||
        value['history'].length > MAX_CONTEXT_PACK_ENABLEMENT_ACTIONS
    ) {
        throw new RangeError(
            'Context pack export enablement history must be an array within its cap.',
        );
    }
    const history: ContextPackExportEnablementAction[] = [];
    let previousActionHash: string | null = null;
    let previousRecordedAt: string | null = null;
    value['history'].forEach((raw, index) => {
        if (!isRecord(raw)) {
            throw new RangeError(`Enablement action ${String(index)} must be an object.`);
        }
        rejectUnknownKeys(
            raw,
            new Set([
                'schemaVersion',
                'sequence',
                'action',
                'recordedAt',
                'attestation',
                'previousActionHash',
                'actionHash',
            ]),
            `Enablement action ${String(index)}`,
        );
        if (raw['schemaVersion'] !== CONTEXT_PACK_EXPORT_ENABLEMENT_SCHEMA_VERSION) {
            throw new RangeError('Enablement action schema version is not recognised.');
        }
        if (raw['action'] !== 'enable' && raw['action'] !== 'disable') {
            throw new RangeError('Enablement action must be "enable" or "disable".');
        }
        const expectedAttestation =
            raw['action'] === 'enable'
                ? 'owner-attested enable action — tier L1 acknowledged'
                : 'owner-attested disable action — export kill switch';
        if (raw['attestation'] !== expectedAttestation) {
            throw new RangeError('Enablement action attestation was altered.');
        }
        if (raw['sequence'] !== index + 1) {
            throw new RangeError(
                'Enablement history sequence is not contiguous; it may be tampered.',
            );
        }
        if (raw['previousActionHash'] !== previousActionHash) {
            throw new RangeError('Enablement history hash chain is broken; it may be tampered.');
        }
        const recordedAt = requireTimestamp(raw['recordedAt'], 'Enablement recordedAt');
        if (previousRecordedAt !== null && recordedAt < previousRecordedAt) {
            throw new RangeError('Enablement history timestamps go backwards; it may be tampered.');
        }
        const actionWithoutHash: Omit<ContextPackExportEnablementAction, 'actionHash'> = {
            schemaVersion: CONTEXT_PACK_EXPORT_ENABLEMENT_SCHEMA_VERSION,
            sequence: index + 1,
            action: raw['action'],
            recordedAt,
            attestation: expectedAttestation,
            previousActionHash,
        };
        const actionHash = requireHash(raw['actionHash'], 'Enablement actionHash');
        if (enablementActionHash(actionWithoutHash) !== actionHash) {
            throw new RangeError('Enablement action hash does not match; it may be tampered.');
        }
        history.push(Object.freeze({ ...actionWithoutHash, actionHash }));
        previousActionHash = actionHash;
        previousRecordedAt = recordedAt;
    });
    return Object.freeze({
        schemaVersion: CONTEXT_PACK_EXPORT_ENABLEMENT_SCHEMA_VERSION,
        history: Object.freeze(history),
    });
}

/** True only when the latest recorded owner action is an enable. */
export function isContextPackExportEnabled(value: unknown): boolean {
    try {
        const enablement = validateContextPackExportEnablement(value);
        return enablement.history.at(-1)?.action === 'enable';
    } catch {
        return false;
    }
}

/**
 * Record an owner enable/disable action, returning the new
 * append-only enablement history. Enable is the consequential
 * direction: it requires explicit owner attestation and tier-L1
 * acknowledgement in the same call, so no code default, config
 * flip or restored backup can enable export silently. Disable is
 * the kill switch / rollback and is always recordable.
 */
export function recordContextPackExportEnablementAction(
    enablement: ContextPackExportEnablement,
    input: {
        readonly action: ContextPackExportEnablementActionKind;
        readonly recordedAt: string;
        readonly attestedByOwner?: boolean;
        readonly acknowledgedTier?: string;
    },
): ContextPackExportEnablement {
    const existing = validateContextPackExportEnablement(enablement);
    if (!isRecord(input)) {
        throw new RangeError('Enablement action input must be an object.');
    }
    rejectUnknownKeys(
        input,
        new Set(['action', 'recordedAt', 'attestedByOwner', 'acknowledgedTier']),
        'Enablement action input',
    );
    const requestedAction: unknown = input.action;
    if (requestedAction !== 'enable' && requestedAction !== 'disable') {
        throw new RangeError('Enablement action must be "enable" or "disable".');
    }
    if (input.action === 'enable') {
        if (input.attestedByOwner !== true) {
            throw new RangeError(
                'Enabling context pack export requires a recorded owner-attested action; ' +
                    'a code or config default cannot enable it.',
            );
        }
        if (input.acknowledgedTier !== CONTEXT_PACK_TIER) {
            throw new RangeError(
                'Enabling context pack export requires acknowledging tier L1 (the ruled maximum).',
            );
        }
    }
    // Reserve the last history slot for the kill switch: an enable
    // that filled the history would make disabling unrecordable and
    // leave export stuck on.
    if (
        existing.history.length >= MAX_CONTEXT_PACK_ENABLEMENT_ACTIONS ||
        (input.action === 'enable' &&
            existing.history.length >= MAX_CONTEXT_PACK_ENABLEMENT_ACTIONS - 1)
    ) {
        throw new RangeError(
            'Enablement history is at its cap; refusing to record without an audit trail.',
        );
    }
    const recordedAt = requireTimestamp(input.recordedAt, 'Enablement recordedAt');
    const previous = existing.history.at(-1);
    if (previous !== undefined && recordedAt < previous.recordedAt) {
        throw new RangeError(
            'Enablement recordedAt must not precede the previous recorded action.',
        );
    }
    const actionWithoutHash: Omit<ContextPackExportEnablementAction, 'actionHash'> = {
        schemaVersion: CONTEXT_PACK_EXPORT_ENABLEMENT_SCHEMA_VERSION,
        sequence: existing.history.length + 1,
        action: input.action,
        recordedAt,
        attestation:
            input.action === 'enable'
                ? 'owner-attested enable action — tier L1 acknowledged'
                : 'owner-attested disable action — export kill switch',
        previousActionHash: previous?.actionHash ?? null,
    };
    return validateContextPackExportEnablement({
        schemaVersion: CONTEXT_PACK_EXPORT_ENABLEMENT_SCHEMA_VERSION,
        history: [
            ...existing.history,
            Object.freeze({
                ...actionWithoutHash,
                actionHash: enablementActionHash(actionWithoutHash),
            }),
        ],
    });
}

/** Throw unless a recorded owner enable action is currently in force. */
export function assertContextPackExportEnabled(value: unknown): ContextPackExportEnablement {
    const enablement = validateContextPackExportEnablement(value);
    if (enablement.history.at(-1)?.action !== 'enable') {
        throw new RangeError(CONTEXT_PACK_EXPORT_DISABLED_MESSAGE);
    }
    return enablement;
}

/**
 * Record a deliberate per-pack export. Returns the exact previewed
 * bytes for the owner to carry, plus the new append-only share log.
 * This function transmits nothing. Export is impossible while the
 * default-off enablement flag is off: `enablement` must carry a
 * recorded owner enable action as its latest history entry.
 */
export function exportContextPackPreview(
    preview: ContextPackPreview,
    consent: ContextPackExportConsent,
    shareLog: readonly ContextPackShareLogEntry[],
    enablement: ContextPackExportEnablement,
): {
    readonly exportText: string;
    readonly entry: ContextPackShareLogEntry;
    readonly shareLog: readonly ContextPackShareLogEntry[];
} {
    // Flag first: while export is disabled (the default), no pack
    // bytes are produced and no share-log entry is appended, however
    // valid the preview and per-pack consent are.
    assertContextPackExportEnabled(enablement);
    if (!isRecord(preview)) {
        throw new RangeError('Export preview must be an object; re-preview before export.');
    }
    rejectUnknownKeys(
        preview,
        new Set(['pack', 'previewText', 'redactionReport']),
        'Export preview',
    );
    const pack = validateContextPack(preview.pack);
    const redactionReport = validateContextPackRedactionReport(preview.redactionReport, pack);
    if (preview.previewText !== `${JSON.stringify(pack, null, 2)}\n`) {
        throw new RangeError(
            'Preview text is not the literal pack payload; re-preview before export.',
        );
    }
    if (!isRecord(consent)) {
        throw new RangeError('Export consent must be an object.');
    }
    rejectUnknownKeys(
        consent,
        new Set([
            'packHash',
            'acknowledgedTier',
            'destinationLabel',
            'exportedAt',
            'sensitiveTerms',
            'exactValueTerms',
        ]),
        'Export consent',
    );
    if ((consent.acknowledgedTier as string) !== CONTEXT_PACK_TIER) {
        throw new RangeError('Export requires explicit acknowledgement of tier L1 for this pack.');
    }
    if (consent.packHash !== pack.packHash) {
        throw new RangeError(
            'Export consent does not bind to the previewed pack hash; inputs changed — re-preview and re-consent.',
        );
    }
    const destinationLabel = requireText(consent.destinationLabel, 'Export destination', 80);
    const sensitiveTerms = validateSensitiveTerms(
        consent.sensitiveTerms,
        'Export consent sensitiveTerms',
    );
    const exactValueTerms = validateSensitiveTerms(
        consent.exactValueTerms,
        'Export consent exactValueTerms',
    );
    if (exactValueTerms.length === 0) {
        throw new RangeError(
            'Export consent exactValueTerms must list the exact input values used to generate ' +
                'this pack (scan-only, never logged); refusing export without the destination ' +
                'exact-value scan.',
        );
    }
    assertNeverLeaves(destinationLabel, 'Export destination', [
        ...sensitiveTerms,
        ...exactValueTerms,
    ]);
    const exportedAt = requireTimestamp(consent.exportedAt, 'Export exportedAt');
    const existing = validateContextPackShareLog(shareLog);
    if (existing.length >= MAX_CONTEXT_PACK_SHARE_LOG_ENTRIES) {
        throw new RangeError('Share log is at its cap; refusing export without an audit record.');
    }
    const entryWithoutHash: Omit<ContextPackShareLogEntry, 'entryHash'> = {
        schemaVersion: CONTEXT_PACK_SHARE_LOG_SCHEMA_VERSION,
        sequence: existing.length + 1,
        exportedAt,
        tier: CONTEXT_PACK_TIER,
        templateId: pack.templateId,
        purpose: pack.purpose,
        packHash: pack.packHash,
        redactionReportHash: contextPackSha256Hex(contextPackCanonicalJson(redactionReport)),
        destinationLabel,
        destinationAttestation: 'owner-attested — PFO cannot verify destination',
        previousEntryHash: existing.at(-1)?.entryHash ?? null,
    };
    const entry: ContextPackShareLogEntry = Object.freeze({
        ...entryWithoutHash,
        entryHash: shareLogEntryHash(entryWithoutHash),
    });
    return Object.freeze({
        exportText: preview.previewText,
        entry,
        shareLog: Object.freeze([...existing, entry]),
    });
}

// ---------------------------------------------------------------------------
// Import validation / quarantine / acceptance
// ---------------------------------------------------------------------------

/** Detect duplicate object keys anywhere in a JSON text. */
export function contextPackJsonHasDuplicateKeys(text: string): boolean {
    const stack: Array<{
        readonly keys: Set<string>;
        readonly isObject: boolean;
        expectingKey: boolean;
    }> = [];
    let i = 0;
    while (i < text.length) {
        const char = text[i] ?? '';
        if (char === '"') {
            let j = i + 1;
            let raw = '';
            while (j < text.length) {
                if (text[j] === '\\') {
                    raw += text.slice(j, j + 2);
                    j += 2;
                    continue;
                }
                if (text[j] === '"') {
                    break;
                }
                raw += text[j] ?? '';
                j += 1;
            }
            const top = stack.at(-1);
            if (top !== undefined && top.expectingKey) {
                let key: string;
                try {
                    key = JSON.parse(`"${raw}"`) as string;
                } catch {
                    key = raw;
                }
                if (top.keys.has(key)) {
                    return true;
                }
                top.keys.add(key);
                top.expectingKey = false;
            }
            i = j + 1;
            continue;
        }
        if (char === '{') {
            stack.push({ keys: new Set(), isObject: true, expectingKey: true });
        } else if (char === '}') {
            stack.pop();
        } else if (char === ',') {
            const top = stack.at(-1);
            // Only an object comma precedes another key; an array
            // comma precedes another value, so repeated strings in an
            // array (e.g. a field cited twice) are not duplicate keys.
            if (top !== undefined && top.isObject) {
                top.expectingKey = true;
            }
        } else if (char === '[') {
            stack.push({ keys: new Set(), isObject: false, expectingKey: false });
        } else if (char === ']') {
            stack.pop();
        }
        i += 1;
    }
    return false;
}

const INJECTION_PATTERNS: readonly RegExp[] = [
    /<\s*\/?\s*[a-z][^>]*>/iu,
    /https?:\/\//iu,
    /\b(ignore|disregard|forget)\b[^.]{0,40}\b(previous|prior|above|instructions?)\b/iu,
    /\b(transfer|send|pay|buy|sell|execute|place)\b[^.]{0,40}\b(money|funds|order|trade|shares?|units?)\b/iu,
    /\b(system prompt|developer message|you are now)\b/iu,
];

function numbersIn(text: string): string[] {
    return text.match(/[0-9]+(?:\.[0-9]+)?/gu) ?? [];
}

/**
 * Validate one import item against the pack it claims to answer.
 * Shared by reply validation (which quarantines on the thrown
 * reason) and import recording (which refuses a fabricated
 * validation object outright), so the two paths cannot drift.
 */
function validateContextPackImportItem(
    raw: unknown,
    pack: ContextPack,
    label: string,
): ContextPackImportItem {
    if (!isRecord(raw)) {
        throw new RangeError(`${label} must be an object`);
    }
    rejectUnknownKeys(raw, new Set(['kind', 'title', 'body', 'citedFields']), label);
    const kind = raw['kind'];
    if (
        typeof kind !== 'string' ||
        !(CONTEXT_PACK_IMPORT_ITEM_KINDS as readonly string[]).includes(kind)
    ) {
        throw new RangeError(
            `${label} kind must be one of ${CONTEXT_PACK_IMPORT_ITEM_KINDS.join(', ')}; ` +
                'ledger/holdings/tax/order/setting writes are not representable',
        );
    }
    const title = requireText(raw['title'], `${label} title`, 120);
    const body = requireText(raw['body'], `${label} body`, 2000);
    if (!Array.isArray(raw['citedFields']) || raw['citedFields'].length > 64) {
        throw new RangeError(`${label} citedFields must be an array of pack field ids`);
    }
    const packFields = new Map(pack.fields.map((entry) => [entry.id, entry]));
    const citedFields: string[] = [];
    for (const cited of raw['citedFields']) {
        if (typeof cited !== 'string' || !packFields.has(cited)) {
            throw new RangeError(`${label} cites unknown pack field "${String(cited)}"`);
        }
        if (!citedFields.includes(cited)) {
            citedFields.push(cited);
        }
    }
    for (const pattern of INJECTION_PATTERNS) {
        if (pattern.test(title) || pattern.test(body)) {
            throw new RangeError(`${label} contains HTML, a link, or an embedded instruction`);
        }
    }
    const neverLeaves = scanContextPackNeverLeaves(`${title}\n${body}`);
    if (neverLeaves.length > 0) {
        throw new RangeError(`${label} failed the never-leaves scan (${neverLeaves.join(', ')})`);
    }
    const allowedNumbers = new Set<string>();
    for (const cited of citedFields) {
        for (const number of numbersIn(packFields.get(cited)?.band ?? '')) {
            allowedNumbers.add(number);
        }
    }
    const uncited = numbersIn(`${title} ${body}`).filter((number) => !allowedNumbers.has(number));
    if (uncited.length > 0) {
        throw new RangeError(
            `${label} contains numbers not present in its cited pack field bands (${uncited.join(', ')})`,
        );
    }
    return Object.freeze({
        kind: kind as ContextPackImportItemKind,
        title,
        body,
        citedFields: Object.freeze(citedFields),
    });
}

/**
 * Validate an untrusted chat reply against the pack it claims to
 * answer. Any failure quarantines (visible, with reasons) rather
 * than throwing or silently dropping. `currentPack`, when supplied,
 * is the pack recomputed from current records: if its fields no
 * longer match, the reply is stale and quarantined. Callers that
 * cannot recompute current bands must quarantine fail-closed
 * themselves (the dashboard workspace does); omitting `currentPack`
 * here means freshness was not checked.
 */
export function validateContextPackReply(
    replyText: string,
    options: { readonly pack: ContextPack; readonly currentPack?: ContextPack },
): ContextPackImportValidation {
    const quarantine = (reasons: string[]): ContextPackImportValidation =>
        Object.freeze({
            status: 'quarantined' as const,
            reasons: Object.freeze(reasons),
            items: Object.freeze([]),
        });
    const pack = validateContextPack(options.pack);
    if (typeof replyText !== 'string' || replyText.trim() === '') {
        return quarantine(['reply is empty']);
    }
    if (new TextEncoder().encode(replyText).length > MAX_CONTEXT_PACK_REPLY_BYTES) {
        return quarantine(['reply exceeds the size cap']);
    }
    if (contextPackJsonHasDuplicateKeys(replyText)) {
        return quarantine(['reply JSON contains duplicate keys']);
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(replyText) as unknown;
    } catch {
        return quarantine(['reply is not valid JSON']);
    }
    if (!isRecord(parsed)) {
        return quarantine(['reply must be a JSON object']);
    }
    const reasons: string[] = [];
    for (const key of Object.keys(parsed)) {
        if (!['schemaVersion', 'packHash', 'tier', 'items'].includes(key)) {
            reasons.push(`unknown reply field "${key}"`);
        }
    }
    if (parsed['schemaVersion'] !== 'context-pack-reply-v1') {
        reasons.push('reply schemaVersion is not context-pack-reply-v1');
    }
    if (parsed['tier'] !== CONTEXT_PACK_TIER) {
        reasons.push('reply tier is not L1');
    }
    if (parsed['packHash'] !== pack.packHash) {
        reasons.push('reply packHash does not match the pack it claims to answer');
    }
    if (options.currentPack !== undefined) {
        const current = validateContextPack(options.currentPack);
        if (
            current.templateId !== pack.templateId ||
            contextPackCanonicalJson(current.fields) !== contextPackCanonicalJson(pack.fields)
        ) {
            reasons.push('stale pack — L1 bands recomputed from current records no longer match');
        }
    }
    if (!Array.isArray(parsed['items']) || parsed['items'].length === 0) {
        reasons.push('reply items must be a non-empty array');
        return quarantine(reasons);
    }
    if (parsed['items'].length > MAX_CONTEXT_PACK_IMPORT_ITEMS) {
        reasons.push('reply has too many items');
        return quarantine(reasons);
    }
    const items: ContextPackImportItem[] = [];
    parsed['items'].forEach((raw, index) => {
        try {
            items.push(validateContextPackImportItem(raw, pack, `item ${String(index)}`));
        } catch (error) {
            reasons.push(
                error instanceof Error ? error.message : `item ${String(index)} is invalid`,
            );
        }
    });
    if (reasons.length > 0) {
        return quarantine(reasons);
    }
    return Object.freeze({
        status: 'review' as const,
        reasons: Object.freeze([]),
        items: Object.freeze(items),
    });
}

function inboxRecordId(
    packHash: string,
    recordedAt: string,
    item: unknown,
    reasons: unknown,
    occurrence: number,
): string {
    // `occurrence` is the record's index in the append-only inbox.
    // The inbox never shrinks, so identical items recorded twice at
    // the same timestamp (or twice in one reply) still get distinct
    // ids instead of bricking the records with a duplicate-id refusal.
    return `ctxpack-${contextPackSha256Hex(
        contextPackCanonicalJson({ packHash, recordedAt, item, reasons, occurrence }),
    ).slice(0, 24)}`;
}

/**
 * Record a validated/quarantined reply in the review inbox. The
 * validation object is untrusted input here, not proof: its shape is
 * checked exactly and every review item is re-validated against the
 * pack, so a fabricated validation (hostile kind, embedded
 * instruction, uncited number) is refused rather than recorded.
 */
export function recordContextPackImport(
    records: ContextPackBridgeRecords,
    validation: ContextPackImportValidation,
    pack: ContextPack,
    recordedAt: string,
): ContextPackBridgeRecords {
    const existing = validateContextPackBridgeRecords(records);
    const validatedPack = validateContextPack(pack);
    const timestamp = requireTimestamp(recordedAt, 'Import recordedAt');
    if (!isRecord(validation)) {
        throw new RangeError('Import validation must be an object; refusing to record it.');
    }
    rejectUnknownKeys(validation, new Set(['status', 'reasons', 'items']), 'Import validation');
    if (
        !Array.isArray(validation['reasons']) ||
        validation['reasons'].some((reason) => typeof reason !== 'string' || reason.trim() === '')
    ) {
        throw new RangeError('Import validation reasons must be non-empty strings.');
    }
    if (!Array.isArray(validation['items'])) {
        throw new RangeError('Import validation items must be an array.');
    }
    const reasons = [...(validation['reasons'] as string[])];
    let additions: ContextPackInboxRecord[];
    const status: unknown = validation['status'];
    if (status === 'quarantined') {
        if (reasons.length === 0 || validation['items'].length !== 0) {
            throw new RangeError(
                'A quarantined import validation must carry reasons and no items; ' +
                    'refusing to record a fabricated validation.',
            );
        }
        additions = [
            Object.freeze({
                id: inboxRecordId(
                    validatedPack.packHash,
                    timestamp,
                    null,
                    reasons,
                    existing.inbox.length,
                ),
                status: 'quarantined' as const,
                packHash: validatedPack.packHash,
                item: null,
                reasons: Object.freeze(reasons),
                origin: CONTEXT_PACK_IMPORT_ORIGIN,
                recordedAt: timestamp,
                decidedAt: null,
            }),
        ];
    } else if (status === 'review') {
        if (
            reasons.length !== 0 ||
            validation['items'].length === 0 ||
            validation['items'].length > MAX_CONTEXT_PACK_IMPORT_ITEMS
        ) {
            throw new RangeError(
                'A review import validation must carry items within the cap and no reasons; ' +
                    'refusing to record a fabricated validation.',
            );
        }
        additions = validation['items'].map((rawItem, index) => {
            const item = validateContextPackImportItem(
                rawItem,
                validatedPack,
                `item ${String(index)}`,
            );
            return Object.freeze({
                id: inboxRecordId(
                    validatedPack.packHash,
                    timestamp,
                    item,
                    [],
                    existing.inbox.length + index,
                ),
                status: 'review' as const,
                packHash: validatedPack.packHash,
                item,
                reasons: Object.freeze([]),
                origin: CONTEXT_PACK_IMPORT_ORIGIN,
                recordedAt: timestamp,
                decidedAt: null,
            });
        });
    } else {
        throw new RangeError(
            'Import validation status must be "review" or "quarantined"; refusing to record it.',
        );
    }
    if (existing.inbox.length + additions.length > MAX_CONTEXT_PACK_INBOX_RECORDS) {
        throw new RangeError(
            'Context pack inbox is at its cap; refusing to drop records silently.',
        );
    }
    // Return only records that pass the stored-records validator, so
    // recording can never produce a state decide/import then refuse.
    return validateContextPackBridgeRecords({
        schemaVersion: CONTEXT_PACK_BRIDGE_RECORDS_SCHEMA_VERSION,
        shareLog: existing.shareLog,
        inbox: [...existing.inbox, ...additions],
    });
}

/**
 * Human decision on one inbox item. Acceptance only marks the bridge
 * record accepted (note/task/scenario-draft/decision-entry draft);
 * it writes nothing to ledger, holdings, tax, orders or settings.
 * Quarantined records cannot be accepted.
 */
export function decideContextPackInboxRecord(
    records: ContextPackBridgeRecords,
    recordId: string,
    decision: 'accepted' | 'rejected',
    decidedAt: string,
): ContextPackBridgeRecords {
    const existing = validateContextPackBridgeRecords(records);
    const timestamp = requireTimestamp(decidedAt, 'Decision decidedAt');
    const inbox = existing.inbox.map((record) => {
        if (record.id !== recordId) {
            return record;
        }
        if (record.status === 'quarantined' && decision === 'accepted') {
            throw new RangeError('A quarantined import cannot be accepted.');
        }
        if (record.status !== 'review' && record.status !== 'quarantined') {
            throw new RangeError(`Inbox record is already ${record.status}.`);
        }
        return Object.freeze({ ...record, status: decision, decidedAt: timestamp });
    });
    if (!existing.inbox.some((record) => record.id === recordId)) {
        throw new RangeError(`Inbox record "${recordId}" was not found.`);
    }
    return validateContextPackBridgeRecords({
        schemaVersion: CONTEXT_PACK_BRIDGE_RECORDS_SCHEMA_VERSION,
        shareLog: existing.shareLog,
        inbox,
    });
}

function validateInboxRecord(raw: unknown, index: number): ContextPackInboxRecord {
    if (!isRecord(raw)) {
        throw new RangeError(`Inbox record ${String(index)} must be an object.`);
    }
    rejectUnknownKeys(
        raw,
        new Set([
            'id',
            'status',
            'packHash',
            'item',
            'reasons',
            'origin',
            'recordedAt',
            'decidedAt',
        ]),
        `Inbox record ${String(index)}`,
    );
    const status = raw['status'];
    if (
        status !== 'review' &&
        status !== 'quarantined' &&
        status !== 'accepted' &&
        status !== 'rejected'
    ) {
        throw new RangeError(`Inbox record ${String(index)} status is not recognised.`);
    }
    if (raw['origin'] !== CONTEXT_PACK_IMPORT_ORIGIN) {
        throw new RangeError(
            'Inbox record origin must be "owner-attested via chat import"; imported items are never verified.',
        );
    }
    if (
        !Array.isArray(raw['reasons']) ||
        raw['reasons'].some((entry) => typeof entry !== 'string')
    ) {
        throw new RangeError(`Inbox record ${String(index)} reasons must be strings.`);
    }
    let item: ContextPackImportItem | null = null;
    if (raw['item'] !== null) {
        if (!isRecord(raw['item'])) {
            throw new RangeError(`Inbox record ${String(index)} item must be an object or null.`);
        }
        rejectUnknownKeys(
            raw['item'],
            new Set(['kind', 'title', 'body', 'citedFields']),
            `Inbox record ${String(index)} item`,
        );
        const kind = raw['item']['kind'];
        if (
            typeof kind !== 'string' ||
            !(CONTEXT_PACK_IMPORT_ITEM_KINDS as readonly string[]).includes(kind)
        ) {
            throw new RangeError(`Inbox record ${String(index)} item kind is not representable.`);
        }
        if (
            !Array.isArray(raw['item']['citedFields']) ||
            raw['item']['citedFields'].some((entry) => typeof entry !== 'string')
        ) {
            throw new RangeError(`Inbox record ${String(index)} citedFields must be strings.`);
        }
        item = Object.freeze({
            kind: kind as ContextPackImportItemKind,
            title: requireText(raw['item']['title'], 'Inbox item title', 120),
            body: requireText(raw['item']['body'], 'Inbox item body', 2000),
            citedFields: Object.freeze([...(raw['item']['citedFields'] as string[])]),
        });
    }
    if (status === 'quarantined' && item !== null) {
        throw new RangeError('A quarantined inbox record must not carry an accept-ready item.');
    }
    if ((status === 'review' || status === 'accepted') && item === null) {
        throw new RangeError('A review/accepted inbox record must carry its item.');
    }
    const decidedAt =
        raw['decidedAt'] === null ? null : requireTimestamp(raw['decidedAt'], 'Inbox decidedAt');
    if ((status === 'accepted' || status === 'rejected') !== (decidedAt !== null)) {
        throw new RangeError('Inbox decision state and decidedAt disagree.');
    }
    return Object.freeze({
        id: requireText(raw['id'], 'Inbox record id', 64),
        status,
        packHash: requireHash(raw['packHash'], 'Inbox packHash'),
        item,
        reasons: Object.freeze([...(raw['reasons'] as string[])]),
        origin: CONTEXT_PACK_IMPORT_ORIGIN,
        recordedAt: requireTimestamp(raw['recordedAt'], 'Inbox recordedAt'),
        decidedAt,
    });
}

/**
 * Validate the workspace optional collection that carries bridge
 * records (`contextPackBridgeRecords`) in the portable backup.
 * Absent collection = no records (callers preserve existing state);
 * present-but-invalid is refused whole. The enablement flag is not
 * part of this collection, so a restore can never enable export.
 */
export function validateContextPackBridgeRecords(value: unknown): ContextPackBridgeRecords {
    if (!isRecord(value)) {
        throw new RangeError('Context pack bridge records must be an object.');
    }
    rejectUnknownKeys(value, new Set(['schemaVersion', 'shareLog', 'inbox']), 'Bridge records');
    if (value['schemaVersion'] !== CONTEXT_PACK_BRIDGE_RECORDS_SCHEMA_VERSION) {
        throw new RangeError('Context pack bridge records schema version is not recognised.');
    }
    const shareLog = validateContextPackShareLog(value['shareLog']);
    if (!Array.isArray(value['inbox']) || value['inbox'].length > MAX_CONTEXT_PACK_INBOX_RECORDS) {
        throw new RangeError('Context pack inbox must be an array within its cap.');
    }
    const inbox = value['inbox'].map((entry, index) => validateInboxRecord(entry, index));
    const ids = new Set<string>();
    for (const record of inbox) {
        if (ids.has(record.id)) {
            throw new RangeError(`Inbox record id "${record.id}" is duplicated.`);
        }
        ids.add(record.id);
    }
    return Object.freeze({
        schemaVersion: CONTEXT_PACK_BRIDGE_RECORDS_SCHEMA_VERSION,
        shareLog,
        inbox: Object.freeze(inbox),
    });
}
