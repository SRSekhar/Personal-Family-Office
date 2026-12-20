import { describe, expect, it, vi } from 'vitest';

import {
    aiProviderGateStatuses,
    createSelectedAiProvider,
    DEFAULT_AI_PROVIDER,
    parseAiProviderSelection,
    serializeAiProviderSelection,
    switchAiProvider,
} from '../src/provider-selection.js';

const signal = new AbortController().signal;
const providers = {
    muse: { model: 'muse-spark-1.3' },
    gemini: { model: 'gemini-3.1-flash-lite' },
    claude: { model: 'claude-sonnet-4-5' },
};

describe('AI provider switcher (Gemini + Muse + Claude)', () => {
    it('defaults to Muse selected, paid activation off', () => {
        expect(DEFAULT_AI_PROVIDER).toBe('muse');
        const selection = parseAiProviderSelection(undefined);
        expect(selection.selectedProvider).toBe('muse');
        const statuses = aiProviderGateStatuses({ selectedProvider: 'muse', providers });
        for (const kind of ['muse', 'gemini', 'claude'] as const) {
            const status = statuses.find((s) => s.kind === kind);
            expect(status?.hosted).toBe(true);
            expect(status?.paidActivationReady).toBe(false);
        }
        expect(statuses.find((s) => s.kind === 'muse')?.selected).toBe(true);
    });

    it('switches among muse, gemini, claude and local; gate-off makes zero calls', async () => {
        const fetchSpy = vi.fn();
        vi.stubGlobal('fetch', fetchSpy);
        try {
            let selection = parseAiProviderSelection({ selectedProvider: 'muse', providers });
            for (const kind of ['muse', 'gemini', 'claude'] as const) {
                selection = switchAiProvider(selection, kind);
                expect(selection.selectedProvider).toBe(kind);
                const provider = createSelectedAiProvider(selection);
                expect(provider.kind).toBe(kind);
                await expect(provider.complete({ prompt: 'hi' }, signal)).rejects.toMatchObject({
                    code: 'provider-unavailable',
                });
                const health = await provider.checkHealth();
                expect(health.status).toBe('not-configured');
            }
            expect(fetchSpy).not.toHaveBeenCalled();
            const local = createSelectedAiProvider(switchAiProvider(selection, 'local'));
            expect(local.kind).toBe('local');
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it('round-trips selection and fails closed on unknown provider or credential', () => {
        const selection = parseAiProviderSelection({ selectedProvider: 'gemini', providers });
        expect(
            parseAiProviderSelection(JSON.parse(serializeAiProviderSelection(selection))),
        ).toEqual(selection);
        expect(() => parseAiProviderSelection({ selectedProvider: 'nope', providers })).toThrow(
            /Unknown AI provider/,
        );
        expect(() => parseAiProviderSelection({ providers: { muse: { apiKey: 'x' } } })).toThrow(
            /Credential/,
        );
        expect(() => createSelectedAiProvider(parseAiProviderSelection(undefined))).toThrow(
            /no config/,
        );
    });
});
