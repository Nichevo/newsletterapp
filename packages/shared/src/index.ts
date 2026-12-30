// Types shared between the Worker API and the web app.
// Timestamps are Unix milliseconds.

import type { IndexType, KeyKind, KeyMode, StudySummary } from './keysentences';
import type { AiLimitHit } from './usage';
import { DEFAULT_SKIP_SITES, type Article, type FeedEntry } from './web';

export * from './web';
export * from './suggest';
export * from './highlights';
export * from './files';
export * from './keysentences';
export * from './reviews';
export * from './catchup';
export * from './expiry';
export * from './picks';
export * from './key';
export * from './status';
export * from './follow';
export * from './doubles';
export * from './security';
export * from './problems';
export * from './bias';
export * from './news';
export * from './markets';
import { DEFAULT_REVIEW_SETTINGS, type ReviewSettings } from './reviews';
import type { StatusSummary } from './status';
import type { SourceCatchUp } from './catchup';
import { DEFAULT_NEWS, type NewsAsk, type NewsLook, type NewsSettings } from './news';
import { DEFAULT_EXPIRY, type ExpiryInfo, type ExpirySettings } from './expiry';
import type { KeySortMark } from './key';
import type { HelperLogEvent, ProblemsSummary } from './problems';
import type { SecuritySummary } from './security';

/** 'ai' = an article written by the AI from a highlight (the "AI notes" source). */
export type ItemKind = 'newsletter' | 'feed' | 'site' | 'ai';

/** Feeds from these sites get their own type in the app (they are still feeds underneath). */
export type Platform = 'reddit' | 'youtube' | 'github';
/** What the inbox Type filter picks: a kind of item, or one of the platforms. */
export type SourceType = ItemKind | Platform;
export const SOURCE_TYPES: SourceType[] = ['newsletter', 'feed', 'reddit', 'youtube', 'github', 'site', 'ai'];

/** The platform a feed address belongs to, if any. */
export function platformOf(feedUrl: string | null | undefined): Platform | null {
  if (!feedUrl) return null;
  if (/^https?:\/\/([\w-]+\.)?reddit\.com\//i.test(feedUrl)) return 'reddit';
  if (/^https?:\/\/(www\.)?youtube\.com\/feeds\//i.test(feedUrl)) return 'youtube';
  if (/^https?:\/\/(www\.)?github\.com\//i.test(feedUrl)) return 'github';
  return null;
}

/** The kinds the AI summary switches apply to (AI notes are never summarised). */
export type SummaryKind = Exclude<ItemKind, 'ai'>;

/** Where an item sits in the app. */
export type ItemStatus =
  | 'screening' // sender not yet approved; shown on the New senders screen only
  | 'inbox'
  | 'archived'
  | 'dropped'; // blocked sender or address; kept for counts, never shown

export type AuthResult = 'pass' | 'fail' | 'unknown';

export interface ItemSummary {
  id: string;
  kind: ItemKind;
  status: ItemStatus;
  subject: string;
  fromName: string | null;
  fromEmail: string | null;
  toAddress: string | null;
  sourceId: string | null;
  /** The article's own lean/establishment hint differs from its source's by BIAS_TILT or more: which way (list pages only). */
  biasTilt?: 'left' | 'right' | 'anti' | 'pro';
  /** Reddit, YouTube or GitHub when the post's source is a feed from there. */
  platform: Platform | null;
  sourceName: string | null;
  snippet: string | null;
  receivedAt: number;
  readAt: number | null;
  savedAt: number | null;
  /** Starred as Interesting: it mattered (separate from Save for later). */
  interestingAt: number | null;
  /** Marked read as "Not interested": a clear no, kept apart from a plain read. */
  notInterestedAt: number | null;
  /** Close in meaning to what you marked Interesting (worked out on the PC helper). */
  likely: boolean;
  /** Close in meaning to what you marked Not interested, and not to your stars: "Probably not for you". */
  unlikely: boolean;
  archivedAt: number | null;
  hasHtml: boolean;
  /** Goes up each time the saved copy is replaced (e.g. Fetch full page); part of the body's address so a new copy isn't served from cache. */
  bodyVersion: number;
  /** The post's picture, for sources set to show it in the inbox (comics); null otherwise. */
  /** title = hover text, alt = the picture's description (when different). */
  leadImage: { src: string; title: string | null; alt: string | null } | null;
  listUnsubscribe: string | null;
  /** The sender supports RFC 8058 one-click unsubscribe (a POST to the https link). */
  oneClickUnsubscribe: boolean;
  webUrl: string | null;
  authSpf: AuthResult;
  authDkim: AuthResult;
  authDmarc: AuthResult;
  /** Quick summary, worked out by rules when the item arrives (no AI). */
  preheader: string | null;
  wordCount: number | null;
  /** Rules-based category: a keyword rule match, else the source's default. */
  category: string | null;
  /** The email looks like it carries a sponsored section. */
  sponsored: boolean;
  /** The whole item is an advert (the AI said so, or you marked it). */
  advert: boolean;
  /** Only on a single item: who called it an advert, your own say, and an ad at the end to hide. */
  ads?: AdInfo;
  // AI fields, filled in by the PC helper.
  aiStatus: AiStatus | null;
  summary: string | null;
  keyPoints: string[];
  whyItMatters: string | null;
  /** Topic tags: the AI's, plus any you added, minus any you took off. */
  tags: string[];
  /** How many items carry each of those tags (keyed as in tags); only on a single item. */
  tagCounts?: Record<string, number>;
  /** Only on a single item: the tags you added by hand (as in tags). */
  myTags?: string[];
  /** Only on a single item: tags you took off, which the AI won't put back. */
  removedTags?: string[];
  thinContent: boolean;
  /** The article is barely longer than its AI summary: opening it adds nothing (see summaryIsAll). */
  summaryIsAll: boolean;
  /** Who wrote the AI summary, for the italic attribution line. */
  ai: AiAttribution | null;
  /** 0-100, how worth your time this item looks; see scoring.ts. */
  score: number | null;
  /** How it came to be marked read: opened in the reader, swiped in the inbox, a bulk action, or a digest marked done. */
  readVia: ReadVia | null;
  /** Which kind of device it was read on. */
  readDevice: ReadDevice | null;
  /** Highlights in this item, and AI notes written about them. */
  highlightCount: number;
  noteCount: number;
  /** AI notes articles: the article the highlight came from. */
  originItemId: string | null;
  /** With web search on for the item's source or category: context the issue assumes, and other coverage of the story. */
  background: string | null;
  coverage: { title: string; url: string }[];
  /** The story this item is part of (items about the same chain of events), if any. */
  story: ItemStory | null;
  /** Same news from several sources within a couple of days: the group's first item. */
  newsId: string | null;
  /** Not in a story, but an older item came close in meaning ("Close, but not linked" in the reader). */
  hasNear?: boolean;
  /**
   * The link was a file, not a web page (a PDF, a picture): its type, and whether
   * the app keeps its own copy (served at /api/items/:id/file) or only links to it.
   */
  file: { type: string; label: string; kept: boolean } | null;
  /** Added on its own (Add > Just one page): it can be deleted. */
  savedPage: boolean;
  /** Key sentences: done (coloured in the reader), waiting for the PC, or null. */
  keySentences: 'done' | 'waiting' | null;
  /** The key sentences, in reading order, when the list was asked for them (keys=1). */
  keyLines?: { kind: KeyKind; quote: string }[];
  /**
   * When it comes back up in the inbox's Back again strip (see BringBack). Only on a
   * single item and on the Saved and Interesting lists; null when no date is set.
   */
  bringBack?: BringBack | null;
  /**
   * News label and when it expires: on a single item, and on inbox rows only during
   * the last two days. Missing when the PC hasn't labelled it or there's nothing to say.
   */
  expiry?: ExpiryInfo | null;
  /** Key sort, first page: which group of the short list it's in, and why. */
  key?: KeySortMark;
}

/** A saved or starred article's date to come back (Settings > Reading > Bring back later). */
export interface BringBack {
  /** What set it going: a save, a star, or a date picked by hand on an article that is neither. */
  kind: 'saved' | 'starred' | 'picked';
  /** When it comes back; null = it won't (you chose "Don't bring this one back"). */
  dueAt: number | null;
  /** When the date was set; Again later counts the same gap again from now. */
  setAt: number;
  /** Done in the Back again strip (or opened from it): it won't show there again. */
  doneAt: number | null;
}

/** One article in the inbox's Back again strip. */
export interface BackAgainEntry {
  item: ItemSummary;
  bringBack: BringBack;
}

/** Choices for Settings > Reading > Bring back later, in days (0 = off). */
export const BRING_BACK_SAVED_CHOICES = [0, 7, 14, 30, 90] as const;
export const BRING_BACK_STARRED_CHOICES = [0, 30, 90, 180, 365] as const;

export interface BringBackSettings {
  /** Days until a saved article comes back (0 = saved articles don't come back unless you pick a date). */
  savedDays: number;
  /** Days until a starred article comes back (0 = off). */
  starredDays: number;
}

export const DEFAULT_BRING_BACK: BringBackSettings = { savedDays: 14, starredDays: 90 };

/** Adverts on one item (the reader's banner and its hidden ad at the end). */
export interface AdInfo {
  /** Who marked it an advert: the AI, or you; null when it isn't one. */
  by: 'ai' | 'you' | null;
  /** You said it is not an advert: the AI never flags it again. */
  notAdvert: boolean;
  /** The first words of an ad at the end of the article (the reader hides from there down). */
  tail: string | null;
  /** You said the hidden end wasn't an ad. */
  tailWrong: boolean;
}

/** What the app does with adverts the AI spots: move them out of the Inbox, only label them, or not look for them. */
export type AdvertMode = 'move' | 'label' | 'off';

/** The story an item belongs to, as shown on its inbox row. */
export interface ItemStory {
  id: string;
  title: string;
  items: number;
  followed: boolean;
}

export type ReadVia = 'reader' | 'swipe' | 'bulk' | 'digest' | 'not_interested' | 'catchup';
export type ReadDevice = 'phone' | 'desktop';

/** Why an item was linked into its story, for "Why these are linked" on the story page. */
export interface StoryWhy {
  /** The earlier item it matched best. */
  with: string | null;
  /** How close the two are in meaning (0-1), from the PC's embeddings. */
  sim: number;
  /** Specific tags the two share. */
  tags: string[];
  /** news = the same news from another source within a couple of days; story = a later step. */
  kind: 'news' | 'story';
  /** Joined by hand with "Same story" under "Close, but not linked". */
  manual?: boolean;
}

/** An older item that came close to this one but wasn't linked, and why ("Close, but not linked"). */
export interface StoryNear {
  id: string;
  subject: string;
  sourceName: string | null;
  receivedAt: number;
  readAt: number | null;
  /** How close in meaning (0-1). */
  sim: number;
  /** Why it wasn't linked, in plain words. */
  reason: string;
  /** The story the older item is in, if any; "Same story" joins it. */
  story: { id: string; title: string } | null;
}

/** One item in a story's timeline. */
export interface StoryStep {
  id: string;
  subject: string;
  sourceId?: string | null;
  sourceName: string | null;
  receivedAt: number;
  readAt: number | null;
  savedAt: number | null;
  /** The PC's line on what this item added to the story; null for the first item or older ones. */
  note: string | null;
  /** The item's own summary (or quick summary), for steps without a note. */
  summary: string | null;
  newsId: string | null;
  why: StoryWhy | null;
}

export interface StoryInfo {
  id: string;
  /** The PC's name for the story, else its main tags, else its first headline. */
  title: string;
  /** The PC's "so far" summary, once a note has been written. */
  summary: string | null;
  tags: { tag: string; label: string }[];
  firstAt: number;
  lastAt: number;
  items: number;
  sources: number;
  followedAt: number | null;
  /** Closed by the reader: matching adds no new articles to it. */
  closedAt: number | null;
}

/** A story's page: its details and every item in it, newest first. */
export interface StoryPage extends StoryInfo {
  unread: number;
  read: number;
  steps: StoryStep[];
  /** The PC's whole-story summary, if one was asked for. */
  overview: StoryOverview | null;
}

/** "Summarise the whole story" on the story page, written by the PC. */
export interface StoryOverview {
  /** A new summary is written each time an article joins the story. */
  auto: boolean;
  /** null = never asked; waiting = queued for the PC (or being written). */
  status: 'waiting' | 'done' | 'failed' | null;
  /** Markdown. Kept from the last finished summary while a newer one is waiting. */
  answer: string | null;
  error: string | null;
  model: string | null;
  askedAt: number | null;
  doneAt: number | null;
}

/** The story banner at the top of an article. */
export interface StoryBanner {
  story: StoryInfo;
  /** Items in the story you've read, other than this one. */
  read: number;
  /** Unread items in the story other than this one, oldest first. */
  unreadIds: string[];
  /** The latest earlier item you read, for "Last time you read...". */
  lastRead: StoryStep | null;
  /** This item's own line on what it adds (null until the PC writes it). */
  note: string | null;
  /** The PC is still writing the note. */
  notePending: boolean;
  /** Earlier items in the story, newest first (up to 4). */
  earlier: StoryStep[];
  /** The same news from other sources. */
  sameNews: StoryStep[];
  /** This item's tags with counts, for "More on ..." links. */
  tags: { tag: string; label: string; n: number }[];
}

/** Saved > Stories: stories you follow, then the most recently active ones. */
export interface StoryList {
  followed: (StoryInfo & { unread: number })[];
  recent: (StoryInfo & { unread: number })[];
}

/** Statistics > Stories. */
export interface StoryStats {
  days: number;
  /** Stories with an item in the period, and how many of those started in it. */
  active: number;
  started: number;
  /** Items that arrived in the period, how many joined a story, and how many repeated news from another source. */
  arrived: number;
  inStories: number;
  sameNews: number;
  followed: number;
  followedUnread: number;
  /** Taps on story links (banner, story page, inbox group) and "Not part of this story". */
  linkTaps: number;
  splits: number;
  /** Items in the period left out of stories although their nearest item came within 0.06 of the meaning line. */
  nearMisses: number;
  /** Items put in a story by hand with "Same story". */
  joins: number;
  /** What matching has learnt from "Same story" and "Not part of this story", per tag and source. */
  learnt: StoryTune[];
  /** Sources whose own posts look alike, with how alike and the line two of them must reach. */
  lookAlike: { key: string; label: string; base: number; line: number; posts: number; everyday: string[] }[];
  notes: { done: number; failed: number; seconds: number; model: string | null; waiting: number };
  /** Items waiting to be matched (counted up to 1000). */
  matchWaiting: number;
  /** Most active stories in the period. */
  top: (StoryInfo & { periodItems: number; unread: number })[];
  /** Stories by size: 2, 3-4, 5-9, 10+ items. */
  sizes: { label: string; n: number }[];
}

/**
 * A tag or source whose meaning line has moved because of what you linked or took out by hand.
 * shift is how far the line moved: negative = links more easily, positive = needs a closer match.
 */
export interface StoryTune {
  kind: 'tag' | 'source';
  key: string;
  label: string;
  links: number;
  splits: number;
  shift: number;
  /** A broad tag (like "AI") that now counts as specific because you linked on it. */
  specific: boolean;
}

/** One story note for the PC: the story so far and the new item. */
export interface StoryJob {
  itemId: string;
  storyId: string;
  prompt: string;
  text: string;
}

export interface StoryResult {
  itemId: string;
  ok: boolean;
  provider: string;
  model: string;
  seconds: number;
  watts?: number;
  output?: { new?: string; title?: string; so_far?: string };
  error?: string;
}

export type StoryMatch = 'loose' | 'normal' | 'strict';

export interface StorySettings {
  /** The PC writes a line on what each new item adds, and names the story. */
  notes: boolean;
  /** Show the same news from several sources as one inbox row. */
  groupSameNews: boolean;
  /** How close items must be to count as the same story. */
  match: StoryMatch;
  /**
   * Per category: 'strict' needs a closer match and a shared specific tag (e.g. comics, whose
   * titles look alike); 'off' keeps its articles out of stories. Others match as usual.
   */
  categories: Record<string, StoryCategoryMode>;
  /** Every recent story gets a whole-story summary from the PC, rewritten as articles join (a story can still switch it off). */
  autoSummaries: boolean;
  /** Articles up to this many days apart can join one story. */
  joinDays: number;
}

export type StoryCategoryMode = 'strict' | 'off';

export const DEFAULT_STORY_SETTINGS: StorySettings = { notes: true, groupSameNews: true, match: 'normal', categories: {}, autoSummaries: false, joinDays: 30 };

export interface UnsubscribeResult {
  /** The Worker sent the one-click request and the sender accepted it. */
  done: boolean;
  /** Open this link to finish unsubscribing (no one-click support, or it failed). */
  url: string | null;
  /** Or send an email here. */
  mailto: string | null;
  error: string | null;
}

export type AiStatus = 'pending' | 'working' | 'done' | 'failed';

export interface AiAttribution {
  runId: string;
  provider: string;
  model: string;
  promptVersion: number | null;
  seconds: number | null;
  rating: -1 | 1 | null;
}

export interface ItemBody {
  html: string | null;
  text: string | null;
}

export interface ItemListResponse {
  items: ItemSummary[];
  nextCursor: string | null;
  /**
   * First page with a type, category or source filter only: how many items match
   * the filters, and how many of those are unread. Without filters the app uses
   * the inbox totals it already has.
   */
  counts?: { shown: number; unread: number };
  /**
   * First page with a category filter and no source picked: the sources that
   * have items in that category (under the other filters), so the filter bar
   * offers just those. Items often take their category from keyword rules or the
   * AI rather than their source, so the source's own category isn't enough.
   */
  categorySources?: string[];
}

/** Marks a set of items read or unread at once (the inbox's "Mark these read", and its Undo). */
export interface BulkReadInput {
  ids: string[];
  action: 'read' | 'unread';
}

export type ItemView = 'inbox' | 'unread' | 'saved' | 'interesting' | 'likely' | 'unlikely' | 'adverts' | 'archived';

/** Per-source AI switch. "default" follows the setting for the source's kind. */
export type AiMode = 'default' | 'on' | 'off';
/** 'key' puts the short list of key articles first, then everything else as 'top'. */
export type ItemSort = 'newest' | 'oldest' | 'top' | 'key';

/** Narrowing for the Search page; every field optional. */
export type SearchState = 'unread' | 'read' | 'saved' | 'interesting' | 'archived';
/** A "Fetch full page" request from the reader, as it stands. */
export interface FetchPageStatus {
  /** Waiting for or being fetched by the PC. */
  pending: boolean;
  /** Set when the last request failed. */
  error: string | null;
  /** Whether the PC helper has checked in recently (it does the fetching). */
  helperOnline: boolean;
  /** The last try hit a bot check: offer to pass it in a browser window on the PC. */
  canPass?: boolean;
  /** The pending request is a browser window opened on the PC for you to pass the check. */
  human?: boolean;
}

/** One web page added to the inbox on its own ("Add just this page"), without following the site. */
export interface SavePageInput {
  url: string;
}

/** The address that saves the links (or the email) sent to it: save@<mail domain>. */
export const SAVE_LOCAL_PART = 'save';

/** One email that reached the save address, kept so you can see why one didn't save. */
export interface SaveEmailLogEntry {
  at: number;
  from: string;
  subject: string;
  /** saved: pages or the email went in; refused: sender not on the list or failed the checks. */
  outcome: 'saved' | 'refused';
  /** A short line for people: what was saved, or why not. */
  detail: string;
  /** The saved items, newest first. */
  itemIds: string[];
}

/** Settings > Send pages from anywhere. */
export interface SaveAddressInfo {
  /** save@<mail domain>, or null while the mail domain isn't set. */
  address: string | null;
  /** The sign-in addresses, always allowed. */
  signInEmails: string[];
  log: SaveEmailLogEntry[];
}

export interface SavePageResult {
  itemId: string;
  /** The page was saved before; this is the earlier copy. */
  already: boolean;
  /** Cloudflare couldn't get a clean copy, so the PC is fetching it. */
  waitingForPc: boolean;
  helperOnline: boolean;
  title: string;
}

export interface SearchResponse {
  items: ItemSummary[];
  /** Matches in all, on the first page only. */
  total?: number;
  nextOffset: number | null;
  /** The best matching key sentence per item (by id), shown as its snippet. */
  keyHits?: Record<string, { kind: string; quote: string }>;
  /** Studies whose name or publisher has the words (first page only). */
  studies?: StudySummary[];
  /** Index names (people, places...) with the words, and how many articles name them (first page only). */
  names?: { term: string; type: string; articles: number }[];
}

/** Where a feed or website is fetched from: Cloudflare, or the helper on your PC. */
export type FetchVia = 'cloud' | 'pc';

/** Whether to fetch the full article for feed posts: only for teasers, always, or never. */
export type FullTextMode = 'auto' | 'always' | 'never';

export interface Source {
  id: string;
  kind: ItemKind;
  name: string;
  senderEmail: string | null;
  addressId: string | null;
  folder: string | null;
  /** Default category for this source's items. */
  category: string | null;
  aiMode: AiMode;
  /** Only items that arrived or were published from this time go to the AI; null = all. */
  aiSince: number | null;
  /** When you unsubscribed through the app; the source keeps its issues. */
  unsubscribedAt: number | null;
  createdAt: number;
  itemCount: number;
  lastReceivedAt: number | null;
  // Feeds and websites only.
  /** The site's home page, or the watched page for a website. */
  url: string | null;
  feedUrl: string | null;
  fetchVia: FetchVia;
  /** Open the page in a real browser on the PC (pages built by JavaScript). */
  render: boolean;
  fullText: FullTextMode;
  /** Website watches: only links whose address contains this. */
  linkHint: string | null;
  checkMinutes: number | null;
  lastCheckedAt: number | null;
  nextCheckAt: number | null;
  lastError: string | null;
  errorCount: number;
  /** Set when you stop following; nothing is fetched until you resume. */
  pausedAt: number | null;
  /** Show each post's picture in the inbox's Expanded view (comic feeds). */
  showPicture: boolean;
  /** Morning catch-up: 'keep' = its articles always stay in the inbox; 'no' = you turned down that suggestion. */
  catchUp: SourceCatchUp;
  /** Its news never expires, whatever the PC says (Settings > Reading > Expiring news). */
  neverExpires: boolean;
  /** Each check's new posts arrive as one item with all of them inside (feeds that post in bursts). */
  /** Reddit, YouTube or GitHub when the feed is from there. */
  platform: Platform | null;
  bundle: boolean;
  /** New posts are held until they are this many hours old (0 = straight away). */
  waitHours: number;
  /** Fetch the outside article each post links to (aggregators like Techmeme), kept under the post's summary. */
  followLink: boolean;
  /** Posts past the daily limit are dropped instead of going to Archived. */
  floodSkip: boolean;
  /** Reddit feeds: top comments the PC adds to each post. */
  redditComments: number;
  /** Website watches: links dated older than this many days are skipped (0 = never). */
  oldLinkDays: number;
  /** Which posts come in at all (by title). */
  postFilter: PostFilter;
  /** Flood guard: at most this many new posts a day reach the inbox; the rest go to Archived. */
  /** New posts a day before the rest go to Archived; 0 = no limit. */
  dailyCap: number;
  /** When the flood guard last set posts aside, and how many that day. */
  floodAt: number | null;
  floodCount: number;
  /** Feeds only: when it usually posts, learnt from its posts. Null until first learnt. */
  rhythm: FeedRhythm | null;
  /** The "Saved pages" source: single pages added on their own, never checked for new posts. */
  savedPages: boolean;
  /** Key sentences for its posts: Auto (by length), Always or Never. */
  keySentences: KeyMode;
}

/**
 * A feed's posting habits. With `pattern` true and no interval of its own
 * (checkMinutes null), the feed is checked often around its usual hours and
 * days and only every few hours (at least daily) the rest of the time.
 */
export interface FeedRhythm {
  /** False while learning (fewer than 6 posts) or when posts come at no clear rhythm. */
  pattern: boolean;
  /** Posts in the last 180 days used to learn it (up to 40 latest). */
  posts: number;
  /** Typical hours between posts. */
  gapHours: number | null;
  /** Usual local hours (0-23) posts arrive, or null when they're spread out. */
  hours: number[] | null;
  /** Usual weekdays (0 = Sunday), or null when it posts any day. */
  days: number[] | null;
  timezone: string;
  learntAt: number;
}

export type SenderStatus = 'pending' | 'approved' | 'blocked';

export interface Sender {
  id: string;
  email: string;
  name: string | null;
  status: SenderStatus;
  addressId: string | null;
  addressLocalPart: string | null;
  firstSeenAt: number;
  lastSeenAt: number;
  authResult: AuthResult;
  pendingCount: number;
  latestSubject: string | null;
  latestItemId: string | null;
}

export type AddressStatus = 'active' | 'blocked';

export interface Address {
  id: string;
  localPart: string;
  email: string;
  label: string | null;
  status: AddressStatus;
  createdInApp: boolean;
  createdAt: number;
  blockedAt: number | null;
  blockedCount: number;
  approvedSenderCount: number;
  /** The owner's own short note, e.g. "now shared by several Substacks". */
  note: string | null;
  /** Emails stored for this address since it was made (blocked ones not included). */
  itemCount: number;
  lastItemAt: number | null;
}

/** Emails that arrived at an address in one calendar month (UTC), oldest first. */
export interface AddressMonth {
  month: string; // 'YYYY-MM'
  count: number;
}

export type ReadingEventType =
  | 'open'
  | 'read_time' // value = seconds of active reading
  | 'finish' // value = furthest scroll percentage
  | 'mark_read'
  | 'save'
  | 'unsave'
  | 'interesting'
  | 'uninteresting'
  | 'archive'
  | 'unarchive'
  | 'link_click'
  | 'open_original'
  | 'story_link' // tapped a link in a story banner, story page or inbox group
  | 'story_split' // "Not part of this story"
  | 'story_join' // "Same story" under "Close, but not linked"
  | 'summary_time' // value = reader seconds with the AI summary in view
  | 'article_time' // value = reader seconds in the article itself
  | 'not_interested'
  | 'interested';

export interface ReadingEventInput {
  type: ReadingEventType;
  value?: number;
  device?: 'phone' | 'desktop';
  /** link_click: the link that was tapped (its site counts towards feed suggestions). */
  url?: string;
  /** open: where it was opened from (see OPEN_PLACE_RE), so each sort and pick can be judged later. */
  place?: string;
}

/** The numbers the inbox and tab bar show, read in one go. */
export interface Counts {
  inbox: number;
  unread: number;
  saved: number;
  interesting: number;
  pendingSenders: number;
  /** System status: what the inbox's Status button and banner show. */
  status: StatusSummary;
  /** Security alerts: what the shield button and its banner show. */
  security: SecuritySummary;
  /** App problems (a source gone quiet, a site turning the PC away, the helper offline): shown with System status. */
  problems: ProblemsSummary;
}

export interface Me {
  email: string;
  domain: string | null;
  /** Whether weekly or monthly reviews are switched on (Settings > Reviews); off hides the Review tab. */
  reviewsOn: boolean;
  /** Show the same news from several sources as one inbox row (Settings > Reading). */
  groupSameNews: boolean;
  /** Whether key sentences are switched on (Settings > PC helper and AI > Key sentences). */
  keySentencesOn: boolean;
  /** Swipe distances saved with the account (Settings > Reading), or null for the defaults. */
  swipe: SwipeDistances | null;
  /** Settings > News. While it's on, News takes the Senders spot in the bottom bar and Senders sits in Settings. */
  news: NewsSettings;
}

/** One AI tag on the All tags page. */
export interface TagCount {
  tag: string;
  label: string;
  /** Items carrying it: all time, or within the chosen days. */
  n: number;
}

export interface TagList {
  /** 0 = all time. */
  days: number;
  tags: TagCount[];
}

export interface KeywordRule {
  /** Comma-separated words or phrases, matched against subject and preview line. */
  match: string;
  category: string;
}

/** App-wide settings, stored in D1 and edited on the Settings screen. */
export interface AppSettings {
  categories: string[];
  keywordRules: KeywordRule[];
  /** Whether each kind of source goes to the AI by default. */
  aiByKind: Record<SummaryKind, boolean>;
  /**
   * Categories whose items skip the AI (e.g. Comics), whatever their kind. A
   * source set to AI On still goes; the item's or its source's category counts.
   */
  aiOffCategories: string[];
  /** A short line about the reader's interests, used by the summary prompt. */
  interests: string;
  /** IANA time zone days, weeks and review times are measured in, e.g. "Pacific/Auckland". */
  timezone: string;
  /** Weekly and monthly reviews (they replaced the daily digest). */
  reviews: ReviewSettings;
  /** Named inbox filters, shown as one-tap presets in the filter bar on every device. */
  savedFilters: SavedFilter[];
  /**
   * Sites the PC never fetches (and their subdomains), e.g. bloomberg.com: their bot
   * checks flag a home network quickly. The reader's Live page still opens them.
   */
  pcSkipSites: string[];
  /** Categories whose items are fetched from those sites anyway. */
  pcSkipAllowCategories: string[];
  /**
   * Sites where, when an article is stuck behind a bot check, the PC opens the page in a
   * normal browser window for you to pass the check, then fetches what was waiting.
   */
  pcPassSites: string[];
  /** Named filter sets for the Topics map. */
  topicFilters: TopicFilter[];
  /** Stories: related reading grouped by chain of events. */
  stories: StorySettings;
  /**
   * Extra email addresses allowed to send links to the save address (e.g. a work
   * address). They can only save pages; they never get into the app.
   */
  saveSenders: string[];
  /** Limits that used to be fixed: how much the AI reads, PDF pages, Likely interesting, Top sort. */
  tuning: TuningSettings;
  /** Adverts the AI spots: moved to the Adverts view, only labelled, or not looked for. Ads at the end of articles are hidden unless off. */
  adverts: AdvertMode;
  /** Tell the AI the tags you added by hand, so it uses them on new items when they fit. */
  myTagsToAi: boolean;
  /** Your one-line meaning for each of your own tags (by tag key), told to the AI with them. */
  myTagMeanings: Record<string, string>;
  /**
   * Swipe distances from Settings > Reading, kept with the account so they
   * survive a browser clearing its storage and carry to every browser. null
   * until changed from the defaults.
   */
  swipe?: SwipeDistances | null;
  /** How long until saved and starred articles come back up (the inbox's Back again strip). */
  bringBack: BringBackSettings;
  /** Unread news leaving the inbox by itself (practice run first). */
  expiry: ExpirySettings;
  /** The News tab, from Newsdesk on the PC (off until switched on). */
  news: NewsSettings;
}

/** How far (px) a pull goes before a swipe counts, and before it becomes the long swipe. */
export interface SwipeDistances {
  shortPx: number;
  longPx: number;
}

export const SHORT_SWIPE_MIN = 40;
export const SHORT_SWIPE_MAX = 160;
export const SHORT_SWIPE_DEFAULT = 88;
export const LONG_SWIPE_MIN = 65;
export const LONG_SWIPE_MAX = 260;
export const LONG_SWIPE_DEFAULT = 130;
/** The long swipe always sits at least this far past the short one. */
export const SWIPE_GAP = 25;

export type TopLean = 'newest' | 'balanced' | 'favourites';

export interface TuningSettings {
  /** Characters of an item's text the AI reads (the rest is cut). */
  aiMaxChars: number;
  /** Pages of a PDF the PC reads. */
  pdfMaxPages: number;
  /** Share (%) of recent items shown as Likely interesting. */
  likelyShare: number;
  /** What the Top sort leans towards. */
  topLean: TopLean;
  /** Leave "Probably not for you" items out of the Inbox and Unread lists (they stay in their own view). */
  hideUnlikely: boolean;
}

export const AI_MAX_CHARS_CHOICES = [12_000, 24_000, 48_000, 96_000] as const;
export const PDF_PAGES_CHOICES = [60, 150, 300] as const;
export const LIKELY_SHARE_CHOICES = [10, 15, 25] as const;
export const STORY_DAYS_CHOICES = [14, 30, 60, 90] as const;
export const REDDIT_COMMENT_CHOICES = [0, 3, 8, 15] as const;
/** Website watches: skip links dated older than this many days (0 = never skip). */
export const OLD_LINK_CHOICES = [7, 30, 90, 0] as const;
export const DEFAULT_REDDIT_COMMENTS = 8;
export const DEFAULT_OLD_LINK_DAYS = 30;

export const DEFAULT_TUNING: TuningSettings = { aiMaxChars: 24_000, pdfMaxPages: 60, likelyShare: 15, topLean: 'balanced', hideUnlikely: false };

export interface SavedFilter {
  name: string;
  view: ItemView;
  sort: ItemSort;
  source: string | null;
  /** Categories to show or hide (see FilterSet). */
  category: string | null;
  /** Types to show or hide (see FilterSet). */
  kind: string | null;
}

export const DEFAULT_SETTINGS: AppSettings = {
  categories: ['AI', 'Tech', 'Business', 'Finance', 'Science', 'Politics', 'Health', 'Productivity', 'Culture', 'Other'],
  keywordRules: [],
  aiByKind: { newsletter: true, feed: false, site: false },
  aiOffCategories: [],
  interests: '',
  timezone: 'UTC',
  reviews: DEFAULT_REVIEW_SETTINGS,
  savedFilters: [],
  pcSkipSites: [...DEFAULT_SKIP_SITES],
  pcSkipAllowCategories: [],
  pcPassSites: [],
  topicFilters: [],
  stories: DEFAULT_STORY_SETTINGS,
  saveSenders: [],
  tuning: DEFAULT_TUNING,
  adverts: 'move',
  myTagsToAi: true,
  myTagMeanings: {},
  swipe: null,
  bringBack: DEFAULT_BRING_BACK,
  expiry: DEFAULT_EXPIRY,
  news: DEFAULT_NEWS,
};

// ---------- Lead stories (Top of the week; the old daily digest) ----------

/** One lead story: the item plus "More:" links to related issues. */
export interface DigestStory {
  itemId: string;
  subject: string;
  sourceName: string | null;
  summary: string | null;
  whyItMatters: string | null;
  score: number | null;
  receivedAt: number;
  readAt: number | null;
  more: { itemId: string; subject: string; sourceName: string | null }[];
}

export interface DigestSection {
  title: string;
  stories: DigestStory[];
}

export interface Digest {
  id: string;
  /** YYYY-MM-DD in the reader's time zone. */
  day: string;
  createdAt: number;
  fromAt: number;
  toAt: number;
  /** How many items the digest was built from. */
  itemCount: number;
  sections: DigestSection[];
  /** When the reader marked it done; null while it is still on the Digest tab. */
  readAt: number | null;
}

export interface SourceUpdate {
  category?: string | null;
  aiMode?: AiMode;
  /**
   * When aiMode switches AI on: how far back to summarise. 0 (the default) = new
   * items only, a number = items from that many days back, 'all' = everything waiting.
   */
  aiBackdateDays?: number | 'all';
  name?: string;
  fetchVia?: FetchVia;
  render?: boolean;
  fullText?: FullTextMode;
  linkHint?: string | null;
  showPicture?: boolean;
  catchUp?: SourceCatchUp;
  neverExpires?: boolean;
  bundle?: boolean;
  waitHours?: number;
  followLink?: boolean;
  keySentences?: KeyMode;
  floodSkip?: boolean;
  redditComments?: number;
  oldLinkDays?: number;
  postFilter?: PostFilter;
  dailyCap?: number;
  /** Minutes between checks; null = automatic (feeds follow their learnt rhythm). */
  checkMinutes?: number | null;
  paused?: boolean;
  /**
   * Feeds and websites only: follow it differently. 'feed' needs feedUrl; 'site'
   * watches `url` (or the source's current site address). Items so far stay;
   * the next check brings in only the latest few, like a new source.
   */
  followAs?: 'feed' | 'site';
  url?: string;
  feedUrl?: string;
  /** With followAs: how many of its latest posts to bring in (0 = only new ones). Default 5. */
  startWith?: number;
}

// ---------- Feeds and websites (Phase 3) ----------

export interface DiscoveredFeed {
  feedUrl: string;
  title: string | null;
  siteUrl: string | null;
  format: 'rss' | 'atom' | 'json';
  /** Latest posts, so you can tell it's the right feed. */
  sample: { title: string; url: string | null; publishedAt: number | null }[];
  /** Most posts are teasers, so full articles will be fetched. */
  teasers: boolean;
  /** Roughly how many posts a day, from the dates in the feed; null when it can't tell. */
  perDay: number | null;
}

/** What the Add screen found at a pasted address. */
export interface DiscoverResult {
  url: string;
  title: string | null;
  feeds: DiscoveredFeed[];
  /** Watching the page itself, for sites without a feed. */
  page: {
    url: string;
    title: string | null;
    sample: { title: string; url: string }[];
    /** Cloudflare was turned away; the PC has to fetch this site. */
    blocked: boolean;
    /** The page is built by JavaScript; the PC has to open it in a browser. */
    scripted: boolean;
  } | null;
  error: string | null;
  /** Already followed: the existing source. */
  existingSourceId: string | null;
}

export interface NewSourceInput {
  kind: 'feed' | 'site';
  url: string;
  feedUrl?: string | null;
  name: string;
  category?: string | null;
  fetchVia?: FetchVia;
  render?: boolean;
  linkHint?: string | null;
  /** How many of its latest posts to bring in now (0 = only posts from now on). Default 5. */
  startWith?: number;
  postFilter?: PostFilter;
  dailyCap?: number;
  waitHours?: number;
}

export interface NewSourceResult {
  source: Source;
  /** Posts brought in straight away (feeds fetched by Cloudflare). */
  added: number;
  /** The first check is waiting for the PC helper. */
  waitingForPc: boolean;
}

export interface OpmlImportResult {
  added: number;
  skipped: number;
  /** Feed check order is spread over the next hour or so. */
  total: number;
}

/** A fetch the PC helper does for the app: a feed or page Cloudflare can't fetch, or a full article. */
export interface FetchJob {
  id: string;
  kind: 'feed' | 'page' | 'article';
  url: string;
  sourceId: string | null;
  itemId: string | null;
  render: boolean;
  linkHint: string | null;
  etag: string | null;
  lastModified: string | null;
  /** Page watches: links already seen, so only new ones are fetched. */
  knownKeys: string[];
  /** First check of a source: learn what is there and bring in only the latest few. */
  firstRun: boolean;
  /** First check only: how many of the latest posts to bring in (the "Start with" choice); null = the usual few. */
  startCount?: number | null;
  /** Reddit posts: how many top comments to add. */
  redditComments?: number;
  /** Page watches: skip links dated older than this many days (0 = never). */
  oldLinkDays?: number;
  /** The source shows pictures in the inbox: pick each post's picture from its page and download it. */
  wantPicture?: boolean;
  /** Follow-link sources: the aggregator's own page for the post, to list its other links for the story. */
  postUrl?: string | null;
  /** Sites the PC must not fetch for this job (settings, less any category exception). */
  skipSites?: string[];
  /** Asked for by hand (Fetch full page, or a page added on its own): open it in a browser if it comes back built by JavaScript. */
  browserIfScripted?: boolean;
  /** "Pass the check on my PC": open the page in a normal browser window for a person, then fetch it. */
  human?: boolean;
  /** Sites where a bot check opens a browser window on the PC for you (settings.pcPassSites). */
  passSites?: string[];
}

export interface FetchJobResult {
  jobId: string;
  ok: boolean;
  error?: string;
  /** The site turned the PC away too (a bot check). */
  blocked?: boolean;
  /** Not asked at all: the site is on the leave-alone list or resting after a bot check. */
  held?: boolean;
  notModified?: boolean;
  etag?: string | null;
  lastModified?: string | null;
  title?: string | null;
  entries?: FeedEntry[];
  /** Page watches: every article link on the page, new or not. */
  seenKeys?: string[];
  /** Feeds and page watches: the address the fetch ended at, after any redirects (helpers from 0.20.0). */
  finalUrl?: string;
  article?: Article;
  /**
   * Not fetched yet, on purpose: the site asked the PC to slow down (Reddit's own
   * request limit). The job goes back in the queue until this time, without counting as a try.
   */
  later?: number;
}

// ---------- AI: shared between the Worker, the web app and the PC helper ----------

/** What the model must return, as JSON. */
export interface AiOutput {
  summary: string;
  key_points: string[];
  why_it_matters: string;
  category: string[];
  topics: string[];
  thin_content: boolean;
  /** Only when the summary was written with web search results. */
  background?: string;
  coverage?: { title: string; url: string }[];
  /** The whole text is an advert (a sales or promo email with no real article). */
  advert?: boolean;
  /** The first words of an ad tacked onto the end of a real article, as they appear in the text; "" when none. */
  ad_starts_at?: string;
  /** News or information: whether unread, it can expire (expiry.ts). */
  news_or_information?: string;
  /** The article's lean and establishment hint, when the app asked for one (bias.ts). */
  bias?: import('./bias').AiBiasOutput;
}

export interface ModelRef {
  provider: string;
  name: string;
}

export interface ModelInfo extends ModelRef {
  enabled: boolean;
  position: number;
  installed: boolean;
  sizeBytes: number | null;
  lastSeenAt: number;
  /** Average rating (-1..1) and number of rated summaries, for the settings list. */
  avgRating: number | null;
  ratedCount: number;
  /** With the work split: this is today's model (each switched-on model takes a whole day in turn). */
  today?: boolean;
}

export type PromptScope = 'default' | 'category' | 'source';

export interface PromptInfo {
  id: string;
  scope: PromptScope;
  scopeValue: string | null;
  version: number;
  body: string;
  updatedAt: number;
}

export interface HelperLoad {
  cpuPercent?: number;
  gpuPercent?: number;
  vramUsedMb?: number;
  vramTotalMb?: number;
  ramUsedMb?: number;
  ramTotalMb?: number;
  /** GPU power draw right now, from nvidia-smi. */
  gpuWatts?: number;
}

/** Sent by the helper every time it checks in. */
export interface HelperHeartbeat {
  version: string;
  hostname: string;
  /** Models found on each provider the helper can reach. */
  models: (ModelRef & { sizeBytes?: number })[];
  providerErrors: { provider: string; error: string }[];
  load?: HelperLoad;
  /** Which web search the helper can use (a key in its config), if any. */
  webSearch?: 'brave' | null;
  /**
   * The helper's local store of item embeddings (id and model). When it changes (a new PC,
   * a lost store or another embedding model) the app queues every item to be embedded again.
   */
  embedStore?: string | null;
  /** Items in that store. */
  embedCount?: number;
  /** Fetches the PC held back or slowed down since its last heartbeat, by site. */
  holds?: PcHoldCount[];
  /** Sites the PC is leaving alone right now after a bot check. */
  resting?: PcRest[];
  /** Warnings and errors since the last heartbeat (helpers from 0.12.0), shown in the app's log. */
  events?: HelperLogEvent[];
  /** Another program on the PC (e.g. Forge) has asked for the GPU (helpers from 0.19.0); null when not. */
  gpuPause?: HelperGpuPause | null;
  /** How the last question to Newsdesk went (helpers from 0.22.0); left out while News is off. */
  news?: NewsLook | null;
}

/** A GPU pause asked for on the PC through gpu-pause.json. Times in ms. */
export interface HelperGpuPause {
  by: string;
  reason: string | null;
  since: number;
  /** null = until the file is deleted. */
  until: number | null;
}

/** One site's held-back fetches since the helper last reported. */
export interface PcHoldCount {
  site: string;
  /** Not fetched: the site is on the Sites the PC leaves alone list. */
  skipped: number;
  /** Not fetched: the site showed a bot check and is resting. */
  rested: number;
  /** Bot checks (or 429s) seen, each starting or lengthening a rest. */
  flagged: number;
  /** Fetches that waited for the same-site gap, and how long in all. */
  waited: number;
  waitMs: number;
  /** The limits in force: the gap between requests and the longest rest started. */
  gapMs: number;
  restMs: number;
}

export interface PcRest {
  site: string;
  until: number;
  ms: number;
  /** Why (helpers from 0.12.0): what the site answered, e.g. "429 too many requests" or "bot check page". */
  why?: string;
}

/** Settings > PC helper and AI > Sites the PC leaves alone: limits, rests now and the last days' counts. */
export interface PcHoldsView {
  gapMs: number;
  restFirstMs: number;
  restMaxMs: number;
  resting: PcRest[];
  reportedAt: number | null;
  days: ({ day: string } & Omit<PcHoldCount, 'site'>)[];
  sites: PcHoldCount[];
}

/** Bump with every change to apps/helper; the helper updates itself when the app has a newer one. */
export const HELPER_VERSION = '0.23.0';

/** The Worker's answer to a heartbeat: what the helper should do. */
export interface HelperConfig {
  paused: boolean;
  /** The helper version the app ships; the helper downloads it when it differs from its own. */
  latestHelperVersion: string;
  /** Enabled, installed models in the reader's preferred order. */
  models: ModelRef[];
  pollSeconds: number;
  batchSize: number;
  /** A test-mode run waiting to be done, if any. */
  trialId: string | null;
  /** Feed, website and full-article fetches waiting for the PC. */
  fetchWaiting?: number;
  /** Set while a usage limit holds summaries back. */
  limited?: AiLimitHit | null;
  /** Highlight asks waiting; the helper does these first. */
  asksWaiting?: number;
  /** How often to check for asks between the normal rounds. */
  askPollSeconds?: number;
  /** Items waiting to be embedded for related reading and Likely interesting. */
  embedWaiting?: boolean;
  /** Changes whenever an item is marked or unmarked Interesting, so the helper rescores. */
  interestingKey?: string;
  /** Sites the PC must not fetch for lookups outside a fetch job (highlight questions). */
  skipSites?: string[];
  /** Characters of an item's text the AI reads; the helper's own config is used when left out. */
  aiMaxChars?: number;
  /** Pages of a PDF the PC reads. */
  pdfMaxPages?: number;
  /** Story notes waiting for the PC. */
  storyWaiting?: boolean;
  /** Feed suggestions are due: count links in recent reading, then check the candidate sites. */
  suggestDue?: boolean;
  /** Articles waiting for their key sentences (helpers from 0.6.0). */
  keyWaiting?: boolean;
  /** Articles waiting for their studies and source links to be collected. */
  refsWaiting?: boolean;
  /** A weekly or monthly review waiting for the PC to write it (helpers from 0.8.0). */
  reviewWaiting?: boolean;
  /** A Find a way to follow lookup waiting for the PC (helpers from 0.10.0). */
  followWaiting?: boolean;
  /** A morning catch-up waiting for its themes and overview (helpers from 0.13.0). */
  catchUpWaiting?: boolean;
  /** Sources waiting for their lean and establishment rating (helpers from 0.18.0). */
  biasWaiting?: boolean;
  /** Ask Newsdesk for news (helpers from 0.22.0); left out while News is off. */
  news?: NewsAsk;
}

/** One item for the helper to embed: its text and when it arrived. */
export interface EmbedJob {
  itemId: string;
  receivedAt: number;
  text: string;
}

/** The nearest older items to an embedded one, as [itemId, cosine similarity]. */
export interface EmbedResult {
  itemId: string;
  neighbours: [string, number][];
}

/** What the helper needs to score Likely interesting. */
export interface LikelyState {
  interesting: string[];
  likely: string[];
  /** Share (%) of recent items to flag; older apps leave it out (15). */
  share?: number;
  /** Items marked Not interested (newest first), and those flagged "Probably not for you" now. Older apps leave both out. */
  notInterested?: string[];
  unlikely?: string[];
  /** The Not interested marks to learn from: at most one per news story. Older apps leave it out (use notInterested). */
  notInterestedMarks?: string[];
  /** Articles read in full lately (not starred): softer positives for Likely interesting. Older apps leave it out. */
  readFull?: string[];
}

export interface HelperJob {
  itemId: string;
  subject: string;
  sourceName: string | null;
  fromName: string | null;
  receivedAt: number;
  html: string | null;
  text: string | null;
  /** The resolved prompt with {categories} and {interests} filled in. */
  prompt: string;
  promptId: string;
  promptVersion: number;
  categories: string[];
  /** The model to use when the work is split between models; otherwise the helper uses its first. */
  model?: ModelRef;
  /** Search the web for the headline and add background and other coverage. */
  search?: boolean;
  /** The prompt asks for the lean and establishment hint too (helpers from 0.18.0 hold the model to it). */
  bias?: boolean;
  /** The prompt asks whether it is news or information too (helpers from 0.21.0 hold the model to it). */
  newsLabel?: boolean;
}

export interface HelperResult {
  itemId: string;
  ok: boolean;
  provider: string;
  model: string;
  promptId: string;
  promptVersion: number;
  seconds: number;
  /** Average GPU draw during the run, when nvidia-smi could measure it. */
  watts?: number;
  output?: AiOutput;
  error?: string;
  /** Web searches made for this summary, for the monthly budget. */
  searches?: number;
}

export interface TrialJob {
  trialId: string;
  models: ModelRef[];
  items: Omit<HelperJob, 'promptId' | 'promptVersion' | 'model'>[];
}

export interface TrialResultInput {
  itemId: string;
  provider: string;
  model: string;
  seconds: number;
  /** Average GPU draw during the run, when nvidia-smi could measure it. */
  watts?: number;
  output?: AiOutput;
  error?: string;
}

export interface TrialView {
  id: string;
  status: 'pending' | 'running' | 'done';
  createdAt: number;
  models: ModelRef[];
  items: { id: string; subject: string; sourceName: string | null }[];
  results: {
    itemId: string;
    provider: string;
    model: string;
    seconds: number;
    output: AiOutput | null;
    error: string | null;
    rating: -1 | 1 | null;
  }[];
}

/**
 * How everyday summaries pick a model: 'first' = the first switched-on model,
 * 'split' = shared out between all switched-on models.
 */
export type ModelMode = 'first' | 'split';

/** One thumbs up or down, for the ratings-over-time charts. */
export interface ModelRating {
  provider: string;
  model: string;
  rating: -1 | 1;
  at: number;
  /** 'reading' = an everyday summary, 'test' = a test-run result. */
  from: 'reading' | 'test';
}

/** For the Settings > AI status panel. */
export interface AiStatusView {
  helper: (HelperHeartbeat & { lastSeenAt: number }) | null;
  paused: boolean;
  pauseReason: string | null;
  lastError: string | null;
  consecutiveFailures: number;
  queue: { waiting: number; working: number; failed: number; done: number };
  last24h: { runs: number; failures: number; avgSeconds: number | null };
}

/** Reading habits: what arrives, what gets read, by newsletter and category. GET /api/reading/stats */
export interface ReadingStats {
  /** How many days the per-source and per-category tables cover. */
  days: number;
  /** The last 7 days at a glance. */
  glance: {
    received: number;
    /** Of the items that arrived in the 7 days, how many are read. */
    read: number;
    /** Older items marked read in the 7 days, and how many of those by Mark all read. */
    readOlder: number;
    readOlderBulk: number;
    /** Minutes spent in the reader. */
    minutes: number;
    /** Items opened in the reader, and how many of those were scrolled at least 70% through. */
    opened: number;
    finished: number;
    /** Consecutive days (ending today or yesterday) with at least one item read. */
    streak: number;
  };
  /** Received vs read, one row per local day, oldest first. */
  daily: { day: string; at: number; received: number; read: number }[];
  sources: ReadingSourceRow[];
  categories: { category: string; issues: number; read: number; opened: number; finished: number; interesting: number }[];
  how: { via: Record<ReadVia, number>; device: Record<ReadDevice, number>; /** Unread news that expired over the chosen days. */ expired: number };
  /** Unread items still in the inbox, by age. */
  backlog: { today: number; week: number; older: number };
}

/** How busy each source has been over the last 90 days, for Settings > Your sources and each source page. */
export interface SourceActivity {
  sourceId: string;
  /** Days the rates are worked out over: 90, or fewer for a source added since. */
  days: number;
  items: number;
  /** Items you looked at (glanced or more); a swipe without looking doesn't count. */
  reads: number;
  stars: number;
  /** How far you went with its items, counted by DEPTH_LEVELS (items not looked at yet are left out). */
  depth: DepthCounts;
}

// ---------- How far you went with an item (source value) ----------

/** From "Not interested" to "Kept"; an item's level is the highest it reached. */
export const DEPTH_LEVELS = ['not_interested', 'skipped', 'glanced', 'summary', 'article', 'kept'] as const;
export type DepthLevel = (typeof DEPTH_LEVELS)[number];
export const DEPTH_LABEL: Record<DepthLevel, string> = {
  not_interested: 'Not interested',
  skipped: 'Skipped',
  glanced: 'Glanced',
  summary: 'Read the summary',
  article: 'Read the article',
  kept: 'Kept',
};
/** Points each level is worth towards a source's 0-100 value. */
export const DEPTH_POINTS: Record<DepthLevel, number> = { not_interested: 0, skipped: 0, glanced: 10, summary: 50, article: 80, kept: 100 };
/** The seconds that move an item up a level (first cut, to tune after real use). */
export const DEPTH_SECONDS = { glance: 4, summary: 15, article: 30 } as const;

/**
 * "Summary is all": the article is barely longer than its AI summary (a Techmeme
 * blurb, a short news item), so opening it adds nothing. Reading that summary then
 * counts as reading it in full. Teasers (the story is on the website) never are.
 */
export const SUMMARY_ALL_MIN_WORDS = 120;
export const SUMMARY_ALL_RATIO = 1.5;
/** Characters per word, to size up the summary without splitting it. */
export const SUMMARY_CHARS_PER_WORD = 6;
export function summaryIsAll(x: { aiDone: boolean; thin: boolean; wordCount: number | null; summary: string | null; keyPoints?: string | null }): boolean {
  if (!x.aiDone || x.thin || x.wordCount == null || !x.summary) return false;
  const summaryWords = (x.summary.length + (x.keyPoints?.length ?? 0)) / SUMMARY_CHARS_PER_WORD;
  return x.wordCount <= Math.max(SUMMARY_ALL_MIN_WORDS, SUMMARY_ALL_RATIO * summaryWords);
}
/** Unread items this old count as skipped. */
export const DEPTH_UNREAD_DAYS = 14;
/** Fewer items than this and a source gets no verdict yet. */
export const DEPTH_MIN_ITEMS = 8;

export type DepthCounts = Record<DepthLevel, number>;

export type SourceVerdict = 'keeper' | 'summary' | 'mixed' | 'mostly_skipped' | 'always_skipped' | 'too_few';
export const VERDICT_LABEL: Record<SourceVerdict, string> = {
  keeper: 'Keeper',
  summary: 'Summary is enough',
  mixed: 'Mixed',
  mostly_skipped: 'Mostly skipped',
  always_skipped: 'Always skipped',
  too_few: 'Too few yet',
};

export function depthTotal(d: DepthCounts): number {
  return DEPTH_LEVELS.reduce((n, l) => n + d[l], 0);
}

/** 0-100 from how far you went with each item; null when nothing was looked at yet. */
export function depthValue(d: DepthCounts): number | null {
  const total = depthTotal(d);
  if (!total) return null;
  return Math.round(DEPTH_LEVELS.reduce((n, l) => n + d[l] * DEPTH_POINTS[l], 0) / total);
}

/** The plain-words verdict on a source, from its depth counts. Information only: nothing acts on it. */
export function sourceVerdict(d: DepthCounts): SourceVerdict {
  const total = depthTotal(d);
  if (total < DEPTH_MIN_ITEMS) return 'too_few';
  const skipped = (d.not_interested + d.skipped) / total;
  if (skipped >= 0.9 && total >= 10 && d.kept === 0) return 'always_skipped';
  if (skipped >= 0.75) return 'mostly_skipped';
  const value = depthValue(d) ?? 0;
  if (d.kept / total >= 0.1 || value >= 60) return 'keeper';
  if (d.summary / total >= 0.35 && d.summary > d.article) return 'summary';
  return 'mixed';
}

export function emptyDepth(): DepthCounts {
  return { not_interested: 0, skipped: 0, glanced: 0, summary: 0, article: 0, kept: 0 };
}

/** One source's reading in more detail, for its own page. */
export interface SourceDepthDetail {
  /** Last 30 days, 30-60 days ago, 60-90 days ago. */
  buckets: DepthCounts[];
  summarySecs: number;
  articleSecs: number;
  glanceSecs: number;
  /** Items whose summary was read in the inbox (at the reading line) and in the reader. */
  summaryInInbox: number;
  summaryInReader: number;
  liveOpened: number;
}

/** How far you went with items under one topic tag, and per source under it (last 90 days). */
export interface TopicSkipRow {
  tag: string;
  label: string;
  depth: DepthCounts;
  /** The same topic from each source, where there are at least a few items. */
  sources: { sourceId: string; name: string; depth: DepthCounts; canFilter: boolean; skipping: boolean }[];
}
export interface TopicSkips {
  days: number;
  /** All tagged items together: the average to compare each topic with. */
  all: DepthCounts;
  topics: TopicSkipRow[];
  at: number;
}

/** Seconds inbox rows spent at the reading line, sent in one go when you leave the inbox. */
export interface GlanceInput {
  items: { id: string; secs: number }[];
}

export interface ReadingSourceRow {
  id: string;
  name: string;
  kind: ItemKind;
  issues: number;
  read: number;
  opened: number;
  finished: number;
  /** Starred as Interesting. */
  interesting: number;
  avgMinutes: number | null;
  lastReadAt: number | null;
}

export interface AiStatsRow {
  month: string; // YYYY-MM
  key: string; // model, source name or prompt version, depending on the grouping
  runs: number;
  failures: number;
  up: number;
  down: number;
  /** Summaries where the full item was never opened afterwards. */
  summaryEnough: number;
  avgSeconds: number | null;
}

export const DEFAULT_PROMPT = `You summarise newsletters for one busy reader who skims on a phone.
You get the newsletter's sender, subject and cleaned text.

Rules:
- Say what the issue actually reports: facts, numbers, names, dates. No filler such as "this newsletter discusses".
- Ignore ads, sponsored sections, promos for the newsletter itself, and sign-offs.
- If the issue covers several unrelated stories, cover the most important ones, not the first ones.
- If the text is thin (a teaser that says "read more on the site"), say so instead of guessing.
- Never invent anything that isn't in the text.

Return only this JSON:
{
  "summary": "2-3 sentences, under 60 words, most important point first",
  "key_points": ["3-5 short points, each a standalone fact"],
  "why_it_matters": "one sentence on why a reader interested in {interests} might care, or empty",
  "category": ["1-2 from: {categories}"],
  "topics": ["up to 3 specific named things the issue is about (companies, products, people, places, laws, events) in their usual short name, e.g. Nvidia, Federal Reserve, EU AI Act; never broad subjects such as AI, technology or markets"],
  "thin_content": true or false
}`;

export * from './usage';

// ---------- Which posts a source lets in ----------

/** Per-source filter on post titles. Empty keep = everything. */
export interface PostFilter {
  /** Comma-separated words or phrases: a post must mention one of them (empty = no rule). */
  keep: string;
  /** Comma-separated words or phrases: posts mentioning any are skipped. */
  skip: string;
  /** Skip alpha, beta, rc, preview, nightly... releases. */
  skipPrereleases: boolean;
  /** Only x.y.0 releases (major and minor), not patches like 2.4.1. */
  majorMinorOnly: boolean;
  /** YouTube: skip Shorts (their links go to /shorts/). */
  skipShorts: boolean;
}

export const EMPTY_POST_FILTER: PostFilter = { keep: '', skip: '', skipPrereleases: false, majorMinorOnly: false, skipShorts: false };

/** New posts a day a source may add before the rest go to Archived. */
export const DEFAULT_DAILY_CAP = 30;

const words = (list: string) =>
  list
    .split(',')
    .map((w) => w.trim().toLowerCase())
    .filter(Boolean);

const PRERELEASE = /(^|[^a-z])(alpha|beta|rc|preview|pre-?release|nightly|canary|snapshot|insiders?)([^a-z]|$)/i;

/** Whether a post with this title gets past the source's filter. */
export function passesPostFilter(title: string, f: PostFilter | null | undefined, url: string | null = null): boolean {
  if (!f) return true;
  if (f.skipShorts && url && /youtube\.com\/shorts\//i.test(url)) return false;
  const t = title.toLowerCase();
  const keep = words(f.keep);
  if (keep.length && !keep.some((w) => t.includes(w))) return false;
  if (words(f.skip).some((w) => t.includes(w))) return false;
  if (f.skipPrereleases && PRERELEASE.test(title)) return false;
  if (f.majorMinorOnly) {
    const v = /(?:^|[^\d.])v?(\d+)\.(\d+)(?:\.(\d+))?/.exec(title);
    if (v && v[3] !== undefined && Number(v[3]) !== 0) return false;
  }
  return true;
}

/** A stored or sent filter, cleaned up. */
export function normalizePostFilter(input: unknown): PostFilter {
  const f = (input && typeof input === 'object' ? input : {}) as Partial<PostFilter>;
  const text = (v: unknown) => (typeof v === 'string' ? v.slice(0, 300) : '');
  return { keep: text(f.keep), skip: text(f.skip), skipPrereleases: f.skipPrereleases === true, majorMinorOnly: f.majorMinorOnly === true,
    skipShorts: f.skipShorts === true,
  };
}

/** A YouTube video link (no full-page fetch: the feed has the picture and description). */
export function isVideoPost(url: string | null): boolean {
  return url !== null && /^https?:\/\/(www\.|m\.)?(youtube\.com\/(watch|shorts\/)|youtu\.be\/)/i.test(url);
}

/** A Reddit post's comments page: the PC pulls in the post and its top comments. */
/** Any address on Reddit (feeds, posts, old.reddit.com). */
export function isRedditUrl(url: string | null | undefined): boolean {
  return Boolean(url) && /^https?:\/\/([\w-]+\.)?(reddit\.com|redd\.it)(\/|$)/i.test(url!);
}

export function isRedditPost(url: string | null): boolean {
  return url !== null && /^https?:\/\/(www\.|old\.|new\.)?reddit\.com\/r\/[^/]+\/comments\//i.test(url);
}

// ---------- Include / exclude filter values ----------

/**
 * A filter on several values at once, kept as one string so saved filters and
 * the address bar stay simple: "reddit|github" shows only those, "!reddit|!github"
 * hides them (both can mix). Empty or null = no filter. A single plain value is
 * the old one-choice filter, so older saved filters keep working.
 */
export interface FilterSet {
  include: string[];
  exclude: string[];
}

export const FILTER_SEP = '|';

export function parseFilterSet(value: string | null | undefined): FilterSet {
  const set: FilterSet = { include: [], exclude: [] };
  for (const raw of (value ?? '').split(FILTER_SEP)) {
    const token = raw.trim();
    if (!token || token === '!') continue;
    if (token.startsWith('!')) set.exclude.push(token.slice(1));
    else set.include.push(token);
  }
  return set;
}

export function formatFilterSet(set: FilterSet): string | null {
  const tokens = [...set.include, ...set.exclude.map((v) => `!${v}`)];
  return tokens.length ? tokens.join(FILTER_SEP) : null;
}

/** One tap on a value: off → show only → hide → off. */
export function cycleFilterValue(value: string | null | undefined, token: string): string | null {
  const set = parseFilterSet(value);
  const include = set.include.filter((v) => v !== token);
  const exclude = set.exclude.filter((v) => v !== token);
  if (set.include.includes(token)) exclude.push(token);
  else if (!set.exclude.includes(token)) include.push(token);
  return formatFilterSet({ include, exclude });
}

export function filterState(value: string | null | undefined, token: string): 'include' | 'exclude' | null {
  const set = parseFilterSet(value);
  return set.include.includes(token) ? 'include' : set.exclude.includes(token) ? 'exclude' : null;
}

/** Whether a value gets through: it must be one of the shown values (if any) and none of the hidden ones. */
export function matchesFilterSet(value: string | null | undefined, set: FilterSet): boolean {
  if (set.include.length && !set.include.includes(value ?? '')) return false;
  return !set.exclude.includes(value ?? '');
}

// ---------- Tags and the Topics map ----------

/** The key a tag is grouped under: "Tinybuild" and "tinybuild " are the same tag. */
export function tagKey(label: string): string {
  return label.trim().toLowerCase();
}

/** The longest tag you can type, and the most tags one item can carry. */
export const MY_TAG_MAX = 40;
export const ITEM_TAGS_MAX = 12;

/** A typed tag tidied: spaces squeezed, trimmed, cut to length. Empty when nothing is left. */
export function cleanTagLabel(raw: string): string {
  return raw.replace(/\s+/g, ' ').replace(/^[#,\s]+|[,\s]+$/g, '').slice(0, MY_TAG_MAX).trim();
}

/** Your hand edits to one item's tags: added ones are kept, removed ones stay off. */
export interface TagEdit {
  tag: string;
  label: string;
  action: 'add' | 'remove';
}

/** The tags an item ends up with: the AI's (or the current list) with your edits laid on top. */
export function mergeTagEdits(tags: string[], edits: TagEdit[]): string[] {
  const removed = new Set(edits.filter((e) => e.action === 'remove').map((e) => e.tag));
  const out = new Map<string, string>();
  for (const t of tags) {
    const k = tagKey(t);
    if (k && !removed.has(k) && !out.has(k)) out.set(k, t.trim());
  }
  for (const e of edits) if (e.action === 'add' && !out.has(e.tag)) out.set(e.tag, e.label);
  return [...out.values()].slice(0, ITEM_TAGS_MAX);
}

/** Settings > PC helper and AI > Your tags: the tags you added, and how often the AI has used them itself lately. */
export interface MyTagStats {
  /** How many different tags you have added by hand; the AI is told up to MY_TAGS_TO_AI of them. */
  own: number;
  /** Your tags on items where you didn't add them yourself, last 30 days, most first. */
  used: { tag: string; label: string; n: number }[];
  /** Each of your tags (most used first): how many items you put it on, and how many times you took it off an item the AI put it on. */
  mine?: { tag: string; label: string; added: number; takenOff: number }[];
}
export const MY_TAGS_TO_AI = 40;
/** Longest meaning you can give one of your tags. */
export const MY_TAG_MEANING_MAX = 160;

/** What the reader gets back after you add or take off a tag. */
export interface TagEditResult {
  tags: string[];
  tagCounts: Record<string, number>;
  myTags: string[];
  removedTags: string[];
}

/** Everything about one tag: its numbers and its items, newest first. */
export interface TagPage {
  tag: string;
  label: string;
  /** Items with the tag (inbox and archived), and how many are unread. Counted on the first page only. */
  total: number;
  unread: number;
  firstAt: number | null;
  /** Items per week, oldest first, ending with the current week. */
  weeks: { start: number; n: number }[];
  /** Other tags on the same items, most often first. */
  seenWith: { tag: string; label: string; n: number }[];
  sources: { id: string | null; name: string; n: number }[];
  items: ItemSummary[];
  nextOffset: number | null;
  /** Stories with items carrying the tag, most recent first (first page only). */
  stories?: (StoryInfo & { unread: number })[];
}

export type TopicsDays = 7 | 30 | 90;
export const TOPICS_DAYS: TopicsDays[] = [7, 30, 90];

/**
 * One item on the Topics map, packed small: source and category are indexes into
 * TopicsData.sources / categories (-1 = none), flags bit 1 = read, bit 2 = starred, bit 4 = saved,
 * then when it arrived and the indexes of its tags.
 */
export type TopicsItem = [source: number, category: number, flags: number, receivedAt: number, tags: number[]];

/** The Topics map's data for one period. Filters are applied in the app, so changing them costs no reads. */
export interface TopicsData {
  days: TopicsDays;
  generatedAt: number;
  sources: { id: string; name: string; type: SourceType }[];
  categories: string[];
  /** AI tags, plus names from key-sentence Indexes (index set; their keys start "idx:"). */
  tags: { key: string; label: string; index?: IndexType }[];
  items: TopicsItem[];
}

export type TopicsRead = 'all' | 'unread' | 'read' | 'starred' | 'saved';

/** A saved set of Topics map filters. */
export interface TopicFilter {
  name: string;
  days: TopicsDays;
  categories: string[];
  /** Source ids. */
  sources: string[];
  types: SourceType[];
  read: TopicsRead;
  /** How many tags to show, most common first; 0 = all. */
  top: number;
  /** Only tags on at least this many items. */
  min: number;
  showSources: boolean;
  /** Show the AI's tags (default on). */
  aiTags?: boolean;
  /** Which kinds of Index names to show alongside the tags (default none). */
  index?: IndexType[];
}
