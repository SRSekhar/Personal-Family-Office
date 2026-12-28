import { createHash } from 'node:crypto';

/**
 * Research source provenance assessment (Mission R closure, P1).
 *
 * Source adapters (owner-uploaded documents, official filings,
 * permitted RSS, consent-bound X/Telegram) live in
 * `@pfo/market-intelligence`; claim provenance lives in
 * `./provenance.ts`. What neither answered for a set of ingested
 * documents was: is this the same document twice, how old is it,
 * which instrument does it actually map to, and in what currency
 * are its amounts stated? This module answers those four questions
 * deterministically and fail-closed:
 *
 * - Duplicate: documents whose normalised title+body hash matches
 *   an earlier document are flagged `duplicateOf` that document.
 *   Nothing is deleted or merged; the caller decides.
 * - Freshness: age is measured against an explicit caller `asOf`
 *   and an explicit `maxAgeDays` policy. No freshness window is
 *   defaulted. Future-dated publication is flagged, never treated
 *   as fresh.
 * - Instrument mapping: caller-supplied mappings bind tickers,
 *   company names and aliases to instrument ids. A name/alias that
 *   maps to two instruments is ambiguous and is reported as such
 *   rather than guessed; a document mentioning no mapped name maps
 *   to no instrument.
 * - Currency: currency markers in the text (₹/Rs/INR, $/USD,
 *   €/EUR, £/GBP) are reported as observed. A document with no
 *   marker has unknown currency — never assumed INR — and a
 *   document whose observed currencies exclude the caller's
 *   explicit `expectedCurrency` is flagged as a mismatch.
 *
 * Nothing here fetches, scrapes, recommends or trades. It only
 * labels evidence so research built on it can cite its limits.
 */

export interface ResearchSourceDocument {
    readonly id: string;
    readonly sourceKind: string;
    readonly sourceLabel: string;
    readonly publishedAt: string;
    readonly title: string;
    readonly body: string;
    readonly permissionEvidence?: string | null;
    readonly consentId?: string | null;
    readonly scopeId?: string | null;
    readonly ingestedAt?: string | null;
    readonly synthetic?: boolean;
}

export interface InstrumentMapping {
    readonly instrumentId: string;
    readonly ticker: string;
    readonly companyName: string;
    readonly aliases?: readonly string[];
}

export interface SourceProvenancePolicy {
    /** Evaluation instant (canonical ISO timestamp), explicit. */
    readonly asOf: string;
    /** Maximum acceptable document age in days; explicit, no default. */
    readonly maxAgeDays: number;
    /** Currency the caller expects amounts in, e.g. 'INR'; explicit. */
    readonly expectedCurrency: string;
}

export type DocumentFreshness = 'fresh' | 'stale' | 'future-dated';

export interface DocumentProvenanceAssessment {
    readonly documentId: string;
    readonly sourceKind: string;
    readonly sourceLabel: string;
    readonly publishedAt: string;
    readonly contentDigest: string;
    /** Earlier document id with identical normalised content, or null. */
    readonly duplicateOf: string | null;
    readonly freshness: DocumentFreshness;
    readonly ageDays: number | null;
    /** Instruments unambiguously mentioned, sorted. */
    readonly instrumentIds: readonly string[];
    /** Names/aliases mentioned that map to more than one instrument. */
    readonly ambiguousMentions: readonly string[];
    /** Currencies observed in the text, sorted; empty means unknown. */
    readonly observedCurrencies: readonly string[];
    readonly currencyStatus: 'matches-expected' | 'mismatch' | 'unknown';
    readonly synthetic: boolean;
    readonly warnings: readonly string[];
}

export interface SourceProvenanceAssessment {
    readonly asOf: string;
    readonly maxAgeDays: number;
    readonly expectedCurrency: string;
    readonly documents: readonly DocumentProvenanceAssessment[];
    readonly duplicateDocumentIds: readonly string[];
    readonly staleDocumentIds: readonly string[];
    readonly unmappedDocumentIds: readonly string[];
    readonly currencyMismatchDocumentIds: readonly string[];
    readonly limitations: readonly string[];
}

const DAY_MS = 86_400_000;
const CURRENCY_MARKERS: ReadonlyArray<readonly [string, RegExp]> = [
    ['INR', /(?:₹|\bRs\.?\b|\bINR\b|\brupees?\b)/i],
    ['USD', /(?:\$|\bUSD\b|\bdollars?\b)/i],
    ['EUR', /(?:€|\bEUR\b|\beuros?\b)/i],
    ['GBP', /(?:£|\bGBP\b|\bpounds?\b)/i],
];

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireText(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.trim() === '') {
        throw new RangeError(`${label} must be a non-empty string.`);
    }
    return value.trim();
}

function requireCanonicalTimestamp(value: unknown, label: string): string {
    const text = requireText(value, label);
    if (!Number.isFinite(Date.parse(text)) || new Date(text).toISOString() !== text) {
        throw new RangeError(`${label} must be a canonical UTC ISO-8601 timestamp.`);
    }
    return text;
}

function escapeRegExp(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function mentionsName(haystack: string, name: string): boolean {
    return new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(name)}(?![A-Za-z0-9])`, 'i').test(haystack);
}

/** SHA-256 of normalised title+body (case/whitespace-insensitive). */
export function researchDocumentContentDigest(document: {
    readonly title: string;
    readonly body: string;
}): string {
    const normalised = `${document.title}\n${document.body}`
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();
    return createHash('sha256').update(normalised, 'utf8').digest('hex');
}

export function assessSourceProvenance(
    documents: readonly ResearchSourceDocument[],
    mappings: readonly InstrumentMapping[],
    policy: SourceProvenancePolicy,
): SourceProvenanceAssessment {
    const rawPolicy: unknown = policy;
    if (!isRecord(rawPolicy)) {
        throw new RangeError('Source provenance policy must be an object.');
    }
    const asOf = requireCanonicalTimestamp(rawPolicy['asOf'], 'Policy asOf');
    const maxAgeDays = rawPolicy['maxAgeDays'];
    if (typeof maxAgeDays !== 'number' || !Number.isFinite(maxAgeDays) || maxAgeDays <= 0) {
        throw new RangeError(
            'Policy maxAgeDays must be a positive finite number supplied by the caller; no default freshness window is assumed.',
        );
    }
    const expectedCurrency = requireText(
        rawPolicy['expectedCurrency'],
        'Policy expectedCurrency',
    ).toUpperCase();
    if (!/^[A-Z]{3}$/.test(expectedCurrency)) {
        throw new RangeError('Policy expectedCurrency must be a three-letter currency code.');
    }
    const rawDocuments: unknown = documents;
    const rawMappings: unknown = mappings;
    if (!Array.isArray(rawDocuments) || rawDocuments.length === 0) {
        throw new RangeError('At least one research source document is required.');
    }
    if (!Array.isArray(rawMappings)) {
        throw new RangeError('Instrument mappings must be an array (possibly empty).');
    }
    // name (lowercase) -> instrument ids it maps to.
    const nameToInstruments = new Map<string, Set<string>>();
    const seenInstruments = new Set<string>();
    for (const mapping of mappings) {
        if (!isRecord(mapping)) {
            throw new RangeError('Instrument mapping must be an object.');
        }
        const instrumentId = requireText(mapping['instrumentId'], 'Mapping instrumentId');
        if (seenInstruments.has(instrumentId)) {
            throw new RangeError(`Duplicate instrument mapping for '${instrumentId}'.`);
        }
        seenInstruments.add(instrumentId);
        const rawAliases: unknown = mapping['aliases'] ?? [];
        if (!Array.isArray(rawAliases)) {
            throw new RangeError('Mapping aliases must be an array when supplied.');
        }
        const names = [
            requireText(mapping['ticker'], 'Mapping ticker'),
            requireText(mapping['companyName'], 'Mapping companyName'),
            ...rawAliases.map((alias: unknown) => requireText(alias, 'Mapping alias')),
        ];
        for (const name of names) {
            const key = name.toLowerCase();
            const set = nameToInstruments.get(key) ?? new Set<string>();
            set.add(instrumentId);
            nameToInstruments.set(key, set);
        }
    }
    const asOfMs = Date.parse(asOf);
    const seenIds = new Set<string>();
    const digestToFirstId = new Map<string, string>();
    const assessed: DocumentProvenanceAssessment[] = documents.map((document, index) => {
        const label = `Research source document ${String(index)}`;
        const rawDocument: unknown = document;
        if (!isRecord(rawDocument)) {
            throw new RangeError(`${label} must be an object.`);
        }
        const id = requireText(rawDocument['id'], `${label} id`);
        if (seenIds.has(id)) {
            throw new RangeError(`Duplicate research source document id '${id}'.`);
        }
        seenIds.add(id);
        const sourceKind = requireText(rawDocument['sourceKind'], `${label} sourceKind`);
        const sourceLabel = requireText(rawDocument['sourceLabel'], `${label} sourceLabel`);
        const publishedAt = requireCanonicalTimestamp(
            rawDocument['publishedAt'],
            `${label} publishedAt`,
        );
        const title = requireText(rawDocument['title'], `${label} title`);
        const body = requireText(rawDocument['body'], `${label} body`);
        const warnings: string[] = [];
        const contentDigest = researchDocumentContentDigest({ title, body });
        const duplicateOf = digestToFirstId.get(contentDigest) ?? null;
        if (duplicateOf === null) {
            digestToFirstId.set(contentDigest, id);
        } else {
            warnings.push(
                `Identical normalised content to document '${duplicateOf}'; counted once as evidence, never as corroboration.`,
            );
        }
        const publishedMs = Date.parse(publishedAt);
        const freshness: DocumentFreshness =
            publishedMs > asOfMs
                ? 'future-dated'
                : (asOfMs - publishedMs) / DAY_MS > maxAgeDays
                  ? 'stale'
                  : 'fresh';
        const ageDays =
            freshness === 'future-dated' ? null : Math.floor((asOfMs - publishedMs) / DAY_MS);
        if (freshness === 'future-dated') {
            warnings.push(`Published at ${publishedAt}, after the assessment time ${asOf}.`);
        } else if (freshness === 'stale') {
            warnings.push(
                `Published ${String(ageDays)} day(s) before ${asOf}, exceeding the explicit ${String(maxAgeDays)}-day freshness policy.`,
            );
        }
        const haystack = `${title}\n${body}`;
        const instrumentIds = new Set<string>();
        const ambiguousMentions: string[] = [];
        for (const [name, instruments] of nameToInstruments) {
            if (!mentionsName(haystack, name)) {
                continue;
            }
            if (instruments.size > 1) {
                ambiguousMentions.push(name);
            } else {
                for (const instrumentId of instruments) {
                    instrumentIds.add(instrumentId);
                }
            }
        }
        ambiguousMentions.sort();
        if (ambiguousMentions.length > 0) {
            warnings.push(
                `Mention(s) ${ambiguousMentions.join(', ')} map to more than one instrument; not attributed to any instrument rather than guessed.`,
            );
        }
        if (instrumentIds.size === 0) {
            warnings.push('Mentions no mapped instrument (ticker, company name or alias).');
        }
        const observedCurrencies = CURRENCY_MARKERS.filter(([, pattern]) => pattern.test(haystack))
            .map(([code]) => code)
            .sort();
        const currencyStatus =
            observedCurrencies.length === 0
                ? 'unknown'
                : observedCurrencies.includes(expectedCurrency)
                  ? 'matches-expected'
                  : 'mismatch';
        if (currencyStatus === 'unknown') {
            warnings.push(
                `No currency marker observed; currency is unknown and is not assumed to be ${expectedCurrency}.`,
            );
        } else if (currencyStatus === 'mismatch') {
            warnings.push(
                `Observed currency marker(s) ${observedCurrencies.join(', ')} do not include expected ${expectedCurrency}; amounts must not be read as ${expectedCurrency} without an evidenced conversion.`,
            );
        }
        const synthetic = rawDocument['synthetic'] === true || sourceKind === 'synthetic-fixture';
        if (synthetic) {
            warnings.push('Synthetic fixture document; never evidence for a real decision.');
        }
        return {
            documentId: id,
            sourceKind,
            sourceLabel,
            publishedAt,
            contentDigest,
            duplicateOf,
            freshness,
            ageDays,
            instrumentIds: [...instrumentIds].sort(),
            ambiguousMentions,
            observedCurrencies,
            currencyStatus,
            synthetic,
            warnings,
        };
    });
    return {
        asOf,
        maxAgeDays,
        expectedCurrency,
        documents: assessed,
        duplicateDocumentIds: assessed
            .filter((d) => d.duplicateOf !== null)
            .map((d) => d.documentId),
        staleDocumentIds: assessed.filter((d) => d.freshness !== 'fresh').map((d) => d.documentId),
        unmappedDocumentIds: assessed
            .filter((d) => d.instrumentIds.length === 0)
            .map((d) => d.documentId),
        currencyMismatchDocumentIds: assessed
            .filter((d) => d.currencyStatus === 'mismatch')
            .map((d) => d.documentId),
        limitations: [
            'Duplicate detection is exact normalised-content matching; near-duplicates with edited wording are not detected and must not be treated as independent corroboration without review.',
            'Instrument mapping is mention-based over caller-supplied tickers, company names and aliases; a mention is not proof the document is about that instrument.',
            'Currency is observed from text markers only; no amount is converted and an unmarked amount has unknown currency.',
            'Freshness uses the caller-supplied maxAgeDays policy only; a fresh document is not thereby accurate, permitted or decision-grade.',
        ],
    };
}
