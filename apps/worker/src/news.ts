import {
  cleanMarkets,
  MARKETS_MAX_BYTES,
  MARKETS_MAX_PER_DAY,
  NEWS_MAX_BYTES,
  NEWS_MAX_PER_DAY,
  NEWS_SEEN_MS,
  type AppSettings,
  type NewsAsk,
  type NewsDelivery,
  type NewsLook,
  type NewsSeen,
  type NewsState,
} from '@newsletterapp/shared';
import type { Hono } from 'hono';
import { readJson, writeJson } from './ai';
import { dayKey } from './digest';
import type { AppVariables, Env } from './env';
import { now } from './ids';
import { loadSettings } from './settings';

// The News tab (shared/news.ts). The PC posts Newsdesk's page when Newsdesk says it is worth it;
// it is kept as one file in R2, replaced by the next one and deleted when News is switched off.
// The database only holds two small rows: which edition is here and how many came today, and the
// stories opened lately. No story ever gets a row of its own. MarketMonitor's page for the Economy
// part (shared/markets.ts) is kept the same way: one file, and a few fields in the same row.

type App = Hono<{ Bindings: Env; Variables: AppVariables }>;

const FILE = 'news/latest.json';
const MARKETS_FILE = 'news/markets.json';
/** Settings rows: which edition is here, and the opened stories. */
const STATE = 'news';
const SEEN = 'news_seen';
const MAX_SEEN = 300;

interface Stored {
  id: number;
  receivedAt: number | null;
  /** Pages taken on `day` (in the owner's time zone), counted before each is stored. */
  day: string;
  today: number;
  /** The same for MarketMonitor's file, on the same `day`. */
  markets?: { id: string; receivedAt: number | null; today: number };
}
const NONE: Stored = { id: 0, receivedAt: null, day: '', today: 0 };
const NO_MARKETS = { id: '', receivedAt: null, today: 0 };

/** The row with its counts as of today: yesterday's start again at none. */
function asOfToday(s: Stored | null, settings: AppSettings): Required<Stored> {
  const day = dayKey(now(), settings.timezone);
  const row = { ...NONE, ...s, markets: { ...NO_MARKETS, ...s?.markets } };
  return row.day === day ? row : { ...row, day, today: 0, markets: { ...row.markets, today: 0 } };
}

/** For a check-in's answer: whether the PC should ask Newsdesk, and what is here already. One row read, and only while News is on. */
export async function newsHeartbeat(env: Env, settings: AppSettings): Promise<{ news?: NewsAsk }> {
  if (!settings.news.on) return {};
  const s = asOfToday(await readJson<Stored>(env, STATE), settings);
  return {
    news: {
      have: s.id,
      full: s.today >= NEWS_MAX_PER_DAY,
      extras: settings.news.extras,
      forYou: settings.news.forYou,
      ...(settings.news.markets ? { markets: { have: s.markets.id, full: s.markets.today >= MARKETS_MAX_PER_DAY } } : {}),
    },
  };
}

const said = (v: unknown) => (typeof v === 'string' && v ? v.slice(0, 200) : null);

/** The PC's word on its last question to Newsdesk, from a check-in: tidied, or null. */
export function cleanLook(v: unknown): NewsLook | null {
  if (!v || typeof v !== 'object') return null;
  const l = v as Partial<NewsLook>;
  const askedAt = Number(l.askedAt);
  if (!Number.isFinite(askedAt) || askedAt <= 0) return null;
  const m = l.markets && typeof l.markets === 'object' ? l.markets : null;
  return {
    askedAt,
    checkedAt: Number(l.checkedAt) || null,
    mode: l.mode === 'off' || l.mode === 'trial' || l.mode === 'on' ? l.mode : null,
    problem: said(l.problem),
    ...(m ? { markets: { madeAt: Number(m.madeAt) || null, problem: said(m.problem) } } : {}),
  };
}

/** News (or only its markets) switched off: nothing of it is kept. Switched on again, the PC sends the newest page afresh. */
export async function newsSettingsChanged(env: Env, before: AppSettings, after: AppSettings): Promise<void> {
  if (!before.news.on) return;
  const newsOff = !after.news.on;
  const marketsOff = newsOff || (before.news.markets && !after.news.markets);
  if (!marketsOff) return;
  await env.RAW.delete(newsOff ? [FILE, MARKETS_FILE] : MARKETS_FILE);
  const s = await readJson<Stored>(env, STATE);
  // Today's counts stay, so switching off and on doesn't start the day's allowance again.
  if (s) {
    const markets = { ...NO_MARKETS, ...s.markets, id: '', receivedAt: null };
    await writeJson(env, STATE, { ...s, ...(newsOff ? { id: 0, receivedAt: null } : {}), markets } satisfies Stored);
  }
  if (newsOff) await env.DB.prepare('DELETE FROM settings WHERE key = ?').bind(SEEN).run();
}

const recent = (list: NewsSeen[] | null) => (Array.isArray(list) ? list.filter((x) => now() - x.at < NEWS_SEEN_MS) : []);

export function registerNews(app: App) {
  app.post('/api/helper/news', async (c) => {
    if (Number(c.req.header('content-length') ?? 0) > NEWS_MAX_BYTES) return c.json({ error: 'page too big' }, 413);
    const text = await c.req.text();
    if (text.length > NEWS_MAX_BYTES) return c.json({ error: 'page too big' }, 413);
    let d: NewsDelivery | null = null;
    try {
      d = JSON.parse(text) as NewsDelivery;
    } catch {
      // answered below
    }
    const id = Number(d?.edition?.id);
    if (!d || !Number.isInteger(id) || id <= 0 || !Array.isArray(d.page?.top)) return c.json({ error: 'bad news page' }, 400);

    const settings = await loadSettings(c.env);
    if (!settings.news.on) return c.json({ error: 'News is switched off' }, 409);
    const s = asOfToday(await readJson<Stored>(c.env, STATE), settings);
    if (s.id === id) return c.json({ ok: true, already: true });
    if (s.today >= NEWS_MAX_PER_DAY) return c.json({ error: 'enough news for today' }, 429);

    // Counted first, so a page that keeps failing to store can't go past the day's limit either.
    const t = now();
    const counted: Stored = { ...s, today: s.today + 1 };
    await writeJson(c.env, STATE, counted);
    await c.env.RAW.put(FILE, JSON.stringify({ edition: d.edition, page: d.page, receivedAt: t }), {
      httpMetadata: { contentType: 'application/json; charset=utf-8' },
    });
    await writeJson(c.env, STATE, { ...counted, id, receivedAt: t } satisfies Stored);
    return c.json({ ok: true });
  });

  /** MarketMonitor's page, when the PC finds a new one. */
  app.post('/api/helper/markets', async (c) => {
    if (Number(c.req.header('content-length') ?? 0) > MARKETS_MAX_BYTES) return c.json({ error: 'page too big' }, 413);
    const text = await c.req.text();
    if (text.length > MARKETS_MAX_BYTES) return c.json({ error: 'page too big' }, 413);
    let input: unknown = null;
    try {
      input = JSON.parse(text);
    } catch {
      // answered below
    }
    const page = cleanMarkets(input);
    if (!page) return c.json({ error: 'bad markets page' }, 400);

    const settings = await loadSettings(c.env);
    if (!settings.news.on || !settings.news.markets) return c.json({ error: 'Markets are switched off' }, 409);
    const s = asOfToday(await readJson<Stored>(c.env, STATE), settings);
    if (s.markets.id === page.id) return c.json({ ok: true, already: true });
    if (s.markets.today >= MARKETS_MAX_PER_DAY) return c.json({ error: 'enough market updates for today' }, 429);

    const t = now();
    const today = s.markets.today + 1;
    await writeJson(c.env, STATE, { ...s, markets: { ...s.markets, today } } satisfies Stored);
    await c.env.RAW.put(MARKETS_FILE, JSON.stringify({ page, receivedAt: t }), {
      httpMetadata: { contentType: 'application/json; charset=utf-8' },
    });
    await writeJson(c.env, STATE, { ...s, markets: { id: page.id, receivedAt: t, today } } satisfies Stored);
    return c.json({ ok: true });
  });

  /** The News tab: the stored pages as they are (never parsed here), with what the PC last heard and what you've opened. */
  app.get('/api/news', async (c) => {
    const kept = (key: string) => c.env.RAW.get(key).then((o) => o?.text() ?? null);
    const [rows, file, markets] = await Promise.all([
      c.env.DB.prepare('SELECT key, value FROM settings WHERE key IN (?, ?)').bind('helper', SEEN).all<{ key: string; value: string }>(),
      kept(FILE),
      kept(MARKETS_FILE),
    ]);
    const val = <T,>(key: string): T | null => {
      try {
        return JSON.parse(rows.results.find((r) => r.key === key)?.value ?? 'null') as T | null;
      } catch {
        return null;
      }
    };
    const helper = val<{ news?: unknown; lastSeenAt?: number }>('helper');
    const head = JSON.stringify({
      look: cleanLook(helper?.news),
      helperSeenAt: helper?.lastSeenAt ?? null,
      seen: recent(val<NewsSeen[]>(SEEN)),
    });
    return new Response(`${head.slice(0, -1)},"latest":${file ?? 'null'},"markets":${markets ?? 'null'}}`, {
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-store' },
    });
  });

  app.get('/api/news/state', async (c) => {
    const [helper, stored, settings] = await Promise.all([
      readJson<{ news?: unknown; lastSeenAt?: number }>(c.env, 'helper'),
      readJson<Stored>(c.env, STATE),
      loadSettings(c.env),
    ]);
    const s = asOfToday(stored, settings);
    const state: NewsState = {
      look: cleanLook(helper?.news),
      helperSeenAt: helper?.lastSeenAt ?? null,
      receivedAt: s.receivedAt,
      today: s.today,
      marketsAt: s.markets.receivedAt,
    };
    return c.json(state);
  });

  /** A story opened: it shows quieter on every device for a few days. */
  app.post('/api/news/seen', async (c) => {
    const id = Number(((await c.req.json().catch(() => null)) as { id?: unknown } | null)?.id);
    if (!Number.isInteger(id) || id <= 0) return c.json({ error: 'id required' }, 400);
    const list = recent(await readJson<NewsSeen[]>(c.env, SEEN));
    if (!list.some((x) => x.id === id)) await writeJson(c.env, SEEN, [...list, { id, at: now() }].slice(-MAX_SEEN));
    return c.json({ ok: true });
  });
}
