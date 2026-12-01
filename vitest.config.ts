import { defineConfig } from 'vitest/config';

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
                test: {
                    name: 'dashboard-app',
                    include: ['apps/dashboard/**/*.test.js'],
                },
            },
            'scripts/dashboard',
            'scripts/maintenance',
            'tests/product-acceptance',
            'scripts/ops',
        ],
    },
});
