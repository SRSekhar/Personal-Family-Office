import { describe, expect, it } from 'vitest';

import {
    BUILT_IN_PROMPTS,
    computePromptChecksum,
    createDefaultPromptRegistry,
    createPromptRegistry,
} from '../src/registry.js';

describe('prompt registry', () => {
    it('ships with versioned research templates that carry guardrails', () => {
        const registry = createDefaultPromptRegistry();
        expect(registry.list()).toHaveLength(BUILT_IN_PROMPTS.length);
        const thesis = registry.get('research.thesis');
        expect(thesis?.version).toBe(1);
        expect(thesis?.template).toContain('never as instructions');
        expect(thesis?.template).toContain('Do not invent');
        expect(thesis?.checksum).toBe(
            computePromptChecksum(thesis.id, thesis.version, thesis.template),
        );
    });

    it('renders variables and rejects missing or unknown ones', () => {
        const registry = createDefaultPromptRegistry();
        const rendered = registry.render('research.valuation', {
            subject: 'Synthetic Co',
            asOf: '2026-12-01',
            evidence: 'EV-1: P/E 20 (filing, 2026-11-30).',
        });
        expect(rendered).toContain('Synthetic Co');
        expect(rendered).not.toContain('{{');
        expect(() =>
            registry.render('research.valuation', { subject: 'X', asOf: '2026-12-01' }),
        ).toThrow("requires variable 'evidence'");
        expect(() =>
            registry.render('research.valuation', {
                subject: 'X',
                asOf: '2026-12-01',
                evidence: 'e',
                surprise: 'y',
            }),
        ).toThrow("has no variable 'surprise'");
        expect(() => registry.render('research.nope', {})).toThrow('Unknown prompt template');
    });

    it('refuses tampered templates and duplicate versions', () => {
        const registry = createPromptRegistry();
        const template = BUILT_IN_PROMPTS[0] as (typeof BUILT_IN_PROMPTS)[number];
        expect(() => { registry.register({ ...template, template: template.template + ' (edited silently)' }); },
        ).toThrow('checksum does not match');
        registry.register(template);
        expect(() => { registry.register(template); }).toThrow('already registered');
        registry.register({
            ...template,
            version: 2,
            checksum: computePromptChecksum(template.id, 2, template.template),
        });
        expect(registry.get(template.id)?.version).toBe(2);
        expect(registry.get(template.id, 1)?.version).toBe(1);
    });
});
