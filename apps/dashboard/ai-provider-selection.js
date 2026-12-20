/**
 * AI provider switcher (owner ruling 2026-12-19): Gemini, Muse and
 * Claude all exist and are switchable alongside local stub, Ollama
 * and Bedrock. Muse is selected by default. Selection is NOT paid
 * activation: hosted providers stay gated off (owner approval +
 * spend limit + env key) with zero network calls until approved.
 * Mirror of packages/ai provider-selection contract.
 */
export const AI_PROVIDER_SELECTION_KEY = 'pfo-os.ai-provider-selection.v1';
export const SELECTABLE_AI_PROVIDERS = [
    'muse',
    'gemini',
    'claude',
    'local',
    'ollama',
    'bedrock',
    'openai-compatible',
];
export const DEFAULT_AI_PROVIDER = 'muse';
const HOSTED = new Set(['gemini', 'muse', 'claude', 'bedrock', 'openai-compatible']);
const CREDENTIAL_KEY = /(api[-_]?key|secret|token|password|credential)/i;

function fail(message) {
    throw new Error(message);
}
function isRecord(v) {
    return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function parseAiProviderSelection(value) {
    if (value === undefined || value === null)
        return { selectedProvider: DEFAULT_AI_PROVIDER, providers: {} };
    if (!isRecord(value)) fail('AI provider selection must be an object.');
    for (const key of Object.keys(value)) {
        if (key !== 'selectedProvider' && key !== 'providers')
            fail(`Unknown AI provider selection field "${key}".`);
    }
    const selected = value.selectedProvider ?? DEFAULT_AI_PROVIDER;
    if (!SELECTABLE_AI_PROVIDERS.includes(selected))
        fail(`Unknown AI provider "${String(selected)}"; selection fails closed.`);
    const providersRaw = value.providers ?? {};
    if (!isRecord(providersRaw)) fail('AI providers config must be an object.');
    const providers = {};
    for (const [kind, config] of Object.entries(providersRaw)) {
        if (!SELECTABLE_AI_PROVIDERS.includes(kind))
            fail(`Unknown AI provider "${kind}"; selection fails closed.`);
        if (!isRecord(config)) fail(`AI provider "${kind}" config must be an object.`);
        for (const key of Object.keys(config)) {
            if (CREDENTIAL_KEY.test(key) && key !== 'keyEnvVar') {
                fail(
                    `Credential field "${key}" is refused: keys come only from a named environment variable.`,
                );
            }
        }
        providers[kind] = { ...config };
    }
    return { selectedProvider: selected, providers };
}

export function readAiProviderSelection(storage) {
    const raw = storage.getItem(AI_PROVIDER_SELECTION_KEY);
    return raw === null
        ? parseAiProviderSelection(undefined)
        : parseAiProviderSelection(JSON.parse(raw));
}

export function writeAiProviderSelection(storage, selection) {
    const parsed = parseAiProviderSelection(selection);
    storage.setItem(AI_PROVIDER_SELECTION_KEY, JSON.stringify(parsed));
    return parsed;
}

export function switchAiProvider(selection, kind) {
    const parsed = parseAiProviderSelection(selection);
    if (!SELECTABLE_AI_PROVIDERS.includes(kind))
        fail(`Unknown AI provider "${String(kind)}"; selection fails closed.`);
    return { selectedProvider: kind, providers: parsed.providers };
}

export function aiProviderGateStatuses(selection) {
    const parsed = parseAiProviderSelection(selection);
    return SELECTABLE_AI_PROVIDERS.map((kind) => {
        const config = parsed.providers[kind] ?? {};
        const hosted = HOSTED.has(kind);
        const approved = config.ownerApprovedActivation === true;
        const limit =
            typeof config.monthlySpendLimitUsd === 'number' && config.monthlySpendLimitUsd > 0
                ? config.monthlySpendLimitUsd
                : null;
        const ready = hosted && approved && limit !== null;
        return {
            kind,
            selected: kind === parsed.selectedProvider,
            hosted,
            ownerApprovedActivation: approved,
            monthlySpendLimitUsd: limit,
            keyEnvVar: typeof config.keyEnvVar === 'string' ? config.keyEnvVar : null,
            paidActivationReady: ready,
            detail: !hosted
                ? kind === 'ollama'
                    ? 'Loopback only; no paid activation.'
                    : 'Local; no network, no charge.'
                : ready
                  ? `Owner-approved, spend limit USD ${limit}/month; key from environment only.`
                  : 'Selected/configured only — paid activation NOT approved; zero network calls, no charges.',
        };
    });
}
