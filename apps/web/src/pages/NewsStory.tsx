import type { NewsStory, NewsView } from '@newsletterapp/shared';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import { goBack } from '../back';
import { LeanBar, NewsPicture, Spark, cap } from '../components/NewsBits';
import { relativeTime } from '../format';
import { IconBack } from '../icons';
import { count, dayName, findStory, kept, loadNews, loadedNews, markSeen, ms, webUrl } from '../news';

/** One story from the News tab, read from the page already loaded. */
export function NewsStoryPage() {
  const id = Number(useParams().id);
  const navigate = useNavigate();
  const [view, setView] = useState<NewsView | null>(loadedNews());
  const [error, setError] = useState<string | null>(null);
  const story = view ? findStory(view, id) : null;

  useEffect(() => {
    window.scrollTo({ top: 0 });
    // Opened straight from a link, or the page on screen is older than the story.
    if (loadedNews() && findStory(loadedNews()!, id)) return;
    loadNews()
      .then(setView)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Could not load the news'));
  }, [id]);

  useEffect(() => {
    if (view && story) markSeen(view, story.id);
  }, [view, story]);

  return (
    <div className="page newspage">
      <header className="topbar newsstory__bar">
        <div className="topbar__titles" style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <button className="iconbtn" aria-label="Back to News" onClick={() => goBack(navigate)}>
            <IconBack />
          </button>
          <span className="newsstory__name">News story</span>
        </div>
      </header>
      {error && <div className="error">{error}</div>}
      {!view && !error && <div className="spinner">Loading…</div>}
      {view && !story && (
        <div className="empty">
          <h2>This story isn’t in the latest news any more</h2>
          <p>News isn’t kept. Articles you kept are in your inbox.</p>
          <Link to="/news" className="btn btn--small">
            See the latest
          </Link>
        </div>
      )}
      {story && <Story story={story} />}
    </div>
  );
}

function Story({ story: s }: { story: NewsStory }) {
  const started = ms(s.started_at ?? s.first_seen);
  // Newsdesk's own page only opens on the PC it runs on, so it isn't offered on phones and tablets.
  const onComputer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  const desk = onComputer ? webUrl(s.link) : null;
  return (
    <div className="newsstory">
      <div className="newsstory__main">
        <NewsPicture url={s.picture} className="newsstory__pic" eager />
        <h1>{s.title}</h1>
        {s.title_original && s.title_original !== s.title && <p className="newsstory__orig">{s.title_original}</p>}
        <div className="muted newsstory__facts">
          {[count(s.outlets, 'outlet'), s.languages > 0 ? count(s.languages, 'language') : '', started ? `started ${dayName(localDay(started))}` : '', `updated ${relativeTime(ms(s.last_seen))}`]
            .filter(Boolean)
            .join(' · ')}
        </div>
        {s.because.length > 0 && <p className="ncard__because">For you: {s.because.join(' · ')}</p>}
        {s.summary && <p className="newsstory__sum">{s.summary}</p>}
        {desk && (
          <a className="btn btn--small newsstory__desk" href={desk} target="_blank" rel="noreferrer">
            Open in Newsdesk (on its own PC only)
          </a>
        )}
      </div>

      <div className="newsstory__col">
        {s.read.length > 0 && (
          <Block title="Read it at">
            {s.read.map((r, i) => (
              <ReadRow key={i} article={r} />
            ))}
          </Block>
        )}
        <Rates story={s} />
      </div>

      {(s.happened.length > 0 || s.disputed.length > 0) && (
        <div className="newsstory__col">
          {s.happened.length > 0 && (
            <Block title="What happened">
              {s.happened.map((h, i) => (
                <div key={i} className="nfact">
                  <b>{h.day ? dayName(h.day) : ''}</b>
                  <span>
                    {h.what}
                    {h.place && !h.what?.includes(h.place) ? <span className="muted"> ({h.place})</span> : null}
                  </span>
                </div>
              ))}
            </Block>
          )}
          {s.disputed.length > 0 && (
            <Block title="Sides disagree on">
              {s.disputed.map((d, i) => (
                <div key={i} className="nclaim">
                  <b>{cap(d.topic)}</b>
                  {d.versions.map((v, j) => (
                    <span key={j}>
                      {v.what ?? [v.value, v.unit].filter(Boolean).join(' ')}
                      <span className="muted">
                        {' '}
                        {said([v.said_by, v.outlets.length ? count(v.outlets.length, 'outlet') : ''])}
                      </span>
                    </span>
                  ))}
                </div>
              ))}
            </Block>
          )}
        </div>
      )}
    </div>
  );
}

const said = (parts: (string | null)[]) => (parts.some(Boolean) ? `(${parts.filter(Boolean).join(', ')})` : '');

const localDay = (at: number) => new Date(at - new Date(at).getTimezoneOffset() * 60_000).toISOString();

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="nblock">
      <h2>{title}</h2>
      <div className="card nblock__card">{children}</div>
    </section>
  );
}

const SIDE: Record<string, string> = { left: 'left', centre: 'centre', right: 'right' };

/** One outlet's article: opens on its own site; Keep saves a copy like Add > Just one page. */
function ReadRow({ article: r }: { article: NewsStory['read'][number] }) {
  const url = webUrl(r.url);
  const [state, setState] = useState<'no' | 'busy' | 'kept'>(url && kept.has(url) ? 'kept' : 'no');
  const [error, setError] = useState<string | null>(null);
  if (!url) return null;

  async function keep() {
    setState('busy');
    setError(null);
    try {
      kept.set(url!, (await api.savePage(url!)).itemId);
      setState('kept');
    } catch (err) {
      setState('no');
      setError(err instanceof Error ? err.message : 'Could not keep it');
    }
  }

  return (
    <div className="nread">
      <a href={url} target="_blank" rel="noreferrer">
        <span className="muted">
          {r.outlet ?? new URL(url).hostname}
          {SIDE[r.lean] ? ` · ${SIDE[r.lean]}` : ''}
        </span>
        <b>{r.headline}</b>
        {error && <span className="nread__error">{error}</span>}
      </a>
      {state === 'kept' ? (
        <Link className="btn btn--small btn--primary" to={`/item/${kept.get(url)}`} aria-label={`Kept. Open your copy of the ${r.outlet ?? ''} article`}>
          Kept
        </Link>
      ) : (
        <button className="btn btn--small" disabled={state === 'busy'} onClick={() => void keep()} aria-label={`Keep the ${r.outlet ?? ''} article`}>
          {state === 'busy' ? 'Keeping…' : 'Keep'}
        </button>
      )}
    </div>
  );
}

function Rates({ story: s }: { story: NewsStory }) {
  const lean = s.leaning?.lean ?? {};
  const { left = 0, centre = 0, right = 0, unrated = 0 } = lean;
  const why = new Map(s.score_why.map((p) => [p.part, p.why ?? '']));
  const reasons = [why.get('outlets'), why.get('countries')?.replace('outlets based in', 'in'), why.get('languages'), why.get('pace'), why.get('lasting')?.replace(/^([\d.]+) days so far$/, (_, d: string) => `running for ${count(Math.max(1, Math.round(Number(d))), 'day')}`)].filter(Boolean);
  const days = s.outlets_by_day.map((d) => d.outlets);
  const parts: ReactNode[] = [];
  if (s.home_score !== null)
    parts.push(<Rate key="h" title="Importance here" value={`${Math.round(s.home_score)} of 100`} text="From how many of your country’s outlets carry it, how much, and for how long" />);
  if (s.score !== null)
    parts.push(<Rate key="i" title={s.home_score !== null ? 'Importance in the world' : 'Importance'} value={`${Math.round(s.score)} of 100`} text={cap(reasons.join(', '))} />);
  if (left + centre + right > 0)
    parts.push(
      <Rate key="l" title="Who is covering it" text={`${left} left, ${centre} centre, ${right} right${unrated ? `, ${unrated} not rated yet` : ''}`}>
        <LeanBar story={s} wide />
      </Rate>,
    );
  if (s.unusual)
    parts.push(
      <Rate
        key="u"
        title="How unusual"
        value={cap(s.unusual.label)}
        text={`${count(s.unusual.similar, 'story', 'stories')} like it in the past year${s.unusual.last_at ? `, the last on ${dayName(s.unusual.last_at)}` : ''}`}
      />,
    );
  if (days.length > 1)
    parts.push(
      <Rate key="d" title="Outlets a day" value={s.mark === 'growing' ? 'Growing' : undefined} text={`${days[days.length - 1]} in the latest day, ${days[days.length - 2]} the day before`}>
        <Spark values={days} label="Outlets carrying it each day" big />
      </Rate>,
    );
  if (s.claimed_share !== null)
    parts.push(
      <Rate
        key="c"
        title="What it rests on"
        value={s.flag === 'mostly_claims' ? 'Mostly claims' : undefined}
        text={`${Math.round(s.claimed_share * 100)}% of the articles checked so far rest on what one side says, or aren’t confirmed`}
      />,
    );
  if (!parts.length) return null;
  return <Block title="How it rates">{parts}</Block>;
}

function Rate({ title, value, text, children }: { title: string; value?: string; text: string; children?: ReactNode }) {
  return (
    <div className="nrate">
      <span className="nrate__head">
        <b>{title}</b>
        {value && <b>{value}</b>}
      </span>
      {children}
      {text && <span className="nrate__text">{text}</span>}
    </div>
  );
}
