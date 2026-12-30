/**
 * Markets on the News tab's Economy page: major moves, breakdowns of the big ones, and economic
 * figures, from MarketMonitor, a separate program on the owner's PC. It writes one small file a
 * couple of times a day; the PC helper sends a new one on and the Worker keeps only the newest.
 * Holdings, watchlists and alerts are never in it: cleanMarkets() passes on only what is named here.
 */

/** Files taken in a day at most. */
export const MARKETS_MAX_PER_DAY = 4;
/** A bigger file is refused (about 25 KB is usual). */
export const MARKETS_MAX_BYTES = 100_000;
/** Hidden after this long: a long weekend is covered. */
export const MARKETS_STALE_MS = 4 * 24 * 3_600_000;

/** Daily closes, oldest first. */
export interface MarketLine {
  from: string;
  to: string;
  closes: number[];
}

/** How `value` reads: an index's points, an interest rate, or an amount in a currency. */
export type MarketUnit = 'points' | 'percent' | 'USD' | 'AUD' | 'NZD';

/** Changes are fractions (-0.018 = down 1.8%); for interest rates they are percentage points. */
export interface MarketMove {
  symbol: string;
  name: string;
  unit: MarketUnit;
  value: number;
  at: string | null;
  day: number | null;
  week: number | null;
  month: number | null;
  /** The day's move against a usual day's. */
  times: number | null;
  note: string | null;
  line: MarketLine | null;
}

export interface MarketPart {
  name: string;
  /** What it added to or took off the market's move, as a fraction. */
  points: number;
  change: number | null;
}

/** A big move of a whole market, taken apart. */
export interface MarketBreakdown {
  symbol: string;
  /** Worked out from estimated weights. */
  approximate: boolean;
  sectors: MarketPart[];
  companies: MarketPart[];
}

export interface MarketCompany {
  symbol: string;
  name: string;
  market: string | null;
  sector: string | null;
  at: string | null;
  day: number;
  times: number | null;
  /** What the move is made of: the whole market's part, its sector's, and its own. */
  parts: { market: number; sector: number | null; own: number } | null;
  line: MarketLine | null;
  /** A story in Newsdesk from about then; not proof of the cause. */
  story: { id: number; title: string; outlets: number | null } | null;
  event: string | null;
}

export interface MarketResult {
  title: string;
  country: string;
  period: string | null;
  at: string | null;
  actual: string;
  forecast: string | null;
  previous: string | null;
  /** What `previous` was first published as, when it has been changed since. */
  revised: string | null;
  note: string | null;
}

export interface MarketsPage {
  id: string;
  made_at: string;
  reason: string;
  next_at: string | null;
  summary: { head: string; more: string | null } | null;
  markets: MarketMove[];
  big: MarketBreakdown[];
  companies: MarketCompany[];
  also: { market: string; companies: { name: string; day: number }[] }[];
  results: MarketResult[];
  coming: { title: string; country: string; day: string; at: string | null }[];
}

// ---------- Checking what the file says ----------

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});
const text = (v: unknown, max = 160): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const time = (v: unknown): string | null => (typeof v === 'string' && Date.parse(v) ? v.slice(0, 40) : null);
/** The usable ones of a list, at most `most`. */
function list<T>(v: unknown, most: number, one: (o: Obj) => T | null): T[] {
  const out: T[] = [];
  for (const x of Array.isArray(v) ? v : []) {
    const y = one(obj(x));
    if (y) out.push(y);
    if (out.length === most) break;
  }
  return out;
}
const UNITS: readonly string[] = ['points', 'percent', 'USD', 'AUD', 'NZD'];

function line(v: unknown): MarketLine | null {
  const o = obj(v);
  const [from, to] = [time(o.from), time(o.to)];
  const closes = Array.isArray(o.closes) ? o.closes : [];
  if (!from || !to || closes.length < 2 || closes.length > 60 || closes.some((c) => num(c) === null)) return null;
  return { from, to, closes: closes as number[] };
}

const part = (o: Obj): MarketPart | null => {
  const [name, points] = [text(o.name, 80), num(o.points)];
  return name && points !== null ? { name, points, change: num(o.change) } : null;
};

/**
 * The file as the app uses it: only the parts named above, each checked, anything else left out.
 * Null when it isn't a markets file. One bad entry drops that entry, not the page.
 */
export function cleanMarkets(input: unknown): MarketsPage | null {
  const f = obj(input);
  const [id, made_at] = [text(f.id, 60), time(f.made_at)];
  if (f.version !== 1 || !id || !made_at) return null;
  const s = obj(f.summary);
  const head = text(s.head, 240);
  const page: MarketsPage = {
    id,
    made_at,
    reason: text(f.reason) ?? '',
    next_at: time(f.next_at),
    summary: head ? { head, more: text(s.more, 400) } : null,
    markets: list(f.markets, 12, (o) => {
      const [symbol, name, value] = [text(o.symbol, 30), text(o.name, 60), num(o.value)];
      if (!symbol || !name || value === null || !UNITS.includes(o.unit as string)) return null;
      return {
        symbol,
        name,
        unit: o.unit as MarketUnit,
        value,
        at: time(o.at),
        day: num(o.day),
        week: num(o.week),
        month: num(o.month),
        times: num(o.times),
        note: text(o.note),
        line: line(o.line),
      };
    }),
    big: list(f.big, 3, (o) => {
      const symbol = text(o.symbol, 30);
      const sectors = list(o.sectors, 12, part);
      return symbol && sectors.length ? { symbol, approximate: o.approximate === true, sectors, companies: list(o.companies, 5, part) } : null;
    }),
    companies: list(f.companies, 6, (o) => {
      const [symbol, name, day] = [text(o.symbol, 30), text(o.name, 80), num(o.day)];
      if (!symbol || !name || day === null) return null;
      const p = obj(o.parts);
      const [market, own] = [num(p.market), num(p.own)];
      const st = obj(o.story);
      const [storyId, title] = [num(st.id), text(st.title, 240)];
      return {
        symbol,
        name,
        market: text(o.market, 30),
        sector: text(o.sector, 60),
        at: time(o.at),
        day,
        times: num(o.times),
        parts: market !== null && own !== null ? { market, sector: num(p.sector), own } : null,
        line: line(o.line),
        story: storyId && title ? { id: storyId, title, outlets: num(st.outlets) } : null,
        event: text(o.event, 240),
      };
    }),
    also: list(f.also, 3, (o) => {
      const market = text(o.market, 30);
      const companies = list(o.companies, 3, (c) => {
        const [name, day] = [text(c.name, 80), num(c.day)];
        return name && day !== null ? { name, day } : null;
      });
      return market && companies.length ? { market, companies } : null;
    }),
    results: list(f.results, 8, (o) => {
      const [title, country, actual] = [text(o.title), text(o.country, 3), text(o.actual, 30)];
      if (!title || !country || !actual) return null;
      return {
        title,
        country,
        period: text(o.period, 20),
        at: time(o.at),
        actual,
        forecast: text(o.forecast, 30),
        previous: text(o.previous, 30),
        revised: text(o.revised, 30),
        note: text(o.note, 240),
      };
    }),
    coming: list(f.coming, 6, (o) => {
      const [title, country, day] = [text(o.title), text(o.country, 3), time(o.day)];
      return title && country && day ? { title, country, day, at: time(o.at) } : null;
    }),
  };
  return page.markets.length ? page : null;
}

/** GET /api/news carries the newest one. */
export interface MarketsKept {
  page: MarketsPage;
  receivedAt: number;
}

/** How the PC's last look at MarketMonitor's file went. */
export interface MarketsLook {
  /** When the file on the PC was made, ms. */
  madeAt: number | null;
  problem: string | null;
}
