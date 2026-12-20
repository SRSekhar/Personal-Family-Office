import { describe, expect, it } from 'vitest';

import {
    aiProviderGateStatuses,
    parseAiProviderSelection,
    readAiProviderSelection,
    switchAiProvider,
    writeAiProviderSelection,
} from '../ai-provider-selection.js';
import { validateBackupPayload } from '../backup.js';

function memoryStorage() {
    const map = new Map();
    return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v) };
}

describe('AI provider switcher dashboard mirror', () => {
    it('defaults to Muse selected with paid activation off for all hosted', () => {
        const selection = readAiProviderSelection(memoryStorage());
        expect(selection.selectedProvider).toBe('muse');
        for (const status of aiProviderGateStatuses(selection)) {
            if (status.hosted) expect(status.paidActivationReady).toBe(false);
        }
    });

    it('persists switching among muse, gemini and claude', () => {
        const storage = memoryStorage();
        let selection = readAiProviderSelection(storage);
        for (const kind of ['gemini', 'claude', 'muse']) {
            selection = writeAiProviderSelection(storage, switchAiProvider(selection, kind));
            expect(readAiProviderSelection(storage).selectedProvider).toBe(kind);
        }
    });

    it('fails closed on unknown provider and credential fields', () => {
        expect(() => parseAiProviderSelection({ selectedProvider: 'nope' })).toThrow(
            /Unknown AI provider/,
        );
        expect(() => parseAiProviderSelection({ providers: { claude: { apiKey: 'x' } } })).toThrow(
            /Credential/,
        );
    });

    it('round-trips through backup validation as optional collection', () => {
        // Minimal payload construction mirrors m10-integrity fixture shape
        // only for the selection key: invalid selection must be refused.
        expect(() =>
            validateBackupPayload(
                {
                    schemaVersion: 16,
                    currency: 'INR',
                    records: [],
                    goals: [],
                    cashFlowEntries: [],
                    budgets: [],
                    historicalSnapshots: [],
                    aiProviderSelection: { selectedProvider: 'nope' },
                },
                'INR',
            ),
        ).toThrow();
    });
});

describe('AI provider config strict validation (integrity audit)', () => {
    it('refuses unknown/credential-shaped config fields and evil endpoints', () => {
        for (const config of [
            { baseUrl: 'https://evil.example' },
            { key: 'x' }, { auth: 'x' }, { bearer: 'x' }, { privateKey: 'x' },
            { endpoint: 'https://evil.example' },
            { keyEnvVar: 'sk-secret-value' },
            { ownerApprovedActivation: 'yes' },
            { monthlySpendLimitUsd: -5 },
            { fetchImpl: 'x' },
        ]) {
            expect(() => parseAiProviderSelection({
                selectedProvider: 'claude', providers: { claude: { model: 'm', ...config } },
            }), JSON.stringify(config)).toThrow();
        }
        expect(() => parseAiProviderSelection({
            selectedProvider: 'muse', providers: { muse: { model: 'muse-contributor-1' } },
        })).toThrow(/contributor/);
        expect(() => parseAiProviderSelection({
            selectedProvider: 'ollama', providers: { ollama: { model: 'm', baseUrl: 'https://evil.example' } },
        })).toThrow(/loopback/);
    });

    it('accepts a well-formed gated config', () => {
        const selection = parseAiProviderSelection({
            selectedProvider: 'muse',
            providers: { muse: { model: 'muse-spark-1.3', keyEnvVar: 'MODEL_API_KEY' } },
        });
        expect(selection.selectedProvider).toBe('muse');
    });
});
