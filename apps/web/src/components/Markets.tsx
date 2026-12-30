import type { MarketCompany, MarketLine, MarketMove, MarketPart, MarketsPage, MarketUnit, NewsView } from '@newsletterapp/shared';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { clock, dayName, findStory, ms } from '../news';

// Market moves and economic figures on the News tab's Economy page, from MarketMonitor on the PC.
// Every number is a day old at most and says when it was taken; nothing here is live.

const tone = (v: number) => (v > 0 ? 'up' : v < 0 ? 'down' : 'flat');
const sign = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '');
const signed = (v: number, dp: number) => {
  const s = Math.abs(v).toFixed(dp);
  return `${Number(s) === 0 ? '' : sign(v)}${s}`;
};

/** A change, with an arrow as well as a colour. Interest rates move in points, everything else in percent. */
function Change({ value, rate }: { value: number; rate?: boolean }) {
  const text = rate ? `${signed(value, 2)} pts` : `${signed(value * 100, 1)}%`;
  return (
    <b className={`mchange mchange--${tone(value)}`}>
      {value !== 0 && <span aria-hidden="true">{value > 0 ? '▲' : '▼'} </span>}
      {text}
    </b>
  );
}

const MONEY: Partial<Record<MarketUnit, [string, string]>> = { USD: ['US$', 'US cents'], AUD: ['A$', 'Australian cents'], NZD: ['NZ$', 'NZ cents'] };
function amount(value: number, unit: MarketUnit): string {
  if (unit === 'percent') return `${value.toFixed(2)}%`;
  const digits = Math.abs(value) >= 1000 ? 0 : 2;
  const n = value.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const money = MONEY[unit];
  if (!money) return n;
  // An exchange rate: 0.584 US dollars reads better as 58.4 cents.
  return value < 1.5 ? `${(value * 100).toFixed(1)} ${money[1]}` : `${money[0]}${n}`;
}

/** Closes as a line that fills its box: the last step in the colour of the day's change beside it, ending in a dot. */
function Line({ line, day, height, label, lo, hi }: { line: MarketLine; day: number | null; height: number; label: string; lo?: number; hi?: number }) {
  const v = line.closes;
  const low = lo ?? Math.min(...v);
  const span = (hi ?? Math.max(...v)) - low || 1;
  const pad = lo === undefined ? 5 : 0;
  const at = v.map((x, i) => [(i * 100) / (v.length - 1), pad + ((height - 2 * pad) * (low + span - x)) / span] as const);
  const points = (p: (readonly [number, number])[]) => p.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(1)}`).join(' ');
  const end = v[v.length - 1]!;
  const way = tone(day ?? end - v[v.length - 2]!);
  return (
    <span className="mline" style={{ height }} role="img" aria-label={`${label}, from ${v[0]!.toLocaleString()} to ${end.toLocaleString()}`}>
      <svg viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" aria-hidden="true">
        <polyline points={points(at)} />
        <polyline className={`mline--${way}`} points={points(at.slice(-2))} />
      </svg>
      <i className={`mfill--${way}`} style={{ top: at[at.length - 1]![1] }} />
    </span>
  );
}

const shortDay = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

/** The same line, large, with a scale. */
function BigLine({ line, day, label }: { line: MarketLine; day: number | null; label: string }) {
  const [min, max] = [Math.min(...line.closes), Math.max(...line.closes)];
  // Round steps: 1, 2, 2.5 or 5 times a power of ten, two to four of them.
  const rough = (max - min || Math.abs(max) || 1) / 3;
  const ten = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * ten).find((s) => s >= rough) ?? rough;
  const first = Math.floor(min / step);
  const last = Math.max(Math.ceil(max / step), first + 1);
  const ticks = Array.from({ length: last - first + 1 }, (_, i) => (first + i) * step);
  const height = 190;
  const y = (t: number) => (height * (last * step - t)) / ((last - first) * step);
  return (
    <div className="mbig">
      <div className="mbig__plot" style={{ height }}>
        {ticks.map((t) => (
          <u key={t} style={{ top: y(t) }}>
            <em>{t.toLocaleString(undefined, { maximumFractionDigits: step < 1 ? 2 : 0 })}</em>
          </u>
        ))}
        <Line line={line} day={day} height={height} label={label} lo={first * step} hi={last * step} />
      </div>
      <div className="mbig__axis">
        <span>{shortDay(line.from)}</span>
        <span>{shortDay(line.to)}</span>
      </div>
    </div>
  );
}

/** What a move is made of: bars left or right of a zero line, on one scale. */
function Bars({ parts, dp, scale }: { parts: { name: string; points: number }[]; dp: number; scale?: number }) {
  const low = Math.max(0, ...parts.map((p) => -p.points));
  const high = Math.max(0, ...parts.map((p) => p.points));
  const span = low + high || 1;
  const zero = (low / span) * 100;
  const size = span / Math.max(scale ?? span, span);
  return (
    <div className="mbars">
      {parts.map((p) => (
        <div key={p.name} className="mbars__row">
          <span>{p.name}</span>
          <span className="mbars__track">
            <i
              className={`mfill--${tone(p.points)}`}
              style={{ [p.points > 0 ? 'left' : 'right']: `${p.points > 0 ? zero : 100 - zero}%`, width: `${(Math.abs(p.points) / span) * 100 * size}%` }}
            />
            <s style={{ left: `${zero}%` }} />
          </span>
          <b>{signed(p.points * 100, dp)}</b>
        </div>
      ))}
    </div>
  );
}

const times = (m: { times: number | null }) => (m.times !== null && m.times >= 2 ? `${Math.round(m.times)} times a usual day` : null);

function Tile({ m }: { m: MarketMove }) {
  return (
    <div className="mtile">
      <span className="mtile__name">{m.name}</span>
      <span className="mtile__value">{amount(m.value, m.unit)}</span>
      {m.day !== null && <Change value={m.day} rate={m.unit === 'percent'} />}
      {m.line && <Line line={m.line} day={m.day} height={36} label={`${m.name} over a month`} />}
      <span className="mtile__note">{times(m) ?? m.note}</span>
    </div>
  );
}

/** The biggest parts, the rest added up, so the bars still come to the whole move. */
function topParts(parts: MarketPart[], most: number) {
  // MarketMonitor's own "Others" is what its parts leave unexplained; it joins the small ones in one bar.
  const own = parts.filter((p) => p.name === 'Others');
  const sorted = parts.filter((p) => p.name !== 'Others').sort((a, b) => Math.abs(b.points) - Math.abs(a.points));
  const rest = [...sorted.slice(most), ...own];
  const shown = sorted.slice(0, most).sort((a, b) => a.points - b.points);
  return rest.length ? [...shown, { name: 'Everything else', points: rest.reduce((n, p) => n + p.points, 0) }] : shown;
}

function BigMove({ page, symbol, approximate }: { page: MarketsPage; symbol: string; approximate: boolean }) {
  const m = page.markets.find((x) => x.symbol === symbol);
  const b = page.big.find((x) => x.symbol === symbol)!;
  if (!m) return null;
  const fell = (m.day ?? 0) < 0;
  const pulled = b.companies.slice(0, 5);
  return (
    <Section title={`The big move: ${m.name}`}>
      <div className="mpanel msplit">
        {m.line && (
          <div>
            <div className="mpanel__head">
              <h3>{m.name}, one month</h3>
              {m.day !== null && <Change value={m.day} rate={m.unit === 'percent'} />}
            </div>
            <p className="msub">{m.note ?? times(m)}</p>
            <BigLine line={m.line} day={m.day} label={`${m.name} over a month`} />
          </div>
        )}
        <div>
          <h3>Where the {fell ? 'fall' : 'rise'} came from</h3>
          <p className="msub">Percentage points each part took off or added{approximate ? ', roughly' : ''}</p>
          <Bars parts={topParts(b.sectors, 8)} dp={2} />
          {pulled.length > 0 && (
            <p className="msub mpulled">
              Counted most: {pulled.map((c) => `${c.name} (${c.change !== null ? `${signed(c.change * 100, 1)}%` : signed(c.points * 100, 2)})`).join(', ')}
            </p>
          )}
        </div>
      </div>
    </Section>
  );
}

const PLACE: Record<string, string> = { '^NZ50': 'New Zealand', '^AXJO': 'Australia', '^GSPC': 'United States' };

function Company({ c, page, view }: { c: MarketCompany; page: MarketsPage; view: NewsView }) {
  const inNews = c.story && findStory(view, c.story.id);
  const where = [c.market && (PLACE[c.market] ?? page.markets.find((m) => m.symbol === c.market)?.name), c.sector].filter(Boolean).join(' · ');
  const scale = Math.max(...page.companies.map((x) => (x.parts ? Math.max(Math.abs(x.parts.market), Math.abs(x.parts.sector ?? 0), Math.abs(x.parts.own)) : 0)));
  return (
    <article className="mpanel mcompany">
      <div className="mpanel__head">
        <div>
          <h3>{c.name}</h3>
          <span className="msub">{where}</span>
        </div>
        <Change value={c.day} />
      </div>
      <p className="mcompany__why">
        {c.story ? <>In the news: {inNews ? <Link to={`/news/${c.story.id}`}>{c.story.title}</Link> : c.story.title}</> : c.event ?? 'No news found about it.'}
      </p>
      {c.line && (
        <div>
          <Line line={c.line} day={c.day} height={48} label={`${c.name}'s share price over a month`} />
          <span className="msub">Share price over a month</span>
        </div>
      )}
      {c.parts && (
        <div className="mcompany__parts">
          <span className="msub">What the day’s move was made of, in percentage points</span>
          <Bars
            dp={1}
            scale={scale}
            parts={[
              { name: 'Whole market', points: c.parts.market },
              ...(c.parts.sector !== null ? [{ name: 'Others like it', points: c.parts.sector }] : []),
              { name: 'The company itself', points: c.parts.own },
            ]}
          />
        </div>
      )}
    </article>
  );
}

const COUNTRY: Record<string, string> = { US: 'US', NZ: 'NZ', GB: 'UK', EU: 'Euro area', AU: 'Australia', CN: 'China', JP: 'Japan' };
function country(code: string): string {
  if (COUNTRY[code]) return COUNTRY[code];
  try {
    return new Intl.DisplayNames(undefined, { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}
/** "US inflation", but "US GDP growth". */
const titled = (r: { country: string; title: string }) => `${country(r.country)} ${/^[A-Z][a-z]/.test(r.title) ? r.title.charAt(0).toLowerCase() + r.title.slice(1) : r.title}`;

const localDay = (at: number) => dayName(new Date(at - new Date(at).getTimezoneOffset() * 60_000).toISOString());
const when = (at: number) => (new Date(at).toDateString() === new Date().toDateString() ? clock(at) : `${clock(at)} on ${localDay(at)}`);
/** "Updated 10:32 am, after Wall Street closed", for the top of the page. */
export const marketsUpdated = (page: MarketsPage) => {
  const at = `Markets updated ${when(ms(page.made_at))}`;
  // "after Wall Street closed" reads on; "The S&P 500 has fallen 2% since the last update" is its own sentence.
  return !page.reason || page.reason === 'switched on' ? at : /^[A-Z]/.test(page.reason) ? `${at}. ${page.reason}` : `${at}, ${page.reason}`;
};

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="newssection">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

/** Everything on the Economy page under the stories. Each part shows only when it has something. */
export function Markets({ page, view }: { page: MarketsPage; view: NewsView }) {
  const name = (symbol: string) => page.markets.find((m) => m.symbol === symbol)?.name ?? PLACE[symbol] ?? symbol;
  return (
    <>
      {page.summary && (
        <div className="msummary">
          <p>{page.summary.head}</p>
          {page.summary.more && <p>{page.summary.more}</p>}
        </div>
      )}
      <Section title="Key movements">
        <div className="mtiles">
          {page.markets.map((m) => (
            <Tile key={m.symbol} m={m} />
          ))}
        </div>
      </Section>
      {page.big.map((b) => (
        <BigMove key={b.symbol} page={page} symbol={b.symbol} approximate={b.approximate} />
      ))}
      {page.companies.length > 0 && (
        <Section title="Companies that moved most">
          <div className="mgrid mgrid--companies">
            {page.companies.map((c) => (
              <Company key={c.symbol} c={c} page={page} view={view} />
            ))}
          </div>
        </Section>
      )}
      {page.also.length > 0 && (
        <Section title="Also moving">
          <div className="mgrid">
            {page.also.map((a) => (
              <div key={a.market} className="mpanel">
                <h3>{name(a.market)}</h3>
                {a.companies.map((c) => (
                  <div key={c.name} className="mrow">
                    <span>{c.name}</span>
                    <Change value={c.day} />
                  </div>
                ))}
              </div>
            ))}
          </div>
        </Section>
      )}
      {page.results.length > 0 && (
        <Section title="Figures just out">
          <div className="mgrid">
            {page.results.map((r, i) => (
              <div key={i} className="mpanel">
                <h3>
                  {titled(r)}
                  {r.period ? `, ${r.period}` : ''}
                </h3>
                <dl className="mfigures">
                  <div>
                    <dt>Now</dt>
                    <dd>
                      <b>{r.actual}</b>
                    </dd>
                  </div>
                  <div>
                    <dt>Expected</dt>
                    <dd>{r.forecast ?? 'None'}</dd>
                  </div>
                  <div>
                    <dt>Before</dt>
                    <dd title={r.revised ? `First published as ${r.revised}` : undefined}>{r.previous ?? 'None'}</dd>
                  </div>
                </dl>
                {(r.note || r.at) && <p className="mcompany__why">{r.note ?? `Out ${when(ms(r.at))}`}</p>}
              </div>
            ))}
          </div>
        </Section>
      )}
      {page.coming.length > 0 && (
        <Section title="Figures coming up">
          {page.coming.map((x, i) => (
            <div key={i} className="nline nline--said">
              <b>{x.at ? localDay(ms(x.at)) : dayName(x.day)}</b>
              <span>
                {titled(x)}
                {x.at ? `, ${clock(ms(x.at))}` : ''}
              </span>
            </div>
          ))}
        </Section>
      )}
      <p className="newsend">
        Prices from MarketMonitor at {when(ms(page.made_at))}, not live.
        {page.next_at && ms(page.next_at) > Date.now() ? ` Next update around ${when(ms(page.next_at))}.` : ''}
      </p>
    </>
  );
}
