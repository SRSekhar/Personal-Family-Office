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

/** The shell's actual primary-nav routes, read from index.html. */
function shellNavRoutes() {
    const here = dirname(fileURLToPath(import.meta.url));
    const html = readFileSync(join(here, 'index.html'), 'utf8');
    const nav = html.match(/<nav id="primary-navigation"[\s\S]*?<\/nav>/)?.[0];
    if (!nav) throw new Error('primary navigation not found in index.html');
    return [...nav.matchAll(/class="nav-item[^"]*" href="#([^"]+)"/g)].map((match) => match[1]);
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
        // 61 nav items, 60 unique routes: #import-management is listed
        // twice in the shell today ("Choose an import" / "Import
        // management"); the IA gives it one home and the shell drops
        // the repeat when it adopts this registry.
        expect(navRoutes).toHaveLength(61);
        expect(new Set(navRoutes).size).toBe(60);
        expect(findDuplicateNavRoutes(navRoutes)).toEqual(['import-management']);

        expect(allIaRoutes()).toHaveLength(60);
        expect(new Set(allIaRoutes()).size).toBe(60);
        expect(validateInformationArchitecture(navRoutes)).toEqual([]);
        expect(new Set(allIaRoutes())).toEqual(new Set(navRoutes));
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
