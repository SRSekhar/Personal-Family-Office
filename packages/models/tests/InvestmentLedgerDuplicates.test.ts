import { describe, expect, it } from 'vitest';

import { Identifier } from '@pfo/core';

import { Currency, InvestmentTransaction, InvestmentTransactionType, Money } from '../src/index.js';
import {
    detectDuplicateInvestmentTransactions,
    importInvestmentTransactions,
    InvestmentLedger,
    investmentTransactionFingerprint,
} from '../src/investments/InvestmentLedger.js';

function purchase(id: string, overrides: Record<string, unknown> = {}): InvestmentTransaction {
    return new InvestmentTransaction({
        id: Identifier.create(id),
        accountId: 'account-1',
        instrumentId: 'instrument-1',
        type: InvestmentTransactionType.Purchase,
        quantity: 10,
        unitPrice: new Money(100, Currency.INR),
        cashAmount: new Money(-1_000, Currency.INR),
        date: new Date('2026-01-15T00:00:00.000Z'),
        recordedAt: new Date('2026-01-15T00:00:00.000Z'),
        ...overrides,
    });
}

describe('investmentTransactionFingerprint', () => {
    it('is identical for the same business fields under different ids', () => {
        const first = purchase('tx-1');
        const second = purchase('tx-2');

        expect(investmentTransactionFingerprint(first)).toBe(
            investmentTransactionFingerprint(second),
        );
    });

    it('changes when any business field changes', () => {
        const base = purchase('tx-1');
        const fingerprint = investmentTransactionFingerprint(base);

        expect(
            investmentTransactionFingerprint(
                purchase('tx-2', {
                    cashAmount: new Money(-1_001, Currency.INR),
                    unitPrice: new Money(100.1, Currency.INR),
                }),
            ),
        ).not.toBe(fingerprint);
        expect(
            investmentTransactionFingerprint(
                purchase('tx-3', {
                    date: new Date('2026-01-16T00:00:00.000Z'),
                }),
            ),
        ).not.toBe(fingerprint);
        expect(
            investmentTransactionFingerprint(
                purchase('tx-4', {
                    quantity: 11,
                    cashAmount: new Money(-1_100, Currency.INR),
                }),
            ),
        ).not.toBe(fingerprint);
    });
});

describe('detectDuplicateInvestmentTransactions', () => {
    it('flags a re-imported transaction with a fresh id but identical fields as suspected', () => {
        const groups = detectDuplicateInvestmentTransactions([purchase('tx-1'), purchase('tx-2')]);

        expect(groups).toHaveLength(1);
        expect(groups[0]?.classification).toBe('suspected-identical-fields');
        expect(groups[0]?.transactionIds).toEqual(['tx-1', 'tx-2']);
        expect(groups[0]?.transactionCount).toBe(2);
        expect(groups[0]?.reason).toMatch(/identical/i);
    });

    it('flags a repeated ledger id as a hard duplicate', () => {
        const groups = detectDuplicateInvestmentTransactions([purchase('tx-1'), purchase('tx-1')]);

        expect(groups).toHaveLength(1);
        expect(groups[0]?.classification).toBe('duplicate-id');
    });

    it('flags a repeated external reference within one account as a hard duplicate', () => {
        const first = purchase('tx-1', { externalReference: 'BROKER-REF-7' });
        const second = purchase('tx-2', {
            externalReference: 'BROKER-REF-7',
            date: new Date('2026-02-01T00:00:00.000Z'),
        });
        const groups = detectDuplicateInvestmentTransactions([first, second]);

        expect(groups).toHaveLength(1);
        expect(groups[0]?.classification).toBe('duplicate-external-reference');
    });

    it('does not flag the same external reference used by a different account', () => {
        const first = purchase('tx-1', { externalReference: 'BROKER-REF-7' });
        const second = purchase('tx-2', {
            accountId: 'account-2',
            externalReference: 'BROKER-REF-7',
        });

        expect(detectDuplicateInvestmentTransactions([first, second])).toHaveLength(0);
    });

    it('does not confuse account/reference pairs that only collide under a separator join', () => {
        // Account "A" with reference "B\nC" and account "A\nB" with
        // reference "C" are distinct pairs; a separator-joined composite
        // key would report them as one shared external reference.
        const first = purchase('tx-1', { accountId: 'A', externalReference: 'B\nC' });
        const second = purchase('tx-2', { accountId: 'A\nB', externalReference: 'C' });

        expect(detectDuplicateInvestmentTransactions([first, second])).toHaveLength(0);
    });

    it('still names the account and reference of a genuine repeated external reference', () => {
        const first = purchase('tx-1', { accountId: 'A\nB', externalReference: 'C' });
        const second = purchase('tx-2', {
            accountId: 'A\nB',
            externalReference: 'C',
            date: new Date('2026-02-01T00:00:00.000Z'),
        });
        const groups = detectDuplicateInvestmentTransactions([first, second]);

        expect(groups).toHaveLength(1);
        expect(groups[0]?.classification).toBe('duplicate-external-reference');
        expect(groups[0]?.reason).toBe(
            'External reference "C" appears more than once for account "A\nB".',
        );
    });

    it('does not flag genuinely distinct trades', () => {
        const trades = [
            purchase('tx-1'),
            purchase('tx-2', { date: new Date('2026-01-16T00:00:00.000Z') }),
            purchase('tx-3', {
                quantity: 5,
                unitPrice: new Money(100, Currency.INR),
                cashAmount: new Money(-500, Currency.INR),
            }),
        ];

        expect(detectDuplicateInvestmentTransactions(trades)).toHaveLength(0);
    });

    it('does not flag identical fields when the external references differ', () => {
        const first = purchase('tx-1', { externalReference: 'BROKER-REF-1' });
        const second = purchase('tx-2', { externalReference: 'BROKER-REF-2' });

        expect(detectDuplicateInvestmentTransactions([first, second])).toHaveLength(0);
    });

    it('flags a reference that differs only by case as a suspected near-duplicate', () => {
        const first = purchase('tx-1', { externalReference: 'BROKER-REF-7' });
        const second = purchase('tx-2', { externalReference: 'broker-ref-7' });
        const groups = detectDuplicateInvestmentTransactions([first, second]);

        expect(groups).toHaveLength(1);
        expect(groups[0]?.classification).toBe('suspected-near-duplicate');
        expect(groups[0]?.transactionIds).toEqual(['tx-1', 'tx-2']);
        expect(groups[0]?.reason).toMatch(/differ only by case/);
        expect(groups[0]?.reason).toContain('"BROKER-REF-7"');
        expect(groups[0]?.reason).toContain('"broker-ref-7"');
    });

    it('flags a reference that differs only by surrounding whitespace as a suspected near-duplicate', () => {
        // InvestmentTransaction trims the reference, so this reaches the
        // detector through a case variant combined with a fresh id; the
        // whitespace-only variant is covered by the normalized
        // fingerprint, which trims before comparing.
        const first = purchase('tx-1', { externalReference: 'BROKER-REF-7' });
        const second = purchase('tx-2', { externalReference: ' Broker-Ref-7 ' });
        const groups = detectDuplicateInvestmentTransactions([first, second]);

        expect(groups).toHaveLength(1);
        expect(groups[0]?.classification).toBe('suspected-near-duplicate');
    });

    it('reports identical-fields twins as identical-fields, never also as near-duplicates', () => {
        const groups = detectDuplicateInvestmentTransactions([purchase('tx-1'), purchase('tx-2')]);

        expect(groups).toHaveLength(1);
        expect(groups[0]?.classification).toBe('suspected-identical-fields');
    });

    it('is deterministic regardless of input order', () => {
        const transactions = [purchase('tx-1'), purchase('tx-2'), purchase('tx-3')];
        const forward = detectDuplicateInvestmentTransactions(transactions);
        const reversed = detectDuplicateInvestmentTransactions([...transactions].reverse());

        expect(reversed).toEqual(forward);
    });
});

describe('InvestmentLedger', () => {
    it('appends without mutating the original ledger', () => {
        const empty = InvestmentLedger.empty();
        const appended = empty.append(purchase('tx-1'));

        expect(empty.size).toBe(0);
        expect(appended.size).toBe(1);
        expect(appended.transactions).toHaveLength(1);
    });

    it('rejects appending a transaction with an id already in the ledger', () => {
        const ledger = InvestmentLedger.empty().append(purchase('tx-1'));

        expect(() => ledger.append(purchase('tx-1'))).toThrow(
            'already contains transaction id "tx-1"',
        );
        expect(ledger.size).toBe(1);
    });

    it('rejects appending a transaction that reuses an account-scoped external reference', () => {
        const ledger = InvestmentLedger.empty().append(
            purchase('tx-1', { externalReference: 'BROKER-REF-7' }),
        );

        expect(() =>
            ledger.append(purchase('tx-2', { externalReference: 'BROKER-REF-7' })),
        ).toThrow('already contains external reference "BROKER-REF-7" for account "account-1"');
    });

    it('allows identical-field trades with no shared reference to be appended, with detection left to the report', () => {
        const ledger = InvestmentLedger.empty().append(purchase('tx-1')).append(purchase('tx-2'));

        expect(ledger.size).toBe(2);
        expect(detectDuplicateInvestmentTransactions(ledger.transactions)).toHaveLength(1);
    });

    it('rejects construction from a batch containing a hard duplicate', () => {
        expect(() => new InvestmentLedger([purchase('tx-1'), purchase('tx-1')])).toThrow(
            'already contains transaction id "tx-1"',
        );
    });

    it('constructs a ledger from distinct pairs that only collide under a separator join', () => {
        const ledger = new InvestmentLedger([
            purchase('tx-1', { accountId: 'A', externalReference: 'B\nC' }),
            purchase('tx-2', { accountId: 'A\nB', externalReference: 'C' }),
        ]);

        expect(ledger.size).toBe(2);
        expect(() =>
            ledger.append(purchase('tx-3', { accountId: 'A\nB', externalReference: 'C' })),
        ).toThrow('already contains external reference "C" for account "A\nB"');
    });

    it('finds a transaction by account-scoped external reference', () => {
        const ledger = InvestmentLedger.empty().append(
            purchase('tx-1', { externalReference: 'BROKER-REF-7' }),
        );

        expect(ledger.findByExternalReference('account-1', 'BROKER-REF-7')?.id.toString()).toBe(
            'tx-1',
        );
        expect(ledger.findByExternalReference('account-2', 'BROKER-REF-7')).toBeUndefined();
    });

    it('totals cash in integer minor units and fails closed on sub-paise amounts', () => {
        const ledger = InvestmentLedger.empty()
            .append(purchase('tx-1'))
            .append(purchase('tx-2', { date: new Date('2026-01-16T00:00:00.000Z') }));

        expect(ledger.cashTotal(Currency.INR).amount).toBe(-2_000);

        const subPaise = new InvestmentTransaction({
            id: Identifier.create('tx-9'),
            accountId: 'account-1',
            instrumentId: 'instrument-1',
            type: InvestmentTransactionType.Dividend,
            cashAmount: new Money(100.001, Currency.INR),
            date: new Date('2026-01-15T00:00:00.000Z'),
            recordedAt: new Date('2026-01-15T00:00:00.000Z'),
        });
        const mixed = InvestmentLedger.empty().append(subPaise);

        expect(() => mixed.cashTotal(Currency.INR)).toThrow('whole minor unit');
    });
});

describe('importInvestmentTransactions', () => {
    const importedAt = new Date('2026-11-30T03:15:00.000Z');
    const options = { sourceName: 'Synthetic broker export', importedAt };

    function candidate(
        id: string,
        overrides: Record<string, unknown> = {},
    ): Record<string, unknown> {
        return {
            id: Identifier.create(id),
            accountId: 'account-1',
            instrumentId: 'instrument-1',
            type: InvestmentTransactionType.Purchase,
            quantity: 10,
            unitPrice: new Money(100, Currency.INR),
            cashAmount: new Money(-1_000, Currency.INR),
            date: new Date('2026-01-15T00:00:00.000Z'),
            recordedAt: new Date('2026-01-15T00:00:00.000Z'),
            ...overrides,
        };
    }

    it('accepts clean candidates and preserves the existing ledger', () => {
        const existing = InvestmentLedger.empty().append(purchase('tx-0'));
        const result = importInvestmentTransactions(
            existing,
            [candidate('tx-1', { date: new Date('2026-01-16T00:00:00.000Z') })],
            options,
        );

        expect(result.accepted).toHaveLength(1);
        expect(result.rejected).toHaveLength(0);
        expect(result.ledger.size).toBe(2);
        expect(existing.size).toBe(1);
        expect(result.sourceName).toBe('Synthetic broker export');
        expect(result.importedAt).toBe('2026-11-30T03:15:00.000Z');
    });

    it('imports distinct account/reference pairs that only collide under a separator join', () => {
        const result = importInvestmentTransactions(
            InvestmentLedger.empty(),
            [
                candidate('tx-1', { accountId: 'A', externalReference: 'B\nC' }),
                candidate('tx-2', { accountId: 'A\nB', externalReference: 'C' }),
            ],
            options,
        );

        expect(result.accepted).toHaveLength(2);
        expect(result.rejected).toHaveLength(0);
        expect(result.ledger.size).toBe(2);
    });

    it('rejects a candidate whose id already exists instead of double-counting it', () => {
        const existing = InvestmentLedger.empty().append(purchase('tx-1'));
        const result = importInvestmentTransactions(existing, [candidate('tx-1')], options);

        expect(result.accepted).toHaveLength(0);
        expect(result.rejected).toHaveLength(1);
        expect(result.rejected[0]?.classification).toBe('duplicate-id');
        expect(result.rejected[0]?.reason).toMatch(/already contains transaction id/);
        expect(result.ledger.size).toBe(1);
    });

    it('rejects a candidate reusing an external reference and one with identical fields by default', () => {
        const existing = InvestmentLedger.empty()
            .append(purchase('tx-1', { externalReference: 'BROKER-REF-7' }))
            .append(purchase('tx-0', { date: new Date('2026-01-16T00:00:00.000Z') }));
        const result = importInvestmentTransactions(
            existing,
            [
                candidate('tx-2', { externalReference: 'BROKER-REF-7' }),
                candidate('tx-3', { date: new Date('2026-01-16T00:00:00.000Z') }),
            ],
            options,
        );

        expect(result.accepted).toHaveLength(0);
        expect(result.rejected.map((item) => item.classification)).toEqual([
            'duplicate-external-reference',
            'suspected-identical-fields',
        ]);
        expect(result.suspected).toHaveLength(1);
        expect(result.suspected[0]?.disposition).toBe('rejected');
        expect(result.ledger.size).toBe(2);
    });

    it('rejects duplicates within the same batch, not only against the existing ledger', () => {
        const result = importInvestmentTransactions(
            InvestmentLedger.empty(),
            [candidate('tx-1'), candidate('tx-2')],
            options,
        );

        expect(result.accepted).toHaveLength(1);
        expect(result.rejected).toHaveLength(1);
        expect(result.rejected[0]?.classification).toBe('suspected-identical-fields');
        expect(result.ledger.size).toBe(1);
    });

    it('accepts a suspected duplicate only with an explicit reviewed-by provenance override', () => {
        const result = importInvestmentTransactions(
            InvestmentLedger.empty(),
            [candidate('tx-1'), candidate('tx-2')],
            { ...options, allowSuspectedDuplicates: true, reviewedBy: 'ledger-reviewer' },
        );

        expect(result.accepted).toHaveLength(1);
        expect(result.acceptedWithReview).toHaveLength(1);
        expect(result.suspected[0]?.disposition).toBe('accepted-with-review');
        expect(result.reviewedBy).toBe('ledger-reviewer');
        expect(result.ledger.size).toBe(2);

        expect(() =>
            importInvestmentTransactions(
                InvestmentLedger.empty(),
                [candidate('tx-1'), candidate('tx-2')],
                { ...options, allowSuspectedDuplicates: true },
            ),
        ).toThrow('allowSuspectedDuplicates requires reviewedBy');
    });

    it('reports a malformed candidate instead of aborting the import', () => {
        const result = importInvestmentTransactions(
            InvestmentLedger.empty(),
            [
                candidate('tx-1', { cashAmount: new Money(1_000, Currency.INR) }),
                candidate('tx-2', { date: new Date('2026-01-16T00:00:00.000Z') }),
            ],
            options,
        );

        expect(result.accepted).toHaveLength(1);
        expect(result.rejected).toHaveLength(1);
        expect(result.rejected[0]?.classification).toBe('invalid-transaction');
        expect(result.rejected[0]?.index).toBe(0);
        expect(result.rejected[0]?.reason).toMatch(/Purchase cash amount must be negative/);
    });

    it('rejects a case-variant external reference as a suspected near-duplicate by default', () => {
        const existing = InvestmentLedger.empty().append(
            purchase('tx-1', { externalReference: 'BROKER-REF-7' }),
        );
        const result = importInvestmentTransactions(
            existing,
            [candidate('tx-2', { externalReference: 'broker-ref-7' })],
            options,
        );

        expect(result.accepted).toHaveLength(0);
        expect(result.rejected).toHaveLength(1);
        expect(result.rejected[0]?.classification).toBe('suspected-near-duplicate');
        expect(result.suspected[0]?.disposition).toBe('rejected');
        expect(result.ledger.size).toBe(1);
    });

    it('accepts a near-duplicate only with the reviewed override, and rejects it within a batch', () => {
        const withinBatch = importInvestmentTransactions(
            InvestmentLedger.empty(),
            [
                candidate('tx-1', { externalReference: 'BROKER-REF-7' }),
                candidate('tx-2', { externalReference: 'broker-ref-7' }),
            ],
            options,
        );
        expect(withinBatch.accepted).toHaveLength(1);
        expect(withinBatch.rejected[0]?.classification).toBe('suspected-near-duplicate');

        const reviewed = importInvestmentTransactions(
            InvestmentLedger.empty(),
            [
                candidate('tx-1', { externalReference: 'BROKER-REF-7' }),
                candidate('tx-2', { externalReference: 'broker-ref-7' }),
            ],
            { ...options, allowSuspectedDuplicates: true, reviewedBy: 'ledger-reviewer' },
        );
        expect(reviewed.acceptedWithReview).toHaveLength(1);
        expect(reviewed.ledger.size).toBe(2);
    });

    it('requires a source name and a valid import timestamp', () => {
        expect(() =>
            importInvestmentTransactions(InvestmentLedger.empty(), [], {
                sourceName: ' ',
                importedAt,
            }),
        ).toThrow('sourceName must be a non-empty string');
        expect(() =>
            importInvestmentTransactions(InvestmentLedger.empty(), [], {
                sourceName: 'Export',
                importedAt: new Date(Number.NaN),
            }),
        ).toThrow('importedAt must be a valid Date');
    });
});
