/**
 * Claim provenance: every research claim must say what kind of
 * statement it is, and where it came from.
 *
 * - `verified-fact`: a statement traced to evidence (a filing, an
 *   exchange publication, a company disclosure) with a source name
 *   and date. Only these may be presented as facts.
 * - `provider-derived-metric`: a figure computed deterministically
 *   from supplied inputs (see `metrics.ts`). Its inputs must be
 *   named; it is not a verified fact about the company until its
 *   inputs are traced to evidence.
 * - `model-generated-interpretation`: text a model produced from
 *   evidence. It is an interpretation, never a fact, and it must
 *   carry the model and prompt version that produced it.
 * - `user-assumption`: something the operator asserted (a return
 *   assumption, a scenario driver, a judgement). It is labelled as
 *   an assumption wherever it appears and is never converted into
 *   a verified figure.
 * - `missing-information`: an explicit record that the evidence
 *   does not establish something. Missing information is a first
 *   class output: it is never filled in by guessing.
 *
 * A claim with no attribution, or with an attribution that lacks a
 * source name or date, is invalid: `validateAttributedClaim()`
 * rejects it. Model output must never silently promote an
 * interpretation or an assumption into a verified fact, and this
 * module is the check that stops that promotion.
 */

export type ClaimProvenanceKind =
    | 'verified-fact'
    | 'provider-derived-metric'
    | 'model-generated-interpretation'
    | 'user-assumption'
    | 'missing-information';

export const CLAIM_PROVENANCE_LABELS: Record<ClaimProvenanceKind, string> = {
    'verified-fact': 'Verified fact',
    'provider-derived-metric': 'Provider-derived metric',
    'model-generated-interpretation': 'Model-generated interpretation',
    'user-assumption': 'User assumption',
    'missing-information': 'Missing information',
};

export interface ClaimAttribution {
    readonly kind: ClaimProvenanceKind;
    readonly sourceName: string;
    readonly sourceUrl?: string;
    /** Date the source material refers to or was published (ISO date or timestamp). */
    readonly sourceDate: string;
    readonly retrievedAt?: string;
    readonly modelId?: string;
    readonly promptVersion?: string;
    readonly note?: string;
}

export interface AttributedClaim {
    readonly statement: string;
    readonly attribution: ClaimAttribution;
    readonly evidenceIds: readonly string[];
}

export function describeProvenance(kind: ClaimProvenanceKind): string {
    return CLAIM_PROVENANCE_LABELS[kind];
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function validateAttribution(attribution: unknown): asserts attribution is ClaimAttribution {
    if (!isRecord(attribution)) {
        throw new RangeError('Claim attribution must be an object.');
    }
    const kind = attribution['kind'];
    const kinds: readonly string[] = [
        'verified-fact',
        'provider-derived-metric',
        'model-generated-interpretation',
        'user-assumption',
        'missing-information',
    ];
    if (typeof kind !== 'string' || !kinds.includes(kind)) {
        throw new RangeError(`Claim attribution kind must be one of ${kinds.join(', ')}.`);
    }
    if (
        typeof attribution['sourceName'] !== 'string' ||
        attribution['sourceName'].trim().length === 0
    ) {
        throw new RangeError(
            'Claim attribution sourceName must be a non-empty string: every claim must name its source.',
        );
    }
    if (
        typeof attribution['sourceDate'] !== 'string' ||
        Number.isNaN(Date.parse(attribution['sourceDate']))
    ) {
        throw new RangeError(
            'Claim attribution sourceDate must be an ISO date or timestamp: every claim must carry its source date.',
        );
    }
    if (kind === 'model-generated-interpretation' && typeof attribution['modelId'] !== 'string') {
        throw new RangeError(
            'A model-generated interpretation must name the modelId that produced it.',
        );
    }
    if (
        kind === 'model-generated-interpretation' &&
        typeof attribution['promptVersion'] !== 'string'
    ) {
        throw new RangeError(
            'A model-generated interpretation must name the promptVersion that produced it.',
        );
    }
    if (
        kind === 'verified-fact' &&
        (attribution['sourceUrl'] === undefined || typeof attribution['sourceUrl'] !== 'string')
    ) {
        throw new RangeError(
            'A verified fact must carry a sourceUrl pointing at the evidence it was traced to.',
        );
    }
}

export function validateAttributedClaim(claim: unknown): asserts claim is AttributedClaim {
    if (!isRecord(claim)) {
        throw new RangeError('Research claim must be an object.');
    }
    if (typeof claim['statement'] !== 'string' || claim['statement'].trim().length === 0) {
        throw new RangeError('Research claim statement must be a non-empty string.');
    }
    validateAttribution(claim['attribution']);
    if (!Array.isArray(claim['evidenceIds'])) {
        throw new RangeError('Research claim evidenceIds must be an array.');
    }
    for (const id of claim['evidenceIds']) {
        if (typeof id !== 'string' || id.length === 0) {
            throw new RangeError('Research claim evidenceIds must contain non-empty strings.');
        }
    }
    const attribution = claim['attribution'];
    if (attribution.kind === 'verified-fact' && claim['evidenceIds'].length === 0) {
        throw new RangeError('A verified fact must cite at least one evidence ID.');
    }
    if (attribution.kind === 'missing-information' && claim['evidenceIds'].length > 0) {
        throw new RangeError(
            'Missing information must not cite evidence IDs: the point is that no evidence establishes it.',
        );
    }
}

/** Build an attributed claim, validating it before returning. */
export function makeAttributedClaim(
    statement: string,
    attribution: ClaimAttribution,
    evidenceIds: readonly string[],
): AttributedClaim {
    const claim: AttributedClaim = { statement, attribution, evidenceIds: [...evidenceIds] };
    validateAttributedClaim(claim);
    return claim;
}

/** Split claims by provenance kind for reporting. */
export function groupClaimsByProvenance(
    claims: readonly AttributedClaim[],
): Record<ClaimProvenanceKind, readonly AttributedClaim[]> {
    const grouped: Record<ClaimProvenanceKind, AttributedClaim[]> = {
        'verified-fact': [],
        'provider-derived-metric': [],
        'model-generated-interpretation': [],
        'user-assumption': [],
        'missing-information': [],
    };
    for (const claim of claims) {
        validateAttributedClaim(claim);
        grouped[claim.attribution.kind].push(claim);
    }
    return grouped;
}
