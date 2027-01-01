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

describe('script-free / self-contained regressions (PR #685 review)', () => {
    function sectionHtml(html: string): string {
        const pack = createPrintReportPack(packInput([{ ...fireSection, html }]));
        return pack.sections[0]?.html ?? '';
    }

    it('a pack title cannot break out of the style element', () => {
        const html = renderPrintReportPackHtml(
            createPrintReportPack({
                ...packInput(),
                title: '</style><script>alert(1)</script>',
            }),
        );
        expect(html).not.toContain('<script');
        expect(html.split('</style>')).toHaveLength(2);
        expect(html).toContain('\\3C /style\\3E');
        expect(html).toContain('&lt;/style&gt;');
    });

    it('strips entity-encoded, control-split and remote link targets', () => {
        const html = sectionHtml(
            '<p>' +
                '<a href="java&#115;cript:alert(1)">one</a>' +
                '<a href="jav&#x09;ascript:alert(2)">two</a>' +
                '<a href="&#14;javascript:alert(3)">three</a>' +
                '<a href="java&Tab;script:alert(4)">four</a>' +
                '<a href="javascript&colon;alert(5)">five</a>' +
                '<a href="data:text/html;base64,PHNjcmlwdD4=">six</a>' +
                '<a href="data&#58;text/html,hi">seven</a>' +
                '<a href="vbscript:msgbox(1)">eight</a>' +
                '<a href="https://example.invalid/track">nine</a>' +
                '<a href="//example.invalid/track">ten</a>' +
                '<a href="/relative/path">eleven</a>' +
                '<a href="#local">twelve</a>' +
                '</p><h2 id="local">Local</h2>',
        );
        expect(html).not.toMatch(/javascript:|vbscript:|data:text|example\.invalid/i);
        expect(html).not.toContain('alert(');
        expect(html).toContain('>one</a>');
        expect(html).toContain('href="#pack-fire-local"');
        expect(html.match(/href=/g)).toHaveLength(1);
    });

    it('strips slash-separated and other event handlers', () => {
        const html = sectionHtml(
            '<svg/onload=alert(1)><circle cx="1" cy="1" r="1"></circle></svg>' +
                '<img src="x" onerror="alert(2)" alt="chart">' +
                '<details open ontoggle="alert(3)"><summary>More</summary>Body</details>' +
                '<p ONCLICK=alert(4)>Text</p>',
        );
        expect(html).not.toMatch(/onload|onerror|ontoggle|onclick|alert\(/i);
        expect(html).toContain('<svg>');
        expect(html).toContain('alt="chart"');
        expect(html).toContain('Body');
    });

    it('strips xlink:href, remote assets, forms and unsafe inline styles', () => {
        const html = sectionHtml(
            '<svg><a xlink:href="javascript:alert(1)"><text>bad</text></a>' +
                '<use xlink:href="https://example.invalid/s.svg#x"></use>' +
                '<use href="#shape"></use><animate onbegin="alert(2)"></animate></svg>' +
                '<img src="https://example.invalid/pixel.png" srcset="https://example.invalid/a.png 1x" alt="remote">' +
                '<img src="data:image/png;base64,iVBORw0KGgo=" alt="inline">' +
                '<img src="data:image/svg+xml;base64,PHN2Zz4=" alt="svgdata">' +
                '<form action="https://example.invalid/submit"><input name="secret" value="1">' +
                '<button formaction="https://example.invalid/other">Send</button></form>' +
                '<link rel="stylesheet" href="https://example.invalid/x.css">' +
                '<meta http-equiv="refresh" content="0;url=https://example.invalid">' +
                '<base href="https://example.invalid/">' +
                '<p style="color: #123456; background-color: url(https://example.invalid/x); position: fixed; width: 9999px">Styled</p>' +
                '<a href="#local" ping="https://example.invalid/ping">Local</a><h2 id="local">L</h2>',
        );
        expect(html).not.toMatch(
            /example\.invalid|javascript:|xlink|srcset|ping=|action=|formaction/i,
        );
        expect(html).not.toContain('<form');
        expect(html).not.toContain('<input');
        expect(html).not.toContain('<link');
        expect(html).not.toContain('<meta');
        expect(html).not.toContain('<base');
        expect(html).not.toContain('<animate');
        expect(html).toContain('alt="remote"');
        expect(html).toContain('src="data:image/png;base64,iVBORw0KGgo="');
        expect(html).not.toContain('data:image/svg');
        expect(html).toContain('Send');
        expect(html).toContain('style="color: #123456"');
        expect(html).not.toContain('position');
        expect(html).toContain('href="#pack-fire-shape"');
        expect(
            renderPrintReportPackHtml(
                createPrintReportPack(
                    packInput([
                        {
                            ...fireSection,
                            html: '<img src="https://example.invalid/p.png" alt="r"><p>x</p>',
                        },
                    ]),
                ),
            ),
        ).not.toContain('https://');
    });

    it('holds stored packs to the same rules as creation', () => {
        const pack = createPrintReportPack(packInput());
        const payloads = [
            '<p><a href="java&#115;cript:alert(1)">x</a></p>',
            '<p><a href="jav&#x09;ascript:alert(1)">x</a></p>',
            '<svg/onload=alert(1)></svg><p>x</p>',
            '<svg><a xlink:href="javascript:alert(1)"><text>x</text></a></svg>',
            '<img src="https://example.invalid/p.png" alt="r"><p>x</p>',
            '<form action="https://example.invalid/"><p>x</p></form>',
            '<p style="background-color: url(https://example.invalid/x)">x</p>',
            '<p onclick="alert(1)">x</p>',
            '<script>alert(1)</script><p>x</p>',
        ];
        for (const payload of payloads) {
            const tampered = {
                ...pack,
                sections: pack.sections.map((section, index) =>
                    index === 0 ? { ...section, html: payload } : section,
                ),
            };
            expect(() => renderPrintReportPackHtml(tampered), payload).toThrow(
                /sanitised pack form/,
            );
        }
    });

    it('namespaces unquoted ids and id references, only in tag context', () => {
        const html = sectionHtml(
            '<h1 id=results title="<h1>not a heading</h1>">Head</h1>' +
                '<p aria-labelledby="results note" aria-describedby=\'note\'>1 &lt; 2</p>' +
                '<span id="note">Note</span><label for="results">Label</label>' +
                '<table><tr><th id="col-a">A</th></tr><tr><td headers="col-a">1</td></tr></table>' +
                "<a href='#results'>Jump</a>",
        );
        expect(html).toContain('<h3 id="pack-fire-results"');
        expect(html).toContain('title="&lt;h1&gt;not a heading&lt;/h1&gt;"');
        expect(html).toContain('aria-labelledby="pack-fire-results pack-fire-note"');
        expect(html).toContain('aria-describedby="pack-fire-note"');
        expect(html).toContain('for="pack-fire-results"');
        expect(html).toContain('headers="pack-fire-col-a"');
        expect(html).toContain('href="#pack-fire-results"');
        expect(html).not.toContain('id=results');
    });

    it('keeps the first duplicate attribute, as browsers do', () => {
        expect(
            sectionHtml('<a href="#ok" href="javascript:alert(1)">x</a><p id="ok">y</p>'),
        ).toContain('href="#pack-fire-ok"');
        const reversed = sectionHtml(
            '<a href="javascript:alert(1)" href="#ok">x</a><p id="ok">y</p>',
        );
        expect(reversed).not.toContain('href=');
        expect(reversed).not.toContain('javascript:');
    });

    it('drops active foreign content and escapes plaintext', () => {
        const html = sectionHtml(
            '<svg><foreignObject><p onclick="alert(1)">x</p></foreignObject></svg>' +
                '<math><annotation-xml encoding="text/html"><script>alert(2)</script></annotation-xml><mi>x</mi></math>' +
                '<p>Safe</p><plaintext><script>alert(3)</script>',
        );
        expect(html).not.toContain('<script');
        expect(html).not.toContain('onclick');
        expect(html).toContain('<mi>x</mi>');
        expect(html).toContain('&lt;script&gt;alert(3)');
    });

    it('manifest carries disclosures, sources and explicit missing as-of dates', () => {
        const manifest = createPrintReportPackManifest(createPrintReportPack(packInput()));
        expect(manifest.householdLabel).toBe('Example household');
        expect(manifest.disclosures).toEqual([
            'Locally generated. Missing sections are shown as unavailable, never as zero.',
        ]);
        expect(manifest.sections[1]).toMatchObject({
            sourceLabel: 'FireScenarioReport renderer',
            asOfDate: null,
            unavailableReason: null,
            disclosures: [
                'FIRE figures are simulations under the stated assumptions, not forecasts.',
            ],
        });
        expect(manifest.sections[2]?.unavailableReason).toContain('No declared holdings');
        const html = renderPrintReportPackHtml(createPrintReportPack(packInput()));
        expect(html).toContain('As of: not supplied');
        expect(html).toContain('as of: not supplied');
        expect(html).toMatch(/11:30/);
        expect(html).toContain('IST');
        expect(html).toContain('2027-01-01T06:00:00.000Z');
    });

    it('refuses unknown fields on pack, sections and stored packs', () => {
        expect(() => createPrintReportPack({ ...packInput(), extra: true } as never)).toThrow(
            /unknown field "extra"/,
        );
        expect(() =>
            createPrintReportPack(packInput([{ ...fireSection, extra: 1 } as never])),
        ).toThrow(/unknown field "extra"/);
        const pack = createPrintReportPack(packInput());
        expect(() => {
            validatePrintReportPack({ ...pack, extra: 1 });
        }).toThrow(/unknown field "extra"/);
        expect(() => {
            validatePrintReportPack({
                ...pack,
                sections: pack.sections.map((section, index) =>
                    index === 0 ? { ...section, extra: 1 } : section,
                ),
            });
        }).toThrow(/unknown field "extra"/);
    });

    it('caps media and scrolls preformatted content at narrow widths', () => {
        for (const rule of [
            '.pack-section-body img, .pack-section-body svg, .pack-section-body video',
            'max-width: 100%; height: auto;',
            '.pack-section-body pre { overflow-x: auto; max-width: 100%; }',
            '.pack-section-body code { overflow-wrap: anywhere; }',
        ]) {
            expect(PRINT_REPORT_PACK_CSS).toContain(rule);
        }
    });
});
