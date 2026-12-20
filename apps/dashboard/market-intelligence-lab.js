/**
 * Market Intelligence Lab — dashboard mirror (synthetic only).
 * Deterministic analysis of labelled synthetic fixture documents;
 * no network, no scraping, no paid provider, no orders. Persisted
 * runs/ideas are advisory only and strict-parsed on read: unknown
 * fields, credential/execution fields, duplicate ids and any
 * non-synthetic provenance are refused, never silently dropped.
 */
export const MARKET_INTELLIGENCE_LAB_NAMESPACE = 'pfo-os.market-intelligence-lab.v1';
export const MARKET_INTELLIGENCE_LAB_VERSION = 1;

const REGISTRY = [
    { ticker: 'SYNALPHA', company: 'Synthetic Alpha Ltd' },
    { ticker: 'SYNBETA', company: 'Synthetic Beta Ltd' },
];
const POSITIVE = ['growth', 'profit', 'strong', 'upgrade', 'expansion'];
const NEGATIVE = ['loss', 'decline', 'weak', 'downgrade', 'risk'];
const WARNING_PATTERNS = [
    ['guaranteed-return', /guaranteed|risk[- ]free|assured returns?/i],
    ['urgency', /act now|limited time|last chance|hurry/i],
    ['manipulation', /pump|multibagger tip|secret tip|insider/i],
];
const FORBIDDEN = /(api[-_]?key|secret|token|password|credential|authorization|order|broker|execute)/i;

function fail(m) { throw new RangeError(m); }
function isRecord(v) { return typeof v === 'object' && v !== null && !Array.isArray(v); }
function text(v, label) {
    if (typeof v !== 'string' || v.trim() === '') fail(`${label} must be a non-empty string.`);
    return v.trim();
}
function textList(v, label) {
    if (!Array.isArray(v) || v.length === 0) fail(`${label} must be a non-empty list.`);
    return v.map((item) => text(item, label));
}
function rejectUnknown(record, allowed, label) {
    for (const key of Object.keys(record)) {
        if (FORBIDDEN.test(key)) fail(`${label} field "${key}" is refused: Lab records are synthetic and advisory only.`);
        if (!allowed.includes(key)) fail(`${label} has unknown field "${key}"; refused rather than ignored.`);
    }
}

export function syntheticLabDocuments() {
    return [
        {
            id: 'syn-doc-1', sourceKind: 'synthetic-fixture', synthetic: true,
            title: 'Synthetic Alpha quarterly note',
            body: 'SYNALPHA reported profit growth and strong expansion. Management cited demand risk.',
        },
        {
            id: 'syn-doc-2', sourceKind: 'synthetic-fixture', synthetic: true,
            title: 'Synthetic social post (unverified)',
            body: 'SYNBETA guaranteed multibagger tip — act now, last chance!',
        },
    ];
}

export function analyzeSyntheticDocument(document) {
    if (!isRecord(document) || document.synthetic !== true
        || document.sourceKind !== 'synthetic-fixture') {
        fail('Lab dashboard accepts labelled synthetic fixture documents only; live ingestion is permission-gated and not enabled.');
    }
    const body = text(document.body, 'document body');
    const mentions = REGISTRY
        .filter((entry) => new RegExp(`\\b${entry.ticker}\\b`).test(body))
        .map((entry) => ({ ticker: entry.ticker, company: entry.company }));
    const lower = body.toLowerCase();
    const score = POSITIVE.filter((w) => lower.includes(w)).length
        - NEGATIVE.filter((w) => lower.includes(w)).length;
    const warnings = WARNING_PATTERNS.filter(([, re]) => re.test(body)).map(([kind]) => kind);
    return {
        documentId: text(document.id, 'document id'),
        title: text(document.title, 'document title'),
        mentions,
        sentiment: score > 0 ? 'positive' : score < 0 ? 'negative' : 'neutral',
        sentimentBasis: 'deterministic lexicon heuristic — not a forecast',
        warnings,
        evidenceStatus: 'synthetic-fixture — unverified, never evidence for a real decision',
    };
}

export function runSyntheticLabAnalysis({ id, createdAt }) {
    return parseLabRun({
        id: text(id, 'run id'),
        createdAt: text(createdAt, 'run createdAt'),
        syntheticOnly: true,
        advisoryOnly: true,
        results: syntheticLabDocuments().map(analyzeSyntheticDocument),
    });
}

function parseLabRun(value) {
    if (!isRecord(value)) fail('Lab run must be an object.');
    rejectUnknown(value, ['id', 'createdAt', 'syntheticOnly', 'advisoryOnly', 'results'], 'Lab run');
    if (value.syntheticOnly !== true || value.advisoryOnly !== true) {
        fail('Lab run must be syntheticOnly and advisoryOnly.');
    }
    if (new Date(value.createdAt).toISOString() !== value.createdAt) {
        fail('Lab run createdAt must be a canonical ISO-8601 timestamp.');
    }
    if (!Array.isArray(value.results) || value.results.length === 0) fail('Lab run requires results.');
    for (const result of value.results) {
        if (!isRecord(result)) fail('Lab result must be an object.');
        rejectUnknown(result, ['documentId', 'title', 'mentions', 'sentiment', 'sentimentBasis', 'warnings', 'evidenceStatus'], 'Lab result');
        text(result.documentId, 'result documentId');
        text(result.title, 'result title');
        text(result.sentimentBasis, 'result sentimentBasis');
        text(result.evidenceStatus, 'result evidenceStatus');
        if (!['positive', 'negative', 'neutral'].includes(result.sentiment)) fail('Lab result sentiment is invalid.');
        if (!Array.isArray(result.mentions) || !Array.isArray(result.warnings)) fail('Lab result mentions/warnings must be lists.');
        for (const mention of result.mentions) {
            if (!isRecord(mention)) fail('Lab mention must be an object.');
            rejectUnknown(mention, ['ticker', 'company'], 'Lab mention');
            if (!REGISTRY.some((entry) => entry.ticker === mention.ticker && entry.company === mention.company)) {
                fail('Lab mention is not in the synthetic registry.');
            }
        }
        for (const warning of result.warnings) {
            if (!WARNING_PATTERNS.some(([kind]) => kind === warning)) fail(`Lab warning "${String(warning)}" is unknown.`);
        }
    }
    return value;
}

export function createLabIdea(input) {
    if (!isRecord(input)) fail('Lab idea must be an object.');
    rejectUnknown(input, ['id', 'createdAt', 'ticker', 'thesis', 'sources', 'assumptions', 'risks', 'counterarguments'], 'Lab idea');
    const ticker = text(input.ticker, 'idea ticker').toUpperCase();
    if (!REGISTRY.some((entry) => entry.ticker === ticker)) {
        fail(`Ticker "${ticker}" is not in the synthetic registry; real tickers require licensed/consented ingestion, not enabled.`);
    }
    if (new Date(input.createdAt).toISOString() !== input.createdAt) {
        fail('Lab idea createdAt must be a canonical ISO-8601 timestamp.');
    }
    return {
        id: text(input.id, 'idea id'), createdAt: input.createdAt, ticker,
        thesis: text(input.thesis, 'idea thesis'),
        sources: textList(input.sources, 'idea sources'),
        assumptions: textList(input.assumptions, 'idea assumptions'),
        risks: textList(input.risks, 'idea risks'),
        counterarguments: textList(input.counterarguments, 'idea counterarguments'),
        syntheticOnly: true, advisoryOnly: true,
    };
}

function parseLabIdea(value) {
    if (!isRecord(value)) fail('Lab idea must be an object.');
    rejectUnknown(value, ['id', 'createdAt', 'ticker', 'thesis', 'sources', 'assumptions', 'risks', 'counterarguments', 'syntheticOnly', 'advisoryOnly'], 'Lab idea');
    if (value.syntheticOnly !== true || value.advisoryOnly !== true) fail('Lab idea must be syntheticOnly and advisoryOnly.');
    const rest = { ...value };
    delete rest.syntheticOnly;
    delete rest.advisoryOnly;
    return createLabIdea(rest);
}

export function emptyLabRecords() {
    return { version: MARKET_INTELLIGENCE_LAB_VERSION, runs: [], ideas: [] };
}

export function parseLabRecords(value) {
    if (!isRecord(value)) fail('Lab records must be an object.');
    rejectUnknown(value, ['version', 'runs', 'ideas'], 'Lab records');
    if (value.version !== MARKET_INTELLIGENCE_LAB_VERSION) fail('Lab records version is unsupported.');
    if (!Array.isArray(value.runs) || !Array.isArray(value.ideas)) fail('Lab runs/ideas must be lists.');
    const runs = value.runs.map(parseLabRun);
    const ideas = value.ideas.map(parseLabIdea);
    const ids = new Set();
    for (const record of [...runs, ...ideas]) {
        if (ids.has(record.id)) fail(`Lab records contain duplicate id "${record.id}".`);
        ids.add(record.id);
    }
    return { version: MARKET_INTELLIGENCE_LAB_VERSION, runs, ideas };
}

export function serializeLabRecords(records) {
    return JSON.stringify(parseLabRecords(records));
}

export function readLabRecords(storage) {
    const raw = storage.getItem(MARKET_INTELLIGENCE_LAB_NAMESPACE);
    return raw === null ? emptyLabRecords() : parseLabRecords(JSON.parse(raw));
}

function append(storage, key, record) {
    const records = readLabRecords(storage);
    const next = parseLabRecords({ ...records, [key]: [...records[key], record] });
    storage.setItem(MARKET_INTELLIGENCE_LAB_NAMESPACE, JSON.stringify(next));
    return next;
}
export function appendLabRun(storage, run) { return append(storage, 'runs', run); }
export function appendLabIdea(storage, idea) { return append(storage, 'ideas', idea); }
