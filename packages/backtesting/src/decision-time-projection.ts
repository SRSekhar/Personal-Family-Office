import type {
    BacktestBarObservation,
    BacktestRunConfiguration,
    BacktestRunValidationContext,
    BacktestUniverseMembership,
    CorporateActionEvidence,
    IsoTimestamp
} from './contracts.js';
import { validateBacktestRunConfiguration } from './validation.js';

/**
 * Decision-time (bitemporal) projection — TIME-007 / UNI-007.
 *
 * A backtest decision made at timestamp T may only see information that was
 * knowable at T. This module is the pure, deterministic layer that enforces
 * that rule. It invents no market data, calls no provider, and mutates
 * nothing: it only filters and resolves the immutable observations it is
 * given.
 *
 * Visibility rule for a bar version at decision time T (ADR-IPM-08,
 * "historical observation is eligible at decision time only if its
 * availability timestamp is at or before that decision time and its
 * recorded-at timestamp is at or before the run's recorded-at cutoff"):
 * - the bar must have completed (`endAt <= T`);
 * - `availableAt` must be present and `availableAt <= T` — a missing
 *   availability timestamp is never inferred, so the bar is withheld
 *   (fail-closed) and disclosed;
 * - `recordedAt <= recordedAtCutoff` — the run-level PFO knowledge-state
 *   cutoff selects which recorded revisions are eligible at all.
 *
 * Deliberate non-rule: `recordedAt` is NOT required to precede the decision
 * time. `recordedAt` is when PFO imported the observation; `availableAt`
 * is when it became available to market participants. Requiring
 * `recordedAt <= T` would conflate PFO import lag with market availability
 * and hide a bar at its own availability time. The historical
 * decision-maker is modelled on market availability, while the run cutoff
 * bounds which PFO revisions may be replayed. A correction whose
 * `availableAt` precedes T is therefore visible at T even if PFO recorded
 * it later; a correction whose `availableAt` follows T is not.
 *
 * Corrections: several versions of the same bar (same instrument, interval
 * and `startAt`, e.g. from successive dataset versions) may be supplied.
 * Among the versions visible at T, the latest `recordedAt` wins, then the
 * latest `availableAt`. Historical versions are preserved in the input and
 * never rewritten. Two visible versions with identical `recordedAt` and
 * `availableAt` but different values are an upstream data defect with no
 * principled winner: the bar is withheld entirely and disclosed as
 * ambiguous rather than guessed.
 *
 * Universe membership at T (ADR-IPM-08: membership must be effective and
 * knowable at the simulated decision time): a membership fact is visible
 * only when `availableAt` is present and `<= T` and
 * `recordedAt <= recordedAtCutoff`, and it covers T when
 * `effectiveFrom <= T < effectiveTo` (or no `effectiveTo`). Among visible
 * facts covering T for one instrument, the latest `recordedAt` wins (a
 * retroactive correction supersedes the earlier fact without rewriting
 * historical knowledge), then the latest `availableAt`; an exact tie with
 * conflicting status withholds the instrument and is disclosed. An
 * instrument with no visible covering fact is not a member at T; whether
 * any fact exists but is not yet knowable is disclosed, because that is
 * exactly the survivorship-bias exposure.
 *
 * Boundaries are inclusive on the knowable side and half-open on the
 * effective side: `availableAt == T` is visible, `effectiveFrom == T` is
 * included, `effectiveTo == T` is excluded, `endAt == T` is complete.
 * All comparisons are lexicographic on canonical UTC ISO-8601 strings,
 * which order identically to chronological order. Results are independent
 * of input order: inputs are sorted internally and outputs are sorted.
 *
 * Corporate-action visibility at T (CORP-004) follows the same
 * knowability rule, with one deliberate addition: an event is visible
 * only when it is BOTH knowable (`availableAt <= T`) AND effective
 * (`effectiveAt <= T`). An action announced before its effective date
 * is therefore NOT exposed to earlier decisions — the projection does
 * not let a strategy anticipate an action that has not yet taken
 * effect. That is a fail-closed simplification, recorded as an open
 * decision in the ADR: a future increment could expose announced-future
 * actions as information while still gating enforcement on
 * `effectiveAt`. Corrections resolve like bars: among the visible
 * versions of one `eventId`, the latest `recordedAt` wins, then the
 * latest `availableAt`; an exact tie with conflicting values withholds
 * the whole event rather than guessing. The projection itself never
 * excludes an instrument or adjusts a price — it only reports which
 * events a decision may see; enforcement is the simulator's job, under
 * the run's configured corporate-action policy.
 */

export type DecisionTimeWithheldReason =
    | 'bar-not-complete'
    | 'not-yet-available'
    | 'missing-available-at'
    | 'recorded-after-cutoff'
    | 'ambiguous-correction'
    | 'membership-not-yet-known'
    | 'membership-missing-available-at'
    | 'membership-recorded-after-cutoff'
    | 'membership-ambiguous-correction';

export type DecisionTimeWithheldCorporateActionReason =
    | 'corporate-action-not-yet-effective'
    | 'corporate-action-not-yet-available'
    | 'corporate-action-missing-available-at'
    | 'corporate-action-recorded-after-cutoff'
    | 'corporate-action-ambiguous-correction';

export interface DecisionTimeWithheldCorporateAction {
    readonly eventId: string;
    readonly evidenceId?: string;
    readonly instrumentId: string;
    readonly type?: string;
    readonly effectiveAt?: IsoTimestamp;
    readonly reason: DecisionTimeWithheldCorporateActionReason;
    readonly detail: string;
}

export interface DecisionTimeWithheldBar {
    readonly instrumentId: string;
    readonly interval: string;
    readonly startAt: IsoTimestamp;
    readonly endAt: IsoTimestamp;
    readonly reason: DecisionTimeWithheldReason;
    readonly detail: string;
}

export interface DecisionTimeWithheldMembership {
    readonly instrumentId: string;
    readonly membershipId?: string;
    readonly reason: DecisionTimeWithheldReason;
    readonly detail: string;
}

export interface DecisionTimeProjectionInput {
    readonly decisionAt: IsoTimestamp;
    /** Run-level PFO knowledge-state cutoff; bounds which recorded revisions are eligible. */
    readonly recordedAtCutoff: IsoTimestamp;
    readonly bars: readonly BacktestBarObservation[];
    readonly memberships: readonly BacktestUniverseMembership[];
    readonly universePointInTimeComplete: boolean;
    readonly universeSelection: 'point-in-time' | 'static-exploratory';
    readonly survivorshipBiasAcknowledged: boolean;
    /** Corporate-action evidence supplied for the run, if any. Absent means none was supplied. */
    readonly corporateActions?: readonly CorporateActionEvidence[];
}

export interface DecisionTimeView {
    readonly decisionAt: IsoTimestamp;
    readonly recordedAtCutoff: IsoTimestamp;
    /** Resolved visible bar versions, sorted by instrumentId then startAt. */
    readonly bars: readonly BacktestBarObservation[];
    /** Instruments that are members at the decision time, sorted. */
    readonly memberInstrumentIds: readonly string[];
    readonly withheldBars: readonly DecisionTimeWithheldBar[];
    readonly withheldMemberships: readonly DecisionTimeWithheldMembership[];
    /** Instruments with a membership fact on record but none visible/covering at T. */
    readonly unknownMembershipInstrumentIds: readonly string[];
    /** Resolved visible corporate-action versions at T, sorted by instrumentId, effectiveAt, eventId. */
    readonly corporateActions: readonly CorporateActionEvidence[];
    /** Corporate-action evidence withheld at T, with the reason for each record. */
    readonly withheldCorporateActions: readonly DecisionTimeWithheldCorporateAction[];
    /** Human-readable disclosures for this decision time, including survivorship limits. */
    readonly disclosures: readonly string[];
    readonly survivorshipBiasStatement: string;
}

function requireTimestamp(value: unknown, label: string): asserts value is string {
    if (typeof value !== 'string' || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) {
        throw new RangeError(label + ' must be a canonical UTC ISO-8601 timestamp.');
    }
}

function barKey(bar: BacktestBarObservation): string {
    return JSON.stringify([bar.instrumentId, bar.interval, bar.startAt]);
}

function barFingerprint(bar: BacktestBarObservation): string {
    return JSON.stringify([
        bar.instrumentId, bar.providerInstrumentId ?? null, bar.interval, bar.startAt, bar.endAt,
        bar.open, bar.high, bar.low, bar.close, bar.currency, bar.volume ?? null,
        bar.adjustmentBasis, bar.marketTimeZone, bar.availableAt ?? null, bar.recordedAt
    ]);
}

function compareBars(a: BacktestBarObservation, b: BacktestBarObservation): number {
    if (a.instrumentId !== b.instrumentId) {
        return a.instrumentId < b.instrumentId ? -1 : 1;
    }
    if (a.startAt !== b.startAt) {
        return a.startAt < b.startAt ? -1 : 1;
    }
    if (a.interval !== b.interval) {
        return a.interval < b.interval ? -1 : 1;
    }
    if (a.endAt !== b.endAt) {
        return a.endAt < b.endAt ? -1 : 1;
    }
    return 0;
}

/** Resolve one bar identity to its visible version at the decision time, or withhold it. */
function resolveBarGroup(
    group: readonly BacktestBarObservation[],
    decisionAt: IsoTimestamp,
    recordedAtCutoff: IsoTimestamp,
    withheld: DecisionTimeWithheldBar[]
): BacktestBarObservation | undefined {
    const first = group[0];
    if (!first) {
        return undefined;
    }
    const visible: BacktestBarObservation[] = [];
    for (const bar of group) {
        if (bar.endAt > decisionAt) {
            withheld.push({
                instrumentId: bar.instrumentId, interval: bar.interval, startAt: bar.startAt, endAt: bar.endAt,
                reason: 'bar-not-complete',
                detail: `Bar ending ${bar.endAt} had not completed at decision time ${decisionAt}.`
            });
        } else if (bar.availableAt === undefined) {
            withheld.push({
                instrumentId: bar.instrumentId, interval: bar.interval, startAt: bar.startAt, endAt: bar.endAt,
                reason: 'missing-available-at',
                detail: 'Bar has no availableAt evidence, so its decision-time visibility cannot be established.'
            });
        } else if (bar.availableAt > decisionAt) {
            withheld.push({
                instrumentId: bar.instrumentId, interval: bar.interval, startAt: bar.startAt, endAt: bar.endAt,
                reason: 'not-yet-available',
                detail: `Bar became available at ${bar.availableAt}, after decision time ${decisionAt}.`
            });
        } else if (bar.recordedAt > recordedAtCutoff) {
            withheld.push({
                instrumentId: bar.instrumentId, interval: bar.interval, startAt: bar.startAt, endAt: bar.endAt,
                reason: 'recorded-after-cutoff',
                detail: `Bar was recorded at ${bar.recordedAt}, after the run recordedAt cutoff ${recordedAtCutoff}.`
            });
        } else {
            visible.push(bar);
        }
    }
    if (visible.length === 0) {
        return undefined;
    }
    const sorted = [...visible].sort((a, b) => {
        if (a.recordedAt !== b.recordedAt) {
            return a.recordedAt < b.recordedAt ? 1 : -1;
        }
        if ((a.availableAt ?? '') !== (b.availableAt ?? '')) {
            return (a.availableAt ?? '') < (b.availableAt ?? '') ? 1 : -1;
        }
        return 0;
    });
    const winner = sorted[0];
    if (!winner) {
        return undefined;
    }
    const tied = sorted.filter((bar) => bar.recordedAt === winner.recordedAt
        && (bar.availableAt ?? '') === (winner.availableAt ?? ''));
    const fingerprints = new Set(tied.map((bar) => barFingerprint(bar)));
    if (fingerprints.size > 1) {
        withheld.push({
            instrumentId: winner.instrumentId, interval: winner.interval, startAt: winner.startAt, endAt: winner.endAt,
            reason: 'ambiguous-correction',
            detail: `${String(tied.length)} visible versions share recordedAt ${winner.recordedAt} and availableAt ${winner.availableAt ?? 'unknown'} with different values; no version can be chosen without guessing.`
        });
        return undefined;
    }
    return winner;
}

/** Resolve membership for one instrument at the decision time. */
function resolveMembershipGroup(
    instrumentId: string,
    group: readonly BacktestUniverseMembership[],
    decisionAt: IsoTimestamp,
    recordedAtCutoff: IsoTimestamp,
    withheld: DecisionTimeWithheldMembership[]
): 'included' | 'excluded' | 'unknown' {
    const visible: BacktestUniverseMembership[] = [];
    for (const fact of group) {
        if (fact.availableAt === undefined) {
            withheld.push({
                instrumentId, membershipId: fact.id,
                reason: 'membership-missing-available-at',
                detail: `Membership ${fact.id} has no availableAt evidence, so its decision-time visibility cannot be established.`
            });
        } else if (fact.availableAt > decisionAt) {
            withheld.push({
                instrumentId, membershipId: fact.id,
                reason: 'membership-not-yet-known',
                detail: `Membership ${fact.id} became knowable at ${fact.availableAt}, after decision time ${decisionAt}.`
            });
        } else if (fact.recordedAt > recordedAtCutoff) {
            withheld.push({
                instrumentId, membershipId: fact.id,
                reason: 'membership-recorded-after-cutoff',
                detail: `Membership ${fact.id} was recorded at ${fact.recordedAt}, after the run recordedAt cutoff ${recordedAtCutoff}.`
            });
        } else {
            visible.push(fact);
        }
    }
    const covering = visible.filter((fact) => fact.effectiveFrom <= decisionAt
        && (fact.effectiveTo === undefined || decisionAt < fact.effectiveTo));
    if (covering.length === 0) {
        return 'unknown';
    }
    const sorted = [...covering].sort((a, b) => {
        if (a.recordedAt !== b.recordedAt) {
            return a.recordedAt < b.recordedAt ? 1 : -1;
        }
        if ((a.availableAt ?? '') !== (b.availableAt ?? '')) {
            return (a.availableAt ?? '') < (b.availableAt ?? '') ? 1 : -1;
        }
        return 0;
    });
    const winner = sorted[0];
    if (!winner) {
        return 'unknown';
    }
    const tied = sorted.filter((fact) => fact.recordedAt === winner.recordedAt
        && (fact.availableAt ?? '') === (winner.availableAt ?? ''));
    if (new Set(tied.map((fact) => fact.status)).size > 1) {
        withheld.push({
            instrumentId, membershipId: winner.id,
            reason: 'membership-ambiguous-correction',
            detail: `${String(tied.length)} visible membership facts share recordedAt ${winner.recordedAt} and availableAt ${winner.availableAt ?? 'unknown'} with conflicting status; the instrument is not treated as a member.`
        });
        return 'unknown';
    }
    return winner.status;
}

function corporateActionFingerprint(event: CorporateActionEvidence): string {
    return JSON.stringify([
        event.eventId, event.instrumentId, event.type, event.effectiveAt,
        event.availableAt, event.recordedAt, event.sourceKind, event.sourceEvidenceId,
        event.factor ?? null, event.amountPerShareMinorUnits ?? null
    ]);
}

function compareCorporateActions(a: CorporateActionEvidence, b: CorporateActionEvidence): number {
    if (a.instrumentId !== b.instrumentId) {
        return a.instrumentId < b.instrumentId ? -1 : 1;
    }
    if (a.effectiveAt !== b.effectiveAt) {
        return a.effectiveAt < b.effectiveAt ? -1 : 1;
    }
    if (a.eventId !== b.eventId) {
        return a.eventId < b.eventId ? -1 : 1;
    }
    return 0;
}

/** Resolve one corporate action (`eventId`) to its visible version at the decision time, or withhold it. */
function resolveCorporateActionGroup(
    group: readonly CorporateActionEvidence[],
    decisionAt: IsoTimestamp,
    recordedAtCutoff: IsoTimestamp,
    withheld: DecisionTimeWithheldCorporateAction[]
): CorporateActionEvidence | undefined {
    const first = group[0];
    if (!first) {
        return undefined;
    }
    const visible: CorporateActionEvidence[] = [];
    for (const event of group) {
        // Read through `unknown`: the projection is pure and may receive
        // unvalidated runtime input, so a missing/non-string availableAt
        // must withhold fail-closed here even though the type requires it
        // (validation rejects such records before a run reaches this point).
        const availableAt: unknown = event.availableAt;
        if (typeof availableAt !== 'string' || !Number.isFinite(Date.parse(availableAt))) {
            withheld.push({
                eventId: event.eventId, evidenceId: event.id, instrumentId: event.instrumentId,
                type: event.type, effectiveAt: event.effectiveAt,
                reason: 'corporate-action-missing-available-at',
                detail: `Corporate-action evidence ${event.id} has no usable availableAt evidence, so its decision-time visibility cannot be established.`
            });
        } else if (availableAt > decisionAt) {
            withheld.push({
                eventId: event.eventId, evidenceId: event.id, instrumentId: event.instrumentId,
                type: event.type, effectiveAt: event.effectiveAt,
                reason: 'corporate-action-not-yet-available',
                detail: `Corporate action ${event.eventId} (${event.type}) for ${event.instrumentId} became knowable at ${event.availableAt}, after decision time ${decisionAt}.`
            });
        } else if (event.effectiveAt > decisionAt) {
            withheld.push({
                eventId: event.eventId, evidenceId: event.id, instrumentId: event.instrumentId,
                type: event.type, effectiveAt: event.effectiveAt,
                reason: 'corporate-action-not-yet-effective',
                detail: `Corporate action ${event.eventId} (${event.type}) for ${event.instrumentId} is effective at ${event.effectiveAt}, after decision time ${decisionAt}; an action that has not yet taken effect is not exposed to the decision.`
            });
        } else if (event.recordedAt > recordedAtCutoff) {
            withheld.push({
                eventId: event.eventId, evidenceId: event.id, instrumentId: event.instrumentId,
                type: event.type, effectiveAt: event.effectiveAt,
                reason: 'corporate-action-recorded-after-cutoff',
                detail: `Corporate-action evidence ${event.id} was recorded at ${event.recordedAt}, after the run recordedAt cutoff ${recordedAtCutoff}.`
            });
        } else {
            visible.push(event);
        }
    }
    if (visible.length === 0) {
        return undefined;
    }
    const sorted = [...visible].sort((a, b) => {
        if (a.recordedAt !== b.recordedAt) {
            return a.recordedAt < b.recordedAt ? 1 : -1;
        }
        if (a.availableAt !== b.availableAt) {
            return a.availableAt < b.availableAt ? 1 : -1;
        }
        // Tied versions that reach here are economically identical
        // (a conflicting tie is withheld below); the evidence id is
        // the deterministic tiebreak so input order cannot choose.
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
    const winner = sorted[0];
    if (!winner) {
        return undefined;
    }
    const tied = sorted.filter((event) => event.recordedAt === winner.recordedAt
        && event.availableAt === winner.availableAt);
    const fingerprints = new Set(tied.map((event) => corporateActionFingerprint(event)));
    if (fingerprints.size > 1) {
        withheld.push({
            eventId: winner.eventId, evidenceId: winner.id, instrumentId: winner.instrumentId,
            type: winner.type, effectiveAt: winner.effectiveAt,
            reason: 'corporate-action-ambiguous-correction',
            detail: `${String(tied.length)} visible versions of corporate action ${winner.eventId} share recordedAt ${winner.recordedAt} and availableAt ${winner.availableAt} with different values; no version can be chosen without guessing.`
        });
        return undefined;
    }
    return winner;
}

function buildSurvivorshipStatement(input: DecisionTimeProjectionInput, unknownMemberships: readonly string[]): string {
    if (input.universeSelection === 'static-exploratory') {
        return 'Static exploratory universe: membership is not resolved per decision time, so this view cannot be described as survivorship-bias-free. Survivorship bias is explicitly acknowledged by the run configuration, and any instrument that later entered or left the universe may be misrepresented at this decision time.';
    }
    if (!input.universePointInTimeComplete) {
        return 'Point-in-time universe evidence is incomplete: membership cannot be proven for every instrument at this decision time, so this view cannot be described as survivorship-bias-free.';
    }
    if (unknownMemberships.length > 0) {
        return `Point-in-time universe: membership is unknown at this decision time for ${unknownMemberships.join(', ')}; those instruments are excluded from membership here, and the view is not a proof of survivorship-bias freedom for them.`;
    }
    return 'Point-in-time universe with complete bitemporal membership evidence: every instrument considered has a membership fact effective and knowable at this decision time. This is evidence of point-in-time membership resolution, not a proof that the underlying universe definition is survivorship-bias-free.';
}

export function projectDecisionView(input: DecisionTimeProjectionInput): DecisionTimeView {
    requireTimestamp(input.decisionAt, 'Decision time');
    requireTimestamp(input.recordedAtCutoff, 'RecordedAt cutoff');
    if (!['point-in-time', 'static-exploratory'].includes(input.universeSelection)) {
        throw new RangeError('Universe selection mode is unsupported.');
    }
    if (typeof input.universePointInTimeComplete !== 'boolean') {
        throw new RangeError('Universe point-in-time completeness must be explicit.');
    }

    const withheldBars: DecisionTimeWithheldBar[] = [];
    const barGroups = new Map<string, BacktestBarObservation[]>();
    for (const bar of [...input.bars].sort(compareBars)) {
        const key = barKey(bar);
        const group = barGroups.get(key) ?? [];
        group.push(bar);
        barGroups.set(key, group);
    }
    const visibleBars: BacktestBarObservation[] = [];
    for (const group of barGroups.values()) {
        const resolved = resolveBarGroup(group, input.decisionAt, input.recordedAtCutoff, withheldBars);
        if (resolved) {
            visibleBars.push(resolved);
        }
    }
    visibleBars.sort(compareBars);
    withheldBars.sort((a, b) => {
        if (a.instrumentId !== b.instrumentId) {
            return a.instrumentId < b.instrumentId ? -1 : 1;
        }
        if (a.startAt !== b.startAt) {
            return a.startAt < b.startAt ? -1 : 1;
        }
        if (a.endAt !== b.endAt) {
            return a.endAt < b.endAt ? -1 : 1;
        }
        if (a.interval !== b.interval) {
            return a.interval < b.interval ? -1 : 1;
        }
        return a.reason < b.reason ? -1 : a.reason > b.reason ? 1 : 0;
    });

    const withheldMemberships: DecisionTimeWithheldMembership[] = [];
    const membershipGroups = new Map<string, BacktestUniverseMembership[]>();
    for (const fact of [...input.memberships].sort((a, b) => (a.instrumentId < b.instrumentId ? -1 : a.instrumentId > b.instrumentId ? 1 : 0))) {
        const group = membershipGroups.get(fact.instrumentId) ?? [];
        group.push(fact);
        membershipGroups.set(fact.instrumentId, group);
    }
    const memberInstrumentIds: string[] = [];
    const unknownMembershipInstrumentIds: string[] = [];
    for (const [instrumentId, group] of [...membershipGroups.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
        const status = resolveMembershipGroup(instrumentId, group, input.decisionAt, input.recordedAtCutoff, withheldMemberships);
        if (status === 'included') {
            memberInstrumentIds.push(instrumentId);
        } else if (status === 'unknown') {
            unknownMembershipInstrumentIds.push(instrumentId);
        }
    }
    memberInstrumentIds.sort();
    unknownMembershipInstrumentIds.sort();
    withheldMemberships.sort((a, b) => {
        if (a.instrumentId !== b.instrumentId) {
            return a.instrumentId < b.instrumentId ? -1 : 1;
        }
        if ((a.membershipId ?? '') !== (b.membershipId ?? '')) {
            return (a.membershipId ?? '') < (b.membershipId ?? '') ? -1 : 1;
        }
        return a.reason < b.reason ? -1 : a.reason > b.reason ? 1 : 0;
    });

    const withheldCorporateActions: DecisionTimeWithheldCorporateAction[] = [];
    const corporateActionGroups = new Map<string, CorporateActionEvidence[]>();
    for (const event of [...(input.corporateActions ?? [])].sort(compareCorporateActions)) {
        const group = corporateActionGroups.get(event.eventId) ?? [];
        group.push(event);
        corporateActionGroups.set(event.eventId, group);
    }
    const visibleCorporateActions: CorporateActionEvidence[] = [];
    for (const group of corporateActionGroups.values()) {
        const resolved = resolveCorporateActionGroup(group, input.decisionAt, input.recordedAtCutoff, withheldCorporateActions);
        if (resolved) {
            visibleCorporateActions.push(resolved);
        }
    }
    visibleCorporateActions.sort(compareCorporateActions);
    withheldCorporateActions.sort((a, b) => {
        if (a.instrumentId !== b.instrumentId) {
            return a.instrumentId < b.instrumentId ? -1 : 1;
        }
        if ((a.effectiveAt ?? '') !== (b.effectiveAt ?? '')) {
            return (a.effectiveAt ?? '') < (b.effectiveAt ?? '') ? -1 : 1;
        }
        if (a.eventId !== b.eventId) {
            return a.eventId < b.eventId ? -1 : 1;
        }
        if ((a.evidenceId ?? '') !== (b.evidenceId ?? '')) {
            return (a.evidenceId ?? '') < (b.evidenceId ?? '') ? -1 : 1;
        }
        return a.reason < b.reason ? -1 : a.reason > b.reason ? 1 : 0;
    });

    const survivorshipBiasStatement = buildSurvivorshipStatement(input, unknownMembershipInstrumentIds);
    const disclosures: string[] = [survivorshipBiasStatement];
    if (withheldBars.length > 0) {
        disclosures.push(`${String(withheldBars.length)} bar version(s) withheld at ${input.decisionAt}: ${withheldBars.map((bar) => `${bar.instrumentId}@${bar.startAt} (${bar.reason})`).join('; ')}.`);
    }
    if (withheldMemberships.length > 0) {
        disclosures.push(`${String(withheldMemberships.length)} membership fact(s) not knowable at ${input.decisionAt}: ${withheldMemberships.map((fact) => `${fact.instrumentId} (${fact.reason})`).join('; ')}.`);
    }
    if (visibleCorporateActions.length > 0) {
        disclosures.push(`${String(visibleCorporateActions.length)} corporate-action event(s) visible at ${input.decisionAt}: ${visibleCorporateActions.map((event) => `${event.type} for ${event.instrumentId}, effective ${event.effectiveAt} (event ${event.eventId})`).join('; ')}.`);
    }
    if (withheldCorporateActions.length > 0) {
        disclosures.push(`${String(withheldCorporateActions.length)} corporate-action evidence record(s) withheld at ${input.decisionAt}: ${withheldCorporateActions.map((event) => `${event.eventId} (${event.reason})`).join('; ')}.`);
    }
    if (input.universeSelection === 'static-exploratory' && !input.survivorshipBiasAcknowledged) {
        throw new RangeError('Static exploratory universe requires explicit survivorship-bias acknowledgement.');
    }

    return {
        decisionAt: input.decisionAt,
        recordedAtCutoff: input.recordedAtCutoff,
        bars: visibleBars,
        memberInstrumentIds,
        withheldBars,
        withheldMemberships,
        unknownMembershipInstrumentIds,
        corporateActions: visibleCorporateActions,
        withheldCorporateActions,
        disclosures,
        survivorshipBiasStatement
    };
}

export function projectDecisionTimeline(
    input: Omit<DecisionTimeProjectionInput, 'decisionAt'>,
    decisionTimes: readonly IsoTimestamp[]
): readonly DecisionTimeView[] {
    if (decisionTimes.length === 0) {
        throw new RangeError('A decision timeline requires at least one decision time.');
    }
    for (let index = 0; index < decisionTimes.length; index += 1) {
        const time = decisionTimes[index];
        if (time === undefined) {
            throw new RangeError('Decision times must be defined.');
        }
        requireTimestamp(time, 'Decision time');
        const previous = index > 0 ? decisionTimes[index - 1] : undefined;
        if (previous !== undefined && time <= previous) {
            throw new RangeError('Decision times must be strictly increasing.');
        }
    }
    return decisionTimes.map((decisionAt) => projectDecisionView({ ...input, decisionAt }));
}

/**
 * Contract-validated run entry point. Validates the run configuration
 * against its datasets, universe and calendar first (reusing
 * `validateBacktestRunConfiguration`), then projects one decision view per
 * requested decision time from the validated context. This is the entry
 * point a future simulator calls before making any decision: no decision
 * may be computed from unprojected data.
 *
 * Fail-closed for point-in-time-required runs: at any decision time, every
 * calendar session that has ended by that decision must have a visible bar
 * for every selected dataset instrument, and every selected instrument must
 * be a member. A withheld or missing bar, or a non-member instrument, makes
 * the run unavailable at that decision time instead of silently deciding on
 * a gap. Non-point-in-time runs return the views with their disclosures so
 * the caller can inspect what was withheld.
 *
 * Fail-closed for corporate actions regardless of the point-in-time
 * setting: an in-window corporate action whose visible versions tie on
 * recordedAt and availableAt with conflicting values is ambiguous, so
 * the run is unavailable at that decision time instead of deciding on a
 * guessed action. The run configuration's corporate-action policy gates
 * (validation) have already run by this point; the views returned here
 * carry the resolved visible events per decision time for the caller
 * (the simulator) to enforce.
 */
export function buildDecisionTimeViews(
    configuration: BacktestRunConfiguration,
    context: BacktestRunValidationContext,
    decisionTimes: readonly IsoTimestamp[]
): readonly DecisionTimeView[] {
    validateBacktestRunConfiguration(configuration, context);
    if (decisionTimes.length === 0) {
        throw new RangeError('A backtest run requires at least one decision time.');
    }
    for (const time of decisionTimes) {
        requireTimestamp(time, 'Decision time');
        if (time < configuration.startAt || time > configuration.endAt) {
            throw new RangeError('Decision times must fall within the backtest window.');
        }
    }
    const bars = context.datasets.flatMap((dataset) => dataset.bars);
    const views = projectDecisionTimeline(
        {
            recordedAtCutoff: configuration.recordedAtCutoff,
            bars,
            memberships: context.universe.memberships,
            corporateActions: context.corporateActions ?? [],
            universePointInTimeComplete: context.universe.pointInTimeComplete,
            universeSelection: configuration.universeSelection,
            survivorshipBiasAcknowledged: configuration.survivorshipBiasAcknowledged
        },
        [...decisionTimes].sort()
    );
    // Fail-closed on ambiguous corporate-action evidence: if the versions
    // of one action visible at a decision time tie on recordedAt and
    // availableAt with conflicting values, no version can be chosen
    // without guessing, and the action's effect on the run cannot be
    // established — the run is unavailable rather than decided on a
    // guessed action. Only actions for a selected instrument whose
    // effective time falls in the run window can affect the run.
    const selectedInstrumentIds = new Set(context.datasets.map((dataset) => dataset.instrument.instrumentId));
    for (const view of views) {
        for (const withheld of view.withheldCorporateActions) {
            if (withheld.reason === 'corporate-action-ambiguous-correction'
                && selectedInstrumentIds.has(withheld.instrumentId)
                && withheld.effectiveAt !== undefined
                && withheld.effectiveAt >= configuration.startAt
                && withheld.effectiveAt <= configuration.endAt) {
                throw new RangeError(
                    `Corporate-action evidence for ${withheld.instrumentId} (event ${withheld.eventId}, effective ${withheld.effectiveAt}) is ambiguous at decision time ${view.decisionAt}: conflicting versions share recordedAt and availableAt, so no version can be chosen without guessing and the run is unavailable.`
                );
            }
        }
    }
    if (configuration.pointInTimeRequired) {
        for (const view of views) {
            const expectedEnds = context.calendar.coverage.expectedBarEndAt
                .filter((endAt) => endAt <= view.decisionAt && endAt >= configuration.startAt);
            const visibleKeys = new Set(view.bars.map((bar) => JSON.stringify([bar.instrumentId, bar.endAt])));
            const missing: string[] = [];
            for (const dataset of context.datasets) {
                for (const endAt of expectedEnds) {
                    if (!visibleKeys.has(JSON.stringify([dataset.instrument.instrumentId, endAt]))) {
                        missing.push(`${dataset.instrument.instrumentId}@${endAt}`);
                    }
                }
            }
            if (missing.length > 0) {
                throw new RangeError(
                    `Point-in-time run is unavailable at decision time ${view.decisionAt}: ${String(missing.length)} expected bar(s) not visible (${missing.join('; ')}).`
                );
            }
            if (configuration.universeSelection === 'point-in-time') {
                const nonMembers = context.datasets
                    .map((dataset) => dataset.instrument.instrumentId)
                    .filter((id) => !view.memberInstrumentIds.includes(id));
                if (nonMembers.length > 0) {
                    throw new RangeError(
                        `Point-in-time run is unavailable at decision time ${view.decisionAt}: instrument(s) without point-in-time membership: ${nonMembers.join(', ')}.`
                    );
                }
            }
        }
    }
    return views;
}
