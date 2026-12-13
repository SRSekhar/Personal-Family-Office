/**
 * Ledger pending-review queue — dashboard-side contract.
 *
 * This is the dashboard mirror of `LedgerPendingReviewItem` in
 * `@pfo/models`. The dashboard cannot import the TypeScript packages,
 * so the strict validation lives here in plain JavaScript, with the
 * same rules: unknown fields are rejected at the item, candidate and
 * history levels; the candidate is a canonical export record
 * (integer paise, canonical timestamps, trade quantity/price/cash
 * consistency exactly as the import gate parses it, plus the cash
 * sign and cash-account link rules the transaction constructor
 * enforces when an item is created — a candidate that fails any of
 * them cannot be stored). Mission 9 S7: Transfer, Deposit and
 * Withdrawal are first-class candidate types with their shape rules
 * (Transfer carries a destination account, a positive quantity, no
 * unit price and exactly zero cash; Deposit/Withdrawal are cash-only
 * with an empty instrumentId), and a candidate may carry provenance
 * naming how it entered the ledger. Older candidates without
 * `destinationAccountId`/`provenance` validate unchanged and no
 * fields are added to them. The audit history must start with `created`
 * matching `createdAt`/`createdBy`, follow the lifecycle exactly, and
 * end in the item's status. History entries are never removed,
 * reordered or edited, and an applied item carries its applied
 * transaction id and time.
 *
 * The dashboard is a review surface for the queue; applying items
 * (committing approved candidates to the ledger through the import
 * gate) happens on the server in
 * `scripts/dashboard/ledger-persistence.mjs`.
 */

const ITEM_KEYS = [
    'itemId',
    'sourceRowIndex',
    'sourceName',
    'templateId',
    'importBatchId',
    'candidate',
    'createdAt',
    'createdBy',
    'status',
    'appliedTransactionId',
    'appliedAt',
    'history',
];
const CANDIDATE_KEYS = [
    'id',
    'accountId',
    'instrumentId',
    'type',
    'date',
    'recordedAt',
    'cashAccountId',
    'cashAccountLinkedAt',
    'quantity',
    'unitPricePaise',
    'cashAmountPaise',
    'currency',
    'externalReference',
    'notes',
    'destinationAccountId',
    'provenance',
];
const HISTORY_KEYS = ['at', 'by', 'action', 'note'];
const STATUSES = ['pending', 'approved', 'rejected', 'applied', 'withdrawn'];
const AUDIT_ACTIONS = ['created', 'approved', 'rejected', 'applied', 'withdrawn'];
const TRANSACTION_TYPES = [
    'Purchase',
    'Sale',
    'Dividend',
    'Interest',
    'Fee',
    'Tax',
    'Transfer',
    'Deposit',
    'Withdrawal',
];
const PROVENANCE_SOURCES = [
    'manual',
    'import-session',
    'reconciliation-proposal',
    'provider-sync',
    'pending-review',
];
// Sources that name an originating record, so the record's id is
// required; manual/provider-sync may name the operator/provider.
const PROVENANCE_SOURCES_REQUIRING_ID = ['import-session', 'reconciliation-proposal', 'pending-review'];
const CURRENCIES = new Set([
    'INR',
    'USD',
    'EUR',
    'GBP',
    'AED',
    'SGD',
    'JPY',
    'AUD',
    'CAD',
    'CHF',
]);
// Allowed next audit action from a given status, mirroring the model.
const ALLOWED_TRANSITIONS = {
    pending: ['created', 'approved', 'rejected', 'withdrawn'],
    approved: ['applied', 'withdrawn'],
    applied: [],
    rejected: [],
    withdrawn: [],
};

function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function requireNonEmptyString(value, label) {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new Error(`${label} must be a non-empty string.`);
    }
    return value;
}

function optionalNonEmptyString(value, label) {
    return value === undefined ? undefined : requireNonEmptyString(value, label);
}

function requireCanonicalTimestampString(value, label) {
    if (typeof value !== 'string') {
        throw new Error(`${label} must be a canonical ISO-8601 UTC timestamp.`);
    }
    const date = new Date(value);
    if (!Number.isFinite(date.getTime()) || date.toISOString() !== value) {
        throw new Error(`${label} must be a canonical ISO-8601 UTC timestamp.`);
    }
    return value;
}

function optionalCanonicalTimestampString(value, label) {
    return value === undefined ? undefined : requireCanonicalTimestampString(value, label);
}

function rejectUnknownKeys(value, allowed, label) {
    const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
    if (unknown.length > 0) {
        throw new Error(`${label} has unknown field(s): ${unknown.sort().join(', ')}.`);
    }
}

function actionToStatus(action) {
    if (action === 'approved') return 'approved';
    if (action === 'rejected') return 'rejected';
    if (action === 'applied') return 'applied';
    if (action === 'withdrawn') return 'withdrawn';
    return 'pending';
}

/**
 * Validate optional candidate provenance fail-closed and return a
 * normalized copy (trimmed sourceId, absent when not supplied).
 * Absent provenance is a legacy candidate and stays absent.
 */
function validateProvenance(value) {
    if (value === undefined) {
        return undefined;
    }
    if (!isRecord(value)) {
        throw new Error('Ledger pending-review candidate provenance must be an object.');
    }
    rejectUnknownKeys(value, ['source', 'sourceId'], 'Ledger pending-review candidate provenance');
    if (!PROVENANCE_SOURCES.includes(value.source)) {
        throw new Error(
            `Ledger pending-review candidate provenance source must be one of: ${PROVENANCE_SOURCES.join(', ')}.`,
        );
    }
    const sourceId = optionalNonEmptyString(
        value.sourceId,
        'Ledger pending-review candidate provenance sourceId',
    );
    if (sourceId === undefined && PROVENANCE_SOURCES_REQUIRING_ID.includes(value.source)) {
        throw new Error(
            `Ledger pending-review candidate provenance source "${value.source}" requires a sourceId naming the originating record.`,
        );
    }
    return {
        source: value.source,
        ...(sourceId === undefined ? {} : { sourceId: sourceId.trim() }),
    };
}

/**
 * Validate a pending-review candidate exactly as the import gate
 * parses a canonical export record and as the transaction
 * constructor enforces it at item creation: integer paise, canonical
 * timestamps, trade quantity/price/cash consistency, cash signs by
 * type, and the cash-account link rules.
 */
function validateCandidateRecord(value) {
    if (!isRecord(value)) {
        throw new Error('Ledger pending-review candidate must be an object.');
    }
    rejectUnknownKeys(value, CANDIDATE_KEYS, 'Ledger pending-review candidate');
    const id = requireNonEmptyString(value.id, 'Ledger pending-review candidate id');
    const accountId = requireNonEmptyString(
        value.accountId,
        'Ledger pending-review candidate accountId',
    );
    if (!TRANSACTION_TYPES.includes(value.type)) {
        throw new Error(
            `Ledger pending-review candidate type must be one of: ${TRANSACTION_TYPES.join(', ')}.`,
        );
    }
    const isTransfer = value.type === 'Transfer';
    const isDepositOrWithdrawal = value.type === 'Deposit' || value.type === 'Withdrawal';
    // Deposit/Withdrawal are cash-only: the serialized instrumentId is
    // exactly the empty string, never an instrument and never absent.
    const instrumentId = isDepositOrWithdrawal
        ? (() => {
              if (value.instrumentId !== '') {
                  throw new Error(
                      'Ledger pending-review candidate deposit and withdrawal transactions are cash-only and must have an empty instrumentId.',
                  );
              }
              return '';
          })()
        : requireNonEmptyString(
              value.instrumentId,
              'Ledger pending-review candidate instrumentId',
          );
    // Destination account: required for Transfer (and different from
    // the source account), forbidden for every other type.
    const destinationAccountId = isTransfer
        ? (() => {
              const destination = requireNonEmptyString(
                  value.destinationAccountId,
                  'Ledger pending-review candidate destinationAccountId',
              );
              if (destination.trim() === accountId.trim()) {
                  throw new Error(
                      'Ledger pending-review candidate transfer destinationAccountId must differ from accountId.',
                  );
              }
              return destination;
          })()
        : (() => {
              if (value.destinationAccountId !== undefined) {
                  throw new Error(
                      'Ledger pending-review candidate only transfer transactions may specify destinationAccountId.',
                  );
              }
              return undefined;
          })();
    const date = requireCanonicalTimestampString(value.date, 'Ledger pending-review candidate date');
    const recordedAt = requireCanonicalTimestampString(
        value.recordedAt,
        'Ledger pending-review candidate recordedAt',
    );
    const cashAccountId = optionalNonEmptyString(
        value.cashAccountId,
        'Ledger pending-review candidate cashAccountId',
    );
    const cashAccountLinkedAt = optionalCanonicalTimestampString(
        value.cashAccountLinkedAt,
        'Ledger pending-review candidate cashAccountLinkedAt',
    );
    const quantity =
        value.quantity === undefined
            ? undefined
            : (() => {
                  if (typeof value.quantity !== 'number' || !Number.isFinite(value.quantity)) {
                      throw new Error(
                          'Ledger pending-review candidate quantity must be a finite number when provided.',
                      );
                  }
                  return value.quantity;
              })();
    const unitPricePaise =
        value.unitPricePaise === undefined
            ? undefined
            : (() => {
                  if (
                      typeof value.unitPricePaise !== 'number' ||
                      !Number.isInteger(value.unitPricePaise)
                  ) {
                      throw new Error(
                          'Ledger pending-review candidate unitPricePaise must be an integer number of paise when provided.',
                      );
                  }
                  return value.unitPricePaise;
              })();
    if (typeof value.cashAmountPaise !== 'number' || !Number.isInteger(value.cashAmountPaise)) {
        throw new Error(
            'Ledger pending-review candidate cashAmountPaise must be an integer number of paise.',
        );
    }
    if (isTransfer) {
        if (value.cashAmountPaise !== 0) {
            throw new Error(
                'Ledger pending-review candidate transfer cashAmountPaise must be exactly zero: holdings move, no cash changes hands.',
            );
        }
    } else if (value.cashAmountPaise === 0) {
        throw new Error('Ledger pending-review candidate cashAmountPaise must be non-zero.');
    }
    if (!CURRENCIES.has(value.currency)) {
        throw new Error('Ledger pending-review candidate currency must be a supported currency.');
    }
    const externalReference = optionalNonEmptyString(
        value.externalReference,
        'Ledger pending-review candidate externalReference',
    );
    const notes = optionalNonEmptyString(value.notes, 'Ledger pending-review candidate notes');
    const provenance = validateProvenance(value.provenance);
    const isTrade = value.type === 'Purchase' || value.type === 'Sale';
    if (isTrade) {
        if (quantity === undefined || quantity <= 0) {
            throw new Error(
                'Ledger pending-review candidate purchase and sale transactions require a positive quantity.',
            );
        }
        if (unitPricePaise === undefined || unitPricePaise <= 0) {
            throw new Error(
                'Ledger pending-review candidate purchase and sale transactions require a positive unitPricePaise.',
            );
        }
        const expected = quantity * unitPricePaise;
        if (Math.abs(expected - Math.round(expected)) > 1e-6) {
            throw new Error(
                'Ledger pending-review candidate quantity multiplied by unitPricePaise is not a whole number of paise.',
            );
        }
        if (Math.round(expected) !== Math.abs(value.cashAmountPaise)) {
            throw new Error(
                'Ledger pending-review candidate cashAmountPaise must equal quantity multiplied by unitPricePaise exactly in paise.',
            );
        }
    } else if (isTransfer) {
        if (quantity === undefined || quantity <= 0) {
            throw new Error(
                'Ledger pending-review candidate transfer transactions require a positive quantity.',
            );
        }
        if (unitPricePaise !== undefined) {
            throw new Error(
                'Ledger pending-review candidate transfer transactions cannot specify unitPricePaise: lots move at their existing unit costs.',
            );
        }
    } else if (quantity !== undefined || unitPricePaise !== undefined) {
        throw new Error(
            'Ledger pending-review candidate non-trade transactions cannot specify quantity or unitPricePaise.',
        );
    }
    if (value.type === 'Purchase' && value.cashAmountPaise >= 0) {
        throw new Error('Ledger pending-review candidate purchase cash amount must be negative.');
    }
    if (value.type === 'Sale' && value.cashAmountPaise <= 0) {
        throw new Error('Ledger pending-review candidate sale cash amount must be positive.');
    }
    if ((value.type === 'Fee' || value.type === 'Tax') && value.cashAmountPaise >= 0) {
        throw new Error(
            'Ledger pending-review candidate fee and tax cash amounts must be negative.',
        );
    }
    if ((value.type === 'Dividend' || value.type === 'Interest') && value.cashAmountPaise <= 0) {
        throw new Error(
            'Ledger pending-review candidate dividend and interest cash amounts must be positive.',
        );
    }
    if (value.type === 'Deposit' && value.cashAmountPaise <= 0) {
        throw new Error('Ledger pending-review candidate deposit cash amount must be positive.');
    }
    if (value.type === 'Withdrawal' && value.cashAmountPaise >= 0) {
        throw new Error('Ledger pending-review candidate withdrawal cash amount must be negative.');
    }
    if (value.cashAccountLinkedAt !== undefined && value.cashAccountId === undefined) {
        throw new Error(
            'Ledger pending-review candidate cashAccountLinkedAt requires a cashAccountId.',
        );
    }
    if (
        value.cashAccountLinkedAt !== undefined &&
        new Date(value.cashAccountLinkedAt).getTime() < new Date(value.recordedAt).getTime()
    ) {
        throw new Error(
            'Ledger pending-review candidate cashAccountLinkedAt must not precede recordedAt.',
        );
    }
    return {
        id,
        accountId,
        instrumentId,
        type: value.type,
        date,
        recordedAt,
        ...(cashAccountId === undefined ? {} : { cashAccountId }),
        ...(cashAccountLinkedAt === undefined ? {} : { cashAccountLinkedAt }),
        ...(quantity === undefined ? {} : { quantity }),
        ...(unitPricePaise === undefined ? {} : { unitPricePaise }),
        cashAmountPaise: value.cashAmountPaise,
        currency: value.currency,
        ...(externalReference === undefined ? {} : { externalReference }),
        ...(notes === undefined ? {} : { notes }),
        ...(destinationAccountId === undefined ? {} : { destinationAccountId }),
        ...(provenance === undefined ? {} : { provenance }),
    };
}

function validateHistory(history, createdAt, createdBy, status, appliedAt) {
    if (!Array.isArray(history) || history.length === 0) {
        throw new Error('Ledger pending-review history must be a non-empty array.');
    }
    const normalized = history.map((entry) => {
        if (!isRecord(entry)) {
            throw new Error('Ledger pending-review history entry must be an object.');
        }
        rejectUnknownKeys(entry, HISTORY_KEYS, 'Ledger pending-review history entry');
        const at = requireCanonicalTimestampString(entry.at, 'Ledger pending-review history at');
        const by = requireNonEmptyString(entry.by, 'Ledger pending-review history by');
        if (!AUDIT_ACTIONS.includes(entry.action)) {
            throw new Error(
                `Ledger pending-review history action must be one of: ${AUDIT_ACTIONS.join(', ')}.`,
            );
        }
        const note = optionalNonEmptyString(entry.note, 'Ledger pending-review history note');
        return {
            at,
            by,
            action: entry.action,
            ...(note === undefined ? {} : { note }),
        };
    });
    if (normalized[0].action !== 'created') {
        throw new Error('Ledger pending-review history must start with a created entry.');
    }
    if (normalized[0].at !== createdAt) {
        throw new Error('Ledger pending-review created entry must match createdAt.');
    }
    if (normalized[0].by !== createdBy) {
        throw new Error('Ledger pending-review created entry must match createdBy.');
    }
    let createdCount = 0;
    let previousTime = null;
    for (let index = 0; index < normalized.length; index += 1) {
        const entry = normalized[index];
        if (entry.action === 'created') {
            createdCount += 1;
        }
        const time = new Date(entry.at).getTime();
        if (previousTime !== null && time < previousTime) {
            throw new Error('Ledger pending-review history timestamps must not decrease.');
        }
        previousTime = time;
        const from = index === 0 ? 'pending' : actionToStatus(normalized[index - 1].action);
        if (!ALLOWED_TRANSITIONS[from].includes(entry.action)) {
            throw new Error(
                `Ledger pending-review history entry ${String(index)} cannot move from ${from} to ${entry.action}.`,
            );
        }
    }
    if (createdCount !== 1) {
        throw new Error('Ledger pending-review history must contain exactly one created entry.');
    }
    const finalStatus = actionToStatus(normalized[normalized.length - 1].action);
    if (finalStatus !== status) {
        throw new Error('Ledger pending-review status must match its history.');
    }
    if (status === 'applied') {
        const appliedEntry = normalized.find((entry) => entry.action === 'applied');
        if (appliedEntry === undefined || appliedEntry.at !== appliedAt) {
            throw new Error('Ledger pending-review appliedAt must match its applied history entry.');
        }
    }
    return normalized;
}

function validateItem(item) {
    if (!isRecord(item)) {
        throw new Error('Ledger pending-review item must be an object.');
    }
    rejectUnknownKeys(item, ITEM_KEYS, 'Ledger pending-review item');
    const itemId = requireNonEmptyString(item.itemId, 'Ledger pending-review itemId');
    const sourceRowIndex =
        item.sourceRowIndex === undefined
            ? undefined
            : (() => {
                  if (
                      typeof item.sourceRowIndex !== 'number' ||
                      !Number.isSafeInteger(item.sourceRowIndex) ||
                      item.sourceRowIndex < 0
                  ) {
                      throw new Error(
                          'Ledger pending-review sourceRowIndex must be a non-negative integer.',
                      );
                  }
                  return item.sourceRowIndex;
              })();
    const sourceName = requireNonEmptyString(item.sourceName, 'Ledger pending-review sourceName');
    const templateId = optionalNonEmptyString(item.templateId, 'Ledger pending-review templateId');
    const importBatchId = optionalNonEmptyString(
        item.importBatchId,
        'Ledger pending-review importBatchId',
    );
    const candidate = validateCandidateRecord(item.candidate);
    const createdAt = requireCanonicalTimestampString(
        item.createdAt,
        'Ledger pending-review createdAt',
    );
    const createdBy = requireNonEmptyString(item.createdBy, 'Ledger pending-review createdBy');
    if (!STATUSES.includes(item.status)) {
        throw new Error(`Ledger pending-review status must be one of: ${STATUSES.join(', ')}.`);
    }
    const appliedTransactionId =
        item.status === 'applied'
            ? requireNonEmptyString(
                  item.appliedTransactionId,
                  'Ledger pending-review appliedTransactionId',
              )
            : (() => {
                  if (item.appliedTransactionId !== undefined) {
                      throw new Error(
                          'Ledger pending-review appliedTransactionId must be absent unless the item is applied.',
                      );
                  }
                  return undefined;
              })();
    const appliedAt =
        item.status === 'applied'
            ? requireCanonicalTimestampString(item.appliedAt, 'Ledger pending-review appliedAt')
            : (() => {
                  if (item.appliedAt !== undefined) {
                      throw new Error(
                          'Ledger pending-review appliedAt must be absent unless the item is applied.',
                      );
                  }
                  return undefined;
              })();
    const history = validateHistory(item.history, createdAt, createdBy, item.status, appliedAt);
    return {
        itemId,
        candidate,
        sourceName,
        ...(sourceRowIndex === undefined ? {} : { sourceRowIndex }),
        ...(templateId === undefined ? {} : { templateId }),
        ...(importBatchId === undefined ? {} : { importBatchId }),
        status: item.status,
        createdAt,
        createdBy,
        ...(appliedTransactionId === undefined ? {} : { appliedTransactionId }),
        ...(appliedAt === undefined ? {} : { appliedAt }),
        history,
    };
}

/** Validate and normalize the serialized ledger-pending-review queue used by full-workspace backups. */
export function validateLedgerPendingReviewQueue(input) {
    if (!input || typeof input !== 'object') {
        throw new Error('Ledger pending-review collections are required.');
    }
    if (!Array.isArray(input.ledgerPendingReviewQueue)) {
        throw new Error('Ledger pending-review queue must be an array.');
    }
    const items = input.ledgerPendingReviewQueue.map((item) => validateItem(item));
    const seenIds = new Set();
    for (const item of items) {
        if (seenIds.has(item.itemId)) {
            throw new Error('Ledger pending-review item IDs must be unique.');
        }
        seenIds.add(item.itemId);
    }
    return { ledgerPendingReviewQueue: items };
}
