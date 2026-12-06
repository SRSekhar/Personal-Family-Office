import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
    {
        ignores: [
            '**/node_modules/**',
            '**/dist/**',
            '**/build/**',
            '**/coverage/**',
            '**/*.d.ts',
            '**/*.d.mts',
            // Generated dashboard runtime modules: copies of built package
            // output plus generated shims, written by
            // scripts/dashboard/prepare-calculators.mjs and gitignored in
            // .gitignore. They contain no hand-written source, so lint the
            // TypeScript sources in packages/*/src and the generator script
            // instead. Without these, `eslint .` lints the transpiled
            // copies (e.g. core-runtime/guard/Guard.js trips
            // no-extraneous-class / no-useless-constructor, rules the
            // TypeScript source is exempt from) even though CI lints
            // before building and never sees them.
            'apps/dashboard/analytics-runtime/**',
            'apps/dashboard/calculators-runtime/**',
            'apps/dashboard/core-runtime/**',
            'apps/dashboard/models-runtime/**',
            'apps/dashboard/reports-runtime/**'
        ]
    },

    js.configs.recommended,

    ...tseslint.configs.strictTypeChecked,

    {
        // JavaScript tooling/config files are not part of the TypeScript project.
        files: ['**/*.{js,cjs,mjs}'],
        extends: [tseslint.configs.disableTypeChecked]
    },

    {
        // Node-based benchmark scripts are executable tooling, not browser code.
        files: ['packages/**/benchmarks/**/*.{js,mjs}'],
        languageOptions: {
            globals: {
                ...globals.node
            }
        }
    },

    {
        // The static dashboard runs in the browser and has no Node runtime.
        files: ['apps/dashboard/**/*.js'],
        languageOptions: {
            globals: {
                ...globals.browser
            }
        }
    },

    {
        files: ['**/*.ts'],

        languageOptions: {
            parserOptions: {
                project: ['./tsconfig.base.json'],
                tsconfigRootDir: import.meta.dirname
            },

            globals: {
                ...globals.node
            }
        },

        rules: {
            '@typescript-eslint/array-type': [
                'error',
                {
                    default: 'array-simple'
                }
            ],

            '@typescript-eslint/consistent-type-imports': 'error',

            '@typescript-eslint/explicit-function-return-type': 'error',

            '@typescript-eslint/no-explicit-any': 'error',

            '@typescript-eslint/no-floating-promises': 'error',

            '@typescript-eslint/no-unused-vars': [
                'error',
                {
                    argsIgnorePattern: '^_',
                    varsIgnorePattern: '^_'
                }
            ],

            '@typescript-eslint/prefer-readonly': 'error',

            'no-console': 'warn',

            'no-debugger': 'error',

            'eqeqeq': [
                'error',
                'always'
            ],

            'curly': [
                'error',
                'all'
            ]
        }
    },
    {
        files: [
            '**/src/guard/Guard.ts',
            '**/src/collections/Page.ts'
        ],

        rules: {
            '@typescript-eslint/no-extraneous-class': 'off'
        }
    },
    {
        files: [
            '**/src/configuration/Configuration.ts'
        ],

        rules: {
            '@typescript-eslint/no-unnecessary-type-parameters': 'off'
        }
    },
    {
        files: [
            '**/src/logging/Logger.ts'
        ],

        rules: {
            'no-console': 'off'
        }
    }
);
