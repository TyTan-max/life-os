export interface BaseRecord {
  id: string;
  createdAt: string;
  updatedAt?: string;
}

export type Priority = 'Low' | 'Medium' | 'High' | 'Urgent';
export type Frequency = 'Daily' | 'Weekly' | 'Monthly' | 'Yearly';
export type TaskStatus = 'Not Started' | 'In Progress' | 'Completed';

export interface Task extends BaseRecord {
  title: string;
  status: TaskStatus;
  priority: Priority;
  dueDate: string;
  category?: string;
  project?: string;
  notes?: string;
  reminderAt?: string;
  recurring?: boolean;
  frequency?: Frequency;
  completedAt?: string;
  // Which Second Brain workspace this was created from — only used to filter Second Brain's own
  // Tasks tab/Overview widgets by the active workspace. Dashboard and Calendar deliberately never
  // filter by this; they keep showing every task from every workspace, unchanged.
  workspaceId?: string;
}

export type HabitFrequency = 'Daily' | 'Weekdays' | 'Weekly' | 'Custom';

export interface Habit extends BaseRecord {
  name: string;
  description?: string;
  frequency: HabitFrequency;
  scheduledDays?: number[];
  checkins: string[];
  active?: boolean;
  reminderAt?: string;
  category?: string;
  order?: number;
  targetPerWeek?: number;
  excusedDates?: string[];
  // Which routine set(s) this habit belongs to — only shows up when one of these routines is
  // the selected view. There's no untagged fallback: once routines exist, an untagged habit
  // won't appear in any routine view.
  routineIds?: string[];
}

// A named routine (e.g. "Routine A", "Routine B") that habits can be tagged with — selecting one
// in the Weekly History view swaps in just that routine's habits instead of the whole list.
export interface HabitRoutine extends BaseRecord {
  name: string;
  order?: number;
}

// Labels a calendar date with whichever routine you were checking off habits under — set
// automatically the moment you toggle a habit while a specific routine is selected, so the
// Habit History Calendar shows which routine each day actually belonged to.
export interface RoutineDateAssignment extends BaseRecord {
  date: string;
  routineId: string;
}

export type GoalHorizon = 'Annual' | 'Quarterly' | 'Monthly' | 'Weekly';
export type GoalStatus = 'Not Started' | 'In Progress' | 'On Track' | 'At Risk' | 'Completed';
export type GoalProgressMode = 'percent' | 'range';

export interface Goal extends BaseRecord {
  title: string;
  horizon: GoalHorizon;
  progress: number;
  category?: string;
  targetDate?: string;
  notes?: string;
  parentId?: string;
  status?: GoalStatus;
  progressLabel?: string;
  progressMode?: GoalProgressMode;
  rangeStart?: number;
  rangeTarget?: number;
  rangeValue?: number;
  rangeUnit?: string;
  // Same convention as Task.workspaceId — filters Second Brain's own Goals tab/Overview widgets
  // by the active workspace; Dashboard and Calendar ignore it and keep showing every goal.
  workspaceId?: string;
}

export interface CalendarEvent extends BaseRecord {
  title: string;
  date: string;
  startTime?: string;
  endTime?: string;
  location?: string;
  reminderAt?: string;
  notes?: string;
}

export interface Budget extends BaseRecord {
  categoryId: string;
  month: string;
  limit: number;
  rolloverEnabled?: boolean;
  // When true, "Apply 50/30/20" skips this category entirely instead of recalculating and
  // overwriting its limit.
  locked?: boolean;
}

export type FinanceAccountType = string;
export const CORE_ACCOUNT_TYPES = [
  'Checking', 'Savings', 'Cash', 'Credit Card', 'Personal Loan',
  'Student Loan', 'Auto Loan', 'Mortgage', 'Investment', 'Retirement', 'Other'
] as const;
export const CORE_DEBT_TYPES = ['Credit Card', 'Personal Loan', 'Student Loan', 'Auto Loan', 'Mortgage'] as const;

export type FinanceAccountStatus = 'Active' | 'Closed' | 'Frozen';

export interface FinanceAccount extends BaseRecord {
  name: string;
  type: FinanceAccountType;
  institution?: string;
  balance: number;
  availableBalance?: number;
  interestRate?: number;
  status: FinanceAccountStatus;
  lastSyncedAt?: string;
  notes?: string;
  costBasis?: number;
  assetClass?: InvestmentAssetClass;
  minimumPayment?: number;
  // Credit cards: the last statement's balance and its due date, typed in from the statement.
  // `balance` stays the current balance (everything owed right now).
  statementBalance?: number;
  paymentDueDate?: string;
  /** The due date moved on to a new month and that statement's amount hasn't been entered yet. */
  statementPending?: boolean;
  /** The statement before the current one, kept when the due date rolls forward. */
  lastStatement?: { balance: number; due: string };
  // The date `balance` was read from the bank. Transactions after it move the balance shown
  // (see lib/accountActivity); unset = the balance is shown exactly as typed.
  balanceAsOf?: string;
  // Display-only, filled in on read by lib/accountActivity and never saved.
  baseBalance?: number;
  effectiveBalance?: number;
  activityCount?: number;
  order?: number;
  // 'tradingJournal': balance is always the Trading Journal's (total deposited + P/L), read-only.
  // ('manual' / unset: the balance you type in.)
  linkedTo?: 'tradingJournal' | 'manual';
}

export type InvestmentAssetClass = 'Stocks' | 'ETFs' | 'Bonds' | 'Cash' | 'Real Estate' | 'Cryptocurrency' | 'Other';

export type FinanceCategoryKind = 'income' | 'expense';
export type BudgetGroup = 'Needs' | 'Wants';

export interface FinanceCategory extends BaseRecord {
  name: string;
  kind: FinanceCategoryKind;
  parentId?: string;
  color: string;
  icon?: string;
  order?: number;
  budgetGroup?: BudgetGroup;
}

export type TransactionType = string;
export const CORE_TRANSACTION_TYPES = ['Income', 'Expense', 'Transfer'] as const;

export interface Transaction extends BaseRecord {
  date: string;
  merchant: string;
  amount: number;
  accountId?: string;
  type: TransactionType;
  categoryId?: string;
  tags?: string[];
  notes?: string;
  recurring?: boolean;
  transfer?: boolean;
  transferAccountId?: string;
  // Set on rows entered in the app: their transfer moved the account balances, so editing or
  // deleting one moves them back. Imported rows never set it — the bank balance you typed in
  // already includes them, so touching them must leave balances alone.
  balanceApplied?: boolean;
  /** Part of a split: the id of the transaction it was split from (that one keeps the first part). */
  splitOf?: string;
  /** On the first part of a split: the amount before splitting, so a re-import still sees it as a duplicate. */
  originalAmount?: number;
}

/** "Anything whose description contains X goes in category Y" — applied on import and when typed. */
export interface CategoryRule {
  id: string;
  contains: string;
  categoryId: string;
}

export type BillFrequency = 'Weekly' | 'Biweekly' | 'Monthly' | 'Quarterly' | 'Semiannual' | 'Yearly' | 'Once';

// Bills and subscriptions share one collection ("recurring costs"), distinguished by `kind`.
// Undefined `kind` is treated as 'Bill' for backward compatibility with pre-existing records.
export type RecurringKind = 'Bill' | 'Subscription';

export interface AmountHistoryEntry {
  date: string;
  amount: number;
}

export interface Bill extends BaseRecord {
  name: string;
  amount: number;
  nextDue: string;
  // When it actually started (as opposed to `createdAt`, which is just when this record was
  // added to the app — the two can differ for something you've had for a while before tracking it).
  startDate?: string;
  frequency?: BillFrequency;
  accountId?: string;
  categoryId?: string;
  reminderDaysBefore?: number;
  reminderAt?: string;
  autopay?: boolean;
  notes?: string;
  kind?: RecurringKind;
  // Bill-specific metadata
  isVariable?: boolean;
  varianceThresholdPct?: number;
  amountHistory?: AmountHistoryEntry[];
  // Subscription-specific metadata
  isFreeTrial?: boolean;
  trialEndDate?: string;
  usageRating?: number;
  priceHistory?: AmountHistoryEntry[];
  order?: number;
  // Paused: not counted anywhere (left over, calendar, reminders, totals) until resumed —
  // or automatically from `pausedUntil` (YYYY-MM-DD) on, if set. History is kept.
  paused?: boolean;
  pausedUntil?: string;
  // Due dates confirmed paid by hand ("It was paid") — silences "No payment found" for them.
  paidOverrides?: string[];
}

export type FinanceGoalCategory = string;
export const CORE_SAVINGS_CATEGORIES = [
  'Emergency Fund', 'House Down Payment', 'Vehicle', 'Vacation', 'Debt Payoff',
  'Investment Target', 'Retirement', 'Major Purchase', 'Custom'
] as const;

export interface FinanceGoal extends BaseRecord {
  name: string;
  category: FinanceGoalCategory;
  targetAmount: number;
  currentAmount: number;
  targetDate?: string;
  linkedAccountId?: string;
  notes?: string;
  order?: number;
}

// PARA method (Projects, Areas, Resources, Archives). Untyped notes (paraType
// undefined) are treated as "Inbox" — captured but not yet triaged.
export type ParaType = 'Project' | 'Area' | 'Resource';
export type ParaProjectStatus = 'Not Started' | 'In Progress' | 'Blocked' | 'Completed';
export type ResourceKind = 'Article' | 'Snippet' | 'Reference' | 'Idea' | 'Book Note' | 'Repo' | 'Vault';
export type ReviewCadence = 'Weekly' | 'Monthly' | 'Quarterly';
export type BookNoteStatus = 'Reading' | 'Completed' | 'Wishlist';

// One row of a book's reading log — a chapter/section paired with the page it's on, what was
// learned there, and how the reader plans to apply it. Free-text chapter/page (not numbers) since
// a book's own sections are just as often named ("Introduction", "Part II") as numbered.
export interface BookNoteRow {
  id: string;
  chapter: string;
  page?: string;
  takeaway: string;
  application: string;
}

// A favorite line worth remembering verbatim — kept separate from the chapter-by-chapter log
// since a quote is quoted, not summarized, and usually wants its own page reference.
export interface BookQuoteRow {
  id: string;
  quote: string;
  page?: string;
}

// A one-off task or habit the book prompted — `taskId` is set once "Add to Tasks" has actually
// created the linked Task record, so the button can't double-create it on a second click.
export interface BookActionItem {
  id: string;
  text: string;
  done: boolean;
  taskId?: string;
}

// A Project's own Kanban board — small work items scoped to that one Project. Each project can
// define its own column set (see Note.boardColumns) rather than sharing one fixed lifecycle, so
// `status` here holds whichever column's id the subtask currently sits in, not a fixed enum.
export interface ProjectSubtask {
  id: string;
  title: string;
  status: string;
  notes?: string;
  // Same inline "[Photo N]" marker scheme as Note.images/nextPhotoNumber, scoped to just this
  // subtask's own notes field rather than the parent Project's body.
  images?: NoteImage[];
  nextPhotoNumber?: number;
}

// One column on a Project's subtask board. Undefined Note.boardColumns falls back to a default
// four-column set (see DEFAULT_BOARD_COLUMNS in SecondBrain.tsx) matching the original fixed
// status lifecycle, so existing subtasks keep resolving to the same column without migration.
export interface ProjectBoardColumn {
  id: string;
  label: string;
}

export interface NoteImage {
  src: string;
  label?: string;
  // When the photo was actually attached — shown next to the thumbnail so a photo added weeks
  // into a note's life reads as "added later," not "as old as the note."
  addedAt?: string;
  // Referenced from an inline "[Photo N]" marker in the note's plain-text body — a stable,
  // never-reused number (see Note.nextPhotoNumber) so an old marker can never end up pointing
  // at a different photo than the one the user actually placed there.
  ordinal: number;
}

export interface Note extends BaseRecord {
  title: string;
  body: string;
  tags?: string[];
  pinned?: boolean;
  // Which Second Brain workspace this note belongs to — every note is scoped to exactly one
  // workspace, and Second Brain only ever shows/searches/links within the active one. See
  // SecondBrainWorkspace below.
  workspaceId?: string;
  // Manual drag-reorder in the sidebar list — undefined until the user drags a note for the
  // first time, at which point the whole currently-visible list gets renumbered from its current
  // order. Missing values sink to the bottom (see filteredNotes' sort), same convention already
  // used for Debt/Goals/Budget-category ordering elsewhere in the app.
  order?: number;
  // Blocks every delete path for this note (sidebar swipe/icon, editor toolbar, the All-tab
  // table) — for a note that should never disappear by an accidental or hasty click, distinct
  // from archiving (which is about visibility, not protection, and stays fully reversible either
  // way).
  locked?: boolean;
  images?: NoteImage[];
  // Next ordinal to hand out for an inline photo marker — increments forever, never reused, even
  // across deletions, so "[Photo 2]" can never silently start pointing at an unrelated photo.
  nextPhotoNumber?: number;

  paraType?: ParaType;
  // Archived is a status layered on top of paraType, not a separate type — kept
  // reversible by design (see [[Second Brain PARA Blueprint]] "golden rule").
  archived?: boolean;
  archivedAt?: string;

  // Projects
  status?: ParaProjectStatus;
  dueDate?: string;
  areaId?: string;
  nextAction?: string;
  subtasks?: ProjectSubtask[];
  boardColumns?: ProjectBoardColumn[];

  // Areas
  standard?: string;
  reviewCadence?: ReviewCadence;
  lastReviewedAt?: string;

  // Resources
  resourceKind?: ResourceKind;
  sourceUrl?: string;

  // Code Vault (Resources where resourceKind is 'Snippet' or 'Repo')
  language?: string;
  repoUrl?: string;
  docsUrl?: string;

  // Books (Resources where resourceKind is 'Book Note') — the body/RichTextEditor is unused for
  // these; bookLog is the structured reading-notes table shown instead.
  bookAuthor?: string;
  bookStatus?: BookNoteStatus;
  bookCategory?: string;
  bookCoverArt?: string;
  bookLog?: BookNoteRow[];
  bookSummary?: string;
  bookTakeaways?: string[];
  bookQuotes?: BookQuoteRow[];
  bookActionItems?: BookActionItem[];
  // Per-note escape hatch for a book where Author/Status/Category/Summary just aren't useful
  // (e.g. a reference text you already know everything about) — hides the whole "Book details"
  // section rather than leaving it sitting there permanently collapsed and empty.
  bookDetailsHidden?: boolean;
  // Swaps the chapter-notes table's column headers/placeholders to verse-shaped ones (Chapter /
  // Verse, Text / Passage, Observation & Meaning, Application / My Thoughts) — same BookNoteRow
  // fields underneath, just relabeled for a note where "chapter" and "page" don't fit.
  bookVerseHeaders?: boolean;
}

// A single session's per-set weights for one exercise (e.g. a 4-set ramp: [40, 50, 60, 70]),
// plus the rep count achieved on the final set — mirrors a ramping-weight training log where
// each set within one session can carry a different load, not a running history across sessions.
// Kept flat on the routine (keyed by exerciseId+date) rather than nested inside RoutineExercise
// so logged history survives structural edits/versioning of the exercise it belongs to.
// One set's load: a plain number, or two weights for a superset written "40-50".
export type SetWeight = number | string;

export interface ExerciseSetLog {
  exerciseId: string;
  date: string;
  weights: (SetWeight | undefined)[];
  lastReps?: number;
  /** This session's note for the exercise ("felt easy", "go up next time"). */
  notes?: string;
}

export interface RoutineExercise {
  id: string;
  name: string;
  targetSets: number;
  // Free text rather than a number — reps targets are often a range ("10-12") or a
  // duration ("45 sec"), not always a plain rep count.
  targetReps: string;
  // Standing notes for the exercise (form cues, machine settings, "go up next time") — kept on
  // the exercise rather than a dated log so they carry over from session to session.
  notes?: string;
}

export interface RoutineDay {
  id: string;
  name: string;
  warmup?: string;
  exercises: RoutineExercise[];
}

// A snapshot of the day/exercise structure effective from a given date onward. Editing the
// plan (renaming exercises, changing sets/reps, adding/removing exercises or days) while
// viewing a given date branches a new version effective from that date forward — earlier
// dates keep resolving to whichever version was active for them, untouched.
export interface RoutineVersion {
  effectiveFrom: string;
  days: RoutineDay[];
}

export interface WorkoutRoutine extends BaseRecord {
  name: string;
  versions: RoutineVersion[];
  exerciseLogs: ExerciseSetLog[];
  progressionNotes?: string;
  loggedDates?: string[];
}

// A free string, not a fixed union — the picklist shown in the UI starts from this default
// set but is fully user-editable (rename/delete/add) via Settings.workoutTypes, the same
// pattern Finance uses for custom debt types.
export type WorkoutType = string;
export const WORKOUT_TYPES: WorkoutType[] = ['Run', 'Walk', 'Strength', 'Cycling', 'Swim', 'Yoga', 'HIIT', 'Sports', 'Other'];

export interface WorkoutEntry extends BaseRecord {
  date: string;
  type: WorkoutType;
  durationMin: number;
  avgHr?: number;
  maxHr?: number;
  caloriesBurned?: number;
  // Rate of Perceived Exertion, 1-10 — the manual-entry stand-in for a device-measured strain score.
  rpe?: number;
  notes?: string;
}

export type WeightUnit = 'lb' | 'kg';
export type PhotoQuality = 'compact' | 'balanced' | 'high';

export interface WeightEntry extends BaseRecord {
  date: string;
  // Stored in whichever unit Settings.weightUnit was active at entry time — entries aren't
  // retroactively converted if the unit preference changes later.
  weight: number;
  bodyFatPct?: number;
  notes?: string;
}

export type GlucoseUnit = 'mg/dL' | 'mmol/L';
export type GlucoseContext = 'Fasting' | 'Before Meal' | 'After Meal' | 'Bedtime' | 'Random';
export const GLUCOSE_CONTEXTS: GlucoseContext[] = ['Fasting', 'Before Meal', 'After Meal', 'Bedtime', 'Random'];

export interface GlucoseEntry extends BaseRecord {
  date: string;
  time?: string;
  // Stored in whichever unit Settings.glucoseUnit was active at entry time.
  value: number;
  context?: GlucoseContext;
  notes?: string;
}

export type MealType = 'Breakfast' | 'Lunch' | 'Dinner' | 'Snack';
export const MEAL_TYPES: MealType[] = ['Breakfast', 'Lunch', 'Dinner', 'Snack'];

export interface MealEntry extends BaseRecord {
  date: string;
  mealType: MealType;
  description: string;
  calories?: number;
  proteinG?: number;
  carbsG?: number;
  fatG?: number;
}

export interface SleepEntry extends BaseRecord {
  // The date you woke up, not the date you went to bed.
  date: string;
  bedTime?: string;
  wakeTime?: string;
  durationHours: number;
  quality?: number;
  remHours?: number;
  deepHours?: number;
  lightHours?: number;
  restingHr?: number;
  notes?: string;
  // A daytime nap: kept apart from the night (see lib/sleep nightsOf), but it pays back sleep debt.
  nap?: boolean;
}

export type MedicationFrequency = 'Once Daily' | 'Twice Daily' | 'Three Times Daily' | 'Weekly' | 'As Needed';
// 'Weekly' stays in the type for older records; new schedules use `repeat` (Specific days) instead.
export const MEDICATION_FREQUENCIES: MedicationFrequency[] = ['Once Daily', 'Twice Daily', 'Three Times Daily', 'As Needed'];
export type MedicationRepeat = 'Every day' | 'Specific days' | 'Every other day';
export const MEDICATION_REPEATS: MedicationRepeat[] = ['Every day', 'Specific days', 'Every other day'];

// Self-reported flags driving contextual nudges (see src/lib/healthInsights.ts) — not a
// clinical interaction database, just what the user knows about their own prescription.
export type MedicationFlag = 'Requires Dietary Fat' | 'Empty Stomach Only' | 'Affects Heart Rate' | 'Affects Blood Pressure';
export const MEDICATION_FLAGS: MedicationFlag[] = ['Requires Dietary Fat', 'Empty Stomach Only', 'Affects Heart Rate', 'Affects Blood Pressure'];

export interface MedicationDose {
  date: string;
  time: string;
  takenAt?: string;
  skipped?: boolean;
}

export interface Medication extends BaseRecord {
  name: string;
  dosage: string;
  frequency: MedicationFrequency;
  // Scheduled times of day, e.g. ['08:00', '20:00'] — length should generally match frequency.
  times: string[];
  withFood?: boolean;
  pillsRemaining?: number;
  refillThreshold?: number;
  // Pills taken per dose (default 1) — each taken dose draws this many from pillsRemaining.
  pillsPerDose?: number;
  // Size of the last refill, pre-filled the next time "Refilled" is used
  lastRefillSize?: number;
  // Legacy 'Weekly' frequency only: which day it's due ('Sunday'…'Saturday', default Monday).
  weeklyDay?: string;
  // Which days the schedule applies (default every day).
  repeat?: MedicationRepeat;
  // Specific days only: 'Monday', 'Wednesday', …
  weekdays?: string[];
  // Every other day only: a day it's taken on, to count from (default the day it was added).
  repeatFrom?: string;
  // Days marked "no meds needed" — nothing is due, so they don't count as missed.
  daysOff?: string[];
  prescriber?: string;
  notes?: string;
  active: boolean;
  doseLog: MedicationDose[];
  flags?: MedicationFlag[];
}

// The four built-ins, plus any you add yourself (Settings.bucketCategories).
export type BucketListCategory = 'Travel' | 'Experience' | 'Skill' | 'Other' | (string & {});
// 'Dropped' = let go of: kept, but out of the way and off the calendar, map and prompts.
export type BucketListStatus = 'Someday' | 'Planning' | 'Achieved' | 'Dropped';
export type CostTier = '$' | '$$' | '$$$';

export interface BucketListSubtask {
  id: string;
  text: string;
  done: boolean;
}

export interface BucketListItem extends BaseRecord {
  title: string;
  category: BucketListCategory;
  status: BucketListStatus;
  coverArt?: string;
  location?: string;
  costTier?: CostTier;
  targetDate?: string;
  notes?: string;
  subtasks?: BucketListSubtask[];
  order?: number;
  /** Kept at the front of its group — the few you most want to get to. */
  topPick?: boolean;
  /** A pin dropped on the map by hand, for places the built-in lookup doesn't know. */
  pin?: { lon: number; lat: number };
  /** "Did you do it?" was put off until this date. */
  askAgainOn?: string;
  /** The Finance savings goal created for this trip's budget. */
  savingsGoalId?: string;
  // Trip plan (Travel goals): when you're going, a rough budget, and what to pack or book.
  tripStart?: string;
  tripEnd?: string;
  budget?: number;
  packing?: BucketListSubtask[];
  /** Day-by-day plan for the trip, keyed by date: what you're doing and any booking reference. */
  itinerary?: Record<string, { plan?: string; ref?: string }>;
  // Memory Journal — populated once the item flips to Achieved.
  achievedAt?: string;
  memoryPhotos?: string[];
  reflection?: string;
}

export type MovieStatus = 'To Watch' | 'Watching' | 'Watched';
export type MediaType = 'Movie' | 'TV Series' | 'Documentary' | 'Anime';

export interface Movie extends BaseRecord {
  title: string;
  coverArt?: string;
  mediaType?: MediaType;
  director?: string;
  releaseYear?: number;
  genres?: string[];
  description?: string;
  runtimeMin?: number;
  seasonsEpisodes?: string;
  episodeProgress?: string;
  status: MovieStatus;
  rating?: number;
  whereToWatch?: string[];
  dateCompleted?: string;
  tags?: string[];
  notes?: string;
  needsReview?: boolean;
}

export type VideogameStatus = 'To Play' | 'Playing' | 'Completed';

export interface Videogame extends BaseRecord {
  title: string;
  coverArt?: string;
  developer?: string;
  publisher?: string;
  platforms?: string[];
  genre?: string[];
  description?: string;
  releaseDate?: string;
  status: VideogameStatus;
  rating?: number;
  // From IGDB's game_time_to_beats (community-submitted, in hours) — how long the game
  // typically takes, distinct from playtimeHours below (this reader's own tracked time).
  hltbMain?: number;
  hltbMainExtra?: number;
  hltbCompletionist?: number;
  playtimeHours?: number;
  completionPct?: number;
  dateCompleted?: string;
  multiplayer?: boolean;
  tags?: string[];
  notes?: string;
  needsReview?: boolean;
}

export type BookStatus = 'To Read' | 'Reading' | 'Read';
export type BookFormat = 'Physical' | 'Ebook' | 'Audiobook';

export interface Book extends BaseRecord {
  title: string;
  coverArt?: string;
  author?: string;
  series?: string;
  seriesNumber?: number;
  genre?: string[];
  description?: string;
  format?: BookFormat;
  pageCount?: number;
  status: BookStatus;
  rating?: number;
  progress?: number;
  dateStarted?: string;
  dateFinished?: string;
  tags?: string[];
  notes?: string;
  needsReview?: boolean;
}

export type Theme = 'light' | 'dark' | 'system';

export interface Settings {
  /** Notes starred on the All Notes page (ids from lib/loggedNotes). */
  starredNoteIds?: string[];
  /** Bucket-list categories added on top of the built-in four. */
  bucketCategories?: string[];
  /** How many bucket-list goals you're aiming to achieve each year. */
  bucketYearTarget?: number;
  /** false = don't look up a cover photo automatically as a goal's title is typed (that lookup
   *  sends the title and location to the photo service). Searching by hand still works. */
  bucketAutoCover?: boolean;
  /** HH:MM — nudge to write a day note if none exists for today by then (All Notes). */
  dayNoteReminderTime?: string;
  userName: string;
  theme: Theme;
  notificationsEnabled: boolean;
  launchAtLogin: boolean;
  dailyBriefTime: string;
  currency: string;
  customTransactionTypes?: string[];
  customSavingsCategories?: string[];
  customDebtTypes?: string[];
  // Learned from manual categorization: normalized merchant text -> categoryId, so future
  // transactions (typed or CSV-imported) from the same merchant auto-fill the same category.
  merchantCategoryMap?: Record<string, string>;
  // Merchants dismissed from the "Suggested from your transactions" subscription list, keyed by
  // normalized merchant name -> the detected occurrence count at the moment of dismissal. The
  // detector re-derives suggestions from transaction history on every render with no memory of
  // its own, so without this a dismissed false positive (e.g. a recurring restaurant charge)
  // would reappear every time the page is viewed. Storing the count (rather than just a boolean)
  // lets a merchant come back automatically once it's charged 2+ more times after the dismissal —
  // by then it's new evidence, not the same false positive being re-flagged.
  dismissedSubscriptionSuggestions?: Record<string, number>;
  // Normalized merchant names hidden from the "Dismissed Suggestions" management list itself
  // (the trash action there) — the underlying dismissal above stays in effect (still suppressed
  // until 2 more charges), this just removes the entry from view since there's nothing left to
  // manage for it.
  hiddenDismissedSuggestions?: string[];
  // How much pasted/uploaded note photos are shrunk before being stored (see PHOTO_QUALITY_PRESETS
  // in SecondBrain.tsx). Only affects photos added from then on. Undefined means 'high'.
  photoQuality?: PhotoQuality;
  weightUnit?: WeightUnit;
  weightGoalTarget?: number;
  sleepTargetHours?: number;
  dailyCalorieTarget?: number;
  proteinTargetG?: number;
  glucoseUnit?: GlucoseUnit;
  glucoseTrackingEnabled?: boolean;
  medicationListHidden?: boolean;
  activeWorkoutRoutineId?: string;
  // Which Second Brain workspace is currently selected — persists across reloads, same pattern
  // as activeWorkoutRoutineId.
  activeSecondBrainWorkspaceId?: string;
  // Undefined means "use the WORKOUT_TYPES default list" — only set once the user actually
  // customizes it (add/rename/delete), same lazy pattern as customDebtTypes.
  workoutTypes?: string[];
  // Date-ranged history of which program was active, in the same spirit as RoutineVersion:
  // each entry is effective from its date until the next entry's date. Navigating to a date
  // resolves to whichever program was in effect for it and reloads that program automatically;
  // dates before the app ever knew which program was in use are left alone (stay on whatever's
  // currently showing) rather than guessing.
  workoutRoutineAssignments?: ProgramAssignment[];
  // The full category roster (not just additions) — unlike customDebtTypes, built-in categories
  // aren't locked here, so renaming/deleting/reordering any of them must persist too. Undefined
  // means "use the CONTACT_CATEGORIES default list unmodified".
  contactCategories?: string[];
  // Undefined means "use $50,000" — the same default Trading Journal always used back when this
  // lived in its own separate localStorage key.
  // Shown as "Total deposited" — everything moved into the trading account so far.
  tradingStartBalance?: number;
  // Deposits added with the Trading Journal's "+ Deposit" button (each also raises the total).
  tradingDepositLog?: { date: string; amount: number }[];
  tradingPresetLabels?: string[];
  // Scheduled paychecks (see lib/paySchedule). Irregular income is never scheduled.
  paySchedules?: PaySchedule[];
  // Finance category rules (see lib/financeInsights.ruleCategoryId).
  categoryRules?: CategoryRule[];
  // A line written in each month's review, keyed "YYYY-MM".
  monthNotes?: Record<string, string>;
}

export interface PaySchedule {
  id: string;
  name: string;
  /** Expected take-home per paycheck. */
  amount: number;
  frequency: 'Weekly' | 'Biweekly' | 'Semimonthly' | 'Monthly';
  /** The first payday; the schedule repeats from here. */
  firstPayday: string;
  /** Optional: text the deposit shows on the bank statement (e.g. the employer's name). */
  matchText?: string;
}

export interface TradingScreenshot {
  src: string;
  label?: string;
}

// Migrated from a page-local `localStorage` array (key `life-os-trading-journal-daily-v1`) onto
// the shared collection system — it was never part of `AppData` before, which is why it was the
// one thing Export/Import and Drive sync both silently skipped. `storage.ts`'s
// `migrateTradingJournalV1` carries any pre-existing entries over the first time this runs.
export interface DailyLog extends BaseRecord {
  date: string;
  totalTrades: number;
  dailyPL: number;
  dailyFees: number;
  emotion?: string;
  screenshots?: TradingScreenshot[];
  notes?: string;
}

export interface ProgramAssignment {
  effectiveFrom: string;
  routineId: string;
}

// Cadence tier — drives how often a contact is "due" for outreach. Tier 1/2/3 in CRM terms:
// Inner Circle (closest people, checked in on every 2 weeks), Close (regular relationships,
// every ~6 weeks), Extended (wider network, every ~4 months). Kept small (3 tiers) on purpose —
// more tiers just adds decision fatigue without changing what you'd actually do differently.
export type ContactTier = 'Inner Circle' | 'Close' | 'Extended';
export const CONTACT_TIERS: ContactTier[] = ['Inner Circle', 'Close', 'Extended'];
export const CONTACT_TIER_DEFAULT_DAYS: Record<ContactTier, number> = {
  'Inner Circle': 14,
  'Close': 42,
  'Extended': 120
};

// A string (not a closed union) so users can add their own categories on top of the built-in
// roster below — same open/extensible pattern as FinanceAccountType + customDebtTypes.
export type ContactCategory = string;

export const CONTACT_CATEGORIES: ContactCategory[] = [
  'Family', 'Friends', 'Relatives', 'Acquaintances',
  'Colleagues', 'Clients', 'Influencers',
  'College', 'Sport Club', 'Mentors & Mentees', 'Service Providers',
  'VIP / High-Value Contacts', 'Neighbors & Community', 'Inactive / Archive'
];

export interface Contact extends BaseRecord {
  name: string;
  photoUrl?: string;
  tier: ContactTier;
  category?: ContactCategory;
  company?: string;
  role?: string;
  email?: string;
  phone?: string;
  city?: string;
  region?: string;
  // "MM-DD" — the birth year is frequently unknown/irrelevant for reminder purposes, so it's
  // deliberately not required the way a full date would be. birthYear is separate and only
  // used to compute an age to display — the reminder logic never needs it.
  birthday?: string;
  birthYear?: number;
  address?: string;
  linkedin?: string;
  instagram?: string;
  facebook?: string;
  howWeMet?: string;
  tags?: string[];
  // Overrides the tier's default cadence for this one person — undefined means "use the tier default".
  frequencyDays?: number;
  // "Snooze" on Reach out: not due again before this date (YYYY-MM-DD).
  snoozedUntil?: string;
  // "Remind me to stay in touch". Undefined = follow the category's default (see crmCadence).
  reachOut?: boolean;
  // Explicit next-check-up date (YYYY-MM-DD), set from the calendar picker in the contact form
  // and surfaced on the CRM's Calendar view alongside birthdays.
  nextCheckup?: string;
  // Split from a single "Preferences / Notes" field so personal context (family, likes/dislikes)
  // and business context (deals, work history) don't run together in one block.
  personalNotes?: string;
  businessNotes?: string;
  archived?: boolean;
  // Manual drag-reorder position. Overview reorders within one category's cards; Details reorders
  // the whole filtered table. Both write into this same field, matching how every other grid's
  // drag-reorder (Goals, notes, etc.) only ever renumbers whatever subset is currently visible.
  order?: number;
}

// Interaction log is the single source of truth for "last contacted" — it's derived from
// these entries rather than stored redundantly on the Contact, so logging a past-dated
// interaction (e.g. backfilling a call from last week) correctly updates cadence status
// without a separate field to keep in sync.
export type InteractionType = 'Check-in' | 'Meeting' | 'Life Event' | 'Collaboration' | 'Gift' | 'Other';
export const INTERACTION_TYPES: InteractionType[] = ['Check-in', 'Meeting', 'Life Event', 'Collaboration', 'Gift', 'Other'];

export interface ContactInteraction extends BaseRecord {
  contactId: string;
  date: string;
  type: InteractionType;
  summary: string;
  notes?: string;
  // Only meaningful when type === 'Gift'.
  giftDirection?: 'Given' | 'Received';
}

export interface SecondBrainWorkspace extends BaseRecord {
  name: string;
  order?: number;
}

export interface Flashcard {
  id: string;
  term: string;
  definition: string;
}

// A Quizlet-style set of term/definition pairs. Belongs to exactly one Second Brain workspace
// (same isolation rule as notes), and the cards live inside the deck record itself rather than
// as their own collection — they're only ever read, edited, and studied as part of one deck.
export interface FlashcardDeck extends BaseRecord {
  name: string;
  workspaceId?: string;
  cards: Flashcard[];
}

export interface AppData {
  tasks: Task[];
  habits: Habit[];
  habitRoutines: HabitRoutine[];
  routineAssignments: RoutineDateAssignment[];
  goals: Goal[];
  events: CalendarEvent[];
  budgets: Budget[];
  transactions: Transaction[];
  bills: Bill[];
  movies: Movie[];
  videogames: Videogame[];
  books: Book[];
  financeAccounts: FinanceAccount[];
  financeCategories: FinanceCategory[];
  financeGoals: FinanceGoal[];
  notes: Note[];
  secondBrainWorkspaces: SecondBrainWorkspace[];
  flashcardDecks: FlashcardDeck[];
  bucketList: BucketListItem[];
  workouts: WorkoutEntry[];
  weightEntries: WeightEntry[];
  sleepEntries: SleepEntry[];
  medications: Medication[];
  meals: MealEntry[];
  glucoseEntries: GlucoseEntry[];
  workoutRoutines: WorkoutRoutine[];
  contacts: Contact[];
  contactInteractions: ContactInteraction[];
  dailyLogs: DailyLog[];
  researchChats: ResearchChatRecord[];
  dayNotes: DayNote[];
  settings: Settings;
}

// A saved Research conversation. Stored (and synced/backed up) with everything else, so chats
// aren't tied to one browser.
export interface ResearchMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  /** Set when the turn failed, so it can be styled as an error instead of a reply. */
  isError?: boolean;
  feedback?: 'up' | 'down';
  images?: { dataUrl: string; mimeType: string }[];
  /** Web pages a cloud answer was grounded on. */
  sources?: { title: string; uri: string }[];
  /** The Second Brain note this answer was saved to — saving again updates it. */
  savedNoteId?: string;
}

/** A note for a day that isn't attached to anything else — written on the All Notes page. */
export interface DayNote extends BaseRecord {
  date: string;
  text: string;
}

export interface ResearchChatRecord extends BaseRecord {
  title: string;
  messages: ResearchMessage[];
  /** The Second Brain note the whole chat was saved to — saving again updates it. */
  noteId?: string;
}

export type CollectionName = Exclude<keyof AppData, 'settings'>;

export type CollectionRecord =
  | Task | Habit | HabitRoutine | RoutineDateAssignment | Goal | CalendarEvent | Budget | Transaction | Bill
  | Movie | Videogame | Book | FinanceAccount | FinanceCategory | FinanceGoal | Note | SecondBrainWorkspace | FlashcardDeck | BucketListItem
  | WorkoutEntry | WeightEntry | SleepEntry | Medication | MealEntry | GlucoseEntry | WorkoutRoutine
  | Contact | ContactInteraction | DailyLog | ResearchChatRecord | DayNote;

export const COLLECTION_NAMES: CollectionName[] = [
  'tasks', 'habits', 'habitRoutines', 'routineAssignments', 'goals', 'events', 'budgets', 'transactions',
  'bills', 'movies', 'videogames', 'books', 'notes', 'secondBrainWorkspaces', 'flashcardDecks', 'bucketList', 'contacts', 'contactInteractions',
  'financeAccounts', 'financeCategories', 'financeGoals',
  'workouts', 'weightEntries', 'sleepEntries', 'medications', 'meals', 'glucoseEntries', 'workoutRoutines',
  'dailyLogs', 'researchChats', 'dayNotes'
];
