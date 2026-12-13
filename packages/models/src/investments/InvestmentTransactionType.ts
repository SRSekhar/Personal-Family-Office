/**
 * Investment transaction types for the append-only ledger.
 *
 * Mission 9 S7: Transfer, Deposit and Withdrawal are first-class types.
 * Transfer moves lots between two investment accounts of the same
 * currency at their existing unit costs and books NO realised gain in
 * either FIFO; Deposit/Withdrawal are cash-only account funding events
 * with no instrument. There is deliberately no `Other` type: an event
 * that fits none of these nine types must not be recorded.
 */
export enum InvestmentTransactionType {
    Purchase = 'Purchase',
    Sale = 'Sale',
    Dividend = 'Dividend',
    Interest = 'Interest',
    Fee = 'Fee',
    Tax = 'Tax',
    Transfer = 'Transfer',
    Deposit = 'Deposit',
    Withdrawal = 'Withdrawal',
}
