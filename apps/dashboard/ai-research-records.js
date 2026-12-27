/**
 * Persisted AI research records (gap wave T) — dashboard mirror of
 * `packages/research/src/research-records.ts`. Strict parse: unknown
 * fields/versions, duplicate ids, execution fields, uncited or
 * number-inventing commentary and tampered deterministic sections are
 * refused rather than restored or displayed. Advisory only; no
 * provider credential can be stored and nothing here executes.
 */
import { readStoredJson } from './workspace-snapshot.js';
import { noteCollectionBaseline, writeCollectionGuarded } from './storage.js';

export const AI_RESEARCH_RECORDS_STORAGE_NAMESPACE = 'pfo-os.ai-research-records.v1';
export const AI_RESEARCH_RECORDS_VERSION = 1;

const FORBIDDEN_KEYS = [
    'order', 'orderId', 'broker', 'quantity', 'tradeQuantity', 'side',
    'execute', 'executionInstruction', 'apiKey', 'credential', 'token',
];
const ACTIONS = ['review', 'consider-rebalancing', 'consider-contribution', 'no-action', 'seek-advice'];
const STATUSES = ['draft', 'pending-review', 'approved', 'rejected', 'expired'];
const FRESHNESS = ['actual', 'estimated', 'stale', 'unavailable'];
const EXPLANATION_KEYS = [
    'id', 'createdAt', 'portfolioLabel', 'asOf', 'deterministicSection',
    'commentary', 'citations', 'facts', 'assumptions', 'missingInformation',
    'providerKind', 'modelId', 'promptVersion', 'advisoryOnly',
];
const RECOMMENDATION_KEYS = [
    'id', 'createdAt', 'expiresAt', 'title', 'action', 'rationale', 'factIds',
    'assumptions', 'risks', 'status', 'reviewer', 'reviewedAt', 'reviewNote', 'execution',
];

function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function rejectUnknownKeys(record, allowed, label) {
    for (const key of Object.keys(record)) {
        if (!allowed.includes(key)) {
            throw new RangeError(`${label} has unknown field '${key}'; unknown fields are rejected rather than ignored.`);
        }
    }
}
function requireText(value, label) {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new RangeError(`${label} must be a non-empty string.`);
    }
    return value;
}
function requireTextList(value, label) {
    if (!Array.isArray(value) || value.length === 0) {
        throw new RangeError(`${label} must be a non-empty list.`);
    }
    for (const item of value) requireText(item, label);
    return [...value];
}
function extractNumbers(text) {
    const normalized = text.normalize('NFKC').replace(/[\u0966-\u096F\u09E6-\u09EF\u0A66-\u0A6F\u0AE6-\u0AEF\u0B66-\u0B6F\u0BE6-\u0BEF\u0C66-\u0C6F\u0CE6-\u0CEF\u0D66-\u0D6F\u0660-\u0669\u06F0-\u06F9]/g,
        (ch) => String(ch.codePointAt(0) % 10));
    const matches = normalized.replace(/\[fact:[^\]]+\]/g, ' ')
        .match(/-?\d[\d,]*(?:\.\d+)?(?:[eE][+-]?\d+)?/g) ?? [];
    return matches.map((m) => Number(m.replace(/,/g, ''))).filter(Number.isFinite);
}

// Mirror of the canonical fabrication guard in
// packages/research/src/portfolio-explanation.ts: spelled-out numbers and
// affirmative guarantee language are refused, and every digit number must
// be bound to a citation in the same sentence whose cited facts (or the
// labelled assumptions) contain that number.
const NUMBER_WORDS = new Set([
    'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight',
    'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen',
    'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty', 'thirty',
    'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety', 'hundred',
    'thousand', 'lakh', 'lakhs', 'crore', 'crores', 'million', 'billion',
    'trillion', 'dozen', 'double', 'triple', 'quadruple', 'twice', 'half',
    'halves',
]);

function validateCommentaryNumbers(commentary, factsById, assumptionNumbers, asOfYear) {
    const words = commentary.replace(/\[fact:[^\]]+\]/g, ' ').toLowerCase().match(/[a-z]+/g) ?? [];
    for (const word of words) {
        if (NUMBER_WORDS.has(word)) {
            throw new RangeError(
                `Commentary spells out a number ("${word}"); numbers must be written as digits and cited in the same sentence, refusing possibly fabricated commentary.`
            );
        }
    }
    const guarantee = /\b(guarantee[ds]?|guaranteeing|risk[- ]free|assured returns?)\b/i.exec(commentary);
    if (guarantee) {
        const preceding = commentary.slice(0, guarantee.index).trim().split(/\s+/).slice(-2);
        const immediate = preceding[preceding.length - 1] ?? '';
        const negated = /^(not|no|never|without|isn't|aren't)$/i.test(immediate)
            || (/^(a|an|the)$/i.test(immediate) && /^(not|no|never)$/i.test(preceding[0] ?? ''));
        if (!negated) {
            throw new RangeError(
                'Commentary describes an outcome as guaranteed; no supplied fact supports a guarantee, refusing possibly fabricated commentary.'
            );
        }
    }
    const sentences = commentary.split(/(?<=[.!?;])\s+|\n+/).filter((s) => s.trim().length > 0);
    for (const sentence of sentences) {
        const numbers = extractNumbers(sentence);
        if (numbers.length === 0) continue;
        const sentenceCitations = [...sentence.matchAll(/\[fact:([^\]]+)\]/g)].map((m) => m[1]);
        if (sentenceCitations.length === 0) {
            throw new RangeError(
                `Commentary mentions number ${numbers[0]} without a citation in the same sentence; refusing possibly fabricated commentary.`
            );
        }
        const allowed = [
            ...sentenceCitations.flatMap((id) => factsById.get(id) ?? []),
            ...assumptionNumbers,
            asOfYear,
        ];
        for (const n of numbers) {
            if (!allowed.some((candidate) => Math.abs(candidate - n) < 0.005 || candidate === n)) {
                throw new RangeError(`Commentary mentions number ${n} which is not in the supplied facts or assumptions cited in its sentence; refusing possibly fabricated commentary.`);
            }
        }
    }
}

function parseExplanation(value, index) {
    const label = `AI research explanation ${index}`;
    if (!isRecord(value)) throw new RangeError(`${label} must be an object.`);
    rejectUnknownKeys(value, EXPLANATION_KEYS, label);
    if (value.advisoryOnly !== true) {
        throw new RangeError(`${label} advisoryOnly must be true; explanations are advisory only.`);
    }
    const id = requireText(value.id, `${label} id`);
    const createdAt = requireText(value.createdAt, `${label} createdAt`);
    if (new Date(createdAt).toISOString() !== createdAt) {
        throw new RangeError(`${label} createdAt must be a canonical ISO-8601 timestamp.`);
    }
    const portfolioLabel = requireText(value.portfolioLabel, `${label} portfolioLabel`);
    const asOf = requireText(value.asOf, `${label} asOf`);
    if (Number.isNaN(Date.parse(asOf))) throw new RangeError(`${label} asOf must be an ISO date or timestamp.`);
    if (!Array.isArray(value.facts) || value.facts.length === 0
        || !Array.isArray(value.assumptions) || !Array.isArray(value.missingInformation)
        || !Array.isArray(value.citations)) {
        throw new RangeError(`${label} requires at least one fact and array assumptions/missingInformation/citations.`);
    }
    const factIds = new Set();
    const factNumbersById = new Map();
    const assumptionNumbers = [];
    for (const fact of value.facts) {
        if (!isRecord(fact)) throw new RangeError(`${label} fact must be an object.`);
        rejectUnknownKeys(fact, ['id', 'label', 'displayValue', 'numericValues', 'sourceName', 'asOf', 'freshness'], `${label} fact`);
        requireText(fact.id, 'fact.id');
        requireText(fact.label, 'fact.label');
        requireText(fact.displayValue, 'fact.displayValue');
        requireText(fact.sourceName, 'fact.sourceName');
        if (Number.isNaN(Date.parse(fact.asOf))) throw new RangeError(`Fact ${fact.id} asOf must be an ISO date or timestamp.`);
        if (!FRESHNESS.includes(fact.freshness)) throw new RangeError(`Fact ${fact.id} freshness is unsupported.`);
        if (factIds.has(fact.id)) throw new RangeError(`Duplicate fact id: ${fact.id}.`);
        factIds.add(fact.id);
        if (!Array.isArray(fact.numericValues)
            || fact.numericValues.some((n) => !Number.isFinite(n))) {
            throw new RangeError(`Fact ${fact.id} numericValues must be finite numbers.`);
        }
        if (fact.freshness === 'unavailable' && fact.numericValues.length > 0) {
            throw new RangeError(`Fact ${fact.id} is unavailable and must not carry numeric values.`);
        }
        factNumbersById.set(fact.id, fact.numericValues);
    }
    const assumptionIds = new Set();
    for (const assumption of value.assumptions) {
        if (!isRecord(assumption)) throw new RangeError(`${label} assumption must be an object.`);
        rejectUnknownKeys(assumption, ['id', 'text', 'sourceName'], `${label} assumption`);
        requireText(assumption.id, 'assumption.id');
        requireText(assumption.text, 'assumption.text');
        requireText(assumption.sourceName, 'assumption.sourceName');
        if (assumptionIds.has(assumption.id)) throw new RangeError(`Duplicate assumption id: ${assumption.id}.`);
        assumptionIds.add(assumption.id);
        assumptionNumbers.push(...extractNumbers(assumption.text));
    }
    for (const item of value.missingInformation) requireText(item, `${label} missingInformation`);
    const commentary = requireText(value.commentary, `${label} commentary`);
    const citations = [...new Set([...commentary.matchAll(/\[fact:([^\]]+)\]/g)].map((m) => m[1]))];
    if (citations.length === 0) {
        throw new RangeError('Commentary must cite at least one supplied fact as [fact:<id>].');
    }
    for (const citation of citations) {
        if (!factIds.has(citation)) throw new RangeError(`Commentary cites unknown fact: ${citation}.`);
    }
    validateCommentaryNumbers(
        commentary, factNumbersById, assumptionNumbers, new Date(asOf).getUTCFullYear()
    );
    if (value.citations.length !== citations.length
        || value.citations.some((citation, i) => citation !== citations[i])) {
        throw new RangeError(`${label} citations do not match its commentary.`);
    }
    const lines = [
        `${portfolioLabel} — deterministic figures as of ${asOf}`,
        ...value.facts.map((fact) => `- ${fact.label}: ${fact.displayValue} [fact:${fact.id}] (${fact.freshness}, source: ${fact.sourceName}, as of ${fact.asOf})`),
    ];
    if (value.assumptions.length > 0) {
        lines.push('Assumptions (not facts):', ...value.assumptions.map((a) => `- ${a.text} (source: ${a.sourceName})`));
    }
    if (value.missingInformation.length > 0) {
        lines.push('Missing information:', ...value.missingInformation.map((item) => `- ${item}`));
    }
    if (value.deterministicSection !== lines.join('\n')) {
        throw new RangeError(`${label} deterministicSection does not match its facts; refusing a tampered explanation.`);
    }
    return {
        id, createdAt, portfolioLabel, asOf,
        deterministicSection: value.deterministicSection, commentary, citations,
        facts: value.facts, assumptions: value.assumptions,
        missingInformation: value.missingInformation,
        providerKind: requireText(value.providerKind, `${label} providerKind`),
        modelId: requireText(value.modelId, `${label} modelId`),
        promptVersion: requireText(value.promptVersion, `${label} promptVersion`),
        advisoryOnly: true,
    };
}

function parseRecommendation(value, index) {
    const label = `AI research recommendation ${index}`;
    if (!isRecord(value)) throw new RangeError(`${label} must be an object.`);
    for (const key of FORBIDDEN_KEYS) {
        if (key in value) {
            throw new RangeError(`Recommendation record carries forbidden execution field "${key}"; recommendations are advisory only.`);
        }
    }
    rejectUnknownKeys(value, RECOMMENDATION_KEYS, label);
    if (value.execution !== 'none-advisory-only') {
        throw new RangeError('Recommendation execution must be "none-advisory-only".');
    }
    if (!ACTIONS.includes(value.action)) throw new RangeError(`action must be one of ${ACTIONS.join(', ')}.`);
    if (!STATUSES.includes(value.status)) throw new RangeError('Recommendation status is invalid.');
    const created = Date.parse(value.createdAt);
    const expires = Date.parse(value.expiresAt);
    if (Number.isNaN(created) || Number.isNaN(expires) || expires <= created) {
        throw new RangeError('expiresAt must be a valid timestamp after createdAt.');
    }
    if ((value.status === 'approved' || value.status === 'rejected')
        && typeof value.reviewer !== 'string') {
        throw new RangeError('A reviewed recommendation must name its reviewer.');
    }
    return {
        id: requireText(value.id, `${label} id`),
        createdAt: value.createdAt, expiresAt: value.expiresAt,
        title: requireText(value.title, `${label} title`),
        action: value.action,
        rationale: requireText(value.rationale, `${label} rationale`),
        factIds: requireTextList(value.factIds, 'factIds'),
        assumptions: requireTextList(value.assumptions, 'assumptions'),
        risks: requireTextList(value.risks, 'risks'),
        status: value.status,
        ...(typeof value.reviewer === 'string' ? { reviewer: value.reviewer } : {}),
        ...(typeof value.reviewedAt === 'string' ? { reviewedAt: value.reviewedAt } : {}),
        ...(typeof value.reviewNote === 'string' ? { reviewNote: value.reviewNote } : {}),
        execution: 'none-advisory-only',
    };
}

export function emptyAiResearchRecords() {
    return { version: AI_RESEARCH_RECORDS_VERSION, explanations: [], recommendations: [] };
}

export function parseAiResearchRecords(value) {
    if (!isRecord(value)) throw new RangeError('AI research records must be an object.');
    rejectUnknownKeys(value, ['version', 'explanations', 'recommendations'], 'AI research records');
    if (value.version !== AI_RESEARCH_RECORDS_VERSION) {
        throw new RangeError(`AI research records version must be ${AI_RESEARCH_RECORDS_VERSION}; received ${value.version}.`);
    }
    if (!Array.isArray(value.explanations) || !Array.isArray(value.recommendations)) {
        throw new RangeError('AI research records explanations and recommendations must be arrays.');
    }
    const explanations = value.explanations.map(parseExplanation);
    const recommendations = value.recommendations.map(parseRecommendation);
    const ids = new Set();
    for (const record of [...explanations, ...recommendations]) {
        if (ids.has(record.id)) throw new RangeError(`AI research records contain duplicate id '${record.id}'.`);
        ids.add(record.id);
    }
    return { version: AI_RESEARCH_RECORDS_VERSION, explanations, recommendations };
}

export function serializeAiResearchRecords(records) {
    return JSON.stringify(parseAiResearchRecords(records));
}

/** Absent storage reads as empty; corrupt storage throws (never silently dropped). */
export function readAiResearchRecords(storage) {
    if (storage.getItem(AI_RESEARCH_RECORDS_STORAGE_NAMESPACE) === null) {
        return emptyAiResearchRecords();
    }
    return parseAiResearchRecords(
        readStoredJson(storage, AI_RESEARCH_RECORDS_STORAGE_NAMESPACE));
}

export function appendAiResearchExplanation(storage, explanation) {
    noteCollectionBaseline(storage, AI_RESEARCH_RECORDS_STORAGE_NAMESPACE);
    const records = readAiResearchRecords(storage);
    const next = parseAiResearchRecords({
        version: AI_RESEARCH_RECORDS_VERSION,
        explanations: [...records.explanations, explanation],
        recommendations: records.recommendations,
    });
    writeCollectionGuarded(storage, AI_RESEARCH_RECORDS_STORAGE_NAMESPACE, serializeAiResearchRecords(next), 'AI research records');
    return next;
}

export function appendAiResearchRecommendation(storage, recommendation) {
    noteCollectionBaseline(storage, AI_RESEARCH_RECORDS_STORAGE_NAMESPACE);
    const records = readAiResearchRecords(storage);
    const next = parseAiResearchRecords({
        version: AI_RESEARCH_RECORDS_VERSION,
        explanations: records.explanations,
        recommendations: [...records.recommendations, recommendation],
    });
    writeCollectionGuarded(storage, AI_RESEARCH_RECORDS_STORAGE_NAMESPACE, serializeAiResearchRecords(next), 'AI research records');
    return next;
}
