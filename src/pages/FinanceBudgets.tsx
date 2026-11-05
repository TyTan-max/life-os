import { Fragment, useEffect, useMemo, useState } from 'react';
import { ArrowRight, ChevronDown, ChevronLeft, ChevronRight, DollarSign, GripVertical, Lock, LockOpen, Pencil, Wand2, X } from 'lucide-react';
import { useStore, newRecord } from '../store';
import { Card, Kpi, formatCurrency, formatDate, Modal, MoneyInput } from '../components/UI';
import { DatePicker } from '../components/DatePicker';
import { NumberCell } from '../components/GridCells';
import { SortableTh, toggleSort } from '../components/SortableTh';
import type { SortState } from '../components/SortableTh';
import { MonthYearPicker } from '../components/MonthYearPicker';
import { BudgetMonthNotes, MonthReviewCard, PayDriftNotes, TopMerchantsCard } from '../components/FinanceInsights';
import { isOneOff } from '../lib/financeInsights';
import { isLiabilityAccount } from './FinanceAccounts';
import { FinanceLedger } from './FinanceLedger';
import type { LedgerTab } from './FinanceLedger';
import { IMPORT_REQUEST_EVENT } from '../lib/importRequest';
import { isBackFromTrading, linkedTradingAccount } from '../lib/trading';
import { nonPayCategoryIds, paydaysIn, PAY_FREQUENCIES, SIDE_HUSTLE_CATEGORY } from '../lib/paySchedule';
import type { Payday } from '../lib/paySchedule';
import {
  actualSpendByCategory, billMonthlyEquivalent, formatMonthLabel, monthKey, monthlyIncome,
  rolloverAmount, shiftMonth, suggest502030
} from '../lib/budgetMath';
import { billActiveDueDates, isBillPaused, notStartedYet } from '../lib/cashFlowForecast';
import type { Bill, Budget, BudgetGroup, FinanceCategory, FinanceGoal, PaySchedule } from '../types';

type BudgetViewMode = 'month' | 'year';

interface ExpenseRow {
  budget: Budget | null;
  categoryId: string;
  category: FinanceCategory | undefined;
  rollover: number;
  effectiveLimit: number;
  spent: number;
}

function requiredMonthlyContribution(goal: FinanceGoal): number {
  if (!goal.targetDate) return 0;
  const months = Math.max(1, Math.round((new Date(`${goal.targetDate}T12:00:00`).getTime() - Date.now()) / (1000 * 60 * 60 * 24 * 30.44)));
  return Math.max(0, (goal.targetAmount - goal.currentAmount) / months);
}

interface TrendPoint { label: string; value: number; }

// Catmull-Rom-to-Bezier smoothing so the line curves gently through each point
// instead of the sharp corners a plain polyline would give.
function smoothPath(coords: { x: number; y: number }[]): string {
  if (coords.length < 2) return '';
  if (coords.length === 2) return `M ${coords[0].x} ${coords[0].y} L ${coords[1].x} ${coords[1].y}`;
  let d = `M ${coords[0].x} ${coords[0].y}`;
  for (let i = 0; i < coords.length - 1; i++) {
    const p0 = coords[i - 1] ?? coords[i];
    const p1 = coords[i];
    const p2 = coords[i + 1];
    const p3 = coords[i + 2] ?? p2;
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${c1x} ${c1y}, ${c2x} ${c2y}, ${p2.x} ${p2.y}`;
  }
  return d;
}

function TrendAreaChart({ points, partialLast = false }: { points: TrendPoint[]; partialLast?: boolean }) {
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  if (points.length < 2) {
    return <p className="muted empty-state">Not enough history yet — log transactions across a couple of months to see a trend.</p>;
  }

  const values = points.map(p => p.value);
  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  // Pad around the actual variance instead of forcing the axis to include $0 —
  // clamping to zero flattened the line whenever every value sat far from it.
  const pad = (rawMax - rawMin) * 0.15 || Math.max(Math.abs(rawMax), 1) * 0.15;
  const min = rawMin - pad;
  const max = rawMax + pad;
  const range = max - min || 1;
  const n = points.length;
  const coords = points.map((p, i) => ({ x: (i / (n - 1)) * 100, y: 6 + (1 - (p.value - min) / range) * 88 }));
  const linePath = smoothPath(coords);
  const areaPath = `${linePath} L ${coords[n - 1].x} 100 L ${coords[0].x} 100 Z`;
  // An unfinished month draws its last stretch dashed: it isn't comparable to the full ones yet.
  const solidPath = partialLast ? smoothPath(coords.slice(0, -1)) : linePath;
  const lastA = coords[n - 2]; const lastB = coords[n - 1];
  const hovered = hoverIndex != null ? coords[hoverIndex] : null;
  const hoveredPoint = hoverIndex != null ? points[hoverIndex] : null;
  const showZeroLine = min < 0 && max > 0;
  const zeroY = 6 + (1 - (0 - min) / range) * 88;

  const handleMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * 100;
    const idx = Math.round((relX / 100) * (n - 1));
    setHoverIndex(Math.max(0, Math.min(n - 1, idx)));
  };

  return (
    <div className="trend-chart">
      <div className="trend-chart-canvas" onMouseMove={handleMove} onMouseLeave={() => setHoverIndex(null)}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none">
          <defs>
            <linearGradient id="trendFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.32" />
              <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={areaPath} className="trend-area-fill" />
          {showZeroLine && <line x1="0" y1={zeroY} x2="100" y2={zeroY} className="trend-zero-line" />}
          <path d={solidPath} fill="none" className="trend-line" />
          {partialLast && <line x1={lastA.x} y1={lastA.y} x2={lastB.x} y2={lastB.y} className="trend-line trend-line-partial" />}
          {hovered && <line x1={hovered.x} y1="0" x2={hovered.x} y2="100" className="trend-crosshair" />}
        </svg>
        {hovered && <div className="trend-dot" style={{ left: `${hovered.x}%`, top: `${hovered.y}%` }} />}
        {hovered && hoveredPoint && (
          <div className="trend-tooltip" style={{ left: `${hovered.x}%`, top: `${hovered.y}%` }}>
            <b className={hoveredPoint.value >= 0 ? 'positive' : 'negative'}>{formatCurrency(hoveredPoint.value)}</b>
            <span>{hoveredPoint.label}{partialLast && hoverIndex === n - 1 ? ' (so far)' : ''}</span>
          </div>
        )}
      </div>
      <div className="trend-chart-labels">
        {points.map((p, i) => <span key={i} className={hoverIndex === i ? 'active' : ''}>{p.label}</span>)}
      </div>
    </div>
  );
}

interface WaterfallItem { label: string; value: number; color: string; }

// Each bar floats from the running cumulative total to the next, cascading left-to-right,
// so the reader can see both each category's individual size and its contribution to the total.
function HorizontalWaterfallChart({ items, total, totalLabel }: { items: WaterfallItem[]; total: number; totalLabel: string }) {
  const scale = total || 1;
  let cumulative = 0;
  const rows = items.map(it => {
    const start = cumulative;
    cumulative += it.value;
    return { ...it, start, end: cumulative };
  });

  return (
    <div className="waterfall-chart">
      {rows.map(r => (
        <div className="waterfall-row" key={r.label}>
          <span className="waterfall-label" title={r.label}>{r.label}</span>
          <div className="waterfall-track">
            <div
              className="waterfall-bar"
              style={{ left: `${(r.start / scale) * 100}%`, width: `${Math.max(0, ((r.end - r.start) / scale) * 100)}%`, background: r.color }}
            />
          </div>
          <span className="waterfall-value">{formatCurrency(r.value)}</span>
        </div>
      ))}
      <div className="waterfall-row waterfall-row-total">
        <span className="waterfall-label">{totalLabel}</span>
        <div className="waterfall-track">
          <div className="waterfall-bar waterfall-bar-total" style={{ left: '0%', width: '100%' }} />
        </div>
        <span className="waterfall-value">{formatCurrency(total)}</span>
      </div>
    </div>
  );
}

export function FinanceBudgets({ hideLedger = false }: { hideLedger?: boolean } = {}) {
  const { data, upsert, remove, updateSettings } = useStore();
  const [month, setMonth] = useState(monthKey());
  const [viewMode, setViewMode] = useState<BudgetViewMode>('month');
  const { budgets, financeCategories: categories, transactions } = data;

  // Every date is stored "YYYY-MM-DD", so a 7-char period ("YYYY-MM") matches one month via
  // `.startsWith` exactly like today, and a bare 4-char period ("YYYY") matches every date in
  // that year the same way — letting almost all the existing month-scoped math work unchanged
  // for the year view just by swapping which period string gets passed in.
  const year = month.slice(0, 4);
  const period = viewMode === 'year' ? year : month;

  const actual = useMemo(() => actualSpendByCategory(transactions, period), [transactions, period]);
  const income = useMemo(() => monthlyIncome(transactions, period), [transactions, period]);

  // Month view: one row per Budget record for the selected month, rollover included, PLUS a
  // zero-planned row for any category with real Expense spend this month that never got a
  // budget set up — otherwise that spend was invisible on Expenses Summary (and silently
  // excluded from "Actual Spent"/Cash Flow's "Expenses") just because no budget existed for it.
  // Year view: most categories only ever get one Budget record entered and expect it to
  // represent an ongoing monthly rate, so each category's Budget figure is that rate ×12 (the
  // record for the currently selected month if one exists there, else its most recent record
  // from any month) rather than a literal sum of whichever months happen to have a record —
  // matching how Bills/Subscriptions already annualize in Year view. Rollover is a month-to-month
  // carryover concept that doesn't apply to an annualized rate, so it's left at 0 here.
  const rows = useMemo((): ExpenseRow[] => {
    if (viewMode === 'month') {
      // Starts from every expense category (not just ones with a Budget record or spend) so a
      // budget can be manually set for any of them — a brand new, untouched category included.
      // "Hide $0 categories" (spend-based, on by default) keeps this from cluttering the view.
      const monthBudgets = budgets.filter(b => b.month === month);
      const budgetRows = categories
        .filter(c => c.kind === 'expense')
        .map(category => {
          const b = monthBudgets.find(x => x.categoryId === category.id) ?? null;
          const rollover = b ? rolloverAmount(category.id, month, budgets, transactions) : 0;
          const effectiveLimit = b ? b.limit + rollover : 0;
          const spent = actual.get(category.id) ?? 0;
          return { budget: b as Budget | null, categoryId: category.id, category, rollover, effectiveLimit, spent };
        });
      // A category deleted since a transaction was recorded under it still needs its real spend
      // to show up somewhere — surfaced as "Uncategorized" the same way unbudgeted spend is.
      const coveredIds = new Set(budgetRows.map(r => r.categoryId));
      const staleSpendRows = Array.from(actual.entries())
        .filter(([categoryId]) => !coveredIds.has(categoryId))
        .map(([categoryId, spent]) => ({
          budget: null, categoryId, category: undefined, rollover: 0, effectiveLimit: 0, spent
        }));
      return [...budgetRows, ...staleSpendRows]
        .sort((a, b) => (a.category?.name ?? '').localeCompare(b.category?.name ?? ''));
    }
    // Only budgets belonging to a category that still exists — otherwise a category deleted
    // long ago keeps resurfacing here forever as a $0-actual "Uncategorized" ghost row, since its
    // old Budget records never get cleaned up. A deleted category's real spend (if any
    // transaction still references it) is preserved via the actual.keys() below, same as the
    // Month view's unbudgeted-but-spent fallback.
    const categoryIds = new Set<string>();
    for (const b of budgets) {
      if (categories.some(c => c.id === b.categoryId)) categoryIds.add(b.categoryId);
    }
    for (const categoryId of actual.keys()) categoryIds.add(categoryId);
    return Array.from(categoryIds)
      .map(categoryId => {
        const categoryBudgets = budgets.filter(b => b.categoryId === categoryId);
        const base = categoryBudgets.find(b => b.month === month)
          ?? categoryBudgets.slice().sort((a, b) => b.month.localeCompare(a.month))[0]
          ?? null;
        const category = categories.find(c => c.id === categoryId);
        const spent = actual.get(categoryId) ?? 0;
        return { budget: base, categoryId, category, rollover: 0, effectiveLimit: base ? base.limit * 12 : 0, spent };
      })
      .sort((a, b) => (a.category?.name ?? '').localeCompare(b.category?.name ?? ''));
  }, [budgets, month, year, viewMode, categories, transactions, actual]);

  const totalPlanned = rows.reduce((s, r) => s + r.effectiveLimit, 0);
  // Excludes the zero-planned rows added for categories that have real spend but were never
  // actually budgeted — those shouldn't count toward "N categories budgeted".
  const budgetedRowCount = rows.filter(r => r.budget != null).length;
  const totalActual = rows.reduce((s, r) => s + r.spent, 0);
  const remaining = totalPlanned - totalActual;

  const [trendRange, setTrendRange] = useState<6 | 12>(6);
  // Money moved out to investment, retirement or the linked trading account — not spending, but
  // no longer available either, so "left over" and "kept" subtract it.
  const investingAccountIds = useMemo(
    () => new Set(data.financeAccounts.filter(a => a.type === 'Investment' || a.type === 'Retirement' || a.linkedTo === 'tradingJournal').map(a => a.id)),
    [data.financeAccounts]
  );
  const tradingAccountId = linkedTradingAccount(data.financeAccounts)?.id;
  const cashFlowTrend = useMemo(() => {
    const months: string[] = [];
    for (let i = trendRange - 1; i >= 0; i--) months.push(shiftMonth(month, -i));
    return months.map(m => {
      const inc = monthlyIncome(transactions, m);
      const exp = transactions
        .filter(t => t.type === 'Expense' && t.date.startsWith(m))
        .reduce((s, t) => s + t.amount, 0);
      // "Kept": what stayed in the bank — money moved to investing/trading is gone from here
      // (trading can be lost entirely); money back from trading counts again once it lands.
      const moved = transactions
        .filter(t => t.type === 'Transfer' && t.date.startsWith(m) && t.transferAccountId && investingAccountIds.has(t.transferAccountId))
        .reduce((s, t) => s + t.amount, 0);
      const back = transactions
        .filter(t => t.date.startsWith(m) && isBackFromTrading(t, tradingAccountId))
        .reduce((s, t) => s + t.amount, 0);
      return { key: m, label: formatMonthLabel(m).replace(/ \d{4}$/, ''), value: inc - exp - moved + back };
    });
  }, [month, trendRange, transactions, investingAccountIds, tradingAccountId]);
  // The month in progress isn't comparable to finished ones — leave it out of the average and
  // the month-over-month change until it's over.
  const trendPartial = month >= monthKey(); // this month, or a future one
  const trendComplete = cashFlowTrend.filter(p => p.key < monthKey());
  // One-off purchases are added back for the average, so one big buy doesn't drag "typical" down.
  const oneOffByMonth = useMemo(() => {
    const map = new Map<string, number>();
    for (const t of transactions) if (t.type === 'Expense' && isOneOff(t)) map.set(t.date.slice(0, 7), (map.get(t.date.slice(0, 7)) ?? 0) + t.amount);
    return map;
  }, [transactions]);
  const trendAvg = trendComplete.length ? trendComplete.reduce((s, p) => s + p.value + (oneOffByMonth.get(p.key) ?? 0), 0) / trendComplete.length : 0;
  const trendCurrent = cashFlowTrend[cashFlowTrend.length - 1]?.value ?? 0;
  const trendPrev = cashFlowTrend[cashFlowTrend.length - 2]?.value;
  const trendDelta = trendPrev != null && !trendPartial ? trendCurrent - trendPrev : null;

  // Expenses Summary rolls categories up by budgetGroup so a dozen near-identical 50/30/20
  // placeholder rows collapse into a couple of totals; expand a group to see individual categories.
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const [hideZeroActual, setHideZeroActual] = useState(true);
  const [showBudgetGroups, setShowBudgetGroups] = useState(false);
  const [showEditBudgets, setShowEditBudgets] = useState(false);
  // Same order as the Category menu (e.g. "Manage categories" on Transactions/Bills) — the
  // user's own drag-reorder via `order`, not alphabetical — so this list lines up with where
  // each category actually sits everywhere else, instead of jumping around to A-Z.
  const expenseCategories = useMemo(
    () => data.financeCategories.filter(c => c.kind === 'expense').slice().sort((a, b) => (a.order ?? 9999) - (b.order ?? 9999)),
    [data.financeCategories]
  );
  const setCategoryBudgetGroup = (categoryId: string, group: BudgetGroup | '') => {
    const category = data.financeCategories.find(c => c.id === categoryId);
    if (!category) return;
    void upsert('financeCategories', { ...category, budgetGroup: group || undefined });
  };
  const toggleGroup = (key: string) => {
    setExpandedGroups(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };
  const expenseGroups = useMemo(() => {
    const order: { key: string; label: string }[] = [
      { key: 'Needs', label: 'Needs' },
      { key: 'Wants', label: 'Wants' },
      { key: 'Other', label: 'Uncategorized' }
    ];
    const byGroup = new Map<string, typeof rows>();
    for (const r of rows) {
      const key = r.category?.budgetGroup ?? 'Other';
      if (!byGroup.has(key)) byGroup.set(key, []);
      byGroup.get(key)!.push(r);
    }
    return order
      .filter(g => byGroup.has(g.key))
      .map(g => {
        const groupRows = byGroup.get(g.key)!.slice().sort((a, b) => (a.category?.order ?? 9999) - (b.category?.order ?? 9999));
        return {
          key: g.key,
          label: g.label,
          rows: groupRows,
          totalBudget: groupRows.reduce((s, r) => s + r.effectiveLimit, 0),
          totalActual: groupRows.reduce((s, r) => s + r.spent, 0)
        };
      });
  }, [rows]);

  const monthlyDebtMinimums = useMemo(() => data.financeAccounts
    .filter(a => a.status !== 'Closed' && isLiabilityAccount(a.type))
    .reduce((s, a) => s + (a.minimumPayment ?? 0), 0),
  [data.financeAccounts]);
  const debtAccountsBase = useMemo(() => data.financeAccounts
    .filter(a => a.status !== 'Closed' && isLiabilityAccount(a.type)),
  [data.financeAccounts]);
  const [debtSort, setDebtSort] = useState<SortState<'name' | 'balance' | 'minPayment' | 'apr'>>({ key: 'balance', dir: 'desc' });
  const debtAccounts = useMemo(() => {
    const list = debtAccountsBase.slice();
    list.sort((a, b) => {
      let cmp = 0;
      if (debtSort.key === 'name') cmp = a.name.localeCompare(b.name);
      else if (debtSort.key === 'balance') cmp = a.balance - b.balance;
      else if (debtSort.key === 'minPayment') cmp = (a.minimumPayment ?? 0) - (b.minimumPayment ?? 0);
      else cmp = (a.interestRate ?? 0) - (b.interestRate ?? 0);
      return debtSort.dir === 'asc' ? cmp : -cmp;
    });
    return list;
  }, [debtAccountsBase, debtSort]);

  const movedToInvesting = useMemo(() => transactions
    .filter(t => t.type === 'Transfer' && t.date.startsWith(period) && t.transferAccountId && investingAccountIds.has(t.transferAccountId))
    .reduce((s, t) => s + t.amount, 0),
  [transactions, period, investingAccountIds]);
  const backFromTrading = useMemo(() => transactions
    .filter(t => t.date.startsWith(period) && isBackFromTrading(t, tradingAccountId))
    .reduce((s, t) => s + t.amount, 0),
  [transactions, period, tradingAccountId]);

  // The Budgets page's ledger tabs, opened from the summary cards' "Open →" links.
  const [ledgerTab, setLedgerTab] = useState<LedgerTab>('Transactions');
  // An import request (stale-data banner) needs the Transactions grid showing to open its dialog.
  useEffect(() => {
    const onRequest = () => setLedgerTab('Transactions');
    window.addEventListener(IMPORT_REQUEST_EVENT, onRequest);
    return () => window.removeEventListener(IMPORT_REQUEST_EVENT, onRequest);
  }, []);
  const openLedger = (tab: LedgerTab) => {
    setLedgerTab(tab);
    requestAnimationFrame(() => document.getElementById('finance-ledger')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };
  const ledgerLink = (tab: LedgerTab) => hideLedger ? null : (
    <button type="button" className="text-btn" onClick={() => openLedger(tab)}>Open <ArrowRight size={14} /></button>
  );

  const upcomingBillsBase = useMemo(
    () => data.bills.filter(b => (b.kind ?? 'Bill') === 'Bill').sort((a, b) => a.nextDue.localeCompare(b.nextDue)).slice(0, 8),
    [data.bills]
  );
  const upcomingSubscriptionsBase = useMemo(
    () => data.bills.filter(b => b.kind === 'Subscription').sort((a, b) => a.nextDue.localeCompare(b.nextDue)).slice(0, 8),
    [data.bills]
  );
  const todayIso = new Date().toLocaleDateString('en-CA');
  const pausedNow = (b: Bill) => isBillPaused(b, todayIso);
  const billsOnlyTotal = upcomingBillsBase.filter(b => !pausedNow(b)).reduce((s, b) => s + b.amount, 0);
  const startsLater = (b: Bill) => notStartedYet(b, todayIso);
  const subscriptionsTotal = upcomingSubscriptionsBase.filter(b => !pausedNow(b) && !startsLater(b)).reduce((s, b) => s + b.amount, 0);

  const monthExpenseTransactions = useMemo(
    () => transactions.filter(t => t.type === 'Expense' && t.date.startsWith(month)),
    [transactions, month]
  );
  const normalizeBillName = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

  // Month view: only bills/subscriptions actually due in the month being viewed (same due-date
  // logic as the Finance calendar), each time it's due, minus charges already posted this month.
  // A quarterly or yearly subscription only counts in the month it actually charges.
  const monthRangeStart = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1, 0, 0, 0);
  const monthRangeEnd = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0, 23, 59, 59);
  const paidChargesFor = (b: Bill) => {
    const billName = normalizeBillName(b.name);
    if (!billName) return 0;
    const tolerance = Math.max(3, b.amount * 0.15);
    return monthExpenseTransactions.filter(t => {
      const merchantName = normalizeBillName(t.merchant);
      return merchantName && (merchantName.includes(billName) || billName.includes(merchantName)) && Math.abs(t.amount - b.amount) <= tolerance;
    }).length;
  };
  const dueThisMonth = data.bills.map(b => {
    const due = billActiveDueDates(b, monthRangeStart, monthRangeEnd).length;
    const paid = Math.min(due, paidChargesFor(b));
    return { bill: b, due, paid, stillToPay: due - paid };
  }).filter(x => x.due > 0);
  const billsExcludedFromCashFlow = dueThisMonth.filter(x => x.paid > 0).map(x => x.bill);
  const billsSummaryTotalForCashFlow = dueThisMonth.reduce((s, x) => s + x.bill.amount * x.stillToPay, 0);

  // Year view's Cash Flow Summary can't reuse the month math above as-is: "next 8 upcoming" and
  // the already-posted-as-a-transaction exclusion are both month-scoped ideas that don't translate
  // cleanly across 12 months. Instead every tracked bill/subscription's frequency-adjusted monthly
  // equivalent is annualized (×12) — a forecast, not a literal sum of the year's transactions, and
  // without the double-count guard the month view has.
  const annualBillsOnlyTotal = useMemo(
    () => data.bills.filter(b => (b.kind ?? 'Bill') === 'Bill' && !(b.paused && !b.pausedUntil)).reduce((s, b) => s + billMonthlyEquivalent(b) * 12, 0),
    [data.bills]
  );
  const annualSubscriptionsTotal = useMemo(
    () => data.bills.filter(b => b.kind === 'Subscription' && !(b.paused && !b.pausedUntil)).reduce((s, b) => s + billMonthlyEquivalent(b) * 12, 0),
    [data.bills]
  );
  const annualBillsTotal = annualBillsOnlyTotal + annualSubscriptionsTotal;
  const cashFlowBillsTotal = viewMode === 'year' ? annualBillsTotal : billsSummaryTotalForCashFlow;

  // In Year view each row shows what that bill/subscription actually costs across the year
  // (frequency-adjusted monthly equivalent × 12) instead of its single per-occurrence amount —
  // the Month view's Bills/Subscriptions tabs already show the per-occurrence amount, so the
  // year view showing yearly figures per item (not just an aggregate total) is what's new here.
  const recurringDisplayAmount = (b: Bill) => (viewMode === 'year' ? billMonthlyEquivalent(b) * 12 : b.amount);
  const sortRecurring = (list: typeof upcomingBillsBase, sort: SortState<'name' | 'due' | 'amount'>) => {
    const next = list.slice();
    next.sort((a, b) => {
      let cmp = 0;
      if (sort.key === 'name') cmp = a.name.localeCompare(b.name);
      else if (sort.key === 'due') cmp = a.nextDue.localeCompare(b.nextDue);
      else cmp = recurringDisplayAmount(a) - recurringDisplayAmount(b);
      return sort.dir === 'asc' ? cmp : -cmp;
    });
    return next;
  };
  const [billsSort, setBillsSort] = useState<SortState<'name' | 'due' | 'amount'>>({ key: 'due', dir: 'asc' });
  const upcomingBills = useMemo(() => sortRecurring(upcomingBillsBase, billsSort), [upcomingBillsBase, billsSort, viewMode]);
  const [subsSort, setSubsSort] = useState<SortState<'name' | 'due' | 'amount'>>({ key: 'due', dir: 'asc' });
  const upcomingSubscriptions = useMemo(() => sortRecurring(upcomingSubscriptionsBase, subsSort), [upcomingSubscriptionsBase, subsSort, viewMode]);

  const savingsMonthlyTotal = data.financeGoals.reduce((s, g) => s + requiredMonthlyContribution(g), 0);
  const cashFlowDebtsTotal = viewMode === 'year' ? monthlyDebtMinimums * 12 : monthlyDebtMinimums;
  const cashFlowSavingsTotal = viewMode === 'year' ? savingsMonthlyTotal * 12 : savingsMonthlyTotal;

  // Cash Flow Summary is derived entirely from the worksheet panels below it, so the two always agree:
  // Income Summary → Income, Bills Summary → Bills, Expenses Summary → Expenses,
  // Debt Payments → Debts, Savings → Savings (required monthly contribution across goals). In year
  // view Bills/Debts/Savings are all ×12 annualized forecasts rather than literal period sums.
  const totalCashLeftOver = income - cashFlowBillsTotal - totalActual - cashFlowDebtsTotal - cashFlowSavingsTotal - movedToInvesting + backFromTrading;

  // Waterfall only maps Expenses (never mixed with Income/Bills/Debts/Savings) so its total
  // bar always matches what it visually represents — top categories by spend, rest bucketed.
  const expenseBreakdownSorted = rows.filter(r => r.spent > 0).slice().sort((a, b) => b.spent - a.spent);
  const expenseBreakdownTop = expenseBreakdownSorted.slice(0, 6);
  const expenseBreakdownRestTotal = expenseBreakdownSorted.slice(6).reduce((s, r) => s + r.spent, 0);
  const expenseBreakdownSlices: WaterfallItem[] = [
    ...expenseBreakdownTop.map(r => ({ label: r.category?.name ?? 'Other', value: r.spent, color: r.category?.color || 'var(--text-faint)' })),
    ...(expenseBreakdownRestTotal > 0 ? [{ label: 'Other', value: expenseBreakdownRestTotal, color: 'var(--text-faint)' }] : [])
  ];

  const incomeRowsBase = useMemo(() => transactions
    .filter(t => t.type === 'Income' && t.date.startsWith(period)),
  [transactions, period]);
  const [incomeSort, setIncomeSort] = useState<SortState<'merchant' | 'date' | 'amount'>>({ key: 'date', dir: 'desc' });
  const incomeRows = useMemo(() => {
    const list = incomeRowsBase.slice();
    list.sort((a, b) => {
      let cmp = 0;
      if (incomeSort.key === 'merchant') cmp = a.merchant.localeCompare(b.merchant);
      else if (incomeSort.key === 'date') cmp = a.date.localeCompare(b.date);
      else cmp = a.amount - b.amount;
      return incomeSort.dir === 'asc' ? cmp : -cmp;
    });
    return list;
  }, [incomeRowsBase, incomeSort]);

  // ---- Paychecks (scheduled) and side hustle (only once it arrives) ----
  const paySchedules = useMemo(() => data.settings.paySchedules ?? [], [data.settings.paySchedules]);
  const notPayIds = useMemo(() => nonPayCategoryIds(categories), [categories]);
  const monthPaydays = useMemo<Payday[]>(() => {
    if (viewMode !== 'month' || !paySchedules.length) return [];
    const [y, m] = month.split('-').map(Number);
    const end = `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
    return paydaysIn(paySchedules, `${month}-01`, end, transactions, todayIso, notPayIds);
  }, [viewMode, paySchedules, month, transactions, todayIso, notPayIds]);
  const payStillToCome = monthPaydays.filter(p => p.state === 'upcoming' || p.state === 'pending');
  const payStillToComeTotal = payStillToCome.reduce((s, p) => s + p.schedule.amount, 0);
  // Budgets plan on two paychecks a month; a third (biweekly, twice a year) is extra.
  const extraPaydays = paySchedules.flatMap(s => {
    if (s.frequency !== 'Biweekly') return [];
    const mine = monthPaydays.filter(p => p.schedule.id === s.id);
    return mine.length > 2 ? mine.slice(2) : [];
  });
  const sideHustleId = categories.find(c => c.name.toLowerCase() === SIDE_HUSTLE_CATEGORY.toLowerCase())?.id;
  const sideHustle = useMemo(() => {
    if (!sideHustleId) return null;
    const since = new Date(`${todayIso}T12:00:00`); since.setDate(since.getDate() - 30);
    const sinceIso = since.toISOString().slice(0, 10);
    const hustle = transactions.filter(t => t.type === 'Income' && t.categoryId === sideHustleId);
    if (!hustle.length) return { last30: 0, avg: 0 };
    const last30 = hustle.filter(t => t.date >= sinceIso && t.date <= todayIso).reduce((s, t) => s + t.amount, 0);
    const thisMonth = todayIso.slice(0, 7);
    const months = [shiftMonth(thisMonth, -1), shiftMonth(thisMonth, -2), shiftMonth(thisMonth, -3)];
    const avg = months.reduce((s, m) => s + hustle.filter(t => t.date.startsWith(m)).reduce((a, t) => a + t.amount, 0), 0) / 3;
    return { last30, avg };
  }, [sideHustleId, transactions, todayIso]);
  const [showPayEditor, setShowPayEditor] = useState(false);
  const savePaySchedules = (next: PaySchedule[]) => void updateSettings({ paySchedules: next });
  const patchPay = (id: string, p: Partial<PaySchedule>) => savePaySchedules(paySchedules.map(s => (s.id === id ? { ...s, ...p } : s)));
  const addPaySchedule = () => savePaySchedules([...paySchedules, {
    id: crypto.randomUUID(), name: paySchedules.length ? 'Paycheck' : 'Job', amount: 0, frequency: 'Biweekly', firstPayday: todayIso
  }]);

  const [savingsSort, setSavingsSort] = useState<SortState<'name' | 'target' | 'saved' | 'remaining' | 'monthly'>>({ key: 'name', dir: 'asc' });
  const sortedGoalRows = useMemo(() => {
    const list = data.financeGoals.map(g => ({
      goal: g,
      remaining: Math.max(0, g.targetAmount - g.currentAmount),
      monthly: requiredMonthlyContribution(g)
    }));
    list.sort((a, b) => {
      let cmp = 0;
      if (savingsSort.key === 'name') cmp = a.goal.name.localeCompare(b.goal.name);
      else if (savingsSort.key === 'target') cmp = a.goal.targetAmount - b.goal.targetAmount;
      else if (savingsSort.key === 'saved') cmp = a.goal.currentAmount - b.goal.currentAmount;
      else if (savingsSort.key === 'remaining') cmp = a.remaining - b.remaining;
      else cmp = a.monthly - b.monthly;
      return savingsSort.dir === 'asc' ? cmp : -cmp;
    });
    return list;
  }, [data.financeGoals, savingsSort]);
  const apply502030 = async () => {
    const suggestions = suggest502030(income, categories);
    for (const [categoryId, limit] of suggestions) {
      const existing = budgets.find(b => b.categoryId === categoryId && b.month === month);
      // A locked category keeps whatever the user set — 50/30/20 skips it entirely rather
      // than recalculating and overwriting it.
      if (existing?.locked) continue;
      if (existing) {
        await upsert('budgets', { ...existing, limit });
      } else {
        await upsert('budgets', newRecord<Budget>({ categoryId, month, limit, rolloverEnabled: false }));
      }
    }
  };

  const toggleCategoryLock = async (categoryId: string) => {
    const existing = budgets.find(b => b.categoryId === categoryId && b.month === month);
    if (existing) {
      await upsert('budgets', { ...existing, locked: !existing.locked });
    } else {
      await upsert('budgets', newRecord<Budget>({ categoryId, month, limit: 0, rolloverEnabled: false, locked: true }));
    }
  };

  // Manually sets one category's budget for the currently selected month — only meaningful in
  // Month view, since Year view's Budget figure is a derived ×12 annualization, not a real record.
  const setCategoryLimit = async (categoryId: string, limit: number) => {
    const existing = budgets.find(b => b.categoryId === categoryId && b.month === month);
    if (existing) {
      await upsert('budgets', { ...existing, limit });
    } else {
      await upsert('budgets', newRecord<Budget>({ categoryId, month, limit, rolloverEnabled: false }));
    }
  };
  // Removes the Budget record entirely (rather than just zeroing it) so the category drops out
  // of "N categories budgeted" too, not just its dollar contribution.
  const clearCategoryLimit = async (budgetId: string) => {
    await remove('budgets', budgetId);
  };

  // Drag-to-reorder inside "Edit Category Budgets", scoped to one Needs/Wants/Uncategorized
  // group at a time. Categories share one global `order` field with income categories too (so
  // dropdowns everywhere stay consistent), so a drop reassembles ALL expense categories across
  // every group — substituting just the dragged group's new sequence — before renumbering,
  // rather than resetting only the touched group back to 0 and colliding with the others.
  const [dragBudgetCategoryId, setDragBudgetCategoryId] = useState<string | null>(null);
  const reorderBudgetGroup = (groupKey: string, orderedIdsInGroup: string[]) => {
    const fullOrder: string[] = [];
    for (const g of expenseGroups) {
      fullOrder.push(...(g.key === groupKey ? orderedIdsInGroup : g.rows.filter(r => r.category).map(r => r.categoryId)));
    }
    fullOrder.forEach((id, index) => {
      const category = categories.find(c => c.id === id);
      if (category && category.order !== index) void upsert('financeCategories', { ...category, order: index });
    });
  };
  const handleBudgetRowDrop = (groupKey: string, groupCategoryIds: string[], targetCategoryId: string) => {
    if (!dragBudgetCategoryId || dragBudgetCategoryId === targetCategoryId) { setDragBudgetCategoryId(null); return; }
    const fromIndex = groupCategoryIds.indexOf(dragBudgetCategoryId);
    const toIndex = groupCategoryIds.indexOf(targetCategoryId);
    if (fromIndex === -1 || toIndex === -1) { setDragBudgetCategoryId(null); return; }
    const next = [...groupCategoryIds];
    next.splice(fromIndex, 1);
    next.splice(toIndex, 0, dragBudgetCategoryId);
    reorderBudgetGroup(groupKey, next);
    setDragBudgetCategoryId(null);
  };

  return (
    <>
      <div className="month-nav">
        <button
          type="button"
          className="icon-btn"
          onClick={() => setMonth(viewMode === 'year' ? `${Number(year) - 1}-${month.slice(5, 7)}` : shiftMonth(month, -1))}
          aria-label={viewMode === 'year' ? 'Previous year' : 'Previous month'}
        >
          <ChevronLeft size={16} />
        </button>
        {viewMode === 'month' ? (
          <MonthYearPicker
            month={Number(month.slice(5, 7)) - 1}
            year={Number(month.slice(0, 4))}
            onChange={(m, y) => setMonth(`${y}-${String(m + 1).padStart(2, '0')}`)}
            triggerClassName="month-nav-title"
            triggerLabel={formatMonthLabel(month)}
          />
        ) : (
          <span className="month-nav-year">{year}</span>
        )}
        <button
          type="button"
          className="icon-btn"
          onClick={() => setMonth(viewMode === 'year' ? `${Number(year) + 1}-${month.slice(5, 7)}` : shiftMonth(month, 1))}
          aria-label={viewMode === 'year' ? 'Next year' : 'Next month'}
        >
          <ChevronRight size={16} />
        </button>
        {month !== monthKey() && <button type="button" className="btn ghost small" onClick={() => setMonth(monthKey())}>Today</button>}
        <div className="trend-range-toggle">
          <button type="button" className={viewMode === 'month' ? 'on' : ''} onClick={() => setViewMode('month')}>Month</button>
          <button type="button" className={viewMode === 'year' ? 'on' : ''} onClick={() => setViewMode('year')}>Year</button>
        </div>
        {viewMode === 'month' && (
          <button type="button" className="btn ghost small" onClick={() => void apply502030()} disabled={income <= 0} title={income <= 0 ? 'No income recorded this month yet' : 'Sets this month\'s category budgets: 50% of income across Needs, 30% across Wants, 20% left for savings. Locked categories are skipped.'}>
            <Wand2 size={14} /> Auto-budget 50/30/20
          </button>
        )}
      </div>

      {viewMode === 'month' && <BudgetMonthNotes month={month} />}

      <div className="kpi-grid four calm-kpis">
        <Kpi
          label={viewMode === 'year' ? 'Yearly Income' : 'Monthly Income'}
          value={formatCurrency(income)}
          caption={income > 0 ? (viewMode === 'year' ? 'this year' : 'this month') : 'no income logged yet'}
          tone="blue"
        />
        <Kpi label="Planned" value={formatCurrency(totalPlanned)} caption={`${budgetedRowCount} categor${budgetedRowCount === 1 ? 'y' : 'ies'} budgeted`} tone="default" />
        <Kpi label="Actual Spent" value={formatCurrency(totalActual)} caption={income > 0 ? `${Math.round((totalActual / income) * 100)}% of income` : undefined} tone={totalActual > totalPlanned ? 'red' : 'green'} />
        <Kpi label="Budget left" value={formatCurrency(remaining)} caption={`of ${formatCurrency(totalPlanned)} planned`} tone={remaining < 0 ? 'red' : 'green'} />
      </div>

      {viewMode === 'month' && <MonthReviewCard month={month} />}

      <div className="budget-dashboard-grid">
        <div className="budget-dashboard-col-narrow">
          <Card className="budget-cashflow-table-card">
            <div className="card-title"><div><h2>{viewMode === 'year' ? 'Left over this year' : 'Left over this month'}</h2></div></div>
            <p className="muted mini-table-hint">
              {viewMode === 'year'
                ? "Income minus spending, bills & subscriptions, debt payments, savings goals, and money moved to investing or trading — across the whole year."
                : "Income minus spending, bills & subscriptions still to come, debt payments, savings goals, and money moved to investing or trading (plus anything back from trading)."}
              {viewMode === 'month' && billsExcludedFromCashFlow.length > 0 && (
                <> {billsExcludedFromCashFlow.length} bill{billsExcludedFromCashFlow.length === 1 ? '' : 's'} already showing up in Expenses this month {billsExcludedFromCashFlow.length === 1 ? "isn't" : "aren't"} counted twice here.</>
              )}
              {viewMode === 'year' && ' Bills, Debts, and Savings are annualized forecasts (each monthly figure ×12), not a literal sum of the year\'s transactions.'}
            </p>
            <div className="mini-table-wrap">
              <table className="mini-table">
                <tbody>
                  <tr className="mini-table-highlight"><td>Income</td><td>{formatCurrency(income)}</td></tr>
                  <tr><td>Spending</td><td>−{formatCurrency(totalActual)}</td></tr>
                  <tr title="Bills and subscriptions not already charged this period"><td>Bills &amp; subscriptions</td><td>−{formatCurrency(cashFlowBillsTotal)}</td></tr>
                  <tr><td>Debt payments</td><td>−{formatCurrency(cashFlowDebtsTotal)}</td></tr>
                  <tr><td>Savings goals</td><td>−{formatCurrency(cashFlowSavingsTotal)}</td></tr>
                  <tr title="Transfers to investment, retirement or trading accounts"><td>Moved to investing &amp; trading</td><td>−{formatCurrency(movedToInvesting)}</td></tr>
                  {backFromTrading > 0 && <tr title="Transfers from the trading account back into the bank"><td>Back from trading</td><td>+{formatCurrency(backFromTrading)}</td></tr>}
                </tbody>
                <tfoot>
                  <tr>
                    <td>Left over</td>
                    <td><b className={totalCashLeftOver >= 0 ? 'positive' : 'negative'}>{formatCurrency(totalCashLeftOver)}</b></td>
                  </tr>
                </tfoot>
              </table>
            </div>
            {payStillToComeTotal > 0 && (
              <p className="leftover-expected" title="Scheduled paychecks not received yet — not counted in Left over until they land">
                + {formatCurrency(payStillToComeTotal)} expected pay still to come ({payStillToCome.map(p => formatDate(p.date)).join(', ')})
                <span>→ <b className={totalCashLeftOver + payStillToComeTotal >= 0 ? 'positive' : 'negative'}>{formatCurrency(totalCashLeftOver + payStillToComeTotal)}</b> by month end</span>
              </p>
            )}
          </Card>
          <Card className="worksheet-card">
            <div className="card-title"><div><h2>Income</h2></div>{ledgerLink('Income')}</div>
            {incomeRows.length ? (
              <div className="mini-table-wrap">
                <table className="mini-table">
                  <thead>
                    <tr>
                      <SortableTh label="Description" sortKey="merchant" state={incomeSort} onSort={k => setIncomeSort(s => toggleSort(s, k))} />
                      <SortableTh label="Date" sortKey="date" state={incomeSort} onSort={k => setIncomeSort(s => toggleSort(s, k, 'desc'))} />
                      <SortableTh label="Amount" sortKey="amount" state={incomeSort} onSort={k => setIncomeSort(s => toggleSort(s, k, 'desc'))} />
                    </tr>
                  </thead>
                  <tbody>
                    {incomeRows.map(t => (
                      <tr key={t.id}><td>{t.merchant}</td><td>{formatDate(t.date)}</td><td>{formatCurrency(t.amount)}</td></tr>
                    ))}
                  </tbody>
                  <tfoot><tr><td colSpan={2}>Total</td><td>{formatCurrency(income)}</td></tr></tfoot>
                </table>
              </div>
            ) : <p className="muted empty-state">No income logged {viewMode === 'year' ? 'this year' : 'this month'}.</p>}
            {viewMode === 'month' && (
              <div className="pay-block">
                {monthPaydays.length > 0 && (
                  <ul className="pay-days">
                    {monthPaydays.map(p => (
                      <li key={`${p.schedule.id}-${p.date}`} className={`pay-day ${p.state}`}>
                        <span className="pay-day-date">{formatDate(p.date)}</span>
                        <span className="pay-day-name">{p.schedule.name}</span>
                        <span className="pay-day-state">{p.state === 'received' ? '✓ received' : p.state === 'missed' ? '⚠ not found' : p.state === 'pending' ? '◌ waiting for import' : 'expected'}</span>
                        <b>{formatCurrency(p.state === 'received' && p.transaction ? p.transaction.amount : p.schedule.amount)}</b>
                      </li>
                    ))}
                  </ul>
                )}
                <PayDriftNotes />
                {extraPaydays.length > 0 && (
                  <p className="pay-note">3 paydays this month — the {extraPaydays.map(p => formatDate(p.date)).join(', ')} check is extra. Budgets plan on two.</p>
                )}
                {sideHustle && (sideHustle.last30 > 0 || sideHustle.avg > 0) && (
                  <p className="pay-note">Side hustle: {formatCurrency(sideHustle.last30)} last 30 days · avg {formatCurrency(sideHustle.avg)}/mo (not planned on)</p>
                )}
                <button type="button" className="text-btn pay-edit" onClick={() => setShowPayEditor(true)}>
                  <Pencil size={12} /> {paySchedules.length ? 'Pay schedule' : 'Set up pay schedule'}
                </button>
              </div>
            )}
          </Card>
          <Card className="worksheet-card">
            <div className="card-title"><div><h2>Bills</h2></div>{ledgerLink('Bills')}</div>
            {upcomingBills.length ? (
              <div className="mini-table-wrap">
                <table className="mini-table">
                  <thead>
                    <tr>
                      <SortableTh label="Bill" sortKey="name" state={billsSort} onSort={k => setBillsSort(s => toggleSort(s, k))} />
                      <SortableTh label="Due" sortKey="due" state={billsSort} onSort={k => setBillsSort(s => toggleSort(s, k))} />
                      <SortableTh label={viewMode === 'year' ? 'Annual' : 'Amount'} sortKey="amount" state={billsSort} onSort={k => setBillsSort(s => toggleSort(s, k, 'desc'))} />
                    </tr>
                  </thead>
                  <tbody>
                    {upcomingBills.map(b => (
                      <tr key={b.id} className={pausedNow(b) ? 'recur-paused' : undefined}>
                        <td>{b.name}{pausedNow(b) && <span className="recur-paused-mini">Paused</span>}</td>
                        <td>{formatDate(b.nextDue)}</td>
                        <td>{formatCurrency(recurringDisplayAmount(b))}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td colSpan={2}>{viewMode === 'year' ? 'Annual total (all bills)' : 'Total'}</td>
                      <td>{formatCurrency(viewMode === 'year' ? annualBillsOnlyTotal : billsOnlyTotal)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            ) : <p className="muted empty-state">No bills yet.</p>}
          </Card>
        </div>

        <div className="budget-dashboard-col-wide">
          <Card className="budget-chart-card trend-card">
            <div className="trend-header-row">
              <h2 title="Income minus spending and money moved to investing or trading, plus anything back from trading — what stayed in your bank">Kept each month</h2>
              <div className="trend-range-toggle">
                <button type="button" className={trendRange === 6 ? 'on' : ''} onClick={() => setTrendRange(6)}>Last 6 Months</button>
                <button type="button" className={trendRange === 12 ? 'on' : ''} onClick={() => setTrendRange(12)}>Year to Date</button>
              </div>
            </div>
            <div className="trend-kpis">
              <div className="trend-kpi"><span>{trendPartial ? 'This month so far' : 'This month'}</span><b className={trendCurrent >= 0 ? 'positive' : 'negative'}>{formatCurrency(trendCurrent)}</b></div>
              <div className="trend-kpi"><span>Avg / mo</span><b className={trendAvg >= 0 ? 'positive' : 'negative'}>{formatCurrency(trendAvg)}</b></div>
              {trendDelta != null && (
                <div className="trend-kpi"><span>vs Last Month</span><b className={trendDelta >= 0 ? 'positive' : 'negative'}>{trendDelta >= 0 ? '+' : ''}{formatCurrency(trendDelta)}</b></div>
              )}
            </div>
            <TrendAreaChart points={cashFlowTrend} partialLast={trendPartial} />
          </Card>

          <Card className="budget-chart-card">
            <div className="card-title"><div><h2>Expenses Breakdown</h2></div></div>
            {expenseBreakdownSlices.length ? (
              <HorizontalWaterfallChart items={expenseBreakdownSlices} total={totalActual} totalLabel="Total Spent" />
            ) : <p className="muted empty-state">No expenses logged {viewMode === 'year' ? 'this year' : 'this month'}.</p>}
          </Card>
        </div>
      </div>

      <div className="budget-worksheets-grid">

          <Card className="worksheet-card">
            <div className="card-title"><div><h2>Savings goals</h2></div>{ledgerLink('Savings')}</div>
            {data.financeGoals.length ? (
              <div className="mini-table-wrap">
                <table className="mini-table">
                  <thead>
                    <tr>
                      <SortableTh label="Goal" sortKey="name" state={savingsSort} onSort={k => setSavingsSort(s => toggleSort(s, k))} />
                      <SortableTh label="Target" sortKey="target" state={savingsSort} onSort={k => setSavingsSort(s => toggleSort(s, k, 'desc'))} />
                      <SortableTh label="Saved" sortKey="saved" state={savingsSort} onSort={k => setSavingsSort(s => toggleSort(s, k, 'desc'))} />
                      <SortableTh label="Remaining" sortKey="remaining" state={savingsSort} onSort={k => setSavingsSort(s => toggleSort(s, k, 'desc'))} />
                      <SortableTh label="Monthly" sortKey="monthly" state={savingsSort} onSort={k => setSavingsSort(s => toggleSort(s, k, 'desc'))} />
                    </tr>
                  </thead>
                  <tbody>
                    {sortedGoalRows.map(({ goal: g, remaining, monthly }) => (
                      <tr key={g.id}>
                        <td>{g.name}</td>
                        <td>{formatCurrency(g.targetAmount)}</td>
                        <td>{formatCurrency(g.currentAmount)}</td>
                        <td>{formatCurrency(remaining)}</td>
                        <td>{formatCurrency(monthly)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td>Total</td>
                      <td>{formatCurrency(data.financeGoals.reduce((s, g) => s + g.targetAmount, 0))}</td>
                      <td>{formatCurrency(data.financeGoals.reduce((s, g) => s + g.currentAmount, 0))}</td>
                      <td></td>
                      <td>{formatCurrency(savingsMonthlyTotal)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            ) : <p className="muted empty-state">No savings goals yet — add one on the Goals tab.</p>}
          </Card>

          <Card className="worksheet-card">
            <div className="card-title"><div><h2>Debt payments</h2></div>{ledgerLink('Debt')}</div>
            {debtAccounts.length ? (
              <div className="mini-table-wrap">
                <table className="mini-table">
                  <thead>
                    <tr>
                      <SortableTh label="Account" sortKey="name" state={debtSort} onSort={k => setDebtSort(s => toggleSort(s, k))} />
                      <SortableTh label="Balance" sortKey="balance" state={debtSort} onSort={k => setDebtSort(s => toggleSort(s, k, 'desc'))} />
                      <SortableTh label="Min. Payment" sortKey="minPayment" state={debtSort} onSort={k => setDebtSort(s => toggleSort(s, k, 'desc'))} />
                      <SortableTh label="APR" sortKey="apr" state={debtSort} onSort={k => setDebtSort(s => toggleSort(s, k, 'desc'))} />
                    </tr>
                  </thead>
                  <tbody>
                    {debtAccounts.map(a => (
                      <tr key={a.id}>
                        <td>{a.name}</td>
                        <td>{formatCurrency(a.balance)}</td>
                        <td>{a.minimumPayment ? formatCurrency(a.minimumPayment) : <button type="button" className="text-btn debt-missing" onClick={() => openLedger('Debt')} title="Add the minimum payment">— add</button>}</td>
                        <td>{a.interestRate ? `${a.interestRate.toFixed(1)}%` : <button type="button" className="text-btn debt-missing" onClick={() => openLedger('Debt')} title="Add the APR">— add</button>}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td>Total</td>
                      <td>{formatCurrency(debtAccounts.reduce((s, a) => s + a.balance, 0))}</td>
                      <td>{formatCurrency(monthlyDebtMinimums)}</td>
                      <td></td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            ) : <p className="muted empty-state">No debt accounts yet.</p>}
          </Card>


        {viewMode === 'month' && <TopMerchantsCard month={month} />}
        <Card className="worksheet-card">
          <div className="card-title">
            <div><h2>Spending by category</h2></div>
            <div className="grid-row-actions">
              {ledgerLink('Transactions')}
              <label className="expense-summary-toggle">
                <input type="checkbox" checked={hideZeroActual} onChange={e => setHideZeroActual(e.target.checked)} />
                Hide $0 categories
              </label>
              {viewMode === 'month' && (
                <button type="button" className="col-edit-btn" onClick={() => setShowEditBudgets(true)} aria-label="Edit category budgets" title="Edit category budgets">
                  <DollarSign size={11} />
                </button>
              )}
              <button type="button" className="col-edit-btn" onClick={() => setShowBudgetGroups(true)} aria-label="Assign categories to Needs or Wants" title="Assign categories to Needs or Wants">
                <Pencil size={11} />
              </button>
            </div>
          </div>
          {expenseGroups.length ? (
            <div className="mini-table-wrap">
              <table className="mini-table expense-summary-table">
                <thead><tr><th>Category</th><th>Budget</th><th>Actual</th><th>Remaining</th></tr></thead>
                <tbody>
                  {expenseGroups.map(group => {
                    const groupRemaining = group.totalBudget - group.totalActual;
                    const expanded = expandedGroups.has(group.key);
                    const visibleRows = group.rows.filter(r => !hideZeroActual || r.spent > 0);
                    const hiddenCount = group.rows.length - visibleRows.length;
                    return (
                      <Fragment key={group.key}>
                        <tr className="expense-group-row" onClick={() => toggleGroup(group.key)}>
                          <td>
                            <span className={`expense-group-chevron ${expanded ? 'open' : ''}`}><ChevronDown size={13} /></span>
                            <b>{group.label}</b> <small>({group.rows.length})</small>
                          </td>
                          <td>{formatCurrency(group.totalBudget)}</td>
                          <td>{formatCurrency(group.totalActual)}</td>
                          <td><span className={groupRemaining >= 0 ? 'positive' : 'negative'}>{formatCurrency(groupRemaining)}</span></td>
                        </tr>
                        {expanded && visibleRows.map(r => {
                          const rowRemaining = r.effectiveLimit - r.spent;
                          return (
                            <tr className="expense-subrow" key={r.categoryId}>
                              <td>
                                {r.category?.name ?? 'Uncategorized'}
                                {r.budget?.locked && (
                                  <span className="expense-budget-lock-icon" title="Locked — Apply 50/30/20 won't touch this">
                                    <Lock size={10} />
                                  </span>
                                )}
                              </td>
                              <td>
                                {formatCurrency(r.effectiveLimit)}
                                {r.rollover > 0 && (
                                  <small className="expense-budget-rollover" title="Unspent amount rolled over from last month">
                                    + {formatCurrency(r.rollover)} rollover
                                  </small>
                                )}
                              </td>
                              <td>{formatCurrency(r.spent)}</td>
                              <td><span className={rowRemaining >= 0 ? 'positive' : 'negative'}>{formatCurrency(rowRemaining)}</span></td>
                            </tr>
                          );
                        })}
                        {expanded && hiddenCount > 0 && (
                          <tr className="expense-subrow expense-subrow-note">
                            <td colSpan={4}>{hiddenCount} categor{hiddenCount === 1 ? 'y' : 'ies'} with $0 actual hidden</td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr><td>Total</td><td>{formatCurrency(totalPlanned)}</td><td>{formatCurrency(totalActual)}</td><td>{formatCurrency(remaining)}</td></tr>
                </tfoot>
              </table>
            </div>
          ) : <p className="muted empty-state">No budgeted categories yet.</p>}
        </Card>

        <Card className="worksheet-card">
          <div className="card-title"><div><h2>Subscriptions</h2></div>{ledgerLink('Subscriptions')}</div>
          {upcomingSubscriptions.length ? (
            <div className="mini-table-wrap">
              <table className="mini-table">
                <thead>
                  <tr>
                    <SortableTh label="Subscription" sortKey="name" state={subsSort} onSort={k => setSubsSort(s => toggleSort(s, k))} />
                    <SortableTh label="Due" sortKey="due" state={subsSort} onSort={k => setSubsSort(s => toggleSort(s, k))} />
                    <SortableTh label={viewMode === 'year' ? 'Annual' : 'Amount'} sortKey="amount" state={subsSort} onSort={k => setSubsSort(s => toggleSort(s, k, 'desc'))} />
                  </tr>
                </thead>
                <tbody>
                  {upcomingSubscriptions.map(b => (
                    <tr key={b.id} className={pausedNow(b) || startsLater(b) ? 'recur-paused' : undefined}>
                      <td>{b.name}{pausedNow(b) ? <span className="recur-paused-mini">Paused</span> : startsLater(b) && <span className="recur-paused-mini recur-later-mini" title="Not charging yet — left out of the total until it starts">Starts later</span>}</td>
                      <td>{formatDate(b.nextDue)}</td>
                      <td>{formatCurrency(recurringDisplayAmount(b))}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={2}>{viewMode === 'year' ? 'Annual total (all subscriptions)' : 'Total'}</td>
                    <td>{formatCurrency(viewMode === 'year' ? annualSubscriptionsTotal : subscriptionsTotal)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          ) : <p className="muted empty-state">No subscriptions yet.</p>}
        </Card>
      </div>

      {!hideLedger && <FinanceLedger tab={ledgerTab} onTabChange={setLedgerTab} />}

      {showPayEditor && (
        <Modal
          eyebrow="Finance"
          title="Pay schedule"
          onClose={() => setShowPayEditor(false)}
          footer={<>
            <button type="button" className="btn ghost" onClick={addPaySchedule}>+ Add paycheck</button>
            <button type="button" className="btn primary" onClick={() => setShowPayEditor(false)}>Done</button>
          </>}
        >
          <p className="muted pay-editor-hint">Only guaranteed pay goes here. Side hustle and other irregular money count once they arrive — they're never planned on.</p>
          {!paySchedules.length && <p className="muted">No paychecks yet.</p>}
          {paySchedules.map(s => (
            <div className="pay-editor" key={s.id}>
              <label><span>Name</span><input type="text" value={s.name} onChange={e => patchPay(s.id, { name: e.target.value })} placeholder="e.g. New job" /></label>
              <label><span>Take-home per check</span><MoneyInput value={s.amount} onChange={n => patchPay(s.id, { amount: n })} /></label>
              <label>
                <span>How often</span>
                <select value={s.frequency} onChange={e => patchPay(s.id, { frequency: e.target.value as PaySchedule['frequency'] })}>
                  {PAY_FREQUENCIES.map(f => <option key={f} value={f}>{f === 'Biweekly' ? 'Every 2 weeks' : f === 'Semimonthly' ? 'Twice a month (15th & last day)' : f}</option>)}
                </select>
              </label>
              <label><span>{s.frequency === 'Semimonthly' ? 'Starting' : 'First payday'}</span><DatePicker value={s.firstPayday} onChange={v => v && patchPay(s.id, { firstPayday: v })} /></label>
              <label className="pay-editor-wide"><span>Shows on your statement as (optional)</span><input type="text" value={s.matchText ?? ''} onChange={e => patchPay(s.id, { matchText: e.target.value || undefined })} placeholder="e.g. the employer's name — helps match deposits" /></label>
              <button type="button" className="text-btn danger pay-editor-remove" onClick={() => savePaySchedules(paySchedules.filter(x => x.id !== s.id))}>Remove</button>
            </div>
          ))}
        </Modal>
      )}

      {showEditBudgets && (
        <Modal
          eyebrow="Life OS"
          title="Edit Category Budgets"
          onClose={() => setShowEditBudgets(false)}
        >
          <p className="list-manager-subtitle">
            Sets each category's budget for {formatMonthLabel(month)}. Grouped the same way as
            Expenses Summary above. Leave a category at $0 to not budget it — it'll still show its
            actual spend on Expenses Summary if any comes in.
          </p>
          <div className="list-manager-items">
            {expenseGroups.map(group => {
              const groupRows = group.rows.filter(r => r.category);
              const groupCategoryIds = groupRows.map(r => r.categoryId);
              return (
                <div className="list-manager-section" key={group.key}>
                  <div className="list-manager-section-label">{group.label}</div>
                  {groupRows.map(r => (
                    <div
                      className={`list-manager-row ${dragBudgetCategoryId === r.categoryId ? 'dragging' : ''}`}
                      key={r.categoryId}
                      onDragOver={e => e.preventDefault()}
                      onDrop={() => handleBudgetRowDrop(group.key, groupCategoryIds, r.categoryId)}
                    >
                      <span
                        className="drag-handle"
                        draggable
                        title="Drag to reorder"
                        aria-label={`Drag to reorder ${r.category!.name}`}
                        onDragStart={e => { setDragBudgetCategoryId(r.categoryId); e.dataTransfer.effectAllowed = 'move'; }}
                        onDragEnd={() => setDragBudgetCategoryId(null)}
                      >
                        <GripVertical size={13} />
                      </span>
                      <span className="list-manager-row-label">{r.category!.name}</span>
                      <div className="list-manager-row-controls">
                        <NumberCell
                          value={r.budget?.limit ?? 0}
                          onChange={n => void setCategoryLimit(r.categoryId, n)}
                          min={0}
                          decimals={2}
                        />
                        <button
                          type="button"
                          className={`icon-btn ${r.budget?.locked ? 'active' : ''}`}
                          onClick={() => void toggleCategoryLock(r.categoryId)}
                          aria-label={r.budget?.locked ? `Unlock ${r.category!.name} budget` : `Lock ${r.category!.name} budget`}
                          title={r.budget?.locked ? "Locked — Apply 50/30/20 won't touch this" : "Lock so Apply 50/30/20 can't override this"}
                        >
                          {r.budget?.locked ? <Lock size={13} /> : <LockOpen size={13} />}
                        </button>
                        {r.budget && (
                          <button
                            type="button"
                            className="icon-btn"
                            onClick={() => void clearCategoryLimit(r.budget!.id)}
                            aria-label={`Clear ${r.category!.name} budget`}
                            title="Clear this category's budget"
                          >
                            <X size={13} />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        </Modal>
      )}

      {showBudgetGroups && (
        <Modal
          eyebrow="Life OS"
          title="Assign Needs / Wants"
          onClose={() => setShowBudgetGroups(false)}
        >
          <p className="list-manager-subtitle">
            Sets which bucket each expense category rolls up into on the Expenses Summary above.
            A category left on "Uncategorized" shows up in its own Uncategorized group instead of
            counting toward either 50/30/20 target.
          </p>
          <div className="list-manager-items">
            {expenseCategories.map(c => (
              <div className="list-manager-row" key={c.id}>
                <span className="list-manager-row-label">{c.name}</span>
                <select value={c.budgetGroup ?? ''} onChange={e => setCategoryBudgetGroup(c.id, e.target.value as BudgetGroup | '')}>
                  <option value="">Uncategorized</option>
                  <option value="Needs">Needs</option>
                  <option value="Wants">Wants</option>
                </select>
              </div>
            ))}
          </div>
        </Modal>
      )}
    </>
  );
}
