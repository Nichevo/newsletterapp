/**
 * Expiring news. The PC's summary step also says whether an article is news or
 * information. Unread news leaves the inbox by itself after a while and is marked
 * Expired, not Read; information, and anything the PC isn't sure about, never does.
 * See apps/worker/src/expiry.ts.
 */

export const NEWS_KINDS = ['news', 'information', 'unsure'] as const;
export type NewsKind = (typeof NEWS_KINDS)[number];

/** off = everything stays; practice = nothing leaves, the app only notes what would have; on = old unread news moves to Expired each night. */
export type ExpiryMode = 'off' | 'practice' | 'on';

export const EXPIRY_DAYS_CHOICES = [3, 7, 14] as const;
export type ExpiryDays = (typeof EXPIRY_DAYS_CHOICES)[number];

/** How long the practice run is meant to last before you decide. */
export const EXPIRY_PRACTICE_DAYS = 14;

/** After every this many articles put back from one source, the app offers to stop expiring it. */
export const EXPIRY_PUT_BACK_OFFER = 3;

/** Settings > Reading > Expiring news. */
export interface ExpirySettings {
  mode: ExpiryMode;
  days: ExpiryDays;
  /** The inbox's one-line heads-up about the news in its last day. */
  headsUp: boolean;
}

export const DEFAULT_EXPIRY: ExpirySettings = { mode: 'practice', days: 7, headsUp: true };

/** Why an article never leaves the inbox by itself. */
export type ExpiryHold =
  | 'you' // you said keep it
  | 'information'
  | 'unsure'
  | 'saved'
  | 'starred'
  | 'highlighted'
  | 'tagged' // one of your own tags
  | 'returns' // set to come back later
  | 'story' // part of a story you follow
  | 'likely' // Likely interesting, from a source you do more than skim
  | 'source_never' // you set its source to never expire
  | 'source_keep' // its source always stays out of the catch-up
  | 'source_read' // you usually read its source in full
  | 'added'; // a page you added yourself

/** One article's news label and dates, for its tag. Missing when the PC hasn't labelled it. */
export interface ExpiryInfo {
  kind: NewsKind;
  by: 'pc' | 'you';
  /** When it leaves the inbox if it is still unread; null when it never does (see hold), or it already came due. */
  leavesAt: number | null;
  hold: ExpiryHold | null;
  /** When it left the inbox, or would have during the practice run. */
  goneAt: number | null;
  /** expired = left the inbox; practice = would have; back = left and you put it back. */
  outcome: 'expired' | 'practice' | 'back' | null;
  /** Practice run: the dates are only what would happen. */
  practice: boolean;
}

/** What the choices sheet can do with an article. */
export type ExpiryAction =
  | 'keep' // stays in the inbox, unread, and never expires
  | 'information' // wrong label: it's information
  | 'news' // wrong label: it's news
  | 'go' // to Expired now
  | 'back' // out of Expired, back in the inbox
  | 'undo'; // undoes keep, information, news or go

export interface ExpiredEntry {
  item: import('./index').ItemSummary;
  goneAt: number;
  /** Opened, saved or starred after it left (or would have). */
  wanted: boolean;
}

export interface ExpiredList {
  entries: ExpiredEntry[];
  /** Pass back as ?before= for older ones; null at the end. */
  next: number | null;
}

/** The inbox's line about news in its last day. */
export interface ExpiringTonight {
  count: number;
  practice: boolean;
  /** The few closest to what you read, best first. */
  top: import('./index').ItemSummary[];
}

/** Settings > Reading > Expiring news: the numbers behind the switch. */
export interface ExpiryOverview {
  settings: ExpirySettings;
  /** When the practice run started; null before its first night. */
  practiceSince: number | null;
  /** The practice run: how many would have left, and how many of those you went on to open, save or star. */
  practice: { gone: number; wanted: number; stillUnread: number };
  /** Expired for real in the last 7 days, and put back again. */
  week: { expired: number; back: number };
  /** Labels given in the last 7 days. */
  labels: Record<NewsKind, number>;
  /** Unread, summarised articles from before labels existed. */
  unlabelled: number;
  /** Sources set to never expire. */
  neverSources: { id: string; name: string }[];
}

const NIGHT_ENDS_HOUR = 6;
const DAY = 86_400_000;

/**
 * Whole nights left before `at`, by the clock of whoever is looking: 0 = tonight,
 * 1 = tomorrow night. News leaves in the small hours, so a night runs to 6am.
 */
export function nightsLeft(at: number, now = Date.now()): number {
  const morning = new Date(now);
  if (morning.getHours() >= NIGHT_ENDS_HOUR) morning.setDate(morning.getDate() + 1);
  morning.setHours(NIGHT_ENDS_HOUR, 0, 0, 0);
  return Math.max(0, Math.ceil((at - morning.getTime()) / DAY));
}

/** The tag shows on inbox rows with this many nights left, or fewer. */
export const EXPIRY_TAG_NIGHTS = 1;
