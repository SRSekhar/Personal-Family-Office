/**
 * Investment-committee collaboration (Mission R closure, slice B).
 *
 * Seven deterministic roles — data quality, fundamental, valuation,
 * risk, portfolio fit, reviewer challenge and chief analyst — assess
 * one structured brief. Every figure a role reports is derived only
 * from caller-supplied evidence, fundamentals, valuation range,
 * portfolio totals and policy thresholds in the brief. Nothing is
 * fetched, estimated or invented: absent input is named in
 * `missingData`, absent policy means a role cannot assert support,
 * and the chief analyst never overrides an opposing role or erases a
 * disagreement — dissent is preserved verbatim in the record.
 *
 * The committee is advisory. A `proceed` recommendation still
 * requires explicit owner approval before any action, and this
 * module places no orders and moves no money.
 *
 * Persistence is two-layered:
 * - each role runs as a task on the persistent workforce runtime
 *   ({@link ./workforce-runtime.ts}), so submission, claim, lease,
 *   retry, cancellation, dead-letter and audit history survive
 *   restarts and a crashed run resumes from the first unfinished
 *   role instead of starting over;
 * - the full structured record (brief, assessments, challenges,
 *   disagreements, decision) is kept in a checksum-sealed committee
 *   record store (JSON file or in-memory), validated on load and
 *   never silently reset when corrupt.
 *
 * `createInvestmentCommitteeRouteHandler` is a server-route-ready
 * adapter: a pure request/response function the dashboard server can
 * mount without this package depending on any HTTP framework.
 */

import { createHash, timingSafeEqual } from 'node:crypto';
import {
    closeSync,
    existsSync,
    fsyncSync,
    mkdirSync,
    openSync,
    readFileSync,
    renameSync,
    unlinkSync,
    writeFileSync,
} from 'node:fs';
import { dirname } from 'node:path';

import type { SpecialistId, SpecialistResult, WorkforceRuntime } from './workforce-runtime.js';

/* ------------------------------------------------------------------ */
/* Structured input                                                    */
/* ------------------------------------------------------------------ */

export type CommitteeRoleId =
    | 'data-quality'
    | 'fundamental'
    | 'valuation'
    | 'risk'
    | 'portfolio-fit'
    | 'reviewer-challenge'
    | 'chief-analyst';

export const COMMITTEE_ROLE_IDS: readonly CommitteeRoleId[] = [
    'data-quality',
    'fundamental',
    'valuation',
    'risk',
    'portfolio-fit',
    'reviewer-challenge',
    'chief-analyst',
];

/** Workforce-runtime specialist that carries each committee role. */
export const COMMITTEE_ROLE_SPECIALISTS: Readonly<Record<CommitteeRoleId, SpecialistId>> = {
    'data-quality': 'data-quality',
    fundamental: 'equity',
    valuation: 'equity',
    risk: 'risk',
    'portfolio-fit': 'portfolio',
    'reviewer-challenge': 'chief-analyst',
    'chief-analyst': 'chief-analyst',
};

export type CommitteeVerdict = 'support' | 'caution' | 'oppose' | 'insufficient-data';

export type CommitteeEvidenceKind = 'fact' | 'assumption' | 'estimate';

export interface CommitteeEvidence {
    readonly id: string;
    readonly kind: CommitteeEvidenceKind;
    readonly label: string;
    /** Where this came from (document, statement, filing, ledger…). */
    readonly sourceRef: string;
    /** Canonical UTC ISO timestamp of the evidence itself. */
    readonly asOf: string;
    /** Roles this evidence is relevant to; absent means all roles. */
    readonly roles?: readonly CommitteeRoleId[];
}

export interface CommitteeAssumption {
    readonly id: string;
    readonly statement: string;
    /** Evidence backing the assumption; empty means unbacked. */
    readonly evidenceRefs: readonly string[];
}

export interface CommitteeFundamentals {
    readonly periodLabel: string;
    readonly asOf: string;
    readonly sourceRef: string;
    readonly revenuePaise: number | null;
    readonly profitPaise: number | null;
    readonly operatingCashflowPaise: number | null;
    readonly debtPaise: number | null;
    readonly equityPaise: number | null;
}

export interface CommitteeValuation {
    readonly method: string;
    readonly asOf: string;
    readonly sourceRef: string;
    /** Caller-supplied market price; never fetched here. */
    readonly pricePaise: number | null;
    /** Caller-supplied intrinsic-value range; never computed here. */
    readonly intrinsicLowPaise: number | null;
    readonly intrinsicHighPaise: number | null;
}

export interface CommitteePortfolio {
    readonly asOf: string;
    readonly sourceRef: string;
    readonly totalValuePaise: number | null;
    readonly existingExposurePaise: number | null;
    readonly largestWeightBps: number | null;
    readonly assetsPaise: number | null;
    readonly liabilitiesPaise: number | null;
}

/**
 * Caller-supplied decision policy. Every threshold is optional, and
 * an absent threshold is not a default: the affected role reports
 * the figure but cannot assert `support` against a policy that was
 * never stated.
 */
export interface CommitteePolicy {
    readonly maxEvidenceAgeDays?: number;
    readonly minConfidenceBps?: number;
    readonly minProfitMarginBps?: number;
    readonly maxDebtToEquityBps?: number;
    readonly minValuationDiscountBps?: number;
    readonly maxPositionBps?: number;
    readonly maxLeverageBps?: number;
    readonly maxLargestWeightBps?: number;
}

export interface CommitteeBrief {
    readonly subject: {
        readonly instrumentId: string;
        readonly label: string;
    };
    readonly question: string;
    /** Canonical UTC ISO timestamp the brief is assessed as of. */
    readonly asOf: string;
    readonly evidence: readonly CommitteeEvidence[];
    readonly assumptions: readonly CommitteeAssumption[];
    readonly fundamentals?: CommitteeFundamentals;
    readonly valuation?: CommitteeValuation;
    readonly portfolio?: CommitteePortfolio;
    /** Proposed additional exposure, if the question sizes a position. */
    readonly proposedAmountPaise?: number;
    readonly policy?: CommitteePolicy;
}

/* ------------------------------------------------------------------ */
/* Structured output                                                   */
/* ------------------------------------------------------------------ */

export interface CommitteeChallenge {
    readonly id: string;
    readonly severity: 'critical' | 'major' | 'minor';
    readonly targetRole: CommitteeRoleId | 'brief';
    readonly statement: string;
    readonly evidenceRefs: readonly string[];
    /** Challenges are never auto-resolved by the chief analyst. */
    readonly status: 'open';
}

export interface CommitteeAssessment {
    readonly role: CommitteeRoleId;
    readonly verdict: CommitteeVerdict;
    /** Deterministic coverage score; not a probability. */
    readonly confidenceBps: number;
    readonly findings: readonly string[];
    readonly evidenceRefs: readonly string[];
    readonly missingData: readonly string[];
    readonly assumptionsUsed: readonly string[];
    /** Derived figures only; `null` where input does not support one. */
    readonly metrics: Readonly<Record<string, number | null>>;
    /** Reviewer-challenge role only; empty for other roles. */
    readonly challenges: readonly CommitteeChallenge[];
}

export interface CommitteeDisagreement {
    readonly id: string;
    readonly roles: readonly [CommitteeRoleId, CommitteeRoleId];
    readonly verdicts: readonly [CommitteeVerdict, CommitteeVerdict];
    readonly statement: string;
    /** Always true: synthesis preserves dissent, never averages it away. */
    readonly preserved: true;
}

export type CommitteeRecommendation =
    'proceed' | 'proceed-with-caution' | 'do-not-proceed' | 'defer-insufficient-data';

export interface CommitteeDecision {
    readonly recommendation: CommitteeRecommendation;
    readonly rationale: readonly string[];
    /** Conditions (missing data, cautions, open challenges) to clear. */
    readonly conditions: readonly string[];
    readonly dissentingRoles: readonly CommitteeRoleId[];
    readonly missingData: readonly string[];
    readonly assumptionsUsed: readonly string[];
    readonly evidenceRefs: readonly string[];
    /** Advisory only; any action needs explicit owner approval. */
    readonly requiresOwnerApproval: true;
    readonly executesTrades: false;
}

export interface CommitteeRecord {
    readonly runId: string;
    readonly briefHash: string;
    readonly brief: CommitteeBrief;
    readonly status: 'completed' | 'partial';
    readonly assessments: readonly CommitteeAssessment[];
    readonly disagreements: readonly CommitteeDisagreement[];
    readonly decision: CommitteeDecision | null;
    /** Workforce-runtime task id per role, in role order. */
    readonly taskIds: readonly string[];
    readonly createdAt: string;
    readonly updatedAt: string;
    readonly failureReason?: string;
}

export type CommitteeErrorCode =
    | 'invalid-brief'
    | 'invalid-config'
    | 'run-conflict'
    | 'workflow-incomplete'
    | 'store-corrupt'
    | 'store-write-failed'
    | 'unknown-run';

export class CommitteeError extends Error {
    public readonly code: CommitteeErrorCode;

    public constructor(code: CommitteeErrorCode, message: string) {
        super(message);
        this.name = 'CommitteeError';
        this.code = code;
    }
}

function fail(code: CommitteeErrorCode, message: string): never {
    throw new CommitteeError(code, message);
}

/* ------------------------------------------------------------------ */
/* Validation (runtime, for route bodies and persisted state)          */
/* ------------------------------------------------------------------ */

const MAX_EVIDENCE = 256;
const MAX_ASSUMPTIONS = 128;
const MAX_TEXT = 4096;

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function reqString(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.trim().length === 0 || value.length > MAX_TEXT) {
        fail(
            'invalid-brief',
            `${label} must be a non-empty string of at most ${String(MAX_TEXT)} characters.`,
        );
    }
    return value;
}

function reqTimestamp(value: unknown, label: string): string {
    const text = reqString(value, label);
    if (!Number.isFinite(Date.parse(text)) || new Date(text).toISOString() !== text) {
        fail('invalid-brief', `${label} must be a canonical UTC ISO-8601 timestamp.`);
    }
    return text;
}

function optPaise(value: unknown, label: string): number | null {
    if (value === null || value === undefined) {
        return null;
    }
    if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
        fail('invalid-brief', `${label} must be an integer number of paise or null.`);
    }
    return value;
}

function optBps(value: unknown, label: string): number | undefined {
    if (value === undefined) {
        return undefined;
    }
    if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
        fail('invalid-brief', `${label} must be an integer number of basis points.`);
    }
    return value;
}

function reqArray(value: unknown, label: string, max: number): unknown[] {
    if (!Array.isArray(value) || value.length > max) {
        fail('invalid-brief', `${label} must be an array of at most ${String(max)} entries.`);
    }
    return value as unknown[];
}

function reqStringArray(value: unknown, label: string): string[] {
    return reqArray(value, label, MAX_EVIDENCE).map((entry, index) =>
        reqString(entry, `${label}[${String(index)}]`),
    );
}

/** Validate and rebuild a brief; unknown/malformed input fails closed. */
export function validateCommitteeBrief(raw: unknown): CommitteeBrief {
    if (!isRecord(raw)) {
        fail('invalid-brief', 'Committee brief must be an object.');
    }
    const subjectRaw = raw['subject'];
    if (!isRecord(subjectRaw)) {
        fail('invalid-brief', 'brief.subject must be an object.');
    }
    const evidence: CommitteeEvidence[] = reqArray(
        raw['evidence'],
        'brief.evidence',
        MAX_EVIDENCE,
    ).map((entry, index) => {
        const label = `brief.evidence[${String(index)}]`;
        if (!isRecord(entry)) {
            fail('invalid-brief', `${label} must be an object.`);
        }
        const kind = entry['kind'];
        if (kind !== 'fact' && kind !== 'assumption' && kind !== 'estimate') {
            fail('invalid-brief', `${label}.kind must be fact, assumption or estimate.`);
        }
        let roles: CommitteeRoleId[] | undefined;
        if (entry['roles'] !== undefined) {
            roles = reqStringArray(entry['roles'], `${label}.roles`).map((role) => {
                if (!COMMITTEE_ROLE_IDS.includes(role as CommitteeRoleId)) {
                    fail('invalid-brief', `${label}.roles contains unknown role "${role}".`);
                }
                return role as CommitteeRoleId;
            });
        }
        return {
            id: reqString(entry['id'], `${label}.id`),
            kind,
            label: reqString(entry['label'], `${label}.label`),
            sourceRef: reqString(entry['sourceRef'], `${label}.sourceRef`),
            asOf: reqTimestamp(entry['asOf'], `${label}.asOf`),
            ...(roles === undefined ? {} : { roles }),
        };
    });
    const evidenceIds = new Set<string>();
    for (const entry of evidence) {
        if (evidenceIds.has(entry.id)) {
            fail('invalid-brief', `Duplicate evidence id "${entry.id}".`);
        }
        evidenceIds.add(entry.id);
    }
    const assumptions: CommitteeAssumption[] = reqArray(
        raw['assumptions'],
        'brief.assumptions',
        MAX_ASSUMPTIONS,
    ).map((entry, index) => {
        const label = `brief.assumptions[${String(index)}]`;
        if (!isRecord(entry)) {
            fail('invalid-brief', `${label} must be an object.`);
        }
        return {
            id: reqString(entry['id'], `${label}.id`),
            statement: reqString(entry['statement'], `${label}.statement`),
            evidenceRefs: reqStringArray(entry['evidenceRefs'] ?? [], `${label}.evidenceRefs`),
        };
    });
    const assumptionIds = new Set<string>();
    for (const entry of assumptions) {
        if (assumptionIds.has(entry.id)) {
            fail('invalid-brief', `Duplicate assumption id "${entry.id}".`);
        }
        assumptionIds.add(entry.id);
    }

    let fundamentals: CommitteeFundamentals | undefined;
    if (raw['fundamentals'] !== undefined) {
        const f = raw['fundamentals'];
        if (!isRecord(f)) {
            fail('invalid-brief', 'brief.fundamentals must be an object.');
        }
        fundamentals = {
            periodLabel: reqString(f['periodLabel'], 'fundamentals.periodLabel'),
            asOf: reqTimestamp(f['asOf'], 'fundamentals.asOf'),
            sourceRef: reqString(f['sourceRef'], 'fundamentals.sourceRef'),
            revenuePaise: optPaise(f['revenuePaise'], 'fundamentals.revenuePaise'),
            profitPaise: optPaise(f['profitPaise'], 'fundamentals.profitPaise'),
            operatingCashflowPaise: optPaise(
                f['operatingCashflowPaise'],
                'fundamentals.operatingCashflowPaise',
            ),
            debtPaise: optPaise(f['debtPaise'], 'fundamentals.debtPaise'),
            equityPaise: optPaise(f['equityPaise'], 'fundamentals.equityPaise'),
        };
    }
    let valuation: CommitteeValuation | undefined;
    if (raw['valuation'] !== undefined) {
        const v = raw['valuation'];
        if (!isRecord(v)) {
            fail('invalid-brief', 'brief.valuation must be an object.');
        }
        valuation = {
            method: reqString(v['method'], 'valuation.method'),
            asOf: reqTimestamp(v['asOf'], 'valuation.asOf'),
            sourceRef: reqString(v['sourceRef'], 'valuation.sourceRef'),
            pricePaise: optPaise(v['pricePaise'], 'valuation.pricePaise'),
            intrinsicLowPaise: optPaise(v['intrinsicLowPaise'], 'valuation.intrinsicLowPaise'),
            intrinsicHighPaise: optPaise(v['intrinsicHighPaise'], 'valuation.intrinsicHighPaise'),
        };
        if (
            valuation.intrinsicLowPaise !== null &&
            valuation.intrinsicHighPaise !== null &&
            valuation.intrinsicLowPaise > valuation.intrinsicHighPaise
        ) {
            fail('invalid-brief', 'valuation intrinsic low must not exceed intrinsic high.');
        }
        if (valuation.pricePaise !== null && valuation.pricePaise < 0) {
            fail('invalid-brief', 'valuation.pricePaise must not be negative.');
        }
    }
    let portfolio: CommitteePortfolio | undefined;
    if (raw['portfolio'] !== undefined) {
        const p = raw['portfolio'];
        if (!isRecord(p)) {
            fail('invalid-brief', 'brief.portfolio must be an object.');
        }
        portfolio = {
            asOf: reqTimestamp(p['asOf'], 'portfolio.asOf'),
            sourceRef: reqString(p['sourceRef'], 'portfolio.sourceRef'),
            totalValuePaise: optPaise(p['totalValuePaise'], 'portfolio.totalValuePaise'),
            existingExposurePaise: optPaise(
                p['existingExposurePaise'],
                'portfolio.existingExposurePaise',
            ),
            largestWeightBps: optPaise(p['largestWeightBps'], 'portfolio.largestWeightBps'),
            assetsPaise: optPaise(p['assetsPaise'], 'portfolio.assetsPaise'),
            liabilitiesPaise: optPaise(p['liabilitiesPaise'], 'portfolio.liabilitiesPaise'),
        };
    }
    let policy: CommitteePolicy | undefined;
    if (raw['policy'] !== undefined) {
        const p = raw['policy'];
        if (!isRecord(p)) {
            fail('invalid-brief', 'brief.policy must be an object.');
        }
        const maxEvidenceAgeDays = p['maxEvidenceAgeDays'];
        if (
            maxEvidenceAgeDays !== undefined &&
            (typeof maxEvidenceAgeDays !== 'number' ||
                !Number.isSafeInteger(maxEvidenceAgeDays) ||
                maxEvidenceAgeDays < 0)
        ) {
            fail('invalid-brief', 'policy.maxEvidenceAgeDays must be a non-negative integer.');
        }
        const built: { -readonly [K in keyof CommitteePolicy]: CommitteePolicy[K] } = {};
        if (maxEvidenceAgeDays !== undefined) {
            built.maxEvidenceAgeDays = maxEvidenceAgeDays;
        }
        const bpsFields = [
            'minConfidenceBps',
            'minProfitMarginBps',
            'maxDebtToEquityBps',
            'minValuationDiscountBps',
            'maxPositionBps',
            'maxLeverageBps',
            'maxLargestWeightBps',
        ] as const;
        for (const field of bpsFields) {
            const value = optBps(p[field], `policy.${field}`);
            if (value !== undefined) {
                built[field] = value;
            }
        }
        policy = built;
    }
    const proposed = raw['proposedAmountPaise'];
    if (
        proposed !== undefined &&
        (typeof proposed !== 'number' || !Number.isSafeInteger(proposed) || proposed < 0)
    ) {
        fail('invalid-brief', 'brief.proposedAmountPaise must be a non-negative integer of paise.');
    }
    return {
        subject: {
            instrumentId: reqString(subjectRaw['instrumentId'], 'subject.instrumentId'),
            label: reqString(subjectRaw['label'], 'subject.label'),
        },
        question: reqString(raw['question'], 'brief.question'),
        asOf: reqTimestamp(raw['asOf'], 'brief.asOf'),
        evidence,
        assumptions,
        ...(fundamentals === undefined ? {} : { fundamentals }),
        ...(valuation === undefined ? {} : { valuation }),
        ...(portfolio === undefined ? {} : { portfolio }),
        ...(proposed === undefined ? {} : { proposedAmountPaise: proposed }),
        ...(policy === undefined ? {} : { policy }),
    };
}

function canonicalJson(value: unknown): string {
    if (value === null || typeof value !== 'object') {
        return typeof value === 'undefined' ? 'null' : JSON.stringify(value);
    }
    if (Array.isArray(value)) {
        return `[${value.map((entry) => canonicalJson(entry)).join(',')}]`;
    }
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record)
        .filter((key) => record[key] !== undefined)
        .sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
}

/** SHA-256 over the canonical brief; binds a run id to one exact brief. */
export function committeeBriefHash(brief: CommitteeBrief): string {
    return createHash('sha256').update(canonicalJson(brief), 'utf8').digest('hex');
}

/* ------------------------------------------------------------------ */
/* Role handlers (pure, deterministic)                                 */
/* ------------------------------------------------------------------ */

const DAY_MS = 86_400_000;

function evidenceFor(brief: CommitteeBrief, role: CommitteeRoleId): CommitteeEvidence[] {
    return brief.evidence.filter(
        (entry) => entry.roles === undefined || entry.roles.includes(role),
    );
}

function ageDays(asOf: string, evidenceAsOf: string): number {
    return Math.floor((Date.parse(asOf) - Date.parse(evidenceAsOf)) / DAY_MS);
}

function ratioBps(numerator: number, denominator: number): number | null {
    return denominator !== 0 ? Math.floor((numerator * 10_000) / denominator) : null;
}

function coverageBps(present: number, required: number): number {
    return required === 0 ? 10_000 : Math.floor((present * 10_000) / required);
}

function assumptionsUsed(brief: CommitteeBrief, evidenceRefs: readonly string[]): string[] {
    const refs = new Set(evidenceRefs);
    return brief.assumptions
        .filter(
            (assumption) =>
                assumption.evidenceRefs.length === 0 ||
                assumption.evidenceRefs.some((ref) => refs.has(ref)),
        )
        .map((assumption) => assumption.id);
}

interface AssessmentDraft {
    verdict: CommitteeVerdict;
    confidenceBps: number;
    findings: string[];
    evidenceRefs: string[];
    missingData: string[];
    metrics: Record<string, number | null>;
    challenges?: CommitteeChallenge[];
}

function finish(
    brief: CommitteeBrief,
    role: CommitteeRoleId,
    draft: AssessmentDraft,
): CommitteeAssessment {
    const evidenceRefs = [...new Set(draft.evidenceRefs)];
    return Object.freeze({
        role,
        verdict: draft.verdict,
        confidenceBps: Math.max(0, Math.min(10_000, draft.confidenceBps)),
        findings: Object.freeze(draft.findings),
        evidenceRefs: Object.freeze(evidenceRefs),
        missingData: Object.freeze([...new Set(draft.missingData)]),
        assumptionsUsed: Object.freeze(assumptionsUsed(brief, evidenceRefs)),
        metrics: Object.freeze(draft.metrics),
        challenges: Object.freeze(draft.challenges ?? []),
    });
}

function dataQualityRole(brief: CommitteeBrief): CommitteeAssessment {
    const evidence = evidenceFor(brief, 'data-quality');
    const missing: string[] = [];
    const findings: string[] = [];
    const maxAge = brief.policy?.maxEvidenceAgeDays;
    let stale = 0;
    let future = 0;
    let facts = 0;
    for (const entry of evidence) {
        if (entry.kind === 'fact') {
            facts += 1;
        }
        const age = ageDays(brief.asOf, entry.asOf);
        if (age < 0) {
            future += 1;
        } else if (maxAge !== undefined && age > maxAge) {
            stale += 1;
        }
    }
    if (evidence.length === 0) {
        missing.push('evidence');
    }
    if (maxAge === undefined && evidence.length > 0) {
        missing.push('policy.maxEvidenceAgeDays');
    }
    if (brief.fundamentals === undefined) {
        missing.push('fundamentals');
    }
    if (brief.valuation === undefined) {
        missing.push('valuation');
    }
    if (brief.portfolio === undefined) {
        missing.push('portfolio');
    }
    findings.push(
        `${String(evidence.length)} evidence item(s) supplied (${String(facts)} fact, ` +
            `${String(evidence.length - facts)} assumption/estimate); ` +
            `${String(stale)} stale and ${String(future)} future-dated against the brief as-of.`,
    );
    if (maxAge === undefined && evidence.length > 0) {
        findings.push('No caller freshness policy was supplied, so staleness cannot be asserted.');
    }
    if (future > 0) {
        findings.push('Future-dated evidence is an inconsistency and is not relied on.');
    }
    const sectionsPresent =
        (brief.fundamentals === undefined ? 0 : 1) +
        (brief.valuation === undefined ? 0 : 1) +
        (brief.portfolio === undefined ? 0 : 1) +
        (evidence.length > 0 ? 1 : 0);
    const confidence = Math.max(0, coverageBps(sectionsPresent, 4) - stale * 500 - future * 2_000);
    const verdict: CommitteeVerdict =
        evidence.length === 0
            ? 'insufficient-data'
            : future > 0 || stale > 0 || missing.length > 0
              ? 'caution'
              : 'support';
    return finish(brief, 'data-quality', {
        verdict,
        confidenceBps: confidence,
        findings,
        evidenceRefs: evidence.map((entry) => entry.id),
        missingData: missing,
        metrics: {
            evidenceCount: evidence.length,
            factCount: facts,
            staleCount: maxAge === undefined ? null : stale,
            futureDatedCount: future,
            sectionsPresent,
        },
    });
}

function fundamentalRole(brief: CommitteeBrief): CommitteeAssessment {
    const evidence = evidenceFor(brief, 'fundamental');
    const f = brief.fundamentals;
    if (f === undefined) {
        return finish(brief, 'fundamental', {
            verdict: 'insufficient-data',
            confidenceBps: 0,
            findings: ['No fundamentals were supplied; no fundamental view is asserted.'],
            evidenceRefs: evidence.map((entry) => entry.id),
            missingData: ['fundamentals'],
            metrics: { profitMarginBps: null, debtToEquityBps: null, returnOnEquityBps: null },
        });
    }
    const missing: string[] = [];
    const fields: Array<[string, number | null]> = [
        ['fundamentals.revenuePaise', f.revenuePaise],
        ['fundamentals.profitPaise', f.profitPaise],
        ['fundamentals.operatingCashflowPaise', f.operatingCashflowPaise],
        ['fundamentals.debtPaise', f.debtPaise],
        ['fundamentals.equityPaise', f.equityPaise],
    ];
    for (const [name, value] of fields) {
        if (value === null) {
            missing.push(name);
        }
    }
    const margin =
        f.revenuePaise !== null && f.profitPaise !== null
            ? ratioBps(f.profitPaise, f.revenuePaise)
            : null;
    const debtToEquity =
        f.debtPaise !== null && f.equityPaise !== null
            ? ratioBps(f.debtPaise, f.equityPaise)
            : null;
    const roe =
        f.profitPaise !== null && f.equityPaise !== null
            ? ratioBps(f.profitPaise, f.equityPaise)
            : null;
    const findings = [
        `Fundamentals for ${f.periodLabel} from ${f.sourceRef} as of ${f.asOf}: ` +
            `profit margin ${margin === null ? 'not computable from supplied figures' : `${String(margin)} bps`}, ` +
            `debt/equity ${debtToEquity === null ? 'not computable from supplied figures' : `${String(debtToEquity)} bps`}, ` +
            `return on equity ${roe === null ? 'not computable from supplied figures' : `${String(roe)} bps`}.`,
    ];
    if (f.profitPaise !== null && f.profitPaise < 0) {
        findings.push('Supplied profit is negative for the period.');
    }
    if (
        f.profitPaise !== null &&
        f.operatingCashflowPaise !== null &&
        f.profitPaise > 0 &&
        f.operatingCashflowPaise < 0
    ) {
        findings.push('Supplied profit is positive while operating cashflow is negative.');
    }
    const minMargin = brief.policy?.minProfitMarginBps;
    const maxDebt = brief.policy?.maxDebtToEquityBps;
    if (minMargin === undefined) {
        missing.push('policy.minProfitMarginBps');
    }
    if (maxDebt === undefined) {
        missing.push('policy.maxDebtToEquityBps');
    }
    let verdict: CommitteeVerdict;
    if (margin === null || debtToEquity === null) {
        verdict = 'insufficient-data';
    } else if (
        (minMargin !== undefined && margin < minMargin) ||
        (maxDebt !== undefined && debtToEquity > maxDebt)
    ) {
        verdict = 'oppose';
        findings.push('Supplied fundamentals breach the caller policy thresholds.');
    } else if (minMargin === undefined || maxDebt === undefined || missing.length > 0) {
        verdict = 'caution';
        findings.push(
            'Figures are reported, but support needs caller thresholds and complete inputs.',
        );
    } else {
        verdict = 'support';
    }
    const present = fields.filter(([, value]) => value !== null).length;
    return finish(brief, 'fundamental', {
        verdict,
        confidenceBps: coverageBps(present, fields.length),
        findings,
        evidenceRefs: evidence.map((entry) => entry.id),
        missingData: missing,
        metrics: { profitMarginBps: margin, debtToEquityBps: debtToEquity, returnOnEquityBps: roe },
    });
}

function valuationRole(brief: CommitteeBrief): CommitteeAssessment {
    const evidence = evidenceFor(brief, 'valuation');
    const v = brief.valuation;
    if (v === undefined) {
        return finish(brief, 'valuation', {
            verdict: 'insufficient-data',
            confidenceBps: 0,
            findings: ['No valuation was supplied; no price or intrinsic value is invented.'],
            evidenceRefs: evidence.map((entry) => entry.id),
            missingData: ['valuation'],
            metrics: { discountToLowBps: null, premiumToHighBps: null },
        });
    }
    const missing: string[] = [];
    if (v.pricePaise === null) {
        missing.push('valuation.pricePaise');
    }
    if (v.intrinsicLowPaise === null) {
        missing.push('valuation.intrinsicLowPaise');
    }
    if (v.intrinsicHighPaise === null) {
        missing.push('valuation.intrinsicHighPaise');
    }
    const discount =
        v.pricePaise !== null && v.intrinsicLowPaise !== null && v.intrinsicLowPaise > 0
            ? ratioBps(v.intrinsicLowPaise - v.pricePaise, v.intrinsicLowPaise)
            : null;
    const premium =
        v.pricePaise !== null && v.intrinsicHighPaise !== null && v.intrinsicHighPaise > 0
            ? ratioBps(v.pricePaise - v.intrinsicHighPaise, v.intrinsicHighPaise)
            : null;
    const findings = [
        `Valuation by ${v.method} from ${v.sourceRef} as of ${v.asOf}: supplied price ` +
            `${v.pricePaise === null ? 'absent' : `${String(v.pricePaise)} paise`} against supplied intrinsic range ` +
            `${v.intrinsicLowPaise === null ? 'absent' : String(v.intrinsicLowPaise)}–` +
            `${v.intrinsicHighPaise === null ? 'absent' : String(v.intrinsicHighPaise)} paise.`,
    ];
    const minDiscount = brief.policy?.minValuationDiscountBps;
    if (minDiscount === undefined) {
        missing.push('policy.minValuationDiscountBps');
    }
    let verdict: CommitteeVerdict;
    if (v.pricePaise === null || v.intrinsicLowPaise === null || v.intrinsicHighPaise === null) {
        verdict = 'insufficient-data';
    } else if (v.pricePaise > v.intrinsicHighPaise) {
        verdict = 'oppose';
        findings.push('Supplied price is above the supplied intrinsic high end.');
    } else if (
        discount !== null &&
        minDiscount !== undefined &&
        discount >= minDiscount &&
        v.pricePaise < v.intrinsicLowPaise
    ) {
        verdict = 'support';
        findings.push(
            `Discount to intrinsic low is ${String(discount)} bps, meeting caller policy.`,
        );
    } else {
        verdict = 'caution';
        findings.push(
            discount === null
                ? 'No discount figure is computable from the supplied range.'
                : `Discount to intrinsic low is ${String(discount)} bps; caller margin-of-safety policy is ${minDiscount === undefined ? 'absent' : `${String(minDiscount)} bps`}.`,
        );
    }
    const present = [v.pricePaise, v.intrinsicLowPaise, v.intrinsicHighPaise].filter(
        (value) => value !== null,
    ).length;
    return finish(brief, 'valuation', {
        verdict,
        confidenceBps: coverageBps(present, 3),
        findings,
        evidenceRefs: evidence.map((entry) => entry.id),
        missingData: missing,
        metrics: { discountToLowBps: discount, premiumToHighBps: premium },
    });
}

function riskRole(brief: CommitteeBrief): CommitteeAssessment {
    const evidence = evidenceFor(brief, 'risk');
    const p = brief.portfolio;
    if (p === undefined) {
        return finish(brief, 'risk', {
            verdict: 'insufficient-data',
            confidenceBps: 0,
            findings: [
                'No portfolio totals were supplied; leverage and concentration are not assumed.',
            ],
            evidenceRefs: evidence.map((entry) => entry.id),
            missingData: ['portfolio'],
            metrics: { leverageBps: null, largestWeightBps: null },
        });
    }
    const missing: string[] = [];
    if (p.assetsPaise === null) {
        missing.push('portfolio.assetsPaise');
    }
    if (p.liabilitiesPaise === null) {
        missing.push('portfolio.liabilitiesPaise');
    }
    if (p.largestWeightBps === null) {
        missing.push('portfolio.largestWeightBps');
    }
    const leverage =
        p.assetsPaise !== null && p.liabilitiesPaise !== null && p.assetsPaise > 0
            ? ratioBps(p.liabilitiesPaise, p.assetsPaise)
            : null;
    const findings = [
        `Portfolio from ${p.sourceRef} as of ${p.asOf}: leverage ` +
            `${leverage === null ? 'not computable from supplied totals' : `${String(leverage)} bps of assets`}, ` +
            `largest weight ${p.largestWeightBps === null ? 'absent' : `${String(p.largestWeightBps)} bps`}.`,
    ];
    const maxLeverage = brief.policy?.maxLeverageBps;
    const maxLargest = brief.policy?.maxLargestWeightBps;
    if (maxLeverage === undefined) {
        missing.push('policy.maxLeverageBps');
    }
    if (maxLargest === undefined) {
        missing.push('policy.maxLargestWeightBps');
    }
    let verdict: CommitteeVerdict;
    if (leverage === null && p.largestWeightBps === null) {
        verdict = 'insufficient-data';
    } else if (
        (leverage !== null && maxLeverage !== undefined && leverage > maxLeverage) ||
        (p.largestWeightBps !== null && maxLargest !== undefined && p.largestWeightBps > maxLargest)
    ) {
        verdict = 'oppose';
        findings.push('Supplied risk figures breach the caller policy thresholds.');
    } else if (missing.length > 0) {
        verdict = 'caution';
        findings.push(
            'Risk figures are reported, but support needs complete inputs and caller thresholds.',
        );
    } else {
        verdict = 'support';
    }
    const present = [p.assetsPaise, p.liabilitiesPaise, p.largestWeightBps].filter(
        (value) => value !== null,
    ).length;
    return finish(brief, 'risk', {
        verdict,
        confidenceBps: coverageBps(present, 3),
        findings,
        evidenceRefs: evidence.map((entry) => entry.id),
        missingData: missing,
        metrics: { leverageBps: leverage, largestWeightBps: p.largestWeightBps },
    });
}

function portfolioFitRole(brief: CommitteeBrief): CommitteeAssessment {
    const evidence = evidenceFor(brief, 'portfolio-fit');
    const p = brief.portfolio;
    if (p === undefined) {
        return finish(brief, 'portfolio-fit', {
            verdict: 'insufficient-data',
            confidenceBps: 0,
            findings: ['No portfolio was supplied; position fit cannot be assessed.'],
            evidenceRefs: evidence.map((entry) => entry.id),
            missingData: ['portfolio'],
            metrics: { currentWeightBps: null, proFormaWeightBps: null },
        });
    }
    const missing: string[] = [];
    if (p.totalValuePaise === null) {
        missing.push('portfolio.totalValuePaise');
    }
    if (p.existingExposurePaise === null) {
        missing.push('portfolio.existingExposurePaise');
    }
    if (brief.proposedAmountPaise === undefined) {
        missing.push('proposedAmountPaise');
    }
    const current =
        p.totalValuePaise !== null && p.existingExposurePaise !== null && p.totalValuePaise > 0
            ? ratioBps(p.existingExposurePaise, p.totalValuePaise)
            : null;
    const proForma =
        p.totalValuePaise !== null &&
        p.existingExposurePaise !== null &&
        brief.proposedAmountPaise !== undefined &&
        p.totalValuePaise > 0
            ? ratioBps(p.existingExposurePaise + brief.proposedAmountPaise, p.totalValuePaise)
            : null;
    const findings = [
        `Existing exposure weight ${current === null ? 'not computable from supplied totals' : `${String(current)} bps`}; ` +
            `pro-forma weight after the proposed amount ${proForma === null ? 'not computable (missing total, exposure or proposed amount)' : `${String(proForma)} bps`}.`,
    ];
    const maxPosition = brief.policy?.maxPositionBps;
    if (maxPosition === undefined) {
        missing.push('policy.maxPositionBps');
    }
    let verdict: CommitteeVerdict;
    if (proForma === null) {
        verdict = 'insufficient-data';
    } else if (maxPosition !== undefined && proForma > maxPosition) {
        verdict = 'oppose';
        findings.push('Pro-forma weight exceeds the caller maximum position policy.');
    } else if (maxPosition === undefined) {
        verdict = 'caution';
        findings.push(
            'No caller maximum-position policy was supplied, so fit is reported, not endorsed.',
        );
    } else {
        verdict = 'support';
    }
    const present = [p.totalValuePaise, p.existingExposurePaise, brief.proposedAmountPaise].filter(
        (value) => value !== undefined && value !== null,
    ).length;
    return finish(brief, 'portfolio-fit', {
        verdict,
        confidenceBps: coverageBps(present, 3),
        findings,
        evidenceRefs: evidence.map((entry) => entry.id),
        missingData: missing,
        metrics: { currentWeightBps: current, proFormaWeightBps: proForma },
    });
}

function reviewerRole(
    brief: CommitteeBrief,
    priors: readonly CommitteeAssessment[],
): CommitteeAssessment {
    const challenges: CommitteeChallenge[] = [];
    const evidenceIds = new Set(brief.evidence.map((entry) => entry.id));
    let seq = 0;
    const add = (
        severity: CommitteeChallenge['severity'],
        targetRole: CommitteeChallenge['targetRole'],
        statement: string,
        evidenceRefs: readonly string[] = [],
    ): void => {
        seq += 1;
        challenges.push(
            Object.freeze({
                id: `challenge-${String(seq)}`,
                severity,
                targetRole,
                statement,
                evidenceRefs: Object.freeze([...evidenceRefs]),
                status: 'open' as const,
            }),
        );
    };
    for (const prior of priors) {
        if (prior.verdict === 'support' && prior.missingData.length > 0) {
            add(
                'critical',
                prior.role,
                `${prior.role} supports while reporting missing data: ${prior.missingData.join(', ')}.`,
                prior.evidenceRefs,
            );
        }
        const unknownRefs = prior.evidenceRefs.filter((ref) => !evidenceIds.has(ref));
        if (unknownRefs.length > 0) {
            add(
                'critical',
                prior.role,
                `${prior.role} cites evidence not present in the brief: ${unknownRefs.join(', ')}.`,
                unknownRefs,
            );
        }
        const minConfidence = brief.policy?.minConfidenceBps;
        if (
            prior.verdict === 'support' &&
            minConfidence !== undefined &&
            prior.confidenceBps < minConfidence
        ) {
            add(
                'major',
                prior.role,
                `${prior.role} supports at ${String(prior.confidenceBps)} bps confidence, below caller minimum ${String(minConfidence)} bps.`,
                prior.evidenceRefs,
            );
        }
    }
    for (const assumption of brief.assumptions) {
        if (assumption.evidenceRefs.length === 0) {
            add(
                'major',
                'brief',
                `Assumption ${assumption.id} has no backing evidence: ${assumption.statement}`,
            );
        } else {
            const unknown = assumption.evidenceRefs.filter((ref) => !evidenceIds.has(ref));
            if (unknown.length > 0) {
                add(
                    'critical',
                    'brief',
                    `Assumption ${assumption.id} cites evidence not present in the brief: ${unknown.join(', ')}.`,
                    unknown,
                );
            }
        }
    }
    if (brief.evidence.length > 0 && brief.evidence.every((entry) => entry.kind !== 'fact')) {
        add(
            'major',
            'brief',
            'No evidence item is classified as fact; the brief rests entirely on assumptions/estimates.',
            brief.evidence.map((entry) => entry.id),
        );
    }
    const maxAge = brief.policy?.maxEvidenceAgeDays;
    if (maxAge !== undefined) {
        const stale = brief.evidence.filter((entry) => ageDays(brief.asOf, entry.asOf) > maxAge);
        if (stale.length > 0) {
            add(
                'major',
                'data-quality',
                `Evidence older than the caller freshness policy (${String(maxAge)} days): ${stale.map((entry) => entry.id).join(', ')}.`,
                stale.map((entry) => entry.id),
            );
        }
    }
    const supporters = priors.filter((prior) => prior.verdict === 'support');
    const opposers = priors.filter((prior) => prior.verdict === 'oppose');
    if (supporters.length > 0 && opposers.length > 0) {
        add(
            'major',
            'brief',
            `Roles disagree: ${supporters.map((prior) => prior.role).join(', ')} support while ` +
                `${opposers.map((prior) => prior.role).join(', ')} oppose. The disagreement is preserved, not averaged.`,
        );
    }
    const critical = challenges.filter((challenge) => challenge.severity === 'critical').length;
    const verdict: CommitteeVerdict =
        critical > 0 ? 'oppose' : challenges.length > 0 ? 'caution' : 'support';
    const findings =
        challenges.length === 0
            ? [
                  'No challenge raised: prior verdicts are consistent with their evidence and missing-data reports.',
              ]
            : challenges.map((challenge) => `[${challenge.severity}] ${challenge.statement}`);
    return finish(brief, 'reviewer-challenge', {
        verdict,
        confidenceBps: coverageBps(priors.length, 5),
        findings,
        evidenceRefs: brief.evidence.map((entry) => entry.id),
        missingData: priors.length < 5 ? ['prior-assessments'] : [],
        metrics: {
            challengeCount: challenges.length,
            criticalChallengeCount: critical,
            priorAssessmentCount: priors.length,
        },
        challenges,
    });
}

export function committeeDisagreements(
    assessments: readonly CommitteeAssessment[],
): readonly CommitteeDisagreement[] {
    const out: CommitteeDisagreement[] = [];
    const substantive = assessments.filter((assessment) => assessment.role !== 'chief-analyst');
    for (let i = 0; i < substantive.length; i += 1) {
        for (let j = i + 1; j < substantive.length; j += 1) {
            const a = substantive[i] as CommitteeAssessment;
            const b = substantive[j] as CommitteeAssessment;
            const clash =
                (a.verdict === 'support' &&
                    (b.verdict === 'oppose' || b.verdict === 'insufficient-data')) ||
                (b.verdict === 'support' &&
                    (a.verdict === 'oppose' || a.verdict === 'insufficient-data'));
            if (clash) {
                out.push(
                    Object.freeze({
                        id: `disagreement-${a.role}-${b.role}`,
                        roles: Object.freeze<[CommitteeRoleId, CommitteeRoleId]>([a.role, b.role]),
                        verdicts: Object.freeze<[CommitteeVerdict, CommitteeVerdict]>([
                            a.verdict,
                            b.verdict,
                        ]),
                        statement:
                            `${a.role} verdict is ${a.verdict} while ${b.role} verdict is ${b.verdict}; ` +
                            'both are preserved for the owner.',
                        preserved: true as const,
                    }),
                );
            }
        }
    }
    return Object.freeze(out);
}

const CRITICAL_ROLES: readonly CommitteeRoleId[] = [
    'data-quality',
    'fundamental',
    'valuation',
    'portfolio-fit',
];

function chiefRole(
    brief: CommitteeBrief,
    priors: readonly CommitteeAssessment[],
): { assessment: CommitteeAssessment; decision: CommitteeDecision } {
    const byRole = new Map(priors.map((prior) => [prior.role, prior]));
    const insufficientCritical = CRITICAL_ROLES.filter(
        (role) => byRole.get(role)?.verdict === 'insufficient-data',
    );
    const opposers = priors.filter((prior) => prior.verdict === 'oppose');
    const cautions = priors.filter((prior) => prior.verdict === 'caution');
    const reviewer = byRole.get('reviewer-challenge');
    const criticalChallenges = (reviewer?.challenges ?? []).filter(
        (challenge) => challenge.severity === 'critical',
    );
    const missingData = [...new Set(priors.flatMap((prior) => [...prior.missingData]))];
    const conditions: string[] = [];
    for (const prior of priors) {
        for (const missing of prior.missingData) {
            conditions.push(`${prior.role}: supply ${missing}.`);
        }
        if (prior.verdict === 'caution') {
            conditions.push(
                `${prior.role}: caution stands — ${prior.findings[0] ?? 'see assessment.'}`,
            );
        }
        if (prior.verdict === 'oppose') {
            conditions.push(
                `${prior.role}: opposition stands — ${prior.findings[0] ?? 'see assessment.'}`,
            );
        }
    }
    for (const challenge of reviewer?.challenges ?? []) {
        conditions.push(
            `Open ${challenge.severity} challenge (${challenge.id}): ${challenge.statement}`,
        );
    }

    let recommendation: CommitteeRecommendation;
    const rationale: string[] = [];
    if (insufficientCritical.length > 0 || criticalChallenges.length > 0) {
        recommendation = 'defer-insufficient-data';
        if (insufficientCritical.length > 0) {
            rationale.push(
                `Critical role(s) lack sufficient data: ${insufficientCritical.join(', ')}. No recommendation to act is made.`,
            );
        }
        if (criticalChallenges.length > 0) {
            rationale.push(
                `${String(criticalChallenges.length)} critical reviewer challenge(s) are open and unresolved.`,
            );
        }
    } else if (opposers.length > 0) {
        recommendation = 'do-not-proceed';
        rationale.push(
            `Opposing role(s) are not overridden: ${opposers.map((prior) => prior.role).join(', ')}.`,
        );
    } else if (cautions.length > 0 || (reviewer?.challenges.length ?? 0) > 0) {
        recommendation = 'proceed-with-caution';
        rationale.push(
            `No role opposes and critical data is present, but caution/challenges remain: ` +
                `${cautions.map((prior) => prior.role).join(', ') || 'reviewer challenges'}.`,
        );
    } else {
        recommendation = 'proceed';
        rationale.push(
            'All roles support on supplied evidence and caller policy, with no open challenges.',
        );
    }
    rationale.push(
        'Advisory only: explicit owner approval is required before any action; no trade is executed by the committee.',
    );
    const dissentingRoles = priors
        .filter((prior) => prior.verdict === 'oppose' || prior.verdict === 'insufficient-data')
        .map((prior) => prior.role);
    const evidenceRefs = [...new Set(priors.flatMap((prior) => [...prior.evidenceRefs]))];
    const decision: CommitteeDecision = Object.freeze({
        recommendation,
        rationale: Object.freeze(rationale),
        conditions: Object.freeze([...new Set(conditions)]),
        dissentingRoles: Object.freeze(dissentingRoles),
        missingData: Object.freeze(missingData),
        assumptionsUsed: Object.freeze(assumptionsUsed(brief, evidenceRefs)),
        evidenceRefs: Object.freeze(evidenceRefs),
        requiresOwnerApproval: true as const,
        executesTrades: false as const,
    });
    const verdict: CommitteeVerdict =
        recommendation === 'proceed'
            ? 'support'
            : recommendation === 'proceed-with-caution'
              ? 'caution'
              : recommendation === 'do-not-proceed'
                ? 'oppose'
                : 'insufficient-data';
    const confidence =
        priors.length === 0
            ? 0
            : Math.floor(
                  priors.reduce((sum, prior) => sum + prior.confidenceBps, 0) / priors.length,
              );
    const assessment = finish(brief, 'chief-analyst', {
        verdict,
        confidenceBps: confidence,
        findings: rationale,
        evidenceRefs,
        missingData,
        metrics: {
            supportCount: priors.filter((prior) => prior.verdict === 'support').length,
            cautionCount: cautions.length,
            opposeCount: opposers.length,
            insufficientCount: priors.filter((prior) => prior.verdict === 'insufficient-data')
                .length,
            openChallengeCount: reviewer?.challenges.length ?? 0,
        },
    });
    return { assessment, decision };
}

export interface CommitteeAssessmentBundle {
    readonly assessments: readonly CommitteeAssessment[];
    readonly disagreements: readonly CommitteeDisagreement[];
    readonly decision: CommitteeDecision;
}

/** Pure end-to-end assessment of a brief; no persistence, no I/O. */
export function assessCommittee(rawBrief: unknown): CommitteeAssessmentBundle {
    const brief = validateCommitteeBrief(rawBrief);
    const priors: CommitteeAssessment[] = [
        dataQualityRole(brief),
        fundamentalRole(brief),
        valuationRole(brief),
        riskRole(brief),
        portfolioFitRole(brief),
    ];
    const reviewer = reviewerRole(brief, priors);
    const withReviewer = [...priors, reviewer];
    const { assessment: chief, decision } = chiefRole(brief, withReviewer);
    const assessments = [...withReviewer, chief];
    return Object.freeze({
        assessments: Object.freeze(assessments),
        disagreements: committeeDisagreements(assessments),
        decision,
    });
}

/* ------------------------------------------------------------------ */
/* Committee record store (checksum-sealed, atomic)                    */
/* ------------------------------------------------------------------ */

export interface CommitteeRecordState {
    readonly version: 1;
    readonly records: readonly CommitteeRecord[];
}

export interface CommitteeRecordStore {
    load(): CommitteeRecordState | null;
    save(state: CommitteeRecordState): void;
}

function corrupt(message: string): never {
    return fail('store-corrupt', `Committee record store is corrupt: ${message}`);
}

export function validateCommitteeRecordState(raw: unknown): CommitteeRecordState {
    if (!isRecord(raw) || raw['version'] !== 1 || !Array.isArray(raw['records'])) {
        corrupt('state must be {version: 1, records: []}');
    }
    const seen = new Set<string>();
    const records = (raw['records'] as unknown[]).map((entry, index) => {
        const label = `records[${String(index)}]`;
        if (!isRecord(entry)) {
            corrupt(`${label} must be an object`);
        }
        const record = entry;
        const runId = record['runId'];
        if (typeof runId !== 'string' || runId.trim().length === 0) {
            corrupt(`${label}.runId must be a non-empty string`);
        }
        if (seen.has(runId)) {
            corrupt(`duplicate runId "${runId}"`);
        }
        seen.add(runId);
        if (record['status'] !== 'completed' && record['status'] !== 'partial') {
            corrupt(`${label}.status is unknown`);
        }
        if (
            typeof record['briefHash'] !== 'string' ||
            !/^[0-9a-f]{64}$/.test(record['briefHash'])
        ) {
            corrupt(`${label}.briefHash is malformed`);
        }
        let brief: CommitteeBrief;
        try {
            brief = validateCommitteeBrief(record['brief']);
        } catch {
            return corrupt(`${label}.brief is invalid`);
        }
        if (committeeBriefHash(brief) !== record['briefHash']) {
            corrupt(`${label}.briefHash does not match its brief`);
        }
        if (!Array.isArray(record['assessments']) || !Array.isArray(record['taskIds'])) {
            corrupt(`${label}.assessments and taskIds must be arrays`);
        }
        // Assessments/decision are re-derivable from the brief; a
        // stored record that disagrees with re-assessment was
        // tampered with and is refused rather than served.
        const bundle = assessCommittee(brief);
        const storedAssessments = canonicalJson(record['assessments']);
        const expectedAssessments =
            record['status'] === 'completed'
                ? canonicalJson(bundle.assessments)
                : canonicalJson(
                      bundle.assessments.slice(0, (record['assessments'] as unknown[]).length),
                  );
        if (storedAssessments !== expectedAssessments) {
            corrupt(`${label}.assessments do not match re-assessment of its brief`);
        }
        if (record['status'] === 'completed') {
            if (canonicalJson(record['decision']) !== canonicalJson(bundle.decision)) {
                corrupt(`${label}.decision does not match re-assessment of its brief`);
            }
            if (canonicalJson(record['disagreements']) !== canonicalJson(bundle.disagreements)) {
                corrupt(`${label}.disagreements do not match re-assessment of its brief`);
            }
        }
        return structuredClone(record) as unknown as CommitteeRecord;
    });
    return { version: 1, records };
}

export function createInMemoryCommitteeRecordStore(
    initial?: CommitteeRecordState,
): CommitteeRecordStore {
    let held: CommitteeRecordState | null =
        initial === undefined ? null : validateCommitteeRecordState(structuredClone(initial));
    return {
        load(): CommitteeRecordState | null {
            return held === null ? null : structuredClone(held);
        },
        save(state: CommitteeRecordState): void {
            held = validateCommitteeRecordState(structuredClone(state));
        },
    };
}

let tempCounter = 0;

export function createJsonFileCommitteeRecordStore(path: string): CommitteeRecordStore {
    if (typeof path !== 'string' || path.trim().length === 0) {
        fail('invalid-config', 'Committee record store path must be a non-empty string.');
    }
    return {
        load(): CommitteeRecordState | null {
            if (!existsSync(path)) {
                return null;
            }
            let parsed: unknown;
            try {
                parsed = JSON.parse(readFileSync(path, 'utf8')) as unknown;
            } catch {
                return corrupt(`file ${path} is not valid JSON`);
            }
            if (!isRecord(parsed) || parsed['version'] !== 1) {
                return corrupt('envelope must be {version: 1, checksum, state}');
            }
            const checksum = parsed['checksum'];
            if (typeof checksum !== 'string' || !/^[0-9a-f]{64}$/.test(checksum)) {
                return corrupt('envelope checksum is malformed');
            }
            const expected = Buffer.from(
                createHash('sha256').update(canonicalJson(parsed['state']), 'utf8').digest('hex'),
                'utf8',
            );
            const actual = Buffer.from(checksum, 'utf8');
            if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
                return corrupt('checksum mismatch: file was tampered with or torn');
            }
            return validateCommitteeRecordState(parsed['state']);
        },
        save(state: CommitteeRecordState): void {
            const validated = validateCommitteeRecordState(structuredClone(state));
            const envelope = {
                version: 1,
                checksum: createHash('sha256')
                    .update(canonicalJson(validated), 'utf8')
                    .digest('hex'),
                state: validated,
            };
            const directory = dirname(path);
            tempCounter += 1;
            const tempPath = `${path}.tmp-${String(process.pid)}-${String(tempCounter)}`;
            try {
                mkdirSync(directory, { recursive: true });
                const fd = openSync(tempPath, 'w', 0o600);
                try {
                    writeFileSync(fd, `${JSON.stringify(envelope, null, 2)}\n`, 'utf8');
                    fsyncSync(fd);
                } finally {
                    closeSync(fd);
                }
                renameSync(tempPath, path);
                try {
                    const dirFd = openSync(directory, 'r');
                    try {
                        fsyncSync(dirFd);
                    } finally {
                        closeSync(dirFd);
                    }
                } catch {
                    /* rename already atomic */
                }
            } catch (error) {
                try {
                    unlinkSync(tempPath);
                } catch {
                    /* temp may not exist */
                }
                fail(
                    'store-write-failed',
                    `Failed to persist committee records to ${path}: ${
                        error instanceof Error ? error.message : String(error)
                    }`,
                );
            }
        },
    };
}

/* ------------------------------------------------------------------ */
/* Persisted workflow via the workforce runtime                        */
/* ------------------------------------------------------------------ */

export interface RunCommitteeOptions {
    readonly runtime: WorkforceRuntime;
    readonly recordStore?: CommitteeRecordStore;
    readonly runId: string;
    readonly brief: unknown;
    readonly workerId?: string;
    readonly actor?: string;
    /** Explicit retry budget per role task. Default 2. */
    readonly maxRetries?: number;
    readonly timeoutMs?: number;
    readonly at?: string;
    readonly now?: () => string;
}

export function committeeTaskId(runId: string, role: CommitteeRoleId): string {
    return `committee:${runId}:${role}`;
}

function specialistResultFor(assessment: CommitteeAssessment): SpecialistResult {
    const verdictCode =
        assessment.verdict === 'support'
            ? 3
            : assessment.verdict === 'caution'
              ? 2
              : assessment.verdict === 'oppose'
                ? 1
                : 0;
    return {
        specialist: COMMITTEE_ROLE_SPECIALISTS[assessment.role],
        status:
            assessment.verdict === 'insufficient-data'
                ? 'missing-data'
                : assessment.missingData.length > 0
                  ? 'partial'
                  : 'ok',
        findings: [
            `[${assessment.role}] verdict=${assessment.verdict} confidenceBps=${String(assessment.confidenceBps)}`,
            ...assessment.findings,
        ],
        missingData: assessment.missingData,
        metrics: { ...assessment.metrics, confidenceBps: assessment.confidenceBps, verdictCode },
        evidenceRefs: assessment.evidenceRefs,
    };
}

function loadRecords(store: CommitteeRecordStore | undefined): CommitteeRecord[] {
    if (store === undefined) {
        return [];
    }
    const state = store.load();
    return state === null ? [] : [...state.records];
}

function persistRecord(store: CommitteeRecordStore | undefined, record: CommitteeRecord): void {
    if (store === undefined) {
        return;
    }
    const records = loadRecords(store).filter((entry) => entry.runId !== record.runId);
    records.push(record);
    store.save({ version: 1, records });
}

/**
 * Run (or resume) a committee workflow. Each role is submitted,
 * claimed and completed on the workforce runtime in role order, so
 * the persisted task/audit history is the workflow history. Replaying
 * the same run id with the same brief is idempotent: completed roles
 * are reused, unfinished roles resume. The same run id with a
 * different brief is a conflict. A role task in a terminal
 * non-completed state (cancelled/dead-letter) fails the run closed
 * with a persisted `partial` record; a new run id is required.
 */
export function runCommittee(options: RunCommitteeOptions): CommitteeRecord {
    const runId = reqString(options.runId, 'runId');
    const brief = validateCommitteeBrief(options.brief);
    const briefHash = committeeBriefHash(brief);
    const now = options.now ?? ((): string => new Date().toISOString());
    const at = options.at ?? now();
    reqTimestamp(at, 'at');
    const workerId = options.workerId ?? 'committee-worker';
    const maxRetries = options.maxRetries ?? 2;
    if (!Number.isSafeInteger(maxRetries) || maxRetries < 0) {
        fail('invalid-config', 'maxRetries must be a non-negative integer.');
    }

    const existing = loadRecords(options.recordStore).find((entry) => entry.runId === runId);
    if (existing !== undefined && existing.briefHash !== briefHash) {
        fail(
            'run-conflict',
            `Committee run "${runId}" already exists with a different brief; refusing to overwrite history.`,
        );
    }
    if (existing !== undefined && existing.status === 'completed') {
        // Verify the runtime history still agrees before replaying.
        for (const taskId of existing.taskIds) {
            const task = options.runtime.getTask(taskId);
            if (task === undefined || task.state !== 'completed') {
                fail(
                    'workflow-incomplete',
                    `Committee run "${runId}" record is completed but workforce task ${taskId} is ${task?.state ?? 'missing'}; history is inconsistent.`,
                );
            }
        }
        return existing;
    }

    const bundle = assessCommittee(brief);
    const taskIds = COMMITTEE_ROLE_IDS.map((role) => committeeTaskId(runId, role));
    const createdAt = existing?.createdAt ?? at;
    const completedAssessments: CommitteeAssessment[] = [];

    // Recover expired leases from a crashed earlier attempt first.
    options.runtime.recover({ at, actor: options.actor ?? workerId });

    for (const [index, role] of COMMITTEE_ROLE_IDS.entries()) {
        const assessment = bundle.assessments[index] as CommitteeAssessment;
        const taskId = taskIds[index] as string;
        try {
            const submitted = options.runtime.submit({
                id: taskId,
                idempotencyKey: `committee:${runId}:${role}:${briefHash}`,
                specialist: COMMITTEE_ROLE_SPECIALISTS[role],
                title: `Investment committee ${role} for ${brief.subject.label} (${runId})`,
                actionClass: 'read',
                maxRetries,
                ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
                at,
                actor: options.actor ?? workerId,
            });
            if (submitted.state === 'completed') {
                completedAssessments.push(assessment);
                continue;
            }
            if (submitted.state === 'cancelled' || submitted.state === 'dead-letter') {
                fail(
                    'workflow-incomplete',
                    `Committee role ${role} task ${taskId} is ${submitted.state}; the run cannot complete under this run id.`,
                );
            }
            options.runtime.claimTask(taskId, workerId, { at });
            options.runtime.complete(taskId, workerId, specialistResultFor(assessment), { at });
            completedAssessments.push(assessment);
        } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            persistRecord(options.recordStore, {
                runId,
                briefHash,
                brief,
                status: 'partial',
                assessments: completedAssessments,
                disagreements: committeeDisagreements(completedAssessments),
                decision: null,
                taskIds,
                createdAt,
                updatedAt: at,
                failureReason: reason,
            });
            if (error instanceof CommitteeError) {
                throw error;
            }
            fail(
                'workflow-incomplete',
                `Committee run "${runId}" stopped at role ${role}: ${reason}`,
            );
        }
    }

    const record: CommitteeRecord = {
        runId,
        briefHash,
        brief,
        status: 'completed',
        assessments: bundle.assessments,
        disagreements: bundle.disagreements,
        decision: bundle.decision,
        taskIds,
        createdAt,
        updatedAt: at,
    };
    persistRecord(options.recordStore, record);
    return record;
}

export function listCommitteeHistory(
    recordStore: CommitteeRecordStore,
): readonly CommitteeRecord[] {
    return Object.freeze(loadRecords(recordStore));
}

export function getCommitteeRun(recordStore: CommitteeRecordStore, runId: string): CommitteeRecord {
    const record = loadRecords(recordStore).find((entry) => entry.runId === runId);
    if (record === undefined) {
        fail('unknown-run', `Unknown committee run: ${runId}`);
    }
    return record;
}

/**
 * Workflow history for one run straight from the workforce runtime:
 * the role tasks plus the audit entries that mention them.
 */
export function committeeWorkflowHistory(
    runtime: WorkforceRuntime,
    runId: string,
): {
    readonly tasks: ReadonlyArray<ReturnType<WorkforceRuntime['listTasks']>[number]>;
    readonly audit: ReadonlyArray<ReturnType<WorkforceRuntime['auditLog']>[number]>;
} {
    const taskIds = new Set(COMMITTEE_ROLE_IDS.map((role) => committeeTaskId(runId, role)));
    return {
        tasks: runtime.listTasks().filter((task) => taskIds.has(task.id)),
        audit: runtime
            .auditLog()
            .filter((entry) => entry.taskId !== undefined && taskIds.has(entry.taskId)),
    };
}

/* ------------------------------------------------------------------ */
/* Server-route-ready adapter                                          */
/* ------------------------------------------------------------------ */

export interface CommitteeRouteRequest {
    readonly method: string;
    readonly path: string;
    readonly body?: unknown;
}

export interface CommitteeRouteResponse {
    readonly status: number;
    readonly body: unknown;
}

export interface CommitteeRouteHandlerOptions {
    readonly runtime: WorkforceRuntime;
    readonly recordStore: CommitteeRecordStore;
    readonly workerId?: string;
    readonly now?: () => string;
}

/**
 * Pure route handler for mounting in the dashboard server:
 * - `GET  /api/v1/investment-committee/roles`
 * - `POST /api/v1/investment-committee/runs` `{runId, brief, maxRetries?}`
 * - `GET  /api/v1/investment-committee/runs`
 * - `GET  /api/v1/investment-committee/runs/:runId`
 * - `GET  /api/v1/investment-committee/runs/:runId/history`
 * Errors are `{error: {code, message}}` with 400/404/409 as fits.
 * Authentication/authorization stays with the host server, which
 * already gates every `/api/v1/` route.
 */
export function createInvestmentCommitteeRouteHandler(
    options: CommitteeRouteHandlerOptions,
): (request: CommitteeRouteRequest) => CommitteeRouteResponse {
    return (request: CommitteeRouteRequest): CommitteeRouteResponse => {
        try {
            const path = request.path.split('?')[0] ?? request.path;
            const segments = path.split('/').filter((segment) => segment.length > 0);
            const isBase =
                segments[0] === 'api' &&
                segments[1] === 'v1' &&
                segments[2] === 'investment-committee';
            if (!isBase) {
                return {
                    status: 404,
                    body: { error: { code: 'not-found', message: 'Unknown route.' } },
                };
            }
            if (request.method === 'GET' && segments[3] === 'roles' && segments.length === 4) {
                return {
                    status: 200,
                    body: {
                        roles: COMMITTEE_ROLE_IDS.map((role) => ({
                            role,
                            specialist: COMMITTEE_ROLE_SPECIALISTS[role],
                        })),
                    },
                };
            }
            if (request.method === 'POST' && segments[3] === 'runs' && segments.length === 4) {
                if (!isRecord(request.body)) {
                    fail('invalid-brief', 'Request body must be an object {runId, brief}.');
                }
                const record = runCommittee({
                    runtime: options.runtime,
                    recordStore: options.recordStore,
                    runId: reqString(request.body['runId'], 'runId'),
                    brief: request.body['brief'],
                    ...(options.workerId === undefined ? {} : { workerId: options.workerId }),
                    ...(options.now === undefined ? {} : { now: options.now }),
                    ...(typeof request.body['maxRetries'] === 'number'
                        ? { maxRetries: request.body['maxRetries'] }
                        : {}),
                });
                return { status: 201, body: { run: record } };
            }
            if (request.method === 'GET' && segments[3] === 'runs' && segments.length === 4) {
                return { status: 200, body: { runs: listCommitteeHistory(options.recordStore) } };
            }
            if (request.method === 'GET' && segments[3] === 'runs' && segments.length >= 5) {
                const runId = decodeURIComponent(segments[4] as string);
                if (segments.length === 5) {
                    return {
                        status: 200,
                        body: { run: getCommitteeRun(options.recordStore, runId) },
                    };
                }
                if (segments.length === 6 && segments[5] === 'history') {
                    getCommitteeRun(options.recordStore, runId);
                    return {
                        status: 200,
                        body: committeeWorkflowHistory(options.runtime, runId),
                    };
                }
            }
            return {
                status: 404,
                body: { error: { code: 'not-found', message: 'Unknown route.' } },
            };
        } catch (error) {
            if (error instanceof CommitteeError) {
                const status =
                    error.code === 'unknown-run'
                        ? 404
                        : error.code === 'run-conflict' || error.code === 'workflow-incomplete'
                          ? 409
                          : 400;
                return { status, body: { error: { code: error.code, message: error.message } } };
            }
            throw error;
        }
    };
}
