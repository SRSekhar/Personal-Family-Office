import type { AttributedClaim } from './provenance.js';
import { groupClaimsByProvenance, validateAttributedClaim } from './provenance.js';

/**
 * Investment thesis and bull/base/bear scenarios.
 *
 * A thesis is an interpretation of evidence and supplied metrics —
 * never a recommendation, never a price target, never a buy/sell
 * instruction. It assembles attributed claims (each labelled by
 * provenance), separates strengths from risks, and records what is
 * missing. A thesis with no verified facts at all is still
 * buildable, but it says so plainly in `evidenceStrength`.
 *
 * Scenarios are assumption sets, not forecasts. Each scenario
 * driver is a user assumption with an explicit value, unit and
 * source. The base scenario's drivers are checked against the bull
 * and bear drivers: a base driver outside the bull–bear range is
 * flagged in `orderingFlags` instead of silently accepted, because
 * a "base" case that is more optimistic than the "bull" case is a
 * modelling error, not a scenario.
 */

export interface ThesisInput {
    readonly subjectName: string;
    readonly asOf: string;
    /**
     * Claims the caller classifies as strengths, risks and open
     * questions. Classification is the caller's explicit judgement,
     * not inferred from wording: a verified fact can be a risk
     * (for example, debt doubling), and a model interpretation can
     * be a strength. Every claim still carries its provenance.
     */
    readonly strengths: readonly AttributedClaim[];
    readonly risks: readonly AttributedClaim[];
    readonly openQuestions: readonly AttributedClaim[];
    readonly missingInformation: readonly AttributedClaim[];
    readonly assumptions: readonly string[];
}

export interface InvestmentThesis {
    readonly subjectName: string;
    readonly asOf: string;
    readonly summary: string;
    readonly strengths: readonly AttributedClaim[];
    readonly risks: readonly AttributedClaim[];
    readonly openQuestions: readonly AttributedClaim[];
    readonly assumptions: readonly string[];
    readonly missingInformation: readonly AttributedClaim[];
    readonly evidenceStrength: 'no-verified-facts' | 'limited' | 'supported';
    readonly disclaimer: string;
}

const THESIS_DISCLAIMER =
    'This thesis is an interpretation of the supplied evidence and assumptions. It is not a recommendation, a price target, a valuation or a trade instruction, and it is not a prediction of future performance.';

export function buildInvestmentThesis(input: ThesisInput): InvestmentThesis {
    if (typeof input.subjectName !== 'string' || input.subjectName.trim().length === 0) {
        throw new RangeError('Thesis subjectName must be a non-empty string.');
    }
    if (Number.isNaN(Date.parse(input.asOf))) {
        throw new RangeError('Thesis asOf must be an ISO date or timestamp.');
    }
    const allClaims = [
        ...input.strengths,
        ...input.risks,
        ...input.openQuestions,
        ...input.missingInformation,
    ];
    for (const claim of allClaims) {
        validateAttributedClaim(claim);
    }
    for (const claim of input.missingInformation) {
        if (claim.attribution.kind !== 'missing-information') {
            throw new RangeError(
                "Thesis missingInformation entries must carry provenance kind 'missing-information'.",
            );
        }
    }
    for (const assumption of input.assumptions) {
        if (typeof assumption !== 'string' || assumption.trim().length === 0) {
            throw new RangeError('Thesis assumptions must be non-empty strings.');
        }
    }
    const grouped = groupClaimsByProvenance(allClaims);
    const verifiedCount = grouped['verified-fact'].length;
    const metricCount = grouped['provider-derived-metric'].length;
    const evidenceStrength: InvestmentThesis['evidenceStrength'] =
        verifiedCount === 0 && metricCount === 0
            ? 'no-verified-facts'
            : verifiedCount < 3
              ? 'limited'
              : 'supported';
    return {
        subjectName: input.subjectName,
        asOf: input.asOf,
        summary:
            `Investment thesis for ${input.subjectName} as of ${input.asOf}, built from ${String(allClaims.length)} attributed claim(s) ` +
            `(${String(verifiedCount)} verified fact(s), ${String(metricCount)} provider-derived metric(s)) with ${String(input.assumptions.length)} stated assumption(s). ` +
            (evidenceStrength === 'no-verified-facts'
                ? 'No verified facts support this thesis: treat it as an ungrounded interpretation.'
                : evidenceStrength === 'limited'
                  ? 'Evidence support is limited: check the missing-information list before relying on this thesis.'
                  : 'Evidence support is present for the claims listed.'),
        strengths: [...input.strengths],
        risks: [...input.risks],
        openQuestions: [...input.openQuestions],
        assumptions: [...input.assumptions],
        missingInformation: [...input.missingInformation],
        evidenceStrength,
        disclaimer: THESIS_DISCLAIMER,
    };
}

export interface ScenarioDriver {
    readonly name: string;
    readonly value: number;
    readonly unit: string;
    /** Where the assumption came from: who asserted it, and when. */
    readonly source: string;
}

export interface Scenario {
    readonly name: 'bull' | 'base' | 'bear';
    readonly narrative: string;
    readonly drivers: readonly ScenarioDriver[];
}

export interface ScenarioSet {
    readonly subjectName: string;
    readonly asOf: string;
    readonly scenarios: readonly Scenario[];
    readonly orderingFlags: readonly string[];
    readonly disclaimer: string;
}

const SCENARIO_DISCLAIMER =
    'Scenarios are assumption sets, not forecasts. Their drivers are user assumptions, not facts, and no probability or price outcome is attached unless the evidence supplies one.';

function validateScenario(scenario: Scenario): void {
    if (!['bull', 'base', 'bear'].includes(scenario.name)) {
        throw new RangeError(`Scenario name must be 'bull', 'base' or 'bear'.`);
    }
    if (typeof scenario.narrative !== 'string' || scenario.narrative.trim().length === 0) {
        throw new RangeError('Scenario narrative must be a non-empty string.');
    }
    if (scenario.drivers.length === 0) {
        throw new RangeError(
            `Scenario '${scenario.name}' must carry at least one driver assumption.`,
        );
    }
    for (const driver of scenario.drivers) {
        if (typeof driver.name !== 'string' || driver.name.length === 0) {
            throw new RangeError('Scenario driver name must be a non-empty string.');
        }
        if (typeof driver.value !== 'number' || !Number.isFinite(driver.value)) {
            throw new RangeError(`Scenario driver '${driver.name}' value must be a finite number.`);
        }
        if (typeof driver.unit !== 'string' || driver.unit.length === 0) {
            throw new RangeError(
                `Scenario driver '${driver.name}' unit must be a non-empty string.`,
            );
        }
        if (typeof driver.source !== 'string' || driver.source.length === 0) {
            throw new RangeError(
                `Scenario driver '${driver.name}' source must name where the assumption came from.`,
            );
        }
    }
}

export function buildScenarios(
    subjectName: string,
    asOf: string,
    scenarios: readonly Scenario[],
): ScenarioSet {
    if (typeof subjectName !== 'string' || subjectName.trim().length === 0) {
        throw new RangeError('Scenario subjectName must be a non-empty string.');
    }
    if (Number.isNaN(Date.parse(asOf))) {
        throw new RangeError('Scenario asOf must be an ISO date or timestamp.');
    }
    const names = scenarios.map((scenario) => scenario.name);
    for (const required of ['bull', 'base', 'bear'] as const) {
        if (!names.includes(required)) {
            throw new RangeError(`Scenario set must include a '${required}' scenario.`);
        }
    }
    if (new Set(names).size !== names.length) {
        throw new RangeError('Scenario set must contain each of bull, base and bear exactly once.');
    }
    for (const scenario of scenarios) {
        validateScenario(scenario);
    }
    const byName = new Map(scenarios.map((scenario) => [scenario.name, scenario]));
    const bull = byName.get('bull') as Scenario;
    const base = byName.get('base') as Scenario;
    const bear = byName.get('bear') as Scenario;
    const orderingFlags: string[] = [];
    const driverNames = new Set([
        ...bull.drivers.map((driver) => driver.name),
        ...base.drivers.map((driver) => driver.name),
        ...bear.drivers.map((driver) => driver.name),
    ]);
    for (const name of driverNames) {
        const bullDriver = bull.drivers.find((driver) => driver.name === name);
        const baseDriver = base.drivers.find((driver) => driver.name === name);
        const bearDriver = bear.drivers.find((driver) => driver.name === name);
        if (bullDriver === undefined || baseDriver === undefined || bearDriver === undefined) {
            orderingFlags.push(
                `Driver '${name}' is not present in all three scenarios; cross-scenario comparison is incomplete for it.`,
            );
            continue;
        }
        const low = Math.min(bullDriver.value, bearDriver.value);
        const high = Math.max(bullDriver.value, bearDriver.value);
        if (baseDriver.value < low || baseDriver.value > high) {
            orderingFlags.push(
                `Driver '${name}': base value ${String(baseDriver.value)} lies outside the bull–bear range [${String(low)}, ${String(high)}]; the base case is more extreme than an endpoint scenario.`,
            );
        }
    }
    return {
        subjectName,
        asOf,
        scenarios: [...scenarios],
        orderingFlags,
        disclaimer: SCENARIO_DISCLAIMER,
    };
}
