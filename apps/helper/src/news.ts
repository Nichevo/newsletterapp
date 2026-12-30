import { NEWS_REGULAR_KINDS, type HelperConfig, type NewsEdition, type NewsLook, type NewsPage } from '@newsletterapp/shared';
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
        await app.news({ edition, page: ask.forYou ? page : { ...page, for_you: [] } });
        log(`news: sent edition ${edition.id} (${edition.kind}): ${edition.reason}`);
      }
    }
  } catch (err) {
    next.problem = words(err).slice(0, 200);
  }
  note(next.problem);
}
