import { Buffer } from 'node:buffer';
import { createHash, randomUUID } from 'node:crypto';
import {
    closeSync,
    fsyncSync,
    mkdirSync,
    openSync,
    readFileSync,
    renameSync,
    rmSync,
    writeSync,
} from 'node:fs';
import { dirname, isAbsolute } from 'node:path';

import { canonicalJson } from './backtesting-run.mjs';

/**
 * Research provenance server boundary (Mission R closure, P1).
 *
 * Reachable paths added here, all loopback dashboard API only:
 * - Source adapters: owner-uploaded documents, official filings,
 *   permitted RSS, and consent-bound X/Telegram payloads are mapped
 *   through the real `@pfo/market-intelligence` adapters (consent
 *   verified before any mapping; private Telegram chats refused;
 *   no fetching, scraping or paid activation happens here — the
 *   caller supplies the already-obtained payload).
 * - Provenance assessment: duplicate / freshness / instrument
 *   mapping / currency labelling via `@pfo/research`
 *   `assessSourceProvenance`, with explicit caller policy.
 * - Thesis/watchlist: the `@pfo/research` watchlist (attributed
 *   reason, append-only thesis revisions, staleness summary) with
 *   checksummed atomic file persistence across restarts.
 *
 * Advisory only: nothing here recommends, rates, targets a price
 * or places any order. Live trading stays disabled.
 */

export const RESEARCH_BODY_LIMIT_BYTES = 4 * 1024 * 1024;
export const WATCHLIST_STATE_VERSION = 1;
const MAX_WATCHLIST_STATE_BYTES = 16 * 1024 * 1024;

function fail(message, statusCode = 400) {
    const error = new Error(message);
    error.statusCode = statusCode;
    throw error;
}

function isPlainObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requirePlainObject(value, label) {
    if (!isPlainObject(value)) fail(`${label} must be a JSON object.`);
    return value;
}

function requireExactKeys(value, keys, label) {
    const actual = Object.keys(value).sort().join(',');
    const expected = [...keys].sort().join(',');
    if (actual !== expected) fail(`${label} must contain exactly these keys: ${expected}.`);
}

function requireAllowedKeys(value, required, optional, label) {
    const allowed = new Set([...required, ...optional]);
    for (const key of Object.keys(value)) {
        if (!allowed.has(key))
            fail(`${label} has unknown field '${key}'; refused rather than ignored.`);
    }
    for (const key of required) {
        if (!Object.hasOwn(value, key)) fail(`${label} is missing required field '${key}'.`);
    }
}

/**
 * Map one caller-supplied source payload through the permitted
 * source adapters. `adapter` selects the adapter; consent-bearing
 * adapters require the consent record and fail closed without a
 * live, in-scope consent permitting ingestion.
 */
export async function ingestResearchSourceDocuments(body) {
    requirePlainObject(body, 'Research source ingestion');
    requireAllowedKeys(
        body,
        ['adapter'],
        [
            'document',
            'consent',
            'scopeId',
            'at',
            'xml',
            'idPrefix',
            'sourceLabel',
            'payload',
            'accountScope',
            'updates',
            'consents',
        ],
        'Research source ingestion',
    );
    const mi = await import('../../packages/market-intelligence/dist/index.js');
    switch (body.adapter) {
        case 'owner-document': {
            requireExactKeys(body, ['adapter', 'document'], 'Owner-document ingestion');
            const doc = requirePlainObject(body.document, 'document');
            requireExactKeys(
                doc,
                ['id', 'sourceLabel', 'publishedAt', 'title', 'body'],
                'Uploaded document',
            );
            return { documents: [mi.ingestOwnerDocument(doc)] };
        }
        case 'official-filing': {
            requireExactKeys(
                body,
                ['adapter', 'document', 'consent', 'scopeId', 'at'],
                'Official-filing ingestion',
            );
            const doc = requirePlainObject(body.document, 'document');
            requireExactKeys(
                doc,
                ['id', 'sourceLabel', 'publishedAt', 'title', 'body'],
                'Filing document',
            );
            return {
                documents: [
                    mi.ingestOfficialFiling({
                        ...doc,
                        consent: body.consent,
                        scopeId: body.scopeId,
                        at: body.at,
                    }),
                ],
            };
        }
        case 'rss-permitted': {
            requireExactKeys(
                body,
                ['adapter', 'xml', 'idPrefix', 'sourceLabel', 'consent', 'scopeId', 'at'],
                'RSS ingestion',
            );
            if (typeof body.xml !== 'string')
                fail('xml must be the feed body string; this server never fetches feeds.');
            return {
                documents: mi.parsePermittedRssFeed(body.xml, {
                    idPrefix: body.idPrefix,
                    sourceLabel: body.sourceLabel,
                    consent: body.consent,
                    scopeId: body.scopeId,
                    at: body.at,
                }),
            };
        }
        case 'x-api-permitted': {
            requireExactKeys(
                body,
                ['adapter', 'payload', 'consent', 'accountScope', 'at'],
                'X ingestion',
            );
            return {
                documents: mi.mapXApiDocuments(body.payload, {
                    consent: body.consent,
                    accountScope: body.accountScope,
                    at: body.at,
                }),
            };
        }
        case 'telegram-consent': {
            requireExactKeys(body, ['adapter', 'updates', 'consents', 'at'], 'Telegram ingestion');
            return {
                documents: mi.mapTelegramBotDocuments(body.updates, {
                    consents: body.consents,
                    at: body.at,
                }),
            };
        }
        default:
            fail(
                `Unknown research source adapter '${String(body.adapter)}'; permitted adapters are owner-document, official-filing, rss-permitted, x-api-permitted and telegram-consent. Scraped or unknown-provenance sources are refused.`,
            );
    }
}

/** Duplicate/freshness/instrument-mapping/currency assessment. */
export async function assessResearchProvenance(body) {
    requirePlainObject(body, 'Research provenance assessment');
    requireExactKeys(
        body,
        ['documents', 'instrumentMappings', 'policy'],
        'Research provenance assessment',
    );
    if (!Array.isArray(body.documents)) fail('documents must be an array.');
    if (!Array.isArray(body.instrumentMappings)) fail('instrumentMappings must be an array.');
    requirePlainObject(body.policy, 'policy');
    const research = await import('../../packages/research/dist/index.js');
    return research.assessSourceProvenance(body.documents, body.instrumentMappings, body.policy);
}

function checksum(payload) {
    return createHash('sha256').update(canonicalJson(payload), 'utf8').digest('hex');
}

/**
 * Persistent watchlist store. State is the strict `@pfo/research`
 * watchlist document, checksummed and atomically rewritten on
 * every mutation; a corrupt/tampered file refuses to load.
 * Without a file path the store is in-memory only.
 */
export function createResearchWatchlistStore(filePath = null) {
    if (filePath !== null && (typeof filePath !== 'string' || !isAbsolute(filePath))) {
        throw new Error('Research watchlist state path must be an absolute path.');
    }
    let watchlist = null; // lazily initialised from disk / empty
    let poisoned = null;

    async function research() {
        return import('../../packages/research/dist/index.js');
    }
    async function load() {
        if (watchlist !== null) return watchlist;
        const lib = await research();
        if (filePath === null) {
            watchlist = lib.emptyWatchlist();
            return watchlist;
        }
        let serialized;
        try {
            serialized = readFileSync(filePath, 'utf8');
        } catch (error) {
            if (error && error.code === 'ENOENT') {
                watchlist = lib.emptyWatchlist();
                return watchlist;
            }
            throw error;
        }
        if (Buffer.byteLength(serialized, 'utf8') > MAX_WATCHLIST_STATE_BYTES) {
            fail('Research watchlist state file exceeds the safety cap; refusing to load it.', 500);
        }
        let document;
        try {
            document = JSON.parse(serialized);
        } catch {
            fail(
                'Research watchlist state file is not valid JSON; refusing to discard it silently.',
                500,
            );
        }
        if (
            !isPlainObject(document) ||
            Object.keys(document).sort().join(',') !== 'checksum,version,watchlist'
        ) {
            fail('Research watchlist state file has unexpected fields; refusing to load it.', 500);
        }
        if (document.version !== WATCHLIST_STATE_VERSION) {
            fail(
                `Research watchlist state version ${String(document.version)} is not supported.`,
                500,
            );
        }
        const payload = { version: document.version, watchlist: document.watchlist };
        if (document.checksum !== checksum(payload)) {
            fail(
                'Research watchlist state checksum mismatch: file modified or corrupted; refusing to serve tampered research state.',
                500,
            );
        }
        // Strict parse rebuilds every thesis from its claims.
        watchlist = lib.parseWatchlist(document.watchlist);
        return watchlist;
    }
    function persist(next) {
        if (filePath === null) return;
        const payload = { version: WATCHLIST_STATE_VERSION, watchlist: next };
        const serialized = JSON.stringify({ ...payload, checksum: checksum(payload) });
        if (Buffer.byteLength(serialized, 'utf8') > MAX_WATCHLIST_STATE_BYTES) {
            fail('Research watchlist state exceeds the safety cap; refusing to persist.', 500);
        }
        mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 });
        const temporary = `${filePath}.${randomUUID()}.tmp`;
        try {
            const handle = openSync(temporary, 'wx', 0o600);
            try {
                writeSync(handle, serialized, 'utf8');
                fsyncSync(handle);
            } finally {
                closeSync(handle);
            }
            renameSync(temporary, filePath);
        } finally {
            rmSync(temporary, { force: true });
        }
    }
    async function mutate(update) {
        if (poisoned !== null) fail(poisoned, 500);
        const current = await load();
        const next = update(current);
        try {
            persist(next);
        } catch (error) {
            poisoned =
                'Research watchlist state could not be persisted; further mutations are refused so ' +
                `memory cannot diverge silently from disk. Cause: ${error instanceof Error ? error.message : 'unknown'}`;
            fail(poisoned, 500);
        }
        watchlist = next;
        return next;
    }
    return {
        async get() {
            return load();
        },
        async addEntry(input) {
            requirePlainObject(input, 'Watchlist entry');
            const lib = await research();
            return mutate((current) => lib.addWatchlistEntry(current, input));
        },
        async appendThesis(entryId, input) {
            requirePlainObject(input, 'Thesis revision');
            const lib = await research();
            return mutate((current) => lib.appendThesisRevision(current, entryId, input));
        },
        async archive(entryId, input) {
            requirePlainObject(input, 'Watchlist archive');
            requireExactKeys(input, ['archivedAt', 'archiveReason'], 'Watchlist archive');
            const lib = await research();
            return mutate((current) =>
                lib.archiveWatchlistEntry(current, entryId, input.archivedAt, input.archiveReason),
            );
        },
        async summary(policy) {
            requirePlainObject(policy, 'Watchlist staleness policy');
            requireExactKeys(policy, ['now', 'maxThesisAgeDays'], 'Watchlist staleness policy');
            const lib = await research();
            return lib.summarizeWatchlist(await load(), policy);
        },
    };
}
