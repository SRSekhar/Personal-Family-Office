import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

const dashboardRoot = new URL('../', import.meta.url);

async function readDashboardFile(name) {
    return readFile(new URL(name, dashboardRoot), 'utf8');
}

function referencedIds(source) {
    return [...new Set(
        [...source.matchAll(/\$\(['"]#([^'"]+)['"]\)/g)].map((match) => match[1]),
    )];
}

async function assertWorkspaceIntegrity({ section, script, workspaceFile, imports }) {
    const [html, workspace] = await Promise.all([
        readDashboardFile('index.html'),
        readDashboardFile(workspaceFile),
    ]);
    expect(html).toContain(`id="${section}"`);
    expect(html).toContain(`<script type="module" src="./${script}"></script>`);
    for (const moduleImport of imports) {
        expect(workspace).toContain(`from '${moduleImport}'`);
    }
    const ids = new Set([...html.matchAll(/\bid=["']([^"']+)["']/g)].map((match) => match[1]));
    const missing = referencedIds(workspace).filter((id) => !ids.has(id));
    expect(missing, `${workspaceFile} selectors must exist in HTML`).toEqual([]);
    expect(workspace).toContain('function privateWorkspace()');
    expect(workspace).toContain(`$('#${section}-demo-note').hidden = enabled`);
}

describe('ledger import templates workspace integrity', () => {
    it('loads the private workspace and resolves every referenced dashboard control', async () => {
        await assertWorkspaceIntegrity({
            section: 'ledger-import-templates',
            script: 'ledger-import-templates-workspace.js',
            workspaceFile: 'ledger-import-templates-workspace.js',
            imports: ['./ledger-import-templates.js'],
        });
    });
});

describe('ledger import workspace integrity', () => {
    it('loads the private workspace and resolves every referenced dashboard control', async () => {
        await assertWorkspaceIntegrity({
            section: 'ledger-import',
            script: 'ledger-import-workspace.js',
            workspaceFile: 'ledger-import-workspace.js',
            imports: ['./ledger-import.js', './ledger-import-templates.js'],
        });
    });

    it('talks only to the import-session endpoints and never commits client-side', async () => {
        const workspace = await readDashboardFile('ledger-import-workspace.js');
        expect(workspace).toContain('/api/v1/ledger/import-sessions/preview');
        expect(workspace).toContain('crypto.randomUUID()');
        expect(workspace).toContain('hydrateSessionMirror');
    });
});

describe('ledger pending-review workspace integrity', () => {
    it('loads the private workspace and resolves every referenced dashboard control', async () => {
        await assertWorkspaceIntegrity({
            section: 'ledger-pending-review',
            script: 'ledger-pending-review-workspace.js',
            workspaceFile: 'ledger-pending-review-workspace.js',
            imports: ['./ledger-pending-review.js', './ledger-review-operations.js'],
        });
    });
});

describe('ledger reconciliation history workspace integrity', () => {
    it('loads the private workspace and resolves every referenced dashboard control', async () => {
        await assertWorkspaceIntegrity({
            section: 'ledger-reconciliation-history',
            script: 'ledger-reconciliation-history-workspace.js',
            workspaceFile: 'ledger-reconciliation-history-workspace.js',
            imports: ['./ledger-reconciliation-history.js', './ledger-review-operations.js'],
        });
    });
});

describe('investment portfolio snapshot workspace integrity', () => {
    it('loads the private workspace and resolves every referenced dashboard control', async () => {
        await assertWorkspaceIntegrity({
            section: 'investment-portfolio-snapshot',
            script: 'investment-portfolio-snapshot-workspace.js',
            workspaceFile: 'investment-portfolio-snapshot-workspace.js',
            imports: ['./investment-portfolio-snapshot.js'],
        });
    });

    it('loads the snapshot, analytics and report runtimes dynamically so a missing build is an error state', async () => {
        const workspace = await readDashboardFile('investment-portfolio-snapshot-workspace.js');
        expect(workspace).toContain("import('./analytics-runtime/PortfolioSnapshot.js')");
        expect(workspace).toContain("import('./reports-runtime/PortfolioSnapshotReport.js')");
        expect(workspace).toContain("import('./models-runtime/index.js')");
    });
});

describe('account connections workspace integrity', () => {
    it('loads the private workspace and resolves every referenced dashboard control', async () => {
        await assertWorkspaceIntegrity({
            section: 'account-connections',
            script: 'account-connections-workspace.js',
            workspaceFile: 'account-connections-workspace.js',
            imports: ['./account-connections.js'],
        });
    });
});

describe('new dashboard sections navigation', () => {
    it('adds a navigation item for every new section', async () => {
        const html = await readDashboardFile('index.html');
        for (const section of [
            'ledger-import-templates', 'ledger-pending-review', 'investment-portfolio-snapshot',
            'ledger-reconciliation-history', 'account-connections',
        ]) {
            expect(html).toContain(`href="#${section}"`);
        }
    });

    it('adds the @pfo import map the snapshot view needs', async () => {
        const html = await readDashboardFile('index.html');
        expect(html).toContain('type="importmap"');
        expect(html).toContain('"@pfo/models"');
        expect(html).toContain('"@pfo/analytics"');
        expect(html).toContain('"@pfo/core"');
    });
});

describe('portfolio snapshot runtime closure', () => {
    it('prepares the entity and core files the snapshot input needs', async () => {
        const preparation = await readFile(
            new URL('../../../scripts/dashboard/prepare-calculators.mjs', import.meta.url),
            'utf8',
        );
        for (const file of [
            'common/NamedEntity.js',
            'family-wealth/FamilyMember.js',
            'family-wealth/FamilyInstitution.js',
            'family-wealth/FamilyAccount.js',
            'family-wealth/ManualAssetHolding.js',
            'family-wealth/OwnershipBasis.js',
            'investments/InvestmentAccountType.js',
            'domain/Entity.js',
            'guard/Guard.js',
            'result/Result.js',
        ]) {
            expect(preparation).toContain(`'${file}'`);
        }
        // The built Identifier imports node:crypto, which cannot load
        // in a browser module graph, so the preparation generates a
        // browser-safe copy from Web Crypto instead of copying it.
        expect(preparation).not.toContain("'domain/Identifier.js',");
        expect(preparation).toContain('globalThis.crypto?.randomUUID');
    });

    it('exposes the entity classes through the models shim and Identifier through the core shim', async () => {
        const preparation = await readFile(
            new URL('../../../scripts/dashboard/prepare-calculators.mjs', import.meta.url),
            'utf8',
        );
        for (const name of [
            'FamilyMember', 'FamilyInstitution', 'FamilyAccount', 'ManualAssetHolding',
            'InvestmentAccountType', 'Money', 'Currency',
        ]) {
            expect(preparation).toContain(`export { ${name} }`);
        }
        expect(preparation).toContain("export { Identifier } from './domain/Identifier.js'");
        expect(preparation).toContain("export { Entity } from './domain/Entity.js'");
        expect(preparation).toContain("export { Guard } from './guard/Guard.js'");
    });
});

describe('statement reconciliation workspace integrity (Mission 9, sequence 3)', () => {
    it('resolves every referenced control and talks only to the reconciliation endpoints', async () => {
        const [html, workspace] = await Promise.all([
            readDashboardFile('index.html'),
            readDashboardFile('investment-statement-reconciliation-workspace.js'),
        ]);
        expect(html).toContain('id="investment-statement-reconciliation"');
        expect(html).toContain(
            '<script type="module" src="./investment-statement-reconciliation-workspace.js"></script>',
        );
        expect(workspace).toContain("from './investment-statement-reconciliation.js'");
        expect(workspace).toContain("from './investment-ledger.js'");
        const ids = new Set(
            [...html.matchAll(/\bid=["']([^"']+)["']/g)].map((match) => match[1]),
        );
        const missing = referencedIds(workspace).filter((id) => !ids.has(id));
        expect(missing, 'statement workspace selectors must exist in HTML').toEqual([]);
        expect(workspace).toContain('function privateWorkspace()');
        expect(workspace).toContain("$('#investment-statement-demo-note').hidden = enabled");
        expect(workspace).toContain('/api/v1/ledger/reconciliation/run');
        expect(workspace).toContain('/proposals');
        // Server is the authority: no client-side matching engine.
        expect(workspace).not.toContain('reconcileInvestmentStatementEvidence');
        expect(workspace).not.toContain('reconcileInvestmentStatement(');
    });
});

describe('correction proposals workspace integrity (Mission 9, sequence 3)', () => {
    it('loads the private workspace and resolves every referenced dashboard control', async () => {
        await assertWorkspaceIntegrity({
            section: 'ledger-correction-proposals',
            script: 'ledger-correction-proposals-workspace.js',
            workspaceFile: 'ledger-correction-proposals-workspace.js',
            imports: ['./ledger-correction-proposals.js'],
        });
    });

    it('reviews and applies only through the server endpoints', async () => {
        const workspace = await readDashboardFile('ledger-correction-proposals-workspace.js');
        expect(workspace).toContain('/api/v1/ledger/correction-proposals');
        expect(workspace).toContain('/apply');
        expect(workspace).toContain('/import');
        expect(workspace).not.toContain('approveLedgerCorrectionProposalData');
        expect(workspace).not.toContain('extendLedgerCorrectionProposalLog');
    });
});

describe('server-backed workspace version announcements', () => {
    it('recon workspaces announce database updates and app.js adopts the token', async () => {
        const statement = await readDashboardFile(
            'investment-statement-reconciliation-workspace.js',
        );
        const proposals = await readDashboardFile('ledger-correction-proposals-workspace.js');
        const app = await readDashboardFile('app.js');
        expect(statement).toContain("new CustomEvent('pfo:database-updated'");
        expect(proposals).toContain("new CustomEvent('pfo:database-updated'");
        expect(app).toContain("window.addEventListener('pfo:database-updated'");
        expect(app).toContain('databaseLastKnownUpdatedAt = event.detail.updatedAt');
        // Unsaved-mirror guard: reconciliation fails closed instead of
        // running against a stale server ledger.
        expect(statement).toContain('Save the workspace to SQLite first, then run reconciliation.');
    });
});
