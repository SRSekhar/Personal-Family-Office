import {
    Currency,
    investmentTransactionFingerprint,
    investmentTransactionNormalizedFingerprint,
    type InvestmentTransaction,
} from '@pfo/models';

/**
 * Statement-vs-ledger comparison: which statement transactions are
 * missing from the ledger, which ledger transactions have no statement
 * counterpart, and where the two disagree on amount.
 *
 * This is the transaction-level companion to the holdings/cash
 * reconciliation report (`InvestmentLedgerReconciliationReport`).
 * That report compares ledger-derived positions against expected
 * holdings and cash; this comparison answers the question an operator
 * asks first when a statement arrives — "is every row of this
 * statement already in my ledger, for the same amount?" — without
 * needing expected holdings at all.
 *
 * Matching, in priority order, for each statement transaction:
 * 1. External reference (account + reference): the strongest link.
 *    Same reference with a different cash amount in integer paise is
 *    an `amount-mismatch`, with the difference in paise stated; the
 *    same amount is `matched`.
 * 2. Exact business fingerprint (account, instrument, type, date,
 *    amount, quantity, unit price, reference): `matched` even when
 *    the statement row carries a different ledger id.
 * 3. Normalized fingerprint (reference differing only by case or
 *    surrounding whitespace): `suspected-match` — reported, never
 *    auto-matched, because the operator must decide whether it is
 *    the same event.
 * 4. Otherwise `missing-from-ledger`: the statement row has no
 *    ledger counterpart. This is the finding a correction proposal
 *    is built from (`LedgerCorrectionProposal` in `@pfo/models`).
 *
 * Ledger transactions inside the comparison window with no statement
 * row at all are `extra-in-ledger`: they may be legitimate (a manual
 * entry, a transaction the statement period excludes) or an error —
 * the report states them, it does not judge them. Ledger
 * transactions outside the window are out of scope and are not
 * reported. All money is integer paise; a statement or ledger amount
 * that is not a whole number of paise is refused, not rounded.
 *
 * Nothing here mutates a ledger, deletes data, or corrects a record.
 */

export type StatementLedgerComparisonStatus = 'matched' | 'differences-found';

export type StatementLedgerComparisonRowKind =
    'matched' | 'missing-from-ledger' | 'extra-in-ledger' | 'amount-mismatch' | 'suspected-match';

export interface StatementLedgerComparisonRow {
    readonly kind: StatementLedgerComparisonRowKind;
    readonly statementTransactionId?: string;
    readonly ledgerTransactionId?: string;
    readonly accountId: string;
    readonly instrumentId: string;
    readonly currency: Currency;
    /** Statement cash amount in integer paise, when a statement row is involved. */
    readonly statementPaise?: number;
    /** Ledger cash amount in integer paise, when a ledger transaction is involved. */
    readonly ledgerPaise?: number;
    /** `statementPaise - ledgerPaise`; present exactly for amount mismatches. */
    readonly differencePaise?: number;
    readonly reason: string;
}

export interface StatementLedgerComparisonInput {
    /** Mapped statement transactions (already ledger-shaped candidates). */
    readonly statementTransactions: readonly InvestmentTransaction[];
    readonly ledgerTransactions: readonly InvestmentTransaction[];
    /** Inclusive comparison window on transaction date. */
    readonly windowStart: Date;
    readonly windowEnd: Date;
    /** Explicit report timestamp so creation remains reproducible. */
    readonly generatedAt: Date;
    /** Provenance: where the statement and ledger came from. */
    readonly sourceName: string;
}

export interface StatementLedgerComparisonData {
    readonly schemaVersion: 1;
    readonly sourceName: string;
    readonly windowStart: string;
    readonly windowEnd: string;
    readonly generatedAt: string;
    readonly status: StatementLedgerComparisonStatus;
    readonly statementCount: number;
    readonly ledgerInScopeCount: number;
    readonly ledgerOutOfScopeCount: number;
    readonly matchedCount: number;
    readonly missingCount: number;
    readonly extraCount: number;
    readonly amountMismatchCount: number;
    readonly suspectedCount: number;
    readonly findingCount: number;
    readonly rows: readonly StatementLedgerComparisonRow[];
}

export const STATEMENT_LEDGER_COMPARISON_ROW_KINDS: readonly StatementLedgerComparisonRowKind[] = [
    'matched',
    'missing-from-ledger',
    'extra-in-ledger',
    'amount-mismatch',
    'suspected-match',
];

export function compareStatementToLedger(
    input: StatementLedgerComparisonInput,
): StatementLedgerComparisonData {
    const sourceName = requireNonEmptyString(input.sourceName, 'Statement comparison sourceName');
    const windowStart = requireValidDate(input.windowStart, 'Statement comparison windowStart');
    const windowEnd = requireValidDate(input.windowEnd, 'Statement comparison windowEnd');
    const generatedAt = requireValidDate(input.generatedAt, 'Statement comparison generatedAt');
    if (windowStart.getTime() > windowEnd.getTime()) {
        throw new RangeError('Statement comparison windowStart must not be after windowEnd.');
    }
    const statementTransactions = input.statementTransactions;
    const ledgerTransactions = input.ledgerTransactions;
    assertUniqueIds(
        statementTransactions.map((transaction) => transaction.id.toString()),
        'statement transaction',
    );
    assertUniqueIds(
        ledgerTransactions.map((transaction) => transaction.id.toString()),
        'ledger transaction',
    );

    const ledgerInScope: InvestmentTransaction[] = [];
    let ledgerOutOfScopeCount = 0;
    for (const transaction of ledgerTransactions) {
        requireValidDate(
            transaction.date,
            `Ledger transaction "${transaction.id.toString()}" date`,
        );
        if (
            transaction.date.getTime() >= windowStart.getTime() &&
            transaction.date.getTime() <= windowEnd.getTime()
        ) {
            ledgerInScope.push(transaction);
        } else {
            ledgerOutOfScopeCount += 1;
        }
    }
    for (const transaction of statementTransactions) {
        requireValidDate(
            transaction.date,
            `Statement transaction "${transaction.id.toString()}" date`,
        );
        if (
            transaction.date.getTime() < windowStart.getTime() ||
            transaction.date.getTime() > windowEnd.getTime()
        ) {
            throw new RangeError(
                `Statement transaction "${transaction.id.toString()}" date is outside the comparison window; narrow the statement or widen the window instead of comparing a partial period.`,
            );
        }
    }

    // One-to-one matching: every ledger transaction can satisfy at most
    // one statement row. Queues (not single entries) keep duplicate
    // ledger transactions visible as extra-in-ledger, and a duplicated
    // statement row cannot re-match an already-consumed ledger entry.
    const ledgerByReference = new Map<string, InvestmentTransaction[]>();
    const ledgerByFingerprint = new Map<string, InvestmentTransaction[]>();
    const ledgerByNormalizedFingerprint = new Map<string, InvestmentTransaction[]>();
    const enqueue = (
        map: Map<string, InvestmentTransaction[]>,
        key: string,
        transaction: InvestmentTransaction,
    ): void => {
        const queue = map.get(key);
        if (queue === undefined) {
            map.set(key, [transaction]);
        } else {
            queue.push(transaction);
        }
    };
    for (const transaction of ledgerInScope) {
        if (transaction.externalReference !== undefined) {
            enqueue(
                ledgerByReference,
                externalReferenceKey(transaction.accountId, transaction.externalReference),
                transaction,
            );
        }
        enqueue(ledgerByFingerprint, investmentTransactionFingerprint(transaction), transaction);
        enqueue(
            ledgerByNormalizedFingerprint,
            investmentTransactionNormalizedFingerprint(transaction),
            transaction,
        );
    }

    const matchedLedgerIds = new Set<string>();
    const takeUnconsumed = (
        map: Map<string, InvestmentTransaction[]>,
        key: string,
    ): InvestmentTransaction | undefined =>
        map.get(key)?.find((transaction) => !matchedLedgerIds.has(transaction.id.toString()));
    const rows: StatementLedgerComparisonRow[] = [];
    for (const statement of statementTransactions) {
        const statementPaise = toPaise(statement, 'Statement');
        const base = {
            statementTransactionId: statement.id.toString(),
            accountId: statement.accountId,
            instrumentId: statement.instrumentId,
            currency: statement.currency,
            statementPaise,
        };
        let referenceMismatchReason: string | undefined;
        if (statement.externalReference !== undefined) {
            const existing = takeUnconsumed(
                ledgerByReference,
                externalReferenceKey(statement.accountId, statement.externalReference),
            );
            if (existing !== undefined) {
                if (
                    existing.currency !== statement.currency ||
                    existing.instrumentId !== statement.instrumentId ||
                    existing.type !== statement.type
                ) {
                    // A shared reference is not proof of the same event
                    // when currency, instrument or type disagree; amounts
                    // in different currencies are never compared as paise.
                    referenceMismatchReason =
                        `Statement row shares external reference "${statement.externalReference}" with ledger transaction "${existing.id.toString()}" ` +
                        `but they disagree on currency, instrument or type (${statement.currency}/${statement.instrumentId}/${statement.type} vs ` +
                        `${existing.currency}/${existing.instrumentId}/${existing.type}); it is not auto-matched and needs human review.`;
                } else {
                    const ledgerPaise = toPaise(existing, 'Ledger');
                    matchedLedgerIds.add(existing.id.toString());
                    if (ledgerPaise === statementPaise) {
                        rows.push({
                            ...base,
                            kind: 'matched',
                            ledgerTransactionId: existing.id.toString(),
                            ledgerPaise,
                            reason: `Statement row matches ledger transaction "${existing.id.toString()}" by external reference "${statement.externalReference}" for the same amount.`,
                        });
                    } else {
                        rows.push({
                            ...base,
                            kind: 'amount-mismatch',
                            ledgerTransactionId: existing.id.toString(),
                            ledgerPaise,
                            differencePaise: statementPaise - ledgerPaise,
                            reason: `Statement row and ledger transaction "${existing.id.toString()}" share external reference "${statement.externalReference}" but differ by ${String(statementPaise - ledgerPaise)} paise.`,
                        });
                    }
                    continue;
                }
            }
        }
        const byFingerprint = takeUnconsumed(
            ledgerByFingerprint,
            investmentTransactionFingerprint(statement),
        );
        if (byFingerprint !== undefined) {
            const ledgerPaise = toPaise(byFingerprint, 'Ledger');
            matchedLedgerIds.add(byFingerprint.id.toString());
            rows.push({
                ...base,
                kind: 'matched',
                ledgerTransactionId: byFingerprint.id.toString(),
                ledgerPaise,
                reason: `Statement row matches ledger transaction "${byFingerprint.id.toString()}" on identical account, instrument, type, date, amount, quantity, unit price and external reference.`,
            });
            continue;
        }
        const byNormalized = takeUnconsumed(
            ledgerByNormalizedFingerprint,
            investmentTransactionNormalizedFingerprint(statement),
        );
        if (byNormalized !== undefined) {
            const ledgerPaise = toPaise(byNormalized, 'Ledger');
            matchedLedgerIds.add(byNormalized.id.toString());
            rows.push({
                ...base,
                kind: 'suspected-match',
                ledgerTransactionId: byNormalized.id.toString(),
                ledgerPaise,
                reason: `Statement row looks like ledger transaction "${byNormalized.id.toString()}" but the external reference differs only by case or surrounding whitespace; confirm by hand before treating it as the same event.`,
            });
            continue;
        }
        rows.push({
            ...base,
            kind: 'missing-from-ledger',
            reason:
                referenceMismatchReason ??
                `Statement row has no matching ledger transaction by external reference or business fields; it is missing from the ledger.`,
        });
    }

    for (const transaction of ledgerInScope) {
        if (matchedLedgerIds.has(transaction.id.toString())) {
            continue;
        }
        rows.push({
            kind: 'extra-in-ledger',
            ledgerTransactionId: transaction.id.toString(),
            accountId: transaction.accountId,
            instrumentId: transaction.instrumentId,
            currency: transaction.currency,
            ledgerPaise: toPaise(transaction, 'Ledger'),
            reason: `Ledger transaction "${transaction.id.toString()}" has no statement row in the comparison window.`,
        });
    }

    const matchedCount = rows.filter((row) => row.kind === 'matched').length;
    const missingCount = rows.filter((row) => row.kind === 'missing-from-ledger').length;
    const extraCount = rows.filter((row) => row.kind === 'extra-in-ledger').length;
    const amountMismatchCount = rows.filter((row) => row.kind === 'amount-mismatch').length;
    const suspectedCount = rows.filter((row) => row.kind === 'suspected-match').length;
    const findingCount = missingCount + extraCount + amountMismatchCount + suspectedCount;
    return {
        schemaVersion: 1,
        sourceName,
        windowStart: windowStart.toISOString(),
        windowEnd: windowEnd.toISOString(),
        generatedAt: generatedAt.toISOString(),
        status: findingCount === 0 ? 'matched' : 'differences-found',
        statementCount: statementTransactions.length,
        ledgerInScopeCount: ledgerInScope.length,
        ledgerOutOfScopeCount,
        matchedCount,
        missingCount,
        extraCount,
        amountMismatchCount,
        suspectedCount,
        findingCount,
        rows,
    };
}

export function validateStatementLedgerComparison(value: unknown): void {
    if (!isRecord(value)) {
        throw new RangeError('Statement ledger comparison must be an object.');
    }
    const unknownKeys = Object.keys(value).filter(
        (key) =>
            ![
                'schemaVersion',
                'sourceName',
                'windowStart',
                'windowEnd',
                'generatedAt',
                'status',
                'statementCount',
                'ledgerInScopeCount',
                'ledgerOutOfScopeCount',
                'matchedCount',
                'missingCount',
                'extraCount',
                'amountMismatchCount',
                'suspectedCount',
                'findingCount',
                'rows',
            ].includes(key),
    );
    if (unknownKeys.length > 0) {
        throw new RangeError(
            `Statement ledger comparison has unknown field(s): ${unknownKeys.sort().join(', ')}.`,
        );
    }
    if (value['schemaVersion'] !== 1) {
        throw new RangeError('Statement ledger comparison schemaVersion must be 1.');
    }
    requireNonEmptyString(value['sourceName'], 'Statement comparison sourceName');
    requireCanonicalTimestampString(value['windowStart'], 'Statement comparison windowStart');
    requireCanonicalTimestampString(value['windowEnd'], 'Statement comparison windowEnd');
    requireCanonicalTimestampString(value['generatedAt'], 'Statement comparison generatedAt');
    if (
        new Date(value['windowStart'] as string).getTime() >
        new Date(value['windowEnd'] as string).getTime()
    ) {
        throw new RangeError('Statement comparison windowStart must not be after windowEnd.');
    }
    if (value['status'] !== 'matched' && value['status'] !== 'differences-found') {
        throw new RangeError('Statement comparison status must be matched or differences-found.');
    }
    const counts: ReadonlyArray<readonly [string, unknown]> = [
        ['statementCount', value['statementCount']],
        ['ledgerInScopeCount', value['ledgerInScopeCount']],
        ['ledgerOutOfScopeCount', value['ledgerOutOfScopeCount']],
        ['matchedCount', value['matchedCount']],
        ['missingCount', value['missingCount']],
        ['extraCount', value['extraCount']],
        ['amountMismatchCount', value['amountMismatchCount']],
        ['suspectedCount', value['suspectedCount']],
        ['findingCount', value['findingCount']],
    ];
    for (const [key, count] of counts) {
        if (!isNonNegativeInteger(count)) {
            throw new RangeError(`Statement comparison ${key} must be a non-negative integer.`);
        }
    }
    const rows = value['rows'];
    if (!Array.isArray(rows)) {
        throw new RangeError('Statement comparison rows must be an array.');
    }
    let matched = 0;
    let missing = 0;
    let extra = 0;
    let amountMismatch = 0;
    let suspected = 0;
    // One-to-one: each statement row and each ledger transaction appears
    // in at most one row, so a duplicated statement row can never be
    // hidden by re-matching the same ledger transaction.
    const statementIds = new Set<string>();
    const ledgerIds = new Set<string>();
    for (const [index, rawRow] of (rows as readonly unknown[]).entries()) {
        if (!isRecord(rawRow)) {
            throw new RangeError(`Statement comparison row ${String(index)} must be an object.`);
        }
        const rowUnknown = Object.keys(rawRow).filter(
            (key) =>
                ![
                    'kind',
                    'statementTransactionId',
                    'ledgerTransactionId',
                    'accountId',
                    'instrumentId',
                    'currency',
                    'statementPaise',
                    'ledgerPaise',
                    'differencePaise',
                    'reason',
                ].includes(key),
        );
        if (rowUnknown.length > 0) {
            throw new RangeError(
                `Statement comparison row ${String(index)} has unknown field(s): ${rowUnknown.sort().join(', ')}.`,
            );
        }
        const kind = rawRow['kind'];
        if (
            typeof kind !== 'string' ||
            !(STATEMENT_LEDGER_COMPARISON_ROW_KINDS as readonly string[]).includes(kind)
        ) {
            throw new RangeError(
                `Statement comparison row ${String(index)} has an unsupported kind.`,
            );
        }
        requireNonEmptyString(
            rawRow['accountId'],
            `Statement comparison row ${String(index)} accountId`,
        );
        requireNonEmptyString(
            rawRow['instrumentId'],
            `Statement comparison row ${String(index)} instrumentId`,
        );
        requireNonEmptyString(rawRow['reason'], `Statement comparison row ${String(index)} reason`);
        const statementId = rawRow['statementTransactionId'];
        const ledgerId = rawRow['ledgerTransactionId'];
        if (
            statementId !== undefined &&
            (typeof statementId !== 'string' || statementId.trim() === '')
        ) {
            throw new RangeError(
                `Statement comparison row ${String(index)} statementTransactionId must be non-empty when present.`,
            );
        }
        if (ledgerId !== undefined && (typeof ledgerId !== 'string' || ledgerId.trim() === '')) {
            throw new RangeError(
                `Statement comparison row ${String(index)} ledgerTransactionId must be non-empty when present.`,
            );
        }
        if (typeof rawRow['currency'] !== 'string' || !isCurrencyText(rawRow['currency'])) {
            throw new RangeError(
                `Statement comparison row ${String(index)} currency must be a supported currency; amounts are never shown without their currency.`,
            );
        }
        for (const key of ['statementPaise', 'ledgerPaise', 'differencePaise'] as const) {
            const amount = rawRow[key];
            if (amount !== undefined && !Number.isSafeInteger(amount)) {
                throw new RangeError(
                    `Statement comparison row ${String(index)} ${key} must be an integer number of paise when present.`,
                );
            }
        }
        if (kind === 'matched') {
            if (statementId === undefined || ledgerId === undefined) {
                throw new RangeError(
                    `Statement comparison row ${String(index)}: a matched row names both the statement and the ledger transaction.`,
                );
            }
            if (
                rawRow['statementPaise'] === undefined ||
                rawRow['ledgerPaise'] === undefined ||
                rawRow['statementPaise'] !== rawRow['ledgerPaise'] ||
                rawRow['differencePaise'] !== undefined
            ) {
                throw new RangeError(
                    `Statement comparison row ${String(index)}: a matched row carries equal statement and ledger paise amounts and no difference.`,
                );
            }
            matched += 1;
            statementIds.add(statementId);
            ledgerIds.add(ledgerId);
        } else if (kind === 'missing-from-ledger') {
            if (statementId === undefined || ledgerId !== undefined) {
                throw new RangeError(
                    `Statement comparison row ${String(index)}: a missing-from-ledger row names only the statement transaction.`,
                );
            }
            if (
                rawRow['statementPaise'] === undefined ||
                rawRow['ledgerPaise'] !== undefined ||
                rawRow['differencePaise'] !== undefined
            ) {
                throw new RangeError(
                    `Statement comparison row ${String(index)}: a missing-from-ledger row carries only the statement paise amount.`,
                );
            }
            missing += 1;
            statementIds.add(statementId);
        } else if (kind === 'extra-in-ledger') {
            if (statementId !== undefined || ledgerId === undefined) {
                throw new RangeError(
                    `Statement comparison row ${String(index)}: an extra-in-ledger row names only the ledger transaction.`,
                );
            }
            if (
                rawRow['ledgerPaise'] === undefined ||
                rawRow['statementPaise'] !== undefined ||
                rawRow['differencePaise'] !== undefined
            ) {
                throw new RangeError(
                    `Statement comparison row ${String(index)}: an extra-in-ledger row carries only the ledger paise amount.`,
                );
            }
            extra += 1;
            ledgerIds.add(ledgerId);
        } else if (kind === 'amount-mismatch') {
            if (statementId === undefined || ledgerId === undefined) {
                throw new RangeError(
                    `Statement comparison row ${String(index)}: an amount-mismatch row names both transactions.`,
                );
            }
            if (
                rawRow['statementPaise'] === undefined ||
                rawRow['ledgerPaise'] === undefined ||
                rawRow['differencePaise'] === undefined ||
                (rawRow['differencePaise'] as number) !==
                    (rawRow['statementPaise'] as number) - (rawRow['ledgerPaise'] as number) ||
                rawRow['differencePaise'] === 0
            ) {
                throw new RangeError(
                    `Statement comparison row ${String(index)}: an amount-mismatch row carries both paise amounts and their non-zero difference.`,
                );
            }
            amountMismatch += 1;
            statementIds.add(statementId);
            ledgerIds.add(ledgerId);
        } else {
            if (statementId === undefined || ledgerId === undefined) {
                throw new RangeError(
                    `Statement comparison row ${String(index)}: a suspected-match row names both transactions.`,
                );
            }
            if (
                rawRow['statementPaise'] === undefined ||
                rawRow['ledgerPaise'] === undefined ||
                rawRow['statementPaise'] !== rawRow['ledgerPaise'] ||
                rawRow['differencePaise'] !== undefined
            ) {
                throw new RangeError(
                    `Statement comparison row ${String(index)}: a suspected-match row carries equal statement and ledger paise amounts and no difference.`,
                );
            }
            suspected += 1;
            statementIds.add(statementId);
            ledgerIds.add(ledgerId);
        }
    }
    if (statementIds.size !== matched + missing + amountMismatch + suspected) {
        throw new RangeError(
            'Statement comparison lists a statement transaction in more than one row.',
        );
    }
    if (ledgerIds.size !== matched + extra + amountMismatch + suspected) {
        throw new RangeError(
            'Statement comparison lists a ledger transaction in more than one row; matching is one-to-one.',
        );
    }
    const expected: ReadonlyArray<readonly [string, number]> = [
        ['statementCount', statementIds.size],
        ['ledgerInScopeCount', ledgerIds.size],
        ['matchedCount', matched],
        ['missingCount', missing],
        ['extraCount', extra],
        ['amountMismatchCount', amountMismatch],
        ['suspectedCount', suspected],
        ['findingCount', missing + extra + amountMismatch + suspected],
    ];
    for (const [key, count] of expected) {
        if (value[key] !== count) {
            throw new RangeError(`Statement comparison ${key} does not match its rows.`);
        }
    }
    const status = value['status'];
    if ((status === 'matched') !== (missing + extra + amountMismatch + suspected === 0)) {
        throw new RangeError('Statement comparison status does not match its findings.');
    }
}

export function serializeStatementLedgerComparison(data: StatementLedgerComparisonData): string {
    validateStatementLedgerComparison(data);
    return `${JSON.stringify(data, null, 2)}\n`;
}

export function parseStatementLedgerComparison(text: string): StatementLedgerComparisonData {
    let parsed: unknown;
    try {
        parsed = JSON.parse(text) as unknown;
    } catch (error) {
        throw new RangeError(
            `Statement ledger comparison is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
            { cause: error },
        );
    }
    validateStatementLedgerComparison(parsed);
    return parsed as StatementLedgerComparisonData;
}

export function renderStatementLedgerComparisonHtml(data: StatementLedgerComparisonData): string {
    validateStatementLedgerComparison(data);
    const rows = data.rows
        .map(
            (row) =>
                `<tr><td>${escapeHtml(row.kind)}</td><td>${escapeHtml(row.statementTransactionId ?? '—')}</td><td>${escapeHtml(row.ledgerTransactionId ?? '—')}</td><td>${escapeHtml(row.accountId)}</td><td>${escapeHtml(row.instrumentId)}</td><td>${escapeHtml(row.currency)}</td><td>${row.statementPaise === undefined ? '—' : formatPaise(row.statementPaise, row.currency)}</td><td>${row.ledgerPaise === undefined ? '—' : formatPaise(row.ledgerPaise, row.currency)}</td><td>${row.differencePaise === undefined ? '—' : formatPaise(row.differencePaise, row.currency)}</td><td>${escapeHtml(row.reason)}</td></tr>`,
        )
        .join('\n');
    return [
        '<section class="statement-ledger-comparison">',
        '<style>.statement-ledger-comparison{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;line-height:1.5}.statement-ledger-comparison .table-wrap{overflow-x:auto}.statement-ledger-comparison table{width:100%;border-collapse:collapse}.statement-ledger-comparison th,.statement-ledger-comparison td{text-align:left;padding:.6rem;border-bottom:1px solid #dfe5eb;vertical-align:top;overflow-wrap:anywhere}.statement-ledger-comparison footer{color:#526579;font-size:.9rem}@media print{.statement-ledger-comparison .table-wrap{overflow:visible}.statement-ledger-comparison table{font-size:9pt}.statement-ledger-comparison thead{display:table-header-group}.statement-ledger-comparison tr{break-inside:avoid}}</style>',
        `<h2>Statement vs ledger comparison — ${escapeHtml(data.sourceName)}</h2>`,
        `<p>Window <time datetime="${escapeHtml(data.windowStart)}">${escapeHtml(data.windowStart)}</time> to <time datetime="${escapeHtml(data.windowEnd)}">${escapeHtml(data.windowEnd)}</time> (UTC) · generated <time datetime="${escapeHtml(data.generatedAt)}">${escapeHtml(data.generatedAt)}</time> (UTC) · status ${escapeHtml(data.status)}</p>`,
        `<p>${String(data.statementCount)} statement rows · ${String(data.ledgerInScopeCount)} ledger transactions in scope · ${String(data.ledgerOutOfScopeCount)} ledger transactions out of scope · ${String(data.matchedCount)} matched · ${String(data.missingCount)} missing from ledger · ${String(data.extraCount)} extra in ledger · ${String(data.amountMismatchCount)} amount mismatches · ${String(data.suspectedCount)} suspected matches</p>`,
        '<div class="table-wrap"><table><thead><tr><th>Kind</th><th>Statement transaction</th><th>Ledger transaction</th><th>Account</th><th>Instrument</th><th>Currency</th><th>Statement</th><th>Ledger</th><th>Difference</th><th>Reason</th></tr></thead>',
        `<tbody>${rows}</tbody></table></div>`,
        '<footer><strong>Methodology and limitations</strong><p>Matching is one-to-one, in priority order: external reference (same account, instrument, type and currency), exact business fingerprint, then normalized-reference suspected match for human review. Amounts are integer minor units (paise for INR) shown in major units with their currency code; no FX conversion is performed and amounts in different currencies are never compared. This comparison never mutates, deletes or corrects ledger records.</p></footer>',
        '</section>',
    ].join('\n');
}

/**
 * Spreadsheet-safe CSV export of a comparison: every text cell is
 * double-quoted and a formula-like value is prefixed with a single
 * quote, mirroring the ledger CSV exporter.
 */
export function renderStatementLedgerComparisonCsv(data: StatementLedgerComparisonData): string {
    validateStatementLedgerComparison(data);
    const quote = (value: string): string => {
        const safe = /^[ \t]*[=+\-@']/.test(value) ? `'${value}` : value;
        return `"${safe.replace(/"/g, '""')}"`;
    };
    const lines: string[] = [
        [
            'kind',
            'statementTransactionId',
            'ledgerTransactionId',
            'accountId',
            'instrumentId',
            'currency',
            'statementPaise',
            'ledgerPaise',
            'differencePaise',
            'reason',
        ].join(','),
    ];
    for (const row of data.rows) {
        lines.push(
            [
                quote(row.kind),
                quote(row.statementTransactionId ?? ''),
                quote(row.ledgerTransactionId ?? ''),
                quote(row.accountId),
                quote(row.instrumentId),
                quote(row.currency),
                row.statementPaise === undefined ? '' : String(row.statementPaise),
                row.ledgerPaise === undefined ? '' : String(row.ledgerPaise),
                row.differencePaise === undefined ? '' : String(row.differencePaise),
                quote(row.reason),
            ].join(','),
        );
    }
    return `${lines.join('\r\n')}\r\n`;
}

function toPaise(transaction: InvestmentTransaction, label: string): number {
    const paise = transaction.cashAmount.amount * 100;
    const rounded = Math.round(paise);
    if (Math.abs(paise - rounded) > 1e-6) {
        throw new RangeError(
            `${label} transaction "${transaction.id.toString()}" cash amount is not a whole number of paise.`,
        );
    }
    if (!Number.isSafeInteger(rounded)) {
        throw new RangeError(
            `${label} transaction "${transaction.id.toString()}" cash amount is too large to represent in integer paise.`,
        );
    }
    return rounded;
}

function externalReferenceKey(accountId: string, externalReference: string): string {
    return JSON.stringify([accountId, externalReference]);
}

function formatPaise(paise: number, currency: Currency): string {
    const sign = paise < 0 ? '-' : '';
    const absolute = Math.abs(paise);
    return `${currency} ${sign}${String(Math.floor(absolute / 100))}.${String(absolute % 100).padStart(2, '0')}`;
}

function assertUniqueIds(values: readonly string[], label: string): void {
    if (new Set(values).size !== values.length) {
        throw new RangeError(`Statement comparison has a duplicate ${label} id.`);
    }
}

function requireValidDate(value: Date, label: string): Date {
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
        throw new RangeError(`${label} must be a valid Date.`);
    }
    return value;
}

function requireNonEmptyString(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new RangeError(`${label} must be a non-empty string.`);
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

function isCurrencyText(value: string): value is Currency {
    return (Object.values(Currency) as readonly string[]).includes(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonNegativeInteger(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function escapeHtml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
