import {
  DEFAULT_CATCH_UP,
  DEFAULT_BRING_BACK,
  BRING_BACK_SAVED_CHOICES,
  BRING_BACK_STARRED_CHOICES,
  type BringBackSettings,
  type CatchUpSettings,
  DEFAULT_SETTINGS,
  DEFAULT_EXPIRY,
  EXPIRY_DAYS_CHOICES,
  DEFAULT_NEWS,
  NEWS_STORIES_CHOICES,
  type NewsSettings,
  type ExpiryDays,
  type ExpirySettings,
  INDEX_TYPES,
  type IndexType,
  DEFAULT_SKIP_SITES,
  siteName,
  SOURCE_TYPES,
  formatFilterSet,
  parseFilterSet,
  FILE_FILTERS,
  type AppSettings,
  type ReviewSettings,
  REVIEW_CHART_WEEKS,
  REVIEW_PARTS,
  MAX_REVIEW_SEARCHES,
  TOPICS_DAYS,
  type SavedFilter,
  type SourceType,
  type SummaryKind,
  type TopicFilter,
  type StorySettings,
  type TuningSettings,
  DEFAULT_TUNING,
  AI_MAX_CHARS_CHOICES,
  PDF_PAGES_CHOICES,
  LIKELY_SHARE_CHOICES,
  STORY_DAYS_CHOICES,
  LONG_SWIPE_DEFAULT,
  LONG_SWIPE_MAX,
  LONG_SWIPE_MIN,
  SHORT_SWIPE_DEFAULT,
  SHORT_SWIPE_MAX,
  SHORT_SWIPE_MIN,
  SWIPE_GAP,
  type SwipeDistances,
  MY_TAG_MEANING_MAX,
  MY_TAGS_TO_AI,
  tagKey,
} from '@newsletterapp/shared';
import type { Env } from './env';
import { now } from './ids';

const KEY = 'app';

/** App settings with defaults filled in for anything never saved. */
export async function loadSettings(env: Env): Promise<AppSettings> {
  const row = await env.DB.prepare('SELECT value FROM settings WHERE key = ?').bind(KEY).first<{ value: string }>();
  if (!row) return structuredClone(DEFAULT_SETTINGS);
  try {
    return normalizeSettings(JSON.parse(row.value) as Partial<AppSettings>);
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
}

export async function saveSettings(env: Env, settings: AppSettings): Promise<void> {
  await env.DB.prepare(
    'INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET value = ?2, updated_at = ?3',
  )
    .bind(KEY, JSON.stringify(settings), now())
    .run();
}

function isTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return tz.length <= 64;
  } catch {
    return false;
  }
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** Validates untrusted input (a PUT body or a stored value) into a full settings object. */
export function normalizeSettings(input: Partial<AppSettings>, base: AppSettings = DEFAULT_SETTINGS): AppSettings {
  const categories = Array.isArray(input.categories)
    ? [...new Set(input.categories.map((c) => str(c, 40)).filter(Boolean))].slice(0, 40)
    : base.categories;
  const keywordRules = Array.isArray(input.keywordRules)
    ? input.keywordRules
        .map((r) => ({ match: str(r?.match, 200), category: str(r?.category, 40) }))
        .filter((r) => r.match && r.category)
        .slice(0, 100)
    : base.keywordRules;
  const aiByKind = { ...base.aiByKind };
  if (input.aiByKind && typeof input.aiByKind === 'object') {
    for (const kind of Object.keys(aiByKind) as SummaryKind[]) {
      const v = input.aiByKind[kind];
      if (typeof v === 'boolean') aiByKind[kind] = v;
    }
  }
  const aiOffCategories = Array.isArray(input.aiOffCategories)
    ? [...new Set(input.aiOffCategories.map((c) => str(c, 40)).filter(Boolean))].slice(0, 40)
    : (base.aiOffCategories ?? []);
  const interests = typeof input.interests === 'string' ? str(input.interests, 300) : base.interests;
  const timezone = typeof input.timezone === 'string' && isTimezone(input.timezone) ? input.timezone : base.timezone;
  const reviews = normalizeReviews(input.reviews, base.reviews ?? DEFAULT_SETTINGS.reviews);
  const cleanTypes = (v: string) => {
    const set = parseFilterSet(v);
    const ok = (t: string) => (SOURCE_TYPES as string[]).includes(t) || (FILE_FILTERS as readonly string[]).includes(t);
    return formatFilterSet({ include: set.include.filter(ok), exclude: set.exclude.filter(ok) });
  };
  const savedFilters: SavedFilter[] = Array.isArray(input.savedFilters)
    ? input.savedFilters
        .map((f) => ({
          name: str(f?.name, 40),
          view: (['inbox', 'unread', 'saved', 'interesting', 'likely', 'unlikely', 'adverts', 'archived'] as const).find((v) => v === f?.view) ?? 'inbox',
          sort: (['newest', 'oldest', 'top', 'key'] as const).find((v) => v === f?.sort) ?? 'newest',
          source: typeof f?.source === 'string' ? f.source.slice(0, 2000) || null : null,
          category: typeof f?.category === 'string' ? str(f.category, 400) || null : null,
          kind: typeof f?.kind === 'string' ? cleanTypes(f.kind) : null,
        }))
        .filter((f) => f.name)
        .slice(0, 20)
    : base.savedFilters;
  const pcSkipSites = Array.isArray(input.pcSkipSites)
    ? [...new Set(input.pcSkipSites.map((x) => siteName(str(x, 200))).filter(Boolean))].slice(0, 60)
    : (base.pcSkipSites ?? [...DEFAULT_SKIP_SITES]);
  const pcPassSites = Array.isArray(input.pcPassSites)
    ? [...new Set(input.pcPassSites.map((x) => siteName(str(x, 200))).filter(Boolean))].slice(0, 40)
    : (base.pcPassSites ?? []);
  const pcSkipAllowCategories = Array.isArray(input.pcSkipAllowCategories)
    ? [...new Set(input.pcSkipAllowCategories.map((c) => str(c, 40)).filter(Boolean))].slice(0, 40)
    : (base.pcSkipAllowCategories ?? []);
  const strs = (v: unknown, max: number, len: number) =>
    Array.isArray(v) ? [...new Set(v.map((x) => str(x, len)).filter(Boolean))].slice(0, max) : [];
  const topicFilters: TopicFilter[] = Array.isArray(input.topicFilters)
    ? input.topicFilters
        .map((f) => ({
          name: str(f?.name, 40),
          days: TOPICS_DAYS.find((d) => d === Number(f?.days)) ?? 30,
          categories: strs(f?.categories, 40, 40),
          sources: strs(f?.sources, 100, 64),
          types: strs(f?.types, 10, 20).filter((t): t is SourceType => (SOURCE_TYPES as string[]).includes(t)),
          read: (['all', 'unread', 'read', 'starred', 'saved'] as const).find((v) => v === f?.read) ?? 'all',
          top: Math.min(Math.max(Math.round(Number(f?.top) || 0), 0), 200),
          min: Math.min(Math.max(Math.round(Number(f?.min) || 1), 1), 100),
          showSources: f?.showSources !== false,
          aiTags: f?.aiTags !== false,
          index: strs(f?.index, 4, 10).filter((t): t is IndexType => (INDEX_TYPES as readonly string[]).includes(t)),
        }))
        .filter((f) => f.name)
        .slice(0, 20)
    : (base.topicFilters ?? []);
  const st = (input.stories && typeof input.stories === 'object' ? input.stories : {}) as Partial<StorySettings>;
  const bs = base.stories ?? DEFAULT_SETTINGS.stories;
  const stories: StorySettings = {
    notes: typeof st.notes === 'boolean' ? st.notes : bs.notes,
    groupSameNews: typeof st.groupSameNews === 'boolean' ? st.groupSameNews : bs.groupSameNews,
    autoSummaries: typeof st.autoSummaries === 'boolean' ? st.autoSummaries : (bs.autoSummaries ?? false),
    match: st.match === 'loose' || st.match === 'normal' || st.match === 'strict' ? st.match : bs.match,
    categories:
      st.categories && typeof st.categories === 'object'
        ? Object.fromEntries(
            Object.entries(st.categories)
              .map(([k, v]) => [str(k, 40), v] as const)
              .filter(([k, v]) => k && (v === 'strict' || v === 'off'))
              .slice(0, 40),
          )
        : (bs.categories ?? {}),
    joinDays: oneOf(st.joinDays, STORY_DAYS_CHOICES, bs.joinDays ?? 30),
  };
  const tu = (input.tuning && typeof input.tuning === 'object' ? input.tuning : {}) as Partial<TuningSettings>;
  const bt = base.tuning ?? DEFAULT_TUNING;
  const tuning: TuningSettings = {
    aiMaxChars: oneOf(tu.aiMaxChars, AI_MAX_CHARS_CHOICES, bt.aiMaxChars),
    pdfMaxPages: oneOf(tu.pdfMaxPages, PDF_PAGES_CHOICES, bt.pdfMaxPages),
    likelyShare: oneOf(tu.likelyShare, LIKELY_SHARE_CHOICES, bt.likelyShare),
    topLean: tu.topLean === 'newest' || tu.topLean === 'balanced' || tu.topLean === 'favourites' ? tu.topLean : bt.topLean,
    hideUnlikely: typeof tu.hideUnlikely === 'boolean' ? tu.hideUnlikely : (bt.hideUnlikely ?? false),
  };
  const ex = (input.expiry && typeof input.expiry === 'object' ? input.expiry : {}) as Partial<ExpirySettings>;
  const exBase = base.expiry ?? DEFAULT_EXPIRY;
  const nw = (input.news && typeof input.news === 'object' ? input.news : {}) as Partial<NewsSettings>;
  const nwBase = base.news ?? DEFAULT_NEWS;
  const nwBool = (k: Exclude<keyof NewsSettings, 'stories'>) => (typeof nw[k] === 'boolean' ? nw[k] : (nwBase[k] ?? DEFAULT_NEWS[k]));
  const bb = (input.bringBack && typeof input.bringBack === 'object' ? input.bringBack : {}) as Partial<BringBackSettings>;
  const bbBase = base.bringBack ?? DEFAULT_BRING_BACK;
  // Plain email addresses only, lower-case, no duplicates.
  const saveSenders = Array.isArray(input.saveSenders)
    ? [...new Set(input.saveSenders.map((x) => str(x, 200).toLowerCase()).filter((x) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x)))].slice(0, 20)
    : (base.saveSenders ?? []);
  return {
    categories,
    keywordRules,
    aiByKind,
    aiOffCategories,
    interests,
    timezone,
    reviews,
    savedFilters,
    pcSkipSites,
    pcSkipAllowCategories,
    pcPassSites,
    topicFilters,
    stories,
    saveSenders,
    tuning,
    adverts: input.adverts === 'move' || input.adverts === 'label' || input.adverts === 'off' ? input.adverts : (base.adverts ?? 'move'),
    myTagsToAi: typeof input.myTagsToAi === 'boolean' ? input.myTagsToAi : (base.myTagsToAi ?? true),
    myTagMeanings: input.myTagMeanings === undefined ? (base.myTagMeanings ?? {}) : normalizeTagMeanings(input.myTagMeanings),
    swipe: input.swipe === undefined ? (base.swipe ?? null) : normalizeSwipe(input.swipe),
    bringBack: {
      savedDays: oneOf(bb.savedDays, BRING_BACK_SAVED_CHOICES, bbBase.savedDays),
      starredDays: oneOf(bb.starredDays, BRING_BACK_STARRED_CHOICES, bbBase.starredDays),
    },
    expiry: {
      mode: ex.mode === 'off' || ex.mode === 'practice' || ex.mode === 'on' ? ex.mode : exBase.mode,
      days: oneOf(ex.days, EXPIRY_DAYS_CHOICES, exBase.days) as ExpiryDays,
      headsUp: typeof ex.headsUp === 'boolean' ? ex.headsUp : exBase.headsUp,
    },
    news: {
      on: nwBool('on'),
      extras: nwBool('extras'),
      stories: oneOf(nw.stories, NEWS_STORIES_CHOICES, nwBase.stories),
      home: nwBool('home'),
      forYou: nwBool('forYou'),
      trends: nwBool('trends'),
      lists: nwBool('lists'),
      markets: nwBool('markets'),
    },
  };
}

/** Tag meanings from untrusted input: tag key -> one trimmed line, empty ones dropped, at most MY_TAGS_TO_AI. */
export function normalizeTagMeanings(input: unknown): Record<string, string> {
  if (!input || typeof input !== 'object') return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    const key = tagKey(String(k));
    const text = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, MY_TAG_MEANING_MAX) : '';
    if (key && text) out[key] = text;
    if (Object.keys(out).length >= MY_TAGS_TO_AI) break;
  }
  return out;
}

/** Swipe distances from untrusted input: whole px inside the slider ranges, long at least SWIPE_GAP past short; null = defaults. */
export function normalizeSwipe(input: unknown): SwipeDistances | null {
  if (!input || typeof input !== 'object') return null;
  const r = input as Partial<SwipeDistances>;
  const clamp = (v: unknown, lo: number, hi: number, fallback: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.round(Math.min(hi, Math.max(lo, n))) : fallback;
  };
  const shortPx = clamp(r.shortPx, SHORT_SWIPE_MIN, SHORT_SWIPE_MAX, SHORT_SWIPE_DEFAULT);
  const longPx = Math.max(clamp(r.longPx, LONG_SWIPE_MIN, LONG_SWIPE_MAX, LONG_SWIPE_DEFAULT), shortPx + SWIPE_GAP);
  return { shortPx, longPx };
}

/** The value if it is one of the choices, else the fallback. */
function oneOf(v: unknown, choices: readonly number[], fallback: number): number {
  const n = Number(v);
  return choices.includes(n) ? n : fallback;
}

const int = (v: unknown, lo: number, hi: number, fallback: number) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= lo && n <= hi ? n : fallback;
};

/** Settings > Reviews, from untrusted input. */
export function normalizeReviews(input: unknown, base: ReviewSettings): ReviewSettings {
  const r = (input && typeof input === 'object' ? input : {}) as Partial<ReviewSettings>;
  const parts = new Set(REVIEW_PARTS.map((p) => p.part));
  return {
    weekly: typeof r.weekly === 'boolean' ? r.weekly : base.weekly,
    monthly: typeof r.monthly === 'boolean' ? r.monthly : base.monthly,
    weekDay: int(r.weekDay, 0, 6, base.weekDay),
    hour: int(r.hour, 0, 23, base.hour),
    weeklySearches: int(r.weeklySearches, 0, MAX_REVIEW_SEARCHES, base.weeklySearches),
    monthlySearches: int(r.monthlySearches, 0, MAX_REVIEW_SEARCHES, base.monthlySearches),
    chartWeeks: REVIEW_CHART_WEEKS.find((w) => w === Number(r.chartWeeks)) ?? base.chartWeeks,
    topStories: int(r.topStories, 1, 10, base.topStories),
    skipParts: Array.isArray(r.skipParts) ? [...new Set(r.skipParts.filter((p) => parts.has(p)))] : base.skipParts,
    skipCategories: Array.isArray(r.skipCategories)
      ? [...new Set(r.skipCategories.map((c) => str(c, 40)).filter(Boolean))].slice(0, 40)
      : base.skipCategories,
    doneMarksRead: typeof r.doneMarksRead === 'boolean' ? r.doneMarksRead : base.doneMarksRead,
    inInbox: typeof r.inInbox === 'boolean' ? r.inInbox : base.inInbox,
    catchUp: normalizeCatchUp(r.catchUp, base.catchUp ?? DEFAULT_CATCH_UP),
  };
}

export function normalizeCatchUp(input: unknown, base: CatchUpSettings): CatchUpSettings {
  const c = (input && typeof input === 'object' ? input : {}) as Partial<CatchUpSettings>;
  const bool = (v: unknown, b: boolean) => (typeof v === 'boolean' ? v : b);
  return {
    on: bool(c.on, base.on),
    hour: int(c.hour, 0, 23, base.hour),
    minNew: int(c.minNew, 5, 500, base.minNew),
    afterBreak: int(c.afterBreak, 0, 500, base.afterBreak),
    breakHours: int(c.breakHours, 2, 48, base.breakHours),
    banner: bool(c.banner, base.banner),
    startLevel: c.startLevel === 1 || c.startLevel === 2 || c.startLevel === 3 ? c.startLevel : base.startLevel,
    skipPile: bool(c.skipPile, base.skipPile),
  };
}
