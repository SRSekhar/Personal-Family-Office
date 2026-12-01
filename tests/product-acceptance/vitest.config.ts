import { defineConfig } from 'vitest/config';

import { workspaceAliases } from '../../vitest.workspace-alias.js';

export default defineConfig({
    resolve: {
        alias: workspaceAliases,
    },
    test: {
        name: 'product-acceptance',
        globals: true,
        environment: 'node',
        include: ['**/*.test.mjs'],
        // The Workflow I leg drives a real HTTP server end to end; give it
        // headroom over the 5s default, especially under CPU contention.
        testTimeout: 60_000,
    },
});
