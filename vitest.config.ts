import { defineConfig } from 'vitest/config';

import { workspaceAliases } from './vitest.workspace-alias.js';

// NOTE: workspace projects do not inherit `resolve.alias` (or `test.alias`)
// from this file — each project runs its own Vite server — so the `@pfo/*`
// source alias lives in `vitest.workspace-alias.ts` and is imported by each
// project's own vitest.config.ts. See that file for why tests must resolve
// workspace packages to source instead of `dist/`.

export default defineConfig({
    test: {
        // Each workspace package may provide its own vitest.config.ts.
        projects: [
            'packages/*',
            'apps/cli',
            {
                // The dashboard-app project has no own vitest.config.ts,
                // so the alias lives here: without it, the dashboard
                // tests' bare `@pfo/*` imports resolve through Node and
                // fail with ERR_MODULE_NOT_FOUND on a fresh checkout
                // (nothing declares them, so pnpm creates no
                // `node_modules/@pfo/*` links — CI run 46648928300).
                resolve: {
                    alias: workspaceAliases,
                },
                test: {
                    name: 'dashboard-app',
                    include: ['apps/dashboard/**/*.test.js'],
                },
            },
            'scripts/dashboard',
            {
                test: {
                    name: 'security-scripts',
                    include: ['scripts/security/**/*.test.ts'],
                },
            },
            'scripts/maintenance',
            'tests/product-acceptance',
            'scripts/ops',
        ],
    },
});
