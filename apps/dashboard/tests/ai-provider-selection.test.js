import { describe, expect, it } from 'vitest';

import {
    aiProviderGateStatuses,
    parseAiProviderSelection,
    parseAiProviderSelectionForRestore,
    readAiProviderSelection,
    switchAiProvider,
    writeAiProviderSelection,
} from '../ai-provider-selection.js';
import { validateBackupPayload } from '../backup.js';
import { ollamaCommentary } from '../ai-explanation-producer.js';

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

    it('whitelists fields recursively and refuses foreign key env vars (audit slice A)', () => {
        const bad = [
            { providers: { muse: { model: 'm', nested: { apiKey: 'x' } } } },
            { providers: { claude: { model: 'm', headers: { authorization: 'Bearer x' } } } },
            { providers: { muse: { model: 'm', envImpl: { MODEL_API_KEY: 'x' } } } },
            { providers: { gemini: { model: 'm', fetchImpl: () => undefined } } },
            { providers: { muse: { model: 'm', surprise: 1 } } },
            { providers: { muse: { model: 'm', monthlySpendLimitUsd: Infinity } } },
            { providers: { gemini: { model: 'm', keyEnvVar: 'ANTHROPIC_API_KEY' } } },
            { providers: { muse: { model: 'm', keyEnvVar: 'PATH' } } },
            { providers: { claude: { model: 'm', endpoint: 'https://api.anthropic.com:8443' } } },
            { providers: { gemini: { model: 'm', endpoint: 'https://generativelanguage.googleapis.com/v1' } } },
        ];
        for (const value of bad) {
            expect(() => parseAiProviderSelection(value)).toThrow();
        }
        const ready = aiProviderGateStatuses({
            selectedProvider: 'muse',
            providers: {
                muse: {
                    model: 'm',
                    ownerApprovedActivation: true,
                    monthlySpendLimitUsd: 5,
                    keyEnvVar: 'MODEL_API_KEY',
                },
                gemini: { model: 'm', ownerApprovedActivation: true },
            },
        });
        expect(ready.find((status) => status.kind === 'muse').paidActivationReady).toBe(true);
        expect(ready.find((status) => status.kind === 'gemini').paidActivationReady).toBe(false);
    });

    it('backup restore forces paid activation off for hosted providers', () => {
        const selection = {
            selectedProvider: 'muse',
            providers: {
                muse: { model: 'm', ownerApprovedActivation: true, monthlySpendLimitUsd: 5 },
                gemini: { model: 'm', ownerApprovedActivation: true, monthlySpendLimitUsd: 5 },
            },
        };
        const restored = parseAiProviderSelectionForRestore(selection);
        expect(restored.providers.muse.ownerApprovedActivation).toBe(false);
        expect(restored.providers.gemini.ownerApprovedActivation).toBe(false);
        const emptyV16 = Object.fromEntries(
            [
                'records', 'goals', 'cashFlowEntries', 'budgets', 'historicalSnapshots',
                'investmentAccounts', 'investmentInstruments', 'investmentTransactions',
                'investmentValuations', 'investmentCashAccounts', 'investmentCashMovements',
                'investmentCashTransfers', 'investmentCashStatements',
                'investmentAllocationPolicies', 'investmentConcentrationPolicies',
                'investmentExposureClassifications', 'investmentExposurePolicies',
                'investmentDrawdownSnapshots', 'investmentDrawdownCalendars',
                'investmentStatementEvidence', 'familyMembers', 'familyInstitutions',
                'familyAccounts', 'familyManualHoldings', 'familyLiabilities',
                'ledgerImportTemplates', 'ledgerPendingReviewQueue',
                'ledgerReconciliationHistory', 'investmentCorporateActions', 'accountLinks',
                'ledgerCorrectionProposals', 'ledgerReconciliationFindings',
                'investmentLedgerImportOutcomes',
            ].map((key) => [key, []]),
        );
        const backup = validateBackupPayload(
            { schemaVersion: 16, currency: 'INR', ...emptyV16, aiProviderSelection: selection },
            'INR',
        );
        expect(backup.aiProviderSelection.providers.muse.ownerApprovedActivation).toBe(false);
        expect(backup.aiProviderSelection.providers.gemini.ownerApprovedActivation).toBe(false);
        for (const status of aiProviderGateStatuses(backup.aiProviderSelection)) {
            expect(status.paidActivationReady).toBe(false);
        }
    });

    it('dashboard Ollama proxy fetch is same-origin and refuses redirects', async () => {
        let seenInit;
        const text = await ollamaCommentary({
            endpoint: 'http://127.0.0.1:11434',
            modelId: 'llama3.2',
            input: {
                portfolioLabel: 'Portfolio',
                asOf: '2026-12-20',
                facts: [],
                assumptions: [],
                missingInformation: [],
            },
            fetchImpl: (_url, init) => {
                seenInit = init;
                return Promise.resolve(
                    new Response(JSON.stringify({ response: 'ok', done_reason: 'stop' }), {
                        status: 200,
                    }),
                );
            },
        });
        expect(text).toBe('ok');
        expect(seenInit.redirect).toBe('error');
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
