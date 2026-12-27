/**
 * Market Intelligence Lab — dashboard mirror (synthetic only).
 * Deterministic analysis of labelled synthetic fixture documents;
 * no network, no scraping, no paid provider, no orders. Persisted
 * runs/ideas are advisory only and strict-parsed on read: unknown
 * fields, credential/execution fields, duplicate ids and any
 * non-synthetic provenance are refused, never silently dropped.
 *
 * Source consent is a first-class record, not a free-text note:
 * licensed/RSS/official-filing/X/Telegram ingestion must link to a
 * recorded consent (scope, consented-by, evidence, permitted uses,
 * expiry) that was active at ingestion time. Missing, expired or
 * revoked consent fails closed — nothing is silently ingested.
 * Revocation/expiry quarantines already-ingested documents (kept
 * for provenance, excluded from new research/AI use); it never
 * silently deletes them. Legacy documents ingested before consent
 * records existed still parse, but are quarantined from new
 * research until re-ingested under a recorded consent.
 *
 * Telegram consent/documents must declare a chat type (group,
 * supergroup or channel); private, missing or unknown chat types
 * are refused at capture/ingestion, and legacy Telegram records
 * without a proven chat type are quarantined, never usable.
 * Appends are judged at append time as well as at the record's
 * claimed timestamp, so backdating a document/research append
 * into a since-revoked/expired consent window cannot bypass
 * quarantine. publishedAt is the source publication time and is
 * never defaulted to ingest time.
 *
 * Research is ticker-relevant or it is refused: a document is
 * used for a ticker only when its title/body actually mentions
 * the ticker, company name or a registry alias. Irrelevant
 * documents are excluded and named in the critic findings —
 * never silently included as evidence — and research with no
 * relevant document is refused outright. Stored legacy research
 * that predates this rule still parses (never bricked, never
 * deleted) but its irrelevant sources are flagged in the UI and
 * new appends of such research are refused.
 *
 * Quarantine is a state with a resolution, not a dead end:
 * labDocumentQuarantine distinguishes revoked, expired,
 * not-yet-effective, legacy-unlinked, consent-not-recorded,
 * Telegram chat-type-unproven, use-not-permitted and
 * consent-mismatch, each with the exact next step (record or
 * renew consent, then re-ingest the document under it as a new
 * record; the quarantined original is retained for provenance
 * and is never deleted or silently relinked). Private Telegram
 * content has no resolution: it is refused permanently.
 */
export const MARKET_INTELLIGENCE_LAB_NAMESPACE = 'pfo-os.market-intelligence-lab.v1';
export const MARKET_INTELLIGENCE_LAB_VERSION = 1;

const REGISTRY = [
    { ticker: 'SYNALPHA', company: 'Synthetic Alpha Ltd', aliases: [], synthetic: true },
    { ticker: 'SYNBETA', company: 'Synthetic Beta Ltd', aliases: [], synthetic: true },
];
export const SYNTHETIC_LAB_REGISTRY = REGISTRY;
const POSITIVE = ['growth', 'profit', 'strong', 'upgrade', 'expansion'];
const NEGATIVE = ['loss', 'decline', 'weak', 'downgrade', 'risk'];
const WARNING_PATTERNS = [
    ['guaranteed-return', /guaranteed|risk[- ]free|assured returns?/i],
    ['urgency', /act now|limited time|last chance|hurry/i],
    ['manipulation', /pump|multibagger tip|secret tip|insider/i],
];
const FORBIDDEN = /(api[-_]?key|secret|token|password|credential|authorization|order|broker|execute)/i;

function fail(m) { throw new RangeError(m); }
function isRecord(v) { return typeof v === 'object' && v !== null && !Array.isArray(v); }
function text(v, label) {
    if (typeof v !== 'string' || v.trim() === '') fail(`${label} must be a non-empty string.`);
    return v.trim();
}
function textList(v, label) {
    if (!Array.isArray(v) || v.length === 0) fail(`${label} must be a non-empty list.`);
    return v.map((item) => text(item, label));
}
function rejectUnknown(record, allowed, label) {
    for (const key of Object.keys(record)) {
        if (allowed.includes(key)) continue;
        if (FORBIDDEN.test(key)) fail(`${label} field "${key}" is refused: Lab records are synthetic and advisory only.`);
        fail(`${label} has unknown field "${key}"; refused rather than ignored.`);
    }
}
const CREDENTIAL_VALUE = /(AIza[0-9A-Za-z_-]{10,}|sk-ant-[0-9A-Za-z_-]{8,}|sk-[0-9A-Za-z_-]{16,}|ghp_[0-9A-Za-z]{16,}|AKIA[0-9A-Z]{12,}|(?:api[_-]?key|secret|password|bearer)\s*[:=]\s*\S+)/i;
function refuseCredentialValue(value, label) {
    if (typeof value === 'string' && CREDENTIAL_VALUE.test(value)) {
        fail(`${label} contains a credential-shaped value; refused, never persisted or transmitted.`);
    }
    return value;
}
export function labRecordCount(records) {
    if (!records) return 0;
    return (records.runs?.length ?? 0) + (records.ideas?.length ?? 0)
        + (records.documents?.length ?? 0) + (records.registry?.length ?? 0)
        + (records.researchDocs?.length ?? 0) + (records.virtualPositions?.length ?? 0)
        + (records.costLedger?.length ?? 0) + (records.consents?.length ?? 0)
        + (records.providerGate ? 1 : 0);
}
export function isEmptyLabRecords(records) { return labRecordCount(records) === 0; }

export function syntheticLabDocuments() {
    return [
        {
            id: 'syn-doc-1', sourceKind: 'synthetic-fixture', synthetic: true,
            title: 'Synthetic Alpha quarterly note',
            body: 'SYNALPHA reported profit growth and strong expansion. Management cited demand risk.',
        },
        {
            id: 'syn-doc-2', sourceKind: 'synthetic-fixture', synthetic: true,
            title: 'Synthetic social post (unverified)',
            body: 'SYNBETA guaranteed multibagger tip — act now, last chance!',
        },
    ];
}

export function analyzeSyntheticDocument(document) {
    if (!isRecord(document) || document.synthetic !== true
        || document.sourceKind !== 'synthetic-fixture') {
        fail('Lab dashboard accepts labelled synthetic fixture documents only; live ingestion is permission-gated and not enabled.');
    }
    const body = text(document.body, 'document body');
    const mentions = REGISTRY
        .filter((entry) => new RegExp(`\\b${entry.ticker}\\b`).test(body))
        .map((entry) => ({ ticker: entry.ticker, company: entry.company }));
    const lower = body.toLowerCase();
    const score = POSITIVE.filter((w) => lower.includes(w)).length
        - NEGATIVE.filter((w) => lower.includes(w)).length;
    const warnings = WARNING_PATTERNS.filter(([, re]) => re.test(body)).map(([kind]) => kind);
    return {
        documentId: text(document.id, 'document id'),
        title: text(document.title, 'document title'),
        mentions,
        sentiment: score > 0 ? 'positive' : score < 0 ? 'negative' : 'neutral',
        sentimentBasis: 'deterministic lexicon heuristic — not a forecast',
        warnings,
        evidenceStatus: 'synthetic-fixture — unverified, never evidence for a real decision',
    };
}

export function runSyntheticLabAnalysis({ id, createdAt }) {
    return parseLabRun({
        id: text(id, 'run id'),
        createdAt: text(createdAt, 'run createdAt'),
        syntheticOnly: true,
        advisoryOnly: true,
        results: syntheticLabDocuments().map(analyzeSyntheticDocument),
    });
}

function parseLabRun(value) {
    if (!isRecord(value)) fail('Lab run must be an object.');
    rejectUnknown(value, ['id', 'createdAt', 'syntheticOnly', 'advisoryOnly', 'results'], 'Lab run');
    if (value.syntheticOnly !== true || value.advisoryOnly !== true) {
        fail('Lab run must be syntheticOnly and advisoryOnly.');
    }
    if (new Date(value.createdAt).toISOString() !== value.createdAt) {
        fail('Lab run createdAt must be a canonical ISO-8601 timestamp.');
    }
    if (!Array.isArray(value.results) || value.results.length === 0) fail('Lab run requires results.');
    for (const result of value.results) {
        if (!isRecord(result)) fail('Lab result must be an object.');
        rejectUnknown(result, ['documentId', 'title', 'mentions', 'sentiment', 'sentimentBasis', 'warnings', 'evidenceStatus'], 'Lab result');
        text(result.documentId, 'result documentId');
        text(result.title, 'result title');
        if (result.sentimentBasis !== 'deterministic lexicon heuristic — not a forecast') fail('Lab result sentimentBasis is not the synthetic constant; provenance refused.');
        if (result.evidenceStatus !== 'synthetic-fixture — unverified, never evidence for a real decision') fail('Lab result evidenceStatus is not the synthetic constant; provenance refused.');
        if (!['positive', 'negative', 'neutral'].includes(result.sentiment)) fail('Lab result sentiment is invalid.');
        if (!Array.isArray(result.mentions) || !Array.isArray(result.warnings)) fail('Lab result mentions/warnings must be lists.');
        for (const mention of result.mentions) {
            if (!isRecord(mention)) fail('Lab mention must be an object.');
            rejectUnknown(mention, ['ticker', 'company'], 'Lab mention');
            if (!REGISTRY.some((entry) => entry.ticker === mention.ticker && entry.company === mention.company)) {
                fail('Lab mention is not in the synthetic registry.');
            }
        }
        for (const warning of result.warnings) {
            if (!WARNING_PATTERNS.some(([kind]) => kind === warning)) fail(`Lab warning "${String(warning)}" is unknown.`);
        }
    }
    return value;
}

export function createLabIdea(input, registry = REGISTRY) {
    if (!isRecord(input)) fail('Lab idea must be an object.');
    rejectUnknown(input, ['id', 'createdAt', 'ticker', 'thesis', 'sources', 'assumptions', 'risks', 'counterarguments'], 'Lab idea');
    const ticker = text(input.ticker, 'idea ticker').toUpperCase();
    const entry = registry.find((e) => e.ticker === ticker);
    if (!entry) {
        fail(`Ticker "${ticker}" is not in the Lab registry; add it to the registry first (synthetic demo tickers are labelled).`);
    }
    if (new Date(input.createdAt).toISOString() !== input.createdAt) {
        fail('Lab idea createdAt must be a canonical ISO-8601 timestamp.');
    }
    return {
        id: text(input.id, 'idea id'), createdAt: input.createdAt, ticker,
        thesis: refuseCredentialValue(text(input.thesis, 'idea thesis'), 'idea thesis'),
        sources: textList(input.sources, 'idea sources'),
        assumptions: textList(input.assumptions, 'idea assumptions'),
        risks: textList(input.risks, 'idea risks'),
        counterarguments: textList(input.counterarguments, 'idea counterarguments'),
        syntheticOnly: entry.synthetic === true, advisoryOnly: true,
    };
}

function parseLabIdea(value, registry = REGISTRY) {
    if (!isRecord(value)) fail('Lab idea must be an object.');
    rejectUnknown(value, ['id', 'createdAt', 'ticker', 'thesis', 'sources', 'assumptions', 'risks', 'counterarguments', 'syntheticOnly', 'advisoryOnly'], 'Lab idea');
    if (typeof value.syntheticOnly !== 'boolean' || value.advisoryOnly !== true) fail('Lab idea must record syntheticOnly and be advisoryOnly.');
    const rest = { ...value };
    delete rest.syntheticOnly;
    delete rest.advisoryOnly;
    const idea = createLabIdea(rest, registry);
    if (idea.syntheticOnly !== value.syntheticOnly) fail('Lab idea syntheticOnly does not match its registry entry; provenance refused.');
    return idea;
}

export function emptyLabRecords() {
    return { version: MARKET_INTELLIGENCE_LAB_VERSION, runs: [], ideas: [] };
}

const OPERATIONAL_KEYS = ['documents', 'registry', 'researchDocs', 'virtualPositions', 'costLedger', 'providerGate', 'consents'];
export function parseLabRecords(value) {
    if (!isRecord(value)) fail('Lab records must be an object.');
    rejectUnknown(value, ['version', 'runs', 'ideas', ...OPERATIONAL_KEYS], 'Lab records');
    if (value.version !== MARKET_INTELLIGENCE_LAB_VERSION) fail('Lab records version is unsupported.');
    if (!Array.isArray(value.runs) || !Array.isArray(value.ideas)) fail('Lab runs/ideas must be lists.');
    const registry = value.registry === undefined ? [] : parseLabRegistry(value.registry);
    const effectiveRegistry = [...REGISTRY, ...registry];
    const runs = value.runs.map(parseLabRun);
    const ideas = value.ideas.map((idea) => parseLabIdea(idea, effectiveRegistry));
    const documents = value.documents === undefined ? [] : listOf(value.documents, (d) => parseLabDocument(d, { allowLegacyChatType: true }), 'documents');
    const researchDocs = value.researchDocs === undefined ? [] : listOf(value.researchDocs, parseLabResearchDoc, 'researchDocs');
    const virtualPositions = value.virtualPositions === undefined ? [] : listOf(value.virtualPositions, parseLabVirtualPosition, 'virtualPositions');
    const costLedger = value.costLedger === undefined ? [] : listOf(value.costLedger, parseLabCostEntry, 'costLedger');
    const providerGate = value.providerGate === undefined ? null : parseLabProviderGate(value.providerGate);
    const consents = value.consents === undefined ? [] : listOf(value.consents, (c) => parseLabConsent(c, { allowLegacyChatType: true }), 'consents');
    const consentById = new Map(consents.map((c) => [c.id, c]));
    for (const doc of documents) validateDocumentConsentHistory(doc, consentById);
    const docById = new Map(documents.map((d) => [d.id, d]));
    for (const doc of researchDocs) {
        validateResearchProvenance(doc, effectiveRegistry, docById);
        validateResearchConsent(doc, docById, consentById, { allowLegacy: true });
    }
    for (const pos of virtualPositions) {
        if (pos.ideaId !== null && !ideas.some((i) => i.id === pos.ideaId)) fail('Lab virtual position references an idea that is not persisted.');
    }
    const ids = new Set();
    for (const record of [...runs, ...ideas, ...documents, ...researchDocs, ...virtualPositions, ...costLedger, ...consents]) {
        if (ids.has(record.id)) fail(`Lab records contain duplicate id "${record.id}".`);
        ids.add(record.id);
    }
    const records = { version: MARKET_INTELLIGENCE_LAB_VERSION, runs, ideas };
    if (documents.length) records.documents = documents;
    if (registry.length) records.registry = registry;
    if (researchDocs.length) records.researchDocs = researchDocs;
    if (virtualPositions.length) records.virtualPositions = virtualPositions;
    if (costLedger.length) records.costLedger = costLedger;
    if (consents.length) records.consents = consents;
    if (providerGate) records.providerGate = providerGate;
    return records;
}

function validateResearchProvenance(doc, effectiveRegistry, docById, { enforceRelevance = false } = {}) {
    if (!effectiveRegistry.some((e) => e.ticker === doc.ticker)) fail(`Lab research ticker "${doc.ticker}" is not in the registry; provenance refused.`);
    const docs = doc.documentIds.map((id) => docById.get(id));
    if (docs.some((d) => !d)) fail('Lab research document references a document that is not persisted; provenance refused.');
    if (enforceRelevance) {
        // New research only: every cited source must actually
        // mention the ticker. Stored legacy research parses
        // without this check (flagged in the UI, never deleted),
        // but re-appending it as new research is refused.
        for (const source of docs) {
            const relevance = labDocumentTickerRelevance(source, doc.ticker, effectiveRegistry);
            if (!relevance.relevant) {
                fail(`Lab research for ${doc.ticker} cites "${source.title}", which does not mention `
                    + `${doc.ticker}, its company name or any registry alias; irrelevant sources are `
                    + 'refused, never silently included as evidence.');
            }
        }
    }
    if (doc.syntheticOnly !== docs.every((d) => d.synthetic)) fail('Lab research syntheticOnly does not match its documents; provenance refused.');
    for (const w of doc.warnings) if (!WARNING_PATTERNS.some(([k]) => k === w)) fail(`Lab research warning "${w}" is unknown.`);
    for (const ev of doc.evidence) {
        const containing = docs.filter((d) => `${d.title}\n${d.body}`.includes(ev.claimValue));
        if (ev.status === 'verified' && !containing.some((d) => !d.synthetic
            && (d.sourceKind === 'official-filing' || d.sourceKind === 'licensed-feed'))) {
            fail('Lab evidence marked verified is not present in a primary permitted document; provenance refused.');
        }
        if (doc.syntheticOnly && ev.status !== 'refused') fail('Synthetic-only Lab evidence must be refused, never verified.');
        if (ev.status === 'corroborated' && new Set(containing.filter((d) => !d.synthetic).map((d) => d.sourceLabel.toLowerCase())).size < 2) {
            fail('Lab evidence marked corroborated lacks two independent containing sources.');
        }
    }
    if (doc.criticVerdict === 'usable-with-caution'
        && (doc.syntheticOnly || doc.evidence.length === 0 || doc.evidence.some((e) => e.status !== 'verified')
            || doc.warnings.includes('guaranteed-return') || doc.warnings.includes('manipulation'))) {
        fail('Lab critic verdict usable-with-caution is inconsistent with its evidence; provenance refused.');
    }
}
/**
 * A backup is not owner approval: restore forces paid activation
 * off. Consent records restore exactly as recorded — revoked stays
 * revoked and expired stays expired; restore never resurrects a
 * consent within the restored payload. (Restoring an older backup
 * taken before a revocation is a whole-payload rollback like any
 * other record; the consent list is shown after restore so the
 * owner can re-revoke.)
 */
export function parseLabRecordsForRestore(value) {
    const records = parseLabRecords(value);
    if (records.providerGate) {
        records.providerGate = { ...records.providerGate, ownerApprovedActivation: false };
    }
    return records;
}

export function serializeLabRecords(records) {
    return JSON.stringify(parseLabRecords(records));
}

/* Incremental append: the parsed records and their id/document/idea
   indexes are cached per storage object, keyed by the exact raw
   string. An append therefore validates only the new record (plus
   its cross-references through the indexes) instead of re-parsing
   and re-validating every persisted record — O(1) validation per
   append rather than O(n), so building a history is O(n), not
   O(n^2). The canonical single-key JSON is unchanged for backup /
   restore compatibility; serializing it remains O(n) bytes, which
   is inherent to that format. Cached snapshots are frozen so a
   caller cannot poison the cache by mutating a returned object;
   any external write changes the raw string and invalidates it. */
const labCache = new WeakMap();
function freezeRecords(records) {
    // Deep-freeze: cached snapshots are handed to callers, and a
    // mutated nested record (document body, idea thesis, cost
    // amount) would otherwise poison the cache and the idempotent
    // comparison below without changing the raw storage string.
    const seen = new Set();
    const freeze = (value) => {
        // Already-frozen subtrees are deep-frozen by construction;
        // skipping them keeps an append from re-walking history.
        if (typeof value !== 'object' || value === null || seen.has(value)
            || Object.isFrozen(value)) return;
        seen.add(value);
        for (const nested of Object.values(value)) freeze(nested);
        Object.freeze(value);
    };
    freeze(records);
    return records;
}
function indexRecords(records) {
    const byId = new Map();
    for (const key of ['runs', 'ideas', 'documents', 'researchDocs', 'virtualPositions', 'costLedger', 'consents']) {
        for (const record of records[key] ?? []) byId.set(record.id, { key, record });
    }
    return {
        byId,
        docById: new Map((records.documents ?? []).map((d) => [d.id, d])),
        consentById: new Map((records.consents ?? []).map((c) => [c.id, c])),
        ideaIds: new Set((records.ideas ?? []).map((i) => i.id)),
    };
}
function cachedLabEntry(storage) {
    const raw = storage.getItem(MARKET_INTELLIGENCE_LAB_NAMESPACE);
    const hit = labCache.get(storage);
    if (hit && hit.raw === raw) return hit;
    const records = freezeRecords(raw === null ? emptyLabRecords() : parseLabRecords(JSON.parse(raw)));
    const entry = { raw, records, index: indexRecords(records) };
    labCache.set(storage, entry);
    return entry;
}
export function readLabRecords(storage) {
    return cachedLabEntry(storage).records;
}
function parseAppendCandidate(key, record, records, index, now) {
    const registry = effectiveLabRegistry(records);
    switch (key) {
        case 'runs': return parseLabRun(record);
        case 'ideas': return parseLabIdea(record, registry);
        case 'consents': {
            const consent = parseLabConsent(record);
            // Consent capture is judged at append time: a future-
            // dated or already-expired consent authorizes nothing
            // and is refused rather than recorded as history.
            if (consent.recordedAt > now) fail('Consent recordedAt is in the future; future-dated consent is refused.');
            if (consent.expiresAt <= now) fail(`Consent for ${consent.sourceKind} scope "${consent.scopeId}" already expired at ${consent.expiresAt}; record a live consent instead.`);
            // One live consent per source scope: renewal is recorded
            // after revocation/expiry, never as a silent overlap.
            for (const other of records.consents ?? []) {
                if (other.id !== consent.id && other.sourceKind === consent.sourceKind
                    && other.scopeId === consent.scopeId
                    && labConsentState(other, consent.recordedAt) === 'active') {
                    fail(`An active consent already covers ${consent.sourceKind} scope "${consent.scopeId}"; revoke it or wait for expiry before recording a replacement.`);
                }
            }
            return consent;
        }
        case 'documents': {
            const doc = parseLabDocument(record);
            if (doc.publishedAt > now) fail('Document publishedAt is in the future; future-dated publication is refused.');
            if (doc.ingestedAt !== null && doc.ingestedAt > now) fail('Document ingestedAt is in the future; future-dated ingestion is refused.');
            validateDocumentConsentForAppend(doc, index.consentById, now);
            return doc;
        }
        case 'researchDocs': {
            const doc = parseLabResearchDoc(record);
            if (doc.createdAt > now) fail('Research createdAt is in the future; future-dated research is refused.');
            validateResearchProvenance(doc, registry, index.docById, { enforceRelevance: true });
            validateResearchConsent(doc, index.docById, index.consentById, { allowLegacy: false, now });
            return doc;
        }
        case 'virtualPositions': {
            const pos = parseLabVirtualPosition(record);
            if (pos.ideaId !== null && !index.ideaIds.has(pos.ideaId)) {
                fail('Lab virtual position references an idea that is not persisted.');
            }
            return pos;
        }
        case 'costLedger': return parseLabCostEntry(record);
        default: return fail(`Lab collection "${key}" is not appendable.`);
    }
}
/**
 * Compare-and-swap commit shared by every Lab write path (append,
 * registry upsert, provider gate):
 * - validation happens before any write, so a refused record
 *   leaves storage byte-identical;
 * - a throwing setItem (quota) leaves the previous value intact
 *   and the cache still describing it, so the caller can retry;
 * - a concurrent writer (another tab) between read and write is
 *   detected by re-reading before and after the write; the caller
 *   then re-reads and merges onto the concurrent value instead of
 *   overwriting it, so neither write is lost.
 * Returns the committed raw string, or null when a concurrent
 * write won and the caller must retry against the fresh value.
 * The index is only mutated by the caller after a successful
 * commit, so a lost race never leaves it describing unwritten
 * records.
 */
function commitLabRecords(storage, entry, next) {
    const rawNext = JSON.stringify(next);
    if (storage.getItem(MARKET_INTELLIGENCE_LAB_NAMESPACE) !== entry.raw) return null;
    storage.setItem(MARKET_INTELLIGENCE_LAB_NAMESPACE, rawNext);
    if (storage.getItem(MARKET_INTELLIGENCE_LAB_NAMESPACE) !== rawNext) return null;
    labCache.set(storage, { raw: rawNext, records: next, index: entry.index });
    return rawNext;
}
/**
 * Atomic append for every collection (runs, ideas, documents,
 * researchDocs, virtualPositions, costLedger):
 * - only the new record is validated (plus cross-references via
 *   the cached indexes), never the whole history;
 * - re-appending a record identical after strict-parse
 *   normalization (crash/retry after the write landed) is an
 *   idempotent no-op in every collection, while the same id with
 *   different contents — or already used by another collection —
 *   is refused: nothing is double-counted or silently replaced.
 */
function append(storage, key, record, nowIso = new Date().toISOString()) {
    const now = canonicalTime(nowIso, 'append at');
    for (let attempt = 0; attempt < 5; attempt += 1) {
        const entry = cachedLabEntry(storage);
        // Canonical clone: parseLabRun returns its input, and the
        // stored form must not alias (or freeze) the caller's object.
        const parsed = JSON.parse(JSON.stringify(
            parseAppendCandidate(key, record, entry.records, entry.index, now)));
        const existing = entry.index.byId.get(parsed.id);
        if (existing) {
            if (existing.key === key
                && JSON.stringify(existing.record) === JSON.stringify(parsed)) {
                return entry.records;
            }
            fail(`Lab records contain duplicate id "${parsed.id}"`
                + (existing.key === key ? ' with different contents.' : ` in ${existing.key}.`));
        }
        const next = freezeRecords({
            ...entry.records,
            [key]: [...(entry.records[key] ?? []), parsed],
        });
        if (commitLabRecords(storage, entry, next) === null) continue;
        entry.index.byId.set(parsed.id, { key, record: parsed });
        if (key === 'documents') entry.index.docById.set(parsed.id, parsed);
        if (key === 'consents') entry.index.consentById.set(parsed.id, parsed);
        if (key === 'ideas') entry.index.ideaIds.add(parsed.id);
        return next;
    }
    return fail('Lab records changed concurrently on every append attempt; retry the append.');
}
export function appendLabRun(storage, run) { return append(storage, 'runs', run); }
export function appendLabIdea(storage, idea) { return append(storage, 'ideas', idea); }

/* ---- Operational Lab: permitted ingestion, registry, research docs,
   virtual portfolio, provider gate + cost ledger (advisory only).
   Synthetic fixtures remain labelled demo data. No network call is
   made in the browser and no credential is accepted or stored. ---- */
const SOURCE_KINDS = ['owner-provided', 'official-filing', 'licensed-feed', 'rss-permitted',
    'x-api-permitted', 'telegram-consent', 'synthetic-fixture'];
const CONSENT_KINDS = ['licensed-feed', 'x-api-permitted', 'telegram-consent', 'official-filing', 'rss-permitted'];
export const LAB_TELEGRAM_CHAT_TYPES = ['group', 'supergroup', 'channel'];
/**
 * Telegram chat-type schema: only group/supergroup/channel chats
 * may ever be consented or ingested; private chats are refused
 * with or without consent. New records must declare the type.
 * Legacy stored records may lack it (allowLegacyChatType) — they
 * parse for provenance but are quarantined from every use.
 */
function parseChatType(value, sourceKind, label, { allowLegacyChatType = false } = {}) {
    if (sourceKind !== 'telegram-consent') {
        if (value != null) fail(`${label} chatType applies to telegram-consent only; refused for ${sourceKind}.`);
        return null;
    }
    if (LAB_TELEGRAM_CHAT_TYPES.includes(value)) return value;
    if (allowLegacyChatType && (value == null || typeof value === 'string')) return value ?? null;
    if (value === 'private') fail(`Private Telegram chats are refused; ${label} chatType "private" is never accepted, with or without a consent record.`);
    fail(`${label} chatType must declare the Telegram chat type (group, supergroup or channel); missing or unknown chat type is refused.`);
}
function telegramChatTypeProven(record) {
    return record.sourceKind !== 'telegram-consent'
        || LAB_TELEGRAM_CHAT_TYPES.includes(record.chatType);
}
function listOf(value, parse, label) {
    if (!Array.isArray(value)) fail(`Lab ${label} must be a list.`);
    return value.map(parse);
}
function canonicalTime(value, label) {
    if (typeof value !== 'string' || new Date(value).toISOString() !== value) {
        fail(`${label} must be a canonical ISO-8601 timestamp.`);
    }
    return value;
}
export function parseLabRegistry(value) {
    const entries = listOf(value, (entry) => {
        if (!isRecord(entry)) fail('Lab registry entry must be an object.');
        rejectUnknown(entry, ['ticker', 'company', 'aliases', 'synthetic'], 'Lab registry entry');
        const ticker = text(entry.ticker, 'registry ticker').toUpperCase();
        if (!/^[A-Z0-9][A-Z0-9.&-]{0,19}$/.test(ticker)) fail(`Registry ticker "${ticker}" is invalid.`);
        if (REGISTRY.some((e) => e.ticker === ticker)) fail(`Registry ticker "${ticker}" duplicates a synthetic demo ticker.`);
        return {
            ticker, company: text(entry.company, 'registry company'),
            aliases: Array.isArray(entry.aliases) ? entry.aliases.map((a) => text(a, 'registry alias')) : fail('Registry aliases must be a list.'),
            synthetic: entry.synthetic === false ? false : fail('User registry entries cannot self-label synthetic; only built-in demo tickers are synthetic.'),
        };
    }, 'registry');
    const seen = new Set();
    for (const entry of entries) {
        if (seen.has(entry.ticker)) fail(`Duplicate registry ticker "${entry.ticker}".`);
        seen.add(entry.ticker);
    }
    return entries;
}
export function ingestLabDocument(input) {
    return buildLabDocument(input, { allowLegacyChatType: false });
}
function buildLabDocument(input, { allowLegacyChatType }) {
    if (!isRecord(input)) fail('Lab document must be an object.');
    rejectUnknown(input, ['id', 'sourceKind', 'sourceLabel', 'publishedAt', 'title', 'body', 'permissionEvidence', 'consentId', 'scopeId', 'ingestedAt', 'chatType'], 'Lab document');
    if (!SOURCE_KINDS.includes(input.sourceKind)) {
        fail(`Source kind "${String(input.sourceKind)}" is not permitted. Scraped content, private messages and unknown provenance are refused.`);
    }
    const evidence = typeof input.permissionEvidence === 'string' && input.permissionEvidence.trim()
        ? refuseCredentialValue(input.permissionEvidence.trim(), 'document permissionEvidence') : null;
    if (CONSENT_KINDS.includes(input.sourceKind) && evidence === null) {
        fail(`Source kind "${input.sourceKind}" requires recorded permission/consent evidence.`);
    }
    const consentId = input.consentId ?? null;
    if (consentId !== null && typeof consentId !== 'string') fail('Lab document consentId must be a string or null.');
    const scopeId = input.scopeId ?? null;
    if (scopeId !== null && typeof scopeId !== 'string') fail('Lab document scopeId must be a string or null.');
    if (consentId !== null && !CONSENT_KINDS.includes(input.sourceKind)) {
        fail(`Source kind "${input.sourceKind}" does not take a consent link; consent records cover licensed/RSS/official-filing/X/Telegram sources only.`);
    }
    const publishedAt = canonicalTime(input.publishedAt, 'document publishedAt');
    const ingestedAt = input.ingestedAt == null ? null : canonicalTime(input.ingestedAt, 'document ingestedAt');
    // publishedAt is the source publication time, never ingest
    // time: a document cannot be published after it was ingested.
    if (ingestedAt !== null && publishedAt > ingestedAt) {
        fail('Document publishedAt is after ingestedAt; publication time must be the source time, never falsified to ingest time.');
    }
    return {
        id: text(input.id, 'document id'), sourceKind: input.sourceKind,
        sourceLabel: text(input.sourceLabel, 'document sourceLabel'),
        publishedAt,
        title: refuseCredentialValue(text(input.title, 'document title'), 'document title'),
        body: refuseCredentialValue(text(input.body, 'document body'), 'document body'),
        permissionEvidence: evidence, synthetic: input.sourceKind === 'synthetic-fixture',
        consentId: consentId === null ? null : text(consentId, 'document consentId'),
        scopeId: scopeId === null ? null : refuseCredentialValue(text(scopeId, 'document scopeId'), 'document scopeId'),
        ingestedAt,
        chatType: parseChatType(input.chatType, input.sourceKind, 'Lab document', { allowLegacyChatType }),
    };
}
function parseLabDocument(value, { allowLegacyChatType = false } = {}) {
    if (!isRecord(value)) fail('Lab document must be an object.');
    rejectUnknown(value, ['id', 'sourceKind', 'sourceLabel', 'publishedAt', 'title', 'body', 'permissionEvidence', 'synthetic', 'consentId', 'scopeId', 'ingestedAt', 'chatType'], 'Lab document');
    const doc = buildLabDocument({
        id: value.id, sourceKind: value.sourceKind, sourceLabel: value.sourceLabel,
        publishedAt: value.publishedAt, title: value.title, body: value.body,
        permissionEvidence: value.permissionEvidence ?? undefined,
        consentId: value.consentId ?? undefined,
        scopeId: value.scopeId ?? undefined,
        ingestedAt: value.ingestedAt ?? undefined,
        chatType: value.chatType ?? undefined,
    }, { allowLegacyChatType });
    if (doc.synthetic !== value.synthetic) fail('Lab document synthetic flag does not match its source kind; provenance refused.');
    return doc;
}
function escapeRegExp(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
/**
 * Names a document may mention a registry entry by: company,
 * aliases, $TICKER and the bare ticker. Matching is
 * boundary-aware (a ticker inside a longer word is not a
 * mention) and case-insensitive; a mention at a sentence end
 * ("ACME.") still counts.
 */
function matchedRegistryNames(haystack, entry) {
    const names = [entry.company, ...(entry.aliases ?? []), `$${entry.ticker}`, entry.ticker]
        .filter((name) => typeof name === 'string' && name.trim() !== '');
    const matched = [];
    for (const name of names) {
        const pattern = new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(name.trim())}(?![A-Za-z0-9])`, 'i');
        if (pattern.test(haystack) && !matched.includes(name.trim())) matched.push(name.trim());
    }
    return matched;
}
/**
 * Ticker relevance of one document: relevant only when the
 * title/body actually mentions the ticker, its company name or
 * a registry alias. An unregistered ticker can never prove
 * relevance, so it fails closed as not relevant.
 */
export function labDocumentTickerRelevance(document, ticker, registry = REGISTRY) {
    const doc = parseLabDocument(document, { allowLegacyChatType: true });
    const symbol = text(ticker, 'relevance ticker').toUpperCase();
    const entry = registry.find((e) => e.ticker === symbol);
    if (!entry) {
        return {
            ticker: symbol, documentId: doc.id, relevant: false, matchedNames: [],
            detail: `Ticker "${symbol}" is not in the Lab registry, so relevance of "${doc.title}" cannot be proven; treated as not relevant (fail closed).`,
        };
    }
    const matchedNames = matchedRegistryNames(`${doc.title}\n${doc.body}`, entry);
    return {
        ticker: symbol, documentId: doc.id,
        relevant: matchedNames.length > 0, matchedNames,
        detail: matchedNames.length > 0
            ? `"${doc.title}" mentions ${symbol} (${matchedNames.join(', ')}).`
            : `"${doc.title}" does not mention ${symbol}, ${entry.company} or any registry alias; excluded from ${symbol} research/AI context.`,
    };
}
/** Split documents into ticker-relevant and excluded-with-reason. */
export function partitionLabDocumentsByTicker(documents, ticker, registry = REGISTRY) {
    const symbol = text(ticker, 'research ticker').toUpperCase();
    if (!registry.some((e) => e.ticker === symbol)) {
        fail(`Ticker "${symbol}" is not in the Lab registry; add it to the registry first so document relevance can be proven.`);
    }
    const relevant = [];
    const excluded = [];
    for (const document of documents) {
        const relevance = labDocumentTickerRelevance(document, symbol, registry);
        if (relevance.relevant) relevant.push(document);
        else excluded.push({ document, relevance });
    }
    return { ticker: symbol, relevant, excluded };
}
export function analyzeLabDocument(document, registry = REGISTRY) {
    const doc = parseLabDocument(document);
    const haystack = `${doc.title}\n${doc.body}`;
    const mentions = registry
        .filter((entry) => matchedRegistryNames(haystack, entry).length > 0)
        .map((entry) => ({ ticker: entry.ticker, company: entry.company }));
    const lower = haystack.toLowerCase();
    const score = POSITIVE.filter((w) => lower.includes(w)).length
        - NEGATIVE.filter((w) => lower.includes(w)).length;
    const warnings = WARNING_PATTERNS.filter(([, re]) => re.test(haystack)).map(([kind]) => kind);
    const claims = [...haystack.matchAll(/-?\d+(?:\.\d+)?\s?%|(?:₹|Rs\.?|INR|\$)\s?\d[\d,]*(?:\.\d+)?\s?(?:crore|lakh|million|billion)?/gi)]
        .map((m) => m[0].trim());
    const evidenceStatus = doc.synthetic
        ? 'synthetic-fixture — unverified, never evidence for a real decision'
        : (doc.sourceKind === 'official-filing' || doc.sourceKind === 'licensed-feed')
            ? 'primary permitted source — claims verifiable against this document'
            : 'single permitted source — claims unverified until corroborated';
    return {
        documentId: doc.id, title: doc.title, mentions,
        sentiment: score > 0 ? 'positive' : score < 0 ? 'negative' : 'neutral',
        sentimentBasis: 'deterministic lexicon heuristic — not a forecast',
        warnings, claims, evidenceStatus, synthetic: doc.synthetic,
    };
}
export function buildLabResearchDoc({ id, createdAt, ticker, documents, registry = REGISTRY }) {
    const symbol = text(ticker, 'research ticker').toUpperCase();
    if (!Array.isArray(documents) || documents.length === 0) fail('Research document requires permitted documents.');
    // Ticker relevance is fail-closed: documents that never
    // mention the ticker/company/alias are excluded and named in
    // the critic findings, never silently used as evidence; if
    // none is relevant the research is refused outright.
    const { relevant, excluded } = partitionLabDocumentsByTicker(documents, symbol, registry);
    if (relevant.length === 0) {
        fail(`No permitted document mentions ${symbol} (ticker, company name or registry alias); `
            + `research refused rather than built on irrelevant document(s): `
            + `${excluded.map(({ document }) => `"${document.title}"`).join(', ')}. `
            + `Ingest a document that actually mentions ${symbol} first.`);
    }
    const analyses = relevant.map((d) => analyzeLabDocument(d, registry));
    const syntheticOnly = analyses.every((a) => a.synthetic);
    const warnings = [...new Set(analyses.flatMap((a) => a.warnings))];
    const claims = analyses.flatMap((a) => a.claims.map((claimValue) => ({
        claimValue,
        status: a.synthetic ? 'refused' : a.evidenceStatus.startsWith('primary') ? 'verified' : 'unverified',
        detail: a.evidenceStatus,
    })));
    const findings = [];
    if (excluded.length > 0) {
        findings.push(`Excluded ${excluded.length} document(s) with no mention of ${symbol} `
            + `(${excluded.map(({ document }) => `"${document.title}"`).join(', ')}); `
            + 'not used as evidence for this research.');
    }
    if (syntheticOnly) findings.push('All documents are synthetic fixtures; never support a real decision.');
    if (warnings.includes('guaranteed-return') || warnings.includes('manipulation')) {
        findings.push('Manipulation/guaranteed-return warnings present; source claims are suspect.');
    }
    if (claims.some((c) => c.status !== 'verified')) findings.push('Some claims are unverified/refused; do not cite them as facts.');
    if (claims.length === 0) findings.push('No numeric claims extracted; narrative only.');
    const criticVerdict = syntheticOnly || findings.some((f) => f.startsWith('Manipulation'))
        ? 'refused' : claims.some((c) => c.status !== 'verified') || claims.length === 0
            ? 'insufficient-evidence' : 'usable-with-caution';
    return parseLabResearchDoc({
        id: text(id, 'research id'), createdAt: canonicalTime(createdAt, 'research createdAt'),
        ticker: symbol, syntheticOnly, advisoryOnly: true,
        documentIds: relevant.map((d) => d.id),
        perspectives: [
            { perspective: 'fundamental', observations: [
                `${analyses.flatMap((a) => a.mentions).filter((m) => m.ticker === symbol).length} registry mention(s) of ${symbol}.`,
                `${claims.filter((c) => c.status === 'verified').length} of ${claims.length} claim(s) verified against a primary source.`],
              basis: 'Deterministic extraction over permitted documents.' },
            { perspective: 'technical', observations: [
                `Lexicon sentiment: ${analyses.map((a) => a.sentiment).join(', ')} (heuristic).`,
                'No price series in the Lab; technical levels unavailable, never invented.'],
              basis: 'Sentiment heuristic only.' },
            { perspective: 'contrarian', observations: warnings.length
                ? warnings.map((w) => `Warning: ${w}`) : ['No manipulation/urgency warnings detected; absence is not evidence of quality.'],
              basis: 'Warning scan over the same documents.' },
        ],
        warnings, evidence: claims, criticVerdict, criticFindings: findings,
    });
}
function parseLabResearchDoc(value) {
    if (!isRecord(value)) fail('Lab research document must be an object.');
    rejectUnknown(value, ['id', 'createdAt', 'ticker', 'syntheticOnly', 'advisoryOnly', 'documentIds', 'perspectives', 'warnings', 'evidence', 'criticVerdict', 'criticFindings'], 'Lab research document');
    if (typeof value.syntheticOnly !== 'boolean' || value.advisoryOnly !== true) fail('Lab research document must record syntheticOnly and be advisoryOnly.');
    if (!['usable-with-caution', 'insufficient-evidence', 'refused'].includes(value.criticVerdict)) fail('Lab critic verdict is invalid.');
    return {
        id: text(value.id, 'research id'), createdAt: canonicalTime(value.createdAt, 'research createdAt'),
        ticker: text(value.ticker, 'research ticker').toUpperCase(),
        syntheticOnly: value.syntheticOnly, advisoryOnly: true,
        documentIds: textList(value.documentIds, 'research documentIds'),
        perspectives: listOf(value.perspectives, (p) => {
            if (!isRecord(p)) fail('Lab perspective must be an object.');
            rejectUnknown(p, ['perspective', 'observations', 'basis'], 'Lab perspective');
            if (!['fundamental', 'technical', 'contrarian'].includes(p.perspective)) fail('Lab perspective is invalid.');
            return { perspective: p.perspective, observations: textList(p.observations, 'perspective observations'), basis: text(p.basis, 'perspective basis') };
        }, 'perspectives'),
        warnings: Array.isArray(value.warnings) ? value.warnings.map((w) => text(w, 'research warning')) : fail('Lab research warnings must be a list.'),
        evidence: listOf(value.evidence, (e) => {
            if (!isRecord(e)) fail('Lab evidence must be an object.');
            rejectUnknown(e, ['claimValue', 'status', 'detail'], 'Lab evidence');
            if (!['verified', 'corroborated', 'unverified', 'refused'].includes(e.status)) fail('Lab evidence status is invalid.');
            return { claimValue: text(e.claimValue, 'evidence claim'), status: e.status, detail: text(e.detail, 'evidence detail') };
        }, 'evidence'),
        criticVerdict: value.criticVerdict,
        criticFindings: Array.isArray(value.criticFindings) ? value.criticFindings.map((f) => text(f, 'critic finding')) : fail('Lab critic findings must be a list.'),
    };
}
function parseLabVirtualPosition(value) {
    if (!isRecord(value)) fail('Lab virtual position must be an object.');
    rejectUnknown(value, ['id', 'ticker', 'quantity', 'entryPricePaise', 'currentPricePaise', 'ideaId'], 'Lab virtual position');
    if (!Number.isFinite(value.quantity) || value.quantity <= 0 || value.quantity > 1e9) fail('Virtual quantity must be positive and bounded.');
    if (!Number.isSafeInteger(value.entryPricePaise) || value.entryPricePaise < 0) fail('Virtual entryPricePaise must be non-negative integer paise.');
    if (value.currentPricePaise !== null && value.currentPricePaise !== undefined
        && (!Number.isSafeInteger(value.currentPricePaise) || value.currentPricePaise < 0)) {
        fail('Virtual currentPricePaise must be non-negative integer paise or null.');
    }
    if (value.ideaId !== null && value.ideaId !== undefined && typeof value.ideaId !== 'string') fail('Virtual ideaId must be a string or null.');
    return {
        id: text(value.id, 'virtual id'), ticker: text(value.ticker, 'virtual ticker').toUpperCase(),
        quantity: value.quantity, entryPricePaise: value.entryPricePaise,
        currentPricePaise: value.currentPricePaise ?? null,
        ideaId: value.ideaId ?? null,
    };
}
export function attributeLabVirtualPortfolio(positions) {
    const rows = positions.map((raw) => {
        const p = parseLabVirtualPosition(raw);
        const costPaise = Math.round(p.quantity * p.entryPricePaise);
        const valuePaise = p.currentPricePaise === null ? null : Math.round(p.quantity * p.currentPricePaise);
        return { ...p, costPaise, valuePaise,
            gainPaise: valuePaise === null ? null : valuePaise - costPaise,
            note: valuePaise === null ? 'No caller-supplied current price; value unavailable, never invented.' : 'Simulation with caller-supplied prices.' };
    });
    const priced = rows.filter((r) => r.valuePaise !== null);
    const unpriced = rows.filter((r) => r.valuePaise === null);
    return {
        simulation: true, rows,
        // Totals cover priced rows only, so cost = value - gain
        // always reconciles; unpriced cost is disclosed separately,
        // never silently folded into a total it cannot tie to.
        totalCostPaise: priced.reduce((s, r) => s + r.costPaise, 0),
        unpricedCount: unpriced.length,
        unpricedCostPaise: unpriced.reduce((s, r) => s + r.costPaise, 0),
        totalValuePaise: priced.length ? priced.reduce((s, r) => s + r.valuePaise, 0) : null,
        totalGainPaise: priced.length ? priced.reduce((s, r) => s + r.gainPaise, 0) : null,
        disclaimer: 'Virtual portfolio simulation only; no real holdings, orders or money movement.',
    };
}
function parseLabCostEntry(value) {
    if (!isRecord(value)) fail('Lab cost entry must be an object.');
    rejectUnknown(value, ['id', 'at', 'provider', 'model', 'promptTokens', 'completionTokens', 'costUsd', 'estimatedBeforeCallUsd'], 'Lab cost entry');
    for (const field of ['promptTokens', 'completionTokens']) {
        if (!Number.isSafeInteger(value[field]) || value[field] < 0) fail(`Cost ${field} must be a non-negative integer.`);
    }
    for (const field of ['costUsd', 'estimatedBeforeCallUsd']) {
        if (!Number.isFinite(value[field]) || value[field] < 0) fail(`Cost ${field} must be non-negative.`);
    }
    return {
        id: text(value.id, 'cost id'), at: canonicalTime(value.at, 'cost at'),
        provider: text(value.provider, 'cost provider'), model: text(value.model, 'cost model'),
        promptTokens: value.promptTokens, completionTokens: value.completionTokens,
        costUsd: value.costUsd, estimatedBeforeCallUsd: value.estimatedBeforeCallUsd,
    };
}
export function parseLabProviderGate(value) {
    if (!isRecord(value)) fail('Lab provider gate must be an object.');
    rejectUnknown(value, ['provider', 'ownerApprovedActivation', 'monthlySpendLimitUsd', 'keyEnvVar'], 'Lab provider gate');
    if (!['gemini', 'muse', 'claude', 'ollama', 'local-stub'].includes(value.provider)) fail('Lab provider is invalid.');
    if (typeof value.ownerApprovedActivation !== 'boolean') fail('Lab ownerApprovedActivation must be a boolean.');
    if (value.monthlySpendLimitUsd !== null
        && (!Number.isFinite(value.monthlySpendLimitUsd) || value.monthlySpendLimitUsd <= 0)) {
        fail('Lab monthlySpendLimitUsd must be positive or null.');
    }
    const keyEnvVar = value.keyEnvVar ?? null;
    const pinned = { gemini: 'GEMINI_API_KEY', muse: 'MODEL_API_KEY', claude: 'ANTHROPIC_API_KEY', ollama: null, 'local-stub': null }[value.provider];
    if (keyEnvVar !== pinned) fail(`Lab keyEnvVar for ${value.provider} must be ${pinned ?? 'null'}; foreign env-var names are refused.`);
    return {
        provider: value.provider, ownerApprovedActivation: value.ownerApprovedActivation,
        monthlySpendLimitUsd: value.monthlySpendLimitUsd, keyEnvVar,
    };
}
export function labCostStatus(gate, costLedger, estimatedUsd, atIso) {
    const parsed = gate ? parseLabProviderGate(gate) : null;
    if (estimatedUsd !== null && estimatedUsd !== undefined
        && (!Number.isFinite(estimatedUsd) || estimatedUsd < 0)) fail('Estimated cost must be finite and non-negative.');
    const entries = (costLedger ?? []).map(parseLabCostEntry);
    const atText = text(atIso, 'cost status at');
    if (!/^\d{4}-\d{2}-\d{2}([T ].*)?$/.test(atText) || Number.isNaN(Date.parse(atText))) fail('cost status at must be a valid date.');
    const month = atText.slice(0, 7);
    const spentUsd = entries.filter((e) => e.at.slice(0, 7) === month)
        .reduce((s, e) => s + e.costUsd, 0);
    if (parsed && (parsed.provider === 'ollama' || parsed.provider === 'local-stub')) {
        return { activationReady: true, spentUsd, remainingUsd: null,
            detail: 'Local provider; no paid activation, limit or key required. Loopback transport only.' };
    }
    if (!parsed || !parsed.ownerApprovedActivation) {
        return { activationReady: false, spentUsd, remainingUsd: null,
            detail: 'Paid activation off: owner activation, positive monthly limit and server-side key env var are all required. Selection alone never activates.' };
    }
    if (!parsed.monthlySpendLimitUsd || !parsed.keyEnvVar) {
        return { activationReady: false, spentUsd, remainingUsd: null,
            detail: 'Paid activation off: record a positive monthly spend limit and the key env-var name (never the key).' };
    }
    const remainingUsd = parsed.monthlySpendLimitUsd - spentUsd;
    if (estimatedUsd !== null && estimatedUsd !== undefined && estimatedUsd > remainingUsd) {
        return { activationReady: false, spentUsd, remainingUsd,
            detail: `Estimated USD ${estimatedUsd.toFixed(6)} exceeds remaining monthly limit USD ${remainingUsd.toFixed(6)}; call refused before any network attempt.` };
    }
    return { activationReady: true, spentUsd, remainingUsd,
        detail: `Owner-activated with monthly limit USD ${parsed.monthlySpendLimitUsd}; spent USD ${spentUsd.toFixed(6)} this month. Key is read server-side from ${parsed.keyEnvVar} only.` };
}
/* ---- Source consent records: capture, expiry, revocation,
   permitted uses, quarantine. Consent is required for licensed
   feeds, permitted RSS, official filings, official X API and
   Telegram; owner-provided and synthetic documents need none.
   Private Telegram chats and scraped content are never accepted,
   with or without a consent record. ---- */
export const LAB_CONSENT_SOURCE_KINDS = [...CONSENT_KINDS];
export const LAB_PERMITTED_USES = ['ingestion', 'research-analysis', 'ai-commentary'];
export const LAB_PERMITTED_USE_LABELS = {
    ingestion: 'ingestion into the Lab',
    'research-analysis': 'research analysis',
    'ai-commentary': 'AI commentary (external transmission)',
};
export function parseLabConsent(value, { allowLegacyChatType = false } = {}) {
    if (!isRecord(value)) fail('Lab consent must be an object.');
    rejectUnknown(value, ['id', 'sourceKind', 'scopeId', 'consentedBy', 'recordedAt', 'expiresAt', 'permittedUses', 'evidence', 'status', 'revokedAt', 'revocationReason', 'chatType'], 'Lab consent');
    if (!CONSENT_KINDS.includes(value.sourceKind)) {
        fail(`Consent source kind "${String(value.sourceKind)}" is invalid; consent covers licensed-feed, rss-permitted, official-filing, x-api-permitted and telegram-consent only.`);
    }
    const recordedAt = canonicalTime(value.recordedAt, 'consent recordedAt');
    const expiresAt = canonicalTime(value.expiresAt, 'consent expiresAt');
    if (expiresAt <= recordedAt) fail('Consent expiresAt must be after recordedAt; indefinite or already-expired consent is refused.');
    if (!Array.isArray(value.permittedUses) || value.permittedUses.length === 0) {
        fail('Consent permittedUses must be a non-empty list; consent with no permitted use authorizes nothing and is refused.');
    }
    const permittedUses = [];
    for (const use of value.permittedUses) {
        if (!LAB_PERMITTED_USES.includes(use)) fail(`Consent permitted use "${String(use)}" is unknown; refused rather than guessed.`);
        if (permittedUses.includes(use)) fail(`Consent permitted use "${use}" is duplicated.`);
        permittedUses.push(use);
    }
    if (!['active', 'revoked'].includes(value.status)) fail('Consent status must be active or revoked.');
    let revokedAt = null;
    let revocationReason = null;
    if (value.status === 'revoked') {
        revokedAt = canonicalTime(value.revokedAt, 'consent revokedAt');
        if (revokedAt < recordedAt) fail('Consent revokedAt cannot precede recordedAt.');
        revocationReason = refuseCredentialValue(text(value.revocationReason, 'consent revocationReason'), 'consent revocationReason');
    } else if (value.revokedAt != null || value.revocationReason != null) {
        fail('An active consent cannot carry revocation fields; provenance refused.');
    }
    return {
        id: text(value.id, 'consent id'), sourceKind: value.sourceKind,
        scopeId: refuseCredentialValue(text(value.scopeId, 'consent scopeId'), 'consent scopeId'),
        consentedBy: refuseCredentialValue(text(value.consentedBy, 'consent consentedBy'), 'consent consentedBy'),
        recordedAt, expiresAt, permittedUses,
        evidence: refuseCredentialValue(text(value.evidence, 'consent evidence'), 'consent evidence'),
        status: value.status, revokedAt, revocationReason,
        chatType: parseChatType(value.chatType, value.sourceKind, 'Lab consent', { allowLegacyChatType }),
    };
}
export function createLabConsent(input) {
    if (!isRecord(input)) fail('Lab consent must be an object.');
    rejectUnknown(input, ['id', 'sourceKind', 'scopeId', 'consentedBy', 'recordedAt', 'expiresAt', 'permittedUses', 'evidence', 'chatType'], 'Lab consent');
    return parseLabConsent({ ...input, status: 'active', revokedAt: null, revocationReason: null });
}
/** Derived state at an instant; expiry is never a stored mutation. */
export function labConsentState(consent, atIso) {
    const parsed = parseLabConsent(consent, { allowLegacyChatType: true });
    const at = canonicalTime(atIso, 'consent state at');
    if (parsed.status === 'revoked' && at >= parsed.revokedAt) return 'revoked';
    if (at < parsed.recordedAt) return 'not-yet-effective';
    if (at >= parsed.expiresAt) return 'expired';
    return 'active';
}
export function assertLabConsentUsable(consent, { sourceKind, scopeId, use, at }) {
    if (!consent) fail('No linked source consent record; ingestion is refused until consent is captured.');
    const parsed = parseLabConsent(consent, { allowLegacyChatType: true });
    if (!telegramChatTypeProven(parsed)) {
        fail('Telegram consent does not prove a group/supergroup/channel chat type (private or undeclared); refused and quarantined.');
    }
    if (sourceKind !== undefined && parsed.sourceKind !== sourceKind) {
        fail(`Consent covers ${parsed.sourceKind}, not ${sourceKind}; refused.`);
    }
    if (scopeId !== undefined && parsed.scopeId !== scopeId) {
        fail(`Consent scope "${parsed.scopeId}" does not cover "${scopeId}"; refused.`);
    }
    const state = labConsentState(parsed, at);
    if (state === 'revoked') fail(`Consent for ${parsed.sourceKind} scope "${parsed.scopeId}" was revoked at ${parsed.revokedAt} (${parsed.revocationReason}); refused.`);
    if (state === 'expired') fail(`Consent for ${parsed.sourceKind} scope "${parsed.scopeId}" expired at ${parsed.expiresAt}; record renewed consent before ingesting.`);
    if (state === 'not-yet-effective') fail(`Consent for ${parsed.sourceKind} scope "${parsed.scopeId}" is not effective until ${parsed.recordedAt}; refused.`);
    if (use !== undefined && !parsed.permittedUses.includes(use)) {
        fail(`Consent for ${parsed.sourceKind} scope "${parsed.scopeId}" does not permit ${LAB_PERMITTED_USE_LABELS[use] ?? use}; permitted uses: ${parsed.permittedUses.map((u) => LAB_PERMITTED_USE_LABELS[u]).join(', ')}.`);
    }
    return parsed;
}
function validateDocumentConsentHistory(doc, consentById) {
    if (!CONSENT_KINDS.includes(doc.sourceKind)) return;
    if (doc.consentId === null) return; // legacy: parses, quarantined from new use
    const consent = consentById.get(doc.consentId);
    if (!consent) fail(`Lab document "${doc.id}" links consent "${doc.consentId}" that is not persisted; provenance refused.`);
    if (consent.sourceKind !== doc.sourceKind) fail(`Lab document "${doc.id}" consent covers ${consent.sourceKind}, not ${doc.sourceKind}; provenance refused.`);
    if (doc.scopeId !== consent.scopeId) fail(`Lab document "${doc.id}" scope does not match its consent scope; provenance refused.`);
    if (doc.sourceKind === 'telegram-consent'
        && (!telegramChatTypeProven(doc) || !telegramChatTypeProven(consent)
            || doc.chatType !== consent.chatType)) {
        return; // legacy/unproven chat type: parses, quarantined from every use
    }
    if (doc.ingestedAt !== null) {
        // Ingestion must have happened while consent was live and
        // permitted ingestion; later revocation/expiry quarantines
        // the document but does not rewrite this history.
        assertLabConsentUsable(consent, {
            sourceKind: doc.sourceKind, scopeId: doc.scopeId, use: 'ingestion', at: doc.ingestedAt,
        });
    }
}
function validateDocumentConsentForAppend(doc, consentById, now) {
    if (!CONSENT_KINDS.includes(doc.sourceKind)) return;
    if (doc.consentId === null) {
        fail(`Source kind "${doc.sourceKind}" requires a linked source consent record; capture consent first — a free-text evidence note alone no longer authorizes ingestion.`);
    }
    if (doc.ingestedAt === null) fail('Consent-linked Lab documents must record ingestedAt so consent validity at ingestion can be verified.');
    const consent = consentById.get(doc.consentId);
    if (!consent) fail(`Linked consent "${doc.consentId}" is not recorded; capture consent before ingesting.`);
    if (doc.sourceKind === 'telegram-consent' && doc.chatType !== consent.chatType) {
        fail(`Telegram document chatType "${String(doc.chatType)}" does not match its consent chatType "${String(consent.chatType)}"; refused.`);
    }
    assertLabConsentUsable(consent, {
        sourceKind: doc.sourceKind, scopeId: doc.scopeId, use: 'ingestion', at: doc.ingestedAt,
    });
    // Append time is judged too: backdating ingestedAt into a
    // window before revocation/expiry cannot bypass quarantine.
    assertLabConsentUsable(consent, {
        sourceKind: doc.sourceKind, scopeId: doc.scopeId, use: 'ingestion', at: now,
    });
}
function validateResearchConsent(research, docById, consentById, { allowLegacy, now = null }) {
    for (const documentId of research.documentIds) {
        const doc = docById.get(documentId);
        if (!doc || !CONSENT_KINDS.includes(doc.sourceKind)) continue;
        if (doc.consentId === null) {
            if (allowLegacy) continue;
            fail(`Document "${doc.id}" has no linked source consent record (legacy evidence note only); it is quarantined from new research until re-ingested under recorded consent.`);
        }
        const consent = consentById.get(doc.consentId);
        if (!consent) fail(`Document "${doc.id}" links consent "${doc.consentId}" that is not persisted; provenance refused.`);
        if (doc.sourceKind === 'telegram-consent'
            && (!telegramChatTypeProven(doc) || !telegramChatTypeProven(consent)
                || doc.chatType !== consent.chatType)) {
            if (allowLegacy) continue; // historical: parses, quarantined
            fail(`Document "${doc.id}" does not prove a consented Telegram group/supergroup/channel chat type; it is quarantined from new research.`);
        }
        assertLabConsentUsable(consent, {
            sourceKind: doc.sourceKind, scopeId: doc.scopeId,
            use: 'research-analysis', at: research.createdAt,
        });
        if (now !== null) {
            // Backdating createdAt before revocation/expiry cannot
            // bypass quarantine at append time.
            assertLabConsentUsable(consent, {
                sourceKind: doc.sourceKind, scopeId: doc.scopeId,
                use: 'research-analysis', at: now,
            });
        }
    }
}
/**
 * Consent state of one document at an instant, for display and
 * quarantine decisions. Revoked/expired/missing consent keeps the
 * document for provenance but excludes it from new research/AI.
 */
export function labDocumentConsentState(records, document, atIso) {
    const doc = parseLabDocument(document, { allowLegacyChatType: true });
    const at = canonicalTime(atIso, 'document consent state at');
    if (!CONSENT_KINDS.includes(doc.sourceKind)) {
        return { state: 'not-required', consentId: null, detail: 'Owner-provided/synthetic document; no source consent required.' };
    }
    if (doc.consentId === null) {
        return { state: 'missing', consentId: null, detail: 'No linked consent record (legacy evidence note only); quarantined from new research/AI until re-ingested under recorded consent.' };
    }
    const consent = (records.consents ?? []).find((c) => c.id === doc.consentId);
    if (!consent) {
        return { state: 'missing', consentId: doc.consentId, detail: `Linked consent "${doc.consentId}" is not recorded; quarantined.` };
    }
    if (doc.sourceKind === 'telegram-consent'
        && (!telegramChatTypeProven(doc) || !telegramChatTypeProven(consent)
            || doc.chatType !== consent.chatType)) {
        return { state: 'quarantined', consentId: consent.id, detail: 'Telegram chat type is private, undeclared or mismatched with consent; quarantined from new research/AI, retained for provenance only.' };
    }
    const state = labConsentState(consent, at);
    const detail = state === 'active'
        ? `Consent active for scope "${consent.scopeId}" until ${consent.expiresAt}; permitted uses: ${consent.permittedUses.map((u) => LAB_PERMITTED_USE_LABELS[u]).join(', ')}.`
        : state === 'revoked'
            ? `Consent revoked at ${consent.revokedAt} (${consent.revocationReason}); document retained for provenance only, quarantined from new research/AI.`
            : state === 'expired'
                ? `Consent expired at ${consent.expiresAt}; document retained for provenance only, quarantined from new research/AI until consent is renewed and the document re-ingested.`
                : `Consent not effective until ${consent.recordedAt}; quarantined.`;
    return { state, consentId: consent.id, detail };
}
/**
 * Quarantine state of one document for one use at an instant:
 * null when usable, otherwise the distinct reason and the exact
 * resolution path. Resolution is always record/renew consent
 * first, then re-ingest the document under it as a new record —
 * the quarantined original is retained for provenance, never
 * deleted and never silently relinked to a consent it was not
 * ingested under. Private Telegram content has no resolution.
 */
export function labDocumentQuarantine(records, document, atIso, use = 'research-analysis') {
    const doc = parseLabDocument(document, { allowLegacyChatType: true });
    const at = canonicalTime(atIso, 'document quarantine at');
    if (!LAB_PERMITTED_USES.includes(use)) fail(`Lab permitted use "${String(use)}" is unknown; refused rather than guessed.`);
    const useLabel = LAB_PERMITTED_USE_LABELS[use];
    if (!CONSENT_KINDS.includes(doc.sourceKind)) return null;
    const reingest = 'then re-ingest this document under the new consent as a new record '
        + '(the quarantined original stays retained for provenance and is never deleted or relinked). '
        + 'Until then, remove it from research: do not cite it, and build new research only from usable documents.';
    if (doc.consentId === null) {
        return {
            documentId: doc.id, state: 'legacy-unlinked', use,
            reason: `"${doc.title}" was ingested before consent records existed (free-text evidence note only), so no active linked consent authorizes ${useLabel}.`,
            resolution: `Record a source consent for ${doc.sourceKind} permitting ingestion and ${useLabel}, ${reingest}`,
            actions: ['record-consent', 're-ingest-document', 'remove-from-research'],
        };
    }
    const consent = (records.consents ?? []).find((c) => c.id === doc.consentId);
    if (!consent) {
        return {
            documentId: doc.id, state: 'consent-not-recorded', use,
            reason: `"${doc.title}" links consent "${doc.consentId}", which is not recorded, so ${useLabel} cannot be authorized.`,
            resolution: `Record a source consent for ${doc.sourceKind} permitting ingestion and ${useLabel}, ${reingest}`,
            actions: ['record-consent', 're-ingest-document', 'remove-from-research'],
        };
    }
    if (consent.sourceKind !== doc.sourceKind || doc.scopeId !== consent.scopeId) {
        return {
            documentId: doc.id, state: 'consent-mismatch', use,
            reason: `"${doc.title}" scope/kind (${doc.sourceKind}, "${String(doc.scopeId)}") does not match its linked consent (${consent.sourceKind}, "${consent.scopeId}"); fail closed.`,
            resolution: `Record a source consent that actually covers this document's source and scope, permitting ingestion and ${useLabel}, ${reingest}`,
            actions: ['record-consent', 're-ingest-document', 'remove-from-research'],
        };
    }
    if (doc.sourceKind === 'telegram-consent'
        && (!telegramChatTypeProven(doc) || !telegramChatTypeProven(consent)
            || doc.chatType !== consent.chatType)) {
        const privateChat = doc.chatType === 'private' || consent.chatType === 'private';
        return {
            documentId: doc.id, state: 'telegram-chat-type-unproven', use,
            reason: privateChat
                ? `"${doc.title}" is from a private Telegram chat; private chats are refused with or without consent.`
                : `"${doc.title}" does not prove a consented Telegram group/supergroup/channel chat type matching its consent, so ${useLabel} is refused.`,
            resolution: privateChat
                ? 'No resolution: private Telegram content can never be used. It is retained for provenance only; remove it from research and do not cite it.'
                : 'Only if this is truly a group, supergroup or channel chat: record consent declaring that chat type, '
                    + `then re-ingest this document under it declaring the same chat type. ${reingest}`,
            actions: privateChat
                ? ['remove-from-research']
                : ['record-consent', 're-ingest-document', 'remove-from-research'],
        };
    }
    const state = labConsentState(consent, at);
    if (state === 'revoked') {
        return {
            documentId: doc.id, state: 'revoked', use,
            reason: `Consent for ${consent.sourceKind} scope "${consent.scopeId}" was revoked at ${consent.revokedAt} (${consent.revocationReason}); "${doc.title}" is quarantined from ${useLabel}.`,
            resolution: `If consent is genuinely re-granted, record a new source consent for this scope permitting ingestion and ${useLabel}, ${reingest}`,
            actions: ['record-consent', 're-ingest-document', 'remove-from-research'],
        };
    }
    if (state === 'expired') {
        return {
            documentId: doc.id, state: 'expired', use,
            reason: `Consent for ${consent.sourceKind} scope "${consent.scopeId}" expired at ${consent.expiresAt}; "${doc.title}" is quarantined from ${useLabel}.`,
            resolution: `Record renewed consent for this scope permitting ingestion and ${useLabel}, ${reingest}`,
            actions: ['record-consent', 're-ingest-document', 'remove-from-research'],
        };
    }
    if (state === 'not-yet-effective') {
        return {
            documentId: doc.id, state: 'not-yet-effective', use,
            reason: `Consent for ${consent.sourceKind} scope "${consent.scopeId}" is not effective until ${consent.recordedAt}; "${doc.title}" is quarantined from ${useLabel} until then.`,
            resolution: `Wait until the consent is effective, ${reingest}`,
            actions: ['re-ingest-document', 'remove-from-research'],
        };
    }
    if (!consent.permittedUses.includes(use)) {
        return {
            documentId: doc.id, state: 'use-not-permitted', use,
            reason: `Active consent for ${consent.sourceKind} scope "${consent.scopeId}" permits ${consent.permittedUses.map((u) => LAB_PERMITTED_USE_LABELS[u]).join(', ')}, not ${useLabel}; "${doc.title}" is quarantined from that use.`,
            resolution: `Revoke the current consent (or wait for it to expire at ${consent.expiresAt}), record a replacement consent permitting ingestion and ${useLabel}, ${reingest}`,
            actions: ['record-consent', 're-ingest-document', 'remove-from-research'],
        };
    }
    return null;
}
/** Quarantined documents with reason + resolution, for display. */
export function quarantinedLabDocuments(records, atIso, use = 'research-analysis') {
    const at = canonicalTime(atIso, 'quarantined documents at');
    return (records.documents ?? [])
        .map((document) => ({ document, quarantine: labDocumentQuarantine(records, document, at, use) }))
        .filter((entry) => entry.quarantine !== null);
}
/** Documents usable for a new use at an instant (quarantine filter). */
export function usableLabDocuments(records, atIso, use = 'research-analysis') {
    const at = canonicalTime(atIso, 'usable documents at');
    return (records.documents ?? [])
        .filter((doc) => labDocumentQuarantine(records, doc, at, use) === null);
}
export function recordLabConsent(storage, consent, nowIso = new Date().toISOString()) {
    return append(storage, 'consents', createLabConsent(consent), nowIso);
}
/**
 * Revoke a consent atomically (compare-and-swap like append).
 * Already-ingested documents are retained and quarantined, never
 * deleted. Re-revoking with identical details is an idempotent
 * no-op; a different revocation of the same consent is refused.
 */
export function revokeLabConsent(storage, { consentId, revokedAt, reason }, nowIso = new Date().toISOString()) {
    const id = text(consentId, 'consent id');
    const at = canonicalTime(revokedAt, 'consent revokedAt');
    const why = text(reason, 'consent revocationReason');
    if (at > canonicalTime(nowIso, 'revocation at')) fail('Consent revokedAt is in the future; future-dated revocation is refused.');
    for (let attempt = 0; attempt < 5; attempt += 1) {
        const cached = cachedLabEntry(storage);
        const current = cached.records.consents ?? [];
        const existing = current.find((c) => c.id === id);
        if (!existing) fail(`Consent "${id}" is not recorded; nothing to revoke.`);
        if (existing.status === 'revoked') {
            if (existing.revokedAt === at && existing.revocationReason === why) return cached.records;
            fail(`Consent "${id}" was already revoked at ${existing.revokedAt} (${existing.revocationReason}).`);
        }
        const revoked = parseLabConsent({ ...existing, status: 'revoked', revokedAt: at, revocationReason: why }, { allowLegacyChatType: true });
        const consents = current.map((c) => (c.id === id ? revoked : c));
        const next = freezeRecords({ ...cached.records, consents });
        if (commitLabRecords(storage, cached, next) !== null) {
            cached.index.byId.set(id, { key: 'consents', record: revoked });
            cached.index.consentById.set(id, revoked);
            return next;
        }
    }
    return fail('Lab records changed concurrently on every consent revocation attempt; retry the revocation.');
}
export function appendLabRecord(storage, key, record, nowIso = new Date().toISOString()) {
    if (!['documents', 'researchDocs', 'virtualPositions', 'costLedger'].includes(key)) fail(`Lab collection "${key}" is not appendable.`);
    return append(storage, key, record, nowIso);
}
/**
 * Registry upsert, incremental and atomic like append: only the
 * one entry is validated — O(registry), never O(history) — and the
 * commit is compare-and-swap, so a concurrent append is merged
 * onto rather than overwritten. Replacing company/aliases cannot
 * invalidate persisted records: ideas and research docs reference
 * the ticker, and a user entry's synthetic flag is always false,
 * so their recorded syntheticOnly stays correct. Re-upserting an
 * identical entry is an idempotent no-op (no write).
 */
export function upsertLabRegistryEntry(storage, entry) {
    const clean = parseLabRegistry([entry])[0];
    for (let attempt = 0; attempt < 5; attempt += 1) {
        const cached = cachedLabEntry(storage);
        const current = cached.records.registry ?? [];
        const existing = current.find((e) => e.ticker === clean.ticker);
        if (existing && JSON.stringify(existing) === JSON.stringify(clean)) {
            return cached.records;
        }
        const registry = [...current.filter((e) => e.ticker !== clean.ticker), clean]
            .sort((a, b) => a.ticker.localeCompare(b.ticker));
        const next = freezeRecords({ ...cached.records, registry });
        if (commitLabRecords(storage, cached, next) !== null) return next;
    }
    return fail('Lab records changed concurrently on every registry upsert attempt; retry the upsert.');
}
/**
 * Provider-gate set, incremental and atomic like append: only the
 * gate is validated (O(1)), the commit is compare-and-swap so a
 * concurrent append survives, and re-setting an identical gate is
 * an idempotent no-op (no write).
 */
export function setLabProviderGate(storage, gate) {
    const clean = parseLabProviderGate(gate);
    for (let attempt = 0; attempt < 5; attempt += 1) {
        const cached = cachedLabEntry(storage);
        if (cached.records.providerGate
            && JSON.stringify(cached.records.providerGate) === JSON.stringify(clean)) {
            return cached.records;
        }
        const next = freezeRecords({ ...cached.records, providerGate: clean });
        if (commitLabRecords(storage, cached, next) !== null) return next;
    }
    return fail('Lab records changed concurrently on every provider-gate attempt; retry.');
}
export function effectiveLabRegistry(records) {
    return [...REGISTRY, ...(records.registry ?? [])];
}
