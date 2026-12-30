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

    it('shows the toggle and disclosed nav only at <=680px', async () => {
        const css = await readFile(new URL('./styles.css', import.meta.url), 'utf8');
        expect(css).toContain('.mobile-nav-toggle{display:none}');
        const mobile = css.slice(css.indexOf('/* Mobile navigation disclosure'));
        expect(mobile).toContain('@media(max-width:680px)');
        expect(mobile).toContain('.mobile-nav-toggle{display:inline-flex');
        expect(mobile).toContain('.sidebar.mobile-nav-open nav{display:grid');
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
});
