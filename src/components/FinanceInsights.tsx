import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CalendarCheck, Copy, CreditCard, MoreHorizontal, Plus, Trash2, Wand2, X } from 'lucide-react';
import { useStore, newRecord } from '../store';
import { Card, formatCurrency, formatDate, Modal, MoneyInput } from './UI';
import { formatMonthLabel, monthKey, shiftMonth } from '../lib/budgetMath';
import {
  budgetAlerts, isOneOff, latestTransactionDate, merchantLabel, monthReview, monthlyInterest, ONE_OFF_TAG,
  paycheckDrift, payoffPlan, rulePhraseFor, topMerchants, typicalKept
} from '../lib/financeInsights';
import type { Budget, CategoryRule, FinanceAccount, FinanceCategory, FinanceGoal, Transaction } from '../types';

function todayLocalIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const readLocal = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const writeLocal = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* fine */ } };
const monthName = (month: string) => formatMonthLabel(month).replace(/ \d{4}$/, '');

// ---------------------------------------------------------------------------------------------
// Budget alerts: categories at 80%+ of this month's budget. Hidden until the set changes.
// ---------------------------------------------------------------------------------------------

const ALERTS_DISMISS_KEY = 'finance-budget-alerts-dismissed';

export function BudgetAlertsBanner({ onOpen }: { onOpen?: () => void }) {
  const { data } = useStore();
  const month = monthKey();
  const alerts = useMemo(
    () => budgetAlerts(data.budgets, data.financeCategories, data.transactions, month),
    [data.budgets, data.financeCategories, data.transactions, month]
  );
  const signature = `${month}|${alerts.map(a => `${a.categoryId}:${a.level}`).join(',')}`;
  const [dismissed, setDismissed] = useState(() => readLocal(ALERTS_DISMISS_KEY));
  if (!alerts.length || dismissed === signature) return null;
  const over = alerts.filter(a => a.level === 'over');
  const near = alerts.filter(a => a.level === 'near');
  const dismiss = () => { setDismissed(signature); writeLocal(ALERTS_DISMISS_KEY, signature); };
  return (
    <div className={`finance-stale finance-alerts ${over.length ? 'over' : ''}`} role="status">
      <AlertTriangle size={15} className="finance-stale-icon" />
      <span>
        <b>
          {over.length ? `${over.length} categor${over.length === 1 ? 'y is' : 'ies are'} over budget` : ''}
          {over.length && near.length ? ' · ' : ''}
          {near.length ? `${near.length} close to the limit` : ''}
        </b>
        <span className="finance-alert-chips">
          {alerts.slice(0, 5).map(a => (
            <span key={a.categoryId} className={`finance-alert-chip ${a.level}`} title={`${formatCurrency(a.spent)} of ${formatCurrency(a.limit)}`}>
              {a.name} {Math.round(a.pct * 100)}%
            </span>
          ))}
          {alerts.length > 5 && <span className="finance-alert-chip">+{alerts.length - 5} more</span>}
        </span>
      </span>
      {onOpen && <button type="button" className="btn ghost small" onClick={onOpen}>See budgets</button>}
      <button type="button" className="icon-btn" onClick={dismiss} aria-label="Hide until this changes" title="Hide until this changes"><X size={14} /></button>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Budgets: "this month isn't complete yet" and "copy last month's budgets"
// ---------------------------------------------------------------------------------------------

export function BudgetMonthNotes({ month }: { month: string }) {
  const { data, upsert } = useStore();
  const todayIso = todayLocalIso();
  const latest = useMemo(() => latestTransactionDate(data.transactions, todayIso), [data.transactions, todayIso]);
  const hasBudgets = data.budgets.some(b => b.month === month && b.limit > 0);
  // The most recent earlier month that had budgets.
  const source = useMemo(() => {
    if (hasBudgets) return null;
    const months = [...new Set(data.budgets.filter(b => b.month < month && b.limit > 0).map(b => b.month))].sort();
    return months[months.length - 1] ?? null;
  }, [data.budgets, month, hasBudgets]);
  const sourceBudgets = source ? data.budgets.filter(b => b.month === source && b.limit > 0) : [];
  const copy = () => {
    for (const b of sourceBudgets) {
      if (data.budgets.some(x => x.month === month && x.categoryId === b.categoryId)) continue;
      void upsert('budgets', newRecord<Budget>({ categoryId: b.categoryId, month, limit: b.limit, rolloverEnabled: b.rolloverEnabled, locked: b.locked }));
    }
  };

  const current = month === todayIso.slice(0, 7);
  const [y, m] = month.split('-').map(Number);
  const daysInMonth = new Date(y, m, 0).getDate();
  const coveredDay = latest.startsWith(month) ? Number(latest.slice(8, 10)) : 0;
  const today = Number(todayIso.slice(8, 10));
  const incomplete = current && latest && latest < todayIso && today - coveredDay >= 2;

  if (!incomplete && !source) return null;
  return (
    <div className="budget-month-notes">
      {incomplete && (
        <p className="budget-month-note">
          <CalendarCheck size={14} />
          <span>
            {coveredDay
              ? <>Transactions only go up to <b>{formatDate(latest)}</b> — this month covers {coveredDay} of {daysInMonth} days so far.</>
              : <>Nothing imported for {monthName(month)} yet (newest is {formatDate(latest)}), so spending here reads low.</>}
          </span>
        </p>
      )}
      {source && (
        <p className="budget-month-note">
          <Copy size={14} />
          <span>No budgets for {formatMonthLabel(month)} yet. {monthName(source)} had {sourceBudgets.length}.</span>
          <button type="button" className="btn primary small" onClick={copy}>Copy {monthName(source)}'s budgets</button>
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Pay schedule drift: recent checks keep landing at a different amount than the schedule says.
// ---------------------------------------------------------------------------------------------

export function PayDriftNotes() {
  const { data, updateSettings } = useStore();
  const todayIso = todayLocalIso();
  const schedules = data.settings.paySchedules ?? [];
  const drifts = useMemo(
    () => schedules.flatMap(s => {
      const d = paycheckDrift(s, data.transactions, data.financeCategories, todayIso);
      return d ? [{ schedule: s, ...d }] : [];
    }),
    [schedules, data.transactions, data.financeCategories, todayIso]
  );
  if (!drifts.length) return null;
  const update = (id: string, amount: number) =>
    void updateSettings({ paySchedules: schedules.map(s => (s.id === id ? { ...s, amount } : s)) });
  return (
    <>
      {drifts.map(d => (
        <p className="pay-note pay-drift" key={d.schedule.id}>
          <span>Your last {d.count} {d.schedule.name} checks averaged <b>{formatCurrency(d.average)}</b> — the schedule plans on {formatCurrency(d.schedule.amount)}.</span>
          <button type="button" className="text-btn" onClick={() => update(d.schedule.id, d.average)}>Use {formatCurrency(d.average)}</button>
        </p>
      ))}
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// Month-end review: how a finished month went, with a line of your own.
// ---------------------------------------------------------------------------------------------

export function MonthReviewCard({ month }: { month: string }) {
  const { data, updateSettings } = useStore();
  const todayIso = todayLocalIso();
  const thisMonth = todayIso.slice(0, 7);
  // A past month reviews itself; early in the current month, last month's review shows instead.
  const target = month < thisMonth ? month : month === thisMonth && Number(todayIso.slice(8, 10)) <= 10 ? shiftMonth(thisMonth, -1) : null;
  const review = useMemo(() => (target ? monthReview(data, target) : null), [data, target]);
  const saved = target ? data.settings.monthNotes?.[target] ?? '' : '';
  const [note, setNote] = useState(saved);
  useEffect(() => { setNote(saved); }, [saved, target]);
  if (!target || !review || (review.income === 0 && review.spent === 0)) return null;
  const saveNote = () => {
    if (note === saved) return;
    const next = { ...(data.settings.monthNotes ?? {}) };
    if (note.trim()) next[target] = note; else delete next[target];
    void updateSettings({ monthNotes: next });
  };
  return (
    <Card className="month-review-card">
      <div className="card-title"><div><h2>How {monthName(target)} went</h2></div></div>
      <div className="month-review-stats">
        <div><span>Income</span><b className="positive">{formatCurrency(review.income)}</b></div>
        <div><span>Spent</span><b className="negative">{formatCurrency(review.spent)}</b></div>
        {review.moved > 0 && <div><span>To investing</span><b>{formatCurrency(review.moved)}</b></div>}
        <div><span>Kept</span><b className={review.kept >= 0 ? 'positive' : 'negative'}>{formatCurrency(review.kept)}</b></div>
      </div>
      <ul className="month-review-lines">
        {review.over.length > 0
          ? <li className="bad">Over budget in {review.over.slice(0, 3).map(o => `${o.name} (+${formatCurrency(o.spent - o.limit)})`).join(', ')}{review.over.length > 3 ? ` and ${review.over.length - 3} more` : ''}.</li>
          : review.under > 0 && <li className="good">Every budgeted category stayed under its limit.</li>}
        {review.topCategory && <li>Biggest category: {review.topCategory.name} at {formatCurrency(review.topCategory.spent)}.</li>}
        {review.oneOffs > 0 && <li>{formatCurrency(review.oneOffs)} of it was one-off purchases.</li>}
      </ul>
      <label className="month-review-note">
        <span>Your note on {monthName(target)}</span>
        <textarea rows={2} value={note} placeholder="What went well, what to change next month…" onChange={e => setNote(e.target.value)} onBlur={saveNote} />
      </label>
    </Card>
  );
}

// ---------------------------------------------------------------------------------------------
// Top merchants this month, against last month.
// ---------------------------------------------------------------------------------------------

export function TopMerchantsCard({ month }: { month: string }) {
  const { data } = useStore();
  const rows = useMemo(() => topMerchants(data.transactions, month), [data.transactions, month]);
  return (
    <Card className="worksheet-card">
      <div className="card-title"><div><h2>Where it went</h2></div></div>
      <p className="muted mini-table-hint">Your top merchants in {monthName(month)}, next to what they got in {monthName(shiftMonth(month, -1))}.</p>
      {rows.length ? (
        <div className="mini-table-wrap">
          <table className="mini-table">
            <thead><tr><th>Merchant</th><th>{monthName(month)}</th><th>{monthName(shiftMonth(month, -1))}</th></tr></thead>
            <tbody>
              {rows.map(r => {
                const up = r.previous > 0 && r.total > r.previous * 1.25;
                return (
                  <tr key={r.label}>
                    <td>{r.label}<small className="merchant-count"> ×{r.count}</small></td>
                    <td className={up ? 'negative' : undefined}>{formatCurrency(r.total)}</td>
                    <td className="muted">{r.previous ? formatCurrency(r.previous) : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : <p className="muted empty-state">No spending in {monthName(month)} yet.</p>}
    </Card>
  );
}

// ---------------------------------------------------------------------------------------------
// Credit cards: what carrying the balance costs, and a payoff planner.
// ---------------------------------------------------------------------------------------------

export function CardPlanner() {
  const { data, upsert } = useStore();
  const cards = data.financeAccounts.filter(a => a.type === 'Credit Card' && a.status !== 'Closed' && a.balance > 0);
  if (!cards.length) return null;
  return (
    <div className="card-planner-list">
      {cards.map(card => <CardPlannerRow key={card.id} card={card} onSave={p => void upsert('financeAccounts', { ...card, ...p, baseBalance: undefined, effectiveBalance: undefined, activityCount: undefined })} />)}
    </div>
  );
}

function CardPlannerRow({ card, onSave }: { card: FinanceAccount; onSave: (p: Partial<FinanceAccount>) => void }) {
  const apr = card.interestRate ?? 0;
  const [aprDraft, setAprDraft] = useState('');
  const defaultPayment = Math.max(card.minimumPayment ?? 0, Math.ceil(card.balance / 12 / 10) * 10);
  const [payment, setPayment] = useState(defaultPayment);
  const interest = monthlyInterest(card.balance, apr);
  const plan = payoffPlan(card.balance, apr, payment);
  const statement = card.statementPending ? undefined : card.statementBalance;
  const thisMonth = monthKey();
  return (
    <Card className="card-planner">
      <div className="card-planner-head">
        <CreditCard size={16} />
        <b>{card.name}</b>
        <span className="muted">{formatCurrency(card.balance)} owed{apr ? ` · ${apr}% APR` : ''}</span>
      </div>
      {apr > 0 ? (
        <p className="card-planner-line">
          {statement && card.paymentDueDate
            ? <>Pay the <b>{formatCurrency(statement)}</b> statement by {formatDate(card.paymentDueDate)} and there's no interest. Carry the balance instead and it costs about <b className="negative">{formatCurrency(interest)}</b> a month.</>
            : <>Carrying this balance costs about <b className="negative">{formatCurrency(interest)}</b> a month in interest.</>}
        </p>
      ) : (
        <p className="card-planner-line card-planner-apr">
          <span>Add the card's APR (on the statement) to see what carrying a balance costs.</span>
          <span className="card-planner-apr-entry">
            <input type="number" inputMode="decimal" min="0" step="0.01" placeholder="e.g. 24.99" aria-label={`${card.name} APR`} value={aprDraft} onChange={e => setAprDraft(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && Number(aprDraft) > 0) onSave({ interestRate: Number(aprDraft) }); }} />
            <span className="muted">%</span>
            <button type="button" className="btn primary small" disabled={!(Number(aprDraft) > 0)} onClick={() => onSave({ interestRate: Number(aprDraft) })}>Save</button>
          </span>
        </p>
      )}
      <div className="card-planner-plan">
        <span>Pay</span>
        <span className="card-planner-pay"><MoneyInput value={payment} onChange={setPayment} /></span>
        <span>a month →</span>
        {plan
          ? <b>{plan.months <= 1 ? 'paid off next month' : `paid off by ${formatMonthLabel(shiftMonth(thisMonth, plan.months))}`}{apr > 0 ? ` · ~${formatCurrency(plan.interest)} interest` : ''}</b>
          : <b className="negative">That doesn't cover the interest — it never gets paid off.</b>}
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------------------------------------
// Savings goals: a realistic pace, from what you actually keep.
// ---------------------------------------------------------------------------------------------

export function GoalPace({ goals }: { goals: FinanceGoal[] }) {
  const { data } = useStore();
  const thisMonth = monthKey();
  const kept = useMemo(() => typicalKept(data, thisMonth), [data, thisMonth]);
  const open = goals.filter(g => g.targetAmount > g.currentAmount);
  if (!open.length) return null;
  const hasSavingsAccount = data.financeAccounts.some(a => a.type === 'Savings' && a.status !== 'Closed');
  const oneOffCount = data.transactions.filter(isOneOff).length;
  return (
    <div className="goal-pace-list">
      {open.map(g => {
        const left = g.targetAmount - g.currentAmount;
        const monthsToTarget = g.targetDate ? Math.max(1, (Number(g.targetDate.slice(0, 4)) - Number(thisMonth.slice(0, 4))) * 12 + Number(g.targetDate.slice(5, 7)) - Number(thisMonth.slice(5, 7))) : 0;
        const needed = monthsToTarget ? left / monthsToTarget : 0;
        const atPaceMonths = kept > 0 ? Math.ceil(left / kept) : 0;
        return (
          <div className="goal-pace" key={g.id}>
            <b>{g.name}</b>: {formatCurrency(left)} to go
            {g.targetDate && <> by {formatDate(g.targetDate)} — that's <b>{formatCurrency(needed)}/mo</b></>}.
            {' '}
            {kept > 0
              ? <>You've kept about <b>{formatCurrency(kept)}/mo</b> lately{oneOffCount ? ' (one-offs aside)' : ''}, which gets there around <b>{formatMonthLabel(shiftMonth(thisMonth, atPaceMonths))}</b>{needed > kept * 1.05 ? ' — a later date, or a bigger monthly amount, would make it realistic.' : '.'}</>
              : <>Over the last 6 months you've averaged <b>{formatCurrency(kept)}/mo</b> kept{oneOffCount ? ' (one-offs aside)' : ''} — spending and investing have outpaced income, so nothing's been left over for it yet.</>}
            {!g.linkedAccountId && !hasSavingsAccount && <span className="goal-pace-tip"> Tip: a separate savings account linked to this goal keeps the money apart and fills in "Saved" by itself.</span>}
          </div>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Transactions: the row's "⋯" menu, splitting, and category rules.
// ---------------------------------------------------------------------------------------------

export function toggleOneOff(t: Transaction): Partial<Transaction> {
  const tags = t.tags ?? [];
  return { tags: isOneOff(t) ? tags.filter(x => x !== ONE_OFF_TAG) : [...tags, ONE_OFF_TAG] };
}

export const isSplit = (t: Transaction) => Boolean(t.splitOf || t.originalAmount != null);

export function TxActionsMenu({ t, onOneOff, onSplit, onRule, onDelete }: {
  t: Transaction; onOneOff: () => void; onSplit: () => void; onRule: () => void; onDelete?: () => void;
}) {
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!pos) return;
    const close = (e: Event) => { if (!menuRef.current?.contains(e.target as Node) && !btnRef.current?.contains(e.target as Node)) setPos(null); };
    const closeNow = () => setPos(null);
    document.addEventListener('pointerdown', close);
    window.addEventListener('scroll', closeNow, true);
    window.addEventListener('resize', closeNow);
    return () => { document.removeEventListener('pointerdown', close); window.removeEventListener('scroll', closeNow, true); window.removeEventListener('resize', closeNow); };
  }, [pos]);
  const open = () => {
    const r = btnRef.current!.getBoundingClientRect();
    const height = onDelete ? 168 : 132;
    setPos({ top: r.bottom + height > window.innerHeight ? r.top - height - 4 : r.bottom + 4, left: Math.max(8, r.right - 200) });
  };
  const run = (fn: () => void) => () => { setPos(null); fn(); };
  return (
    <>
      <button ref={btnRef} type="button" className={`icon-btn ${pos ? 'on' : ''}`} onClick={() => (pos ? setPos(null) : open())} aria-label="More actions" title="More actions"><MoreHorizontal size={14} /></button>
      {pos && (
        <div ref={menuRef} className="tx-actions-menu" style={{ top: pos.top, left: pos.left }} role="menu">
          {t.type === 'Expense' && <button type="button" role="menuitem" onClick={run(onOneOff)}>{isOneOff(t) ? '✓ One-off purchase' : 'Mark as one-off'}</button>}
          {t.type !== 'Transfer' && <button type="button" role="menuitem" onClick={run(onSplit)}>{isSplit(t) ? 'Edit or undo split…' : 'Split…'}</button>}
          {t.merchant.trim() && <button type="button" role="menuitem" onClick={run(onRule)}>Always file like this…</button>}
          {onDelete && <button type="button" role="menuitem" className="danger" onClick={run(onDelete)}><Trash2 size={13} /> Delete</button>}
        </div>
      )}
    </>
  );
}

interface SplitPart { key: string; categoryId: string; amount: number }

/**
 * Splits one transaction across categories. The original keeps the first part (and remembers its
 * full amount, so re-importing the same CSV still sees it as a duplicate); the rest become new
 * transactions marked as part of it. Undo puts it back together.
 */
export function SplitTransactionModal({ t, categories, onClose }: { t: Transaction; categories: FinanceCategory[]; onClose: () => void }) {
  const { data, upsert, remove } = useStore();
  const root = t.splitOf ? data.transactions.find(x => x.id === t.splitOf) ?? t : t;
  const children = data.transactions.filter(x => x.splitOf === root.id);
  const total = root.originalAmount ?? root.amount;
  const kind = root.type === 'Income' ? 'income' : 'expense';
  const options = categories.filter(c => c.kind === kind);
  const [parts, setParts] = useState<SplitPart[]>(() => children.length
    ? [root, ...children].map(x => ({ key: x.id, categoryId: x.categoryId ?? '', amount: x.amount }))
    : [{ key: 'a', categoryId: root.categoryId ?? '', amount: total }, { key: 'b', categoryId: '', amount: 0 }]);
  const sum = Math.round(parts.reduce((s, p) => s + p.amount, 0) * 100) / 100;
  const diff = Math.round((total - sum) * 100) / 100;
  const valid = Math.abs(diff) < 0.005 && parts.filter(p => p.amount > 0).length >= 2;
  const setPart = (key: string, p: Partial<SplitPart>) => setParts(list => list.map(x => (x.key === key ? { ...x, ...p } : x)));

  const save = () => {
    const kept = parts.filter(p => p.amount > 0);
    const [first, ...rest] = kept;
    void upsert('transactions', { ...root, amount: first.amount, categoryId: first.categoryId || undefined, originalAmount: total });
    rest.forEach((p, i) => {
      const existing = children[i];
      if (existing) void upsert('transactions', { ...existing, amount: p.amount, categoryId: p.categoryId || undefined });
      else {
        const { id: _id, createdAt: _c, updatedAt: _u, originalAmount: _o, ...base } = root;
        void upsert('transactions', newRecord<Transaction>({ ...base, amount: p.amount, categoryId: p.categoryId || undefined, splitOf: root.id, balanceApplied: false }));
      }
    });
    for (const extra of children.slice(rest.length)) void remove('transactions', extra.id);
    onClose();
  };
  const undo = () => {
    void upsert('transactions', { ...root, amount: total, originalAmount: undefined });
    for (const c of children) void remove('transactions', c.id);
    onClose();
  };

  return (
    <Modal
      eyebrow="Finance"
      title={`Split ${root.merchant || 'transaction'}`}
      onClose={onClose}
      footer={<>
        {children.length > 0 && <button type="button" className="btn ghost danger" onClick={undo}>Undo split</button>}
        <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
        <button type="button" className="btn primary" disabled={!valid} onClick={save}>Save split</button>
      </>}
    >
      <p className="muted split-hint">{formatDate(root.date)} · {formatCurrency(total)} total. Each part counts toward its own category's budget.</p>
      <div className="split-parts">
        {parts.map((p, i) => (
          <div className="split-part" key={p.key}>
            <select value={p.categoryId} onChange={e => setPart(p.key, { categoryId: e.target.value })} aria-label={`Part ${i + 1} category`}>
              <option value="">— Category —</option>
              {options.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <MoneyInput value={p.amount} onChange={n => setPart(p.key, { amount: n })} />
            {parts.length > 2 && <button type="button" className="icon-btn" onClick={() => setParts(list => list.filter(x => x.key !== p.key))} aria-label="Remove this part"><X size={14} /></button>}
          </div>
        ))}
      </div>
      <div className="split-footer">
        <button type="button" className="text-btn" onClick={() => setParts(list => [...list, { key: crypto.randomUUID(), categoryId: '', amount: Math.max(0, diff) }])}><Plus size={13} /> Add a part</button>
        {Math.abs(diff) >= 0.005 && (
          <span className={diff > 0 ? 'muted' : 'negative'}>
            {diff > 0 ? `${formatCurrency(diff)} left to assign` : `${formatCurrency(-diff)} too much`}
            {diff > 0 && <button type="button" className="text-btn" onClick={() => setParts(list => list.map((x, j) => (j === list.length - 1 ? { ...x, amount: Math.round((x.amount + diff) * 100) / 100 } : x)))}>Put it in the last part</button>}
          </span>
        )}
      </div>
    </Modal>
  );
}

/** Make (or edit) an "always file anything containing X as Y" rule, optionally re-filing past ones. */
export function CategoryRuleModal({ merchant, categoryId, categories, onClose, onManage }: {
  merchant: string; categoryId?: string; categories: FinanceCategory[]; onClose: () => void; onManage?: () => void;
}) {
  const { data, upsert, updateSettings } = useStore();
  const [contains, setContains] = useState(() => rulePhraseFor(merchant));
  const [target, setTarget] = useState(categoryId ?? '');
  const [refile, setRefile] = useState(true);
  const phrase = contains.trim().toLowerCase();
  const matches = useMemo(
    () => (phrase.length >= 2 ? data.transactions.filter(t => t.type !== 'Transfer' && t.merchant.toLowerCase().includes(phrase)) : []),
    [data.transactions, phrase]
  );
  const toRefile = matches.filter(t => t.categoryId !== target);
  const save = () => {
    const rules = data.settings.categoryRules ?? [];
    const existing = rules.find(r => r.contains.trim().toLowerCase() === phrase);
    const next: CategoryRule[] = existing
      ? rules.map(r => (r.id === existing.id ? { ...r, categoryId: target } : r))
      : [...rules, { id: crypto.randomUUID(), contains: contains.trim(), categoryId: target }];
    void updateSettings({ categoryRules: next });
    if (refile) for (const t of toRefile) void upsert('transactions', { ...t, categoryId: target });
    onClose();
  };
  return (
    <Modal
      eyebrow="Finance"
      title="Always file like this"
      onClose={onClose}
      footer={<>
        {onManage && <button type="button" className="btn ghost" onClick={onManage}>All rules</button>}
        <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
        <button type="button" className="btn primary" disabled={phrase.length < 2 || !target} onClick={save}>Save rule</button>
      </>}
    >
      <div className="sheet-form rule-form">
        <label><span>When the description contains</span><input type="text" value={contains} onChange={e => setContains(e.target.value)} placeholder="e.g. honest abes" /></label>
        <label>
          <span>File it under</span>
          <select value={target} onChange={e => setTarget(e.target.value)}>
            <option value="">— Category —</option>
            {categories.map(c => <option key={c.id} value={c.id}>{c.name}{c.kind === 'income' ? ' (income)' : ''}</option>)}
          </select>
        </label>
        <p className="muted rule-count">
          Matches {matches.length} transaction{matches.length === 1 ? '' : 's'} so far
          {matches.length > 0 && <> — e.g. {[...new Set(matches.slice(0, 3).map(t => merchantLabel(t.merchant)))].join(', ')}</>}.
          New imports and typed entries will use it.
        </p>
        {target && toRefile.length > 0 && (
          <label className="rule-refile"><input type="checkbox" checked={refile} onChange={e => setRefile(e.target.checked)} /> Also re-file the {toRefile.length} past one{toRefile.length === 1 ? '' : 's'} filed differently</label>
        )}
      </div>
    </Modal>
  );
}

export function CategoryRulesModal({ categories, onClose }: { categories: FinanceCategory[]; onClose: () => void }) {
  const { data, updateSettings } = useStore();
  const rules = data.settings.categoryRules ?? [];
  const [contains, setContains] = useState('');
  const [target, setTarget] = useState('');
  const save = (next: CategoryRule[]) => void updateSettings({ categoryRules: next });
  const add = () => {
    if (contains.trim().length < 2 || !target) return;
    save([...rules, { id: crypto.randomUUID(), contains: contains.trim(), categoryId: target }]);
    setContains(''); setTarget('');
  };
  return (
    <Modal eyebrow="Finance" title="Category rules" onClose={onClose} footer={<button type="button" className="btn primary" onClick={onClose}>Done</button>}>
      <p className="muted rule-count">Anything whose description contains the text goes in that category — on import and when typed in. When two rules match, the longer text wins.</p>
      <div className="rule-list">
        {!rules.length && <p className="muted">No rules yet. Pick "Always file like this…" on a transaction, or add one here.</p>}
        {rules.map(r => (
          <div className="rule-row" key={r.id}>
            <input type="text" value={r.contains} aria-label="Contains" onChange={e => save(rules.map(x => (x.id === r.id ? { ...x, contains: e.target.value } : x)))} />
            <span className="muted">→</span>
            <select value={r.categoryId} aria-label="Category" onChange={e => save(rules.map(x => (x.id === r.id ? { ...x, categoryId: e.target.value } : x)))}>
              {!categories.some(c => c.id === r.categoryId) && <option value={r.categoryId}>(deleted category)</option>}
              {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <button type="button" className="icon-btn danger" onClick={() => save(rules.filter(x => x.id !== r.id))} aria-label={`Delete the rule for ${r.contains}`}><Trash2 size={14} /></button>
          </div>
        ))}
        <div className="rule-row rule-row-new">
          <input type="text" value={contains} placeholder="Contains…" aria-label="New rule text" onChange={e => setContains(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') add(); }} />
          <span className="muted">→</span>
          <select value={target} aria-label="New rule category" onChange={e => setTarget(e.target.value)}>
            <option value="">— Category —</option>
            {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <button type="button" className="icon-btn" disabled={contains.trim().length < 2 || !target} onClick={add} aria-label="Add rule"><Plus size={14} /></button>
        </div>
      </div>
    </Modal>
  );
}

/** After a category is changed by hand: "always file X like this?" */
export function RuleOfferBar({ merchant, categoryName, onAccept, onDismiss }: { merchant: string; categoryName: string; onAccept: () => void; onDismiss: () => void }) {
  return (
    <div className="rule-offer" role="status">
      <Wand2 size={15} />
      <span>Always file <b>{merchantLabel(merchant)}</b> as <b>{categoryName}</b>?</span>
      <button type="button" className="btn primary small" onClick={onAccept}>Make a rule</button>
      <button type="button" className="icon-btn" onClick={onDismiss} aria-label="No thanks"><X size={14} /></button>
    </div>
  );
}
