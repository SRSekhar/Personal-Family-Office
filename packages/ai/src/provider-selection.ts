import { AiError, type AiProvider, type AiProviderKind } from './contracts.js';
import { createAiProvider } from './providers.js';

/**
 * Provider selection (owner ruling 2026-12-19): Gemini, Muse and
 * Claude all exist and are switchable alongside the local stub,
 * Ollama and Bedrock. Muse is the default selected provider.
 * Selection is NOT paid activation: every hosted provider keeps its
 * triple gate (explicit ownerApprovedActivation, positive monthly
 * spend limit, key transiently from a named environment variable)
 * and makes zero network calls until all gates pass.
 */
export const SELECTABLE_AI_PROVIDERS: readonly AiProviderKind[] = [
    'muse',
    'gemini',
    'claude',
    'local',
    'ollama',
    'bedrock',
    'openai-compatible',
] as const;

export const DEFAULT_AI_PROVIDER: AiProviderKind = 'muse';

export interface AiProviderSelection {
    readonly selectedProvider: AiProviderKind;
    /** Per-provider config, keyed by kind. Credentials are refused. */
    readonly providers: Readonly<
        Partial<Record<AiProviderKind, Readonly<Record<string, unknown>>>>
    >;
}

export interface AiProviderGateStatus {
    readonly kind: AiProviderKind;
    readonly selected: boolean;
    readonly hosted: boolean;
    readonly ownerApprovedActivation: boolean;
    readonly monthlySpendLimitUsd: number | null;
    readonly keyEnvVar: string | null;
    /** True only when every paid gate is open; selection alone never opens it. */
    readonly paidActivationReady: boolean;
    readonly detail: string;
}

const HOSTED: ReadonlySet<AiProviderKind> = new Set([
    'gemini',
    'muse',
    'claude',
    'bedrock',
    'openai-compatible',
]);
const CREDENTIAL_KEY = /(api[-_]?key|secret|token|password|credential)/i;

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseAiProviderSelection(value: unknown): AiProviderSelection {
    if (value === undefined || value === null) {
        return { selectedProvider: DEFAULT_AI_PROVIDER, providers: {} };
    }
    if (!isRecord(value)) {
        throw new AiError('invalid-config', 'AI provider selection must be an object.');
    }
    for (const key of Object.keys(value)) {
        if (key !== 'selectedProvider' && key !== 'providers') {
            throw new AiError('invalid-config', `Unknown AI provider selection field "${key}".`);
        }
    }
    const selected = value['selectedProvider'] ?? DEFAULT_AI_PROVIDER;
    if (
        typeof selected !== 'string' ||
        !SELECTABLE_AI_PROVIDERS.includes(selected as AiProviderKind)
    ) {
        throw new AiError(
            'invalid-config',
            `Unknown AI provider "${typeof selected === 'string' ? selected : typeof selected}"; selection fails closed.`,
        );
    }
    const providersRaw = value['providers'] ?? {};
    if (!isRecord(providersRaw)) {
        throw new AiError('invalid-config', 'AI providers config must be an object.');
    }
    const providers: Partial<Record<AiProviderKind, Record<string, unknown>>> = {};
    for (const [kind, config] of Object.entries(providersRaw)) {
        if (!SELECTABLE_AI_PROVIDERS.includes(kind as AiProviderKind)) {
            throw new AiError(
                'invalid-config',
                `Unknown AI provider "${kind}"; selection fails closed.`,
            );
        }
        if (!isRecord(config)) {
            throw new AiError('invalid-config', `AI provider "${kind}" config must be an object.`);
        }
        for (const key of Object.keys(config)) {
            if (CREDENTIAL_KEY.test(key) && key !== 'keyEnvVar') {
                throw new AiError(
                    'invalid-config',
                    `Credential field "${key}" is refused: keys come only from a named environment variable.`,
                );
            }
        }
        providers[kind as AiProviderKind] = { ...config };
    }
    return { selectedProvider: selected as AiProviderKind, providers };
}

export function serializeAiProviderSelection(selection: AiProviderSelection): string {
    return JSON.stringify(parseAiProviderSelection(selection));
}

export function aiProviderGateStatuses(selection: AiProviderSelection): AiProviderGateStatus[] {
    const parsed = parseAiProviderSelection(selection);
    return SELECTABLE_AI_PROVIDERS.map((kind) => {
        const config = parsed.providers[kind] ?? {};
        const hosted = HOSTED.has(kind);
        const approved = config['ownerApprovedActivation'] === true;
        const limit =
            typeof config['monthlySpendLimitUsd'] === 'number' && config['monthlySpendLimitUsd'] > 0
                ? config['monthlySpendLimitUsd']
                : null;
        const keyEnvVar = typeof config['keyEnvVar'] === 'string' ? config['keyEnvVar'] : null;
        const ready = hosted && approved && limit !== null;
        return {
            kind,
            selected: kind === parsed.selectedProvider,
            hosted,
            ownerApprovedActivation: approved,
            monthlySpendLimitUsd: limit,
            keyEnvVar,
            paidActivationReady: ready,
            detail: !hosted
                ? kind === 'ollama'
                    ? 'Loopback only; no paid activation.'
                    : 'Local; no network, no charge.'
                : ready
                  ? `Owner-approved, spend limit USD ${String(limit)}/month; key from environment only.`
                  : 'Selected/configured only — paid activation NOT approved; zero network calls, no charges.',
        };
    });
}

/** Instantiate the selected provider. Gate-off hosted providers refuse calls. */
export function createSelectedAiProvider(selection: AiProviderSelection): AiProvider {
    const parsed = parseAiProviderSelection(selection);
    const config = parsed.providers[parsed.selectedProvider];
    if (parsed.selectedProvider === 'local') {
        return createAiProvider('local');
    }
    if (config === undefined) {
        // Default Muse selection without config: model must be chosen
        // explicitly before use; fail closed rather than invent one.
        throw new AiError(
            'invalid-config',
            `Selected AI provider "${parsed.selectedProvider}" has no config; choose a model explicitly. Paid activation remains off.`,
        );
    }
    return createAiProvider(parsed.selectedProvider, config);
}

export function switchAiProvider(
    selection: AiProviderSelection,
    kind: AiProviderKind,
): AiProviderSelection {
    const parsed = parseAiProviderSelection(selection);
    if (!SELECTABLE_AI_PROVIDERS.includes(kind)) {
        throw new AiError(
            'invalid-config',
            `Unknown AI provider "${kind}"; selection fails closed.`,
        );
    }
    return { selectedProvider: kind, providers: parsed.providers };
}
