import type { AppData } from './types';
import { isBillPaused } from './lib/cashFlowForecast';
import { formatCurrency } from './components/UI';
import { computeDailyBrief } from './lib/dailyBrief';
import { budgetAlerts } from './lib/financeInsights';

const CHECK_INTERVAL_MS = 30_000;
const shown = new Set<string>();

function localIso(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function isNotificationSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

function notify(title: string, body: string): void {
  if (!isNotificationSupported() || Notification.permission !== 'granted') return;
  new Notification(title, { body });
}

interface DueReminder {
  id: string;
  title: string;
  body: string;
}

function dueReminders(data: AppData, now: Date): DueReminder[] {
  const nowIso = now.toISOString();
  const items: DueReminder[] = [];
  for (const task of data.tasks) {
    if (task.reminderAt && task.status !== 'Completed' && task.reminderAt <= nowIso) {
      items.push({ id: `task-${task.id}`, title: 'Task reminder', body: task.title });
    }
  }
  for (const event of data.events) {
    if (event.reminderAt && event.reminderAt <= nowIso) {
      items.push({ id: `event-${event.id}`, title: 'Event reminder', body: event.title });
    }
  }
  for (const bill of data.bills) {
    if (isBillPaused(bill, nowIso.slice(0, 10))) continue;
    if (bill.reminderAt && bill.reminderAt <= nowIso) {
      items.push({ id: `bill-${bill.id}`, title: 'Bill reminder', body: `${bill.name} is due ${bill.nextDue}` });
    }

    if ((bill.kind ?? 'Bill') === 'Subscription') {
      // Trial-ending alert — fires once, exactly 3 days out.
      if (bill.isFreeTrial && bill.trialEndDate) {
        const daysLeft = Math.round((new Date(`${bill.trialEndDate}T09:00:00`).getTime() - now.getTime()) / 86_400_000);
        if (daysLeft === 3) {
          items.push({
            id: `trial-${bill.id}-${bill.trialEndDate}`,
            title: 'Trial ending soon',
            body: `${bill.name} trial ends in 3 days — you'll be charged ${formatCurrency(bill.amount)}`
          });
        }
      }
    } else {
      // Variable-bill deviation alert — fires once per changed amount, not once per day.
      if (bill.isVariable && bill.amountHistory?.length) {
        const avg = bill.amountHistory.reduce((s, h) => s + h.amount, 0) / bill.amountHistory.length;
        const deviationPct = avg > 0 ? ((bill.amount - avg) / avg) * 100 : 0;
        const threshold = bill.varianceThresholdPct ?? 20;
        if (Math.abs(deviationPct) >= threshold) {
          items.push({
            id: `variance-${bill.id}-${bill.amount}`,
            title: 'Bill amount changed',
            body: `${bill.name} is ${Math.round(Math.abs(deviationPct))}% ${deviationPct > 0 ? 'higher' : 'lower'} than usual (${formatCurrency(bill.amount)} vs. ~${formatCurrency(avg)})`
          });
        }
      }
    }
  }

  // Daily brief — fires once per day, the first time the app notices the current local time has
  // passed the chosen dailyBriefTime (checked every 30s, so within that margin of the exact
  // minute). The date-stamped id is what makes it "once per day": once today's id has fired, it
  // won't fire again until the id itself changes tomorrow.
  const briefTime = data.settings.dailyBriefTime;
  if (briefTime) {
    const today = localIso(now);
    const [hours, minutes] = briefTime.split(':').map(Number);
    const scheduled = new Date(now);
    scheduled.setHours(hours, minutes, 0, 0);
    if (now >= scheduled) {
      items.push({
        id: `daily-brief-${today}`,
        title: 'Your daily brief',
        body: computeDailyBrief(data, today).join(' ')
      });
    }
  }

  // Day-note nudge — once a day, after the chosen time, only if today has no day note yet.
  const noteTime = data.settings.dayNoteReminderTime;
  if (noteTime) {
    const today = localIso(now);
    const [hours, minutes] = noteTime.split(':').map(Number);
    const scheduled = new Date(now);
    scheduled.setHours(hours, minutes, 0, 0);
    if (now >= scheduled && !(data.dayNotes ?? []).some(d => d.date === today && d.text.trim())) {
      items.push({ id: `day-note-${today}`, title: 'Write today’s note', body: 'You haven’t written a note for today yet — a line or two is plenty.' });
    }
  }

  // Budgets at 80% / over 100% this month.
  const month = localIso(now).slice(0, 7);
  for (const a of budgetAlerts(data.budgets, data.financeCategories, data.transactions, month)) {
    items.push({
      id: `budget-${month}-${a.categoryId}-${a.level}`,
      title: a.level === 'over' ? 'Over budget' : 'Close to a budget limit',
      body: `${a.name}: ${formatCurrency(a.spent)} of ${formatCurrency(a.limit)} (${Math.round(a.pct * 100)}%)`
    });
  }

  return items;
}

// Budget alerts are remembered across reloads (the others re-check their own dates).
const BUDGET_SHOWN_KEY = 'finance-budget-notified';
function budgetShown(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(BUDGET_SHOWN_KEY) ?? '[]') as string[]); } catch { return new Set(); }
}
function rememberBudgetShown(id: string): void {
  try {
    const month = id.split('-').slice(1, 3).join('-');
    const kept = [...budgetShown()].filter(x => x.includes(month));
    localStorage.setItem(BUDGET_SHOWN_KEY, JSON.stringify([...kept, id]));
  } catch { /* fine */ }
}

export function startBrowserReminderLoop(getData: () => AppData): () => void {
  if (typeof window === 'undefined') return () => {};
  const tick = () => {
    const data = getData();
    if (!data.settings?.notificationsEnabled) return;
    for (const reminder of dueReminders(data, new Date())) {
      if (shown.has(reminder.id)) continue;
      shown.add(reminder.id);
      if (reminder.id.startsWith('budget-')) {
        if (budgetShown().has(reminder.id)) continue;
        rememberBudgetShown(reminder.id);
      }
      notify(reminder.title, reminder.body);
    }
  };
  const timer = window.setInterval(tick, CHECK_INTERVAL_MS);
  tick();
  return () => window.clearInterval(timer);
}

export async function syncScheduledNotifications(data: AppData): Promise<void> {
  if (!isNotificationSupported() || !data.settings.notificationsEnabled) return;
  if (Notification.permission === 'default') {
    await Notification.requestPermission();
  }
}
