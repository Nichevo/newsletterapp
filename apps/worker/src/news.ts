import {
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
// stories opened lately. No story ever gets a row of its own.

type App = Hono<{ Bindings: Env; Variables: AppVariables }>;

const FILE = 'news/latest.json';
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
}
const NONE: Stored = { id: 0, receivedAt: null, day: '', today: 0 };

const takenToday = (s: Stored, settings: AppSettings) => (s.day === dayKey(now(), settings.timezone) ? s.today : 0);

/** For a check-in's answer: whether the PC should ask Newsdesk, and what is here already. One row read, and only while News is on. */
export async function newsHeartbeat(env: Env, settings: AppSettings): Promise<{ news?: NewsAsk }> {
  if (!settings.news.on) return {};
  const s = (await readJson<Stored>(env, STATE)) ?? NONE;
  return {
    news: { have: s.id, full: takenToday(s, settings) >= NEWS_MAX_PER_DAY, extras: settings.news.extras, forYou: settings.news.forYou },
  };
}

/** The PC's word on its last question to Newsdesk, from a check-in: tidied, or null. */
export function cleanLook(v: unknown): NewsLook | null {
  if (!v || typeof v !== 'object') return null;
  const l = v as Partial<NewsLook>;
  const askedAt = Number(l.askedAt);
  if (!Number.isFinite(askedAt) || askedAt <= 0) return null;
  return {
    askedAt,
    checkedAt: Number(l.checkedAt) || null,
    mode: l.mode === 'off' || l.mode === 'trial' || l.mode === 'on' ? l.mode : null,
    problem: typeof l.problem === 'string' && l.problem ? l.problem.slice(0, 200) : null,
  };
}

/** News switched off: nothing of it is kept. Switched on again, the PC sends the newest page afresh. */
export async function newsSettingsChanged(env: Env, before: AppSettings, after: AppSettings): Promise<void> {
  if (!before.news.on || after.news.on) return;
  await env.RAW.delete(FILE);
  const s = await readJson<Stored>(env, STATE);
  // Today's count stays, so switching off and on doesn't start the day's allowance again.
  if (s) await writeJson(env, STATE, { ...s, id: 0, receivedAt: null });
  await env.DB.prepare('DELETE FROM settings WHERE key = ?').bind(SEEN).run();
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
    const s = (await readJson<Stored>(c.env, STATE)) ?? NONE;
    if (s.id === id) return c.json({ ok: true, already: true });
    const today = takenToday(s, settings);
    if (today >= NEWS_MAX_PER_DAY) return c.json({ error: 'enough news for today' }, 429);

    // Counted first, so a page that keeps failing to store can't go past the day's limit either.
    const t = now();
    const counted: Stored = { ...s, day: dayKey(t, settings.timezone), today: today + 1 };
    await writeJson(c.env, STATE, counted);
    await c.env.RAW.put(FILE, JSON.stringify({ edition: d.edition, page: d.page, receivedAt: t }), {
      httpMetadata: { contentType: 'application/json; charset=utf-8' },
    });
    await writeJson(c.env, STATE, { ...counted, id, receivedAt: t } satisfies Stored);
    return c.json({ ok: true });
  });

  /** The News tab: the stored page as it is (never parsed here), with what the PC last heard and what you've opened. */
  app.get('/api/news', async (c) => {
    const [rows, file] = await Promise.all([
      c.env.DB.prepare('SELECT key, value FROM settings WHERE key IN (?, ?)').bind('helper', SEEN).all<{ key: string; value: string }>(),
      c.env.RAW.get(FILE).then((o) => o?.text() ?? null),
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
    return new Response(`${head.slice(0, -1)},"latest":${file ?? 'null'}}`, {
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-store' },
    });
  });

  app.get('/api/news/state', async (c) => {
    const [helper, stored, settings] = await Promise.all([
      readJson<{ news?: unknown; lastSeenAt?: number }>(c.env, 'helper'),
      readJson<Stored>(c.env, STATE),
      loadSettings(c.env),
    ]);
    const s = stored ?? NONE;
    const state: NewsState = {
      look: cleanLook(helper?.news),
      helperSeenAt: helper?.lastSeenAt ?? null,
      receivedAt: s.receivedAt,
      today: takenToday(s, settings),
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
