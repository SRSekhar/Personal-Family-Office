/**
 * WP30-05 information architecture — seven top-level destinations
 * absorbing every route the shell currently exposes.
 *
 * The shell sidebar lists 61 nav items covering 60 unique hash
 * routes (`#import-management` appears twice, as "Choose an import"
 * and "Import management"). This registry is the contract for
 * collapsing that flat list into seven destinations with grouped
 * sub-navigation (and, later, a command palette): every existing
 * route maps to exactly one destination, route hashes do not
 * change, and no destination is a dead end — each declares a
 * default route that is one of its own routes.
 *
 * This module deliberately touches no shell file (`index.html`,
 * `app.js`, `styles.css`): the shell is owned by the open mobile-nav
 * work (PR #672). The shell adopts this registry when that ownership
 * clears; until then the tests pin the registry against the real
 * nav in `index.html`, so a route added to the shell without an IA
 * home fails the suite instead of drifting silently. See
 * `docs/product/DESIGN-SYSTEM-AND-IA.md`.
 */

function deepFreeze(value) {
    if (value !== null && typeof value === 'object') {
        for (const key of Object.keys(value)) deepFreeze(value[key]);
        Object.freeze(value);
    }
    return value;
}

function routes(entries) {
    return entries.map(([route, label]) => ({ route, label }));
}

export const IA_DESTINATIONS = deepFreeze([
    {
        id: 'home',
        label: 'Home',
        purpose: 'Where the household stands today, and getting set up.',
        defaultRoute: 'overview',
        routes: routes([
            ['overview', 'Overview'],
            ['onboarding-checklist', 'Getting started'],
            ['financial-intelligence', 'Financial intelligence'],
            ['net-worth-view', 'Net worth'],
            ['historical-snapshots', 'History'],
        ]),
    },
    {
        id: 'wealth',
        label: 'Wealth',
        purpose: 'Holdings, allocation, exposure, risk and returns across every asset class.',
        defaultRoute: 'investment-portfolio-overview',
        routes: routes([
            ['investment-portfolio-overview', 'Portfolio overview'],
            ['consolidated-performance', 'Consolidated performance'],
            ['asset-class-mutual-funds', 'Mutual funds'],
            ['asset-class-indian-equities', 'Indian equities'],
            ['asset-class-fixed-income-retirement', 'Fixed income & retirement'],
            ['asset-class-real-estate', 'Real estate'],
            ['family-wealth', 'Family wealth'],
            ['illiquid-assets', 'Property & illiquid'],
            ['shared-ownership', 'Shared ownership'],
            ['investment-ledger', 'Investment ledger'],
            ['investment-cash-ledger', 'Investment cash ledger'],
            ['investment-allocation-workspace', 'Allocation targets'],
            ['portfolio-risk', 'Risk & concentration'],
            ['investment-exposure-workspace', 'Look-through exposure'],
            ['instrument-classification-workspace', 'Instrument classification'],
            ['investment-exposure-policy-workspace', 'Exposure limits'],
            ['investment-drawdown-calendar', 'Portfolio drawdown'],
            ['investment-period-comparison', 'Historical comparison'],
            ['investment-performance', 'Investment returns'],
            ['tax-lots', 'Tax lots & gains'],
        ]),
    },
    {
        id: 'planning',
        label: 'Planning',
        purpose: 'FIRE, goals, cash flow and the calculators that support decisions.',
        defaultRoute: 'fire-planner',
        routes: routes([
            ['fire-planner', 'FIRE planner'],
            ['fire-simulator', 'FIRE simulator'],
            ['goal-tracker', 'Goal tracker'],
            ['planning', 'Goals & budget plan'],
            ['cash-flow', 'Cash flow'],
            ['loan-calculator', 'Loan calculator'],
            ['return-risk-analysis', 'Return risk analysis'],
            ['growth-projection', 'Growth projection'],
            ['cagr-calculator', 'CAGR calculator'],
            ['tax-estimator', 'Tax estimator'],
        ]),
    },
    {
        id: 'research',
        label: 'Research',
        purpose:
            'Screening, backtesting and paper portfolios — simulation only, never live orders.',
        defaultRoute: 'research',
        routes: routes([
            ['research', 'Research'],
            ['backtesting-datasets', 'Backtesting data'],
            ['backtesting-runs', 'Simulation runs'],
            ['backtesting-run-history', 'Run history'],
            ['paper-portfolio', 'Paper portfolio'],
        ]),
    },
    {
        id: 'records',
        label: 'Records & reconciliation',
        purpose:
            'Importing, matching and correcting the underlying records every figure drills to.',
        defaultRoute: 'records',
        routes: routes([
            ['records', 'Financial records'],
            ['import-management', 'Choose an import'],
            ['ledger-import', 'Ledger import'],
            ['ledger-import-templates', 'Import templates'],
            ['ledger-pending-review', 'Pending review'],
            ['investment-statement-reconciliation', 'Statement reconciliation'],
            ['ledger-reconciliation-findings-log', 'Reconciliation findings log'],
            ['ledger-correction-proposals', 'Correction proposals'],
            ['investment-corporate-actions', 'Corporate actions'],
            ['investment-portfolio-snapshot', 'Portfolio snapshot'],
            ['ledger-reconciliation-history', 'Reconciliation history'],
            ['ledger-finding-evidence', 'Finding evidence & audit'],
            ['account-connections', 'Account connections'],
            ['account-linking', 'Account linking'],
        ]),
    },
    {
        id: 'protection-reports',
        label: 'Protection & reports',
        purpose: 'Insurance and obligations, and the periodic reports the family reads.',
        defaultRoute: 'monthly-report',
        routes: routes([
            ['obligations-register', 'Insurance & obligations'],
            ['monthly-report', 'Monthly report'],
            ['reports', 'Reports'],
        ]),
    },
    {
        id: 'family-settings',
        label: 'Family & settings',
        purpose: 'Family members, workspace data, audit and backup.',
        defaultRoute: 'family-setup',
        routes: routes([
            ['family-setup', 'Family setup'],
            ['audit-backup', 'Audit & backup'],
            ['settings', 'Settings & data'],
        ]),
    },
]);

/** Every route in the IA, in destination order. */
export function allIaRoutes(destinations = IA_DESTINATIONS) {
    return destinations.flatMap((destination) => destination.routes.map((entry) => entry.route));
}

function normalizeRoute(routeOrHash) {
    if (typeof routeOrHash !== 'string') return null;
    const route = routeOrHash.replace(/^#/, '').trim();
    return route === '' ? null : route;
}

/** The destination owning a route (accepts `records` or `#records`), or null. */
export function destinationForRoute(routeOrHash, destinations = IA_DESTINATIONS) {
    const route = normalizeRoute(routeOrHash);
    if (route === null) return null;
    return (
        destinations.find((destination) =>
            destination.routes.some((entry) => entry.route === route),
        ) ?? null
    );
}

/** Display label for a route, or null when the route has no IA home. */
export function iaRouteLabel(routeOrHash, destinations = IA_DESTINATIONS) {
    const route = normalizeRoute(routeOrHash);
    if (route === null) return null;
    for (const destination of destinations) {
        const entry = destination.routes.find((candidate) => candidate.route === route);
        if (entry) return entry.label;
    }
    return null;
}

/** Routes listed more than once in a nav route list (e.g. the shell's 61 items). */
export function findDuplicateNavRoutes(navRoutes) {
    const seen = new Set();
    const duplicates = new Set();
    for (const route of navRoutes) {
        if (seen.has(route)) duplicates.add(route);
        seen.add(route);
    }
    return [...duplicates].sort();
}

/**
 * Validate the IA, optionally against the shell's actual nav routes.
 * Returns a list of problems (empty = valid): duplicate routes or
 * destination ids, an empty destination, a default route outside
 * its destination, and — when `navRoutes` is supplied — any nav
 * route with no IA home or IA route the shell does not expose.
 * Duplicate nav entries are not a problem here; report them with
 * `findDuplicateNavRoutes` so the shell can drop the repeat when it
 * adopts the IA.
 */
export function validateInformationArchitecture(navRoutes = null, destinations = IA_DESTINATIONS) {
    const problems = [];
    const destinationIds = new Set();
    const routeOwners = new Map();
    for (const destination of destinations) {
        if (destinationIds.has(destination.id)) {
            problems.push(`duplicate destination id ${destination.id}`);
        }
        destinationIds.add(destination.id);
        if (!destination.routes || destination.routes.length === 0) {
            problems.push(`destination ${destination.id} has no routes`);
            continue;
        }
        if (!destination.routes.some((entry) => entry.route === destination.defaultRoute)) {
            problems.push(
                `destination ${destination.id} default route ${destination.defaultRoute} is not one of its routes`,
            );
        }
        for (const entry of destination.routes) {
            if (routeOwners.has(entry.route)) {
                problems.push(
                    `route ${entry.route} is owned by both ${routeOwners.get(entry.route)} and ${destination.id}`,
                );
            }
            routeOwners.set(entry.route, destination.id);
            if (!entry.label || entry.label.trim() === '') {
                problems.push(`route ${entry.route} has no label`);
            }
        }
    }
    if (navRoutes !== null) {
        for (const route of new Set(navRoutes)) {
            if (!routeOwners.has(route)) problems.push(`nav route ${route} has no IA destination`);
        }
        const navRouteSet = new Set(navRoutes);
        for (const route of routeOwners.keys()) {
            if (!navRouteSet.has(route))
                problems.push(`IA route ${route} is not exposed in the nav`);
        }
    }
    return problems;
}
