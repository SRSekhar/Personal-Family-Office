/* global fetch */
import { once } from 'node:events';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { composePrintReportPack } from './print-report-pack.mjs';
import { createDashboardServer } from './serve.mjs';

// Synthetic caller-supplied fixtures only (WP30-16A): no household
// figures, no invented report content presented as real.
const BODY = {
    title: 'Family office report pack — December 2026',
    householdLabel: 'Example household',
    asOfDate: '2026-12-31',
    sections: [
        {
            id: 'monthly',
            title: 'Monthly family office report',
            sourceLabel: 'MonthlyFamilyOfficeReport renderer',
            dataLabel: 'demo',
            asOfDate: '2026-12-31',
            html:
                '<!doctype html><html><head><style>body{color:red}</style></head>' +
                '<body><main><h1 id="results">Net worth</h1>' +
                '<script>alert(1)</script><p onclick="alert(2)">₹1,00,000</p>' +
                '</main></body></html>',
        },
        {
            id: 'reconciliation',
            title: 'Ledger reconciliation',
            sourceLabel: 'InvestmentLedgerReconciliationReport renderer',
            dataLabel: 'imported',
            html: null,
            unavailableReason: 'No declared holdings were supplied for December 2026.',
        },
    ],
    disclosures: ['Locally generated. Missing sections are shown as unavailable, never as zero.'],
};

const servers = [];
const directories = [];
afterEach(async () => {
    await Promise.all(
        servers.splice(0).map((server) => new Promise((resolve) => server.close(() => resolve()))),
    );
    await Promise.all(
        directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
    );
});

describe('print report pack boundary (WP30-16A)', () => {
    it('composes a script-free pack; unavailable stays explicit, labels preserved', async () => {
        const result = await composePrintReportPack(
            BODY,
            () => new Date('2027-01-01T06:00:00.000Z'),
        );
        expect(result.persisted).toBe(false);
        expect(result.manifest).toMatchObject({
            schemaVersion: 1,
            title: BODY.title,
            asOfDate: '2026-12-31',
            generatedAt: '2027-01-01T06:00:00.000Z',
            sectionCount: 2,
            availableCount: 1,
            unavailableCount: 1,
            disclosures: BODY.disclosures,
        });
        expect(result.manifest.sections[0]).toMatchObject({
            id: 'monthly',
            dataLabel: 'demo',
            status: 'available',
            asOfDate: '2026-12-31',
        });
        expect(result.manifest.sections[1]).toMatchObject({
            id: 'reconciliation',
            dataLabel: 'imported',
            status: 'unavailable',
            asOfDate: null,
            unavailableReason: 'No declared holdings were supplied for December 2026.',
        });
        expect(result.html).toContain('₹1,00,000');
        expect(result.html).toContain('demo');
        expect(result.html).toContain('Unavailable');
        expect(result.html).toContain(BODY.disclosures[0]);
        expect(result.html).not.toContain('<script');
        expect(result.html).not.toContain('onclick');
        expect(result.html).not.toContain('alert(');
    });

    it('answers a generic 500, leaking no module path, when the reports build cannot load', async () => {
        const failure = await composePrintReportPack(
            BODY,
            () => new Date('2027-01-01T06:00:00.000Z'),
            () =>
                Promise.reject(
                    new Error("Cannot find module '/private/packages/reports/dist/index.js'"),
                ),
        ).catch((error) => error);
        expect(failure.statusCode).toBe(500);
        expect(failure.message).toMatch(/unavailable/i);
        expect(failure.message).not.toContain('/private/');
        expect(failure.message).not.toContain('dist/index.js');
    });

    it('refuses unknown keys, caller-stamped generatedAt and missing labels/disclosures', async () => {
        await expect(composePrintReportPack({ ...BODY, extra: true })).rejects.toThrow(
            /exactly these keys/i,
        );
        await expect(
            composePrintReportPack({ ...BODY, generatedAt: '2020-01-01T00:00:00.000Z' }),
        ).rejects.toThrow(/generatedAt is stamped by the server/i);
        const [monthly, reconciliation] = BODY.sections;
        const unlabelled = { ...monthly };
        delete unlabelled.dataLabel;
        await expect(
            composePrintReportPack({ ...BODY, sections: [unlabelled, reconciliation] }),
        ).rejects.toThrow(/data label/i);
        await expect(composePrintReportPack({ ...BODY, disclosures: [] })).rejects.toThrow(
            /disclosure/i,
        );
        await expect(composePrintReportPack({ ...BODY, sections: [] })).rejects.toThrow(
            /at least one section/i,
        );
        await expect(
            composePrintReportPack({ ...BODY, sections: [monthly, monthly] }),
        ).rejects.toThrow(/unique/i);
        await expect(
            composePrintReportPack({
                ...BODY,
                sections: [{ ...reconciliation, unavailableReason: undefined }],
            }),
        ).rejects.toThrow(/unavailable/i);
    });

    it('is reachable over the local reports API and refuses bad bodies', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'pfo-print-pack-'));
        directories.push(directory);
        const root = join(directory, 'public');
        await mkdir(root);
        await writeFile(
            join(root, 'index.html'),
            '<!doctype html><title>Local PFO</title>',
            'utf8',
        );
        const server = createDashboardServer(root, {});
        servers.push(server);
        server.listen(0, '127.0.0.1');
        await once(server, 'listening');
        const origin = `http://127.0.0.1:${server.address().port}`;
        const post = (path, body, headers = { 'Content-Type': 'application/json' }) =>
            fetch(`${origin}${path}`, { method: 'POST', headers, body: JSON.stringify(body) });

        const ok = await post('/api/v1/reports/print-pack', BODY);
        expect(ok.status).toBe(200);
        const okBody = await ok.json();
        expect(okBody.persisted).toBe(false);
        expect(okBody.manifest.unavailableCount).toBe(1);
        expect(okBody.manifest.sections[0].dataLabel).toBe('demo');
        // Server-stamped, parseable, and echoed in the document.
        expect(Number.isFinite(Date.parse(okBody.manifest.generatedAt))).toBe(true);
        expect(okBody.html).toContain(okBody.manifest.generatedAt);
        expect(okBody.html).not.toContain('<script');

        const bad = await post('/api/v1/reports/print-pack', { ...BODY, disclosures: [] });
        expect(bad.status).toBe(400);
        expect((await bad.json()).error).toMatch(/disclosure/i);

        const wrongType = await post('/api/v1/reports/print-pack', BODY, {
            'Content-Type': 'text/plain',
        });
        expect(wrongType.status).toBe(415);

        const unknown = await post('/api/v1/reports/nope', BODY);
        expect(unknown.status).toBe(404);

        const get = await fetch(`${origin}/api/v1/reports/print-pack`);
        expect(get.status).toBe(404);
    });
});
