/**
 * WP30-05 design-system tokens — canonical registry for the dashboard.
 *
 * Quiet institutional identity, codified from the palette the shell
 * already ships in `styles.css` so adopting these tokens is a
 * no-visual-change refactor for the shell, with one deliberate
 * corrections: the legacy muted text colour `#78857e` (used ~30 times
 * in `styles.css`) measures only 3.85:1 on white and fails WCAG AA
 * for normal text. The canonical muted token is `#5f6f65` (5.32:1 on
 * white, 4.94:1 on the app background), which the later `:root`
 * block in `styles.css` already declares as `--muted`. Second
 * correction (independent review of PR #684): the earlier focus
 * ring `#7cb8a0` measured only 2.28:1 on white / 2.11:1 on the app
 * background, below the 3:1 WCAG 1.4.11 floor for focus
 * indicators; the canonical focus ring is `#2e7d5b` (5.00:1 on
 * white, 4.64:1 on the app background), pinned by non-text
 * contrast pairs below so the suite catches a regression.
 *
 * WP30-05A shell adoption: `styles.css` carries the
 * `renderDesignTokenCss()` output as a checked-in static block
 * (between `wp30-05a:design-tokens` markers, drift-tested in
 * `design-tokens.test.js`), legacy muted text resolves through
 * `var(--muted)` and the focus outline through
 * `var(--pfo-color-focus-ring)`. The seven-destination IA regroup
 * of the sidebar is the separate WP30-05B slice and is not done
 * here. See `docs/product/DESIGN-SYSTEM-AND-IA.md`.
 *
 * Pure data and pure functions only — no DOM access — so the module
 * is unit-testable and reusable by print/report rendering later.
 */

function deepFreeze(value) {
    if (value !== null && typeof value === 'object') {
        for (const key of Object.keys(value)) deepFreeze(value[key]);
        Object.freeze(value);
    }
    return value;
}

export const DESIGN_TOKENS = deepFreeze({
    color: {
        // Text
        ink: '#172b24',
        inkSoft: '#2b3f32',
        muted: '#5f6f65',
        // Surfaces
        background: '#f5f7f4',
        panel: '#ffffff',
        panelSoft: '#fbfcfb',
        // Lines
        line: '#dde5dd',
        lineStrong: '#c9d6cb',
        // Brand / accent
        accent: '#176b4d',
        accentDark: '#104d39',
        accentSoft: '#eaf3ed',
        onAccent: '#ffffff',
        focusRing: '#2e7d5b',
        // Semantic states (see VIEW_STATES)
        success: '#236d49',
        successSoft: '#eaf5ed',
        warning: '#87651b',
        warningSoft: '#fff9e9',
        danger: '#9c3c2f',
        dangerSoft: '#fff1ed',
        restricted: '#995426',
        restrictedSoft: '#fff0e7',
    },
    font: {
        family: 'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
        sizeBasePx: 14,
        sizeSmallPx: 12,
        sizeCaptionPx: 11,
        sizeTitlePx: 30,
        sizeHeadingPx: 17,
        weightNormal: 550,
        weightStrong: 700,
        weightEmphasis: 750,
    },
    // 4px base scale; every shell padding/gap should land on a step.
    spacePx: [0, 4, 8, 12, 16, 20, 24, 32, 40, 48],
    radiusPx: {
        small: 8,
        medium: 10,
        large: 16,
        pill: 999,
    },
    shadow: {
        panel: '0 1px 2px #20362908, 0 8px 24px #2036290a',
        lift: '0 2px 4px #2036290d, 0 14px 34px #20362914',
    },
    breakpointPx: {
        // Hard floor: no horizontal scrolling at 320px (WP30-03 journey).
        minimum: 320,
        // Mobile bottom-bar / disclosure navigation at and below this.
        mobile: 680,
        tablet: 1024,
        desktop: 1280,
    },
    layout: {
        sidebarWidthPx: 242,
        contentMaxWidthPx: 1800,
        // Minimum interactive target; nav items and buttons honour it.
        touchTargetMinPx: 40,
    },
});

/**
 * The five non-ready view states every panel must be able to render.
 * `tone` names a colour token pair; `guidance` is the copy rule —
 * a state must say what is missing and what the owner can do next,
 * never render a silent blank or a fabricated zero.
 */
export const VIEW_STATES = deepFreeze([
    {
        id: 'empty',
        label: 'Nothing recorded yet',
        tone: 'muted',
        guidance: 'Name what would appear here and the action that creates the first record.',
    },
    {
        id: 'loading',
        label: 'Loading',
        tone: 'muted',
        guidance: 'Keep the panel frame and heading; never shift layout when data arrives.',
    },
    {
        id: 'error',
        label: 'Could not load',
        tone: 'danger',
        guidance: 'State what failed in plain words and offer a retry; keep prior data visible.',
    },
    {
        id: 'stale',
        label: 'May be out of date',
        tone: 'warning',
        guidance:
            'Show the as-of date of the figures; stale is labelled, never silently refreshed.',
    },
    {
        id: 'restricted',
        label: 'Not available',
        tone: 'restricted',
        guidance:
            'Explain the licence, permission or owner gate that blocks this; fail closed, invent nothing.',
    },
]);

/**
 * Foreground/background token pairs that carry text or a focus
 * indicator, with the WCAG contrast floor each must meet (4.5:1
 * normal text AA; 3:1 non-text focus indicator, 1.4.11).
 */
export const CONTRAST_PAIRS = deepFreeze([
    { foreground: 'ink', background: 'panel', minimum: 4.5, usage: 'body text on panels' },
    {
        foreground: 'ink',
        background: 'background',
        minimum: 4.5,
        usage: 'body text on app background',
    },
    { foreground: 'muted', background: 'panel', minimum: 4.5, usage: 'secondary text on panels' },
    {
        foreground: 'muted',
        background: 'background',
        minimum: 4.5,
        usage: 'secondary text on app background',
    },
    { foreground: 'accent', background: 'panel', minimum: 4.5, usage: 'links and active nav' },
    { foreground: 'accent', background: 'accentSoft', minimum: 4.5, usage: 'active nav item' },
    { foreground: 'onAccent', background: 'accent', minimum: 4.5, usage: 'primary button label' },
    {
        foreground: 'warning',
        background: 'warningSoft',
        minimum: 4.5,
        usage: 'stale / notice text',
    },
    { foreground: 'danger', background: 'dangerSoft', minimum: 4.5, usage: 'error text' },
    {
        foreground: 'restricted',
        background: 'restrictedSoft',
        minimum: 4.5,
        usage: 'restricted-state text',
    },
    { foreground: 'success', background: 'successSoft', minimum: 4.5, usage: 'success text' },
    // Coverage added after independent review: pairs that passed but
    // were unpinned, so a token edit could break them silently.
    { foreground: 'inkSoft', background: 'panel', minimum: 4.5, usage: 'secondary headings' },
    {
        foreground: 'inkSoft',
        background: 'background',
        minimum: 4.5,
        usage: 'secondary headings on app background',
    },
    { foreground: 'accentDark', background: 'panel', minimum: 4.5, usage: 'emphasised links' },
    { foreground: 'muted', background: 'panelSoft', minimum: 4.5, usage: 'secondary text on soft panels' },
    { foreground: 'muted', background: 'accentSoft', minimum: 4.5, usage: 'secondary text on active nav' },
    { foreground: 'success', background: 'panel', minimum: 4.5, usage: 'success text on panels' },
    { foreground: 'warning', background: 'panel', minimum: 4.5, usage: 'warning text on panels' },
    { foreground: 'danger', background: 'panel', minimum: 4.5, usage: 'error text on panels' },
    {
        foreground: 'restricted',
        background: 'panel',
        minimum: 4.5,
        usage: 'restricted-state text on panels',
    },
    // Non-text (WCAG 1.4.11): focus indicator against adjacent surfaces.
    { foreground: 'focusRing', background: 'panel', minimum: 3, usage: 'keyboard focus ring on panels' },
    {
        foreground: 'focusRing',
        background: 'background',
        minimum: 3,
        usage: 'keyboard focus ring on app background',
    },
    {
        foreground: 'focusRing',
        background: 'accentSoft',
        minimum: 3,
        usage: 'keyboard focus ring on active nav',
    },
]);

const HEX_PATTERN = /^#[0-9a-f]{6}$/i;

export function relativeLuminance(hex) {
    if (typeof hex !== 'string' || !HEX_PATTERN.test(hex)) {
        throw new RangeError('Colour must be a #rrggbb hex string.');
    }
    const channel = (offset) => {
        const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
        return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** WCAG contrast ratio between two #rrggbb colours, in [1, 21]. */
export function contrastRatio(foregroundHex, backgroundHex) {
    const foreground = relativeLuminance(foregroundHex);
    const background = relativeLuminance(backgroundHex);
    const lighter = Math.max(foreground, background);
    const darker = Math.min(foreground, background);
    return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Validate a token set; returns a list of problems (empty = valid).
 * Fails closed: unknown references, malformed colours, a spacing
 * scale that is not strictly increasing, missing breakpoints, or a
 * text pair below its contrast floor are all reported, never
 * silently accepted.
 */
export function validateDesignTokens(tokens = DESIGN_TOKENS) {
    const problems = [];
    const colors = tokens?.color ?? {};
    for (const [name, value] of Object.entries(colors)) {
        if (typeof value !== 'string' || !HEX_PATTERN.test(value)) {
            problems.push(`color.${name} must be a #rrggbb hex string, got ${String(value)}`);
        }
    }
    for (const pair of CONTRAST_PAIRS) {
        const foreground = colors[pair.foreground];
        const background = colors[pair.background];
        if (!foreground || !background) {
            problems.push(
                `contrast pair ${pair.foreground}/${pair.background} references a missing colour token`,
            );
            continue;
        }
        if (!HEX_PATTERN.test(foreground) || !HEX_PATTERN.test(background)) continue;
        const ratio = contrastRatio(foreground, background);
        if (ratio < pair.minimum) {
            problems.push(
                `${pair.foreground} on ${pair.background} (${pair.usage}) is ${ratio.toFixed(2)}:1, below ${pair.minimum}:1`,
            );
        }
    }
    const space = tokens?.spacePx ?? [];
    for (let index = 1; index < space.length; index += 1) {
        if (!(space[index] > space[index - 1])) {
            problems.push('spacePx must be strictly increasing');
            break;
        }
    }
    const breakpoints = tokens?.breakpointPx ?? {};
    if (breakpoints.minimum !== 320)
        problems.push('breakpointPx.minimum must stay 320 (containment floor)');
    if (breakpoints.mobile !== 680)
        problems.push('breakpointPx.mobile must stay 680 (mobile nav switch)');
    const breakpointsOrdered =
        breakpoints.minimum < breakpoints.mobile &&
        breakpoints.mobile < breakpoints.tablet &&
        breakpoints.tablet < breakpoints.desktop;
    if (!breakpointsOrdered)
        problems.push('breakpointPx must be strictly increasing: minimum < mobile < tablet < desktop');
    const touchTarget = tokens?.layout?.touchTargetMinPx;
    if (!(typeof touchTarget === 'number' && touchTarget >= 40))
        problems.push('layout.touchTargetMinPx must be at least 40');
    const font = tokens?.font ?? {};
    for (const key of ['sizeCaptionPx', 'sizeSmallPx', 'sizeBasePx', 'sizeHeadingPx', 'sizeTitlePx']) {
        if (!(typeof font[key] === 'number' && font[key] > 0))
            problems.push(`font.${key} must be a positive number`);
    }
    if (
        !(
            font.sizeCaptionPx < font.sizeSmallPx &&
            font.sizeSmallPx < font.sizeBasePx &&
            font.sizeBasePx < font.sizeHeadingPx &&
            font.sizeHeadingPx < font.sizeTitlePx
        )
    )
        problems.push('font sizes must increase: caption < small < base < heading < title');
    for (const [name, value] of Object.entries(tokens?.radiusPx ?? {})) {
        if (!(typeof value === 'number' && value >= 0))
            problems.push(`radiusPx.${name} must be a non-negative number`);
    }
    for (const state of VIEW_STATES) {
        if (!colors[state.tone])
            problems.push(`view state ${state.id} references missing tone ${state.tone}`);
    }
    return problems;
}

function kebabCase(name) {
    return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/**
 * CSS custom properties for the token set: `--pfo-*` names for new
 * code plus the legacy aliases (`--green`, `--muted`, `--line`,
 * `--panel`, `--ink`, `--radius`, `--shadow`) the current shell
 * already consumes, so shell adoption changes no rendered colour
 * except the muted-text contrast correction documented above.
 */
export function designTokenCssVariables(tokens = DESIGN_TOKENS) {
    const variables = {};
    for (const [name, value] of Object.entries(tokens.color)) {
        variables[`--pfo-color-${kebabCase(name)}`] = value;
    }
    for (const [name, value] of Object.entries(tokens.radiusPx)) {
        variables[`--pfo-radius-${kebabCase(name)}`] = `${value}px`;
    }
    variables['--pfo-font-family'] = tokens.font.family;
    variables['--pfo-shadow-panel'] = tokens.shadow.panel;
    variables['--pfo-shadow-lift'] = tokens.shadow.lift;
    // Legacy shell aliases.
    variables['--green'] = tokens.color.accent;
    variables['--green-dark'] = tokens.color.accentDark;
    variables['--ink'] = tokens.color.ink;
    variables['--muted'] = tokens.color.muted;
    variables['--line'] = tokens.color.line;
    variables['--panel'] = tokens.color.panel;
    variables['--radius'] = `${tokens.radiusPx.large}px`;
    variables['--radius-small'] = `${tokens.radiusPx.medium}px`;
    variables['--shadow'] = tokens.shadow.panel;
    variables['--shadow-lift'] = tokens.shadow.lift;
    return variables;
}

/**
 * Render the token variables as a CSS rule the shell can adopt verbatim.
 * Selector and token values are interpolated, so this must only ever
 * be fed the frozen internal registry (or a set that passed
 * validateDesignTokens) — never caller/user data. The selector is
 * restricted to a plain element/class/id/:root form and anything
 * else is refused rather than emitted into a stylesheet.
 */
export function renderDesignTokenCss(selector = ':root', tokens = DESIGN_TOKENS) {
    if (typeof selector !== 'string' || !/^[:.#]?[a-zA-Z][a-zA-Z0-9_-]*$/.test(selector)) {
        throw new RangeError('Design-token CSS selector must be a plain selector such as :root.');
    }
    const lines = Object.entries(designTokenCssVariables(tokens)).map(
        ([name, value]) => `    ${name}: ${value};`,
    );
    return `${selector} {\n${lines.join('\n')}\n}\n`;
}
