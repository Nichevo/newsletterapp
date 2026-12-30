/**
 * The News tab: today's headlines from Newsdesk, a separate program on the owner's PC.
 * The PC helper asks Newsdesk every 15 minutes (GET /api/v1/now); when Newsdesk says it is worth
 * it, the helper posts the whole page here and the Worker keeps it as ONE file that the next page
 * replaces. No story is ever an item: nothing here reaches the inbox, search, tags, stories,
 * reviews, statistics or the AI. See apps/worker/src/news.ts and apps/helper/src/news.ts.
 */

import type { MarketsKept, MarketsLook } from './markets';

/** Settings > News. */
export interface NewsSettings {
  /** Shows the News tab, and lets the PC ask Newsdesk. Off = nothing is asked, sent or kept. */
  on: boolean;
  /** Take the extra updates for big news too, not only the regular ones. */
  extras: boolean;
  /** Stories in Key stories. */
  stories: number;
  /** The home country's own stories. */
  home: boolean;
  /** Stories Newsdesk thinks match the owner's interests; off = the PC leaves them out of what it sends. */
  forYou: boolean;
  /** Busier or quieter than usual, storylines, searches and the news mood. */
  trends: boolean;
  /** Worth a look, and Coming up. */
  lists: boolean;
  /** Market moves and economic figures from MarketMonitor, on the Economy page (markets.ts). */
  markets: boolean;
}

/** Each fills whole rows beside the big first story on a PC. */
export const NEWS_STORIES_CHOICES = [6, 9, 15] as const;
export const DEFAULT_NEWS: NewsSettings = { on: false, extras: true, stories: 9, home: true, forYou: true, trends: true, lists: true, markets: true };

/** Pages taken in a day at most, whatever Newsdesk says. */
export const NEWS_MAX_PER_DAY = 8;
/** A page is refused past this size (Newsdesk keeps it under 300 KB). */
export const NEWS_MAX_BYTES = 400_000;
/** The tab shows nothing older than this. */
export const NEWS_STALE_MS = 24 * 3_600_000;
/** How long the list of opened stories remembers one. */
export const NEWS_SEEN_MS = 3 * 86_400_000;

/** The regular updates; every other kind is an extra one. */
export const NEWS_REGULAR_KINDS = ['morning', 'midday', 'evening'] as const;

// ---------- What Newsdesk sends (its docs/other-apps.md, section 5) ----------

export type NewsSide = 'left' | 'centre' | 'right' | 'unrated';

export interface NewsStory {
  id: number;
  title: string;
  title_original?: string;
  summary: string | null;
  started_at: string | null;
  first_seen: string;
  last_seen: string;
  articles: number;
  outlets: number;
  languages: number;
  /** Importance in the world, 0 to 100. */
  score: number | null;
  topics: string[];
  countries: string[];
  leaning: { lean: Partial<Record<NewsSide, number>> } | null;
  link: string;
  picture: string | null;
  mark: 'new' | 'growing' | null;
  score_why: { part: string; points: number | null; why: string | null }[];
  /** Importance at home, 0 to 100, for the home country's stories. */
  home_score: number | null;
  /** How unusual the event is. Newsdesk doesn't work this out yet, so it is null for now. */
  unusual: { label: string; similar: number; last_title: string | null; last_at: string | null; history_days: number } | null;
  flag: 'mostly_claims' | 'good_news' | null;
  claimed_share: number | null;
  outlets_by_day: { day: string; outlets: number }[];
  read: { headline: string; url: string | null; outlet: string | null; country: string | null; lean: NewsSide }[];
  happened: { day: string | null; what: string | null; kind: string | null; place: string | null }[];
  disputed: {
    topic: string;
    versions: { what: string | null; value: string | null; unit: string | null; said_by: string | null; outlets: string[] }[];
  }[];
  because: string[];
}

export interface NewsPage {
  made_at: string;
  home_country: string;
  /** Economy and markets stories that didn't make the lists below; the PC helper adds them, for the Economy page. */
  economy?: NewsStory[];
  top: NewsStory[];
  home: NewsStory[];
  for_you: NewsStory[];
  alert: { storyline_id: number; title: string; kind: string; what: string; at: string; link: string } | null;
  mood: { good: number; bad: number; usual_good: number; usual_bad: number; vs: string; rated: number } | null;
  topics: { key: string; name: string; today: number; normal: number | null; vs: string; line: number[] }[];
  storylines: { id: number; title: string; state: 'rising' | 'quiet'; this_week: number; last_week: number; last_seen: string | null; line: number[] }[];
  searches: { term: string; english: string | null; searches: number | null; coverage: string; story_id: number | null }[];
  worth: { kind: string; name: string; what: string; link: string }[];
  coming: { day: string; day_to: string; approx: boolean; what: string; outlets: number; story_id: number | null }[];
}

export interface NewsEdition {
  id: number;
  made_at: string;
  kind: string;
  reason: string;
}

// ---------- Between the PC, the Worker and the app ----------

/** What the helper posts, and what is kept (with `receivedAt`) until the next one. */
export interface NewsDelivery {
  edition: NewsEdition;
  page: NewsPage;
}

/** Whether the PC should ask Newsdesk, sent with each check-in's answer; left out while News is off. */
export interface NewsAsk {
  /** The edition the app already has (0 = none). */
  have: number;
  /** Today's pages are used up: don't ask until tomorrow. */
  full: boolean;
  extras: boolean;
  forYou: boolean;
  /** Left out while markets are switched off: which of MarketMonitor's files is here ('' = none). */
  markets?: { have: string; full: boolean };
}

/** How the PC's last question to Newsdesk went, sent with each check-in. Times in ms. */
export interface NewsLook {
  askedAt: number;
  /** When Newsdesk itself last looked at the news. */
  checkedAt: number | null;
  /** Newsdesk's own switch: off, trial (it decides but never sends) or on. */
  mode: 'off' | 'trial' | 'on' | null;
  /** Newsdesk didn't answer, or the page couldn't be delivered: why, in plain words. */
  problem: string | null;
  /** MarketMonitor's file, from helpers that look for it. */
  markets?: MarketsLook | null;
}

/** GET /api/news. */
export interface NewsView {
  look: NewsLook | null;
  /** When the PC last checked in, ms. */
  helperSeenAt: number | null;
  /** Stories opened in the last few days: id and when. */
  seen: NewsSeen[];
  latest: (NewsDelivery & { receivedAt: number }) | null;
  markets: MarketsKept | null;
}

export interface NewsSeen {
  id: number;
  at: number;
}

/** GET /api/news/state, for Settings: the same without the page. */
export interface NewsState {
  look: NewsLook | null;
  helperSeenAt: number | null;
  receivedAt: number | null;
  /** Pages taken today. */
  today: number;
  /** When the newest market moves came. */
  marketsAt: number | null;
}
