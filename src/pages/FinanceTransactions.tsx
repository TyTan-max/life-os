import { useEffect, useMemo, useRef, useState } from 'react';
import { takeJumpFor } from '../lib/jumpTo';
import { ListChecks, Pencil, Plus, Search, SlidersHorizontal, Trash2, Upload, Wand2, X } from 'lucide-react';
import { useStore, newRecord } from '../store';
import { DatePicker } from '../components/DatePicker';
import { NumberCell, NotesCell } from '../components/GridCells';
import { ListManagerModal } from '../components/ListManagerModal';
import { ImportTransactionsModal } from '../components/ImportTransactionsModal';
import { SortableTh, SortableThLabel, toggleSort } from '../components/SortableTh';
import type { SortState } from '../components/SortableTh';
import { SwipeRow } from '../components/SwipeRow';
import { Sheet } from '../components/Sheet';
import { useIsMobile } from '../hooks/useIsMobile';
import { useFabAction } from '../hooks/useFabAction';
import { formatCurrency, formatDate, Modal, MoneyInput } from '../components/UI';
import { suggestCategory, lookupMerchantCategoryId, normalizeMerchantKey } from '../lib/autoCategorize';
import { reconcileTransferBalances } from '../lib/transferBalance';
import { IMPORT_REQUEST_EVENT, takeImportRequest } from '../lib/importRequest';
import { isLiabilityAccount } from './FinanceAccounts';
import { CategoryRuleModal, CategoryRulesModal, isSplit, RuleOfferBar, SplitTransactionModal, toggleOneOff, TxActionsMenu } from '../components/FinanceInsights';
import { isOneOff, ruleCategoryId } from '../lib/financeInsights';
import { CORE_TRANSACTION_TYPES } from '../types';
import type { FinanceAccount, FinanceCategory, Transaction, TransactionType } from '../types';

type ManagerTarget = 'account' | 'category' | 'type' | null;
type TxSortKey = 'date' | 'merchant' | 'amount' | 'type' | 'account' | 'category';

const UNCATEGORIZED_FILTER = '__uncategorized__';

export function FinanceTransactions({ typeFilter, autoAdd, onAutoAdded }: {
  typeFilter?: TransactionType;
  // Set by Finance's phone layout when the FAB was tapped on another tab: open a new
  // transaction as soon as this mounts, then report back so it only happens once.
  autoAdd?: boolean;
  onAutoAdded?: () => void;
} = {}) {
  const { data, upsert, remove, updateSettings } = useStore();
  const isMobile = useIsMobile();
  const [editingId, setEditingId] = useState<string | null>(null);
  const byOrder = (a: { order?: number }, b: { order?: number }) => (a.order ?? 9999) - (b.order ?? 9999);
  // Memoized so these keep a stable reference across renders that don't actually change the
  // underlying data — otherwise every useMemo below that depends on them (searchedTransactions,
  // sortedTransactions) would see a "new" array on every render and recompute regardless, which
  // defeats the point of memoizing them in the first place (scrolling the virtualized grid alone
  // triggers a re-render on every tick).
  const accounts = useMemo(() => data.financeAccounts.slice().sort(byOrder), [data.financeAccounts]);
  const categories = useMemo(() => data.financeCategories.slice().sort(byOrder), [data.financeCategories]);
  const customTypes = data.settings.customTransactionTypes ?? [];
  const allTypes: TransactionType[] = [...CORE_TRANSACTION_TYPES, ...customTypes];
  const isIncomeView = typeFilter === 'Income';
  // The plain Transactions tab now excludes Income entirely — that's what the Income tab is for.
  // Memoized because scrolling the (now virtualized) grid updates state on every scroll tick —
  // without this, that would re-run the filter+sort over the full history on every tick too.
  const transactions = useMemo(
    () => (typeFilter ? data.transactions.filter(t => t.type === typeFilter) : data.transactions.filter(t => t.type !== 'Income')),
    [data.transactions, typeFilter]
  );

  const accountName = (id?: string) => accounts.find(a => a.id === id)?.name ?? '';
  const categoryName = (id?: string) => categories.find(c => c.id === id)?.name ?? '';
  const relevantCategories = useMemo(
    () => categories.filter(c => c.kind === (isIncomeView ? 'income' : 'expense')),
    [categories, isIncomeView]
  );

  // Date range filter (inclusive on both ends) — dates are stored as YYYY-MM-DD strings so plain
  // string comparison sorts correctly without parsing.
  // Arriving from All Notes: narrow the list to that one transaction (its merchant, on its day).
  const [jump] = useState(() => takeJumpFor('transactions'));
  const [dateFrom, setDateFrom] = useState(jump?.date ?? '');
  const [dateTo, setDateTo] = useState(jump?.date ?? '');
  // Category filter: '' = all categories, UNCATEGORIZED_FILTER = rows with no category set, else a categoryId.
  const [categoryFilter, setCategoryFilter] = useState('');
  // Phone-only: the filter sheet, and ids of rows the FAB created in this session — adding a
  // transaction saves a blank row immediately so the edit sheet has something to edit, and one
  // that's still blank when the sheet closes is discarded rather than left as a $0 orphan.
  const [filtersOpen, setFiltersOpen] = useState(false);
  const createdHere = useRef(new Set<string>());
  const filteredTransactions = useMemo(() => {
    return transactions.filter(t => {
      if (dateFrom && t.date < dateFrom) return false;
      if (dateTo && t.date > dateTo) return false;
      if (categoryFilter === UNCATEGORIZED_FILTER) { if (t.categoryId) return false; }
      else if (categoryFilter && t.categoryId !== categoryFilter) return false;
      return true;
    });
  }, [transactions, dateFrom, dateTo, categoryFilter]);

  // Keeps the filter in sync with the live category list: if the category currently selected in
  // the filter gets deleted (via Manage Categories), fall back to "All categories" instead of
  // silently filtering on an id that no longer exists in the dropdown.
  useEffect(() => {
    if (!categoryFilter || categoryFilter === UNCATEGORIZED_FILTER) return;
    if (!relevantCategories.some(c => c.id === categoryFilter)) setCategoryFilter('');
  }, [categoryFilter, relevantCategories]);

  // Matches merchant, notes, account, and category text — a history in the thousands (e.g. after
  // a few bank CSV imports) is otherwise unnavigable without scrolling and eyeballing every row.
  const [search, setSearch] = useState(jump?.search ?? '');
  const searchedTransactions = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return filteredTransactions;
    return filteredTransactions.filter(t =>
      t.merchant.toLowerCase().includes(q) ||
      (t.notes ?? '').toLowerCase().includes(q) ||
      accountName(t.accountId).toLowerCase().includes(q) ||
      categoryName(t.categoryId).toLowerCase().includes(q)
    );
  }, [filteredTransactions, search, accounts, categories]);

  const [sort, setSort] = useState<SortState<TxSortKey>>({ key: 'date', dir: 'desc' });

  // Merchant/Payee column width: null means the regular auto-sized width. Dragging the resize
  // handle sets an explicit width; double-clicking it clears back to null.
  const [merchantColWidth, setMerchantColWidth] = useState<number | null>(null);
  const merchantResizeRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const startMerchantResize = (e: React.MouseEvent<HTMLSpanElement>) => {
    e.preventDefault();
    const th = e.currentTarget.closest('th');
    const startWidth = th?.getBoundingClientRect().width ?? 200;
    merchantResizeRef.current = { startX: e.clientX, startWidth };
    const onMove = (ev: MouseEvent) => {
      if (!merchantResizeRef.current) return;
      const delta = ev.clientX - merchantResizeRef.current.startX;
      setMerchantColWidth(Math.min(600, Math.max(120, merchantResizeRef.current.startWidth + delta)));
    };
    const onUp = () => {
      merchantResizeRef.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };
  const sortedTransactions = useMemo(() => searchedTransactions.slice().sort((a, b) => {
    let cmp = 0;
    switch (sort.key) {
      case 'date': cmp = a.date.localeCompare(b.date); break;
      case 'merchant': cmp = a.merchant.localeCompare(b.merchant); break;
      case 'amount': cmp = a.amount - b.amount; break;
      case 'type': cmp = a.type.localeCompare(b.type); break;
      case 'account': cmp = accountName(a.accountId).localeCompare(accountName(b.accountId)); break;
      case 'category': cmp = categoryName(a.categoryId).localeCompare(categoryName(b.categoryId)); break;
    }
    return sort.dir === 'asc' ? cmp : -cmp;
  }), [searchedTransactions, sort, accounts, categories]);
  // Total of every row currently matching search/date/category filters — not just the rows the
  // virtualized grid happens to have rendered.
  const amountSum = useMemo(() => sortedTransactions.reduce((s, t) => s + t.amount, 0), [sortedTransactions]);
  const [showAmountSum, setShowAmountSum] = useState(false);
  // Income can't land in a liability account (a loan or credit card isn't a deposit destination).
  const accountOptions = isIncomeView ? accounts.filter(a => !isLiabilityAccount(a.type)) : accounts;
  // Local date, not `.toISOString()` — that converts to UTC, which reads as "tomorrow" late
  // enough in the day for anyone west of UTC (e.g. a new transaction defaulting to the wrong day).
  const todayDate = new Date();
  const today = `${todayDate.getFullYear()}-${String(todayDate.getMonth() + 1).padStart(2, '0')}-${String(todayDate.getDate()).padStart(2, '0')}`;
  const noun = isIncomeView ? 'income' : 'transaction';
  // The Income tab is locked to Income — reclassifying away would just make the row vanish from
  // this view, so it isn't offered here. Use the Transactions tab for Expense/Transfer entries.
  const typeOptions = allTypes.filter(ty => ty !== 'Income');
  const [manager, setManager] = useState<ManagerTarget>(null);
  const [showImport, setShowImport] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkCategoryId, setBulkCategoryId] = useState('');
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [lastCheckedId, setLastCheckedId] = useState<string | null>(null);
  // Tracks whether Shift was held for the mousedown that's about to produce a checkbox's change
  // event — onChange itself doesn't carry modifier keys, and calling preventDefault in onClick to
  // read e.shiftKey there instead fights React's controlled-checkbox reconciliation (the checkbox
  // under the cursor can end up visually out of sync with its own just-computed selection state).
  const shiftHeldRef = useRef(false);

  // Shift-click extends the selection from the last row you clicked through this one — standard
  // spreadsheet range-select — instead of forcing one click per row for a long run of transactions.
  const toggleSelected = (id: string, shiftKey: boolean) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      const index = sortedTransactions.findIndex(t => t.id === id);
      const lastIndex = lastCheckedId ? sortedTransactions.findIndex(t => t.id === lastCheckedId) : -1;
      if (shiftKey && lastIndex >= 0 && index >= 0) {
        const [start, end] = lastIndex < index ? [lastIndex, index] : [index, lastIndex];
        for (let i = start; i <= end; i++) next.add(sortedTransactions[i].id);
      } else if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
    setLastCheckedId(id);
  };

  const toggleSelectAll = () => {
    setSelectedIds(prev => prev.size === sortedTransactions.length ? new Set() : new Set(sortedTransactions.map(t => t.id)));
  };

  // One click to grab every transaction sharing this exact merchant text — the common case when
  // cleaning up a backlog (e.g. a dozen CSV-imported rows from the same recurring merchant) rather
  // than a one-off range.
  const selectAllWithMerchant = (merchant: string) => {
    const key = merchant.trim().toLowerCase();
    if (!key) return;
    setSelectedIds(prev => {
      const next = new Set(prev);
      for (const t of sortedTransactions) {
        if (t.merchant.trim().toLowerCase() === key) next.add(t.id);
      }
      return next;
    });
  };

  const applyBulkCategory = () => {
    if (!bulkCategoryId) return;
    for (const t of sortedTransactions) {
      if (selectedIds.has(t.id)) patch(t, { categoryId: bulkCategoryId }, true);
    }
    setSelectedIds(new Set());
    setBulkCategoryId('');
  };

  const importTransactions = (records: Transaction[]) => {
    for (const record of records) void upsert('transactions', record);
    setShowImport(false);
  };

  const merchantCategoryMap = data.settings.merchantCategoryMap ?? {};
  const categoryRules = data.settings.categoryRules;
  // Split, rule and rules-list dialogs, and the "always file like this?" offer.
  const [splitId, setSplitId] = useState<string | null>(null);
  const [ruleFor, setRuleFor] = useState<{ merchant: string; categoryId?: string } | null>(null);
  const [showRules, setShowRules] = useState(false);
  const [ruleOffer, setRuleOffer] = useState<{ merchant: string; categoryId: string } | null>(null);

  const patch = (t: Transaction, p: Partial<Transaction>, quiet = false) => {
    const next = { ...t, ...p };
    if ('merchant' in p && !t.categoryId) {
      const merchant = String(p.merchant);
      const ruled = ruleCategoryId(merchant, categoryRules, categories);
      const mapped = ruled ?? lookupMerchantCategoryId(merchant, merchantCategoryMap);
      if (mapped && categories.some(c => c.id === mapped)) {
        next.categoryId = mapped;
      } else {
        const suggestion = suggestCategory(merchant);
        if (suggestion) {
          const match = categories.find(c => c.name.toLowerCase() === suggestion.toLowerCase());
          if (match) next.categoryId = match.id;
        }
      }
    }
    // A category assigned by hand is a stronger signal than the keyword rules — remember it
    // against this exact merchant text so future transactions (typed or CSV-imported) from the
    // same merchant auto-fill the same category instead of coming in blank.
    if ('categoryId' in p && p.categoryId && next.merchant) {
      const key = normalizeMerchantKey(next.merchant);
      if (key && merchantCategoryMap[key] !== p.categoryId) {
        void updateSettings({ merchantCategoryMap: { ...merchantCategoryMap, [key]: p.categoryId } });
      }
      if (!quiet && p.categoryId !== t.categoryId && ruleCategoryId(next.merchant, categoryRules, categories) !== p.categoryId) {
        setRuleOffer({ merchant: next.merchant, categoryId: p.categoryId });
      }
    }
    for (const account of reconcileTransferBalances(t, next, accounts)) void upsert('financeAccounts', account);
    void upsert('transactions', next);
  };

  const deleteTransaction = (t: Transaction) => {
    for (const account of reconcileTransferBalances(t, null, accounts)) void upsert('financeAccounts', account);
    void remove('transactions', t.id);
  };

  const deleteSelectedTransactions = () => {
    for (const t of sortedTransactions) {
      if (selectedIds.has(t.id)) deleteTransaction(t);
    }
    setSelectedIds(new Set());
    setConfirmBulkDelete(false);
  };

  const addTransaction = () => {
    const record = newRecord<Transaction>({ date: today, merchant: '', amount: 0, type: typeFilter ?? 'Expense', balanceApplied: true });
    void upsert('transactions', record);
    // Desktop edits inline in the grid, so there's nothing to open there — this only matters
    // on mobile, where "add" would otherwise create a blank row and strand it in the list with
    // no indication which one is new.
    if (isMobile) { createdHere.current.add(record.id); setEditingId(record.id); }
  };
  // Only meaningful while this is actually the transactions (not "Income") sub-view — the FAB
  // falls back to Capture when it isn't, since neither ledger sub-tab nor Finance's own tab is
  // reachable from here to redirect into.
  useFabAction('Finance', typeFilter === 'Income' ? 'Add income' : 'Add transaction', addTransaction);
  // Ref-guarded: StrictMode runs mount effects twice in development, which would add two rows.
  const autoAddedRef = useRef(false);
  useEffect(() => {
    if (!autoAdd || autoAddedRef.current) return;
    autoAddedRef.current = true;
    addTransaction();
    onAutoAdded?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoAdd]);
  // "Import" pressed elsewhere (the stale-data banner): open the import dialog here.
  useEffect(() => {
    if (typeFilter === 'Income') return;
    if (takeImportRequest()) setShowImport(true);
    const onRequest = () => { if (takeImportRequest()) setShowImport(true); };
    window.addEventListener(IMPORT_REQUEST_EVENT, onRequest);
    return () => window.removeEventListener(IMPORT_REQUEST_EVENT, onRequest);
  }, [typeFilter]);

  const addAccount = (name: string) => {
    void upsert('financeAccounts', newRecord<FinanceAccount>({ name, type: 'Checking', balance: 0, status: 'Active' }));
  };

  const addCategory = (name: string) => {
    void upsert('financeCategories', newRecord<FinanceCategory>({ name, kind: isIncomeView ? 'income' : 'expense', color: '#4f5bd5' }));
  };

  const addType = (name: string) => {
    if (allTypes.some(ty => ty.toLowerCase() === name.toLowerCase())) return;
    void updateSettings({ customTransactionTypes: [...customTypes, name] });
  };

  const deleteType = (name: string) => {
    void updateSettings({ customTransactionTypes: customTypes.filter(ty => ty !== name) });
  };

  const reorderAccounts = (orderedIds: string[]) => {
    orderedIds.forEach((id, index) => {
      const account = accounts.find(a => a.id === id);
      if (account && account.order !== index) void upsert('financeAccounts', { ...account, order: index });
    });
  };

  const reorderCategories = (orderedIds: string[]) => {
    orderedIds.forEach((id, index) => {
      const category = categories.find(c => c.id === id);
      if (category && category.order !== index) void upsert('financeCategories', { ...category, order: index });
    });
  };

  const reorderTypes = (orderedIds: string[]) => {
    const nextCustom = orderedIds.filter(id => !(CORE_TRANSACTION_TYPES as readonly string[]).includes(id));
    void updateSettings({ customTransactionTypes: nextCustom });
  };

  const editing = sortedTransactions.find(t => t.id === editingId) ?? null;
  const splitting = splitId ? data.transactions.find(t => t.id === splitId) ?? null : null;
  const insightDialogs = (
    <>
      {ruleOffer && (
        <RuleOfferBar
          merchant={ruleOffer.merchant}
          categoryName={categoryName(ruleOffer.categoryId)}
          onAccept={() => { setRuleFor(ruleOffer); setRuleOffer(null); }}
          onDismiss={() => setRuleOffer(null)}
        />
      )}
      {splitting && <SplitTransactionModal t={splitting} categories={categories} onClose={() => setSplitId(null)} />}
      {ruleFor && (
        <CategoryRuleModal
          merchant={ruleFor.merchant}
          categoryId={ruleFor.categoryId}
          categories={categories}
          onClose={() => setRuleFor(null)}
          onManage={() => { setRuleFor(null); setShowRules(true); }}
        />
      )}
      {showRules && <CategoryRulesModal categories={categories} onClose={() => setShowRules(false)} />}
    </>
  );
  // Extra notes under a row: one-off, split.
  const rowFlags = (t: Transaction) => [isOneOff(t) ? 'One-off' : null, isSplit(t) ? 'Split' : null].filter(Boolean) as string[];
  const closeEditor = () => {
    if (editing && createdHere.current.has(editing.id)) {
      createdHere.current.delete(editing.id);
      const blank = !editing.merchant.trim() && !editing.amount && !editing.categoryId && !editing.notes?.trim();
      if (blank) deleteTransaction(editing);
    }
    setEditingId(null);
  };

  // Windowed rendering for the desktop grid: with a history that can run into the thousands of
  // rows (e.g. after a few bank CSV imports), mounting every row's inputs at once measurably slows
  // typing and re-renders. Only the rows within the scroll viewport (plus overscan) are ever in the
  // DOM; two spacer rows stand in for the rest so the scrollbar's size/position stays correct.
  // ROW_HEIGHT is a fixed estimate matching the grid's normal (non-expanded) row height — a note
  // cell temporarily growing while focused can nudge the scrollbar by a few pixels, which is an
  // acceptable trade-off for not measuring every row on every render.
  const ROW_HEIGHT = 49;
  const OVERSCAN = 8;
  const VIEWPORT_HEIGHT = 520;
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const rowsInView = Math.ceil(VIEWPORT_HEIGHT / ROW_HEIGHT) + OVERSCAN * 2;
  // Clamped against the current (possibly just-shrunk-by-search) list length — without this, a
  // scrollTop left over from a longer, unfiltered list could put rowStart past the end of a newly
  // filtered one, rendering zero rows until the user manually scrolled back up.
  const maxRowStart = Math.max(0, sortedTransactions.length - rowsInView);
  const rowStart = Math.min(maxRowStart, Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN));
  const rowEnd = Math.min(sortedTransactions.length, rowStart + rowsInView);
  const visibleTransactions = sortedTransactions.slice(rowStart, rowEnd);
  const topSpacerHeight = rowStart * ROW_HEIGHT;
  const bottomSpacerHeight = (sortedTransactions.length - rowEnd) * ROW_HEIGHT;
  // Columns that are empty across the whole list stay hidden until something needs them:
  // To Account only matters once a Transfer is listed; Notes can be revealed with its toggle.
  const [notesColumnOpen, setNotesColumnOpen] = useState(false);
  const showToAccount = !isIncomeView && sortedTransactions.some(t => t.type === 'Transfer');
  const showNotes = notesColumnOpen || sortedTransactions.some(t => t.notes?.trim());
  const columnCount = 8 + (showToAccount ? 1 : 0) + (showNotes ? 1 : 0);

  // A new search (or re-sort) should show results from the top rather than leaving the view
  // wherever it happened to be scrolled to in the previous (differently filtered/ordered) list.
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
    setScrollTop(0);
  }, [search, sort, dateFrom, dateTo, categoryFilter]);

  const searchBox = (
    <div className="toolbar-search tx-search">
      <Search size={14} />
      <input
        type="text"
        value={search}
        onChange={e => setSearch(e.target.value)}
        placeholder={`Search ${noun === 'income' ? 'income' : 'transactions'}…`}
      />
      {search && (
        <button type="button" className="icon-btn" onClick={() => setSearch('')} aria-label="Clear search">
          <X size={14} />
        </button>
      )}
    </div>
  );

  const dateRangeFilter = (
    <div className="tx-date-range-filter">
      <DatePicker value={dateFrom} onChange={setDateFrom} placeholder="From" />
      <span className="tx-date-range-sep">–</span>
      <DatePicker value={dateTo} onChange={setDateTo} placeholder="To" />
      {(dateFrom || dateTo) && (
        <button
          type="button"
          className="icon-btn"
          onClick={() => { setDateFrom(''); setDateTo(''); }}
          aria-label="Clear date range"
          title="Clear date range"
        >
          <X size={14} />
        </button>
      )}
    </div>
  );

  const categoryFilterSelect = (
    <div className="tx-category-filter">
      <select value={categoryFilter} onChange={e => setCategoryFilter(e.target.value)} aria-label="Filter by category">
        <option value="">All categories</option>
        <option value={UNCATEGORIZED_FILTER}>Uncategorized</option>
        {relevantCategories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      {categoryFilter && (
        <button
          type="button"
          className="icon-btn"
          onClick={() => setCategoryFilter('')}
          aria-label="Clear category filter"
          title="Clear category filter"
        >
          <X size={14} />
        </button>
      )}
    </div>
  );

  if (isMobile) {
    // Rows grouped under sticky day headers (the list is date-sorted, so a group is just a run
    // of equal dates). Each row is one 60px line — merchant, category · account, amount — where
    // the old card spent ~120px on labelled CATEGORY/ACCOUNT fields.
    const groups: { date: string; items: Transaction[] }[] = [];
    for (const t of sortedTransactions) {
      const last = groups[groups.length - 1];
      if (last && last.date === t.date) last.items.push(t);
      else groups.push({ date: t.date, items: [t] });
    }
    const yesterday = (() => {
      const d = new Date(`${today}T12:00:00`);
      d.setDate(d.getDate() - 1);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    })();
    const dayLabel = (date: string) => date === today ? 'Today'
      : date === yesterday ? 'Yesterday'
      : new Date(`${date}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
    const toneOf = (t: Transaction) => isIncomeView ? 'positive' : t.type === 'Transfer' ? '' : 'negative';
    const activeFilterCount = (dateFrom || dateTo ? 1 : 0) + (categoryFilter ? 1 : 0);

    return (
      <>
        <div className="tx-m-toolbar">
          {searchBox}
          <button
            type="button"
            className={`tx-m-tool ${activeFilterCount ? 'on' : ''}`}
            onClick={() => setFiltersOpen(true)}
            aria-label={activeFilterCount ? `Filters (${activeFilterCount} active)` : 'Filters'}
          >
            <SlidersHorizontal size={17} />
            {activeFilterCount > 0 && <span className="tx-m-badge">{activeFilterCount}</span>}
          </button>
          {accounts.length > 0 && (
            <button type="button" className="tx-m-tool" onClick={() => setShowImport(true)} aria-label="Import CSV">
              <Upload size={17} />
            </button>
          )}
        </div>
        {activeFilterCount > 0 && (
          <button type="button" className="tx-m-filter-summary" onClick={() => { setDateFrom(''); setDateTo(''); setCategoryFilter(''); }}>
            {[
              dateFrom || dateTo ? `${dateFrom ? formatDate(dateFrom) : '…'} – ${dateTo ? formatDate(dateTo) : '…'}` : null,
              categoryFilter ? (categoryFilter === UNCATEGORIZED_FILTER ? 'Uncategorized' : categoryName(categoryFilter)) : null
            ].filter(Boolean).join(' · ')}
            <X size={13} />
          </button>
        )}

        {groups.length === 0 ? (
          <p className="muted mrl-empty">
            {search || activeFilterCount ? 'No matches for your search or filters.' : `No ${noun === 'income' ? 'income logged' : 'transactions'} yet — tap + to add one.`}
          </p>
        ) : (
          <div className="tx-m-list">
            {groups.map(group => {
              const dayTotal = group.items.filter(t => t.type !== 'Transfer').reduce((s, t) => s + t.amount, 0);
              return (
                <section key={group.date} className="tx-m-day">
                  <h3 className="tx-m-day-head">
                    <span>{dayLabel(group.date)}</span>
                    <span className="tx-m-day-total">{formatCurrency(dayTotal)}</span>
                  </h3>
                  <div className="tx-m-day-rows">
                    {group.items.map(t => {
                      const category = categories.find(c => c.id === t.categoryId);
                      const title = t.merchant || `(no ${noun === 'income' ? 'source' : 'merchant'})`;
                      const tone = toneOf(t);
                      return (
                        <SwipeRow key={t.id} trailing={{ label: 'Delete', icon: <Trash2 size={16} />, onTrigger: () => deleteTransaction(t) }}>
                          <button type="button" className="tx-m-row" onClick={() => setEditingId(t.id)}>
                            <span
                              className="tx-m-avatar"
                              style={category?.color ? { color: category.color, background: `color-mix(in srgb, ${category.color} 18%, transparent)` } : undefined}
                              aria-hidden="true"
                            >
                              {(category?.name || title).trim().charAt(0).toUpperCase() || '?'}
                            </span>
                            <span className="tx-m-text">
                              <b>{title}</b>
                              <small>{[category?.name ?? 'Uncategorized', accountName(t.accountId), ...rowFlags(t)].filter(Boolean).join(' · ')}</small>
                            </span>
                            <span className={`tx-m-amount ${tone}`}>
                              {tone === 'positive' ? '+' : tone === 'negative' ? '−' : ''}{formatCurrency(t.amount)}
                            </span>
                          </button>
                        </SwipeRow>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        )}

        {filtersOpen && (
          <Sheet
            title="Filters"
            onClose={() => setFiltersOpen(false)}
            footer={<>
              <button type="button" className="btn ghost" onClick={() => { setDateFrom(''); setDateTo(''); setCategoryFilter(''); }} disabled={!activeFilterCount}>Clear all</button>
              <button type="button" className="btn teal" onClick={() => setFiltersOpen(false)}>
                Show {sortedTransactions.length} {noun === 'income' ? 'entries' : `transaction${sortedTransactions.length === 1 ? '' : 's'}`}
              </button>
            </>}
          >
            <div className="sheet-form">
              <label><span>From</span><DatePicker value={dateFrom} onChange={setDateFrom} placeholder="Any date" /></label>
              <label><span>To</span><DatePicker value={dateTo} onChange={setDateTo} placeholder="Any date" /></label>
              <label>
                <span>Category</span>
                <select value={categoryFilter} onChange={e => setCategoryFilter(e.target.value)}>
                  <option value="">All categories</option>
                  <option value={UNCATEGORIZED_FILTER}>Uncategorized</option>
                  {relevantCategories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
              <button type="button" className="btn ghost" onClick={() => { setFiltersOpen(false); setShowRules(true); }}>
                <Wand2 size={15} /> Category rules{categoryRules?.length ? ` (${categoryRules.length})` : ''}
              </button>
            </div>
          </Sheet>
        )}

        {insightDialogs}
        {showImport && (
          <ImportTransactionsModal
            accounts={accountOptions}
            categories={categories}
            existingTransactions={data.transactions}
            merchantCategoryMap={merchantCategoryMap}
            bills={data.bills}
            onImport={importTransactions}
            onClose={() => setShowImport(false)}
          />
        )}

        {editing && (
          <Sheet
            title={editing.merchant || `Edit ${noun}`}
            onClose={closeEditor}
            footer={<>
              <button type="button" className="btn ghost danger" onClick={() => { createdHere.current.delete(editing.id); deleteTransaction(editing); setEditingId(null); }}>
                <Trash2 size={15} /> Delete
              </button>
              <button type="button" className="btn teal" onClick={closeEditor}>Done</button>
            </>}
          >
            <div className="sheet-form">
              <label><span>Date</span><DatePicker value={editing.date} onChange={v => patch(editing, { date: v })} /></label>
              <label>
                <span>Merchant / Payee</span>
                <input type="text" value={editing.merchant} placeholder="e.g. Walmart, Paycheck…" onChange={e => patch(editing, { merchant: e.target.value })} />
              </label>
              <label>
                <span>Amount</span>
                <MoneyInput value={editing.amount} onChange={n => patch(editing, { amount: n })} />
              </label>
              {!isIncomeView && (
                <label>
                  <span>Type</span>
                  <select value={editing.type} onChange={e => patch(editing, { type: e.target.value as TransactionType })}>
                    {typeOptions.map(ty => <option key={ty} value={ty}>{ty}</option>)}
                  </select>
                </label>
              )}
              <label>
                <span>Account</span>
                <select value={editing.accountId ?? ''} onChange={e => patch(editing, { accountId: e.target.value || undefined })}>
                  <option value="">—</option>
                  {accountOptions.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </label>
              {!isIncomeView && editing.type === 'Transfer' && (
                <label>
                  <span>Transfer to</span>
                  <select value={editing.transferAccountId ?? ''} onChange={e => patch(editing, { transferAccountId: e.target.value || undefined })}>
                    <option value="">—</option>
                    {accounts.filter(a => a.id !== editing.accountId).map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                </label>
              )}
              <label>
                <span>Category</span>
                <select value={editing.categoryId ?? ''} onChange={e => patch(editing, { categoryId: e.target.value || undefined })}>
                  <option value="">—</option>
                  {relevantCategories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
              {editing.type === 'Expense' && (
                <label className="sheet-check">
                  <input type="checkbox" checked={isOneOff(editing)} onChange={() => patch(editing, toggleOneOff(editing))} />
                  <span>One-off purchase <small>— left out of averages</small></span>
                </label>
              )}
              <div className="sheet-actions-row">
                {editing.type !== 'Transfer' && <button type="button" className="btn ghost small" onClick={() => setSplitId(editing.id)}>{isSplit(editing) ? 'Edit split' : 'Split…'}</button>}
                {editing.merchant.trim() && <button type="button" className="btn ghost small" onClick={() => setRuleFor({ merchant: editing.merchant, categoryId: editing.categoryId })}>Always file like this…</button>}
              </div>
              <label>
                <span>Notes</span>
                <textarea rows={3} value={editing.notes ?? ''} onChange={e => patch(editing, { notes: e.target.value })} />
              </label>
            </div>
          </Sheet>
        )}
      </>
    );
  }

  return (
    <>
      <div className="tx-filters-row">
        {searchBox}
        {dateRangeFilter}
        {categoryFilterSelect}
      </div>
      {selectedIds.size > 0 && (
        <div className="bulk-action-bar">
          <span>{selectedIds.size} selected</span>
          <select value={bulkCategoryId} onChange={e => setBulkCategoryId(e.target.value)}>
            <option value="">Set category…</option>
            {relevantCategories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <button type="button" className="btn teal" disabled={!bulkCategoryId} onClick={applyBulkCategory}>Apply</button>
          <button type="button" className="btn ghost" onClick={() => setSelectedIds(new Set())}>Clear selection</button>
          <button type="button" className="btn danger ghost" onClick={() => setConfirmBulkDelete(true)}>
            <Trash2 size={14} /> Delete
          </button>
        </div>
      )}

      {confirmBulkDelete && (
        <Modal
          eyebrow="Life OS"
          title="Delete selected transactions"
          onClose={() => setConfirmBulkDelete(false)}
          footer={
            <>
              <button type="button" className="btn ghost" onClick={() => setConfirmBulkDelete(false)}>Cancel</button>
              <button type="button" className="btn danger" onClick={deleteSelectedTransactions}>Delete {selectedIds.size}</button>
            </>
          }
        >
          <p>
            Delete {selectedIds.size} transaction{selectedIds.size === 1 ? '' : 's'}? Any that are Transfers will also
            reverse their effect on the linked account's balance. This cannot be undone from here — though it can still be undone with Ctrl+Z (Undo) right after.
          </p>
        </Modal>
      )}
      <div className="grid-table-wrap grid-table-scroll" ref={scrollRef} onScroll={e => setScrollTop(e.currentTarget.scrollTop)}>
        <table className="grid-table">
          <colgroup>
            <col />
            <col />
            <col style={merchantColWidth != null ? { width: merchantColWidth } : undefined} />
            <col />
            <col />
            <col />
            {showToAccount && <col />}
            <col />
            {showNotes && <col />}
            <col />
          </colgroup>
          <thead>
            <tr>
              <th className="grid-th-checkbox">
                <input
                  type="checkbox"
                  checked={sortedTransactions.length > 0 && selectedIds.size === sortedTransactions.length}
                  onChange={toggleSelectAll}
                  aria-label="Select all"
                />
              </th>
              <SortableTh label="Date" sortKey="date" state={sort} onSort={k => setSort(s => toggleSort(s, k, 'desc'))} />
              <th className="grid-th-resizable">
                <SortableThLabel label="Merchant / Payee" sortKey="merchant" state={sort} onSort={k => setSort(s => toggleSort(s, k))} />
                <span
                  className="grid-col-resizer"
                  onMouseDown={startMerchantResize}
                  onDoubleClick={() => setMerchantColWidth(null)}
                  title="Drag to resize — double-click to reset"
                />
              </th>
              <th className="tx-amount-th">
                <SortableThLabel label="Amount" sortKey="amount" state={sort} onSort={k => setSort(s => toggleSort(s, k, 'desc'))} />
                <button
                  type="button"
                  className="tx-amount-sum-btn"
                  onClick={() => setShowAmountSum(v => !v)}
                  aria-label={showAmountSum ? 'Hide sum' : 'Show sum of the current list'}
                  title={showAmountSum ? 'Hide sum' : `Show sum of ${sortedTransactions.length} ${noun === 'income' || sortedTransactions.length === 1 ? noun : `${noun}s`} in the current list`}
                >
                  =
                </button>
                {showAmountSum && <span className="tx-amount-sum">{formatCurrency(amountSum)}</span>}
              </th>
              <th>
                {isIncomeView ? 'Type' : (
                  <SortableThLabel label="Type" sortKey="type" state={sort} onSort={k => setSort(s => toggleSort(s, k))} />
                )}
                {!isIncomeView && (
                  <button type="button" className="col-edit-btn" onClick={() => setManager('type')} aria-label="Manage types" title="Add or remove transaction types">
                    <Pencil size={11} />
                  </button>
                )}
              </th>
              <th>
                <SortableThLabel label="Account" sortKey="account" state={sort} onSort={k => setSort(s => toggleSort(s, k))} />
                <button type="button" className="col-edit-btn" onClick={() => setManager('account')} aria-label="Manage accounts" title="Add or remove accounts">
                  <Pencil size={11} />
                </button>
              </th>
              {showToAccount && <th title="Destination account for Transfer-type transactions">To Account</th>}
              <th>
                <SortableThLabel label="Category" sortKey="category" state={sort} onSort={k => setSort(s => toggleSort(s, k))} />
                <button type="button" className="col-edit-btn" onClick={() => setManager('category')} aria-label="Manage categories" title="Add or remove categories">
                  <Pencil size={11} />
                </button>
              </th>
              {showNotes && <th>Notes</th>}
              <th>
                {!showNotes && (
                  <button type="button" className="col-edit-btn tx-notes-toggle" onClick={() => setNotesColumnOpen(true)} title="Show the Notes column" aria-label="Show the Notes column">
                    <Plus size={11} /> Notes
                  </button>
                )}
              </th>
            </tr>
          </thead>
          <tbody>
            {topSpacerHeight > 0 && (
              <tr aria-hidden style={{ height: topSpacerHeight }}>
                <td colSpan={columnCount} style={{ padding: 0, border: 'none' }} />
              </tr>
            )}
            {visibleTransactions.map(t => (
              <tr key={t.id} className={selectedIds.has(t.id) ? 'grid-row-selected' : ''}>
                <td className="grid-th-checkbox">
                  <input
                    type="checkbox"
                    checked={selectedIds.has(t.id)}
                    onMouseDown={e => { shiftHeldRef.current = e.shiftKey; }}
                    onChange={() => toggleSelected(t.id, shiftHeldRef.current)}
                    aria-label={`Select ${t.merchant || noun}`}
                    title="Click to select — Shift-click to select a range"
                  />
                </td>
                <td><DatePicker value={t.date} onChange={v => patch(t, { date: v })} /></td>
                <td>
                  <div className="grid-cell-with-action">
                    <input type="text" className="grid-cell-input" value={t.merchant} placeholder="e.g. Walmart, Paycheck…" title={t.merchant} onChange={e => patch(t, { merchant: e.target.value })} />
                    {t.merchant && (
                      <button
                        type="button"
                        className="icon-btn"
                        title="Select every transaction with this exact merchant"
                        aria-label={`Select all transactions from ${t.merchant}`}
                        onClick={() => selectAllWithMerchant(t.merchant)}
                      >
                        <ListChecks size={13} />
                      </button>
                    )}
                    {rowFlags(t).map(f => <span key={f} className="tx-flag">{f}</span>)}
                  </div>
                </td>
                <td className="grid-td-compact">
                  <div className={`tx-amount-cell tx-kind-${String(t.type).toLowerCase()}`} title={t.type === 'Income' ? 'Money in' : t.type === 'Transfer' ? 'Moved between your accounts' : 'Money out'}>
                    <span className="tx-currency">{t.type === 'Income' ? '+$' : t.type === 'Transfer' ? '⇄$' : '−$'}</span>
                    <NumberCell value={t.amount} onChange={n => patch(t, { amount: n })} min={0} decimals={2} className="tx-amount-input" />
                  </div>
                </td>
                <td>
                  {isIncomeView ? (
                    <span className="grid-static-cell">Income</span>
                  ) : (
                    <select className="grid-cell-select" value={t.type} onChange={e => patch(t, { type: e.target.value as TransactionType })}>
                      {typeOptions.map(ty => <option key={ty} value={ty}>{ty}</option>)}
                    </select>
                  )}
                </td>
                <td>
                  <select className="grid-cell-select" value={t.accountId ?? ''} onChange={e => patch(t, { accountId: e.target.value || undefined })}>
                    <option value="">—</option>
                    {accountOptions.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                </td>
                {showToAccount && (
                  <td>
                    {t.type === 'Transfer' ? (
                      <select
                        className="grid-cell-select"
                        value={t.transferAccountId ?? ''}
                        onChange={e => patch(t, { transferAccountId: e.target.value || undefined })}
                      >
                        <option value="">—</option>
                        {accounts.filter(a => a.id !== t.accountId).map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                      </select>
                    ) : <span className="grid-static-cell">—</span>}
                  </td>
                )}
                <td>
                  <select className="grid-cell-select" value={t.categoryId ?? ''} onChange={e => patch(t, { categoryId: e.target.value || undefined })}>
                    <option value="">—</option>
                    {relevantCategories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </td>
                {showNotes && <td><NotesCell value={t.notes ?? ''} onChange={v => patch(t, { notes: v })} /></td>}
                <td>
                  <div className="tx-row-actions">
                    <TxActionsMenu
                      t={t}
                      onOneOff={() => patch(t, toggleOneOff(t))}
                      onSplit={() => setSplitId(t.id)}
                      onRule={() => setRuleFor({ merchant: t.merchant, categoryId: t.categoryId })}
                    />
                    <button type="button" className="icon-btn danger" onClick={() => deleteTransaction(t)} aria-label={`Delete ${t.merchant || noun}`}><Trash2 size={14} /></button>
                  </div>
                </td>
              </tr>
            ))}
            {bottomSpacerHeight > 0 && (
              <tr aria-hidden style={{ height: bottomSpacerHeight }}>
                <td colSpan={columnCount} style={{ padding: 0, border: 'none' }} />
              </tr>
            )}
          </tbody>
        </table>
        {!sortedTransactions.length && (
          <p className="muted grid-table-empty">
            {search ? 'No matches for your search.' : `No ${noun === 'income' ? 'income logged' : 'transactions'} yet — add your first one below.`}
          </p>
        )}
      </div>
      <div className="grid-add-row-group">
        <button type="button" className="btn teal grid-add-row" onClick={addTransaction}><Plus size={16} /> Add {noun}</button>
        {accounts.length > 0 && (
          <button type="button" className="btn ghost grid-add-row" onClick={() => setShowImport(true)}>
            <Upload size={16} /> Import CSV
          </button>
        )}
        <button type="button" className="btn ghost grid-add-row" onClick={() => setShowRules(true)}>
          <Wand2 size={16} /> Category rules{categoryRules?.length ? ` (${categoryRules.length})` : ''}
        </button>
      </div>
      {insightDialogs}

      {showImport && (
        <ImportTransactionsModal
          accounts={accountOptions}
          categories={categories}
          existingTransactions={data.transactions}
          merchantCategoryMap={merchantCategoryMap}
          bills={data.bills}
          onImport={importTransactions}
          onClose={() => setShowImport(false)}
        />
      )}

      {manager === 'account' && (
        <ListManagerModal
          title="Manage Accounts"
          subtitle="Add a new account, or remove one you no longer use."
          items={accounts.map(a => ({ id: a.id, label: a.name, meta: a.type }))}
          onAdd={addAccount}
          onDelete={id => void remove('financeAccounts', id)}
          onReorder={reorderAccounts}
          onClose={() => setManager(null)}
          addPlaceholder="e.g. Chase Checking"
        />
      )}

      {manager === 'category' && (
        <ListManagerModal
          title={`Manage ${isIncomeView ? 'Income' : 'Expense'} Categories`}
          subtitle="Add a new category, or remove one you no longer use."
          items={relevantCategories.map(c => ({ id: c.id, label: c.name }))}
          onAdd={addCategory}
          onDelete={id => void remove('financeCategories', id)}
          onReorder={reorderCategories}
          onClose={() => setManager(null)}
          addPlaceholder="e.g. Pet Care"
        />
      )}

      {manager === 'type' && (
        <ListManagerModal
          title="Manage Transaction Types"
          subtitle="Income, Expense, and Transfer are built into how budgets and cash flow are calculated, so they can't be removed. Add your own on top of those."
          items={allTypes.map(ty => ({ id: ty, label: ty, locked: (CORE_TRANSACTION_TYPES as readonly string[]).includes(ty) }))}
          onAdd={addType}
          onDelete={deleteType}
          onReorder={reorderTypes}
          onClose={() => setManager(null)}
          addPlaceholder="e.g. Reimbursement"
        />
      )}
    </>
  );
}
