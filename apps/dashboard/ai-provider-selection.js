/**
 * AI provider switcher (owner ruling 2026-12-19): Gemini, Muse and
 * Claude all exist and are switchable alongside local stub, Ollama
 * and Bedrock. Muse is selected by default. Selection is NOT paid
 * activation: hosted providers stay gated off (owner approval +
 * spend limit + env key) with zero network calls until approved.
 * Mirror of packages/ai provider-selection contract.
 *
 * Audit slice A hardening: strict per-provider field whitelist;
 * unknown fields, nested objects/arrays, credential-shaped keys
 * anywhere in the tree (including `authorization`, `envImpl` and
 * `fetchImpl`) and foreign `keyEnvVar` names are refused. Only each
 * hosted provider's own default key environment variable may be
 * named, so restored state cannot point a provider at another
 * secret in the process environment.
 */
import { noteCollectionBaseline, writeCollectionGuarded } from './storage.js';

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
export const AI_PROVIDER_KEY_ENV_VARS = {
    gemini: 'GEMINI_API_KEY',
    muse: 'MODEL_API_KEY',
    claude: 'ANTHROPIC_API_KEY',
};
const HOSTED = new Set(['gemini', 'muse', 'claude', 'bedrock', 'openai-compatible']);
const ALLOWED_FIELDS = {
    muse: ['model', 'ownerApprovedActivation', 'monthlySpendLimitUsd', 'keyEnvVar'],
    gemini: ['model', 'endpoint', 'keyEnvVar', 'ownerApprovedActivation', 'monthlySpendLimitUsd'],
    claude: ['model', 'endpoint', 'keyEnvVar', 'ownerApprovedActivation', 'monthlySpendLimitUsd'],
    local: [],
    ollama: ['model', 'baseUrl'],
    bedrock: ['endpoint', 'region', 'modelId'],
    'openai-compatible': ['endpoint', 'model', 'apiVersion'],
};
const PINNED_ENDPOINTS = {
    claude: 'https://api.anthropic.com',
    gemini: 'https://generativelanguage.googleapis.com/v1beta',
};
const FORBIDDEN_KEY =
    /(api[-_]?key|apikey|secret|token|password|passwd|credential|authorization|auth|bearer|private[-_]?key|envimpl|fetchimpl|^key$)/i;
const PROTOTYPE_KEY = /^(__proto__|constructor|prototype)$/;

function fail(message) {
    throw new Error(message);
}
function isRecord(v) {
    return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function rejectForbiddenKeys(value, path) {
    if (Array.isArray(value)) {
        value.forEach((child, index) => rejectForbiddenKeys(child, `${path}[${index}]`));
        return;
    }
    if (!isRecord(value)) return;
    for (const [key, child] of Object.entries(value)) {
        const childPath = path === '' ? key : `${path}.${key}`;
        if (PROTOTYPE_KEY.test(key))
            fail(`Forbidden AI provider selection field "${childPath}" is refused.`);
        if (key !== 'keyEnvVar' && FORBIDDEN_KEY.test(key)) {
            fail(
                `Credential field "${childPath}" is refused: keys come only from the provider's own named environment variable.`,
            );
        }
        rejectForbiddenKeys(child, childPath);
    }
}

function validateHttpsUrl(value, label) {
    if (typeof value !== 'string' || value.length === 0)
        fail(`${label} must be a non-empty https URL string.`);
    let url;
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
    )
        fail(`${label} must be an https URL without credentials, query or fragment.`);
}

function validateLoopbackUrl(value, label) {
    if (typeof value !== 'string' || value.length === 0)
        fail(`${label} must be a non-empty loopback URL string.`);
    let url;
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
    )
        fail(`${label} must be a loopback http(s) URL without credentials, query or fragment.`);
}

function validateFieldValue(kind, key, value) {
    const label = `AI provider "${kind}" field "${key}"`;
    switch (key) {
        case 'model':
            if (typeof value !== 'string' || value.trim().length === 0 || value.length > 128
                || /[^A-Za-z0-9._:/-]/.test(value.trim()))
                fail(`${label} must be a bounded model identifier, never a credential.`);
            if (kind === 'muse' && value.toLowerCase().includes('contributor'))
                fail('Muse contributor models are refused: standard content only.');
            return;
        case 'modelId':
        case 'region':
        case 'apiVersion':
            if (typeof value !== 'string' || value.trim().length === 0 || value.length > 128
                || /[^A-Za-z0-9._:/-]/.test(value.trim()))
                fail(`${label} must be a bounded identifier, never a credential.`);
            return;
        case 'ownerApprovedActivation':
            if (typeof value !== 'boolean') fail(`${label} must be a boolean.`);
            return;
        case 'monthlySpendLimitUsd':
            if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0)
                fail(`${label} must be a finite positive number.`);
            return;
        case 'keyEnvVar': {
            const allowed = AI_PROVIDER_KEY_ENV_VARS[kind];
            if (allowed === undefined || value !== allowed)
                fail(
                    `${label} must be exactly "${allowed ?? ''}"; foreign environment variables are refused.`,
                );
            return;
        }
        case 'endpoint': {
            const pinned = PINNED_ENDPOINTS[kind];
            if (pinned !== undefined) {
                if (value !== pinned && value !== `${pinned}/`)
                    fail(
                        `${label} must be exactly "${pinned}" (scheme, host, port and path pinned).`,
                    );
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

export function parseAiProviderSelection(value) {
    if (value === undefined || value === null)
        return { selectedProvider: DEFAULT_AI_PROVIDER, providers: {} };
    if (!isRecord(value)) fail('AI provider selection must be an object.');
    rejectForbiddenKeys(value, '');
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
        const allowed = ALLOWED_FIELDS[kind];
        const clean = {};
        for (const [key, fieldValue] of Object.entries(config)) {
            if (!allowed.includes(key))
                fail(`Unknown AI provider "${kind}" field "${key}"; selection fails closed.`);
            validateFieldValue(kind, key, fieldValue);
            clean[key] = fieldValue;
        }
        providers[kind] = clean;
    }
    return { selectedProvider: selected, providers };
}

/**
 * Parse a selection arriving from a backup restore/import. A backup
 * file is not owner approval: paid activation is forced off for
 * every hosted provider, whatever the file claims.
 */
export function parseAiProviderSelectionForRestore(value) {
    const parsed = parseAiProviderSelection(value);
    const providers = {};
    for (const [kind, config] of Object.entries(parsed.providers)) {
        providers[kind] =
            HOSTED.has(kind) && ALLOWED_FIELDS[kind].includes('ownerApprovedActivation')
                ? { ...config, ownerApprovedActivation: false }
                : { ...config };
    }
    return { selectedProvider: parsed.selectedProvider, providers };
}

export function readAiProviderSelection(storage) {
    const raw = storage.getItem(AI_PROVIDER_SELECTION_KEY);
    noteCollectionBaseline(storage, AI_PROVIDER_SELECTION_KEY, raw);
    return raw === null
        ? parseAiProviderSelection(undefined)
        : parseAiProviderSelection(JSON.parse(raw));
}

export function writeAiProviderSelection(storage, selection) {
    const parsed = parseAiProviderSelection(selection);
    writeCollectionGuarded(storage, AI_PROVIDER_SELECTION_KEY, JSON.stringify(parsed), 'AI provider selection');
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
        const rawLimit = config.monthlySpendLimitUsd;
        const limit =
            typeof rawLimit === 'number' && Number.isFinite(rawLimit) && rawLimit > 0
                ? rawLimit
                : null;
        const defaultKeyEnvVar = AI_PROVIDER_KEY_ENV_VARS[kind] ?? null;
        const keyEnvVar =
            typeof config.keyEnvVar === 'string' ? config.keyEnvVar : defaultKeyEnvVar;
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
                  ? `Owner-approved, spend limit USD ${limit}/month; key from environment only.`
                  : 'Selected/configured only — paid activation NOT approved; zero network calls, no charges.',
        };
    });
}
