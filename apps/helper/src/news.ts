import { NEWS_REGULAR_KINDS, type HelperConfig, type NewsEdition, type NewsLook, type NewsPage, type NewsStory } from '@newsletterapp/shared';
import { fetch as plainFetch } from 'undici';
import type { AppClient } from './app';
import type { LocalConfig } from './config';
import { log, report } from './log';

// News from Newsdesk, a separate program on this PC. Every 15 minutes, while the News tab is on,
// the helper asks it whether there is anything worth sending; only then does one page go to the
// app. Newsdesk decides, on this PC; asking changes nothing there. The app remembers which edition
// it has, so a page that didn't arrive is offered again next time.

const EVERY_MS = 15 * 60_000;

interface NowReply {
  version: number;
  mode: 'off' | 'trial' | 'on';
  checked_at: string | null;
  send: boolean;
  edition: NewsEdition | null;
  page: NewsPage | null;
}

let look: NewsLook | null = null;
let lastProblem: string | null = null;

/** How the last question went, for the next check-in. */
export const newsLook = () => look;

const words = (err: unknown) => {
  const e = err as { message?: string; name?: string; cause?: { code?: string } };
  if (e.name === 'TimeoutError') return 'Newsdesk took too long to answer';
  if (e.cause?.code === 'ECONNREFUSED' || e.message === 'fetch failed') return "Newsdesk isn't running on the PC";
  return e.message ?? String(err);
};

/** Notes a problem in the log the first time only, not every 15 minutes while it lasts. */
function note(problem: string | null) {
  if (problem && problem !== lastProblem) report('info', 'news', `news: ${problem}`);
  else if (!problem && lastProblem) log('news: working again');
  lastProblem = problem;
}

/** Economy and markets stories sent beside the page, for the Economy part of the News tab. */
const ECONOMY_MOST = 6;

interface ApiArticle {
  headline: string;
  url: string | null;
  outlet: string | null;
  outlet_country: string | null;
  unchecked: boolean;
  copy_of: number | null;
}

/**
 * The day's biggest economy and markets stories that aren't on the page already, from Newsdesk's
 * list for other apps. Newsdesk picks the page by importance across all topics, so on a busy day
 * few of them make it by themselves.
 */
async function economyStories(url: string, page: NewsPage): Promise<NewsStory[]> {
  const get = async <T>(path: string): Promise<T> => {
    const res = await plainFetch(`${url}/api/v1${path}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`Newsdesk answered with an error (${res.status})`);
    return (await res.json()) as T;
  };
  const here = new Set([...page.top, ...page.home, ...page.for_you].map((s) => s.id));
  const found = new Map<number, NewsStory>();
  for (const topic of ['economy', 'markets']) {
    const { stories } = await get<{ stories: NewsStory[] }>(`/stories?topic=${topic}&days=1&min_outlets=3&limit=30`);
    for (const s of stories) if (!here.has(s.id)) found.set(s.id, s);
  }
  const best = [...found.values()].sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, ECONOMY_MOST);
  const out: NewsStory[] = [];
  for (const s of best) {
    const { articles } = await get<{ articles: ApiArticle[] }>(`/stories/${s.id}?limit=60`);
    // One article from each outlet, own reports before news agency copies.
    const outlets = new Set<string>();
    const read = articles
      .filter((a) => a.url && /^https?:/i.test(a.url) && !a.unchecked)
      .sort((a, b) => Number(a.copy_of !== null) - Number(b.copy_of !== null))
      .filter((a) => !outlets.has(a.outlet ?? '') && outlets.add(a.outlet ?? ''))
      .slice(0, 5)
      .map((a) => ({ headline: a.headline, url: a.url, outlet: a.outlet, country: a.outlet_country, lean: 'unrated' as const }));
    out.push({
      id: s.id,
      title: s.title,
      summary: s.summary,
      started_at: s.started_at,
      first_seen: s.first_seen,
      last_seen: s.last_seen,
      articles: s.articles,
      outlets: s.outlets,
      languages: s.languages,
      score: s.score,
      topics: s.topics,
      countries: s.countries,
      leaning: s.leaning,
      link: s.link,
      read,
      // What only Newsdesk's own page has.
      picture: null,
      mark: null,
      score_why: [],
      home_score: null,
      unusual: null,
      flag: null,
      claimed_share: null,
      outlets_by_day: [],
      happened: [],
      disputed: [],
      because: [],
    });
  }
  return out;
}

/** Asks Newsdesk when it's due, and sends the page on when Newsdesk says so. Never throws. */
export async function runNews(config: HelperConfig, app: AppClient, cfg: LocalConfig): Promise<void> {
  const ask = config.news;
  if (!ask) {
    look = null;
    lastProblem = null;
    return;
  }
  const t = Date.now();
  if (look && t - look.askedAt < EVERY_MS) return;
  const next: NewsLook = { askedAt: t, checkedAt: null, mode: null, problem: null };
  look = next;
  try {
    const res = await plainFetch(`${cfg.newsdeskUrl}/api/v1/now?have=${ask.have}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(20_000),
    });
    if (res.status === 404) throw new Error('This Newsdesk is too old to send news; it needs updating');
    if (!res.ok) throw new Error(`Newsdesk answered with an error (${res.status})`);
    const now = (await res.json()) as NowReply;
    next.mode = now.mode;
    next.checkedAt = now.checked_at ? Date.parse(now.checked_at) || null : null;
    if (now.send && now.edition && now.page) {
      const { edition, page } = now;
      const regular = (NEWS_REGULAR_KINDS as readonly string[]).includes(edition.kind);
      if (ask.full) log(`news: today's updates are used up; edition ${edition.id} (${edition.kind}) stays on the PC`);
      // The very first page is taken whatever its kind, or the tab would stay empty until the next regular one.
      else if (!regular && !ask.extras && ask.have) log(`news: extra updates are off; edition ${edition.id} (${edition.kind}) stays on the PC`);
      else {
        // Stories matched to your interests only leave the PC while For you is on.
        const sent = ask.forYou ? page : { ...page, for_you: [] };
        const economy = await economyStories(cfg.newsdeskUrl, sent).catch((err: unknown) => {
          log('news: no extra economy stories this time:', words(err));
          return [];
        });
        await app.news({ edition, page: { ...sent, economy } });
        log(`news: sent edition ${edition.id} (${edition.kind}) with ${economy.length} economy stories: ${edition.reason}`);
      }
    }
  } catch (err) {
    next.problem = words(err).slice(0, 200);
  }
  note(next.problem);
}
