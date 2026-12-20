import { defineConfig } from 'vitest/config';

import { workspaceAliases } from '../../vitest.workspace-alias.js';

export default defineConfig({
    resolve: { alias: workspaceAliases },
    test: {
        name: '@pfo/market-intelligence',
        globals: true,
        environment: 'node',
        include: ['tests/**/*.test.ts'],
    },
});
