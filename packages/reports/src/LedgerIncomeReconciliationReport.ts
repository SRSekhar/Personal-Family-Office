import {
    Currency,
    type InvestmentAccount,
    type InvestmentInstrument,
    type InvestmentTransaction,
    InvestmentTransactionType,
} from '@pfo/models';

/**
 * Ledger income reconciliation: compares dividend and interest
 * income recorded in the immutable investment ledger against
 * expected income supplied by the caller (a broker payout schedule,
 * a statement's income section, or a hand-checked total) over an
 * explicit date window, and reports every difference explicitly.
 * It never auto-corrects anything — there is no corrected ledger,
 * no balancing adjustment and no mutation of any input.
 *
 * What is compared, all in integer paise:
 * - Ledger income: Dividend and Interest transactions whose
 *   `date` falls inside the window and whose `recordedAt` is on or
 *   before the window end. A transaction outside the window is
 *   excluded and counted, never silently included.
 * - Expected income: caller-supplied totals per account, income
 *   type and currency, optionally per instrument. An account may
 *   carry either instrument-level expectations or one account-level
 *   expectation per type and currency, never both — mixing them
 *   would double-count the same income.
 * - A ledger income transaction naming an unknown account or
 *   instrument, or carrying a non-whole-paise amount, is reported
 *   as a finding and excluded from the grouped sums, never guessed
 *   at. A duplicated expected entry, or an expected entry naming an
 *   unknown account/instrument or a currency that does not match
 *   its account, cannot be matched deterministically and is
 *   reported as ambiguous.
 *
 * A report that says `reconciled` means every comparison matched;
 * anything else lists each mismatch, unmatched entry and ambiguity
 * with the evidence (ids, expected vs actual in integer paise)
 * needed to resolve it by hand, as a new ledger event if a
 * correction is warranted.
 */

export type LedgerIncomeReconciliationStatus = 'reconciled' | 'differences-found';

export type LedgerIncomeReconciliationFindingCategory = 'mismatch' | 'unmatched' | 'ambiguous';

export type LedgerIncomeReconciliationFindingKind =
    | 'income-mismatch'
    | 'missing-expected-income'
    | 'unexpected-ledger-income'
    | 'unmatched-transaction'
    | 'non-whole-paise-amount'
    | 'ambiguous-expected';

export type LedgerIncomeType = 'Dividend' | 'Interest';

const LEDGER_INCOME_TYPES: readonly LedgerIncomeType[] = ['Dividend', 'Interest'];

export interface ExpectedLedgerIncome {
    readonly accountId: string;
    /** Omit for a whole-account total of this income type. */
    readonly instrumentId?: string;
    readonly type: LedgerIncomeType;
    readonly currency: Currency;
    /** Expected income for the window, integer paise, never negative. */
    readonly expectedPaise: number;
    /** Payout schedule or statement reference this total came from. */
    readonly sourceReference?: string;
}

export interface LedgerIncomeReconciliationReportInput {
    readonly transactions: readonly InvestmentTransaction[];
    readonly accounts: readonly InvestmentAccount[];
    readonly instruments: readonly InvestmentInstrument[];
    /** Inclusive window start, by transaction date. */
    readonly windowStart: Date;
    /** Inclusive window end, by transaction date. */
    readonly windowEnd: Date;
    /** Explicit report timestamp so creation remains reproducible. */
    readonly generatedAt: Date;
    /** Provenance: where the ledger and expectations came from. */
    readonly sourceName: string;
    readonly expectedIncome: readonly ExpectedLedgerIncome[];
}

export interface LedgerIncomeReconciliationFinding {
    readonly kind: LedgerIncomeReconciliationFindingKind;
    readonly category: LedgerIncomeReconciliationFindingCategory;
    readonly reason: string;
    readonly accountId?: string;
    readonly instrumentId?: string;
    readonly currency?: Currency;
    readonly type?: LedgerIncomeType;
    readonly transactionIds: readonly string[];
    readonly expectedPaise?: number;
    readonly actualPaise?: number;
}

export interface LedgerIncomeReconciliationComparison {
    readonly accountId: string;
    /** Null for a whole-account comparison. */
    readonly instrumentId: string | null;
    readonly type: LedgerIncomeType;
    readonly currency: Currency;
    readonly ledgerPaise: number;
    readonly expectedPaise: number;
    readonly differencePaise: number;
    readonly status: 'matched' | 'mismatch' | 'missing-expected' | 'unexpected-ledger';
    readonly transactionIds: readonly string[];
    readonly sourceReference?: string;
}

export interface LedgerIncomeCurrencyTotal {
    readonly currency: Currency;
    /** Ledger income in integer minor units of this currency only. */
    readonly ledgerPaise: number;
    /** Expected income in integer minor units of this currency only. */
    readonly expectedPaise: number;
}

export interface LedgerIncomeReconciliationReportData {
    readonly schemaVersion: 2;
    readonly sourceName: string;
    readonly windowStart: string;
    readonly windowEnd: string;
    readonly generatedAt: string;
    readonly status: LedgerIncomeReconciliationStatus;
    readonly transactionCount: number;
    readonly incomeTransactionCount: number;
    readonly inScopeIncomeCount: number;
    readonly excludedIncomeCount: number;
    readonly expectedIncomeCount: number;
    readonly mismatchCount: number;
    readonly unmatchedCount: number;
    readonly ambiguousCount: number;
    readonly findingCount: number;
    /**
     * Totals grouped by currency. There is deliberately no combined
     * grand total: summing minor units across currencies without FX
     * conversion would fabricate a figure.
     */
    readonly totalsByCurrency: readonly LedgerIncomeCurrencyTotal[];
    readonly comparisons: readonly LedgerIncomeReconciliationComparison[];
    readonly findings: readonly LedgerIncomeReconciliationFinding[];
}

export const LEDGER_INCOME_RECONCILIATION_FINDING_KINDS: readonly LedgerIncomeReconciliationFindingKind[] =
    [
        'income-mismatch',
        'missing-expected-income',
        'unexpected-ledger-income',
        'unmatched-transaction',
        'non-whole-paise-amount',
        'ambiguous-expected',
    ];

export function createLedgerIncomeReconciliationReport(
    input: LedgerIncomeReconciliationReportInput,
): LedgerIncomeReconciliationReportData {
    const windowStart = requireValidDate(input.windowStart, 'Income reconciliation windowStart');
    const windowEnd = requireValidDate(input.windowEnd, 'Income reconciliation windowEnd');
    if (windowStart.getTime() > windowEnd.getTime()) {
        throw new RangeError('Income reconciliation windowStart cannot be after windowEnd.');
    }
    const generatedAt = requireValidDate(input.generatedAt, 'Income reconciliation generatedAt');
    const sourceName = requireNonEmptyString(input.sourceName, 'Income reconciliation sourceName');
    const { transactions, accounts, instruments } = input;
    assertUniqueIds(
        accounts.map((account) => account.id.toString()),
        'account',
    );
    assertUniqueIds(
        instruments.map((instrument) => instrument.id.toString()),
        'instrument',
    );
    assertUniqueIds(
        transactions.map((transaction) => transaction.id.toString()),
        'transaction',
    );
    const accountById: ReadonlyMap<string, InvestmentAccount> = new Map(
        accounts.map((account) => [account.id.toString(), account] as const),
    );
    const instrumentById: ReadonlyMap<string, InvestmentInstrument> = new Map(
        instruments.map((instrument) => [instrument.id.toString(), instrument] as const),
    );

    const findings: LedgerIncomeReconciliationFinding[] = [];
    const incomeTypes: ReadonlySet<InvestmentTransactionType> = new Set([
        InvestmentTransactionType.Dividend,
        InvestmentTransactionType.Interest,
    ]);

    let incomeTransactionCount = 0;
    let inScopeIncomeCount = 0;
    let excludedIncomeCount = 0;
    const inScope: InvestmentTransaction[] = [];
    for (const transaction of transactions) {
        requireValidDate(transaction.date, `Transaction "${transaction.id.toString()}" date`);
        requireValidDate(
            transaction.recordedAt,
            `Transaction "${transaction.id.toString()}" recordedAt`,
        );
        if (!incomeTypes.has(transaction.type)) {
            continue;
        }
        incomeTransactionCount += 1;
        if (
            transaction.date.getTime() < windowStart.getTime() ||
            transaction.date.getTime() > windowEnd.getTime() ||
            transaction.recordedAt.getTime() > windowEnd.getTime()
        ) {
            excludedIncomeCount += 1;
        } else {
            inScope.push(transaction);
            inScopeIncomeCount += 1;
        }
    }

    // Ambiguous expected entries: duplicates, unknown references,
    // currency mismatches, and mixing instrument-level with
    // account-level expectations for the same account/type/currency.
    const usableExpected = new Map<string, ExpectedLedgerIncome>();
    const accountLevelKeys = new Set<string>();
    const instrumentLevelKeys = new Set<string>();
    for (const entry of validateExpectedIncome(input.expectedIncome)) {
        const key = incomeKey(
            entry.accountId,
            entry.instrumentId ?? null,
            entry.type,
            entry.currency,
        );
        const account = accountById.get(entry.accountId);
        const instrument =
            entry.instrumentId === undefined ? undefined : instrumentById.get(entry.instrumentId);
        if (usableExpected.has(key)) {
            findings.push({
                kind: 'ambiguous-expected',
                category: 'ambiguous',
                reason: `Expected ${entry.type.toLowerCase()} income for account "${entry.accountId}"${entry.instrumentId === undefined ? '' : ` and instrument "${entry.instrumentId}"`} in ${entry.currency} is supplied more than once; the duplicates cannot be matched deterministically.`,
                accountId: entry.accountId,
                ...(entry.instrumentId === undefined ? {} : { instrumentId: entry.instrumentId }),
                currency: entry.currency,
                type: entry.type,
                transactionIds: [],
                expectedPaise: entry.expectedPaise,
            });
            continue;
        }
        if (account === undefined) {
            findings.push({
                kind: 'ambiguous-expected',
                category: 'ambiguous',
                reason: `Expected ${entry.type.toLowerCase()} income names unknown account "${entry.accountId}"; it cannot be matched to the ledger.`,
                accountId: entry.accountId,
                ...(entry.instrumentId === undefined ? {} : { instrumentId: entry.instrumentId }),
                currency: entry.currency,
                type: entry.type,
                transactionIds: [],
                expectedPaise: entry.expectedPaise,
            });
            continue;
        }
        if (entry.instrumentId !== undefined && instrument === undefined) {
            findings.push({
                kind: 'ambiguous-expected',
                category: 'ambiguous',
                reason: `Expected ${entry.type.toLowerCase()} income names unknown instrument "${entry.instrumentId}"; it cannot be matched to the ledger.`,
                accountId: entry.accountId,
                instrumentId: entry.instrumentId,
                currency: entry.currency,
                type: entry.type,
                transactionIds: [],
                expectedPaise: entry.expectedPaise,
            });
            continue;
        }
        if (account.currency !== entry.currency) {
            findings.push({
                kind: 'ambiguous-expected',
                category: 'ambiguous',
                reason: `Expected ${entry.type.toLowerCase()} income for account "${entry.accountId}" is in ${entry.currency} but the account is in ${account.currency}; it cannot be matched deterministically.`,
                accountId: entry.accountId,
                ...(entry.instrumentId === undefined ? {} : { instrumentId: entry.instrumentId }),
                currency: entry.currency,
                type: entry.type,
                transactionIds: [],
                expectedPaise: entry.expectedPaise,
            });
            continue;
        }
        const scopeKey = JSON.stringify([entry.accountId, entry.type, entry.currency]);
        if (entry.instrumentId === undefined) {
            if (instrumentLevelKeys.has(scopeKey)) {
                findings.push({
                    kind: 'ambiguous-expected',
                    category: 'ambiguous',
                    reason: `Expected ${entry.type.toLowerCase()} income for account "${entry.accountId}" in ${entry.currency} mixes an account-level total with instrument-level totals; the same income would be counted twice.`,
                    accountId: entry.accountId,
                    currency: entry.currency,
                    type: entry.type,
                    transactionIds: [],
                    expectedPaise: entry.expectedPaise,
                });
                continue;
            }
            accountLevelKeys.add(scopeKey);
        } else {
            if (accountLevelKeys.has(scopeKey)) {
                findings.push({
                    kind: 'ambiguous-expected',
                    category: 'ambiguous',
                    reason: `Expected ${entry.type.toLowerCase()} income for account "${entry.accountId}" and instrument "${entry.instrumentId}" in ${entry.currency} mixes instrument-level totals with an account-level total; the same income would be counted twice.`,
                    accountId: entry.accountId,
                    instrumentId: entry.instrumentId,
                    currency: entry.currency,
                    type: entry.type,
                    transactionIds: [],
                    expectedPaise: entry.expectedPaise,
                });
                continue;
            }
            instrumentLevelKeys.add(scopeKey);
        }
        usableExpected.set(key, entry);
    }

    // Ledger income grouped by account/instrument/type/currency.
    const ledgerGroups = new Map<string, { paise: number; transactionIds: string[] }>();
    for (const transaction of inScope) {
        const account = accountById.get(transaction.accountId);
        const instrument = instrumentById.get(transaction.instrumentId);
        if (account === undefined || instrument === undefined) {
            findings.push({
                kind: 'unmatched-transaction',
                category: 'unmatched',
                reason: `Ledger ${transaction.type.toLowerCase()} transaction "${transaction.id.toString()}" names an unknown ${account === undefined ? 'account' : 'instrument'}; it is excluded from the income comparison.`,
                accountId: transaction.accountId,
                instrumentId: transaction.instrumentId,
                currency: transaction.currency,
                type: transaction.type as LedgerIncomeType,
                transactionIds: [transaction.id.toString()],
                actualPaise: Math.round(transaction.cashAmount.amount * 100),
            });
            continue;
        }
        if (account.currency !== transaction.currency) {
            findings.push({
                kind: 'unmatched-transaction',
                category: 'unmatched',
                reason: `Ledger ${transaction.type.toLowerCase()} transaction "${transaction.id.toString()}" is in ${transaction.currency} but account "${transaction.accountId}" is in ${account.currency}; it is excluded from the income comparison.`,
                accountId: transaction.accountId,
                instrumentId: transaction.instrumentId,
                currency: transaction.currency,
                type: transaction.type as LedgerIncomeType,
                transactionIds: [transaction.id.toString()],
                actualPaise: Math.round(transaction.cashAmount.amount * 100),
            });
            continue;
        }
        const paise = transaction.cashAmount.amount * 100;
        const rounded = Math.round(paise);
        if (Math.abs(paise - rounded) > 1e-6) {
            findings.push({
                kind: 'non-whole-paise-amount',
                category: 'mismatch',
                reason: `Transaction "${transaction.id.toString()}" cash amount ${String(transaction.cashAmount.amount)} ${transaction.currency} is not a whole number of paise.`,
                accountId: transaction.accountId,
                instrumentId: transaction.instrumentId,
                currency: transaction.currency,
                type: transaction.type as LedgerIncomeType,
                transactionIds: [transaction.id.toString()],
                actualPaise: paise,
            });
            continue;
        }
        if (rounded <= 0) {
            findings.push({
                kind: 'unmatched-transaction',
                category: 'unmatched',
                reason: `Ledger ${transaction.type.toLowerCase()} transaction "${transaction.id.toString()}" has a non-positive cash amount; income must be positive.`,
                accountId: transaction.accountId,
                instrumentId: transaction.instrumentId,
                currency: transaction.currency,
                type: transaction.type as LedgerIncomeType,
                transactionIds: [transaction.id.toString()],
                actualPaise: rounded,
            });
            continue;
        }
        const key = incomeKey(
            transaction.accountId,
            transaction.instrumentId,
            transaction.type as LedgerIncomeType,
            transaction.currency,
        );
        const group = ledgerGroups.get(key) ?? { paise: 0, transactionIds: [] };
        group.paise += rounded;
        group.transactionIds.push(transaction.id.toString());
        ledgerGroups.set(key, group);
    }

    const comparisons: LedgerIncomeReconciliationComparison[] = [];
    const matchedGroupKeys = new Set<string>();
    for (const entry of usableExpected.values()) {
        if (entry.instrumentId !== undefined) {
            const key = incomeKey(entry.accountId, entry.instrumentId, entry.type, entry.currency);
            const group = ledgerGroups.get(key);
            const ledgerPaise = group?.paise ?? 0;
            const transactionIds = group?.transactionIds ?? [];
            matchedGroupKeys.add(key);
            const difference = ledgerPaise - entry.expectedPaise;
            const status =
                difference === 0 ? 'matched' : ledgerPaise === 0 ? 'missing-expected' : 'mismatch';
            comparisons.push({
                accountId: entry.accountId,
                instrumentId: entry.instrumentId,
                type: entry.type,
                currency: entry.currency,
                ledgerPaise,
                expectedPaise: entry.expectedPaise,
                differencePaise: difference,
                status,
                transactionIds,
                ...(entry.sourceReference === undefined
                    ? {}
                    : { sourceReference: entry.sourceReference }),
            });
            if (difference !== 0) {
                findings.push({
                    kind: ledgerPaise === 0 ? 'missing-expected-income' : 'income-mismatch',
                    category: 'mismatch',
                    reason:
                        ledgerPaise === 0
                            ? `Expected ${entry.type.toLowerCase()} income of ${formatPaise(entry.expectedPaise, entry.currency)} for account "${entry.accountId}" and instrument "${entry.instrumentId}" has no matching ledger income in the window.`
                            : `Ledger ${entry.type.toLowerCase()} income for account "${entry.accountId}" and instrument "${entry.instrumentId}" is ${formatPaise(ledgerPaise, entry.currency)} but ${formatPaise(entry.expectedPaise, entry.currency)} was expected (difference ${formatPaise(difference, entry.currency)}).`,
                    accountId: entry.accountId,
                    instrumentId: entry.instrumentId,
                    currency: entry.currency,
                    type: entry.type,
                    transactionIds,
                    expectedPaise: entry.expectedPaise,
                    actualPaise: ledgerPaise,
                });
            }
            continue;
        }
        // Account-level expectation: sum every instrument group for
        // this account, type and currency.
        let ledgerPaise = 0;
        const transactionIds: string[] = [];
        for (const [key, group] of ledgerGroups) {
            const parts = JSON.parse(key) as [string, string, string, string];
            if (
                parts[0] === entry.accountId &&
                parts[2] === entry.type &&
                parts[3] === (entry.currency as string)
            ) {
                ledgerPaise += group.paise;
                transactionIds.push(...group.transactionIds);
                matchedGroupKeys.add(key);
            }
        }
        const difference = ledgerPaise - entry.expectedPaise;
        const status =
            difference === 0 ? 'matched' : ledgerPaise === 0 ? 'missing-expected' : 'mismatch';
        comparisons.push({
            accountId: entry.accountId,
            instrumentId: null,
            type: entry.type,
            currency: entry.currency,
            ledgerPaise,
            expectedPaise: entry.expectedPaise,
            differencePaise: difference,
            status,
            transactionIds,
            ...(entry.sourceReference === undefined
                ? {}
                : { sourceReference: entry.sourceReference }),
        });
        if (difference !== 0) {
            findings.push({
                kind: ledgerPaise === 0 ? 'missing-expected-income' : 'income-mismatch',
                category: 'mismatch',
                reason:
                    ledgerPaise === 0
                        ? `Expected ${entry.type.toLowerCase()} income of ${formatPaise(entry.expectedPaise, entry.currency)} for account "${entry.accountId}" has no matching ledger income in the window.`
                        : `Ledger ${entry.type.toLowerCase()} income for account "${entry.accountId}" is ${formatPaise(ledgerPaise, entry.currency)} but ${formatPaise(entry.expectedPaise, entry.currency)} was expected (difference ${formatPaise(difference, entry.currency)}).`,
                accountId: entry.accountId,
                currency: entry.currency,
                type: entry.type,
                transactionIds,
                expectedPaise: entry.expectedPaise,
                actualPaise: ledgerPaise,
            });
        }
    }
    for (const [key, group] of ledgerGroups) {
        if (matchedGroupKeys.has(key)) {
            continue;
        }
        const parts = JSON.parse(key) as [string, string, string, string];
        comparisons.push({
            accountId: parts[0],
            instrumentId: parts[1],
            type: parts[2] as LedgerIncomeType,
            currency: parts[3] as unknown as Currency,
            ledgerPaise: group.paise,
            expectedPaise: 0,
            differencePaise: group.paise,
            status: 'unexpected-ledger',
            transactionIds: group.transactionIds,
        });
        findings.push({
            kind: 'unexpected-ledger-income',
            category: 'unmatched',
            reason: `Ledger ${parts[2].toLowerCase()} income of ${formatPaise(group.paise, parts[3] as unknown as Currency)} for account "${parts[0]}" and instrument "${parts[1]}" has no expected income to match against.`,
            accountId: parts[0],
            instrumentId: parts[1],
            currency: parts[3] as unknown as Currency,
            type: parts[2] as LedgerIncomeType,
            transactionIds: group.transactionIds,
            expectedPaise: 0,
            actualPaise: group.paise,
        });
    }
    comparisons.sort((a, b) => {
        if (a.accountId !== b.accountId) {
            return a.accountId < b.accountId ? -1 : 1;
        }
        if ((a.instrumentId ?? '') !== (b.instrumentId ?? '')) {
            return (a.instrumentId ?? '') < (b.instrumentId ?? '') ? -1 : 1;
        }
        if (a.type !== b.type) {
            return a.type < b.type ? -1 : 1;
        }
        return a.currency < b.currency ? -1 : a.currency > b.currency ? 1 : 0;
    });
    findings.sort((a, b) => {
        if (a.kind !== b.kind) {
            return a.kind < b.kind ? -1 : 1;
        }
        return a.reason < b.reason ? -1 : a.reason > b.reason ? 1 : 0;
    });

    const mismatchCount = findings.filter((finding) => finding.category === 'mismatch').length;
    const unmatchedCount = findings.filter((finding) => finding.category === 'unmatched').length;
    const ambiguousCount = findings.filter((finding) => finding.category === 'ambiguous').length;
    const totalsByCurrency = computeTotalsByCurrency(comparisons);
    return {
        schemaVersion: 2,
        sourceName,
        windowStart: windowStart.toISOString(),
        windowEnd: windowEnd.toISOString(),
        generatedAt: generatedAt.toISOString(),
        status: findings.length === 0 ? 'reconciled' : 'differences-found',
        transactionCount: transactions.length,
        incomeTransactionCount,
        inScopeIncomeCount,
        excludedIncomeCount,
        expectedIncomeCount: input.expectedIncome.length,
        mismatchCount,
        unmatchedCount,
        ambiguousCount,
        findingCount: findings.length,
        totalsByCurrency,
        comparisons,
        findings,
    };
}

export function validateLedgerIncomeReconciliationReport(value: unknown): void {
    if (!isRecord(value)) {
        throw new RangeError('Income reconciliation report must be an object.');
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
                'transactionCount',
                'incomeTransactionCount',
                'inScopeIncomeCount',
                'excludedIncomeCount',
                'expectedIncomeCount',
                'mismatchCount',
                'unmatchedCount',
                'ambiguousCount',
                'findingCount',
                'totalsByCurrency',
                'comparisons',
                'findings',
            ].includes(key),
    );
    if (unknownKeys.length > 0) {
        throw new RangeError(
            `Income reconciliation report has unknown field(s): ${unknownKeys.sort().join(', ')}.`,
        );
    }
    if (value['schemaVersion'] !== 2) {
        throw new RangeError(
            'Income reconciliation report schemaVersion must be 2 (per-currency totals); version 1 summed minor units across currencies and is refused.',
        );
    }
    requireNonEmptyString(value['sourceName'], 'Income reconciliation report sourceName');
    requireCanonicalTimestampString(
        value['windowStart'],
        'Income reconciliation report windowStart',
    );
    requireCanonicalTimestampString(value['windowEnd'], 'Income reconciliation report windowEnd');
    requireCanonicalTimestampString(
        value['generatedAt'],
        'Income reconciliation report generatedAt',
    );
    if (
        new Date(value['windowStart'] as string).getTime() >
        new Date(value['windowEnd'] as string).getTime()
    ) {
        throw new RangeError('Income reconciliation report windowStart cannot be after windowEnd.');
    }
    if (value['status'] !== 'reconciled' && value['status'] !== 'differences-found') {
        throw new RangeError('Income reconciliation report status is not supported.');
    }
    for (const key of [
        'transactionCount',
        'incomeTransactionCount',
        'inScopeIncomeCount',
        'excludedIncomeCount',
        'expectedIncomeCount',
        'mismatchCount',
        'unmatchedCount',
        'ambiguousCount',
        'findingCount',
    ] as const) {
        if (!isNonNegativeInteger(value[key])) {
            throw new RangeError(
                `Income reconciliation report ${key} must be a non-negative integer.`,
            );
        }
    }
    const comparisons = value['comparisons'];
    const findings = value['findings'];
    if (!Array.isArray(comparisons) || !Array.isArray(findings)) {
        throw new RangeError(
            'Income reconciliation report comparisons and findings must be arrays.',
        );
    }
    for (const raw of comparisons as readonly unknown[]) {
        validateComparison(raw);
    }
    let mismatchCount = 0;
    let unmatchedCount = 0;
    let ambiguousCount = 0;
    for (const raw of findings as readonly unknown[]) {
        const finding = validateFinding(raw);
        if (finding.category === 'mismatch') {
            mismatchCount += 1;
        }
        if (finding.category === 'unmatched') {
            unmatchedCount += 1;
        }
        if (finding.category === 'ambiguous') {
            ambiguousCount += 1;
        }
    }
    if (value['findingCount'] !== findings.length) {
        throw new RangeError(
            'Income reconciliation report findingCount does not match its findings.',
        );
    }
    if (
        value['mismatchCount'] !== mismatchCount ||
        value['unmatchedCount'] !== unmatchedCount ||
        value['ambiguousCount'] !== ambiguousCount
    ) {
        throw new RangeError(
            'Income reconciliation report finding category counts do not match its findings.',
        );
    }
    const expectedTotals = computeTotalsByCurrency(
        comparisons as readonly LedgerIncomeReconciliationComparison[],
    );
    if (JSON.stringify(value['totalsByCurrency']) !== JSON.stringify(expectedTotals)) {
        throw new RangeError(
            'Income reconciliation report totalsByCurrency does not match its comparisons; totals are per currency and never summed across currencies.',
        );
    }
    if (
        (value['inScopeIncomeCount'] as number) + (value['excludedIncomeCount'] as number) !==
            value['incomeTransactionCount'] ||
        value['incomeTransactionCount'] > (value['transactionCount'] as number)
    ) {
        throw new RangeError(
            'Income reconciliation report transaction counts do not reconcile (in-scope + excluded must equal income transactions, within all transactions).',
        );
    }
    if ((value['status'] === 'reconciled') !== (findings.length === 0)) {
        throw new RangeError('Income reconciliation report status does not match its findings.');
    }
}

export function serializeLedgerIncomeReconciliationReport(
    data: LedgerIncomeReconciliationReportData,
): string {
    validateLedgerIncomeReconciliationReport(data);
    return `${JSON.stringify(data, null, 2)}\n`;
}

export function parseLedgerIncomeReconciliationReport(
    text: string,
): LedgerIncomeReconciliationReportData {
    let parsed: unknown;
    try {
        parsed = JSON.parse(text) as unknown;
    } catch (error) {
        throw new RangeError(
            `Income reconciliation report is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
            { cause: error },
        );
    }
    validateLedgerIncomeReconciliationReport(parsed);
    return parsed as LedgerIncomeReconciliationReportData;
}

export function renderLedgerIncomeReconciliationReportHtml(
    data: LedgerIncomeReconciliationReportData,
): string {
    validateLedgerIncomeReconciliationReport(data);
    const comparisonRows = data.comparisons
        .map(
            (comparison) =>
                `<tr><td>${escapeHtml(comparison.accountId)}</td><td>${escapeHtml(comparison.instrumentId ?? '—')}</td><td>${escapeHtml(comparison.type)}</td><td>${escapeHtml(comparison.currency)}</td><td>${formatPaise(comparison.ledgerPaise, comparison.currency)}</td><td>${formatPaise(comparison.expectedPaise, comparison.currency)}</td><td>${formatPaise(comparison.differencePaise, comparison.currency)}</td><td>${escapeHtml(comparison.status)}</td></tr>`,
        )
        .join('\n');
    const findingRows = data.findings
        .map(
            (finding) =>
                `<tr><th scope="row">${escapeHtml(finding.kind)}</th><td>${escapeHtml(finding.category)}</td><td>${escapeHtml(finding.reason)}</td><td>${finding.transactionIds.map((id) => escapeHtml(id)).join('<br>') || '—'}</td></tr>`,
        )
        .join('\n');
    const totalsText =
        data.totalsByCurrency.length === 0
            ? 'No income comparisons in scope.'
            : data.totalsByCurrency
                  .map(
                      (total) =>
                          `${escapeHtml(total.currency)}: ledger income ${formatPaise(total.ledgerPaise, total.currency)} · expected income ${formatPaise(total.expectedPaise, total.currency)}`,
                  )
                  .join(' · ');
    return [
        '<!DOCTYPE html>',
        '<html lang="en"><head><meta charset="utf-8">',
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
        `<title>Ledger income reconciliation — ${escapeHtml(data.sourceName)}</title>`,
        '<style>:root{color-scheme:light;font-family:system-ui,-apple-system,"Segoe UI",sans-serif}body{margin:0;padding:clamp(1rem,4vw,2.5rem);line-height:1.5}main{max-width:1100px;margin:0 auto}.table-wrap{overflow-x:auto}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:.6rem;border-bottom:1px solid #dfe5eb;vertical-align:top;overflow-wrap:anywhere}footer{color:#526579;font-size:.9rem;margin-top:1.5rem}@media print{body{padding:0}.table-wrap{overflow:visible}table{font-size:9pt}thead{display:table-header-group}tr{break-inside:avoid}}</style>',
        '</head><body><main>',
        `<h1>Ledger income reconciliation — ${escapeHtml(data.sourceName)}</h1>`,
        `<p>Window <time datetime="${escapeHtml(data.windowStart)}">${escapeHtml(data.windowStart)}</time> to <time datetime="${escapeHtml(data.windowEnd)}">${escapeHtml(data.windowEnd)}</time> (UTC) · generated <time datetime="${escapeHtml(data.generatedAt)}">${escapeHtml(data.generatedAt)}</time> (UTC) · status ${escapeHtml(data.status)}</p>`,
        `<p>${totalsText} · ${String(data.findingCount)} finding(s)</p>`,
        '<h2>Comparisons</h2>',
        '<div class="table-wrap"><table><thead><tr><th>Account</th><th>Instrument</th><th>Type</th><th>Currency</th><th>Ledger</th><th>Expected</th><th>Difference</th><th>Status</th></tr></thead><tbody>',
        comparisonRows,
        '</tbody></table></div>',
        '<h2>Findings</h2>',
        '<div class="table-wrap"><table><thead><tr><th>Kind</th><th>Category</th><th>Reason</th><th>Transactions</th></tr></thead><tbody>',
        findingRows,
        '</tbody></table></div>',
        '<footer><strong>Methodology and limitations</strong><p>Ledger dividend and interest income inside the window is grouped by account, instrument, type and currency and compared with caller-supplied expected totals in integer minor units (paise for INR), shown in major units with their currency code. Totals are reported per currency only: no FX conversion is performed and minor units are never summed across currencies. Ambiguous, unknown or currency-mismatched expectations are reported as findings, never guessed. This report never mutates ledger records.</p></footer>',
        '</main></body></html>',
    ].join('\n');
}

export function renderLedgerIncomeReconciliationReportCsv(
    data: LedgerIncomeReconciliationReportData,
): string {
    validateLedgerIncomeReconciliationReport(data);
    const lines: string[] = [
        [
            'accountId',
            'instrumentId',
            'type',
            'currency',
            'ledgerPaise',
            'expectedPaise',
            'differencePaise',
            'status',
            'transactionIds',
            'sourceReference',
        ].join(','),
    ];
    for (const comparison of data.comparisons) {
        lines.push(
            [
                csvTextCell(comparison.accountId),
                csvTextCell(comparison.instrumentId ?? ''),
                csvTextCell(comparison.type),
                csvTextCell(comparison.currency),
                String(comparison.ledgerPaise),
                String(comparison.expectedPaise),
                String(comparison.differencePaise),
                csvTextCell(comparison.status),
                csvTextCell(comparison.transactionIds.join(';')),
                csvTextCell(comparison.sourceReference ?? ''),
            ].join(','),
        );
    }
    lines.push('');
    lines.push(
        ['kind', 'category', 'reason', 'transactionIds', 'expectedPaise', 'actualPaise'].join(','),
    );
    for (const finding of data.findings) {
        lines.push(
            [
                csvTextCell(finding.kind),
                csvTextCell(finding.category),
                csvTextCell(finding.reason),
                csvTextCell(finding.transactionIds.join(';')),
                finding.expectedPaise === undefined ? '' : String(finding.expectedPaise),
                finding.actualPaise === undefined ? '' : String(finding.actualPaise),
            ].join(','),
        );
    }
    return `${lines.join('\r\n')}\r\n`;
}

function incomeKey(
    accountId: string,
    instrumentId: string | null,
    type: LedgerIncomeType,
    currency: Currency,
): string {
    return JSON.stringify([accountId, instrumentId, type, currency]);
}

function validateExpectedIncome(
    expectedIncome: readonly ExpectedLedgerIncome[],
): readonly ExpectedLedgerIncome[] {
    for (const entry of expectedIncome) {
        if (!isRecord(entry)) {
            throw new RangeError('Expected ledger income must be an object.');
        }
        const unknownKeys = Object.keys(entry).filter(
            (key) =>
                ![
                    'accountId',
                    'instrumentId',
                    'type',
                    'currency',
                    'expectedPaise',
                    'sourceReference',
                ].includes(key),
        );
        if (unknownKeys.length > 0) {
            throw new RangeError(
                `Expected ledger income has unknown field(s): ${unknownKeys.sort().join(', ')}.`,
            );
        }
        requireNonEmptyString(entry.accountId, 'Expected ledger income accountId');
        if (
            entry.instrumentId !== undefined &&
            (typeof entry.instrumentId !== 'string' || entry.instrumentId.trim().length === 0)
        ) {
            throw new RangeError(
                'Expected ledger income instrumentId must be non-empty when provided.',
            );
        }
        if (!LEDGER_INCOME_TYPES.includes(entry.type)) {
            throw new RangeError('Expected ledger income type must be Dividend or Interest.');
        }
        if (
            typeof entry.currency !== 'string' ||
            !(Object.values(Currency) as readonly string[]).includes(entry.currency)
        ) {
            throw new RangeError('Expected ledger income currency is not supported.');
        }
        if (!isNonNegativeInteger(entry.expectedPaise)) {
            throw new RangeError(
                'Expected ledger income expectedPaise must be a non-negative integer.',
            );
        }
        if (
            entry.sourceReference !== undefined &&
            (typeof entry.sourceReference !== 'string' || entry.sourceReference.trim().length === 0)
        ) {
            throw new RangeError(
                'Expected ledger income sourceReference must be non-empty when provided.',
            );
        }
    }
    return expectedIncome;
}

function validateComparison(value: unknown): void {
    if (!isRecord(value)) {
        throw new RangeError('Income reconciliation comparison must be an object.');
    }
    const unknownKeys = Object.keys(value).filter(
        (key) =>
            ![
                'accountId',
                'instrumentId',
                'type',
                'currency',
                'ledgerPaise',
                'expectedPaise',
                'differencePaise',
                'status',
                'transactionIds',
                'sourceReference',
            ].includes(key),
    );
    if (unknownKeys.length > 0) {
        throw new RangeError(
            `Income reconciliation comparison has unknown field(s): ${unknownKeys.sort().join(', ')}.`,
        );
    }
    requireNonEmptyString(value['accountId'], 'Income reconciliation comparison accountId');
    if (
        value['instrumentId'] !== null &&
        (typeof value['instrumentId'] !== 'string' || value['instrumentId'].trim().length === 0)
    ) {
        throw new RangeError(
            'Income reconciliation comparison instrumentId must be a string or null.',
        );
    }
    if (value['type'] !== 'Dividend' && value['type'] !== 'Interest') {
        throw new RangeError('Income reconciliation comparison type must be Dividend or Interest.');
    }
    if (
        typeof value['currency'] !== 'string' ||
        !(Object.values(Currency) as readonly string[]).includes(value['currency'])
    ) {
        throw new RangeError('Income reconciliation comparison currency is not supported.');
    }
    for (const key of ['ledgerPaise', 'expectedPaise', 'differencePaise'] as const) {
        if (typeof value[key] !== 'number' || !Number.isSafeInteger(value[key])) {
            throw new RangeError(`Income reconciliation comparison ${key} must be a safe integer.`);
        }
    }
    if (
        (value['ledgerPaise'] as number) - (value['expectedPaise'] as number) !==
        value['differencePaise']
    ) {
        throw new RangeError(
            'Income reconciliation comparison differencePaise does not match ledger minus expected.',
        );
    }
    if (
        !['matched', 'mismatch', 'missing-expected', 'unexpected-ledger'].includes(
            value['status'] as string,
        )
    ) {
        throw new RangeError('Income reconciliation comparison status is not supported.');
    }
    if ((value['ledgerPaise'] as number) < 0 || (value['expectedPaise'] as number) < 0) {
        throw new RangeError(
            'Income reconciliation comparison ledger and expected amounts cannot be negative.',
        );
    }
    const derivedStatus =
        value['differencePaise'] === 0
            ? 'matched'
            : value['ledgerPaise'] === 0
              ? 'missing-expected'
              : value['expectedPaise'] === 0
                ? 'unexpected-ledger'
                : 'mismatch';
    if (value['status'] !== derivedStatus) {
        throw new RangeError(
            'Income reconciliation comparison status does not match its ledger and expected amounts.',
        );
    }
    if (!Array.isArray(value['transactionIds'])) {
        throw new RangeError('Income reconciliation comparison transactionIds must be an array.');
    }
    if (
        value['sourceReference'] !== undefined &&
        (typeof value['sourceReference'] !== 'string' ||
            value['sourceReference'].trim().length === 0)
    ) {
        throw new RangeError(
            'Income reconciliation comparison sourceReference must be non-empty when provided.',
        );
    }
}

function validateFinding(value: unknown): LedgerIncomeReconciliationFinding {
    if (!isRecord(value)) {
        throw new RangeError('Income reconciliation finding must be an object.');
    }
    const unknownKeys = Object.keys(value).filter(
        (key) =>
            ![
                'kind',
                'category',
                'reason',
                'accountId',
                'instrumentId',
                'currency',
                'type',
                'transactionIds',
                'expectedPaise',
                'actualPaise',
            ].includes(key),
    );
    if (unknownKeys.length > 0) {
        throw new RangeError(
            `Income reconciliation finding has unknown field(s): ${unknownKeys.sort().join(', ')}.`,
        );
    }
    if (
        typeof value['kind'] !== 'string' ||
        !(LEDGER_INCOME_RECONCILIATION_FINDING_KINDS as readonly string[]).includes(value['kind'])
    ) {
        throw new RangeError('Income reconciliation finding kind is not supported.');
    }
    if (
        value['category'] !== 'mismatch' &&
        value['category'] !== 'unmatched' &&
        value['category'] !== 'ambiguous'
    ) {
        throw new RangeError('Income reconciliation finding category is not supported.');
    }
    requireNonEmptyString(value['reason'], 'Income reconciliation finding reason');
    if (!Array.isArray(value['transactionIds'])) {
        throw new RangeError('Income reconciliation finding transactionIds must be an array.');
    }
    for (const key of ['expectedPaise', 'actualPaise'] as const) {
        if (
            value[key] !== undefined &&
            (typeof value[key] !== 'number' || !Number.isSafeInteger(value[key]))
        ) {
            throw new RangeError(
                `Income reconciliation finding ${key} must be a safe integer when provided.`,
            );
        }
    }
    return value as unknown as LedgerIncomeReconciliationFinding;
}

function assertUniqueIds(ids: readonly string[], label: string): void {
    if (new Set(ids).size !== ids.length) {
        throw new RangeError(`Income reconciliation ${label} ids must be unique.`);
    }
}

function computeTotalsByCurrency(
    comparisons: readonly LedgerIncomeReconciliationComparison[],
): LedgerIncomeCurrencyTotal[] {
    const byCurrency = new Map<Currency, { ledgerPaise: number; expectedPaise: number }>();
    for (const comparison of comparisons) {
        const total = byCurrency.get(comparison.currency) ?? {
            ledgerPaise: 0,
            expectedPaise: 0,
        };
        total.ledgerPaise += comparison.ledgerPaise;
        if (comparison.status !== 'unexpected-ledger') {
            total.expectedPaise += comparison.expectedPaise;
        }
        if (
            !Number.isSafeInteger(total.ledgerPaise) ||
            !Number.isSafeInteger(total.expectedPaise)
        ) {
            throw new RangeError(
                'Income reconciliation totals exceed the safe integer minor-unit range.',
            );
        }
        byCurrency.set(comparison.currency, total);
    }
    return [...byCurrency.entries()]
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([currency, total]) => ({ currency, ...total }));
}

function formatPaise(paise: number, currency: Currency): string {
    const sign = paise < 0 ? '-' : '';
    const absolute = Math.abs(paise);
    const major = Math.floor(absolute / 100);
    const remainder = absolute % 100;
    return `${currency} ${sign}${String(major)}.${String(remainder).padStart(2, '0')}`;
}

function csvTextCell(value: string): string {
    const escaped = value.replace(/"/g, '""');
    const needsMarker = /^[ \t]*[=+\-@']/.test(value);
    return `"${needsMarker ? "'" : ''}${escaped}"`;
}

function escapeHtml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function requireValidDate(value: unknown, label: string): Date {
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

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonNegativeInteger(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}
