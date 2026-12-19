/**
 * Mission 10 Workstream G: explainable, advisory-only recommendation
 * framework. A recommendation is a reviewable record — rationale
 * citing deterministic facts, named assumptions and risks, an
 * expiry, and a human review state machine. There is deliberately
 * no order, quantity-to-trade, broker or execution field, and
 * parsing rejects records that smuggle one in. Approving a
 * recommendation approves the *advice for consideration*; it never
 * executes anything.
 */

export type AdvisoryAction =
    | 'review'
    | 'consider-rebalancing'
    | 'consider-contribution'
    | 'no-action'
    | 'seek-advice';

export type RecommendationStatus = 'draft' | 'pending-review' | 'approved' | 'rejected' | 'expired';

export interface AdvisoryRecommendation {
    readonly id: string;
    readonly createdAt: string;
    readonly expiresAt: string;
    readonly title: string;
    readonly action: AdvisoryAction;
    readonly rationale: string;
    /** Deterministic fact ids (see portfolio-explanation.ts) the rationale rests on. */
    readonly factIds: readonly string[];
    readonly assumptions: readonly string[];
    readonly risks: readonly string[];
    readonly status: RecommendationStatus;
    readonly reviewer?: string;
    readonly reviewedAt?: string;
    readonly reviewNote?: string;
    readonly execution: 'none-advisory-only';
}

const ACTIONS: readonly AdvisoryAction[] = [
    'review',
    'consider-rebalancing',
    'consider-contribution',
    'no-action',
    'seek-advice',
];

const FORBIDDEN_KEYS = [
    'order',
    'orderId',
    'broker',
    'quantity',
    'tradeQuantity',
    'side',
    'execute',
    'executionInstruction',
];

function requireText(value: unknown, field: string): asserts value is string {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new RangeError(`${field} must be a non-empty string.`);
    }
}

function requireTextList(value: readonly string[], field: string): void {
    if (!Array.isArray(value) || value.length === 0) {
        throw new RangeError(`${field} must be a non-empty list.`);
    }
    for (const item of value) {requireText(item, field);}
}

export function createAdvisoryRecommendation(input: {
    readonly id: string;
    readonly createdAt: string;
    readonly expiresAt: string;
    readonly title: string;
    readonly action: AdvisoryAction;
    readonly rationale: string;
    readonly factIds: readonly string[];
    readonly knownFactIds: readonly string[];
    readonly assumptions: readonly string[];
    readonly risks: readonly string[];
}): AdvisoryRecommendation {
    requireText(input.id, 'id');
    requireText(input.title, 'title');
    requireText(input.rationale, 'rationale');
    if (!ACTIONS.includes(input.action)) {
        throw new RangeError(`action must be one of ${ACTIONS.join(', ')}.`);
    }
    const created = Date.parse(input.createdAt);
    const expires = Date.parse(input.expiresAt);
    if (Number.isNaN(created) || Number.isNaN(expires) || expires <= created) {
        throw new RangeError('expiresAt must be a valid timestamp after createdAt.');
    }
    requireTextList(input.factIds, 'factIds');
    requireTextList(input.assumptions, 'assumptions');
    requireTextList(input.risks, 'risks');
    const known = new Set(input.knownFactIds);
    for (const factId of input.factIds) {
        if (!known.has(factId)) {
            throw new RangeError(
                `Recommendation cites unknown fact ${factId}; rationale must rest on supplied deterministic data.`,
            );
        }
    }
    return {
        id: input.id,
        createdAt: input.createdAt,
        expiresAt: input.expiresAt,
        title: input.title,
        action: input.action,
        rationale: input.rationale,
        factIds: [...input.factIds],
        assumptions: [...input.assumptions],
        risks: [...input.risks],
        status: 'draft',
        execution: 'none-advisory-only',
    };
}

function assertNotExpired(rec: AdvisoryRecommendation, at: string): void {
    if (Date.parse(at) >= Date.parse(rec.expiresAt)) {
        throw new RangeError(
            `Recommendation ${rec.id} expired at ${rec.expiresAt}; expired advice must be regenerated from current data, not revived.`,
        );
    }
}

export function submitRecommendationForReview(
    rec: AdvisoryRecommendation,
    at: string,
): AdvisoryRecommendation {
    if (rec.status !== 'draft') {
        throw new RangeError(`Only a draft can be submitted for review (status: ${rec.status}).`);
    }
    assertNotExpired(rec, at);
    return { ...rec, status: 'pending-review' };
}

export function reviewRecommendation(
    rec: AdvisoryRecommendation,
    decision: 'approved' | 'rejected',
    reviewer: string,
    reviewedAt: string,
    reviewNote?: string,
): AdvisoryRecommendation {
    if (rec.status !== 'pending-review') {
        throw new RangeError(
            `Only a pending-review recommendation can be reviewed (status: ${rec.status}).`,
        );
    }
    requireText(reviewer, 'reviewer');
    if (Number.isNaN(Date.parse(reviewedAt))) {
        throw new RangeError('reviewedAt must be an ISO timestamp.');
    }
    assertNotExpired(rec, reviewedAt);
    return {
        ...rec,
        status: decision,
        reviewer,
        reviewedAt,
        ...(reviewNote === undefined ? {} : { reviewNote }),
    };
}

/** Effective status at a moment: pending/draft past expiry reads expired. */
export function effectiveRecommendationStatus(
    rec: AdvisoryRecommendation,
    at: string,
): RecommendationStatus {
    if (
        (rec.status === 'draft' || rec.status === 'pending-review') &&
        Date.parse(at) >= Date.parse(rec.expiresAt)
    ) {
        return 'expired';
    }
    return rec.status;
}

export function serializeAdvisoryRecommendation(rec: AdvisoryRecommendation): string {
    return JSON.stringify(rec);
}

export function parseAdvisoryRecommendation(json: string): AdvisoryRecommendation {
    let value: unknown;
    try {
        value = JSON.parse(json);
    } catch {
        throw new RangeError('Recommendation record is not valid JSON.');
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new RangeError('Recommendation record must be an object.');
    }
    const record = value as Record<string, unknown>;
    for (const key of FORBIDDEN_KEYS) {
        if (key in record) {
            throw new RangeError(
                `Recommendation record carries forbidden execution field "${key}"; recommendations are advisory only.`,
            );
        }
    }
    if (record['execution'] !== 'none-advisory-only') {
        throw new RangeError('Recommendation execution must be "none-advisory-only".');
    }
    const factIds = record['factIds'] as readonly string[];
    const created = createAdvisoryRecommendation({
        id: record['id'] as string,
        createdAt: record['createdAt'] as string,
        expiresAt: record['expiresAt'] as string,
        title: record['title'] as string,
        action: record['action'] as AdvisoryAction,
        rationale: record['rationale'] as string,
        factIds,
        knownFactIds: factIds,
        assumptions: record['assumptions'] as readonly string[],
        risks: record['risks'] as readonly string[],
    });
    const status = record['status'];
    const statuses: readonly string[] = [
        'draft',
        'pending-review',
        'approved',
        'rejected',
        'expired',
    ];
    if (typeof status !== 'string' || !statuses.includes(status)) {
        throw new RangeError('Recommendation status is invalid.');
    }
    if ((status === 'approved' || status === 'rejected') && typeof record['reviewer'] !== 'string') {
        throw new RangeError('A reviewed recommendation must name its reviewer.');
    }
    return {
        ...created,
        status: status as RecommendationStatus,
        ...(typeof record['reviewer'] === 'string' ? { reviewer: record['reviewer'] } : {}),
        ...(typeof record['reviewedAt'] === 'string' ? { reviewedAt: record['reviewedAt'] } : {}),
        ...(typeof record['reviewNote'] === 'string' ? { reviewNote: record['reviewNote'] } : {}),
    };
}
