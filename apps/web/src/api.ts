import type {
  BalanceDays,
  BalanceStats,
  BiasMap,
  BiasSettings,
  ItemBiasHint,
  SourceBiasDetail,
  SourceBiasInput,
  MyTagStats,
  TagEditResult,
  AppLogView,
  ProblemsView,
  Counts,
  FollowCandidate,
  FollowLookup,
  FollowLookupListItem,
  FollowThing,
  StatusIncidentPage,
  BreachInfo,
  SecurityBreach,
  SecurityBreachPage,
  SecurityMailPage,
  SecuritySettings,
  SecuritySettingsView,
  SecurityView,
  StatusSettings,
  StatusSettingsView,
  StatusView,
  FetchPageStatus,
  SavePageResult,
  SearchResponse,
  TagList,
  TagPage,
  TopicsData,
  SourceActivity,
  SourceDepthDetail,
  TopicSkips,
  GlanceInput,
  Address,
  AddressMonth,
  AskPreset,
  AskPresetInput,
  BulkReadInput,
  FreeAskList,
  Highlight,
  HighlightAnchor,
  HighlightList,
  HighlightListQuery,
  HighlightStats,
  ItemHighlights,
  ItemKeySentences,
  ItemReferences,
  KeyStats,
  KeyUseEvent,
  LinkDetail,
  LinkSummary,
  StudyDetail,
  StudySummary,
  KeyFixInput,
  KeyMark,
  KeySentenceSettings,
  NewAskInput,
  NewFreeAskInput,
  NewAskResult,
  WebSearchSettings,
  WebSearchView,
  PcOffMode,
  Review,
  ReviewKind,
  ReviewListItem,
  CatchUp,
  CatchUpFirst,
  CatchUpBanner,
  CatchUpListItem,
  CatchUpThemeRef,
  ReviewQuality,
  CategorySuggestion,
  ReviewFinding,
  DiscoverResult,
  ItemKind,
  NewSourceInput,
  NewSourceResult,
  OpmlImportResult,
  StoryBanner,
  StoryList,
  StoryNear,
  StoryOverview,
  StoryPage,
  StoryStats,
  UnsubscribeResult,
  AiStatsRow,
  AiStatusView,
  AiBacklogView,
  AiUsageSettings,
  AiUsageView,
  AppSettings,
  SaveAddressInfo,
  PcHoldsView,
  ModelInfo,
  ModelMode,
  ModelRating,
  ModelRef,
  PromptInfo,
  PromptScope,
  TrialView,
  ItemBody,
  ItemListResponse,
  ItemSort,
  ItemSummary,
  BackAgainEntry,
  BringBack,
  ExpiredList,
  ExpiringTonight,
  ExpiryAction,
  ExpiryOverview,
  ItemView,
  Me,
  ReadingEventInput,
  ReadingStats,
  Sender,
  SenderStatus,
  Source,
  SourceUpdate,
  NewsState,
  NewsView,
  SuggestLearntPage,
  SuggestionList,
} from '@newsletterapp/shared';

export class ApiError extends Error {
  constructor(
    message: string,
    /** 0 = no answer at all. */
    public status: number,
    /** The server's own word for it: 'signin', 'account', 'setup', 'busy' or 'offline'. */
    public code: string | null = null,
  ) {
    super(message);
  }
}

/** Fired on window when Cloudflare Access wants a fresh sign-in; App shows a "Sign in again" bar. */
export const SIGNIN_NEEDED = 'reader:signin-needed';

/** Full-page trip through Access's login, back to where the person was. */
export function signInAgain() {
  window.location.href = `/api/signin?to=${encodeURIComponent(window.location.pathname + window.location.search)}`;
}

const signinNeeded = () => window.dispatchEvent(new Event(SIGNIN_NEEDED));

// The service worker shows a saved copy when it can, so it says separately that the sign-in has run out.
navigator.serviceWorker?.addEventListener('message', (e: MessageEvent) => {
  if ((e.data as { type?: string } | null)?.type === SIGNIN_NEEDED) signinNeeded();
});

/**
 * fetch, for the app's own API. When the sign-in has run out, Cloudflare Access answers any call
 * with a redirect to its login page on another site. Following it only gives a vague network
 * error, so redirects are not followed: one here can only mean "sign in again".
 */
async function appFetch(path: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(path, { ...init, redirect: 'manual' });
  if (res.type === 'opaqueredirect') {
    signinNeeded();
    throw new ApiError('Your sign-in has run out. Sign in again to carry on.', 401, 'signin');
  }
  return res;
}

/** Sends something nobody waits for (reading time); keepalive so it survives leaving the page. */
function sendQuietly(path: string, body: unknown) {
  void appFetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    keepalive: true,
  }).catch(() => undefined);
}

/** Who is signed in, kept on this device so the app still opens with no connection. */
const ME_KEY = 'me';

export function rememberMe(me: Me) {
  try {
    localStorage.setItem(ME_KEY, JSON.stringify(me));
  } catch {
    // Storage unavailable: the app just needs a connection to open.
  }
}

export function rememberedMe(): Me | null {
  try {
    const me = JSON.parse(localStorage.getItem(ME_KEY) ?? 'null') as Me | null;
    return me && typeof me.email === 'string' ? me : null;
  } catch {
    return null;
  }
}

/** Signs out of Cloudflare Access, after removing the articles and lists saved on this device. */
export async function signOut() {
  // With no connection the sign-out page can't open either, so nothing is removed.
  if (navigator.onLine) {
    try {
      localStorage.removeItem(ME_KEY);
      if ('caches' in window) await Promise.all(['api', 'item-bodies'].map((name) => caches.delete(name)));
    } catch {
      // Still sign out.
    }
  }
  window.location.href = '/cdn-cgi/access/logout';
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await appFetch(path, {
      ...init,
      headers: { Accept: 'application/json', ...(init?.body ? { 'Content-Type': 'application/json' } : {}), ...init?.headers },
    });
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(navigator.onLine ? "Couldn't reach the app. The connection may have dropped." : "You're offline.", 0, 'offline');
  }
  if (!res.ok) {
    let message = res.statusText;
    let code: string | null = null;
    try {
      const body = (await res.json()) as { error?: string; code?: string };
      if (body.error) message = body.error;
      code = body.code ?? null;
      if (code === 'signin') signinNeeded();
    } catch {
      // not JSON
    }
    throw new ApiError(message, res.status, code);
  }
  return (await res.json()) as T;
}

const get = <T>(path: string) => request<T>(path);
const put = <T>(path: string, body: unknown) => request<T>(path, { method: 'PUT', body: JSON.stringify(body) });
const post = <T>(path: string, body?: unknown) =>
  request<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });

export const api = {
  me: () => get<Me>('/api/me'),
  counts: () => get<Counts>('/api/counts'),

  // Security alerts (Have I Been Pwned)
  security: () => get<SecurityView>('/api/security'),
  securityCheck: () => post<SecurityView>('/api/security/check'),
  securityBreach: (name: string) => get<SecurityBreachPage>(`/api/security/breaches/${encodeURIComponent(name)}`),
  updateSecurityBreach: (name: string, patch: { state?: 'open' | 'handled'; todoDone?: string[] }) =>
    put<SecurityBreach>(`/api/security/breaches/${encodeURIComponent(name)}`, patch),
  removeSecurityBreach: (name: string) => request<{ ok: true }>(`/api/security/breaches/${encodeURIComponent(name)}`, { method: 'DELETE' }),
  securityMail: (id: string) => get<SecurityMailPage>(`/api/security/mail/${encodeURIComponent(id)}`),
  useSecurityMail: (id: string) => post<SecurityView>(`/api/security/mail/${encodeURIComponent(id)}/use`),
  removeSecurityMail: (id: string) => request<SecurityView>(`/api/security/mail/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  securitySettings: () => get<SecuritySettingsView>('/api/security/settings'),
  saveSecuritySettings: (patch: Partial<SecuritySettings>) => put<SecuritySettingsView>('/api/security/settings', patch),
  /** HIBP's public list of every breach (raw, PascalCase). */
  securityCatalogue: () => get<unknown[]>('/api/security/catalogue'),
  addPastBreaches: (body: { address: string; person: string; handled: boolean; breaches: BreachInfo[] }) =>
    post<{ added: number; view: SecurityView }>('/api/security/past', body),

  // App problems and the app's log (top of System status)
  problems: () => get<ProblemsView>('/api/problems'),
  hideProblem: (key: string, hidden: boolean) => put<ProblemsView>('/api/problems/hidden', { key, hidden }),
  appLog: (q: { before?: number | null; level?: string; source?: string; site?: string; origin?: string }) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v) p.set(k, String(v));
    return get<AppLogView>(`/api/log?${p.toString()}`);
  },
  // System status (service status pages)
  status: () => get<StatusView>('/api/status'),
  statusCheck: () => post<StatusView>('/api/status/check'),
  statusIncident: (id: string) => get<StatusIncidentPage>(`/api/status/incidents/${encodeURIComponent(id)}`),
  statusSettings: () => get<StatusSettingsView>('/api/status/settings'),
  saveStatusSettings: (patch: Partial<StatusSettings>) => put<StatusSettingsView>('/api/status/settings', patch),
  updateStatusService: (id: string, patch: { enabled?: boolean; only?: string[]; name?: string }) =>
    put<StatusSettingsView>(`/api/status/services/${encodeURIComponent(id)}`, patch),
  addStatusService: (name: string, url: string) => post<StatusSettingsView>('/api/status/services', { name, url }),
  removeStatusService: (id: string) => request<StatusSettingsView>(`/api/status/services/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  listItems: (params: {
    view: ItemView;
    sort: ItemSort;
    source?: string | null;
    category?: string | null;
    kind?: string | null;
    cursor?: string | null;
    /** Include each row's key sentences. */
    keys?: boolean;
    /** Page size (server default 50, at most 200). */
    limit?: number;
    /** The source's lean ("left|centre") and establishment ("pro"). */
    lean?: string | null;
    estab?: string | null;
    /** Key sort: make a new short list rather than show the one from the last hour. */
    fresh?: boolean;
  }) => {
    const q = new URLSearchParams({ view: params.view, sort: params.sort });
    if (params.fresh && params.sort === 'key') q.set('fresh', '1');
    if (params.limit) q.set('limit', String(params.limit));
    if (params.keys) q.set('keys', '1');
    if (params.kind) q.set('kind', params.kind);
    if (params.source) q.set('source', params.source);
    if (params.category) q.set('category', params.category);
    if (params.lean) q.set('lean', params.lean);
    if (params.estab) q.set('estab', params.estab);
    if (params.cursor) q.set('cursor', params.cursor);
    return get<ItemListResponse>(`/api/items?${q}`);
  },
  item: (id: string) => get<ItemSummary>(`/api/items/${id}`),
  // A replaced copy has its own address (?v=), so the week-long cache never serves the old one.
  itemBody: (id: string, version = 0) => get<ItemBody>(`/api/items/${id}/body${version ? `?v=${version}` : ''}`),
  /** Add ({ add }) or take off ({ remove }) one of an item's tags by hand. */
  editTag: (id: string, edit: { add: string } | { remove: string }) => post<TagEditResult>(`/api/items/${id}/tags`, edit),
  /** Your say on adverts: true marks it one, false says it isn't (the AI never flags it again). */
  /** Bring back later: set or change the date (ms), or null for "don't bring this one back". */
  setBringBack: (id: string, dueAt: number | null) => put<{ bringBack: BringBack | null }>(`/api/items/${id}/bring-back`, { dueAt }),
  /** Saved and starred articles that are due back (the inbox's Back again strip). */
  backAgain: () => get<{ entries: BackAgainEntry[] }>('/api/back-again'),
  /** Done (or opened), Undo, or Again later (the same gap again, or a picked date). */
  backAgainAction: (id: string, action: 'done' | 'later', dueAt?: number) =>
    post<{ bringBack: BringBack }>(`/api/back-again/${id}/${action}`, dueAt === undefined ? undefined : { dueAt }),
  /** Undo of Done or Again later: the date and gap it had before. */
  backAgainUndo: (id: string, was: { dueAt: number; setAt: number }) => post<{ bringBack: BringBack }>(`/api/back-again/${id}/undo`, was),
  /** The choices on an article's Expires tag; `offer` when it's time to suggest never expiring its source. */
  expiryAction: (id: string, action: ExpiryAction) =>
    post<{ item: ItemSummary | null; offer: { sourceId: string; name: string; count: number } | null }>(`/api/items/${id}/expiry`, { action }),
  expiringTonight: () => get<ExpiringTonight>('/api/expiry/tonight'),
  expiredList: (what: 'expired' | 'misses', offset = 0) => get<ExpiredList>(`/api/expiry/list?what=${what}&offset=${offset}`),
  expiryOverview: () => get<ExpiryOverview>('/api/expiry'),
  expiryLetGo: () => post<{ expired: number }>('/api/expiry/let-go'),
  expiryLabelOld: () => post<{ queued: number }>('/api/expiry/label-old'),
  setAdvert: (id: string, advert: boolean) => post<{ ok: boolean }>(`/api/items/${id}/advert`, { advert }),
  /** The hidden end of the article wasn't an ad (true), or was after all (false). */
  setAdTailWrong: (id: string, wrong: boolean) => post<{ ok: boolean }>(`/api/items/${id}/ad-tail`, { wrong }),
  /** Your own tags: how many, and which the AI has used itself lately. */
  myTagStats: () => get<MyTagStats>('/api/my-tags/stats'),
  advertStats: () => get<{ ai: number; wrong: number; missed: number; tails: number; tailsWrong: number }>('/api/adverts/stats'),
  advertRecheck: (days: 7 | 30) => post<{ queued: number }>('/api/adverts/recheck', { days }),
  fetchPage: (id: string, human = false) => post<FetchPageStatus>(`/api/items/${id}/fetch-page`, human ? { human: true } : undefined),
  fetchPageStatus: (id: string) => get<FetchPageStatus>(`/api/items/${id}/fetch-page`),
  itemAction: (
    id: string,
    action: 'read' | 'unread' | 'save' | 'unsave' | 'interesting' | 'uninteresting' | 'archive' | 'unarchive' | 'not_interested' | 'interested',
  ) => post<ItemSummary>(`/api/items/${id}/${action}`, action === 'read' || action === 'not_interested' ? { device: isPhone() } : undefined),
  /** Seconds inbox rows sat at the reading line; keepalive so it survives leaving the page. */
  glances: (input: GlanceInput) => {
    if (!input.items.length) return;
    sendQuietly('/api/items/glances', input);
  },
  // Lean and establishment ratings (bias.ts on the server).
  biasMap: () => get<BiasMap>('/api/bias/sources'),
  biasSettings: () => get<BiasSettings>('/api/bias/settings'),
  saveBiasSettings: (patch: Partial<BiasSettings>) => put<BiasSettings>('/api/bias/settings', patch),
  sourceBias: (id: string) => get<SourceBiasDetail>(`/api/sources/${id}/bias`),
  setSourceBias: (id: string, input: SourceBiasInput) => put<{ ok: boolean }>(`/api/sources/${id}/bias`, input),
  rateSourceBias: (id: string) => post<{ ok: boolean }>(`/api/sources/${id}/bias/rate`),
  itemBias: (id: string) => get<ItemBiasHint | null>(`/api/items/${id}/bias`),
  itemBiasWrong: (id: string, wrong: boolean) => post<{ ok: boolean }>(`/api/items/${id}/bias/wrong`, { wrong }),
  balanceStats: (days: BalanceDays) => get<BalanceStats>(`/api/stats/balance?days=${days}`),
  sourceDepth: (id: string) => get<SourceDepthDetail>(`/api/sources/${id}/depth`),
  topicSkips: (fresh = false) => get<TopicSkips>(`/api/stats/topic-skips${fresh ? '?fresh=1' : ''}`),
  /** In parts: the server takes at most 500 at a time. */
  bulkRead: async (input: BulkReadInput) => {
    let changed = 0;
    for (let i = 0; i < input.ids.length; i += 500) {
      const part = { ...input, ids: input.ids.slice(i, i + 500), device: isPhone() };
      changed += (await post<{ changed: number }>('/api/items/bulk-read', part)).changed;
    }
    return { changed };
  },
  rawUrl: (id: string) => `/api/items/${id}/raw`,
  storyBanner: (id: string) => get<StoryBanner | null>(`/api/items/${id}/story`),
  // News from Newsdesk (news.ts on the server).
  news: () => get<NewsView>('/api/news'),
  newsState: () => get<NewsState>('/api/news/state'),
  newsSeen: (id: number) => sendQuietly('/api/news/seen', { id }),
  stories: () => get<StoryList>('/api/stories'),
  story: (id: string) => get<StoryPage>(`/api/stories/${id}`),
  summariseStory: (id: string) => post<StoryOverview>(`/api/stories/${id}/summary`),
  storySummaryAuto: (id: string, on: boolean) => post<StoryOverview>(`/api/stories/${id}/summary/auto`, { on }),
  followStory: (id: string, on: boolean) => post<{ ok: boolean }>(`/api/stories/${id}/follow`, { on }),
  closeStory: (id: string, on: boolean) => post<{ ok: boolean }>(`/api/stories/${id}/close`, { on }),
  storyNear: (id: string) => get<StoryNear[]>(`/api/items/${id}/near`),
  joinStory: (itemId: string, withId: string) => post<{ ok: boolean; storyId: string }>('/api/stories/join', { itemId, withId }),
  splitFromStory: (itemId: string) => post<{ ok: boolean }>(`/api/stories/split/${itemId}`),
  recheckStories: (category: string) => post<{ ok: boolean; changed: number }>('/api/stories/recheck', { category }),
  resetStoryLearnt: () => post<{ ok: boolean }>('/api/stories/learnt/reset'),
  rebuildStories: () => post<{ ok: boolean; matched: number }>('/api/stories/rebuild'),
  storyStats: (days: number, fresh = false) => get<StoryStats>(`/api/stats/stories?days=${days}${fresh ? '&fresh=1' : ''}`),
  unsubscribe: (id: string) => post<UnsubscribeResult>(`/api/items/${id}/unsubscribe`),

  /** Fire-and-forget reading event; uses keepalive so it survives page unloads. */
  event: (id: string, input: ReadingEventInput) => {
    sendQuietly(`/api/items/${id}/events`, input);
  },

  senders: (status: SenderStatus) => get<Sender[]>(`/api/senders?status=${status}`),
  decideSender: (id: string, decision: 'allow' | 'block') => post<Sender>(`/api/senders/${id}/${decision}`),

  addresses: () => get<Address[]>('/api/addresses'),
  createAddress: (label: string) => post<Address>('/api/addresses', { label }),
  addressAction: (id: string, action: 'block' | 'unblock') => post<Address>(`/api/addresses/${id}/${action}`),
  saveAddress: (id: string, p: { label?: string | null; note?: string | null }) => put<Address>(`/api/addresses/${id}`, p),
  addressMonths: (id: string) => get<AddressMonth[]>(`/api/addresses/${id}/months`),
  deleteAddress: (id: string) => request<{ ok: boolean }>(`/api/addresses/${id}`, { method: 'DELETE' }),

  /** With counts: each source's post count too (reads every item; only the source pages need it). */
  sources: (counts = false) => get<Source[]>(counts ? '/api/sources?counts=1' : '/api/sources'),
  followLookups: () => get<FollowLookupListItem[]>('/api/follow'),
  followLookup: (id: string) => get<FollowLookup>(`/api/follow/${id}`),
  followStart: (query: string, url?: string | null) => post<FollowLookup>('/api/follow', { query, url: url ?? null }),
  followThings: (id: string, things: FollowThing[]) => put<FollowLookup>(`/api/follow/${id}/things`, { things }),
  followAgain: (id: string) => post<FollowLookup>(`/api/follow/${id}/again`),
  followCandidate: (id: string, key: string, state: 'new' | 'followed' | 'dismissed', sourceId?: string | null) =>
    post<FollowCandidate>(`/api/follow/${id}/candidates`, { key, state, sourceId: sourceId ?? null }),
  followDelete: (id: string) => request<{ ok: boolean }>(`/api/follow/${id}`, { method: 'DELETE' }),
  suggestions: () => get<SuggestionList>('/api/suggestions'),
  suggestionsRun: () => post<{ ok: boolean }>('/api/suggestions/run'),
  suggestionFollowed: (site: string, sourceId: string | null) =>
    post<{ ok: boolean; sourceId: string | null }>(`/api/suggestions/${encodeURIComponent(site)}/follow`, { sourceId }),
  suggestionDismiss: (site: string) => post<{ ok: boolean }>(`/api/suggestions/${encodeURIComponent(site)}/dismiss`),
  suggestionUndo: (site: string) => post<{ ok: boolean }>(`/api/suggestions/${encodeURIComponent(site)}/undo`),
  suggestionIgnore: (site: string, on: boolean) => post<{ ok: boolean }>(`/api/suggestions/${encodeURIComponent(site)}/ignore`, { on }),
  suggestionsLearnt: () => get<SuggestLearntPage>('/api/suggestions/learnt'),
  suggestionsForget: (input: { kind?: 'topic' | 'source'; key?: string; all?: boolean }) => post<{ ok: boolean }>('/api/suggestions/learnt/forget', input),
  updateSource: (id: string, update: SourceUpdate) => post<Source>(`/api/sources/${id}`, update),
  mergeSource: (id: string, into: string) => post<{ moved: number; into: string }>(`/api/sources/${id}/merge`, { into }),
  sourceBulk: (id: string, action: 'read-all' | 'archive-all') => post<{ changed: number }>(`/api/sources/${id}/${action}`),
  discoverSource: (url: string) => post<DiscoverResult>('/api/sources/discover', { url }),
  addSource: (input: NewSourceInput) => post<NewSourceResult>('/api/sources', input),
  savePage: (url: string) => post<SavePageResult>('/api/pages', { url }),
  /** Add > Upload a file (a PDF, usually); sent as a form so the file goes as it is. */
  uploadFile: async (file: File) => {
    const form = new FormData();
    form.append('file', file);
    const res = await appFetch('/api/pages/file', { method: 'POST', body: form, headers: { Accept: 'application/json' } });
    const body = (await res.json().catch(() => ({}))) as SavePageResult & { error?: string };
    if (!res.ok) throw new ApiError(body.error ?? res.statusText, res.status);
    return body;
  },
  deleteItem: (id: string) => post<{ ok: boolean }>(`/api/items/${id}/delete`),
  undeleteItem: (id: string) => post<{ ok: boolean }>(`/api/items/${id}/undelete`),
  /** The app's own copy of a file added as a page (a PDF, a picture). */
  fileUrl: (id: string) => `/api/items/${id}/file`,
  importOpml: (opml: string, startWith?: number) => post<OpmlImportResult>('/api/sources/opml', { opml, startWith }),
  checkAllSources: () => post<{ due: number; cloud: number; queued: number; added: number }>('/api/sources/check-all'),
  exportMeta: () => get<{ exportedAt: number; sources: unknown[]; settings: unknown; highlights: unknown[] }>('/api/export/meta'),
  exportItems: (after: number) => get<{ items: Record<string, unknown>[]; next: number | null }>(`/api/export/items?after=${after}`),
  exportTable: (name: string, after: number) =>
    get<{ rows: Record<string, unknown>[]; next: number | null }>(`/api/export/table/${name}?after=${after}`),
  exportEvents: (after: number) => get<{ events: Record<string, unknown>[]; next: number | null }>(`/api/export/events?after=${after}`),
  search: (query: string) => get<SearchResponse>(`/api/search?${query}`),
  sourceActivity: () => get<SourceActivity[]>('/api/sources/activity'),
  checkSource: (id: string) => post<{ added: number; waitingForPc: boolean; source: Source }>(`/api/sources/${id}/check`),

  catchUp: () => get<{ latest: CatchUp | null; list: CatchUpListItem[] }>('/api/catchup'),
  catchUpOne: (id: string) => get<CatchUp>(`/api/catchup/${id}`),
  catchUpBanner: () => get<{ banner: CatchUpBanner | null }>('/api/catchup/banner'),
  buildCatchUp: (scope: 'since' | 'all' = 'since') => post<CatchUp>('/api/catchup/build', { scope }),
  catchUpClear: (id: string, ids: string[], notInterested = false) =>
    post<{ cleared: number }>(`/api/catchup/${id}/clear`, { ids, notInterested, device: isPhone() }),
  catchUpUnclear: (id: string, ids: string[]) => post<{ restored: number }>(`/api/catchup/${id}/unclear`, { ids }),
  catchUpKeep: (id: string, itemId: string, keep: boolean) => post<{ keptIds: string[] }>(`/api/catchup/${id}/keep`, { itemId, keep }),
  catchUpSkipFirst: (id: string, itemId: string) => post<{ first: CatchUpFirst[] }>(`/api/catchup/${id}/skip-first`, { itemId }),
  catchUpSource: (id: string, sourceId: string, keep: boolean) => post<{ catchUp: CatchUp }>(`/api/catchup/${id}/source`, { sourceId, keep }),
  catchUpDone: (id: string) => post<{ doneAt: number }>(`/api/catchup/${id}/done`),
  catchUpRetry: (id: string) => post<{ status: string }>(`/api/catchup/${id}/retry`),
  catchUpUndone: (id: string) => post<{ doneAt: null }>(`/api/catchup/${id}/undone`),
  catchUpThemeTag: (key: string, tag: string | null) =>
    post<{ tagged: number }>('/api/catchup/theme-tag', tag ? { key, tag, action: 'tag' } : { key, action: 'no' }),
  itemCatchUpTheme: (id: string) => get<{ theme: CatchUpThemeRef | null }>(`/api/items/${id}/catchup-theme`),
  reviews: () => get<ReviewListItem[]>('/api/reviews'),
  review: (id: string) => get<Review>(`/api/reviews/${id}`),
  reviewQuality: () => get<ReviewQuality>('/api/reviews/quality'),
  buildReview: (kind: ReviewKind) => post<Review>('/api/reviews/build', { kind }),
  reviewDone: (id: string, markRead: boolean) =>
    post<{ readAt: number; itemsRead: number }>(`/api/reviews/${id}/done`, { markRead, device: isPhone() }),
  reviewUndone: (id: string) => post<{ readAt: null }>(`/api/reviews/${id}/undone`),
  reviewMore: (id: string) => post<{ status: string }>(`/api/reviews/${id}/more`),
  reviewRetry: (id: string) => post<{ status: string }>(`/api/reviews/${id}/retry`),
  reviewFinding: (id: string, fid: string, notUseful: boolean) => post<ReviewFinding>(`/api/reviews/${id}/findings/${fid}`, { notUseful }),
  reviewCategory: (id: string, sid: string, action: 'apply' | 'apply_old' | 'dismiss') =>
    post<{ suggestion: CategorySuggestion; message: string }>(`/api/reviews/${id}/categories/${encodeURIComponent(sid)}`, { action }),

  settings: () => get<AppSettings>('/api/settings'),
  pcHolds: () => get<PcHoldsView>('/api/pc-holds'),
  tag: (name: string, view: 'all' | 'unread', offset = 0) =>
    get<TagPage>(`/api/tag?name=${encodeURIComponent(name)}&view=${view}&offset=${offset}`),
  tags: (days: number) => get<TagList>(`/api/tags?days=${days}`),
  topics: (days: number, fresh = false) => get<TopicsData>(`/api/topics?days=${days}${fresh ? '&fresh=1' : ''}`),
  saveSettings: (settings: Partial<AppSettings>) => put<AppSettings>('/api/settings', settings),
  saveAddressInfo: () => get<SaveAddressInfo>('/api/save-address'),

  // AI summaries (written by the PC helper)
  aiStatus: () => get<AiStatusView>('/api/ai/status'),
  aiPause: () => post<{ ok: boolean }>('/api/ai/pause'),
  aiResume: () => post<{ ok: boolean }>('/api/ai/resume'),
  aiRetryFailed: () => post<{ requeued: number }>('/api/ai/retry-failed'),
  aiModels: () => get<ModelInfo[]>('/api/ai/models'),
  saveAiModels: (list: (ModelRef & { enabled: boolean })[]) => put<{ ok: boolean }>('/api/ai/models', list),
  aiRedoModel: (m: ModelRef) => post<{ requeued: number }>('/api/ai/redo', m),
  aiPrompts: () => get<PromptInfo[]>('/api/ai/prompts'),
  saveAiPrompt: (p: { scope: PromptScope; scopeValue?: string | null; body: string }) => put<PromptInfo>('/api/ai/prompts', p),
  deleteAiPrompt: (id: string) => request<{ ok: boolean }>(`/api/ai/prompts/${id}`, { method: 'DELETE' }),
  aiStats: (by: 'model' | 'source' | 'prompt') => get<AiStatsRow[]>(`/api/ai/stats?by=${by}`),
  readingStats: (days: number) => get<ReadingStats>(`/api/reading/stats?days=${days}`),
  highlightList: (query: HighlightListQuery) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== '') q.set(k, String(v));
    return get<HighlightList>(`/api/highlights?${q}`);
  },
  highlightStats: (days: number) => get<HighlightStats>(`/api/highlights/stats?days=${days}`),
  aiUsage: () => get<AiUsageView>('/api/ai/usage'),
  aiBacklog: () => get<AiBacklogView>('/api/ai/backlog'),
  saveAiUsageSettings: (s: Partial<AiUsageSettings>) => put<AiUsageSettings>('/api/ai/usage/settings', s),
  startTrial: (models: ModelRef[], count = 20) => post<{ id: string }>('/api/ai/trials', { models, count }),
  latestTrial: () => get<TrialView | null>('/api/ai/trials/latest'),
  clearTrial: (id: string) => post<{ ok: true }>(`/api/ai/trials/${id}/clear`),
  rateTrial: (trialId: string, r: { itemId: string; provider: string; model: string; rating: 1 | -1 | 0 }) =>
    post<{ ok: boolean }>(`/api/ai/trials/${trialId}/rate`, r),
  modelMode: () => get<{ mode: ModelMode }>('/api/ai/model-mode'),
  saveModelMode: (mode: ModelMode) => put<{ mode: ModelMode }>('/api/ai/model-mode', { mode }),
  aiRatings: (days = 182) => get<ModelRating[]>(`/api/ai/ratings?days=${days}`),
  rateItem: (id: string, rating: 1 | -1 | 0) => post<{ ok: boolean }>(`/api/items/${id}/rate`, { rating }),
  redoItem: (id: string) => post<{ ok: boolean }>(`/api/items/${id}/redo`),
  aiAdvice: (id: string) => get<{ suggestOff: boolean }>(`/api/items/${id}/ai-advice`),

  // Highlights and questions to the AI about them
  highlights: (itemId: string) => get<ItemHighlights>(`/api/items/${itemId}/highlights`),
  keySentences: (itemId: string) => get<ItemKeySentences>(`/api/items/${itemId}/key-sentences`),
  findKeySentences: (itemId: string) => post<{ ok: boolean }>(`/api/items/${itemId}/key-sentences`),
  fixKeySentence: (itemId: string, fix: KeyFixInput) => post<{ marks: KeyMark[] }>(`/api/items/${itemId}/key-sentences/fix`, fix),
  keySettings: () => get<KeySentenceSettings>('/api/key-sentences/settings'),
  saveKeySettings: (s: Partial<KeySentenceSettings>) => put<KeySentenceSettings>('/api/key-sentences/settings', s),
  keyBackdate: (days: number) => post<{ queued: number; refs?: number }>('/api/key-sentences/backdate', { days }),
  keyStats: (days: number) => get<KeyStats>(`/api/key-sentences/stats?days=${days}`),
  keyUse: (event: KeyUseEvent) => post<{ ok: boolean }>('/api/key-sentences/use', { event }),
  references: (itemId: string) => get<ItemReferences>(`/api/items/${itemId}/references`),
  studies: (q: { sort?: 'cited' | 'recent'; min?: 1 | 2; q?: string; differs?: boolean; page?: number }) => {
    const p = new URLSearchParams();
    if (q.sort) p.set('sort', q.sort);
    if (q.min === 2) p.set('min', '2');
    if (q.q) p.set('q', q.q);
    if (q.differs) p.set('differs', '1');
    if (q.page) p.set('page', String(q.page));
    return get<{ studies: StudySummary[]; more: boolean }>(`/api/studies?${p}`);
  },
  study: (id: string) => get<StudyDetail>(`/api/studies/${id}`),
  sameStudy: (id: string, other: string, same: boolean) => post<{ ok: boolean; id: string }>(`/api/studies/${id}/same`, { other, same }),
  links: (page = 0) => get<{ links: LinkSummary[]; more: boolean }>(`/api/links${page ? `?page=${page}` : ''}`),
  link: (id: string) => get<LinkDetail>(`/api/links/${id}`),
  addHighlight: (itemId: string, anchor: HighlightAnchor) => post<Highlight>(`/api/items/${itemId}/highlights`, anchor),
  deleteHighlight: (id: string) => request<{ ok: boolean }>(`/api/highlights/${id}`, { method: 'DELETE' }),
  ask: (input: NewAskInput) => post<NewAskResult>('/api/asks', input),
  freeAsks: () => get<FreeAskList>('/api/asks/free'),
  askFree: (input: NewFreeAskInput) => post<{ id: string }>('/api/asks/free', input),
  retryAsk: (id: string) => post<{ ok: boolean }>(`/api/asks/${id}/retry`),
  rateAsk: (id: string, rating: 1 | -1 | 0) => post<{ ok: boolean }>(`/api/asks/${id}/rate`, { rating }),
  deleteAsk: (id: string) => request<{ ok: boolean }>(`/api/asks/${id}`, { method: 'DELETE' }),
  askPresets: () => get<AskPreset[]>('/api/ask-presets'),
  saveAskPreset: (id: string, p: AskPresetInput) => put<AskPreset>(`/api/ask-presets/${id}`, p),
  addAskPreset: (p: AskPresetInput) => post<AskPreset>('/api/ask-presets', p),
  resetAskPreset: (id: string) => post<AskPreset>(`/api/ask-presets/${id}/reset`),
  deleteAskPreset: (id: string) => request<{ ok: boolean }>(`/api/ask-presets/${id}`, { method: 'DELETE' }),
  orderAskPresets: (ids: string[]) => put<AskPreset[]>('/api/ask-presets/order', ids),
  webSearch: () => get<WebSearchView>('/api/ai/web-search'),
  saveWebSearch: (s: Partial<WebSearchSettings>) => put<WebSearchSettings>('/api/ai/web-search', s),
  pcOffMode: () => get<{ mode: PcOffMode }>('/api/ai/pc-off'),

  quickBackfill: () => post<{ done: number; remaining: number }>('/api/maintenance/quick-backfill'),
};

export function isPhone(): 'phone' | 'desktop' {
  return window.matchMedia('(max-width: 720px)').matches ? 'phone' : 'desktop';
}
