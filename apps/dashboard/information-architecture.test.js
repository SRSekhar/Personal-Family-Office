import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
    IA_DESTINATIONS,
    allIaRoutes,
    destinationForRoute,
    findDuplicateNavRoutes,
    iaRouteLabel,
    validateInformationArchitecture,
} from './information-architecture.js';

function shellNavHtml() {
    const here = dirname(fileURLToPath(import.meta.url));
    const html = readFileSync(join(here, 'index.html'), 'utf8');
    const nav = html.match(/<nav id="primary-navigation"[\s\S]*?<\/nav>/)?.[0];
    if (!nav) throw new Error('primary navigation not found in index.html');
    return nav;
}

/**
 * The shell's actual primary-nav routes, read from index.html.
 * Attributes are parsed order-independently (WP30-05B-1): markup
 * may put href before class without breaking the drift test.
 */
function navRoutesIn(fragment) {
    const routes = [];
    for (const [, attributes] of fragment.matchAll(/<a\s+([^>]*)>/g)) {
        const className = attributes.match(/\bclass="([^"]*)"/)?.[1] ?? '';
        if (!className.split(/\s+/).includes('nav-item')) continue;
        const href = attributes.match(/\bhref="#([^"]+)"/)?.[1];
        if (href) routes.push(href);
    }
    return routes;
}

function shellNavRoutes() {
    return navRoutesIn(shellNavHtml());
}

/** Destination groups in shell order: id, heading label, routes. */
function shellNavGroups() {
    const nav = shellNavHtml();
    const groups = [];
    const groupPattern =
        /<div class="nav-destination" data-ia-destination="([^"]+)"[^>]*>([\s\S]*?)\n {16}<\/div>/g;
    for (const [, id, body] of nav.matchAll(groupPattern)) {
        const label = body
            .match(/<span class="nav-group"[^>]*>([^<]+)<\/span>/)?.[1]
            .replaceAll('&amp;', '&');
        groups.push({ id, label, routes: navRoutesIn(body) });
    }
    return groups;
}

describe('WP30-05 information architecture', () => {
    it('has exactly seven destinations, each with a default route of its own', () => {
        expect(IA_DESTINATIONS).toHaveLength(7);
        expect(IA_DESTINATIONS.map((destination) => destination.id)).toEqual([
            'home',
            'wealth',
            'planning',
            'research',
            'records',
            'protection-reports',
            'family-settings',
        ]);
        for (const destination of IA_DESTINATIONS) {
            expect(destination.routes.length).toBeGreaterThan(0);
            expect(destination.purpose.length).toBeGreaterThan(0);
            expect(
                destination.routes.some((entry) => entry.route === destination.defaultRoute),
            ).toBe(true);
        }
        expect(validateInformationArchitecture()).toEqual([]);
    });

    it('absorbs every route the shell exposes, exactly once', () => {
        const navRoutes = shellNavRoutes();
        // Accounting (WP30-05B-1): the shell listed 61 nav items
        // over 60 unique routes, #import-management twice ("Choose
        // an import" / "Import management"). Adopting the IA
        // dropped the repeat, so the regrouped nav was 60 items /
        // 60 unique routes, hashes unchanged. WP30-05B-2 mounted
        // the provenance workspace: +1 route, asserted 60 -> 61.
        // WP30-05B-3 screening mount: +1 more, asserted 61 -> 62.
        // WP30-05B-4 goal earmarking mount: +1 more, asserted 62 -> 63.
        // WP30-05B-5 scenario lab mount: +1 more, asserted 63 -> 64.
        // WP30-05B-6 smallcase mount: +1 more, asserted 64 -> 65.
        // WP30-12C coverage-gap wiring: +1 more, asserted 65 -> 66.
        // WP30-15C context-pack mount: +1 more, asserted 66 -> 67.
        expect(navRoutes).toHaveLength(67);
        expect(new Set(navRoutes).size).toBe(67);
        expect(navRoutes).toContain('figure-provenance');
        expect(navRoutes).toContain('research-screening');
        expect(findDuplicateNavRoutes(navRoutes)).toEqual([]);
        expect(navRoutes.filter((route) => route === 'import-management')).toHaveLength(1);

        expect(allIaRoutes()).toHaveLength(67);
        expect(new Set(allIaRoutes()).size).toBe(67);
        expect(validateInformationArchitecture(navRoutes)).toEqual([]);
        expect(new Set(allIaRoutes())).toEqual(new Set(navRoutes));
        // Shell order is registry order, destination by destination.
        expect(navRoutes).toEqual(allIaRoutes());
    });

    it('groups the shell nav under the seven destinations, in registry order', () => {
        const groups = shellNavGroups();
        expect(groups.map((group) => group.id)).toEqual(
            IA_DESTINATIONS.map((destination) => destination.id),
        );
        for (const [index, destination] of IA_DESTINATIONS.entries()) {
            expect(groups[index].label).toBe(destination.label);
            expect(groups[index].routes).toEqual(
                destination.routes.map((entry) => entry.route),
            );
            // Each destination's default route is reachable in its group.
            expect(groups[index].routes).toContain(destination.defaultRoute);
        }
    });

    it('resolves routes to their destination and label, hash or bare', () => {
        expect(destinationForRoute('#records')?.id).toBe('records');
        expect(destinationForRoute('investment-ledger')?.id).toBe('wealth');
        expect(destinationForRoute('#fire-simulator')?.id).toBe('planning');
        expect(destinationForRoute('#paper-portfolio')?.id).toBe('research');
        expect(destinationForRoute('#obligations-register')?.id).toBe('protection-reports');
        expect(destinationForRoute('#settings')?.id).toBe('family-settings');
        expect(destinationForRoute('#overview')?.id).toBe('home');
        expect(iaRouteLabel('#tax-lots')).toBe('Tax lots & gains');
        expect(iaRouteLabel('import-management')).toBe('Choose an import');
    });

    it('fails closed for unknown or empty routes', () => {
        expect(destinationForRoute('#no-such-route')).toBeNull();
        expect(destinationForRoute('')).toBeNull();
        expect(destinationForRoute('#')).toBeNull();
        expect(destinationForRoute(undefined)).toBeNull();
        expect(iaRouteLabel('#no-such-route')).toBeNull();
    });

    it('reports drift instead of accepting it', () => {
        const navRoutes = shellNavRoutes();
        expect(
            validateInformationArchitecture([...navRoutes, 'brand-new-route']).join('\n'),
        ).toMatch(/brand-new-route has no IA destination/);
        expect(
            validateInformationArchitecture(navRoutes.filter((route) => route !== 'records')).join(
                '\n',
            ),
        ).toMatch(/IA route records is not exposed/);

        const duplicated = structuredClone(IA_DESTINATIONS);
        duplicated[0].routes.push({ route: 'records', label: 'Records again' });
        expect(validateInformationArchitecture(null, duplicated).join('\n')).toMatch(
            /route records is owned by both/,
        );

        const badDefault = structuredClone(IA_DESTINATIONS);
        badDefault[0].defaultRoute = 'records';
        expect(validateInformationArchitecture(null, badDefault).join('\n')).toMatch(
            /default route records is not one of its routes/,
        );
    });

    it('is frozen so views cannot mutate the shared registry', () => {
        expect(Object.isFrozen(IA_DESTINATIONS)).toBe(true);
        expect(Object.isFrozen(IA_DESTINATIONS[0].routes)).toBe(true);
    });
});
