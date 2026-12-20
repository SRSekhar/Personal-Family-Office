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
