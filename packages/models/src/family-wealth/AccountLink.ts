/**
 * Family account links (Mission 9, workstream D, Priority 2).
 *
 * A link is an explicit, user-confirmed join between one family-registry
 * account and one investment-ledger account. The portfolio snapshot
 * used to join the two sides by coincidental id equality
 * (`investment-portfolio-snapshot.js`); the two UIs generate ids
 * independently, so a real user could only join today by hand-editing
 * ids. A link replaces that coincidence with a durable, audited record.
 *
 * Rules, enforced by every transition and by validation (see also
 * `docs/mission9/shared-schema-decisions.md`, S3/S4):
 * - Links are never matched by similar names. The user confirms every
 *   link explicitly in the Account linking view; no name-based matching
 *   exists anywhere in this module.
 * - Cardinality is 1 family : N ledger. One family account may link to
 *   many ledger accounts. One ledger account links to at most one
 *   family account: a second `linked` record with the same
 *   `investmentAccountId` is rejected, as is a duplicate
 *   `(familyAccountId, investmentAccountId)` pair. This is the
 *   double-counting guard — one ledger account's positions must never
 *   flow into two family accounts. Joint ownership is expressed on the
 *   family account's `ownershipBasis`, never by double-linking.
 * - Unlink is a tombstone, never a delete. Unlink sets
 *   `status: 'unlinked'` and appends to `history[]`; the audit trail
 *   survives. Re-linking re-activates the same record (same `id`,
 *   same pair) with a new `linked` history entry — a pair has exactly
 *   one record, ever.
 * - Both ids are validated against their collections at link time and
 *   at every validation; unknown ids fail closed. A link whose family
 *   or ledger account no longer exists is dangling: it is never
 *   silently dropped or applied, and the snapshot refuses to build
 *   until the operator resolves it in the Account linking view.
 * - Linked accounts must share a currency (checked at link time by
 *   the caller, which knows both accounts' currencies; this module
 *   validates ids only — currency lives on the accounts, not the
 *   link). A `beneficial`-ownership family account may link; linking
 *   validates the basis value, it does not forbid either.
 * - Links live only in localStorage (`pfo-os.account-links.v1`) and
 *   the workspace backup (schema v16, `accountLinks`). There is no
 *   server endpoint and no extension of the family-wealth record.
 *
 * The collection is a plain JSON array of link records, like the
 * correction-proposal and findings logs: `schemaVersion` is not
 * carried per record (the workspace schema version v16 carries the
 * collection), and the 10 MiB cap follows the other log collections.
 */

export type AccountLinkStatus = 'linked' | 'unlinked';

export type AccountLinkAuditAction = 'linked' | 'unlinked';

export interface AccountLinkAuditEntry {
    /** Canonical ISO-8601 UTC timestamp of the action. */
    readonly at: string;
    /** Person or process that took the action. Free text: there is no operator identity today. */
    readonly by: string;
    readonly action: AccountLinkAuditAction;
    readonly note?: string;
}

export interface AccountLink {
    /** UUID, required, unique across the collection. */
    readonly id: string;
    /** Must reference a known family account. */
    readonly familyAccountId: string;
    /** Must reference a known ledger (investment) account. */
    readonly investmentAccountId: string;
    /** Canonical ISO-8601 UTC timestamp of the most recent link. */
    readonly linkedAt: string;
    /** Free text, required (same convention as pending-review `reviewedBy`). */
    readonly linkedBy: string;
    readonly status: AccountLinkStatus;
    /** Append-only audit history; first entry is always `linked`. */
    readonly history: readonly AccountLinkAuditEntry[];
}

export interface CreateAccountLinkInput {
    readonly id: string;
    readonly familyAccountId: string;
    readonly investmentAccountId: string;
    readonly linkedAt: Date;
    readonly linkedBy: string;
    readonly note?: string;
}

export interface AccountLinkTransitionOptions {
    readonly by: string;
    readonly at: Date;
    readonly note?: string;
}

/** Id sets a link's references are validated against, when available. */
export interface AccountLinkReferences {
    readonly familyAccountIds: ReadonlySet<string>;
    readonly investmentAccountIds: ReadonlySet<string>;
}

export interface DanglingAccountLink {
    readonly link: AccountLink;
    readonly reason: string;
}

export interface ResolvedAccountLinks {
    /** Ledger account id -> family account id, `linked` records only. */
    readonly familyAccountIdByLedgerAccountId: ReadonlyMap<string, string>;
    /** Family account id -> linked ledger account ids, `linked` records only. */
    readonly ledgerAccountIdsByFamilyAccountId: ReadonlyMap<string, readonly string[]>;
    readonly linkedLedgerAccountIds: ReadonlySet<string>;
    readonly linkedFamilyAccountIds: ReadonlySet<string>;
}

const LINK_FIELDS = [
    'id',
    'familyAccountId',
    'investmentAccountId',
    'linkedAt',
    'linkedBy',
    'status',
    'history',
] as const;

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createAccountLink(input: CreateAccountLinkInput): AccountLink {
    const id = requireUuid(input.id, 'Account link id');
    const familyAccountId = requireNonEmptyString(
        input.familyAccountId,
        'Account link familyAccountId',
    );
    const investmentAccountId = requireNonEmptyString(
        input.investmentAccountId,
        'Account link investmentAccountId',
    );
    const linkedBy = requireNonEmptyString(input.linkedBy, 'Account link linkedBy');
    const linkedAt = requireValidDate(input.linkedAt, 'Account link linkedAt');
    const note = input.note?.trim();
    if (input.note !== undefined && note === '') {
        throw new RangeError('Account link note must be non-empty when provided.');
    }
    const at = linkedAt.toISOString();
    return {
        id,
        familyAccountId,
        investmentAccountId,
        linkedAt: at,
        linkedBy,
        status: 'linked',
        history: [
            {
                at,
                by: linkedBy,
                action: 'linked',
                ...(note === undefined ? {} : { note }),
            },
        ],
    };
}

/**
 * Unlink a link. The record is kept as a tombstone: `status` becomes
 * `unlinked` and the action is appended to `history[]`. `linkedAt`
 * and `linkedBy` keep the most recent link, so the audit trail still
 * shows when and by whom the link was last established.
 */
export function unlinkAccountLink(
    link: AccountLink,
    options: AccountLinkTransitionOptions,
): AccountLink {
    validateAccountLink(link);
    if (link.status !== 'linked') {
        throw new RangeError(
            `Account link "${link.id}" cannot be unlinked from status "${link.status}"; only a linked link can be unlinked.`,
        );
    }
    return transition(link, 'unlinked', options);
}

/**
 * Re-link a tombstoned link. The same record (same `id`, same pair)
 * is re-activated: `status` returns to `linked`, `linkedAt` /
 * `linkedBy` advance to this link, and the action is appended to
 * `history[]`. A pair has exactly one record, ever — re-linking
 * never creates a second record for the same pair.
 */
export function relinkAccountLink(
    link: AccountLink,
    options: AccountLinkTransitionOptions,
): AccountLink {
    validateAccountLink(link);
    if (link.status !== 'unlinked') {
        throw new RangeError(
            `Account link "${link.id}" cannot be re-linked from status "${link.status}"; only an unlinked link can be re-linked.`,
        );
    }
    const by = requireNonEmptyString(options.by, 'Account link transition by');
    const at = requireValidDate(options.at, 'Account link transition at');
    const note = options.note?.trim();
    if (options.note !== undefined && note === '') {
        throw new RangeError('Account link transition note must be non-empty when provided.');
    }
    const transitioned = transition(link, 'linked', { by, at, ...(note === undefined ? {} : { note }) });
    return { ...transitioned, linkedAt: at.toISOString(), linkedBy: by };
}

export function validateAccountLink(value: unknown): void {
    if (!isRecord(value)) {
        throw new RangeError('Account link must be an object.');
    }
    const unknownKeys = Object.keys(value).filter(
        (key) => !(LINK_FIELDS as readonly string[]).includes(key),
    );
    if (unknownKeys.length > 0) {
        throw new RangeError(
            `Account link has unknown field(s): ${unknownKeys.sort().join(', ')}.`,
        );
    }
    requireUuid(value['id'], 'Account link id');
    requireNonEmptyString(value['familyAccountId'], 'Account link familyAccountId');
    requireNonEmptyString(value['investmentAccountId'], 'Account link investmentAccountId');
    requireCanonicalTimestampString(value['linkedAt'], 'Account link linkedAt');
    requireNonEmptyString(value['linkedBy'], 'Account link linkedBy');
    if (
        typeof value['status'] !== 'string' ||
        (value['status'] !== 'linked' && value['status'] !== 'unlinked')
    ) {
        throw new RangeError('Account link status is not supported.');
    }
    validateHistory(value['history'], value as unknown as AccountLink);
}

export function validateAccountLinkCollection(
    links: unknown,
    references?: AccountLinkReferences,
): void {
    if (!Array.isArray(links)) {
        throw new RangeError('Account links must be an array.');
    }
    const seenIds = new Set<string>();
    const seenPairs = new Set<string>();
    const linkedLedgerAccountIds = new Set<string>();
    for (const raw of links as readonly unknown[]) {
        validateAccountLink(raw);
        const link = raw as AccountLink;
        if (seenIds.has(link.id)) {
            throw new RangeError(
                `Account link id "${link.id}" appears more than once; a link id is recorded once.`,
            );
        }
        seenIds.add(link.id);
        const pair = `${link.familyAccountId}\u0000${link.investmentAccountId}`;
        if (seenPairs.has(pair)) {
            throw new RangeError(
                `Family account "${link.familyAccountId}" and ledger account "${link.investmentAccountId}" already have a link record; a pair has exactly one record — re-link the existing record instead of creating another.`,
            );
        }
        seenPairs.add(pair);
        if (link.status === 'linked') {
            if (linkedLedgerAccountIds.has(link.investmentAccountId)) {
                throw new RangeError(
                    `Ledger account "${link.investmentAccountId}" is already linked to a family account; one ledger account links to at most one family account.`,
                );
            }
            linkedLedgerAccountIds.add(link.investmentAccountId);
        }
        if (references !== undefined) {
            if (!references.familyAccountIds.has(link.familyAccountId)) {
                throw new RangeError(
                    `Account link "${link.id}" references unknown family account "${link.familyAccountId}".`,
                );
            }
            if (!references.investmentAccountIds.has(link.investmentAccountId)) {
                throw new RangeError(
                    `Account link "${link.id}" references unknown ledger account "${link.investmentAccountId}".`,
                );
            }
        }
    }
}

/**
 * Resolve the `linked` records into lookup maps. Unlinked
 * (tombstoned) records contribute nothing: the ledger account is
 * free to link elsewhere and its positions are excluded from the
 * snapshot until it is linked again.
 */
export function resolveAccountLinks(links: readonly AccountLink[]): ResolvedAccountLinks {
    validateAccountLinkCollection(links);
    const familyAccountIdByLedgerAccountId = new Map<string, string>();
    const ledgerAccountIdsByFamilyAccountId = new Map<string, string[]>();
    for (const link of links) {
        if (link.status !== 'linked') {
            continue;
        }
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

/**
 * Links whose family or ledger account no longer exists. These are
 * never silently dropped or applied: callers surface them (the
 * Account linking view lists them for resolution; the snapshot
 * refuses to build until they are resolved).
 */
export function findDanglingAccountLinks(
    links: readonly AccountLink[],
    references: AccountLinkReferences,
): DanglingAccountLink[] {
    validateAccountLinkCollection(links);
    const dangling: DanglingAccountLink[] = [];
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

export function serializeAccountLinkCollection(links: readonly AccountLink[]): string {
    validateAccountLinkCollection(links);
    return `${JSON.stringify(links, null, 2)}\n`;
}

export function parseAccountLinkCollection(text: string): AccountLink[] {
    if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > 10 * 1024 * 1024) {
        throw new RangeError('Account links exceed the 10 MiB size limit.');
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(text) as unknown;
    } catch (error) {
        throw new RangeError(
            `Account links are not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
            { cause: error },
        );
    }
    validateAccountLinkCollection(parsed);
    return parsed as AccountLink[];
}

function transition(
    link: AccountLink,
    status: AccountLinkStatus,
    options: AccountLinkTransitionOptions,
): AccountLink {
    const by = requireNonEmptyString(options.by, 'Account link transition by');
    const at = requireValidDate(options.at, 'Account link transition at');
    const last = link.history[link.history.length - 1];
    if (last !== undefined && new Date(last.at).getTime() > at.getTime()) {
        throw new RangeError(
            'Account link transition timestamp cannot precede the last history entry.',
        );
    }
    const note = options.note?.trim();
    if (options.note !== undefined && note === '') {
        throw new RangeError('Account link transition note must be non-empty when provided.');
    }
    return {
        ...link,
        status,
        history: [
            ...link.history,
            {
                at: at.toISOString(),
                by,
                action: status,
                ...(note === undefined ? {} : { note }),
            },
        ],
    };
}

function validateHistory(value: unknown, link: AccountLink): void {
    if (!Array.isArray(value) || value.length === 0) {
        throw new RangeError('Account link history must be a non-empty array.');
    }
    const first = value[0] as AccountLinkAuditEntry;
    // `linkedAt`/`linkedBy` name the LATEST linked entry (a re-link
    // moves them), so the first entry is only required to be a
    // linked entry; the latest-entry match is checked below.
    // Requiring the first entry to match made every re-linked link
    // fail its own validation (Mission 9 sequence 5 regression).
    if (first.action !== 'linked') {
        throw new RangeError('Account link history must start with a linked entry.');
    }
    let status: AccountLinkStatus = 'linked';
    let previousAt = Number.NEGATIVE_INFINITY;
    let latestLinkedAt = link.linkedAt;
    let latestLinkedBy = link.linkedBy;
    for (const raw of value as readonly unknown[]) {
        if (!isRecord(raw)) {
            throw new RangeError('Account link history entries must be objects.');
        }
        // The action is checked on the untrusted record before the
        // typed view is used: `entry.action` is typed as the union,
        // so a check on it would be vacuous to the compiler while
        // the runtime value may be anything.
        const action = raw['action'];
        if (action !== 'linked' && action !== 'unlinked') {
            throw new RangeError('Account link history action is not supported.');
        }
        const entry = raw as unknown as AccountLinkAuditEntry;
        const unknownKeys = Object.keys(raw).filter(
            (key) => !['at', 'by', 'action', 'note'].includes(key),
        );
        if (unknownKeys.length > 0) {
            throw new RangeError(
                `Account link history has unknown field(s): ${unknownKeys.sort().join(', ')}.`,
            );
        }
        requireCanonicalTimestampString(entry.at, 'Account link history at');
        requireNonEmptyString(entry.by, 'Account link history by');
        if (
            entry.note !== undefined &&
            (typeof entry.note !== 'string' || entry.note.trim().length === 0)
        ) {
            throw new RangeError('Account link history note must be non-empty when provided.');
        }
        const at = new Date(entry.at).getTime();
        if (at < previousAt) {
            throw new RangeError('Account link history timestamps must not go backwards.');
        }
        previousAt = at;
        if (entry.action === 'linked') {
            if (status !== 'unlinked' && entry !== first) {
                throw new RangeError(
                    'Account link history has a linked entry while the link is already linked; only a re-link after an unlink may link again.',
                );
            }
            status = 'linked';
            latestLinkedAt = entry.at;
            latestLinkedBy = entry.by;
        } else {
            if (status !== 'linked') {
                throw new RangeError(
                    'Account link history has an unlinked entry while the link is already unlinked.',
                );
            }
            status = 'unlinked';
        }
    }
    if (status !== link.status) {
        throw new RangeError('Account link status does not match its history.');
    }
    if (latestLinkedAt !== link.linkedAt || latestLinkedBy !== link.linkedBy) {
        throw new RangeError(
            'Account link linkedAt and linkedBy must match the latest linked history entry.',
        );
    }
}

function requireUuid(value: unknown, label: string): string {
    if (typeof value !== 'string' || !UUID_PATTERN.test(value)) {
        throw new RangeError(`${label} must be a UUID.`);
    }
    return value;
}

function requireNonEmptyString(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new RangeError(`${label} must be a non-empty string.`);
    }
    return value;
}

function requireValidDate(value: unknown, label: string): Date {
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
        throw new RangeError(`${label} must be a valid Date.`);
    }
    return value;
}

function requireCanonicalTimestampString(value: unknown, label: string): void {
    if (typeof value !== 'string') {
        throw new RangeError(`${label} must be a canonical ISO-8601 UTC timestamp.`);
    }
    const date = new Date(value);
    if (!Number.isFinite(date.getTime()) || date.toISOString() !== value) {
        throw new RangeError(`${label} must be a canonical ISO-8601 UTC timestamp.`);
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
