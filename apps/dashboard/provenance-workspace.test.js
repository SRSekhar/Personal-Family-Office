import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { analyzeFamilyWealth, annotateFamilyNetWorth } from '@pfo/analytics';
import { Identifier } from '@pfo/core';
import {
    Currency,
    FIGURE_ORIGIN_CHANNELS,
    FIGURE_ORIGIN_LABELS,
    FIGURE_PROVENANCE_SCHEMA_VERSION,
    FamilyAccount,
    FamilyMember,
    InvestmentAccountType,
    ManualAssetHolding,
} from '@pfo/models';

import {
    FIGURE_PROVENANCE_SCHEMA_VERSION as UI_SCHEMA_VERSION,
    PROVENANCE_ORIGIN_CHANNELS,
    PROVENANCE_ORIGIN_LABELS,
    formatMinorUnits,
    mountProvenanceWorkspace,
    netWorthProvenanceViewModel,
    provenanceBadgeViewModel,
    provenanceDrillDownViewModel,
    provenanceWorkspaceCss,
    readProvenancedFigurePayload,
    renderNetWorthProvenanceCards,
    renderProvenanceBadge,
} from './provenance-workspace.js';

const AS_OF = new Date('2026-11-30T00:00:00.000Z');
const RECORDED_AT = '2026-12-01T10:00:00.000Z';

/** Golden payload from the canonical adapter, exactly as the API slice will serve it. */
function goldenPayload(overrides = {}) {
    const input = {
        currency: Currency.INR,
        asOf: AS_OF,
        members: [new FamilyMember(Identifier.create('member-1'), 'Asha')],
        accounts: [
            new FamilyAccount(Identifier.create('acct-1'), 'Brokerage', {
                memberId: 'member-1',
                institutionId: 'inst-1',
                type: InvestmentAccountType.Brokerage,
                currency: Currency.INR,
                ownershipBasis: 'actual',
                fractionalSharesAllowed: false,
            }),
        ],
        holdings: [
            {
                accountId: 'acct-1',
                instrumentId: 'INDEX-FUND',
                quantity: 10,
                costBasisMinorUnits: 900_000,
                valueMinorUnits: 1_000_000,
                unrealizedPnlMinorUnits: 100_000,
                realizedPnlMinorUnits: 0,
                dividendIncomeMinorUnits: 0,
                interestIncomeMinorUnits: 0,
                feesMinorUnits: 0,
                taxesMinorUnits: 0,
                ownershipBasis: 'actual',
                valuationBasis: 'verified',
            },
        ],
        manualHoldings: [
            new ManualAssetHolding(Identifier.create('manual-home'), {
                memberId: 'member-1',
                assetClass: 'real-estate',
                description: 'Home',
                valueMinorUnits: 50_000_000,
                ownershipBasis: 'actual',
                valuationBasis: 'manual-estimate',
                valuationSource: 'Owner estimate, November 2026',
                asOf: AS_OF,
                recordedAt: AS_OF,
            }),
        ],
        cash: [{ accountId: 'acct-1', cashMinorUnits: 100_000 }],
        liabilities: [
            {
                memberId: 'member-1',
                description: 'Home loan',
                amountMinorUnits: 400_000,
                basis: 'verified',
            },
        ],
        ...overrides,
    };
    const annotated = annotateFamilyNetWorth(analyzeFamilyWealth(input), input, {
        recordedAt: RECORDED_AT,
    });
    // Round-trip through JSON: the UI consumes the wire shape, not class instances.
    return JSON.parse(JSON.stringify(annotated));
}

function derivedFigure(overrides = {}) {
    return {
        value: 123_456,
        unavailableReason: null,
        provenanceStatus: 'recorded',
        provenance: {
            schemaVersion: 'figure-provenance-v1',
            origin: 'derived',
            source: { id: 'test-source', label: 'Test source' },
            asOf: AS_OF.toISOString(),
            recordedAt: RECORDED_AT,
            confidence: { kind: 'unknown' },
            inputs: [{ refId: 'a', role: 'cash', origin: 'manual' }],
            calculationPath: [{ stepId: 'total', label: 'Sum inputs', inputRefIds: ['a'] }],
            inputProvenanceComplete: true,
            ...overrides,
        },
    };
}

class FakeElement {
    constructor(tag) {
        this.tagName = tag.toUpperCase();
        this.children = [];
        this.className = '';
        this.ownText = '';
        this.ownerDocument = fakeDocument;
    }

    append(...nodes) {
        this.children.push(...nodes);
    }

    replaceChildren() {
        this.children = [];
    }

    set textContent(value) {
        this.ownText = value;
        this.children = [];
    }

    get textContent() {
        return this.ownText + this.children.map((child) => child.textContent).join('');
    }

    findAll(tag) {
        const found = this.tagName === tag ? [this] : [];
        for (const child of this.children) {
            found.push(...child.findAll(tag));
        }
        return found;
    }
}

const fakeDocument = { createElement: (tag) => new FakeElement(tag) };

/** Text a reader sees without expanding any collapsed drill-down. */
function textOutsideDetails(node) {
    if (node.tagName === 'DETAILS') {
        return '';
    }
    return node.ownText + node.children.map((child) => textOutsideDetails(child)).join('');
}

describe('provenance workspace (WP30-08 UI)', () => {
    it('mirrors the canonical schema vocabulary exactly', () => {
        expect(UI_SCHEMA_VERSION).toBe(FIGURE_PROVENANCE_SCHEMA_VERSION);
        expect([...PROVENANCE_ORIGIN_CHANNELS]).toEqual([...FIGURE_ORIGIN_CHANNELS]);
        expect({ ...PROVENANCE_ORIGIN_LABELS }).toEqual({ ...FIGURE_ORIGIN_LABELS });
    });

    it('renders the golden adapter payload with values copied exactly', () => {
        const model = netWorthProvenanceViewModel(goldenPayload());
        expect(model.currency).toBe('INR');
        expect(model.asOf).toBe(AS_OF.toISOString());
        const [verified, including] = model.cards;
        expect(verified.valueMinorUnits).toBe(700_000);
        expect(verified.valueLabel).toBe('₹7,000.00');
        expect(verified.missing).toBe(false);
        expect(verified.badge.originLabel).toBe('Derived (calculated)');
        expect(verified.badge.confidenceLabel).toMatch(/Confidence unknown/);
        expect(verified.badge.trust).toBe('recorded');
        // Cash origin is not recorded: named in the drill-down, never guessed,
        // and the incomplete-provenance warning is visible on the badge model.
        const cash = verified.drillDown.inputs.find((input) => input.role === 'cash');
        expect(cash.origin).toBeNull();
        expect(cash.originLabel).toBe('Origin not recorded');
        expect(verified.badge.warnings.join(' ')).toMatch(/Input provenance is incomplete/);
        expect(verified.drillDown.calculationPath.map((step) => step.stepId)).toEqual([
            'total-assets',
            'total-liabilities',
            'net-worth',
        ]);
        expect(including.valueMinorUnits).toBe(50_700_000);
        expect(including.valueLabel).toBe('₹5,07,000.00');
        // Estimated inputs under the including-estimates total are named.
        expect(including.badge.warnings.join(' ')).toMatch(/manual:manual-home/);
        const home = including.drillDown.inputs.find(
            (input) => input.role === 'estimated-manual-asset',
        );
        expect(home.originLabel).toBe('Estimate — not a verified figure');
        expect(home.sourceLabel).toBe('Owner estimate, November 2026');
        expect(including.drillDown.basisNote).toMatch(/manual estimates/);
    });

    it('keeps a suppressed total missing with its reason, never ₹0', () => {
        const payload = goldenPayload({ cash: [{ accountId: 'acct-1', cashMinorUnits: null }] });
        const model = netWorthProvenanceViewModel(payload);
        const verified = model.cards[0];
        expect(verified.missing).toBe(true);
        expect(verified.valueMinorUnits).toBeNull();
        expect(verified.valueLabel).toMatch(/^Cannot compute — /);
        expect(verified.valueLabel).not.toContain('₹0');
        expect(verified.drillDown.valueState).toBe('missing');
        expect(verified.unavailableReason).toBe(payload.netWorthVerified.unavailableReason);
    });

    it('shows an explicit zero as a present ₹0.00, distinct from missing', () => {
        const payload = goldenPayload();
        payload.netWorthVerified = { ...payload.netWorthVerified, value: 0 };
        const verified = netWorthProvenanceViewModel(payload).cards[0];
        expect(verified.missing).toBe(false);
        expect(verified.valueLabel).toBe('₹0.00');
        expect(verified.drillDown.valueState).toBe('present');
    });

    it('names excluded estimates as excluded, not as an empty household', () => {
        const figure = derivedFigure({
            inputs: [
                {
                    refId: 'no-assets-included',
                    role: 'no-verified-assets-estimates-excluded',
                    origin: 'derived',
                },
            ],
            calculationPath: [
                { stepId: 'total', label: 'Sum inputs', inputRefIds: ['no-assets-included'] },
            ],
        });
        const drillDown = provenanceDrillDownViewModel(figure);
        expect(drillDown.inputs[0].excluded).toBe(true);
        expect(drillDown.inputs[0].roleLabel).toMatch(/excluded from the verified total/);
        expect(drillDown.inputs[0].roleLabel).not.toMatch(/empty household/i);
    });

    it('labels demo/fixture chains untrusted and refuses laundered confidence', () => {
        const demoInput = derivedFigure({
            inputs: [{ refId: 'a', role: 'cash', origin: 'fixture' }],
        });
        const badge = provenanceBadgeViewModel(demoInput);
        expect(badge.trust).toBe('untrusted-synthetic');
        expect(badge.warnings.join(' ')).toMatch(/Untrusted: demo\/fixture/);

        const laundered = derivedFigure({
            inputs: [{ refId: 'a', role: 'cash', origin: 'demo' }],
            confidence: { kind: 'declared', basisPoints: 9000, basis: 'looks fine' },
        });
        expect(() => provenanceBadgeViewModel(laundered)).toThrow(/may not carry declared/);

        const demoFigure = {
            value: 100,
            unavailableReason: null,
            provenance: {
                schemaVersion: 'figure-provenance-v1',
                origin: 'demo',
                source: { id: 'demo', label: 'Demo seed' },
                asOf: AS_OF.toISOString(),
                recordedAt: RECORDED_AT,
                confidence: { kind: 'unknown' },
                inputProvenanceComplete: true,
            },
        };
        expect(provenanceBadgeViewModel(demoFigure).trust).toBe('untrusted-synthetic');
        expect(provenanceBadgeViewModel(demoFigure).originLabel).toMatch(/Demo data/);
    });

    it('shows declared confidence with its basis and names estimated inputs', () => {
        const figure = derivedFigure({
            inputs: [{ refId: 'a', role: 'estimated-holding', origin: 'estimated' }],
            confidence: {
                kind: 'declared',
                basisPoints: 8250,
                basis: 'Reconciled 33 of 40 statement lines',
            },
        });
        const badge = provenanceBadgeViewModel(figure);
        expect(badge.confidenceLabel).toBe('Declared confidence 82.5%');
        expect(badge.confidenceBasis).toBe('Reconciled 33 of 40 statement lines');
        expect(badge.warnings.join(' ')).toMatch(/estimated input/);
        // Full confidence over an estimated input is refused, as in the schema.
        const full = derivedFigure({
            inputs: [{ refId: 'a', role: 'estimated-holding', origin: 'estimated' }],
            confidence: { kind: 'declared', basisPoints: 10_000, basis: 'certain' },
        });
        expect(() => provenanceBadgeViewModel(full)).toThrow(/Full declared confidence/);
    });

    it('preserves legacy figures as not-recorded, zero and missing alike', () => {
        const zero = readProvenancedFigurePayload({ value: 0, unavailableReason: null });
        expect(zero).toMatchObject({
            value: 0,
            provenance: null,
            provenanceStatus: 'not-recorded',
        });
        const badge = provenanceBadgeViewModel({ value: 0, unavailableReason: null });
        expect(badge.trust).toBe('not-recorded');
        expect(badge.originLabel).toBe('Provenance not recorded');
        const missing = provenanceDrillDownViewModel({
            value: null,
            unavailableReason: 'statement not imported',
        });
        expect(missing.valueState).toBe('missing');
        expect(missing.unavailableReason).toBe('statement not imported');
        // A status claim that disagrees with the payload is tampering.
        expect(() =>
            readProvenancedFigurePayload({
                value: 0,
                unavailableReason: null,
                provenanceStatus: 'recorded',
            }),
        ).toThrow(/disagrees/);
        expect(() => readProvenancedFigurePayload({ unavailableReason: null })).toThrow(
            /missing is null, never absent/,
        );
        expect(() =>
            readProvenancedFigurePayload({ value: null, unavailableReason: null }),
        ).toThrow(/missing is not zero/);
    });

    it('refuses tampered payloads fail-closed', () => {
        expect(() => provenanceBadgeViewModel(derivedFigure({ origin: 'trusted-ish' }))).toThrow(
            /unrecognised origin/,
        );
        const unknownField = derivedFigure();
        unknownField.provenance.surprise = true;
        expect(() => provenanceBadgeViewModel(unknownField)).toThrow(/unknown field "surprise"/);
        const dangling = derivedFigure({
            calculationPath: [{ stepId: 'total', label: 'Sum', inputRefIds: ['ghost'] }],
        });
        expect(() => provenanceBadgeViewModel(dangling)).toThrow(/dangling/);
        const doubleCounted = derivedFigure({
            inputs: [
                { refId: 'a', role: 'cash', origin: 'manual' },
                { refId: 'b', role: 'cash', origin: 'manual' },
            ],
            calculationPath: [
                { stepId: 's1', label: 'One', inputRefIds: ['a', 'a'] },
                { stepId: 'total', label: 'Two', inputRefIds: ['s1', 'b'] },
            ],
        });
        expect(() => provenanceBadgeViewModel(doubleCounted)).toThrow(/exactly once/);
        const completenessLie = derivedFigure({
            inputs: [{ refId: 'a', role: 'cash' }],
            inputProvenanceComplete: true,
        });
        expect(() => provenanceBadgeViewModel(completenessLie)).toThrow(
            /inputProvenanceComplete disagrees/,
        );
        const incompleteDeclared = derivedFigure({
            inputs: [{ refId: 'a', role: 'cash' }],
            inputProvenanceComplete: false,
            confidence: { kind: 'declared', basisPoints: 5000, basis: 'half' },
        });
        expect(() => provenanceBadgeViewModel(incompleteDeclared)).toThrow(
            /complete input provenance/,
        );
    });

    it('refuses mismatched, unknown-field and sub-paise net-worth payloads', () => {
        const payload = goldenPayload();
        expect(() => netWorthProvenanceViewModel({ ...payload, extra: 1 })).toThrow(
            /unknown field "extra"/,
        );
        expect(() =>
            netWorthProvenanceViewModel({ ...payload, asOf: '2026-12-31T00:00:00.000Z' }),
        ).toThrow(/as-of does not match/);
        const subPaise = goldenPayload();
        subPaise.netWorthVerified = { ...subPaise.netWorthVerified, value: 700_000.5 };
        expect(() => netWorthProvenanceViewModel(subPaise)).toThrow(/sub-paise/);
    });

    it('formats minor units exactly and refuses non-integers', () => {
        expect(formatMinorUnits(0, 'INR')).toBe('₹0.00');
        expect(formatMinorUnits(-123_456, 'INR')).toBe('−₹1,234.56');
        expect(formatMinorUnits(123_456_789_012, 'INR')).toBe('₹1,23,45,67,890.12');
        expect(formatMinorUnits(105, 'USD')).toBe('USD 1.05');
        expect(() => formatMinorUnits(1.5, 'INR')).toThrow(/safe integer/);
        expect(() => formatMinorUnits(null, 'INR')).toThrow(/safe integer/);
    });

    it('renders cards with badge, focusable drill-down and no innerHTML sink', () => {
        const section = renderNetWorthProvenanceCards(fakeDocument, goldenPayload());
        const text = section.textContent;
        expect(text).toContain('Net worth (verified)');
        expect(text).toContain('₹7,000.00');
        expect(text).toContain('Derived (calculated)');
        expect(text).toContain('Where this figure came from');
        expect(text).toContain('Origin not recorded');
        expect(text).toContain('Total assets minus total liabilities');
        expect(section.findAll('DETAILS')).toHaveLength(2);
        expect(section.findAll('SUMMARY')).toHaveLength(2);
        const source = readFileSync(new URL('./provenance-workspace.js', import.meta.url), 'utf8');
        expect(source).not.toContain('innerHTML');
    });

    it('renders every warning visibly outside the collapsed drill-down', () => {
        const section = renderNetWorthProvenanceCards(fakeDocument, goldenPayload());
        const visible = textOutsideDetails(section);
        // Incomplete-provenance (verified card) and estimated-input
        // (including-estimates card) warnings are seen without
        // expanding either <details>.
        expect(visible).toMatch(/Input provenance is incomplete/);
        expect(visible).toMatch(/Includes estimated input/);
        expect(visible).toMatch(/manual:manual-home/);
        // And they are not duplicated inside the drill-downs.
        for (const details of section.findAll('DETAILS')) {
            expect(details.textContent).not.toMatch(/Input provenance is incomplete/);
            expect(details.textContent).not.toMatch(/Includes estimated input/);
        }
        // Synthetic-chain and legacy warnings are visible on the badge itself.
        const synthetic = renderProvenanceBadge(
            fakeDocument,
            derivedFigure({ inputs: [{ refId: 'a', role: 'cash', origin: 'fixture' }] }),
        );
        expect(synthetic.findAll('DETAILS')).toHaveLength(0);
        expect(textOutsideDetails(synthetic)).toMatch(/Untrusted: demo\/fixture/);
        const legacy = renderProvenanceBadge(fakeDocument, {
            value: 0,
            unavailableReason: null,
        });
        expect(textOutsideDetails(legacy)).toMatch(/predates provenance recording/);
    });

    it('mounts into a host and renders a refusal instead of a zeroed card', () => {
        const host = new FakeElement('div');
        mountProvenanceWorkspace(host, goldenPayload());
        expect(host.textContent).toContain('₹5,07,000.00');
        mountProvenanceWorkspace(host, { currency: 'INR', asOf: 'not-a-date' });
        expect(host.textContent).toMatch(/Net-worth provenance unavailable/);
        expect(host.textContent).not.toContain('₹0.00');
    });

    it('scopes CSS to design tokens with 320px containment and a focus ring', () => {
        const css = provenanceWorkspaceCss();
        expect(css).toContain('.provenance-workspace {');
        expect(css).toContain('var(--pfo-color-ink)');
        expect(css).toContain('minmax(min(100%, 260px), 1fr)');
        expect(css).toContain(':focus-visible');
        expect(css).toContain('var(--pfo-color-focus-ring)');
        // No hard-coded colours in the scoped rules (token definitions aside).
        const scoped = css.slice(css.indexOf('.provenance-workspace { color'));
        expect(scoped).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
        // Every selector is scoped under the workspace root, so no
        // rule can leak or collide once shell-mounted.
        const selectors = scoped
            .split('}')
            .map((rule) => rule.split('{')[0].trim())
            .filter((selector) => selector !== '')
            .flatMap((selector) => selector.split(',').map((part) => part.trim()));
        expect(selectors.length).toBeGreaterThan(10);
        for (const selector of selectors) {
            expect(selector.startsWith('.provenance-workspace')).toBe(true);
        }
    });

    it('mounts without an injected style element; shell CSS mirrors the scoped rules', () => {
        // WP30-05B-2 mount defect: the shell CSP (style-src 'self',
        // no unsafe-inline) blocks dynamically inserted <style>
        // blocks, so the workspace must not inject one and the
        // shell stylesheet carries the scoped rules instead.
        const host = new FakeElement('div');
        mountProvenanceWorkspace(host, goldenPayload());
        expect(host.findAll('STYLE')).toHaveLength(0);
        const shellCss = readFileSync(new URL('./styles.css', import.meta.url), 'utf8');
        const scoped = provenanceWorkspaceCss().slice(
            provenanceWorkspaceCss().indexOf('.provenance-workspace { color'),
        );
        for (const rule of scoped.split('}').map((part) => part.trim()).filter(Boolean)) {
            const selector = rule.split('{')[0].trim();
            expect(shellCss, `styles.css must carry ${selector}`).toContain(selector);
        }
        expect(shellCss).toContain('.figure-provenance-panel{');
    });
});
