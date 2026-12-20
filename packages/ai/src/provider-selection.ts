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
 *
 * Audit slice A hardening: a selection is persisted/restored state,
 * so it is parsed against a strict per-provider field whitelist.
 * Unknown fields, nested objects/arrays, credential-shaped keys
 * anywhere in the tree (including `authorization`, `envImpl` and
 * `fetchImpl` test seams) and foreign `keyEnvVar` names are all
 * refused fail-closed. The only key environment variables a
 * selection may name are each hosted provider's own default, so a
 * restored/imported selection can never point a provider at some
 * other secret in the process environment and have it sent to the
 * model host.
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

/** The only environment variable each hosted provider may read its key from. */
export const AI_PROVIDER_KEY_ENV_VARS: Readonly<Partial<Record<AiProviderKind, string>>> = {
    gemini: 'GEMINI_API_KEY',
    muse: 'MODEL_API_KEY',
    claude: 'ANTHROPIC_API_KEY',
};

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

/**
 * Fields a persisted selection may carry per provider. Anything else
 * — credentials, headers, test seams (`fetchImpl`/`envImpl`), nested
 * option bags — is refused rather than ignored, so restored state
 * cannot smuggle behaviour past the provider constructors.
 */
const ALLOWED_FIELDS: Readonly<Record<AiProviderKind, readonly string[]>> = {
    muse: ['model', 'ownerApprovedActivation', 'monthlySpendLimitUsd', 'keyEnvVar'],
    gemini: ['model', 'endpoint', 'keyEnvVar', 'ownerApprovedActivation', 'monthlySpendLimitUsd'],
    claude: ['model', 'endpoint', 'keyEnvVar', 'ownerApprovedActivation', 'monthlySpendLimitUsd'],
    local: [],
    ollama: ['model', 'baseUrl'],
    bedrock: ['endpoint', 'region', 'modelId'],
    'openai-compatible': ['endpoint', 'model', 'apiVersion'],
};

/** Exact official endpoints; scheme, host, port and path are all pinned. */
const PINNED_ENDPOINTS: Readonly<Partial<Record<AiProviderKind, string>>> = {
    claude: 'https://api.anthropic.com',
    gemini: 'https://generativelanguage.googleapis.com/v1beta',
};

const FORBIDDEN_KEY =
    /(api[-_]?key|apikey|secret|token|password|passwd|credential|authorization|auth|bearer|private[-_]?key|envimpl|fetchimpl|^key$)/i;
const PROTOTYPE_KEY = /^(__proto__|constructor|prototype)$/;

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fail(message: string): never {
    throw new AiError('invalid-config', message);
}

/**
 * Recursively refuse credential-shaped or prototype-polluting keys
 * anywhere in the selection tree, however deeply nested. The one
 * permitted key-shaped field is `keyEnvVar`, whose value is then
 * checked against the provider's own default name.
 */
function rejectForbiddenKeys(value: unknown, path: string): void {
    if (Array.isArray(value)) {
        value.forEach((child, index) => {
            rejectForbiddenKeys(child, `${path}[${String(index)}]`);
        });
        return;
    }
    if (!isRecord(value)) {
        return;
    }
    for (const [key, child] of Object.entries(value)) {
        const childPath = path === '' ? key : `${path}.${key}`;
        if (PROTOTYPE_KEY.test(key)) {
            fail(`Forbidden AI provider selection field "${childPath}" is refused.`);
        }
        if (key !== 'keyEnvVar' && FORBIDDEN_KEY.test(key)) {
            fail(
                `Credential field "${childPath}" is refused: keys come only from the provider's own named environment variable.`,
            );
        }
        rejectForbiddenKeys(child, childPath);
    }
}

function validateHttpsUrl(value: unknown, label: string): void {
    if (typeof value !== 'string' || value.length === 0) {
        fail(`${label} must be a non-empty https URL string.`);
    }
    let url: URL;
    try {
        url = new URL(value);
    } catch {
        fail(`${label} must be a valid URL.`);
    }
    if (
        url.protocol !== 'https:' ||
        url.username !== '' ||
        url.password !== '' ||
        url.search !== '' ||
        url.hash !== ''
    ) {
        fail(`${label} must be an https URL without credentials, query or fragment.`);
    }
}

function validateLoopbackUrl(value: unknown, label: string): void {
    if (typeof value !== 'string' || value.length === 0) {
        fail(`${label} must be a non-empty loopback URL string.`);
    }
    let url: URL;
    try {
        url = new URL(value);
    } catch {
        fail(`${label} must be a valid URL.`);
    }
    if (
        (url.protocol !== 'http:' && url.protocol !== 'https:') ||
        (url.hostname !== 'localhost' && url.hostname !== '127.0.0.1' && url.hostname !== '::1') ||
        url.username !== '' ||
        url.password !== '' ||
        url.search !== '' ||
        url.hash !== ''
    ) {
        fail(`${label} must be a loopback http(s) URL without credentials, query or fragment.`);
    }
}

function validateFieldValue(kind: AiProviderKind, key: string, value: unknown): void {
    const label = `AI provider "${kind}" field "${key}"`;
    switch (key) {
        case 'model':
            if (typeof value !== 'string' || value.trim().length === 0) {
                fail(`${label} must be a non-empty string.`);
            }
            if (kind === 'muse' && value.toLowerCase().includes('contributor')) {
                fail('Muse contributor models are refused: standard content only.');
            }
            return;
        case 'modelId':
        case 'region':
        case 'apiVersion':
            if (typeof value !== 'string' || value.trim().length === 0) {
                fail(`${label} must be a non-empty string.`);
            }
            return;
        case 'ownerApprovedActivation':
            if (typeof value !== 'boolean') {
                fail(`${label} must be a boolean.`);
            }
            return;
        case 'monthlySpendLimitUsd':
            if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
                fail(`${label} must be a finite positive number.`);
            }
            return;
        case 'keyEnvVar': {
            const allowed = AI_PROVIDER_KEY_ENV_VARS[kind];
            if (allowed === undefined || value !== allowed) {
                fail(
                    `${label} must be exactly "${allowed ?? ''}"; foreign environment variables are refused.`,
                );
            }
            return;
        }
        case 'endpoint': {
            const pinned = PINNED_ENDPOINTS[kind];
            if (pinned !== undefined) {
                if (value !== pinned && value !== `${pinned}/`) {
                    fail(
                        `${label} must be exactly "${pinned}" (scheme, host, port and path pinned).`,
                    );
                }
                return;
            }
            validateHttpsUrl(value, label);
            return;
        }
        case 'baseUrl':
            validateLoopbackUrl(value, label);
            return;
        default:
            fail(`Unknown AI provider "${kind}" field "${key}"; selection fails closed.`);
    }
}

export function parseAiProviderSelection(value: unknown): AiProviderSelection {
    if (value === undefined || value === null) {
        return { selectedProvider: DEFAULT_AI_PROVIDER, providers: {} };
    }
    if (!isRecord(value)) {
        fail('AI provider selection must be an object.');
    }
    rejectForbiddenKeys(value, '');
    for (const key of Object.keys(value)) {
        if (key !== 'selectedProvider' && key !== 'providers') {
            fail(`Unknown AI provider selection field "${key}".`);
        }
    }
    const selected = value['selectedProvider'] ?? DEFAULT_AI_PROVIDER;
    if (
        typeof selected !== 'string' ||
        !SELECTABLE_AI_PROVIDERS.includes(selected as AiProviderKind)
    ) {
        fail(
            `Unknown AI provider "${typeof selected === 'string' ? selected : typeof selected}"; selection fails closed.`,
        );
    }
    const providersRaw = value['providers'] ?? {};
    if (!isRecord(providersRaw)) {
        fail('AI providers config must be an object.');
    }
    const providers: Partial<Record<AiProviderKind, Record<string, unknown>>> = {};
    for (const [kind, config] of Object.entries(providersRaw)) {
        if (!SELECTABLE_AI_PROVIDERS.includes(kind as AiProviderKind)) {
            fail(`Unknown AI provider "${kind}"; selection fails closed.`);
        }
        if (!isRecord(config)) {
            fail(`AI provider "${kind}" config must be an object.`);
        }
        const allowed = ALLOWED_FIELDS[kind as AiProviderKind];
        const clean: Record<string, unknown> = {};
        for (const [key, fieldValue] of Object.entries(config)) {
            if (!allowed.includes(key)) {
                fail(`Unknown AI provider "${kind}" field "${key}"; selection fails closed.`);
            }
            // Whitelisted fields are all scalars; nested objects,
            // arrays and functions (test seams) never validate.
            validateFieldValue(kind as AiProviderKind, key, fieldValue);
            clean[key] = fieldValue;
        }
        providers[kind as AiProviderKind] = clean;
    }
    return { selectedProvider: selected as AiProviderKind, providers };
}

/**
 * Parse a selection arriving from a backup restore/import. A backup
 * file is not owner approval: paid activation is forced off for
 * every hosted provider, whatever the file claims, and must be
 * re-approved explicitly in the live configuration before any call.
 */
export function parseAiProviderSelectionForRestore(value: unknown): AiProviderSelection {
    const parsed = parseAiProviderSelection(value);
    const providers: Partial<Record<AiProviderKind, Record<string, unknown>>> = {};
    for (const [kind, config] of Object.entries(parsed.providers)) {
        providers[kind as AiProviderKind] =
            HOSTED.has(kind as AiProviderKind) &&
            ALLOWED_FIELDS[kind as AiProviderKind].includes('ownerApprovedActivation')
                ? { ...config, ownerApprovedActivation: false }
                : { ...config };
    }
    return { selectedProvider: parsed.selectedProvider, providers };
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
        const rawLimit = config['monthlySpendLimitUsd'];
        const limit =
            typeof rawLimit === 'number' && Number.isFinite(rawLimit) && rawLimit > 0
                ? rawLimit
                : null;
        const defaultKeyEnvVar = AI_PROVIDER_KEY_ENV_VARS[kind] ?? null;
        const keyEnvVar =
            typeof config['keyEnvVar'] === 'string' ? config['keyEnvVar'] : defaultKeyEnvVar;
        const keyEnvVarValid = defaultKeyEnvVar !== null && keyEnvVar === defaultKeyEnvVar;
        const ready = hosted && approved && limit !== null && keyEnvVarValid;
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
