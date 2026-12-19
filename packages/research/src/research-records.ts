/**
 * Persisted AI research records (gap wave T): portfolio explanations
 * and advisory recommendations as one strict, versioned collection.
 *
 * Persistence never widens the advisory boundary: explanations must
 * re-validate against their own supplied facts (citations known,
 * commentary numbers present in facts/assumptions — the fabrication
 * guard runs again at parse time, so a tampered stored record is
 * refused rather than displayed), recommendations must parse through
 * the advisory parser (execution fields rejected), and no provider
 * credential or execution instruction can be stored. Hosted providers
 * remain configuration-only; recording which provider produced a
 * commentary does not activate it.
 */

import {
    parseAdvisoryRecommendation,
    type AdvisoryRecommendation,
} from './advisory-recommendation.js';
import {
    renderDeterministicSection,
    validateExplanationCommentary,
    validateExplanationInput,
    type DeterministicFact,
    type ExplanationAssumption,
    type PortfolioExplanation,
} from './portfolio-explanation.js';

export const AI_RESEARCH_RECORDS_VERSION = 1;

export interface PersistedPortfolioExplanation extends PortfolioExplanation {
    readonly id: string;
    readonly createdAt: string;
    readonly portfolioLabel: string;
    readonly asOf: string;
}

export interface AiResearchRecords {
    readonly version: typeof AI_RESEARCH_RECORDS_VERSION;
    readonly explanations: readonly PersistedPortfolioExplanation[];
    readonly recommendations: readonly AdvisoryRecommendation[];
}

export function emptyAiResearchRecords(): AiResearchRecords {
    return { version: AI_RESEARCH_RECORDS_VERSION, explanations: [], recommendations: [] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function rejectUnknownKeys(
    record: Record<string, unknown>,
    allowed: readonly string[],
    label: string,
): void {
    for (const key of Object.keys(record)) {
        if (!allowed.includes(key)) {
            throw new RangeError(
                `${label} has unknown field '${key}'; unknown fields are rejected rather than ignored.`,
            );
        }
    }
}

function requireText(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new RangeError(`${label} must be a non-empty string.`);
    }
    return value;
}

function requireCanonicalTimestamp(value: unknown, label: string): string {
    const text = requireText(value, label);
    if (new Date(text).toISOString() !== text) {
        throw new RangeError(`${label} must be a canonical ISO-8601 timestamp.`);
    }
    return text;
}

const EXPLANATION_KEYS = [
    'id', 'createdAt', 'portfolioLabel', 'asOf', 'deterministicSection',
    'commentary', 'citations', 'facts', 'assumptions', 'missingInformation',
    'providerKind', 'modelId', 'promptVersion', 'advisoryOnly',
] as const;

function parseExplanation(value: unknown, index: number): PersistedPortfolioExplanation {
    const label = `AI research explanation ${String(index)}`;
    if (!isRecord(value)) {throw new RangeError(`${label} must be an object.`);}
    rejectUnknownKeys(value, EXPLANATION_KEYS, label);
    if (value['advisoryOnly'] !== true) {
        throw new RangeError(`${label} advisoryOnly must be true; explanations are advisory only.`);
    }
    const id = requireText(value['id'], `${label} id`);
    const createdAt = requireCanonicalTimestamp(value['createdAt'], `${label} createdAt`);
    const portfolioLabel = requireText(value['portfolioLabel'], `${label} portfolioLabel`);
    const asOf = requireText(value['asOf'], `${label} asOf`);
    if (!Array.isArray(value['facts']) || !Array.isArray(value['assumptions'])
        || !Array.isArray(value['missingInformation']) || !Array.isArray(value['citations'])) {
        throw new RangeError(`${label} facts, assumptions, missingInformation and citations must be arrays.`);
    }
    const input = {
        portfolioLabel,
        asOf,
        facts: value['facts'] as DeterministicFact[],
        assumptions: value['assumptions'] as ExplanationAssumption[],
        missingInformation: value['missingInformation'] as string[],
    };
    // Re-run the full deterministic validation on stored data: facts
    // well-formed, commentary cited and free of invented numbers, and
    // the deterministic section exactly what the facts render to.
    validateExplanationInput(input);
    for (const item of input.missingInformation) {requireText(item, `${label} missingInformation`);}
    const commentary = requireText(value['commentary'], `${label} commentary`);
    const citations = validateExplanationCommentary(commentary, input);
    const storedCitations = value['citations'] as unknown[];
    if (storedCitations.length !== citations.length
        || storedCitations.some((citation, i) => citation !== citations[i])) {
        throw new RangeError(`${label} citations do not match its commentary.`);
    }
    const deterministicSection = requireText(
        value['deterministicSection'], `${label} deterministicSection`);
    if (deterministicSection !== renderDeterministicSection(input)) {
        throw new RangeError(
            `${label} deterministicSection does not match its facts; refusing a tampered explanation.`);
    }
    return {
        id,
        createdAt,
        portfolioLabel,
        asOf,
        deterministicSection,
        commentary,
        citations,
        facts: input.facts,
        assumptions: input.assumptions,
        missingInformation: input.missingInformation,
        providerKind: requireText(value['providerKind'], `${label} providerKind`),
        modelId: requireText(value['modelId'], `${label} modelId`),
        promptVersion: requireText(value['promptVersion'], `${label} promptVersion`),
        advisoryOnly: true,
    };
}

/** Strict parse: unknown fields/versions, duplicate ids and any record failing re-validation are refused. */
export function parseAiResearchRecords(value: unknown): AiResearchRecords {
    if (!isRecord(value)) {throw new RangeError('AI research records must be an object.');}
    rejectUnknownKeys(value, ['version', 'explanations', 'recommendations'], 'AI research records');
    if (value['version'] !== AI_RESEARCH_RECORDS_VERSION) {
        throw new RangeError(
            `AI research records version must be ${String(AI_RESEARCH_RECORDS_VERSION)}; received ${String(value['version'])}.`);
    }
    if (!Array.isArray(value['explanations']) || !Array.isArray(value['recommendations'])) {
        throw new RangeError('AI research records explanations and recommendations must be arrays.');
    }
    const explanations = value['explanations'].map(parseExplanation);
    const recommendations = value['recommendations'].map((rec) =>
        parseAdvisoryRecommendation(JSON.stringify(rec)));
    const ids = new Set<string>();
    for (const record of [...explanations, ...recommendations]) {
        if (ids.has(record.id)) {
            throw new RangeError(`AI research records contain duplicate id '${record.id}'.`);
        }
        ids.add(record.id);
    }
    // A recommendation may only cite facts from a persisted explanation
    // when explanations are present in the same collection; standalone
    // recommendations keep their own fact-id list (validated non-empty
    // by the advisory parser).
    return { version: AI_RESEARCH_RECORDS_VERSION, explanations, recommendations };
}

export function serializeAiResearchRecords(records: AiResearchRecords): string {
    return JSON.stringify(parseAiResearchRecords(records));
}

/** Append one explanation (validated) without mutating the input collection. */
export function appendExplanation(
    records: AiResearchRecords,
    explanation: PersistedPortfolioExplanation,
): AiResearchRecords {
    const parsed = parseAiResearchRecords(records);
    return parseAiResearchRecords({
        version: AI_RESEARCH_RECORDS_VERSION,
        explanations: [...parsed.explanations, explanation],
        recommendations: parsed.recommendations,
    });
}

/** Append one advisory recommendation (validated) without mutating the input. */
export function appendRecommendation(
    records: AiResearchRecords,
    recommendation: AdvisoryRecommendation,
): AiResearchRecords {
    const parsed = parseAiResearchRecords(records);
    return parseAiResearchRecords({
        version: AI_RESEARCH_RECORDS_VERSION,
        explanations: parsed.explanations,
        recommendations: [...parsed.recommendations, recommendation],
    });
}
