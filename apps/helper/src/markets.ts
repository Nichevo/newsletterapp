import { cleanMarkets, MARKETS_MAX_BYTES, MARKETS_STALE_MS, type HelperConfig, type MarketsLook } from '@newsletterapp/shared';
import { readFile, stat } from 'node:fs/promises';
import type { AppClient } from './app';
import type { LocalConfig } from './config';
import { log, report } from './log';

// Market moves for the News tab's Economy page. MarketMonitor, another program on this PC, writes
// one small file a couple of times a day. Every 15 minutes, while the page wants it, the helper
// looks whether there is a new one and sends that on. Only what cleanMarkets() knows leaves the PC.

const EVERY_MS = 15 * 60_000;

let lookedAt = 0;
let look: MarketsLook | null = null;
let lastProblem: string | null = null;

/** How the last look went, for the next check-in. */
export const marketsLook = () => look;

/** Sends MarketMonitor's page on when there is a new one. Never throws. */
export async function runMarkets(config: HelperConfig, app: AppClient, cfg: LocalConfig): Promise<void> {
  const ask = config.news?.markets;
  if (!ask) {
    look = null;
    lookedAt = 0;
    lastProblem = null;
    return;
  }
  if (Date.now() - lookedAt < EVERY_MS) return;
  lookedAt = Date.now();
  const next: MarketsLook = { madeAt: null, problem: null };
  look = next;
  try {
    const size = await stat(cfg.marketsFile).then((s) => s.size, () => null);
    if (size === null) throw new Error("MarketMonitor isn't sharing its page yet");
    if (size > MARKETS_MAX_BYTES) throw new Error(`MarketMonitor's page is too big (${Math.round(size / 1000)} KB)`);
    let input: unknown = null;
    try {
      input = JSON.parse((await readFile(cfg.marketsFile, 'utf8')).replace(/^\uFEFF/, ''));
    } catch {
      // answered below
    }
    const page = cleanMarkets(input);
    if (!page) throw new Error("MarketMonitor's page can't be read");
    next.madeAt = Date.parse(page.made_at);
    if (Date.now() - next.madeAt > MARKETS_STALE_MS) throw new Error("MarketMonitor hasn't updated its page for days");
    if (page.id !== ask.have) {
      if (ask.full) log(`markets: today's updates are used up; ${page.id} stays on the PC`);
      else {
        await app.markets(page);
        log(`markets: sent the page ${page.reason || page.id}`);
      }
    }
  } catch (err) {
    next.problem = (err instanceof Error ? err.message : String(err)).slice(0, 200);
  }
  if (next.problem && next.problem !== lastProblem) report('info', 'news', `markets: ${next.problem}`);
  else if (!next.problem && lastProblem) log('markets: working again');
  lastProblem = next.problem;
}
