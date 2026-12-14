import type { FinanceAccount, Transaction } from '../types';

// A credit card's statement payment: what's due and when (typed in from the statement), and
// whether the imported transactions show it paid. The payment itself is a transfer — the
// purchases were already counted as spending — so this is a reminder, never spending.

const DAY = 86_400_000;
const PAID_BEFORE_DAYS = 14;  // paying early counts
const PAID_AFTER_DAYS = 7;    // …as does a payment that posts a few days late
const POST_LAG_DAYS = 3;
const CARD_PAYMENT_PATTERN = /crcardpmt|credit card payment|card pmt|autopay payment/i;

export type CardPaymentState = 'upcoming' | 'paid' | 'missed' | 'pending';

export interface CardPayment {
  account: FinanceAccount;
  amount: number;
  due: string;
  state: CardPaymentState;
  /** The statement hasn't been entered yet; `amount` is the app's estimate. */
  estimated?: boolean;
}

// A statement usually closes about 25 days before its payment is due.
export const CLOSE_BEFORE_DUE_DAYS = 25;
const isoOf = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/** The same day of the next month (the 31st becomes the last day of a shorter month). */
export function nextMonthlyDue(due: string, dayOfMonth = Number(due.slice(8, 10))): string {
  const [y, m] = due.split('-').map(Number);
  const year = m === 12 ? y + 1 : y;
  const month = m === 12 ? 1 : m + 1;
  const last = new Date(year, month, 0).getDate();
  return `${year}-${String(month).padStart(2, '0')}-${String(Math.min(dayOfMonth, last)).padStart(2, '0')}`;
}

export function statementCloseFor(due: string): string {
  return isoOf(toTime(due) - CLOSE_BEFORE_DUE_DAYS * DAY);
}

/**
 * What the card owed at the end of a given day: its tracked balance now, with anything after
 * that day taken back out (charges after it subtracted, payments after it added back).
 * `card.balance` must be the live balance (newer transactions already applied).
 */
export function balanceOn(card: FinanceAccount, transactions: Transaction[], iso: string): number {
  let later = 0;
  for (const t of transactions) {
    if (t.date <= iso) continue;
    if (t.type === 'Transfer' && t.transferAccountId) {
      if (t.balanceApplied) continue;
      if (t.transferAccountId === card.id && t.accountId !== card.id) later -= t.amount;
      else if (t.accountId === card.id && t.transferAccountId !== card.id) later += t.amount;
      continue;
    }
    if (t.accountId !== card.id) continue;
    if (t.type === 'Expense') later += t.amount;
    else if (t.type === 'Income') later -= t.amount;
  }
  return Math.round((card.balance - later) * 100) / 100;
}

/** An estimate of the statement due on the card's current due date: what it owed when that statement closed. */
export function estimateStatement(card: FinanceAccount, transactions: Transaction[], todayIso: string): { amount: number; close: string } {
  const close = card.paymentDueDate ? statementCloseFor(card.paymentDueDate) : todayIso;
  return { amount: Math.max(0, balanceOn(card, transactions, close < todayIso ? close : todayIso)), close };
}

/**
 * Moves a card on to its next statement once the current one's due date has passed and the
 * payment showed up (or you said it was paid): next month's due date, and the new statement
 * waiting to be entered. Returns the change to make, or null if there's nothing to do.
 */
export function rollStatementForward(card: FinanceAccount, transactions: Transaction[], todayIso: string, confirmedPaid = false): Partial<FinanceAccount> | null {
  if (card.type !== 'Credit Card' || card.status === 'Closed' || !card.paymentDueDate) return null;
  let statement = card.statementBalance;
  if (card.statementPending && !confirmedPaid) {
    // A statement never typed in, but its payment already went out: the payment is the amount.
    const payment = paymentFor(card, transactions, card.paymentDueDate);
    if (!payment) return null;
    // Paid early: fill it in now, and move on once the due date passes like any paid statement.
    if (card.paymentDueDate >= todayIso) return { statementBalance: payment.amount, statementPending: false };
    statement = payment.amount;
  } else if (card.paymentDueDate >= todayIso) return null;
  if (!confirmedPaid && !card.statementPending && card.statementBalance) {
    // An unpaid statement stays put, so a missed payment is still flagged instead of moving on quietly.
    if (cardPayment(card, transactions, todayIso)?.state !== 'paid') return null;
  }
  const day = Number(card.paymentDueDate.slice(8, 10));
  let due = nextMonthlyDue(card.paymentDueDate, day);
  while (due < todayIso) due = nextMonthlyDue(due, day);
  return {
    paymentDueDate: due,
    statementBalance: undefined,
    statementPending: true,
    lastStatement: statement ? { balance: statement, due: card.paymentDueDate } : card.lastStatement
  };
}

/** The payment toward this card around a due date (paying early or a few days late counts); the largest if several. */
function paymentFor(card: FinanceAccount, transactions: Transaction[], due: string): Transaction | undefined {
  const dueAt = toTime(due);
  return transactions
    .filter(t => {
      const at = toTime(t.date);
      return at >= dueAt - PAID_BEFORE_DAYS * DAY && at <= dueAt + PAID_AFTER_DAYS * DAY && isPaymentTo(card, t);
    })
    .sort((a, b) => b.amount - a.amount)[0];
}

const toTime = (iso: string) => new Date(`${iso}T12:00:00`).getTime();

function isPaymentTo(card: FinanceAccount, t: Transaction): boolean {
  if (t.type === 'Transfer' && t.transferAccountId === card.id) return true;
  if (t.accountId === card.id && t.type !== 'Expense') return true;
  return t.type === 'Transfer' && !t.transferAccountId && CARD_PAYMENT_PATTERN.test(t.merchant);
}

export function cardPayment(card: FinanceAccount, transactions: Transaction[], todayIso: string): CardPayment | null {
  if (card.type !== 'Credit Card' || card.status === 'Closed') return null;
  if (!card.paymentDueDate) return null;
  // A statement that hasn't been entered yet still shows, at the app's estimate.
  let amount = card.statementBalance ?? 0;
  let estimated = false;
  if (!(amount > 0)) {
    if (!card.statementPending) return null;
    amount = estimateStatement(card, transactions, todayIso).amount;
    estimated = true;
    if (!(amount > 0)) return null;
  }
  const due = card.paymentDueDate;
  const dueAt = toTime(due);
  const paid = Boolean(paymentFor(card, transactions, due));
  let state: CardPaymentState;
  if (paid) state = 'paid';
  else if (due >= todayIso) state = 'upcoming';
  else {
    const newest = transactions.reduce((max, t) => (t.date > max ? t.date : max), '');
    state = newest && toTime(newest) >= dueAt + POST_LAG_DAYS * DAY ? 'missed' : 'pending';
  }
  return { account: card, amount, due, state, estimated };
}

export function cardPayments(accounts: FinanceAccount[], transactions: Transaction[], todayIso: string): CardPayment[] {
  return accounts.map(a => cardPayment(a, transactions, todayIso)).filter((p): p is CardPayment => p !== null);
}
