import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import { Moon, Sun, Undo2, X } from 'lucide-react';
import { useStore, newRecord } from '../store';
import { Card } from './UI';
import { TimeWheelPicker } from './TimeWheelPicker';
import { computeSleepDuration, computeSleepMinutes, formatHours, isOpenSleep, lastNightOf, nightsOf, usualSleepTimes } from '../lib/sleep';
import type { SleepEntry } from '../types';

const pad = (n: number) => String(n).padStart(2, '0');
const isoOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
function shiftIso(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + days);
  return isoOf(d);
}
/** Now, to the nearest 5 minutes, as "HH:mm". */
function nowTime(): string {
  const d = new Date();
  const m = Math.round((d.getHours() * 60 + d.getMinutes()) / 5) * 5 % 1440;
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
}
function to12h(time: string): string {
  const [h, m] = time.split(':').map(Number);
  return `${h % 12 || 12}:${pad(m)} ${h >= 12 ? 'PM' : 'AM'}`;
}
const afterNoon = (time: string) => Number(time.slice(0, 2)) >= 12;
const weekdayOf = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long' });

// A night is dated by the morning you wake up (see SleepEntry.date). A bedtime from noon on
// belongs to the next day's date, one after midnight to the same day's.
const bedDayOf = (e: Pick<SleepEntry, 'date' | 'bedTime'>) => (e.bedTime && afterNoon(e.bedTime) ? shiftIso(e.date, -1) : e.date);
const wakeDateFor = (bedDay: string, bed: string, wake: string) => (wake <= bed ? shiftIso(bedDay, 1) : bedDay);

type Saved = { text: string; undo: () => void; rateId?: string; at: number };
// A confirmation (and its Undo) stays for half an hour — not into the next morning.
const SAVED_FOR_MS = 30 * 60_000;

/**
 * The phone Dashboard's sleep shortcut: "Going to bed" at night saves the bedtime, and "I'm up"
 * the next morning fills in the wake time. In the morning with nothing logged, it logs the whole
 * night at once. Between noon and 6 pm, with nothing waiting, it folds down to one line.
 */
export function QuickSleepCard({ style }: { style?: CSSProperties }) {
  const { data, upsert, remove } = useStore();
  const entries = data.sleepEntries;

  // A phone app usually resumes rather than reloads: re-read the clock when it comes back to the
  // screen (and every minute while it's open), so "now" and the greeting are never hours old.
  const [, setTick] = useState(0);
  useEffect(() => {
    const bump = () => { if (document.visibilityState === 'visible') setTick(t => t + 1); };
    document.addEventListener('visibilitychange', bump);
    window.addEventListener('focus', bump);
    const timer = window.setInterval(bump, 60_000);
    return () => { document.removeEventListener('visibilitychange', bump); window.removeEventListener('focus', bump); window.clearInterval(timer); };
  }, []);

  const today = isoOf(new Date());
  const yesterday = shiftIso(today, -1);
  const hour = new Date().getHours();
  const morning = hour >= 4 && hour < 12;
  // Morning (once last night is in) through 6 pm: nothing to log, so the card folds to one line.
  const daytime = hour >= 4 && hour < 18;
  const usual = usualSleepTimes(nightsOf(entries));

  // The newest bedtime still waiting for its wake-up — however old, so a forgotten one gets asked
  // about instead of quietly staying a 0-hour night.
  const open = entries.filter(isOpenSleep).sort((a, b) => bedDayOf(b).localeCompare(bedDayOf(a)) || (b.bedTime ?? '').localeCompare(a.bedTime ?? ''))[0];
  const openBedDay = open ? bedDayOf(open) : '';
  // Forgotten: from before yesterday, or over 12 hours ago — then 'now' is no guess for the wake-up.
  const hoursSinceBed = open?.bedTime ? (Date.now() - new Date(`${openBedDay}T${open.bedTime}:00`).getTime()) / 3_600_000 : 0;
  const stale = Boolean(open) && (openBedDay < yesterday || hoursSinceBed > 12);
  const loggedToday = entries.some(e => !isOpenSleep(e) && !e.nap && e.date === today);
  const mode: 'wake' | 'night' | 'bed' = open ? 'wake' : morning && !loggedToday ? 'night' : 'bed';

  // A time you've picked sticks; untouched ones follow the clock (or your usual time).
  const [bedEdit, setBedEdit] = useState<string | null>(null);
  const [wakeEdit, setWakeEdit] = useState<string | null>(null);
  const [savedState, setSaved] = useState<Saved | null>(null);
  const saved = savedState && Date.now() - savedState.at < SAVED_FOR_MS ? savedState : null;
  const [expanded, setExpanded] = useState(false);
  const bed = bedEdit ?? (mode === 'night' ? usual?.bedTime ?? '23:00' : nowTime());
  const wake = wakeEdit ?? (stale ? usual?.wakeTime ?? '07:00' : nowTime());
  const resetDrafts = () => { setBedEdit(null); setWakeEdit(null); };

  const minutes = computeSleepMinutes(mode === 'wake' ? open?.bedTime : bed, wake);
  const length = minutes == null ? undefined : minutes / 60;
  const sensible = length != null && length > 0 && length <= 16;

  const goingToBed = () => {
    // Expected wake-up date: tomorrow for an evening bedtime, today for one after midnight.
    const record = newRecord<SleepEntry>({ date: afterNoon(bed) ? shiftIso(today, 1) : today, bedTime: bed, durationHours: 0 });
    void upsert('sleepEntries', record);
    setSaved({ text: `Bedtime ${to12h(bed)} saved — tap “I’m up” when you wake.`, undo: () => void remove('sleepEntries', record.id), at: Date.now() });
    resetDrafts();
  };
  const imUp = () => {
    if (!open?.bedTime) return;
    const before = open;
    // Re-dated from the real times: an evening crash (6 pm → 10 pm) wakes the same day.
    const next = { ...open, date: wakeDateFor(openBedDay, open.bedTime, wake), wakeTime: wake, durationHours: computeSleepDuration(open.bedTime, wake) ?? 0 };
    void upsert('sleepEntries', next);
    setSaved({ text: `Logged ${formatHours((minutes ?? 0) / 60)} of sleep.`, undo: () => void upsert('sleepEntries', before), rateId: next.id, at: Date.now() });
    resetDrafts();
  };
  const logNight = () => {
    const record = newRecord<SleepEntry>({ date: today, bedTime: bed, wakeTime: wake, durationHours: computeSleepDuration(bed, wake) ?? 0 });
    void upsert('sleepEntries', record);
    setSaved({ text: `Logged ${formatHours((minutes ?? 0) / 60)} of sleep.`, undo: () => void remove('sleepEntries', record.id), rateId: record.id, at: Date.now() });
    resetDrafts();
  };
  const rate = (q: number) => {
    const e = entries.find(x => x.id === saved?.rateId);
    if (e) void upsert('sleepEntries', { ...e, quality: q });
    setSaved(s => (s ? { ...s, text: `${s.text} Rated ${q}/10.`, rateId: undefined } : s));
  };

  const usualChip = (time: string | undefined, current: string, set: (v: string) => void) =>
    time && time !== current ? <button type="button" className="quick-sleep-usual" onClick={() => set(time)}>Usual {to12h(time)}</button> : null;

  const savedLine = saved && (
    <div className="quick-sleep-saved">
      <span>{saved.text}</span>
      <button type="button" className="text-btn" onClick={() => { saved.undo(); setSaved(null); }}><Undo2 size={12} /> Undo</button>
      {saved.rateId && (
        <div className="quick-sleep-rate" role="group" aria-label="How well did you sleep, 1 to 10">
          <span>How did you sleep?</span>
          <div>{Array.from({ length: 10 }, (_, i) => i + 1).map(q => <button type="button" key={q} onClick={() => rate(q)}>{q}</button>)}</div>
        </div>
      )}
    </div>
  );

  // Daytime with nothing waiting: one line, opened on demand (plus any confirmation to rate or undo).
  if (mode === 'bed' && daytime && !expanded) {
    const last = lastNightOf(entries);
    return (
      <Card className="quick-sleep compact" style={style}>
        <div className="quick-sleep-compact-row">
          <Moon size={16} />
          <span>{last ? <>Last night: <b>{formatHours(last.hours)}</b>{last.quality != null && <> · {last.quality}/10</>}</> : 'No sleep logged yet'}</span>
          <button type="button" className="text-btn" onClick={() => { setSaved(null); setExpanded(true); }}>Log bedtime</button>
        </div>
        {savedLine}
      </Card>
    );
  }

  return (
    <Card className="quick-sleep" style={style}>
      <div className="card-title">
        <div>
          {mode === 'wake' ? <Sun size={19} /> : <Moon size={19} />}
          <h2>{mode === 'wake' ? (stale ? 'When did you wake up?' : morning ? 'Good morning' : 'Sleep well') : mode === 'night' ? 'Log last night' : 'Going to bed?'}</h2>
        </div>
        {expanded && mode === 'bed' && !saved && <button type="button" className="icon-btn" onClick={() => setExpanded(false)} aria-label="Fold up"><X size={14} /></button>}
      </div>
      {mode === 'wake' && open?.bedTime ? (
        <>
          <p className="quick-sleep-line">
            {stale ? <>You went to bed at <b>{to12h(open.bedTime)}</b> on {weekdayOf(openBedDay)} and the wake-up was never logged.</> : <>In bed since <b>{to12h(open.bedTime)}</b></>}
            {sensible && <> · <b>{formatHours(length!)}</b> of sleep</>}
          </p>
          <div className="quick-sleep-row">
            <label>
              <span>Woke up {usualChip(usual?.wakeTime, wake, setWakeEdit)}</span>
              <TimeWheelPicker value={wake} onChange={v => v && setWakeEdit(v)} placeholder="Wake time" />
            </label>
            <button type="button" className="btn primary" onClick={imUp} disabled={!sensible}><Sun size={15} /> {stale ? 'Save' : 'I’m up'}</button>
          </div>
          <button type="button" className="text-btn quick-sleep-cancel" onClick={() => { const before = open; void remove('sleepEntries', open.id); setSaved({ text: 'Bedtime cleared.', undo: () => void upsert('sleepEntries', before), at: Date.now() }); }}>
            <X size={12} /> {stale ? 'Forget this bedtime' : 'Didn’t sleep yet — clear the bedtime'}
          </button>
        </>
      ) : mode === 'night' ? (
        <div className="quick-sleep-row two">
          <label><span>Went to bed {usualChip(usual?.bedTime, bed, setBedEdit)}</span><TimeWheelPicker value={bed} onChange={v => v && setBedEdit(v)} placeholder="Bed time" /></label>
          <label><span>Woke up {usualChip(usual?.wakeTime, wake, setWakeEdit)}</span><TimeWheelPicker value={wake} onChange={v => v && setWakeEdit(v)} placeholder="Wake time" /></label>
          <button type="button" className="btn primary" onClick={logNight} disabled={!sensible}>Save{sensible ? ` ${formatHours(length!)}` : ''}</button>
        </div>
      ) : (
        <div className="quick-sleep-row">
          <label><span>Bedtime {usualChip(usual?.bedTime, bed, setBedEdit)}</span><TimeWheelPicker value={bed} onChange={v => v && setBedEdit(v)} placeholder="Bed time" /></label>
          <button type="button" className="btn primary" onClick={goingToBed}><Moon size={15} /> Going to bed</button>
        </div>
      )}
      {savedLine}
    </Card>
  );
}
