import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
    CONTRAST_PAIRS,
    DESIGN_TOKENS,
    VIEW_STATES,
    contrastRatio,
    designTokenCssVariables,
    renderDesignTokenCss,
    validateDesignTokens,
} from './design-tokens.js';

describe('WP30-05 design tokens', () => {
    it('is valid as shipped: every text pair meets its contrast floor', () => {
        expect(validateDesignTokens()).toEqual([]);
        for (const pair of CONTRAST_PAIRS) {
            const ratio = contrastRatio(
                DESIGN_TOKENS.color[pair.foreground],
                DESIGN_TOKENS.color[pair.background],
            );
            expect(ratio, `${pair.foreground} on ${pair.background}`).toBeGreaterThanOrEqual(
                pair.minimum,
            );
        }
    });

    it('fixes the legacy muted colour that failed WCAG AA on white', () => {
        // #78857e is the legacy value styles.css hard-coded in ~30 places
        // before WP30-05A shell adoption replaced it with var(--muted).
        expect(contrastRatio('#78857e', '#ffffff')).toBeLessThan(4.5);
        expect(DESIGN_TOKENS.color.muted).toBe('#5f6f65');
        expect(
            contrastRatio(DESIGN_TOKENS.color.muted, DESIGN_TOKENS.color.panel),
        ).toBeGreaterThanOrEqual(4.5);
        expect(
            contrastRatio(DESIGN_TOKENS.color.muted, DESIGN_TOKENS.color.background),
        ).toBeGreaterThanOrEqual(4.5);
    });

    it('focus ring meets the 3:1 non-text floor on every adjacent surface', () => {
        // #7cb8a0 (2.28:1 on white) was the pre-review value.
        expect(contrastRatio('#7cb8a0', '#ffffff')).toBeLessThan(3);
        for (const background of ['panel', 'background', 'accentSoft']) {
            expect(
                contrastRatio(DESIGN_TOKENS.color.focusRing, DESIGN_TOKENS.color[background]),
                `focusRing on ${background}`,
            ).toBeGreaterThanOrEqual(3);
        }
        const tampered = structuredClone(DESIGN_TOKENS);
        tampered.color.focusRing = '#7cb8a0';
        expect(validateDesignTokens(tampered).join('\n')).toMatch(/focusRing on panel/);
    });

    it('validator rejects tampered touch target, breakpoints, fonts and radius', () => {
        const smallTarget = structuredClone(DESIGN_TOKENS);
        smallTarget.layout.touchTargetMinPx = 10;
        expect(validateDesignTokens(smallTarget).join('\n')).toMatch(/touchTargetMinPx/);
        const unordered = structuredClone(DESIGN_TOKENS);
        unordered.breakpointPx.tablet = 600;
        expect(validateDesignTokens(unordered).join('\n')).toMatch(/strictly increasing/);
        const badFont = structuredClone(DESIGN_TOKENS);
        badFont.font.sizeBasePx = 10;
        expect(validateDesignTokens(badFont).join('\n')).toMatch(/font sizes/);
        const badRadius = structuredClone(DESIGN_TOKENS);
        badRadius.radiusPx.small = -1;
        expect(validateDesignTokens(badRadius).join('\n')).toMatch(/radiusPx\.small/);
        expect(() => renderDesignTokenCss(':root } body { display:none')).toThrow(/selector/);
    });

    it('computes known WCAG contrast ratios and rejects malformed colours', () => {
        expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
        expect(contrastRatio('#ffffff', '#ffffff')).toBeCloseTo(1, 5);
        expect(contrastRatio('#176b4d', '#ffffff')).toBeCloseTo(
            contrastRatio('#ffffff', '#176b4d'),
            10,
        );
        expect(() => contrastRatio('green', '#ffffff')).toThrow('#rrggbb');
        expect(() => contrastRatio('#fff', '#ffffff')).toThrow('#rrggbb');
    });

    it('fails closed on a tampered token set instead of accepting it', () => {
        const lowContrast = structuredClone(DESIGN_TOKENS);
        lowContrast.color.muted = '#78857e';
        expect(validateDesignTokens(lowContrast).join('\n')).toMatch(/muted on panel/);

        const brokenScale = structuredClone(DESIGN_TOKENS);
        brokenScale.spacePx = [0, 8, 8, 16];
        expect(validateDesignTokens(brokenScale).join('\n')).toMatch(/strictly increasing/);

        const movedBreakpoint = structuredClone(DESIGN_TOKENS);
        movedBreakpoint.breakpointPx.mobile = 900;
        expect(validateDesignTokens(movedBreakpoint).join('\n')).toMatch(/breakpointPx\.mobile/);

        const malformed = structuredClone(DESIGN_TOKENS);
        malformed.color.accent = 'green';
        expect(validateDesignTokens(malformed).join('\n')).toMatch(/color\.accent/);
    });

    it('pins the layout floors the journeys rely on', () => {
        expect(DESIGN_TOKENS.breakpointPx.minimum).toBe(320);
        expect(DESIGN_TOKENS.breakpointPx.mobile).toBe(680);
        expect(DESIGN_TOKENS.layout.touchTargetMinPx).toBeGreaterThanOrEqual(40);
        expect(DESIGN_TOKENS.spacePx[0]).toBe(0);
    });

    it('defines all five non-ready view states with copy guidance', () => {
        expect(VIEW_STATES.map((state) => state.id)).toEqual([
            'empty',
            'loading',
            'error',
            'stale',
            'restricted',
        ]);
        for (const state of VIEW_STATES) {
            expect(state.label.length).toBeGreaterThan(0);
            expect(state.guidance.length).toBeGreaterThan(0);
            expect(DESIGN_TOKENS.color[state.tone]).toBeDefined();
        }
    });

    it('renders CSS variables including the legacy shell aliases', () => {
        const variables = designTokenCssVariables();
        expect(variables['--pfo-color-accent']).toBe('#176b4d');
        expect(variables['--pfo-color-muted']).toBe('#5f6f65');
        // Aliases the current shell already consumes (styles.css :root).
        expect(variables['--green']).toBe(DESIGN_TOKENS.color.accent);
        expect(variables['--green-dark']).toBe(DESIGN_TOKENS.color.accentDark);
        expect(variables['--ink']).toBe(DESIGN_TOKENS.color.ink);
        expect(variables['--muted']).toBe(DESIGN_TOKENS.color.muted);
        expect(variables['--line']).toBe(DESIGN_TOKENS.color.line);
        expect(variables['--panel']).toBe(DESIGN_TOKENS.color.panel);
        expect(variables['--radius']).toBe('16px');
        expect(variables['--radius-small']).toBe('10px');

        const css = renderDesignTokenCss();
        expect(css.startsWith(':root {')).toBe(true);
        expect(css).toContain('--pfo-color-accent: #176b4d;');
        expect(css.trimEnd().endsWith('}')).toBe(true);
    });

    it('is frozen so views cannot mutate the shared registry', () => {
        expect(Object.isFrozen(DESIGN_TOKENS)).toBe(true);
        expect(Object.isFrozen(DESIGN_TOKENS.color)).toBe(true);
        expect(Object.isFrozen(VIEW_STATES)).toBe(true);
    });
});

// WP30-05A: the shell (styles.css) adopts the registry as checked-in
// static CSS. These pins keep the adopted block, the contrast
// corrections and the focus ring from drifting back to the legacy
// hard-coded values. The mobile-nav journey (step 1M, CI-only) remains
// the behavioural proof; these are source pins, labelled as such.
describe('WP30-05A shell token adoption', () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const styles = readFileSync(join(here, 'styles.css'), 'utf8');
    const indexHtml = readFileSync(join(here, 'index.html'), 'utf8');
    const appJs = readFileSync(join(here, 'app.js'), 'utf8');

    it('checked-in token block byte-equals renderDesignTokenCss() output', () => {
        const startMarker = '/* wp30-05a:design-tokens:start */\n';
        const endMarker = '/* wp30-05a:design-tokens:end */';
        const start = styles.indexOf(startMarker);
        const end = styles.indexOf(endMarker);
        expect(start).toBeGreaterThanOrEqual(0);
        expect(end).toBeGreaterThan(start);
        const block = styles.slice(start + startMarker.length, end);
        expect(block).toBe(renderDesignTokenCss());
        // The token block is declared before any shell rule consumes it.
        expect(start).toBeLessThan(styles.indexOf('*{box-sizing:border-box}'));
    });

    it('legacy muted and focus-ring hexes no longer appear in shell files', () => {
        for (const [name, source] of [
            ['styles.css', styles],
            ['index.html', indexHtml],
            ['app.js', appJs],
        ]) {
            expect(source.toLowerCase(), name).not.toContain('#78857e');
            expect(source.toLowerCase(), name).not.toContain('#7cb8a0');
        }
        // Muted text and the keyboard focus ring resolve through tokens.
        expect(styles).toContain('color:var(--muted)');
        expect(styles).toContain('outline:3px solid var(--pfo-color-focus-ring)');
    });

    it('theme-color meta (which cannot use CSS variables) equals the background token', () => {
        expect(indexHtml).toContain(
            `<meta name="theme-color" content="${DESIGN_TOKENS.color.background}">`,
        );
    });
});
