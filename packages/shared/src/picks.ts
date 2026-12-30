/**
 * The lasting record of what the app picked for you, and by which rules, so a change
 * to the rules can be judged later. Likely interesting, Probably not for you, Key and
 * catch-up picks go in item_picks; the news label and expiry live in item_expiry.
 * See apps/worker/src/picks.ts.
 */

export type PickKind = 'likely' | 'unlikely' | 'key' | 'catchup' | 'news';

/** Bump one, and add a line to RULE_CHANGES, whenever how it's picked changes. */
export const PICK_RULES: Record<PickKind, number> = { likely: 1, unlikely: 1, key: 1, catchup: 1, news: 2 };

export interface RuleChange {
  /** The day it went live, yyyy-mm-dd. */
  day: string;
  pick: PickKind;
  rule: number;
  what: string;
}

export const RULE_CHANGES: RuleChange[] = [
  { day: '2026-12-24', pick: 'likely', rule: 1, what: 'The record of Likely interesting starts' },
  { day: '2026-12-24', pick: 'unlikely', rule: 1, what: 'The record of Probably not for you starts' },
  { day: '2026-12-24', pick: 'news', rule: 1, what: 'The PC starts telling news from information' },
  { day: '2026-12-24', pick: 'key', rule: 1, what: 'The Key sort starts' },
  { day: '2026-12-24', pick: 'catchup', rule: 1, what: 'The catch-up starts picking out a few to read first' },
  { day: '2026-12-31', pick: 'news', rule: 2, what: 'Essays, lessons learned, maps and charts count as information even when they are about something recent' },
];

/** A settings change that alters what gets picked, noted when it happens. */
export interface PickMarker {
  at: number;
  what: string;
}

/**
 * Where an article was opened from, kept with its "open" event: a place, with the
 * sort after a colon for the inbox lists ("inbox:top", "inbox:key", "unread:newest").
 */
export const OPEN_PLACE_RE = /^[a-z][a-z-]{1,23}(:[a-z]{2,10})?$/;
