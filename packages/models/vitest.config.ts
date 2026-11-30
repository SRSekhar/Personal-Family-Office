import { defineConfig } from 'vitest/config';

import { workspaceAliases } from '../../vitest.workspace-alias.js';

export default defineConfig({
    resolve: {
        alias: workspaceAliases
    },
    test: {
        name: '@pfo/models',

        globals: true,

        environment: 'node',

        include: [
            'tests/**/*.test.ts'
        ],

        coverage: {
            provider: 'v8',

            reporter: [
                'text',
                'html',
                'lcov'
            ],

            reportsDirectory: './coverage',

            include: [
                'src/**/*.ts'
            ],

            exclude: [
                'src/index.ts',
                '**/*.d.ts'
            ]
        }
    }
});