import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

// A01-C10-01: at <=680px the sidebar nav was display:none with no
// replacement, stranding every destination on a phone. The disclosure
// toggle must reuse the existing anchor list (no duplicate nav), expose
// aria-expanded/aria-controls, and close with focus returned to the
// toggle after selection or Escape.
describe('mobile navigation disclosure (A01-C10-01)', () => {
    it('renders one toggle controlling the existing primary anchor list', async () => {
        const html = await readFile(new URL('./index.html', import.meta.url), 'utf8');
        expect(html.match(/id="mobile-nav-toggle"/g)).toHaveLength(1);
        expect(html).toContain('aria-expanded="false"');
        expect(html).toContain('aria-controls="primary-navigation"');
        expect(html.match(/id="primary-navigation"/g)).toHaveLength(1);
        // The controlled element is the single existing nav anchor list.
        const nav = html.match(/<nav id="primary-navigation"[^>]*>([\s\S]*?)<\/nav>/);
        expect(nav).not.toBeNull();
        const anchors = nav[1].match(/class="nav-item/g) ?? [];
        expect(anchors.length).toBeGreaterThan(40);
        expect(nav[1]).toContain('href="#overview"');
        expect(nav[1]).toContain('href="#settings"');
    });

    // WP30-05B-1 IA regroup pins (source-string pins, labelled as
    // such; journey step 1M is the behavioural proof): the nav is
    // grouped under the seven IA destinations, headings are not
    // focusable (first Tab from the toggle still lands on
    // #overview), and the breadcrumb carries the destination.
    it('groups the nav under seven IA destinations with a destination breadcrumb', async () => {
        const html = await readFile(new URL('./index.html', import.meta.url), 'utf8');
        const destinations = [...html.matchAll(/data-ia-destination="([^"]+)"/g)].map(
            (match) => match[1],
        );
        expect(destinations).toEqual([
            'home',
            'wealth',
            'planning',
            'research',
            'records',
            'protection-reports',
            'family-settings',
        ]);
        expect(html).toContain('id="page-breadcrumb-destination"');
        expect(html).toContain('<span>Menu</span>');
        const nav = html.match(/<nav id="primary-navigation"[^>]*>([\s\S]*?)<\/nav>/);
        const firstLink = nav[1].match(/<a class="nav-item[^"]*" href="#([^"]+)"/);
        expect(firstLink[1]).toBe('overview');
        const app = await readFile(new URL('./app.js', import.meta.url), 'utf8');
        expect(app).toContain("from './information-architecture.js'");
        expect(app).toContain('destinationForRoute(activeRoute)');
        const css = await readFile(new URL('./styles.css', import.meta.url), 'utf8');
        expect(css).toContain('.nav-destination{display:grid;gap:2px;min-width:0}');
        expect(css).toContain('.nav-destination .nav-group{color:var(--pfo-color-muted)');
        // Heading spacing: every .nav-group is the first child of
        // its .nav-destination wrapper, so a bare
        // .nav-group:first-child rule would zero the top padding
        // on all seven headings. Only the first destination's
        // heading drops it; the rest keep the 13px group spacing.
        expect(css).toContain('.nav-group{padding:13px 10px 3px');
        expect(css).toContain('.nav-destination:first-child>.nav-group{padding-top:0}');
        expect(css).not.toContain('.nav-group:first-child');
    });

    it('shows the toggle and disclosed nav only at <=680px', async () => {
        const css = await readFile(new URL('./styles.css', import.meta.url), 'utf8');
        expect(css).toContain('.mobile-nav-toggle{display:none}');
        const mobile = css.slice(css.indexOf('/* Mobile navigation disclosure'));
        expect(mobile).toContain('@media(max-width:680px)');
        expect(mobile).toContain('.mobile-nav-toggle{display:inline-flex');
        expect(mobile).toContain('.sidebar.mobile-nav-open nav{display:grid');
        // The single grid column must be allowed to shrink below the
        // longest label's min-content, or the open list overflows a
        // 320px viewport horizontally (WP30-03).
        expect(mobile).toContain('grid-template-columns:minmax(0,1fr)');
        expect(mobile).toContain('overflow-y:auto');
    });

    it('toggles aria-expanded, closes on selection/Escape and returns focus', async () => {
        const app = await readFile(new URL('./app.js', import.meta.url), 'utf8');
        expect(app).toContain("window.matchMedia('(max-width: 680px)')");
        expect(app).toContain("setAttribute('aria-expanded', String(open))");
        expect(app).toContain("classList.toggle('mobile-nav-open', open)");
        // Delegated close covers dynamically injected nav items too.
        expect(app).toContain("primaryNavigation?.addEventListener('click'");
        expect(app).toContain("event.key !== 'Escape'");
        expect(app.match(/mobileNavToggle\?\.focus\(\)/g)?.length).toBeGreaterThanOrEqual(2);
        // Crossing to desktop resets the disclosure state.
        expect(app).toContain("mobileNavQuery.addEventListener('change'");
    });

    // WP30-03: the behavioural journey (e2e-product-journey step 1M,
    // 320px/375px, CI-only) is the real proof; these pins keep the
    // focus rules it exercises from being simplified away.
    it('scopes Escape to the disclosure and yields to modal dialogs', async () => {
        const app = await readFile(new URL('./app.js', import.meta.url), 'utf8');
        // Escape elsewhere on the page must not close the disclosure
        // or steal focus to the toggle.
        expect(app).toContain('active !== mobileNavToggle');
        expect(app).toContain('primaryNavigation?.contains(active)');
        // An open modal dialog owns Escape; an already-handled
        // Escape is not re-handled here.
        expect(app).toContain("document.querySelector('dialog[open]')");
        expect(app).toContain('event.defaultPrevented');
    });

    it('rescues focus when a breakpoint crossing hides the focused control', async () => {
        const app = await readFile(new URL('./app.js', import.meta.url), 'utf8');
        // To desktop: the toggle hides, focus lands on the current
        // destination in the always-visible nav.
        expect(app).toContain('querySelector(\'[aria-current="page"]\')');
        // To mobile: a focused link inside the now-hidden list
        // hands focus to the toggle.
        expect(app).toContain('else if (primaryNavigation?.contains(active))');
        // The rescue must survive the browser dropping focus to
        // <body> before the change event fires.
        expect(app).toContain('lastMobileNavFocus');
    });

    it('restores toggle focus after destination navigation, not during it', async () => {
        const app = await readFile(new URL('./app.js', import.meta.url), 'utf8');
        // Fragment navigation runs after the click handler and
        // resets focus to <body>; a synchronous toggle focus in
        // the handler is undone (first CI run of journey step 1M).
        // The restore must be deferred past navigation and must
        // not scroll away from the destination section.
        expect(app).toContain('requestAnimationFrame(() => {');
        expect(app).toContain('mobileNavToggle?.focus({ preventScroll: true })');
    });

    it('forgets a stale rescue target instead of stealing focus later', async () => {
        const app = await readFile(new URL('./app.js', import.meta.url), 'utf8');
        // Clicking a non-focusable area outside drops focus to
        // <body> with no focusin; the recorded control must be
        // forgotten then, and a dropped-focus record that did not
        // move focus is consumed by the crossing that read it.
        expect(app).toContain("document.addEventListener('pointerdown'");
        expect(app).toContain('if (focusDropped && lastMobileNavFocus === active)');
    });
});
