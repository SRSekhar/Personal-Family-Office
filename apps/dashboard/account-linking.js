/**
 * Family account links — dashboard mirror (Mission 9, workstream D).
 *
 * Plain-JS mirror of `packages/models/src/family-wealth/AccountLink.ts`
 * for the browser, following the `family-registry.js` /
 * `investment-ledger.js` style. The TypeScript model is canonical;
 * keep the validation rules in this file in lock-step with it.
 *
 * A link is an explicit, user-confirmed join between one family
 * account and one ledger (investment) account. Links are NEVER matched
 * by similar names — the user confirms every link in the Account
 * linking view. Cardinality is 1 family : N ledger; one ledger
 * account links to at most one family account (the double-counting
 * guard). Unlink is a tombstone, never a delete. Links live in
 * localStorage (`pfo-os.account-links.v1`), the workspace backup
 * (schema v16, `accountLinks`) and — since Mission 9 sequence 5 —
 * the canonical server record (`GET/PUT /api/v1/account-links`), so
 * they survive a browser-origin change. The mirror and the server
 * record are reconciled with `mergeAccountLinkCollections`, never
 * by silently overwriting one with the other.
 */
export const ACCOUNT_LINKS_STORAGE_KEY = 'pfo-os.account-links.v1';
export const ACCOUNT_LINKS_MAX_BYTES = 10 * 1024 * 1024;

const LINK_FIELDS = [
    'id',
    'familyAccountId',
    'investmentAccountId',
    'linkedAt',
    'linkedBy',
    'status',
    'history',
];

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createAccountLink(input) {
    if (!isRecord(input)) {
        throw new Error('Account link must be an object.');
    }
    const id = requireUuid(input.id, 'Account link id');
    const familyAccountId = requireText(input.familyAccountId, 'Account link familyAccountId');
    const investmentAccountId = requireText(input.investmentAccountId, 'Account link investmentAccountId');
    const linkedBy = requireText(input.linkedBy, 'Account link linkedBy');
    const linkedAt = requireDate(input.linkedAt, 'Account link linkedAt');
    const note = input.note === undefined ? undefined : requireText(input.note, 'Account link note');
    return {
        id,
        familyAccountId,
        investmentAccountId,
        linkedAt,
        linkedBy,
        status: 'linked',
        history: [{ at: linkedAt, by: linkedBy, action: 'linked', ...(note === undefined ? {} : { note }) }],
    };
}

export function unlinkAccountLink(link, { by, at, note } = {}) {
    validateAccountLink(link);
    if (link.status !== 'linked') {
        throw new Error(
            `Account link "${link.id}" cannot be unlinked from status "${link.status}"; only a linked link can be unlinked.`,
        );
    }
    return transition(link, 'unlinked', { by, at, note });
}

export function relinkAccountLink(link, { by, at, note } = {}) {
    validateAccountLink(link);
    if (link.status !== 'unlinked') {
        throw new Error(
            `Account link "${link.id}" cannot be re-linked from status "${link.status}"; only an unlinked link can be re-linked.`,
        );
    }
    const linkedBy = requireText(by, 'Account link transition by');
    const linkedAt = requireDate(at, 'Account link transition at');
    const transitioned = transition(link, 'linked', { by, at, note });
    return { ...transitioned, linkedAt, linkedBy };
}

export function validateAccountLink(value) {
    if (!isRecord(value)) {
        throw new Error('Account link must be an object.');
    }
    const unknownKeys = Object.keys(value).filter((key) => !LINK_FIELDS.includes(key));
    if (unknownKeys.length > 0) {
        throw new Error(`Account link has unknown field(s): ${unknownKeys.sort().join(', ')}.`);
    }
    requireUuid(value.id, 'Account link id');
    requireText(value.familyAccountId, 'Account link familyAccountId');
    requireText(value.investmentAccountId, 'Account link investmentAccountId');
    requireDate(value.linkedAt, 'Account link linkedAt');
    requireText(value.linkedBy, 'Account link linkedBy');
    if (value.status !== 'linked' && value.status !== 'unlinked') {
        throw new Error('Account link status is not supported.');
    }
    validateHistory(value.history, value);
}

export function validateAccountLinkCollection(links, references) {
    if (!Array.isArray(links)) {
        throw new Error('Account links must be an array.');
    }
    const seenIds = new Set();
    const seenPairs = new Set();
    const linkedLedgerAccountIds = new Set();
    for (const link of links) {
        validateAccountLink(link);
        if (seenIds.has(link.id)) {
            throw new Error(`Account link id "${link.id}" appears more than once; a link id is recorded once.`);
        }
        seenIds.add(link.id);
        const pair = `${link.familyAccountId}\0${link.investmentAccountId}`;
        if (seenPairs.has(pair)) {
            throw new Error(
                `Family account "${link.familyAccountId}" and ledger account "${link.investmentAccountId}" already have a link record; a pair has exactly one record — re-link the existing record instead of creating another.`,
            );
        }
        seenPairs.add(pair);
        if (link.status === 'linked') {
            if (linkedLedgerAccountIds.has(link.investmentAccountId)) {
                throw new Error(
                    `Ledger account "${link.investmentAccountId}" is already linked to a family account; one ledger account links to at most one family account.`,
                );
            }
            linkedLedgerAccountIds.add(link.investmentAccountId);
        }
        if (references !== undefined) {
            if (!references.familyAccountIds.has(link.familyAccountId)) {
                throw new Error(
                    `Account link "${link.id}" references unknown family account "${link.familyAccountId}".`,
                );
            }
            if (!references.investmentAccountIds.has(link.investmentAccountId)) {
                throw new Error(
                    `Account link "${link.id}" references unknown ledger account "${link.investmentAccountId}".`,
                );
            }
        }
    }
}

export function resolveAccountLinks(links) {
    validateAccountLinkCollection(links);
    const familyAccountIdByLedgerAccountId = new Map();
    const ledgerAccountIdsByFamilyAccountId = new Map();
    for (const link of links) {
        if (link.status !== 'linked') continue;
        familyAccountIdByLedgerAccountId.set(link.investmentAccountId, link.familyAccountId);
        const existing = ledgerAccountIdsByFamilyAccountId.get(link.familyAccountId);
        if (existing === undefined) {
            ledgerAccountIdsByFamilyAccountId.set(link.familyAccountId, [link.investmentAccountId]);
        } else {
            existing.push(link.investmentAccountId);
        }
    }
    return {
        familyAccountIdByLedgerAccountId,
        ledgerAccountIdsByFamilyAccountId,
        linkedLedgerAccountIds: new Set(familyAccountIdByLedgerAccountId.keys()),
        linkedFamilyAccountIds: new Set(ledgerAccountIdsByFamilyAccountId.keys()),
    };
}

export function findDanglingAccountLinks(links, references) {
    validateAccountLinkCollection(links);
    const dangling = [];
    for (const link of links) {
        if (!references.familyAccountIds.has(link.familyAccountId)) {
            dangling.push({
                link,
                reason: `references unknown family account "${link.familyAccountId}"`,
            });
        } else if (!references.investmentAccountIds.has(link.investmentAccountId)) {
            dangling.push({
                link,
                reason: `references unknown ledger account "${link.investmentAccountId}"`,
            });
        }
    }
    return dangling;
}

export function serializeAccountLinkCollection(links) {
    validateAccountLinkCollection(links);
    return `${JSON.stringify(links, null, 2)}\n`;
}

export function parseAccountLinkCollection(text) {
    if (typeof text !== 'string') {
        throw new Error('Account links must be a string.');
    }
    if (new TextEncoder().encode(text).length > ACCOUNT_LINKS_MAX_BYTES) {
        throw new Error('Account links exceed the 10 MiB size limit.');
    }
    let parsed;
    try {
        parsed = JSON.parse(text);
    } catch (error) {
        throw new Error(`Account links are not valid JSON: ${error.message}`, { cause: error });
    }
    validateAccountLinkCollection(parsed);
    return parsed;
}

function historyIsPrefix(prefix, history) {
    return prefix.length <= history.length
        && prefix.every((entry, index) => JSON.stringify(entry) === JSON.stringify(history[index]));
}

/**
 * Merge two link collections (browser mirror and server record)
 * without losing a tombstone or a transition. Link history is
 * append-only, so for a link present on both sides the longer
 * history wins when the shorter is its exact prefix; divergent
 * histories for the same id are a conflict and refuse the merge
 * rather than picking a winner. Links present on only one side are
 * kept. The merged collection is fully validated, so a pair recorded
 * under two different ids on the two sides also refuses.
 */
export function mergeAccountLinkCollections(left, right) {
    validateAccountLinkCollection(left);
    validateAccountLinkCollection(right);
    const byId = new Map(left.map((link) => [link.id, link]));
    for (const link of right) {
        const existing = byId.get(link.id);
        if (existing === undefined) {
            byId.set(link.id, link);
            continue;
        }
        if (existing.familyAccountId !== link.familyAccountId
            || existing.investmentAccountId !== link.investmentAccountId) {
            throw new Error(
                `Account link "${link.id}" records different account pairs in the browser and on the server; the collections were not merged. Resolve the conflict from a backup.`,
            );
        }
        if (historyIsPrefix(existing.history, link.history)) {
            byId.set(link.id, link);
        } else if (!historyIsPrefix(link.history, existing.history)) {
            throw new Error(
                `Account link "${link.id}" has divergent histories in the browser and on the server; the collections were not merged. Resolve the conflict from a backup.`,
            );
        }
    }
    const merged = [...byId.values()];
    validateAccountLinkCollection(merged);
    return merged;
}

function transition(link, status, { by, at, note } = {}) {
    const transitionBy = requireText(by, 'Account link transition by');
    const transitionAt = requireDate(at, 'Account link transition at');
    const last = link.history[link.history.length - 1];
    if (last !== undefined && new Date(last.at).getTime() > new Date(transitionAt).getTime()) {
        throw new Error('Account link transition timestamp cannot precede the last history entry.');
    }
    const transitionNote = note === undefined ? undefined : requireText(note, 'Account link transition note');
    return {
        ...link,
        status,
        history: [
            ...link.history,
            {
                at: transitionAt,
                by: transitionBy,
                action: status,
                ...(transitionNote === undefined ? {} : { note: transitionNote }),
            },
        ],
    };
}

function validateHistory(value, link) {
    if (!Array.isArray(value) || value.length === 0) {
        throw new Error('Account link history must be a non-empty array.');
    }
    const first = value[0];
    // `linkedAt`/`linkedBy` name the LATEST linked entry (a re-link
    // moves them), so the first entry is only required to be a
    // linked entry; the latest-entry match is checked below.
    // Requiring the first entry to match made every re-linked link
    // fail its own validation (Mission 9 sequence 5 regression).
    if (first.action !== 'linked') {
        throw new Error('Account link history must start with a linked entry.');
    }
    let status = 'linked';
    let previousAt = Number.NEGATIVE_INFINITY;
    let latestLinkedAt = link.linkedAt;
    let latestLinkedBy = link.linkedBy;
    for (const raw of value) {
        if (!isRecord(raw)) {
            throw new Error('Account link history entries must be objects.');
        }
        const unknownKeys = Object.keys(raw).filter((key) => !['at', 'by', 'action', 'note'].includes(key));
        if (unknownKeys.length > 0) {
            throw new Error(`Account link history has unknown field(s): ${unknownKeys.sort().join(', ')}.`);
        }
        requireDate(raw.at, 'Account link history at');
        requireText(raw.by, 'Account link history by');
        if (raw.action !== 'linked' && raw.action !== 'unlinked') {
            throw new Error('Account link history action is not supported.');
        }
        if (raw.note !== undefined) {
            requireText(raw.note, 'Account link history note');
        }
        const at = new Date(raw.at).getTime();
        if (at < previousAt) {
            throw new Error('Account link history timestamps must not go backwards.');
        }
        previousAt = at;
        if (raw.action === 'linked') {
            if (status !== 'unlinked' && raw !== first) {
                throw new Error(
                    'Account link history has a linked entry while the link is already linked; only a re-link after an unlink may link again.',
                );
            }
            status = 'linked';
            latestLinkedAt = raw.at;
            latestLinkedBy = raw.by;
        } else {
            if (status !== 'linked') {
                throw new Error('Account link history has an unlinked entry while the link is already unlinked.');
            }
            status = 'unlinked';
        }
    }
    if (status !== link.status) {
        throw new Error('Account link status does not match its history.');
    }
    if (latestLinkedAt !== link.linkedAt || latestLinkedBy !== link.linkedBy) {
        throw new Error('Account link linkedAt and linkedBy must match the latest linked history entry.');
    }
}

function requireUuid(value, label) {
    if (typeof value !== 'string' || !UUID_PATTERN.test(value)) {
        throw new Error(`${label} must be a UUID.`);
    }
    return value;
}

function requireText(value, label) {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new Error(`${label} must be a non-empty string.`);
    }
    return value;
}

function requireDate(value, label) {
    if (typeof value !== 'string') {
        throw new Error(`${label} must be a canonical ISO-8601 UTC timestamp.`);
    }
    const date = new Date(value);
    if (!Number.isFinite(date.getTime()) || date.toISOString() !== value) {
        throw new Error(`${label} must be a canonical ISO-8601 UTC timestamp.`);
    }
    return value;
}

function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
