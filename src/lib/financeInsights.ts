import type { AppData, Budget, CategoryRule, FinanceAccount, FinanceCategory, PaySchedule, Transaction } from '../types';
import { actualSpendByCategory, rolloverAmount, shiftMonth } from './budgetMath';
import { nonPayCategoryIds, paydaysIn } from './paySchedule';

// Small read-only calculations behind Finance's nudges: budget alerts, one-off purchases,
// category rules, top merchants, the month-end review, pay drift, card interest and goal pace.

export const ONE_OFF_TAG = 'one-off';
export const isOneOff = (t: Transaction) => Boolean(t.tags?.includes(ONE_OFF_TAG));

// ---- Budget alerts ----

export interface BudgetAlert {
  categoryId: string;
  name: string;
  spent: number;
  limit: number;
  pct: number;
  level: 'near' | 'over';
}

export const NEAR_LIMIT = 0.8;

/** Categories at 80%+ of this month's budget (rollover included), most-spent-first. */
export function budgetAlerts(budgets: Budget[], categories: FinanceCategory[], transactions: Transaction[], month: string): BudgetAlert[] {
  const spend = actualSpendByCategory(transactions, month);
  const out: BudgetAlert[] = [];
  for (const b of budgets) {
    if (b.month !== month || b.limit <= 0) continue;
    const limit = b.limit + rolloverAmount(b.categoryId, month, budgets, transactions);
    const spent = spend.get(b.categoryId) ?? 0;
    const pct = spent / limit;
    if (pct < NEAR_LIMIT) continue;
    const name = categories.find(c => c.id === b.categoryId)?.name ?? 'A category';
    out.push({ categoryId: b.categoryId, name, spent, limit, pct, level: spent > limit ? 'over' : 'near' });
  }
  return out.sort((a, b) => b.pct - a.pct);
}

// ---- Imports ----

/** The newest transaction date per account (nothing dated in the future). */
export function latestTransactionByAccount(transactions: Transaction[], todayIso: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const t of transactions) {
    if (!t.accountId || t.date > todayIso) continue;
    if ((map.get(t.accountId) ?? '') < t.date) map.set(t.accountId, t.date);
  }
  return map;
}

export function latestTransactionDate(transactions: Transaction[], todayIso: string): string {
  return transactions.reduce((max, t) => (t.date <= todayIso && t.date > max ? t.date : max), '');
}

// ---- Category rules ("always file anything containing X as Y") ----

export function ruleCategoryId(merchant: string, rules: CategoryRule[] | undefined, categories: FinanceCategory[], kind?: 'income' | 'expense'): string | undefined {
  if (!rules?.length) return undefined;
  const text = merchant.toLowerCase();
  // The longest match wins, so "amazon prime" beats "amazon".
  const hit = rules
    .filter(r => r.contains.trim() && text.includes(r.contains.trim().toLowerCase()))
    .sort((a, b) => b.contains.length - a.contains.length)
    .find(r => categories.some(c => c.id === r.categoryId && (!kind || c.kind === kind)));
  return hit?.categoryId;
}

/** A sensible "contains" phrase for a bank description: its first real words, ids and codes dropped. */
export function rulePhraseFor(merchant: string): string {
  // The longest run of the label's words that appears as-is in the description.
  const raw = merchant.toLowerCase();
  const words = merchantLabel(merchant).toLowerCase().split(' ');
  for (let n = words.length; n > 0; n -= 1) {
    const phrase = words.slice(0, n).join(' ');
    if (raw.includes(phrase)) return phrase;
  }
  return raw.trim().slice(0, 24);
}

// ---- Merchants ----

const NOISE = /\b(xx\d+|visa|purchase|pos|debit|credit|card|recurring|payment|ach|checkcard|tst|sq|sp|pp|paypal|ref|id|web|online|isa fee|fee|mt dda|dda|mktpl|whse)\b/gi;

/** "TST*HONEST ABES - MEAD 1234" → "Honest Abes". Good enough to group a merchant's charges. */
export function merchantLabel(merchant: string): string {
  const words = merchant
    .replace(/[*#]/g, ' ')
    .split(/\s+-|-\s+/)[0]            // "TACO INN- 84TH STREET": the part before a dash is the name
    .replace(NOISE, ' ')
    .replace(/\S*\d\S*/g, ' ')       // anything with a digit: store numbers, dates, ids
    .replace(/https?:\S*/gi, ' ')
    .replace(/[^A-Za-z&' .-]/g, ' ')
    .replace(/\s[A-Z]{2}\s*$/, ' ')    // a trailing state code: "CRETE NE"
    .split(/\s+/)
    .map(w => w.replace(/^[-.']+|[-.']+$/g, ''))
    .filter(w => w.length > 1)
    .slice(0, 3);
  if (!words.length) return merchant.trim().slice(0, 24) || 'Unknown';
  return words.map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
}

export interface MerchantRow {
  label: string;
  total: number;
  count: number;
  previous: number;
}

export function topMerchants(transactions: Transaction[], month: string, limit = 8): MerchantRow[] {
  const prev = shiftMonth(month, -1);
  const rows = new Map<string, MerchantRow>();
  for (const t of transactions) {
    if (t.type !== 'Expense' || t.transfer) continue;
    const inMonth = t.date.startsWith(month);
    if (!inMonth && !t.date.startsWith(prev)) continue;
    const label = merchantLabel(t.merchant);
    const key = label.toLowerCase().replace(/[^a-z]/g, '');
    const row = rows.get(key) ?? { label, total: 0, count: 0, previous: 0 };
    if (label.split(' ').length > row.label.split(' ').length) row.label = label; // "Sams Club" over "Samsclub"
    if (inMonth) { row.total += t.amount; row.count += 1; } else row.previous += t.amount;
    rows.set(key, row);
  }
  return [...rows.values()].filter(r => r.total > 0).sort((a, b) => b.total - a.total).slice(0, limit);
}

// ---- Kept per month, and the month-end review ----

function investingIds(accounts: FinanceAccount[]): Set<string> {
  return new Set(accounts.filter(a => a.type === 'Investment' || a.type === 'Retirement' || a.linkedTo === 'tradingJournal').map(a => a.id));
}

export interface MonthSummary {
  month: string;
  income: number;
  spent: number;
  moved: number;
  kept: number;
  oneOffs: number;
}

/** Income minus spending and money moved to investing/trading — what stayed in the bank. */
export function monthSummary(data: Pick<AppData, 'transactions' | 'financeAccounts'>, month: string): MonthSummary {
  const invest = investingIds(data.financeAccounts);
  let income = 0; let spent = 0; let moved = 0; let oneOffs = 0;
  for (const t of data.transactions) {
    if (!t.date.startsWith(month)) continue;
    if (t.type === 'Income') income += t.amount;
    else if (t.type === 'Expense') { spent += t.amount; if (isOneOff(t)) oneOffs += t.amount; }
    else if (t.type === 'Transfer' && t.transferAccountId && invest.has(t.transferAccountId)) moved += t.amount;
  }
  return { month, income, spent, moved, kept: income - spent - moved, oneOffs };
}

/**
 * What you typically keep a month: the last `months` finished months, with one-off purchases
 * added back (a one-time laptop shouldn't make every month look worse).
 */
export function typicalKept(data: Pick<AppData, 'transactions' | 'financeAccounts'>, currentMonth: string, months = 6): number {
  const firstTx = data.transactions.reduce((min, t) => (!min || t.date < min ? t.date : min), '');
  const list: MonthSummary[] = [];
  for (let i = 1; i <= months; i += 1) {
    const m = shiftMonth(currentMonth, -i);
    if (firstTx && m < firstTx.slice(0, 7)) break;
    list.push(monthSummary(data, m));
  }
  if (!list.length) return 0;
  return list.reduce((s, m) => s + m.kept + m.oneOffs, 0) / list.length;
}

export interface MonthReview extends MonthSummary {
  over: { name: string; spent: number; limit: number }[];
  under: number;
  topCategory?: { name: string; spent: number };
}

export function monthReview(data: Pick<AppData, 'transactions' | 'financeAccounts' | 'budgets' | 'financeCategories'>, month: string): MonthReview {
  const summary = monthSummary(data, month);
  const spend = actualSpendByCategory(data.transactions, month);
  const over: MonthReview['over'] = [];
  let under = 0;
  for (const b of data.budgets) {
    if (b.month !== month || b.limit <= 0) continue;
    const spent = spend.get(b.categoryId) ?? 0;
    const name = data.financeCategories.find(c => c.id === b.categoryId)?.name ?? 'A category';
    if (spent > b.limit) over.push({ name, spent, limit: b.limit });
    else under += 1;
  }
  let topCategory: MonthReview['topCategory'];
  for (const [id, spent] of spend) {
    if (!topCategory || spent > topCategory.spent) topCategory = { name: data.financeCategories.find(c => c.id === id)?.name ?? 'Uncategorized', spent };
  }
  return { ...summary, over: over.sort((a, b) => (b.spent - b.limit) - (a.spent - a.limit)), under, topCategory };
}

// ---- Pay drift ----

/** When recent paychecks consistently differ from the schedule's amount: the amount they average. */
export function paycheckDrift(schedule: PaySchedule, transactions: Transaction[], categories: FinanceCategory[], todayIso: string): { average: number; count: number } | null {
  if (schedule.amount <= 0) return null;
  const from = new Date(`${todayIso}T12:00:00`); from.setDate(from.getDate() - 120);
  const fromIso = from.toISOString().slice(0, 10);
  const received = paydaysIn([schedule], fromIso, todayIso, transactions, todayIso, nonPayCategoryIds(categories))
    .filter(p => p.state === 'received' && p.transaction)
    .slice(-4);
  if (received.length < 2) return null;
  const amounts = received.map(p => p.transaction!.amount);
  const average = Math.round((amounts.reduce((s, a) => s + a, 0) / amounts.length) * 100) / 100;
  // Every check on the same side of the schedule, and the gap worth mentioning.
  const allAbove = amounts.every(a => a > schedule.amount);
  const allBelow = amounts.every(a => a < schedule.amount);
  const gap = Math.abs(average - schedule.amount);
  if (!(allAbove || allBelow) || gap < Math.max(10, schedule.amount * 0.01)) return null;
  return { average, count: amounts.length };
}

// ---- Credit card interest ----

export function monthlyInterest(balance: number, apr: number): number {
  return balance > 0 && apr > 0 ? balance * (apr / 100 / 12) : 0;
}

/** Paying a fixed amount each month: how long until it's gone, and the interest on the way. */
export function payoffPlan(balance: number, apr: number, payment: number): { months: number; interest: number } | null {
  if (balance <= 0) return { months: 0, interest: 0 };
  const rate = apr / 100 / 12;
  if (payment <= balance * rate + 0.005) return null; // never paid off
  let left = balance; let interest = 0; let months = 0;
  while (left > 0.005 && months < 600) {
    const i = left * rate;
    interest += i;
    left = left + i - payment;
    months += 1;
  }
  return { months, interest };
}
