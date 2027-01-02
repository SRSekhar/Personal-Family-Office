#!/usr/bin/env node
import { access, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const source = resolve(root, 'packages/calculators/dist');
const destination = resolve(root, 'apps/dashboard/calculators-runtime');
const analyticsSource = resolve(root, 'packages/analytics/dist');
const analyticsDestination = resolve(root, 'apps/dashboard/analytics-runtime');
const reportSource = resolve(root, 'packages/reports/dist');
const reportDestination = resolve(root, 'apps/dashboard/reports-runtime');
const modelsSource = resolve(root, 'packages/models/dist');
const modelsDestination = resolve(root, 'apps/dashboard/models-runtime');
const coreSource = resolve(root, 'packages/core/dist');
const coreDestination = resolve(root, 'apps/dashboard/core-runtime');

const copies = [
    ...[
        'CompoundGrowth.js',
        'Cagr.js',
        'FireReadiness.js',
        'FireScenarioComparison.js',
        'RequiredFireContribution.js',
        'FireSimulator.js',
        'FireWithdrawalSimulation.js',
        'GoalProgress.js',
        'FinancialPlanning.js',
        'ProgressiveTaxMath.js',
        'LoanAmortizationMath.js',
        'Xirr.js',
        'InvestmentPerformanceMath.js',
        'InvestmentDrawdownMath.js',
        // WP30-12-B: canonical coverage-gap analyzer for the
        // dashboard workspace; its only package dependency is the
        // FigureProvenance vocabulary copied below.
        'CoverageGap.js',
    ].map((name) => [resolve(source, name), resolve(destination, name)]),
    [resolve(analyticsSource, 'RiskAnalysis.js'), resolve(analyticsDestination, 'RiskAnalysis.js')],
    [
        resolve(analyticsSource, 'PortfolioRiskSummary.js'),
        resolve(analyticsDestination, 'PortfolioRiskSummary.js'),
    ],
    [
        resolve(analyticsSource, 'PortfolioOverlapAnalysis.js'),
        resolve(analyticsDestination, 'PortfolioOverlapAnalysis.js'),
    ],
    [
        resolve(analyticsSource, 'PlanningAnalysis.js'),
        resolve(analyticsDestination, 'PlanningAnalysis.js'),
    ],
    [
        resolve(analyticsSource, 'DiversificationAnalysis.js'),
        resolve(analyticsDestination, 'DiversificationAnalysis.js'),
    ],
    [
        resolve(analyticsSource, 'FinancialRatios.js'),
        resolve(analyticsDestination, 'FinancialRatios.js'),
    ],
    // Portfolio snapshot (Mission 8): the canonical snapshot
    // computation and its family-wealth / performance analyses.
    [
        resolve(analyticsSource, 'PortfolioSnapshot.js'),
        resolve(analyticsDestination, 'PortfolioSnapshot.js'),
    ],
    [
        resolve(analyticsSource, 'FamilyWealthAnalysis.js'),
        resolve(analyticsDestination, 'FamilyWealthAnalysis.js'),
    ],
    [
        resolve(analyticsSource, 'InvestmentPerformanceAnalysis.js'),
        resolve(analyticsDestination, 'InvestmentPerformanceAnalysis.js'),
    ],
    // Ledger FIFO/CA projection (Mission 9, sequence 6/7): the
    // dashboard portfolio view delegates to the canonical analytics
    // engine instead of mirroring it in dashboard JS.
    [
        resolve(analyticsSource, 'InvestmentLedgerAnalysis.js'),
        resolve(analyticsDestination, 'InvestmentLedgerAnalysis.js'),
    ],
    // Consolidated performance (Mission 10, workstream A).
    [
        resolve(analyticsSource, 'ConsolidatedPerformance.js'),
        resolve(analyticsDestination, 'ConsolidatedPerformance.js'),
    ],
    // Tax lots (Mission 10 B): canonical FIFO tax-lot engine.
    [
        resolve(analyticsSource, 'TaxLotAnalysis.js'),
        resolve(analyticsDestination, 'TaxLotAnalysis.js'),
    ],
    [
        resolve(reportSource, 'PortfolioSnapshotReport.js'),
        resolve(reportDestination, 'PortfolioSnapshotReport.js'),
    ],
    // Monthly family-office report (Mission 10 H, wired in P):
    // composition plus its family-wealth validation dependency.
    [
        resolve(reportSource, 'MonthlyFamilyOfficeReport.js'),
        resolve(reportDestination, 'MonthlyFamilyOfficeReport.js'),
    ],
    [
        resolve(reportSource, 'FamilyWealthReport.js'),
        resolve(reportDestination, 'FamilyWealthReport.js'),
    ],
    // Models and core dist files the snapshot graph needs, copied
    // preserving directory structure so their relative imports keep
    // working. Only the files the snapshot closure imports are
    // copied; the dashboard never imports the TypeScript packages.
    // The entity classes (FamilyMember, FamilyInstitution,
    // FamilyAccount, ManualAssetHolding) are copied because the
    // snapshot input takes model entities, not plain objects: its
    // `requireEntityId` check needs an Identifier id object, and
    // positions take Money instances.
    ...[
        'common/Currency.js',
        'common/Money.js',
        'common/NamedEntity.js',
        'family-wealth/InvestmentTaxonomy.js',
        'family-wealth/FamilyMember.js',
        'family-wealth/FamilyInstitution.js',
        'family-wealth/FamilyAccount.js',
        'family-wealth/ManualAssetHolding.js',
        'family-wealth/OwnershipBasis.js',
        'investments/InvestmentType.js',
        'investments/InvestmentTransactionType.js',
        'investments/InvestmentAccountType.js',
        // Transaction entity + corporate-action evidence helpers
        // the ledger analysis closure needs (Mission 9, seq 6/7).
        'investments/InvestmentTransaction.js',
        'investments/CorporateActionCollection.js',
    ].map((name) => [resolve(modelsSource, name), resolve(modelsDestination, name)]),
    ...[
        'domain/ValueObject.js',
        'domain/Entity.js',
        'guard/Guard.js',
        'result/Result.js',
        'errors/DomainError.js',
    ].map((name) => [resolve(coreSource, name), resolve(coreDestination, name)]),
    [
        resolve(reportSource, 'FireScenarioReport.js'),
        resolve(reportDestination, 'FireScenarioReport.js'),
    ],
    [
        resolve(reportSource, 'FinancialPlanningReport.js'),
        resolve(reportDestination, 'FinancialPlanningReport.js'),
    ],
    // WP30-15 context-pack bridge: canonical L1 pack logic for the
    // dashboard consent surface; its only package dependency is the
    // FigureProvenance vocabulary copied below.
    [
        resolve(reportSource, 'ContextPackBridge.js'),
        resolve(reportDestination, 'ContextPackBridge.js'),
    ],
    [
        resolve(modelsSource, 'common/FigureProvenance.js'),
        resolve(modelsDestination, 'common/FigureProvenance.js'),
    ],
];

// Generated shims: the dashboard import map points `@pfo/models` and
// `@pfo/core` at these, so the copied dist files' bare-specifier
// imports resolve to exactly the symbols the snapshot closure needs
// — nothing more. They are generated, not committed.
const shims = [
    [
        resolve(modelsDestination, 'index.js'),
        `export { Currency } from './common/Currency.js';
export {
    FIGURE_ORIGIN_CHANNELS,
    FIGURE_PROVENANCE_SCHEMA_VERSION,
    isFigureOriginChannel,
} from './common/FigureProvenance.js';\nexport { Money } from './common/Money.js';\nexport { InvestmentTransactionType } from './investments/InvestmentTransactionType.js';\nexport { InvestmentAccountType } from './investments/InvestmentAccountType.js';\nexport { InvestmentTransaction, validateInvestmentTransactionProvenance } from './investments/InvestmentTransaction.js';
export {
    APPLICABLE_CORPORATE_ACTION_TYPES,
    corporateActionApplicationState,
    hasCompleteRightsEvidence,
    resolveCorporateActionEvents,
    unappliedCorporateActionReason,
} from './investments/CorporateActionCollection.js';
export { FamilyMember } from './family-wealth/FamilyMember.js';\nexport { FamilyInstitution } from './family-wealth/FamilyInstitution.js';\nexport { FamilyAccount } from './family-wealth/FamilyAccount.js';\nexport { ManualAssetHolding } from './family-wealth/ManualAssetHolding.js';\nexport { Identifier } from '../core-runtime/index.js';\nexport {\n    assetClassForInvestmentType,\n    categoryForAssetClass,\n    normalizeManualAssetClass,\n    parseAssetClass,\n} from './family-wealth/InvestmentTaxonomy.js';\n`,
    ],
    [
        resolve(coreDestination, 'index.js'),
        `export { DomainError } from './errors/DomainError.js';\nexport { ValueObject } from './domain/ValueObject.js';\nexport { Entity } from './domain/Entity.js';\nexport { Guard } from './guard/Guard.js';\nexport { Identifier } from './domain/Identifier.js';\n`,
    ],
];

// Browser-safe Identifier: the built `@pfo/core` Identifier imports
// `node:crypto` for its no-argument random-UUID fallback, which cannot
// load in a browser module graph. The dashboard always supplies an
// explicit id, so this generated copy is the same class with the
// fallback taken from Web Crypto instead. Generated, not committed.
const generated = [
    [
        resolve(coreDestination, 'domain/Identifier.js'),
        `/**\n * Browser-safe Identifier (Mission 8). Same behaviour as the\n * built \`@pfo/core\` Identifier, except the no-argument random-UUID\n * fallback uses Web Crypto instead of \`node:crypto\`, which cannot\n * load in a browser module graph. Generated by\n * prepare-calculators.mjs; not committed.\n */\nexport class Identifier {\n    constructor(value) {\n        this.value = value ?? globalThis.crypto?.randomUUID?.()\n            ?? (() => { throw new Error('Identifier requires an explicit value when Web Crypto is unavailable.'); })();\n    }\n    equals(other) {\n        return this.value === other.value;\n    }\n    toString() {\n        return this.value;\n    }\n    static create(value) {\n        return new Identifier(value);\n    }\n}\n`,
    ],
];

// Fail with an actionable message instead of a bare ENOENT when the
// packages have not been built yet: the dashboard runtime modules are
// copies of built package output, so a missing source means `pnpm build`
// has not run (or failed) on this checkout.
const missing = [];
for (const [from] of copies) {
    try {
        await access(from);
    } catch {
        missing.push(from);
    }
}
if (missing.length > 0) {
    throw new Error(
        'Cannot prepare dashboard runtime modules; the following built files are missing:\n' +
            missing.map((path) => `  ${path}`).join('\n') +
            '\nRun `pnpm build` first, then re-run this script.',
    );
}

await mkdir(destination, { recursive: true });
await mkdir(analyticsDestination, { recursive: true });
await mkdir(reportDestination, { recursive: true });
await mkdir(resolve(modelsDestination, 'common'), { recursive: true });
await mkdir(resolve(modelsDestination, 'family-wealth'), { recursive: true });
await mkdir(resolve(modelsDestination, 'investments'), { recursive: true });
await mkdir(resolve(coreDestination, 'domain'), { recursive: true });
await mkdir(resolve(coreDestination, 'errors'), { recursive: true });
await mkdir(resolve(coreDestination, 'guard'), { recursive: true });
await mkdir(resolve(coreDestination, 'result'), { recursive: true });
// Copied dist files import workspace packages by bare specifier
// (`@pfo/models`, `@pfo/core`, ...). The browser resolves those via
// the dashboard import map, but Node cannot: nothing declares the
// `@pfo/*` packages for apps/dashboard, so pnpm creates no
// node_modules links and any Node-side import of the runtime graph
// (tests, server tooling) fails with ERR_MODULE_NOT_FOUND on a fresh
// checkout. Rewrite bare specifiers to the relative generated-shim
// paths (the same targets the import map names) so the runtime is
// self-contained in both environments.
const bareSpecifierTargets = new Map([
    ['@pfo/models', resolve(modelsDestination, 'index.js')],
    ['@pfo/core', resolve(coreDestination, 'index.js')],
    ['@pfo/calculators', resolve(destination, 'InvestmentPerformanceMath.js')],
    ['@pfo/analytics', resolve(analyticsDestination, 'PortfolioSnapshot.js')],
]);
for (const [from, to] of copies) {
    await copyFile(from, to);
    const original = await readFile(to, 'utf8');
    let rewritten = original;
    for (const [specifier, target] of bareSpecifierTargets) {
        const relativeTarget = relative(dirname(to), target).split(sep).join('/');
        const importPath = relativeTarget.startsWith('.') ? relativeTarget : `./${relativeTarget}`;
        rewritten = rewritten
            .split(`from '${specifier}'`)
            .join(`from '${importPath}'`)
            .split(`from "${specifier}"`)
            .join(`from "${importPath}"`);
    }
    if (rewritten !== original) {
        await writeFile(to, rewritten, 'utf8');
    }
}
for (const [to, content] of [...shims, ...generated]) {
    await writeFile(to, content, 'utf8');
}
process.stdout.write('Prepared local calculator, analytics, and report modules.\n');
