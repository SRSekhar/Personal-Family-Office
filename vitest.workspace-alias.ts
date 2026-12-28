import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Shared Vitest alias so every workspace test project resolves `@pfo/*`
// imports to TypeScript source, matching the tsconfig `paths` mapping.
// This module must be imported by each project's own vitest.config.ts:
// workspace projects run their own Vite server and do not inherit
// `resolve.alias` (or `test.alias`) from the root vitest.config.ts, so an
// alias declared only at the root never reaches them. Without the alias,
// tests resolve `@pfo/*` through each package's `exports` entry
// (`./dist/index.js`): a fresh checkout without a build fails every
// cross-package test with "Failed to resolve entry", and a stale build
// silently serves outdated or undefined exports (for example
// `InvestmentAccountType` or `analyzeInvestmentPerformanceMath`) instead of
// the current source. Built output is still exercised by `pnpm build`, the
// dashboard runtime preparation step and the browser smoke tests.
const root = dirname(fileURLToPath(import.meta.url));

const workspacePackages = [
    'ai',
    'backtesting',
    'calculators',
    'charts',
    'core',
    'analytics',
    'market-data',
    'market-intelligence',
    'models',
    'accounts',
    'automation',
    'prompts',
    'reports',
    'research',
    'shared',
] as const;

export const workspaceAliases = workspacePackages.map((name) => ({
    find: new RegExp(`^@pfo/${name}$`),
    replacement: resolve(root, 'packages', name, 'src', 'index.ts'),
}));
