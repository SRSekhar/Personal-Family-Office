import { describe, expect, it } from 'vitest';

import {
    PRINT_REPORT_PACK_CSS,
    createPrintReportPack,
    createPrintReportPackManifest,
    renderPrintReportPackHtml,
    validatePrintReportPack,
    type PrintReportPackInput,
    type PrintReportPackSectionInput,
} from '../src/PrintReportPack.js';

const monthlySection: PrintReportPackSectionInput = {
    id: 'monthly',
    title: 'Monthly family office report',
    sourceLabel: 'MonthlyFamilyOfficeReport renderer',
    dataLabel: 'verified',
    asOfDate: '2026-12-31',
    html:
        '<!doctype html><html><head><title>Monthly</title><style>body{color:red}</style></head>' +
        '<body><main><h1 id="results">Net worth</h1><p><a href="#results">Jump</a></p>' +
        '<div class="table-wrap"><table><thead><tr><th scope="col">Figure</th></tr></thead>' +
        '<tbody><tr><td>₹1,00,000</td></tr></tbody></table></div></main></body></html>',
};

const fireSection: PrintReportPackSectionInput = {
    id: 'fire',
    title: 'FIRE scenario report',
    sourceLabel: 'FireScenarioReport renderer',
    dataLabel: 'estimated',
    html: '<section><h1 id="results">Scenarios</h1><p>Simulation only.</p></section>',
    disclosures: ['FIRE figures are simulations under the stated assumptions, not forecasts.'],
};

const unavailableSection: PrintReportPackSectionInput = {
    id: 'reconciliation',
    title: 'Ledger reconciliation',
    sourceLabel: 'InvestmentLedgerReconciliationReport renderer',
    dataLabel: 'imported',
    html: null,
    unavailableReason: 'No declared holdings were supplied for December 2026.',
};

function packInput(
    sections: readonly PrintReportPackSectionInput[] = [
        monthlySection,
        fireSection,
        unavailableSection,
    ],
): PrintReportPackInput {
    return {
        title: 'Family office report pack — December 2026',
        householdLabel: 'Example household',
        generatedAt: new Date('2027-01-01T06:00:00.000Z'),
        asOfDate: '2026-12-31',
        sections,
        disclosures: [
            'Locally generated. Missing sections are shown as unavailable, never as zero.',
        ],
    };
}

describe('createPrintReportPack', () => {
    it('composes sections in caller order with a manifest counting unavailable sections', () => {
        const pack = createPrintReportPack(packInput());
        expect(pack.schemaVersion).toBe(1);
        expect(pack.generatedAt).toBe('2027-01-01T06:00:00.000Z');
        expect(pack.sections.map((section) => section.status)).toEqual([
            'available',
            'available',
            'unavailable',
        ]);
        const manifest = createPrintReportPackManifest(pack);
        expect(manifest).toMatchObject({
            sectionCount: 3,
            availableCount: 2,
            unavailableCount: 1,
        });
        expect(manifest.sections.map((section) => section.id)).toEqual([
            'monthly',
            'fire',
            'reconciliation',
        ]);
    });

    it('reduces full documents to body content and namespaces ids, links and headings', () => {
        const pack = createPrintReportPack(packInput());
        const monthly = pack.sections[0]?.html ?? '';
        const fire = pack.sections[1]?.html ?? '';
        expect(monthly).not.toContain('<style');
        expect(monthly).not.toContain('color:red');
        expect(monthly).toContain('<h3 id="pack-monthly-results">Net worth</h3>');
        expect(monthly).toContain('href="#pack-monthly-results"');
        // The same source id in two sections cannot collide in the pack.
        expect(fire).toContain('<h3 id="pack-fire-results">Scenarios</h3>');
    });

    it('strips scripts, handlers and script URLs from section HTML', () => {
        const pack = createPrintReportPack(
            packInput([
                {
                    ...fireSection,
                    html:
                        '<p onclick="alert(1)">Safe text</p><script>alert(2)</script>' +
                        '<a href="javascript:alert(3)">Bad link</a>' +
                        '<iframe src="https://example.invalid"></iframe>',
                },
            ]),
        );
        const html = pack.sections[0]?.html ?? '';
        expect(html).toContain('Safe text');
        expect(html).not.toContain('<script');
        expect(html).not.toContain('onclick');
        expect(html).not.toContain('javascript:');
        expect(html).not.toContain('<iframe');
        expect(renderPrintReportPackHtml(pack)).not.toContain('<script');
    });

    it('refuses packs without disclosures, labels, or an unavailable reason', () => {
        expect(() => createPrintReportPack({ ...packInput(), disclosures: [] })).toThrow(
            /at least one disclosure/,
        );
        expect(() =>
            createPrintReportPack(
                packInput([{ ...monthlySection, dataLabel: 'unknown' as never }]),
            ),
        ).toThrow(/data label/);
        expect(() =>
            createPrintReportPack(
                packInput([{ ...unavailableSection, unavailableReason: undefined }]),
            ),
        ).toThrow(/unavailable reason/);
        expect(() =>
            createPrintReportPack(
                packInput([{ ...monthlySection, unavailableReason: 'Also has HTML' }]),
            ),
        ).toThrow(/must not carry an unavailable reason/);
        expect(() => createPrintReportPack(packInput([]))).toThrow(/at least one section/);
    });

    it('refuses duplicate or non-slug section ids and impossible dates', () => {
        expect(() => createPrintReportPack(packInput([monthlySection, monthlySection]))).toThrow(
            /unique/,
        );
        expect(() =>
            createPrintReportPack(packInput([{ ...monthlySection, id: 'Monthly Report' }])),
        ).toThrow(/slug/);
        expect(() => createPrintReportPack({ ...packInput(), asOfDate: '2026-02-30' })).toThrow(
            /real calendar date/,
        );
        expect(() =>
            createPrintReportPack({
                ...packInput(),
                generatedAt: new Date(Number.NaN),
            }),
        ).toThrow(/valid Date/);
    });

    it('refuses a section that is empty once scripts and scaffolding are removed', () => {
        expect(() =>
            createPrintReportPack(
                packInput([{ ...fireSection, html: '<script>alert(1)</script>' }]),
            ),
        ).toThrow(/empty after removing/);
    });
});

describe('renderPrintReportPackHtml', () => {
    it('renders cover, contents, labels, disclosures and an explicit unavailable panel', () => {
        const html = renderPrintReportPackHtml(createPrintReportPack(packInput()));
        expect(html).toContain('<!doctype html>');
        expect(html).toContain('<html lang="en">');
        expect(html).toContain('Family office report pack — December 2026');
        expect(html).toContain('href="#pack-section-monthly"');
        expect(html).toContain('href="#pack-section-reconciliation"');
        expect(html).toContain('pack-label-verified');
        expect(html).toContain('pack-label-estimated');
        expect(html).toContain('1 of 3 sections are unavailable');
        expect(html).toContain('<strong>Unavailable.</strong>');
        expect(html).toContain('No declared holdings were supplied for December 2026.');
        expect(html).toContain('no figure is shown in its place');
        // Disclosures travel with the figures: cover and footer.
        expect(html.split('Missing sections are shown as unavailable')).toHaveLength(3);
        expect(html).toContain('simulations under the stated assumptions');
        expect(html).not.toContain('<script');
        expect(html).not.toContain('https://');
    });

    it('escapes caller-supplied titles, labels and disclosures', () => {
        const html = renderPrintReportPackHtml(
            createPrintReportPack({
                ...packInput([{ ...fireSection, title: '<img src=x onerror=alert(1)> & Co' }]),
                title: 'Pack "quoted" <b>',
                householdLabel: 'A & B household',
            }),
        );
        expect(html).toContain('&lt;img src=x onerror=alert(1)&gt; &amp; Co');
        expect(html).toContain('A &amp; B household');
        expect(html).not.toContain('<img');
    });

    it('carries responsive and print rules for narrow screens and A4', () => {
        const html = renderPrintReportPackHtml(createPrintReportPack(packInput()));
        for (const rule of [
            '@media (max-width: 680px)',
            '@media (max-width: 400px)',
            'overflow-x: auto',
            '@page { size: A4;',
            '@media print',
            'break-before: page',
            'display: table-header-group',
            'counter(page)',
            '@media (forced-colors: active)',
        ]) {
            expect(html).toContain(rule);
        }
        expect(PRINT_REPORT_PACK_CSS).toContain('.pack-section-body .table-wrap');
    });

    it('validates stored packs and refuses unsanitised stored HTML', () => {
        const pack = createPrintReportPack(packInput());
        expect(() => {
            validatePrintReportPack(pack);
        }).not.toThrow();
        const tampered = {
            ...pack,
            sections: pack.sections.map((section, index) =>
                index === 0 ? { ...section, html: '<script>alert(1)</script><p>x</p>' } : section,
            ),
        };
        expect(() => renderPrintReportPackHtml(tampered)).toThrow(/sanitised pack form/);
        const relabelled = {
            ...pack,
            sections: pack.sections.map((section, index) =>
                index === 2 ? { ...section, status: 'available' as const } : section,
            ),
        };
        expect(() => {
            validatePrintReportPack(relabelled);
        }).toThrow(/inconsistent/);
    });
});
